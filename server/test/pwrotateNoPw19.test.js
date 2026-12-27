import './_isolateConfig.js';
/**
 * 관리자 비밀번호 일괄 변경(pwrotate) · SSH 한 번만 모드 — 19회차 반증(R19) 결과와 사용자 결정(2026-12-24) 반영.
 *
 *  · PN-M1(중간): 세션 안의 `su` 가 비밀번호를 **묻지 않고** 받아 주면(빈 비밀번호 + nullok · pam_wheel trust · root 의 su) 끝 코드만 보던 판은
 *    틀린 root 후보가 '맞은 값'(시도 기록 ok · 원장의 이전 값 · 되돌리기 값)이 되고, 묻지 않는 su 로 확인한 새 값이 '검증됨' 이었다.
 *    이제 `linux.js trySu` 가 su 뒤에 표준 입력을 한 줄 더 읽어 su 가 값을 읽었는지 가른다('pw-unasked' — 로캘 · 문구에 기대지 않고 · su 를 한 번 더 하지 않는다). 그 답은 `suLogin` 이 로그인 판정으로 바꾼다.
 *  · 결정 ②(PN-L3): 다른 계정의 거부가 실제로 나갔으면 사유는 '후보 불일치'(no-password 와 같은 자리 — 변경 단계 차단기가 센다) · 묻지 않고 받아 준 계정은 대상 메모(unasked).
 *    held 가 섞이면 acct-held(풀리는 시각 메모).
 *  · 결정 ③(PN-L6 = R18-L5): 첫 요소 keyboard-interactive 도 **한 대화에 프롬프트가 둘 이상이거나 둘째 대화부터**는 프롬프트를 판정한다(첫 대화의 프롬프트 하나는 예전처럼).
 *    R18-L4 의 표(15개 중 7개 어긋남)도 같은 판정에서 고친다.
 *  · 시험 공백 P13: 검증 대기의 까닭 셋(via-rejected · acct-held · pw-unasked)의 순위.
 * 실제 ssh2 서버(127.0.0.1)와 실제 chSsh · sshExec · linux.js · 엔진 · 러너로 본다. 서버가 받은 명령은 `_pwSshBox.js` 가 실제 `/bin/sh` 로 돌린다 — 가짜 su 는 실제 su 처럼 '묻는 su 는 값 줄을 읽고 · 묻지 않는 su 는 읽지 않는다'
 *   (이 컨테이너의 실제 su · PAM 으로 확인한 꼴 — 빈 비밀번호 + nullok 계정은 비root 의 su 가 묻지 않고 0 · root 의 su 는 묻지 않음). 맨 아래 시험 하나는 실제 su(root 일 때만)로 본다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrotate-nopw19-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
process.env.SSH_HOSTKEY_POLICY = 'observe';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const { Server } = (await import('ssh2')).default;
const { ed25519Key } = await import('./_sshKeyFixtures.js');
const { sshBox, linuxBox, closeBoxes } = await import('./_pwSshBox.js');
const SX = await import('../src/proxy/sshExec.js');
const C = await import('../src/pwrotate/classify.js');
const Lx = await import('../src/pwrotate/linux.js');
const { createSshChannel } = await import('../src/pwrotate/chSsh.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { heldNote } = await import('../src/pwrotate/acctHold.js');
const X = await import('../src/pwrotate/exec.js');
const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const E = await import('../src/pwrotate/edgeOps.js');
const St = await import('../src/pwrotate/settings.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const db = await pwDb();

/* ── 가짜 SSH 서버 — 계정마다 인증 꼴 · su 가 묻는지 · sudo 가능 여부. 서버 넷(같은 계정표)을 띄운다(회차 시험의 대상 넷) ── */
// mode: 'pw' = password 만 · 'none' = 무엇이든 받아 줌(PermitEmptyPasswords) · 'ki' = keyboard-interactive(ki: [[프롬프트 글…], …] 대화마다 · 답과 무관하게 끝에 받아 줌/거부)
const users = new Map(); const seen = []; const execs = []; const kiGot = []; const conns = new Set();
// 표의 칸(_pwSshBox.js): suLax = 그 계정으로 하는 su 가 묻지 않는다 · nopasswd = 묻지 않는 sudo · sudo = 묻는 sudo · noHash = 해시를 대조할 도구가 없는 서버 · noShadow = 해시를 아예 볼 수 없는 서버
const box = sshBox(users, { lax: (a) => !!users.get(a)?.suLax, nopasswd: (u) => !!users.get(u)?.nopasswd, onRun: (u, kind) => { execs.push(`${u}|${kind}`); } });
const onAuth = (x, setWho) => {
  const u = users.get(x.username); setWho(x.username); seen.push(`${x.username}|${x.method}`);
  if (!u) return x.reject(['password']);
  if (u.mode === 'none') return x.accept();
  if (u.mode === 'ki' || u.mode === 'pki') {
    // pki — 25회차: AuthenticationMethods password,keyboard-interactive(비밀번호가 맞으면 부분 성공 뒤 k-i) · 대화는 프롬프트 배열이거나 { title, instr, ps }(제목 · 안내 글)
    if (u.mode === 'pki' && x.method === 'password') return x.password === u.pw ? x.reject(['keyboard-interactive'], true) : x.reject(['password']);
    if (x.method !== 'keyboard-interactive') return x.reject([u.mode === 'pki' ? 'password' : 'keyboard-interactive']);
    const rounds = u.ki || []; let i = 0;
    const next = () => {
      if (i >= rounds.length) return u.kiAccept ? x.accept() : x.reject(['keyboard-interactive']);
      const r = rounds[i++]; const list = Array.isArray(r) ? r : r.ps;
      const ps = list.map((p) => ({ prompt: p, echo: false }));
      const done = (ans) => { kiGot.push((ans || []).map((a) => (a === u.pw ? '<비밀번호>' : a ? '<다른 값>' : '<빈 답>'))); next(); };
      return Array.isArray(r) ? x.prompt(ps, done) : x.prompt(ps, r.title || '', r.instr || '', done);
    };
    return next();
  }
  if (x.method !== 'password') return x.reject(['password']);
  return x.password === u.pw ? x.accept() : x.reject(['password']);
};
const handler = (c) => {
  let who = ''; conns.add(c);
  c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => onAuth(x, (w) => { who = w; }));
  c.on('ready', () => c.on('session', (acc) => {
    const s = acc();
    s.on('exec', box.onExec(() => who));
  }));
};
const servers = [];
for (let i = 0; i < 4; i += 1) { const sv = new Server({ hostKeys: [ed25519Key().pem] }, handler); await new Promise((r) => { sv.listen(0, '127.0.0.1', r); }); servers.push(sv); }
after(async () => { for (const c of conns) { try { c.end(); } catch { /* */ } } await Promise.all(servers.map((sv) => new Promise((r) => { sv.close(r); }))); closeBoxes(); });
const PORTS = servers.map((sv) => sv.address().port); const PORT = PORTS[0];
const T = (o = {}) => ({ key: 'bm:nopw19', family: 'linux', host: '127.0.0.1', port: PORT, ...o });
const reset = (table) => { users.clear(); for (const [k, v] of Object.entries(table)) users.set(k, { ...v }); seen.length = 0; execs.length = 0; kiGot.length = 0; };

/* ══════════════════ linux.js — su 가 값을 읽었는지(실제 셸 · su 를 셸 함수로 흉내) ══════════════════ */

