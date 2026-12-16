/**
 * 설정 › 수집 작업자 — 문구 · 판정(순수) 회귀. 화면 규약: 못 읽은 값은 ‘—’(0 이 아니다 · 단위 없음) · 늦은 값은 ‘오래됨’(정상으로 칠하지 않는다) ·
 * 주기 · 상한 숫자는 응답의 것 · 문구에 백틱 없음.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import {
  intText, pctText, memText, durText, agoText, workerState, phaseText, targetStatus, headBadge, headDesc, summaryCards, notices, countChoices, restartText, writeLock, enableConfirm, DISABLE_CONFIRM,
} from './collectWorkerText.js';

const NOW = 1_800_000_000_000;
const base = (over = {}) => ({
  enabled: true, configured: { enabled: true, count: 0, pins: 1 }, reason: null, cores: 16, autoCount: 4, countMax: 16, minCores: 4, intervalMs: 30_000, probationMs: 180_000, heapMb: 1024, cannot: null,
  workers: [{ name: 'vc-1', state: 'ready', inflight: 1, cpuPct: 58.2, rss: 742 * 1048576, vcenters: 8, vms: 2061, restarts: 0 }, { name: 'vc-2', state: 'ready', inflight: 0, cpuPct: 54, rss: 731 * 1048576, vcenters: 7, vms: 2048, restarts: 1, lastExit: { at: NOW - 3_600_000, signal: 'SIGKILL' } }],
  targets: [], plan: null,
  summary: { targets: 30, eligible: 29, site: 1, assigned: 29, handed: 29, probation: 0, kept: 0, fallback: 0, vms: 8019, vmsPartial: false, hosts: 742, oldestOkAt: NOW - 41_000, neverOk: 0, late: 0, workerCpuPct: 212, workerRss: 2.9 * 1073741824, workersReady: 2, workersHalted: 0, workersDown: 0 },
  portal: { cpu: { mainPct: 6, eluPct: 5 }, rss: 1.4 * 1073741824, memTotal: 64 * 1073741824, memAvailable: 40 * 1073741824 },
  ...over,
});

describe('값 표기 — 못 읽은 값은 ‘—’ 이고 단위를 붙이지 않는다', () => {
  it('수 · 퍼센트 · 메모리 · 소요 · 경과', () => {
    for (const f of [intText, pctText, memText, durText]) for (const v of [null, undefined, '', 'x', NaN]) expect(f(v)).toBe('—');
    expect([intText(8214), intText(0), pctText(58.24), pctText(0)]).toEqual(['8,214', '0', '58.2%', '0%']);
    expect([memText(742 * 1048576), memText(2.9 * 1073741824), memText(0)]).toEqual(['742 MB', '2.9 GB', '0 MB']);
    expect([durText(9400), durText(820), durText(12_000)]).toEqual(['9.4초', '820ms', '12초']);
    expect([agoText(NOW - 12_000, NOW), agoText(null, NOW), agoText(0, NOW)]).toEqual(['12초 전', '—', '—']);
  });
});

describe('머리 배지 — 가장 무거운 상태 하나', () => {
  it('켜짐 · 꺼짐 · 켤 수 없음 · 켜 두었지만 돌지 않음', () => {
    expect(headBadge(base())).toEqual({ label: '켜짐 · 작업자 2개 정상', color: 'green' });
    expect(headBadge(base({ enabled: false, configured: { enabled: false } }))).toEqual({ label: '꺼짐', color: 'gray' });
    expect(headBadge(base({ enabled: false, configured: { enabled: false }, cannot: { code: 'cores', reason: 'x' } })).label).toBe('켤 수 없음');
    expect(headBadge(base({ enabled: false, configured: { enabled: true }, reason: '코어 부족' }))).toEqual({ label: '켜 두었지만 돌지 않음', color: 'amber' });
    expect(headBadge(null).label).toBe('읽는 중');
  });
  it('멈춤 > 다시 띄우는 중 > 넘기는 중 > 포탈에 둠 — 정상으로 칠하지 않는다', () => {
    const s = base().summary;
    expect(headBadge(base({ summary: { ...s, workersHalted: 1, workersDown: 1, probation: 3 } }))).toEqual({ label: '작업자 1개 멈춤 · 포탈이 되가져옴', color: 'red' });
    expect(headBadge(base({ summary: { ...s, workersDown: 1, probation: 3 } })).label).toBe('작업자 1개 다시 띄우는 중');
    expect(headBadge(base({ summary: { ...s, probation: 7, handed: 22 } }))).toEqual({ label: '넘기는 중 22 / 29', color: 'amber' });
    expect(headBadge(base({ summary: { ...s, kept: 2 } }))).toEqual({ label: '켜짐 · 2곳은 포탈에 둠', color: 'amber' });
  });
  it('설명 한 줄', () => {
    expect(headDesc(base())).toContain('별도 프로세스가 맡습니다');
    expect(headDesc(base({ enabled: false }))).toContain('포탈 프로세스 하나가');
  });
});

describe('요약 카드', () => {
  it('켜짐 — 다섯 개 · 메인 스레드 값이 있으면 그것으로', () => {
    const c = summaryCards(base(), NOW);
    expect(c.map((x) => x.k)).toEqual(['portal', 'workers', 'targets', 'oldest', 'mem']);
    expect(c[0]).toMatchObject({ value: '6%' }); expect(c[0].sub).toContain('메인 스레드');
    expect(c[1]).toMatchObject({ value: '212%' }); expect(c[1].sub).toBe('16코어 중 약 2.12코어 · 한 코어 = 100%');
    expect(c[2].value).toBe('vCenter 29 · VM 8,019'); expect(c[2].sub).toBe('호스트 742 · 작업자가 맡은 것 29 / 29 · 법인 엣지가 수집 1곳은 그대로');
    expect(c[3]).toMatchObject({ value: '41초 전', sub: '수집 주기 30초 · 늦은 vCenter 0' });
    expect(c[4].value).toBe('2.9 GB'); expect(c[4].sub).toBe('서버 64.0 GB 중 · 포탈 1.4 GB');
  });
  it('못 읽은 값 — ‘—’ · 부분 합은 ‘이상’ · 한 번도 못 받은 것은 따로', () => {
    const s = base().summary;
    const c = summaryCards(base({ portal: { cpu: null }, summary: { ...s, vms: 120, vmsPartial: true, hosts: null, workerCpuPct: null, workerRss: null, oldestOkAt: null, neverOk: 3, late: null } }), NOW);
    expect(c[0].value).toBe('—'); expect(c[0].sub).toContain('측정 전');
    expect(c[1].value).toBe('—'); expect(c[1].sub).toBe('작업자가 아직 값을 보내지 않았습니다');
    expect(c[2].value).toBe('vCenter 29 · VM 120 이상');
    expect(c[3]).toMatchObject({ value: '—', sub: '수집 주기 30초 · 아직 못 받은 3' });
    expect(c[4].value).toBe('—');
    const eluOnly = summaryCards(base({ portal: { cpu: { mainPct: null, eluPct: 81 } } }), NOW)[0];
    expect(eluOnly.value).toBe('81%'); expect(eluOnly.sub).toContain('이벤트 루프 이용률');
  });
  it('꺼짐 — 세 개(작업자 카드 대신 이 서버)', () => {
    const c = summaryCards(base({ enabled: false, workers: [] }), NOW);
    expect(c.map((x) => x.k)).toEqual(['portal', 'server', 'targets']);
    expect(c[1]).toMatchObject({ value: '16코어' }); expect(c[2].label).toBe('이 포탈이 직접 수집');
    expect(summaryCards(null)).toEqual([]);
  });
});

describe('안내 — 정상이 아닐 때 무엇을 말하는가', () => {
  it('멈춤 · 다시 띄우는 중 · 넘기는 중 · 포탈에 둠 · 상한', () => {
    const s = base().summary;
    const v = base({
      workers: [{ name: 'vc-1', state: 'halted', haltReason: '10분 안에 5번 끝났습니다', vcenters: 7 }, { name: 'vc-2', state: 'backoff', vcenters: 8, lastExit: { at: NOW - 20_000, signal: 'SIGKILL' } }, { name: 'vc-3', state: 'ready', talkDropped: 12 }],
      summary: { ...s, probation: 7, handed: 22, kept: 1 },
    });
    const ns = notices(v, NOW);
    expect(ns.map((n) => [n.tone, n.worker || ''])).toEqual([['red', 'vc-1'], ['amber', 'vc-2'], ['amber', 'vc-3'], ['amber', ''], ['amber', '']]);
    expect(ns[0].text).toContain('계속 죽어 멈췄습니다 — 10분 안에 5번 끝났습니다'); expect(ns[0].text).toContain('7곳은 이 포탈이 직접 수집');
    expect(ns[1].text).toContain('20초 전에 끝났습니다(종료 신호 SIGKILL)'); expect(ns[1].text).toContain('마지막 값(오래됨)');
    expect(ns[3].text).toContain('(22 / 29)'); expect(ns[3].text).toContain('3분 안에 성공하지 못하면 포탈에 둡니다');
    expect(ns[4].text).toContain('‘다시 배정’');
    expect(notices(base(), NOW)).toEqual([]);
  });
  it('꺼짐 — 켤 수 없는 사유 · 켜 두었지만 돌지 않는 사유 · 등록부를 못 읽음', () => {
    expect(notices(base({ enabled: false, configured: { enabled: false }, cannot: { reason: '코어가 2개입니다' } }), NOW)).toEqual([{ tone: 'gray', text: '코어가 2개입니다' }]);
    expect(notices(base({ enabled: false, configured: { enabled: true }, reason: '수집할 vCenter 가 없습니다' }), NOW)[0].text).toBe('켜 두었지만 작업자가 돌지 않습니다 — 수집할 vCenter 가 없습니다');
    expect(notices(base({ registryUnread: true }), NOW)[0].text).toContain('등록된 vCenter 가 없다는 뜻이 아닙니다');
    expect(notices(null)).toEqual([]);
  });
});

describe('표의 칸', () => {
  it('작업자 상태', () => {
    expect(workerState({ state: 'ready', inflight: 2 })).toEqual({ label: '수집 중', color: 'green' });
    expect(workerState({ state: 'ready', inflight: 0 }).label).toBe('대기');
    expect(workerState({ state: 'backoff' })).toEqual({ label: '다시 띄우는 중', color: 'amber' });
    expect(workerState({ state: 'halted' }).color).toBe('red');
    expect(workerState({}).label).toBe('—');
  });
  it('담당 칸', () => {
    expect([{ phase: 'worker', worker: 'vc-1' }, { phase: 'probation', worker: 'vc-2' }, { phase: 'kept', worker: 'vc-1' }, { phase: 'fallback', worker: 'vc-3' }, { phase: 'site' }, { phase: 'portal' }, { phase: 'maintenance' }, { phase: 'disabled' }].map(phaseText))
      .toEqual(['vc-1', 'vc-2 · 넘기는 중', '이 포탈(넘기지 않음)', '이 포탈(vc-3 멈춤)', '법인 엣지(위임)', '이 포탈', '점검 중', '사용 안 함']);
  });
  it('상태 칸 — 늦으면 오래됨 · 인증 멈춤이 먼저 · 넘기는 중의 마지막 오류', () => {
    const o = { now: NOW, intervalMs: 30_000 };
    expect(targetStatus({ phase: 'worker', status: 'connected', lastOkAt: NOW - 12_000 }, o)).toEqual({ label: '정상', color: 'green', note: '' });
    expect(targetStatus({ phase: 'worker', status: 'connected', lastOkAt: NOW - 120_000 }, o).label).toBe('오래됨');
    expect(targetStatus({ phase: 'worker', status: 'unreachable', stale: true, lastError: 'ECONNRESET' }, o)).toEqual({ label: '오래됨', color: 'amber', note: 'ECONNRESET' });
    expect(targetStatus({ phase: 'worker', status: 'connected', lastOkAt: NOW - 40_000, lastErrorAt: NOW - 5_000, lastError: '시한 초과' }, o)).toEqual({ label: '수집 실패', color: 'amber', note: '시한 초과' });
    expect(targetStatus({ phase: 'worker', status: 'connected', authStopped: true }, o).label).toBe('인증 실패로 멈춤');
    const p = targetStatus({ phase: 'probation', firstTryAt: NOW - 14_000, lastError: 'SOAP 500' }, o);
    expect(p.label).toBe('넘기는 중'); expect(p.note).toBe('작업자의 첫 수집을 기다리는 중(14초째) — 마지막 오류: SOAP 500');
    expect(targetStatus({ phase: 'kept', keptReason: '사유' }, o)).toEqual({ label: '포탈에 둠', color: 'amber', note: '사유' });
    expect(targetStatus({ phase: 'site' }, o).label).toBe('엣지가 수집');
    expect(targetStatus({ phase: 'portal', status: 'pending' }, o).label).toBe('첫 수집 전');
    expect(targetStatus({ phase: 'portal', status: null }, o).label).toBe('첫 수집 전');
    expect(targetStatus(null).label).toBe('—');
  });
  it('작업자 수 선택지 — 상한은 응답의 값과 대상 수 · 0 은 자동', () => {
    expect(countChoices(base()).map((c) => c.label).slice(0, 3)).toEqual(['자동(4)', '1개', '2개']);
    expect(countChoices(base()).length).toBe(17);
    expect(countChoices(base({ summary: { eligible: 3 } })).map((c) => c.value)).toEqual([0, 1, 2, 3]);
    expect(countChoices(base({ autoCount: 0 }))[0].label).toBe('자동(—)');
    expect(countChoices(null).map((c) => c.value)).toEqual([0, 1]);
  });
  it('다시 띄운 횟수 · 잠금 · 확인 문구', () => {
    expect(restartText({ restarts: 0 })).toBe('0'); expect(restartText({})).toBe('—');
    expect(restartText({ restarts: 2, lastExit: { at: NOW - 3_600_000 } }, NOW)).toBe('2 · 1시간 전');
    expect(writeLock({ settingsOwnerTier: true })).toBe('');
    expect(writeLock({ name: 'Anonymous' })).toBe('');
    expect(writeLock({ role: 'admin' })).toBe('설정 소유자만 켜고 끌 수 있습니다.');
    expect(writeLock({ settingsOwnerTier: true }, { unreadLocked: true })).toContain('읽지 못해');
    expect(enableConfirm(base())).toContain('작업자 프로세스 4개');
    expect(enableConfirm(base({ configured: { count: 3 } }))).toContain('3개');
    expect(DISABLE_CONFIRM).toContain('끝난 것을 확인한 뒤');
  });
});

describe('소스 규약', () => {
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const text = strip(fs.readFileSync(new URL('./collectWorkerText.js', import.meta.url), 'utf8'));
  const jsx = strip(fs.readFileSync(new URL('./CollectWorkers.jsx', import.meta.url), 'utf8'));
  it('상대 시각은 공용 코어 · 화면은 공용 표 · 공용 선택 상자', () => {
    expect(text).toMatch(/from '\.\/tools\/relTime\.js'/);
    expect(jsx).toMatch(/<STable /); expect(jsx).not.toMatch(/<table[\s>]/); expect(jsx).not.toMatch(/<select[\s>]/);
    expect(jsx).not.toMatch(/textTransform:\s*'uppercase'/);
  });
  it('15초 다시 읽기는 켜져 있을 때만 · 늦게 온 이전 응답은 버린다 · 쓰기는 잠금 사유를 본다', () => {
    expect(jsx).toMatch(/if \(!live\) return undefined;/);
    expect(jsx).toMatch(/if \(my !== seq\.current\) return;/);
    expect(jsx).toMatch(/const locked = lock !== '' \|\| busy !== '';/);
    expect((jsx.match(/disabled=\{locked/g) || []).length).toBeGreaterThanOrEqual(6);
  });
});
