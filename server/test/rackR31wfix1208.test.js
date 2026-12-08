// 랙 실장도 31회차 R31W-3(그 전부터 · 문구): 장비 입력의 전력 · 무게 오류 글 조사 — 받침 없는 '무게' 에 '은' 을 붙여 '무게은 0 이상의 수여야 합니다' 가 나갔다.
//   이름마다 조사를 붙인다(정격 전력은 · 운전 전력은 · 무게는). 장비 창 저장 실패 글로 그대로 보인다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPlaceInput } from '../src/rack/layout.js';

const base = { uStart: 1, uSize: 1, label: '가상화서버 #1' };

test('R31W-3: 음수 · 글자 값의 오류 글 — 칸마다 맞는 조사', () => {
  assert.equal(cleanPlaceInput({ ...base, weightKg: -3 }).error, '무게는 0 이상의 수여야 합니다(비우면 ‘—’).');
  assert.equal(cleanPlaceInput({ ...base, ratedW: -1 }).error, '정격 전력은 0 이상의 수여야 합니다(비우면 ‘—’).');
  assert.equal(cleanPlaceInput({ ...base, opW: 'abc' }).error, '운전 전력은 0 이상의 수여야 합니다(비우면 ‘—’).');
});

test('R31W-3: 고치기(부분 입력)도 같은 글 · 맞는 값은 그대로 통과', () => {
  assert.equal(cleanPlaceInput({ weightKg: -0.5 }, { partial: true }).error, '무게는 0 이상의 수여야 합니다(비우면 ‘—’).');
  const ok = cleanPlaceInput({ ...base, weightKg: 25, ratedW: 750, opW: 320 });
  assert.equal(ok.error, undefined);
  assert.deepEqual([ok.value.weightKg, ok.value.ratedW, ok.value.opW], [25, 750, 320]);
});

test('R31W-3: 받침과 맞지 않는 조사가 남지 않는다', () => {
  for (const k of ['weightKg', 'ratedW', 'opW']) {
    const e = cleanPlaceInput({ ...base, [k]: -1 }).error;
    assert.ok(e, k);
    assert.doesNotMatch(e, /무게은|전력는/, k);
    assert.doesNotMatch(e, /\s{2,}/, k);
  }
});
