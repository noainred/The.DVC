// 키볼트 알림 — 화면 전체를 떠난 뒤 온 저장 결과가 사라지지 않는다 · 계정이 바뀌면 앞사람의 알림을 보이지 않는다 · 내보내기가 빠진 곳을 말한다. 실제 KeyVaultSettings 를 띄운다(탭만 흉내 — test/_miniReact.js).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const H = await vi.hoisted(async () => ({ ...(await import('../../test/_miniReact.js')).makeMini(), kv: null, api: {} }));
vi.mock('react', async (orig) => H.mockReact(await orig()));
vi.mock('../../api.js', async (orig) => { const real = await orig(); return { ...real, fetchJson: (...a) => H.api.fetchJson(...a), downloadFile: (...a) => H.api.downloadFile(...a) }; });
vi.mock('./AccountsTab.jsx', () => ({ default: ({ kv }) => { H.kv = kv; return null; } }));
for (const m of ['KeysTab', 'UsageTab', 'ImportsTab', 'KindsTab', 'OrphansPanel']) vi.doMock(`./${m}.jsx`, () => ({ default: () => null }));
const { all, button, click, flush, held, textOf } = await import('../../test/_miniReact.js'); const { default: Screen } = await import('../KeyVaultSettings.jsx'); const { noteAccount, _resetAccountForTest } = await import('../../accountReset.js'); const { settle } = await import('./accountForm.js');

const VIEW = { status: { vault: {}, bm: {} }, state: { mode: 'on' }, kinds: [{ key: 'bm-linux', name: '베어메탈 Linux', base: 'bm-linux', family: 'bm', auths: [] }], corps: [{ id: 'kr', name: '한국' }, { id: 'pl', name: '폴란드' }, { id: 'us', name: '미국 동부' }, { id: 'de', name: '독일' }], cells: [], errors: {}, gaps: [], kpi: {}, keys: { count: 0 } };
let views; let gets; let shown = []; const open = async () => { const r = H.mount(<Screen />); shown.push(r); await flush(); return r; }; const band = (r) => all(r, (n) => /^kv-say$/.test(n.props.className || '')).flatMap((n) => [n.kids].flat().map((p) => [p.props.className, p.props.role, textOf(p.kids[0])]));
beforeEach(() => {
  vi.stubGlobal('window', { location: { hash: '#/settings/key-vault' }, addEventListener() {}, removeEventListener() {}, history: { replaceState() {}, pushState() {} } }); views = [VIEW]; gets = 0; H.kv = null;
  H.api = { fetchJson: async () => { gets += 1; const v = views.length > 1 ? views.shift() : views[0]; if (v instanceof Error) throw v; return v; }, downloadFile: async () => 'key-vault.csv' }; _resetAccountForTest(); noteAccount('own');
});
afterEach(() => { for (const r of shown.splice(0)) if (!r.dead) H.unmount(r); noteAccount(null); vi.unstubAllGlobals(); });

