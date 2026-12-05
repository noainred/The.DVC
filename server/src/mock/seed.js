/**
 * 목업(DATA_SOURCE=mock) 데모용 보조 데이터 시더.
 *
 * 메인 스냅샷(generator.js)은 vCenter/호스트/VM/DS/네트워크/GPU/알람을 만들지만, 별도 저장소를
 * 쓰는 일부 화면(iDRAC 전력, 핑/네트워크 체크·vCenter 포트)은 라이브 콜렉터 전용이라 mock에서 빈다.
 * 여기서 mock 모드일 때만 그 저장소에 합성 시계열을 시드/갱신해 데모 화면이 채워지게 한다.
 *
 * 안전장치:
 *  - mock 모드(getDataSource()==='mock')에서만 동작. live/auto에는 절대 관여하지 않는다.
 *  - 레지스트리/대상은 '비어 있을 때만' 1회 시드(실데이터를 덮지 않음). id 접두사 'mock-'로 식별.
 *  - 폴러가 mock일 때 실제 폴 대신 이 틱을 호출한다(가드는 각 폴러가 유지 — 재진입/스로틀 그대로).
 */

import { getDataSource } from '../runtime-settings.js';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { fileMissing } from '../util/fileMissing.js';
import { registerStateFile } from '../util/stateFiles.js';

export function isMockMode() {
  try { return getDataSource() === 'mock'; } catch { return false; }
}

// 이름 기반 안정 해시(같은 서버는 항상 같은 기준값 → 틱마다 미세 흔들림만).
function hash(s) { let h = 0; for (let i = 0; i < String(s).length; i++) h = (h * 31 + String(s).charCodeAt(i)) | 0; return Math.abs(h); }
// v2.716: 서비스태그 규칙은 mock/serviceTag.js 하나(생성기도 같은 규칙으로 ESXi 호스트 태그를 만든다 — 순환을 피해 잎 모듈로 옮겼다).
import { mockServiceTag } from './serviceTag.js';
export { mockServiceTag };
function jitter(base, pct = 0.08) { return Math.max(0, Math.round(base * (1 + (Math.random() * 2 - 1) * pct))); }
const HOUR = 3_600_000;

/* ───────────────────────── iDRAC 전력 ───────────────────────── */

let idracSeeded = false;
function baseWatts(name, model = '') {
  const m = /R760|DL380|SR650|C240/i.test(model) ? 480 : /R750|DL360/i.test(model) ? 400 : 340;
  return m + (hash(name) % 140); // 모델 기준 + 서버별 고정 편차
}

// mock Dell 호스트를 iDRAC로 1회 등록. 전력 이력 백필은 demo/idrac.js.
// v3.26.0: 비어 있을 때 + **mock 항목뿐이고 ESXi 데모 등록이 그 규모의 절반 미만일 때 빠진 호스트만 보충**(v2.914 이전 규모 186 호스트로
//   시드된 데모 설치본이 650 호스트 규모로 늘게 — 사람이 등록한 서버가 하나라도 있으면 건드리지 않는다). 저장은 한 번에 묶는다.
async function ensureIdracSeed(snapshot) {
  if (idracSeeded) return;
  idracSeeded = true;
  const { loadRegistry, importServers } = await import('../idrac/registry.js');
  const reg = loadRegistry();
  if (reg.some((s) => !String(s.id).startsWith('mock-'))) return;   // 실데이터 있으면 시드 안 함
  const hosts = (snapshot?.hosts || []).filter((h) => /dell/i.test(h.vendor || ''));
  if (!hosts.length) { idracSeeded = false; return; } // 스냅샷 아직이면 다음 틱 재시도
  const have = new Set(reg.filter((s) => String(s.id).startsWith('mock-idrac-')).map((s) => String(s.id)));
  if (have.size >= Math.ceil(hosts.length / 2)) return;
  const add = [];
  for (const h of hosts) {
    const id = `mock-idrac-${h.vcenterId}-${h.name}`;
    if (have.has(id)) continue;
    // 사설 대역의 합성 iDRAC 주소(실제 폴은 mock 분기로 안 함).
    const ip = `10.${hash(h.vcenterId) % 250}.${hash(h.name) % 250}.${(hash(h.name) >> 4) % 254 + 1}`;
    add.push({ id, name: h.name, host: ip, username: 'root', password: 'mock', vcenterId: h.vcenterId,
      // v2.708: 예전 `MOCK${해시 앞 6자리}` 는 70대가 11개 태그를 공유해 전력·인벤토리가 11대로 합쳐졌다 — 고유 태그로.
      serviceTag: mockServiceTag(`${h.vcenterId}|${h.name}`), hostNames: [h.name] });
  }
  const r = add.length ? importServers(add, 'merge') : null;
  const n = r?.ok ? r.added : 0;
  // v2.708: 전력 이력 백필(14일 — 최근 24시간 10분)은 demo/idrac.js backfillPower 가 서버마다 한다(곡선이 '지금' 값과 이어지게).
  if (n) console.log(`[mock] iDRAC 전력 데모 시드: ${n}대${have.size ? `(기존 ${have.size}대에 보충)` : ''}`);
}

