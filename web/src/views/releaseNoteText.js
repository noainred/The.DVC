/**
 * 릴리스 노트 한 줄 → 화면 문자열(v2.607, 감사 WEB2607-08). release-notes.json 은 마크다운 관례(백틱 코드 표기)로
 * 적혀 있는데 화면은 평문으로 그려 백틱이 글자로 샜다. 짝이 맞는 백틱 구간을 홑화살괄호 ‘ ’ 로 바꾼다
 * (CLAUDE.md 값 인용 규칙). `**강조**` 는 BoldText 가 처리한다. 짝이 없는 백틱은 그대로 둔다(지어내지 않는다).
 */
export function releaseLineText(line) {
  const s = String(line ?? '');
  if (!s.includes('`')) return s;
  return s.replace(/`([^`\n]{1,400})`/g, '‘$1’');
}

/**
 * 반증 11e N4: 노트 파일을 못 읽었을 때 목록 위 안내(서버 `unread` — 값은 오류 코드). 읽기 오류 동안 관리자 기록 노트가 빠진 목록이
 * '기록 없음' 과 구별되지 않았다. 코드는 영문 대문자 · 숫자 · 밑줄만 싣는다(서버 글자를 그대로 그리지 않는다). 없으면 null.
 */
const codeOf = (v) => { const s = String(v ?? '').slice(0, 32); return /^[A-Z0-9_-]+$/.test(s) ? s : '읽기 오류'; };
export function releaseUnreadText(unread, { admin = false } = {}) {
  if (!unread || typeof unread !== 'object') return null;
  // 반증 11f R4: 조치(파일 권한 · 디스크 확인)는 서버를 만질 수 있는 관리자에게만 — 그 밖에는 관리자에게 알리라고 한다
  const fix = (what) => (admin ? `${what} 확인하십시오.` : '포탈 관리자에게 알려 주십시오.');   // what 은 조사까지(Chromium 21: '디스크을')
  const parts = [];
  if (unread.user != null) parts.push(`관리자 기록 노트 파일을 읽지 못해(${codeOf(unread.user)}) 기록 노트가 목록에서 빠졌습니다 — 손상이 아니라 원본은 그대로${admin ? '이고, 그동안 기록 추가 · 삭제는 거절됩니다' : '입니다'}. ${fix('파일 권한 · 소유자 · 디스크를')}`);
  if (unread.builtin != null) parts.push(`내장 변경 이력을 읽지 못해(${codeOf(unread.builtin)}) 목록에서 빠졌습니다 — ${fix('설치 파일 권한 · 디스크를')}`);
  return parts.length ? parts.join(' ') : null;
}
