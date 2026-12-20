// 랙 실장도 30회차 반증 확정분(화면 축 — 모두 낮음 · 모두 그 전부터).
//   R30W-1: 되돌리기 응답을 기다리는 동안 다른 판을 고르면 앞 판의 실패 사유 · '되돌리는 중…' 이 새로 고른 판에 붙었다(Chromium · 창 모형 재현) —
//           되돌리는 동안 판을 바꾸지 않는다(목록 단추 잠금 + versionPickAction 의 두 번째 막음).
//   R30W-2: 판 목록 첫 단추의 autoFocus 가 충돌 뒤 목록을 다시 받아 맨 위에 새 판이 생길 때마다 다시 초점을 잡아 목록이 맨 위로 튀고
//           고른 판이 목록 밖으로 나갔다(A/B — autoFocus 만 뺀 빌드는 그대로) — 첫 마운트 때 한 번만(focusOnce) · 사유 글에 초점.
//   R30W-3(서버 문구 — server/test/rackR19fix1204 가 고정): '판 #2 으로 되돌림' → '판 #2 상태로 되돌림'.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOL = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const BODY = TOOL.slice(TOOL.indexOf('function VersionsModal('), TOOL.indexOf('\nexport default function RackTool('));
const gate = () => { let open; let fail; const p = new Promise((res, rej) => { open = res; fail = rej; }); return { p, open, fail }; };
const tick = () => new Promise((r) => { setTimeout(r, 0); });

/** VersionsModal 의 상태 · effect 순서 그대로(29회차 모형 + 진행 중 잠금 — 아래 배선 시험이 그 줄을 고정한다). */
function modal() {
  const rq = V.roomRequests();
  const s = { selVid: null, detail: null, detailErr: '', confirm: false, tick: 0, msg: '', busy: false, list: { latestId: 9 } };
  const reqs = []; const posts = []; const reloads = []; const parent = [];
  const detailEffect = () => V.versionDetailRefresh(rq, s.selVid, {
    load: (signal) => { const g = gate(); reqs.push({ vid: s.selVid, signal, ...g }); return g.p; },
    setDetail: (d) => { s.detail = d; }, setDetailErr: (t) => { s.detailErr = t; }, setConfirm: (b) => { s.confirm = b; },
  });
  const setSelVid = (v) => { if (v === s.selVid) return; s.selVid = v; detailEffect(); s.msg = ''; };
  const retryDetail = () => { s.tick += 1; detailEffect(); };
  const pickVersion = (vid) => {
    const a = V.versionPickAction(vid, s.selVid, !!s.detailErr, s.busy);
    if (a === 'select') setSelVid(vid); else if (a === 'retry') retryDetail();
  };
  const load = () => { const g = gate(); reloads.push(g); return g.p.then((r) => { s.list = r; return r; }, () => null); };
  const restore = () => V.versionRestoreRun({ corpId: 'kr', versionId: s.selVid, latestId: s.list?.latestId }, {
    post: (body) => { const g = gate(); posts.push({ body, ...g }); return g.p; }, reload: load,
    setBusy: (b) => { s.busy = b; }, setMsg: (t) => { s.msg = t; }, setConfirm: (b) => { s.confirm = b; },
    refreshDetail: retryDetail, clearPick: () => setSelVid(null),
    onRestored: (t, c) => { parent.push(['ok', t, c]); }, onFailed: (t, c) => { parent.push(['fail', t, c]); },
  });
  const shown = () => [
    s.selVid != null ? `고른 판:${s.selVid}` : null,
    s.detailErr ? `오류:${s.detailErr}` : null,
    s.selVid != null && !s.detail && !s.detailErr ? '읽는 중' : null,
    s.detail ? `상세:${s.detail.v}` : null,
    s.msg ? `사유:${s.msg}` : null,
    s.confirm ? '확인' : null,
    s.busy ? '진행 중' : null,
  ].filter(Boolean);
  const last = () => reqs[reqs.length - 1];
  return { s, reqs, posts, reloads, parent, last, pickVersion, restore, shown, setConfirm: (b) => { s.confirm = b; } };
}
async function readyToRestore() {
  const m = modal();
  m.pickVersion(3); await tick(); m.last().open({ v: '3·옛 원장', readable: true }); await tick();
  m.setConfirm(true);
  expect(m.shown()).toEqual(['고른 판:3', '상세:3·옛 원장', '확인']);
  return m;
}
const UNREADABLE = '이 판을 읽지 못했습니다(손상) — 되돌리지 않았습니다.';   // 서버 rack/db.js restoreVersion 409 versionUnreadable 사유

