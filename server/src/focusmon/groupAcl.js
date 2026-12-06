/**
 * focusmon/groupAcl.js — **그룹별 쓰기 권한**(v3.82.0 묶음 C ⑨ — 11-20 남은 일 '그룹별 권한' · 사용자 "모두 넣어서 구현해줘" · 고른 것 '기존 화면 틀로 바로 구현').
 *
 * 모델(판정 코어 하나 — 라우트 · 화면이 같은 함수):
 *  · 그룹마다 '쓸 수 있는 계정' 목록(writers)을 둘 수 있다. 목록이 있는 그룹 = **제한 그룹**. 없으면 예전과 같다(admin + 조회 · 쓰기 전체 범위).
 *  · 이 권한은 **막기만 한다** — 조회 문(admin + 전체 범위)과 쓰기 문(admin + 조회 · 쓰기 전체 범위 · 데모 차단)을 지난 요청에서
 *    제한 그룹의 서버를 바꾸는 쓰기를 목록 밖 계정에 403 으로 막는다. 문을 넓히지 않는다(목록에 넣어도 범위 계정은 여전히 못 쓴다).
 *  · **설정 소유자 등급**(`settingsOwnerGradeDenial` — 소유자 ∧ 전체 범위)은 늘 통과한다 — 목록을 고치는 쪽이라 막아도 뜻이 없고, 모두가 잠기는 사고의 복구 길이다.
 *  · 서버를 제한 그룹 **밖으로** 옮기는 것(그룹 바꾸기 · 그룹 지우기)은 소유자 등급만 — 쓰는 사람이 자기 그룹의 제한을 스스로 풀지 못하게.
 *    제한 그룹 **안으로** 옮기는 것은 그 그룹을 쓸 수 있을 때만.
 *  · 조회 · 전 대상 설정(수집 설정 · 키 · 알림 규칙 · 엣지 깨우기 · 그룹 만들기)은 서버 조작이 아니라 이 권한 밖이다(문서에 밝힌다).
 *  · **v3.82.0 반증 acl-1 · acl-2(재현) — 다시 설계: 제한은 등록 항목이 아니라 같은 기계(주소 + 담당 노드 — `machineKey`)에 걸린다.**
 *    같은 기계를 가리키는 다른 항목(계정 · 포트만 다른 별칭)도 그 제한 그룹의 제한을 함께 받는다 ·
 *    제한 그룹 항목을 **줄이는** 쓰기(지우기 · 주소나 담당 노드 바꾸기 · 노드 옮기기 · 밖으로 옮기기 — `shrink` · `dest`)는 소유자 등급만
 *    (예전에는 쓰는 계정이 '지우고 그룹 없이 다시 넣기' 로, 목록 밖 계정이 '다른 계정 이름으로 같은 IP 등록' 으로 제한을 피했다).
 *  · **반증 3차 다시 설계(acl3-1 · 3-2 · 3-4 · 3-5) — 같은 서버(별칭) 판정은 결정적 근거 하나: 등록부의 주소 + 담당 노드(`machineKey`).**
 *    2차는 집중 모니터링의 같은 서버 코어(`audit/sameMachine.machineIndex` — 같은 VM · 연결 시험 호스트 이름)를 권한에도 썼는데, 추정 근거라
 *     ① 누구나 넣고 고치는 표시 이름 항목으로 이름 묶음 상한(NAME_BUCKET_MAX)을 넘겨 호스트 이름 별칭을 끌 수 있었고(acl3-1 · 같은 요청의 '후' 모습도 묶음을 채움 — 3-2),
 *     ② 호스트 이름은 메모리(수집 hello · 연결 시험)에만 있어 포탈 재시작(자동 업그레이드마다) 뒤 판정이 바뀌었고(3-5),
 *     ③ 짧은 이름 · 법인 모름 · VM 이 법인을 못 가름으로 다른 서버를 같은 서버로 보고 정상 쓰기를 막았다(3-4).
 *    **권한 판정은 같은 입력(등록부)에 늘 같은 답이어야 한다** — 그래서 등록부에 저장된 값(정규 IPv4 주소 + 담당 노드)만 쓴다.
 *    추정 근거(같은 VM · 호스트 이름)는 디스크 점검 자동 설치 · 준비(`routes/api/focusMonAcl.js machineFor` — '넓게 잡는 쪽이 안전')에만 남는다.
 *    ⚠ 타협: 같은 서버를 **다른 IP**(둘째 NIC · 별칭 IP)로 등록한 것은 별칭으로 잡지 않는다(결정적 근거가 없다 · 소유자가 별칭을 명시하는 기능은 다음 일).
 *    반증 4차 acl4-2(사실 정정): 그 근거가 될 두 추정은 까닭이 다르다 — **호스트 이름**은 표시 이름 항목으로 이름 묶음 상한을 넘겨 끌 수 있고 메모리(hello)에만 있다(①②) ·
 *    **같은 VM**(인벤토리)은 표시 이름으로 끌 수 없다(묶음 상한은 이름 근거에만 걸린다 — sameMachine.js) — 다만 중앙 스냅샷이 메모리라 재시작 뒤 첫 수집 전에는 비고(②),
 *    중앙 직접('' 노드) 대상은 여러 법인이라 VM 이 법인을 못 가려 다른 서버를 같은 서버로 본다(③). '소유자가 그 등록도 제한 그룹에 넣는다' 는 **이미 있는 등록**에만 통한다 —
 *    목록 밖 계정이 같은 서버를 다른 IP 로 **새로 등록**(그룹 없이)하는 것은 막지 못하고, 그 등록으로 바로 수집 · 점검을 돌릴 수 있다(화면 ACL_NOTE 가 그대로 말한다).
 *  · 색인(`aliasIndex` — machineKey → 그 기계의 그룹 있는 등록)은 라우트 쪽 문(`routes/api/focusMonAcl.js aclGate`)이 문 하나에 한 번 만든다 — 이 파일은 판정만(순수).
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
/** 막은 응답에 싣는 까닭 등록(별칭) 수 상한. */
export const VIA_MAX = 5;

