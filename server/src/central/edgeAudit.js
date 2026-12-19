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
import { logAudit, AUDIT_RETENTION_DAYS, AUDIT_RETENTION_MIN_DAYS, AUDIT_FIELD_MAX, AUDIT_IP_MAX, AUDIT_TRUNC_MARK, AUDIT_RESULTS, AUDIT_CHANGE_MAX, AUDIT_REASON_MAX, AUDIT_MERGE_TARGETS_MAX, AUDIT_MERGE_IPS_MAX } from '../audit.js';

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
  // v3.111(A1 · A2 · A6 · A18 — 새 엣지 칸은 중앙 정제 화이트리스트에도): 전 · 후 값 · 사유 · 묶음 번호 · 합친 기록. 글자만 · 칸 상한 · 배열은 글자 원소만.
  //   비밀은 엣지가 이미 '(바뀜)' 으로만 싣는다(auditChange.js) — 중앙은 값을 해석하지 않고 자르기만 한다.
  if (typeof o.before === 'string' && o.before) out.before = clip(o.before, AUDIT_CHANGE_MAX);
  if (typeof o.after === 'string' && o.after) out.after = clip(o.after, AUDIT_CHANGE_MAX);
  if (typeof o.reason === 'string' && o.reason) out.reason = clip(o.reason, AUDIT_REASON_MAX);
  if (typeof o.batch === 'string' && /^[0-9a-f]{6,32}$/.test(o.batch)) out.batch = o.batch;
  if (Number.isInteger(o.merged) && o.merged > 0) {
    out.merged = Math.min(o.merged, 1e9);
    const iso = (v) => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : '');
    if (iso(o.firstAt)) out.firstAt = iso(o.firstAt);
    if (iso(o.lastAt)) out.lastAt = iso(o.lastAt);
    const list = (v, n, each) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).slice(0, n).map((x) => clip(x, each)) : []);
    const t = list(o.targets, AUDIT_MERGE_TARGETS_MAX, 200); if (t.length) out.targets = t;
    const i = list(o.ips, AUDIT_MERGE_IPS_MAX, AUDIT_IP_MAX); if (i.length) out.ips = i;
    if (Number.isInteger(o.moreTargets) && o.moreTargets > 0) out.moreTargets = Math.min(o.moreTargets, 1e9);
  }
  return out;
}

/**
 * v3.111(A10 — 설계 '중앙 사본과 변조 탐지(앞 줄 해시 잇기)'): 엣지 줄의 이음(prev = 앞 줄 원문의 sha256)을 **원문 그대로** 받아 대조한다.
 *   엣지별로 마지막으로 받은 원문 줄의 해시를 색인에 두고, 새 줄의 prev 가 그것과 다르면 '이음 끊김'(엣지에서 줄을 지우거나 고친 뒤 보냈다) ·
 *   prev '' 이면 '이음 새로 시작'(엣지 파일이 지워지거나 비워짐 — 처음 한 번은 정상)으로 센다. 끊긴 줄은 저장 줄에 brk · rst 표지를 단다.
 *   · 옛 판 엣지 줄(prev 없음)은 검사하지 않는다(그 줄의 해시는 다음 줄의 기대값이 된다 — 첫 새 줄이 마지막 옛 줄을 잇는다).
 *   · 되찾기(recover — 커서 잃음)에서 겹쳐 온 줄(이미 받은 원문)은 비교하지 않고 기대값만 옮긴다. 커서 잃음 자체도 엣지별 경고로 센다(A10 후반).
 *   · 보관분 보내기(backfill — 옛 줄을 나중에 보냄)는 그 묶음 안에서만 잇는다(마지막 해시를 바꾸지 않는다).
 */
