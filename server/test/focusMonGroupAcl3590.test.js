/**
 * test/focusMonGroupAcl3590.test.js — 서버 집중 모니터링 **그룹별 쓰기 권한**(사용자 "모두 넣어서 구현해줘" — 11-20 남은 일 ⑨ '그룹별 권한' · 묶음 C ·
 *   고른 것 '기존 화면 틀로 바로 구현'). 판정 코어 `focusmon/groupAcl.js` 하나.
 *  ① 순수: 저장 목록 정리 · 막는 판정(소유자 등급 통과 · 제한 없음 · 쓰는 계정 · 밖으로 옮기기는 소유자만 · 안으로는 쓰는 계정만 · 제한 그룹 지우기는 소유자만) · 화면 보기
 *  ② 등록부: 권한 저장 · 이름 바꾸기를 따라감 · 지우면 사라짐(같은 이름 새 그룹이 물려받지 않음) · 쓰기 함수는 **실제로 바뀌는 대상**에 묻고 막히면 아무것도 쓰지 않음
 *  ③ 실제 라우터: 권한 바꾸기는 설정 소유자만 · 없는 · 관리자 아닌 계정 400 · 목록 밖 계정의 서버 조작 403(대상 · 그룹 · 수집 · 시험 · 사건 · CSV · 노드 옮기기 · 점검 실행) ·
 *     쓰는 계정은 되고 · 제한을 푸는 쓰기(밖으로 옮기기 · 그룹 지우기)는 소유자만 · 응답 groupAcl · 감사
 *  ⑥ 반증 4차 acl4-1: 화면(웹 focusMonAclText.groupEditIssue)의 그룹 카드 잠금을 같은 입력의 서버 응답(이름 바꾸기 · 지우기)과 대조 · 단추 연결(소스)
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
const ACL = await import('../src/routes/api/focusMonAcl.js');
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

// 시험 사이에 최상위 await 를 두지 않는다(tmpCleanup3188 ③) — 뒤 절에서 쓰는 모듈도 첫 시험 앞에서 불러 온다. 닫는 훅은 서버를 여는 자리 바로 뒤에 둔다(늦은 await 가 던져도 닫힌다).
const { store: mainStore } = await import('../src/store.js');
const W = await import('../../web/src/views/tools/focusMonAclText.js');   // 이름 공간으로(옛 판본에 없는 이름이어도 이 파일 전체가 깨지지 않게)
const { stripComments } = await import('./_stripComments.js');

test('① 순수 — 저장 목록 정리 · 막는 판정 · 화면 보기', () => {
  const acl = GA.normAcl({ DB: ['b', 'b', 'bad name', 'c'], Gone: ['b'], WAS: [], X: 'b', __proto__: ['b'] }, ['DB', 'WAS', 'X']);
  assert.deepEqual({ ...acl }, { DB: ['b', 'c'] }, '없는 그룹 · 빈 목록 · 배열 아닌 값 · 이름 규칙 밖은 버린다');
  assert.equal(GA.normAcl({ DB: Array.from({ length: 80 }, (_, i) => `u${i}`) }, ['DB']).DB.length, GA.WRITERS_MAX);
  // 변경(전 → 후) 하나를 판정 항목으로 — 별칭은 호출부가 만든 같은 기계 주소 표(aliasIndex — 주소 + 담당 노드)에서
  const T = (group, host = '10.0.0.1', agent = '') => ({ id: 't', host, agent, group });
  const q = (changes, o = {}) => GA.groupWriteIssue({ acl, username: 'a', entries: changes.map((c) => GA.entryOf(c, o.alias || null)), ...o });
  const dbAt = GA.aliasIndex([{ id: 'x', name: 'db-x', host: '10.0.0.1', port: 2222, agent: '', group: 'DB' }]);
  const op = (t) => ({ before: t, after: t });
  assert.equal(q([op(T('WAS')), op(T(''))]), null, '제한 없는 그룹 · 그룹 없음은 예전 그대로');
  assert.equal(q([op(T('DB'))]).code, 'group-acl');
  assert.equal(q([op(T('DB'))], { ownerTier: true }), null, '설정 소유자 등급은 통과');
  assert.equal(q([op(T('DB'))], { username: 'b' }), null, '쓰는 계정');
  assert.equal(q([{ before: T('DB'), after: T('') }], { username: 'b' }).code, 'group-acl-owner', '제한 그룹 밖으로 옮기기는 쓰는 계정도 못 한다');
  assert.equal(q([{ before: T('DB'), after: null }], { username: 'b' }).code, 'group-acl-owner', '지우기 = 빼기');
  assert.equal(q([{ before: T('DB'), after: T('DB', '10.0.0.9') }], { username: 'b' }).code, 'group-acl-owner', 'IP 바꾸기 = 그 기계에서 빼기');
  assert.equal(q([{ before: T('DB'), after: { ...T('DB'), name: 'x' } }], { username: 'b' }), null, '이름 · 계정만 바꾸기는 빼기가 아니다');
  assert.equal(q([{ before: T('WAS'), after: T('DB') }]).code, 'group-acl', '목록 밖 계정은 제한 그룹 안으로도 못 넣는다');
  assert.equal(q([{ before: T('WAS'), after: T('DB') }], { username: 'b' }), null, '쓰는 계정은 넣을 수 있다(제한이 넓어지지 않는다)');
  assert.equal(q([{ before: T(''), after: T('DB', '10.0.0.9') }], { username: 'b' }), null, '반증 acl2-7: 안으로 옮기며 IP 고치기는 빼는 쓰기가 아니다(지금 그룹 기준)');
  assert.equal(q([{ before: null, after: T('') }], { alias: dbAt }).code, 'group-acl', '같은 기계(주소 + 노드)가 제한 그룹에 있으면 그룹 없이 새로 넣기도 막는다');
  assert.equal(q([op(T(''))], { alias: dbAt, username: 'b' }), null);
  // 반증 3차 acl3-4 · 4): 주소 표는 결정적 근거(주소 + 담당 노드)만 — 다른 노드 · 다른 포트 · 그룹 없는 등록 · 주소 없는 항목
  const ix = GA.aliasIndex([
    { id: 'x', name: 'db-x', host: '10.0.0.1', port: 2222, agent: '', group: 'DB' },
    { id: 'y', name: 'db-y', host: '10.0.0.1', port: 22, agent: 'Edge-A', group: 'DB' },
    { id: 'z', name: 'free', host: '10.0.0.1', port: 2200, agent: '', group: '' },
    { id: 'w', name: 'nohost', host: '', agent: '', group: 'DB' },
  ]);
  assert.deepEqual([...ix.keys()].sort(), ['10.0.0.1|', '10.0.0.1|edge-a'], '그룹 없는 등록 · 주소 없는 항목은 표에 없다 · 노드는 소문자');
  assert.deepEqual(GA.entryOf(op(T('', '10.0.0.1', 'EDGE-a')), ix).aliasRefs.map((r) => r.id), ['y'], '노드는 대소문자 무시 · 다른 노드의 같은 IP 는 다른 기계');
  assert.deepEqual(GA.entryOf({ before: { ...T(''), id: 'x' }, after: { ...T(''), id: 'x', host: '10.0.0.9' } }, ix).aliasRefs, [], '자기 자신(전 · 후 id)은 별칭이 아니다');
  assert.deepEqual(GA.entryOf({ before: T('', '10.0.0.9'), after: T('', '10.0.0.1') }, ix).aliasRefs.map((r) => r.id), ['x'], '후 기계의 별칭도');
  assert.deepEqual(GA.entryOf(op({ id: '', host: '', group: 'DB' }), ix).aliasRefs, [], '그룹 이름만 있는 가짜 항목은 기계가 없다');
  // 반증 3차: 막은 응답에 까닭이 된 별칭 등록(via)과 사유 한 줄 — 자기 그룹과 같은 그룹의 별칭은 까닭이 아니다 · 상한
  const d1 = q([op(T(''))], { alias: dbAt });
  assert.deepEqual(d1.via, [{ id: 'x', name: 'db-x', group: 'DB' }]);
  assert.match(d1.reason, /같은 IP · 담당 노드의 다른 등록 ‘db-x’ 때문입니다\.$/);
  const d2 = q([op(T('DB'))], { alias: dbAt });
  assert.equal(d2.code, 'group-acl'); assert.deepEqual(d2.via, [], '자기 그룹으로 막혔으면 같은 그룹 별칭은 싣지 않는다'); assert.doesNotMatch(d2.reason, /때문/);
  const many = GA.aliasIndex(Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, name: `db-m${i}`, host: '10.0.0.1', port: 3000 + i, agent: '', group: 'DB' })));
  const d3 = q([op(T(''))], { alias: many });
  assert.equal(d3.via.length, GA.VIA_MAX); assert.match(d3.reason, /‘db-m0’, ‘db-m1’, ‘db-m2’ 외 2개 때문/);
  assert.equal(q([op(T(''))], { alias: dbAt, username: 'b' }), null, '그 그룹을 쓰는 계정은 별칭도 바꿀 수 있다');
  assert.equal(GA.groupWriteIssue({ acl, username: 'b', entries: [], removeGroup: 'DB' }).code, 'group-acl-owner', '제한 그룹 지우기는 소유자만');
  assert.equal(GA.groupWriteIssue({ acl, username: 'a', entries: [], removeGroup: 'WAS' }), null);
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
  const last = () => seen.at(-1).changes;
  assert.equal(registry.updateTarget(d1.id, { name: 'db-x' }, { agents: [], gate: deny }).status, 403);
  assert.deepEqual(last().map((c) => [c.before.id, c.after.name]), [[d1.id, 'db-x']], '바뀌는 것(전 → 후)을 그대로 넘긴다');
  assert.equal(registry.updateTarget(d1.id, { group: '' }, { agents: [], gate: deny }).status, 403);
  assert.equal(last()[0].after.group, '');
  assert.equal(registry.removeTarget(d1.id, { gate: deny }).status, 403); assert.equal(last()[0].after, null, '지우기 = 후가 없음');
  assert.equal(registry.setTargetsGroup([d1.id, w1.id], 'WAS', { gate: deny }).status, 403);
  assert.deepEqual(last().map((c) => c.before.id), [d1.id], '이미 그 그룹인 서버는 묻지 않는다');
  assert.equal(registry.moveTargets({ from: 'edge-a', to: '' }, { agents: ['edge-a'], gate: deny }).status, 403);
  assert.deepEqual(last().map((c) => [c.before.id, c.before.agent, c.after.agent]), [[e1.id, 'edge-a', '']], '노드 옮기기는 그 노드의 서버만 · 후의 노드');
  assert.equal(registry.addTarget({ name: 'n', host: '10.80.0.9', port: 22, username: 'dvcmon', agent: '', group: 'db2' }, { agents: [], gate: deny }).status, 403);
  assert.equal(last()[0].before, null); assert.equal(last()[0].after.group, 'DB2', '그룹 이름은 있는 표기로 맞춘 뒤 묻는다(대소문자로 피하지 못한다)');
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
  // 반증 acl2-4(재현): 데모(mock) 대상도 같은 목록 — 같은 이름 그룹의 데모 서버를 서버는 막는데 화면은 잠그지 않았다
  const demoDb = ga.targets.filter((t) => t.demo && t.group === 'DB').map((t) => t.id);
  for (const id of demoDb) assert.ok(ga.aclBlocked.includes(id), `데모 DB 서버 ${id} 도 잠금 목록에`);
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
  const real = new Set(g.targets.filter((t) => !t.demo).map((t) => t.id));
  assert.deepEqual(g.aclBlocked.filter((id) => real.has(id)).sort(), [d1.id, alias0.id].sort(), '같은 기계의 별칭도 잠근다(데모 DB 서버는 따로 — ③)');
  assert.deepEqual((await call('GET', '/api/tools/focus-mon', { who: 'owner' })).body.aclBlocked, []);
  // 다른 노드의 같은 사설 IP 는 다른 기계(법인끼리 겹친다) — 막지 않는다
  assert.equal(registry.addTarget({ name: 'other-corp', host: '10.84.0.1', port: 22, username: 'dvcmon', agent: 'edge-x', group: '' }, { agents: ['edge-x'], gate: ACL.aclGate({ user: users.a }) }).ok, true);
  // 반증 3차 다시 설계(acl3-1 · 3-4 · 3-5) — ⚠ 타협: 같은 서버의 **다른 IP**(둘째 NIC) 등록은 제한 밖이다. 2차는 같은 서버 코어(연결 시험 호스트 이름 · 인벤토리 같은 VM)로
  //   잡았지만 추정 근거라 표시 이름 항목으로 끌 수 있고(3-1) · 재시작에 사라지고(3-5) · 다른 서버를 같은 서버로 보는 오탐(3-4)이 났다 — 권한 판정은 결정적이어야 한다.
  //   결정적 근거(주소 + 담당 노드)가 없으니 소유자가 그 등록도 제한 그룹에 넣는다(소유자가 별칭을 명시하는 기능은 다음 일).
  store.putTestResult(d1.id, { ok: true, kind: 'ok', hello: { hostname: 'db31.corp.local' } });
  const nic2 = registry.addTarget({ name: 'db31-nic2', host: '10.84.9.9', port: 22, username: 'dvcmon', agent: '', group: '' }, { agents: [] }).target;   // 소유자가 넣었다고 치고(문 없이)
  store.putTestResult(nic2.id, { ok: true, kind: 'ok', hello: { hostname: 'db31.corp.local' } });
  assert.equal(ACL.aclGate({ user: users.a })({ targets: [nic2] }), null, '둘째 IP 등록은 제한 밖(타협 — 호스트 이름이 같아도)');
  // 반증 acl2-1(재현): 디스크 점검 실행도 같은 별칭 판정 — 같은 IP 의 다른 포트 별칭은 막고 둘째 IP 등록은 그 서버의 결과로(막지 않음)
  const ar = await call('POST', '/api/tools/focus-mon/audit/run', { who: 'a', body: { ids: [alias0.id, nic2.id], mode: 'check' } });
  assert.equal(ar.status, 200);
  const arr = Object.fromEntries(ar.body.results.map((x) => [x.id, x]));
  assert.equal(arr[alias0.id].code, 'group-acl', JSON.stringify(ar.body.results)); assert.notEqual(arr[nic2.id].code, 'group-acl', JSON.stringify(ar.body.results));
  assert.match(arr[alias0.id].reason, /‘db-31b’ 때문/, '점검 실행 결과에도 까닭이 된 등록 이름');
  // 반증 acl2-3(재현): 옛 CSV 가 남긴 대소문자 다른 그룹 칸은 읽을 때 목록 표기로
  const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  j.groups = [...j.groups, 'Web']; j.targets.push({ id: 'fm-aaaa000001', name: 'web-01', host: '10.84.2.1', port: 22, username: 'dvcmon', agent: '', group: 'Web' }, { id: 'fm-aaaa000002', name: 'web-02', host: '10.84.2.2', port: 22, username: 'dvcmon', agent: '', group: 'WEB' });
  fs.writeFileSync(FILE, JSON.stringify(j)); registry._resetForTest();
  assert.equal(registry.getTarget('fm-aaaa000002').group, 'Web');
  registry.setGroupWriters('Web', ['b']);
  assert.equal((await call('DELETE', '/api/tools/focus-mon/targets/fm-aaaa000002', { who: 'a' })).status, 403, '수정 전: WEB 칸 서버는 Web 의 제한을 피했다');
  // CSV — 한 파일 안의 새 그룹 표기는 처음 것으로(v2.982 부터의 결함)
  const plan = registry.planCsv('name,host,port,username,agent,group\nw1,10.84.1.1,22,dvcmon,,Api\nw2,10.84.1.2,22,dvcmon,,API\n', { agents: [] });
  assert.deepEqual(plan.rows.map((r) => r.value.group), ['Api', 'Api']); assert.deepEqual(plan.newGroups, ['Api']);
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

test('④ 변이 3회차 — 표시 이름 근거는 별칭이 아니다 · 제한 그룹이 없으면 색인을 만들지 않는다 · 문 하나에 색인 한 번', () => {
  reset();
  registry.createGroup('PG');
  const pg = add('pgsql-main', '10.85.0.1', 'PG');
  store.putTestResult(pg.id, { ok: true, kind: 'ok', hello: { hostname: 'pg-77.corp.local' } });
  const look = add('pg-77', '10.85.0.2', '');   // 표시 이름만 그 서버의 호스트 이름과 같다(연결 시험 없음) — 같은 서버 코어의 'name' 근거
  // 제한 그룹이 없으면 문은 색인을 만들지 않는다(폴링마다 등록부 · 인벤토리 색인 — 반증 acl2-5)
  const b0 = ACL._aclStats.builds;
  const gate0 = ACL.aclGate({ user: users.a });
  for (let i = 0; i < 20; i++) assert.equal(gate0({ targets: [pg, look] }), null);
  assert.deepEqual(ACL.aclBlockedIds({ user: users.a }), []);
  assert.equal(ACL._aclStats.builds, b0, '제한 그룹이 없으면 색인을 만들지 않는다');
  registry.setGroupWriters('PG', ['b']);
  // 'name' 근거(표시 이름 ↔ 호스트 이름)는 약해서 별칭으로 쓰지 않는다 — 이름이 비슷한 다른 서버를 잠그지 않는다
  const gate = ACL.aclGate({ user: users.a });
  assert.equal(gate({ targets: [look] }), null, "표시 이름이 같을 뿐인 다른 IP 서버는 막지 않는다('name' 근거)");
  assert.equal(gate({ targets: [pg] })?.code, 'group-acl');
  // 문 하나는 색인을 한 번만 만든다(화면 잠금 목록 — 대상마다 색인을 만들면 O(대상²))
  for (let i = 0; i < 30; i++) add(`fill-${i}`, `10.85.1.${i + 1}`, '');
  const b1 = ACL._aclStats.builds;
  const blocked = ACL.aclBlockedIds({ user: users.a });
  assert.ok(blocked.includes(pg.id) && !blocked.includes(look.id), JSON.stringify(blocked));
  assert.equal(ACL._aclStats.builds - b1, 1, '대상 30여 개의 잠금 목록도 색인 한 번');
});

/* ── 반증 3차 다시 설계(acl3-1 ~ 3-6) — 같은 서버(별칭)는 등록부의 주소 + 담당 노드 하나(결정적 근거) ───────────────────────────── */
/** 중앙 스냅샷을 잠깐 바꾼다(인벤토리 VM 근거 재현 — 끝나면 원래 get 으로). */
const withSnapshot = async (snap, fn) => { mainStore.get = () => snap; try { return await fn(); } finally { delete mainStore.get; } };
const hello = (t, hostname) => store.putTestResult(t.id, { ok: true, kind: 'ok', hello: { hostname } });
/** 목록 밖 계정 a 의 판정(서버 조작) — 이름 → code | null. */
const verdictOf = () => { const g = ACL.aclGate({ user: users.a }); return Object.fromEntries(registry.listTargets().map((t) => [t.name, g({ targets: [t] })?.code || null])); };

