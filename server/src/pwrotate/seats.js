/**
 * pwrotate/seats.js — 주소의 표기를 걷어 **접속처**(records.js 가 서버를 견주는 칸)를 만드는 곳(순수 · DB 도 등록부도 읽지 않는다).
 *  대상 목록(targets.js) · 앞 판의 자료 채우기(oldRecs.js) · 실행기가 같은 글자를 만들어야 한다 — 한쪽만 다르게 걷으면 같은 서버가 다른 서버로 읽힌다.
 */
import { strictIpv4Num } from '../util/ipv4.js';

const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
/**
 * 주소 정규화(같은 서버 판정용) — 소문자 · 이름 끝의 점 하나 · IPv6 대괄호를 걷는다. 이름과 IP 가 같은 서버인지는 풀지 않는다(DNS 조회 없음 — 모르면 다른 서버로 둔다).
 *  IPv4 칸의 앞자리 0 은 걷지 않는다(v3.123 반증 E-2 — '010.0.0.5' 를 접속하는 쪽은 8진수로 읽어 8.0.0.5 로 간다. 같은 서버라고 읽으면 안 된다): 그런 주소는 대상이 되지 않는다(`ambiguousHost`).
 */
export function normHost(v) {
  let h = s(v, 255).toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}
/**
 * 접속하는 프로그램이 **다른 서버로 읽을 수 있는 IP 표기**인가(순수). 숫자(16진 0x 포함)와 점뿐인 글자를 시스템의 이름 풀이는 IP 로 읽는다 — '010.0.0.5' 는 8.0.0.5(재현: 후보 비밀번호가 다른 서버로 갔다) ·
 *  '10.1' 은 10.0.0.1 · '1234' 는 0.0.4.210. 그런 글자는 0 을 채우지 않은 네 칸(0~255)일 때만 주소로 쓴다(판정은 `util/ipv4.js strictIpv4Num` — 거기에 없는 16진만 여기서 더 본다). 글자가 섞인 이름 · IPv6 는 해당 없다.
 */
export function ambiguousHost(v) {
  const h = s(v, 255).toLowerCase();
  return strictIpv4Num(h) === false || (h.includes('0x') && h.split('.').every((p) => /^(\d*|0x[0-9a-f]*)$/.test(p)));
}
/**
 * iDRAC 등록값(`https://10.0.0.5` · `10.0.0.5:8443` · `http://…`) → { addr, port, plain }(순수 · 길이를 먼저 자른다). 못 읽으면 null.
 * 같은 장비 판정은 **주소 + 포트**로 한다(v3.116 점검 C8: 스킴 · 기본 포트가 붙은 등록값을 글자 그대로 견줘 `https://h` 와 `https://h:443` 이 별도 대상이었다).
 * plain = http:// 로 등록됨(C2 — 이 통로로는 보내지 않는다) · bad = IP 표기가 모호함(그때만 칸이 있다 · addr 은 적은 글자 그대로 — URL 해석은 '010.0.0.5' 를 8.0.0.5 로 바꾼다).
 */
export function idracAddr(host) {
  const h = s(host, 2048);
  if (!h) return null;
  const url = /^https?:\/\//i.test(h) ? h : `https://${h}`; const plain = /^http:/i.test(url);
  const typed = url.slice(url.indexOf('//') + 2).split(/[/?#\\]/)[0].split('@').pop().replace(/:\d*$/, '').trim().slice(0, 200).toLowerCase();   // 사람이 적은 주소 글자
  const bad = ambiguousHost(typed);
  try {
    const u = new URL(url);
    return { addr: bad ? typed : normHost(u.hostname), port: Number(u.port) || (plain ? 80 : 443), plain, ...(bad ? { bad } : {}) };
  } catch { return bad ? { addr: typed, port: plain ? 80 : 443, plain, bad } : null; }
}

/* 접속처 — host = 견주는 주소 · spot = 번호가 다른 같은 서버를 찾는 자리(통로 · 주소 · 포트). 물리 Windows 의 포트는 설정값이라 자리에 넣지 않는다. */
export const hostSeat = (o) => { const host = normHost(o.host); return { host, spot: host ? `p\n${host}\n${o.family === 'windows' ? 0 : Number(o.port) || 22}` : '' }; };
export const idracSeat = (host) => { const a = idracAddr(host); return a ? { host: normHost(a.addr), spot: `i\n${normHost(a.addr)}\n${a.port}` } : { host: '', spot: '' }; };
/** 등록부의 줄(물리 서버 · iDRAC)이 가리키는 서버. @param {string} key 등록 번호나 기록 번호(머리말만 본다) @param {{host:string, port?:number, family?:string}} o */
export const seatOfReg = (key, o) => (key.startsWith('idrac:') ? idracSeat(o.host) : hostSeat(o));
/** vCenter 의 주소(정규화) — 포트까지다: 중계 장비 하나가 여러 vCenter 를 포트로 나눠 잇는 곳이 있다. 고유 번호를 모르면 주소만 보므로, 포트만 다른 둘을 같다고 하면 한쪽의 비밀번호가 다른 쪽 VM 으로 간다. */
export const vcAddrOf = (host) => { const a = idracAddr(host); return a ? `${a.addr}:${a.port}` : ''; };
