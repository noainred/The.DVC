/**
 * veeam/backupMarks.js — 백업 세부내용의 사람이 정하는 표시(v2.784 — 사용자 요청 "업무 중요도 아이콘 · 백업 필요 아이콘 · 백업 관련 메모").
 *   VM 하나에 { crit: 'high'|'mid'|'low'|'' · need: 백업 필요 · memo } — 수집값(Veeam·스냅샷)과 따로 둔다(스냅샷이 바뀌어도 남는다).
 *   v2.803(사용자 요청 "업무 중요도 다음 '백업 방식' — Veeam · Clone · Config 백업 · 백업 안함"): method 'veeam'|'clone'|'config'|'none'|'' —
 *   **사람이 정한 값만**(사용자 결정 — 수집값으로 추정하지 않는다 · 정하지 않은 VM 은 ''). 예전 파일의 표시는 method 가 없다(= '').
 *   CONFIG_DIR/backup-marks.json · 키 = VM id(vcenterId:moref). 패턴은 ipam/annotations.js(rev · 원자적 쓰기 · 로드 손상 보존).
 *
 * ⚠ 파일을 못 읽었으면(손상) 빈 맵 위에 저장하지 않는다 — 쓰기는 거부(503)하고 읽기는 unreadable 을 알린다
 *   ('못 읽었으면 빈 목록을 내려보내지 않는다' · 원본은 preserveCorrupt 가 옆에 남긴다). 재시작하면 손상 사본만 남고 새 파일로 시작한다.
 *   v2.785(GR R-B2): 읽기 쪽도 수를 0 으로 내지 않는다 — 라우트가 marksUnreadable() 이면 행 marks 를 null(모름)로 둔다. 재시작 뒤에는
 *   '파일 없음' 으로 읽혀 조용히 빈 상태가 되므로 marksCorruptKept()(손상 사본 backup-marks.json.corrupt.* 가 남아 있는가)를 화면이 알린다 —
 *   veeam/snapEvents.js corruptKept 와 같은 규칙(쓰기는 막지 않는다 · 관리자가 사본을 치우면 안내가 사라진다).
 * ⚠ VM 을 다시 등록해 moref 가 바뀌면 표시는 따라가지 않는다(이름·vCenter 는 기록용으로 남긴다).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';   // 94회차 F2: 읽기 오류 ≠ 손상(결정 G2 공용 판정 — 88 · 92회차와 같은 꼴)

const FILE = () => path.join(config.configDir, 'backup-marks.json');
export const CRIT_VALUES = Object.freeze(['high', 'mid', 'low']);
export const METHOD_VALUES = Object.freeze(['veeam', 'clone', 'bareos', 'ssh', 'config', 'none', 'check']);   // v2.803 백업 방식(읽기 — 저장된 값) · v2.816 'check' 확인 필요 · v2.828 'bareos' · v2.835 'ssh'(사용자 요청)
/**
 * v2.835(사용자 결정 D2 '백업 정책 5범주'): 새로 저장할 수 있는 값 — Veeam · Bareos · SSH · 백업 안함 · 확인 필요.
 *   예전 값 clone·config 는 읽기만 한다(저장된 표시는 그대로 남고 화면은 '확인 필요' 로 보인다 — backupPolicy.policyOf). 지우기('')는 그대로 받는다.
 */
export const WRITE_METHOD_VALUES = Object.freeze(['veeam', 'bareos', 'ssh', 'none', 'check']);
export const NOT_VEEAM_GAP_MARKS = Object.freeze(['none', 'clone', 'bareos', 'ssh']);   // v2.828 — backupStatus.NOT_VEEAM_GAP 사본(테스트 대조) · v2.835 ssh
export const MEMO_MAX = 1000;
export const MAX_IDS_PER_REQUEST = 2000;
export const MAX_ENTRIES = 50_000;

let cache = null;
let rev = 0;
let unreadable = false;
/** 표시 변경 리비전 — 백업 화면 응답 캐시 키(저장 즉시 수가 바뀌게).
 *  화면 반증 11회차 N11-1: 먼저 읽는다 — 읽기 오류가 풀린 것을 load 가 봐야 rev 가 오르는데, 키를 만드는 쪽이 load 보다 먼저 rev 를 읽으면
 *  읽기 오류 동안의 응답(표시 0 · 모름)이 회복 뒤에도 캐시로 남았다. */