/** 반증 3차 재현 바탕 — S(DB 제한 · 쓰는 계정 b) · A(같은 IP · 노드의 다른 포트 별칭 · OPS) · P(같은 서버의 둘째 IP · 호스트 이름 같음 — 타협: 제한 밖) · R(다른 서버). */
function seed3() {
  reset();
  for (const g of ['DB', 'OPS', 'H']) registry.createGroup(g);
  const S = add('db-31', '10.84.0.1', 'DB');
  const A = registry.addTarget({ name: 'db-31-ops', host: '10.84.0.1', port: 2222, username: 'dvcmon', agent: '', group: 'OPS' }, { agents: [] }).target;
  const P = add('db31.nic2', '10.84.9.9', '');
  const R = add('db31.backup', '10.84.7.7', '');
  registry.setGroupWriters('DB', ['b']);
  hello(S, 'db31.corp.local'); hello(P, 'db31.corp.local');
  return { S, A, P, R };
}
const V3 = { 'db-31': 'group-acl', 'db-31-ops': 'group-acl', 'db31.nic2': null, 'db31.backup': null };

test('⑤ 반증 3차 acl3-1 — 표시 이름 항목을 더해 이름 묶음 상한을 넘겨도 판정이 바뀌지 않는다', async () => {
  const { A, P } = seed3();
  const v0 = verdictOf();
  for (const [n, h] of [['db31.x1', '10.99.0.1'], ['db31.x2', '10.99.0.2'], ['db31.x3', '10.99.0.3']]) {
    const r = await call('POST', '/api/tools/focus-mon/targets', { who: 'a', body: { name: n, host: h, port: 22, username: 'dvcmon', agent: '', group: '' } });
    assert.equal(r.status, 200, r.text);
  }
  const v1 = verdictOf();
  for (const [k, v] of Object.entries(v0)) assert.equal(v1[k], v, `수정 전(2차): 표시 이름 항목을 더하면 ${k} 판정이 바뀌었다`);
  assert.deepEqual(v0, V3, '같은 IP · 노드의 별칭은 막고 둘째 IP 는 제한 밖(타협)');
  const g1 = (await call('GET', '/api/tools/focus-mon', { who: 'a' })).body;
  assert.ok(g1.aclBlocked.includes(A.id) && !g1.aclBlocked.includes(P.id), '화면 잠금 목록도 같은 판정');
});