describe('화면을 떠난 뒤 온 답(webv-3)', () => {
  it('저장이 떠 있는 동안 다른 화면으로 옮겨도 — 거절이 다음에 키볼트를 열 때 보인다', async () => {
    const r = await open(); const h = held(); const { say, reload } = H.kv; let here = true; settle(() => h.p, { live: () => here, what: { act: '저장', who: 'svc_mon', where: '한국 › 베어메탈 Linux' }, text: () => '저장했습니다.', ok() {}, no() {}, say, reload });
    H.unmount(r); here = false; h.fail({ code: 'verify-failed', reason: 'kr-app-102 가 로그인을 거부했습니다.' }); await flush(); const again = await open(); expect(band(again)).toHaveLength(1); expect(band(again)[0]).toEqual(['bad', 'alert', expect.stringMatching(/^앞서 보낸 저장\(svc_mon · 한국 › 베어메탈 Linux\) — kr-app-102 가 로그인을 거부했습니다\. 저장된 것은 바뀌지 않았습니다/)]);
    click(again, '닫기'); await flush(); expect(band(again)).toEqual([]); H.unmount(again); expect(band(await open())).toEqual([]);
  });
  it('떠나 있는 동안 온 것은 서로 지우지 않는다 — 돌아와 새 알림이 오면 성공 · 안내만 바뀐다', async () => {
    const r = await open(); const { say } = H.kv; H.unmount(r); say('가 저장했습니다', 'ok'); say('나 저장했습니다', 'ok'); say('다 실패', 'bad'); say('다 실패', 'bad'); const again = await open(); expect(band(again).map((x) => x[2])).toEqual(['가 저장했습니다', '나 저장했습니다', '다 실패']);
    H.kv.say('라 저장했습니다', 'ok'); await flush(); expect(band(again).map((x) => x[2])).toEqual(['다 실패', '라 저장했습니다']);
  });
  it('할 일을 말한 알림은 그 일을 하면 치운다 — 주의(warn)와 다른 알림은 그대로', async () => {
    const { dropSaid } = await import('./kvNotices.js'); const r = await open(); const { say } = H.kv; H.unmount(r); say('접속 시험을 돌리세요', 'ok', 'import-done'); say('승인이 풀렸습니다', 'warn', 'import-done'); say('저장했습니다', 'ok'); const again = await open(); dropSaid('import-done'); await flush(); expect(band(again).map((x) => x[2])).toEqual(['승인이 풀렸습니다', '저장했습니다']);
  });
  it('이미 본 성공 · 안내는 다시 열 때 되살리지 않고, 닫지 않은 실패 · 주의는 남는다', async () => {
    const r = await open(); H.kv.say('실패', 'bad'); H.kv.say('주의', 'warn'); H.kv.say('저장했습니다', 'ok'); await flush(); expect(band(r)).toHaveLength(3); H.unmount(r); expect(band(await open()).map((x) => x[2])).toEqual(['실패', '주의']);
  });
  it('로그아웃 · 계정 전환 — 남은 알림을 비우고, 그 뒤에 온 앞사람의 답도 버린다(같은 사람이 다시 들어와도)', async () => {
    for (const next of ['other', 'own']) { const r = await open(); const { say } = H.kv; say('svc_mon 실패', 'bad'); await flush(); H.unmount(r); noteAccount(null); say('늦은 답', 'bad'); noteAccount(next); say('더 늦은 답', 'bad'); const again = await open(); expect(band(again), next).toEqual([]); H.kv.say('새 알림', 'ok'); await flush(); expect(band(again)).toHaveLength(1); H.unmount(again); noteAccount('own'); }
  });
  it('돌아온 뒤에 온 앞 화면의 성공은 지금 화면을 다시 읽는다 — 옛 화면은 읽지 않는다', async () => {
    const r = await open(); const { say, reload } = H.kv; H.unmount(r); const n0 = gets; reload(); await flush(); expect(gets).toBe(n0); const again = await open(); const n1 = gets; const rev = H.kv.rev; say('앞서 보낸 저장 — 저장했습니다', 'ok'); reload(); await flush(); expect([gets, H.kv.rev]).toEqual([n1 + 1, rev + 1]); expect(band(again)).toHaveLength(1);
  });
});

describe('내보내기 알림(web-2)', () => {
  const run = async (r) => { expect(click(r, '내보내기(값 제외)')).toBe(true); await flush(); return band(r).at(-1); }; const gap = (corp, kinds = ['vm-linux']) => ({ corp, kinds, why: 'vCenter 의 VM 목록을 아직 받지 못했습니다' });
  it('다 읽었으면 성공 한 줄', async () => { expect(await run(await open())).toEqual(['ok', 'status', '내보냈습니다 — 값(비밀번호 · 키 · 토큰)은 들어 있지 않습니다.']); });
  it('아직 읽지 못한 곳이 있으면 어느 법인인지 주의로 말한다 — 내보낸 때의 상태로(화면을 연 때가 아니라)', async () => {
    const r = await open(); views = [{ ...VIEW, gaps: [gap('pl'), gap('pl', ['idrac']), gap('us'), gap('de'), gap('')] }]; const [tone, role, text] = await run(r); expect([tone, role]).toEqual(['warn', 'alert']); expect(text).toMatch(/법인 4곳\(폴란드 · 미국 동부 · 독일 외 1곳\)은 대상 목록을 다 읽지 못해/); expect(text).toMatch(/대상 전용 계정이 빠졌을 수 있습니다/); expect(text).not.toMatch(/`/);
  });
  it('그 상태를 다시 읽지 못하면 화면이 아는 것으로 말한다 · 실패는 까닭 그대로', async () => {
    views = [{ ...VIEW, gaps: [gap('pl')] }]; const r = await open(); views = [new Error('x')]; expect((await run(r))[2]).toMatch(/법인 1곳\(폴란드\)은/);
    H.api.downloadFile = async () => { throw Object.assign(new Error('HTTP 503'), { status: 503, body: { code: 'registry-unreadable', reason: '못 읽은 저장소가 있어 파일을 만들지 않았습니다. 못 읽은 것: 키볼트 저장소(keyvault.db).' } }); }; expect(await run(r)).toEqual(['bad', 'alert', expect.stringMatching(/^내보내지 못했습니다 — 못 읽은 저장소가 있어 .*keyvault\.db/)]);
  });
});
