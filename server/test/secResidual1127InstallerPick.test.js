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
    try { fs.rmSync(OUT, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  } finally {
    ps.savePackageSettings({ dir: '' });
    try { fs.rmSync(WEB, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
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
  // 반증 3회차 nit(6): 중앙보다 높은 판이 있어도 중앙과 같은 판이 먼저다(엣지가 중앙을 앞지르면 edgeSync 는 'ahead' 를 내리지 않는다)
  put(PKG, inst(NEW), 9);
  assert.equal(dep.installerInfo().versionRelation, 'same');
  fs.rmSync(path.join(PKG, inst(CUR)));
  assert.equal(dep.installerInfo().versionRelation, 'newer', '같은 판이 없으면 높은 판');
  clear(PKG);
  assert.deepEqual(dep.installerInfo(), { available: false });
});

test('반증 3회차 nit(6) — 자동 선택 순서: 중앙과 같은 판 > 중앙보다 높은 판 중 가장 낮은 것 > 낮은 판 중 가장 높은 것 > 판을 못 읽는 이름', () => {
  const [, MIN] = CUR.split('.').map(Number);
  const N1 = `${MAJ}.${MIN + 1}.0`;          // 중앙보다 조금 높음
  const N2 = `${MAJ + 2}.0.0`;               // 훨씬 높음(파일 시각이 가장 늦다)
  const O1 = `${Math.max(0, MAJ - 1)}.9.0`;  // 낮음
  clear(PKG);
  put(PKG, inst(N2), 0);
  put(PKG, inst(N1), 3);
  put(PKG, inst(O1), 0);
  put(PKG, 'vmware-portal-offline-dev-el9-x64.tar.gz', 0);
  put(PKG, inst(CUR), 20);
  assert.equal(pickName(), inst(CUR), '같은 판(가장 오래 전에 받았어도)');
  fs.rmSync(path.join(PKG, inst(CUR)));
  assert.equal(pickName(), inst(N1), '높은 판 중 중앙에 가장 가까운 것(가장 높은 것이 아니라)');
  fs.rmSync(path.join(PKG, inst(N1))); fs.rmSync(path.join(PKG, inst(N2)));
  assert.equal(pickName(), inst(O1), '낮은 판이라도 판을 읽은 이름이 판을 못 읽는 이름보다 앞(거절 · 처방이 분명하다)');
  put(PKG, inst('0.0.2'), 0);
  assert.equal(pickName(), inst(O1), '낮은 판끼리는 높은 것');
  clear(PKG);
});

test('반증 3회차 nit(5 · 7) — 자동 선택도 실경로로 판단: 이름만 높은 링크 · 허용 폴더 밖 · 규칙 밖 실파일은 쓰지 않는다', () => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-lnk-out-'));
  try {
    clear(PKG);
    // ① 이름은 높은 판인데 실파일은 옛 판 — 예전에는 링크 이름의 판(newer)으로 골라 낮은 판 거절을 비켜 갔다
    const oldReal = put(PKG, inst(OLD), 30);
    fs.symlinkSync(oldReal, path.join(PKG, inst(NEW)));
    let info = dep.installerInfo();
    assert.equal(info.name, inst(OLD), '판은 실파일 이름에서');
    assert.equal(info.versionRelation, 'older');
    assert.equal(dep.resolveInstaller(), fs.realpathSync(oldReal), '돌려주는 경로도 실경로(지정 경로와 같다 — manifest 도 실파일 옆에서 찾는다)');
    // ② 규칙에 맞는 이름의 링크가 규칙 밖 파일(같은 폴더의 비밀 파일)을 가리키면 쓰지 않는다
    clear(PKG);
    const secret = put(PKG, 'secret.env', 0, 'AUTH_SECRET=x');
    fs.symlinkSync(secret, path.join(PKG, inst(NEW)));
    assert.equal(dep.resolveInstaller(), null);
    assert.equal(dep.resolveInstaller(path.join(PKG, inst(NEW))), null, '지정 경로도 실파일 이름이 규칙 밖이면 거부');
    // ③ 허용 폴더 밖 실파일을 가리키는 링크 — 지정 경로(v2.447 S1)와 같이 쓰지 않는다
    clear(PKG);
    const outReal = put(OUT, inst(CUR), 0);
    fs.symlinkSync(outReal, path.join(PKG, 'vmware-portal-offline-latest-el9-x64.tar.gz'));
    assert.equal(dep.resolveInstaller(), null);
    // ④ 허용 폴더 안 실파일을 가리키는 별칭은 실파일 하나로 센다
    clear(PKG);
    const real = put(PKG, inst(CUR), 9);
    fs.symlinkSync(real, path.join(PKG, 'vmware-portal-offline-latest-el9-x64.tar.gz'));
    put(PKG, inst(OLD), 0);
    info = dep.installerInfo();
    assert.equal(info.name, inst(CUR));
    assert.equal(info.versionRelation, 'same');
    // ⑤ 순서도 실파일의 판으로 — 중앙 판을 자칭하는 링크(실파일은 옛 판)가 진짜 높은 판을 밀어내지 않는다
    clear(PKG);
    const [, MIN] = CUR.split('.').map(Number);
    const N1 = `${MAJ}.${MIN + 1}.0`;
    const fakeReal = put(PKG, inst(OLD), 0);
    fs.symlinkSync(fakeReal, path.join(PKG, inst(CUR)));
    put(PKG, inst(N1), 5);
    assert.equal(pickName(), inst(N1), '링크 이름(중앙 판)이 아니라 실파일 판(낮음)으로 줄을 세운다');
  } finally {
    clear(PKG);
    try { fs.rmSync(OUT, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  }
});

test('반증 3회차 nit(7) — 별칭이 먼저 훑여도 돌려주는 경로는 실파일(원격 이름 · 서명 manifest 가 실파일 이름을 쓴다)', () => {
  const WEB = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-alias-web-'));
  try {
    clear(PKG);
    ps.savePackageSettings({ dir: WEB });   // 훑는 순서: download/ → 웹 경로(WEB) → 기본 경로(PKG)
    const real = put(PKG, inst(CUR), 3);
    fs.symlinkSync(real, path.join(WEB, 'vmware-portal-offline-latest-el9-x64.tar.gz'));
    assert.equal(dep.resolveInstaller(), fs.realpathSync(real));
    assert.equal(dep.installerInfo().name, inst(CUR));
  } finally {
    ps.savePackageSettings({ dir: '' });
    try { fs.rmSync(WEB, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
    clear(PKG);
  }
});

test('반증 3회차 must · nit(9) — 지정 경로가 낮은 판이면 사유가 그 경로를 비우거나 바꾸라고 말한다 · 칸 이름은 ‘ ’ 로 인용', async () => {
  clear(PKG);
  const oldP = put(PKG, inst(OLD), 0);
  put(PKG, inst(CUR), 3);   // 처방대로 중앙 판을 받아 둔 뒤 — 자동 선택은 같은 판
  const ex = await dep.deployAgent(target(), { installerPath: oldP });
  assert.equal(ex.code, 'installer-older');
  assert.equal(ex.installerExplicit, true);
  assert.match(ex.reason, /지정한 설치 패키지 경로/);
  assert.match(ex.reason, /‘설치 패키지 경로’ 를 비워/);
  assert.match(ex.reason, /중앙 판 이상의 파일/);
  assert.match(ex.reason, /‘낮은 판 설치 패키지 허용’ 을 켜고/);
  assert.doesNotMatch(ex.reason, /'낮은 판 설치 패키지 허용'|`|\*\*/);
  // 자동 선택이 낮은 판일 때는 받기 처방(지정 경로 문구 없음)
  fs.rmSync(path.join(PKG, inst(CUR)));
  const auto = await dep.deployAgent(target());
  assert.equal(auto.code, 'installer-older');
  assert.equal(auto.installerExplicit, undefined);
  assert.match(auto.reason, /설치 패키지를 받은 뒤 다시 배포/);
  assert.doesNotMatch(auto.reason, /지정한 설치 패키지 경로/);
  assert.match(auto.reason, /‘낮은 판 설치 패키지 허용’ 을 켜고/);
  clear(PKG);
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

/*
 * 반증 3회차 should(2 — 재현): 위 시험은 라우트 글자만 보아, 세 곳을 `allowOlderInstaller: true` 로 박은 변이(사용자가 허용하지 않아도 거절이 꺼진다)가
 *   10/10 통과했다. 여기서는 실제 라우트 처리 함수를 등록부(registerDeployLlm)에서 꺼내 가짜 req · res 로 부른다(앞 미들웨어 — 권한 · 범위 — 는 건너뛴다).
 *   SSH 는 127.0.0.1:1(곧바로 접속 거부)로만 나간다.
 */
const { registerDeployLlm } = await import('../src/routes/admin/deployLlm.js');
const ROUTES = new Map();
registerDeployLlm(new Proxy({}, { get: (_o, m) => (p, ...hs) => { ROUTES.set(`${String(m).toUpperCase()} ${p}`, hs.at(-1)); } }));
async function callRoute(key, { body = {}, params = {} } = {}) {
  const h = ROUTES.get(key);
  assert.equal(typeof h, 'function', `라우트 없음: ${key}`);
  const res = { statusCode: 200, locals: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await h({ body, params, query: {}, user: { username: 'route-test' }, ip: '127.0.0.9', headers: {} }, res, () => {});
  return res;
}
const LOCAL = { host: '127.0.0.1', port: 1, username: 'root', agentName: 'edge-rt', centralUrl: 'https://c' };
const NOT_ALLOW = [undefined, 'true', 1, false, {}];

test('라우트(실제 호출) — 단건 배포: 허용 표지가 정확히 true 일 때만 판 검사를 지난다', async () => {
  clear(PKG);
  put(PKG, inst(OLD), 0);
  for (const v of NOT_ALLOW) {
    const r = await callRoute('POST /agent-deploy', { body: { ...LOCAL, ...(v === undefined ? {} : { allowOlderInstaller: v }) } });
    assert.equal(r.statusCode, 400);
    assert.equal(r.body.code, 'installer-older', `허용 값 ${JSON.stringify(v)} 은 허용이 아니다`);
  }
  const ok = await callRoute('POST /agent-deploy', { body: { ...LOCAL, allowOlderInstaller: true } });
  assert.notEqual(ok.body.code, 'installer-older');
  assert.equal(ok.body.olderInstallerAllowed, true);
  assert.match(String(ok.body.reason), /ECONNREFUSED|접속|connect/i, 'SSH 단계까지 갔다');
});

test('라우트(실제 호출) — 저장된 대상 배포: 허용 표지 · 옛 지정 경로(반증 must 의 서버 쪽)', async () => {
  const { listTargetsRaw, saveTarget } = await import('../src/agent/deployRegistry.js');
  clear(PKG);
  const oldP = put(PKG, inst(OLD), 0);
  const t = listTargetsRaw().find((x) => x.host === LOCAL.host) || null;
  assert.ok(t, '단건 배포가 대상을 저장했다');
  for (const v of NOT_ALLOW) {
    const r = await callRoute('POST /agent-deploy/targets/:id/deploy', { params: { id: t.id }, body: v === undefined ? {} : { allowOlderInstaller: v } });
    assert.equal(r.statusCode, 400);
    assert.equal(r.body.code, 'installer-older', `허용 값 ${JSON.stringify(v)} 은 허용이 아니다`);
  }
  const ok = await callRoute('POST /agent-deploy/targets/:id/deploy', { params: { id: t.id }, body: { allowOlderInstaller: true } });
  assert.notEqual(ok.body.code, 'installer-older');
  assert.equal(ok.body.olderInstallerAllowed, true);
  // 옛 지정 경로 + 자동 선택은 중앙 판 — 지정 경로를 비우라는 사유
  put(PKG, inst(CUR), 2);
  assert.equal(saveTarget({ ...t, installerPath: oldP }).ok, true);
  const ex = await callRoute('POST /agent-deploy/targets/:id/deploy', { params: { id: t.id }, body: {} });
  assert.equal(ex.statusCode, 400);
  assert.equal(ex.body.code, 'installer-older');
  assert.equal(ex.body.installerExplicit, true);
  assert.match(ex.body.reason, /‘설치 패키지 경로’ 를 비워/);
  assert.equal(saveTarget({ ...t, installerPath: '' }).ok, true);
});

test('라우트(실제 호출) — 전체 배포: 허용 표지 · 결과에 판 둘 · 감사 문구에 낮은 판으로 진행한 대상과 판(반증 nit 8)', async () => {
  clear(PKG);
  put(PKG, inst(OLD), 0);
  for (const v of NOT_ALLOW) {
    const r = await callRoute('POST /agent-deploy/deploy-all', { body: v === undefined ? {} : { allowOlderInstaller: v } });
    assert.equal(r.statusCode, 200);
    assert.ok(r.body.results.length >= 1);
    for (const x of r.body.results) {
      assert.equal(x.code, 'installer-older', `허용 값 ${JSON.stringify(v)} 은 허용이 아니다`);
      assert.equal(x.installerVersion, OLD);
      assert.equal(x.centralVersion, CUR);
    }
    assert.doesNotMatch(r.locals.auditDetail, /낮은 판/);
  }
  const ok = await callRoute('POST /agent-deploy/deploy-all', { body: { allowOlderInstaller: true } });
  const x = ok.body.results.find((y) => y.host === LOCAL.host);
  assert.notEqual(x.code, 'installer-older');
  assert.equal(x.olderInstallerAllowed, true);
  assert.equal(x.installerVersion, OLD);
  assert.equal(x.centralVersion, CUR);
  assert.match(ok.locals.auditDetail, new RegExp(`낮은 판 설치 패키지 허용 — 낮은 판으로 진행 1\\(${LOCAL.host.replace(/\./g, '\\.')} ${OLD.replace(/\./g, '\\.')} < 중앙 ${CUR.replace(/\./g, '\\.')}\\)`));
  clear(PKG);
});

test('대량 배포 — 낮은 판으로 진행한 행은 행마다 감사 기록에 판 둘이 남고 조회에도 중앙 판이 보인다(반증 nit 8)', async () => {
  const bulk = await import('../src/agent/bulkDeploy.js');
  const { parseTargetsText } = await import('../src/agent/deployText.js');
  const { listAudit } = await import('../src/audit.js');
  bulk._resetForTest();
  const deploy = async () => ({ ok: false, reason: 'SSH 실패', installerVersion: OLD, centralVersion: CUR, olderInstallerAllowed: true });
  const { rows } = parseTargetsText('10.9.0.1\tAZ\n10.9.0.2\tGM2\n', { username: 'root', password: 'pw', portalPort: '4000' });
  const s = bulk.startBulkDeploy(rows, { deploy, concurrency: 1, saveTargets: false, registerCollector: false, allowOlderInstaller: true, by: 'bulk-tester', ip: '127.0.0.8' });
  assert.equal(s.ok, true);
  while (bulk.getRun(s.runId).status === 'running') await new Promise((r) => setTimeout(r, 5));
  const v = bulk.getRun(s.runId);
  assert.deepEqual(v.items.map((i) => [i.installerVersion, i.centralVersion, i.olderInstallerAllowed]), [[OLD, CUR, true], [OLD, CUR, true]]);
  assert.equal('ip' in v, false, '요청 주소는 조회에 싣지 않는다');
  const lines = listAudit({ q: '대량 배포 — 낮은 판', limit: 10 }).items.filter((e) => e.user === 'bulk-tester');
  assert.deepEqual(lines.map((e) => e.target).sort(), ['10.9.0.1', '10.9.0.2']);
  for (const e of lines) {
    assert.match(e.detail, new RegExp(`${OLD.replace(/\./g, '\\.')} < 중앙 ${CUR.replace(/\./g, '\\.')}`));
    assert.match(e.detail, /결과 실패/);
    assert.equal(e.ip, '127.0.0.8');
  }
  // 낮은 판으로 진행하지 않은 행(같은 판 · 거절)은 행 감사를 남기지 않는다(시작 감사로 충분)
  bulk._resetForTest();
  const s2 = bulk.startBulkDeploy(rows, { deploy: async () => ({ ok: false, code: 'installer-older', reason: 'x' }), concurrency: 1, saveTargets: false, registerCollector: false, by: 'bulk-tester2' });
  while (bulk.getRun(s2.runId).status === 'running') await new Promise((r) => setTimeout(r, 5));
  assert.equal(listAudit({ q: '대량 배포 — 낮은 판', limit: 10 }).items.filter((e) => e.user === 'bulk-tester2').length, 0);
  bulk._resetForTest();
});

test.after(() => { try { fs.rmSync(PKG, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

// 반증 4회차 nit(3 — 변이 재현): 관련 시험 116건이 아래 세 변이를 모두 통과했다 — 각 변이를 죽이는 입력을 고정한다.
test('반증 4회차 nit(3) ① — 설치 패키지 이름의 디렉터리는 고르지 않는다(realInstaller 의 일반 파일 확인)', () => {
  clear(PKG);
  fs.mkdirSync(path.join(PKG, inst(CUR)));   // 중앙과 같은 판 이름 — 일반 파일 확인이 없으면 이것이 맨 앞에 선다
  const oldP = put(PKG, inst(OLD), 0);
  assert.equal(dep.resolveInstaller(), fs.realpathSync(oldP), '디렉터리를 건너뛰고 실파일을 고른다');
  assert.equal(dep.resolveInstaller(path.join(PKG, inst(CUR))), null, '지정 경로가 디렉터리면 거부');
  clear(PKG);
});

test('반증 4회차 nit(3) ② — 허용 폴더와 이름이 같게 시작하는 형제 폴더(…-evil)는 허용 폴더가 아니다(접두 비교의 경로 구분자)', () => {
  const EVIL = `${PKG}-evil`;
  fs.mkdirSync(EVIL, { recursive: true });
  try {
    clear(PKG);
    const evilP = put(EVIL, inst(CUR), 0);
    assert.ok(fs.realpathSync(evilP).startsWith(fs.realpathSync(PKG)), '전제: 형제 폴더의 실경로는 허용 폴더 실경로로 시작한다');
    assert.equal(dep.resolveInstaller(evilP), null, '지정 경로 — 형제 폴더 파일 거부');
    fs.symlinkSync(evilP, path.join(PKG, inst(NEW)));
    assert.equal(dep.resolveInstaller(), null, '자동 선택 — 형제 폴더를 가리키는 링크도 쓰지 않는다');
  } finally {
    clear(PKG);
    fs.rmSync(EVIL, { recursive: true, force: true });
  }
});

test('반증 4회차 nit(3) ③ — 경로를 비운 대상(빈 문자열 · null)은 지정 경로가 아니다: 낮은 판 거절 사유가 받기 처방이고 installerExplicit 이 없다', async () => {
  clear(PKG);
  put(PKG, inst(OLD), 0);
  for (const empty of ['', null]) {
    const r = await dep.deployAgent(target(), { installerPath: empty });
    assert.equal(r.code, 'installer-older', `installerPath ${JSON.stringify(empty)}`);
    assert.equal(r.installerExplicit, undefined, `installerPath ${JSON.stringify(empty)} 는 지정 경로가 아니다`);
    assert.match(r.reason, /설치 패키지를 받은 뒤 다시 배포/);
    assert.doesNotMatch(r.reason, /지정한 설치 패키지 경로/);
  }
  clear(PKG);
});

test('반증 4회차 nit(4) — 전체 배포 감사 문구는 감사 칸 상한 안에 들고, 줄일 때는 실패 주소부터 줄여 낮은 판으로 진행한 대상을 남긴다', async () => {
  const { AUDIT_FIELD_MAX } = await import('../src/audit.js');
  const { deployAllAuditDetail } = await import('../src/routes/admin/deployLlm.js');
  const host = (i) => `edge-${String(i).padStart(2, '0')}.corp-region-example.internal.example.com`;   // 약 45자 FQDN(재현 조건)
  // 재현: 12개 모두 낮은 판 허용으로 진행했고 모두 실패(예전 1146자 → 뒤가 잘려 낮은 판 목록 7/10)
  const rows = Array.from({ length: 12 }, (_, i) => ({ host: host(i), ok: false, olderInstallerAllowed: true, installerVersion: OLD, centralVersion: CUR }));
  const t = deployAllAuditDetail(rows, true);
  assert.ok(t.length <= AUDIT_FIELD_MAX, `길이 ${t.length} > ${AUDIT_FIELD_MAX}`);
  assert.match(t, /^대상 12 · 성공 0 · 실패 12/, '수는 늘 남는다');
  assert.match(t, / — 낮은 판으로 진행 12\(/);
  const olderPart = t.slice(t.indexOf('낮은 판으로 진행'));
  const shownOlder = Array.from({ length: 12 }, (_, i) => host(i)).filter((h) => olderPart.includes(h)).length;
  assert.equal(shownOlder, 10, '낮은 판으로 진행한 대상은 앞 10개가 다 남는다');
  assert.match(olderPart, /외 2\)$/, '남은 수를 밝힌다');
  assert.match(t, /실패 12\([^)]*외 \d+\)/, '실패 주소를 줄였으면 줄인 수를 밝힌다');
  // 짧은 주소면 예전과 같은 모양(앞 10개 · 나머지 수)
  const short = Array.from({ length: 3 }, (_, i) => ({ host: `10.0.0.${i}`, ok: i !== 0, olderInstallerAllowed: true, installerVersion: OLD, centralVersion: CUR }));
  assert.equal(deployAllAuditDetail(short, true), `대상 3 · 성공 2 · 실패 1(10.0.0.0) · 낮은 판 설치 패키지 허용 — 낮은 판으로 진행 3(10.0.0.0 ${OLD} < 중앙 ${CUR}, 10.0.0.1 ${OLD} < 중앙 ${CUR}, 10.0.0.2 ${OLD} < 중앙 ${CUR})`);
  // 상한이 아주 작아도 수만 남긴 꼴로 끝난다(목록 0개 · 전부 '외 N')
  assert.equal(deployAllAuditDetail(rows, true, 10), `대상 12 · 성공 0 · 실패 12(외 12) · 낮은 판 설치 패키지 허용 — 낮은 판으로 진행 12(외 12)`);
});

test('반증 5회차 nit(N2) — 감사 문구 예산의 경계: 상한과 정확히 같은 길이는 줄이지 않는다 · 목록은 앞 10개 · 주소는 60자', async () => {
  const { deployAllAuditDetail } = await import('../src/routes/admin/deployLlm.js');
  const rows = Array.from({ length: 4 }, (_, i) => ({ host: `edge-${i}.example.internal`, ok: false, olderInstallerAllowed: true, installerVersion: OLD, centralVersion: CUR }));
  const full = deployAllAuditDetail(rows, true, Infinity);
  assert.equal(deployAllAuditDetail(rows, true, full.length), full, '상한 = 길이 — 그대로(<= 경계)');
  assert.notEqual(deployAllAuditDetail(rows, true, full.length - 1), full, '한 글자 모자라면 줄인다');
  const many = Array.from({ length: 15 }, (_, i) => ({ host: `h${i}`, ok: false }));
  assert.equal(deployAllAuditDetail(many, false, Infinity), `대상 15 · 성공 0 · 실패 15(${Array.from({ length: 10 }, (_, i) => `h${i}`).join(', ')} 외 5)`);
  const long = 'x'.repeat(100);
  assert.equal(deployAllAuditDetail([{ host: long, ok: false }], false, Infinity), `대상 1 · 성공 0 · 실패 1(${'x'.repeat(60)})`);
});

test('반증 5회차 nit(N4) — 지정 경로를 쓸 수 없으면 \'경로를 지정하세요\' 가 아니라 조건(허용 폴더 세 곳 · 일반 파일 · 이름 규칙)을 말한다 · 화면 문구와 같은 글자', async () => {
  const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-out5-'));
  try {
    clear(PKG);
    const outside = put(OUT, inst(CUR), 0);
    const r = await dep.deployAgent(target(), { installerPath: outside });
    assert.equal(r.ok, false);
    assert.equal(r.reason, dep.INSTALLER_PATH_REFUSED_TEXT);
    assert.match(r.reason, /지정한 설치 패키지 경로를 쓸 수 없습니다/);
    assert.match(r.reason, /download\/ · 에이전트 설치 패키지 자동 다운로드 탭의 저장 경로 · 환경변수 PACKAGE_DIR/);
    assert.doesNotMatch(r.reason, /경로를 지정하세요/);
    // 운영 반증 6회차 범위 밖 관찰: 글자가 아닌 참값 경로는 던지지 않고 같은 거절 문구(SSH 전)
    // 운영 반증 7회차 nit 3(변이 G5 — String() 으로 바꿔 계속 판정): 글자로 바꾸면 허용 폴더 안 · 규칙 이름 · 실재 파일이 되는 배열도 거절한다
    const inPkg = put(PKG, inst(CUR), 0);
    assert.ok(dep.resolveInstaller(inPkg), '전제: 같은 경로를 글자로 주면 쓴다');
    for (const bad of [12345, ['x'], { p: 'vmware-portal-offline-9.9.9-el9-x64.tar.gz' }, true, [inPkg]]) {
      assert.equal(dep.resolveInstaller(bad), null, JSON.stringify(bad));
      const rb = await dep.deployAgent(target(), { installerPath: bad });
      assert.equal(rb.ok, false, JSON.stringify(bad)); assert.equal(rb.reason, dep.INSTALLER_PATH_REFUSED_TEXT, JSON.stringify(bad));
    }
    clear(PKG);
    const none = await dep.deployAgent(target());   // 지정 없음 · 폴더 비어 있음 — 예전 안내 + 같은 조건
    assert.match(none.reason, /찾을 수 없습니다\. download\/ 에 두거나 경로를 지정하세요/);
    assert.ok(none.reason.includes(dep.INSTALLER_RULE_TEXT));
    for (const t of [r.reason, none.reason]) assert.doesNotMatch(t, /`|\*\*/);
    // 웹(AgentDeploy 안내 · installerVersionText.js)의 같은 상수와 글자가 같다(웹 · 서버 두 벌 — 같은 입력으로 대조)
    const webSrc = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../web/src/views/installerVersionText.js'), 'utf8');
    const m = /export const INSTALLER_RULE_TEXT = '([^']*)';/.exec(webSrc);
    assert.ok(m, '웹 상수를 찾지 못했다');
    assert.equal(m[1], dep.INSTALLER_RULE_TEXT);
    // 운영 반증 6회차 nit 2: 문구가 판정 코드보다 좁지 않다 — 이름 규칙의 OS 표지(INSTALLER_RE 의 el9|cent9) 전부 · 기본 PACKAGE_DIR · 링크 이름 조건
    const depSrc = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/agent/deploy.js'), 'utf8');
    const osAlt = /const INSTALLER_RE = \/\^vmware-portal-offline-\.\*-\(([a-z0-9|]+)\)-x64/.exec(depSrc);
    assert.ok(osAlt, 'INSTALLER_RE 를 찾지 못했다');
    for (const os of osAlt[1].split('|')) assert.ok(dep.INSTALLER_RULE_TEXT.includes(os), `조건 문구에 ${os} 가 없다`);
    assert.match(dep.INSTALLER_RULE_TEXT, /PACKAGE_DIR\(없으면 설정 폴더의 packages\/\)/);
    assert.match(dep.INSTALLER_RULE_TEXT, /링크 이름과 실파일이 모두/);
  } finally {
    clear(PKG);
    try { fs.rmSync(OUT, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  }
});

