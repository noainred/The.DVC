/**
 * 엣지 베어메탈 집계 — 중앙(OC2) 측 캐시.
 *
 * 각 엣지(현장) 포탈은 자기 데이터센터의 베어메탈 서버(전력 미보고분 포함)를 중앙으로 push 한다.
 * 중앙은 vCenter 인벤토리(hosts/vms)나 원격 전력(remotePowerByHost)만으로는 보이지 않는
 * '전력 없는 베어메탈'까지 여기 모아 통합 인벤토리에 병합한다(DC별 검색).
 *
 * 메모리 + 디스크(CONFIG_DIR/central-fleet.json) 보관. 오래된 에이전트 보고는 TTL로 만료한다.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config, clampIntervalMs } from '../config.js';
import { bumpFleetRev } from '../insights/fleetRev.js';
import { atomicWriteFileSync, safeLoadText } from '../util/atomicWrite.js'; // v2.582 ARCH-3: 상태 파일도 원자 쓰기(절단본 → 로드 실패 → 다음 저장이 빈 값으로 덮어쓰는 왕복 손상 차단)
import { registerExitFlush } from '../util/exitFlush.js'; // v2.582 ARCH-4: 디바운스 저장은 종료 시 동기 flush 를 등록한다
import { readJsonFile, READ_RETRY_MS } from '../util/jsonFileLoad.js'; // 87회차 ⓐ: 읽기 오류 ≠ 손상(공용 읽기 판정)
import { inRetryWindow } from '../util/jsonFileRead.js';   // 128회차: 재읽기 간격 판정은 공용(시계가 뒤로 가도 그 차만큼 굳지 않게)
import { capStr, capTrim } from '../util/capStr.js';
import { numOrNull } from '../util/numOrNull.js';
import { sanitizeDev } from '../idrac/deviceTag.js';   // 77회차 — 엣지가 올린 '어느 장비인가'(엣지 agent/fleetPush.js 와 짝)
import { sanitizeHwSummary, mgmtHostOf } from '../idrac/hwSummary.js'; // v3.3.0 엣지 하드웨어 요약 · iDRAC 주소 정제(엣지 agent/fleetPush.js 와 짝)
import { sanitizeFwPush } from '../bmcheck/fw.js';       // v3.45 물리서버 점검 — 엣지가 보낸 펌웨어 구성요소 정제
import { sanitizeBiosPush } from '../bmcheck/bios.js';   // v3.45 물리서버 점검 — 엣지가 보낸 BIOS 설정 정제
import { ledStateOf } from '../idrac/ledState.js';           // v3.50 위치 LED 상태 — 아는 값(on · blink · off)만
import { summarizeRegistryError, REGISTRY_ERROR_LABEL } from '../util/registryCore.js'; // v2.744(회귀 검토 GD-R1)
import { envPositive } from '../util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)
import { logAudit } from '../audit.js';   // 결정(76~105 남긴 것 · 2026-11-20) A6: 읽기 오류 창을 합칠 때의 기록

const FILE = path.join(config.configDir, 'central-fleet.json');
const TTL_MS = envPositive(process.env.CENTRAL_FLEET_TTL_MS, 1_800_000); // 30분 무보고 시 만료 · 54회차: 식 기본값도 envPositive(음수면 바로 만료되던 것)
const MAX_AGENTS = envPositive(process.env.CENTRAL_FLEET_MAX_AGENTS, 500); // 에이전트 수 상한(메모리 보호)
// v2.601(감사 CEN2601-03): 원소 상한. 예전에는 에이전트당 50,000 × 500 에이전트를 받았고, 공유 토큰은 본문 agent 이름을
//   마음대로 고를 수 있어 이름 40개 × 50,000 원소로 RSS 가 크게 불고 central-fleet.json 이 195MB 가 되어 **저장마다 약 1.8초**
//   이벤트 루프가 멈췄다(JSON.stringify 전량). 현실적인 에이전트당 상한 + 전체 상한 + '검증되지 않은 이름' 별도 상한을 둔다.
//   잘린 원소는 **개수로 밝힌다**(omitted — 조용한 상한 금지).
const PER_AGENT_MAX = envPositive(process.env.CENTRAL_FLEET_MAX_PER_AGENT, 5_000);
const TOTAL_MAX = envPositive(process.env.CENTRAL_FLEET_MAX_TOTAL, 20_000);
// 검증되지 않은 이름(공유 토큰 + 중앙이 모르는 이름)은 이름 수·원소 수를 작게 묶는다 — 검증된 엣지의 몫을 밀어내지 못하게.
const UNVERIFIED_MAX_AGENTS = envPositive(process.env.CENTRAL_FLEET_MAX_UNVERIFIED_AGENTS, 20);
const UNVERIFIED_TOTAL_MAX = envPositive(process.env.CENTRAL_FLEET_MAX_UNVERIFIED_TOTAL, 5_000);
const norm = (s) => String(s || '').trim().toLowerCase();

// null-proto: 에이전트 이름이 '__proto__' 등이어도 프로토타입 오염 없이 일반 키로 저장.
let cache = Object.create(null); // agent -> { at, generatedAt, baremetal: [...] }
/** 파일 본문 → 캐시(상한 이전에 저장된 큰 파일도 줄여 올린다). 던지면 손상. */
function parseFleetFile(text) {
  const p = JSON.parse(text);
  const out = p && typeof p === 'object' ? Object.assign(Object.create(null), p.fleet || {}) : Object.create(null);
  // v2.601 CEN2601-03: 상한 이전에 저장된 큰 파일도 에이전트당 상한으로 줄여 올린다(다음 저장이 다시 작아지게).
  for (const [a, e] of Object.entries(out)) {
    if (!e || typeof e !== 'object' || !Array.isArray(e.baremetal)) { delete out[a]; continue; }
    if (e.baremetal.length > PER_AGENT_MAX) { e.omitted = (Number(e.omitted) || 0) + (e.baremetal.length - PER_AGENT_MAX); e.baremetal = e.baremetal.slice(0, PER_AGENT_MAX); }
    // 84회차 F1: 상한 이전에 저장된 긴 generatedAt 도 올릴 때 줄인다(다음 저장이 다시 작아지게)
    if (typeof e.generatedAt === 'string' && e.generatedAt.length > 40) e.generatedAt = capTrim(e.generatedAt, 40) || null;
  }
  return out;
}
// 87회차 ⓐ(84회차 남긴 것 ② — 권장안): 공용 읽기 판정(util/jsonFileLoad.js). 예전 catch 하나는 **읽기 오류**(EACCES · EIO)도 '읽지 못해 빈 캐시' 로 보고
//   다음 저장(5초 디바운스)이 온전한 원본을 그 사이 들어온 몇 엣지분으로 덮었다. 이제 읽기 오류면 원본을 두고 그동안 저장하지 않으며, 저장 시점에
//   READ_RETRY_MS 간격으로 다시 읽어 읽히면 메모리에 없는 엣지분만 합친다(메모리 쪽이 더 새 push). 손상은 예전과 같다(빈 캐시 — 엣지의 다음 push 로 채워짐).
let readBlocked = false; let readRetryAt = 0;
{
  const r = readJsonFile(FILE, { parse: parseFleetFile, preserve: false });
  if (r.kind === 'ok') cache = r.value;
  else if (r.kind === 'read-error') { readBlocked = true; readRetryAt = Date.now() + READ_RETRY_MS; console.warn(`[central-fleet] ${path.basename(FILE)} 읽기 오류(${(capStr(r.error?.code, 32) || 'read-error')}) — 손상이 아니라 원본은 그대로 둡니다 · 읽힐 때까지 저장하지 않습니다(그동안 빈 캐시 — 엣지의 다음 push 로 채워집니다).`); }
  else if (r.kind === 'corrupt') console.warn(`[central-fleet] ${path.basename(FILE)} 를 읽지 못해 빈 캐시로 시작합니다(엣지의 다음 push 로 채워집니다): ${safeLoadText(r.error)}`);
}
/** 87회차 ⓐ: 저장해도 되는가 — 읽기 오류였으면 간격마다 다시 읽어 합친다. 아직 못 읽으면 false. */
function fleetWritable() {
  if (!readBlocked) return true;
  if (inRetryWindow(Date.now(), readRetryAt, READ_RETRY_MS)) return false;
  const r = readJsonFile(FILE, { parse: parseFleetFile, preserve: false });
  if (r.kind === 'read-error') { readRetryAt = Date.now() + READ_RETRY_MS; return false; }
  let n = 0; let superseded = 0;
  if (r.kind === 'ok') { for (const [a, e] of Object.entries(r.value)) { if (!(a in cache)) { cache[a] = e; n += 1; } else superseded += 1; } if (n) bumpFleetRev(); }
  readBlocked = false; readRetryAt = 0;
  noteFleetWindowMerge(r, n, superseded);   // 결정 A6: 감사 로그 · 콘솔 한 줄(창마다 한 번)
  return true;
}
/** 87회차 ⓐ: 테스트 · 진단 — 함대 파일을 읽지 못해 저장을 멈춘 상태인가. */
export function fleetReadBlocked() { return readBlocked; }

