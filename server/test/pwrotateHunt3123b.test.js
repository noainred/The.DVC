import './_isolateConfig.js';
/**
 * pwrotateHunt3123b.test.js — v3.141 점검(2026-12-22 '버그 수정') 메인 묶음 B: 회차 만들기의 계정 입력 · 바꿀 계정 고르기.
 * 가짜 통로만 쓴다(서버에 접속하지 않는다). 절대 시간 단언 없음.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123b-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
delete process.env.SSRF_ALLOW_LOOPBACK;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const St = await import('../src/pwrotate/settings.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const db = await pwDb();

const OLD = 'Old#Pass1-admin'; const WIN_OLD = 'Old#Win1-admin';
const servers = new Map();
const chan = () => ({
  async open(t, account, password) {
    const sv = servers.get(t.key); const k = t.family === 'windows' ? String(account).toLowerCase() : account;
    if (!sv) return { login: 'unreachable' };
    if (sv.acc[k] !== password) return { login: 'reject' };
    return { login: 'ok', session: { persistent: true, family: t.family,
      async probe(accts) { const o = {}; for (const a of accts) o[a] = sv.acc[t.family === 'windows' ? String(a).toLowerCase() : a] != null ? 'local' : 'missing';
        return t.family === 'windows' ? { isAdmin: true, isDc: false, builtinAdmin: 'Administrator', domain: false, accounts: o } : { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'sudo-nopasswd', accounts: o, uses: {} }; },
      async trySudo() { return 'not-allowed'; }, async trySu() { return 'ok'; }, async trySuDropped() { return 'ok'; },
      async change(p) { (sv._changeLog ||= []).push(p.account); sv.acc[t.family === 'windows' ? String(p.account).toLowerCase() : p.account] = p.newValue; return { ok: true }; },
      rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv.acc[t.family === 'windows' ? String(a).toLowerCase() : a] === pw ? 'ok' : 'unknown'; },
});
const winRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-windows', family: 'windows', channel: 'winrm', noChannel: '', name: `${id}-win`, hostName: `${id}-win`, ip, port: 0, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', twin: null, ...o });
const linRow = (id, ip, o = {}) => ({ key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${id}-lin`, hostName: `${id}-lin`, ip, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', twin: null, ...o });
const mk = (name, rows, extra = {}) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [OLD, WIN_OLD], pilotCount: 5, ...extra }, { by: 'alice', _targets: { rows } });
const reset = async () => { X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), winrm: chan() })); E._resetForTest(); R._resetRunnerForTest(); await St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 4, credSync: false }); };
const precheck = async (id, o = {}) => { const r = await R.startPrecheck(id, o); await r.done; };
const row = (opId, key) => db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', opId, key);
const startW = async (id) => { const w = await R.startWave(id, { by: 'alice', ackAttention: true }); await w.done; };

test('로그인에 쓴 계정을 바꾸지 않기로 한 회차는 Windows 에서도 그 계정을 바꾸지 않는다 — 추가 계정만 바꾼다', async () => {
  await reset();
  const w = winRow('lw1', '10.92.1.1'); servers.set(w.key, { acc: { administrator: WIN_OLD, localadmin: 'Local#Old1-value' } });
  const op = await mk('lw-keep', [w], { accounts: { winLogin: ['Administrator'], loginSelf: false, extra: ['localadmin'] } });
  await precheck(op.id);
  assert.deepEqual(JSON.parse(row(op.id, w.key).accounts), ['localadmin'], '바꿀 계정에 로그인 계정이 없다');
  const p = await R.makePlan(op.id, {}, { by: 'alice' }); assert.equal(p.values, 1);
  await startW(op.id);
  assert.equal(row(op.id, w.key).state, 'changed'); assert.deepEqual(servers.get(w.key)._changeLog, ['localadmin']);
  assert.equal(servers.get(w.key).acc.administrator, WIN_OLD, '끈 선택대로 로그인 계정은 그대로다');
});

const AG = 'ag-3123b';
/** 옛 판본 엣지 흉내 — 그 엔진은 `want.login` 을 Windows 에서 보지 않는다(칸을 지워 같은 동작을 만든다). */
function oldEdge(seen = []) {
  let busy = false;
  const iv = setInterval(async () => {
    if (busy) return; busy = true;
    try {
      for (const job of E.takeEdgeJobs(AG, { startAck: true })) {
        if (job.needStart && !E.startEdgeJob(job.id, AG).go) continue;
        const sec = job.secretArgs?.targets || {}; seen.push({ kind: job.kind, targets: job.args.targets });
        const results = await X.runBatch({ mode: job.kind, targets: job.args.targets.map((t) => { const want = { ...t.want }; delete want.login; return { ...t, want, ...sec[t.key] }; }) }, { concurrency: job.concurrency });
        E.completeEdgeJob(job.id, AG, { ok: true, results });
      }
    } finally { busy = false; }
  }, 2);
  return () => clearInterval(iv);
}

