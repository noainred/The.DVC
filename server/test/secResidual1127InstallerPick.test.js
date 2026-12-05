// 보안 잔여 11-27 G4 후속(반증 2회차 [12] — real · should): 엣지 배포의 설치 패키지 선택 · 낮은 판 설치 패키지 거절.
//
// 배경: G4 의 런타임 처방(서비스 점검 행 · 관리자 배너)은 '엣지는 중앙의 엣지 배포를 다시 실행' 이었다. 그런데 설치 패키지 선택(agent/deploy.js
//   resolveInstaller)은 이름 규칙 + 파일 시각(mtime) 최신만 보고 판을 견주지 않았고, 자동 업그레이드는 앱 번들(vmware-portal-<판>.tar.gz)만
//   남기며 설치 패키지는 수동 '패키지 받기' 로만 들어온다 — 그래서 처방대로 하면 예전에 받아 둔 옛 설치 패키지(옛 앱 + 보안 하한 미만 Node)로
//   엣지를 다시 깔았다(재현: scratchpad sec1127/review2/verify/instpick/pick.mjs — A · C).
//   함께 찾은 것: 패키지 받기는 **웹에서 바꾼 저장 경로**(packageSettings.getPackageDir)에 쓰는데 선택은 환경변수 기본 경로(config.packages.dir)만
//   보아, 저장 경로를 바꾼 설치본은 받은 설치 패키지를 배포가 찾지 못했다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const PKG = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-pick-'));
process.env.PACKAGE_DIR = PKG;   // config.packages.dir(환경변수 기본 경로) — config.js 를 부르기 전에

const { currentVersion } = await import('../src/config.js');
const dep = await import('../src/agent/deploy.js');
const ps = await import('../src/upgrade/packageSettings.js');
const { agentDeployAuditDetail } = await import('../src/routes/admin/deployLlm.js');

const CUR = currentVersion();
const [MAJ] = CUR.split('.').map(Number);
const OLD = '0.0.1';
const NEW = `${MAJ + 1}.0.0`;
const T0 = Math.floor(Date.now() / 1000);
const inst = (v, s = 'el9') => `vmware-portal-offline-${v}-${s}-x64.tar.gz`;
function put(dir, name, ageDays, body = 'x') {
  const p = path.join(dir, name);
  fs.writeFileSync(p, body);
  fs.utimesSync(p, T0 - 86400 * ageDays, T0 - 86400 * ageDays);
  return p;
}
const clear = (dir) => { for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true }); };
const pickName = () => path.basename(dep.resolveInstaller() || '') || null;
// 이미 끊긴 신호 — 판 검사를 통과하면 SSH 접속 단계에서 곧바로 '접속 취소' 로 끝난다(네트워크로 나가지 않는다).
const aborted = () => { const ac = new AbortController(); ac.abort(); return ac.signal; };
const target = (over = {}) => ({ host: '192.0.2.1', username: 'root', agentName: 'edge1', centralUrl: 'https://c', signal: aborted(), ...over });

test('전제: 시험 판이 셋으로 갈린다(중앙 판을 읽었다)', () => {
  assert.match(CUR, /^\d+\.\d+\.\d+$/);
  assert.notEqual(CUR, '0.0.0');
});

test('A · C 재현 — 판이 높은 설치 패키지를 고른다(파일 시각이 더 늦은 옛 판 · 앱 번들 · 자리수 비교)', () => {
  clear(PKG);
  put(PKG, inst('1.0.0'), 30);
  put(PKG, inst('2.9.0'), 5);
  put(PKG, inst('2.10.0'), 4);              // 글자 비교면 2.9.0 이 이긴다
  put(PKG, inst('1.0.0', 'cent9'), 0);      // 옛 판을 나중에 다시 받음(C) — 예전에는 이것이 골라졌다
  put(PKG, 'vmware-portal-9.0.0.tar.gz', 0); // 자동 업그레이드가 남기는 앱 번들 — 설치 패키지 규칙 밖
  assert.equal(pickName(), inst('2.10.0'));
});

