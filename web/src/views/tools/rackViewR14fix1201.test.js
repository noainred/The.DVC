// 랙 실장도 14회차(13회차 수정분 반증) 웹 시험 보강 — T14-2: 13회차 W13-1 · W13-5 의 '그곳만' 기준과 W13-2 의 상태 검사를 고정한다
//   (14회차 변이 X14 · X16 · X13 · X01 이 13회차 시험을 통과했다 — 시험 자료가 모두 보내는 수 = 그곳만 수였다).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as V from './rackView.js';
import { fetchJson, _pollFetchForTest } from '../../api.js';
import { _resetPerfClient } from '../../perfClient.js';

const S = (source, vh, oh, vt = 0, ot = 0) => ({ source, values: vh + vt, only: oh + ot, valuesBy: { h: vh, t: vt }, onlyBy: { h: oh, t: ot } });
const sat = (short, sources, sourcesFor = short) => V.saturationText({ short, sources, sourcesFor }).text;

describe('14회차 T14-2: 주소만 푸는 곳의 남는 태그 · 고르기는 "그곳만" 기준', () => {
  it('그곳이 태그 30건을 보내고 그중 10건만 혼자 보내면 남는 태그는 80 − 10 = 70(보내는 수 30 으로 빼면 50 — 틀림)', () => {
    const t = sat({ h: 350, t: 80 }, [S('collector:kx', 400, 400, 30, 10), S('collector:ty', 0, 0, 100, 0), S('collector:fy', 450, 0, 450, 0), S('collector:fz', 450, 0, 450, 0)]);
    expect(t).toContain('범위가 정해진 조회 계정은 태그 70건이 남아 계속 열리지 않습니다.');
    expect(t).not.toContain('태그 50건이 남아');
  });
  it('보내는 수 순서와 그곳만 순서가 엇갈리면 그곳만이 큰 쪽을 가리킨다(보내는 500 · 그곳만 360 vs 보내는 400 · 그곳만 390)', () => {
    const t = sat({ h: 350, t: 50 }, [S('collector:a', 2000, 0, 60, 0), S('collector:b', 2000, 0, 60, 0), S('collector:c', 2000, 0, 60, 0), S('collector:wide', 500, 360), S('collector:narrow', 400, 390)]);
    expect(t).toContain('다만 수집 서버 ‘narrow’ 하나만');
    expect(t).toContain('그곳만 주소 390건 ≥ 350건');
    expect(t).not.toContain('‘wide’ 하나만');
  });
  it('중앙 등록부뿐이면 sourcesFor 가 달라도 "알 수 없어" 가 아니라 등록부를 고치라고 한다', () => {
    for (const sf of [undefined, { h: 1, t: 0 }]) {
      const t = V.saturationText({ short: { h: 450, t: 0 }, sources: [S('central', 500, 100)], sourcesFor: sf }).text;
      expect(t, JSON.stringify(sf)).toContain('중앙 등록부에 잘못 들어간 주소 · 태그를 고친 뒤');
      expect(t, JSON.stringify(sf)).not.toContain('알 수 없어');
    }
  });
});

describe('15회차 T15-2: sourcesFor 가 응답의 담지 못한 수와 다르면(크거나 작거나) 단정하지 않는다', () => {
  const SRC = [S('collector:a', 500, 0), S('collector:b', 500, 0), S('collector:c', 500, 0)];
  for (const sf of [{ h: 451, t: 0 }, { h: 450, t: 1 }, { h: 449, t: 0 }, { h: 900, t: 0 }]) {
    it(`sourcesFor ${JSON.stringify(sf)} · short { h: 450, t: 0 } → '알 수 없어'`, () => {
      const t = V.saturationText({ short: { h: 450, t: 0 }, sources: SRC, sourcesFor: sf }).text;
      expect(t).not.toContain('한 곳만 꺼서는 풀리지 않습니다');
      expect(t).toContain('보내는 곳 목록이 판정에 충분한지 알 수 없어');
    });
  }
});

describe('14회차 T14-2: 지속 표지 머리는 503 에서만', () => {
  const origFetch = globalThis.fetch;
  beforeEach(() => {
    _resetPerfClient();
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  });
  afterEach(() => { globalThis.fetch = origFetch; });
  const enc = (o) => new TextEncoder().encode(JSON.stringify(o));
  for (const [name, fn] of [['fetchJson', (o) => fetchJson('/tools/rack', {}, undefined, o)], ['pollFetch', (o) => _pollFetchForTest('/tools/x', {}, undefined, null, o)]]) {
    for (const st of [500, 502, 504]) {
      it(`${name}: ${st} + X-Portal-Retry: no 는 머리를 보지 않고 일시 오류로 다시 시도한다(3번)`, async () => {
        let n = 0;
        globalThis.fetch = async () => { n += 1; return new Response(enc({ ok: false, reason: `bad-${n}` }), { status: st, headers: { 'content-type': 'application/json', 'X-Portal-Retry': 'no' } }); };
        const e = await fn({}).catch((x) => x);
        expect(n).toBe(3); expect(e.status).toBe(st);
      }, 10000);
    }
  }
});