test('⑤ 반증 3차 acl3-2 — 서버 조작이 막히는 등록은 수정 · 여러 서버 옮기기로도 막힌다(같은 요청의 후보 개수와 무관)', async () => {
  const { R } = seed3();
  const v = verdictOf();
  const byName = new Map(registry.listTargets().map((t) => [t.name, t]));
  let checked = 0;
  for (const [name, code] of Object.entries(v)) {
    if (!code) continue;
    const t = byName.get(name); if (t.group === 'DB') continue;   // 제한 그룹 자체는 ③ 에서
    checked += 1;
    const snap = fs.readFileSync(FILE, 'utf8');
    const up = await call('PUT', `/api/tools/focus-mon/targets/${t.id}`, { who: 'a', body: { host: '10.84.9.10' } });
    assert.equal(up.status, 403, `수정 전(2차): ${name} 은 수집 시작 403 인데 IP 바꾸기 200 — ${up.text}`);
    for (const ids of [[t.id], [t.id, R.id], [t.id, R.id, ...registry.listTargets().map((x) => x.id)]]) {
      const r = await call('POST', '/api/tools/focus-mon/targets/group', { who: 'a', body: { ids, group: 'H' } });
      assert.equal(r.status, 403, `${name} 을 ${ids.length}대와 함께 옮기기: ${r.text}`);
    }
    assert.equal(fs.readFileSync(FILE, 'utf8'), snap, '막힌 쓰기는 등록부를 바꾸지 않았다');
  }
  assert.equal(checked, 1, JSON.stringify(v));
  // 같은 IP + 노드의 다른 계정 · 다른 포트 등록은 여전히 막는다
  assert.equal((await call('POST', '/api/tools/focus-mon/targets', { who: 'a', body: { name: 'sneaky2', host: '10.84.0.1', port: 22, username: 'other2', agent: '', group: '' } })).status, 403);
  assert.equal((await call('POST', '/api/tools/focus-mon/targets', { who: 'a', body: { name: 'sneaky3', host: '10.84.0.1', port: 2022, username: 'dvcmon', agent: '', group: '' } })).status, 403);
});

