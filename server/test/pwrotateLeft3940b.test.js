// v3.94 — 비밀번호 일괄 변경 '알고 남긴 것' 정리(통로 · 엔진 묶음): 장비당 시한(게스트 · ESXi) · nologin 계정 확인 · Windows 관리자 판정 ·
// 잠긴 계정 메모 · WinRM 검증 경유 · 게스트 전용 폴더 · iDRAC 차단 중 401 · 결과 모름과 거부 가르기.
// ⚠ 실기 없음: Windows 스크립트는 문구만 본다(PowerShell 을 돌리지 못한다) · iDRAC · ESXi · 게스트는 가짜 통로다. Linux 스크립트는 이 기계의 실제 sh · perl 로 돌린다
//   (시스템 계정 · /etc 를 건드리지 않는다 — 임시 passwd · shadow 파일을 인자로 준다).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pwleftb-'));
process.env.CONFIG_DIR = TMP;
delete process.env.DATA_SOURCE;
delete process.env.WINRM_TLS_VERIFY;
delete process.env.TLS_PEER_POLICY;
process.env.SSRF_ALLOW_LOOPBACK = 'true';   // 가짜 서버가 127.0.0.1
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ } });
const HERE = path.dirname(fileURLToPath(import.meta.url));
fs.writeFileSync(path.join(TMP, 'tls-ca-bundle.pem'), fs.readFileSync(path.join(HERE, 'fixtures', 'rvI-tls', 'ca.crt')));
const T = await import('../src/security/tlsTrust.js');
T.loadCaBundle({ force: true });

const Lx = await import('../src/pwrotate/linux.js');
const Win = await import('../src/pwrotate/windows.js');
const Cl = await import('../src/pwrotate/classify.js');
const Sz = await import('../src/pwrotate/sanitize.js');
const X = await import('../src/pwrotate/exec.js');
const G = await import('../src/gpu/guestops.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { createEsxiChannel } = await import('../src/pwrotate/chEsxi.js');
const { createIdracChannel, BLOCK_AFTER } = await import('../src/pwrotate/chIdrac.js');
const { createWinrmChannel } = await import('../src/pwrotate/chWinrm.js');
const { VimSoapClient } = await import('../src/vcenter/soapClient.js');
const { fakeWinrm } = await import('./_fakeWinrm.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const abortIn = (ms) => { const ac = new AbortController(); setTimeout(() => ac.abort(), ms); return ac.signal; };
const hasPerl = spawnSync('sh', ['-c', 'command -v perl']).status === 0;
/** 실제 sh 로 도는 `sh.exec`(linux.js 가 받는 모양) — 표준 입력은 그대로 넘긴다. 보낸 명령을 적어 둔다(값이 명령줄에 없는지 본다). */
const realSh = () => { const cmds = []; return { cmds, async exec(cmd, _t, o = {}) { cmds.push(cmd); const r = spawnSync('sh', ['-c', cmd], { input: o.stdin || '' }); return { code: r.status, stdout: r.stdout.toString(), stderr: r.stderr.toString() }; } }; };
const crypt = (pw, salt) => execFileSync('perl', ['-e', 'print crypt($ARGV[0], $ARGV[1])', pw, salt]).toString();

/* ── 가짜 SSH 통로(엔진 시험용) ── */
function fakeSsh(sv, { probe = {}, verifyHash = null, calls = [] } = {}) {
  return {
    kind: 'ssh',
    async open(t, account, password) {
      calls.push(['open', account]);
      if (sv[account] !== password) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'sudo-nopasswd', accounts: Object.fromEntries(accts.map((a) => [a, sv[a] != null ? 'local' : 'missing'])), uses: {}, shells: {}, ...probe }; },
        async trySudo() { return 'ok'; },
        // 실제 su 와 같다: nologin 셸 계정은 맞는 값이어도 0 이 아닌 끝 코드(인증 실패 문구 없음) → 'error'
        async trySu(a, pw) { calls.push(['su', a]); if (sv._nologin?.has(a)) return sv[a] === pw ? 'error' : 'reject'; return sv[a] === pw ? 'ok' : 'reject'; },
        async trySuDropped(a, pw) { calls.push(['suDropped', a]); if (sv._nologin?.has(a)) return sv[a] === pw ? 'error' : 'reject'; return sv[a] === pw ? 'ok' : 'reject'; },
        ...(verifyHash ? { async verifyHash(p) { calls.push(['hash', p.account, p.escalation]); return verifyHash(p); } } : {}),
        async change(p) {
          calls.push(['change', p.account]);
          if (sv._locked?.has(p.account)) return { ok: false, code: 'account-locked' };
          sv[p.account] = p.newValue;
          return sv._hashChanged ? { ok: true, hashChanged: true } : { ok: true };
        },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { return sv[a] === pw ? 'ok' : 'unknown'; },
  };
}
const linuxTarget = (over = {}) => ({ key: 'x:n1', family: 'linux', tries: [{ account: 'admin', fp: 'fpfpfpfp1', value: 'Adm#Old1' }], probeAccounts: ['admin', 'svc'],
  want: { root: false, login: true, extra: ['svc'] }, plan: { admin: 'Adm#New1', svc: 'Svc#New1' }, opts: { revert: true }, ...over });

/* ═══ ① 장비당 시한 — 게스트 · ESXi ═══ */

/** 가짜 게스트 작업 API — 점검 스크립트는 곧 끝나고, 변경(chpasswd) 스크립트는 끝나지 않는다(hang). */
function guestApi({ hangProbe = false } = {}) {
  const st = { started: [], deleted: [], deletedAfterAbort: 0, states: 0, signals: [] };
  const api = {
    guestManagerRefs: async () => ({ processManager: 'pm-1', fileManager: 'fm-1', authManager: 'am-1' }),
    validateGuestCreds: async () => true,
    startGuestScript: async (c, moref, creds, text, { files }) => {
      const kind = text.includes('chpasswd') ? 'change' : 'probe';
      st.started.push(kind);
      return { pid: kind === 'change' ? '2' : '1', outFile: `/o-${kind}`, errFile: '/e', uploaded: [...files.map((f) => f.path), '/s'], outDir: '/tmp/portal-pwr-0123456789abcdef01234567', made: true };
    },
    guestProcessState: async (c, m, cr, pid) => { st.states += 1; return (pid === '1' && !hangProbe) ? { ended: true, exitCode: 0 } : { ended: false, exitCode: null }; },
    readGuestText: async (c, m, cr, file) => ({ text: file === '/o-probe' ? 'PWR uid=0\nPWR user=root\nPWR esc=root\nPWR acct=root local\nPWR shell=root login\nPWR end\n' : '' }),
    deleteGuestFiles: async (c, m, cr, paths, o) => { st.deleted.push({ paths, dirs: o?.dirs || [], managers: !!o?.managers }); },
  };
  return { st, api };
}
const guestTarget = { key: 'vm:g1', family: 'linux', vcenterId: 'vc', moref: 'vm-1', tries: [{ account: 'root', fp: 'fpfpfpfp1', value: 'Old#1' }], probeAccounts: ['root'], want: { root: true, login: true, extra: [] }, plan: { root: 'New#Val1' }, opts: { revert: true } };

test('① 게스트 통로 — 변경을 보낸 뒤 시한이 지나면 남은 대기를 채우지 않고 "변경 보냄 · 결과 모름" 으로 끝낸다(정리는 시한 뒤에도 보낸다)', async () => {
  const { st, api } = guestApi();
  const seenSignals = [];
  const ch = createGuestChannel({ clientFor: async (id, signal) => { seenSignals.push(signal); return { c: {}, dlHostsOf: () => [] }; }, _api: api, pollMs: 5, runMs: 8000 });
  const signal = abortIn(150);
  const sent = [];
  const t0 = Date.now();
  const r = await runTarget(ch, guestTarget, 'change', { signal, onSent: (a) => { sent.push(a); } });
  const ms = Date.now() - t0;
  assert.ok(ms < 2500, `시한에서 끊긴다(runMs 8초를 채우지 않는다) — ${ms}ms`);
  assert.deepEqual([r.state, r.reason], ['sent', 'timeout'], JSON.stringify(r));
  assert.deepEqual(r.sentAccounts, ['root']); assert.deepEqual(sent, ['root']);
  assert.deepEqual(r.accounts, [], '결과를 모르는 계정을 "변경됨" · "실패" 로 적지 않는다');
  assert.ok(seenSignals.length > 0 && seenSignals.every((s) => s === signal), '통로가 대상 시한 신호를 vCenter 클라이언트까지 넘긴다');
  const last = st.deleted.at(-1);
  assert.ok(last && last.paths.some((p) => /portal-pwr-.*\.in$/.test(p)), '시한 뒤에도 올린 값 파일을 지운다');
  assert.equal(last.managers, true, '정리에 미리 얻은 관리자 참조를 쓴다(조회는 시한에 끊긴다)');
  assert.deepEqual(last.dirs, ['/tmp/portal-pwr-0123456789abcdef01234567']);
  // 정제를 지나도 같은 답
  const clean = Sz.sanitizeResults('change', [r], ['vm:g1']).get('vm:g1');
  assert.deepEqual([clean.state, clean.reason, clean.sentAccounts], ['sent', 'timeout', ['root']]);
});

test('① 게스트 통로 — 변경을 보내기 전에 시한이 지나면 미변경(닿지 못함 · 시한)이고, 변경 스크립트를 시작하지 않는다', async () => {
  const { st, api } = guestApi({ hangProbe: true });
  const ch = createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: api, pollMs: 5, runMs: 8000 });
  const sent = [];
  const t0 = Date.now();
  const r = await runTarget(ch, guestTarget, 'change', { signal: abortIn(120), onSent: (a) => { sent.push(a); } });
  assert.ok(Date.now() - t0 < 2500);
  assert.deepEqual([r.state, r.reason], ['unreachable', 'timeout'], '시한에 끊긴 점검을 "제외 · 내부 오류" 로 적지 않는다');
  assert.deepEqual(st.started, ['probe']); assert.deepEqual(sent, []);
  // 사전 점검도 같다
  const p = await runTarget(createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: guestApi({ hangProbe: true }).api, pollMs: 5, runMs: 8000 }), guestTarget, 'precheck', { signal: abortIn(120) });
  assert.deepEqual([p.state, p.reason], ['unreachable', 'timeout']);
  // 이미 지난 신호 — 아무 호출도 하지 않는다
  const g2 = guestApi();
  const ac = new AbortController(); ac.abort();
  const z = await runTarget(createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: g2.api, pollMs: 5 }), guestTarget, 'change', { signal: ac.signal });
  assert.deepEqual([z.state, z.reason, g2.st.started.length], ['unreachable', 'timeout', 0]);
});

