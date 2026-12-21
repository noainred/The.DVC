// 랙 실장도 — 2026-12-21 59회차(58회차 수정분 반증) 수정의 화면 몫. 서버 몫은 rackR59fix1221.
//   구조 재설계(58회차 고침이 새 결함을 만들었다 — CLAUDE.md '부분 수정을 멈추고 구조를 다시 설계'): 쓰기 요청이 **던진** 오류의 결과를 한 판정(`writeThrowOutcome`)으로 가른다.
//   R59W-1(W 재현 = R59L-2 · 58회차 고침 ⑥이 만듦): `postJson` 은 409 밖 실패 상태를 모두 던진다 — 서버가 받아 거절한 되돌리기(403 · 404 · 400 · 설정을 못 읽은 503)까지
//     '결과 모름 — 서버는 되돌렸을 수 있습니다' 로 적고 목록 · 미리 보기 · 본문을 다시 읽었다(실제 503 settingsUnreadable 에 GET 3번).
//   R59W-2(W 재현 · 47회차부터): 쓰기 추적표가 던진 쓰기를 '값을 바꾸지 않음' 으로 세어, 서버가 커밋한 뒤 응답만 잃으면 다시 읽는 동안 고치기 창이 옛 값으로 열렸다.
//   R59W-3(W 재현 · 그 전부터): 전산실 쓰기(`run`)가 던지면 실패로 단정하고 다시 읽지 않았다 — 커밋 뒤 502 면 다시 저장한 자기 변경이 '다른 사람이 먼저 바꿨습니다'(409).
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

/** 실제 `postJson` 이 그 상태 · 본문에 던지는 오류(가짜를 손으로 만들지 않는다 — 58회차 시험은 상태 없는 Error 로 거절을 흉내 냈다). */
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear() }; };
const stubStorage = () => { vi.stubGlobal('localStorage', mem()); vi.stubGlobal('sessionStorage', mem()); };   // 시험 환경(node)에는 저장소가 없다 — 토큰 읽기만
async function thrownBy(status, body, { json = true } = {}) {
  stubStorage();
  vi.stubGlobal('fetch', async () => new Response(json ? JSON.stringify(body) : String(body), { status, headers: { 'Content-Type': json ? 'application/json' : 'text/html' } }));
  try { await postJson('/tools/rack/op', { op: 'x' }); } catch (e) { return e; } finally { vi.unstubAllGlobals(); }
  throw new Error('던지지 않았다');
}
afterEach(() => { vi.unstubAllGlobals(); });

