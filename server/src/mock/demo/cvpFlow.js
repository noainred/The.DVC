/**
 * mock/demo/cvpFlow.js — ⑪ 트래픽 흐름 데모(합성) 자료(v3.62 · mock 전용). 주소 · 대화 · 바이트는 전부 가상이다.
 *
 * 데모 CVP(mock-)의 스위치(leaf · spine · border)를 '보낸 장비' 로, 인벤토리 VM 주소(없으면 합성 주소)를 끝점으로 써서
 * **실제 집계기(agg.js createFlowAgg)에 합성 레코드를 넣고** 그 결과를 저장소에 쓴다 — 화면은 실제 저장 · 조회 경로를 그대로 탄다.
 *  - 지난 30일 시간 구간 + 지난 48시간 5분 구간. 하루 행은 중앙 워커(rollDays)가 만든다(dirty 표시).
 *  - 일부러 넣은 상태: 표본 비율을 모르는 IPFIX 장비 1대 · 순번 결손이 있는 장비 · 15분 넘게 소식 없는 장비 · 같은 대화를 두 장비가 표본(중복 의심) · 일부 구간만 받은 시간.
 *  - 이미 30일 가까운 기록이 있으면 다시 시드하지 않는다(재기동마다 덮지 않게).
 */
import { isMockMode, demoHash, demoRand, demoIp } from './flags.js';
import { isDemoId, demoSwitchSpecs } from './cvp.js';
import { listServers } from '../../cvp/registry.js';
import { store as invStore } from '../../store.js';
import { createFlowAgg, bucketStart } from '../../cvp/flow/agg.js';
import * as fstore from '../../cvp/flow/store.js';
import { createYielder } from '../../util/timeSlice.js';

const H = 3_600_000;
const SERVICES = [[6, 443], [6, 445], [6, 3260], [17, 2049], [6, 902], [6, 8000], [6, 22], [17, 53], [6, 5432], [6, 1433], [6, 9102], [6, 10006], [6, 80], [17, 123]];
const diurnal = (ts) => { const h = new Date(ts).getHours(); return 0.35 + 0.65 * Math.max(0, Math.sin(((h - 6) / 24) * Math.PI * 2)) + (h >= 1 && h <= 4 ? 0.9 : 0); };   // 낮 + 새벽 백업 봉우리

function pools(now) {
  const snap = invStore.get() || {};
  const vmIps = [];
  for (const v of Array.isArray(snap.vms) ? snap.vms : []) {
    const ip = typeof v?.ipAddress === 'string' && /^\d+\.\d+\.\d+\.\d+$/.test(v.ipAddress) ? v.ipAddress : null;
    if (ip) vmIps.push(ip);
    if (vmIps.length >= 240) break;
  }
  while (vmIps.length < 120) vmIps.push(demoIp(`flow-vm|${vmIps.length}`, 10));
  const servers = listServers().filter((s) => isDemoId(s.id));
  const exps = [];
  for (const srv of servers) {
    for (const sw of demoSwitchSpecs(srv)) {
      if (!['leaf', 'spine', 'border'].includes(sw.role) || !sw.streaming) continue;
      exps.push({ addr: sw.mgmtIp, cvpId: srv.id, key: sw.key, hostname: sw.hostname, role: sw.role, h: sw.h });
    }
  }
  void now;
  return { vmIps, exps };
}

