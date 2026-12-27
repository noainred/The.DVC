/**
 * keyvault/defaultCreds.js — 제조사 기본값으로 널리 알려진 계정 · 비밀번호인가(E13 — 막지 않고 한 번 되묻는다).
 *
 *  · 저장하려는 값을 **메모리에서만** 견준다 — 결과(예 / 아니오)만 돌려주고, 어느 조합이었는지는 응답 · 감사 · 콘솔에 적지 않는다(적으면 그것이 비밀번호다).
 *  · 이미 저장된 값을 훑어 ‘기본값을 쓰는 서버 목록’ 을 만들지 않는다 — 그 목록은 침입자가 가장 먼저 찾을 것이다.
 *  · 아래는 제조사 문서에 공개된 값이고, 전부가 아니다. ‘경고가 없으면 안전하다’ 는 뜻이 아니다(화면 문구도 그렇게 말하지 않는다).
 *    제품마다 다른 임의 값(HPE iLO · 요즘 Supermicro)은 견줄 수 없다.
 */
const PAIRS = Object.freeze({
  idrac: [['root', 'calvin'], ['admin', 'admin'], ['ADMIN', 'ADMIN'], ['USERID', 'PASSW0RD'], ['admin', 'password']],
  network: [['admin', ''], ['admin', 'admin'], ['admin', 'password'], ['cvpadmin', 'cvpadmin'], ['root', 'fibranne'], ['factory', 'serial'], ['user', 'password'], ['cisco', 'cisco'], ['admin', 'arista']],
  bm: [['root', 'root'], ['root', 'password'], ['root', 'changeme'], ['root', 'calvin'], ['root', 'toor'], ['admin', 'admin'], ['admin', 'password'], ['administrator', 'administrator'], ['administrator', 'password'], ['administrator', 'P@ssw0rd'], ['vagrant', 'vagrant'], ['ubuntu', 'ubuntu']],
});
const TABLE = Object.freeze(Object.fromEntries(Object.entries({ ...PAIRS, vm: PAIRS.bm }).map(([k, v]) => [k, new Set(v.map(([u, p]) => `${u.toLowerCase()}\n${p}`))])));

/** 도메인 표기(‘도메인\계정’ · ‘계정@도메인’)는 떼고 견준다. 비밀번호는 대소문자까지, 또는 계정 이름과 글자가 똑같으면 참. */
export function isDefaultCred(family, username, password) {
  if (typeof password !== 'string' || !password) return false;
  const u = String(username || '').slice(0, 256).trim(); const name = (u.includes('\\') ? u.slice(u.lastIndexOf('\\') + 1) : u.split('@', 1)[0]).toLowerCase();
  if (!name) return false;
  return password.toLowerCase() === name || (Object.hasOwn(TABLE, family) && TABLE[family].has(`${name}\n${password}`));
}
