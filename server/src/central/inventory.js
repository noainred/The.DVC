/**
 * 사이트 위임 수집 — 중앙(OC2) 측 인벤토리 캐시.
 *
 * 고RTT 원격 사이트의 vCenter는 그 사이트의 단독 서버(에이전트)가 로컬에서 수집해
 * /api/central/inventory 로 push 한다. 중앙은 그 vCenter를 직접 폴링하지 않고(=RTT 제거)
 * 여기 캐시된 스냅샷 조각을 글로벌 스냅샷에 병합한다.
 *
 * 캐시는 메모리 + 디스크(CONFIG_DIR/central-inventory.json)에 보관해 재시작 시에도
 * 다음 push 전까지 마지막 데이터를 서빙한다(콜드 스타트 공백 최소화).
 */

import fs from 'node:fs';
import path from 'node:path';
import { config, clampIntervalMs } from '../config.js';
import { isMockVcenter } from '../mock/generator.js';
import { atomicWriteFileSync, safeLoadText, corruptBackupPath } from '../util/atomicWrite.js';
import { registerExitFlush } from '../util/exitFlush.js';
import { capStr } from '../util/capStr.js';
import { readJsonFile, READ_RETRY_MS } from '../util/jsonFileLoad.js'; // 87회차 ⓐ: 읽기 오류 ≠ 손상(공용 읽기 판정)
import { inRetryWindow } from '../util/jsonFileRead.js';   // 128회차: 재읽기 간격 판정은 공용(시계가 뒤로 가도 그 차만큼 굳지 않게)
import { envPositive } from '../util/envNumber.js';   // 55회차: 양수 env 는 하나로
import { logAudit } from '../audit.js';   // 결정(76~105 남긴 것 · 2026-11-20) A6: 읽기 오류 창의 TOFU 소유 기록

import { sanitizeVmGos } from '../inventory/guestDetail.js';   // 9회차: 저장본 vm.gos 재정규화

const FILE = path.join(config.configDir, 'central-inventory.json');

// null-proto 캐시: 에이전트가 제어하는 vcenterId가 '__proto__'/'constructor' 등이어도 프로토타입을
// 오염시키지 않고 일반 키로 저장된다(엔트리가 Object.keys에서 사라져 prune/persist 누락되는 것 방지).
let cache = Object.create(null); // vcenterId -> { at, agent, generatedAt, data:{...} }
// 87회차 ⓐ(84회차 남긴 것 ② — 권장안): 공용 읽기 판정(util/jsonFileLoad.js). 예전 catch 하나는 **읽기 오류**(EACCES · EIO)도 손상으로 보고 온전한 원본을
//   `.corrupt.*` 로 옮겼다(소유 엣지 지정 — 관리자 해제 · 지정 포함 — 까지 보존본에만 남는다). 이제 읽기 오류는 원본을 두고 빈 캐시로 시작하되 **저장하지 않는다**
//   (원자적 rename 이 원본을 덮는다). 저장 시점에 READ_RETRY_MS 간격으로 다시 읽어 읽히면 합친다 — 메모리에 없는 vCenter 는 파일 값, 둘 다 있으면
//   소유 엣지가 같을 때만 메모리(더 새 push), 다르면 파일(그동안 TOFU 로 다른 엣지가 가져간 소유를 되돌린다). 손상은 예전과 같다(보존 후 빈 캐시).
export const parseInventoryFile = (text) => {
  const p = JSON.parse(text);
  const out = p && typeof p === 'object' ? Object.assign(Object.create(null), p.inventory || p || {}) : Object.create(null);
  // 9회차(실제 OS — 반증 재현): 옛 중앙(3.54 ~ 3.58)이 저장한 vm.gos(parse 칸 없음)를 기동 · 재읽기 때 지금 모양으로 다시 세운다 —
  //   예전에는 push 를 받을 때만 정제해 업그레이드 뒤 저장본이 옛 모양 그대로 스냅샷에 실렸다. 정제는 sanitizeVmGos 하나(고정점 — 이미 새 모양이면 그대로).
  for (const e of Object.values(out)) {
    const vms = e && typeof e === 'object' && e.data && Array.isArray(e.data.vms) ? e.data.vms : null;
    if (!vms) continue;
    const at = typeof e.at === 'number' && Number.isFinite(e.at) ? e.at : Date.now();
    for (const v of vms) if (v && typeof v === 'object' && Object.hasOwn(v, 'gos') && v.gos != null) v.gos = sanitizeVmGos(v.gos, at, { carryEdgeAt: true });
  }
  return out;
};
/*
 * 항목의 주인(v3.123 반증 D-3 — 재현). `agent` 는 **마지막으로 올렸다고 주장한 이름**이다(공유 토큰은 본문 주장 그대로). 화면 · 위임 판정은 예전 그대로 이것을 보지만,
 *   비밀번호를 내려보낼 엣지까지 이것으로 정해 공유 토큰으로 이름만 바꿔 올린 엣지가 다른 법인의 비밀번호를 받았다. 그래서 **인증된 주인**을 따로 둔다:
 *   · verifiedAgent — 개별 토큰으로 인증된 push 와 관리자 지정만 정한다. 공유 토큰 push 는 바꾸지 못한다. 없으면 칸도 없다(이전 판이 저장한 항목 · 공유 토큰만 쓰는 법인).
 *   · ownerPushAt   — 그 주인 이름으로 온 마지막 push. 자동 인계는 이것으로 주인의 침묵을 잰다(다른 이름의 push 가 가리지 않게).
 *   · renamed       — 인증된 주인이 아직 없는 항목의 이름을 공유 토큰이 바꿨다: { from: 앞 이름, at: 앞 이름의 마지막 push }. 이름을 먼저 바꿔 놓고 자기 개별 토큰으로 올려
 *                     인증된 주인이 되는 두 번째 길을 막는다 — 앞 이름이 OWNER_RENAME_MS 넘게 조용할 때까지 새 이름을 확인하지 않는다(자료는 예전대로 받는다).
 *                     시한이 있는 까닭: 공유 토큰으로 엣지를 교체한 뒤 개별 토큰을 받은 설치가 관리자가 지정할 때까지 막혀 있지 않게.
 * ⚠ 한계: 아무도 올린 적 없는 항목은 먼저 올린 엣지가 주인이다(TOFU). 관리자 지정(setInventoryOwner)이나 법인 관리 항목이면 해당하지 않는다.
 */
