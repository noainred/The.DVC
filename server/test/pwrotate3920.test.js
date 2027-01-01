// v3.92 — 서버 관리자 비밀번호 일괄 변경(pwrotate/). 새 값 정책 · 분류 · 시도 예산 · 단계 선택 · 엣지 결과 정제 · 원장(항상 암호화) ·
//   회차 전체 흐름(가짜 통로) · 2인 승인 · 엣지 큐(비밀 1회) · 엣지 워커 · 포탈 밖 사본 · AD 연결 · 설정 · 라우트 게이트.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrotate-'));
process.env.CONFIG_DIR = tmp;
process.env.PORT = '4000';
process.env.DATA_SOURCE = 'live';   // 실제 모드의 일을 시험한다 — 데모는 등록부에 쓰지도 엣지에 맡기지도 않는다(v3.141)
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
// 이 기능은 자격증명 저장 방식이 '암호화' 인 포탈에서만 쓴다(병합 반증 A1) — 시험 폴더를 암호화 정책으로 둔다. 평문 설치는 아래 'A1' 시험이 따로 본다.
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const P = await import('../src/pwrotate/policy.js');
const C = await import('../src/pwrotate/classify.js');
const O = await import('../src/pwrotate/ops.js');
const T = await import('../src/pwrotate/targets.js');
const Sz = await import('../src/pwrotate/sanitize.js');
const Lg = await import('../src/pwrotate/ledger.js');
const V = await import('../src/pwrotate/vault.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const F = await import('../src/pwrotate/offsite.js');
const A = await import('../src/pwrotate/ad.js');
const St = await import('../src/pwrotate/settings.js');
const Lx = await import('../src/pwrotate/linux.js');
const W = await import('../src/agent/pwrotateWorker.js');
const { pwDb } = await import('../src/pwrotate/db.js');
R._setExecNowForTest(async () => () => null);   // 이 시험의 대상 줄은 등록부에 없다(지운 등록으로 읽힌다 — v3.141). 실행 위치는 대상 줄에 정해 둔 그대로

const RULE = { tokens: [{ type: 'host', from: 'tail', n: 4, case: 'upper' }, { type: 'fixed', text: '#' }, { type: 'secret' }, { type: 'ip', n: 3 }] };

test('규칙 조합 — 비밀 문구 조각이 없으면 거부하고, 재료를 못 읽으면 값을 지어내지 않는다', () => {
  assert.equal(P.normalizeRule({ tokens: [{ type: 'host', n: 4 }, { type: 'ip', n: 3 }] }).ok, false);
  const rule = P.normalizeRule(RULE).rule;
  assert.deepEqual(P.composePassword(rule, { name: 'web-prod-0142.corp', ip: '10.20.30.142' }, 'Blue!river7'), { value: '0142#Blue!river7142' });
  assert.deepEqual(P.composePassword(rule, { name: 'web1', ip: '' }, 'Blue!river7'), { issue: 'no-ip' });
  assert.deepEqual(P.composePassword(rule, { name: 'web', ip: '10.20.30.142' }, 'Blue!river7'), { issue: 'host-short' }, 'v3.93: 이름이 조각보다 짧으면 짧은 값을 만들지 않는다');
  assert.equal(P.normalizeRule({ tokens: [{ type: 'secret' }, { type: 'fixed', text: 'a b' }] }).ok, false);
});

test('새 값 기준 — 짧음 · 기존 후보와 같음 · 장비 금지 문자', () => {
  assert.deepEqual(P.checkPassword('short', {}).issues, ['short', 'upper', 'digit', 'special']);
  assert.deepEqual(P.checkPassword('Abcdefgh1234!xyz', { candidates: ['Abcdefgh1234!xyz'] }).issues, ['same-as-old']);
  assert.deepEqual(P.checkPassword('Abcdefgh1234!xyz:', { kind: 'idrac', deviceRules: P.DEVICE_RULES }).issues, ['device-char']);
  assert.equal(P.checkPassword('Abcdefgh1234!xyz', {}).ok, true);
});

test('새 값 만들기 — 하나라도 기준 미달이면 통째로 실패 · 파생은 서버마다 다르고 같은 입력이면 같다 · 단일은 범위끼리 달라야 한다', () => {
  const tg = [{ key: 'a', name: 'srv-a', ip: '10.0.0.1', corp: 'c1', kind: 'vm-linux' }, { key: 'b', name: 'srv-b', ip: '10.0.0.2', corp: 'c2', kind: 'vm-linux' }];
  const d1 = P.planPasswords({ method: 'derive', targets: tg, secrets: { seed: 'seed-value-123456' }, opName: 'op' });
  const d2 = P.planPasswords({ method: 'derive', targets: tg, secrets: { seed: 'seed-value-123456' }, opName: 'op' });
  assert.equal(d1.ok, true);
  assert.notEqual(d1.values.get('a'), d1.values.get('b'));
  assert.equal(d1.values.get('a'), d2.values.get('a'));
  assert.notEqual(P.planPasswords({ method: 'derive', targets: tg, secrets: { seed: 'seed-value-123456' }, opName: 'other' }).values.get('a'), d1.values.get('a'));
  const s1 = P.planPasswords({ method: 'single', targets: tg, secrets: { single: { scope: 'corp', values: { c1: 'Abcdefgh1234!xyz' } } } });
  assert.equal(s1.ok, false); assert.deepEqual(s1.failures, [{ key: 'b', issues: ['no-single'] }]); assert.equal(s1.values, undefined);
  const s2 = P.planPasswords({ method: 'single', targets: tg, secrets: { single: { scope: 'corp', values: { c1: 'Abcdefgh1234!xyz', c2: 'Abcdefgh1234!xyz' } } } });
  assert.equal(s2.ok, false);
  const rnd = P.planPasswords({ method: 'random', targets: tg });
  assert.equal(rnd.ok, true); assert.notEqual(rnd.values.get('a'), rnd.values.get('b')); assert.equal(P.checkPassword(rnd.values.get('a'), {}).ok, true);
  assert.equal(P.planPasswords({ method: 'compose', rule: P.normalizeRule(RULE).rule, targets: tg, secrets: { secret: 'a' } }).ok, false);
});

test('분류 — 검증 결과 · 차단기 · 요약', () => {
  assert.equal(C.verifyState('ok'), 'changed'); assert.equal(C.verifyState('reject'), 'check'); assert.equal(C.verifyState('timeout'), 'verify-pending');
  assert.equal(C.breakerVerdict([{ state: 'changed' }, { state: 'failed' }, { state: 'check' }, { state: 'reverted' }]).why, 'consecutive');
  assert.equal(C.breakerVerdict([{ state: 'failed' }, { state: 'unreachable' }, { state: 'failed' }, { state: 'changed' }]).trip, false, '닿지 못함은 실패로 세지 않고, 마지막이 성공이면 연속이 아니다');
  const mixed = []; for (let i = 0; i < 12; i++) mixed.push({ state: i % 3 === 0 ? 'failed' : 'changed', reason: `r${i}` });
  assert.equal(C.breakerVerdict(mixed).why, 'rate');
  const un = []; for (let i = 0; i < 10; i++) un.push({ state: i < 6 ? 'unreachable' : 'changed' });
  assert.equal(C.breakerVerdict(un).why, 'unreachable');
  const s = C.summarize([{ state: 'changed' }, { state: 'check' }, { state: 'pending' }, { state: 'sent' }]);
  assert.equal(s.attention, 2); assert.equal(s.done, 1);
});

test('시도 예산 — 계정당 · 서버당 상한 안에서만, 거부된 조합은 다시 넣지 않고, su 는 따로 센다', () => {
  const values = [{ account: null, fp: 'f1', value: 'v1' }, { account: null, fp: 'f2', value: 'v2' }, { account: null, fp: 'f3', value: 'v3' }];
  const fresh = () => ({ rejectsByAccount: new Map(), rejectsTotal: 0, rejected: new Set() });
  let r = O.pickTries({ accounts: ['root', 'admin'], values, st: fresh(), limit: { perAccount: 2, perTarget: 3 } });
  assert.deepEqual(r.tries.map((t) => `${t.account}:${t.fp}`), ['root:f1', 'admin:f1', 'root:f2'], '계정마다 한 번씩(시안 ⑦) — 첫 계정이 서버당 상한을 다 쓰지 않는다(v3.141)');
  assert.equal(r.budgetHit, true);
  const st = { rejectsByAccount: new Map([['root', 1]]), rejectsTotal: 1, rejected: new Set(['root\nf1']) };
  r = O.pickTries({ accounts: ['root'], values, st, limit: { perAccount: 2, perTarget: 3 } });
  assert.deepEqual(r.tries.map((t) => t.fp), ['f2'], '거부된 f1 은 빼고, 남은 예산 1번만');
  r = O.pickTries({ accounts: ['root'], values, st: { rejectsByAccount: new Map([['root', 2]]), rejectsTotal: 2, rejected: new Set(['root\nf1', 'root\nf2']) }, limit: { perAccount: 2, perTarget: 3 } });
  assert.deepEqual(r.tries, []); assert.equal(r.budgetHit, true);
  r = O.pickTries({ accounts: ['admin'], values, st: fresh(), limit: { perAccount: 2, perTarget: 3 }, combo: { a: 'admin', fp: 'f2', rfp: 'f3' }, wantSu: true });
  assert.deepEqual(r.tries.map((t) => `${t.account}:${t.fp}`), ['admin:f2'], '사전 점검에서 맞은 조합만');
  assert.deepEqual(r.rootTries.map((t) => t.fp), ['f3']);
  r = O.pickTries({ accounts: ['admin'], values, st: fresh(), limit: { perAccount: 2, perTarget: 3 }, wantSu: true });
  assert.equal(r.rootTries.length, 2, 'su 로 넣는 root 값도 계정당 상한');
});

test('단계 선택 — 시험은 법인 · 종류를 돌아가며, 비율 단계는 법인마다 누적 비율까지만', () => {
  const el = []; for (let i = 0; i < 40; i++) el.push({ key: `k${i}`, corp: i < 30 ? 'A' : 'B', kind: i % 2 ? 'vm-linux' : 'vm-windows' });
  const pilot = O.pickWave(el, { wave: 0, pilotCount: 4 });
  assert.equal(pilot.length, 4); assert.equal(new Set(pilot.map((t) => `${t.corp}|${t.kind}`)).size, 4);
  const w1 = O.pickWave(el, { wave: 1, waves: [10, 100], denomByCorp: new Map([['A', 30], ['B', 10]]), assignedByCorp: new Map([['A', 1]]) });
  assert.equal(w1.filter((t) => t.corp === 'A').length, 2, 'A: ceil(30×10%) − 이미 1 = 2');
  assert.equal(w1.filter((t) => t.corp === 'B').length, 1);
  assert.equal(O.pickWave(el, { wave: 2, waves: [10, 100] }).length, 40);
  assert.equal(O.pickWave(el, { wave: 2, waves: [10, 100], corps: new Set(['B']) }).length, 10);
});

test('엣지 결과 정제 — 요청한 서버만 · 지문은 base64url 도 받는다 · 모르는 상태는 변경이면 결과 모름 · 모르는 필드는 버린다', async () => {
  const fp = await Lg.fingerprint('some-value');
  assert.match(fp, /^[A-Za-z0-9_-]{8,64}$/);
  const m = Sz.sanitizeResults('change', [
    { key: 'vm:a', state: 'changed', attempts: [{ account: 'root', fp, result: 'ok' }, { account: 'root', fp: 'bad fp!', result: 'ok' }, { account: 'root', fp, result: 'weird' }], value: 'LEAK', newValue: 'LEAK', accounts: [{ account: 'root', state: 'changed', value: 'LEAK' }] },
    { key: 'vm:other', state: 'changed' },
    { key: 'vm:b', state: 'totally-unknown' },
    { key: 'vm:a', state: 'failed' },
  ], ['vm:a', 'vm:b']);
  assert.deepEqual([...m.keys()], ['vm:a', 'vm:b']);
  assert.equal(m.get('vm:a').state, 'changed', '같은 키의 둘째 줄은 반영하지 않는다');
  assert.deepEqual(m.get('vm:a').attempts.map((a) => a.fp), [fp], '시도 기록이 지문 형식 때문에 버려지지 않는다(회귀: 16진만 받던 정규식)');
  assert.equal(JSON.stringify([...m.values()]).includes('LEAK'), false);
  assert.equal(m.get('vm:b').state, 'sent');
  assert.equal(Sz.sanitizeResults('precheck', [{ key: 'vm:b', state: 'changed' }], ['vm:b']).get('vm:b').state, 'unreachable', '점검 결과가 변경됨일 수 없다');
  assert.equal(Sz.sanitizeResults('change', 'nope', ['vm:a']).size, 0);
});

test('대상 조립 · 범위 — 통로 판정, AD 모름은 어느 쪽에도 넣지 않는다, 폴더는 경계에서 자른다', () => {
  const rows = T.composeTargets({
    kind: 'os',
    vms: [
      { id: 'vc1:vm-1', vcenterId: 'vc1', name: 'lin1', guestOS: 'Rocky Linux 9', powerState: 'POWERED_ON', toolsRunningStatus: 'guestToolsRunning', toolsStatus: 'RUNNING', ipAddress: '10.0.0.1', folder: 'Prod/Web', folderPath: '/Prod/Web' },
      { id: 'vc1:vm-2', vcenterId: 'vc1', name: 'win1', guestOS: 'Microsoft Windows Server 2019', powerState: 'POWERED_OFF', folder: 'Production', folderPath: '/Production' },
      { id: 'vc1:vm-3', vcenterId: 'vc1', name: 'tpl', guestOS: 'Rocky Linux 9', template: true, powerState: 'POWERED_OFF', folder: 'Prod', folderPath: '/Prod' },
    ],
    vcenters: [{ id: 'vc1', name: '법인1' }], execMap: new Map([['vc1', { where: 'local' }]]),
    extra: [{ id: 'e1', corp: 'vc1', kind: 'bm-windows', name: 'pw1', host: '10.9.9.9', port: 22 }],
  });
  const by = new Map(rows.map((r) => [r.name, r]));
  assert.equal(by.get('win1').noChannel, 'powered-off'); assert.equal(by.get('tpl').noChannel, 'template');
  assert.equal(by.get('pw1').channel, 'winrm', '물리 Windows 는 WinRM 통로(v3.93)'); assert.equal(by.get('pw1').port, 5986, '등록된 SSH 포트(22)가 아니라 WinRM 포트');
  assert.equal(by.get('lin1').ad, 'unknown');
  assert.equal(T.filterTargets(rows, { ad: 'unjoined' }).length, 0);
  assert.equal(T.filterTargets(rows, { ad: 'any' }).length, rows.length);
  const inProd = T.filterTargets(rows, { folder: { vcenterId: 'vc1', path: '/Prod' } }).map((r) => r.name).sort();
  assert.deepEqual(inProd, ['lin1', 'tpl'], '/Prod 가 /Production 을 끌어오지 않는다');
  assert.deepEqual(T.filterTargets(rows, { keys: ['x:e1'], vcenterIds: ['nope'] }).map((r) => r.name), ['pw1']);
});

test('Linux 점검 스크립트 — 계정 이름은 검증된 것만 싣고, 이 컨테이너에서 실제로 돌려 읽힌다(아무것도 바꾸지 않는다)', () => {
  const script = Lx.probeScript(['root', 'bad;rm -rf /', '$(id)']);
  assert.equal(script.includes('rm -rf'), false); assert.equal(script.includes('$(id)'), false);
  assert.equal(/\b(chpasswd|usermod|useradd|userdel)\b|(^|[;&|]\s*)(sudo\s+)?passwd\b/m.test(script), false, '점검 스크립트에 바꾸는 명령이 없다');
  const out = execFileSync('sh', ['-c', script], { encoding: 'utf8', timeout: 20_000 });
  const p = Lx.parseProbe(out);
  assert.ok(p && Number.isInteger(p.uid)); assert.equal(p.accounts.root, 'local');
});

/* ── 저장: 항상 암호화 ── */
test('원장 — DB 에 원문이 없고(전역 봉인 수준과 무관하게 고정 수준), 지문은 풀 수 없으며, 단계가 예정 → 보냄 → 검증으로 간다', async () => {
  assert.equal(V.keyReady().ok, true, '전제: 암호화 정책 + 디스크 키');
  assert.equal((await Lg.keyCheck({ write: false })).ok, true, '확인 값이 아직 없으면 조회는 통과(만들지 않는다)');
  assert.equal((await pwDb()).get('SELECT v FROM meta WHERE k = ?', 'keyCheck'), undefined, '조회 경로는 확인 값을 만들지 않는다');
  assert.equal((await Lg.keyCheck({ write: true })).ok, true);
  assert.equal(V.isSealed((await pwDb()).get('SELECT v FROM meta WHERE k = ?', 'keyCheck').v), true);
  const sealed = V.sealAlways('Plain-Value-9!'); assert.equal(V.isSealed(sealed), true);
  assert.match(sealed, /^enc\$1\$aes-256-gcm\$15\$/, '전역 봉인 수준(이 시험은 1 = aes-128 · 2^14)이 아니라 고정 수준(2)으로 봉인한다'); assert.equal(sealed.includes('Plain-Value-9!'), false);
  assert.deepEqual(V.openStrict(sealed), { ok: true, value: 'Plain-Value-9!' });
  assert.equal(V.openStrict('Plain-Value-9!').ok, false, '봉인되지 않은 값을 값으로 돌려주지 않는다');
  assert.throws(() => V.assertSealed('Plain-Value-9!'));
  await Lg.planValues('op-t', '작전', [{ key: 'x:l1', account: 'root', value: 'New-Value-123!x', name: 'l1', ip: '10.0.0.9', corp: 'c', kind: 'bm-linux' }], { by: 'alice' });
  let row = (await Lg.listLedger()).rows.find((r) => r.key === 'x:l1');
  assert.equal(row.phase, 'planned'); assert.equal(row.hasPlan, true); assert.equal(row.hasCurrent, false);
  assert.equal(JSON.stringify(row).includes('New-Value'), false, '목록에 값이 없다');
  await Lg.markSent('op-t', 'x:l1', 'root');
  assert.equal((await Lg.listLedger()).rows.find((r) => r.key === 'x:l1').phase, 'sent');
  await Lg.commitVerified('op-t', '작전', 'x:l1', 'root', { oldValue: 'Old-Value-1!' });
  row = (await Lg.listLedger()).rows.find((r) => r.key === 'x:l1');
  assert.equal(row.phase, 'verified'); assert.equal(row.hasPlan, false); assert.equal(row.hasPrevious, true);
  assert.equal((await Lg.revealValue('x:l1', 'root', 'cur', { by: 'alice' })).value, 'New-Value-123!x');
  assert.equal((await Lg.revealValue('x:l1', 'root', 'prev', { by: 'alice' })).value, 'Old-Value-1!');
  assert.equal((await Lg.revealValue('x:l1', 'root', 'plan', { by: 'alice' })).ok, false);
  assert.ok((await Lg.ledgerHistory('x:l1', 'root')).some((h) => h.event === 'viewed-cur' && h.by === 'alice'), '열람이 이력에 남는다');
  const db = await pwDb(); db.exec?.('PRAGMA wal_checkpoint(TRUNCATE)');
  const raw = Buffer.concat(fs.readdirSync(tmp).filter((f) => f.startsWith('pwrotate.db')).map((f) => fs.readFileSync(path.join(tmp, f))));
  for (const v of ['New-Value-123!x', 'Old-Value-1!']) assert.equal(raw.includes(v), false, 'DB 파일에 원문이 없다');
});

/* ── 회차 전체 흐름(가짜 통로) ── */
const servers = new Map();
const fakeCh = () => ({
  ssh: {
    kind: 'ssh',
    async open(t, account, password) {
      const sv = servers.get(t.key);
      if (!sv || sv._down) return { login: 'unreachable' };
      sv._logins = (sv._logins || 0) + 1;
      if (sv[account] !== password) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: 'linux',
        async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'none', accounts: o, uses: {} }; },
        async trySudo() { return 'not-allowed'; }, async trySu(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; }, async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
        async change(p) { sv._changes = (sv._changes || 0) + 1; if (sv._policy || sv._failOn === p.account) return { ok: false, code: 'policy-reject' }; sv[p.account] = p.newValue; return { ok: true }; },
        rekey() {}, async close() {} } };
    },
    async validate(t, a, pw) { const sv = servers.get(t.key); return sv && sv[a] === pw ? 'ok' : 'unknown'; },
  },
});
/** 단계 시작 — 2인 승인이 필요하면 다른 사람(bob)이 승인한다(v3.93: 남은 서버를 전부 넣는 시작은 시험 단계여도 승인이 필요하다). */
async function startW(id, o) { let w = await R.startWave(id, o); if (w.needApproval) w = await R.approveWave(id, { by: 'bob', digest: w.digest }); return w; }
function fleet(n, prefix) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const key = `bm:${prefix}${i}`;
    servers.set(key, { root: i % 7 === 3 ? 'OtherOld#9' : 'Old#Pass1' });
    rows.push({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `${prefix}-${i}`, hostName: `${prefix}-${i}`, ip: `10.0.${i % 3}.${i + 10}`, port: 22, vcenterId: `vc${i % 3}`, corp: `vc${i % 3}`, corpName: `법인${i % 3}`, exec: 'local', ad: 'unknown' });
  }
  return rows;
}

