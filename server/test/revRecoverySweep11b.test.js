/**
 * revRecoverySweep11b.test.js — 보안 잔여 11-27 화면 반증 11b(구조): '읽기 오류에서 회복해도 세대 그대로' 부류 전수 표.
 *
 * 같은 부류가 세 회차 연속 다른 저장소에서 나왔다(10회차 그룹 → 11회차 백업 표시 · 정책 수집본 · EM 매핑 · EM VM → 11b 복제 잡).
 *   공용 읽기(util/jsonFileRead.js · registryCore read)는 읽기 오류 동안 빈 값을 **캐시하지 않고** 돌려준다 — 그 값으로 계산한 응답은 '못 읽음' 판이고,
 *   응답 캐시 열쇠(memoJson extraKey · genKey)에 든 세대가 회복 때 바뀌지 않으면 회복 뒤에도 TTL 동안 그 판이 같은 주소로 나간다.
 *   이 파일은 '세대 함수를 내보내고 읽기 오류 갈래가 있는 저장소' 를 소스에서 모두 찾아 아래 표와 대조한다 — 새 저장소가 표 없이 들어오면 실패한다.
 *
 * 11c(화면 반증 11c — 이 표의 정규식이 못 본 것): 세대 함수 이름(storeRevision · osStoreGen — 끝이 Rev 가 아님) · 읽기 오류 갈래 문구('읽기 실패' · readError: true ·
 *   ENOENT 만 없음으로 가르는 갈래)가 달라 서비스 맵 · 물리서버 폴더 · 서비스 감시 · OS 저장소가 빠졌다 → 이름은 Rev · Revision · Gen · Generation(또는 그 낱말 하나) ·
 *   읽기 갈래는 위 문구까지 넓혔다. 근거 시험은 이름뿐 아니라 **그 모듈 경로를 실제로 가져와야** 한다(변이 T2 — 같은 이름 settingsRev 를 다른 모듈 시험이 불러 통과했다).
 *
 * 분류(how):
 *   bump        읽기 오류를 본 뒤 적재(정상 · 없음 · 손상)가 끝나면 세대를 한 번 올리고, 세대 함수가 적재를 먼저 한다(늘 · 또는 읽기 오류일 때만 — groups.js 규칙).
 *   enter-leave 적재가 오류에 들어갈 때 · 나올 때 세대를 올리고, 세대 함수가 적재를 먼저 한다(또는 재확인 타이머가 다시 적재한다).
 *   content     세대가 내용에서 나온다 — 읽기 오류 동안 'unreadable', 회복하면 내용 해시(세대 함수가 적재를 먼저 한다).
 *   other-file  읽기 오류 갈래는 세대가 가리키지 않는 다른 파일의 것이다 — 그 파일을 쓰는 열쇠는 따로(근거 칸).
 *   unused      세대를 응답 캐시 열쇠에 쓰는 곳이 없다(이 파일이 소스로 확인 — 쓰기 시작하면 실패).
 *   not-gen     이름만 세대다 — 인자로 받은 행을 거르는 순수 함수(모듈 상태가 없다 · 이 파일이 인자가 있는지 본다).
 * evidence 는 [그 동작을 실제로 부르는 시험 파일, 함수 이름, (다른 모듈이면) 그 모듈 경로]. 시험 파일은 주석을 뺀 본문에 그 이름을 부르고
 *   그 모듈을 src/<경로> 또는 fresh('<경로>') 로 가져와야 한다. 이 파일이 직접 보는 것은 아래 행동 시험(원장 · 설정 · VM 위생).
 */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');

// 가져오기는 모두 첫 test() 앞에서 — 시험 사이의 최상위 await 틈에 루트 after() 가 먼저 돌 수 있다(11c 시험에서 실제로 fs 흉내가 풀렸다)
const JFR = await import('../src/util/jsonFileRead.js');
const REG = await import('../src/bareos/registry.js');
const BST = await import('../src/bareos/settings.js');
const VH = await import('../src/vmhygiene/settings.js');
const LIVE = await import('../src/routes/api/bareosLive.js');
const { store } = await import('../src/store.js');
const { api } = await import('../src/routes/api.js');