/** su 만 다른 서버 한 대(_pwLinuxBox.js) — '묻는 su(값 한 줄을 읽음)' · '묻지 않는 su(읽지 않음)' · '묻지 않고 거절하는 su'. 명령은 실제 sh 로 돈다. */
const suBox = ({ lax = false, want = 'Right#1', ttyOnly = false } = {}) => linuxBox({ pw: { root: want }, su: ttyOnly ? 'refuse' : lax ? 'trust' : 'ask', suSay: 'su: must be run from a terminal' });
/** 그 서버의 su 로 확인한 로그인 판정 — [판정, 값을 인증에 넣었는가]. */
const suSays = async (f, sh, value) => { const l = Lx.suLogin(await Lx[f](sh, 'root', value)); return [l.login, l.sent]; };

test('linux.js trySu · trySuDropped — su 가 값을 읽었는지로 가른다: 묻지 않고 받아 줌은 pw-unasked(값의 판정 아님) · 묻지 않은 채 실패는 error(보내지 않음) · 표지가 없으면 끝 코드 0 이어도 error', async () => {
  for (const f of ['trySu', 'trySuDropped']) {
    assert.deepEqual(await suSays(f, suBox().sh, 'Right#1'), ['ok', true], `${f}: 묻는 su · 맞는 값`);
    assert.deepEqual(await suSays(f, suBox().sh, 'Wrong#1'), ['reject', true], `${f}: 묻는 su · 틀린 값`);
    assert.deepEqual(await suSays(f, suBox({ lax: true }).sh, 'Wrong#1'), ['pw-unasked', false], `${f}: 수정 전 'ok'(틀린 값이 맞은 값이 됐다)`);
    assert.deepEqual(await suSays(f, suBox({ ttyOnly: true }).sh, 'Right#1'), ['error', false], `${f}: 묻지 않고 실패(터미널 요구) — 거부가 아니다`);
  }
  // 값은 명령줄에 없고(표준 입력) · 출력은 표지 한 줄뿐(값을 되비치지 않는다)
  for (const lax of [true, false]) {
    const s = suBox({ lax }); const said = []; await Lx.trySu({ exec: async (...a) => { const r = await s.sh.exec(...a); said.push(r.stdout, r.stderr); return r; } }, 'root', 'Secret#Never1');
    assert.equal(s.cmds.length, 1); assert.equal([...s.cmds, ...said].some((x) => x.includes('Secret#Never1')), false);
  }
  // 표지를 받지 못한 결과(시한 · 끊김 · 옛 꼴) — 끝 코드가 0 이어도 '맞음' 이 아니다
  const bare = { async exec() { return { code: 0, stdout: '', stderr: '' }; } };
  assert.equal((await suSays('trySu', bare, 'X#1'))[0], 'error');
  // 묻지 않은 채 '인증 실패' 문구로 끝난 su(묻기 전 거절 — pam_access 등)는 그 값을 본 적이 없다 — 거부로 적지 않는다(예전에는 맞는 값이 거부가 될 수 있었다)
  assert.deepEqual(await suSays('trySu', linuxBox({ su: 'refuse', suSay: 'su: Authentication failure' }).sh, 'X#1'), ['error', false]);
});

test('실제 su(root 로 돌 때) — root 의 su 는 비밀번호를 묻지 않는다(pam_rootok): 값을 읽지 않은 것으로 가른다(pw-unasked)', { skip: process.getuid?.() !== 0 || spawnSync('sh', ['-c', 'command -v su']).status !== 0 }, async () => {
  const realSh = { async exec(cmd, _t, o = {}) { const r = spawnSync('sh', ['-c', cmd], { input: o.stdin || '' }); return { code: r.status, stdout: r.stdout.toString(), stderr: r.stderr.toString() }; } };
  assert.deepEqual(await suSays('trySu', realSh, 'Not#TheRootValue1'), ['pw-unasked', false], '수정 전: ok');
});

/* ══════════════════ 엔진(실제 chSsh · sshExec · linux.js) — PN-M1 ══════════════════ */

test('PN-M1 ① 기존 값 찾기 — SSH 는 비밀번호를 물어 맞음 · root 의 su 가 묻지 않음: 틀린 root 후보는 맞은 값이 아니다(시도 기록 · rootFp 없음 · 승격 안 함 · 제외 pw-unasked)', async () => {
  const ch = createSshChannel();
  const tries = [{ account: 'admin', fp: 'fpadminreal1', value: 'AdminReal#1' }];
  for (const mode of ['precheck', 'change']) {
    reset({ admin: { mode: 'pw', pw: 'AdminReal#1' }, root: { mode: 'pw', pw: '', suLax: true } });
    const r = await runTarget(ch, T({ tries, rootTries: [{ fp: 'fprootWRONG1', value: 'RootWrong#1' }], want: { root: true, login: false, extra: [] }, plan: { root: 'RootNew#1' }, opts: {} }), mode);
    assert.deepEqual([r.state, r.reason], ['excluded', 'pw-unasked'], `${mode} — 수정 전: ${mode === 'change' ? "changed · 원장 이전 값 = 틀린 후보" : 'pending · combo rfp'}`);
    assert.deepEqual(r.attempts.map((a) => `${a.account} ${a.fp} ${a.result}`), ['admin fpadminreal1 ok'], '수정 전: su:root fprootWRONG1 ok');
    assert.equal(r.survey?.rootFp, undefined, '맞은 root 후보 지문이 없다');
    assert.equal(r.survey?.escalation, 'none');
    assert.deepEqual(r.unasked, ['su:root'], '대상 메모로 갈 사실');
    assert.equal(execs.includes('admin|change'), false, `${mode}: 변경 명령 0`);
  }
  // 대조 — su 가 묻는 서버: 맞는 root 값이면 예전대로 su 로 승격 · 틀린 값이면 거부로 적는다
  reset({ admin: { mode: 'pw', pw: 'AdminReal#1' }, root: { mode: 'pw', pw: 'RootReal#1' } });
  const ok = await runTarget(ch, T({ tries, rootTries: [{ fp: 'fprootREAL01', value: 'RootReal#1' }], want: { root: true, login: false, extra: [] }, opts: {} }), 'precheck');
  assert.deepEqual([ok.state, ok.survey.escalation, ok.survey.rootFp, ok.attempts.map((a) => `${a.account} ${a.result}`), ok.unasked], ['pending', 'su', 'fprootREAL01', ['admin ok', 'su:root ok'], undefined]);
  reset({ admin: { mode: 'pw', pw: 'AdminReal#1' }, root: { mode: 'pw', pw: 'RootReal#1' } });
  const bad = await runTarget(ch, T({ tries, rootTries: [{ fp: 'fprootWRONG1', value: 'RootWrong#1' }], want: { root: true, login: false, extra: [] }, opts: {} }), 'precheck');
  assert.deepEqual([bad.state, bad.reason, bad.attempts.map((a) => `${a.account} ${a.result}`)], ['excluded', 'no-escalation', ['admin ok', 'su:root reject']]);
  // sudo(비밀번호 묻는 sudo)로 승격되면 root 후보를 su 로 넣지 않는다 — trySudo 는 권한을 얻는 길이지 값의 근거가 아니다(시도 기록 · 지문에 들지 않는다)
  reset({ admin: { mode: 'pw', pw: 'AdminReal#1', sudo: true }, root: { mode: 'pw', pw: '', suLax: true } });
  const sudo = await runTarget(ch, T({ tries, rootTries: [{ fp: 'fprootWRONG1', value: 'RootWrong#1' }], want: { root: true, login: false, extra: [] }, opts: {} }), 'precheck');
  assert.deepEqual([sudo.state, sudo.survey.escalation, sudo.attempts.map((a) => `${a.account} ${a.result}`), execs.filter((e) => e.endsWith('|su'))], ['pending', 'sudo', ['admin ok'], []]);
});