describe('writeThrowOutcome — 던진 쓰기의 결과(거절 · 결과 모름) 판정 하나', () => {
  it('실제 postJson 이 던진 오류: 4xx(408 빼고) · 쓰기 전에 멈췄다고 코드로 밝힌 503 = 거절 / 나머지 = 결과 모름', async () => {
    const cases = [
      [400, { ok: false, reason: '판 번호가 올바르지 않습니다.' }, 'rejected'],
      [403, { ok: false, error: 'forbidden', reason: '이 법인의 랙 실장도를 고칠 권한이 없습니다.' }, 'rejected'],
      [404, { ok: false, reason: '법인을 찾지 못했습니다.' }, 'rejected'],
      [413, { ok: false, reason: '본문이 너무 큽니다.' }, 'rejected'],
      [429, { ok: false, reason: '요청이 너무 많습니다.' }, 'rejected'],
      [408, { ok: false, reason: '요청 시한' }, 'unknown'],                    // 앞단 시한 — 서버가 받았는지 모른다
      [503, { ok: false, reason: 'settingsUnreadable', detail: '설정 파일을 읽지 못했습니다.' }, 'rejected'],
      [503, { ok: false, code: 'registryUnreadable', reason: '서버 목록 재료를 다 읽지 못해 …' }, 'rejected'],
      [503, { ok: false, code: 'maskUnavailable', reason: '가림 재료 기록을 읽지 못해 …' }, 'rejected'],
      [503, { ok: false, code: 'ledgerBusy', reason: '원장이 바뀌는 중입니다.' }, 'rejected'],
      [503, { ok: false, code: 'rackDbUnavailable', reason: '랙 실장도 원장을 열 수 없습니다.' }, 'rejected'],
      [503, { ok: false, code: 'maskPartial', reason: '3건은 지웠지만 원장 시리얼은 …', removed: 3 }, 'unknown'],   // 일부는 했다 — 사유가 있어도 거절이 아니다
      [503, { ok: false, reason: '법인 목록을 읽지 못해 …' }, 'unknown'],      // 코드 없는 503 — 보수적으로(다시 읽기만 더 한다)
      [503, {}, 'unknown'],
      [500, { ok: false, reason: '처리하지 못했습니다(서버 오류).' }, 'unknown'],   // 처리 중 오류 — 어디서 멈췄는지 모른다
      [502, {}, 'unknown'],
      [504, {}, 'unknown'],
    ];
    for (const [status, body, want] of cases) {
      const e = await thrownBy(status, body);
      expect(e.status, `${status}`).toBe(status);
      expect([status, body.code || body.reason || '', V.writeThrowOutcome(e)]).toEqual([status, body.code || body.reason || '', want]);
    }
    const html = await thrownBy(503, '<html>점검 중</html>', { json: false });   // 앞단의 503 페이지(본문이 JSON 이 아님)
    expect(V.writeThrowOutcome(html)).toBe('unknown');
  });
  it('상태 없는 던짐(끊김 · 시한 · 세션 만료) · 이상한 값은 결과 모름', async () => {
    stubStorage();
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    const net = await postJson('/tools/rack/op', {}).catch((e) => e);
    expect(net).toBeInstanceOf(TypeError);
    expect(V.writeThrowOutcome(net)).toBe('unknown');
    expect(V.writeThrowOutcome(Object.assign(new Error('x'), { status: 503, body: null }))).toBe('unknown');   // 본문 없는 HttpError(api.js 의 다른 길 — body ?? null)
    for (const e of [new DOMException('시간 초과', 'TimeoutError'), new DOMException('중단', 'AbortError'), new Error('세션이 만료되었습니다.'), null, undefined, {}, { status: '403' }, { status: 0 }]) {
      expect(V.writeThrowOutcome(e)).toBe(e?.status === '403' ? 'rejected' : 'unknown');   // 수 글자 상태는 수로 읽는다
    }
  });
  it('결과 모름 글은 실패로 단정하지 않는다', () => {
    expect(V.writeUnknownText('게이트웨이 오류')).toBe('게이트웨이 오류 — 저장됐는지 확인하지 못했습니다(서버는 저장했을 수 있습니다). 화면을 다시 불러오니 반영됐는지 확인하세요.');
    expect(V.writeUnknownText('x')).not.toMatch(/저장하지 못했습니다/);
  });
});

describe('R59W-1 되돌리기 — 실제 postJson 이 던진 거절은 사유만 · 다시 읽지 않는다 / 결과 모름은 58회차대로', () => {
  const io = (post) => {
    const s = { msg: '', confirm: true, busy: false, reloads: 0, refreshed: 0, failed: [], restored: [] };
    return {
      s,
      io: {
        post, reload: async () => { s.reloads += 1; return { versions: [] }; },
        setBusy: (b) => { s.busy = b; }, setMsg: (m) => { s.msg = m; }, setConfirm: (c) => { s.confirm = c; },
        refreshDetail: () => { s.refreshed += 1; }, clearPick: () => {},
        onRestored: (t, c) => { s.restored.push(c); }, onFailed: (why, c, unknown) => { s.failed.push([why, c, unknown === true]); },
      },
    };
  };
  for (const [status, body, reason] of [
    [403, { ok: false, error: 'forbidden', reason: '이 법인의 랙 실장도를 고칠 권한이 없습니다.' }, '이 법인의 랙 실장도를 고칠 권한이 없습니다.'],
    [404, { ok: false, reason: '법인을 찾지 못했습니다.' }, '법인을 찾지 못했습니다.'],
    [400, { ok: false, reason: '판 번호가 올바르지 않습니다.' }, '판 번호가 올바르지 않습니다.'],
    [503, { ok: false, reason: 'settingsUnreadable', detail: '설정 파일을 읽지 못했습니다 — 관리자에게 알리세요.' }, '설정 파일을 읽지 못했습니다 — 관리자에게 알리세요.'],
  ]) {
    it(`${status} 거절: 'error' · 사유 그대로(결과 모름 글 아님) · 부모는 거절로 · 목록 · 미리 보기 다시 읽기 0 · 확인 단계 그대로`, async () => {
      const e = await thrownBy(status, body);
      const m = io(async () => { throw e; });
      expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, m.io)).toBe('error');
      expect(m.s.msg).toBe(reason);
      expect(m.s.failed).toEqual([[reason, 'kr', false]]);
      expect([m.s.reloads, m.s.refreshed, m.s.confirm, m.s.busy]).toEqual([0, 0, true, false]);
    });
  }
  for (const [label, make] of [['502', () => thrownBy(502, {})], ['500', () => thrownBy(500, { ok: false, reason: '처리하지 못했습니다(서버 오류).' })], ['maskPartial 503', () => thrownBy(503, { ok: false, code: 'maskPartial', reason: '일부만' })], ['끊김', async () => new TypeError('Failed to fetch')]]) {
    it(`${label}: 결과 모름 — 결과 모름 글 · 부모는 결과 모름 · 목록 · 미리 보기 다시 읽기 · 확인 끄기`, async () => {
      const e = await make();
      const why = V.failReasonText(e);
      const m = io(async () => { throw e; });
      expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, m.io)).toBe('error');
      expect(m.s.msg).toBe(V.restoreUnknownText(why));
      expect(m.s.failed).toEqual([[why, 'kr', true]]);
      expect([m.s.reloads, m.s.refreshed, m.s.confirm]).toEqual([1, 1, false]);
    });
  }
});

