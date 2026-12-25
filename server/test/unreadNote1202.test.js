/**
 * unreadNote1202.test.js — 랙 17회차 F1 · F2(재현): '못 읽음' 안내의 조치를 오류 종류로.
 *   F1(그 전부터): 16회차 P16-2 가 서버 503 문구를 고쳤지만 Bareos 화면은 웹에 박은 '(손상본 보존)' 배너를 띄웠다 — 읽기 오류(EISDIR)에도
 *     '손상본 보존' 과 'EISDIR' 가 한 줄에 맞부딪쳤다(그룹 탭은 원장 오류면 쓰기를 잠가 서버 문구가 화면에 닿지 않았다). 같은 꼴이 Bareos 모듈 · 집중 모니터링 ·
 *     Veeam 메일 · 주기 점검 · 서비스 모니터 배정에도 있었다. 읽기 오류는 원본을 옮기지 않아 **보존본이 없다**.
 *   F2(16회차가 만든 시험 공백): P16-2 문구 13곳 중 11곳은 되돌려도 시험이 깨지지 않았다(변이 5종 생존).
 *   이 시험: ① 실제 라우터(읽기 오류 설정 폴더)로 응답 문구 · 화면용 표지(readError) ② 고정 문구 훑기(서버 · 웹 — 오류 종류를 가르지 않는 '손상본 보존' 류 글자를 막는다).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { stripComments } from './_stripComments.js';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'unreadnote-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'mock', API_RATE_DISABLED: 'true', SNAPHIST_DB_PATH: path.join(DIR, 'snap-history.db') });
delete process.env.CENTRAL_URL;
// 읽기 오류(EISDIR — 원본은 그대로 · 보존본 없음) — 모듈이 처음 읽기 전에 만든다
for (const f of ['bareos-jobs.json', 'bareos-groups.json', 'storage-devices.json', 'bareos-health.json', 'bareos-digest.json', 'focusmon-targets.json',
  'backup-stale-alert.json', 'periodic-report.json', 'bareos-policy.json', 'central-svcmon-assign.json', 'focusmon-alert-rules.json', 'focusmon-audit-settings.json']) fs.mkdirSync(path.join(DIR, f));   // 18회차 F18-4 — 배선 단언 더함
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-1', name: 'Seoul', host: '127.0.0.1' }] }));

const express = (await import('express')).default;
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const { compression } = await import('../src/util/compress.js');
const { persistent503Header } = await import('../src/util/persistent503.js');
const { store } = await import('../src/store.js');
store.snapshot = { ...store.snapshot, initial: false, generatedAt: new Date().toISOString(), source: 'mock', vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected' }], hosts: [], datastores: [], alarms: [], networks: [], vms: [] };
const { api } = await import('../src/routes/api.js');
const { svcmonRouter } = await import('../src/routes/svcmon.js');
const USER = { username: 'fadm', role: 'admin' };
const app = express();
app.use(queryNormalizer()); app.use(compression()); app.use(persistent503Header()); app.use(express.json());
app.use((req, _res, next) => { req.user = USER; next(); });
app.use('/api/svcmon', svcmonRouter);
app.use('/api', api);
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => res.status(Number(err?.status) || 500).json({ ok: false, error: 'internal error' }));
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const PORT = srv.address().port;
test.after(() => { srv.close(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

function send(method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method, headers: { 'accept-encoding': 'gzip', ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      const parts = []; res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(parts); if (res.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf);
        let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch { /* 엑셀 등 */ }
        resolve({ status: res.statusCode, body: j });
      });
    });
    req.setTimeout(20_000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data); req.end();
  });
}
const READ_SHORT = /읽기 오류 — 원본 그대로 · 파일 권한 · 소유자 · 디스크 확인/;
const READ_LONG = /읽기 오류입니다\(원본은 그대로 있습니다\)\. 파일 권한 · 소유자 · 디스크를 확인하세요/;
const textOf = (r) => [r.body?.reason, r.body?.error, r.body?.detail].filter((x) => typeof x === 'string').join(' | ');   // 집중 모니터링은 reason = 영문 표지 · detail = 사람 글