test('PN-M1 ② 검증 — 경유(admin)는 물어 맞음 · root 의 su 가 묻지 않음: 틀린 새 값이 검증됨이 아니다(검증 대기 · pw-unasked · 보내지 않은 값)', async () => {
  const ch = createSshChannel();
  reset({ admin: { mode: 'pw', pw: 'AdminReal#1' }, root: { mode: 'pw', pw: '', suLax: true } });
  const v = await verifyTarget(ch, T({ verify: [{ account: 'root', value: 'NotTheRootValue#9', direct: false }], via: { account: 'admin', value: 'AdminReal#1' } }));
  assert.deepEqual([v.state, v.accounts.map((a) => `${a.account} ${a.login} ${a.state}`)], ['verify-pending', ['root pw-unasked verify-pending']], '수정 전: root ok changed(원장 확정 길)');
  assert.deepEqual(v.unsent, ['root'], 'su 가 읽지 않은 값은 보낸 것이 아니다(경유 admin 은 보냈다)');
  assert.deepEqual(v.via, { account: 'admin', login: 'ok' });
  // 대조 — 묻는 su · 맞는 새 값
  reset({ admin: { mode: 'pw', pw: 'AdminReal#1' }, root: { mode: 'pw', pw: 'RootNew#1' } });
  const ok = await verifyTarget(ch, T({ verify: [{ account: 'root', value: 'RootNew#1', direct: false }], via: { account: 'admin', value: 'AdminReal#1' } }));
  assert.deepEqual([ok.state, ok.accounts.map((a) => `${a.account} ${a.login}`), ok.unsent], ['changed', ['root ok'], []]);
  // root 세션으로 경유하면 권한을 내려 su(trySuDropped) — 같은 판정
  reset({ root: { mode: 'pw', pw: 'RootReal#1' }, svc: { mode: 'pw', pw: '', suLax: true } });
  const dr = await verifyTarget(ch, T({ verify: [{ account: 'svc', value: 'Svc#Wrong1', fp: 'fpsvcwrong01', direct: false }], via: { account: 'root', value: 'RootReal#1', fp: 'fprootREAL01' } }));
  assert.deepEqual([dr.state, dr.accounts.map((a) => `${a.account} ${a.login}`), dr.attempts.map((a) => `${a.account} ${a.result}`)], ['verify-pending', ['svc pw-unasked'], ['root ok']], 'su 가 읽지 않은 값은 시도로 적지 않는다');
  //   병합: root 권한이 있으면 su 보다 해시 대조가 먼저다(이 계정은 칸이 비어 해시로도 모른다). 대조할 값은 그 명령의 표준 입력으로 나갔으므로 `unsent`(어디로도 내보내지 않음)에 들지 않는다 — 예전 기대는 ['svc']
  assert.deepEqual([execs, dr.unsent], [['root|probe', 'root|hash', 'root|su'], []]);
});

test('PN-M1 ③ 변경 뒤 확인 — 바꾼 계정의 su 가 묻지 않으면 검증됨이 아니다(검증 대기 · 사유 pw-unasked · 메모 su:<계정>)', async () => {
  const ch = createSshChannel();
  reset({ admin: { mode: 'pw', pw: 'AdminReal#1', nopasswd: true }, svc: { mode: 'pw', pw: 'SvcOld#1' } });
  const r = await runTarget(ch, T({ tries: [{ account: 'admin', fp: 'fpadminreal1', value: 'AdminReal#1' }], want: { root: false, login: false, extra: ['svc'] }, plan: { svc: 'SvcNew#1' }, opts: {}, probeAccounts: ['svc'] }), 'change');
  assert.deepEqual([r.state, r.accounts.map((a) => `${a.account} ${a.state}`)], ['changed', ['svc changed']], '대조 — 묻는 su 는 예전대로');
  // 병합: su 보다 해시가 먼저다 — 이 장면은 해시를 아예 볼 수 없는 서버여야 su 의 답까지 온다(대조가 되면 그것으로 확인하고, 변경 명령이 칸이 바뀐 것을 보았으면 '변경됨' 이다: 아래 두 대조)
  const change = (t) => { reset({ admin: { mode: 'pw', pw: 'AdminReal#1', nopasswd: true }, svc: { mode: 'pw', pw: 'SvcOld#1', suLax: true, ...t } }); return runTarget(ch, T({ tries: [{ account: 'admin', fp: 'fpadminreal1', value: 'AdminReal#1' }], want: { root: false, login: false, extra: ['svc'] }, plan: { svc: 'SvcNew#1' }, opts: {}, probeAccounts: ['svc'] }), 'change'); };
  const u = await change({ noShadow: true });
  assert.deepEqual([u.state, u.reason, u.accounts.map((a) => `${a.account} ${a.state} ${a.reason}`), u.unasked], ['verify-pending', 'pw-unasked', ['svc verify-pending pw-unasked'], ['su:svc']], '수정 전: changed(묻지 않는 su 로 검증됨)');
  assert.equal(u.accounts[0].loginNo, undefined, '확인 번호를 싣지 않는다(검증됨이 아니다)');
  assert.deepEqual([execs.filter((x) => x === 'admin|change').length, execs.includes('admin|su'), users.get('svc').pw], [1, true, 'SvcNew#1'], '변경은 한 번 나갔고 되돌리지 않는다');
  const byHash = await change({});
  assert.deepEqual([byHash.state, byHash.accounts.map((a) => `${a.account} ${a.state} ${a.reason} ${a.noAuth}`), byHash.unasked, execs.includes('admin|su')], ['changed', ['svc changed  true'], undefined, false], '대조 — 해시로 새 값을 확인했다(묻지 않는 su 는 부르지 않는다)');
  const moved = await change({ noHash: true });
  assert.deepEqual([moved.state, moved.accounts.map((a) => `${a.account} ${a.state} ${a.reason} ${a.loginNo}`), moved.unasked], ['changed', ['svc changed hash-changed undefined'], ['su:svc']], '대조 — 해시를 대조하지는 못하지만 변경 명령이 칸이 바뀐 것을 보았다: 변경됨 · 확인 번호 없음');
});

/* ══════════════════ 결정 ② — 사유 순위 · 메모 ══════════════════ */

