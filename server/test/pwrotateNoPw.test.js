import './_isolateConfig.js';
/**
 * 관리자 비밀번호 일괄 변경(pwrotate) — SSH 통로가 **비밀번호를 받기 전에 받아 준 로그인**을 어떤 값의 근거로도 쓰지 않는다.
 *
 * 한 번만 모드(`proxy/sshExec.js singlePasswordAttempt`)는 먼저 'none' 으로 서버가 받는 방식을 묻고, 비밀번호를 **실제로 보냈을 때만** `onPasswordSent` 를 울린다.
 * 서버가 그 앞에서 로그인을 받아 주면(none 수락 — 빈 비밀번호 계정 + PermitEmptyPasswords · 질문 없는 keyboard-interactive — PAM) 로그인은 되지만
 * 넣은 값이 맞다는 근거는 없다. 고치기 전의 `pwrotate/chSsh.js open` 은 그 로그인을 `login: 'ok'` 로 돌려줘
 *   ① 기존 값 찾기: 아무 후보나 '맞은 값' 이 되어(시도 기록 ok · 점검의 combo) 그 값으로 바꾸고 원장의 이전 값에 올렸다
 *   ② 변경 뒤 확인: 새 값을 보내지 않고 '검증됨'(commitVerified)
 *   ③ 경유 계정 열기: 확인되지 않은 세션 안의 su 로 다른 계정을 '검증됨'
 *   ④ validate: 새 값을 확인하지 않고 'ok'
 * 이제 통로가 login 'pw-unasked' 로 돌려주고(세션은 쓰지 않고 닫는다), 엔진은 그 계정을 '비밀번호로 들어갈 수 없는 계정'(SHUT) 으로 다룬다 —
 * 시도 기록 · 거부 셈 밖 · 지금 값 · 검증됨에 넣지 않는다 · 대상은 '닿지 못함' 사유 pw-unasked(sshd · PAM 설정) · 검증은 '검증 대기'.
 * 실제 ssh2 서버(127.0.0.1)와 실제 chSsh · sshExec 로 본다. 서버 키는 `_sshKeyFixtures.js`(ssh2 가 만든 ed25519 의 약 0.3% 를 ssh2.Server 가 못 읽음).
 * 가정(시험 서버): 비밀번호를 묻지 않고 SSH 를 받아 주는 계정은 su 도 묻지 않는다(PAM 이 같은 auth 묶음 — ③ 의 재현 조건). 실기로 확인하지 않았다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrotate-nopw-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
process.env.SSH_HOSTKEY_POLICY = 'observe';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const { Server } = (await import('ssh2')).default;
const { ed25519Key } = await import('./_sshKeyFixtures.js');
const C = await import('../src/pwrotate/classify.js');
const { createSshChannel } = await import('../src/pwrotate/chSsh.js');
const { runTarget, verifyTarget } = await import('../src/pwrotate/engine.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const X = await import('../src/pwrotate/exec.js');
const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const St = await import('../src/pwrotate/settings.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const db = await pwDb();   // 늦은 최상위 await 를 두지 않는다(tmpCleanup3188 — 닫는 훅보다 앞에)

/* ── 가짜 SSH 서버 — 계정마다 인증 꼴(mode)을 정한다. 본 인증 방식 · 실행한 명령 · 닫힌 접속을 센다 ── */
// mode: 'none' = 무엇이든 받아 줌(첫 'none' 에서 — PermitEmptyPasswords) · 'ki-empty' = 질문 없는 keyboard-interactive(PAM) ·
//       'ki-pw' = 비밀번호를 묻는 keyboard-interactive · 'pw' = password 방식만
const users = new Map();
const seen = []; const execs = []; let closed = 0; let onChange = null; const conns = new Set();
const PROBE = (u) => (u === 'root'
  ? 'PWR uid=0\nPWR user=root\nPWR esc=root\nPWR acct=root local\nPWR acct=admin local\nPWR shell=root login\nPWR shell=admin login\nPWR end\n'
  : `PWR uid=1000\nPWR user=${u}\nPWR esc=sudo-nopasswd\nPWR acct=root local\nPWR acct=${u} local\nPWR shell=root login\nPWR shell=${u} login\nPWR end\n`);
