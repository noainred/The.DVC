// 랙 실장도 — 2026-12-21 57회차(56회차 수정분 반증) 수정의 화면 몫. 서버 몫은 rackR57fix1221.
//   R57W-1(W 재현 · 49회차부터): 판 되돌리기 충돌 뒤 같은 창이 판 목록을 두 번 읽고(되돌리기 몸통 + 자기 실패 신호) 둘째만 실패하면 '다시 불러왔습니다' 문구와
//     '다시 불러오지 못했습니다' 띠가 함께 · 목록은 옛것 → 되돌린 창은 자기 신호로 다시 읽지 않고(`versionsReloadDue` 의 from) · 읽기는 그린 목록만 돌려준다(`versionsListLoad`).
//   R57W-2(W 변이 — 시험 틈 · R56W-1 덜 고침): 띠(`StaleBanner`)의 '다시 시도' 단추 배선이 시험에 없었다(onClick 을 빈 함수로 바꿔도 통과) → 요소 트리로 본다.
//   R57W-3(W 변이 — 시험 틈 · 그 전부터): 읽기 시작 배선 셋(처음 목록 · '새로 고침' 의 전산실 · 판 기록 창 열 때 목록)이 시험에 없었다 → 배선 문자열
//     (웹 시험 환경이 node — jsdom 이 없어 컴포넌트를 띄워 요청을 세지 못한다 · 새 의존성을 들이지 않았다 — rack.md 57 '타협한 것').
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';
import { StaleBanner } from './RackTool.jsx';
import { stripComments } from '../../../../server/test/_stripComments.js';

const src = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'RackTool.jsx'), 'utf8'));
const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const cell = (v0) => { const c = { v: v0, set: (f) => { c.v = typeof f === 'function' ? f(c.v) : f; } }; return c; };
const count = (s, needle) => s.split(needle).length - 1;

/**
 * 판 기록 창 하나의 모형 — 창과 같은 순서(되돌리기 몸통 `versionRestoreRun` · 목록 읽기 `versionsListLoad` · 부모 신호 → 창의 effect `versionsReloadDue`).
 * 부모의 실패 알림은 신호를 올리고, 창의 effect 는 React 처럼 지금 동기 코드가 끝난 뒤(마이크로태스크) 돈다.
 */
function windowModel({ corp = 'kr', self, signal, guard = true }) {
  const rq = V.roomRequests(() => null);
  const list = cell({ latestId: 3 }); const err = cell(null); const msg = cell('');
  const reads = [];
  const load = () => V.versionsListLoad(rq, () => { const g = gate(); reads.push(g); return g.p; }, { setList: list.set, setErr: err.set });
  let seen = signal.v.n;
  const effect = () => { const due = V.versionsReloadDue(signal.v, seen, corp, guard ? self : null); seen = signal.v.n; if (due) load(); };
  const io = {
    post: async () => ({ ok: false, code: 'versionConflict', reason: '그 사이 바뀌었습니다 — 판 목록을 다시 불러온 뒤 고르세요.' }),
    reload: load, setBusy: () => {}, setMsg: msg.set, setConfirm: () => {}, refreshDetail: () => {}, clearPick: () => {}, onRestored: () => {},
    onFailed: (why, c) => { signal.set((v) => ({ corp: c, n: v.n + 1, from: self })); Promise.resolve().then(effect); },
  };
  return { list, err, msg, reads, load, effect, io, corp };
}

