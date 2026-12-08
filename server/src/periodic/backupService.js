/**
 * periodic/backupService.js — 백업 성공 · 실패 현황(보고서 3절 · v3.59 · 설계 §9)의 연결부: 10분 관측 틱 · 3절 조립 · 백업 항목 판정 자료.
 *   규칙은 backupLedger.js(순수), DB 는 backupStore.js. **새로 수집하지 않는다** — Veeam 결과 · Bareos 원장은 라우트 공급자(backup-observe — Detail 과 같은 VM 행),
 *   VM 백업(복제)은 잡 원장 · 엣지 보고를 읽는다. B&R · Director · 법인 엣지를 부르지 않는다.
 *  · 중앙 전용(정기 점검 보고와 같다) · 관측은 서버 전체에서 동시 1건 · 관측 실패는 상태에 남기고(무음 실패 금지) 다음 틱에 다시 본다.
 */
import { periodicProvider } from './providers.js';
import { dayIndex, dayLabel } from '../util/dayKey.js';
import {
  PRODUCTS, CAPTURE_MS, SEAL_LAG_MS, observeOf, veeamStateOf, bareosStateOf, cloneStateOf, failStreak, buildBackupSection, LEDGER_KEEP, ledgerVcId, restoreVcIds,
} from './backupLedger.js';
import * as bs from './backupStore.js';
import { isMockMode } from '../mock/demo/flags.js';
import { periodicDbAbsent, demoLedgerAbsent, demoLedgerGen, DEMO_RETRY_MS } from './db.js';
import { isMockSiteId } from '../mock/generator.js';
import { isVmCloneDemoJob, isVmCloneSimRun } from '../mock/demo/vmclone.js';
import { inRetryWindow } from '../util/jsonFileRead.js';

const DAY = 86_400_000;
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const KNOWN_MAX = 200_000;
const KNOWN_KEEP_MS = 3 * DAY;
/** 복제 잡 기록 보관 개수(vmclone/store.js HISTORY_MAX · 엣지 보고 slice(-30)) — 이 수가 차 있으면 그보다 앞 실행은 밀려났다. 세 값이 같음은 시험이 고정한다(반증 9회차 관찰). */
export const CLONE_HISTORY_KEEP = 30;
let _busy = false;
let _last = null;           // { at, ok, reason?, inserted, sealed, resealed, ms, vcs, clones, demo?, droppedDemo? }
const _known = new Map();   // `${출처}|${product}|${vm}|${endedAt}` → endedAt — 이미 넣은 관측(같은 결과를 틱마다 다시 쓰지 않게 · 재시작하면 비어 OR IGNORE 가 거른다)
let _knownGen = 0;          // 데모 원장 세대(손상으로 옮겨 새로 만들면 바뀐다 — 새 파일에 없는 관측을 '이미 넣음' 으로 건너뛰지 않게 · 반증 6회차 R6-3)
let _knownMock = null;      // _known 을 채운 관측의 모드 — 모드가 바뀌면 비운다(데모 원장을 비운 뒤 같은 관측을 '이미 넣음' 으로 건너뛰지 않게)

const kOf = (o) => `${o.demo ? 1 : 0}|${o.product}|${o.vm}|${o.endedAt}`;
function remember(list, now) {
  for (const o of list) _known.set(kOf(o), o.endedAt);
  // 나이로 정리(관측마다 — 성능 축 P8: 18만 키를 넘을 때만 지우면 큰 환경에서 3주 넘게 자랐다)
  for (const [k, t] of _known) if (now - t > KNOWN_KEEP_MS) _known.delete(k);
  while (_known.size > KNOWN_MAX) _known.delete(_known.keys().next().value);
}

