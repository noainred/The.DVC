// VM 구성 속성 갱신(B10, v2.697) — 인벤토리 수집 한 주기 안에서 '오래된 VM 부터 상한만큼' 다시 읽는다.
// 수집 데드라인(vcDeadlineMs, 최소 90초)을 먹지 않도록 **시간 예산**(기본 20초)을 넘기면 다음 조각을 시작하지 않는다
// (시작해 놓고 잘리면 그 결과는 버려지므로 — v2.528 세션 예산과 같은 판단). 실패는 격리한다 — 이 갱신이 실패해도
// 인벤토리 수집은 성공이고, 직전 캐시 값은 그대로 남는다(at 으로 낡음이 보인다).
import { config } from '../config.js';
import { VM_CFG_PATHS, VM_DEV_PATHS, parseVmCfgProps, parseVmDeviceHygiene } from './parse.js';
import { pickDue, put, prune, setStatus, statusOf, get as cacheGet, dropKind } from './cache.js';
import { createRetryTracker, isRequestTimeout } from '../dscfg/collect.js'; // v2.721(감사 S1-03) — 대상별 재시도 백오프(한 벌)
import { GOS_SOAP_VERSION, detailedApiOk, gosPaths, parseVmGosProps, OS_UNREADABLE_RETRY_MS, osUnreadableRetryMs } from '../inventory/guestDetail.js'; // v3.54(실제 OS 1단계)

const CHUNK = 250;
const DEV_CHUNK = 75;
export const VM_CFG_BUDGET_MS = 20_000;
// v2.721(감사 S1-03): 종류(cfg·dev)마다 요청 시한에 걸린 조각의 VM 을 쉬게 한다 — 예전에는 그 VM 들이 at=0 으로 남아
//   매 주기 맨 먼저 다시 골라져 매 주기 요청 시한(최대 30초)을 먹었다. 수집 중단(abort)은 세지 않고, 읽으면 지운다.
const _retry = { cfg: createRetryTracker(), dev: createRetryTracker(), os: createRetryTracker() };
export function vmCfgRetryOf(vcId, ref, kind = 'cfg') { return _retry[kind]?.get(vcId, ref) || null; }
export function vmCfgRetrySummary(vcId) { return { cfg: _retry.cfg.summary(vcId), dev: _retry.dev.summary(vcId), os: _retry.os.summary(vcId) }; }
/** vCenter 삭제·접속처 변경 때 함께 버린다(hostcfg/cache.js CACHE_DROPPERS 가 부른다 — v2.727 감사 F-04 에 연결, 그 전에는 호출부 0). */
export function dropVcRetry(vcId) { _retry.cfg.drop(vcId); _retry.dev.drop(vcId); _retry.os.drop(vcId); }
/** 지금 쉬는 os VM 수 · 가장 이른 다음 시도(쉼이 끝난 기록은 세지 않는다 — 12 · 13회차). 수집 전 · 실패 직후 같은 함수. */
export { OS_UNREADABLE_RETRY_MS };   // 14회차 상한(판정은 guestDetail.js osUnreadableRetryMs 하나)
const OS_BACKOFF_ENDS_MAX = 64;
/** os 상태 칸 전부 — 끄기 초기화가 이 목록 하나를 쓴다(새 칸을 더하면 여기에도 — 시험이 setStatus 의 os 칸과 대조). */
export const OS_STATUS_RESET = Object.freeze({
  osAt: null, osError: null, osErrorAt: null, osAsked: null, osApiVersion: null, osFetched: null, osCut: 0, osLeft: null,
  osSkippedAt: null, osSkipReason: null, osNoConfig: 0, osBackoffUntil: 0, osBackoffVms: 0, osBackoffNextAt: null, osBackoffEnds: [],
});
const OS_STATUS_KEYS = new Set(Object.keys(OS_STATUS_RESET));
function osRestingOf(vcId, vmRefs, now) {
  let resting = 0;
  let nextAt = null;
  const byEnd = new Map();
  for (const r of vmRefs) {
    if (!_retry.os.resting(vcId, r, now)) continue;
    resting += 1;
    const ra = _retry.os.get(vcId, r)?.retryAt;
    if (Number.isFinite(ra) && ra > now && (nextAt == null || ra < nextAt)) nextAt = ra;
    if (Number.isFinite(ra)) byEnd.set(ra, (byEnd.get(ra) || 0) + 1);
  }
  // 19회차: 쉼이 끝나는 시각별 대수 — 상태가 갱신되지 않는 동안(경로 오류 쉼 등)에도 점검이 조회 시각 기준으로 '지금 쉬는 수' 를 다시 셀 수 있게.
  //   같은 조각은 같은 시각이라 가짓수는 작다. 상한을 넘으면 넘친 대수는 마지막(가장 늦은) 칸에 합친다(대수는 맞고 끝나는 시각만 늦게 — 덜 말하지 않는다).
  const ends = [...byEnd.entries()].sort((a, b) => a[0] - b[0]);
  if (ends.length > OS_BACKOFF_ENDS_MAX) {
    const over = ends.splice(OS_BACKOFF_ENDS_MAX - 1);
    ends.push([over[over.length - 1][0], over.reduce((s, x) => s + x[1], 0)]);
  }
  return { resting, nextAt, ends };
}
export function _resetVmCfgRetry() { _retry.cfg.reset(); _retry.dev.reset(); _retry.os.reset(); }

