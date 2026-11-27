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
 *  · **v3.59.0 반증 acl-1 · acl-2(재현) — 다시 설계: 제한은 등록 항목이 아니라 같은 기계(주소 + 담당 노드 — `machineKey`)에 걸린다.**
 *    같은 기계를 가리키는 다른 항목(계정 · 포트만 다른 별칭)도 그 제한 그룹의 제한을 함께 받는다(`groups` — 등록부가 채운다) ·
 *    제한 그룹 항목을 **줄이는** 쓰기(지우기 · 주소나 담당 노드 바꾸기 · 노드 옮기기 · 밖으로 옮기기 — `shrink` · `moveTo`)는 소유자 등급만
 *    (예전에는 쓰는 계정이 '지우고 그룹 없이 다시 넣기' 로, 목록 밖 계정이 '다른 계정 이름으로 같은 IP 등록' 으로 제한을 피했다).
 *  · **반증 2차 다시 설계**: 같은 서버 판정은 집중 모니터링의 같은 서버 코어 하나(`audit/sameMachine.machineIndex` — 주소(같은 노드) · 인벤토리 같은 VM · 호스트 이름)를
 *    라우트 쪽 `routes/api/focusMonAcl.js aclGate` 가 요청마다 한 번 만들어 쓴다 — 이 파일은 판정만(색인 없음 · 순수).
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

/** 기계가 바뀌었나 — 주소 또는 담당 노드(대소문자 무시). 쓰기의 '빼는 쓰기' 판정에 쓴다. */
export const machineKey = (t) => `${String(t?.host || '')}|${String(t?.agent || '').toLowerCase()}`;
export const restricted = (acl, group) => !!(group && acl && Object.hasOwn(acl, group) && Array.isArray(acl[group]) && acl[group].length);
/** 이 계정이 이 그룹의 서버를 바꿀 수 있는가(소유자 등급은 호출부가 먼저 본다). */
export const canWriteGroup = (acl, group, username) => !restricted(acl, group) || acl[group].includes(String(username || ''));
/** 별칭으로 쓰는 같은 서버 근거 — 주소는 같은 담당 노드일 때만(법인끼리 사설 IP 가 겹친다) · 인벤토리 같은 VM · 연결 시험 호스트 이름. 표시 이름 근거(name)는 약해서 쓰지 않는다. */
export const ACL_BASIS = Object.freeze(['addr', 'vm', 'hostname']);

/**
 * 쓰기 판정 — 막으면 { code, status:403, reason, groups } · 아니면 null. 순수.
 * v3.59.0 반증 2차(acl2-1 · 2 · 7) 다시 설계 — **변경 목록** 모델: 항목마다 { group(지금 그룹 — 새 항목은 ''), dest(바뀌는 그룹 — 그대로면 undefined),
 *   shrink(지금 기계에서 그 항목이 빠지는가 — 지우기 · 주소/노드 바꾸기), groups(같은 서버로 보이는 다른 항목들의 그룹 — 전 · 후 기계 모두) }.
 *  · 덮는 제한 그룹(group · dest · groups) 가운데 하나라도 못 쓰면 'group-acl'
 *  · 지금 그룹이 제한 그룹이고 그 항목이 빠지면(shrink 또는 다른 그룹으로) 소유자만 'group-acl-owner' — '안으로 옮기며 IP 고치기' 는 빼는 쓰기가 아니다(지금 그룹 기준)
 * @param {{username:string, ownerTier:boolean, acl:object, entries:Array<{group?:string, dest?:string, shrink?:boolean, groups?:string[]}>, removeGroup?:string}} o
 */
export function groupWriteIssue({ username = '', ownerTier = false, acl = {}, entries = [], removeGroup = undefined } = {}) {
  if (ownerTier) return null;
  if (removeGroup !== undefined && restricted(acl, removeGroup)) {
    return { ok: false, code: 'group-acl-owner', status: 403, groups: [removeGroup], reason: `‘${removeGroup}’ 은 쓰기 제한 그룹이라 설정 소유자만 지울 수 있습니다(지우면 그 서버들의 제한이 풀린다).` };
  }
  const denied = new Set(); const outOf = new Set();
  for (const e of Array.isArray(entries) ? entries : []) {
    const g = s(e?.group); const d = e?.dest === undefined ? undefined : s(e.dest);
    const covered = [...new Set([g, d, ...(Array.isArray(e?.groups) ? e.groups.map((x) => s(x)) : [])])].filter(Boolean);
    let ok = true;
    for (const c of covered) if (!canWriteGroup(acl, c, username)) { denied.add(c); ok = false; }
    if (!ok) continue;
    if (restricted(acl, g) && (e?.shrink === true || (d !== undefined && d !== g))) outOf.add(g);
  }
  if (denied.size) {
    const list = [...denied].slice(0, 10);
    return { ok: false, code: 'group-acl', status: 403, groups: list, reason: `쓰기 제한 그룹(${list.map((x) => `‘${x}’`).join(', ')})의 서버(같은 서버로 보이는 다른 등록 포함)는 그 그룹에 지정된 계정만 바꿀 수 있습니다.` };
  }
  if (outOf.size) {
    const list = [...outOf].slice(0, 10);
    return { ok: false, code: 'group-acl-owner', status: 403, groups: list, reason: `쓰기 제한 그룹(${list.map((x) => `‘${x}’`).join(', ')})의 서버를 빼는 쓰기(다른 그룹으로 옮기기 · 지우기 · IP 나 담당 노드 바꾸기)는 설정 소유자만 할 수 있습니다(제한이 풀린다).` };
  }
  return null;
}

/**
 * 변경(전 → 후) 하나를 판정 항목으로 — 별칭 그룹은 호출부가 준 함수(같은 서버 색인)로. 순수.
 * @param {{before?:object|null, after?:object|null}} c  before 없음 = 새 항목 · after 없음 = 지우기 · 둘이 같은 객체 = 서버 조작(바꾸지 않음)
 * @param {(t:object)=>string[]} aliasGroups
 */
export function entryOf(c, aliasGroups = () => []) {
  const b = c?.before || null; const a = c?.after || null;
  const groups = new Set();
  for (const x of [b, a]) if (x) for (const g of aliasGroups(x) || []) groups.add(g);
  const bg = b ? (b.group || '') : '';
  const ag = a ? (a.group || '') : '';
  return { group: bg, dest: a && (!b || ag !== bg) ? ag : undefined, shrink: !!b && (!a || machineKey(a) !== machineKey(b)), groups: [...groups] };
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
