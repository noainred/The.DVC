// 랙 실장도 46회차 W 확정 2건(낮음) 회귀.
//   R46W-1(W Chromium 재현 1440 · 400 · op 2.5초 늦춤 — 11-24 `1c01222c` 부터 · 45회차 R45W-1 고침이 덮지 못한 구간): 저장 요청이 가는 동안(응답 전) 연 '랙 고치기' · 상세 '고치기' 창은
//     옛 값을 보였다 — 저장 중에도 창을 닫을 수 있어(2회차 점검 화면 3) 닫고 다시 열면, 방금 바꾼 칸을 원래 값으로 되돌리는 저장이 '바뀐 것이 없어 저장하지 않았습니다' 로 끝나
//     원장에 실수한 값이 남았다(끌어 놓기도 응답 뒤에야 위치를 반영한다). 45회차 잠금(`valsPending`)은 응답 뒤 다시 불러오기 구간만 덮었다.
//   R46W-2(시험 공백 · 45회차부터): '랙 고치기' 의 잠금 사유 title 을 지워도 웹 시험이 하나도 실패하지 않았다(사유를 그려 보는 시험은 상세 단추에만).
//   고침: 잠금 판정 `editOpenBlocked(view, 지금 가고 있는 저장의 대상 전산실)` · 두 단추는 잠금 + 사유를 한 함수(`editButtonProps`)로.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { viewAfterWrite, viewAfterMove, editOpenBlocked, editButtonProps, EDIT_PENDING_TEXT } from './rackView.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const V = () => ({ room: { id: 'r1' }, rev: 5, racks: [{ id: 'k1', role: 'A' }], places: [{ id: 'p1', rackId: 'k1', uStart: 3, uSize: 1, face: 'full' }] });

describe('R46W-1: 이 전산실로 가는 저장의 응답을 기다리는 동안에도 고치기 창을 잠근다', () => {
  it('판정 — 대상 전산실이 지금 화면이면 잠금 · 다른 전산실 · 없음이면 그대로 · 45회차 표시도 그대로', () => {
    const v = V();
    expect(editOpenBlocked(v, 'r1')).toBe(true);
    expect(editOpenBlocked(v, 'r2')).toBe(false);
    expect(editOpenBlocked(v, '')).toBe(false);
    expect(editOpenBlocked(v)).toBe(false);
    expect(editOpenBlocked(null, 'r1')).toBe(false);
    expect(editOpenBlocked({ ...v, valsPending: true }, '')).toBe(true);
    expect(editOpenBlocked({ ...v, valsPending: true }, 'r2')).toBe(true);
  });
  it('저장 한 번의 흐름 — 보내는 동안 잠김 → 응답(값 먼저 반영 안 함) 뒤 다시 불러오기 전 잠김 → 다시 불러온 뒤 풀림', () => {
    let view = V(); let busyRoom = '';
    expect(editOpenBlocked(view, busyRoom)).toBe(false);
    busyRoom = 'r1';   // run 시작
    expect(editOpenBlocked(view, busyRoom)).toBe(true);
    view = viewAfterWrite(view, 'r1', 5, 6); busyRoom = '';   // 응답 · finally
    expect(editOpenBlocked(view, busyRoom)).toBe(true);
    view = { ...V(), rev: 6, racks: [{ id: 'k1', role: 'B' }] };   // 다시 불러옴(새 자료)
    expect(editOpenBlocked(view, busyRoom)).toBe(false);
  });
  it('끌어 놓기 — 보내는 동안 잠김 → 응답 뒤 위치를 먼저 반영하면 바로 풀림(새 위치로 열린다)', () => {
    let view = V(); let busyRoom = 'r1';
    expect(editOpenBlocked(view, busyRoom)).toBe(true);
    view = viewAfterWrite(view, 'r1', 5, 6, { applied: true }); busyRoom = '';
    view = viewAfterMove(view, 'r1', 'p1', 'k1', 9);
    expect(editOpenBlocked(view, busyRoom)).toBe(false);
    expect(view.places[0].uStart).toBe(9);
  });
  it('실패한 저장 — 응답 뒤 잠금이 풀리고 화면 값은 그대로(원장도 그대로)', () => {
    const view = V();
    expect(editOpenBlocked(view, 'r1')).toBe(true);
    expect(editOpenBlocked(view, '')).toBe(false);
  });
});