/*
 * 결정(76~105 남긴 것 · 2026-11-20) A6(권장안 — 동작은 현행 유지 + 기록): 함대 파일 읽기 오류 창 동안 push 로 들어온 엣지분은 파일과 대조 전이다
 *   (합칠 때 메모리 쪽이 이긴다 — 더 새 push). 함대에는 vCenter 소유 칸이 없고(엣지 이름이 키 — 개별 토큰은 자기 이름만 쓴다) 원소 귀속은 위임 인벤토리 소유
 *   (central/inventory.js — 그 창의 TOFU 기록은 그쪽)로 가른다. 여기서는 창을 닫을 때 합친 결과(파일에서 되살린 엣지 · 창 동안 push 가 파일 값을 대신한 엣지 ·
 *   그중 이름을 검증하지 못한 것)를 감사 로그 · 콘솔에 한 줄 남긴다 — 조용히 합치지 않는다.
 */
const WINDOW_TRACK_MAX = 1_000;
const windowAgents = new Map();   // 창 동안 push 한 엣지 이름 → verified
let windowOverflow = 0;
function noteFleetWindowPush(agent, verified) {
  if (!readBlocked) return;
  if (windowAgents.has(agent) || windowAgents.size < WINDOW_TRACK_MAX) windowAgents.set(agent, !!verified || windowAgents.get(agent) === true);
  else windowOverflow += 1;
}
function noteFleetWindowMerge(r, restored, superseded) {
  const pushed = windowAgents.size + windowOverflow;
  const unverified = [...windowAgents.values()].filter((v) => !v).length;
  const head = r.kind === 'ok' ? '다시 읽었습니다(읽기 오류 풀림 — 파일의 엣지분을 합쳤습니다)' : `다시 읽었지만 ${r.kind === 'missing' ? '파일이 없어' : '파일이 손상돼'} 합치지 못했습니다(읽기 오류 풀림 — 지금 메모리 값을 씁니다)`;
  const detail = `${head} — 창 동안 push 한 엣지 ${pushed}(그중 이름 미검증 ${unverified}) · 그 push 가 파일 값을 대신한 엣지 ${superseded} · 파일에서 되살린 엣지 ${restored}`;
  console.warn(`[central-fleet] ${path.basename(FILE)} ${detail}`);
  try { logAudit({ user: 'system', action: 'central-fleet.unread-window-merge', target: path.basename(FILE), detail }); } catch { /* 감사 실패가 저장을 막지 않게 */ }
  windowAgents.clear(); windowOverflow = 0;
}

