// 반증 r3770 · r3770b · r3770c(v3.77.0 스냅샷 보류 결정 1 — 7f3f5d60): 보류 창(HoldForm — VM 줄 · 보류 탭 연장)이 409 'hold-changed' 를 받으면 창을 닫고 다시 받는다.
//   예전에는 창이 오류만 보이고 열린 채 연 때 본 판(expect)을 그대로 들고 있어, 사유가 시키는 대로 ‘다시 받기’ 를 눌러도 저장할 때마다 409 였다
//   (창을 닫고 다시 열어야만 풀렸다). 여러 건 풀기의 409(확인 줄을 닫고 목록 위에 사유 · 다시 받기)와 같은 길로 맞춘다.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';

const put = vi.fn();
vi.mock('../../../api.js', async (orig) => ({ ...(await orig()), fetchJson: () => new Promise(() => {}), putJson: (...a) => put(...a), canCsv: () => true, toolAllowed: () => true, hasRole: () => true }));
const { HoldForm } = await import('./SnapshotTool.jsx');
const { sameHoldForm, holdFailPlace } = await import('./snapText.js');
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
// r3770b · c: 창 갱신은 갱신기 함수일 수 있다 — 지금 열린 창(open — 기본은 같은 창)에 적용한 결과를 모은다 · 실패는 onFail(사유, 코드)로 부르는 쪽에
async function saveWith(body, { fail = true, open = null } = {}) {
  put.mockReset(); put.mockResolvedValue(body);
  const calls = []; const fails = []; const dones = [];
  const form = { key: 'k', vcenterId: 'va', vmId: 'va:1', days: 30, reason: '연장', expect: { held: true, at: 5 } };
  const el = HoldForm({ form, setForm: (f) => calls.push(typeof f === 'function' ? f(open || form) : f), held: true, onDone: (m) => dones.push(m), ...(fail ? { onFail: (m, code) => fails.push([m, code]) } : {}) });
  buttons(el)[0].props.onClick();
  await tick(); await tick();
  return { calls, fails, dones, sent: put.mock.calls[0]?.[1] };
}

describe('보류 창 — 실패는 부르는 쪽(onFail)이 둘 곳을 정한다', () => {
  it('409 hold-changed → onFail(사유, 코드) · 창에 오류로 남기지 않는다(옛 판을 든 채 열려 있지 않게)', async () => {
    const r = await saveWith({ ok: false, code: 'hold-changed', changed: 1, reason: '목록을 받은 뒤 이 보류가 풀렸거나 기한이 지났습니다 — 아무것도 바꾸지 않았습니다.' });
    expect(r.sent.expect).toEqual({ held: true, at: 5 });
    expect(r.fails).toEqual([['목록을 받은 뒤 이 보류가 풀렸거나 기한이 지났습니다 — 아무것도 바꾸지 않았습니다.', 'hold-changed']]);
    expect(r.calls.filter((f) => f?.error)).toEqual([]);
    expect(r.dones).toEqual([]);
  });
  it('다른 거절(400 · 503 등)도 onFail 로 — 코드가 없으면 빈 글자', async () => {
    const r = await saveWith({ ok: false, reason: '보류 사유를 적어 주세요.' });
    expect(r.fails).toEqual([['보류 사유를 적어 주세요.', '']]);
  });
  it('onFail 을 넘기지 않은 곳은 이 창이 아직 열려 있을 때만 창 안에 사유', async () => {
    const r = await saveWith({ ok: false, code: 'hold-changed', reason: '바뀜' }, { fail: false });
    expect(r.calls.at(-1)).toMatchObject({ busy: false, error: '바뀜' });
    const B = { key: 'B', reason: '적던 것' };
    const r2 = await saveWith({ ok: false, reason: '거절' }, { fail: false, open: B });
    expect(r2.calls.at(-1)).toBe(B);
  });
});