describe('R30W-1: 되돌리는 동안 판을 바꾸지 않는다', () => {
  it('versionPickAction — 진행 중이면 다른 판 · 실패한 같은 판 모두 그대로 · 진행 중이 아니면 예전과 같다', () => {
    expect(V.versionPickAction(4, 3, false, true)).toBe('none');
    expect(V.versionPickAction(3, 3, true, true)).toBe('none');
    expect(V.versionPickAction(4, 3, false, false)).toBe('select');
    expect(V.versionPickAction(3, 3, true, false)).toBe('retry');
    expect(V.versionPickAction(3, 3, false)).toBe('none');
    expect(V.versionPickAction(4, 3, false)).toBe('select');   // 기본값 — 진행 중 아님
  });
  it('그 밖 실패(409 손상): 응답 전 다른 판을 눌러도 고른 판 · 미리 보기가 그대로 — 사유는 실제로 되돌리려던 판에 붙는다', async () => {
    const m = await readyToRestore();
    const p = m.restore();
    m.pickVersion(4); await tick();
    expect(m.shown()).toEqual(['고른 판:3', '상세:3·옛 원장', '확인', '진행 중']);
    expect(m.reqs.length).toBe(1);   // 판 4 상세를 읽지 않았다
    m.posts[0].open({ ok: false, code: 'versionUnreadable', reason: UNREADABLE });
    expect(await p).toBe('failed');
    expect(m.shown()).toEqual(['고른 판:3', '상세:3·옛 원장', `사유:${UNREADABLE}`, '확인']);
    expect(m.posts[0].body.versionId).toBe(3);
    m.pickVersion(4); await tick();   // 끝난 뒤에는 고를 수 있다 — 사유는 지워진다
    expect(m.shown()).toEqual(['고른 판:4', '읽는 중']);
  });
  it('충돌: 응답 전 다른 판을 눌러도 바뀌지 않고 — 되돌리려던 판의 미리 보기를 새 원장 기준으로 다시 읽는다', async () => {
    const m = await readyToRestore();
    const p = m.restore();
    m.pickVersion(5); await tick();
    m.posts[0].open({ ok: false, code: 'versionConflict', reason: '그 사이 바뀌었습니다.', latestId: 10 }); await tick();
    m.reloads[0].open({ latestId: 10 });
    expect(await p).toBe('conflict');
    await tick();
    expect(m.reqs.map((r) => r.vid)).toEqual([3, 3]);
    m.last().open({ v: '3·새 원장', readable: true }); await tick();
    expect(m.shown()).toEqual(['고른 판:3', '상세:3·새 원장', `사유:${V.restoreConflictText()}`]);
  });
  it('던짐(망 오류): 응답 전 누른 판은 무시 · 사유는 되돌리려던 판에', async () => {
    const m = await readyToRestore();
    const p = m.restore();
    m.pickVersion(6); await tick();
    m.posts[0].fail(Object.assign(new Error('Failed to fetch'), {})); await tick();
    m.reloads[m.reloads.length - 1].open({ latestId: 11 });   // 58회차 R58W-1: 던짐 갈래도 목록을 다시 읽는다
    expect(await p).toBe('error');
    // 58회차 R58W-1: 결과를 모르니 충돌 갈래처럼 확인을 끄고 되돌리려던 판의 미리 보기를 다시 읽는다(사유는 결과 모름 글)
    expect(m.reqs.map((r) => r.vid)).toEqual([3, 3]);
    m.last().open({ v: '3·새 원장', readable: true }); await tick();
    expect(m.shown()).toEqual(['고른 판:3', '상세:3·새 원장', `사유:${V.restoreUnknownText('Failed to fetch')}`]);
  });
});

