import './_isolateConfig.js';
/**
 * sshAccessOctalHost3141.test.js — v3.141(7차 반증 7E-4 — 재현 · 배포판 v3.140.0 에도 있었다): 자릿수를 맞추려고 0 을 채운 IPv4('10.0.0.012')를 접속하는 쪽은 8진수로 읽는다(10.0.0.10) —
 *   등록 파일의 그런 행이 그대로 저장돼 주기마다 공통 비밀번호가 **다른 서버**로 갔고, 뜻한 서버는 한 번도 수집되지 않았다.
 *  ㉮ 새로 저장하는 주소는 등록부가 거절한다(판정은 pwrotate/seats.js ambiguousHost 하나 — 등록 파일이면 그 행만). 같은 글자로 이미 있는 주소는 막지 않는다(다른 칸의 저장 · 일괄 변경의 저장).
 *  ㉯ 이미 저장된 주소는 두 읽기가 다를 때만 접속하지 않고 까닭을 말한다(판정은 util/ipv4.js octalHost 하나 · 막는 곳은 SSH · Redfish · WinRM 의 입구 셋). 같으면('192.168.001.005') 지금처럼 접속한다.
 *  전각 숫자 · 마침표(‘。’)와 보이지 않는 글자(너비 없는 공백)로 적은 것도 같다(8차 8E-2) — 이름 풀이는 그 글자를 ASCII 로 바꾸고 걷은 **뒤에** 8진수로 읽는다.
 *   접속하지 않은 서버는 계정의 문을 지나지 않는다 — ‘닿지 않음’ 으로 세면 앞쪽 몇 대가 뒤의 멀쩡한 서버를 쉬게 한다(7E-1 과 같은 결함).
 * 등록부는 앞 판이 저장한 꼴(파일)로 심고, 뜻한 서버와 8진수로 읽힌 서버를 루프백에 **둘 다** 띄워 받은 비밀번호를 센다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

Object.assign(process.env, { DATA_SOURCE: 'live', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe', BMSTOR_IO_SAMPLE_SEC: '0' }); delete process.env.CENTRAL_URL;
const DIR = process.env.CONFIG_DIR; const put = (f, o) => fs.writeFileSync(path.join(DIR, f), JSON.stringify(o));
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) put(f, { mode: 'encrypted', level: 1 });
put('bmusage-settings.json', { enabled: true, corps: { vc1: true }, osSsh: true, idracTelemetry: false }); let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const { Server } = (await import('ssh2')).default; const { ed25519Key } = await import('./_sshKeyFixtures.js'); const HOST_KEY = ed25519Key().pem; const PW = 'Shared#Common-1'; const doors = []; const DF = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000000 400000 600000 40% /\n';
/** 루프백 주소 하나의 SSH 서버 — 받은 비밀번호와 붙은 수를 센다. */
async function site(host, port = 0) {
  const b = { host, pw: 0, conns: 0 };
  const srv = new Server({ hostKeys: [HOST_KEY] }, (c) => {
    c.on('error', () => {}); c.on('ready', () => c.on('session', (s) => s().on('exec', (go, _no, info) => { const e = go(); e.write(/^df /.test(String(info.command)) ? DF : 'ok\n'); e.exit(0); e.end(); })));
    c.on('authentication', (x) => { if (x.method !== 'password') return x.reject(['password']); b.pw += 1; return x.password === PW ? x.accept() : x.reject(['password']); });
  });
  const door = net.createServer((s) => { s.on('error', () => {}); s.unref(); b.conns += 1; srv.injectSocket(s); }); await new Promise((r) => { door.listen(port, host, r); }); door.unref(); doors.push(door); b.port = door.address().port; return b;
}
after(() => { for (const d of doors) d.close(); });

