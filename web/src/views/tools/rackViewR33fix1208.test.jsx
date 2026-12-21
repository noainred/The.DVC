// 랙 실장도 33회차 R33S-1(보통 · 그 전부터) 화면 몫의 회귀 — 원장 시리얼 기록(장비 시리얼 칸에 한 번 들어간 값 — 장비를 고치거나 빼도 남아
//   전 법인 조회 계정의 글을 가린다)을 기록 관리에서 보고 고를 수 있게 했다(서버 `GET mask-seen` 의 `serials` · 연산 `mask.forget` 의 종류 's').
//   · 표의 행 = 주소 · 태그(오래된 순) + 원장 시리얼(값 순 · 들어간 법인 · 처음 본 때 없음) — `seenRowsOf`
//   · 머리 줄 = 지금 쓰이지 않는 기록 수(종류별 · 못 읽은 수는 '—') · 앞 N건만 안내 · 원장 시리얼을 판정하지 못했으면 그 몫만 안내 — `seenSummaryOf`
//   · 지운 뒤 목록 = 보낸 값을 두 목록 모두에서 빼고 수를 줄인다 — `seenAfterForget`(예전엔 주소 · 태그 목록만 봤다)
//   서버 동작은 `server/test/rackR33fix1208.test.js`.
import { describe, it, expect } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import * as V from './rackView.js';
import { SeenRecordsView } from './RackMaskCensus.jsx';

const CENSUS = fs.readFileSync(new URL('./RackMaskCensus.jsx', import.meta.url), 'utf8');
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
const HT = [{ kind: 'h', key: 'old-1.example', firstSeen: 1 }, { kind: 't', key: 'OLDTAG1', firstSeen: 2 }];
const SS = [{ kind: 's', key: 'database', corps: ['KR'] }, { kind: 's', key: 'r740', corps: ['KR', 'US'] }];
const LIST = { stale: HT, staleTotal: 2, serials: { total: 5, staleTotal: 2, stale: SS } };