const TABLE = {
  'bareos/groups.js': { how: 'bump', evidence: ['backupRefute11.test.js', 'groupsRev'] },
  'bareos/policy.js': { how: 'bump', evidence: ['backupRefute11.test.js', 'policyRev'] },
  'bareos/registry.js': { how: 'bump', evidence: ['revRecoverySweep11b.test.js', 'registryRev'] },
  'bareos/settings.js': { how: 'bump', evidence: ['revRecoverySweep11b.test.js', 'settingsRev'] },
  'vmclone/store.js': { how: 'bump', evidence: ['backupRefute11b.test.js', 'jobsRev'] },
  'veeam/em/vmStore.js': { how: 'bump', evidence: ['backupRefute11.test.js', 'emVmRev'] },
  'veeam/backupMarks.js': { how: 'enter-leave', evidence: ['backupRefute11.test.js', 'marksRev'] },
  'veeam/em/mapping.js': { how: 'enter-leave', evidence: ['backupRefute11.test.js', 'emMapRev'] },
  'ipam/annotations.js': { how: 'enter-leave', evidence: ['rebutDecideG23.test.js', 'annotationsRev'] },   // 재확인 타이머(armRecheck)가 접근 없이도 다시 적재
  'ipam/overrides.js': { how: 'enter-leave', evidence: ['rebutDecideG23.test.js', 'overridesRev'] },
  // 11c N11c-2: 나올 때만 세대를 올리고 세대 함수가 읽기 오류일 때 적재한다 — bump(예전 표의 enter-leave 는 이름이 틀렸다 · 동작은 같다)
  'ipam/rangePolicies.js': { how: 'bump', evidence: ['readErrorSweep107.test.js', 'policiesRev'] },
  'ipam/settings.js': { how: 'bump', evidence: ['readErrorSweep107.test.js', 'settingsRev'] },
  'vmhygiene/settings.js': { how: 'content', evidence: ['revRecoverySweep11b.test.js', 'vmHygieneSettingsRev'] },
  // v3.110: vcenterConfigGeneration — vCenter 등록부 원문이 바뀔 때만 오른다(같은 원문 · 읽기 오류 동안의 마지막 원문 유지는 그대로). 응답 캐시 열쇠가 아니라
  //   routes/central.js vcCollectModes 의 5초 캐시를 저장 직후 버리는 데만 쓴다 — 읽기 오류 · 회복 판정(unreadable)은 그 캐시가 5초마다 다시 만든다.
  'config.js': { how: 'content', evidence: ['edgeVcAlign3111.test.js', 'vcenterConfigGeneration'] },
  // 읽기 오류 갈래는 스캔 설정(ipam-scan.json — readCfg)의 것이다. scanRev 는 스캔 결과 · 이력 세대다. 스캔 설정을 쓰는 열쇠는 scanDatacenterSource 의 토큰 —
  //   파일 stat(mtime:size)에 **읽기 오류 비트**(11c S11c-1: stat 이 그대로인 회복 — 권한 복구 · 일시 EIO — 에서 토큰이 같아 오류 판정이 남았다)를 더했다.
  'ipam/scanStore.js': { how: 'other-file', evidence: ['readErrRecover11c.test.js', 'currentScanDatacenters', 'ipam/scanDatacenterSource.js'] },
  // 11c S11c-2: 첫 적재의 읽기 오류가 손상처럼 굳었다(다시 읽는 조건 = mtime 변경뿐) → 30초마다 다시 읽고 회복하면 세대 꼬리(r<n>) · 세대 함수가 적재를 먼저 한다
  'servicemap/store.js': { how: 'bump', evidence: ['readErrRecover11c.test.js', 'storeRev'] },
  'bmfolders/store.js': { how: 'bump', evidence: ['readErrRecover11c.test.js', 'storeRev'] },
  'svctree/store.js': { how: 'bump', evidence: ['svcTreeCore.test.js', 'storeRev'] },   // 회복하면 세대 꼬리(r<n>) · 세대 함수가 적재를 먼저 한다
  // 11c N11c-1: storeRevision 이 적재하지 않아 폴러 색인이 회복을 다른 경로의 적재까지 보지 못했다 → 적재를 먼저 한다
  'svcmon/store.js': { how: 'bump', evidence: ['readErrRecover11c.test.js', 'storeRevision'] },
  // 11c: 엣지 push 의 '바뀐 것' 세대 — 다시 읽어 합쳐도 세대 그대로였다(한 시간 전체 전송까지 회복분을 보내지 않음) → 합치면 올리고 · 세대 함수가 미룬 읽기를 먼저 한다
  'inventory/osStore.js': { how: 'bump', evidence: ['realOsStamp3761.test.js', 'osStoreGen'] },
  // VM 성격 수동 지정 — 읽기 오류 동안에는 마지막 지정을 이어 쓰고(세대 그대로) 응답 열쇠(natureGenKey)에 'u' 를 단다. 같은 내용으로 회복하면 'u' 만 빠지고(그 내용의 열쇠),
  //   기동부터 못 읽었으면 회복 때 세대가 오른다. natureScopeRev(st, …) 는 인자로 받은 상태의 판을 고르는 순수 함수다.
  'inventory/natureManual.js': { how: 'content', evidence: ['vmNatureDbg3.test.js', 'natureGenKey'] },
  // 읽기 오류 표지는 서비스 맵 저장소의 것을 503 본문에 옮겨 싣는 것이다(11c 화면 안내). sharedInputRev 는 입력 다시 읽기 횟수(파일이 아니다) ·
  //   응답 열쇠의 저장소 조각은 서비스 맵 storeRev(bump — 위 행)다.
  'routes/api/svcInventory.js': { how: 'other-file', evidence: ['readErrRecover11c.test.js', 'storeRev', 'servicemap/store.js'] },
  // v3.123: vaultGen — 연 키볼트 파일의 번호(응답 캐시 열쇠가 아니라 own.js 가 ‘내가 맞춰 둔 그 파일인가’ 를 묻는 값). 읽지 못하면 손잡이를 놓아 0 이 되고, 다시 열면 언제나 새 번호다.
  'keyvault/db.js': { how: 'bump', evidence: ['keyvaultStore.test.js', 'vaultGen'] },
  'svcmon/trial.js': { how: 'not-gen', evidence: null },
  'invarchive/service.js': { how: 'not-gen', evidence: null },   // v3.86 settingsRev(s) — 인자로 받은 설정의 판 표지(assetmail 과 같은 모양 · 모듈 상태 없음)
  'assetmail/service.js': { how: 'not-gen', evidence: null },   // settingsRev(s) — 인자로 받은 설정의 판 표지(해시 · 모듈 상태 없음). 회복 뒤에는 저장된 판을 다시 읽어 표지가 바뀐다   // latestGeneration(rows) — 점검 결과 행에서 마지막 회차를 고르는 순수 함수
  'veeam/staleAlert.js': { how: 'unused', evidence: null },
};

