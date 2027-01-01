// v3.116 — 비밀번호 일괄 변경 점검(라우트 · 화면 축) 확정분의 회귀 시험(그룹 D).
//   D2 목록 칸 형식 · D4 지속 503 코드 · D7 종류 지정 · D8 이력 사건 이름 · D10 · D11 추가 대상 · AD 연결 · D12 설정 형식 · no-store · 화면 사유 표.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt116d-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const WEB = path.join(HERE, '..', '..', 'web', 'src');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const V = await import('../src/pwrotate/views.js');
const A = await import('../src/pwrotate/ad.js');
const D = await import('../src/pwrotate/db.js');
const P503 = await import('../src/util/persistent503.js');
const WEB503 = await import('../../web/src/components/serviceDownText.js');
const RT = await import('../src/routes/admin/pwrotate.js');

const routes = new Map();
{
  const reg = (m) => (p, ...h) => routes.set(`${m} ${p}`, h[h.length - 1]);
  RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') });
}
const mkRes = () => ({ code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } });
async function call(key, { body = {}, params = {}, query = {}, user = 'alice' } = {}) {
  const res = mkRes();
  await routes.get(key)({ body, params, query, user: { username: user }, ip: '127.0.0.1' }, res);
  return res;
}

let opened = 0;
const fakeCh = () => ({ ssh: { kind: 'ssh', async open() { opened += 1; return { login: 'unreachable' }; }, async validate() { return 'unknown'; } } });
const rowsOf = (keys) => keys.map((key, i) => ({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `srv-${i}`, hostName: `srv-${i}`, ip: `10.9.0.${i + 1}`, port: 22, corp: 'vcA', corpName: 'vcA', vcenterId: 'vcA', exec: 'local', ad: 'unknown', adDc: null, laps: null }));
const mkOp = (name, rows) => O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5 }, { by: 'alice', _targets: { rows, vcenters: [{ id: 'vcA', name: 'vcA' }] } });
const resetRun = () => { opened = 0; X._setChannelsForTest(fakeCh); E._resetForTest(); R._resetRunnerForTest(); };
const VCS = [{ id: 'vcA', name: 'vcenter-a' }];

test('D2 keys · corps 가 왔는데 배열이 아니거나 글자가 아닌 것이 섞이면 400 — 전 대상으로 넓어지지 않는다(칸이 없으면 지정 안 함)', async () => {
  resetRun();
  const op = await mkOp('d2 작전', rowsOf(['x:a0', 'x:a1', 'x:a2']));
  for (const keys of [{ a: 1 }, 'x:a0', 7, true, ['x:a0', 1], ['x:a0', null], ['']]) {
    const r = await call('post /pwrotate/ops/:id/precheck', { params: { id: op.id }, body: { keys } });
    assert.equal(r.code, 400, `keys=${JSON.stringify(keys)}`);
    assert.equal(R.isRunning(op.id), false);
  }
  assert.equal(opened, 0, '거절한 요청은 서버에 아무것도 보내지 않는다');
  for (const [route, body] of [['post /pwrotate/ops/:id/verify', { keys: 'x' }], ['post /pwrotate/ops/:id/retry', { keys: {} }], ['post /pwrotate/ops/:id/wave', { keys: { a: 1 } }], ['post /pwrotate/ops/:id/wave', { corps: 'vcA' }]]) {
    const r = await call(route, { params: { id: op.id }, body });
    assert.equal(r.code, 400, `${route} ${JSON.stringify(body)}`);
    assert.match(r.body.reason, /목록\(배열\)/);
  }
  // 순수 — 칸 없음은 null(지정 안 함), 올바른 배열은 그대로
  assert.equal(RT.strs(undefined), null); assert.equal(RT.strs(null), null);
  assert.deepEqual(RT.strs(['a', 'b']), ['a', 'b']);
  assert.throws(() => RT.strs(['a', 'b', 'c'], 2), /너무 깁니다/);
  // 고른 서버만 · 칸 없이 — 둘 다 예전대로 돈다
  let r = await call('post /pwrotate/ops/:id/precheck', { params: { id: op.id }, body: { keys: ['x:a1'] } });
  assert.equal(r.code, 200); assert.equal(r.body.started, 1);
  for (let i = 0; i < 200 && R.isRunning(op.id); i++) await new Promise((res) => setTimeout(res, 10));
  r = await call('post /pwrotate/ops/:id/precheck', { params: { id: op.id }, body: {} });
  assert.equal(r.code, 200); assert.ok(r.body.started >= 2, '칸이 없으면 남은 서버 전부');
  for (let i = 0; i < 200 && R.isRunning(op.id); i++) await new Promise((res) => setTimeout(res, 10));
});

