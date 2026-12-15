/**
 * 로컬 수집 프로세스 R3-B(설계 docs/design/cpu-stability — 사용자 선택 2026-12-16) 회귀.
 *  - 대상 디렉터리는 env 하나 · 표지(LOCAL_COLLECTOR=1) · 심볼릭 링크 거부
 *  - 넘기기: 수집 프로세스 파일 먼저 → 중앙 site / 되돌리기: 중앙 direct 먼저 → 파일에서 뺀다
 *  - 손상 파일은 덮어쓰지 않고 중앙도 바꾸지 않는다 · 모르는 id 거부
 *  - 중앙이 암호화 정책이면 파일도 암호문 · 봉인 키 · 정책 사본이 같은 내용
 *  - 버전 따라가기(같은 '다른 버전' 두 번 연속) · LOCAL_COLLECTOR 설정(루프백 · 업그레이드 끔) · 루프백 리슨
 *  - 패키징: 수집 유닛은 자기 디렉터리만 쓰고, 중앙 유닛은 수집 디렉터리에 쓸 수 있다 · 스크립트 문법
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lc2915-'));
const central = path.join(root, 'etc');
fs.mkdirSync(central);
process.env.CONFIG_DIR = central;
const COL = `${central}-collector`;

const reg = await import('../src/vcenter/registry.js');
const lc = await import('../src/localCollector/assign.js');
const vault = await import('../src/security/secretVault.js');
const { createVersionFollower, readDiskVersion } = await import('../src/upgrade/followAppVersion.js');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');

const mkCollector = (marker = 'LOCAL_COLLECTOR=1') => {
  fs.rmSync(COL, { recursive: true, force: true });
  fs.mkdirSync(COL);
  fs.writeFileSync(path.join(COL, 'portal.env'), `${marker}\nAGENT_NAME=local-collector\nPORT=4100\n`);
};
const colFile = () => JSON.parse(fs.readFileSync(path.join(COL, 'vcenters.json'), 'utf8')).vcenters;
const mode = (id) => reg.loadRegistry().find((v) => v.id === id)?.collectMode;

test('준비 — 중앙 등록부에 vCenter 둘', () => {
  for (const id of ['vc-a', 'vc-b']) {
    const r = reg.addVcenter({ id, name: id, host: `https://${id}.corp`, username: 'svc', password: `pw-${id}` });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  assert.equal(mode('vc-a'), 'direct');
});

test('디렉터리 상태 — 없음 · 표지 없음 · 심볼릭 링크는 쓰지 않는다', () => {
  fs.rmSync(COL, { recursive: true, force: true });
  assert.equal(lc.collectorDirState().ok, false);
  assert.equal(lc.setLocalCollectorVcenters(['vc-a']).status, 409);
  mkCollector('# nothing');
  assert.match(lc.collectorDirState().reason, /표지/);
  fs.rmSync(COL, { recursive: true, force: true });
  const real = path.join(root, 'elsewhere'); fs.mkdirSync(real, { recursive: true });
  fs.writeFileSync(path.join(real, 'portal.env'), 'LOCAL_COLLECTOR=1\n');
  fs.symlinkSync(real, COL);
  assert.match(lc.collectorDirState().reason, /심볼릭/);
  assert.ok(!lc.collectorDirState().reason.includes(root), '사유 글에 설정 폴더 경로를 싣지 않는다');
  assert.equal(lc.setLocalCollectorVcenters(['vc-a']).status, 409);
  assert.equal(fs.existsSync(path.join(real, 'vcenters.json')), false);
  fs.unlinkSync(COL);
  mkCollector();
  const st = lc.collectorDirState();
  assert.deepEqual({ ok: st.ok, agent: st.agent, port: st.port }, { ok: true, agent: 'local-collector', port: 4100 });
});

test('넘기기 · 되돌리기 — 파일에는 직접 수집으로, 중앙은 site · 되돌리면 중앙 direct 와 파일에서 빠짐', () => {
  mkCollector();
  const r = lc.setLocalCollectorVcenters(['vc-a']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.added, ['vc-a']);
  const f = colFile();
  assert.equal(f.length, 1); assert.equal(f[0].id, 'vc-a'); assert.equal(f[0].collectMode, 'direct');
  assert.equal(f[0].password, 'pw-vc-a');                       // 중앙이 평문 정책이면 평문(0600)
  assert.equal((fs.statSync(path.join(COL, 'vcenters.json')).mode & 0o777), 0o600);
  assert.equal(mode('vc-a'), 'site'); assert.equal(mode('vc-b'), 'direct');
  const r2 = lc.setLocalCollectorVcenters(['vc-b']);
  assert.deepEqual(r2.removed, ['vc-a']); assert.deepEqual(r2.added, ['vc-b']);
  assert.equal(mode('vc-a'), 'direct'); assert.equal(mode('vc-b'), 'site');
  assert.deepEqual(colFile().map((v) => v.id), ['vc-b']);
  const r3 = lc.setLocalCollectorVcenters([]);
  assert.equal(r3.ok, true);
  assert.equal(mode('vc-b'), 'direct'); assert.deepEqual(colFile(), []);
  // 비밀번호는 중앙에 그대로(넘기기가 중앙 자격증명을 지우지 않는다)
  assert.equal(reg.loadRegistry().find((v) => v.id === 'vc-a').password, 'pw-vc-a');
});

test('거부 — 모르는 id · 형식 · 손상 파일(덮어쓰지 않고 중앙도 그대로)', () => {
  mkCollector();
  assert.equal(lc.setLocalCollectorVcenters(['nope']).status, 400);
  assert.equal(lc.setLocalCollectorVcenters('vc-a').status, 400);
  assert.equal(lc.setLocalCollectorVcenters([{}]).status, 400);
  fs.writeFileSync(path.join(COL, 'vcenters.json'), '{broken');
  const r = lc.setLocalCollectorVcenters(['vc-a']);
  assert.equal(r.status, 503); assert.equal(r.code, 'localCollectorUnreadable');   // 지속 503 표지(다시 시도해도 같다)
  assert.equal(fs.readFileSync(path.join(COL, 'vcenters.json'), 'utf8'), '{broken');
  assert.equal(mode('vc-a'), 'direct');
});

test('상태 — 넘김 여부 · 수집 방식 · 비밀 없음', () => {
  mkCollector();
  lc.setLocalCollectorVcenters(['vc-a']);
  const s = lc.localCollectorStatus();
  assert.equal(s.configured, true);
  const a = s.vcenters.find((v) => v.id === 'vc-a');
  assert.deepEqual({ assigned: a.assigned, collectMode: a.collectMode }, { assigned: true, collectMode: 'site' });
  assert.ok(!JSON.stringify(s).includes('pw-vc-'));
  lc.setLocalCollectorVcenters([]);
});

test('중앙이 암호화 정책이면 — 파일 비밀번호는 암호문, 봉인 키 · 정책 사본은 같은 내용', () => {
  vault.saveSecretsPolicy({ mode: 'encrypted' });
  mkCollector();
  const r = lc.setLocalCollectorVcenters(['vc-a']);
  assert.equal(r.ok, true, JSON.stringify(r));
  const f = colFile();
  assert.ok(vault.isSealed(f[0].password), `봉인되지 않음: ${String(f[0].password).slice(0, 12)}`);
  assert.equal(vault.openSecret(f[0].password), 'pw-vc-a');     // 같은 키로 풀린다
  for (const n of ['secrets-key', 'secrets-policy.json']) {
    assert.ok(fs.existsSync(path.join(COL, n)), n);
    assert.deepEqual(fs.readFileSync(path.join(COL, n)), fs.readFileSync(path.join(central, n)), n);
    assert.equal((fs.statSync(path.join(COL, n)).mode & 0o777), 0o600, n);
  }
  lc.setLocalCollectorVcenters([]);
});

test('버전 따라가기 — 같은 다른 버전이 두 번 연속일 때만, 못 읽으면 바뀐 것으로 보지 않는다', () => {
  let v = '2.914.0';
  const f = createVersionFollower('2.914.0', { read: () => v });
  assert.equal(f.check().exit, false);
  v = null; assert.equal(f.check().exit, false);
  v = '2.915.0'; assert.equal(f.check().exit, false);
  v = null; assert.equal(f.check().exit, false);                // 중간에 못 읽으면 연속이 끊긴다
  v = '2.915.0'; assert.equal(f.check().exit, false);
  assert.deepEqual(f.check(), { exit: true, from: '2.914.0', to: '2.915.0' });
  const p = path.join(root, 'pkg.json');
  fs.writeFileSync(p, '{"version":"2.915.1"}'); assert.equal(readDiskVersion(p), '2.915.1');
  fs.writeFileSync(p, '{bad'); assert.equal(readDiskVersion(p), null);
});

test('LOCAL_COLLECTOR — 루프백 · 자동 업그레이드 끔(EDGE_MODE=all 이어도) · 일반 설치는 예전 그대로', () => {
  const run = (env) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e',
      "const { config } = await import('./src/config.js'); console.log(JSON.stringify({ h: config.listenHost, u: config.upgrade.enabled, lc: config.localCollector }));"],
    { cwd: path.resolve(HERE, '..'), env: { PATH: process.env.PATH, CONFIG_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'lcc-')), ...env }, encoding: 'utf8' });
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  assert.deepEqual(run({ LOCAL_COLLECTOR: '1', EDGE_MODE: 'all', CENTRAL_URL: 'http://127.0.0.1:4000' }), { h: '127.0.0.1', u: false, lc: true });
  assert.deepEqual(run({ EDGE_MODE: 'all', CENTRAL_URL: 'http://c:4000' }), { h: '', u: true, lc: false });
  assert.deepEqual(run({}), { h: '', u: false, lc: false });
});

test('리스너 — LOCAL_COLLECTOR 면 127.0.0.1 에만 연다', async () => {
  const { createPortalServers } = await import('../src/util/httpsServer.js');
  const s = createPortalServers((_q, r) => r.end('ok'), { port: 0, env: { LOCAL_COLLECTOR: '1' }, log: { warn() {}, log() {} } });
  await new Promise((r) => s.listen(r));
  assert.equal(s.primary.address().address, '127.0.0.1');
  await new Promise((r) => s.close(r));
});

test('패키징 — 수집 유닛은 자기 디렉터리만 쓰고 앱은 읽기만, 중앙 유닛은 수집 디렉터리에 쓸 수 있다', () => {
  const unit = fs.readFileSync(path.join(REPO, 'packaging/offline/vmware-portal-collector.service'), 'utf8');
  assert.match(unit, /^ReadWritePaths=@CONFIG_DIR@-collector$/m);   // install.sh vp_unit_render 가 @CONFIG_DIR@ 만 채운다
  assert.match(unit, /^Environment=CONFIG_DIR=@CONFIG_DIR@-collector$/m);
  assert.match(unit, /^EnvironmentFile=@CONFIG_DIR@-collector\/portal\.env$/m);
  assert.ok(!/@COLLECTOR_DIR@/.test(unit), '렌더 함수가 채우지 않는 자리표시');
  assert.match(unit, /^CPUWeight=50$/m);
  const cunit = fs.readFileSync(path.join(REPO, 'packaging/offline/vmware-portal.service'), 'utf8');
  assert.match(cunit, /^ReadWritePaths=@PREFIX@ @CONFIG_DIR@ -@CONFIG_DIR@-collector$/m);
  const sh = path.join(REPO, 'packaging/offline/local-collector.sh');
  assert.equal(spawnSync('bash', ['-n', sh]).status, 0);
  const shs = fs.readFileSync(sh, 'utf8');
  assert.match(shs, /echo "LOCAL_COLLECTOR=1"/);
  assert.match(shs, /install -m 0640 -o root -g "\$SERVICE_USER"/);   // 서비스 계정은 읽기만(쓰지 못한다)
  const bp = fs.readFileSync(path.join(REPO, 'packaging/offline/build-package.sh'), 'utf8');
  assert.match(bp, /vmware-portal-collector\.service" "\$SCRIPT_DIR\/local-collector\.sh" "\$STAGE\/"/);
  assert.match(fs.readFileSync(path.join(REPO, 'packaging/offline/uninstall.sh'), 'utf8'), /disable --now vmware-portal-collector/);
});

test('라우트 게이트 — 조회는 관리자 · 전체 범위, 넘기기는 설정 소유자 등급', () => {
  const src = fs.readFileSync(path.resolve(HERE, '../src/routes/admin/localCollector.js'), 'utf8');
  assert.match(src, /get\('\/local-collector', adminOnly, fullScopeOnly,/);
  assert.match(src, /put\('\/local-collector\/vcenters', adminOnly, requireSettingsOwner,/);
});
