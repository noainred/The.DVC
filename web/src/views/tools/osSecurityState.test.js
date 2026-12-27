/**
 * v3.78 OS 보안 점검 화면 상태 판정(osSecurityState.js) — 점검 수정(W2 · W5 · W8 · W13 · W17 · W19 · W20).
 *
 * 반증 6회차 뒤 재설계: 회차 지켜보기 판정(runningOf · nextRunTrack · svcPollPlan · maySeedFromBase · reloadBaseOnSvcFail · baseEndsWatch · runInfoSource ·
 * baseInflightCovers …)은 osSecurityWatch.js 의 상태 기계 하나로 옮겼다. 그 함수들을 보던 시험은 **같은 뜻을 상태 기계의 사건열로** 옮겼다
 * (각 it 의 이름 · 반증 번호는 그대로 — 무엇을 지키는지 따라갈 수 있게). 바뀐 것은 이 파일의 각 블록 주석에 적었다.
 */
import { describe, it, expect } from 'vitest';
import * as S from './osSecurityState.js';
import * as W from './osSecurityWatch.js';
import { Drive, expiredR } from '../../test/_osSecWatchKit.js';
import { errorText, NETWORK_ERROR_TEXT } from './osSecurityText.js';

const TABS = [['overview', '전체 현황'], ['targets', '대상별'], ['checks', '항목별'], ['settings', '설정 · 예외'], ['service', '보안 서비스']];
/** 띠(runView) — 없으면 null, 있으면 { kind, id, done } 만. */
const band = (d) => { const v = W.runView(d.s); return v ? { kind: v.kind, id: v.id, done: v.run?.done ?? null, src: v.src ?? null } : null; };
const dv = (...lines) => { const d = new Drive(); d.do(...lines); return d; };

