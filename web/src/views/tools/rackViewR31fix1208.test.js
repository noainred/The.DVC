// 랙 실장도 31회차(전체 디버깅 13회차) 화면 · 시험 축 확정분 수정의 회귀 — 그린 결과로 본다(소스 글자는 배선만).
//   R31W-1 누르는 동안 잠그는 단추에 `disabled` 를 걸어 방금 누른 단추의 키보드 초점이 문서(body)로 빠졌다(되돌리기 확인 · 장비 · 랙 · 이름 창 저장 ·
//          실패 뒤에도 돌아오지 않음 — A/B 재현) → `aria-disabled` + 누름 무시(`lockedButtonProps`) · 잠그는 동안 누를 일이 없는 단추(판 목록 · 취소 · 보이는 것 모두 고르기)만 disabled.
//   R31W-2 랙 종류 창 표 — 감싸지 않아 400px 에서 '지우기' 가 잘리고(본문 overflowX hidden) 긴 이름이 '높이' · '지우기' 를 밀어냈다 → 가로 스크롤로 감싸고 이름만 줄 바꿈 ·
//          지운 줄의 단추가 사라진 뒤에는 이름 칸으로 초점.
//   R31W-4 데모 받아들이기 확인 · 알림 글 — 이름 뒤 '법인' 을 덧붙여 ‘Ashburn 법인’ 법인 처럼 겹쳤다.
import { describe, it, expect } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import { PlaceModal, RackModal, NameModal, TypesModal, DemoNoticeBar } from './RackTool.jsx';
import { RackMaskCensusView, SeenRecordsView } from './RackMaskCensus.jsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOL = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const CENSUS = fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8');
const h = React.createElement;
const noop = () => {};
/** 그린 html 에서 글자가 `label` 인 단추의 여는 태그. */
const buttonTag = (html, label) => {
  const re = new RegExp(`<button[^>]*>${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</button>`);
  const m = html.match(re);
  if (!m) throw new Error(`단추 없음: ${label}`);
  return m[0].slice(0, m[0].indexOf('>') + 1);
};
const locked = (tag) => /\saria-disabled="true"/.test(tag) && !/\sdisabled=""/.test(tag);
const open = (tag) => !/disabled/.test(tag);   // aria-disabled · disabled 둘 다 없다

describe('R31W-1: lockedButtonProps(순수)', () => {
  it('잠그면 aria-disabled + 누름 없음 · disabled 는 싣지 않는다', () => {
    const fn = () => 1;
    expect(V.lockedButtonProps(true, fn)).toEqual({ 'aria-disabled': true, onClick: undefined });
    expect('disabled' in V.lockedButtonProps(true, fn)).toBe(false);
  });
  it('열리면 누름만 — aria-disabled 열쇠 자체가 없다(aria-disabled="false" 를 그리지 않게)', () => {
    const fn = () => 1;
    const p = V.lockedButtonProps(false, fn);
    expect(p).toEqual({ onClick: fn });
    expect(Object.keys(p)).toEqual(['onClick']);
    expect(p.onClick).toBe(fn);
  });
});