test('결정 ② 엔진 — 다른 계정의 거부가 나갔으면 후보 불일치(auth-reject) · 묻지 않고 받아 준 계정은 unasked · 거부 · held 가 없을 때만 pw-unasked · held 가 섞이면 acct-held(풀리는 시각)', async () => {
  const ch = createSshChannel();
  reset({ root: { mode: 'none', pw: '' }, admin: { mode: 'pw', pw: 'AdminReal#1' } });
  const tries = [{ account: 'root', fp: 'fprootcand01', value: 'X#1' }, { account: 'admin', fp: 'fpadminbad01', value: 'Bad#1' }, { account: 'admin', fp: 'fpadminbad02', value: 'Bad#2' }];
  const c = await runTarget(ch, T({ tries, want: { root: true, login: true, extra: [] }, opts: {} }), 'precheck');
  assert.deepEqual([c.state, c.reason, c.survey.login, c.attempts.map((a) => `${a.account} ${a.result}`), c.unasked], ['mismatch', 'auth-reject', 'reject', ['admin reject', 'admin reject'], ['root']], '수정 전(R19 C): unreachable · pw-unasked');
  // 거부 없음 — 예전대로 닿지 못함 · pw-unasked
  reset({ root: { mode: 'none', pw: '' } });
  const only = await runTarget(ch, T({ tries: tries.slice(0, 1), want: { root: true, login: true, extra: [] }, opts: {} }), 'precheck');
  assert.deepEqual([only.state, only.reason, only.unasked], ['unreachable', 'pw-unasked', ['root']]);
  // held(장부가 막아 보내지 않은 후보) + pw-unasked — acct-held 가 사유 · 장부 갈래(풀리는 시각)를 싣는다(수정 전: 사유 pw-unasked · held 없음 — 풀리는 시각 메모가 실리지 않았다)
  const until = Date.now() + 10 * 60_000;
  const fake = { errorKinds: {}, tellsSecret: true, async open(_t, a) { return a === 'root' ? { login: 'pw-unasked' } : { login: 'held', held: { why: 'acct-cool', until } }; } };
  const h = await runTarget(fake, T({ tries: [{ account: 'root', fp: 'fprootcand01', value: 'X#1' }, { account: 'admin', fp: 'fpadmin0001', value: 'A#1' }], want: { root: true, login: true } }), 'precheck');
  assert.deepEqual([h.state, h.reason, h.held, h.unasked], ['unreachable', 'acct-held', { why: 'acct-cool', until }, ['root']]);
  assert.deepEqual(R.resultMemos(h), [heldNote(h.held), R.unaskedMemo(['root'], 'acct-held')], '대상 메모 — 장부 갈래 · 묻지 않고 받아 줌');
  assert.ok(R.resultMemos(h)[0].startsWith(R.HELD_MEMO_HEAD), '사전 점검이 다시 돌 때 떼는 머리 — acctHold.heldNote 의 글과 같다');
  assert.equal(R.resultMemos(h)[1].includes(' · '), false, '메모를 나누는 글자를 쓰지 않는다');
  assert.match(R.unaskedMemo(['root']), /sshd 와 PAM/); assert.equal(R.unaskedMemo(['root'], 'pw-unasked'), '비밀번호를 묻지 않고 받아 줌(root)', '사유가 이미 그 까닭이면 이름만(같은 글을 두 번 보이지 않는다)');
  // 2단계(more-auth)는 그대로 맨 앞
  const m = await runTarget({ errorKinds: {}, async open(_t, a) { return { login: a === 'root' ? 'pw-unasked' : a === 'admin' ? 'reject' : 'more-auth' }; } }, T({ tries: [...tries, { account: 'op', fp: 'fpopop0001', value: 'O#1' }], want: { root: true, login: true } }), 'precheck');
  assert.equal(m.reason, 'more-auth');
});

test('엣지 회신 정제 — unasked(계정 이름 · su:<계정>)만 받는다 · 모양이 아닌 것은 버린다', () => {
  const r = sanitizeResults('precheck', [{ key: 'k', state: 'mismatch', reason: 'auth-reject', attempts: [], unasked: ['root', 'su:root', 'root', 'bad name!', 7, { a: 1 }] }], ['k']).get('k');
  assert.deepEqual([r.state, r.reason, r.unasked], ['mismatch', 'auth-reject', ['root', 'su:root']]);
  assert.equal(sanitizeResults('change', [{ key: 'k', state: 'excluded', reason: 'pw-unasked', attempts: [], unasked: 'root' }], ['k']).get('k').unasked, undefined);
});

/* ══════════════════ 러너 · 원장(실제 chSsh · 실제 회차) ══════════════════ */

const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root';
const DEF = St.loadSettings();
const BASE_SET = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };
const row = (opId, key) => db.get('SELECT state, reason, reason_prev, detail, pre_state, pre_reason, combo FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const bmRow = (id, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip: '127.0.0.1', port: PORT, vcenterId: 'VC1', corp: 'VC1', corpName: 'VC1', exec: 'local', ad: 'unknown', twin: null, ...o });
const mkOp = (name, rows, linuxLogin = ['admin']) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });
const attRows = (key) => db.all('SELECT account, result FROM attempts WHERE key = ? ORDER BY rowid', key).map((a) => `${a.account} ${a.result}`);

test('러너 — 사전 점검(R19 A): root 의 su 가 묻지 않으면 제외 pw-unasked · combo 에 root 지문 없음 · su:root 시도 기록 없음 · 메모. (R19 C) 다른 계정 거부 + 묻지 않음은 후보 불일치 + 메모 · 다시 점검하면 그 메모를 거둔다', async () => {
  E._resetForTest(); R._resetRunnerForTest();
  await St.saveSettings({ ...St.loadSettings(), ...BASE_SET });
  X._setChannelsForTest(() => ({ ssh: createSshChannel() }));
  try {
    reset({ admin: { mode: 'pw', pw: OLD }, root: { mode: 'pw', pw: '', suLax: true } });
    const a = bmRow('nopw19a');
    const op = await mkOp('nopw19-사전 A', [a]);
    { const p = await R.startPrecheck(op.id); await p.done; }
    let r = row(op.id, a.key);
    assert.deepEqual([r.pre_state, r.pre_reason], ['excluded', 'pw-unasked'], `수정 전: pending · combo.rfp = 틀린 root 후보 — ${JSON.stringify(r)}`);
    assert.equal(JSON.parse(r.combo || '{}').rfp, undefined, 'combo 에 root 지문이 없다');
    assert.equal(attRows(a.key).some((x) => x.startsWith('su:root')), false, `su:root 시도 기록 없음 — ${attRows(a.key)}`);
    assert.match(r.detail || '', /^비밀번호를 묻지 않고 받아 줌\(su:root\)$/, '사유가 이미 pw-unasked — 메모는 이름만');
    await R.closeOp(op.id, { cancel: true });

    reset({ root: { mode: 'none', pw: '' }, admin: { mode: 'pw', pw: 'Adm#Real-x' } });   // 후보(OLD) 는 admin 에서 거부 · root 는 묻지 않음
    const c = bmRow('nopw19c');
    const op2 = await mkOp('nopw19-사전 C', [c], ['root', 'admin']);   // root 도 SSH 로 들어가 본다(묻지 않음) · admin 후보는 거부
    { const p = await R.startPrecheck(op2.id); await p.done; }
    r = row(op2.id, c.key);
    assert.equal(r.pre_state, 'mismatch', `수정 전: unreachable · pw-unasked — ${JSON.stringify(r)}`);
    assert.ok(['auth-reject', 'budget'].includes(r.pre_reason), `후보를 넣어 거부된 불일치(거부 뒤 상한이면 budget) — ${r.pre_reason}`);
    assert.match(r.detail || '', /비밀번호를 묻지 않고 받아 줌\(root\) — 그 계정의 값은 확인하지 않았습니다/);
    assert.ok(attRows(c.key).includes('admin reject'), '실제로 나간 거부는 시도 기록에');
    // 서버를 고쳤다(root 가 비밀번호를 묻고, root · admin 의 값이 첫 후보와 같다 — 앞 점검에서 쌓인 거부에 더 보태지 않고 곧바로 통한다) — 다시 점검하면 통과 · 앞 메모를 거둔다
    users.get('root').mode = 'pw'; users.get('root').pw = OLD; users.get('admin').pw = OLD;
    await R.retryTargets(op2.id, [c.key]).catch(() => null);
    { const p = await R.startPrecheck(op2.id, { all: true }); await p.done; }
    r = row(op2.id, c.key);
    assert.equal(r.pre_state, 'pending', JSON.stringify(r));
    assert.equal(/묻지 않고 받아 줌/.test(r.detail || ''), false, `앞 판정의 메모를 거둔다 — ${r.detail}`);
    await R.closeOp(op2.id, { cancel: true });
  } finally { X._setChannelsForTest(null); }
});