test('같은 판이면 파일 시각이 늦은 쪽 · 판을 못 읽는 이름은 판을 읽은 이름보다 뒤(그것뿐이면 파일 시각)', () => {
  clear(PKG);
  put(PKG, inst('2.0.0'), 2);
  put(PKG, inst('2.0.0', 'cent9'), 1);
  assert.equal(pickName(), inst('2.0.0', 'cent9'), '같은 판 — 늦게 받은 것');
  clear(PKG);
  put(PKG, 'vmware-portal-offline-dev-el9-x64.tar.gz', 0);
  put(PKG, inst('1.0.0'), 10);
  assert.equal(pickName(), inst('1.0.0'), '판을 못 읽는 이름은 더 새롭다고 보지 않는다');
  clear(PKG);
  put(PKG, 'vmware-portal-offline-dev-el9-x64.tar.gz', 0);
  put(PKG, 'vmware-portal-offline-nightly-el9-x64.tar.gz', 3);
  assert.equal(pickName(), 'vmware-portal-offline-dev-el9-x64.tar.gz', '모두 못 읽으면 예전처럼 파일 시각');
});

test('웹에서 바꾼 패키지 저장 경로(패키지 받기가 쓰는 곳)도 찾는다 · 그 안의 지정 경로도 허용', () => {
  const WEB = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-web-'));
  try {
    clear(PKG);
    ps.savePackageSettings({ dir: WEB });
    assert.equal(ps.getPackageDir(), WEB);
    put(PKG, inst('1.0.0'), 0);
    const got = put(WEB, inst('2.0.0'), 1);
    assert.equal(pickName(), inst('2.0.0'), '패키지 받기가 쓴 폴더의 새 판');
    assert.equal(dep.resolveInstaller(got), fs.realpathSync(got));
    // 허용 폴더 밖은 그대로 거부(v2.447 S1)
    const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-out-'));
    const outside = put(OUT, inst('3.0.0'), 0);
    assert.equal(dep.resolveInstaller(outside), null);
    fs.rmSync(OUT, { recursive: true, force: true });
  } finally {
    ps.savePackageSettings({ dir: '' });
    fs.rmSync(WEB, { recursive: true, force: true });
  }
});

test('installerVersionCheck(순수) — 낮음 · 같음 · 높음 · 판단 불가(이름 · 중앙 판을 못 읽음)', () => {
  const c = dep.installerVersionCheck;
  assert.deepEqual(c(inst('3.70.0'), '3.80.0'), { version: '3.70.0', centralVersion: '3.80.0', versionRelation: 'older' });
  assert.equal(c(inst('3.80.0', 'cent9'), '3.80.0').versionRelation, 'same');
  assert.equal(c(inst('3.81.0'), '3.80.0').versionRelation, 'newer');
  assert.equal(c(inst('3.9.0'), '3.10.0').versionRelation, 'older', '자리수 비교');
  // 못 읽은 값은 낮은 판이 아니다(판단 불가)
  assert.deepEqual(c('vmware-portal-offline-dev-el9-x64.tar.gz', '3.80.0'), { version: null, centralVersion: '3.80.0', versionRelation: 'unknown' });
  assert.deepEqual(c(inst('3.70.0'), '0.0.0'), { version: '3.70.0', centralVersion: null, versionRelation: 'unknown' }, "currentVersion 의 '못 읽음' 값");
  assert.equal(c(inst('3.70.0'), 'dev').versionRelation, 'unknown');
  assert.equal(c(inst('3.70.0'), '').versionRelation, 'unknown');
  assert.equal(c('portal.env', '3.80.0').version, null, '설치 패키지 규칙 밖 이름');
  assert.equal(c('vmware-portal-3.70.0.tar.gz', '3.80.0').version, null, '앱 번들은 설치 패키지가 아니다');
  // 기본값 = 이 포탈의 판
  assert.equal(c(inst(OLD)).centralVersion, CUR);
});

