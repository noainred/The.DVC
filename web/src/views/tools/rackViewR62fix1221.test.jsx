// 랙 실장도 62회차 W 확정 2건(낮음) 회귀.
//   R62W-1(시험 공백 · 61회차 `doubt` 칸부터): 결과 모름 표(`doubt`)를 뒤이은 '결과를 아는 바뀐 쓰기' 의 끝에서 지우는 변이(`writesReducer` 의 doubt 없는 갈래가 `doubt: {}` 를 돌려줌)가
//     웹 시험 전량을 통과했다 — 그러면 결과 모름 뒤 다시 읽는 동안 같은 전산실 이름 바꾸기(판정 밖 — 61회차 남긴 것 ①)가 성공하고 다시 읽기가 실패할 때 잠금이 풀려
//     열린 장비 · 랙 창 저장이 옛 rev 로 나간다(R61W-1 재발).
//   R62W-2(W 재현 · Chromium — 61회차 저장 잠금 `roomRevDoubt` ③ 이 드러냄 · 성공 갈래의 순서는 29 · 49회차부터): 판 되돌리기 성공 갈래만 판 목록을 다시 읽은 **뒤에** 부모에 알려
//     목록 GET 이 붙잡히면 부모의 전산실 다시 읽기가 나가지 않은 채 저장 · 빼기 · 놓기 · 추가 창이 약 61초 '다시 불러오는 중' 으로 잠겼다(전산실 GET 0건).
//     고침: 본문을 바꿨을 수 있는 갈래는 모두 부모 알림을 목록 다시 읽기 앞에(충돌 · 결과 모름 갈래의 onFailed 와 같은 순서).
import { describe, it, expect } from 'vitest';
import {
  writeTracker, writesReducer, WRITES_IDLE, roomWriteRun, roomRevHold, roomRevDoubt, viewAfterLoadFail, versionRestoreRun,
} from './rackView.js';

const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
/** RackTool 과 같은 짜임 — 추적표의 post 는 원장 대신 body.__p(약속 또는 함수)를 기다린다 · 상태는 writesReducer 로. */
const mk = () => {
  let st = WRITES_IDLE;
  const t = writeTracker((b) => (typeof b.__p === 'function' ? b.__p() : b.__p), (a) => { st = writesReducer(st, a); });
  return { t, st: () => st };
};
const cut = () => Object.assign(new TypeError('Failed to fetch'), {});   // 결과 모름(끊김 — writeThrowOutcome 'unknown')

describe('R62W-1: 결과 모름 표(doubt)는 뒤이은 다른 쓰기의 끝에서 지워지지 않는다', () => {
  it('리듀서 — doubt 가 있는 상태에서 결과를 아는 바뀐 쓰기 · 바뀌지 않은 쓰기 · 다른 열쇠의 결과 모름이 끝나도 앞 doubt 는 그대로', () => {
    let s = WRITES_IDLE;
    s = writesReducer(s, { type: 'begin', id: 1, scope: { room: 'r1' } });
    s = writesReducer(s, { type: 'end', id: 1, changed: true, doubt: true, at: 2 });
    expect(s.doubt).toEqual({ 'room:r1': 2 });
    // 같은 전산실의 결과를 아는 바뀐 쓰기(이름 바꾸기 성공)
    s = writesReducer(s, { type: 'begin', id: 3, scope: { room: 'r1' } });
    s = writesReducer(s, { type: 'end', id: 3, changed: true, at: 4 });
    expect(s.doubt).toEqual({ 'room:r1': 2 });
    expect(s.done).toEqual({ 'room:r1': 4 });
    // 다른 전산실의 결과를 아는 바뀐 쓰기 · 바뀌지 않은 쓰기
    s = writesReducer(s, { type: 'begin', id: 5, scope: { room: 'r2' } });
    s = writesReducer(s, { type: 'end', id: 5, changed: true, at: 6 });
    s = writesReducer(s, { type: 'begin', id: 7, scope: { room: 'r1' } });
    s = writesReducer(s, { type: 'end', id: 7, changed: false, at: 8 });
    expect(s.doubt).toEqual({ 'room:r1': 2 });
    // 다른 열쇠의 결과 모름 — 합친다(앞 열쇠를 지우지 않는다)
    s = writesReducer(s, { type: 'begin', id: 9, scope: { corp: 'c1' } });
    s = writesReducer(s, { type: 'end', id: 9, changed: true, doubt: true, at: 10 });
    expect(s.doubt).toEqual({ 'room:r1': 2, 'corp:c1': 10 });
    expect(s.inflight).toEqual([]);
    // 판정도 그대로 — 그 결과 모름 뒤에 읽은 자료가 없으면 잠근다
    const view = { room: { id: 'r1' }, corp: { id: 'c9' }, rev: 5, readAt: 1 };
    expect(roomRevDoubt(view, s)).toBe(true);
    expect(roomRevDoubt({ ...view, readAt: 2 }, s)).toBe(false);
  });

  it('실제 함수 — 결과 모름 뒤 다시 읽는 동안 같은 전산실 이름 바꾸기가 성공하고 다시 읽기가 실패하면 잠금은 failed 로 남는다', async () => {
    const w = mk();
    const s = { view: { room: { id: 'r1' }, corp: { id: 'c1' }, rev: 5, readAt: 0 }, loading: false };
    const g = gate();
    const io = {
      track: (sc, fn) => w.t.track(sc, fn), modal: () => null, spot: () => ({ room: 'r1', site: 's1', corp: 'c1' }),
      setBusy() {}, setBusyModal() {}, setModalErr() {}, say() {}, setModal() {},
      setView: (f) => { s.view = typeof f === 'function' ? f(s.view) : f; },
      loadRoom: async () => {
        s.loading = true;
        try { await g.p; return null; } catch (e) { s.view = viewAfterLoadFail(s.view, 'r1', 1e9, e); return null; } finally { s.loading = false; }
      },
      loadTree: async () => ({}), lastRoomErr: () => null,
    };
    // ① 장비 저장 — 커밋 뒤 끊김(결과 모름)
    await roomWriteRun({ __p: () => Promise.reject(cut()), op: 'place.update', rev: 5 }, { roomId: 'r1' }, io);
    expect(roomRevHold(s.view, w.st(), s.loading)).toBe('loading');
    // ② 다시 읽는 동안 같은 전산실 이름 바꾸기가 성공(이름 창은 판정 밖 — 61회차 남긴 것 ①)
    await roomWriteRun({ __p: () => Promise.resolve({ ok: true }), op: 'room.rename' }, { roomId: 'r1' }, io);
    expect(roomRevHold(s.view, w.st(), s.loading)).toBe('loading');
    // ③ 다시 읽기 실패 — doubt 가 지워졌으면 '' 로 풀려 열린 창 저장이 옛 rev 로 나간다
    g.fail(Object.assign(new Error('게이트웨이 오류'), { status: 502 }));
    await tick(); await tick();
    expect(s.view.staleErr).toBeTruthy();
    expect(roomRevHold(s.view, w.st(), s.loading)).toBe('failed');
  });
});