test('⑤ 반증 3차 — 403 에 까닭이 된 별칭 등록(via)과 사유 한 줄(서버 조작 · 수정 · CSV · 점검 실행)', async () => {
  const { S, A } = seed3();
  const st = await call('POST', '/api/tools/focus-mon/sessions', { who: 'a', body: { targets: [A.id], interval: 2, mode: 'watch' } });
  assert.equal(st.status, 403, st.text); assert.deepEqual(st.body.via, [{ id: S.id, name: 'db-31', group: 'DB' }]);
  assert.match(st.body.reason, /같은 IP · 담당 노드의 다른 등록 ‘db-31’ 때문입니다/);
  const up = await call('PUT', `/api/tools/focus-mon/targets/${A.id}`, { who: 'a', body: { name: 'db-31-ops-x' } });
  assert.equal(up.status, 403); assert.deepEqual(up.body.via.map((x) => x.id), [S.id]);
  const csv = await call('POST', '/api/tools/focus-mon/targets/import', { who: 'a', body: { text: 'name,host,port,username,agent\ndb-31-ops2,10.84.0.1,2222,dvcmon,\n', mode: 'valid', update: true } });
  assert.equal(csv.status, 403, csv.text); assert.deepEqual(csv.body.via.map((x) => x.id), [S.id]); assert.match(csv.body.reason, /‘db-31’ 때문/);
  const ar = await call('POST', '/api/tools/focus-mon/audit/run', { who: 'a', body: { ids: [A.id], mode: 'check' } });
  assert.match(ar.body.results[0].reason, /‘db-31’ 때문/);
  const own = await call('PUT', `/api/tools/focus-mon/targets/${S.id}`, { who: 'a', body: { name: 'db-31x' } });
  assert.equal(own.status, 403); assert.deepEqual(own.body.via, [], '자기 그룹으로 막혔으면 까닭 등록이 없다');
});