const PREV_RE = /^[0-9a-f]{64}$/;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
function chainCheck(raw, expect) {
  let p = null;
  try { const o = JSON.parse(raw); p = o && typeof o === 'object' && typeof o.prev === 'string' ? o.prev : null; } catch { p = null; }
  if (p === null) return { kind: 'legacy' };
  if (p === '') return { kind: 'start' };
  if (!PREV_RE.test(p)) return { kind: 'break' };
  if (expect == null) return { kind: 'unchecked' };
  return p === expect ? { kind: 'linked' } : { kind: 'break' };
}

/** v3.111(A19): 엣지가 올린 보내기 상태 정제 — 아는 칸만 · 수는 유한 수 · 글자 상한(엣지가 보낸 것은 정제한다). */
export function sanitizeEdgeAuditStatus(st, now = Date.now()) {
  if (!st || typeof st !== 'object' || Array.isArray(st)) return null;
  const n = (v) => { const x = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; return typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null; };
  const t = (v) => { const x = n(v); return x == null ? null : Math.min(x, now); };   // 엣지 시각은 수신 시각으로 자른다
  return {
    recvAt: now,
    pending: n(st.pending) == null ? null : Math.min(Math.floor(n(st.pending)), 1e9),
    more: st.more === true,
    from: ['start', 'current', 'archive', 'lost', 'backfill'].includes(st.from) ? st.from : '',
    lastOkAt: t(st.lastOkAt), lastFailAt: t(st.lastFailAt),
    lastFailStatus: n(st.lastFailStatus) == null ? null : Math.min(Math.floor(n(st.lastFailStatus)), 999),
    lastFailReason: typeof st.lastFailReason === 'string' ? capStr(st.lastFailReason, 200) : '',
    failStreak: n(st.failStreak) == null ? 0 : Math.min(Math.floor(n(st.failStreak)), 1e6),
    lostAt: t(st.lostAt),
    backfill: ['running', 'done', ''].includes(st.backfill) ? st.backfill : '',
    // 반증 v3.111-10: 엣지 보내기 주기(ms) — 중앙이 '연락 끊김' 을 판정하는 기준(1초 ~ 1일로 자른다 · 모르면 null).
    intervalMs: n(st.intervalMs) == null ? null : Math.min(Math.max(Math.floor(n(st.intervalMs)), 1000), 86_400_000),
  };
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

/** v3.111: 색인의 새 칸(이음 · 커서 잃음 · 보내기 상태 · 가장 이른 작업 시각 · 마지막 수신) — 손으로 고친 값도 모양만 맞게 다시 세운다. */
function readExtra(v) {
  const out = {};
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);
  if (v.chain && typeof v.chain === 'object') {
    out.chain = { last: typeof v.chain.last === 'string' && PREV_RE.test(v.chain.last) ? v.chain.last : null, linked: num(v.chain.linked), breaks: num(v.chain.breaks), starts: num(v.chain.starts),
      lastBreakAt: num(v.chain.lastBreakAt) || null, lastStartAt: num(v.chain.lastStartAt) || null };
  }
  if (v.lost && typeof v.lost === 'object') out.lost = { n: num(v.lost.n), at: num(v.lost.at) || null };
  if (v.st && typeof v.st === 'object') out.st = sanitizeEdgeAuditStatus(v.st, num(v.st.recvAt) || Date.now());
  if (typeof v.firstAt === 'string' && v.firstAt.length <= 40 && Number.isFinite(Date.parse(v.firstAt))) out.firstAt = v.firstAt;
  if (num(v.seenAt)) out.seenAt = num(v.seenAt);
  if (num(v.backfilled)) out.backfilled = num(v.backfilled);
  return out;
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
      out[k] = { name: capStr(v.name, 64), lastAt: Number(v.lastAt) || 0, lines: Number(v.lines) || 0, ...(v.full && typeof v.full === 'object' ? { full: { at: Number(v.full.at) || 0, month: capStr(v.full.month, 7) } } : {}),
        ...readExtra(v) };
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
const SEEN_SAVE_MS = 5 * 60_000;   // 빈 묶음(상태만)은 5분에 한 번만 색인에 쓴다(엣지 30곳 × 분당 쓰기 방지 — 메모리 값은 바로 바뀐다)
/** 이 엣지의 가장 이른 작업 시각(firstAt) — 색인에 없으면(옛 판 색인) 가장 오래된 받은 달 파일의 첫 줄들에서 한 번 구해 둔다. */
function firstAtOf(key, idx) {
  if (idx[key]?.firstAt) return idx[key].firstAt;
  let months = [];
  try { months = fs.readdirSync(path.join(DIR, key)).map((n) => MONTH_RE.exec(n)).filter(Boolean).map((m) => `${m[1]}-${m[2]}`).sort(); } catch { months = []; }
  if (!months.length) return '';
  let fd = null; let best = '';
  try {
    fd = fs.openSync(path.join(DIR, key, `audit-${months[0]}.ndjson`), 'r');
    const buf = Buffer.alloc(256 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const ls = buf.subarray(0, n).toString('utf8').split('\n'); ls.pop();
    for (const l of ls) { try { const e = JSON.parse(l); const a = typeof e.edgeAt === 'string' && e.edgeAt ? e.edgeAt : e.at; if (typeof a === 'string' && a && (!best || a < best)) best = a; } catch { /* */ } }
  } catch { best = ''; } finally { if (fd != null) { try { fs.closeSync(fd); } catch { /* */ } } }
  return best;
}
/**
 * 엣지 한 번 보낸 줄들을 받는다.
 * @param {string} agent 인증된 엣지 이름
 * @param {unknown[]} lines 원문 줄들
 * @param {number} now
 * @param {{ batchId?:string, recover?:boolean, backfill?:boolean, st?:object }} [o]
 * @returns {{ ok:boolean, accepted:number, duplicate:number, rejected:number, truncated:number, code?:string, reason?:string, replay?:boolean, firstAt?:string, chain?:object }}
 */
export function ingestEdgeAudit(agent, lines, now = Date.now(), o = {}) {
  const key = edgeAuditKey(agent);
  if (!key) return { ok: false, code: 'no-agent', reason: '엣지 이름이 없습니다.', accepted: 0, duplicate: 0, rejected: 0, truncated: 0 };
  const arr = Array.isArray(lines) ? lines : [];
  const truncated = Math.max(0, arr.length - EDGE_AUDIT_MAX_LINES_PER_PUSH);
  const s = seenOf(key);
  const idx = readIndex();
  const st = sanitizeEdgeAuditStatus(o.st, now);
  const batchId = typeof o.batchId === 'string' && /^[0-9a-f]{40}$/.test(o.batchId) ? o.batchId : '';
  if (batchId && s.batches.has(batchId)) return { ok: true, replay: true, accepted: 0, duplicate: Math.min(arr.length, EDGE_AUDIT_MAX_LINES_PER_PUSH), rejected: 0, truncated, firstAt: firstAtOf(key, idx), ...(idx[key]?.chain?.last ? { lastHash: idx[key].chain.last } : {}) };
  const prev = idx[key] || { lines: 0, lastAt: 0 };
  const chain = { last: null, linked: 0, breaks: 0, starts: 0, lastBreakAt: null, lastStartAt: null, ...(prev.chain || {}) };
  // 보관분 보내기는 옛 줄을 나중에 보낸다 — 묶음 안에서만 잇고 마지막 해시는 바꾸지 않는다.
  let expect = o.backfill ? null : chain.last;
  const keep = [];
  const hashes = [];
  let rejected = 0; let duplicate = 0; let minAt = '';
  for (const raw of arr.slice(0, EDGE_AUDIT_MAX_LINES_PER_PUSH)) {
    const h = typeof raw === 'string' ? crypto.createHash('sha1').update(raw).digest('hex') : '';
    if (o.recover && h && s.set.has(h)) { duplicate += 1; if (typeof raw === 'string') expect = sha256(raw); continue; }
    const e = sanitizeEdgeAuditLine(raw, agent, now);
    if (typeof raw === 'string' && raw) {
      const c = chainCheck(raw, expect);
      if (c.kind === 'linked') chain.linked += 1;
      else if (c.kind === 'break' && e) { chain.breaks += 1; chain.lastBreakAt = now; e.brk = 1; }
      else if (c.kind === 'start' && e) { chain.starts += 1; chain.lastStartAt = now; e.rst = 1; }
      expect = sha256(raw);
    }
    if (!e) { rejected += 1; continue; }
    if (o.backfill) e.bf = 1;
    const ea = e.edgeAt || e.at;
    if (ea && (!minAt || ea < minAt)) minAt = ea;
    keep.push(JSON.stringify(e)); hashes.push(h);
  }
  const accepted = keep.length;
  const month = capStr(new Date(now).toISOString(), 7);   // 수신 달(반증 H1 · H2)
  if (accepted) {
    const dir = path.join(DIR, key);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `audit-${month}.ndjson`);
    let size = 0;
    try { size = fs.statSync(file).size; } catch { size = 0; }
    const add = keep.reduce((a, l) => a + Buffer.byteLength(l) + 1, 0);
    if (size + add > EDGE_AUDIT_MONTH_MAX_BYTES) {
      idx[key] = { ...prev, name: capStr(String(agent), 64), full: { at: now, month }, ...(st ? { st } : {}), seenAt: now };
      saveIndex(idx);
      if (_logChange(`full:${key}`, month)) console.warn(`[edge-audit] 엣지 ${capStr(String(agent), 64)} 의 ${month} 작업 기록 파일이 상한(${EDGE_AUDIT_MONTH_MAX_BYTES} 바이트 — EDGE_AUDIT_MONTH_MAX_BYTES)에 닿아 받지 않고 있습니다. 엣지는 줄을 지우지 않고 다음 달(수신 기준) 또는 상한을 늘린 뒤 이어 보냅니다.`);
      return { ok: false, code: 'full', reason: `엣지 ${capStr(String(agent), 64)} 의 ${month} 작업 기록 파일이 상한(${EDGE_AUDIT_MONTH_MAX_BYTES} 바이트)에 닿아 받지 않았습니다 — 엣지는 줄을 지우지 않고 다음에 다시 보냅니다.`, accepted: 0, duplicate, rejected, truncated };
    }
    fs.appendFileSync(file, keep.join('\n') + '\n', { mode: 0o600 });
    for (const h of hashes) if (h) remember(s, h);
  }
  if (batchId) rememberBatch(s, batchId);
  if (!o.backfill && arr.length) chain.last = expect && PREV_RE.test(expect) ? expect : chain.last;
  const lost = o.recover ? { n: (prev.lost?.n || 0) + 1, at: now } : prev.lost;
  if (o.recover && _logChange(`lost:${key}`, String(lost.n))) console.warn(`[edge-audit] 엣지 ${capStr(String(agent), 64)} 가 작업 기록 보내기 커서를 잃고 겹쳐 다시 보냈습니다(${lost.n}번째) — 그 사이 엣지 줄이 지워졌을 수 있습니다(설정 › 감사 로그 › 엣지 작업 기록의 경고).`);
  if (chain.breaks > (prev.chain?.breaks || 0) && _logChange(`brk:${key}`, String(chain.breaks))) console.warn(`[edge-audit] 엣지 ${capStr(String(agent), 64)} 작업 기록의 줄 이음이 끊겼습니다(누적 ${chain.breaks}곳) — 엣지에서 줄이 지워지거나 고쳐졌을 수 있습니다.`);
  const prevFirst = firstAtOf(key, idx);
  const firstAt = minAt && (!prevFirst || minAt < prevFirst) ? minAt : prevFirst;
  const changedSt = st && (!prev.st || prev.st.pending !== st.pending || prev.st.failStreak !== st.failStreak || prev.st.lastFailAt !== st.lastFailAt || prev.st.lostAt !== st.lostAt || prev.st.backfill !== st.backfill);
  const next = {
    ...prev,
    name: capStr(String(agent), 64),
    lastAt: accepted ? now : (prev.lastAt || 0),
    lines: (prev.lines || 0) + accepted,
    chain, ...(lost ? { lost } : {}), ...(st ? { st } : {}), ...(firstAt ? { firstAt } : {}),
    seenAt: now,
    ...(o.backfill && accepted ? { backfilled: (prev.backfilled || 0) + accepted } : {}),
  };
  if (accepted) delete next.full;   // 받았으면 상한 표지는 지운다
  idx[key] = next;
  if (accepted || !prev.name || o.recover || changedSt || chain.breaks !== (prev.chain?.breaks || 0) || chain.starts !== (prev.chain?.starts || 0) || now - (prev.seenAt || 0) > SEEN_SAVE_MS) saveIndex(idx);
  if ((++pruneTick % 200) === 0) { try { pruneEdgeAudit(now); } catch { /* best effort */ } }
  // lastHash = 이 엣지에서 받은 마지막 줄 원문의 sha256 — 커서 파일을 잃은 엣지가 어디까지 보냈는지 찾는 데 쓴다(반증 v3.111-2).
  return { ok: true, accepted, duplicate, rejected, truncated, ...(firstAt ? { firstAt } : {}), ...(chain.last ? { lastHash: chain.last } : {}), chain: { breaks: chain.breaks, starts: chain.starts } };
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
    return { key, name: i?.name || '', lastAt: i?.lastAt || null, lines: i ? i.lines : null, months, ...(i?.full ? { full: i.full } : {}),
      // v3.111(A10 · A19): 이음 끊김 · 새로 시작 · 커서 잃음 · 엣지 보내기 상태 · 마지막 수신(빈 묶음 포함) — 화면이 엣지별 경고로 보인다.
      ...(i?.chain ? { chain: { breaks: i.chain.breaks, starts: i.chain.starts, linked: i.chain.linked, lastBreakAt: i.chain.lastBreakAt, lastStartAt: i.chain.lastStartAt } } : {}),
      ...(i?.lost ? { lost: i.lost } : {}), ...(i?.st ? { st: i.st } : {}), ...(i?.seenAt ? { seenAt: i.seenAt } : {}), ...(i?.firstAt ? { firstAt: i.firstAt } : {}), ...(i?.backfilled ? { backfilled: i.backfilled } : {}) };
  }).sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
}

