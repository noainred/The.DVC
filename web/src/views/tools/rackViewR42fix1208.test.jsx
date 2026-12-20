// 랙 실장도 42회차 W 확정 4건(모두 낮음 · W Chromium 재현 · 변이 재현 · 메인 스크린샷 확인) 회귀.
//   R42W-1(1차 11-20 부터): 엑셀이 한 번 실패한 뒤 다시 눌러 파일을 받아도 '파일은 저장하지 않았습니다' 실패 알림이 그대로 남았다(쓰기는 성공하면 알림을 바꾸지만 엑셀은 실패 때만 알렸다).
//     고침: 실패 알림에 대상 표식(`xlsxRoom`)을 달고, 누를 때 그 전산실의 앞 실패 알림을 걷는다(`noteAfterXlsxStart` — 다른 알림은 그대로).
//   R42W-2(`f8f8d91f` 11-20 부터): 판 기록에서 지금 원장 판을 고르면 '바뀐 것 없음' 두 줄(개수 줄 + 빈 목록 상자) + '지금 원장과 같은 판입니다.' — 같은 뜻 세 줄.
//     고침: 바뀐 것이 없으면 개수 줄 하나만(`diffShowsList`) · 되돌리기 칸은 `restorePane` 이 고른다(지금 원장 판이고 바뀐 것이 없으면 같은 판 문구 한 줄).
//   R42W-3(41회차 `7efe1573` 이 만든 시험 공백): 포인터 그물의 '끄는 동안만 듣고 끝나면 뗀다' 를 지키는 시험이 없었다(조건 뒤집기 · 의존성 · 해제 빼기 변이 생존).
//     고침: `attachPointerNet` 으로 떼어 행동으로 본다 + 효과 줄 고정.
//   R42W-4(띠가 생긴 때부터의 시험 공백): 편집 띠 단추가 여는 창의 값(kind · id · 이름 · 첫 랙)을 보는 시험이 없었다('+ 수동 장비' 의 rackId 를 비우는 변이 생존).
//     고침: `EditBand` 를 함수로 불러 단추의 onClick 을 직접 눌러 `onOpen` 값을 대조한다(이 시험 환경에는 DOM 이 없다).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { noteAfterXlsxStart, xlsxFailNotice, diffShowsList, restorePane, restoreMissingText, SAME_AS_CURRENT_TEXT, diffCountText, attachPointerNet } from './rackView.js';
import { EditBand } from './RackTool.jsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');

describe('R42W-1: 엑셀 — 다시 누르면 그 전산실의 앞 실패 알림을 걷는다', () => {
  const job = { roomId: 'r1', name: 'Ashburn 본센터 › 2층 전산실' };
  it('noteAfterXlsxStart — 같은 전산실의 엑셀 실패만 걷고 나머지는 그대로', () => {
    const fail = { tone: 'err', text: xlsxFailNotice(job, '내려받지 못했습니다 — 다른 내보내기가 진행 중입니다.'), xlsxRoom: 'r1' };
    expect(noteAfterXlsxStart(fail, job)).toBe(null);
    const other = { tone: 'err', text: '다른 전산실 실패', xlsxRoom: 'r2' };
    expect(noteAfterXlsxStart(other, job)).toBe(other);
    const write = { tone: 'ok', text: 'A01 U37 자리로 옮겼습니다.' };
    expect(noteAfterXlsxStart(write, job)).toBe(write);
    const writeErr = { tone: 'err', text: '저장하지 못했습니다' };
    expect(noteAfterXlsxStart(writeErr, job)).toBe(writeErr);   // 표식 없는 실패(쓰기)는 걷지 않는다
    expect(noteAfterXlsxStart(null, job)).toBe(null);
    expect(noteAfterXlsxStart(fail, null)).toBe(fail);
  });
  it('배선 — 실패 알림에 대상 표식 · 누를 때 걷기 · say 가 표식을 싣는다', () => {
    const body = src.slice(src.indexOf('const exportXlsx = async () => {'), src.indexOf('finally { setExporting(null); }'));
    expect(body).toContain("catch (e) { say('err', xlsxFailNotice(job, downloadFailText(e)), { xlsxRoom: job.roomId }); }");
    expect(body).toMatch(/setExporting\(job\);[^\n]*\n\s*setNote\(\(n\) => noteAfterXlsxStart\(n, job\)\);/);
    expect(src).toContain('const say = (tone, text, tag = null) => setNote({ tone, text, ...(tag || {}) });');
  });
});