describe('r3770c — 실패 사유를 둘 곳(holdFailPlace) · 같은 창일 때만 바꾸기(sameHoldForm)', () => {
  it('409 는 늘 줄(note) · 다른 거절은 그 창이 열려 있을 때만 창 안(form) — 다른 줄 창 · 닫힌 창이면 줄', () => {
    expect(holdFailPlace({ key: 'A' }, 'A', 'hold-changed')).toBe('note');
    expect(holdFailPlace({ key: 'A' }, 'A', '')).toBe('form');
    expect(holdFailPlace({ key: 'A' }, 'A', 'holdsUnreadable')).toBe('form');
    expect(holdFailPlace({ key: 'B' }, 'A', '')).toBe('note');
    expect(holdFailPlace(null, 'A', '')).toBe('note');
  });
  it('같은 키일 때만 바꾸고(값 · 함수) 다른 창 · 닫힌 창은 그대로', () => {
    const a = { key: 'A', days: 30 }; const b = { key: 'B', days: 7, reason: '적던 것' };
    expect(sameHoldForm('A', null)(a)).toBe(null);
    expect(sameHoldForm('A', null)(b)).toBe(b);
    expect(sameHoldForm('A', (f) => ({ ...f, busy: false }))(a)).toEqual({ key: 'A', days: 30, busy: false });
    expect(sameHoldForm('A', null)(null)).toBe(null);
  });
  it('두 소비처(VM 줄 · 보류 탭 연장 창)가 같은 판정으로 — 사유는 줄(holdNotes) · 목록 위(이름을 붙여), 409 면 다시 받기, 성공은 그 창일 때만 닫기', () => {
    const tool = src('./SnapshotTool.jsx'); const list = src('./HoldList.jsx');
    expect(tool).toMatch(/onFail=\{\(m, code\) => holdFail\(k, m, code\)\}/);
    expect(tool).toMatch(/if \(holdFailPlace\(holdFormRef\.current, k, code\) === 'form'\) \{ setHoldForm\(sameHoldForm\(k, \(g\) => \(\{ \.\.\.g, busy: false, error: m \}\)\)\); return; \}/);
    expect(tool).toMatch(/setHoldForm\(sameHoldForm\(k, null\)\); setHoldNotes\(\(s\) => \(\{ \.\.\.s, \[k\]: m \}\)\);\n\s+if \(code === 'hold-changed'\) setTick/);
    expect(tool).toMatch(/\{holdNotes\[k\] && holdForm\?\.key !== k && <div className="snp-hwarn snp-rownote" role="status">\{holdNotes\[k\]\}<\/div>\}/);
    expect(tool).toMatch(/onClick=\{\(\) => \{ setHoldNotes\(\(s\) => dropKey\(s, k\)\); setHoldForm\(holdForm\?\.key === k \? null : \{/);   // 창을 열면 그 줄의 지난 사유를 지운다
    expect(tool).toMatch(/onDone=\{\(m\) => \{ setHoldForm\(sameHoldForm\(k, null\)\); flash\(m\);/);
    expect(list).toMatch(/onFail=\{\(m, code\) => extFail\(ext\.key, extRow\.vmName, m, code\)\}/);
    expect(list).toMatch(/if \(holdFailPlace\(extRef\.current, key, code\) === 'form'\)/);
    expect(list).toMatch(/setExt\(sameHoldForm\(key, null\)\); setNotice\(name \? `\$\{name\} — \$\{m\}` : m\);\n\s+if \(code === 'hold-changed'\) onChanged\?\.\(''\);/);
    expect(list).toMatch(/onDone=\{\(m\) => \{ setExt\(sameHoldForm\(ext\.key, null\)\); onChanged\?\.\(m\); \}\}/);
    expect(list).toMatch(/onClick=\{\(\) => \{ setAsk\(null\); setNotice\(''\); setExt\(/);   // 연장 창을 열면 지난 거절 안내를 지운다(풀기 확인과 같다)
  });
});

describe('화면 3 · 4 · 5차 판독 — VM 줄 안의 보류 창 · 실패 사유가 표의 가로 스크롤 밖으로 밀리지 않는다', () => {
  it('표 안에서는 모든 폭에 — 왼쪽에 붙이고 폭은 표 상자(가로 스크롤 감싸개) 기준으로 접는다', async () => {
    const { stripComments } = await import('../../../test/_stripComments.js');
    const css = stripComments(src('./snapshots.css'));
    const m = /\.snp-tbl \.snp-hold, \.snp-tbl \.snp-rownote \{([^}]*)\}/.exec(css);
    expect(m).not.toBeNull();
    expect(m[1]).toMatch(/position: sticky; left: 0;/);
    expect(m[1]).toMatch(/max-width: calc\(100cqw - 52px\);/);   // 4차 실측: vw 어림은 13px 넘침
    expect(m[1]).toMatch(/white-space: normal;/);
    expect(css).not.toMatch(/@media \(max-width: 720px\) \{ \.snp-(hold|rownote) \{/);   // 5차 실측: 720px 아래만이면 1280 · 1024 에서 상자 밖
    expect(css).toMatch(/div:has\(> table\.snp-tbl\) \{ container-type: inline-size; \}/);   // cqw 의 기준 = 표 상자
    expect(css).toMatch(/\.snp-hext \.snp-hold \{[^}]*position: static; max-width: none;/);   // 보류 탭 연장 창(표 밖)은 예전대로
  });
});
