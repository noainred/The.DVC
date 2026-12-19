/**
 * 엣지 작업 기록 중앙 수집 — 중앙 쪽 저장소(결정 D11 · D12 · 제안서 4판 '법인 포탈 작업 기록(전수) … 중앙으로 모음').
 *
 * 엣지(법인 포탈)는 자기 audit.ndjson 의 줄을 **원문 그대로** 올린다(agent/auditPush.js). 중앙은
 *   - 줄마다 아는 칸만 꺼내 다시 세운다(엣지가 보낸 것은 정제한다 — 객체만 · 문자열만 · 칸 상한 · 이름은 인증된 agent).
 *   - 모든 줄에 **중앙 수신 시각(recvAt)** 을 싣고, 저장할 달 파일도 수신 시각으로 정한다(반증 H1 · H2 — 엣지 시계가 1970 · 음수 연도로
 *     가 있으면 그 줄이 옛 달 파일로 가 다음 정리에 곧바로 지워지거나, 달마다 상한을 새로 받아 디스크 상한이 없어졌다).
 *     작업 시각(at)은 엣지 시각이 [수신 − 보관 기간, 수신] 안일 때만 엣지 시각, 아니면 수신 시각이고 원본은 edgeAt 으로 둔다.
 *   - 엣지마다 달별 파일(`edge-audit/<키>/audit-YYYY-MM.ndjson`)에 **추가만** 한다. 고치거나 지우는 길은 보관 기간 정리 하나다.
 *   - 같은 묶음이 다시 오면(엣지가 응답을 못 받고 다시 보냄) 묶음 id 로 통째 버린다. 줄 단위 중복 버림은 엣지가 '되찾기'(recover —
 *     커서를 잃어 겹쳐 보냄)라고 밝힌 묶음에만 한다 — 같은 밀리초 · 같은 내용의 두 작업(logAuditMany)은 바이트까지 같은 줄이라
 *     평소에 줄 해시로 버리면 진짜 기록이 빠진다(반증 M1). 기억은 메모리(재시작하면 비어 — 그때 겹친 묶음은 중복으로 남는다).
 *   - 한 엣지의 한 달 파일이 상한을 넘으면 **받지 않고 507** 로 답한다 — 엣지는 커서를 옮기지 않아 줄을 잃지 않는다.
 *     거절은 색인(full)과 콘솔에 남기고 화면이 알린다(반증 M3 — 엣지 상태에만 보였다). 달이 바뀌면(수신 달 기준) 다시 받는다.
 * 보관 기간은 중앙 작업 기록과 같다(AUDIT_RETENTION_DAYS — 기본 3년, D12). 정리는 엣지마다 한 번에 가장 오래된 한 달 · 시계 의심이면 멈춤 · 지운 일은 기록.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { yieldTurn } from '../util/timeSlice.js';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { readJsonFile } from '../util/jsonFileRead.js';   // 읽기 오류 ≠ 손상(공용 판정)
import { capStr } from '../util/capStr.js';   // central/* 상주 문자열은 평탄화해 자른다(TIM2607-01)
import { envPositive } from '../util/envNumber.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { logAudit, AUDIT_RETENTION_DAYS, AUDIT_FIELD_MAX, AUDIT_IP_MAX, AUDIT_TRUNC_MARK, AUDIT_RESULTS } from '../audit.js';

const DIR = path.join(config.configDir, 'edge-audit');
const INDEX = path.join(DIR, 'agents.json');
/** 한 번에 받는 줄 수 — 엣지(agent/auditPush.js)가 이 값을 그대로 쓴다(두 벌 금지 — 반증 L3). */
export const EDGE_AUDIT_MAX_LINES_PER_PUSH = 200;
/** 원문 한 줄 상한 — 엣지 audit.js 칸 상한(1,000자 × 4)이 JSON 이스케이프(제어문자 6배)로 늘어나도 들어오게(반증 L1). */
export const EDGE_AUDIT_LINE_MAX = 32 * 1024;
export const EDGE_AUDIT_MONTH_MAX_BYTES = envPositive(process.env.EDGE_AUDIT_MONTH_MAX_BYTES, 256 * 1024 * 1024);
const MAX_SEEN = 20_000;
const MAX_BATCH_IDS = 200;
const MONTH_RE = /^audit-(\d{4})-(0[1-9]|1[0-2])\.ndjson$/;
const KEY_RE = /^a-[0-9a-f]{16}$/;
const CLOCK_SKEW_DAYS = 120;
const _logChange = createChangeLogger({ windowMs: 10 * 60_000 });

