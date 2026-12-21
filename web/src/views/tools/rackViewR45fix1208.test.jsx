// 랙 실장도 45회차 W 확정 1건(낮음 · W Chromium 재현 — 자연 1 · 결정적(전산실 조회 2.5초 늦춤) 1440 · 400 · 메인 스크린샷 확인) 회귀.
//   R45W-1(11-24 `1c01222c` rev 즉시 반영(점검 C19)부터 · '바뀐 것이 없어' 로 끝나는 꼴은 11-26 `628578f6` 달라진 칸만부터): 쓰기가 성공하면 rev 만 화면 자료에 바로 반영하고
//     값은 다시 불러오기로만 바뀌어, 그 사이에 연 '랙 고치기' · 장비 '고치기' 창이 방금 저장한 값 대신 옛 값을 보였다(B 1 → 3 저장 뒤 창은 1).
//     그 창에서 저장하면 달라진 칸 판정(`changedFields`)의 기준이 옛 값이라 '바뀐 것이 없어 저장하지 않았습니다' 로 끝났다(되돌리려던 사용자 — 원장에는 3 이 남음).
//   고침: 값을 먼저 반영하지 않은 쓰기는 다시 불러올 때까지 화면 자료에 `valsPending` 을 붙이고(`viewAfterWrite`) 그동안 두 고치기 단추를 잠근다(`editOpenBlocked` ·
//     `lockedButtonProps` — 사유 `EDIT_PENDING_TEXT`). 끌어 놓기는 위치를 먼저 반영하므로(`viewAfterMove`) 붙이지 않는다(`applied`).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { viewAfterWrite, editOpenBlocked, EDIT_PENDING_TEXT, viewAfterMove, viewAfterLoadFail, writeTracker, writesReducer, WRITES_IDLE } from './rackView.js';
import { Detail } from './RackTool.jsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const V = (readAt = 0) => ({ room: { id: 'r1' }, corp: { id: 'c1' }, rev: 5, readAt, racks: [{ id: 'k1', pduA: 2, pduB: 1 }], places: [{ id: 'p1', rackId: 'k1', uStart: 3 }] });
// 47회차 재설계 뒤 같은 뜻: 45회차 `valsPending` 표시는 쓰기 추적표(writeTracker)의 '끝난 순번' 과 화면 자료의 '읽은 순번'(readAt) 비교로 옮겼다.
const mk = () => { let st = WRITES_IDLE; const t = writeTracker(async (b) => b.__r, (a) => { st = writesReducer(st, a); }); return { t, st: () => st }; };

describe('R45W-1: 쓰기 뒤 화면 자료 — rev 와 값이 같은 응답에서 오지 않으면 고치기 창을 잠근다', () => {
  it('같은 전산실 · 같은 rev 에서 쓴 것 — 새 rev(값은 그대로) · 끝난 쓰기보다 먼저 읽은 자료라 잠김', async () => {
    const w = mk();
    const v = V(w.t.now());
    await w.t.track({ room: 'r1' }, (post) => post({ __r: { ok: true, rev: 6 } }));
    const n = viewAfterWrite(v, 'r1', 5, 6);
    expect(n).not.toBe(v);
    expect(n.rev).toBe(6);
    expect(n.racks).toBe(v.racks);
    expect(n.valsPending).toBeUndefined();
    expect(editOpenBlocked(n, w.st())).toBe(true);
    expect(editOpenBlocked(v, WRITES_IDLE)).toBe(false);
  });
  it('끌어 놓기(applied) — 새 rev 만(위치는 viewAfterMove 가 먼저 반영) · 응답 뒤 잠그지 않음 · 앞서 끝난 창 저장의 잠금은 남는다', async () => {
    const w = mk();
    const v = V(w.t.now());
    await w.t.track({ room: 'r1' }, (post) => post({ __r: { ok: true, rev: 6 } }, { applied: true }));
    const a = viewAfterWrite(v, 'r1', 5, 6);
    expect(a.rev).toBe(6);
    expect(editOpenBlocked(viewAfterMove(a, 'r1', 'p1', 'k1', 9), w.st())).toBe(false);
    await w.t.track({ room: 'r1' }, (post) => post({ __r: { ok: true, rev: 7 } }));
    await w.t.track({ room: 'r1' }, (post) => post({ __r: { ok: true, rev: 8 } }, { applied: true }));
    expect(editOpenBlocked(viewAfterWrite(viewAfterWrite(a, 'r1', 6, 7), 'r1', 7, 8), w.st())).toBe(true);
  });
  it('viewAfterWrite 가 그대로 두는 경우 — 바뀐 것 없음(rev 그대로) · 다른 전산실 · rev 가 다른 자료 · 수가 아닌 rev · 자료 없음 · 전산실 없음', () => {
    const v = V();
    expect(viewAfterWrite(v, 'r1', 5, 5)).toBe(v);
    expect(viewAfterWrite(v, 'r2', 5, 6)).toBe(v);
    expect(viewAfterWrite(v, 'r1', 4, 6)).toBe(v);
    expect(viewAfterWrite(v, 'r1', undefined, 6)).toBe(v);
    expect(viewAfterWrite(v, 'r1', 5, undefined)).toBe(v);
    expect(viewAfterWrite(v, 'r1', '5', 6)).toBe(v);
    expect(viewAfterWrite(v, '', 5, 6)).toBe(v);
    expect(viewAfterWrite(null, 'r1', 5, 6)).toBe(null);
  });
  it('다시 불러오기에 실패하면 낡은 화면(staleErr — 편집 잠김)이 되고 잠금은 남는다 · 쓰기가 끝난 뒤 보낸 조회가 오면 풀린다', async () => {
    const w = mk();
    const v = V(w.t.now());
    await w.t.track({ room: 'r1' }, (post) => post({ __r: { ok: true, rev: 6 } }));
    const f = viewAfterLoadFail({ ...viewAfterWrite(v, 'r1', 5, 6), loadSeq: 1 }, 'r1', 2, { status: 503 });
    expect(f.staleErr).toBeTruthy();
    expect(editOpenBlocked(f, w.st())).toBe(true);
    expect(editOpenBlocked({ ...V(w.t.now()), rev: 6 }, w.st())).toBe(false);
  });
  it('Detail — 잠기면 고치기 단추가 aria-disabled · 사유 title · 누를 곳 없음 / 아니면 그대로', () => {
    const p = { id: 'p1', label: 'web-01', kind: 'server', uStart: 3, uSize: 1, face: 'full' };
    const locked = renderToStaticMarkup(h(Detail, { p, rack: { id: 'k1', name: 'A01' }, edit: true, locked: true, onEdit: () => {} }));
    expect(locked).toMatch(/<button[^>]*aria-disabled="true"[^>]*>고치기<\/button>/);
    expect(locked).toContain(`title="${EDIT_PENDING_TEXT}"`);
    const open = renderToStaticMarkup(h(Detail, { p, rack: { id: 'k1', name: 'A01' }, edit: true, onEdit: () => {} }));
    expect(open).toMatch(/<button[^>]*>고치기<\/button>/);
    expect(open).not.toMatch(/aria-disabled[^>]*>고치기/);
    expect(open).not.toContain(EDIT_PENDING_TEXT);
  });
});

