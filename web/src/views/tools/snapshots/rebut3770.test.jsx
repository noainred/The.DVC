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
async function saveWith(body, { stale = true } = {}) {
  put.mockReset(); put.mockResolvedValue(body);
  const calls = []; const stales = []; const dones = [];
  const form = { key: 'k', vcenterId: 'va', vmId: 'va:1', days: 30, reason: '연장', expect: { held: true, at: 5 } };
  const el = HoldForm({ form, setForm: (f) => calls.push(f), held: true, onDone: (m) => dones.push(m), ...(stale ? { onStale: (m) => stales.push(m) } : {}) });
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
    expect(tool).toMatch(/onStale=\{\(m\) => \{ setHoldForm\(\{ key: k, stale: m \}\); setTick\(\(t\) => t \+ 1\); \}\}/);
    expect(tool).toMatch(/holdForm\.stale \? <div className="snp-hwarn" role="status">\{holdForm\.stale\}<\/div>/);
    expect(tool).toMatch(/setHoldForm\(holdForm\?\.key === k && !holdForm\.stale \? null : \{/);
    expect(list).toMatch(/onStale=\{\(m\) => \{ setExt\(null\); setNotice\(m\); onChanged\?\.\(''\); \}\}/);
    expect(list).toMatch(/onClick=\{\(\) => \{ setAsk\(null\); setNotice\(''\); setExt\(/);   // 연장 창을 열면 지난 거절 안내를 지운다(풀기 확인과 같다)
  });
});
