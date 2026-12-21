// 랙 실장도 — 2026-12-21 61회차(60회차 수정분 반증) 수정의 화면 몫. 서버 몫은 rackR61fix1221.
//   구조 재설계(60회차 R60W-1 고침이 양쪽으로 어긋났다 — 잠금 끝을 '다시 읽기 요청이 끝남' 에 묶었다):
//   R61W-1(W 재현 · 59부터 · 60 ①이 덜 고침): 결과 모름 뒤 전산실 다시 읽기가 **실패**하면 바깥 finally 가 잠금을 풀어, 열린 장비 · 랙 창의 저장이 옛 rev 로 나가
//     자기 저장 때문에 409 가 떴다(낡은 띠는 창의 덮개 아래).
//   R61W-2(W 재현 · 60 ①이 만듦): 잠금을 `Promise.all([전산실, 목록])` 끝까지 쥐어, 화면 자료는 이미 새것인데 목록 GET 이 걸리면 20초(전부 걸리면 61초) 잠겼다('저장하는 중').
//   → 저장 잠금(busy)은 쓰기 요청 동안만 · 옛 rev 로 나가지 않게 하는 잠금은 **화면 자료가 그 쓰기를 담았는가** 하나(`roomRevDoubt` — 추적표의 `doubt` 와 `readAt`).
//     같은 판정으로 판 되돌리기 뒤(법인 전산실 전부의 rev 가 바뀌는데 화면 자료에 반영하지 않는다 — 메인이 찾음 · 되돌리기 기능부터)도 잠근다.
//   R61W-3(W 변이 — 시험 틈): 창 · 자리 대조(`sameModal` · `sameRoom`)를 갈래마다 빼거나 배선을 `modal: () => null` 로 바꿔도 시험이 통과했다 → 갈래 × 대조 표 · 배선 정규식.
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import { RevHoldNote, PlaceModal, RackModal } from './RackTool.jsx';
import { postJson } from '../../api.js';
import { stripComments } from '../../../../server/test/_stripComments.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = stripComments(fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8'));
const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear() }; };
/** 실제 `postJson` 이 그 상태 · 본문에 던지는 오류(가짜를 손으로 만들지 않는다 — 59회차 교훈). */
async function thrownBy(status, body) {
  vi.stubGlobal('localStorage', mem()); vi.stubGlobal('sessionStorage', mem());
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  try { await postJson('/tools/rack/op', { op: 'x' }); } catch (e) { return e; } finally { vi.unstubAllGlobals(); }
  throw new Error('던지지 않았다');
}
afterEach(() => { vi.unstubAllGlobals(); });

/**
 * RackTool 의 상태를 흉내 낸 io — 함수는 진짜(`roomWriteRun` · `writeTracker` · `writesReducer` · `roomRevDoubt` · `roomRevHold`).
 * 전산실 읽기는 RackTool loadRoom 처럼 보낼 때 순번을 `readAt` 으로 · 실패면 화면 자료에 `staleErr`(`viewAfterLoadFail`) · 가는 동안 `loading`.
 */
