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
 *   - 처음(커서 없음)에는 지금 파일 전체를 보낸다. 보관 파일(옛 달)은 엣지에 3년 남아 있으므로 첫 전송에 싣지 않는다.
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
import { classifyCentral404 } from './central404.js';
import { EDGE_AUDIT_MAX_LINES_PER_PUSH } from '../central/edgeAudit.js';   // 줄 수 상한은 중앙 값 하나(반증 L3)
import { agentHeaders, withAgentQuery } from './agentNameCarry.js';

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
  return { kind: 'ok', cursor: { h: c.h, w, at: typeof c.at === 'string' ? c.at.slice(0, 40) : '' } };
}
export function readCursor() { const st = readCursorState(); return st.kind === 'ok' ? st.cursor : null; }
function writeCursor(c) { atomicWriteFileSync(CURSOR_FILE(), JSON.stringify(c), { mode: 0o600 }); }

/**
 * 보낼 줄 목록(오래된 것 먼저). 순수에 가깝게 — 파일 읽기만 한다.
 * @param {{h:string,at:string}|null} cursor
 * @returns {Promise<{ lines:string[], from:'start'|'current'|'archive'|'time' }>}
 */
export async function pendingLines(cursor) {
  let cur = [];
  try { cur = completeLines(await fs.promises.readFile(AUDIT_FILE(), 'utf8')); } catch { cur = []; }
  if (!cursor) return { lines: cur, from: 'start' };
  const i0 = findCursor(cur, cursor);
  if (i0 >= 0) return { lines: cur.slice(i0 + 1), from: 'current' };
  // 지금 파일에 없다 — 보관 파일(옛 달)을 이어 붙여 찾는다. 먼저 커서 달 이후, 없으면 전부.
  const month = /^\d{4}-\d{2}/.test(cursor.at) ? cursor.at.slice(0, 7) : '';
  let names = [];
  try { names = (await fs.promises.readdir(ARCHIVE_DIR())).filter((n) => /^audit-\d{4}-\d{2}\.ndjson$/.test(n)).sort(); } catch { names = []; }
  const readArc = async (ns) => { let out = []; for (const n of ns) { try { out = out.concat(completeLines(await fs.promises.readFile(path.join(ARCHIVE_DIR(), n), 'utf8'))); } catch { /* 못 읽은 달은 건너뜀 */ } } return out; };
  const after = month ? names.filter((n) => n.slice(6, 13) >= month) : [];
  const arcAfter = await readArc(after);
  let all = arcAfter.concat(cur);
  let i = findCursor(all, cursor);
  if (i >= 0) return { lines: all.slice(i + 1), from: 'archive' };
  if (after.length < names.length) {
    const every = (await readArc(names)).concat(cur);
    i = findCursor(every, cursor);
    if (i >= 0) return { lines: every.slice(i + 1), from: 'archive' };
  }
  return { lines: all, from: 'lost' };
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

export async function pushAuditNow() {
  if (!config.agent.centralUrl) return { ok: false, reason: 'CENTRAL_URL 미설정' };
  if (!config.agent.centralToken) return { ok: false, reason: '중앙 토큰 미설정' };
  if (running) return { ok: false, reason: '이전 보내기 진행 중(겹침 방지)' };
  if (Date.now() < unsupportedUntil) return { ok: false, reason: '중앙이 이 기능을 지원하지 않습니다(백오프 중)' };
  running = true;
  const startedAt = Date.now();
  let sent = 0; let accepted = 0; let duplicate = 0; let rejected = 0; let maxLines = AUDIT_PUSH_MAX_LINES;
  let remaining = null;   // 실패 때 남은 줄 수(다시 읽지 않는다 — 반증 L2)
  try {
    const cst = readCursorState();
    if (cst.kind === 'read-error') throw Object.assign(new Error(`보내기 커서 파일(audit-push-cursor.json)을 읽지 못했습니다(${cst.code}) — 권한 · 디스크를 확인하세요. 덮어쓰지 않고 이번 주기를 건너뜁니다`), { status: 0 });
    let cursor = cst.kind === 'ok' ? cst.cursor : null;
    let { lines, from } = await pendingLines(cursor);
    remaining = lines.length;
    if (from === 'lost' && _logChange('lost', cursor?.h || '')) console.warn(`[audit-push] 마지막으로 보낸 작업 기록 줄을 엣지 파일에서 찾지 못했습니다(커서 잃음) — ${cursor?.at || '시각 모름'} 이후 보관 파일과 지금 파일 ${lines.length}줄을 겹치더라도 다시 보냅니다(중앙이 최근에 받은 줄은 버립니다)`);
    let batches = 0;
    // 커서 창(해시) — 이어 보낼 때는 지금 커서의 창이 첫 줄의 바로 앞 줄들이다. 처음 · 커서 잃음이면 앞 줄을 모르므로 비운다
    //   (모르는 앞 줄을 창에 넣으면 다음 주기에 커서를 못 찾아 '잃음' 이 되풀이된다).
    let win = (from === 'current' || from === 'archive') && cursor?.w ? cursor.w.slice() : [];
    while (lines.length && batches < MAX_BATCHES) {
      const batch = takeBatch(lines, maxLines);
      const res = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/audit-report`, config.agent.name), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...agentHeaders(config.agent.name), 'X-Central-Token': config.agent.centralToken },
        body: JSON.stringify({ v: 1, lines: batch, batchId: crypto.createHash('sha1').update(`${cursor?.h || ''}\n${batch.join('\n')}`).digest('hex'), ...(from === 'lost' ? { recover: true } : {}) }),
        timeoutMs: 30_000, retries: 1,
      });
      batches += 1;
      if (res.status === 404) {
        const c = await classifyCentral404(res);
        if (c.kind === 'no-endpoint') unsupportedUntil = Date.now() + 3_600_000;
        throw Object.assign(new Error(c.reason), { status: 404, kind: c.kind });
      }
      if (res.status === 413 && maxLines > 1) { maxLines = Math.max(1, Math.floor(batch.length / 2)); continue; }
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      if (!res.ok || !data?.ok) throw Object.assign(new Error(data?.reason || `HTTP ${res.status}`), { status: res.status });
      // 중앙이 상한으로 잘라 받았으면(truncated) 받은 만큼만 커서를 옮긴다(반증 L3 — 묶음 끝으로 옮기면 잘린 줄을 잃었다).
      const took = Math.max(0, batch.length - Math.max(0, Number(data.truncated) || 0));
      if (!took) throw Object.assign(new Error('중앙이 한 줄도 받지 않았습니다(줄 수 상한 불일치)'), { status: res.status });
      sent += took;
      accepted += Number(data.accepted) || 0; duplicate += Number(data.duplicate) || 0; rejected += Number(data.rejected) || 0;
      win = win.concat(lines.slice(0, took).map(lineHash)).slice(-CUR_WIN);
      cursor = { h: win[win.length - 1], w: win, at: lineAt(lines[took - 1]) };
      writeCursor(cursor);
      lines = lines.slice(took);
      remaining = lines.length;
    }
    last = { at: Date.now(), ms: Date.now() - startedAt, ok: true, status: 200, sent, accepted, duplicate, rejected, pending: lines.length, from, reason: '' };
    if (rejected && _logChange('rejected', String(rejected))) console.warn(`[audit-push] 중앙이 작업 기록 ${rejected}줄을 형식 오류로 받지 않았습니다(엣지 파일에는 남아 있습니다)`);
    return { ...last };
  } catch (e) {
    const pending = remaining;
    last = { at: Date.now(), ms: Date.now() - startedAt, ok: false, status: e?.status || 0, sent, accepted, duplicate, rejected, pending, reason: String(e?.message || e).slice(0, 300) };
    if (_logChange('push', `${last.status} ${last.reason}`)) console.warn(`[audit-push] 중앙으로 작업 기록을 보내지 못했습니다(남은 ${pending ?? '?'}줄은 엣지에 그대로 있고 다음 주기에 이어 보냅니다): ${last.status ? `HTTP ${last.status} — ` : ''}${last.reason}`);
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

export function _resetAuditPushForTest() { running = false; unsupportedUntil = 0; last = null; if (timer) { clearInterval(timer); timer = null; } }