// 세대 함수 이름 — 끝이 Rev · Revision · Gen · Generation 이거나 그 낱말 하나(portOrPrev 같은 우연한 'rev' 는 대문자 R 이 아니라 빠진다)
const GEN_RE = /export\s+(?:async\s+)?(?:function\s*\*?|const|let)\s+([A-Za-z0-9_$]*(?:Rev|Revision|Gen|Generation)|rev|gen|revision|generation)\b/g;
// 읽기 오류 갈래 — 공용 읽기의 kind · 저장소가 다는 표지 · '읽기 실패' 문구 · ENOENT 만 '없음' 으로 가르는 갈래
const READ_RE = /read-error|\.readError\(|readError:\s*true|읽기 실패|'ENOENT'|"ENOENT"/;
const genNames = (src) => [...new Set([...src.matchAll(GEN_RE)].map((m) => m[1]))];
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

test('전수 — 세대 함수를 내보내고 읽기 오류 갈래가 있는 저장소는 모두 표에 있다(새 저장소는 분류 · 근거를 달아야 한다)', () => {
  const found = [];
  for (const f of walk(SRC)) {
    const src = stripComments(fs.readFileSync(f, 'utf8'));
    if (!genNames(src).length) continue;
    if (!READ_RE.test(src)) continue;
    found.push(path.relative(SRC, f).split(path.sep).join('/'));
  }
  found.sort();
  assert.deepEqual(found, Object.keys(TABLE).sort(), '소스에서 찾은 목록과 표가 다르다 — 새 저장소면 회복 때 세대가 바뀌는지 확인하고 분류를 단다');
});

test('전수 — 근거 시험 파일이 있고 그 세대 함수 이름을 부른다 · unused 는 정말 열쇠에 쓰지 않는다', () => {
  for (const [file, row] of Object.entries(TABLE)) {
    if (row.how === 'not-gen') {
      const src = stripComments(fs.readFileSync(path.join(SRC, file), 'utf8'));
      for (const n of genNames(src)) assert.match(src, new RegExp(`export\\s+function\\s+${escRe(n)}\\s*\\(\\s*[A-Za-z_$]`), `${file} ${n}: 인자를 받는 함수(행을 거르는 순수 함수)여야 not-gen 이다`);
      continue;
    }
    if (row.how === 'unused') {
      const src = stripComments(fs.readFileSync(path.join(SRC, file), 'utf8'));
      const names = genNames(src);
      assert.ok(names.length, `${file}: 세대 함수`);
      for (const f of walk(SRC)) {
        if (f === path.join(SRC, file)) continue;
        const other = stripComments(fs.readFileSync(f, 'utf8'));
        for (const n of names) assert.ok(!new RegExp(`\\b${n}\\b`).test(other), `${file} ${n} 를 ${path.relative(SRC, f)} 가 쓴다 — unused 가 아니다(회복 처리 후 분류를 바꿀 것)`);
      }
      continue;
    }
    const [tf, fn, mod = file] = row.evidence;
    const p = path.join(HERE, tf);
    assert.ok(fs.existsSync(p), `${file}: 근거 시험 ${tf} 가 있다`);
    const body = stripComments(fs.readFileSync(p, 'utf8'));
    assert.match(body, new RegExp(`\\b${escRe(fn)}\\b`), `${file}: ${tf} 가 ${fn} 를 부른다`);
    // 11c N11c-2(변이 T2): 이름만 보면 같은 이름의 다른 모듈(bareos/settings · ipam/settings 의 settingsRev) 시험으로도 통과했다 — 그 모듈을 가져오는가
    const stem = escRe(mod.replace(/\.js$/, ''));
    assert.match(body, new RegExp(`(?:src/${stem}\\.js|fresh\\(['"]${stem}\\.js['"])`), `${file}: ${tf} 가 ${mod} 를 가져온다(src/${mod} 또는 fresh('${mod}'))`);
  }
});

// ── 행동: 이번에 고친 원장 · 설정 + 근거가 따로 없던 VM 위생 ─────────────────────────────────

const CF = (n) => path.join(process.env.CONFIG_DIR, n);
let clock = Date.now();
let srv; let base;
before(async () => {
  await store.refresh?.().catch?.(() => {});
  JFR._setJsonFileLoadClockForTest(() => clock);
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: 'full', role: 'admin', scope: null }; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => { srv?.close(); JFR._setJsonFileLoadClockForTest(null); });

const quiet = async (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.log = l; } };
/** 파일 자리에 폴더(EISDIR — 실제 읽기 오류) · 원본은 옆에 · 적재본 없음(reset). fix(kind) 가 'ok' · 'missing' 으로 회복시킨다(재읽기 간격을 넘긴다). */
function breakFile(name, reset) {
  const f = CF(name); const keep = `${f}.s11b`;
  fs.renameSync(f, keep);
  fs.mkdirSync(f);
  reset();
  const fix = (kind = 'ok') => {
    fs.rmSync(f, { recursive: true, force: true });
    if (kind === 'ok') fs.renameSync(keep, f);
    clock += JFR.READ_RETRY_MS + 1;
  };
  fix.restore = () => {
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) fs.rmSync(f, { recursive: true, force: true });
    if (fs.existsSync(keep)) { fs.rmSync(f, { force: true }); fs.renameSync(keep, f); }
    reset();
  };
  return fix;
}