test('결정 ② 러너 — 변경 단계 차단기가 실제로 나간 거부를 센다: 묻지 않는 root + 거부된 admin 셋이면 연속 실패로 멈춘다(수정 전: 닿지 못함이라 세지 않고 넷 다 보냈다)', async () => {
  E._resetForTest(); R._resetRunnerForTest();
  await St.saveSettings({ ...St.loadSettings(), ...BASE_SET, batchSize: 1, concurrency: 1 });
  X._setChannelsForTest(() => ({ ssh: createSshChannel() }));
  try {
    // 점검은 첫 후보가 root 로 곧바로 통하는 서버로 한다 — 둘째 후보까지 가야 통하는 root 는 시도 상한의 셈(SSH 로 거부된 root 와 su:root 를 한 계정으로 센다)에 걸려 점검에서 멈춘다. 이 시험이 보는 것이 아니다
    reset({ admin: { mode: 'pw', pw: OLD }, root: { mode: 'pw', pw: OLD } });
    const rows = PORTS.map((port, i) => bmRow(`nopw19b${i}`, { port }));
    const op = await mkOp('nopw19-차단기', rows, ['root', 'admin']);
    { const p = await R.startPrecheck(op.id); await p.done; }
    for (const t of rows) assert.equal(row(op.id, t.key).pre_state, 'pending');
    assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
    // 바꾸기 전에 바깥에서: admin 비밀번호가 바뀌고(후보 거부) root 는 묻지 않게 됐다. 맞은 조합(combo)을 모르는 대상(옛 회차 · 점검 결과 없음)이라 변경 단계가 후보를 넣어 본다
    users.get('admin').pw = 'Changed#Outside-1'; users.get('root').mode = 'none';
    db.run('UPDATE op_targets SET combo = NULL WHERE op_id = ?', op.id);
    const w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done;
    const st = rows.map((t) => row(op.id, t.key));
    const done = st.filter((x) => x.state === 'mismatch');
    assert.ok(done.length >= 3, `세 대가 후보 불일치 — ${JSON.stringify(st.map((x) => [x.state, x.reason]))}`);
    for (const x of done) { assert.ok(['auth-reject', 'budget'].includes(x.reason), x.reason); assert.match(x.detail || '', /비밀번호를 묻지 않고 받아 줌\(root\)/); }
    assert.ok(st.some((x) => x.state === 'pending'), `차단기가 멈춰 넷째는 보내지 않았다 — ${JSON.stringify(st.map((x) => x.state))}`);
    assert.match(String((await O.getOp?.(op.id))?.note || db.get('SELECT note FROM ops WHERE id = ?', op.id)?.note || ''), /차단기: 연속 \d대 실패/);
    await R.closeOp(op.id);   // 변경을 시작한 회차는 취소할 수 없다 — 닫기로 끝낸다
  } finally { X._setChannelsForTest(null); await St.saveSettings({ ...St.loadSettings(), ...BASE_SET }); }
});

test('P13 — 검증 대기의 까닭은 경유 거부 > 장부 보류 > 묻지 않고 받아 줌 순(셋이 함께여도 · 둘씩이어도)', () => {
  const acc = (...l) => ({ accounts: l.map((login, i) => ({ account: `a${i}`, login, state: 'verify-pending' })) });
  const via = { viaRejected: true };
  assert.equal(R.waitReasonOf(via, acc('held', 'pw-unasked')), 'via-rejected');
  assert.equal(R.waitReasonOf({}, acc('pw-unasked', 'held')), 'acct-held');
  assert.equal(R.waitReasonOf({}, acc('pw-unasked')), 'pw-unasked');
  assert.equal(R.waitReasonOf(via, acc('pw-unasked')), 'via-rejected');
  assert.equal(R.waitReasonOf({}, acc('timeout')), '');
  assert.equal(R.waitReasonOf(via, { accounts: [{ account: 'a', login: 'ok', state: 'changed' }] }), '', '경유 거부라도 기다리는 계정이 없으면 까닭이 아니다');
});

/* ══════════════════ 결정 ③ — 첫 요소 keyboard-interactive 의 프롬프트 판정(sshExec 한 번만 모드) ══════════════════ */

const kiOpen = async (rounds, { accept = true, pw = 'Real#1', password = 'Real#1', mode = 'ki', single = true, maySend = undefined } = {}) => {
  reset({ root: { mode, ki: rounds, kiAccept: accept, pw } });
  let told = 0; let err = null; let ok = false;
  try { await SX.withSsh({ host: '127.0.0.1', port: PORT, username: 'root', password, readyTimeout: 8000, singlePasswordAttempt: single, ...(maySend ? { maySend } : {}), onPasswordSent: () => { told += 1; } }, async () => { ok = true; return {}; }); } catch (e) { err = e; }
  return { told, err, ok, got: kiGot.map((x) => x.join('+')) };
};

test('결정 ③ sshExec — 첫 대화의 프롬프트 하나는 예전처럼 답한다 · 한 대화에 둘 이상이거나 둘째 대화부터는 비밀번호 프롬프트에만 답한다', async () => {
  // 첫 대화 · 프롬프트 하나 — 글이 무엇이든 예전처럼 비밀번호로(낯선 장비의 로그인을 깨지 않는다 · 'Verification code' 하나만 묻는 서버는 한계)
  let r = await kiOpen([['Password: ']]);
  assert.deepEqual([r.ok, r.told, r.got], [true, 1, ['<비밀번호>']]);
  r = await kiOpen([['Verification code: ']], { accept: false });
  assert.deepEqual([r.ok, r.told, r.got], [false, 1, ['<비밀번호>']], '한계 — 첫 대화의 하나는 판정하지 않는다');
  // 한 대화에 둘(비밀번호 + 코드) — 아무것도 보내지 않는다(onPasswordSent 없음 · 인증 실패 꼴)
  r = await kiOpen([['Password: ', 'Verification code: ']]);
  assert.deepEqual([r.ok, r.told, r.got], [false, 0, []], '수정 전: 두 자리 모두 비밀번호(코드 실패 1)');
  assert.deepEqual([r.err?.code, SX.isSshAuthError(r.err), r.err?.partialAuth], ['SSH_SECOND_FACTOR', true, undefined]);
  // 한 대화에 둘 — 둘 다 비밀번호 프롬프트면 답한다(같은 값)
  r = await kiOpen([['Password: ', 'Password (again): ']]);
  assert.deepEqual([r.ok, r.told], [true, 1]);
  // 둘째 대화가 코드를 묻는다 — 답하지 않고 끝낸다(비밀번호는 첫 대화에 나갔다 — 판정 모름은 표지로만)
  r = await kiOpen([['Password: '], ['Verification code: ']]);
  assert.deepEqual([r.ok, r.told, r.got], [false, 1, ['<비밀번호>']], '수정 전: 코드 자리에도 비밀번호');
  // 20회차(반증 R20-H1 · 사용자 결정 '이번엔 예전 꼴'): 인증 실패 꼴이다 — 수집기 · 계정 탐침이 예전처럼 거부로 보고 멈춘다(19회차 판: 아니어서 주기마다 다시 보냈다).
  //   판정 모름은 표지(pwVerdictUnknown)로만 — 그것을 읽는 것은 pwrotate chSsh 뿐이다.
  assert.deepEqual([r.err?.code, SX.isSshAuthError(r.err), r.err?.pwVerdictUnknown], ['SSH_SECOND_FACTOR_UNSURE', true, true]);
  const { isAuthFailureText } = await import('../src/util/authGuard.js');
  assert.equal(isAuthFailureText(r.err?.message), true, '문구도 인증 실패로 읽힌다(글로만 가르는 호출부 · 엣지 결과)');
  assert.equal(SX.isSshAuthError({ message: r.err?.message }), true, '글만 남아도(엣지 결과 · 사용률 폴러) 인증 실패');
  // 21회차(R21-M1): 문구에 인증 실패 낱말을 넣는 것은 둘째 대화뿐 — 첫 대화(보내지 않음) · 부분 성공(맞음)은 19회차 문구 그대로(글로 가르는 호출부가 거부로 세지 않게)
  assert.equal(SX.isSshAuthError({ message: SX.SSH_LATER_FACTOR_TEXT }), true);
  for (const t of [SX.SSH_SECOND_FACTOR_TEXT, SX.SSH_FIRST_FACTOR_CODE_TEXT]) { assert.equal(SX.isSshAuthError({ message: t }), false, t); assert.equal(isAuthFailureText(t), false, t); }
  // 안내만 있는 대화(프롬프트 0개)는 세지 않는다 — 안내 뒤의 비밀번호 프롬프트 하나는 첫 대화처럼 답한다 · 비밀번호 뒤의 안내도 그대로
  r = await kiOpen([[], ['Password: ']]);
  assert.deepEqual([r.ok, r.told], [true, 1], '안내 → 비밀번호');
  r = await kiOpen([['Password: '], []]);
  assert.deepEqual([r.ok, r.told], [true, 1], '비밀번호 → 안내');
  r = await kiOpen([[], ['Verification code: ']]);
  assert.deepEqual([r.ok, r.told, r.got.filter(Boolean)], [true, 1, ['<비밀번호>']], '안내 뒤의 첫 프롬프트 하나는 첫 대화처럼(판정하지 않는다)');
  // 병합(main v3.131.5 — 또 묻는 서버): 둘째 대화의 **모르는 글**(빈 프롬프트 · 'Press enter' · PIN 등 코드 낱말이 없는 것)은 답한다 — 두 단계 서버와 가를 수 없다(맞는 비밀번호가 막히지 않게)
  r = await kiOpen([['Password: '], ['']]);
  assert.deepEqual([r.ok, r.told, r.got], [true, 1, ['<비밀번호>', '<비밀번호>']], '빈 프롬프트의 둘째 대화(19 ~ 23회차 판: 답하지 않고 끝냄)');
  // 24회차(반증 R24-M1 · 사용자 결정 '좁게'): 그 밖의 모르는 글(PIN · Response · 안내 · 이름 칸)에는 답하지 않는다 — 병합 첫 판은 답했다(코드 낱말에만 거부)
  for (const [rounds, sent] of [[[['Password: ', 'Enter PIN: ']], 0], [[['Username: ', 'Password: ']], 0], [[['Password: '], ['PIN: ']], 1], [[['Password: '], ['Enter your response: ']], 1], [[['Password: '], ['Push sent. Press enter when approved: ']], 1], [[['Password: '], ['PIN: '], ['PIN: '], ['PIN: ']], 1]]) {
    r = await kiOpen(rounds);
    assert.deepEqual([r.ok, r.told, r.got.length], [false, sent, sent], `${JSON.stringify(rounds)} — 병합 첫 판: 비밀번호를 그 자리에도 보냈다 · ${JSON.stringify(r.got)}`);
  }
  // 둘째 대화가 비밀번호 프롬프트면 결정 그대로 답한다(같은 값 — 한계: 다시 묻는 장비에는 두 번 나간다)
  r = await kiOpen([['Password: '], ['Password: ']]);
  assert.deepEqual([r.ok, r.got], [true, ['<비밀번호>', '<비밀번호>']]);
});

