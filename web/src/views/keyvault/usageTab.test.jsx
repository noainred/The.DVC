// 사용 기록 탭 — 계정 이름을 못 읽었으면 표 위에서 지워진 것이 아니라고 말한다 · 변경 이력은 쓰인 적 없는 서버도 이름으로 · 이 서버만의 비밀번호를 내부 표지 없이(test/_miniReact.js 로 실제 탭을 편다).
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const H = await vi.hoisted(async () => ({ ...(await import('../../test/_miniReact.js')).makeMini(), api: {} }));
vi.mock('react', async (orig) => H.mockReact(await orig()));
vi.mock('../../api.js', async (orig) => ({ ...(await orig()), fetchJson: (...a) => H.api.fetchJson(...a) }));
vi.mock('../../components/STable.jsx', () => ({ STable: ({ children }) => <section>{children}</section> }));
const { all, click, flush, textOf } = await import('../../test/_miniReact.js'); const { default: UsageTab } = await import('./UsageTab.jsx');

const GAP = '키볼트 저장소(keyvault.db)를 읽지 못해 구분 전체 계정의 이름을 모릅니다(지워진 것이 아닙니다).'; let usage; let opened;
const row = (o) => ({ server: 'app-1', ref: 'bm:1', addr: '10.0.0.1', corp: 'kr', kind: 'bm-linux', feature: 'bm-usage', acct: 'kv_1', auth: 'password', who: '모름(저장소를 읽지 못함)', count: 1, lastAt: 1_700_000_000_000, lastOk: true, lastCode: 'ok', ...o });
const history = { ok: true, unreadable: false, items: [{ ts: 1_700_000_000_000, target: 'bm:2~split', event: 'cleared', by: '' }], audit: [{ at: '2023-11-14T00:00:00Z', user: 'own', action: 'key-vault.target.account', target: 'app-1 bm:1', detail: '{"ok":false,"code":"verify-failed"}' }] };
const kv = { rev: 1, view: { kinds: [{ key: 'bm-linux', name: '베어메탈 Linux' }], corps: [{ id: 'kr', name: '한국' }], features: [] }, corpName: (c) => (c === 'kr' ? '한국' : c), kindOf: () => ({ name: '베어메탈 Linux' }), openTarget: (r) => opened.push(r), go: () => {} };
beforeEach(() => { opened = []; usage = { ok: true, rows: [row(), row({ acct: 'own:1~split', who: '이 서버만의 비밀번호' }), row({ acct: 'own:1', who: '대상 전용' })], total: 3, loadFailed: false, errors: {}, namesUnread: [GAP], names: { 'bm:2': 'app-2' } }; H.api.fetchJson = async (p) => (p.includes('/history') ? history : usage); });
const start = async () => { const r = H.mount(<UsageTab kv={kv} />); await flush(); return r; };

describe('사용 기록 탭', () => {
  it('이름을 못 읽었으면 까닭을 한 줄로 — 다 읽었으면 없다. 고르기의 세 줄이 서로 다르다', async () => {
    let r = await start(); expect(textOf(r.out)).toContain(GAP); expect(textOf(r.out)).not.toContain('지운 계정'); const opts = all(r, (n) => n.type === 'option').map((n) => textOf(n)); expect(opts.filter((x) => x.includes('app-1'))).toEqual(['대상 전용 — app-1', '이 서버만의 비밀번호 — app-1']);
    usage = { ...usage, namesUnread: [] }; r = await start(); expect(textOf(r.out)).not.toContain('지워진 것이 아닙니다');
  });
  it('변경 이력 — 사용 기록에 줄이 없는 서버도 이름으로 · 누르면 그 서버가 열린다 · 거절은 우리말로', async () => {
    const r = await start(); click(r, '펴기'); await flush(); const t = textOf(r.out); expect(t).toContain('이 서버만의 비밀번호 지움'); expect(t).toContain('app-2'); expect(t).toContain('안 됨 — 확인 로그인이 되지 않음'); expect(t).not.toMatch(/split|bm:2|verify-failed/); click(r, 'app-2'); expect(opened).toEqual(['bm:2']);
  });
});