test('회차 전체 흐름 — 사전 점검은 아무것도 바꾸지 않고, 새 값은 원장에 먼저, 시험 → 단계 → 2인 승인(본인 승인 거부) → 전체, 원장 값 = 서버 값', async () => {
  X._setChannelsForTest(fakeCh);
  const rows = fleet(30, 'srv');
  servers.get('bm:srv5')._down = true; servers.get('bm:srv6')._policy = true;
  rows.push({ key: 'bm:win', kind: 'bm-windows', family: 'windows', channel: 'none', noChannel: 'winrm-none', name: 'w1', ip: '10.9.9.9', vcenterId: 'vc0', corp: 'vc0', corpName: '법인0', exec: 'local', ad: 'unknown' });
  // 후보 3개 · 계정당 2번: 셋째 후보를 쓰는 서버는 예산 때문에 닿지 못한다(잠금 방지가 우선)
  const op = await O.createOp({ campaign: '침해 대응 1차', kind: 'os', method: 'random', candidates: ['Old#Pass1', 'Nope#1', 'OtherOld#9'], accounts: { linuxLogin: ['root'] }, pilotCount: 3 }, { by: 'alice', _targets: { rows } });
  assert.equal(op.targets, 31); assert.equal(op.candidates, 3);
  await assert.rejects(() => R.makePlan(op.id, {}, { by: 'alice' }), /사전 점검/, '사전 점검 전에는 새 값을 만들지 않는다');

  let r = await R.startPrecheck(op.id); await r.done;
  let v = await O.opView(op.id);
  assert.equal(v.phase, 'prechecked'); assert.equal(v.status, 'idle');
  assert.equal(v.summary.by.excluded, 1); assert.equal(v.summary.by.unreachable, 1);
  assert.equal(v.summary.by.mismatch, 4, 'i%7==3 인 4대(3,10,17,24)는 셋째 후보라 예산 안에서 못 맞춘다');
  assert.equal(v.summary.by.pending, 25);
  assert.equal([...servers.values()].reduce((n, s) => n + (s._changes || 0), 0), 0, '사전 점검은 변경 명령을 부르지 않는다');
  const tg = await O.listOpTargets(op.id);
  assert.equal(tg.find((t) => t.key === 'bm:srv3').reason, 'budget');
  assert.ok(servers.get('bm:srv3')._logins <= 2, '계정당 2번을 넘겨 넣지 않는다');
  assert.equal(tg.find((t) => t.key === 'bm:win').reason, 'winrm-none');

  const plan = await R.makePlan(op.id, {}, { by: 'alice' });
  assert.equal(plan.ok, true); assert.equal(plan.servers, 25); assert.equal(plan.values, 25);
  assert.equal((await Lg.listLedger()).rows.filter((l) => l.planOp === op.id && l.phase === 'planned').length, 25, '서버로 보내기 전에 원장에 먼저 있다');

  r = await R.startWave(op.id, { by: 'alice' }); await r.done;
  v = await O.opView(op.id);
  assert.equal(r.started, 3); assert.equal(v.wave, 0); assert.equal(v.summary.by.changed, 3);

  // 남은 단계 — 확인 필요가 생기면 ack 없이는 못 넘어간다(srv6 = 정책 거절)
  let guard = 0; let approval = null;
  while (guard++ < 8) {
    let w;
    try { w = await R.startWave(op.id, { by: 'alice' }); }
    catch (e) { assert.equal(e.needAck, true); w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); }
    if (w.needApproval) { approval = w; break; }
    await w.done;
  }
  assert.ok(approval, '마지막(전체) 단계는 승인 요청이 된다');
  v = await O.opView(op.id);
  assert.equal(v.approval.requestedBy, 'alice'); assert.equal(v.status === 'running', false);
  const before = v.summary.by.changed;
  await assert.rejects(() => R.approveWave(op.id, { by: 'alice' }), (e) => e.status === 403, '요청한 사람은 승인할 수 없다');
  assert.equal((await O.opView(op.id)).summary.by.changed, before);
  await assert.rejects(() => R.approveWave(op.id, { by: 'bob' }), (e) => e.status === 409 && e.code === 'approval-changed', '무엇을 보고 승인하는지(표지) 없이는 승인하지 않는다');
  r = await R.approveWave(op.id, { by: 'bob', digest: v.approval.digest }); await r.done;
  v = await O.opView(op.id);
  assert.equal(v.summary.by.changed, 24); assert.equal(v.summary.by.failed, 1); assert.equal(v.summary.by.pending, 0);
  assert.equal(v.approval.approvedBy, 'bob');

  const led = (await Lg.listLedger()).rows.filter((l) => l.key.startsWith('bm:srv'));
  assert.equal(led.filter((l) => l.phase === 'verified').length, 24);
  for (const l of led.filter((x) => x.phase === 'verified')) {
    const cur = await Lg.revealValue(l.key, l.account, 'cur', { by: 't' });
    assert.equal(cur.value, servers.get(l.key)[l.account], '원장의 현재 값 = 서버의 값');
    assert.equal((await Lg.revealValue(l.key, l.account, 'prev', { by: 't' })).value, 'Old#Pass1', '바꾸기 전 값을 이전 값으로 남긴다');
  }
  assert.equal(servers.get('bm:srv6').root, 'Old#Pass1', '거절된 서버는 그대로');
  const db = await pwDb();
  assert.ok(db.get("SELECT COUNT(*) AS n FROM attempts WHERE result = 'ok'").n >= 24, '시도 기록이 남는다');
  assert.equal(db.all('SELECT sealed FROM op_cands WHERE op_id = ?', op.id).every((c) => V.isSealed(c.sealed)), true, '후보는 봉인해 저장');

  const closed = await R.closeOp(op.id);
  assert.equal(closed.ok, true);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM op_cands WHERE op_id = ?', op.id).n, 0, '닫으면 후보를 지운다');
  db.exec?.('PRAGMA wal_checkpoint(TRUNCATE)');
  const raw = Buffer.concat(fs.readdirSync(tmp).filter((f) => f.startsWith('pwrotate.db')).map((f) => fs.readFileSync(path.join(tmp, f))));
  for (const val of ['Old#Pass1', 'OtherOld#9', servers.get('bm:srv0').root]) assert.equal(raw.includes(val), false, 'DB 파일에 원문이 없다');
});

