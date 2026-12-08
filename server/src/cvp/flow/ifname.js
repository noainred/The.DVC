/**
 * cvp/flow/ifname.js — sFlow · IPFIX 의 인터페이스 번호(ifIndex) → Arista 포트 이름(순수, v3.62).
 *
 * ⚠ 흐름 자료는 포트 이름이 아니라 SNMP ifIndex 를 싣는다. Arista EOS 의 번호 매김은 **관례로 추정**했다(실장비 'show snmp mib ifmib ifindex' 로 확인하지 못했다):
 *   Ethernet N → N · Ethernet N/M → N×1000+M · Management N → 999000+N · Port-Channel N → 1000000+N · Vlan N → 2000000+N.
 *   그래서 **그 장비의 실제 포트 목록에 있는 이름일 때만** 이름을 붙이고(basis 'arista-guess'), 아니면 'ifIndex N' 으로 그대로 보인다 — 틀린 포트를 지어내지 않는다.
 */

/** 관례 추정 이름(목록 대조 전). 모르는 범위면 null. */
export function aristaIfGuess(ifIndex) {
  const n = Number(ifIndex);
  if (!Number.isInteger(n) || n <= 0) return null;
  if (n < 1000) return `Ethernet${n}`;
  if (n >= 1000 && n < 999_000) { const a = Math.floor(n / 1000); const b = n % 1000; return b > 0 ? `Ethernet${a}/${b}` : null; }
  if (n > 999_000 && n < 1_000_000) return `Management${n - 999_000}`;
  if (n > 1_000_000 && n < 2_000_000) return `Port-Channel${n - 1_000_000}`;
  if (n > 2_000_000 && n <= 2_004_094) return `Vlan${n - 2_000_000}`;
  return null;
}

/**
 * 장비 포트 목록과 대조한 이름. ports = Set(포트 이름 — 정규형 비교는 대소문자 무시) | null(목록 모름).
 * @returns {{ name:string, basis:'arista-guess'|'ifindex' }}
 */
export function ifNameOf(ifIndex, ports = null) {
  const g = aristaIfGuess(ifIndex);
  if (g && ports && ports.size) {
    const lc = g.toLowerCase();
    for (const p of ports) if (String(p).toLowerCase() === lc) return { name: p, basis: 'arista-guess' };
  }
  return { name: `ifIndex ${Number(ifIndex)}`, basis: 'ifindex' };
}