const BUMP = [
  { name: 'bareos-jobs.json', reset: () => REG._resetForTest(), rev: () => REG.registryRev(), err: () => REG.registryLoadError(), body: JSON.stringify({ jobs: [], retired: [] }) },
  { name: 'bareos.json', reset: () => BST._resetForTest(), rev: () => BST.settingsRev(), err: () => BST.settingsLoadError(), body: JSON.stringify({ version: 2, directors: [], sites: [] }) },
];
test('시험 전제 — 원장 · 설정 파일 이름이 저장소의 것과 같다', () => {
  const reg = fs.readFileSync(path.join(SRC, 'bareos/registry.js'), 'utf8');
  const st = fs.readFileSync(path.join(SRC, 'bareos/settings.js'), 'utf8');
  assert.match(reg, /'bareos-jobs\.json'/);
  assert.match(st, /'bareos\.json'/);
});
for (const s of BUMP) {
  for (const kind of ['ok', 'missing']) {
    test(`bump ${s.name} — 읽기 오류 → ${kind === 'ok' ? '정상' : '없음'}: 세대 함수 하나만 불러도 바뀐다 · 오류 동안(간격 뒤에도) 그대로 · 한 번만`, () => quiet(() => {
      fs.writeFileSync(CF(s.name), s.body);
      const fix = breakFile(s.name, s.reset);
      try {
        const r0 = s.rev();
        assert.ok(s.err()?.readError, '시험 전제: 읽기 오류');
        assert.equal(s.rev(), r0, '읽기 오류 동안 세대 그대로');
        clock += JFR.READ_RETRY_MS + 1;
        assert.equal(s.rev(), r0, '간격이 지나도 아직 오류면 그대로(열쇠가 헛돌지 않는다)');
        fix(kind);
        const r1 = s.rev();
        assert.notEqual(r1, r0, `회복하면 세대가 바뀐다(${r0} → ${r1})`);
        assert.equal(s.rev(), r1, '한 번만');
        assert.equal(s.err(), null, '회복: 오류 없음');
      } finally { fix.restore(); }
    }));
  }
  test(`bump ${s.name} — 읽기 오류 없이 다시 적재하면 세대를 올리지 않는다(예전 그대로)`, () => quiet(() => {
    fs.writeFileSync(CF(s.name), s.body);
    s.reset();
    const r0 = s.rev();
    s.reset();
    assert.equal(s.rev(), r0);
  }));
}