describe('R59W-2 쓰기 추적표 — 결과를 모르는 던짐은 바꿨을 수 있음으로 센다 · 거절은 세지 않는다', () => {
  const mk = () => {
    let st = V.WRITES_IDLE;
    const t = V.writeTracker((b) => b.__p, (a) => { st = V.writesReducer(st, a); });
    return { t, st: () => st };
  };
  const view = (readAt) => ({ room: { id: 'r1' }, corp: { id: 'seoul' }, readAt });
  for (const [label, err, marks] of [
    ['502', Object.assign(new Error('HTTP 502'), { status: 502, body: {} }), true],
    ['500', Object.assign(new Error('서버 오류'), { status: 500, body: { ok: false, reason: '처리하지 못했습니다(서버 오류).' } }), true],
    ['끊김', new TypeError('Failed to fetch'), true],
    ['403', Object.assign(new Error('권한'), { status: 403, body: { ok: false, reason: '권한' } }), false],
    ['못 읽음 503', Object.assign(new Error('설정'), { status: 503, body: { ok: false, reason: 'settingsUnreadable' } }), false],
  ]) {
    for (const applied of [false, true]) {
      it(`${label}${applied ? ' · applied' : ''}: 끝난 순번을 ${marks ? '남긴다(끝나기 전 읽은 화면 잠김 · 끝난 뒤 읽은 화면 풀림)' : '남기지 않는다'} · 오류는 그대로 던진다`, async () => {
        const w = mk(); const v0 = view(w.t.now());
        const g = gate();
        const p = w.t.track({ room: 'r1' }, (post) => post({ __p: g.p }, { applied })).then(() => 'resolved', (e) => e);
        await tick();
        g.fail(err);
        expect(await p).toBe(err);
        expect(w.st().inflight).toEqual([]);
        expect(w.st().done['room:r1'] !== undefined).toBe(marks);
        expect(V.editOpenBlocked(v0, w.st())).toBe(marks);
        expect(V.editOpenBlocked(view(w.t.now()), w.st())).toBe(false);
      });
    }
  }
});

