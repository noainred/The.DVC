// 키볼트 단계 1 — 재반증(2026-12-23)에서 재현된 저장소 쪽 결함의 회귀: 열쇠 판정의 근거 · 되살리기가 지키는 암호문 · 임시 키 · 지운 서버의 기억 · 손상 보존본 표지 · 일괄 비밀번호 변경의 사전 확인.
//   규칙 src/keyvault/CLAUDE.md · 기록 docs/design/key-vault/README.md §10. 이름 앞 기호는 재반증의 지적 번호다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kvjudge-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE;
const at = (f) => path.join(tmp, f); const REG = at('bm-storage.json'); const DB = at('keyvault.db'); const KEY = at('secrets-key');
const POL = ['secrets-policy.json', 'secrets-policy.trusted.json'];
const setPolicyFile = (mode) => { for (const f of POL) fs.writeFileSync(at(f), JSON.stringify({ mode, level: 1 })); };
setPolicyFile('encrypted'); fs.writeFileSync(KEY, 'A'.repeat(43), { mode: 0o600 });
const OWN = await import('../src/keyvault/own.js');
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const u = (p) => JSON.stringify(new URL(p, import.meta.url).href);

const wipe = () => { for (const f of fs.readdirSync(tmp)) if (/^(bm-storage\.json|keyvault|idrac|secrets-|audit)/.test(f)) fs.rmSync(at(f), { force: true, recursive: true }); setPolicyFile('encrypted'); setKey('A'); };
const setKey = (c) => { fs.rmSync(KEY, { force: true }); if (c) fs.writeFileSync(KEY, c.repeat(43), { mode: 0o600 }); };
const srv = (id, password, extra = {}) => ({ id, name: `srv-${id}`, host: `10.7.0.${id.charCodeAt(0) % 200}`, port: 22, username: 'root', password, groups: [], mounts: ['/'], enabled: true, agent: '', ...extra });
const readReg = () => JSON.parse(fs.readFileSync(REG, 'utf8'));
const sealedOf = () => readReg().servers.map((s) => s.password);
const targets = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare('SELECT target FROM own_cred ORDER BY target').all().map((r) => r.target.slice(3)); } finally { d.close(); } };
const audits = () => { try { return fs.readFileSync(at('audit.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => /키볼트/.test(x.action)); } catch { return []; } };
/** 재시작 한 번 — 새 프로세스(암호화 키를 새로 읽는다)에서 코드를 돌리고 out 을 받는다. logs = 콘솔. */
function run(code, env = {}) {
  const r = execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `
    const print = console.log; const logs = []; for (const k of ['log', 'warn', 'error']) console[k] = (...a) => logs.push(a.map(String).join(' '));
    const fs = (await import('node:fs')).default; const REG = ${JSON.stringify(REG)}; const DB = ${JSON.stringify(DB)}; const out = {};
    if (${JSON.stringify(!!env.NOKEY)}) { const w = fs.writeFileSync; const o = fs.openSync; const bad = (f) => { if (String(f).includes('secrets-key')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); }; fs.writeFileSync = (f, ...a) => { bad(f); return w(f, ...a); }; fs.openSync = (f, ...a) => { if (a[0] && a[0] !== 'r') bad(f); return o(f, ...a); }; (await import('node:module')).syncBuiltinESMExports(); }
    const SV = await import(${u('../src/security/secretVault.js')}); const R = await import(${u('../src/bmstor/registry.js')});
    const seal = (servers, settings = {}) => fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers, settings })));
    const eff = () => Object.fromEntries(R.listBmServersRaw().map((s) => [s.id, s.vaultIssue || s.password]));
    const save = (id, over) => { const s = R.listBmServersRaw().find((x) => x.id === id) || { id: undefined, name: id, host: '10.7.9.9', port: 22, username: 'root', mounts: ['/'] };
      try { const r = R.saveBmServer({ id: s.id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...over }); return r.ok ? 'ok' : (r.code || r.reason); } catch (e) { return e.code; } };
    const tryIt = (f) => { try { const r = f(); return r?.ok === false ? (r.code || r.reason) : 'ok'; } catch (e) { return e.code; } };
    ${code}
    print('@@' + JSON.stringify({ ...out, logs }));`], { env: { ...process.env, CONFIG_DIR: tmp, DATA_SOURCE: 'live', ...env }, encoding: 'utf8' });   // 지정하지 않으면 데모다 — 데모의 일괄 변경은 실제 저장 계정을 묻지도 쓰지도 않는다
  return JSON.parse(r.split('@@')[1]);
}
const seed = (servers) => run(`seal(${JSON.stringify(servers)}); out.eff = eff();`);
const bust = (sealed) => sealed.slice(0, -6) + (sealed.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA');

test('S1 예전에 키를 잃은 뒤 남은 비밀번호 한 건 — 다른 등록부의 봉인이 지금 키로 열리면 새 비밀번호를 받는다 · 하나도 안 열리면 받지 않는다(키가 바뀌었는지 모른다고 말한다)', () => {
  const lone = () => { wipe(); setKey('Z'); run(`seal([${JSON.stringify(srv('a', 'Old#a'))}, ${JSON.stringify(srv('c', ''))}]);`); setKey('A'); };
  lone(); run('fs.writeFileSync(REG.replace("bm-storage", "idrac"), JSON.stringify(SV.sealSecretsDeep([{ id: "i1", name: "i", host: "10.1.1.1", username: "root", password: "I#1" }])));');
  const r = run("out.eff = eff(); out.other = R.bmVaultStatus().otherKey; out.neu = save('new', { password: 'New#1' }); out.again = save('a', { password: 'Re#a' }); out.after = eff();");
  assert.deepEqual(r.eff, { a: 'vault-value-lost', c: '' }); assert.equal(r.other, false); assert.equal(r.neu, 'ok'); assert.equal(r.again, 'ok'); assert.equal(r.after.a, 'Re#a');
  lone(); const w = run("out.eff = eff(); const s = R.bmVaultStatus(); out.other = s.otherKey; out.check = s.keyCheck; out.neu = save('new', { password: 'New#1' }); out.why = R.bmVaultWriteRefusal().reason;");
  assert.equal(w.other, true); assert.equal(w.check, 'none'); assert.equal(w.neu, 'key-changed'); assert.match(w.why, /키가 바뀌었거나, 예전에 키를 잃은 뒤 남은 값/);
});

test('S2 목록에 없는 줄이 하나도 안 열려도 등록된 서버의 봉인이 더 많이 열리면 이 키가 맞다 — 다른 호스트에 백업과 키를 함께 옮긴 설치', () => {
  wipe(); setKey('B'); seed([srv('x', 'NEW#x'), srv('y', 'NEW#y'), srv('z', 'NEW#z')]); const old = at('old.json');
  const keep = fs.readFileSync(DB); setKey('A'); fs.rmSync(DB); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); seed([srv('a', 'OLD#a')]); fs.copyFileSync(REG, old);
  for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, keep); fs.copyFileSync(old, REG); fs.rmSync(old);
  const r = run("out.eff = eff(); const s = R.bmVaultStatus(); out.other = s.otherKey; out.orph = s.orphans; out.set = save('a', { password: 'OLD#2' }); out.after = eff();");
  assert.deepEqual(r.eff, { a: 'OLD#a' }); assert.deepEqual(r.orph, { n: 3, lost: 3 }); assert.equal(r.other, false); assert.equal(r.set, 'ok'); assert.equal(r.after.a, 'OLD#2');
});

test('S3 되살린 값을 파일에 고쳐 써도 다른 키로 봉인된 더 새로운 비밀번호를 잃지 않는다 — 원래 암호문을 남기고, 원래 키가 돌아오면 최신 값이다', () => {
  wipe(); setKey('A'); seed(['a', 'b', 'c'].map((x) => srv(x, `v2-${x}`))); const newest = fs.readFileSync(REG);
  wipe(); setKey('B'); seed(['a', 'b', 'c'].map((x) => srv(x, `v1-${x}`))); fs.writeFileSync(REG, newest); const was = sealedOf();
  const r = run("out.eff = eff(); out.name = save('a', { name: '이름만' });");
  assert.deepEqual(r.eff, { a: 'v1-a', b: 'v1-b', c: 'v1-c' }, '지금 키로는 저장소의 값으로 접속한다'); assert.equal(r.name, 'ok'); assert.deepEqual(Object.values(readReg().sealedWas), was); assert.ok(r.logs.some((l) => /원래 암호문은 따로 남겨 둡니다/.test(l)));
  assert.deepEqual(run('R.saveBmSettings({ intervalMinutes: 7 }); out.eff = eff();').eff, r.eff, '재시작 뒤에도'); assert.deepEqual(Object.values(readReg().sealedWas), was);
  const b1 = sealedOf(); setKey('A'); const back = run('out.eff = eff();'); assert.deepEqual(back.eff, { a: 'v2-a', b: 'v2-b', c: 'v2-c' }); assert.deepEqual(Object.values(readReg().sealedWas), b1, '밀려난 암호문을 바꿔 보관한다'); assert.ok(back.logs.some((l) => /따로 보관하던 비밀번호 3건이 지금 암호화 키로 풀려/.test(l))); assert.deepEqual(run('out.pw = JSON.parse(fs.readFileSync(REG)).servers.map((s) => SV.openSecret(s.password));').pw, ['v2-a', 'v2-b', 'v2-c'], '돌아온 키로 파일을 다시 쓴다');
});

test('S3 되살린 뒤 옛 키로 한 번 시작했다가 돌아와도 — 그 키로 쓰던 최신 값이 그대로다(저장소 · 등록부 어느 쪽에서도 지워지지 않는다) · 그 사이 넣은 서버도 돌아온다', () => {
  wipe(); setKey('OLD'); seed(['a', 'b', 'c'].map((x) => srv(x, `old-${x}`))); const bak = fs.readFileSync(REG); wipe(); setKey('NEW'); seed(['a', 'b', 'c'].map((x) => srv(x, `new-${x}`))); fs.writeFileSync(REG, bak); const all = { a: 'new-a', b: 'new-b', c: 'new-c' };
  assert.deepEqual(run("out.eff = eff(); save('d', { password: 'new-d' });").eff, all, '전제 — 옛 등록부를 되돌렸고 저장소의 값으로 접속한다');
  setKey('OLD'); const d = readReg().servers[3].id; assert.deepEqual(run('out.eff = eff();').eff, { a: 'old-a', b: 'old-b', c: 'old-c', [d]: 'vault-value-lost' }, '아무것도 저장하지 않는다');
  setKey('NEW'); const r = run("out.eff = eff(); const s = R.bmVaultStatus(); out.other = s.otherKey; out.set = save('a', { password: 'new2-a' }); out.after = eff();"); assert.deepEqual(r.eff, { ...all, [d]: 'new-d' }); assert.equal(r.other, false); assert.equal(r.set, 'ok'); assert.equal(readReg().sealedWas.a, undefined, '사람이 새 값을 넣으면 버린다');
  setKey('OLD'); const o = run('out.eff = eff();').eff; assert.notEqual(o.a, 'old-a', '버린 값은 되살아나지 않는다'); assert.equal(o.b, 'old-b');
});

test('S3 보관하던 암호문을 연 것도 열쇠의 근거다 — 돌아온 키로 연 값이 못 연 값보다 많으면 새 비밀번호를 받는다', () => {
  wipe(); setKey('OLD'); seed(['a', 'b', 'c'].map((x) => srv(x, `old-${x}`))); const bak = fs.readFileSync(REG); wipe(); setKey('NEW'); seed(['a', 'b', 'c'].map((x) => srv(x, `new-${x}`))); fs.writeFileSync(REG, bak);
  run("eff(); save('d', { password: 'new-d' });"); setKey('OLD');
  const r = run("out.eff = eff(); out.other = R.bmVaultStatus().otherKey; out.set = save('b', { password: 'old2-b' });"); assert.deepEqual(Object.values(r.eff).sort(), ['old-a', 'old-b', 'old-c', 'vault-value-lost'], '전제 — 셋은 열리고 하나는 못 연다(순서는 보지 않는다 — 번호가 숫자로만 만들어지면 객체의 순서가 바뀐다)'); assert.equal(r.other, false); assert.equal(r.set, 'ok');
});

test('S3 보관하던 암호문은 저장 방식을 평문으로 바꿔도 남는다 — 재시작 · 저장 뒤에도, 다시 암호화한 뒤 원래 키가 돌아오면 그 값이다 · 평문인 동안은 적힌 값을 쓰고 사람이 바꾸면 버린다', () => {
  const healed = () => { wipe(); setKey('A'); seed([srv('a', 'v2-a'), srv('b', 'v2-b')]); const newest = fs.readFileSync(REG); wipe(); setKey('B'); seed([srv('a', 'v1-a'), srv('b', 'v1-b')]); fs.writeFileSync(REG, newest); run("eff(); SV.migrateSecretFiles(SV.saveSecretsPolicy({ mode: 'plain' }));"); };
  healed(); assert.equal(readReg().servers[0].password, 'v1-a', '전제 — 평문'); const kept = readReg().sealedWas; assert.equal(Object.keys(kept).length, 2);
  setKey('A'); const p = run("out.eff = eff(); out.set = save('b', { password: 'v3-b' }); out.after = eff();"); assert.deepEqual(p.eff, { a: 'v1-a', b: 'v1-b' }, '평문인 동안은 적힌 값'); assert.equal(p.after.b, 'v3-b'); assert.deepEqual(readReg().sealedWas, { a: kept.a });
  setKey('B'); run("SV.migrateSecretFiles(SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 })); out.eff = eff();"); assert.deepEqual(readReg().sealedWas, { a: kept.a }); setKey('A'); assert.equal(run('out.eff = eff();').eff.a, 'v2-a');
});

test('S3 되살린 뒤 키가 또 바뀌어도 가장 처음의 암호문을 지킨다 · 주소를 바꾸면 버린다 · 봉인이 아닌 글자는 비밀번호로 쓰지 않는다', () => {
  const healed = () => { wipe(); setKey('A'); seed([srv('a', 'v2-a')]); const newest = fs.readFileSync(REG); wipe(); setKey('B'); seed([srv('a', 'v1-a')]); fs.writeFileSync(REG, newest); const was = sealedOf()[0]; assert.deepEqual(run('out.eff = eff();').eff, { a: 'v1-a' }); return was; };
  let was = healed(); setKey('C'); run("eff(); out.name = save('a', { name: '이름만' });"); assert.equal(readReg().sealedWas.a, was, '둘째 키로도 못 연 채 저장 — 처음 것을 남긴다');
  setKey('A'); assert.deepEqual(run('out.eff = eff();').eff, { a: 'v2-a' });
  was = healed(); run("eff(); out.r = save('a', { host: '10.9.9.9' });"); assert.equal(readReg().sealedWas, undefined, '다른 접속처의 비밀번호는 남기지 않는다'); setKey('A'); assert.notEqual(run('out.eff = eff();').eff.a, 'v2-a');
  healed(); { const j = readReg(); j.servers[0].password = bust(j.servers[0].password); j.sealedWas = { a: 'hand-written' }; fs.writeFileSync(REG, JSON.stringify(j)); for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); }
  const hand = run("out.eff = eff(); out.set = tryIt(() => R.saveBmSettings({ intervalMinutes: 30 }));"); assert.notEqual(hand.eff.a, 'hand-written'); assert.equal(hand.set, 'ok'); assert.doesNotMatch(fs.readFileSync(REG, 'utf8'), /hand-written/, '암호문이 아닌 글자를 이어 적지 않는다');
});