function esxi({ hangUpdate = false, hangProps = false, updateError = null } = {}) {
  const st = { calls: [], signals: [], direct: 0 };
  const clientFor = async (id, signal) => {
    st.signals.push(signal);
    const waitAbort = () => new Promise((_, rej) => { const f = () => rej(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })); if (signal?.aborted) f(); else signal?.addEventListener('abort', f, { once: true }); });
    return { c: {
      async retrieveObjectProps() { st.calls.push('props'); if (hangProps) await waitAbort(); return [{ props: { 'configManager.accountManager': 'ha-localacctmgr', 'runtime.connectionState': 'connected' } }]; },
      async callRaw(xml) { st.calls.push(/<(\w+) xmlns/.exec(xml)?.[1]); if (hangUpdate) await waitAbort(); if (updateError) throw updateError; return '<ok/>'; },
    } };
  };
  return { st, ch: createEsxiChannel({ clientFor, directLogin: async () => { st.direct += 1; } }) };
}
const esxTarget = { key: 'esx:h1', family: 'device', vcenterId: 'vc', moref: 'host-12', host: '10.0.0.9', tries: [{ account: 'root', fp: '', value: 'x' }], probeAccounts: ['root'], want: { root: false, login: true, extra: [] }, plan: { root: 'New#Val1' }, opts: {} };

test('① ESXi 통로 — 계정 변경 호출이 대상 시한에 묶인다: 보낸 뒤 끊기면 결과 모름, 보내기 전이면 미변경', async () => {
  const a = esxi({ hangUpdate: true });
  const signal = abortIn(100);
  const t0 = Date.now();
  const r = await runTarget(a.ch, esxTarget, 'change', { signal });
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(a.st.signals.length > 0 && a.st.signals.every((s) => s === signal), '대상 시한 신호가 vCenter 클라이언트까지 간다');
  assert.deepEqual([r.state, r.reason, r.sentAccounts], ['sent', 'timeout', ['root']], JSON.stringify(r));
  assert.equal(a.st.direct, 0, '시한 뒤에는 새 값 로그인(검증)을 새로 시작하지 않는다');
  // 보내기 전(호스트 조회 중) 시한 — UpdateUser 를 보내지 않는다
  const b = esxi({ hangProps: true });
  const r2 = await runTarget(b.ch, esxTarget, 'change', { signal: abortIn(80) });
  assert.deepEqual([r2.state, r2.reason], ['unreachable', 'timeout']);
  assert.ok(!b.st.calls.includes('UpdateUser'));
  // ⑧ 끊긴 호출의 오류 문구에 password · NoPermission 이 섞여도 '거절(미변경)' 로 넘겨짚지 않는다
  for (const name of ['AbortError', 'TimeoutError']) {
    const c = esxi({ updateError: Object.assign(new Error('request for password change aborted: NoPermission?'), { name }) });
    const o = await c.ch.open(esxTarget, 'root', 'x', {});
    assert.deepEqual(await o.session.change({ account: 'root', newValue: 'N#1' }), { ok: false, unknown: true }, name);
  }
  // 로그인(호스트 조회) 뒤 · 변경 요청 전에 시한이 지났다 — 요청을 보내지 않는다(notStarted = 미변경)
  { const e = esxi(); const ac = new AbortController(); const o = await e.ch.open(esxTarget, 'root', 'x', { signal: ac.signal }); ac.abort();
    await assert.rejects(o.session.change({ account: 'root', newValue: 'N#1' }), (err) => err.notStarted === true); assert.ok(!e.st.calls.includes('UpdateUser')); }
  // 분명한 거절은 그대로 — 오류는 실제 SOAP 클라이언트의 꼴로(v3.141: 종류는 fault 칸에 오고 문구에는 없다. 예전 시험은 문구에 종류 이름을 넣어, 실제 응답에서는 '결과 모름' 이 되는 것을 보지 못했다)
  const d = esxi({ updateError: Object.assign(new Error('SOAP 500: A specified parameter was not correct: '), { fault: 'InvalidArgument' }) });
  assert.deepEqual(await (await d.ch.open(esxTarget, 'root', 'x', {})).session.change({ account: 'root', newValue: 'N#1' }), { ok: false, code: 'policy-reject' });
});

