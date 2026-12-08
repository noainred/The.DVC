/**
 * v3.78 OS 보안 점검 화면 상태 판정(osSecurityState.js) — 점검 수정(W2 · W5 · W8 · W13 · W17 · W19 · W20).
 */
import { describe, it, expect } from 'vitest';
import * as S from './osSecurityState.js';

const TABS = [['overview', '전체 현황'], ['targets', '대상별'], ['checks', '항목별'], ['settings', '설정 · 예외'], ['service', '보안 서비스']];

describe('osSecurityState', () => {
  it('W2 진행 여부 — /service 를 읽었으면 그것만(처음 읽은 전체 현황의 실행 상태가 남지 않는다)', () => {
    const base = { runner: { running: { id: 'r1', done: 16, planned: 4935 } } };
    expect(S.runningOf(null, base)).toEqual({ id: 'r1', done: 16, planned: 4935 }, '아직 /service 를 못 읽었으면 전체 현황의 값');
    expect(S.runningOf({ runner: { running: null } }, base)).toBeNull();
    expect(S.runningOf({ up: false, runner: { running: null } }, base)).toBeNull();
    expect(S.runningOf({ runner: { running: { id: 'r2' } } }, { runner: { running: null } })).toEqual({ id: 'r2' });
    expect(S.runningOf({}, base)).toBeNull();
    expect(S.runningOf(null, null)).toBeNull();
  });
  it('W5 탭 — 503 본문의 detail · canWrite 로 보이고, 없어진 탭에 서 있으면 첫 탭으로', () => {
    const down = { error: 'ossec-unavailable', detail: true, canWrite: true };
    expect(S.visibleTabs(TABS, down).map(([k]) => k)).toEqual(['overview', 'targets', 'checks', 'settings', 'service']);
    expect(S.visibleTabs(TABS, { detail: false, canWrite: false }).map(([k]) => k)).toEqual(['overview', 'checks', 'service']);
    expect(S.visibleTabs(TABS, null).map(([k]) => k)).toEqual(['overview', 'checks', 'service']);
    const viewer = S.visibleTabs(TABS, { detail: false });
    expect(S.fixTab('settings', viewer)).toBe('overview');
    expect(S.fixTab('checks', viewer)).toBe('checks');
    expect(S.fixTab('x', [])).toBe('overview');
  });
  it('W13 수 칸 — 친 글자를 판정만 · 범위 밖 · 수 아님 · 빈 칸은 잠금(범위는 API 값)', () => {
    const r = { min: 1, max: 16 };
    expect(S.intField('4', r)).toEqual({ ok: true, value: 4, error: '' });
    expect(S.intField(' 16 ', r).value).toBe(16);
    for (const bad of ['', '0', '17', '8a', 'NaN', '1e1', '0x4', '-1', '2.5']) {
      const x = S.intField(bad, r);
      expect(x.ok).toBe(false);
      expect(x.value).toBeNull();
      expect(x.error).toMatch(/1 ~ 16/);
    }
    expect(S.intField('', r).error).toMatch(/값을 넣으세요/);
    expect(S.intField('17', r).error).toMatch(/범위 밖/);
    expect(S.intField('8a', r).error).toMatch(/정수만/);
    // API 범위가 없으면 정수 · 1 이상만(범위는 서버 거절 글로)
    expect(S.intField('600', undefined).ok).toBe(true);
    expect(S.intField('0', undefined).ok).toBe(false);
    expect(S.rangeLabel({ min: 30, max: 600 })).toBe(' · 30 ~ 600');
    expect(S.rangeLabel(undefined)).toBe('');
  });
  it('W20 대상 수 글 — 거르기에 맞게(못 읽음 · 겹침은 점수가 없어 이름순)', () => {
    expect(S.targetsCountText(540, 500, 'unread')).toMatch(/이름순으로 500대 표시/);
    expect(S.targetsCountText(540, 500, 'unread')).not.toMatch(/점수 낮은/);
    expect(S.targetsCountText(4935, 500, '')).toMatch(/점수 낮은 순으로 500대/);
    expect(S.targetsCountText(12, 12, '')).toBe('12대');
    expect(S.targetsCountText(null, 0, '')).toBe('—');
  });
  it('W8 보안 서비스 탭 출처 — 읽는 중 · 읽지 못함을 응답 없음으로 단정하지 않는다', () => {
    const baseSvc = { up: true, health: { app: '3.78' } };
    expect(S.serviceSource(null, false, null)).toEqual({ src: null, fromBase: false, pending: true, failed: false });
    expect(S.serviceSource(null, true, null)).toEqual({ src: null, fromBase: false, pending: false, failed: true });
    expect(S.serviceSource(null, true, baseSvc)).toMatchObject({ src: baseSvc, fromBase: true, failed: true });
    expect(S.serviceSource({ up: false }, true, baseSvc)).toMatchObject({ src: { up: false }, fromBase: false, failed: false });
  });
  it('W17 · W19 상세 쓰기 — 조회 실패 · 미조회 · 보내는 중이면 잠금 · 뺀 대상은 다시 점검 없음', () => {
    const d = { name: 'a' };
    expect(S.detailWritable({ d, err: null, disabled: false, busy: false })).toBe(true);
    expect(S.detailWritable({ d: null, err: null, disabled: false, busy: false })).toBe(false);
    expect(S.detailWritable({ d, err: '오류', disabled: false, busy: false })).toBe(false);
    expect(S.detailWritable({ d, err: null, disabled: true, busy: false })).toBe(false);
    expect(S.detailWritable({ d, err: null, disabled: false, busy: true })).toBe(false);
    expect(S.rerunAllowed({ d, err: null, disabled: false, busy: false, running: false })).toBe(true);
    expect(S.rerunAllowed({ d, err: null, disabled: false, busy: false, running: true })).toBe(false);
    expect(S.rerunAllowed({ d: { exclusion: { reason: 'x' } }, err: null, disabled: false, busy: false, running: false })).toBe(false);
  });
  it('반증 R1 회차 끝 — 회차 id 로 판정(빨리 끝나 첫 /service 가 이미 안 돎이어도)', () => {
    // 내가 시작: 202 의 runId 를 기억 → 첫 /service 가 이미 끝(running null · last 가 그 회차)
    let t = S.startedTrack('r9');
    expect(t).toBe('r9');
    expect(S.nextRunTrack(t, { running: null, last: { id: 'r9' } })).toEqual({ ended: true, track: null });
    // 아직 도는 중이면 끝이 아니고 계속 지켜본다
    expect(S.nextRunTrack(t, { running: { id: 'r9' } })).toEqual({ ended: false, track: 'r9' });
    // 남이 시작한 회차 · 주기 회차 — 지켜보는 것이 없다가 도는 것을 본 순간부터
    let r = S.nextRunTrack(null, { running: { id: 'x1' } });
    expect(r).toEqual({ ended: false, track: 'x1' });
    r = S.nextRunTrack(r.track, { running: { id: 'x1' } });
    expect(r.ended).toBe(false);
    r = S.nextRunTrack(r.track, { running: null, last: { id: 'x1' } });
    expect(r).toEqual({ ended: true, track: null });
    // 두 폴링 사이에 앞 회차가 끝나고 새 회차가 시작 — 앞 회차의 끝을 놓치지 않고 새 회차를 지켜본다
    expect(S.nextRunTrack('x1', { running: { id: 'x2' } })).toEqual({ ended: true, track: 'x2' });
    // 아무것도 지켜보지 않고 돌지도 않으면 끝이 아니다(화면을 연 채 가만히 — 다시 읽기만 번지지 않게)
    expect(S.nextRunTrack(null, { running: null, last: { id: 'x0' } })).toEqual({ ended: false, track: null });
    expect(S.nextRunTrack(null, null)).toEqual({ ended: false, track: null });
    // 202 에 id 가 없는 옛 응답: 다음에 보는 회차가 그것 · 이미 안 돎이면 끝
    expect(S.startedTrack(undefined)).toBe('*');
    expect(S.startedTrack('')).toBe('*');
    expect(S.nextRunTrack('*', { running: null })).toEqual({ ended: true, track: null });
    expect(S.nextRunTrack('*', { running: { id: 'r3' } })).toEqual({ ended: false, track: 'r3' });
    // id 없는 실행 상태(옛 응답)도 '도는 중' 으로 본다
    expect(S.nextRunTrack(null, { running: { done: 1 } })).toEqual({ ended: false, track: '?' });
    expect(S.nextRunTrack('?', { running: null })).toEqual({ ended: true, track: null });
    // 전체 현황은 지켜보기 시작만 — 이미 지켜보는 회차를 바꾸지 않는다(늦게 온 옛 현황이 끝을 만들지 않게)
    expect(S.seedRunTrack(null, { running: { id: 'b1' } })).toBe('b1');
    expect(S.seedRunTrack('r9', { running: { id: 'b1' } })).toBe('r9');
    expect(S.seedRunTrack('r9', { running: null })).toBe('r9');
    expect(S.seedRunTrack(null, { running: null })).toBeNull();
    // 흐름 한 벌: 202(r5) → 첫 /service 실패(끝 판정 없음 · 계속 지켜봄) → 다음 /service 가 끝
    t = S.startedTrack('r5');
    expect(S.svcPollPlan({ running: false, watching: t != null, status: 0, fails: 1 }).poll).toBe(true);
    expect(S.nextRunTrack(t, { running: null, last: { id: 'r5' } }).ended).toBe(true);
  });
  it('반증 R6 진행 폴링 · 오래된 /service — 늦게 받은 쪽 · 403 이면 멈춤 · 실패가 이어지면 넓힘', () => {
    const svcRun = { runner: { running: { id: 'r1', done: 100, planned: 4935 } } };
    const baseIdle = { runner: { running: null } };
    expect(S.runningOf(svcRun, baseIdle, 1000, 5000)).toBeNull();
    expect(S.runningOf(svcRun, baseIdle, 5000, 1000)).toEqual({ id: 'r1', done: 100, planned: 4935 });
    expect(S.runningOf(svcRun, baseIdle, 5000, 5000)).toEqual({ id: 'r1', done: 100, planned: 4935 }, '같은 시각이면 /service');
    expect(S.runningOf(svcRun, baseIdle, null, 5000)).toEqual({ id: 'r1', done: 100, planned: 4935 }, '받은 시각이 없으면 /service');
    expect(S.runningOf(null, { runner: { running: { id: 'b' } } }, null, 1)).toEqual({ id: 'b' });
    expect(S.runningOf({ runner: { running: null } }, { runner: { running: { id: 'b' } } }, 1, 2)).toEqual({ id: 'b' });
    // 폴링 계획
    expect(S.svcPollPlan({ running: true, watching: false, status: 200, fails: 0 })).toEqual({ poll: true, delay: S.SVC_POLL_MS, why: '' });
    expect(S.svcPollPlan({ running: true, watching: false, status: 0, fails: 1 }).delay).toBe(S.SVC_POLL_MS);
    expect(S.svcPollPlan({ running: true, watching: false, status: 0, fails: 2 }).delay).toBe(2 * S.SVC_POLL_MS);
    expect(S.svcPollPlan({ running: true, watching: false, status: 0, fails: 3 }).delay).toBe(4 * S.SVC_POLL_MS);
    expect(S.svcPollPlan({ running: true, watching: false, status: 0, fails: 50 }).delay).toBe(4 * S.SVC_POLL_MS, '상한');
    expect(S.svcPollPlan({ running: true, watching: true, status: 403, fails: 3 })).toEqual({ poll: false, delay: 0, why: 'denied' });
    expect(S.svcPollPlan({ running: true, watching: false, status: 401, fails: 1 }).poll).toBe(false);
    expect(S.svcPollPlan({ running: false, watching: false, status: 200, fails: 0 })).toEqual({ poll: false, delay: 0, why: 'idle' });
    expect(S.svcPollPlan({ running: false, watching: true, status: 200, fails: 0 }).poll).toBe(true);
    // '진행 상태를 읽지 못함' — 연속 실패가 상수 이상 · 권한 거절
    expect(S.svcStale({ fails: S.SVC_STALE_FAILS - 1, status: 500 })).toBe(false);
    expect(S.svcStale({ fails: S.SVC_STALE_FAILS, status: 500 })).toBe(true);
    expect(S.svcStale({ fails: 0, status: 200 })).toBe(false);
    expect(S.svcStale({ fails: 1, status: 403 })).toBe(true);
    // 보안 서비스 탭: /service 를 읽었어도 새로 읽지 못하면 failed(옛 값을 '지금' 으로 보이지 않게)
    expect(S.serviceSource({ up: true }, true, null, true)).toMatchObject({ src: { up: true }, fromBase: false, failed: true });
    expect(S.serviceSource({ up: true }, true, null, false)).toMatchObject({ failed: false });
  });
  it('반증 R2 · R16 전체 현황 읽기 결과 — 이미 보이면 stale · 보안 서비스 사유 503 만 down', () => {
    expect(S.loadOutcome({ ok: true, j: {} }, false)).toBe('ok');
    expect(S.loadOutcome({ ok: false, s: 503, j: { error: 'ossec-unavailable' } }, true)).toBe('down');
    expect(S.loadOutcome({ ok: false, s: 503, j: { error: 'ossec-not-installed' } }, false)).toBe('down');
    expect(S.loadOutcome({ ok: false, s: 503, j: { error: 'upstream' } }, false)).toBe('error');
    expect(S.loadOutcome({ ok: false, s: 503, j: { error: 'upstream' } }, true)).toBe('stale');
    expect(S.loadOutcome({ ok: false, s: 503, j: null }, true)).toBe('stale');
    expect(S.loadOutcome({ ok: false, s: undefined, j: null }, true)).toBe('stale');
    expect(S.loadOutcome({ ok: false, s: 500, j: null }, false)).toBe('error');
    expect(S.loadOutcome({ ok: false, s: 200, j: { error: 'ossec-unavailable' } }, false)).toBe('error', '503 이 아니면 down 이 아니다');
    expect(S.isOssecDownBody(null)).toBe(false);
  });
  it('반증 R14 · R3 · R5 · R10 · R13 — 탭 유지 · 결과 글 자리 · 새 판 · 거르기 선택지 · 연장 폼', () => {
    const k0 = { overview: 0 };
    expect(S.syncTabKeys(k0, 'overview', 0)).toBe(k0, '바뀌지 않으면 같은 객체(다시 그리기 없음)');
    expect(S.syncTabKeys(k0, 'settings', 3)).toEqual({ overview: 0, settings: 3 });
    expect(S.syncTabKeys(undefined, 'checks', 1)).toEqual({ checks: 1 });
    const v0 = new Set(['overview']);
    expect(S.markVisited(v0, 'overview')).toBe(v0);
    expect([...S.markVisited(v0, 'settings')]).toEqual(['overview', 'settings']);
    expect(v0.size).toBe(1, '원본을 바꾸지 않는다');
    // 결과 글 — 누른 상세가 열려 있으면 그 안에만
    const m = { tone: 'bad', text: 'x', from: 't1' };
    expect(S.msgPlace(m, { tab: 'targets', targetSel: 't1' })).toBe('detail');
    expect(S.msgPlace(m, { tab: 'targets', targetSel: 't2' })).toBe('main');
    expect(S.msgPlace(m, { tab: 'overview', targetSel: 't1' })).toBe('main');
    expect(S.msgPlace({ tone: 'ok', text: 'y' }, { tab: 'targets', targetSel: null })).toBe('main');
    expect(S.msgPlace(null, { tab: 'targets', targetSel: 't1' })).toBeNull();
    // 새 판
    expect(S.withSavedRev({ name: 'a', rev: 3 }, { config: { rev: 4 } })).toEqual({ name: 'a', rev: 4 });
    expect(S.withSavedRev({ name: 'a', rev: 3 }, { config: {} })).toEqual({ name: 'a', rev: 3 });
    expect(S.withSavedRev(null, { config: { rev: 4 } })).toBeNull();
    // 거르기 선택지 — 마지막 성공 목록 + 지금 고른 값
    expect(S.vcOptions({ a: 'A', b: 'B' }, '')).toEqual(['a', 'b']);
    expect(S.vcOptions({}, 'vc-x')).toEqual(['vc-x']);
    expect(S.vcOptions(null, 'a')).toEqual(['a']);
    expect(S.vcOptions({ a: 'A' }, 'a')).toEqual(['a']);
    // 연장 폼 — 그 빼기 항목이 남아 있을 때만
    expect(S.extStillValid({ id: 'x2' }, [{ id: 'x1' }, { id: 'x2' }])).toBe(true);
    expect(S.extStillValid({ id: 'x2' }, [{ id: 'x1' }])).toBe(false);
    expect(S.extStillValid(null, [{ id: 'x1' }])).toBe(false);
  });
  it('반증 R17 · 생존 변이(S3 · S6 · S10 · S11 · S14 · S19~S22) — 다시 점검 잠금 · 탭 · 수 칸 · 대상 수 글', () => {
    const d = { name: 'a' };
    const ok = { d, err: null, disabled: false, busy: false, running: false };
    expect(S.rerunAllowed(ok)).toBe(true);
    expect(S.rerunAllowed({ ...ok, busy: true })).toBe(false);
    expect(S.rerunAllowed({ ...ok, err: '오류' })).toBe(false);
    expect(S.rerunAllowed({ ...ok, disabled: true })).toBe(false);
    for (const goneReason of ['off', 'notSelected']) {
      const g = { name: 'a', gone: true, goneReason };
      expect(S.rerunAllowed({ ...ok, d: g })).toBe(false);
      expect(S.rerunBlockedText(g)).toMatch(/건너뜁니다/);
    }
    // 반증 2회차 N4: 인벤토리 사유(지움 · 위임 · 사유 없는 옛 응답)는 잠그지 않는다 — 돌아온 대상은 한 대상 다시 점검이 된다
    for (const goneReason of ['inventory', null, undefined, 'zzz']) {
      const g = { name: 'a', gone: true, goneReason };
      expect(S.rerunAllowed({ ...ok, d: g })).toBe(true);
      expect(S.rerunBlockedText(g)).toBe('');
    }
    expect(S.rerunBlockedText({ gone: true, goneReason: 'off' })).toMatch(/끈 vCenter/);
    expect(S.rerunBlockedText({ gone: true, goneReason: 'notSelected' })).toMatch(/고르지 않은/);
    expect(S.rerunBlockedText(d)).toBe('');
    expect(S.rerunBlockedText(null)).toBe('');
    expect(S.rerunBlockedText({ exclusion: { reason: 'x' } })).toMatch(/뺀 대상/);
    for (const g of ['off', 'notSelected']) expect(S.rerunBlockedText({ gone: true, goneReason: g }).includes('`')).toBe(false);
    // S3: 범위 관리자(detail 참 · canWrite 거짓)는 설정 탭이 없다
    expect(S.visibleTabs(TABS, { detail: true, canWrite: false }).map(([k]) => k)).toEqual(['overview', 'targets', 'checks', 'service']);
    // S6: 자릿수 상한(범위가 없어도 8자리는 받지 않는다)
    expect(S.intField('12345678', undefined).ok).toBe(false);
    expect(S.intField('1234567', undefined).ok).toBe(true);
    // S10 · S11: 경계 값 자체는 범위 안
    expect(S.intField('1', { min: 1, max: 16 }).ok).toBe(true);
    expect(S.intField('16', { min: 1, max: 16 }).ok).toBe(true);
    expect(S.intField('30', { min: 30, max: 600 }).value).toBe(30);
    expect(S.intField('600', { min: 30, max: 600 }).value).toBe(600);
    expect(S.intField('29', { min: 30, max: 600 }).ok).toBe(false);
    expect(S.intField('601', { min: 30, max: 600 }).ok).toBe(false);
    // S22: 한쪽만 있으면 라벨을 달지 않는다
    expect(S.rangeLabel({ min: 1 })).toBe('');
    expect(S.rangeLabel({ max: 16 })).toBe('');
    // S14 · R12: 점수 없는 거르기는 이름순
    for (const st of ['unread', 'busy', 'insufficient', 'noadmin', 'noscore']) {
      expect(S.targetsCountText(600, 500, st)).toMatch(/이름순으로 500대/);
      expect(S.targetsCountText(600, 500, st)).not.toMatch(/점수 낮은/);
    }
    for (const st of ['', 'highfail', 'ok']) expect(S.targetsCountText(600, 500, st)).toMatch(/점수 낮은 순/);
  });
  it('반증 2회차 N1 — 보낸 시각 · 지켜보는 회차 · /service 못 읽음 · 진행 수는 뒤로 가지 않음', () => {
    const run = (done, id = 'r1') => ({ runner: { running: { id, done, planned: 4918 } } });
    const idle = { runner: { running: null } };
    // N1 재현: 회차 시작 전에 보낸 전체 현황(보낸 시각 100 · 안 돎)이 /service(보낸 시각 300 · 도는 중)보다 늦게 닿아도 /service 가 더 최신
    expect(S.runningOf(run(8), idle, 300, 100, { watching: true })).toEqual({ id: 'r1', done: 8, planned: 4918 });
    expect(S.runningOf(run(8), idle, 300, 100, { watching: false })).toEqual({ id: 'r1', done: 8, planned: 4918 });
    // 전체 현황을 더 나중에 보냈어도 지켜보는 회차가 있고 /service 가 살아 있으면 '안 돎' 으로 덮지 않는다(끝은 /service 만)
    expect(S.runningOf(run(8), idle, 100, 300, { watching: true, svcStale: false })).toEqual({ id: 'r1', done: 8, planned: 4918 });
    // 지켜보는 회차가 없으면 더 최신인 전체 현황의 '안 돎'
    expect(S.runningOf(run(8), idle, 100, 300, { watching: false, svcStale: false })).toBeNull();
    // 1회차 R6 가 되돌아가지 않게: /service 를 새로 읽지 못하고 있으면 더 최신인 전체 현황의 '안 돎' 이 이긴다(지켜보는 회차가 있어도)
    expect(S.runningOf(run(8), idle, 100, 300, { watching: true, svcStale: true })).toBeNull();
    // 더 최신인 전체 현황이 도는 중이면 그 값
    expect(S.runningOf(idle, run(9, 'r2'), 100, 300, { watching: false })).toEqual({ id: 'r2', done: 9, planned: 4918 });
    // 진행 수는 같은 회차면 큰 쪽(46 → 52 → 51 처럼 뒤로 가지 않게)
    expect(S.runningOf(run(52), run(51), 300, 100).done).toBe(52);
    expect(S.runningOf(run(51), run(57), 100, 300).done).toBe(57);
    expect(S.runningOf(run(51), run(46), 100, 300).done).toBe(51, '더 최신인 전체 현황이 골라져도 같은 회차의 더 큰 진행 수');
    expect(S.runningOf(run(5, 'a'), run(50, 'b'), 300, 100).done).toBe(5, '다른 회차면 섞지 않는다');
    expect(S.sameRunMax({ id: 'x', done: null }, { id: 'x', done: 3 }).done).toBe(3);
    expect(S.sameRunMax({ id: 'x', done: 4 }, { id: 'x', done: null }).done).toBe(4);
    expect(S.sameRunMax(null, { id: 'x', done: 3 })).toBeNull();
    expect(S.sameRunMax({ id: null, done: 1 }, { id: null, done: 3 }).done).toBe(1);
  });
  it('반증 2회차 N3 · N6 · N2 · P12 — 권한 거절 · 머리 결과 글 이름 · 새로 읽는 중 잠금 · 401', () => {
    expect(S.loadOutcome({ ok: false, s: 403, j: { error: 'forbidden' } }, true)).toBe('error');
    expect(S.loadOutcome({ ok: false, s: 401, j: null }, true)).toBe('error');
    expect(S.loadOutcome({ ok: false, s: 500, j: null }, true)).toBe('stale');
    const m = { tone: 'bad', text: '점검할 대상이 없습니다', from: 't1', fromName: 'app-01' };
    expect(S.msgText(m, 'main')).toBe('app-01 — 점검할 대상이 없습니다');
    expect(S.msgText(m, 'detail')).toBe('점검할 대상이 없습니다');
    expect(S.msgText({ tone: 'ok', text: '전체' }, 'main')).toBe('전체');
    expect(S.msgText({ ...m, fromName: null }, 'main')).toBe('점검할 대상이 없습니다');
    expect(S.msgText(null, 'main')).toBe('');
    expect(S.detailWritable({ d: { name: 'a' }, err: null, disabled: false, busy: false, loading: true })).toBe(false);
    expect(S.detailWritable({ d: { name: 'a' }, err: null, disabled: false, busy: false })).toBe(true);
    expect(S.svcStale({ fails: 0, status: 401 })).toBe(true);
  });
  it('반증 3회차 W3-2 · W3-4 — 202 뒤 진행을 못 읽음 · 옛 전체 현황은 지켜보기를 심지 않음 · 스스로 다시 읽기', () => {
    const idle = { runner: { running: null } };
    const run = (done, id = 'r9') => ({ runner: { running: { id, done, planned: 10 } } });
    const W = { watching: true, watchId: 'r9' };
    const before = { svcAfterStart: false, baseAfterStart: false };
    // 202 뒤에 보낸 /service 가 없음 — 그 전의 '안 돎' 으로 풀지 않는다(진행 수 없이 '점검 중')
    expect(S.runningOf(idle, idle, 500, 400, { ...W, ...before, svcStale: false })).toEqual({ id: 'r9', unknown: true });
    expect(S.runningOf(idle, idle, 500, 400, { ...W, ...before, svcStale: true })).toEqual({ id: 'r9', unknown: true }, '그 뒤에 보낸 전체 현황이 없으면 못 읽음이어도 그대로');
    expect(S.runningOf(null, null, null, null, { ...W, ...before })).toEqual({ id: 'r9', unknown: true });
    // 그 뒤에 보낸 전체 현황: 도는 중이면 그 값 · 안 돎이면 /service 를 못 읽을 때만 풂(R6)
    const baseAfter = { svcAfterStart: false, baseAfterStart: true };
    expect(S.runningOf(idle, run(4), 500, 1200, { ...W, ...baseAfter })).toEqual({ id: 'r9', done: 4, planned: 10 });
    expect(S.runningOf(idle, idle, 500, 1200, { ...W, ...baseAfter, svcStale: true })).toBeNull();
    expect(S.runningOf(idle, idle, 500, 1200, { ...W, ...baseAfter, svcStale: false })).toEqual({ id: 'r9', unknown: true });
    // 그 뒤에 보낸 /service 가 있으면 앞 표(N1) 그대로 — 같은 ms 여도 요청 번호로 가른다
    expect(S.runningOf(run(3), idle, 1000, 1000, { ...W, svcAfterStart: true, baseAfterStart: false })).toEqual({ id: 'r9', done: 3, planned: 10 });
    expect(S.runningOf(idle, idle, 1000, 400, { ...W, svcAfterStart: true })).toBeNull();
    // 지켜보지 않거나 표지가 없으면(옛 호출) 이 규칙을 쓰지 않는다
    expect(S.runningOf(idle, idle, 500, 400, { watching: false, ...before })).toBeNull();
    expect(S.runningOf(idle, idle, 500, 400, { watching: true })).toBeNull();
    // W3-4: 더 나중에 보낸 /service 가 있으면 전체 현황으로 지켜보기를 심지 않는다
    expect(S.maySeedFromBase(100, 200)).toBe(false);
    expect(S.maySeedFromBase(200, 100)).toBe(true);
    expect(S.maySeedFromBase(200, 200)).toBe(false, '같은 ms — 다시 읽기는 전체 현황 → /service 순으로 보낸다');
    expect(S.maySeedFromBase(200, null)).toBe(true);
    // 지켜보기 시작 시각 — id 가 바뀔 때만
    expect(S.nextWatchSince(null, null, 'r1', 50)).toBe(50);
    expect(S.nextWatchSince('r1', 50, 'r1', 90)).toBe(50);
    expect(S.nextWatchSince('r1', 50, 'r2', 90)).toBe(90);
    expect(S.nextWatchSince('r1', 50, null, 90)).toBeNull();
    // 스스로 다시 읽기 — 못 읽음 문턱에서 한 번 · 그 뒤 세 번마다 · 403 이면 한 번 · 지켜보지 않으면 없음
    const at = (fails, status = 500) => S.reloadBaseOnSvcFail({ fails, status, watching: true });
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((f) => at(f))).toEqual([false, true, false, false, true, false, false, true]);
    expect(at(1, 403)).toBe(true);
    expect(at(1, 401)).toBe(true);
    expect(S.reloadBaseOnSvcFail({ fails: 2, status: 500, watching: false })).toBe(false);
    expect(S.reloadBaseOnSvcFail({ fails: 2, status: 403, watching: false })).toBe(false);
  });
  it('반증 4회차 W4-3 · 관찰 — 다시 읽은 전체 현황이 지켜보기를 끝내는 조건 · 띠의 진행 수 출처', () => {
    const ok = { watching: true, baseAfterStart: true, baseRunning: false, svcStale: true };
    expect(S.baseEndsWatch(ok)).toBe(true);
    expect(S.baseEndsWatch({ ...ok, watching: false })).toBe(false);
    expect(S.baseEndsWatch({ ...ok, baseAfterStart: false })).toBe(false, '회차 시작 전에 보낸 현황은 끝내지 않는다');
    expect(S.baseEndsWatch({ ...ok, baseAfterStart: undefined })).toBe(false);
    expect(S.baseEndsWatch({ ...ok, baseRunning: true })).toBe(false);
    expect(S.baseEndsWatch({ ...ok, svcStale: false })).toBe(false, '/service 가 살아 있으면 끝은 /service 만(N1 ②)');
    const run = (id, done) => ({ runner: { running: { id, done } } });
    expect(S.runInfoSource({ id: 'r1', done: 5 }, run('r1', 5), run('r1', 5))).toBe('svc');
    expect(S.runInfoSource({ id: 'r1', done: 7 }, run('r1', 5), run('r1', 7))).toBe('base');
    expect(S.runInfoSource({ id: 'r1', done: 7 }, { runner: { running: null } }, run('r1', 7))).toBe('base');
    expect(S.runInfoSource({ id: 'r1', unknown: true }, null, null)).toBeNull();
    expect(S.runInfoSource(null, null, null)).toBeNull();
  });
  it('반증 5회차 W5-1 · W5-2 — 회차를 세우는 중은 끝이 아니다 · 시작 전에 보낸 가는 중 현황은 자동 다시 읽기를 막지 않는다', () => {
    const starting = { running: null, last: null, starting: true };
    // runId null 인 409 → '*' — 세우는 중이면 끝내지 않고 계속 '*'
    expect(S.nextRunTrack('*', starting)).toEqual({ ended: false, track: '*' });
    expect(S.nextRunTrack(null, starting)).toEqual({ ended: false, track: '*' }, '세우는 회차를 본 순간부터 지켜본다');
    // 지켜보던 회차가 끝나고 다른 회차를 세우는 중 — 앞 회차는 끝 · 세우는 회차를 지켜봄
    expect(S.nextRunTrack('r1', starting)).toEqual({ ended: true, track: '*' });
    // 세우기가 대상 0 · 막힘으로 끝나 starting 이 내려가면 '*' 는 끝
    expect(S.nextRunTrack('*', { running: null, last: null, starting: false })).toEqual({ ended: true, track: null });
    // 세운 뒤 도는 회차가 보이면 그 회차
    expect(S.nextRunTrack('*', { running: { id: 'r5' }, starting: false })).toEqual({ ended: false, track: 'r5' });
    // 띠 — 지켜보는 중 · /service 가 세우는 중이면 진행 모름(시작 중)
    const idleBase = { runner: { running: null } };
    expect(S.runningOf({ runner: starting }, idleBase, 100, 50, { watching: true, watchId: '*', svcAfterStart: true })).toEqual({ id: '*', unknown: true, starting: true });
    expect(S.runningOf({ runner: starting }, idleBase, 100, 50, { watching: false })).toBeNull('지켜보지 않으면 세우는 중이어도 띠 없음');
    // W5-2
    expect(S.baseInflightCovers({ inflightNo: 5, startBase: 4 })).toBe(true);
    expect(S.baseInflightCovers({ inflightNo: 4, startBase: 4 })).toBe(false, '시작 전에 보낸 현황');
    expect(S.baseInflightCovers({ inflightNo: 5, startBase: undefined })).toBe(false);
  });
});
