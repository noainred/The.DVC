// 목록에 없는 비밀번호 지우기 — 되돌릴 수 없는 일의 답이 사라지지 않는다: 접거나 화면을 떠난 뒤의 거절은 위 알림으로 온다(test/_miniReact.js 로 실제 판을 누른다).
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const H = await vi.hoisted(async () => ({ ...(await import('../../test/_miniReact.js')).makeMini(), api: {} }));
vi.mock('react', async (orig) => H.mockReact(await orig()));
vi.mock('../../api.js', async (orig) => ({ ...(await orig()), fetchJson: (...a) => H.api.fetchJson(...a), postJson: (...a) => H.api.postJson(...a) }));
vi.mock('../../components/STable.jsx', () => ({ STable: ({ children }) => <section>{children}</section> }));
const { all, button, click, flush, held, textOf } = await import('../../test/_miniReact.js'); const { default: OrphansPanel } = await import('./OrphansPanel.jsx');

let says; let reloads; let sent; let kv;
beforeEach(() => { says = []; reloads = 0; sent = []; H.api = { fetchJson: async () => ({ ok: true, items: [{ id: 'a', addr: '10.1.1.1:22|root', at: 5 }, { id: 'b', addr: '10.1.1.2:22|svc', at: 6 }] }), postJson: (path, body) => { const h = held(); sent.push({ path, body, ...h }); return h.p; } }; kv = { rev: 1, say: (t, tone) => says.push([tone, t]), reload: () => { reloads += 1; } }; });
const start = async () => { const r = H.mount(<OrphansPanel kv={kv} text="남은 비밀번호 2건" total={2} />); click(r, '2건 보기'); await flush(); all(r, (n) => n.props['aria-label'] === '10.1.1.2:22 svc 고르기')[0].props.onChange(); await flush(); all(r, (n) => n.props.inputMode === 'numeric')[0].props.onChange({ target: { value: '123456' } }); await flush(); expect(click(r, '고른 것 지우기')).toBe(true); await flush(); expect(sent[0].body).toEqual({ ids: ['b'], otp: '123456' }); return r; };

describe('목록에 없는 비밀번호 지우기', () => {
  it('펴 둔 채면 거절은 그 자리에 — 떠나거나 접은 뒤면 위 알림으로 무엇의 답인지와 함께', async () => {
    let r = await start(); sent[0].fail({ code: 'keyvault-unreadable', reason: '키볼트를 읽지 못했습니다.' }, 503); await flush(); expect(says).toEqual([]); expect(textOf(r.out)).toContain('키볼트를 읽지 못했습니다.'); expect(button(r, '고른 것 지우기').locked).toBe(false); H.unmount(r);
    for (const leave of ['떠남', '접음']) { sent = []; says = []; r = await start(); if (leave === '떠남') H.unmount(r); else { click(r, '접기'); await flush(); } sent[0].fail({ code: 'keyvault-unreadable', reason: '키볼트를 읽지 못했습니다.' }, 503); await flush(); expect(says, leave).toEqual([['bad', '앞서 보낸 지우기(서버 목록에 없는 비밀번호 1건) — 키볼트를 읽지 못했습니다.']]); }
  });
  it('다시 그리기 전에 두 번 눌러도 한 번만 보낸다 · 거절된 뒤에는 다시 보낼 수 있다', async () => {
    const r = await start(); const again = async () => { all(r, (n) => n.props.inputMode === 'numeric')[0].props.onChange({ target: { value: '654321' } }); await flush(); const b = button(r, '고른 것 지우기'); click(r, b); click(r, b); await flush(); };
    sent[0].fail({ code: 'otp', reason: 'OTP 가 맞지 않습니다.' }, 401); await flush(); await again(); expect(sent.map((x) => x.body.otp)).toEqual(['123456', '654321']);
  });
  it('성공은 한 번 말하고 한 번 다시 읽는다 · 고른 것을 비운다', async () => {
    const r = await start(); sent[0].ok({ ok: true, removed: 1, kept: 0, left: { n: 1 } }); await flush(); expect(says).toEqual([['ok', '서버 목록에 없는 비밀번호 1건을 지웠습니다. 1건이 남아 있습니다.']]); expect(reloads).toBe(1); expect(textOf(r.out)).toContain('고른 것 0건');
  });
});
