/**
 * bmusage/onboard/edgeApply.js — 엣지가 중앙의 **배포 목록**을 자기 등록부에 적용한다(7b단계 · 엣지 쪽).
 *
 *  · 받은 행은 **문자열을 믿지 않는다**: 아는 칸만 · 길이 상한(edgeRowFromPlan) → 템플릿 칸으로 바꿔 **같은 분석(analyzeOnboardRows)** 을 엣지에서 다시 거친다
 *    (배포 경로 정규화 — v2.933 규약). 엣지 문맥: isEdge(central 행 거부) · 자기 법인(로컬 설정 corps)만 · 공통 계정 · 키 이름은 **이 엣지의 저장소**에서 찾는다.
 *  · 적용은 중앙과 같은 `applyOnboard`(한 번 쓰기 · 직전 스냅샷 · 정책 잠금이면 쓰지 않음).
 *  · 배포 목록에서 빠진 서버: **이 배포가 새로 만든 항목만** 지운다(엣지 관리자가 손으로 등록해 둔 항목은 건드리지 않는다).
 *    **이름만 바뀐 항목은 빠진 것이 아니다** — 이번 판의 행이 가리키는 항목은 지우지 않고 새 이름으로 옮겨 적는다(rekeyCreated). 지웠다 다시 만들면 이 서버만의 비밀번호 · 일괄 변경한 iDRAC 비밀번호를 잃는다.
 *    상태 파일 `bm-onboard-applied.json`(0600)에 서명 · 만든 항목 id · 결과 수를 둔다. 못 읽으면 지우지 않는다(만들기만).
 *  · 자동 재시도 · 자동 central 전환 없음. 결과(적용 · 거부 · 지운 수)는 다음 인출 때 중앙에 숫자로만 알린다.
 *  · v2.954(점검 D-3): 적용 서명(다음 인출의 applied)은 중앙의 ‘제거 대기’(반증 F14 — 같은 서버를 두 노드가 열지 않게)를 푼다. 그래서
 *    ① 빠진 행 제거가 **실패**한 판은 새 서명을 남기지 않는다(직전 서명 유지 · 실패 항목은 created 에 남겨 다음 인출에 다시 지운다).
 *    ② 상태 파일을 못 읽어 제거를 **건너뛴** 판부터는 ‘만든 항목’ 목록을 잃었다(lost) — 서명은 적용 판정(건너뛰기)에만 쓰고 중앙에는 빈 서명을 보고한다.
 *       중앙이 실어 보낸 제거 대기 이름(pending)이 이 엣지 등록부에 하나도 없을 때만 lost 를 푼다(구 중앙은 pending 이 없어 풀지 않는다 — 중앙 화면은 ‘대기’).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../../util/atomicWrite.js';
import { readJsonFile } from '../../util/jsonFileLoad.js';
import { registerStateFile } from '../../util/stateFiles.js';
import { edgeRowFromPlan, hostKeyOf } from './importAnalyze.js';
import { analyzeOnboardRows } from './importAnalyze.js';
import { buildOnboardCtx, applyOnboard, defaultOnboardDeps } from './onboardRun.js';

export const APPLIED_FILE_NAME = 'bm-onboard-applied.json';
registerStateFile(APPLIED_FILE_NAME);
const FILE = path.join(config.configDir, 'bm-onboard-applied.json');   // = APPLIED_FILE_NAME
const lc = (v) => String(v ?? '').trim().toLowerCase();

/**
 * 77회차 F3(재현): 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니다 — 예전에는 catch 하나로 받아 원본(‘만든 항목’ 목록)을 `.corrupt.*` 로 옮기고 그 자리에 lost 파일을 써서,
 *   권한을 바로잡아도 만든 항목 목록을 잃고 7일 lost 보류에 들어갔다. 이제 읽기 오류면 **옮기지도 쓰지도 않고** readError 를 돌려준다 — 적용은 이번 판을 건너뛰고(원본 위에
 *   빈 created 를 쓰지 않게) · 인출 쿼리는 빈 서명(중앙 제거 대기 유지 — 안전한 쪽) · 다음 인출에 다시 읽는다. 손상(parse 실패)은 예전과 같다(보존 + lost 기록).
 */
