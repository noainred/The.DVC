// 랙 실장도 — 2026-12-21 56회차(55회차 수정분 반증) 수정의 화면 몫. 서버 몫은 rackR56fix1221.
//   R56W-1(W 변이 — 시험 틈 · R55W-1 덜 고침): 낡은 화면 띠 셋(전산실 · 판 목록 · 본문 목록)의 그리는 조건 · 사유 · 다시 시도 배선이 시험에 없었다
//     (조건을 false · 사유를 null · 다시 시도를 loadTree 로 바꿔도 639건 통과) → 띠를 컴포넌트 둘(`RoomStaleBanner` · `ListStaleBanner`)로 떼고
//     조건 · 사유 · 잠금은 렌더와 요소 속성으로 · 부르는 곳의 다시 시도는 배선 문자열로 본다.
//   R56W-2(W 변이 — 시험 틈): 편집 판정을 쓰는 나머지 두 자리(빈 전산실 안내 · 편집 끄기 효과)의 배선 → `rackView.js editAvailable` · `emptyRoomText`.
//   R56W-3(W 변이 — 시험 틈): 가림 집계 창의 수 배선(타일 수 · 아래 줄 · 표 열 순서 · 칸 이름 · 걸린 종류 글)이 그린 결과로 대조되지 않았다 → 칸마다 다른 수로 렌더해 자리별로 대조.
//   R56W-4(W 변이 — 시험 틈): 창을 여는 다섯 입구의 앞 오류 비우기가 시험에 없었다 → 비우기를 창 열기(`setModal`) 하나로 옮기고 입구에서 뺐다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import { StaleBanner, RoomStaleBanner, ListStaleBanner } from './RackTool.jsx';
import { RackMaskCensusView } from './RackMaskCensus.jsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const LOCK = '(다시 불러올 때까지 편집은 잠깁니다)';
const count = (s, needle) => s.split(needle).length - 1;

