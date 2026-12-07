/**
 * cvp/cfgbak/store.js — CVP 설정 백업 저장소(v3.60). 파일: <dbDir|configDir>/cvp-cfgbak.db — 0600 · WAL(util/sqliteOpen) · dbLocation MIGRATABLE 등재.
 *
 *  - cfg_ver  : 가린 판(바뀐 판만). 본문은 gzip. 비밀 줄 지문(fps) · 지문 세대(key_gen) · 가림 규칙 판(mask_rev · mask_words) ·
 *               직전 판 대비 변경 수(add · del · sec · unk) · 바뀐 줄(delta — 변경 흐름 · 메일 요약) · 묶음 서명(sig).
 *               src_id = 엣지가 붙인 판 번호(중앙이 같은 판을 두 번 받지 않게). 로컬(엣지 · 중앙 직접) 판은 NULL.
 *  - cfg_state: 장비마다 한 줄(마지막 시도 · 성공 · 오류 · 최신 판 · 기준 판). dev_key '' 는 **CVP 단위 줄**(읽은 경로 · 경로 없음 사유).
 *               '키별 최신값' 을 GROUP BY + MAX 로 만들지 않으려고 최신 판을 여기에 둔다(루트 CLAUDE.md SQLite 규약).
 *  - 쓰기는 트랜잭션 하나 · 보존 정리는 청크(util/chunkedPrune) · 기준 판과 최신 판은 지우지 않는다.
 *  - 원문은 여기 오지 않는다(호출부가 가린 판만 넘긴다).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { config } from '../../config.js';
import { openSqlite, createLockRetry } from '../../util/sqliteOpen.js';
import { chunkedDelete } from '../../util/chunkedPrune.js';
import { createYielder } from '../../util/timeSlice.js';
import { capStr } from '../../util/capStr.js';
import { versionShaOf, textShaOf, diffLines, changedLinesOf, changeSigOf, changedKindsOf, remaskForCompare } from './core.js';

const gunzipAsync = promisify(zlib.gunzip);
export const LOCAL_AGENT = '';
export const DELTA_MAX = 200;
const lockRetry = createLockRetry();
const FILE = () => path.join(config.dbDir || config.configDir, 'cvp-cfgbak.db');
let _db = null;
let _opening = null;

async function open() {
  if (_db) return _db === 'unavailable' ? null : _db;
  if (lockRetry.blocked()) return null;
  if (_opening) return _opening;
  _opening = openInner().finally(() => { _opening = null; });
  return _opening;
}
async function openInner() {
  if (_db) return _db === 'unavailable' ? null : _db;
  let conn = null;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    conn = openSqlite(new DatabaseSync(FILE()));
    try { fs.chmodSync(FILE(), 0o600); } catch { /* best effort */ }
    conn.exec(`CREATE TABLE IF NOT EXISTS cfg_ver (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, dev_key TEXT NOT NULL, src_id INTEGER,
        seen_at INTEGER NOT NULL, checked_at INTEGER NOT NULL,
        sha TEXT NOT NULL, text_sha TEXT NOT NULL, lines INTEGER NOT NULL, body BLOB NOT NULL, fps TEXT,
        key_gen TEXT, mask_rev TEXT, mask_words TEXT,
        first INTEGER NOT NULL DEFAULT 0, rekey INTEGER NOT NULL DEFAULT 0,
        add_n INTEGER NOT NULL DEFAULT 0, del_n INTEGER NOT NULL DEFAULT 0, sec_n INTEGER NOT NULL DEFAULT 0, unk_n INTEGER NOT NULL DEFAULT 0, approx INTEGER NOT NULL DEFAULT 0,
        delta TEXT, sig TEXT, kinds TEXT, central_masked INTEGER NOT NULL DEFAULT 0, pushed INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS idx_cv_dev ON cfg_ver (agent, cvp_id, dev_key, id);
      CREATE INDEX IF NOT EXISTS idx_cv_seen ON cfg_ver (seen_at);
      CREATE INDEX IF NOT EXISTS idx_cv_push ON cfg_ver (pushed, id);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_cv_src ON cfg_ver (agent, cvp_id, dev_key, src_id) WHERE src_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS cfg_state (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, dev_key TEXT NOT NULL,
        hostname TEXT, last_try_at INTEGER, last_ok_at INTEGER, err_kind TEXT, err TEXT, path TEXT, fail_count INTEGER NOT NULL DEFAULT 0,
        latest_id INTEGER, base_id INTEGER, base_by TEXT, base_at INTEGER, base_note TEXT, pushed_at INTEGER,
        PRIMARY KEY (agent, cvp_id, dev_key));`);
    _db = { conn };
    return _db;
  } catch (e) {
    try { conn?.close(); } catch { /* */ }
    if (lockRetry.onError(e)) return null;
    console.warn(`[cvp-cfgbak] DB 를 열지 못했습니다: ${e.message}`);
    _db = 'unavailable';
    return null;
  }
}