test('① 세션을 함께 쓰는 클라이언트(sessionView) — 새로 로그인하지 않고, 대상 시한이 진행 중인 SOAP 요청을 실제로 끊는다', async (t) => {
  const seen = []; const held = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      const op = /<(\w+) xmlns="urn:vim25">/.exec(b)?.[1] || '?';
      seen.push({ op, cookie: req.headers.cookie || '' });
      if (op === 'Hang') { held.push(res); return; }
      res.writeHead(200, { 'content-type': 'text/xml', ...(op === 'Renew' ? { 'set-cookie': 'vmware_soap_session=renewed; Path=/' } : {}) }); res.end('<ok/>');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { for (const r of held) { try { r.destroy(); } catch { /* */ } } srv.closeAllConnections?.(); srv.close(); });
  const base = new VimSoapClient({ host: `http://127.0.0.1:${srv.address().port}`, timeoutMs: 20_000 });
  base.cookie = 'vmware_soap_session=abc'; base.sc = { guestOperationsManager: 'gom' };
  assert.equal(X.sessionView(base, null, VimSoapClient), base, '신호가 없으면 원본 그대로');
  const ac = new AbortController();
  const v = X.sessionView(base, ac.signal, VimSoapClient);
  assert.notEqual(v, base); assert.equal(v.sc.guestOperationsManager, 'gom');
  await v.callRaw('<Ping xmlns="urn:vim25"></Ping>');
  assert.deepEqual(seen.at(-1), { op: 'Ping', cookie: 'vmware_soap_session=abc' }, '같은 세션 쿠키로 호출한다(로그인 없음)');
  // 진행 중인 요청이 끊긴다
  const t0 = Date.now();
  const hang = v.callRaw('<Hang xmlns="urn:vim25"></Hang>').then(() => 'done', (e) => `cut:${e?.name || ''}`);
  setTimeout(() => ac.abort(), 80);
  const got = await Promise.race([hang, sleep(3000).then(() => 'still-waiting')]);
  assert.match(got, /^cut:/, `시한에 실제로 끊긴다 — ${got}`);
  assert.ok(Date.now() - t0 < 2500);
  // 원본(묶음의 세션)은 그대로 쓸 수 있고, 시한 뒤의 정리 호출(ignoreExternal)은 나간다
  await base.callRaw('<Ping xmlns="urn:vim25"></Ping>');
  await v.callRaw('<Cleanup xmlns="urn:vim25"></Cleanup>', { ignoreExternal: true, timeoutMs: 5000 });
  assert.equal(seen.at(-1).op, 'Cleanup');
  await assert.rejects(v.callRaw('<Ping xmlns="urn:vim25"></Ping>'), '시한이 지난 대상의 새 호출은 나가지 않는다');
  // 쿠키가 바뀌면 원본도 바뀐다 · 로그아웃 전 뒷일은 원본이 쥔다 · 이 클라이언트의 logout 은 묶음 세션을 끊지 않는다
  const v2 = X.sessionView(base, new AbortController().signal, VimSoapClient);
  await v2.callRaw('<Renew xmlns="urn:vim25"></Renew>');
  assert.equal(base.cookie, 'vmware_soap_session=renewed');
  let release; v2.holdLogout(new Promise((r) => { release = r; }));
  assert.equal(base.heldCount(), 1); release(); await sleep(5); assert.equal(base.heldCount(), 0);
  const n = seen.length; await v2.logout(); assert.equal(seen.length, n);
});

/* ═══ ② nologin 셸 계정 ═══ */

test('② 사전 점검이 로그인 셸 종류를 읽는다 — 실제 sh 로(읽기만 한다)', () => {
  const pw = path.join(TMP, 'passwd.t');
  fs.writeFileSync(pw, 'root:x:0:0:root:/root:/bin/bash\nsvc:x:990:990::/var/lib/svc:/sbin/nologin\nfal:x:991:991::/:/bin/false\nusn:x:992:992::/:/usr/sbin/nologin\nemp:x:993:993::/home/emp:\napp:x:994:994::/home/app:/bin/sh\n');
  const before = fs.readFileSync(pw, 'utf8');
  const script = Lx.probeScript(['root', 'svc', 'fal', 'usn', 'emp', 'app', 'ghost'], pw);
  const r = spawnSync('sh', ['-c', script]);
  const p = Lx.parseProbe(r.stdout.toString());
  assert.ok(p, r.stdout.toString() + r.stderr.toString());
  assert.deepEqual(p.shells, { root: 'login', svc: 'nologin', fal: 'nologin', usn: 'nologin', emp: 'login', app: 'login', ghost: 'unknown' });
  assert.equal(fs.readFileSync(pw, 'utf8'), before, '점검은 아무것도 바꾸지 않는다');
  // 못 읽는 파일이면 모름(로그인 가능하다고 넘겨짚지 않는다)
  assert.equal(Lx.parseProbe(spawnSync('sh', ['-c', Lx.probeScript(['svc'], path.join(TMP, 'none'))]).stdout.toString()).shells.svc, 'unknown');
  // 기본 경로(/etc/passwd)로도 돈다 — 이 기계의 실제 계정을 읽기만 한다
  const real = Lx.parseProbe(spawnSync('sh', ['-c', Lx.probeScript(['root'])]).stdout.toString());
  assert.ok(['login', 'nologin'].includes(real.shells.root));
  assert.throws(() => Lx.probeScript(['root'], "/etc/passwd; id"), '파일 경로는 정해진 글자만');
  // 바꾸는 명령이 없다
  assert.ok(!/chpasswd|passwd -|usermod|useradd|userdel|\brm\b|>\s*\/etc/.test(script.replace(/2>\/dev\/null|>\/dev\/null/g, '')));
  // 예전 출력(셸 줄 없음)도 그대로 읽는다
  assert.deepEqual(Lx.parseProbe('PWR uid=0\nPWR esc=root\nPWR end\n').shells, {});
});

test('② 해시 대조(hashCheckSh · verifyHash) — 값은 표준 입력으로만, 실제 sh · perl 로 맞음 · 틀림 · 판정 못 함을 가른다', { skip: !hasPerl && 'perl 없음' }, async () => {
  const sh6 = crypt('Svc#New1 $x`"\\', '$6$abcdefgh$');
  const shadow = path.join(TMP, 'shadow.h');
  fs.writeFileSync(shadow, `svc:${sh6}:19000:0:99999:7:::\nlk:!${sh6}:1\nst:*:1\nnp::1\nbb:!!:1\n`);
  const before = fs.readFileSync(shadow, 'utf8');
  const value = 'Svc#New1 $x`"\\';
  assert.ok(!Lx.hashCheckSh('svc', shadow).includes("'"), '작은따옴표가 없어야 sh -c · su -c 안에 그대로 들어간다');
  assert.throws(() => Lx.hashCheckSh("a'; id; '")); assert.throws(() => Lx.hashCheckSh('svc', '/etc/shadow; id'));
  const sh = realSh();
  assert.equal(await Lx.verifyHash(sh, { escalation: 'root', account: 'svc', value }, shadow), 'ok');
  assert.equal(await Lx.verifyHash(sh, { escalation: 'root', account: 'svc', value: 'Wrong#1' }, shadow), 'reject');
  for (const a of ['lk', 'st', 'np', 'bb', 'ghost']) assert.equal(await Lx.verifyHash(sh, { escalation: 'root', account: a, value }, shadow), 'unknown', `${a} — 잠김 · 빈 칸 · 없음은 '틀림' 이 아니다`);
  assert.equal(await Lx.verifyHash(sh, { escalation: 'root', account: 'svc', value }, path.join(TMP, 'none')), 'unknown', '파일을 못 읽으면 모름');
  assert.equal(await Lx.verifyHash(sh, { escalation: 'nope', account: 'svc', value }, shadow), 'unknown');
  assert.ok(sh.cmds.length >= 7 && sh.cmds.every((c) => !c.includes('Svc#New1') && !c.includes('Wrong#1') && !c.includes(sh6)), '값도 해시도 명령줄에 없다');
  assert.equal(fs.readFileSync(shadow, 'utf8'), before, '대조는 아무것도 바꾸지 않는다');
  await assert.rejects(Lx.verifyHash(sh, { escalation: 'root', account: 'svc', value: 'a\nb' }, shadow), '줄바꿈이 든 값은 보내지 않는다');
  // 승격 방식마다: 승격 비밀번호가 첫 줄, 값이 그 다음 줄 — 명령줄에는 없다
  for (const [esc, first] of [['sudo', 'L#1'], ['su', 'R#1']]) {
    let got = null;
    const r = await Lx.verifyHash({ exec: async (cmd, _t, o) => { got = { cmd, stdin: o.stdin }; return { code: 0, stdout: 'PWR hash=match\n', stderr: '' }; } }, { escalation: esc, loginPw: 'L#1', rootPw: 'R#1', account: 'svc', value: 'V#1' });
    assert.equal(r, 'ok'); assert.equal(got.stdin, `${first}\nPWR\nV#1\n`, '승격 값 · 확인 줄(v3.141 반증 A-14) · 값'); assert.ok(!got.cmd.includes('V#1') && !got.cmd.includes(first), esc);
  }
  // 끝 표지가 없으면(승격 실패 · 끊김) 모름
  assert.equal(await Lx.verifyHash({ exec: async () => ({ code: 1, stdout: '', stderr: 'sudo: a password is required' }) }, { escalation: 'sudo-nopasswd', account: 'svc', value: 'V#1' }), 'unknown');
});

