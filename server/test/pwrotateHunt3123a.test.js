import './_isolateConfig.js';
/**
 * pwrotateHunt3123a.test.js — v3.141 점검(2026-12-22 '버그 수정') 메인 묶음 A: 실행기 · 대상 상태 표시.
 * 가짜 통로만 쓴다(서버에 접속하지 않는다). 절대 시간 단언 없음.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123a-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const Lg = await import('../src/pwrotate/ledger.js');
const St = await import('../src/pwrotate/settings.js');
const V = await import('../src/pwrotate/views.js');
const T = await import('../src/pwrotate/targets.js');
const Vault = await import('../src/pwrotate/vault.js');
const TX = await import('../../web/src/views/tools/pwrotate/pwText.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const db = await pwDb();

/* ── 가짜 서버 · 통로 ── */
const OLD = 'Old#Pass1-admin'; const OLD_ROOT = 'Old#Root1-root';
const servers = new Map();
const note = (sv, t, kind, account, ok) => { (sv._auth ||= []).push(`${kind}|${account}|${ok ? 'ok' : 'reject'}`); };
const chan = () => ({
  async open(t, account, password) {
    const sv = servers.get(t.key);
    if (!sv || sv._down) return { login: 'unreachable' };
    const ok = sv[account] === password; note(sv, t, 'login', account, ok);
    if (!ok) return { login: 'reject' };
    const su = (kind) => async (a, pw) => { note(sv, t, kind, a, sv[a] === pw); return sv[a] === pw ? 'ok' : 'reject'; };
    return { login: 'ok', session: { persistent: true, family: t.family,
      async probe(accts) {
        const o = {}; for (const a of accts) o[a] = sv._local?.[a] || (sv[a] != null ? 'local' : 'missing');
        if (t.family === 'windows') return { isAdmin: true, isDc: false, builtinAdmin: 'Administrator', domain: false, accounts: o };
        return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : (sv._sudo === false ? 'none' : 'sudo-nopasswd'), accounts: o, uses: {}, askCost: false };
      },
      async trySudo() { return 'not-allowed'; },
      trySu: su('su'), trySuDropped: su('sud'),
      async change(p) { (sv._changeLog ||= []).push(p.account); sv[p.account] = p.newValue; if (sv._downAfter === p.account) sv._down = true; return { ok: true }; },
      rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { const sv = servers.get(t.key); if (!sv || sv._down) return 'unreachable'; note(sv, t, 'validate', a, sv[a] === pw); return sv[a] === pw ? 'ok' : 'unknown'; },
});
const mkServer = (o = {}) => ({ root: OLD_ROOT, admin: OLD, ...o });
const vmRow = (id, ip, o = {}) => ({ key: `vm:vc1:${id}`, kind: 'vm-linux', family: 'linux', channel: 'guest', noChannel: '', name: `${id}-vm`, hostName: `${id}-vm`, ip, port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', moref: 'vm-1', twin: null, ...o });
const bmRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-bm`, hostName: `${id}-bm`, ip, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', twin: null, ...o });
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, OLD_ROOT], accounts: { linuxLogin: ['admin'] }, pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
const quiet = async (fn) => { try { const r = await fn(); if (r?.done) await r.done; return r; } catch (e) { return { err: e.message, status: e.status }; } };
async function ready(op, secrets = {}) { const r = await R.startPrecheck(op.id); await r.done; const p = await R.makePlan(op.id, secrets, { by: 'alice' }); assert.equal(p.ok, true, JSON.stringify(p.failures || p.errors || '')); return p; }
async function startW(id, o = {}) { let w = await R.startWave(id, { by: 'alice', ackAttention: true, ...o }); if (w.needApproval) w = await R.approveWave(id, { by: 'bob', digest: w.digest }); await w.done; return w; }
const reverify = async (id, o = {}) => { const v = await R.startVerify(id, { re: true, ...o }); await v.done; return v; };
const setSettings = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const reset = () => { X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), winrm: chan() })); E._resetForTest(); R._resetRunnerForTest(); };
const row = (opId, key) => db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const BASE = { twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, credSync: false };

/* ══ ① 재검증 — 확인하지 못한 서버를 '재검증했다' 와 구별한다 ══ */

test('M2 재검증에서 닿지 못한 서버: 상태는 변경됨 그대로 두되 대상 메모에 확인하지 못했다고 남는다(예전에는 아무 흔적이 없어 재검증 통과한 서버와 구별되지 않았다)', async () => {
  reset(); await setSettings(BASE);
  const a = bmRow('re1', '10.90.1.1'); const b = bmRow('re2', '10.90.1.2');
  servers.set(a.key, mkServer()); servers.set(b.key, mkServer());
  const op = await mk('m2-unreach', [a, b]); await ready(op); await startW(op.id);
  assert.deepEqual([row(op.id, a.key).state, row(op.id, b.key).state], ['changed', 'changed']);
  await R.closeOp(op.id);
  servers.get(b.key)._down = true;
  await reverify(op.id);
  assert.match(row(op.id, a.key).detail, /재검증 통과 /);
  assert.equal(row(op.id, b.key).state, 'changed', '닿지 못함은 거부가 아니다');
  assert.match(row(op.id, b.key).detail || '', /^재검증 확인 안 됨\(root, admin\) — 비밀번호를 보내기 전에 멈췄습니다/);
});

test('M3 재검증이 통과해도 앞서 남은 메모(이전 값 기록 · 잠긴 계정 등)는 사라지지 않는다 · 재검증 줄은 겹쳐 쌓이지 않고 마지막 것 하나만 남는다', async () => {
  reset(); await setSettings(BASE);
  const a = bmRow('rk1', '10.90.2.1'); servers.set(a.key, mkServer());
  const op = await mk('m3-keep', [a]); await ready(op); await startW(op.id);
  db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', '이전 값을 기록하지 못함(root) · 잠긴 계정은 바꾸지 않음(oracle)', op.id, a.key);
  await reverify(op.id);
  const d1 = row(op.id, a.key).detail;
  assert.match(d1, /재검증 통과 \d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z/); assert.match(d1, /이전 값을 기록하지 못함\(root\)/); assert.match(d1, /잠긴 계정은 바꾸지 않음\(oracle\)/);
  servers.get(a.key)._down = true; await reverify(op.id);
  const d2 = row(op.id, a.key).detail;
  assert.match(d2, /재검증 확인 안 됨\(/); assert.doesNotMatch(d2, /재검증 통과/, '앞 재검증 줄은 새 줄로 바뀐다'); assert.match(d2, /이전 값을 기록하지 못함\(root\)/);
  servers.get(a.key)._down = false; await reverify(op.id);
  assert.equal((row(op.id, a.key).detail.match(/재검증/g) || []).length, 1); assert.match(row(op.id, a.key).detail, /이전 값을 기록하지 못함\(root\)/);
  // 거부로 끝나도 앞 메모는 남는다
  servers.get(a.key).root = 'Someone#Changed9'; await reverify(op.id);
  const t = row(op.id, a.key);
  assert.equal(t.state, 'check'); assert.match(t.detail, /재검증에서 원장 값이 거부됨/); assert.match(t.detail, /이전 값을 기록하지 못함\(root\)/); assert.doesNotMatch(t.detail, /재검증 통과 /, '앞 재검증의 통과 줄'); assert.match(t.detail, / · 재검증 통과\(admin\) \d{4}-/, '통한 계정은 이름으로 말한다');
});

test('M6 이어 하기(멈춘 단계)도 고른 법인만 돌린다 — 예전에는 법인을 골라 시작해도 멈춰 있던 다른 법인 서버까지 바뀌었다', async () => {
  reset(); await setSettings({ ...BASE, batchSize: 1, concurrency: 1 });
  const rows = [bmRow('ra1', '10.90.3.1'), bmRow('ra2', '10.90.3.2'), bmRow('rb1', '10.90.3.3', { vcenterId: 'vc2', corp: 'vc2', corpName: 'vc2' }), bmRow('rb2', '10.90.3.4', { vcenterId: 'vc2', corp: 'vc2', corpName: 'vc2' })];
  for (const r of rows) servers.set(r.key, mkServer());
  const op = await mk('m6-resume', rows); await ready(op);
  const w = await R.startWave(op.id, { by: 'alice' }); R.stopOp(op.id); await w.done;
  const pend = () => db.all("SELECT key, corp FROM op_targets WHERE op_id = ? AND state = 'pending' ORDER BY seq", op.id);
  const left = pend(); assert.ok(left.some((t) => t.corp === 'vc2') && left.some((t) => t.corp === 'vc1'), '두 법인 모두 대기로 남았다');
  const pv = await R.previewWave(op.id, { corps: ['vc1'] });
  assert.equal(pv.resume, true); assert.deepEqual([...new Set(pv.rows.map((t) => t.corp))], ['vc1']);
  const w2 = await R.startWave(op.id, { by: 'alice', corps: ['vc1'] }); await w2.done;
  assert.deepEqual([...new Set(pend().map((t) => t.corp))], ['vc2'], '고르지 않은 법인은 대기 그대로');
  for (const k of ['bm:rb1', 'bm:rb2']) assert.equal((servers.get(k)._changeLog || []).length, 0, `${k} 에는 변경 명령이 가지 않는다`);
  // 고른 법인에 남은 서버가 없으면 넣을 서버가 없다고 알린다(다른 법인 서버를 대신 넣지 않는다)
  const none = await quiet(() => R.startWave(op.id, { by: 'alice', corps: ['vc1'] }));
  assert.equal(none.status, 400); assert.match(none.err, /넣을 서버가 없습니다/);
  assert.equal(pend().length, 2, '거절된 시작은 다른 법인의 멈춘 서버를 건드리지 않는다');
  const all = await R.startWave(op.id, { by: 'alice' }); await all.done;
  assert.equal(pend().length, 0);
});

test('M5 이미 닫힌 회차를 다시 닫는 요청은 다시 닫았다고 하지 않는다(already) — 취소로 불러도 상태가 바뀌지 않는다', async () => {
  reset(); await setSettings(BASE);
  const a = bmRow('rc1', '10.90.4.1'); servers.set(a.key, mkServer());
  const op = await mk('m5-close', [a]); await ready(op); await startW(op.id);
  const first = await R.closeOp(op.id); assert.equal(first.ok, true); assert.equal(first.already, undefined);
  const again = await R.closeOp(op.id, { cancel: true });
  assert.equal(again.already, true); assert.equal(again.status, 'done'); assert.equal((await O.opRow(op.id)).status, 'done');
});

/* ══ Windows 계정 이름 — 대소문자를 가리지 않는다(Administrator = administrator) ══ */
const WIN_OLD = 'Old#Win1-admin';
/** Windows 서버 흉내 — 계정 이름은 대소문자를 가리지 않는다(실제 Windows 와 같다). */
const winChan = () => ({
  async open(t, account, password) {
    const sv = servers.get(t.key); const k = String(account).toLowerCase();
    if (!sv || sv._down) return { login: 'unreachable' };
    const ok = sv.acc[k] != null && sv.acc[k] === password; (sv._auth ||= []).push(`${account}|${ok ? 'ok' : 'reject'}`);
    if (!ok) return { login: 'reject' };
    return { login: 'ok', session: { persistent: true, family: 'windows',
      async probe(accts) { const o = {}; for (const a of accts) o[a] = sv.acc[String(a).toLowerCase()] != null ? 'local' : 'missing'; return { isAdmin: true, isDc: false, builtinAdmin: 'Administrator', domain: false, accounts: o }; },
      async change(p) { const kk = String(p.account).toLowerCase(); (sv._changeLog ||= []).push(p.account); if (p.winMode !== 'reset' && typeof p.oldValue === 'string' && p.oldValue !== sv.acc[kk]) return { ok: false, code: 'change-error' }; sv.acc[kk] = p.newValue; return { ok: true }; },
      rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { const sv = servers.get(t.key); if (!sv || sv._down) return 'unreachable'; return sv.acc[String(a).toLowerCase()] === pw ? 'ok' : 'unknown'; },
});
const winRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-windows', family: 'windows', channel: 'winrm', noChannel: '', name: `${id}-win`, hostName: `${id}-win`, ip, port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', twin: null, ...o });
const winReset = () => { reset(); X._setChannelsForTest(() => ({ ssh: chan(), guest: winChan(), winrm: winChan() })); };
const winSrv = (o = {}) => ({ acc: { administrator: WIN_OLD, ...o } });

test('W1 다음 회차에서 계정 이름을 administrator 로 적어도 원장의 Administrator 현재 값으로 한 번에 들어간다(거부 0) · 원장이 두 줄로 갈리지 않는다', async () => {
  winReset(); await setSettings(BASE);
  const a = winRow('w1', '10.91.1.1'); servers.set(a.key, winSrv());
  const op1 = await mk('w1-first', [a], { accounts: { winLogin: ['Administrator'] }, candidates: [WIN_OLD] }); await ready(op1); await startW(op1.id); await R.closeOp(op1.id);
  assert.equal(row(op1.id, a.key).state, 'changed'); const v1 = servers.get(a.key).acc.administrator; assert.notEqual(v1, WIN_OLD);
  servers.get(a.key)._auth = [];
  const op2 = await mk('w1-second', [a], { accounts: { winLogin: ['administrator'] }, candidates: [WIN_OLD] });
  const pc = await R.startPrecheck(op2.id); await pc.done;
  assert.equal(servers.get(a.key)._auth.filter((x) => x.endsWith('|reject')).length, 0, `거부 없이 들어간다: ${servers.get(a.key)._auth}`);
  assert.equal(row(op2.id, a.key).pre_state, 'pending');
  await R.makePlan(op2.id, {}, { by: 'alice' }); await startW(op2.id);
  assert.equal(row(op2.id, a.key).state, 'changed'); assert.notEqual(servers.get(a.key).acc.administrator, v1);
  const led = db.all('SELECT account, phase FROM ledger WHERE key = ?', a.key);
  assert.equal(led.length, 1, `같은 계정이 원장에 한 줄이다: ${JSON.stringify(led)}`);
  const cur = await Lg.currentValue(a.key, led[0].account); assert.equal(cur.value, servers.get(a.key).acc.administrator, '원장의 현재 값 = 서버의 값');
});

test('W2 한 회차에 대소문자만 다른 계정을 둘 적어도 같은 후보를 두 번 넣지 않는다(잠금 산수) · 추가 계정에 로그인 계정을 다른 대소문자로 적어도 한 번만 바꾼다', async () => {
  winReset(); await setSettings(BASE);
  const a = winRow('w2', '10.91.2.1'); servers.set(a.key, winSrv({ administrator: 'Unknown#Value1' }));
  const op = await mk('w2-dup', [a], { accounts: { winLogin: ['Administrator', 'administrator', 'ADMINISTRATOR'] }, candidates: [WIN_OLD] });
  const pc = await R.startPrecheck(op.id); await pc.done;
  assert.equal(servers.get(a.key)._auth.length, 1, `한 계정 · 한 후보 = 인증 1회: ${servers.get(a.key)._auth}`);
  const b = winRow('w3', '10.91.2.2'); servers.set(b.key, winSrv());
  const op2 = await mk('w2-extra', [b], { accounts: { winLogin: ['Administrator'], extra: ['administrator'] }, candidates: [WIN_OLD] }); await ready(op2); await startW(op2.id);
  assert.equal(row(op2.id, b.key).state, 'changed', row(op2.id, b.key).reason); assert.equal((servers.get(b.key)._changeLog || []).length, 1, '같은 계정을 두 번 바꾸지 않는다');
  const led = db.all('SELECT account FROM ledger WHERE key = ?', b.key); assert.equal(led.length, 1);
  assert.equal((await Lg.currentValue(b.key, led[0].account)).value, servers.get(b.key).acc.administrator);
});

test('W3 앞 회차에서 Administrator 로 거부된 후보는 다음 회차에서 administrator 로 적어도 다시 넣지 않는다(같은 서버 · 같은 계정)', async () => {
  winReset(); await setSettings(BASE);
  const a = winRow('w4', '10.91.3.1'); servers.set(a.key, winSrv({ administrator: 'Unknown#Value2' }));
  const op1 = await mk('w3-first', [a], { accounts: { winLogin: ['Administrator'] }, candidates: [WIN_OLD] });
  { const pc = await R.startPrecheck(op1.id); await pc.done; } await R.closeOp(op1.id, { cancel: true });
  const n1 = servers.get(a.key)._auth.length; assert.equal(n1, 1);
  const op2 = await mk('w3-second', [a], { accounts: { winLogin: ['administrator'] }, candidates: [WIN_OLD] });
  { const pc = await R.startPrecheck(op2.id); await pc.done; }
  assert.equal(servers.get(a.key)._auth.length, n1, `거부된 조합을 이름만 바꿔 다시 넣지 않는다: ${servers.get(a.key)._auth}`);
});

test('W4 Linux 는 계정 이름의 대소문자를 구분한다(admin 과 Admin 은 다른 계정 — 묶지 않는다)', async () => {
  reset(); await setSettings(BASE);
  const a = bmRow('w5', '10.91.4.1'); servers.set(a.key, mkServer({ Admin: 'Other#Pass2', admin: 'Unknown#Value3' }));
  const op = await mk('w4-linux', [a], { accounts: { linuxLogin: ['admin', 'Admin'] }, candidates: ['Other#Pass2'] });
  const pc = await R.startPrecheck(op.id); await pc.done;
  assert.equal(row(op.id, a.key).login_account, 'Admin');
});

test('W5 업그레이드를 걸친 회차: 옛 판이 administrator 로 만들어 둔 새 값은 원장에 Administrator 줄이 따로 있어도 그 회차가 그대로 쓴다(새 값 없음으로 실패하지 않는다)', async () => {
  winReset(); await setSettings(BASE);
  const a = winRow('w6', '10.91.5.1'); servers.set(a.key, winSrv());
  const op = await mk('w5-mid', [a], { accounts: { winLogin: ['administrator'] }, candidates: [WIN_OLD] }); await ready(op);
  assert.deepEqual(db.all('SELECT account FROM ledger WHERE key = ? AND plan IS NOT NULL', a.key).map((r) => r.account), ['administrator']);
  // 옛 판이 남긴 다른 표기의 줄(현재 값 있음 · 검증됨)
  db.run("INSERT INTO ledger (key, account, cur, phase, campaign, verified_at, updated_at) VALUES (?,?,?,'verified','옛 회차',?,?)", a.key, 'Administrator', Vault.sealAlways(WIN_OLD), Date.now(), Date.now());
  await startW(op.id);
  assert.equal(row(op.id, a.key).state, 'changed', row(op.id, a.key).reason);
  assert.equal((await Lg.currentValue(a.key, 'administrator')).value, servers.get(a.key).acc.administrator);
  // 추가 계정도 마찬가지다 — 엔진은 바꿀 계정의 이름으로 예정 값을 찾으므로, 표기가 원장의 다른 줄로 바뀌면 '새 값 없음' 으로 그 서버 전체가 실패한다
  const b = winRow('w6b', '10.91.5.2'); servers.set(b.key, winSrv({ svcadm: WIN_OLD }));
  const op2 = await mk('w5-mid2', [b], { accounts: { winLogin: ['administrator'], extra: ['svcadm'] }, candidates: [WIN_OLD] }); await ready(op2);
  assert.deepEqual(db.all('SELECT account FROM ledger WHERE key = ? AND plan IS NOT NULL ORDER BY account', b.key).map((r) => r.account), ['administrator', 'svcadm']);
  db.run("INSERT INTO ledger (key, account, cur, phase, campaign, verified_at, updated_at) VALUES (?,?,?,'verified','옛 회차',?,?)", b.key, 'SvcAdm', Vault.sealAlways(WIN_OLD), Date.now(), Date.now());
  await startW(op2.id);
  assert.equal(row(op2.id, b.key).state, 'changed', `${row(op2.id, b.key).reason} ${row(op2.id, b.key).detail}`);
  assert.deepEqual([...servers.get(b.key)._changeLog].sort(), ['administrator', 'svcadm']);
});

test('W6 옛 판이 같은 계정을 두 줄로 남긴 서버의 재검증은 가장 최근에 검증된 줄의 값으로 본다(옛 줄의 값으로 두드리지 않는다) · 거부되면 그 줄에 표지를 남긴다', async () => {
  winReset(); await setSettings(BASE);
  const a = winRow('w7', '10.91.6.1'); servers.set(a.key, winSrv());
  const op = await mk('w6-old', [a], { accounts: { winLogin: ['Administrator'] }, candidates: [WIN_OLD] }); await ready(op); await startW(op.id); await R.closeOp(op.id);
  // 그 뒤 옛 판의 다른 회차가 administrator 로 다시 바꿨다
  servers.get(a.key).acc.administrator = 'Newer#Value77';
  db.run("INSERT INTO ledger (key, account, cur, phase, campaign, verified_at, updated_at) VALUES (?,?,?,'verified','뒤 회차',?,?)", a.key, 'administrator', Vault.sealAlways('Newer#Value77'), Date.now() + 1000, Date.now() + 1000);
  servers.get(a.key)._auth = []; await reverify(op.id);
  assert.deepEqual(servers.get(a.key)._auth, ['administrator|ok']); assert.match(row(op.id, a.key).detail, /재검증 통과/); assert.equal(row(op.id, a.key).state, 'changed');
  // 이번에는 정말로 바뀌었다 — 표지는 실제로 넣어 본 줄에 남는다
  servers.get(a.key).acc.administrator = 'Someone#Else88'; await reverify(op.id);
  assert.equal(row(op.id, a.key).state, 'check');
  assert.deepEqual(db.all('SELECT account FROM ledger_stale WHERE key = ?', a.key).map((r) => r.account), ['administrator']);
});

test('④ 짝 메모의 계정 대조도 Windows 는 대소문자를 가리지 않는다 — 두 통로가 Administrator · administrator 로 달리 적어도(어느 쪽이 소문자든) 이미 바꾼 서버라고 메모한다', async () => {
  for (const [n, first, second] of [[1, 'Administrator', 'administrator'], [2, 'administrator', 'Administrator']]) {
    winReset(); await setSettings(BASE);
    const a = winRow(`w8${n}`, `10.91.7.${n}`, { exec: 'local' });
    const b = { ...vmRow(`w8v${n}`, `10.91.7.${n}`), kind: 'vm-windows', family: 'windows', name: `w8-vm${n}`, hostName: `w8-vm${n}` };
    const sv = winSrv(); servers.set(a.key, sv); servers.set(b.key, sv);
    const tw = T.twinIndex([a, b]); assert.equal(tw.size, 2, '전제: 두 대상이 짝이다');
    const camp = `w8-camp${n}`;
    const opA = await mk(camp, [{ ...a, twin: tw.get(a.key) }], { accounts: { winLogin: [first] }, candidates: [WIN_OLD] }); await ready(opA); await startW(opA.id); await R.closeOp(opA.id);
    assert.equal(row(opA.id, a.key).state, 'changed');
    const opB = await mk(camp, [{ ...b, twin: tw.get(b.key) }], { accounts: { winLogin: [second] }, candidates: [WIN_OLD] });
    const pc = await R.startPrecheck(opB.id); await pc.done;
    assert.equal(row(opB.id, b.key).pre_state, 'mismatch'); assert.equal(row(opB.id, b.key).hint != null, true, `${first} → ${second}: 메모가 붙는다`);
  }
});

test('① 경유할 계정이 없는 서버(로그인 계정 하나만 바꿈)의 검증 대기에는 경유 값 거부 사유를 붙이지 않는다 — 닿지 못해 기다리는 것이다 · 보낸 뒤에 거부된 값은 창 안에서 다시 넣지 않고 확인 필요로 적는다', async () => {
  reset(); await setSettings(BASE);
  const a = bmRow('v1', '10.92.1.1'); servers.set(a.key, mkServer({ _downAfter: 'admin' }));
  const op = await mk('v1-direct', [a], { accounts: { linuxLogin: ['admin'], root: false }, candidates: [OLD] }); await ready(op); await startW(op.id);
  const st0 = row(op.id, a.key); assert.ok(['sent', 'verify-pending'].includes(st0.state), st0.state);
  // 새 값이 이 서버에서 거부된 기록이 있다(창 안 · 보내기 전 — 그 값을 후보로 넣어 본 점검) — 로그인 계정이 곧 검증할 계정이다
  const pv = await Lg.plannedValue(op.id, a.key, 'admin'); assert.equal(pv.ok, true); const sent = db.get("SELECT ts FROM ledger_hist WHERE key = ? AND event = 'sent'", a.key).ts;
  const seed = async (ts) => db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,'reject','seed')", ts, a.key, 'admin', await Lg.fingerprint(pv.value)); await seed(sent - 1);
  const v = await R.startVerify(op.id, {}); await v.done;
  const t = row(op.id, a.key);
  assert.equal(t.state, st0.state); assert.notEqual(t.reason, 'via-rejected'); assert.equal(t.reason, st0.reason, '원래 사유 그대로');
  // 보낸 뒤에 난 거부(v3.141): 그 값을 또 넣지 않는다 — 서버가 거부한 값이니 확인이 필요하다고 적는다
  await seed(Date.now()); servers.get(a.key)._auth = []; const v2 = await R.startVerify(op.id, {}); await v2.done; assert.deepEqual([row(op.id, a.key).state, row(op.id, a.key).reason, servers.get(a.key)._auth], ['check', 'verify-reject', []], '서버에는 아무것도 보내지 않았다');
  assert.equal((await R.verifiable(await O.opRow(op.id))).waiting, 1); await assert.rejects(() => R.startVerify(op.id, {}), (e) => e.status === 400 && e.waiting === 1);
});

/* ══ 법인 엣지의 재검증 ══ */
const AG = 'ag-3123';
/** 엣지 흉내. fail = 그 종류의 묶음은 실행 오류로 회신(결과 없음). */
function pump({ fail = [], hold = null } = {}) {
  let busy = false;
  const iv = setInterval(async () => {
    if (busy) return; busy = true;
    try {
      for (const job of E.takeEdgeJobs(AG, { startAck: true })) {
        if (job.needStart && !E.startEdgeJob(job.id, AG).go) continue;
        const sec = job.secretArgs?.targets || {};
        if (hold) await hold(job);
        const results = await X.runBatch({ mode: job.kind, targets: job.args.targets.map((t) => ({ ...t, ...sec[t.key] })) }, { concurrency: job.concurrency });
        E.completeEdgeJob(job.id, AG, fail.includes(job.kind) ? { ok: false } : { ok: true, results });
      }
    } finally { busy = false; }
  }, 2);
  return () => clearInterval(iv);
}

test('M2 엣지가 재검증 결과를 주지 않으면(실행 오류 회신) 그 법인 서버는 결과를 받지 못함으로 남는다 · 다른 법인의 통과는 그대로다', async () => {
  reset(); await setSettings(BASE);
  const a = bmRow('g1', '10.93.1.1', { exec: `edge:${AG}` }); const b = bmRow('g2', '10.93.1.2');
  servers.set(a.key, mkServer()); servers.set(b.key, mkServer());
  let stop = pump();
  let op;
  try { op = await mk('m2-edge', [a, b]); await ready(op); await startW(op.id); await R.closeOp(op.id); assert.deepEqual([row(op.id, a.key).state, row(op.id, b.key).state], ['changed', 'changed']); } finally { stop(); }
  stop = pump({ fail: ['verify'] });
  try { await reverify(op.id); } finally { stop(); }
  assert.match(row(op.id, a.key).detail, /^재검증 확인 안 됨\(root, admin\) — 법인 엣지가 결과를 알리지 않았습니다/); assert.equal(row(op.id, a.key).state, 'changed');
  assert.match(row(op.id, b.key).detail, /^재검증 통과 /);
  // 다시 되면 통과로 바뀐다
  stop = pump(); try { await reverify(op.id); } finally { stop(); }
  assert.match(row(op.id, a.key).detail, /^재검증 통과 /); assert.doesNotMatch(row(op.id, a.key).detail, /확인 안 됨/);
});

test('M2 사람이 멈춘 재검증은 넣어 보지 않은 서버에 까닭을 지어내지 않는다(메모 없음)', async () => {
  reset(); await setSettings({ ...BASE, batchSize: 1, concurrency: 1 });
  const rows = ['h1', 'h2', 'h3', 'h4'].map((x, i) => bmRow(x, `10.93.2.${i + 1}`)); for (const r of rows) servers.set(r.key, mkServer());
  const op = await mk('m2-stop', rows); await ready(op); await startW(op.id); await R.closeOp(op.id);
  const v = await R.startVerify(op.id, { re: true }); R.stopOp(op.id); await v.done;
  const ds = rows.map((r) => row(op.id, r.key).detail || '');
  assert.ok(ds.some((d) => d === ''), `멈춘 뒤의 서버는 메모가 없다: ${JSON.stringify(ds)}`);
  assert.equal(ds.some((d) => /결과를 받지 못함/.test(d)), false);
});

/* ══ ⑩ 게스트 통로의 비밀 임시 파일 ══ */

test('⑩ Linux 게스트 스크립트는 비밀 파일을 열자마자 지운다 — 명령이 도는 동안(멈춰 있어도) 값 파일이 게스트에 없다 · 표준 입력과 종료 코드는 그대로다(실제 sh)', async () => {
  const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
  const dir = fs.mkdtempSync(path.join(tmp, 'guest-')); const seen = [];
  const api = {
    guestManagerRefs: async () => null, validateGuestCreds: async () => {}, deleteGuestFiles: async () => {},
    startGuestScript: async (c, m, cr, script, o) => {
      const at = (q) => path.join(dir, path.basename(q)); const inF = o.files.find((f) => /\.in$/.test(f.path)); assert.ok(inF, '값은 파일로만 올린다');
      assert.equal(script.includes('Secret#Value1'), false, '스크립트 글자에 값이 없다');
      fs.writeFileSync(at(inF.path), inF.content, { mode: 0o600 });
      // 감싼 틀은 그대로 두고 명령만 무해한 것으로 바꿔 실제 sh 로 돌린다(실제 sudo · chpasswd 를 부르지 않는다)
      const cmd = script.slice(script.indexOf('( ') + 2, script.lastIndexOf('\n) <&3')); assert.match(cmd, /^\/bin\/sh -c '.*sudo -S -k -p "" \/bin\/sh -c "\$1" .*' pwr '/); assert.equal(cmd.includes('\n'), false, '한 줄');
      const probe = `IFS= read -r a; if [ -e '${at(inF.path)}' ]; then echo present; else echo gone; fi; echo "$a"; cat; exit 7`;
      const file = path.join(dir, 'run.sh'); fs.writeFileSync(file, script.replace(cmd, () => probe).split(inF.path).join(at(inF.path)));
      const r = spawnSync('sh', [file], { encoding: 'utf8', timeout: 20_000 }); seen.push({ code: r.status, out: r.stdout, err: r.stderr, left: fs.readdirSync(dir) });
      return { pid: 1, outFile: 'o', errFile: 'e', uploaded: [], outDir: null, made: false };
    },
    guestProcessState: async () => ({ ended: true, exitCode: 0 }), readGuestText: async () => ({ text: '' }),
  };
  const ch = createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: api, pollMs: 1 });
  const { login, session } = await ch.open({ key: 'vm:1', family: 'linux', moref: 'vm-1', vcenterId: 'vc1' }, 'admin', 'x', {}); assert.equal(login, 'ok');
  await session.trySudo('Secret#Value1');
  assert.deepEqual(seen, [{ code: 7, out: 'gone\nSecret#Value1\n', err: '', left: [] }]);
});

/* ══ 대상 · VM 폴더 탭 — 재검증에서 거부된 서버를 초록(변경 · 검증됨)으로 보이지 않는다 ══ */

test('S1 원장의 현재 값이 거부된(거부 표지) 서버는 회차를 닫은 뒤에도 대상 · 폴더 탭에서 변경 · 검증됨이 아니다 · 새 값으로 다시 검증되면 풀린다', async () => {
  reset(); await setSettings(BASE);
  const T0 = await import('../src/pwrotate/targets.js');
  const a = bmRow('s1', '10.94.1.1'); const b = bmRow('s2', '10.94.1.2'); servers.set(a.key, mkServer()); servers.set(b.key, mkServer());
  const op = await mk('s1-stale', [a, b]); await ready(op); await startW(op.id); await R.closeOp(op.id);
  servers.get(a.key).root = 'Someone#Changed1'; await reverify(op.id);
  assert.equal(row(op.id, a.key).state, 'check');
  assert.equal(db.all('SELECT account FROM ledger_stale WHERE key = ?', a.key).length, 1, '전제: 거부 표지가 있다');
  const view = async () => new Map((await V.targetsWithStatus('os', { _load: async () => ({ rows: [a, b].map((r) => ({ ...r, folderPath: '', vmFolder: '' })), vcenters: [] }) })).rows.map((r) => [r.key, r]));
  let m = await view();
  assert.equal(TX.rowStatus(m.get(b.key)).k, 'changed');
  const st = TX.rowStatus(m.get(a.key)); assert.notEqual(st.k, 'changed', `거부된 서버가 초록이다: ${JSON.stringify(st)}`); assert.equal(st.tone, 'red'); assert.match(st.label, /거부/);
  // 새 값으로 다시 바꿔 검증하면 표지가 풀린다
  const op2 = await mk('s1-stale-2', [a], { candidates: ['Someone#Changed1', OLD, OLD_ROOT] }); await ready(op2); await startW(op2.id); await R.closeOp(op2.id);
  assert.equal(row(op2.id, a.key).state, 'changed', row(op2.id, a.key).reason); m = await view(); assert.equal(TX.rowStatus(m.get(a.key)).k, 'changed');
  assert.ok(T0);
});

/* ══ ⑧ 지금 값과 같아 거절 — 비밀 문구를 바꿀 수 없는 회차 ══ */

test('⑧ 먼저 만든 새 값이 있는 회차에서 지금 값과 같아 거절되면, 비밀 문구를 바꿀 수 없다는 표지를 함께 준다(바꾸라는 안내만 주면 막다른 길이다) · 아무것도 만들지 않은 회차에는 붙이지 않는다', async () => {
  reset(); await setSettings(BASE);
  const RT = await import('../src/routes/admin/pwrotate.js'); const P = await import('../src/pwrotate/policy.js');
  const rule = { tokens: [{ type: 'host', from: 'tail', n: 3, case: 'keep' }, { type: 'fixed', text: '#' }, { type: 'secret' }, { type: 'ip', n: 3 }] };
  const SEC = 'Blue!river7-long'; const SEC2 = 'Green!field8-long';
  const a = bmRow('pl-001', '10.95.1.101'); const b = bmRow('pl-002', '10.95.1.102'); servers.set(a.key, mkServer()); servers.set(b.key, mkServer());
  const compose = { method: 'compose', rule };
  // 앞 작전: b 를 SEC 로 바꿨다
  const op0 = await mk('p8-before', [b], compose); await ready(op0, { secret: SEC }); await startW(op0.id); await R.closeOp(op0.id); assert.equal(row(op0.id, b.key).state, 'changed');
  // b 의 지금 값은 원장이 안다(후보에 넣지 않는다 — 넣으면 '기존 후보와 같은 값' 거절이 먼저다)
  // 이번 작전: 처음부터 같은 문구 → 거절(아직 만든 것이 없으니 문구를 바꾸면 된다)
  const op1 = await mk('p8-now', [a, b], compose);
  { const pc = await R.startPrecheck(op1.id); await pc.done; }
  let r = RT.planFailView(await R.makePlan(op1.id, { secret: SEC }), P.ISSUE_TEXT['same-as-current']);
  assert.equal(r.ok, false); assert.ok(r.sameValue, JSON.stringify(r)); assert.equal(r.sameValue.locked, undefined);
  await R.closeOp(op1.id, { cancel: true });
  // 나눠 만든 경우: b 가 닿지 않을 때 a 만 SEC 로 만들고, b 가 살아난 뒤 다시 만든다
  const op2 = await mk('p8-split', [a, b], compose);
  servers.get(b.key)._down = true; { const pc = await R.startPrecheck(op2.id); await pc.done; } assert.equal((await R.makePlan(op2.id, { secret: SEC })).servers, 1);
  servers.get(b.key)._down = false; { const pc = await R.startPrecheck(op2.id); await pc.done; }
  r = RT.planFailView(await R.makePlan(op2.id, { secret: SEC }), P.ISSUE_TEXT['same-as-current']);
  assert.equal(r.ok, false); assert.equal(r.sameValue?.locked, true, JSON.stringify(r));
  await assert.rejects(R.makePlan(op2.id, { secret: SEC2 }), /처음 넣은 값과 다릅니다/, '전제: 문구를 바꿔 다시 만드는 길은 막혀 있다');
  assert.equal(JSON.stringify(r).includes(SEC), false);
});

/* ══ 화면 글 ══ */

test('화면 — 서버 메모의 재검증 시각(통과 · 하지 못함)은 둘 다 브라우저 현지 시각으로 보이고, 다른 메모 조각은 그대로다', () => {
  const at = TX.fmtTs(Date.parse('2026-12-22T12:40:00Z'));
  assert.equal(TX.localizeStamps('재검증 통과 2026-12-22T12:40Z'), `재검증 통과 ${at}`);
  assert.equal(TX.localizeStamps('재검증하지 못함(root, admin — 닿지 못함) 2026-12-22T12:40Z · 저장 계정 갱신 실패(서버 등록부)'), `재검증하지 못함(root, admin — 닿지 못함) ${at} · 저장 계정 갱신 실패(서버 등록부)`);
  assert.equal(TX.localizeStamps('2026-99-99T12:40Z'), '2026-99-99T12:40Z', '날짜가 아닌 글자는 그대로'); assert.equal(TX.localizeStamps(null), '');
});

test('화면 — 원장 탭의 검증됨 수에는 거부된 현재 값이 들어가지 않는다(확인 필요로 센다) · 확인 필요가 무엇의 합인지는 서버가 준 상태 목록으로 풀어 적는다', async () => {
  assert.equal(TX.ledgerCountPhase({ phase: 'verified', stale: false }), 'verified'); assert.equal(TX.ledgerCountPhase({ phase: 'verified', stale: true }), 'check');
  assert.equal(TX.ledgerCountPhase({ phase: 'planned', stale: true }), 'planned', '다시 바꾸려고 새 값을 만든 줄은 변경 예정이다'); assert.equal(TX.ledgerCountPhase(null), '');
  const C = await import('../src/pwrotate/classify.js');
  const help = TX.attentionHelp({ attention: C.ATTENTION, labels: { state: C.STATE_LABEL } });
  for (const s of C.ATTENTION) assert.ok(help.includes(C.STATE_LABEL[s]), s);
  assert.equal(TX.attentionHelp({}), ''); assert.equal(TX.attentionHelp(null), '');
  const led = fs.readFileSync(new URL('../../web/src/views/tools/pwrotate/PwLedger.jsx', import.meta.url), 'utf8');
  assert.match(led, /filter\(\(r\) => ledgerCountPhase\(r\) === p\)/); assert.match(led, /!phase \|\| ledgerCountPhase\(r\) === phase/, '눌러서 좁힌 목록이 카드의 수와 같은 기준이다');
  const run = fs.readFileSync(new URL('../../web/src/views/tools/pwrotate/PwRun.jsx', import.meta.url), 'utf8');
  assert.equal((run.match(/<th title=\{attentionHelp\(status\)\}>확인 필요<\/th>/g) || []).length, 2);
});

/* ══ 취소 · 다시 대기 ══ */

test('취소는 변경을 시작하기 전의 회차에만 — 취소 창을 열어 둔 사이 다른 사람이 시작했으면 거절하고 회차는 그대로다(닫기는 된다)', async () => {
  reset(); await setSettings({ ...BASE, waves: [50, 100] });
  const a = bmRow('cx1', '10.96.1.1'); const b = bmRow('cx2', '10.96.1.2'); servers.set(a.key, mkServer()); servers.set(b.key, mkServer());
  const op = await mk('cx-started', [a, b], { pilotCount: 1 }); await ready(op); await startW(op.id);
  const st0 = db.get('SELECT status FROM ops WHERE id = ?', op.id).status; const cands0 = db.get('SELECT COUNT(*) AS n FROM op_cands WHERE op_id = ?', op.id).n; assert.ok(cands0 > 0);
  await assert.rejects(R.closeOp(op.id, { cancel: true }), (e) => e.status === 409 && /취소할 수 없습니다/.test(e.message));
  assert.equal(db.get('SELECT status FROM ops WHERE id = ?', op.id).status, st0); assert.equal(db.get('SELECT COUNT(*) AS n FROM op_cands WHERE op_id = ?', op.id).n, cands0, '거절한 취소는 후보도 예정 값도 거두지 않는다');
  assert.ok(db.get("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id).n > 0);
  assert.equal((await R.closeOp(op.id)).ok, true); assert.equal(db.get('SELECT status FROM ops WHERE id = ?', op.id).status, 'done');
  // 시작하지 않은 회차의 취소는 예전 그대로
  const c = bmRow('cx3', '10.96.1.3'); servers.set(c.key, mkServer());
  const op2 = await mk('cx-fresh', [c]); await ready(op2); assert.equal((await R.closeOp(op2.id, { cancel: true })).ok, true); assert.equal(db.get('SELECT status FROM ops WHERE id = ?', op2.id).status, 'cancelled');
});

test('③ 다른 통로에서 이미 변경됨 메모가 붙은 서버를 다시 대기로 돌려 재점검해도 메모가 돌아온다 — 거부된 값을 다시 넣지 않는다(인증 수 그대로) · 짝이 바꾼 계정이 거부된 적이 없으면 붙지 않는다', async () => {
  reset(); await setSettings(BASE);
  const pair = (n, sv) => { const v = vmRow(`rt${n}`, `10.97.1.${n}`); const b = bmRow(`rt${n}`, `10.97.1.${n}`, { name: `rt${n}-vm`, hostName: `rt${n}-vm` }); servers.set(v.key, sv); servers.set(b.key, sv); const tw = T.twinIndex([v, b]); assert.equal(tw.size, 2, '전제: 짝'); return [{ ...v, twin: tw.get(v.key) }, { ...b, twin: tw.get(b.key) }]; };
  const sv = mkServer(); const [v, b] = pair(1, sv);
  const sv2 = mkServer({ admin: 'Not#Known1-admin' }); const [v2, b2] = pair(2, sv2);
  // 앞 통로(등록부): 1번은 root · admin 을 바꾸고 검증, 2번은 root 만 바꿨다고 하자(직접 root 로그인)
  const opA = await mk('rt-camp', [b], {}); await ready(opA); await startW(opA.id); await R.closeOp(opA.id); assert.equal(row(opA.id, b.key).state, 'changed');
  const opA2 = await mk('rt-camp', [b2], { accounts: { linuxLogin: ['root'] } }); await ready(opA2); await startW(opA2.id); await R.closeOp(opA2.id); assert.equal(row(opA2.id, b2.key).state, 'changed');
  sv._auth = []; sv2._auth = [];
  const opB = await mk('rt-camp', [v, v2]); { const pc = await R.startPrecheck(opB.id); await pc.done; }
  assert.equal(row(opB.id, v.key).pre_state, 'mismatch'); assert.equal(row(opB.id, v.key).hint != null, true, '전제: 처음 점검에서 메모가 붙는다'); assert.equal(row(opB.id, v2.key).hint, null, '2번은 짝이 admin 을 바꾸지 않았다');
  const before = sv._auth.length; const before2 = sv2._auth.length;
  { const pc = await R.startPrecheck(opB.id, { keys: [v.key, v2.key] }); await pc.done; }
  assert.equal(sv._auth.length, before, '거부된 값을 다시 넣지 않는다'); assert.equal(sv2._auth.length, before2);
  assert.equal(row(opB.id, v.key).hint != null, true, '재점검에서도 메모가 붙는다'); assert.match(row(opB.id, v.key).detail, /다른 통로\(.+\)에서 이미 변경됨/);
  assert.equal(row(opB.id, v.key).detail.match(/이미 변경됨/g).length, 1, '메모가 겹쳐 쌓이지 않는다');
  assert.equal(row(opB.id, v2.key).hint, null, '거부된 계정(admin)을 짝이 바꾸지 않았으면 재점검에서도 붙지 않는다');
  // 변경 단계에서 불일치가 된 서버를 '다시 대기' 로 돌린 뒤의 재점검도 같다
  const sv3 = mkServer(); const [v3, b3] = pair(3, sv3);
  const opD = await mk('rt-camp', [v3]); await ready(opD);   // 먼저 점검 · 새 값까지
  const opC = await mk('rt-camp', [b3]); await ready(opC); await startW(opC.id); await R.closeOp(opC.id); assert.equal(row(opC.id, b3.key).state, 'changed');
  await startW(opD.id); assert.equal(row(opD.id, v3.key).state, 'mismatch'); assert.equal(row(opD.id, v3.key).hint != null, true, '전제: 변경 단계에서 메모');
  assert.equal((await R.retryTargets(opD.id, [v3.key])).reset, 1); assert.equal(row(opD.id, v3.key).hint, null, '돌리는 순간에는 거둔다');
  { const pc = await R.startPrecheck(opD.id, { keys: [v3.key] }); await pc.done; }   // 변경 단계는 맞았던 조합 하나만 넣었다 — 재점검은 아직 넣지 않은 후보(OLD_ROOT)를 한 번 넣는다
  const before3 = sv3._auth.length;
  { const pc = await R.startPrecheck(opD.id, { keys: [v3.key] }); await pc.done; }
  assert.equal(sv3._auth.length, before3, '넣을 후보가 남지 않았으면 인증을 보내지 않는다'); assert.equal(row(opD.id, v3.key).hint != null, true, '그래도 메모는 남는다');
});

test('③ 재점검 메모의 근거는 거부된 계정뿐이다 — 승격 후보(su root) 거부는 root 로 본다 · 맞았던 계정은 근거가 아니다 · 변경 단계는 이번 실행의 거부만 본다(지난 거부로 차단기를 가리지 않는다)', async () => {
  reset(); await setSettings(BASE);
  const pair = (n, sv) => { const v = vmRow(`ru${n}`, `10.98.1.${n}`); const b = bmRow(`ru${n}`, `10.98.1.${n}`, { name: `ru${n}-vm`, hostName: `ru${n}-vm` }); servers.set(v.key, sv); servers.set(b.key, sv); const tw = T.twinIndex([v, b]); assert.equal(tw.size, 2); return [{ ...v, twin: tw.get(v.key) }, { ...b, twin: tw.get(b.key) }]; };
  const rootOnly = async (name, b) => { const op = await mk(name, [b], { accounts: { linuxLogin: ['root'] } }); await ready(op); await startW(op.id); await R.closeOp(op.id); assert.equal(row(op.id, b.key).state, 'changed'); };
  // ⓐ 짝이 root 를 바꿨다 — admin 으로는 들어가지만 su root 가 거부된다(sudo 없음)
  const sa = mkServer({ _sudo: false }); const [va, ba] = pair(1, sa); await rootOnly('ru-a', ba); db.run('UPDATE attempts SET ts = ts - 86400000');   // 짝의 root 직접 로그인 거부도 같은 root 의 실패다(su 후보의 상한에서 함께 뺀다) — 어제의 일로 둔다
  const oa = await mk('ru-a', [va]); { const pc = await R.startPrecheck(oa.id); await pc.done; }
  assert.deepEqual([row(oa.id, va.key).pre_state, row(oa.id, va.key).pre_reason], ['excluded', 'no-escalation']); assert.equal(row(oa.id, va.key).hint != null, true, '전제');
  { const pc = await R.startPrecheck(oa.id, { keys: [va.key], all: true }); await pc.done; }
  assert.equal(row(oa.id, va.key).pre_reason, 'no-escalation'); assert.equal(row(oa.id, va.key).hint != null, true, '재점검 — su root 거부가 근거로 남는다');
  // ⓑ 짝은 root 만 바꿨고, 이 통로에서 root 는 거부된 적이 없다(예전에 맞았을 뿐) — 불일치는 admin 후보가 틀려서다
  const sb = mkServer({ admin: 'Not#Known2-admin' }); const [vb, bb] = pair(2, sb);
  await Lg.recordAttempts('op-old', [{ key: vb.key, account: 'root', fp: 'A'.repeat(22), result: 'ok' }]); await rootOnly('ru-b', bb);
  const ob = await mk('ru-b', [vb]); for (let i = 0; i < 2; i += 1) { const pc = await R.startPrecheck(ob.id, i ? { keys: [vb.key] } : {}); await pc.done; }
  assert.equal(row(ob.id, vb.key).pre_state, 'mismatch'); assert.equal(row(ob.id, vb.key).hint, null, '맞았던 계정은 근거가 아니다');
  // ⓒ 변경 단계: root 의 거부는 예전 것이고, 이번 불일치는 admin 이다 — 메모를 붙이면 차단기가 이 실패를 세지 않는다
  const sc = mkServer(); const [vc, bc] = pair(3, sc);
  await Lg.recordAttempts('op-old', [{ key: vc.key, account: 'root', fp: 'B'.repeat(22), result: 'reject' }]); db.run("UPDATE attempts SET ts = ts - 86400000 WHERE op_id = 'op-old'"); await rootOnly('ru-c', bc);   // 어제의 거부 — 창 안이면 같은 서버의 다른 통로도 그 횟수를 함께 센다(v3.141)
  const oc = await mk('ru-c', [vc]); await ready(oc); sc.admin = 'Changed#Meanwhile3'; await startW(oc.id);
  assert.equal(row(oc.id, vc.key).state, 'mismatch'); assert.equal(row(oc.id, vc.key).hint, null);
});
