// 랙 실장도 38회차 R38W-1(낮음 · 11-26 '낡음 표시는 화면 자료에'(`canEdit` 에 `!view.staleErr`) 부터 · W Chromium 재현 · 메인 스크린샷 판독) 회귀.
//   저장 중에 다음 장비를 끌고 있다가 그 저장 뒤 다시 불러오기가 실패하면(낡은 화면 잠금) `edit && canEdit` 가 거짓이 되어 끌던 장비의 onDragEnd · 랙의 onDrop 이 떨어졌다 —
//   브라우저의 dragend 는 왔지만 `drag.end()` 가 불리지 않아 끌기 상태 · 미리 보기가 남았고, 미리 보기 상자('U21 에 놓기') · 초록 테두리 · 흐린 장비는 편집 여부와 상관없이
//   그려져 '다시 시도' · 면 바꾸기 · '편집 끝내기' 뒤에도 남았다(자료는 다치지 않음).
//   고침: 그리기는 `rackView.js dragMarks`(편집 중일 때만) · 편집이 잠기는 순간 끌기 상태를 비운다(효과) · dragend 는 늘 받는다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { dragMarks } from './rackView.js';
import { RackColumn } from './RackTool.jsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const noop = () => {};

describe('R38W-1: dragMarks — 편집 중일 때만 끌기 표시', () => {
  const pv = { rackId: 'k1', uStart: 3, uSize: 1, ok: true };
  it('편집이 아니면 아무것도 그리지 않는다', () => {
    expect(dragMarks(false, { type: 'place', id: 'p1' }, pv, 'k1')).toEqual({ pv: null, dragId: '' });
    expect(dragMarks(undefined, { type: 'place', id: 'p1' }, pv, 'k1')).toEqual({ pv: null, dragId: '' });
  });
  it('편집 중이면 이 랙의 미리 보기 · 끌던 장비 id', () => {
    expect(dragMarks(true, { type: 'place', id: 'p1' }, pv, 'k1')).toEqual({ pv, dragId: 'p1' });
    expect(dragMarks(true, { type: 'place', id: 'p1' }, pv, 'k2')).toEqual({ pv: null, dragId: 'p1' });   // 다른 랙의 미리 보기는 아니다
    expect(dragMarks(true, { type: 'server', id: 'p1', serverId: 's1' }, pv, 'k1').dragId).toBe('');      // 미배치 서버 끌기는 흐릴 장비가 없다
    expect(dragMarks(true, { start: noop, end: noop }, null, 'k1')).toEqual({ pv: null, dragId: '' });    // 끌기 없음(손잡이만)
  });
});

describe('R38W-1: 랙 그림 — 편집이 잠기면 미리 보기 상자 · 초록 테두리 · 흐린 장비가 없다', () => {
  const rack = { id: 'k1', name: 'A03', heightU: 6, pduA: 1, pduB: 1, totals: {} };
  const places = [{ id: 'p1', rackId: 'k1', uStart: 1, uSize: 1, face: 'full', kind: 'server', label: 'useast-11' }];
  const render = (edit) => renderToStaticMarkup(h(RackColumn, {
    rack, places, mode: 'kind', face: 'front', q: '', selId: '', onPick: noop, edit,
    drag: { start: noop, end: noop, type: 'place', id: 'p1', size: 1, face: 'full' },
    onDragOverRack: noop, onDropRack: noop, onDragLeaveRack: noop,
    preview: { rackId: 'k1', uStart: 3, uSize: 1, ok: true },
  }));
  it('편집 중(대조) — 놓기 상자 · 초록 테두리 · 흐린 장비', () => {
    const html = render(true);
    expect(html).toContain('U3 에 놓기');
    expect(html).toMatch(/border:2px solid var\(--green\)/);
    expect(html).toMatch(/opacity:0\.35/);
  });
  it('편집이 잠김(같은 끌기 상태) — 셋 다 없다', () => {
    const html = render(false);
    expect(html).not.toContain('에 놓기');
    expect(html).not.toMatch(/var\(--green\)|var\(--red\)/);
    expect(html).not.toMatch(/opacity:0\.35/);
    expect(html).toContain('useast-11');
  });
});

describe('R38W-1: 배선', () => {
  const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
  it('랙 기둥은 dragMarks 로 그린다 · 끌던 장비 흐림도 그 값으로', () => {
    expect(src).toMatch(/const \{ pv, dragId \} = dragMarks\(edit, drag, preview, rack\.id\);/);
    expect(src).toMatch(/const dragging = !!dragId && dragId === String\(p\.id\);/);
    expect(src).not.toMatch(/const pv = preview && preview\.rackId === rack\.id/);
  });
  it('편집이 잠기면 끌기 상태를 비운다(효과) — 판정은 edit && canEdit', () => {
    expect(src).toMatch(/const editing = edit && canEdit;\n\s*useEffect\(\(\) => \{ if \(!editing\) drag\.end\(\); \}, \[editing, drag\]\);/);
  });
  it('dragend 는 늘 받는다 — 편집 여부로 손잡이를 떼지 않는다(장비 · 미배치 서버 둘 다)', () => {
    expect(src.match(/onDragEnd=\{\(\) => drag\.end\(\)\}/g) || []).toHaveLength(2);
    expect(src).not.toMatch(/onDragEnd=\{edit/);
  });
});
