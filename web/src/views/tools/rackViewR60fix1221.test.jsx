// 랙 실장도 — 2026-12-21 60회차(59회차 수정분 반증) 수정의 화면 몫. 서버 몫은 rackR60fix1221.
//   구조 재설계(59회차 고침 ⑤가 덜 고쳤다 — 시험이 RackTool run 을 사본 모형으로만 봐 저장 잠금을 못 봤다): run 몸통을 rackView.js `roomWriteRun` 으로 옮겨 이 시험이 그 함수를 부른다.
//   R60W-1(W 재현 · Chromium — 59 ⑤가 덜 고침): 결과 모름(커밋 뒤 502) 뒤 다시 읽는 동안 저장 잠금이 먼저 풀려, 옛 rev 로 다시 저장 · 끌어 놓기가 나가 자기 저장 때문에
//     409 '다른 사람이 이 전산실을 먼저 바꿨습니다' 가 떴다 → 잠금은 그 다시 읽기가 끝날 때까지.
//   R60W-2(W 재현 · Chromium — 그 전부터): 랙 종류 쓰기가 결과 모름이고 목록 다시 읽기도 실패하면 53회차 창 잠금 없이 쓰기 전 목록으로 지우기 · 추가가 열렸다(같은 이름 409)
//     → 결과 모름 뒤 트리 다시 읽기를 부르는 쪽이 고른다(`reloadTree` — 종류 동작은 `typesReloadHold`).
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';
import { postJson } from '../../api.js';
import { stripComments } from '../../../../server/test/_stripComments.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = stripComments(fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8'));
const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear() }; };
/** 실제 `postJson` 이 그 상태 · 본문에 던지는 오류(가짜를 손으로 만들지 않는다 — 59회차 교훈). */
async function thrownBy(status, body, { json = true } = {}) {
  vi.stubGlobal('localStorage', mem()); vi.stubGlobal('sessionStorage', mem());
  vi.stubGlobal('fetch', async () => new Response(json ? JSON.stringify(body) : String(body), { status, headers: { 'Content-Type': json ? 'application/json' : 'text/html' } }));
  try { await postJson('/tools/rack/op', { op: 'x' }); } catch (e) { return e; } finally { vi.unstubAllGlobals(); }
  throw new Error('던지지 않았다');
}
afterEach(() => { vi.unstubAllGlobals(); });

/**
 * RackTool 의 상태(바쁨 · 저장 중인 창 · 창 문구 · 알림 · 화면 자료)를 흉내 낸 io — 함수는 진짜(`roomWriteRun` · `writeTracker` · `writesReducer` · `editOpenBlocked`).
 * `reply` 는 post 가 돌려줄 약속 · `room` 은 다시 읽기 대답(gate 로 늦출 수 있다).
 */
function harness({ modal = { kind: 'place' }, room = null, tree = null } = {}) {
  let st = V.WRITES_IDLE;
  const t = V.writeTracker((b) => b.__p, (a) => { st = V.writesReducer(st, a); });
  const s = { busy: false, busyModal: null, modalErr: '', notes: [], view: { room: { id: 'r1' }, corp: { id: 'seoul' }, rev: 5, readAt: 0 }, modal, busyLog: [], calls: [] };
  const io = {
    track: (scope, fn) => t.track(scope, fn),
    modal: () => s.modal,
    spot: () => ({ room: 'r1', site: 's1', corp: 'seoul' }),
    setBusy: (b) => { s.busy = b; s.busyLog.push(b); },
    setBusyModal: (m) => { s.busyModal = m; },
    setModalErr: (x) => { s.modalErr = x; },
    say: (tone, text) => { s.notes.push([tone, text]); },
    setView: (f) => { s.view = typeof f === 'function' ? f(s.view) : f; },
    setModal: (m) => { s.modal = m; },
    loadRoom: async () => {
      s.calls.push(['room', st.inflight.length, t.now()]);
      const readAt = t.now();
      const v = room ? await room() : { room: { id: 'r1' }, rev: 6 };
      if (v) s.view = { ...v, corp: { id: 'seoul' }, readAt };
      return v;
    },
    loadTree: async () => { s.calls.push(['tree']); return tree ? tree() : {}; },
    lastRoomErr: () => null,
  };
  return { s, io, st: () => st, t };
}
const reply = (p) => ({ __p: p, op: 'place.update', rev: 5 });

