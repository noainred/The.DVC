// 거절 뒤 · 그 사이 바뀐 뒤의 폼 — 사라질 것을 먼저 말하고, 이미 쓴 OTP 를 ‘아직 쓰지 않았다’ 고 하지 않는다. 접속 시험의 결과는 실제로 보낸 계정 이름이다(test/_miniReact.js 로 실제 폼을 누른다).
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const H = await vi.hoisted(async () => ({ ...(await import('../../test/_miniReact.js')).makeMini(), api: {} }));
vi.mock('react', async (orig) => H.mockReact(await orig()));
vi.mock('../../api.js', async (orig) => ({ ...(await orig()), fetchJson: (...a) => H.api.fetchJson(...a), postJson: (...a) => H.api.postJson(...a), putJson: (...a) => H.api.postJson(...a) }));
vi.mock('../../components/STable.jsx', () => ({ STable: ({ children }) => <section>{children}</section> }));
const { all, button, click, flush, held, textOf } = await import('../../test/_miniReact.js'); const { default: AccountForm } = await import('./AccountForm.jsx'); const { MembersForm, TestResults } = await import('./MembersBar.jsx');

const KIND = { key: 'bm-linux', name: '베어메탈 Linux', base: 'bm-linux', family: 'bm', os: 'linux', auths: ['password', 'ssh-key'], custom: false, usable: true };
const VIEW = { kinds: [KIND, { ...KIND, key: 'db', name: 'DB 서버', custom: true }], corps: [{ id: 'kr', name: '한국' }], features: [], cells: [], errors: {}, gaps: [] };
let says; let sent; let target; const line = (o = {}) => ({ level: 'target', who: 'svc_gpu', acct: 'own:s1', auth: 'password', features: null, note: '', expires: null, ...o });
const kvOf = (o = {}) => ({ rev: 1, view: VIEW, sel: { corp: 'kr', kind: 'bm-linux' }, kindOf: (k) => VIEW.kinds.find((x) => x.key === k), corpName: () => '한국', say: (t, tone) => says.push([tone, t]), reload: () => {}, closeForm: () => {}, openForm: () => {}, ...o });
beforeEach(() => { says = []; sent = []; target = { ref: 'bm:s1', name: 'gpu-7', addr: '10.0.0.7', corp: 'kr', kind: 'bm-linux', base: 'bm-linux', os: 'linux', edge: '', canTest: true, expectAddr: 'a|22|svc_gpu', rev: 'R1', lines: [line()] };
  H.api = { fetchJson: async (p) => (p.endsWith('/target') ? { ok: true, target } : { ok: true, keys: [], groups: [] }), postJson: (path, body) => { const h = held(); sent.push({ path, body, ...h }); return h.p; } }; });
const field = (r, label) => all(r, (n) => n.type === 'label').find((n) => textOf(n).startsWith(label)); const input = (r, label) => all({ out: field(r, label).kids }, (n) => n.type === 'input' || n.type === 'textarea')[0];
const type = async (r, label, value) => { input(r, label).props.onChange({ target: { value } }); await flush(); };