/** v3.111: 저장 줄의 새 칸 읽기 정제(전 · 후 값 · 사유 · 묶음 · 합친 기록 · 이음 표지 · 보관분 표지). */
function readNewFields(e) {
  const out = {};
  if (typeof e.before === 'string' && e.before) out.before = clip(e.before, AUDIT_CHANGE_MAX);
  if (typeof e.after === 'string' && e.after) out.after = clip(e.after, AUDIT_CHANGE_MAX);
  if (typeof e.reason === 'string' && e.reason) out.reason = clip(e.reason, AUDIT_REASON_MAX);
  if (typeof e.batch === 'string' && /^[0-9a-f]{6,32}$/.test(e.batch)) out.batch = e.batch;
  if (Number.isInteger(e.merged) && e.merged > 0) {
    out.merged = e.merged;
    for (const k of ['firstAt', 'lastAt']) if (typeof e[k] === 'string' && e[k].length <= 40) out[k] = e[k];
    if (Array.isArray(e.targets)) out.targets = e.targets.filter((x) => typeof x === 'string').slice(0, AUDIT_MERGE_TARGETS_MAX);
    if (Array.isArray(e.ips)) out.ips = e.ips.filter((x) => typeof x === 'string').slice(0, AUDIT_MERGE_IPS_MAX);
    if (Number.isInteger(e.moreTargets) && e.moreTargets > 0) out.moreTargets = e.moreTargets;
  }
  if (e.brk === 1) out.brk = 1;
  if (e.rst === 1) out.rst = 1;
  if (e.bf === 1) out.bf = 1;
  return out;
}
// 달 파일 읽기 캐시(크기 · mtime 이 같으면 다시 파싱하지 않는다 — 반증 M4: 검색 · 거르기 · 더 보기마다 256MB 까지 다시 읽었다).
const readCache = new Map();   // `${key}/${month}` -> { size, mtimeMs, items }
const READ_CACHE_MAX = 8;   // v3.111 A11: 법인 보기는 그 법인 엣지들의 한 달을 함께 읽는다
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
      ...readNewFields(e),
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
  if (q) { const t = String(q).toLowerCase(); items = items.filter((e) => edgeText(e).includes(t)); }
  const lim = Math.max(1, Math.min(1000, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  return { ok: true, total: items.length, items: items.slice(off, off + lim), users };
}
const edgeText = (e) => `${e.user} ${e.action} ${e.target} ${e.detail} ${e.reason || ''} ${e.before || ''} ${e.after || ''} ${(e.targets || []).join(' ')}`.toLowerCase();

/**
 * v3.111(A11 — 설계 '법인 포탈이 올린 기록을 법인별로 모아 찾아봄'): 여러 엣지(한 법인의 엣지들) · 한 달(수신 달)을 합쳐 본다.
 *   줄마다 어느 엣지인지(agent · key)를 싣고, 작업 시각(at) 최신 먼저로 섞는다. 엣지 목록은 부르는 쪽(라우트)이 법인 판정으로 정한다 — 여기는 읽기만.
 * @param {{ keys:string[], month:string, user?:string, q?:string, result?:string, limit?:number, offset?:number }} p
 */
export async function readEdgeAuditMany({ keys = [], month, user = '', q = '', result = '', limit = 100, offset = 0 } = {}) {
  const ks = [...new Set((Array.isArray(keys) ? keys : []).map(String))].filter((k) => KEY_RE.test(k)).slice(0, 64);
  if (!ks.length || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) return { ok: false, code: 'bad-request' };
  const idx = readIndex();
  let items = [];
  const unreadable = [];
  for (const key of ks) {
    let rows;
    try { rows = await loadMonth(key, month); } catch { unreadable.push(key); continue; }
    const name = idx[key]?.name || '';
    for (const e of rows) items.push({ ...e, key, agent: name });
    await yieldTurn();
  }
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const users = [...new Set(items.map((e) => e.user))].sort();
  if (user) items = items.filter((e) => e.user === user);
  if (result === 'problem') items = items.filter((e) => e.result);
  else if (result === 'denied' || result === 'fail' || result === 'error') items = items.filter((e) => e.result === result);
  if (q) { const t = String(q).toLowerCase(); items = items.filter((e) => edgeText(e).includes(t)); }
  const lim = Math.max(1, Math.min(1000, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  return { ok: true, total: items.length, items: items.slice(off, off + lim), users, unreadable };
}

/**
 * 보관 기간이 지난 달 파일 정리 — 중앙 작업 기록(audit.js pruneAuditArchive)과 같은 규칙: 엣지마다 한 번에 가장 오래된 한 달 ·
 * 그 엣지의 가장 최근 달은 지우지 않음 · 지운 일은 기록. 시계 의심은 **전 엣지 중 가장 최근 달** 기준(반증 L6 — 엣지별로 보면 120일 넘게
 * 보내지 않은 엣지의 옛 달이 영원히 남았다). 달은 수신 달이라 엣지 시계와 무관하다.
 */
export function pruneEdgeAudit(now = Date.now(), daysIn = AUDIT_RETENTION_DAYS) {
  const days = Math.max(AUDIT_RETENTION_MIN_DAYS, Number(daysIn) || AUDIT_RETENTION_MIN_DAYS);   // v3.111 A15: 하한 3년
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
