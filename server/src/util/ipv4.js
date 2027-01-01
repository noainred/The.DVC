/**
 * util/ipv4.js — IPv4 점표기 ↔ uint32 의 **단일 소스**(v2.586).
 *
 * ⚠ 왜: 같은 함수가 6벌(`ipam/ledger.js`·`ipam/scan.js`·`ipam/rangePolicies.js`·`provision/spec.js`·
 *   `search/deepSearch.js ipToInt`·`idrac/iprange.js ipToInt`) 있었고 **서로 다르게** 동작했다.
 *   가장 느슨한 `ipam/scan.js` 판본(=`isIpv4`, "키 오염·잘못된 입력 차단용 공용 검증기")은
 *   `Number('') === 0` 때문에 **'10..1.1'·'10.1.1.' 을 유효 IP 로 받았고**(빈 옥텟 → 0), `'10.1.0x1.1'`
 *   (16진)·`'1e0'`(지수) 도 통과시켰다. 그 값은 IPAM 수동 지정 키·스캔 대상으로 저장된다.
 *   · 선행 0(`'010'`)은 **10진수로 받는다**(예전 판본 전부의 동작 — 저장된 스캔 범위·override 키가 깨지지 않게).
 *     원문 토큰을 그대로 접속처로 쓰는 곳은 8진수 오해석 위험이 있으므로 **정규형(`numToIp`)으로 바꿔 쓰거나
 *     거부**해야 한다 — `svcmon/genspec.js nonCanonicalIp` 가 그 예다.
 *   · 앞뒤 공백은 다듬는다(붙여넣기).
 */
const OCTET = /^\d+$/;

/** '10.0.0.1' → 167772161. 유효하지 않으면 null. */
export function ipToNum(s) {
  if (typeof s !== 'string' && typeof s !== 'number') return null;
  const parts = String(s).trim().split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!OCTET.test(p)) return null;
    const x = Number(p);
    if (x > 255) return null;
    n = n * 256 + x;
  }
  return n >>> 0;
}

/** 167772161 → '10.0.0.1'. */
export function numToIp(n) {
  const v = Number(n) >>> 0;
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.');
}

/** 유효한 IPv4 점표기인가. */
export const isIpv4 = (s) => ipToNum(s) != null;

/**
 * 접속처 판정용 IPv4 — **정규형일 때만** 숫자를 준다(v2.589, 감사 ARCH-A2).
 * ⚠ 허용 목록 대조에 느슨한 `ipToNum` 을 쓰면 `'010.0.0.5'` 가 10.0.0.5 로 허용되는데 실제 접속의
 *   `dns.lookup`(glibc inet_aton)은 그것을 **8진수 8.0.0.5** 로 해석한다 — 허용 대역 밖으로 나간다.
 * 반환: 정규형이면 숫자, 숫자·점만으로 된 비정규형(선행 0·짧은 표기·빈 옥텟)이면 `false`(거부해야 함),
 * IP 모양이 아니면(호스트명) `null`.
 */
export function strictIpv4Num(s) {
  const h = String(s ?? '').trim();
  if (!/^[0-9.]+$/.test(h)) return null;
  const n = ipToNum(h);
  if (n == null || numToIp(n) !== h) return false;
  return n;
}

/**
 * 이름 풀이와 URL 이 읽는 글자(순수 · **판정에만** 쓴다 — 접속은 적은 글자 그대로). 둘은 전각 숫자 · 마침표(‘。’)를 ASCII 로 바꾸고 보이지 않는 글자(너비 없는 공백)를 걷은 **뒤에** 8진수로 읽는다(재현: '10。0。0。012' 가 10.0.0.10 으로 갔다).
 *   '.x' 를 붙였다 떼는 까닭: 숫자로 끝나는 주소는 이 변환이 벌써 8진수로 풀어 적은 숫자가 남지 않는다. NFKC 로 바꾸면 보이지 않는 글자를 놓친다(유니코드 전 구간을 실제 이름 풀이와 견줬다).
 */
export const hostAsRead = (h) => { if (!/[^ -~]/.test(h)) return h; const u = new URL('ws://x'); u.hostname = `${h.slice(0, 255)}.x`; return u.hostname.slice(0, -2); };

