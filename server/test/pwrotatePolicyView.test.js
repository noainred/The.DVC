// 정책 준수 현황(pwrotate/policyView.js) — ‘난수 적용됨’ 은 이 포탈이 무작위로 바꾸고 확인한 서버만 · 모르는 것 · 거부된 것 · 오래된 것은 따로 센다 · 새로 보인 서버 · 업그레이드 전 줄의 방식 찾기.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwpol-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const P = await import('../src/pwrotate/policyView.js'); const L = await import('../src/pwrotate/ledger.js'); const St = await import('../src/pwrotate/settings.js'); const { pwDb, pwDbFile } = await import('../src/pwrotate/db.js'); const T = await import('../src/pwrotate/tick.js');
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const db = await pwDb(); const DAY = 86_400_000; const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000; const vcenters = [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }];
const row = (n, over = {}) => ({ key: `vm:${n}`, kind: 'vm-linux', family: 'linux', channel: 'guest', noChannel: '', name: `s-${n}`, ip: '10.0.0.1', corp: 'vcA', corpName: 'KR-SEL', exec: 'local', ad: 'unknown', laps: false, vmFolder: '', twin: null, ...over });
const op = (id, method) => db.run("INSERT INTO ops (id, campaign, kind, scope, title, status, phase, cfg, created_at, updated_at) VALUES (?,?,'os','{}','','done','wave',?,?,?)", id, id, JSON.stringify({ method, settings: {} }), NOW, NOW);
/** 원장에 바꾼 기록 하나 — 실제 길(예정 → 보냄 → 확정)로 적는다. */
async function change(opId, method, key, account, daysAgo, { mark = true } = {}) {
  const at = NOW - daysAgo * DAY; await L.planValues(opId, 'c', [{ key, account, value: `V#${key}${account}` }]); await L.markSent(opId, key, account);
  const r = await L.commitVerified(opId, 'c', key, account, { oldValue: 'Old#1', at, ...(mark ? { method } : {}) }); assert.equal(r.ok, true); return at;
}
const view = (rows, o = {}) => P.policyRows('os', { at: NOW, _loaded: { rows, vcenters }, ...o }); const of = (v, n) => v.rows.find((r) => r.key === `vm:${n}`); const n = (v) => Object.fromEntries(Object.entries(v.total).filter(([, x]) => x));
op('r1', 'random'); op('c1', 'compose'); op('d1', 'derive');

test('서버의 상태 — 무작위로 바꾸고 확인한 서버만 ‘적용됨’ · 오래됨 · 다른 방식 · 기록 없음 · 보냄/확인 필요 · 거부됨 · 통로 없음을 섞지 않는다(가장 나쁜 계정이 그 서버의 상태) · 값이 실리지 않는다', async () => {
  await change('r1', 'random', 'vm:ok', 'root', 10); await change('r1', 'random', 'vm:edge90', 'root', 90); await change('r1', 'random', 'vm:old', 'root', 91);
  await change('c1', 'compose', 'vm:rule', 'root', 1); await change('d1', 'derive', 'vm:seed', 'root', 1);
  await change('r1', 'random', 'vm:two', 'root', 1); await change('c1', 'compose', 'vm:two', 'admin', 1);
  await change('r1', 'random', 'vm:mix', 'root', 3); await change('r1', 'random', 'vm:mix', 'admin', 60);
  await change('r1', 'random', 'vm:sent', 'root', 1); await L.planValues('r1', 'c', [{ key: 'vm:sent', account: 'root', value: 'Next#1' }]); await L.markSent('r1', 'vm:sent', 'root');
  await change('r1', 'random', 'vm:rej', 'root', 1); await L.markStale('r1', 'vm:rej', 'root');
  await L.planValues('r1', 'c', [{ key: 'vm:plan', account: 'root', value: 'Plan#1' }]);
  await change('r1', 'random', 'vm:off', 'root', 1);
  const names = ['ok', 'edge90', 'old', 'rule', 'seed', 'two', 'sent', 'rej', 'plan', 'fresh']; const rows = [...names.map((x) => row(x)), row('off', { channel: 'none', noChannel: 'powered-off' }), row('dead', { channel: 'none', noChannel: 'powered-off' })];
  const v = await view(rows); const st = Object.fromEntries(v.rows.map((r) => [r.key.slice(3), r.status]));
  assert.deepEqual(st, { ok: 'ok', edge90: 'ok', old: 'old', rule: 'other', seed: 'other', two: 'other', sent: 'unknown', rej: 'rejected', plan: 'none', fresh: 'none', off: 'ok', dead: 'blocked' });
  assert.deepEqual(n(v), { total: 12, ok: 3, old: 1, other: 3, none: 2, unknown: 1, rejected: 1, blocked: 1 });
  assert.deepEqual(of(v, 'two').accounts.map((a) => [a.account, a.status, a.method]).sort(), [['admin', 'other', 'compose'], ['root', 'ok', 'random']]);
  assert.equal(of(v, 'old').changedAt, NOW - 91 * DAY); assert.equal(of(await view([row('mix')]), 'mix').changedAt, NOW - 60 * DAY, '계정이 여럿이면 가장 오래된 변경 — 화면의 나이가 실제보다 젊어 보이지 않게'); assert.equal(of(v, 'plan').changedAt, null); assert.ok(of(v, 'dead').noChannelText, '통로가 없는 까닭'); assert.equal(v.maxAgeDays, 90);
  assert.deepEqual(v.corps.map((c) => [c.corp, c.total, c.ok]), [['vcA', 12, 3]]); assert.deepEqual(v.empty, ['PL-WAW'], '대상이 하나도 없는 법인을 말한다');
  const all = JSON.stringify(v) + await P.policyCsv(v); for (const bad of ['V#', 'Old#1', 'Plan#1', 'Next#1', 'enc$', '"cur"', '"how"']) assert.equal(all.includes(bad), false, bad);
});