const lax = (u) => ['none', 'ki-empty'].includes(users.get(u)?.mode);   // 비밀번호를 묻지 않는 계정(그 PAM 은 su 도 묻지 않는다 — 위 가정)
const srv = new Server({ hostKeys: [ed25519Key().pem] }, (c) => {
  let who = ''; conns.add(c);
  c.on('error', () => {});
  c.on('close', () => { closed += 1; conns.delete(c); });
  c.on('authentication', (x) => {
    const u = users.get(x.username); who = x.username;
    seen.push(`${x.username}|${x.method}`);
    if (!u) return x.reject(['password']);
    if (u.mode === 'none') return x.accept();
    if (u.mode === 'ki-empty' || u.mode === 'ki-pw') {
      if (x.method !== 'keyboard-interactive') return x.reject(['keyboard-interactive']);
      if (u.mode === 'ki-empty') return x.prompt([], () => x.accept());
      return x.prompt([{ prompt: 'Password: ', echo: false }], (ans) => (ans?.[0] === u.pw ? x.accept() : x.reject(['keyboard-interactive'])));
    }
    if (x.method !== 'password') return x.reject(['password']);
    return x.password === u.pw ? x.accept() : x.reject(['password']);
  });
  c.on('ready', () => c.on('session', (acc) => {
    const s = acc();
    s.on('exec', (ok, _no, info) => {
      const cmd = String(info.command); const st = ok(); execs.push(`${who}|${/PWR end/.test(cmd) ? 'probe' : /chpasswd/.test(cmd) ? 'change' : /\bsu '/.test(cmd) ? 'su' : 'other'}`);
      const done = (out, code) => { st.write(out); st.exit(code); st.end(); };
      if (/PWR end/.test(cmd)) return done(PROBE(who), 0);
      let input = '';
      st.on('data', (d) => { input += d; });
      st.on('end', () => {
        if (/chpasswd/.test(cmd)) {
          const m = /^([A-Za-z0-9._-]+):(.*)$/m.exec(input.split('\n').filter(Boolean).pop() || '');
          if (m && users.get(m[1])) { users.get(m[1]).pw = m[2]; onChange?.(m[1]); }
          return done('PWR hash=changed\n', 0);
        }
        const su = /\bsu '([A-Za-z0-9._-]+)' -c true/.exec(cmd);
        // 실제 su 와 같게: 묻는 su 는 표준 입력의 값 줄을 읽고(그 뒤 셸의 read 는 끝 — 'PWR su=read'), 묻지 않는 su 는 읽지 않는다(값 줄이 남음 — 'unread' · 19회차 PN-M1 linux.js trySu)
        if (su) { const pw = input.split('\n')[0]; const mark = /PWR su=/.test(cmd) ? `PWR su=${lax(su[1]) ? 'unread' : 'read'}\n` : ''; return lax(su[1]) || users.get(su[1])?.pw === pw ? done(mark, 0) : done(`su: Authentication failure\n${mark}`, 1); }
        done('', 0);
      });
    });
  }));
});
await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
after(async () => { for (const c of conns) { try { c.end(); } catch { /* */ } } await new Promise((r) => { srv.close(r); }); });   // 수정 전 판은 열린 세션을 남긴다 — 끝내고 닫는다
const PORT = srv.address().port;
const T = (o = {}) => ({ key: 'bm:nopw1', family: 'linux', host: '127.0.0.1', port: PORT, ...o });
const reset = (table) => { users.clear(); for (const [k, v] of Object.entries(table)) users.set(k, { ...v }); seen.length = 0; execs.length = 0; closed = 0; onChange = null; };
const settle = () => new Promise((r) => { setTimeout(r, 30); });

/* ══════════════════ 통로(실제 chSsh · sshExec) ══════════════════ */