test('끈 선택은 옛 판본 엣지에서도 지켜진다 — 점검 결과의 로그인 계정에 새 값을 만들지 않고, 변경 묶음에는 이미 끝난 계정으로 알린다', async () => {
  await reset();
  const w = winRow('lw2', '10.92.1.2', { exec: `edge:${AG}` }); const only = winRow('lw3', '10.92.1.3', { exec: `edge:${AG}` });
  servers.set(w.key, { acc: { administrator: WIN_OLD, localadmin: 'Local#Old2-value' } }); servers.set(only.key, { acc: { administrator: WIN_OLD } });
  const seen = []; const stop = oldEdge(seen);
  try {
    const op = await mk('lw-oldedge', [w, only], { accounts: { winLogin: ['Administrator'], loginSelf: false, extra: ['localadmin'] } });
    await precheck(op.id);
    assert.deepEqual(JSON.parse(row(op.id, w.key).accounts), ['localadmin']); assert.equal(row(op.id, w.key).pre_state, 'pending');
    assert.deepEqual([row(op.id, only.key).pre_state, row(op.id, only.key).pre_reason], ['excluded', 'nothing-to-change'], '바꿀 계정이 남지 않은 서버는 제외다(통과로 두지 않는다)');
    const p = await R.makePlan(op.id, {}, { by: 'alice' }); assert.deepEqual([p.servers, p.values], [1, 1]);
    await startW(op.id);
    assert.equal(row(op.id, w.key).state, 'changed'); assert.deepEqual(servers.get(w.key)._changeLog, ['localadmin']); assert.equal(servers.get(w.key).acc.administrator, WIN_OLD);
    assert.deepEqual(seen.find((x) => x.kind === 'change').targets[0].done, ['Administrator']);
  } finally { stop(); }
});

test('끈 선택이어도 함께 바꿀 계정에 직접 적은 이름은 바꾼다(대소문자 무관) · 켠 회차 · Linux 는 예전 그대로다', async () => {
  await reset();
  const acc = (o) => ({ winLogin: ['Administrator'], linuxLogin: ['admin'], ...o });
  const w = winRow('lw4', '10.92.1.4'); servers.set(w.key, { acc: { administrator: WIN_OLD } });
  const op = await mk('lw-explicit', [w], { accounts: acc({ loginSelf: false, extra: ['administrator'] }) }); await precheck(op.id); await R.makePlan(op.id, {}, { by: 'a' }); await startW(op.id);
  assert.equal(row(op.id, w.key).state, 'changed'); assert.notEqual(servers.get(w.key).acc.administrator, WIN_OLD);
  const w2 = winRow('lw5', '10.92.1.5'); const l2 = linRow('ll5', '10.92.1.6'); const l3 = linRow('ll6', '10.92.1.7');
  servers.set(w2.key, { acc: { administrator: WIN_OLD } }); servers.set(l2.key, { acc: { admin: OLD, root: 'Root#Old1-value' } }); servers.set(l3.key, { acc: { admin: OLD, root: 'Root#Old1-value' } });
  const op2 = await mk('lw-on', [w2, l2], { accounts: acc({}) }); await precheck(op2.id);
  assert.deepEqual([JSON.parse(row(op2.id, w2.key).accounts), JSON.parse(row(op2.id, l2.key).accounts)], [['Administrator'], ['root', 'admin']]);
  const op3 = await mk('lw-linux-off', [l3], { accounts: acc({ loginSelf: false }) }); await precheck(op3.id);
  assert.deepEqual(JSON.parse(row(op3.id, l3.key).accounts), ['root']);
});

test('같은 작전의 다음 회차 — 로그인 계정을 바꾸지 않는 Windows 회차가 끝낸 서버는 건너뛴다(로그인 계정이 남았다고 다시 넣지 않는다)', async () => {
  const V = (...a) => new Set(a);
  assert.equal(O.campaignDone({ family: 'windows', accounts: { loginSelf: false, extra: ['localadmin'], winLogin: ['Administrator'] }, verified: V('localadmin'), survey: { account: 'Administrator', skipped: [] } }), true);
  assert.equal(O.campaignDone({ family: 'windows', accounts: { loginSelf: true, extra: ['localadmin'], winLogin: ['Administrator'] }, verified: V('localadmin'), survey: { account: 'Administrator', skipped: [] } }), false);
});