/* 앞 판이 저장한 등록부 — 묶음마다 앞쪽 다섯 대가 0 을 채운 주소(8진수로 읽으면 다른 서버), 하나는 두 읽기가 같은 주소, 하나는 보통 주소. shared = 공통 계정에 묶을 것 · own = 같은 비밀번호를 저마다 저장한 것 */
const dec = (h) => h.split('.').map(Number).join('.'); const oct = (h) => h.split('.').map((p) => (p.length > 1 && p[0] === '0' ? parseInt(p, 8) : Number(p))).join('.');
const SEED = []; const twin = new Map();   // 번호 → [뜻한 서버, 8진수로 읽힌 서버]
for (const [k, net3] of [['shared', '127.0.61'], ['own', '127.0.62']]) for (const last of ['010', '011', '012', '013', '014', '005', '99']) {
  const host = `${net3}.${last}`; const id = `${k}${last}`; const want = await site(dec(host)); const other = oct(host) === dec(host) ? null : await site(oct(host), want.port); twin.set(id, [want, other]);
  SEED.push({ id, name: id, host, port: want.port, os: 'linux', username: k === 'own' ? 'monitor' : 'root', password: k === 'own' ? PW : '', mounts: ['/'], enabled: true, vcenterId: 'vc1', groups: [] });
}
/* 전각 · 보이지 않는 글자로 적은 주소: [번호, 적은 글자, 뜻한 서버, 이름 풀이가 읽는 서버] — 마지막 하나는 0 을 채우지 않아 뜻한 서버로 간다 */
const ODD = [['w10', '127。0。63。010', '127.0.63.10', '127.0.63.8'], ['w11', '１２７.0.63.０１１', '127.0.63.11', '127.0.63.9'], ['w12', '127.0．63｡012', '127.0.63.12', '127.0.63.10'], ['w13', '127.0.63.013\u200b', '127.0.63.13', '127.0.63.11'], ['w99', '１２７。0.63.９９', '127.0.63.99', '127.0.63.99']];
for (const [id, host, to, read] of ODD) { const want = await site(to); twin.set(id, [want, read === to ? null : await site(read, want.port)]); SEED.unshift({ id, name: id, host, port: want.port, os: 'linux', username: 'monitor', password: PW, mounts: ['/'], enabled: true, vcenterId: 'vc1', groups: [] }); }
put('bm-storage.json', { servers: SEED });
const IDR = [['TAGA', 'https://10.0.0.010'], ['TAGB', 'https://192.168.001.005'], ['TAGC', 'https://10.0.0.77']].map(([id, host]) => ({ id, name: id, host, username: 'root', password: 'Stored#Idrac-1', serviceTag: id, vcenterId: 'vc1', type: 'idrac', enabled: true, hostNames: [] })); put('idrac.json', { servers: IDR });

