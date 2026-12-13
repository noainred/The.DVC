// v3.77.0 재반증 r3770i I1 · r3770j(구조 재설계) — **실제 api.js**(sendJsonStatus)에 fetch 만 바꿔 끼워, 보류 쓰기(saveHold · releaseHoldKeys)가
//   응답마다 무엇으로 읽히는지(snapText.holdOutcome — 판정 하나) · 다시 받는지(holdStaleAfter)를 본다.
//   r3770h 는 ‘본문이 객체면 거절’ 로, r3770i 는 ‘ok:false + 사유 글자면 거절’ 로 본문 모양을 추측했다 — 429 { error } · 413 · OTP 403 을 ‘결과 모름’ 으로 읽어
//   창을 닫았고(J1), api.js 가 JSON 이 아닌 400 · 409 를 {} 로 바꿔 changeResult.requireChanged 가 ‘성공’ 으로 읽었다(J4). 이제 상태가 먼저다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { saveHold } from './SnapshotTool.jsx';
import { releaseHoldKeys } from './HoldList.jsx';
import { holdStaleAfter } from './snapText.js';

const FORM = { key: 'va\nva:a', vcenterId: 'va', vmId: 'va:a', days: 30, reason: '이관', expect: { held: false, at: null } };
const KEYS = [{ vcenterId: 'va', vmId: 'va:c', vmName: 'gamma', at: 1 }];
const html = (status) => vi.fn(async () => new Response(`<html><body>${status}</body></html>`, { status, headers: { 'content-type': 'text/html' } }));
const json = (status, body) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() }; };
const fail = (p) => p.then(() => null, (x) => x);
const BOTH = [['저장', () => saveHold(FORM)], ['풀기', () => releaseHoldKeys(KEYS)]];
beforeEach(() => { vi.stubGlobal('localStorage', mem()); vi.stubGlobal('sessionStorage', mem()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('보류 쓰기 결과 — 실제 api.js(sendJsonStatus) 응답마다', () => {
  it('성공은 2xx + { ok:true } 만 — 저장 · 풀기 안내 글', async () => {
    vi.stubGlobal('fetch', json(200, { ok: true, hold: null }));
    expect(await saveHold(FORM)).toMatch(/^30일 보류했습니다/);
    vi.stubGlobal('fetch', json(200, { ok: true, released: 1 }));
    expect(await releaseHoldKeys(KEYS)).toMatch(/^1건의 보류를 풀었습니다/);
  });
  it('J4: 앞단이 JSON 이 아닌 400 · 409 를 주면 거절(성공이 아니다 — 예전 api.js 는 {} 로 바꿔 ‘보류했습니다’) · JSON 이 아닌 200 은 결과 모름', async () => {
    for (const [what, go] of BOTH) {
      for (const st of [400, 409]) {
        vi.stubGlobal('fetch', html(st));
        const e = await fail(go());
        expect(e, `${what} ${st}`).toBeInstanceOf(Error);
        expect([e.holdOutcome, e.status, e.message]).toEqual(['refused', st, `요청이 거절되었습니다(HTTP ${st})`]);
        expect(holdStaleAfter(e)).toBe(false);
      }
      vi.stubGlobal('fetch', html(200));
      const e = await fail(go());
      expect([e?.holdOutcome, e?.message], what).toEqual(['unknown', '응답 본문을 읽지 못했습니다(HTTP 200)']);
      expect(holdStaleAfter(e)).toBe(true);
    }
  });
  it('앞단의 502 · 504 HTML · 서버 공통 오류 처리기 500 · 사유 없는 503 — 서버가 했는지 모른다 → 다시 받는다', async () => {
    for (const [what, go] of BOTH) {
      for (const f of [html(502), html(504), json(500, { ok: false, error: 'internal error' }), json(503, { ok: false, error: 'service unavailable' }), html(503)]) {
        vi.stubGlobal('fetch', f);
        const e = await fail(go());
        expect(e?.holdOutcome, what).toBe('unknown');
        expect(holdStaleAfter(e)).toBe(true);
      }
    }
  });
  it('연결 끊김 · 시한 → 결과 모름 · 409 hold-changed → 판이 바뀜 · 404 → 대상 없음(둘 다 다시 받는다)', async () => {
    for (const [what, go] of BOTH) {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
      let e = await fail(go());
      expect([e?.holdOutcome, e?.message], what).toEqual(['unknown', '응답을 받지 못했습니다(Failed to fetch)']);
      vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('signal timed out', 'TimeoutError'); }));
      expect(holdStaleAfter(await fail(go()))).toBe(true);
      vi.stubGlobal('fetch', json(409, { ok: false, code: 'hold-changed', changed: 1, reason: '다른 관리자가 바꿨습니다' }));
      e = await fail(go());
      expect([e?.holdOutcome, e?.message, holdStaleAfter(e)], what).toEqual(['changed', '다른 관리자가 바꿨습니다', true]);
      vi.stubGlobal('fetch', json(404, { ok: false, reason: '찾을 수 없습니다.' }));
      e = await fail(go());
      expect([e?.holdOutcome, e?.message, holdStaleAfter(e)], what).toEqual(['gone', '찾을 수 없습니다.', true]);   // J3: 풀기 404 도 목록이 옛것
    }
  });
  it('J1: 서버 · 앞단이 받지 않은 거절(400 · 403 · 413 · 429 · OTP 등록 403 · 503 holdsUnreadable) → 다시 받지 않는다 · 사람이 읽을 사유', async () => {
    const cases = [
      [400, { ok: false, reason: '보류 사유를 적어 주세요.' }, '보류 사유를 적어 주세요.'],
      [400, { ok: false, error: 'bad request' }, '요청이 거절되었습니다(HTTP 400 · bad request)'],
      [403, { ok: false, reason: '이 vCenter 는 쓰기 범위 밖입니다.' }, '이 vCenter 는 쓰기 범위 밖입니다.'],
      [403, { error: 'forbidden', requiredRole: ['admin'] }, '권한이 없습니다(HTTP 403 · forbidden)'],
      [403, { error: 'otp_enrollment_required', reason: 'OTP 등록을 마쳐야 포탈을 사용할 수 있습니다.' }, 'OTP 등록을 마쳐야 포탈을 사용할 수 있습니다.'],
      [413, { ok: false, error: 'payload too large' }, '요청 본문이 너무 큽니다(HTTP 413 · payload too large)'],
      [429, { error: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.', retryAfterSec: 3 }, '요청이 너무 많습니다. 잠시 후 다시 시도하세요.'],
      [503, { ok: false, code: 'holdsUnreadable', reason: '보류 목록 파일을 읽지 못해 저장하지 않습니다.' }, '보류 목록 파일을 읽지 못해 저장하지 않습니다.'],
    ];
    for (const [what, go] of BOTH) {
      for (const [st, body, m] of cases) {
        vi.stubGlobal('fetch', json(st, body));
        const e = await fail(go());
        expect([e?.holdOutcome, e?.status, e?.message], `${what} ${st} ${JSON.stringify(body)}`).toEqual(['refused', st, m]);
        expect(holdStaleAfter(e)).toBe(false);
      }
    }
  });
  it('r3770k K1: 성공 모양이 아닌 2xx(같은 주소 GET 목록 { ok:true, holds }) · 앞단이 넘긴(redirected) 응답 → 결과 모름(성공 안내를 만들지 않는다)', async () => {
    for (const [what, go] of BOTH) {
      vi.stubGlobal('fetch', json(200, { ok: true, holds: [], daysMax: 90 }));
      let e = await fail(go());
      expect([e?.holdOutcome, e?.message, holdStaleAfter(e)], what).toEqual(['unknown', '예상하지 못한 응답입니다(HTTP 200)', true]);
      // fetch 는 303 을 따라가며 PUT · POST 를 GET 으로 바꾼다 — Response 의 redirected 는 만들 수 없어 모양만 흉내 낸다
      vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, redirected: true, json: async () => ({ ok: true, hold: null, released: 1 }) })));
      e = await fail(go());
      expect([e?.holdOutcome, e?.message], what).toEqual(['unknown', '요청이 다른 주소로 넘겨졌습니다(HTTP 200)']);
      vi.stubGlobal('fetch', vi.fn(async () => ({ status: 404, redirected: true, json: async () => ({ ok: false, reason: '찾을 수 없습니다.' }) })));
      expect((await fail(go()))?.holdOutcome, what).toBe('unknown');   // 넘겨진 곳의 404 는 ‘대상 없음’ 이 아니다
    }
    vi.stubGlobal('fetch', json(200, { ok: true }));
    expect((await fail(releaseHoldKeys(KEYS)))?.holdOutcome).toBe('unknown');   // 풀기 성공 모양 = released 정수
  });
  it('401 — 세션 끝(인증에서 거절 · 바뀐 것 없음) → 거절', async () => {
    vi.stubGlobal('fetch', json(401, { error: 'unauthorized' }));
    const e = await fail(saveHold(FORM));
    expect([e?.holdOutcome, e?.status, e?.message]).toEqual(['refused', 401, '세션이 만료되었습니다.']);
  });
});