// 61회차 구조 재설계(R61W-1 · R61W-2): 60회차의 '저장 잠금은 다시 읽기가 끝날 때까지' 는 잠금 끝을 요청의 끝에 묶어 양쪽으로 어긋났다 —
//   저장 잠금(busy)은 쓰기 요청 동안만 · 옛 rev 로 나가지 않게 하는 일은 '화면 자료가 그 쓰기를 담았는가'(`roomRevDoubt`)가 맡는다. 아래 두 시험은 그 계약으로 고쳤다.
//   행동 · 갈래 전부는 rackViewR61fix1221.
describe('R60W-1 전산실 쓰기 — 결과 모름이면 화면 자료가 그 쓰기를 담을 때까지 저장을 잠근다(61회차: 판정은 roomRevDoubt)', () => {
  it('커밋 뒤 502: 결과 모름 글 · 추적표가 끝난 뒤 다시 읽기 · 저장 잠금은 그 전에 풀리고 rev 잠금이 쥔다 · 다 읽은 뒤 풀림 · 고치기 창도 풀림', async () => {
    const g = gate();
    const h = harness({ room: () => g.p });
    const e = await thrownBy(502, { ok: false, reason: '게이트웨이 오류' });
    const run = V.roomWriteRun(reply(Promise.reject(e)), { roomId: 'r1' }, h.io);
    await tick(); await tick();
    // 다시 읽기는 추적표가 끝난 뒤(가는 쓰기 0) · 저장 잠금은 그 전에 풀렸다(61회차) — 옛 rev 로 나가지 않게 하는 일은 rev 잠금
    expect(h.s.calls[0]?.[0]).toBe('room');
    expect(h.s.calls[0][1]).toBe(0);
    expect(h.s.busy).toBe(false);
    expect(h.s.busyLog).toEqual([true, false]);
    expect(V.roomRevDoubt(h.s.view, h.st())).toBe(true);
    expect(h.s.modalErr).toBe(V.writeUnknownText('게이트웨이 오류'));
    expect(h.s.calls.map((c) => c[0])).toEqual(['room', 'tree']);
    expect(await run).toBe(null);   // 전산실 읽기는 기다리지 않는다(목록 읽기만)
    expect(V.roomRevDoubt(h.s.view, h.st())).toBe(true);
    g.open({ room: { id: 'r1' }, rev: 6 });
    await tick();
    expect(h.s.view.rev).toBe(6);
    expect(V.roomRevDoubt(h.s.view, h.st())).toBe(false);
    expect(V.editOpenBlocked(h.s.view, h.st())).toBe(false);
  });
  it('상태 없는 던짐(끊김) · 504 · 코드 없는 503 · maskPartial 도 같다 — 다시 읽기가 실패하면 rev 잠금은 그대로(R61W-1)', async () => {
    for (const mkErr of [async () => new TypeError('Failed to fetch'), () => thrownBy(504, { ok: false }), () => thrownBy(503, { ok: false, reason: '잠시 뒤' }), () => thrownBy(503, { ok: false, reason: '일부만', code: 'maskPartial' })]) {
      const g = gate();
      const h = harness({ room: () => g.p });
      const err = await mkErr();
      const run = V.roomWriteRun(reply(Promise.reject(err)), { roomId: 'r1' }, h.io);
      await tick(); await tick();
      expect(V.roomRevDoubt(h.s.view, h.st()), String(err?.message)).toBe(true);
      g.open(null);   // 다시 읽기 실패(로더가 낡은 화면 띠를 단다)
      await run; await tick();
      expect(h.s.busy).toBe(false);
      expect(V.roomRevDoubt(h.s.view, h.st()), String(err?.message)).toBe(true);
    }
  });
  it('다시 읽기가 던져도 잠금은 풀리고 쓰기는 null 로 끝난다(던지지 않는다 — 끌어 놓기 처리기에서 처리되지 않은 거절이 되지 않게)', async () => {
    const h = harness({ room: () => Promise.reject(new Error('읽기 실패')) });
    const out = await V.roomWriteRun(reply(Promise.reject(new TypeError('Failed to fetch'))), { roomId: 'r1' }, h.io);
    expect(out).toBe(null);
    expect(h.s.busy).toBe(false);
    expect(h.s.modalErr).toBe(V.writeUnknownText('Failed to fetch'));
  });
  it('거절(400 · 403 · 설정 못 읽은 503): 사유만 · 다시 읽지 않는다 · 바로 풀린다 · 추적표 잠금 없음', async () => {
    for (const [status, body, why] of [[400, { ok: false, reason: '시작 U 는 1 이상의 정수입니다.' }, '시작 U 는 1 이상의 정수입니다.'],
      [403, { ok: false, reason: '이 법인을 고칠 권한이 없습니다.' }, '이 법인을 고칠 권한이 없습니다.'],
      [503, { ok: false, reason: 'settingsUnreadable', detail: '설정을 읽지 못했습니다.' }, '설정을 읽지 못했습니다.']]) {
      const h = harness();
      const out = await V.roomWriteRun(reply(Promise.reject(await thrownBy(status, body))), { roomId: 'r1' }, h.io);
      expect(out).toBe(null);
      expect(h.s.calls).toEqual([]);
      expect(h.s.modalErr).toBe(why);
      expect(h.s.notes).toEqual([['err', why]]);
      expect(h.s.busyLog).toEqual([true, false]);
      expect(V.editOpenBlocked(h.s.view, h.st())).toBe(false);
    }
  });
  it('충돌(409 revConflict 본문): 쓰기 안에서 최신을 읽고(가는 쓰기 1) 창은 닫지 않는다 · 갈래 문구 · 풀림', async () => {
    const h = harness();
    const out = await V.roomWriteRun(reply(Promise.resolve({ ok: false, code: 'revConflict', reason: '다른 사람이 이 전산실을 먼저 바꿨습니다 — 최신 배치를 불러온 뒤 다시 하세요.' })), { roomId: 'r1' }, h.io);
    expect(out).toBe(null);
    expect(h.s.calls).toEqual([['room', 1, h.s.calls[0][2]]]);
    expect(h.s.modalErr).toMatch(/고친 칸은 그대로 두었습니다 — 다시 저장하면 고친 칸만 반영합니다\.$/);
    expect(h.s.notes[0][0]).toBe('warn');
    expect(h.s.modal).toEqual({ kind: 'place' });
    expect(h.s.busy).toBe(false);
  });
  it('성공: 새 rev 를 바로 반영 · 창 닫기 · 알림 · 다시 읽지 않는다(부르는 쪽이 읽는다) · 바뀐 것이 없으면 그 글', async () => {
    const h = harness();
    const r = { ok: true, rev: 6 };
    expect(await V.roomWriteRun(reply(Promise.resolve(r)), { roomId: 'r1', okText: '옮겼습니다.' }, h.io)).toBe(r);
    expect(h.s.view.rev).toBe(6);
    expect(h.s.modal).toBe(null);
    expect(h.s.notes).toEqual([['ok', '옮겼습니다.']]);
    expect(h.s.calls).toEqual([]);
    const h2 = harness();
    await V.roomWriteRun(reply(Promise.resolve({ ok: true, unchanged: true, rev: 5 })), { roomId: 'r1', closeModal: false }, h2.io);
    expect(h2.s.modal).toEqual({ kind: 'place' });
    expect(h2.s.notes).toEqual([['ok', '바뀐 것이 없어 저장하지 않았습니다.']]);
  });
  it('저장 중 창을 바꾸거나 자리를 옮겼으면 그 창 · 자리에 문구를 쓰지 않는다', async () => {
    const h = harness();
    const g = gate();
    const run = V.roomWriteRun(reply(g.p), { roomId: 'r1', siteId: 's1', corpId: 'seoul' }, { ...h.io, spot: () => ({ room: 'r2', site: 's1', corp: 'seoul' }) });
    await tick();
    h.s.modal = { kind: 'rack' };
    g.fail(await thrownBy(400, { ok: false, reason: '거절' }));
    await run;
    expect(h.s.modalErr).toBe('');
    expect(h.s.notes).toEqual([]);
  });
  it('저장 중 다른 창을 열었으면 성공해도 그 창을 닫지 않는다(쓰기를 시작한 창만 닫는다 — 변이가 찾음)', async () => {
    const h = harness();
    const g = gate();
    const run = V.roomWriteRun(reply(g.p), { roomId: 'r1' }, h.io);
    await tick();
    const other = { kind: 'rack' };
    h.s.modal = other;
    g.open({ ok: true, rev: 6 });
    await run;
    expect(h.s.modal).toBe(other);
    expect(h.s.view.rev).toBe(6);
    expect(h.s.notes).toEqual([['ok', '저장했습니다.']]);   // 자리는 그대로라 알림은 쓴다
  });
});

