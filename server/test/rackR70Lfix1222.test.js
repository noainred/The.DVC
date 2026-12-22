// 랙 실장도 — 2026-12-22 70회차(69회차 수정분 반증) L 축 R70L-1~5 · 7 의 회귀(엣지 쪽 배포 적용 · 제거 대기 대조). R70L-6 은 rackR70Sfix1222 ⑤(R70S-5 와 같은 결함).
//   R70L-1(L 재현 · 보통): 이번 판이 지운 서버의 주소를 이어받은 행 — 옛 등록부로 판정해 거부하고, 지문을 쓰기 **뒤에** 재서 다시 보지 않았다 → 거부가 끝나지 않아 중앙 보관도 끝나지 않았다.
//   R70L-2(보통): 중간에 실패한 적용이 앞 판 서명을 남겨, 배포가 앞 판과 같아지면 '반영됨' 이라 하고 다시 보지 않았다(두 곳이 열거나 어디에도 없음).
//   R70L-3(보통): 등록부를 쓴 뒤 상태 파일을 못 쓰거나(죽음 · 디스크) 상태 파일을 잃으면 '만든 항목' 을 모른 채, 나중에 뺀 서버를 남기고 서명을 보고했다.
//   R70L-4(낮음): 옛 판이 200행까지만 적은 거부는 201번째부터 다시 보지 않았다.
//   R70L-5(낮음): 엣지 화면이 실패한 적용을 방금 성공한 것처럼 보였다.
//   R70L-7(낮음): 제거 대기를 이름으로만 대조해, 이름을 바꾸면 엣지가 아직 여는 서버를 중앙에 등록할 수 있었다.
//   R70M-1(메인이 ① 시험에서 찾음 · 보통): 새 서버가 다른 서버의 옛 주소를 이어받고 그 서버는 새 주소로 옮긴 두 행이 등록부의 같은 항목을 차례로 고쳐, 한 대가 거부 0건인 채 사라졌다(중앙 CSV 도).
//   R70M-2(메인의 무작위 시험이 찾음 · 보통): 태그 · 이름이 둘 다 다른 서버가 주소만 같다고 남의 iDRAC 항목을 이어받았고(이력 섞임), 그 뒤 원래 서버를 다시 올리면 id 가 같다는 이유로 그 항목을 덮어썼다.
//   고침(구조): 등록부를 바꾸기 전에 '적용 중'(새로 만들 이름)을 적고 서명을 비운다 · 서명은 끝까지 적용한 판에만 · 거부는 줄어드는 동안 그 자리에서 다시 · 모르는 항목이 남으면 서명을 보고하지 않는다(7일).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr70l-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; process.env.AUTH_ENABLED = 'false';
delete process.env.CENTRAL_URL;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const VAULT = await import(`${S}/security/secretVault.js`); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const EA = await import(`${S}/bmusage/onboard/edgeApply.js`);
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const A = await import(`${S}/bmusage/onboard/importAnalyze.js`);
const ED = await import(`${S}/bmusage/onboard/edgeDeploy.js`);
const KS = await import(`${S}/bmusage/onboard/keyStore.js`);
const BM = await import(`${S}/bmstor/registry.js`);
const IDR = await import(`${S}/idrac/registry.js`);
const D = await RUN.defaultOnboardDeps();
for (const [name, kind] of [['e-idr', 'idrac'], ['e-os', 'os']]) assert.equal(KS.saveAccount({ name, kind, corp: 'vcE', username: 'u', password: `PW-${name}` }).ok, true);

const FILE = path.join(tmp, 'bm-onboard-applied.json');
const state = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const row = (name, i, o = {}) => ({ name, corp: 'vcE', serviceTag: `T-${name}`, idracHost: `https://10.90.1.${i}`, idracCred: 'e-idr', osHost: `10.90.2.${i}`, osPort: 22, osCred: 'e-os', osKey: 'password', mounts: ['/'], enabled: true, bindOk: true, ...o });
const apply = (rows, o = {}) => EA.applyEdgeDeployment(rows, { sig: o.sig || ED.sigOf(rows), D: o.D || D, corps: [{ id: 'vcE', name: 'KR-EDGE' }], myCorps: ['vcE'], pending: o.pending === undefined ? [] : o.pending, now: o.now || Date.now() });
const reported = () => EA.readAppliedState().state.sig;
const osMap = () => Object.fromEntries(BM.listBmServersRaw().map((x) => [x.name, x.host]));
const idrNames = () => IDR.loadRegistry().map((x) => x.name).sort();
const wipe = () => { for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id); IDR.removeServersBatch(IDR.loadRegistry().map((x) => x.id)); fs.rmSync(FILE, { force: true }); };
const failRename = (hit, fn) => { const o = fs.renameSync; let n = 0; fs.renameSync = (a, b) => { if (String(b) === path.join(tmp, hit.file) && (n += 1) >= (hit.from || 1)) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return o(a, b); }; return Promise.resolve(fn()).finally(() => { fs.renameSync = o; }); };

