import { describe, it, expect } from 'vitest';
import { kindLabel, vmStateLabel, hvState, hvTotals, hvMatches, hvRouteId, hvIdOfRoute, mbText, pctText, uptimeText, vmMemPct, testSummary, agoShort } from './hypervText.js';

const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000; // 실제 시각을 정시 경계로

describe('hypervText', () => {
  it('상세 주소: hv: 접두로 vCenter id 와 겹치지 않는다', () => {
    expect(hvIdOfRoute(hvRouteId('hv-abc'))).toBe('hv-abc');
    expect(hvIdOfRoute('vc-seoul')).toBe(null);
    expect(hvIdOfRoute('hv:')).toBe(null);
    expect(hvIdOfRoute(null)).toBe(null);
  });

  it('상태: 못 읽은 등록은 수량을 그리지 않고(showMetrics=false), 낡은 값은 지금 값이 아니다(live=false)', () => {
    expect(hvState({ state: 'ok' })).toMatchObject({ tone: 'green', showMetrics: true, live: true, text: '' });
    expect(hvState({ state: 'partial', summary: { hostsFailed: 1 } })).toMatchObject({ tone: 'amber', live: true });
    const stale = hvState({ state: 'stale', collectedAt: NOW - 2 * 3_600_000, error: 'timeout' }, NOW);
    expect(stale).toMatchObject({ showMetrics: true, live: false, error: 'timeout' });
    expect(stale.text).toContain('2시간 전');
    expect(hvState({ state: 'error', error: 'x' })).toMatchObject({ tone: 'red', showMetrics: false, live: false });
    expect(hvState({ state: 'pending', agent: 'edge-pl' }).text).toContain('edge-pl');
    expect(hvState({ state: '모르는 값' }).state).toBe('pending');
    expect(hvState(null).state).toBe('pending');
    // 문구에 백틱 금지(BoldText 는 ** 만 해석한다)
    for (const st of ['ok', 'partial', 'stale', 'error', 'pending', 'disabled']) {
      for (const extra of [{}, { authStopped: {} }, { edgeSilent: true }, { agent: 'e' }]) expect(hvState({ state: st, ...extra }).text.includes('`')).toBe(false);
    }
  });

  it('합계: 지금 읽은 등록만 더하고, 뺀 곳을 말한다(못 읽은 값은 0 이 아니다)', () => {
    const t = hvTotals([
      { state: 'ok', summary: { hostsOk: 4, vms: 40, vmsOn: 30 } },
      { state: 'partial', summary: { hostsOk: 2, vms: 10, vmsOn: 9 } },
      { state: 'stale', summary: { hostsOk: 3, vms: 99, vmsOn: 99 } },
      { state: 'error', summary: { hostsOk: null, vms: null } },
    ]);
    expect(t).toMatchObject({ regs: 4, counted: 2, hosts: 6, vms: 50, vmsOn: 39, excluded: 2, partial: 1 });
    expect(t.note).toContain('2곳 제외');
    expect(hvTotals([{ state: 'ok', summary: { hostsOk: 1, vms: 1, vmsOn: 1 } }]).note).toBe('');
    expect(hvTotals(null)).toMatchObject({ regs: 0, hosts: 0 });
  });

  it('검색: 이름 · 클러스터 · 법인 이름 · hyper-v 로 찾는다', () => {
    const it0 = { id: 'hv-1', name: 'HV-Seoul', cluster: 'CL-KR', vcenterId: 'vc-kr' };
    expect(hvMatches(it0, [])).toBe(true);
    expect(hvMatches(it0, ['seoul', 'cl-kr'])).toBe(true);
    expect(hvMatches(it0, ['서울'], '서울 법인')).toBe(true);
    expect(hvMatches(it0, ['hyper-v'])).toBe(true);
    expect(hvMatches(it0, ['busan'])).toBe(false);
  });

  it('값이 없으면 단위를 붙이지 않는다', () => {
    expect(mbText(null)).toBe('—'); expect(mbText('')).toBe('—'); expect(mbText(8192)).toBe('8 GB'); expect(mbText(2 * 1024 * 1024)).toBe('2 TB');
    expect(pctText(null)).toBe('—'); expect(pctText(0)).toBe('0%');
    expect(uptimeText(null)).toBe('—'); expect(uptimeText(0)).toBe('—'); expect(uptimeText(90_000)).toBe('1일');
    expect(agoShort(null, NOW)).toBe(''); expect(agoShort(0, NOW)).toBe('');
  });

  it('VM 메모리 사용률: 켜져 있고 수요 · 할당을 둘 다 읽었을 때만, 100 을 넘지 않게', () => {
    expect(vmMemPct({ powered: true, memDemandMB: 2048, memAssignedMB: 4096 })).toBe(50);
    expect(vmMemPct({ powered: true, memDemandMB: 8192, memAssignedMB: 4096 })).toBe(100);
    expect(vmMemPct({ powered: false, memDemandMB: 2048, memAssignedMB: 4096 })).toBe(null);
    expect(vmMemPct({ powered: true, memDemandMB: null, memAssignedMB: 4096 })).toBe(null);
    expect(vmMemPct({ powered: true, memDemandMB: 10, memAssignedMB: 0 })).toBe(null);
  });

  it('접속 시험 요약', () => {
    expect(testSummary({ ok: true, hosts: [{ ok: true }, { ok: true }], summary: { vms: 12 } })).toContain('모두 읽었습니다');
    expect(testSummary({ ok: true, partial: true, hosts: [{ ok: true }, { ok: false }], summary: { vms: 5 } })).toContain('2대 중 1대만');
    expect(testSummary({ ok: false, hosts: [{ ok: false }] })).toContain('모두 읽지 못했습니다');
    expect(testSummary({ ok: false, reason: '시한 초과', hosts: [] })).toBe('시한 초과');
    expect(testSummary(null)).toBe('');
  });

  it('객체의 내장 키가 상태 · 종류로 읽히지 않는다 · 1 GB 미만은 MB 로', () => {
    expect(hvState({ state: 'constructor' }).state).toBe('pending');
    expect(kindLabel('constructor')).toBe('독립 호스트');
    expect(vmStateLabel('toString')).toBe('toString');
    expect(vmStateLabel(undefined)).toBe('—');
    expect(mbText(50)).toBe('50 MB');
    expect(mbText(2048)).toBe('2 GB');
    expect(mbText(null)).toBe('—');
  });
});
