// 랙 실장도 13회차(12회차 수정분 반증) 화면 수정의 회귀 —
//   W13-1 '다만' 줄의 남는 태그 수 · W13-4 '한 곳만 꺼서는 풀리지 않습니다' 는 서버가 판정에 충분한 목록을 줬을 때만(`sourcesFor`) ·
//   W13-5 같은 곳을 두 번 싣지 않음 · 주소만 푸는 곳이 여럿이면 가장 많이 푸는 곳 ·
//   W13-2 · W13-3(구조 재설계) 503 재시도는 응답 머리(X-Portal-Retry: no)로 — 늦은 지속 본문도 1번 · 일시 503 은 간격을 지킨다 · 읽지 않을 본문은 버린다.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as V from './rackView.js';
import { fetchJson, _pollFetchForTest } from '../../api.js';
import { _resetPerfClient } from '../../perfClient.js';

const S = (source, vh, oh, vt = 0, ot = 0) => ({ source, values: vh + vt, only: oh + ot, valuesBy: { h: vh, t: vt }, onlyBy: { h: oh, t: ot } });
const OLD = (source, values, only) => ({ source, values, only });
const sat = (short, sources, sourcesFor = short) => V.saturationText({ short, sources, sourcesFor }).text;
const count = (t, s) => t.split(s).length - 1;

describe('13회차 W13-1 · W13-5: 주소만 푸는 곳 — 남는 태그 수 · 한 번만 싣기 · 가장 많이 푸는 곳', () => {
  it('재현 K5b: 그곳이 태그도 혼자 보내면 남는 태그 = 담지 못한 태그 − 그곳만 태그(80 − 30 = 50)', () => {
    const t = sat({ h: 350, t: 80 }, [S('collector:kx', 400, 400, 30, 30), S('collector:ty', 0, 0, 100, 0), S('collector:fy', 450, 0, 450, 0), S('collector:fz', 450, 0, 450, 0)]);
    expect(t).toContain('범위가 정해진 조회 계정은 태그 50건이 남아 계속 열리지 않습니다.');
    expect(t).not.toContain('태그 80건이 남아');
    expect(count(t, '수집 서버 ‘kx’ 주소 400건(그곳만 400)'), '이미 앞 3곳에 든 곳은 다시 싣지 않는다').toBe(1);
  });
  it('그곳만 태그가 0 이면 담지 못한 태그 그대로(12회차 K5)', () => {
    expect(sat({ h: 350, t: 50 }, [S('collector:kx', 400, 400), S('collector:fy', 500, 0, 60, 0), S('collector:fz', 500, 0, 60, 0)])).toContain('태그 50건이 남아');
  });
  it('주소만 푸는 곳이 둘(그곳만 400 · 380)이면 400 쪽을 가리킨다 · 앞 3곳 밖이어도 한 번만', () => {
    const t = sat({ h: 350, t: 50 }, [S('collector:a', 2000, 0, 60, 0), S('collector:b', 2000, 0, 60, 0), S('collector:c', 2000, 0, 60, 0), S('collector:k380', 380, 380), S('collector:k400', 400, 400)]);
    expect(t).toContain('다만 수집 서버 ‘k400’ 하나만');
    expect(count(t, '수집 서버 ‘k400’ 주소 400건')).toBe(1);
    expect(t).not.toContain('‘k380’ 하나만');
  });
});

describe('13회차 W13-4: "한 곳만 꺼서는 풀리지 않습니다" 는 판정에 충분한 목록일 때만', () => {
  const SRC = [S('collector:a', 500, 0), S('collector:b', 500, 0), S('collector:c', 500, 0)];
  it('sourcesFor = 이 담지 못한 수 → 단정한다(서버가 하나만 푸는 곳을 순위와 무관하게 실었다)', () => {
    expect(sat({ h: 450, t: 0 }, SRC)).toContain('한 곳만 꺼서는 풀리지 않습니다 — 같은 값을 여러 수집 서버가 함께 보냅니다.');
  });
  it('재현 K6/K15: sourcesFor 가 없거나 다르면(옛 서버 · 그 사이 바뀜) 단정하지 않고 알 수 없다고', () => {
    for (const sf of [undefined, null, { h: 449, t: 0 }, { h: 450 }, { h: '450', t: 0 }]) {
      const t = V.saturationText({ short: { h: 450, t: 0 }, sources: SRC, sourcesFor: sf }).text;
      expect(t, JSON.stringify(sf)).not.toContain('한 곳만 꺼서는 풀리지 않습니다');
      expect(t, JSON.stringify(sf)).toContain('보내는 곳 목록이 판정에 충분한지 알 수 없어 한 곳만 꺼서 풀리는지는 알 수 없습니다');
    }
  });
  it('하나만 푸는 곳이 목록에 있으면 sourcesFor 와 무관하게 그곳을 말한다(긍정은 목록 안의 증거로 충분)', () => {
    const t = V.saturationText({ short: { h: 450, t: 0 }, sources: [...SRC, S('collector:x', 450, 450)] }).text;
    expect(t).toContain('수집 서버 ‘x’ 하나만 고장을 고치거나 꺼도 풀립니다');
  });
  it('주소만 푸는 곳(다만 …)은 긍정이라 sourcesFor 없이도 말한다 · 못 푼다는 단정은 하지 않는다', () => {
    const t = V.saturationText({ short: { h: 350, t: 50 }, sources: [S('collector:kx', 400, 400), S('collector:fy', 500, 0, 60, 0), S('collector:fz', 500, 0, 60, 0)] }).text;
    expect(t).toContain('다만 수집 서버 ‘kx’ 하나만');
    expect(t).not.toContain('한 곳만 꺼서는 풀리지 않습니다');
  });
  it('옛 응답(합만)은 목록이 꽉 차면(10곳) 잘렸을 수 있어 단정하지 않는다 · 10곳 미만이면 예전처럼', () => {
    const ten = Array.from({ length: 10 }, (_, i) => OLD(`collector:o${i}`, 600, 0));
    expect(sat({ h: 300, t: 0 }, ten)).not.toContain('한 곳만 꺼서는 풀리지 않습니다');
    expect(sat({ h: 300, t: 0 }, ten.slice(0, 9))).toContain('한 곳만 꺼서는 풀리지 않습니다');
  });
});

