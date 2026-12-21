// 랙 실장도 47회차 W 확정 2건(낮음) 회귀 + 구조 재설계(쓰기 추적표).
//   R47W-1(11-20 `f8f8d91f` 판 되돌리기 화면부터 · '바뀐 것이 없어' 로 끝나는 꼴은 11-26 `628578f6` 부터 — W Chromium 재현 1440 · 400 · 가로채기 늦춤):
//     판 되돌리기는 run 을 거치지 않아 45회차(`valsPending` — 응답 뒤 다시 불러오기 전) · 46회차(`busyRoom` — 응답 전) 잠금이 둘 다 걸리지 않았다 —
//     되돌린 뒤 · 되돌리는 동안(창을 닫고) 연 '랙 고치기' 창이 되돌리기 전 값을 보였고, 그 값 그대로 두려는 저장은 '바뀐 것이 없어 저장하지 않았습니다' 로 끝나 원장에는 되돌린 값이 남았다.
//   R47W-2(시험 공백 · 46회차부터): 충돌(409 revConflict) 뒤 다시 불러오는 동안의 잠금(run 의 finally 까지)을 지우는 변이가 웹 시험을 모두 통과했다.
//   고침(구조): 45 · 46 · 47회차에 같은 결함이 쓰기 길마다 하나씩 나왔다 — 길마다 표시를 붙이지 않고, 이 화면의 원장 쓰기를 **모두** 쓰기 추적표(`writeTracker`) 하나로 보내고
//     잠금은 '가는 중인 쓰기' 와 '화면 자료를 읽으려고 보낸 뒤(readAt) 끝난 쓰기' 로 한 번 판정한다(`editOpenBlocked(view, writes)`).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { editOpenBlocked, writeTracker, writesReducer, WRITES_IDLE, opChanged, versionRestoreRun } from './rackView.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const room = (id, corp, readAt) => ({ room: { id }, corp: { id: corp }, rev: 5, readAt, racks: [{ id: 'k1', role: 'Q' }], places: [] });
/** RackTool 과 같은 짜임 — 추적표의 post 는 원장 대신 body.__p(약속)를 기다린다 · 상태는 writesReducer 로. */
const mk = () => {
  let st = WRITES_IDLE; const log = [];
  const t = writeTracker((b) => b.__p, (a) => { st = writesReducer(st, a); log.push(a.type); });
  return { t, st: () => st, log };
};

