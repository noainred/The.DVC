/**
 * focusMonAclText.js — 서버 집중 모니터링 **그룹별 쓰기 권한** 화면 판정 · 문구(v3.81.0 묶음 C ⑨). 판정은 서버(`focusmon/groupAcl.js`)가 하고 응답 `groupAcl`
 * (제한 그룹마다 { canWrite, writers })을 내려 준다 — 화면은 그 값으로 단추를 잠그고 까닭을 보인다(서버가 다시 막는다 · 화면 잠금은 안내).
 */
// 반증 3차(acl3-1 · 3-4 · 3-5): 같은 서버 판정은 등록부의 주소 + 담당 노드 하나(결정적 근거)다 — 같은 VM · 호스트 이름은 권한에 쓰지 않는다(문구도 그대로 말한다).
export const ACL_NO_WRITE = '쓰기 제한 그룹의 서버입니다(같은 IP · 같은 담당 노드의 다른 등록 — 포트 · 계정만 다른 것 — 포함) — 그 그룹에 지정된 계정만 바꿀 수 있습니다(설정 소유자에게 요청하세요).';
// 반증 4차 acl4-2(사실 정정): '그 등록도 이 그룹에 넣으세요' 는 이미 있는 등록에만 통한다 — 목록 밖 계정이 다른 IP 로 새로 등록하는 것은 막지 못한다(문구가 그대로 말한다).
export const ACL_NOTE = '그룹에 쓸 수 있는 계정을 정하면 그 그룹 서버(같은 IP · 같은 담당 노드의 다른 등록 — 포트 · 계정만 다른 것 — 포함)의 수집 시작 · 끝 · 시험 · 수정 · 사건 적기 · 디스크 점검 실행은 그 계정과 설정 소유자만 합니다. 같은 서버라도 다른 IP 로 등록한 것(둘째 NIC 등)은 따로 보므로 이미 있는 그런 등록은 이 그룹에도 넣으세요 — 목록 밖 계정이 같은 서버를 다른 IP 로 새로 등록하는 것은 막지 못합니다(그 등록은 그룹 없이 바로 수집 · 점검할 수 있다). 그 서버를 그룹에서 빼는 쓰기(다른 그룹으로 옮기기 · 지우기 · IP 나 담당 노드 바꾸기)는 설정 소유자만 합니다. 보기는 그대로입니다 · 비우면 제한이 없습니다.';
/** 제한 그룹 지우기 — 소유자 등급만(지우면 제한이 풀린다 · 서버 groupWriteIssue removeGroup 과 같은 규칙). */
export const ACL_GROUP_OWNER_ONLY = '쓰기 제한 그룹은 설정 소유자만 지울 수 있습니다(지우면 제한이 풀린다).';

/** 그룹의 권한 — 제한 없음이면 { restricted:false, canWrite:true }. */
export function aclInfo(groupAcl, group) {
  const g = typeof group === 'string' ? group : '';
  const a = g && groupAcl && typeof groupAcl === 'object' && Object.hasOwn(groupAcl, g) ? groupAcl[g] : null;
  if (!a || !a.restricted) return { restricted: false, canWrite: true, writers: [] };
  return { restricted: true, canWrite: a.canWrite === true, writers: Array.isArray(a.writers) ? a.writers.filter((x) => typeof x === 'string') : [] };
}
/**
 * 이 서버를 바꿀 수 있나 — 서버가 내려 준 '못 바꾸는 서버' 목록(`aclBlocked` — 같은 기계의 별칭 · 제한 그룹까지 서버가 판정)이 있으면 그것으로,
 * 없으면(옛 응답) 그룹 이름으로(반증 acl-5 — 화면 잠금과 서버 판정이 갈렸다).
 */
export function canWriteTarget(groupAcl, t, blocked = null) {
  if (blocked && typeof blocked.has === 'function') return !blocked.has(t?.id);
  return aclInfo(groupAcl, t?.group || '').canWrite;
}

/** 그룹 표지 — 제한 없음이면 null. */
export function aclBadge(info) {
  if (!info?.restricted) return null;
  const who = info.writers.length ? `쓸 수 있는 계정: ${info.writers.join(', ')}` : '쓸 수 있는 계정 이름은 보이지 않습니다';
  return info.canWrite
    ? { text: `쓰기 제한 · ${info.writers.length || '—'}명`, tone: 'off', title: who }
    : { text: '쓰기 제한 · 나는 못 바꿈', tone: 'warn', title: `${ACL_NO_WRITE} ${who}` };
}