describe('R60W-2 랙 종류 동작 — 결과 모름 뒤 목록 다시 읽기도 창 잠금 도우미로', () => {
  const mkTree = (fetcher) => {
    let shown = 0; let need = 0; const out = { err: null };
    const load = V.latestLoader(fetcher, { ok: (t, my) => { shown = my; }, fail: (e) => { out.err = e; } });
    const hold = V.typesReloadHold(load, () => shown, (f) => { need = f(need); });
    return { load, hold, stale: () => V.typesListStale(need, shown), out };
  };
  it('type.add 커밋 뒤 502 + 목록 읽기 실패: 창이 잠긴다(53회차와 같은 잠금 — 쓰기 전 목록으로 지우기 · 추가가 열리지 않게)', async () => {
    const tr = mkTree(async () => { throw new Error('502'); });
    const h = harness();
    await V.roomWriteRun(reply(Promise.reject(await thrownBy(502, { ok: false }))), { closeModal: false, reloadTree: tr.hold }, h.io);
    expect(tr.stale()).toBe(true);
    expect(h.s.calls.map((c) => c[0])).toEqual(['room']);   // 보통 트리 읽기(io.loadTree) 대신 고른 읽기
    expect(h.s.busy).toBe(false);
  });
  it('보통 읽기였다면(59회차 판) 잠기지 않았다 — 그래서 고른 읽기가 필요하다', async () => {
    const tr = mkTree(async () => { throw new Error('502'); });
    const h = harness();
    await V.roomWriteRun(reply(Promise.reject(await thrownBy(502, { ok: false }))), { closeModal: false }, { ...h.io, loadTree: () => tr.load() });
    expect(tr.stale()).toBe(false);
  });
  it('목록 읽기가 성공하면 풀린 채 · 거절(409 본문 · 400)이면 고른 읽기도 부르지 않는다', async () => {
    const tr = mkTree(async () => ({ types: [] }));
    const h = harness();
    await V.roomWriteRun(reply(Promise.reject(new TypeError('Failed to fetch'))), { closeModal: false, reloadTree: tr.hold }, h.io);
    expect(tr.stale()).toBe(false);
    let n = 0;
    const h2 = harness();
    await V.roomWriteRun(reply(Promise.reject(await thrownBy(400, { ok: false, reason: '이름이 비었습니다.' }))), { closeModal: false, reloadTree: async () => { n += 1; } }, h2.io);
    await V.roomWriteRun(reply(Promise.resolve({ ok: false, reason: '같은 이름의 랙 종류가 이미 있습니다.' })), { closeModal: false, reloadTree: async () => { n += 1; } }, h2.io);
    expect(n).toBe(0);
  });
});

