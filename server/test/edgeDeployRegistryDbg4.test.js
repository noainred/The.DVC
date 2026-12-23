/**
 * 디버깅 4회차(반증 EXTRA-3 — 재현) — 엣지 재배포의 'GPU 게스트 수집 자동 구성' 이 도는 포탈의 설정 파일 두 개(vcenters.json · gpu-guest.json)를 쓰는 방법.
 *  ① SFTP 로 **제자리에** 썼다 → 응답이 늦은 곳에서 약 1.6초 동안 0바이트 · 그 틈에 포탈이 읽으면 손상으로 보고 원본을 .corrupt.* 로 옮겨 등록부가 사라졌다(12회 중 2회) — 배포는 성공으로 보고.
 *  ② 기존 파일을 **못 읽거나 형식이 깨졌으면** 빈 값으로 보고 이 vCenter 하나만 써서 나머지 등록 · 게스트 계정을 지웠다.
 *  진짜 withSsh(ssh2) + 응답을 늦추는 SFTP 서버(진짜 파일을 연다)로 돌리고, 쓰는 동안 다른 쪽이 계속 읽는다.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import ssh2 from 'ssh2';
import { stripComments } from './_stripComments.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-deploy-reg-'));
Object.assign(process.env, { CONFIG_DIR: path.join(DIR, 'cfg'), DATA_SOURCE: 'live', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' });
fs.mkdirSync(process.env.CONFIG_DIR);
const { withSsh } = await import('../src/proxy/sshExec.js');
const { _writeGpuGuestConfigForTest: apply } = await import('../src/agent/deploy.js');

const HOST_KEY = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' });
const SF = ssh2.utils.sftp; const OK = SF.STATUS_CODE.OK;
const RTT = 25;                      // 응답마다 늦춘다 — 제자리 쓰기면 0바이트 구간이 여러 왕복이다
const denied = new Set();            // 권한 거부로 답할 경로
let srv; let port;
before(async () => {
  const later = (fn) => setTimeout(fn, RTT);
  const failOf = (e) => (e.code === 'ENOENT' ? SF.STATUS_CODE.NO_SUCH_FILE : SF.STATUS_CODE.FAILURE);
  srv = new ssh2.Server({ hostKeys: [HOST_KEY] }, (c) => {
    c.on('authentication', (x) => (x.method === 'password' ? x.accept() : x.reject(['password'])));
    c.on('error', () => {});
    c.on('ready', () => c.on('session', (accept) => {
      const s = accept();
      s.on('exec', (acc, _r, info) => { const ch = acc(); execFile('bash', ['-c', info.command], (err, so, se) => { ch.write(so); ch.stderr.write(se); ch.exit(err ? (err.code || 1) : 0); ch.end(); }); });
      s.on('sftp', (acc) => {
        const f = acc(); const fds = new Map(); let h = 0;
        const guard = (id, name, run) => { if (denied.has(name)) { later(() => f.status(id, SF.STATUS_CODE.PERMISSION_DENIED)); return; } try { run(); } catch (e) { later(() => f.status(id, failOf(e))); } };
        f.on('OPEN', (id, name, flags, attrs) => guard(id, name, () => { const fd = fs.openSync(name, SF.flagsToString(flags), attrs?.mode ?? 0o644); const b = Buffer.from(String(++h)); fds.set(String(b), fd); later(() => f.handle(id, b)); }));
        for (const ev of ['STAT', 'LSTAT']) f.on(ev, (id, name) => guard(id, name, () => { const st = fs.statSync(name); later(() => f.attrs(id, { mode: st.mode, uid: st.uid, gid: st.gid, size: st.size, atime: 0, mtime: 0 })); }));
        f.on('READ', (id, hb, off, len) => { const b = Buffer.alloc(len); const n = fs.readSync(fds.get(String(hb)), b, 0, len, off); later(() => (n ? f.data(id, b.subarray(0, n)) : f.status(id, SF.STATUS_CODE.EOF))); });
        f.on('WRITE', (id, hb, off, data) => later(() => { fs.writeSync(fds.get(String(hb)), data, 0, data.length, off); f.status(id, OK); }));
        for (const ev of ['FSETSTAT', 'SETSTAT']) f.on(ev, (id) => f.status(id, OK));
        f.on('CLOSE', (id, hb) => { const fd = fds.get(String(hb)); if (fd != null) { fs.closeSync(fd); fds.delete(String(hb)); } later(() => f.status(id, OK)); });
      });
    }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); port = srv.address().port;
});

const ME = `${process.getuid()}:${process.getgid()}`;
const G = { vcenterId: 'vc-2', vcenterName: 'B', vcenterHost: 'b.example', vcenterUser: 'u2', vcenterPass: 'new-pw', guestUser: 'root', guestPass: 'gp2' };
const REG = { vcenters: [{ id: 'vc-1', name: 'A', host: 'https://a.example', username: 'u1', password: 'pw1' }, { id: 'vc-2', name: 'old', host: 'https://old.example', username: 'x', password: 'y', region: 'EU' }] };
const GPU = { enabled: false, pollIntervalMs: 90_000, vcenters: { 'vc-1': { enabled: true, username: 'g1', password: 'gp1', vms: {} }, 'vc-2': { enabled: false, vms: { 'vm-9': { username: 'solo' } } } } };
let seq = 0;
const place = (files = {}) => {
  const d = path.join(DIR, `edge-${++seq}`); fs.mkdirSync(d);
  for (const [n, v] of Object.entries(files)) fs.writeFileSync(path.join(d, n), typeof v === 'string' ? v : JSON.stringify(v), { mode: 0o600 });
  return d;
};
/** 재배포 한 번 — 그동안 포탈처럼 두 파일을 계속 읽어 깨진 순간을 센다. */
async function redeploy(dir, { owner = ME, g = G } = {}) {
  const names = ['vcenters.json', 'gpu-guest.json'].filter((n) => fs.existsSync(path.join(dir, n)));
  let on = true; let broken = 0; let reads = 0;
  const watcher = (async () => {
    while (on) {
      for (const n of names) { reads += 1; try { JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch { broken += 1; } }
      await new Promise((r) => setTimeout(r, 2));
    }
  })();
  const out = await withSsh({ host: '127.0.0.1', port, username: 'root', password: 'pw' }, async (api) => {
    try { return { r: await apply(api, g, { dir, owner }) }; } catch (e) { return { r: { ok: false, reason: e.message } }; }   // 배포 본문(deployAgent)과 같은 처리
  });
  on = false; await watcher;
  return { ...out.r, broken, reads };
}
const read = (dir, n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
const extra = (dir) => fs.readdirSync(dir).filter((n) => !['vcenters.json', 'gpu-guest.json'].includes(n));

test('재배포하는 동안 포탈이 읽는 두 파일은 한순간도 비거나 잘리지 않는다 · 다른 vCenter 의 등록과 게스트 계정은 그대로 · 0600 · 임시 파일을 남기지 않는다', async () => {
  const dir = place({ 'vcenters.json': REG, 'gpu-guest.json': GPU });
  const r = await redeploy(dir);
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.reads > 50, `읽은 횟수 ${r.reads} — 감시가 돌지 않았다`);
  assert.equal(r.broken, 0, `${r.reads}번 읽는 동안 깨진 순간 ${r.broken}번`);
  const vcs = read(dir, 'vcenters.json').vcenters;
  assert.deepEqual(vcs[0], REG.vcenters[0], '다른 vCenter 는 그대로');
  assert.deepEqual(vcs[1], { id: 'vc-2', name: 'B', host: 'https://b.example', username: 'u2', password: 'new-pw', region: 'EU', enabled: true });
  const gg = read(dir, 'gpu-guest.json');
  assert.deepEqual([gg.enabled, gg.pollIntervalMs, gg.vcenters['vc-1']], [true, 90_000, GPU.vcenters['vc-1']]);
  assert.deepEqual(gg.vcenters['vc-2'], { enabled: true, username: 'root', password: 'gp2', vms: { 'vm-9': { username: 'solo' } } });
  for (const n of ['vcenters.json', 'gpu-guest.json']) assert.equal(fs.statSync(path.join(dir, n)).mode & 0o777, 0o600, n);
  assert.deepEqual(extra(dir), []);
});

test('처음 구성(파일 없음 · 빈 파일)이면 새로 만든다', async () => {
  for (const files of [{}, { 'vcenters.json': '', 'gpu-guest.json': '  \n' }]) {
    const dir = place(files);
    const r = await redeploy(dir);
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(read(dir, 'vcenters.json').vcenters.map((v) => v.id), ['vc-2']);
    assert.deepEqual(Object.keys(read(dir, 'gpu-guest.json').vcenters), ['vc-2']);
    assert.deepEqual(extra(dir), []);
  }
});

test('기존 파일을 못 읽거나 형식이 깨졌으면 어느 파일도 바꾸지 않고 사유를 말한다(이 vCenter 하나로 덮어 나머지를 지우지 않는다)', async () => {
  const cases = [
    ['등록부가 깨짐', { 'vcenters.json': '{"vcenters":[{"id":"vc-1","password":"hunter2', 'gpu-guest.json': GPU }, /vcenters\.json 형식이 깨져/],
    ['등록부에 목록이 없음', { 'vcenters.json': '{}', 'gpu-guest.json': GPU }, /vcenters\.json 형식이 깨져/],
    ['등록부가 배열', { 'vcenters.json': '[]', 'gpu-guest.json': GPU }, /vcenters\.json 형식이 깨져/],
    ['게스트 설정이 깨짐', { 'vcenters.json': REG, 'gpu-guest.json': '{"vcenters":{"vc-1":{"password":"hunter2' }, /gpu-guest\.json 형식이 깨져/],
    ['게스트 설정의 vcenters 가 배열', { 'vcenters.json': REG, 'gpu-guest.json': { vcenters: [] } }, /gpu-guest\.json 형식이 깨져/],
  ];
  for (const [name, files, why] of cases) {
    const dir = place(files);
    const before = ['vcenters.json', 'gpu-guest.json'].map((n) => fs.readFileSync(path.join(dir, n), 'utf8'));
    const r = await redeploy(dir);
    assert.equal(r.ok, false, name);
    assert.match(r.reason, why, name);
    assert.doesNotMatch(r.reason, /hunter2|undefined/, `${name}: 파일 조각을 싣지 않는다`);
    assert.deepEqual(['vcenters.json', 'gpu-guest.json'].map((n) => fs.readFileSync(path.join(dir, n), 'utf8')), before, name);
    assert.deepEqual(extra(dir), [], name);
  }
  // 읽기 거부(권한 · 디스크) — '없음' 으로 보지 않는다
  const dir = place({ 'vcenters.json': REG, 'gpu-guest.json': GPU });
  denied.add(path.join(dir, 'vcenters.json'));
  try {
    const r = await redeploy(dir);
    assert.equal(r.ok, false);
    assert.match(r.reason, /vcenters\.json 을 읽지 못해 바꾸지 않았습니다/);
    assert.equal(read(dir, 'vcenters.json').vcenters.length, 2);
    assert.deepEqual(read(dir, 'gpu-guest.json'), GPU);
  } finally { denied.clear(); }
});

test('소유자를 바꾸지 못하면 바꿔 끼우지 않는다(포탈이 읽지 못하는 파일이 되지 않게) · 임시 파일은 지운다', async () => {
  const dir = place({ 'vcenters.json': REG, 'gpu-guest.json': GPU });
  const r = await redeploy(dir, { owner: 'no-such-user-dbg4:no-such-group-dbg4' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /vcenters\.json 을 바꾸지 못했습니다\(예전 파일 그대로\)/);
  assert.deepEqual(read(dir, 'vcenters.json'), REG);
  assert.deepEqual(read(dir, 'gpu-guest.json'), GPU);
  assert.deepEqual(extra(dir), []);
  assert.equal(r.broken, 0);
});

test('배포 코드가 도는 포탈의 설정 JSON 을 제자리에 쓰는 곳이 없다(소스)', () => {
  const src = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
  for (const rel of ['agent/deploy.js', 'rma/deploy.js']) {
    const body = stripComments(fs.readFileSync(path.join(src, rel), 'utf8'));
    assert.doesNotMatch(body, /writeFile\([^)]*\.json[`'"]/, rel);
  }
  const body = stripComments(fs.readFileSync(path.join(src, 'agent/deploy.js'), 'utf8'));
  assert.equal((body.match(/await replaceConfigFile\(/g) || []).length, 2, '두 파일 모두 바꿔 끼우기');
  assert.match(body, /writeGpuGuestConfig\(\{ exec, readFile, writeFile \}, target\.gpuGuest\)/, '배포는 기본 폴더 · 소유자로 부른다');
  assert.match(body, /dir = '\/etc\/vmware-portal', owner = 'vmportal:vmportal'/);
});

after(() => { try { srv?.close(); } catch { /* 이미 닫힘 */ } try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