let _readErrWarned = false;
export function readAppliedState() {
  const rr = readJsonFile(FILE);
  if (rr.kind === 'missing') return { ok: true, state: { sig: '', appliedSig: '', lost: false, created: {} } };
  if (rr.kind === 'read-error') {
    if (!_readErrWarned) { _readErrWarned = true; console.warn(`[bm-onboard] ${APPLIED_FILE_NAME} 읽기 오류(${String(rr.error?.code || 'read-error').slice(0, 32)}) — 손상이 아니라 원본은 그대로 둡니다 · 읽힐 때까지 배포 적용을 건너뜁니다`); }
    return { ok: false, readError: true, state: { sig: '', appliedSig: '', lost: true, created: {} } };
  }
  _readErrWarned = false;
  try {
    if (rr.kind === 'corrupt') throw rr.error;   // 원본은 readJsonFile 이 보존본으로 옮겼다 — 아래 catch 가 lost 를 남긴다(예전과 같다)
    const j = rr.value;
    const created = j && typeof j.created === 'object' && j.created && !Array.isArray(j.created) ? j.created : {};
    const appliedSig = String(j?.sig || '').slice(0, 64);
    // 반증(v2.954): lost 보류에도 시한 — LOST_HOLD_MS 를 넘기면 풀고 콘솔에 밝힌다(중앙 제거 대기가 영원히 묶이지 않게 · 루트 CLAUDE.md '보류에는 시한')
    const lostSince = Number(j?.lostSince) || Number(j?.at) || 0;
    let lost = j?.lost === true;
    if (lost && lostSince && Date.now() - lostSince > LOST_HOLD_MS) {
      lost = false;
      if (!_lostExpiredWarned) { _lostExpiredWarned = true; console.warn(`[bm-onboard] 적용 상태를 잃은 보류가 ${Math.round(LOST_HOLD_MS / 86_400_000)}일을 넘어 풉니다 — 엣지 등록부에 중앙 제거 대기 이름이 남아 있으면 두 노드가 같은 서버를 열 수 있습니다(수동 확인)`); }
    }
    // sig = 중앙에 보고할 서명(lost 면 빈 값 — D-3 ②) · appliedSig = 이 엣지가 실제로 적용한 판(같은 판 건너뛰기용)
    return { ok: true, state: { sig: lost ? '' : appliedSig, appliedSig, lost, ...(lost ? { lostSince } : {}), created, at: Number(j?.at) || 0, result: j?.result || null } };
  } catch (e) {
    // 손상은 readJsonFile 이 이미 옮겼다. 읽은 값을 다루다 던진 경우(예상 밖)만 여기서 옮긴다 — 아래 lost 기록이 원본을 덮지 않게.
    if (rr.kind !== 'corrupt') preserveCorrupt(FILE, e?.message);
    // 반증(v2.954 — 재현): 손상본을 옆으로 치운 뒤 다음 읽기가 '파일 없음 = 신규 설치' 로 lost 를 잃었다(인출 워커가 쿼리용으로 먼저 읽는다).
    //   lost 표지를 그 자리에서 파일로 남긴다(쓰기 실패면 이번 결과만 lost — 다음 주기에 다시 시도).
    try { writeAppliedState({ sig: '', lost: true, lostSince: Date.now(), at: Date.now(), created: {}, result: null, lastError: '적용 상태 파일 손상' }); } catch { /* 이번 판만 */ }
    return { ok: false, state: { sig: '', appliedSig: '', lost: true, lostSince: Date.now(), created: {} } };
  }
}
/** lost 보류 시한 — 7일(사람이 확인할 시간 · 중앙 화면이 제거 대기를 계속 보여 준다). */
export const LOST_HOLD_MS = 7 * 86_400_000;
let _lostExpiredWarned = false;
function writeAppliedState(st) { atomicWriteFileSync(FILE, JSON.stringify(st, null, 2), { mode: 0o600 }); }
/** 같은 판에서 lost 만 바꿀 때 — 파일의 나머지 칸을 그대로 둔다. */
function readRawForRewrite() { return JSON.parse(fs.readFileSync(FILE, 'utf8')); }

