// 랙 실장도 12회차(11회차 수정분 반증) 화면 수정의 회귀 — LW12-3 옛 응답에서 '풀리지 않는다' 단정 · LW12-4 주소만 풀리는 곳 안내 ·
//   LW12-6 503 엿보기는 재시도 간격 안에서(늘어난 지연 없음) · LW12-7 시험 공백(content-type 없음 · 대소문자 · 폴링 마지막 시도 · 접은 글 가운데 일치) · X12-2 ledgerBusy 는 일시 오류.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as V from './rackView.js';
import { fetchJson, _pollFetchForTest, retryWaitMs } from '../../api.js';
import { persistent503Body } from '../../components/serviceDownText.js';
import { _resetPerfClient } from '../../perfClient.js';

const sat = (short, sources) => V.saturationText({ short, sources }).text;
const S = (source, vh, oh, vt = 0, ot = 0) => ({ source, values: vh + vt, only: oh + ot, valuesBy: { h: vh, t: vt }, onlyBy: { h: oh, t: ot } });
const OLD = (source, values, only) => ({ source, values, only });   // 종류별 수가 없는 옛 응답

describe('12회차 LW12-3: 옛 응답(합만)에서는 증명될 때만 "한 곳만 꺼서는 풀리지 않는다"', () => {
  it('재현: 그곳만 합 300 = 담지 못한 300 — 한 곳으로 풀릴 수 있다 → 단정하지 않고 알 수 없다고', () => {
    const t = sat({ h: 300, t: 0 }, [OLD('collector:kx', 300, 300), OLD('collector:fy', 600, 0)]);
    expect(t).not.toContain('한 곳만 꺼서는 풀리지 않습니다');
    expect(t).not.toContain('하나만 고장을 고치거나 꺼도 풀립니다');
    expect(t).toContain('종류별 수를 받지 못해 한 곳만 꺼서 풀리는지는 알 수 없습니다');
  });
  it('경계: 모든 곳의 그곳만 합 < 담지 못한 합(299 < 300)이면 풀리지 않는다고 말할 수 있다(같은 값을 함께 보냄)', () => {
    const t = sat({ h: 300, t: 0 }, [OLD('collector:kx', 600, 299), OLD('collector:fy', 600, 0)]);
    expect(t).toContain('한 곳만 꺼서는 풀리지 않습니다 — 같은 값을 여러 수집 서버가 함께 보냅니다.');
  });
  it('둘 다 막혔으면 막힌 종류의 합(주소 200 + 태그 100)과 견준다', () => {
    expect(sat({ h: 200, t: 100 }, [OLD('collector:kx', 900, 250), OLD('collector:fy', 900, 0)])).toContain('한 곳만 꺼서는 풀리지 않습니다');
    expect(sat({ h: 200, t: 100 }, [OLD('collector:kx', 900, 300), OLD('collector:fy', 900, 0)])).toContain('알 수 없습니다');
  });
});

describe('12회차 LW12-4: 둘 다 막혔는데 한 곳이 주소를 다 풀면 — 전체 범위 조회 계정은 열린다고 밝힌다', () => {
  const PART = '다만 수집 서버 ‘kx’ 하나만 고치거나 끄면 주소는 풀려(그곳만 주소 400건 ≥ 350건) 전체 범위 조회 계정은 열립니다 — 범위가 정해진 조회 계정은 태그 50건이 남아 계속 열리지 않습니다.';
  it('재현 K5: 주소 350 · 태그 50 담지 못함 · kx 는 주소만 그곳만 400', () => {
    const t = sat({ h: 350, t: 50 }, [S('collector:kx', 400, 400), S('collector:fy', 500, 0, 60, 0), S('collector:fz', 500, 0, 60, 0)]);
    expect(t).toContain('한 곳만 꺼서는 풀리지 않습니다');
    expect(t).toContain(PART);
    expect(t).toContain('수집 서버 ‘kx’ 주소 400건(그곳만 400), 태그 0건(그곳만 0)');
  });
  it('경계: 그곳만 주소 = 담지 못한 주소이면 열린다(≥) · 하나 모자라면 말하지 않는다', () => {
    expect(sat({ h: 400, t: 50 }, [S('collector:kx', 400, 400), S('collector:fy', 500, 0, 60, 0)])).toContain('주소는 풀려(그곳만 주소 400건 ≥ 400건)');
    expect(sat({ h: 401, t: 50 }, [S('collector:kx', 400, 400), S('collector:fy', 500, 0, 60, 0)])).not.toContain('주소는 풀려');
  });
  it('주소만 막혔거나 한 곳이 둘 다 풀면 이 줄은 없다 · 중앙이면 "중앙 등록부를 고치면"', () => {
    expect(sat({ h: 350, t: 0 }, [S('collector:kx', 400, 400)])).not.toContain('주소는 풀려');
    expect(sat({ h: 350, t: 50 }, [S('collector:kx', 400, 400, 60, 60)])).not.toContain('주소는 풀려');
    expect(sat({ h: 350, t: 50 }, [S('central', 400, 400), S('collector:fy', 500, 0, 60, 0)])).toContain('다만 중앙 등록부를 고치면 주소는 풀려');
  });
  it('주소를 다 푸는 곳이 기여 순 앞 3곳 밖이어도 보내는 곳 목록에 싣는다', () => {
    const t = sat({ h: 350, t: 50 }, [S('collector:a', 2000, 0, 60, 0), S('collector:b', 2000, 0, 60, 0), S('collector:c', 2000, 0, 60, 0), S('collector:kx', 400, 400)]);
    expect(t).toContain('수집 서버 ‘kx’ 주소 400건(그곳만 400)');
    expect(t).toContain('다만 수집 서버 ‘kx’ 하나만');
  });
});