test('결정 ③ chSsh · 엔진 — 코드를 함께 물은 첫 대화는 more-auth(2단계 요구 · 보내지 않음 · 시도 기록 0 — 합칠 때 묶음 C 판) · 둘째 대화의 코드는 판정 모름(거부로 적지 않음)', async () => {
  const ch = createSshChannel();
  reset({ root: { mode: 'ki', ki: [['Password: ', 'Verification code: ']], pw: 'Real#1' } });
  let told = 0;
  const a = await ch.open(T(), 'root', 'Real#1', { onSecret: () => { told += 1; } });
  assert.deepEqual([a.login, told], ['more-auth', 0], '수정 전: reject(맞는 값이 거부된 값)');
  const t1 = await runTarget(ch, T({ tries: [{ account: 'root', fp: 'fprootREAL01', value: 'Real#1' }], want: { root: true, login: true } }), 'precheck');
  assert.deepEqual([t1.state, t1.attempts], ['unreachable', []], '시도 기록 0(수정 전: root reject — 그 값을 다시 넣지 않았다)');
  reset({ root: { mode: 'ki', ki: [['Password: '], ['Verification code: ']], pw: 'Real#1' } });
  const b = await ch.open(T(), 'root', 'Real#1', { onSecret: () => { told += 1; } });
  assert.notEqual(b.login, 'reject', `수정 전: reject — ${b.login}`); assert.equal(told, 1, '비밀번호는 보냈다');
  const t2 = await runTarget(ch, T({ tries: [{ account: 'root', fp: 'fprootREAL01', value: 'Real#1' }], want: { root: true, login: true } }), 'precheck');
  assert.equal(t2.attempts.some((x) => x.result === 'reject'), false, `거부로 적지 않는다 — ${JSON.stringify(t2.attempts)}`);
  assert.equal(t2.state, 'unreachable');
});

test('25회차 R25-M1 · L1 · L3 — 제목 · 안내 글의 코드 낱말도 본다 · 빈 프롬프트 답은 한 접속에 한 번 · 부분 성공 뒤 빈 프롬프트 · 공백만 · maySend 만 넘긴 호출부', async () => {
  let r;
  // M1: 안내 글에 코드를 묻는 말 + 빈 프롬프트(또는 'Password:') — 둘째 대화 · 여러 프롬프트에서 답하지 않는다(24회차 판: 비밀번호로 답함)
  r = await kiOpen([['Password: '], { instr: 'Enter the code from your authenticator app.', ps: [''] }]);
  assert.deepEqual([r.ok, r.told, r.got.length], [false, 1, 1], `안내의 코드 요청 — ${JSON.stringify(r.got)}`);
  r = await kiOpen([['Password: '], { title: 'OTP', ps: [''] }]);
  assert.deepEqual([r.ok, r.got.length], [false, 1], '제목 OTP');
  r = await kiOpen([['Password: '], { instr: 'Enter your one-time code', ps: ['Password: '] }]);
  assert.deepEqual([r.ok, r.got.length], [false, 1], '안내의 일회용 코드 + Password 프롬프트');
  r = await kiOpen([['Password: '], { instr: 'Local authentication failed, trying LDAP.', ps: ['Password: '] }]);
  assert.deepEqual([r.ok, r.got.length], [true, 2], '코드 낱말 없는 안내는 그대로(K1 의 두 단계 서버)');
  // L1: 빈 프롬프트 답은 한 접속에 한 번(판정한 대화) — [Password][''][''][''] 이 비밀번호 넷이었다
  r = await kiOpen([['Password: '], [''], [''], ['']]);
  assert.deepEqual([r.ok, r.got.length], [false, 2], `빈 프롬프트 되묻기 — ${JSON.stringify(r.got)}(24회차 판: 넷)`);
  r = await kiOpen([['Password: '], ['   ']], {});
  assert.deepEqual([r.ok, r.got.length], [true, 2], '공백만인 프롬프트도 빈 것(L3 A2)');
  // L3 A1: 부분 성공 뒤의 빈 프롬프트는 답하지 않는다(17회차 그대로 비밀번호 프롬프트만)
  r = await kiOpen([['']], { mode: 'pki' });
  assert.deepEqual([r.ok, r.got], [false, []], `부분 성공 뒤 빈 프롬프트 — ${JSON.stringify(r.got)}`);
  // L3 A3: maySend 만 넘긴 호출부도 같은 판정(24회차 R24-L2 — 지금 닿는 호출부는 없다 · 안전장치)
  r = await kiOpen([['Verification code: ']], { mode: 'pki', single: false, maySend: () => true });
  assert.deepEqual([r.ok, r.got], [false, []], `maySend 만 — 부분 성공 뒤 코드 자리에 보내지 않는다 · ${JSON.stringify(r.got)}`);
});