/** 고른 서버 가운데 이 계정이 바꿀 수 없는 것(이름) — 고른 서버로 하는 단추의 잠금 · 까닭. */
export function blockedNames(groupAcl, ids = [], byId = new Map(), blocked = null) {
  const out = [];
  for (const id of ids) { const t = byId.get(id); if (t && !canWriteTarget(groupAcl, t, blocked)) out.push(t.name || id); }
  return out;
}
/** 수집 하나 전체(연장 · 끝)를 할 수 있나 — 그 수집의 서버 모두. */
export const sessionWritable = (s, blocked) => !(blocked && typeof blocked.has === 'function') || !(Array.isArray(s?.targets) ? s.targets : []).some((id) => blocked.has(id));
/** 묶음으로 보낸 요청의 실패 사유(403 사유 · 그 밖은 요청 실패) — '다시 누르세요' 로 뭉개지 않는다(반증 acl-6). */
export function settledText(rs = [], verbOk, verbBad) {
  const bad = rs.filter((x) => x.status === 'rejected');
  if (!bad.length) return { tone: 'ok', text: verbOk };
  const why = [...new Set(bad.map((x) => x.reason?.body?.reason || x.reason?.message || '요청 실패'))].slice(0, 2).join(' / ');
  return { tone: 'bad', text: `${verbBad} ${bad.length}건 — ${why}` };
}
export function blockedText(names = []) {
  if (!names.length) return '';
  const head = names.slice(0, 3).join(', ');
  return `쓰기 제한 그룹의 서버 ${names.length}대(${head}${names.length > 3 ? ' 등' : ''})는 바꿀 수 없습니다 — 고르기에서 빼세요.`;
}

/** 그룹 서버 가운데 별칭 때문에 잠긴 것이 있어 그룹 이름 바꾸기 · 지우기를 못 할 때의 까닭 — 이름은 셋까지. */
export function groupAliasText(names = []) {
  if (!names.length) return '';
  const head = names.slice(0, 3).join(', ');
  return `이 그룹 서버 ${names.length}대(${head}${names.length > 3 ? ' 등' : ''})와 같은 IP · 같은 담당 노드의 다른 등록이 내가 못 쓰는 쓰기 제한 그룹에 있어 이 그룹의 이름을 바꾸거나 지울 수 없습니다(설정 소유자에게 요청하세요).`;
}
/**
 * 그룹 카드의 '이름 바꾸기' · '지우기' 를 막는 까닭 — { rename, remove }(빈 문자열 = 할 수 있음). 반증 4차 acl4-1(재현): 서버(registry.renameGroup · deleteGroup)는
 *   반증 3차 acl3-6 부터 그 그룹 서버마다 전 → 후를 문에 넘겨, 그룹 서버 가운데 하나라도 잠금 목록(aclBlocked — 같은 기계의 별칭까지 서버 판정)에 있으면 둘 다 403 이다.
 *   예전 화면은 그룹 이름만 보고 단추를 열어 누르면 403 이 났다(화면 잠금과 서버 판정이 다시 갈림 — 반증 acl-5 와 같은 종류).
 *  · 이름 바꾸기: 그룹을 못 쓰면 · 아니면 그룹 서버 가운데 잠긴 것이 있으면. 지우기: 제한 그룹이고 소유자 등급이 아니면(removeGroup) · 아니면 같은 잠김.
 *    (서버 판정 항목의 덮는 그룹 = {지금 그룹, 별칭 그룹} 이 서버 조작 판정과 같다 — 그래서 잠금 목록으로 충분하다. 서버 시험이 같은 입력의 실제 응답과 대조한다.)
 *  · 등록부 서버만 본다(데모 서버는 서버가 그룹 이름 바꾸기 · 지우기에 넣지 않는다) · 잠금 목록이 없으면(옛 응답) 그룹 이름으로만.
 */
export function groupEditIssue(groupAcl, group, targets = [], blocked = null, owner = false) {
  const info = aclInfo(groupAcl, group);
  const hit = blocked && typeof blocked.has === 'function'
    ? (Array.isArray(targets) ? targets : []).filter((t) => t && !t.demo && t.group === group && blocked.has(t.id)).map((t) => t.name || t.id)
    : [];
  const why = groupAliasText(hit);
  return { rename: info.canWrite ? why : ACL_NO_WRITE, remove: info.restricted && !owner ? ACL_GROUP_OWNER_ONLY : why };
}

/** 편집 저장 결과 문구 — 서버가 돌려준 목록. */
export function aclSavedText(group, writers = []) {
  return writers.length ? `그룹 ${group} 은(는) 이제 ${writers.join(', ')} 계정(과 설정 소유자)만 바꿀 수 있습니다.` : `그룹 ${group} 의 쓰기 제한을 풀었습니다.`;
}
