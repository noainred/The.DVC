/**
 * 엣지 작업 기록 → 중앙 보내기(결정 D11 · D12 · 제안서 4판 '법인 포탈 작업 기록(전수) … 중앙으로 모음').
 *
 * 엣지 자기 audit.ndjson 의 줄을 **원문 그대로** 중앙 `/api/central/audit-report` 로 올린다(중앙 정제 — central/edgeAudit.js).
 *   - 커서 = 마지막으로 중앙이 받은 줄과 그 앞 두 줄의 sha1(창) + 시각(`audit-push-cursor.json`). 중앙이 받았다고 답한 뒤에만 옮긴다 —
 *     중앙이 끊겨도 줄은 엣지 파일에 남아 있다가(보내기 대기) 다시 이어 보낸다. 같은 묶음을 다시 보내면 중앙이 묶음 id 로 버린다.
 *     창으로 찾는 이유(반증 M1): 같은 밀리초 · 같은 내용의 두 작업은 바이트까지 같은 줄이라 마지막 줄 해시 하나로 끝에서부터 찾으면
 *     [A,B,A] 에서 첫 A 뒤를 두 번째 A 뒤로 읽어 B 를 잃었다. 남는 틈: 세 줄이 통째로 같은 묶음이 되풀이되면 여전히 모호하다.
 *   - 커서 줄이 지금 파일에서 밀려났으면(엣지 오래 끊김 → 줄 수 상한으로 보관 파일로 옮겨짐) 커서 달 이후 보관 파일, 그래도 없으면
 *     보관 파일 전부에서 찾는다(엣지 시계가 한때 앞서 있었으면 커서 줄이 앞 달 파일에 있다 — 반증 M2).
 *     그래도 못 찾으면 '커서 잃음' 으로 콘솔 · 상태에 알리고, 커서 달 이후 보관 파일 + 지금 파일을 **시각으로 거르지 않고** 되찾기(recover)로
 *     보낸다 — 중앙이 최근에 받은 줄은 원문 해시로 버린다(빠지는 것보다 겹치는 쪽).
 *   - 처음(커서 없음)에는 보관 기간(3년) 안의 보관 파일 → 지금 파일 순서로 보낸다(v3.111 A13 — 예전에는 지금 파일만 보냈다).
 *     이미 커서가 있는 옛 판 엣지는 중앙이 알려 준 firstAt 보다 앞선 보관분을 한 번 보낸다(backfillLines · 커서 bf).
 *   - 쓰는 중인 마지막 줄(줄바꿈 전)은 보내지 않는다.
 *   - 한 번에 MAX_LINES 줄 · MAX_BYTES 까지, 주기마다 MAX_BATCHES 묶음. 413 이면 묶음을 반으로 줄인다. 507(중앙 상한)이면 멈추고 다음 주기.
 * 무음 실패 금지: 결과는 `_last` 와 콘솔(같은 사유 10분에 한 번)에 남고 edgelog/spec.js 에 'push.audit' 로 등재된다.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { readJsonFile } from '../util/jsonFileRead.js';   // 읽기 오류 ≠ 손상(공용 판정 — 손상만 보존본으로)
import { envPositive } from '../util/envNumber.js';
import { registerStateFile } from '../util/stateFiles.js';
import { yieldTurn } from '../util/timeSlice.js';   // 공용 양보 줄(yieldQueueAll3800 R3-1)
import { classifyCentral404 } from './central404.js';
import { EDGE_AUDIT_MAX_LINES_PER_PUSH } from '../central/edgeAudit.js';   // 줄 수 상한은 중앙 값 하나(반증 L3)
import { agentHeaders, withAgentQuery } from './agentNameCarry.js';
import { AUDIT_RETENTION_DAYS } from '../audit.js';   // v3.111 A13: 첫 전송에 싣는 보관분 기간(하한 3년 — 중앙과 같은 값)

const AUDIT_FILE = () => path.join(config.configDir, 'audit.ndjson');
const ARCHIVE_DIR = () => path.join(config.configDir, 'audit-archive');
const CURSOR_FILE = () => path.join(config.configDir, 'audit-push-cursor.json');
// 1분마다 쓰는 상태 파일 — '설정 변경 시 자동 백업' 을 깨우지 않게(backup/service.js RUNTIME_STATE_NAMES 와 이중 안전망).
registerStateFile('audit-push-cursor.json');
export const AUDIT_PUSH_MAX_LINES = EDGE_AUDIT_MAX_LINES_PER_PUSH;
export const AUDIT_PUSH_MAX_BYTES = 400 * 1024;   // 중앙 전역 JSON 상한(1MB)보다 넉넉히 작게
const MAX_BATCHES = 25;
const INTERVAL_MS = envPositive(process.env.AUDIT_PUSH_INTERVAL_MS, 60_000);

let timer = null;
let running = false;
let unsupportedUntil = 0;
let last = null;
const _logChange = createChangeLogger({ windowMs: 10 * 60_000 });

export const lineHash = (l) => crypto.createHash('sha1').update(l).digest('hex');
// 줄의 시각 — 앞머리를 싸게 보고, 못 읽으면 파싱(반증 L4 — 손으로 고친 줄 · 칸 순서가 다른 줄).
const lineAt = (l) => {
  const m = /^\{"at":"([^"]{1,40})"/.exec(l);
  if (m) return m[1];
  try { const o = JSON.parse(l); return typeof o?.at === 'string' ? o.at.slice(0, 40) : ''; } catch { return ''; }
};
const CUR_WIN = 3;
/** 커서 위치 찾기(끝에서부터) — 창의 줄을 볼 수 있는 만큼 모두 맞아야 한다. 못 찾으면 -1. */
export function findCursor(lines, cursor) {
  const w = Array.isArray(cursor?.w) && cursor.w.length ? cursor.w : [cursor.h];
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lineHash(lines[i]) !== cursor.h) continue;
    let ok = true;
    for (let k = 1; k < w.length && ok; k += 1) { const j = i - k; if (j >= 0 && lineHash(lines[j]) !== w[w.length - 1 - k]) ok = false; }
    if (ok) return i;
  }
  return -1;
}