test('다음 회차 — 원장의 현재 값을 맨 먼저 넣어 후보 없이도 들어가고, 같은 작전에서 이미 바꾼 서버는 다시 넣지 않는다', async () => {
  X._setChannelsForTest(fakeCh);
  const rows = fleet(30, 'srv').slice(0, 3);
  for (const r of rows) servers.get(r.key).root = null;        // fleet() 이 초기화한 값을 되돌린다(아래에서 원장 값으로 맞춘다)
  for (const r of rows) servers.get(r.key).root = (await Lg.revealValue(r.key, 'root', 'cur', { by: 't' })).value;
  const same = await O.createOp({ campaign: '침해 대응 1차', kind: 'os', method: 'random', candidates: ['Wrong#Cand1'], accounts: { linuxLogin: ['root'] } }, { by: 'alice', _targets: { rows } });
  assert.equal((await O.listOpTargets(same.id)).every((t) => t.state === 'skipped' || t.state === 'excluded'), true, '같은 작전 · 이미 검증된 서버');
  await R.closeOp(same.id, { cancel: true });
  const next = await O.createOp({ campaign: '정기 2차', kind: 'os', method: 'random', candidates: ['Wrong#Cand1'], accounts: { linuxLogin: ['root'] } }, { by: 'alice', _targets: { rows } });
  for (const s of rows) servers.get(s.key)._logins = 0;
  const r = await R.startPrecheck(next.id); await r.done;
  const v = await O.opView(next.id);
  assert.equal(v.summary.by.pending, 3, '원장 값으로 한 번에 로그인');
  for (const s of rows) assert.equal(servers.get(s.key)._logins, 1, '틀린 후보를 먼저 넣지 않는다');
  await R.closeOp(next.id, { cancel: true });
});