/** 배포 행 → 템플릿 칸(분석 입력). 알 수 없는 칸은 버린다(edgeRowFromPlan 이 이미 정규화). */
export function cellsOfEdgeRow(row) {
  const r = edgeRowFromPlan({ name: row?.name, vc: row?.corp, tag: row?.serviceTag, idracHost: row?.idracHost, idracCred: row?.idracCred, osHost: row?.osHost, osPort: row?.osPort,
    osCred: row?.osCred, osUser: row?.osUser, osKey: row?.osKey, mounts: row?.mounts, enabled: row?.enabled, note: row?.note, cls: row?.cls, apps: row?.apps, role: row?.role }, '');
  return {
    name: r.name, corp: r.corp || '미귀속', idrac_host: r.idracHost, idrac_cred: r.idracCred, service_tag: r.serviceTag, os_host: r.osHost, os_port: String(r.osPort),
    os_cred: r.osCred || (r.osUser ? `개별:${r.osUser}` : ''), os_key: r.osKey, collect_via: 'edge', mounts: r.mounts.join(';'), enabled: r.enabled ? 'true' : 'false',
    note: r.note, class: r.cls, purposes: r.apps.join(';'), role: r.role,
  };
}

/**
 * @param {object[]} rows  중앙이 보낸 배포 행
 * @param {object} o  { sig, D?, corps?(엣지 스냅샷 법인), myCorps?, now?, by? }
 * @returns {{ok:boolean, applied:number, rejected:number, removed:number, skipped?:boolean, reason?:string, rejects?:object[]}}
 */
/**
 * 3차 재확인 H1: 배포 행의 용도 · 역할 저장 키 — 중앙 라우트(bmOnboard.js)와 같은 규칙(purposeKey.tagTargetsOf + 판정기 commonTag.js).
 *   예전에는 엣지 적용 문맥에 tagTarget 이 없어 서비스 태그 전역 열쇠로 썼다(공통 태그 ‘To Be Filled By O.E.M.’ 도 — 같은 엣지의 다른 서버 판정이 바뀐다).
 *   아직 이 엣지 대상이 아닌 새 서버는 배포 행의 태그로 판정한다 — 판정기가 전역 열쇠로 써도 된다고 하고 이번 배포에 그 태그 행이 하나뿐일 때만 적용 ·
 *   대상을 못 읽으면 적용하지 않는다(purpose-unresolved — 전역 태그로 쓰지 않는 쪽).
 */
async function edgeTagTargetOf(list, currentTargets) {
  let map; let judge;
  try {
    const tg = await (currentTargets || (async () => (await import('../poller.js')).currentTargets()))();
    const CT = await import('../commonTag.js');
    const PK = await import('../purposeKey.js');
    judge = CT.tagJudgeOf(tg, []);
    map = PK.tagTargetsOf([...(tg?.targets || []), ...(tg?.skipped || [])], judge);
  } catch { return () => null; }
  const rowTags = new Map();
  for (const r of list) { const k = lc(r.serviceTag); if (k) rowTags.set(k, (rowTags.get(k) || 0) + 1); }
  return (tag) => {
    const k = lc(tag);
    const hit = map.get(k);
    if (hit) return (rowTags.get(k) || 0) > 1 ? { ...hit, common: true } : hit;
    if ((rowTags.get(k) || 0) === 1 && judge.tagKeyOk(tag)) return { vcenterId: '', common: false, purposeKey: String(tag), clearPair: '' };
    return { vcenterId: '', common: true, purposeKey: '', clearPair: '' };
  };
}

/** D-3 ②: 잃은 ‘만든 항목’ 중 중앙 제거 대기 이름이 아직 이 엣지 등록부에 남았는가. pending 이 배열이 아니면(구 중앙) 확인 불가 = 남은 것으로 본다. */
function lostRemains(Dx, pending, keepNames) {
  if (!Array.isArray(pending)) return { remains: true, names: [] };
  const want = new Set(pending.slice(0, 5000).map((x) => lc(typeof x === 'string' ? x : x?.name)).filter((n) => n && !keepNames.has(n)));
  if (!want.size) return { remains: false, names: [] };
  const have = new Set([...Dx.BM.listBmServersRaw(), ...Dx.IDR.loadRegistry()].map((x) => lc(x?.name)));
  const names = [...want].filter((n) => have.has(n));
  return { remains: names.length > 0, names: names.slice(0, 20) };
}
/**
 * ‘만든 항목’(이름 → { os, idrac } id)을 이번 판의 행이 가리키는 항목에 맞춘다. 항목은 주소 · 서비스 태그로도 찾으므로 이름이 달라도 같은 항목이다 — 예전에는 옛 이름을 ‘빠진 행’ 으로 보고 지웠고,
 *   같은 판은 다시 적용하지 않아 배포 목록에 있는 서버가 엣지에서 사라진 채였다(재현). 이름을 돌려 쓴 판에서 한 이름에 두 항목이 모이면 행이 가리키지 않는 쪽을 따로 적어 둔다(아래 제거가 본다).
 */
