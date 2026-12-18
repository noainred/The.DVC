/**
 * inventory/nicMacMask.js — 호스트 · VM 의 NIC MAC 비관리자 가림(v3.65 · 사용자 2026-12-02 "그 세 곳도 MAC 가려줘" — 범위 'CVP 세 곳 + 호스트 · VM 상세 NIC 표').
 *
 * 판정은 이 파일 하나다(라우트마다 복제하지 말 것): 관리자 판본(auth/addressMask.js isAdminReq — isAdminDetailUser)이 아니면 MAC 칸을 null 로.
 *  - 호스트: `nics[].mac`(물리 NIC — vcenter/soapClient.js parsePnics)
 *  - VM: `dev.nics[].mac`(vNIC — VM 장치 정보) · `dns.nics[].mac`(게스트 NIC 의 DNS — v2.695 vmDns)
 *  - iDRAC 정보(호스트 상세 전력 패널): `network[].mac`(iDRAC 포트) · `nics[].ports[].mac`(NIC 포트 — redfish.js)
 * 값이 없던 칸(빈 글자 · null)은 그대로 둔다 — '가림' 과 '못 읽음' 을 섞지 않는다(가린 NIC 에는 macHidden:true — 화면이 '가림' 으로 밝힌다).
 * 원본(스냅샷 · 캐시)은 바꾸지 않는다 — MAC 이 있는 객체만 얕게 복사한다(5,850 VM 목록에서 MAC 없는 객체는 그대로 넘어간다).
 * 남은 곳(이번 범위 밖 — docs/rules/vcenter.md 'NIC MAC 가림'): IP관리 · IP 스캔 · VM DNS 도구 · 내보내기(엑셀 · CSV) · 서버 분석(iDRAC) 화면.
 */

const hasMac = (n) => !!n && typeof n === 'object' && n.mac != null && n.mac !== '';

/** NIC 배열 — MAC 이 있는 항목만 { mac:null, macHidden:true } 로 바꾼 새 배열(바꿀 것이 없으면 같은 배열). 화면은 macHidden 으로 '가림' 과 '못 읽음(—)' 을 가른다. */
export function maskNicList(arr) {
  if (!Array.isArray(arr) || !arr.some(hasMac)) return arr;
  return arr.map((n) => (hasMac(n) ? { ...n, mac: null, macHidden: true } : n));
}

/** 호스트 객체 하나. */
export function maskHostNicMacs(h) {
  if (!h || typeof h !== 'object') return h;
  const nics = maskNicList(h.nics);
  return nics === h.nics ? h : { ...h, nics };
}

/** VM 객체 하나 — vNIC(dev.nics) · 게스트 DNS NIC(dns.nics). */
export function maskVmNicMacs(v) {
  if (!v || typeof v !== 'object') return v;
  let out = v;
  const dn = maskNicList(v.dev?.nics);
  if (dn !== v.dev?.nics) out = { ...out, dev: { ...v.dev, nics: dn } };
  const gn = maskNicList(v.dns?.nics);
  if (gn !== v.dns?.nics) out = { ...out, dns: { ...v.dns, nics: gn } };
  return out;
}

/** iDRAC 정보(network · nics[].ports) — 호스트 상세 전력 패널(/idrac/host-power). */
export function maskIdracInfoMacs(info) {
  if (!info || typeof info !== 'object') return info;
  let out = info;
  const net = maskNicList(info.network);
  if (net !== info.network) out = { ...out, network: net };
  if (Array.isArray(info.nics) && info.nics.some((c) => Array.isArray(c?.ports) && c.ports.some(hasMac))) {
    out = { ...out, nics: info.nics.map((c) => (c && Array.isArray(c.ports) ? { ...c, ports: maskNicList(c.ports) } : c)) };
  }
  return out;
}
