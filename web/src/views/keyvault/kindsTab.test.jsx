// 구분 관리 — 저장이 떠 있는 동안: 실패가 사라지지 않는다 · 늦은 답이 새로 연 폼을 건드리지 않는다 · 다른 폼을 열 수 없다(실제 화면을 눌러 본다 — test/_miniReact.js).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const H = await vi.hoisted(async () => ({ ...(await import('../../test/_miniReact.js')).makeMini(), api: {} }));
vi.mock('react', async (orig) => H.mockReact(await orig()));
vi.mock('../../api.js', async (orig) => { const real = await orig(); const call = (n) => (...a) => H.api[n](...a); return { ...real, postJson: call('postJson'), putJson: call('putJson'), delJson: call('delJson') }; });
vi.mock('../../components/STable.jsx', () => ({ STable: ({ children }) => <section>{children}</section> }));
vi.mock('../../components/Select.jsx', () => ({ default: ({ children, ...p }) => React.createElement('select', p, children) }));
const { all, button, click, flush, held, textOf } = await import('../../test/_miniReact.js'); const { default: KindsTab } = await import('./KindsTab.jsx');

const K = (key, name, o = {}) => ({ key, name, base: key, family: key.split('-')[0], os: 'linux', auths: ['password', 'ssh-key'], features: null, custom: false, hidden: false, ord: 0, targets: 1, accounts: 0, usable: true, notYet: '', ...o });
const VIEW = { kinds: [K('bm-linux', '베어메탈 Linux'), K('bm-windows', '베어메탈 Windows', { os: 'windows' }), K('db-linux', 'DB 서버', { base: 'bm-linux', custom: true, features: ['bm-usage'], targets: 0 }), K('web-linux', '웹 서버', { base: 'bm-linux', custom: true, features: ['bm-usage'], targets: 0 })], features: [{ id: 'bm-usage', label: '사용률' }, { id: 'server-cmd', label: '명령 실행' }], state: { mode: 'on', custom: 2 }, maxKinds: 40, errors: {}, cells: [], corps: [], missing: [] };
let says; let reloads; let sent; let kv;
beforeEach(() => { vi.stubGlobal('requestAnimationFrame', () => 0); says = []; reloads = 0; sent = []; const go = (m) => (path, body) => { const h = held(); sent.push({ m, path, body, ...h }); return h.p; }; H.api = { postJson: go('POST'), putJson: go('PUT'), delJson: go('DELETE') };
  kv = { view: VIEW, kindOf: (k) => VIEW.kinds.find((x) => x.key === k) || null, say: (text, tone = 'muted') => says.push([tone, text]), reload: () => { reloads += 1; }, setSel() {}, go() {} }; });
afterEach(() => vi.unstubAllGlobals());
const open = () => H.mount(<KindsTab kv={kv} />); const card = (r) => all(r, (n) => n.props.id === 'kv-k-add')[0]; const field = (r, i) => all(card(r), (n) => n.type === 'input' && n.props.type === 'text')[i]; const otpBox = (box) => all(box, (n) => n.type === 'input' && n.props.inputMode === 'numeric')[0];
const type = async (n, v) => { if (n.locked) return false; n.props.onChange({ target: { value: v } }); await flush(); return true; };
const title = (r) => textOf(all(card(r), (n) => n.type === 'h4')[0]); const fill = async (r, name, key) => { await type(field(r, 0), name); await type(field(r, 1), key); await type(otpBox(card(r)), '123456'); };
const DUP = { code: 'dup-key', reason: '이미 있는 키입니다.' };