describe('osSecurityState', () => {
  it('W2 진행 여부 — /service 를 읽었으면 그것만(처음 읽은 전체 현황의 실행 상태가 남지 않는다)', () => {
    // 아직 /service 를 못 읽었으면 전체 현황의 값
    expect(band(dv('open', 'base ok r1:16'))).toMatchObject({ kind: 'run', id: 'r1', done: 16 });
    // /service(함께 보냈고 더 나중 번호)가 돌지 않음이면 전체 현황의 도는 중이 남지 않는다
    expect(band(dv('open', 'svc ok -', 'base ok r1:16'))).toBeNull();
    expect(band(dv('open', 'svc ok {}', 'base ok r1:16'))).toBeNull();
    // 전체 현황이 먼저 닿아 심었어도 /service 를 그 뒤에 한 번 읽으면(다음 폴링 — 심은 뒤에 보낸 것) 남지 않는다.
    // 옛 판정은 심을 때 가던 /service 로도 끝냈다 — 이제는 심은 뒤에 보낸 응답만 끝을 정한다(순서가 바뀐 옛 응답의 가짜 끝을 막으려고 · osSecurityWatch I4).
    const d = dv('open', 'base ok r1:16', 'svc ok -');
    expect(band(d)?.kind).toBe('run');
    d.do('tick', 'svc ok -');
    expect(band(d)).toBeNull(); expect(d.s.ends).toBe(1);
    expect(band(dv('open', 'base ok -', 'svc ok r2:1'))).toMatchObject({ kind: 'run', id: 'r2' });
    expect(band(dv('open'))).toBeNull();
    expect(band(new Drive())).toBeNull();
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
    const idle = ['open', 'base ok -', 'svc ok -'];
    // 내가 시작: 202 의 runId 를 기억 → 첫 /service 가 이미 끝(running null · last 가 그 회차)
    let d = dv(idle, 'run 202 r9');
    expect(d.s.watch.id).toBe('r9');
    d.do('svc ok -');
    expect([d.s.watch, d.s.ends]).toEqual([null, 1]);
    // 아직 도는 중이면 끝이 아니고 계속 지켜본다
    d = dv(idle, 'run 202 r9', 'svc ok r9:1');
    expect([d.s.watch.id, d.s.ends]).toEqual(['r9', 0]);
    // 남이 시작한 회차 · 주기 회차 — 지켜보는 것이 없다가 도는 것을 본 순간부터
    d = dv(idle, 'reload', 'base ok -', 'svc ok x1:1');
    expect([d.s.watch.id, d.s.ends]).toEqual(['x1', 0]);
    d.do('tick', 'svc ok x1:2');
    expect([d.s.watch.id, d.s.ends]).toEqual(['x1', 0]);
    d.do('tick', 'svc ok -');
    expect([d.s.watch, d.s.ends]).toEqual([null, 1]);
    // 두 폴링 사이에 앞 회차가 끝나고 새 회차가 시작 — 앞 회차의 끝을 놓치지 않고 새 회차를 지켜본다
    d = dv(idle, 'run 202 x1', 'svc ok x1:1', 'tick', 'svc ok x2:1');
    expect([d.s.watch.id, d.s.ends]).toEqual(['x2', 1]);
    // 아무것도 지켜보지 않고 돌지도 않으면 끝이 아니다(화면을 연 채 가만히 — 다시 읽기만 번지지 않게)
    d = dv(idle, 'reload', 'base ok -', 'svc ok -');
    expect([d.s.watch, d.s.ends, W.timerPlan(d.s)]).toEqual([null, 0, null]);
    // 202 에 id 가 없는 옛 응답: 다음에 보는 회차가 그것 · 이미 안 돎이면 끝
    d = dv(idle, 'run 202 -');
    expect(d.s.watch.id).toBe('*');
    expect(W.watchIdOf(undefined)).toBe('*'); expect(W.watchIdOf('')).toBe('*'); expect(W.watchIdOf(null)).toBe('*');
    d.do('svc ok -');
    expect([d.s.watch, d.s.ends]).toEqual([null, 1]);
    d = dv(idle, 'run 202 -', 'svc ok r3:1');
    expect([d.s.watch.id, d.s.ends]).toEqual(['r3', 0]);
    // id 없는 실행 상태(옛 응답)도 '도는 중' 으로 본다
    d = dv(idle, 'reload', 'base ok -', 'svc ok ?:1');
    expect(d.s.watch.id).toBe('?');
    d.do('tick', 'svc ok -');
    expect([d.s.watch, d.s.ends]).toEqual([null, 1]);
    // 전체 현황은 지켜보기 시작만 — 이미 지켜보는 회차를 바꾸지 않는다(늦게 온 옛 현황이 끝을 만들지 않게)
    expect(dv('open', 'svc 500', 'base ok b1:1').s.watch.id).toBe('b1');
    d = dv(idle, 'run 202 r9', 'svc ok r9:1', 'reloadBase', 'base ok b1:1');
    expect([d.s.watch.id, d.s.ends]).toEqual(['r9', 0]);
    d.do('reloadBase', 'base ok -');
    expect([d.s.watch.id, d.s.ends]).toEqual(['r9', 0]);
    expect(dv('open', 'svc 500', 'base ok -').s.watch).toBeNull();
    // 흐름 한 벌: 202(r5) → 첫 /service 실패(끝 판정 없음 · 계속 지켜봄 — 다음 조회가 걸린다) → 다음 /service 가 끝
    d = dv(idle, 'run 202 r5', 'svc 500');
    expect(W.timerPlan(d.s)?.path).toBe('svc');
    d.do('tick', 'svc ok -');
    expect(d.s.ends).toBe(1);
  });
  it('반증 R6 진행 폴링 · 오래된 /service — 나중에 보낸 쪽 · 403 이면 멈춤 · 실패가 이어지면 넓힘', () => {
    // 지켜보지 않을 때: 나중에 **보낸** 전체 현황(안 돎)이 먼저 보낸 /service(도는 중)를 이긴다 — 받은 순서와 무관
    let d = dv('open', 'base ok -', 'svc ok -', 'reload', 'reloadBase', 'base ok -', 'svc ok r1:100');
    expect(band(d)).toBeNull();
    // /service 가 나중에 보냈으면 /service 의 값 · 함께 보냈으면(같은 사건 — 전체 현황 먼저) /service
    expect(band(dv('open', 'base ok -', 'svc ok r1:100'))).toMatchObject({ id: 'r1', done: 100 });
    expect(band(dv('open', 'svc ok r1:100', 'base ok -'))).toMatchObject({ id: 'r1', done: 100 });
    // 옛 '받은 시각이 없으면 /service' 는 없어진 경우다 — 반영한 응답은 늘 번호 · 보낸 시각을 가진다
    d = dv('open', 'base ok -', 'svc ok r1:1');
    expect(d.s.svc.no).toBeGreaterThan(d.s.base.no); expect(Number.isFinite(d.s.svc.at)).toBe(true);
    expect(band(dv('open', 'base ok b:1'))).toMatchObject({ id: 'b' });
    expect(band(dv('open', 'base ok -', 'svc ok -', 'reload', 'svc ok -', 'reloadBase', 'base ok b:1'))).toMatchObject({ id: 'b' });
    // 폴링 간격 — 성공 뒤 3초 · 실패 1 → 3초 · 2 → 6초 · 3 → 12초 · 그 뒤 12초(상한)
    expect([0, 1, 2, 3, 50].map(W.pollDelay)).toEqual([W.SVC_POLL_MS, W.SVC_POLL_MS, 2 * W.SVC_POLL_MS, 4 * W.SVC_POLL_MS, 4 * W.SVC_POLL_MS]);
    d = dv('open', 'base ok r1:1', 'svc ok r1:1');
    const delays = [W.timerPlan(d.s).delay];
    for (let i = 0; i < 4; i += 1) { d.do('tick', 'svc 500'); delays.push(W.timerPlan(d.s).delay); }
    expect(delays).toEqual([3000, 3000, 6000, 12000, 12000]);
    // 403 이면 /service 를 시계로 묻지 않는다(전체 현황 36초 시계만)
    d = dv('open', 'base ok r1:1', 'svc ok r1:1', 'tick', 'svc 403');
    expect(W.timerPlan(d.s)?.path ?? null).not.toBe('svc');
    // 실제 401(상태 없는 실패 — api.js)은 거절이 아니다: 화면이 남는 401 은 다음 요청이 지금 토큰으로 간다 — 일시 실패처럼 3초 뒤 다시 묻는다
    // (반증 10회차 W10-2 — 이 줄은 예전에 상태 401 을 지어 넣어 '멈춤' 을 기대했다. 운영에서 그 가지는 오지 않았다)
    d = dv('open', 'base ok r1:1', 'svc ok r1:1', 'tick', 'svc 401');
    expect(W.timerPlan(d.s)).toMatchObject({ path: 'svc', delay: W.SVC_POLL_MS });
    // 돌지 않고 지켜보지 않으면 시계 없음 · 지켜보기만 있어도(202 뒤 첫 /service 실패) 시계
    expect(W.timerPlan(dv('open', 'base ok -', 'svc ok -').s)).toBeNull();
    expect(W.timerPlan(dv('open', 'base ok -', 'svc ok -', 'run 202 r9', 'svc 500').s)?.path).toBe('svc');
    // '진행 상태를 읽지 못함' — 연속 실패가 상수 이상 · 권한 거절
    const st = (...l) => W.svcStale(dv('open', 'base ok -', ...l).s);
    expect(st('svc 500')).toBe(false);
    expect(st('svc 500', 'reload', 'svc 500')).toBe(true);
    expect(st('svc ok -')).toBe(false);
    expect(st('svc 403')).toBe(true);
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
  it('반증 2회차 N1 — 보낸 차례 · 지켜보는 회차 · /service 못 읽음 · 진행 수는 뒤로 가지 않음', () => {
    // N1 재현: 회차 시작 전에 보낸 전체 현황(안 돎)이 /service(시작 뒤 · 도는 중)보다 늦게 닿아도 /service 가 더 최신
    let d = dv('open', 'base ok -', 'svc ok -', 'reload', 'svc ok -', 'run 202 r1', 'svc ok r1:8', 'base ok -');
    expect(band(d)).toMatchObject({ kind: 'run', id: 'r1', done: 8 });
    // 지켜보지 않을 때도 더 나중에 보낸 /service 의 도는 중
    expect(band(dv('open', 'base ok -', 'svc ok r1:8'))).toMatchObject({ id: 'r1', done: 8 });
    // 전체 현황을 더 나중에 보냈어도 지켜보는 회차가 있고 /service 가 살아 있으면 '안 돎' 으로 덮지 않는다(끝은 /service 만)
    d = dv('open', 'base ok -', 'svc ok r1:8', 'reloadBase', 'base ok -');
    expect([band(d)?.done, d.s.ends]).toEqual([8, 0]);
    // 지켜보는 회차가 없으면 더 최신인 전체 현황의 '안 돎'(R6 블록)
    // 1회차 R6 가 되돌아가지 않게: /service 를 새로 읽지 못하고 있으면 더 최신인 전체 현황의 '안 돎' 이 이긴다(지켜보는 회차가 있어도)
    d = dv('open', 'base ok -', 'svc ok r1:8', 'tick', 'svc 500', 'tick', 'svc 500', 'base ok -');
    expect([band(d), d.s.ends]).toEqual([null, 1]);
    // 더 최신인 전체 현황이 도는 중이면 그 값
    expect(band(dv('open', 'base ok -', 'svc ok -', 'reload', 'svc ok -', 'reloadBase', 'base ok r2:9'))).toMatchObject({ id: 'r2', done: 9 });
    // 진행 수는 같은 회차면 큰 쪽(46 → 52 → 51 처럼 뒤로 가지 않게)
    expect(band(dv('open', 'base ok r1:51', 'svc ok r1:52')).done).toBe(52);
    expect(band(dv('open', 'base ok r1:1', 'svc ok r1:51', 'reloadBase', 'base ok r1:57')).done).toBe(57);
    expect(band(dv('open', 'base ok r1:1', 'svc ok r1:51', 'reloadBase', 'base ok r1:46')).done).toBe(51, '더 최신인 전체 현황이 골라져도 같은 회차의 더 큰 진행 수');
    expect(band(dv('open', 'svc 500', 'base ok b:50', 'tick', 'svc ok a:5'))).toMatchObject({ id: 'a', done: 5 }, '다른 회차면 섞지 않는다');
    // 진행 수가 없는 응답 · id 없는 회차
    expect(band(dv('open', 'base ok r1:3', 'svc ok r1:x')).done).toBe(3);
    expect(band(dv('open', 'svc 500', 'base ok ?:1', 'tick', 'svc ok ?:3')).done).toBe(3, 'id 없는 회차는 섞지 않는다(가장 나중 값)');
  });
  it('반증 7 · 8회차 W7-2 · W7-3 · W8-1 · W8-2 · J2 — 화면 알림은 상태 기계의 알림(notice)이 같은 번호일 때만 · 이미 끝남 글은 그 상태에서', () => {
    const started = { tone: 'ok', seq: 3, text: '점검을 시작했습니다 — 대상 1대' };
    expect(S.shownMsg(started, { seq: 3, kind: 'run', serial: 2, endedAlready: false })).toBe(started);
    expect(S.shownMsg(started, null)).toBeNull('상태 기계가 치운 알림(끝 · 오류 상자 · 바뀜)은 보이지 않는다');
    expect(S.shownMsg(started, { seq: 4, kind: 'run' })).toBeNull('다른 지금 점검의 알림');
    expect(S.shownMsg(started, { seq: 3, kind: 'run', endedAlready: true }).text).toBe('점검을 시작했습니다 — 대상 1대 · 그 회차는 그 사이 끝났습니다');
    const busy = { tone: 'bad', seq: 5, text: '점검이 이미 돌고 있습니다' };
    expect(S.shownMsg(busy, { seq: 5, kind: 'busy', endedAlready: true }).text).toBe('점검이 이미 돌고 있습니다 — 그 회차는 그 사이 끝났습니다', 'J2 — 409 알림도');
    expect(S.shownMsg(busy, { seq: 5, kind: 'busy', serial: null, endedAlready: false })).toBe(busy, '기다리는 알림도 보인다(W8-2)');
    const plain = { tone: 'bad', text: '점검할 대상이 없습니다' };
    expect(S.shownMsg(plain, null)).toBe(plain, '번호 없는 알림(거절 · 오류)은 늘 둔다');
    expect(S.shownMsg(null, { seq: 1 })).toBeNull();
  });
  it('반증 2회차 N3 · N6 · N2 · P12 — 권한 거절 · 머리 결과 글 이름 · 새로 읽는 중 잠금 · 401', () => {
    expect(S.loadOutcome({ ok: false, s: 403, j: { error: 'forbidden' } }, true)).toBe('error');
    // 401 은 상태 없이 닿는다(api.js fetchJson) — 가진 화면이 있으면 한 줄 · 없으면 오류 상자(일시 실패와 같다 · W10-2). 글은 세션이 바뀌었다고 밝힌다
    expect(S.loadOutcome(expiredR(), true)).toBe('stale');
    expect(S.loadOutcome(expiredR(), false)).toBe('error');
    expect(S.loadOutcome({ ok: false, s: 401, j: null }, true)).toBe('stale', '상태 401 이 붙어 와도 거절(오류 상자)이 아니다 — 다음 다시 읽기가 지금 토큰으로 간다(isDenied 와 같은 판정)');
    expect(S.loadOutcome({ ok: false, s: 500, j: null }, true)).toBe('stale');
    const m = { tone: 'bad', text: '점검할 대상이 없습니다', from: 't1', fromName: 'app-01' };
    expect(S.msgText(m, 'main')).toBe('app-01 — 점검할 대상이 없습니다');
    expect(S.msgText(m, 'detail')).toBe('점검할 대상이 없습니다');
    expect(S.msgText({ tone: 'ok', text: '전체' }, 'main')).toBe('전체');
    expect(S.msgText({ ...m, fromName: null }, 'main')).toBe('점검할 대상이 없습니다');
    expect(S.msgText(null, 'main')).toBe('');
    expect(S.detailWritable({ d: { name: 'a' }, err: null, disabled: false, busy: false, loading: true })).toBe(false);
    expect(S.detailWritable({ d: { name: 'a' }, err: null, disabled: false, busy: false })).toBe(true);
    expect(W.svcStale(dv('open', 'base ok -', 'svc 401').s)).toBe(false, '실제 401 한 번은 거절이 아니다(W10-2)');
    expect(W.svcStale(dv('open', 'base ok -', 'svc 401', 'reload', 'svc 401').s)).toBe(true, '이어지면 다른 실패처럼 못 읽음');
  });
  it('반증 3회차 W3-2 · W3-4 — 202 뒤 진행을 못 읽음 · 옛 전체 현황은 지켜보기를 심지 않음 · 스스로 다시 읽기', () => {
    const idle = ['open', 'base ok -', 'svc ok -'];
    // 202 뒤에 보낸 /service 가 없음 — 그 전의 '안 돎' 으로 풀지 않는다(진행 수 없이 '점검 중')
    expect(band(dv(idle, 'run 202 r9'))).toEqual({ kind: 'unknown', id: 'r9', done: null, src: null });
    expect(band(dv('open', 'base ok -', 'svc 500', 'reload', 'base ok -', 'svc 500', 'run 202 r9'))).toMatchObject({ kind: 'unknown', id: 'r9' }, '그 뒤에 보낸 전체 현황이 없으면 못 읽음이어도 그대로');
    expect(band(dv('open', 'run 202 r9'))).toMatchObject({ kind: 'unknown', id: 'r9' });
    // 그 뒤에 보낸 전체 현황: 도는 중이면 그 값 · 안 돎이면 /service 를 못 읽을 때만 풂(R6)
    expect(band(dv(idle, 'run 202 r9', 'svc 500', 'reloadBase', 'base ok r9:4'))).toMatchObject({ kind: 'run', id: 'r9', done: 4 });
    let d = dv(idle, 'run 202 r9', 'svc 500', 'tick', 'svc 500', 'base ok -');
    expect([band(d), d.s.ends]).toEqual([null, 1]);
    d = dv(idle, 'run 202 r9', 'svc 500', 'reloadBase', 'base ok -');
    expect(band(d)).toMatchObject({ kind: 'unknown', id: 'r9' });
    // 그 뒤에 보낸 /service 가 있으면 앞 표(N1) 그대로 — 같은 ms 여도 요청 번호로 가른다
    expect(band(dv(idle, 'run 202 r9', 'svc ok r9:3'))).toMatchObject({ kind: 'run', done: 3 });
    d = dv(idle, 'run 202 r9', 'svc ok -');
    expect([band(d), d.s.ends]).toEqual([null, 1]);
    // 지켜보지 않으면 진행 모름 띠는 없다(띠 ⟺ 지켜보기)
    expect(band(dv(idle))).toBeNull();
    // W3-4: 더 나중에 보낸 /service 가 있으면 전체 현황으로 지켜보기를 심지 않는다 · 같은 사건이면 /service 가 나중 · /service 가 없으면 심는다
    expect(dv('open', 'base ok -', 'svc ok -', 'reload', 'svc ok -', 'base ok r1:1').s.watch).toBeNull();
    expect(dv('open', 'base ok -', 'svc ok -', 'reload', 'svc ok -', 'reloadBase', 'base ok r1:1').s.watch?.id).toBe('r1');
    expect(dv('open', 'svc ok -', 'base ok r1:1').s.watch).toBeNull('같은 사건 — 다시 읽기는 전체 현황 → /service 순으로 보낸다');
    expect(dv('open', 'svc 500', 'base ok r1:1').s.watch?.id).toBe('r1');
    // 지켜보기 시작 표지 — id 가 바뀔 때만(같은 회차의 응답은 표지를 그대로 둔다)
    d = dv(idle, 'run 202 r1');
    const since = d.s.watch.since;
    d.do('svc ok r1:1', 'tick', 'svc ok r1:2');
    expect(d.s.watch.since).toBe(since);
    d.do('tick', 'svc ok r2:1');
    expect(d.s.watch.since).toBeGreaterThan(since);
    d.do('tick', 'svc ok -');
    expect(d.s.watch).toBeNull();
    // 스스로 다시 읽기 — 못 읽음 문턱에서 한 번 · 그 뒤 세 번마다 · 403 이면 한 번 · 지켜보지 않으면 없음
    d = dv(idle, 'run 202 r9', 'svc ok r9:1');
    const per = [];
    for (let i = 0; i < 8; i += 1) { d.do('tick', 'svc 500'); per.push(d.outPaths().includes('base')); if (d.s.base.q) d.do('base ok r9:1'); }
    expect(per).toEqual([false, true, false, false, true, false, false, true]);
    expect(dv(idle, 'run 202 r9', 'svc ok r9:1', 'tick', 'svc 403').outPaths()).toEqual(['base']);
    expect(dv(idle, 'run 202 r9', 'svc ok r9:1', 'tick', 'svc 401').outPaths()).toEqual([], '실제 401 은 첫 실패 — 일시 실패와 같다(W10-2 · 예전 기대 [\'base\'] 는 지어 넣은 상태 401 의 것)');
    expect(dv(idle, 'run 409 nt', 'svc 500').outPaths()).toEqual([]);
    expect(dv(idle, 'run 409 nt', 'svc 403').outPaths()).toEqual([]);
  });
  it('반증 4회차 W4-3 · 관찰 — 다시 읽은 전체 현황이 지켜보기를 끝내는 조건 · 띠의 진행 수 출처', () => {
    const idle = ['open', 'base ok -', 'svc ok -'];
    const stale = [idle, 'run 202 r9', 'svc 500', 'tick', 'svc 500'];   // 지켜봄 · 못 읽음(자동 전체 현황이 가는 중)
    let d = dv(stale, 'base ok -');
    expect([d.s.watch, d.s.ends]).toEqual([null, 1]);
    d = dv(idle, 'run 409 nt', 'svc 500', 'reload', 'svc 500', 'base ok -');
    expect(d.s.ends).toBe(0, '지켜보지 않으면 끝 처리가 없다');
    d = dv(idle, 'reload', 'run 202 r9', 'svc 500', 'tick', 'svc 500');
    expect(d.s.base.q.no).toBeGreaterThan(d.s.watch.since, '시작 전에 보낸 현황은 대체됐다');
    d = dv(idle, 'reload', 'svc 500', 'run 202 r9', 'base ok -');
    expect([d.s.watch?.id, d.s.ends]).toEqual(['r9', 0], '회차 시작 전에 보낸 현황은 끝내지 않는다');
    d = dv(stale, 'base ok r9:2');
    expect([d.s.watch?.id, d.s.ends]).toEqual(['r9', 0]);
    d = dv(idle, 'run 202 r9', 'svc ok r9:1', 'reloadBase', 'base ok -');
    expect([d.s.watch?.id, d.s.ends]).toEqual(['r9', 0], '/service 가 살아 있으면 끝은 /service 만(N1 ②)');
    // 띠의 진행 수가 어느 응답의 값인가 — 같으면 /service · 전체 현황이 크면 전체 현황 · /service 가 안 돎이면 전체 현황
    expect(band(dv('open', 'base ok r1:5', 'svc ok r1:5')).src).toBe('svc');
    expect(band(dv('open', 'base ok r1:1', 'svc ok r1:5', 'reloadBase', 'base ok r1:7')).src).toBe('base');
    expect(band(dv(idle, 'run 202 r1', 'svc 500', 'reloadBase', 'base ok r1:7')).src).toBe('base');
    expect(band(dv(idle, 'run 202 r1')).src).toBeNull();
    expect(band(dv(idle))).toBeNull();
  });
  it('반증 5회차 W5-1 · W5-2 — 회차를 세우는 중은 끝이 아니다 · 시작 전에 보낸 가는 중 현황은 자동 다시 읽기를 막지 않는다', () => {
    const idle = ['open', 'base ok -', 'svc ok -'];
    // runId null 인 409 → '*' — 세우는 중이면 끝내지 않고 계속 '*'
    let d = dv(idle, 'run 409 busy null', 'svc ok *');
    expect([d.s.watch.id, d.s.ends]).toEqual(['*', 0]);
    expect(dv(idle, 'reload', 'base ok -', 'svc ok *').s.watch.id).toBe('*', '세우는 회차를 본 순간부터 지켜본다');
    // 지켜보던 회차가 끝나고 다른 회차를 세우는 중 — 앞 회차는 끝 · 세우는 회차를 지켜봄
    d = dv(idle, 'run 202 r1', 'svc ok r1:1', 'tick', 'svc ok *');
    expect([d.s.watch.id, d.s.ends]).toEqual(['*', 1]);
    // 세우기가 대상 0 · 막힘으로 끝나 starting 이 내려가면 '*' 는 끝
    d = dv(idle, 'run 409 busy null', 'svc ok *', 'tick', 'svc ok -');
    expect([d.s.watch, d.s.ends]).toEqual([null, 1]);
    // 세운 뒤 도는 회차가 보이면 그 회차(이름 붙임 — 끝 처리 없음)
    d = dv(idle, 'run 409 busy null', 'svc ok *', 'tick', 'svc ok r5:1');
    expect([d.s.watch.id, d.s.ends]).toEqual(['r5', 0]);
    // 띠 — 지켜보는 중 · /service 가 세우는 중이면 진행 모름(세우는 중) · 지켜보지 않으면 띠 없음(세우는 중을 보면 곧 지켜본다 — 띠 ⟺ 지켜보기)
    expect(band(dv(idle, 'run 409 busy null', 'svc ok *'))).toEqual({ kind: 'starting', id: '*', done: null, src: 'svc' });
    d = dv(idle, 'run 409 busy null', 'svc ok *', 'tick', 'svc ok -');
    expect(band(d)).toBeNull();
    // W5-2 — 시작 뒤에 보낸 가는 현황은 자동 다시 읽기를 덮고(보내지 않음), 시작 전에 보낸 것은 덮지 않는다(새로 보내 대체)
    d = dv(idle, 'run 202 r9', 'svc 500', 'reloadBase', 'tick', 'svc 500');
    expect(d.outPaths()).toEqual([], '시작 뒤에 보낸 현황이 가는 중');
    d = dv(idle, 'reloadBase', 'run 202 r9', 'svc 500', 'tick', 'svc 500');
    expect(d.outPaths()).toEqual(['base'], '시작 전에 보낸 현황(같은 번호대가 아니다)');
    d = dv(idle, 'run 202 r9', 'svc 500', 'tick', 'svc 500');
    expect(d.outPaths()).toEqual(['base'], '가는 현황이 없음');
  });
});

describe('runBody — 지금 점검 요청 본문(반증 10회차 C4)', () => {
  it('대상을 고른 다시 점검은 targetIds 만 · 전체는 고른 때만 retryStopped: true', () => {
    expect(S.runBody(['a'], true)).toEqual({ targetIds: ['a'] });
    expect(S.runBody(null, false)).toEqual({});
    expect(S.runBody(null, true)).toEqual({ retryStopped: true });
    expect(S.runBody([], true)).toEqual({ retryStopped: true });
    expect(S.runBody(null, 'true')).toEqual({});
  });
});

describe('반증 11회차 W11-1 · W11-4 · W11-6 — 정지 대상 선택을 푸는 때 · 쓰기 오류의 꼴 · 지금 점검 잠금', () => {
  // 반증 12회차 W12-1: 푸는 판정(retryStoppedSpent — 202 만 봄)을 지켜보기 상태 기계의 pick 으로 옮겼다(응답을 잃은 길 · 계약 C8). 같은 뜻을 사건열로 —
  // 202 면 풂 · 시작하지 않음(409 · 503 사유 · 400)은 그대로 · 대상 하나 다시 점검은 무관 · 고르지 않았으면 싣지 않음. 연결 끊김(0)은 이제 '모름' 으로 기다린다(osSecurityWatch (c))
  it('W11-1 선택을 실은 전체 점검이 시작됐을 때(202)만 푼다 — 겹침 · 서비스 없음 · 대상 하나 다시 점검은 그대로(상태 기계 pick 으로 옮김 — W12-1)', () => {
    const on = (...l) => dv('open', 'base ok -', 'svc ok -', 'pick on', ...l).s.pick.on;
    expect(on('run 202 r9')).toBe(false);
    for (const l of ['run 409 busy x9', 'run 409 nt', 'run 503', 'run 400', 'run1 202 r9']) expect(on(l), l).toBe(true);
    expect(on('run 0'), '연결 끊김은 결과를 몰라 남는다(서버가 그 회차를 보이면 풂)').toBe(true);
    expect(dv('open', 'base ok -', 'svc ok -', 'run 202 r9').s.pick.on).toBe(false);
    // 본문 — post 사건이 돌려준 값(이 POST 가 선택 · 표지를 싣나)으로 runBody 를 만든다(메인 결정 2026-12-13 — 표지 clientRef)
    const full = dv('open', 'pick on', 'post'); expect(S.runBody(null, full.s.post.retry, full.s.post.ref)).toEqual({ retryStopped: true, clientRef: 'kitref0001' });
    // (13회차 메인 결정 ①: 표지는 모든 POST 에 — 예전 기대값은 대상 하나 다시 점검 · 선택 없는 전체 점검에 표지가 없었다)
    const one = dv('open', 'pick on', 'post1'); expect(S.runBody(['t1'], one.s.post.retry, one.s.post.ref)).toEqual({ targetIds: ['t1'], clientRef: 'kitref0001' }); expect([one.s.post.retry, one.s.post.ref]).toEqual([false, 'kitref0001']);
    const none = dv('open', 'post'); expect(S.runBody(null, none.s.post.retry, none.s.post.ref)).toEqual({ clientRef: 'kitref0001' });
  });
  it('W12-1 표지(계약 C8 보강) — crypto 로 만든 URL 안전 22자 · 꼴 /^[A-Za-z0-9_-]{8,40}$/ · 매번 다름 · crypto 가 없어도 꼴은 같다 · 꼴이 아니면 본문에 싣지 않는다', () => {
    const refs = new Set(Array.from({ length: 2000 }, () => S.pickRef()));
    expect(refs.size).toBe(2000);
    for (const r of refs) { expect(r).toMatch(S.PICK_REF_RE); expect(r).toHaveLength(22); }
    expect(S.pickRef(null)).toMatch(S.PICK_REF_RE);
    // 주어진 난수원이 실제로 쓰인다(바이트가 모두 0 이면 'AAA…')
    expect(S.pickRef({ getRandomValues: (b) => b.fill(0) })).toBe('A'.repeat(22));
    expect(S.pickRef({ getRandomValues: (b) => b.fill(255) })).toBe('_'.repeat(21) + 'w');
    expect(S.PICK_REF_RE.source).toBe('^[A-Za-z0-9_-]{8,40}$');
    for (const v of ['abc', 'a'.repeat(41), 'abcdefg!', 'abcdefgh ', 12345678, null, undefined]) expect(S.isPickRef(v), String(v)).toBe(false);
    for (const v of ['abcdefgh', 'A_b-1234', 'a'.repeat(40)]) expect(S.isPickRef(v), v).toBe(true);
    expect(S.runBody(null, true, 'bad ref')).toEqual({ retryStopped: true });
    expect(S.runBody(null, true, 'goodref12')).toEqual({ retryStopped: true, clientRef: 'goodref12' });
    // 13회차 메인 결정 ① — 표지는 모든 POST 에(대상 하나 다시 점검 · 선택 없는 전체 점검도) · 꼴이 아니면 어디에도 싣지 않는다
    expect(S.runBody(['t1'], true, 'goodref12')).toEqual({ targetIds: ['t1'], clientRef: 'goodref12' });
    expect(S.runBody(null, false, 'goodref12')).toEqual({ clientRef: 'goodref12' });
    expect(S.runBody(['t1'], false, 'bad ref')).toEqual({ targetIds: ['t1'] });
    expect(S.runBody(null, false, null)).toEqual({});
  });
  it('W12-2 쓰기 결과 — writeOutcome 한 벌: 설정 쓰기는 2xx + ok + 새 판(config.rev 정수)만 성공 · 앞단이 넘긴 응답 · JSON 아닌 2xx · 모양이 다른 2xx 는 모름', () => {
    const cfg = { ok: true, config: { rev: 7 } };
    expect(S.settingsOutcome({ status: 200, data: cfg })).toBe('ok');
    expect(S.settingsOutcome({ status: 200, data: cfg, redirected: true }), '303 → 같은 주소의 GET 설정 본문').toBe('unknown');
    for (const d of [null, {}, { ok: true }, { ok: true, config: {} }, { ok: true, config: { rev: '7' } }, { ok: true, config: { rev: 1.5 } }, []]) expect(S.settingsOutcome({ status: 200, data: d }), JSON.stringify(d)).toBe('unknown');
    expect(S.settingsOutcome({ status: 200, data: { ok: false } })).toBe('refused');
    for (const st of [400, 401, 403, 409, 413, 429]) expect(S.settingsOutcome({ status: st, data: { ok: false } }), String(st)).toBe('refused');
    expect(S.settingsOutcome({ status: 404, data: { ok: false } })).toBe('gone');
    // 5xx(보안 서비스 응답 없음 포함 — 처리 도중이면 저장 뒤일 수 있다) · 답 없음은 모름 · 설치 필요는 부르기 전의 거절(아무것도 쓰지 않음)
    for (const r of [{ status: 503, data: { ok: false, error: 'ossec-unavailable', code: 'timeout' } }, { status: 503, data: null }, { status: 500, data: null }, { status: 502 }, { status: 0, data: null }, null, undefined]) expect(S.settingsOutcome(r), JSON.stringify(r)).toBe('unknown');
    expect(S.settingsOutcome({ status: 503, data: { ok: false, error: 'ossec-not-installed', reason: 'no-unit' } })).toBe('refused');
    expect(S.settingsOutcome({ status: 503, data: { ok: false, error: 'ossec-not-installed' }, redirected: true })).toBe('unknown');
  });
  it('W12-2 지금 점검 결과 — 202 + ok 만 시작 · 409 · 4xx · 포탈이 사유를 붙인 503 은 시작하지 않음 · 답 없음 · 5xx · 사유 없는 503 · 넘긴 응답 · 알아볼 수 없는 2xx 는 모름', () => {
    expect(S.runOutcome({ status: 202, data: { ok: true, started: true, runId: 'r1' } })).toBe('ok');
    expect(S.runOutcome({ status: 202, data: { ok: true }, redirected: true })).toBe('unknown');
    for (const r of [{ status: 202, data: null }, { status: 202, data: {} }, { status: 200, data: { ok: true } }, { status: 201, data: { ok: true } }]) expect(S.runOutcome(r), JSON.stringify(r)).toBe('unknown');
    for (const d of [{ ok: false, error: 'busy', runId: 'r1' }, { ok: false, error: 'busy', runId: null }, { ok: false, error: 'no-targets', skipped: {} }]) expect(S.runOutcome({ status: 409, data: d })).toBe('refused');
    for (const e of ['registry-unreadable', 'guest-settings-unreadable', 'ossec-unavailable', 'ossec-not-installed']) expect(S.runOutcome({ status: 503, data: { ok: false, error: e } }), e).toBe('refused');
    for (const st of [400, 401, 403, 404, 413, 429]) expect(S.runOutcome({ status: st, data: { ok: false } }), String(st)).toBe('refused');
    for (const r of [{ status: 503, data: null }, { status: 503, data: { ok: false } }, { status: 503, data: { error: '' } }, { status: 503, data: { error: 'x' }, redirected: true }, { status: 500, data: { ok: false, error: 'error' } }, { status: 502 }, { status: 504, data: null }, { status: 0, data: null }, null]) {
      expect(S.runOutcome(r), JSON.stringify(r)).toBe('unknown');
    }
  });
  it('W11-4 쓰기 오류 — 401 은 상태를 싣고(글은 읽기와 같은 판정) · 상태 없는 오류(연결 끊김 · 시한)는 본문 없이 0 — 브라우저 영문 글을 싣지 않는다', () => {
    expect(S.writeFailed(Object.assign(new Error('세션이 만료되었습니다.'), { status: 401 }))).toEqual({ status: 401, data: { message: '세션이 만료되었습니다.' } });
    for (const e of [new TypeError('Failed to fetch'), Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }), 'boom', undefined, Object.assign(new Error('x'), { status: '401' }), Object.assign(new Error('x'), { status: 0 })]) {
      expect(S.writeFailed(e), String(e)).toEqual({ status: 0, data: null });
    }
    // 그 꼴의 글 — 읽기의 연결 실패와 같은 글(영문 'Failed to fetch' 가 아님)
    const r = S.writeFailed(new TypeError('Failed to fetch'));
    expect(errorText({ status: r.status, body: r.data })).toBe(NETWORK_ERROR_TEXT);
  });
  it('W11-6 지금 점검 · 정지 대상 선택의 잠금 — 서비스 없음 · 지켜보는 회차 · 보내는 중 하나만 있어도', () => {
    expect(S.runLocked({ down: null, running: false, runBusy: false })).toBe(false);
    expect(S.runLocked({ down: { error: 'ossec-unavailable' }, running: false, runBusy: false })).toBe(true);
    expect(S.runLocked({ down: null, running: true, runBusy: false })).toBe(true);
    expect(S.runLocked({ down: null, running: false, runBusy: true })).toBe(true);
  });
});