/** 줄바꿈으로 끝난 줄만(쓰는 중인 마지막 조각 제외). */
export function completeLines(text) {
  if (!text) return [];
  const parts = text.split('\n');
  parts.pop();   // 마지막 줄바꿈 뒤 조각(빈 문자열 또는 쓰는 중인 줄)
  return parts.filter(Boolean);
}

/**
 * 커서 상태 — { kind:'ok', cursor } · { kind:'none' }(없음 · 손상 — 손상은 공용 판정이 보존본으로 옮긴다) · { kind:'read-error' }.
 * 읽기 오류(권한 · 디스크)는 '처음부터' 가 아니다 — 이 주기를 건너뛴다(덮어쓰면 원본 커서를 잃고 전부 다시 보낸다).
 */
export function readCursorState() {
  const r = readJsonFile(CURSOR_FILE());
  if (r.kind === 'read-error') return { kind: 'read-error', code: String(r.error?.code || 'read-error').slice(0, 32) };
  if (r.kind !== 'ok') return { kind: 'none' };
  const c = r.value;
  if (!c || typeof c.h !== 'string' || !/^[0-9a-f]{40}$/.test(c.h)) return { kind: 'none' };
  const w = Array.isArray(c.w) && c.w.length <= CUR_WIN && c.w.every((x) => typeof x === 'string' && /^[0-9a-f]{40}$/.test(x)) && c.w[c.w.length - 1] === c.h ? c.w : [c.h];
  return { kind: 'ok', cursor: { h: c.h, w, at: typeof c.at === 'string' ? c.at.slice(0, 40) : '', ...(c.bf === 1 ? { bf: 1 } : {}), ...(typeof c.bfh === 'string' && /^[0-9a-f]{40}$/.test(c.bfh) ? { bfh: c.bfh } : {}), ...(typeof c.bfUntil === 'string' && c.bfUntil.length <= 40 && Number.isFinite(Date.parse(c.bfUntil)) ? { bfUntil: c.bfUntil } : {}), ...(typeof c.bfm === 'string' && /^\d{4}-\d{2}$/.test(c.bfm) ? { bfm: c.bfm } : {}) } };
}
export function readCursor() { const st = readCursorState(); return st.kind === 'ok' ? st.cursor : null; }
function writeCursor(c) { atomicWriteFileSync(CURSOR_FILE(), JSON.stringify(c), { mode: 0o600 }); }