/*
 * 엣지의 침묵은 **이 포탈이 듣고 있던 동안만** 센다. 재현 셋 — 7시간 넘게 꺼졌다 켜진 포탈 · 통신이 끊겼다 이어진 포탈 · 시계가 앞으로 뛴 포탈: 살아 있는 담당이 다시 올리기 전 1분 사이에 이름만 바꿔 놓은 엣지가
 *   자리를 얻고 진짜 담당은 403 이 됐다. 어느 엣지든 push 가 닿으면 듣고 있는 것이고, 30분 넘게 하나도 닿지 않았거나 시계가 그만큼 뛰었으면(앞 · 뒤) 그때부터 다시 듣는다(엣지는 1분마다 올린다).
 *   한 시간을 계속 들은 뒤에만 '조용하다' 고 말한다.
 */
const LISTEN_MS = 3_600_000; const LISTEN_GAP_MS = 1_800_000;
let heardFrom = 0; let heardAt = 0;
/** 인증된 인벤토리 push 가 닿을 때마다 부른다 — 받아들이는지와 상관없이, 소유 판정보다 먼저(routes/central.js). */
export function noteInventoryHeard(now = Date.now()) {
  if (Math.abs(now - heardAt) > LISTEN_GAP_MS) heardFrom = now;
  heardAt = now;
}
/** 그 엣지가 ms 넘게 조용한가 — at = 그 엣지의 마지막 push 시각(ms). */
export const edgeSilentFor = (at, ms, now = Date.now()) => now - at >= ms && now - heardAt <= LISTEN_GAP_MS && now - heardFrom >= LISTEN_MS;
const nameOf = (v) => (typeof v === 'string' ? v : '');
const sameName = (a, b) => nameOf(a).toLowerCase() === nameOf(b).toLowerCase();
/** 이 항목의 주인 이름(판정 하나) — 인증된 주인이 먼저, 없으면 마지막으로 올린 이름, 둘 다 없으면 ''. */
export const inventoryOwnerOf = (e) => nameOf(e?.verifiedAgent) || nameOf(e?.agent);
/** 이름이 바뀐 표지 — 앞 이름이 조용한 지 시한이 지났으면 null. 앞선 시각(시계가 뒤로 감)은 지금으로 읽는다(그 차만큼 굳지 않게). */
function renamedOf(e, now) {
  const from = nameOf(e?.renamed?.from);
  const at = Math.min(Number(e?.renamed?.at) || 0, now);
  return from && !edgeSilentFor(at, OWNER_RENAME_MS, now) ? { from, at } : null;
}
/** 개별 토큰으로 인증된 이 엣지가 그 항목에 올려도 되는가 — 주인이거나, 공유 토큰이 이름을 바꾸기 전의 그 엣지다. 주인이 비었으면(TOFU) 부르는 쪽이 먼저 가린다. */
export const mayPushInventory = (e, agent, now = Date.now()) => sameName(inventoryOwnerOf(e), agent) || (!nameOf(e?.verifiedAgent) && sameName(renamedOf(e, now)?.from, agent));
/** 그 항목 주인의 마지막 push 시각(ms) — 인증된 주인이 없으면 누가 올렸든 마지막 push(예전 그대로). */
export const inventoryOwnerPushAt = (e) => (nameOf(e?.verifiedAgent) && Number(e.ownerPushAt)) || Number(e?.pushAt || e?.at) || 0;
/** 이 push 뒤의 주인 칸들(순수 — 두 저장 갈래가 같이 쓴다). name = 이 push 뒤의 `agent` · confirmed = 등록부나 인계 시한이 이미 정한 주인(이름이 바뀐 표지를 보지 않는다). */
function ownerAfterPush(prev, name, { verified, confirmed, now }) {
  const owner = nameOf(prev?.verifiedAgent); const ren = renamedOf(prev, now);
  if (verified && name) return !confirmed && !owner && ren && !sameName(ren.from, name) ? { renamed: ren } : { verifiedAgent: name, ownerPushAt: now };
  if (owner) return { verifiedAgent: owner, ownerPushAt: sameName(owner, name) ? now : prev.ownerPushAt };
  if (ren) return sameName(ren.from, name) ? {} : { renamed: ren };
  const before = nameOf(prev?.agent);
  return before && !sameName(before, name) ? { renamed: { from: before, at: Math.min(inventoryOwnerPushAt(prev), now) } } : {};
}
let readBlocked = false; let readRetryAt = 0;
{
  const r = readJsonFile(FILE, { parse: parseInventoryFile, preserve: false });
  if (r.kind === 'ok') cache = r.value;
  else if (r.kind === 'read-error') {
    readBlocked = true; readRetryAt = Date.now() + READ_RETRY_MS;
    console.warn(`[central] ${path.basename(FILE)} 읽기 오류(${(capStr(r.error?.code, 32) || 'read-error')}) — 손상이 아니라 원본은 그대로 둡니다 · 읽힐 때까지 저장하지 않고 ${Math.round(READ_RETRY_MS / 1000)}초마다 다시 읽습니다(그동안 빈 인벤토리로 시작).`);
  } else if (r.kind === 'corrupt') {
    // 손상 파일 보존 — 조용히 비우면 다음 push의 persist가 손상본을 덮어써, 콜드 스타트에
    // 인벤토리가 비었던 원인을 사후에 알 수 없다. <file>.corrupt.<ts>로 옮기고 경고만 남긴다
    // (빈 캐시로 기동은 계속 — 다음 push가 오면 자동 복구되는 캐시이므로 기동 실패로 만들지 않는다).
    try {
      const bak = corruptBackupPath(FILE);   // v3.25.1: 같은 밀리초 보존본을 덮어쓰지 않게
      fs.renameSync(FILE, bak);
      // v2.744(최종 수정분 검토 RV2744F-LOAD-01): 사유는 요약(safeLoadText) — V8 JSON.parse 오류 원문은 파일 조각을 싣는다(콘솔 → /admin/logs·엣지 로그).
      console.warn(`[central] ${FILE} 파싱 실패(${safeLoadText(r.error) || '사유 미상'}) — ${bak}로 보존하고 빈 인벤토리로 시작합니다.`);
    } catch { /* 보존 실패가 기동을 막지 않게 */ }
  }
}
/** 87회차 ⓐ: 저장해도 되는가 — 읽기 오류였으면 간격마다 다시 읽어 합친다(위 규칙). 아직 못 읽으면 false. */
function inventoryWritable() {
  if (!readBlocked) return true;
  if (inRetryWindow(Date.now(), readRetryAt, READ_RETRY_MS)) return false;
  // 결정(76~105 남긴 것 · 2026-11-20) 반증: 창 동안 파일이 **손상**으로 바뀌었으면(디스크 복구 뒤 잘린 본문 등) 기동 때와 같이 보존본(.corrupt.*)으로 옮긴 뒤에만 연다 —
  //   예전에는 preserve:false 라 다음 저장이 손상본(관리자 소유 지정 포함)을 보존본 없이 덮었다(재현). 옮기지 못했으면 읽기 오류처럼 계속 막는다(간격마다 다시).
  const r = readJsonFile(FILE, { parse: parseInventoryFile, preserve: true });
  if (r.kind === 'read-error' || (r.kind === 'corrupt' && !r.backup)) { readRetryAt = Date.now() + READ_RETRY_MS; return false; }
  const reverted = []; let restored = 0;
  if (r.kind === 'ok') {
    for (const [id, f] of Object.entries(r.value)) {
      const m = cache[id];
      if (!m) { cache[id] = f; restored += 1; continue; }
      const admin = /^admin-/.test(String(m.ownerSetBy || ''));
      if (!sameName(inventoryOwnerOf(m), inventoryOwnerOf(f))) {
        reverted.push({ id, from: inventoryOwnerOf(m), to: inventoryOwnerOf(f), admin });   // 결정 A6: 되돌린 소유를 센다
        cache[id] = f;
      } else if (!admin) {
        // 주인이 같다 — 자료는 메모리(더 새 push)를 두되, 저장본이 아는 인증 기록 · 이름이 바뀐 표지를 잃지 않는다(창 동안의 push 는 빈 항목에서 시작했다 — v3.123 반증 D-3)
        const ren = nameOf(f?.verifiedAgent) ? null : renamedOf(f, Date.now());
        if (ren) { delete m.verifiedAgent; delete m.ownerPushAt; m.renamed = ren; }
        else if (nameOf(f?.verifiedAgent) && !nameOf(m.verifiedAgent)) { m.verifiedAgent = f.verifiedAgent; m.ownerPushAt = inventoryOwnerPushAt(m); delete m.renamed; }
      }
    }
  }
  readBlocked = false; readRetryAt = 0;
  noteUnreadWindowMerge(r, reverted, restored);   // 결정 A6: 감사 로그 · 콘솔 한 줄(창마다 한 번)
  return true;
}
/** 87회차 ⓐ: 테스트 · 진단 — 위임 인벤토리 파일을 읽지 못해 저장을 멈춘 상태인가. */
export function inventoryReadBlocked() { return readBlocked; }

