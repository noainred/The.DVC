// 반증 r3770(v3.77.0 스냅샷 보류 결정 1 — 7f3f5d60): 보류 창(HoldForm — VM 줄 · 보류 탭 연장)이 409 'hold-changed' 를 받으면 창을 닫고 다시 받는다.
//   예전에는 창이 오류만 보이고 열린 채 연 때 본 판(expect)을 그대로 들고 있어, 사유가 시키는 대로 ‘다시 받기’ 를 눌러도 저장할 때마다 409 였다
//   (창을 닫고 다시 열어야만 풀렸다). 여러 건 풀기의 409(확인 줄을 닫고 목록 위에 사유 · 다시 받기)와 같은 길로 맞춘다.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';

const put = vi.fn();
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), fetchJson: () => new Promise(() => {}), putJson: (...a) => put(...a), canCsv: () => true, toolAllowed: () => true, hasRole: () => true }));
const { HoldForm } = await import('./SnapshotTool.jsx');
const src = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');

/** 요소 나무에서 button 요소를 차례로 모은다(HoldForm 은 훅이 없어 함수로 불러 나무를 얻는다). */
function buttons(el, out = []) {
  if (Array.isArray(el)) { el.forEach((c) => buttons(c, out)); return out; }
  if (!el || typeof el !== 'object') return out;
  if (el.type === 'button') out.push(el);
  buttons(el.props?.children, out);
  return out;
}
const tick = () => new Promise((r) => setTimeout(r, 0));
// r3770b: 창 갱신은 갱신기 함수일 수 있다 — 지금 열린 창(open — 기본은 같은 창)에 적용한 결과를 모은다
async function saveWith(body, { stale = true, open = null } = {}) {
  put.mockReset(); put.mockResolvedValue(body);
  const calls = []; const stales = []; const dones = [];
  const form = { key: 'k', vcenterId: 'va', vmId: 'va:1', days: 30, reason: '연장', expect: { held: true, at: 5 } };
  const el = HoldForm({ form, setForm: (f) => calls.push(typeof f === 'function' ? f(open || form) : f), held: true, onDone: (m) => dones.push(m), ...(stale ? { onStale: (m) => stales.push(m) } : {}) });
  buttons(el)[0].props.onClick();
  await tick(); await tick();
  return { calls, stales, dones, sent: put.mock.calls[0]?.[1] };
}

describe('보류 창 — 409 hold-changed 면 창을 닫고 다시 받는다', () => {
  it('409 hold-changed → onStale(사유) · 창에 오류로 남기지 않는다(옛 판을 든 채 열려 있지 않게)', async () => {
    const r = await saveWith({ ok: false, code: 'hold-changed', changed: 1, reason: '목록을 받은 뒤 이 보류가 풀렸거나 기한이 지났습니다 — 아무것도 바꾸지 않았습니다.' });
    expect(r.sent.expect).toEqual({ held: true, at: 5 });
    expect(r.stales).toEqual(['목록을 받은 뒤 이 보류가 풀렸거나 기한이 지났습니다 — 아무것도 바꾸지 않았습니다.']);
    expect(r.calls.filter((f) => f?.error)).toEqual([]);
    expect(r.dones).toEqual([]);
  });
  it('다른 거절(400 · 503 등)은 예전처럼 창에 사유를 보인다', async () => {
    const r = await saveWith({ ok: false, reason: '보류 사유를 적어 주세요.' });
    expect(r.stales).toEqual([]);
    expect(r.calls.at(-1)).toMatchObject({ busy: false, error: '보류 사유를 적어 주세요.' });
  });
  it('onStale 을 넘기지 않은 곳은 예전처럼 창에 사유를 보인다', async () => {
    const r = await saveWith({ ok: false, code: 'hold-changed', reason: '바뀜' }, { stale: false });
    expect(r.calls.at(-1)).toMatchObject({ busy: false, error: '바뀜' });
  });
  it('두 소비처(VM 줄 · 보류 탭 연장 창)가 onStale 로 창을 닫고 다시 받는다', () => {
    const tool = src('./SnapshotTool.jsx'); const list = src('./HoldList.jsx');
    // VM 줄: 창을 닫고(사유는 그 줄에 남김 — stale) 다시 받는다 · 단추는 stale 이면 닫지 않고 새 판으로 연다
    expect(tool).toMatch(/onStale=\{\(m\) => \{ setHoldForm\(sameHoldForm\(k, \{ key: k, stale: m \}\)\); setTick\(\(t\) => t \+ 1\); \}\}/);
    expect(tool).toMatch(/onDone=\{\(m\) => \{ setHoldForm\(sameHoldForm\(k, null\)\); flash\(m\);/);
    expect(tool).toMatch(/holdForm\.stale \? <div className="snp-hwarn" role="status">\{holdForm\.stale\}<\/div>/);
    expect(tool).toMatch(/setHoldForm\(holdForm\?\.key === k && !holdForm\.stale \? null : \{/);
    expect(list).toMatch(/onStale=\{\(m\) => \{ setExt\(sameHoldForm\(ext\.key, null\)\); setNotice\(m\); onChanged\?\.\(''\); \}\}/);
    expect(list).toMatch(/onDone=\{\(m\) => \{ setExt\(sameHoldForm\(ext\.key, null\)\); onChanged\?\.\(m\); \}\}/);
    expect(list).toMatch(/onClick=\{\(\) => \{ setAsk\(null\); setNotice\(''\); setExt\(/);   // 연장 창을 열면 지난 거절 안내를 지운다(풀기 확인과 같다)
  });
});

describe('r3770b — 저장 중 다른 줄의 창을 열었으면 그 창을 덮지 않는다(sameHoldForm)', () => {
  it('같은 키일 때만 바꾸고(값 · 함수) 다른 창 · 닫힌 창은 그대로', async () => {
    const { sameHoldForm } = await import('./snapText.js');
    const a = { key: 'A', days: 30 }; const b = { key: 'B', days: 7, reason: '적던 것' };
    expect(sameHoldForm('A', null)(a)).toBe(null);
    expect(sameHoldForm('A', null)(b)).toBe(b);
    expect(sameHoldForm('A', { key: 'A', stale: '바뀜' })(b)).toBe(b);
    expect(sameHoldForm('A', (f) => ({ ...f, busy: false }))(a)).toEqual({ key: 'A', days: 30, busy: false });
    expect(sameHoldForm('A', { key: 'A', stale: 'x' })(null)).toBe(null);
  });
  it('A 창의 거절 사유가 그 사이 열린 B 창을 덮지 않는다 — B 는 적던 그대로', async () => {
    const B = { key: 'B', vcenterId: 'va', vmId: 'va:2', days: 7, reason: '적던 것' };
    const r = await saveWith({ ok: false, reason: '보류 사유를 적어 주세요.' }, { open: B });
    expect(r.calls.at(-1)).toBe(B);
  });
});