test('열쇠 — 진행 화면 세대(liveGen: 원장 g · 설정 s — 못 읽음 비트 없음)도 회복을 본다', () => quiet(() => {
  for (const s of BUMP) {
    fs.writeFileSync(CF(s.name), s.body);
    const fix = breakFile(s.name, s.reset);
    try {
      const k0 = LIVE.liveGen();
      assert.equal(LIVE.liveGen(), k0, `${s.name}: 오류 동안 그대로`);
      fix('ok');
      assert.notEqual(LIVE.liveGen(), k0, `${s.name}: 회복하면 진행 화면 열쇠가 바뀐다`);
    } finally { fix.restore(); }
  }
}));

test('라우트 — Bareos 풀(원장 못 읽음 비트가 없는 열쇠): 원장 오류 동안 두 번 받은 뒤 회복하면 같은 주소가 새 열쇠', () => quiet(async () => {
  const get = async (p) => { const r = await fetch(`${base}${p}`); await r.text(); assert.equal(r.status, 200, p); const e = r.headers.get('etag') || ''; assert.ok(e, 'ETag(열쇠 해시)'); return e; };
  const s = BUMP[0];
  fs.writeFileSync(CF(s.name), s.body);
  s.reset();
  const fix = breakFile(s.name, s.reset);
  try {
    const e1 = await get('/tools/bareos-summary/pools?t=s11b');
    assert.equal(await get('/tools/bareos-summary/pools?t=s11b'), e1, '오류 동안 같은 열쇠');
    fix('ok');
    assert.notEqual(await get('/tools/bareos-summary/pools?t=s11b'), e1, '회복: 같은 주소가 새 열쇠(원장 세대가 열쇠에 실린다)');
  } finally { fix.restore(); }
}));

