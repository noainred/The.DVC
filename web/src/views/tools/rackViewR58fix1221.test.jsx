// 랙 실장도 — 2026-12-21 58회차(57회차 수정분 반증) 수정의 화면 몫. 서버 몫은 rackR58fix1221.
//   R58W-1(W 재현 · 57회차 R57W-1 고침이 만듦): 되돌리기 요청이 던지면(502 · 504 · 끊김 — 서버는 이미 되돌렸을 수 있다) 되돌린 창이 판 목록을 다시 읽지 않았다
//     (57회차부터 자기 신호로는 다시 읽지 않는데 몸통의 던짐 갈래는 읽지 않았다 — Chromium A/B: 49회차 판 목록 GET 1번 · 57회차 판 0번) → 몸통의 던짐 갈래도 목록을 읽는다.
//     같은 갈래는 '결과 모름' 을 부모에 알리고(`onFailed` 셋째 값) 부모는 본문(전산실 · 트리)도 다시 읽는다(W 관찰 — 그 전부터: 되돌린 원장이 옛 화면 뒤에 숨었다).
//     서버가 거절한 갈래(`{ ok: false }` — 충돌이 아닌 것)는 되돌린 것이 없으니 읽지 않는다.
//   R58W-2(W 변이 — 시험 틈): 부모 onRestored 의 본문 다시 읽기 줄이 시험에 없었다 → 배선 문자열(부모 몸통 안 · 주석 제거 뒤).
//   그 갈래의 알림 줄 글(창이 사라졌을 때)도 결과 모름이면 '하지 못했습니다' 로 단정하지 않는다(`restoreFailNoticeText` — W 관찰 · 그 전부터).
//   R58W-3(W 변이 — 시험 틈): 창의 신호 첫 값(`seenSignal` 초기값 — 연 때의 번호)이 시험에 없었다(0 으로 바꾸면 창을 열자마자 지난 신호로 한 번 더 읽는다) → 배선 + 행동 모형.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';
import { stripComments } from '../../../../server/test/_stripComments.js';

const src = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'RackTool.jsx'), 'utf8'));
const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const cell = (v0) => { const c = { v: v0, set: (f) => { c.v = typeof f === 'function' ? f(c.v) : f; } }; return c; };

/** 판 기록 창 하나의 모형(57회차 시험과 같은 순서) — 보내기 결과만 바꿔 끼운다. 부모 알림은 신호를 올리고 창의 effect 는 마이크로태스크 뒤. */
function windowModel({ corp = 'kr', self, signal, post }) {
  const rq = V.roomRequests(() => null);
  const list = cell({ latestId: 3 }); const err = cell(null); const msg = cell(''); const confirm = cell(true); const refreshed = cell(0);
  const reads = []; const parent = [];
  const load = () => V.versionsListLoad(rq, () => { const g = gate(); reads.push(g); return g.p; }, { setList: list.set, setErr: err.set });
  let seen = signal.v.n;
  const effect = () => { const due = V.versionsReloadDue(signal.v, seen, corp, self); seen = signal.v.n; if (due) load(); };
  const io = {
    post, reload: load, setBusy: () => {}, setMsg: msg.set, setConfirm: confirm.set, refreshDetail: () => refreshed.set((n) => n + 1), clearPick: () => {},
    onRestored: (t, c) => { parent.push(['ok', c]); signal.set((v) => ({ corp: c, n: v.n + 1, from: self })); Promise.resolve().then(effect); },
    onFailed: (why, c, unknown) => { parent.push(['fail', c, unknown === true]); signal.set((v) => ({ corp: c, n: v.n + 1, from: self })); Promise.resolve().then(effect); },
  };
  return { list, err, msg, confirm, refreshed, reads, parent, io };
}
const thrown = (m) => async () => { const e = new Error(m); e.serverReason = m; throw e; };