test('F2: 읽기 오류 503 문구 — Bareos DR 점검 · 복원 검증 결과 · 스토리지 엑셀 · 집중 모니터링(보존본을 찾게 하지 않는다)', async () => {
  const cases = [
    ['GET', '/api/tools/bareos-backup/dr/check?vcenterId=vc-1', undefined, READ_SHORT],
    ['GET', '/api/tools/bareos-backup/rehearsal', undefined, READ_SHORT],
    ['GET', '/api/tools/storage-usage/xlsx', undefined, READ_LONG],
    ['GET', '/api/tools/focus-mon', undefined, READ_LONG],
  ];
  for (const [m, url, body, re] of cases) {
    const r = await send(m, url, body);
    const t = textOf(r);
    assert.equal(r.status, 503, `${m} ${url}: ${JSON.stringify(r.body)}`);
    assert.match(t, re, `${url}: ${t}`);
    assert.doesNotMatch(t, /손상본 보존|손상본을 확인|손상 보존본|corrupt/, `${url}: 읽기 오류에 보존본을 말하지 않는다 — ${t}`);
  }
});

test('F1: 화면용 표지 — Bareos 목록 · 그룹 트리 · 진행 현황 · 사전 점검 · 요약 메일 응답에 readError(화면이 괄호 말을 가른다)', async () => {
  const list = await send('GET', '/api/tools/bareos-backup');
  assert.equal(list.status, 200, `목록 ${list.status} ${JSON.stringify(list.body).slice(0, 300)}`);
  assert.equal(list.body?.registryLoadError?.readError, true, `목록: ${JSON.stringify(list.body?.registryLoadError)}`);
  const tree = await send('GET', '/api/tools/bareos-backup/groups/tree?vcenterId=vc-1');
  assert.equal(tree.status, 200, JSON.stringify(tree.body).slice(0, 300));
  assert.equal(tree.body.groupsLoadError, true); assert.equal(tree.body.groupsReadError, true);
  assert.equal(tree.body.registryLoadError, true); assert.equal(tree.body.registryReadError, true);
  const live = await send('GET', '/api/tools/bareos-backup/live');
  assert.equal(live.status, 200, JSON.stringify(live.body).slice(0, 300));
  assert.equal(live.body.registryLoadError, true); assert.equal(live.body.registryReadError, true);
  const hs = await send('GET', '/api/tools/bareos-backup/health/settings');
  assert.equal(hs.status, 200, JSON.stringify(hs.body).slice(0, 300));
  assert.equal(hs.body.loadError, true); assert.equal(hs.body.loadReadError, true);
  const dg = await send('GET', '/api/tools/bareos-backup/digest');
  assert.equal(dg.status, 200, JSON.stringify(dg.body).slice(0, 300));
  assert.equal(dg.body.loadError, true); assert.equal(dg.body.loadReadError, true);
  // 저장 거절 문구도(사전 점검 · 요약 메일 설정 — 모듈의 throw)
  const hp = await send('PUT', '/api/tools/bareos-backup/health/settings', { enabled: true });
  assert.ok(hp.status >= 400, JSON.stringify(hp.body));
  assert.match(textOf(hp), READ_LONG, textOf(hp)); assert.doesNotMatch(textOf(hp), /손상본/);
});

// ── 고정 문구 훑기 ──
// 오류 종류를 가르지 않은 '보존본' 조치 글자. 18회차 F18-2 · F18-4(재현): 세 낱말만 보아 '손상본(…)을 확인' · '손상본은 … 보존돼' 를 놓쳤고, 예외 지문이 **줄 머리**만 보아
//   한 줄 JSX 배너의 판정(삼항)을 지워 옛 글로 되돌려도 통과했다. 이제 ① 이번에 손댄 모듈(SCOPE)은 넓은 어휘 · 그 밖은 세 낱말 ② 예외는 [파일, 그 줄에 모두 있어야 할 조각들]
//   — 판정 조건(readError 등)과 손상 갈래 글을 함께 대조한다(조건을 지우면 예외가 풀려 잡힌다).
const FIXED = /손상본 보존|손상본을 확인|손상 보존본을 확인/;
const WIDE = /손상본|보존본|corrupt\.\*/;
const SCOPE = [/^server\/src\/bareos\//, /^server\/src\/focusmon\//, /^server\/src\/routes\/api\/(bareos|focusMon|storageUsage)/, /^server\/src\/central\/(svcmonAssign|focusMonEdge)/,
  /^server\/src\/routes\/svcmon\/edge\.js$/, /^server\/src\/veeam\/staleAlert\.js$/, /^server\/src\/periodic\//,
  /^web\/src\/views\/tools\/(Bareos|BackupSummaryAlert|FocusMonAudit)/, /^web\/src\/views\/BareosSettingsPage\.jsx$/, /^web\/src\/views\/svcmon\/AssignTab\.jsx$/];
