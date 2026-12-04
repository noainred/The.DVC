/**
 * 지표 샘플러의 시험용 진입점(_sampleOnceForTest)은 데모(mock) 과거분 백필을 기본으로 띄우지 않는다(2026-12-04 main CI 실패 조사).
 *
 * 무엇이 있었나: 샘플러는 mock 모드에서 VM 할당 · 사용 추이의 과거 90일을 **기다리지 않고** 채운다(mock/demo/vmperf.js — 운영에서는 맞는 동작).
 *   시험이 목 인벤토리 전체(vCenter 20개 + 전체 합계)로 `_sampleOnceForTest()` 를 부르면 그 백필(약 50만 행 · DB 약 115MB)이 시험이 다 끝난 뒤에도 프로세스를 붙잡았다 —
 *   full158(시험 합계 3초)이 로컬 15초였고, 시험의 약 2%(디스크에 쓰거나 프로세스 · 모듈을 새로 띄우는 것)만 3~10배 느렸던 CI 실행에서 파일 시한(120초)을 넘겼다.
 *   idracTrend2666 도 같은 꼴(파일 벽시계 로컬 17초 — 그 실행에서는 시한 안에 통과).
 * 무엇을 고정하나:
 *   ① 기본 호출은 과거분을 만들지 않는다(그 vCenter 의 첫 표본이 방금 시각 그대로 · 채우는 중인 vCenter 0).
 *   ② `{ demoBackfill: true }` 는 예전처럼 띄운다(대조군 — 이 시험이 '아무것도 안 해서' 통과하는 것이 아님을 보인다). **끝날 때까지 기다린다** —
 *      기다리지 않으면 이 시험이 고치려던 꼴(끝난 뒤에도 도는 백필 · 쓰는 중인 폴더 지우기)을 작게 다시 만든다(반증 E-1).
 *   ③ 운영 경로(타이머)는 인자 없이 불러 예전 그대로 띄운다 — 끄는 것은 시험용 진입점이 넘기는 인자뿐이다(소스).
 *   ④ 운영 경로를 **행동으로** — 가짜 setInterval 로 타이머 한 틱을 실제로 돌려 과거분이 생기는지 본다(반증 2회차 R2-1: ③ 의 소스 정규식만으로는
 *      '인자가 없으면 끈다' 를 함수 본문에 넣은 변이 둘이 통과했다 — 대조군 ② 는 인자를 명시해 '인자 없음 → 기본 켜짐' 가지를 지나지 않는다).
 */
import './_isolateConfig.js';
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'samplerentry-'));
const rmTmp = () => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } };
after(() => { rmTmp(); process.once('exit', rmTmp); });
Object.assign(process.env, { CONFIG_DIR: TMP, TEMP_DB_PATH: path.join(TMP, 'host-temp.db'), DATA_SOURCE: 'mock', AUTH_ENABLED: 'false', METRICS_ROLLUP_BACKFILL: '0' });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAY = 86_400_000;