test('S3 되살린 값을 파일에 다시 쓰려는 1분마다의 확인은 잠긴 저장소를 기다리지 않는다(목록을 읽을 때마다 포탈이 멈추지 않게)', () => {
  wipe(); setKey('Z'); seed([srv('a', 'v-a')]); const old = fs.readFileSync(REG); wipe(); setKey('A'); seed([srv('a', 'v-a')]); fs.writeFileSync(REG, old);
  const r = run(`const rn = fs.renameSync; fs.renameSync = (a, b) => { if (b === REG) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return rn(a, b); };
    out.eff = eff(); out.due = R.bmVaultStatus().fileSealed; fs.renameSync = rn;
    const { DatabaseSync } = (await import('node:module')).createRequire(REG)('node:sqlite'); const holder = new DatabaseSync(DB); holder.exec('BEGIN IMMEDIATE');
    const now = Date.now; Date.now = () => now() + 90000; const t = performance.now(); out.eff2 = eff(); out.ms = performance.now() - t; holder.exec('ROLLBACK'); holder.close();
    Date.now = () => now() + 180000; eff(); out.left = R.bmVaultStatus().fileSealed;`);
  assert.deepEqual([r.eff, r.due, r.eff2, r.left], [{ a: 'v-a' }, 1, { a: 'v-a' }, 0]); assert.ok(r.ms < 1500, `${Math.round(r.ms)}ms`);
});

