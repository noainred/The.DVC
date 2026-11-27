/**
 * test/focusMonGroupAcl3590.test.js — 서버 집중 모니터링 **그룹별 쓰기 권한**(사용자 "모두 넣어서 구현해줘" — 11-20 남은 일 ⑨ '그룹별 권한' · 묶음 C ·
 *   고른 것 '기존 화면 틀로 바로 구현'). 판정 코어 `focusmon/groupAcl.js` 하나.
 *  ① 순수: 저장 목록 정리 · 막는 판정(소유자 등급 통과 · 제한 없음 · 쓰는 계정 · 밖으로 옮기기는 소유자만 · 안으로는 쓰는 계정만 · 제한 그룹 지우기는 소유자만) · 화면 보기
 *  ② 등록부: 권한 저장 · 이름 바꾸기를 따라감 · 지우면 사라짐(같은 이름 새 그룹이 물려받지 않음) · 쓰기 함수는 **실제로 바뀌는 대상**에 묻고 막히면 아무것도 쓰지 않음
 *  ③ 실제 라우터: 권한 바꾸기는 설정 소유자만 · 없는 · 관리자 아닌 계정 400 · 목록 밖 계정의 서버 조작 403(대상 · 그룹 · 수집 · 시험 · 사건 · CSV · 노드 옮기기 · 점검 실행) ·
 *     쓰는 계정은 되고 · 제한을 푸는 쓰기(밖으로 옮기기 · 그룹 지우기)는 소유자만 · 응답 groupAcl · 감사
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* exit 에서 한 번 더 */ } } };
after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

const DIR = tmpDir('focusmonacl3590-');
process.env.CONFIG_DIR = DIR;
process.env.DATA_SOURCE = 'mock';
process.env.FOCUSMON_SSH_KEY = '';
process.env.AUTH_SECRET = 'test-secret-acl-3590-xxxxxxxxxxxxxxxxxxxxxxxxxxxx';
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [
  { username: 'a', role: 'admin' }, { username: 'b', role: 'admin' }, { username: 'c', role: 'super_admin' },
  { username: 'o', role: 'operator' }, { username: 'v', role: 'viewer' },
] }));

const GA = await import('../src/focusmon/groupAcl.js');
const express = (await import('express')).default;
const { api } = await import('../src/routes/api.js');
const svc = await import('../src/focusmon/service.js');
const registry = await import('../src/focusmon/registry.js');
const store = await import('../src/focusmon/store.js');
const { auditEntriesWithAction } = await import('../src/audit.js');