test('② 변경 명령이 "이 명령이 해시를 바꿨다" 는 표지를 남긴다 — 실제 sh 로(끝 코드 · 잠금 확인은 그대로)', async () => {
  const shadow = path.join(TMP, 'shadow.c');
  const inner = Lx.rootChangeSh('svc', shadow);
  assert.ok(!inner.includes("'")); assert.match(inner, /chpasswd$/, '마지막 명령은 그대로 chpasswd(끝 코드가 그대로 나온다)');
  const marks = (s) => s.split('\n').filter(Boolean).join('|');   // 표지는 새 줄에서 시작한다(v3.141 — 시작 파일이 줄바꿈 없이 찍은 글 뒤에 붙지 않게)
  const run = (as) => { fs.writeFileSync(shadow, 'svc:$6$aaaa$hhhh:1\nlk:!$6$aaaa$hhhh:1\n'); const r = spawnSync('sh', ['-c', `sh -c '${as}'`], { input: 'svc:x\n' }); return [marks(r.stdout.toString()), r.status]; };
  assert.deepEqual(run(inner.replace(/chpasswd$/, `sed -i s/aaaa/zzzz/ ${shadow}`)), ['PWR go|PWR rc=0|PWR hash=changed', 0], '바꿨으면 표지');
  assert.deepEqual(run(inner.replace(/chpasswd$/, 'true')), ['PWR go|PWR rc=0|PWR hash=same', 0], '끝 코드 0 이어도 해시가 그대로면 그렇게 말한다');
  assert.deepEqual(run(inner.replace(/chpasswd$/, `sed -i s/aaaa/zzzz/ ${shadow}; false`)), ['PWR go|PWR rc=1|PWR hash=changed', 1], '실패라는데 바뀌었으면 그대로 알린다 · 끝 코드 그대로');
  assert.deepEqual(run(Lx.rootChangeSh('lk', shadow).replace(/chpasswd$/, 'echo WOULD-CHANGE')), ['PWR locked', 3], '잠긴 계정은 예전처럼 건드리지 않는다');
  // changeLinux 는 표지로만 판정한다(v3.141) — 해시가 바뀐 것을 봤으면 싣고, 못 봤으면 싣지 않는다. 표지가 아예 없으면 결과 모름이다('바뀌지 않음' 도 '바뀜' 도 아니다)
  const mk = (stdout) => ({ exec: async () => ({ code: 0, stdout, stderr: '' }) });
  assert.deepEqual(await Lx.changeLinux(mk('\nPWR go\nPWR rc=0\nPWR hash=changed\n'), { escalation: 'root', account: 'svc', newValue: 'N#1' }), { ok: true, hashChanged: true });
  assert.deepEqual(await Lx.changeLinux(mk('\nPWR go\nPWR rc=0\nPWR hash=unknown\n'), { escalation: 'root', account: 'svc', newValue: 'N#1' }), { ok: true });
  assert.deepEqual(await Lx.changeLinux(mk('\nPWR go\nPWR rc=0\nPWR hash=same\n'), { escalation: 'root', account: 'svc', newValue: 'N#1' }), { ok: false, code: 'change-error' }, '성공이라는데 해시가 그대로다');
  assert.deepEqual(await Lx.changeLinux(mk(''), { escalation: 'root', account: 'svc', newValue: 'N#1' }), { ok: false, unknown: true });
});

test('② 엔진 — nologin 계정은 su 대신 해시 대조로 확인하고, 무엇으로 확인했는지 사유에 남긴다(검증 대기로 남지 않는다)', async () => {
  const mkSv = (extra = {}) => ({ admin: 'Adm#Old1', svc: 'Svc#Old1', _nologin: new Set(['svc']), ...extra });
  const shells = { admin: 'login', svc: 'nologin' };
  // 해시가 같다 → 변경됨 · 사유 nologin-hash
  let calls = []; let sv = mkSv();
  let r = await runTarget(fakeSsh(sv, { probe: { shells }, verifyHash: async (p) => (sv[p.account] === p.value ? 'ok' : 'reject'), calls }), linuxTarget(), 'change', {});
  assert.equal(r.state, 'changed', JSON.stringify(r));
  assert.deepEqual(r.accounts.map((a) => [a.account, a.state, a.reason]), [['svc', 'changed', 'nologin-hash'], ['admin', 'changed', '']]);
  assert.equal(r.reason, 'nologin-hash');
  assert.ok(calls.some((c) => c[0] === 'hash' && c[1] === 'svc' && c[2] === 'sudo-nopasswd')); assert.ok(!calls.some((c) => c[0] === 'su' && c[1] === 'svc'), 'nologin 계정에 su 를 넣지 않는다');
  // 대조 도구가 없다(모름) + 변경 명령이 해시를 바꿨다 → 변경됨 · 사유 nologin-changed(값은 확인하지 못했다고 밝힌다)
  sv = mkSv({ _hashChanged: true });
  r = await runTarget(fakeSsh(sv, { probe: { shells }, verifyHash: async () => 'unknown' }), linuxTarget(), 'change', {});
  assert.deepEqual([r.state, r.reason, r.accounts[0].reason], ['changed', 'nologin-changed', 'nologin-changed'], JSON.stringify(r));
  assert.match(Cl.reasonText('nologin-changed'), /확인하지 못함/); assert.match(Cl.reasonText('nologin-hash'), /해시/);
  // 대조도 못 하고 해시가 바뀐 표지도 없다 → 검증됨이라고 하지 않는다(검증 대기)
  sv = mkSv();
  r = await runTarget(fakeSsh(sv, { probe: { shells }, verifyHash: async () => 'unknown' }), linuxTarget(), 'change', {});
  assert.deepEqual([r.state, r.accounts[0].state], ['verify-pending', 'verify-pending'], JSON.stringify(r));
  // 해시가 다르다 → 확인 필요(해시가 바뀐 표지가 있어도 '변경됨' 으로 덮지 않는다)
  sv = mkSv({ _hashChanged: true });
  r = await runTarget(fakeSsh(sv, { probe: { shells }, verifyHash: async () => 'reject' }), linuxTarget({ opts: { revert: false } }), 'change', {});
  assert.deepEqual([r.state, r.accounts[0].state, r.accounts[0].reason], ['check', 'check', 'verify-reject'], JSON.stringify(r));
  // 로그인할 수 있는 계정도 해시 대조가 먼저다(v3.141 — su 는 막아 둔 서버가 많고, 틀리면 실패 횟수를 쌓는다). 사유는 남기지 않는다. 대조를 못 하면 예전대로 su
  calls = []; sv = { admin: 'Adm#Old1', svc: 'Svc#Old1' };
  r = await runTarget(fakeSsh(sv, { probe: { shells: { admin: 'login', svc: 'login' } }, verifyHash: async () => 'ok', calls }), linuxTarget(), 'change', {});
  assert.equal(r.state, 'changed'); assert.equal(r.reason, ''); assert.ok(calls.some((c) => c[0] === 'hash' && c[1] === 'svc')); assert.ok(!calls.some((c) => c[0] === 'su'), '인증에 넣지 않는다');
  assert.deepEqual(r.accounts.map((a) => [a.account, a.noAuth === true]), [['svc', true], ['admin', false]], '무엇으로 확인했는지 싣는다(인증이 아니면 시도 기록에 넣지 않는다)');
  calls = []; sv = { admin: 'Adm#Old1', svc: 'Svc#Old1' };
  r = await runTarget(fakeSsh(sv, { probe: { shells: { admin: 'login', svc: 'login' } }, verifyHash: async () => 'unknown', calls }), linuxTarget(), 'change', {});
  assert.equal(r.state, 'changed'); assert.ok(calls.some((c) => c[0] === 'su' && c[1] === 'svc'));
  // 정제: 사유가 엣지 회신에서도 살아남는다
  sv = mkSv();
  r = await runTarget(fakeSsh(sv, { probe: { shells }, verifyHash: async () => 'ok' }), linuxTarget(), 'change', {});
  const clean = Sz.sanitizeResults('change', [r], ['x:n1']).get('x:n1');
  assert.deepEqual([clean.state, clean.reason, clean.accounts[0].reason], ['changed', 'nologin-hash', 'nologin-hash']);
});