/**
 * 경로 오류(같은 요청을 다시 해도 결과가 같다 — 그 종류만 갱신 주기만큼 쉰다) 판정 — cfg · dev · os 가 한 벌을 쓴다(점검 1회차).
 * SOAP fault 상세 타입(soapClient #call 의 err.fault)을 먼저 보고, 없으면 메시지에서 타입 이름만 찾는다.
 * ⚠ v3.54 첫 판은 os 에만 'version' 단어를 더해 일시 장애 메시지까지 6시간 쉬게 했다(반증 재현) — 단어 하나로 넓히지 말 것.
 */
const PATH_FAULTS = new Set(['InvalidProperty', 'InvalidArgument', 'InvalidRequest']);
export function isPathFault(err) {
  if (PATH_FAULTS.has(err?.fault)) return true;
  return /Invalid(?:Property|Argument|Request)/.test(String(err?.message ?? err ?? '').slice(0, 300));
}

async function fetchKind(c, vcId, refs, { kind, paths, chunk, parse, now, budgetEnd, track = {}, retrieveOpts = undefined }) {
  let fetched = 0;
  for (let i = 0; i < refs.length; i += chunk) {
    if (Date.now() >= budgetEnd) return { fetched, cut: refs.length - i };
    const slice = refs.slice(i, i + chunk);
    track.slice = slice; // v2.721(S1-03): 실패하면 이 조각만 쉰다
    // v3.54: retrieveOpts(예: 이 요청만의 SOAP API 판) — 없으면 예전 호출 그대로(인자 4개).
    const objs = retrieveOpts ? await c.retrieveManyObjectProps('VirtualMachine', slice, paths, chunk, retrieveOpts) : await c.retrieveManyObjectProps('VirtualMachine', slice, paths, chunk);
    const seen = new Set();
    for (const o of objs) {
      seen.add(o.ref);
      put(vcId, o.ref, kind, parse(o.props, now, o.missing));   // 14회차: missingSet(있을 때만) — os 만 읽는다
      _retry[kind]?.clear(vcId, o.ref);
      fetched += 1;
    }
    // 응답에 없는 ref(그사이 삭제된 VM)는 기록하지 않는다 — 다음 주기 prune 이 정리한다.
  }
  return { fetched, cut: 0 };
}

/**
 * @param {{ retrieveManyObjectProps: Function }} c 로그인된 SOAP 클라이언트
 * @param {string} vcId
 * @param {string[]} vmRefs 이번 인벤토리의 VM moref 전부
 * @param {{ osSkip?: Set<string>|null }} [o]  osSkip — 이번 인벤토리에서 구성이 오지 않은 VM(guestDetail.vmConfigUnread): os 를 묻지 않고 마지막 값을 둔다(빈 답이 '제품 정보 없음' 으로 굳지 않게).
 *   수는 상태(osNoConfig)에 센다
 */
