/**
 * mock/demo/cvpL3.js — ⑭ 경로 추적 데모(합성) L3 자료(v3.62 · mock 전용). 주소 · 경로 · MAC 은 전부 가상이다.
 *
 * 데모 CVP 의 스위치 레코드에 dev.l3 = { ips, routes, arp } 를 붙인다(실제 수집과 같은 모양 — 폴러가 그대로 저장한다):
 *  - leaf: 그 법인 VM 주소가 든 /24 마다 SVI(Vlan · anycast 가상 게이트웨이 — 모든 leaf 가 같은 주소) · Loopback1(VTEP) ·
 *          그 /24 들의 connected 경로 · 기본 경로 0.0.0.0/0 → border 의 Loopback1(Vxlan1 — EVPN 처럼)
 *  - border: Loopback1 · 방화벽 쪽 Ethernet48(/30) · 기본 경로 → 방화벽(CVP 밖 — 경로 추적이 여기서 끊긴다) · ARP(방화벽 MAC)
 *  - spine: Loopback0 만(언더레이 — 경로 표는 비운다)
 *  - 일곱 번째 leaf 는 경로 표를 못 읽은 것으로 둔다(routes: null — 화면의 '경로 표를 못 읽음' 끊김을 데모에서도 보이게).
 */
const nets24 = (vms, max = 30) => {
  const s = new Set();
  for (const v of vms) {
    const ip = typeof v?.ipAddress === 'string' ? v.ipAddress : '';
    const m = /^(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(ip);
    if (m) s.add(`${m[1]}.${m[2]}.${m[3]}`);
    if (s.size >= max) break;
  }
  return [...s];
};
const route = (prefix, type, vias = []) => {
  const [b, l] = prefix.split('/'); const len = Number(l);
  const n = b.split('.').reduce((a, x) => a * 256 + Number(x), 0) >>> 0;
  return { vrf: 'default', prefix, len, net: len === 0 ? 0 : ((n & ((0xffffffff << (32 - len)) >>> 0)) >>> 0), type, fec: null, vias };
};

/** devices = demoCvpCollect 의 장비 레코드(같은 CVP) · vms = 그 법인 VM. */
export function attachDemoL3(srv, devices, vms, now) {
  const idx = Number(String(srv?.id || '').replace(/\D+/g, '')) || 1;
  const ok = devices.filter((d) => d.telemetry === 'ok');
  const leaves = ok.filter((d) => /-leaf-/.test(String(d.hostname || '')));
  const border = ok.find((d) => /-border-/.test(String(d.hostname || '')));
  const spines = ok.filter((d) => /-spine-/.test(String(d.hostname || '')));
  const nets = nets24(vms);
  const lo = (i) => `10.255.${idx}.${i}`;
  const borderLo = border ? lo(200) : null;
  leaves.forEach((d, i) => {
    const ips = [{ intf: 'Loopback1', ip: lo(i + 1), len: 32, vrf: 'default', virtual: false }];
    nets.forEach((n, k) => ips.push({ intf: `Vlan${100 + k}`, ip: `${n}.1`, len: 24, vrf: 'default', virtual: true }));
    const routes = nets.map((n, k) => route(`${n}.0/24`, 'connected', [{ ip: null, intf: `Vlan${100 + k}` }]));
    if (borderLo) routes.push(route('0.0.0.0/0', 'bgp', [{ ip: borderLo, intf: 'Vxlan1' }]));
    d.l3 = { ips, routes: i % 7 === 6 ? null : routes, arp: [] };
    d.l3At = now;
  });
  if (border) {
    const fw = `10.${idx}.250.2`;
    border.l3 = {
      ips: [{ intf: 'Loopback1', ip: borderLo, len: 32, vrf: 'default', virtual: false }, { intf: 'Ethernet48', ip: `10.${idx}.250.1`, len: 30, vrf: 'default', virtual: false }],
      routes: [route('0.0.0.0/0', 'static', [{ ip: fw, intf: 'Ethernet48' }]), route(`10.${idx}.250.0/30`, 'connected', [{ ip: null, intf: 'Ethernet48' }]),
        ...nets.map((n) => route(`${n}.0/24`, 'bgp', leaves[0] ? [{ ip: lo(1), intf: 'Vxlan1' }] : []))],
      arp: [{ ip: fw, mac: `00005e00${String(idx).padStart(2, '0')}01`, intf: 'Ethernet48', vrf: 'default' }],
    };
    border.l3At = now;
  }
  spines.forEach((d, i) => { d.l3 = { ips: [{ intf: 'Loopback0', ip: lo(100 + i), len: 32, vrf: 'default', virtual: false }], routes: [], arp: [] }; d.l3At = now; });
}
