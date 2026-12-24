/**
 * test/authStopLateOk.test.js — 정지 기록 파일을 못 읽는 동안, **옛 비밀번호로 돌던 수집의 늦은 성공**이 이미 거부된 그 비밀번호를 다시 열지 않는다(util/authGuard.js clearAuthStop).
 *
 *   재현(v3.131.1 반증): 주 수집이 vc-1 에 로그인해 도는 사이 계정의 비밀번호가 바뀌고 → 부하 추이 수집이 vc-1 에서 거부되고 → 사용자가 vc-1 의 비밀번호를 고쳐 연결 시험이 통한 뒤
 *   → 주 수집이 끝나며 옛 비밀번호의 성공을 알린다. 그 성공으로 지문을 열면 아직 고치지 않은 나머지 다섯 대가 모두 거부된 비밀번호로 로그인한다(계정 잠금).
 * 실제 수집 함수 · 연결 시험을 돌린다. 문서용 주소로 가는 연결은 이 파일이 띄운 가짜 vCenter 로 돌린다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fault, startFakeVcenter } from './_fakeVcenter.js';

Object.assign(process.env, { DATA_SOURCE: 'live', SSRF_ALLOW_LOOPBACK: 'true', VMSERIES_MIN_FREE_GB: '0', VMSERIES_CONCURRENCY: '1' });
const DIR = process.env.CONFIG_DIR; const OLD = 'Right#12345'; const NEW = 'New#67890';
let valid = OLD; let logins = [];
const fake = await startFakeVcenter({ login: (b) => { const pw = /<password[^>]*>([^<]*)</.exec(b)?.[1]; const ok = pw === valid; logins.push(`${pw === NEW ? '새' : '옛'}:${ok ? '통함' : '거부'}`); return ok ? null : [500, fault('Cannot complete login due to an incorrect user name or password.', 'InvalidLogin')]; } });
const real = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const o = (Array.isArray(args[0]) ? args[0][0] : args[0]) || {}; const host = String(o.host || args[1] || '');
  return host.startsWith('192.0.2.') ? real.call(this, { host: '127.0.0.1', port: fake.port }) : real.apply(this, args);
};
after(async () => { net.Socket.prototype.connect = real; await fake.close(); });

const { vcAuthGuard: G } = await import('../src/vcenter/restClient.js'); const { store } = await import('../src/store.js'); const VR = await import('../src/vcenter/registry.js');
const body = (i, password) => ({ id: `vc-${i}`, name: `vc-${i}`, host: `http://192.0.2.${i}`, username: 'svc', password, location: { city: 'x', country: 'KR', lat: 1, lng: 1 } });
const must = (r) => { assert.ok(r && r.ok !== false, JSON.stringify(r)); return r; };
const until = async (fn, why) => { for (let i = 0; i < 400; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(why); };
const taken = () => { const a = logins; logins = []; return a; };

test('주 수집이 도는 사이 비밀번호가 바뀌어도, 그 수집의 늦은 성공은 거부된 비밀번호를 나머지 vCenter 에 내보내지 않는다', async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [] })); for (let i = 1; i <= 6; i++) must(VR.addVcenter(body(i, OLD)));
    fs.rmSync(path.join(DIR, 'vcenter-auth-stops.json'), { recursive: true, force: true }); fs.mkdirSync(path.join(DIR, 'vcenter-auth-stops.json')); G._resetForTest(); G.peekAuthStop(body(1, OLD)); assert.ok(G.unreadable(), '전제 — 정지 기록 파일을 못 읽는다');
    const { saveVmSeriesSettings } = await import('../src/vmseries/settings.js'); saveVmSeriesSettings({ enabled: true, scope: 'all' }); const { runVmSeriesNow } = await import('../src/vmseries/poller.js');
    fake.opts.slowMs = 1500; let ended = false; const main = store.refresh().finally(() => { ended = true; }); await until(() => logins.length, '주 수집이 로그인하지 않았다'); await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(taken(), ['옛:통함'], '못 읽는 동안에는 한 대만 먼저 확인한다'); valid = NEW;   // 계정의 비밀번호가 바뀌었다
    const get = store.get; store.get = () => ({ source: 'live', vcenters: [{ id: 'vc-1', name: 'vc-1', collectSource: 'direct' }], vms: [{ id: 'vc-1:vm-1', name: 'w', vcenterId: 'vc-1', powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096, host: 'h' }], hosts: [] });
    try { await runVmSeriesNow('schedule'); } finally { store.get = get; } assert.deepEqual(taken(), ['옛:거부'], '같은 vCenter 의 다른 수집이 거부됐다');
    must(VR.updateVcenter('vc-1', body(1, NEW))); assert.equal((await VR.testConnection({ id: 'vc-1' })).ok, true); taken(); assert.equal(ended, false, '전제 — 주 수집은 아직 돌고 있다'); await main; taken();
    fake.opts.slowMs = 0; for (let n = 0; n < 2; n++) { for (const v of store.vcLast.keys()) store.vcLast.set(v, 0); await store.refresh(); }
    const next = taken(); assert.ok(next.includes('새:통함'), JSON.stringify(next)); assert.deepEqual(next.filter((x) => x !== '새:통함'), [], '고치지 않은 다섯 대는 로그인하지 않는다');
  } finally { console.warn = warn; }
});