/** 날 표기 'MM-DD (요)'. */
export function dayText(d) {
  const iso = dayLabel(d);
  if (!iso) return String(d);
  const wd = WD[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  return `${iso.slice(5)} (${wd})`;
}

/**
 * VM 백업(복제) 잡 → 관측 자료. 실행 위치는 Detail 의 Clone 칸(vmclone/jobState.js)과 같은 판정 하나 — execTargetOf:
 *   중앙 직접 수집이면 이 노드의 잡 기록(데이터 시각 = 지금) · 엣지 위임이면 **지금 담당 엣지**의 보고(데이터 시각 = 그 보고를 받은 시각) ·
 *   담당 엣지가 아직 보고하지 않았거나 불일치 · 미확정이면 모름(at 0 — 그 법인은 오래됨 · 확인 불가. 이 노드의 빈 기록으로 '실행 없음' 을 지어내지 않는다 — 엣지 축 E1 · E2).
 *   실행은 기록(history)에서만 센다(lastRun 은 같은 실행의 사본이고, 스냅샷 경고 덧붙이기가 시각만 새로 바꾼다 — 판정 축 F1 · F9).
 *   엣지 시각은 원래 값을 쓴다(수신 시각으로 자르면 보고마다 같은 실행의 시각이 바뀌어 관측이 여러 줄이 된다 — E3). 미래 시각은 observeOf 가 받지 않는다.
 * @returns {Promise<Array|null>} 잡 원장을 못 읽었으면 null(모름 — 빈 목록으로 '잡 없음' 을 지어내지 않는다 · E4)
 */
async function cloneSources(now) {
  try {
    const store = await import('../vmclone/store.js');
    if (store.jobsLoadError()) return null;
    const { execTargets, edgeStateOf } = await import('../vmclone/dispatch.js');
    const { rpoOf, lastSuccessAt } = await import('../vmclone/rpo.js');
    const { loadVcenterConfig } = await import('../config.js');
    const { listInventory } = await import('../central/inventory.js');
    const { getDataSource } = await import('../runtime-settings.js');
    let mock = false; try { mock = getDataSource() === 'mock'; } catch { mock = false; }
    let vcs = []; try { vcs = loadVcenterConfig().vcenters || []; } catch { vcs = []; }
    let inv = []; try { inv = listInventory() || []; } catch { inv = []; }
    const targets = execTargets(vcs, inv, { mock });
    // 실제 실행의 자료를 만든 곳 = **모드와 무관한** 실제 실행 위치(반증 7회차): 데모 모드는 모든 잡을 이 노드가 모의 실행하지만(execTargetOf mock → local),
    //   엣지 위임 잡의 실제 실행 기록은 그 엣지의 보고다 — 이 노드의 기록(모의 실행 · 위임 전의 낡은 기록)을 실제 줄로 쓰면 그날을 '실행 없음' 으로 확정할 수 있다.
    const realTargets = mock ? execTargets(vcs, inv, { mock: false }) : targets;
    const sourceOf = (tg, j) => {
      const src = tg.where === 'edge' ? `edge:${String(tg.agent || '').toLowerCase()}` : tg.where;
      if (tg.where === 'local') return { hist: Array.isArray(j.history) ? j.history : [], lastRun: j.lastRun || null, at: now, src };
      if (tg.where === 'edge') {
        const e = edgeStateOf(tg.agent);
        const st = e?.jobs?.get?.(j.id);
        if (st) return { hist: Array.isArray(st.history) ? st.history : [], lastRun: st.lastRun || null, at: Number(e.at) || 0, src };
      }
      return { hist: null, lastRun: null, at: 0, src };
    };
    const out = [];
    for (const j of store.listJobs()) {
      const vc = String(j.vcenterId || '');
      if (!vc) continue;
      const tg = targets.get(vc) || { where: 'none' };
      const rtg = realTargets.get(vc) || { where: 'none' };
      const ms = sourceOf(tg, j);                              // 지금 모드의 실행 위치 — 데모 잡 · 모의 실행의 자료
      const rs = rtg === tg ? ms : sourceOf(rtg, j);          // 실제 실행 위치 — 실제 실행의 자료
      // 출처 표지는 **실행마다**(반증 6회차 R6-1 — 모드와 무관): 데모 잡(데모 시드 · 표지 전 시드는 합성 사본 ref)의 실행은 모두 데모이고, 실제 잡의 실행 가운데
      //   데모(mock) 모드 모의 실행(isVmCloneSimRun — vCenter 에 붙지 않고 성공을 적는다)도 데모다. 그 자료를 만든 곳이 모의 실행기이기 때문이다.
      //   잡 하나가 출처마다 한 줄(실제 실행만 · 모의 실행만)이 되어 원장 파일이 갈린다. 실제 줄의 RPO · 마지막 성공도 실제 실행으로만 센다.
      const demoJob = isVmCloneDemoJob(j);
      const def = { enabled: j.enabled !== false && !demoJob, schedule: j.schedule, createdAt: j.createdAt, ...(j.suspended ? { suspended: j.suspended } : {}) };
      /** 자료 s 에서 pick 에 드는 실행만으로 한 줄. */
      const mk = (s, demo, pick) => {
        const known = s.hist != null;
        const h = known ? s.hist : [];
        const all = h.length ? h : (s.lastRun ? [{ ...s.lastRun, kind: s.lastRun.kind || 'backup' }] : []);
        const ats = h.map((x) => Number(x?.at)).filter((v) => Number.isFinite(v) && v > 0);
        const runs = all.filter(pick);
        const job = { ...def, history: runs, lastRun: s.lastRun && pick(s.lastRun) ? s.lastRun : null };
        const r = known ? rpoOf(job, now) : null;
        return {
          vc, key: `job:${j.id}`, name: j.vmName, at: s.at, known, src: s.src,
          // 완결 근거는 기록 전체로(출처와 무관하게 보관 상한이 오래된 줄을 밀어낸다)
          full: h.length >= CLONE_HISTORY_KEEP, oldestAt: ats.length ? Math.min(...ats) : null,
          createdAt: Number(j.createdAt) > 0 ? Number(j.createdAt) : null, enabled: def.enabled && !j.suspended,
          target: known && r != null, runs, rpo: r, lastOkAt: known ? lastSuccessAt(job) : null, ...(demo ? { demo: true } : {}),
        };
      };
      if (demoJob) { out.push(mk(ms, true, () => true)); continue; }
      out.push(mk(rs, false, (x) => !isVmCloneSimRun(x)));
      const msAll = ms.hist?.length ? ms.hist : (ms.lastRun ? [ms.lastRun] : []);
      if (msAll.some(isVmCloneSimRun)) out.push(mk(ms, true, isVmCloneSimRun));
    }
    return out;
  } catch { return null; }
}

/**
 * 출처 판정 하나(반증 6회차 R6-2): 이 관측 · 지금 결과(출처 표지 demo)를 지금 모드(mock = isMockMode())의 보고가 쓰는가.
 *   읽기 원장 고르기({ demo: isMockMode() })와 같은 규칙 — 데모 모드는 데모 출처만 · 그 밖은 실제 출처만.
 */
export function sameOrigin(demo, mock) { return (demo === true) === (mock === true); }

/* ── 옛 기록 가르기(한 번 — 사용자 결정 '목 사이트 id + 등록부에 없음') ── */
let _splitDone = false;
let _split = null;          // 진행 중인 가르기(관측 · 읽기 · 정리가 같은 것을 기다린다)
let _splitNote = null;      // 마지막 가르기 결과(적재 상태) — { at, ok, moved?, postponed?, reason? }
let _splitFailAt = 0;       // 마지막 가르기 실패(미룸 아님) 시각 — DEMO_RETRY_MS 안에는 다시 하지 않는다(매 관측 · 회차마다 표 다섯 개를 다시 훑지 않게 · 반증 6회차 R6-3)
/**
 * 옛 기록의 데모 법인 판정(목 데이터 사이트 id 이고 vCenter 등록부에 그 id 가 없음). 등록부를 못 읽으면 null(미룬다 — 실제 vCenter 를 데모로 옮기지 않게).
 *   등록부는 둘 다 본다 — 화면 등록부(vcenter/registry.js — 손상 · 읽기 오류를 말한다)와 수집 경로(config.loadVcenterConfig — 레거시 위치 · 켠 예제 폴백 포함).
 */
async function legacyDemoVcOf() {
  try {
    const reg = await import('../vcenter/registry.js');
    const { loadVcenterConfig } = await import('../config.js');
    if (reg.registryLoadError()) return null;
    const cfg = loadVcenterConfig();
    if (cfg?.readError) return null;
    const ids = new Set([...reg.loadRegistry(), ...(cfg?.vcenters || [])].map((v) => String(v?.id || '').trim()).filter(Boolean));
    return (vc) => isMockSiteId(vc) && !ids.has(String(vc).trim());
  } catch { return null; }
}
/** 옛 기록 가르기를 (아직이면) 한다 — 진행 중이면 같은 것을 기다린다. 실제 원장 파일이 없으면 할 일이 없다(새로 만들 때 db.js 가 '한 것' 으로 적는다). */
export function ensureLegacySplit({ now = Date.now() } = {}) {
  if (_splitDone) return Promise.resolve(_splitNote);
  if (_split) return _split;
  if (_splitNote && _splitNote.ok === false && !_splitNote.postponed && inRetryWindow(Date.now(), _splitFailAt + DEMO_RETRY_MS, DEMO_RETRY_MS)) return Promise.resolve(_splitNote);   // 시계가 뒤로 가면 곧바로 다시(공용 판정)
  _split = (async () => {
    if (periodicDbAbsent()) { _splitDone = true; return (_splitNote = { at: now, ok: true, moved: 0 }); }
    const isDemoVc = await legacyDemoVcOf();
    if (!isDemoVc) return (_splitNote = { at: now, ok: false, postponed: true, reason: 'vCenter 등록부를 읽지 못해 옛 백업 적재 가르기를 미뤘습니다(다음 관측에 다시 합니다)' });
    const r = await bs.splitLegacyDemo({ isDemoVc, now });
    if (!r.ok) { _splitFailAt = Date.now(); return (_splitNote = { at: now, ok: false, reason: `옛 백업 적재 가르기를 하지 못했습니다: ${r.reason}` }); }
    _splitDone = true;
    if (r.moved) { _known.clear(); console.log(`[periodic-report] 옛 백업 적재 중 데모 자료(목 사이트 · 등록부에 없음 ${r.vcs.length}개 법인) ${r.moved}줄을 데모 원장으로 옮겼습니다`); }
    return (_splitNote = { at: now, ok: true, moved: r.moved || 0 });
  })().catch((e) => { _splitFailAt = Date.now(); return (_splitNote = { at: now, ok: false, reason: `옛 백업 적재 가르기 실패: ${String(e?.message || e).slice(0, 160)}` }); })
    .finally(() => { _split = null; });
  return _split;
}

/**
 * 관측 한 번(서비스 틱이 CAPTURE_MS 마다 부른다). 적재를 끈 설정이면 부르지 않는다.
 *   관측마다 출처(demo — observeOf)대로 원장을 나눠 쓴다 — 실제 출처는 실제 원장, 데모 출처는 **데모 모드일 때만** 데모 원장(live 에 온 데모 출처 — auto 모드가 목으로 채운
 *   vCenter 의 Veeam 짝 · 데모 복제 잡 — 는 버린다 · F5). 모드는 남길지만 정하고 출처를 정하지 않는다(데모 모드의 실제 복제 기록은 실제 원장으로 — F2).
 * @returns {Promise<{action:string, reason?:string}>}
 */
export async function captureBackups({ now = Date.now() } = {}) {
  if (_busy) return { action: 'busy' };
  const p = periodicProvider('backup-observe');
  if (!p) { _last = { at: now, ok: false, reason: '백업 결과 공급자가 등록되지 않았습니다(라우트를 싣지 않은 실행)' }; return { action: 'no-provider' }; }
  _busy = true;
  const t0 = Date.now();
  try {
    await ensureLegacySplit({ now });   // 옛 기록을 먼저 가른다(미뤄졌으면 새 관측은 그대로 쌓고 다음 관측에 다시 한다)
    const data = await p();
    if (data?.notReady) { _last = { at: now, ok: false, reason: String(data.reason || '아직 준비되지 않았습니다').slice(0, 200) }; return { action: 'not-ready' }; }
    const clones = await cloneSources(now);
    const { obs, seen } = observeOf({ vcs: data?.vcs || [], clones: clones || [], now });
    const keepDemo = isMockMode();
    if (_knownMock !== keepDemo || _knownGen !== demoLedgerGen()) { _known.clear(); _knownMock = keepDemo; _knownGen = demoLedgerGen(); }
    const droppedDemo = keepDemo ? 0 : obs.filter((o) => o.demo).length;
    const parts = [[false, obs.filter((o) => !o.demo), seen.filter((x) => !x.demo)]];
    if (keepDemo) parts.push([true, obs.filter((o) => o.demo), seen.filter((x) => x.demo)]);
    const sum = { inserted: 0, sealed: 0, resealed: 0 };
    const errs = [];
    for (const [demo, o, sn] of parts) {
      const label = demo ? '데모 원장' : '';
      // 데모 원장은 쓸 것이 있거나 이미 있을 때만 연다(데모 모드에서 데모 출처가 없는 관측이 빈 파일을 만들지 않게 — 확정은 날이 바뀌면 해야 해서 파일이 있으면 한다)
      if (demo && !o.length && !sn.length && demoLedgerAbsent()) continue;
      const fresh = o.filter((x) => !_known.has(kOf(x)));
      const r = await bs.recordCapture({ obs: fresh, seen: sn, now, demo });
      if (!r.ok) { errs.push(`${label ? `${label} ` : ''}적재하지 못했습니다: ${r.reason}`); continue; }
      remember(fresh, now);
      sum.inserted += r.inserted || 0;
      const sl = await bs.sealDue({ now, dirty: r.dirty || [], demo });
      if (!sl.ok) { errs.push(`${label ? `${label} ` : ''}확정하지 못했습니다: ${sl.reason}`); continue; }
      sum.sealed += sl.sealed ?? 0; sum.resealed += sl.resealed ?? 0;
    }
    _last = { at: now, ok: !errs.length, ...(errs.length ? { reason: errs.join(' · ').slice(0, 300) } : {}), ...sum,
      ...(keepDemo ? { demo: true } : {}), ...(droppedDemo ? { droppedDemo } : {}),
      ...(_splitNote && !_splitNote.ok ? { splitNote: _splitNote.reason } : {}),
      ms: Date.now() - t0, vcs: (data?.vcs || []).length, clones: clones == null ? null : clones.length, ...(clones == null ? { cloneNote: 'VM 백업 잡 원장을 읽지 못했습니다' } : {}) };
    return errs.length ? { action: 'db-fail', reason: _last.reason } : { action: 'ok' };
  } catch (e) {
    _last = { at: now, ok: false, reason: String(e?.message || e).slice(0, 200) };
    return { action: 'error', reason: _last.reason };
  } finally { _busy = false; }
}

/** 화면 '적재 상태'(관측 주기 · 확정 지연 · 보관 상한은 서버 값 — 화면이 숫자를 박지 않는다). */
export async function ledgerStatus() {
  const info = await bs.backupLedgerInfo({ demo: isMockMode() });   // 데모 모드는 데모 원장(그 모드의 3절이 읽는 원장)
  return { captureMs: CAPTURE_MS, sealLagMs: SEAL_LAG_MS, last: _last, busy: _busy, db: info, keep: LEDGER_KEEP };
}

/**
 * 백업 항목 판정 자료(회차마다 한 번 — ctx.cache). 공급자를 지금 부르고(저장된 결과), 연속 실패는 적재 원본과 합친다.
 *   provider.ok=false 면 Veeam · Bareos 는 확인 불가(리더가 사유를 싣는다) · cloneOk=false 면 복제 잡 원장을 못 읽음.
 *   nowUnknown = 지금 결과를 다 읽지 못한 법인(Veeam 일부 · Director 결과 모름 · 복제 보고 없음) — 3절 '지금 실패' 는 그 법인을 부분 합으로 세지 않는다.
 * @returns {Promise<{provider:{ok:boolean, reason?:string}, cloneOk:boolean, at:number, vcs:Map<string,object>, now:Array, nowUnknown:Set<string>, nowSeen:Set<string>|null}>} nowUnknown = `${vc}|${product}` · nowSeen = 공급자 자료에 있는 vCenter(공급자를 못 읽으면 null)
 */
export async function backupFacts(ctx) {
  if (ctx?.cache?.has('backup-facts')) return ctx.cache.get('backup-facts');
  const run = (async () => {
    const now = ctx?.now ?? Date.now();
    const p = periodicProvider('backup-observe');
    let data = null; let provider = { ok: true };
    if (!p) provider = { ok: false, reason: '백업 결과 공급자가 등록되지 않았습니다' };
    else {
      try { data = await p(); } catch (e) { provider = { ok: false, reason: `백업 결과를 읽지 못했습니다: ${String(e?.message || e).slice(0, 120)}` }; }
      if (data?.notReady) provider = { ok: false, reason: String(data.reason || '아직 준비되지 않았습니다') };
    }
    if (!provider.ok) data = null;
    const clones = await cloneSources(now);
    const vcs = new Map();
    const nowList = [];
    const nowUnknown = new Set();
    const vcOf = (id) => { let x = vcs.get(id); if (!x) { x = { veeam: null, bareos: null, clone: null }; vcs.set(id, x); } return x; };
    const ageOf = (since) => (Number.isFinite(since) && since > 0 ? now - since : null);
    const failKeys = [];
    // 반증 6회차 R6-2: '지금' 도 그 모드의 출처만 — 3절 원장(읽는 원장 = isMockMode())과 같은 판정. live 에 온 데모 출처(목 인벤토리 · 목 채움 vCenter 의 Veeam 짝 ·
    //   데모 Director)는 실제 상태를 모르는 것이라 '모름' 으로 세고, 데모 모드의 실제 출처는 데모 보고에 싣지 않는다(데모 모드 3절이 실제 원장을 읽지 않는 것과 같다).
    const mock = isMockMode();
    const mine = (demo) => sameOrigin(demo, mock);
    for (const vc of data?.vcs || []) {
      const x = vcOf(String(vc.id));
      let v = vc.veeam;
      if (v && v.state !== 'unlinked' && !mine(v.demo)) {
        // live 에 온 데모 출처 — 실제 결과를 모른다: 빼지 않고 '모름(데모 자료)' 로 남긴다(서비스 축 항목이 그 법인을 조용히 빼거나 '연동 없음' 이라 하지 않게 · 반증 7회차 R7-3).
        //   데모 모드에 온 실제 출처는 데모 보고에 싣지 않는다(뺀다).
        if (!mock) { nowUnknown.add(`${ledgerVcId(vc.id)}|veeam`); x.veeam = { state: v.state, unknown: true, demoOrigin: true, vms: 0, fails: [], rpo3: 0, rpo7: 0, rpoUnknown: 0 }; }
        v = null;
      }
      if (v && v.state !== 'unlinked') {
        const f = { state: v.state, unknown: v.state !== 'ok', vms: 0, fails: [], rpo3: 0, rpo7: 0, rpoUnknown: 0 };
        for (const m of v.vms || []) {
          f.vms += 1;
          const age = ageOf(m.lb);
          if (age == null) f.rpoUnknown += 1; else { if (age > 3 * DAY) f.rpo3 += 1; if (age > 7 * DAY) f.rpo7 += 1; }
          if (veeamStateOf(m.lr) === 'fail' && Number.isFinite(m.lrt)) { f.fails.push({ vm: String(m.id), name: m.name, endedAt: m.lrt, lastOkAt: Number.isFinite(m.lb) ? m.lb : null }); failKeys.push(`veeam|${m.id}`); }
        }
        if (f.unknown) nowUnknown.add(`${ledgerVcId(vc.id)}|veeam`);
        x.veeam = f;
      }
      let b = vc.bareos;
      if (b && b.mapped && !mine(b.demo)) {
        if (!mock) { nowUnknown.add(`${ledgerVcId(vc.id)}|bareos`); x.bareos = { known: false, state: b.state, demoOrigin: true, jobs: 0, fails: [], rpo3: 0, rpo7: 0, rpoUnknown: 0 }; }   // Veeam 과 같은 까닭(R7-3)
        b = null;
      }
      if (b && b.mapped === null) nowUnknown.add(`${ledgerVcId(vc.id)}|bareos`);   // 화면 반증 6회차 S6-1: Bareos 설정을 못 읽어 매핑부터 모름 — 빠뜨리지 않고 '모름' 으로
      if (b && b.mapped) {
        // Director 결과를 모르면(인증 정지 · 조회 실패 · 잘린 조회) 원장의 옛 실패를 '지금 실패' 로 세지 않는다 — Detail(backupVmRows)과 같은 판정(판정 축 F4)
        const known = b.resultsKnown === true && b.partial !== true;
        const f = { known, state: b.state, jobs: 0, fails: [], rpo3: 0, rpo7: 0, rpoUnknown: 0 };
        if (!known) nowUnknown.add(`${ledgerVcId(vc.id)}|bareos`);
        for (const j of b.jobs || []) {
          if (j.enabled === false || j.missing || !mine(j.demo)) continue;   // 다른 출처 잡(데모 Director 를 쓰는 동안 남은 실제 잡 등) — 관측 범위와 같은 규칙
          f.jobs += 1;
          if (!known) continue;
          const runs = (j.runs || []).map((r) => ({ endedAt: r.endedAt, state: bareosStateOf(r.status) })).filter((r) => r.state && Number.isFinite(r.endedAt));
          const age = ageOf(Number.isFinite(j.lastOkAt) ? j.lastOkAt : j.createdAt);
          if (age == null) f.rpoUnknown += 1; else { if (age > 3 * DAY) f.rpo3 += 1; if (age > 7 * DAY) f.rpo7 += 1; }
          const streak = failStreak(runs);
          if (streak > 0) f.fails.push({ vm: String(j.vmId), name: j.vmName, streak, endedAt: runs.sort((a, c) => c.endedAt - a.endedAt)[0]?.endedAt ?? null, lastOkAt: Number.isFinite(j.lastOkAt) ? j.lastOkAt : null });
        }
        x.bareos = f;
      }
    }
    for (const c of clones || []) {
      if (!c.enabled || !mine(c.demo)) continue;   // 데모 잡 · 모의 실행 줄은 데모 모드에만(같은 잡의 실제 실행 줄은 따로 온다 — cloneSources)
      const x = vcOf(c.vc);
      if (!x.clone) x.clone = { jobs: 0, fails: [], rpo3: 0, rpo7: 0, rpoUnknown: 0, unknownJobs: 0, noRunJobs: 0, unknown: false };
      const f = x.clone;
      f.jobs += 1;
      // 담당 엣지가 지금 보고하지 않은 위임 잡 — 결과 · RPO 를 모른다(만든 시각부터 세어 '7일 넘음' 을 지어내지 않는다 — 엣지 축 E1)
      if (!c.known) { f.unknownJobs += 1; f.unknown = true; nowUnknown.add(`${ledgerVcId(c.vc)}|clone`); continue; }
      const runs = (c.runs || []).map((h) => ({ endedAt: Number(h.at), state: cloneStateOf(h) })).filter((r) => r.state && Number.isFinite(r.endedAt));
      const streak = failStreak(runs);
      if (streak > 0) f.fails.push({ vm: c.key, name: c.name, streak, endedAt: runs.sort((a, d) => d.endedAt - a.endedAt)[0]?.endedAt ?? null, lastOkAt: c.lastOkAt ?? null });
      // 컨펌 ⑤ 그대로 — 마지막 성공 3일 · 7일(모든 백업 같은 기준 · 판정 축 F7). 성공이 없으면 만든 시각부터.
      //   반증 7회차 R7-4: 기록이 보관 상한에서 잘렸으면(full) 잘린 앞에 성공이 있었을 수 있다 — 만든 시각부터 세지 않고 남은 기록의 가장 오래된 시각을 하한으로
      //   (그 하한이 7일을 넘을 때만 '7일 넘음' · 아니면 마지막 성공 모름 — 데모 모드의 모의 실행이 실제 기록을 밀어낸 잡이 거짓 '이상' 이 되지 않게).
      //   반증 8회차 R8-1: '지금 결과를 모름' 은 하한과 따로 — 기록이 잘렸는데 이 출처의 실행이 하나도 남지 않은 줄(모의 실행이 실제 기록을 다 밀어냄)만이다.
      //   실행이 남아 있으면 지금 결과는 그 실행이고(30번 연속 실패한 잡 — 실패 중임을 안다) 모르는 것은 마지막 성공뿐이다(법인의 지금 실패를 통째로 빼지 않는다).
      //   그 수(noRunJobs)는 항목 글이 '지금 결과 모름' 으로 밝힌다(반증 9회차 — '지금 실패 0' 만 쓰면 모르는 것을 0 으로 읽힌다).
      if (c.full && !runs.length) { f.noRunJobs += 1; f.unknown = true; nowUnknown.add(`${ledgerVcId(c.vc)}|clone`); }
      if (c.lastOkAt == null && c.full) {
        const floor = ageOf(c.oldestAt);
        if (floor != null && floor > 3 * DAY) f.rpo3 += 1;
        if (floor != null && floor > 7 * DAY) f.rpo7 += 1; else f.rpoUnknown += 1;
      } else {
        const age = ageOf(c.lastOkAt ?? c.createdAt);
        if (age == null) f.rpoUnknown += 1; else { if (age > 3 * DAY) f.rpo3 += 1; if (age > 7 * DAY) f.rpo7 += 1; }
      }
    }
    // Veeam 은 VM 마다 마지막 결과 하나라 연속 실패를 적재 원본으로 센다(지금 결과를 맨 앞에 더한다 — 아직 관측되지 않았을 수 있다)
    const facts = await bs.vmFacts(failKeys, { demo: mock });
    for (const [id, x] of vcs) {
      for (const f of x.veeam?.fails || []) {
        // 마지막 성공(공급자 lb) 뒤의 실행만 — 관측이 빈 동안의 성공은 원본에 없어 그 앞 실패와 이어 세면 '연속' 이 부푼다(반증 F1)
        const runs = (facts.get(`veeam|${f.vm}`)?.runs || []).filter((r) => f.lastOkAt == null || r.endedAt > f.lastOkAt);
        if (!runs.some((r) => r.endedAt === f.endedAt)) runs.push({ endedAt: f.endedAt, state: 'fail' });
        f.streak = failStreak(runs);
        nowList.push({ vc: ledgerVcId(id), product: 'veeam', vm: f.vm, name: f.name });
      }
      for (const f of x.bareos?.fails || []) nowList.push({ vc: ledgerVcId(id), product: 'bareos', vm: f.vm, name: f.name });
      for (const f of x.clone?.fails || []) nowList.push({ vc: ledgerVcId(id), product: 'clone', vm: f.vm, name: f.name });
    }
    // 반증 14회차 K1: 지금 실패 · 모름 · 관측 목록의 법인 id 는 원장과 같은 다듬기(ledgerVcId — 제어 문자 · 앞뒤 공백 · 길이) — String 그대로면 id 에 DEL · 끝 공백이 있는 vCenter 가 원장 법인과 갈려 늘 모름 · 두 줄이 됐다(3절만 — 2절 항목 줄의 키는 그대로)
    // 반증 13회차 근거 2: 지금 관측한 법인(공급자 자료에 있는 vCenter) — 없는 법인(비활성 · 지운 vCenter)의 Veeam · Bareos 지금 결과는 읽지 않은 것이다(3절이 '아는 0' 으로 세지 않게)
    const nowSeen = provider.ok && data ? new Set((data.vcs || []).map((v) => ledgerVcId(v?.id))) : null;
    return { provider, cloneOk: clones != null, at: data?.at ?? now, vcs, now: nowList, nowUnknown, nowSeen };
  })();
  ctx?.cache?.set('backup-facts', run);
  return run;
}

/**
 * 보고서 3절(회차 기간 · 법인 단위 — 범위로 자를 수 있게). 적재가 꺼졌거나 DB 를 못 열면 { off|error } 를 싣는다(지어내지 않는다).
 *   앞 기간은 같은 길이의 바로 앞 날들 · 이번 기간의 실패 VM 줄만 읽는다(조각 사이 양보 — 성능 축 P1).
 * @param {{from:number, to:number, now:number, settings:object, ctx?:object}} a
 */
export async function backupSectionFor({ from, to, now = Date.now(), settings, ctx = null }) {
  const b = settings?.backup || {};
  const products = PRODUCTS.filter((p) => b.products?.[p] !== false);
  if (b.ledger === false) return { v: 2, off: true, products, reason: '하루 치 적재가 꺼져 있습니다 — 일정 · 전달 › 백업 성공 · 실패 현황에서 켜면 그때부터 쌓습니다(꺼져 있던 날은 원본에 기록이 남은 만큼만 채우고, 나머지는 확인 불가로 둡니다)' };
  if (!products.length) return { v: 2, off: true, products, reason: '실을 백업을 하나도 고르지 않았습니다 — 일정 · 전달 › 백업 성공 · 실패 현황에서 고릅니다' };
  const d0 = dayIndex(from); const d1 = dayIndex(to - 1);
  const len = d1 - d0 + 1;
  const demo = isMockMode();   // live 는 실제 원장 · 데모 모드는 데모 원장만 읽는다(데모 원장 분리 — 반증 5회차)
  const split = await ensureLegacySplit({ now });   // 업그레이드 직후 첫 회차가 첫 관측보다 먼저 와도 옛 데모 기록을 싣지 않게
  const got = await bs.ledgerFor({ p0: d0 - len, d0, d1, now, demo });
  if (!got) return { v: 2, error: true, products, reason: '보관 DB 를 열지 못해 백업 적재를 읽지 못했습니다' };
  const inCur = (r) => r.day >= d0 && r.day <= d1;
  const days = []; for (let d = d0; d <= d1; d++) days.push(d);
  const prevDays = []; for (let d = d0 - len; d < d0; d++) prevDays.push(d);
  const facts = ctx ? await backupFacts(ctx).catch(() => null) : null;
  const nowOk = !!facts && (!products.some((p) => p !== 'clone') || facts.provider?.ok) && (!products.includes('clone') || facts.cloneOk);
  const keys = [...new Set(got.vmRows.map((r) => `${r.product}|${r.vm}`))].slice(0, 1000);
  const vmFacts = await bs.vmFacts(keys, { demo });
  // 지금 아는 마지막 성공(공급자 — 적재 원본보다 길게 안다)이 있으면 그것을
  if (facts) {
    for (const x of facts.vcs.values()) for (const p of PRODUCTS) for (const f of x[p]?.fails || []) {
      const k = `${p}|${f.vm}`;
      const cur = vmFacts.get(k);
      if (cur && Number.isFinite(f.lastOkAt) && (cur.lastOkAt == null || f.lastOkAt > cur.lastOkAt)) cur.lastOkAt = f.lastOkAt;
    }
  }
  // 연속 실패는 마지막 성공 뒤의 실행만(관측이 빈 동안의 성공을 원본이 모른다 — 반증 F1)
  for (const cur of vmFacts.values()) if (cur.lastOkAt != null) cur.streak = failStreak((cur.runs || []).filter((r) => r.endedAt > cur.lastOkAt));
  let strips = null;
  if (len > 1 && len <= 7) {
    const byVm = new Map();
    for (const r of got.vmRows) byVm.set(`${r.product}|${r.vm}`, (byVm.get(`${r.product}|${r.vm}`) || 0) + 1);
    strips = await bs.vmDayStates([...byVm.entries()].filter(([, n]) => n >= 2).map(([k]) => k).slice(0, 200), d0, d1, { demo });
  }
  const built = buildBackupSection({
    days, prevDays, dayRows: got.dayRows.filter(inCur), vmRows: got.vmRows, prevDayRows: got.dayRows.filter((r) => r.day < d0), pending: got.pending.filter(inCur),
    vmFacts, strips, now: facts ? facts.now : [], nowOk, nowUnknown: facts ? facts.nowUnknown : [], nowSeen: facts ? facts.nowSeen : null,
    products, dayLabel: dayText, firstDay: got.firstDay, asOf: _last?.ok ? _last.at : null,
  });
  // 반증 15회차: 계산은 원장 id 로 · 문서는 원래 vCenter id 로(경계 한 곳 — 범위 판본 · 법인판 · 이름 · 2절 판정 칸이 원래 id 로 잇는다)
  const sec = restoreVcIds(built, await rawVcIds(facts));
  // 반증 6회차 R6-3: 옛 기록 가르기를 마치지 못한(미룸 · 실패) 채 만든 live 회차 — 보고서를 읽는 사람이 알게 한 줄(적재 상태 화면에만 있으면 독자는 모른다).
  //   법인 이름은 싣지 않는다(범위 판본에도 그대로 간다 — 가를 법인을 아직 모르는 경우도 있다). 반증 7회차 R7-1: 글은 고정 — 사유 원문(내부 코드 · 영문 오류)은
  //   모든 수신자에게 가는 보고서에 싣지 않고 적재 상태 화면(splitNote)에만 둔다.
  if (!demo && split && split.ok === false) sec.legacy = legacyNoteText(split);
  return sec;
}

/** 원래 vCenter id — 지금 사실(공급자 · 복제 잡)과 등록부(화면 등록부 · 수집 경로). 등록부를 못 읽으면 지금 사실의 id 만(되돌릴 id 가 줄 뿐 — 지어내지 않는다). */
async function rawVcIds(facts) {
  const ids = new Set(facts?.vcs ? [...facts.vcs.keys()].map(String) : []);
  try {
    const reg = await import('../vcenter/registry.js');
    if (!reg.registryLoadError()) for (const v of reg.loadRegistry() || []) ids.add(String(v?.id ?? ''));
    const { loadVcenterConfig } = await import('../config.js');
    const cfg = loadVcenterConfig();
    if (!cfg?.readError) for (const v of cfg?.vcenters || []) ids.add(String(v?.id ?? ''));
  } catch { /* 등록부를 못 읽음 — 지금 사실의 id 만 */ }
  return ids;
}

/** 옛 기록 가르기를 마치지 못한 live 회차의 3절 '주의' 글(고정 — 반증 7회차 R7-1). */
export function legacyNoteText(split) {
  const why = split?.postponed ? 'vCenter 등록부를 읽지 못해 ' : '';
  return `${why}앞 판이 실제 원장에 함께 쌓은 데모 법인 기록을 아직 가르지 못했습니다 — 이 회차에 섞여 있을 수 있습니다(사유는 정기 점검 보고 › 일정 · 전달의 적재 상태)`;
}

/**
 * live 의 데모 정리 단계(mock/demo/purge.js): **데모 원장을 비운다**(실제 원장은 건드리지 않는다). 옛 기록 가르기를 먼저 한다(옛 데모 기록도 함께 지우게).
 *   데모 모드면 아무것도 하지 않는다 · 데모 원장 파일이 없으면 만들지 않는다(0) · 관측 중이면 '나중에'(null — 곧 풀리는 일시 상태) · DB 를 못 열면 { error }.
 * @returns {Promise<number|null|{error:string}>} 지운 줄 수
 */
export async function purgeDemoLedger() {
  if (isMockMode()) return 0;
  if (_busy) return null;
  _busy = true;
  try {
    await ensureLegacySplit();
    if (demoLedgerAbsent()) return 0;
    const n = await bs.wipeDemoLedger();
    if (n == null) return { error: '데모 원장(periodic-demo.db)을 열지 못해 정기 보고 백업 적재(데모 기록)를 지우지 못함' };
    if (n > 0) _known.clear();
    return n;
  } catch (e) {
    return { error: `백업 적재(데모 기록)를 지우지 못함: ${String(e?.message || e).slice(0, 120)}` };
  } finally { _busy = false; }
}

export function _resetBackupServiceForTest() { _busy = false; _last = null; _known.clear(); _knownMock = null; _splitDone = false; _split = null; _splitNote = null; _splitFailAt = 0; _knownGen = 0; }
export const _cloneSourcesForTest = cloneSources;