function harness({ modal = { kind: 'place' }, room = null, tree = null, corp = 'seoul' } = {}) {
  let st = V.WRITES_IDLE;
  const t = V.writeTracker((b) => b.__p, (a) => { st = V.writesReducer(st, a); });
  const s = { busy: false, busyModal: null, modalErr: '', notes: [], view: { room: { id: 'r1' }, corp: { id: corp }, rev: 5, readAt: 0 }, modal, busyLog: [], calls: [], loading: false };
  const io = {
    track: (scope, fn) => t.track(scope, fn),
    modal: () => s.modal,
    spot: () => ({ room: 'r1', site: 's1', corp }),
    setBusy: (b) => { s.busy = b; s.busyLog.push(b); },
    setBusyModal: (m) => { s.busyModal = m; },
    setModalErr: (x) => { s.modalErr = x; },
    say: (tone, text) => { s.notes.push([tone, text]); },
    setView: (f) => { s.view = typeof f === 'function' ? f(s.view) : f; },
    setModal: (m) => { s.modal = m; },
    loadRoom: async () => {
      s.calls.push(['room', st.inflight.length, t.now()]);
      const readAt = t.now();
      s.loading = true;
      try {
        const v = room ? await room() : { room: { id: 'r1' }, rev: 6 };
        if (v) s.view = { ...v, corp: { id: corp }, readAt }; else s.view = V.viewAfterLoadFail(s.view, 'r1', 1e9, new Error('시간 초과'));
        return v;
      } finally { s.loading = false; }
    },
    loadTree: async () => { s.calls.push(['tree']); return tree ? tree() : {}; },
    lastRoomErr: () => null,
  };
  return { s, io, st: () => st, t, hold: () => V.roomRevHold(s.view, st, s.loading) };
}
const reply = (p, rev = 5) => ({ __p: p, op: 'place.update', rev });

describe('쓰기 추적표 — 결과를 모르는 쓰기는 따로 센다(doubt)', () => {
  it('writesReducer — doubt 는 바뀐(changed) 끝에서만 · 대상별 최신 순번 · 줄지 않음 · 대상 없는 쓰기는 남기지 않음', () => {
    let s = V.WRITES_IDLE;
    expect(s.doubt).toEqual({});
    s = V.writesReducer(s, { type: 'begin', id: 1, scope: { room: 'r1' } });
    s = V.writesReducer(s, { type: 'begin', id: 2, scope: { corp: 'c1' } });
    s = V.writesReducer(s, { type: 'begin', id: 3, scope: {} });
    s = V.writesReducer(s, { type: 'end', id: 3, changed: true, doubt: true, at: 4 });
    expect(s.doubt).toEqual({});
    s = V.writesReducer(s, { type: 'end', id: 2, changed: true, at: 5 });   // 결과를 아는 끝
    expect(s.doubt).toEqual({});
    expect(s.done).toEqual({ 'corp:c1': 5 });
    s = V.writesReducer(s, { type: 'end', id: 1, changed: true, doubt: true, at: 6 });
    expect(s).toEqual({ inflight: [], done: { 'corp:c1': 5, 'room:r1': 6 }, doubt: { 'room:r1': 6 } });
    s = V.writesReducer(V.writesReducer(s, { type: 'begin', id: 7, scope: { room: 'r1' } }), { type: 'end', id: 7, changed: true, doubt: true, at: 3 });
    expect(s.doubt['room:r1']).toBe(6);
    // 상태에 doubt 칸이 없던 값(옛 모양)에도 쓴다
    const old = V.writesReducer(V.writesReducer({ inflight: [], done: {} }, { type: 'begin', id: 1, scope: { room: 'x' } }), { type: 'end', id: 1, changed: true, doubt: true, at: 2 });
    expect(old.doubt).toEqual({ 'room:x': 2 });
  });
  it('writeTracker — 던졌고 결과 모름(502 · 504 · 끊김 · 코드 없는 503)이면 doubt · 거절(400 · 409 본문 · 설정 못 읽은 503) · 성공 · 끌어 놓기 성공은 doubt 없음', async () => {
    const cases = [
      [() => Promise.reject(new TypeError('Failed to fetch')), true],
      [async () => Promise.reject(await thrownBy(502, { ok: false })), true],
      [async () => Promise.reject(await thrownBy(504, { ok: false })), true],
      [async () => Promise.reject(await thrownBy(503, { ok: false, reason: '잠시 뒤' })), true],
      [async () => Promise.reject(await thrownBy(400, { ok: false, reason: '거절' })), false],
      [async () => Promise.reject(await thrownBy(503, { ok: false, reason: 'settingsUnreadable' })), false],
      [() => Promise.resolve({ ok: false, code: 'revConflict' }), false],
      [() => Promise.resolve({ ok: true, rev: 6 }), false],
    ];
    for (const [mk, want] of cases) {
      let st = V.WRITES_IDLE;
      const t = V.writeTracker((b) => b(), (a) => { st = V.writesReducer(st, a); });
      const p = mk(); p.catch(() => null);
      await p.catch(() => null);   // 오류 객체가 다 만들어진 뒤 보낸다(실제 postJson 을 거친다)
      await t.track({ room: 'r1' }, (post) => post(() => p)).catch(() => null);
      expect('room:r1' in st.doubt, String(want)).toBe(want);
    }
    // 끌어 놓기(applied)라도 던졌으면 doubt(반영은 응답을 받은 뒤 — 화면은 옛 rev)
    let st = V.WRITES_IDLE;
    const t = V.writeTracker((b) => b(), (a) => { st = V.writesReducer(st, a); });
    await t.track({ room: 'r1' }, (post) => post(() => Promise.reject(new TypeError('Failed to fetch')), { applied: true })).catch(() => null);
    expect(st.doubt['room:r1']).toBe(2);
  });
});

