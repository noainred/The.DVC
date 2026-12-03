// v3.77.0 — 스냅샷 보류 결정 1 · 3(사용자 '결정 1 2 3 권장안대로 구현해줘'): 화면이 본 판을 함께 보내고 · 판이 바뀌었으면 다시 받으며 · 쓰기 범위 밖 VM 줄은 보류 단추를 잠근다.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';

vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), fetchJson: () => new Promise(() => {}), canCsv: () => true, toolAllowed: () => true, hasRole: () => true }));
const T = await import('./snapText.js');
const { releaseHoldKeys } = await import('./HoldList.jsx');
const { saveHold } = await import('./SnapshotTool.jsx');
const src = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');

describe('결정 1 — 판을 함께 보낸다', () => {
  it('여러 건 풀기는 키마다 at(수 또는 null)을 싣는다', async () => {
    const sent = [];
    await releaseHoldKeys([{ vcenterId: 'va', vmId: 'va:1', at: 1_790_000_000_000, reason: '버림' }, { vcenterId: 'va', vmId: 'va:2', at: null }],
      async (url, method, body) => { sent.push(body); return { status: 200, data: { ok: true, released: 2 } }; });   // r3770j: api.sendJsonStatus 모양
    expect(sent[0]).toEqual({ keys: [{ vcenterId: 'va', vmId: 'va:1', at: 1_790_000_000_000 }, { vcenterId: 'va', vmId: 'va:2', at: null }] });
  });
  it('409 hold-changed 본문은 사유와 code 를 지닌 오류로 던진다(화면이 목록을 다시 받는 근거)', async () => {
    const body = { ok: false, code: 'hold-changed', changed: 1, reason: '목록을 받은 뒤 다른 관리자가 이 보류를 바꿨습니다 — 아무것도 바꾸지 않았습니다.' };
    const e = await releaseHoldKeys([{ vcenterId: 'va', vmId: 'va:1', at: 1 }], async () => ({ status: 409, data: body })).catch((x) => x);
    expect(e).toBeInstanceOf(Error); expect(e.message).toMatch(/다른 관리자가/); expect(e.body?.code).toBe('hold-changed'); expect(e.holdOutcome).toBe('changed');
  });
  it('한 건 저장(saveHold)은 창을 열 때 본 판(expect)을 싣는다 · 없으면 싣지 않는다', async () => {
    const sent = [];
    const put = async (url, method, body) => { sent.push(body); return { status: 200, data: { ok: true } }; };
    await saveHold({ vcenterId: 'va', vmId: 'va:1', days: 30, reason: 'r', expect: { held: true, at: 5 } }, put);
    await saveHold({ vcenterId: 'va', vmId: 'va:1', days: 30, reason: 'r' }, put);
    expect(sent[0].expect).toEqual({ held: true, at: 5 }); expect('expect' in sent[1]).toBe(false);
  });
  it('화면 — VM 줄 · 연장 창이 expect 를 만들고 · 여러 건 풀기의 409 는 목록 위 안내 + 다시 받기', () => {
    const tool = src('./SnapshotTool.jsx'); const list = src('./HoldList.jsx');
    expect(tool).toMatch(/expect: \{ held: !!x\.hold, at: x\.hold \? numOrNull\(x\.hold\.at\) : null \}/);
    expect(list).toMatch(/expect: \{ held: true, at: numOrNull\(h\.at\) \}/);
    // 409 안내는 스냅샷 화면의 결과 표(키 ‘*’ — 구조 재설계)로: 목록 위에 남고 탭을 옮겨도 남는다(동작은 holdNotes3770.test.jsx 가 실제로 눌러 본다)
    //   r3770j: 판정은 snapText.holdFailNote 하나(상태 기반) — 판이 옛것일 수 있으면(409 · 404 · 결과 모름) 고른 것을 비운다
    expect(list).toMatch(/const n = holdFailNote\(e, \{ release: true \}\);\n\s+onNote\('\*', \{ text: n\.text, \.\.\.who, \.\.\.\(n\.unsure \? \{ unsure: true \} : \{\}\), release: true \}\);\n\s+if \(n\.stale\) setSel\(\{\}\);/);
    expect(list).toMatch(/\{holdNoteLines\(notes\)\.filter\(/);
  });
});

describe('결정 3 — VM 줄 보류 단추는 쓰기 범위로', () => {
  it('holdAction — 관리자 아님 · 템플릿 · 예외는 없음 · 쓰기 밖은 잠금 · 보류 중이면 바꾸기 · 아니면 걸기', () => {
    expect(T.holdAction({ writable: true }, false)).toBe(null);
    expect(T.holdAction({ writable: true, skip: 'template' }, true)).toBe(null);
    expect(T.holdAction({ writable: true, skip: 'exception' }, true)).toBe(null);
    expect(T.holdAction({ writable: false, hold: { at: 1 } }, true)).toBe('locked');
    expect(T.holdAction({ writable: true, hold: { at: 1 } }, true)).toBe('change');
    expect(T.holdAction({ writable: true }, true)).toBe('new');
    expect(T.holdAction({}, true)).toBe('new');   // writable 을 모르면(옛 응답) 예전처럼 — 서버가 403 으로 막는다
  });
  it('화면이 holdAction 으로 단추와 잠금 문구를 고른다', () => {
    const tool = src('./SnapshotTool.jsx');
    expect(tool).toMatch(/holdAction\(x, isAdmin\) === 'locked' && <span className="snp-note">보류 — 쓰기 범위 밖이라 바꿀 수 없습니다<\/span>/);
    expect(tool).not.toMatch(/\{isAdmin && x\.skip !== 'template' && x\.skip !== 'exception' && \(/);
  });
});
