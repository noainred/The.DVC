/** 중앙 시계와 PC 시계의 차이 — 중앙이 응답 머리줄 X-Server-Time 에 찍은 시각으로 잰다. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { noteServerTime, serverGapMs } from './serverClock.js';

const res = (at) => ({ status: 200, ok: true, headers: { get: (k) => ({ 'x-server-time': at == null ? null : String(at), date: new Date(T - 3600_000).toUTCString() }[String(k).toLowerCase()] ?? null) }, json: async () => ({}) });
const T = Date.UTC(2026, 11, 25, 13, 0, 0);
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); noteServerTime(res(Date.now())); });

describe('serverClock', () => {
  it('중앙이 앞서면 +, 뒤지면 − · 앞단이 자기 시계로 바꾸는 Date 는 보지 않는다', () => {
    noteServerTime(res(T + 90_000), T); expect(serverGapMs()).toBe(90_000);
    noteServerTime(res(T - 1200_000), T); expect(serverGapMs()).toBe(-1_200_000);
  });
  it('머리줄이 없거나 읽을 수 없으면 직전 값을 그대로 둔다(0 으로 되돌리지 않는다)', () => {
    noteServerTime(res(T + 90_000), T); for (const r of [res(null), res(''), res('어제'), { headers: {} }, {}, null]) noteServerTime(r, T); expect(serverGapMs()).toBe(90_000);
  });
  it('조회 함수 둘 다 응답 머리가 온 순간에 잰다 — 본문을 받는 데 걸린 시간은 들어가지 않는다', async () => {
    const { fetchJson, _pollFetchForTest } = await import('./api.js');
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {} });
    vi.useFakeTimers({ now: T, toFake: ['Date'] });
    for (const call of [() => fetchJson('/x'), () => _pollFetchForTest('/x', {}), () => _pollFetchForTest('/x', {}, undefined, 'W/"1"')]) {
      noteServerTime(res(T), T); expect(serverGapMs()).toBe(0);
      vi.setSystemTime(T); const not = call.toString().includes('W/'); vi.stubGlobal('fetch', async () => ({ ...res(T + 60_000), ...(not ? { status: 304, ok: false } : {}), json: async () => { vi.setSystemTime(T + 9000); return {}; } }));
      await call(); expect(serverGapMs()).toBe(60_000);
    }
  });
});