export async function refreshVmCfg(c, vcId, vmRefs, { now = Date.now(), budgetMs = VM_CFG_BUDGET_MS, settings = config, osSkip = null } = {}) {
  // 점검 1회차: VM_CFG_SCAN(구성 · 장치)과 VM_OS_SCAN(실제 OS)은 따로 끈다 — 예전에는 앞의 것이 꺼지면 os 도 조용히 꺼졌다.
  const cfgOn = !!settings.vmCfgScan;
  const osOn = !!settings.vmOsScan;
  // 점검 5회차: 실제 OS 수집을 끄면 캐시의 os 값을 버린다 — 예전에는 끈 뒤에도 몇 주 지난 값이 VM 에 '지금 보고' 처럼 실렸다.
  // 9회차: 상태의 os 칸도 지운다 — 끈 뒤에도 '… · Tools 보고 요청'(정상 톤)이 남았다.
  //   11회차: 경로 오류 쉼(osBackoffUntil)도 지운다 — 다시 켜면 바로 묻는다(끄기 = os 상태 초기화). 쉬던 VM 기록도 버린다.
  if (!osOn) {
    dropKind(vcId, 'os'); _retry.os.drop(vcId);
    const so = statusOf(vcId);
    // 20회차(재현): os 칸이 하나라도 남았으면 **전부** 지운다 — 예전 조건(osAt · 쉼 · 오류)은 성공 없이 '예산 건너뜀' 만 있던 vCenter 의 건너뜀 · 남은 수 · 판을 남겼다.
    if (so && Object.entries(so).some(([k, v]) => OS_STATUS_KEYS.has(k) && v != null && v !== 0 && v !== false && !(Array.isArray(v) && !v.length))) setStatus(vcId, OS_STATUS_RESET);
  }
  if (!cfgOn && !osOn) return { skipped: 'off' };
  const live = new Set(vmRefs);
  prune(vcId, live);
  _retry.cfg.prune(vcId, live); _retry.dev.prune(vcId, live); _retry.os.prune(vcId, live);
  const budgetEnd = Date.now() + budgetMs;
  const st = statusOf(vcId) || {};
  const out = { cfg: null, dev: null, os: null };
  // 경로 오류(InvalidProperty 등)는 같은 요청을 반복해도 결과가 같다 — 그 종류만 갱신 주기만큼 쉰다.
  if (cfgOn && !(st.cfgBackoffUntil > now)) {
    const due = pickDue(vcId, vmRefs.filter((r) => !_retry.cfg.resting(vcId, r, now)), 'cfg', { now, periodMs: settings.vmCfgRefreshMs, max: settings.vmCfgPerCycle });
    if (due.length) {
      const track = {};
      try {
        const r = await fetchKind(c, vcId, due, { kind: 'cfg', paths: VM_CFG_PATHS, chunk: CHUNK, parse: parseVmCfgProps, now, budgetEnd, track });
        out.cfg = { due: due.length, ...r };
        setStatus(vcId, { cfgAt: now, cfgError: null, cfgFetched: r.fetched, cfgCut: r.cut, cfgBackoffVms: _retry.cfg.summary(vcId).backoffTargets });
      } catch (err) {
        const msg = String(err?.message || err).slice(0, 300);
        if (isRequestTimeout(err, c?.signal) && track.slice) _retry.cfg.note(vcId, track.slice, { now, periodMs: settings.vmCfgRefreshMs });
        setStatus(vcId, { cfgError: msg, cfgErrorAt: now, cfgBackoffUntil: isPathFault(err) ? now + settings.vmCfgRefreshMs : 0, cfgBackoffVms: _retry.cfg.summary(vcId).backoffTargets });
        console.warn(`[vmcfg] ${vcId} VM 구성 속성 갱신 실패: ${msg}`);
        out.cfg = { error: msg };
      }
    }
  }
  if (cfgOn && !(st.devBackoffUntil > now)) {
    const dueAll = pickDue(vcId, vmRefs.filter((r) => !_retry.dev.resting(vcId, r, now)), 'dev', { now, periodMs: settings.vmDevRefreshMs, max: settings.vmDevPerCycle });
    // 점검 6회차: 읽을 VM 이 있는데 예산이 없어 건너뛰면 사유를 남긴다(os 와 같은 규칙 — 조용히 빠지지 않게).
    const skip = dueAll.length > 0 && Date.now() >= budgetEnd;
    setStatus(vcId, skip ? { devSkippedAt: now, devSkipReason: 'budget' } : { devSkipReason: null });
    const due = skip ? [] : dueAll;
    if (due.length) {
      const track = {};
      try {
        const r = await fetchKind(c, vcId, due, {
          kind: 'dev', paths: VM_DEV_PATHS, chunk: DEV_CHUNK, now, budgetEnd, track,
          parse: (props, at) => parseVmDeviceHygiene(props['config.hardware.device'], at),
        });
        out.dev = { due: due.length, ...r };
        setStatus(vcId, { devAt: now, devError: null, devFetched: r.fetched, devCut: r.cut, devBackoffVms: _retry.dev.summary(vcId).backoffTargets });
      } catch (err) {
        const msg = String(err?.message || err).slice(0, 300);
        if (isRequestTimeout(err, c?.signal) && track.slice) _retry.dev.note(vcId, track.slice, { now, periodMs: settings.vmDevRefreshMs });
        setStatus(vcId, { devError: msg, devErrorAt: now, devBackoffUntil: isPathFault(err) ? now + settings.vmDevRefreshMs : 0, devBackoffVms: _retry.dev.summary(vcId).backoffTargets });
        console.warn(`[vmcfg] ${vcId} VM 장치 목록 갱신 실패: ${msg}`);
        out.dev = { error: msg };
      }
    }
  }
  // v3.54(실제 OS 1단계): 실제 설치 OS(VMware Tools 보고 guestDetailedData) · 어플라이언스 제품 정보(vAppConfig.product).
  //   OS 는 거의 바뀌지 않아 갱신 주기가 길다(기본 6시간). guestDetailedData 는 API 8.0.2.0 속성이라 **이 요청만** SOAPAction 을 그 판으로 보낸다
  //   (포탈 기본 8.0.0.1). 판이 8.0.2 미만이거나 못 읽은 vCenter 에는 묻지 않는다(asked:false). settings.vmOsScan 이 없는 설정 객체는 끈 것으로 본다.
  //   ⚠ 점검 12회차 재설계: **cfg → dev → os 순서**(os 가 마지막). 6회차의 '절반 예산' · 11회차의 '요청 시한을 남은 예산으로' 는 os 가 dev 를 굶기지 않게 하려던
  //   덧대기였는데, 11회차 판은 기본 설정(예산 20초 < 요청 시한 30초)에서 os 시한 초과를 모두 '예산 끊김' 으로 분류해 매달리는 조각이 쉬지도 끝나지도 않았다
  //   (수집 영구 정지 — 재현). 이제 os 는 dev 뒤에서 남은 예산을 쓰고, 시한 · 실패 · 쉼은 cfg · dev 와 **같은 규칙**(요청 시한 · 시한 실패 조각은 쉼)이다.
  if (osOn && !(st.osBackoffUntil > now)) {
    const asked = detailedApiOk(c?.sc?.apiVersion);
    const periodMs = settings.vmOsRefreshMs || 21_600_000;
    const max = settings.vmOsPerCycle || 1_000;
    // 3회차: vCenter 판이 바뀌어 '묻는가(asked)' 가 달라진 VM 은 갱신 주기를 기다리지 않고 먼저 다시 읽는다. 판 · asked 는 대상이 0 이어도 상태에 바로.
    const stale = [];
    const rest = [];
    const unread = [];   // 14회차: vCenter 가 읽기를 거부한 VM — 갱신 주기(6시간)를 기다리지 않고 짧게 다시 묻는다(정상 VM 뒤 — 거부가 계속돼도 정상 VM 을 굶기지 않게)
    let noConfig = 0;
    for (const r of vmRefs) {
      if (_retry.os.resting(vcId, r, now)) continue;
      if (osSkip?.has(r)) { noConfig += 1; continue; }
      const e = cacheGet(vcId, r)?.os;
      if (e && e.asked !== asked) stale.push(r);
      else if (e && (e.parse === 'unreadable' || e.vappUnreadable === true)) unread.push(r);
      else rest.push(r);
    }
    const { resting, nextAt, ends } = osRestingOf(vcId, vmRefs, now);
    // 19회차: 상한(perCycle)으로 자르기 전의 읽을 대상 전부(pending)를 센다 — '일부만 읽음(N대 남음)' 이 이번 주기 몫 안에서 못 읽은 수만 말해 실제보다 작았다.
    const restDue = pickDue(vcId, rest, 'os', { now, periodMs, max: rest.length });
    const unreadDue = pickDue(vcId, unread, 'os', { now, periodMs: osUnreadableRetryMs(periodMs), max: unread.length });
    const pending = stale.length + restDue.length + unreadDue.length;
    const head = [...stale.slice(0, max), ...restDue.slice(0, Math.max(0, max - stale.length))];
    const dueAll = [...head, ...unreadDue.slice(0, Math.max(0, max - head.length))];
    const apiVersion = typeof c?.sc?.apiVersion === 'string' ? c.sc.apiVersion.slice(0, 32) : null;
    // 4회차: '예산 소진으로 건너뜀' 은 읽을 VM 이 있는데 예산이 없을 때만. 9회차: 읽을 VM 이 0 이면 지난 주기의 '남은 대수(osCut)' 도 지운다.
    const skip = dueAll.length > 0 && Date.now() >= budgetEnd;
    setStatus(vcId, {
      osAsked: asked, osApiVersion: apiVersion, osNoConfig: noConfig, osBackoffVms: resting, osBackoffNextAt: nextAt, osBackoffEnds: ends,
      ...(skip ? { osSkippedAt: now, osSkipReason: 'budget', osLeft: pending } : { osSkipReason: null }),
      ...(dueAll.length === 0 ? { osCut: 0, osLeft: 0 } : {}),
    });
    const due = skip ? [] : dueAll;
    if (due.length) {
      const track = {};
      try {
        const r = await fetchKind(c, vcId, due, {
          kind: 'os', paths: gosPaths(asked), chunk: CHUNK, now, budgetEnd, track,
          retrieveOpts: asked ? { soapVersion: GOS_SOAP_VERSION } : undefined,
          parse: (props, at, missing) => parseVmGosProps(props, at, { asked, missing, configAsked: true }),
        });
        out.os = { due: due.length, asked, ...r };
        setStatus(vcId, { osAt: now, osError: null, osErrorAt: null, osFetched: r.fetched, osCut: r.cut, osLeft: Math.max(0, pending - r.fetched) });
      } catch (err) {
        const msg = String(err?.message || err).slice(0, 300);
        if (isRequestTimeout(err, c?.signal) && track.slice) _retry.os.note(vcId, track.slice, { now, periodMs });
        // 13회차: 쉬게 한 뒤 쉬는 수를 바로 다시 센다(cfg · dev 와 같게 — 예전에는 한 주기 늦게 '쉬는 VM 0대' 였다).
        const rs = osRestingOf(vcId, vmRefs, now);
        setStatus(vcId, { osError: msg, osErrorAt: now, osBackoffUntil: isPathFault(err) ? now + periodMs : 0, osBackoffVms: rs.resting, osBackoffNextAt: rs.nextAt, osBackoffEnds: rs.ends, osLeft: null });
        console.warn(`[vmcfg] ${vcId} 실제 OS(Tools 보고) 갱신 실패: ${msg}`);
        out.os = { error: msg };
      }
    }
  }
  return out;
}