test('⑤ 반증 3차 acl3-6 — 그룹 이름 바꾸기 · 지우기로 제한 그룹 서버의 별칭 그룹 칸을 바꾸지 못한다', async () => {
  const { S, A } = seed3();
  const snap = fs.readFileSync(FILE, 'utf8');
  const rn = await call('PUT', '/api/tools/focus-mon/groups/OPS', { who: 'a', body: { name: 'OPS2' } });
  assert.equal(rn.status, 403, `수정 전: 이름 바꾸기로 별칭 A 의 그룹 칸이 OPS2 가 됐다 — ${rn.text}`); assert.equal(rn.body.code, 'group-acl'); assert.deepEqual(rn.body.via.map((x) => x.id), [S.id]);
  const dg = await call('DELETE', '/api/tools/focus-mon/groups/OPS', { who: 'a' });
  assert.equal(dg.status, 403, `수정 전: 그룹 지우기로 별칭 A 의 그룹 칸이 비었다 — ${dg.text}`);
  assert.equal(fs.readFileSync(FILE, 'utf8'), snap, '막힌 쓰기는 등록부를 바꾸지 않았다');
  assert.equal((await call('PUT', '/api/tools/focus-mon/groups/H', { who: 'a', body: { name: 'H2' } })).status, 200, '별칭 없는 그룹의 이름 바꾸기는 예전처럼');
  // 쓰는 계정은 된다 — 제한 그룹 자체의 이름 바꾸기도(제한이 이름을 따라간다 — 밖으로 옮기기가 아니다)
  assert.equal((await call('PUT', '/api/tools/focus-mon/groups/OPS', { who: 'b', body: { name: 'OPS2' } })).status, 200);
  assert.equal(registry.getTarget(A.id).group, 'OPS2');
  assert.equal((await call('PUT', '/api/tools/focus-mon/groups/DB', { who: 'b', body: { name: 'DB2' } })).status, 200, '쓰는 계정의 제한 그룹 이름 바꾸기');
  assert.deepEqual({ ...registry.groupAcl() }, { DB2: ['b'] });
  assert.equal(registry.getTarget(S.id).group, 'DB2');
  assert.equal((await call('DELETE', '/api/tools/focus-mon/groups/OPS2', { who: 'b' })).status, 200);
  assert.equal(registry.getTarget(A.id).group, '');
  assert.equal(verdictOf()['db-31-ops'], 'group-acl', '그룹 없는 별칭도 같은 기계라 막힌다');
});

