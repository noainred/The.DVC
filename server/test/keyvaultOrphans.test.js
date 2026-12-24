// 키볼트 단계 2 — 등록부에 없는 서버의 비밀번호(고아 점검 E1): 포탈은 스스로 지우지 않고 보이기만 한다 · 사람이 고른 것만 지운다(own.js orphanList · dropOrphans, bmstor/registry.js 이음새).
//   라우트(소유자 · OTP · 감사)는 keyvaultScreen ⑦. 설계 docs/design/key-vault/README.md §11.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kvorph-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE;
const at = (f) => path.join(tmp, f); const REG = at('bm-storage.json'); const DB = at('keyvault.db'); const KEY = at('secrets-key');
const POL = ['secrets-policy.json', 'secrets-policy.trusted.json'];
const setPolicyFile = (mode) => { for (const f of POL) fs.writeFileSync(at(f), JSON.stringify({ mode, level: 1 })); };
setPolicyFile('encrypted'); fs.writeFileSync(KEY, 'A'.repeat(43), { mode: 0o600 });
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const u = (p) => JSON.stringify(new URL(p, import.meta.url).href);

const wipe = () => { for (const f of fs.readdirSync(tmp)) if (/^(bm-storage\.json|keyvault|idrac|secrets-|audit)/.test(f)) fs.rmSync(at(f), { force: true, recursive: true }); setPolicyFile('encrypted'); setKey('A'); };
const setKey = (c) => { fs.rmSync(KEY, { force: true }); if (c) fs.writeFileSync(KEY, c.repeat(43), { mode: 0o600 }); };
const srv = (id, password, extra = {}) => ({ id, name: `srv-${id}`, host: `10.7.0.${id.charCodeAt(0) % 200}`, port: 22, username: 'root', password, groups: [], mounts: ['/'], enabled: true, agent: '', ...extra });
const readReg = () => JSON.parse(fs.readFileSync(REG, 'utf8'));
const targets = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare('SELECT target FROM own_cred ORDER BY target').all().map((r) => r.target.slice(3)); } finally { d.close(); } };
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
    print('@@' + JSON.stringify({ ...out, logs }));`], { env: { ...process.env, CONFIG_DIR: tmp, ...env }, encoding: 'utf8' });
  return JSON.parse(r.split('@@')[1]);
}
const seed = (servers) => run(`seal(${JSON.stringify(servers)}); out.eff = eff();`);

/** 서버 셋을 옮긴 뒤 등록부 파일에서 b · c 를 뺀다(백업 복원 · 이전 판에서 지움과 같은 모양) — 저장소에만 남은 비밀번호 둘. */
const twoLeft = () => { wipe(); seed([srv('a', 'A#1'), srv('b', 'B#1'), srv('c', 'C#1')]); const r = readReg(); fs.writeFileSync(REG, JSON.stringify({ ...r, servers: r.servers.filter((s) => s.id === 'a') })); assert.deepEqual(targets(), ['a', 'b', 'c']); };
const hist = () => { const d = new DatabaseSync(DB, { readOnly: true }); try { return d.prepare("SELECT target, event FROM hist WHERE event = 'purged' ORDER BY target").all().map((r) => r.target); } finally { d.close(); } };

test('목록 — 비밀이 없다 · 고른 것만 지우고 이력에 남긴다 · 등록부에 있는 서버와 지금 접속에는 닿지 않는다', () => {
  twoLeft(); const r = run("out.eff = eff(); out.list = R.listBmVaultOrphans(); out.dry = R.dropBmVaultOrphans(['b'], { dryRun: true }); out.mid = R.listBmVaultOrphans().length; out.drop = R.dropBmVaultOrphans(['b', 'a', 'b', '없음']); out.st = R.bmVaultStatus().orphans; out.after = eff(); out.rest = R.listBmVaultOrphans().map((x) => x.id);");
  assert.deepEqual(r.list.map((x) => [x.id, x.lost, Object.keys(x).join()]), [['b', false, 'id,addr,at,lost'], ['c', false, 'id,addr,at,lost']]); assert.match(r.list[0].addr, /^10\.7\.0\.98:22\|root$/); assert.ok(!JSON.stringify(r).includes('B#1') && !JSON.stringify(r).includes('kv1$'), '값도 암호문도 싣지 않는다');
  assert.deepEqual([r.dry.ok, r.dry.removed, r.mid], [true, 1, 2], '판정만 — 지우지 않는다'); assert.deepEqual(r.drop, { ok: true, removed: 1, kept: 2, left: { n: 1, lost: 0 } }); assert.deepEqual([r.st, r.rest, r.after], [{ n: 1, lost: 0 }, ['c'], { a: 'A#1' }]);
  assert.deepEqual([targets(), hist()], [['a', 'c'], ['bm:b']]); assert.deepEqual(run('out.rest = R.listBmVaultOrphans().map((x) => x.id); out.eff = eff();').rest, ['c'], '재시작해도 그대로');
});

test('원래 키를 되돌리면 열릴 값은 지우지 않는다 — 키가 다르다고 판정된 동안은 거절 · 키 분실을 선언하면 지울 수 있다', () => {
  twoLeft(); setKey('Z'); let r = run("out.eff = eff(); out.other = R.bmVaultStatus().otherKey; out.list = R.listBmVaultOrphans(); out.drop = R.dropBmVaultOrphans(['b']);"); assert.deepEqual([r.other, r.list.map((x) => x.lost), r.drop.code, r.drop.status], [true, [true, true], 'key-changed', 409]); assert.deepEqual(targets(), ['a', 'b', 'c']);
  setKey('A'); r = run("out.eff = eff(); out.list = R.listBmVaultOrphans().map((x) => x.lost);"); assert.deepEqual([r.eff, r.list], [{ a: 'A#1' }, [false, false]], '원래 키면 그대로 이어진다');
  setKey('Z'); r = run("out.eff = eff(); out.drop = R.dropBmVaultOrphans(['b', 'c']);", { SECRETS_KEY_LOST: 'true' }); assert.deepEqual([r.drop.ok, r.drop.removed], [true, 2], JSON.stringify(r.drop)); assert.deepEqual(targets(), ['a']);
});

test('무엇이 ‘없는 서버’ 인지 모르면 — 등록부 손상 · 저장소 손상 · 저장 방식을 못 읽음 — 목록은 null, 지우기는 503 · 아무것도 지워지지 않는다', () => {
  twoLeft(); const good = fs.readFileSync(REG); fs.writeFileSync(REG, '{깨짐'); let r = run("out.list = R.listBmVaultOrphans(); out.drop = R.dropBmVaultOrphans(['a', 'b']);"); assert.deepEqual([r.list, r.drop.code, r.drop.status], [null, 'registry-unreadable', 503]); assert.deepEqual(targets(), ['a', 'b', 'c'], '손상으로 빈 등록부를 보고 지금 서버의 비밀번호를 지우지 않는다');
  for (const f of fs.readdirSync(tmp)) if (f.startsWith('bm-storage.json.')) fs.rmSync(at(f)); fs.writeFileSync(REG, good); const db = fs.readFileSync(DB); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, 'x'.repeat(8192));
  r = run("eff(); out.list = R.listBmVaultOrphans(); out.drop = R.dropBmVaultOrphans(['b']);"); assert.deepEqual([r.list, r.drop.code, r.drop.status], [null, 'keyvault-unreadable', 503]); fs.writeFileSync(DB, db); assert.deepEqual(targets(), ['a', 'b', 'c']);
});

test('저장 방식이 평문이면 목록이 없고 지우지 않는다 · 저장소를 아직 만들지 않았으면 빈 목록', () => {
  twoLeft(); setPolicyFile('plain'); let r = run("eff(); out.list = R.listBmVaultOrphans(); out.drop = R.dropBmVaultOrphans(['b']);"); assert.deepEqual([r.list, r.drop.code], [[], 'keyvault-off']); assert.equal(targets().length, 3);
  wipe(); r = run("out.list = R.listBmVaultOrphans(); out.drop = R.dropBmVaultOrphans(['b']);"); assert.deepEqual([r.list, r.drop.ok], [[], false]);
});

test('그 사이 돌아온 서버는 지우지 않는다 · 이 포탈이 방금 지운 서버의 줄은 고아가 아니다 · 다른 프로그램이 잠가 두면 지우지 않고 말한다', () => {
  twoLeft(); let r = run("eff(); out.first = R.listBmVaultOrphans().map((x) => x.id); const back = JSON.parse(fs.readFileSync(REG, 'utf8')); R.saveBmServer({ name: 'n1', host: '10.7.0.77', port: 22, username: 'root', mounts: ['/'], password: 'N#1' }); const id = R.listBmServersRaw().at(-1).id; out.id = id; R.removeBmServer(id); out.list = R.listBmVaultOrphans().map((x) => x.id); out.drop = R.dropBmVaultOrphans([id]);");
  assert.deepEqual([r.first, r.list, r.drop.code], [['b', 'c'], ['b', 'c'], 'not-found']);
  r = run("eff(); const { DatabaseSync } = await import('node:sqlite'); const x = new DatabaseSync(DB); x.exec('BEGIN IMMEDIATE'); out.drop = R.dropBmVaultOrphans(['b']); x.exec('ROLLBACK'); x.close(); out.again = R.dropBmVaultOrphans(['b']);"); assert.deepEqual([r.drop.ok, r.drop.status, r.again.ok], [false, 503, true], JSON.stringify(r.drop)); assert.deepEqual(targets(), ['a', 'c']);
});

test('출처 — 직접 입력 · 일괄 변경 · 가져오기를 가려 적고 재시작 뒤에도 남는다 · 이름만 고친 저장과 모르는 출처는 바꾸지 않는다', () => {
  wipe();
  const a = run(`
    const mk = (name, host, opt) => R.saveBmServer({ name, host, port: 22, username: 'root', password: 'pw-' + name, mounts: ['/'] }, opt).server.id;
    const ids = [mk('a', '10.7.1.1'), mk('b', '10.7.1.2', { src: 'rotate' }), mk('c', '10.7.1.3', { src: 'import' }), mk('d', '10.7.1.4', { src: '아무거나' })];
    out.src = ids.map((id) => R.bmOwnPwAge(id).src);
    R.saveBmServer({ id: ids[1], name: 'b2', host: '10.7.1.2', port: 22, username: 'root', mounts: ['/'] });
    out.renamed = R.bmOwnPwAge(ids[1]).src;
    R.saveBmServer({ id: ids[1], name: 'b2', host: '10.7.1.2', port: 22, username: 'root', password: 'new-b', mounts: ['/'] });
    out.typed = R.bmOwnPwAge(ids[1]).src; out.ids = ids;`);
  assert.deepEqual(a.src, ['set', 'rotate', 'import', 'set']);
  assert.equal(a.renamed, 'rotate', '비밀번호가 그대로면 출처도 그대로'); assert.equal(a.typed, 'set', '사람이 새로 넣으면 직접 입력');
  const b = run(`out.src = ${JSON.stringify(a.ids)}.map((id) => R.bmOwnPwAge(id).src);`);
  assert.deepEqual(b.src, ['set', 'set', 'import', 'set'], '재시작 뒤에도 저장소에 적힌 대로');
});
