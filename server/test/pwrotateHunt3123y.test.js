import './_isolateConfig.js';
/**
 * pwrotateHunt3123y.test.js — v3.141 2차 반증(XA-8 · XD-4 의 게스트 쪽) · 접속한 vCenter 의 고유 번호 대조 · 저장 계정 갱신의 주소 대조.
 *   ① 게스트 — '미변경' 이라고 말하려면 증거가 있어야 한다(시작 거절 · 읽지 못한 출력)  ② 등록의 주소를 다른 vCenter 로 고친 회차  ③ 등록 줄의 주소를 다른 서버로 고친 회차
 * 가짜 vCenter · 가짜 서버만 쓴다(이 프로세스 안 · 실기 아님).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwhunt3123y', { source: 'live' });
fs.writeFileSync(path.join(B.tmp, 'bm-storage.json'), JSON.stringify({ servers: [{ id: 'y-old', name: 'y-old', host: '10.74.0.1', username: 'root', password: 'x', mounts: ['/'], groups: [], enabled: true }] }));   // 포트를 적지 않은 옛 등록 줄(등록부는 처음 읽을 때 한 번 읽는다)
const { O, R, X, L, db, C, put, reset, mk, row, st, precheck, plan, wave, verify, val } = B;
const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { createEsxiChannel } = await import('../src/pwrotate/chEsxi.js');
const { runTarget } = await import('../src/pwrotate/engine.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { REASONS, BREAKER_SKIP } = await import('../src/pwrotate/classify.js');
const Cs = await import('../src/pwrotate/credsync.js');
const T = await import('../src/pwrotate/targets.js');
const Reg = await import('../src/bmstor/registry.js');
const I = await import('../src/idrac/registry.js');
const G = await import('../src/gpu/settings.js');

const OLD = 'Old#Value-1'; const NEW = 'New#Value-2';
const closing = [];
after(() => { for (const f of closing) f(); X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ═══ 가짜 vCenter 게스트(호출마다 인증) — 진짜 chGuest.js · guestops.js 를 그대로 돌린다 ═══ */

const soap = (type) => Object.assign(new Error(`SOAP 500: ${type}`), { fault: type });
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const cell = (x, t) => { const a = x.indexOf(`<${t}`); const b = x.indexOf('>', a) + 1; return a < 0 ? '' : unesc(x.slice(b, x.indexOf(`</${t}>`, b))); };
const PROBE = 'PWR uid=1000\nPWR user=admin\nPWR esc=sudo-nopasswd\nPWR log=no\nPWR acct=root local\nPWR acct=admin local\nPWR shell=root login\nPWR end\n';
/**
 * @param {object} o on(op, xml, when) — 'before' · 'after' 에 오류를 돌려주면 그 호출이 그 오류로 끝난다 · get(경로) — 그 파일을 내려받을 때의 HTTP 상태(없으면 200) ·
 *   change(값) => { code, out } — 변경 명령이 끝난 꼴(값을 바꾸려면 안에서 G.pw 를 고친다) · uuid = 이 vCenter 의 고유 번호 · vm = 그 번호(moref)의 VM 의 고유 번호(오류면 그 조회가 실패한다)
 */