const users = {
  a: { username: 'a', role: 'admin', scope: null },
  b: { username: 'b', role: 'admin', scope: null },
  owner: { username: 'noainred', role: 'admin', scope: null },   // 설정 소유자(늘 포함 — securitySettings)
  demo: { username: 'thedvcdemp', role: 'admin', scope: null, demoGuest: true },
};
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = users[req.headers['x-test-user'] || 'a']; next(); });
app.use('/api', api);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}`;
after(() => { svc.stopFocusMon(); srv.close(); });
async function call(method, p, { who = 'a', body } = {}) {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': who }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { json = null; }
  return { status: r.status, body: json, text };
}
const FILE = path.join(DIR, 'focusmon-targets.json');
const reset = () => { fs.rmSync(FILE, { force: true }); registry._resetForTest(); };
const add = (name, host, group = '', agent = '') => registry.addTarget({ name, host, port: 22, username: 'dvcmon', agent, group }, { agents: agent ? [agent] : [] }).target;

test('① 순수 — 저장 목록 정리 · 막는 판정 · 화면 보기', () => {
  const acl = GA.normAcl({ DB: ['b', 'b', 'bad name', 'c'], Gone: ['b'], WAS: [], X: 'b', __proto__: ['b'] }, ['DB', 'WAS', 'X']);
  assert.deepEqual({ ...acl }, { DB: ['b', 'c'] }, '없는 그룹 · 빈 목록 · 배열 아닌 값 · 이름 규칙 밖은 버린다');
  assert.equal(GA.normAcl({ DB: Array.from({ length: 80 }, (_, i) => `u${i}`) }, ['DB']).DB.length, GA.WRITERS_MAX);
  const q = (o) => GA.groupWriteIssue({ acl, username: 'a', ...o });
  assert.equal(q({ targets: [{ group: 'WAS' }, { group: '' }] }), null, '제한 없는 그룹 · 그룹 없음은 예전 그대로');
  assert.equal(q({ targets: [{ group: 'DB' }] }).code, 'group-acl');
  assert.equal(q({ targets: [{ group: 'DB' }], ownerTier: true }), null, '설정 소유자 등급은 통과');
  assert.equal(q({ targets: [{ group: 'DB' }], username: 'b' }), null, '쓰는 계정');
  assert.equal(q({ targets: [{ group: 'DB' }], username: 'b', moveTo: '' }).code, 'group-acl-owner', '제한 그룹 밖으로 옮기기는 쓰는 계정도 못 한다');
  assert.equal(q({ targets: [{ group: 'DB' }], username: 'b', moveTo: 'DB' }), null, '같은 그룹이면 옮김 아님');
  assert.equal(q({ targets: [{ group: 'WAS' }], moveTo: 'DB' }).code, 'group-acl', '목록 밖 계정은 제한 그룹 안으로도 못 넣는다');
  assert.equal(q({ targets: [{ group: 'WAS' }], username: 'b', moveTo: 'DB' }), null, '쓰는 계정은 넣을 수 있다(제한이 넓어지지 않는다)');
  assert.equal(q({ targets: [], removeGroup: 'DB', username: 'b' }).code, 'group-acl-owner', '제한 그룹 지우기는 소유자만');
  assert.equal(q({ targets: [], removeGroup: 'WAS' }), null);
  assert.deepEqual(GA.aclView(acl, ['DB', 'WAS'], { username: 'a' }), { DB: { restricted: true, canWrite: false, writers: ['b', 'c'] } });
  assert.equal(GA.aclView(acl, ['DB'], { username: 'a', ownerTier: true }).DB.canWrite, true);
  // 계정 이름 규칙은 권한 매트릭스와 같은 꼴
  const perm = fs.readFileSync(new URL('../src/auth/permissions.js', import.meta.url), 'utf8').match(/const USERNAME_RE = (\/[^\n]+\/);/)[1];
  assert.equal(String(GA.USERNAME_RE), perm);
});

test('② 등록부 — 저장 · 이름 바꾸기를 따라감 · 지우면 사라짐 · 실제로 바뀌는 대상에 묻고 막히면 쓰지 않는다', () => {
  reset();
  registry.createGroup('DB'); registry.createGroup('WAS');
  const d1 = add('db-01', '10.80.0.1', 'DB'); const w1 = add('was-01', '10.80.0.2', 'WAS'); const e1 = add('edge-db', '10.80.0.3', 'DB', 'edge-a');
  assert.deepEqual(registry.setGroupWriters('DB', ['b']).writers, ['b']);
  assert.equal(registry.setGroupWriters('없음', ['b']).code, 'not-found');
  assert.equal(registry.setGroupWriters('DB', ['bad name']).code, 'bad-writers');
  assert.deepEqual(JSON.parse(fs.readFileSync(FILE, 'utf8')).acl, { DB: ['b'] }, '등록부 파일에 저장');
  registry._resetForTest();
  assert.deepEqual({ ...registry.groupAcl() }, { DB: ['b'] }, '다시 읽어도 같다');
  // 이름 바꾸기 — 권한이 따라간다(이름만 바꿔 제한을 푸는 길이 없다)
  assert.equal(registry.renameGroup('DB', 'DB2').ok, true);
  assert.deepEqual({ ...registry.groupAcl() }, { DB2: ['b'] });
  // 막는 문 — 실제로 바뀌는 대상만 묻는다
  const seen = [];
  const deny = (q) => { seen.push(q); return { ok: false, code: 'group-acl', status: 403, reason: 'no' }; };
  const before = fs.readFileSync(FILE, 'utf8');
  assert.equal(registry.updateTarget(d1.id, { name: 'db-x' }, { agents: [], gate: deny }).status, 403);
  assert.equal(seen.at(-1).moveTo, undefined, '그룹을 안 바꾸면 옮기기가 아니다');
  assert.equal(registry.updateTarget(d1.id, { group: '' }, { agents: [], gate: deny }).status, 403);
  assert.equal(seen.at(-1).moveTo, '');
  assert.equal(registry.removeTarget(d1.id, { gate: deny }).status, 403); assert.equal(seen.at(-1).shrink, true, '지우기 = 제한 그룹에서 빼기');
  assert.equal(registry.setTargetsGroup([d1.id, w1.id], 'WAS', { gate: deny }).status, 403);
  assert.deepEqual(seen.at(-1).targets.map((t) => t.id), [d1.id], '이미 그 그룹인 서버는 묻지 않는다');
  assert.equal(registry.moveTargets({ from: 'edge-a', to: '' }, { agents: ['edge-a'], gate: deny }).status, 403);
  assert.deepEqual([...new Set(seen.at(-1).targets.map((t) => t.id))], [e1.id], '노드 옮기기는 그 노드의 서버만'); assert.equal(seen.at(-1).shrink, true, '담당 노드를 바꾸면 기계가 바뀐다');
  assert.equal(registry.addTarget({ name: 'n', host: '10.80.0.9', port: 22, username: 'dvcmon', agent: '', group: 'db2' }, { agents: [], gate: deny }).status, 403);
  assert.equal(seen.at(-1).moveTo, 'DB2', '그룹 이름은 있는 표기로 맞춘 뒤 묻는다(대소문자로 피하지 못한다)');
  const csv = 'name,host,port,username,agent,group\nweb,10.80.0.2,22,dvcmon,,DB2\n';
  const cr = registry.applyCsv(csv, { agents: [], mode: 'valid', update: true, gate: deny });
  assert.equal(cr.status, 403); assert.deepEqual(cr.lines, [2]);
  assert.equal(registry.renameGroup('DB2', 'DB3', { gate: deny }).status, 403);
  assert.equal(registry.deleteGroup('DB2', { gate: deny }).status, 403);
  assert.equal(fs.readFileSync(FILE, 'utf8'), before, '막힌 쓰기는 아무것도 쓰지 않는다');
  // 지우면 권한도 사라진다 — 같은 이름의 새 그룹은 제한 없음
  assert.equal(registry.deleteGroup('DB2').ok, true);
  assert.deepEqual({ ...registry.groupAcl() }, {});
  registry.createGroup('DB2');
  assert.deepEqual({ ...registry.groupAcl() }, {});
});

test('③ 라우터 — 권한 바꾸기 · 목록 밖 계정 403 · 쓰는 계정 · 제한을 푸는 쓰기는 소유자만 · 응답 · 감사', async () => {
  reset();
  registry.createGroup('DB'); registry.createGroup('WAS');
  const d1 = add('db-01', '10.81.0.1', 'DB'); const d2 = add('db-02', '10.81.0.2', 'DB'); const w1 = add('was-01', '10.81.0.3', 'WAS');
  // 권한 바꾸기 — 설정 소유자만 · 관리자 계정만
  assert.equal((await call('PUT', '/api/tools/focus-mon/groups/DB/writers', { who: 'a', body: { writers: ['a'] } })).status, 403, '쓰는 사람이 스스로를 넣지 못한다');
  assert.equal((await call('PUT', '/api/tools/focus-mon/groups/DB/writers', { who: 'demo', body: { writers: [] } })).status, 403);
  const bad = await call('PUT', '/api/tools/focus-mon/groups/DB/writers', { who: 'owner', body: { writers: ['b', 'o', 'nobody'] } });
  assert.equal(bad.status, 400); assert.equal(bad.body.code, 'unknown-writers'); assert.deepEqual(bad.body.names.sort(), ['nobody', 'o'], '운영자 · 없는 계정');
  assert.equal((await call('PUT', '/api/tools/focus-mon/groups/DB/writers', { who: 'owner', body: { writers: 'b' } })).status, 400);
  const ok = await call('PUT', '/api/tools/focus-mon/groups/DB/writers', { who: 'owner', body: { writers: ['b', 'c'] } });
  assert.equal(ok.status, 200, ok.text); assert.deepEqual(ok.body.writers, ['b', 'c']);
  assert.ok(auditEntriesWithAction('focus-mon.group.acl').some((e) => e.user === 'noainred' && /^제한 없음 → b, c$/.test(e.detail)), '감사(이 조회는 target 칸을 돌려주지 않는다)');
  // 응답 — 목록 밖 계정 · 소유자 · 데모
  const ga = (await call('GET', '/api/tools/focus-mon', { who: 'a' })).body;
  assert.deepEqual(ga.groupAcl, { DB: { restricted: true, canWrite: false, writers: ['b', 'c'] } }); assert.equal(ga.aclEdit, false); assert.deepEqual(ga.aclCandidates, []);
  const go = (await call('GET', '/api/tools/focus-mon', { who: 'owner' })).body;
  assert.equal(go.aclEdit, true); assert.equal(go.groupAcl.DB.canWrite, true);
  assert.ok(['a', 'b', 'c'].every((u) => go.aclCandidates.includes(u)) && !go.aclCandidates.includes('o') && !go.aclCandidates.includes('v') && !go.aclCandidates.includes('thedvcdemp'), JSON.stringify(go.aclCandidates));
  const gd = (await call('GET', '/api/tools/focus-mon', { who: 'demo' })).body;
  assert.deepEqual(gd.groupAcl, {}); assert.equal(gd.aclEdit, false);
  // 목록 밖 계정 — 서버 조작마다 403(무엇도 바뀌지 않는다)
  const snap = fs.readFileSync(FILE, 'utf8');
  const denied = [
    ['PUT', `/api/tools/focus-mon/targets/${d1.id}`, { name: 'db-x' }],
    ['DELETE', `/api/tools/focus-mon/targets/${d1.id}`],
    ['POST', '/api/tools/focus-mon/targets', { name: 'n', host: '10.81.0.9', port: 22, username: 'dvcmon', agent: '', group: 'db' }],
    ['POST', '/api/tools/focus-mon/targets/group', { ids: [d1.id], group: 'WAS' }],
    ['POST', '/api/tools/focus-mon/targets/group', { ids: [w1.id], group: 'DB' }],
    ['PUT', '/api/tools/focus-mon/groups/DB', { name: 'DBX' }],
    ['DELETE', '/api/tools/focus-mon/groups/DB'],
    ['POST', `/api/tools/focus-mon/targets/${d1.id}/test`, {}],
    ['POST', `/api/tools/focus-mon/targets/${d1.id}/retry`, {}],
    ['POST', '/api/tools/focus-mon/targets/test-bulk', { ids: [w1.id, d2.id] }],
    ['POST', '/api/tools/focus-mon/sessions', { targets: [w1.id, d1.id], interval: 2, mode: 'watch' }],
    ['POST', '/api/tools/focus-mon/events', { target: d1.id, scope: 'server', text: '배포' }],
    ['POST', '/api/tools/focus-mon/targets/import', { text: 'name,host,port,username,agent,group\ndb-01,10.81.0.1,22,dvcmon,,WAS\n', mode: 'valid', update: true }],
    ['POST', '/api/tools/focus-mon/targets/move', { from: '', to: '', ids: [d1.id] }],
  ];
  for (const [m, p, body] of denied) {
    const r = await call(m, p, { who: 'a', body });
    if (p.endsWith('/targets/move')) { assert.notEqual(r.status, 200, p); continue; }   // 같은 노드는 400(same-node) — 아래에서 따로
    assert.equal(r.status, 403, `${m} ${p}: ${r.text}`);
    assert.match(r.body.code, /^group-acl/, `${m} ${p}`);
  }
  const run = await call('POST', '/api/tools/focus-mon/audit/run', { who: 'a', body: { ids: [d1.id, w1.id], mode: 'check' } });
  assert.equal(run.status, 200); const rr = Object.fromEntries(run.body.results.map((x) => [x.id, x]));
  assert.equal(rr[d1.id].code, 'group-acl', '점검 실행은 서버마다 결과로'); assert.notEqual(rr[w1.id].code, 'group-acl');
  assert.equal(fs.readFileSync(FILE, 'utf8'), snap, '막힌 쓰기는 등록부를 바꾸지 않았다');
  assert.equal(store.listSessions().some((x) => x.targets.includes(d1.id)), false, '수집도 시작하지 않았다');
  // 쓰는 계정 — 바꿀 수 있지만 제한을 푸는 쓰기는 못 한다
  assert.equal((await call('PUT', `/api/tools/focus-mon/targets/${d1.id}`, { who: 'b', body: { name: 'db-01b' } })).status, 200);
  const out = await call('POST', '/api/tools/focus-mon/targets/group', { who: 'b', body: { ids: [d1.id], group: '' } });
  assert.equal(out.status, 403); assert.equal(out.body.code, 'group-acl-owner');
  assert.equal((await call('DELETE', '/api/tools/focus-mon/groups/DB', { who: 'b' })).body.code, 'group-acl-owner');
  assert.equal((await call('POST', '/api/tools/focus-mon/targets/group', { who: 'b', body: { ids: [w1.id], group: 'DB' } })).status, 200, '쓰는 계정은 제한 그룹 안으로 넣을 수 있다');
  assert.equal((await call('PUT', '/api/tools/focus-mon/groups/DB', { who: 'b', body: { name: 'DBN' } })).status, 200, '이름 바꾸기는 쓰는 계정도(권한이 따라간다)');
  assert.deepEqual({ ...registry.groupAcl() }, { DBN: ['b', 'c'] });
  // 설정 소유자 — 늘 통과 · 제한을 풀 수 있다
  assert.equal((await call('POST', '/api/tools/focus-mon/targets/group', { who: 'owner', body: { ids: [w1.id], group: 'WAS' } })).status, 200);
  const clr = await call('PUT', '/api/tools/focus-mon/groups/DBN/writers', { who: 'owner', body: { writers: [] } });
  assert.equal(clr.status, 200); assert.deepEqual({ ...registry.groupAcl() }, {}, '빈 목록 = 제한 없음');
  assert.equal((await call('PUT', `/api/tools/focus-mon/targets/${d2.id}`, { who: 'a', body: { name: 'db-02a' } })).status, 200, '제한이 풀리면 예전처럼');
});

test('④ 같은 기계 단위(반증 acl-1 · acl-2 · acl-3 · acl-4 재현) — 지우고 다시 넣기 · 별칭 등록 · 기계 바꾸기 · CSV 표기 · 손상 중 연장', async () => {
  reset();
  registry.createGroup('DB');
  const d1 = add('db-31', '10.84.0.1', 'DB');
  const alias0 = registry.addTarget({ name: 'db-31-ops', host: '10.84.0.1', port: 2222, username: 'dvcmon', agent: '', group: '' }, { agents: [] }).target;   // 제한 전부터 있던 별칭(같은 기계 · 다른 포트)
  registry.setGroupWriters('DB', ['b']);
  // 쓰는 계정 — 지우기 · IP 바꾸기 · 노드 옮기기는 제한을 푸는 쓰기라 소유자만 · 이름 바꾸기는 된다
  const del = await call('DELETE', `/api/tools/focus-mon/targets/${d1.id}`, { who: 'b' });
  assert.equal(del.status, 403); assert.equal(del.body.code, 'group-acl-owner', '수정 전: 지우고 그룹 없이 다시 넣어 제한을 풀었다');
  assert.equal((await call('PUT', `/api/tools/focus-mon/targets/${d1.id}`, { who: 'b', body: { host: '10.84.0.9' } })).body.code, 'group-acl-owner', 'IP 바꾸기');
  assert.equal((await call('PUT', `/api/tools/focus-mon/targets/${d1.id}`, { who: 'b', body: { name: 'db-31b' } })).status, 200, '이름은 기계가 아니다');
  // 목록 밖 계정 — 같은 기계를 다른 계정 이름으로 새로 등록해 피하지 못한다
  const al = await call('POST', '/api/tools/focus-mon/targets', { who: 'a', body: { name: 'sneaky', host: '10.84.0.1', port: 22, username: 'other', agent: '', group: '' } });
  assert.equal(al.status, 403, al.text); assert.equal(al.body.code, 'group-acl', '수정 전: 같은 IP 를 계정만 바꿔 등록하고 수집 · 점검을 돌렸다');
  // 제한 전부터 있던 별칭 — 서버 조작도 그 제한을 받는다 · 화면 잠금 목록에도
  const st = await call('POST', '/api/tools/focus-mon/sessions', { who: 'a', body: { targets: [alias0.id], interval: 2, mode: 'watch' } });
  assert.equal(st.status, 403, st.text);
  const g = (await call('GET', '/api/tools/focus-mon', { who: 'a' })).body;
  assert.deepEqual(g.aclBlocked.sort(), [d1.id, alias0.id].sort(), '같은 기계의 별칭도 잠근다');
  assert.deepEqual((await call('GET', '/api/tools/focus-mon', { who: 'owner' })).body.aclBlocked, []);
  // 다른 노드의 같은 사설 IP 는 다른 기계(법인끼리 겹친다) — 막지 않는다
  assert.equal(registry.addTarget({ name: 'other-corp', host: '10.84.0.1', port: 22, username: 'dvcmon', agent: 'edge-x', group: '' }, { agents: ['edge-x'], gate: (q) => GA.groupWriteIssue({ username: 'a', acl: registry.groupAcl(), ...q }) }).ok, true);
  // CSV — 한 파일 안의 새 그룹 표기는 처음 것으로(v2.982 부터의 결함)
  const plan = registry.planCsv('name,host,port,username,agent,group\nw1,10.84.1.1,22,dvcmon,,Web\nw2,10.84.1.2,22,dvcmon,,WEB\n', { agents: [] });
  assert.deepEqual(plan.rows.map((r) => r.value.group), ['Web', 'Web']); assert.deepEqual(plan.newGroups, ['Web']);
  // 등록부 손상 중 연장 — 멈추는 쪽 조작이 아니다(503)
  const s2 = svc.startCollection({ targets: [d1.id], interval: 2, mode: 'watch', by: 'b' });
  const good = fs.readFileSync(FILE, 'utf8');
  fs.writeFileSync(FILE, '{ 깨진'); registry._resetForTest();
  assert.equal((await call('POST', `/api/tools/focus-mon/sessions/${s2.session.id}/extend`, { who: 'a' })).status, 503);
  for (const f of fs.readdirSync(DIR)) if (f.startsWith('focusmon-targets.json.corrupt')) fs.rmSync(path.join(DIR, f));
  fs.writeFileSync(FILE, good); registry._resetForTest();
  svc.stopCollection(s2.session.id, 'stopped');
});

test('③ 라우터 — 직접 적은 사건 지우기도 그 사건이 적힌 서버를 쓸 수 있어야 한다', async () => {
  reset();
  registry.createGroup('DB');
  const d1 = add('db-21', '10.83.0.1', 'DB');
  registry.setGroupWriters('DB', ['b']);
  const ev = await call('POST', '/api/tools/focus-mon/events', { who: 'b', body: { target: d1.id, scope: 'server', text: '배포 v1' } });
  assert.equal(ev.status, 200, ev.text);
  const del = await call('DELETE', `/api/tools/focus-mon/events/${ev.body.id}`, { who: 'a' });
  assert.equal(del.status, 403, del.text); assert.equal(del.body.code, 'group-acl');
  assert.equal((await call('DELETE', `/api/tools/focus-mon/events/${ev.body.id}`, { who: 'b' })).status, 200);
});

test('③ 라우터 — 수집 끝 · 연장은 그 수집의 서버 모두를 쓸 수 있어야 한다 · 등록부 손상 중의 멈추는 쪽 조작은 예전처럼', async () => {
  reset();
  registry.createGroup('DB');
  const d1 = add('db-11', '10.82.0.1', 'DB'); const n1 = add('n-11', '10.82.0.2', '');
  registry.setGroupWriters('DB', ['b']);
  const st = svc.startCollection({ targets: [d1.id, n1.id], interval: 2, mode: 'watch', by: 'b' });
  assert.equal(st.ok, true, JSON.stringify(st));
  const sid = st.session.id;
  assert.equal((await call('POST', `/api/tools/focus-mon/sessions/${sid}/extend`, { who: 'a' })).status, 403);
  assert.equal((await call('DELETE', `/api/tools/focus-mon/sessions/${sid}/targets/${d1.id}`, { who: 'a' })).status, 403);
  assert.equal((await call('DELETE', `/api/tools/focus-mon/sessions/${sid}`, { who: 'a' })).status, 403);
  assert.ok(store.getSession(sid), '수집은 그대로');
  // 진행 중인 수집에 서버 더하기 — 제한 그룹 서버가 하나라도 있으면 막는다
  { const n2 = add('n-12', '10.82.0.3', ''); const d3 = add('db-13', '10.82.0.4', 'DB');
    const r2 = await call('POST', `/api/tools/focus-mon/sessions/${sid}/targets`, { who: 'a', body: { targets: [n2.id, d3.id] } });
    assert.equal(r2.status, 403, r2.text); assert.equal(r2.body.code, 'group-acl');
    assert.equal(store.getSession(sid).targets.includes(n2.id), false, '하나라도 막히면 아무것도 더하지 않는다'); }
  const rm = await call('DELETE', `/api/tools/focus-mon/sessions/${sid}/targets/${n1.id}`, { who: 'a' });
  assert.equal(rm.status, 200, '제한 없는 서버는 빼기 가능');
  // 등록부를 못 읽는 동안은 그룹을 모른다 — 멈추는 쪽 조작(30회차 B)은 예전처럼 연다(문서의 타협) · 다른 쓰기는 503
  const good = fs.readFileSync(FILE, 'utf8');
  fs.writeFileSync(FILE, '{ 깨진'); registry._resetForTest();
  assert.equal((await call('PUT', `/api/tools/focus-mon/targets/${d1.id}`, { who: 'a', body: { name: 'x' } })).status, 503);
  const end = await call('DELETE', `/api/tools/focus-mon/sessions/${sid}`, { who: 'a' });
  assert.equal(end.status, 200, end.text);
  for (const f of fs.readdirSync(DIR)) if (f.startsWith('focusmon-targets.json.corrupt')) fs.rmSync(path.join(DIR, f));
  fs.writeFileSync(FILE, good); registry._resetForTest();
  assert.deepEqual({ ...registry.groupAcl() }, { DB: ['b'] });
});