describe('12회차 LW12-5~7 · X12-2: 503 엿보기 — 재시도 간격 안에서 · 표지 판정', () => {
  const origFetch = globalThis.fetch;
  beforeEach(() => {
    _resetPerfClient();
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  });
  afterEach(() => { globalThis.fetch = origFetch; });
  const enc = (o) => new TextEncoder().encode(JSON.stringify(o));
  const stalled = (init) => new ReadableStream({ start(c) { init.signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')), { once: true }); } });
  const late = (o, ms) => new ReadableStream({ start(c) { setTimeout(() => { c.enqueue(enc(o)); c.close(); }, ms); } });
  it('간격 값: 300ms · 600ms(재시도 간격이 곧 엿보기 시한)', () => {
    expect(retryWaitMs(0)).toBe(300); expect(retryWaitMs(1)).toBe(600);
  });
  for (const [name, fn] of [['fetchJson', (o) => fetchJson('/tools/rack', {}, undefined, o)], ['pollFetch', (o) => _pollFetchForTest('/tools/x', {}, undefined, null, o)]]) {
    it(`[LW12-6] ${name}: 본문이 멈춘 일시 503 — 둘째 요청은 재시도 간격(0.3초) 뒤에 간다(엿보기가 지연을 더하지 않는다)`, async () => {
      const at = []; const t0 = Date.now();
      globalThis.fetch = async (url, init) => { at.push(Date.now() - t0); return new Response(stalled(init), { status: 503, headers: { 'content-type': 'application/json' } }); };
      const e = await fn({ timeoutMs: 1200, retries: 1 }).catch((x) => x);
      expect(e.status).toBe(503);
      expect(at.length).toBe(2);
      expect(at[1]).toBeGreaterThanOrEqual(280);
      expect(at[1]).toBeLessThan(500);   // 예전(2초 엿보기) 2.3초
    }, 10000);
    it(`[LW12-7 b] ${name}: 마지막 시도는 엿보지 않는다 — 간격보다 늦게 온 본문도 서버 사유로`, async () => {
      let n = 0;
      globalThis.fetch = async () => { n += 1; return new Response(late({ ok: false, reason: `늦은 사유-${n}` }, 450), { status: 503, headers: { 'content-type': 'application/json' } }); };
      const e = await fn({ timeoutMs: 3000, retries: 0 }).catch((x) => x);
      expect(n).toBe(1); expect(e.message).toBe('늦은 사유-1');
    }, 10000);
    it(`[LW12-7 c · X14] ${name}: content-type 없음 · 대문자 JSON 의 지속 503 → 1번만 요청`, async () => {
      let n = 0;
      globalThis.fetch = async () => { n += 1; return new Response(enc({ ok: false, code: 'maskUnavailable', reason: '못 읽음' }), { status: 503 }); };
      const a = await fn({}).catch((x) => x);
      expect(n).toBe(1); expect(a.message).toBe('못 읽음');
      n = 0;
      globalThis.fetch = async () => { n += 1; return new Response(enc({ ok: false, code: 'maskUnavailable', reason: '못 읽음' }), { status: 503, headers: { 'Content-Type': 'Application/JSON; Charset=UTF-8' } }); };
      await fn({}).catch((x) => x);
      expect(n).toBe(1);
    });
    it(`[LW12-6 타협] ${name}: 지속 503 본문이 첫 간격(0.3초)보다 늦으면 한 번 더 요청하고 둘째 간격(0.6초) 안에서 알아본다 — 요청 2번`, async () => {
      let n = 0;
      globalThis.fetch = async () => { n += 1; return new Response(late({ ok: false, code: 'maskUnavailable', reason: '포화' }, 420), { status: 503, headers: { 'content-type': 'application/json' } }); };
      const e = await fn({}).catch((x) => x);
      expect(n).toBe(2); expect(e.message).toBe('포화');
    }, 10000);
  }
  it('[X12-2] 원장이 바뀌는 중(ledgerBusy) 503 은 일시 오류 — 다시 시도한다', async () => {
    expect(persistent503Body({ ok: false, code: 'ledgerBusy', reason: '랙 원장이 바뀌는 중이라' })).toBe(false);
    let n = 0;
    globalThis.fetch = async () => { n += 1; return n < 3 ? new Response(enc({ ok: false, code: 'ledgerBusy', reason: '바뀌는 중' }), { status: 503, headers: { 'content-type': 'application/json' } }) : new Response(enc({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }); };
    expect(await fetchJson('/tools/rack')).toEqual({ ok: true });
    expect(n).toBe(3);
  }, 10000);
});

describe('12회차 LW12-7 e: 시리얼 검색 — 접은 글의 가운데 일치', () => {
  it("'0001' 은 'ＦＷ０００１２３' 가운데에서도 찾는다 · 'w00' 도", () => {
    const p = { label: 'x', serial: 'ＦＷ０００１２３' };
    expect(V.matchPlace(p, '0001')).toBe(true);
    expect(V.matchPlace(p, 'w00')).toBe(true);
    expect(V.matchPlace(p, '0009')).toBe(false);
  });
});