const CW = 'console.warn(`[';
const ALLOW = [
  ['server/src/util/registryCore.js', ["return short ? '손상본 보존' : `손상 보존본("]],          // unreadableNote — 판정 코어(앞 줄 readError 갈래의 뒤 · 갈래는 P16-2 단위 시험이 고정)
  ['web/src/views/loadErrorText.js', ['return rd ?', "'손상본 보존'"]],                                       // keptNote — 화면 판정
  // 손상 갈래가 확실한 자리(preserveCorrupt 바로 뒤 catch · corrupt 판정 뒤 · 실제로 옮긴 감사 기록)
  ['server/src/bareos/digest.js', [CW, '손상본을 보존했습니다']], ['server/src/bareos/edgeStore.js', [CW, '손상본을 보존하고']], ['server/src/bareos/groups.js', [CW, '손상본을 보존했습니다']],
  ['server/src/bareos/health.js', [CW, '손상본을 보존했습니다']], ['server/src/bareos/policy.js', [CW, '손상본을 보존하고']], ['server/src/bareos/registry.js', [CW, '손상본을 보존했습니다']],
  ['server/src/bareos/rehearsal.js', [CW, '손상본을 보존했습니다']], ['server/src/bareos/settings.js', [CW, '손상본을 보존하고']],
  ['server/src/veeam/staleAlert.js', ["if (r.kind === 'corrupt') console.warn(", '손상본을']],
  ['server/src/bareos/settings.js', ['return le && !le.readError && resetCorrupt !== true ?', '손상돼 보존본(bareos.json.corrupt.*)으로 옮긴 상태라']],   // 화면 반증 7회차 S7-1 — 손상 갈래만(읽기 오류 제외 조건과 한 줄)
  ['server/src/bareos/install/bundleSource.js', ["_loadErr = '번들 설정 파일을 읽지 못해 기본값으로 둡니다(손상본 보존).'"]],   // JSON 해석 실패 catch — 읽기 오류는 위 갈래
  ['server/src/periodic/service.js', ['corruptKept: true', '손상 보존본만 남아 있습니다']],                     // 파일 없이 보존본만(corrupt-only)
  ['server/src/focusmon/registry.js', ["return { ok: false, code: 'registry-unreadable', reason: '집중 모니터링 등록부(focusmon-targets.json)를 읽지 못해 저장하지 않았습니다 — 손상 보존본을 확인하세요.'"]],   // e.readError 갈래 뒤
  ['server/src/bmusage/poller.js', ["const why = existed ? '손상본 보존'"]],
  ['server/src/routes/api/bmFolders.js', ["const r = resetCorrupt(); audit('bm-folders', `손상본 보존:"]], ['server/src/routes/api/svcInventory.js', ["const r = resetCorrupt(); audit('service-map', `손상본 보존:"]],
  ['server/src/routes/api/svcTree.js', ["const r = resetCorrupt(); audit('svc-tree.json', `손상본 보존:"]],   // 읽기 오류면 위 갈래(409)에서 끝난다
  ['server/src/sanswitch/storagePerfNotifyStore.js', ['console.warn(`[san-storage-notify]', '손상본 보존 · 알림 중지']],
  ['server/src/sanswitch/storagePerfReportMail.js', ['console.warn(`[san-storage-report]', '손상본 보존 · 정기 발송 중지']],
  ['server/src/storage/usageMail.js', ['console.warn(`[storage-usage-mail]', '손상본 보존 — 저장·정기 발송 중지']],
  ['server/src/sshaccess/check.js', [": '손상 보존본을 확인하세요 — 그동안 키로 접속하지 않습니다.'"]],          // storeErr.readError 삼항의 손상 갈래
  ['web/src/views/tools/bmIdleText.js', ["if (s.unreadable) return `${s.node || '이 노드'} — 결과 파일을 읽지 못했습니다(손상본 보존"]],   // readError 갈래 뒤
  ['web/src/views/tools/SvcInventory.jsx', ['{un.reset ?', '초기화(손상본 보존)']],         // 실제로 옮기는 단추 — un = storeUnreadNote(읽기 오류면 reset false · 화면 반증 11c)
  // 오류 종류로 가르는 화면 줄 — 판정 조건 + 손상 갈래 글
  ['web/src/views/tools/FocusMonAuditInstall.jsx', ['{ins.settings.errorRead ?', "'손상 보존본을 확인하세요.'"]],
  ['web/src/views/svcmon/AssignTab.jsx', ['{data.loadError.readError ?', '손상 보존본을 확인하세요.']],
  ['web/src/views/tools/BackupSummaryAlert.jsx', ['unreadFixText({ readError: alert.unreadableRead === true }', "corrupt: '손상본(backup-stale-alert.json.corrupt.*)을 확인하세요.'"]],
  ['web/src/views/tools/BareosSummaryTool.jsx', ['{data.registryReadError ? keptNote(null, true) :', "'손상본은 설정 폴더에 보존돼 있습니다'"]],
  ['web/src/views/tools/BareosDetailTool.jsx', ['{data.registryReadError ? keptNote(null, true) :', "'손상본은 설정 폴더에 보존돼 있습니다'"]],
  ['web/src/views/tools/BareosPolicyTab.jsx', ['{data.groupsReadError ? keptNote(null, true) :', "'손상본 bareos-groups.json.corrupt.* 확인'"]],
];
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'dist') walk(p, out); } else if (/\.(js|jsx|mjs)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}
function fixedHits() {
  const hits = [];
  for (const sub of ['server/src', 'web/src']) {
    for (const f of walk(path.join(ROOT, sub))) {
      const rel = path.relative(ROOT, f).split(path.sep).join('/');
      const re = SCOPE.some((r) => r.test(rel)) ? WIDE : FIXED;
      const lines = stripComments(fs.readFileSync(f, 'utf8')).split('\n');
      lines.forEach((l, i) => { if (re.test(l)) hits.push({ rel, line: i + 1, text: l.trim() }); });
    }
  }
  return hits;
}
const allowed = (h) => ALLOW.some(([f, parts]) => h.rel === f && parts.every((x) => h.text.includes(x)));
test('F2 · F18-4: 고정 문구 훑기 — 보존본 조치 글자는 공용 판정과 지문(판정 조건 + 손상 갈래 글) 예외에만 · 손댄 모듈은 넓은 어휘', () => {
  const hits = fixedHits();
  const bad = hits.filter((h) => !allowed(h));
  assert.deepEqual(bad.map((h) => `${h.rel}:${h.line} ${h.text.slice(0, 140)}`), [], '읽기 오류(보존본 없음)에도 보존본을 말하는 고정 글 — util/registryCore.js unreadableNote · web views/loadErrorText.js keptNote · unreadFixText 를 쓰세요');
  for (const [f, parts] of ALLOW) assert.ok(hits.some((h) => h.rel === f && parts.every((x) => h.text.includes(x))), `낡은 예외: ${f} — ${parts.join(' + ').slice(0, 80)}`);
});
test('F2 · F18-4: 훑기 자체 — 합성 꼴 · 지문은 판정 조건이 빠지면 풀린다(헛통과 방지)', () => {
  const s = stripComments("// 주석 안 '손상본 보존' 은 무시\nthrow fail('x', '원장을 읽지 못했습니다(손상본 보존).');\nconst a = `— 손상 보존본을 확인하세요`;\n");
  assert.equal(s.split('\n').filter((l) => FIXED.test(l)).length, 2);
  assert.ok(WIDE.test("— 손상본(backup-stale-alert.json.corrupt.*)을 확인하세요.") && WIDE.test('손상본은 설정 폴더에 보존돼 있습니다') && !FIXED.test('손상본은 설정 폴더에 보존돼 있습니다'));
  const row = { rel: 'web/src/views/svcmon/AssignTab.jsx', text: "{data?.loadError && <div>… 먼저 중앙 설정 디렉터리의 손상 보존본을 확인하세요.</div>}" };
  assert.equal(allowed(row), false, '삼항(readError)을 지운 옛 배너는 예외가 아니다');
});