test('재반증 ⑥-store 되살린 값을 파일에도 고쳐 쓴다 — 그 뒤 저장소를 잃거나 · 평문으로 바꾸거나 · 이전 판이 파일을 다시 쓰거나 · 백업만 옮겨도 비밀번호가 남는다', () => {
  const all = { a: 'v-a', b: 'v-b', c: 'v-c', d: 'v-d' }; const start = () => { wipe(); setKey('Z'); seed(Object.keys(all).map((x) => srv(x, all[x]))); const old = fs.readFileSync(REG); wipe(); setKey('A'); seed(Object.keys(all).map((x) => srv(x, all[x]))); fs.writeFileSync(REG, old); assert.deepEqual(run('out.eff = eff(); out.s = R.bmVaultStatus();').eff, all, '전제 — 저장소 값으로 접속'); };
  start(); for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); assert.deepEqual(run('out.eff = eff();').eff, all, '(가) 저장소를 옮김');
  start(); setPolicyFile('plain'); assert.deepEqual(run('out.eff = eff();').eff, all, '(나) 평문으로 바꾸고 재시작');
  start(); { const j = readReg(); delete j.sealedWas; delete j.vaultDrop; fs.writeFileSync(REG, JSON.stringify(j)); } assert.deepEqual(run('out.eff = eff();').eff, all, '(다) 이전 판이 아는 칸만 다시 씀');
  start(); const keep = fs.readFileSync(REG); wipe(); setKey('A'); fs.writeFileSync(REG, keep); assert.deepEqual(run('out.eff = eff();').eff, all, '(라) 새 호스트에 등록부만');
});

test('S4 메모리 임시 키로 도는 동안 — 저장 방식을 저장하거나 전환하지 않는다(503 key-ephemeral · 파일은 그대로 · 재시작 뒤 전부 열린다)', () => {
  wipe(); setPolicyFile('plain'); setKey(null); fs.writeFileSync(REG, JSON.stringify({ servers: [srv('a', 'A#1')], settings: {} })); const was = fs.readFileSync(REG, 'utf8'); const pol = fs.readFileSync(at(POL[0]), 'utf8');
  const r = run("out.key = SV.secretsKeyStatus(); out.save = tryIt(() => SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 })); try { SV.migrateSecretFiles({ mode: 'encrypted', level: 1 }); } catch (e) { out.mig = [e.code, e.status]; } out.plain = tryIt(() => SV.saveSecretsPolicy({ mode: 'plain' }));", { NOKEY: '1' });
  assert.equal(r.key.durable, false, '전제 — 임시 키'); assert.equal(r.save, 'key-ephemeral'); assert.deepEqual(r.mig, ['key-ephemeral', 503]); assert.equal(r.plain, 'ok', '평문 저장은 키가 필요 없다');
  assert.equal(fs.readFileSync(REG, 'utf8'), was); assert.equal(JSON.parse(fs.readFileSync(at(POL[0]), 'utf8')).mode, JSON.parse(pol).mode);
  assert.deepEqual(run('out.eff = eff();').eff, { a: 'A#1' });
});

