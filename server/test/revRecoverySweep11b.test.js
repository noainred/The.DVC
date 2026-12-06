/**
 * revRecoverySweep11b.test.js — 보안 잔여 11-27 화면 반증 11b(구조): '읽기 오류에서 회복해도 세대 그대로' 부류 전수 표.
 *
 * 같은 부류가 세 회차 연속 다른 저장소에서 나왔다(10회차 그룹 → 11회차 백업 표시 · 정책 수집본 · EM 매핑 · EM VM → 11b 복제 잡).
 *   공용 읽기(util/jsonFileRead.js · registryCore read)는 읽기 오류 동안 빈 값을 **캐시하지 않고** 돌려준다 — 그 값으로 계산한 응답은 '못 읽음' 판이고,
 *   응답 캐시 열쇠(memoJson extraKey · genKey)에 든 세대가 회복 때 바뀌지 않으면 회복 뒤에도 TTL 동안 그 판이 같은 주소로 나간다.
 *   이 파일은 '세대 함수를 내보내고 읽기 오류 갈래가 있는 저장소' 를 소스에서 모두 찾아 아래 표와 대조한다 — 새 저장소가 표 없이 들어오면 실패한다.
 *
 * 분류(how):
 *   bump        읽기 오류를 본 뒤 적재(정상 · 없음 · 손상)가 끝나면 세대를 한 번 올리고, 세대 함수가 적재를 먼저 한다(groups.js 규칙).
 *   enter-leave 적재가 오류에 들어갈 때 · 나올 때 세대를 올리고, 세대 함수가 적재를 먼저 한다(또는 재확인 타이머가 다시 적재한다).
 *   content     세대가 내용에서 나온다 — 읽기 오류 동안 'unreadable', 회복하면 내용 해시(세대 함수가 적재를 먼저 한다).
 *   other-file  읽기 오류 갈래는 세대가 가리키지 않는 다른 파일의 것이다 — 그 파일을 쓰는 열쇠는 따로(근거 칸).
 *   unused      세대를 응답 캐시 열쇠에 쓰는 곳이 없다(이 파일이 소스로 확인 — 쓰기 시작하면 실패).
 * evidence 는 그 동작을 실제로 부르는 시험 파일 · 세대 함수 이름이다(파일에 그 이름이 있어야 한다). 이 파일이 직접 보는 것은 아래 행동 시험(원장 · 설정 · VM 위생).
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
  'ipam/rangePolicies.js': { how: 'enter-leave', evidence: ['readErrorSweep107.test.js', 'policiesRev'] },
  'ipam/settings.js': { how: 'enter-leave', evidence: ['readErrorSweep107.test.js', 'settingsRev'] },
  'vmhygiene/settings.js': { how: 'content', evidence: ['revRecoverySweep11b.test.js', 'vmHygieneSettingsRev'] },
  // 읽기 오류 갈래는 스캔 설정(ipam-scan.json — readCfg)의 것이다. scanRev 는 스캔 결과 · 이력 세대이고, 스캔 설정을 쓰는 열쇠는 파일 stat 토큰(scanDatacenterSource CFG_FILES)이다.
  'ipam/scanStore.js': { how: 'other-file', evidence: ['audit2733j_scanInfo.test.js', 'scanRev'] },
  'veeam/staleAlert.js': { how: 'unused', evidence: null },
};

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
    if (!/export\s+(?:function|const)\s+[A-Za-z]*Rev\b/.test(src)) continue;
    if (!/read-error|\.readError\(/.test(src)) continue;
    found.push(path.relative(SRC, f).split(path.sep).join('/'));
  }
  found.sort();
  assert.deepEqual(found, Object.keys(TABLE).sort(), '소스에서 찾은 목록과 표가 다르다 — 새 저장소면 회복 때 세대가 바뀌는지 확인하고 분류를 단다');
});

test('전수 — 근거 시험 파일이 있고 그 세대 함수 이름을 부른다 · unused 는 정말 열쇠에 쓰지 않는다', () => {
  for (const [file, row] of Object.entries(TABLE)) {
    if (row.how === 'unused') {
      const src = stripComments(fs.readFileSync(path.join(SRC, file), 'utf8'));
      const names = [...src.matchAll(/export\s+(?:function|const)\s+([A-Za-z]*Rev)\b/g)].map((m) => m[1]);
      assert.ok(names.length, `${file}: 세대 함수`);
      for (const f of walk(SRC)) {
        if (f === path.join(SRC, file)) continue;
        const other = stripComments(fs.readFileSync(f, 'utf8'));
        for (const n of names) assert.ok(!new RegExp(`\\b${n}\\b`).test(other), `${file} ${n} 를 ${path.relative(SRC, f)} 가 쓴다 — unused 가 아니다(회복 처리 후 분류를 바꿀 것)`);
      }
      continue;
    }
    const [tf, fn] = row.evidence;
    const p = path.join(HERE, tf);
    assert.ok(fs.existsSync(p), `${file}: 근거 시험 ${tf} 가 있다`);
    assert.match(fs.readFileSync(p, 'utf8'), new RegExp(`\\b${fn}\\b`), `${file}: ${tf} 가 ${fn} 를 부른다`);
  }
});

// ── 행동: 이번에 고친 원장 · 설정 + 근거가 따로 없던 VM 위생 ─────────────────────────────────
const JFR = await import('../src/util/jsonFileRead.js');
const REG = await import('../src/bareos/registry.js');
const BST = await import('../src/bareos/settings.js');
const VH = await import('../src/vmhygiene/settings.js');
const LIVE = await import('../src/routes/api/bareosLive.js');
const { store } = await import('../src/store.js');
const { api } = await import('../src/routes/api.js');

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