test('26회차 R26-L1 · L2 · L3 — 긴 안내의 끝 · 프롬프트 없는 대화로 먼저 온 안내 · 접힌 긴 프롬프트 · 한 대화의 빈 프롬프트 여럿', async () => {
  let r;
  r = await kiOpen([['Password: '], { instr: `${'Welcome to the secure gateway. '.repeat(7)}Enter verification code`, ps: [''] }]);
  assert.deepEqual([r.ok, r.got.length], [false, 1], '안내 앞 200자 밖의 코드 요청(25회차 판: 답함)');
  // 한계(실측): 프롬프트 없는 대화의 안내는 ssh2 가 스스로 답하고 이벤트를 내지 않아 판정 재료가 없다 — 그 뒤의 빈 프롬프트는 빈 프롬프트 규칙(한 번)대로 답한다
  r = await kiOpen([['Password: '], { instr: 'Enter the code from your authenticator app.', ps: [] }, ['']]);
  assert.deepEqual([r.ok, r.got.filter((x) => x).length], [true, 2], '프롬프트 없는 대화의 안내는 보이지 않는다(한계 — 문서)');
  r = await kiOpen([['Password: '], [`${'Notice: authorized use only. '.repeat(8)}\nPassword: `]]);
  assert.deepEqual([r.ok, r.got.length], [true, 2], '안내가 접힌 긴 프롬프트의 끝 Password(25회차 판: 막힘 — 보내지 않는 쪽)');
  r = await kiOpen([['Password: '], ['', '', '']]);
  assert.deepEqual([r.ok, r.got.length], [false, 1], '한 대화의 빈 프롬프트 셋(25회차 판: 셋 다 답함)');
  const t0 = process.hrtime.bigint(); for (let i = 0; i < 2000; i += 1) SX.isCodePrompt(`${'a '.repeat(50000)}otp`); assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 3000, '긴 입력도 1,000자로 묶인다');
  // 27회차 R27-L1 · L2 · L3: 가운데의 코드 낱말(400자 넘는 글) · 자른 자리의 조각 · 판정한 대화의 빈 프롬프트 셈
  r = await kiOpen([['Password: '], [`${'a'.repeat(243)} verification code ${'b'.repeat(243)}\nPassword: `]]);
  assert.deepEqual([r.ok, r.got.length], [false, 1], '가운데의 코드 낱말(26회차 판: 답함)');
  assert.equal(SX.isCodePrompt(`${'x '.repeat(250)}encode ${'y '.repeat(247)}y`), false, "자른 자리가 'en|code' 를 쪼개도 조각을 낱말로 읽지 않는다(걸친 토막은 버린다)");
  assert.equal(SX.isCodePrompt(`${'x '.repeat(400)}verification code ${'y '.repeat(400)}`), false, '1,000자 넘는 글의 한가운데는 보지 않는다(묶음 — 한계)');
  assert.equal(SX.isCodePrompt(`${'x '.repeat(400)}verification code`), true, '끝 500자 안은 본다');
  // (27회차의 '판정한 대화마다 빈 셈 +1' 변이 시험 [Password][Password][''] 는 28회차 답 상한(둘)으로 셋째가 막혀 그 변이는 동치가 됐다 — 답 상한 시험이 대신한다)
  r = await kiOpen([['Password: '], ['Password: '], ['']]);
  assert.deepEqual([r.ok, r.got.length], [false, 2], '답 상한 둘(28회차)');
  r = await kiOpen([['Password: '], { title: `${'T'.repeat(100)}`, instr: `${'z '.repeat(60)}enter the one-time code`, ps: [''] }]);
  assert.deepEqual([r.ok, r.got.length], [false, 1], '긴 제목 뒤의 안내도 본다(26회차 판: 합쳐 자르며 놓침)');
});

test('28회차(사용자 결정 \'답 상한\' · 반증 R28-L1 · L2) — 한 접속의 비밀번호 답은 둘까지 · 공백 판정 · 자를 곳 없는 글 · 제목 · 안내 따로 · 통째 상한', async () => {
  let r;
  r = await kiOpen([['Password: '], ['Password: '], ['Password: ']]);
  assert.deepEqual([r.ok, r.got.length, r.err?.code, SX.isSshAuthError(r.err), r.err?.pwVerdictUnknown], [false, 2, 'SSH_ASK_CAP', true, true], `거듭 묻기 셋째(27회차 판: 셋 다 답함) · ${JSON.stringify(r.got)}`);
  r = await kiOpen([['Password: ', 'Password (again): '], ['Password: ']]);
  assert.deepEqual([r.ok, r.got.length], [false, 1], '한 대화 둘 + 다음 대화 하나');
  r = await kiOpen([['Password: ', 'Password: ', 'Password: ']]);
  assert.deepEqual([r.ok, r.got.length, r.told], [false, 0, 0], '첫 대화 셋 — 보내지 않고 끝냄');
  assert.equal(r.err?.message, SX.SSH_ASK_CAP_FIRST_TEXT, "29회차 R29-L1: 까닭의 글(28회차 판: '코드를 물어')");
  assert.equal(SX.isSshAuthError({ message: r.err?.message }), false, '보내지 않았다 — 글로 가르는 호출부가 거부로 세지 않는다');
  r = await kiOpen([['Password: '], ['Password: ']]);
  assert.deepEqual([r.ok, r.got.length], [true, 2], '둘은 그대로(K1 의 두 단계 서버)');
  // R28-L2: 제목 · 안내 따로 — 안내 맨 앞의 이름 토막은 이름 자리다(이어 붙이면 둘째 토막이 되어 코드로 읽혔다)
  r = await kiOpen([['Password: '], { title: 'Login', instr: 'otp.example.com requires your password', ps: ['Password: '] }]);
  assert.deepEqual([r.ok, r.got.length], [true, 2], '안내의 맨 앞 이름 토막');
  // R28-L1: NBSP · 전각 공백도 빈칸 · 빈칸 없는 긴 글은 500자에서 자른다(통째로 버리지 않음) · 앞 조각 끝의 걸친 토막 · 통째 상한 1,000
  assert.equal(SX.isCodePrompt(`${'x\u00a0'.repeat(300)}verification code${'\u3000y'.repeat(300)}`), false, 'NBSP · 전각 공백도 빈칸(가운데는 묶음 밖)');
  assert.equal(SX.isCodePrompt(`otp${'x'.repeat(1200)}`), false, '빈칸 없는 긴 글 — 앞 500자의 첫 토막(otpxxx…)은 낱말이 아니다');
  assert.equal(SX.isCodePrompt(`verification code ${'x'.repeat(1200)}`), true, '빈칸 없는 뒤 조각이 있어도 앞 조각은 본다(28회차 전: 앞 500자가 통째로 버려짐)');
  assert.equal(SX.isCodePrompt(`${'x '.repeat(248)}codeshare ${'y '.repeat(260)}`), false, "앞 조각 끝의 걸친 토막('code|share')을 낱말로 읽지 않는다");
  assert.equal(SX.isCodePrompt(`${'a '.repeat(170)}otp${' b'.repeat(170)}`), true, '1,000자 안은 통째로(가운데의 코드 낱말)');
  assert.equal(SX.isCodePrompt(`pre ${'x\u00a0'.repeat(240)}otp\u00a0${'x\u00a0'.repeat(20)}${'z '.repeat(400)}`), true, '앞 조각을 자르는 자리는 NBSP 도 빈칸(일반 빈칸만 보면 맨 앞까지 물러나 otp 를 버렸다)');
  assert.equal(SX.isCodePrompt(`password_otp${'x'.repeat(1200)}`), true, '빈칸 없는 앞 조각은 500자에서 자른다(버리면 붙은 코드 낱말을 놓친다)');
  // 부분 성공 뒤: password 방식 하나 + 한 대화의 비밀번호 둘 = 셋 — 상한(둘)
  r = await kiOpen([['Password: ', 'Password: ']], { mode: 'pki' });
  assert.deepEqual([r.ok, r.got], [false, []], `password 방식도 셈에 든다 — ${JSON.stringify(r.got)}`);
  assert.deepEqual([r.err?.partialAuth, r.err?.pwVerdictUnknown], [true, undefined], '29회차 R29-L2: 부분 성공 뒤 상한은 비밀번호가 받아들여진 사실을 지킨다(pwrotate more-auth)');
  // 30회차 R30-M1: 그 오류는 인증 실패로 읽혀야 한다(사용률 · 한 번 로그인 수집기가 글로 가른다 — 아니면 주기마다 password 1 + k-i 1)
  r = await kiOpen([['Password: '], ['Password: ']], { mode: 'pki' });
  assert.deepEqual([r.ok, r.got.length, r.err?.message, SX.isSshAuthError({ message: r.err?.message }), r.err?.partialAuth, r.err?.pwVerdictUnknown], [false, 1, SX.SSH_PARTIAL_CAP_TEXT, true, true, undefined], `부분 성공 + 비밀번호 두 번(R30-M1 장면) · ${JSON.stringify(r.got)}`);
  // R29-L3: maySend 만 넘긴 호출부에도 상한
  r = await kiOpen([['Password: '], ['Password: '], ['Password: ']], { single: false, maySend: () => true });
  assert.deepEqual([r.ok, r.got.length], [false, 2], 'maySend 만 — 상한 둘');
  assert.equal(SX.isCodePrompt(`${'a '.repeat(195)}otp ${'b '.repeat(205)}`), true, '1,000자 안은 통째로 — 810자 · 390 자리의 코드 낱말(반증 반례)');
  assert.equal(SX.isCodePrompt(`${'x '.repeat(195)}${'a'.repeat(60)}/otp/${'a'.repeat(85)} ${'y '.repeat(180)}`), true, '1,000자 안은 자르지 않는다 — 앞 · 뒤 자르는 자리에 함께 걸친 긴 토막의 코드 낱말(자르면 토막째 버려진다)');
});