describe('R58W-1 되돌리기 요청이 던짐 — 되돌린 창도 목록을 다시 읽는다 · 부모는 결과 모름을 안다', () => {
  it('502(던짐): 목록 읽기 한 번 → 받은 새 목록을 그린다 · 사유 글은 그대로 · 부모는 결과 모름', async () => {
    const signal = cell({ corp: null, n: 0 }); const me = {};
    const w = windowModel({ self: me, signal, post: thrown('요청이 실패했습니다(502)') });
    const done = V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, w.io);
    await tick(); await tick();
    expect(w.reads.length).toBe(1);   // 57회차 판: 0(자기 신호는 건너뛰고 몸통도 읽지 않았다)
    w.reads[0].open({ latestId: 4 });   // 서버는 이미 되돌렸다(새 판 #4)
    expect(await done).toBe('error');
    expect(w.list.v).toEqual({ latestId: 4 });
    expect(w.err.v).toBe(null);
    expect(w.msg.v).toBe(V.restoreUnknownText('요청이 실패했습니다(502)'));
    expect(w.msg.v).toMatch(/^요청이 실패했습니다\(502\) — 되돌렸는지 확인하지 못했습니다/);
    expect(w.parent).toEqual([['fail', 'kr', true]]);
    expect(w.confirm.v).toBe(false);   // 확인 단계를 닫는다(열어 두면 옛 미리 보기로 다시 눌러 자기 되돌리기를 '그 사이 바뀌어' 409 로 알렸다 — Chromium 메인 판독)
    expect(w.refreshed.v).toBe(1);     // 되돌리려던 판의 미리 보기를 지금 원장 기준으로 다시 읽는다
  });
  it('던짐 뒤 목록 읽기도 실패 — 띠는 읽기 쪽이 · 몸통은 던지지 않고 error 로 끝난다', async () => {
    const signal = cell({ corp: null, n: 0 });
    const w = windowModel({ self: {}, signal, post: thrown('연결이 끊겼습니다') });
    const done = V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, w.io);
    await tick(); await tick();
    w.reads[0].fail(new Error('목록을 읽지 못했습니다'));
    expect(await done).toBe('error');
    expect(w.err.v?.message).toBe('목록을 읽지 못했습니다');
    expect(w.list.v).toEqual({ latestId: 3 });
    expect(w.msg.v).toBe(V.restoreUnknownText('연결이 끊겼습니다'));
    expect([w.confirm.v, w.refreshed.v]).toEqual([false, 1]);
  });
  // 59회차 정정: 이 경우는 409 본문(충돌이 아닌 코드 — `corpCap` 등)으로 오는 거절이다. postJson 은 409 밖 실패 상태(403 · 404 · 400 · 503)를 던진다 — 그 갈래는 rackViewR59fix1221.
  it('서버가 409 본문으로 거절(충돌이 아닌 { ok: false } — corpCap): 되돌린 것이 없으니 다시 읽지 않는다 · 부모는 결과를 안다', async () => {
    const signal = cell({ corp: null, n: 0 });
    const w = windowModel({ self: {}, signal, post: async () => ({ ok: false, code: 'corpCap', reason: '권한이 없습니다.' }) });
    expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, w.io)).toBe('failed');
    await tick(); await tick();
    expect(w.reads.length).toBe(0);
    expect(w.parent).toEqual([['fail', 'kr', false]]);
    expect([w.msg.v, w.confirm.v, w.refreshed.v]).toEqual(['권한이 없습니다.', true, 0]);   // 서버 거절은 예전 그대로(사유만 · 확인 단계 유지)
  });
  it('성공 · 충돌은 예전대로 몸통이 한 번 읽는다(자기 신호로는 읽지 않는다 — 57회차)', async () => {
    for (const [post, want] of [[async () => ({ ok: true, restoredFrom: 2, latestId: 4 }), 'ok'],
      [async () => ({ ok: false, code: 'versionConflict', reason: '그 사이 바뀌었습니다' }), 'conflict']]) {
      const signal = cell({ corp: null, n: 0 });
      const w = windowModel({ self: {}, signal, post });
      const done = V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 3 }, w.io);
      await tick(); await tick();
      expect(w.reads.length).toBe(1);
      w.reads[0].open({ latestId: 4 });
      expect(await done).toBe(want);
      await tick();
      expect(w.reads.length).toBe(1);
    }
  });
  it('배선: 창은 결과 모름을 넘기고 · 부모는 결과 모름이면 본문(트리 · 전산실)을 다시 읽는다', () => {
    const vm = src.slice(src.indexOf('function VersionsModal('), src.indexOf('const versions = list?.versions'));
    expect(vm).toContain('onFailed: (why, c, unknown) => onFailed?.(why, c, alive.current, self.current, unknown),');
    // 63회차 R63W-1: 부모 몸통은 rackView.js restoreFailedParentRun — 결과 모름이면 'room' 다시 읽기(전산실을 먼저 · 행동은 rackViewR63fix1221)
    expect(src).toContain('onFailed={(text, forCorp, alive, from, unknown) => restoreFailedParentRun({ text, forCorp, alive, from, unknown }, restoreIo(modal))}');
    const view = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'rackView.js'), 'utf8');
    const body = stripComments(view.slice(view.indexOf('export async function restoreFailedParentRun('), view.indexOf('\n}\n', view.indexOf('export async function restoreFailedParentRun('))));
    expect(body).toContain("if (unknown) await reloadAfter('room', io);");
    const run = stripComments(view.slice(view.indexOf('export async function versionRestoreRun('), view.indexOf('export function restoreConflictText(')));
    expect(run).toMatch(/setMsg\(restoreUnknownText\(why\)\); onFailed\?\.\(why, corpId, true\);\s*try \{ await reload\(\); \} catch \{\s*\}\s*setConfirm\(false\);\s*refreshDetail\(\);\s*return 'error';/);
  });
});