/* ── 엣지 ── */
/* ── 반증 점검(v3.92) 확정 결함 D1~D7 고정 ── */
/** 앞 시험이 승인 없이 바꾼 등록 서버를 누계에서 뺀다 — 이 시험들의 대상 목록에는 그 서버들이 없어 분모에 들지 않는다(실제로는 목록이 늘 전부다). */
const freshShare = async () => (await pwDb()).run('UPDATE op_targets SET sent_at = NULL');
test('D1 — 시험 단계에 서버를 직접 골라도 시험 대수를 넘지 못한다(키 목록으로 전 대상을 한 번에 바꿀 수 없다)', async () => {
  X._setChannelsForTest(fakeCh); await freshShare();
  const rows = fleet(12, 'dd');
  for (const r of rows) servers.get(r.key).root = 'Old#Pass1';
  const op = await O.createOp({ campaign: 'D1 점검', kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 2 }, { by: 'alice', _targets: { rows } });
  let r = await R.startPrecheck(op.id); await r.done;
  assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
  await assert.rejects(() => R.startWave(op.id, { by: 'alice', keys: rows.map((x) => x.key) }), (e) => e.status === 400 && /시험 단계는 2대/.test(e.message));
  await assert.rejects(() => R.previewWave(op.id, { keys: rows.slice(0, 3).map((x) => x.key) }), (e) => e.status === 400);
  assert.equal([...rows].filter((x) => servers.get(x.key).root !== 'Old#Pass1').length, 0, '거부된 요청은 아무것도 바꾸지 않는다');
  r = await R.startWave(op.id, { by: 'alice', keys: ['bm:dd7', 'bm:dd9'] }); await r.done;
  assert.equal(r.started, 2); assert.equal(r.wave, 0);
  assert.deepEqual(rows.filter((x) => servers.get(x.key).root !== 'Old#Pass1').map((x) => x.key), ['bm:dd7', 'bm:dd9'], '고른 두 대만 바뀐다');
  // 순수 함수: 키 목록은 시험 단계에서만 듣고(다른 단계에서는 무시), 시험 대수에서 자른다
  const el = rows.map((x) => ({ key: x.key, corp: x.corp, kind: x.kind }));
  assert.equal(O.pickWave(el, { wave: 0, pilotCount: 2, keys: new Set(el.map((x) => x.key)) }).length, 2);
  assert.equal(O.pickWave(el, { wave: 1, waves: [100], keys: new Set(['bm:dd0']) }).length, 12);
  // D7 — 회차 목록의 요약(SQL 로 묶어 센 값)은 회차 상세의 요약과 같다
  const listed = (await O.listOps()).find((o) => o.id === op.id);
  assert.deepEqual(listed.summary, (await O.opView(op.id)).summary);
  // D6 — 재시작 정리: 이 회차가 값을 보낸 이력이 있는 서버는 원장이 이미 승격됐어도 '변경 보냄', 이력이 없으면 '대기'
  const db = await pwDb();
  db.run("UPDATE op_targets SET state = 'running' WHERE op_id = ? AND key IN ('bm:dd7','bm:dd0')", op.id);
  assert.equal(db.get("SELECT phase FROM ledger WHERE key = 'bm:dd7' AND account = 'root'").phase, 'verified');
  R._resetRunnerForTest(); await R.recover();
  assert.equal(db.get("SELECT state FROM op_targets WHERE op_id = ? AND key = 'bm:dd7'", op.id).state, 'sent', '보낸 서버를 대기로 되돌리지 않는다(다시 보내면 옛 값으로 로그인해 거부가 쌓인다)');
  assert.equal(db.get("SELECT state FROM op_targets WHERE op_id = ? AND key = 'bm:dd0'", op.id).state, 'pending');
  await R.closeOp(op.id);
});