describe('R45W-1 배선', () => {
  it('쓰기(run)는 viewAfterWrite 로 rev 를 반영한다(직접 { ...v, rev } 를 만들지 않는다) · 끌어 놓기만 applied', () => {
    const view = fs.readFileSync(path.join(here, 'rackView.js'), 'utf8');   // 60회차: 몸통은 rackView.js roomWriteRun
    expect(view).toMatch(/if \(writeRoom\) io\.setView\(\(v\) => viewAfterWrite\(v, writeRoom, body\?\.rev, r\?\.rev\)\);/);
    expect(src).not.toMatch(/rev: r\.rev/);
    expect(src).not.toMatch(/\.valsPending|valsPending:/);   // 45회차 표시는 47회차에 쓰기 추적표로 옮겼다(주석의 이름은 남는다)
    expect(view).toMatch(/corpId: writeCorp = '', applied = false, reloadTree = null \} = \{\}, io\) \{\n {2}let unknown = false;\n {2}let out = null;\n {2}try \{\n {4}out = await io\.track\(/);   // 기본은 값을 먼저 반영하지 않은 쓰기(59회차: track 뒤에 다시 읽을 수 있게 async · 60회차: roomWriteRun · 61회차: 잠금은 track 밖 finally)
    expect(view).toMatch(/const r = await post\(body, \{ applied \}\);/);
    expect(src).toContain('const run = useCallback((body, opts = {}) => roomWriteRun(body, opts, {');
    expect(src.match(/applied: true/g)?.length).toBe(1);
    const drag = src.slice(src.indexOf("op: 'place.update', id: d.id"), src.indexOf('viewAfterMove(v, writeRoom'));
    expect(drag).toContain('applied: true');
  });
  it('두 고치기 단추(랙 · 장비)는 같은 잠금 값(editLock = editOpenBlocked(view, writes) — 47회차)으로 잠긴다 · 그 창을 여는 다른 길이 없다', () => {
    expect(src).toMatch(/const editLock = editOpenBlocked\(view, writes\);/);
    expect(src).toMatch(/\{\.\.\.editButtonProps\(editLock, \(\) => setModal\(\{ kind: 'rack', init: r \}\),/);   // 56회차 R56W-4: 앞 오류 비우기는 setModal 이 연다(입구마다 적지 않는다)
    expect(src).toMatch(/<Detail [^>]*locked=\{editLock\}/);
    expect(src.split("setModal({ kind: 'rack', init: r })").length - 1).toBe(1);
    expect(src.split("init: { ...selected }").length - 1).toBe(1);
    expect(src).toMatch(/\{\.\.\.editButtonProps\(locked, onEdit, /);
  });
});