describe('배선 — RackTool 은 roomWriteRun 에 넘기기만', () => {
  it('run 은 roomWriteRun 하나 · 추적표 · 지금 자리 · 로더를 넘긴다 · 종류 추가 · 지우기는 고른 읽기(reloadAfterTypes)', () => {
    expect(src).toContain('const run = useCallback((body, opts = {}) => roomWriteRun(body, opts, {');
    expect(src.split('roomWriteRun(').length - 1).toBe(1);
    expect(src).toContain('track: (scope, fn) => wt.current.track(scope, fn),');
    expect(src).toContain('spot: () => ({ room: roomIdRef.current, site: siteIdRef.current, corp: corpIdRef.current }),');
    expect(src).toContain('loadRoom: () => loadRoom(roomIdRef.current), loadTree, lastRoomErr: () => lastRoomErr.current,');
    expect(src.split('reloadTree: reloadAfterTypes').length - 1).toBe(2);
    expect(src).toMatch(/run\(\{ op: 'type\.add', name, heightU \}, \{ okText: '랙 종류를 추가했습니다\.', closeModal: false, reloadTree: reloadAfterTypes \}\)/);
    expect(src).toMatch(/run\(\{ op: 'type\.remove', id \}, \{ okText: '랙 종류를 지웠습니다\.', closeModal: false, reloadTree: reloadAfterTypes \}\)/);
    // 끌어 놓기는 저장 잠금 · rev 잠금 동안 거절한다(61회차 — 글 · 판정은 rackView.js dropBlockText · 행동은 rackViewR61fix1221)
    expect(src).toMatch(/const blocked = dropBlockText\(busy, revHold\);[^\n]*\n {4}if \(blocked\) \{ say\('warn', blocked\); return; \}/);
    // 화면이 상태를 따로 가르지 않는다(판정은 rackView.js 하나)
    expect(src).not.toMatch(/writeThrowOutcome|failReasonText|\.status\s*(?:===|>=|<)/);
  });
});