describe('roomRevDoubt · roomRevHold — 판정 하나', () => {
  const view = (room, corp, readAt, extra = {}) => ({ room: { id: room }, corp: { id: corp }, readAt, ...extra });
  it('결과 모름 끝 > 읽은 순번이면 잠금 · 같거나 크면(끝난 뒤 보낸 조회) 풀림 · 다른 전산실 · 다른 법인은 아님', () => {
    const w = { inflight: [], done: { 'room:r1': 6 }, doubt: { 'room:r1': 6 } };
    expect(V.roomRevDoubt(view('r1', 'c1', 5), w)).toBe(true);
    expect(V.roomRevDoubt(view('r1', 'c1', 6), w)).toBe(false);
    expect(V.roomRevDoubt(view('r2', 'c1', 0), w)).toBe(false);
    expect(V.roomRevDoubt(view('r1', 'c1', '9'), w)).toBe(true);   // 수가 아닌 읽은 순번은 없는 것과 같다
    expect(V.roomRevDoubt(null, w)).toBe(false);
    expect(V.roomRevDoubt(view('r1', 'c1', 0))).toBe(false);
  });
  it('성공한 전산실 쓰기(done 만)는 잠그지 않는다 — 새 rev 를 바로 반영한다(점검 C19 · 고치기 창 잠금과 다른 점)', () => {
    const w = { inflight: [], done: { 'room:r1': 6 }, doubt: {} };
    expect(V.roomRevDoubt(view('r1', 'c1', 5), w)).toBe(false);
    expect(V.editOpenBlocked(view('r1', 'c1', 5), w)).toBe(true);
  });
  it('법인 전체 쓰기(판 되돌리기)는 성공해도 잠근다 — 법인 전산실 전부의 rev 가 바뀌는데 화면 자료에 반영하지 않는다', () => {
    const w = { inflight: [], done: { 'corp:c1': 6 }, doubt: {} };
    expect(V.roomRevDoubt(view('r1', 'c1', 5), w)).toBe(true);
    expect(V.roomRevDoubt(view('r1', 'c1', 6), w)).toBe(false);
    expect(V.roomRevDoubt(view('r1', 'c2', 5), w)).toBe(false);
    expect(V.roomRevDoubt({ room: { id: 'r1' }, readAt: 0 }, w)).toBe(false);   // 법인이 없는 자료
    expect(V.roomRevDoubt(view('r1', 'c1', 5), { inflight: [], done: {}, doubt: { 'corp:c1': 6 } })).toBe(true);
  });
  it('이 전산실 · 법인으로 가는 쓰기가 가는 중이면 잠금(writing) · 다른 곳 쓰기는 아님', () => {
    expect(V.roomRevHold(view('r1', 'c1', 0), { inflight: [{ id: 1, keys: ['corp:c1'] }], done: {}, doubt: {} })).toBe('writing');
    expect(V.roomRevHold(view('r1', 'c1', 0), { inflight: [{ id: 1, keys: ['room:r1'] }], done: {}, doubt: {} })).toBe('writing');
    expect(V.roomRevHold(view('r1', 'c1', 0), { inflight: [{ id: 1, keys: ['room:r2', 'corp:c2'] }], done: {}, doubt: {} })).toBe('');
  });
  it('사유 — 다시 읽기가 실패한 자료(staleErr)이고 지금 읽는 중이 아니면 failed · 읽는 중이면 loading', () => {
    const w = { inflight: [], done: {}, doubt: { 'room:r1': 6 } };
    expect(V.roomRevHold(view('r1', 'c1', 5), w, true)).toBe('loading');
    expect(V.roomRevHold(view('r1', 'c1', 5), w, false)).toBe('loading');
    expect(V.roomRevHold(view('r1', 'c1', 5, { staleErr: new Error('x') }), w, false)).toBe('failed');
    expect(V.roomRevHold(view('r1', 'c1', 5, { staleErr: new Error('x') }), w, true)).toBe('loading');
    expect(V.roomRevHold(view('r1', 'c1', 6, { staleErr: new Error('x') }), w, false)).toBe('');
  });
  it('글 — 저장 단추 · 창 안내 · 끌어 놓기 알림', () => {
    expect(V.saveButtonText(false, true, 'failed')).toBe('저장 중…');
    expect(V.saveButtonText(true, false, '')).toBe('앞 저장을 기다리는 중…');
    expect(V.saveButtonText(false, false, 'writing')).toBe('앞 저장을 기다리는 중…');
    expect(V.saveButtonText(false, false, 'loading')).toBe('다시 불러오는 중…');
    expect(V.saveButtonText(false, false, 'failed')).toBe('다시 불러온 뒤 저장');
    expect(V.saveButtonText(false, false)).toBe('저장');
    expect(V.revHoldNoteText('loading')).toBe('방금 바뀐 이 전산실을 다시 불러오는 중입니다 — 끝나면 저장할 수 있습니다.');
    expect(V.revHoldNoteText('failed', '시간 초과')).toBe('방금 바뀐 이 전산실을 다시 불러오지 못했습니다(시간 초과) — 다시 불러온 뒤 저장할 수 있습니다.');
    expect(V.revHoldNoteText('failed')).not.toContain('()');
    expect(V.revHoldNoteText('writing')).toBe('');
    expect(V.revHoldNoteText('')).toBe('');
    expect(V.dropBlockText(true, '')).toBe('앞 변경을 저장하는 중입니다 — 끝난 뒤 다시 놓으세요.');
    expect(V.dropBlockText(false, 'writing')).toBe('앞 변경을 저장하는 중입니다 — 끝난 뒤 다시 놓으세요.');
    expect(V.dropBlockText(false, 'loading')).toBe('방금 바뀐 이 전산실을 다시 불러오는 중입니다 — 끝난 뒤 다시 놓으세요.');
    expect(V.dropBlockText(false, 'failed')).toMatch(/다시 불러오지 못했습니다 — ‘다시 시도’ 로 불러온 뒤 다시 놓으세요\.$/);
    expect(V.dropBlockText(false, '')).toBe('');
  });
});