/**
 * 같은 기계 색인 — machineKey → 그 기계의 **그룹 있는** 등록 [{ id, name, group }](그룹 없는 등록은 별칭 그룹을 만들지 않으니 넣지 않는다 · 주소 없는 항목도). O(N). 순수.
 * 반증 3차 acl3-2: 이 요청이 만들 '후' 모습(후보)은 넣지 않는다 — 지금 등록부(+ 데모)만이 기준이다(같은 요청의 다른 변경이 판정을 바꾸지 못하게).
 * @param {object[]} targets  등록부 대상 전부(+ 데모 — 범위와 무관)
 * @returns {Map<string, Array<{id:string, name:string, group:string}>>}
 */
export function aliasIndex(targets = []) {
  const m = new Map();
  for (const t of Array.isArray(targets) ? targets : []) {
    if (!t || typeof t.id !== 'string' || !t.id || !t.host || !t.group) continue;
    const k = machineKey(t); let a = m.get(k); if (!a) { a = []; m.set(k, a); }
    a.push({ id: t.id, name: s(t.name) || t.id, group: s(t.group) });
  }
  return m;
}

/**
 * 쓰기 판정 — 막으면 { code, status:403, reason, groups(, via) } · 아니면 null. 순수.
 * v3.82.0 반증 2차(acl2-1 · 2 · 7) 다시 설계 — **변경 목록** 모델: 항목마다 { group(지금 그룹 — 새 항목은 ''), dest(바뀌는 그룹 — 그대로면 undefined),
 *   shrink(지금 기계에서 그 항목이 빠지는가 — 지우기 · 주소/노드 바꾸기), aliasRefs(같은 기계의 다른 그룹 있는 등록 [{id, name, group}] — 전 · 후 기계 모두),
 *   groups(별칭 그룹 — aliasRefs 의 그룹 · 옛 호출부 호환) }.
 *  · 덮는 제한 그룹(group · dest · 별칭 그룹) 가운데 하나라도 못 쓰면 'group-acl' — 반증 3차: 별칭 때문에 막혔으면 그 등록을 via(최대 VIA_MAX)와 사유 한 줄에 싣는다
 *    (예전 응답은 그룹 이름만 알려 어느 서버 때문인지 몰랐다 — acl3-4). 항목 자기 그룹(group · dest)과 같은 그룹의 별칭은 까닭이 아니라 싣지 않는다.
 *  · 지금 그룹이 제한 그룹이고 그 항목이 빠지면(shrink 또는 다른 그룹으로) 소유자만 'group-acl-owner' — '안으로 옮기며 IP 고치기' 는 빼는 쓰기가 아니다(지금 그룹 기준)
 * @param {{username:string, ownerTier:boolean, acl:object, entries:Array<{group?:string, dest?:string, shrink?:boolean, groups?:string[], aliasRefs?:Array<{id:string,name?:string,group:string}>}>, removeGroup?:string}} o
 */
