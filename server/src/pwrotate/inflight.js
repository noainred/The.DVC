/**
 * pwrotate/inflight.js — 재시작하면 끊기는 비밀번호 변경 작업(v3.95). `upgrade/manager.js restartBlockers` 가 읽는다(읽기만 · 다른 긴 작업과 같은 상한 —
 * `UPGRADE_SCAN_DEFER_MAX_MS` · 상한을 넘기면 업그레이드가 적용되고 `runner.recover` 가 회차를 멈춤으로 돌린다. 끝나지 않는 회차가 업그레이드를 영원히 막지 않는다).
 *  · 중앙: 도는 회차 단계(사전 점검 · 변경 · 검증 — runner 의 background). 재시작하면 회차가 '멈춤' 으로 남아 사람이 이어 하기를 눌러야 하고, 보내던 서버는 '결과 모름' 이 된다.
 *  · 엣지: 워커가 실행 중인 묶음(인출 뒤 ~ 회신 끝). 재시작하면 회신을 보내지 못해 중앙이 그 묶음의 서버를 전부 '결과 모름' 으로 둔다.
 * 의존 없음(러너 · 워커가 여기에 적는다 — 이 파일이 그쪽을 import 하지 않는다). 비밀 · 대상 이름 · 계정은 싣지 않는다(종류 · 수 · 시각만).
 */
const _runs = new Map();   // 회차 id → { mode, since }
const _jobs = new Map();   // 엣지 묶음 id → { kind, n, since }

const MODE_TEXT = Object.freeze({ precheck: '사전 점검', change: '변경', verify: '검증', shared: '닫기 뒤 저장 계정 갱신', copy: '엣지 배포 사본 쓰기' });
const KIND_TEXT = Object.freeze({ precheck: '사전 점검', change: '변경', verify: '검증', ad: 'AD 목록 조회' });
const txt = (map, k) => (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : '작업');
const id64 = (v) => String(v ?? '').slice(0, 64);

export function noteRunStart(opId, mode, now = Date.now()) { _runs.set(id64(opId), { mode: String(mode || '').slice(0, 16), since: now }); }
export function noteRunEnd(opId) { _runs.delete(id64(opId)); }
/** 그 회차가 지금 **서버를 바꾸는 중**인가 — 멈춘 단계를 둔 채 점검 · 검증만 도는 회차는 아니다(회차 상태 칸은 둘을 가르지 않는다). */
export const runChanging = (opId) => _runs.get(id64(opId))?.mode === 'change';
export function noteEdgeJobStart(jobId, kind, n, now = Date.now()) { _jobs.set(id64(jobId), { kind: String(kind || '').slice(0, 16), n: Number.isSafeInteger(n) && n > 0 ? n : 0, since: now }); }
export function noteEdgeJobEnd(jobId) { _jobs.delete(id64(jobId)); }

/** @returns {{kind:'pwrotate', key:string, label:string, since:number, resumable:false}[]} */
export function runningPwrotateWork() {
  const out = [];
  for (const [id, r] of _runs) out.push({ kind: 'pwrotate', key: `pwrotate:run:${id}`, label: `비밀번호 변경 회차(${txt(MODE_TEXT, r.mode)} 단계)`, since: r.since, resumable: false });
  for (const [id, j] of _jobs) out.push({ kind: 'pwrotate', key: `pwrotate:edge:${id}`, label: `비밀번호 변경 대행(${txt(KIND_TEXT, j.kind)}${j.n ? ` ${j.n}대` : ''})`, since: j.since, resumable: false });
  return out;
}

export function _resetPwrotateInflightForTest() { _runs.clear(); _jobs.clear(); }
