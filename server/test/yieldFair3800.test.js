import './_isolateConfig.js';
/**
 * v3.80 3차(2026-12-04 7분 재측정 — 기동 뒤 150~225ms 멈춤 확정분) 회귀 시험.
 *   ① 공용 차례 줄 — createYielder 로 양보한 작업은 **루프 한 바퀴(check 단계)에 하나만** 깨어난다 · 먼저 선 순서(공정).
 *      예전에는 저마다 setImmediate 로 깨어나 같은 check 단계에서 N × 15ms 가 한 덩어리였다(178초 183ms).
 *   ② bmusage 로그 주기 끝 — 서버 사이에 양보(주기 전체가 양보기 하나) · 분류기가 부른 쪽 양보기를 쓴다(95초 187ms).
 *   ③ SAN 데모 배치 — 양보판(sanDemoLayoutsAsync)이 동기 판과 같은 결과 · 팹마다 양보 · 같은 캐시 · 합류 · 폴러가 먼저 기다린다(50.7초 155~225ms).
 *   ④ ISL 단서 — 스위치 사이에 양보(portSeries 는 마이크로태스크로만 건넜다 — 178초).
 * 바퀴 세기: 스스로 다시 거는 setImmediate 하나(한 check 단계에 한 번) — 그 사이 깨어난 수를 센다(시각이 아니라 순서라 부하에 흔들리지 않는다).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';
delete process.env.CENTRAL_URL;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, '..', 'src', rel), 'utf8');
const TS = await import('../src/util/timeSlice.js');
let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }

/** 루프 바퀴 세기 — start() 뒤 phase() 는 지금 check 단계 번호. stop() 으로 멈춘다. */
function phaseCounter() {
  let n = 0; let on = true;
  const tick = () => { n += 1; if (on) setImmediate(tick); };
  setImmediate(tick);
  return { phase: () => n, stop: () => { on = false; } };
}

test('① 공용 차례 줄 — 양보한 작업은 한 바퀴에 하나만 깨어나고, 선 순서대로 돈다', async () => {
  const pc = phaseCounter();
  const wakes = [];   // [작업 번호, 바퀴]
  const task = async (id) => {
    const y = TS.createYielder(1e-6);   // 부를 때마다 양보(시간 판정을 늘 넘긴다)
    for (let i = 0; i < 12; i++) { if (await y()) wakes.push([id, pc.phase()]); }
    return y.count();
  };
  const counts = await Promise.all([0, 1, 2, 3].map(task));
  pc.stop();
  assert.deepEqual(counts, [12, 12, 12, 12], '작업마다 12번 양보했다');
  const perPhase = new Map();
  for (const [, ph] of wakes) perPhase.set(ph, (perPhase.get(ph) || 0) + 1);
  const most = Math.max(...perPhase.values());
  assert.equal(most, 1, `한 바퀴에 깨어난 작업이 ${most}개 — 하나여야 한다(같은 check 단계에서 잇달아 깨면 N × 조각이 한 덩어리)`);
  // 공정 — 앞 8번의 깨어남에 네 작업이 두 번씩(긴 작업 하나가 줄을 독차지하지 않는다)
  const first8 = wakes.slice(0, 8).map(([id]) => id).sort();
  assert.deepEqual(first8, [0, 0, 1, 1, 2, 2, 3, 3], `선 순서대로 돈다(실제 ${JSON.stringify(wakes.slice(0, 8))})`);
  assert.equal(TS._turnQueueLength(), 0, '다 끝나면 줄이 빈다');
});