let writeTimer = null;
let writing = false;   // 비동기 원자 쓰기 진행 중
let dirty = false;     // 마지막 쓰기 이후 바뀐 것이 있다(종료 flush 판정)
function persistSoon() {
  dirty = true;
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    // v2.591 L8: 대상 파일에 직접 비동기 쓰기였다(v2.582 ARCH-3 주석은 '원자 쓰기' 라 적었다) — 쓰는 중 종료되면 절단본이
    //   남아 재기동 시 JSON 무효 → 빈 함대로 시작했다(재현: 1MB 시점 exit). 임시 파일에 쓰고 rename 한다(루프를 막지 않게 비동기).
    if (writing) { persistSoon(); return; }
    if (!fleetWritable()) { persistSoon(); return; }   // 87회차 ⓐ: 읽기 오류 중 — 원본을 덮지 않고 다음 주기에 다시 본다
    writing = true; dirty = false;
    const tmp = `${FILE}.tmp-${process.pid}`;
    (async () => {
      try {
        await fs.promises.mkdir(path.dirname(FILE), { recursive: true });
        await fs.promises.writeFile(tmp, JSON.stringify({ fleet: cache }), { mode: 0o600 });
        await fs.promises.rename(tmp, FILE);
      } catch { dirty = true; try { await fs.promises.unlink(tmp); } catch { /* */ } }
      finally { writing = false; }
    })();
  }, 5_000);
  writeTimer.unref?.();
}

// 종료(SIGTERM/SIGINT/exit) 시 디바운스 대기 중인 마지막 엣지 보고를 동기로 flush — 재시작 시 ~5초
// 윈도우 유실 방지. 중앙 역할일 때만 핸들러 등록(테스트/엣지에서 부작용·중복 쓰기 방지).
export function flushEdgeFleetNow() {
  if (!fleetWritable()) return;   // 87회차 ⓐ: 읽기 오류 중에는 원본을 덮지 않는다(종료 flush 포함)
  if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
  dirty = false;
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); atomicWriteFileSync(FILE, JSON.stringify({ fleet: cache }), { mode: 0o600 }); } catch { /* best-effort */ }
}
if (config.central?.token && !config.agent?.centralUrl) {
  // v2.582 ARCH-4: 자체 exit 훅 대신 공용 레지스트리(util/exitFlush.js). 시그널 훅은 두지 않는다 — index.js
  // gracefulExit 이 process.exit 을 부르므로 exit 훅 하나로 flush 가 보장된다(v2.447 판단 그대로).
  // v2.591 L8: 비동기 쓰기가 진행 중이거나(writing) 그 뒤 바뀐 것이 있으면(dirty) 동기 원자 쓰기로 마무리한다 —
  //   예전에는 writeTimer 가 있을 때만 flush 해 '쓰는 중' 종료를 건너뛰었다.
  registerExitFlush('central/fleet', () => { if (writeTimer || writing || dirty) flushEdgeFleetNow(); });
  // v2.447(감사 I3): 종료 결정은 index.js gracefulExit 한 곳에만 둔다 — 여기서 process.exit 을 부르지 말 것.
}