describe('R47W-1: 판 되돌리기도 쓰기 추적표를 지난다 — 되돌리는 동안 · 뒤 다시 불러오기 전에는 그 법인 전산실의 고치기 창을 잠근다', () => {
  // RackTool 의 postOp 와 같은 꼴: (body) => wt.current.track({ corp: body?.corpId }, (post) => post(body))
  const restoreIo = (w, over = {}) => {
    const s = { busy: false, msg: '', confirm: true, picked: true, restored: [], failed: [] };
    const listGate = over.listGate || null;
    return {
      s,
      io: {
        post: (body) => w.t.track({ corp: body?.corpId }, (post) => post({ ...body, __p: over.reply.p })),
        reload: async () => { if (listGate) await listGate.p; return { versions: [] }; },
        setBusy: (b) => { s.busy = b; }, setMsg: (m) => { s.msg = m; }, setConfirm: (c) => { s.confirm = c; },
        refreshDetail: () => {}, clearPick: () => { s.picked = false; },
        onRestored: (text, corp) => { s.restored.push(corp); over.onRestored?.(); },
        onFailed: (why, corp) => { s.failed.push(corp); },
      },
    };
  };
  it('되돌리는 동안 잠김 → 응답 뒤 판 목록을 다시 읽는 동안도 잠김 → 부모가 보낸 다시 불러오기가 오면 풀림 · 다른 법인은 내내 그대로', async () => {
    const w = mk();
    let view = room('r1', 'seoul', w.t.now());
    const other = room('r9', 'busan', w.t.now());
    const reply = gate(); const listGate = gate();
    let reloadReadAt = null;
    const { s, io } = restoreIo(w, { reply, listGate, onRestored: () => { reloadReadAt = w.t.now(); } });
    expect(editOpenBlocked(view, w.st())).toBe(false);
    const run = versionRestoreRun({ corpId: 'seoul', versionId: 7, latestId: 9 }, io);
    await tick();
    expect(s.busy).toBe(true);
    expect(editOpenBlocked(view, w.st())).toBe(true);   // 되돌리는 동안(W 재현 ② — 창을 닫고 연 '랙 고치기')
    expect(editOpenBlocked(other, w.st())).toBe(false);
    reply.open({ ok: true, restoredFrom: 7, latestId: 10 });
    await tick();
    expect(w.st().inflight).toEqual([]);
    // 62회차 R62W-2: 부모는 판 목록을 다시 읽기 **전에** 알림을 받아 전산실을 다시 부른다(예전엔 목록 GET 이 걸리면 부모가 부르지도 않아 잠금이 약 61초 갔다)
    expect(s.restored).toEqual(['seoul']);
    expect(s.busy).toBe(true);   // 창은 아직 판 목록을 다시 읽는 중
    expect(editOpenBlocked(view, w.st())).toBe(true);   // 응답 뒤 다시 불러오기 응답 전 — 화면은 아직 옛 자료(W 재현 ①)
    view = { ...room('r1', 'seoul', reloadReadAt), racks: [{ id: 'k1', role: 'P' }] };
    expect(editOpenBlocked(view, w.st())).toBe(false);   // 판 목록이 아직 오지 않아도 부모의 다시 불러오기가 오면 풀린다
    listGate.open(); await run;
    expect(s.restored).toEqual(['seoul']);
    expect(s.busy).toBe(false);
    expect(editOpenBlocked(view, w.st())).toBe(false);
    expect(editOpenBlocked(other, w.st())).toBe(false);
  });
  it('되돌리는 동안 보낸 조회가 응답 뒤에 오면(늦게 온 옛 자료) 그 자료로는 열지 않는다', async () => {
    const w = mk();
    const reply = gate();
    const { io } = restoreIo(w, { reply });
    const run = versionRestoreRun({ corpId: 'seoul', versionId: 7, latestId: 9 }, io);
    await tick();
    const midReadAt = w.t.now();   // 되돌리는 동안 전산실을 바꿨다 돌아와 보낸 조회
    reply.open({ ok: true, restoredFrom: 7, latestId: 10 }); await run;
    expect(editOpenBlocked(room('r1', 'seoul', midReadAt), w.st())).toBe(true);
    expect(editOpenBlocked(room('r1', 'seoul', w.t.now()), w.st())).toBe(false);
  });
  // 59회차 R59W-1 · 2: 던진 거절(postJson 이 던진 4xx · 쓰기 전에 멈췄다고 코드로 밝힌 503)은 본문 거절과 같다 — 끊김 · 시한 같은 결과 모름은 아래 따로.
  const thrown = (status, body) => Promise.reject(Object.assign(new Error(body?.reason || `HTTP ${status}`), { status, body }));
  it('되돌리기가 거절(충돌 · 실패 · 던진 거절 403 · 못 읽음 503)로 끝나면 잠금을 남기지 않는다', async () => {
    for (const out of [{ ok: false, code: 'versionConflict', reason: 'x' }, { ok: false, reason: 'y' }, 'throw403', 'throw503']) {
      const w = mk();
      const view = room('r1', 'seoul', w.t.now());
      const reply = gate();
      const { io } = restoreIo(w, { reply });
      const run = versionRestoreRun({ corpId: 'seoul', versionId: 7, latestId: 9 }, io);
      await tick();
      expect(editOpenBlocked(view, w.st())).toBe(true);
      reply.open(out === 'throw403' ? thrown(403, { ok: false, reason: '권한이 없습니다.' })
        : out === 'throw503' ? thrown(503, { ok: false, code: 'settingsUnreadable', reason: '설정을 읽지 못했습니다.' }) : out);
      await run;
      expect(editOpenBlocked(view, w.st())).toBe(false);
    }
  });
  it('되돌리기가 결과 모름(끊김 · 502)으로 끝나면 잠금을 남긴다 — 끝난 뒤 보낸 조회로 풀린다(59회차 R59W-2)', async () => {
    for (const out of ['net', 'throw502']) {
      const w = mk();
      const view = room('r1', 'seoul', w.t.now());
      const reply = gate();
      const { io } = restoreIo(w, { reply });
      const run = versionRestoreRun({ corpId: 'seoul', versionId: 7, latestId: 9 }, io);
      await tick();
      reply.open(out === 'net' ? Promise.reject(new Error('Failed to fetch')) : thrown(502, {}));
      await run;
      expect(editOpenBlocked(view, w.st())).toBe(true);
      expect(editOpenBlocked(room('r1', 'seoul', w.t.now()), w.st())).toBe(false);
    }
  });
});

