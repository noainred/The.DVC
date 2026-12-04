/**
 * 지표 샘플러의 시험용 진입점(_sampleOnceForTest)은 데모(mock) 과거분 백필을 기본으로 띄우지 않는다(2026-12-04 main CI 실패 조사).
 *
 * 무엇이 있었나: 샘플러는 mock 모드에서 VM 할당 · 사용 추이의 과거 90일을 **기다리지 않고** 채운다(mock/demo/vmperf.js — 운영에서는 맞는 동작).
 *   시험이 목 인벤토리 전체(vCenter 21개)로 `_sampleOnceForTest()` 를 부르면 그 백필(49만 행 · 약 66MB)이 시험이 다 끝난 뒤에도 프로세스를 붙잡았다 —
 *   full158(시험 합계 3초)이 로컬 15초 · CI 평소 수십 초였고, 러너가 평소의 약 2.5배 느렸던 실행에서 파일 시한(120초)을 넘겼다. idracTrend2666 도 같은 꼴(로컬 17초).
 * 무엇을 고정하나:
 *   ① 기본 호출은 과거분을 만들지 않는다(그 vCenter 의 첫 표본이 방금 시각 그대로).
 *   ② `{ demoBackfill: true }` 는 예전처럼 띄운다(대조군 — 이 시험이 '아무것도 안 해서' 통과하는 것이 아님을 보인다).
 *   ③ 끄는 표지는 시험용 진입점 안에서만 바뀐다(운영 타이머 경로가 실수로 백필을 잃지 않게 — 소스).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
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

test('시험용 진입점은 데모 과거분 백필을 기본으로 띄우지 않는다 · demoBackfill:true 는 띄운다(대조군) · 표지는 진입점 안에서만 바뀐다', async () => {
  const { store } = await import('../src/store.js');
  const S = await import('../src/metrics/sampler.js');
  const { vmperfMeta } = await import('../src/metrics/vmperfDb.js');
  const { loadVmperfSettings } = await import('../src/metrics/vmperfSettings.js');
  const { _resetVmperfDemoForTest } = await import('../src/mock/demo/vmperf.js');
  const prev = store.snapshot;
  try {
    await store.refresh();
    const snap0 = store.get();
    // vCenter 하나로 줄인다 — 대조군(②)의 백필이 2,160시간 한 벌로 끝나게(목 인벤토리 전체면 21벌)
    const vc = snap0.vcenters[0];
    const mine = (x) => String(x.vcenterId) === String(vc.id);
    store.snapshot = { ...snap0, vcenters: [vc], hosts: snap0.hosts.filter(mine), vms: snap0.vms.filter(mine), datastores: (snap0.datastores || []).filter(mine) };
    const byVc = S.vmAllocRows(store.get(), { ...loadVmperfSettings(), enabled: true });
    const entry = [...byVc].find(([id, rows]) => String(id) === String(vc.id) && rows?.length);
    assert.ok(entry, '시험 전제 — 그 vCenter 의 VM 할당 행이 있다');
    const [vcId, rows] = entry;
    const first = async () => (await vmperfMeta(vcId, rows[0].metric)).firstTs;
    const settle = () => new Promise((r) => setTimeout(r, 150));   // 기다리지 않는 백필이 떴다면 첫 묶음(240시간)을 쓰고도 남는 시간
    _resetVmperfDemoForTest();

    // ① 기본 — 과거분 없음
    const t0 = Date.now();
    await S._sampleOnceForTest();
    await settle();
    const f1 = await first();
    assert.ok(f1 != null && f1 >= t0 - 60_000, `기본 호출이 과거분을 만들었다(첫 표본 ${f1 == null ? '없음' : new Date(f1).toISOString()})`);

    // ② 대조군 — 켜면 과거 90일이 채워진다(끝날 때까지 기다린다: 한 vCenter · 수 초 안)
    await S._sampleOnceForTest({ demoBackfill: true });
    const until = Date.now() + 60_000;
    let f2 = await first();
    while (!(f2 < t0 - 80 * DAY) && Date.now() < until) { await new Promise((r) => setTimeout(r, 100)); f2 = await first(); }
    assert.ok(f2 < t0 - 80 * DAY, `demoBackfill:true 인데 과거분이 없다(첫 표본 ${new Date(f2).toISOString()})`);

    // 표지는 호출이 끝나면 풀린다 — 뒤이은 기본 호출이 앞 호출의 '켜짐' 을 물려받지 않고, 운영 경로(표지 false)도 그대로다
    const src = stripComments(fs.readFileSync(path.join(HERE, '../src/metrics/sampler.js'), 'utf8'));
    assert.equal((src.match(/_noDemoBackfill\s*=(?!=)/g) || []).length, 3, '표지 대입은 선언 · 진입점의 켜기 · 끄기 셋뿐이다');
    assert.match(src, /export async function _sampleOnceForTest\(\{ demoBackfill = false \} = \{\}\) \{\s*_noDemoBackfill = !demoBackfill;\s*try \{ return await sampleOnce\(\); \} finally \{ _noDemoBackfill = false; \}\s*\}/);
    assert.match(src, /if \(!_noDemoBackfill\) demoVmperfBackfill\(vmperfByVc, ts\)/, '운영 경로는 표지가 꺼져 있을 때 예전 그대로 백필을 띄운다');
  } finally { store.snapshot = prev; }
});