describe('R56W-1 낡은 화면 띠 — 그리는 조건 · 사유 · 잠금 · 다시 시도', () => {
  const e = new Error('시간 초과');
  const retry = () => {};
  it('전산실 띠 — 낡은 화면 자료가 있을 때만 · 사유 · 잠금은 편집할 수 있는 사람에게만', () => {
    expect(renderToStaticMarkup(h(RoomStaleBanner, { view: { canEdit: true }, onRetry: retry }))).toBe('');
    expect(renderToStaticMarkup(h(RoomStaleBanner, { view: null, onRetry: retry }))).toBe('');
    const admin = renderToStaticMarkup(h(RoomStaleBanner, { view: { canEdit: true, staleErr: e }, onRetry: retry }));
    expect(admin).toContain('전산실을 다시 불러오지 못했습니다(시간 초과)');
    expect(admin).toContain(LOCK);
    const viewer = renderToStaticMarkup(h(RoomStaleBanner, { view: { canEdit: false, staleErr: e }, onRetry: retry }));
    expect(viewer).toContain('전산실을 다시 불러오지 못했습니다(시간 초과)');
    expect(viewer).not.toContain(LOCK);
    // 요소 속성 — 다시 시도는 받은 함수 그대로 · 사유는 화면 자료의 오류
    const el = RoomStaleBanner({ view: { canEdit: true, staleErr: e }, onRetry: retry });
    const b = el.props.children;
    expect(b.type).toBe(StaleBanner);
    expect(b.props).toEqual({ what: '전산실을', error: e, locked: true, onRetry: retry });
  });
  it('목록 띠 — 자료가 있는데 다시 읽기만 실패했을 때만(첫 실패는 오류 상자) · 잠금 없음 · 다시 시도는 받은 함수', () => {
    expect(ListStaleBanner({ what: '판 목록을', data: null, error: e, onRetry: retry })).toBe(null);
    expect(ListStaleBanner({ what: '판 목록을', data: { versions: [] }, error: null, onRetry: retry })).toBe(null);
    const el = ListStaleBanner({ what: '판 목록을', data: { versions: [] }, error: e, onRetry: retry });
    expect(el.type).toBe(StaleBanner);
    expect(el.props).toEqual({ what: '판 목록을', error: e, onRetry: retry });
    const html = renderToStaticMarkup(h(ListStaleBanner, { what: '목록을', data: {}, error: e, onRetry: retry }));
    expect(html).toContain('목록을 다시 불러오지 못했습니다(시간 초과)');
    expect(html).not.toContain(LOCK);
  });
  it('배선 — 전산실 띠는 그 전산실 다시 읽기 · 판 목록 띠는 판 목록 다시 읽기 · 본문 목록 띠는 목록과 전산실을 함께', () => {
    expect(count(src, '<RoomStaleBanner view={view} onRetry={() => loadRoom(roomIdRef.current)} />')).toBe(1);
    expect(count(src, '<ListStaleBanner what="판 목록을" data={list} error={err} onRetry={load} />')).toBe(1);
    expect(count(src, '<ListStaleBanner what="목록을" data={tree} error={treeErr} onRetry={() => { loadTree(); loadRoom(roomIdRef.current); }} />')).toBe(1);
    expect(src.match(/<RoomStaleBanner /g)).toHaveLength(1);
    expect(src.match(/<ListStaleBanner /g)).toHaveLength(2);
    // 판 목록의 첫 실패는 오류 상자(띠와 겹치지 않게)
    expect(src).toContain('{err && !list ? <ErrorBox error={err} /> : !list ? <Loading label="판 기록" /> : (');
    // 판 목록 창의 load 는 판 목록을 읽는다
    expect(src).toMatch(/const load = useCallback\([^\n]*\/tools\/rack\/versions/);
  });
});

describe('R56W-2 편집 판정을 쓰는 나머지 자리', () => {
  it('editAvailable — 법인 쓰기 또는 이 전산실 편집', () => {
    expect(V.editAvailable(false, false)).toBe(false);
    expect(V.editAvailable(true, false)).toBe(true);
    expect(V.editAvailable(false, true)).toBe(true);
    expect(V.editAvailable(true, true)).toBe(true);
    expect(V.editAvailable(undefined, null)).toBe(false);
  });
  it('emptyRoomText — ‘+ 랙’ 안내는 편집할 수 있는(낡지 않은) 전산실에만', () => {
    const base = '이 전산실에 랙이 없습니다.';
    expect(V.emptyRoomText({ canEdit: true })).toBe(`${base} ‘배치 편집’ › ‘+ 랙’ 으로 추가하세요.`);
    expect(V.emptyRoomText({ canEdit: true, staleErr: new Error('x') })).toBe(base);   // 낡아 잠긴 전산실 — 그 단추가 없다
    expect(V.emptyRoomText({ canEdit: false })).toBe(base);
    expect(V.emptyRoomText(null)).toBe(base);
  });
  it('배선 — 편집 단추 · 켜 둔 편집 끄기는 같은 판정 · 빈 전산실 안내는 화면 자료로', () => {
    expect(count(src, 'useEffect(() => { if (!editAvailable(canEdit, corpWritable)) setEdit(false); }, [canEdit, corpWritable]);')).toBe(1);
    expect(count(src, '{editAvailable(canEdit, corpWritable) ? <button type="button" style={edit ? btn : btnPri} aria-pressed={edit} onClick={() => setEdit((x) => !x)}>')).toBe(1);
    expect(count(src, '{emptyRoomText(view)}')).toBe(1);
    expect(src).not.toMatch(/canEdit \|\| corpWritable/);
    expect(src).not.toContain('으로 추가하세요.\' : \'\'');   // 안내 글을 컴포넌트 안에서 따로 만들지 않는다
  });
});

describe('R56W-3 가림 집계 창 — 수가 제자리에', () => {
  const sum = { total: 1001, addr: 2002, tag: 3030, firstLabel: 4400, altIp: 50005 };   // 합(가림 5,032 · 넓히면 54,405)도 다른 수와 겹치지 않게
  const data = { at: 1, corps: [{ id: 'kr', name: 'KR' }], sum, notes: 606,
    fields: { label: { total: 11, addr: 12, tag: 13, firstLabel: 14, altIp: 15 }, model: { total: 21, addr: 22, tag: 23, firstLabel: 24, altIp: 25 } },
    samples: [{ corpId: 'kr', field: 'model', where: 'R / K', text: 'bmc x', hits: ['addr', 'firstLabel'] }, { corpId: 'kr', field: 'label', where: 'R / K', text: 'y', hits: ['tag', 'altIp'] }] };
  const html = renderToStaticMarkup(h(RackMaskCensusView, { data, err: null, busy: false, onReload() {} }));
  const n = (v) => v.toLocaleString();
  const NB = '\u00a0';
  const tile = (k) => { const m = html.match(new RegExp(`>${k}</div><div style="[^"]*">([^<]*)</div>(?:<div style="[^"]*">([^<]*)</div>)?`)); expect(m, k).toBeTruthy(); return [m[1], m[2] ?? '']; };
  it('타일 — 머리 수와 아래 줄', () => {
    expect(tile('서로 다른 글')).toEqual([n(1001), '법인 · 칸 · 글이 같은 것은 한 번']);
    expect(tile('지금 가려져 보이는 글')).toEqual([n(2002 + 3030), `주소${NB}${n(2002)} · 태그 · 시리얼${NB}${n(3030)}(범위 계정에만)`]);
    expect(tile('폭을 넓히면 더 걸릴 글')).toEqual([n(4400 + 50005), `등록 주소의 첫 마디${NB}${n(4400)} · 구분자를 바꾼 IPv4${NB}${n(50005)}`]);
    expect(tile('메모가 있는 장비')).toEqual([n(606), '메모는 조회 계정에 싣지 않습니다']);
  });
  it('표 — 열 머리 순서 · 칸 이름 · 칸마다 수가 제 열에', () => {
    const heads = [...html.slice(0, html.indexOf('</thead>')).matchAll(/<th [^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(heads).toEqual(['칸', '글 수', '주소', '태그 · 시리얼', '넓히면: 등록 주소의 첫 마디', '넓히면: 구분자를 바꾼 IPv4']);
    const row = (label) => { const m = html.match(new RegExp(`<tr><td>${label}</td>(.*?)</tr>`)); expect(m, label).toBeTruthy(); return [...m[1].matchAll(/>([^<]*)<\/td>/g)].map((x) => x[1]); };
    expect(row('표시 이름')).toEqual(['11', '12', '13', '14', '15']);
    expect(row('모델')).toEqual(['21', '22', '23', '24', '25']);
    expect(row('랙 이름')).toEqual(['—', '—', '—', '—', '—']);   // 응답에 없는 칸은 0 이 아니다
    expect(html).not.toMatch(/<td>(label|model|rackName)<\/td>/);
  });
  it('걸린 글 — 칸 이름 · 걸린 종류는 글로', () => {
    expect(html).toContain('<td style="white-space:nowrap">모델</td>');
    expect(html).toContain('<td style="white-space:nowrap">주소 · 등록 주소의 첫 마디</td>');
    expect(html).toContain('<td style="white-space:nowrap">태그 · 시리얼 · 구분자를 바꾼 IPv4</td>');
    expect(html).not.toMatch(/addr · firstLabel|tag · altIp/);
  });
});

describe('R56W-4 창 열기 — 앞 창의 저장 실패 사유는 여는 길 하나가 비운다', () => {
  it('setModalRaw 는 setModal 안에서만 · setModal 은 열 때(m 이 있을 때) 사유를 비운다', () => {
    expect(src.match(/setModalRaw\(/g)).toHaveLength(1);
    const i = src.indexOf('const setModal = useCallback((m) => {');
    expect(i).toBeGreaterThan(-1);
    const body = src.slice(i, src.indexOf('}, [rescueRoot]);', i));
    expect(body).toMatch(/^const setModal = useCallback\(\(m\) => \{\n {4}if \(m\) setModalErr\(''\);\n/);
    expect(body).toContain('setModalRaw(modalWithRoom(m, roomIdRef.current));');
    // 사유 상태는 여는 길보다 먼저 선언(읽는 순서 — 여는 길이 비우는 상태)
    expect(src.indexOf("const [modalErr, setModalErr] = useState('');")).toBeGreaterThan(-1);
    expect(src.indexOf("const [modalErr, setModalErr] = useState('');")).toBeLessThan(i);
  });
  it('입구는 setModal 만 부른다 — 입구마다 따로 비우지 않는다(비우는 곳은 여는 길 · 저장 시작 둘)', () => {
    expect(count(src, "setModalErr('')")).toBe(1);   // 여는 길(60회차: 저장 시작은 rackView.js roomWriteRun 으로 옮겼다)
    const view = fs.readFileSync(path.join(here, 'rackView.js'), 'utf8');
    expect(count(view, "setModalErr('')")).toBe(1);
    expect(view).toMatch(/io\.setBusy\(true\); io\.setBusyModal\(modalAtStart\); io\.setModalErr\(''\);/);   // 저장 시작(roomWriteRun)
    expect(src).toMatch(/setBusy, setBusyModal, setModalErr, say, setView, setModal,/);
    expect(src).toContain('onOpen={setModal} />');   // 편집 띠의 데이터센터 · 전산실 · 랙 · 수동 장비 창
    for (const entry of ["setModal({ kind: 'types' })", "setModal({ kind: 'rack', init: r })", "setModal({ kind: 'place', init: { ...selected } })",
      "setModal({ kind: 'place', init: placeInitOf(u, racks[0].id) })", "setModal({ kind: 'place', init: placeInitOf(d, rack.id, c.uStart) })", "setModal({ kind: 'versions' })", "setModal({ kind: 'census' })"]) {
      expect(count(src, entry), entry).toBe(1);
    }
  });
});
