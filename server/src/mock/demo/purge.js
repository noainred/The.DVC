/**
 * mock/demo/purge.js — 실서비스(live)로 바꾸면 **데모 시드를 걷어 내는 정리 단계 하나**(v3.76.0 — 반증 F1 · F2 · F4 · F5 의 공통 뿌리).
 *
 * 왜: 설치 예제(`packaging/offline/portal.env.example`)가 `DATA_SOURCE=mock` 이라 새 운영 포탈은 첫 기동 때 데모 시드(v3.75.0 — IP 스캔 · 엣지 토큰 ·
 *   백업 실행 · 게스트 조사 · 정기 보고 · SAN 플로우 · 집중 모니터링 · 위키/게시판/이슈)를 설정 폴더에 남긴다. 화면에서 live 로 바꿔도 남은 시드는
 *   '데모 판정 = isMockMode() && …' 을 지나 실제 데이터처럼 다뤄졌다 — 가짜 IP 변화 알림 · IP 충돌 critical · 외부 원장(ipam.db) 가짜 행(F1) ·
 *   샘플 이슈 기한 알림(F2) · central 게이트 403(F4) · 직전 기간 정기 보고 막힘(F5). 소비처마다 isMockMode 가드를 붙이는 대신 **시드 자체를 걷어 낸다**.
 *
 * 규약(랙 · 서비스 인벤토리 데모 정리와 같다 — mock/demo/rack.js purgeRackDemoIfLive):
 *  · mock 이면 아무것도 하지 않는다 · **저장된 데이터 소스를 못 읽으면 지우지 않는다**(getDataSource 는 그때 env 기본값 mock 을 live 로 판정한다 — 그 판정으로 지우면
 *    파일 하나 못 읽은 동안 데모 설치본의 데모가 사라진다).
 *  · 각 저장소의 정리 함수는 **데모 표지가 있는 것만**(mock- 엣지 · vbr_mock- · tok_mock- · demo:true · mock-gscan- · demo-seed · 'demo' 수집) 지운다 —
 *    사람이 만든 것은 그대로. 사람이 쓰는 저장소(위키 · 게시판 · 이슈)는 **전부 넣은 샘플이고 손이 닿지 않았을 때만** 비운다(섞였으면 남기고 알린다).
 *  · 저장소마다 따로 try — 하나가 실패해도 나머지는 돈다. 지운 것이 있으면 콘솔 경고 한 줄 + 감사 한 건(`demo.purge`).
 *  · 진행 중인 정리를 공유한다(동시에 두 번 돌지 않는다). 각 정리는 지울 것이 없으면 쓰지 않는다(파일을 새로 만들지 않는다).
 *  · 부르는 곳: 기동 감시(`startDemoPurgeWatch` — live 면 바로 · 60초마다 · mock 이면 아무것도 안 함) · 데이터 소스 변경 라우트(PUT /data-source).
 *    live 로 바뀐 뒤 처음 몇 번(`LIVE_PASSES`)만 돈다 — 전환 직전에 시작된 비동기 넣기(정기 보고 백필 · SAN 플로우 시드)가 늦게 쓰는 것까지 걷는다.
 *    다시 mock 이 되면 횟수를 새로 센다.
 *  · **mock 을 거친 뒤 한 번**(재반증 3차 — C3 · C4 · N8b 의 공통 뿌리): 예전엔 횟수가 프로세스 메모리라 mock 을 거친 적 없는 live 설치본도 기동마다 처음 5번
 *    정리를 돌았다 — 데모 엣지와 같은 이름의 사람 엣지 자료를 재기동마다 지우고, 섞여서 남긴 저장소의 '지우지 않은 것' 감사를 재기동마다 쌓았다.
 *    이제 상태 파일(`demo-purge-state.json` — {v:2, gen, purgedGen})에 'mock 을 봤다' 와 '정리를 끝냈다' 를 적고, **mock 을 본 뒤 끝난 정리가 있으면 돌지 않는다**.
 *    '끝났다' = 이번 live 구간의 마지막 회차(LIVE_PASSES 번째)가 모든 단계를 해냈다(못 함 · 오류 · 건너뜀 없음 · 중간에 mock 으로 돌아가지 않음).
 *    상태 파일이 없거나 못 읽으면 예전처럼 돈다(모르면 정리한다 — 데모가 실서비스에 남는 쪽이 더 나쁘다).
 *  · 재반증 4차: **벽시계를 견주지 않는다**(S3a — 시계가 되돌아가면 mock 을 거쳐도 '끝냄' 이 이겼다). mock 구간을 볼 때마다 세대(gen)를 하나 올리고,
 *    끝낸 정리는 그 회차를 시작할 때의 세대를 적는다(purgedGen) — gen > purgedGen 이면 다시 정리한다. 손상된 상태 파일은 보존본(.corrupt.*)으로 옮긴 뒤에만
 *    새로 쓴다(S3b — 옮기지 못하면 쓰지 않는다). 백업 복원은 이 파일을 '다시 정리 필요' 로 적용한다(S1 — backup/stagedRestore.js: 복원된 저장소에는
 *    정리가 보증하지 않는 판본이 섞이고, 스캔 결과 · 이력 · SQLite 는 번들에 없다 — 옛 live 판본의 '끝냄' 이 새 설치의 데모를 영영 남겼다).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../../util/atomicWrite.js';
import { isMockMode } from './flags.js';
import { DEMO_EDGES } from './edge.js';
import { dataSourceUnread } from '../../runtime-settings.js';
import { logAudit } from '../../audit.js';

export const LIVE_PASSES = 5;
export const PURGE_INTERVAL_MS = 60_000;
export const PURGE_STATE_FILE = 'demo-purge-state.json';

const stateFile = () => path.join(config.configDir, PURGE_STATE_FILE);
const intOr = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
/**
 * 정리 상태 — `{ ok:true, gen, purgedGen }` · 파일 없음 `{ ok:false, missing:true }` · 형식이 틀림(손상 · 옛 판) `{ ok:false, corrupt:true }` · 못 읽음(권한 등) `{ ok:false }`.
 * 134회차: 있다/없다를 existsSync 로 가르지 않는다(읽어서 ENOENT 만 없음).
 */