test('D4 저장소를 못 여는 503 · 키 문제 503 의 응답 code 는 지속 503 규칙에 맞는다(서버 · 웹 두 판정 모두) — 일시 장애로 읽히지 않는다', () => {
  const cases = [
    [new D.PwDbUnavailable('파일 권한'), RT.DB_503],
    [Object.assign(new Error('키를 쓸 수 없습니다'), { code: 'PW_VAULT', status: 503, vaultCode: 'key-missing' }), RT.VAULT_503],
    [Object.assign(new Error('저장된 후보 값을 열지 못했습니다'), { status: 503, expose: true, code: 'PW_VAULT' }), RT.VAULT_503],
    [Object.assign(new Error('x'), { name: 'VaultError' }), RT.VAULT_503],
  ];
  for (const [err, code] of cases) {
    const res = mkRes(); RT.fail(res, err);
    assert.equal(res.code, 503); assert.equal(res.body.code, code);
    assert.equal(P503.persistent503Body(res.body), true, `서버 판정 ${code}`);
    assert.equal(WEB503.persistent503Body(res.body), true, `웹 판정 ${code}`);
    assert.ok(res.body.reason && !/-unreadable$/.test(res.body.reason), '사유는 사람이 읽는 문구');
  }
  // 암호화 정책이 아닌 설치는 409 그대로(지속 503 이 아니다) · 그 밖의 내부 오류는 원문을 싣지 않는다
  let res = mkRes(); RT.fail(res, Object.assign(new Error('암호화를 켜세요'), { code: 'PW_VAULT', status: 409, vaultCode: 'passwords-need-encryption' }));
  assert.equal(res.code, 409); assert.equal(res.body.code, 'passwords-need-encryption');
  res = mkRes(); RT.fail(res, new Error('secret detail /etc/x'));
  assert.equal(res.code, 500); assert.equal(/secret detail/.test(JSON.stringify(res.body)), false);
  // 예전 코드는 규칙 밖이었다(이 시험이 지키는 뜻)
  assert.equal(P503.persistent503Body({ code: 'PWROTATE_DB_UNAVAILABLE' }), false); assert.equal(P503.persistent503Body({ code: 'vault' }), false);
});

test('목록 응답에도 no-store — 대상 · 계정 이름 · AD 계정이 실리는 조회', async () => {
  for (const [key, opt] of [['get /pwrotate/extra-targets', {}], ['get /pwrotate/ledger/history', { query: { key: 'x:1', account: 'root' } }], ['get /pwrotate/survey', {}], ['get /pwrotate/ad', {}], ['get /pwrotate/ad/:id/computers', { params: { id: 'vcA' } }], ['get /pwrotate/targets', { query: { kind: 'os' } }]]) {
    const r = await call(key, opt);
    assert.equal(r.headers['Cache-Control'], 'no-store', key);
  }
  resetRun();
  const op = await mkOp('nostore 작전', rowsOf(['x:n0']));
  assert.equal((await call('get /pwrotate/ops/:id/targets', { params: { id: op.id } })).headers['Cache-Control'], 'no-store');
  // 오류 응답도
  assert.equal((await call('get /pwrotate/ops/:id/targets', { params: { id: 'nope' } })).headers['Cache-Control'], 'no-store');
});