test('D2 — 변경 명령의 종료 코드를 못 받으면 "바뀌지 않음" 이 아니라 결과 모름이다(검증이 확정)', async () => {
  const sh = (r) => ({ exec: async () => r });
  const p = { escalation: 'root', account: 'root', newValue: 'New#Value1' };
  assert.deepEqual(await Lx.changeLinux(sh({ code: null, stdout: '', stderr: '', timedOut: true }), p), { ok: false, unknown: true });
  assert.deepEqual(await Lx.changeLinux(sh({ code: null, stdout: '', stderr: '' }), p), { ok: false, unknown: true });
  assert.deepEqual(await Lx.changeLinux(sh({ code: null, stdout: '', stderr: '', flipped: true }), p), { ok: false, unknown: true });
  assert.deepEqual(await Lx.changeLinux(sh({ code: 0, stdout: 'PWR go\nPWR rc=0\nPWR hash=unknown\n', stderr: '' }), p), { ok: true });
  assert.deepEqual(await Lx.changeLinux(sh({ code: 0, stdout: '', stderr: '' }), p), { ok: false, unknown: true }, '끝 코드 0 만으로 바뀌었다고 하지 않는다(v3.141 — 시작 파일이 셸을 갈아치운 서버는 아무 일도 하지 않고 0 으로 끝난다)');
  // 까닭은 chpasswd 를 부른 뒤의 글(우리 표지 `PWR go` 다음)에서만 읽는다(v3.141 반증 A-13) — 실제 서버의 답 꼴 그대로
  const refused = (say) => ({ code: 1, stdout: 'PWR begin\nPWR go\nPWR rc=1\nPWR hash=same\nPWR fin\n', stderr: `PWR begin\nPWR go\n${say}\nPWR fin\n` });
  assert.equal((await Lx.changeLinux(sh(refused('BAD PASSWORD: too short')), p)).code, 'policy-reject');
  // 종료 코드가 있는 실패는 **우리 표지가 보일 때만** 미변경이 분명하다 — 표지가 없으면 출력을 읽지 못한 것이다(v3.141 반증 XD-4: 바뀐 서버를 미변경이라 했다)
  assert.deepEqual(await Lx.changeLinux(sh({ code: 1, stdout: '\nPWR begin\n\nPWR fin\n', stderr: '\nPWR begin\nx\nPWR fin\n' }), p), { ok: false, code: 'change-error' });
  assert.deepEqual(await Lx.changeLinux(sh({ code: 1, stdout: '', stderr: 'x' }), p), { ok: false, unknown: true });
});

test('D3 — 엣지가 "시작하지 않음" · "실행 오류" 로 회신하면 성공 회신과 구분한다(무음으로 변경 보냄이 되지 않는다)', async () => {
  E._resetForTest(); X._setChannelsForTest(null); await freshShare();
  const rows = fleet(2, 'ee').map((r) => ({ ...r, exec: 'edge:e1', corp: 'vcE', vcenterId: 'vcE', corpName: '법인E' }));
  for (const r of rows) servers.get(r.key).root = 'Old#Pass1';
  let reply = 'run'; let stop = false; let jobs = 0;
  const pump = (async () => {
    while (!stop) {
      for (const job of E.takeEdgeJobs('e1')) {
        jobs += 1;
        const body = reply === 'run' ? await W.runPwRotateJob(job, { _runBatch: (b, o) => X.runBatch(b, { ...o, _channels: fakeCh() }) })
          : reply === 'late' ? { ok: false, notStarted: true, reason: 'x' } : { ok: false, reason: 'BOOM-REMOTE-TEXT' };
        E.completeEdgeJob(job.id, 'e1', body);
      }
      await new Promise((r) => setTimeout(r, 5));
    }
  })();
  try {
    const op = await O.createOp({ campaign: 'D3 점검', kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 2 }, { by: 'alice', _targets: { rows } });
    let r = await R.startPrecheck(op.id); await r.done;
    assert.equal((await O.opView(op.id)).summary.by.pending, 2);
    assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
    // ① 시작하지 않음(옛 방식 엣지 — 인출이 곧 시작이라 인출 때 '보냄' 이 이미 기록됐다). v3.118 2차 S3(의도 변경): 예전에는 엣지의 말만 믿고 표시를 거둬 대기로
    //    되돌렸다(실제로 나간 변경이 다시 나갈 수 있었다). 이제 승인 뒤의 '시작 안 함' 과 똑같이 '변경 보냄 · 결과 모름'(edge-after-go)으로 남기고 검증이 확정한다.
    reply = 'late';
    r = await startW(op.id, { by: 'alice' }); await r.done;
    let tg = await O.listOpTargets(op.id);
    assert.deepEqual(tg.map((t) => [t.state, t.reason]), [['sent', 'edge-after-go'], ['sent', 'edge-after-go']]);
    assert.equal((await Lg.listLedger()).rows.filter((l) => l.planOp === op.id).every((l) => l.phase === 'sent'), true, '보냄 표시 · 예정 값은 그대로');
    assert.match((await O.opView(op.id)).note, /시작하지 않았다고 알렸습니다/);
    // 사람이 서버에서 확인하고 '미변경' 으로 정리 → 다시 대기로(아래 ② 가 같은 서버로 이어 간다)
    for (const t of tg) await R.resolveUnchanged(op.id, t.key);
    assert.equal((await R.retryTargets(op.id, tg.map((t) => t.key))).reset, 2);
    assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).ok, true);
    // ② 실행 오류 — 바뀌었는지 모른다: '변경 보냄'(사유 edge-unknown) + 고정 문구(엣지가 보낸 문구는 싣지 않는다)
    reply = 'boom';
    r = await startW(op.id, { by: 'alice' }); await r.done;
    tg = await O.listOpTargets(op.id);
    assert.deepEqual(tg.map((t) => [t.state, t.reason]), [['sent', 'edge-unknown'], ['sent', 'edge-unknown']]);
    const note = (await O.opView(op.id)).note;
    assert.match(note, /실행 오류로 회신/); assert.equal(note.includes('BOOM'), false);
    assert.equal(rows.every((x) => servers.get(x.key).root === 'Old#Pass1'), true);
    assert.ok(jobs >= 3);
    await R.closeOp(op.id).catch(() => {});
  } finally { stop = true; await pump; E._resetForTest(); }
});

test('D5 — 한 계정만 바뀐 서버를 다시 돌리면 끝난 계정은 건너뛰고 남은 계정만 바꾼다(plan-missing 반복 없음)', async () => {
  X._setChannelsForTest(fakeCh); E._resetForTest();
  const rows = fleet(1, 'pp');
  const sv = servers.get('bm:pp0'); sv.root = 'Old#Pass1'; sv.app = 'App#Old1'; sv._failOn = 'root';
  const op = await O.createOp({ campaign: 'D5 점검', kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'], extra: ['app'] }, pilotCount: 1 }, { by: 'alice', _targets: { rows } });
  let r = await R.startPrecheck(op.id); await r.done;
  assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).values, 2);
  r = await startW(op.id, { by: 'alice' }); await r.done;
  assert.notEqual(sv.app, 'App#Old1', 'app 은 바뀌었다'); assert.equal(sv.root, 'Old#Pass1', 'root 는 거절됐다');
  const appNew = sv.app;
  assert.equal((await Lg.listLedger()).rows.find((l) => l.key === 'bm:pp0' && l.account === 'app').phase, 'verified');
  sv._failOn = null;
  assert.deepEqual(await R.retryTargets(op.id, ['bm:pp0']), { reset: 1, skipped: 0, renew: 1, held: 0 }, '정책이 거절한 값은 거둔다(v3.141 — 새로 만든다)');
  assert.equal((await R.makePlan(op.id, {}, { by: 'alice' })).values, 1, '거절된 root 만 새로 만든다');
  let w = await R.startWave(op.id, { by: 'alice', ackAttention: true });
  if (w.needApproval) w = await R.approveWave(op.id, { by: 'bob', digest: w.digest });
  await w.done;
  const t = (await O.listOpTargets(op.id))[0];
  assert.equal(t.state, 'changed', `다시 돌리면 끝난다(사유: ${t.reason})`);
  assert.equal(sv.app, appNew, '끝난 계정은 다시 건드리지 않는다');
  assert.equal((await Lg.revealValue('bm:pp0', 'root', 'cur', { by: 't' })).value, sv.root);
  await R.closeOp(op.id);
});

test('엣지 큐 — 비밀은 인출 응답 한 번에만, 한 번에 한 묶음, 남의 엣지는 회신할 수 없다', async () => {
  E._resetForTest();
  const p = E.enqueueEdgeJob('Edge-A', 'change', { targets: [{ key: 'vm:a' }] }, { targets: { 'vm:a': { plan: { root: 'SECRET-NEW' } } } });
  const p2 = E.enqueueEdgeJob('edge-a', 'precheck', { targets: [{ key: 'vm:b' }] }, { targets: {} });
  assert.deepEqual(E.takeEdgeJobs('edge-b'), []);
  const got = E.takeEdgeJobs('edge-a');
  assert.equal(got.length, 1); assert.equal(got[0].kind, 'change'); assert.equal(got[0].secretArgs.targets['vm:a'].plan.root, 'SECRET-NEW');
  assert.ok(got[0].ttlMs > 0);
  assert.equal(E._peekForTest().find((j) => j.id === got[0].id).hasSecret, false, '인출하면 중앙 메모리에서 지운다');
  assert.deepEqual(E.takeEdgeJobs('edge-a'), [], '돌리는 묶음이 있으면 다음 것을 주지 않는다(재전송도 없다)');
  assert.equal(E.completeEdgeJob(got[0].id, 'edge-b', { ok: true }).status, 403);
  assert.equal(E.completeEdgeJob(got[0].id, 'EDGE-A', { ok: true, results: [] }).ok, true);
  assert.deepEqual(await p, { ok: true, result: { ok: true, results: [] } });
  assert.equal(E.completeEdgeJob(got[0].id, 'edge-a', {}).stale, true, '닫힌 작업의 늦은 회신은 반영하지 않는다');
  const g2 = E.takeEdgeJobs('edge-a'); assert.equal(g2[0].kind, 'precheck');
  assert.equal(E.completeEdgeJob('nope', 'edge-a', {}).stale, true);
  E.completeEdgeJob(g2[0].id, 'edge-a', { ok: true, results: [] }); await p2;
  assert.equal((await E.enqueueEdgeJob('', 'change', {})).notSent, true);
  assert.equal((await E.enqueueEdgeJob('edge-a', 'rm-rf', {})).notSent, true);
  assert.ok(E.SECRET_TTL_MS <= E.PICKUP_MS, '비밀 보류 시한이 인출 대기보다 길지 않다');
  E._resetForTest();
});