/*
 * 결정(76~105 남긴 것 · 2026-11-20) A6(권장안 — 동작은 현행 유지 + 기록): 읽기 오류 창(readBlocked — 기동 때 파일을 읽지 못해 빈 캐시로 시작) 동안은
 *   소유(TOFU)가 비어 **첫 push 엣지가 소유를 잡는다**(routes/central.js /inventory — 소유가 비면 통과). 막지 않는다 — 개별 토큰 push 를 503 으로 막으면
 *   디스크 장애 한 번에 위임 법인 화면이 통째로 빈다(빈 캐시라 화면도 빈다). vCenter 등록부에는 담당 엣지 칸이 없어 대조할 다른 원천도 없다.
 *   대신 투명성: 그 창에서 잡힌 소유를 **감사 로그**(건마다 — 창마다 상한 WINDOW_CLAIM_AUDIT_MAX) · **콘솔**(창마다 첫 건 한 줄)에 남기고,
 *   다시 읽혀 합칠 때(inventoryWritable) 되돌린 수 · 되살린 수 · 파일과 같았던 수 · 파일에 없어 그대로 둔 수를 감사 로그 · 콘솔에 한 줄 남긴다.
 *   감사 로그의 주체는 **인증된 이름**만 엣지 이름으로 쓴다(개별 토큰 — routes/central.js 가 verified 로 넘긴다). 공유 토큰은 'edge:(공유 토큰)' 이고 이름은 본문 주장으로만 적는다.
 */
