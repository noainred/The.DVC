// 랙 실장도 44회차 R44W-1(W 재현 · 낮음 · 서버 1차부터 · 화면과 갈린 것은 `changedFields` 부터): 운전 · 정격 전력 · 무게 · 세로 PDU 칸에 **공백만** 든 값을
//   화면은 비운 칸으로 보는데(String.trim) 서버는 '0 이상의 수여야 합니다(비우면 ‘—’)' · 'PDU 수는 0~N 정수' 로 거절했다 — 비운 칸을 비우라고 했다.
//   고침: `layout.js blankField`(없음 · 빈 글 · 공백뿐 — 화면과 같은 String.prototype.trim)를 전력 · 무게(`nonNeg`)와 PDU 가 함께 쓴다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const L = await import('../src/rack/layout.js');
const W = await import('../../web/src/views/tools/rackView.js');

const BASE = { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'x' };
const BLANKS = ['', ' ', '   ', '\t', '\n', '\u3000', '\u00a0', ' \t\u3000 ', null, undefined];

test('공백뿐인 전력 · 무게는 비운 칸(null — ‘—’)', () => {
  for (const v of BLANKS) {
    for (const f of ['opW', 'ratedW', 'weightKg']) {
      const r = L.cleanPlaceInput({ ...BASE, [f]: v });
      assert.equal(r.error, undefined, `${f}=${JSON.stringify(v)}`);
      assert.equal(r.value[f], null, `${f}=${JSON.stringify(v)}`);
    }
    assert.equal(L.nonNeg(v), null, JSON.stringify(v));
  }
});

test('공백뿐인 세로 PDU 는 비운 칸(0)', () => {
  for (const v of BLANKS) {
    const r = L.cleanRackInput({ name: 'r', heightU: 42, pduA: v, pduB: v });
    assert.equal(r.error, undefined, JSON.stringify(v));
    assert.equal(r.value.pduA, 0); assert.equal(r.value.pduB, 0);
    const p = L.cleanRackInput({ pduA: v }, { partial: true });
    assert.equal(p.value.pduA, 0, `고치기 ${JSON.stringify(v)}`);
  }
});

test('숫자 둘레 공백은 수로 · 공백이 아닌 글(보이지 않는 글자 포함) · 음수는 그대로 거절', () => {
  assert.equal(L.cleanPlaceInput({ ...BASE, opW: ' 255 ' }).value.opW, 255);
  assert.equal(L.cleanPlaceInput({ ...BASE, weightKg: '\u3000 12.5\t' }).value.weightKg, 12.5);
  assert.equal(L.cleanRackInput({ name: 'r', heightU: 42, pduA: ' 2 ', pduB: '\u30001' }).value.pduA, 2);
  for (const v of ['\u200b', 'abc', '-1', -1, ' - ']) {
    assert.match(L.cleanPlaceInput({ ...BASE, opW: v }).error || '', /운전 전력은 0 이상의 수여야 합니다/, JSON.stringify(v));
    assert.match(L.cleanRackInput({ name: 'r', heightU: 42, pduA: v }).error || '', /세로 PDU 수는/, JSON.stringify(v));
  }
  assert.equal(L.cleanPlaceInput({ ...BASE, opW: 0 }).value.opW, 0, '0 은 0(비운 칸이 아니다)');
  assert.equal(L.cleanPlaceInput({ ...BASE, opW: '0' }).value.opW, 0);
});

test('화면과 같은 판정 — changedFields 가 같다고 보는 두 값은 서버도 같은 값으로 저장한다', () => {
  for (const a of BLANKS) for (const b of BLANKS) {
    const sameOnScreen = Object.keys(W.changedFields({ opW: a }, { opW: b }, ['opW'])).length === 0;
    assert.ok(sameOnScreen, `${JSON.stringify(a)} ~ ${JSON.stringify(b)}`);
    assert.equal(L.nonNeg(a), L.nonNeg(b));
  }
  // 화면이 '바뀌었다' 고 보내는 공백 값(예: 300 → ' ')은 서버가 비운 칸으로 받는다(예전: 거절)
  const sent = W.changedFields({ opW: 300 }, { opW: ' ' }, ['opW']);
  assert.deepEqual(sent, { opW: ' ' });
  assert.equal(L.cleanPlaceInput({ opW: sent.opW }, { partial: true }).value.opW, null);
});