describe('R30W-2: 첫 판 단추 초점은 한 번만', () => {
  it('focusOnce — 처음 한 번만 주고 · 단추가 아직 없으면(목록 읽는 중) 다음 기회로 미룬다', () => {
    const done = { current: false };
    const calls = [];
    const el = (n) => ({ focus: () => { calls.push(n); } });
    expect(V.focusOnce(done, null)).toBe(false);
    expect(done.current).toBe(false);
    expect(V.focusOnce(done, el('#15'))).toBe(true);
    expect(V.focusOnce(done, el('#16'))).toBe(false);   // 충돌 뒤 목록을 다시 받아 맨 위에 새 판이 생겨도
    expect(calls).toEqual(['#15']);
  });
});

describe('R30W-2 갈래: 확인 단계의 초점', () => {
  it('confirmFocusStep — 열면 취소 · 취소로 닫으면 되돌리기 단추 · 판 바꾸기 · 충돌로 꺼지면 옮기지 않는다', () => {
    const back = { current: false };
    expect(V.confirmFocusStep(false, back)).toBe(null);           // 창을 열 때 · 판을 바꿔 상세 다시 읽기가 끌 때 · 충돌로 끌 때
    expect(V.confirmFocusStep(true, back)).toBe('cancel');
    back.current = true;                                           // '취소' 를 눌렀다
    expect(V.confirmFocusStep(false, back)).toBe('restore');
    expect(back.current).toBe(false);                              // 한 번 쓰면 내린다
    expect(V.confirmFocusStep(false, back)).toBe(null);
    back.current = true;                                           // 취소 표시가 남은 채 다시 열면 그 표시는 버린다
    expect(V.confirmFocusStep(true, back)).toBe('cancel');
    expect(V.confirmFocusStep(false, back)).toBe(null);
  });
  it('배선 — 두 단추 ref · 취소가 표시를 세운 뒤 끈다 · effect 의존 [confirm]', () => {
    expect(BODY).toContain('<button type="button" ref={restoreBtnRef} style={btnPri} onClick={() => setConfirm(true)}>이 판으로 되돌리기</button>');
    expect(BODY).toContain('<button type="button" ref={cancelRef} style={off(btn, busy)} disabled={busy} onClick={() => { backToRestore.current = true; setConfirm(false); }}>취소</button>');
    expect(BODY).toMatch(/useEffect\(\(\) => \{\s*const t = confirmFocusStep\(confirm, backToRestore\);\s*\(t === 'cancel' \? cancelRef : t === 'restore' \? restoreBtnRef : null\)\?\.current\?\.focus\?\.\(\);\s*\}, \[confirm\]\);/);
  });
});

describe('30회차 화면 배선', () => {
  it('판 목록 단추: 진행 중 잠금 · autoFocus 없음 · 첫 단추 ref · 한 번만 초점 effect', () => {
    expect(BODY).toMatch(/const a = versionPickAction\(vid, selVid, !!detailErr, busy\);/);
    expect(BODY).toContain('<button type="button" ref={i === 0 ? firstVerRef : undefined} onClick={() => pickVersion(v.id)} aria-pressed={v.id === selVid} disabled={busy}');
    expect(BODY).not.toMatch(/autoFocus=/);   // 속성으로는 없다(주석의 낱말은 괜찮다)
    expect(BODY).toContain('const firstFocused = useRef(false);');
    expect(BODY).toContain('useEffect(() => { focusOnce(firstFocused, firstVerRef.current); }, [list]);');
  });
  it('사유 글: 초점을 받을 수 있고(tabIndex -1) · 바뀌면 스크롤 없이 초점 → 보이는 곳으로 당기기', () => {
    expect(BODY.match(/\{msg \? <div ref=\{msgRef\} role="alert" tabIndex=\{-1\}/g)).toHaveLength(1);
    expect(BODY).toContain("useEffect(() => { if (!msg) return; const el = msgRef.current; el?.focus?.({ preventScroll: true }); el?.scrollIntoView?.({ block: 'nearest' }); }, [msg]);");
  });
});
