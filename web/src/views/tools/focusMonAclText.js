/**
 * focusMonAclText.js — 서버 집중 모니터링 **그룹별 쓰기 권한** 화면 판정 · 문구(v3.59.0 묶음 C ⑨). 판정은 서버(`focusmon/groupAcl.js`)가 하고 응답 `groupAcl`
 * (제한 그룹마다 { canWrite, writers })을 내려 준다 — 화면은 그 값으로 단추를 잠그고 까닭을 보인다(서버가 다시 막는다 · 화면 잠금은 안내).
 */
export const ACL_NO_WRITE = '쓰기 제한 그룹 — 이 그룹에 지정된 계정만 바꿀 수 있습니다(설정 소유자에게 요청하세요).';
export const ACL_NOTE = '그룹에 쓸 수 있는 계정을 정하면 그 그룹 서버의 수집 시작 · 끝 · 시험 · 수정 · 삭제 · 옮기기 · 사건 적기 · 디스크 점검 실행은 그 계정과 설정 소유자만 합니다. 보기는 그대로입니다 · 비우면 제한이 없습니다.';

/** 그룹의 권한 — 제한 없음이면 { restricted:false, canWrite:true }. */
export function aclInfo(groupAcl, group) {
  const g = typeof group === 'string' ? group : '';
  const a = g && groupAcl && typeof groupAcl === 'object' && Object.hasOwn(groupAcl, g) ? groupAcl[g] : null;
  if (!a || !a.restricted) return { restricted: false, canWrite: true, writers: [] };
  return { restricted: true, canWrite: a.canWrite === true, writers: Array.isArray(a.writers) ? a.writers.filter((x) => typeof x === 'string') : [] };
}
export const canWriteTarget = (groupAcl, t) => aclInfo(groupAcl, t?.group || '').canWrite;

/** 그룹 표지 — 제한 없음이면 null. */
export function aclBadge(info) {
  if (!info?.restricted) return null;
  const who = info.writers.length ? `쓸 수 있는 계정: ${info.writers.join(', ')}` : '쓸 수 있는 계정 이름은 보이지 않습니다';
  return info.canWrite
    ? { text: `쓰기 제한 · ${info.writers.length || '—'}명`, tone: 'off', title: who }
    : { text: '쓰기 제한 · 나는 못 바꿈', tone: 'warn', title: `${ACL_NO_WRITE} ${who}` };
}

/** 고른 서버 가운데 이 계정이 바꿀 수 없는 것(이름) — 고른 서버로 하는 단추의 잠금 · 까닭. */
export function blockedNames(groupAcl, ids = [], byId = new Map()) {
  const out = [];
  for (const id of ids) { const t = byId.get(id); if (t && !canWriteTarget(groupAcl, t)) out.push(t.name || id); }
  return out;
}
export function blockedText(names = []) {
  if (!names.length) return '';
  const head = names.slice(0, 3).join(', ');
  return `쓰기 제한 그룹의 서버 ${names.length}대(${head}${names.length > 3 ? ' 등' : ''})는 바꿀 수 없습니다 — 고르기에서 빼세요.`;
}

/** 편집 저장 결과 문구 — 서버가 돌려준 목록. */
export function aclSavedText(group, writers = []) {
  return writers.length ? `그룹 ${group} 은(는) 이제 ${writers.join(', ')} 계정(과 설정 소유자)만 바꿀 수 있습니다.` : `그룹 ${group} 의 쓰기 제한을 풀었습니다.`;
}
