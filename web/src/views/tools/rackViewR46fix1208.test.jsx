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
import { viewAfterWrite, viewAfterMove, editOpenBlocked, editButtonProps, EDIT_PENDING_TEXT, writeTracker, writesReducer, WRITES_IDLE } from './rackView.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const V = (readAt = 0) => ({ room: { id: 'r1' }, corp: { id: 'c1' }, rev: 5, readAt, racks: [{ id: 'k1', role: 'A' }], places: [{ id: 'p1', rackId: 'k1', uStart: 3, uSize: 1, face: 'full' }] });
// 47회차 재설계 뒤 같은 뜻: 46회차 `busyRoom`(지금 가고 있는 저장의 대상 전산실)은 쓰기 추적표의 '가는 중' 목록으로 옮겼다.
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };
const mk = () => { let st = WRITES_IDLE; const t = writeTracker((b) => b.__p, (a) => { st = writesReducer(st, a); }); return { t, st: () => st }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('R46W-1: 이 전산실로 가는 저장의 응답을 기다리는 동안에도 고치기 창을 잠근다', () => {
  it('판정 — 가는 쓰기의 대상이 지금 전산실이면 잠금 · 다른 전산실 · 대상 없음이면 그대로', async () => {
    const w = mk(); const v = V();
    const g1 = gate(); const g2 = gate(); const g3 = gate();
    const a = w.t.track({ room: 'r2' }, (post) => post({ __p: g1.p }));
    const b = w.t.track({}, (post) => post({ __p: g2.p }));
    expect(editOpenBlocked(v, w.st())).toBe(false);
    const c = w.t.track({ room: 'r1' }, (post) => post({ __p: g3.p }));
    expect(editOpenBlocked(v, w.st())).toBe(true);
    expect(editOpenBlocked(null, w.st())).toBe(false);
    g1.open({ ok: true, rev: 9 }); g2.open({ ok: true }); g3.open({ ok: false, code: 'overlap' });
    await Promise.all([a, b, c]);
    expect(w.st().inflight).toEqual([]);
    expect(editOpenBlocked(v, w.st())).toBe(false);   // 실패한 쓰기 · 다른 전산실 · 대상 없음은 잠금을 남기지 않는다
  });
  it('저장 한 번의 흐름 — 보내는 동안 잠김 → 응답(값 먼저 반영 안 함) 뒤 다시 불러오기 전 잠김 → 다시 불러온 뒤 풀림', async () => {
    const w = mk(); let view = V(w.t.now());
    expect(editOpenBlocked(view, w.st())).toBe(false);
    const g = gate();
    const done = w.t.track({ room: 'r1' }, (post) => post({ __p: g.p }));   // run 시작
    await tick();
    expect(editOpenBlocked(view, w.st())).toBe(true);
    g.open({ ok: true, rev: 6 }); await done;   // 응답 · finally
    view = viewAfterWrite(view, 'r1', 5, 6);
    expect(editOpenBlocked(view, w.st())).toBe(true);
    view = { ...V(w.t.now()), rev: 6, racks: [{ id: 'k1', role: 'B' }] };   // 다시 불러옴(끝난 뒤 보낸 조회의 새 자료)
    expect(editOpenBlocked(view, w.st())).toBe(false);
  });
  it('끌어 놓기 — 보내는 동안 잠김 → 응답 뒤 위치를 먼저 반영하면 바로 풀림(새 위치로 열린다)', async () => {
    const w = mk(); let view = V(w.t.now());
    const g = gate();
    const done = w.t.track({ room: 'r1' }, (post) => post({ __p: g.p }, { applied: true }));
    await tick();
    expect(editOpenBlocked(view, w.st())).toBe(true);
    g.open({ ok: true, rev: 6 }); await done;
    view = viewAfterMove(viewAfterWrite(view, 'r1', 5, 6), 'r1', 'p1', 'k1', 9);
    expect(editOpenBlocked(view, w.st())).toBe(false);
    expect(view.places[0].uStart).toBe(9);
  });
  it('거절된 저장(서버가 받아 거절 — postJson 이 던진 4xx) — 응답 뒤 잠금이 풀리고 화면 값은 그대로(원장도 그대로)', async () => {
    const w = mk(); const view = V(w.t.now());
    const g = gate();
    const done = w.t.track({ room: 'r1' }, (post) => post({ __p: g.p })).catch(() => null);
    await tick();
    expect(editOpenBlocked(view, w.st())).toBe(true);
    g.open(Promise.reject(Object.assign(new Error('권한이 없습니다.'), { status: 403, body: { ok: false, reason: '권한이 없습니다.' } }))); await done;
    expect(editOpenBlocked(view, w.st())).toBe(false);
  });
  it('결과를 모르는 저장(네트워크 끊김) — 응답 뒤에도 잠김 · 끝난 뒤 보낸 조회로 풀린다(59회차 R59W-2: 서버가 커밋했을 수 있다)', async () => {
    const w = mk(); const view = V(w.t.now());
    const g = gate();
    const done = w.t.track({ room: 'r1' }, (post) => post({ __p: g.p })).catch(() => null);
    await tick();
    expect(editOpenBlocked(view, w.st())).toBe(true);
    g.open(Promise.reject(new Error('Failed to fetch'))); await done;
    expect(editOpenBlocked(view, w.st())).toBe(true);
    expect(editOpenBlocked(V(w.t.now()), w.st())).toBe(false);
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

describe('R46W-1 · R46W-2 배선(47회차 쓰기 추적표로)', () => {
  it('run 은 몸통 전체가 쓰기 추적표의 한 쓰기(대상 = 그 전산실) · 잠금 값은 그 표와 화면 자료로 한 번 계산', () => {
    expect(src).not.toMatch(/setBusyRoom|useState\(''\);   \/\/ 지금 가고 있는 저장의 대상/);   // 46회차 상태는 47회차에 쓰기 추적표로 옮겼다(주석의 이름은 남는다)
    // 59회차 R59W-3: 결과를 모르는 throw 뒤 다시 읽기는 추적표가 끝난 뒤(몸통 밖) — 그래서 run 은 async 이고 track 의 결과를 받아 돌려준다
    // 60회차 R60W-1: 몸통은 rackView.js roomWriteRun — 저장 잠금은 결과 모름 뒤 다시 읽기가 끝날 때까지(밖의 finally) · 행동은 rackViewR60fix1221 이 그 함수로 본다
    expect(src).toContain('const run = useCallback((body, opts = {}) => roomWriteRun(body, opts, {\n    track: (scope, fn) => wt.current.track(scope, fn),');
    const view = fs.readFileSync(path.join(here, 'rackView.js'), 'utf8');
    // 61회차 구조 재설계: 저장 잠금은 쓰기 요청 동안만(track 을 감싼 finally) · 결과 모름 뒤 다시 읽기는 잠금 밖(전산실은 기다리지 않고 목록만) — rev 잠금은 roomRevDoubt
    expect(view).toMatch(/\{\n {2}let unknown = false;\n {2}let out = null;\n {2}try \{\n {4}out = await io\.track\(\{ room: writeRoom \}, async \(post\) => \{/);
    expect(view).toMatch(/\n {4}\}\);\n {2}\} finally \{ io\.setBusy\(false\); io\.setBusyModal\(null\); \}[^\n]*\n {2}if \(unknown\) \{\n {4}\/\/[^\n]*\n {4}quietly\(io\.loadRoom\);\n {4}await quietly\(reloadTree \|\| io\.loadTree\);\n {2}\}\n {2}return out;\n\}/);
    expect(src).toMatch(/const editLock = editOpenBlocked\(view, writes\);/);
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
    expect(src).toMatch(/write\(\{ op: 'place\.update', id: modal\.init\.id, [^\n]*\{ roomId: view\.room\.id \}, pick\)/);   // 63회차 R63W-1: 쓰기는 write 하나
    expect(src).toMatch(/write\(\{ op: 'rack\.update', id: modal\.init\.id, rev: view\.rev, rack \}, \{ roomId: view\.room\.id \}\)/);
  });
});