describe('R57W-1 판 되돌리기 충돌 — 문구와 목록이 서로 맞는다', () => {
  it('versionsReloadDue: 이 창이 되돌린 신호(from === 이 창)에는 다시 읽지 않는다 · 다른 창 · 표지 없는 신호는 예전대로', () => {
    const me = {}; const other = {};
    expect(V.versionsReloadDue({ corp: 'a', n: 1, from: me }, 0, 'a', me)).toBe(false);
    expect(V.versionsReloadDue({ corp: 'a', n: 1, from: other }, 0, 'a', me)).toBe(true);
    expect(V.versionsReloadDue({ corp: 'a', n: 1 }, 0, 'a', me)).toBe(true);
    expect(V.versionsReloadDue({ corp: 'a', n: 1, from: me }, 0, 'a')).toBe(true);   // 표지를 넘기지 않는 부르기(예전 판)
    expect(V.versionsReloadDue({ corp: 'a', n: 1, from: null }, 0, 'a', null)).toBe(true);
  });
  it('되돌린 창: 충돌 뒤 목록 읽기는 한 번 — 받으면 그 목록을 그리고 "다시 불러왔습니다"', async () => {
    const signal = cell({ corp: null, n: 0 }); const me = {};
    const w = windowModel({ self: me, signal });
    const done = V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, w.io);
    await tick(); await tick();
    expect(w.reads.length).toBe(1);   // 49회차 판: 2(몸통 + 자기 신호)
    w.reads[0].open({ latestId: 4 });
    expect(await done).toBe('conflict');
    expect(w.list.v).toEqual({ latestId: 4 });
    expect(w.err.v).toBe(null);
    expect(w.msg.v).toBe(V.restoreConflictText(undefined));
  });
  it('겹친 읽기의 뒤 읽기만 실패(표지 배선이 빠진 꼴 · 다시 시도와 겹친 꼴) — 그리지 않은 목록으로 "다시 불러왔습니다" 라고 하지 않는다', async () => {
    const signal = cell({ corp: null, n: 0 }); const me = {};
    const w = windowModel({ self: me, signal, guard: false });
    const done = V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, w.io);
    await tick(); await tick();
    expect(w.reads.length).toBe(2);
    w.reads[0].open({ latestId: 4 });   // 몸통의 읽기 — 뒤 읽기에 밀려 그리지 않는다
    w.reads[1].fail(new Error('설정을 읽지 못했습니다'));
    expect(await done).toBe('conflict');
    expect(w.list.v).toEqual({ latestId: 3 });                      // 그린 목록은 옛것
    expect(w.err.v?.message).toBe('설정을 읽지 못했습니다');          // 띠: 다시 불러오지 못했습니다
    expect(w.msg.v).not.toBe(V.restoreConflictText(undefined));     // 49회차 판: '다시 불러왔습니다' 문구가 띠와 함께
    expect(w.msg.v).toMatch(/다시 불러온 뒤 고르세요/);
  });
  it('겹친 읽기의 뒤 읽기가 성공 — 목록은 새것 · 문구는 서버 사유(거짓 주장 없음)', async () => {
    const signal = cell({ corp: null, n: 0 }); const me = {};
    const w = windowModel({ self: me, signal, guard: false });
    const done = V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, w.io);
    await tick(); await tick();
    w.reads[1].open({ latestId: 4 }); await tick();
    w.reads[0].open({ latestId: 4 });
    expect(await done).toBe('conflict');
    expect(w.list.v).toEqual({ latestId: 4 }); expect(w.err.v).toBe(null);
    expect(w.msg.v).toMatch(/다시 불러온 뒤 고르세요/);
  });
  it('다른 창(되돌리는 동안 닫았다 다시 연 창)은 신호로 다시 읽는다(49회차 R49W-3 ② 그대로)', async () => {
    const signal = cell({ corp: null, n: 0 });
    const gone = {}; const w2 = windowModel({ self: {}, signal });
    signal.set((v) => ({ corp: 'kr', n: v.n + 1, from: gone }));
    w2.effect();
    expect(w2.reads.length).toBe(1);
  });
  it('배선: 창의 표지 · 신호에 표지 · 부모가 신호에 싣는다', () => {
    const vm = src.slice(src.indexOf('function VersionsModal('), src.indexOf('const versions = list?.versions'));
    expect(vm).toContain('const self = useRef(null);');
    expect(vm).toContain('if (!self.current) self.current = {};');
    expect(vm).toContain('const due = versionsReloadDue(reloadSignal, seenSignal.current, corpId, self.current);');
    expect(vm).toContain('onRestored: (text, c, changed) => onRestored(text, c, self.current, changed), onFailed: (why, c, unknown) => onFailed?.(why, c, alive.current, self.current, unknown),');
    // 63회차 R63W-1: 신호는 배선(restoreIo) 하나에서 · 성공 · 실패 몸통(rackView.js)이 둘 다 표지(from)를 싣는다
    expect(count(src, 'signal: (corp, from) => setVerSignal((v) => ({ corp, n: v.n + 1, from })),')).toBe(1);
    expect(count(src, 'setVerSignal(')).toBe(1);
    expect(src).toContain('onRestored={(text, forCorp, from, changed) => restoredParentRun({ text, forCorp, from, changed }, restoreIo(modal))}');
    expect(src).toContain('onFailed={(text, forCorp, alive, from, unknown) => restoreFailedParentRun({ text, forCorp, alive, from, unknown }, restoreIo(modal))}');
    const view = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'rackView.js'), 'utf8');
    expect(count(view, '  io.signal(forCorp, from);\n')).toBe(2);
  });
});

describe('R57W-2 띠의 다시 시도 단추', () => {
  it('단추의 onClick 은 받은 함수 그대로 · 누르면 그 함수가 돈다 · 알림 역할', () => {
    let n = 0; const retry = () => { n += 1; };
    for (const locked of [true, false]) {
      const el = StaleBanner({ what: '전산실을', error: new Error('시간 초과'), onRetry: retry, locked });
      expect(el.props.role).toBe('alert');
      const kids = [].concat(el.props.children);
      const btn = kids.find((k) => k?.type === 'button');
      expect(btn.props.type).toBe('button');
      expect(btn.props.children).toBe('다시 시도');
      expect(btn.props.onClick).toBe(retry);
      btn.props.onClick();
    }
    expect(n).toBe(2);
  });
});

describe('R57W-3 읽기 시작 배선', () => {
  it('처음 목록 읽기 · 새로 고침(목록 + 전산실) · 판 기록 창 열 때 목록', () => {
    expect(count(src, 'useEffect(() => { loadTree(); }, [loadTree]);')).toBe(1);
    expect(src).toMatch(/aria-busy=\{loadingRoom && !!view\} onClick=\{\(\) => \{ loadTree\(\); loadRoom\(roomId\); \}\}>\{loadingRoom && view \? '불러오는 중…' : '새로 고침'\}<\/button>/);
    const vm = src.slice(src.indexOf('function VersionsModal('), src.indexOf('const versions = list?.versions'));
    expect(count(vm, 'useEffect(() => { load(); }, [load]);')).toBe(1);
  });
});