export function readPurgeState() {
  let text;
  try { text = fs.readFileSync(stateFile(), 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { ok: false, missing: true } : { ok: false }; }
  let j;
  try { j = JSON.parse(text); } catch { return { ok: false, corrupt: true }; }
  if (!j || typeof j !== 'object' || Array.isArray(j) || j.v !== 2) return { ok: false, corrupt: true };
  const gen = intOr(j.gen);
  const purgedGen = j.purgedGen === null ? null : intOr(j.purgedGen);
  if (gen == null || (j.purgedGen !== null && (purgedGen == null || purgedGen > gen))) return { ok: false, corrupt: true };
  return { ok: true, gen, purgedGen };
}
function writePurgeState({ gen, purgedGen }) {
  atomicWriteFileSync(stateFile(), JSON.stringify({ v: 2, gen, purgedGen }), { mode: 0o600 });
}
/** 쓰기 전 — 손상본이면 보존본으로 옮긴다(옮기지 못하면 false: 덮지 않는다). 권한 등으로 못 읽었으면 false(지금 값을 모른 채 쓰지 않는다). */
function writableOver(s) {
  if (s.ok || s.missing) return true;
  if (!s.corrupt) return false;
  return preserveCorrupt(stateFile(), 'demo-purge-state') != null;
}
/** 정리가 필요한가 — 상태를 모르면(없음 · 못 읽음 · 손상) 필요하다(예전 동작). 끝난 정리가 없거나 그 뒤에 mock 을 봤으면(세대가 올라갔으면) 필요. */
export function purgeNeeded(s = readPurgeState()) {
  if (!s.ok || s.purgedGen == null) return true;
  return s.gen > s.purgedGen;
}
/**
 * mock 을 봤다고 적는다 — 이미 정리가 필요한 상태(이번 mock 구간을 적었거나 끝낸 정리가 없다)면 쓰지 않는다(분마다 쓰지 않게).
 * 못 읽으면(권한 등) 쓰지 않는다 · 손상이면 보존본으로 옮긴 뒤 새로 쓴다.
 * @returns {boolean} 적었는가
 */
export function noteMockSeen() {
  const s = readPurgeState();
  if (s.ok && purgeNeeded(s)) return false;
  if (!writableOver(s)) return false;
  try { writePurgeState(s.ok ? { gen: s.gen + 1, purgedGen: s.purgedGen } : { gen: 1, purgedGen: null }); return true; } catch (e) {
    console.warn(`[mock] 데모 정리 상태(${PURGE_STATE_FILE})를 쓰지 못했습니다 — live 로 바꾸면 기동마다 정리를 다시 봅니다: ${String(e?.message || e).slice(0, 120)}`);
    return false;
  }
}
/** 그 회차를 시작할 때 본 세대(없음 · 못 읽음 · 손상 = 0). */
function currentGen() { const s = readPurgeState(); return s.ok ? s.gen : 0; }
function notePurged(genAtStart) {
  const s = readPurgeState();
  if (!writableOver(s)) return false;
  try { writePurgeState({ gen: s.ok ? Math.max(s.gen, genAtStart) : genAtStart, purgedGen: genAtStart }); return true; } catch (e) {
    console.warn(`[mock] 데모 정리 상태(${PURGE_STATE_FILE})를 쓰지 못했습니다 — 다음 기동에 정리를 다시 봅니다: ${String(e?.message || e).slice(0, 120)}`);
    return false;
  }
}

/**
 * 정리 단계 목록 — [키, 이름, 정리 함수(→ 지운 수 · 또는 { removed, kept })]. 시험은 deps 로 바꾼다.
 * @param {()=>boolean} shouldStop 긴 단계(스냅샷 이력)가 도중에 멈출지 — 다시 mock 이 됐다(재반증 3차 E1)
 */
async function defaultSteps(shouldStop) {
  const [scan, scanLog, changes, tokens, tokenJobs, runs, portalVms, gscan, periodic, flows, focus, docs, snapDb, gen, reg] = await Promise.all([
    import('../../ipam/scanStore.js'), import('../../ipam/scanLog.js'), import('../../ipam/changeLog.js'),
    import('../../central/agentTokens.js'), import('../../central/tokenApplyJob.js'),
    import('../../veeam/run/runs.js'), import('../../veeam/run/portalVms.js'),
    import('../../security/guestScanScheduler.js'), import('../../periodic/service.js'),
    import('../../sanswitch/flowJobs.js'), import('../../focusmon/service.js'), import('./docs.js'),
    import('../../snaphist/db.js'), import('../generator.js'), import('../../vcenter/registry.js'),
  ]);
  // 재반증 3차 C3: 시드 이름이어도 사람이 개별 토큰을 발급했으면(데모 표지 없음) 사람 엣지다 — 그 엣지의 스캔 자료는 지우지 않는다(토큰 단계와 같은 판정).
  //   토큰 목록을 못 읽으면 스캔 단계는 건너뛴다(모르는 채 지우지 않는다 — 다음 회차 · 다음 기동이 다시 본다).
  let edgePred;
  const isDemoEdge = () => (edgePred === undefined ? (edgePred = tokens.unclaimedSeededEdgePredicate()) : edgePred);
  const scanStep = (fn) => () => { const p = isDemoEdge(); return p ? fn(p) : { skipped: '엣지 토큰 목록을 읽지 못함' }; };
  return [
    ['ipScan', 'IP 스캔(결과 · 이력 · 대역 · 보고 · 실행)', scanStep((p) => {
      const r = scan.purgeDemoScan({ isDemo: p });
      const claimed = DEMO_EDGES.map((e) => e.id).filter((id) => !p(id));   // 사람이 토큰으로 가져간 데모 이름 — 그 엣지 자료는 남겼다(감사에 적는다)
      return claimed.length ? { ...r, kept: claimed.map((id) => `${id}(사람 토큰)`) } : r;
    })],
    ['ipScanLog', 'IP 스캔 로그', scanStep((p) => scanLog.purgeDemoScanLog({ isDemo: p }))],
    ['ipChanges', 'IP 변화 기록', scanStep((p) => changes.purgeDemoChanges({ isDemo: p }))],
    ['agentTokens', '엣지 개별 토큰(데모)', () => tokens.purgeDemoAgentTokens()],
    ['tokenJobs', '엣지 토큰 자동 적용 기록', () => tokenJobs.purgeDemoTokenJobs()],
    ['backupRuns', '백업 실행 기록', () => runs.purgeDemoRuns()],
    ['portalVms', '포탈 백업 VM', () => portalVms.purgeDemoPortalVms()],
    ['guestScans', '게스트 조사 작업', () => gscan.purgeDemoGuestScans()],
    ['periodic', '정기 점검 보고 데모 회차', () => periodic.purgeDemoRuns()],
    ['sanFlows', 'SAN 플로우 기록', () => flows.purgeDemoFlows()],
    ['focusMon', '집중 모니터링 데모 수집', () => focus.purgeDemoRecord()],
    ['docs', '위키 · 게시판 · 이슈 샘플', () => docs.purgeDocsDemo()],
    // 재반증 N8: 스냅샷 이력의 목 vCenter 기록(데모 백필 100일 · mock 동안의 매일 기록) — 목 사이트 id 중 **지금 등록부에 없는 것만**
    //   (예제 파일을 그대로 써서 사이트 id 가 같은 실제 vCenter 의 기록은 지우지 않는다) · 등록부를 못 읽으면 건너뛴다.
    ['snapHist', '스냅샷 이력(목 vCenter 기록)', async () => {
      if (reg.registryLoadError()) return { skipped: 'vCenter 등록부를 읽지 못함' };
      const live = new Set(reg.listRegistry().map((v) => String(v?.id || '')));
      return snapDb.purgeVcentersSnapHist(gen.mockVcenterIdentities().map((s) => s.id).filter((id) => !live.has(id)), { shouldStop });
    }],
  ];
}

/** 정리 결과 하나를 '지운 수' 와 '남긴 사유' 로 — 함수마다 돌려주는 모양이 달라서(수 · 객체 · null). */
function countOf(v) {
  if (Number.isFinite(v)) return { n: v };
  if (v == null) return { n: 0, note: '나중에(지금은 못 함)', incomplete: true };
  if (typeof v === 'object') {
    // 재반증 N4: 오류를 함께 돌려줘도 그때까지 지운 수는 센다(예: IP 스캔은 배정 파일을 못 써도 결과 · 이력은 지운다 — 예전엔 0 으로 쳐 '걷어 냄' 감사가 빠졌다)
    let n = 0;
    for (const [k, x] of Object.entries(v)) if (k !== 'kept' && Number.isFinite(x)) n += x;
    const kept = Array.isArray(v.kept) && v.kept.length ? `사람 손이 닿아 남김: ${v.kept.join(' · ')}` : (typeof v.skipped === 'string' ? `건너뜀: ${v.skipped}` : '');
    const note = [v.error ? `오류: ${String(v.error).slice(0, 80)}` : '', kept].filter(Boolean).join(' · ');
    // '끝냄' 판정(상태 파일) — 오류 · 건너뜀 · 도중 멈춤은 끝내지 못한 것이다('남김' 은 끝낸 것 — 사람 것이라 두기로 정했다)
    const incomplete = Boolean(v.error) || typeof v.skipped === 'string' || v.stopped === true;
    return { n, ...(note ? { note } : {}), ...(incomplete ? { incomplete: true } : {}) };
  }
  return { n: 0 };
}

let _inflight = null;
let _livePasses = 0;          // live 로 본 뒤 돈 횟수(mock 을 보면 0 으로)
let _keptNoted = '';          // 같은 '남김' 을 매번 감사에 쓰지 않게(한 프로세스 안 — 끝난 뒤에는 상태 파일이 정리 자체를 멈춘다)

/**
 * 실서비스(mock 아님)면 데모 시드를 걷어 낸다. mock · 데이터 소스를 못 읽음 · 이번 live 구간의 횟수를 다 썼음 · mock 을 본 뒤 끝낸 정리가 있음이면 null.
 * @param {{mock?:boolean|null, sourceUnread?:Function, steps?:Array, force?:boolean, recordState?:boolean}} o 시험용 — mock 고정 · 단계 주입 · 횟수 · 상태 무시 ·
 *   주입 단계로도 '끝냄' 을 적기(기본: 주입 단계는 실제 저장소를 다 본 것이 아니라 적지 않는다)
 * @returns {Promise<null|{removed:number, by:object, notes:object, stopped?:'mock', done?:true}>}
 */
export function purgeDemoSeedsIfLive({ mock = null, sourceUnread = dataSourceUnread, steps = null, force = false, recordState = false } = {}) {
  const isMock = () => (mock == null ? isMockMode() : !!mock);
  if (isMock()) { _livePasses = 0; if (mock == null) noteMockSeen(); return Promise.resolve(null); }   // 재반증 3차: mock 을 봤다(상태 파일 — 다음 live 에서 정리)
  try { if (sourceUnread()) return Promise.resolve(null); } catch { return Promise.resolve(null); }
  if (_inflight) return _inflight;
  if (!force && _livePasses >= LIVE_PASSES) return Promise.resolve(null);
  if (!force && !purgeNeeded()) return Promise.resolve(null);   // 재반증 3차: mock 을 본 뒤 끝난 정리가 있다 — 사람 자료를 다시 훑지 않는다
  _inflight = (async () => {
    const list = steps || await defaultSteps(isMock);
    if (isMock()) return null;   // 단계를 불러오는 동안 다시 mock 이 됐다
    _livePasses += 1;
    const genAtStart = currentGen();   // 재반증 4차 S3a: 시각 대신 세대 — 이 회차 동안 mock 을 보면 세대가 올라 '끝냄' 뒤에도 다시 정리한다
    const by = {}; const notes = {}; let removed = 0;
    let stopped = false; let complete = true;
    for (const [key, , fn] of list) {
      if (isMock()) { stopped = true; break; }   // 재반증 N3: 정리 도중 다시 mock 이 되면 남은 단계는 하지 않는다(예전엔 끝까지 지웠다)
      let r;
      try { r = await fn(); } catch (e) { r = { error: e?.message || String(e) }; }
      const c = countOf(r);
      if (c.n) { by[key] = c.n; removed += c.n; }
      if (c.incomplete) complete = false;
      if (c.note && c.note !== '나중에(지금은 못 함)') notes[key] = c.note;
      if (c.note === '나중에(지금은 못 함)' && _livePasses >= LIVE_PASSES) _livePasses = LIVE_PASSES - 1;   // 못 한 단계가 있으면 한 번 더 본다
    }
    if (isMock()) stopped = true;   // 마지막 단계 뒤에 바뀌었어도 '끝냄' 으로 적지 않는다
    const names = new Map(list.map(([k, label]) => [k, label]));
    if (removed) {
      const text = Object.entries(by).map(([k, n]) => `${names.get(k) || k} ${n}`).join(' · ');
      console.warn(`[mock] 데이터 소스가 mock 이 아니라 데모 시드를 걷어 냈습니다 — ${text}`);
      try { logAudit({ user: 'system', action: 'demo.purge', target: '', detail: `데이터 소스가 mock 이 아니라 데모(시드) 데이터를 걷어 냄 — ${text}` }); } catch { /* 감사 실패는 정리 결과를 바꾸지 않는다 */ }
    }
    const keptText = Object.entries(notes).map(([k, t]) => `${names.get(k) || k}: ${t}`).join(' / ');
    if (keptText && keptText !== _keptNoted) {
      _keptNoted = keptText;
      console.warn(`[mock] 데모 시드 정리 — 지우지 않은 것: ${keptText}`);
      try { logAudit({ user: 'system', action: 'demo.purge', target: '', detail: `데모(시드) 정리 — 지우지 않은 것: ${keptText}` }); } catch { /* 위와 같다 */ }
    }
    if (stopped) _livePasses = 0;   // 다시 live 가 되면 처음부터 센다
    // 재반증 3차: 이번 live 구간의 마지막 회차가 모든 단계를 해냈으면 '끝냄' 을 적는다(그 회차를 시작할 때의 세대 — 그 뒤에 본 mock 은 세대를 올려 다음 정리를 부른다).
    //   시험 주입 단계(steps)로 돈 회차는 적지 않는다(실제 저장소를 다 본 것이 아니다).
    let done = false;
    if (!stopped && complete && (!steps || recordState) && _livePasses >= LIVE_PASSES) done = notePurged(genAtStart);
    return { removed, by, notes, ...(stopped ? { stopped: 'mock' } : {}), ...(done ? { done: true } : {}) };
  })().finally(() => { _inflight = null; });
  return _inflight;
}

/**
 * 기동 감시 — 5초 뒤 한 번, 그 뒤 60초마다(unref). mock 이면 횟수만 새로 세고 아무것도 하지 않는다 · live 면 처음 몇 번 정리한다.
 * 데이터 소스는 화면 변경(라우트가 바로 부른다) 말고도 설정 파일 다시 읽기(30초)로 바뀔 수 있어 주기로도 본다 — 한 번은 함수 몇 개의 메모리 검사라 가볍다.
 * @returns {() => void} 멈추기
 */
export function startDemoPurgeWatch({ intervalMs = PURGE_INTERVAL_MS, firstMs = 5_000 } = {}) {
  let timer = null; let stopped = false;
  try { if (isMockMode()) noteMockSeen(); } catch { /* 첫 틱이 다시 본다 */ }   // 기동 직후의 데모 넣기보다 먼저 'mock 을 봤다' 를 적는다
  const tick = async () => {
    timer = null;
    try { await purgeDemoSeedsIfLive(); } catch (e) { console.warn(`[mock] 데모 시드 정리 오류: ${String(e?.message || e).slice(0, 160)}`); }
    if (!stopped) { timer = setTimeout(tick, intervalMs); timer.unref?.(); }
  };
  timer = setTimeout(tick, firstMs); timer.unref?.();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}

/** 시험 전용 — 실제 단계 목록(멈춤 판정 주입). */
export const _defaultStepsForTest = (shouldStop) => defaultSteps(shouldStop);
/** 시험 전용. */
export function _resetDemoPurgeForTest({ keepState = false } = {}) {
  _inflight = null; _livePasses = 0; _keptNoted = '';
  if (!keepState) { try { fs.rmSync(stateFile(), { force: true }); } catch { /* 없음 */ } }
}