function rekeyCreated(created, rows) {
  const to = { os: new Map(), idrac: new Map() }; const next = Object.create(null);
  for (const r of rows) for (const f of ['os', 'idrac']) { const p = r.plan?.[f]; if (p?.existing && p.id) to[f].set(String(p.id), lc(r.name)); }
  const each = Object.entries(created).flatMap(([k, v]) => ['os', 'idrac'].filter((f) => v?.[f]).map((f) => ({ k, f, id: v[f], at: to[f].get(String(v[f])) })));
  for (const x of [...each.filter((e) => e.at), ...each.filter((e) => !e.at)]) {
    let k = x.at || x.k; if (next[k]?.[x.f] && String(next[k][x.f]) !== String(x.id)) k = `${k}#${x.id}`;
    next[k] = { ...(next[k] || {}), [x.f]: x.id };
  }
  return next;
}
/** 거부한 행의 주소 — 그 주소의 항목은 이름이 바뀌었어도 지우지 않는다(이름이 그대로인 행을 거부했을 때와 같다). */
function rejectedAddrs(rows, list) {
  const os = new Set(); const idrac = new Set();
  for (const r of rows) { const x = r.action === 'reject' ? list[r.line - 1] : null; if (!x) continue; if (x.osHost) os.add(`${hostKeyOf(x.osHost)}:${Number(x.osPort) || 22}`); if (x.idracHost) idrac.add(hostKeyOf(x.idracHost)); }
  return { os: (s) => !!s && os.has(`${hostKeyOf(s.host)}:${Number(s.port) || 22}`), idrac: (s) => !!s && idrac.has(hostKeyOf(s.host)) };
}
const lostReason = (names) => `적용 상태 파일(${APPLIED_FILE_NAME})을 잃어 이 배포가 만든 항목을 확인할 수 없습니다 — 중앙의 제거 대기${names.length ? `(${names.join(', ')})` : ''}가 해소될 때까지 적용 서명을 보고하지 않습니다`;