test('S5 등록부 파일이 없고 예전 손상 보존본만 있으면 ‘지금 손상됨’ 과 다른 표지를 단다', () => {
  wipe(); seed([srv('a', 'A#1')]); fs.renameSync(REG, `${REG}.corrupt.1700000000000`);
  const s = (r) => [r.st.registryUnreadable, r.st.registryGone, r.st.registryWritable, r.st.orphans.n]; const view = 'eff(); out.st = R.bmVaultStatus();';
  assert.deepEqual(s(run(view)), [true, true, true, 1]);
  fs.writeFileSync(REG, '{"servers": [bad'); assert.deepEqual(s(run(view)), [true, false, true, 1], '지금 손상돼 옮긴 것');
});

test('S6 지운 서버의 비밀번호 — 저장소의 줄을 아직 못 지운 채 재시작해도 이어서 지운다(잠금 · 못 읽음 · 평문인 동안 · 저장 도중 꺼짐)', () => {
  const two = () => { wipe(); seed([srv('a', 'A#1'), srv('b', 'B#1')]); assert.deepEqual(targets(), ['a', 'b']); };
  const left = () => { const r = run('eff(); out.orph = R.bmVaultStatus().orphans;'); return [targets(), r.orph.n]; };
  // ① 저장소가 잠긴 동안 지움
  two(); let r = run(`eff(); const { DatabaseSync } = (await import('node:module')).createRequire(process.cwd() + '/x.js')('node:sqlite'); const holder = new DatabaseSync(DB); holder.exec('BEGIN IMMEDIATE'); out.del = tryIt(() => R.removeBmServer('a')); holder.exec('ROLLBACK'); holder.close();`);
  assert.equal(r.del, 'ok'); assert.deepEqual(targets(), ['a', 'b'], '전제 — 아직 못 지움'); assert.deepEqual(readReg().vaultDrop, ['a']); assert.deepEqual(left(), [['b'], 0]);
  // ② 저장소를 못 읽는 동안 지움
  two(); const good = fs.readFileSync(DB); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(3000)); r = run("eff(); out.del = tryIt(() => R.removeBmServer('a'));"); assert.equal(r.del, 'ok'); fs.writeFileSync(DB, good); assert.deepEqual(left(), [['b'], 0]);
  // ③ 평문으로 바꾸고 재시작 → 지움 → 재시작 → 암호화
  two(); setPolicyFile('plain'); r = run("eff(); out.del = tryIt(() => R.removeBmServer('a'));"); assert.equal(r.del, 'ok'); assert.deepEqual(targets(), ['a', 'b']); run('eff(); R.saveBmSettings({ intervalMinutes: 30 });'); assert.deepEqual(readReg().vaultDrop, ['a'], '다른 저장이 지운 기억을 잃지 않는다'); setPolicyFile('encrypted'); assert.deepEqual(left(), [['b'], 0]);
  // ④ 등록부는 쓰고 저장소를 커밋하기 전에 꺼짐
  two(); run("eff(); const w = fs.renameSync; fs.renameSync = (x, y) => { w(x, y); if (y === REG) process.exit(0); }; print('@@{}'); (await import('node:module')).syncBuiltinESMExports(); R.removeBmServer('a');"); assert.deepEqual([readReg().servers.length, targets()], [1, ['a', 'b']], '전제 — 사이에서 꺼짐'); assert.deepEqual(left(), [['b'], 0]);
  // 지웠다가 같은 id 로 돌아온 서버(백업 복원)는 지우지 않는다 · 다 지운 뒤의 저장은 기억을 남기지 않는다
  run('eff(); R.saveBmSettings({ intervalMinutes: 30 });'); assert.equal(readReg().vaultDrop, undefined);
  const j = readReg(); j.vaultDrop = ['b', 7, null, 'x'.repeat(65)]; fs.writeFileSync(REG, JSON.stringify(j)); assert.deepEqual(left(), [['b'], 0]);
});

test('S7 일괄 비밀번호 변경 — 바꾼 값을 포탈에 저장할 수 없는 서버는 바꾸기 전에 안다(키볼트를 못 읽음 · 등록부를 못 읽음) · 자기 비밀번호가 아닌 서버는 묻지 않는다', () => {
  const ask = `const C = await import(${u('../src/pwrotate/credsync.js')}); eff(); const at = (x) => ({ key: x, channel: 'ssh', port: 22, host: '10.7.0.' + x.split(':')[1].charCodeAt(0) % 200 }); const k = (...i) => i.map(at); out.all = await C.storeRefusal(k('bm:a', 'bm:k', 'bm:none', 'x:1')); out.other = await C.storeRefusal(k('x:1', 'cvp:1')); out.keyOnly = await C.storeRefusal(k('bm:k'));`;
  wipe(); seed([srv('a', 'A#1'), srv('k', '', { keyRef: `k_${'1'.repeat(12)}` })]); let r = run(ask); assert.deepEqual([r.all, r.other, r.keyOnly], [null, null, null]);
  for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(3000)); r = run(ask); assert.equal(r.all.n, 1); assert.match(r.all.reason, /키볼트 저장소/); assert.deepEqual([r.other, r.keyOnly], [null, null]);
  r = run(`const rf = fs.readFileSync; fs.readFileSync = function (f, ...a) { if (String(f) === REG) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return rf.call(this, f, ...a); }; ${ask}`); assert.match(r.all.reason, /등록부를 읽지 못/);
  // 여섯 번째 반증 R4 — 손상돼 빈 목록으로 시작한 등록부(쓰기는 된다): ‘저장한 서버 없음’ 이 아니라 거절이고, 저장 계정 갱신도 실패로 남긴다
  for (const f of ['keyvault.db', 'keyvault.db-wal', 'keyvault.db-shm']) fs.rmSync(at(f), { force: true }); const keep = fs.readFileSync(REG); fs.writeFileSync(REG, keep.subarray(0, 120)); r = run(`${ask} out.up = await C.syncStored(at('bm:a'), 'root', 'N#1'); out.wr = R.registryWriteRefusal();`);
  assert.equal(r.wr, null, '전제 — 쓰기 거절은 아니다'); assert.equal(r.all.code, 'registry-unreadable'); assert.equal(r.up.failed[0].code, 'registry-unreadable'); fs.writeFileSync(REG, keep); for (const f of fs.readdirSync(path.dirname(REG))) if (f.startsWith('bm-storage.json.corrupt')) fs.rmSync(at(f));
});