describe('R61W-1 · R61W-2 — 결과 모름 뒤 저장 잠금은 화면 자료가 그 쓰기를 담을 때까지(요청의 끝이 아니다)', () => {
  it('R61W-1: 전산실 다시 읽기가 실패하면 잠금이 남는다(failed) · 다시 시도가 성공하면 풀린다', async () => {
    let n = 0;
    const h = harness({ room: async () => { n += 1; return n === 1 ? null : { room: { id: 'r1' }, rev: 6 }; } });
    const run = V.roomWriteRun(reply(Promise.reject(await thrownBy(502, { ok: false }))), { roomId: 'r1' }, h.io);
    expect(await run).toBe(null);
    await tick();
    expect(h.s.busy).toBe(false);
    expect(h.s.view.staleErr).toBeTruthy();
    expect(h.hold()).toBe('failed');                    // 60회차 판은 여기서 잠금이 풀려 옛 rev 로 저장이 나갔다(자기 409)
    await h.io.loadRoom();                               // '다시 시도'
    expect(h.s.view.rev).toBe(6);
    expect(h.hold()).toBe('');
  });
  it('R61W-2: 목록 읽기가 걸려 있어도 전산실 자료가 오면 바로 풀린다 · run 은 목록 읽기를 기다린다(랙 종류 잠금)', async () => {
    const t = gate();
    const h = harness({ tree: () => t.p });
    let done = false;
    const run = V.roomWriteRun(reply(Promise.reject(await thrownBy(504, { ok: false }))), { roomId: 'r1' }, h.io).then((x) => { done = true; return x; });
    await tick(); await tick();
    expect(h.s.busy).toBe(false);
    expect(h.s.view.rev).toBe(6);
    expect(h.hold()).toBe('');                           // 60회차 판은 목록 GET 이 끝날 때까지(20초+) 잠겼다
    expect(done).toBe(false);
    t.open({});
    expect(await run).toBe(null);
  });
  it('전산실 읽기가 걸려 있어도 run 은 목록 읽기만 기다린다(걸린 전산실 읽기가 랙 종류 창을 잠그지 않게) · 그동안 rev 잠금은 loading', async () => {
    const g = gate();
    const h = harness({ room: () => g.p });
    expect(await V.roomWriteRun(reply(Promise.reject(new TypeError('Failed to fetch'))), { closeModal: false, reloadTree: async () => {} }, h.io)).toBe(null);
    expect(h.s.busy).toBe(false);
    expect(h.hold()).toBe('');                           // 대상 없는 쓰기(랙 종류) — rev 잠금 없음
    const h2 = harness({ room: () => g.p });
    expect(await V.roomWriteRun(reply(Promise.reject(new TypeError('Failed to fetch'))), { roomId: 'r1' }, h2.io)).toBe(null);
    expect(h2.hold()).toBe('loading');
    g.open({ room: { id: 'r1' }, rev: 7 });
    await tick();
    expect(h2.hold()).toBe('');
  });
  it('저장 잠금은 추적표가 그 쓰기를 끝낸 뒤 풀린다 — 풀리는 순간 doubt 가 이미 있다(틈이 없다)', async () => {
    const order = [];
    let st = V.WRITES_IDLE;
    const t = V.writeTracker((b) => b.__p, (a) => { st = V.writesReducer(st, a); order.push(`${a.type}${a.doubt ? '+doubt' : ''}`); });
    const h = harness();
    const io = { ...h.io, track: (sc, fn) => t.track(sc, fn), setBusy: (b) => { order.push(b ? 'busy' : `free:${'room:r1' in st.doubt}`); } };
    await V.roomWriteRun(reply(Promise.reject(new TypeError('Failed to fetch'))), { roomId: 'r1' }, io);
    expect(order.slice(0, 4)).toEqual(['begin', 'busy', 'end+doubt', 'free:true']);
  });
  it('끝나기 전에 둘째 쓰기가 시작돼도 첫 쓰기가 둘째의 저장 잠금을 풀지 않는다(풀기는 다시 읽기 전 한 번)', async () => {
    const t = gate();
    const h = harness({ tree: () => t.p });
    const first = V.roomWriteRun(reply(Promise.reject(new TypeError('Failed to fetch'))), { roomId: 'r1' }, h.io);
    await tick(); await tick();
    const g2 = gate();
    const second = V.roomWriteRun(reply(g2.p, 6), { roomId: 'r1' }, h.io);
    await tick();
    expect(h.s.busy).toBe(true);
    t.open({});
    await first;
    expect(h.s.busy).toBe(true);                         // 첫 쓰기의 끝(목록 읽기)이 둘째의 잠금을 풀지 않는다
    g2.open({ ok: true, rev: 7 });
    await second;
    expect(h.s.busy).toBe(false);
  });
});