/** 엣지 이름 → 폴더 키(한글 · 특수문자 이름도 안전한 파일 이름 — 대소문자는 같은 엣지로 본다). */
export function edgeAuditKey(agent) {
  const n = String(agent || '').trim().toLowerCase();
  return n ? `a-${crypto.createHash('sha1').update(n).digest('hex').slice(0, 16)}` : '';
}
const clip = (v, n) => (typeof v !== 'string' ? '' : v.length > n ? capStr(v, n) + AUDIT_TRUNC_MARK : capStr(v, n));

/**
 * 엣지가 보낸 원문 한 줄 → 저장할 객체(못 쓰면 null). 아는 칸만 · 문자열만 · 칸 상한.
 * @param {unknown} raw 엣지 audit.ndjson 의 한 줄(문자열)
 * @param {string} agent 인증된 엣지 이름
 * @param {number} now 수신 시각(ms)
 */
export function sanitizeEdgeAuditLine(raw, agent, now = Date.now(), retentionDays = AUDIT_RETENTION_DAYS) {
  if (typeof raw !== 'string' || !raw || raw.length > EDGE_AUDIT_LINE_MAX) return null;
  let o;
  try { o = JSON.parse(raw); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const recvAt = new Date(now).toISOString();
  const t = typeof o.at === 'string' && o.at.length <= 40 ? Date.parse(o.at) : NaN;
  const inWindow = Number.isFinite(t) && t <= now && t >= now - retentionDays * 86_400_000;
  const edgeIso = Number.isFinite(t) ? new Date(t).toISOString() : '';
  const at = inWindow ? edgeIso : recvAt;
  const out = {
    at,
    recvAt,
    ...(!inWindow ? { edgeAt: edgeIso || clip(String(o.at ?? ''), 40) } : {}),
    agent: clip(String(agent || ''), 64),
    user: clip(o.user, 200) || 'unknown',
    action: clip(o.action, AUDIT_FIELD_MAX),
    target: clip(o.target, AUDIT_FIELD_MAX),
    detail: clip(o.detail, AUDIT_FIELD_MAX),
    ip: clip(o.ip, AUDIT_IP_MAX),
  };
  if (typeof o.xff === 'string' && o.xff) out.xff = clip(o.xff, AUDIT_IP_MAX);
  if (AUDIT_RESULTS.has(o.result) && o.result !== 'ok') { out.result = o.result; out.status = capStr(o.status, 3); }
  return out;
}

// 엣지별 최근 묶음 id · 원문 해시. 재시작하면 비어 — 그때 겹친 묶음은 중복으로 남는다(빠지지는 않는다).
const seen = new Map();   // key -> { set:Set, q:string[], batches:Set, bq:string[] }
function seenOf(key) {
  let s = seen.get(key);
  if (!s) { s = { set: new Set(), q: [], batches: new Set(), bq: [] }; seen.set(key, s); }
  return s;
}
function remember(s, h) {
  s.set.add(h); s.q.push(h);
  while (s.q.length > MAX_SEEN) s.set.delete(s.q.shift());
}
function rememberBatch(s, id) {
  s.batches.add(id); s.bq.push(id);
  while (s.bq.length > MAX_BATCH_IDS) s.batches.delete(s.bq.shift());
}

let indexCache = null;
let indexWritable = true;   // 색인을 읽지 못한(권한 · 디스크) 동안은 쓰지 않는다 — 빈 색인으로 덮어 이름 · 줄 수 · 상한 표지를 잃지 않게
function readIndex() {
  if (indexCache) return indexCache;
  const r = readJsonFile(INDEX);   // 손상이면 공용 판정이 보존본으로 옮긴다
  const out = Object.create(null);
  if (r.kind === 'read-error') { indexWritable = false; return out; }   // 캐시하지 않는다 — 다음에 다시 읽는다
  indexWritable = true;
  if (r.kind === 'ok') {
    for (const [k, v] of Object.entries(r.value)) {
      if (!KEY_RE.test(k) || !v || typeof v !== 'object' || typeof v.name !== 'string') continue;
      out[k] = { name: capStr(v.name, 64), lastAt: Number(v.lastAt) || 0, lines: Number(v.lines) || 0, ...(v.full && typeof v.full === 'object' ? { full: { at: Number(v.full.at) || 0, month: capStr(v.full.month, 7) } } : {}) };
    }
  }
  indexCache = out;
  return indexCache;
}
function saveIndex(idx) {
  if (!indexWritable) return;
  try { atomicWriteFileSync(INDEX, JSON.stringify(idx), { mode: 0o600 }); } catch { /* 색인은 다시 만들 수 있다(폴더가 원본) */ }
}

let pruneTick = 0;
/**
 * 엣지 한 번 보낸 줄들을 받는다.
 * @param {string} agent 인증된 엣지 이름
 * @param {unknown[]} lines 원문 줄들
 * @param {number} now
 * @param {{ batchId?:string, recover?:boolean }} [o]
 * @returns {{ ok:boolean, accepted:number, duplicate:number, rejected:number, truncated:number, code?:string, reason?:string, replay?:boolean }}
 */
export function ingestEdgeAudit(agent, lines, now = Date.now(), o = {}) {
  const key = edgeAuditKey(agent);
  if (!key) return { ok: false, code: 'no-agent', reason: '엣지 이름이 없습니다.', accepted: 0, duplicate: 0, rejected: 0, truncated: 0 };
  const arr = Array.isArray(lines) ? lines : [];
  const truncated = Math.max(0, arr.length - EDGE_AUDIT_MAX_LINES_PER_PUSH);
  const s = seenOf(key);
  const batchId = typeof o.batchId === 'string' && /^[0-9a-f]{40}$/.test(o.batchId) ? o.batchId : '';
  if (batchId && s.batches.has(batchId)) return { ok: true, replay: true, accepted: 0, duplicate: Math.min(arr.length, EDGE_AUDIT_MAX_LINES_PER_PUSH), rejected: 0, truncated };
  const keep = [];
  const hashes = [];
  let rejected = 0; let duplicate = 0;
  for (const raw of arr.slice(0, EDGE_AUDIT_MAX_LINES_PER_PUSH)) {
    const h = typeof raw === 'string' ? crypto.createHash('sha1').update(raw).digest('hex') : '';
    if (o.recover && h && s.set.has(h)) { duplicate += 1; continue; }
    const e = sanitizeEdgeAuditLine(raw, agent, now);
    if (!e) { rejected += 1; continue; }
    keep.push(JSON.stringify(e)); hashes.push(h);
  }
  const accepted = keep.length;
  const month = capStr(new Date(now).toISOString(), 7);   // 수신 달(반증 H1 · H2)
  const idx = readIndex();
  if (accepted) {
    const dir = path.join(DIR, key);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `audit-${month}.ndjson`);
    let size = 0;
    try { size = fs.statSync(file).size; } catch { size = 0; }
    const add = keep.reduce((a, l) => a + Buffer.byteLength(l) + 1, 0);
    if (size + add > EDGE_AUDIT_MONTH_MAX_BYTES) {
      const prev = idx[key] || { lines: 0, lastAt: 0 };
      idx[key] = { ...prev, name: capStr(String(agent), 64), full: { at: now, month } };
      saveIndex(idx);
      if (_logChange(`full:${key}`, month)) console.warn(`[edge-audit] 엣지 ${capStr(String(agent), 64)} 의 ${month} 작업 기록 파일이 상한(${EDGE_AUDIT_MONTH_MAX_BYTES} 바이트 — EDGE_AUDIT_MONTH_MAX_BYTES)에 닿아 받지 않고 있습니다. 엣지는 줄을 지우지 않고 다음 달(수신 기준) 또는 상한을 늘린 뒤 이어 보냅니다.`);
      return { ok: false, code: 'full', reason: `엣지 ${capStr(String(agent), 64)} 의 ${month} 작업 기록 파일이 상한(${EDGE_AUDIT_MONTH_MAX_BYTES} 바이트)에 닿아 받지 않았습니다 — 엣지는 줄을 지우지 않고 다음에 다시 보냅니다.`, accepted: 0, duplicate, rejected, truncated };
    }
    fs.appendFileSync(file, keep.join('\n') + '\n', { mode: 0o600 });
    for (const h of hashes) if (h) remember(s, h);
  }
  if (batchId) rememberBatch(s, batchId);
  if (accepted || !idx[key]) {
    const prev = idx[key] || { lines: 0 };
    idx[key] = { name: capStr(String(agent), 64), lastAt: now, lines: (prev.lines || 0) + accepted };   // 받았으면 상한 표지는 지운다
    saveIndex(idx);
  }
  if ((++pruneTick % 200) === 0) { try { pruneEdgeAudit(now); } catch { /* best effort */ } }
  return { ok: true, accepted, duplicate, rejected, truncated };
}

