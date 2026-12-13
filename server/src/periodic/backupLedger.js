/**
 * periodic/backupLedger.js — 정기 점검 보고 '백업 성공 · 실패 현황'(보고서 3절 · v3.59 · 설계 docs/design/periodic-report §9)의 순수 규칙.
 *   DB 는 backupStore.js, 틱 · 조립 연결은 backupService.js 가 한다. 이 파일은 시각 · 저장소를 모른다(테스트가 직접 부른다).
 *
 * 왜 적재가 필요한가(§9.1 — 코드에서 확인): Veeam 은 VM 마다 **마지막 결과 하나**만, Bareos 원장 보기는 잡마다 끝난 실행 최근 5건(RECENT_RUNS_VIEW)만,
 *   VM 백업(복제)은 잡마다 최근 30회만 들고 있다. 그래서 '지난주 · 지난달 성공 · 실패' 를 그 자리에서 셀 수 없다 — 10분마다 **끝난 실행을 관측**해 쌓고(obs),
 *   날이 끝나면 그날 VM 마다 마지막 결과로 **확정**(day)한다.
 *
 * 세는 규칙(컨펌 ② — Backup › Summary 와 같은 규칙):
 *   · 단위는 VM(복제는 잡) · 하루에 여러 번 돌았으면 그날 그 VM 의 **마지막** 결과 · 경고는 복원 지점이 생긴 실행이라 성공률에 넣고 · 취소는 실패.
 *   · '실행 없음' = 그날 대상인데 끝난 실행이 없음(주 1회 잡이면 정상이다 — 여기서 판정하지 않는다 · RPO 가 판정).
 *   · '확인 불가' = 그 법인 · 그날의 결과를 다 봤다고 말할 수 없음 — 성공에도 실패에도 넣지 않고 따로 센다(부분 합은 적재하지 않는다 — 루트 CLAUDE.md).
 *
 * 그날을 '다 봤다' 고 하는 조건(확정 — coverSegments · sealStatus · 2026-11-28 다섯 축 점검 뒤 다시 설계):
 *   관측 두 번(직전 신선 관측 p → 이번 신선 관측 t) 사이의 틈이 그 틈에 걸친 날마다 **잃은 것이 없는 틈인가(lossy 아님)** 를 매긴다. 그날 걸친 틈이 하나라도 lossy 면 확인 불가.
 *   · Veeam — VM 마다 마지막 결과만 있어 지난 결과가 덮인다. 틈이 VEEAM_GAP_MAX 보다 길면 그사이 덮인 결과를 모른다 → lossy.
 *   · Bareos · VM 백업 — 실행 기록이 남지만 **보관 개수 · 대조 창이 좁다**(예전 판은 '날 끝 뒤 한 번 읽으면 다 보인다' 로 봤다 — 세 축이 따로 재현한 결함:
 *     8일 끈 뒤 켜면 밀려난 실행이 '실행 없음' 으로 확정됐다). 이번 관측의 **완결 시작점(horizon)** — 잡마다 보기가 가득 찼으면 남은 가장 오래된 실행 시각,
 *     기록을 새로 시작했으면 그 시각, 아니면 처음부터 — 이 그날 틈의 시작보다 늦으면 그 앞 실행이 밀려났을 수 있다 → lossy.
 *     Bareos 는 원장이 Director 에서 최근 RECONCILE_RECENT_DAYS 일 실행만 받으므로, 틈 시작이 이번 관측보다 BAREOS_WINDOW_MS 넘게 앞이면 lossy.
 *   · 날이 끝난 뒤 한 번 더 신선하게 봤어야 한다(그날 끝까지 덮는 틈) · 적재를 처음 시작한 날보다 앞의 날은 확정하지 않는다('적재 전' — 소급하지 않는다).
 */
import { statusOf, RECONCILE_RECENT_DAYS, RECENT_RUNS_VIEW } from '../bareos/names.js';
import { numOrNull } from '../util/numOrNull.js';
import { ledgerId, legacyLedgerKey } from '../util/ledgerId.js';
import { namespaceShadows, inVcNamespace } from '../util/vcNamespace.js';   // 반증 19회차 E1' — VM id 네임스페이스(최장 프리픽스)

export const PRODUCTS = Object.freeze(['veeam', 'bareos', 'clone']);
export const PRODUCT_LABEL = Object.freeze({ veeam: 'Veeam', bareos: 'Bareos', clone: 'VM 백업(복제)' });
export const BK_STATES = Object.freeze(['ok', 'warn', 'fail']);
/** 관측 주기 — 서비스 틱(1분)의 이 배수마다 한 번. 화면 · 문서는 API 값을 쓴다(숫자를 박지 않는다). */
export const CAPTURE_MS = 10 * 60_000;
/** Veeam 관측 틈 한도 — 이보다 긴 틈이 그날에 걸치면 그날 그 법인은 확인 불가(그사이 덮인 결과를 모른다). */
export const VEEAM_GAP_MAX_MS = 3 * 3_600_000;
/** Bareos 원장 대조 창(Director `list jobs days=N`)에서 12시간을 뺀 여유 — 틈 시작이 이보다 앞이면 그 사이 실행은 원장에 들어오지 않았을 수 있다. */
export const BAREOS_WINDOW_MS = RECONCILE_RECENT_DAYS * 86_400_000 - 12 * 3_600_000;
/** 날이 끝나고 이만큼 지나면 확정한다(늦게 끝나 늦게 올라오는 결과를 기다린다). 화면은 API 값(ledgerStatus.sealLagMs)을 쓴다. */
export const SEAL_LAG_MS = 3 * 3_600_000;
/** 실행 기록이 남는 백업(Bareos · VM 백업)은 확인 불가였던 날을 이 일수 안에 다시 채운다(잃은 틈이 없을 때만 — 대부분은 '날 끝에 신선하지 않았다' 경우). */
export const REFILL_DAYS = 4;
/** 관측 원본 · 관측 범위 보관 일수(확정 뒤 재확정 · 주간 줄무늬 · 연속 실패 계산에만 쓴다). */
export const RAW_KEEP_DAYS = 40;
/**
 * 확정 결과 보관 일수(설정) — 어느 회차든 앞 기간과 견줄 수 있게 최소 280일. 회차를 만드는 **아무 시각**(수동 · 미리보기는 아무 날 · 예약은 1~31일)에서
 *   '오늘 − 앞 기간 첫날' 의 최댓값이 275일이다(분기 끝날의 수동 분기 회차 — 이번 분기 진행분 + 회차 분기 + 앞 분기 · 2026~2034 periodOf 산수 · 시험 ⑧).
 *   190일(반증 3회차 N2)은 1일 예약만 셈해 예약일 8일 이후 · 수동 회차가 앞 분기를 잃었다(반증 4회차 N2).
 */
export const LEDGER_KEEP = Object.freeze({ def: 400, min: 280, max: 1825 });
const HISTORY_PRODUCTS = new Set(['bareos', 'clone']);
const CLOCK_SKEW_MS = 5 * 60_000;
/** 실패 목록 상한(문서 크기) — 법인마다 최소 몇 줄은 남긴다(범위 계정 · 법인판이 자기 법인 실패를 '없음' 으로 받지 않게 — 판정 축 반증 F3). */
const FAIL_ROWS_MAX = 1_000;
const FAIL_ROWS_PER_CORP = 30;
const REPEAT_ROWS_MAX = 200;
const REPEAT_ROWS_PER_CORP = 10;
const STRIP_DAYS_MAX = 7;
const TEXT_MAX = 300;

