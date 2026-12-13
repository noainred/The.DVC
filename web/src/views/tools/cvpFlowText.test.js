import { describe, it, expect } from 'vitest';
import {
  bytesText, rateText, shareText, protoText, svcText, endText, endSub, rangeNote, flowTiles, sockText, exporterBadges, flowSettingsToForm, flowSettingsPayload,
  emptyRowsText, flowFormIssues, widensForm, savedText, minutesText,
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
    // v3.87: 이름이 곧 주소인 끝(IP 로 등록한 ESXi 등)은 서버가 이름 칸을 가려 보낸다 — 종류는 남고 밑줄 주소는 없다
    expect(endText({ ip: null, name: '(주소 가림)', kind: 'host' })).toBe('(주소 가림) (호스트)');
    expect(endSub({ ip: null, name: '(주소 가림)', kind: 'host' })).toBe('');
    expect(endText(null)).toBe('—');
  });

  it('타일 — 없으면 색 없이 "없음" · 구간이 하나도 없으면 값은 — · 가정 비율 보정 · 버림을 따로', () => {
    const t = flowTiles({ from: 0, to: 3600_000, total: { bytes: 1000, outsideTop: 100, unscaled: 0, unscaledSamples: 0, dup: 0, throttled: 0, bad: 0, dropped: 0, overflow: 0, partialBuckets: 0, buckets: 12, coverSec: 3600 } });
    expect(t[0][0]).toBe('합계(추정)');
    expect(t.find((x) => x[0] === '비율 모르는 표본')[1]).toBe('0개');
    expect(t.find((x) => x[0] === '버린 데이터그램')[2]).toBe('없음');
    const t2 = flowTiles({ from: 0, to: 1, total: { bytes: 1000, throttled: 5, bad: 2, dropped: 4, assumed: 500, unscaledSamples: 3, unscaled: 77 } });
    expect(t2.find((x) => x[0] === '버린 데이터그램')[1]).toBe('7');
    expect(t2.find((x) => x[0] === '버린 데이터그램')[2]).toMatch(/실제보다 작음/);
    expect(t2.find((x) => x[0] === '버린 표본 · 레코드')[1]).toBe('4');
    expect(t2[0][2]).toMatch(/설정 비율\(가정\)/);
    expect(t2.find((x) => x[0] === '비율 모르는 표본')[2]).toMatch(/비교할 수 없음/);
    // 기록이 하나도 없으면 0 · '없음' 을 지어내지 않는다(점검 정직 H3)
    const t3 = flowTiles({ total: { bytes: null, buckets: 0 } });
    for (const x of t3) { expect(x[1]).toBe('—'); expect(x[2]).not.toBe('없음'); }
  });

  it('범위 안내 — 구간이 둘 이상이면 하한(근사) · 보관 경계 · 첫 기록(숫자 경계를 박지 않음)', () => {
    expect(rangeNote({ approx: true })).toMatch(/하한\(근사\)/);
    expect(rangeNote({ approx: true })).not.toMatch(/30일/);
    expect(rangeNote({ approx: true, daily: true })).toMatch(/하루 묶음/);
    expect(rangeNote({ approx: true, daily: true, dayOffsetMin: 540 })).toMatch(/UTC\+9 자정 기준/);
    expect(rangeNote({ from: 0, keepFrom: 5_000_000 })).toMatch(/보관 기간/);
    expect(rangeNote({ from: 0, keepFrom: 0, firstTs: 9_000_000 })).toMatch(/첫 기록/);
    expect(rangeNote({})).toBe('');
  });

  it('빈 순위 문구 — 원인을 가른다(기록 없음 · 표본 0 · 비율 모름만 · 인터페이스)', () => {
    expect(emptyRowsText({ total: { bytes: null } })).toMatch(/받은 흐름 요약이 없습니다/);
    expect(emptyRowsText({ total: { bytes: 0, samples: 0 } })).toMatch(/스위치가 아직 보내지 않았거나/);
    expect(emptyRowsText({ total: { bytes: 0, samples: 0, unscaledSamples: 5 } })).toMatch(/비율을 모르는 표본만/);
    expect(emptyRowsText({ dim: 'iface', total: { bytes: 10, samples: 3 } })).toMatch(/ifIndex/);
  });

  it('설정 폼 검사 · 넓히는 저장 · 바뀐 값 문구', () => {
    const L = { sflowPort: { min: 0, max: 65535 }, ipfixPort: { min: 0, max: 65535 }, maxPps: { min: 100, max: 20000 } };
    expect(flowFormIssues({ ipfixDefaultRate: '16,384' }, L)[0]).toMatch(/숫자만/);
    expect(flowFormIssues({ sflowPort: '514' }, L, 1024)[0]).toMatch(/1024 이상/);
    expect(flowFormIssues({ sflowPort: '7000', ipfixPort: '7000' }, L, 1024)[0]).toMatch(/같은 포트/);
    expect(flowFormIssues({ maxPps: '50' }, L)[0]).toMatch(/100~20000/);
    expect(flowFormIssues({ sflowPort: '0', ipfixPort: '0', maxPps: '' }, L, 1024)).toEqual([]);
    expect(flowFormIssues({ bind: '10.0.0.1x' }, L)[0]).toMatch(/받을 주소/);
    expect(flowFormIssues({ bind: '::' }, L)).toEqual([]);
    const s = { enabled: true, sflowPort: 6343, ipfixPort: 4739, bind: '0.0.0.0' };
    expect(widensForm({ ...s, enabled: false }, { enabled: true })).toBe(true);
    expect(widensForm(s, { enabled: true, sflowPort: '6343', ipfixPort: '0', bind: '0.0.0.0' })).toBe(false);
    expect(widensForm(s, { enabled: true, sflowPort: '7000', bind: '0.0.0.0' })).toBe(true);
    expect(widensForm(s, { enabled: false })).toBe(false);
    expect(widensForm(s, { enabled: true, sflowPort: '6343', bind: '10.0.0.999' })).toBe(false, '틀린 주소는 넓히는 저장이 아니다(서버와 같게)');
    expect(widensForm(s, { enabled: true, sflowPort: '6343', bind: '10.0.0.9' })).toBe(true);
    expect(savedText({ adjusted: [{ field: 'ipfixPort', asked: 6343, saved: 0 }] }, 'central')).toMatch(/IPFIX 포트 6343 → 0\(끔\)/);
    expect(minutesText(15 * 60_000)).toBe('15분');
  });

  it('소켓 · 보낸 장비 상태', () => {
    expect(sockText({ state: 'listening', port: 6343 }).label).toBe('받는 중 · 6343');
    expect(sockText({ state: 'error', port: 6343, err: 'EADDRINUSE' }).err).toBe('EADDRINUSE');
    expect(sockText(null).label).toBe('꺼짐');
    expect(exporterBadges({}).map((x) => x[0])).toEqual(['정상']);
    const b = exporterBadges({ stale: true, unscaled: true, seqLost: 3 }, 15 * 60_000).map((x) => x[0]);
    expect(b).toContain('15분 넘게 소식 없음');
    expect(b).toContain('표본 비율 모름');
    const b2 = exporterBadges({ unscaled: true, rateFromSetting: true, dropped: 4 }).map((x) => x[0]);
    expect(b2).toContain('설정 비율(가정)로 보정');
    expect(b2).not.toContain('표본 비율 모름');
    expect(b2).toContain('버린 레코드 4');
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
    expect(pathStatusText('partial').label).toBe('일부만 확인');
    expect(GAP_LABEL['net-unknown']).toMatch(/대역/);
    expect(GAP_LABEL['end-ambiguous']).toMatch(/후보/);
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