test('⑤ 반증 3차 acl3-5 — 포탈 재시작(등록부 다시 읽기 · 수집 hello · 연결 시험 결과 비움) 뒤에도 같은 판정', () => {
  seed3();
  const before = verdictOf();
  registry._resetForTest(); store._resetForTest();
  assert.equal(store.testOf(registry.listTargets()[0].id), null, '시험 결과가 비었다');
  assert.deepEqual(verdictOf(), before, '수정 전(2차): 재시작 뒤 둘째 IP 의 판정이 group-acl → null 로 바뀌었다');
  assert.deepEqual(before, V3);
});

test('⑤ 반증 3차 acl3-4 — 호스트 이름 · VM 근거의 네 오탐이 없다(디스크 점검 코어는 같은 서버로 보는 입력 그대로)', async () => {
  reset();
  for (const g of ['KR-ERP', 'PROD', 'G3', 'G4']) registry.createGroup(g);
  const kr = add('kr-erp', '10.1.2.3', 'KR-ERP'); const pl = add('pl-erp', '172.20.3.5', '');                 // ① 중앙 직접 · 법인 칸 비움 · 짧은 이름 대 FQDN
  const prod = add('app01', '10.31.0.10', 'PROD', 'edge-1'); const dev = add('app01-dev', '10.31.0.11', '', 'edge-1');   // ② 같은 엣지 · 운영 대 개발
  const t1 = add('tpl-a', '10.40.0.1', 'G3'); const t2 = add('tpl-b', '10.40.0.2', '');                         // ③ 템플릿에서 복제해 호스트 이름을 안 바꾼 VM 둘
  const c5 = add('c5', '10.1.1.5', 'G4'); const c6 = add('c6', '10.1.1.6', '');                                 // ④ 다른 법인 vCenter 의 VM 하나가 두 주소를 다 알림
  for (const g of ['KR-ERP', 'PROD', 'G3', 'G4']) registry.setGroupWriters(g, ['b']);
  hello(kr, 'erp01'); hello(pl, 'erp01.pl.corp.example'); hello(prod, 'app01'); hello(dev, 'app01.dev.corp.example'); hello(t1, 'rocky9-base'); hello(t2, 'rocky9-base');
  const snap = { vcenters: [{ id: 'vc-pl', collectedBy: '' }], vms: [{ id: 'vm-1', vcenterId: 'vc-pl', ipAddresses: ['10.1.1.5', '10.1.1.6'] }] };
  await withSnapshot(snap, async () => {
    // 입력이 재현 입력인지 — 디스크 점검 자동 설치의 같은 서버 코어(넓게 잡는 쪽)는 네 쌍을 같은 서버로 본다
    const m = ACL.machineFor(registry.listTargets());
    for (const [x, y] of [[pl, kr], [dev, prod], [t2, t1], [c6, c5]]) assert.ok(m.peersOf(x.id).some((p) => p.id === y.id), `재현 입력 ${x.name} ~ ${y.name}`);
    // 권한은 결정적 근거(주소 + 담당 노드)만 — 넷 다 막지 않는다(2차는 넷 다 403 이었다)
    const gate = ACL.aclGate({ user: users.a });
    for (const t of [pl, dev, t2, c6]) assert.equal(gate({ targets: [t] }), null, `${t.name} 은 다른 기계`);
    for (const t of [pl, t2, c6]) {
      const r = await call('PUT', `/api/tools/focus-mon/targets/${t.id}`, { who: 'a', body: { name: `${t.name}-x` } });
      assert.equal(r.status, 200, `수정 전(2차): ${t.name} 이름 바꾸기 403 — ${r.text}`);
    }
  });
});