/** 엣지 목록(최근 받은 순) — 색인 + 폴더(색인이 빠졌어도 폴더가 있으면 보인다 — 이름은 모름). */
export function listEdgeAuditAgents() {
  const idx = readIndex();
  let dirs = [];
  try { dirs = fs.readdirSync(DIR).filter((d) => KEY_RE.test(d)); } catch { dirs = []; }
  return dirs.map((key) => {
    let months = [];
    try { months = fs.readdirSync(path.join(DIR, key)).map((n) => MONTH_RE.exec(n)).filter(Boolean).map((m) => `${m[1]}-${m[2]}`).sort().reverse(); } catch { months = []; }
    const i = idx[key];
    return { key, name: i?.name || '', lastAt: i?.lastAt || null, lines: i ? i.lines : null, months, ...(i?.full ? { full: i.full } : {}) };
  }).sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
}

// 달 파일 읽기 캐시(크기 · mtime 이 같으면 다시 파싱하지 않는다 — 반증 M4: 검색 · 거르기 · 더 보기마다 256MB 까지 다시 읽었다).
const readCache = new Map();   // `${key}/${month}` -> { size, mtimeMs, items }
const READ_CACHE_MAX = 4;
async function loadMonth(key, month) {
  const f = path.join(DIR, key, `audit-${month}.ndjson`);
  let st;
  try { st = await fs.promises.stat(f); } catch (e) { if (e?.code === 'ENOENT') return []; throw e; }
  const ck = `${key}/${month}`;
  const c = readCache.get(ck);
  if (c && c.size === st.size && c.mtimeMs === st.mtimeMs) { readCache.delete(ck); readCache.set(ck, c); return c.items; }
  const text = await fs.promises.readFile(f, 'utf8');
  const ls = text.split('\n');
  const items = [];
  for (let i = 0; i < ls.length; i += 1) {
    if (i && i % 5000 === 0) await yieldTurn();   // 조각마다 양보(요청 경로의 큰 파싱 — perf-db 규약)
    const l = ls[i];
    if (!l) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (!e || typeof e !== 'object') continue;
    items.push({
      at: typeof e.at === 'string' ? e.at : '', recvAt: typeof e.recvAt === 'string' ? e.recvAt : '', ...(typeof e.edgeAt === 'string' ? { edgeAt: e.edgeAt } : {}),
      user: typeof e.user === 'string' ? e.user : 'unknown', action: typeof e.action === 'string' ? e.action : '',
      target: typeof e.target === 'string' ? e.target : '', detail: typeof e.detail === 'string' ? e.detail : '', ip: typeof e.ip === 'string' ? e.ip : '',
      ...(AUDIT_RESULTS.has(e.result) && e.result !== 'ok' ? { result: e.result, status: capStr(e.status, 3) } : {}),
    });
  }
  items.reverse();   // 받은 순서의 역순(최근 받은 것 먼저)
  readCache.set(ck, { size: st.size, mtimeMs: st.mtimeMs, items });
  while (readCache.size > READ_CACHE_MAX) readCache.delete(readCache.keys().next().value);
  return items;
}