test('R70L-1 ① 폐기한 서버의 주소를 이어받은 행 — 같은 적용이 다시 본다(거부 0) · 줄줄이 이어받아도 · 주소를 옮긴 서버의 옛 주소도', async () => {
  await apply([row('a1', 1), row('a2', 2), row('a3', 3), row('a4', 4)]);
  // a1 폐기 · a2 ← a1 의 OS 주소 · a3 ← a2 의 옛 주소 · a4 는 새 주소로 옮기고, 새 서버 a5 가 a4 의 옛 주소로
  const next = [row('a3', 3, { osHost: '10.90.2.2' }), row('a2', 2, { osHost: '10.90.2.1' }), row('a5', 5, { osHost: '10.90.2.4' }), row('a4', 4, { osHost: '10.90.2.40' })];
  const r = await apply(next);
  assert.deepEqual([r.ok, r.rejected], [true, 0], JSON.stringify(r)); assert.deepEqual(osMap(), { a2: '10.90.2.1', a3: '10.90.2.2', a4: '10.90.2.40', a5: '10.90.2.4' });
  assert.equal(r.removed, 2); assert.equal(reported(), ED.sigOf(next)); assert.equal((await apply(next)).skipped, true);
  // 여러 번 다시 봐도 되돌릴 스냅샷은 이 배포 **앞**의 등록부다 · 바꿀 것이 없는 다시 보기는 그것을 덮지 않는다
  const snap = () => JSON.parse(fs.readFileSync(path.join(tmp, 'onboard-prev', 'bm-storage.json'), 'utf8')).servers.map((x) => [x.name, x.host]).sort(); const prev = [1, 2, 3, 4].map((i) => [`a${i}`, `10.90.2.${i}`]); assert.deepEqual(snap(), prev);
  const st = state(); fs.writeFileSync(FILE, JSON.stringify({ ...st, rejects: [{ name: 'a2', code: 'x' }], result: { ...st.result, rejected: 1 }, retryGen: 'other' })); assert.equal((await apply(next)).rejected, 0); assert.deepEqual(snap(), prev);
  // 첫 바퀴는 지우기만 하고 다음 바퀴가 등록하는 판 · 지우기만 하는 판도 지우기 전을 남긴다
  const now4 = Object.entries(osMap()).sort(); await apply([next[1], next[0], row('a6', 6, { osHost: '10.90.2.4', idracHost: next[2].idracHost })]); assert.deepEqual(snap(), now4);
  const now5 = Object.entries(osMap()).sort(); assert.equal(now5.length, 3); await apply([next[1]]); assert.deepEqual(Object.keys(osMap()), ['a2']); assert.deepEqual(snap(), now5);
  wipe();
});

test('R70L-1 ③ 주소가 길게 이어지면(한 번에 8번까지) 나머지는 다음 인출이 이어서 본다 — 거부로 남지 않는다', async () => {
  const N = 14; await apply(Array.from({ length: N }, (_, i) => row(`c${i}`, i + 1)));
  const next = Array.from({ length: N - 1 }, (_, i) => row(`c${i + 1}`, i + 2, { osHost: `10.90.2.${i + 1}`, idracHost: `https://10.90.1.${i + 1}` })).reverse();
  const r = await apply(next); assert.equal(r.ok, true); assert.ok(r.rejected > 0, `한 번에 다 풀렸다 — 이 시험은 상한을 보지 못한다(${JSON.stringify([r.applied, r.rejected])})`);
  let n = 0; for (let x = r; x.rejected && n < 5; n += 1) x = await apply(next);
  assert.equal(n, 1); assert.equal(Object.keys(osMap()).length, N - 1); assert.equal(osMap()[`c${N - 1}`], `10.90.2.${N - 1}`); assert.equal((await apply(next)).skipped, true); wipe();
});

test('R70L-1 ② 풀리지 않는 거부는 한 번 더 보고 멈춘다 — 다음 인출은 재료가 바뀌기 전까지 분석하지 않는다 · 받은 행은 다시 쓰지 않는다', async () => {
  const rows = [row('b1', 1), row('b2', 2, { osCred: 'no-such' })];
  let reads = 0; let writes = 0; const spy = { ...D, IDR: { ...D.IDR, loadRegistry: () => { reads += 1; return D.IDR.loadRegistry(); } }, BM: { ...D.BM, applyBmServerBatch: (l, o) => { writes += l.length; return D.BM.applyBmServerBatch(l, o); } } };
  const r = await apply(rows, { D: spy }); assert.deepEqual([r.ok, r.applied, r.rejected], [true, 2, 1], JSON.stringify(r)); assert.equal(writes, 1, '받은 행은 한 번만 쓴다');
  reads = 0; assert.equal((await apply(rows, { D: spy })).skipped, true); assert.equal(reads, 0);
  // 등록부가 늘 받지 않는 iDRAC 행도 끝없이 돌지 않는다
  const skip = { ...D, IDR: { ...D.IDR, importServers: (l, m) => ({ ...D.IDR.importServers([], m), skipped: l.map((x) => ({ id: x.id, reason: 'x' })) }) } };
  let n = 0; skip.BM = { ...D.BM, applyBmServerBatch: (l, o) => { n += 1; return D.BM.applyBmServerBatch(l, o); } };
  const s = await apply([row('b3', 3)], { D: skip }); assert.deepEqual([s.ok, s.rejected], [true, 1]); assert.ok(n <= 4, `쓰기 ${n}번`);
  wipe();
});

