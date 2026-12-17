/**
 * 설정 › 수집 작업자 — 문구 · 판정(순수) 회귀. 화면 규약: 못 읽은 값은 ‘—’(0 이 아니다 · 단위 없음) · 늦은 값은 ‘오래됨’(정상으로 칠하지 않는다) ·
 * 주기 · 상한 숫자는 응답의 것 · 문구에 백틱 없음.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import {
  intText, pctText, memText, durText, agoText, workerState, phaseText, targetStatus, headBadge, headDesc, summaryCards, notices, countChoices, restartText, writeLock, enableConfirm, DISABLE_CONFIRM,
  limitNote, staleReadText, targetsDesc, OK_MSG_MS, whenText, readFailText, pollMs, POLL_MS, RECHECK_MS, problemCount, pinMoveText, pinValue, planDesc, MOVE_NOTE,
} from './collectWorkerText.js';

const NOW = 1_800_000_000_000;
const base = (over = {}) => ({
  enabled: true, configured: { enabled: true, count: 0, pins: 1 }, reason: null, cores: 16, autoCount: 4, countMax: 16, minCores: 4, intervalMs: 30_000, probationMs: 180_000, heapMb: 1024, cannot: null,
  workers: [{ name: 'vc-1', state: 'ready', inflight: 1, cpuPct: 58.2, rss: 742 * 1048576, vcenters: 8, vms: 2061, restarts: 0 }, { name: 'vc-2', state: 'ready', inflight: 0, cpuPct: 54, rss: 731 * 1048576, vcenters: 7, vms: 2048, restarts: 1, lastExit: { at: NOW - 3_600_000, signal: 'SIGKILL' } }],
  targets: [], plan: null,
  summary: { targets: 30, eligible: 29, site: 1, assigned: 29, handed: 29, probation: 0, kept: 0, fallback: 0, vms: 8019, vmsPartial: false, hosts: 742, oldestOkAt: NOW - 41_000, neverOk: 0, late: 0, workerCpuPct: 212, workerRss: 2.9 * 1073741824, workersReady: 2, workersHalted: 0, workersDown: 0, workersStarting: 0, workersStopped: 0 },
  portal: { cpu: { mainPct: 6, eluPct: 5 }, cpuWindowMs: 30_000, rss: 1.4 * 1073741824, memTotal: 64 * 1073741824, memAvailable: 40 * 1073741824 },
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
  it('넘기는 중과 포탈에 둔 것이 함께면 둘 다 말한다 · 처음 띄우는 중은 ‘다시’ 가 아니다 · 준비된 작업자가 없으면 ‘0개 정상’ 이 아니다 · 잠긴 판', () => {
    const s = base().summary;
    expect(headBadge(base({ summary: { ...s, probation: 7, handed: 20, kept: 2 } }))).toEqual({ label: '넘기는 중 20 / 29 · 2곳은 포탈에 둠', color: 'amber' });
    expect(headBadge(base({ summary: { ...s, workersReady: 1, workersStarting: 1 } }))).toEqual({ label: '작업자 1개 띄우는 중', color: 'amber' });
    expect(headBadge(base({ summary: { ...s, workersDown: 1, workersStarting: 2 } })).label).toBe('작업자 1개 다시 띄우는 중');
    expect(headBadge(base({ summary: { ...s, workersReady: 0 } }))).toEqual({ label: '켜짐 · 준비된 작업자 없음', color: 'amber' });
    expect(headBadge(base({ summary: { ...s, workersReady: null } })).color).toBe('amber');
    // 꺼진 작업자(stopped)는 어느 셈에도 들지 않는다 — 서버가 따로 센다(workersStopped)
    expect(headBadge(base({ summary: { ...s, workersStopped: 3 } })).label).toBe('켜짐 · 작업자 2개 정상');
    expect(headBadge(base({ enabled: false, configured: { enabled: true }, reason: '잠김', cannot: { code: 'locked', reason: 'x' } }))).toEqual({ label: '환경 변수로 꺼 둠', color: 'gray' });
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
    expect(c[3]).toMatchObject({ value: '41초 전', sub: '기본 수집 주기 30초 · 늦은 vCenter 0' });
    expect(c[2].parts).toEqual(['vCenter 29', 'VM 8,019']);
    expect(c[0].sub).toBe('메인 스레드 · 최근 30초 · 한 코어 = 100%');
    expect(c[4].value).toBe('2.9 GB'); expect(c[4].sub).toBe('서버 64.0 GB 중 · 포탈 1.4 GB');
  });
  it('못 읽은 값 — ‘—’ · 부분 합은 ‘이상’ · 한 번도 못 받은 것은 따로', () => {
    const s = base().summary;
    const c = summaryCards(base({ portal: { cpu: null }, summary: { ...s, vms: 120, vmsPartial: true, hosts: null, workerCpuPct: null, workerRss: null, oldestOkAt: null, neverOk: 3, late: null } }), NOW);
    expect(c[0].value).toBe('—'); expect(c[0].sub).toBe('포탈의 CPU 값을 아직 받지 못했습니다');
    expect(c[1].value).toBe('—'); expect(c[1].sub).toBe('작업자의 CPU 값을 아직 받지 못했습니다');
    expect(c[2].value).toBe('vCenter 29 · VM 120 이상'); expect(c[2].parts).toEqual(['vCenter 29', 'VM 120 이상']);
    expect(c[3]).toMatchObject({ value: '—', sub: '기본 수집 주기 30초 · 아직 못 받은 3' });
    expect(c[4].value).toBe('—');
    const eluOnly = summaryCards(base({ portal: { cpu: { mainPct: null, eluPct: 81 } } }), NOW)[0];
    expect(eluOnly.value).toBe('81%'); expect(eluOnly.sub).toContain('이벤트 루프 이용률');
  });
  it('주기 · 측정 창은 응답의 값 — 30초 · 3분이 아니어도 그 값을 말한다(화면에 박지 않는다)', () => {
    const s = base().summary;
    const c = summaryCards(base({ intervalMs: 300_000, portal: { cpu: { mainPct: 6 }, cpuWindowMs: 20_000 } }), NOW);
    expect(c[0].sub).toBe('메인 스레드 · 최근 20초 · 한 코어 = 100%');
    expect(c[3].sub).toBe('기본 수집 주기 5분 · 늦은 vCenter 0');
    expect(summaryCards(base({ intervalMs: 45_000 }), NOW)[3].sub).toContain('기본 수집 주기 45초');
    // 창을 모르면 그 말을 하지 않는다 · 주기를 모르면 주기를 말하지 않는다
    expect(summaryCards(base({ portal: { cpu: { mainPct: 6 } } }), NOW)[0].sub).toBe('메인 스레드 · 한 코어 = 100%');
    expect(summaryCards(base({ intervalMs: null }), NOW)[3].sub).toBe('늦은 vCenter 0');
    // 모든 vCenter 의 VM 수를 모르는 카드 — ‘—’ 이고 ‘이상’ 을 붙이지 않는다
    const none = summaryCards(base({ summary: { ...s, vms: null, vmsPartial: false, hosts: null } }), NOW)[2];
    expect(none.value).toBe('vCenter 29 · VM —'); expect(none.parts).toEqual(['vCenter 29', 'VM —']); expect(none.sub).not.toContain('호스트');
    // 코어 수를 모르면 ‘몇 코어 중’ 을 말하지 않는다
    expect(summaryCards(base({ cores: null }), NOW)[1].sub).toBe('한 코어 = 100%');
    const text = notices(base({ probationMs: 420_000, summary: { ...s, probation: 2, handed: 27 } }), NOW)[0].text;
    expect(text).toContain('7분 안에 성공하지 못하면 포탈에 둡니다'); expect(text).not.toContain('3분');
    expect(notices(base({ probationMs: null, summary: { ...s, probation: 2, handed: 27 } }), NOW)[0].text).not.toContain('분 안에');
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
    expect(ns[0].text).toContain('작업자 vc-1: 멈췄습니다 — 10분 안에 5번 끝났습니다');   // 멈춘 까닭은 서버가 말한다(계속 죽음 · 판이 다름 · 디스크의 코드가 바뀜) — ‘계속 죽어’ 를 앞에 박지 않는다 expect(ns[0].text).toContain('7곳은 이 포탈이 직접 수집');
    expect(ns[0].text).toContain('포탈 로그에 ‘[collect-worker] vc-1’ 으로 시작하는 줄이 남습니다');
    expect(ns[1].text).toContain('작업자 vc-2: 다시 띄우는 중입니다 — 20초 전에 끝났습니다(종료 신호 SIGKILL)'); expect(ns[1].text).toContain('마지막 값(오래됨)');
    expect(ns[2].text).toContain('판정 요청 · 기록 12건이 한도를 넘어 처리되지 않았습니다'); expect(ns[2].text).toContain('거절로 답해');
    for (const n of ns) expect(n.text).not.toMatch(/이\(가\)|을\(를\)|`/);
    expect(ns[3].text).toContain('(22 / 29)'); expect(ns[3].text).toContain('3분 안에 성공하지 못하면 포탈에 둡니다');
    expect(ns[4].text).toContain('‘다시 배정’');
    expect(notices(base(), NOW)).toEqual([]);
    // 프로세스 수준 쓰기 금지가 빠진 작업자가 있으면 말한다(조용히 넘어가지 않는다 — 안쪽 방어선은 동작한다는 것도 함께)
    const np = notices(base({ summary: { ...base().summary, workersNoPermission: 2 } }), NOW);
    expect(np).toHaveLength(1);
    expect(np[0]).toMatchObject({ tone: 'amber' });
    expect(np[0].text).toContain('작업자 2개에 프로세스 수준의 쓰기 금지가 걸리지 않았습니다');
    expect(np[0].text).toContain('쓰기 진입점의 거절은 동작합니다');
    expect(notices(base({ summary: { ...base().summary, workersNoPermission: 0 } }), NOW)).toEqual([]);
  });
  it('처음 띄우는 중은 ‘다시’ 가 아니다 · 다시 띄우는 중에는 횟수와 다음 시도를 말한다(받았을 때만)', () => {
    const first = notices(base({ workers: [{ name: 'vc-1', state: 'starting', restarts: 0, vcenters: 4 }] }), NOW);
    expect(first).toEqual([{ tone: 'gray', worker: 'vc-1', text: '작업자 vc-1: 띄우는 중입니다. 준비되면 담당 vCenter 4곳을 맡습니다.' }]);   // 처음 띄우는 동안은 포탈이 계속 수집한다 — ‘마지막 값으로 보입니다’ 라 하지 않는다
    expect(notices(base({ workers: [{ name: 'vc-1', state: 'starting' }] }), NOW)[0].text).toBe('작업자 vc-1: 띄우는 중입니다.');
    const again = notices(base({ workers: [{ name: 'vc-2', state: 'backoff', restarts: 3, vcenters: 8, nextStartAt: NOW + 7_400, lastExit: { at: NOW - 12_000, code: 1 } }] }), NOW)[0];
    expect(again.tone).toBe('amber');
    expect(again.text).toBe('작업자 vc-2: 다시 띄우는 중입니다 — 지금까지 다시 띄운 횟수 3 · 12초 전에 끝났습니다(종료 코드 1) · 다음 시도 7초 뒤. 그동안 담당 vCenter 8곳의 값은 마지막 값(오래됨)으로 보입니다.');
    // 다음 시도 시각을 받지 못했으면 그 말을 하지 않는다 · 다시 뜨는 중(starting ∧ 다시 띄운 적 있음)에는 ‘다음 시도’ 가 없다
    expect(notices(base({ workers: [{ name: 'vc-2', state: 'backoff', restarts: 1 }] }), NOW)[0].text).toBe('작업자 vc-2: 다시 띄우는 중입니다 — 지금까지 다시 띄운 횟수 1.');
    const re = notices(base({ workers: [{ name: 'vc-3', state: 'starting', restarts: 2, nextStartAt: NOW + 5000 }] }), NOW)[0];
    expect(re.tone).toBe('amber'); expect(re.text).not.toContain('다음 시도');
    expect(notices(base({ workers: [{ name: 'vc-4', state: 'stopped' }] }), NOW)).toEqual([]);
    expect(notices(base({ workers: [{ name: 'vc-1', state: 'halted', vcenters: 0 }] }), NOW)[0].text).toBe('작업자 vc-1: 계속 죽어 멈췄습니다. 포탈 로그에 ‘[collect-worker] vc-1’ 으로 시작하는 줄이 남습니다.');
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
    expect(workerState({ state: 'starting', restarts: 0 })).toEqual({ label: '띄우는 중', color: 'amber' });
    expect(workerState({ state: 'starting' }).label).toBe('띄우는 중');
    expect(workerState({ state: 'starting', restarts: 2 }).label).toBe('다시 띄우는 중');
    expect(workerState({ state: 'stopped' })).toEqual({ label: '꺼짐', color: 'gray' });
    expect(workerState({ state: 'halted' }).color).toBe('red');
    expect(workerState({}).label).toBe('—');
  });
  it('담당 칸', () => {
    expect([{ phase: 'worker', worker: 'vc-1' }, { phase: 'probation', worker: 'vc-2' }, { phase: 'kept', worker: 'vc-1' }, { phase: 'fallback', worker: 'vc-3' }, { phase: 'site' }, { phase: 'portal' }, { phase: 'maintenance' }, { phase: 'disabled' }].map(phaseText))
      .toEqual(['vc-1', 'vc-2 · 넘기는 중', '이 포탈(넘기지 않음)', '이 포탈(vc-3 멈춤)', '법인 엣지(위임)', '이 포탈', '점검 중', '사용 안 함']);
  });
  it('상태 칸 — 늦음은 서버의 판정(줄의 late) · 인증 멈춤이 먼저 · 넘기는 중의 마지막 오류', () => {
    const o = { now: NOW };
    expect(targetStatus({ phase: 'worker', status: 'connected', lastOkAt: NOW - 12_000, late: false }, o)).toEqual({ label: '수집 정상', color: 'green', note: '' });
    // 웹은 주기 × 몇 배를 다시 계산하지 않는다 — 오래 전에 받았어도 서버가 늦지 않다고 했으면(주기가 긴 vCenter) 늦음이 아니다
    expect(targetStatus({ phase: 'worker', status: 'connected', lastOkAt: NOW - 400_000, late: false, intervalMs: 300_000 }, o).label).toBe('수집 정상');
    expect(targetStatus({ phase: 'worker', status: 'connected', lastOkAt: NOW - 120_000, late: true, intervalMs: 30_000 }, o)).toEqual({ label: '오래됨', color: 'amber', note: '수집 주기(30초)보다 오래 새 값을 받지 못했습니다' });
    expect(targetStatus({ phase: 'worker', status: 'connected', late: true, intervalMs: 300_000 }, o).note).toBe('수집 주기(5분)보다 오래 새 값을 받지 못했습니다');
    expect(targetStatus({ phase: 'worker', status: 'connected', late: true, lastError: '시한 초과' }, o).note).toBe('시한 초과');
    expect(targetStatus({ phase: 'worker', status: 'connected', late: true }, o).note).toBe('');
    expect(targetStatus({ phase: 'worker', status: 'connected', lastOkAt: NOW - 120_000, late: null }, o).label).toBe('수집 정상');
    expect(targetStatus({ phase: 'worker', status: 'unreachable', stale: true, lastError: 'ECONNRESET' }, o)).toEqual({ label: '오래됨', color: 'amber', note: 'ECONNRESET' });
    expect(targetStatus({ phase: 'worker', status: 'unreachable', stale: true, error: '연결이 끊겼습니다', lastError: 'ECONNRESET' }, o).note).toBe('연결이 끊겼습니다');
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
  it('한 번도 연결하지 못한 vCenter 는 ‘오래됨’ 이 아니라 ‘연결 실패’ — 받은 오류와 확인 항목을 보인다', () => {
    const o = { now: NOW };
    expect(targetStatus({ phase: 'portal', status: 'unreachable', stale: false, error: 'connect ECONNREFUSED', hint: '주소 · 방화벽을 확인하세요' }, o))
      .toEqual({ label: '연결 실패', color: 'red', note: 'connect ECONNREFUSED — 주소 · 방화벽을 확인하세요' });
    expect(targetStatus({ phase: 'worker', status: 'unreachable', lastError: '작업자 오류' }, o)).toEqual({ label: '연결 실패', color: 'red', note: '작업자 오류' });
    expect(targetStatus({ phase: 'portal', status: 'unreachable' }, o).note).toBe('');
    // 이월한 값이 있으면(stale) 오래됨이 먼저다
    expect(targetStatus({ phase: 'portal', status: 'unreachable', stale: true, error: 'x' }, o).label).toBe('오래됨');
  });
  it('겹칠 때의 순서 — 인증 멈춤이 포탈에 둠 · 되가져옴 · 넘기는 중 · 연결 실패보다 먼저 · 꺼진 화면의 ‘정상’ 은 수집을 가리킨다', () => {
    const o = { now: NOW };
    for (const t of [{ phase: 'kept', keptReason: '사유' }, { phase: 'fallback' }, { phase: 'probation' }, { phase: 'worker', status: 'unreachable' }, { phase: 'worker', late: true }]) {
      expect(targetStatus({ ...t, authStopped: true }, o).label).toBe('인증 실패로 멈춤');
    }
    // 수집 대상이 아닌 줄은 인증 멈춤보다 먼저(그 줄은 이 포탈이 수집하지 않는다)
    expect(targetStatus({ phase: 'site', authStopped: true }, o).label).toBe('엣지가 수집');
    expect(targetStatus({ phase: 'portal', status: 'connected' }, o).label).toBe('수집 정상');
  });
  it('작업자 수 선택지 — 상한은 응답의 값과 대상 수 · 0 은 자동 · 상한을 모르면 지어내지 않는다', () => {
    expect(countChoices(base()).map((c) => c.label).slice(0, 3)).toEqual(['자동(4개)', '1개', '2개']);
    expect(countChoices(base()).length).toBe(17);
    expect(countChoices(base({ countMax: 6 })).length).toBe(7);
    expect(countChoices(base({ summary: { eligible: 3 } })).map((c) => c.value)).toEqual([0, 1, 2, 3]);
    expect(countChoices(base({ autoCount: 0 }))[0].label).toBe('자동');
    expect(countChoices(base({ autoCount: null }))[0].label).toBe('자동');
    expect(countChoices(base({ countMax: null })).map((c) => c.value)).toEqual([0]);
    expect(countChoices(null).map((c) => c.value)).toEqual([0]);
    // 저장된 값이 선택지 밖이면 그 값도 보인다
    expect(countChoices(base({ summary: { eligible: 3 }, configured: { count: 8 } })).map((c) => c.label)).toEqual(['자동(4개)', '1개', '2개', '3개', '8개(저장된 값)']);
  });
  it('다시 띄운 횟수 · 잠금 · 확인 문구', () => {
    expect(restartText({ restarts: 0 })).toBe('0'); expect(restartText({})).toBe('—');
    expect(restartText({ restarts: 2, lastExit: { at: NOW - 3_600_000 } }, NOW)).toBe('2 · 1시간 전');
    expect(writeLock({ settingsOwnerTier: true })).toBe('');
    expect(writeLock({ name: 'Anonymous' })).toBe('');
    expect(writeLock({ role: 'admin' })).toBe('설정 소유자 등급(전체 범위) 계정만 바꿀 수 있습니다 — 이 계정은 조회만 됩니다(켜고 끄기 · 작업자 수 · 고정 · 다시 배정 · 다시 시도).');
    // 운영자가 끈 것(요청한 끝남)은 ‘끝난 때’ 로 보이지 않는다 — 횟수만
    expect(restartText({ restarts: 2, lastExit: { at: NOW - 3_600_000, requested: true } }, NOW)).toBe('2');
    expect(writeLock({ settingsOwnerTier: true }, { unreadLocked: true })).toContain('읽지 못해');
    expect(enableConfirm(base())).toContain('작업자 프로세스 4개');
    expect(enableConfirm(base({ configured: { count: 3 } }))).toContain('3개');
    // 코어 수를 못 읽어 자동 개수를 모르면 수를 말하지 않는다(‘0개로’ · ‘—개로’ 가 아니다)
    for (const v of [base({ autoCount: null }), base({ autoCount: 0 }), base({ autoCount: undefined }), null]) {
      const t = enableConfirm(v);
      expect(t).toContain('수집을 작업자 프로세스로 넘길까요?'); expect(t).not.toMatch(/0개|—개|null|undefined/);
    }
    expect(DISABLE_CONFIRM).toContain('끝난 것을 확인한 뒤');
  });
  it('표 상한 안내 · 다시 읽기 실패 줄 · 표 설명 · 성공 안내를 지우는 시간', () => {
    expect(limitNote(200, 200)).toBe(''); expect(limitNote(3, 200)).toBe(''); expect(limitNote(null, 200)).toBe(''); expect(limitNote(500, 0)).toBe('');
    expect(limitNote(1234, 200)).toBe('vCenter 1,234곳 가운데 200곳만 보입니다 — 표 제목을 눌러 정렬하면 그 순서의 앞 200곳이 보입니다.');
    expect(staleReadText('HTTP 503', NOW - 42_000, NOW)).toBe('다시 읽지 못했습니다(HTTP 503) — 아래는 42초 전에 마지막으로 읽은 값입니다. 그 뒤의 변화는 보이지 않습니다.');
    expect(staleReadText('x', null, NOW)).toBe('다시 읽지 못했습니다(x) — 아래는 마지막으로 읽은 값입니다. 그 뒤의 변화는 보이지 않습니다.');
    // 조회 실패의 까닭 — 브라우저 · 통신 계층의 원문은 풀어 쓴다(‘Failed to fetch’ · ‘/admin/collect-workers -> 502’ 가 화면에 나오지 않는다) · 서버가 준 사유는 그대로(300자)
    const E = (m, status) => Object.assign(new Error(m), status ? { status } : {});
    expect(readFailText(E('Failed to fetch'))).toBe('서버에 닿지 못했습니다');
    expect(readFailText(E('TypeError: NetworkError when attempting to fetch resource.'))).toBe('서버에 닿지 못했습니다');
    expect(readFailText(E('Load failed'))).toBe('서버에 닿지 못했습니다');
    expect(readFailText(null)).toBe('서버에 닿지 못했습니다'); expect(readFailText(E(''))).toBe('서버에 닿지 못했습니다');
    expect(readFailText(E('/admin/collect-workers -> 502', 502))).toBe('서버 응답 502');
    expect(readFailText(E('/admin/collect-workers -> 403', 403))).toBe('권한이 없습니다');
    expect(readFailText(E('forbidden', 403))).toBe('권한이 없습니다');
    expect(readFailText(E('설정 파일을 읽지 못했습니다', 503))).toBe('설정 파일을 읽지 못했습니다');
    expect(readFailText(E('가'.repeat(400), 500))).toHaveLength(300);
    expect(staleReadText(E('/admin/collect-workers -> 502', 502), NOW - 42_000, NOW)).toBe('다시 읽지 못했습니다(서버 응답 502) — 아래는 42초 전에 마지막으로 읽은 값입니다. 그 뒤의 변화는 보이지 않습니다.');
    expect(targetsDesc(base())).toContain('고정할 수 있습니다');
    expect(targetsDesc(base({ enabled: false }))).toContain('켜면 아래 vCenter 가 작업자에게 넘어갑니다');
    expect(targetsDesc(base({ enabled: false, cannot: { code: 'locked', reason: 'x' } }))).toBe('지금은 아래 vCenter 를 이 포탈이 직접 수집합니다(법인 엣지가 수집하는 vCenter 는 엣지가 수집합니다).');
    expect(OK_MSG_MS).toBeGreaterThanOrEqual(3_000);
    // 문장 안의 때 — ‘방금에’ 가 되지 않는다 · 모르면 빈 글
    expect([whenText(NOW - 42_000, NOW), whenText(NOW - 600, NOW), whenText(null, NOW), whenText(0, NOW)]).toEqual(['42초 전에', '방금', '', '']);
    expect(staleReadText('x', NOW - 600, NOW)).toContain('아래는 방금 마지막으로 읽은 값입니다');
    expect(notices(base({ workers: [{ name: 'vc-2', state: 'backoff', lastExit: { at: NOW - 600, signal: 'SIGKILL' } }] }), NOW)[0].text).toContain('— 방금 끝났습니다(종료 신호 SIGKILL).');
  });
});

describe('주기 조회 · 켜는 중 · 확인할 vCenter', () => {
  it('주기 조회는 켜져 있거나 켜 두었거나 적용 중일 때만 · 권한이 없다는 답(403)을 받으면 멈춘다', () => {
    expect(POLL_MS).toBeGreaterThanOrEqual(5_000);
    expect(pollMs(base(), null)).toBe(POLL_MS);
    expect(pollMs(base({ enabled: false, configured: { enabled: true } }), null)).toBe(POLL_MS);
    expect(pollMs(base({ enabled: false, configured: { enabled: false }, applying: 'off' }), null)).toBe(POLL_MS);
    expect(pollMs(base({ enabled: false, configured: { enabled: false } }), null)).toBe(0);
    expect(pollMs(null, null)).toBe(0);
    // 일시 실패(503 · 통신)는 계속 읽는다 — 403 만 멈춘다
    expect(pollMs(base(), Object.assign(new Error('x'), { status: 503 }))).toBe(POLL_MS);
    expect(pollMs(base(), new Error('Failed to fetch'))).toBe(POLL_MS);
    expect(pollMs(base(), 'HTTP 503')).toBe(POLL_MS);
    expect(pollMs(base(), Object.assign(new Error('forbidden'), { status: 403 }))).toBe(0);
    expect(RECHECK_MS).toBeGreaterThan(0); expect(RECHECK_MS).toBeLessThan(POLL_MS);
  });
  it('저장은 됐고 다음 수집 주기가 맞추기 전 — ‘켜는 중’ · ‘끄는 중’(꺼짐 · 정상이라 말하지 않는다)', () => {
    // 켠 직후: 서버 상태는 아직 꺼짐(enabled false · reason 있음)이어도 ‘켜 두었지만 돌지 않음’ 이 아니다
    const on = base({ enabled: false, reason: '아직 돌지 않습니다', configured: { enabled: true, count: 2 }, workers: [], applying: 'on' });
    expect(headBadge(on)).toEqual({ label: '켜는 중', color: 'amber' });
    expect(notices(on, NOW)).toEqual([{ tone: 'amber', text: '켜는 중입니다 — 지금 도는 수집 주기가 끝나면 작업자를 띄우고 vCenter 를 하나씩 넘깁니다.' }]);
    // 끈 직후: 서버 상태는 아직 켜짐(작업자 준비됨)이어도 초록 ‘정상’ 이 아니다
    const off = base({ configured: { enabled: false }, applying: 'off' });
    expect(headBadge(off)).toEqual({ label: '끄는 중', color: 'amber' });
    expect(notices(off, NOW)[0]).toEqual({ tone: 'amber', text: '끄는 중입니다 — 지금 도는 수집 주기가 끝나면 작업자를 끝내고, 끝난 것을 확인한 뒤 이 포탈이 직접 수집합니다.' });
    // 표지가 없으면 앞의 판정 그대로
    expect(headBadge(base({ enabled: false, reason: 'x', configured: { enabled: true } })).label).toBe('켜 두었지만 돌지 않음');
  });
  it('작업자는 멀쩡해도 vCenter 줄에 볼 것이 있으면 초록 ‘정상’ 이 아니다 — 확인할 vCenter 수', () => {
    const t = (o) => ({ phase: 'worker', status: 'connected', stale: false, lastOkAt: NOW - 1_000, late: false, ...o });
    expect(problemCount(base({ targets: [t()] }))).toBe(0);
    // 판정은 줄의 상태 칸(targetStatus)과 한 벌이다 — 빨강 · 주황인 줄 수(따로 세면 배지의 수와 표의 줄 수가 어긋난다): 늦음 · 인증 멈춤 · 오래됨 · 연결 실패 · 수집 실패 · 넘기는 중 · 포탈에 둠 · 되가져옴
    const rows = [t(), t({ late: true }), t({ authStopped: true }), t({ stale: true }), t({ status: 'unreachable' }), t({ lastError: 'x', lastErrorAt: NOW, lastOkAt: NOW - 5_000 }),
      t({ phase: 'probation' }), t({ phase: 'kept' }), t({ phase: 'fallback' }), t({ lastOkAt: null })];
    expect(problemCount(base({ targets: rows }), NOW)).toBe(rows.filter((r) => ['red', 'amber'].includes(targetStatus(r, { now: NOW }).color)).length);
    expect(problemCount(base({ targets: rows }), NOW)).toBe(8);
    // 포탈이 수집하는 줄(넘기지 않은 것) · 엣지 · 점검 중 · 사용 안 함은 세지 않는다
    expect(problemCount(base({ targets: [t({ phase: 'portal', status: 'unreachable' }), t({ phase: 'site', late: true }), t({ phase: 'maintenance' }), t({ phase: 'disabled' })] }))).toBe(0);
    // 줄이 없으면(표를 못 받음) 요약의 수로
    expect(problemCount(base({ targets: undefined, summary: { late: 2, neverOk: 1 } }))).toBe(3);
    expect(problemCount(null)).toBe(0);
    const v = base({ targets: [t(), t({ late: true }), t({ status: 'unreachable' })] });
    expect(headBadge(v)).toEqual({ label: '켜짐 · 확인할 vCenter 2곳', color: 'amber' });
    expect(headBadge(base({ targets: [t()] })).color).toBe('green');
  });
});

const jsx2 = fs.readFileSync(new URL('./CollectWorkers.jsx', import.meta.url), 'utf8');
describe('재점검 2차 — 멈춘 까닭 · 오류 출력 · 저장 못 한 끄기 · 고정 옮기는 중 · 응답 없음', () => {
  it('멈춘 까닭은 서버의 것 그대로 · 죽기 직전의 오류 출력을 함께 싣는다(있을 때만) · 띄우지 못한 까닭', () => {
    const drift = notices(base({ workers: [{ name: 'vc-1', state: 'halted', vcenters: 3, haltReason: '포탈 코드가 디스크에서 바뀌었습니다(v3.96.0 → v3.97.0 — 업그레이드가 적용됐고 재시작을 기다리는 중) — 포탈이 재시작하면 작업자가 다시 뜹니다', tail: null }] }), NOW)[0];
    expect(drift.text.startsWith('작업자 vc-1: 멈췄습니다 — 포탈 코드가 디스크에서 바뀌었습니다(')).toBe(true);
    expect(drift.text).not.toContain('계속 죽어'); expect(drift.tail).toBeUndefined();
    const oom = notices(base({ workers: [{ name: 'vc-2', state: 'halted', vcenters: 1, haltReason: '10분 안에 5번 끝났습니다(마지막: SIGABRT)', tail: ['FATAL ERROR: heap out of memory', ' 1: 0xb7c'] }] }), NOW)[0];
    expect(oom.tail).toEqual(['FATAL ERROR: heap out of memory', ' 1: 0xb7c']);
    expect(notices(base({ workers: [{ name: 'vc-3', state: 'halted' }] }), NOW)[0].text.startsWith('작업자 vc-3: 계속 죽어 멈췄습니다.')).toBe(true);
    const again = notices(base({ workers: [{ name: 'vc-4', state: 'backoff', restarts: 1, tail: ['Error: x'], lastExit: { at: NOW - 3_000, code: null, signal: null, error: 'spawn EAGAIN' } }] }), NOW)[0];
    expect(again.text).toContain(' · 3초 전에 띄우지 못했습니다: spawn EAGAIN'); expect(again.text).not.toContain('끝났습니다(띄우지'); expect(again.tail).toEqual(['Error: x']);
    // 판이 달라 멈춘 작업자는 포탈 재시작으로만 풀린다 — '다시 시도' 가 듣지 않는다는 표지(화면이 단추를 달지 않는다) · 고장이 아니라 재시작 대기(주황)
    const ver = notices(base({ workers: [{ name: 'vc-1', state: 'halted', haltKind: 'version', haltReason: '포탈 코드가 디스크에서 바뀌었습니다(…)' }] }), NOW)[0];
    expect([ver.tone, ver.resume]).toEqual(['amber', false]);
    // 머리 배지 · 줄의 상태 배지도 같은 색 · 같은 말(재시작 대기)이다 — 하나라도 계속 죽어 멈춘 것이 섞이면 빨강
    const hs = (workers) => headBadge(base({ workers, summary: { ...base().summary, workersHalted: workers.filter((w) => w.state === 'halted').length } }));
    expect(hs([{ name: 'vc-1', state: 'halted', haltKind: 'version' }, { name: 'vc-2', state: 'halted', haltKind: 'version' }, { name: 'vc-3', state: 'ready' }])).toEqual({ label: '작업자 2개 재시작 대기 · 포탈이 수집', color: 'amber' });
    expect(hs([{ name: 'vc-1', state: 'halted', haltKind: 'version' }, { name: 'vc-2', state: 'halted', haltKind: 'deaths' }])).toEqual({ label: '작업자 2개 멈춤 · 포탈이 되가져옴', color: 'red' });
    expect(hs([{ name: 'vc-1', state: 'halted' }]).color).toBe('red');
    expect([workerState({ state: 'halted', haltKind: 'version' }), workerState({ state: 'halted', haltKind: 'deaths' }), workerState({ state: 'halted' })]).toEqual([{ label: '재시작 대기', color: 'amber' }, { label: '멈춤', color: 'red' }, { label: '멈춤', color: 'red' }]);
    expect([drift.tone, drift.resume, oom.resume]).toEqual(['red', true, true]);
  });
  it('끈 상태를 파일에 저장하지 못했으면 저장이 될 때까지 말한다(재시작하면 다시 켜진다) · 넘기는 중 안내는 작업자 프로세스가 죽는 경우를 따로 말한다', () => {
    const off = base({ enabled: false, configured: { enabled: false, count: 0, pins: 0 }, workers: [], unsaved: true });
    const ns = notices(off, NOW);
    expect(ns[0]).toEqual({ tone: 'red', action: 'save-off', text: '끈 상태를 설정 파일에 저장하지 못했습니다 — 포탈이 재시작하면 다시 켜집니다. 설정 폴더의 권한 · 디스크를 확인한 뒤 ‘끈 상태 저장’ 을 누르세요(그때까지 꺼 두려면 환경 변수 COLLECT_WORKERS_DISABLE=1).' });
    // 머리 설명은 '보여 주는 일만' 이라 하지 않는다(그 밖의 vCenter 폴러 · 장비 수집은 포탈에 남아 있다) · 미리 보기 설명은 손으로 정한 수를 '자동 계산' 이라 하지 않는다
    expect(headDesc(base())).toBe('vCenter · VM 인벤토리 수집(접속 · 응답 해석)을 별도 프로세스가 맡습니다. 이 포탈 프로세스는 결과를 받아 합치고 적재합니다.');
    expect(planDesc(base({ enabled: false, cores: 4, configured: { enabled: false, count: 2 }, plan: [{}, {}], summary: { eligible: 4 } }))).toBe('코어 4개 · 직접 수집 vCenter 4곳 — 작업자 수를 손으로 정해 둔 기준입니다(2개). VM 수가 고르게 나뉩니다. 켠 뒤에도 바꿀 수 있습니다.');
    expect(planDesc(base({ enabled: false, cores: 16, configured: { enabled: false, count: 0 }, summary: { eligible: 29 } }))).toBe('코어 16개 · 직접 수집 vCenter 29곳 기준 자동 계산입니다(VM 수가 고르게). 켠 뒤에도 바꿀 수 있습니다.');
    expect(notices({ ...off, unsaved: false }, NOW)).toEqual([]);
    const pro = notices(base({ summary: { ...base().summary, probation: 2, handed: 27, assigned: 29 } }), NOW).find((n) => n.text.startsWith('vCenter 를 넘기는 중'));
    expect(pro.text).toContain('그 전에 vCenter 수집이 실패한 주기는 이 포탈이 수집합니다(작업자 프로세스가 죽거나 뜨지 못하는 경우는 그 작업자가 멈출 때까지 기다린 뒤 되가져옵니다)');
    expect(enableConfirm(base())).toContain('작업자 프로세스가 뜨지 못하면 멈출 때까지 잠시 값이 늦을 수 있습니다');
  });
  it('고정을 바꿨고 아직 옮기지 않았으면 그렇게 말한다 · 선택 상자의 값은 설정에 적힌 고정', () => {
    expect(pinMoveText({ worker: 'vc-1', pin: 'vc-2' })).toBe('다음 주기에 옮깁니다: vc-1 → vc-2');
    // 옮기는 조작(작업자 수 · 다시 배정)의 안내는 구성 값이 잠시 빌 수 있다는 것을 말한다(동등성 N2 — 숨기지 않는다)
    expect(MOVE_NOTE).toBe('옮겨지는 vCenter 의 구성 값 · 태그는 새 작업자가 다시 읽을 때까지 잠시 빌 수 있습니다');
    expect((jsx2.match(/\$\{MOVE_NOTE\}/g) || []).length).toBe(1);   // 화면에서는 '다시 배정' 안내 하나(작업자 수 변경은 옮기지 않는다)
    // 작업자 수를 늘려도 이미 맡은 vCenter 는 옮기지 않는다 — 맡은 것이 없는 작업자가 있으면 나누는 길과 그 대가를 말한다(다른 작업자가 둘 이상 맡고 있을 때만)
    const idle = notices(base({ workers: [{ name: 'vc-1', state: 'ready', vcenters: 4 }, { name: 'vc-2', state: 'ready', vcenters: 0 }] }), NOW);
    expect(idle).toEqual([{ tone: 'gray', text: `작업자 vc-2: 맡은 vCenter 가 없습니다 — 이미 맡은 vCenter 는 스스로 옮기지 않습니다(그 작업자가 쌓아 둔 구성 값을 지키려고). 고르게 나누려면 ‘다시 배정’ 을 누르세요(${MOVE_NOTE}).` }]);
    expect(notices(base({ workers: [{ name: 'vc-1', state: 'ready', vcenters: 1 }, { name: 'vc-2', state: 'ready', vcenters: 0 }] }), NOW)).toEqual([]);
    expect(notices(base({ workers: [{ name: 'vc-1', state: 'ready', vcenters: 4 }, { name: 'vc-2', state: 'starting', vcenters: 0 }] }), NOW).some((n) => n.text.includes('맡은 vCenter 가 없습니다'))).toBe(false);
    expect(targetsDesc(base())).toContain('이미 맡은 vCenter 는 옮기지 않습니다(고르게 다시 나누려면 ‘다시 배정’)');
    expect(jsx2).toContain('이미 맡은 vCenter 는 옮기지 않습니다(고르게 나누려면 ‘다시 배정’)');
    expect([pinMoveText({ worker: 'vc-2', pin: 'vc-2' }), pinMoveText({ worker: 'vc-1', pin: null }), pinMoveText({ worker: null, pin: 'vc-2' }), pinMoveText({ worker: 'vc-1' }), pinMoveText(null)]).toEqual(['', '', '', '', '']);
    expect([pinValue({ worker: 'vc-1', pin: 'vc-2', pinned: false }), pinValue({ worker: 'vc-1', pin: null, pinned: false }), pinValue({ worker: 'vc-3', pinned: true }), pinValue({ worker: 'vc-3', pinned: false }), pinValue(null)]).toEqual(['vc-2', '', 'vc-3', '', '']);
  });
  it('응답을 연달아 놓치는 작업자는 ‘수집 중’ 이 아니다', () => {
    expect(workerState({ state: 'ready', inflight: 2, misses: 1 })).toEqual({ label: '응답 없음', color: 'amber' });   // 짧게 — 1024px 에서 작업자 표가 넘쳤다
    // 머리 배지도 '정상' 이 아니다(줄은 응답 없음인데 머리는 초록이었다)
    expect(headBadge(base({ workers: [{ name: 'vc-1', state: 'ready', misses: 2 }, { name: 'vc-2', state: 'ready', misses: 0 }] }))).toEqual({ label: '작업자 1개 응답 없음(확인 중)', color: 'amber' });
    expect(workerState({ state: 'ready', inflight: 2, misses: 0 })).toEqual({ label: '수집 중', color: 'green' });
    expect(workerState({ state: 'ready', inflight: 0 })).toEqual({ label: '대기', color: 'green' });
  });
  it('등록부를 못 읽었으면 수량 카드는 ‘—’ 다(0 이 아니다 — 서버가 null 을 준다)', () => {
    const c = summaryCards(base({ enabled: false, registryUnread: true, summary: { ...base().summary, eligible: null, targets: null, site: null, vms: null, hosts: null } }), NOW).find((x) => x.k === 'targets');
    expect(c.value).toBe('vCenter — · VM —');
  });
});

describe('시험이 없던 판정(재확인 화면의 변이에서 살아남은 것)', () => {
  const t = (o) => ({ phase: 'worker', status: 'connected', stale: false, lastOkAt: NOW - 1_000, late: false, ...o });
  it('줄의 상태 — 되가져옴 사유 · 수집 실패는 작업자 줄에서 오류가 마지막 성공보다 **뒤**일 때만 · 인증 멈춤은 수집 대상일 때만', () => {
    expect(targetStatus(t({ phase: 'fallback', fallbackReason: '수집 작업자 vc-1: 멈춰 있습니다 — 10분 안에 5번 끝났습니다' }), { now: NOW }))
      .toEqual({ label: '포탈이 되가져옴', color: 'amber', note: '수집 작업자 vc-1: 멈춰 있습니다 — 10분 안에 5번 끝났습니다' });
    expect(targetStatus(t({ lastError: 'x', lastErrorAt: NOW, lastOkAt: NOW - 1 }), { now: NOW }).label).toBe('수집 실패');
    expect(targetStatus(t({ lastError: 'x', lastErrorAt: NOW - 1, lastOkAt: NOW - 1 }), { now: NOW }).label).toBe('수집 정상');   // 같은 때는 실패가 아니다(> 이지 >= 가 아니다)
    expect(targetStatus(t({ lastError: 'x', lastErrorAt: NOW - 5, lastOkAt: NOW }), { now: NOW }).label).toBe('수집 정상');       // 그 뒤에 성공했다
    expect(targetStatus(t({ phase: 'portal', lastError: 'x', lastErrorAt: NOW, lastOkAt: NOW - 1 }), { now: NOW }).label).toBe('수집 정상');   // 포탈이 수집하는 줄에는 작업자의 오류 기록을 읽지 않는다
    // 점검 중 · 사용 안 함 · 엣지 위임은 인증 멈춤보다 먼저다(수집 대상이 아닌 줄에 '인증 실패로 멈춤' 이라 하지 않는다)
    expect(['maintenance', 'disabled', 'site'].map((phase) => targetStatus(t({ phase, authStopped: true }), { now: NOW }).label)).toEqual(['점검 중', '사용 안 함', '엣지가 수집']);
    expect(targetStatus(t({ authStopped: true }), { now: NOW }).label).toBe('인증 실패로 멈춤');
    // 넘기는 중의 'N초째' 는 음수가 되지 않는다(서버 시각이 이 브라우저보다 앞설 때)
    expect(targetStatus(t({ phase: 'probation', firstTryAt: NOW + 30_000 }), { now: NOW }).note).toBe('작업자의 첫 수집을 기다리는 중(0초째)');
    expect(targetStatus(t({ phase: 'probation', firstTryAt: NOW - 245_000 }), { now: NOW }).note).toBe('작업자의 첫 수집을 기다리는 중(4분째)');
  });
  it('안내 · 카드 — 다음 시도는 음수가 되지 않는다 · 사유 없는 ‘켜 두었지만’ 은 말하지 않는다 · 엣지 0곳은 말하지 않는다 · 꺼진 화면의 서버 카드에 메모리', () => {
    const late = notices(base({ workers: [{ name: 'vc-2', state: 'backoff', restarts: 1, nextStartAt: NOW - 9_000 }] }), NOW)[0].text;
    expect(late).toContain('다음 시도 0초 뒤'); expect(late).not.toMatch(/-\d+초/);
    // 켜 두었는데 돌지 않는 까닭을 모르면(reason 없음) '켜 두었지만 돌지 않음' 이라 단정하지 않는다
    const off = base({ enabled: false, reason: null, configured: { enabled: true, count: 0 }, workers: [] });
    expect(headBadge(off).label).toBe('꺼짐'); expect(notices(off, NOW)).toEqual([]);
    expect(headBadge({ ...off, reason: '수집할 vCenter 가 없습니다' }).label).toBe('켜 두었지만 돌지 않음');
    const card = (v) => summaryCards(v, NOW).find((c) => c.k === 'targets').sub;
    expect(card(base({ summary: { ...base().summary, site: 0 } }))).not.toContain('법인 엣지');
    expect(card(base({ summary: { ...base().summary, site: 2 } }))).toContain('법인 엣지가 수집 2곳은 그대로');
    const server = summaryCards(base({ enabled: false }), NOW).find((c) => c.k === 'server');
    expect(server.value).toBe('16코어'); expect(server.sub).toBe('메모리 64.0 GB · 쓸 수 있는 40.0 GB');
    expect(summaryCards(base({ enabled: false, portal: { memTotal: null } }), NOW).find((c) => c.k === 'server').sub).toBe('');
    // 등록부를 못 읽었을 때 같은 말을 두 줄로 하지 않는다(위 줄이 이미 말했다)
    const unread = notices(base({ enabled: false, registryUnread: true, cannot: { code: 'registry', reason: 'vCenter 등록부를 읽지 못했습니다 — …' }, workers: [] }), NOW);
    expect(unread).toHaveLength(1); expect(unread[0].tone).toBe('amber');
    // 켜는 중에는 표 설명이 '켜면 …' 이 아니다
    expect(targetsDesc(base({ enabled: false, applying: 'on' }))).toBe('다음 수집 주기부터 아래 vCenter 를 작업자에게 넘깁니다. 법인 엣지가 수집하는 vCenter 는 그대로 둡니다.');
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
    expect(jsx).toMatch(/const every = pollMs\(data\?\.vcenter, error\);/);
    expect(jsx).toMatch(/if \(!every\) return undefined;/);
    expect(jsx).not.toMatch(/setInterval\([^;]*\d{2}_?\d{3}\)/);   // 주기 숫자를 화면에 박지 않는다(pollMs 가 준다)
    // 쓰기 뒤에는 한 번 더 읽는다(저장 응답은 다음 수집 주기가 맞추기 전의 모습이다)
    expect(jsx).toMatch(/: \{ ok: true, text: okText \}\); setRecheck\(/);
    // 서버가 경고를 달았으면(끄기는 됐지만 파일에 저장하지 못함) 성공 안내 대신 그 경고를 남긴다(실패 안내처럼 지우지 않는다)
    expect(jsx).toMatch(/setMsg\(typeof r\?\.warning === 'string' && r\.warning \? \(r\.vcenter\?\.unsaved \? null : \{ ok: false, text: r\.warning \}\)/);
    // 사유 줄은 마우스로도 키보드로도 펼친다(정적 렌더 시험은 처리기를 보지 못한다 — 소스로 고정)
    expect(jsx).toMatch(/onClick=\{\(\) => toggle\(t\.id\)\} onKeyDown=\{\(e\) => \{ if \(e\.key === 'Enter' \|\| e\.key === ' '\)/);
    // 고정 옮김 줄은 줄바꿈을 허용한다(nowrap 이면 1024px 에서 마지막 열이 가려진다) · 꼬리 상자는 키보드로 닿는다(안쪽 스크롤)
    expect(jsx).toMatch(/data-cw-pinmove="1" style=\{\{ fontSize: 11, marginTop: 2, overflowWrap: 'anywhere' \}\}/);
    expect(jsx).toMatch(/<pre data-cw-tail=\{n\.worker\} tabIndex=\{0\}/);
    // 켜는 중 · 끄는 중에는 끄기 말고 잠근다 · 재시작 대기로 멈춘 작업자에는 '다시 시도' 단추를 달지 않는다
    expect(jsx).toMatch(/const locked = lockedOff \|\| !!error \|\| !!v\.applying;/);
    expect(jsx).toMatch(/n\.tone === 'red' && n\.worker && n\.resume !== false && <button/);
    expect(jsx).toMatch(/setTimeout\(\(\) => \{ if \(!document\.hidden\) load\(\); \}, RECHECK_MS\)/);
    // 오류는 객체로 둔다(상태 코드 403 을 본다 — 글자로 바꾸면 주기 조회를 멈출 근거가 사라진다)
    expect(jsx).toMatch(/setError\(e instanceof Error \? e : new Error\(String\(e\)\)\)/);
    expect(jsx).toMatch(/if \(my !== seq\.current\) return;/);
    // 쓰기 응답을 반영할 때 세대를 올린다 — 먼저 떠난 조회의 늦은 응답이 방금 바꾼 값을 덮지 않게
    expect(jsx).toMatch(/if \(r\?\.vcenter\) \{ seq\.current \+= 1; setData\(/);
    // 다시 읽기에 실패한 동안에는 ‘끄기’ 말고는 잠근다(낡은 값을 보고 바꾸지 않는다)
    expect(jsx).toMatch(/const lockedOff = lock !== '' \|\| busy !== '';/);
    expect((jsx.match(/disabled=\{locked[ }|]/g) || []).length).toBeGreaterThanOrEqual(5);
    expect((jsx.match(/disabled=\{lockedOff\}/g) || []).length).toBe(2);   // ‘끄기’ 와 ‘끈 상태 저장’(둘 다 끄는 쪽 — 안전한 방향) 둘뿐이다
    expect(jsx).toMatch(/disabled=\{lockedOff\} onClick=\{turnOff\}/);
  });
  it('시각은 조회와 따로 흐른다 · 상한은 정렬 뒤에 자른다 · 판정의 사본이 없다', () => {
    expect(jsx).toMatch(/setInterval\(\(\) => \{ if \(!document\.hidden\) setTick\(Date\.now\(\)\); \}, 1_000\)/);
    expect(jsx).toMatch(/const now = tick \+ skew\.current;/);
    // 줄을 미리 자르지 않는다(정렬 전 slice 금지 — 공용 표가 정렬한 뒤 자른다)
    expect(jsx).not.toMatch(/targets\)?\.slice\(|\.slice\(0,/);
    expect(jsx).toMatch(/limit=\{TARGET_LIMIT\}/);
    // ‘오래됨’ 의 곱(주기 × 3)을 웹이 따로 갖지 않는다 · 상한 숫자를 박지 않는다
    expect(text).not.toMatch(/intervalMs \* \d/); expect(jsx).not.toMatch(/intervalMs \* \d/);
    expect(text).not.toMatch(/\?\? 16\b|\?\? 1024\b|\?\? 4\b/);
    expect(text).not.toMatch(/최근 30초|기동 뒤 30초/);
    // 조사 병기 · 백틱이 화면 문구에 없다
    for (const src of [text, jsx]) expect(src).not.toMatch(/이\(가\)|을\(를\)/);
  });
});