test('엣지 워커 — 비밀을 대상에 합쳐 실행하고, 시한이 지났으면 시작하지 않으며, 중앙 주소가 없으면 돌지 않는다', async () => {
  let seen = null;
  const res = await W.runPwRotateJob({ id: 'j1', kind: 'change', ttlMs: 30_000, concurrency: 2, args: { targets: [{ key: 'vm:a', channel: 'guest' }, { nokey: 1 }] }, secretArgs: { targets: { 'vm:a': { tries: [{ account: 'root', value: 'old' }], plan: { root: 'NEW' } } } } },
    { _runBatch: async (b, o) => { seen = { b, o }; return [{ key: 'vm:a', state: 'changed' }]; } });
  assert.equal(res.ok, true); assert.equal(seen.b.mode, 'change'); assert.equal(seen.b.targets.length, 1);
  assert.equal(seen.b.targets[0].plan.root, 'NEW'); assert.equal(seen.o.concurrency, 2); assert.ok(seen.o.signal);
  assert.equal((await W.runPwRotateJob({ kind: 'change', ttlMs: 1000, args: {} }, { receivedAt: Date.now() - 5000, _runBatch: async () => { throw new Error('돌면 안 된다'); } })).notStarted, true);
  assert.equal((await W.runPwRotateJob({ kind: 'change', ttlMs: 0, args: {} })).notStarted, true);
  assert.equal((await W.runPwRotateJob({ kind: 'weird', ttlMs: 5000, args: {} })).ok, false);
  const boom = await W.runPwRotateJob({ kind: 'verify', ttlMs: 5000, args: { targets: [{ key: 'a' }] } }, { _runBatch: async () => { throw new Error('remote output SECRET'); } });
  assert.equal(boom.ok, false); assert.equal(boom.reason.includes('SECRET'), false, '오류 원문을 싣지 않는다');
  const ad = await W.runPwRotateJob({ kind: 'ad', ttlMs: 5000, args: { cfg: { url: 'ldaps://dc', baseDn: 'DC=a', bindDn: 'x@a' } }, secretArgs: { password: 'pw' } }, { _fetchComputers: async (cfg, pw) => ({ ok: true, cfg, pw }) });
  assert.equal(ad.pw, 'pw'); assert.equal(ad.cfg.url, 'ldaps://dc');
  W._resetPwRotateWorkerForTest();
  assert.equal(await W.runPwRotateWorkerOnce(), null, '중앙 주소가 없는 노드(중앙 자신)는 인출하지 않는다');
  assert.equal(typeof W.pwrotateWorkerStatus(), 'object');
});

/* ── 사본 · AD · 설정 ── */
test('포탈 밖 사본 — 맞는 문구로만 열리고, 약한 문구는 받지 않으며, 봉인 파일에 원문이 없다', async () => {
  assert.ok(F.passphraseIssue('short')); assert.match(F.passphraseIssue('Aa1-Bb2-Cc3-Dd4') || '', /16자/, '15자는 종류가 섞여 있어도 짧다'); assert.ok(F.passphraseIssue('alllowercaseonlyletters')); assert.equal(F.passphraseIssue('Correct-Horse-42-Battery'), null);
  const text = await F.sealBundle({ rows: [{ key: 'x:l1', account: 'root', current: 'Top-Secret-Value-1!' }], exportedAt: 1 }, 'Correct-Horse-42-Battery');
  assert.equal(text.includes('Top-Secret-Value-1!'), false);
  const ok = await F.inspectBundle(text, 'Correct-Horse-42-Battery');
  assert.equal(ok.ok, true); assert.equal(ok.count, 1); assert.equal(ok.withCurrent, 1); assert.equal(JSON.stringify(ok).includes('Top-Secret'), false, '시험 결과에 값이 없다');
  assert.equal((await F.inspectBundle(text, 'Wrong-Horse-42-Battery!')).ok, false);
  assert.equal((await F.inspectBundle('{"not":"a bundle"}', 'Correct-Horse-42-Battery')).ok, false);
  const ex = await F.exportLedger('Correct-Horse-42-Battery', { by: 'alice' });
  assert.ok(ex.count >= 1);
  const opened = await F.openBundle(ex.text, 'Correct-Horse-42-Battery');
  assert.equal(opened.payload.rows.find((r) => r.key === 'x:l1').current, 'New-Value-123!x');
  await assert.rejects(() => F.exportLedger('weak', { by: 'alice' }));
});

test('AD 연결 — 암호화 연결만, 주소 · 계정이 바뀌면 저장 비밀번호를 물려받지 않는다, 엣지가 준 목록은 정제한다', async () => {
  assert.equal(A.normalizeLink({ url: 'ldap://dc.corp', baseDn: 'DC=a', bindDn: 'x@a' }).ok, false);
  assert.equal(A.normalizeLink({ url: 'ldaps://dc.corp:636', baseDn: 'DC=corp,DC=com', bindDn: 'svc@corp.com' }).ok, true);
  let r = await A.saveLink('vc1', { url: 'ldaps://dc1.corp', baseDn: 'DC=corp,DC=com', bindDn: 'svc@corp.com', password: 'Ad-Read-Pw-1!' });
  assert.equal(r.ok, true);
  let l = (await A.listLinks()).find((x) => x.corp === 'vc1');
  assert.equal(l.hasPassword, true); assert.equal(JSON.stringify(l).includes('Ad-Read-Pw'), false);
  r = await A.saveLink('vc1', { url: 'ldaps://dc1.corp', baseDn: 'DC=corp,DC=com', bindDn: 'svc@corp.com', domain: 'corp.com' });
  assert.equal((await A.listLinks()).find((x) => x.corp === 'vc1').hasPassword, true, '같은 접속처면 비밀번호 유지');
  r = await A.saveLink('vc1', { url: 'ldaps://evil.example', baseDn: 'DC=corp,DC=com', bindDn: 'svc@corp.com' });
  assert.equal(r.droppedPassword, true);
  assert.equal((await A.listLinks()).find((x) => x.corp === 'vc1').hasPassword, false);
  const db = await pwDb();
  assert.equal(db.all('SELECT password FROM ad_links WHERE password IS NOT NULL').every((x) => V.isSealed(x.password)), true);
  const clean = A.sanitizeComputers([{ name: 'HOST1', dns: 'host1.corp.com', os: 'Windows Server 2019', evil: '<script>' }, { name: 'bad name with spaces and $(x)' }, null, 'str', { name: 'x'.repeat(500) }]);
  assert.ok(clean.length >= 1 && clean.length <= 2); assert.equal(JSON.stringify(clean).includes('script'), false);
  await A.removeLink('vc1');
});

test('설정 — 범위를 벗어난 값은 맞추고, 단계는 100 으로 끝나며, 시간 창은 자정을 넘는다', () => {
  const s = St.normalizeSettings({ waves: [50, 10], perAccountTries: 99, perTargetTries: 0, twoPerson: false, batchSize: 500 });
  assert.deepEqual(s.waves, [10, 50, 100]); assert.equal(s.perAccountTries, St.LIMITS.perAccountTries[1]); assert.equal(s.batchSize, St.LIMITS.batchSize[1]); assert.equal(s.twoPerson, false);
  assert.equal(St.normalizeSettings({}).twoPerson, true, '2인 승인은 기본 켬');
  assert.ok(St.normalizeSettings({}).perAccountTries <= 3);
  const win = { enabled: true, start: '22:00', end: '06:00' };
  assert.equal(St.inWindow(win, 'Asia/Seoul', Date.UTC(2026, 0, 1, 14, 30)), true);   // 23:30 KST
  assert.equal(St.inWindow(win, 'Asia/Seoul', Date.UTC(2026, 0, 1, 3, 0)), false);    // 12:00 KST
  assert.equal(St.inWindow({ ...win, enabled: false }, 'Asia/Seoul', Date.UTC(2026, 0, 1, 3, 0)), true);
  assert.equal(St.saveSettings({ twoPerson: false }).twoPerson, false);
  assert.equal(St.loadSettings().twoPerson, false);
  St.saveSettings({ twoPerson: true });
  assert.equal(fs.existsSync(path.join(tmp, 'pwrotate-settings.json')), true);
});