export function marksRev() { load(); return rev; }
export function marksUnreadable() { load(); return unreadable; }
/** v2.785(GR R-B2): 예전에 손상돼 옆에 보존된 표시 파일이 있는가 — snapEvents.js corruptKept 와 같은 판정(사본이 있는 동안 참). */
export function marksCorruptKept() {
  try { return fs.readdirSync(config.configDir).some((f) => f.startsWith('backup-marks.json.corrupt.')); } catch { return false; }
}

/*
 * 94회차 F2(재현): 예전에는 읽기 · 파싱을 catch 하나로 받아 **읽기 오류**(EACCES · EIO · EISDIR)도 손상으로 보고 온전한 표시 파일(VM 최대 5만 대의
 *   정책 · 중요도 · 메모)을 `.corrupt.*` 로 옮겼다 — 재시작하면 '파일 없음' 이라 저장이 열리고, 다음 표시 한 번이 한 건만 든 새 파일을 만들었다(원본은 보존본에만).
 *   이제 읽기 오류는 원본을 그대로 두고 · 캐시하지 않고(30초마다 다시 읽음 — 읽히면 재시작 없이 풀림) · 그동안은 손상과 같이 '모름'(unreadable — 저장 거절 · 수는 null).
 *   손상(파싱 실패 · 객체가 아닌 JSON)은 예전과 같다(보존본으로 옮기고 이 프로세스 동안 unreadable).
 */
const _reader = makeJsonFileReader(() => FILE(), { tag: 'backup-marks' });
let readErr = false;
function load() {
  if (cache) return cache;
  const r = _reader.read();
  if (r.kind === 'read-error') {
    if (!readErr) rev++;   // 상태가 바뀌었다 — 응답 캐시 키(marksRev)가 바뀌게
    readErr = true; unreadable = true;
    return {};             // 캐시하지 않는다(다음 load 가 간격 뒤 다시 읽는다)
  }
  if (readErr) { readErr = false; unreadable = false; rev++; }   // 읽기 오류가 풀렸다
  if (r.kind === 'ok') cache = r.value;
  else if (r.kind === 'corrupt') { cache = {}; unreadable = true; }   // reader 가 원본을 보존본으로 옮겼다(예전과 같다)
  else cache = {};   // missing
  return cache;
}

/** 전체 맵 { vmId: { crit, method, need, memo, name, vcenterId, at, by } }. */
export function getMarks() { return load(); }

// 제어문자는 빼되 줄바꿈·탭은 둔다(메모 여러 줄)
// eslint-disable-next-line no-control-regex
const cleanMemo = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, MEMO_MAX * 2).trim().slice(0, MEMO_MAX);

/**
 * 여러 VM 의 표시를 한 번에 바꾼다(파일 쓰기 1회). patch 의 **있는 키만** 바꾼다 — 일괄 적용에서 중요도만 바꿔도 메모가 지워지지 않게.
 * @param {Array<{id:string, name?:string, vcenterId?:string}>} vms  대상 VM(호출부가 인벤토리·범위로 확인한 것)
 * @param {{crit?:string, method?:string, need?:boolean, memo?:string}} patch
 * @returns {{ok:true, changed:number, removed:number} | {ok:false, status:number, reason:string}}
 */