/**
 * mock 모드 iDRAC 폴 틱 — 실제 Redfish 폴 대신 등록 서버에 현재 전력 샘플 1개씩 적재.
 * v2.708: `wattsOf`(서버 id → W, 데모 곡선 — idrac/poller.js 가 demo/idrac.js demoPowerNow 로 넘긴다)가 있으면 그 값을 쓴다
 *   (백필과 같은 곡선이라 '지금' 에서 값이 튀지 않게). 이 모듈이 데모 모듈을 import 하지 않는 이유: 순환(flags.js → seed.js).
 */
export async function mockIdracPollTick(snapshot, { wattsOf = null } = {}) {
  if (!isMockMode()) return null;
  await ensureIdracSeed(snapshot);
  const { loadRegistry } = await import('../idrac/registry.js');
  const reg = loadRegistry();
  if (!reg.length) return { measured: 0 };
  const { getDb } = await import('../idrac/db.js');
  const db = await getDb();
  const ts = Date.now();
  const samples = reg.map((s) => ({ serverId: s.id, watts: (wattsOf instanceof Map ? wattsOf.get(String(s.id)) : null) ?? jitter(baseWatts(s.name, s.model)), ts }));
  // v3.80 2차: 쓰기 차례를 기다리는 비동기판(idrac/db.js insertManyAsync) 먼저.
  try { if (db.insertManyAsync) await db.insertManyAsync(samples); else db.insertMany(samples); } catch { /* */ }
  return { measured: samples.length };
}

/* ───────────────────────── 핑 / 네트워크 ───────────────────────── */

let pingSeeded = false;
// 지역별 대략 RTT(ms) — 한국 사용자 기준(아시아 가깝고 유럽/미국 멀다). generator.region 사용.
const REGION_RTT = { '아시아': 28, '중국': 70, '북미': 175, '유럽': 255 };
function rttFor(region) { return jitter(REGION_RTT[region] || 120, 0.15); }

/**
 * v3.75.0: 데모 Ping 시드를 건너뛸 사유(순수) — 'real'(사람이 등록한 대상) · 'seeded'(이미 시드) · null(시드). 데모 엣지 대상(`edge_mock-`)은 실 대상이 아니다.
 * v3.76.0(반증 F7): `marked` = 시드 표지 파일이 있다(이 설치본에서 한 번 넣었다) — 사람이 데모 vCenter 대상을 다 지운 뒤에도 다시 넣지 않는다.
 */