describe('구분 관리 — 저장이 떠 있는 동안(web-3)', () => {
  it('추가를 보낸 뒤 탭을 떠나면 — 늦은 거절은 무엇을 저장한 것인지와 함께 위 알림으로 온다', async () => {
    const r = open(); await fill(r, '큐 서버', 'mq-linux'); expect(click(r, '추가')).toBe(true); await flush(); expect(sent[0]).toMatchObject({ m: 'POST', body: { name: '큐 서버', key: 'mq-linux', otp: '123456' } });
    H.unmount(r); sent[0].fail(DUP); await flush(); expect(says).toEqual([['bad', '앞서 보낸 구분 추가(큐 서버) — 이미 있는 키입니다.']]);
  });
  it('떠난 뒤의 성공도 말하고 다시 읽는다 — 답을 받지 못했으면 다시 읽으라고 한다', async () => {
    let r = open(); await fill(r, '큐 서버', 'mq-linux'); click(r, '추가'); await flush(); H.unmount(r); sent[0].ok({ ok: true }); await flush(); expect(says).toHaveLength(1); expect(says[0][0]).toBe('ok'); expect(says[0][1]).toMatch(/^앞서 보낸 구분 추가\(큐 서버\) — 추가했습니다/); expect(reloads).toBe(1);
    r = open(); await fill(r, '큐 서버', 'mq-linux'); click(r, '추가'); await flush(); H.unmount(r); sent[1].lost(); await flush(); expect(says[1][0]).toBe('bad'); expect(says[1][1]).toMatch(/^앞서 보낸 구분 추가\(큐 서버\) — .*서버의 답을 받지 못했습니다/); expect(reloads).toBe(2);
  });
  it('다시 그리기 전에 두 번 눌러도 한 번만 보낸다', async () => { const r = open(); await fill(r, '큐 서버', 'mq-linux'); const b = button(r, '추가'); click(r, b); click(r, b); await flush(); expect(sent).toHaveLength(1); });
  it('거절 글은 화면 안으로 옮길 자리를 갖는다 — 단추 아래에 생겨 상태바 밑에 가렸다', async () => {
    const r = open(); await fill(r, '큐 서버', 'mq-linux'); click(r, '추가'); await flush(); sent[0].fail(DUP); await flush(); const p = all(card(r), (n) => n.props.role === 'status' && textOf(n).includes('이미 있는 키입니다.')); expect(p).toHaveLength(1); expect(p[0].props.className).toMatch(/\bkv-show\b/);
  });
  it('순서 저장의 늦은 거절도 사라지지 않는다', async () => {
    const r = open(); click(r, '순서 바꾸기'); await flush(); click(r, '베어메탈 Linux 아래로'); await flush(); const bar = all(r, (n) => /kv-k-orderbar/.test(n.props.className || ''))[0]; await type(otpBox(bar), '123456'); expect(click(r, '순서 저장')).toBe(true); await flush(); expect(sent[0].path).toMatch(/kinds-order/);
    H.unmount(r); sent[0].fail({ code: 'moved', reason: '그 사이 구분이 바뀌었습니다.' }); await flush(); expect(says).toEqual([['bad', '앞서 보낸 구분 순서 저장 — 그 사이 구분이 바뀌었습니다.']]); expect(reloads).toBe(1);
  });
  it('답을 기다리는 동안에는 다른 폼을 열거나 칸을 고치지 못한다 — 답이 오면 풀린다', async () => {
    const r = open(); await fill(r, '큐 서버', 'mq-linux'); click(r, '추가'); await flush();
    for (const n of ['DB 서버 고치기', '웹 서버 고치기', '베어메탈 Linux 이름', '구분 추가', '순서 바꾸기']) expect([n, click(r, n)]).toEqual([n, false]);
    expect([await type(field(r, 0), 'x'), field(r, 0).props.value]).toEqual([false, '큐 서버']); expect(button(r, '보내는 중…').locked).toBe(true); expect(sent).toHaveLength(1);
    sent[0].fail(DUP); await flush(); expect(says).toEqual([]); expect(textOf(card(r))).toContain('이미 있는 키입니다.'); expect(otpBox(card(r)).props.value).toBe('123456'); expect(click(r, 'DB 서버 고치기')).toBe(true); await flush(); expect(title(r)).toBe('구분 고치기 — DB 서버'); expect(textOf(card(r))).not.toContain('이미 있는 키입니다.');
  });
  it('순서를 저장하는 동안에도 폼 · 화살표가 잠긴다(쓰기는 한 번에 하나)', async () => {
    const r = open(); click(r, '순서 바꾸기'); await flush(); click(r, '베어메탈 Linux 아래로'); await flush(); click(r, '순서 저장'); await flush(); expect(sent).toHaveLength(1);
    for (const n of ['베어메탈 Linux 위로', 'DB 서버 아래로', '구분 추가']) expect([n, click(r, n)]).toEqual([n, false]); expect(field(r, 0).locked).toBe(true); sent[0].ok({ ok: true }); await flush(); expect(says).toEqual([['ok', '구분 순서를 바꿨습니다.']]); expect(field(r, 0).locked).toBe(false); expect(click(r, 'DB 서버 고치기')).toBe(true);
  });
  it('화면에 있을 때의 성공 — 폼을 비우고 한 번 말하고 한 번 다시 읽는다', async () => {
    const r = open(); await fill(r, '큐 서버', 'mq-linux'); click(r, '추가'); await flush(); sent[0].ok({ ok: true }); await flush(); expect(says).toEqual([['ok', '‘큐 서버’ 구분을 추가했습니다 — 대상을 넣고 계정을 걸 때부터 쓰입니다.']]); expect(reloads).toBe(1); expect([title(r), field(r, 0).props.value, field(r, 1).props.value, otpBox(card(r)).props.value]).toEqual(['구분 추가', '', '', '']); expect(textOf(card(r))).toContain('구분을 추가했습니다');
  });
  it('OTP 가 틀렸으면 그 칸만 비운다 · 지우기도 같은 길 · 다시 열면 새 폼이다(지우기 확인이 남지 않는다)', async () => {
    const r = open(); await fill(r, '큐 서버', 'mq-linux'); click(r, '추가'); await flush(); sent[0].fail({ code: 'otp', needOtp: true, reason: 'OTP 가 맞지 않습니다.' }, 401); await flush(); expect([otpBox(card(r)).props.value, field(r, 0).props.value]).toEqual(['', '큐 서버']);
    click(r, 'DB 서버 고치기'); await flush(); click(r, '지우기'); await flush(); expect(button(r, '‘DB 서버’ 지우기 — 확인')).toBeTruthy(); click(r, 'DB 서버 고치기'); await flush(); expect(() => button(r, '‘DB 서버’ 지우기 — 확인')).toThrow();
    click(r, '지우기'); await flush(); await type(otpBox(card(r)), '654321'); click(r, '‘DB 서버’ 지우기 — 확인'); await flush(); expect(sent[1]).toMatchObject({ m: 'DELETE', path: '/settings/key-vault/kinds/db-linux?otp=654321' }); expect(click(r, '웹 서버 고치기')).toBe(false);
    H.unmount(r); sent[1].fail({ code: 'in-use', reason: '대상 3대가 이 구분입니다.' }); await flush(); expect(says).toEqual([['bad', '앞서 보낸 구분 지우기(DB 서버) — 대상 3대가 이 구분입니다.']]);
  });
});