test('기준 날수 — 0 이면 나이를 보지 않는다 · 설정값은 범위 안으로 · 옛 설정 파일(칸 없음)은 기본값', async () => {
  St.saveSettings({ policyMaxAgeDays: 0 }); let v = await view([row('old')]); assert.deepEqual([v.maxAgeDays, of(v, 'old').status], [0, 'ok']);
  St.saveSettings({ policyMaxAgeDays: 5 }); v = await view([row('ok'), row('old')]); assert.deepEqual([of(v, 'ok').status, of(v, 'old').status], ['old', 'old']);
  assert.equal(St.normalizeSettings({ policyMaxAgeDays: 99_999 }).policyMaxAgeDays, 3650); assert.equal(St.normalizeSettings({}, { ...St.DEFAULTS, policyMaxAgeDays: undefined }).policyMaxAgeDays, 90); assert.equal(St.normalizeSettings({ twoPerson: true }, { ...St.DEFAULTS, policyMaxAgeDays: 30 }).policyMaxAgeDays, 30, '안 준 칸은 지금 값');
  St.saveSettings({ policyMaxAgeDays: 90 });
});

test('방식을 모르는 줄(업그레이드 전 · 이 칸을 모르는 판이 바꾼 것) — 이력의 회차에서 찾고 적어 둔다 · 옛 표지를 새 값의 방식으로 읽지 않는다 · 회차가 없으면 ‘다른 방식(모름)’', async () => {
  const how = (k) => db.get('SELECT how FROM ledger WHERE key = ?', k).how;
  const at = await change('r1', '', 'vm:pre', 'root', 3, { mark: false }); assert.equal(how('vm:pre'), null); let v = await view([row('pre')]); assert.equal(of(v, 'pre').status, 'ok'); assert.equal(how('vm:pre'), `${at}|random`, '다음 조회는 찾지 않는다');
  // 되돌아간 옛 판이 규칙 조합으로 다시 바꿈 — how 칸은 그대로 두고 changed_at 만 바뀐다
  await change('c1', 'compose', 'vm:pre', 'root', 2, { mark: false }); db.run('UPDATE ledger SET how = ? WHERE key = ?', `${at}|random`, 'vm:pre'); v = await view([row('pre')]); assert.deepEqual([of(v, 'pre').status, of(v, 'pre').accounts[0].method], ['other', 'compose']);
  await change('gone', '', 'vm:lost', 'root', 1, { mark: false }); v = await view([row('lost')]); assert.deepEqual([of(v, 'lost').status, of(v, 'lost').accounts[0].method], ['other', '']); assert.match(how('vm:lost'), /\|$/, '못 찾은 것도 적어 되풀이해 찾지 않는다');
  assert.equal(L.howOf('5|random', 6), null); assert.equal(L.howOf('5|bogus', 5), null); assert.equal(L.howOf(null, 5), null); assert.equal(L.howOf('5|random', null), null); assert.equal(L.howMark(5, 'x'), '5|');
});

test('사람이 넣은 후보로 현재 값이 바뀐 계정(cur-replaced)은 ‘난수 적용됨’ 이 아니다 — 확인 필요로, 정리하면 기록 없음으로', async () => {
  await change('r1', 'random', 'vm:rep', 'root', 1); await L.planValues('r2', 'c', [{ key: 'vm:rep', account: 'root', value: 'N#2' }]); await L.markSent('r2', 'vm:rep', 'root'); await L.markCheck('r2', 'vm:rep', 'root', { oldValue: 'Human#1' });
  assert.equal(of(await view([row('rep')]), 'rep').status, 'unknown'); await L.dropPlan('r2', 'vm:rep', 'root', 'manual-unchanged'); assert.equal(of(await view([row('rep')]), 'rep').status, 'none');
});

test('같은 서버의 다른 줄(VM · 등록된 물리 서버)에서 바꿨으면 그 결과를 따르고 어느 줄인지 말한다 — 같은 때에 바꾼 기록이 있으면 자기 것', async () => {
  await change('r1', 'random', 'bm:tw', 'root', 1); await change('c1', 'compose', 'vm:mine', 'root', 1);
  const v = await view([row('tw', { twin: { key: 'bm:tw', name: 'phys-1' } }), row('x', { key: 'bm:tw' }), row('mine', { twin: { key: 'bm:tw', name: 'phys-1' } }), row('alone', { twin: { key: 'bm:none', name: 'q' } })]);
  assert.deepEqual([of(v, 'tw').status, of(v, 'tw').twin], ['ok', { key: 'bm:tw', name: 'phys-1' }]); assert.deepEqual([of(v, 'mine').status, of(v, 'mine').twin], ['other', null]); assert.deepEqual([of(v, 'alone').status, of(v, 'alone').twin], ['none', null]);
});