export function groupWriteIssue({ username = '', ownerTier = false, acl = {}, entries = [], removeGroup = undefined } = {}) {
  if (ownerTier) return null;
  if (removeGroup !== undefined && restricted(acl, removeGroup)) {
    return { ok: false, code: 'group-acl-owner', status: 403, groups: [removeGroup], reason: `‘${removeGroup}’ 은 쓰기 제한 그룹이라 설정 소유자만 지울 수 있습니다(지우면 그 서버들의 제한이 풀린다).` };
  }
  const denied = new Set(); const outOf = new Set(); const via = new Map();
  for (const e of Array.isArray(entries) ? entries : []) {
    const g = s(e?.group); const d = e?.dest === undefined ? undefined : s(e.dest);
    const refs = (Array.isArray(e?.aliasRefs) ? e.aliasRefs : []).filter((r) => r && typeof r === 'object');
    const covered = [...new Set([g, d, ...(Array.isArray(e?.groups) ? e.groups.map((x) => s(x)) : []), ...refs.map((r) => s(r.group))])].filter(Boolean);
    let ok = true;
    for (const c of covered) if (!canWriteGroup(acl, c, username)) { denied.add(c); ok = false; }
    if (!ok) {
      for (const r of refs) {
        const rg = s(r.group); const id = s(r.id);
        if (via.size >= VIA_MAX || !id || via.has(id) || !rg || rg === g || rg === d || canWriteGroup(acl, rg, username)) continue;
        via.set(id, { id, name: s(r.name) || id, group: rg });
      }
      continue;
    }
    if (restricted(acl, g) && (e?.shrink === true || (d !== undefined && d !== g))) outOf.add(g);
  }
  if (denied.size) {
    const list = [...denied].slice(0, 10);
    const v = [...via.values()];
    const why = v.length ? ` — 같은 IP · 담당 노드의 다른 등록 ${v.slice(0, 3).map((x) => `‘${x.name}’`).join(', ')}${v.length > 3 ? ` 외 ${v.length - 3}개` : ''} 때문입니다.` : '';
    return { ok: false, code: 'group-acl', status: 403, groups: list, via: v, reason: `쓰기 제한 그룹(${list.map((x) => `‘${x}’`).join(', ')})의 서버(같은 IP · 같은 담당 노드의 다른 등록 포함)는 그 그룹에 지정된 계정만 바꿀 수 있습니다${why || '.'}` };
  }
  if (outOf.size) {
    const list = [...outOf].slice(0, 10);
    return { ok: false, code: 'group-acl-owner', status: 403, groups: list, reason: `쓰기 제한 그룹(${list.map((x) => `‘${x}’`).join(', ')})의 서버를 빼는 쓰기(다른 그룹으로 옮기기 · 지우기 · IP 나 담당 노드 바꾸기)는 설정 소유자만 할 수 있습니다(제한이 풀린다).` };
  }
  return null;
}

/**
 * 변경(전 → 후) 하나를 판정 항목으로 — 별칭은 같은 기계 색인(`aliasIndex`)에서 전 · 후 기계 모두로 찾고, 자기 자신(전 · 후의 id)은 뺀다. 순수.
 * @param {{before?:object|null, after?:object|null}} c  before 없음 = 새 항목 · after 없음 = 지우기 · 둘이 같은 객체 = 서버 조작(바꾸지 않음)
 * @param {Map<string, Array<{id:string, name:string, group:string}>>|null} index
 */
export function entryOf(c, index = null) {
  const b = c?.before || null; const a = c?.after || null;
  const self = new Set([b?.id, a?.id].filter((x) => typeof x === 'string' && x));
  const refs = new Map();
  if (index && typeof index.get === 'function') {
    for (const x of [b, a]) {
      if (!x || !x.host) continue;
      for (const r of index.get(machineKey(x)) || []) if (r && !self.has(r.id) && !refs.has(r.id)) refs.set(r.id, r);
    }
  }
  const aliasRefs = [...refs.values()];
  const bg = b ? (b.group || '') : '';
  const ag = a ? (a.group || '') : '';
  return { group: bg, dest: a && (!b || ag !== bg) ? ag : undefined, shrink: !!b && (!a || machineKey(a) !== machineKey(b)), groups: [...new Set(aliasRefs.map((r) => r.group))], aliasRefs };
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