const isFin = (v) => typeof v === 'number' && Number.isFinite(v);
const str = (v, n = 128) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);
const textOrNull = (v) => { const s = str(v, TEXT_MAX); return s || null; };
/**
 * 원장 id(법인 · VM) — `util/ledgerId.js` 하나(반증 16 · 17회차 · 사용자 결정 '원장 id = 원래 id'): 그대로 쌓을 수 있는 id 는 그대로 ·
 *   그렇지 않은 id(손으로 고친 파일의 NUL · 3.86 등록부가 받은 짝 없는 서로게이트 · 512자 넘음 · 예약 머리말)는 겹칠 수 없는 해시 키. 관측 · 지금 사실 · 3절이 같은 함수 —
 *   원래 id 에 한 번만 쓴다(원장 꼴 값에 다시 쓰지 말 것 — 멱등이 아니다).
 */
export { ledgerId };
export const ledgerVcId = ledgerId;
export const ledgerVmId = ledgerId;
/**
 * 옛 판(릴리스 3.86) 원장 키가 새 원장 키와 다르면 그 옛 키(같으면 null) — 업그레이드 뒤 옛 키로 이미 센 실행을 다시 넣지 않고 옛 키 · 새 키가 섞이는 날을
 *   확인 불가로 확정하는 데 쓴다(반증 18회차 F1 · 사용자 결정 '다시 넣기 막기 + 그날 확인 불가' — backupStore.recordCapture). 원래 id 와 그 원장 id 를 받는다.
 */
const oldKeyOf = (raw, key) => { const o = legacyLedgerKey(raw); return o && o !== key ? o : null; };

/** Veeam task 결과 글자 → 'ok' · 'warn' · 'fail' · null(끝난 결과가 아님 — None · Running 등). Summary R24 와 같은 갈래. */
export function veeamStateOf(lr) {
  const s = String(lr || '');
  if (/^success/i.test(s)) return 'ok';
  if (/^warn/i.test(s)) return 'warn';
  if (/^fail/i.test(s)) return 'fail';
  return null;
}
/** Bareos JobStatus 글자 → 'ok' · 'warn' · 'fail' · null(끝나지 않음). 취소는 실패(Summary BR24 와 같다). */
export function bareosStateOf(code) {
  const s = statusOf(code);
  if (s === 'ok') return 'ok';
  if (s === 'warning') return 'warn';
  if (s === 'error' || s === 'canceled') return 'fail';
  return null;
}
/** 복제 실행 기록 한 줄 → 'ok' · 'fail' · null(백업이 아님 · 돌지 않은 건너뜀). 재시작에 끊긴 실행은 돌던 백업이라 실패로 센다. */
export function cloneStateOf(h) {
  if (!h || typeof h !== 'object') return null;
  if ((h.kind || 'backup') !== 'backup') return null;
  if (h.skipped && h.skipped !== 'restart-interrupted') return null;
  return h.ok === true ? 'ok' : 'fail';
}

/** 잡 하나의 완결 시작점 — 보기가 가득 찼으면 남은 가장 오래된 실행 시각(모르면 +∞ — 다 봤다고 말하지 않는다) · 아니면 기록을 새로 시작한 시각 · 그것도 없으면 −∞(처음부터). */
export function jobHorizon({ full = false, oldestAt = null, epoch = null } = {}) {
  if (full) return isFin(oldestAt) && oldestAt > 0 ? oldestAt : Infinity;
  return isFin(epoch) && epoch > 0 ? epoch : -Infinity;
}

/**
 * Bareos 원장 보기(registry.js jobDigests 한 줄) → 관측용 잡(순수 — 공급자 routes/api/veeam.js backupObserveData 가 쓴다 · 시험이 실제 보기 모양으로 부른다).
 *   끝난 실행은 lastRun 과 recentRuns 양쪽에 같은 jobid 로 들어 있다 — 한 번만(연속 실패를 두 번 세지 않게 · 판정 축 F1).
 *   완결 근거: 보기가 가득 찼으면(RECENT_RUNS_VIEW) 가장 오래된 끝난 실행 앞은 밀려났을 수 있다 · 기록을 새로 시작한 시각(runsEpoch) 앞은 없다.
 * @param {object} j jobDigests 한 줄
 * @param {(jobid:any)=>string} [msgOf] jobid → 첫 오류 줄
 */
