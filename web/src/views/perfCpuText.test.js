import { describe, it, expect } from 'vitest';
import { pctText, cpuBadge, threadLine, threadHint, reasonText, runningText, autoRuleText, profileHeadline, governorLine, collectorHeadline, assignDiff, pushText, edgeNotice } from './perfCpuText.js';

describe('perfCpuText — CPU 탭 문구(설계 docs/design/cpu-stability R1)', () => {
  it('못 읽은 값은 — (0% 가 아니다)', () => {
    expect(pctText(null)).toBe('—');
    expect(pctText('')).toBe('—');
    expect(pctText(0)).toBe('0%');
  });
  it('배지 — 메인 스레드 우선, 없으면 프로세스 합', () => {
    expect(cpuBadge(null).label).toBe('측정 전');
    expect(cpuBadge({ mainPct: 92, cpuPct: 140 }).label).toBe('메인 스레드 포화');
    expect(cpuBadge({ mainPct: null, cpuPct: 90 })).toEqual({ label: '높음', color: 'red' });
    expect(cpuBadge({ mainPct: 70 }).color).toBe('amber');
    expect(cpuBadge({ mainPct: 5, cpuPct: 300 }).color).toBe('green');   // 메인이 여유면 여유
  });
  it('스레드 한 줄 · 읽는 법', () => {
    expect(threadLine({ cpuPct: 10 })).toMatch(/리눅스에서만/);
    expect(threadLine({ mainPct: 50, libuvPct: 3, otherPct: null })).toBe('메인 50% · libuv 3% · 그 밖(V8 · GC 보조 · 워커) —');
    expect(threadHint({ mainPct: 90, libuvPct: 3, otherPct: 5 })).toMatch(/메인 스레드가 가장 바쁩니다/);
    expect(threadHint({ mainPct: 10, libuvPct: 60, otherPct: 5 })).toMatch(/libuv/);
    expect(threadHint({ mainPct: 10, libuvPct: 6, otherPct: 50 })).toMatch(/GC/);
    expect(threadHint({ mainPct: 10, libuvPct: 6, otherPct: 5 })).toBe('');
    expect(threadHint({ mainPct: 90, libuvPct: null, otherPct: 5 })).toBe('');
  });
  it('채취 상태 · 자동 규칙 · 머리 줄', () => {
    expect(reasonText('auto')).toBe('자동');
    expect(runningText({ running: { reason: 'manual', seconds: 20, untilMs: 15_000 } }, 5_000)).toBe('직접 채취 중 — 약 10초 남음(20초)');
    expect(runningText({ running: { reason: 'auto', seconds: 20, untilMs: 1_000 } }, 5_000)).toMatch(/요약하는 중/);
    expect(runningText({})).toBe('');
    expect(autoRuleText({ enabled: false })).toMatch(/꺼짐/);
    expect(autoRuleText({ enabled: true, pct: 85, windows: 4, seconds: 20, cooldownMin: 30, perDay: 6, today: 1 }))
      .toBe('메인 스레드(없으면 이벤트 루프 이용률)가 85% 이상인 30초 창이 4개(약 2분) 이어지면 20초 자동 채취 · 간격 30분 이상 · 하루 6회까지 · 오늘 1회');
    expect(profileHeadline({ busyPct: 97, gcPct: 3, owners: [{ name: 'server/src/store.js', pct: 60 }] }))
      .toBe('메인 스레드 바쁨 97% · GC 3% · 가장 많이 쓴 기능 server/src/store.js 60%');
  });
  it('과부하 보호 한 줄', () => {
    expect(governorLine({ enabled: false })).toMatch(/꺼짐/);
    expect(governorLine({ enabled: true, started: true, state: 'overload', avgPct: 96.5, overloadPct: 90, overloadEpisodes: 2 }))
      .toBe('과부하 — 메인 스레드 이용률 최근 5초 평균 96.5% · 과부하 기준 90% · 기동 후 과부하 2회');
    expect(governorLine({ enabled: true, started: true, state: 'ok', avgPct: null, overloadPct: 90 })).toMatch(/^정상 — .* —/);
  });
  it('로컬 수집 프로세스 — 머리 줄 · 바뀐 것 · 받은 때', () => {
    expect(collectorHeadline({ configured: false, reason: '설치되지 않았습니다(x 없음)' })).toBe('설치되지 않았습니다(x 없음)');
    expect(collectorHeadline({ configured: true, port: 4100, agent: 'local-collector', probe: { ok: true, version: '2.915.0', vcenters: 2, vms: 1200 }, vcenters: [{ assigned: true }, { assigned: false }] }))
      .toBe('127.0.0.1:4100 · local-collector — 응답함(v2.915.0 · vCenter 2 · VM 1,200) · 넘긴 vCenter 1개');
    expect(collectorHeadline({ configured: true, port: 4100, probe: { ok: false, reason: '2초 안에 응답 없음' }, vcenters: [] })).toMatch(/응답 없음\(2초 안에 응답 없음\)/);
    expect(assignDiff([{ id: 'a', assigned: true }, { id: 'b', assigned: false }], new Set(['b']))).toEqual({ added: ['b'], removed: ['a'] });
    expect(pushText({ collectMode: 'direct' })).toBe('—');
    expect(pushText({ collectMode: 'site', pushAt: null })).toBe('아직 받지 못함');
    expect(pushText({ collectMode: 'site', pushAt: Date.now() - 5 * 60_000, pushAgent: 'edge-pl' }, 'local-collector')).toBe('5분 전 · 보낸 곳 edge-pl');
  });
  it('문구에 백틱이 없다(BoldText 규약)', () => {
    const all = [threadHint({ mainPct: 90, libuvPct: 1, otherPct: 1 }), threadHint({ mainPct: 1, libuvPct: 90, otherPct: 1 }),
      threadHint({ mainPct: 1, libuvPct: 1, otherPct: 90 }), autoRuleText({ enabled: true, pct: 85, windows: 4, seconds: 20, cooldownMin: 30, perDay: 6 })].join('');
    expect(all.includes('`')).toBe(false);
  });
});

// v3.91.1: 로컬 수집 프로세스는 중앙 서버 전용 — 법인 엣지에서는 넘기기를 잠그고 사유를 말한다.
describe('edgeNotice · 엣지에서의 머리말', () => {
  it('엣지가 아니면 안내가 없다', () => {
    expect(edgeNotice(null)).toBe('');
    expect(edgeNotice({ edge: false, vcenters: [{ assigned: true }] })).toBe('');
  });
  it('엣지면 서버가 준 사유를 그대로, 이미 넘긴 것이 있으면 되돌리라고 말한다', () => {
    expect(edgeNotice({ edge: true, edgeReason: '사유', vcenters: [] })).toBe('사유');
    const t = edgeNotice({ edge: true, edgeReason: '사유', vcenters: [{ assigned: true }, { assigned: true }, { assigned: false }] });
    expect(t).toMatch(/^사유 지금 넘긴 vCenter 2개는 중앙으로 올라가지 않고 있습니다/);
    expect(t).toMatch(/되돌리세요\.$/);
    expect(edgeNotice({ edge: true, vcenters: [] })).toMatch(/법인 엣지/);
  });
  it('엣지 + 설치 안 됨이면 설치 안내(머리말)를 내지 않는다 · 중앙은 예전 그대로', () => {
    expect(collectorHeadline({ edge: true, configured: false, reason: '설치되지 않았습니다 — local-collector.sh enable' })).toBe('');
    expect(collectorHeadline({ edge: false, configured: false, reason: '설치되지 않았습니다(x)' })).toBe('설치되지 않았습니다(x)');
  });
});