describe('R31W-1: 창 단추 — 바쁘면 초점이 남는 잠금, 아니면 열림(그린 결과)', () => {
  const racks = [{ id: 'r1', name: 'A1', heightU: 42 }];
  const placeInit = { id: 'p1', rackId: 'r1', uStart: 3, uSize: 2, face: 'full', kind: 'server', label: '가상화서버 #1' };
  it('장비 창: 장비 빼기 · 저장', () => {
    const busy = renderToStaticMarkup(h(PlaceModal, { init: placeInit, racks, onClose: noop, onSave: noop, onRemove: noop, busy: true, saving: true, error: '' }));
    expect(locked(buttonTag(busy, '장비 빼기'))).toBe(true);
    expect(locked(buttonTag(busy, '저장 중…'))).toBe(true);
    const idle = renderToStaticMarkup(h(PlaceModal, { init: placeInit, racks, onClose: noop, onSave: noop, onRemove: noop, busy: false, saving: false, error: '' }));
    expect(open(buttonTag(idle, '장비 빼기'))).toBe(true);
    expect(open(buttonTag(idle, '저장'))).toBe(true);
  });
  it('장비 창: 다른 저장을 기다리는 중(saving 아님)에도 잠금', () => {
    const html = renderToStaticMarkup(h(PlaceModal, { init: placeInit, racks, onClose: noop, onSave: noop, onRemove: noop, busy: true, saving: false, error: '' }));
    expect(locked(buttonTag(html, '앞 저장을 기다리는 중…'))).toBe(true);
  });
  it('랙 창: 랙 지우기 · 저장', () => {
    const init = { id: 'r1', name: 'A1', heightU: 42 };
    const busy = renderToStaticMarkup(h(RackModal, { init, types: [], onClose: noop, onSave: noop, onRemove: noop, busy: true, saving: true, error: '' }));
    expect(locked(buttonTag(busy, '랙 지우기(빈 랙만)'))).toBe(true);
    expect(locked(buttonTag(busy, '저장 중…'))).toBe(true);
    const idle = renderToStaticMarkup(h(RackModal, { init, types: [], onClose: noop, onSave: noop, onRemove: noop, busy: false, saving: false, error: '' }));
    expect(open(buttonTag(idle, '랙 지우기(빈 랙만)'))).toBe(true);
    expect(open(buttonTag(idle, '저장'))).toBe(true);
  });
  it('이름 창: 지우기 · 저장(빈 이름이면 바쁘지 않아도 잠금)', () => {
    const p = { title: '전산실 이름', onClose: noop, onSave: noop, onRemove: noop, removeLabel: '전산실 지우기(랙이 없을 때만)', error: '' };
    const busy = renderToStaticMarkup(h(NameModal, { ...p, init: '전산실 A', busy: true, saving: true }));
    expect(locked(buttonTag(busy, '전산실 지우기(랙이 없을 때만)'))).toBe(true);
    expect(locked(buttonTag(busy, '저장 중…'))).toBe(true);
    const idle = renderToStaticMarkup(h(NameModal, { ...p, init: '전산실 A', busy: false, saving: false }));
    expect(open(buttonTag(idle, '전산실 지우기(랙이 없을 때만)'))).toBe(true);
    expect(open(buttonTag(idle, '저장'))).toBe(true);
    const empty = renderToStaticMarkup(h(NameModal, { ...p, init: '  ', busy: false, saving: false }));
    expect(locked(buttonTag(empty, '저장'))).toBe(true);
  });
  it('랙 종류 창: 지우기 · 추가(빈 이름이면 잠금)', () => {
    const types = [{ id: 't1', name: '서버 랙 42U', heightU: 42 }];
    const busy = renderToStaticMarkup(h(TypesModal, { types, onClose: noop, onAdd: noop, onRemove: noop, busy: true, error: '' }));
    expect(locked(buttonTag(busy, '지우기'))).toBe(true);
    expect(locked(buttonTag(busy, '앞 저장을 기다리는 중…'))).toBe(true);   // 48회차 R48W-1: 누른 단추를 모르면 '추가 중…' 이라 단정하지 않는다(그린 창은 누르기 전)
    const idle = renderToStaticMarkup(h(TypesModal, { types, onClose: noop, onAdd: noop, onRemove: noop, busy: false, error: '' }));
    expect(open(buttonTag(idle, '지우기'))).toBe(true);
    expect(locked(buttonTag(idle, '추가'))).toBe(true);   // 처음 이름 칸은 비어 있다
  });
  it('데모 안내 줄 · 가림 집계(다시 세기 · 기록 보기 · 고른 것 지우기)', () => {
    const notice = { text: '데모 자료가 남아 있습니다.', accept: { corpId: 'ashburn', name: 'Ashburn 법인' } };
    expect(locked(buttonTag(renderToStaticMarkup(h(DemoNoticeBar, { notice, busy: true, onAccept: noop })), '실제 자료로 받아들이기'))).toBe(true);
    expect(open(buttonTag(renderToStaticMarkup(h(DemoNoticeBar, { notice, busy: false, onAccept: noop })), '실제 자료로 받아들이기'))).toBe(true);
    expect(locked(buttonTag(renderToStaticMarkup(h(RackMaskCensusView, { data: null, err: null, busy: true, onReload: noop })), '세는 중…'))).toBe(true);
    expect(open(buttonTag(renderToStaticMarkup(h(RackMaskCensusView, { data: null, err: null, busy: false, onReload: noop })), '다시 세기'))).toBe(true);
    const seen = (p) => renderToStaticMarkup(h(SeenRecordsView, { cap: null, sat: null, busy: false, err: null, msg: '', list: null, sel: new Set(), items: [], onLoad: noop, onPickAll: noop, onForget: noop, onToggle: noop, ...p }));
    expect(locked(buttonTag(seen({ busy: true }), '지금 쓰이지 않는 기록 보기'))).toBe(true);
    expect(open(buttonTag(seen({}), '지금 쓰이지 않는 기록 보기'))).toBe(true);
  });
});