describe('반증 13회차 — W13-3 모름 알림(unk) · W13-4 주기 설정 견줌', () => {
  it('W13-3 shownMsg — 모름 알림은 상태 기계 unk 의 번호일 때만 · 서버가 그 표지의 회차를 보이면 확인 글(ok) · 푼 사건이면 그 사실 · 번호가 다르면 notice 규칙', () => {
    const m = { tone: 'warn', seq: 7, text: '응답이 늦거나 연결이 끊겨 점검을 시작했는지 모릅니다 — 다시 읽기로 지금 값을 확인하세요.' };
    expect(S.shownMsg(m, null, { seq: 7, ref: 'kitref0001', seen: null })).toBe(m);
    expect(S.shownMsg(m, null, { seq: 7, ref: 'kitref0001', seen: { released: true } })).toEqual({ tone: 'ok', seq: 7, text: '응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다 — 정지 대상도 다시 시도를 실은 회차라 선택을 풀었습니다.' });
    expect(S.shownMsg(m, null, { seq: 7, ref: 'kitref0001', seen: { released: false } }).text).toBe('응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다.');
    expect(S.shownMsg(m, null, null)).toBeNull('새 POST 가 치운 모름 알림');
    expect(S.shownMsg(m, null, { seq: 8, ref: null, seen: null })).toBeNull('다른 지금 점검의 모름 알림');
    expect(S.shownMsg(m, { seq: 7, kind: 'run', endedAlready: false }, { seq: 8, ref: null, seen: null })).toBe(m, 'notice 번호가 같으면 그 규칙');
  });
  it('W13-3 상태 기계 — 결과 모름이면 unk(그 POST 의 표지 — 모든 POST · 메인 결정 ①) · 그 표지의 회차를 보이면 확인함(선택 해제와는 따로) · 새 POST 가 치움', () => {
    const d = new Drive(); d.do('open', 'base ok -', 'svc ok -', 'pick on', 'run 0');
    expect(d.s.unk).toEqual({ seq: d.s.noticeSeq, ref: 'kitref0001', held: false, seen: null });   // held(반증 14회차 W14-3) — 이 POST 는 선택을 실었다
    d.do('svc ok r5:2!');
    expect([d.s.unk.seen, d.s.pick.on]).toEqual([{ released: true }, false]);
    d.do('post'); expect(d.s.unk).toBeNull();
    // 선택 없는 전체 점검 · 대상 하나 다시 점검도 표지가 있어 그 회차(선택 없음 — '&')가 보이면 확인함 · 남의 회차 · 표지 없는 회차로는 아님
    const n = new Drive(); n.do('open', 'base ok -', 'svc ok -', 'run 0');
    expect(n.s.unk).toEqual({ seq: n.s.noticeSeq, ref: 'kitref0001', held: false, seen: null });
    n.do('svc ok r5:2'); expect(n.s.unk.seen).toBeNull();
    n.do('tick', 'svc ok r5:3%'); expect(n.s.unk.seen).toBeNull();
    n.do('tick', 'svc ok r5:4&'); expect([n.s.unk.seen, n.s.pick.on]).toEqual([{ released: false }, false]);
    const o = new Drive(); o.do('open', 'base ok -', 'svc ok -', 'run1 0'); expect(o.s.unk.ref).toBe('kitref0001');
    o.do('svc ok - Lr8:1& R:r8&'); expect(o.s.unk.seen).toEqual({ released: false });
    // 선택을 고른 채 선택 없는 회차(선택 POST 가 아닌 표지)가 보여도 선택은 풀리지 않는다(선택 해제 증거와 섞지 않음). 이 고정물은 선택을 싣지 않은 대상 하나 다시 점검의
    // 표지인데 서버가 선택을 실었다고 하는 꼴(실제 서버는 본문의 선택만 싣는다 — 닿지 않는 조합) — 알림은 서버 값(carried · 반증 16회차 W16-1)을 말한다(예전 기대값 { released: false })
    const p = new Drive(); p.do('open', 'base ok -', 'svc ok -', 'pick on', 'run1 0', 'svc ok r8:1! R:r8!');
    expect([p.s.unk.seen, p.s.pick.on]).toEqual([{ released: false, carried: true }, true]);
    // 사람이 그 사이 선택을 바꿨으면 풀지 않고(P3) 시작한 사실 · 그 회차가 선택을 실었다는 사실을 확인(반증 16회차 W16-1 — 예전 기대값 { released: false }: 바꾼 선택이
    // 다음 전체 점검에 또 실리는데 그 회차가 정지 대상을 이미 싣고 있다는 사실이 알림에 없었다)
    const t = new Drive(); t.do('open', 'base ok -', 'svc ok -', 'pick on', 'run 0', 'svc 0', 'pick off', 'pick on', 'reload', 'base ok r5:2!');
    expect([t.s.unk.seen, t.s.pick.on]).toEqual([{ released: false, carried: true }, true]);
    expect(S.shownMsg({ tone: 'warn', seq: t.s.unk.seq, text: 'x' }, null, t.s.unk).text).toBe('응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다 — 정지 대상도 다시 시도를 실은 회차입니다(그 회차가 정지 대상도 시도합니다 — 다시 실으면 한 번 더 시도합니다).');
    // 202 · 409 는 결과를 안다 — unk 없음 · 알림 번호는 notice 와 함께 센다(겹치지 않게)
    const k = new Drive(); k.do('open', 'base ok -', 'svc ok -', 'run 0'); const s0 = k.s.unk.seq;
    k.do('svc ok -', 'run 409 nt'); expect(k.s.unk).toBeNull();
    k.do('run 202 r9'); expect(k.s.notice.seq).toBeGreaterThan(s0);
  });
  it('W13-4 schedCompare · schedSameAsSent — 다섯 칸이 모두 같아야 같음 · 견줄 수 없으면 null · 칸 글자는 정수로 읽음', () => {
    const sent = { op: 'schedule', enabled: true, schedule: { weekday: 2, hour: 3 }, concurrency: 4, targetTimeoutSec: 120 };
    const cfg = { rev: 5, enabled: true, schedule: { weekday: 2, hour: 3 }, concurrency: 4, targetTimeoutSec: 120, vcenters: {} };
    expect(S.schedCompare(sent, cfg)).toBe('same');
    for (const [k, v] of [['enabled', false], ['concurrency', 5], ['targetTimeoutSec', 121], ['concurrency', '4']]) expect(S.schedCompare(sent, { ...cfg, [k]: v }), k).toBe('differs');
    expect(S.schedCompare(sent, { ...cfg, schedule: { weekday: 3, hour: 3 } })).toBe('differs');
    expect(S.schedCompare(sent, { ...cfg, schedule: { weekday: 2, hour: 4 } })).toBe('differs');
    for (const [a, b] of [[null, cfg], [sent, null], [sent, { enabled: true }], [sent, { ...cfg, schedule: 'x' }]]) expect(S.schedCompare(a, b)).toBeNull();
    const form = { enabled: true, weekday: 2, hour: 3, concurrency: ' 4 ', targetTimeoutSec: '120' };
    expect(S.schedSameAsSent(form, sent)).toBe(true);
    for (const [k, v] of [['enabled', false], ['weekday', 1], ['hour', 2], ['concurrency', '5'], ['concurrency', '4x'], ['targetTimeoutSec', '']]) expect(S.schedSameAsSent({ ...form, [k]: v }, sent), `${k}=${v}`).toBe(false);
    expect(S.schedSameAsSent(null, sent)).toBe(false);
    expect(S.schedSameAsSent(form, null)).toBe(false);
  });
});

