// 랙 실장도 41회차 W 확정 2건(모두 낮음 · W Chromium 재현 · 변이 재현 · 메인 Chromium 확인) 회귀.
//   R41W-1(틀린 쓰기 · 1차 11-20 부터): 끄는 도중 끌던 장비 단추가 화면에서 빠지면(앞 놓기의 저장이 끝나 그 장비가 다른 랙으로 다시 그려짐 · 다시 불러오기) React 는 dragend 를
//     받지 못해 끄는 것 · 미리 보기 · 흐린 장비가 남았고, 그 뒤 바깥 끌기(링크 · 글 · 파일)를 랙에 놓으면 남은 끄는 것으로 판정해 그 장비를 옮겨 저장했다(W: 'A01 U37 자리로 옮겼습니다').
//     고침: ① 끌기마다 표식(dataTransfer 형식 `RACK_DRAG_TYPE` + 토큰)을 싣고 랙은 그 표식이 든 끌기만 받는다(`ownsDrag`) ② 끝 신호를 단추 노드에도 직접 건다(문서 밖 노드의
//     dragend 는 React 뿌리까지 오지 않지만 노드에 단 처리기는 받는다 — Chromium 실측) ③ 그래도 못 받으면 다음 포인터 움직임(단추를 놓은 뒤 — `pointerEndsDrag`)에서 비운다.
//   R41W-2(시험 공백 · 11-26 `44b70f80` 부터): 편집 띠의 '전산실 이름 · 삭제' · '+ 랙' · '+ 수동 장비' 가 낡은 화면 잠김 · 쓰기 범위 밖에서 숨는 조건(`view && canEdit`)을 고정한
//     시험이 없어 `view` 만 보는 변이가 살아남았다. 고침: 띠를 `EditBand` 로 떼어 정적 렌더로 본다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RACK_DRAG_TYPE, newDragToken, markDragData, ownsDrag, pointerEndsDrag } from './rackView.js';
import { EditBand } from './RackTool.jsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const fakeDt = ({ failCustom = false } = {}) => {
  const data = new Map();
  return {
    effectAllowed: 'none', data,
    setData(t, v) { if (failCustom && t.startsWith(RACK_DRAG_TYPE)) throw new Error('no custom'); data.set(t.toLowerCase(), String(v)); },
    get types() { return Object.freeze([...data.keys()]); },
  };
};

describe('R41W-1: 끌기 표식 — 이 화면이 시작한 그 끌기만 받는다', () => {
  it('newDragToken — 끌기마다 다르고 소문자 · 숫자뿐(형식 이름은 브라우저가 소문자로 바꾼다)', () => {
    const a = newDragToken(); const b = newDragToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-z]+$/);
    expect(b).toMatch(/^[0-9a-z]+$/);
  });
  it('markDragData — 글과 표식을 싣고 토큰을 돌려준다 · 옮기기면 effectAllowed=move · 표식을 못 실으면 ""', () => {
    const dt = fakeDt();
    const tok = markDragData(dt, 'p1', { move: true });
    expect(tok).toMatch(/^[0-9a-z]+$/);
    expect(dt.data.get('text/plain')).toBe('p1');
    expect(dt.types).toContain(RACK_DRAG_TYPE + tok);
    expect(dt.effectAllowed).toBe('move');
    const dt2 = fakeDt();
    markDragData(dt2, 'srv-1');
    expect(dt2.effectAllowed).toBe('none');   // 미배치 서버 끌기는 예전처럼 정하지 않는다
    expect(markDragData(fakeDt({ failCustom: true }), 'p1')).toBe('');
    expect(markDragData(null, 'p1')).toBe('');
  });
  it('ownsDrag — 끄는 것이 없거나 · 표식이 다르거나 없는 끌기(바깥 링크 · 다른 끌기)는 아니다', () => {
    const dt = fakeDt();
    const tok = markDragData(dt, 'p1');
    const info = { type: 'place', id: 'p1', token: tok };
    expect(ownsDrag(info, dt.types)).toBe(true);
    expect(ownsDrag(null, dt.types)).toBe(false);
    expect(ownsDrag(info, ['text/uri-list', 'text/plain', 'text/html'])).toBe(false);   // W 재현: 상세 칸의 'iDRAC 웹 콘솔 열기' 링크를 끌어 놓음
    expect(ownsDrag(info, ['Files'])).toBe(false);
    expect(ownsDrag(info, [RACK_DRAG_TYPE + newDragToken()])).toBe(false);   // 다른 끌기의 표식(다른 창 · 앞 끌기)
    expect(ownsDrag(info, undefined)).toBe(false);
    expect(ownsDrag(info, [])).toBe(false);
    expect(ownsDrag({ type: 'place', id: 'p1', token: '' }, ['text/plain'])).toBe(true);   // 표식을 싣지 못한 끌기는 예전 판정
  });
  it('pointerEndsDrag — 단추를 놓은 뒤의 움직임만', () => {
    expect(pointerEndsDrag({ buttons: 0 })).toBe(true);
    expect(pointerEndsDrag({ buttons: 1 })).toBe(false);
    expect(pointerEndsDrag(null)).toBe(false);
    expect(pointerEndsDrag({})).toBe(false);
  });
  it('배선 — 랙 놓는 자리는 형식 목록을 넘기고 · 놓기 · 미리 보기는 ownsDrag 로 거른다 · 끌기 시작은 drag.begin(표식 · 단추 노드의 dragend) · 포인터 그물', () => {
    expect(src).toContain('onDragOverRack(rack, yOf(e), e.dataTransfer?.types)');
    expect(src).toContain('onDropRack(rack, yOf(e), e.dataTransfer?.types)');
    expect(src).toContain('if (!ownsDrag(dragInfo, types)) { if (dragInfo || preview) drag.end(); return; }');
    expect(src).toContain('const mine = ownsDrag(dragInfo, types);\n    const c = mine ? candOf(rack, y) : null;\n    const d = mine ? dragInfo : null;\n    drag.end();');
    expect(src).toContain("const token = markDragData(e.dataTransfer, plain, o);");
    expect(src).toContain("if (el && typeof el.addEventListener === 'function') el.addEventListener('dragend', () => dispatchDrag({ type: 'end' }), { once: true });");
    expect(src).toContain("dispatchDrag({ type: 'start', info: { ...d, token } });");
    expect(src).toContain("onDragStart={edit ? (e) => drag.begin(e, { type: 'place', id: p.id, size: p.uSize, face: p.face }, p.id, { move: true }) : undefined}");
    expect(src).toContain("onDragStart={editing ? (e) => drag.begin(e, { type: 'server', size: 1, face: 'full', ...u }, u.serverId) : undefined}");
    // 포인터 그물은 42회차부터 `attachPointerNet`(행동 시험 — rackViewR42fix1208) — 끄는 동안만 붙이고 끝나면 뗀다
    expect(src).toContain("useEffect(() => (dragInfo ? attachPointerNet(window, drag.end) : undefined), [dragInfo, drag]);");
    // 끌기를 시작하는 곳은 둘뿐 — 모두 표식을 싣는 begin 으로(표식 없는 start 를 직접 부르지 않는다)
    expect(src.split('drag.start(').length - 1).toBe(0);
    expect(src.split('drag.begin(').length - 1).toBe(2);
  });
});