/**
 * 0 을 채운 칸 때문에 **적은 사람의 뜻(10진)과 다른 서버로 접속하는** IPv4 표기인가(순수 · v3.141). 접속할 때의 이름 풀이(glibc inet_aton)와 URL 은 앞자리 0 을 8진수로 읽는다 —
 *   '10.0.0.012' 는 10.0.0.10 으로 간다(재현: 공통 비밀번호가 다른 서버로 갔다). '08' · '09' 는 8진수가 아니라 IP 로 읽지 못한다. 어느 쪽으로 읽어도 같은 주소('192.168.001.005') · 이름 · IPv6 은 false.
 */
export function octalHost(s) {
  const h = hostAsRead(String(s ?? '').trim());
  return /^[0-9.]+$/.test(h) && h.split('.').some((p) => p.length > 1 && p[0] === '0' && parseInt(p, 8) !== Number(p));   // '08' 은 8진수로 0 까지만 읽힌다 — 언제나 다르다
}
/** 저장된 주소가 octalHost 라 접속하지 않은 까닭 — SSH · Redfish · WinRM 의 입구가 접속하기 전에 던지는 글(인증 실패 · 연결 실패로 읽히는 낱말을 넣지 않는다). */
export const OCTAL_HOST_TEXT = '주소의 앞자리 0 때문에 다른 서버로 접속할 수 있어 접속하지 않았습니다 — 0 을 채우지 않은 네 칸(예: 10.1.2.3)으로 고쳐 저장하세요';
/** 새로 저장하는 주소를 거절하는 글(판정은 pwrotate/seats.js ambiguousHost). */
export const AMBIGUOUS_HOST_TEXT = 'IP 표기가 모호합니다(앞자리 0 을 채운 칸 · 빠진 칸) — 다른 서버로 접속할 수 있어 저장하지 않습니다. 0 을 채우지 않은 네 칸(예: 10.1.2.3)으로 적으세요';

/** CIDR·단일 IPv4 목록 항목(관리자 입력 — 느슨히 읽는다)과 정규형 대상 숫자의 일치. 항목이 IP 가 아니면 null. */
export function cidrMatch(n, entry) {
  // v3.10.3: n 이 IPv4 수(0~2^32-1 정수)가 아니면 판정하지 않는다. 예전에는 null · NaN 이 비트 연산에서 0(= 0.0.0.0)이 되어
  //   '0.0.0.0/0' · '0.0.0.0/8' 과 **일치**했다 — 못 읽은 주소가 허용 목록을 통과하는 쪽으로 틀린다(호출부 5곳은 지금 n 을 먼저 거른다).
  if (!(Number.isInteger(n) && n >= 0 && n <= 0xffffffff)) return null;
  const [base, bits] = String(entry ?? '').trim().split('/');
  const bn = ipToNum(base);
  if (bn == null) return null;
  const k = bits == null ? 32 : (/^\d+$/.test(bits) ? Number(bits) : NaN);
  if (!(k >= 0 && k <= 32)) return null;
  const mask = k === 0 ? 0 : (0xffffffff << (32 - k)) >>> 0;
  return ((n & mask) >>> 0) === ((bn & mask) >>> 0);
}

/**
 * 정규형 IPv4 문자열(v2.595 — v2.594 에 ipam/overrides.js·annotations.js 두 곳에 있던 것을 코어로 올렸다).
 * 파서는 선행 0('010.39.0.1')을 10진으로 받지만(v2.586 호환) 원장·소유 맵은 **문자열**로 대조한다 — 저장과 판정이
 * 같은 키를 쓰려면 둘 다 이 함수를 거쳐야 한다(v2.595 R2595-01: 저장만 정규화하고 범위 판정은 원문으로 해서
 * 범위 계정이 선행 0 표기로 범위 밖 IP 에 쓸 수 있었다). IPv4 가 아니면 null.
 */
export function canonIp(s) {
  const n = ipToNum(String(s ?? '').trim());
  return n == null ? null : numToIp(n);
}