test('S8 · S10 되살린 값이 있어도 — 저장 방식을 못 읽는 동안의 삭제 · 수집 주기 저장은 된다 · 등록부 파일을 고쳤으면 콘솔과 감사에 남는다(값 없음)', () => {
  wipe(); seed([srv('a', 'A#1'), srv('b', 'B#1'), srv('c', 'C#1')]); const breakA = () => { const j = readReg(); j.servers[0].password = bust(j.servers[0].password); fs.writeFileSync(REG, JSON.stringify(j)); return j.servers[0].password; };
  breakA(); fs.rmSync(at('audit.ndjson'), { force: true }); let r = run('out.eff = eff();'); assert.equal(r.eff.a, 'A#1'); assert.ok(r.logs.some((l) => /키볼트의 값으로 고쳐 썼습니다/.test(l))); const a = audits().filter((x) => x.action === '키볼트 · 등록부 고침'); assert.equal(a.length, 1); assert.match(a[0].detail, /1건.*srv-a/); assert.doesNotMatch(JSON.stringify(a), /A#1/);
  assert.equal(run('out.pw = SV.openSecret(JSON.parse(fs.readFileSync(REG, "utf8")).servers[0].password);').pw, 'A#1');
  const bad = breakA(); for (const f of POL) fs.writeFileSync(at(f), '{bad'); r = run("out.eff = eff(); out.set = tryIt(() => R.saveBmSettings({ intervalMinutes: 30 })); out.del = tryIt(() => R.removeBmServer('b')); out.neu = save('c', { password: 'New#c' });");
  assert.deepEqual(r.eff, { a: 'A#1', b: 'B#1', c: 'C#1' }); assert.deepEqual([r.set, r.del, r.neu], ['ok', 'ok', 'SECRETS_POLICY_UNAVAILABLE']); assert.equal(readReg().servers[0].password, bad, '원래 암호문을 지킨다');
});

test('S11 틀린 키 — 등록부에 평문으로 있던 값은 키의 근거가 아니다(원래 암호문을 덮지 않는다)', () => {
  wipe(); run(`seal(${JSON.stringify(['a', 'b'].map((x) => srv(x, `${x}#1`)))});`); const j = readReg(); j.servers.push(srv('p', 'P#1')); fs.writeFileSync(REG, JSON.stringify(j)); const was = sealedOf().slice(0, 2); setKey('B');
  const r = run("out.eff = eff(); out.other = R.bmVaultStatus().otherKey; out.set = save('a', { password: 'X#1' });"); assert.deepEqual(r.eff, { a: 'vault-value-lost', b: 'vault-value-lost', p: 'P#1' }); assert.equal(r.other, true); assert.equal(r.set, 'key-changed'); assert.deepEqual(sealedOf().slice(0, 2), was);
  setKey('A'); assert.deepEqual(run('out.eff = eff();').eff, { a: 'a#1', b: 'b#1', p: 'P#1' });
});

test('열쇠 판정 표 — 근거의 순서와 경계', () => {
  const J = (o) => OWN.isOtherKey({ wide: () => ({ opened: 0, lost: 9 }), ...o }); const none = { check: 'none' }; const other = { check: 'other' };
  assert.equal(J({ ...other, opened: 0, lost: 0 }), false, '못 푼 것이 없으면 묻지 않는다'); assert.equal(J({ check: 'same', opened: 0, lost: 5 }), false);
  assert.equal(J({ ...other, opened: 2, lost: 1 }), false); assert.equal(J({ ...other, opened: 1, lost: 1 }), true); assert.equal(J({ ...none, opened: 1, lost: 5 }), false); assert.equal(J({ ...none, opened: 0, lost: 1 }), true);
  assert.equal(J({ ...other, opened: 1, lost: 0, rest: { opened: 0, lost: 9 } }), false, '등록된 서버가 다 열리면 남은 줄은 찌꺼기'); assert.equal(J({ ...other, opened: 1, lost: 1, rest: { opened: 2, lost: 0 } }), false); assert.equal(J({ ...other, opened: 0, lost: 0, rest: { opened: 0, lost: 1 } }), true);
  const W = (o, l) => ({ wide: () => ({ opened: o, lost: l }) }); assert.equal(J({ ...other, opened: 0, lost: 2, ...W(3, 2) }), false); assert.equal(J({ ...other, opened: 0, lost: 2, ...W(2, 2) }), true, '확인 값이 다르면 반반은 근거가 아니다'); assert.equal(J({ ...none, opened: 0, lost: 1, ...W(1, 1) }), false); assert.equal(J({ ...none, opened: 0, lost: 2, ...W(1, 2) }), true); assert.equal(J({ ...none, opened: 0, lost: 1, ...W(0, 0) }), true);
  assert.equal(J({ ...none, opened: 0, lost: 1, rest: { opened: 1, lost: 1 } }), false, '확인 값이 없으면 목록에 없는 줄 하나라도 열리면 같은 키다');
  let asked = 0; OWN.isOtherKey({ check: 'other', opened: 2, lost: 1, wide: () => { asked += 1; return { opened: 0, lost: 0 }; } }); assert.equal(asked, 0, '가까운 근거로 정해지면 파일을 읽지 않는다');
  process.env.SECRETS_KEY_LOST = 'true'; try { assert.equal(J({ ...other, opened: 0, lost: 5 }), false); } finally { delete process.env.SECRETS_KEY_LOST; }
});

test('R6 화면은 저장이 쓰는 판정을 그대로 말한다 — 자기 비밀번호가 하나도 없는 포탈도 새 비밀번호를 받지 못하면 까닭을 싣고, 공통 계정(직접 고른 것 · 법인 지정으로 물려받은 것)을 못 풀어 붙지 못하는 서버를 센다', () => {
  wipe(); const clean = () => { for (const f of ['ssh-keys.json', 'ssh-access-state.json']) fs.rmSync(at(f), { force: true }); }; clean();
  const view = `const KV = await import(${u('../src/keyvault/index.js')}); const { bm } = KV.buildKeyVaultView(); Object.assign(out, { mode: bm.mode, blocked: bm.blockedAuth, lostBlocked: bm.lostBlocked, issue: bm.writeIssue });`;
  const r = run(`const KS = await import(${u('../src/bmusage/onboard/keyStore.js')}); const ST = await import(${u('../src/sshaccess/state.js')}); const acc = KS.saveAccount({ name: 'kr-ops', kind: 'os', corp: '', username: 'ops', password: 'Shared#1' }, { by: 'a' }).account.id;
    const add = (name, over) => R.saveBmServer({ name, host: '10.7.3.' + name.length, port: 22, username: 'root', mounts: ['/'], vcenterId: 'vc1', ...over }).server.id; const one = add('a', {}); R.setBmServerCredRef(one, acc); out.asg = ST.setAssign('vc2', 'all', { account: acc, auth: '' }, { by: 'a' }).ok; out.inh = R.setBmServerInherit(add('bb', { vcenterId: 'vc2' }), true, { by: 'a' }).ok; add('ccc', {}); add('dddd', { vcenterId: 'vc2' }); ${view}`);
  assert.deepEqual([r.asg, r.inh], [true, true], '전제'); assert.deepEqual([r.mode, r.blocked, r.issue], ['on', 0, null], '자격이 아예 없는 서버는 여기 세지 않는다(‘계정 없음’ 칸)');
  setKey(''); const no = run(view); assert.deepEqual([no.mode, no.blocked, no.lostBlocked], ['on', 2, 0], '직접 고른 서버 · 물려받은 서버 둘 — 승인 대기 · 자격 없는 서버는 아니다'); assert.equal(no.issue.code, 'SECRETS_KEY_MISSING'); assert.match(no.issue.reason, /^자격증명 암호화 키를 쓸 수 없습니다/); assert.doesNotMatch(no.issue.reason, /저장하지 않았습니다/);
  setKey('B'); assert.equal(run(view).blocked, 2);
  // 법인 지정을 거두면 물려받던 서버는 ‘계정 없음’ 이다 — 못 푸는 계정 때문에 막힌 서버로 세지 않는다
  setKey('A'); const gone = run(`const ST = await import(${u('../src/sshaccess/state.js')}); out.off = ST.setAssign('vc2', 'all', null, { by: 'a' }).ok; ${view}`); assert.deepEqual([gone.off, gone.blocked], [true, 0]);
  clean();
});

test('R6 등록부 파일에 아직 적지 못한 되살린 값이 있는데 저장소가 손상되면 — 접속은 메모리의 값으로 이어지고, 재시작 없이 파일을 옮기면 그 값으로 다시 만든다(화면은 재시작하지 말라고 한다 — 재료는 pending + fileSealed)', () => {
  wipe(); seed([srv('a', 'A#1'), srv('b', 'B#1')]); const j = readReg(); j.servers[0].password = bust(j.servers[0].password); fs.writeFileSync(REG, JSON.stringify(j));
  const r = run(`const KV = await import(${u('../src/keyvault/index.js')}); const K = await import(${u('../src/keyvault/db.js')}); const mv = fs.renameSync; fs.renameSync = (x, y) => { if (y === REG) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); }; (await import('node:module')).syncBuiltinESMExports();
    out.eff = eff(); out.sealed = KV.buildKeyVaultView().bm.fileSealed; for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.rmSync(DB); fs.writeFileSync(DB, 'garbage'.repeat(3000)); out.bad = eff(); const b = KV.buildKeyVaultView().bm; out.st = [b.mode, b.pending?.code, b.fileSealed]; out.why = b.pending?.reason; mv(DB, DB + '.old'); const t = Date.now; Date.now = () => t() + 61000; out.after = eff(); out.st2 = R.bmVaultStatus().pending;`);
  assert.deepEqual([r.eff.a, r.sealed], ['A#1', 1]); assert.equal(r.bad.a, 'A#1'); assert.equal(r.st[0], 'on'); assert.ok(r.st[1], '아직 쓰지 못함'); assert.equal(r.st[2], 1); assert.match(r.why, /keyvault\.db.*옮기세요/); assert.deepEqual([r.after, r.st2], [{ a: 'A#1', b: 'B#1' }, null]); fs.rmSync(DB + '.old', { force: true }); assert.deepEqual(run('out.eff = eff();').eff, r.after, '다시 만든 저장소에 들어갔다 — 등록부 파일은 아직 깨진 암호문이어도');
});

test('설치 전체의 셈(sealedTally) — 같은 salt 의 값은 하나가 깨졌어도 다른 것으로 판정하고 · 값의 수로 세고 · 비밀 칸이 아닌 글자는 세지 않고 · 상한을 지킨다 · 30초 동안만 기억한다', () => {
  wipe(); const file = at('idrac.json'); const put = `const L = ['1', '2', '3'].map((n) => ({ id: 'i' + n, name: 'i', host: '10.1.1.' + n, username: 'root', password: 'I#' + n })); const J = JSON.parse(JSON.stringify(SV.sealSecretsDeep(L)));`;
  const r = run(`${put} J[0].name = J[1].password; J[0].password = J[0].password.slice(0, -6) + (J[0].password.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'); fs.writeFileSync(${JSON.stringify(file)}, JSON.stringify(J)); out.t = SV.sealedTally(); out.none = SV.sealedTally({ cap: 0 }); out.skip = SV.sealedTally({ skip: ['idrac.json'] });`);
  assert.deepEqual([r.t, r.none, r.skip], [{ opened: 3, lost: 0 }, { opened: 0, lost: 0 }, { opened: 0, lost: 0 }]);
  wipe(); setKey('Z'); run(`seal([${JSON.stringify(srv('a', 'Old#a'))}]);`); setKey('A');
  const w = run(`eff(); const ask = () => R.bmVaultWriteRefusal()?.code || null; out.a = ask(); ${put} fs.writeFileSync(${JSON.stringify(file)}, JSON.stringify(J)); out.b = ask(); const t = Date.now; Date.now = () => t() + 31000; out.c = ask();`); assert.deepEqual([w.a, w.b, w.c], ['key-changed', 'key-changed', null]);
  // 화면의 까닭은 지금의 말로 이어진다 — 가운데를 떼어 내던 판은 ‘새  원래 키를 되돌리고 …’ 처럼 끊겼다
  wipe(); setKey('Z'); run(`seal([${JSON.stringify(srv('a', 'Old#a'))}]);`); setKey('A'); const v = run(`const KV = await import(${u('../src/keyvault/index.js')}); eff(); out.i = KV.buildKeyVaultView().bm.writeIssue;`).i; assert.equal(v.code, 'key-changed'); assert.match(v.reason, /새 비밀번호를 저장하지 않습니다/); assert.doesNotMatch(v.reason, /않았습니다\. |저장하지 않았습니다| {2}/);
});

test('지운 서버의 기억 — 켜진 뒤에 넣은 서버도 평문인 동안 지우면 다시 켤 때 그 줄을 지운다 · 저장소를 못 읽는 동안의 기억에는 상한이 있다', () => {
  wipe(); seed([srv('a', 'A#1')]);
  const r = run(`const pol = (mode) => SV.saveSecretsPolicy({ mode, level: 1 }); eff(); out.id = R.saveBmServer({ name: 'x', host: '10.7.9.1', port: 22, username: 'root', password: 'X#1', mounts: ['/'] }).server.id; pol('plain'); eff(); R.removeBmServer(out.id); pol('encrypted'); out.eff = eff(); out.orph = R.bmVaultStatus().orphans;`);
  assert.deepEqual([r.eff, r.orph], [{ a: 'A#1' }, { n: 0, lost: 0 }]); assert.deepEqual(targets(), ['a']);
  for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(3000));
  assert.equal(run(`const O = await import(${u('../src/keyvault/own.js')}); const V = O.createOwnVault({ prefix: 'bm:', addrOf: () => 'x' }); V.ensure(Array.from({ length: 2100 }, (_, i) => ({ id: 's' + i, password: '' }))); out.n = V.dropList([]).length;`).n, 2000);
});

test('등록부도 저장소도 지금 키로 못 여는 서버 — 되살릴 값이 없으므로 ‘고쳐 썼다’ 고 적지 않고 원래 암호문을 그대로 둔다', () => {
  wipe(); seed([srv('a', 'A#1'), srv('b', 'B#1')]); const was = sealedOf(); setKey('C'); fs.rmSync(at('audit.ndjson'), { force: true });
  const r = run("out.eff = eff(); out.set = tryIt(() => R.saveBmSettings({ intervalMinutes: 30 })); out.sealed = R.bmVaultStatus().fileSealed;"); assert.deepEqual([r.eff, r.set, r.sealed], [{ a: 'vault-value-lost', b: 'vault-value-lost' }, 'ok', 0]);
  assert.deepEqual(sealedOf(), was); assert.equal(readReg().sealedWas, undefined); assert.equal(audits().filter((x) => x.action === '키볼트 · 등록부 고침').length, 0); assert.ok(!r.logs.some((l) => /고쳐 썼습니다|고치지 못했습니다/.test(l)), r.logs.join('\n'));
});

test('저장소의 틀 — 한 서버에 한 줄(기본 키) · 봉인 값과 접속처 표지는 비울 수 없다 · 이력 번호는 다시 쓰지 않는다 · 서버별 이력 색인', () => {
  wipe(); seed([srv('a', 'A#1')]); const d = new DatabaseSync(DB, { readOnly: true });
  try {
    const col = Object.fromEntries(d.prepare('PRAGMA table_info(own_cred)').all().map((c) => [c.name, [c.pk, c.notnull]])); assert.deepEqual([col.target[0], col.sealed[1], col.addr[1]], [1, 1, 1]);
    assert.match(d.prepare("SELECT sql FROM sqlite_master WHERE name = 'hist'").get().sql, /AUTOINCREMENT/); assert.match(d.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'hist'").get().sql, /\(target, ts\)/);
  } finally { d.close(); }
});

test('되돌려진 트랜잭션은 써진다는 증거가 아니다 — 커밋에서 실패한 저장소(디스크 가득)는 실제로 써질 때까지 새 비밀번호를 받지 않는다고 답한다', () => {
  wipe(); seed([srv('a', 'A#1')]);
  const r = run(`const K = await import(${u('../src/keyvault/db.js')}); eff(); out.pre = R.bmVaultWriteRefusal(); const db = K.openVaultDb().db; const tx = db.tx; let full = true;
    db.tx = (fn, o) => tx.call(db, () => { const x = fn(); if (full) throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); return x; }, o);
    out.save = save('new', { password: 'New#1' }); out.why = R.bmVaultWriteRefusal()?.code; out.again = R.bmVaultWriteRefusal()?.code; out.eff = eff(); full = false; out.post = R.bmVaultWriteRefusal(); out.ok = save('new', { password: 'New#1' });`);
  assert.deepEqual([r.pre, r.save, r.why, r.again, r.eff, r.post, r.ok], [null, 'keyvault-write-failed', 'keyvault-write-failed', 'keyvault-write-failed', { a: 'A#1' }, null, 'ok']);
});

test('실패한 일괄 저장이 목록을 되돌린 뒤에도 — 봉인을 연 값이라는 근거를 잃지 않는다(저장소를 다시 만들 때 맞는 키를 다른 키로 보지 않는다)', () => {
  wipe(); setKey('Z'); seed([srv('b', 'B#1'), srv('c', 'C#1')]); const lost = readReg().servers; wipe(); setKey('A'); seed([srv('a', 'A#1')]); const j = readReg(); j.servers = [...j.servers, ...lost]; fs.writeFileSync(REG, JSON.stringify(j));   // 다른 키로 봉인된 둘 + 지금 키로 열리는 하나
  for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'garbage'.repeat(3000));
  const r = run(`out.eff = eff(); out.batch = R.applyBmServerBatch([{ name: '', host: '' }]).ok; fs.rmSync(DB); const now = Date.now; Date.now = () => now() + 90000; out.eff2 = eff(); out.other = R.bmVaultStatus().otherKey; out.neu = save('new', { password: 'New#1' });`);
  assert.equal(r.eff.a, 'vault-unreadable'); assert.equal(r.batch, false); assert.deepEqual(r.eff2, { a: 'A#1', b: 'vault-value-lost', c: 'vault-value-lost' }); assert.deepEqual([r.other, r.neu], [false, 'ok']);
});

test('Y3 · Y4 일괄 변경의 iDRAC · 게스트 설정 · 엣지 배포 사본 — 키가 없거나 다른 키면 시작 전에 거절하고 저장도 하지 않는다(파일째 다시 써서 같은 파일의 못 연 비밀번호가 지워졌다) · 원래 키로는 그대로 열린다', () => {
  const files = ['idrac.json', 'gpu-guest.json', 'central-agent-gpu-guest.json']; const clean = () => { wipe(); for (const f of files) fs.rmSync(at(f), { force: true }); };
  const head = `const C = await import(${u('../src/pwrotate/credsync.js')}); const I = await import(${u('../src/idrac/registry.js')}); const G = await import(${u('../src/gpu/settings.js')}); const AG = await import(${u('../src/central/agentGpuGuestConfig.js')}); const OWN = await import(${u('../src/keyvault/own.js')});
    const dev = { key: 'idrac:i1', host: 'https://10.8.7.1', family: 'device', kind: 'idrac' }; const vm = { key: 'vm:vm-1', vcenterId: 'vcA', channel: 'guest', family: 'linux', host: '10.8.0.1', exec: 'local' }; const copy = { ...vm, key: 'vm:vm-2', vcenterId: 'vcE', exec: 'edge:e1' }; const all = { dev, vm, copy };
    const pre = async () => Object.fromEntries(await Promise.all(Object.entries(all).map(async ([k, r]) => [k, (await C.storeRefusal([r]))?.code || null])));
    const put = async (r, v) => { const s = await C.syncStored(r, 'root', v); C.flushGuestCopies(); return [s.updated, s.failed.map((x) => x.where + ':' + x.code)]; };
    const pws = () => ({ idrac: I.loadRegistry().map((x) => x.password), vm: G.loadGpuGuestSettings().vcenters?.vcA?.password, copy: AG.getAssignedGpuGuest('e1')?.vcenters?.vcE?.password });`;
  const seedAll = () => run(`${head} for (const n of [1, 2, 3]) I.addServer({ id: 'i' + n, name: 'i' + n, host: 'https://10.8.7.' + n, username: 'root', password: 'I#' + n }); G.saveGpuGuestSettings({ enabled: true, vcenters: { vcA: { username: 'root', password: 'G#1', vms: {} } } }); AG.setAssignedGpuGuest('e1', { enabled: true, vcenters: { vcE: { username: 'root', password: 'E#1' } } }); out.pre = await pre(); out.pws = pws();`);
  clean(); setKey('A'); const s = seedAll(); assert.deepEqual(s.pre, { dev: null, vm: null, copy: null }); assert.deepEqual(s.pws, { idrac: ['I#1', 'I#2', 'I#3'], vm: 'G#1', copy: 'E#1' }, '전제'); const raw = files.map((f) => fs.readFileSync(at(f), 'utf8'));
  const bad = `${head} out.pre = await pre(); out.put = { dev: await put(dev, 'N#1'), vm: await put(vm, 'N#1'), copy: await put(copy, 'N#1') }; out.why = (await C.storeRefusal([dev])).reason;`;
  for (const [key, code] of [['B', 'key-changed'], ['', 'SECRETS_KEY_MISSING']]) {
    setKey(key); const r = run(bad); assert.deepEqual(r.pre, { dev: code, vm: code, copy: code }, code); assert.deepEqual(r.put, { dev: [[], ['idrac:key-changed']], vm: [[], ['gpu-guest:key-changed']], copy: [[], ['gpu-guest-edge:key-changed']] }, code); assert.match(r.why, /원래 키|되돌리고 재시작/); assert.doesNotMatch(r.why, /[IGEN]#\d/);
    assert.deepEqual(files.map((f) => fs.readFileSync(at(f), 'utf8')), raw, '파일을 건드리지 않는다');
  }
  // 평문으로 바꾼 포탈도 봉인된 값이 남아 있고 키가 없으면 저장이 거절된다 — 장비를 바꾸기 전에 말한다
  setPolicyFile('plain'); setKey(''); { const r = run(bad); assert.deepEqual(r.pre, { dev: 'SECRETS_KEY_MISSING', vm: 'SECRETS_KEY_MISSING', copy: 'SECRETS_KEY_MISSING' }); assert.deepEqual(r.put.dev[0], []); } assert.deepEqual(files.map((f) => fs.readFileSync(at(f), 'utf8')), raw); setPolicyFile('encrypted');
  setKey('A'); const back = run(`${head} out.pre = await pre(); out.put = await put(dev, 'N#1'); out.pws = pws();`); assert.deepEqual([back.pre, back.put], [{ dev: null, vm: null, copy: null }, [['idrac'], []]]); assert.deepEqual(back.pws, { idrac: ['N#1', 'I#2', 'I#3'], vm: 'G#1', copy: 'E#1' });
  // 그 파일의 봉인이 다른 키의 것 하나뿐이고 나머지가 열리면(예전에 키를 잃은 흔적) 막지 않는다 · 다른 키로 한 건 저장된 뒤에도 못 여는 것이 더 많으면 막는다 · 키를 잃었다고 확정하면 받는다
  const mix = (keep) => { clean(); setKey('B'); run(`${head} for (const n of [1, 2, 3]) I.addServer({ id: 'i' + n, name: 'i' + n, host: 'https://10.8.7.' + n, username: 'root', password: 'I#' + n });`); const other = JSON.parse(fs.readFileSync(at('idrac.json'), 'utf8')); setKey('A'); fs.rmSync(at('idrac.json')); run(`${head} for (const n of [1, 2, 3]) I.addServer({ id: 'i' + n, name: 'i' + n, host: 'https://10.8.7.' + n, username: 'root', password: 'I#' + n });`); const mine = JSON.parse(fs.readFileSync(at('idrac.json'), 'utf8')); const list = (x) => (Array.isArray(x) ? x : x.servers); list(mine).forEach((x, i) => { if (!keep.includes(i)) x.password = list(other)[i].password; }); fs.writeFileSync(at('idrac.json'), JSON.stringify(mine)); };
  const one = (env) => run(`${head} out.code = OWN.fileSealRefusal('idrac.json', 'iDRAC 등록부')?.code || null;`, env).code; mix([0, 1]); assert.equal(one(), null); mix([0]); assert.equal(one(), 'key-changed'); assert.equal(one({ SECRETS_KEY_LOST: 'true' }), null);
  // 그 파일을 먼저 본다 — 이 파일이 지금 키로 많이 열리면, 다른 파일들에 못 여는 값이 더 많이 남아 있어도(예전에 키를 잃은 흔적) 막지 않는다
  mix([0, 1]); setKey('B'); run(`${head} G.saveGpuGuestSettings({ enabled: true, vcenters: Object.fromEntries([1, 2, 3, 4, 5].map((n) => ['vc' + n, { username: 'root', password: 'G#' + n, vms: {} }])) });`); setKey('A'); assert.deepEqual(run(`out.t = SV.sealedTally({ only: 'idrac.json' }); out.a = SV.sealedTally();`).a, { opened: 2, lost: 6 }, '전제'); assert.equal(one(), null);
  // 저장 방식을 못 읽으면 저장할 수 없다(평문으로 정한 포탈은 막지 않는다)
  mix([0, 1, 2]); assert.equal(one(), null, '전제'); for (const f of POL) fs.writeFileSync(at(f), '{ 손상'); assert.equal(one(), 'SECRETS_POLICY_UNAVAILABLE'); for (const f of fs.readdirSync(tmp)) if (/^secrets-policy.*corrupt/.test(f)) fs.rmSync(at(f), { force: true }); setPolicyFile('plain'); assert.equal(one(), null); setPolicyFile('encrypted');
  // 시작 전 판정은 언제나 새로 본다 — 방금 된다고 답한 것을 기억해 쓰면, 그 사이 되돌린 파일(옛 키의 것)에 장비를 바꾼 뒤에야 막힌다
  const now = fs.readFileSync(at('idrac.json'), 'utf8'); mix([]); const lost = fs.readFileSync(at('idrac.json'), 'utf8'); fs.writeFileSync(at('idrac.json'), now); const f = run(`${head} out.put = await put(dev, 'N#1'); fs.writeFileSync(${JSON.stringify(at('idrac.json'))}, ${JSON.stringify(lost)}); out.code = (await C.storeRefusal([dev]))?.code || null;`); assert.deepEqual([f.put, f.code], [[['idrac'], []], 'key-changed']); clean();
});