test('① 공용 차례 줄 — 양보 사이에 타이머가 돈다(한 작업만 있어도 · 시간 판정 아래면 양보하지 않는다)', async () => {
  let fired = 0;
  const iv = setInterval(() => { fired += 1; }, 0);
  try {
    const y = TS.createYielder(1e-6);
    // 타이머는 최소 1ms 뒤라 항목마다 1.2ms 바쁘게 돈다 — 양보가 루프를 넘기면 그 사이 타이머가 돈다(양보가 없으면 0번)
    for (let i = 0; i < 12; i++) { spin(1.2); await y(); }
    assert.ok(fired >= 6, `양보 12번 동안 타이머 ${fired}번 — 루프가 돌았다`);
  } finally { clearInterval(iv); }
  const lazy = TS.createYielder(60_000);
  assert.equal(await lazy(), false, '조각 시간 안이면 양보하지 않는다');
  assert.equal(lazy.count(), 0);
});

/* ───────────── ② bmusage 로그 주기 끝 ───────────── */

const HOUR = 3_600_000;
const NOW = Math.floor(Date.now() / HOUR) * HOUR - 30 * 60_000;
const emptyOut = ['##JOURNAL', 'J#absent', '##DMESG', 'K#absent', '##SECURE', 'S#absent', '##AUDIT', 'A#absent', '##APPLOG', 'G#absent', 'F#absent', '##END'].join('\n');
const syslog = (ts, msg) => { const d = new Date(ts); const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]; return `${M} ${String(d.getDate()).padStart(2, ' ')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')} h sshd[1]: ${msg}`; };
const secOut = (n) => ['##JOURNAL', 'J#absent', '##DMESG', 'K#absent', '##SECURE', ...Array.from({ length: n }, (_, i) => `S|${syslog(NOW - 60_000 + i, `Failed password for root from 203.0.113.${i % 200} port ${i} ssh2`)}`),
  'S#ino=11', 'S#size=900', 'S#mode=inc', `S#n=${n}`, 'S#off=900', '##AUDIT', 'A#absent', '##APPLOG', 'G#absent', 'F#absent', '##END'].join('\n');
const spin = (ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* 바쁜 대기 */ } };

test('② 로그 주기 끝 — 서버 사이에 양보한다(서버 하나가 조각보다 짧아도 · 줄 없는 출력이어도)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const RUN = await import('../src/bmusage/logs/run.js');
  const { config } = await import('../src/config.js');
  const ctx = { on: true, cfg: RUN.LOG_DEFAULTS, agent: config.agent?.name || '', cursors: new Map() };
  const N = 24;
  const res = Array.from({ length: N }, (_, i) => ({ target: { key: `Y${i}` }, os: { extra: { logs: { stdout: emptyOut } } } }));
  // 서버마다 4ms(데모 합성 자리) — 각자는 조각(15ms)보다 짧다. 예전에는 서버마다 양보기를 새로 만들어 한 번도 양보하지 않았다.
  const pc = phaseCounter();
  const p0 = pc.phase();
  const st = await RUN.finishLogCycle(res, ctx, { now: NOW, demoStdout: () => { spin(4); return emptyOut; } });
  const spent = pc.phase() - p0;
  pc.stop();
  assert.equal(st.servers, N, JSON.stringify(st));
  assert.ok(spent >= 4, `서버 ${N}대 × 4ms ≈ 96ms 동안 루프가 ${spent}바퀴 — 서버 사이에 양보해야 한다`);
});