// ── 18회차 F18-1 · F18-2 · F18-4: 배선(로더의 readError · 응답 표지 · 문구) ──
test('F18-2 · F18-4: 읽기 오류 표지가 응답에 — Veeam 메일 설정 · Bareos 요약 · 정책 · 풀 · 배정 · 그리고 저장 거절 문구', async () => {
  const al = await send('GET', '/api/tools/backup-summary/alert');
  assert.equal(al.status, 200, JSON.stringify(al.body).slice(0, 200));
  assert.equal(al.body.unreadable, true); assert.equal(al.body.unreadableRead, true);
  const ap = await send('PUT', '/api/tools/backup-summary/alert', { enabled: false });
  assert.ok(ap.status >= 400, JSON.stringify(ap.body)); assert.match(textOf(ap), READ_LONG, textOf(ap)); assert.doesNotMatch(textOf(ap), /손상본|보존본/);
  const pr = await send('PUT', '/api/tools/periodic-report/settings', { enabled: false });
  assert.equal(pr.status, 409, JSON.stringify(pr.body)); assert.match(textOf(pr), READ_LONG, textOf(pr)); assert.doesNotMatch(textOf(pr), /손상본|보존본/);
  const sm = await send('GET', '/api/tools/bareos-summary');
  assert.equal(sm.status, 200, JSON.stringify(sm.body).slice(0, 200));
  assert.equal(sm.body.registryUnreadable, true); assert.equal(sm.body.registryReadError, true);
  const po = await send('GET', '/api/tools/bareos-summary/policy');
  assert.equal(po.status, 200, JSON.stringify(po.body).slice(0, 200));
  assert.equal(po.body.groupsUnreadable, true); assert.equal(po.body.groupsReadError, true); assert.equal(po.body.loadReadError, true);
  const pl = await send('GET', '/api/tools/bareos-summary/pools');
  assert.equal(pl.status, 200, JSON.stringify(pl.body).slice(0, 200)); assert.equal(pl.body.loadReadError, true);
  const as = await send('GET', '/api/svcmon/assign');
  assert.equal(as.status, 200, JSON.stringify(as.body).slice(0, 200)); assert.equal(as.body.loadError?.readError, true);
  const dg = await send('PUT', '/api/tools/bareos-backup/digest', { enabled: false });
  assert.ok(dg.status >= 400, JSON.stringify(dg.body)); assert.match(textOf(dg), READ_LONG, textOf(dg)); assert.doesNotMatch(textOf(dg), /손상본|보존본/);
});
test('F18-1 · F18-4: 모듈 배선 — 알림 규칙 로더의 readError(간격 뒤 다시 읽어 풀림) · 설치 설정 errorRead · 엣지 집중 모니터링 동기화 · 배정 동기화 문구', async () => {
  const AL = await import('../src/focusmon/alerts.js');
  const w = AL.writeRule('create', { name: '시험', metric: 'cpu', op: '>', value: 90 });
  assert.equal(w.ok, false); assert.match(w.reason, READ_LONG, w.reason); assert.doesNotMatch(w.reason, /보존본|corrupt/);
  assert.equal(AL.rulesLoadError()?.readError, true);
  fs.rmSync(path.join(DIR, 'focusmon-alert-rules.json'), { recursive: true, force: true });
  fs.writeFileSync(path.join(DIR, 'focusmon-alert-rules.json'), '{"rules":[]}');
  assert.ok(AL.rulesLoadError(), '간격 안에는 디스크를 보지 않는다(같은 오류)');
  const realNow = Date.now; Date.now = () => realNow() + 31_000;
  try { assert.equal(AL.rulesLoadError(), null, '간격 뒤 다시 읽어 풀린다(예전에는 재시작 전까지 빈 목록 캐시)'); } finally { Date.now = realNow; }
  const ST = await import('../src/focusmon/audit/settings.js');
  assert.equal(ST.installSettingsView().errorRead, true);
  const FE = await import('../src/central/focusMonEdge.js');
  const e = FE.handleEdgeSync('edge-a', {});
  assert.equal(e.ok, false); assert.match(e.reason, READ_SHORT, e.reason); assert.doesNotMatch(e.reason, /손상/);
  const SY = await import('../src/central/svcmonAssignSync.js');
  const r = SY.syncByAgentAssignments(['edge-a']);
  assert.equal(r[0]?.ok, false); assert.match(r[0].reason, READ_SHORT, r[0].reason); assert.doesNotMatch(r[0].reason, /손상/);
});
test('F18-3: 주기 점검 설정 — 읽기 오류 뒤 같은 프로세스에서 손상 내용을 만나면 보존한다(안내가 가리키는 보존본이 실제로 있다)', async () => {
  const { _setJsonFileLoadClockForTest } = await import('../src/util/jsonFileRead.js');
  const svc = await import('../src/periodic/service.js');
  const f = path.join(DIR, 'periodic-report.json');
  const r1 = svc.saveSettings({ enabled: false });
  assert.equal(r1.code, 'settings-unreadable'); assert.match(r1.error, READ_LONG, r1.error);
  fs.rmSync(f, { recursive: true, force: true });
  fs.writeFileSync(f, '{ "x": ');
  const base = Date.now(); _setJsonFileLoadClockForTest(() => base + 31_000);
  try {
    const r2 = svc.saveSettings({ enabled: false });
    assert.equal(r2.code, 'settings-unreadable');
    assert.match(r2.error, /손상 보존본\(periodic-report\.json\.corrupt\.\*\)/, r2.error);
    const kept = fs.readdirSync(DIR).filter((x) => x.startsWith('periodic-report.json.corrupt.'));
    assert.ok(kept.length >= 1, `안내가 가리키는 보존본이 있다(예전: 남은 읽기 오류 표지 때문에 보존하지 않았다) — ${fs.readdirSync(DIR).filter((x) => x.startsWith('periodic')).join(', ')}`);
  } finally { _setJsonFileLoadClockForTest(null); }
});
