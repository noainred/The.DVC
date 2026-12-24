// 키볼트 내보내기(값 제외 — view.js buildExport · GET /settings/key-vault/export). 규칙: 못 읽은 저장소가 있으면 내보내지 않는다(빠진 줄은 ‘계정 없음’ 으로 읽힌다) · 묶음 줄은 화면의 묶음 계정과 같다(쓰는 대상이 없어도) · 값이 없다.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvexport-'));
Object.assign(process.env, { CONFIG_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'live', SETTINGS_OWNERS: 'own' }); delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin' }] }));
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const V = await import('../src/keyvault/view.js'); const A = await import('../src/keyvault/accounts.js'); const VDB = await import('../src/keyvault/db.js'); const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const ST = await import('../src/sshaccess/state.js'); const DC = await import('../src/datacenter/store.js');
const SR = await import('../src/idrac/scanRanges.js'); const G = await import('../src/gpu/settings.js'); const { store } = await import('../src/store.js');
const VC = [['vcA', 'KR-SEL'], ['vcB', 'PL-WAW'], ['vcC', 'US-NYC'], ['vcX', 'NO-CORP']];
store.snapshot = { ...store.get(), source: 'live', vcenters: VC.map(([id, name]) => ({ id, name, status: id === 'vcA' ? 'connected' : 'unreachable' })), vms: [{ id: 'vcA:vm-1', vcenterId: 'vcA', name: 'g1', powerState: 'POWERED_ON', guestOS: 'Rocky Linux 9 (64-bit)', ipAddress: '10.9.0.1' }] };
for (const [id, name] of [['dca', '한국'], ['dcb', '폴란드'], ['dcc', '미국']]) assert.equal(DC.addDatacenter({ id, name }).ok, true); for (const [v, d] of [['vcA', 'dca'], ['vcB', 'dcb'], ['vcC', 'dcc']]) assert.equal(DC.setVcenterDatacenter(v, d).ok, true);