describe('R61W-3 창 · 자리 대조 — 갈래마다(변이가 찾음)', () => {
  const branches = {
    conflict: () => Promise.resolve({ ok: false, code: 'revConflict', reason: '먼저 바뀜' }),
    reject: () => Promise.resolve({ ok: false, reason: '거절' }),
    success: () => Promise.resolve({ ok: true, rev: 6 }),
    thrown: () => Promise.reject(new TypeError('Failed to fetch')),
  };
  for (const [name, mk] of Object.entries(branches)) {
    it(`${name}: 다른 창을 열었으면 그 창에 쓰지 않고(닫지도 않는다) · 다른 자리면 알림을 쓰지 않는다 · 그대로면 둘 다`, async () => {
      // ① 다른 창 · 같은 자리
      const a = harness();
      const ga = gate();
      const ra = V.roomWriteRun(reply(ga.p), { roomId: 'r1' }, a.io);
      await tick();
      const other = { kind: 'rack' };
      a.s.modal = other;
      mk().then(ga.open, ga.fail);
      await ra; await tick();
      expect(a.s.modalErr, name).toBe('');
      expect(a.s.modal, name).toBe(other);
      expect(a.s.notes.length, name).toBe(1);
      // ② 같은 창 · 다른 자리
      const b = harness();
      const io = { ...b.io, spot: () => ({ room: 'r9', site: 's1', corp: 'seoul' }) };
      await V.roomWriteRun(reply(mk()), { roomId: 'r1' }, io);
      expect(b.s.notes, name).toEqual([]);
      if (name === 'success') expect(b.s.modal, name).toBe(null); else expect(b.s.modalErr, name).not.toBe('');
      // ③ 그대로
      const c = harness();
      await V.roomWriteRun(reply(mk()), { roomId: 'r1' }, c.io);
      expect(c.s.notes.length, name).toBe(1);
      if (name === 'success') expect(c.s.modal, name).toBe(null); else expect(c.s.modalErr, name).not.toBe('');
    });
  }
});