test('새로 보인 서버 — 처음 적은 날의 서버와 늦게 붙은 법인의 첫 서버들은 새 서버가 아니다 · 그 뒤에 나타난 것만 · 적용되면 셈에서 빠진다 · 오래 안 보인 줄은 지운다', async () => {
  db.run('DELETE FROM seen_targets'); db.run('DELETE FROM seen_base'); db.run("DELETE FROM meta WHERE k LIKE 'seen%'");
  const a = row('na'); const b = row('nb'); const c = row('nc', { corp: 'vcB', corpName: 'PL-WAW' }); const d = row('nd', { corp: 'vcB', corpName: 'PL-WAW' });
  let v = await view([a]); assert.equal(v.total.fresh, 0); v = await view([a, b, c], { at: NOW + DAY }); assert.deepEqual([v.total.fresh, of(v, 'nb').firstSeen, of(v, 'nc').firstSeen, of(v, 'na').firstSeen], [1, NOW + DAY, null, null]);
  v = await view([a, b, c, d], { at: NOW + 2 * DAY }); assert.deepEqual([v.total.fresh, of(v, 'nd').firstSeen, of(v, 'nb').firstSeen], [2, NOW + 2 * DAY, NOW + DAY], '처음 본 때는 바뀌지 않는다'); assert.deepEqual(v.corps.map((x) => x.fresh), [1, 1]);
  await change('r1', 'random', 'vm:nb', 'root', 0); assert.equal((await view([a, b, c, d], { at: NOW + 2 * DAY })).total.fresh, 1);
  await P.noteTargets('os', [a, b], { at: NOW + 200 * DAY, touch: true }); assert.deepEqual(db.all('SELECT key FROM seen_targets ORDER BY key').map((r) => r.key), ['vm:na', 'vm:nb'], '180일 넘게 안 보인 줄');
});

test('하루 한 번 적기 — 저장소가 없는 포탈(쓴 적 없음)은 만들지 않는다 · 하루가 지나야 다시 · 시계가 뒤로 가도 멈추지 않는다', async () => {
  assert.equal(await P.noteTargetsDaily({ at: NOW }), true); assert.equal(await P.noteTargetsDaily({ at: NOW + DAY - 1 }), false); assert.equal(await P.noteTargetsDaily({ at: NOW + DAY }), true); assert.equal(await P.noteTargetsDaily({ at: NOW - DAY }), true);
  const src = fs.readFileSync(new URL('../src/pwrotate/tick.js', import.meta.url), 'utf8'); assert.ok(src.indexOf('fileMissing(pwDbFile())') < src.indexOf('noteTargetsDaily()'), 'DB 가 없으면 그 앞에서 돌아간다'); assert.ok(fs.existsSync(pwDbFile())); assert.equal(typeof T.pwRotateTickOnce, 'function');
});

test('CSV — 수식으로 읽히는 서버 이름을 막고, 시각이 UTC 임을 적고, 없는 값은 빈칸', async () => {
  await change('r1', 'random', 'vm:csv', 'root', 2); const csv = await P.policyCsv(await view([row('csv', { name: '=HYPERLINK("x")' }), row('fresh')])); const [head, one, two] = csv.replace('\uFEFF', '').split('\r\n');
  assert.ok(csv.startsWith('\uFEFF')); assert.match(head, /가장 오래된 변경\(UTC\)/); assert.match(one, /"'=HYPERLINK\(""x""\)"/); assert.match(one, /난수 적용됨,root: 난수 적용됨\(무작위 · /); assert.match(one, /,2,/); assert.match(two, /변경 기록 없음,,,,/);
});

test('화면의 상태 이름 · 방식 이름은 서버와 같다(두 벌) · 탭이 있다', async () => {
  const X = await import('../../web/src/views/tools/pwrotate/pwText.js'); const { METHODS } = await import('../src/pwrotate/policy.js');
  assert.deepEqual(Object.fromEntries(Object.entries(X.POLICY_STATUS).map(([k, v]) => [k, v.label])), { ...P.POLICY_LABEL }); assert.deepEqual([...X.POLICY_KPI].sort(), Object.keys(P.POLICY_LABEL).sort(), '빠진 상태가 없다 — 합이 전체와 맞는다');
  assert.deepEqual(Object.keys(X.POLICY_METHOD).sort(), [...METHODS].sort()); for (const m of METHODS) assert.equal(X.POLICY_METHOD[m], P.methodText(m)); assert.ok(X.PW_TABS.some(([k]) => k === 'policy'));
  assert.equal(X.policyPct(9999, 10000), '99.9%', '한 대라도 남으면 100% 가 아니다'); assert.equal(X.policyPct(0, 0), '—'); assert.equal(X.policyPct(3, 3), '100.0%');
});
