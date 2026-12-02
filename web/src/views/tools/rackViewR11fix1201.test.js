// 랙 실장도 11회차(10회차 수정분 반증) 화면 수정의 회귀 — W11-1 포화 안내는 종류(주소 · 태그)마다 견준다 · W11-2 겹침 목록 열쇠 · 남은 수 ·
//   W11-3 검색의 시리얼 비교 키는 통째로만 · T11-1 503 본문은 한 번만 읽힌다(실제 Response) · T11-2 경계 고정 · A11-1 엿보기 시한 · O11-1 폴링도 같은 판정.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as V from './rackView.js';
import { fetchJson, _pollFetchForTest } from '../../api.js';
import { serviceDownKind, persistent503Body } from '../../components/serviceDownText.js';
import { _resetPerfClient } from '../../perfClient.js';

const sat = (short, sources, sourcesFor = short) => V.saturationText({ short, sources, sourcesFor }).text;   // 13회차 W13-4: 새 서버는 출처를 고른 담지 못한 수(sourcesFor)를 함께 준다
// 종류별 수를 가진 보내는 곳(서버 materialSources 꼴)
const S = (source, vh, oh, vt = 0, ot = 0) => ({ source, values: vh + vt, only: oh + ot, valuesBy: { h: vh, t: vt }, onlyBy: { h: oh, t: ot } });