test('R70L-2 ① 중간에 실패한 적용은 서명을 비운다 — 배포가 앞 판과 같아져도 다시 적용해 만든 것을 지운다', async () => {
  const s1 = [row('c2', 2)]; await apply(s1); assert.equal(reported(), ED.sigOf(s1));
  const r = await failRename({ file: 'idrac.json' }, () => apply([row('c2', 2), row('c1', 1)]));
  assert.equal(r.ok, false); assert.deepEqual(Object.keys(osMap()).sort(), ['c1', 'c2'], 'OS 는 이미 등록됐다'); assert.equal(reported(), ''); assert.ok(state().created.c1.os);
  const back = await apply(s1); assert.deepEqual([back.ok, back.skipped, back.removed], [true, undefined, 1]); assert.deepEqual(Object.keys(osMap()), ['c2']); assert.equal(reported(), ED.sigOf(s1));
  wipe();
});

test('R70L-2 ② 지우다 실패(거절 · 던짐)해도 서명을 비운다 — 같은 값으로 다시 올리면 지워진 쪽을 다시 만든다', async () => {
  const full = [row('d1', 1), row('d2', 2)];
  for (const bad of [() => ({ ok: false }), () => { throw new Error('EIO'); }]) {
    await apply(full); const r = await apply([row('d1', 1)], { D: { ...D, IDR: { ...D.IDR, removeServersBatch: bad } } });
    assert.equal(r.ok, false); assert.equal(reported(), ''); assert.deepEqual(Object.keys(osMap()), ['d1']); assert.deepEqual(idrNames(), ['d1', 'd2']); assert.ok(state().created.d2.idrac);
    const again = await apply(full); assert.deepEqual([again.ok, again.rejected], [true, 0]); assert.deepEqual(Object.keys(osMap()).sort(), ['d1', 'd2']); assert.equal(reported(), ED.sigOf(full));
  }
  wipe();
  // 직전 등록부 스냅샷을 못 남기면 아무것도 바꾸지 않는다(앞 판 그대로가 사실이다) · 적용이 던져도 인출은 결과로 받고 서명을 비운다
  const t0 = [row('t1', 1)]; await apply(t0); const t1 = [row('t1', 1), row('t2', 2)];
  const x = await failRename({ file: 'onboard-prev/meta.json' }, () => apply(t1)); assert.equal(x.ok, false); assert.match(x.reason, /스냅샷.*바꾸지 않았습니다\(ENOSPC\)/); assert.equal(reported(), ED.sigOf(t0)); assert.deepEqual(Object.keys(osMap()), ['t1']);
  const boom = await apply(t1, { D: { ...D, VAULT: { ...D.VAULT, loadSecretsPolicy: () => { throw new Error('EIO'); } } } }); assert.equal(boom.ok, false); assert.match(boom.reason, /적용하지 못했습니다\(EIO\)/); assert.equal(reported(), ''); assert.deepEqual(Object.keys(osMap()), ['t1']); wipe();
});

test("R70L-3 ① '적용 중' 을 적지 못하면 등록부를 바꾸지 않는다 · 끝 기록만 실패하면 다음 인출이 만든 항목을 되찾는다", async () => {
  await apply([row('e0', 9)]); const s0 = reported();
  const r1 = await failRename({ file: 'bm-onboard-applied.json' }, () => apply([row('e0', 9), row('e1', 1)]));
  assert.equal(r1.ok, false); assert.match(r1.reason, /등록부를 바꾸지 않았습니다/); assert.deepEqual(Object.keys(osMap()), ['e0']); assert.equal(reported(), s0, '앞 판 그대로가 사실이다');
  const r2 = await failRename({ file: 'bm-onboard-applied.json', from: 2 }, () => apply([row('e0', 9), row('e1', 1)]));
  assert.equal(r2.ok, false); assert.ok(osMap().e1); assert.equal(reported(), ''); assert.deepEqual(state().busy, { os: ['e1'], idrac: ['e1'] });
  const r3 = await apply([row('e0', 9)]); assert.deepEqual([r3.ok, r3.removed], [true, 2], '죽기 전에 만든 e1 을 배포의 것으로 알고 지운다'); assert.deepEqual(Object.keys(osMap()), ['e0']); assert.equal('busy' in state(), false);
  wipe();
});