test('installerInfo — 고른 설치 패키지의 판 · 중앙 판 · 관계를 싣는다', () => {
  clear(PKG);
  put(PKG, inst(OLD), 0);
  let info = dep.installerInfo();
  assert.equal(info.available, true);
  assert.equal(info.name, inst(OLD));
  assert.equal(info.version, OLD);
  assert.equal(info.centralVersion, CUR);
  assert.equal(info.versionRelation, 'older');
  put(PKG, inst(CUR), 5);
  info = dep.installerInfo();
  assert.equal(info.name, inst(CUR), '같은 판이 들어오면(파일 시각이 더 이르더라도) 그것');
  assert.equal(info.versionRelation, 'same');
  put(PKG, inst(NEW), 9);
  assert.equal(dep.installerInfo().versionRelation, 'newer');
  clear(PKG);
  assert.deepEqual(dep.installerInfo(), { available: false });
});

test('deployAgent — 중앙보다 낮은 판이면 SSH 전에 거절 · 허용은 정확히 true 일 때만 · 지정 경로도 같다', async () => {
  clear(PKG);
  const oldP = put(PKG, inst(OLD), 0);
  const r = await dep.deployAgent(target());
  assert.equal(r.ok, false);
  assert.equal(r.code, 'installer-older');
  assert.equal(r.installer, inst(OLD));
  assert.equal(r.installerVersion, OLD);
  assert.equal(r.centralVersion, CUR);
  assert.match(r.reason, new RegExp(`판\\(${OLD.replace(/\./g, '\\.')}\\)이 중앙 판\\(${CUR.replace(/\./g, '\\.')}\\)보다 낮아`));
  assert.match(r.reason, /에이전트 설치 패키지 자동 다운로드/);
  assert.match(r.reason, /낮은 판 설치 패키지 허용/);
  assert.doesNotMatch(r.reason, /`|\*\*/);
  for (const bad of ['true', 1, 'yes', {}]) {
    const x = await dep.deployAgent(target(), { allowOlderInstaller: bad });
    assert.equal(x.code, 'installer-older', `허용 값 ${JSON.stringify(bad)} 은 허용이 아니다`);
  }
  const ok = await dep.deployAgent(target(), { allowOlderInstaller: true });
  assert.notEqual(ok.code, 'installer-older');
  assert.match(String(ok.reason), /SSH 접속 취소/, '판 검사를 지나 SSH 단계까지 갔다');
  assert.equal(ok.olderInstallerAllowed, true, '허용으로 지나간 사실이 결과에 남는다(감사)');
  assert.equal(ok.installerVersion, OLD);
  // 저장된 대상의 옛 지정 경로(installerPath)도 같은 검사
  put(PKG, inst(CUR), 3);
  const ex = await dep.deployAgent(target(), { installerPath: oldP });
  assert.equal(ex.code, 'installer-older');
  // 같은 판 — 검사를 지나고 허용 표지 없음
  const same = await dep.deployAgent(target());
  assert.notEqual(same.code, 'installer-older');
  assert.match(String(same.reason), /SSH 접속 취소/);
  assert.equal(same.olderInstallerAllowed, undefined);
  assert.equal(same.installerVersion, CUR);
  // 판단 불가(판을 못 읽는 이름뿐) — 거절하지 않는다(못 읽은 값을 낮은 판으로 보지 않는다)
  clear(PKG);
  put(PKG, 'vmware-portal-offline-dev-el9-x64.tar.gz', 0);
  const unk = await dep.deployAgent(target());
  assert.notEqual(unk.code, 'installer-older');
  assert.match(String(unk.reason), /SSH 접속 취소/);
});

test('감사 문구 — 낮은 판 허용으로 배포했으면 판 둘을 남긴다', () => {
  const d = agentDeployAuditDetail({ target: { host: 'h', username: 'root' }, portalPort: 4000, result: { ok: true, olderInstallerAllowed: true, installerVersion: '3.70.0', centralVersion: '3.80.0' } });
  assert.match(d, /낮은 판 설치 패키지 허용\(3\.70\.0 < 중앙 3\.80\.0\)/);
  const n = agentDeployAuditDetail({ target: { host: 'h', username: 'root' }, portalPort: 4000, result: { ok: true, installerVersion: '3.80.0', centralVersion: '3.80.0' } });
  assert.doesNotMatch(n, /낮은 판/);
});

test('대량 배포 — 허용 표지를 행마다 deployAgent 로 넘긴다(정확히 true 일 때만) · 실행 조회에 보인다', async () => {
  const bulk = await import('../src/agent/bulkDeploy.js');
  const { parseTargetsText } = await import('../src/agent/deployText.js');
  const seen = [];
  const deploy = async (_t, opts) => { seen.push(opts.allowOlderInstaller); return { ok: false, code: 'installer-older', installerVersion: '0.0.1', reason: 'x' }; };
  const run = async (allow) => {
    bulk._resetForTest();
    const { rows } = parseTargetsText('10.0.0.1\tAZ\n10.0.0.3\tGM2\n', { username: 'root', password: 'pw', portalPort: '4000' });
    const s = bulk.startBulkDeploy(rows, { deploy, concurrency: 1, saveTargets: false, registerCollector: false, ...(allow === undefined ? {} : { allowOlderInstaller: allow }) });
    assert.equal(s.ok, true);
    while (bulk.getRun(s.runId).status === 'running') await new Promise((r) => setTimeout(r, 5));
    return bulk.getRun(s.runId);
  };
  seen.length = 0; let v = await run(true);
  assert.deepEqual(seen, [true, true]);
  assert.equal(v.opts.allowOlderInstaller, true);
  assert.deepEqual(v.items.map((i) => [i.code, i.installerVersion]), [['installer-older', '0.0.1'], ['installer-older', '0.0.1']], '행의 거절 코드 · 판이 조회에 보인다(화면이 허용 칸을 연다)');
  seen.length = 0; v = await run(undefined);
  assert.deepEqual(seen, [false, false]);
  assert.equal(v.opts.allowOlderInstaller, false);
  seen.length = 0; await run('true');
  assert.deepEqual(seen, [false, false], "글자 'true' 는 허용이 아니다");
  bulk._resetForTest();
});

test('라우트 — deployAgent 를 부르는 세 곳(단건 · 저장된 대상 · 전체 배포) 모두 요청의 허용 표지(정확히 true)를 넘기고 대량 배포도 넘긴다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/admin/deployLlm.js', import.meta.url), 'utf8'));
  const calls = [...src.matchAll(/deployAgent\(([^;]*?)\);/g)].map((m) => m[1]);
  assert.equal(calls.length, 3, `deployAgent 호출 수(${calls.length})`);
  for (const c of calls) assert.match(c, /allowOlderInstaller/, `허용 표지를 넘기지 않는 호출: ${c.slice(0, 120)}`);
  assert.equal((src.match(/allowOlderInstaller\s*(?::\s*req\.body\?\.allowOlderInstaller\s*)?===\s*true/g) || []).length >= 1, true);
  // 단건 배포는 본문에서 허용 표지를 떼어 내 대상(저장 · env)으로 흘리지 않는다
  assert.match(src, /const \{ installerPath, portalPort, allowOlderInstaller, \.\.\.target \} = req\.body/);
  const bulkRun = src.slice(src.indexOf("'/agent-deploy/bulk/run'"), src.indexOf("'/agent-deploy/bulk'"));
  assert.match(bulkRun, /startBulkDeploy\([\s\S]*allowOlderInstaller: req\.body\?\.allowOlderInstaller === true/);
});

test.after(() => { fs.rmSync(PKG, { recursive: true, force: true }); });
