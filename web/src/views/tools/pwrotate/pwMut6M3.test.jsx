/**
 * pwMut6M3.test.jsx — v3.141(6차 변이 검증): 회차를 닫을 때와 닫은 뒤에 저장 계정에 대해 하는 말이 **그 회차의 방식에 맞는 글**인가.
 *   앞의 시험은 화면에 나온 글을 같은 표(CLOSE_STORE · REJUDGE_NONE)에서 꺼내 견줘, 두 방식의 글이 서로 바뀌어도 지나갔다 — 여기서는 글이 말하는 내용을 본다.
 */
import { describe, it, expect } from 'vitest';
import { CLOSE_STORE, REJUDGE_NONE } from './pwText.js';

const ROW_DONE = /서버마다 저장된 비밀번호는 바꿀 때 갱신합니다/; const POOL_NOT = /여러 서버가 함께 쓰는 저장 계정은 갱신하지 않습니다/; const NONE = /이 회차는 저장 계정을 갱신하지 않습니다/; const HAND = /직접 고치세요/; const EACH = /서버마다 다른 값/;

describe('저장 계정에 대한 글은 회차의 방식을 따른다', () => {
  it('닫기 창 — 단일 비밀번호는 갱신한다고만, 서버마다 다른 값은 함께 쓰는 계정만 빼고 갱신한다고, 갱신을 끄고 만든 회차는 아무것도 갱신하지 않으니 직접 고치라고 말한다', () => {
    const said = (k) => [ROW_DONE, POOL_NOT, NONE, HAND, EACH].map((re) => re.test(CLOSE_STORE[k]));
    expect(Object.keys(CLOSE_STORE).sort()).toEqual(['each', 'off', 'single']); expect(said('single')).toEqual([true, false, false, false, false]); expect(said('each')).toEqual([true, true, false, false, true]); expect(said('off')).toEqual([false, false, true, true, false]);
  });
  it('다시 판정 단추가 없는 까닭 — 서버마다 다른 값을 쓴 회차가 있는 작전과, 갱신하지 않도록 만든 작전을 바꿔 말하지 않는다', () => {
    expect(Object.keys(REJUDGE_NONE).sort()).toEqual(['each', 'off']); expect(REJUDGE_NONE.each).toMatch(/서버마다 다른 값을 쓴 회차가 있어/); expect(REJUDGE_NONE.each).not.toMatch(/갱신하지 않도록 만들었습니다/);
    expect(REJUDGE_NONE.off).toMatch(/저장 계정을 갱신하지 않도록 만들었습니다/); expect(REJUDGE_NONE.off).not.toMatch(EACH);
  });
});
