// 랙 실장도 39회차 W 확정 3건(모두 낮음 · W Chromium 재현 · 변이 재현) 회귀.
//   R39W-1(시험 공백 · 38회차 시험이 남김): 끌기 끝내기가 미리 보기까지 비우는지를 고정한 시험이 없어, 끝내기가 끄는 것만 비우는 변이가 살아남았다
//     (다시 열린 화면에 옛 'U25 에 놓기' · 초록 테두리가 되살아남). 고침: 끌기 상태 전이를 `rackView.js dragReducer`(순수)로 옮겨 행동으로 시험한다.
//   R39W-2(시험 공백 · 11-26 2회차 B-3 잠금부터): 낡은 화면 잠금이 랙 그림의 끌어 놓기를 막는 배선(`edit={edit && canEdit}`)을 고정한 시험이 없어 `edit={edit}` 변이로
//     잠긴 화면에서 끌어 놓기가 저장됐다. 고침: 편집 판정을 `editing` 한 값으로 모아 랙 기둥 · 랙 고치기 · 상세 · 미배치 목록에 넘기고 배선을 고정한다.
//   R39W-3(틀린 화면 · 11-26 2회차 C6 합계 낡음 × B-3 잠금부터): 끌어 놓은 뒤 다시 불러오기가 실패해도 랙 머리 · 사용 U 타일이 '다시 불러오는 중…' 으로 남았다.
//     고침: `rackView.js staleTotalsNote`(낡은 화면이면 '다시 불러오지 못함') · `roomSummary().staleNote` 를 타일과 랙 머리가 함께 쓴다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { dragReducer, DRAG_IDLE, samePreview, staleTotalsNote, roomSummary, viewAfterMove, viewAfterLoadFail } from './rackView.js';
import { RackColumn, RoomTiles } from './RackTool.jsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const noop = () => {};
const pv = (rackId, uStart, ok = true) => ({ rackId, uStart, uSize: 1, ok, reason: '' });

describe('R39W-1: dragReducer — 끌기 상태 전이', () => {
  const info = { type: 'place', id: 'p1', size: 2, face: 'full' };
  it('end — 끄는 것과 미리 보기를 둘 다 비운다(편집 잠김 · dragend · 놓기)', () => {
    expect(dragReducer({ info, preview: pv('k1', 25) }, { type: 'end' })).toEqual(DRAG_IDLE);
    expect(dragReducer({ info: null, preview: pv('k1', 25) }, { type: 'end' })).toEqual(DRAG_IDLE);   // 미리 보기만 남은 경우도
    expect(dragReducer(DRAG_IDLE, { type: 'end' })).toBe(DRAG_IDLE);   // 이미 비었으면 같은 상태
  });
  it('start — 새로 끄는 것 · 앞 끌기의 미리 보기는 잇지 않는다', () => {
    expect(dragReducer({ info: null, preview: pv('k1', 25) }, { type: 'start', info })).toEqual({ info, preview: null });
  });
  it('over — 다른 자리 · 판정이면 바꾸고, 같으면 같은 상태(다시 그리지 않게)', () => {
    const s1 = dragReducer({ info, preview: null }, { type: 'over', cand: pv('k1', 3) });
    expect(s1).toEqual({ info, preview: pv('k1', 3) });
    expect(dragReducer(s1, { type: 'over', cand: pv('k1', 3) })).toBe(s1);
    expect(dragReducer(s1, { type: 'over', cand: pv('k1', 4) }).preview.uStart).toBe(4);
    expect(dragReducer(s1, { type: 'over', cand: pv('k1', 3, false) }).preview.ok).toBe(false);
    expect(dragReducer(s1, { type: 'over', cand: pv('k2', 3) }).preview.rackId).toBe('k2');
    expect(dragReducer(s1, { type: 'over', cand: null })).toBe(s1);
  });
  it('leave — 그 랙의 미리 보기만 · room — 미리 보기만(끄는 것은 남는다)', () => {
    const s = { info, preview: pv('k1', 3) };
    expect(dragReducer(s, { type: 'leave', rackId: 'k1' })).toEqual({ info, preview: null });
    expect(dragReducer(s, { type: 'leave', rackId: 'k2' })).toBe(s);
    expect(dragReducer(s, { type: 'room' })).toEqual({ info, preview: null });
    expect(dragReducer({ info, preview: null }, { type: 'room' }).info).toBe(info);
  });
  it('모르는 동작 · 빈 상태', () => {
    const s = { info, preview: null };
    expect(dragReducer(s, { type: 'zzz' })).toBe(s);
    expect(dragReducer(undefined, { type: 'end' })).toBe(DRAG_IDLE);
    expect(samePreview(null, pv('k1', 1))).toBe(false);
    expect(samePreview(pv('k1', 1), pv('k1', 1))).toBe(true);
  });
});

