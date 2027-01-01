/**
 * pwrotate/seats.js — 주소의 표기를 걷어 **접속처**(records.js 가 서버를 견주는 칸)를 만드는 곳(순수 · DB 도 등록부도 읽지 않는다).
 *  대상 목록(targets.js) · 앞 판의 자료 채우기(oldRecs.js) · 실행기가 같은 글자를 만들어야 한다 — 한쪽만 다르게 걷으면 같은 서버가 다른 서버로 읽힌다.
 */
import { strictIpv4Num, hostAsRead } from '../util/ipv4.js';
import { unitTag } from '../bmusage/commonTag.js';

const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
/**
 * 주소 정규화(같은 서버 판정용) — 소문자 · 이름 끝의 점 하나 · IPv6 대괄호를 걷는다. 이름과 IP 가 같은 서버인지는 풀지 않는다(DNS 조회 없음 — 모르면 다른 서버로 둔다).
 *  IPv4 칸의 앞자리 0 은 걷지 않는다(v3.141 반증 E-2 — '010.0.0.5' 를 접속하는 쪽은 8진수로 읽어 8.0.0.5 로 간다. 같은 서버라고 읽으면 안 된다): 그런 주소는 대상이 되지 않는다(`ambiguousHost`).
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
  const h = hostAsRead(s(v, 255).toLowerCase());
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

/* 접속처 — host = 견주는 주소 · spot = 번호가 다른 같은 서버를 찾는 자리(통로 · 주소 · 포트). 물리 Windows 의 포트는 설정값이라 자리에 넣지 않는다.
 *  iDRAC 은 `vmUuid`(VM 의 고유 번호와 같은 칸)에 그 장비의 **서비스 태그**를 싣는다: 노후 서버를 바꾸며 iDRAC 주소를 물려받으면 주소로는 가를 수 없어, 새 장비가 앞 장비의 ‘검증됨’ 을 이어받고 같은 작전에서 건너뛰었다(5차 재현). 모르면 그 칸을 두지 않는다 — 가리지 않는다. */
export const hostSeat = (o) => { const host = normHost(o.host); return { host, spot: host ? `p\n${host}\n${o.family === 'windows' ? 0 : Number(o.port) || 22}` : '' }; };
export const idracSeat = (host, tag = '') => { const a = idracAddr(host); const unit = unitTag(tag); return a ? { host: normHost(a.addr), spot: `i\n${normHost(a.addr)}\n${a.port}`, ...(unit ? { vmUuid: unit } : {}) } : { host: '', spot: '' }; };
/** 등록부의 줄(물리 서버 · iDRAC)이 가리키는 서버. @param {string} key 등록 번호나 기록 번호(머리말만 본다) @param {{host:string, port?:number, family?:string, tag?:string}} o tag = 그 장비가 스스로 말한 서비스 태그(iDRAC — idrac/registry.js provenTag) */
export const seatOfReg = (key, o) => (key.startsWith('idrac:') ? idracSeat(o.host, o.tag) : hostSeat(o));
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/; const HOST_RE = /^[A-Za-z0-9._-]{1,255}$/;
/** ESXi 호스트의 관리 IP(순수) — 첫 관리 랜카드의 주소, 없으면 이름이 곧 IP 일 때만 이름. 모르면 ''(이름으로 대신하지 않는다). */
export const esxiIp = (ip, name) => [ip, name].map((v) => s(v, 255)).find((v, i) => (i ? IPV4 : HOST_RE).test(v)) || '';
/**
 * 회차에 적힌 주소(then) 대신 쓸 그 호스트의 **지금** 주소(순수 · 바꿀 것이 없으면 ''). 관리 IP 를 알 때만 바꾼다 — 이름은 회차에도 이름으로 적었을 때만 지금 이름으로.
 *   vCenter 와 끊긴 호스트는 랜카드를 답하지 않을 수 있다: 그때 이름으로 바꾸던 판은 맞는 IP 를 버리고 이름으로 가서 확인하지 못했고, 그 이름이 다른 장비로 풀리면 새 비밀번호를 그 장비에 넣고 '거부됨' 으로 적었다(6차 재현).
 */
export const esxiNow = (then, ip, name) => { const at = esxiIp(ip, name); const n = s(name, 255); return at || (HOST_RE.test(then) && !IPV4.test(then) && HOST_RE.test(n) ? n : ''); };
/** vCenter 의 주소(정규화) — 포트까지다: 중계 장비 하나가 여러 vCenter 를 포트로 나눠 잇는 곳이 있다. 고유 번호를 모르면 주소만 보므로, 포트만 다른 둘을 같다고 하면 한쪽의 비밀번호가 다른 쪽 VM 으로 간다. */
export const vcAddrOf = (host) => { const a = idracAddr(host); return a ? `${a.addr}:${a.port}` : ''; };