const WINDOW_CLAIM_AUDIT_MAX = 64;     // 창 하나에서 건마다 남기는 감사 로그 상한(위임 vCenter 30여 개 — 등록부 밖 id 를 바꿔 가며 감사 로그를 밀어내지 못하게)
const WINDOW_CLAIM_TRACK_MAX = 1_000;  // 창 하나에서 추적하는 소유 수 상한(넘으면 수만 센다)
const windowClaims = new Map();        // vcenterId → { agent, verified }
let windowClaimOverflow = 0; let windowClaimAudits = 0; let windowClaimConsoled = false;
function noteUnreadWindowClaim(vcenterId, agent, { verified = false, ip = '' } = {}) {
  const id = String(vcenterId);
  if (windowClaims.size < WINDOW_CLAIM_TRACK_MAX) windowClaims.set(id, { agent: capStr(String(agent), 64), verified: !!verified });
  else windowClaimOverflow += 1;
  const who = verified ? `edge:${capStr(String(agent), 64)}` : 'edge:(공유 토큰)';
  if (!windowClaimConsoled) {
    windowClaimConsoled = true;
    console.warn(`[central] ${path.basename(FILE)} 읽기 오류 중 — 첫 push 로 소유를 잡은 vCenter 가 생겼습니다(vc=${capStr(id, 128)} · ${who}${verified ? '' : ` · 이름 ‘${capStr(String(agent), 64)}’`}). 파일과 대조하기 전의 소유입니다 — 이후 건은 감사 로그(central-inventory.owner-claim-unread)에만 남기고, 파일이 다시 읽히면 합친 결과를 한 줄 남깁니다.`);
  }
  if (windowClaimAudits >= WINDOW_CLAIM_AUDIT_MAX) return;
  windowClaimAudits += 1;
  try {
    logAudit({ user: who, action: 'central-inventory.owner-claim-unread', target: capStr(id, 128),
      detail: `위임 인벤토리 파일(${path.basename(FILE)})을 읽지 못한 동안 첫 push 로 소유를 잡았습니다(TOFU — 파일 소유와 대조 전)${verified ? '' : ` · 공유 토큰 · 이름 ‘${capStr(String(agent), 64)}’(미검증)`}. 파일이 다시 읽히면 소유가 다른 것은 파일 쪽으로 되돌립니다${windowClaimAudits === WINDOW_CLAIM_AUDIT_MAX ? ` — 이 창의 건별 기록 상한(${WINDOW_CLAIM_AUDIT_MAX})에 닿았습니다(나머지는 합칠 때의 합계에)` : ''}`,
      ip: capStr(String(ip || ''), 64) });
  } catch { /* 감사 실패가 수신을 막지 않게 */ }
}
function noteUnreadWindowMerge(r, reverted, restored) {
  const claims = windowClaims.size + windowClaimOverflow;
  let same = 0; let notInFile = 0;
  for (const [id, c] of windowClaims) {
    const f = r.kind === 'ok' ? r.value[id] : null;
    if (!f) notInFile += 1;
    else if (sameName(inventoryOwnerOf(f), c.agent)) same += 1;
  }
  const list = reverted.slice(0, 10).map((x) => `${capStr(x.id, 128)}: ${capStr(x.from, 64) || '(없음)'} → ${capStr(x.to, 64) || '(없음)'}${x.admin ? '(창 동안 관리자 지정)' : ''}`).join(', ');
  const head = r.kind === 'ok' ? '다시 읽었습니다(읽기 오류 풀림 — 파일의 인벤토리 · 소유 엣지를 합쳤습니다)' : `다시 읽었지만 ${r.kind === 'missing' ? '파일이 없어' : `파일이 손상돼(손상본은 ${path.basename(String(r.backup || ''))} 로 보존 — 관리자 소유 지정은 그 안에 있습니다)`} 대조하지 못했습니다(읽기 오류 풀림 — 지금 메모리 소유를 그대로 둡니다)`;
  const detail = `${head} — 창 동안 첫 push 로 잡힌 소유 ${claims}건(파일과 같음 ${same} · 파일에 없어 그대로 ${notInFile + windowClaimOverflow}) · 파일 쪽으로 되돌린 소유 ${reverted.length}건${list ? `(${list}${reverted.length > 10 ? ` 외 ${reverted.length - 10}건` : ''})` : ''} · 파일에서 되살린 vCenter ${restored}`;
  console.warn(`[central] ${path.basename(FILE)} ${detail}`);
  try { logAudit({ user: 'system', action: 'central-inventory.unread-window-merge', target: path.basename(FILE), detail }); } catch { /* 감사 실패가 저장을 막지 않게 */ }
  windowClaims.clear(); windowClaimOverflow = 0; windowClaimAudits = 0; windowClaimConsoled = false;
}