/**
 * 보낼 줄 목록(오래된 것 먼저). 순수에 가깝게 — 파일 읽기만 한다.
 * v3.111(A13 — 결정 D12 '보관 3년' · 설계 '법인에서 지워져도 중앙 사본은 남음'): **처음(커서 없음)에는 보관 기간(3년) 안의 보관 파일부터** 보낸다
 *   (예전에는 지금 파일만 보내 엣지 보관 파일이 중앙에 한 번도 가지 않았다). 한 주기에 읽는 양은 max 줄까지 — 보관 파일은 한 달씩 읽고
 *   max 를 채우면 멈춘다(more = 남은 것이 더 있다). 커서가 보관 파일에 있으면 그 달부터 이어 읽는다.
 * @param {{h:string,at:string}|null} cursor
 * @returns {Promise<{ lines:string[], from:'start'|'current'|'archive'|'lost', more:boolean }>}
 */
export const AUDIT_PUSH_PENDING_MAX = MAX_BATCHES * AUDIT_PUSH_MAX_LINES;
const ARC_NAME_RE = /^audit-\d{4}-(?:0[1-9]|1[0-2])\.ndjson$/;
async function readComplete(f) { try { return completeLines(await fs.promises.readFile(f, 'utf8')); } catch { return []; } }
/** 보관 기간 안의 보관 파일 이름(오래된 달 먼저) — 그 달의 마지막 날이 기간 안인 것만. */
async function archiveNamesInRetention(now) {
  let names = [];
  try { names = (await fs.promises.readdir(ARCHIVE_DIR())).filter((n) => ARC_NAME_RE.test(n)).sort(); } catch { names = []; }
  const cut = now - AUDIT_RETENTION_DAYS * 86_400_000;
  return names.filter((n) => Date.UTC(Number(n.slice(6, 10)), Number(n.slice(11, 13)), 1) > cut);
}
export async function pendingLines(cursor, { now = Date.now(), max = AUDIT_PUSH_PENDING_MAX } = {}) {
  const cur = await readComplete(AUDIT_FILE());
  if (!cursor) {
    const out = [];
    for (const n of await archiveNamesInRetention(now)) {
      if (out.length >= max) return { lines: out.slice(0, max), from: 'start', more: true };
      for (const l of await readComplete(path.join(ARCHIVE_DIR(), n))) out.push(l);
    }
    for (const l of cur) out.push(l);
    return { lines: out.slice(0, max), from: 'start', more: out.length > max };
  }
  const i0 = findCursor(cur, cursor);
  if (i0 >= 0) return { lines: cur.slice(i0 + 1, i0 + 1 + max), from: 'current', more: cur.length - (i0 + 1) > max };
  // 지금 파일에 없다 — 보관 파일(옛 달)에서 찾는다. 먼저 커서 달 이후, 없으면 그 앞 달들(엣지 시계가 한때 앞서 있었으면 커서 줄이 앞 달 파일에 있다 — 반증 M2).
  const month = /^\d{4}-\d{2}/.test(cursor.at) ? cursor.at.slice(0, 7) : '';
  let names = [];
  try { names = (await fs.promises.readdir(ARCHIVE_DIR())).filter((n) => /^audit-\d{4}-\d{2}\.ndjson$/.test(n)).sort(); } catch { names = []; }
  const after = month ? names.filter((n) => n.slice(6, 13) >= month) : [];
  const before = names.filter((n) => !after.includes(n));
  /** names[k] 의 줄 i 다음부터 이어 모은다(그 뒤 달 파일 → 지금 파일). */
  const collectFrom = async (k, lines, i) => {
    const out = lines.slice(i + 1);
    for (let j = k + 1; j < names.length && out.length <= max; j += 1) for (const l of await readComplete(path.join(ARCHIVE_DIR(), names[j]))) out.push(l);
    if (out.length <= max) for (const l of cur) out.push(l);
    return { lines: out.slice(0, max), from: 'archive', more: out.length > max };
  };
  for (const n of [...after, ...before]) {
    const k = names.indexOf(n);
    const ls = await readComplete(path.join(ARCHIVE_DIR(), n));
    const i = findCursor(ls, cursor);
    if (i >= 0) return collectFrom(k, ls, i);
  }
  // 어디에도 없다 — 커서 잃음: 커서 달 이후 보관 파일 + 지금 파일을 시각으로 거르지 않고(빠지는 것보다 겹치는 쪽).
  const out = [];
  for (const n of after) { if (out.length > max) break; for (const l of await readComplete(path.join(ARCHIVE_DIR(), n))) out.push(l); }
  if (out.length <= max) for (const l of cur) out.push(l);
  return { lines: out.slice(0, max), from: 'lost', more: out.length > max };
}

