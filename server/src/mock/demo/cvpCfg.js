/**
 * mock/demo/cvpCfg.js — CVP 설정 백업 데모(합성) 설정 글(v3.60 · mock 전용). 장비 이름 · 주소 · 비밀 · 변경은 전부 가상이다.
 *
 * 데모 CVP(mock-) 의 스위치 명세(demoSwitchSpecs)로 결정적인 실행 설정 글을 만든다. 날(dayOffset — 0 = 오늘, -3 = 사흘 전)에 따라
 *   몇 가지 변경이 들어간다(같은 변경이 여러 대에 · 한 대만의 변경 · 비밀 값 변경 · 규칙 밖 줄). 실제 가림 · 지문 · 비교 경로를 그대로 탄다
 *   (시드는 원문을 만들어 maskConfig 에 넣는다 — 저장되는 것은 가린 판뿐이다).
 */
const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');

/** 변경 표(날 · 대상 · 내용). 대상은 (CVP 번호, 역할 · 번호) — 결정적. */
function changesFor(sw, cvpIdx, day) {
  const leafNo = sw.role === 'leaf' ? sw.i : 0;
  return {
    adminSecretV2: day >= -21 && cvpIdx === 1,                                       // -21: CVP 1 전 장비 관리 계정 비밀 바뀜(값 없이 '바뀜')
    eth40On: day >= -14 && cvpIdx === 1 && leafNo === 5,                            // -14: 한 대만 — 포트 켜고 트렁크
    maxRoutes24k: day >= -5 && cvpIdx === 1 && (leafNo === 6 || leafNo === 7),      // -5: 두 대 — BGP 경로 상한
    snmpV2: day >= -3 && cvpIdx === 1 && sw.role === 'spine' && sw.i === 1,          // -3: 스파인 1 — SNMP 커뮤니티 값
    aclLine: day >= -1 && sw.role === 'border',                                      // -1: 경계 장비 — ACL 줄 하나
    ntpNew: day >= 0 && cvpIdx === 2,                                                // 오늘: CVP 2 전 장비 — NTP 서버 교체
    mtu1500: day >= 0 && cvpIdx === 1 && (leafNo === 8 || leafNo === 9),             // 오늘: 두 대 — 업링크 MTU
  };
}

/**
 * 스위치 한 대 · 한 날의 원문 설정(합성).
 * @param {{i:number, role:string, hostname:string, model:string, eosVersion:string, h:number}} sw
 * @param {number} cvpIdx  데모 CVP 번호(1부터)
 * @param {number} day     0 = 오늘, 음수 = 지난날
 */
export function demoConfigText(sw, cvpIdx, day) {
  const c = changesFor(sw, cvpIdx, day);
  const L = [];
  L.push('! Command: show running-config', `! device: ${sw.hostname} (${sw.model}, EOS-${sw.eosVersion})`, '!', `! boot system flash:/EOS-${sw.eosVersion}.swi`, '!');
  L.push('daemon TerminAttr', `   exec /usr/bin/TerminAttr -cvaddr=10.9.0.40:9910 -cvauth=key,demo${sw.h % 997} -cvvrf=MGMT -taillogs`, '   no shutdown', '!');
  L.push('transceiver qsfp default-mode 4x10G', '!', `hostname ${sw.hostname}`, 'ip name-server vrf MGMT 10.9.0.53', '!');
  L.push(c.ntpNew ? 'ntp server vrf MGMT 10.9.0.5 prefer' : 'ntp server vrf MGMT 10.1.1.9 prefer', c.ntpNew ? 'ntp server vrf MGMT 10.9.0.6' : 'ntp server vrf MGMT 10.1.1.10', '!');
  L.push(`snmp-server community ${c.snmpV2 ? 'DEMO-RO-2' : 'DEMO-RO'} ro`, 'snmp-server host 10.9.0.20 version 2c DEMO-RO', '!');
  L.push('spanning-tree mode mstp', '!', 'aaa authorization exec default local', '!');
  L.push(`username admin privilege 15 role network-admin secret sha512 $6$demo$${c.adminSecretV2 ? 'b2' : 'a1'}${sw.h % 9973}`, '!');
  L.push('vlan 120', '   name svc-120', '!', 'vlan 210', '   name svc-210', '!');
  const ports = sw.role === 'leaf' ? 10 : 6;
  for (let p = 1; p <= ports; p += 1) {
    L.push(`interface Ethernet${p}`, `   description ${sw.role === 'leaf' ? `esx-${sw.hostname.split('-')[0]}-${pad(sw.i)}${pad(p)} vmnic${p % 4}` : `link-${p}`}`, '   switchport mode trunk', '!');
  }
  if (sw.role === 'leaf') {
    L.push('interface Ethernet40');
    if (c.eth40On) L.push('   description esx-demo-24 vmnic0', '   switchport trunk allowed vlan 120,210', '   switchport mode trunk');
    else L.push('   shutdown');
    L.push('!', 'interface Ethernet49/1', '   description uplink spine-01', `   mtu ${c.mtu1500 ? 1500 : 9214}`, '   no switchport', '!');
  }
  L.push('interface Management1', '   vrf MGMT', `   ip address 10.20.${sw.h % 200}.${(sw.h >>> 8) % 250 + 2}/24`, '!');
  L.push('ip access-list MGMT-IN', '   10 permit tcp 10.9.0.0/16 any eq ssh', '   20 permit tcp 10.9.0.0/16 any eq https');
  if (c.aclLine) L.push('   35 permit tcp 10.20.0.0/16 any eq ssh');
  L.push('   100 deny ip any any log', '!', 'ip routing', 'ip routing vrf MGMT', '!');
  if (sw.role !== 'oob') {
    L.push(`router bgp ${65100 + (sw.h % 50)}`, '   router-id 10.255.0.' + (sw.i + 10), '   maximum-paths 4 ecmp 4');
    L.push('   neighbor SPINES peer group', `   neighbor SPINES password 7 DEMOBGP${sw.h % 89}`, `   neighbor SPINES maximum-routes ${c.maxRoutes24k ? 24000 : 12000}`, '!');
  }
  L.push('management api http-commands', '   no shutdown', '   vrf MGMT', '      no shutdown', '!', 'end');
  return L.join('\n');
}

/** 시드에 쓰는 날(이 날들에만 판을 만든다 — 같은 날의 같은 글은 저장소가 '같음' 으로 접는다). */
export const DEMO_CFG_DAYS = Object.freeze([-30, -21, -14, -5, -3, -1, 0]);
/** 그 날의 받는 시각(02:0x — 장비마다 조금씩 흩어진다). */
export function demoCfgAt(now, day, sw) {
  const d = new Date(now);
  d.setHours(2, 0, 0, 0);
  return d.getTime() + day * DAY + ((sw.h % 9) * 60_000);
}
