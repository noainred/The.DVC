// v3.77.0 재반증 r3770i I1 — 실제 api.js(putJson · postJson)가 던지는 오류 모양으로 ‘결과를 모르는가’(snapText.holdStaleAfter)를 본다.
//   r3770h 는 ‘본문이 객체면 서버가 거절(안 바뀜)’ 으로 읽어, 앞단 502 · 504 HTML(api.js 가 빈 본문 {} 을 만든다) · 공통 오류 처리기 500 을 놓쳤다
//   (쓰기 결과를 모르는데 잠그지도 · 다시 받지도 않았다). 반증 에이전트의 재현 시험(fetch 만 바꿔 끼움)을 고친 기대로 옮겼다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { saveHold } from './SnapshotTool.jsx';
import { releaseHoldKeys } from './HoldList.jsx';
import { holdStaleAfter, holdRefused } from './snapText.js';

const FORM = { key: 'va\nva:a', vcenterId: 'va', vmId: 'va:a', days: 30, reason: '이관', expect: { held: false, at: null } };
const KEYS = [{ vcenterId: 'va', vmId: 'va:c', vmName: 'gamma', at: 1 }];
const html = (status) => vi.fn(async () => new Response(`<html><body>${status}</body></html>`, { status, headers: { 'content-type': 'text/html' } }));
const json = (status, body) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() }; };
const fail = (p) => p.then(() => null, (x) => x);
beforeEach(() => { vi.stubGlobal('localStorage', mem()); vi.stubGlobal('sessionStorage', mem()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('결과를 모르는가 — 실제 api.js 오류 모양(r3770i I1)', () => {
  it('앞단(프록시 · 게이트웨이)의 502 · 504 HTML — 서버가 했는지 모른다 → 다시 받는다(저장 · 풀기)', async () => {
    for (const st of [502, 504]) {
      vi.stubGlobal('fetch', html(st));
      const e = await fail(saveHold(FORM));
      expect(e?.status).toBe(st);
      expect(holdStaleAfter(e)).toBe(true);
      vi.stubGlobal('fetch', html(st));
      expect(holdStaleAfter(await fail(releaseHoldKeys(KEYS)))).toBe(true);
    }
  });
  it('서버 공통 오류 처리기의 500(처리 도중 예외 — 쓰기 뒤일 수 있다) → 다시 받는다', async () => {
    vi.stubGlobal('fetch', json(500, { ok: false, error: 'internal error' }));
    const e = await fail(saveHold(FORM));
    expect(e?.status).toBe(500);
    expect(holdStaleAfter(e)).toBe(true);
    vi.stubGlobal('fetch', json(500, { ok: false, error: 'internal error' }));
    expect(holdStaleAfter(await fail(releaseHoldKeys(KEYS)))).toBe(true);
  });
  it('연결 끊김 · 시한 → 다시 받는다 · 409 hold-changed → 다시 받는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(holdStaleAfter(await fail(saveHold(FORM)))).toBe(true);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('signal timed out', 'TimeoutError'); }));
    expect(holdStaleAfter(await fail(saveHold(FORM)))).toBe(true);
    for (const go of [() => saveHold(FORM), () => releaseHoldKeys(KEYS)]) {
      vi.stubGlobal('fetch', json(409, { ok: false, code: 'hold-changed', changed: 1, reason: 'x' }));
      expect(holdStaleAfter(await fail(go()))).toBe(true);
    }
  });
  it('서버가 바꾸지 않았다고 답한 거절(400 · 403 · 404 · 503 holdsUnreadable · 권한 403) → 다시 받지 않는다(저장 · 풀기)', async () => {
    const cases = [[400, { ok: false, reason: 'x' }], [403, { ok: false, reason: 'x' }], [404, { ok: false, reason: 'x' }],
      [503, { ok: false, code: 'holdsUnreadable', reason: 'x' }], [403, { error: 'forbidden', requiredRole: ['admin'] }]];
    for (const go of [() => saveHold(FORM), () => releaseHoldKeys(KEYS)]) {
      for (const [st, body] of cases) {
        vi.stubGlobal('fetch', json(st, body));
        const e = await fail(go());
        expect(e, `${st} ${JSON.stringify(body)}`).toBeTruthy();
        expect(holdRefused(e), `${st} ${JSON.stringify(body)}`).toBe(true);
        expect(holdStaleAfter(e)).toBe(false);
      }
    }
  });
  it('사유 없는 503(업그레이드 · 앞단) → 모른다', async () => {
    vi.stubGlobal('fetch', json(503, { ok: false, error: 'service unavailable' }));
    expect(holdStaleAfter(await fail(saveHold(FORM)))).toBe(true);
  });
});
