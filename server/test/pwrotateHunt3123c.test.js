import './_isolateConfig.js';
/**
 * pwrotateHunt3123c.test.js — v3.123 점검(2026-12-22 '버그 수정') 메인 묶음 C: 사전 점검의 판정(승격 · 장비 계정) · 시도 예산(두 통로) · 범위 확인 · 점검 차단기.
 * 가짜 통로만 쓴다(서버에 접속하지 않는다). 절대 시간 단언 없음.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123c-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const G = await import('../src/pwrotate/engine.js');
const V = await import('../src/pwrotate/views.js');
const St = await import('../src/pwrotate/settings.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const db = await pwDb();

const C = ['Cand-One-0001!', 'Cand-Two-0002!', 'Cand-Three-0003!', 'Cand-Four-0004!', 'Cand-Five-0005!'];
/**
 * 가짜 서버: { acc:{계정:값}, ssh:{계정:false}(직접 로그인 막힘), sudo:'ok'|'not-allowed'|'error', suBroken, family }. `log` 는 보낸 인증 열(통로:계정/값 번호).
 */
const servers = new Map();
const num = (pw) => { const i = C.indexOf(pw); return i < 0 ? '?' : String(i + 1); };
const srvOf = (t) => servers.get(t.host) || servers.get(t.key);
const chan = (kind) => ({ kind, errorKinds: {},
  async open(t, account, password) {
    const sv = srvOf(t); if (!sv || sv.down) return { login: 'unreachable' };
    (sv.log ||= []).push(`${kind}:${account}/${num(password)}`);
    if (sv.acc[account] !== password || sv.noDirect?.includes(account)) return { login: 'reject' };
    return { login: 'ok', session: { persistent: true, family: t.family,
      async probe(accts) { const o = {}; for (const a of accts) o[a] = sv.dir?.includes(a) ? 'directory' : sv.acc[a] != null ? 'local' : 'missing';
        return t.family === 'windows' ? { isAdmin: true, isDc: false, builtinAdmin: 'Administrator', domain: false, accounts: o } : t.family === 'device' ? { accounts: o, deviceAccounts: 2 } : { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'none', accounts: o, uses: {} }; },
      async trySudo() { return sv.sudo || 'not-allowed'; },
      async trySu(a, pw) { if (sv.suBroken) return 'error'; sv.log.push(`${kind}:su ${a}/${num(pw)}`); return sv.acc[a] === pw ? 'ok' : 'reject'; },
      async trySuDropped(a, pw) { return sv.acc[a] === pw ? 'ok' : 'reject'; },
      async change(p) { (sv.changed ||= []).push(p.account); sv.acc[p.account] = p.newValue; return { ok: true }; },
      rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { return srvOf(t)?.acc[a] === pw ? 'ok' : 'unknown'; },
});
let seq = 0;
const lin = (id, o = {}) => { seq += 1; const ip = `10.93.${Math.floor(seq / 250)}.${(seq % 250) + 1}`; return { key: `vm:vc1:${id}`, kind: 'vm-linux', family: 'linux', channel: 'guest', noChannel: '', name: id, hostName: id, ip, port: 0, vcenterId: 'vc1', moref: id, corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', twin: null, ...o }; };
const idr = (id, account, o = {}) => { seq += 1; const ip = `https://10.94.${Math.floor(seq / 250)}.${(seq % 250) + 1}`; return { key: `idrac:${id}`, kind: 'idrac', family: 'device', channel: 'idrac', noChannel: '', name: id, hostName: id, ip, port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', account, ad: 'unknown', twin: null, ...o }; };
const put = (t, sv) => { servers.set(t.ip, sv); return sv; };
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: C, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
const reset = async (o = {}) => { servers.clear(); X._setChannelsForTest(() => ({ ssh: chan('ssh'), guest: chan('guest'), winrm: chan('winrm'), idrac: chan('idrac') })); E._resetForTest(); R._resetRunnerForTest(); await St.saveSettings({ ...St.DEFAULTS, twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, credSync: false, ...o }); };
const precheck = async (id, o = {}) => { const r = await R.startPrecheck(id, o); await r.done; };
const row = (opId, key) => db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const pre = (opId, t) => { const r = row(opId, t.key); return [r.pre_state, r.pre_reason]; };
const age = (ms) => { for (const t of ['attempts', 'attempt_holds', 'ledger_hist']) db.run(`UPDATE ${t} SET ts = ts - ?`, ms); };   // 거부 · 보류(답을 받지 못한 시도) · 이력(보낸 시각)을 함께
const HOUR = 3_700_000;

test('엔진 — 끈 선택(로그인에 쓴 계정)은 엔진이 스스로 지킨다(Windows): 점검 결과의 바꿀 계정에 없고, 변경에서도 보내지 않는다', async () => {
  await reset();
  const acc = { Administrator: C[0], localadmin: 'Local#Old1-value' }; const sent = [];
  const ch = { errorKinds: {}, async open(t, a, pw) { return acc[a] === pw ? { login: 'ok', session: { persistent: true, family: 'windows', async probe(l) { return { isAdmin: true, isDc: false, accounts: Object.fromEntries(l.map((x) => [x, 'local'])) }; }, async change(p) { sent.push(p.account); acc[p.account] = p.newValue; return { ok: true }; }, rekey() {}, async close() {} } } : { login: 'reject' }; }, async validate(t, a, pw) { return acc[a] === pw ? 'ok' : 'reject'; } };
  const t = (o = {}) => ({ key: 'k', family: 'windows', tries: [{ account: 'Administrator', fp: 'fp-aaaaaaaa', value: C[0] }], want: { root: true, login: false, extra: ['localadmin'] }, plan: { Administrator: 'New#Pass1-xx', localadmin: 'New#Pass2-xx' }, opts: {}, ...o });
  const p = await G.runTarget(ch, t(), 'precheck'); assert.deepEqual([p.state, p.survey.accounts], ['pending', ['localadmin']]);
  const c = await G.runTarget(ch, t(), 'change'); assert.equal(c.state, 'changed'); assert.deepEqual(sent, ['localadmin']); assert.equal(acc.Administrator, C[0]);
  const none = await G.runTarget(ch, t({ want: { login: false, extra: [] } }), 'precheck'); assert.deepEqual([none.state, none.reason], ['excluded', 'nothing-to-change']);
  const on = await G.runTarget(ch, t({ want: { extra: [] } }), 'precheck'); assert.deepEqual(on.survey.accounts, ['Administrator'], '말하지 않았으면 예전처럼 바꾼다');
});

/* ── 승격(su) 판정 ── */

test('root 후보를 시도 상한까지만 넣은 서버는 ‘root 가 될 수 없음(제외)’ 이 아니다 — 후보 불일치 · 상한이고, 창이 지난 뒤 다시 점검하면 이어서 들어간다', async () => {
  await reset();
  const t = lin('su-late'); const sv = put(t, { acc: { admin: C[0], root: C[2] }, noDirect: ['root'] });
  const op = await mk('su-late', [t]); await precheck(op.id);
  assert.deepEqual(pre(op.id, t), ['mismatch', 'su-budget'], `보낸 것: ${sv.log.join(' ')}`);
  const s = (await V.surveyRows()).find((r) => r.key === t.key);
  assert.equal(s.login, 'ok'); assert.notEqual(s.cls, 'no-login', '로그인은 됐다'); assert.notEqual(s.cls, 'no-escalation', '승격 불가로 단정하지 않는다'); assert.match(s.reasonText, /상한/);
  age(HOUR); await precheck(op.id);
  assert.deepEqual(pre(op.id, t), ['pending', '']); assert.deepEqual(JSON.parse(row(op.id, t.key).accounts), ['root', 'admin']);
});

test('su 의 결과를 판정하지 못한 서버는 ‘제외’ 가 아니라 확인하지 못한 것이다 · 후보를 전부 넣어 거부된 서버만 승격 불가다', async () => {
  await reset({ perAccountTries: 3 });   // root 로 직접 로그인한 거부 하나 + su 두 번
  const a = lin('su-err'); put(a, { acc: { admin: C[0], root: C[0] }, noDirect: ['root'], suBroken: true });
  const b = lin('su-no'); put(b, { acc: { admin: C[0], root: 'Root#None-of-these' }, noDirect: ['root'] });
  const op = await mk('su-err', [a, b], { candidates: C.slice(0, 2) }); await precheck(op.id);
  assert.deepEqual(pre(op.id, a), ['unreachable', 'unknown-escalation']);
  assert.deepEqual(pre(op.id, b), ['excluded', 'no-escalation'], '두 후보를 다 넣어 봤다');
  servers.get(a.ip).suBroken = false; age(HOUR); await precheck(op.id);
  assert.deepEqual(pre(op.id, a), ['pending', '']);
  // 직접 로그인한 거부도 root 의 실패다 — 상한이 2면 su 후보 하나를 다음 창으로 미룬다('승격 불가' 라고 하지 않는다)
  await reset(); const c = lin('su-two'); put(c, { acc: { admin: C[0], root: 'Root#None-of-these' }, noDirect: ['root'] });
  const o2 = await mk('su-two', [c], { candidates: C.slice(0, 2) }); await precheck(o2.id); assert.deepEqual(pre(o2.id, c), ['mismatch', 'su-budget']);
  age(HOUR); await precheck(o2.id); assert.deepEqual(pre(o2.id, c), ['excluded', 'no-escalation'], '다음 창에 남은 하나까지 넣어 봤다');
});