test('R70L-3 ② 실제 프로세스가 등록부를 쓴 뒤 죽는다(SIGKILL) — 다시 뜬 엣지가 되찾아, 뺀 서버를 지운다', async () => {
  const rows = [row('f1', 1), row('f2', 2)];
  const code = `import fs from 'node:fs'; import path from 'node:path';
    const EA = await import(${JSON.stringify(new URL('../src/bmusage/onboard/edgeApply.js', import.meta.url).href)});
    const o = fs.renameSync; let n = 0; fs.renameSync = (a, b) => { if (path.basename(String(b)) === 'bm-onboard-applied.json' && (n += 1) === 2) process.kill(process.pid, 'SIGKILL'); return o(a, b); };
    await EA.applyEdgeDeployment(${JSON.stringify(rows)}, { sig: '${ED.sigOf(rows)}', corps: [{ id: 'vcE', name: 'KR-EDGE' }], myCorps: ['vcE'], pending: [] });`;
  const c = spawnSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', code], { env: { ...process.env, CONFIG_DIR: tmp }, timeout: 60_000 });
  assert.equal(c.signal, 'SIGKILL', String(c.stderr).slice(-400)); BM._resetForTest?.(); IDR._resetForTest?.();
  const seen = JSON.parse(fs.readFileSync(path.join(tmp, 'bm-storage.json'), 'utf8')); assert.equal((seen.servers || []).length, 2, '등록부는 이미 쓰였다');
  // 다시 뜬 프로세스(등록부 캐시 없음)로 f1 을 뺀 판을 적용한다
  const next = [row('f2', 2)];
  const c2 = spawnSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', `const EA = await import(${JSON.stringify(new URL('../src/bmusage/onboard/edgeApply.js', import.meta.url).href)});
    const BM = await import(${JSON.stringify(new URL('../src/bmstor/registry.js', import.meta.url).href)});
    const r = await EA.applyEdgeDeployment(${JSON.stringify(next)}, { sig: '${ED.sigOf(next)}', corps: [{ id: 'vcE', name: 'KR-EDGE' }], myCorps: ['vcE'], pending: ['f1'] });
    console.log('RES' + JSON.stringify([r.ok, r.removed, BM.listBmServersRaw().map((x) => x.name), EA.readAppliedState().state.sig]));`], { env: { ...process.env, CONFIG_DIR: tmp }, timeout: 60_000, encoding: 'utf8' });
  const out = /RES(.*)/.exec(c2.stdout); assert.ok(out, String(c2.stderr).slice(-400)); assert.deepEqual(JSON.parse(out[1]), [true, 2, ['f2'], ED.sigOf(next)]);
  for (const f of ['bm-storage.json', 'idrac.json', 'bm-onboard-applied.json']) fs.rmSync(path.join(tmp, f), { force: true });
});

test('R70L-3 ③ 목록을 잃은 뒤 — 만든 것인지 모르는 항목은 지우지 않되, 배포에서 빠졌는데 남아 있으면 서명을 보고하지 않는다 · 지우면 보고한다', async () => {
  wipe(); const rows = [row('g1', 1), row('g2', 2)]; await apply(rows);
  fs.writeFileSync(FILE, '{깨진'); const r = await apply(rows); assert.equal(r.ok, true); assert.equal(reported(), ED.sigOf(rows), '제거 대기가 없으면 이 판은 확인됐다'); assert.equal(state().unsure.os.length, 2);
  const next = [row('g2', 2, { osHost: '' })];   // g1 은 통째로 · g2 는 OS 쪽만 뺀다
  const x = await apply(next, { pending: ['g1'] }); assert.deepEqual([x.ok, x.lost, x.removed], [true, true, 0]); assert.match(x.reason, /g1/);
  assert.deepEqual(Object.keys(osMap()).sort(), ['g1', 'g2'], '모르는 것은 지우지 않는다'); assert.equal(reported(), '', '남아 있는 동안 중앙은 되살리지도 중앙 등록을 허용하지도 않는다');
  assert.deepEqual(EA.edgeAppliedSummary().left.map((l) => [l.name, l.part, l.corp]).sort(), [['g1', 'idrac', 'vcE'], ['g1', 'os', 'vcE'], ['g2', 'os', 'vcE']]);
  assert.equal((await apply(next, { pending: ['g1'] })).lost, true); assert.equal(reported(), '');
  for (const n of ['g1', 'g2']) BM.removeBmServer(BM.listBmServersRaw().find((s) => s.name === n).id);
  await apply(next, { pending: ['g1'] }); assert.equal(reported(), '', 'iDRAC 쪽이 아직 남았다');
  IDR.removeServersBatch(IDR.loadRegistry().filter((s) => s.name === 'g1').map((s) => s.id));
  assert.equal((await apply(next, { pending: ['g1'] })).lost, undefined); assert.equal(reported(), ED.sigOf(next));
  wipe();
});

test('R70L-3 ④ 모르는 항목 보류에도 시한(7일 · 항목마다) · 배포가 다시 담으면 풀리고 또 빠지면 다시 센다 · 등록부를 못 읽는 동안은 풀지 않는다', async () => {
  wipe(); const full = [row('h1', 1), row('h2', 2)]; await apply(full); fs.writeFileSync(FILE, '{깨진'); await apply(full);
  const less = [row('h2', 2)]; await apply(less, { pending: ['h1'] }); assert.equal(reported(), '');
  await apply(full); assert.equal(reported(), ED.sigOf(full), '다시 담았다'); assert.deepEqual(state().stuck, []);
  await apply(less, { pending: ['h1'] }); assert.equal(reported(), ''); assert.equal(state().stuck.length, 2);
  const blind = { ...D, BM: { ...D.BM, registryLoadError: () => new Error('EACCES'), listBmServersRaw: () => [] }, IDR: { ...D.IDR, registryLoadError: () => new Error('EACCES'), loadRegistry: () => [] } };
  await apply(less, { D: blind, pending: ['h1'] }); assert.equal(state().stuck.length, 2, '못 읽음은 없음이 아니다'); assert.equal(reported(), '');
  const st = state(); st.stuck = st.stuck.map((x) => ({ ...x, since: Date.now() - EA.LOST_HOLD_MS - 1000 })); fs.writeFileSync(FILE, JSON.stringify(st)); assert.equal(reported(), ED.sigOf(less), '시한을 넘기면 푼다');
  // 배포가 다시 바뀌어도(다른 서명) 시한은 처음 빠진 때부터 — 배포할 때마다 새로 세면 끝나지 않는다
  const since = Date.now() - EA.LOST_HOLD_MS + 60_000; fs.writeFileSync(FILE, JSON.stringify({ ...st, stuck: st.stuck.map((x) => ({ ...x, since })) })); await apply([row('h2', 2), row('h3', 3)], { pending: ['h1'] }); assert.deepEqual(state().stuck.map((x) => x.since), [since, since]); assert.equal(reported(), '');
  // 목록을 잃은 첫 적용에서 이미 빠져 있던 서버(제거 대기 이름)도 화면에 남은 등록으로 보인다
  wipe(); await apply(full); fs.writeFileSync(FILE, '{깨진'); await apply(less, { pending: ['h1'] }); assert.deepEqual(EA.edgeAppliedSummary().left.map((l) => l.name), ['h1', 'h1']);
  wipe();
});

test('R70L-4 이름이 적히지 않은 거부(옛 판은 200행까지만 적었다) — 전 행을 다시 보고 수를 정확히 한다 · 재료가 그대로면 다시 보지 않는다', async () => {
  wipe(); const rows = Array.from({ length: 5 }, (_, i) => row(`i${i}`, 20 + i, { osCred: 'late' }));
  assert.equal((await apply(rows)).rejected, 5); const st = state(); st.rejects = st.rejects.slice(0, 2); delete st.retryGen; fs.writeFileSync(FILE, JSON.stringify(st));
  assert.equal((await apply(rows)).rejected, 5); assert.equal(state().rejects.length, 5); assert.equal((await apply(rows)).skipped, true);
  const s2 = state(); s2.rejects = s2.rejects.slice(0, 2); fs.writeFileSync(FILE, JSON.stringify(s2));
  assert.equal(KS.saveAccount({ name: 'late', kind: 'os', corp: 'vcE', username: 'u', password: 'x' }).ok, true);
  const r = await apply(rows); assert.deepEqual([r.ok, r.rejected], [true, 0]); assert.equal(Object.keys(osMap()).length, 5);
  wipe();
});

test('R70L-5 엣지 화면 — 실패는 실패라고 말하고 시각은 끝까지 적용한 때 · 다시 성공하면 지워진다', async () => {
  wipe(); await apply([row('j1', 1)], { now: 1_797_000_000_000 }); let s = EA.edgeAppliedSummary(); assert.deepEqual([s.at, s.applied, s.error], [1_797_000_000_000, 2, undefined]);
  await failRename({ file: 'idrac.json' }, () => apply([row('j1', 1), row('j2', 2)], { now: 1_797_000_600_000 }));
  s = EA.edgeAppliedSummary(); assert.equal(s.at, 1_797_000_000_000, '성공한 때 그대로'); assert.equal(s.failedAt, 1_797_000_600_000); assert.ok(s.error); assert.equal(JSON.stringify(s).includes('PW-'), false);
  await apply([row('j1', 1), row('j2', 2)], { now: 1_797_001_200_000 }); s = EA.edgeAppliedSummary(); assert.deepEqual([s.at, s.error, s.failedAt], [1_797_001_200_000, undefined, undefined]);
  const st = state(); fs.writeFileSync(FILE, JSON.stringify({ ...st, sig: '', busy: { os: [], idrac: [] } })); assert.match(EA.edgeAppliedSummary().error, /중간에 멈췄/);
  fs.writeFileSync(FILE, JSON.stringify({ ...st, busy: { os: [], idrac: [] } })); assert.equal((await apply([row('j1', 1), row('j2', 2)])).skipped, undefined, '같은 서명이어도 적용 중이던 판은 다시 적용한다');
  wipe();
});

test('R70L-7 제거 대기도 태그 · 주소로 대조한다 — 이름을 바꿔 중앙 · 다른 엣지에 올리면 거부 · 같은 엣지(그 엣지가 이어받는다) · 다른 법인은 예전대로 · 파일에서 다시 읽어도', async () => {
  const REG = [{ id: 'vcE', name: 'KR-EDGE' }, { id: 'vcF', name: 'KR-OTHER' }]; let agent = 'edge-a';
  assert.equal(ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: row('k1', 1) }] }, { by: 'x' }).ok, true); ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'k1' }] }, { by: 'x' });
  ED._resetEdgeDeployForTest(); const p = ED.allPendingRemovals()[0]; assert.deepEqual([p.serviceTag, p.idracHost, p.osHost, p.osPort], ['T-k1', 'https://10.90.1.1', '10.90.2.1', 22]); assert.equal('osCred' in p || 'idracCred' in p, false, '계정 이름은 적지 않는다');
  const one = (cells, o = {}) => { const ctx = RUN.buildOnboardCtx({ D, corps: REG, isEdge: false, myCorps: [], edgeOf: (vc) => (vc === 'vcE' ? { agent, online: true } : null), rttOf: () => null, canView: o.canView || (() => true), canWrite: () => true, fullScope: !o.canView, ownerTier: true }).ctx; return A.analyzeOnboardRows([{ line: 1, cells, flags: {} }], ctx).rows[0]; };
  const cen = (o) => ({ name: 'kx', corp: 'KR-EDGE', collect_via: 'central', os_host: '10.90.9.9', os_cred: '개별:mon', os_key: 'password', mounts: '/', ...o });
  for (const [why, o] of [['OS 주소', { os_host: '10.90.2.1' }], ['iDRAC 주소', { idrac_host: '10.90.1.1', idrac_cred: 'e-idr' }], ['태그', { service_tag: 't-K1' }]]) { const r = one(cen(o)); assert.equal(r.code, 'existing-conflict', why); assert.match(r.reason, /아직 반영하지 않았습니다/, why); }
  assert.equal(one(cen({})).code, ''); assert.equal(one(cen({ os_host: '10.90.2.1', os_port: '2222' })).code, ''); assert.equal(one(cen({ corp: 'KR-OTHER', os_host: '10.90.2.1' })).code, '', '사설 주소는 법인끼리 겹친다');
  assert.equal(one(cen({ name: 'k1', os_host: '10.90.2.1' })).code, 'edge-to-central');
  const edge = { name: 'kx', corp: 'KR-EDGE', collect_via: 'edge', os_host: '10.90.2.1', os_cred: 'e-os', mounts: '/' };
  assert.equal(one(edge).code, '', '같은 엣지'); agent = 'edge-b'; assert.equal(one(edge).code, 'existing-conflict', '다른 엣지');
  const h = one(cen({ corp: 'KR-OTHER', os_host: '10.90.2.1' }), { canView: (v) => v === 'vcF' }); assert.equal(h.code, '', '볼 수 없는 법인의 제거 대기를 드러내지 않는다');
});

test('R70M-1 등록부 항목 하나는 한 행만 고친다 — 중앙 CSV 에서 옛 주소를 이어받은 새 서버(행 순서 무관 · iDRAC · 태그도)는 거부하고, 그 행을 반영한 뒤에는 등록된다 · 이름만 바꾼 행은 예전대로', () => {
  wipe(); for (const [name, kind] of [['c-idr', 'idrac'], ['c-os', 'os']]) KS.saveAccount({ name, kind, corp: 'vcE', username: 'u', password: 'x' });
  const run = (cells) => { const { ctx } = RUN.buildOnboardCtx({ D, corps: [{ id: 'vcE', name: 'KR-EDGE' }], isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true });
    const rows = A.analyzeOnboardRows(cells.map((c, i) => ({ line: i + 2, cells: { corp: 'KR-EDGE', collect_via: 'central', os_key: 'password', mounts: '/', ...(c.os_host ? { os_cred: 'c-os' } : {}), ...(c.idrac_host ? { idrac_cred: 'c-idr' } : {}), ...c }, flags: {} })), ctx).rows; assert.equal(RUN.applyOnboard(rows, { D, by: 'x', now: Date.now() }).ok, true); return Object.fromEntries(rows.map((r) => [r.name, r])); };
  const moved = [{ name: 'm2', os_host: '10.90.2.4' }, { name: 'm1', os_host: '10.90.2.40' }];
  for (const rows of [moved, [...moved].reverse()]) {
    run([{ name: 'm1', os_host: '10.90.2.4' }]); const r = run(rows);
    assert.deepEqual([r.m2.code, r.m1.action], ['existing-conflict', 'update']); assert.match(r.m2.reason, new RegExp(`${r.m1.line}행이 고치는 항목`)); assert.deepEqual(osMap(), { m1: '10.90.2.40' });
    assert.equal(run(rows).m2.action, 'new'); assert.deepEqual(osMap(), { m1: '10.90.2.40', m2: '10.90.2.4' }); wipe();
  }
  run([{ name: 'n1', service_tag: 'TN1', idrac_host: '10.90.1.4' }]);
  const t = run([{ name: 'n2', service_tag: 'TN2', idrac_host: '10.90.1.4' }, { name: 'n1', service_tag: 'TN1', idrac_host: '10.90.1.40' }]); assert.deepEqual([t.n2.code, t.n1.action], ['existing-conflict', 'update']); assert.deepEqual(idrNames(), ['n1']);
  // 항목의 이름을 쓰는 행이 없으면 먼저 나온 행 하나만(태그로 · 주소로 같은 항목)
  const u = run([{ name: 'n3', service_tag: 'TN1', idrac_host: '10.90.1.41' }, { name: 'n4', idrac_host: '10.90.1.40' }]); assert.deepEqual([u.n3.action, u.n4.code], ['update', 'existing-conflict']); assert.match(u.n4.reason, /2행이 고치는/);
  // 이름만 바꾼 행 · 그 이름의 행이 다른 쪽만 적었을 때는 예전대로
  wipe(); run([{ name: 'p1', os_host: '10.90.2.4' }]); assert.equal(run([{ name: 'p2', os_host: '10.90.2.4' }]).p2.action, 'update'); assert.deepEqual(osMap(), { p2: '10.90.2.4' });
  assert.equal(run([{ name: 'p3', os_host: '10.90.2.4' }, { name: 'p2', idrac_host: '10.90.1.4' }]).p3.action, 'update'); assert.deepEqual([osMap(), idrNames()], [{ p3: '10.90.2.4' }, ['p2']]);
  wipe();
});

test('R70M-2 중앙 — 주소가 같아도 태그 · 이름이 둘 다 다르면 다른 서버(거부) · 같은 이름의 태그 바꾸기는 갱신 · 그 뒤 옛 태그의 서버를 올려도 앞 항목을 덮지 않는다(새 id)', () => {
  wipe(); KS.saveAccount({ name: 'c-idr', kind: 'idrac', corp: 'vcE', username: 'u', password: 'x' });
  const one = (c) => { const { ctx } = RUN.buildOnboardCtx({ D, corps: [{ id: 'vcE', name: 'KR-EDGE' }], isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true });
    const rows = A.analyzeOnboardRows([{ line: 2, cells: { corp: 'KR-EDGE', collect_via: 'central', idrac_cred: 'c-idr', ...c }, flags: {} }], ctx).rows; assert.equal(RUN.applyOnboard(rows, { D, by: 'x', now: Date.now() }).ok, true); return rows[0]; };
  const reg = () => IDR.loadRegistry().map((x) => [x.name, x.serviceTag, x.host, x.id]).sort();
  one({ name: 'q3', service_tag: 'TQ3', idrac_host: '10.90.1.4' });
  const r = one({ name: 'q1', service_tag: 'TQ1', idrac_host: '10.90.1.4' }); assert.equal(r.code, 'existing-conflict'); assert.match(r.reason, /서비스 태그가 다른 서버/); assert.deepEqual(reg(), [['q3', 'TQ3', 'https://10.90.1.4', 'TQ3']]);
  assert.equal(one({ name: 'q9', idrac_host: '10.90.1.4' }).action, 'update', '태그를 적지 않으면 이름을 바꾼 것으로 본다(예전대로)'); assert.equal(one({ name: 'q3', service_tag: 'TQ3', idrac_host: '10.90.1.4' }).action, 'update');
  assert.deepEqual(one({ name: 'q3', service_tag: 'TQ8', idrac_host: '10.90.1.4' }).changes, ['service_tag'], '메인보드를 바꾼 서버');
  assert.equal(one({ name: 'q7', service_tag: 'TQ3', idrac_host: '10.90.1.7' }).action, 'new'); assert.deepEqual(reg(), [['q3', 'TQ8', 'https://10.90.1.4', 'TQ3'], ['q7', 'TQ3', 'https://10.90.1.7', 'TQ3-2']]);
  assert.equal(one({ name: 'q7', service_tag: 'TQ3', idrac_host: '10.90.1.7' }).action, 'unchanged');
  // 스캔이 등록한 항목(id 는 태그 · 태그 칸은 빈 옛 행)은 같은 서버다
  IDR.importServers([{ id: 'TQ5', name: 'scan', host: 'https://10.90.1.50', username: 'u', password: 'x', vcenterId: 'vcE' }]); assert.equal(one({ name: 'q5', service_tag: 'TQ5', idrac_host: '10.90.1.5' }).action, 'update');
  wipe();
});

test('R70M-2 엣지 — 이름만 바꾼 서버는 항목(id · 이력)을 잇고, 주소만 이어받은 서버는 새 항목 · 원래 서버를 다시 담아도 등록된다', async () => {
  wipe(); const ids = () => Object.fromEntries([...BM.listBmServersRaw().map((x) => [`${x.name}/os`, x.id]), ...IDR.loadRegistry().map((x) => [`${x.name}/idrac`, x.id])]);
  await apply([row('u1', 1), row('u3', 3)]); const a = ids();
  // u3 의 두 쪽을 u1 · 처음 보는 u9 가 이어받는다(u3 는 빠짐)
  let r = await apply([row('u1', 1, { osHost: '10.90.2.3' }), row('u9', 3, { osHost: '' })]); assert.deepEqual([r.ok, r.rejected], [true, 0]); let b = ids();
  assert.equal(b['u1/os'], a['u1/os']); assert.notEqual(b['u9/idrac'], a['u3/idrac'], '태그가 다른 서버의 항목을 잇지 않는다');
  // u9 의 iDRAC 쪽을 빼고 아는 서버 u1 이 그 주소를 · 처음 담는 u4 가 u9 의 옛 태그 없이
  r = await apply([row('u9', 9, { osHost: '10.90.2.9', idracHost: '' }), row('u1', 3, { osHost: '' })]); assert.deepEqual([r.ok, r.rejected], [true, 0]); assert.equal(ids()['u1/idrac'], a['u1/idrac']);
  r = await apply([row('u9', 9), row('u1', 3, { osHost: '' }), row('u3', 5)]); assert.deepEqual([r.ok, r.rejected], [true, 0], '원래 서버도 다시 등록된다'); assert.equal(ids()['u3/idrac'], 'T-u3');
  // OS 쪽(태그 칸이 없는 등록부): 아는 서버가 이어받으면 새 항목 · 이름을 바꾼 것이면 그 항목
  b = ids(); r = await apply([row('u9', 9, { osHost: '' }), row('u1', 3, { osHost: '10.90.2.9' }), row('u3', 5)]); assert.deepEqual([r.ok, r.rejected], [true, 0]); assert.notEqual(ids()['u1/os'], b['u9/os']);
  const c = ids(); await apply([row('u9', 9, { osHost: '' }), row('u1b', 3, { serviceTag: 'T-u1', osHost: '10.90.2.9' }), row('u3', 5)]); assert.deepEqual([ids()['u1b/os'], ids()['u1b/idrac']], [c['u1/os'], c['u1/idrac']], '이름을 바꿨다');
  const d = ids(); r = await apply([row('u9', 9, { osHost: '' }), row('u8', 8, { osHost: '10.90.2.9' }), row('u3', 5)]); assert.deepEqual([r.ok, r.rejected], [true, 0]); assert.notEqual(ids()['u8/os'], d['u1b/os'], '적용 상태에 적은 태그가 다르면 처음 보는 서버라도 새 항목');
  wipe();
  // 태그 없이 OS 만: 배포에 남은 서버가 내놓은 주소 · 이미 이 배포가 만든 서버가 옮겨 온 주소는 이름을 바꾼 것이 아니다
  wipe(); const os1 = (n, i, o = {}) => row(n, i, { serviceTag: '', idracHost: '', ...o }); const id1 = (n, i, o = {}) => row(n, i, { serviceTag: '', osHost: '', ...o });
  await apply([row('w1', 1, { serviceTag: '' }), os1('w2', 2), id1('w3', 3)]); b = ids();
  r = await apply([id1('w1', 1), os1('w4', 1), row('w3', 3, { serviceTag: '', osHost: '10.90.2.2' })]); assert.deepEqual([r.ok, r.rejected], [true, 0]); const k = ids();
  assert.notEqual(k['w4/os'], b['w1/os'], 'w1 은 배포에 남아 있다 — 그 OS 항목(이력)을 새 서버가 잇지 않는다'); assert.notEqual(k['w3/os'], b['w2/os'], '이미 아는 서버 w3 가 w2 의 항목을 잇지 않는다'); assert.deepEqual(Object.keys(osMap()).sort(), ['w3', 'w4']);
  wipe();
});

test("R70L-3 ⑤ 끝 기록이 실패한 뒤에도 '그 쪽을 담았다' 는 표지가 남는다 — 다음 판이 그 쪽을 빼면 지운다 · 상태 파일을 잃은 뒤 빠진 쪽은 서명을 보고하지 않는다", async () => {
  wipe(); const full = [row('v1', 1)]; const less = [row('v1', 1, { osHost: '' })];
  await failRename({ file: 'bm-onboard-applied.json', from: 2 }, () => apply(full)); assert.ok(osMap().v1);
  let r = await apply(less); assert.deepEqual([r.ok, r.removed], [true, 1]); assert.deepEqual([osMap(), idrNames()], [{}, ['v1']]); assert.equal(reported(), ED.sigOf(less));
  await apply(full); fs.writeFileSync(FILE, '{깨진'); r = await apply(less, { pending: [] }); assert.deepEqual([r.ok, r.lost], [true, true]); assert.ok(osMap().v1); assert.equal(reported(), '');
  assert.deepEqual(EA.edgeAppliedSummary().left, [{ name: 'v1', corp: 'vcE', part: 'os' }]); wipe();
});