/**
 * 엣지가 push한 베어메탈 목록 저장.
 * @param {object} [opts]
 * @param {boolean} [opts.verified=true] 이름이 검증됐는가(개별 토큰 또는 중앙이 이미 아는 이름). false 면 별도 작은 상한.
 * @param {(vcenterId:string)=>boolean} [opts.vcAllowed] 원소의 vcenterId 를 이 에이전트가 써도 되는가(v2.601 CEN2601-02).
 *   거짓이면 그 원소를 버리지 않고 **vcenterId 만 비운다**(미귀속) — 서버 자체는 실재하므로 목록에서 사라지게 하지 않는다.
 * @returns {{accepted:number, omitted:number, vcenterBlanked:number}}
 */
/**
 * v2.606(감사 RECENT2606-03·EDGE2606-05 중앙 부분): 엣지가 **일부를 빼고 보낸** 목록(fleetPush partial 모드)이면 그 사실을 보관한다.
 *   예전에는 본문의 partial·unreadVcenters·withheldItems 를 받지도 저장하지도 않아, 엣지가 뺀 베어메탈 대수가 중앙에서 조용히
 *   사라졌다(엣지 주석은 '본문·상태·콘솔에 밝힌다' 를 약속했다). 엣지의 보류 판정은 그대로 두고 중앙은 **밝히기만** 한다.
 *   값은 좁힌다 — vCenter id 는 글자 32개(128자), 개수는 0 이상 정수만(못 읽으면 null — 0 으로 지어내지 않는다).
 */