describe('반증 14회차 — W14-2 주기 설정 견줌은 모름 뒤에 보낸 읽기로만 · W14-3 held 요청의 확인 글', () => {
  const sent = { op: 'schedule', enabled: true, schedule: { weekday: 2, hour: 3 }, concurrency: 3, targetTimeoutSec: 120 };
  const cfgNew = { rev: 2, enabled: true, schedule: { weekday: 2, hour: 3 }, concurrency: 3, targetTimeoutSec: 120 };
  const cfgOld = { ...cfgNew, rev: 1, concurrency: 4 };
  it('W14-2 schedSettle — 모름 응답을 받은 때 마지막으로 보낸 읽기(after) 뒤에 보낸 읽기만 견준다 · 그 전에 보낸 읽기(저장보다 먼저 처리됐을 수 있는 옛 값)는 null(기억을 둔다)', () => {
    const u = { req: sent, after: 5 };
    // 저장이 가는 동안 보낸 읽기(#5)가 옛 값으로 닿음 — 견주지 않는다(예전에는 '다릅니다 — 지금 서버 값 4' 를 말하고 기억을 비웠다)
    expect(S.schedSettle(u, 5, cfgOld)).toBeNull();
    expect(S.schedSettle(u, 4, cfgNew)).toBeNull();
    // 그 뒤에 보낸 읽기(#6 ~)는 견준다
    expect(S.schedSettle(u, 6, cfgNew)).toBe('same');
    expect(S.schedSettle(u, 6, cfgOld)).toBe('differs');
    // 기억이 없거나 꼴이 틀리면 견주지 않는다(옛 꼴 — 보낸 값만 든 기억 · 번호를 모름)
    for (const [x, my] of [[null, 6], [sent, 6], [{ req: sent }, 6], [{ req: sent, after: '5' }, 6], [u, null], [u, 6.5]]) expect(S.schedSettle(x, my, cfgNew), JSON.stringify([x, my])).toBeNull();
    // 견줄 수 없는 서버 값이면 그 뒤의 읽기라도 null(schedCompare 그대로)
    expect(S.schedSettle(u, 6, { rev: 2 })).toBeNull();
  });
  it('W14-3 shownMsg — held 요청(결과를 모르는 앞 선택 POST 때문에 선택을 싣지 않음)의 모름 알림이 확인 글로 바뀌어도 \'이 요청에는 … 싣지 않았습니다\' 가 남는다(보낸 때의 일로)', () => {
    const m = { tone: 'warn', seq: 9, text: '응답이 늦거나 연결이 끊겨 점검을 시작했는지 모릅니다 — 다시 읽기로 지금 값을 확인하세요. 이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(앞서 보낸 지금 점검이 그 선택을 실었는지 아직 모름).' };
    const seen = S.shownMsg(m, null, { seq: 9, ref: 'kitref0002', held: true, seen: { released: false } });
    expect(seen).toEqual({ tone: 'ok', seq: 9, text: '응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다. 이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(보낸 때에는 앞서 보낸 지금 점검이 그 선택을 실었는지 몰랐습니다).' });
    // held 가 아니면 예전 글 그대로 · 참스러운 값은 held 가 아니다
    for (const h of [false, undefined, 1, 'true']) expect(S.shownMsg(m, null, { seq: 9, ref: 'kitref0002', held: h, seen: { released: false } }).text, String(h)).toBe('응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다.');
  });
  it('W14-3 상태 기계 — 결과 모름 알림(unk)은 그 POST 의 held 를 든다 · 확인되어도 그대로(화면 글이 그 값을 본다)', () => {
    // 선택 POST 의 결과를 모름 → 다시 누른 전체 점검은 held(선택을 싣지 않음) → 그 결과도 모름 → 그 표지(선택 없음 '&')의 회차가 보이면 확인함 · held 는 남는다
    const d = new Drive(); d.do('open', 'base ok -', 'svc 0', 'pick on', 'run 0', 'svc 0', 'run 0');
    expect([d.trace.at(-2).next.post.held, d.s.unk]).toEqual([true, { seq: d.s.noticeSeq, ref: 'kitref0002', held: true, seen: null }]);
    d.do('svc ok r9:5& R:r9&');
    expect([d.s.unk.seen, d.s.unk.held, d.s.pick.on]).toEqual([{ released: false }, true, true]);
    // 대상 하나 다시 점검 · 선택이 꺼진 전체 점검은 held 가 아니다
    const o = new Drive(); o.do('open', 'base ok -', 'svc ok -', 'pick on', 'run 0', 'svc 0', 'run1 0');
    expect(o.s.unk.held).toBe(false);
  });
});