test('② 검증 단계(verifyTarget) — 로그인 계정이 아닌 계정은 경유 세션에서 해시 대조로 확정한다(nologin 도 · su 로 실패를 쌓지 않는다)', async () => {
  const sv = { admin: 'Adm#Cur1', svc: 'Svc#New1', app: 'App#New1', _nologin: new Set(['svc']) };
  const calls = [];
  const ch = fakeSsh(sv, { probe: { shells: { admin: 'login', svc: 'nologin', app: 'login' } }, verifyHash: async (p) => (sv[p.account] === p.value ? 'ok' : 'reject'), calls });
  const base = { key: 'x:n1', family: 'linux', via: { account: 'admin', value: 'Adm#Cur1' } };
  let v = await verifyTarget(ch, { ...base, verify: [{ account: 'svc', value: 'Svc#New1', direct: false }, { account: 'app', value: 'App#New1', direct: false }] }, {});
  assert.equal(v.state, 'changed', JSON.stringify(v));
  assert.deepEqual(calls.filter((c) => c[0] === 'hash'), [['hash', 'svc', 'sudo-nopasswd'], ['hash', 'app', 'sudo-nopasswd']], '계정마다 한 번'); assert.equal(calls.some((c) => c[0] === 'su'), false);
  // 값이 달라도 인증에 넣지 않는다 — 거부는 해시로 안다(v3.141 — 예전에는 su 가 먼저 거부돼 그 계정의 실패가 쌓였다)
  calls.length = 0;
  v = await verifyTarget(ch, { ...base, verify: [{ account: 'svc', value: 'Wrong#1', direct: false }] }, {});
  assert.equal(v.state, 'check'); assert.deepEqual(v.accounts, [{ account: 'svc', login: 'reject', state: 'check', noAuth: true }]); assert.equal(calls.some((c) => c[0] === 'su'), false);
  // 해시 대조를 못 하는 통로(예전 엣지 · 데모)는 예전대로 검증 대기
  v = await verifyTarget(fakeSsh(sv, { probe: { shells: { svc: 'nologin' } } }), { ...base, verify: [{ account: 'svc', value: 'Svc#New1', direct: false }] }, {});
  assert.equal(v.state, 'verify-pending');
});

/* ═══ ③ Windows 관리자 판정 ═══ */

test('③ Windows 점검 스크립트 — 관리자 판정은 켜진 그룹(IsInRole)으로, whoami 문구 대조가 아니다 · 바꾸는 명령이 없다(실기 미확인 — 문구만 본다)', async () => {
  const s = Win.winProbeScript(['Administrator', 'opsadmin']);
  assert.ok(!/whoami/i.test(s), 'whoami /groups 는 UAC 로 걸러진(deny-only) 그룹도 보여 준다');
  assert.match(s, /WindowsPrincipal\(\$wi\)/); assert.match(s, /\.IsInRole\(\$as\)/); assert.match(s, /SecurityIdentifier\('S-1-5-32-544'\)/);
  assert.ok(!/-match 'S-1-5-32-544'/.test(s), '출력 문구에서 SID 를 찾는 판정이 남아 있지 않다');
  assert.ok(!/\b(Set|New|Remove|Add|Enable|Disable|Rename|Clear|Stop|Start|Restart)-(?!Object\b)[A-Za-z]+|net(\.exe)? +(user|localgroup)|SetPassword|ChangePassword|SetInfo|reg(\.exe)? +add|Out-File|>\s*[A-Za-z]:/i.test(s), '점검은 아무것도 바꾸지 않는다');
  // 판정을 못 하면 줄을 내지 않는다 → 모름(관리자라고도 아니라고도 하지 않는다) → 엔진은 바꾸지 않는다
  const noAdmin = Win.parseWinProbe('PWR user=ops\nPWR session=local\nPWR ptype=ServerNT\nPWR acct=ops local\nPWR end\n');
  assert.equal(noAdmin.isAdmin, null);
  assert.equal(Win.parseWinProbe('PWR admin=1\nPWR end\n').isAdmin, true); assert.equal(Win.parseWinProbe('PWR admin=0\nPWR end\n').isAdmin, false);
  // 도메인 계정으로 들어온 세션 — 적은 이름의 대소문자가 달라도 그 계정은 디렉터리의 것이다(같은 이름의 로컬 계정을 바꾸지 않는다 · v3.141)
  const dom = (user, name) => Win.parseWinProbe(`PWR user=${user}\nPWR session=domain\nPWR acct=${name} local\nPWR acct=ops local\nPWR end\n`).accounts;
  assert.deepEqual([dom('Administrator', 'administrator'), dom('Administrator', 'Administrator')], [{ administrator: 'directory', ops: 'local' }, { Administrator: 'directory', ops: 'local' }]);
  let changed = 0;
  const ch = { kind: 'winrm', async open() { return { login: 'ok', session: { persistent: false, family: 'windows', probe: async () => noAdmin, change: async () => { changed += 1; return { ok: true }; }, async close() {} } }; }, async validate() { return 'ok'; } };
  const r = await runTarget(ch, { key: 'bm:w0', family: 'windows', tries: [{ account: 'ops', fp: 'fpfpfpfp1', value: 'x' }], probeAccounts: ['ops'], want: { login: true, extra: [] }, plan: { ops: 'N#1' }, opts: {} }, 'change', {});
  assert.deepEqual([r.state, r.reason, changed], ['unreachable', 'unknown-admin', 0], '읽지 못한 것이지 바꿀 수 없는 서버가 아니다(v3.141) — 바꾸지 않은 채 다시 대기로 돌릴 수 있다');
});

/* ═══ ④ 잠긴 계정을 건너뛴 서버 ═══ */

test('④ 잠긴 계정을 건너뛴 서버 — "변경됨" 에 사유(잠긴 계정)와 건너뛴 계정 이름이 실리고, 정제를 지나도 남는다(값 없음)', async () => {
  const sv = { admin: 'Adm#Old1', root: 'x', _locked: new Set(['root']) };
  const r = await runTarget(fakeSsh(sv), { key: 'x:lk', family: 'linux', tries: [{ account: 'admin', fp: 'fpfpfpfp1', value: 'Adm#Old1' }], probeAccounts: ['admin', 'root'], want: { root: true, login: true, extra: [] }, plan: { root: 'Root#New1', admin: 'Adm#New1' }, opts: {} }, 'change', {});
  assert.deepEqual([r.state, r.reason], ['changed', 'account-locked'], JSON.stringify(r));
  assert.deepEqual(r.survey.skippedAccounts, [{ account: 'root', why: 'account-locked' }]);
  assert.deepEqual(r.survey.accounts, ['admin']);
  assert.deepEqual(r.accounts.map((a) => [a.account, a.state]), [['admin', 'changed']], '건너뛴 계정은 계정 결과에 없다 — 러너가 그 계정의 "보냄" 표시를 지운다');
  const clean = Sz.sanitizeResults('change', [r], ['x:lk']).get('x:lk');
  assert.deepEqual([clean.state, clean.reason], ['changed', 'account-locked']);
  assert.deepEqual(clean.survey.skippedAccounts, [{ account: 'root', why: 'account-locked' }], '러너가 이 목록으로 메모를 쓰고 예정 값을 정리할 수 있다');
  assert.ok(Cl.reasonText('account-locked'));
  assert.ok(!JSON.stringify(clean).includes('Root#New1') && !JSON.stringify(clean).includes('Adm#New1'), '값은 어디에도 없다');
});

/* ═══ ⑤ Windows 검증 — 로그인 계정이 아닌 계정 ═══ */