describe('R59W-3 전산실 쓰기(run) — 결과 모름이면 결과 모름 글 · 추적표가 끝난 뒤 다시 읽는다', () => {
  // 60회차: run 몸통은 rackView.js roomWriteRun — 모형(사본) 대신 그 함수를 부른다(59회차 모형은 저장 잠금을 빼고 베껴 R60W-1 을 못 봤다)
  const mk = () => {
    let st = V.WRITES_IDLE;
    const t = V.writeTracker((b) => b.__p, (a) => { st = V.writesReducer(st, a); });
    return { t, st: () => st };
  };
  const runLike = async (w, reply, { reloadInside = false } = {}) => {
    const out = { msg: '', readAt: null };
    const reload = async () => { out.readAt = w.t.now(); return null; };
    // reloadInside(변이 모형): 몸통 안에서 다시 읽는 판 — 추적표가 끝나기 전에 읽으므로 그 조회의 순번이 작다
    const track = reloadInside
      ? (scope, fn) => w.t.track(scope, async (post) => { const r = await fn(post); if (r === null && out.msg.includes('확인하지 못했습니다')) await reload(); return r; })
      : (scope, fn) => w.t.track(scope, fn);
    await V.roomWriteRun({ __p: reply }, { roomId: 'r1' }, {
      track, modal: () => null, spot: () => ({ room: 'r1', site: '', corp: '' }),
      setBusy() {}, setBusyModal() {}, setModalErr() {}, say: (tone, text) => { if (tone === 'err') out.msg = text; }, setView() {}, setModal() {},
      loadRoom: reloadInside ? async () => null : reload, loadTree: async () => null, lastRoomErr: () => null,
    });
    return out;
  };
  it('커밋 뒤 502: 결과 모름 글 · 끝난 뒤 다시 읽은 화면으로 고치기 창이 풀린다', async () => {
    const w = mk();
    const e = await thrownBy(502, { ok: false, reason: '게이트웨이 오류' });
    const out = await runLike(w, Promise.reject(e));
    expect(out.msg).toBe(V.writeUnknownText('게이트웨이 오류'));
    expect(out.readAt).not.toBe(null);
    expect(V.editOpenBlocked({ room: { id: 'r1' }, corp: { id: 'seoul' }, readAt: out.readAt }, w.st())).toBe(false);
  });
  it('몸통 안에서 다시 읽으면(변이) 그 화면은 잠긴 채 남는다 — 그래서 밖에서 읽는다', async () => {
    const w = mk();
    const out = await runLike(w, Promise.reject(new TypeError('Failed to fetch')), { reloadInside: true });
    expect(V.editOpenBlocked({ room: { id: 'r1' }, corp: { id: 'seoul' }, readAt: out.readAt }, w.st())).toBe(true);
  });
  it('거절(400): 사유만 · 다시 읽지 않는다 · 잠금 없음', async () => {
    const w = mk();
    const out = await runLike(w, Promise.reject(await thrownBy(400, { ok: false, reason: '시작 U 는 1 이상의 정수입니다.' })));
    expect(out).toEqual({ msg: '시작 U 는 1 이상의 정수입니다.', readAt: null });
    expect(V.editOpenBlocked({ room: { id: 'r1' }, corp: { id: 'seoul' }, readAt: 0 }, w.st())).toBe(false);
  });
  it('배선: run 의 catch 는 이 판정 · 이 글로 · 결과 모름이면 추적표가 끝난 뒤 전산실 · 트리를 다시 읽는다(60회차: 몸통은 rackView.js roomWriteRun)', () => {
    const view = stripComments(fs.readFileSync(path.join(here, 'rackView.js'), 'utf8'));
    const at = view.indexOf('export async function roomWriteRun(');
    const body = view.slice(at, view.indexOf('\n}\n', at) + 2);
    expect(body).toMatch(/\} catch \(e\) \{\s*const why = failReasonText\(e, '저장하지 못했습니다\.'\);\s*unknown = writeThrowOutcome\(e\) === 'unknown';\s*const text = unknown \? writeUnknownText\(why\) : why;\s*if \(sameModal\(\)\) io\.setModalErr\(text\);\s*if \(sameRoom\(\)\) io\.say\('err', text\);\s*return null;\s*\}\s*\}\);/);
    const track = body.indexOf('out = await io.track(');
    const reload = body.indexOf('quietly(io.loadRoom);');   // 61회차: 다시 읽기는 저장 잠금 밖(전산실은 기다리지 않는다 · 목록은 기다린다)
    expect(track).toBeGreaterThan(0);
    expect(reload).toBeGreaterThan(body.lastIndexOf('return null;'));
    expect(body.split('writeThrowOutcome(').length - 1).toBe(1);
    expect(src).toContain('const run = useCallback((body, opts = {}) => roomWriteRun(body, opts, {');
  });
  it('배선: 되돌리기 · 추적표도 같은 판정 하나를 쓴다(다른 자리에서 상태를 따로 가르지 않는다)', () => {
    const view = stripComments(fs.readFileSync(path.join(here, 'rackView.js'), 'utf8'));
    const restore = view.slice(view.indexOf('export async function versionRestoreRun('), view.indexOf('export function restoreUnknownText('));
    expect(restore).toMatch(/if \(writeThrowOutcome\(e\) === 'rejected'\) \{ setMsg\(why\); onFailed\?\.\(why, corpId\); return 'error'; \}/);
    const tracker = view.slice(view.indexOf('export function writeTracker('), view.indexOf('export function editOpenBlocked('));
    expect(tracker).toMatch(/catch \(e\) \{ if \(writeThrowOutcome\(e\) === 'unknown'\) \{ changed = true; doubt = true; \} throw e; \}/);   // 61회차: 결과 모름은 rev 도 모른다(doubt)
    expect(view.split('writeThrowOutcome(').length - 1).toBe(4);   // 정의 · 되돌리기 · 추적표 · 전산실 쓰기(60회차 roomWriteRun)
    expect(src).not.toMatch(/\.status\s*(?:===|>=|<)/);           // 화면이 상태를 따로 가르지 않는다
  });
});