test('계정 이름을 말없이 거르거나 기본 계정으로 바꾸지 않는다 — 쓸 수 없는 이름 · 상한 초과 · 장비 계정 · 바꿀 계정 없음은 400 이고 회차가 생기지 않는다(넣은 글자는 문구에 싣지 않는다)', async () => {
  await reset();
  const w = winRow('lv1', '10.92.2.1'); servers.set(w.key, { acc: { administrator: WIN_OLD } });
  const before = db.get('SELECT COUNT(*) AS n FROM ops').n;
  const bad = async (accounts, re, extra = {}) => { await assert.rejects(mk('bad-acct', [w], { accounts, ...extra }), (e) => { assert.equal(e.status, 400, e.message); assert.match(e.message, re); assert.equal(/Secret|svc backup|관리자1/.test(e.message), false, '넣은 글자를 싣지 않는다'); return true; }); };
  await bad({ linuxLogin: ['admin', 'Secret#Typed1'] }, /Linux 로그인 계정 2번째 이름은 쓸 수 없는 형식/);
  await bad({ winLogin: ['svc backup'] }, /Windows 로그인 계정 1번째 이름은 쓸 수 없는 형식.*띄어쓰기/);
  await bad({ winLogin: ['관리자1'] }, /Windows 로그인 계정 1번째/);
  await bad({ extra: ['localadmin', '관리자1'] }, /함께 바꿀 계정 2번째/);
  await bad({ extra: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'] }, /함께 바꿀 계정은 6개까지입니다\(7개/);
  await bad({ linuxLogin: 'admin' }, /목록이어야 합니다/); await bad({ linuxLogin: [1] }, /글자여야 합니다/);
  await bad({ root: false, loginSelf: false, extra: ['', ' '] }, /바꿀 계정이 없습니다/);
  await assert.rejects(O.createOp({ campaign: 'bad-dev', kind: 'esxi', method: 'random', accounts: { device: 'Secret Typed' } }, { by: 'a', _targets: { rows: [{ key: 'esx:1', kind: 'esxi', family: 'device', channel: 'esxi', name: 'e', ip: '', corp: 'vc1' }] } }), (e) => e.status === 400 && /바꿀 계정의 이름/.test(e.message) && !e.message.includes('Secret'));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ops').n, before);
  // 빈 칸 · 빈 목록은 예전처럼 기본 계정(설정)을 쓴다 · 여섯 개까지는 받는다
  const ok = await mk('ok-acct', [w], { accounts: { linuxLogin: [], winLogin: [''], extra: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'] } });
  const cfg = JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', ok.id).cfg);
  assert.deepEqual(cfg.accounts.winLogin, St.loadSettings().winLogin); assert.equal(cfg.accounts.extra.length, 6);
  await R.closeOp(ok.id, { cancel: true });
});

test('설정의 기본 로그인 계정도 같은 판정 — 쓸 수 없는 이름을 말없이 버리고 저장했다고 하지 않는다', async () => {
  const cur = St.loadSettings();
  for (const patch of [{ winLogin: ['svc backup'] }, { linuxLogin: ['admin', '9bad name'] }, { linuxLogin: Array.from({ length: 7 }, (_, i) => `a${i}`) }]) {
    const e = St.settingsFormatIssue({ ...cur, ...patch }); assert.equal(e?.status, 400, JSON.stringify(patch)); assert.match(e.message, /저장하지 않았습니다/);
  }
  assert.equal(St.settingsFormatIssue(cur), null);
});

test('화면 — Windows 이름은 쉼표로만 나눈다(띄어쓰기가 든 이름을 두 계정으로 쪼개지 않는다) · 상한으로 말없이 자르지 않는다', () => {
  const src = (f) => fs.readFileSync(new URL(`../../web/src/views/tools/pwrotate/${f}`, import.meta.url), 'utf8');
  assert.match(src('PwNew.jsx'), /winLogin: splitNames\(winLogin, \/\[,\\n\]\+\/\)/); assert.doesNotMatch(src('PwNew.jsx').match(/const splitNames[^\n]+/)[0], /slice/);
  assert.match(src('PwSettings.jsx'), /winLogin: names\(winLogin, \/\[,\\n\]\+\/\)/);
});