let writeTimer = null;
let writing = false; // 쓰기 중 재진입 방지 — tmp 충돌 및 늦게 끝난 이전 본문이 최신본을 덮는 것 차단
// v2.600(감사 T2600-03): 동기 저장 세대 — 비동기 쓰기가 도는 사이 동기 저장(소유권 변경·종료 flush)이 끼면, 늦게 끝난
//   비동기 rename 이 **더 오래된 본문**으로 동기 저장본을 덮는다. 세대가 바뀌었으면 그 rename 을 버린다.
let syncGen = 0;

/**
 * 즉시 동기 원자 저장(v2.600 T2600-03). 관리자 소유권 해제·지정은 **다음 push 가 재구축하지 않는 의도**라 디바운스 5초 창에
 * 재시작이 끼면 사라졌다(해제한 소유권이 되살아나 새 엣지가 계속 403). 대기 중 디바운스는 이 저장이 흡수한다.
 */
function persistNowSync() {
  if (!inventoryWritable()) throw new Error(`${path.basename(FILE)} 를 읽지 못한 상태라 저장하지 않았습니다(읽기 오류 — 원본은 그대로) — 파일 권한 · 소유자를 확인하세요(읽히면 다음 저장이 반영합니다).`);   // 87회차 ⓐ
  if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
  syncGen += 1;
  atomicWriteFileSync(FILE, JSON.stringify({ inventory: cache }), { mode: 0o600 });
}
// 종료 시 대기 중(또는 진행 중)인 디바운스 저장을 동기로 끝낸다 — 캐시 본문도 마지막 5초 창을 잃지 않는다.
registerExitFlush('central/inventory', () => { if ((writeTimer || writing) && inventoryWritable()) persistNowSync(); });   // 87회차 ⓐ: 읽기 오류 중에는 원본을 덮지 않는다
// v2.617: 5초 → 기본 30초. 매 저장이 위임 vCenter 전체 캐시(수 MB~수십 MB)를 JSON.stringify 하는데, 엣지 28곳이 1분마다
//   push 하면 거의 5초마다 돌아 그 문자열 사본이 계속 힙에 생겼다. 캐시는 다음 push 로 복구되고 종료 시 동기 flush 가
//   있으므로(registerExitFlush) 창을 늘려도 정상 재시작에서 잃는 것은 없다. 비정상 종료 시 최대 이 창만큼 잃는다.
const PERSIST_DEBOUNCE_MS = Math.min(300_000, clampIntervalMs(process.env.CENTRAL_INVENTORY_PERSIST_MS, 30_000, 1_000));
function persistSoon() {
  // 인벤토리는 수MB가 될 수 있으므로 디스크 쓰기를 비동기 + 디바운스(이벤트 루프 비차단).
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    if (writing) { persistSoon(); return; } // 이전 쓰기 진행 중 — 다음 디바운스 주기로 미룸
    if (!inventoryWritable()) { persistSoon(); return; } // 87회차 ⓐ: 읽기 오류 중 — 원본을 덮지 않고 다음 주기에 다시 본다
    // 타이머 콜백의 동기 예외(stringify 문자열 길이 상한 초과·mkdir 실패 등)는 uncaught가 되어
    // 프로세스를 죽이므로 반드시 격리한다.
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const body = JSON.stringify({ inventory: cache });
      // 원자성 확보: tmp에 쓰고 rename으로 교체 — 대상 파일에 직접 쓰면 수MB 기록 중 크래시/
      // 정전 시 잘린 JSON이 남아 다음 기동이 인벤토리를 통째로 잃는다(rename은 같은 FS에서
      // 원자적이라 '온전한 이전본' 또는 '온전한 새본'만 남는다).
      // util/atomicWriteFileSync(동기)를 쓰지 않는 이유: 수MB write+fsync가 push마다 이벤트
      // 루프를 수백ms 블로킹해 28개 vCenter 수집·API 응답을 함께 지연시킨다. fsync를 생략한
      // 비동기 write→rename으로 '원자성만' 확보한다(정전 시 최근 push 1회 유실 가능하나,
      // 다음 push로 즉시 복구되는 캐시라 허용).
      const tmp = `${FILE}.tmp-${process.pid}`;
      writing = true;
      const gen = syncGen;
      fs.promises.writeFile(tmp, body, { mode: 0o600 })
        .then(() => (gen === syncGen ? fs.promises.rename(tmp, FILE) : fs.promises.unlink(tmp))) // 그 사이 동기 저장이 더 새 본문을 썼다
        .catch(() => fs.promises.unlink(tmp).catch(() => {}))
        .finally(() => { writing = false; });
    } catch { /* best effort — 쓰기 실패가 수집을 막지 않게 */ }
  }, PERSIST_DEBOUNCE_MS);
  writeTimer.unref?.();
}