/**
 * v3.111(A13 후속 — 이미 커서가 있는 엣지의 보관분): v3.106~v3.110 엣지는 첫 전송에 지금 파일만 보냈다 — 그때 이미 보관 파일에 있던 줄은
 *   중앙에 없다. 중앙이 응답에 실어 주는 '이 엣지에서 받은 가장 이른 작업 시각(firstAt)' 보다 **앞선** 보관 기간 안의 보관 파일 줄을 한 번 보낸다
 *   (backfill — 같은 시각의 줄은 겹쳐 보낸다: 빠지는 것보다 겹치는 쪽). 끝나면 커서에 bf=1 을 적어 다시 하지 않는다. 진행은 bfh(마지막으로 보낸 줄 해시).
 */
export async function backfillLines(cursor, firstAt, { now = Date.now(), max = AUDIT_PUSH_PENDING_MAX } = {}) {
  if (!cursor || cursor.bf === 1) return { lines: [], done: false };
  // 기준 시각은 보관분 보내기를 **시작할 때 한 번** 정해 커서(bfUntil)에 고정한다(반증 v3.111-1 — 중앙 firstAt 은 보관분을 받을수록
  //   더 이른 시각으로 당겨진다. 그것을 다음 주기 기준으로 쓰면 아직 안 보낸 줄이 걸러져 '끝남' 으로 잘못 끝났다).
  if (typeof cursor.bfUntil === 'string' && cursor.bfUntil) firstAt = cursor.bfUntil;
  if (typeof firstAt !== 'string' || !firstAt) return { lines: [], done: false };
  const all = []; const monthOf = [];
  // 반증 2차-7: 진행 중인 달(bfm)부터 읽는다 — 매 주기 3년치 보관 파일 전체를 다시 읽지 않게. 그 앞 달은 이미 보냈다.
  const fromMonth = typeof cursor.bfm === 'string' && /^\d{4}-\d{2}$/.test(cursor.bfm) ? cursor.bfm : '';
  for (const n of await archiveNamesInRetention(now)) {
    if (fromMonth && n.slice(6, 13) < fromMonth) continue;
    if (firstAt && n.slice(6, 13) > firstAt.slice(0, 7)) continue;   // 기준 시각보다 뒤 달은 거를 것만 남는다
    for (const l of await readComplete(path.join(ARCHIVE_DIR(), n))) { const a = lineAt(l); if (a && a <= firstAt) { all.push(l); monthOf.push(n.slice(6, 13)); } }
  }
  let start = 0;
  if (typeof cursor.bfh === 'string' && /^[0-9a-f]{40}$/.test(cursor.bfh)) {
    const i = findCursor(all, { h: cursor.bfh, w: [cursor.bfh] });
    if (i >= 0) start = i + 1;
  }
  const rest = all.slice(start);
  return { lines: rest.slice(0, max), months: monthOf.slice(start, start + max), done: rest.length <= max };
}

/**
 * 커서 파일을 잃은 엣지(반증 v3.111-2): 중앙이 알려 준 '마지막으로 받은 줄 원문의 sha256'(lastHash)을 지금 파일 → 보관 파일(최근 달부터)에서 찾아
 *   커서를 다시 세운다. 예전에는 커서가 없으면 '처음' 으로 보고 3년치 보관분을 통째로 다시 보내 중앙에 중복이 쌓이고 이음 경고가 거짓으로 떴다.
 *   찾으면 { h, w, at } 커서, 못 찾으면 null. 줄마다 sha256 을 내므로 5,000줄마다 양보한다(드문 경로지만 큰 파일에서 루프를 오래 잡지 않게).
 */