const SECRETS = ['Base#Ex1', 'Own#Ex1', 'Grp#Ex1', 'Win#Ex1', 'All#Ex1', 'Vm#Ex1', 'Rng#Ex1']; let n = 0;
const mk = (o = {}) => { n += 1; const r = BM.saveBmServer({ name: `x${n}`, host: `10.80.1.${n}`, port: 22, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...o }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const acct = (name, password, o = {}) => { const r = KS.saveAccount({ name, kind: 'os', corp: 'vcA', username: name, password, ...o }, { by: 'own' }); assert.equal(r.ok, true, r.reason); return r.account.id; };
// 구분 전체 하나 · 묶음 여섯(쓰는 서버 없음 · 서버가 모두 전용 계정을 씀 · Windows · 모든 OS · 법인 없는 vCenter · 쓰는 VM 없는 vCenter 공용 · 장비 없는 스캔 대역) · 전용 하나
const kvId = A.putAcct({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'base', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '바탕', password: 'Base#Ex1' }, { by: 'own', pwChanged: true }).account.id;
mk({ vcenterId: 'vcB', password: 'Own#Ex1', username: 'svc' });
const lin = acct('gLinux', 'Grp#Ex1'); ST.setAssign('vcA', 'linux', { account: lin }); ST.setAssign('vcB', 'linux', { account: lin }); ST.setAssign('vcX', 'linux', { account: lin });
const win = acct('gWin', 'Win#Ex1', { os: 'windows', logon: 'ad', domain: 'corp' }); ST.setAssign('vcC', 'windows', { account: win }); const every = acct('gAll', 'All#Ex1'); ST.setAssign('vcC', 'all', { account: every });
G.saveGpuGuestSettings({ vcenters: { vcC: { username: 'vmroot', password: 'Vm#Ex1' } } }); assert.equal(SR.saveScanRanges({ datacenterId: 'dcc', service: '운영', ranges: ['10.71.0.0/24'], username: 'root', password: 'Rng#Ex1', enabled: false }).ok ?? true, true);

const csv = async (o) => { V.invalidate(); const r = await V.buildExport(o); return { ...r, by: (s) => r.rows.filter((x) => x[2] === s) }; };
const groupsOnScreen = async () => { const out = []; for (const [id, name] of [['dca', '한국'], ['dcb', '폴란드'], ['dcc', '미국'], ['', '']]) { V.invalidate(); const s = await V.buildScope({ corp: id }); assert.equal(s.groupsUnreadable, false); for (const a of s.accounts) if (a.level === 'group') out.push([name, a.kind, a.group, a.who.replace(/^.*\\/, '')].join('|')); } return out.sort(); };
let srv = null; async function get(p = '/settings/key-vault/export') {
  if (!srv) { const express = (await import('express')).default; const { api: router } = await import('../src/routes/api.js'); const app = express(); app.use((req, _r, next) => { req.user = { username: 'own', role: 'admin', scope: null }; next(); }); app.use('/api', router); srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); }
  V.invalidate(); const r = await fetch(`http://127.0.0.1:${srv.address().port}/api${p}`); const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { /* CSV */ } return { s: r.status, txt, j };
}
test.after(() => srv?.close());
const exportsLogged = () => { try { return fs.readFileSync(path.join(DIR, 'audit.ndjson'), 'utf8').split('\n').filter((x) => x.includes('"key-vault.export"')); } catch { return []; } };

test('E1 묶음 줄은 화면의 묶음 계정과 같다 — 쓰는 대상이 없거나 묶음의 서버가 모두 전용 계정을 써도 빠지지 않는다', async () => {
  const want = await groupsOnScreen(); assert.equal(want.length, 7, want.join('\n')); const e = await csv(); assert.deepEqual(e.by('group').map((r) => [r[0], r[1], r[4], r[6]].join('|')).sort(), want);
  assert.deepEqual(e.by('all').map((r) => [r[0], r[1], r[6], r[13]]), [['한국', 'bm-linux', 'base', '바탕']]); assert.deepEqual(e.by('target').map((r) => [r[0], r[1], r[3], r[6]]), [['폴란드', 'bm-linux', 'x1', 'svc']]); assert.equal(e.rows.length, 9);
  assert.deepEqual(e.by('group').find((r) => r[6] === 'gWin').slice(5, 8), ['domain', 'gWin', 'CORP'], '도메인은 제 칸에'); for (const s of [...SECRETS, 'enc$']) assert.equal(JSON.stringify(e).includes(s), false, s);
});

test('E2 법인 · 구분으로 좁혀도 같다 — 그 법인 · 그 바탕의 묶음만', async () => {
  const of = async (o) => (await csv(o)).rows.map((r) => `${r[2]}|${r[1]}|${r[6]}`).sort(); assert.deepEqual(await of({ corp: 'dcc' }), ['group|bm-linux|gAll', 'group|bm-windows|gWin', 'group|idrac|root', 'group|vm-linux|vmroot']); assert.deepEqual(await of({ corp: 'dcb', kind: 'bm-linux' }), ['group|bm-linux|gLinux', 'target|bm-linux|svc']); assert.deepEqual(await of({ kind: 'idrac' }), ['group|idrac|root']);
});

test('E2b 법인 목록에 없는 곳의 묶음도 빠지지 않는다 — 할당에만 남은 법인(손으로 고친 datacenters.json)은 id 그대로', async () => {
  const F = path.join(DIR, 'datacenters.json'); const keep = fs.readFileSync(F); const d = JSON.parse(keep); d.assign.vcX = 'ghost'; fs.writeFileSync(F, JSON.stringify(d, null, 1));
  try { assert.deepEqual((await csv()).by('group').filter((r) => r[4] === 'NO-CORP').map((r) => r[0]), ['ghost']); } finally { fs.writeFileSync(F, keep); V.invalidate(); } assert.deepEqual((await csv()).by('group').filter((r) => r[4] === 'NO-CORP').map((r) => r[0]), ['']);
});

/** 파일을 깨뜨리고(메모리의 것은 버린다 — 재시작 흉내) fn 을 돌린 뒤 되돌린다. */
async function broken(name, reset, fn) {
  const F = path.join(DIR, name); reset(); const keep = fs.existsSync(F) ? fs.readFileSync(F) : null; const had = new Set(fs.readdirSync(DIR)); for (const x of ['-wal', '-shm']) fs.rmSync(F + x, { force: true }); fs.writeFileSync(F, name.endsWith('.db') ? 'SQLite format 3\0 깨진 파일'.repeat(200) : '{"broken": ['); reset(); const { warn, error } = console; console.warn = console.error = () => {};
  try { return await fn(); } finally { Object.assign(console, { warn, error }); reset(); for (const x of ['-wal', '-shm']) fs.rmSync(F + x, { force: true }); for (const f of fs.readdirSync(DIR)) if (!had.has(f) && f.startsWith(name)) fs.rmSync(path.join(DIR, f)); if (keep) fs.writeFileSync(F, keep); else fs.rmSync(F, { force: true }); reset(); V.invalidate(); }
}
const kvReset = () => { VDB._resetVaultDbForTest(); A._resetKvAccountsForTest(); };

test('E3 저장소마다 — 못 읽으면 파일을 주지 않고(503) 무엇을 못 읽었는지 말한다. 감사에 내보냄으로 남지 않고, 되돌리면 다시 내보낸다', async () => {
  assert.equal((await get()).s, 200); const before = exportsLogged().length; assert.equal(before, 1);
  for (const [file, reset] of [['keyvault.db', kvReset], ['ssh-keys.json', () => KS._resetKeyStoreForTest()], ['ssh-access-state.json', () => ST._resetSshAccessStateForTest()], ['datacenters.json', () => {}], ['idrac-scan-ranges.json', () => {}], ['gpu-guest.json', () => {}]]) {
    await broken(file, reset, async () => { const r = await get(); assert.equal(r.s, 503, `${file} → ${r.s} ${r.txt.slice(0, 200)}`); assert.equal(r.j.code, 'registry-unreadable', file); assert.ok(r.j.reason.includes(file), `${file}: ${r.j.reason}`); assert.match(r.j.reason, /파일을 만들지 않았습니다/); assert.equal(/broken|SQLite format/.test(r.txt), false, '파일 조각이 응답에 없다'); });
    assert.equal(exportsLogged().length, before, file); assert.deepEqual([(await csv()).rows.length, (await csv()).unread], [9, []], `${file} 를 되돌린 뒤`);
  }
  await broken('keyvault.db', kvReset, () => broken('ssh-access-state.json', () => ST._resetSshAccessStateForTest(), async () => { const r = await get(); assert.equal(r.s, 503); assert.match(r.j.reason, /keyvault\.db.*ssh-access-state\.json/, '둘 다 못 읽었으면 둘 다 말한다'); }));
});

test('E4 평문 저장 방식(키볼트 꺼짐)은 막지 않는다 · 아직 받지 못한 vCenter 도 막지 않고 어느 법인인지 돌려준다(감사에도 수로 남긴다)', async () => {
  const e = await csv(); assert.deepEqual([...new Set(e.gaps.map((g) => g.corp))].sort(), ['', 'dcb', 'dcc'], JSON.stringify(e.gaps)); assert.deepEqual((await csv({ corp: 'dcb' })).gaps.map((g) => g.corp), ['dcb']); assert.deepEqual((await csv({ corp: 'dcb', kind: 'network' })).gaps, []);
  const r = await get(); assert.equal(r.s, 200, r.txt.slice(0, 300)); assert.match(exportsLogged().at(-1), /gapCorps\\*":3/); for (const s of [...SECRETS, 'enc$']) assert.equal(r.txt.includes(s), false, s);
  VAULT.saveSecretsPolicy({ mode: 'plain' }); try { const p = await get(); assert.equal(p.s, 200, p.txt.slice(0, 200)); assert.match(p.txt, /gLinux/); } finally { VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); V.invalidate(); }
});

test('E5 목록에서 없어진 계정이 걸린 묶음 — 줄은 남고 까닭을 메모에 적는다 · 푼 적 없는 이름을 지어내지 않는다', async () => {
  const gone = acct('gGone', 'Grp#Ex1'); ST.setAssign('vcA', 'windows', { account: gone }); ST.setAssign('vcA', 'all', { account: gone }); const F = path.join(DIR, 'ssh-keys.json'); const keep = fs.readFileSync(F); const d = JSON.parse(keep); d.accounts = d.accounts.filter((a) => a.id !== gone); fs.writeFileSync(F, JSON.stringify(d)); KS._resetKeyStoreForTest();
  try { const x = (await csv()).by('group').filter((r) => r[0] === '한국'); assert.deepEqual(x.map((r) => [r[1], r[5], r[6], r[13]]), [['bm-linux', 'password', 'gLinux', ''], ['bm-linux', '', '', '이 계정이 목록에 없음'], ['bm-windows', '', '', '이 계정이 목록에 없음']], '모든 OS 의 줄은 한 번만'); assert.equal(x.length, (await groupsOnScreen()).filter((g) => g.startsWith('한국')).length); } finally { fs.writeFileSync(F, keep); KS._resetKeyStoreForTest(); for (const l of ['windows', 'all']) ST.setAssign('vcA', l, null); V.invalidate(); }
});

test('E6 서버 1,000대 · 법인 30곳 — 묶음을 법인마다 물어도 5초 안에 끝난다(붙든 시간은 적기만 한다 — 기계 부하에 흔들린다)', async () => {
  for (let i = 0; i < 27; i += 1) { DC.addDatacenter({ id: `big${i}`, name: `법인 ${i}` }); DC.setVcenterDatacenter(`vcBig${i}`, `big${i}`); }
  store.snapshot = { ...store.get(), vcenters: [...store.get().vcenters, ...Array.from({ length: 27 }, (_, i) => ({ id: `vcBig${i}`, name: `VC ${i}`, status: 'connected' }))] };
  const b = BM.applyBmServerBatch(Array.from({ length: 990 }, (_, i) => ({ name: `big${i}`, host: `10.90.${i >> 8}.${i & 255}`, port: 22, username: 'root', mounts: ['/'], enabled: true, vcenterId: `vcBig${i % 27}`, os: 'linux', ...(i % 2 ? { password: `P#${i}` } : {}) }))); assert.equal(b.ok, true, b.reason);
  await csv(); V.invalidate(); let worst = 0; let last = performance.now(); const timer = setInterval(() => { const x = performance.now(); worst = Math.max(worst, x - last); last = x; }, 1); const t0 = performance.now(); const e = await V.buildExport(); const took = performance.now() - t0; clearInterval(timer);
  console.log(`내보내기 1,000대 ${Math.round(took)}ms · 가장 길게 붙든 시간 ${Math.round(worst)}ms · ${e.rows.length}줄`); assert.equal(e.rows.filter((r) => r[2] === 'target').length, 496); assert.ok(took < 5000, `${took}ms`);
});

test('E7 등록부(대상 목록)를 못 읽어도 같은 규칙 — 까닭을 그대로 말한다', async () => {
  await broken('idrac.json', () => {}, async () => { const r = await get(); assert.equal(r.s, 503, r.txt.slice(0, 200)); assert.match(r.j.reason, /idrac\.json/); });
});