describe('R47W-2: 충돌(revConflict) 뒤 다시 불러오는 동안도 그 전산실의 쓰기는 가는 중이다', () => {
  // RackTool run 과 같은 짜임 — 몸통 전체가 track 의 fn 이고, 충돌이면 그 안에서 다시 불러온 뒤 끝난다
  const runLike = (w, reply, reloadGate) => w.t.track({ room: 'r1' }, async (post) => {
    const r = await post({ op: 'rack.update', __p: reply.p });
    if (r?.ok === false && r.code === 'revConflict') { await reloadGate.p; return null; }
    return r;
  });
  it('보내는 동안 잠김 → 충돌 응답 뒤 다시 불러오는 동안도 잠김 → 다시 불러온 자료로 풀림(충돌은 끝난 순번을 남기지 않는다)', async () => {
    const w = mk();
    const view = room('r1', 'seoul', w.t.now());
    const reply = gate(); const reloadGate = gate();
    const done = runLike(w, reply, reloadGate);
    await tick();
    expect(editOpenBlocked(view, w.st())).toBe(true);
    reply.open({ ok: false, code: 'revConflict', reason: '다른 관리자가 바꿨습니다' });
    await tick();
    const reloadReadAt = w.t.now();   // run 안의 loadRoom 이 보낸 조회
    expect(editOpenBlocked(view, w.st())).toBe(true);
    reloadGate.open(); await done;
    expect(w.st().done).toEqual({});
    expect(editOpenBlocked(room('r1', 'seoul', reloadReadAt), w.st())).toBe(false);
  });
});