export async function locateByLastHash(lastHash) {
  if (typeof lastHash !== 'string' || !/^[0-9a-f]{64}$/.test(lastHash)) return null;
  let names = [];
  try { names = (await fs.promises.readdir(ARCHIVE_DIR())).filter((n) => ARC_NAME_RE.test(n)).sort().reverse(); } catch { names = []; }
  const files = [AUDIT_FILE(), ...names.map((n) => path.join(ARCHIVE_DIR(), n))];
  for (const f of files) {
    const ls = await readComplete(f);
    for (let i = ls.length - 1; i >= 0; i -= 1) {
      if (i % 5000 === 0) await yieldTurn();
      if (crypto.createHash('sha256').update(ls[i]).digest('hex') !== lastHash) continue;
      const w = [];
      for (let k = Math.max(0, i - CUR_WIN + 1); k <= i; k += 1) w.push(lineHash(ls[k]));
      return { h: w[w.length - 1], w, at: lineAt(ls[i]) };
    }
  }
  return null;
}

/** 묶음 자르기 — 줄 수 · 바이트 상한(한 줄이 상한보다 커도 혼자 한 묶음으로 보낸다 — 중앙이 거절하면 거절 수로 센다). */
export function takeBatch(lines, maxLines = AUDIT_PUSH_MAX_LINES, maxBytes = AUDIT_PUSH_MAX_BYTES) {
  const out = []; let bytes = 0;
  for (const l of lines) {
    const b = Buffer.byteLength(l) + 4;
    if (out.length && (out.length >= maxLines || bytes + b > maxBytes)) break;
    out.push(l); bytes += b;
  }
  return out;
}

/**
 * v3.111(A19 — 설계 '기록 전달 실패도 표시'): 보내기 상태 — 묶음마다 함께 올려 중앙이 엣지별로 보인다(실패 · 남은 줄 · 커서 잃음 · 보관분 보내기).
 *   실패한 주기의 사실은 다음에 붙을 때 실려 간다(실패하는 동안은 중앙이 '마지막 수신' 이 오래된 것으로 안다). 보낼 줄이 없어도 빈 묶음으로 상태를 올린다
 *   (엣지 워커는 0건이어도 상태를 올린다 — 무음 실패 금지 규약).
 */
const hist = { lastOkAt: 0, lastFailAt: 0, lastFailStatus: 0, lastFailReason: '', failStreak: 0, lostAt: 0, backfill: '' };
function statusBody(pending, more, from) {
  return {
    pending: Number.isInteger(pending) ? pending : null, more: !!more, from: from || '',
    lastOkAt: hist.lastOkAt || null, lastFailAt: hist.lastFailAt || null, lastFailStatus: hist.lastFailStatus || null,
    lastFailReason: hist.lastFailReason.slice(0, 200), failStreak: hist.failStreak, lostAt: hist.lostAt || null, backfill: hist.backfill,
    intervalMs: INTERVAL_MS,   // 중앙이 '연락 끊김' 을 판정하는 기준(반증 v3.111-10)
  };
}
let lostProbeHash = '';   // 커서 없이 중앙 lastHash 를 찾다 못 찾은 값(같은 값이면 다시 훑지 않는다)
let centralFirstAt = '';   // 중앙이 알려 준 '이 엣지에서 받은 가장 이른 작업 시각'(보관분 보내기 기준)