test('⑤ WinRM 검증(verifyTarget) — 로그인 계정이 아닌 계정은 경유 로그인 안에서 확인한다(그 계정으로 WinRM 로그인을 시도하지 않는다)', async (t) => {
  const unb64 = (x) => Buffer.from(x, 'base64').toString('utf8');
  const accounts = { administrator: 'Adm-Cur#2026', opsadmin: 'Ops-New#22xY' };
  const handler = (cmd) => {
    const i = (cmd.args || []).indexOf('-EncodedCommand');
    const script = i >= 0 ? Buffer.from(cmd.args[i + 1], 'base64').toString('utf16le') : '';
    if (script.includes('PWR hello')) return 'PWR hello\r\n';
    const va = /ValidateCredentials\('([A-Za-z0-9._-]+)'/.exec(script)?.[1];
    const lines = cmd.stdin == null ? [] : cmd.stdin.split('\r\n').filter(Boolean).map(unb64);
    if (va) return `PWR valid=${accounts[va.toLowerCase()] === lines[0] ? 1 : 0}\r\nPWR end\r\n`;
    return '';
  };
  const W = await fakeWinrm({ accounts, handler });
  t.after(() => W.close());
  const base = { key: 'bm:w1', channel: 'winrm', family: 'windows', host: '127.0.0.1', port: W.port, via: { account: 'Administrator', value: 'Adm-Cur#2026' } };
  const ch = createWinrmChannel();
  assert.equal(ch.validateNeedsLogin, true);
  let v = await verifyTarget(ch, { ...base, verify: [{ account: 'opsadmin', value: 'Ops-New#22xY', direct: false }] }, {});
  assert.equal(v.state, 'changed', JSON.stringify(v));
  assert.ok(W.st.commands.length >= 2 && W.st.commands.every((c) => c.user === 'Administrator'), `모든 호출이 경유(로그인) 계정으로 — ${W.st.commands.map((c) => c.user)}`);
  assert.ok(W.st.auths.every((a) => a === 'ok'), '거부된 인증이 없다');
  assert.ok(W.st.commands.every((c) => !JSON.stringify(c.args).includes('Ops-New#22xY')), '값은 명령줄에 없다');
  // 값이 다르면 '틀림' 으로 단정하지 않는다(모름 = 검증 대기 — 스크립트를 실기에서 확인하지 못했다)
  v = await verifyTarget(createWinrmChannel(), { ...base, verify: [{ account: 'opsadmin', value: 'Wrong#1', direct: false }] }, {});
  assert.equal(v.state, 'verify-pending');
  // 경유 계정이 안 열리면 그 계정으로 직접 로그인해 보지 않는다 — 검증 대기(그 계정의 거부가 아니다)
  const n = W.st.commands.length;
  v = await verifyTarget(createWinrmChannel(), { ...base, via: { account: 'Administrator', value: 'Bad#Via1' }, verify: [{ account: 'opsadmin', value: 'Ops-New#22xY', direct: false }] }, {});
  assert.equal(v.state, 'verify-pending'); assert.equal(W.st.commands.length, n, '명령이 하나도 돌지 않았다');
  assert.ok(!W.st.commands.some((c) => c.user === 'opsadmin'));
  // 경유 계정이 없을 때만 직접(예전 동작)
  v = await verifyTarget(createWinrmChannel(), { ...base, via: null, verify: [{ account: 'opsadmin', value: 'Ops-New#22xY', direct: false }] }, {});
  assert.equal(v.state, 'changed'); assert.ok(W.st.commands.some((c) => c.user === 'opsadmin'));
});

/* ═══ ⑥ 게스트 임시 파일 — 전용 폴더 규약 ═══ */

/** 가짜 SOAP 클라이언트 + 파일 올리기를 받는 HTTP 서버. */
async function fakeGuestVc(t, { mkdir = 'ok' } = {}) {
  const calls = []; const puts = [];
  const srv = http.createServer((req, res) => { let n = 0; req.on('data', (c) => { n += c.length; }); req.on('end', () => { puts.push({ url: req.url, n }); res.writeHead(200); res.end(); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections?.(); srv.close(); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const c = {
    vc: { host: base }, sc: { guestOperationsManager: 'gom' }, signal: null,
    async retrieveObjectProps() { return [{ props: { processManager: 'pm-1', fileManager: 'fm-1', authManager: 'am-1' } }]; },
    async callRaw(xml, o) {
      const op = /<(\w+) xmlns="urn:vim25">/.exec(xml)?.[1];
      calls.push({ op, xml, o });
      if (op === 'InitiateFileTransferToGuest') return `<returnval>${base}/guestFile?id=${calls.length}</returnval>`;
      if (op === 'MakeDirectoryInGuest') { if (mkdir === 'exists') throw Object.assign(new Error('FileAlreadyExists'), { fault: 'FileAlreadyExists' }); if (mkdir === 'unsupported') throw new Error('NotSupported'); return '<ok/>'; }
      if (op === 'StartProgramInGuest') return '<returnval>4242</returnval>';
      return '<ok/>';
    },
  };
  return { c, calls, puts };
}
const unxml = (s) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

test('⑥ 게스트 통로의 출력은 /tmp 에 직접 두지 않는다 — 전용 폴더를 먼저 만들고 실행 줄은 확인만 한다(v3.78 규약)', async (t) => {
  const creds = { username: 'root', password: 'Old#1' };
  const files = [{ path: '/tmp/portal-pwr-aabbccddeeff001122.in', content: 'root:New#Val1\n', perm: 0o600 }];
  const A = await fakeGuestVc(t);
  const st = await G.startGuestScript(A.c, 'vm-1', creds, '#!/bin/sh\necho hi\n', { files });
  assert.match(st.outDir, /^\/tmp\/portal-pwr-[0-9a-f]{24}$/); assert.equal(st.made, true);
  assert.equal(st.outFile, `${st.outDir}/cmd.out`); assert.equal(st.errFile, `${st.outDir}/cmd.err`);
  const ops = A.calls.map((x) => x.op);
  assert.ok(ops.indexOf('MakeDirectoryInGuest') > 0 && ops.indexOf('MakeDirectoryInGuest') < ops.indexOf('StartProgramInGuest'), '폴더는 시작(이름이 명령줄로 보이는 때) 전에 만든다');
  assert.ok(A.calls.find((x) => x.op === 'MakeDirectoryInGuest').xml.includes(`<directoryPath>${st.outDir}</directoryPath>`));
  const args = unxml(/<arguments>([^<]*)<\/arguments>/.exec(A.calls.find((x) => x.op === 'StartProgramInGuest').xml)[1]);
  assert.ok(args.includes(`[ -O ${st.outDir} ]`) && args.includes(`|| exit ${G.OUT_BLOCKED_EXIT}`), `실행 줄이 폴더가 우리 것인지 확인한다 — ${args}`);
  assert.ok(args.includes(`1>${st.outDir}/cmd.out 2>${st.outDir}/cmd.err`)); assert.ok(!/1>\/tmp\/portal-pwr-[^/ ]+\.out/.test(args), '출력을 /tmp 에 직접 두지 않는다');
  assert.ok(!args.includes('mkdir'), '미리 만든 폴더는 실행 줄에서 만들지 않는다');
  assert.ok(!args.includes('New#Val1') && !A.calls.some((x) => x.xml.includes('New#Val1')), '값은 SOAP · 명령줄에 없다(파일 전송으로만)');
  assert.deepEqual(st.uploaded, [files[0].path, st.scriptPath], 'Linux 출력은 폴더째 지운다 — 파일 목록에는 올린 것만');
  assert.equal(A.puts.length, 2);
  // 관리자 참조를 받으면 조회하지 않는다
  let looked = 0; const B = await fakeGuestVc(t); B.c.retrieveObjectProps = async () => { looked += 1; throw new Error('aborted'); };
  await G.startGuestScript(B.c, 'vm-1', creds, 'x', { files: [], managers: { processManager: 'pm-1', fileManager: 'fm-1' } });
  assert.equal(looked, 0);
  // MakeDirectoryInGuest 가 안 되는 도구 — 실행 줄의 mkdir 로 내려간다(폴더 규약은 유지)
  const C = await fakeGuestVc(t, { mkdir: 'unsupported' });
  const st2 = await G.startGuestScript(C.c, 'vm-1', creds, 'x', { files: [] });
  assert.equal(st2.made, false);
  assert.ok(unxml(/<arguments>([^<]*)<\/arguments>/.exec(C.calls.find((x) => x.op === 'StartProgramInGuest').xml)[1]).includes(`mkdir -m 700 ${st2.outDir}`));
  // 그 이름이 이미 있다(남이 먼저 차지) — 시작하지 않는다(미변경) · 올린 파일 목록을 돌려준다(호출부가 지운다)
  const D = await fakeGuestVc(t, { mkdir: 'exists' });
  await assert.rejects(G.startGuestScript(D.c, 'vm-1', creds, 'x', { files }), (e) => e.notStarted === true && e.outputBlocked === true && e.uploaded.includes(files[0].path) && e.outDir === null);
  assert.ok(!D.calls.some((x) => x.op === 'StartProgramInGuest'));
  // 시한이 지난 클라이언트 — 시작 요청을 보내지 않는다
  const E = await fakeGuestVc(t); const ac = new AbortController(); ac.abort(); E.c.signal = ac.signal;
  await assert.rejects(G.startGuestScript(E.c, 'vm-1', creds, 'x', { files: [] }), (e) => e.notStarted === true);
  assert.ok(!E.calls.some((x) => x.op === 'StartProgramInGuest'));
  // 지우기: 폴더는 규약 꼴일 때만 · 관리자 참조가 있으면 조회 없이(시한 뒤에도 나간다 — ignoreExternal)
  const F = await fakeGuestVc(t); F.c.retrieveObjectProps = async () => { throw new Error('aborted'); };
  await G.deleteGuestFiles(F.c, 'vm-1', creds, ['/tmp/a.in'], { dirs: [st.outDir, '/etc', '/tmp/other'], managers: { processManager: 'pm-1', fileManager: 'fm-1' } });
  assert.deepEqual(F.calls.map((x) => x.op), ['DeleteFileInGuest', 'DeleteDirectoryInGuest']);
  assert.ok(F.calls[1].xml.includes(`<directoryPath>${st.outDir}</directoryPath>`)); assert.ok(F.calls.every((x) => x.o?.ignoreExternal === true));
  // Windows 는 그대로(실기 검증 불가로 손대지 않았다)
  const H = await fakeGuestVc(t);
  const sw = await G.startGuestScript(H.c, 'vm-1', creds, '@echo off\r\n', { isWindows: true, files: [] });
  assert.equal(sw.outDir, null); assert.ok(!H.calls.some((x) => x.op === 'MakeDirectoryInGuest')); assert.match(sw.outFile, /^C:\\Windows\\Temp\\portal-pwr-/);
});

test('⑥ 출력 자리가 막혔으면(113) 그 자리를 읽지 않고 미변경으로 답한다 · 남의 폴더는 지우지 않는다', async () => {
  const mk = (start, state) => {
    const st = { read: [], deleted: [] };
    const api = {
      validateGuestCreds: async () => true,
      startGuestScript: async (c, m, cr, text, { files }) => ({ pid: '1', outFile: '/tmp/portal-pwr-0123456789abcdef01234567/cmd.out', errFile: '/e', uploaded: [...files.map((f) => f.path), '/s'], outDir: '/tmp/portal-pwr-0123456789abcdef01234567', ...start }),
      guestProcessState: async () => state,
      readGuestText: async (c, m, cr, file) => { st.read.push(file); return { text: 'PWR uid=0\nPWR esc=root\nPWR acct=root local\nPWR end\n' }; },
      deleteGuestFiles: async (c, m, cr, paths, o) => { st.deleted.push({ paths, dirs: o?.dirs || [] }); },
    };
    return { st, ch: createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: api, pollMs: 1, runMs: 300 }) };
  };
  // 내려간 길(made:false)에서 113 — 남의 폴더다: 읽지 않고 지우지 않는다(올린 파일만 지운다)
  let x = mk({ made: false }, { ended: true, exitCode: G.OUT_BLOCKED_EXIT });
  let o = await x.ch.open(guestTarget, 'root', 'Old#1', {});
  assert.equal(await o.session.probe(['root']), null, '위조됐을 수 있는 출력을 점검 결과로 받지 않는다');
  assert.deepEqual(x.st.read, []); assert.deepEqual(x.st.deleted.at(-1).dirs, []); assert.ok(x.st.deleted.at(-1).paths.some((p) => p.endsWith('.in')));
  assert.deepEqual(await o.session.change({ escalation: 'root', account: 'root', newValue: 'N#1', self: true }), { ok: false, code: 'change-error' }, '스크립트가 돌지 않았다 — 결과 모름이 아니라 미변경');
  // 미리 만든 폴더(made:true)에서 113 — 폴더는 우리 것이라 지운다(출력은 읽지 않는다)
  x = mk({ made: true }, { ended: true, exitCode: G.OUT_BLOCKED_EXIT });
  o = await x.ch.open(guestTarget, 'root', 'Old#1', {});
  assert.equal(await o.session.probe(['root']), null); assert.deepEqual(x.st.read, []); assert.equal(x.st.deleted.at(-1).dirs.length, 1);
  // 정상 종료 — 읽고, 폴더째 지운다
  x = mk({ made: false }, { ended: true, exitCode: 0 });
  o = await x.ch.open(guestTarget, 'root', 'Old#1', {});
  assert.ok(await o.session.probe(['root'])); assert.equal(x.st.deleted.at(-1).dirs.length, 1);
  // 내려간 길에서 끝난 것도 도는 것도 못 봤다 — 폴더가 우리 것인지 모른다: 지우지 않는다
  x = mk({ made: false }, { ended: true, exitCode: null });
  o = await x.ch.open(guestTarget, 'root', 'Old#1', {});
  await o.session.probe(['root']); assert.deepEqual(x.st.deleted.at(-1).dirs, []);
});

/* ═══ ⑦ iDRAC — 차단 중의 401 ═══ */

function idrac(script) {
  const st = { n: 0, auths: [] };
  const _fetch = async (url, init) => {
    st.n += 1; st.auths.push(Buffer.from(String(init.headers.Authorization).slice(6), 'base64').toString());
    const r = script(st, url, init);
    return { status: r.status, json: async () => r.json ?? {}, headers: { get: (k) => (r.headers || {})[k.toLowerCase()] || null } };
  };
  return { st, ch: createIdracChannel({ _fetch }) };
}
const idracTarget = (tries) => ({ key: 'idrac:1', family: 'device', host: '10.9.9.9', tries, probeAccounts: ['root'], want: { login: true, extra: [] }, plan: { root: 'New#Val1' }, opts: {} });
const cand = (n) => Array.from({ length: n }, (_, i) => ({ account: 'root', fp: `fpfpfpfp${i}`, value: `cand-${i}` }));

test('⑦ iDRAC — 연속 거부가 문턱을 넘은 뒤의 401 · 차단을 말하는 응답은 "값이 틀림" 으로 세지 않는다(멈추고 시도 기록에 넣지 않는다)', async () => {
  // 문구 없는 401 만 오는 장비: 문턱(BLOCK_AFTER)까지는 거부, 그 다음은 가를 수 없다 → 잠금으로 멈춘다
  let x = idrac(() => ({ status: 401, json: { error: { message: 'unauthorized' } } }));
  let r = await runTarget(x.ch, idracTarget(cand(5)), 'change', {});
  assert.deepEqual([r.state, r.reason], ['unreachable', 'lockout'], JSON.stringify(r));
  assert.deepEqual(r.attempts.map((a) => a.result), [...Array(BLOCK_AFTER).fill('reject'), 'lost'], '문턱 뒤의 401 은 거부로 적지 않는다(맞는 후보가 "거부된 값" 으로 남지 않게) — 넣었는데 답을 못 받은 것으로만 센다(v3.141)');
  assert.equal(x.st.n, BLOCK_AFTER + 1, '잠금으로 판정한 뒤에는 다음 후보를 넣지 않는다');
  // 응답이 차단을 말한다 — 첫 401 부터 거부가 아니다
  for (const resp of [
    { status: 401, json: { error: { '@Message.ExtendedInfo': [{ Message: 'The account is locked out. Try again later.' }] } } },
    { status: 401, json: { error: { message: 'IP address is blocked (penalty time)' } } },
    { status: 401, json: {}, headers: { 'retry-after': '60' } },
    { status: 429, json: {} },
    { status: 403, json: { error: { message: 'Too many failed logins' } } },
  ]) {
    x = idrac(() => resp);
    r = await runTarget(x.ch, idracTarget(cand(3)), 'change', {});
    assert.deepEqual([r.state, r.reason, r.attempts.map((a) => a.result), x.st.n], ['unreachable', 'lockout', ['lost'], 1], JSON.stringify(resp));
  }
  // 보통의 거부는 그대로 거부다(후보 불일치) · 200 을 받으면 연속 횟수를 지운다
  x = idrac(() => ({ status: 401, json: {} }));
  r = await runTarget(x.ch, idracTarget(cand(2)), 'change', {});
  assert.deepEqual([r.state, r.attempts.map((a) => a.result)], ['mismatch', ['reject', 'reject']]);
  const ok = { status: 200, json: { Members: [] } };
  x = idrac((st) => (st.auths.at(-1) === 'root:good' ? ok : { status: 401, json: {} }));
  const t1 = { key: 'idrac:1', host: '10.9.9.9' };
  for (let i = 0; i < 2; i++) assert.equal((await x.ch.open(t1, 'root', `bad${i}`)).login, 'reject');
  assert.equal((await x.ch.open(t1, 'root', 'good')).login, 'ok');
  for (let i = 0; i < BLOCK_AFTER; i++) assert.equal((await x.ch.open(t1, 'root', `bad${i}`)).login, 'reject', '성공 뒤에는 다시 처음부터 센다');
  assert.equal((await x.ch.open(t1, 'root', 'bad-x')).login, 'lockout');
  assert.equal((await x.ch.open({ key: 'idrac:2', host: '10.9.9.10' }, 'root', 'bad')).login, 'reject', '장비마다 따로 센다');
  // 변경 뒤 확인(validate)도 같다 — 문턱 뒤의 401 은 '확인 필요(거부)' 가 아니라 검증 대기
  assert.deepEqual(await x.ch.validate(t1, 'root', 'New#Val1'), { login: 'lockout', sent: true });
  assert.equal(Cl.verifyState('lockout'), 'verify-pending');
});

/* ═══ ⑧ 결과 모름과 거부를 섞지 않는다 — 엔진 ═══ */

test('⑧ 엔진 — 시한에 끊긴 걸음은 판정이 아니다: 점검 · 승격 · 확인이 끊겨도 "제외 · 승격 불가 · 거부" 로 적지 않는다', async () => {
  const mk = (over) => {
    const ac = new AbortController(); const calls = [];
    const session = { persistent: true, family: 'linux',
      async probe(accts) { return { uid: 1000, escalation: 'sudo-nopasswd', accounts: Object.fromEntries(accts.map((a) => [a, 'local'])), uses: {}, shells: {} }; },
      async trySudo() { return 'ok'; }, async trySu() { calls.push('su'); return 'ok'; }, async trySuDropped() { return 'ok'; },
      async change(p) { calls.push(`change:${p.account}`); return { ok: true }; }, rekey() {}, async close() {}, ...over(ac, calls) };
    return { ac, calls, ch: { kind: 'ssh', async open(t, a) { calls.push(`open:${a}`); return { login: 'ok', session }; }, async validate() { return 'ok'; } } };
  };
  const tg = { key: 'x:d1', family: 'linux', tries: [{ account: 'admin', fp: 'fpfpfpfp1', value: 'o' }, { account: 'admin', fp: 'fpfpfpfp2', value: 'o2' }], rootTries: [{ fp: 'fpfpfpfp3', value: 'r' }], probeAccounts: ['admin', 'root'], want: { root: true, login: true, extra: [] }, plan: { root: 'R#New1', admin: 'A#New1' }, opts: { revert: true } };
  // 점검이 시한에 끊겼다(세션이 죽어 null) — 예전에는 '제외 · 내부 오류'
  let x = mk((ac) => ({ async probe() { ac.abort(); throw new Error('closed'); } }));
  let r = await runTarget(x.ch, tg, 'change', { signal: x.ac.signal });
  assert.deepEqual([r.state, r.reason], ['unreachable', 'timeout']); assert.ok(!x.calls.some((c) => c.startsWith('change')));
  // 승격 확인(su)이 시한에 끊겼다 — '승격 불가(제외)' 로 단정하지 않는다
  x = mk((ac) => ({ async probe(accts) { return { uid: 1000, escalation: 'none', accounts: Object.fromEntries(accts.map((a) => [a, 'local'])), uses: {} }; }, async trySudo() { return 'not-allowed'; }, async trySu() { ac.abort(); return 'error'; } }));
  r = await runTarget(x.ch, tg, 'change', { signal: x.ac.signal });
  assert.deepEqual([r.state, r.reason], ['unreachable', 'timeout'], JSON.stringify(r));
  // 첫 계정을 바꾸고 확인하는 중에 시한 — 통로가 '거부' 를 돌려줘도 확인 필요 · 되돌리기로 가지 않는다(검증 대기 · 시한)
  x = mk((ac, calls) => ({ async trySu() { calls.push('su'); ac.abort(); return 'reject'; } }));
  r = await runTarget(x.ch, tg, 'change', { signal: x.ac.signal });
  assert.deepEqual([r.state, r.reason], ['verify-pending', 'timeout'], JSON.stringify(r));
  assert.deepEqual(x.calls.filter((c) => c.startsWith('change')), ['change:root'], '되돌리기(두 번째 변경)를 시작하지 않고, 다음 계정도 보내지 않는다');
  // 변경 결과를 모르는데(끊김) 시한도 지났다 — '변경함' 이 아니라 '변경 보냄 · 결과 모름'
  x = mk((ac, calls) => ({ async change(p) { calls.push(`change:${p.account}`); ac.abort(); return { ok: false, unknown: true }; } }));
  r = await runTarget(x.ch, tg, 'change', { signal: x.ac.signal });
  assert.deepEqual([r.state, r.reason, r.sentAccounts], ['sent', 'timeout', ['root']]); assert.ok(!x.calls.includes('su'), '시한 뒤에 확인을 새로 시작하지 않는다');
  // 변경 결과를 모르고(시한 전) 확인하는 중에 시한이 지났다 — 이것도 '변경함 · 검증 대기' 가 아니다
  x = mk((ac, calls) => ({ async change(p) { calls.push(`change:${p.account}`); return { ok: false, unknown: true }; }, async trySu() { calls.push('su'); ac.abort(); return 'error'; } }));
  r = await runTarget(x.ch, tg, 'change', { signal: x.ac.signal });
  assert.deepEqual([r.state, r.reason, r.sentAccounts, r.accounts], ['sent', 'timeout', ['root'], []], JSON.stringify(r));
  // 앞 계정은 바뀌고 확인됐는데 뒤 계정을 보내기 전에 시한 — '확인 필요(새 값 거부)' 가 아니라 '일부만 바뀜'
  x = mk((ac, calls) => ({ async trySu() { calls.push('su'); ac.abort(); return 'ok'; } }));
  const sent = [];
  r = await runTarget(x.ch, tg, 'change', { signal: x.ac.signal, onSent: (a) => { sent.push(a); } });
  assert.deepEqual([r.state, r.reason], ['failed', 'partial-left'], JSON.stringify(r));
  assert.deepEqual(r.accounts.map((a) => [a.account, a.state]), [['root', 'changed'], ['admin', 'pending']]); assert.deepEqual(sent, ['root'], '시한 뒤에는 "보냄" 표시도 하지 않는다');
  // 후보를 넣는 중에 시한 — 다음 후보를 넣지 않는다
  x = mk(() => ({}));
  x.ch.open = async (t, a) => { x.calls.push(`open:${a}`); x.ac.abort(); return { login: 'reject' }; };
  r = await runTarget(x.ch, tg, 'change', { signal: x.ac.signal });
  assert.deepEqual([r.state, r.reason, x.calls.length], ['unreachable', 'timeout', 1]);
  // 검증 단계도 같다 — 시한에 끊긴 거부는 판정이 아니고, 남은 계정은 넣지 않는다
  x = mk((ac, calls) => ({ async trySu() { calls.push('su'); ac.abort(); return 'reject'; } }));
  const v = await verifyTarget(x.ch, { key: 'x:d1', family: 'linux', via: { account: 'admin', value: 'o' }, verify: [{ account: 'root', value: 'a', direct: false }, { account: 'svc', value: 'b', direct: false }] }, { signal: x.ac.signal });
  assert.equal(v.state, 'verify-pending'); assert.deepEqual(v.accounts.map((a) => [a.account, a.login]), [['root', 'timeout']]); assert.equal(x.calls.filter((c) => c === 'su').length, 1);
});