describe('그 사이 바뀐 계정', () => {
  it('다시 열면 지워질 칸을 띠가 말한다 — 고친 것이 없으면 말하지 않는다', async () => {
    for (const typed of [true, false]) {
      target = { ...target, expectAddr: 'a|22|svc_gpu', rev: 'R1', lines: [line()] }; const form = { k: 1, scope: 'target', ref: 'bm:s1', name: 'gpu-7', corp: 'kr', kind: 'bm-linux', expectAddr: target.expectAddr, rev: 'R1', account: line() }; let kv = kvOf({ form }); const r = H.mount(<AccountForm kv={kv} />); await flush();
      if (typed) { await type(r, '비밀번호', 'Zz#Typed'); await type(r, '메모', '적던 메모'); } expect(textOf(r.out)).not.toContain('그 사이 바뀌었습니다');
      target = { ...target, expectAddr: 'a|22|svc_other', rev: 'R2', lines: [line({ who: 'svc_other', note: '남이 넣음' })] }; kv = kvOf({ form, rev: 2 }); H.update(r, <AccountForm kv={kv} />); await flush();
      const t = textOf(r.out); expect(t).toContain('이 폼은 바뀌기 전의 값으로 열렸습니다.'); if (typed) expect(t).toContain('다시 열면 이 폼에서 고친 것(비밀번호 · 메모)은 지워집니다.'); else expect(t).not.toContain('고친 것'); expect(t).not.toContain('Zz#Typed');
      click(r, '지금 값으로 다시 열기'); await flush(); expect([input(r, '계정').props.value, input(r, '비밀번호').props.value, input(r, '메모').props.value]).toEqual(['svc_other', '', '남이 넣음']); expect(textOf(r.out)).not.toMatch(/그 사이 바뀌었습니다|고친 것/);
      target = { ...target, rev: 'R3' }; H.update(r, <AccountForm kv={kvOf({ form, rev: 3 })} />); await flush(); expect(textOf(r.out)).toContain('그 사이 바뀌었습니다'); expect(textOf(r.out), '다시 연 뒤에는 그 값이 처음 값이다').not.toContain('고친 것'); H.unmount(r);
    }
  });
});
describe('다른 탭에 다녀온 폼', () => {
  const form = (k = 1) => ({ k, scope: 'target', ref: 'bm:s1', name: 'gpu-7', corp: 'kr', kind: 'bm-linux', expectAddr: 'a|22|svc_gpu', rev: 'R1', account: line() }); const LEFT = '다른 탭에 다녀오는 사이 이 폼에 적던 것';
  it('적던 칸의 이름만 말하고 값은 남기지 않는다 — 고치기 시작하면 치우고, 적은 것이 없거나 새로 연 폼이면 말하지 않는다', async () => {
    const left = { current: null }; const show = async (k) => { const r = H.mount(<AccountForm kv={kvOf({ form: form(k), left })} />); await flush(); return r; }; let r = await show(1); expect(textOf(r.out)).not.toContain(LEFT); await type(r, '비밀번호', 'Zz#Typed'); await type(r, '메모', '적던 메모'); H.unmount(r); expect(JSON.stringify(left.current)).not.toMatch(/Zz#Typed|적던 메모/);
    r = await show(1); expect(textOf(r.out)).toContain(`${LEFT}(비밀번호 · 메모)은 지워졌습니다`); expect(input(r, '비밀번호').props.value).toBe(''); await type(r, '메모', '다시'); expect(textOf(r.out)).not.toContain(LEFT); H.unmount(r);
    r = await show(2); expect(textOf(r.out), '새로 연 폼').not.toContain(LEFT); H.unmount(r); r = await show(2); expect(textOf(r.out), '적은 것이 없던 폼').not.toContain(LEFT); H.unmount(r);
  });
  it('새로 넣던 폼은 고른 자리로 돌아온다 — 법인이 처음 값으로 바뀌면 다시 적은 비밀번호가 다른 법인에 저장된다', async () => {
    const view = { ...VIEW, corps: [{ id: 'pl', name: '폴란드' }, { id: 'kr', name: '한국' }], features: [{ id: 'bm-usage', key: 'bm-usage', label: '사용률', needs: [] }, { id: 'server-cmd', key: 'server-cmd', label: '명령', needs: [], explicit: true }] }; const left = { current: null }; const make = (o = {}) => kvOf({ form: { k: 1 }, sel: { corp: 'pl', kind: 'bm-linux' }, left, view, corpName: (id) => view.corps.find((c) => c.id === id)?.name || id, ...o }); const pick = async (r, label, value) => { all({ out: field(r, label).kids }, (n) => typeof n.props.onChange === 'function')[0].props.onChange({ target: { value } }); await flush(); }; const at = (r) => all({ out: field(r, '법인').kids }, (n) => typeof n.props.onChange === 'function')[0].props.value;
    let r = H.mount(<AccountForm kv={make()} />); await flush(); expect(at(r)).toBe('pl'); await pick(r, '법인', 'kr'); await type(r, '계정', 'svc_mon'); await type(r, '비밀번호', 'Zz#Typed'); H.unmount(r); expect(JSON.stringify(left.current)).not.toMatch(/Zz#Typed|svc_mon/);
    r = H.mount(<AccountForm kv={make()} />); await flush(); expect(at(r)).toBe('kr'); expect(textOf(r.out)).toContain('저장할 곳 — 한국 › 베어메탈 Linux'); expect(textOf(r.out)).toContain(`${LEFT}(계정 · 비밀번호)은 지워졌습니다`); expect([input(r, '계정').props.value, input(r, '비밀번호').props.value]).toEqual(['', '']); H.unmount(r);
    r = H.mount(<AccountForm kv={make({ form: { k: 2 } })} />); await flush(); expect(at(r), '새로 연 폼은 처음 값').toBe('pl'); click(r, '대상 한 개'); await flush(); H.unmount(r); r = H.mount(<AccountForm kv={make({ form: { k: 2 } })} />); await flush(); expect(button(r, '대상 한 개').props['aria-pressed'] ?? button(r, '대상 한 개').props['aria-checked'], '고른 범위').toBe(true); expect(textOf(r.out), '범위를 바꿔 달라진 허용 기능을 적은 것이라 하지 않는다').not.toContain(LEFT); await pick(r, '법인', 'kr'); H.unmount(r);
    r = H.mount(<AccountForm kv={make({ form: { k: 2 }, view: { ...view, corps: view.corps.slice(0, 1).map((c) => c), kinds: VIEW.kinds.slice(1) } })} />); await flush(); expect(textOf(r.out)).toContain('고른 법인 · 구분 · 범위를 되살리지 못했습니다 — 저장할 곳을 다시 확인하세요.'); H.unmount(r);
  });
  it('저장을 보낸 채 옮긴 폼은 ‘다시 넣으세요’ 라고 하지 않는다 — 값은 이미 보냈다', async () => {
    const left = { current: null }; const kv = kvOf({ form: form(), left, view: { ...VIEW, features: [{ key: 'bm-usage', label: '사용률', needs: [] }] } }); const r = H.mount(<AccountForm kv={kv} />); await flush(); await type(r, '비밀번호', 'Zz#Typed'); await type(r, '메모', 'm'); all(r, (n) => n.type === 'input' && n.props.autoComplete === 'one-time-code')[0].props.onChange({ target: { value: '123456' } }); await flush(); expect(button(r, '저장').props.title).toBe(undefined); click(r, '저장'); await flush(); expect(sent).toHaveLength(1); H.unmount(r);
    const again = H.mount(<AccountForm kv={kv} />); await flush(); expect(textOf(again.out)).not.toContain(LEFT); H.unmount(again);
  });
});
describe('확인 로그인이 거부된 뒤', () => {
  it('이미 쓴 OTP 를 ‘아직 쓰지 않았습니다’ 라고 하지 않는다 — 되물을 때만 말한다', async () => {
    const r = H.mount(<MembersForm kv={kvOf()} targets={[{ ref: 'bm:s1', id: 's1', name: 'gpu-7', kind: 'bm-linux', expectAddr: 'a', expectKey: 'k' }]} mode="approve" onDone={() => {}} onCancel={() => {}} />); await flush(); const said = '넣은 OTP 는 아직 쓰지 않았습니다';
    click(r, '승인'); await flush(); sent[0].fail({ code: 'need-verify', reason: '먼저 붙어 볼 한 대를 고르세요.', candidates: [{ id: 's1', name: 'gpu-7' }] }, 409); await flush(); expect(textOf(r.out)).toContain(said);
    all(r, (n) => typeof n.props.onChange === 'function' && (n.type === 'select' || n.props.type === 'radio'))[0].props.onChange({ target: { value: 's1' } }); await flush(); click(r, '승인'); await flush(); expect(sent[1].body.verifyServerId).toBe('s1');
    sent[1].fail({ code: 'verify-failed', reason: 'gpu-7 에 로그인하지 못했습니다.' }, 409); await flush(); const t = textOf(r.out); expect(t).toContain('gpu-7 에 로그인하지 못했습니다.'); expect(t).toContain('OTP 는 이미 썼으니'); expect(t).not.toContain(said);
  });
});
describe('접속 시험의 결과', () => {
  it('계정 칸은 서버가 말한 이름 — 답에 없으면 화면의 줄', () => {
    const done = [{ id: 'a', name: 'gpu-7', addr: '10.0.0.7', who: 'svc_gpu', result: { connected: true, kind: 'ok', reason: '', who: 'svc_other' } }, { id: 'b', name: 'gpu-8', addr: '10.0.0.8', who: 'svc_b', result: { connected: false, kind: 'held', reason: 'r' } }];
    const r = H.mount(<TestResults tests={{ running: false, done, total: 2 }} />); expect(all(r, (n) => n.type === 'code').map((n) => textOf(n))).toEqual(['svc_other', 'svc_b']);
  });
});