describe('R42W-2: 판 기록 — 같은 뜻을 두 번 쓰지 않는다', () => {
  it('diffShowsList — 바뀐 것이 없으면 상자를 그리지 않는다(개수 줄 하나)', () => {
    expect(diffShowsList({ items: [], omitted: 0, counts: {} })).toBe(false);
    expect(diffCountText({})).toBe('바뀐 것 없음');
    expect(diffShowsList({ items: [{ type: 'place', op: 'move' }], counts: { placeMove: 1 } })).toBe(true);
    expect(diffShowsList({ items: [], omitted: 3 })).toBe(true);
    expect(diffShowsList(null)).toBe(false);
    expect(diffShowsList({})).toBe(false);
  });
  it('restorePane — 지금 원장 판 · 같은 내용의 옛 판 · 목록을 연 뒤 바뀐 원장 · 미리 보기 없음', () => {
    const empty = { items: [], counts: {} };
    const changed = { items: [{ type: 'place', op: 'move' }], counts: { placeMove: 1 } };
    expect(restorePane({ latest: true, restore: empty, isAdmin: true })).toEqual({ kind: 'same', text: SAME_AS_CURRENT_TEXT });
    expect(restorePane({ latest: true, restore: changed, isAdmin: true })).toEqual({ kind: 'diff' });   // 같은 판이라고 말하지 않는다
    expect(restorePane({ latest: true, restore: null, isAdmin: true })).toEqual({ kind: 'missing', text: restoreMissingText(true) });   // 읽지 못했으면 단정하지 않는다
    expect(restorePane({ latest: true, restore: null, isAdmin: false })).toEqual({ kind: 'same', text: SAME_AS_CURRENT_TEXT });
    expect(restorePane({ latest: false, restore: empty, isAdmin: true })).toEqual({ kind: 'diff' });   // 같은 내용의 옛 판 — 개수 줄 '바뀐 것 없음' 하나
    expect(restorePane({ latest: false, restore: changed, isAdmin: true })).toEqual({ kind: 'diff' });
    expect(restorePane({ latest: false, restore: null, isAdmin: false })).toEqual({ kind: 'missing', text: restoreMissingText(false) });
    expect(restorePane()).toEqual({ kind: 'missing', text: restoreMissingText(false) });
    expect(SAME_AS_CURRENT_TEXT).toBe('지금 원장과 같은 판입니다.');
  });
  it('배선 — 빈 목록 상자의 글 · 칸 밖의 같은 판 문구를 지우고 두 칸 모두 diffShowsList · 되돌리기 칸은 pane', () => {
    expect(src.split('바뀐 것 없음').length - 1).toBe(0);
    expect(src.split('지금 원장과 같은 판입니다').length - 1).toBe(0);
    expect(src).toContain('{diffShowsList(detail.changes) ? itemList(detail.changes) : null}');
    expect(src).toContain("{pane.kind === 'diff' ? <><span style={{ fontSize: 12 }}>{diffCountText(detail.restore.counts)}</span>{diffShowsList(detail.restore) ? itemList(detail.restore) : null}</> : <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{pane.text}</span>}");
    expect(src).toContain('const pane = restorePane({ latest: !!sel && selVid === list?.latestId, restore: detail?.restore || null, isAdmin });');
  });
});