describe('R33S-1: 원장 시리얼 기록 — 순수 함수', () => {
  it('종류 이름', () => {
    expect(V.SEEN_KIND_LABEL.s).toBe('원장 시리얼');
  });
  it('seenRowsOf — 주소 · 태그 뒤에 원장 시리얼(종류 s 로 고정) · 없거나 못 읽음이면 주소 · 태그만', () => {
    expect(V.seenRowsOf(LIST).map((x) => `${x.kind}:${x.key}`)).toEqual(['h:old-1.example', 't:OLDTAG1', 's:database', 's:r740']);
    expect(V.seenRowsOf({ stale: HT, serials: { stale: [{ key: 'x' }] } }).at(-1).kind).toBe('s');
    expect(V.seenRowsOf({ stale: HT, serials: { unavailable: true, reason: 'r' } })).toEqual(HT);
    expect(V.seenRowsOf({ stale: HT })).toEqual(HT);
    expect(V.seenRowsOf(null)).toEqual([]);
  });
  it('같은 글자가 태그와 원장 시리얼에 함께 있어도 따로 고른다(키에 종류)', () => {
    const rows = V.seenRowsOf({ stale: [{ kind: 't', key: 'x1' }], serials: { stale: [{ kind: 's', key: 'x1', corps: [] }] } });
    expect(new Set(rows.map(V.seenKeyOf)).size).toBe(2);
    expect(V.forgetItemsOf(rows, new Set([V.seenKeyOf({ kind: 's', key: 'x1' })]))).toEqual([{ kind: 's', key: 'x1' }]);
  });
  it('seenSummaryOf — 종류별 수 · 합 · 앞 N건만', () => {
    expect(V.seenSummaryOf(LIST)).toEqual({ text: '지금 쓰이지 않는 기록 4건(주소 · 태그 2 · 원장 시리얼 2)', serialNote: '' });
    const cut = V.seenSummaryOf({ stale: HT, staleTotal: 1500, serials: { staleTotal: 1200, stale: SS } });
    expect(cut.text).toBe('지금 쓰이지 않는 기록 2,700건(주소 · 태그 1,500 · 원장 시리얼 1,200) — 주소 · 태그는 오래된 순으로 앞 2건 · 원장 시리얼은 값 순으로 앞 2건만 보입니다');
    expect(V.seenSummaryOf({ stale: HT, staleTotal: 2, serials: { staleTotal: 1200, stale: SS } }).text).toMatch(/— 원장 시리얼은 값 순으로 앞 2건만 보입니다$/);
  });
  it('seenSummaryOf — 원장 시리얼을 판정하지 못했으면 합을 지어내지 않고(—) 그 몫만 안내한다', () => {
    const u = V.seenSummaryOf({ stale: HT, staleTotal: 2, serials: { unavailable: true, reason: '원장 시리얼 기록 · 시리얼 키 색인을 아직 채우지 못했습니다. 잠시 뒤 다시 보세요.' } });
    expect(u.text).toBe('지금 쓰이지 않는 기록 —(주소 · 태그 2 · 원장 시리얼 —)');
    expect(u.serialNote).toBe('원장 시리얼 기록은 지금 볼 수 없습니다 — 원장 시리얼 기록 · 시리얼 키 색인을 아직 채우지 못했습니다. 잠시 뒤 다시 보세요.');
    expect(V.seenSummaryOf({ stale: HT, staleTotal: 2 }).serialNote).toBe('원장 시리얼 기록을 받지 못했습니다(서버가 싣지 않았습니다).');
    expect(V.seenSummaryOf({ stale: HT, staleTotal: 2, serials: { unavailable: true } }).serialNote).toMatch(/사유를 받지 못했습니다\.$/);
    // 못 읽음 표식이 있으면 함께 온 수 · 목록은 쓰지 않는다(판정하지 못한 수를 확정값처럼 더하지 않는다)
    expect(V.seenSummaryOf({ stale: HT, staleTotal: 2, serials: { unavailable: true, staleTotal: 5, stale: SS } }).text).toBe('지금 쓰이지 않는 기록 —(주소 · 태그 2 · 원장 시리얼 —)');
    expect(V.seenSummaryOf({ stale: HT, staleTotal: '2', serials: { staleTotal: 0, stale: [] } }).text).toBe('지금 쓰이지 않는 기록 —(주소 · 태그 — · 원장 시리얼 0)');
    // 값이 없으면 단위를 붙이지 않는다 — 어떤 못 읽음 조합에서도 '—건' 이 나오지 않는다
    for (const l of [{ stale: HT, staleTotal: 2, serials: { unavailable: true } }, { stale: HT, staleTotal: null, serials: { staleTotal: 3, stale: SS } }, { stale: HT, staleTotal: 2 }, null]) {
      expect(V.seenSummaryOf(l).text).not.toMatch(/—건/);
    }
  });
  it('seenAfterForget — 보낸 값을 두 목록에서 빼고 수를 그만큼 줄인다(다른 종류의 같은 글자는 남긴다)', () => {
    const l = { stale: [...HT, { kind: 't', key: 'database' }], staleTotal: 3, serials: { total: 5, staleTotal: 9, stale: SS } };
    const out = V.seenAfterForget(l, [{ kind: 's', key: 'database' }, { kind: 'h', key: 'old-1.example' }]);
    expect(out.stale.map((x) => x.key)).toEqual(['OLDTAG1', 'database']);
    expect(out.staleTotal).toBe(2);
    expect(out.serials.stale.map((x) => x.key)).toEqual(['r740']);
    expect(out.serials.staleTotal).toBe(8);
    expect(out.serials.total).toBe(5);
    expect(l.serials.stale).toHaveLength(2);   // 받은 목록은 바꾸지 않는다
    expect(V.seenAfterForget(null, [])).toBe(null);
    const un = { stale: HT, staleTotal: 2, serials: { unavailable: true, reason: 'r' } };
    expect(V.seenAfterForget(un, [{ kind: 'h', key: 'old-1.example' }]).serials).toBe(un.serials);
    expect(V.seenAfterForget({ stale: HT, staleTotal: 0 }, HT).staleTotal).toBe(0);
    // 시리얼 행에 종류가 없어도(seenRowsOf 가 s 로 고정해 보낸 값) 뺀다
    const nk = V.seenAfterForget({ stale: [], staleTotal: 0, serials: { staleTotal: 1, stale: [{ key: 'q1', corps: [] }] } }, [{ kind: 's', key: 'q1' }]);
    expect(nk.serials.stale).toEqual([]); expect(nk.serials.staleTotal).toBe(0);
  });
  it('지운 결과 문구 — 지금 등록부 · 원장에 있는 값은 건너뛴다', () => {
    expect(V.forgetResultText({ removed: 2, skippedCurrent: 1, serialRemoved: 2 })).toBe('2건을 지웠습니다 · 지금 등록부 · 원장에 있는 1건은 건너뛰었습니다.');
  });
});