/** 마지막 정상 목록 보존 창 — store.js LASTGOOD_HOLD_MS 와 같은 값·같은 env(순환 import 를 피해 여기서 읽는다). */
const HOLD_MS = envPositive(process.env.LASTGOOD_HOLD_MS, 21_600_000);   // 6시간 · 55회차 #4: store.js 와 같은 판정(음수 · Infinity 를 통과시키지 않는다 — 한 기준)
/** 공유 토큰이 이름을 바꾼 항목에서 새 이름을 확인하기까지 앞 이름이 조용해야 하는 시간 — 살아 있는 엣지도 vCenter 를 못 읽으면 빈 조각을 HOLD_MS 까지 보류한다(agent/inventoryPush.js). 그보다 한 시간 길게. */
const OWNER_RENAME_MS = HOLD_MS + 3_600_000;
// v2.601(감사 EDGE2601-03): maintenance 추가 — 엣지 agent/inventoryPush.js UNREAD_STATUSES 와 같은 집합(한 기준). 캐시 없는
//   점검중 vCenter(엣지 재시작 직후)의 빈 조각이 마지막 정상 목록을 지우지 않게 상태만 갱신한다(보존은 HOLD_MS 까지).
const UNREAD = new Set(['unreachable', 'pending', 'maintenance']);
const hasRows = (a) => Array.isArray(a) && a.length > 0;

/**
 * 사이트가 push한 한 vCenter의 스냅샷 조각을 저장.
 *
 * v2.600(감사 EDGE2600-04 중앙쪽): **인벤토리를 읽지 못한 빈 조각**(vcenter.status 가 unreachable/pending 이고 호스트·VM 0)은
 * 마지막 정상 목록을 지우지 않는다. 엣지가 재시작 직후 첫 수집에 실패하면 lastGood 이 메모리에 없어 빈 unreachable 조각을
 * 보냈고(구버전 엣지 — v2.600 엣지는 보내지 않는다), 통째로 교체하던 이 함수가 중앙의 정상 호스트·VM 을 즉시 지웠다.
 * 이제 목록은 두고 **vcenter 상태만** 갱신하며, `at`(데이터 시각)은 그대로 둬 store 가 '낡음(stale)' 으로 표시한다 —
 * 모르는 것을 0 대로도, 지금 값으로도 칠하지 않는다. 보존은 LASTGOOD_HOLD 창(기본 6시간)까지이고 넘으면 빈 조각을 받는다.
 * @param {{ verified?:boolean, confirmed?:boolean, ip?:string, host?:string }} [o]  결정 A6: 감사 로그의 주체 — verified 는 개별 토큰으로 **인증된** 이름인가(routes/central.js 가 넘긴다) — 주인 칸도 이것으로 정한다(ownerAfterPush) ·
 *   confirmed 는 등록부(법인 관리 항목의 담당)나 인계 시한이 이미 정한 주인 · host 는 **지금 등록된 vCenter 주소** — 목록이 어느 주소의 것인지로 적는다(항목의 `from`. 등록 주소를 고친 뒤 새 보고가
 *   오기 전까지 목록은 앞 vCenter 의 것이다 — store.js `collectedFrom`). 목록을 바꾸지 않는 보류 갈래는 앞의 것을 둔다 · 이 칸이 없는 항목은 모름이다
 * @returns {{ held: boolean, claimedWhileUnread?: true }}  claimedWhileUnread = 읽기 오류 창 동안 이 push 가 빈 소유를 잡았다(결정 A6 — 기록만)
 */