describe('58회차(W 관찰 · 그 전부터) 결과를 모르는 실패의 알림 줄 글은 실패로 단정하지 않는다', () => {
  it('restoreFailNoticeText: 결과 모름은 그렇게 밝히고 · 서버 거절은 예전 글', () => {
    expect(V.restoreFailNoticeText('게이트웨이 오류', true)).toBe('판 되돌리기 결과를 확인하지 못했습니다(서버는 되돌렸을 수 있습니다) — 게이트웨이 오류 · 판 기록에서 확인하세요.');
    expect(V.restoreFailNoticeText('권한이 없습니다.', false)).toBe('판 되돌리기를 하지 못했습니다 — 권한이 없습니다.');
    expect(V.restoreFailNoticeText('x', undefined)).toBe('판 되돌리기를 하지 못했습니다 — x');
    expect(V.restoreFailNoticeText('x', true)).not.toMatch(/되돌리기를 하지 못했습니다/);
  });
  it('배선: 부모의 알림 줄은 이 함수로(결과 모름을 넘긴다)', () => {
    expect(src).toContain('onFailed={(text, forCorp, alive, from, unknown) => restoreFailedParentRun({ text, forCorp, alive, from, unknown }, restoreIo(modal))}');   // 63회차 R63W-1: 몸통은 rackView.js
    const view = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'rackView.js'), 'utf8'));
    expect(view).toContain("if (restoreFailNotice(alive, forCorp, io.corpNow())) io.say('err', restoreFailNoticeText(text, unknown));");
    expect(src).not.toContain('판 되돌리기를 하지 못했습니다');
  });
});

describe('R58W-2 되돌리기 성공 — 부모가 본문을 다시 읽는다', () => {
  it('배선: onRestored 몸통 안(다음 속성 onFailed 앞)에 본문 다시 읽기', () => {
    // 63회차 R63W-1: 부모 몸통은 rackView.js restoredParentRun(행동 — 목록 GET 을 붙잡아도 전산실을 곧바로 — rackViewR63fix1221)
    expect(src).toContain('onRestored={(text, forCorp, from, changed) => restoredParentRun({ text, forCorp, from, changed }, restoreIo(modal))}');
    const view = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'rackView.js'), 'utf8'));
    const body = view.slice(view.indexOf('export async function restoredParentRun('), view.indexOf('export async function restoreFailedParentRun('));
    expect(body).toContain("const reload = reloadAfter('room', io);"); expect(body).toContain('await reload;');   // 65회차: 다시 읽기를 띄운 뒤 숨김(regone) · 그다음 기다림
    expect(body).toContain("io.say('ok', text);");
  });
});

describe('R58W-3 창의 신호 첫 값 — 연 때의 번호', () => {
  it('배선: seenSignal 은 연 때의 신호 번호로 시작한다', () => {
    const vm = src.slice(src.indexOf('function VersionsModal('), src.indexOf('const versions = list?.versions'));
    expect(vm).toContain('const seenSignal = useRef(reloadSignal?.n || 0);');
  });
  it('행동: 지난 되돌리기 신호(n=5)가 남은 채 창을 열면 그 신호로 다시 읽지 않는다 · 0 에서 시작하면 한 번 더 읽는다', () => {
    const sig = { corp: 'kr', n: 5, from: {} };
    expect(V.versionsReloadDue(sig, sig.n || 0, 'kr', {})).toBe(false);   // 연 때의 번호(지금 배선)
    expect(V.versionsReloadDue(sig, 0, 'kr', {})).toBe(true);             // 0 으로 시작하면 처음 effect 가 지난 신호로 목록을 한 번 더 읽는다(열 때 읽기와 겹침)
    expect(V.versionsReloadDue(null, 0, 'kr', {})).toBe(false);
  });
});
