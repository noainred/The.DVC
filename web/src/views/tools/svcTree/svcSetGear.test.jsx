/**
 * 스토리지 · 네트워크 장비 직접 넣기(시안 README 15 · 16절, 결정 81 ~ 98) — 글 · 보낼 본문 · 적는 칸 검사(순수 함수)와 그린 결과. 누름 · 초점 · 스크롤은 Chromium 으로 본다.
 *   시안의 글은 docs/design/svc-inventory-vcenter-tree/SplitSetGear2 · SplitSetGearHand · SplitSetGearAdd · 400px 의 HTML 에서 직접 읽어 견준다(이름 · 수는 예시라 같은 값을 넣어 만든다).
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as G from './svcSetGear.js';
import * as S from './svcSetText.js';
import { GearList } from './GearDlg.jsx';
import { FindBox, FindErr } from './AddDlg.jsx';
import { TreeRow, Toast, ChangesCard } from './Settings.jsx';
import { MoveDlg, PickVmDlg, AskDlg } from './SetDialogs.jsx';

const here = path.dirname(fileURLToPath(import.meta.url)); const root = path.resolve(here, '../../../../..');
const design = (f) => fs.readFileSync(path.join(root, 'docs/design/svc-inventory-vcenter-tree', `${f}.dc.html`), 'utf8').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
const read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
const KR = { name: 'KR-Central', kind: 'corp', multi: true };
const row = (o) => ({ key: 'k', n: 'x', model: '', kind: '', put: [], putN: 0, ...o });

describe('시안의 글', () => {
  const set = design('SplitSetGear2'); const hand = design('SplitSetGearHand'); const add = design('SplitSetGearAdd'); const setN = design('SplitSetGearNarrow'); const handN = design('SplitSetGearHandNarrow'); const addN = design('SplitSetGearAddNarrow');
  it('고른 폴더 칸 — 이름표 · 단추 · 안내', () => {
    for (const g of G.GEARS) { expect(set).toContain(`${G.GEAR[g].title}…`); expect(set).toContain(G.GEAR[g].label); expect(setN).toContain(G.gearNote(g, { narrow: true })); }
    expect(set).toContain(G.gearNote('st')); expect(set).toContain(G.gearNote('net')); expect(set).toContain(G.HAND_TAG);
    expect(G.gearNote('net', { hand: true })).toBe(G.gearNote('net'));
  });
  it('네트워크 장비 창(넓음) — 부제 · 안내 · 적는 칸 · 아래 줄 · 단추', () => {
    for (const t of [G.GEAR.net.title, G.gearIntro('net', '20.Commerce', false), G.gearHints('net', { addr: true }, false)[1], G.GEAR.net.hand, G.handAbout('net'), G.handLaw(KR), G.gearFoot('net', { picked: 2, hand: true }).join(''), G.gearGo(3)]) expect(hand).toContain(t);
    for (const c of G.gearColumns('net', { addr: true })) expect(hand).toContain(c[1]);
  });
  it('스토리지 창(넓음) — 칸 · 아래 줄은 15절 그대로, 부제 · 안내 · 적는 칸은 16절의 틀로(결정 98)', () => {
    for (const t of [G.GEAR.st.title, G.gearFoot('st', { picked: 2 }).join(''), G.gearGo(2), ...G.gearColumns('st', { addr: true }).map((c) => c[1])]) expect(add).toContain(t);
    expect(G.gearIntro('st', '20.Commerce', false)).toBe('‘20.Commerce’ 에 넣을 스토리지를 찾아서 고르거나, 등록 안 된 스토리지는 아래에 적어 넣습니다.');
    expect(G.gearHints('st', { addr: true }, false)[1]).toBe('포탈에 등록된 스토리지와 이 법인에 직접 적어 둔 스토리지의 이름 · 모델 · 관리 주소에서 찾습니다. 여러 개는 띄어쓰기 · 쉼표 · 줄바꿈으로 나눕니다.');
  });
  it('좁은 창 — 부제 · 맞는 것 없음 · 적는 칸 · 아래 줄', () => {
    for (const t of [G.gearIntro('st', '20.Commerce', true), ...G.gearNone('st', ['nas-krc'], KR, false), G.GEAR.st.hand, G.handAbout('st'), G.handLaw(KR), G.gearFoot('st', { hand: true, narrow: true }).join(''), G.gearGo(1)]) expect(handN).toContain(t);
    for (const t of [G.gearIntro('net', '20.Commerce', true), G.gearFoot('net', { picked: 2, narrow: true }).join('')]) expect(addN).toContain(t);
  });
  it('바꾼 곳 — 꼬리표와 ‘이름 → 폴더’, 되돌리기는 그 폴더에서만 뺀다', () => {
    const c = { t: 'net', k: 'f:2', key: 'cvp:1', name: 'sw-krc-mgmt-01', to: '20.Commerce' }; const l = S.changeLine('vc1', c);
    expect([l.tag, l.text, l.teal]).toEqual(['네트워크', 'sw-krc-mgmt-01 → 20.Commerce', true]); expect(l.op).toEqual({ op: 'gear.remove', vc: 'vc1', k: 'f:2', keys: ['cvp:1'] }); expect(set).toContain(`네트워크${l.text}되돌리기`);
    expect(S.changeLine('vc1', { ...c, t: 'st' }).tag).toBe('스토리지'); expect(S.changeLine('vc1', { ...c, gone: 'sure' }).sub).toBe('지금은 없는 장비'); expect(S.changeLine('vc1', { ...c, off: 'lost', was: '옛 폴더' }).sub).toBe('넣은 폴더(옛 폴더)를 찾지 못해 위 폴더에 둠');
    expect(read('Settings.jsx')).toContain("key={`${c.t}|${c.k ?? ''}|${c.key ?? ''}`}");   // 한 폴더에 여럿을 넣으므로 폴더만으로는 줄이 겹친다
  });
});

describe('찾은 줄', () => {
  it('이 폴더에 이어진 근거 — 확정 · 추정(스토리지) · 후보(네트워크) · 직접 넣음 · 없음', () => {
    expect(G.basisOf('st', row({ how: 'sure', why: 'one' }))).toEqual({ tone: 'sure', text: '확정', why: 'SAN 조닝' }); expect(G.basisOf('st', row({ how: 'guess', why: 'many' }))).toEqual({ tone: 'guess', text: '추정', why: 'SAN 조닝' });
    expect(G.basisOf('net', row({ how: 'guess', why: 'desc' }))).toEqual({ tone: 'guess', text: '후보', why: '포트 설명에 서버 이름' }); expect(G.basisOf('net', row({ how: 'sure', why: 'port' })).why).toBe('직접 맞춘 포트'); expect(G.basisOf('net', row({ how: 'sure', why: 'wwn' })).why).toBe('HBA WWN 로그인');
    expect(G.basisOf('net', row({ here: true }))).toEqual({ tone: 'hand', text: '직접 넣음', why: '' }); expect(G.basisOf('net', row({ here: true, how: 'sure', why: 'port' })).text).toBe('확정'); expect(G.basisOf('st', row({}))).toBeNull();
    expect(G.basisOf('st', row({ how: 'sure', why: '모르는 값' })).why).toBe('');
  });
  it('직접 넣어 둔 폴더 — 여러 곳이면 ‘외 N’', () => {
    expect(G.gearPlace(row({ here: true }))).toEqual({ t: 'here', text: '이미 이 폴더에 있음' }); expect(G.gearPlace(row({ here: true }), true).text).toBe('이미 있음'); expect(G.gearPlace(row({}))).toEqual({ t: 'none', text: '없음' });
    expect(G.gearPlace(row({ put: ['10.Platform'], putN: 1 })).text).toBe('10.Platform'); expect(G.gearPlace(row({ put: ['10.Platform'], putN: 2 })).text).toBe('10.Platform 외 1'); expect(G.gearPlace(row({ putN: 2 })).text).toBe('다른 폴더 외 1');
  });
  it('관리 주소는 볼 수 있을 때만 — 칸 · 안내에서 함께 뺀다', () => {
    for (const g of G.GEARS) { expect(G.gearColumns(g, { addr: false }).some((c) => c[0] === 'addr')).toBe(false); expect(G.gearColumns(g, { addr: true }).some((c) => c[0] === 'addr')).toBe(true); expect(G.gearHints(g, { addr: false }, false).join()).not.toContain('관리 주소'); expect(G.gearHints(g, { addr: true }, true).join()).toContain('관리 주소'); }
  });
  it('정렬 — 근거는 확정 · 후보 · 직접 넣음 차례, 없는 값은 null(늘 뒤)', () => {
    const v = (o) => G.gearSortValue('net', row(o), 'how'); expect([v({ how: 'sure' }), v({ how: 'guess' }), v({ here: true }), v({})]).toEqual([0, 1, 2, null]);
    expect(G.gearSortValue('net', row({}), 'put')).toBeNull(); expect(G.gearSortValue('net', row({}), 'addr')).toBeNull(); expect(G.gearSortValue('net', row({ kind: 'L4 스위치' }), 'kind')).toBe('L4 스위치');
  });
  it('맞는 것이 없을 때 — 읽지 못한 등록부가 있으면 ‘없습니다’ 라고 단정하지 않는다', () => {
    expect(G.gearNone('net', ['a'], KR, true)[0]).toBe('‘a’ 에 맞는 장비를 찾지 못했습니다.'); expect(G.gearNone('net', ['a', 'b'], KR, false)[0]).toBe('적은 말에 맞는 장비가 KR-Central 법인에 없습니다.');
    expect(G.gearNone('st', ['a'], { name: 'vc-9', kind: 'vc' }, false)[0]).toBe('‘a’ 에 맞는 스토리지가 vc-9 에 없습니다.');
    expect(G.issueTexts({ reason: '읽지 못함' })).toEqual(['읽지 못함']); expect(G.issueTexts({ reason: ['a', 'b', '', null, 'a'] })).toEqual(['a', 'b']); expect(G.issueTexts(undefined)).toEqual([]);
  });
});

describe('적어 넣기', () => {
  const H = (o) => ({ ...G.HAND_EMPTY, ...o });
  it('이름과 종류가 있어야 넣는다 — 하나만 적으면 적다 만 것(말없이 빼고 넣지 않는다)', () => {
    expect(G.handStarted(H({}))).toBe(false); expect(G.handStarted(H({ name: '  ' }))).toBe(false); expect(G.handStarted(H({ memo: 'a' }))).toBe(true); expect(G.handReady(H({ name: 'a' }))).toBe(false); expect(G.handReady(H({ name: ' ', kind: 'x' }))).toBe(false); expect(G.handReady(H({ name: 'a', kind: 'x' }))).toBe(true);
    expect(G.handMissing(H({ memo: 'a' }))).toEqual({ name: '이름을 적어 주세요.', kind: '종류를 골라 주세요.' }); expect(G.handMissing(H({ name: 'a', kind: 'x' }))).toEqual({});
  });
  it('같은 이름(대소문자 · 앞뒤 공백 무시)이 보이면 위에서 고르라고 한다', () => {
    const rows = [row({ n: 'LB-Commerce-01' }), row({ n: 'sw-1', here: true })]; expect(G.sameName(rows, ' lb-commerce-01 ')).toBe('‘LB-Commerce-01’ 은 이미 있는 장비입니다. 위에서 찾아 고르십시오.'); expect(G.sameName(rows, 'SW-1')).toBe('‘sw-1’ 은 이미 이 폴더에 있습니다.'); expect(G.sameName(rows, 'lb')).toBe(''); expect(G.sameName(null, '')).toBe('');
  });
  it('고른 것과 적은 것을 요청 하나로 — 적은 것이 없으면 hand 를 싣지 않는다', () => {
    const node = { vc: 'vc1', k: 'f:2' }; expect(G.placeGearBody(node, 'net', ['a', 'b'], H({ name: ' lb ', kind: 'L4 스위치' }))).toEqual({ op: 'gear.place', vc: 'vc1', to: 'f:2', g: 'net', keys: ['a', 'b'], hand: { name: 'lb', kind: 'L4 스위치', model: '', memo: '' } });
    expect(G.placeGearBody(node, 'st', ['a'], null)).toEqual({ op: 'gear.place', vc: 'vc1', to: 'f:2', g: 'st', keys: ['a'] });
  });
  it('단추 글 · 아래 줄', () => {
    expect([G.gearGo(0), G.gearGo(1), G.gearGo(1200)]).toEqual(['넣기', '1대 넣기', '1,200대 넣기']); expect(G.gearFoot('net', { picked: 3 })[0]).toBe(''); expect(G.gearFoot('st', { hand: true })).toEqual(['적은 것 1', '']);
  });
  it('법인이 없는 vCenter — 법인 이름을 지어내지 않는다', () => {
    expect(G.handLaw({ name: 'vc-9', kind: 'vc' })).toBe('이 폴더의 vCenter(vc-9)에만 속하는 장비로 정해집니다. 관리 주소는 적지 않습니다.'); expect(G.handLaw(null)).toBe('법인은 이 폴더의 법인으로 정해집니다. 관리 주소는 적지 않습니다.');
  });
  it('고친 것이 없는가', () => { const r = row({ n: 'a', kind: 'x', memo: undefined }); expect(G.sameHand(r, H({ name: 'a ', kind: 'x' }))).toBe(true); expect(G.sameHand(r, H({ name: 'a', kind: 'y' }))).toBe(false); });
});

describe('알림', () => {
  it('넣기 · 빼기 · 고치기 · 되돌리기', () => {
    const t = (body, r, x) => S.doneText(body, r, x); expect(t({ op: 'gear.place' }, { moved: 3, hand: true })).toBe('3대를 넣었습니다.'); expect(t({ op: 'gear.place' }, { moved: 0 })).toBe('이미 그 자리에 있습니다.');
    expect(t({ op: 'gear.remove' }, { moved: 1, name: 'lb-01' })).toBe('‘lb-01’ 을 폴더에서 뺐습니다.'); expect(t({ op: 'gear.remove' }, { moved: 1, name: 'lb-01', hand: true })).toBe('‘lb-01’ 을 폴더에서 뺐습니다. 마지막으로 남은 폴더라 적은 내용도 함께 없어졌습니다 — ‘되돌리기’ 를 누르면 적은 내용까지 돌아옵니다.');
    expect(t({ op: 'gear.remove' }, { moved: 1 }, { revert: true })).toBe('되돌렸습니다.'); expect(t({ op: 'gear.remove' }, { moved: 1, hand: true }, { revert: true })).toContain('적은 내용까지 돌아옵니다');
    expect(t({ op: 'gear.edit' }, { name: 'lb-02', folders: 3 })).toBe('‘lb-02’ 의 적은 내용을 고쳤습니다. 넣어 둔 폴더 3곳에 함께 바뀌었습니다.'); expect(t({ op: 'gear.edit' }, { name: 'lb-02', folders: 1 })).toBe('‘lb-02’ 의 적은 내용을 고쳤습니다.'); expect(t({ op: 'gear.edit' }, { name: 'a' }, { same: true })).toBe('적은 내용이 그대로입니다.');
  });
  it('폴더만 없애기 — 직접 넣은 것만 든 폴더를 ‘안에 든 것이 없습니다’ 라고 하지 않는다', () => {
    const tree = S.indexSettings({ vcs: [{ vc: 'a', name: 'vc-a', v: 0, rows: [{ k: 'f:1', p: '', d: 1, n: 'A', v: 0, b: 0, ov: 0, ob: 0, gs: 1, gn: 2 }, { k: 'f:2', p: '', d: 1, n: 'B', v: 3, b: 0, ov: 3, ob: 0, gs: 1 }] }] }); const at = (n) => [...tree.nodes.values()].find((x) => x.n === n);
    const a = S.removeText(tree, at('A')); expect(a.note).toBe('폴더 줄만 없어집니다. 안의 스토리지 1대 · 네트워크 장비 2대는 한 단계 위(맨 위)로 올라갑니다.'); const b = S.removeText(tree, at('B')); expect(b.note).toBe('폴더 줄만 없어집니다. 안의 VM 3대는 한 단계 위(맨 위)로 올라갑니다.'); expect(b.ask).toContain('VM 3대 · 스토리지 1대는');
  });
});

describe('고른 폴더 칸의 목록', () => {
  const no = () => {}; const draw = (p) => renderToStaticMarkup(React.createElement(GearList, { g: 'net', waiting: false, busy: false, error: null, onRemove: no, onEdit: no, onAdd: no, ...p })); const text = (s) => s.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const own = { stor: [row({ key: 's', n: 'stg-1', model: 'Isilon H500' })], net: [row({ key: 'a', n: 'sw-1', kind: 'Arista 스위치' }), row({ key: 'b', n: 'lb-1', kind: 'L4 스위치', memo: '메모', hand: true })] };
  it('‘직접 적음’ 과 ‘고치기’ 는 손으로 적은 줄에만', () => { const s = text(draw({ own })); expect(s).toMatch(/^sw-1 Arista 스위치 폴더에서 빼기 lb-1 직접 적음 L4 스위치 고치기 폴더에서 빼기 네트워크 장비 넣기… 직접 넣은 것만/); expect(s.match(/고치기/g)).toHaveLength(1); expect(draw({ own })).toContain('title="lb-1 · 종류 L4 스위치 · 메모 메모"'); });
  it('수 — 받은 목록이 먼저, 없으면 폴더 줄의 수. 없어진 장비는 글로 알린다', () => {
    expect(G.gearCount(own, { gn: 9 }, 'net')).toBe(2); expect(G.gearCount(null, { gn: 9 }, 'net')).toBe(9); expect(G.gearCount(null, {}, 'st')).toBe(0); expect(text(draw({ g: 'st', own: { stor: [{ key: 's', n: 'stg-1', model: '', gone: 'maybe' }] } }))).toContain('stg-1 — · 지금 있는지 확인하지 못함'); expect(G.goneText({ off: 'corp' })).toBe('지금은 다른 법인의 장비'); expect(G.goneText({})).toBe(''); expect(text(draw({ own: null, ownErr: new Error('x') }))).toContain('목록을 받지 못했습니다.');
  });
  it('이름 옆의 글 — 스토리지는 모델, 네트워크 장비는 종류. 적은 스토리지에 모델이 없으면 종류를, 등록된 것에 없으면 — 를', () => {
    expect(G.gearSub('st', row({ model: 'Isilon H500', kind: '파일' }))).toBe('Isilon H500'); expect(G.gearSub('net', row({ model: 'DCS-7050', kind: 'Arista 스위치' }))).toBe('Arista 스위치');
    expect(G.gearSub('st', row({ kind: '파일', hand: true }))).toBe('파일'); expect(G.gearSub('st', row({ kind: '파일' }))).toBe('—');
  });
  it('종류 목록은 응답의 최상위 kinds 에서 — 넣기 창과 ‘고치기’ 창이 같은 것을 받는다', () => { const src = read('Settings.jsx'); expect(src.match(/kinds=\{data\.kinds\}/g)).toHaveLength(2); expect(src.match(/errorCode=\{bad\?\.code\}/g)).toHaveLength(2); });
  it('시안에 없는 말 · 막힌 표기가 섞이지 않는다', () => {
    const src = ['GearDlg.jsx', 'svcSetGear.js', 'svcSetGear.css'].map(read).join('\n'); expect(src).not.toMatch(/uppercase|sendJson|postJson|putJson/); const css = read('svcSetGear.css'); for (const m of css.matchAll(/^\.([a-z-]+)/gm)) expect(m[1]).toMatch(/^sv/);
  });
});

describe('창 안에서 거절 · 실패한 뒤(5축 점검 set-1 ~ 8)', () => {
  const no = () => {};
  const was = row({ n: 'lb-1', kind: 'L4 스위치', memo: '메모', hand: true });
  it('고치기 — 손댄 칸만 들고 그 칸에 처음 손댄 때의 값을 함께 둔다', () => {
    const v = { ...G.handOf(was), name: 'lb-2' }; const m = G.touchHand(null, was, v); expect(m).toEqual({ v: { name: 'lb-2' }, was: { name: 'lb-1' } }); expect(G.touchHand(m, was, G.handOf(was)), '되돌려 적으면 손댄 것이 없다').toBe(null);
    const now = { ...was, n: 'lb-9', memo: '남의 메모' }; const n = G.touchHand(m, now, { ...G.handOf(now), name: 'lb-2', memo: '새 메모' }); expect(n, '새 줄을 받은 뒤 이어 적어도 처음 손댄 때의 값을 잃지 않는다').toEqual({ v: { name: 'lb-2', memo: '새 메모' }, was: { name: 'lb-1', memo: '남의 메모' } });
  });
  it('고치기 — 손댄 칸을 그 사이 남이 바꿨으면 그 값을 칸 아래에 적는다 · 손대지 않은 칸과 같은 값은 말하지 않는다', () => {
    const m = G.touchHand(null, was, { ...G.handOf(was), memo: '내 메모' }); const row1 = (o) => ({ ...was, ...o });
    expect(G.heldNotes(m, was)).toEqual({}); expect(G.heldNotes(m, row1({ memo: '남의 메모', n: 'lb-9' }))).toEqual({ memo: '그 사이 ‘남의 메모’ 로 바뀌었습니다 — ‘고치기’ 를 누르면 적은 값으로 바뀝니다.' }); expect(G.heldNotes(m, row1({ memo: '' })).memo).toMatch(/^그 사이 지워졌습니다/); expect(G.heldNotes(m, row1({ memo: '내 메모' })), '같은 값으로 바뀌었다').toEqual({}); expect(G.heldNotes(null, was)).toEqual({});
    const src = read('GearDlg.jsx'); expect(src).toContain('notes={heldNotes(mine, row)}'); expect(src, '보내는 판은 지금 보이는 줄의 것').toContain('onGo(handBody(v), rev, sameHand(row, v))');
  });
  it('옮기기 · 확인 창 — 고르거나 연 때의 판을 함께 보낸다(그 뒤에 새 모양을 받아도 남의 것을 덮지 않는다)', () => {
    const set = read('Settings.jsx'); expect(read('SetDialogs.jsx')).toContain('setOn({ id, rev: revNow() })'); expect(read('SetDialogs.jsx')).toContain('onGo(tree.nodes.get(to), on.rev)'); expect(set).toMatch(/onGo=\{\(to, rev\) => send\(\{ op: 'folder\.move'[^\n]*name: node\.n, rev \}\)/);
    for (const op of ['vc.reset', 'folder.remove']) expect(set, op).toMatch(new RegExp(`op: '${op}'[^\\n]*rev: askRev\\.current \\}\\)`)); expect(set).toContain('askRev.current = revRef.current; setBad(null);'); expect(set, '거절됐다고 말한 뒤에는 거절한 때의 판으로 — 비우면 그 뒤에 남이 또 바꾼 것까지 본 셈이 된다').toContain("askRev.current = r.rev || ''; setStale(");
    expect(set, '되돌릴 vCenter 가 목록에서 없어졌으면 다른 vCenter 로 바뀌지 않는다').toContain("const asked = dlg === 'reset' ? data?.vcs.find((v) => v.vc === edit?.vc) || null : null;"); expect(set, '바꾼 것이 있는 다른 vCenter 로 옮겨 가는 vcNow 를 보고 닫거나 보내지 않는다').toMatch(/dlg === 'reset' \? \(!asked \? null :[\s\S]{0,260}vc: asked\.vc \}, 'dlg', \{ name: asked\.name,/); expect(set).toContain("open('reset', { vc: vcNow.vc, n: vcNow.name })");
  });
  it('‘모두 vCenter 모양으로’ — 거절된 사이 남이 이미 되돌렸으면 창을 닫지 않고 그렇다고 말하고 단추를 잠근다', () => {
    const set = read('Settings.jsx'); expect(set).toContain('off={!asked.changesN}'); expect(set).toContain('에는 이제 vCenter 와 다르게 해 둔 것이 없습니다 — 그 사이 이미 되돌려졌습니다.');
    const d = (off) => renderToStaticMarkup(React.createElement(AskDlg, { title: '제목', text: '글', go: '되돌리기', busy: false, off, error: '', onClose: no, onGo: no })); expect(d(true)).toMatch(/<button type="button" class="svs-b d" disabled="">되돌리기/); expect(d(false)).not.toContain('disabled'); expect(d(true), '취소는 언제나').toMatch(/data-first="true">취소/);
  });
  it('옮기기 · VM 골라 옮기기 — 거절되면 고른 것을 비우고 무엇을 비웠는지 말한다 · 새 모양을 받는 동안은 고르지 못한다', () => {
    expect(S.lostText(0, '고른 자리')).toBe('고른 자리는 비웠습니다 — 지금 모양에서 다시 골라 주세요.'); expect(S.lostText(0, '고른 VM 3대와 옮길 곳')).toBe('고른 VM 3대와 옮길 곳은 비웠습니다 — 지금 모양에서 다시 골라 주세요.');
    const src = read('SetDialogs.jsx'); expect(src).toContain('if (stale) { setLost(had.current); setOn(null); } }, [stale]);'); expect(src).toContain("if (stale) { setLost(had.current); setOn(new Map()); setTo(''); } }, [stale]);"); expect(src.match(/\{error\}\{lost \? ` \$\{lostText\(0, /g)).toHaveLength(2);
    const tree = S.indexSettings({ vcs: [{ vc: 'a', name: 'vc-a', v: 0, rows: [{ k: 'f:1', p: '', d: 1, n: 'A', v: 1, b: 0, ov: 1, ob: 0 }, { k: 'f:2', p: '', d: 1, n: 'B', v: 0, b: 0, ov: 0, ob: 0 }] }] }); const node = [...tree.nodes.values()].find((x) => x.n === 'A'); const own = { rev: 'a-1', vmN: 1, vms: [{ key: 'v1', n: 'vm-1' }] };
    const off = (C, wait) => (renderToStaticMarkup(React.createElement(C, { tree, node, own, busy: false, error: '', stale: 0, wait, revNow: () => 'a-1', onClose: no, onGo: no })).match(/<input type="(?:radio|checkbox)"[^>]*disabled=""/g) || []).length;
    expect([off(MoveDlg, false), off(MoveDlg, true)], '맨 위(지금 자리)와 자기 자신은 늘 잠긴다 — 기다리는 동안은 B 도').toEqual([2, 3]); expect([off(PickVmDlg, false), off(PickVmDlg, true)]).toEqual([0, 1]); expect(src.match(/<PlacePicker [^>]*wait=\{wait\}/g), '옮길 곳 창도').toHaveLength(2); expect(src).toContain('disabled={wait || !tree.nodes.has(tmp)}');
  });
  it('포탈이 다시 시작된 뒤 폴더를 고르면 화면도 다시 받는다 — 두면 단추가 까닭 없이 잠긴 채 남는다', () => {
    expect([S.apart('a-3', 'b-1'), S.apart('a-3', 'a-9'), S.apart('', 'a-1'), S.apart('a-1', undefined)]).toEqual([true, false, false, false]);
    const set = read('Settings.jsx'); expect(set).toMatch(/const pair = `\$\{revRef\.current\}\|\$\{d\.rev\}`; if \(apart\(revRef\.current, d\.rev\) && met\.current !== pair\) \{ met\.current = pair; setNonce\(\(n\) => n \+ 1\); \}/); expect(set).toContain('(d) => gotRef.current(d), (e) => setOwn(');
  });
  it('이름을 적는 사이 남이 그 이름을 바꿨으면 — 적은 글을 남기고 그렇다고 알린다(손대지 않았으면 새 이름으로)', () => {
    const set = read('Settings.jsx'); expect(set).toContain("useReducer(nameBox, init, nameStart);"); expect(set).toContain("useEffect(() => { tell(['recv', init]); }, [init, seen]);"); expect(set).toContain("const x = s.v; if (!busy && await onGo(x)) tell(['sent', x]);"); expect(set).toContain("onChange={(e) => tell(['type', e.target.value])}"); expect(set.match(/<NameForm [^\n]*? seen=\{tree\} /g), '받을 때마다 알린다 — 이름이 바뀔 때만이 아니다').toHaveLength(2); expect(set).toContain("nameMoved(s) ? <div className=\"svs-er\" role=\"status\">그 사이 이름이 {q(init, '으로', '로')} 바뀌었습니다");
    const run = (name, ...ev) => { const s = ev.reduce(S.nameBox, S.nameStart(name)); return [s.v, S.nameMoved(s)]; }; const type = (x) => ['type', x]; const recv = (x) => ['recv', x]; const sent = (x) => ['sent', x];
    for (const [what, ev, out] of [
      ['손대지 않음 — 새 이름으로', [recv('나')], ['나', false]], ['남이 바꿈 — 글을 남기고 알린다', [type('다'), recv('나')], ['다', true]], ['알린 뒤 다른 까닭으로 또 받아도 알림은 남는다', [type('다'), recv('나'), recv('나')], ['다', true]], ['같은 이름을 적었다', [type(' 나 '), recv('나')], [' 나 ', false]],
      ['알림을 보고 저장하면 끝난다', [type('다'), recv('나'), sent('다'), recv('다')], ['다', false]], ['저장한 뒤 새 모양이 오기 전', [type('다'), sent('다')], ['다', false]], ['저장한 뒤 남이 또 바꿈', [type('다'), sent('다'), recv('다'), type('다라'), recv('라')], ['다라', true]], ['처음 이름으로 되돌린 것도 남이 바꾼 것이다', [type('다'), sent('다'), recv('다'), type('다라'), recv('가')], ['다라', true]],
      ['보내는 동안 이어 적음', [type('다'), type('다라'), sent('다'), recv('다')], ['다라', false]], ['보내는 동안 옛 모양이 먼저 옴', [type('다'), type('다라'), recv('가'), sent('다'), recv('다')], ['다라', false]], ['저장한 뒤 이어서 빈칸을 적음', [type('다'), sent('다'), type('다 '), recv('다')], ['다 ', false]], ['저장한 뒤 처음 이름을 다시 적음', [type('다'), sent('다'), type('가'), recv('다')], ['가', false]],
      ['새 모양이 오기 전에 되돌림', [type('다'), sent('다'), recv('가')], ['가', false]], ['칸을 비운 사이 새 모양이 옴', [type(''), recv('가')], ['', false]], ['끝에 빈칸을 적는 사이 새 모양이 옴', [type('가 '), recv('가')], ['가 ', false]], ['빈칸만 더해 저장', [type('가 '), sent('가 '), recv('가')], ['가', false]], ['적다가 그만두고 되돌려 적음 — 손대지 않은 것과 같다', [type('다'), type('가'), recv('나')], ['나', false]],
      ['적은 글이 받은 이름과 똑같으면 적는 중이 아니다', [type('나'), recv('나'), recv('라')], ['라', false]], ['남이 바꾼 뒤 처음 이름을 다시 적음', [type('다'), recv('나'), type('가'), recv('나')], ['가', true]], ['저장한 뒤 옛 모양이 늦게 옴', [type('다'), type('다라'), sent('다'), recv('가'), recv('다')], ['다라', false]], ['이어 적는 동안 남이 처음 이름으로 되돌림', [type('다'), type('다라'), sent('다'), recv('다'), recv('가')], ['다라', true]], ['빈칸을 붙여 저장하고 이어 적음', [type('다 '), type('다 라'), sent('다 '), recv('다')], ['다 라', false]], ['알림을 보고 저장한 직후', [type('다'), recv('나'), sent('다')], ['다', false]],
    ]) expect(run('가', ...ev), what).toEqual(out);
    expect([run('', type('새'), recv('')), run('', type('새'), sent('새')), run('', type('새'), type('새2'), sent('새'), recv('')), run('', type('새'), sent('새'), type('또'), recv('')), run('', type('새'), sent('새'), type('새'), recv(''))], '새 하위 폴더 칸 — 적는 중이면 남고, 저장하면 비고, 이어 적은 것 · 같은 이름을 또 적은 것은 남는다').toEqual([['새', false], ['', false], ['새2', false], ['또', false], ['새', false]]);
    expect(S.asName(' \u1100\u1161 '), '자모가 갈라진 글은 합친다').toBe('\uac00');
  });
  it('창을 닫은 뒤 초점 — 열었던 단추로, 잠겼거나 없어졌으면 고른 폴더 칸으로(까닭과 무관하게)', () => {
    const set = read('Settings.jsx'); expect(set).toContain('opener.current = document.activeElement; about.current'); expect(set).toContain('const el = opener.current; if (dlg || !el) return; opener.current = null; const at = document.activeElement; if (at && at !== document.body && at !== el) return; const ok = el !== document.body && el.isConnected && !el.disabled; (ok ? el : cardRef.current)?.focus({ preventScroll: true }); back.current = ok ? el : null; }, [dlg]);');
    const f = (o) => S.focusTo({ here: true, off: false, err: false, late: false, dlg: false, ...o }); expect(f({})).toBe('el'); expect(f({ here: false }), '없어졌다').toBe('card'); expect(f({ off: true }), '한 일이 되어 할 것이 없어졌다 — 다 받은 뒤에도 잠겨 있다').toBe('card'); expect(f({ off: true, late: true }), '아직 받는 중').toBe(''); expect(f({ off: true, err: true, late: true })).toBe('retry'); expect(f({ off: true, dlg: true }), '창이 쥐고 있다').toBe('');
    expect(set).toContain("const to = focusTo({ here: el.isConnected, off: el.disabled, err: !!err, late, dlg: !!dlg }); if (to === 'card') back.current = null; ({ el, card: cardRef.current, retry: retryRef.current })[to]?.focus({ preventScroll: true });"); expect(set).toContain('}, [busy, data, own, dlg, err, late]);');
  });
  it('화면이 옛 판인 줄 알면 다시 받을 때까지 보내지 않는다 — 보내면 또 거절되고 고른 것만 비워진다', () => {
    const f = S.nextRev; expect(f('a-1', true, { prev: 'a-2', rev: 'a-3' }), '내가 쓰는 사이 남도 썼다').toEqual({ rev: 'a-1', behind: true }); expect(f('a-1', false, { error: 'changed', rev: 'a-9' })).toEqual({ rev: 'a-1', behind: true }); expect(f('a-1', false, { applied: true })).toEqual({ rev: 'a-1', behind: true });
    for (const r of [{ error: 'hand-dup' }, { error: 'registryUnreadable' }, null]) expect(f('a-1', false, r)).toEqual({ rev: 'a-1', behind: false }); expect(f('', true, { ok: true }), '초기화 — 판이 없다').toEqual({ rev: '', behind: true });
    const set = read('Settings.jsx'); expect(set).toContain('if ((err || late) && !NO_REV.has(body.op)) { if (err) setNonce('); expect(set).toContain('setErr(null); setBehind(false);'); expect(set).toContain('const lock = act || !!err || late;');
    expect(set).toContain('const late = behind || lagging(data?.rev, mine?.d?.rev);'); expect(set, '둘 다 받은 뒤에 글을 지운다').toContain("if (!late && !err) setBad((c) => (c?.code === NOT_FRESH ? null : c)); }, [late, err]);");
    const g = S.lagging; expect(g('a-3', 'a-2'), '화면만 새것').toBe(true); expect(g('b-1', 'a-9'), '포탈이 다시 시작됨').toBe(true); for (const [x, y] of [['a-3', 'a-3'], ['a-3', 'a-4'], ['a-3', ''], ['', 'a-1'], [undefined, undefined]]) expect(g(x, y), `${x} ${y}`).toBe(false);
  });
  it('열어 둔 창이 다루던 것이 없어지면 까닭을 말하고 닫는다', () => {
    expect(S.closedText('10.웹')).toBe('‘10.웹’ 이 그 사이 없어져 창을 닫았습니다. 창에서 적거나 고른 것은 저장되지 않았습니다.'); expect(S.closedText('스위치', true)).toBe('‘스위치’ 가 그 사이 이 폴더에서 빠져 창을 닫았습니다. 창에서 적거나 고른 것은 저장되지 않았습니다.');
    const set = read('Settings.jsx'); expect(set, '‘받고 있습니다’ 는 다시 누를 창이 없으니 옮기지 않는다').toContain("shutToast(c, dErr && bad?.code !== 'changed' && bad?.code !== NOT_FRESH ? dErr : closedText(about.current, dlg === 'edit'))"); expect(S.shutToast(null, '글'), '읽고 손을 써야 한다 — 닫을 때까지 남는다').toEqual({ ...S.failToast(null, '글'), warn: true }); expect(set).toContain("about.current = what?.n || node?.n || '';"); expect(set).toContain("open('edit', { g, key: r.key, n: r.n })");
  });
  it('고른 폴더가 그 사이 없어졌으면 ‘맨 위’ 라고 하지 않는다', () => {
    const src = read('SetDialogs.jsx'); expect(src).toContain('정해 둔 폴더가 그 사이 없어졌습니다 — 다시 골라 주세요'); expect(src).toContain('return !n ? none : n.root ? top : name(n.n);'); expect(src.match(/goText\(tree, /g)).toHaveLength(2); expect(src).toContain('disabled={wait || !tree.nodes.has(tmp)}');
  });
  it('고른 것을 비웠으면 몇 대인지 말한다 · 보내는 동안 찾는 칸을 잠근다', () => {
    expect(S.lostText(2)).toBe('고른 2대는 비웠습니다 — 지금 모양에서 다시 골라 주세요.'); for (const f of ['AddDlg.jsx', 'GearDlg.jsx']) expect(read(f), f).toContain('{error}{f.lost ? ` ${lostText(f.lost)}` : \'\'}'); expect(read('AddDlg.jsx')).toContain('setLost(had.current); setPicked(new Map());');
    const box = (busy) => renderToStaticMarkup(React.createElement(FindBox, { f: { chips: ['a'], missed: new Set(), text: 'b', ask: 'a b', busy, box: { current: null }, drop: no, type: no, paste: no, key: no, clear: no } })); expect(box(true).match(/ disabled=""/g)).toHaveLength(3); expect(box(false)).not.toContain('disabled');
  });
  it('‘지금 다시 받고 있습니다’ 는 받지 못했으면 까닭으로 바뀐다 · ‘다시 받기’ 는 초점을 돌려줄 자리를 적는다', () => { const set = read('Settings.jsx'); expect(set).toMatch(/c\?\.code === NOT_FRESH \? \{ \.\.\.c, text: `화면을 다시 받지 못해 보내지 않았습니다 — \$\{failText\(e\)\} · 다시 누르면 한 번 더 받습니다\.` \} : c/); expect(set.match(/onClick=\{reload\}|onRetry=\{reload\}/g)).toHaveLength(2); expect(set).toContain('back.current = e.currentTarget;'); });
  it('넣기 단추 — 찾기가 실패해도 적기만 한 장비는 넣을 수 있다 · 고른 것이 있으면 잠근다', () => { const f = G.gearLock; expect([f({ started: true, err: true }), f({ picked: 1, err: true }), f({ picked: 1 }), f({}), f({ started: true, same: '겹침' }), f({ picked: 1, busy: true }), f({ picked: 1, over: true })]).toEqual([false, true, false, true, true, true, true]); });
  it('되돌리기가 잠깐 안 되면 표를 버리지 않는다 — 다시 누를 수 있고 스스로 사라지지 않는다 · 끝난 것(없음 · 바뀜 · 권한)은 버린다', () => {
    const b = { op: 'undo', token: 't1' }; expect([S.undoAgain(b, 503, { error: 'registryUnreadable' }), S.undoAgain(b), S.undoAgain(b, 502)]).toEqual(['t1', 't1', 't1']); expect([S.undoAgain(b, 404, {}), S.undoAgain(b, 409, {}), S.undoAgain(b, 403, {}), S.undoAgain(b, 500, { applied: true }), S.undoAgain({ op: 'gear.place' }, 503, {})]).toEqual([null, null, null, null, null]);
    const t = (x) => renderToStaticMarkup(React.createElement(Toast, { t: { text: '글', ...x }, busy: false, onUndo: () => {}, onClose: () => {} })).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); expect(t({ bad: true, undo: 't1', again: true })).toBe('글 다시 되돌리기 닫기'); expect(t({ undo: 't1' })).toBe('글 되돌리기'); expect(t({ bad: true })).toBe('글 닫기'); expect(t({ undo: 't1', warn: true })).toBe('글 되돌리기 닫기');
    expect(read('Settings.jsx')).toMatch(/const stay = hold \|\| !!t\.again \|\| !!t\.warn;/);
  });
  it('남겨 둔 되돌리기 표는 다른 일이 실패해도 이어진다 · 되돌리기 자신이 끝났으면(없음 · 바뀜 · 권한) 버린다 · 방금 한 일의 되돌리기는 실패 알림이 가져가지 않는다', () => {
    const kept = S.failToast(null, '잠깐', 't1', true); expect(kept).toEqual({ text: '잠깐', bad: true, undo: 't1', again: true });
    expect(S.failToast(kept, '다른 실패')).toEqual({ text: '다른 실패', bad: true, undo: 't1', again: true }); expect(S.failToast(kept, '그 뒤로 바뀌었습니다', null, true)).toEqual({ text: '그 뒤로 바뀌었습니다', bad: true, undo: null, again: false });
    expect(S.failToast({ text: '넣었습니다', undo: 't2' }, '실패')).toEqual({ text: '실패', bad: true, undo: null, again: false }); expect(S.failToast(kept, '또', 't1', true).again).toBe(true);
    const set = read('Settings.jsx'); expect(set.match(/setToast\(\(c\) => (?:failToast|shutToast)\(c, /g)).toHaveLength(2); expect(set).toContain("undo, body.op === 'undo'))"); expect(set).not.toMatch(/setToast\(\{[^}]*bad: true/);
  });
  it('서버가 알리는 것(같은 이름이 또 있음 · 확인하지 못함)은 하던 말 뒤에 붙고, 그 알림은 닫을 때까지 남는다', () => {
    expect(S.doneText({ op: 'undo' }, { warn: '‘nas’ — 같은 이름의 장비가 또 있습니다.' })).toBe('되돌렸습니다. ‘nas’ — 같은 이름의 장비가 또 있습니다.'); expect(S.doneText({ op: 'undo' }, null)).toBe('되돌렸습니다.');
    expect(S.doneText({ op: 'gear.place' }, { moved: 2, warn: '확인하지 못했습니다.' })).toBe('2대를 넣었습니다. 확인하지 못했습니다.'); expect(S.doneText({ op: 'gear.edit' }, { name: 'n', warn: 'W' })).toMatch(/ W$/); expect(read('Settings.jsx')).toContain('warn: !!r.result?.warn');
  });
  it('바꾼 곳 — 볼 수 없게 된 장비가 있을 수 있으면 말한다 · 모두 되돌린 뒤에도 남겼을 수 있다고 한다', () => {
    const c = (gearWhy) => renderToStaticMarkup(React.createElement(ChangesCard, { vc: { vc: 'a', name: 'vcenter-a', changesN: 0, changes: [] }, gearWhy, onUndo: () => {}, onReset: () => {} })); expect(c(['스토리지 등록부를 읽지 못했습니다'])).toContain('스토리지 · 네트워크 장비는 이 목록과 폴더의 수에서 빠져 있을 수 있습니다 — 스토리지 등록부를 읽지 못했습니다'); expect(c(undefined)).not.toContain('빠져 있을 수');
    const d = (res) => S.doneText({ op: 'vc.reset' }, res, { name: 'vcenter-a' }); expect(d({ unsure: true })).toMatch(/남겨 두었을 수 있습니다\.$/); expect(d({})).not.toContain('남겨 두었을');
  });
  it('찾기 실패 — 까닭과 ‘다시 찾기’ 만. 쪽을 새로 고치는 공용 상자를 창 안에 두지 않는다(적은 글이 지워진다)', () => { const s = renderToStaticMarkup(React.createElement(FindErr, { f: { err: Object.assign(new Error('연결할 수 없습니다'), { status: 503 }), again: () => {} } })).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); expect(s).toBe('찾지 못했습니다 — 연결할 수 없습니다 다시 찾기'); for (const f of ['AddDlg.jsx', 'GearDlg.jsx', 'SetDialogs.jsx']) expect(read(f), f).not.toMatch(/<ErrorBox/); });
  it('목록 — 등록부를 읽지 못해 다 보이지 않을 수 있으면 그 까닭을 말한다', () => { const own = { stor: [], net: [], netWhy: ['SAN 스위치를 읽지 못했습니다'] }; expect(G.gearHidden(own, 'net')).toBe('넣어 둔 것이 다 보이지 않을 수 있습니다 — SAN 스위치를 읽지 못했습니다'); expect(G.gearHidden(own, 'st')).toBe(''); expect(G.gearHidden(null, 'st')).toBe(''); expect(renderToStaticMarkup(React.createElement(GearList, { g: 'net', own, waiting: false, busy: false, error: null, onRemove: () => {}, onEdit: () => {}, onAdd: () => {} }))).toContain('다 보이지 않을 수 있습니다'); });
});

describe('설정 화면의 폴더 줄', () => {
  it('읽지 못한 vCenter 와 그 아래 폴더의 수는 0 이 아니라 — 다', () => {
    const vc = (id, state) => ({ vc: id, name: `vc-${id}`, state, v: 7, b: 0, ov: 0, ob: 0, put: false, changesN: 0, changes: [], rows: [{ k: 'n:1', p: '', d: 1, n: '웹', v: 5, b: 0, ov: 5, ob: 0, portal: true }] });
    const tree = S.indexSettings({ vcs: [vc('a', 'ok'), vc('b', 'unread'), vc('c', 'nofold')] }); const no = () => {};
    const count = (id) => renderToStaticMarkup(React.createElement(TreeRow, { n: tree.nodes.get(id), kids: 0, open: false, sel: false, onSelect: no, onToggle: no })).match(/class="svs-n">([^<]*)</)[1];
    expect(tree.roots.map(count)).toEqual(['7', '—', '—']); expect(tree.roots.map((id) => count(tree.kids.get(id)[0]))).toEqual(['5', '—', '—']);
  });
});