const V4 = await import('../src/util/ipv4.js'); const { octalHost, OCTAL_HOST_TEXT, AMBIGUOUS_HOST_TEXT } = V4; const { ambiguousHost } = await import('../src/pwrotate/seats.js');
const BM = await import('../src/bmstor/registry.js'); const I = await import('../src/idrac/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const P = await import('../src/bmstor/poller.js'); const G = await import('../src/sshaccess/accountGate.js'); const ST = await import('../src/sshaccess/state.js');
const { isAuthFailureText } = await import('../src/util/authGuard.js');
const okOf = (r) => { assert.ok(r.ok, JSON.stringify(r)); return r; }; const raw = (id) => BM.bmServerRawOf(id); const zero = () => { for (const l of twin.values()) for (const b of l) if (b) Object.assign(b, { pw: 0, conns: 0 }); };
const got = (id) => twin.get(id).map((b) => (b ? [b.conns, b.pw] : null)); const NONE = [[0, 0], [0, 0]];
const acc = okOf(KS.saveAccount({ name: '공통', kind: 'os', corp: 'vc1', os: 'linux', username: 'monitor', password: PW, features: ['bm-usage', 'bm-storage'] }, { by: 'own' })).account.id;
for (const s of SEED) if (s.id.startsWith('shared')) okOf(BM.setBmServerCredRef(s.id, acc, { expectAddr: addrKey(s.host, s.port, s.username) }));

test('판정표 — 앞자리 0 을 8진수로 읽은 주소가 적은 숫자와 다를 때만 · 이름 · IPv6 · 16진 · 정규형은 아니다. 실제 이름 풀이 · URL 해석과 같은 답이다', async () => {
  const yes = ['10.0.0.012', '010.0.0.5', '10.0.0.08', '10.0.0.019', ' 10.0.0.010 ', '010.5', '10.0.0.0377']; const no = ['10.0.0.12', '192.168.001.005', '10.0.0.00', '0.0.0.0', '10.1', '', null, undefined, 'db010.corp', '10.0.0.012.corp', 'fe80::010', '0x0a.0.0.1', '10.0.0.012:22', '%31%30.0.0.012'];
  for (const h of yes) assert.equal(octalHost(h), true, String(h)); for (const h of no) assert.equal(octalHost(h), false, String(h));
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; }; let differ = 0;
  for (let i = 0; i < 4000; i += 1) {
    const n = [rnd(224), rnd(256), rnd(256), rnd(256)]; const h = n.map((x) => (rnd(3) ? String(x) : String(x).padStart(3, '0'))).join('.'); let url = ''; try { url = new URL(`https://${h}`).hostname; } catch { /* 8 · 9 가 든 칸 — IP 로 읽지 못한다 */ }
    assert.equal(octalHost(h), url !== n.join('.'), h); if (octalHost(h)) { differ += 1; assert.ok(ambiguousHost(h), '새로 저장할 때의 규칙이 더 넓다'); }
    if (i % 40 === 0 && url) assert.equal((await dns.lookup(h)).address, url, `이름 풀이도 URL 과 같은 주소로 읽는다: ${h}`);   // 숫자뿐인 주소라 이름 서버에 묻지 않는다
  }
  assert.ok(differ > 400, `표본이 한쪽에 몰리지 않았다(${differ})`);
  // 8E-2: 적은 글자가 ASCII 가 아니어도 이름 풀이가 읽는 글자로 본다 — 이름 풀이가 숫자로 읽지 않는 글자(아라비아 숫자 · 한 점 리더) · 이름 · IPv6 은 아니다
  for (const [, h, to, read] of ODD) { assert.equal((await dns.lookup(h)).address, read, `이름 풀이의 답: ${h}`); assert.deepEqual([octalHost(h), ambiguousHost(h)], [read !== to, read !== to], h); }
  for (const h of ['10.0.0.0\u00ad12', '\u206010.0.0.012', '10.0.0.0\ufe0f12', '①0.0.0.012', '10.0.0.⁰¹²', '010。5']) assert.deepEqual([octalHost(h), ambiguousHost(h)], [true, true], h);
  for (const h of ['１0.0.0.5', '192。168。1。5\u200b', '10․0․0․012', '١٠.0.0.012', '서버010.corp', '서버010', 'ｄｂ０１０', 'ｆｅ８０：：０１０', '１0.0.0.012：22', '\u200b', '10.0.0.0　12', '가'.repeat(5000)]) assert.deepEqual([octalHost(h), ambiguousHost(h)], [false, false], h.slice(0, 40));
  for (const h of ['１0。7', '192。168。００1。5', '0ｘ0a.0.0.1', '１２３４']) assert.deepEqual([octalHost(h), ambiguousHost(h)], [false, true], h);
  for (const t of [OCTAL_HOST_TEXT, AMBIGUOUS_HOST_TEXT]) { assert.match(t, /앞자리 0/); assert.match(t, /0 을 채우지 않은 네 칸/); assert.doesNotMatch(t, /`|시한|취소|timeout/i); assert.equal(isAuthFailureText(t), false, '인증 실패로 읽히지 않는다'); }
});

test('㉯ 스토리지 수집 — 0 을 채운 서버는 두 서버 어느 쪽에도 붙지 않고 까닭을 말한다 · 그런 서버가 앞에 다섯 대여도 뒤의 서버는 늘 수집한다 · 두 읽기가 같은 주소는 지금처럼 수집한다', async () => {
  G._resetAccountGateForTest();
  for (let round = 1; round <= 2; round += 1) {
    zero(); await P.bmCollectNow('auto'); const L = P.getBmLatest();
    for (const k of ['shared', 'own']) {
      for (const last of ['010', '011', '012', '013', '014']) assert.deepEqual([got(k + last), L.get(k + last)?.ok, L.get(k + last)?.error, !!L.get(k + last)?.authFailed], [NONE, false, OCTAL_HOST_TEXT, false], `${round}번째 주기 ${k}${last}`);
      for (const last of ['005', '99']) { assert.equal(L.get(k + last)?.ok, true, `${round}번째 주기 ${k}${last}: ${L.get(k + last)?.error}`); assert.ok(twin.get(k + last)[0].pw >= 1); }
    }
    for (const id of ['w10', 'w11', 'w12', 'w13']) assert.deepEqual([got(id), L.get(id)?.ok, L.get(id)?.error], [NONE, false, OCTAL_HOST_TEXT], `${round}번째 주기 전각 ${raw(id).host}`); assert.deepEqual([L.get('w99')?.ok, twin.get('w99')[0].pw >= 1], [true, true], '전각이라도 0 을 채우지 않은 주소는 지금처럼 수집한다');
  }
  assert.equal(ST.accountStopFor(acc), null, '공통 계정은 멈추지 않는다'); assert.equal(P.bmstorAuthStopFor(raw('own010'), 'bm-storage'), null, '그 서버도 거부로 적지 않는다');
});

test('㉯ 사용률 수집도 같다 — 0 을 채운 서버가 앞에 다섯 대여도(공통 계정 · 같은 비밀번호를 저마다 저장한 것) 뒤의 서버에는 첫 주기부터 로그인한다', { skip: !sqlite }, async (t) => {
  const PU = await import('../src/bmusage/poller.js'); t.after(() => { PU._setFleetForTest(null); PU._resetForTest(); }); G._resetAccountGateForTest(); PU._resetForTest();
  PU._setFleetForTest(async () => ({ bareMetal: SEED.map((s, i) => ({ serverId: `z-${i}`, name: s.name, serviceTag: `TAGZ${i}`, vcenterId: 'vc1' })), virtualizationHosts: [] })); zero(); await PU.pollBmUsageOnce({ trigger: 'auto' }); const keys = new Map((await PU.currentTargets()).targets.map((x) => [x.name, x.key]));
  for (const k of ['shared', 'own']) { for (const last of ['010', '011', '012', '013', '014']) assert.deepEqual([got(k + last), PU.usageDetailFor(keys.get(k + last)).detail?.osError], [NONE, OCTAL_HOST_TEXT], k + last); for (const last of ['005', '99']) assert.equal(twin.get(k + last)[0].pw, 1, k + last); }
  for (const id of ['w10', 'w11', 'w12', 'w13']) assert.deepEqual([got(id), PU.usageDetailFor(keys.get(id)).detail?.osError], [NONE, OCTAL_HOST_TEXT], id); assert.equal(twin.get('w99')[0].pw, 1);
  assert.equal(PU.collectHealthNow().node.ssh.n, 5, '접속하지 않은 결과는 소요 통계에 들어가지 않는다');
});

test('㉯ 서버 읽기(서버 정보 · 서버 명령)도 같다 — 0 을 채운 서버 넷을 먼저 읽어도 같은 공통 계정의 다음 서버를 읽는다', async () => {
  const { readServer } = await import('../src/sshaccess/readServer.js'); G._resetAccountGateForTest(); zero(); const read = (id) => readServer(id, { feature: 'bm-storage', plan: { linux: { command: 'true', timeoutMs: 5_000 } }, by: 'own' });
  for (const last of ['010', '011', '012', '013']) { const r = await read(`shared${last}`); assert.deepEqual([r.ok, String(r.reason || '').includes(OCTAL_HOST_TEXT), got(`shared${last}`)], [false, true, NONE], `${last}: ${r.reason}`); }
  const r = await read('shared99'); assert.equal(r.ok, true, r.reason); assert.equal(twin.get('shared99')[0].pw, 1);
});

test('㉯ 접속하는 입구 셋 — SSH · Redfish · WinRM 은 접속하기 전에 던진다(어느 길로 불러도 같다) · 주소를 적어 시험하는 화면도 같은 까닭을 말한다', async () => {
  const { withSsh, isSshAuthError } = await import('../src/proxy/sshExec.js'); const { bmcFetch } = await import('../src/idrac/redfish.js'); const { winrmRun } = await import('../src/winrm/client.js');
  const [want, other] = twin.get('own010'); zero(); let ran = 0;
  const thrown = async (p) => { try { await p; } catch (e) { return e; } return null; };
  const ssh = await thrown(withSsh({ host: '127.0.62.010', port: want.port, username: 'monitor', password: PW }, async () => { ran += 1; })); assert.deepEqual([ssh?.message, isSshAuthError(ssh), ran], [OCTAL_HOST_TEXT, false, 0]);
  for (const u of [`https://127.0.62.010:${want.port}/redfish/v1`, `HTTPS://127.0.62.010:${want.port}`]) assert.equal((await thrown(bmcFetch(u)))?.message, OCTAL_HOST_TEXT, u);
  const w = await thrown(winrmRun({ host: '127.0.62.010', port: want.port, username: 'x', password: PW, command: 'hostname' })); assert.deepEqual([w?.message, w?.kind || w?.code], [OCTAL_HOST_TEXT, 'bad-host']);
  for (const h of ['127。0。62。010', '１２７.0.62.０１０', '127.0.62.010\u200b']) assert.deepEqual([(await thrown(withSsh({ host: h, port: want.port, username: 'monitor', password: PW }, async () => { ran += 1; })))?.message, (await thrown(bmcFetch(`https://${h}:${want.port}/redfish/v1`)))?.message, (await thrown(winrmRun({ host: h, port: want.port, username: 'x', password: PW, command: 'hostname' })))?.kind, ran], [OCTAL_HOST_TEXT, OCTAL_HOST_TEXT, 'bad-host', 0], h);   // WinRM 은 ASCII 가 아닌 주소를 전부터 받지 않는다
  assert.deepEqual([want.conns, other.conns], [0, 0], '소켓도 열지 않는다');
  for (const body of [{ id: 'TAGA' }, { host: '10.0.0.010', username: 'root', password: 'x' }]) { const r = await I.testServer(body); assert.deepEqual([r.ok, r.reason], [false, OCTAL_HOST_TEXT]); }
  assert.equal((await withSsh({ host: '127.0.62.005', port: twin.get('own005')[0].port, username: 'monitor', password: PW }, async () => ({ in: true }))).in, true, '두 읽기가 같은 주소는 접속한다');
});

test('㉮ 물리 서버 등록부 — 새로 적는 모호한 주소는 거절하고 고칠 것을 말한다 · 같은 글자로 이미 있는 주소는 다른 칸의 저장도 일괄 변경의 저장도 막지 않는다 · 바로잡으면 저장된다', () => {
  const base = { port: 22, username: 'ops', password: 'x', mounts: ['/'], enabled: true, vcenterId: 'vc1' };
  for (const host of ['10.7.0.012', '010.7.0.5', '192.168.007.007', '10.7', '10.7.0.08', '0x0a070001', '10。7。0。012', '１０.7.0.０12', '10.7.0.012\u200b', '10。7。0。０８']) { const r = BM.saveBmServer({ ...base, name: 'n', host }); assert.deepEqual([r.ok, r.reason], [false, AMBIGUOUS_HOST_TEXT], host); }
  for (const host of ['10.7.0.12', 'db012.corp', '１０。7。0。13', '서버012.corp']) assert.equal(BM.saveBmServer({ ...base, name: 'n', host }).ok, true, host);
  const edit = (id, o) => BM.saveBmServer({ ...raw(id), split: undefined, password: '', ...o });
  assert.equal(edit('own010', { name: '이름만 고침' }).ok, true); assert.deepEqual([raw('own010').name, raw('own010').host, raw('own010').password], ['이름만 고침', '127.0.62.010', PW], '주소를 그대로 둔 저장은 막지 않고 비밀번호도 남는다');
  assert.equal(BM.applyBmServerBatch([{ ...raw('own011'), split: undefined, password: 'Rotated#1' }], { src: 'rotate' }).ok, true); assert.equal(raw('own011').password, 'Rotated#1');
  assert.equal(edit('own012', { host: '127.0.62.015' }).reason, AMBIGUOUS_HOST_TEXT, '다른 모호한 주소로 옮기는 것은 새 주소다'); assert.equal(raw('own012').host, '127.0.62.012');
  assert.equal(edit('own012', { host: '127.0.62.12', password: PW }).ok, true); assert.equal(raw('own012').host, '127.0.62.12');
});

test('㉮ 물리 서버 CSV — 모호한 행만 오류다 · 같은 글자로 이미 있는 주소의 행은 덮어쓰기로 받는다', async () => {
  const { analyzeBmServersImport } = await import('../src/bmstor/csv.js'); const row = (line, host) => ({ _line: line, name: `r${line}`, host, port: 22, username: 'monitor', agent: '', mounts: ['/'], groups: [] });
  const { report, summary } = analyzeBmServersImport([row(2, '10.7.1.5'), row(3, '10.7.1.006'), row(4, '127.0.62.013')], { existingId: (h) => (h === '127.0.62.013' ? 'own013' : ''), validate: BM.bmServerInputIssue, validAgent: () => true });
  assert.deepEqual(report.map((r) => [r.line, r.action, r.reason]), [[2, 'add', null], [3, 'error', AMBIGUOUS_HOST_TEXT], [4, 'overwrite', null]]); assert.deepEqual([summary.add, summary.overwrite, summary.error], [1, 1, 1]);
});

test('㉮ iDRAC 등록부 — 등록 · 수정 · 가져오기 · 전체 교체의 답이 하나다 · 이미 있는 주소는 전체 교체에서도 사라지지 않는다', () => {
  const at = (id) => I.loadRegistry().find((s) => s.id === id)?.host; const one = (id, host, o = {}) => ({ id, name: id, host, username: 'root', password: 'x', vcenterId: 'vc1', ...o });
  for (const host of ['10.0.0.012', 'https://010.0.0.5', 'https://192.168.007.007:8443/', '10.7', '10.0.0.08', '10。0。0。012', 'https://１０.0.0.０12:8443/', '10.0.0.012\u200b']) { assert.deepEqual([I.addServer(one('NEW', host)).reason, I.importServers([one('NEW', host)]).skipped.map((s) => s.reason)], [AMBIGUOUS_HOST_TEXT, [AMBIGUOUS_HOST_TEXT]], host); assert.equal(at('NEW'), undefined); }
  assert.equal(I.updateServer('TAGC', { host: '10.0.0.077' }).reason, AMBIGUOUS_HOST_TEXT); assert.equal(at('TAGC'), 'https://10.0.0.77');
  for (const [id, o] of [['TAGA', { name: '이름만' }], ['TAGA', { host: '10.0.0.010', name: '스킴 없이' }], ['TAGB', { vcenterId: 'vc1' }]]) assert.equal(I.updateServer(id, o).ok, true, JSON.stringify(o)); assert.equal(at('TAGA'), 'https://10.0.0.010');
  const all = I.loadRegistry().map((s) => ({ ...s })); const r = I.importServers(all, 'replace'); assert.deepEqual([r.ok, r.total, r.skipped], [true, all.length, []], '내보낸 목록을 그대로 전체 교체');
  assert.deepEqual([I.idracInputIssue(one('E', '10.0.0.010'), null, '').issue, I.idracInputIssue(one('E', '10.0.0.010'), null, 'https://10.0.0.010/').issue, I.idracInputIssue(one('E', '10.0.0.010'), null, '10.0.0.10').issue], [AMBIGUOUS_HOST_TEXT, null, AMBIGUOUS_HOST_TEXT], '다른 노드에 저장할 행은 그 노드에 이미 있는 주소와 견준다');
});

test('iDRAC 의 같은 장비 판정 — 0 을 채워 접속하지 않게 된 줄이 8진수로 읽힌 다른 장비를 제 것으로 삼지 않는다: 스캔 · 일괄 등록이 그 장비를 새로 등록한다(예전에는 그 줄로 수집되던 장비다)', () => {
  const K = ['https://10.0.0.010', '10.0.0.010:8443', 'http://10.0.0.010', '10.0.0.08', 'https://192.168.001.005', 'https://10.0.0.5/', 'https://10。0。0。010', 'https://１０。0。0。5/'].map(I.endpointKey); assert.deepEqual(K, ['10.0.0.010', '10.0.0.010:8443', '10.0.0.010', '10.0.0.08', '192.168.1.5', '10.0.0.5', '10。0。0。010', '10.0.0.5']);
  assert.equal(I.namedHostIps({ host: 'https://10.0.0.010', hostNames: ['10.0.0.10'] }), null, '이름으로 등록한 줄로도 보지 않는다');
  const same = (host, want) => I.sameHostAs({ host }, want); assert.deepEqual([same('https://10.0.0.8', '10.0.0.010'), same('https://10.0.0.010', '10.0.0.8'), same('https://10.0.0.010', '10.0.0.010/'), same('https://192.168.1.5', '192.168.001.005'), same('https://10.0.0.5', '10.0.0.5:443')], [false, false, true, true, true]);
  I.updateServer('TAGA', { password: 'Rnd#1' }, { pwBy: 'rotate' }); const rows = () => I.loadRegistry().filter((s) => /10\.0\.0\.0?1?[0-9]$/.test(s.host)).map((s) => [s.id, s.host, s.password]);
  const s = I.registerScanned([{ ip: '10.0.0.8', serviceTag: 'OTHER8', hostName: '' }], 'root', 'Range#1'); assert.deepEqual([s.added, s.updated], [1, 0]);
  const b = I.bulkAddByIps({ ips: '10.0.0.8\n10.0.0.9', username: 'root', password: 'Range#2' }); assert.deepEqual([b.added, b.updated, b.rotatedKept || 0], [1, 1, 0]);
  assert.deepEqual(rows(), [['TAGA', 'https://10.0.0.010', 'Rnd#1'], ['10.0.0.8', 'https://10.0.0.8', 'Range#2'], ['10.0.0.9', 'https://10.0.0.9', 'Range#2']]);
});

test('㉮ 등록 파일 — 모호한 행만 거부하고 나머지는 적용한다 · 이미 그 글자로 있는 서버의 행은 받는다 · 엣지로 가는 행은 그 엣지에 배포한 주소와 견준다(중앙에만 있는 주소로는 받지 않는다 — 엣지가 거절하는데 중앙에서 먼저 지운다)', async () => {
  const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const PA = await import('../src/bmusage/onboard/importParse.js'); const A = await import('../src/bmusage/onboard/importAnalyze.js'); const ED = await import('../src/bmusage/onboard/edgeDeploy.js'); const D = await RUN.defaultOnboardDeps();
  okOf(KS.saveAccount({ name: 'idrac-common', kind: 'idrac', corp: '', username: 'root', password: 'Idrac#Common-1' }, { by: 'own' }));
  const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note'; const csv = (rows) => `${[HDR, ...rows.map((o) => HDR.split(',').map((k) => o[k] ?? ({ corp: 'vc1', collect_via: 'central', mounts: '/' })[k] ?? '').join(','))].join('\r\n')}\r\n`;
  const look = async (rows, agent = 'edge-a') => A.analyzeOnboardRows((await PA.parseOnboardFile(Buffer.from(csv(rows)))).rows, RUN.buildOnboardCtx({ D, corps: [{ id: 'vc1', name: 'vc1' }], isEdge: false, myCorps: [], edgeOf: () => ({ agent, online: true }), rttOf: null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx).rows;
  const said = (rows) => rows.map((r) => [r.name, r.action === 'reject' ? r.code : 'ok']); const os = (name, os_host, o = {}) => ({ name, os_host, os_cred: '공통', ...o }); const bmc = (name, idrac_host, o = {}) => ({ name, idrac_host, idrac_cred: 'idrac-common', service_tag: name, ...o });
  const rows = await look([os('good', '10.9.0.12'), os('zero', '10.9.0.013'), os('padded', '192.168.009.009'), bmc('bmcgood', '10.9.1.12'), bmc('bmczero', '10.9.1.013'), os('shared013', '127.0.61.013', { os_port: raw('shared013').port }), bmc('TAGB', '192.168.001.005')]);
  assert.deepEqual(said(rows), [['good', 'ok'], ['zero', 'os-invalid'], ['padded', 'os-invalid'], ['bmcgood', 'ok'], ['bmczero', 'idrac-invalid'], ['shared013', 'ok'], ['TAGB', 'ok']]);
  assert.deepEqual([rows[1].reason, rows[4].reason], [`os_host: ${AMBIGUOUS_HOST_TEXT}`, `idrac_host: ${AMBIGUOUS_HOST_TEXT}`]);
  await RUN.applyOnboard(rows, { D, by: 'own', confirmed: new Set() }); assert.deepEqual([BM.listBmServers().filter((s) => /^(good|zero|padded)$/.test(s.name)).map((s) => s.name), I.loadRegistry().filter((s) => /^bmc/.test(s.name)).map((s) => s.name)], [['good'], ['bmcgood']]);
  // 엣지로 가는 행 — 배포 목록(앞 판이 저장한 것)에 그 글자로 있을 때만
  const viaEdge = { collect_via: 'edge' }; okOf(ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: { name: 'dep', corp: 'vc1', osHost: '10.9.2.012', osPort: 22, osUser: '', osCred: '공통', mounts: ['/'], enabled: true, idracHost: '10.9.3.012', idracCred: 'idrac-common', serviceTag: 'DEP' } }] }, { by: 'own' }));
  const dep = { ...bmc('dep', '10.9.3.012', { service_tag: 'DEP' }), os_host: '10.9.2.012', os_cred: '공통', ...viaEdge };
  assert.deepEqual(said(await look([dep, os('enew', '10.9.2.013', viaEdge), os('eok', '10.9.2.14', viaEdge), os('shared014', '127.0.61.014', { os_port: raw('shared014').port, ...viaEdge }), bmc('TAGB', '192.168.001.005', viaEdge)])), [['dep', 'ok'], ['enew', 'os-invalid'], ['eok', 'ok'], ['shared014', 'os-invalid'], ['TAGB', 'idrac-invalid']]);
  assert.deepEqual(said(await look([dep], 'edge-b')), [['dep', 'os-invalid']], '담당 엣지가 바뀌면 새 엣지에는 새 주소다');
});