describe('R62W-2: 판 되돌리기 성공 — 부모 알림(본문 다시 읽기)은 판 목록 다시 읽기 앞에서', () => {
  const restoreIo = (w, over = {}) => {
    const log = [];
    const s = { busy: false, msg: '', confirm: true, picked: true };
    const io = {
      post: (body) => w.t.track({ corp: body?.corpId }, (post) => post({ ...body, __p: over.reply })),
      reload: async () => { log.push('reload'); if (over.listGate) await over.listGate.p; log.push('reload-end'); return { versions: [] }; },
      setBusy: (b) => { s.busy = b; }, setMsg: (m) => { s.msg = m; }, setConfirm: (c) => { s.confirm = c; },
      refreshDetail: () => { log.push('refresh'); }, clearPick: () => { s.picked = false; log.push('clearPick'); },
      onRestored: (text, corp) => { log.push(['restored', corp]); over.onRestored?.(); },
      onFailed: (why, corp, unknown) => { log.push(['failed', corp, unknown === true]); over.onFailed?.(); },
    };
    return { s, io, log };
  };

  it('목록 GET 이 끝나지 않아도 부모는 곧바로 알림을 받고, 부모가 부른 전산실 자료가 오면 저장 잠금이 풀린다(목록은 그 뒤)', async () => {
    const w = mk();
    let view = { room: { id: 'r1' }, corp: { id: 'seoul' }, rev: 5, readAt: w.t.now() };
    const other = { room: { id: 'r9' }, corp: { id: 'busan' }, rev: 2, readAt: w.t.now() };
    const reply = gate(); const listGate = gate();
    let parentReadAt = null;
    const { s, io, log } = restoreIo(w, { reply: reply.p, listGate, onRestored: () => { parentReadAt = w.t.now(); } });
    const run = versionRestoreRun({ corpId: 'seoul', versionId: 7, latestId: 9 }, io);
    await tick();
    expect(roomRevHold(view, w.st(), false)).toBe('writing');   // 되돌리는 동안
    reply.open({ ok: true, restoredFrom: 7, latestId: 10 });
    await tick();
    expect(log).toEqual([['restored', 'seoul'], 'reload']);   // 목록 GET 은 아직 — 부모는 이미 알림을 받았다
    expect(s.busy).toBe(true);
    expect(roomRevHold(view, w.st(), true)).toBe('loading');   // 부모가 부른 전산실 조회가 가는 중(화면은 옛 자료)
    view = { ...view, rev: 6, readAt: parentReadAt };          // 부모가 부른 전산실 자료가 왔다
    expect(roomRevHold(view, w.st(), false)).toBe('');         // 목록 GET 이 걸려 있어도 풀린다(예전엔 약 61초)
    expect(roomRevHold(other, w.st(), false)).toBe('');
    listGate.open();
    expect(await run).toBe('ok');
    expect(log).toEqual([['restored', 'seoul'], 'reload', 'reload-end', 'clearPick']);
    expect(s.busy).toBe(false);
    expect(s.picked).toBe(false);
  });

  it('갈래 넷의 순서 — 본문을 바꿨을 수 있는 갈래(성공 · 충돌 · 결과 모름)는 모두 부모 알림이 목록 다시 읽기 앞 · 거절은 다시 읽지 않는다', async () => {
    const cases = [
      [() => Promise.resolve({ ok: true, restoredFrom: 2, latestId: 4 }), 'ok', [['restored', 'kr'], 'reload', 'reload-end', 'clearPick']],
      [() => Promise.resolve({ ok: false, code: 'versionConflict', reason: '그 사이 바뀜' }), 'conflict', [['failed', 'kr', false], 'reload', 'reload-end', 'refresh']],
      [() => Promise.reject(cut()), 'error', [['failed', 'kr', true], 'reload', 'reload-end', 'refresh']],
      [() => Promise.reject(Object.assign(new Error('권한 없음'), { status: 403, body: { reason: '권한 없음' } })), 'error', [['failed', 'kr', false]]],
      [() => Promise.resolve({ ok: false, code: 'x', reason: '거절' }), 'failed', [['failed', 'kr', false]]],
    ];
    for (const [reply, want, order] of cases) {
      const w = mk();
      const { io, log } = restoreIo(w, { reply });
      expect(await versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, io)).toBe(want);
      expect(log).toEqual(order);
    }
  });
});