export function sanitizeFleetPartial(p) {
  if (!p || typeof p !== 'object' || p.partial !== true) return null;
  const unread = (Array.isArray(p.unreadVcenters) ? p.unreadVcenters : [])
    .filter((x) => typeof x === 'string' && x.trim()).slice(0, 32).map((x) => capStr(x.trim(), 128));
  const n = numOrNull(p.withheldItems);
  return { partial: true, unreadVcenters: unread, withheldItems: n != null && n >= 0 ? Math.round(n) : null };
}
export function setEdgeFleet(agent, baremetal, generatedAt, { verified = true, vcAllowed = null, partial = null } = {}) {
  const a = String(agent || '').trim();
  if (!a) return { accepted: 0, omitted: 0, vcenterBlanked: 0 };
  // 신규 '미검증' 이름이 상한이면 가장 오래된 미검증 보고를 밀어낸다(검증된 엣지는 건드리지 않는다).
  if (!verified && !cache[a]) {
    const unv = Object.entries(cache).filter(([, e]) => e && e.verified === false);
    if (unv.length >= UNVERIFIED_MAX_AGENTS) {
      const oldest = unv.sort((x, y) => (x[1]?.at || 0) - (y[1]?.at || 0))[0];
      if (oldest) { delete cache[oldest[0]]; console.warn(`[central-fleet] 검증되지 않은 에이전트 이름 상한(${UNVERIFIED_MAX_AGENTS}) — 가장 오래된 '${oldest[0]}' 퇴출`); }
    }
  }
  // 이 에이전트가 받을 수 있는 원소 수 = min(에이전트당 상한, 전체 상한 − 다른 에이전트 합, [미검증] 미검증 합 상한 − 다른 미검증 합)
  let others = 0, othersUnv = 0;
  for (const [k, e] of Object.entries(cache)) {
    if (k === a || !e) continue;
    const n = Array.isArray(e.baremetal) ? e.baremetal.length : 0;
    others += n; if (e.verified === false) othersUnv += n;
  }
  let room = Math.max(0, Math.min(PER_AGENT_MAX, TOTAL_MAX - others));
  if (!verified) room = Math.max(0, Math.min(room, UNVERIFIED_TOTAL_MAX - othersUnv));
  // v2.591(3차 감사 PR-8): null·문자열 원소는 건너뛴다(v2.548 S1 규약) — `{"baremetal":[null]}` 가 TypeError → 500 이었다.
  const valid = Array.isArray(baremetal) ? baremetal.filter((b) => b && typeof b === 'object' && !Array.isArray(b)) : [];
  const omitted = Math.max(0, valid.length - room);
  let vcenterBlanked = 0;
  const vcOf = (b) => {
    const v = typeof b.vcenterId === 'string' || typeof b.vcenterId === 'number' ? capStr(b.vcenterId, 128) : '';
    if (v && typeof vcAllowed === 'function' && !vcAllowed(v)) { vcenterBlanked++; return ''; }
    return v;
  };
  const list = valid.slice(0, room).map((b) => ({
    // v2.607(TIM2607-01): 상주 레코드 문자열은 capStr — `.slice` 는 본문 원문(최대 1MB)을 붙잡는다.
    fleetId: capStr(b.fleetId || b.serviceTag || b.serverId || '', 256),
    name: capStr(b.name || '', 256),
    model: capStr(b.model || '', 256),
    serviceTag: capStr(b.serviceTag || '', 128),
    ...(verified ? (() => { const dev = sanitizeDev(b.dev); return dev ? { dev } : {}; })() : {}),   // 어느 장비인가(77회차 — idrac/deviceTag.js · 옛 엣지는 없다). 몇 초 전인지가 늘 바뀌므로 분류 서명에는 넣지 않는다
    // 엣지 push는 '전력 미보고 베어메탈' 메타 전용(설계). 전력은 원격 수집(collector pull) 경로로만
    // 중앙에 반영되므로 엣지 watts는 항상 null로 정규화 — fleet KPI와 FinOps/PowerMap의 이중계상 차단.
    watts: null,
    vcenterId: vcOf(b),
    source: capStr(b.source || '', 32),
    // v2.887(서비스 인벤토리): 엣지 등록부의 중앙 스캔 엔트리 id — 글자만(객체·수는 빈 값), 128자 상한. 구버전 엣지는 없다(빈 값).
    // 필드가 없으면(2.887 전 엣지) null — '' (엔트리 없음)와 구분한다(서비스 인벤토리 5차 R18: '구버전 엣지' 사유)
    scanRangeId: typeof b.scanRangeId === 'string' ? capStr(b.scanRangeId, 128) : null,
    // 6차 2(서비스 인벤토리): 태그가 없을 때의 엣지 fleetId — 글자만 · 256자. 구버전 엣지는 없다(null — 승계 없음, 예전과 같다).
    untaggedId: typeof b.untaggedId === 'string' && b.untaggedId.trim() ? capStr(b.untaggedId.trim().toLowerCase(), 256) : null,
    // v3.3.0(물리서버 폴더 하드웨어): 하드웨어 요약(아는 키만 · 수는 수로 · 글자 상한 · 시각은 수신 시각으로 자름) · iDRAC 관리 주소(호스트 글자만).
    //   없거나 형식이 아니면 키를 만들지 않는다. 분류 서명(hashList)에는 넣지 않는다 — 인벤토리 시각이 바뀔 때마다 fleet 캐시가 무효화되지 않게.
    //   **검증된 이름(개별 토큰)만** 받는다(반증 F10 — 주소는 중앙 관리자가 누르는 링크 · SSH 대상이 된다. 공유 토큰의 이름 주장으로 남의 주소를 심지 못하게).
    ...(verified ? (() => { const hw = sanitizeHwSummary(b.hw, { now: Date.now() }); return hw ? { hw } : {}; })() : {}),
    ...(verified ? (() => { const h = mgmtHostOf(b.mgmtHost); return h ? { mgmtHost: h } : {}; })() : {}),
    // v3.45(물리서버 점검): 펌웨어 구성요소(아는 종류만 · 이름은 다시 정규화 · 서버당 40 · 글자 상한) · BIOS 설정(아는 키만 · 글자 64자).
    //   없거나 형식이 아니면 키를 만들지 않는다(= 보내지 않음 — 판정은 '엣지가 보내지 않음' 으로 따로 센다). hw 와 같은 이유로 **검증된 이름만** 받고
    //   분류 서명(hashList)에는 넣지 않는다. 다른 법인 서버의 '다수 값' 을 흔들 수 없다 — 판정 묶음은 법인 안이고 법인 귀속(vcenterId)은 위 vcOf 가 소유를 본다.
    ...(verified ? (() => { const fw = sanitizeFwPush(b.fw); return fw ? { fw } : {}; })() : {}),
    ...(verified ? (() => { const bios = sanitizeBiosPush(b.bios); return bios ? { bios } : {}; })() : {}),
    ...(verified ? (() => { const led = ledStateOf(b.led); return led ? { led } : {}; })() : {}),
  }));
  if (omitted) console.warn(`[central-fleet] '${a}' 베어메탈 ${valid.length}대 중 ${omitted}대를 상한으로 받지 않았습니다(에이전트당 ${PER_AGENT_MAX} · 전체 ${TOTAL_MAX}${verified ? '' : ` · 미검증 이름 합 ${UNVERIFIED_TOTAL_MAX}`}).`);
  if (vcenterBlanked) console.warn(`[central-fleet] '${a}' 가 소유하지 않은 vCenter 로 귀속된 베어메탈 ${vcenterBlanked}대 — 귀속(vcenterId)을 비웠습니다.`);
  // 신규 에이전트인데 상한 초과 → 가장 오래된 보고를 밀어내고 받는다(메모리 무한 누적 방지).
  if (!cache[a] && Object.keys(cache).length >= MAX_AGENTS) {
    const oldest = Object.entries(cache).sort((x, y) => (x[1]?.at || 0) - (y[1]?.at || 0))[0];
    if (oldest) { delete cache[oldest[0]]; console.warn(`[central-fleet] 에이전트 상한(${MAX_AGENTS}) 초과 — 가장 오래된 '${oldest[0]}' 퇴출(신규 '${a}' 수용)`); }
  }
  // 내용 해시(전력 제외 — 미세 변동으로 무효화 폭증 방지). 분류에 영향 주는 필드만.
  const sig = hashList(list);
  const prev = cache[a];
  const part = sanitizeFleetPartial(partial);
  // 84회차 F1: generatedAt 은 시각 표시로만 쓴다 — 유한수 또는 짧은 글자만(/inventory 14회차 C-3 · 17회차 R-1 과 같은 규칙). 예전에는 글자를
  //   길이 제한 없이 받아 수 MB 글자가 캐시 · central-fleet.json · 관리 화면 응답에 그대로 남았다(재현: 3MB 글자가 listEdgeFleet 에 그대로).
  const gen = typeof generatedAt === 'number' && Number.isFinite(generatedAt) ? generatedAt : (typeof generatedAt === 'string' ? (capTrim(generatedAt, 40) || null) : null);
  const at = Date.now(); cache[a] = { at, listAt: at, generatedAt: gen, baremetal: list, sig, verified: !!verified, ...(omitted ? { omitted } : {}), ...(vcenterBlanked ? { vcenterBlanked } : {}), ...(part ? { partial: part } : {}) };
  noteFleetWindowPush(a, verified);   // 결정 A6: 읽기 오류 창이면 기록(합칠 때 합계)
  if (!prev || prev.sig !== sig) bumpFleetRev(); // 내용이 바뀐 경우에만 캐시 무효화
  persistSoon();
  return { accepted: list.length, omitted, vcenterBlanked, ...(part ? { partial: part } : {}) };
}