describe('R46W-2: 고치기 단추의 잠금과 사유는 한 함수', () => {
  it('잠기면 aria-disabled · 누를 곳 없음 · 흐림 · 사유 title / 아니면 누를 곳 · title 없음', () => {
    const fn = () => {}; const st = { height: 26 };
    expect(editButtonProps(true, fn, st)).toEqual({ 'aria-disabled': true, onClick: undefined, style: { height: 26, opacity: 0.5, cursor: 'not-allowed' }, title: EDIT_PENDING_TEXT });
    expect(editButtonProps(false, fn, st)).toEqual({ onClick: fn, style: st, title: undefined });
  });
  it('그린 단추 — 잠긴 랙 고치기 단추에 사유가 보인다', () => {
    const btn = (locked) => renderToStaticMarkup(h('button', { type: 'button', 'aria-label': '랙 A01 고치기', ...editButtonProps(locked, () => {}, {}) }, '랙 고치기'));
    expect(btn(true)).toContain(`title="${EDIT_PENDING_TEXT}"`);
    expect(btn(true)).toContain('aria-disabled="true"');
    expect(btn(false)).not.toContain('title=');
  });
  it('사유 글은 보내는 동안 · 다시 불러오는 동안 모두에 맞는 말', () => {
    expect(EDIT_PENDING_TEXT).toBe('방금 저장한 변경을 반영하는 중입니다 — 끝나면 열 수 있습니다.');
  });
});

describe('R46W-1 · R46W-2 배선', () => {
  it('run 은 시작에 대상 전산실을 적고 끝(finally)에 지운다 · 잠금 값은 그것과 화면 자료로 한 번 계산', () => {
    expect(src).toMatch(/const \[busyRoom, setBusyRoom\] = useState\(''\);/);
    expect(src).toMatch(/setBusy\(true\); setBusyModal\(modalAtStart\); setBusyRoom\(writeRoom \|\| ''\);/);
    expect(src).toMatch(/\} finally \{ setBusy\(false\); setBusyModal\(null\); setBusyRoom\(''\); \}\n {2}\}, \[loadRoom, setModal\]\);/);
    expect(src).toMatch(/const editLock = editOpenBlocked\(view, busyRoom\);/);
    expect(src.split('editOpenBlocked(').length - 1).toBe(1);   // 다른 자리에서 따로 판정하지 않는다
  });
  it('두 고치기 단추는 editButtonProps 로만 — 단추 태그에 title 을 따로 달지 않는다', () => {
    expect(src).toMatch(/aria-label=\{`랙 \$\{r\.name\} 고치기`\} \{\.\.\.editButtonProps\(editLock, /);
    expect(src).toMatch(/\{edit \? <button type="button" \{\.\.\.editButtonProps\(locked, onEdit, /);
    expect(src).not.toMatch(/title=\{[^}]*EDIT_PENDING_TEXT/);
    expect(src).not.toMatch(/EDIT_PENDING_TEXT/);
  });
  it('끌어 놓기 · 창 저장은 대상 전산실을 run 에 넘긴다(보내는 동안 잠금의 근거)', () => {
    const drag = src.slice(src.indexOf("op: 'place.update', id: d.id"), src.indexOf('viewAfterMove(v, writeRoom'));
    expect(drag).toMatch(/roomId: writeRoom, applied: true/);
    expect(src).toMatch(/run\(\{ op: 'place\.update', id: modal\.init\.id, [^\n]*\{ roomId: view\.room\.id \}\)/);
    expect(src).toMatch(/run\(\{ op: 'rack\.update', id: modal\.init\.id, rev: view\.rev, rack \}, \{ roomId: view\.room\.id \}\)/);
  });
});
