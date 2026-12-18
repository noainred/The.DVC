// 랙 실장도 34회차 R34S-1(낮음 · 33회차 수정이 만든 것 — 재현) 회귀 — 기록 지우기가 주소 · 태그를 지운 뒤 원장 시리얼에서 멈추면 서버는
//   503 `maskPartial`('주소 · 태그 n건은 지웠지만 원장 시리얼은 …')로 답한다. 화면 공용 오류 상자(`ErrorBox`)는 사유 있는 503 을 `ledgerBusy` 만 알아
//   이 응답을 '서비스에 일시적으로 연결할 수 없습니다 … 데이터가 손실된 것은 아니며' 로 바꿨다 — 이미 지운 사실(그 값이 든 이름이 조회 계정에 풀림)이 숨었다.
//   고침: `reasoned503Body`(사유 있는 503 — 화면 안내만 서버 사유로)에 `maskPartial` 을 넣는다. 재시도 판정(`busy503Body` — 엑셀 재시도)은 바꾸지 않는다.
//   서버 쪽(R34S-2 — 상한을 묶음마다)은 `server/test/rackR34fix1208.test.js`.
import { describe, it, expect } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HttpError } from '../../api.js';
import { serviceDownKind, busy503Body, reasoned503Body, persistent503Body } from '../../components/serviceDownText.js';
import { ErrorBox } from '../../components/primitives.jsx';
import { SeenRecordsView } from './RackMaskCensus.jsx';

const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
const REASON = '주소 · 태그 3건은 지웠지만 원장 시리얼은 지우지 못했습니다 — 원장 시리얼 기록을 지금 쓸 수 없습니다. 잠시 뒤 다시 지우세요.';
const partial = (reason = REASON, extra = {}) => new HttpError(reason, { status: 503, path: '/tools/rack/op', body: { ok: false, code: 'maskPartial', reason, removed: 3, ...extra } });

describe('R34S-1: 일부만 지움(503 maskPartial) — 판정', () => {
  it('serviceDownKind — 사유가 있으면 null(업그레이드 중 안내로 바꾸지 않는다)', () => {
    const e = partial();
    expect(serviceDownKind(e.message, e)).toBeNull();
    expect(reasoned503Body(e.body)).toBe(true);
  });
  it('재시도 판정은 그대로 — busy503Body · persistent503Body 는 maskPartial 을 모른다', () => {
    expect(busy503Body(partial().body)).toBe(false);
    expect(persistent503Body(partial().body)).toBe(false);
  });
  it('사유가 비었거나 글자가 아니면 그대로 업그레이드 중(gateway) — 표식만으로는 바꾸지 않는다', () => {
    for (const reason of ['', '   ', null, 3]) {
      const b = { ok: false, code: 'maskPartial', reason };
      expect(reasoned503Body(b)).toBe(false);
      expect(serviceDownKind('x', { status: 503, body: b })).toBe('gateway');
    }
    expect(serviceDownKind('x', { status: 503, body: { code: 'maskPartialX', reason: 'r' } })).toBe('gateway');
    expect(serviceDownKind('x', { status: 503, body: { code: ['maskPartial'], reason: 'r' } })).toBe('gateway');
    expect(reasoned503Body(null)).toBe(false);
  });
  it('ledgerBusy 는 예전처럼(17회차 K17-1) — 둘 다 사유 있는 503', () => {
    const b = { code: 'ledgerBusy', reason: '원장이 바뀌는 중입니다.' };
    expect(busy503Body(b)).toBe(true);
    expect(reasoned503Body(b)).toBe(true);
    expect(serviceDownKind('x', { status: 503, body: b })).toBeNull();
  });
  it('다른 상태(500 · 502)의 maskPartial 은 그대로 장애 안내 — 503 만', () => {
    expect(serviceDownKind('x', { status: 500, body: { code: 'maskPartial', reason: 'r' } })).toBe('internal');
    expect(serviceDownKind('x', { status: 502, body: { code: 'maskPartial', reason: 'r' } })).toBe('gateway');
  });
});

describe('R34S-1: 그린 결과', () => {
  it('ErrorBox — 서버 사유를 오류로 그대로(업그레이드 · 손실 없음 문구 없음)', () => {
    const t = text(renderToStaticMarkup(h(ErrorBox, { error: partial() })));
    expect(t).toBe(`오류: ${REASON}`);
    expect(t).not.toMatch(/일시적으로 연결할 수 없습니다|손실된 것은 아니며|업그레이드/);
  });
  it('기록 관리 절(SeenRecordsView) — 지우기 실패 오류 상자에 지운 수가 든 사유', () => {
    const base = { cap: '', sat: '', busy: false, msg: '', list: null, sel: new Set(), items: [], onLoad() {}, onPickAll() {}, onForget() {}, onToggle() {} };
    const t = text(renderToStaticMarkup(h(SeenRecordsView, { ...base, err: partial() })));
    expect(t).toContain(`오류: ${REASON}`);
    expect(t).not.toMatch(/일시적으로 연결할 수 없습니다/);
  });
  it('대조 — 사유 없는 503 은 여전히 일시적 미가용 안내', () => {
    const e = new HttpError('x -> 503', { status: 503, path: '/tools/rack/op', body: { code: 'maskPartial' } });
    expect(text(renderToStaticMarkup(h(ErrorBox, { error: e })))).not.toMatch(/^오류: /);
  });
});