export function setInventory(vcenterId, slice, agent, generatedAt, { verified = false, confirmed = false, ip = '', host = '' } = {}) {
  const now = Date.now();
  const prev = cache[vcenterId];
  const st = slice?.vcenter?.status;
  // 결정 A6: 읽기 오류 창 동안 소유가 빈 vCenter 를 이 push 가 잡는다 — 기록만 한다(받는 동작은 그대로 · 목록 보존 갈래도 소유를 채운다).
  const claimed = readBlocked && !inventoryOwnerOf(prev) && !!agent;
  if (prev && UNREAD.has(st) && !hasRows(slice?.hosts) && !hasRows(slice?.vms)
    && (hasRows(prev.data?.hosts) || hasRows(prev.data?.vms)) && now - (Number(prev.at) || 0) <= HOLD_MS) {
    const pv0 = prev.data?.vcenter && typeof prev.data.vcenter === 'object' ? prev.data.vcenter : {};
    const { maintenance: _prevMaint, ...pv } = pv0;   // 점검중 표시는 이번 상태로만 정한다(해제 뒤 남지 않게)
    const { verifiedAgent: _v, ownerPushAt: _p, renamed: _r, ...kept } = prev; const name = agent || prev.agent || '';
    cache[vcenterId] = {
      ...kept, agent: name, ...ownerAfterPush(prev, name, { verified, confirmed, now }), pushAt: now, heldSince: prev.heldSince || now,
      data: { ...prev.data, vcenter: { ...pv, status: st, ...(st === 'maintenance' ? { maintenance: true } : {}), ...(typeof slice.vcenter.error === 'string' ? { error: slice.vcenter.error.slice(0, 500) } : {}), held: true } },
    };
    if (claimed) noteUnreadWindowClaim(vcenterId, agent, { verified, ip });
    persistSoon();
    return { held: true, ...(claimed ? { claimedWhileUnread: true } : {}) };
  }
  cache[vcenterId] = { at: now, pushAt: now, agent: agent || '', ...ownerAfterPush(prev, agent || '', { verified, confirmed, now }), generatedAt: generatedAt || null, ...(host ? { from: capStr(host, 255) } : {}), data: slice };
  if (claimed) noteUnreadWindowClaim(vcenterId, agent, { verified, ip });
  persistSoon();
  return { held: false, ...(claimed ? { claimedWhileUnread: true } : {}) };
}

export function getInventory(vcenterId) { return cache[vcenterId] || null; }
/**
 * v3.109(법인 전환 3단계 반증 1): 사이트 위임 항목의 인벤토리 — 법인 관리 항목(managedBy 'corp')은 담당 엣지(corpAgent)가 올린 자료만 싣는다
 *   (다른 엣지가 먼저 차지한 인벤토리를 그 법인 · 지역으로 귀속하지 않게). store.js 스냅샷 병합이 부른다.
 * @returns {{ inv: object|null, corpMismatch: boolean }}
 */
export function siteInventoryForVc(vc, get = getInventory) {
  const inv0 = vc ? get(vc.id) : null;
  const corpMismatch = !!vc && vc.managedBy === 'corp' && !!vc.corpAgent && !!inv0 && String(inv0.agent || '').toLowerCase() !== String(vc.corpAgent).toLowerCase();
  return { inv: corpMismatch ? null : inv0, corpMismatch };
}

/**
 * v2.599(EDGE2599-03): 관리자 명시 소유 엣지 해제/지정. 인벤토리 소유권은 TOFU(첫 push 한 엣지)이고 만료되지 않아,
 * 담당 엣지를 교체하면 새 엣지의 push 가 영구 403 이었다. 관리자가 해제(`agent=''`)하면 **다음 개별 토큰 push 가 새 소유**가
 * 되고, 지정하면 그 엣지만 쓸 수 있다. 저장된 스냅샷(data)은 지우지 않는다 — 새 엣지가 보낼 때까지 마지막 값을 보인다.
 * v3.123: 관리자가 정한 주인은 인증된 주인이다(인계 시한은 지정한 때부터 센다) · 해제하면 인증된 주인도 없다. `from` 은 실제 주인(공유 토큰이 바꿔 놓은 이름이 아니라).
 * @returns {{ ok:boolean, reason?:string, from?:string, to?:string }}
 */