test('⑤ 반증 3차 acl3-3 — CSV 가 줄마다 문을 불러도 주소 표는 한 번 · 줄 수 · VM 수와 무관(이벤트 루프 정지 없음)', async () => {
  const ip = (i, b) => `10.${b}.${Math.floor(i / 250)}.${(i % 250) + 1}`;
  const seed = (n) => {
    const targets = [{ id: 'fm-00000000aa', name: 'db-s', host: '10.84.0.1', port: 22, username: 'dvcmon', agent: '', group: 'DB', enabled: true }];
    for (let i = 0; i < n; i++) targets.push({ id: `fm-${(0x10000000 + i).toString(16)}`, name: `f-${i}`, host: ip(i, 92), port: 22, username: 'dvcmon', agent: '', group: '', enabled: true });
    fs.writeFileSync(FILE, JSON.stringify({ targets, groups: ['DB'], acl: { DB: ['b'] } })); registry._resetForTest();
  };
  const addCsv = (n) => `name,host,port,username,agent\n${Array.from({ length: n }, (_, i) => `n-${i},${ip(i, 91)},22,dvcmon,`).join('\n')}\n`;
  const updCsv = (n) => `name,host,port,username,agent\n${Array.from({ length: n }, (_, i) => `g-${i},${ip(i, 92)},22,dvcmon,`).join('\n')}\n`;
  const apply = (text) => {
    const b0 = ACL._aclStats.builds; const t0 = performance.now();
    const r = registry.applyCsv(text, { agents: [], mode: 'valid', update: true, gate: ACL.aclGate({ user: users.a }) });
    return { r, ms: performance.now() - t0, builds: ACL._aclStats.builds - b0 };
  };
  // 운영 규모 인벤토리(vCenter 28 · VM 5,850 · VM 당 IP 2) — 2차는 줄마다 이 VM 전부로 색인을 다시 만들었다(499줄에 3~4초)
  const big = { vcenters: Array.from({ length: 28 }, (_, i) => ({ id: `vc-${i}`, collectedBy: '' })),
    vms: Array.from({ length: 5850 }, (_, i) => ({ id: `vm-${i}`, vcenterId: `vc-${i % 28}`, ipAddresses: [ip(i, 120), ip(i, 121)] })) };
  const runs = await withSnapshot(big, async () => {
    seed(0); const a100 = apply(addCsv(100));
    seed(0); const a499 = apply(addCsv(499));
    seed(499); const u499 = apply(updCsv(499));
    return { a100, a499, u499 };
  });
  for (const [k, x] of Object.entries(runs)) {
    assert.equal(x.r.ok, true, `${k}: ${JSON.stringify(x.r).slice(0, 300)}`);
    assert.equal(x.builds, 1, `${k}: 줄 수와 무관하게 주소 표는 한 번(수정 전: 줄마다 — ${x.builds}회)`);
  }
  assert.equal(runs.a499.r.added, 499); assert.equal(runs.u499.r.updated, 499);
  // 시간 — 줄 수의 비율(5배)을 크게 넘지 않는다(줄마다 VM 전부를 훑으면 줄 수 × VM 수) · 넉넉한 절대 상한(수정 전 운영 규모 3.4~4.0초)
  const floor = Math.max(runs.a100.ms, 20);
  assert.ok(runs.a499.ms < floor * 10, `499줄 ${runs.a499.ms.toFixed(1)}ms · 100줄 ${runs.a100.ms.toFixed(1)}ms`);
  for (const k of ['a499', 'u499']) assert.ok(runs[k].ms < 1500, `${k} ${runs[k].ms.toFixed(1)}ms — 이벤트 루프를 오래 붙잡지 않는다`);
  reset();
});

/* ── 반증 4차(acl4-1) — 화면 잠금(그룹 카드의 이름 바꾸기 · 지우기)과 서버 판정을 같은 입력으로 대조 ─────────────────────────────────── */