describe('R42W-3: 포인터 그물 — 끄는 동안만 듣고 끝나면 뗀다', () => {
  const fakeTarget = () => {
    const ls = [];
    return {
      ls,
      addEventListener: (type, f, cap) => ls.push({ type, f, cap }),
      removeEventListener: (type, f, cap) => { const i = ls.findIndex((x) => x.type === type && x.f === f && x.cap === cap); if (i >= 0) ls.splice(i, 1); },
      fire: (e) => ls.filter((x) => x.type === 'pointermove').forEach((x) => x.f(e)),
    };
  };
  it('attachPointerNet — 단추를 놓은 뒤의 움직임에서만 끝내고 · 떼면 남지 않는다', () => {
    const t = fakeTarget(); let ended = 0;
    const off = attachPointerNet(t, () => { ended += 1; });
    expect(t.ls).toHaveLength(1);
    expect(t.ls[0]).toMatchObject({ type: 'pointermove', cap: true });
    t.fire({ buttons: 1 }); expect(ended).toBe(0);
    // 43회차 R43W-1(42회차 시험 공백 — W 변이 X5 생존): 판정은 `pointerEndsDrag`(단추를 모두 놓음 = 0)만 — 다른 단추를 누른 채 · 왼쪽 + 다른 단추 · 단추 값을 모름은 끝내지 않는다
    for (const e of [{ buttons: 2 }, { buttons: 4 }, { buttons: 3 }, {}, { buttons: undefined }]) { t.fire(e); expect(ended).toBe(0); }
    t.fire({ buttons: 0 }); expect(ended).toBe(1);
    off();
    expect(t.ls).toHaveLength(0);
    t.fire({ buttons: 0 }); expect(ended).toBe(1);
    // 끌기마다 붙이고 떼면 쌓이지 않는다
    for (let i = 0; i < 5; i += 1) attachPointerNet(t, () => {})();
    expect(t.ls).toHaveLength(0);
    expect(typeof attachPointerNet(null, () => {})).toBe('function');
  });
  it('배선 — 끄는 것이 있을 때만 붙이고(효과의 정리 함수가 뗀다) · 끄는 것이 바뀔 때마다 다시', () => {
    expect(src).toContain('useEffect(() => (dragInfo ? attachPointerNet(window, drag.end) : undefined), [dragInfo, drag]);');
    expect(src.split("addEventListener('pointermove'").length - 1).toBe(0);   // 그물은 도우미 하나로만
  });
});

describe('R42W-4: 편집 띠 — 단추가 여는 창의 값', () => {
  // DOM 이 없는 시험 환경 — 함수 컴포넌트(훅 없음)를 불러 나온 요소 나무에서 단추를 찾아 onClick 을 직접 부른다
  const buttons = (el, out = []) => {
    if (el == null || typeof el !== 'object') return out;
    if (Array.isArray(el)) { el.forEach((c) => buttons(c, out)); return out; }
    if (el.type === 'button') out.push({ text: [].concat(el.props.children).join(''), click: el.props.onClick });
    buttons(el.props?.children, out);
    return out;
  };
  const view = { room: { id: 'room-9', name: '2층 전산실' } };
  it('여섯 단추 모두 — 대상 id · 이름 · 첫 랙을 싣는다', () => {
    const opened = [];
    const el = EditBand({ corpWritable: true, corpId: 'kr', siteId: 'site-3', siteName: 'Ashburn 본센터', view, canEdit: true, firstRackId: 'rack-1', onOpen: (m) => opened.push(m) });
    const bs = buttons(el);
    expect(bs.map((b) => b.text)).toEqual(['+ 데이터센터', '+ 전산실', '데이터센터 이름 · 삭제', '전산실 이름 · 삭제', '+ 랙', '+ 수동 장비']);
    bs.forEach((b) => b.click());
    expect(opened).toEqual([
      { kind: 'site', corpId: 'kr' },
      { kind: 'room', siteId: 'site-3', siteName: 'Ashburn 본센터' },
      { kind: 'site-edit', id: 'site-3', name: 'Ashburn 본센터' },
      { kind: 'room-edit', id: 'room-9', name: '2층 전산실' },
      { kind: 'rack', init: {} },
      { kind: 'place', init: { rackId: 'rack-1', kind: 'other' } },
    ]);
  });
  it('이름이 비어 있으면 빈 글(창이 undefined 를 받지 않게) · onOpen 이 없어도 던지지 않는다', () => {
    const opened = [];
    const el = EditBand({ corpWritable: true, corpId: 'kr', siteId: 'site-3', view: { room: { id: 'room-9' } }, canEdit: true, firstRackId: 'rack-1', onOpen: (m) => opened.push(m) });
    buttons(el).forEach((b) => b.click());
    expect(opened.find((m) => m.kind === 'room-edit')).toEqual({ kind: 'room-edit', id: 'room-9', name: '' });
    expect(opened.find((m) => m.kind === 'site-edit')).toEqual({ kind: 'site-edit', id: 'site-3', name: '' });
    const quiet = EditBand({ corpWritable: true, corpId: 'kr', siteId: 'site-3', view, canEdit: true, firstRackId: 'rack-1' });
    expect(() => buttons(quiet).forEach((b) => b.click())).not.toThrow();
  });
});