const jparse = (s, d = null) => { if (s == null) return d; try { return JSON.parse(s); } catch { return d; } };
const tx = (conn, fn) => { conn.exec('BEGIN'); try { const r = fn(); conn.exec('COMMIT'); return r; } catch (e) { try { conn.exec('ROLLBACK'); } catch { /* */ } throw e; } };

function metaOf(r) {
  if (!r) return null;
  return {
    id: Number(r.id), agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, srcId: r.src_id == null ? null : Number(r.src_id),
    seenAt: Number(r.seen_at), checkedAt: Number(r.checked_at), lines: Number(r.lines), keyGen: r.key_gen || '', maskRev: r.mask_rev || '',
    first: r.first === 1, rekey: r.rekey === 1, add: Number(r.add_n), del: Number(r.del_n), sec: Number(r.sec_n), unk: Number(r.unk_n), approx: r.approx === 1,
    sig: r.sig || '', kinds: jparse(r.kinds, []), centralMasked: Number(r.central_masked || 0), demo: r.demo === 1,
  };
}
function fullOf(r) {
  const m = metaOf(r);
  let lines = [];
  try { lines = zlib.gunzipSync(r.body).toString('utf8').split('\n'); } catch { lines = []; }
  return { ...m, lines, fps: jparse(r.fps, {}) || {}, words: jparse(r.mask_words, []) || [] };
}

/** 판 하나(본문 포함) — 없으면 null. */
export async function getVersion(id) {
  const db = await open();
  if (!db) return { unavailable: true };
  const r = db.conn.prepare('SELECT * FROM cfg_ver WHERE id=?').get(Number(id));
  return r ? fullOf(r) : null;
}

/**
 * 가린 판을 넣는다(같으면 확인 시각만). 직전 판과 비교한 변경 수 · 바뀐 줄 · 묶음 서명을 함께 적는다.
 * @param {{agent:string,cvpId:string,key:string,hostname?:string, masked:{lines:string[],fps:object,keyGen:string,maskRev:string,words:string[]}, at:number, srcId?:number|null, centralMasked?:number, demo?:boolean, pushed?:boolean}} v
 * @returns {Promise<{ok:boolean, same?:boolean, id?:number, dup?:boolean, unavailable?:boolean}>}
 */