/**
 * v2.744(감사 EDGE-01): 엣지가 **iDRAC 등록부를 읽지 못해** 목록 대신 상태 전용 보고를 보냈을 때 — 직전 목록을 지우지 않고
 *   만료 시각(at)만 미룬다. 예전 엣지는 손상 등록부 위에서 빈 목록을 보내 이 캐시를 0대로 교체했다(agent/fleetPush.js 주석).
 *   · 직전 목록이 없으면 아무것도 만들지 않는다(지어낸 '0대' 행 금지) — `noPrior`.
 *   · 보류에는 시한이 있다(v2.601 규약): 처음 보류한 때부터 UNREADABLE_HOLD_MS(기본 24시간)가 지나면 at 을 더 미루지 않는다 —
 *     그 뒤 TTL 이 흐르면 목록이 만료로 빠진다(복구되지 않는 등록부의 옛 목록을 영원히 '지금 목록' 으로 두지 않는다).
 *   · 목록 내용(sig)은 그대로라 fleet 캐시 무효화(bumpFleetRev)를 하지 않는다. 다음 정상 push(setEdgeFleet)가 표지를 지운다.
 *   · 받는 것은 사유 글자와 시각뿐이다(아는 필드만 — 글자 200자).
 * @returns {{kept:number, noPrior?:true, holdExpired?:true, since?:number, changed?:boolean}}  changed = 보류가 막 시작됐거나 막 시한을 넘겼다
 */
export const UNREADABLE_HOLD_MS = Math.max(TTL_MS, clampIntervalMs(numOrNull(process.env.CENTRAL_FLEET_UNREADABLE_HOLD_MS) ?? 86_400_000, 86_400_000, 60_000));   // 빈 값·0·음수는 기본 24시간(v2.605 TIM2605-04 규약)
export function holdEdgeFleet(agent, { registryUnreadable = null, now = Date.now() } = {}) {
  const a = String(agent || '').trim();
  if (!a) return { kept: 0, noPrior: true };
  const e = cache[a];
  if (!e || !Array.isArray(e.baremetal)) return { kept: 0, noPrior: true };
  const ru = registryUnreadable && typeof registryUnreadable === 'object' ? registryUnreadable : {};
  const at = numOrNull(ru.at);
  const started = !Number.isFinite(e.registryUnreadable?.since);   // 이번 보고로 보류가 시작됐는가(콘솔은 바뀔 때만 — 5분마다 같은 줄 금지)
  const since = started ? now : e.registryUnreadable.since;
  // v2.744(회귀 검토 GD-R1): 엣지가 보낸 사유 글자를 그대로 저장하지 않는다 — JSON.parse 오류 원문은 자격증명 파일(idrac.json) 조각을 싣는다
  //   (재현: `..."assword": SuperSecre"...`). 분류 코드·숫자만 받아 문장을 다시 만든다(summarizeRegistryError — 코드가 오면 글자를 보지 않고,
  //   코드 없이 원문만 보낸 엣지는 원문에서 분류만 한다). 원문은 그 엣지의 콘솔에만 남는다.
  const sum = summarizeRegistryError(ru) || summarizeRegistryError({ reason: '' });
  const rec = { at: at != null && at > 0 ? Math.round(at) : null, code: sum.code, line: sum.line, column: sum.column, position: sum.position, sysCode: sum.sysCode, reason: sum.text, since };
  if (now - since > UNREADABLE_HOLD_MS) {
    const firstExpired = !e.registryUnreadable?.holdExpired;
    e.registryUnreadable = { ...rec, holdExpired: true };
    persistSoon();
    return { kept: e.baremetal.length, holdExpired: true, since, changed: firstExpired };
  }
  e.at = now;   // 만료만 미룬다 — 목록을 받은 때(listAt)는 그대로다(77회차 R77S-2 · L-1: 옛 목록이 '방금 받은 것' 이 되어 새 장비의 태그를 이겼다)
  e.registryUnreadable = rec;
  persistSoon();
  return { kept: e.baremetal.length, since, changed: started };
}