describe('쓰기 추적표 — 판정 하나', () => {
  it('opChanged — 성공 · 바뀐 것 있음 · 값을 먼저 반영하지 않음일 때만', () => {
    expect(opChanged({ ok: true, rev: 6 })).toBe(true);
    expect(opChanged({ rev: 6 })).toBe(true);
    expect(opChanged({ ok: true, unchanged: true })).toBe(false);
    expect(opChanged({ ok: false, code: 'revConflict' })).toBe(false);
    expect(opChanged({ ok: true }, true)).toBe(false);
    expect(opChanged(null)).toBe(false);
    expect(opChanged(undefined)).toBe(false);
  });
  it('writesReducer — 시작 · 끝 · 모르는 끝은 무시 · 바뀐 쓰기만 대상별 최신 끝난 순번 · 대상 없는 쓰기는 남기지 않음', () => {
    let s = WRITES_IDLE;
    s = writesReducer(s, { type: 'begin', id: 1, scope: { room: 'r1' } });
    s = writesReducer(s, { type: 'begin', id: 2, scope: { corp: 'c1' } });
    s = writesReducer(s, { type: 'begin', id: 3, scope: {} });
    expect(s.inflight.map((x) => x.keys)).toEqual([['room:r1'], ['corp:c1'], []]);
    expect(writesReducer(s, { type: 'end', id: 99, changed: true, at: 50 })).toBe(s);
    expect(writesReducer(s, { type: 'other' })).toBe(s);
    s = writesReducer(s, { type: 'end', id: 3, changed: true, at: 4 });
    expect(s.done).toEqual({});
    s = writesReducer(s, { type: 'end', id: 2, changed: false, at: 5 });
    expect(s.done).toEqual({});
    s = writesReducer(s, { type: 'end', id: 1, changed: true, at: 6 });
    expect(s).toEqual({ inflight: [], done: { 'room:r1': 6 }, doubt: {} });   // 61회차: 결과 모름 끝(`doubt`)은 따로 — 이 끝은 결과를 안다
    s = writesReducer(writesReducer(s, { type: 'begin', id: 7, scope: { room: 'r1' } }), { type: 'end', id: 7, changed: true, at: 3 });
    expect(s.done['room:r1']).toBe(6);   // 순번은 줄지 않는다
    expect(WRITES_IDLE.inflight).toEqual([]);
  });
  it('editOpenBlocked — 같은 법인 · 같은 전산실만 · 읽은 순번이 끝난 순번과 같으면(끝난 뒤 보낸 조회) 풀림 · 읽은 순번이 없으면 끝난 쓰기에 잠김', () => {
    const writes = { inflight: [], done: { 'room:r1': 6, 'corp:c2': 9 } };
    expect(editOpenBlocked(room('r1', 'c1', 5), writes)).toBe(true);
    expect(editOpenBlocked(room('r1', 'c1', 6), writes)).toBe(false);
    expect(editOpenBlocked(room('r1', 'c1', 7), writes)).toBe(false);
    expect(editOpenBlocked(room('r2', 'c2', 8), writes)).toBe(true);
    expect(editOpenBlocked(room('r2', 'c2', 9), writes)).toBe(false);
    expect(editOpenBlocked(room('r3', 'c3', 0), writes)).toBe(false);
    expect(editOpenBlocked({ room: { id: 'r1' } }, writes)).toBe(true);
    expect(editOpenBlocked({ room: { id: 'r3' } }, writes)).toBe(false);
    expect(editOpenBlocked({ room: { id: 'r1' }, readAt: '9' }, writes)).toBe(true);   // 수가 아닌 읽은 순번은 없는 것과 같다
    expect(editOpenBlocked(null, writes)).toBe(false);
    expect(editOpenBlocked(room('r1', 'c1', 0))).toBe(false);
    expect(editOpenBlocked(room('r5', 'c5', 0), { inflight: [{ id: 1, keys: ['corp:c5'] }], done: {} })).toBe(true);
    expect(editOpenBlocked(room('r5', 'c5', 0), { inflight: [{ id: 1, keys: ['room:r6', 'corp:c6'] }], done: {} })).toBe(false);
  });
  it('track — 시작 · 끝을 한 번씩 · fn 이 던져도 끝을 적는다 · 끝난 순번은 그 전에 읽은 모든 순번보다 크다 · fn 의 값을 돌려준다', async () => {
    const w = mk();
    const before = w.t.now();
    expect(await w.t.track({ room: 'r1' }, async (post) => { await post({ __p: Promise.resolve({ ok: true, rev: 2 }) }); return 'r'; })).toBe('r');
    expect(w.log).toEqual(['begin', 'end']);
    expect(w.st().done['room:r1']).toBeGreaterThan(before);
    expect(w.st().done['room:r1']).toBe(w.t.now());
    await expect(w.t.track({ room: 'r2' }, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(w.log).toEqual(['begin', 'end', 'begin', 'end']);
    expect(w.st().inflight).toEqual([]);
    expect(w.st().done['room:r2']).toBeUndefined();
    await w.t.track({ room: 'r3' }, async (post) => { await post({ __p: Promise.resolve({ ok: true }) }); throw new Error('after'); }).catch(() => null);
    expect(w.st().done['room:r3']).toBe(w.t.now());   // 보낸 쓰기가 값을 바꿨으면 뒤에서 던져도 남긴다
  });
});

describe('R47W-1 · R47W-2 배선 — 이 화면의 원장 쓰기는 모두 쓰기 추적표로', () => {
  it('RackTool.jsx 가 원장에 보내는 곳은 추적표를 만드는 한 곳뿐 · 추적표를 쓰는 곳은 run 과 판 되돌리기 둘', () => {
    expect(src.split('postJson(').length - 1).toBe(1);
    expect(src).toContain("if (!wt.current) wt.current = writeTracker((body) => postJson('/tools/rack/op', body), dispatchWrites);");
    expect(src.split("'/tools/rack/op'").length - 1).toBe(1);
    expect(src.split('wt.current.track(').length - 1).toBe(2);
    expect(src).toContain('postOp={(body) => wt.current.track({ corp: body?.corpId }, (post) => post(body))}');
    expect(src).toMatch(/const \[writes, dispatchWrites\] = useReducer\(writesReducer, WRITES_IDLE\);/);
  });
  it('run — 몸통 전체가 한 쓰기(충돌 뒤 다시 불러오기도 그 안) · 보내기는 추적표의 post 로만', () => {
    // 60회차: 몸통은 rackView.js roomWriteRun(시험이 그 함수를 부른다 — rackViewR60fix1221) · RackTool 은 추적표 · 지금 자리 · 로더를 넘기는 배선만
    expect(src).toContain('const run = useCallback((body, opts = {}) => roomWriteRun(body, opts, {\n    track: (scope, fn) => wt.current.track(scope, fn),');
    expect(src).toContain('loadRoom: () => loadRoom(roomIdRef.current), loadTree, lastRoomErr: () => lastRoomErr.current,');
    const view = fs.readFileSync(path.join(here, 'rackView.js'), 'utf8');
    const at = view.indexOf('export async function roomWriteRun(');
    const body = view.slice(at, view.indexOf('\n}\n', at) + 2);
    expect(body).toMatch(/\n {2}let unknown = false;\n {2}let out = null;\n {2}try \{\n {4}out = await io\.track\(\{ room: writeRoom \}, async \(post\) => \{/);
    // 59회차 R59W-3: 결과 모름 뒤 다시 읽기만 추적표 밖(끝난 뒤) · 61회차: 저장 잠금은 쓰기 요청 동안만(track 을 감싼 finally) · 다시 읽기는 그 뒤 — 다른 것은 모두 몸통 안
    const tail = body.slice(body.lastIndexOf('    });\n  } finally {'));
    expect(tail).toMatch(/^ {4}\}\);\n {2}\} finally \{ io\.setBusy\(false\); io\.setBusyModal\(null\); \}[^\n]*\n {2}if \(unknown\) \{\n {4}\/\/[^\n]*\n {4}quietly\(io\.loadRoom\);\n {4}await quietly\(reloadTree \|\| io\.loadTree\);\n {2}\}\n {2}return out;\n\}$/);
    expect(body).toContain('const fresh = await io.loadRoom();');
    expect(body).toContain('const r = await post(body, { applied });');
    expect(body.indexOf('const r = await post(')).toBeLessThan(body.indexOf('const fresh = await io.loadRoom('));
    expect(body).not.toMatch(/postJson|fetchJson|io\.track\(.*io\.track\(/s);
  });
  it('loadRoom — 조회를 보내기 전에 읽은 순번을 잡아 화면 자료에 붙인다', () => {
    const at = src.indexOf('const loadRoom = useCallback(');
    const body = src.slice(at, src.indexOf('}, []);', at));
    const grab = body.indexOf('const readAt = wt.current.now();');
    expect(grab).toBeGreaterThan(0);
    expect(grab).toBeLessThan(body.indexOf('await fetchJson('));
    expect(body).toContain('setView({ ...v, loadSeq: my, readAt });');
  });
  it('판 기록 창은 부모의 postOp 로만 보낸다', () => {
    expect(src).toMatch(/function VersionsModal\(\{ corpId, corpName, isAdmin, postOp, onClose, onRestored, onFailed, reloadSignal \}\)/);   // 49회차 R49W-3 ②: 되돌리기 신호
    expect(src).toMatch(/post: postOp, reload: load,/);
  });
});