/** 한 묶음 보내기 — 응답(받은 수 · 잘림 · firstAt)을 돌려준다. 실패는 던진다. */
async function postBatch(batch, extra) {
  const res = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/audit-report`, config.agent.name), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...agentHeaders(config.agent.name), 'X-Central-Token': config.agent.centralToken },
    body: JSON.stringify({ v: 1, lines: batch, ...extra }),
    timeoutMs: 30_000, retries: 1,
  });
  if (res.status === 404) {
    const c = await classifyCentral404(res);
    if (c.kind === 'no-endpoint') unsupportedUntil = Date.now() + 3_600_000;
    throw Object.assign(new Error(c.reason), { status: 404, kind: c.kind });
  }
  if (res.status === 413) return { tooLarge: true };
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok || !data?.ok) throw Object.assign(new Error(data?.reason || `HTTP ${res.status}`), { status: res.status });
  if (typeof data.firstAt === 'string' && data.firstAt.length <= 40) centralFirstAt = data.firstAt;
  return { data, lastHash: typeof data.lastHash === 'string' && /^[0-9a-f]{64}$/.test(data.lastHash) ? data.lastHash : '' };
}

export async function pushAuditNow() {
  if (!config.agent.centralUrl) return { ok: false, reason: 'CENTRAL_URL 미설정' };
  if (!config.agent.centralToken) return { ok: false, reason: '중앙 토큰 미설정' };
  if (running) return { ok: false, reason: '이전 보내기 진행 중(겹침 방지)' };
  if (Date.now() < unsupportedUntil) return { ok: false, reason: '중앙이 이 기능을 지원하지 않습니다(백오프 중)' };
  running = true;
  const startedAt = Date.now();
  let sent = 0; let accepted = 0; let duplicate = 0; let rejected = 0; let maxLines = AUDIT_PUSH_MAX_LINES;
  let remaining = null;   // 실패 때 남은 줄 수(다시 읽지 않는다 — 반증 L2)
  let more = false; let fromSeen = '';
  try {
    const cst = readCursorState();
    if (cst.kind === 'read-error') throw Object.assign(new Error(`보내기 커서 파일(audit-push-cursor.json)을 읽지 못했습니다(${cst.code}) — 권한 · 디스크를 확인하세요. 덮어쓰지 않고 이번 주기를 건너뜁니다`), { status: 0 });
    let cursor = cst.kind === 'ok' ? cst.cursor : null;
    let pend = null;
    let probed = false;
    if (!cursor) {
      // 커서 없음 — 정말 처음인지, 커서 파일만 잃었는지 중앙에 먼저 묻는다(빈 묶음 · 반증 v3.111-2).
      //   묻기 전에 '처음' 으로 볼 때의 남은 줄을 세어 둔다(묻기가 실패해도 상태에 남은 줄 수를 싣는다).
      pend = await pendingLines(null);
      remaining = pend.lines.length; more = pend.more; fromSeen = pend.from;
      const probe = await postBatch([], { st: statusBody(remaining, more, 'start') });
      // 이 주기의 상태 보고를 겸한다(빈 묶음을 또 보내지 않는다 — 반증 2차-3). 다만 중앙이 lastHash 를 알려 주면(되찾음 · 잃음)
      //   probe 때 보낸 상태('start' · 남은 줄)가 틀리므로 아래에서 바른 상태를 한 번 더 보낸다(반증 3차-2).
      probed = !probe.lastHash;
      if (probe.lastHash) {
        pend = null;
        // 같은 lastHash 를 이미 찾다 못 찾았으면(지금 파일이 비어 커서가 생기지 않은 동안) 전체 보관 파일을 다시 훑지 않는다(반증 2차-3).
        const loc = probe.lastHash === lostProbeHash ? null : await locateByLastHash(probe.lastHash);
        // 되찾은 커서: 중앙에 이미 받은 줄이 있으니 처음 보내기 · 보관분 보내기가 필요 없다(bf:1 — 반증 2차-2: 보관분 보내기가 다시 돌아 같은 시각 줄이 겹쳤다).
        if (loc) { cursor = { ...loc, bf: 1 }; writeCursor(cursor); lostProbeHash = ''; }
        else {
          // 잃음은 줄이 0 이어도 한 번 알린다(중앙이 받은 마지막 줄이 엣지에서 사라졌다 — 삭제 · 조작 신호).
          if (lostProbeHash !== probe.lastHash) hist.lostAt = Date.now();
          lostProbeHash = probe.lastHash;
          // 중앙이 받은 마지막 줄이 엣지 어디에도 없다(엣지 파일이 지워졌거나 바뀜) — 지금 파일만 되찾기로 보낸다(중앙이 최근 받은 줄은 버린다).
          const cur = await readComplete(AUDIT_FILE());
          pend = { lines: cur.slice(0, AUDIT_PUSH_PENDING_MAX), from: 'lost', more: cur.length > AUDIT_PUSH_PENDING_MAX };
        }
      }
    }
    if (!pend) pend = await pendingLines(cursor);
    let { lines } = pend;
    const { from } = pend;
    more = pend.more; fromSeen = from;
    remaining = lines.length;
    if (from === 'lost' && lines.length) {
      hist.lostAt = Date.now();
      if (_logChange('lost', cursor?.h || '')) console.warn(`[audit-push] 마지막으로 보낸 작업 기록 줄을 엣지 파일에서 찾지 못했습니다(커서 잃음) — ${cursor?.at || '시각 모름'} 이후 보관 파일과 지금 파일 ${lines.length}줄을 겹치더라도 다시 보냅니다(중앙이 최근에 받은 줄은 버립니다)`);
    }
    let batches = 0;
    // 커서 창(해시) — 이어 보낼 때는 지금 커서의 창이 첫 줄의 바로 앞 줄들이다. 처음 · 커서 잃음이면 앞 줄을 모르므로 비운다
    //   (모르는 앞 줄을 창에 넣으면 다음 주기에 커서를 못 찾아 '잃음' 이 되풀이된다).
    let win = (from === 'current' || from === 'archive') && cursor?.w ? cursor.w.slice() : [];
    // 처음 보내는 엣지는 보관분까지 싣는다(A13) — 따로 보관분 보내기(backfill)가 필요 없다는 표지를 커서에 남긴다.
    const bfKeep = from === 'start' ? { bf: 1 } : (cursor?.bf === 1 ? { bf: 1 } : { ...(cursor?.bfh ? { bfh: cursor.bfh } : {}), ...(cursor?.bfUntil ? { bfUntil: cursor.bfUntil } : {}), ...(cursor?.bfm ? { bfm: cursor.bfm } : {}) });
    while (lines.length && batches < MAX_BATCHES) {
      const batch = takeBatch(lines, maxLines);
      const r = await postBatch(batch, {
        batchId: crypto.createHash('sha1').update(`${cursor?.h || ''}\n${batch.join('\n')}`).digest('hex'),
        ...(from === 'lost' ? { recover: true } : {}),
        st: statusBody(lines.length, more, from),
      });
      batches += 1;
      if (r.tooLarge) { if (maxLines > 1) { maxLines = Math.max(1, Math.floor(batch.length / 2)); continue; } throw Object.assign(new Error('HTTP 413 — 한 줄도 중앙 본문 상한을 넘습니다'), { status: 413 }); }
      const { data } = r;
      // 중앙이 상한으로 잘라 받았으면(truncated) 받은 만큼만 커서를 옮긴다(반증 L3 — 묶음 끝으로 옮기면 잘린 줄을 잃었다).
      const took = Math.max(0, batch.length - Math.max(0, Number(data.truncated) || 0));
      if (!took) throw Object.assign(new Error('중앙이 한 줄도 받지 않았습니다(줄 수 상한 불일치)'), { status: 413 });
      sent += took;
      accepted += Number(data.accepted) || 0; duplicate += Number(data.duplicate) || 0; rejected += Number(data.rejected) || 0;
      win = win.concat(lines.slice(0, took).map(lineHash)).slice(-CUR_WIN);
      cursor = { h: win[win.length - 1], w: win, at: lineAt(lines[took - 1]), ...bfKeep };
      writeCursor(cursor);
      lines = lines.slice(took);
      remaining = lines.length;
    }
    // 보낼 줄이 없던 주기 — 빈 묶음으로 상태만 올린다(중앙이 '살아 있음 · 남은 줄 0' 을 안다 · firstAt 을 받는다).
    if (!batches && !probed) { await postBatch([], { st: statusBody(0, false, from) }); batches += 1; }
    if (probed) batches += 1;
    // A13 후속: 커서가 예전 판에서 온 엣지(bf 없음)는 중앙에 없는 보관분을 한 번 보낸다 — 남은 묶음 예산 안에서.
    if (cursor && cursor.bf !== 1 && (cursor.bfUntil || centralFirstAt) && !lines.length && batches < MAX_BATCHES) {
      // 기준 시각 고정(반증 v3.111-1): 처음 시작할 때의 중앙 firstAt 을 커서에 적고, 그 뒤로는 그 값만 쓴다.
      if (!cursor.bfUntil) { cursor = { ...cursor, bfUntil: centralFirstAt }; writeCursor(cursor); }
      const bfl = await backfillLines(cursor, cursor.bfUntil);
      let bl = bfl.lines;
      let bm = bfl.months || [];
      hist.backfill = bl.length ? 'running' : 'done';
      while (bl.length && batches < MAX_BATCHES) {
        const batch = takeBatch(bl, maxLines);
        const r = await postBatch(batch, { batchId: crypto.createHash('sha1').update(`bf\n${batch.join('\n')}`).digest('hex'), backfill: true, st: statusBody(0, false, 'backfill') });
        batches += 1;
        if (r.tooLarge) { if (maxLines > 1) { maxLines = Math.max(1, Math.floor(batch.length / 2)); continue; } throw Object.assign(new Error('HTTP 413 — 보관분 한 줄이 중앙 본문 상한을 넘습니다'), { status: 413 }); }
        const took = Math.max(0, batch.length - Math.max(0, Number(r.data.truncated) || 0));
        if (!took) throw Object.assign(new Error('중앙이 보관분을 한 줄도 받지 않았습니다'), { status: 413 });
        sent += took; accepted += Number(r.data.accepted) || 0;
        cursor = { ...cursor, bfh: lineHash(bl[took - 1]), ...(bm[took - 1] ? { bfm: bm[took - 1] } : {}) };
        bm = bm.slice(took);
        writeCursor(cursor);
        bl = bl.slice(took);
      }
      if (!bl.length && bfl.done) { cursor = { h: cursor.h, w: cursor.w, at: cursor.at, bf: 1 }; writeCursor(cursor); hist.backfill = 'done'; }
    }
    hist.lastOkAt = Date.now(); hist.failStreak = 0;
    last = { at: Date.now(), ms: Date.now() - startedAt, ok: true, status: 200, sent, accepted, duplicate, rejected, pending: lines.length, more: lines.length > 0 || more, from, reason: '' };
    if (rejected && _logChange('rejected', String(rejected))) console.warn(`[audit-push] 중앙이 작업 기록 ${rejected}줄을 형식 오류로 받지 않았습니다(엣지 파일에는 남아 있습니다)`);
    return { ...last };
  } catch (e) {
    const pending = remaining;
    hist.lastFailAt = Date.now(); hist.lastFailStatus = Number(e?.status) || 0; hist.lastFailReason = String(e?.message || e).slice(0, 200); hist.failStreak += 1;
    last = { at: Date.now(), ms: Date.now() - startedAt, ok: false, status: e?.status || 0, sent, accepted, duplicate, rejected, pending, more, from: fromSeen, reason: String(e?.message || e).slice(0, 300) };
    if (_logChange('push', `${last.status} ${last.reason}`)) console.warn(`[audit-push] 중앙으로 작업 기록을 보내지 못했습니다(남은 ${pending ?? '?'}줄${more ? ' 이상' : ''}은 엣지에 그대로 있고 다음 주기에 이어 보냅니다): ${last.status ? `HTTP ${last.status} — ` : ''}${last.reason}`);
    return { ...last };
  } finally {
    running = false;
  }
}

export function auditPushStatus() {
  return {
    enabled: !!config.agent.centralUrl && !!config.agent.centralToken,
    centralUrl: config.agent.centralUrl || '',
    agent: config.agent.name || '',
    intervalMs: INTERVAL_MS,
    unsupportedUntil: unsupportedUntil || null,
    last,
    history: { ...hist },   // v3.111 A19: 최근 성공 · 실패 · 연속 실패 · 커서 잃음 · 보관분 보내기(중앙에도 같은 값을 올린다)
  };
}

export function startAuditPush() {
  if (timer) return;
  if (!config.agent.centralUrl || !config.agent.centralToken) return;
  const jitter = config.agent.name ? crypto.createHash('sha1').update(String(config.agent.name)).digest()[1] % 30_000 : Math.floor(Math.random() * 30_000);
  setTimeout(() => {
    pushAuditNow().catch(() => {});
    timer = setInterval(() => { pushAuditNow().catch(() => {}); }, INTERVAL_MS);
    timer.unref?.();
  }, 30_000 + jitter).unref?.();
  console.log(`[audit-push] 작업 기록 중앙 보내기 시작 → ${config.agent.centralUrl} (${Math.round(INTERVAL_MS / 1000)}초 주기)`);
}

export function _resetAuditPushForTest() { running = false; unsupportedUntil = 0; last = null; centralFirstAt = ''; lostProbeHash = ''; Object.assign(hist, { lastOkAt: 0, lastFailAt: 0, lastFailStatus: 0, lastFailReason: '', failStreak: 0, lostAt: 0, backfill: '' }); if (timer) { clearInterval(timer); timer = null; } }
