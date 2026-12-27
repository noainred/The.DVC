// 미리보기를 끊는 길(WEB3-4) — api.js postJson 이 부르는 쪽의 끊개와 시한을 함께 받는가. 실제 fetch 대신 끊개만 듣는 가짜를 쓴다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { postJson } from '../../api.js';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const hang = () => { const seen = []; const store = { getItem: () => null, setItem: () => {}, removeItem: () => {} }; vi.stubGlobal('localStorage', store); vi.stubGlobal('sessionStorage', store); vi.stubGlobal('fetch', (url, o) => new Promise((ok, no) => { seen.push(o.signal); if (o.signal.aborted) no(o.signal.reason); o.signal.addEventListener('abort', () => no(o.signal.reason)); })); return seen; };
describe('postJson 의 끊개', () => {
  it('부르는 쪽이 끊으면 곧바로 끝난다 — AbortError', async () => { const seen = hang(); const c = new AbortController(); const p = postJson('/x', {}, { timeoutMs: 60_000, signal: c.signal }).catch((e) => e); expect(seen[0].aborted).toBe(false); c.abort(); expect((await p).name).toBe('AbortError'); expect(seen[0].aborted).toBe(true); });
  it('끊개가 있어도 시한은 그대로다 · 끊개가 없으면 예전 그대로', async () => { hang(); const c = new AbortController(); expect((await postJson('/x', {}, { timeoutMs: 20, signal: c.signal }).catch((e) => e)).name).toBe('TimeoutError'); expect((await postJson('/x', {}, { timeoutMs: 20 }).catch((e) => e)).name).toBe('TimeoutError'); });
});
