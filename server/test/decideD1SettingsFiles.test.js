/**
 * decideD1SettingsFiles.test.js — 결정 D1(2026-12-17 · 사용자 선택 '표시만 추가 (label 한 줄씩)').
 *
 *  76~105 남긴 것: 설정형 makeLoadError 사용처 20곳(issues 3 · usage · vcenter/order · bareos 설정 7 · idrac/scanRanges · focusmon 2 ·
 *    sshaccess/state · veeam/run/settings · veeam/staleAlert · bmusage/onboard 2)의 읽기 오류 · 손상 · 보존본만 남음이 서비스 점검 어느 행에도 없었다.
 *    → 각 모듈이 label · file 을 넘겨 'registry-files' 행(이름 '등록부 · 설정 파일' — **표시 전용**, 확정 버튼 없음)에 실린다.
 *  같은 기록의 성능 관찰: 서비스 점검 한 번에 'settings-files' · 'registry-files' 가 파일 없는 항목마다 설정 폴더를 동기 readdir
 *    → withDirListingMemo 안에서는 폴더당 한 번만 읽는다.
 *
 * ⚠ 모듈 import 전에 CONFIG_DIR 을 임시 폴더로 고정한다(저장소 server/config 오염 방지 · idrac/scanRanges 는 import 때 경로를 굳힌다).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const CFG = fs.mkdtempSync(path.join(os.tmpdir(), 'decided1-'));
after(() => { try { fs.rmSync(CFG, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
Object.assign(process.env, { CONFIG_DIR: CFG, DATA_SOURCE: 'mock' });
const SECRET = 'D1SuperSecret!';
// 이슈 설정: 본 파일 없음 + 손상 보존본만 · iDRAC 스캔 대역: 손상(비밀 조각) — 어느 모듈보다 먼저 만든다.
fs.writeFileSync(path.join(CFG, 'issue-settings.json.corrupt.20261217T000000'), '{broken');
fs.writeFileSync(path.join(CFG, 'idrac-scan-ranges.json'), `{"ranges": [{"id": "r1", "password": ${SECRET}}]}`);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');

const MODULES = [
  'issues/settings.js', 'issues/autoCreate.js', 'issues/alertIssues.js', 'usage/settings.js', 'vcenter/order.js',
  'bareos/digest.js', 'bareos/edgeStore.js', 'bareos/settings.js', 'bareos/policy.js', 'bareos/rehearsal.js', 'bareos/health.js', 'bareos/groups.js',
  'idrac/scanRanges.js', 'focusmon/alerts.js', 'focusmon/audit/settings.js', 'sshaccess/state.js',
  'veeam/run/settings.js', 'veeam/staleAlert.js', 'bmusage/onboard/keyStore.js', 'bmusage/onboard/edgeDeploy.js',
  'bmusage/onboard/moveHold.js',   // 2026-12-22 병합: 온보딩 이동 보관(랙 실장도 69회차)도 같은 행에
];

function walk(dir) {
  const out = [];
  for (const n of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, n.name);
    if (n.isDirectory()) out.push(...walk(p)); else if (n.name.endsWith('.js')) out.push(p);
  }
  return out;
}

test('D1 ① 소스 스윕 — label 없는 makeLoadError() 는 0곳 · 21개 모듈 모두 label · file 을 넘긴다', () => {
  const bare = walk(SRC).filter((f) => !f.endsWith(path.join('util', 'registryCore.js')))
    .filter((f) => /makeLoadError\(\s*\)/.test(stripComments(fs.readFileSync(f, 'utf8'))));
  assert.deepEqual(bare.map((f) => path.relative(SRC, f)), [], 'label 없이 만들면 서비스 점검에 실리지 않는다');
  for (const m of MODULES) {
    const code = stripComments(fs.readFileSync(path.join(SRC, m), 'utf8'));
    assert.match(code, /makeLoadError\(\{\s*label:\s*'[^']+',\s*file:\s*[^}]+\}\)/, `${m} 는 label · file 을 넘긴다`);
  }
});

test('D1 ② 실제 모듈 — 보존본만 남은 이슈 설정 · 손상된 iDRAC 스캔 대역이 등록부 · 설정 파일 행에 실린다(사유는 요약 · 비밀 조각 없음)', async () => {
  const core = await import('../src/util/registryCore.js');
  const n0 = core.registryStatusCount();
  await import('../src/issues/settings.js');
  const sr = await import('../src/idrac/scanRanges.js');
  assert.equal(core.registryStatusCount(), n0 + 2, '두 모듈이 하나씩 등록한다');

  // 이슈 설정은 로드하지 않아도(파일 없음 + 보존본만) 표시된다 — 모듈 표지는 건드리지 않는다.
  const issue = core.listRegistryLoadErrors({ admin: true }).find((e) => e.label === '이슈 설정');
  assert.ok(issue, JSON.stringify(core.listRegistryLoadErrors({ admin: true })));
  assert.equal(issue.file, 'issue-settings.json'); assert.equal(issue.code, 'corrupt-only');

  // iDRAC 스캔 대역: 손상 → 보존 · 표지. 응답의 사유에 파일 조각(비밀)이 없다.
  assert.ok(sr.scanRangesLoadError(), '손상이면 로드 오류');
  for (const admin of [true, false]) {
    const ent = core.listRegistryLoadErrors({ admin }).find((e) => e.label === 'iDRAC 스캔 대역');
    assert.ok(ent, `admin=${admin}`);
    assert.equal(ent.file, 'idrac-scan-ranges.json');
    assert.ok(!JSON.stringify(ent).includes(SECRET), '비밀 조각이 실리지 않는다');
  }

  const { getServiceCheck } = await import('../src/health/services.js');
  const row = getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'registry-files');
  assert.equal(row.label, '등록부 · 설정 파일');
  assert.equal(row.status, 'warn');
  assert.ok(row.files.some((f) => f.label === '이슈 설정') && row.files.some((f) => f.label === 'iDRAC 스캔 대역'));
  assert.match(row.detail, /표시 전용/); assert.doesNotMatch(row.detail, /기본값으로 확정/);
  assert.ok(!JSON.stringify(row).includes(SECRET));
});

test('D1 ③ withDirListingMemo — 같은 호출 안에서 폴더 목록은 폴더당 한 번 · 끝나면 버린다 · 실패도 같은 판정', async () => {
  const core = await import('../src/util/registryCore.js');
  const dir = fs.mkdtempSync(path.join(CFG, 'memo-'));
  fs.writeFileSync(path.join(dir, 'a.json.corrupt.1'), 'x');
  const files = ['a.json', 'b.json', 'c.json'].map((n) => path.join(dir, n));
  const orig = fs.readdirSync; let calls = 0;
  fs.readdirSync = function (...a) { calls++; return orig.apply(this, a); };
  try {
    calls = 0;
    const plain = files.map((f) => core.corruptOnlyReason(f));
    assert.equal(calls, 3, '메모 밖에서는 예전처럼 매번 읽는다');
    calls = 0;
    const memo = core.withDirListingMemo(() => files.map((f) => core.corruptOnlyReason(f)));
    assert.equal(calls, 1, '메모 안에서는 한 번');
    assert.deepEqual(memo, plain, '판정은 같다');
    assert.match(memo[0], /a\.json\.corrupt\.1/); assert.equal(memo[1], null);

    // 메모가 끝나면 새 보존본이 바로 보인다(요청 사이에 낡은 목록이 남지 않는다).
    fs.writeFileSync(path.join(dir, 'b.json.corrupt.2'), 'x');
    calls = 0;
    assert.match(core.withDirListingMemo(() => core.corruptOnlyReason(files[1])), /b\.json\.corrupt\.2/);
    assert.equal(calls, 1);

    // 중첩은 바깥 메모를 쓴다.
    calls = 0;
    core.withDirListingMemo(() => { core.corruptOnlyReason(files[0]); core.withDirListingMemo(() => core.corruptOnlyReason(files[2])); });
    assert.equal(calls, 1);

    // 폴더 읽기 실패: 예전처럼 null(던지지 않음) · 메모 안에서도 한 번만 시도.
    const gone = path.join(dir, 'nope', 'x.json');
    calls = 0;
    assert.deepEqual(core.withDirListingMemo(() => [core.corruptOnlyReason(gone), core.corruptOnlyReason(gone)]), [null, null]);
    assert.equal(calls, 1);
  } finally { fs.readdirSync = orig; }
});

test('D1 ④ 서비스 점검 — 두 행(settings-files · registry-files)을 한 메모 안에서 계산한다(소스)', () => {
  const code = stripComments(fs.readFileSync(path.join(SRC, 'health', 'services.js'), 'utf8'));
  const i = code.indexOf('withDirListingMemo(() =>');
  assert.ok(i > 0);
  const tail = code.slice(i);
  const end = tail.indexOf('\n  });');
  const block = tail.slice(0, end);
  assert.ok(block.includes("'settings-files'") && block.includes("'registry-files'"), '두 행이 같은 메모 안에 있다');
});

test('D1 ⑤ 반증 F1 — 형식 · 값 오류를 읽기 오류로 안내하지 않고, 파일 내용의 대문자 토큰을 sysCode 로 싣지 않는다', async () => {
  const core = await import('../src/util/registryCore.js');
  const shape = core.makeLoadError({ label: 'D1 시험 모양 오류', file: () => path.join(CFG, 'd1-shape.json') });
  const sysRead = core.makeLoadError({ label: 'D1 시험 표지 없는 읽기 실패', file: () => path.join(CFG, 'd1-read.json') });
  const flagged = core.makeLoadError({ label: 'D1 시험 표지 읽기 오류', file: () => path.join(CFG, 'd1-flag.json') });
  const leak = 'ESECRETTOKEN';
  shape.set(`형식 오류: stops.${leak} 값이 객체가 아닙니다`);   // sshaccess ShapeError 꼴(키 이름이 사유에 든다)
  sysRead.set('읽기 실패(EACCES)');                              // sshaccess 읽기 실패 꼴(readError 표지 없음)
  Object.assign(flagged.set('읽기 오류(EIO) — 손상이 아니라 원본은 그대로 둡니다'), { readError: true, code: 'EIO' });
  try {
    for (const admin of [true, false]) {
      const list = core.listRegistryLoadErrors({ admin });
      const by = (l) => list.find((e) => e.label === l);
      const a = by('D1 시험 모양 오류');
      assert.equal(a.code, 'invalid'); assert.equal(a.sysCode, undefined); assert.equal(a.reason, core.LOCAL_INVALID_LABEL);
      assert.ok(!JSON.stringify(list).includes(leak), `admin=${admin} — 파일 내용 토큰이 실리지 않는다`);
      const b = by('D1 시험 표지 없는 읽기 실패');
      assert.equal(b.code, 'read-error'); assert.equal(b.sysCode, 'EACCES');
      const c = by('D1 시험 표지 읽기 오류');
      assert.equal(c.code, 'read-error'); assert.equal(c.sysCode, 'EIO');
      assert.equal(c.reason, admin ? '등록부 읽기 오류(EIO)' : '등록부 읽기 오류');
    }
    // 엣지 경로(summarizeRegistryError)의 분류는 바꾸지 않았다.
    assert.equal(core.summarizeRegistryError({ reason: `형식 오류: stops.${leak}` }).code, 'read-error');
  } finally { shape.clear(); sysRead.clear(); flagged.clear(); }
});