describe('R39W-1 · R39W-2: 배선', () => {
  it('끌기 상태는 dragReducer 하나로 — 끝내기 · 시작은 그 동작을 보낸다 · 상태를 직접 바꾸는 setter 가 없다', () => {
    expect(src).toMatch(/const \[dnd, dispatchDrag\] = useReducer\(dragReducer, DRAG_IDLE\);/);
    expect(src).toMatch(/start: \(d\) => dispatchDrag\(\{ type: 'start', info: d \}\),\n\s*end: \(\) => dispatchDrag\(\{ type: 'end' \}\),/);
    expect(src).not.toMatch(/setPreview\(|setDragInfo\(/);
    expect(src).toMatch(/if \(c && !samePreview\(preview, c\)\) dispatchDrag\(\{ type: 'over', cand: c \}\);/);
    expect(src).toMatch(/const onDragLeaveRack = \(rack\) => \{ dispatchDrag\(\{ type: 'leave', rackId: rack\.id \}\); \};/);
    expect(src).toMatch(/const d = mine \? dragInfo : null;\n\s*drag\.end\(\);/);   // 놓기도 끝내기(41회차 R41W-1 — 이 화면이 시작한 끌기만 쓴다)
    expect(src).toMatch(/useEffect\(\(\) => \{ setSelId\(''\); dispatchDrag\(\{ type: 'room' \}\); loadRoom\(roomId\); \}, \[roomId, loadRoom\]\);/);
    expect(src).toMatch(/drag\.begin\(e, \{ type: 'server', size: 1, face: 'full', \.\.\.u \}, u\.serverId\)/);   // 미배치 서버 끌기도 같은 시작(41회차 R41W-1 — 표식을 싣는 begin)
  });
  it('편집 판정은 editing 한 값 — 정의 한 곳 · 랙 기둥 · 랙 고치기 · 상세 · 미배치 목록이 그 값을 쓴다', () => {
    expect(src.match(/edit && canEdit/g) || []).toHaveLength(1);
    expect(src).toMatch(/const editing = edit && canEdit;/);
    expect(src).toMatch(/<RackColumn rack=\{r\}[^>]*?\n\s*edit=\{editing\} drag=/);
    expect(src).toMatch(/\{editing \? <button type="button" style=\{\{ \.\.\.btn, height: 26, alignSelf: 'flex-start' \}\} aria-label=\{`랙 \$\{r\.name\} 고치기`\}/);
    expect(src).toMatch(/<Detail p=\{selected\} rack=\{selRack\} edit=\{editing\} /);
    expect(src).toMatch(/draggable=\{editing\}\n\s*onDragStart=\{editing \?/);
    expect(src).toMatch(/\{editing && racks\.length \? <button/);
  });
});

describe('R39W-3: 합계 낡음 안내 — 다시 불러오지 못했으면 "불러오는 중" 이 아니다', () => {
  const view = { room: { id: 'r1' }, loadSeq: 1, canEdit: true,
    racks: [{ id: 'k1', name: 'A02', heightU: 42, totals: { usedU: 10 } }, { id: 'k2', name: 'A03', heightU: 42, totals: { usedU: 8 } }],
    places: [{ id: 'p1', rackId: 'k1', uStart: 5, uSize: 2, face: 'full', kind: 'server', label: 'esxi-useast-41' }] };
  const moved = viewAfterMove(view, 'r1', 'p1', 'k2', 24);
  const failed = viewAfterLoadFail(moved, 'r1', 2, { status: 502, message: 'bad gateway' });
  it('staleTotalsNote · roomSummary.staleNote — 다시 불러오는 동안과 실패 뒤를 가른다', () => {
    expect(staleTotalsNote(moved)).toBe('다시 불러오는 중…');
    expect(staleTotalsNote(failed)).toBe('다시 불러오지 못함');
    expect(staleTotalsNote(null)).toBe('다시 불러오는 중…');
    expect(roomSummary(moved)).toMatchObject({ usedStale: true, staleNote: '다시 불러오는 중…' });
    expect(roomSummary(failed)).toMatchObject({ usedStale: true, staleNote: '다시 불러오지 못함' });
  });
  it('사용 U 타일 · 랙 머리가 그 글을 그린다(정적 렌더)', () => {
    const tiles = renderToStaticMarkup(h(RoomTiles, { sum: roomSummary(failed) }));
    expect(tiles).toContain('다시 불러오지 못함'); expect(tiles).not.toContain('불러오는 중');
    expect(renderToStaticMarkup(h(RoomTiles, { sum: roomSummary(moved) }))).toContain('다시 불러오는 중…');
    const col = (totalsNote) => renderToStaticMarkup(h(RackColumn, {
      rack: failed.racks[1], places: [], mode: 'kind', face: 'front', q: '', selId: '', onPick: noop, edit: false,
      drag: { start: noop, end: noop }, onDragOverRack: noop, onDropRack: noop, onDragLeaveRack: noop, preview: null, totalsNote,
    }));
    expect(col(roomSummary(failed).staleNote)).toContain('합계 다시 불러오지 못함');
    expect(col(roomSummary(failed).staleNote)).not.toContain('불러오는 중');
    expect(col(undefined)).toContain('합계 다시 불러오는 중…');   // 넘기지 않으면 예전 글
  });
  it('배선 — 타일은 sum.staleNote · 랙 기둥은 totalsNote={sum.staleNote}', () => {
    expect(src).toContain('s={sum.usedStale ? sum.staleNote :');
    expect(src).toMatch(/preview=\{preview\} totalsNote=\{sum\.staleNote\} \/>/);
    expect(src).toContain('{rack.totalsStale ? `합계 ${totalsNote}` :');
  });
});