test('시험용 진입점은 데모 과거분 백필을 기본으로 띄우지 않는다 · demoBackfill:true 는 띄운다(대조군) · 운영 경로는 인자 없이 부른다', async () => {
  const { store } = await import('../src/store.js');
  const S = await import('../src/metrics/sampler.js');
  const { vmperfMeta } = await import('../src/metrics/vmperfDb.js');
  const { loadVmperfSettings } = await import('../src/metrics/vmperfSettings.js');
  const { _resetVmperfDemoForTest, _vmperfDemoRunningForTest } = await import('../src/mock/demo/vmperf.js');
  const prev = store.snapshot;
  try {
    await store.refresh();
    const snap0 = store.get();
    // vCenter 하나로 줄인다 — 대조군(②)의 백필이 2,160시간 두 벌(그 vCenter + 전체 합계)로 끝나게(목 인벤토리 전체면 21벌)
    const vc = snap0.vcenters[0];
    const mine = (x) => String(x.vcenterId) === String(vc.id);
    store.snapshot = { ...snap0, vcenters: [vc], hosts: snap0.hosts.filter(mine), vms: snap0.vms.filter(mine), datastores: (snap0.datastores || []).filter(mine) };
    const byVc = S.vmAllocRows(store.get(), { ...loadVmperfSettings(), enabled: true });
    const entry = [...byVc].find(([id, rows]) => String(id) === String(vc.id) && rows?.length);
    assert.ok(entry, '시험 전제 — 그 vCenter 의 VM 할당 행이 있다');
    const [vcId, rows] = entry;
    const first = async () => (await vmperfMeta(vcId, rows[0].metric)).firstTs;
    const settle = () => new Promise((r) => setTimeout(r, 150));   // 백필이 떴다면 첫 과거 행은 타이머가 돌기 전에(마이크로태스크만으로) 쓰인다 — 넉넉한 여유
    _resetVmperfDemoForTest();

    // ① 기본 — 과거분 없음
    const t0 = Date.now();
    await S._sampleOnceForTest();
    assert.equal(_vmperfDemoRunningForTest(), 0, '기본 호출이 백필을 띄웠다(채우는 중인 vCenter 가 있다)');
    await settle();
    const f1 = await first();
    assert.ok(f1 != null && f1 >= t0 - 60_000, `기본 호출이 과거분을 만들었다(첫 표본 ${f1 == null ? '없음' : new Date(f1).toISOString()})`);

    // ② 대조군 — 켜면 과거 90일이 채워진다. 샘플러는 기다리지 않고 띄우므로 채우는 중인 vCenter 가 0 이 될 때까지 여기서 기다린다(두 벌 · 로컬 1~2초)
    //   ('떴는가' 를 여기서 채우는 중인 수 > 0 으로 단언하지 않는다 — 샘플러의 나머지 일이 길어지면 백필이 먼저 끝나 있을 수 있다(경합). 떴다는 증거는 아래 첫 표본 시각이다.)
    await S._sampleOnceForTest({ demoBackfill: true });
    const until = Date.now() + 100_000;   // 파일 시한(120초) 안 — 넘기면 아래 단언이 사유를 말한다
    while (_vmperfDemoRunningForTest() > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    assert.equal(_vmperfDemoRunningForTest(), 0, '대조군 백필이 100초 안에 끝나지 않았다');
    const f2 = await first();
    assert.ok(f2 < t0 - 80 * DAY, `demoBackfill:true 인데 과거분이 없다(첫 표본 ${new Date(f2).toISOString()})`);

    // ③ 운영 경로 — 타이머는 인자 없이 부르고(기본 true) 끄는 것은 시험용 진입점의 인자뿐이다
    const src = stripComments(fs.readFileSync(path.join(HERE, '../src/metrics/sampler.js'), 'utf8'));
    assert.match(src, /async function sampleOnceInner\(\{ demoBackfill = true \} = \{\}\) \{/, '기본값은 띄운다');
    assert.match(src, /if \(demoBackfill\) demoVmperfBackfill\(vmperfByVc, ts\)/);
    assert.match(src, /withJob\('metrics\.sample', \(\) => sampleOnceInner\(opts\)\)/);
    assert.match(src, /export function _sampleOnceForTest\(\{ demoBackfill = false \} = \{\}\) \{ return sampleOnce\(\{ demoBackfill: demoBackfill === true \}\); \}/);
    const calls = [...src.matchAll(/\bsampleOnce\(([^)]*)\)/g)].map((m) => m[1].trim()).filter((a) => a !== 'opts');   // 선언(opts) 제외
    assert.ok(calls.length >= 4, `sampleOnce 호출부를 찾았다(${calls.length}곳)`);
    assert.deepEqual(calls.filter((a) => a !== '' && !a.startsWith('{ demoBackfill: demoBackfill === true')), [], '시험용 진입점 밖에서 sampleOnce 에 인자를 넘기는 곳이 없다(타이머는 언제나 기본값)');
  } finally { store.snapshot = prev; }
});

test('운영 경로(타이머 한 틱)는 데모 과거분 백필을 예전 그대로 띄운다 — 행동', async () => {
  const { store } = await import('../src/store.js');
  const S = await import('../src/metrics/sampler.js');
  const { vmperfMeta } = await import('../src/metrics/vmperfDb.js');
  const { loadVmperfSettings } = await import('../src/metrics/vmperfSettings.js');
  const { _vmperfDemoRunningForTest } = await import('../src/mock/demo/vmperf.js');
  const prev = store.snapshot;
  try {
    await store.refresh();
    const snap0 = store.get();
    // 앞 시험과 **다른** vCenter 하나 — 앞 시험의 대조군이 첫 vCenter 의 과거분을 이미 채웠다(같은 것을 보면 이 시험이 아무것도 안 해도 통과한다)
    const vc = snap0.vcenters[1];
    assert.ok(vc, '시험 전제 — 목 인벤토리에 vCenter 가 둘 이상이다');
    const mine = (x) => String(x.vcenterId) === String(vc.id);
    store.snapshot = { ...snap0, vcenters: [vc], hosts: snap0.hosts.filter(mine), vms: snap0.vms.filter(mine), datastores: (snap0.datastores || []).filter(mine) };
    const byVc = S.vmAllocRows(store.get(), { ...loadVmperfSettings(), enabled: true });
    const entry = [...byVc].find(([id, rows]) => String(id) === String(vc.id) && rows?.length);
    assert.ok(entry, '시험 전제 — 그 vCenter 의 VM 할당 행이 있다');
    const [vcId, rows] = entry;
    assert.equal((await vmperfMeta(vcId, rows[0].metric)).firstTs ?? null, null, '시험 전제 — 이 vCenter 의 표본이 아직 없다');

    // 타이머를 실제로 한 틱 돌린다 — rescheduleMetricsSampler 가 건 setInterval 의 콜백(= 운영 경로의 `sampleOnce()` 인자 없음)이 불린다
    const t0 = Date.now();
    mock.timers.enable({ apis: ['setInterval'] });
    try { mock.timers.tick(S.rescheduleMetricsSampler()); } finally { mock.timers.reset(); }
    // 샘플이 끝나고(lastRun.at) 기다리지 않고 띄운 백필이 끝날 때까지 — 끝나기 전에 돌아가면 이 시험이 고치려던 꼴(끝난 뒤에도 도는 백필)을 다시 만든다
    const until = Date.now() + 100_000;
    while (!(S.metricsSamplerStatus().lastRun?.at >= t0 && _vmperfDemoRunningForTest() === 0) && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    assert.ok(S.metricsSamplerStatus().lastRun?.at >= t0, '타이머 틱이 샘플을 돌리지 않았다(100초 안)');
    assert.equal(_vmperfDemoRunningForTest(), 0, '운영 경로 백필이 100초 안에 끝나지 않았다');
    const f = (await vmperfMeta(vcId, rows[0].metric)).firstTs;
    assert.ok(f != null && f < t0 - 80 * DAY, `운영 경로(타이머)가 데모 과거분을 채우지 않았다(첫 표본 ${f == null ? '없음' : new Date(f).toISOString()})`);
  } finally { store.snapshot = prev; }
});
