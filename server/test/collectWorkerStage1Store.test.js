/**
 * 수집 작업자 — 작업자 장애가 포탈의 스냅샷 · 알림에 어떻게 실리는가(실제 수집 주기 store.refresh · 가짜 감독). 1단계 점검 P-D1 과 재점검 동등성 N3 · N4.
 *
 * 고정하는 것:
 *  - 유예 안의 작업자 장애: 그 vCenter 는 **연결 상태 그대로 · '오래됨'(stale · staleBy:'collect-worker')** 이다 — '연결 실패' 가 아니고(알림 · 연결 불가 집계에 넣지 않는다),
 *    '지금 값' 도 아니다(공용 판정 unreadVcenterReasons 가 '오래됨' 으로 읽어 샘플러 · 집계가 따로 센다). '엣지 보고 끊김' 알림도 내지 않는다.
 *  - 다음 시도를 그 vCenter 의 주기만큼 미루지 않는다(다음 틱에 다시 수집 대상).
 *  - 유예를 넘기면 연결 불가 + 알림 — 제목 · 로그가 '수집 작업자 장애' 임을 말한다(vCenter 연결 실패라 하지 않는다).
 *  - 회복하면 표지가 사라진다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_SOURCE = 'live';
process.env.AUTH_ENABLED = 'false';
process.env.IDRAC_ENABLED = 'false';
const DIR = process.env.CONFIG_DIR;
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-a', name: 'A 법인', host: 'vc-a.example', username: 'svc', password: 'p', pollIntervalSec: 600 }] }));

const { store } = await import('../src/store.js');
const { secretsReady } = await import('../src/config.js');
const disp = await import('../src/collectWorker/vcenterDispatch.js');
const { unreadVcenterReasons } = await import('../src/metrics/unreadVcenters.js');
const alerts = await import('../src/alerts.js');
await secretsReady;

let now = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 20 * 60_000;
let mode = 'ok'; let runs = 0;
const DATA = (id) => ({ vcenter: { id, name: 'A 법인', status: 'connected' }, hosts: [{ id: `${id}:h1`, vcenterId: id, name: 'h1', connectionState: 'CONNECTED' }], vms: [{ id: `${id}:v1`, vcenterId: id, name: 'v1' }], datastores: [], networks: [], alarms: [] });
const sup = { ensure() {}, stop: async () => true, resume: () => true, status: () => [],
  run: async (name, task, args) => {
    runs += 1;
    if (mode === 'gone') throw Object.assign(new Error('수집 작업자 vc-1: 일을 끝내기 전에 끝났습니다(SIGKILL)'), { name: 'WorkerGoneError', code: 'WORKER_GONE' });
    if (mode === 'verdict') throw Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('vCenter vc-a.example:443 인증서 판정을 받지 못해 연결을 끊었습니다 — 수집 작업자가 포탈에 물었지만 답을 받지 못했습니다(10초 동안 답 없음)'), { name: 'TlsPeerError', code: 'ERR_TLS_PEER_UNTRUSTED', workerFault: 'verdict-unavailable' }) });
    if (mode === 'backoff') throw Object.assign(new Error('수집 작업자 vc-1: 다시 띄우기를 기다리는 중입니다'), { name: 'WorkerUnavailableError', code: 'WORKER_UNAVAILABLE', state: 'not-ready' });
    return { data: DATA(args.vc.id), side: {} };
  } };
disp._setVcenterDispatchDepsForTest({ sup, settings: () => ({ vcenter: { enabled: true, count: 1, pins: {} } }), cores: () => 16, gpuForced: () => false, now: () => now, faultGraceMs: 300_000, direct: async () => { throw new Error('포탈이 직접 수집하면 안 된다'); } });
after(() => { disp._setVcenterDispatchDepsForTest(null); store.stop?.(); });

const logs = [];
const origWarn = console.warn; const origErr = console.error;
const capture = () => { console.warn = (...a) => logs.push(['warn', a.join(' ')]); console.error = (...a) => logs.push(['error', a.join(' ')]); };
const release = () => { console.warn = origWarn; console.error = origErr; };
const vcOf = () => store.get().vcenters.find((v) => v.id === 'vc-a');
const alertsOf = () => alerts.evaluate(store.get(), { ...alerts.loadAlertConfig(), rules: { ...alerts.loadAlertConfig().rules, vcenterDown: { enabled: true }, criticalAlarms: { enabled: true }, hostDisconnected: { enabled: true } } });
const keysOf = (r) => (Array.isArray(r) ? r : r.alerts || r.active || []).map((a) => `${a.key}|${a.title}`);

test('작업자 장애 — 유예 안은 연결 그대로 + 오래됨 · 다음 틱에 다시 시도 · 유예를 넘기면 작업자 장애로 알린다 · 회복하면 표지가 사라진다', async () => {
  capture();
  try {
    await store.refresh({ force: true, collectAll: true });
    assert.deepEqual({ status: vcOf().status, stale: vcOf().stale ?? false, by: vcOf().staleBy ?? null }, { status: 'connected', stale: false, by: null });
    assert.equal(store.get().vms.length, 1);
    assert.equal(unreadVcenterReasons(store.get()).has('vc-a'), false);
    // ① 유예 안의 작업자 장애
    mode = 'gone'; logs.length = 0; const r0 = runs;
    await store.refresh({ force: true, collectAll: true });
    const v1 = vcOf();
    assert.deepEqual({ status: v1.status, stale: v1.stale, by: v1.staleBy }, { status: 'connected', stale: true, by: 'collect-worker' }, '연결 실패가 아니라 오래됨');
    assert.ok(Number.isFinite(v1.staleSince), '언제부터 낡았는지');
    assert.equal(store.get().vms.length, 1, '직전 인벤토리는 그대로 보인다');
    assert.equal(unreadVcenterReasons(store.get()).get('vc-a'), 'stale', "공용 판정이 '지금 값 아님' 으로 읽는다(샘플러 · 집계가 따로 센다)");
    assert.equal((store.get().collectionErrors || []).some((e) => e.vcenterId === 'vc-a'), false, '수집 오류 목록에 넣지 않는다');
    const k1 = keysOf(alertsOf());
    assert.deepEqual(k1.filter((k) => k.startsWith('vc:') || k.startsWith('vcstale:')), [], `vCenter 수집 실패 · 엣지 보고 끊김 알림이 없다: ${JSON.stringify(k1)}`);
    assert.ok(logs.some(([lv, m]) => lv === 'warn' && m.includes('수집 작업자 장애로 이번 주기를 수집하지 못했습니다')), '경고 한 줄');
    assert.equal(logs.some(([, m]) => m.includes(') 연결 실패:')), false, "'연결 실패' 줄로 적지 않는다");
    // 다음 시도를 미루지 않는다 — 이 vCenter 의 주기는 600초지만 다음 틱(강제 아님)에 다시 수집 대상이다
    await store.refresh({});
    assert.ok(runs > r0 + 1, `다음 틱에 다시 시도했다(${runs - r0}회)`);
    // 다른 꼴의 작업자 장애(다시 띄우기 대기)도 같다
    mode = 'backoff'; now += 100_000;
    await store.refresh({ force: true, collectAll: true });
    assert.deepEqual({ status: vcOf().status, stale: vcOf().stale, by: vcOf().staleBy }, { status: 'connected', stale: true, by: 'collect-worker' });
    // ② 유예를 넘긴다 — 연결 불가 + 알림(제목 · 로그가 작업자 장애임을 말한다)
    now += 250_000; mode = 'gone'; logs.length = 0;
    await store.refresh({ force: true, collectAll: true });
    const v2 = vcOf();
    assert.deepEqual({ status: v2.status, stale: v2.stale, code: v2.code }, { status: 'unreachable', stale: true, code: 'WORKER_GONE' });
    assert.equal(v2.staleBy, undefined);
    const k2 = keysOf(alertsOf());
    assert.ok(k2.some((k) => k === 'vc:vc-a|수집 작업자 장애로 수집 못 함: A 법인'), `알림 제목: ${JSON.stringify(k2)}`);
    assert.ok(logs.some(([lv, m]) => lv === 'error' && m.includes('수집 작업자 장애가 이어져 수집하지 못하고 있습니다')));
    assert.equal(logs.some(([, m]) => m.includes(') 연결 실패:')), false, "유예를 넘겨도 '연결 실패' 줄로 적지 않는다(로그 분석이 vCenter 연결 테스트를 안내한다)");
    // ③ 회복 — 표지 · 알림이 사라진다
    mode = 'ok';
    await store.refresh({ force: true, collectAll: true });
    assert.deepEqual({ status: vcOf().status, stale: vcOf().stale ?? false, by: vcOf().staleBy ?? null }, { status: 'connected', stale: false, by: null });
    assert.deepEqual(keysOf(alertsOf()).filter((k) => k.startsWith('vc:')), []);
    // 회복 뒤 다시 난 장애는 처음부터 유예를 센다
    mode = 'gone'; now += 1_000;
    await store.refresh({ force: true, collectAll: true });
    assert.equal(vcOf().status, 'connected');
    assert.equal(vcOf().staleBy, 'collect-worker');
    // ④ 포탈이 작업자의 인증서 물음에 답하지 못한 주기(재점검 반증 C-5 — 포탈이 10초 멈추면 멀쩡한 vCenter 가 '연결 실패' 로 적혔다): 같은 '작업자 쪽 장애' 다
    mode = 'ok'; await store.refresh({ force: true, collectAll: true });
    mode = 'verdict'; now += 1_000; logs.length = 0;
    await store.refresh({ force: true, collectAll: true });
    assert.deepEqual({ status: vcOf().status, stale: vcOf().stale, by: vcOf().staleBy }, { status: 'connected', stale: true, by: 'collect-worker' });
    assert.equal(logs.some(([, m]) => m.includes(') 연결 실패:')), false);
    now += 300_001; logs.length = 0;
    await store.refresh({ force: true, collectAll: true });
    assert.deepEqual({ status: vcOf().status, code: vcOf().code }, { status: 'unreachable', code: 'WORKER_VERDICT_UNANSWERED' }, '유예를 넘기면 실패로 — 코드는 작업자 쪽 장애임을 말한다(장비 신원 거부가 아니다)');
    assert.ok(keysOf(alertsOf()).some((k) => k === 'vc:vc-a|수집 작업자 장애로 수집 못 함: A 법인'));
    assert.ok(logs.some(([lv, m]) => lv === 'error' && m.includes('수집 작업자 장애가 이어져 수집하지 못하고 있습니다')));
    mode = 'ok'; await store.refresh({ force: true, collectAll: true });
    assert.equal(vcOf().status, 'connected');
  } finally { release(); }
});

test('목 데이터 모드로 바꾸면 떠 있던 수집 작업자를 내린다(그 분기는 작업자 맞추기보다 앞이다) — 실제 수집 주기로', async () => {
  // 재점검 반증 M31: 소스 정규식으로만 고정돼 있었다
  const { setDataSource } = await import('../src/runtime-settings.js');
  const stopped = [];
  const prevStop = sup.stop; sup.stop = async (n) => { stopped.push(n); return true; };
  try {
    mode = 'ok'; await store.refresh({ force: true, collectAll: true });
    assert.equal(disp.vcenterWorkerStatus().enabled, true);
    assert.equal(setDataSource('mock').ok, true);
    await store.refresh({ force: true, collectAll: true });
    assert.deepEqual(stopped, ['vc-1'], '작업자를 내렸다');
    const s = disp.vcenterWorkerStatus();
    assert.deepEqual({ enabled: s.enabled, reason: s.reason, applying: s.applying }, { enabled: false, reason: '목 데이터 모드 — vCenter 를 수집하지 않습니다', applying: null });
    assert.equal(disp.collectWorkersHealthStatus().enabled, false);
  } finally { sup.stop = prevStop; setDataSource('live'); }
});