export async function applyEdgeDeployment(rows = [], { sig = '', D = null, corps = [], myCorps = [], now = Date.now(), currentTargets = null, pending = null } = {}) {
  const Dx = D || await defaultOnboardDeps();
  const prev = readAppliedState();
  // 77회차 F3: 상태 파일 읽기 오류 — 이번 판은 적용하지 않는다(적용하면 끝에 빈 created 로 원본을 덮는다). 서명도 남기지 않는다.
  if (prev.readError) return { ok: false, applied: 0, rejected: 0, removed: 0, readError: true, reason: `적용 상태 파일(${APPLIED_FILE_NAME})을 읽지 못해(읽기 오류 — 원본은 그대로 있습니다) 이번 배포를 적용하지 않았습니다 — 파일 권한 · 소유자 · 디스크를 확인하세요(다음 인출에 다시 읽습니다)` };
  if (prev.ok && prev.state.appliedSig === sig && sig) {
    if (!prev.state.lost) return { ok: true, skipped: true, applied: 0, rejected: 0, removed: 0 };
    // D-3 ②: 같은 판 — 다시 적용하지 않고 잃은 항목 확인만(풀리면 다음 인출부터 서명을 보고한다)
    const lr = lostRemains(Dx, pending, new Set((Array.isArray(rows) ? rows : []).map((r) => lc(r?.name))));
    if (!lr.remains) { try { writeAppliedState({ ...readRawForRewrite(), lost: false }); } catch { /* 다음 주기 */ } return { ok: true, skipped: true, applied: 0, rejected: 0, removed: 0 }; }
    return { ok: true, skipped: true, applied: 0, rejected: 0, removed: 0, lost: true, reason: lostReason(lr.names) };
  }
  const lostBefore = !prev.ok || prev.state.lost === true;
  // 반증 F9 · 감사 L-9: 이 엣지의 수집 법인(베어메탈 성능 설정 corps)이 비면 '모름' — 적용하지 않고 서명도 남기지 않는다(다음 인출에 다시).
  const mine = (Array.isArray(myCorps) ? myCorps : []).map((x) => String(x)).filter(Boolean);
  if (!mine.length) return { ok: false, applied: 0, rejected: 0, removed: 0, noCorps: true, reason: '이 엣지의 수집 법인이 비어 있어(설정 › 베어메탈 성능) 서버 등록 배포를 적용하지 않았습니다' };
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === 'object' && !Array.isArray(r)).slice(0, 5000);
  // r3(R-N1): 행마다 중앙 승인(bindOk — 소유자 등급 + OTP 를 통과한 배포만 true)을 싣는다. 엣지 문맥은 이 값으로만 '소유자' 다 —
  //   승인 없는 행이 엣지 쪽 기존 항목의 공통 계정 · 키를 새 주소로 잇는(묶는) 것을 엣지 분석이 거부한다(bind-owner-only).
  const parsedRows = list.map((r, i) => ({ line: i + 1, cells: cellsOfEdgeRow(r), flags: { bindOk: r.bindOk === true } }));
  let created = prev.ok ? { ...prev.state.created } : {};
  const createdIds = new Set(Object.values(created).flatMap((x) => [x?.os, x?.idrac]).filter(Boolean).map(String));
  const tagTarget = await edgeTagTargetOf(list, currentTargets);   // H1 — 중앙 라우트와 같은 공통 태그 판정
  const { ctx, unread } = buildOnboardCtx({ D: Dx, corps, isEdge: true, myCorps: mine, canView: () => true, canWrite: () => true, fullScope: true, tagTarget,
    ownerTier: (row) => row?.flags?.bindOk === true, createdIdrac: (name) => String(prev.state.created?.[lc(name)]?.idrac || ''),
    // 반증 F8 · 감사 M-3: 기존 항목은 **이 배포가 만든 것** 또는 이 엣지 법인 귀속인 것만 갱신한다(손으로 둔 귀속 없음 · 다른 법인 항목은 이름이 같아도 거부).
    canUpdateExisting: (ex) => createdIds.has(String(ex.id)) || (!!ex.vcenterId && mine.includes(String(ex.vcenterId))) });
  if (unread.length) return { ok: false, applied: 0, rejected: 0, removed: 0, reason: `등록부를 읽지 못해 적용하지 않았습니다(${unread.join(', ')})` };
  const a = analyzeOnboardRows(parsedRows, ctx);
  const rejects = a.rows.filter((r) => r.action === 'reject').map((r) => ({ name: r.name, code: r.code }));
  if (prev.ok) created = rekeyCreated(created, a.rows);   // 새로 만든 항목을 적기 전에 — 옛 이름을 이번 판의 새 서버가 쓰면 이름이 바뀐 항목의 기록을 덮는다
  const osBefore = new Set(Dx.BM.listBmServersRaw().map((s) => String(s.id)));
  const idrBefore = new Set(Dx.IDR.loadRegistry().map((s) => String(s.id)));
  // 따로 확인할 행(분석 needConfirm)도 넣는다 — 여기에는 확인할 사람이 없어, 보류하면 중앙이 정한 행이 영영 적용되지 않는다. 확인은 파일을 올린 포탈에서 받는다
  const res = applyOnboard(a.rows, { D: Dx, by: 'central-deploy', now, isEdge: true, confirmed: new Set(a.rows.map((r) => r.line)) });
  // 반증 F7: 만든 항목은 **적용 전후 비교**로 남긴다 — 중간(iDRAC 단계) 실패여도 이미 만든 OS 항목이 '손으로 만든 것' 으로 바뀌지 않게.
  const rowNames = new Set(a.rows.filter((r) => r.plan).map((r) => lc(r.name)));
  for (const s0 of Dx.BM.listBmServersRaw()) if (!osBefore.has(String(s0.id)) && rowNames.has(lc(s0.name))) created[lc(s0.name)] = { ...(created[lc(s0.name)] || {}), os: s0.id };
  for (const s0 of Dx.IDR.loadRegistry()) if (!idrBefore.has(String(s0.id)) && rowNames.has(lc(s0.name))) created[lc(s0.name)] = { ...(created[lc(s0.name)] || {}), idrac: s0.id };
  if (!res.ok) {
    try { writeAppliedState({ sig: prev.ok ? prev.state.appliedSig : '', ...(lostBefore ? { lost: true, lostSince: prev.state.lostSince || now } : {}), at: now, created, result: prev.state.result || null, rejects: rejects.slice(0, 200), lastError: String(res.reason || '').slice(0, 200) }); } catch { /* 다음 주기 */ }
    return { ok: false, applied: 0, rejected: rejects.length, removed: 0, reason: res.reason, rejects };
  }
  // 빠진 행 — 이 배포가 만든 것만 지운다(한 번씩 · 등록부마다 한 번 쓰기). 상태 파일을 못 읽었으면 지우지 않는다.
  let removed = 0; let removeFailed = false;
  const now2 = new Set(list.map((r) => lc(r.name)));
  if (prev.ok) {
    const kept = rejectedAddrs(a.rows, list); const osNow = new Map(Dx.BM.listBmServers().map((s) => [String(s.id), s])); const idrOf = new Map(Dx.IDR.loadRegistry().map((s) => [String(s.id), s]));
    const keepOs = (id) => kept.os(osNow.get(String(id))); const keepIdr = (id) => kept.idrac(idrOf.get(String(id)));
    const gone = Object.keys(created).filter((k) => !now2.has(k));
    const osIds = gone.map((k) => created[k].os).filter((id) => id && !keepOs(id));
    const idrIds = gone.map((k) => created[k].idrac).filter((id) => id && !keepIdr(id));
    let osOk = true; let idrOk = true;
    if (osIds.length) {
      let r = null; try { r = Dx.BM.applyBmServerBatch([], { removeIds: osIds, now }); } catch { r = null; }   // 등록부 · 키볼트 쓰기 실패 — 지우지 못한 것으로 남기고 다음 인출에 다시(만든 항목 목록을 잃지 않게)
      osOk = !!r?.ok; if (osOk) removed += (r.removed || []).length;
    }
    if (idrIds.length) { const r = typeof Dx.IDR.removeServersBatch === 'function' ? Dx.IDR.removeServersBatch(idrIds) : { ok: false }; idrOk = !!r?.ok; if (idrOk) removed += (r.removed || []).length; }
    // v2.954(점검 D-3 ①): 실패한 등록부의 항목은 created 에 남긴다(다음 인출에 다시 지운다 — 예전에는 지우지 못해도 목록에서 뺐다)
    for (const k of gone) {
      const c = { ...created[k] };
      if (osOk && !(c.os && keepOs(c.os))) delete c.os;
      if (idrOk && !(c.idrac && keepIdr(c.idrac))) delete c.idrac;
      if (c.os || c.idrac) created[k] = c; else delete created[k];
    }
    removeFailed = !osOk || !idrOk;
  }
  // D-3 ②: 만든 항목 목록을 잃은 판(이번 판 · 앞 판) — 중앙 제거 대기 이름이 이 엣지에 남아 있으면 서명 보고를 막는다
  let lost = lostBefore; let lr = { names: [] };
  if (lost) { lr = lostRemains(Dx, pending, now2); lost = lr.remains; }
  const result = { applied: (res.applied?.os || 0) + (res.applied?.idrac || 0), rejected: rejects.length, removed, at: now, ...(res.applied?.idracKept ? { idracKept: res.applied.idracKept } : {}),   // idracKept — 일괄 변경으로 바꾼 iDRAC 비밀번호를 공통 계정 값으로 덮지 않은 대수
    idracReplaced: res.applied?.idracReplaced || 0, idracDropped: res.applied?.idracDropped || 0 };   // 덮은 · 지운 대수 — 0 도 적는다(이 칸이 없는 결과 = 세지 않던 판). 다음 인출이 중앙에 알린다
  // ① 제거가 실패한 판은 새 서명을 남기지 않는다(직전 판 유지 → 다음 인출에 다시 적용 · 제거 · 중앙 제거 대기도 그대로)
  const keepSig = removeFailed ? (prev.ok ? prev.state.appliedSig : '') : sig;
  try { writeAppliedState({ sig: keepSig, ...(lost ? { lost: true, lostSince: prev.state.lostSince || now } : {}), at: now, created, result, rejects: rejects.slice(0, 200), ...(removeFailed ? { lastError: '빠진 행 제거 실패' } : {}) }); } catch (e) { return { ok: false, ...result, reason: `적용 상태를 쓰지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)})`, rejects }; }
  if (removeFailed) return { ok: false, ...result, reason: '배포에서 빠진 항목을 등록부에서 지우지 못했습니다 — 적용 서명을 보고하지 않고 다음 인출에 다시 지웁니다', rejects };
  return { ok: true, ...result, rejects, ...(lost ? { lost: true, reason: lostReason(lr.names) } : {}) };
}