describe('11회차 W11-1: 포화 안내 — 막힌 종류마다 견준다', () => {
  it('K1 재현: 주소가 막혔는데 그곳만 보내는 값의 합(주소 200 + 태그 200)이 담지 못한 수(300)를 넘는 곳을 "하나만 꺼도 풀린다" 고 하지 않는다', () => {
    const t = sat({ h: 300, t: 0 }, [S('collector:fy', 600, 0), S('collector:fz', 600, 0), S('collector:kx', 200, 200, 200, 200)]);
    expect(t).not.toContain('하나만 고장을 고치거나 꺼도 풀립니다');
    expect(t).toContain('수집 서버 ‘kx’ 주소 200건(그곳만 200)');
    expect(t).toContain('한 곳만 꺼서는 풀리지 않습니다');
    expect(t).toContain('(가림 재료 주소 300건을 담지 못함 — 503)');
  });
  it('K2 재현: 태그만 막혔으면 주소만 보내는 곳은 원인이 아니다(싣지도 않는다)', () => {
    const t = sat({ h: 0, t: 200 }, [S('collector:kx', 400, 400), S('collector:fy', 0, 0, 700, 0), S('collector:fz', 0, 0, 700, 0)]);
    expect(t).not.toContain('‘kx’');
    expect(t).toContain('수집 서버 ‘fy’ 태그 700건(그곳만 0) · 수집 서버 ‘fz’ 태그 700건(그곳만 0).');
    expect(t).toMatch(/^범위가 정해진 조회 계정의/);
  });
  it('[T11-2 W01] 경계: 그곳만 보내는 수 = 담지 못한 수이면 풀린다(≥)', () => {
    const t = sat({ h: 300, t: 0 }, [S('collector:big', 900, 0), S('collector:big2', 900, 0), S('collector:x', 300, 300)]);
    expect(t).toContain('수집 서버 ‘x’ 하나만 고장을 고치거나 꺼도 풀립니다(그곳만 보내는 값이 담지 못한 수 이상 — 주소 300건 ≥ 300건)');
    const u = sat({ h: 301, t: 0 }, [S('collector:big', 900, 0), S('collector:big2', 900, 0), S('collector:x', 300, 300)]);
    expect(u).not.toContain('하나만 고장을 고치거나 꺼도 풀립니다');
    expect(u).toContain('한 곳만 꺼서는 풀리지 않습니다');
  });
  it('[T11-2 W05] 근거 수는 "그곳만" 수(values 가 아니다)', () => {
    const t = sat({ h: 50, t: 0 }, [S('collector:e', 700, 80)]);
    expect(t).toContain('주소 80건 ≥ 50건');
    expect(t).not.toContain('주소 700건 ≥');
  });
  it('둘 다 막혔으면 두 종류 모두 넘어야 "하나만" — 한 종류만 넘으면 아니다', () => {
    expect(sat({ h: 10, t: 10 }, [S('collector:a', 50, 50, 5, 5)])).not.toContain('하나만 고장을');
    const t = sat({ h: 10, t: 10 }, [S('collector:a', 50, 50, 20, 20)]);
    expect(t).toContain('수집 서버 ‘a’ 하나만 고장을 고치거나 꺼도 풀립니다(그곳만 보내는 값이 담지 못한 수 이상 — 주소 50건 ≥ 10건, 태그 20건 ≥ 10건)');
    expect(t).toContain('(가림 재료 주소 10건 · 태그 10건을 담지 못함 — 503)');
    expect(t).toContain('수집 서버 ‘a’ 주소 50건(그곳만 50), 태그 20건(그곳만 20)');
  });
  it('막힌 종류의 기여 순으로 앞 3곳 — 다른 종류를 많이 보내는 곳이 원인을 밀어내지 않는다 · 앞 3곳 밖의 "충분한 곳" 은 덧붙인다', () => {
    const t = sat({ h: 5, t: 0 }, [S('collector:tagger', 1, 0, 9000, 9000), S('collector:a', 300, 0), S('collector:b', 200, 0), S('collector:c', 100, 0), S('collector:d', 6, 6)]);
    expect(t).toContain('보내는 곳: 수집 서버 ‘a’ 주소 300건(그곳만 0) · 수집 서버 ‘b’ 주소 200건(그곳만 0) · 수집 서버 ‘c’ 주소 100건(그곳만 0) · 수집 서버 ‘d’ 주소 6건(그곳만 6).');
    expect(t).not.toContain('‘tagger’');
    expect(t).toContain('수집 서버 ‘d’ 하나만');
  });
  it('종류별 수가 없는 응답(옛 서버)에는 "하나만 꺼도 풀린다" 고 단정하지 않는다', () => {
    const t = sat({ h: 5, t: 0 }, [{ source: 'collector:x', values: 900, only: 900 }]);
    expect(t).not.toContain('하나만');
    expect(t).toContain('수집 서버 ‘x’ 900건(그곳만 900)');
    expect(t).toContain('보내는 값이 많은 곳부터');
  });
  it('[W04] 중앙 등록부는 "함께 보냄" 으로 세지 않는다 · 중앙만 충분하면 등록부를 고친다', () => {
    expect(sat({ h: 10, t: 0 }, [S('central', 900, 0), S('collector:a', 5, 5)])).not.toContain('함께 보냅니다');
    expect(sat({ h: 10, t: 0 }, [S('central', 900, 900)])).toContain('중앙 등록부에 잘못 들어간 주소 · 태그를 고치면 풀립니다');
  });
});

describe('11회차 W11-3: 검색의 시리얼 비교 키는 통째로만(부분 일치는 폭 · 보이지 않는 글자만 접은 글로)', () => {
  it('주소 · 날짜 · 포트 · U 위치 검색어가 그 숫자열을 시리얼에 가진 무관한 장비를 강조하지 않는다(재현 6꼴)', () => {
    for (const [serial, q] of [['SN10001ABC', '10.0.0.1'], ['CZJ1020304', '10.20.30'], ['JP202411XX', '2024-11'], ['7XU12K3', 'U-12'], ['ABR740Q9', 'r7-40'], ['Q8443Z1', ':8443']]) {
      expect(V.matchPlace({ serial, label: 'x' }, q), `${serial} ← ${q}`).toBe(false);
    }
  });
  it('[T11-2 M01 · M02] 3자 키 통째 일치는 찾는다 · 키 부분 일치는 쓰지 않는다 · 접은 글 부분 일치는 찾는다', () => {
    expect(V.matchPlace({ serial: 'ABC' }, 'a.b.c')).toBe(true);
    expect(V.matchPlace({ serial: 'AB' }, 'a.b')).toBe(false);
    expect(V.matchPlace({ serial: 'FW000123' }, 'fw-0001')).toBe(false);   // 키 'fw0001' 은 'fw000123' 의 앞부분이지만 통째가 아니다
    expect(V.matchPlace({ serial: 'FW000123' }, 'fw-000-123')).toBe(true);
    expect(V.matchPlace({ serial: 'ＦＷ０００１２３' }, 'fw0001')).toBe(true);   // 폭만 다른 옛 값은 부분으로도
    expect(V.matchPlace({ extraSerials: ['SRV\u200b0042-B'] }, 'srv0042')).toBe(true);
    expect(V.serialFold('Ｆｗ:00\u00ad01')).toBe('fw:0001');
  });
});

