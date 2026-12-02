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
for (const f of ['bareos-jobs.json', 'bareos-groups.json', 'storage-devices.json', 'bareos-health.json', 'bareos-digest.json', 'focusmon-targets.json']) fs.mkdirSync(path.join(DIR, f));
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-1', name: 'Seoul', host: '127.0.0.1' }] }));

const express = (await import('express')).default;
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const { compression } = await import('../src/util/compress.js');
const { persistent503Header } = await import('../src/util/persistent503.js');
const { store } = await import('../src/store.js');
store.snapshot = { ...store.snapshot, initial: false, generatedAt: new Date().toISOString(), source: 'mock', vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected' }], hosts: [], datastores: [], alarms: [], networks: [], vms: [] };
const { api } = await import('../src/routes/api.js');
const USER = { username: 'fadm', role: 'admin' };
const app = express();
app.use(queryNormalizer()); app.use(compression()); app.use(persistent503Header()); app.use(express.json());
app.use((req, _res, next) => { req.user = USER; next(); });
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
// 오류 종류를 가르지 않은 '보존본' 조치 글자. 허용: 공용 판정(서버 unreadableNote · 웹 keptNote) + 손상 갈래가 확실한 자리(지문 — 파일 + 줄 앞부분).
const FIXED = /손상본 보존|손상본을 확인|손상 보존본을 확인/;
const ALLOW = [
  ['server/src/util/registryCore.js', "return short ? '손상본 보존'"],                                   // unreadableNote — 판정 코어
  ['server/src/bareos/install/bundleSource.js', "_loadErr = '번들 설정 파일을 읽지 못해 기본값으로 둡니다(손상본 보존)"],   // JSON 해석 실패 catch(preserveCorrupt 바로 뒤) — 읽기 오류는 위 갈래
  ['server/src/bmusage/poller.js', "const why = existed ? '손상본 보존'"],                               // 방금 보존본으로 옮겨진 경우만
  ['server/src/focusmon/registry.js', "return { ok: false, code: 'registry-unreadable', reason: '집중 모니터링 등록부(focusmon-targets.json)를 읽지 못해 저장하지 않았습니다 — 손상 보존본을 확인하세요.'"],   // e.readError 갈래 뒤(손상만)
  ['server/src/routes/api/bmFolders.js', "const r = resetCorrupt(); audit('bm-folders', `손상본 보존:"],   // 실제로 옮긴 감사 기록
  ['server/src/routes/api/svcInventory.js', "const r = resetCorrupt(); audit('service-map', `손상본 보존:"],
  ['server/src/sanswitch/storagePerfNotifyStore.js', 'console.warn(`[san-storage-notify] 설정 파일을 읽지 못했습니다(손상본 보존'],   // corrupt 갈래(preserveCorrupt 바로 뒤)
  ['server/src/sanswitch/storagePerfReportMail.js', 'console.warn(`[san-storage-report] 설정 파일을 읽지 못했습니다(손상본 보존'],
  ['server/src/storage/usageMail.js', 'console.warn(`[storage-usage-mail] 설정 파일을 읽지 못했습니다(손상본 보존'],   // preserveCorrupt 바로 뒤
  ['server/src/sshaccess/check.js', ": '손상 보존본을 확인하세요 — 그동안 키로 접속하지 않습니다.'"],     // storeErr.readError 삼항의 손상 갈래
  ['web/src/views/loadErrorText.js', "return rd ? '읽기 오류 — 원본은 그대로 · 파일 권한 · 소유자 · 디스크 확인' : '손상본 보존';"],                                              // keptNote — 화면 판정
  ['web/src/views/tools/bmIdleText.js', "if (s.unreadable) return `${s.node || '이 노드'} — 결과 파일을 읽지 못했습니다(손상본 보존"],   // readError 갈래 뒤
  ['web/src/views/tools/SvcInventory.jsx', "{err?.body?.canReset === true ?"],                         // '초기화(손상본 보존)' 단추 — 실제로 옮기는 동작
  ['web/src/views/tools/FocusMonAuditInstall.jsx', "{ins.settings?.error ? <div className=\"fm-ban w\">"],   // errorRead 삼항의 손상 갈래
  ['web/src/views/svcmon/AssignTab.jsx', '{data?.loadError && <div className="svc-cap warn">'],      // readError 삼항의 손상 갈래
];
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'dist') walk(p, out); } else if (/\.(js|jsx|mjs)$/.test(e.name) && !/\.test\.|_test|\/test\//.test(p)) out.push(p);
  }
  return out;
}
function fixedHits() {
  const hits = [];
  for (const sub of ['server/src', 'web/src']) {
    for (const f of walk(path.join(ROOT, sub))) {
      const rel = path.relative(ROOT, f).split(path.sep).join('/');
      const lines = stripComments(fs.readFileSync(f, 'utf8')).split('\n');
      lines.forEach((l, i) => { if (FIXED.test(l)) hits.push({ rel, line: i + 1, text: l.trim() }); });
    }
  }
  return hits;
}
test('F2: 고정 문구 훑기 — 오류 종류를 가르지 않는 보존본 조치 글자는 공용 판정과 지문 예외에만', () => {
  const hits = fixedHits();
  const bad = hits.filter((h) => !ALLOW.some(([f, fp]) => h.rel === f && h.text.startsWith(fp)));
  assert.deepEqual(bad.map((h) => `${h.rel}:${h.line} ${h.text.slice(0, 120)}`), [], '읽기 오류(보존본 없음)에도 보존본을 말하는 고정 글 — util/registryCore.js unreadableNote · web views/loadErrorText.js keptNote 를 쓰세요');
  // 낡은 예외가 없는지(지문이 맞는 줄이 실제로 있다)
  for (const [f, fp] of ALLOW) assert.ok(hits.some((h) => h.rel === f && h.text.startsWith(fp)), `낡은 예외: ${f} — ${fp.slice(0, 60)}`);
});
test('F2: 훑기 자체 — 합성 꼴을 잡는다(헛통과 방지)', () => {
  const s = stripComments("// 주석 안 '손상본 보존' 은 무시\nthrow fail('x', '원장을 읽지 못했습니다(손상본 보존).');\nconst a = `— 손상 보존본을 확인하세요`;\n");
  const L = s.split('\n').filter((l) => FIXED.test(l));
  assert.equal(L.length, 2, JSON.stringify(L));
});