// 분류 관련 필드만으로 안정 해시(djb2). 전력(watts)은 remote 경로/TTL로 반영하므로 제외.
function hashList(list) {
  let h = 5381;
  const s = list.map((b) => `${b.fleetId}|${b.serviceTag}|${b.vcenterId}|${b.name}`).sort().join('\n');
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h;
}

/** TTL 지난(무보고) 에이전트 제거 후 살아있는 캐시 반환. */
function liveCache() {
  const now = Date.now();
  let changed = false;
  for (const [a, e] of Object.entries(cache)) {
    if (!e || (now - (e.at || 0)) > TTL_MS) { delete cache[a]; changed = true; }
  }
  // 만료로 에이전트가 빠지면 /fleet 캐시 키를 무효화 — 오프라인 엣지 베어메탈이 최대 60s stale로
  // 남지 않게 즉시 반영.
  if (changed) { persistSoon(); bumpFleetRev(); }
  return cache;
}

/**
 * 통합 인벤토리 병합용 — 엣지 보고 베어메탈을 classifyFleet의 servers 형식으로 변환.
 * serverId는 agent+fleetId로 유일화, source='edge', remoteAgent로 출처 표시.
 */
export function getEdgeFleetServers() {
  const out = [];
  for (const [agent, e] of Object.entries(liveCache())) {
    for (const b of (e.baremetal || [])) {
      const st = b.serviceTag || '';
      out.push({
        serverId: `edge:${agent}:${b.fleetId || st || b.name}`,
        serverName: b.name || st || b.fleetId,
        serviceTag: st,
        model: b.model || '',
        host: norm(st || b.name),
        hostNames: [norm(st), norm(b.name)].filter(Boolean),
        watts: Number.isFinite(b.watts) ? b.watts : null,
        vcenterId: b.vcenterId || '',
        source: 'edge',
        remoteAgent: agent,
        // v2.901(점검 E4): 엣지 쪽 출처('idrac' 등록부 · 'ome' · 'remote') — 등록부 밖 장치의 빈 scanRangeId 를 '수동 등록' 으로 읽지 않게(servicemap 2차 반증 1)
        edgeSource: typeof b.source === 'string' ? b.source : '',
        scanRangeId: typeof b.scanRangeId === 'string' ? b.scanRangeId : null,
        // 태그가 없었을 때의 중앙 serverId — 서비스 인벤토리가 옛 fl: 고정을 승계하는 데 쓴다(6차 2). 구버전 엣지는 null.
        untaggedServerId: typeof b.untaggedId === 'string' && b.untaggedId ? `edge:${agent}:${b.untaggedId}` : null,
        // v3.3.0: 엣지가 보낸 하드웨어 요약 · iDRAC 주소(정제본) — 물리서버 폴더만 쓴다(관리 주소는 관리자 판본만 화면에)
        hw: b.hw || null, mgmtHost: b.mgmtHost || '',
        // v3.45: 엣지가 보낸 펌웨어 구성요소 · BIOS 설정(정제본) — 물리서버 점검만 쓴다. 없으면 undefined(보내지 않음 — 구버전 엣지 · 인벤토리 없음)
        fw: b.fw || undefined, bios: b.bios || undefined, led: ledStateOf(b.led) || undefined,
      });
    }
  }
  return out;
}

/** 그 엣지가 밀어 올린 지금 목록과 **받은 때**(읽기 전용 공유본 — 받을 때마다 통째로 새 배열 · 이름이 확인된 것만 · 없거나 오래됐으면 null). 대상마다 묻는 자리에서 전체를 베끼지 않게(랙 76회차 `pwrotate/deviceNow.js`). */
export function edgeFleetShared(agent) {
  const a = String(agent || '').trim().toLowerCase(); let best = null;   // 이름의 대소문자만 다른 것이 둘이면(엣지 이름을 고친 뒤 옛것이 남은 동안) 나중에 받은 것
  for (const [k, e] of Object.entries(liveCache())) if (k.toLowerCase() === a && e?.verified !== false && Array.isArray(e?.baremetal) && !((best?.listAt || 0) > (Number(e.listAt) || 0))) best = e;
  return best ? { at: Number(best.listAt) || 0, list: best.baremetal } : null;
}