export function setInventoryOwner(vcenterId, agent) {
  const e = cache[vcenterId];
  if (!e) return { ok: false, reason: 'not-found' };
  const from = inventoryOwnerOf(e);
  e.agent = String(agent || '');
  delete e.verifiedAgent; delete e.ownerPushAt; delete e.renamed;
  if (e.agent) { e.verifiedAgent = e.agent; e.ownerPushAt = Date.now(); }
  e.ownerSetAt = Date.now();
  e.ownerSetBy = e.agent ? 'admin-assign' : 'admin-release';
  // v2.600(T2600-03): 관리자 의도는 즉시 디스크에 — 실패하면 호출자에게 밝힌다(메모리에는 반영됐고 다음 저장이 다시 시도한다).
  try { persistNowSync(); } catch (err) { persistSoon(); return { ok: true, from, to: e.agent, persisted: false, persistError: String(err?.message || err) }; }
  return { ok: true, from, to: e.agent, persisted: true };
}

/** 운영 화면용 요약(데이터 본문 제외). verifiedAgent = 인증된 주인('' = 확인 못 함). 저장본을 못 읽는 동안 잡힌 주인은 저장본과 대조하기 전이라 확인된 것으로 내보내지 않는다. */
export function listInventory() {
  return Object.entries(cache).map(([vcenterId, e]) => ({
    vcenterId, agent: e.agent, verifiedAgent: readBlocked ? '' : nameOf(e.verifiedAgent), at: e.at, generatedAt: e.generatedAt,
    ...(e.pushAt ? { pushAt: e.pushAt } : {}), ...(e.heldSince ? { heldSince: e.heldSince } : {}),   // v2.600 EDGE2600-04
    hosts: e.data?.hosts?.length || 0, vms: e.data?.vms?.length || 0,
    datastores: e.data?.datastores?.length || 0,
  })).sort((a, b) => (b.at || 0) - (a.at || 0));
}

/**
 * 이미 저장돼 있는 **목(가짜) 인벤토리**를 지운다(v2.443).
 *
 * 차단이 들어오기 전(또는 DATA_SOURCE=auto 폴백으로) 저장된 데모 사이트가 중앙 화면에 남아
 * 실데이터와 섞여 보였다(사용자 신고: live 로 바꿨는데 'east us' 가 올라옴). 기동 시 1회 훑어
 * 생성기의 id·이름이 둘 다 일치하는 항목만 제거한다 — 둘 다 같을 일은 없어 실데이터는 안 지운다.
 * @returns {string[]} 제거한 vCenter id 목록
 */
export function pruneMockInventory() {
  const removed = [];
  for (const [id, e] of Object.entries(cache)) {
    const vc = e?.data?.vcenter || { id, name: e?.data?.vcenter?.name };
    if (isMockVcenter({ id, name: vc?.name })) { delete cache[id]; removed.push(id); }
  }
  if (removed.length) {
    console.warn(`[central] 저장돼 있던 목(가짜) 인벤토리 ${removed.length}건 제거: ${removed.join(', ')} — 엣지가 DATA_SOURCE=auto 로 폴백했거나 구버전이라 올라온 데이터입니다.`);
    persistSoon();
  }
  return removed;
}

/** v3.110: 한 vCenter 의 위임 인벤토리(소유 포함)를 지운다 — 전환 절차 나를 취소할 때. 있었으면 true. */
export function dropInventory(vcenterId) {
  const id = String(vcenterId ?? '');
  if (!cache[id]) return false;
  delete cache[id];
  persistSoon();
  return true;
}

/**
 * 레지스트리에서 제거된 vCenter의 캐시 정리.
 * v3.110(반증 1 · 5) · v3.111: `directOwner` 를 주면 중앙 직접 수집(direct) vCenter 의 인벤토리도 지운다 — 주인이 그 vCenter 의 전환 준비 엣지일 때만 남긴다.
 *   directOwner: Map(id → 준비 엣지 소문자 또는 '') — direct 항목만 담는다(central/vcPrep.js directPrepOwners). 준비가 풀린 모든 경로(주소 · 방식 변경 · 엣지 요약에서 빠짐 · 충돌)를 여기서 한 번에 정리한다.
 */
export function pruneInventory(validIds, { directOwner = null } = {}) {
  let changed = false;
  for (const id of Object.keys(cache)) {
    if (!validIds.has(id)) { delete cache[id]; changed = true; continue; }
    if (directOwner && directOwner.has(id)) {
      const keep = directOwner.get(id);
      if (!keep || String(cache[id]?.agent || '').toLowerCase() !== keep) { delete cache[id]; changed = true; }
    }
  }
  if (changed) persistSoon();
}