/* ── 소스 스윕: 게이트 ── */
test('라우트 게이트 — 전 라우트가 admin · 전체 범위 · 설정 소유자, 바꾸는 동작과 값 열람은 본인 OTP, 값을 싣는 응답은 둘뿐', () => {
  const src = stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/pwrotate.js'), 'utf8'));
  assert.match(src, /const gate = \[adminOnly, fleetOnly, requireSettingsOwner\];/);
  assert.match(src, /const gateOtp = \[\.\.\.gate, requireOwnOtp\];/);
  const routes = [...src.matchAll(/adminRouter\.(get|post|put|delete)\('([^']+)', \.\.\.(gateOtp|gate),/g)].map((m) => ({ method: m[1], path: m[2], gate: m[3] }));
  assert.equal(routes.length, (src.match(/adminRouter\.(get|post|put|delete)\(/g) || []).length, '게이트 없이 등록된 라우트가 없다');
  assert.ok(routes.length >= 30);
  // OTP 없이 받는 쓰기 — 멈춤 · 승인 요청 취소(멈추는 방향) · 사본 복원 시험(값을 돌려주지 않는다). 종류 지정 · 추가 대상/AD 연결 삭제는 대상 구성을 바꾸므로 OTP(반증 D4)
  const NO_OTP_WRITES = new Set(['/pwrotate/ops/:id/stop', '/pwrotate/ops/:id/approval-cancel', '/pwrotate/ledger/offsite-test']);
  for (const r of routes) {
    if (r.method === 'get') continue;
    if (r.gate === 'gateOtp') continue;
    assert.ok(NO_OTP_WRITES.has(r.path) && (r.method !== 'put'), `${r.method} ${r.path} 는 OTP 가 필요하다`);
  }
  for (const p of ['/pwrotate/ledger/reveal', '/pwrotate/ledger/offsite', '/pwrotate/ops', '/pwrotate/ops/:id/wave', '/pwrotate/ops/:id/approve', '/pwrotate/ops/:id/plan', '/pwrotate/settings', '/pwrotate/ops/:id/resolve', '/pwrotate/ops/:id/close'])
    assert.equal(routes.find((r) => r.path === p && r.method !== 'get')?.gate, 'gateOtp', p);
  assert.equal((src.match(/value: r\.value/g) || []).length, 1, '값을 싣는 응답은 열람 하나');
  assert.equal(/logAudit\(req/.test(src), false);
  assert.equal(/req\.body[^;\n]{0,80}console\./.test(src), false);
  // 중앙 ↔ 엣지 — agent 토큰에 묶인다
  const central = stripComments(fs.readFileSync(path.join(SRC, 'routes/central/opsRoutes.js'), 'utf8'));
  const seg = central.slice(central.indexOf("'/pwrotate-ops'"), central.indexOf("'/pwrotate-result'") + 900);
  assert.match(seg, /takeEdgeJobs\(/); assert.match(seg, /completeEdgeJob\(/); assert.match(seg, /no-store/);
  assert.equal(/req\.(query|body)\??\.agent/.test(seg), false, '엣지 이름은 인증된 agent 에서만 얻는다');
  const index = fs.readFileSync(path.join(SRC, 'index.js'), 'utf8');
  assert.match(index, /app\.use\('\/api\/central\/pwrotate-result', BIG_JSON\)/);
});

test('비밀은 표준 입력 · 일회용 파일로만 — 명령줄 · 환경 변수 · 로그에 싣지 않는다(소스 스윕)', () => {
  for (const f of ['linux.js', 'chSsh.js', 'chGuest.js', 'chIdrac.js', 'chEsxi.js', 'engine.js', 'runner.js', 'exec.js', 'edgeOps.js', 'credsync.js', 'ledger.js']) {
    const src = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', f), 'utf8'));
    assert.equal(/console\.(log|warn|error)\([^)]*\b(password|newValue|oldValue|value|secret|plain)\b[^)]*\)/.test(src), false, `${f}: 비밀을 콘솔에 찍지 않는다`);
    assert.equal(/fs\.writeFileSync\(/.test(src), false, `${f}: 직접 쓰기 금지`);
  }
  const lx = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/linux.js'), 'utf8'));
  assert.match(lx, /stdin/); assert.equal(/echo\s+["'$`{][^|\n]*\|\s*chpasswd/.test(lx), false, 'echo 값 | chpasswd 형태가 없다');
});

/* ── 병합 반증(main v3.91 연동) A1 ~ A8 ─────────────────────────────────── */
const childRun = (dir, body, env = {}) => {
  const out = execFileSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', body], { cwd: path.join(SRC, '..'), env: { ...process.env, CONFIG_DIR: dir, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(out.trim().split('\n').pop());
};

test('A1 — 평문 설치(정책 파일 없음)에서는 조회도 저장도 키 파일을 만들지 않고 거절한다(포탈 전체 비밀 저장이 잠기지 않는다)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrotate-plain-'));
  const r = childRun(dir, `
    const V = await import('./src/pwrotate/vault.js');
    const S = await import('./src/security/secretVault.js');
    const k = V.keyReady(); let thrown = '';
    try { V.sealAlways('Some-Value-123!'); } catch (e) { thrown = e.code; }
    const A = await import('./src/pwrotate/ad.js'); let adErr = '';
    try { const x = await A.saveLink('c1', { url: 'ldaps://dc.example.local', bindDn: 'cn=r,dc=e', password: 'Bind-Pass-1!', baseDn: 'dc=e' }); adErr = x && x.ok === false ? 'refused' : 'saved'; } catch (e) { adErr = e.code || 'threw'; }
    const pol = S.loadSecretsPolicy();
    let other = '';
    try { other = S.sealSecret('x-plain'); } catch (e) { other = 'THREW:' + e.code; }
    console.log(JSON.stringify({ k, thrown, adErr, mode: pol.mode, locked: !!pol.locked, other }));
  `);
  assert.equal(r.k.ok, false); assert.equal(r.k.code, 'passwords-need-encryption');
  assert.equal(r.thrown, 'PW_NEED_ENCRYPTION', '봉인 함수도 스스로 거절한다(라우트 게이트에만 기대지 않는다)');
  assert.notEqual(r.adErr, 'saved', 'AD 연결 비밀번호도 저장하지 않는다');
  assert.equal(r.mode, 'plain'); assert.equal(r.locked, false, '정책이 잠기지 않았다');
  assert.equal(r.other, 'x-plain', '다른 기능의 평문 정책 저장은 그대로 된다');
  const left = fs.readdirSync(dir).filter((f) => /key/i.test(f));
  assert.deepEqual(left, [], '키 파일이 생기지 않았다');
});

test('A2 — 원장을 만들 때의 키와 지금 키가 다르면 새 값을 기록하지 않는다(키 확인 값)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrotate-key-'));
  for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
  const body = `
    const L = await import('./src/pwrotate/ledger.js');
    console.log(JSON.stringify(await L.keyCheck({ write: true })));
  `;
  const KA = Buffer.alloc(32, 7).toString('base64'); const KB = Buffer.alloc(32, 9).toString('base64');
  assert.equal(childRun(dir, body, { SECRETS_KEY: KA }).ok, true);
  assert.equal(childRun(dir, body, { SECRETS_KEY: KA }).ok, true, '같은 키면 통과');
  const r = childRun(dir, body, { SECRETS_KEY: KB });
  assert.equal(r.ok, false); assert.equal(r.code, 'key-changed');
  const rt = stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/pwrotate.js'), 'utf8'));
  assert.match(rt, /const k = await vaultState\(true\);\s*if \(!k\.ok\) return res\.status\(k\.code === 'passwords-need-encryption' \? 409 : 503\)/, '회차 만들기는 키 상태를 먼저 본다');
});