describe('창 렌더 — rev 잠금이면 저장 · 빼기를 잠그고 사유와 다시 시도를 창 안에', () => {
  const e = new Error('시간 초과');
  it('RevHoldNote — loading 은 안내만 · failed 는 사유 · 다시 시도 · writing · 없음은 그리지 않는다', () => {
    expect(renderToStaticMarkup(h(RevHoldNote, { hold: '', error: null, onRetry: () => {} }))).toBe('');
    expect(renderToStaticMarkup(h(RevHoldNote, { hold: 'writing', error: null, onRetry: () => {} }))).toBe('');
    const ld = renderToStaticMarkup(h(RevHoldNote, { hold: 'loading', error: null, onRetry: () => {} }));
    expect(ld).toContain('role="status"');
    expect(ld).toContain(V.revHoldNoteText('loading'));
    expect(ld).not.toContain('다시 시도');
    const fl = renderToStaticMarkup(h(RevHoldNote, { hold: 'failed', error: e, onRetry: () => {} }));
    expect(fl).toContain('role="alert"');
    expect(fl).toContain('다시 불러오지 못했습니다(시간 초과)');
    expect(fl).toContain('>다시 시도</button>');
  });
  const place = { id: 'p1', rackId: 'k1', uStart: 3, uSize: 1, face: 'full', kind: 'server', label: 'A' };
  const racks = [{ id: 'k1', name: 'A01', heightU: 42 }];
  for (const [Comp, props, remove] of [[PlaceModal, { init: place, racks }, '장비 빼기'], [RackModal, { init: { id: 'k1', name: 'A01', heightU: 42 }, types: [] }, '랙 지우기(빈 랙만)']]) {
    it(`${remove.slice(0, 2)} 창 — hold 면 저장 · 빼기 잠금(aria-disabled) · 단추 글 · 안내 · 없으면 열림`, () => {
      const base = { ...props, onClose: () => {}, onSave: () => {}, onRemove: () => {}, busy: false, saving: false, error: '' };
      const free = renderToStaticMarkup(h(Comp, base));
      expect(free).not.toContain('aria-disabled');
      expect(free).toContain('>저장</button>');
      const held = renderToStaticMarkup(h(Comp, { ...base, hold: 'failed', holdErr: e, onRetry: () => {} }));
      expect(held.split('aria-disabled="true"').length - 1).toBe(2);   // 빼기 · 저장
      expect(held).toContain('>다시 불러온 뒤 저장</button>');
      expect(held).toContain('다시 불러오지 못했습니다(시간 초과)');
      expect(held).toContain('>다시 시도</button>');
      const loading = renderToStaticMarkup(h(Comp, { ...base, hold: 'loading' }));
      expect(loading).toContain('>다시 불러오는 중…</button>');
      expect(loading.split('aria-disabled="true"').length - 1).toBe(2);
    });
  }
});

