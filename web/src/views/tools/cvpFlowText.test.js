import { describe, it, expect } from 'vitest';
import {
  bytesText, rateText, shareText, protoText, svcText, endText, endSub, rangeNote, flowTiles, sockText, exporterBadges, flowSettingsToForm, flowSettingsPayload,
  roleText, pathStatusText, stepText, viaText, GAP_LABEL, FLOW_RANGES, FLOW_DIMS, FLOW_NOTE, PATH_NOTE,
} from './cvpFlowText.js';
import { TAB_GROUPS, TAB_KEYS } from './cvpNetText.js';

describe('CVP 흐름 분석 · 경로 추적 문구(v3.62)', () => {
  it('탭 — 흐름 분석은 현황(트래픽 다음) · 경로 추적은 연결(위치 찾기 다음) · 기존 키는 그대로', () => {
    const now = TAB_GROUPS.find((g) => g.name === '현황').tabs.map((t) => t[0]);
    expect(now.indexOf('flow')).toBe(now.indexOf('traffic') + 1);
    expect(TAB_GROUPS.find((g) => g.name === '연결').tabs.map((t) => t[0])).toEqual(['topology', 'locate', 'path']);
    for (const k of ['overview', 'traffic', 'locate', 'topology', 'cfgbak', 'settings']) expect(TAB_KEYS).toContain(k);
    expect(new Set(TAB_KEYS).size).toBe(TAB_KEYS.length);
  });

  it('바이트 · 속도 · 몫 — 못 읽은 값은 0 이 아니라 —', () => {
    expect(bytesText(null)).toBe('—');
    expect(bytesText('')).toBe('—');
    expect(bytesText(0)).toBe('0 B');
    expect(bytesText(1536)).toBe('1.5 KB');
    expect(bytesText(5 * 1024 ** 4)).toBe('5.0 TB');
    expect(rateText(1e9 / 8, 1)).toBe('1.0 Gbps');
    expect(rateText(100, 0)).toBe('—');
    expect(shareText(null)).toBe('—');
    expect(shareText(0.25)).toBe('25%');
    expect(shareText(0.012)).toBe('1.2%');
  });

  it('응용 — 프로토콜 이름 · 잘 알려진 포트 · 모르는 것은 번호', () => {
    expect(protoText(6)).toBe('TCP');
    expect(protoText(99)).toBe('프로토콜 99');
    expect(svcText(6, 443)).toBe('TCP/443 · HTTPS');
    expect(svcText(17, 40000)).toBe('UDP/40000');
    expect(svcText(1, null)).toBe('ICMP');
    expect(svcText(6, 9102)).toMatch(/Bareos/);
  });

  it('끝점 — 이름(종류) · 이름 없으면 주소 · 가렸으면 가림 글자', () => {
    expect(endText({ ip: '10.1.1.1', name: 'web-01', kind: 'vm' })).toBe('web-01 (VM)');
    expect(endSub({ ip: '10.1.1.1', name: 'web-01' })).toBe('10.1.1.1');
    expect(endText({ ip: '(주소 가림)', name: null })).toBe('(주소 가림)');
    expect(endText(null)).toBe('—');
  });

  it('타일 — 비율 모름 · 중복 · 버림 · 부분이 없으면 색 없이 "없음"', () => {
    const t = flowTiles({ from: 0, to: 3600_000, total: { bytes: 1000, outsideTop: 100, unscaled: 0, dup: 0, throttled: 0, partialBuckets: 0, buckets: 12 } });
    expect(t[0][0]).toBe('합계(추정)');
    expect(t.find((x) => x[0] === '표본 비율 모름')[1]).toBe('0 B');
    expect(t.find((x) => x[0] === '버린 데이터그램')[2]).toBe('없음');
    const t2 = flowTiles({ from: 0, to: 1, total: { bytes: 1000, throttled: 5 } });
    expect(t2.find((x) => x[0] === '버린 데이터그램')[2]).toMatch(/실제보다 작음/);
  });

  it('범위 안내 — 근사 · 보관 밖 · 기록 시작 전', () => {
    expect(rangeNote({ approx: true })).toMatch(/근사/);
    expect(rangeNote({ from: 0, firstTs: 1000 })).toMatch(/기록 시작 전/);
    expect(rangeNote({})).toBe('');
  });

  it('소켓 · 보낸 장비 상태', () => {
    expect(sockText({ state: 'listening', port: 6343 }).label).toBe('받는 중 · 6343');
    expect(sockText({ state: 'error', port: 6343, err: 'EADDRINUSE' }).err).toBe('EADDRINUSE');
    expect(sockText(null).label).toBe('꺼짐');
    expect(exporterBadges({}).map((x) => x[0])).toEqual(['정상']);
    const b = exporterBadges({ stale: true, unscaled: true, seqLost: 3 }).map((x) => x[0]);
    expect(b).toContain('15분 넘게 소식 없음');
    expect(b).toContain('표본 비율 모름');
    expect(b.some((x) => x.startsWith('잃은 데이터그램'))).toBe(true);
  });

  it('설정 폼 — 빈 숫자 칸은 보내지 않는다(이전 값 유지) · 표본 비율을 비우면 null(보정 안 함)', () => {
    const f = flowSettingsToForm({ enabled: true, sflowPort: 6343, ipfixPort: 4739, ipfixDefaultRate: null });
    expect(f.ipfixDefaultRate).toBe('');
    const p = flowSettingsPayload({ ...f, maxPps: '', fineHours: '24' });
    expect(p).not.toHaveProperty('maxPps');
    expect(p.fineHours).toBe(24);
    expect(p.ipfixDefaultRate).toBe(null);
    expect(p.enabled).toBe(true);
    expect(flowSettingsPayload({ ...f, ipfixDefaultRate: '16384' }).ipfixDefaultRate).toBe(16384);
  });

  it('경로 — 역할 · 상태 · 판단 한 줄 · 끊긴 곳 이름', () => {
    expect(roleText('gateway').label).toBe('게이트웨이');
    expect(roleText('모름').label).toBe('지남');
    expect(pathStatusText('partial').label).toBe('일부만 이어짐');
    expect(stepText({ kind: 'route', hostname: 'leaf1', vrf: 'T', prefix: '10.3.0.0/24', type: 'bgp', vias: [{ ip: '10.255.0.2', intf: 'Vxlan1' }] })).toBe('leaf1 경로 표 · VRF T · 10.3.0.0/24(bgp) → 10.255.0.2 · Vxlan1');
    expect(stepText({ kind: 'gateway', hostname: 'leaf1', intf: 'Vlan10', vrf: 'T', net: '10.1.0.1/24', virtual: true })).toMatch(/anycast/);
    expect(viaText({ via: 'vxlan' })).toBe('VXLAN');
    expect(GAP_LABEL.outside).toBe('CVP 밖 다음 홉');
  });

  it('문구 규칙 — 백틱 없음 · 범위 · 차원 칩', () => {
    for (const t of [FLOW_NOTE, PATH_NOTE]) expect(t.includes('`')).toBe(false);
    expect(FLOW_RANGES.map((x) => x[0])).toEqual(['1h', '6h', '24h', '7d', '30d', '90d', '400d']);
    expect(FLOW_DIMS.map((x) => x[0])).toEqual(['conv', 'src', 'dst', 'app', 'iface']);
  });
});