describe('R31W-1: 배선 — disabled 는 잠그는 동안 누를 일이 없는 단추에만', () => {
  /** `disabled={` (aria- 제외)가 걸린 `<button` 조각들(같은 태그 안의 글자까지). */
  const disabledButtons = (src) => {
    const out = [];
    const re = /(?<!aria-)disabled=\{/g;
    let m;
    while ((m = re.exec(src))) {
      const tags = ['<button', '<input', '<Select'].map((t) => [t, src.lastIndexOf(t, m.index)]).sort((a, b) => b[1] - a[1]);
      if (tags[0][0] === '<button') out.push(src.slice(tags[0][1], src.indexOf('</button>', tags[0][1])));
    }
    return out;
  };
  it('RackTool: 판 목록 단추 · 확인 단계 취소 둘뿐(30회차가 고정) — 나머지 잠금은 lockedButtonProps', () => {
    const list = disabledButtons(TOOL);
    expect(list).toHaveLength(2);
    expect(list[0]).toContain('onClick={() => pickVersion(v.id)}');
    expect(list[1]).toContain('ref={cancelRef}');
    for (const s of [
      // 32회차: 잠금 모양도 같은 도우미의 세 번째 인자로(rackFocus1208 이 모든 호출 자리를 훑는다)
      '{...lockedButtonProps(busy, () => onAccept(notice.accept), { ...btn, height: 28 })}>실제 자료로 받아들이기</button>',
      // 61회차: 장비 · 랙 창은 rev 를 모르는 동안도 잠근다(`locked = busy || !!hold` — rackViewR61fix1221)
      '{...lockedButtonProps(locked, onRemove, { ...btn, color: \'#fecaca\' })}>장비 빼기</button>',
      '{...lockedButtonProps(locked, onRemove, { ...btn, color: \'#fecaca\' })}>랙 지우기(빈 랙만)</button>',
      '{...lockedButtonProps(busy, onRemove, { ...btn, color: \'#fecaca\' })}>{removeLabel}</button>',
      '{...lockedButtonProps(busy || !v.trim(), () => onSave(v), btnPri)}>',
      '{...lockedButtonProps(busy, restore, { ...btnPri, background: \'var(--red)\', borderColor: \'var(--red)\', color: \'#ffffff\' })}>{busy ? \'되돌리는 중…\' : \'되돌리기 확인\'}</button>',
      '{...lockedButtonProps(!!exporting, exportXlsx, btn)}',
      "{...lockedButtonProps(locked || !name.trim(), add, btnPri)}>{typeButtonText('add', { busy, acting })}</button>",   // 48회차 R48W-1 → 49회차 R49W-2: 잠금은 동작 하나 전부(typesLocked)
    ]) expect(TOOL).toContain(s);
    expect(TOOL.split('{...lockedButtonProps(locked, () => onSave(f, f0), btnPri)}>{saveText(busy, saving, hold)}</button>')).toHaveLength(3);   // 장비 · 랙 저장 둘(61회차 rev 잠금)
  });
  it('가림 집계: 보이는 것 모두 고르기 하나뿐(누르면 고른 것만 바뀐다 — 26회차가 고정)', () => {
    const list = disabledButtons(CENSUS);
    expect(list).toHaveLength(1);
    expect(list[0]).toContain('보이는 것 모두 고르기');
    expect(CENSUS).toContain('{...lockedButtonProps(busy, onReload, { ...btn, minWidth: 96 })}>');
    expect(CENSUS).toContain('{...lockedButtonProps(busy, onLoad, btn)}>지금 쓰이지 않는 기록 보기</button>');
    expect(CENSUS).toContain('{...lockedButtonProps(busy || !items.length, onForget, { ...btn, borderColor: items.length ? \'var(--red)\' : \'var(--border)\' })}>');
  });
});

describe('R31W-2: 랙 종류 표 — 감싸기 · 긴 이름 줄 바꿈 · 지운 뒤 이름 칸 초점', () => {
  const long = 'L'.repeat(64);
  const html = renderToStaticMarkup(h(TypesModal, { types: [{ id: 't1', name: long, heightU: 48 }], onClose: noop, onAdd: noop, onRemove: noop, busy: false, error: '' }));
  it('표는 가로 스크롤 상자 안에', () => {
    expect(html).toMatch(/<div style="overflow-x:auto;max-width:100%"><table style="width:100%;font-size:12px">/);
  });
  it('이름 칸은 줄을 바꾸고 높이 · 단추 칸은 한 줄', () => {
    const row = html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
    expect(row).toContain(`<td style="white-space:normal;overflow-wrap:anywhere">${long}</td>`);   // 전역 td 는 nowrap — normal 이 없으면 줄을 바꾸지 않는다(Chromium)
    expect(row).toMatch(/<td style="text-align:right;white-space:nowrap" data-sort="48">48U<\/td>/);
    expect(row).toMatch(/<td style="text-align:right;white-space:nowrap"><button/);
  });
  // 32회차 R32W-3: 31회차의 '지운 뒤 조건 없이 이름 칸으로' 는 그 사이 사용자가 옮긴 초점을 빼앗았다 — 이제 공용 규칙(초점이 body 로 빠졌을 때만)이
  //   창의 복구 자리 값(이름 칸 id)으로 옮긴다(rackFocus1208 이 행동을 본다). 부르는 쪽이 성공 여부를 돌려주는 것은 그대로(추가 뒤 이름 비우기 등).
  it('지운 줄의 단추가 사라지면 공용 규칙이 이름 칸으로(부르는 쪽은 성공 여부를 돌려준다 · 취소면 false)', () => {
    expect(TOOL).not.toMatch(/nameRef/);
    expect(TOOL).toContain('<div data-focus-rescue="rk-type-name" ');
    expect(TOOL).toContain('<input id="rk-type-name" style={sel} value={name}');
    expect(TOOL).toContain("{...lockedButtonProps(locked, () => act({ kind: 'remove', id: t.id }, () => onRemove(t.id)), btn)}>{typeButtonText('remove', { busy, acting, id: t.id })}</button>");   // 48회차 R48W-1: 누른 단추를 기억(act) · 글은 typeButtonText · 49회차 R49W-2: 잠금은 typesLocked
    expect(TOOL).toContain("을(를) 지울까요?`)) return false; return typesRun(async () => { const r = await run({ op: 'type.remove', id }, { okText: '랙 종류를 지웠습니다.', closeModal: false, reloadTree: reloadAfterTypes }); if (r) await reloadAfterTypes(); return !!r; }); }} />");   // 50회차 R50W-1 — 부모의 수(typesRun)를 지난다 · 53회차 R53W-1: 다시 읽기는 잠금 도우미로 · 60회차 R60W-2: 결과 모름 뒤 다시 읽기도
  });
});

describe("R31W-4: 데모 받아들이기 글 — 이름 뒤 '법인' 을 덧붙이지 않는다", () => {
  const corps = [{ id: 'ashburn', name: 'Ashburn 법인', writable: true }];
  const notice = V.demoNoticeOf([{ corpId: 'ashburn', places: 3, racks: 1 }], corps, 'ashburn');
  it('표시 이름이 이미 \'… 법인\' 이어도 겹치지 않는다', () => {
    expect(notice.accept).toEqual({ corpId: 'ashburn', name: 'Ashburn 법인' });
    const ask = V.demoAcceptConfirmText(notice.accept.name);
    expect(ask.startsWith('‘Ashburn 법인’ 원장의 데모(mock) 표시를 모두 지울까요?')).toBe(true);
    expect(ask).not.toMatch(/법인’ 법인/);
    expect(V.demoAcceptDoneText(notice.accept.name)).toBe('‘Ashburn 법인’의 데모 표시를 지웠습니다 — 실제 자료로 받아들였습니다.');
  });
  it('이름이 비면 \'이 법인\'', () => {
    expect(V.demoAcceptConfirmText('').startsWith('이 법인 원장의 데모(mock)')).toBe(true);
    expect(V.demoAcceptDoneText('  ')).toBe('이 법인의 데모 표시를 지웠습니다 — 실제 자료로 받아들였습니다.');
    expect(V.demoAcceptDoneText(undefined)).toBe('이 법인의 데모 표시를 지웠습니다 — 실제 자료로 받아들였습니다.');
  });
  it('알림은 demoAcceptDoneText 를 쓴다(이름을 한 번만)', () => {
    expect(TOOL).toContain('okText: demoAcceptDoneText(a.name), closeModal: false }');   // 대상 법인은 보낼 연산에서(64회차 R64W-2)
    expect(TOOL).not.toContain('법인의 데모 표시를 지웠습니다');
  });
});