test('② 분류기는 부른 쪽 양보기를 쓴다(buildLogWrite → classifyItems — 주기 전체가 양보기 하나)', async () => {
  const RUN = await import('../src/bmusage/logs/run.js');
  const C = await import('../src/bmusage/logs/classify.js');
  let calls = 0;
  const yielder = async () => { calls += 1; return false; };
  await C.classifyItems([{ src: 'secure', unit: 'sshd', ts: NOW, msg: 'Failed password for root from 203.0.113.9 port 1 ssh2' }], { now: NOW, yielder });
  assert.ok(calls >= 1, '분류기가 받은 양보기를 불렀다');
  calls = 0;
  await RUN.buildLogWrite({ key: 'Z1', stdout: secOut(3), prev: null, now: NOW, yielder });
  assert.ok(calls >= 1, 'buildLogWrite 가 양보기를 분류기로 넘겼다');
  const src = read('bmusage/logs/run.js');
  assert.match(src, /const maybeYield = createYielder\(15\);\n(?:.*\n){0,2}\s+for \(const r of results\) \{\n\s+const key = r\?\.target\?\.key;\n\s+if \(!key\) continue;\n\s+await maybeYield\(\);/, '주기 끝 루프 맨 앞에서 양보');
  assert.match(src, /buildLogWrite\(\{ key, stdout: ex\.stdout, prev: ctx\.cursors\.get\(key\) \|\| null, now, cfg: ctx\.cfg, yielder: maybeYield \}\)/, '같은 양보기를 넘긴다');
});

test('② 로그 적재 — 커밋 뒤 양보는 루프 한 바퀴(nextLoopTurn)', () => {
  const src = read('bmusage/logs/store.js');
  // v3.82: COMMIT 과 같은 동기 구간에서 쓰기 차례도 놓는다(양보 너머로 쥐지 않는다 — walRelease3820 ⑪)
  assert.match(src, /if \(performance\.now\(\) - txAt >= sliceMs\) \{ db\.exec\('COMMIT'\); open = false; turnDone\(\); settle\(\); await nextLoopTurn\(\); \}/);
});

/* ───────────── ③ SAN 데모 배치 ───────────── */

function sanSnap(nVc = 5, hostsPer = 18) {
  const vcenters = Array.from({ length: nVc }, (_, i) => ({ id: `vc-y${i}` }));
  const hosts = [];
  for (const vc of vcenters) for (let j = 0; j < hostsPer; j++) hosts.push({ name: `esx${String(j).padStart(2, '0')}.${vc.id}`, vcenterId: vc.id });
  return { vcenters, hosts };
}

test('③ SAN 데모 배치 양보판 — 동기 판과 같은 결과 · 팹마다 양보 · 같은 캐시 · 합류', async () => {
  const D = await import('../src/mock/demo/sanswitch.js');
  D._resetSanDemoForTest();
  const snap = sanSnap();
  const pc = phaseCounter();
  const p0 = pc.phase();
  const [a, b] = await Promise.all([D.sanDemoLayoutsAsync(snap, { sliceMs: 1e-6 }), D.sanDemoLayoutsAsync(snap, { sliceMs: 1e-6 })]);
  const spent = pc.phase() - p0;
  pc.stop();
  assert.equal(a, b, '같은 스냅샷의 동시 호출은 합류한다(같은 Map)');
  assert.ok(spent >= 9, `vCenter 5 × 팹 2 = 10조각 — 루프 ${spent}바퀴(팹마다 양보)`);
  assert.ok(spent <= 16, `루프 ${spent}바퀴 — 합류하지 않고 두 번 만들면 약 20바퀴다`);
  assert.equal(D.sanDemoLayouts(snap), a, '동기 판이 같은 캐시를 맞힌다(다시 만들지 않는다)');
  const sync = D.planSanDemo(snap);
  assert.deepEqual(JSON.parse(JSON.stringify([...a.values()])), JSON.parse(JSON.stringify(sync)), '양보판과 동기 판의 결과가 같다(코어 하나)');
  // 스냅샷이 바뀌면 다시 만든다
  const snap2 = sanSnap(6, 4);
  const c = await D.sanDemoLayoutsAsync(snap2);
  assert.notEqual(c, a);
  assert.equal(c.size, D.planSanDemo(snap2).length);
  D._resetSanDemoForTest();
});

test('③ 양보판이 도는 사이 동기 판이 먼저 채우면 그 Map 을 쓴다(객체가 둘로 갈리지 않게)', async () => {
  const D = await import('../src/mock/demo/sanswitch.js');
  D._resetSanDemoForTest();
  const snap = sanSnap(3, 6);
  const p = D.sanDemoLayoutsAsync(snap, { sliceMs: 1e-6 });
  await new Promise((r) => setImmediate(r));
  const sync = D.sanDemoLayouts(snap);   // 양보판이 아직 끝나지 않았다 — 동기 판이 캐시를 채운다
  assert.equal(await p, sync, '양보판은 먼저 채워진 같은 Map 을 돌려준다');
  assert.equal(D.sanDemoLayouts(snap), sync, '캐시도 그 Map 그대로');
  D._resetSanDemoForTest();
});

test('③ 폴러 · 시드는 동기 배치 조회 전에 양보판을 기다린다', () => {
  const poller = read('sanswitch/poller.js');
  assert.match(poller, /await sanDemoLayoutsAsync\(store\.get\(\)\);[^\n]*\n\s+snap = await demoBuildInTurn\(\(\) => buildSanDemoSnapshot\(full, sanDemoLayoutFor\(full, store\.get\(\)\)/);
  const perf = read('sanswitch/perfPoller.js');
  assert.match(perf, /await sanDemoLayoutsAsync\(store\.get\(\)\);[^\n]*\n\s+const ports = sanDemoPortBps\(sanDemoLayoutFor\(full, store\.get\(\)\)/);
  const demo = read('mock/demo/sanswitch.js');
  assert.match(demo, /const layouts = \[\.\.\.\(await sanDemoLayoutsAsync\(snapshot\)\)\.values\(\)\];/, '시드가 처음 배치를 양보하며 만든다');
});

/* ───────────── ④ ISL 단서 ───────────── */

test('④ ISL 단서 — 스위치 사이에 양보한다(portSeries 는 마이크로태스크로만 건넌다)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const I = await import('../src/sanswitch/islClue.js');
  const ids = Array.from({ length: 20 }, (_, i) => ({ id: `mock-san-isl-A${i}`, name: `SW${i}` }));
  await I.islCluesFor(ids.slice(0, 1));   // DB 열기 · 모듈 불러오기(첫 호출의 I/O)를 먼저 끝낸다 — 아래는 양보만 센다
  const pc = phaseCounter();
  const p0 = pc.phase();
  const out = await I.islCluesFor(ids.slice(1), { sliceMs: 1e-6 });
  const spent = pc.phase() - p0;
  pc.stop();
  assert.equal(out.size, 19);
  assert.ok(spent >= 15, `스위치 19대 — 루프 ${spent}바퀴(스위치 사이에 양보)`);
});

/* ───────────── ⑤ CVP 엔드포인트 MAC — 법인 판정은 vCenter 별 한 번 ───────────── */

test('⑤ CVP 엔드포인트 MAC 고르기 — 법인 판정이 항목(호스트 · VM)마다 datacenters.json 을 stat 하지 않는다', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const P = await import('../src/cvp/poller.js');
  const DC = await import('../src/datacenter/store.js');
  const { config } = await import('../src/config.js');
  assert.ok(!config.agent?.centralUrl, '중앙(법인 판정이 도는 쪽)으로 돈다');
  DC.addDatacenter({ id: 'corp-y', name: 'Y 법인' });
  DC.setVcenterDatacenter('vc-y0', 'corp-y');
  const mac = (i) => `00:50:56:${(i >> 16 & 255).toString(16).padStart(2, '0')}:${(i >> 8 & 255).toString(16).padStart(2, '0')}:${(i & 255).toString(16).padStart(2, '0')}`;
  const hosts = Array.from({ length: 60 }, (_, i) => ({ id: `h${i}`, vcenterId: `vc-y${i % 3}`, nics: [{ mac: mac(i) }] }));
  const vms = Array.from({ length: 900 }, (_, i) => ({ id: `vm${i}`, vcenterId: `vc-y${i % 3}`, host: `h${i % 60}`, dev: { nics: [{ mac: mac(10_000 + i) }] } }));
  const file = path.join(config.configDir, 'datacenters.json');
  const real = fs.statSync; let stats = 0;
  fs.statSync = function (p, ...a) { if (String(p) === file) stats += 1; return real.call(this, p, ...a); };
  let out;
  try { out = await P.endpointMacsFor({ id: 'cvp-y', datacenterId: 'corp-y' }, { endpointPerCycle: 5000 }, { now: NOW, snap: { hosts, vms } }); }
  finally { fs.statSync = real; }
  assert.ok(stats <= 6, `호스트 60 · VM 900 → datacenters.json stat ${stats}번 — vCenter(3개) 별 한 번이어야 한다`);
  // 판정은 그대로 — 법인(corp-y = vc-y0)의 호스트 · VM MAC 만 고른다
  const want = new Set([...hosts.filter((h) => h.vcenterId === 'vc-y0').map((h) => h.nics[0].mac), ...vms.filter((v) => v.vcenterId === 'vc-y0').map((v) => v.dev.nics[0].mac)]
    .map((m) => m.replace(/:/g, '').toLowerCase()));
  assert.ok(Array.isArray(out) && out.length === want.size, `고른 MAC ${out?.length} — 법인 몫 ${want.size}`);
  assert.ok(out.every((m) => want.has(String(m).replace(/[:.-]/g, '').toLowerCase())), '다른 법인 MAC 이 섞이지 않는다');
});

/* ───────────── ⑥ iDRAC 등록부 — 읽기만 하는 경로는 복사하지 않는다 ───────────── */

test('⑥ iDRAC 등록부 — 공유본은 깊게 얼어 있고 복사본은 고쳐도 캐시가 그대로 · 전력 합계 · 귀속 색인은 복사하지 않는다', async () => {
  const R = await import('../src/idrac/registry.js');
  const S = await import('../src/idrac/service.js');
  const CA = await import('../src/idrac/corpAttribution.js');
  for (let i = 0; i < 5; i++) {
    const r = R.addServer({ id: `bm-y${i}`, name: `bm-y${i}`, host: `10.9.0.${i + 1}`, username: 'root', password: `pw${i}`, hostNames: [`esx-y${i}.lab`], serviceTag: `TAG${i}` });
    assert.ok(r?.ok !== false, JSON.stringify(r));
  }
  const shared = R.loadRegistryShared();
  assert.equal(shared.length, 5);
  assert.ok(Object.isFrozen(shared) && Object.isFrozen(shared[0]) && Object.isFrozen(shared[0].hostNames), '공유본은 깊게 얼었다');
  assert.throws(() => { shared[0].name = 'x'; }, TypeError, '공유본을 고치면 그 자리에서 던진다(조용히 캐시를 더럽히지 않는다)');
  const copy = R.loadRegistry();
  assert.ok(!Object.isFrozen(copy[0]), '복사본은 얼지 않았다');
  copy[0].name = '바뀐 이름'; copy[0].hostNames.push('x');
  assert.equal(R.loadRegistryShared()[0].name, 'bm-y0', '복사본을 고쳐도 캐시는 그대로');
  assert.equal(R.loadRegistry()[0].hostNames.length, 1);
  // 읽기만 하는 경로 — structuredClone 을 부르지 않는다(예전에는 전력 합계 한 번에 세 번 · 귀속 색인 한 번)
  const real = globalThis.structuredClone; let clones = 0;
  globalThis.structuredClone = (v, o) => { clones += 1; return real(v, o); };
  try {
    await S.allMeasuredPower({ hosts: [] });
    const lp = await S.localPowerByHostName();
    assert.ok(lp instanceof Map);
    CA.attributeBareMetalFromSnap([], { vcenters: [], hosts: [] });
    CA.vcIndexFromSnap({ vcenters: [], hosts: [] });
  } finally { globalThis.structuredClone = real; }
  assert.equal(clones, 0, `읽기 전용 경로가 등록부를 ${clones}번 복사했다`);
  assert.ok(Object.isFrozen(R.loadRegistryShared()[0]), '저장 뒤 캐시도 언다');
  // 바깥으로 돌려주는 목록은 여전히 복사본(호출부가 고칠 수 있다)
  assert.ok(!Object.isFrozen(CA.allPhysicalServers()[0]), 'allPhysicalServers 는 복사본');
});