describe('R33S-1: 기록 관리 그리기 · 배선', () => {
  const base = { cap: { text: '본 적 있는 주소 1 · 태그 1(종류마다 상한 9)', warn: false }, sat: null, err: null, msg: '', sel: new Set(), items: [], busy: false,
    onLoad: () => {}, onPickAll: () => {}, onForget: () => {}, onToggle: () => {} };
  const draw = (p) => renderToStaticMarkup(h(SeenRecordsView, { ...base, list: LIST, ...p }));
  const rowsOf = (html) => html.split('<tr').filter((r) => r.includes('type="checkbox"')).map((r) => r.slice(r.indexOf('>') + 1));
  it('원장 시리얼 행 — 종류 · 값 · 들어간 법인 · 처음 본 때 없음(—) · 주소 · 태그 행의 법인은 —', () => {
    const html = draw({});
    expect(html).toMatch(/<th[^>]*>들어간 법인<span/);
    const rows = rowsOf(html);
    expect(rows).toHaveLength(4);
    expect(text(rows[0])).toBe('관리 주소old-1.example—' + new Date(1).toLocaleString());
    expect(text(rows[2])).toBe('원장 시리얼databaseKR—');
    expect(text(rows[3])).toBe('원장 시리얼r740KR · US—');
    expect(rows[2]).toContain('aria-label="원장 시리얼 database 고르기"');
    expect(text(html)).toContain('지금 쓰이지 않는 기록 4건(주소 · 태그 2 · 원장 시리얼 2)');
    expect(html).not.toContain('data-seen-serial-note');
  });
  it('원장 시리얼만 있어도 표가 그려지고 모두 고르기가 열린다', () => {
    const html = draw({ list: { stale: [], staleTotal: 0, serials: { staleTotal: 1, stale: [SS[0]] } } });
    expect(rowsOf(html)).toHaveLength(1);
    expect(html.match(/<button[^>]*>보이는 것 모두 고르기<\/button>/)[0]).not.toMatch(/disabled/);
  });
  it('원장 시리얼을 판정하지 못했으면 — 안내 줄 · 주소 · 태그 표는 그대로 · 비었을 때 문구가 그 몫을 단정하지 않는다', () => {
    const un = { stale: HT, staleTotal: 2, serials: { unavailable: true, reason: '아직 채우지 못했습니다.' } };
    const html = draw({ list: un });
    expect(html).toContain('data-seen-serial-note');
    expect(text(html)).toContain('원장 시리얼 기록은 지금 볼 수 없습니다 — 아직 채우지 못했습니다.');
    expect(rowsOf(html)).toHaveLength(2);
    const empty = text(draw({ list: { ...un, stale: [], staleTotal: 0 } }));
    expect(empty).toContain('주소 · 태그 기록에는 지울 후보가 없습니다');
    expect(empty).not.toContain('기록이 모두 지금 등록부 · 원장에 있습니다');
    expect(text(draw({ list: { stale: [], staleTotal: 0, serials: { staleTotal: 0, stale: [] } } }))).toContain('지울 후보가 없습니다 — 기록이 모두 지금 등록부 · 원장에 있습니다.');
  });
  it('설명 · 단추 문구 — 원장 시리얼을 밝힌다', () => {
    const t = text(draw({ list: null }));
    expect(t).toContain('장비 시리얼 칸에 한 번 들어간 값(원장 시리얼)은 장비를 고치거나 빼도 기록에 남아 모든 법인 조회 계정의 이름을 계속 가립니다');
    expect(t).toContain('지금 쓰이지 않는 기록 보기');
  });
  it('배선 — 지울 항목 · 모두 고르기 · 지운 뒤 빼기가 두 목록을 함께 본다', () => {
    const seen = CENSUS.slice(CENSUS.indexOf('\nfunction SeenRecords('), CENSUS.indexOf('export function SeenRecordsView('));
    expect(seen).toContain('const rows = seenRowsOf(list);');
    expect(seen).toContain('const items = forgetItemsOf(rows, sel);');
    expect(seen).toContain('onPickAll={() => setSel(new Set(rows.map(seenKeyOf)))}');
    expect(seen).toContain('setList((l) => seenAfterForget(l, items));');
    expect(seen).not.toMatch(/list\?\.stale/);
    const view = CENSUS.slice(CENSUS.indexOf('export function SeenRecordsView('));
    expect(view).toContain('const rows = seenRowsOf(list);');
    expect(view).toContain('{rows.map((x) => {');
    expect(view).not.toMatch(/list\.stale\.map/);
  });
});