describe('R59M-1(메인 재현 · 그 전부터) 실패 사유 — 상태가 있는 오류는 메시지(못 읽음 503 의 한국어 조치) · 영문 코드를 사유로 보이지 않는다', () => {
  it('실제 postJson 이 던진 못 읽음 503 · 보통 거절 · 빈 502 · 상태 없는 오류', async () => {
    const unreadable = await thrownBy(503, { ok: false, reason: 'settingsUnreadable', detail: '설정 파일을 읽지 못했습니다 — 관리자에게 알리세요.' });
    expect(unreadable.serverReason).toBe('settingsUnreadable');   // 본문 reason 은 영문 코드(엣지 계약)
    expect(V.failReasonText(unreadable, '기본')).toBe('설정 파일을 읽지 못했습니다 — 관리자에게 알리세요.');
    expect(V.staleReasonText(unreadable)).toBe('설정 파일을 읽지 못했습니다 — 관리자에게 알리세요.');
    const forbidden = await thrownBy(403, { ok: false, error: 'forbidden', reason: '이 법인의 랙 실장도를 고칠 권한이 없습니다.' });
    expect(V.failReasonText(forbidden, '기본')).toBe('이 법인의 랙 실장도를 고칠 권한이 없습니다.');
    const empty = await thrownBy(502, {});
    expect(V.failReasonText(empty, '기본')).toBe(empty.message);
    expect(V.failReasonText(new TypeError('Failed to fetch'), '기본')).toBe('Failed to fetch');
    expect(V.failReasonText(Object.assign(new Error('x'), { serverReason: '서버 사유' }), '기본')).toBe('서버 사유');   // 상태 없는 오류는 예전 순서
    expect(V.failReasonText({}, '기본')).toBe('기본');
    expect(V.failReasonText(null)).toBe('');
  });
  it('판 상세 읽기 실패도 같은 사유', async () => {
    const unreadable = await thrownBy(503, { ok: false, reason: 'registryUnreadable', detail: '서버 등록부를 읽지 못했습니다.' });
    let shown = null;
    const rq = V.roomRequests(() => null);
    await V.versionDetailRefresh(rq, 3, { load: async () => { throw unreadable; }, setDetail: () => {}, setDetailErr: (t) => { shown = t; }, setConfirm: () => {} });
    await tick();
    expect(shown).toBe('서버 등록부를 읽지 못했습니다.');
  });
  it('배선: 랙 화면은 사유를 이 함수로만 고른다(serverReason 을 먼저 고르는 곳이 없다)', () => {
    const view = stripComments(fs.readFileSync(path.join(here, 'rackView.js'), 'utf8'));
    expect(src).not.toMatch(/serverReason/);
    expect(view.split('serverReason').length - 1).toBe(1);   // failReasonText 안 한 곳(상태 없는 오류의 예전 순서)
    expect(view.split('failReasonText(').length - 1).toBe(5);   // 정의 · 판 상세 · 되돌리기 · 낡은 화면 띠 · 전산실 쓰기(60회차 roomWriteRun)
    expect(src.split('failReasonText(').length - 1).toBe(0);
  });
});