describe('11회차 W11-2 · S11-5: 겹친 시리얼 상대 목록', () => {
  it('같은 위치 글이 둘이어도 열쇠가 겹치지 않는다 · 순서는 자료 그대로', () => {
    const r = V.serialDupList({ serialDupWith: ['A1 · U3 · twin', 'A1 · U3 · twin', 'B1 · U9 · x'] });
    expect(r.items.map((d) => d.text)).toEqual(['A1 · U3 · twin', 'A1 · U3 · twin', 'B1 · U9 · x']);
    expect(new Set(r.items.map((d) => d.key)).size).toBe(3);
    expect(r.more).toBe('');
  });
  it('남은 수가 있으면 알린다(위치를 다 싣지 못함) · 글이 아닌 값은 뺀다 · 없으면 null', () => {
    expect(V.serialDupList({ serialDupWith: ['a', 7, null], serialDupMore: 1234 })).toEqual({ items: [{ key: '0:a', text: 'a' }], more: '그 밖에 1,234곳 더(위치는 다 싣지 않았습니다 — 검색 칸에 시리얼을 넣어 찾으세요)' });
    expect(V.serialDupList({ serialDupWith: [], serialDupMore: 3 }).more).toContain('3곳 더');
    expect(V.serialDupList({ serialDupWith: [] })).toBe(null);
    expect(V.serialDupList({ serialDupMore: -1 })).toBe(null);
    expect(V.serialDupList(null)).toBe(null);
  });
});