/** 구간 하나의 합성 레코드를 집계기에 넣는다. */
function fill(agg, { vmIps, exps }, ts, scale) {
  const leaves = exps.filter((e) => e.role !== 'spine');
  if (!leaves.length) return;
  const n = Math.round(160 * scale * diurnal(ts));
  for (let i = 0; i < n; i++) {
    const seed = `${ts}|${i}`;
    // 치우친 분포 — 몇몇 끝점(백업 서버 · 스토리지)이 큰 몫
    const a = vmIps[Math.floor(Math.pow(demoRand(`a|${seed}`), 2.2) * vmIps.length)];
    const b = vmIps[Math.floor(Math.pow(demoRand(`b|${seed}`), 1.6) * vmIps.length)];
    if (a === b) continue;
    const [proto, svc] = SERVICES[Math.floor(Math.pow(demoRand(`s|${seed}`), 1.8) * SERVICES.length)];
    const ex = leaves[demoHash(`e|${a}`) % leaves.length];
    const unscaledEx = ex.h % 9 === 4;   // 이 장비는 표본 비율을 모르는 IPFIX(가상)
    const rate = 16384;
    const frames = 1 + Math.floor(demoRand(`f|${seed}`) * 6);
    const len = 900 + Math.floor(demoRand(`l|${seed}`) * 600);
    const big = svc === 9102 || svc === 3260 || svc === 2049 ? 6 : 1;   // 백업 · iSCSI · NFS 는 큼
    const rec = { src: a, dst: b, proto, sport: 40000 + (demoHash(seed) % 20000), dport: svc, input: 1 + (demoHash(`i|${a}`) % 48),
      bytes: unscaledEx ? frames * len * big : frames * len * rate * big, pkts: unscaledEx ? frames * big : frames * rate * big, rate: unscaledEx ? null : rate, scaled: !unscaledEx };
    agg.add(ex.addr, rec);
    // 스파인도 같은 대화를 표본(설정 안내를 안 따른 경우 — 중복 의심)
    if (demoHash(`dup|${seed}`) % 7 === 0) {
      const sp = exps.find((e) => e.role === 'spine' && e.cvpId === ex.cvpId);
      if (sp) agg.add(sp.addr, { ...rec, input: 49001 });
    }
  }
}

let _running = null;
export function seedDemoFlow({ now = Date.now() } = {}) {
  if (!isMockMode()) return Promise.resolve({ seeded: false });
  if (_running) return _running;
  _running = seedInner(now).finally(() => { _running = null; });
  return _running;
}
async function seedInner(now) {
  const e = await fstore.earliest(3600);
  if (e.unavailable) return { seeded: false };
  if (e.ts != null && e.ts <= now - 25 * 24 * H) return { seeded: false, already: true };
  const p = pools(now);
  if (!p.exps.length) return { seeded: false, reason: '데모 CVP 없음' };
  const y = createYielder(20);
  const hourEnd = bucketStart(now, 3600);
  let n = 0;
  for (let ts = hourEnd - 30 * 24 * H; ts < hourEnd; ts += H) {
    const agg = createFlowAgg();
    fill(agg, p, ts, 1);
    const partial = demoHash(`gap|${ts}`) % 97 === 0;
    await fstore.writeBucket({ agent: fstore.LOCAL_AGENT, res: 3600, ts, ...agg.result(), partial, coverMs: partial ? 35 * 60_000 : null, dirty: true, pushed: true, at: now });
    n += 1;
    await y();
  }
  const fineEnd = bucketStart(now, 300);
  for (let ts = fineEnd - 48 * H; ts < fineEnd; ts += 300_000) {
    const agg = createFlowAgg();
    fill(agg, p, ts, 0.25);
    await fstore.writeBucket({ agent: fstore.LOCAL_AGENT, res: 300, ts, ...agg.result(), pushed: true, at: now });
    n += 1;
    await y();
  }
  const rows = p.exps.map((x) => ({
    exporter: x.addr, proto: x.h % 9 === 4 ? 'ipfix' : 'sflow', cvpId: x.cvpId, key: x.key, hostname: x.hostname,
    firstAt: now - 30 * 24 * H, lastAt: x.h % 13 === 7 ? now - 3 * H : now - 20_000, datagrams: 80_000 + (x.h % 50_000), records: 400_000 + (x.h % 300_000),
    seqLost: x.h % 5 === 2 ? 120 + (x.h % 800) : 0, rateLast: x.h % 9 === 4 ? null : 16384, unscaled: x.h % 9 === 4, noTemplate: x.h % 9 === 4 ? 3 : 0, bad: 0,
  }));
  await fstore.replaceExporters(fstore.LOCAL_AGENT, rows, { at: now });
  console.log(`[cvp-flow] 데모(합성) 흐름 자료 ${n}구간 · 장비 ${rows.length}대를 만들었습니다`);
  return { seeded: true, buckets: n };
}
