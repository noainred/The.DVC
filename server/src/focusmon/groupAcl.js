/**
 * focusmon/groupAcl.js — **그룹별 쓰기 권한**(v3.59.0 묶음 C ⑨ — 11-20 남은 일 '그룹별 권한' · 사용자 "모두 넣어서 구현해줘" · 고른 것 '기존 화면 틀로 바로 구현').
 *
 * 모델(판정 코어 하나 — 라우트 · 화면이 같은 함수):
 *  · 그룹마다 '쓸 수 있는 계정' 목록(writers)을 둘 수 있다. 목록이 있는 그룹 = **제한 그룹**. 없으면 예전과 같다(admin + 조회 · 쓰기 전체 범위).
 *  · 이 권한은 **막기만 한다** — 조회 문(admin + 전체 범위)과 쓰기 문(admin + 조회 · 쓰기 전체 범위 · 데모 차단)을 지난 요청에서
 *    제한 그룹의 서버를 바꾸는 쓰기를 목록 밖 계정에 403 으로 막는다. 문을 넓히지 않는다(목록에 넣어도 범위 계정은 여전히 못 쓴다).
 *  · **설정 소유자 등급**(`settingsOwnerGradeDenial` — 소유자 ∧ 전체 범위)은 늘 통과한다 — 목록을 고치는 쪽이라 막아도 뜻이 없고, 모두가 잠기는 사고의 복구 길이다.
 *  · 서버를 제한 그룹 **밖으로** 옮기는 것(그룹 바꾸기 · 그룹 지우기)은 소유자 등급만 — 쓰는 사람이 자기 그룹의 제한을 스스로 풀지 못하게.
 *    제한 그룹 **안으로** 옮기는 것은 그 그룹을 쓸 수 있을 때만.
 *  · 조회 · 전 대상 설정(수집 설정 · 키 · 알림 규칙 · 엣지 깨우기 · 그룹 만들기)은 서버 조작이 아니라 이 권한 밖이다(문서에 밝힌다).
 *  · 등록부를 못 읽으면 그룹을 모른다 — 쓰기 라우트는 그 전에 503 이다. 예외: 수집 빼기 · 끝내기(30회차 B '멈추는 쪽 조작')는 예전처럼 연다(그룹을 볼 수 없다 — 문서에 타협으로).
 */
export const WRITERS_MAX = 50;
export const USERNAME_RE = /^[A-Za-z0-9._@-]{1,64}$/;   // auth/permissions.js USERNAME_RE 와 같은 꼴(시험이 대조)

const s = (v, max = 64) => (typeof v === 'string' ? v : '').slice(0, max);

/** 저장된 목록 정리 — 있는 그룹(이름 그대로)만 · 계정 이름 규칙 · 중복 없음 · 상한. 빈 목록은 빼서 '제한 없음' 으로. 순수. */
export function normAcl(raw, groups = []) {
  const out = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const have = new Set((Array.isArray(groups) ? groups : []).map(String));
  for (const [g, list] of Object.entries(raw)) {
    if (!have.has(g) || !Array.isArray(list)) continue;
    const w = [...new Set(list.map((x) => s(x)).filter((x) => USERNAME_RE.test(x)))].slice(0, WRITERS_MAX);
    if (w.length) out[g] = w;
  }
  return out;
}

export const restricted = (acl, group) => !!(group && acl && Object.hasOwn(acl, group) && Array.isArray(acl[group]) && acl[group].length);
/** 이 계정이 이 그룹의 서버를 바꿀 수 있는가(소유자 등급은 호출부가 먼저 본다). */
export const canWriteGroup = (acl, group, username) => !restricted(acl, group) || acl[group].includes(String(username || ''));

/**
 * 쓰기 판정 — 막으면 { code, status:403, reason, groups } · 아니면 null. 순수.
 * @param {{username:string, ownerTier:boolean, acl:object, targets:{id:string,group?:string}[], moveTo?:string|undefined, removeGroup?:string}} o
 *   moveTo 를 주면(''도 — 그룹 없음으로) 소속 바꾸기, removeGroup 은 그 그룹 지우기.
 */
export function groupWriteIssue({ username = '', ownerTier = false, acl = {}, targets = [], moveTo = undefined, removeGroup = undefined } = {}) {
  if (ownerTier) return null;
  if (removeGroup !== undefined && restricted(acl, removeGroup)) {
    return { ok: false, code: 'group-acl-owner', status: 403, groups: [removeGroup], reason: `‘${removeGroup}’ 은 쓰기 제한 그룹이라 설정 소유자만 지울 수 있습니다(지우면 그 서버들의 제한이 풀린다).` };
  }
  const denied = new Set(); const outOf = new Set();
  for (const t of Array.isArray(targets) ? targets : []) {
    const g = s(t?.group);
    if (!canWriteGroup(acl, g, username)) denied.add(g);
    else if (moveTo !== undefined && g !== moveTo && restricted(acl, g)) outOf.add(g);
  }
  if (moveTo !== undefined && moveTo && !canWriteGroup(acl, moveTo, username)) denied.add(moveTo);
  if (denied.size) {
    const list = [...denied].slice(0, 10);
    return { ok: false, code: 'group-acl', status: 403, groups: list, reason: `쓰기 제한 그룹(${list.map((g) => `‘${g}’`).join(', ')})의 서버는 그 그룹에 지정된 계정만 바꿀 수 있습니다.` };
  }
  if (outOf.size) {
    const list = [...outOf].slice(0, 10);
    return { ok: false, code: 'group-acl-owner', status: 403, groups: list, reason: `쓰기 제한 그룹(${list.map((g) => `‘${g}’`).join(', ')}) 밖으로 서버를 옮기는 것은 설정 소유자만 할 수 있습니다(옮기면 제한이 풀린다).` };
  }
  return null;
}

/** 화면용 그룹 권한 보기 — 각 그룹의 제한 여부 · 이 계정이 쓸 수 있는가 · (보여 줄 때만) 쓰는 계정 이름. 순수. */
export function aclView(acl, groups, { username = '', ownerTier = false, showNames = true } = {}) {
  const out = {};
  for (const g of Array.isArray(groups) ? groups : []) {
    if (!restricted(acl, g)) continue;
    out[g] = { restricted: true, canWrite: ownerTier || acl[g].includes(String(username || '')), ...(showNames ? { writers: [...acl[g]] } : { writers: [] }) };
  }
  return out;
}