describe('11회차 T11-1 · A11-1 · O11-1: 503 본문 — 실제 Response(한 번만 읽힌다) · 엿보기 시한 · 폴링도 같은 판정', () => {
  const origFetch = globalThis.fetch;
  beforeEach(() => {
    _resetPerfClient();
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  });
  afterEach(() => { globalThis.fetch = origFetch; });
  // 서버는 지속 503 에 머리(X-Portal-Retry: no)를 단다(server/src/util/persistent503.js — 13회차 W13-2 구조 재설계) — 시험 응답도 같은 규칙으로
  const json503 = (body) => new Response(JSON.stringify(body), { status: 503, headers: { 'content-type': 'application/json; charset=utf-8', ...(persistent503Body(body) ? { 'X-Portal-Retry': 'no' } : {}) } });
  it('지속 503(maskUnavailable) → 요청 1번 · 메시지는 서버 사유 · 업그레이드 안내(gateway)로 바꾸지 않는다', async () => {
    let n = 0;
    globalThis.fetch = async () => { n += 1; return json503({ ok: false, code: 'maskUnavailable', reason: '가림 재료가 상한을 넘어 지금은 조회 계정에 원장을 보여 줄 수 없습니다' }); };
    const e = await fetchJson('/tools/rack').catch((x) => x);
    expect(n).toBe(1);
    expect(e.message).toBe('가림 재료가 상한을 넘어 지금은 조회 계정에 원장을 보여 줄 수 없습니다');
    expect(serviceDownKind(e.message, e)).toBe(null);
  });
  it('표지 없는 503 → 3번 요청 · 마지막 응답의 사유를 그대로(엿본 본문을 다시 읽지 않는다)', async () => {
    let n = 0;
    globalThis.fetch = async () => { n += 1; return json503({ ok: false, reason: `busy-${n}` }); };
    const e = await fetchJson('/tools/rack').catch((x) => x);
    expect(n).toBe(3);
    expect(e.message).toBe('busy-3');
    expect(e.status).toBe(503);
  }, 10000);
  it('JSON 이 아닌 503(프록시 안내 글)은 엿보지 않고 다시 시도 · 경로 문구', async () => {
    let n = 0;
    globalThis.fetch = async () => { n += 1; return new Response('<html>busy</html>', { status: 503, headers: { 'content-type': 'text/html' } }); };
    const e = await fetchJson('/tools/rack').catch((x) => x);
    expect(n).toBe(3);
    expect(e.message).toBe('/tools/rack -> 503');
    expect(serviceDownKind(e.message, e)).toBe('gateway');
  }, 10000);
  it('[A11-1] 머리만 오고 본문이 멈춘 503 — 재시도 판단은 본문을 기다리지 않는다(시도마다 요청 시한까지 기다리지 않는다)', async () => {
    let n = 0;
    globalThis.fetch = async (url, init) => {
      n += 1;
      const stream = new ReadableStream({ start(c) { init.signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')), { once: true }); } });
      return new Response(stream, { status: 503, headers: { 'content-type': 'application/json' } });
    };
    const t0 = Date.now();
    const e = await fetchJson('/tools/rack', {}, undefined, { timeoutMs: 1500, retries: 1 }).catch((x) => x);
    const ms = Date.now() - t0;
    expect(n).toBe(2);
    expect(e.status).toBe(503);
    // 재시도 판단은 머리로(13회차 — 본문을 읽지 않는다) · 간격 0.3 + 마지막 시도 요청 시한 1.5 ≈ 1.8초(시한까지 기다리면 1.5 + 0.3 + 1.5 = 3.3초)
    expect(ms).toBeLessThan(2600);
  }, 10000);
  it('[A03] 마지막 시도는 엿보지 않는다 — 본문이 엿보기 시한보다 늦게 와도 요청 시한 안이면 서버 사유를 보인다', async () => {
    let n = 0;
    globalThis.fetch = async () => {
      n += 1;
      const body = JSON.stringify({ ok: false, reason: `늦게 온 사유-${n}` });
      const stream = new ReadableStream({ start(c) { setTimeout(() => { c.enqueue(new TextEncoder().encode(body)); c.close(); }, 450); } });
      return new Response(stream, { status: 503, headers: { 'content-type': 'application/json' } });
    };
    const e = await fetchJson('/tools/rack', {}, undefined, { timeoutMs: 3000, retries: 0 }).catch((x) => x);
    expect(n).toBe(1);
    expect(e.message).toBe('늦게 온 사유-1');
  }, 10000);
  it('[O11-1] 폴링 조회도 지속 503 은 다시 요청하지 않는다 · 표지 없는 503 은 다시 시도', async () => {
    let n = 0;
    globalThis.fetch = async () => { n += 1; return json503({ ok: false, reason: 'registryUnreadable', detail: '등록부 파일을 읽지 못했습니다' }); };
    const e = await _pollFetchForTest('/tools/x', {}, undefined, null).catch((x) => x);
    expect(n).toBe(1);
    expect(e.message).toBe('등록부 파일을 읽지 못했습니다');
    n = 0;
    globalThis.fetch = async () => { n += 1; return json503({ ok: false, reason: `busy-${n}` }); };
    const f = await _pollFetchForTest('/tools/x', {}, undefined, null).catch((x) => x);
    expect(n).toBe(3);
    expect(f.message).toBe('busy-3');
  }, 10000);
});