export function bareosJobView(j, msgOf = () => '') {
  const recent = Array.isArray(j?.recentRuns) ? j.recentRuns : [];
  const seen = new Set(); const runs = [];
  for (const r of [j?.lastRun, ...recent]) {
    if (!r) continue;
    const k = r.jobid != null ? String(r.jobid) : `t${r.endedAt ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    runs.push({ jobid: r.jobid ?? null, status: r.status, startedAt: r.startedAt ?? null, endedAt: r.endedAt ?? null, msg: String(msgOf(r.jobid) || '') });
  }
  const ends = recent.map((r) => Number(r?.endedAt)).filter((t) => Number.isFinite(t) && t > 0);
  const ep = Number(j?.runsEpoch);
  return { vmId: j?.vmId, vmName: j?.vmName, enabled: j?.enabled !== false, missing: !!j?.missingInDirector, lastOkAt: j?.lastOkAt ?? null, createdAt: j?.createdAt ?? null, runs,
    full: recent.length >= RECENT_RUNS_VIEW, oldestAt: ends.length ? Math.min(...ends) : null, epoch: Number.isFinite(ep) && ep > 0 ? ep : null,
    ...(j?.demo === true ? { demo: true } : {}) };   // 데모 잡(데모 Director 원장 — 출처 표지 · 반증 5회차)
}

/**
 * 인벤토리 VM → vCenter 별 묶음(순수 — 공급자 routes/api/veeam.js backupObserveData 가 쓴다). **그 vCenter 네임스페이스의 VM 만**
 *   (반증 18회차 E1 한 겹 더 — 원장 VM 키 · VM 사실에는 법인이 없어 다른 법인 id 로 온 VM 이 그 법인 VM 과 섞였다. 수집기는 늘 `${vc.id}:<moref>` 로 만들고
 *   중앙 정제(routes/central.js sanitizeInventoryList ownIds)가 먼저 뺀다 — 정제 전에 저장된 위임 캐시 · 다른 경로를 여기서 한 번 더 막는다).
 *   반증 19회차 E1': 머리말만 보면 'corp' 와 'corp:dr' 이 함께 등록된 곳에서 'corp:dr:vm-7' 이 'corp' VM 으로 묶였다 — 최장 프리픽스(`util/vcNamespace.js`)로 가른다.
 * @param {object[]} vms 스냅샷 VM
 * @param {Iterable<string>} [knownVcIds] 알려진 vCenter id(스냅샷 vCenter 목록 — 끈 것 포함). VM 의 vcenterId 는 늘 더한다.
 */
export function ownVmsByVc(vms, knownVcIds = []) {
  const list = Array.isArray(vms) ? vms : [];
  const known = new Set([...(knownVcIds || [])].map((x) => String(x ?? '')).filter(Boolean));
  for (const vm of list) if (vm?.vcenterId != null && vm.vcenterId !== '') known.add(String(vm.vcenterId));
  const shadowsOf = new Map();
  const by = new Map();
  for (const vm of list) {
    const vc = vm?.vcenterId;
    if (vc == null || vc === '' || typeof vm.id !== 'string') continue;
    let sh = shadowsOf.get(vc);
    if (!sh) { sh = namespaceShadows(String(vc), known); shadowsOf.set(vc, sh); }
    if (!inVcNamespace(vm.id, String(vc), sh)) continue;
    const a = by.get(vc);
    if (a) a.push(vm); else by.set(vc, [vm]);
  }
  return by;
}

/**
 * 공급자 자료 → 관측(obs) · 관측 범위(seen). 순수.
 * @param {{vcs?:Array, clones?:Array, now?:number}} a
 *   vcs[]: { id, veeam?: { state, at, demo?, vms:[{id,name,lr,lrt,lrs,msg,msgPub}] },
 *            bareos?: { mapped, resultsKnown, partial, at, demo?, jobs:[{vmId,vmName,enabled,missing,full,oldestAt,epoch,demo?,runs:[{jobid,status,startedAt,endedAt,msg}]}] } }
 *   clones[]: { vc, key, name, at(데이터 시각 — 0 이면 모름), target:boolean, full, oldestAt, demo?, runs:[{at,ok,kind,skipped,detail,ms}] }
 * @returns {{obs:object[], seen:object[]}}
 *   obs: { product, vc, vm, name, endedAt, startedAt, state, reason, reasonPub, runId, demo, old? }
 *   seen: { product, vc, fresh, dataAt, targets:string[]|null, horizon:number|null, windowMs:number|null, src?:string|null, demo, olds?:string[] }
 *     old · olds = 옛 판(3.86) 원장 키가 새 키와 다른 VM 의 옛 키(반증 18회차 F1 — 그런 VM 이 없으면 칸이 없다 · backupStore 가 업그레이드 뒤 옛 줄을 알아본다).
 *     src = 그 법인 결과의 출처(복제 — 'local' · 'edge:<담당 엣지>'). 출처가 바뀐 틈은 잃은 틈이다(옛 출처가 끝낸 실행을 새 출처 기록은 모른다 — 반증 F5).
 *   **demo = 이 관측이 데모(목) 자료에서 왔는가**(반증 5회차 · 사용자 결정 '출처 표지 + 데모 파일 분리' — 원장 파일을 가른다). 자료를 만든 곳이 정한 표지를 그대로 옮긴다:
 *     Veeam 은 블록 표지(공급자 — 데모 Veeam 결과 · 목 인벤토리 · 목으로 채운 vCenter) · Bareos 관측은 잡 표지 · Bareos 범위는 블록 표지(데모 Director)이고 대상은 같은 출처의 잡만 ·
 *     복제는 잡 표지(법인 · 출처마다 범위 하나). 모드로 정하지 않는다(데모 모드의 실제 복제 기록은 실제 — F2).
 */
export function observeOf({ vcs = [], clones = [], now = Date.now() } = {}) {
  const obs = []; const seen = [];
  const okTime = (t) => isFin(t) && t > 0 && t <= now + CLOCK_SKEW_MS;
  for (const vc of Array.isArray(vcs) ? vcs : []) {
    const id = ledgerVcId(vc?.id);   // 원장 법인 id = 원래 id — 지금 사실(backupFacts)과 같은 함수 하나(반증 16회차)
    if (!id) continue;
    const v = vc.veeam;
    if (v && v.state !== 'unlinked') {
      const demo = v.demo === true;
      const fresh = v.state === 'ok' && okTime(v.at);
      const targets = []; const olds = new Set();
      for (const m of Array.isArray(v.vms) ? v.vms : []) {
        const vm = ledgerVmId(m?.id);
        if (!vm) continue;
        targets.push(vm);
        const old = oldKeyOf(m.id, vm);
        if (old) olds.add(old);
        const st = veeamStateOf(m.lr);
        if (!st || !okTime(m.lrt)) continue;
        obs.push({ product: 'veeam', vc: id, vm, name: str(m.name), endedAt: m.lrt, startedAt: isFin(m.lrs) && m.lrs <= m.lrt ? m.lrs : null, state: st,
          reason: st === 'ok' ? null : textOrNull(m.msg), reasonPub: st === 'ok' ? null : textOrNull(m.msgPub), runId: null, demo, ...(old ? { old } : {}) });
      }
      seen.push({ product: 'veeam', vc: id, fresh, dataAt: fresh ? Math.min(v.at, now) : null, targets: fresh ? targets : null, horizon: null, windowMs: null, demo, ...(olds.size ? { olds: [...olds] } : {}) });
    }
    const b = vc.bareos;
    if (b && b.mapped === true) {
      // 잘린 조회(partial)는 신선하지 않다 — 그때의 원장으로 그날을 다 봤다고 말하지 않는다(엣지 · 판정 축 반증)
      const fresh = b.resultsKnown === true && b.partial !== true && okTime(b.at);
      // 범위(신선함 · 데이터 시각)는 Director 정보 — 그 출처(데모 Director 면 데모)의 범위 하나만 쓰고, 대상 · 완결 근거는 같은 출처의 잡만 센다.
      //   다른 출처 잡(데모 Director 를 쓰는 동안 남아 있는 실제 원장 잡)의 실행은 관측으로만 싣는다 — 그 출처 범위를 지어내지 않는다.
      const bDemo = b.demo === true;
      const targets = []; const olds = new Set();
      let horizon = -Infinity;
      for (const j of Array.isArray(b.jobs) ? b.jobs : []) {
        const vm = ledgerVmId(j?.vmId);
        if (!vm) continue;
        const old = oldKeyOf(j.vmId, vm);
        if (old) olds.add(old);
        const jDemo = j.demo === true;
        if (jDemo === bDemo) {
          if (j.enabled !== false && j.missing !== true) targets.push(vm);
          horizon = Math.max(horizon, jobHorizon(j));
        }
        const seenJob = new Set();
        for (const r of Array.isArray(j.runs) ? j.runs : []) {
          const st = bareosStateOf(r?.status);
          if (!st || !okTime(r.endedAt)) continue;
          const rid = r.jobid != null ? String(r.jobid).slice(0, 32) : null;
          if (rid && seenJob.has(rid)) continue;
          if (rid) seenJob.add(rid);
          const msg = st === 'ok' ? null : textOrNull(r.msg);
          obs.push({ product: 'bareos', vc: id, vm, name: str(j.vmName), endedAt: r.endedAt, startedAt: isFin(r.startedAt) && r.startedAt <= r.endedAt ? r.startedAt : null,
            state: st, reason: msg, reasonPub: msg, runId: rid, demo: jDemo, ...(old ? { old } : {}) });
        }
      }
      seen.push({ product: 'bareos', vc: id, fresh, dataAt: fresh ? Math.min(b.at, now) : null, targets: fresh ? targets : null, horizon: fresh ? horizon : null, windowMs: BAREOS_WINDOW_MS, demo: bDemo,
        ...(olds.size ? { olds: [...olds] } : {}) });
    }
  }
  // 복제 — 법인 · 출처(데모 잡 · 실제 잡)마다 잡을 모아 관측 범위 하나(데이터 시각 = 그 묶음 잡 출처 중 가장 이른 것 — 지금 보고가 없는 잡이 있으면 그 법인은 오래됨).
  const cloneBy = new Map();
  for (const c of Array.isArray(clones) ? clones : []) {
    const vc = ledgerVcId(c?.vc); const key = ledgerVmId(c?.key);
    if (!vc || !key) continue;
    const demo = c.demo === true;
    const gk = `${demo ? 1 : 0}|${vc}`;
    const g = cloneBy.get(gk) || { vc, demo, at: Infinity, targets: [], horizon: -Infinity, src: null, olds: new Set() };
    if (c.target === true) g.targets.push(key);
    const old = oldKeyOf(c.key, key);
    if (old) g.olds.add(old);
    const cs = typeof c.src === 'string' && c.src ? c.src : null;
    g.src = g.src == null ? cs : (g.src === cs ? g.src : 'mixed');
    g.at = Math.min(g.at, okTime(c.at) ? c.at : -Infinity);
    g.horizon = Math.max(g.horizon, jobHorizon({ full: c.full === true, oldestAt: c.oldestAt, epoch: null }));
    cloneBy.set(gk, g);
    const seenAt = new Set();
    for (const h of Array.isArray(c.runs) ? c.runs : []) {
      const st = cloneStateOf(h);
      if (!st || !okTime(h.at) || seenAt.has(h.at)) continue;
      seenAt.add(h.at);
      obs.push({ product: 'clone', vc, vm: key, name: str(c.name), endedAt: h.at, startedAt: isFin(h.ms) && h.ms >= 0 && h.ms <= h.at ? h.at - h.ms : null, state: st,
        reason: st === 'ok' ? null : textOrNull(h.detail), reasonPub: st === 'ok' ? null : '복제 백업 실패 — 사유는 백업 › VM 백업 화면', runId: null, demo, ...(old ? { old } : {}) });
    }
  }
  for (const g of cloneBy.values()) {
    const fresh = isFin(g.at) && g.at > 0;
    seen.push({ product: 'clone', vc: g.vc, fresh, dataAt: fresh ? Math.min(g.at, now) : null, targets: fresh ? g.targets : null, horizon: fresh ? g.horizon : null, windowMs: null, src: g.src, demo: g.demo,
      ...(g.olds.size ? { olds: [...g.olds] } : {}) });
  }
  return { obs, seen };
}

/**
 * 신선한 관측 하나가 덮는 날과 그 틈이 잃은 것이 있는지(순수).
 *   직전 데이터 시각(prevAt)에서 이번(at)까지의 틈을 그 틈에 걸친 모든 날에 매긴다. 처음 관측(prevAt 없음)이면 그날 00시부터를 틈으로 본다.
 * @param {number|null} prevAt
 * @param {number} at
 * @param {{dayOf:Function, dayStartOf:Function, product:string, horizon?:number|null, windowMs?:number|null}} o
 * @returns {{advance:boolean, segs:Array<[number, number, boolean]>}} segs = [day, gapMs, lossy] · advance=false 면 데이터 시각이 앞으로 가지 않았다(같은 읽기)
 */
export function coverSegments(prevAt, at, { dayOf, dayStartOf, product, horizon = null, windowMs = null }) {
  if (!isFin(at) || at <= 0) return { advance: false, segs: [] };
  const hasPrev = isFin(prevAt) && prevAt > 0;
  if (hasPrev && at <= prevAt) return { advance: false, segs: [] };
  const from = hasPrev ? prevAt : dayStartOf(dayOf(at));
  const gap = at - from;
  // 완결 시작점을 모르면(+∞ · null) 잃었다고 본다 — 다 봤다고 지어내지 않는다
  const h = typeof horizon === 'number' && !Number.isNaN(horizon) ? horizon : Infinity;
  const segs = [];
  for (let d = dayOf(from); d <= dayOf(at); d++) {
    const segStart = Math.max(from, dayStartOf(d));
    let lossy;
    if (!HISTORY_PRODUCTS.has(product)) lossy = gap > VEEAM_GAP_MAX_MS;
    else lossy = h > segStart || (isFin(windowMs) && windowMs > 0 && at - segStart > windowMs);
    segs.push([d, gap, lossy]);
  }
  return { advance: true, segs };
}

/**
 * 그날 그 법인 · 백업을 확정할 판정(순수).
 * @param {{product:string, day:number, dayEnd:number, firstDay:number|null, cursorAt:number|null, seenRow?:{maxGap:number|null, lossy?:boolean|number}|null}} a
 * @returns {'known'|'unknown'|null} null = 확정하지 않음(적재 전)
 */
export function sealStatus({ product, day, dayEnd, firstDay, cursorAt, seenRow }) {
  if (firstDay == null || day < firstDay) return null;
  if (!(isFin(cursorAt) && cursorAt >= dayEnd)) return 'unknown';   // 날이 끝난 뒤 신선하게 보지 못했다
  if (!seenRow || numOrNull(seenRow.maxGap) == null) return 'unknown';   // 그날을 덮은 틈이 없다(모름 — 0 이 아니다)
  if (seenRow.lossy) return 'unknown';
  if (!HISTORY_PRODUCTS.has(product) && seenRow.maxGap > VEEAM_GAP_MAX_MS) return 'unknown';
  return 'known';
}
/** 확인 불가로 확정한 날을 다시 볼 백업인가(실행 기록이 남는 쪽만 — Veeam 은 덮인 결과가 돌아오지 않는다). */
export const refillable = (product) => HISTORY_PRODUCTS.has(product);

/**
 * 그날 관측 → VM 마다 마지막 결과 · 수(순수).
 * @param {Array<{vm,endedAt,state}>} obsRows 그날 그 법인 · 백업의 관측
 * @param {string[]|null} targets 그날 대상(그날 신선 관측 때의 목록). null 이면 대상 · 실행 없음은 모름(null) — 다른 날 목록으로 지어내지 않는다
 *   (반증 F3 · R1 — 뒤 날 목록은 그사이 생긴 잡을 대상으로 지어내 '실행 없음' 을, 교집합은 죽은 동안의 날을 '대상 0 · 실행 없음 0' 으로 지어냈다).
 */
export function sealCounts(obsRows, targets) {
  const last = new Map();
  for (const o of Array.isArray(obsRows) ? obsRows : []) {
    if (!o || !BK_STATES.includes(o.state)) continue;
    const cur = last.get(o.vm);
    if (!cur || o.endedAt > cur.endedAt) last.set(o.vm, o);
  }
  const known = Array.isArray(targets);
  const T = known ? new Set([...targets, ...last.keys()]) : null;
  const c = { targets: known ? T.size : null, ended: last.size, ok: 0, warn: 0, fail: 0, norun: known ? 0 : null };
  for (const o of last.values()) c[o.state] += 1;
  if (known) for (const vm of T) if (!last.has(vm)) c.norun += 1;
  return { counts: c, last: [...last.values()] };
}

/** 실행 목록(끝난 시각 무관 순서) → 맨 끝에서부터 이어진 실패 횟수(순수). 끝난 시각이 같은 줄은 한 실행이다(lastRun 과 기록에 같은 실행이 겹쳐 들어온다 — F1). */
export function failStreak(runs) {
  const list = (Array.isArray(runs) ? runs : []).filter((r) => r && BK_STATES.includes(r.state) && isFin(r.endedAt)).sort((a, b) => b.endedAt - a.endedAt);
  let n = 0; let prevAt = null;
  for (const r of list) {
    if (r.endedAt === prevAt) continue;
    prevAt = r.endedAt;
    if (r.state !== 'fail') break;
    n += 1;
  }
  return n;
}

/**
 * 백업 항목 판정(컨펌 ④ ⑤ — 2026-11-28 사용자 결정 '연속 실패만 이상').
 *   이상 = 지금 실패이고 연속 2회 이상 실패 · 또는 마지막 성공이 7일 넘음 / 주의 = 지금 실패(한 번) · 또는 마지막 성공이 3일 넘음.
 *   확인 불가 = 이 법인 결과를 지금 읽지 못함(그 밖의 판정보다 앞서지 않는다 — 아는 실패는 그대로 센다).
 * @param {{failNow?:number, failRepeat?:number, rpo7?:number, rpo3?:number, unknown?:boolean}} c
 * @returns {'crit'|'warn'|'unknown'|'ok'}
 */
export function backupJudge({ failNow = 0, failRepeat = 0, rpo7 = 0, rpo3 = 0, unknown = false } = {}) {
  if (failRepeat > 0 || rpo7 > 0) return 'crit';
  if (failNow > 0 || rpo3 > 0) return 'warn';
  if (unknown) return 'unknown';
  return 'ok';
}

/* ───────────────────────── 보고서 3절 ───────────────────────── */

/** 묶음 합 — tu = 대상을 모르는 알았음 줄 수. 그 줄은 대상에 끝난 수만 더하고(하한) 실행 없음에는 더하지 않는다(화면 '≥ n' · 모든 알았음 줄이 모르면 '—'). */
const zero = () => ({ t: 0, e: 0, ok: 0, w: 0, f: 0, n: 0, kd: 0, ud: 0, tu: 0 });
const pz = () => ({ e: 0, f: 0, ok: 0, w: 0, kd: 0, ud: 0 });
const addInto = (a, b) => { for (const k of Object.keys(a)) a[k] += Number(b?.[k]) || 0; return a; };
/** 성공률(%) — 끝난 백업 중 성공 + 경고. 끝난 백업이 없으면 null('—'). 소수 둘째 자리. */
export const rateOf = (c) => (c && c.e > 0 ? Math.round(((c.ok + c.w) / c.e) * 10_000) / 100 : null);
/** '0101' 꼴 날 표지 — 날마다 확정 줄(알았음 · 확인 불가 · 확정 대기)이 있으면 1. */
const maskOf = (arr) => arr.map((x) => (x ? '1' : '0')).join('');
const maskUnion = (masks, len) => { const out = new Array(len).fill(0); for (const m of masks) for (let i = 0; i < len; i++) if (String(m || '')[i] === '1') out[i] = 1; return out; };
/** 상한 안에서 법인마다 최소 몇 줄은 남기고, 나머지는 전체 순서로 채운다(결과는 전체 순서). */
function capFair(list, total, perCorp) {
  if (list.length <= total) return list;
  const keep = new Set(); const per = new Map();
  for (let i = 0; i < list.length; i++) { const vc = list[i].vc; const n = per.get(vc) || 0; if (n < perCorp) { keep.add(i); per.set(vc, n + 1); } }
  for (let i = 0; i < list.length && keep.size < total; i++) keep.add(i);
  return list.filter((_, i) => keep.has(i));
}

/**
 * 확정 결과 · 실패 VM → 3절 문서(순수 — 법인 단위로 담아 범위로 자를 수 있게 한다. 합계는 backupSummary 가 다시 낸다).
 * @param {object} a
 * @param {number[]} a.days 기간의 날(dayIndex)
 * @param {Array} a.dayRows pr_bk_day 행 { day, product, vc, status, targets, ended, ok, warn, fail, norun }
 * @param {Array} a.vmRows pr_bk_vmday 실패 행 { day, product, vm, vc, state, name, endedAt, reason, reasonPub }
 * @param {number[]} [a.prevDays] 앞 기간의 날(같은 길이)
 * @param {Array} [a.prevDayRows] 앞 기간의 확정 결과
 * @param {Array<{product,vc,day}>} [a.pending] 확정할 때가 지났는데 그 법인을 날 끝 뒤 아직 보지 못해 기다리는 줄(확인 불가로 센다 — 부분 합을 숨기지 않는다 · F12)
 * @param {Map<string,{streak:number,lastOkAt:number|null}>} [a.vmFacts] `${product}|${vm}` → 연속 실패 · 마지막 성공
 * @param {Map<string,Array<{day,state}>>} [a.strips] `${product}|${vm}` → 날마다 마지막 결과(주간 줄무늬 — 7일 이하 기간만)
 * @param {Array} [a.now] 지금 실패 상태 [{ vc, product, vm, name }]
 * @param {boolean} [a.nowOk] 지금 결과 공급자를 읽었는가(false 면 '지금 실패' 는 모름)
 * @param {Iterable<string>} [a.nowUnknown] 지금 결과를 다 읽지 못한 `${vc}|${product}`(그 법인의 '지금 실패' 는 모름 — 부분 합으로 세지 않는다 · M6 · F4 · 실은 백업만)
 * @param {Iterable<string>|null} [a.nowSeen] 지금 관측한 법인(공급자 자료의 vCenter) — 주면 그 밖의 법인은 Veeam · Bareos 지금 결과를 읽지 않은 것으로 센다(반증 13회차 · 실은 백업에 Veeam · Bareos 가 있을 때만)
 * @param {string[]} [a.products] 실을 백업(빈 목록은 빈 것 — 전부로 바꾸지 않는다)
 * @param {(day:number)=>string} [a.dayLabel]
 * @param {number|null} [a.firstDay] 적재를 시작한 날
 * @param {number|null} [a.asOf] 마지막 관측 시각
 */
export function buildBackupSection(a) {
  const products = (Array.isArray(a.products) ? a.products : PRODUCTS).filter((p) => PRODUCTS.includes(p));
  const pset = new Set(products);
  const days = Array.isArray(a.days) ? a.days : [];
  const dIdx = new Map(days.map((d, i) => [d, i]));
  const prevDays = Array.isArray(a.prevDays) ? a.prevDays : [];
  const pIdx = new Map(prevDays.map((d, i) => [d, i]));
  const corps = new Map();
  const corpOf = (vc) => {
    let c = corps.get(vc);
    if (!c) {
      c = { vc, p: Object.fromEntries(products.map((p) => [p, zero()])), d: days.map(() => [0, 0, 0, 0, 0, 0]),
        s: Object.fromEntries(products.map((p) => [p, days.map(() => '-')])), prev: { e: 0, f: 0, ok: 0, w: 0, kd: 0, ud: 0, m: prevDays.map(() => 0) },
        pp: Object.fromEntries(products.map((p) => [p, pz()])), rv: 0, fv: 0, fn: 0, fnu: false, pn: 0 };
      corps.set(vc, c);
    }
    return c;
  };
  // d[i] = [끝남, 성공, 경고, 실패, 확인 불가 줄(법인 · 백업), 알았음 줄(법인 · 백업)] — 확인 불가 줄은 수에 넣지 않는다
  const real = new Set();
  for (const r of Array.isArray(a.dayRows) ? a.dayRows : []) {
    if (!r || !pset.has(r.product) || !dIdx.has(r.day)) continue;
    real.add(`${r.day}|${r.product}|${r.vc}`);
    const c = corpOf(String(r.vc));
    const p = c.p[r.product];
    const i = dIdx.get(r.day);
    const di = c.d[i];
    c.s[r.product][i] = r.status === 'known' ? 'k' : 'u';
    if (r.status !== 'known') { p.ud += 1; di[4] += 1; continue; }
    p.kd += 1; di[5] += 1;
    p.e += Number(r.ended) || 0; p.ok += Number(r.ok) || 0; p.w += Number(r.warn) || 0; p.f += Number(r.fail) || 0;
    // 대상을 모르는 날 — 대상은 적어도 그날 끝난 수(하한이 끝난 수보다 작아 보이지 않게 · 반증 3회차 N3) · 실행 없음은 더하지 않는다
    if (r.targets == null) { p.tu += 1; p.t += Number(r.ended) || 0; } else { p.t += Number(r.targets) || 0; p.n += Number(r.norun) || 0; }
    di[0] += Number(r.ended) || 0; di[1] += Number(r.ok) || 0; di[2] += Number(r.warn) || 0; di[3] += Number(r.fail) || 0;
  }
  for (const r of Array.isArray(a.pending) ? a.pending : []) {
    if (!r || !pset.has(r.product) || !dIdx.has(r.day) || real.has(`${r.day}|${r.product}|${r.vc}`)) continue;
    const c = corpOf(String(r.vc));
    const i = dIdx.get(r.day);
    c.p[r.product].ud += 1; c.d[i][4] += 1; c.pn += 1; c.s[r.product][i] = 'u';
  }
  for (const r of Array.isArray(a.prevDayRows) ? a.prevDayRows : []) {
    if (!r || !pset.has(r.product) || !pIdx.has(r.day)) continue;
    const c = corpOf(String(r.vc));
    c.prev.m[pIdx.get(r.day)] = 1;
    const pp = c.pp[r.product];
    if (r.status !== 'known') { c.prev.ud += 1; pp.ud += 1; continue; }
    c.prev.kd += 1; c.prev.e += Number(r.ended) || 0; c.prev.f += Number(r.fail) || 0; c.prev.ok += Number(r.ok) || 0; c.prev.w += Number(r.warn) || 0;
    pp.kd += 1; pp.e += Number(r.ended) || 0; pp.f += Number(r.fail) || 0; pp.ok += Number(r.ok) || 0; pp.w += Number(r.warn) || 0;
  }
  // 실패 VM — (백업, VM) 하나에 한 줄(기간 안 실패한 날 수 · 마지막 실패). 경고는 세지만 목록에 넣지 않는다(실패만 조치 대상).
  const byVm = new Map();
  for (const r of Array.isArray(a.vmRows) ? a.vmRows : []) {
    if (!r || r.state !== 'fail' || !pset.has(r.product) || !dIdx.has(r.day)) continue;
    const k = `${r.product}|${r.vm}`;
    const cur = byVm.get(k);
    if (!cur) byVm.set(k, { product: r.product, vc: String(r.vc), vm: String(r.vm), name: str(r.name), failDays: 1, day: r.day, endedAt: numOrNull(r.endedAt), reason: r.reason || null, reasonPub: r.reasonPub || null });
    else {
      cur.failDays += 1;
      if (r.day > cur.day) Object.assign(cur, { day: r.day, endedAt: numOrNull(r.endedAt), name: str(r.name) || cur.name, reason: r.reason || null, reasonPub: r.reasonPub || null, vc: String(r.vc) });
    }
  }
  const facts = a.vmFacts instanceof Map ? a.vmFacts : new Map();
  const failList = [...byVm.values()].map((x) => {
    const f = facts.get(`${x.product}|${x.vm}`) || {};
    return { ...x, streak: numOrNull(f.streak), lastOkAt: numOrNull(f.lastOkAt) };
  }).sort((x, y) => (y.failDays - x.failDays) || ((y.streak ?? 0) - (x.streak ?? 0)) || ((y.endedAt ?? 0) - (x.endedAt ?? 0)) || x.vm.localeCompare(y.vm));
  for (const x of failList) { const c = corpOf(x.vc); c.fv += 1; if (x.failDays >= 2) c.rv += 1; }
  const strips = a.strips instanceof Map ? a.strips : null;
  const stripOk = !!strips && days.length > 1 && days.length <= STRIP_DAYS_MAX;
  const repeatAll = failList.filter((x) => x.failDays >= 2);
  const repeat = capFair(repeatAll, REPEAT_ROWS_MAX, REPEAT_ROWS_PER_CORP).map((x) => {
    if (!stripOk) return x;
    const m = new Map((strips.get(`${x.product}|${x.vm}`) || []).map((s) => [s.day, s.state]));
    const ds = corps.get(x.vc)?.s?.[x.product] || [];
    // 그날 관측이 있으면 그 결과 · 없으면 그날 확정 상태로(확정 · 알았음 = 실행 없음 · 확인 불가 = 모름 · 확정 전 = 적재 전)
    return { ...x, strip: days.map((d, i) => m.get(d) || (ds[i] === 'k' ? 'none' : ds[i] === 'u' ? 'unknown' : 'pre')) };
  });
  const nowOk = a.nowOk !== false;
  const nowList = nowOk ? (Array.isArray(a.now) ? a.now : []).filter((x) => x && pset.has(x.product)) : [];
  for (const x of nowList) corpOf(String(x.vc)).fn += 1;
  // 지금 결과를 못 읽은 (법인, 백업) — 이 절에 실은 백업의 것만(실지 않은 백업의 '모름' 이 다른 백업의 지금 실패를 빼지 않게 — 반증 F7)
  for (const k of a.nowUnknown || []) {
    // 반증 13회차 F2: 키는 `${vc}|${product}` — vCenter id 에 '|' 가 있을 수 있어(등록부는 제어 문자만 막는다) 마지막 '|' 로 가른다
    const ks = String(k); const cut = ks.lastIndexOf('|');
    const vc = cut < 0 ? ks : ks.slice(0, cut); const product = cut < 0 ? '' : ks.slice(cut + 1);
    if (product && !pset.has(product)) continue;
    // 반증 12회차: 이번 기간 원장 줄이 없는 법인(기간 중 새로 등록 · 적재를 켠 첫 기간)의 '모름' 도 버리지 않는다 — 지금 실패는 corpOf 로 세면서 모름만 버리면
    //   그 법인을 못 읽었다는 사실이 어디에도 안 나오고 빈 합 0 을 '아는 0' 으로 썼다. 법인 줄(확정 결과 없음)이 3절 표에 생긴다(사용자 결정 — 부분 수정).
    corpOf(vc).fnu = true;
  }
  // 반증 13회차 근거 2: 지금 관측에 없는 법인(비활성 · 지운 vCenter — 원장 줄은 기간 안에 있다)은 Veeam · Bareos 지금 결과를 읽지 않았다 — '아는 0' 으로 합에 넣지 않는다
  //   (사용자 결정 구조 '모르는 법인은 빼고 아는 법인의 합' 을 그대로 — 복제만 실은 절은 공급자를 보지 않으므로 해당 없음)
  if (nowOk && a.nowSeen != null && products.some((p) => p !== 'clone')) {
    const seen = new Set([...a.nowSeen].map(String));
    for (const c of corps.values()) if (!seen.has(c.vc)) c.fnu = true;
  }
  const sealedMask = maskUnion([...corps.values()].map((c) => maskOf(c.d.map((x) => x[4] + x[5] > 0))), days.length);
  return {
    v: 2, products, days: days.map((d) => ({ day: d, label: a.dayLabel ? a.dayLabel(d) : String(d) })), prevDays: prevDays.length,
    firstDay: numOrNull(a.firstDay), sealedDays: sealedMask.filter(Boolean).length, asOf: numOrNull(a.asOf), nowOk,
    corps: [...corps.values()].map((c) => ({ vc: c.vc, p: c.p, d: c.d, s: Object.fromEntries(Object.entries(c.s).map(([k, v]) => [k, v.join('')])),
      prev: { e: c.prev.e, f: c.prev.f, ok: c.prev.ok, w: c.prev.w, kd: c.prev.kd, ud: c.prev.ud, m: maskOf(c.prev.m) }, pp: c.pp,
      // 견줄 수 있는 (법인, 백업) 쌍 — 두 기간 모든 날이 알았음(확인 불가 · 확정 대기 · 적재 전 없음) — 앞 기간은 이 쌍끼리만 견준다(반증 R7)
      pc: Object.fromEntries(products.map((p) => [p, c.p[p].kd === days.length && c.p[p].ud === 0 && c.pp[p].kd === prevDays.length && c.pp[p].ud === 0 && prevDays.length > 0 ? 1 : 0])),
      rv: c.rv, fv: c.fv, fn: c.fn, fnu: c.fnu, pn: c.pn })),
    fails: capFair(failList, FAIL_ROWS_MAX, FAIL_ROWS_PER_CORP), failsTotal: failList.length,
    repeat, repeatTotal: repeatAll.length,
    now: nowList.slice(0, FAIL_ROWS_MAX).map((x) => ({ vc: String(x.vc), product: x.product, vm: String(x.vm), name: str(x.name) })),
  };
}

/**
 * 3절 합계(순수 — 문서를 범위로 자른 뒤에도 같은 함수로 다시 낸다 · 화면 · HTML · 메일이 이 값을 쓴다).
 *   알았음 줄(kd)이 0 인 묶음의 수는 '모름' 이다(0 이 아니다 — 화면은 '—'). 앞 기간은 확정된 날 수(sealed / days)를 함께 낸다 — 다 확정되지 않았으면 견주지 않는다.
 *   '지금 실패' 는 지금 결과를 다 읽은 법인만 더하고(nowPartial = 빠진 법인 수) · 공급자를 못 읽었으면 null.
 */
export function backupSummary(sec) {
  if (!sec || !Array.isArray(sec.corps)) return null;
  const products = sec.products || PRODUCTS;
  const byP = Object.fromEntries(products.map((p) => [p, zero()]));
  const total = zero();
  const prev = { e: 0, f: 0, ok: 0, w: 0, kd: 0, ud: 0 };
  const days = (sec.days || []).map((d) => ({ day: d.day, label: d.label, e: 0, ok: 0, w: 0, f: 0, u: 0, k: 0 }));
  const prevLen = Number(sec.prevDays) || 0;
  let corpsWithUnknown = 0; let failNow = 0; let nowPartial = 0; let repeatVms = 0; let pending = 0;
  const curLen = (sec.days || []).length;
  // why = 견주지 못한 쌍의 원인별 수(한 쌍이 여럿일 수 있다 — 반증 5회차 F6: 'none' 의 원인 글이 실제 원인과 다르게 '확인 불가인 날' 로만 말했다).
  //   curGap 이번 기간에 확정 줄이 없는 날(적재 전 · 등록에서 빠짐 · 아직 확정할 때가 안 됨 — 확정 대기는 줄 없음이 아니라 확인 불가(ud)로 센다 · 반증 6회차 R6-5) · prevGap 앞 기간에 그 쌍의 확정 줄이 없는 날 · unk 어느 기간이든 확인 불가로 확정한 날
  const cmp = { cur: pz(), prev: pz(), pairs: 0, of: 0, why: { curGap: 0, prevGap: 0, unk: 0 } };
  for (const c of sec.corps) {
    for (const p of products) {
      const has = (c.p?.[p]?.kd || 0) + (c.p?.[p]?.ud || 0) + (c.pp?.[p]?.kd || 0) + (c.pp?.[p]?.ud || 0) > 0;
      if (!has) continue;
      cmp.of += 1;
      if (c.pc?.[p] === 1) { cmp.pairs += 1; addInto(cmp.cur, c.p[p]); addInto(cmp.prev, c.pp[p]); continue; }
      const cu = c.p?.[p] || {}; const pv = c.pp?.[p] || {};
      if ((cu.kd || 0) + (cu.ud || 0) < curLen) cmp.why.curGap += 1;
      if ((pv.kd || 0) + (pv.ud || 0) < prevLen) cmp.why.prevGap += 1;
      if ((cu.ud || 0) + (pv.ud || 0) > 0) cmp.why.unk += 1;
    }
    let unk = false;
    for (const p of products) { addInto(byP[p], c.p?.[p]); addInto(total, c.p?.[p]); if ((c.p?.[p]?.ud || 0) > 0) unk = true; }
    if (unk) corpsWithUnknown += 1;
    addInto(prev, c.prev);
    (c.d || []).forEach((x, i) => { if (!days[i]) return; days[i].e += x[0]; days[i].ok += x[1]; days[i].w += x[2]; days[i].f += x[3]; days[i].u += x[4]; days[i].k += x[5]; });
    if (c.fnu) nowPartial += 1; else failNow += c.fn || 0;
    repeatVms += c.rv || 0; pending += c.pn || 0;
  }
  const prevSealed = maskUnion(sec.corps.map((c) => c.prev?.m), prevLen).filter(Boolean).length;
  const sealedDays = days.filter((d) => d.k + d.u > 0).length;
  return {
    total: { ...total, rate: rateOf(total) }, products: Object.fromEntries(products.map((p) => [p, { ...byP[p], rate: rateOf(byP[p]) }])),
    prev: { ...prev, rate: rateOf(prev), known: prev.kd > 0, sealed: prevSealed, days: prevLen, full: prevLen > 0 && prevSealed === prevLen },
    cmp: { ...cmp, cur: { ...cmp.cur, rate: rateOf(cmp.cur) }, prev: { ...cmp.prev, rate: rateOf(cmp.prev) } },
    days, unknownCorpDays: total.ud, corpsWithUnknown, pending,
    // 반증 11회차: 모든 법인이 '지금 결과 모름' 으로 빠졌으면 아는 값이 없다 — 빈 합 0 이 아니라 모름(null · '못 읽은 값은 0 이 아니다').
    //   뺀 법인 수(nowPartial)는 그대로 두어 글이 '법인 N곳은 지금 결과를 다 읽지 못함' 을 말한다(반증 12회차 — '모두 못 읽음' 은 일부를 읽은 법인에 틀린 말). 범위 판본도 이 함수로 다시 세므로 같다.
    failNow: sec.nowOk === false || (sec.corps.length > 0 && nowPartial === sec.corps.length) ? null : failNow, nowPartial: sec.nowOk === false ? null : nowPartial,
    repeatVms, fails: sec.failsTotal ?? (sec.fails || []).length,
    coverage: { sealed: sealedDays, days: days.length, firstDay: sec.firstDay ?? null, full: days.length > 0 && sealedDays === days.length },
  };
}

/**
 * 앞 기간 견주기 — 두 기간 모든 날을 안 (법인, 백업) 쌍끼리만(반증 R7: 한 법인의 확인 불가 하루가 전체 견주기를 막지 않게 · 부분 합끼리는 견주지 않는다 — 판정 F6).
 *   'all' = 모든 쌍이 견줄 수 있다(합계 그대로) · 'some' = 일부 쌍만(그 쌍의 합으로 · 몇 쌍인지 함께) · 'none' = 견줄 쌍이 없다 · null = 앞 기간이 없는 회차.
 */
export function prevMode(s) {
  if (!s?.prev?.days || !s.cmp) return null;
  if (!s.cmp.pairs) return 'none';
  return s.cmp.pairs === s.cmp.of ? 'all' : 'some';
}
/** 합계 그대로 견줄 수 있는가(모든 쌍). 웹 periodicReportText.js 와 같은 판정. */
export const prevComparable = (s) => prevMode(s) === 'all';
/**
 * 'none'(견줄 쌍이 없음)의 원인 — 메일 · 채널 · HTML · 화면이 같은 말을 한다(반증 4회차 N4: HTML 만 원인을 가르지 않았다). 웹 periodicReportText.js prevNoneCause 와 같은 글(시험 대조).
 *   앞 기간에 적재된 날이 없음 · 일부만 적재됨(적재 전 · 보관 기간 밖) · 날은 다 있는데 두 기간 모든 날을 안 쌍이 없음 — 이때는 **실제로 있는 원인만**
 *   (요약 cmp.why 의 수 — 이번 기간에 확정 줄이 없는 날 · 앞 기간에 그 법인 · 백업의 확정 줄이 없는 날 · 확인 불가 날). 반증 5회차 F6: 예전엔 원인을 모른 채 늘 '확인 불가인 날' 이라 했다.
 *   why 가 없는 요약(옛 문서)은 원인을 붙이지 않는다(지어내지 않는다).
 */
export function prevNoneCause(s) {
  const sealed = Number(s?.prev?.sealed) || 0; const days = Number(s?.prev?.days) || 0;
  if (!sealed) return '앞 기간 적재 없음(적재 전이거나 보관 기간 밖)';
  if (sealed < days) return `앞 기간은 ${sealed} / ${days}일만 적재됨(나머지는 적재 전이거나 보관 기간 밖)`;
  const w = s?.cmp?.why;
  const why = [];
  if (Number(w?.curGap) > 0) why.push('이번 기간에 확정 줄이 없는 날이 있음');
  if (Number(w?.prevGap) > 0) why.push('앞 기간에 확정 줄이 없는 날이 있음');
  if (Number(w?.unk) > 0) why.push('확인 불가 · 확정 대기인 날이 있음');
  return `두 기간 모든 날을 안 법인 · 백업이 없음${why.length ? `(${why.join(' · ')})` : ''}`;
}
/**
 * 대상 · 실행 없음의 하한 — 대상 목록을 모르는 날(tu)이 있으면 '적어도'(대상은 그날 끝난 수를 더한 하한 · 실행 없음은 그날을 뺀 수).
 *   알았음 줄이 없거나 모든 알았음 줄이 대상을 모르면 null(모름 — 0 을 지어내지 않는다). HTML(render kt) · XLSX · 웹(bkAtLeast)이 같은 판정(반증 4회차 N3).
 * @returns {{v:number, atLeast:boolean}|null}
 */
export function lowerBound(c, v) {
  const kd = Number(c?.kd) || 0; const tu = Number(c?.tu) || 0;
  if (!(kd > 0) || tu >= kd) return null;
  return { v: Number(v) || 0, atLeast: tu > 0 };
}

/** 법인 하나의 3절 한 줄(표) — 합계 · 성공률 · 실패한 날 수 · 확인 불가 줄 수 · 앞 기간(그 법인의 알았음 줄 kd 와 함께 — 모르면 화면이 '—'). */
export function backupCorpRow(c, products, nowOk = true) {
  const t = zero();
  for (const p of products || PRODUCTS) addInto(t, c.p?.[p]);
  const failDays = (c.d || []).filter((x) => x[3] > 0).length;
  const ps = products || PRODUCTS;
  const pairs = ps.filter((p) => (c.p?.[p]?.kd || 0) + (c.p?.[p]?.ud || 0) + (c.pp?.[p]?.kd || 0) + (c.pp?.[p]?.ud || 0) > 0);
  const cmp = pairs.length > 0 && pairs.every((p) => c.pc?.[p] === 1);   // 그 법인의 모든 쌍을 견줄 수 있을 때만 앞 기간 칸을 낸다
  return { vc: c.vc, ...t, rate: rateOf(t), failDays, repeatVms: c.rv || 0, failNow: nowOk === false || c.fnu ? null : (c.fn || 0), unknownDays: t.ud, pending: c.pn || 0,
    prev: { e: c.prev?.e || 0, f: c.prev?.f || 0, kd: c.prev?.kd || 0, rate: rateOf(c.prev), cmp } };
}

/** 3절을 보이는 vCenter 로 자른다(범위 계정 — 법인 행 · 실패 목록 · 지금 실패 · 확정 날 수 · 전체 수는 법인별 수로 다시). allowed 가 null 이면 그대로. */
export function scopeCutBackup(sec, allowed) {
  if (!sec || !allowed || !Array.isArray(sec.corps)) return sec;
  const keep = (x) => allowed.has(String(x?.vc));
  const corps = sec.corps.filter(keep);
  const sealedDays = maskUnion(corps.map((c) => maskOf((c.d || []).map((x) => x[4] + x[5] > 0))), (sec.days || []).length).filter(Boolean).length;
  return { ...sec, corps, sealedDays, firstDay: null,   // 적재 시작 날은 전 법인 커서의 값이라 범위 판본에 싣지 않는다(S-1)
    fails: (sec.fails || []).filter(keep), failsTotal: corps.reduce((n, c) => n + (c.fv || 0), 0),
    repeat: (sec.repeat || []).filter(keep), repeatTotal: corps.reduce((n, c) => n + (c.rv || 0), 0), now: (sec.now || []).filter(keep), scoped: true };
}

/** 비관리자 판본 — 실패 사유 원문 대신 공개 문구(Veeam = 상세 화면과 같은 가림 · 복제 = 화면 안내 · Bareos = 상태 글자). */
export function publicBackup(sec) {
  if (!sec) return sec;
  const pub = (x) => ({ ...x, reason: x.reasonPub || null, reasonPub: undefined });
  return { ...sec, fails: (sec.fails || []).map(pub), repeat: (sec.repeat || []).map(pub) };
}

/**
 * 회차 행렬에 싣는 3절 요약(보관함 목록이 문서를 읽지 않고 범위로 다시 센다).
 *   { t:[끝남, 실패, 확인 불가 줄, 알았음 줄], vc:{ [vc]:[끝남, 실패, 확인 불가 줄, 알았음 줄, 날 표지] }, days, sealed } · 꺼짐 { off:true } · 오류 { error:true }
 */
export function backupMatrixOf(sec) {
  if (!sec) return null;
  if (sec.off) return { off: true };
  if (sec.error) return { error: true };
  if (!Array.isArray(sec.corps)) return null;
  const vc = {}; const t = [0, 0, 0, 0];
  for (const c of sec.corps) {
    const s = zero();
    for (const p of sec.products || PRODUCTS) addInto(s, c.p?.[p]);
    vc[c.vc] = [s.e, s.f, s.ud, s.kd, maskOf((c.d || []).map((x) => x[4] + x[5] > 0))];
    t[0] += s.e; t[1] += s.f; t[2] += s.ud; t[3] += s.kd;
  }
  return { t, vc, days: (sec.days || []).length, sealed: sec.sealedDays ?? null };
}
/** 행렬 요약 → 보이는 vCenter 만의 수(범위 계정 목록). known = 알았음 줄 수(0 이면 수는 모름 — 화면 '—'). */
export function backupFromMatrix(bk, allowed) {
  if (!bk) return null;
  if (bk.off) return { off: true };
  if (bk.error) return { error: true };
  const days = bk.days ?? null;
  if (!allowed) return { ended: bk.t?.[0] ?? 0, fail: bk.t?.[1] ?? 0, unknown: bk.t?.[2] ?? 0, known: bk.t?.[3] ?? 0, days, sealed: bk.sealed ?? null };
  let e = 0; let f = 0; let u = 0; let k = 0; const masks = [];
  for (const [vc, v] of Object.entries(bk.vc || {})) {
    if (!allowed.has(vc)) continue;
    e += Number(v?.[0]) || 0; f += Number(v?.[1]) || 0; u += Number(v?.[2]) || 0; k += Number(v?.[3]) || 0; masks.push(v?.[4]);
  }
  return { ended: e, fail: f, unknown: u, known: k, days, sealed: Number.isFinite(days) ? maskUnion(masks, days).filter(Boolean).length : null };
}