describe('R41W-2: 편집 띠 — 전산실 단추는 그 전산실을 쓸 수 있을 때만', () => {
  const view = { room: { id: 'r1', name: '2층 전산실' } };
  const base = { corpWritable: true, corpId: 'c1', siteId: 's1', siteName: 'Ashburn', view, canEdit: true, firstRackId: 'k1', onOpen: () => {} };
  const has = (props) => { const html = renderToStaticMarkup(h(EditBand, { ...base, ...props })); return (t) => html.includes(`>${t}</button>`); };
  it('쓸 수 있으면 여섯 단추', () => {
    const a = has({});
    for (const t of ['+ 데이터센터', '+ 전산실', '데이터센터 이름 · 삭제', '전산실 이름 · 삭제', '+ 랙', '+ 수동 장비']) expect(a(t)).toBe(true);
  });
  it('낡은 화면 잠김 · 쓰기 범위 밖(canEdit=false) — 전산실 단추 셋은 없다 · 법인 단추는 법인 쓰기 범위대로', () => {
    const a = has({ canEdit: false });
    for (const t of ['전산실 이름 · 삭제', '+ 랙', '+ 수동 장비']) expect(a(t)).toBe(false);
    for (const t of ['+ 데이터센터', '+ 전산실', '데이터센터 이름 · 삭제']) expect(a(t)).toBe(true);
  });
  it('화면 자료가 없거나 · 랙이 없으면', () => {
    const a = has({ view: null });
    for (const t of ['전산실 이름 · 삭제', '+ 랙', '+ 수동 장비']) expect(a(t)).toBe(false);
    const b = has({ firstRackId: '' });
    expect(b('+ 수동 장비')).toBe(false);
    expect(b('+ 랙')).toBe(true);
  });
  it('법인 쓰기 범위 밖 · 데이터센터를 고르지 않음', () => {
    const a = has({ corpWritable: false });
    for (const t of ['+ 데이터센터', '+ 전산실', '데이터센터 이름 · 삭제']) expect(a(t)).toBe(false);
    const b = has({ siteId: '' });
    expect(b('+ 데이터센터')).toBe(true);
    for (const t of ['+ 전산실', '데이터센터 이름 · 삭제']) expect(b(t)).toBe(false);
  });
  it('배선 — 화면은 띠에 canEdit 를 넘긴다(편집 중일 때만 띠)', () => {
    expect(src).toContain('{edit ? <EditBand corpWritable={corpWritable} corpId={corpId} siteId={siteId}');
    expect(src).toContain('view={view} canEdit={canEdit} firstRackId={racks[0]?.id || \'\'}');
  });
});