describe('배선 — RackTool', () => {
  it('run 의 창 · 자리 대조는 지금 열린 창 · 지금 자리(R61W-3 — `modal: () => null` · 연 때의 창 변이가 살아남았다)', () => {
    expect(src).toMatch(/\n {4}modal: \(\) => modalRef\.current,\n {4}spot: \(\) => \(\{ room: roomIdRef\.current, site: siteIdRef\.current, corp: corpIdRef\.current \}\),\n/);
  });
  it('rev 잠금은 한 번 계산 · 장비 · 랙 창 · 끌어 놓기가 그 값을 쓴다 · 다시 시도는 지금 전산실 다시 읽기', () => {
    expect(src.split('roomRevHold(').length - 1).toBe(1);
    expect(src).toContain('const revHold = roomRevHold(view, writes, loadingRoom);');
    expect(src.split('hold={revHold} holdErr={view?.staleErr} onRetry={() => loadRoom(roomIdRef.current)}').length - 1).toBe(2);
    const place = src.slice(src.indexOf("{modal?.kind === 'place' ? ("), src.indexOf("{modal?.kind === 'rack' ? ("));
    const rack = src.slice(src.indexOf("{modal?.kind === 'rack' ? ("), src.indexOf("{modal?.kind === 'site' ? ("));
    for (const s of [place, rack]) expect(s).toContain('hold={revHold} holdErr={view?.staleErr}');
    const drop = src.slice(src.indexOf('const onDropRack = async'), src.indexOf("if (d.type === 'place') {"));
    expect(drop).toContain('const blocked = dropBlockText(busy, revHold);');
    expect(drop.indexOf('dropBlockText(')).toBeLessThan(drop.indexOf('if (!c.ok)'));
    expect(src.split('dropBlockText(').length - 1).toBe(1);
    // 창 안: 잠금은 저장 잠금 또는 rev 잠금 · 단추는 그 값으로
    const pm = src.slice(src.indexOf('export function PlaceModal('), src.indexOf('export function RackModal('));
    const rm = src.slice(src.indexOf('export function RackModal('), src.indexOf('export function NameModal('));
    for (const s of [pm, rm]) {
      expect(s).toContain('const locked = busy || !!hold;');
      expect(s).toContain('<RevHoldNote hold={hold} error={holdErr} onRetry={onRetry} />');
      expect(s).toContain('{...lockedButtonProps(locked, () => onSave(f, f0), btnPri)}>{saveText(busy, saving, hold)}</button>');
      expect(s).toContain('{...lockedButtonProps(locked, onRemove,');
    }
  });
});
