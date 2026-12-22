import './_isolateConfig.js';
/**
 * v3.82 반증 S2 · N1 · N2 · N3 — VM 성능 트래킹 설정 저장이 데이터 파일을 지울 때(실제 라우트 · 실제 WAL 워커 — 자식 프로세스).
 *   (가) N1: env 로 전체 합계를 꺼 둔 설치에 옛 전체 합계 이력이 남아 있어도, 관계없는 저장(보존일만)이 그 파일을 지우지 않는다(반증 e9 A)
 *   (나) N2: 끈 뒤 전체 합계 추이를 열어 빈 파일이 생겨도 저장마다 삭제하지 않는다(e9 B)
 *   (다) 미룸: 워커가 연결 해제 답을 주지 않는 동안 — 대상에서 뺀 vCenter 2곳 + 끈 전체 합계를 **병렬로** 기다려(N3) 한 시한 안에 모두 미루고,
 *        응답 dropDeferred · 데이터 삭제 API 409 · 전체 합계 미룬 표지. 답이 오면 다음 저장(관계없는 저장)이 미룬 것을 다시 지우고 표지를 지운다
 *   (라) 다시 켜면 미룬 표지를 지운다(지울 이유가 사라짐 — 파일은 남는다)
 *   (마) 미룬 표지가 있는 채 관리자가 전체 합계를 손으로 지우면 표지도 끝난다(변이 N23 생존 → 추가)
 *   (바) 끄는 저장이 답을 기다리는 사이 다른 저장이 다시 켜면 — 표지를 세우지 않고 미룸으로 안내하지도 않는다(반증 R2 — 다음 저장은 켜진 것을 보고 지우지 않는다)
 *   미룬 까닭(반증 R3): 답이 늦은 것은 dropDeferredTimeout · 409 cause 'timeout' 으로(예전에는 '다시 열려' 라고 말했다)
 *   (사) 반증 4차 E1 · 5차 K1: 미룬 전체 합계의 표지 쓰기가 실패할 때 — 판정은 **다음 저장이 보는 실제 상태**(totalDropPending)로.
 *        ① 파일을 만들기 전에 실패(열기 실패 — 읽기 전용 · 아이노드 고갈): 표지가 없다 → '다음 저장 때 다시' 라고 하지 않고 dropRetryLost · 안내대로 켰다가 끄면 지운다.
 *        ② 빈 파일을 만든 뒤 쓰기만 실패(실제 디스크 가득 — open(O_CREAT|O_TRUNC) 뒤 write ENOSPC · 반증 5차 tmpfs 재현): 표지가 **있다** → 미룸 안내가 맞고
 *           다음 저장이 실제로 지운다(쓰기 반환값으로 판정한 첫 수정은 '표시를 남기지 못했다' 고 반대로 말했다).
 * 자식은 파일로 띄운다(--input-type 은 워커가 물려받아 워커가 뜨지 못한다 — docs/rules/perf-db.md '시험 함정').
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
// 자식 스크립트는 임시 폴더에 있어 패키지를 찾지 못한다 — express 는 서버 쪽에서 풀어 절대 URL 로 넘긴다
const EXPRESS = pathToFileURL(createRequire(path.join(SRC, 'index.js')).resolve('express')).href;
const ROOT = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'vmpdrop-'));
test.after(() => { try { fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

function runChild(body, env = {}) {
  const dir = fs.mkdtempSync(path.join(ROOT, 'c-'));
  const u = (f) => JSON.stringify(pathToFileURL(path.join(SRC, f)).href);
  const file = path.join(dir, 'run.mjs');
  fs.writeFileSync(file, `
    const express = (await import(${JSON.stringify(EXPRESS)})).default;
    const { store } = await import(${u('store.js')});
    await store.refresh?.();
    const W = await import(${u('util/walCheckpointer.js')});
    await W._resetWalCheckpointerForTest({ tickMs: 60_000, gapMs: 0 });
    const V = await import(${u('metrics/vmperfDb.js')});
    const { api } = await import(${u('routes/api.js')});
    const fs = await import('node:fs'); const path = await import('node:path');
    const app = express(); app.use(express.json());
    app.use((req, _r, n) => { req.user = { username: 'full', role: 'admin', scope: null }; n(); });
    app.use('/api', api);
    const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const base = 'http://127.0.0.1:' + srv.address().port;
    const call = async (method, p, b) => {
      const r = await fetch(base + '/api' + p, { method, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
      const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { j = t.slice(0, 300); }
      return { s: r.status, j };
    };
    const DIR = process.env.VMPERF_DB_DIR;
    const fileOf = (id) => path.join(DIR, V.dbFileName(id) + '.db');
    const has = (id) => fs.existsSync(fileOf(id));
    const ts = Date.now();
    const seed = async (id) => V.insertVmperf(id, [{ metric: 'vm_cpu_alloc_mhz', k: id || 'x', v: 1 }], ts);
    // 워커의 'removed' 답을 붙잡아 두는 스위치(답이 늦는 워커 — 디스크가 멈춘 경우와 같다)
    //   워커는 첫 DB 를 열 때 뜬다 — 씨앗을 넣은 뒤 hookWorker() 로 건다.
    let hold = false; const held = [];
    const hookWorker = () => {
      const wk = W._walWorkerForTest();
      if (!wk) throw new Error('워커가 없다');
      wk.removeAllListeners('message');
      wk.on('message', (m) => { if (hold && m && m.op === 'removed') held.push(m); else W._onMessageForTest(m); });
    };
    const release = () => { hold = false; for (const m of held.splice(0)) W._onMessageForTest(m); };
    const out = {};
    try { ${body} } catch (e) { out.err = String(e && e.stack || e); } finally { srv.close(); }
    console.log('@@' + JSON.stringify(out));
    process.exit(0);
  `);
  const r = spawnSync(process.execPath, ['--experimental-sqlite', '--no-warnings', file], {
    env: { ...process.env, CONFIG_DIR: dir, VMPERF_DB_DIR: path.join(dir, 'vmperf'), DATA_SOURCE: 'mock', AUTH_ENABLED: 'false', ...env },
    encoding: 'utf8', cwd: path.resolve(SRC, '..'), timeout: 180_000,
  });
  assert.equal(r.status, 0, `자식 프로세스 실패: ${(r.stderr || '').slice(-2000)}`);
  const line = r.stdout.split('\n').find((l) => l.startsWith('@@'));
  assert.ok(line, `출력 없음: ${r.stdout.slice(-1000)} ${r.stderr.slice(-1000)}`);
  const o = JSON.parse(line.slice(2));
  assert.equal(o.err, undefined, o.err);
  return o;
}

test('(가)(나) 꺼 둔 전체 합계의 옛 이력 · 끈 뒤 조회가 만든 빈 파일을 관계없는 저장이 지우지 않는다(반증 N1 · N2)', { skip: !sqlite && 'node:sqlite 없음' }, () => {
  const o = runChild(`
    await seed('');                                   // env 로 꺼 둔 설치에 남은 옛 전체 합계 이력
    out.worker = !!W._walWorkerForTest() && !W.walOffloadStatus().dead;
    out.before = has('');
    const r1 = await call('PUT', '/tools/waste/settings', { retentionDays: 30 });
    out.r1 = { s: r1.s, dropped: r1.j.dropped, dropDeferred: r1.j.dropDeferred || null, trackTotal: r1.j.settings && r1.j.settings.trackTotal };
    out.afterA = has('');
    out.pending1 = V.totalDropPending();
    V.closeVmperfDb(''); fs.rmSync(fileOf(''), { force: true });
    await call('GET', '/tools/waste/history?vcenterId=&metric=vm_cpu_alloc_mhz&days=1');   // 끈 뒤 조회 — 빈 파일을 만들 수 있다
    const r2 = await call('PUT', '/tools/waste/settings', { retentionDays: 31 });
    out.r2 = { s: r2.s, dropped: r2.j.dropped, dropDeferred: r2.j.dropDeferred || null };
  `, { VMPERF_TRACK_TOTAL: 'false' });
  assert.equal(o.worker, true, '실제 워커가 떠 있어야 시험이 뜻이 있다');
  assert.equal(o.before, true);
  assert.equal(o.r1.s, 200); assert.equal(o.r1.trackTotal, false, 'env 로 꺼 둔 상태');
  assert.deepEqual(o.r1.dropped, [], '관계없는 저장은 아무것도 지우지 않는다');
  assert.equal(o.r1.dropDeferred, null);
  assert.equal(o.afterA, true, '옛 전체 합계 이력이 그대로');
  assert.equal(o.pending1, false);
  assert.equal(o.r2.s, 200); assert.deepEqual(o.r2.dropped, [], '끈 뒤 조회가 만든 파일도 지우지 않는다(저장마다 삭제 문구 없음)'); assert.equal(o.r2.dropDeferred, null);
});

test('(다)(라)(마)(바) 답이 늦으면 병렬로 한 시한 안에 미루고 · 409 · 표지 → 답이 오면 다음 저장이 다시 지운다 · 다시 켜면 표지를 지운다', { skip: !sqlite && 'node:sqlite 없음' }, () => {
  const o = runChild(`
    for (const id of ['vc-eu-west', 'vc-us-west', 'vc-us-east', '']) await seed(id);
    hookWorker();
    out.worker = !!W._walWorkerForTest() && !W.walOffloadStatus().dead;
    const s0 = await call('PUT', '/tools/waste/settings', { trackTotal: true, vcenterIds: [] });
    out.s0 = s0.s;
    hold = true;
    const t0 = Date.now();
    const [r1, d1] = await Promise.all([
      call('PUT', '/tools/waste/settings', { trackTotal: false, vcenterIds: ['vc-us-east'] }),
      call('DELETE', '/tools/waste/settings/data?vcenterId=vc-us-east'),   // 남기는 대상을 관리자가 손으로 지우기
    ]);
    out.ms1 = Date.now() - t0;
    out.r1 = { s: r1.s, dropped: r1.j.dropped, dropDeferred: (r1.j.dropDeferred || []).slice().sort(), timeout: (r1.j.dropDeferredTimeout || []).slice().sort() };
    out.d1 = { s: d1.s, deferred: d1.j.deferred, ok: d1.j.ok, cause: d1.j.cause };
    out.files1 = ['vc-eu-west', 'vc-us-west', 'vc-us-east', ''].map(has);
    out.pending1 = V.totalDropPending();
    release();
    const r2 = await call('PUT', '/tools/waste/settings', { retentionDays: 40 });   // 관계없는 저장 — 미룬 것을 다시 지운다
    out.r2 = { s: r2.s, dropped: (r2.j.dropped || []).slice().sort(), dropDeferred: r2.j.dropDeferred || null };
    out.files2 = ['vc-eu-west', 'vc-us-west', ''].map(has);
    out.pending2 = V.totalDropPending();
    // (라) 표지가 남은 채 다시 켜면 — 표지를 지우고 파일은 두다
    await seed(''); V.setTotalDropPending(true);
    const r3 = await call('PUT', '/tools/waste/settings', { trackTotal: true });
    out.r3 = { s: r3.s, dropped: r3.j.dropped };
    out.pending3 = V.totalDropPending(); out.file3 = has('');
    // (마) 표지가 남은 채 전체 합계를 손으로 지우기
    V.setTotalDropPending(true);
    const d4 = await call('DELETE', '/tools/waste/settings/data?all=1');
    out.d4 = { s: d4.s, ok: d4.j.ok }; out.pending4 = V.totalDropPending(); out.file4 = has('');
    // (바) 끄는 저장이 답을 기다리는 사이(10초) 다른 저장이 다시 켠다
    await seed(''); hold = true;
    const pOff = call('PUT', '/tools/waste/settings', { trackTotal: false });
    await new Promise((r) => setTimeout(r, 300));
    const rOn = await call('PUT', '/tools/waste/settings', { trackTotal: true });
    const rOff = await pOff;
    release();
    out.b = { on: rOn.s, onTrack: rOn.j.settings && rOn.j.settings.trackTotal, off: rOff.s, offDropped: rOff.j.dropped, offDeferred: rOff.j.dropDeferred || null,
      pending: V.totalDropPending(), file: has('') };
  `);
  assert.equal(o.worker, true, '실제 워커가 떠 있어야 시험이 뜻이 있다');
  assert.equal(o.s0, 200);
  assert.equal(o.r1.s, 200);
  assert.deepEqual(o.r1.dropped, [], '답이 없으면 지우지 않는다');
  assert.deepEqual(o.r1.dropDeferred, ['(전체 합계)', 'vc-eu-west', 'vc-us-west'], '미룬 것을 밝힌다(전체 합계 · 뺀 vCenter 2곳)');
  assert.deepEqual(o.r1.timeout, ['(전체 합계)', 'vc-eu-west', 'vc-us-west'], '까닭은 워커 답 시한(반증 R3 — 다시 열렸다고 말하지 않는다)');
  // 병렬(N3): 파일 3개를 차례로 기다리면 3 × 10초. 한 시한(10초) 안팎이어야 한다 — 25초는 직렬(30초)과 확실히 갈리는 상한
  assert.ok(o.ms1 >= 9_000 && o.ms1 < 25_000, `미룸까지 걸린 시간 ${o.ms1}ms — 병렬로 한 시한`);
  assert.deepEqual(o.d1, { s: 409, deferred: true, ok: false, cause: 'timeout' }, '데이터 삭제 API 는 미룸을 409 로 · 까닭과 함께(R3)');
  assert.deepEqual(o.files1, [true, true, true, true], '미룬 파일은 그대로');
  assert.equal(o.pending1, true, '전체 합계 미룬 표지');
  assert.equal(o.r2.s, 200);
  assert.deepEqual(o.r2.dropped, ['(전체 합계)', 'vc-eu-west', 'vc-us-west'], '다음 저장이 미룬 것을 다시 지운다');
  assert.equal(o.r2.dropDeferred, null);
  assert.deepEqual(o.files2, [false, false, false]);
  assert.equal(o.pending2, false, '지웠으면 표지도 지운다');
  assert.equal(o.r3.s, 200); assert.deepEqual(o.r3.dropped, []);
  assert.equal(o.pending3, false, '다시 켜면 표지를 지운다'); assert.equal(o.file3, true, '켠 전체 합계 파일은 지우지 않는다');
  assert.deepEqual(o.d4, { s: 200, ok: true }); assert.equal(o.file4, false);
  assert.equal(o.pending4, false, '손으로 지웠으면 미룬 표지도 끝난다(남으면 다음 저장이 없는 파일을 또 지우려 한다)');
  assert.equal(o.b.on, 200); assert.equal(o.b.onTrack, true); assert.equal(o.b.off, 200);
  assert.deepEqual(o.b.offDropped, [], '답이 없어 지우지 못함');
  assert.equal(o.b.offDeferred, null, "그 사이 다시 켰으면 '다음 저장 때 다시 지웁니다' 라고 말하지 않는다(다음 저장은 지우지 않는다 — 반증 R2)");
  assert.equal(o.b.pending, false, '다시 켠 전체 합계에 미룬 표지를 세우지 않는다(R2 — 기다리기 전 설정으로 판정하면 세웠다)');
  assert.equal(o.b.file, true, '켜진 전체 합계 파일은 그대로');
});

test('(사) 미룬 전체 합계의 표지 쓰기 실패 — 판정은 다음 저장이 보는 실제 상태로(반증 4차 E1 · 5차 K1)', { skip: !sqlite && 'node:sqlite 없음' }, () => {
  const o = runChild(`
    await seed('');
    hookWorker();
    out.worker = !!W._walWorkerForTest() && !W.walOffloadStatus().dead;
    const s0 = await call('PUT', '/tools/waste/settings', { trackTotal: true, vcenterIds: [] });
    out.s0 = s0.s;
    // 표지 파일 쓰기만 실패(디스크 가득 참) — vmperfDb 는 node:fs 기본 객체를 쓴다
    const real = fs.default.writeFileSync;
    fs.default.writeFileSync = function (p, ...a) {
      if (String(p).endsWith('.total-drop-pending')) { const e = new Error('ENOSPC: no space left on device'); e.code = 'ENOSPC'; throw e; }
      return real.call(this, p, ...a);
    };
    hold = true;
    const r1 = await call('PUT', '/tools/waste/settings', { trackTotal: false });
    release(); fs.default.writeFileSync = real;
    out.r1 = { s: r1.s, dropped: r1.j.dropped, dropDeferred: r1.j.dropDeferred || null, lost: r1.j.dropRetryLost || null };
    out.pending1 = V.totalDropPending(); out.file1 = has('');
    const r2 = await call('PUT', '/tools/waste/settings', { retentionDays: 41 });   // 관계없는 저장 — 표지가 없으니 지우지 않는다(그래서 '다음 저장 때 다시' 는 거짓)
    out.r2 = { dropped: r2.j.dropped }; out.file2 = has('');
    // 안내대로: 켜서 저장한 뒤 다시 끄고 저장
    await call('PUT', '/tools/waste/settings', { trackTotal: true });
    const r3 = await call('PUT', '/tools/waste/settings', { trackTotal: false });
    out.r3 = { s: r3.s, dropped: r3.j.dropped, lost: r3.j.dropRetryLost || null }; out.file3 = has('');
    // ② 빈 파일을 만든 뒤 쓰기만 실패(실제 ENOSPC 꼴)
    await seed(''); await call('PUT', '/tools/waste/settings', { trackTotal: true });
    fs.default.writeFileSync = function (p, ...a) {
      if (String(p).endsWith('.total-drop-pending')) { real.call(this, p, ''); const e = new Error('ENOSPC: no space left on device, write'); e.code = 'ENOSPC'; throw e; }
      return real.call(this, p, ...a);
    };
    hold = true;
    const r4 = await call('PUT', '/tools/waste/settings', { trackTotal: false });
    release(); fs.default.writeFileSync = real;
    out.r4 = { s: r4.s, dropped: r4.j.dropped, dropDeferred: r4.j.dropDeferred || null, lost: r4.j.dropRetryLost || null };
    out.pending4 = V.totalDropPending(); out.file4 = has('');
    const r5 = await call('PUT', '/tools/waste/settings', { retentionDays: 42 });   // 관계없는 저장 — 빈 표지를 보고 다시 지운다
    out.r5 = { dropped: r5.j.dropped }; out.file5 = has(''); out.pending5 = V.totalDropPending();
  `);
  assert.equal(o.worker, true, '실제 워커가 떠 있어야 시험이 뜻이 있다');
  assert.equal(o.s0, 200);
  assert.equal(o.r1.s, 200);
  assert.deepEqual(o.r1.dropped, []);
  assert.equal(o.r1.dropDeferred, null, "표지를 못 남겼으면 '다음 저장 때 다시 지웁니다' 로 안내하지 않는다");
  assert.deepEqual(o.r1.lost, ['(전체 합계)'], '다시 지울 표지를 못 남긴 것을 따로 밝힌다');
  assert.equal(o.pending1, false); assert.equal(o.file1, true);
  assert.deepEqual(o.r2.dropped, [], '표지가 없으면 다음 저장은 지우지 않는다(그래서 따로 밝혀야 한다)'); assert.equal(o.file2, true);
  assert.equal(o.r3.s, 200); assert.deepEqual(o.r3.dropped, ['(전체 합계)'], '안내대로 켰다가 다시 끄면 지운다'); assert.equal(o.r3.lost, null); assert.equal(o.file3, false);
  // ② 빈 파일이 남은 쓰기 실패 — 다음 저장이 실제로 다시 지우므로 미룸 안내가 맞다(반증 5차 K1)
  assert.equal(o.r4.s, 200); assert.deepEqual(o.r4.dropped, []);
  assert.equal(o.r4.lost, null, "빈 표지가 남아 다음 저장이 지우는데 '표시를 남기지 못했다' 고 말하지 않는다(K1)");
  assert.deepEqual(o.r4.dropDeferred, ['(전체 합계)'], "'다음 저장 때 다시' 가 사실이다");
  assert.equal(o.pending4, true); assert.equal(o.file4, true);
  assert.deepEqual(o.r5.dropped, ['(전체 합계)'], '다음 저장이 실제로 지운다'); assert.equal(o.file5, false); assert.equal(o.pending5, false);
});