test('통로 — 비밀번호를 받기 전에 받아 준 로그인(none · 질문 없는 k-i)은 pw-unasked · 세션을 주지 않고 닫는다 · onSecret 없음 · validate 도 같다. 비밀번호를 보낸 로그인은 그대로', async () => {
  const ch = createSshChannel();
  for (const mode of ['none', 'ki-empty']) {
    reset({ root: { mode, pw: 'Real#1' } });
    let told = 0; const o = { onSecret: () => { told += 1; } };
    const r = await ch.open(T(), 'root', 'Wrong#1', o);
    await settle();
    assert.deepEqual([r.login, r.session, told], ['pw-unasked', undefined, 0], `${mode}: 수정 전에는 login 'ok' + 세션(틀린 값이 맞은 값이 됐다)`);
    assert.equal(closed, 1, `${mode}: 접속을 닫았다(세션을 쓰지 않는다)`);
    assert.deepEqual(execs, [], `${mode}: 명령 0`);
    assert.equal(await ch.validate(T(), 'root', 'Wrong#2', o), 'pw-unasked', `${mode}: 수정 전에는 'ok'`);
    assert.equal(told, 0);
    await settle();   // validate 의 접속이 닫힌 것까지 센 뒤 다음 꼴로(닫힘 수가 섞이지 않게)
    assert.equal(closed, 2, `${mode}: validate 의 접속도 닫았다`);
  }
  // 대조 — 비밀번호를 보낸 로그인(password · 비밀번호를 묻는 k-i)은 예전 그대로
  for (const mode of ['pw', 'ki-pw']) {
    reset({ root: { mode, pw: 'Real#1' } });
    let told = 0; const o = { onSecret: () => { told += 1; } };
    const r = await ch.open(T(), 'root', 'Real#1', o); await r.session?.close();
    assert.deepEqual([r.login, told], ['ok', 1], mode);
    assert.equal((await ch.open(T(), 'root', 'Wrong#1', o)).login, 'reject', mode);
    assert.equal(await ch.validate(T(), 'root', 'Real#1'), 'ok', mode);
  }
  assert.ok(C.LOGIN.includes('pw-unasked') && C.REASONS['pw-unasked'], '분류 표에 등재');
  assert.equal(C.verifyState('pw-unasked'), 'verify-pending', '검증됨도 확인 필요도 아니다');
  assert.match(C.REASONS['pw-unasked'], /sshd/); assert.match(C.REASONS['pw-unasked'], /PAM/);
  assert.equal(/[`0-9]/.test(C.REASONS['pw-unasked']), false, '사유 문구에 백틱 · 숫자를 박지 않는다');
});

/* ══════════════════ 엔진(실제 chSsh) ══════════════════ */

test('① 기존 값 찾기 — none 을 받아 주는 계정의 후보는 맞은 값이 아니다: 닿지 못함 · 사유 pw-unasked · 시도 기록 0 · 점검 · 변경 0 · 그 계정의 나머지 후보는 넣지 않는다', async () => {
  const ch = createSshChannel();
  const tries = [{ account: 'root', fp: 'fpwrong0001', value: 'Wrong#1' }, { account: 'root', fp: 'fpwrong0002', value: 'Wrong#2' }];
  for (const mode of ['precheck', 'change']) {
    reset({ root: { mode: 'none', pw: 'Real#1' } });
    const r = await runTarget(ch, T({ tries, want: { root: true, login: true, extra: [] }, plan: { root: 'New#Root1' }, opts: {} }), mode);
    assert.deepEqual([r.state, r.reason, r.survey?.login, r.attempts], ['unreachable', 'pw-unasked', 'pw-unasked', []], `${mode} — 수정 전: pending/changed · survey.fp=fpwrong0001 · 시도 기록 ok`);
    assert.equal(r.survey?.fp, undefined, '맞은 후보 지문이 없다');
    assert.deepEqual(execs, [], `${mode}: 점검 · 변경 명령 0(수정 전: probe · change)`);
    assert.equal(users.get('root').pw, 'Real#1', '서버 값은 그대로');
    assert.deepEqual(seen, ['root|none'], '첫 후보만 열어 보고(none) 나머지 후보는 넣지 않는다 · 비밀번호를 보내지 않았다');
  }
  // 그 계정만의 일이다 — 다음 계정은 해 본다(비밀번호로 들어가면 예전대로)
  reset({ root: { mode: 'none', pw: 'Real#1' }, admin: { mode: 'pw', pw: 'Adm#1' } });
  const mixed = [{ account: 'root', fp: 'fpwrong0001', value: 'Wrong#1' }, { account: 'admin', fp: 'fpadmin0001', value: 'Adm#1' }];
  const m = await runTarget(ch, T({ tries: mixed, want: { root: true, login: true, extra: [] }, opts: {} }), 'precheck');
  assert.deepEqual([m.state, m.survey.account, m.survey.fp, m.attempts.map((a) => `${a.account} ${a.result}`)], ['pending', 'admin', 'fpadmin0001', ['admin ok']]);
  // 다른 계정이 틀렸으면(거부가 실제로 나감) '후보 불일치'(main 의 no-password 와 같은 자리 — 사용자 결정 2026-12-24 ② · 19회차 PN-L3) — 묻지 않고 받아 준 계정은 결과의 unasked 로(대상 메모)
  reset({ root: { mode: 'none', pw: 'Real#1' }, admin: { mode: 'pw', pw: 'Adm#1' } });
  const rej = await runTarget(ch, T({ tries: [{ account: 'admin', fp: 'fpadminbad1', value: 'Bad#1' }, ...tries.slice(0, 1)], want: { root: true, login: true, extra: [] }, opts: {} }), 'precheck');
  assert.deepEqual([rej.state, rej.reason, rej.attempts.map((a) => `${a.account} ${a.result}`), rej.unasked], ['mismatch', 'auth-reject', ['admin reject'], ['root']], '거부는 그대로 적는다(18 ~ 19회차 판: unreachable · pw-unasked 로 덮었다)');
  // 2단계 인증(more-auth — 어느 값이 맞다고 했다)이 함께면 그쪽이 먼저다(main v3.130 규칙 그대로)
  const both = await runTarget({ errorKinds: {}, async open(t, a) { return { login: a === 'root' ? 'pw-unasked' : 'more-auth' }; } }, T({ tries: mixed, want: { root: true, login: true } }), 'precheck');
  assert.equal(both.reason, 'more-auth');
});

test('② 변경 뒤 확인 — 바꾼 뒤 서버가 비밀번호를 묻지 않고 받아 주면 검증됨이 아니다(검증 대기 · 사유 pw-unasked · 되돌리지 않음)', async () => {
  const ch = createSshChannel();
  reset({ root: { mode: 'pw', pw: 'Old#Root1' } });
  onChange = (u) => { users.get(u).mode = 'ki-empty'; };   // 바꾸고 나니 PAM 이 묻지 않는다(예: 설정 관리 도구가 PAM 을 되돌림)
  const r = await runTarget(ch, T({ tries: [{ account: 'root', fp: 'fproot00001', value: 'Old#Root1' }], want: { root: true, login: true, extra: [] }, plan: { root: 'New#Root1' }, opts: {} }), 'change');
  assert.equal(execs.includes('root|change'), true, '변경은 보냈다(로그인은 비밀번호로 확인됐다)');
  assert.deepEqual([r.state, r.reason, r.accounts.map((a) => `${a.account} ${a.state} ${a.reason}`)], ['verify-pending', 'pw-unasked', ['root verify-pending pw-unasked']], '수정 전: changed(새 값을 확인하지 않은 채 검증됨)');
  assert.equal(r.accounts[0].loginNo, undefined, '확인 번호를 싣지 않는다(검증됨이 아니다)');
});

test('③ 경유 계정 열기 · ④ 직접 확인 — 비밀번호를 묻지 않고 열린 경유 세션은 쓰지 않는다 · 직접 확인도 검증 대기 · 보내지 않은 계정으로 적는다', async () => {
  const ch = createSshChannel();
  // 경유(admin)가 none 을 받아 주는 서버 — 수정 전에는 그 세션 안의 su 로 root 의 **틀린 값**이 '검증됨' 이 됐다(su 도 묻지 않는 PAM)
  reset({ admin: { mode: 'none', pw: 'Adm#Real' }, root: { mode: 'none', pw: 'Root#Real' } });
  const v1 = await verifyTarget(ch, T({ verify: [{ account: 'root', value: 'Wrong#Root', direct: false }], via: { account: 'admin', value: 'Wrong#Adm' } }));
  assert.deepEqual([v1.state, v1.accounts.map((a) => `${a.account} ${a.login} ${a.state}`), v1.unsent.sort()], ['verify-pending', ['root pw-unasked verify-pending'], ['admin', 'root']], '수정 전: root ok changed');
  assert.deepEqual(v1.via, { account: 'admin', login: 'pw-unasked' }, '경유의 판정도 알린다(보내지 않았다 — 부르는 쪽이 보낸 값으로 붙들지 않게)');
  assert.deepEqual(execs, [], 'su 0');
  // 직접 확인(경유 = 그 계정)
  reset({ root: { mode: 'ki-empty', pw: 'Root#Real' } });
  const v2 = await verifyTarget(ch, T({ verify: [{ account: 'root', value: 'Wrong#Root', direct: true }], via: { account: 'root', value: 'Wrong#Root' } }));
  assert.deepEqual([v2.state, v2.accounts.map((a) => `${a.account} ${a.login}`), v2.unsent], ['verify-pending', ['root pw-unasked'], ['root']]);
  // 대조 — 비밀번호를 보낸 경유는 예전대로 su 로 확인한다
  reset({ admin: { mode: 'pw', pw: 'Adm#1' }, root: { mode: 'pw', pw: 'Root#New' } });
  const v3 = await verifyTarget(ch, T({ verify: [{ account: 'root', value: 'Root#New', direct: false }], via: { account: 'admin', value: 'Adm#1' } }));
  assert.deepEqual([v3.state, v3.accounts.map((a) => `${a.account} ${a.login}`)], ['changed', ['root ok']]);
  // 보냈는지 알리지 않는 통로라도 pw-unasked 는 보낸 것으로 적지 않는다(보내기 전에 들어갔다는 뜻이다)
  const quiet = { errorKinds: {}, tellsSecret: false, async open() { return { login: 'pw-unasked' }; }, async validate() { return 'pw-unasked'; } };
  const v4 = await verifyTarget(quiet, T({ verify: [{ account: 'root', value: 'X#1', direct: true }], via: null }));
  assert.deepEqual([v4.state, v4.unsent], ['verify-pending', ['root']]);
});

test('엣지 회신 정제 — pw-unasked 갈래(대상 사유 · 점검 login · 검증 login · 경유 login)를 받는다', () => {
  const pre = sanitizeResults('precheck', [{ key: 'k', state: 'unreachable', reason: 'pw-unasked', attempts: [], survey: { login: 'pw-unasked' } }], ['k']).get('k');
  assert.deepEqual([pre.state, pre.reason, pre.survey.login], ['unreachable', 'pw-unasked', 'pw-unasked'], '수정 전: reason internal · survey.login unknown');
  const ver = sanitizeResults('verify', [{ key: 'k', state: 'verify-pending', accounts: [{ account: 'root', login: 'pw-unasked', state: 'verify-pending' }], via: { account: 'admin', login: 'pw-unasked' }, unsent: ['root', 'admin'] }], ['k']).get('k');
  assert.deepEqual([ver.accounts[0].login, ver.via], ['pw-unasked', { account: 'admin', login: 'pw-unasked' }], '수정 전: login error · via 없음');
});

/* ══════════════════ 러너 · 원장(실제 chSsh · 실제 회차) ══════════════════ */

const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root';
const DEF = St.loadSettings();
const BASE_SET = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, perAccountTries: DEF.perAccountTries, perTargetTries: DEF.perTargetTries };
const row = (opId, key) => db.get('SELECT state, reason, reason_prev, detail, pre_state, pre_reason, combo FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const bmRow = (id, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip: '127.0.0.1', port: PORT, vcenterId: 'VC1', corp: 'VC1', corpName: 'VC1', exec: 'local', ad: 'unknown', twin: null, ...o });
const mkOp = (name, rows) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });

test('러너 — none 을 받아 주는 서버: 사전 점검이 닿지 못함 · pw-unasked(맞은 후보 없음 · 시도 기록 0) · 변경 계획에 들지 않는다 · 원장에 값이 오르지 않는다', async () => {
  E._resetForTest(); R._resetRunnerForTest();
  await St.saveSettings({ ...St.loadSettings(), ...BASE_SET });
  reset({ admin: { mode: 'none', pw: 'Adm#Real-x' }, root: { mode: 'pw', pw: 'Root#Real-x' } });   // 후보(OLD) 둘 다 틀렸다 — 서버가 묻지 않을 뿐
  X._setChannelsForTest(() => ({ ssh: createSshChannel() }));
  try {
    const t = bmRow('nopwr1');
    const op = await mkOp('nopw-러너', [t]);
    const p = await R.startPrecheck(op.id); await p.done;
    const r = row(op.id, t.key);
    assert.deepEqual([r.pre_state, r.pre_reason, r.combo], ['unreachable', 'pw-unasked', null], `수정 전: pending · combo(틀린 후보의 지문) — ${JSON.stringify(r)}`);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM attempts WHERE key = ?', t.key).n, 0, '시도 기록 0(비밀번호를 보내지 않았다)');
    assert.deepEqual(execs, [], '점검 명령 0');
    const plan = await R.makePlan(op.id, {}, { by: 'alice' }).catch((e) => ({ ok: false, status: e?.status }));
    assert.deepEqual([plan.ok, plan.status], [false, 400], '새 값을 만들 서버가 없다(수정 전: 만들었다)');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger WHERE key = ? AND plan IS NOT NULL", t.key).n, 0, '변경 예정 값이 없다');
    // 단계를 돌려도(수정 전: 틀린 후보로 '들어가' 두 계정을 바꾸고 admin 은 새 값을 보내지 않은 채 검증됨) 이 서버에는 아무것도 보내지 않는다
    await R.startWave(op.id, { by: 'alice', ackAttention: true }).then((w) => w?.done).catch(() => {});
    assert.deepEqual(execs, [], '변경 명령 0');
    assert.deepEqual([users.get('admin').pw, users.get('root').pw], ['Adm#Real-x', 'Root#Real-x'], '서버 값 그대로');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE key = ? AND event = 'verified'", t.key).n, 0, '검증됨 이력 0');
    for (const a of ['admin', 'root']) assert.equal((await Lg.currentValue(t.key, a)).ok, false, `${a}: 원장에 지금 값이 없다(수정 전: 틀린 후보가 이전 값 · 새 값이 검증 없이 지금 값)`);
    await R.closeOp(op.id, { cancel: true });
  } finally { X._setChannelsForTest(null); }
});

test('러너 — 바꾼 뒤 서버가 비밀번호를 묻지 않게 됐다: 검증 대기 · 사유 pw-unasked(원장 확정 없음) · 검증해도 그대로 · 서버가 다시 물으면 확정 · 재검증은 상태 그대로 · 까닭 메모', async () => {
  E._resetForTest(); R._resetRunnerForTest();
  await St.saveSettings({ ...St.loadSettings(), ...BASE_SET });
  reset({ admin: { mode: 'pw', pw: OLD }, root: { mode: 'pw', pw: OLD_ROOT } });
  X._setChannelsForTest(() => ({ ssh: createSshChannel() }));
  try {
    const t = bmRow('nopwr2');
    const op = await mkOp('nopw-검증', [t]);
    const p = await R.startPrecheck(op.id); await p.done;
    assert.equal(row(op.id, t.key).pre_state, 'pending');
    assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
    onChange = (u) => { if (u === 'admin') users.get('admin').mode = 'none'; };   // admin 을 바꾸고 나니 sshd 가 묻지 않는다
    { const w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done; }
    let r = row(op.id, t.key);
    assert.deepEqual([r.state, r.reason], ['verify-pending', 'pw-unasked'], `수정 전: changed — ${JSON.stringify(r)}`);
    const hist = () => db.all('SELECT account, event FROM ledger_hist WHERE key = ? ORDER BY id', t.key).map((h) => `${h.account}:${h.event}`);
    assert.equal(hist().includes('admin:verified'), false, 'admin 은 확정되지 않았다(새 값을 보내지 않았다)');
    assert.equal(hist().includes('root:verified'), true, 'root 는 비밀번호로 열린 세션의 su 로 확인됐다(그대로)');
    const plannedAdmin = db.get("SELECT plan IS NOT NULL AS p FROM ledger WHERE key = ? AND account = 'admin'", t.key).p;
    assert.equal(plannedAdmin, 1, '예정 값을 지우지 않는다(그 값이 서버에 살아 있다)');
    // 검증 — 그대로 묻지 않는다: 상태 그대로 · 사유는 pw-unasked(덮기 전 사유를 둔다 — 다른 까닭으로 기다리던 대상) · 시도 기록에 넣지 않는다
    db.run("UPDATE op_targets SET reason = 'timeout' WHERE op_id = ? AND key = ?", op.id, t.key);
    const n0 = db.get('SELECT COUNT(*) AS n FROM attempts WHERE key = ?', t.key).n;
    { const v = await R.startVerify(op.id); await v.done; }
    r = row(op.id, t.key);
    assert.deepEqual([r.state, r.reason, r.reason_prev], ['verify-pending', 'pw-unasked', 'timeout'], '검증 대기의 까닭을 사유 칸에(수정 전: 그 까닭이 어디에도 없었다)');
    assert.equal(db.get('SELECT COUNT(*) AS n FROM attempts WHERE key = ?', t.key).n, n0, '시도 기록 그대로');
    // 이번에는 닿지 못했다(판정 없음) — 그 까닭을 거두고 처음 사유로 되돌린다
    X._setChannelsForTest(() => { const c = createSshChannel(); return { ssh: { ...c, async open() { return { login: 'unreachable' }; }, async validate() { return 'unreachable'; } } }; });
    { const v = await R.startVerify(op.id); await v.done; }
    r = row(op.id, t.key);
    assert.deepEqual([r.state, r.reason, r.reason_prev], ['verify-pending', 'timeout', null]);
    X._setChannelsForTest(() => ({ ssh: createSshChannel() }));
    // 서버가 다시 비밀번호를 묻는다 — 보내고 확정한다(까닭을 거둔다)
    users.get('admin').mode = 'pw';
    { const v = await R.startVerify(op.id); await v.done; }
    r = row(op.id, t.key);
    assert.deepEqual([r.state, r.reason], ['changed', ''], JSON.stringify(r));
    assert.equal(hist().includes('admin:verified'), true);
    // 재검증 — 다시 묻지 않게 됐다: 상태는 그대로(변경됨) · 메모로 까닭
    users.get('admin').mode = 'ki-empty';
    { const v = await R.startVerify(op.id, { re: true }); await v.done; }
    r = row(op.id, t.key);
    assert.equal(r.state, 'changed');
    assert.match(r.detail, /재검증 확인 안 됨\(root, admin\) — 서버가 비밀번호를 묻지 않고/, `root 는 admin 으로 들어가 확인한다 — 그 열기가 묻지 않았다: ${r.detail}`);
    assert.equal(/재검증 통과/.test(r.detail), false, '통과라고 적지 않는다');
    await R.closeOp(op.id);
  } finally { X._setChannelsForTest(null); }
});