/** 한 엣지 · 한 달(수신 달)의 기록(최근 받은 것 먼저 · 읽기 정제 · 거르기). */
export async function readEdgeAudit({ key, month, user = '', q = '', result = '', limit = 100, offset = 0 } = {}) {
  if (!KEY_RE.test(String(key || '')) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) return { ok: false, code: 'bad-request' };
  let items;
  try { items = await loadMonth(key, month); } catch { return { ok: false, code: 'unreadable' }; }
  // 사용자 목록은 사용자로 거르기 전에 만든다(반증 L5 — 한 명을 고르면 드롭다운에 그 한 명만 남았다).
  const users = [...new Set(items.map((e) => e.user))].sort();
  if (user) items = items.filter((e) => e.user === user);
  if (result === 'problem') items = items.filter((e) => e.result);
  else if (result === 'denied' || result === 'fail' || result === 'error') items = items.filter((e) => e.result === result);
  if (q) { const t = String(q).toLowerCase(); items = items.filter((e) => `${e.user} ${e.action} ${e.target} ${e.detail}`.toLowerCase().includes(t)); }
  const lim = Math.max(1, Math.min(1000, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  return { ok: true, total: items.length, items: items.slice(off, off + lim), users };
}

/**
 * 보관 기간이 지난 달 파일 정리 — 중앙 작업 기록(audit.js pruneAuditArchive)과 같은 규칙: 엣지마다 한 번에 가장 오래된 한 달 ·
 * 그 엣지의 가장 최근 달은 지우지 않음 · 지운 일은 기록. 시계 의심은 **전 엣지 중 가장 최근 달** 기준(반증 L6 — 엣지별로 보면 120일 넘게
 * 보내지 않은 엣지의 옛 달이 영원히 남았다). 달은 수신 달이라 엣지 시계와 무관하다.
 */
export function pruneEdgeAudit(now = Date.now(), days = AUDIT_RETENTION_DAYS) {
  const agents = listEdgeAuditAgents();
  const nextOf = (m) => Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1);
  const newestAll = agents.flatMap((a) => a.months).sort().pop();
  if (!newestAll || now - nextOf(newestAll) > CLOCK_SKEW_DAYS * 86_400_000) return 0;
  let removed = 0;
  for (const a of agents) {
    const months = a.months.slice().sort();
    if (months.length < 2) continue;
    const oldest = months[0];
    if (nextOf(oldest) > now - days * 86_400_000) continue;
    try { fs.unlinkSync(path.join(DIR, a.key, `audit-${oldest}.ndjson`)); } catch { continue; }
    removed += 1;
    logAudit({ user: 'system', action: '엣지 작업 기록 보관 파일 삭제(보관 기간 경과)', target: `${a.name || a.key} audit-${oldest}`, detail: `보관 기간 ${days}일` });
  }
  return removed;
}

export function _resetEdgeAuditForTest() { seen.clear(); indexCache = null; pruneTick = 0; readCache.clear(); }
