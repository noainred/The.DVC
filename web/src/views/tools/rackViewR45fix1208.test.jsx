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
import { viewAfterWrite, editOpenBlocked, EDIT_PENDING_TEXT, viewAfterMove, viewAfterLoadFail } from './rackView.js';
import { Detail } from './RackTool.jsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const V = () => ({ room: { id: 'r1' }, rev: 5, racks: [{ id: 'k1', pduA: 2, pduB: 1 }], places: [{ id: 'p1', rackId: 'k1', uStart: 3 }] });

describe('R45W-1: 쓰기 뒤 화면 자료 — rev 와 값이 같은 응답에서 오지 않으면 고치기 창을 잠근다', () => {
  it('같은 전산실 · 같은 rev 에서 쓴 것 — 새 rev + valsPending(값은 그대로 — 다시 불러올 때 바뀐다)', () => {
    const v = V();
    const n = viewAfterWrite(v, 'r1', 5, 6);
    expect(n).not.toBe(v);
    expect(n.rev).toBe(6);
    expect(n.valsPending).toBe(true);
    expect(n.racks).toBe(v.racks);
    expect(editOpenBlocked(n)).toBe(true);
    expect(editOpenBlocked(v)).toBe(false);
  });
  it('끌어 놓기(applied) — 새 rev 만(위치는 viewAfterMove 가 먼저 반영) · 이미 붙은 표시는 남긴다', () => {
    const v = V();
    const a = viewAfterWrite(v, 'r1', 5, 6, { applied: true });
    expect(a.rev).toBe(6);
    expect(a.valsPending).toBeUndefined();
    expect(editOpenBlocked(viewAfterMove(a, 'r1', 'p1', 'k1', 9))).toBe(false);
    const p = viewAfterWrite(v, 'r1', 5, 6);
    const b = viewAfterWrite(p, 'r1', 6, 7, { applied: true });
    expect(b.rev).toBe(7);
    expect(b.valsPending).toBe(true);
  });
  it('그대로 두는 경우 — 바뀐 것 없음(rev 그대로) · 다른 전산실 · rev 가 다른 자료 · 수가 아닌 rev · 자료 없음 · 전산실 없음', () => {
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
  it('다시 불러오기에 실패하면 낡은 화면(staleErr — 편집 잠김)이 되고 표시는 남는다 · 성공하면 자료가 통째로 바뀌어 사라진다', () => {
    const p = viewAfterWrite(V(), 'r1', 5, 6);
    const f = viewAfterLoadFail({ ...p, loadSeq: 1 }, 'r1', 2, { status: 503 });
    expect(f.staleErr).toBeTruthy();
    expect(editOpenBlocked(f)).toBe(true);
    expect(editOpenBlocked({ ...V(), rev: 6 })).toBe(false);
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
    expect(src).toMatch(/if \(writeRoom\) setView\(\(v\) => viewAfterWrite\(v, writeRoom, body\?\.rev, r\?\.rev, \{ applied \}\)\);/);
    expect(src).not.toMatch(/rev: r\.rev/);
    expect(src).toMatch(/corpId: writeCorp = '', applied = false \} = \{\}\) => \{/);   // 기본은 값을 먼저 반영하지 않은 쓰기
    expect(src.match(/applied: true/g)?.length).toBe(1);
    const drag = src.slice(src.indexOf("op: 'place.update', id: d.id"), src.indexOf('viewAfterMove(v, writeRoom'));
    expect(drag).toContain('applied: true');
  });
  it('두 고치기 단추(랙 · 장비)는 같은 잠금 값(editLock = editOpenBlocked(view, busyRoom) — 46회차)으로 잠긴다 · 그 창을 여는 다른 길이 없다', () => {
    expect(src).toMatch(/const editLock = editOpenBlocked\(view, busyRoom\);/);
    expect(src).toMatch(/\{\.\.\.editButtonProps\(editLock, \(\) => \{ setModalErr\(''\); setModal\(\{ kind: 'rack', init: r \}\); \}/);
    expect(src).toMatch(/<Detail [^>]*locked=\{editLock\}/);
    expect(src.split("setModal({ kind: 'rack', init: r })").length - 1).toBe(1);
    expect(src.split("init: { ...selected }").length - 1).toBe(1);
    expect(src).toMatch(/\{\.\.\.editButtonProps\(locked, onEdit, /);
  });
});