test('⑥ 반증 4차 acl4-1 — 그룹 카드의 이름 바꾸기 · 지우기 잠금이 서버 renameGroup · deleteGroup 응답과 같다(계정 3 · 그룹 8)', async () => {
  seed3();   // DB(db-31 · 제한 b) · OPS(db-31-ops — db-31 의 별칭) · H(빈 그룹)
  for (const g of ['W', 'AX', 'AY', 'V', 'EZ']) registry.createGroup(g);
  add('w-01', '10.84.5.5', 'W');                                                                                                        // 별칭 없는 서버
  registry.addTarget({ name: 'ax-01', host: '10.84.0.1', port: 2022, username: 'dvcmon', agent: '', group: 'AX' }, { agents: [] });   // a 가 쓰는 제한 그룹 · db-31 의 별칭
  add('ay-01', '10.84.6.6', 'AY');                                                                                                      // a · b 가 쓰는 제한 그룹
  registry.addTarget({ name: 'v-01', host: '10.84.6.6', port: 2222, username: 'dvcmon', agent: '', group: 'V' }, { agents: [] });      // 쓸 수 있는 제한 그룹 서버의 별칭
  registry.setGroupWriters('AX', ['a']); registry.setGroupWriters('AY', ['a', 'b']); registry.setGroupWriters('EZ', ['b']);   // EZ — 서버 없는 제한 그룹(그룹 이름만으로 막힘)
  const snap = fs.readFileSync(FILE, 'utf8');
  const restore = () => { fs.writeFileSync(FILE, snap); registry._resetForTest(); };
  const seen = {};
  for (const who of ['a', 'b', 'owner']) {
    const main = (await call('GET', '/api/tools/focus-mon', { who })).body;
    assert.ok(Array.isArray(main.aclBlocked), '응답에 잠금 목록');
    const blocked = new Set(main.aclBlocked);
    for (const g of main.groups.list.filter((x) => x.own)) {
      assert.equal(typeof W.groupEditIssue, 'function', '수정 전: 화면은 그룹 이름만 보고 단추를 열었다(groupEditIssue 없음)');
      const ui = W.groupEditIssue(main.groupAcl, g.name, main.targets, blocked, !!main.aclEdit);
      const rn = await call('PUT', `/api/tools/focus-mon/groups/${encodeURIComponent(g.name)}`, { who, body: { name: `${g.name}-z` } }); restore();
      const dg = await call('DELETE', `/api/tools/focus-mon/groups/${encodeURIComponent(g.name)}`, { who }); restore();
      assert.equal(rn.status === 200, !ui.rename, `${who} · ${g.name} 이름 바꾸기 — 화면 '${ui.rename}' · 서버 ${rn.status} ${rn.text.slice(0, 240)}`);
      assert.equal(dg.status === 200, !ui.remove, `${who} · ${g.name} 지우기 — 화면 '${ui.remove}' · 서버 ${dg.status} ${dg.text.slice(0, 240)}`);
      for (const r of [rn, dg]) if (r.status !== 200) { assert.equal(r.status, 403, r.text); assert.match(r.body.code, /^group-acl/); }
      seen[`${who}:${g.name}`] = `${ui.rename ? 'R' : '-'}${ui.remove ? 'D' : '-'}`;
    }
  }
  // 빈 대조가 아니다 — 막힘 · 열림이 모두 나온다. 별칭 잠금: a 의 OPS · AX(쓰는 그룹이라도 서버가 DB 의 별칭) · b 의 DB · OPS(ax-01 이 b 가 못 쓰는 AX)
  const all = (v) => Object.fromEntries(['DB', 'OPS', 'H', 'W', 'AX', 'AY', 'V', 'EZ'].map((g, i) => [g, v[i]]));
  const want = { a: all(['RD', 'RD', '--', '--', 'RD', '-D', '--', 'RD']), b: all(['RD', 'RD', '--', '--', 'RD', '-D', '--', '-D']), owner: all(['--', '--', '--', '--', '--', '--', '--', '--']) };
  assert.deepEqual(seen, Object.fromEntries(Object.entries(want).flatMap(([who, m]) => Object.entries(m).map(([g, v]) => [`${who}:${g}`, v]))));
  // 별칭 때문이면 그 서버 이름을 까닭에 · 데모 서버는 세지 않는다 · 잠금 목록이 없는 옛 응답은 그룹 이름으로만
  const main = (await call('GET', '/api/tools/focus-mon', { who: 'a' })).body;
  const ops = W.groupEditIssue(main.groupAcl, 'OPS', main.targets, new Set(main.aclBlocked), false);
  assert.equal(ops.rename, ops.remove); assert.match(ops.rename, /이 그룹 서버 1대\(db-31-ops\)와 같은 IP · 같은 담당 노드의 다른 등록/);
  assert.deepEqual(W.groupEditIssue(main.groupAcl, 'OPS', [...main.targets, { id: 'demo-x', name: 'demo-x', group: 'OPS', demo: true }], new Set([...main.aclBlocked, 'demo-x']), false), ops);
  assert.deepEqual(W.groupEditIssue(main.groupAcl, 'OPS', main.targets, null, false), { rename: '', remove: '' });
  reset();
});

test('⑥ 반증 4차 acl4-1 — 그룹 카드 단추가 groupEditIssue 로 잠긴다(소스 · 그룹 이름만 보던 옛 잠금이 없다)', () => {
  const src = stripComments(fs.readFileSync(new URL('../../web/src/views/tools/FocusMonTool.jsx', import.meta.url), 'utf8'));
  assert.match(src, /const ge = groupEditIssue\(gacl, g\.name, main\.targets, blockedSet, !!main\.aclEdit\)/);
  assert.match(src, /disabled=\{!!busy \|\| !!ge\.rename\} title=\{ge\.rename \|\| undefined\} onClick=\{\(\) => setRename\(\{ from: g\.name/, '이름 바꾸기 단추');
  assert.match(src, /disabled=\{!!busy \|\| !!ge\.remove\} title=\{ge\.remove \|\| undefined\} onClick=\{\(\) => deleteGroup\(g\)\}>지우기</, '지우기 단추');
  assert.match(src, /!rename\.to\.trim\(\) \|\| !!ge\.rename\}/, '열린 이름 바꾸기의 저장도');
  assert.doesNotMatch(src, /disabled=\{!!busy \|\| !aclInfo\(gacl, g\.name\)\.canWrite\}/, '수정 전: 그룹 이름만 보고 잠갔다');
  assert.doesNotMatch(src, /aclInfo\(gacl, g\.name\)\.restricted && !main\.aclEdit\)/, '수정 전: 지우기도 그룹 이름만');
});