export function setMarks(vms, patch = {}, user) {
  const list = Array.isArray(vms) ? vms : [];
  if (!list.length) return { ok: false, status: 400, reason: 'VM 을 고르세요.' };
  if (list.length > MAX_IDS_PER_REQUEST) return { ok: false, status: 400, reason: `한 번에 ${MAX_IDS_PER_REQUEST}대까지입니다.` };
  const has = (k) => Object.prototype.hasOwnProperty.call(patch || {}, k);
  if (!has('crit') && !has('method') && !has('need') && !has('memo')) return { ok: false, status: 400, reason: '바꿀 값이 없습니다.' };
  if (has('crit') && patch.crit !== '' && patch.crit !== null && !CRIT_VALUES.includes(patch.crit)) return { ok: false, status: 400, reason: '중요도 값이 올바르지 않습니다.' };
  if (has('method') && patch.method !== '' && patch.method !== null && !WRITE_METHOD_VALUES.includes(patch.method)) return { ok: false, status: 400, reason: '백업 정책 값이 올바르지 않습니다(Veeam · Bareos · SSH · 백업 안함 · 확인 필요).' };
  if (has('need') && typeof patch.need !== 'boolean') return { ok: false, status: 400, reason: '백업 필요 값이 올바르지 않습니다.' };
  if (has('memo') && list.length > 1) return { ok: false, status: 400, reason: '메모는 한 대씩 씁니다.' };
  if (has('memo') && patch.memo != null && typeof patch.memo !== 'string') return { ok: false, status: 400, reason: '메모 값이 올바르지 않습니다.' };
  const data = load();
  if (unreadable) return { ok: false, status: 503, reason: readErr ? '백업 표시 파일을 읽지 못해(읽기 오류 — 원본은 그대로 있습니다) 저장하지 않습니다 — 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽습니다).' : '백업 표시 파일을 읽지 못해 저장하지 않습니다(손상 사본은 설정 폴더에 남았습니다).', code: 'marksUnreadable', ...(readErr ? { readError: true } : {}) };
  const now = new Date().toISOString();
  const by = String(user?.username || 'unknown').slice(0, 64);
  let changed = 0; let removed = 0; let added = 0;
  const next = { ...data };
  for (const vm of list) {
    const id = String(vm?.id || '');
    if (!id) continue;
    const cur = next[id] || { crit: '', method: '', need: false, memo: '' };
    const m = {
      crit: has('crit') ? (patch.crit || '') : (cur.crit || ''),
      method: has('method') ? (patch.method || '') : (METHOD_VALUES.includes(cur.method) ? cur.method : ''),
      need: has('need') ? patch.need : cur.need === true,
      memo: has('memo') ? cleanMemo(patch.memo) : (cur.memo || ''),
    };
    if (!m.crit && !m.method && !m.need && !m.memo) { if (next[id]) { delete next[id]; removed++; } continue; }
    if (!next[id]) added++;
    next[id] = { ...m, name: String(vm.name || cur.name || '').slice(0, 256), vcenterId: String(vm.vcenterId || cur.vcenterId || '').slice(0, 128), at: now, by };
    changed++;
  }
  if (Object.keys(data).length + added > MAX_ENTRIES && added > 0) return { ok: false, status: 400, reason: `표시는 모두 ${MAX_ENTRIES}대까지입니다.` };
  if (changed || removed) {
    const f = FILE();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    atomicWriteFileSync(f, JSON.stringify(next));
    cache = next; rev++; _reader.reset();
  }
  return { ok: true, changed, removed };
}

/**
 * 범위(전원·제외를 거친 목록) 안의 표시 수.
 *  needGap = 백업 필요로 표시했는데 Veeam 대상이 아닌 VM — Veeam 을 모르면(읽기 실패·첫 수집 전 서버가 있음) 0 이 아니라 null.
 * @param {Array} vms  범위 VM @param {object} marks getMarks() @param {object|null} byVm matchToVcenter byVm
 * @param {{veeamKnown:boolean, absentKnown?:boolean}} o
 */
export function markCounts(vms, marks, byVm, { veeamKnown, absentKnown = true } = {}) {
  // v2.803 method: 백업 방식별 수(unset = 범위 안에서 정하지 않은 VM — 표시가 없는 VM 포함)
  const c = { high: 0, mid: 0, low: 0, need: 0, needGap: 0, method: { ...Object.fromEntries(METHOD_VALUES.map((k) => [k, 0])), unset: 0 } };
  const gapKnown = !!veeamKnown && absentKnown !== false;
  for (const vm of Array.isArray(vms) ? vms : []) {
    const m = marks?.[vm.id];
    if (m && METHOD_VALUES.includes(m.method)) c.method[m.method]++; else c.method.unset++;
    if (!m) continue;
    if (CRIT_VALUES.includes(m.crit)) c[m.crit]++;
    // v2.806: 백업 방식이 백업 안함·Clone 이면 Veeam 부재는 미백업이 아니다(우선순위 VM priorityCandidates · 보기 필터 needgap 과 같은 규칙)
    //   v2.828 Bareos 도 — backupStatus NOT_VEEAM_GAP 와 같은 목록(테스트 대조 · 의존 방향 때문에 여기 사본을 둔다)
    if (m.need === true) { c.need++; if (gapKnown && !byVm?.[vm.id] && !NOT_VEEAM_GAP_MARKS.includes(m.method)) c.needGap++; }
  }
  if (!gapKnown) c.needGap = null;
  return c;
}

/** VM 한 대의 표시(화면·CSV) — 없으면 undefined. */
export function markView(m) {
  if (!m) return undefined;
  return { crit: CRIT_VALUES.includes(m.crit) ? m.crit : '', method: METHOD_VALUES.includes(m.method) ? m.method : '', need: m.need === true, memo: String(m.memo || ''), at: m.at || '', by: m.by || '' };
}

/** 테스트 전용 — 메모리 캐시를 버린다(다음 load 가 파일을 다시 읽는다). */
export function _resetMarksForTest() { cache = null; unreadable = false; readErr = false; _reader.reset(); }