test('content vm-hygiene.json — 읽기 오류 동안 세대 unreadable · 회복하면 내용 세대(세대 함수 하나만으로)', () => quiet(() => {
  fs.writeFileSync(CF('vm-hygiene.json'), JSON.stringify({}));
  VH._resetVmHygieneSettings();
  const ok0 = VH.vmHygieneSettingsRev();
  assert.notEqual(ok0, 'unreadable', '시험 전제: 읽힘');
  const fix = breakFile('vm-hygiene.json', () => VH._resetVmHygieneSettings());
  try {
    assert.equal(VH.vmHygieneSettingsRev(), 'unreadable');
    assert.match(VH.vmHygieneJudgeRev(), /^unreadable\.h/);
    clock += JFR.READ_RETRY_MS + 1;
    assert.equal(VH.vmHygieneSettingsRev(), 'unreadable', '간격 뒤에도 아직 오류면 그대로');
    fix('ok');
    assert.equal(VH.vmHygieneSettingsRev(), ok0, '회복: 내용 세대(오류 전과 같은 내용이면 같은 값 — unreadable 과 다르다)');
  } finally { fix.restore(); }
}));

// 11c N11c-3: 정책 · 풀 열쇠의 설정 세대 조각(s${settingsRev()})을 지키는 시험이 없었다(변이 K09 · K13 생존) — 회복은 u 비트가 보지만
//   평소 설정 저장(공통 기본값 · 사이트 매핑) 뒤에는 TTL 동안 옛 응답이 같은 주소로 나간다. 저장 하나로 두 주소의 열쇠가 바뀌는지 본다.
test('열쇠 — Bareos 정책 · 풀: 평소 설정 저장(공통 기본값) 뒤 같은 주소가 새 열쇠(설정 세대 조각)', () => quiet(async () => {
  const get = async (p) => { const r = await fetch(`${base}${p}`); await r.text(); assert.equal(r.status, 200, p); const e = r.headers.get('etag') || ''; assert.ok(e, `ETag(열쇠 해시) ${p}`); return e; };
  fs.writeFileSync(CF('bareos.json'), JSON.stringify({ version: 2, directors: [], sites: [], defaults: { jobDefs: 'DefaultJob' } }));
  BST._resetForTest();
  const urls = ['/tools/bareos-summary/pools?t=n11c3', '/tools/bareos-summary/policy?t=n11c3'];
  const e0 = []; for (const u of urls) e0.push(await get(u));
  for (const [i, u] of urls.entries()) assert.equal(await get(u), e0[i], `시험 전제: 저장 전에는 같은 열쇠 ${u}`);
  const r0 = BST.settingsRev();
  BST.saveSettings({ defaults: { jobDefs: 'OtherJob' } });
  assert.notEqual(BST.settingsRev(), r0, '시험 전제: 저장이 설정 세대를 올린다');
  for (const [i, u] of urls.entries()) assert.notEqual(await get(u), e0[i], `설정 저장 뒤 ${u} 가 옛 열쇠 — 설정 세대가 열쇠에 없다`);
}));