export async function addVersion(v) {
  const db = await open();
  if (!db) return { ok: false, unavailable: true };
  const { conn } = db;
  const agent = String(v.agent ?? ''); const cvpId = String(v.cvpId); const key = String(v.key);
  const m = v.masked;
  const sha = versionShaOf(m.lines, m.fps, m.keyGen);
  const at = Number(v.at) || Date.now();
  if (v.srcId != null) {
    const dup = conn.prepare('SELECT id, sha FROM cfg_ver WHERE agent=? AND cvp_id=? AND dev_key=? AND src_id=?').get(agent, cvpId, key, Number(v.srcId));
    if (dup && dup.sha === sha) return { ok: true, dup: true, id: Number(dup.id) };
    // 반증 C5: 같은 번호인데 글이 다르다 = 엣지 DB 를 새로 만들었다(재설치 — 번호가 1부터 다시 나간다). 옛 판의 번호를 떼고 새 판으로 받는다
    //   (예전에는 '이미 받음' 으로 답해 엣지가 새 판을 버렸고 중앙에는 옛 판이 '지금 확인함' 으로 남았다).
    if (dup) conn.prepare('UPDATE cfg_ver SET src_id=NULL WHERE id=?').run(dup.id);
  }
  const st = conn.prepare('SELECT latest_id FROM cfg_state WHERE agent=? AND cvp_id=? AND dev_key=?').get(agent, cvpId, key);
  const prevRow = st?.latest_id != null ? conn.prepare('SELECT * FROM cfg_ver WHERE id=?').get(Number(st.latest_id)) : null;
  const textSha = textShaOf(m.lines);
  // 반증 C12: 지문 키 없이 받은 판(엣지가 키를 아직 못 받음)은 글이 같으면 새 판이 아니다 — 비밀 줄 비교만 못 할 뿐 새 정보가 없다
  const keylessSame = prevRow && !m.keyGen && prevRow.text_sha === textSha;
  if (prevRow && (prevRow.sha === sha || keylessSame)) {
    tx(conn, () => {
      conn.prepare('UPDATE cfg_ver SET checked_at=MAX(checked_at, ?) WHERE id=?').run(at, prevRow.id);
      upsertStateRow(conn, agent, cvpId, key, { hostname: v.hostname, lastOkAt: at, lastTryAt: at, errKind: null, err: null, failCount: 0 });
    });
    return { ok: true, same: true, id: Number(prevRow.id) };
  }
  // 직전 판과 비교(규칙이 바뀌었으면 직전 판을 지금 규칙으로 다시 가린 뒤 — 새로 가려진 줄을 변경으로 세지 않게)
  let d = null; let rekey = false;
  if (prevRow) {
    let prev = fullOf(prevRow);
    if (prev.maskRev !== m.maskRev) prev = remaskForCompare(prev, m.words);
    d = diffLines(prev, { lines: m.lines, fps: m.fps, keyGen: m.keyGen }, { hunkLinesMax: 2000 });
    rekey = prevRow.text_sha === textSha && d.add === 0 && d.del === 0 && d.sec === 0;
  }
  const changed = d ? changedLinesOf(d, DELTA_MAX) : [];
  const body = zlib.gzipSync(Buffer.from(m.lines.join('\n'), 'utf8'));
  const id = tx(conn, () => {
    const r = conn.prepare(`INSERT INTO cfg_ver (agent,cvp_id,dev_key,src_id,seen_at,checked_at,sha,text_sha,lines,body,fps,key_gen,mask_rev,mask_words,first,rekey,add_n,del_n,sec_n,unk_n,approx,delta,sig,kinds,central_masked,pushed,demo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      agent, cvpId, key, v.srcId == null ? null : Number(v.srcId), at, at, sha, textSha, m.lines.length, body, JSON.stringify(m.fps || {}),
      m.keyGen || '', m.maskRev || '', JSON.stringify(m.words || []), prevRow ? 0 : 1, rekey ? 1 : 0,
      d?.add || 0, d?.del || 0, d?.sec || 0, d?.unk || 0, d?.approx ? 1 : 0,
      changed.length ? JSON.stringify(changed.map((c) => ({ s: c.s, t: capStr(c.t, 300), h: capStr(c.head, 200), k: c.kind }))) : null,
      changeSigOf(changed) || null, JSON.stringify(changedKindsOf(changed)), Number(v.centralMasked) || 0, v.pushed ? 1 : 0, v.demo ? 1 : 0);
    const nid = Number(r.lastInsertRowid);
    upsertStateRow(conn, agent, cvpId, key, { hostname: v.hostname, lastOkAt: at, lastTryAt: at, errKind: null, err: null, failCount: 0, latestId: nid });
    return nid;
  });
  return { ok: true, id };
}

function upsertStateRow(conn, agent, cvpId, key, s) {
  conn.prepare(`INSERT INTO cfg_state (agent,cvp_id,dev_key,hostname,last_try_at,last_ok_at,err_kind,err,path,fail_count,latest_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(agent,cvp_id,dev_key) DO UPDATE SET
      hostname=COALESCE(excluded.hostname, cfg_state.hostname),
      last_try_at=COALESCE(excluded.last_try_at, cfg_state.last_try_at),
      last_ok_at=COALESCE(excluded.last_ok_at, cfg_state.last_ok_at),
      err_kind=excluded.err_kind, err=excluded.err,
      path=COALESCE(excluded.path, cfg_state.path),
      fail_count=excluded.fail_count,
      latest_id=COALESCE(excluded.latest_id, cfg_state.latest_id)`).run(
    agent, cvpId, key, s.hostname == null ? null : capStr(s.hostname, 200), s.lastTryAt ?? null, s.lastOkAt ?? null,
    s.errKind == null ? null : capStr(s.errKind, 32), s.err == null ? null : capStr(s.err, 600), s.path == null ? null : capStr(s.path, 200),
    Number(s.failCount) || 0, s.latestId ?? null);
}

/** 실패 · CVP 단위 상태를 적는다(판은 건드리지 않는다). 실패면 fail_count 를 하나 올린다. */
export async function noteState(agent, cvpId, key, s) {
  const db = await open();
  if (!db) return { ok: false, unavailable: true };
  const { conn } = db;
  const cur = conn.prepare('SELECT fail_count FROM cfg_state WHERE agent=? AND cvp_id=? AND dev_key=?').get(String(agent ?? ''), String(cvpId), String(key ?? ''));
  const fail = s.errKind ? (Number(cur?.fail_count) || 0) + 1 : 0;
  tx(conn, () => upsertStateRow(conn, String(agent ?? ''), String(cvpId), String(key ?? ''), { ...s, failCount: s.failCount ?? fail }));
  return { ok: true };
}

/** 장비 · CVP 상태 + 최신 판 · 기준 판 메타(엣지 행 포함 — 소유 판정은 호출부). */
export async function listStates({ cvpId = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const where = cvpId ? 'WHERE s.cvp_id=?' : '';
  const rows = db.conn.prepare(`SELECT s.*, l.seen_at AS l_seen, l.checked_at AS l_checked, l.lines AS l_lines, l.first AS l_first, l.rekey AS l_rekey,
      l.add_n AS l_add, l.del_n AS l_del, l.sec_n AS l_sec, l.unk_n AS l_unk, l.key_gen AS l_gen, l.demo AS l_demo, l.central_masked AS l_cm,
      l.sha AS l_sha, b.seen_at AS b_seen, b.sha AS b_sha
    FROM cfg_state s LEFT JOIN cfg_ver l ON l.id = s.latest_id LEFT JOIN cfg_ver b ON b.id = s.base_id ${where} LIMIT 20000`).all(...(cvpId ? [cvpId] : []));
  return {
    rows: rows.map((r) => ({
      agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, hostname: r.hostname || '',
      lastTryAt: r.last_try_at == null ? null : Number(r.last_try_at), lastOkAt: r.last_ok_at == null ? null : Number(r.last_ok_at),
      errKind: r.err_kind || null, err: r.err || null, path: r.path || null, failCount: Number(r.fail_count || 0),
      latestId: r.latest_id == null ? null : Number(r.latest_id), baseId: r.base_id == null ? null : Number(r.base_id),
      baseBy: r.base_by || null, baseAt: r.base_at == null ? null : Number(r.base_at), baseNote: r.base_note || null, baseSeenAt: r.b_seen == null ? null : Number(r.b_seen), latestSha: r.l_sha || null, baseSha: r.b_sha || null,
      latest: r.latest_id == null || r.l_seen == null ? null : { seenAt: Number(r.l_seen), checkedAt: Number(r.l_checked), lines: Number(r.l_lines), first: r.l_first === 1, rekey: r.l_rekey === 1,
        add: Number(r.l_add), del: Number(r.l_del), sec: Number(r.l_sec), unk: Number(r.l_unk), keyGen: r.l_gen || '', demo: r.l_demo === 1, centralMasked: Number(r.l_cm || 0) },
    })),
  };
}

/** 장비 판 이력(메타 — 최신 먼저). */
export async function history(agent, cvpId, key, limit = 100) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const rows = db.conn.prepare(`SELECT id,agent,cvp_id,dev_key,src_id,seen_at,checked_at,lines,key_gen,mask_rev,first,rekey,add_n,del_n,sec_n,unk_n,approx,sig,kinds,central_masked,demo
    FROM cfg_ver WHERE agent=? AND cvp_id=? AND dev_key=? ORDER BY id DESC LIMIT ?`).all(String(agent ?? ''), String(cvpId), String(key), Math.max(1, Math.min(1000, limit)));
  const total = db.conn.prepare('SELECT COUNT(*) AS n FROM cfg_ver WHERE agent=? AND cvp_id=? AND dev_key=?').get(String(agent ?? ''), String(cvpId), String(key));
  const oldest = db.conn.prepare('SELECT MIN(seen_at) AS t FROM cfg_ver WHERE agent=? AND cvp_id=? AND dev_key=?').get(String(agent ?? ''), String(cvpId), String(key));
  return { rows: rows.map(metaOf), total: Number(total?.n || 0), oldestAt: oldest?.t == null ? null : Number(oldest.t) };
}

/** 판 직전 판(같은 장비) — 없으면 null. */
export async function previousOf(ver) {
  const db = await open();
  if (!db) return { unavailable: true };
  const r = db.conn.prepare('SELECT * FROM cfg_ver WHERE agent=? AND cvp_id=? AND dev_key=? AND id<? ORDER BY id DESC LIMIT 1').get(ver.agent, ver.cvpId, ver.key, ver.id);
  return r ? fullOf(r) : null;
}

/** 변경 흐름 — 기간 안의 '바뀐 판'(첫 판 · 키만 바뀐 판 제외) 메타 + 바뀐 줄. */
export async function changesSince(sinceMs, { limit = 5000 } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const rows = db.conn.prepare(`SELECT id,agent,cvp_id,dev_key,seen_at,add_n,del_n,sec_n,unk_n,approx,delta,sig,kinds,demo FROM cfg_ver
    WHERE seen_at>=? AND first=0 AND rekey=0 AND (add_n>0 OR del_n>0 OR sec_n>0) ORDER BY seen_at DESC LIMIT ?`).all(Number(sinceMs), Math.max(1, Math.min(20000, limit)));
  return { rows: rows.map((r) => ({ id: Number(r.id), agent: r.agent, cvpId: r.cvp_id, key: r.dev_key, seenAt: Number(r.seen_at), add: Number(r.add_n), del: Number(r.del_n), sec: Number(r.sec_n), unk: Number(r.unk_n), approx: r.approx === 1, delta: jparse(r.delta, []) || [], sig: r.sig || '', kinds: jparse(r.kinds, []) || [], demo: r.demo === 1 })), truncated: rows.length >= limit };
}

/** 최신 판 본문을 하나씩(찾기 — 시간 기준 양보). onEach(state, ver) 가 false 를 주면 멈춘다. */
export async function forEachLatest(filter, onEach) {
  const db = await open();
  if (!db) return { unavailable: true };
  const states = db.conn.prepare('SELECT agent,cvp_id,dev_key,hostname,latest_id,last_ok_at FROM cfg_state WHERE dev_key<>\'\' AND latest_id IS NOT NULL').all();
  const y = createYielder(15);
  let n = 0;
  for (const s of states) {
    const st = { agent: s.agent, cvpId: s.cvp_id, key: s.dev_key, hostname: s.hostname || '', latestId: Number(s.latest_id), lastOkAt: s.last_ok_at == null ? null : Number(s.last_ok_at) };
    if (filter && !filter(st)) continue;
    const r = db.conn.prepare('SELECT * FROM cfg_ver WHERE id=?').get(st.latestId);
    if (!r) continue;
    let lines = [];
    try { lines = (await gunzipAsync(r.body)).toString('utf8').split('\n'); } catch { lines = []; }
    n += 1;
    if (onEach(st, { ...metaOf(r), lines }) === false) break;
    await y();
  }
  return { scanned: n };
}

/** 기준 판 지정(그 장비의 판이어야 한다). */
export async function setBase(agent, cvpId, key, versionId, { by = '', note = '', at = Date.now() } = {}) {
  const db = await open();
  if (!db) return { ok: false, unavailable: true };
  const v = db.conn.prepare('SELECT id FROM cfg_ver WHERE id=? AND agent=? AND cvp_id=? AND dev_key=?').get(Number(versionId), String(agent ?? ''), String(cvpId), String(key));
  if (!v) return { ok: false, notFound: true };
  db.conn.prepare('UPDATE cfg_state SET base_id=?, base_by=?, base_at=?, base_note=? WHERE agent=? AND cvp_id=? AND dev_key=?')
    .run(Number(v.id), capStr(by, 64), at, capStr(note, 200) || null, String(agent ?? ''), String(cvpId), String(key));
  return { ok: true, id: Number(v.id) };
}

/**
 * 보존 정리 — 기간보다 오래된 판 · 장비당 상한을 넘는 판. 기준 판 · 최신 판은 남긴다. 청크 삭제.
 * @returns {Promise<{deleted:number}|{unavailable:true}>}
 */
export async function pruneVersions({ retentionDays, maxVersions, now = Date.now(), keepUnpushed = false } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  const { conn } = db;
  const cutoff = now - Math.max(1, Number(retentionDays) || 400) * 86_400_000;
  // 반증 E3: 엣지는 아직 중앙에 보내지 않은 로컬 판을 지우지 않는다(보존 · 상한 정리가 보내기 전에 지웠다)
  const keep = `id NOT IN (SELECT latest_id FROM cfg_state WHERE latest_id IS NOT NULL) AND id NOT IN (SELECT base_id FROM cfg_state WHERE base_id IS NOT NULL)${keepUnpushed ? " AND NOT (agent='' AND pushed=0)" : ''}`;
  let deleted = 0;
  const old = conn.prepare(`DELETE FROM cfg_ver WHERE rowid IN (SELECT rowid FROM cfg_ver WHERE seen_at<? AND ${keep} LIMIT ?)`);
  deleted += (await chunkedDelete(old, [cutoff], { chunk: 2000 })).deleted;
  // 장비당 상한 — 상한을 넘는 장비만 골라 오래된 것부터
  const max = Math.max(1, Number(maxVersions) || 60);
  const over = conn.prepare('SELECT agent,cvp_id,dev_key,COUNT(*) AS n FROM cfg_ver GROUP BY agent,cvp_id,dev_key HAVING COUNT(*)>?').all(max);
  const y = createYielder(15);
  for (const o of over) {
    const extra = Number(o.n) - max;
    if (extra <= 0) continue;
    const r = conn.prepare(`DELETE FROM cfg_ver WHERE id IN (SELECT id FROM cfg_ver WHERE agent=? AND cvp_id=? AND dev_key=? AND ${keep} ORDER BY id ASC LIMIT ?)`).run(o.agent, o.cvp_id, o.dev_key, extra);
    deleted += Number(r.changes || 0);
    await y();
  }
  return { deleted };
}

/* ── 엣지 → 중앙 전송 ─────────────────────────────────────────────────────── */

/** 아직 중앙이 받지 않은 로컬 판(엣지) — 오래된 것부터 · 바이트 상한. */
export async function unpushed({ maxBytes = 600 * 1024, maxRows = 200, cvpIds = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  // 반증 C6: 이 엣지 몫(등록부)인 CVP 의 판만 보낸다 — 위임에서 빠진 CVP 의 판을 중앙이 거절하는데도 2분마다 전량 다시 보냈다
  const ids = Array.isArray(cvpIds) ? cvpIds.map(String) : null;
  if (ids && !ids.length) return { rows: [], left: 0 };
  const where = ids ? ` AND cvp_id IN (${ids.map(() => '?').join(',')})` : '';
  const rows = db.conn.prepare(`SELECT * FROM cfg_ver WHERE agent='' AND pushed=0${where} ORDER BY id ASC LIMIT ?`).all(...(ids || []), maxRows);
  const out = []; let bytes = 0;
  for (const r of rows) {
    const b64 = Buffer.from(r.body).toString('base64');
    if (out.length && bytes + b64.length > maxBytes) break;
    bytes += b64.length;
    out.push({ srcId: Number(r.id), cvpId: r.cvp_id, key: r.dev_key, seenAt: Number(r.seen_at), checkedAt: Number(r.checked_at), bodyGz: b64, fps: jparse(r.fps, {}) || {}, keyGen: r.key_gen || '', maskRev: r.mask_rev || '', words: jparse(r.mask_words, []) || [] });
  }
  const left = db.conn.prepare(`SELECT COUNT(*) AS n FROM cfg_ver WHERE agent='' AND pushed=0${where}`).get(...(ids || []));
  return { rows: out, left: Math.max(0, Number(left?.n || 0) - out.length) };
}
export async function markPushed(ids) {
  const db = await open();
  if (!db || !ids?.length) return;
  const st = db.conn.prepare('UPDATE cfg_ver SET pushed=1 WHERE id=? AND agent=\'\'');
  tx(db.conn, () => { for (const id of ids) st.run(Number(id)); });
}
/** 로컬 상태 행(엣지 push 용 — 장비 · CVP 단위). */
export async function localStates() {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const rows = db.conn.prepare('SELECT s.*, l.checked_at AS l_checked, l.sha AS l_sha FROM cfg_state s LEFT JOIN cfg_ver l ON l.id=s.latest_id WHERE s.agent=\'\'').all();
  return { rows: rows.map((r) => ({ cvpId: r.cvp_id, key: r.dev_key, hostname: r.hostname || '', lastTryAt: r.last_try_at == null ? null : Number(r.last_try_at), lastOkAt: r.last_ok_at == null ? null : Number(r.last_ok_at),
    checkedAt: r.l_checked == null ? null : Number(r.l_checked), latestSha: r.l_sha || null, errKind: r.err_kind || null, err: r.err || null, path: r.path || null, failCount: Number(r.fail_count || 0) })) };
}
/** 엣지: 위임에서 빠진 CVP 의 로컬 판 · 상태를 지운다(반증 C6 — 남겨 두면 보낼 수 없는 판이 쌓인다). 명시한 CVP 만. */
export async function dropCvpRows(cvpIds) {
  const ids = (Array.isArray(cvpIds) ? cvpIds : []).map(String).filter(Boolean);
  if (!ids.length) return { removed: 0 };
  const db = await open();
  if (!db) return { unavailable: true };
  const ph = ids.map(() => '?').join(',');
  let removed = 0;
  tx(db.conn, () => {
    removed += Number(db.conn.prepare(`DELETE FROM cfg_ver WHERE agent='' AND cvp_id IN (${ph})`).run(...ids).changes || 0);
    db.conn.prepare(`DELETE FROM cfg_state WHERE agent='' AND cvp_id IN (${ph})`).run(...ids);
  });
  return { removed };
}
/** 엣지: 중앙이 받은 판은 장비마다 최근 keep 개만 남긴다(중앙이 보관소다). */
export async function pruneEdgePushed(keep = 3) {
  const db = await open();
  if (!db) return { unavailable: true };
  const devs = db.conn.prepare('SELECT cvp_id,dev_key,COUNT(*) AS n FROM cfg_ver WHERE agent=\'\' AND pushed=1 GROUP BY cvp_id,dev_key HAVING COUNT(*)>?').all(keep);
  let deleted = 0;
  for (const d of devs) {
    const r = db.conn.prepare(`DELETE FROM cfg_ver WHERE id IN (SELECT id FROM cfg_ver WHERE agent='' AND pushed=1 AND cvp_id=? AND dev_key=?
      AND id NOT IN (SELECT latest_id FROM cfg_state WHERE latest_id IS NOT NULL) ORDER BY id ASC LIMIT ?)`).run(d.cvp_id, d.dev_key, Number(d.n) - keep);
    deleted += Number(r.changes || 0);
  }
  return { deleted };
}

/** 중앙: 엣지가 보낸 장비 · CVP 상태(판 없는 갱신). 기준 판 칸은 건드리지 않는다. 최신 판 확인 시각(checkedAt)도 맞춘다. */
export async function importStates(agent, cvpId, rows) {
  const db = await open();
  if (!db) return { ok: false, unavailable: true };
  const { conn } = db;
  let n = 0;
  tx(conn, () => {
    for (const s of rows) {
      upsertStateRow(conn, String(agent), String(cvpId), String(s.key ?? ''), { hostname: s.hostname || null, lastTryAt: s.lastTryAt, lastOkAt: s.lastOkAt, errKind: s.errKind, err: s.err, path: s.path, failCount: s.failCount });
      // 반증 C5: 확인 시각은 **중앙 최신 판이 엣지 최신 판과 같은 글일 때만** 올린다(다른 판을 '지금 확인함' 으로 보이지 않게)
      if (s.checkedAt != null && s.key && s.latestSha) {
        conn.prepare('UPDATE cfg_ver SET checked_at=MAX(checked_at, ?) WHERE id=(SELECT latest_id FROM cfg_state WHERE agent=? AND cvp_id=? AND dev_key=?) AND sha=?').run(Number(s.checkedAt), String(agent), String(cvpId), String(s.key), String(s.latestSha));
      }
      n += 1;
    }
  });
  return { ok: true, n };
}

/** 통계(관리자 화면 — 판 수 · 바이트). */
export async function cfgDbStats() {
  const db = await open();
  if (!db) return { unavailable: true };
  // 집계 함수는 한 문장에 하나씩(루트 CLAUDE.md SQLite 규약)
  const n = db.conn.prepare('SELECT COUNT(*) AS n FROM cfg_ver').get();
  const b = db.conn.prepare('SELECT SUM(LENGTH(body)) AS b FROM cfg_ver').get();
  return { versions: Number(n?.n || 0), bytes: Number(b?.b || 0) };
}

export function _resetCfgStoreForTest() { try { if (_db && _db !== 'unavailable') _db.conn.close(); } catch { /* */ } _db = null; _opening = null; }