test('A6 — 저장 계정 갱신은 그 서버만의 저장 비밀번호일 때만(공통 계정 · 키 · 계층 지정 · 주소만 등록은 건너뛴다)', async () => {
  const { bmSharedReason } = await import('../src/pwrotate/credsync.js');
  const no = () => false; const yes = () => true;
  assert.equal(bmSharedReason({ id: 'a', password: 'enc' }, no), '');
  assert.match(bmSharedReason({ id: 'a', password: 'enc', credRef: 'a_0123456789ab' }, no), /공통 계정/);
  assert.match(bmSharedReason({ id: 'a', keyRef: 'k_0123456789ab' }, no), /SSH 키/);
  assert.match(bmSharedReason({ id: 'a', inherit: { key: 'x' } }, yes), /계층 지정/);
  assert.match(bmSharedReason({ id: 'a', addrOnly: true }, no), /주소만/);
  assert.match(bmSharedReason({ id: 'a' }, no), /저장 비밀번호가 없는/);
  // 실제 등록부: 자기 비밀번호 서버는 갱신되고, 주소만 등록한 서버는 표지가 남는다
  const B = await import('../src/bmstor/registry.js'); const CS = await import('../src/pwrotate/credsync.js');
  const own = B.saveBmServer({ host: '10.9.0.1', username: 'root', password: 'Old-Own-1!', mounts: ['/'] }); assert.equal(own.ok, true);
  const bare = B.saveBmServer({ host: '10.9.0.2', username: 'root', addrOnly: true, mounts: ['/'] }); assert.equal(bare.ok, true);
  const idOf = (h) => B.listBmServersRaw().find((x) => x.host === h).id;
  const r1 = await CS.syncStored({ key: `bm:${idOf('10.9.0.1')}`, host: '10.9.0.1' }, 'root', 'New-Own-22!x');
  assert.deepEqual(r1.updated, ['bmstor']); assert.deepEqual(r1.skipped, []);
  assert.equal(B.listBmServersRaw().find((x) => x.host === '10.9.0.1').password, 'New-Own-22!x');
  const r2 = await CS.syncStored({ key: `bm:${idOf('10.9.0.2')}`, host: '10.9.0.2' }, 'root', 'New-Bare-22!x');
  assert.deepEqual(r2.updated, []); assert.equal(r2.skipped.length, 1);
  const after = B.listBmServersRaw().find((x) => x.host === '10.9.0.2');
  assert.equal(after.addrOnly, true, '주소만 표지를 지우지 않는다'); assert.equal(after.password || '', '', '비밀번호를 심지 않는다');
  const r3 = await CS.syncStored({ key: `bm:${idOf('10.9.0.1')}`, host: '10.9.0.1' }, 'admin', 'Other-Acct-22!x');
  assert.deepEqual(r3.updated, [], '계정 이름이 다르면 건드리지 않는다');
});

test('A7 · A8 — 서버 등록부의 Windows 서버는 물리 Windows 로, 법인은 그 서버의 것으로 · SSH 는 비밀번호를 한 번만 보낸다', () => {
  const tg = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/targets.js'), 'utf8'));
  assert.match(tg, /kind: lc\(b\.os\) === 'windows' \? 'bm-windows' : 'bm-linux', corp: s\(b\.vcenterId, 128\)/);
  const ch = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/chSsh.js'), 'utf8'));
  assert.match(ch, /singlePasswordAttempt: true/, 'ssh2 가 password 거부 뒤 keyboard-interactive 로 같은 값을 한 번 더 보내면 시도 예산 산수가 틀어진다');
  for (const f of ['settings.js', 'targets.js', 'tick.js']) assert.equal(/existsSync/.test(stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', f), 'utf8'))), false, `${f}: 파일 유무는 ENOENT 만 없음으로(134회차)`);
});

test('사본 복원 시험의 큰 본문 — 관리자 · 전체 범위 세션만 큰 파서를 탄다(데모 · 범위 계정 · 운영자는 아님)', async () => {
  const { sessionBigBodyAllowed } = await import('../src/util/bigJsonGate.js');
  const P_ = '/api/admin/pwrotate/ledger/offsite-test';
  assert.equal(sessionBigBodyAllowed({ role: 'admin' }, P_, { scoped: () => false }), true);
  assert.equal(sessionBigBodyAllowed({ role: 'admin' }, P_, { scoped: () => true }), false);
  assert.equal(sessionBigBodyAllowed({ role: 'admin', demoGuest: true }, P_, { scoped: () => false }), false);
  assert.equal(sessionBigBodyAllowed({ role: 'operator' }, P_, { scoped: () => false }), false);
  assert.equal(sessionBigBodyAllowed({ role: 'admin' }, '/api/admin/pwrotate/ledger/offsite', { scoped: () => false }), false, '다른 경로는 열지 않는다');
  assert.match(stripComments(fs.readFileSync(path.join(SRC, 'index.js'), 'utf8')), /app\.use\('\/api\/admin\/pwrotate\/ledger\/offsite-test', BIG_JSON\)/);
});

/* ── 병합 수정분 반증(3회차) ────────────────────────────────────────────── */
test('3회차 ① — 사본 복원 시험의 큰 본문이 실제 express 에서 들어간다(분류 · 끝 "/" · 2MB)', async () => {
  const express = (await import('express')).default;
  const { bigJsonGate, sessionBigBodyAllowed } = await import('../src/util/bigJsonGate.js');
  const users = { tadm: { username: 'admin', role: 'admin' }, top: { username: 'op', role: 'operator' } };
  const app = express();
  const gate = bigJsonGate(express.json({ limit: '16mb' }), {
    session: (req) => users[(req.get('Authorization') || '').replace(/^Bearer\s+/i, '')] || false,
    sessionAllowed: (_req, u, full) => sessionBigBodyAllowed(u, full, { scoped: () => false }),
  });
  app.use('/api/admin/pwrotate/ledger/offsite-test', gate);
  app.use(express.json({ limit: '1mb' }));
  app.post('/api/admin/pwrotate/ledger/offsite-test', (req, res) => res.json({ n: String(req.body?.text || '').length }));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ ok: false }));
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const body = JSON.stringify({ text: 'x'.repeat(2_000_000) });
    const post = (tok) => fetch(`http://127.0.0.1:${srv.address().port}/api/admin/pwrotate/ledger/offsite-test`, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body });
    const a = await post('tadm'); assert.equal(a.status, 200); assert.equal((await a.json()).n, 2_000_000);
    assert.equal((await post('top')).status, 413, '운영자는 큰 파서를 타지 못한다(전역 1MB)');
  } finally { srv.close(); }
});

test('3회차 ② — 도는 중에 저장 방식이 평문으로 바뀌면: 이전 값 봉인 실패가 본 반영을 막지 않고, 새 값 기록 · 단계 시작은 거절한다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrotate-flip-'));
  const pol = (mode) => { for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode, level: 1 })); };
  const KA = Buffer.alloc(32, 5).toString('base64');
  pol('encrypted');
  const r1 = childRun(dir, `
    const L = await import('./src/pwrotate/ledger.js');
    await L.planValues('op-f', '작전', [{ key: 'x:f1', account: 'root', value: 'New-Value-123!x', name: 'f1', ip: '10.0.0.1', corp: 'c', kind: 'bm-linux' }], { by: 'a' });
    await L.markSent('op-f', 'x:f1', 'root');
    console.log(JSON.stringify({ ok: (await L.vaultOk(false)).ok }));
  `, { SECRETS_KEY: KA });
  assert.equal(r1.ok, true);
  pol('plain');
  const r2 = childRun(dir, `
    const L = await import('./src/pwrotate/ledger.js');
    const v = await L.vaultOk(false);
    const c = await L.commitVerified('op-f', '작전', 'x:f1', 'root', { oldValue: 'Old-Value-1!' });
    const row = (await L.listLedger()).rows.find((r) => r.key === 'x:f1');
    let plan = '';
    try { await L.planValues('op-g', '작전', [{ key: 'x:f2', account: 'root', value: 'New-Value-456!x', name: 'f2', ip: '10.0.0.2', corp: 'c', kind: 'bm-linux' }], { by: 'a' }); plan = 'written'; } catch (e) { plan = e.code + ':' + e.status; }
    console.log(JSON.stringify({ v: v.code, c: c.ok, phase: row.phase, hasCurrent: row.hasCurrent, plan }));
  `, { SECRETS_KEY: KA });
  assert.equal(r2.v, 'passwords-need-encryption');
  assert.equal(r2.c, true, '서버는 이미 바뀌었다 — 새 값은 현재 값으로 올라간다(이전 값만 남기지 못한다)');
  assert.equal(r2.phase, 'verified'); assert.equal(r2.hasCurrent, true);
  assert.equal(r2.plan, 'PW_VAULT:409', '새 값은 기록하지 않는다');
  const rn = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/runner.js'), 'utf8'));
  assert.equal((rn.match(/await L\.vaultOk\(true\)/g) || []).length, 2, '새 값 만들기 · 단계 시작');
  assert.match(rn, /if \(mode === 'change'\) \{\s*const vs = await L\.vaultOk\(false\);\s*if \(!vs\.ok\) \{ run\.stop = true;/, '변경 묶음마다');
});