test('R18-L4 — isPasswordPrompt 표(수정 전 15개 중 7개 어긋남): 코드 낱말(one-time · OATH · 2차 · MOTP …)은 거르고, 계정 · 호스트 이름 속 code · token · otp 는 이름으로 본다', () => {
  const rows = [
    ['Password: ', true], ['Verification code: ', false], ["One-time password (OATH) for `root': ", false], ['One Time Password: ', false], ['Enter your one-time password: ', false],
    ['Second Factor: ', false], ['Enter PASSCODE: ', false], ['Password for svc_token@CORP.LOCAL: ', true], ['Password for decoder: ', true], ['(barcode01) Password: ', true],
    ['Duo two-factor login for root\n\nEnter a passcode or select one of the following options:\n 1. Duo Push\nPasscode or option (1-1): ', false], ["YubiKey for `root': ", false], ['2차 비밀번호: ', false], ['OTP 비밀번호: ', false], ['보안 비밀번호(MOTP): ', false],
    // 더한 줄 — 흔한 꼴과 경계
    ['(root@host01) Password: ', true], ['암호: ', true], ['비밀번호: ', true], ['Password for codesvc@CORP.LOCAL: ', true], ['Enter PIN: ', false], ['Password (OTP): ', false], ['Token password: ', false],
    ['Password for OTP: ', false], ['2단계 인증 비밀번호: ', false], ['x'.repeat(5000), false], ['Password for otp@corp.local: ', true], ['(token@host) Password: ', true],
    // 20회차 R20-L4(수정 전 판: 앞 여덟은 비밀번호로 답함 · 뒤 둘은 답하지 않음)
    ['1회용 비밀번호: ', false], ['일회 용 비밀번호: ', false], ['보안카드 비밀번호: ', false], ['OTPpassword: ', false], ['password_otp: ', false], ['SecurID Password: ', false], ['2factor password: ', false], ['Challenge password: ', false],
    ['Password for code-runner: ', true], ['Password (svc-code-deploy): ', true],
    ['Password for svc_token: ', true], ['Password for token_svc: ', true], ["root's password: ", true], ['Password for user-otp-bot: ', true],
    // 21회차 R21-L4
    ['Duo password: ', false], ['SMS password: ', false], ['2-factor password: ', false], ['secondfactor password: ', false], ['일회성 비밀번호: ', false], ['추가 인증 비밀번호: ', false],
    ['Password for mfa.svc: ', true], ['Password for otp.admin: ', true], ['(svc.token) Password: ', true], ['Password for CORP\\otp: ', true], ['token.example.com password: ', true], ["verify's password: ", false], ['Enter OTP. Password: ', false],   // verify's — 23회차부터 답하지 않음(밑말이 코드 낱말 — 'otp's' 와 가르지 못함 · 보내지 않는 쪽)
    // 22회차 R22-M1(21회차 판: 앞 여섯을 비밀번호로 답함 — 코드 자리로 비밀번호) · R22-L1(21회차 판: 뒤 셋에 답하지 않음)
    ['Password/OTP: ', false], ['OTP/Password: ', false], ['Password (MFA/OTP): ', false], ['Passcode/Password: ', false], ['Password.OTP: ', false], ["Enter 'otp' password: ", false],
    ['RSA key password: ', true], ['Dynamic DNS password: ', true], ['임시 비밀번호: ', true], ['Password for root.admin@corp: ', true], ['Password for svc\\backup: ', true],
    // 23회차 R23-L1(22회차 판: 앞 여섯을 비밀번호로 답함 — 이름이 올 자리가 아닌 토막을 이름으로 뺐다)
    ['Password and otp.code: ', false], ['Password + mfa.code: ', false], ['Password + OTP(v2.0): ', false], ['Password + v2.OTP: ', false], ['Password and OTP\\PIN: ', false], ["otp's password: ", false],
    ["admin's password: ", true], ["(svc.deploy's) password: ", true], ['Password for admin.: ', true], ['host.local OTP code password: ', false],
    ['Enter password (svc.token): ', true], ['Password (mfa.svc): ', true], ["(otp)admin's password: ", false],   // 괄호 자리의 이름 · 소유격은 토막 맨 앞에서만
  ];
  const bad = rows.filter(([p, want]) => SX.isPasswordPrompt(p) !== want).map(([p]) => JSON.stringify(p.slice(0, 50)));
  assert.deepEqual(bad, []);
  // 선형(길이를 먼저 자른다 — 외부 입력)
  const t0 = process.hrtime.bigint(); for (let i = 0; i < 2000; i += 1) SX.isPasswordPrompt(`${'@a '.repeat(3000)}password`); const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 2000, `긴 입력 2,000번 ${ms.toFixed(0)}ms`);
});

test('LOGIN · 사유 표 — su 의 pw-unasked 도 같은 사유(글에 su 가 든다 · 숫자 · 백틱 없음)', () => {
  assert.match(C.REASONS['pw-unasked'], /su/); assert.match(C.REASONS['pw-unasked'], /PAM/);
  assert.equal(/[`0-9]/.test(C.REASONS['pw-unasked']), false);
  assert.match(R.REVERIFY_LEFT.unasked('root'), /로그인이나 su/);
});