test('D7 종류 지정 — 대상 목록에 없는 서버는 404 · 지우기는 목록에 없어도 받는다 · 형식이 다른 키는 400', async () => {
  const rows = rowsOf(['x:m0']);
  await assert.rejects(() => V.setMark('vm:does-not-exist', { kind: 'linux', _targets: rows }), (e) => e.status === 404 && e.expose === true);
  await assert.rejects(() => V.setMark({ a: 1 }, { kind: 'linux', _targets: rows }), (e) => e.status === 400);
  assert.deepEqual(await V.setMark('x:m0', { kind: 'linux', by: 'alice', _targets: rows }), { ok: true });
  const db = await D.pwDb();
  assert.equal(db.get('SELECT kind FROM marks WHERE key = ?', 'x:m0').kind, 'linux');
  assert.deepEqual(await V.setMark('x:m0', { kind: '' }), { ok: true, cleared: true });
  assert.deepEqual(await V.setMark('x:m0', { kind: '' }), { ok: true, cleared: false }, '지운 것이 없으면 그렇게 답한다');
  // 라우트(빈 등록부) — 없는 키는 404
  const r = await call('post /pwrotate/marks', { body: { key: 'vm:does-not-exist', kind: 'linux' } });
  assert.equal(r.code, 404);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM marks').n, 0);
  // 화면이 '사람 지정' 을 알 수 있게 대상 행에 싣는다
  assert.match(stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', 'views.js'), 'utf8')), /marked: marked\.get\(r\.reg \?\? r\.key\) \|\| null/);
});

test('D10 · D11 추가 대상 — Windows 는 포트를 적지 않는다 · 요청 안 같은 주소 400 · 등록부에 없는 법인 400 · 없는 id 삭제 404', async () => {
  await assert.rejects(() => V.addExtra([{ host: '10.9.9.9', kind: 'bm-linux' }, { host: '10.9.9.9', kind: 'bm-linux' }], { _vcenters: VCS }), (e) => e.status === 400 && /같은 주소/.test(e.message));
  await assert.rejects(() => V.addExtra([{ host: '10.9.9.8', kind: 'bm-linux', corp: 'no-such-corp' }], { _vcenters: VCS }), (e) => e.status === 400 && /등록부에 없는 법인/.test(e.message));
  const db = await D.pwDb();
  assert.equal(db.get('SELECT COUNT(*) AS n FROM extra_targets').n, 0, '거절한 요청은 아무것도 넣지 않는다');
  // 포트가 다르면 다른 대상 · 법인 미지정(빈 값)과 등록부에 있는 법인은 받는다
  assert.equal((await V.addExtra([{ host: '10.9.9.9', kind: 'bm-linux' }, { host: '10.9.9.9', kind: 'bm-linux', port: 2222, corp: 'vcA' }, { host: '10.9.9.7', kind: 'bm-windows', port: '' }, { host: '10.9.9.6', kind: 'bm-windows', port: 22 }], { _vcenters: VCS })).added, 4);
  const got = await V.listExtra();
  assert.deepEqual(got.filter((x) => x.kind === 'bm-windows').map((x) => x.port), [0, 0], '물리 Windows 는 포트 없음(통로는 설정의 WinRM 포트)');
  assert.deepEqual(got.filter((x) => x.kind === 'bm-linux').map((x) => x.port).sort(), [22, 2222]);
  // 주소 오류는 예전대로 줄 번호와 함께(법인 확인보다 먼저)
  await assert.rejects(() => V.addExtra([{ host: '127.0.0.1', kind: 'bm-linux', corp: 'no-such-corp' }], { _vcenters: VCS }), /쓸 수 없는 주소/);
  let r = await call('delete /pwrotate/extra-targets/:id', { params: { id: 'zzz' } });
  assert.equal(r.code, 404); assert.equal(r.body.ok, false);
  r = await call('delete /pwrotate/extra-targets/:id', { params: { id: got[0].id } });
  assert.equal(r.code, 200); assert.equal(r.body.removed, 1);
});

test('D11 AD 연결 — 등록부에 없는 법인은 400(저장하지 않는다) · 이미 있는 연결은 고칠 수 있다 · 없는 연결 삭제는 404', async () => {
  const LINK = { url: 'ldaps://dc1.corp.example', baseDn: 'DC=corp,DC=example', bindDn: 'CN=reader,DC=corp,DC=example' };
  let r = await call('put /pwrotate/ad/:id', { params: { id: 'no-such-corp' }, body: { ...LINK, password: 'Reader#Pw1' } });
  assert.equal(r.code, 400); assert.match(r.body.reason, /등록부에 없는 법인/);
  assert.equal((await A.listLinks()).length, 0);
  await assert.rejects(() => V.assertCorp('', { _vcenters: VCS }), (e) => e.status === 400);
  assert.equal(await V.assertCorp('vcA', { _vcenters: VCS }), 'vcA');
  await A.saveLink('legacy-corp', { ...LINK, password: 'Reader#Pw1' });   // 등록부에서 빠진 법인의 옛 연결
  r = await call('put /pwrotate/ad/:id', { params: { id: 'legacy-corp' }, body: { ...LINK, domain: 'corp.example' } });
  assert.equal(r.code, 200);
  r = await call('delete /pwrotate/ad/:id', { params: { id: 'zzz' } });
  assert.equal(r.code, 404);
  r = await call('delete /pwrotate/ad/:id', { params: { id: 'legacy-corp' } });
  assert.equal(r.code, 200); assert.equal((await A.listLinks()).length, 0);
});

test('D12 설정 저장 — settings 가 객체가 아니면 400(저장 · 감사 없음)', async () => {
  for (const settings of [undefined, null, 'x', [1, 2], 7, true]) {
    const r = await call('put /pwrotate/settings', { body: { settings } });
    assert.equal(r.code, 400, JSON.stringify(settings)); assert.equal(r.body.applied, undefined);
  }
  const r = await call('put /pwrotate/settings', { body: { settings: { batchSize: 5 } } });
  assert.equal(r.code, 200); assert.equal(r.body.settings.batchSize, 5);
});

test('D8 원장 이력 사건 — 서버가 쓰는 사건 이름은 전부 화면 표에 있다(모르는 사건은 영문 코드 대신 기타 기록)', async () => {
  const T = await import('../../web/src/views/tools/pwrotate/pwText.js');
  const Lg = await import('../src/pwrotate/ledger.js');
  const want = new Set([...Lg.DROPPED_EVENTS]);
  for (const f of ['ledger.js', 'offsite.js', 'runner.js', 'engine.js', 'stale.js', 'oldRecs.js']) {
    const src = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', f), 'utf8'));
    for (const line of src.split('\n')) {
      if (/INSERT INTO ledger_hist/.test(line)) for (const m of line.matchAll(/, '([a-z][a-z-]{2,23})', (?:null|row\.plan|row\.cur|cur\.plan|curSealed|sealedOld|next|''|t\(by|String\(by)/g)) want.add(m[1]);
      for (const m of line.matchAll(/\bevent(?: =|:) '([a-z][a-z-]{2,23})'/g)) if (/markCheck|dropPlan|event = '[a-z-]+'\) \{|function/.test(line)) want.add(m[1]);
      for (const m of line.matchAll(/dropPlan\([^)]*, '([a-z-]+)'\)/g)) want.add(m[1]);
      for (const m of line.matchAll(/\btell\('([a-z-]+)'\)/g)) want.add(m[1]);
    }
    for (const m of src.matchAll(/OLD_ISSUE_EVENT = Object\.freeze\(\{([^}]*)\}/g)) for (const v of m[1].matchAll(/: '([a-z-]+)'/g)) want.add(v[1]);
  }
  for (const w of ['cur', 'prev', 'plan', 'dropped']) { want.add(`viewed-${w}`); want.add(`viewed-${w}-failed`); }
  for (const must of ['planned', 'sent', 'not-sent', 'verified', 'reverify-reject', 'offsite-export', 'reverted', 'closed', 'manual-unchanged', 'unchanged', 'verify-pending', 'check', 'prev-seal-failed', 'known', 'cur-replaced', 'not-changed', 'cur-elsewhere', 'cur-doubt', 'cur-other-server']) assert.ok(want.has(must), `스윕이 ${must} 를 찾아야 한다(스윕이 헛돌지 않는다)`);
  const missing = [...want].filter((e) => !Object.prototype.hasOwnProperty.call(T.HIST_EVENT, e));
  assert.deepEqual(missing, [], '화면 표에 없는 사건');
  assert.equal(T.histLabel('some-new-event'), '기타 기록');
  assert.equal(/[A-Za-z]{4,}/.test(Object.values(T.HIST_EVENT).join('')), false, '표의 글은 한글');
});

test('화면 사유 표 — 서버 VIEW_REASONS 와 웹 REASON_EXTRA 는 같은 표 · 사유 표에 없는 통로 없음 사유도 글로 보인다 · 조사 결과의 도메인 가입(예/아니오)을 버리지 않는다', async () => {
  const T = await import('../../web/src/views/tools/pwrotate/pwText.js');
  assert.deepEqual({ ...V.VIEW_REASONS }, { ...T.REASON_EXTRA });
  assert.ok(V.VIEW_REASONS['idrac-plain-http']);
  assert.equal(T.reasonLabel({ template: '템플릿' }, 'template'), '템플릿');
  assert.equal(T.reasonLabel({}, 'idrac-plain-http'), T.REASON_EXTRA['idrac-plain-http']);
  assert.equal(T.reasonLabel({}, ''), '');
  assert.match(stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', 'views.js'), 'utf8')), /noChannelText: noChannelTextOf\(r\.noChannel\)/);
  const db = await D.pwDb();
  const at = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 17 * 60_000;
  const ins = (key, accounts) => db.run('INSERT INTO survey (key, ts, corp, kind, name, family, login, account, cls, accounts) VALUES (?,?,?,?,?,?,?,?,?,?)', key, at, 'vcA', 'vm-windows', key, 'windows', 'ok', 'Administrator', 'win-admin', JSON.stringify(accounts));
  ins('vm:s0', { domain: false }); ins('vm:s1', { domain: true }); ins('vm:s2', {}); ins('vm:s3', { domain: 'CORP' });
  const by = new Map((await V.surveyRows()).map((r) => [r.key, r.domain]));
  assert.equal(by.get('vm:s0'), false); assert.equal(by.get('vm:s1'), true); assert.equal(by.get('vm:s2'), null); assert.equal(by.get('vm:s3'), 'CORP');
  const web = fs.readFileSync(path.join(WEB, 'views', 'tools', 'pwrotate', 'PwSurvey.jsx'), 'utf8');
  assert.match(web, /d === false \? ' · 도메인 가입: 아니오'/);
});

test('화면 — 갱신 실패 줄을 여섯 화면이 쓴다 · 제외 서버에는 선택 칸이 없다', () => {
  const dir = path.join(WEB, 'views', 'tools', 'pwrotate');
  for (const f of ['PwLedger.jsx', 'PwTargets.jsx', 'PwFolder.jsx', 'PwSurvey.jsx', 'PwAd.jsx', 'PwRun.jsx']) assert.match(fs.readFileSync(path.join(dir, f), 'utf8'), /<StaleNote error=\{(?:err|error|rowsErr)\} \/>/, f);
  const run = fs.readFileSync(path.join(dir, 'PwRun.jsx'), 'utf8');
  assert.match(run, /pickable\(r\) \|\| \(r\.rawState === 'pending' && !r\.prechecked\)/);
  assert.equal(/pickable\(r\) \|\| !r\.prechecked/.test(run), false);
});