describe('13회차 W13-2 · W13-3: 503 재시도는 응답 머리로(구조 재설계)', () => {
  const origFetch = globalThis.fetch;
  beforeEach(() => {
    _resetPerfClient();
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  });
  afterEach(() => { globalThis.fetch = origFetch; });
  const enc = (o) => new TextEncoder().encode(JSON.stringify(o));
  const late = (o, ms) => new ReadableStream({ start(c) { setTimeout(() => { c.enqueue(enc(o)); c.close(); }, ms); } });
  const P = { 'content-type': 'application/json', 'X-Portal-Retry': 'no' };
  for (const [name, fn] of [['fetchJson', (o) => fetchJson('/tools/rack', {}, undefined, o)], ['pollFetch', (o) => _pollFetchForTest('/tools/x', {}, undefined, null, o)]]) {
    for (const d of [420, 900, 1500]) {
      it(`[W13-2] ${name}: 지속 503 본문이 ${d}ms 늦어도 요청 1번 · 오류는 본문이 온 직후(12회차는 2~3번)`, async () => {
        let n = 0; const t0 = Date.now();
        globalThis.fetch = async () => { n += 1; return new Response(late({ ok: false, code: 'maskUnavailable', reason: '포화' }, d), { status: 503, headers: P }); };
        const e = await fn({ timeoutMs: 5000 }).catch((x) => x);
        const ms = Date.now() - t0;
        expect(n).toBe(1); expect(e.message).toBe('포화'); expect(e.status).toBe(503);
        expect(ms).toBeGreaterThanOrEqual(d - 20); expect(ms).toBeLessThan(d + 250);
      }, 10000);
    }
    it(`[W13-5 A02] ${name}: 본문이 바로 오는 지속 503 — 간격을 쉬지 않고 곧바로 알린다(< 100ms)`, async () => {
      let n = 0; const t0 = Date.now();
      globalThis.fetch = async () => { n += 1; return new Response(enc({ ok: false, reason: 'registryUnreadable', detail: '등록부를 못 읽음' }), { status: 503, headers: P }); };
      await fn({}).catch((x) => x);
      expect(n).toBe(1); expect(Date.now() - t0).toBeLessThan(100);
    });
    for (const body of [{ ok: false, reason: 'busy' }, { ok: false, code: 'ledgerBusy', reason: '바뀌는 중' }]) {
      it(`[W13-3] ${name}: 본문이 바로 오는 일시 503(${body.code || '표지 없음'}) — 둘째 요청 ≥ 0.28초 · 셋째 ≥ 둘째 + 0.58초`, async () => {
        const at = []; const t0 = Date.now();
        globalThis.fetch = async () => { at.push(Date.now() - t0); return new Response(enc(body), { status: 503, headers: { 'content-type': 'application/json' } }); };
        const e = await fn({}).catch((x) => x);
        expect(e.status).toBe(503);
        expect(at.length).toBe(3);
        expect(at[1]).toBeGreaterThanOrEqual(280);
        expect(at[2] - at[1]).toBeGreaterThanOrEqual(580);
      }, 10000);
    }
    it(`[W13-2] ${name}: 머리 없는 지속 본문은 일시 오류로 다시 시도한다(본문을 엿보지 않는다 — 서버 미들웨어가 머리를 단다)`, async () => {
      let n = 0;
      globalThis.fetch = async () => { n += 1; return new Response(enc({ ok: false, code: 'maskUnavailable', reason: `포화-${n}` }), { status: 503, headers: { 'content-type': 'application/json' } }); };
      const e = await fn({}).catch((x) => x);
      expect(n).toBe(3); expect(e.message).toBe('포화-3');
    }, 10000);
    it(`[W13-2] ${name}: 다시 시도할 503 의 본문은 읽지 않고 버린다(연결을 요청 시한까지 붙잡지 않게)`, async () => {
      let cancelled = 0; let n = 0;
      globalThis.fetch = async () => {
        n += 1;
        const body = n < 3 ? new ReadableStream({ start() {}, cancel() { cancelled += 1; } }) : enc({ ok: false, reason: 'last' });
        return new Response(body, { status: 503, headers: { 'content-type': 'application/json' } });
      };
      const e = await fn({ timeoutMs: 3000 }).catch((x) => x);
      expect(n).toBe(3); expect(cancelled).toBe(2); expect(e.message).toBe('last');
    }, 10000);
  }
});