/** 운영 화면용 요약. */
export function listEdgeFleet() {
  return Object.entries(liveCache()).map(([agent, e]) => ({
    agent, at: e.at, generatedAt: e.generatedAt, baremetal: (e.baremetal || []).length,
    // v2.601 CEN2601-02·03: 상한으로 받지 않은 수·귀속을 비운 수·이름 검증 여부를 화면이 말할 수 있게 싣는다.
    omitted: e.omitted || 0, vcenterBlanked: e.vcenterBlanked || 0, verified: e.verified !== false,
    // v2.606 RECENT2606-03: 엣지가 일부를 빼고 보낸 목록인가(partial) · 못 읽은 vCenter · 뺀 대수.
    partial: !!e.partial, unreadVcenters: e.partial?.unreadVcenters || [], withheldItems: e.partial ? (e.partial.withheldItems ?? null) : 0,
    // v2.744(EDGE-01): 엣지 iDRAC 등록부를 읽지 못해 **직전 목록을 유지 중** — 이 행의 목록은 그 엣지가 마지막으로 온전히 보낸 것이다.
    // v2.744(회귀 검토 GD-R1): 사유는 저장된 요약을 **한 번 더** 요약해 싣는다 — 이 수정 전에 원문으로 저장된 central-fleet.json 행도 응답에서 조각이 빠진다.
    registryUnreadable: e.registryUnreadable ? registryUnreadableView(e.registryUnreadable) : null,
  })).sort((a, b) => (b.at || 0) - (a.at || 0));
}

/** 저장된 보류 기록 → 응답 모양(관리자용 요약). 원문 조각은 여기서도 빠진다(summarizeRegistryError). */
function registryUnreadableView(r) {
  const sum = summarizeRegistryError(r) || summarizeRegistryError({ reason: '' });
  return { code: sum.code, reason: sum.text, since: r.since || null, holdExpired: !!r.holdExpired };
}

/** 부분 목록으로 보고 중인 엣지(통합 인벤토리 화면 데이터용 — 'N곳의 목록이 일부' 를 말할 수 있게). */
export function edgeFleetPartials() {
  return listEdgeFleet().filter((x) => x.partial).map((x) => ({ agent: x.agent, at: x.at, unreadVcenters: x.unreadVcenters, withheldItems: x.withheldItems }));
}

/**
 * v2.607(감사 LEFT2607-02): 화면 응답용 요약 — 부분 목록 엣지 + 상한으로 받지 않은 수(omitted)·귀속을 비운 수(vcenterBlanked) 합계.
 *   v2.601·v2.606 이 저장만 하고 **응답에 싣는 라우트가 0개**였다(화면이 '일부 목록' 을 말할 길이 없었다).
 *   범위 제한 계정에는 호출부가 null 을 준다(엣지는 vCenter 귀속이 아니라 나눌 축이 없다 — v2.525 규약).
 */
/**
 * @param {{detail?:boolean}} [o]  detail = 사유의 위치(줄·칸)까지 싣는가 — **관리자 + 전체 범위** 응답에서만 참으로 준다(호출부가 isAdminDetailUser 로 판정).
 *   v2.744(회귀 검토 GD-R1): 거짓이면 사유를 분류 고정 문구(REGISTRY_ERROR_LABEL)로만 싣고 `reasonDetailHidden` 으로 밝힌다 —
 *   /tools/bm-usage 는 operator 에게도, /insights/fleet 는 insights 권한 계정에게도 이 요약을 준다. 기본값은 가리는 쪽이다(거부 기본값).
 */
export function fleetPartialsSummary({ detail = false } = {}) {
  const all = listEdgeFleet();
  const partials = all.filter((x) => x.partial).map((x) => ({ agent: x.agent, at: x.at, unreadVcenters: x.unreadVcenters, withheldItems: x.withheldItems }));
  let omitted = 0; let vcenterBlanked = 0; let withheldItems = 0; let withheldUnknown = 0;
  for (const x of all) {
    omitted += Number(x.omitted) || 0; vcenterBlanked += Number(x.vcenterBlanked) || 0;
    if (x.partial) { if (x.withheldItems == null) withheldUnknown += 1; else withheldItems += Number(x.withheldItems) || 0; }
  }
  // v2.744(EDGE-01): 등록부 손상으로 직전 목록을 유지 중인 엣지 — 화면이 '이 엣지 목록은 갱신되지 않고 있다' 를 말할 수 있게.
  const registryUnreadable = all.filter((x) => x.registryUnreadable).map((x) => {
    const r = x.registryUnreadable;
    return detail ? { agent: x.agent, ...r }
      : { agent: x.agent, code: r.code, reason: REGISTRY_ERROR_LABEL[r.code] || REGISTRY_ERROR_LABEL['read-error'], since: r.since, holdExpired: r.holdExpired, reasonDetailHidden: true };
  });
  return { edges: all.length, partialEdges: partials.length, partials, withheldItems, withheldUnknown, omitted, vcenterBlanked, registryUnreadableEdges: registryUnreadable.length, registryUnreadable };
}

/** 테스트/관리용 초기화. */
export function resetEdgeFleet() { cache = {}; }