async function guest({ on = null, get = null, change = null, windows = false, uuid = '', vm = '' } = {}) {
  const S = { pw: { root: OLD, admin: OLD }, files: new Map(), ops: [], asked: [], code: 0, runs: [], tried: [] };
  const srv = http.createServer((q, s) => { const p = new URL(q.url, 'http://x').searchParams.get('p'); const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { if (q.method === 'PUT') { S.files.set(p, Buffer.concat(b).toString()); s.writeHead(200); return s.end(); } const c = get?.(p, S) || 200; s.writeHead(c); return s.end(c === 200 ? S.files.get(p) || '' : 'no'); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); closing.push(() => { srv.closeAllConnections?.(); srv.close(); }); const base = `http://127.0.0.1:${srv.address().port}`;
  const run = (args) => {
    const script = [...S.files.keys()].find((k) => /\.(?:sh|bat)$/.test(k) && args.includes(k)); let text = S.files.get(script) || '';
    if (windows) text = S.files.get(/-File "([^"]+)"/.exec(text)?.[1]) || '';
    const inP = windows ? /\$f = '([^']+)'/.exec(text)?.[1] : /exec 3< '([^']+)'/.exec(text)?.[1]; const input = S.files.get(inP) || ''; S.files.delete(inP); if (!windows) S.files.delete(script);   // 스크립트가 시작하자마자 지우는 것
    const kind = text.includes('chpasswd') || (windows && inP) ? 'change' : text.includes('crypt(') ? 'hash' : 'probe'; S.runs.push(kind);
    const r = kind === 'change' ? change(S, input) : { code: 0, out: kind === 'hash' ? `\nPWR hash=${input.includes(S.pw.root) ? 'match' : 'differ'}\n` : PROBE };
    const [, o, e] = windows ? /1>"([^"]+)" 2>"([^"]+)"/.exec(args) : /1>(\S+\/cmd\.out) 2>(\S+\/cmd\.err)/.exec(args); S.files.set(o, r.out); S.files.set(e, r.err || ''); S.code = r.code;
  };
  const c = { vc: { host: base }, sc: { guestOperationsManager: 'gom', instanceUuid: uuid }, signal: null, holdLogout() {},
    async retrieveObjectProps(type) { S.asked.push(type); await S.gate?.(type); if (type !== 'VirtualMachine') return [{ props: { processManager: 'pm-1', fileManager: 'fm-1', authManager: 'am-1' } }]; if (vm instanceof Error) throw vm; return vm ? [{ props: { 'config.instanceUuid': vm } }] : []; },
    async callRaw(xml) {
      const op = /^<(\w+)/.exec(xml)[1]; const user = cell(xml, 'username'); S.ops.push(op); const stop = (when) => { const e = on?.(op, xml, when, S); if (e instanceof Error) throw e; };
      stop('before'); if (op === 'ValidateCredentialsInGuest') S.tried.push(user); if (S.pw[user] !== cell(xml, 'password')) throw soap('InvalidGuestLogin');
      let r = '<ok/>';
      if (op === 'InitiateFileTransferToGuest') r = `<returnval>${base}/f?p=${encodeURIComponent(cell(xml, 'guestFilePath'))}</returnval>`;
      else if (op === 'InitiateFileTransferFromGuest') { const p = cell(xml, 'guestFilePath'); r = `<returnval><size>${Buffer.byteLength(S.files.get(p) || '')}</size><url>${base}/f?p=${encodeURIComponent(p)}</url></returnval>`; }
      else if (op === 'DeleteFileInGuest') { if (!S.files.delete(cell(xml, 'filePath'))) throw soap('FileNotFound'); }
      else if (op === 'DeleteDirectoryInGuest') { const d = cell(xml, 'directoryPath'); for (const f of [...S.files.keys()]) if (f.startsWith(`${d}/`)) S.files.delete(f); }
      else if (op === 'StartProgramInGuest') { run(cell(xml, 'arguments')); r = '<returnval>101</returnval>'; }
      else if (op === 'ListProcessesInGuest') r = `<returnval><endTime>x</endTime><exitCode>${S.code}</exitCode></returnval>`;
      stop('after'); return r;
    } };
  const ch = createGuestChannel({ clientFor: async () => ({ c, dlHostsOf: () => [] }), pollMs: 1, runMs: 500 });
  const t = { key: 'vm:vc1:vm-1', channel: 'guest', family: windows ? 'windows' : 'linux', moref: 'vm-1', vcenterId: 'vc1' };
  /** 관리자 계정으로 들어가 root 를 바꾼다(엔진 없이 통로만). */
  const once = async (o = {}) => { const s = (await ch.open(t, 'admin', OLD)).session; try { return await s.change({ escalation: 'sudo-nopasswd', account: 'root', newValue: NEW, oldValue: OLD, self: false, ...o }); } catch (e) { return { threw: true, notStarted: e.notStarted === true }; } finally { await s.close(); } };
  return { S, c, ch, t, once };
}
/** 엔진까지 태우는 입력 — admin 으로 들어가 sudo 로 root 를 바꾼다. */
const input = (o = {}) => ({ key: 'vm:vc1:vm-1', channel: 'guest', family: 'linux', vcenterId: 'vc1', moref: 'vm-1', tries: [{ account: 'admin', fp: 'fpfpfpfp1', value: OLD }], probeAccounts: ['root'], want: { root: true, login: false, extra: [] }, plan: { root: NEW }, opts: { revert: true }, ...o });
const took = (S) => { S.pw.root = NEW; };                                  // 실제로 바뀌었다
const at = (op, e, when = 'before') => (o, _x, w) => (o === op && w === when ? e() : null);
const UNKNOWN = { ok: false, unknown: true }; const THREW = { threw: true, notStarted: false };

/* ═══ ① 게스트 — 미변경에는 증거가 있어야 한다 ═══ */

test('XA-8 시작 요청에 ‘VM 이 바쁘다’(TaskInProgress)고 답해도 돌았을 수 있다 — 올린 값 파일을 지웠을 때만 미변경이고, 지우기까지 막히면 결과 모름이다', async () => {
  const busy = () => soap('TaskInProgress'); const done = (S) => { took(S); return { code: 0, out: '\nPWR go\nPWR rc=0\nPWR hash=changed\n' }; };
  /** 시작이 바쁘다고 답한 뒤로는 지우기까지 전부 바쁘다. ran = 그래도 프로그램은 돌았다 */
  const jam = (ran) => { let on = false; return (op, _x, w) => { if (op === 'StartProgramInGuest' && w === (ran ? 'after' : 'before')) { on = true; return busy(); } return on && w === 'before' ? busy() : null; }; };
  for (const windows of [false, true]) {
    let g = await guest({ windows, change: done, on: jam(true) }); assert.deepEqual([await g.once(), g.S.pw.root], [THREW, NEW], `돌았다 — 미변경이라고 하면 바뀐 값을 원장이 놓친다 ${windows}`);
    g = await guest({ windows, change: done, on: jam(false) }); assert.deepEqual([await g.once(), g.S.pw.root], [THREW, OLD], `돌지 않았지만 확인할 길이 없다 ${windows}`);
    g = await guest({ windows, change: done, on: at('StartProgramInGuest', busy, 'after') }); assert.deepEqual([await g.once(), g.S.pw.root], [THREW, NEW], `돌았다 — 지우려니 값 파일이 이미 없다 ${windows}`);
    g = await guest({ windows, change: done, on: at('StartProgramInGuest', busy) }); assert.deepEqual([await g.once(), g.S.pw.root, [...g.S.files.keys()]], [{ ok: false, code: 'change-error' }, OLD, []], `우리가 지웠다 — 미변경이 분명하다 ${windows}`);
  }
  // 엔진까지: 바뀐 서버를 '변경 거절' 로 남기지 않는다 — 새 값으로 확인한다. 바뀌지 않았으면 '확인 필요' 다
  let started = 0; const once = (ran) => { let on = false; return (op, _x, w) => { if (op === 'StartProgramInGuest' && w === (ran ? 'after' : 'before') && (started += 1) === 2) { on = true; return busy(); } if (on && op === 'DeleteFileInGuest' && w === 'before') return busy(); if (op === 'ValidateCredentialsInGuest') on = false; return null; }; };
  { const g = await guest({ change: done, on: once(true) }); const r = await runTarget(g.ch, input(), 'change', {}); assert.deepEqual([r.state, r.accounts.map((a) => [a.account, a.state]), g.S.pw.root], ['changed', [['root', 'changed']], NEW]); }
  started = 0; { const g = await guest({ change: done, on: once(false) }); const r = await runTarget(g.ch, input(), 'change', {}); assert.deepEqual([r.state, g.S.pw.root], ['check', OLD]); }
});

test('XD-4 변경 명령의 출력을 읽지 못했으면 결과 모름이다 — 끝 코드가 무엇이든, 읽지 못한 까닭이 무엇이든(전송 요청 거절 · 내려받기 실패 · 끊김 · 상한)', async () => {
  const outOnly = (fn) => (p, S) => (/cmd\.out$|\.out$/.test(p) && S.runs.at(-1) === 'change' ? fn() : 0);
  const unread = [
    ['전송 요청이 거절됨', { on: (op, xml, w, S) => (w === 'before' && op === 'InitiateFileTransferFromGuest' && S.runs.at(-1) === 'change' ? soap('SystemError') : null) }],
    ['전송 요청이 끊김', { on: (op, xml, w, S) => (w === 'before' && op === 'InitiateFileTransferFromGuest' && S.runs.at(-1) === 'change' ? new TypeError('fetch failed') : null) }],
    ['내려받기 실패', { get: outOnly(() => 500) }], ['내려받을 표가 무효', { get: outOnly(() => 404) }],
  ];
  for (const [name, o] of unread) for (const code of [0, 1, 137]) {
    const lie = await guest({ ...o, change: (S) => { took(S); return { code, out: '\nPWR go\nPWR rc=1\nPWR hash=changed\n' }; } }); assert.deepEqual([await lie.once(), lie.S.pw.root], [UNKNOWN, NEW], `${name} · 끝 코드 ${code} · 바뀌었다`);
    const kept = await guest({ ...o, change: () => ({ code, out: '\nPWR go\nPWR rc=1\nPWR hash=same\n' }) }); assert.deepEqual([await kept.once(), kept.S.pw.root], [UNKNOWN, OLD], `${name} · 끝 코드 ${code} · 그대로다`);
  }
  // 엔진까지: 예전에는 '변경 거절(미변경)' 이라 바뀐 값이 원장에 남지 않았다
  const g = await guest({ get: outOnly(() => 500), change: (S) => { took(S); return { code: 1, out: '\nPWR go\nPWR rc=1\nPWR hash=changed\n' }; } }); const r = await runTarget(g.ch, input(), 'change', {});
  assert.deepEqual([r.state, r.accounts.map((a) => [a.account, a.state])], ['changed', [['root', 'changed']]]);
  // Windows 도 같다 — 출력이 없으면 표지가 없다
  const w = await guest({ windows: true, get: outOnly(() => 500), change: (S) => { took(S); return { code: 1, out: 'PWR change=ok\r\nPWR end\r\n' }; } }); assert.deepEqual(await w.once(), UNKNOWN);
});

test('XD-4 읽은 것은 읽은 대로다 — 크기가 0 이라고 게스트가 알린 파일(ESXi 는 그것을 404 로 준다)은 빈 출력이고, 표지를 읽었으면 오류 출력을 못 읽어도 판정한다', async () => {
  for (const code of [0, 1]) { const said = []; for (const status of [200, 404]) { const g = await guest({ get: (p, S) => (S.files.get(p) ? 0 : status), change: () => ({ code, out: '' }) }); const s = (await g.ch.open(g.t, 'admin', OLD)).session; said.push([await s.change({ escalation: 'root', account: 'root', newValue: NEW })]); await s.close(); } assert.deepEqual(said[1], said[0], `빈 파일은 404 로 와도 읽은 것이다 — 끝 코드 ${code}`); }
  const errGone = (p, S) => (/cmd\.err$/.test(p) && S.runs.at(-1) === 'change' ? 500 : 0); const say = (out, code = 1) => () => ({ code, out, err: 'PWR go\nBAD PASSWORD: too short\n' });
  const kept = await guest({ get: errGone, change: say('\nPWR go\nPWR rc=1\nPWR hash=same\n') }); assert.deepEqual(await kept.once(), { ok: false, code: 'change-error' }, '바뀌지 않은 것은 분명하다 — 까닭만 모른다');
  const ok = await guest({ get: errGone, change: say('\nPWR go\nPWR rc=0\nPWR hash=changed\n', 0) }); assert.deepEqual(await ok.once(), { ok: true, hashChanged: true });
  const policy = await guest({ change: say('\nPWR go\nPWR rc=1\nPWR hash=same\n') }); assert.deepEqual(await policy.once(), { ok: false, code: 'policy-reject' }, '다 읽었으면 까닭까지');
});

test('XD-4 승격 확인 · 점검 · 해시 대조의 출력을 읽지 못한 것도 답이 아니다 — 넣은 값은 ‘답이 오지 않음’ 으로 센다', async () => {
  const g = await guest({ get: (p) => (/cmd\.out$/.test(p) ? 500 : 0) }); const s = (await g.ch.open(g.t, 'admin', OLD)).session;
  assert.deepEqual([await s.trySu('root', OLD), await s.trySudo(OLD), await s.probe(['root']), await s.verifyHash({ escalation: 'sudo-nopasswd', account: 'root', value: NEW })], ['cut', 'cut', null, 'unknown']); await s.close();
  // 읽는 함수가 던져도 같다(관리자 참조를 얻지 못함 등)
  const run = createGuestChannel({ clientFor: async () => ({ c: { signal: null, sc: {} }, dlHostsOf: () => [] }), pollMs: 1, runMs: 200, _api: { validateGuestCreds: async () => {}, guestManagerRefs: async () => null, startGuestScript: async () => ({ pid: 1, uploaded: [], outFile: '/o', errFile: '/e' }), guestProcessState: async () => ({ ended: true, exitCode: 1 }), readGuestText: async (_c, _m, _k, p) => { if (p === '/o') throw new Error('no managers'); return { text: '' }; }, deleteGuestFiles: async () => {} } });
  const rs = (await run.open(g.t, 'admin', OLD)).session; assert.deepEqual([await rs.trySu('root', OLD), await rs.change({ escalation: 'root', account: 'root', newValue: NEW })], ['cut', UNKNOWN]); await rs.close();
  const w = await guest({ windows: true, get: (p) => (/\.out$/.test(p) ? 500 : 0) }); const ws = (await w.ch.open(w.t, 'admin', OLD)).session; assert.equal(await ws.probe(['root']), null); await ws.close();
});

/* ═══ ② 등록의 주소를 다른 vCenter 로 고친 회차 ═══ */

const VC_A = '4B2C6E0A-1111-4C5D-9E8F-0123456789AB'; const VC_B = '99999999-2222-4c5d-9e8f-0123456789ab';
const esxi = (uuid) => { const S = { calls: [], direct: 0 }; const c = { sc: { instanceUuid: uuid }, async retrieveObjectProps() { S.calls.push('read'); return [{ props: { 'configManager.accountManager': 'localaccountmanager-1', 'runtime.connectionState': 'connected', effectiveRole: '<int>-1</int>' } }]; }, async callRaw(x) { S.calls.push(/^<(\w+)/.exec(x)[1]); } };
  return { S, ch: createEsxiChannel({ clientFor: async () => ({ c }), directLogin: async () => { S.direct += 1; } }), t: { key: 'esxi:vc1:host-1', channel: 'esxi', family: 'device', moref: 'host-1', host: '10.89.0.1', vcenterId: 'vc1' } }; };
const OTHER = { login: 'unreachable', sent: false, code: 'other-vcenter' };

test('접속한 vCenter 가 회차를 만들 때의 vCenter 가 아니면 아무것도 보내지 않는다 — 같은 번호(moref)는 다른 VM · 다른 호스트다', async () => {
  const g = await guest({ uuid: VC_B }); const t = { ...g.t, vcUuid: VC_A };
  assert.deepEqual([await g.ch.open(t, 'root', OLD), await g.ch.validate(t, 'root', NEW), g.S.ops], [OTHER, OTHER, []], '게스트에 보낸 호출이 하나도 없다');
  const e = esxi(VC_B); assert.deepEqual([await e.ch.open({ ...e.t, vcUuid: VC_A }, 'root', ''), e.S.calls], [OTHER, []]);
  // 연 뒤에 접속이 다른 vCenter 의 것으로 바뀌어도(같은 자리를 지난다) 명령을 보내지 않는다 — 미변경이고 까닭을 말한다
  const sw = await guest({ uuid: VC_A, change: () => assert.fail('돌리지 않는다') }); const s = (await sw.ch.open({ ...sw.t, vcUuid: VC_A }, 'admin', OLD)).session; sw.c.sc.instanceUuid = VC_B; const n = sw.S.ops.length;
  assert.deepEqual([await s.change({ escalation: 'sudo-nopasswd', account: 'root', newValue: NEW }), sw.S.ops.length], [{ ok: false, code: 'other-vcenter' }, n]); await s.close();
});

test('고유 번호는 대소문자를 가리지 않고 견준다 · 하나라도 모르면 막지 않는다(옛 회차 · 옛 중앙 · 고유 번호를 알려 주지 않는 등록)', async () => {
  for (const [vcUuid, uuid] of [[VC_A, VC_A], [VC_A, VC_A.toLowerCase()], [` ${VC_A.toLowerCase()} `, VC_A], ['', VC_B], [undefined, VC_B], [null, VC_B], [VC_A, ''], [VC_A, undefined]]) {
    const g = await guest({ uuid }); assert.equal((await g.ch.open({ ...g.t, vcUuid }, 'root', OLD)).login, 'ok', `${vcUuid} · ${uuid}`); assert.equal((await g.ch.validate({ ...g.t, vcUuid }, 'root', OLD)).login, 'ok');
    const e = esxi(uuid); assert.equal((await e.ch.open({ ...e.t, vcUuid }, 'root', '')).login, 'ok');
  }
});

test('다른 vCenter — 점검 · 변경은 ‘닿지 못함’(미변경), 검증은 ‘검증 대기’ 로 남는다: 로그인 시도로 세지 않고, 차단기가 실패로 세지 않고, 문구가 그 서버에는 보내지 않는다고 말한다(변경을 보낸 뒤 확인하는 줄에도 붙는 문구다)', async () => {
  const g = await guest({ uuid: VC_B }); const e = esxi(VC_B); const chs = { guest: g.ch, esxi: e.ch }; const sent = [];
  const host = { ...e.t, vcUuid: VC_A, tries: [{ account: 'root', fp: '', value: '' }], want: { extra: [] }, plan: { root: NEW }, opts: { revert: false } };   // `ops.buildTargetInput` 이 만드는 ESXi 입력
  for (const mode of ['precheck', 'change']) {
    const rs = await X.runBatch({ mode, targets: [input({ vcUuid: VC_A }), host] }, { _channels: chs, onSent: (k) => { sent.push(k); } });
    for (const r of rs) { assert.deepEqual([r.state, r.reason, r.attempts || []], ['unreachable', 'other-vcenter', []], `${mode} ${r.key}`); const c = sanitizeResults(mode, [r], [r.key]).get(r.key); assert.deepEqual([c.state, c.reason, c.attempts], ['unreachable', 'other-vcenter', []], '엣지의 답으로 정제를 지나도 같다'); }
  }
  const [v] = await X.runBatch({ mode: 'verify', targets: [input({ vcUuid: VC_A, verify: [{ account: 'root', value: NEW, fp: 'fpfpfpfp2' }], via: { account: 'admin', value: OLD } })] }, { _channels: chs }); const vc = sanitizeResults('verify', [v], [v.key]).get(v.key);
  assert.deepEqual([v.state, v.reason, vc.state, vc.reason, v.attempts], ['verify-pending', 'other-vcenter', 'verify-pending', 'other-vcenter', []], '검증도 까닭을 싣는다');
  assert.deepEqual([sent, g.S.ops, e.S.calls, e.S.direct], [[], [], [], 0]);
  assert.ok(BREAKER_SKIP.has('unreachable')); assert.match(REASONS['other-vcenter'], /그 vCenter 의 서버에는 아무것도 보내지 않습니다/); assert.doesNotMatch(REASONS['other-vcenter'], /않았습니다/);
  // 이 사유를 모르는 옛 중앙은 '내부 오류' 로 보일 뿐이다 — 던지지 않고, 상태(닿지 못함)는 그대로다
  const old = sanitizeResults('change', [{ key: 'k', state: 'unreachable', reason: 'a-reason-from-the-future' }], ['k']).get('k'); assert.deepEqual([old.state, old.reason], ['unreachable', 'internal']);
});

const VM_A = '5029C6E0-3333-4C5D-9E8F-0123456789AB'; const VM_B = '50299999-4444-4c5d-9e8f-0123456789ab'; const GONE = { login: 'unreachable', sent: false, code: 'target-gone' };

test('그 번호(moref)의 VM 이 회차를 만들 때의 VM 이 아니면 아무것도 보내지 않는다 — vCenter 를 백업에서 되돌리면 같은 번호가 다른 VM 에 붙을 수 있다(vCenter 의 고유 번호는 그대로다) · 하나라도 모르면 막지 않는다', async () => {
  const g = await guest({ uuid: VC_A, vm: VM_B }); const t = { ...g.t, vcUuid: VC_A, vmUuid: VM_A }; const sent = [];
  assert.deepEqual([await g.ch.open(t, 'root', OLD), await g.ch.validate(t, 'root', NEW)], [GONE, GONE]);
  for (const mode of ['precheck', 'change']) { const [r] = await X.runBatch({ mode, targets: [input({ vcUuid: VC_A, vmUuid: VM_A })] }, { _channels: { guest: g.ch }, onSent: (k) => { sent.push(k); } }); assert.deepEqual([r.state, r.reason, r.attempts || []], ['unreachable', 'target-gone', []], mode); }
  const [v] = await X.runBatch({ mode: 'verify', targets: [input({ vcUuid: VC_A, vmUuid: VM_A, verify: [{ account: 'root', value: NEW, fp: 'fpfpfpfp2' }], via: { account: 'admin', value: OLD } })] }, { _channels: { guest: g.ch } });
  assert.deepEqual([v.state, v.reason, sent, g.S.ops], ['verify-pending', 'target-gone', [], []], '게스트에 보낸 호출이 하나도 없다'); assert.match(REASONS['target-gone'], /옮겨짐/);
  for (const [vmUuid, vm] of [[VM_A, VM_A], [VM_A, VM_A.toLowerCase()], ['', VM_B], [undefined, VM_B], [VM_A, ''], [VM_A, soap('NoPermission')], [VM_A, new Error('socket hang up')]]) {
    const x = await guest({ vm }); const tt = { ...x.t, vmUuid }; assert.deepEqual([(await x.ch.open(tt, 'root', OLD)).login, (await x.ch.validate(tt, 'root', OLD)).login], ['ok', 'ok'], `${vmUuid} · ${vm}`);
  }
});

test('검증이 그 까닭으로 아무것도 보내지 않았으면 대상 줄이 까닭을 말한다 — 풀리면 앞 사유로 돌아가고, 확인되면 사유가 없다 · 다른 까닭은 싣지 않는다 · 재검증은 메모로 남긴다', async () => {
  for (const why of ['other-vcenter', 'target-gone']) {
    await reset({ reverifyHours: 24 }); const t = B.lin(`y-wait-${why}`); const sv = put(t, { acc: { root: C[0] }, change: () => { sv.down = true; return 'lost'; } });
    const { id } = await mk(`y-wait-${why}`, [t], { accounts: { linuxLogin: ['root'], loginSelf: true } }); await precheck(id); await plan(id); await wave(id); const first = st(id, t); assert.equal(first[0], 'sent', `${why}: ${first}`);
    sv.down = why; const n = sv.log.length; await verify(id); assert.deepEqual([st(id, t), sv.log.length], [['sent', why], n], '상태는 그대로 · 사유가 바뀐다');
    await verify(id); assert.deepEqual([st(id, t), row(id, t).reason_prev], [['sent', why], first[1]], '되풀이해도 앞 사유를 잃지 않는다');
    sv.down = true; await verify(id); assert.deepEqual([st(id, t), row(id, t).reason_prev], [first, null], '그 사정이 풀렸으면 앞 사유로 돌아간다');
    sv.down = why; await verify(id); sv.down = false; await verify(id); assert.deepEqual([st(id, t), row(id, t).reason_prev, await val(t.key, 'root')], [['changed', ''], null, sv.acc.root]);
    sv.down = why; await verify(id, { re: true }); assert.deepEqual(st(id, t), ['changed', ''], '재검증은 상태를 바꾸지 않는다');
    assert.match(row(id, t).detail, why === 'other-vcenter' ? /^재검증 확인 안 됨\(root\) — 접속한 vCenter 가 회차를 만들 때와 달라 보내지 않았습니다/ : /^재검증 확인 안 됨\(root\) — vCenter 에 이 VM 이나 호스트가 없어 보내지 않았습니다/);
    sv.down = 'dns'; await verify(id, { re: true }); assert.match(row(id, t).detail, /^재검증 확인 안 됨\(root\) — 비밀번호를 보내기 전에 멈췄습니다\(연결 실패/, '앞 메모를 갈아 끼운다'); assert.equal(row(id, t).detail.match(/재검증/g).length, 1);
  }
  // 엣지의 답은 그 둘만 받는다
  const clean = (o) => sanitizeResults('verify', [{ key: 'k', state: 'verify-pending', accounts: [], ...o }], ['k']).get('k');
  assert.deepEqual(['other-vcenter', 'target-gone', 'dns', 'window', '<b>', { a: 1 }, ['other-vcenter'], undefined].map((reason) => clean({ reason }).reason), ['other-vcenter', 'target-gone', undefined, undefined, undefined, undefined, undefined, undefined]);
});

test('VM 을 대조해도 기다리는 왕복은 늘지 않는다 — 관리자 참조는 묶음에 한 번만 묻고(실패는 기억하지 않는다) 처음에는 둘을 함께 묻는다 · 회차에 고유 번호가 없으면 VM 을 묻지 않는다', async () => {
  const asked = (S) => ['GuestOperationsManager', 'VirtualMachine'].map((x) => S.asked.filter((y) => y === x).length); const each = async (x, t, n) => { for (let i = 0; i < n; i += 1) { await (await x.ch.open(t, 'admin', OLD)).session.close(); assert.equal((await x.ch.validate(t, 'admin', OLD)).login, 'ok'); } };
  const g = await guest({ vm: VM_A }); let live = 0; let most = 0; g.S.gate = async () => { live += 1; most = Math.max(most, live); await new Promise((r) => setImmediate(r)); live -= 1; };
  await each(g, { ...g.t, vmUuid: VM_A }, 3); assert.deepEqual([asked(g.S), most], [[1, 6], 2]);   // 예전에는 열기 · 확인마다 관리자 참조를 물었다([6, 0])
  const plain = await guest({ vm: VM_A }); await each(plain, plain.t, 3); assert.deepEqual(asked(plain.S), [1, 0]);
  // 첫 조회가 실패하면 그 대상은 예전처럼 호출이 스스로 묻고, 다음 대상이 다시 물어 그때부터 돌려 쓴다
  const bad = await guest(); let first = true; bad.S.gate = async () => { if (first) { first = false; throw new Error('socket hang up'); } }; await each(bad, bad.t, 3); assert.deepEqual(asked(bad.S), [3, 0]);
});

/* ═══ ③ 등록 줄의 주소를 다른 서버로 고친 회차 ═══ */

const B_PW = 'B-Own-Pass-77!';
const must = (r) => { assert.notEqual(r?.ok, false, r?.reason); return r; };
const bmOf = (id) => Reg.listBmServersRaw().find((s) => s.id === id); const idOf = (id) => I.loadRegistry().find((s) => s.id === id);
const saveBm = (o) => must(Reg.saveBmServer({ os: 'linux', port: 22, username: 'root', password: C[0], mounts: ['/'], ...o })).server.id;
/** 바꾸고 답을 받지 못한 채 남은 회차(검증이 끝나지 않았다). */
async function halfDone(kind, key) {
  await reset({ credSync: true }); const { rows } = await T.loadTargets(kind, { force: true }); const t = rows.find((x) => x.key === key); assert.ok(t, key);
  const sv = put({ ip: t.ip }, { acc: { root: C[0] } }); sv.change = (p) => { sv.acc[p.account] = p.newValue; sv.down = true; return 'lost'; };
  const o = await O.createOp({ campaign: key, kind, method: 'random', candidates: C, pilotCount: 5, ...(kind === 'os' ? { accounts: { linuxLogin: ['root'] } } : {}), scope: { keys: [key] } }, { by: 'alice', _targets: { rows } });
  await precheck(o.id); await plan(o.id); await wave(o.id); assert.equal(st(o.id, t)[0], 'sent'); sv.down = false; return { id: o.id, t, sv };
}
const MOVED = /저장 계정 갱신 안 함\((?:bmstor|idrac) — 등록된 접속 주소나 포트가 회차를 만들 때와 다름/;

test('서버 등록부 — 회차를 만든 뒤 그 줄의 주소를 다른 서버로 고쳤으면 그 줄의 비밀번호를 바꾸지 않고 메모로 남긴다 · 주소를 되돌리면 갱신하고 메모를 바꾼다', async () => {
  const id = saveBm({ name: 'phys-a', host: '10.70.0.1' }); const { id: op, t } = await halfDone('os', `bm:${id}`);
  saveBm({ id, name: 'phys-b', host: '10.70.0.2', password: B_PW });
  await verify(op); assert.equal(st(op, t)[0], 'changed'); const cur = await val(t.key, 'root');
  assert.equal(bmOf(id).password, B_PW, '다른 서버의 비밀번호다'); assert.match(row(op, t).detail, MOVED);
  saveBm({ id, name: 'phys-a', host: '10.70.0.1', password: C[0] }); await verify(op, { re: true });
  assert.equal(bmOf(id).password, cur); assert.doesNotMatch(row(op, t).detail, MOVED); assert.match(row(op, t).detail, /저장 계정 갱신\(bmstor\)/);
  // 같은 주소라도 SSH 포트가 다르면 다른 서버다(포트 포워딩) — 재검증은 덮지 않고, 이제 다른 곳인 그 줄을 이 회차의 일로 말하지도 않는다
  saveBm({ id, name: 'phys-a', host: '10.70.0.1', port: 2222, password: C[0] }); await verify(op, { re: true }); assert.equal(bmOf(id).password, C[0]); assert.equal((await O.opView(op)).unsaved.left, 0);
});

test('iDRAC 등록부 — 주소나 포트가 다른 장비로 고친 줄은 바꾸지 않는다 · 표기만 고친 줄은 갱신한다', async () => {
  must(I.addServer({ id: 'y-idrac', name: 'idrac-a', host: 'https://10.71.0.1:8443', username: 'root', password: C[0] })); const { id: op, t } = await halfDone('idrac', 'idrac:y-idrac');
  const move = (host, password = C[0]) => must(I.updateServer('y-idrac', { host, username: 'root', password }));   // 옛 값이 든 줄 — 덮어도 되는 값이어도 다른 장비면 덮지 않는다
  for (const [i, host] of ['https://10.71.0.2:8443', 'https://10.71.0.1', 'https://10.71.0.1:8444'].entries()) { move(host); await verify(op, i ? { re: true } : {}); assert.equal(idOf('y-idrac').password, C[0], host); assert.match(row(op, t).detail, MOVED, host); }
  assert.equal(st(op, t)[0], 'changed'); const cur = await val(t.key, 'root');
  move('https://10.71.0.1:8443/redfish', B_PW); await verify(op, { re: true }); assert.equal(idOf('y-idrac').password, B_PW, '사람이 넣은 값은 같은 장비여도 덮지 않는다');
  move('https://10.71.0.1:8443/redfish'); await verify(op, { re: true }); assert.equal(idOf('y-idrac').password, cur); assert.doesNotMatch(row(op, t).detail, MOVED);
});

test('표기만 다른 주소는 같은 서버다 — 대소문자 · 끝 점 · 대괄호 · 스킴 · 기본 포트 · 비워 둔 SSH 포트. 이름과 IP, 0 을 채운 IP, 다른 포트는 같다고 하지 않는다 · 주소를 모르면 바꾸지 않는다', async () => {
  const id = saveBm({ name: 'spot', host: '10.72.0.1' }); must(I.addServer({ id: 'y-spot', name: 'spot', host: 'https://10.72.0.9', username: 'root', password: 'x' }));
  const go = async (row, how) => { const [r] = await Cs.syncStoredMany([{ row, account: 'root', value: `N-${Math.random()}` }], how); return r.updated.length ? 'same' : r.skipped[0]?.code || 'none'; };
  const bm = [['Srv-A.Corp.', 'srv-a.corp', 'same'], ['srv-a.corp', 'SRV-A.CORP.', 'same'], ['2001:DB8::1', '[2001:db8::1]', 'same'], ['srv-a.corp', '10.72.0.1', 'address-changed'], ['srv-a.corp', 'srv-a', 'address-changed'], ['010.72.0.1', '10.72.0.1', 'address-changed'], ['', '10.72.0.1', 'address-changed'], [undefined, '10.72.0.1', 'address-changed']];
  for (const [host, stored, want] of bm) { saveBm({ id, name: 'spot', host: stored, password: 'x' }); assert.equal(await go({ key: `bm:${id}`, channel: 'ssh', host, port: 22, family: 'linux' }), want, `${host} · ${stored}`); }
  saveBm({ id, name: 'spot', host: '10.72.0.1', port: 2222, password: 'x' });
  for (const [r, want] of [[{ channel: 'ssh', port: 2222 }, 'same'], [{ channel: 'ssh', port: '2222' }, 'same'], [{ channel: 'ssh', port: 22 }, 'address-changed'], [{ channel: 'ssh', port: 0 }, 'address-changed'], [{ channel: 'ssh' }, 'address-changed'], [{ channel: 'winrm', port: 5986 }, 'same']]) assert.equal(await go({ key: `bm:${id}`, host: '10.72.0.1', family: 'linux', ...r }), want, JSON.stringify(r));
  // 포트를 적지 않은 옛 등록 줄은 22 다 · 대상의 포트를 모르면 22 라고 짐작하지 않는다
  assert.equal(bmOf('y-old').port, undefined); for (const how of [undefined, { match: 'host' }]) for (const [port, want] of [[22, 'same'], [2222, how ? 'not-found' : 'address-changed'], [undefined, how ? 'not-found' : 'address-changed']]) assert.equal(await go({ key: 'bm:y-old', channel: 'ssh', host: '10.74.0.1', port, family: 'linux' }, how), want, `옛 줄 ${port} ${how?.match}`);
  for (const [host, want] of [['10.72.0.9', 'same'], ['https://10.72.0.9:443', 'same'], ['HTTPS://10.72.0.9/', 'same'], ['10.72.0.9:8443', 'address-changed'], ['http://10.72.0.9', 'address-changed'], ['https://010.72.0.9', 'address-changed'], ['', 'address-changed'], ['https://10.72.0.9:99999', 'address-changed']]) assert.equal(await go({ key: 'idrac:y-spot', channel: 'idrac', host }), want, host);
  // 엣지(자기 등록부에서 주소로 찾는다)도 같은 판정이다 — 거기서는 '그 서버가 없음' 이다
  for (const [r, want] of [[{ host: '10.72.0.1.', port: 2222 }, 'same'], [{ host: '10.72.0.1', port: 22 }, 'not-found'], [{ host: '010.72.0.1', port: 2222 }, 'not-found'], [{ host: '', port: 2222 }, 'not-found']]) assert.equal(await go({ key: 'bm:central-1', channel: 'ssh', family: 'linux', ...r }, { match: 'host' }), want, JSON.stringify(r));
  for (const [host, want] of [['HTTPS://10.72.0.9:443', 'same'], ['10.72.0.9:8443', 'not-found']]) assert.equal(await go({ key: 'idrac:central-1', channel: 'idrac', host }, { match: 'host' }), want, host);
  const win = saveBm({ name: 'spot-win', host: '10.72.0.2', port: 22, os: 'windows', username: 'Administrator', password: 'x' }); saveBm({ name: 'spot-fwd', host: '10.72.0.2', port: 2222, password: 'x' });   // 한 주소에 Windows 와, 포트로 넘겨 주는 Linux
  const mixed = [['ssh', 2222, 'linux', 'root'], ['winrm', 5986, 'windows', 'Administrator', 22], ['ssh', 22, 'linux', 'root']]; const send = (tag, list) => Cs.syncStoredMany(list.map(([channel, port, family, account, sshPort], i) => ({ row: { key: `bm:c${i}`, host: '10.72.0.2', channel, port, family, ...(sshPort ? { sshPort } : {}) }, account, value: `${tag}-${i}` })), { match: 'host' }); const both = await send('Mixed', mixed);
  assert.deepEqual([both.map((r) => r.updated.length), bmOf(win).password, Reg.listBmServersRaw().find((s) => s.name === 'spot-fwd').password], [[1, 1, 0], 'Mixed-1', 'Mixed-0'], 'SSH 22 는 계정 이름이 다른 Windows 항목이다');
  // 등록부의 SSH 포트를 모르는 묶음(옛 중앙)이면 포트로 갈라진 Windows 항목은 같은 서버인지 확실하지 않다 — 바꾸기 전의 값도 모르므로 덮지 않는다
  const old = await send('Older', mixed.map((x) => x.slice(0, 4))); assert.deepEqual([old.map((r) => [r.updated.length, r.skipped.map((k) => k.code)]), bmOf(win).password], [[[1, []], [0, ['same-host-unsure']], [0, ['other-account']]], 'Mixed-1']);
});

test('등록 번호는 기록 번호(key)를 잘라 얻지 않는다 — 꼬리(~2)가 붙은 기록도 자기 등록 줄 · 자기 VM 을 찾는다 · 번호가 없는 옛 회차는 key 가 곧 등록 번호다', async () => {
  const id = saveBm({ name: 'tail', host: '10.73.0.1' }); const go = async (row, how) => (await Cs.syncStoredMany([{ row, account: 'root', value: NEW }], how))[0].updated; const ssh = { channel: 'ssh', host: '10.73.0.1', port: 22, family: 'linux' };
  assert.deepEqual(await Cs.storedUses({ key: `bm:${id}~2`, reg: `bm:${id}` }, 'root'), [{ where: 'bmstor', source: 'server' }]); assert.deepEqual(await go({ key: `bm:${id}~2`, reg: `bm:${id}`, ...ssh }), ['bmstor']); assert.equal(bmOf(id).password, NEW); assert.deepEqual(await go({ key: `bm:${id}`, ...ssh }), [], '이미 그 값이다'); saveBm({ id, name: 'tail', host: '10.73.0.1', password: 'x' }); assert.deepEqual(await go({ key: `bm:${id}`, ...ssh }), ['bmstor']);
  must(I.addServer({ id: 'y-tail', name: 'tail', host: 'https://10.73.0.9', username: 'root', password: 'x' })); assert.deepEqual(await go({ key: 'idrac:y-tail~2', reg: 'idrac:y-tail', channel: 'idrac', host: 'https://10.73.0.9' }), ['idrac']);
  G.saveGpuGuestSettings({ vcenters: { vcY: { username: 'root', password: 'x' } } }); const own = (vm) => { Cs.flushGuestCopies(); return G.resolveVmCreds(G.loadGpuGuestSettings(), 'vcY', vm)?.password; };
  assert.deepEqual(await go({ key: 'vm:vcY:vm-7~2', reg: 'vm:vcY:vm-7', vcenterId: 'vcY', family: 'linux' }), ['gpu-guest']); assert.deepEqual([own('vcY:vm-7'), own('vcY:vm-7~2'), own('vcY:vm-8')], [NEW, 'x', 'x']);
  // 엣지로 간 묶음도 등록 번호를 쓴다
  const r = await Cs.syncEdgeStored({ mode: 'change', enabled: true, targets: [{ key: 'vm:vcY:vm-9~2', reg: 'vm:vcY:vm-9', vcenterId: 'vcY', family: 'linux', channel: 'guest' }], results: [{ key: 'vm:vcY:vm-9~2', accounts: [{ account: 'root', state: 'changed' }] }], secrets: { 'vm:vcY:vm-9~2': { plan: { root: NEW } } } });
  assert.deepEqual([r.updated, own('vcY:vm-9')], [1, NEW]);
  // 실행기는 회차에 적힌 등록 번호 · 주소를 넘긴다(회차의 줄 번호가 등록 번호와 달라도 자기 줄을 찾는다)
  const back = saveBm({ name: 'tail-2', host: '10.73.0.2' }); const h = await halfDone('os', `bm:${back}`); db.run("UPDATE op_targets SET ref = json_set(ref, '$.reg', ?, '$.host', '10.73.0.1') WHERE op_id = ? AND key = ?", `bm:${id}`, h.id, h.t.key); db.run("UPDATE recs SET reg = ?, host = '10.73.0.1' WHERE key = ?", `bm:${id}`, h.t.key); put({ ip: '10.73.0.1' }, { acc: h.sv.acc }); saveBm({ id, name: 'tail', host: '10.73.0.1', password: 'x' });
  await verify(h.id); assert.deepEqual([bmOf(id).password, bmOf(back).password], [await val(h.t.key, 'root'), C[0]]);
});

test('공통 값(iDRAC 스캔 대역) — 저장된 계정 이름이 다른 장비가 섞여 있으면 그 장비는 이 값으로 검증된 것이 아니다: 공통 값을 바꾸지 않는다 · 모두 같으면 바꾼다', async () => {
  const range = (id) => ({ id, datacenterId: 'dc1', ranges: [], username: 'root', password: 'Old#Range-1' });
  const close = async (campaign, names) => {
    await reset({ credSync: true }); const rows = names.map((_, i) => B.idr(`${campaign}-${i}`, 'root')); for (const t of rows) put(t, { acc: { root: C[0] } });
    const o = await O.createOp({ campaign, kind: 'idrac', method: 'single', singleScope: 'all', candidates: C, pilotCount: 5 }, { by: 'alice', _targets: { rows } }); for (const { key } of rows) { await L.planValues(o.id, campaign, [{ key, account: 'root', value: NEW, name: key, ip: '', corp: 'vc1', kind: 'idrac' }], { by: 'alice' }); await L.markSent(o.id, key, 'root'); assert.equal((await L.commitVerified(o.id, campaign, key, 'root', {})).ok, true); }
    const saved = []; const r = await Cs.syncSharedForOp(o.id, { _deps: { keyStore: { listAccountsRaw: () => [] }, idrac: { loadRegistry: () => names.map((username, i) => ({ id: `${campaign}-${i}`, username, scanRangeId: 'r1' })), isHpeEntry: () => false, makeScanReplaceScope: ({ scanRangeId }) => (x) => x.scanRangeId === scanRangeId }, scanRanges: { listScanRanges: () => [range('r1')], getScanRangeRaw: range, saveScanRanges: (b) => { saved.push(b.id); return { ok: true }; } } } });
    return [r.scanRanges, saved];
  };
  assert.deepEqual([await close('y-same', ['root', 'root']), await close('y-other', ['root', 'monitor'])], [[{ updated: 1, stale: 0, failed: 0 }, ['r1']], [{ updated: 0, stale: 1, failed: 0 }, []]]);
});

test('진짜 접속 코드(묶음 실행기 → vCenter 로그인)로도 같다 — 고유 번호는 로그인할 때 읽는 서비스 정보의 것이라 요청이 늘지 않고, 게스트 · 호스트에는 아무것도 가지 않는다', async () => {
  const seen = []; const wrap = (x) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${x}</soapenv:Body></soapenv:Envelope>`;
  const ref = (t) => `<${t[0].toLowerCase()}${t.slice(1)} type="${t}">${t}</${t[0].toLowerCase()}${t.slice(1)}>`;
  const srv = http.createServer((q, s) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => {
    const op = /<(\w+) xmlns="urn:vim25"/.exec(b)?.[1] || '?'; seen.push(op); const say = (code, x, h = {}) => { s.writeHead(code, { 'content-type': 'text/xml', ...h }); s.end(wrap(x)); };
    if (op === 'RetrieveServiceContent') return say(200, `<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder>${['PropertyCollector', 'ViewManager', 'SessionManager', 'GuestOperationsManager'].map(ref).join('')}<about><name>VMware vCenter Server</name><version>8.0.3</version><apiType>VirtualCenter</apiType><instanceUuid>${VC_B}</instanceUuid></about></returnval></RetrieveServiceContentResponse>`);
    if (op === 'Login') return say(200, '<LoginResponse xmlns="urn:vim25"><returnval/></LoginResponse>', { 'set-cookie': 'vmware_soap_session=y' });
    if (op === 'Logout') return say(200, '<LogoutResponse xmlns="urn:vim25"/>');
    const vmAsked = b.includes('config.instanceUuid'); const prop = (n, v) => `<propSet><name>${n}</name><val xsi:type="xsd:string">${v}</val></propSet>`;
    if (op === 'RetrieveProperties' && (vmAsked || b.includes('authManager'))) return say(200, `<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="x">x-1</obj>${vmAsked ? prop('config.instanceUuid', VM_B) : ['processManager', 'fileManager', 'authManager'].map((n) => prop(n, `${n}-1`)).join('')}</returnval></RetrievePropertiesResponse>`);
    return say(500, '<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>x</faultstring><detail><SystemErrorFault xmlns="urn:vim25" xsi:type="SystemError"/></detail></soapenv:Fault>');
  }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); closing.push(() => { srv.closeAllConnections?.(); srv.close(); });
  const file = path.join(B.tmp, 'vcenters.json'); const was = fs.existsSync(file) ? fs.readFileSync(file) : null; process.env.SSRF_ALLOW_LOOPBACK = 'true'; X._setChannelsForTest(null);
  fs.writeFileSync(file, JSON.stringify({ vcenters: [{ id: 'vcY', name: 'vcY', host: `http://127.0.0.1:${srv.address().port}`, username: 'svc', password: 'x' }] }));
  const vm = (vcUuid) => input({ key: 'vm:vcY:vm-1', vcenterId: 'vcY', vcUuid }); const host = (vcUuid) => ({ key: 'esxi:vcY:host-1', channel: 'esxi', family: 'device', vcenterId: 'vcY', moref: 'host-1', host: '10.89.0.1', vcUuid, tries: [{ account: 'root', fp: '', value: '' }], want: { extra: [] }, plan: { root: NEW }, opts: { revert: false } });
  try {
    for (const mode of ['precheck', 'change']) { seen.length = 0; const rs = await X.runBatch({ mode, targets: [vm(VC_A), host(VC_A)] }); assert.deepEqual([rs.map((r) => [r.state, r.reason]), seen], [[['unreachable', 'other-vcenter'], ['unreachable', 'other-vcenter']], ['RetrieveServiceContent', 'Login', 'Logout']], mode); }
    for (const id of [VC_B, '', undefined]) { seen.length = 0; const rs = await X.runBatch({ mode: 'precheck', targets: [vm(id), host(id)] }); assert.ok(rs.every((r) => r.reason !== 'other-vcenter') && seen.length > 3, `막지 않는다 ${id} ${JSON.stringify(rs.map((r) => r.reason))} ${seen}`); }
    // 같은 vCenter 인데 그 번호의 VM 이 다르다 — 물어본 것은 VM 과 관리자 참조뿐이고, 비밀번호를 실은 요청은 없다. 같은 VM 이면 게스트까지 간다
    const asked = async (vmUuid) => { seen.length = 0; const [r] = await X.runBatch({ mode: 'change', targets: [{ ...vm(VC_B), vmUuid }] }); return [r.reason, seen.join(' ')]; };
    assert.deepEqual(await asked(VM_A), ['target-gone', 'RetrieveServiceContent Login RetrieveProperties RetrieveProperties Logout']);
    const [why, ops] = await asked(VM_B.toUpperCase()); assert.notEqual(why, 'target-gone'); assert.match(ops, /^RetrieveServiceContent Login RetrieveProperties RetrieveProperties ValidateCredentialsInGuest /);
  } finally { delete process.env.SSRF_ALLOW_LOOPBACK; if (was) fs.writeFileSync(file, was); else fs.rmSync(file, { force: true }); }
});