export function pingSeedSkip(targets = [], { marked = false } = {}) {
  const isDemoTarget = (id) => /^(mock-|edge_mock-)/.test(String(id || ''));
  if (targets.some((t) => !isDemoTarget(t?.id))) return 'real';
  if (marked || targets.some((t) => String(t?.id || '').startsWith('mock-vc'))) return 'seeded';
  return null;
}
const PING_SEED_MARK = registerStateFile('demo-ping-seed.json');
const pingSeedMarkFile = () => path.join(config.configDir, PING_SEED_MARK);
function markPingSeeded() {
  try { atomicWriteFileSync(pingSeedMarkFile(), JSON.stringify({ v: 1, at: Date.now() }), { mode: 0o600 }); }
  catch (e) { console.warn(`[mock] Ping 데모 시드 표지를 쓰지 못했습니다(다음 기동에 다시 넣을 수 있음): ${e?.code || e?.message || e}`); }
}
async function ensurePingSeed(snapshot) {
  if (pingSeeded) return;
  const { listTargets, addTarget } = await import('../ping/store.js');
  const vcs = snapshot?.vcenters || [];
  if (!vcs.length) return; // 스냅샷 아직
  pingSeeded = true;
  // 실(사람이 등록한) 대상이 있으면 시드 안 함 · 이미 시드했으면(재기동) 다시 하지 않음.
  // v3.75.0(하위 탭 순회로 확인): 예전 `listTargets().length` 는 데모 엣지 대상(edgeSeed.js — `edge_mock-*`)이 먼저 들어가면 참이 되어
  //   vCenter 도달 · 포트 시드를 영영 건너뛰었다 — 네트워크 › Ping 모니터링 · vCenter 포트 응답속도가 '대상이 없습니다' 였다. 데모 id 는 실 대상이 아니다.
  // v3.76.0(반증 F7): 표지 파일(읽기 오류도 '있음' 쪽 — 다시 넣지 않는 쪽)로 '한 번 넣었다' 를 기억한다. 예전 설치본(표지 없음)은 데모 vCenter 대상이 남아 있으면 표지를 남긴다.
  const marked = !fileMissing(pingSeedMarkFile());
  const skip = pingSeedSkip(listTargets(), { marked });
  if (skip === 'seeded' && !marked) markPingSeeded();
  if (skip) return;
  let n = 0;
  for (const vc of vcs) {
    const ip = `10.${hash(vc.id) % 250}.${hash(vc.name) % 250}.10`;
    // vCenter 도달(핑 모니터링) + 443/902 포트 응답(vCenter 포트)
    addTarget({ id: `mock-vc-${vc.id}`, name: vc.name, host: ip, kind: 'tcp', port: 443, source: 'vcenter', vcenterId: vc.id, datacenterId: vc.id });
    addTarget({ id: `mock-vcp443-${vc.id}`, name: `${vc.name}:443`, host: ip, kind: 'tcp', port: 443, source: 'vcport', vcenterId: vc.id });
    addTarget({ id: `mock-vcp902-${vc.id}`, name: `${vc.name}:902`, host: ip, kind: 'tcp', port: 902, source: 'vcport', vcenterId: vc.id });
    n++;
  }
  // 24h 백필(15분 간격) — 산점/추세 즉시 표시.
  const { getPingDb } = await import('../ping/db.js');
  const db = await getPingDb();
  const now = Date.now(); const step = 15 * 60_000; const recs = [];
  for (const vc of vcs) {
    const region = vc.region;
    for (const tid of [`mock-vc-${vc.id}`, `mock-vcp443-${vc.id}`, `mock-vcp902-${vc.id}`]) {
      for (let t = now - 24 * HOUR; t <= now; t += step) {
        const down = Math.random() < 0.01; // 1% 다운 표본
        recs.push({ target: tid, ts: t, rtt: down ? null : rttFor(region), ok: !down });
      }
    }
  }
  try { db.insertMany(recs); } catch { /* */ }
  if (n) markPingSeeded();
  if (n) console.log(`[mock] 핑/네트워크 데모 시드: vCenter ${n}개(도달+443+902) + 24h 시계열`);
}

/** mock 모드 핑 폴 틱 — 실제 probe 대신 대상별 합성 RTT 1개씩 적재. */
export async function mockPingPollTick(snapshot) {
  if (!isMockMode()) return null;
  await ensurePingSeed(snapshot);
  const { listTargets } = await import('../ping/store.js');
  const targets = listTargets().filter((t) => t.enabled !== false);
  if (!targets.length) return { measured: 0 };
  const vcRegion = new Map((snapshot?.vcenters || []).map((v) => [v.id, v.region]));
  const { getPingDb } = await import('../ping/db.js');
  const db = await getPingDb();
  const ts = Date.now();
  const recs = targets.map((t) => {
    const down = Math.random() < 0.01;
    return { target: t.id, ts, rtt: down ? null : rttFor(vcRegion.get(t.vcenterId)), ok: !down };
  });
  try { db.insertMany(recs); } catch { /* */ }
  return { measured: recs.length };
}
