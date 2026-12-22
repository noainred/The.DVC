/**
 * rack/db.js — 랙 실장도 **원장**(중앙 한 곳 · 2026-11-20 사용자 결정 '원장 위치는 중앙에 한곳').
 *
 * 계층: 법인(`datacenter/store.js` 의 DataCenter — 법인 묶음) → 데이터센터(site · 물리) → 전산실(room) → 랙(rack, 줄 이름 포함) → 배치(place).
 *   법인 하나에 데이터센터가 여럿일 수 있다(루트 CLAUDE.md 2026-11-20 규칙). 구역(zone)은 1차에 두지 않는다 — 줄 이름으로 충분한지 운영 뒤에 본다.
 * 측정값(상태 · 온도 · 전력)은 여기에 넣지 않는다 — 화면을 그릴 때 수집 모듈에서 서비스 태그로 이어 읽는다(원장 = 사람이 정한 위치만).
 *
 * 동시 편집: 전산실마다 `rev`. 랙 · 배치를 바꾸는 쓰기는 요청의 rev 가 지금 값과 같을 때만 반영하고 rev 를 올린다 — 다르면 409(조용히 덮어쓰지 않는다).
 * 쓰기는 한 트랜잭션(동기). 변경 이력(rack_log)과 법인 판(rack_version)도 같은 트랜잭션에 적는다(반쪽 저장 없음).
 *   ⚠ 판 저장 때문에 쓰기 1건이 법인 원장 전체를 읽고 · 직렬화 · 압축한다 — 실측(점검 C28, 4 vCPU 컨테이너): 장비 1,500대 법인 약 15ms ·
 *   5,000대 약 40~80ms · 20,000대 약 140~240ms 동안 이벤트 루프를 잡는다. 사람이 하는 편집 빈도라 지금은 받아들이고, 대량 가져오기(엑셀 import)는
 *   한 트랜잭션에 판 하나로 만들 것(행마다 판을 만들지 말 것).
 * 파일: `RACK_DB` 또는 `<dbDir|configDir>/rack.db`, 권한 0600. 열기 규칙은 util/sqliteOpen.js(busy_timeout 먼저 · 잠금이면 래치하지 않고 다시 연다).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { config } from '../config.js';
import { openSqlite, createLockRetry, chmodDbFiles } from '../util/sqliteOpen.js';
import { inRetryWindow } from '../util/jsonFileRead.js';   // 11d: 재시도 간격 판정은 공용 하나(시계가 뒤로 가도 그 차만큼 늘지 않게 — 125회차 F2)
import { createYielder, nextLoopTurn } from '../util/timeSlice.js';
import { placementIssue, overflowOnResize, serialKeyOf, seenText, cleanText, LIMITS } from './layout.js';
import { tagKeyLength, TAG_KEY_MAX } from './textMask.js';
import { buildSnapshot, validateSnapshot, countsOf, diffSnapshots, VERSION_KEEP, capExceeded, restorableSnapshot, missingTypesSig } from './versions.js';

const lockRetry = createLockRetry();
const fileOf = () => process.env.RACK_DB || path.join(config.dbDir || config.configDir, 'rack.db');
const LOG_KEEP_PER_ROOM = 2000;   // 전산실마다 최근 이력만 남긴다(나머지는 쓰기 때 잘라 낸다 — 몇 행)

let _db = null;
let _opening = null;
let _initError = '';

export class RackError extends Error {
  constructor(status, reason, extra = {}) { super(reason); this.status = status; this.reason = reason; this.extra = extra; }
}
const fail = (status, reason, extra) => { throw new RackError(status, reason, extra); };
const newId = () => crypto.randomBytes(8).toString('hex');
/**
 * 이름의 두 눈 — 중복 · 이름 바꾸기 판정이 같이 쓴다.
 *  · `canonName` = 그 이름을 **지금 입력 정리**(`layout.js cleanText`)에 다시 넣으면 나오는 글. 화면은 받은 이름을 고치지 않고 그대로 보내므로,
 *    옛 판(정리가 지금보다 덜 지우던 3.33~3.41)에 저장된 이름도 '그대로 저장' 이면 이것이 보낸 이름과 같다.
 *  · `visName` = 눈에 보이는 글(보이지 않는 글자를 **지우고** 전각을 접은 글). 48회차 R48S-1 전에는 정리가 보이지 않는 글자를 공백으로 바꿔 'I<U+200B>W' 의 canon 이 'I W' 였다
 *    (화면에는 'IW') — 지금은 정리도 지우므로 둘 다 'IW'(탭 · 줄바꿈 꼴만 공백 한 칸).
 * 9회차 R9C-1(재현): 폭만 접어 비교해, 보이지 않는 글자가 든 옛 이름은 바꾸지 않고 저장해도 409 가 났고 그 옆에 눈으로 같은 이름('IW')이 새로 만들어졌다.
 */
const canonName = (v) => cleanText(String(v ?? ''), LIMITS.name);
// 10회차 R10L-2: 공백 종류(NBSP · 좁은 공백 · U+2000~200A)와 연속(두 칸)도 화면에서는 한 칸으로 보인다(HTML 이 접는다) — 눈의 글에서는 접는다.
// 50회차 R50S-1: 눈은 가림과 같은 `seenText`(빈 글리프 U+2800 · U+1D159 · U+16FE4 도 공백) — 그 전에 저장된 'R<U+2800>01' 이 있으면 새 'R 01' 은 쌍둥이(409).
const visName = (v) => seenText(String(v ?? '')).replace(/\s+/g, ' ').trim();
/**
 * 같은 이름이 이미 있는가 — 눈에 같은 이름(전각 · 반각 · 보이지 않는 글자 차이) 또는 다시 저장하면 같아질 이름이면 '있다'.
 * 대소문자는 예전처럼 가른다. `rows` = 같은 범위(법인 · 데이터센터 · 전산실 · 전체)의 { id, name }.
 * 6회차 정확성 D2: 새 입력은 저장 전에 접히는데 옛 값이 전각이면 'ＤＣ２' 옆에 'DC2' 가 생겼다.
 */
function nameTaken(rows, name, ignoreId = '') {
  const vis = visName(name); const canon = canonName(name);
  return (rows || []).some((r) => r && r.id !== ignoreId && (visName(r.name) === vis || canonName(r.name) === canon));
}
/**
 * 이름 바꾸기 판정 — 'same'(그대로 둔다 · 판 · 이력 없음) · 'taken'(409) · 'ok'. 데이터센터 · 전산실 · 랙이 같이 쓴다.
 * 7회차 C1: 이름 중복을 폭에 무관하게 보자, 전각 · 반각 쌍둥이('ＲＭ' · 'RM')가 이미 있는 옛 원장에서 **바꾸지 않은 이름**을 저장하면 409 가 났다.
 * 같은 글이면 그대로 · 정리만 다른 글(입력 정리가 접거나 지운 것 — 폭 · 보이지 않는 글자)이 쌍둥이와 부딪히면 그대로 둔다(정리하면 같은 이름이 둘이 된다) ·
 * 쌍둥이가 없으면 정리한 이름으로 바꾼다('Ｅ' → 'E') · 그 밖에 부딪히면 409. 9회차 R9C-1: 정리 차이를 폭만이 아니라 `canonName` · `visName` 으로.
 */
function renameVerdict(rows, curName, name, id) {
  if (name === curName) return 'same';
  if (!nameTaken(rows, name, id)) return 'ok';
  return canonName(curName) === canonName(name) || visName(curName) === visName(name) ? 'same' : 'taken';
}

export function rackDbError() { return _initError; }
/** 원장 파일 경로(주기 흡수가 '파일이 있을 때만' 돌려고 본다 — 열지 않는다). */
export const rackDbFile = () => fileOf();
/**
 * 시리얼 가림 재료가 있는 법인 전부 — 원장에 자료가 있는 법인(지운 법인 포함) ∪ 시리얼 기록만 남은 법인(랙 종류 이름을 가리는 데 쓴다).
 * 7회차 C3: 원장(rack_site)만 보면 데이터센터까지 다 지운 법인의 시리얼 기록이 빠져, 그 시리얼이 든 랙 종류 이름이 범위 계정에 원문으로 보였다.
 */
// 9회차 R9C-5 · P9-2(재현): 두 표를 UNION 하면 시리얼 기록 표(지우지 않는다 — 장비 교체만큼 는다)를 통째로 훑어(SCAN) 목록 요청마다 행 수에 비례해 멈췄다
//   (60만 행 43ms). 기록 표는 기본 키(corp_id, key)의 앞 칸으로 **법인 수만큼만 건너뛰어** 읽는다(재귀 CTE — 루트 CLAUDE.md '키별 값' 규약).
export const LEDGER_CORPS_SQL = `WITH RECURSIVE s(c) AS (
    SELECT (SELECT MIN(corp_id) FROM rack_serial_seen)
    UNION ALL SELECT (SELECT corp_id FROM rack_serial_seen WHERE corp_id > s.c ORDER BY corp_id LIMIT 1) FROM s WHERE s.c IS NOT NULL)
  SELECT corp_id AS c FROM rack_site UNION SELECT c FROM s WHERE c IS NOT NULL ORDER BY c`;
export async function ledgerCorpIds() {
  const db = await need();
  return db.prepare(LEDGER_CORPS_SQL).all().map((r) => r.c);
}

export async function openRackDb() {
  if (_db) return _db;
  if (lockRetry.blocked()) return null;
  if (_opening) return _opening;
  _opening = openInner().finally(() => { _opening = null; });
  return _opening;
}

async function openInner() {
  if (_db) return _db;
  let conn = null;
  const FILE = fileOf();
  try {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    conn = openSqlite(new DatabaseSync(FILE));
    try { fs.chmodSync(FILE, 0o600); chmodDbFiles(FILE); } catch { /* best effort */ }   // 0600(v2.503 S-5) — -wal/-shm 도 chmodDbFiles 가
    conn.exec(`
      CREATE TABLE IF NOT EXISTS rack_site (
        id TEXT PRIMARY KEY, corp_id TEXT NOT NULL, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_rack_site_corp ON rack_site(corp_id);
      CREATE TABLE IF NOT EXISTS rack_room (
        id TEXT PRIMARY KEY, site_id TEXT NOT NULL, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0,
        rev INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_rack_room_site ON rack_room(site_id);
      CREATE TABLE IF NOT EXISTS rack_type (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, height_u INTEGER NOT NULL, width_mm INTEGER, depth_mm INTEGER
      );
      CREATE TABLE IF NOT EXISTS rack_rack (
        id TEXT PRIMARY KEY, room_id TEXT NOT NULL, name TEXT NOT NULL, row_name TEXT NOT NULL DEFAULT '',
        type_id TEXT NOT NULL DEFAULT '', height_u INTEGER NOT NULL, role TEXT NOT NULL DEFAULT '',
        pdu_a INTEGER NOT NULL DEFAULT 0, pdu_b INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS ix_rack_rack_room ON rack_rack(room_id);
      CREATE TABLE IF NOT EXISTS rack_place (
        id TEXT PRIMARY KEY, rack_id TEXT NOT NULL, face TEXT NOT NULL, u_start INTEGER NOT NULL, u_size INTEGER NOT NULL,
        kind TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
        serial TEXT NOT NULL DEFAULT '', serial_key TEXT NOT NULL DEFAULT '', extra_serials TEXT NOT NULL DEFAULT '[]',
        note TEXT NOT NULL DEFAULT '', rated_w REAL, op_w REAL, weight_kg REAL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_rack_place_rack ON rack_place(rack_id);
      DROP INDEX IF EXISTS ix_rack_place_key;
      CREATE TABLE IF NOT EXISTS rack_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, user TEXT NOT NULL, corp_id TEXT NOT NULL,
        room_id TEXT NOT NULL DEFAULT '', action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS ix_rack_log_room ON rack_log(room_id, id);
      CREATE INDEX IF NOT EXISTS ix_rack_log_corp ON rack_log(corp_id);
      CREATE TABLE IF NOT EXISTS rack_version (
        id INTEGER PRIMARY KEY AUTOINCREMENT, corp_id TEXT NOT NULL, ts INTEGER NOT NULL, user TEXT NOT NULL,
        action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', counts TEXT NOT NULL DEFAULT '{}', data BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ix_rack_version_corp ON rack_version(corp_id, id);
      CREATE TABLE IF NOT EXISTS rack_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS rack_place_key (
        key TEXT NOT NULL, place_id TEXT NOT NULL, PRIMARY KEY (key, place_id)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS ix_rack_place_key_place ON rack_place_key(place_id);
      CREATE TABLE IF NOT EXISTS rack_serial_seen (
        corp_id TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (corp_id, key)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS rack_mask_seen (
        kind TEXT NOT NULL, key TEXT NOT NULL, first_seen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (kind, key)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS rack_demo (
        kind TEXT NOT NULL, id TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (kind, id)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS rack_room_floor (id TEXT PRIMARY KEY, rev INTEGER NOT NULL) WITHOUT ROWID;
    `);
    if (!conn.prepare('PRAGMA table_info(rack_mask_seen)').all().some((c) => c.name === 'first_seen')) conn.exec('ALTER TABLE rack_mask_seen ADD COLUMN first_seen INTEGER NOT NULL DEFAULT 0');
    // 19회차 반증 L19-1 · L19-2: 데모 표시는 '넣을 때의 내용 서명(sig)' 과 함께 — 지금 내용이 서명과 같을 때만 데모다(아래 '데모 시드' 머리말).
    if (!conn.prepare('PRAGMA table_info(rack_demo)').all().some((c) => c.name === 'sig')) conn.exec('ALTER TABLE rack_demo ADD COLUMN sig TEXT');
    try { demoSigUpgrade(conn); } catch (e) { console.warn('[rack-db] 데모 표시 서명을 채우지 못했습니다(서명이 빈 옛 장비 표시는 예전처럼 데모로 봅니다 — 다음에 열 때 다시):', e.message); }
    // 가림 재료의 메모리 사본(`_mat`)은 핸들을 다시 열어도 버리지 않는다 — 파일보다 앞선 값(아직 못 쓴 값)이 있을 수 있다. 대기 중인 값은 새 핸들로 쓴다.
    if (_matPend.h.size + _matPend.t.size) setImmediate(() => scheduleMaskFlush());
    // 이력 · 판 글(detail)은 장비 표시 이름으로 만든다 — 그 이름에 든 시리얼을 가리려면 그 행이 말하는 장비의 시리얼을 알아야 한다(1회차 점검: 원장에서 뺀 장비의
    //   시리얼은 '지금 원장' 에 없어 옛 글에서 가려지지 않았다). 행마다 tags(JSON 배열 — 응답에 싣지 않는다)를 둔다. NULL = 이 칸이 생기기 전의 행(알 수 없음).
    for (const t of ['rack_log', 'rack_version']) {
      if (!conn.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'tags')) conn.exec(`ALTER TABLE ${t} ADD COLUMN tags TEXT`);
    }
    // 19회차 S19-3: 화면 · 응답의 판 번호는 법인별 순번(seq)이다 — 표의 id(AUTOINCREMENT)는 전 법인 공용이라 번호가 뛴 만큼 다른 법인의 변경 수가 보였다.
    //   이 칸이 생기기 전의 판은 seq = id(옛 이력 글 '판 #id' 와 번호가 이어진다) · 새 판은 그 법인의 다음 번호(saveVersion).
    if (!conn.prepare('PRAGMA table_info(rack_version)').all().some((c) => c.name === 'seq')) conn.exec('ALTER TABLE rack_version ADD COLUMN seq INTEGER');
    //   20회차 R20L-2(재현): 채울 행이 없어도 UPDATE 는 쓰기 잠금을 잡는다 — 열 때마다(다른 프로세스가 쓰는 중이면 busy) · 채울 행이 있을 때만 쓴다.
    if (conn.prepare('SELECT 1 AS x FROM rack_version WHERE seq IS NULL LIMIT 1').get()) conn.exec('UPDATE rack_version SET seq = id WHERE seq IS NULL');
    conn.exec('CREATE INDEX IF NOT EXISTS ix_rack_version_seq ON rack_version(corp_id, seq);');
    dropRoomFrags();   // 새 핸들 — 앞 핸들에서 읽은 조각을 믿지 않는다
    // 시리얼 키 색인(rack_place_key)은 한 번만 채운다 — 이 표가 없던 원장(업그레이드 전)에서 올라온 경우.
    // 법인별 '한 번이라도 원장에 있었던 시리얼'(rack_serial_seen)은 한 번만 채운다 — 지금 원장 + 남아 있는 판(법인마다 최대 30개)의 시리얼.
    _seenReady = false; _seenRetryAt = 0; _seenFails = 0;
    try { if (metaGet(conn, SEEN_META) !== SEEN_VER) tx(conn, () => backfillSeen(conn)); _seenReady = true; } catch (e) { console.warn('[rack-db] 시리얼 기록(가림 재료)을 채우지 못했습니다(가림 재료를 읽을 때 다시 시도):', e.message); }
    clearDetailCache();   // 새 핸들 — 다른 원장의 같은 (법인, 판) 키가 섞이지 않게
    _keysReady = false; _keysRetryAt = 0;
    try { if (metaGet(conn, PLACE_KEYS_META) !== PLACE_KEYS_VER) tx(conn, () => rebuildPlaceKeys(conn)); _keysReady = true; } catch (e) { console.warn('[rack-db] 시리얼 키 색인을 만들지 못했습니다(다음 조회 · 쓰기에서 다시 시도):', e.message); }
    // 판 기능 이전에 쌓인 원장 — 판이 하나도 없는 법인은 지금 모습을 '기준 판' 으로 남긴다(첫 변경 전 상태로 되돌릴 수 있게).
    try {
      const corps = conn.prepare('SELECT DISTINCT corp_id AS c FROM rack_site').all().map((r) => r.c);
      const has = conn.prepare('SELECT id FROM rack_version WHERE corp_id = ? LIMIT 1');
      const need0 = corps.filter((c) => !has.get(c));
      if (need0.length) tx(conn, () => { for (const c of need0) saveVersion(conn, c, { user: 'system', action: 'version.baseline', detail: '판 기록 시작 시점의 원장' }); });
    } catch (e) { console.warn('[rack-db] 기준 판을 만들지 못했습니다:', e.message); }
    _db = conn;
    _ledgerHandle += 1;   // 새 핸들 — 옛 핸들의 번호로 만든 캐시(법인 시리얼 색인)를 믿지 않게
    _initError = '';
    return _db;
  } catch (e) {
    try { conn?.close(); } catch { /* 이미 닫힘 */ }
    if (lockRetry.onFail(e)) { console.warn(`[rack-db] ${lockRetry.note()}`); _initError = 'locked'; return null; }
    console.error('[rack-db] 랙 실장도 원장을 열 수 없습니다:', e.message);
    _initError = 'unavailable';
    return null;
  }
}

/** 테스트 전용 — 핸들을 닫고 다음 호출이 다시 열게 한다. */
export function _closeForTest() { try { _flushMaskForTest(); } catch { /* */ } try { _db?.close(); } catch { /* */ } _db = null; _ledgerHandle += 1; _initError = ''; dropRoomFrags(); _keysReady = false; _keysRetryAt = 0; _seenReady = false; _seenRetryAt = 0; _seenFails = 0; clearDetailCache(); }
/** 테스트 전용 — 색인 다시 채우기의 재시도 대기를 없앤다(대기 시간을 기다리지 않고 '다음 시도' 를 보려고). */
export function _keysRetryNowForTest() { _keysRetryAt = 0; }
/** 테스트 전용 — SQL 로 원장을 직접 고친 뒤(전산실 rev 를 올리지 않는 변경) 조각 캐시와 시리얼 키 색인을 원장에 맞춘다. */
export async function _resyncForTest() { const db = await need(); dropRoomFrags(); tx(db, () => rebuildPlaceKeys(db)); _keysReady = true; bumpLedger(null); }

async function need() {
  const db = await openRackDb();
  if (!db) fail(503, '랙 실장도 원장을 열 수 없습니다(잠금 또는 저장소 오류) — 잠시 뒤 다시 시도하세요.', { code: 'rackDbUnavailable' });
  return db;
}

/**
 * 한 트랜잭션. 그 안에서 새로 읽은 전산실 조각(판 재료)은 **COMMIT 이 끝난 뒤에만** 캐시에 넣는다 — ROLLBACK 된 내용이 (전산실, rev) 로 남으면
 * 다음 쓰기가 같은 rev 로 다른 내용을 만들 때 틀린 판이 저장된다(fn 은 동기라 _pending 이 다른 트랜잭션과 섞이지 않는다).
 */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  const prev = _pending; const mine = new Map(); _pending = mine;
  const keysReadyAtStart = _keysReady;
  try {
    const r = fn(); db.exec('COMMIT');
    _pending = prev;
    for (const f of mine.values()) putRoomFrag(f);
    return r;
  } catch (e) {
    _pending = prev;
    // 1회차 반증 B-3: 이 트랜잭션 안에서 색인을 다시 채웠는데(keysUsable — SAVEPOINT) 쓰기가 ROLLBACK 되면 채운 색인도 사라진다 — 준비 표식을 시작 때 값으로 되돌린다.
    _keysReady = keysReadyAtStart;
    try { db.exec('ROLLBACK'); } catch { /* */ }
    throw e;
  }
}

/**
 * 원장 쓰기 번호(12회차 X12-2 · 13회차 L13-1 법인별) — 원장(데이터센터 · 전산실 · 랙 종류 · 랙 · 장비 · 되돌리기)을 바꾸는 트랜잭션이 COMMIT 될 때마다 올린다
 * (COMMIT 과 같은 동기 덩어리 — 그 사이에 읽기가 끼지 않는다). 가림 재료 기록 · 키 색인 같은 파생 쓰기는 세지 않는다. 프로세스 메모리 값이라 비교는 이 프로세스 안에서만 한다
 * (`routes/api/rack.js stableRead` — 조회 계정의 읽기가 흡수 뒤 원장을 다 읽기 전에 끝난 쓰기를 보면 흡수부터 다시 한다).
 *  · **법인마다**(`_ledgerCorp`): 쓰기는 트랜잭션 안에서 바꾼 법인을 알린다(`touch`). 13회차 L13-1(재현): 번호가 원장 전체에 하나라 읽는 법인과 무관한 법인의 사람 속도 쓰기
 *    하나로 범위 조회 계정이 다시 읽었고(5만 대 법인 목록 p50 1.4 → 14초 · 503 3/5) — 전산실 · 판은 그 법인 번호만 본다.
 *  · `_ledgerAll` = 법인을 가리지 않는 쓰기(랙 종류 · 법인을 알리지 않은 쓰기 — 닫힌 쪽: 모두가 다시 읽는다) + 시리얼 기록을 다시 채움(법인 시리얼 재료가 쓰기 없이 바뀜).
 *  · `_ledgerHandle` = 원장 핸들(열기 · 닫기) — 다른 파일을 연 뒤에 옛 번호로 만든 캐시를 믿지 않게.
 */
let _ledgerAll = 0;
let _ledgerTotal = 0;
let _ledgerHandle = 0;
const _ledgerCorp = new Map();
function bumpLedger(corps) {
  _ledgerTotal += 1;
  if (!corps || !corps.size) { _ledgerAll += 1; return; }
  for (const c of corps) _ledgerCorp.set(c, (_ledgerCorp.get(c) || 0) + 1);
}
/** 지금 번호(표식) — `ledgerChanged(표식, 법인들)` 로 그 뒤의 쓰기를 본다. */
export function ledgerMark() { return { handle: _ledgerHandle, all: _ledgerAll, total: _ledgerTotal, corp: new Map(_ledgerCorp) }; }
/** 표식 뒤에 그 법인들(null = 모든 법인 · 종류)의 원장이 바뀌었는가. */
export function ledgerChanged(mark, corpIds = null) {
  if (!mark || mark.handle !== _ledgerHandle) return true;
  if (corpIds == null) return mark.total !== _ledgerTotal;
  if (mark.all !== _ledgerAll) return true;
  for (const c of corpIds) if ((mark.corp.get(String(c)) || 0) !== (_ledgerCorp.get(String(c)) || 0)) return true;
  return false;
}
/** 한 법인의 시리얼 재료 표(그 법인 원장 · 시리얼 기록이 바뀌면 달라진다) — 표식에서(`mark`) 또는 지금. 법인 시리얼 색인 캐시의 열쇠. */
export function ledgerCorpLabel(corpId, mark = null) {
  const m = mark || { handle: _ledgerHandle, all: _ledgerAll, corp: _ledgerCorp };
  return `${m.handle}.${m.all}.${m.corp.get(String(corpId)) || 0}`;
}
/** 모든 쓰기 수(시험 · 진단용 — 12회차 판의 `ledgerWriteNo` 와 같다). */
export const ledgerWriteNo = () => _ledgerTotal;
/**
 * 원장 쓰기 트랜잭션 — `fn(touch)` 는 바꾼 법인을 `touch(법인)` 으로 알린다(알리지 않으면 모든 법인 — 닫힌 쪽). COMMIT 뒤에만 번호를 올린다(ROLLBACK 이면 그대로).
 *   바뀐 행이 없으면(같은 이름 · 바꾸지 않은 저장 — `unchanged`) 올리지 않는다(14회차 R14L-3: 올리면 진행 중인 조회 계정 읽기가 다시 읽고 5만 대 법인 시리얼 색인을
 *   1~2초 들여 다시 만들었다). 판정은 트랜잭션 안 `total_changes()` 의 차 — `unchanged` 표지가 아니다(바꾸지 않은 저장도 기준 판 · 시리얼 기록을 넣을 수 있다).
 *   같은 값으로 고친 UPDATE 도 바뀐 행으로 센다(올리는 쪽 — 닫힌 쪽).
 */
const _totalChangesQ = new WeakMap();
function totalChanges(db) {
  let q = _totalChangesQ.get(db);
  if (!q) { q = db.prepare('SELECT total_changes() AS n'); _totalChangesQ.set(db, q); }
  return Number(q.get().n);
}
function ledgerTx(db, fn) {
  const corps = new Set();
  let changed = true;
  const r = tx(db, () => {
    const before = totalChanges(db);
    const out = fn((c) => { if (c) corps.add(String(c)); });
    changed = totalChanges(db) !== before;
    return out;
  });
  if (changed) bumpLedger(corps);
  return r;
}

const siteRow = (r) => r && ({ id: r.id, corpId: r.corp_id, name: r.name, sort: r.sort });
const roomRow = (r) => r && ({ id: r.id, siteId: r.site_id, name: r.name, sort: r.sort, rev: r.rev, updatedAt: r.updated_at });
const typeRow = (r) => r && ({ id: r.id, name: r.name, heightU: r.height_u, widthMm: r.width_mm ?? null, depthMm: r.depth_mm ?? null });
const rackRow = (r) => r && ({
  id: r.id, roomId: r.room_id, name: r.name, row: r.row_name, typeId: r.type_id, heightU: r.height_u, role: r.role,
  pduA: r.pdu_a, pduB: r.pdu_b, sort: r.sort,
});
function placeRow(r) {
  if (!r) return r;
  let extra = [];
  try { const v = JSON.parse(r.extra_serials || '[]'); if (Array.isArray(v)) extra = v.filter((x) => typeof x === 'string'); } catch { extra = []; }
  return {
    id: r.id, rackId: r.rack_id, face: r.face, uStart: r.u_start, uSize: r.u_size, kind: r.kind, label: r.label, model: r.model,
    // 연결 키는 저장된 칸(serial_key)이 아니라 지금 키 함수로 시리얼에서 만든다(7회차 C8 — 재현: 열 때 키 다시 만들기가 색인 쓰기에서 실패하면 같은 트랜잭션의 칸 고치기도
    //   되돌려져 옛 키가 남고, 전각만 있는 옛 시리얼의 연결이 끊기고 훑기 판정의 중복도 놓쳤다). 칸은 남겨 둔다(쓰기는 계속 맞춘다).
    serial: r.serial, serialKey: serialKeyOf(r.serial ?? ''), extraSerials: extra, note: r.note,
    ratedW: r.rated_w ?? null, opW: r.op_w ?? null, weightKg: r.weight_kg ?? null, updatedAt: r.updated_at,
  };
}

// ───────────────────────── 판(법인별 스냅샷 · 최근 VERSION_KEEP 개) ─────────────────────────

/** 한 법인 원장의 지금 모습(판 재료). 같은 트랜잭션 안에서 부른다. */
function corpRows(db, corpId) {
  const sites = db.prepare('SELECT * FROM rack_site WHERE corp_id = ?').all(corpId).map(siteRow);
  const rooms = db.prepare('SELECT m.* FROM rack_room m JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?').all(corpId).map(roomRow);
  const racks = db.prepare('SELECT r.* FROM rack_rack r JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?').all(corpId).map(rackRow);
  const places = db.prepare(`SELECT p.* FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id JOIN rack_room m ON m.id = r.room_id
    JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?`).all(corpId).map(placeRow);
  return { sites, rooms, racks, places };
}
/**
 * 전산실 조각 캐시(개선 1 — 2026-11-26 사용자 요청): 판 하나는 법인 원장 전체라 쓰기 1건마다 법인의 랙 · 장비를 전부 읽었다(장비 5,000대 법인 약 22ms).
 * 랙 · 장비를 바꾸는 쓰기는 반드시 그 전산실 rev 를 올리므로(roomWrite · 되돌리기), (전산실 id, rev) 가 같으면 그 전산실의 랙 · 장비 행은 같다 —
 * 바뀐 전산실만 다시 읽고 나머지는 앞에 읽은 행을 쓴다. 판 모양은 예전과 같은 `buildSnapshot` 하나가 만든다(행이 같으면 글자도 같다).
 *  · 캐시는 핸들 수명 — 열 때 · 닫을 때 비운다 · COMMIT 된 내용만 넣는다(tx) · 장비 수 합이 상한을 넘으면 오래된 전산실부터 버린다.
 *  · ⚠ 전산실 rev 를 올리지 않고 랙 · 장비를 바꾸는 코드를 만들지 말 것(이 캐시와 편집 화면의 충돌 판정이 함께 틀린다). 자기 점검: RACK_SELF_CHECK=1.
 */
const ROOM_FRAG = new Map();            // roomId → { roomId, rev, racks: rackRow[], places: placeRow[] }
const FRAG_MAX_PLACES = 200_000;        // 캐시에 두는 장비 행 수 상한(전 법인 합)
let _fragPlaces = 0;
let _pending = null;                    // 트랜잭션 안에서 새로 읽은 조각(roomId → 조각) — COMMIT 뒤에 캐시로
const SELF_CHECK = () => process.env.RACK_SELF_CHECK === '1';
function dropRoomFrags() { ROOM_FRAG.clear(); _fragPlaces = 0; }
function putRoomFrag(f) {
  const old = ROOM_FRAG.get(f.roomId);
  if (old) { _fragPlaces -= old.places.length; ROOM_FRAG.delete(f.roomId); }
  ROOM_FRAG.set(f.roomId, f); _fragPlaces += f.places.length;
  for (const [id, x] of ROOM_FRAG) {   // 오래 안 바뀐 전산실부터(넣은 순서)
    if (_fragPlaces <= FRAG_MAX_PLACES || id === f.roomId) break;
    ROOM_FRAG.delete(id); _fragPlaces -= x.places.length;
  }
}
function roomFrag(db, roomId, rev) {
  const hit = _pending?.get(roomId) || ROOM_FRAG.get(roomId);
  if (hit && hit.rev === rev) return hit;
  const f = {
    roomId, rev,
    racks: db.prepare('SELECT * FROM rack_rack WHERE room_id = ?').all(roomId).map(rackRow),
    places: db.prepare('SELECT p.* FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id WHERE r.room_id = ?').all(roomId).map(placeRow),
  };
  if (_pending) _pending.set(roomId, f); else putRoomFrag(f);   // 트랜잭션 밖(읽기 경로)에서 읽은 것은 이미 확정된 내용
  return f;
}
/** corpRows 와 같은 결과 — 바뀌지 않은 전산실은 조각 캐시에서. */
function corpRowsFast(db, corpId) {
  const sites = db.prepare('SELECT * FROM rack_site WHERE corp_id = ?').all(corpId).map(siteRow);
  const rooms = db.prepare('SELECT m.* FROM rack_room m JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?').all(corpId).map(roomRow);
  const racks = []; const places = [];
  for (const m of rooms) {
    const f = roomFrag(db, m.id, m.rev);
    for (const r of f.racks) racks.push(r);
    for (const p of f.places) places.push(p);
  }
  return { sites, rooms, racks, places };
}
/** 법인 원장의 지금 모습을 판으로. 자기 점검 모드면 캐시 없이 만든 판과 글자까지 대조한다(다르면 던진다 — 테스트가 켠다). */
function currentSnapshot(db, corpId) {
  const snap = buildSnapshot(corpId, corpRowsFast(db, corpId));
  if (SELF_CHECK() && JSON.stringify(snap) !== JSON.stringify(buildSnapshot(corpId, corpRows(db, corpId)))) {
    throw new Error('[rack-db] 자기 점검: 전산실 조각 캐시로 만든 판이 원장과 다릅니다');
  }
  return snap;
}
// gzip 1단계(개선 1): 판 30개 × 법인이라 크기보다 쓰기마다 걸리는 시간이 문제다 — 6단계 대비 압축 시간이 절반쯤이고 크기는 조금 는다(실측은 rack/CLAUDE.md).
const packSnap = (snap) => zlib.gzipSync(Buffer.from(JSON.stringify(snap)), { level: 1 });
/** 판 하나를 풀 때 허용하는 최대 크기(반증 L-1 — 압축 해제에는 예외 없이 maxOutputLength · docs/rules/security-api.md). 장비 50만 대 판도 이 안이다(추정). */
export const SNAP_MAX_BYTES = 256 * 1024 * 1024;
function unpackSnap(blob, corpId) {
  let raw;
  try { raw = zlib.gunzipSync(Buffer.from(blob), { maxOutputLength: SNAP_MAX_BYTES }); } catch (e) {
    console.warn(`[rack-db] 판을 풀지 못했습니다(${e?.code || '손상'}) — 법인 ${String(corpId).slice(0, 64)}`); return null;
  }
  let obj;
  try { obj = JSON.parse(raw.toString('utf8')); } catch { console.warn(`[rack-db] 판 JSON 을 읽지 못했습니다 — 법인 ${String(corpId).slice(0, 64)}`); return null; }
  const v = validateSnapshot(obj, corpId);
  if (!v) console.warn(`[rack-db] 판 모양이 맞지 않습니다(형식 · 참조 · 크기) — 법인 ${String(corpId).slice(0, 64)}`);
  return v;
}

/**
 * 반증 L-4: 판이 하나도 없는 법인이면 **변경 전** 지금 모습을 기준 판으로 남긴다 — 열 때 만든 기준 판이 실패했어도 첫 변경 전에 다시 만든다.
 * 쓰기 트랜잭션 안에서 변경보다 먼저 부른다(원장이 비어 있으면 남길 것이 없다).
 */
function ensureBaseline(db, corpId) {
  if (!corpId) return;
  if (db.prepare('SELECT id FROM rack_version WHERE corp_id = ? LIMIT 1').get(corpId)) return;
  if (!db.prepare('SELECT id FROM rack_site WHERE corp_id = ? LIMIT 1').get(corpId)) return;
  saveVersion(db, corpId, { user: 'system', action: 'version.baseline', detail: '판 기록 시작 시점의 원장' });
}

const metaGet = (db, k) => db.prepare('SELECT v FROM rack_meta WHERE k = ?').get(k)?.v ?? 0;
/**
 * 반증 L-2 · 19회차 S19-3: 전산실 rev 바닥값은 **전산실마다**(rack_room_floor — 지운 전산실의 rev) — 되살아난 전산실이 옛 rev 를 다시 받지 않게.
 *   예전에는 전역 바닥값 · 전 전산실 최댓값 + 1 이라 되돌리기 · 데모 넣기 뒤의 rev(조회 계정에도 실린다)로 다른 법인 전산실의 쓰기 수가 보였다.
 *   rack_meta.revFloor 는 업그레이드 전에 지운 전산실(행 없음)의 바닥값으로만 읽는다(더 쓰지 않는다 — 얼어 있다).
 */
/** 문장은 한 번만 준비한다(되돌리기는 전산실마다 부른다 — 반증 M-1 과 같은 이유). bump = 지우는 전산실의 rev 기억 · next = 되살리는 전산실의 새 rev(바닥값 + 1 — 행이 없으면 업그레이드 전 전역 바닥값). */
function roomFloors(db) {
  const up = db.prepare('INSERT INTO rack_room_floor (id, rev) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET rev = MAX(rev, excluded.rev)');
  const get = db.prepare('SELECT rev FROM rack_room_floor WHERE id = ?');
  const legacy = metaGet(db, 'revFloor');
  return {
    bump: (id, rev) => { if (id && Number.isInteger(rev)) up.run(String(id), rev); },
    next: (id) => { const row = get.get(String(id)); return (row ? row.rev : legacy) + 1; },
  };
}
/** 19회차 S19-3: 법인의 다음 판 순번 — 그 법인 판의 최댓값 · 기억해 둔 값(rack_meta 'vseq:법인' — 판을 다 지운 뒤에도 번호가 되돌아가지 않게) 중 큰 것 + 1. */
function nextVersionSeq(db, corpId) {
  const k = `vseq:${corpId}`;
  const seq = Math.max(metaGet(db, k), Number(db.prepare('SELECT MAX(seq) AS m FROM rack_version WHERE corp_id = ?').get(corpId)?.m) || 0) + 1;
  db.prepare('INSERT INTO rack_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, seq);
  return seq;
}

/**
 * 변경 직후 법인 원장을 판 하나로 남기고, 그 법인의 판을 최근 VERSION_KEEP 개로 자른다(같은 트랜잭션 — 변경과 판이 함께 저장되거나 함께 취소).
 * 오래된 판은 지운다(2026-11-20 사용자 선택 '지운다' — 감사 로그에는 남는다).
 */
const CAP_LABEL = { sites: '데이터센터', rooms: '전산실', racks: '랙', places: '장비' };
function saveVersion(db, corpId, { user, action, detail, tags = [] }) {
  const snap = currentSnapshot(db, corpId);
  // 점검 C8: 판으로 되살릴 수 없는 크기가 되는 변경은 받지 않는다(같은 트랜잭션이라 변경도 취소된다 — 판 검사와 같은 상한).
  const over = capExceeded(countsOf(snap));
  if (over) fail(409, `이 법인의 ${CAP_LABEL[over]} 수가 상한을 넘어 저장하지 않았습니다(판으로 되돌릴 수 있는 크기까지만).`, { code: 'corpCap' });
  db.prepare('INSERT INTO rack_version (corp_id,ts,user,action,detail,counts,data,tags,seq) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(corpId, Date.now(), String(user || '').slice(0, 64), action, String(detail || '').slice(0, 500), JSON.stringify(countsOf(snap)), packSnap(snap), tagsJson(tags), nextVersionSeq(db, corpId));
  const cut = db.prepare('SELECT id FROM rack_version WHERE corp_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?').get(corpId, VERSION_KEEP);
  if (cut) db.prepare('DELETE FROM rack_version WHERE corp_id = ? AND id <= ?').run(corpId, cut.id);
}

/** 행의 tags 칸에 넣을 글 — 그 글(detail)이 말하는 장비의 시리얼 원문(주 + 추가 · 중복 제거 · 상한). */
const tagsJson = (tags) => JSON.stringify([...new Set((tags || []).filter((t) => typeof t === 'string' && t))].slice(0, 64));
const serialsOf = (...ps) => ps.flatMap((p) => (p ? [p.serial, ...(p.extraSerials || [])] : [])).filter(Boolean);
export const LEGACY_DETAIL_HIDDEN = '(옛 기록 — 장비 이름은 이 계정에 보이지 않습니다)';
/** 행의 tags 칸 → 시리얼 원문 배열. NULL(이 칸이 생기기 전의 행) · 깨진 값은 **null**('어떤 시리얼이 들었는지 모른다' — 가림 함수가 통째로 가린다). */
function rowTags(v) {
  if (v == null) return null;
  try { const a = JSON.parse(v); return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : null; } catch { return null; }
}

function log(db, { user, corpId, roomId = '', action, detail = '', version = true, tags = [] }) {
  if (version && corpId) saveVersion(db, corpId, { user, action, detail, tags });
  db.prepare('INSERT INTO rack_log (ts,user,corp_id,room_id,action,detail,tags) VALUES (?,?,?,?,?,?,?)')
    .run(Date.now(), String(user || '').slice(0, 64), corpId, roomId, action, String(detail).slice(0, 500), tagsJson(tags));
  if (!roomId && corpId) {
    // 점검 C12: 전산실이 없는 이력(데이터센터 추가 · 이름 · 삭제, 전산실 삭제)도 법인마다 같은 수만 남긴다(예전엔 끝없이 쌓였다).
    const cut = db.prepare("SELECT id FROM rack_log WHERE room_id = '' AND corp_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?").get(corpId, LOG_KEEP_PER_ROOM);
    if (cut) db.prepare("DELETE FROM rack_log WHERE room_id = '' AND corp_id = ? AND id <= ?").run(corpId, cut.id);
  }
  if (roomId) {
    // 그 전산실의 오래된 이력 정리(몇 행) — 경계 id 를 먼저 구해 지운다(집계 함수 하나 · 같은 트랜잭션).
    const cut = db.prepare('SELECT id FROM rack_log WHERE room_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?').get(roomId, LOG_KEEP_PER_ROOM);
    if (cut) db.prepare('DELETE FROM rack_log WHERE room_id = ? AND id <= ?').run(roomId, cut.id);
  }
}

// ───────────────────────── 조회 ─────────────────────────

/** 법인들의 데이터센터 · 전산실 목록(+ 랙 · 배치 수). corpIds 가 null 이면 전체. */
export async function listTree(corpIds = null) {
  const db = await need();
  const sites = db.prepare('SELECT * FROM rack_site ORDER BY sort, name').all().map(siteRow)
    .filter((s) => !corpIds || corpIds.has(s.corpId));
  const siteIds = new Set(sites.map((s) => s.id));
  const rooms = db.prepare('SELECT * FROM rack_room ORDER BY sort, name').all().map(roomRow).filter((r) => siteIds.has(r.siteId));
  const rackCount = new Map(db.prepare('SELECT room_id AS k, COUNT(*) AS n FROM rack_rack GROUP BY room_id').all().map((r) => [r.k, r.n]));
  const placeCount = new Map(db.prepare('SELECT r.room_id AS k, COUNT(*) AS n FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id GROUP BY r.room_id').all().map((r) => [r.k, r.n]));
  return {
    sites,
    rooms: rooms.map((r) => ({ ...r, racks: rackCount.get(r.id) || 0, places: placeCount.get(r.id) || 0 })),
  };
}

/** 결정 D4: 데이터센터(사이트) 목록만 — vCenter ↔ 데이터센터 연결 화면용(전산실 · 랙 · 배치 수를 세지 않는다 · 반증 5). */
export async function listSites() {
  const db = await need();
  return db.prepare('SELECT id, corp_id, name FROM rack_site ORDER BY sort, name').all().map((r) => ({ id: String(r.id), corpId: String(r.corp_id), name: String(r.name || '') }));
}

export async function listTypes() {
  const db = await need();
  return db.prepare('SELECT * FROM rack_type ORDER BY height_u, name').all().map(typeRow);
}

/** 전산실 하나 — 소속(데이터센터 · 법인) · 랙 · 배치 · 최근 이력. 없으면 null. */
/**
 * @param {object} [o]
 * @param {(detail:string, tags:string[]|null, action:string)=>string} [o.maskRow] 비관리자 판본의 이력 글 가림(routes/api/rack.js textMaskOf.row) —
 *   행의 tags(그 글이 말하는 장비의 시리얼 원문 · 모르면 null)를 여기서 넘겨주고 **tags 자체는 돌려주지 않는다**.
 */
export async function getRoom(roomId, { logLimit = 100, maskRow = null } = {}) {
  const db = await need();
  const room = roomRow(db.prepare('SELECT * FROM rack_room WHERE id = ?').get(String(roomId || '')));
  if (!room) return null;
  const site = siteRow(db.prepare('SELECT * FROM rack_site WHERE id = ?').get(room.siteId));
  if (!site) return null;
  const racks = db.prepare('SELECT * FROM rack_rack WHERE room_id = ? ORDER BY sort, row_name, name').all(room.id).map(rackRow);
  const places = db.prepare('SELECT p.* FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id WHERE r.room_id = ? ORDER BY p.rack_id, p.u_start DESC').all(room.id).map(placeRow);
  // tags 는 가림에만 쓰고 돌려주지 않는다(시리얼 원문이다).
  const logs = db.prepare('SELECT ts, user, action, detail, tags FROM rack_log WHERE room_id = ? ORDER BY id DESC LIMIT ?').all(room.id, Math.max(1, Math.min(500, logLimit)))
    .map((r) => ({ ts: r.ts, user: r.user, action: r.action, detail: maskRow ? maskRow(r.detail, rowTags(r.tags), r.action) : r.detail }));
  return { room, site, racks, places, logs };
}

/** 소속 법인 찾기(쓰기 판정용) — 전산실 · 데이터센터 · 랙 · 배치 id 어느 것으로든. 없으면 null. */
export async function corpOf(kind, id) {
  const db = await need();
  const q = {
    site: 'SELECT s.corp_id AS c, NULL AS room FROM rack_site s WHERE s.id = ?',
    room: 'SELECT s.corp_id AS c, m.id AS room FROM rack_room m JOIN rack_site s ON s.id = m.site_id WHERE m.id = ?',
    rack: 'SELECT s.corp_id AS c, m.id AS room FROM rack_rack r JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE r.id = ?',
    place: 'SELECT s.corp_id AS c, m.id AS room FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE p.id = ?',
  }[kind];
  if (!q) return null;
  const r = db.prepare(q).get(String(id || ''));
  return r ? { corpId: r.c, roomId: r.room || '' } : null;
}

/** 한 법인 원장에 이미 놓인 시리얼 키(미배치 계산용). */
/** 그 법인의 시리얼 가림 재료 — 지금 원장의 시리얼 원문(주 + 추가) + 한 번이라도 원장에 있었던 시리얼의 비교 키. 시리얼을 가리는 판본의 글자 가림(textMask.js)에만 쓴다. 응답에 싣지 말 것. */
export async function corpSerials(corpId, { pause = null } = {}) {
  const db = await need();
  retrySeenWith(db);   // 열 때 시리얼 기록을 채우지 못했으면 때가 되었을 때 다시(원장을 읽기 **앞** — 같은 동기 덩어리)
  const out = [];
  const cid = String(corpId || '');
  const take = (r) => {
    if (r.s) out.push(r.s);
    try { for (const x of JSON.parse(r.x || '[]')) if (typeof x === 'string' && x) out.push(x); } catch { /* */ }
  };
  if (pause) {
    // 가림 집계처럼 긴 작업은 전산실마다 읽고 양보한다(7회차 P7-5: 장비 5만 대 법인을 한 문장으로 읽으면 CPU 0.1초 · 집계 최대 정지 0.28~0.50초).
    const q = db.prepare(`SELECT p.serial AS s, p.extra_serials AS x FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id
      WHERE r.room_id = ? AND (p.serial <> '' OR p.extra_serials <> '[]')`);
    for (const { id } of db.prepare('SELECT m.id AS id FROM rack_room m JOIN rack_site t ON t.id = m.site_id WHERE t.corp_id = ?').all(cid)) {
      for (const r of q.all(id)) take(r);
      await pause();
    }
  } else {
    for (const r of db.prepare(`SELECT p.serial AS s, p.extra_serials AS x FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id
      JOIN rack_room m ON m.id = r.room_id JOIN rack_site t ON t.id = m.site_id WHERE t.corp_id = ? AND (p.serial <> '' OR p.extra_serials <> '[]')`).all(cid)) take(r);
  }
  // + 한 번이라도 이 법인 원장에 있었던 시리얼의 비교 키(뺀 장비 · 나중에 넣은 시리얼의 옛 글까지 가리려고 — rack_serial_seen)
  if (!pause) {
    for (const r of db.prepare('SELECT key FROM rack_serial_seen WHERE corp_id = ?').all(cid)) out.push(r.key);
    return out;
  }
  const page = db.prepare(`SELECT key FROM rack_serial_seen WHERE corp_id = ? AND key > ? ORDER BY key LIMIT ${MASK_PAGE}`);
  for (let last = ''; ;) {
    const rows = page.all(cid, last);
    for (const r of rows) out.push(r.key);
    if (rows.length < MASK_PAGE) break;
    last = rows[rows.length - 1].key;
    await pause();
  }
  return out;
}

// ── 가림 재료 기록(2026-11-27 — 설계 docs/design/rack-mask-redesign J4 '재료는 줄지 않는다') ──
//   가림 재료(등록 서버의 관리 주소 · 서비스 태그)는 등록부에서 모은다. 엣지가 올린 서버 목록은 메모리에만 있어(`collector/remoteInventory.js`)
//   중앙을 다시 띄운 직후 · 수집 서버를 끈 뒤에는 비어 있고, 그동안 그 서버들의 주소 · 태그가 든 이름이 조회 계정에 원문으로 나갔다(반증 재현).
//   한 번이라도 본 재료를 원장 옆에 남기고(rack_mask_seen — kind 'h' 주소 · 't' 태그) 가림은 **이 기록** 으로 만든다(흡수한 '지금 값' 이 곧 기록에 든다).
//   지운 서버의 주소도 남는다(의도 — 가림이 풀리지 않게). 잘못 들어간 값은 전체 범위 관리자가 지운다(`maskForget` — 감사 · 6회차 반증 R1).
//   ⓐ 메모리 사본이 진실이고 파일은 뒤따른다 — 흡수는 사본에 바로 넣고(그 요청부터 가린다) 파일 쓰기는 응답 뒤에 모아서(`flushMask` · 잠금을 기다리지 않는다 ·
//      실패하면 30초부터 두 배씩 최대 `MASK_FLUSH_RETRY_MAX_MS`(2분) 뒤 다시 — 6회차 성능 3: 읽기 요청이 30초마다 3초씩 잠금을 기다렸다).
//      ⚠ 7회차 S7-4 · R7-1: 대기 값은 메모리에만 있다 — 포탈을 끌 때 `flushMaskOnExit` 가 잠금을 잠깐 기다려 쓴다(index.js 종료 훅). 그래도 끄는 순간까지
//      다른 프로세스가 원장 쓰기 잠금을 쥐고 있으면 그 값은 잃는다(경고로 남긴다) — 처음 판의 상한 16분은 원인이 사라진 뒤에도 그만큼 쓰지 않아 그 창을 넓혔다.
//   ⓑ 세대(`maskState().gen`): 사본이 바뀔 때만 오른다 — 가림 색인은 세대마다 한 번 만든다(`rack/material.js` · 6회차 성능 1: 요청마다 기록 전체로 색인을 다시 만들어
//      기록 20만에서 요청 하나가 3~17초였다).
//   ⓒ 닫힌 쪽 실패: 기록을 못 읽으면 던진다(`MaskUnavailable`) — 조회 계정 요청은 503(6회차 보안 2: 읽기 오류 하나로 가림이 조용히 풀렸다).
//   ⓓ 상한: 종류마다 기록 `MASK_SEEN_MAX`. 상한 뒤의 새 값과 너무 긴 주소(255자 초과)는 파일에 쓰지 않고 메모리(`over` · `MASK_OVER_MAX`)에만 둔다.
//      over 가 넘치면 **지금 등록부에 없는 값부터** 버린다 — 비우고, 그 흡수의 지금 값(이미 over 에 있던 것)을 되돌린 뒤 새 값을 넣는다(7회차 P7-1 · C4:
//      처음 판은 넣는 도중에 비워, 같은 흡수에서 먼저 지나간 지금 값이 그 세대 색인에서 빠지고 같은 값을 다시 흡수할 때마다 세대가 올랐다).
//      그래도 그 흡수의 지금 값을 다 담지 못하면 담지 못한 수를 알린다(`out.short`) — 조회 계정 요청은 503(닫힌 쪽 · 라우트 viewerOf).
//      비운 값(지금 등록부에 없는 값)은 같은 프로세스에서도 더는 가리지 않는다(메모리 상한의 대가 — 경고로 알린다 · 7회차 S7-3 정정: 예전 문서는 '그동안은 가린다' 라고 했다).
//      태그는 64자를 넘으면 재료가 아니다 — 글 속 찾기 색인(`textMask.js KEY_MAX`)에 들지 않아 가릴 수 없다(서비스 태그는 7자 · 7회차 C5).
//      255자 넘는 주소(등록부 상한은 2,048자 — 경로가 붙은 URL)는 파일에 남기지 않는다 — 메모리에서는 글 속에서도 가린다(`rack/material.js` 색인 상한 2,048).
//   값은 `rack/material.js` 가 정리해 넘긴 글 그대로. **응답에 싣지 말 것**(관리 화면 `maskSeenRows` 는 전체 범위 관리자만).
const MASK_SEEN_MAX = 200_000;
const MASK_OVER_MAX = 50_000;
const MASK_KEY_MAX = Object.freeze({ h: 255, t: 64 });
const MASK_FLUSH_CHUNK = 2000;                 // 파일 쓰기 한 번(한 트랜잭션)에 넣는 행 — 사이마다 양보
const MASK_FLUSH_RETRY_MAX_MS = 120_000;       // 실패 뒤 다시 쓰는 간격의 상한(30초 → 1분 → 2분)
const MASK_PAGE = 5000;                        // 기록을 읽는 조각
const MASK_KINDS = Object.freeze(['h', 't']);
export class MaskUnavailable extends Error {}
let _mat = null;                               // { h:Set, t:Set, over:{h:Set,t:Set} } — 이 프로세스의 사본(핸들을 다시 열어도 유지 — 파일보다 앞설 수 있다)
let _matGen = 0;
let _matLoading = null;
let _matLoadFailAt = 0;
const MAT_RETRY_MS = 5000;   // 가림 재료 기록을 못 읽은 뒤 다시 읽기까지(반증 11e S1 — 공용 inRetryWindow: 시계가 뒤로 가면 곧바로 다시 읽는다)
const _matPend = { h: new Map(), t: new Map() };   // 값 → 처음 본 시각(아직 파일에 쓰지 못한 것)
let _matFlushTimer = null;
let _matFlushFails = 0;
let _matCapWarned = false;
let _matOverWarnAt = 0;
let _matShortWarnAt = 0;
const _matLastShort = { h: 0, t: 0, at: 0 };   // 마지막 흡수에서 담지 못한 수(종류별 — 그 종류의 지금 값 전부를 본 흡수만) · 관리자 집계가 보인다(8회차 S8-2)
// 흡수(`maskAbsorb`) · 지우기(`maskForget`)의 **차례**는 `rack/material.js` 가 한 줄로 세운다(11회차 구조 재설계 — 등록부 읽기 → 모으기 → 대조 사이에 다른 흡수 · 지우기가
//   끼지 않는다). 10회차의 읽기 번호(낡은 목록 · 지운 값 표)는 그 끼어들기를 뒤에서 맞추려다 포화 503 을 건너뛰고(S11-1) · 돌아온 지금 값을 빼고(S11-2) ·
//   흡수마다 표를 찾았다(S11-3) — 끼어들기를 없앴으므로 걷어 냈다. 운영 경로는 `material.js` 의 `absorbFleet` · `forgetMaterial` 만 이 둘을 부른다(시험이 소스로 막는다).
// 기록을 조각으로 읽는 쿼리 — 행 값 비교라야 기본 키(kind, key)를 탄다(7회차 P7-3: `kind > ? OR (kind = ? AND key > ?)` 는 SCAN 이라 조각마다 처음부터 훑어 O(n²) —
//   기록 20만 × 2 에서 처음 읽기 CPU 1.6~1.8초 → 0.5초). `test/rackMaterialMut1127.test.js` 가 쿼리 계획을 고정한다.
const MASK_PAGE_SQL = `SELECT kind, key, first_seen FROM rack_mask_seen WHERE (kind, key) > (?, ?) ORDER BY kind, key LIMIT ${MASK_PAGE}`;
export const _maskPageSqlForTest = MASK_PAGE_SQL;
// 43회차 구조 재설계(R43L-1 — 42회차 수정이 만든 성능 회귀 · R43S-1 — 같은 수정의 시험 공백): 기록 목록(`maskSeenRows`)을 읽는 쪽이 **자기 커서**를 등록하고,
//   쓰기 조각(`writeMaskChunk`)은 **실제로 들어간 행** 가운데 커서가 이미 지나간 자리의 값만(`late`) · 기록 지우기(`maskForget`)는 커서가 지나간 자리의 키만(`forgot`) 그 읽기에 알린다.
//   커서 앞에 든 값은 파일에서 그대로 읽히고 · 커서 앞에서 지운 값은 읽히지 않는다. 그래서 42판의 '읽기 시작 때 대기 값 통째 복사 + 파일 키 전부의 Set + 끝 두 바퀴' 가 필요 없다
//   (대기 38만에서 동기 덩어리 2~4배 · 평상시 총 시간 1.5배 · 힙 +20MB — L 실측). 위치는 SQLite 가 이 표를 읽는 순서 그대로(종류 → 값 · BINARY = UTF-8 바이트 — `Buffer.compare`).
//   42판이 놓치던 '읽는 사이 새로 흡수돼 지나간 자리에 쓰인 값' 도 이제 든다 · 읽는 사이 지운 값은 그 응답에서도 빠진다.
const _seenReaders = new Set();
/** 그 읽기의 커서가 이 값의 자리를 이미 지났는가(커서 행 포함 — 파일에서 다시 읽히지 않는다). 다 읽은 읽기는 등록에서 빠진다(그 뒤로는 양보 없이 끝난다). */
function seenPassed(rd, k, v) {
  if (rd.done) return true;   // 다 읽은 커서(45회차 — 확정까지 등록이 남는다): 마지막 조각은 커서를 옮기지 않고 끝나므로, 끝 표시 없이는 그 자리의 쓰기 · 지우기를 놓쳤다
  if (k !== rd.lk) return k < rd.lk;   // 종류는 'h' · 't'(ASCII — 글자 비교가 바이트 비교와 같다) · 처음 커서('')는 어느 종류보다 앞
  return Buffer.compare(Buffer.from(v, 'utf8'), rd.lvBuf) <= 0;
}
export const _seenPassedForTest = (lk, lv, k, v) => seenPassed({ lk, lv, lvBuf: Buffer.from(lv, 'utf8') }, k, v);
export const _seenCursorsForTest = () => [..._seenReaders].map((rd) => ({ lk: rd.lk, lv: rd.lv, done: !!rd.done }));
/** 잘라 낸 부분 문자열이 원문(엣지가 보낸 큰 글)을 붙들지 않게 새 글로 만든다(6회차 성능 4 — V8 의 잘린 문자열은 원문을 쥔다). */
const ownStr = (s) => JSON.parse(JSON.stringify(s));

/** 기록을 메모리로 읽는다(조각마다 양보 · 진행 중인 읽기는 함께 기다린다). 실패하면 `MaskUnavailable`(5초 동안은 다시 읽지 않고 바로 던진다). */
async function maskLoad() {
  if (_mat) return _mat;
  if (_matLoading) return _matLoading;
  if (_matLoadFailAt && inRetryWindow(Date.now(), _matLoadFailAt + MAT_RETRY_MS, MAT_RETRY_MS)) throw new MaskUnavailable('가림 재료 기록을 읽지 못했습니다(잠시 뒤 다시 시도합니다).');
  _matLoading = (async () => {
    const db = await need();
    const m = { h: new Set(), t: new Set(), over: { h: new Set(), t: new Set() } };
    const pause = createYielder(15);
    try {
      const page = db.prepare(MASK_PAGE_SQL);
      let lk = ''; let lv = '';
      for (;;) {
        const rows = page.all(lk, lv);
        for (const r of rows) m[r.kind]?.add(r.key);
        if (rows.length < MASK_PAGE) break;
        lk = rows[rows.length - 1].kind; lv = rows[rows.length - 1].key;
        await pause();
      }
    } catch (e) {
      _matLoadFailAt = Date.now();
      console.warn('[rack-db] 가림 재료 기록을 읽지 못했습니다 — 조회 계정 요청은 503 으로 답합니다:', e.message);
      throw new MaskUnavailable('가림 재료 기록을 읽지 못했습니다.');
    }
    // 읽는 사이에 다른 길로 사본이 생겼으면(그럴 수 없지만) 합친다 · 아직 파일에 쓰지 못한 값도 사본에
    for (const k of MASK_KINDS) for (const v of _matPend[k].keys()) m[k].add(v);
    _mat = m; _matGen += 1;
    return m;
  })().finally(() => { _matLoading = null; });
  return _matLoading;
}

/** 지금 사본(세대 · 값). 값은 **같은 Set 을** 돌려준다 — 고치지 말 것(색인을 만드는 쪽은 배열로 베껴 쓴다). */
export async function maskState() {
  const m = await maskLoad();
  return { gen: _matGen, hosts: m.h, tags: m.t, overHosts: m.over.h, overTags: m.over.t };
}

/**
 * 지금 재료를 사본에 더한다(새 값만 · 그 요청부터 가린다) — 파일 쓰기는 응답 뒤로 미룬다. 돌려주는 값 = 세대.
 * @param {string[]} hosts  등록 주소(정리된 글)   @param {string[]} tags  서비스 태그(정리된 글)
 * @param {{ now?: number, out?: { short?: number, shortBy?: { h: number, t: number } },
 *          complete?: { h?: boolean, t?: boolean }, alive?: () => boolean }} [o]
 *   `out.short` = 이 흡수의 값 중 메모리 상한 때문에 담지 못한 수(0 이면 이 흡수의 값은 모두 가린다) · `out.shortBy` = 종류별.
 *   `complete[종류]` = 이 목록이 그 종류의 **지금 값 전부**인가(기본 true). 아니면(인벤토리 태그를 빼고 모은 흡수) 메모리 몫이 넘쳐도 그 종류의 값을 버리지 않는다
 *   — 목록에 없다고 '지금 등록부에 없는 값' 이 아니다(8회차 N8-3: 인벤토리 태그를 버렸다가 다음 흡수가 다시 넣어 세대가 한 번 더 올랐다).
 *   `alive()` = 이 흡수의 차례가 아직 유효한가(`rack/material.js` 차례 시한) — 거짓이면 아무것도 쓰지 않고 던진다(`MaskUnavailable`).
 */
export async function maskAbsorb(hosts = [], tags = [], { now = Date.now(), out = null, complete = null, alive = null } = {}) {
  const m = await maskLoad();
  // 시한을 넘겨 놓아 준 차례(`material.js` 의 차례 시한)는 늦게 깨어나도 쓰지 않는다 — 다음 차례가 이미 더 새 등록부로 대조했다
  if (alive && !alive()) throw new MaskUnavailable('가림 재료 흡수가 시한을 넘겨 결과를 버렸습니다.');
  const fullBy = { h: false, t: false };
  let changed = false;
  const shortBy = { h: 0, t: 0 };
  const lists = { h: hosts, t: tags };
  for (const k of MASK_KINDS) {
    const over = m.over[k];
    const inOver = new Set();   // 이 흡수의 값 중 이미 메모리에만 있던 것 — 지금 값이다(over 를 비울 때 되돌린다)
    const toOver = new Set();   // 이 흡수의 새 값 중 파일에 쓰지 않을 것
    const full = complete?.[k] !== false;   // 그 종류의 지금 값 전부인가(N8-3)
    fullBy[k] = full;
    for (const v0 of lists[k] || []) {
      if (typeof v0 !== 'string' || !v0 || m[k].has(v0)) continue;
      if (over.has(v0)) { inOver.add(v0); continue; }
      // 색인에 들지 않는 태그 — 재료가 아니다(ⓓ). 길이는 색인과 같은 눈(구분자를 뺀 비교 키)으로 잰다(8회차 N8-2: 원문 길이로 자르면 'A-B-C…' 처럼 키가 64자 안인 태그를 버렸다)
      if (k === 't' && tagKeyLength(v0) > TAG_KEY_MAX) continue;
      if (toOver.has(v0)) continue;
      const v = ownStr(v0);
      if (v.length > MASK_KEY_MAX[k] || m[k].size >= MASK_SEEN_MAX) {
        if (m[k].size >= MASK_SEEN_MAX && !_matCapWarned) {
          _matCapWarned = true;
          console.warn(`[rack-db] 가림 재료 기록이 상한(${MASK_SEEN_MAX})에 닿았습니다 — 새 값은 파일에 남기지 않고 메모리에만 둡니다(다시 띄우면 그 값은 지금 등록부에 있을 때만 가립니다). 가림 집계 화면에서 지금 등록부에 없는 기록을 정리하세요.`);
        }
        toOver.add(v);
      } else {
        m[k].add(v); _matPend[k].set(v, now); changed = true;
      }
    }
    if (!toOver.size) continue;
    // 메모리 상한 — 지금 등록부에 없는 값부터 버린다(넣기 전에 판정 — 넣는 도중에 비우면 먼저 지나간 지금 값을 잃는다 · 7회차 P7-1 · C4).
    //   버릴 값이 있을 때만 비운다(over 가 이미 지금 값뿐이면 비워도 자리가 나지 않는다 — 8회차 N8-1: 담지 못한 상태에서 요청마다 비우고 다시 채워 세대가 올랐다) ·
    //   목록이 그 종류의 지금 값 전부일 때만(N8-3).
    if (full && over.size + toOver.size > MASK_OVER_MAX && over.size > inOver.size) {
      const dropped = over.size - inOver.size;
      over.clear();
      for (const v of inOver) over.add(v);
      changed = true;
      if (Date.now() - _matOverWarnAt >= 10 * 60_000) {
        _matOverWarnAt = Date.now();
        console.warn(`[rack-db] 가림 재료의 메모리 몫(${MASK_OVER_MAX})이 넘쳐 지금 등록부에 없는 값 ${dropped}건을 버렸습니다 — 그 값이 든 이름은 이제 가리지 않습니다. 재료를 보내는 쪽(엣지 · 등록부)의 고장을 확인하고 가림 집계 화면에서 기록을 정리하세요(10분에 한 번 알립니다).`);
      }
    }
    for (const v of toOver) { if (over.size < MASK_OVER_MAX) { over.add(v); changed = true; } else shortBy[k] += 1; }
  }
  const short = shortBy.h + shortBy.t;
  if (out) { out.short = short; out.shortBy = shortBy; }
  for (const k of MASK_KINDS) if (fullBy[k]) { _matLastShort[k] = shortBy[k]; _matLastShort.at = now; }
  if (short && Date.now() - _matShortWarnAt >= 10 * 60_000) {
    _matShortWarnAt = Date.now();
    console.warn(`[rack-db] 가림 재료가 기록 상한과 메모리 몫을 모두 넘어 지금 값 ${short}건을 담지 못했습니다 — 조회 계정 요청은 503 으로 답합니다. 랙 실장도 '가림 집계' 화면에 재료를 보내는 곳(수집 서버 · 중앙 등록부)과 그곳만 보내는 값의 수가 나옵니다 — 그곳을 고치거나 끄세요(10분에 한 번 알립니다).`);
  }
  if (changed) { _matGen += 1; scheduleMaskFlush(); }
  return _matGen;
}

function scheduleMaskFlush(delayMs = 0) {
  if (_matFlushTimer) return;
  const t = delayMs > 0 ? setTimeout(flushMask, delayMs) : setImmediate(flushMask);
  if (delayMs > 0) t.unref?.();
  _matFlushTimer = t;
}
/** 대기 값 한 조각을 쓴다(동기 · 한 트랜잭션). `busyMs` 동안 잠금을 기다린다(0 = 기다리지 않는다). 쓰면 그 값을 대기에서 뺀다 · 실패하면 던진다. */
function writeMaskChunk(db, busyMs) {
  const batch = [];
  for (const k of MASK_KINDS) for (const [v, at] of _matPend[k]) { if (batch.length >= MASK_FLUSH_CHUNK) break; batch.push([k, v, at]); }
  let prevBusy = null;
  try { prevBusy = db.prepare('PRAGMA busy_timeout').get()?.timeout ?? null; } catch { prevBusy = null; }
  db.exec(`PRAGMA busy_timeout = ${Math.max(0, busyMs | 0)}`);
  const added = _seenReaders.size ? [] : null;   // 읽는 중인 기록 목록이 있을 때만 — 실제로 들어간 행(이미 있던 행은 그 읽기가 제자리에서 읽는다)
  try {
    tx(db, () => {
      const ins = db.prepare('INSERT OR IGNORE INTO rack_mask_seen (kind, key, first_seen) VALUES (?, ?, ?)');
      for (const [k, v, at] of batch) { const r = ins.run(k, v, at); if (added && r.changes) added.push([k, v, at]); }
    });
  } finally { if (prevBusy != null) { try { db.exec(`PRAGMA busy_timeout = ${Number(prevBusy) | 0}`); } catch { /* */ } } }
  for (const [k, v] of batch) _matPend[k].delete(v);
  // COMMIT 뒤에만(되돌린 쓰기는 알리지 않는다) — 커서가 지난 자리에 든 값만 그 읽기의 '늦게 든 값'
  if (added?.length) for (const rd of _seenReaders) for (const [k, v, at] of added) if (seenPassed(rd, k, v)) rd.late[k].set(v, at);
}
/** 아직 파일에 쓰지 못한 값을 쓴다(잠금을 기다리지 않는다 — 다른 연결이 잡고 있으면 바로 실패하고 나중에 다시). 동기 · 조각 하나. */
function flushMask() {
  _matFlushTimer = null;
  const db = _db;
  const total = _matPend.h.size + _matPend.t.size;
  if (!db || !total) return;
  try {
    writeMaskChunk(db, 0);
    if (_matFlushFails) console.warn(`[rack-db] 가림 재료를 다시 파일에 남기기 시작했습니다(${_matFlushFails}번 실패 뒤).`);
    _matFlushFails = 0;
    if (_matPend.h.size + _matPend.t.size) scheduleMaskFlush();   // 남은 조각은 다음 틱에
  } catch (e) {
    const wait = Math.min(MASK_FLUSH_RETRY_MAX_MS, KEYS_RETRY_MS * 2 ** Math.min(_matFlushFails, 8)); _matFlushFails += 1;
    // 실패가 이어지는 동안 알림은 처음 한 번과 그 뒤 30번마다(2분 간격이면 약 1시간) — 무음 실패도 도배도 아니게
    if (_matFlushFails === 1 || _matFlushFails % 30 === 0) {
      console.warn(`[rack-db] 가림 재료를 파일에 남기지 못했습니다(${total}건 대기 — 메모리에서는 가립니다 · 이 상태로 포탈을 끄면 대기 값을 잃습니다) — ${Math.round(wait / 1000)}초 뒤 다시 시도합니다(${_matFlushFails}번째):`, e.message);
    }
    scheduleMaskFlush(wait);
  }
}
/**
 * 포탈을 끌 때 한 번(index.js gracefulExit) — 대기 값을 모두 쓴다. 조각마다 잠금을 `busyMs` 까지 기다린다(종료 유예 안쪽).
 * 쓰지 못하면 잃는 건수를 경고로 남긴다(대기 값은 메모리에만 있다 — ⓐ). 돌려주는 값 = 남은 대기 수.
 */
export function flushMaskOnExit({ busyMs = 1500 } = {}) {
  if (_matFlushTimer) { clearTimeout(_matFlushTimer); clearImmediate(_matFlushTimer); _matFlushTimer = null; }
  const db = _db;
  let left = _matPend.h.size + _matPend.t.size;
  if (!left) return 0;
  if (!db) { console.warn(`[rack-db] 종료 — 원장이 닫혀 있어 가림 재료 대기 ${left}건을 파일에 남기지 못했습니다(다시 띄우면 지금 등록부에 있는 값만 가립니다).`); return left; }
  try {
    for (let i = 0; i < 1000 && left; i += 1) { writeMaskChunk(db, busyMs); left = _matPend.h.size + _matPend.t.size; }
  } catch (e) {
    left = _matPend.h.size + _matPend.t.size;
    console.warn(`[rack-db] 종료 — 가림 재료 대기 ${left}건을 파일에 남기지 못했습니다(다시 띄우면 지금 등록부에 있는 값만 가립니다):`, e.message);
  }
  return left;
}
/** 테스트 전용 — 대기 중인 기록을 지금 파일에 쓴다(다시 열기 전에). */
export function _flushMaskForTest() { if (_matFlushTimer) { clearTimeout(_matFlushTimer); clearImmediate(_matFlushTimer); _matFlushTimer = null; } for (let i = 0; i < 200 && _matPend.h.size + _matPend.t.size; i += 1) flushMask(); }
/**
 * 테스트 전용 — 프로세스를 다시 띄운 것처럼 메모리 사본을 버린다(파일의 기록만 남는다).
 * `flush: false` = 대기 값을 쓰지 않고 버린다(종료 훅 없이 죽은 프로세스 — 7회차 R7-1 ③: 늘 먼저 쓰는 흉내로는 대기 값 유실을 볼 수 없었다).
 */
export function _dropMaskMemoryForTest({ flush = true } = {}) {
  if (flush) _flushMaskForTest();
  else { if (_matFlushTimer) { clearTimeout(_matFlushTimer); clearImmediate(_matFlushTimer); _matFlushTimer = null; } for (const k of MASK_KINDS) _matPend[k].clear(); }
  _mat = null; _matLoadFailAt = 0; _matCapWarned = false; _matFlushFails = 0; _matOverWarnAt = 0; _matShortWarnAt = 0;
  _matLastShort.h = 0; _matLastShort.t = 0; _matLastShort.at = 0;
}

/**
 * 기록 수(메모리 사본 — 파일에 아직 쓰지 못한 값 포함) · 파일에 쓰지 못한 수 · 메모리에만 둔 수(`overflow` 합 · `overflowBy` 종류별 — 상한 `overMax` 는 **종류마다**).
 * 9회차 F4: 화면이 합을 종류별 상한과 견줘 주소 25,000 + 태그 20,000(각 50% · 40%)에도 '상한에 가깝다' 고 했다 — 종류별 수를 함께 싣는다.
 */
export async function maskSeenCounts() {
  return maskCountsOf(await maskLoad());
}
/**
 * 지금 기록 세대(동기) — 사본의 값은 세대가 같으면 바뀌지 않았다(흡수 · 지우기 · 다시 읽기는 바꾸면 세대를 올린다). 가림 집계가 재료를 다 센 뒤 그 사이에 바뀌지 않았는지 본다(64회차 R64S-1).
 */
export const maskGenNow = () => _matGen;
/**
 * 지금 세대와 기록 수를 한 덩어리로(동기 · 사본을 아직 읽지 않았으면 counts null) — 가림 집계가 흡수 **차례 끝 갈고리**(`absorbFleet` 의 `atEnd`)에서 부른다(64회차 R64S-1):
 *   그 차례 안에서는 기록 지우기 · 다른 흡수가 끼지 못하므로 그 흡수의 가림 색인(같은 차례에서 베낀 값)과 같은 순간의 세대 · 개수다. 값은 베끼지 않는다(최대 25만 × 2 — 베끼면 수십 ms 정지).
 */
export function maskCountsNow() {
  return { gen: _matGen, counts: _mat ? maskCountsOf(_mat) : null };
}
/** 사본 `m` 의 기록 수(위 `maskSeenCounts` 와 기록 관리 한 시점 `maskSeenSnap` 이 함께 쓴다 — 두 벌로 만들지 않는다). 동기. */
function maskCountsOf(m) {
  return { hosts: m.h.size, tags: m.t.size, pending: _matPend.h.size + _matPend.t.size, overflow: m.over.h.size + m.over.t.size,
    overflowBy: { h: m.over.h.size, t: m.over.t.size }, max: MASK_SEEN_MAX, overMax: MASK_OVER_MAX,
    short: { h: _matLastShort.h, t: _matLastShort.t, at: _matLastShort.at || null } };
}

/**
 * 관리 화면용 — 기록 행 전부(종류 · 값 · 처음 본 시각 · 아직 파일에 쓰지 못한 값은 `pending`). 조각마다 양보. **전체 범위 관리자 라우트만** 부른다.
 * 45회차 구조 재설계(R45L-1 · R45L-2 — 44회차 커밋 뒤 보완 `75666ee2` 가 만든 것 · L 재현): 읽기와 **한 시점 확정**을 나눈다.
 *   `maskSeenRead()` = 파일을 조각으로 다 읽고 **커서를 등록한 채로** 손잡이를 돌려준다(그 뒤의 쓰기 · 지우기도 `late` · `forgot` 으로 계속 받는다) ·
 *   `maskSeenSnap(손잡이)` = 동기 한 덩어리로 등록을 풀고 그 순간의 기록(파일 행 − 지운 값 + 늦게 든 값 + 대기 값)과 개수(`maskCountsOf` — 같은 순간의 사본)를 낸다 ·
 *   `maskSeenClose(손잡이)` = 등록만 푼다(실패 · 끝 경로 — 여러 번 불러도 된다). 기록 관리 라우트는 확정을 **흡수 차례 안**(`absorbFleet` 의 `atEnd`)에서 한다 —
 *   그 차례 안에서는 기록 지우기 · 다른 흡수가 끼지 못하므로, 기록 · 개수 · 지금 값(그 흡수가 읽은 등록부)이 한 시점이다.
 *   (75666ee2 는 기록을 다 읽고 등록을 푼 뒤 흡수 차례에 줄 섰다 — 줄에 먼저 선 지우기가 지운 값이 읽어 둔 행에 남아 후보로 나왔고(R45L-1) ·
 *   개수는 사본 적재를 기다리는 사이 먼저 깨어난 흡수가 넣은 값까지 셌다(R45L-2).)
 * 등록은 부르는 쪽이 **반드시** 푼다(`maskSeenSnap` 또는 `maskSeenClose` — 라우트는 `finally`) — 남으면 쓰기 · 지우기마다 이 손잡이에 쌓인다.
 */
export async function maskSeenRead() {
  const db = await need();
  const pause = createYielder(15);
  const rd = { lk: '', lv: '', lvBuf: Buffer.alloc(0), late: { h: new Map(), t: new Map() }, forgot: { h: new Set(), t: new Set() }, out: [], open: true };
  _seenReaders.add(rd);   // 첫 조각 읽기까지 양보가 없다(등록과 읽기 사이에 끼는 쓰기 없음)
  try {
    const page = db.prepare(MASK_PAGE_SQL);
    for (;;) {
      const rows = page.all(rd.lk, rd.lv);
      for (const r of rows) rd.out.push({ kind: r.kind, key: r.key, firstSeen: r.first_seen || null });
      if (rows.length < MASK_PAGE) break;
      const last = rows[rows.length - 1];
      rd.lk = last.kind; rd.lv = last.key; rd.lvBuf = Buffer.from(last.key, 'utf8');
      await pause();
    }
  } catch (e) {
    maskSeenClose(rd);
    // 44회차 R44S-1c(메인 재현 · 6회차 기록 관리 도입부터): 사본은 읽혀 있는데 표를 못 읽으면(손상 · 입출력 오류 · 표 없음) 서버 오류(500 '처리하지 못했습니다')로 나갔다 —
    //   사본 읽기(`maskLoad`)와 같이 '기록을 읽지 못함'(라우트 503 `maskUnavailable`)으로. 사본 · 다시 읽기 간격(`_matLoadFailAt`)은 건드리지 않는다(사본은 그대로 맞다).
    console.warn('[rack-db] 가림 재료 기록 목록을 읽지 못했습니다(기록 관리는 503):', e.message);
    throw new MaskUnavailable('가림 재료 기록 목록을 읽지 못했습니다.');
  }
  // 다 읽었다 — 커서를 끝으로(마지막 조각은 위 루프가 커서를 옮기지 않고 끝난다). 이 뒤의 쓰기는 모두 '지나간 자리'(늦게 든 값) · 지우기는 모두 '지운 값' 으로 이 손잡이에 쌓인다(같은 동기 덩어리 — 사이에 끼는 쓰기 없음)
  rd.done = true;
  return rd;
}
/**
 * 등록을 풀고 손잡이가 쥔 행 · 늦게 든 값 · 지운 값을 놓는다(확정하지 않음). 여러 번 불러도 된다.
 * 46회차 R46L-1(L 재현 · 메인 재현 · 45회차 `36701ca7` 부터): 닫기가 등록만 풀어, 차례 기다리기 시한(503)으로 끝난 기록 관리의 차례 끝 갈고리(`atEnd` — 손잡이를 쥔다)가
 *   줄에 남은 흡수 작업(`job.ends`)에 그 작업이 돌 때까지 남으면서 읽어 둔 행 전부를 붙들었다(기록 20만 · 503 세 번 → 힙 +70MB · 75666ee2 는 0).
 *   닫힌 손잡이는 쓰기 · 지우기가 더 건드리지 않고(등록에서 빠짐) · 확정은 닫힌 손잡이에 null 이므로 비워도 된다.
 */
export function maskSeenClose(rd) {
  if (!rd) return;
  _seenReaders.delete(rd);
  rd.open = false;
  rd.out = null; rd.late = null; rd.forgot = null; rd.lvBuf = null;
}
/**
 * 동기 한 덩어리 — 등록을 풀고 **지금 이 순간의** 기록 행 · 개수를 낸다(`{ rows, counts }`). 이미 닫힌 손잡이면 null(늦게 온 차례 끝 갈고리 — 라우트는 이미 끝났다).
 * 사본이 없으면(`_mat` — 흡수 차례 안에서는 늘 있다) 개수는 null(라우트가 503).
 */
export function maskSeenSnap(rd) {
  if (!rd?.open) return null;
  const { out, forgot: fg, late } = rd;   // 닫기가 손잡이를 비우기 전에 꺼낸다(같은 동기 덩어리 — 사이에 끼는 쓰기 · 지우기 없음)
  maskSeenClose(rd);
  const rows = fg.h.size || fg.t.size ? out.filter((r) => !fg[r.kind]?.has(r.key)) : out;
  // 늦게 든 값은 파일 행과도 대기 값과도 겹치지 않는다 — 커서가 지난 자리라 파일에서 다시 읽히지 않고 · 쓰일 때 대기에서 빠졌고 · 다시 대기가 되려면 지워져야 하는데
  //   지우기는 늦게 든 값에서 뺀다(커서가 지난 자리는 계속 지난 자리다)
  for (const k of MASK_KINDS) for (const [v, at] of late[k]) rows.push({ kind: k, key: v, firstSeen: at });
  // 대기 값은 파일에 없다(흡수는 사본에 없는 값만 대기에 넣고 · 사본은 파일 전부를 담는다 · 지우기는 셋에서 함께) — 파일 행과 겹치지 않는다
  for (const k of MASK_KINDS) for (const [v, at] of _matPend[k]) rows.push({ kind: k, key: v, firstSeen: at, pending: true });
  return { rows, counts: _mat ? maskCountsOf(_mat) : null };
}
/** 읽고 곧바로 확정(차례 밖 — 시험 · 같은 순간의 개수가 필요 없는 쪽). 결과 = 이 읽기가 끝난 때의 기록(위 43회차 재설계). */
export async function maskSeenRows() {
  return maskSeenSnap(await maskSeenRead()).rows;
}

/** 기록에서 지운다(전체 범위 관리자 · 감사는 라우트가). 사본 · 대기 · 파일에서 함께. 돌려주는 값 = 지운 수. 운영 경로는 차례 안에서만(`rack/material.js forgetMaterial`) · `alive` 는 `maskAbsorb` 와 같다. */
// 35회차 R35S-1: `counts`(선택 — { h, t })에 종류별로 **실제로 지운 수**를 더한다(감사가 요청 수가 아니라 지운 수를 적게 — 라우트 `mask.forget`).
export async function maskForget(items = [], { alive = null, counts = null } = {}) {
  const db = await need();
  const m = await maskLoad();
  if (alive && !alive()) throw new MaskUnavailable('가림 재료 기록 지우기가 시한을 넘겨 지우지 않았습니다.');
  const list = (items || []).filter((x) => x && MASK_KINDS.includes(x.kind) && typeof x.key === 'string' && x.key);
  let removed = 0;
  tx(db, () => {
    const del = db.prepare('DELETE FROM rack_mask_seen WHERE kind = ? AND key = ?');
    for (const { kind, key } of list) del.run(kind, key);
  });
  // 읽는 중인 기록 목록 — 커서가 지난 자리에서 지운 키는 그 읽기가 이미 담았을 수 있다(끝에서 뺀다) · 늦게 든 값에서도 뺀다(43회차 재설계)
  if (_seenReaders.size) for (const rd of _seenReaders) for (const { kind, key } of list) if (seenPassed(rd, kind, key)) { rd.forgot[kind].add(key); rd.late[kind].delete(key); }
  for (const { kind, key } of list) {
    const had = m[kind].delete(key) | m.over[kind].delete(key) | _matPend[kind].delete(key);
    if (had) { removed += 1; if (counts) counts[kind] = (counts[kind] || 0) + 1; }
  }
  if (removed) _matGen += 1;
  return removed;
}

// ── 원장 시리얼 기록 관리(33회차 R33S-1 — 재현 · 그 전부터) ──
//   `rack_serial_seen`(법인별 '한 번이라도 원장에 있었던 시리얼' — 시리얼을 못 보는 계정의 글 가림 재료 · 19회차 S19-2 부터 **전 법인** 색인)은 넣기만 하고 지울 길이 없었다:
//   한 법인 쓰기 계정이 시리얼 칸에 낱말('Database' · 'R740')을 적었다 고쳐도 그 값이 모든 법인 조회 계정의 랙 이름 · 모델 · 이력을 영구히 가렸다('PowerEdge •••') —
//   기록 관리(`maskForget`)는 주소 · 태그(rack_mask_seen)만 다뤘다(6회차 R1 '잘못 들어간 재료를 지울 길' 의 남은 틈). 지금 원장 어느 법인에도 없는 키만 지운다(지금 장비의
//   시리얼은 쓰기마다 다시 들어간다 — 지운 척하지 않게) · 판정과 지우기는 한 트랜잭션(장비 쓰기는 동기 트랜잭션이라 사이에 끼지 않는다) · 지운 법인의 원장 쓰기 번호를 올려
//   법인 시리얼 색인 캐시(열쇠 = 그 번호)와 진행 중인 조회 계정 읽기(`stableRead`)가 새로 읽게 한다. 기록을 아직 채우지 못했거나(다시 채우면 남은 판에서 되살아난다)
//   키 색인을 쓸 수 없으면 판정하지 않는다(`MaskUnavailable` — 라우트가 503).
const SERIAL_SEEN_CORPS_SQL = `WITH RECURSIVE s(c) AS (
    SELECT (SELECT MIN(corp_id) FROM rack_serial_seen)
    UNION ALL SELECT (SELECT corp_id FROM rack_serial_seen WHERE corp_id > s.c ORDER BY corp_id LIMIT 1) FROM s WHERE s.c IS NOT NULL)
  SELECT c FROM s WHERE c IS NOT NULL`;
const SERIAL_SEEN_PAGE = 2000;
function serialSeenUsable(db) {
  retrySeenWith(db);
  if (!_seenReady || !keysUsable(db, false)) throw new MaskUnavailable('원장 시리얼 기록 · 시리얼 키 색인을 아직 채우지 못했습니다.');
}
/** 원장 시리얼 기록을 판정할 수 있는가 — 못 하면 던진다(`MaskUnavailable`). 기록 지우기가 다른 기록을 지우기 **앞에** 본다(한쪽만 지우고 503 을 주지 않게). */
export async function serialSeenCheck() { serialSeenUsable(await need()); }
/**
 * 지금 원장 어느 법인에도 없는 시리얼 기록(지울 후보) — 키(비교 키 · 정리한 글)마다 그 키를 본 법인. 키 순 · `limit` 개. 쪽마다 양보한다(기록은 장비 교체만큼 는다).
 * **전체 범위 관리자 라우트만** 부른다(값이 시리얼이다).
 * @returns {Promise<{ total: number, staleTotal: number, stale: { kind: 's', key: string, corps: string[] }[] }>}
 */
export async function serialSeenStale({ limit = 1000 } = {}) {
  // 44회차 R44M-2(재현 · 33회차부터): 키마다 처음 읽을 때 '지금 원장에 있는가' 를 보고 쪽마다 양보했다 — 읽는 사이 장비에 들어간 시리얼(지금 값)이 후보로 남고 ·
  //   다른 관리자가 지운 기록이 유령으로 남았다(주소 · 태그 쪽은 42 · 43회차에 고친 꼴). 원장 쓰기 번호(장비 쓰기 · 되돌리기 · 데모 정리 · 시리얼 기록 지우기 ·
  //   다시 채우기가 모두 올린다 — 번호를 올리지 않는 쓰기 금지)가 읽는 동안 그대로였을 때만 그 읽기를 쓴다. 바뀌었으면 처음부터 다시(사람 속도 쓰기) ·
  //   SERIAL_SEEN_TRIES 번 모두 바뀌면 그 몫만 못 읽음(`MaskUnavailable` — 라우트가 serials.unavailable).
  for (let i = 0; i < SERIAL_SEEN_TRIES; i += 1) {
    const out = await serialSeenOnce(await need(), limit);
    if (out) return out;
  }
  throw new MaskUnavailable('원장이 읽는 동안 계속 바뀌어 원장 시리얼 기록을 한 시점으로 읽지 못했습니다.');
}
const SERIAL_SEEN_TRIES = 3;
/** 한 번 읽기 — 읽는 동안 원장 쓰기 번호가 바뀌었으면 null(마지막 쪽과 같은 동기 덩어리에서 본다). */
async function serialSeenOnce(db, limit) {
  serialSeenUsable(db);
  const mark = ledgerMark();   // 첫 쪽 읽기까지 양보가 없다
  const pause = createYielder(15);
  // 행 값 비교로 기본 키를 이어 읽는다 — `corp_id > ? OR (corp_id = ? AND key > ?)` 꼴은 SQLite 가 색인을 쓰지 못해 쪽마다 표를 통째로 훑었다
  //   (18만 행 실측: 쪽당 최대 13.8ms · 합 563ms → 행 값 비교 2.6ms · 111ms — `EXPLAIN QUERY PLAN` 이 SCAN → SEARCH USING PRIMARY KEY).
  const page = db.prepare(`SELECT corp_id AS c, key AS k FROM rack_serial_seen WHERE (corp_id, key) > (?, ?) ORDER BY corp_id, key LIMIT ${SERIAL_SEEN_PAGE}`);
  const cur = db.prepare('SELECT 1 AS x FROM rack_place_key WHERE key = ? LIMIT 1');
  const keys = new Map();   // key → { current, corps:Set }
  for (let lc = '', lk = ''; ;) {
    const rows = page.all(lc, lk);
    for (const { c, k } of rows) {
      let e = keys.get(k);
      if (!e) { e = { current: !!cur.get(k), corps: new Set() }; keys.set(k, e); }
      e.corps.add(c);
    }
    if (rows.length < SERIAL_SEEN_PAGE) break;
    lc = rows[rows.length - 1].c; lk = rows[rows.length - 1].k;
    await pause();
  }
  if (ledgerChanged(mark)) return null;   // 여기부터 끝까지 양보 없음(한 시점)
  const stale = [];
  for (const [k, e] of keys) if (!e.current) stale.push(k);
  stale.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { total: keys.size, staleTotal: stale.length, stale: stale.slice(0, Math.max(0, limit)).map((k) => ({ kind: 's', key: k, corps: [...keys.get(k).corps].sort() })) };
}
let _serialForgetFault = null;
/** 시험용 — 다음 `serialSeenForget` 한 번이 이 오류로 던진다(33회차 — 주소 · 태그를 지운 뒤 멈춘 갈래). */
export function _faultSerialForgetOnceForTest(e) { _serialForgetFault = e; }
/**
 * 시리얼 기록에서 지운다(전체 범위 관리자 라우트만 — 권한 · 감사는 라우트). 지금 원장 어느 법인에든 있는 키는 건너뛴다.
 * `alive`(선택)는 `maskForget` 과 같다 — 지우기 직전에 보고 거짓이면 지우지 않고 던진다(42회차 R42L-1 — 재료 차례가 시한을 넘어 놓인 뒤 지웠다).
 * @param {string[]} keys 비교 키(`serialSeenStale` 의 key)
 * @returns {Promise<{ removed: number, skippedCurrent: number }>}
 */
export async function serialSeenForget(keys = [], { alive = null } = {}) {
  const db = await need();
  if (_serialForgetFault) { const e = _serialForgetFault; _serialForgetFault = null; throw e; }
  serialSeenUsable(db);
  const list = [...new Set((keys || []).filter((k) => typeof k === 'string' && k))];
  const corps = new Set(); let removed = 0; let skippedCurrent = 0;
  if (!list.length) return { removed, skippedCurrent };
  if (alive && !alive()) throw new MaskUnavailable('원장 시리얼 기록 지우기가 시한을 넘겨 지우지 않았습니다.');
  tx(db, () => {
    const cur = db.prepare('SELECT 1 AS x FROM rack_place_key WHERE key = ? LIMIT 1');
    const del = db.prepare('DELETE FROM rack_serial_seen WHERE corp_id = ? AND key = ?');
    const corpIds = db.prepare(SERIAL_SEEN_CORPS_SQL).all().map((r) => r.c);   // 법인 수만큼 건너뛰어 읽는다(기록 표를 키로 훑지 않는다 — 키 단독 색인이 없다)
    for (const k of list) {
      if (cur.get(k)) { skippedCurrent += 1; continue; }
      let hit = false;
      for (const c of corpIds) if (Number(del.run(c, k).changes) > 0) { corps.add(c); hit = true; }
      if (hit) removed += 1;
    }
  });
  if (corps.size) bumpLedger(corps);   // COMMIT 과 같은 동기 덩어리 — 법인 시리얼 색인 캐시 열쇠 · 진행 중인 읽기의 표식
  return { removed, skippedCurrent };
}

/**
 * 그 법인 원장의 자유 글(가림 집계용 — `routes/api/rack.js` 의 관리자 전용 집계만 쓴다 · 응답에 그대로 싣는 곳은 그 라우트뿐).
 * 조회 계정에 보이는 칸(표시 이름 · 모델 · 랙의 이름 · 줄 · 용도 · 전산실 · 데이터센터 이름)을 칸 이름 · 위치 · 그 장비의 시리얼과 함께. 메모는 건수만.
 */
export async function corpTexts(corpId, { pause = null } = {}) {
  const db = await need();
  const cid = String(corpId || '');
  const sites = db.prepare('SELECT * FROM rack_site WHERE corp_id = ?').all(cid).map(siteRow);
  const rooms = db.prepare('SELECT m.* FROM rack_room m JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?').all(cid).map(roomRow);
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const texts = [];
  const push = (field, text, where, own = []) => { if (typeof text === 'string' && text) texts.push({ field, text, where, own }); };
  for (const s of sites) push('siteName', s.name, s.name);
  let notes = 0; let placeN = 0; let rackN = 0;
  const qRacks = db.prepare('SELECT * FROM rack_rack WHERE room_id = ?');
  const qPlaces = db.prepare('SELECT p.* FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id WHERE r.room_id = ?');
  // 전산실마다 읽고 양보한다(6회차 성능 5: 법인 하나를 통째로 읽으면 장비 5만 대 법인에서 0.4초 · 집계 전체 최대 정지 1초 넘음).
  for (const r of rooms) {
    const roomWhere = `${siteName.get(r.siteId) || ''} › ${r.name}`;
    push('roomName', r.name, roomWhere);
    const racks = qRacks.all(r.id).map(rackRow);
    const rackWhere = new Map(racks.map((k) => [k.id, `${roomWhere} › ${k.name}`]));
    for (const k of racks) { const w = rackWhere.get(k.id); push('rackName', k.name, w); push('rackRow', k.row, w); push('rackRole', k.role, w); }
    rackN += racks.length;
    for (const p of qPlaces.all(r.id).map(placeRow)) {
      const w = `${rackWhere.get(p.rackId) || ''} U${p.uStart}`;
      const own = [p.serial, ...(p.extraSerials || [])].filter(Boolean);
      push('label', p.label, w, own); push('model', p.model, w, own);
      if (p.note) notes += 1;
      placeN += 1;
    }
    if (pause) await pause();
  }
  return { texts, notes, places: placeN, racks: rackN };
}

export async function placedSerialKeys(corpId) {
  return (await placedSerialIndex(corpId, { partners: false })).keys;
}
/**
 * 이 법인 원장에 놓인 시리얼 키와 겹침(순수 판정은 같은 함수 — 색인 · 원장 훑기 공용 · 자기 점검 `RACK_SELF_CHECK=1` 이 둘을 대조한다):
 *  · `keys` — 놓인 키 전부(주 시리얼 + 추가 시리얼)
 *  · `serverDups` — **서버 장비 둘 이상의 주 시리얼** 키(둘 다 같은 등록 서버에 이어진다 — 어느 쪽이 맞는지 알 수 없다 · 반증 F7) → 라우트가 `linkState: 'dup'`(잇지 않는다)
 *  · `sharedWith` — 장비 id → 키를 함께 가진 다른 장비 id 들(종류 · 주/추가 무관) → 관리자 판본에 상대 위치(`serialDupWith`)
 * 9회차 R9C-3(재현): 새 쓰기는 같은 시리얼을 막지만(`serialClash`) 키 함수가 폭 · 보이지 않는 글자에 무관해지기 **전에** 저장된 쌍둥이는 다시 만든 키가 같아져 모두 같은 서버에
 *   '연결됨' 으로 보였다. 10회차 R10L-1(재현): 9회차는 겹친 키를 모두 'dup' 으로 봐 상대가 추가 시리얼 · 서버 아닌 장비면 혼자 이어지던 서버의 연결이 끊겼고,
 *   표시는 한쪽에만 붙어 상대를 찾을 수 없었다 — 잇지 않는 것은 서버 둘의 주 시리얼이 겹칠 때만, 겹침 표시는 양쪽 모두(관리자에게 상대 위치).
 */
export async function placedSerialIndex(corpId, { partners = true } = {}) {
  const db = await need();
  const fromRows = (rows, withGroups) => {   // rows: [{ k, pid, kind, main }]
    const keys = new Set(); const byKey = new Map(); const mains = new Map();
    for (const r of rows) {
      keys.add(r.k);
      let g = byKey.get(r.k); if (!g) { g = new Set(); byKey.set(r.k, g); } g.add(r.pid);
      if (r.main && r.kind === 'server') mains.set(r.k, (mains.get(r.k) || 0) + 1);
    }
    const serverDups = new Set(); for (const [k, n] of mains) if (n >= 2) serverDups.add(k);
    return { keys, serverDups, byKey, shared: withGroups ? sharedGroups(byKey) : null };
  };
  const scanRows = () => {
    const rows = [];
    for (const r of db.prepare(`SELECT p.id AS id, p.kind AS kind, p.serial AS serial, p.extra_serials AS extra_serials FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id
      JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?`).all(String(corpId || ''))) {
      const row = placeRow({ ...r, serial_key: '' });
      for (const k of keysOf(row)) rows.push({ k, pid: r.id, kind: r.kind, main: k === row.serialKey });
    }
    return rows;
  };
  if (!keysUsable(db, false)) return fromRows(scanRows());   // 색인을 못 쓰면 원장에서 직접
  // 색인 길 — 한 번 훑기로 놓인 키 · 겹침을 낸다:
  //   11회차 S11-4(재현): 행마다 키를 다시 만들고 키마다 Set 을 만들어 10회차 전의 1.5~2배였다 → 키마다 **첫 행만** 기억하고, 겹친 키(둘째 장비가 나온 키)의 행만 모아
  //   겹침 판정(`fromRows`)에 넘긴다(혼자인 키는 겹침이 없다).
  //   12회차 P12-2(재현): 11회차 판은 키 · 장비 id 만 읽고 겹친 장비마다 종류 · 시리얼을 점 질의로 다시 읽어, 겹침이 많은 원장(옛 쌍둥이 · SQL 로 고친 원장)에서
  //   10회차 판의 1.7~3.3배였다(점 질의가 가장 큰 몫) — 종류 · 시리얼도 같은 훑기에서 읽고(SQLite 가 돌려준 행을 그대로 기억 — 새 객체를 만들지 않는다) 점 질의를 없앤다.
  //   주 시리얼 판정은 저장된 serial_key 칸이 아니라 `serialKeyOf(serial)`(7회차 C8 — 키 다시 만들기가 실패하면 칸이 옛 키로 남는다) · 장비마다 한 번만 만든다.
  const keys = new Set(); const first = new Map(); const multi = new Map();   // first: 키 → 그 키의 첫 행 · multi: 키 → 그 키의 행들(장비 둘 이상)
  for (const r of db.prepare(`SELECT k.key AS k, k.place_id AS pid, p.kind AS kind, p.serial AS serial FROM rack_place_key k JOIN rack_place p ON p.id = k.place_id
    JOIN rack_rack r ON r.id = p.rack_id JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?`).all(String(corpId || ''))) {
    keys.add(r.k);
    const f = first.get(r.k);
    if (f === undefined) { first.set(r.k, r); continue; }
    // (키, 장비) 는 표의 기본 키라 한 번만 나온다 — 같은 장비를 다시 찾지 않는다(훑기는 한 키를 수천 대가 나눠도 선형 · 13회차 정정: 상대 판정은 `sharedGroups` — 무리 하나 꼴은 무리 크기의 합 · 여러 큰 무리 꼴은 아래 ⚠(14회차 R14L-5))
    let g = multi.get(r.k); if (!g) { g = [f]; multi.set(r.k, g); }
    g.push(r);
  }
  const rows = [];
  if (multi.size) {
    const mainKey = new Map();   // 장비 id → serialKeyOf(주 시리얼)
    for (const [k, g] of multi) {
      for (const x of g) {
        let mk = mainKey.get(x.pid); if (mk === undefined) { mk = serialKeyOf(x.serial ?? ''); mainKey.set(x.pid, mk); }
        rows.push({ k, pid: x.pid, kind: x.kind, main: mk === k });
      }
    }
  }
  const dupPart = fromRows(rows, partners);   // 겹친 키의 장비만 — 겹침 판정은 이것으로 충분하다(혼자인 키는 겹침이 없다)
  const out = { keys, serverDups: dupPart.serverDups, shared: dupPart.shared };
  if (SELF_CHECK()) {
    // 무리(키 → 장비 id 들 · 둘 이상)로 대조한다 — 장비마다 상대 집합을 펼치면 무리²(13회차 L13-2)
    const groupsSig = (byKey) => [...byKey].filter(([, g]) => g.size >= 2).map(([k, g]) => [k, [...g].sort()]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const sig = (o, byKey) => JSON.stringify([[...o.keys].sort(), [...o.serverDups].sort(), groupsSig(byKey)]);
    const ref = fromRows(scanRows(), false);
    if (sig(out, dupPart.byKey) !== sig(ref, ref.byKey)) throw new Error('[rack-db] 자기 점검: 시리얼 키 색인이 원장과 다르다(놓인 키 · 겹침)');
  }
  return out;
}

let _pickScanned = 0;   // smallestN 이 실제로 훑은 항목 수의 합(시험 전용 — 아래 _pickScannedForTest)
/** 가장 작은 n 개(코드 단위 글자 순 — `[...items].sort().slice(0, n)` 과 같다) — 전부 정렬하지 않는다(12회차 P12-1). n 이 무한이면 전부 정렬. */
export function smallestN(items, n) {
  // 실제로 훑은 수를 센다(반복자 · 생성기도 — size · length 로 세면 0 이 된다 · L13-2 반증 F2). 한 번에 더한다(고리 안 전역 쓰기 없음).
  if (!(n < Infinity)) { const all = [...items]; _pickScanned += all.length; return all.sort(); }
  const top = []; let seen = 0;
  for (const x of items) {
    seen += 1;
    if (top.length >= n) { if (!(x < top[n - 1])) continue; top.pop(); }
    let i = top.length;
    while (i > 0 && x < top[i - 1]) i -= 1;
    top.splice(i, 0, x);
  }
  _pickScanned += seen;
  return top;
}
/**
 * 겹침 무리 → 장비마다 상대(13회차 L13-2 — 재현: 장비마다 상대 집합을 만들어 무리 크기²였다 · 한 전산실 4천 대가 한 키면 조회 한 번 1.1~1.5초 동기 —
 *   상대 위치를 쓰지 않는 조회 계정도 그 값을 치렀다). 무리(같은 키를 가진 장비 id 배열 · 둘 이상)는 한 번 만들고, 장비마다 그 장비가 든 무리만 기억한다(무리 크기의 합).
 *   `has(id)` · `partners(id, n)` = `{ ids: 상대 중 가장 작은 n 개(id 글자 순), total: 상대 수 }`.
 *   ⓐ 무리 하나 — 그 무리의 가장 작은 n+1 개를 **무리마다 한 번** 골라 자기를 뺀다(자기를 빼면 n 개가 남는다).
 *   ⓑ 무리 여럿(주 시리얼 + 추가 시리얼이 각각 겹침) — 상대 = 무리들의 합집합 − 자기. 가장 작은 n 개는 무리마다 고른 n+1 개의 합에서 고르면 같고
 *      (합집합에서 x 보다 작은 상대가 n−1 개 이하면 x 가 든 무리에서도 x 보다 작은 것은 자기 포함 n 개 이하), 수는 가장 큰 무리 + 다른 무리에만 있는 장비(무리 조합마다 한 번).
 *   ⚠ 비용(14회차 R14L-5 정정): 무리 하나 꼴(한 키를 수천 대가 나눔)은 무리 크기의 합(선형)이다. 그러나 **장비마다 무리 조합이 다르고 큰 무리가 둘 이상** 걸친 꼴은
 *      조합마다 다른 무리를 훑어 무리 크기의 곱에 가깝다(무리 50 × 17 꼴 관리자 전산실 조회 833~881ms — 13회차 판 935ms). 13회차 문서의 '무리 크기의 합' 은 무리 하나 꼴에서만 맞았다.
 *      이런 원장은 SQL 로 고친 것 · 시리얼 겹침 거절(F7) 전 판을 되돌린 것뿐이다(새 쓰기는 `serialClash` 가 막는다). 정확한 수를 지키고 대신 **조각으로 나눠 양보**한다
 *      (`totalAsync(id, pause)` — 합집합 훑기 4,096개마다 `pause` · 관리자 전산실 조회가 쓴다) — 상대 셈 몫만 이벤트 루프를 막지 않는다(키 색인 훑기 `placedSerialIndex` 는
 *      그 전부터 동기 — 같은 원장에서 0.2~0.3초 · 15회차 X15-7). 상대 id(`idsOf` — 무리마다 고른 n+1 개의 합)도 무리 여럿 꼴에서는 싸지 않다(16회차 K16-2 실측:
 *      무리 50 × 17 꼴 장비 4천 0.15~0.2초 · 8천 0.3~0.4초 — 15회차 판은 '싸다' 며 양보 없이 묶어 최대 정지가 두 배) — 부르는 쪽이 장비마다 양보한다. 한 응답이 한 시점인 것은
 *      양보 배치가 아니라 원장 표식이 지킨다(`routes/api/rack.js stableRead` — 16회차 K16-1). `partners` · `partnersAsync` 는 둘을 묶은 것(시험).
 *   합집합 셈은 무리 **조합마다 한 번**(메모 `totals` — 동기판 · 비동기판 모두). 메모를 잃어도 답은 같고 비용만 무리 크기의 곱으로 커지므로 셈 횟수를 시험이 센다(`_unionRunsForTest` — 16회차 K16-5).
 */
/** 시험 전용 — 상대 무리 순수 함수(키 → 장비 id Set 의 Map). */
export const _sharedGroupsForTest = (byKey) => sharedGroups(byKey);
let _unionRuns = 0;
/** 시험 전용 — 지금까지 시작한 합집합 셈 수(무리 조합마다 한 번인지 — 16회차 K16-5). */
export const _unionRunsForTest = () => _unionRuns;
/** 시험 전용 — `smallestN` 이 지금까지 훑은 항목 수의 합(무리마다 한 번 고르는지 — L13-2 를 시간 비율이 아니라 결정적인 성장비로 본다 · 2026-12-08). */
export const _pickScannedForTest = () => _pickScanned;
function sharedGroups(byKey) {
  const member = new Map();   // 장비 id → 그 장비가 든 무리들
  let no = 0;
  for (const g of byKey.values()) {
    if (g.size < 2) continue;
    const grp = { no: no++, ids: [...g], set: g, top: null, topN: -1 };
    for (const a of grp.ids) { const m = member.get(a); if (m) m.push(grp); else member.set(a, [grp]); }
  }
  const topOf = (grp, n) => { if (grp.topN !== n) { grp.top = smallestN(grp.ids, n + 1); grp.topN = n; } return grp.top; };
  const totals = new Map();   // 무리 조합 → 합집합 크기
  const sigOf = (gs) => gs.map((g) => g.no).sort((a, b) => a - b).join(',');
  // 합집합 셈은 상태(무리 · 위치 커서)를 가진 한 걸음 함수 하나 — 동기판은 한 번에, 비동기판은 4,096개씩 걷고 양보한다(15회차 X15-3: 14회차의 생성기는
  //   뜨거운 고리에서 CPU 를 약 30% 더 썼다 — 평범한 고리 · 일이 한 조각 안이면 비동기판도 양보 없이 바로).
  const unionState = (gs) => {
    _unionRuns += 1;
    const big = gs.reduce((a, b) => (b.ids.length > a.ids.length ? b : a));
    return { gs: gs.filter((g) => g !== big), big, gi: 0, xi: 0, extra: new Set() };
  };
  const unionStep = (st, budget) => {   // 끝났으면 true
    let left = budget;
    while (st.gi < st.gs.length) {
      const ids = st.gs[st.gi].ids; const bigSet = st.big.set;
      const end = Math.min(ids.length, st.xi + left);
      for (let i = st.xi; i < end; i += 1) { const x = ids[i]; if (!bigSet.has(x)) st.extra.add(x); }
      left -= end - st.xi; st.xi = end;
      if (st.xi >= ids.length) { st.gi += 1; st.xi = 0; }
      if (left <= 0) return st.gi >= st.gs.length;
    }
    return true;
  };
  const totalOf = (id) => {
    const gs = member.get(id);
    if (!gs) return 0;
    if (gs.length === 1) return gs[0].ids.length - 1;
    const sig = sigOf(gs);
    let size = totals.get(sig);
    if (size === undefined) { const st = unionState(gs); unionStep(st, Infinity); size = st.big.ids.length + st.extra.size; totals.set(sig, size); }
    return size - 1;
  };
  const idsOf = (id, n = Infinity) => {
    const gs = member.get(id);
    if (!gs) return [];
    if (gs.length === 1) return topOf(gs[0], n).filter((x) => x !== id).slice(0, n);
    const pool = new Set(); for (const g of gs) for (const x of topOf(g, n)) if (x !== id) pool.add(x);
    return smallestN(pool, n);
  };
  /** 상대 수 — 합집합 셈이 크면 4,096개마다 `pause`(관리자 전산실 조회). 답은 `totalOf` 와 같다. */
  const totalAsync = async (id, pause = null) => {
    const gs = member.get(id);
    if (!gs || gs.length === 1 || !pause) return totalOf(id);
    const sig = sigOf(gs);
    let size = totals.get(sig);
    if (size === undefined) {
      const st = unionState(gs);
      while (!unionStep(st, 4096)) await pause();
      size = st.big.ids.length + st.extra.size;
      totals.set(sig, size);
    }
    return size - 1;
  };
  return {
    has: (id) => member.has(id),
    /** 상대 중 가장 작은 n 개(id 글자 순) — 동기(무리마다 고른 n+1 개의 합에서 · 무리 여럿 꼴은 장비마다 무리 수 × n — 부르는 쪽이 장비마다 양보). */
    idsOf,
    /** 상대 수 — 동기(시험 · 작은 원장). */
    total: totalOf,
    totalAsync,
    partners: (id, n = Infinity) => ({ ids: idsOf(id, n), total: totalOf(id) }),
    partnersAsync: async (id, n = Infinity, pause = null) => ({ ids: idsOf(id, n), total: await totalAsync(id, pause) }),
  };
}
/**
 * 장비 위치 글(관리자 판본 — 겹친 시리얼의 상대): id → '데이터센터 › 전산실 › 랙 · U시작 · 이름'. 없는 id 는 뺀다.
 * 11회차 S11-5(재현): 예전엔 묶음 전체에 200개 상한이 있어 넘친 장비가 소리 없이 빈 목록을 받았다 — 상한은 부르는 쪽이 **장비마다** 둔다(`routes/api/rack.js SERIAL_DUP_SHOW` · 남은 수를 함께).
 * W11-2: 같은 랙 · 같은 이름의 쌍둥이를 글로 가를 수 있게 U 위치를 넣는다. 12회차 LW12-2(재현): 앞 · 뒤 반깊이 장비는 같은 U 에 둘이 놓일 수 있어(`facesClash`)
 *   U 만으로는 가르지 못했다(상대 줄이 자기 자리처럼 읽혔다) — 전체 깊이가 아니면 면을 붙인다(화면 `FACE_LABEL` 과 같은 말: 'U20 앞 반깊이' · 'U20 뒤(후면 전용)').
 */
export const WHERE_FACE = Object.freeze({ front: '앞 반깊이', rear: '뒤(후면 전용)' });
export async function placeWhere(ids) {
  const list = [...new Set(ids || [])].filter((x) => typeof x === 'string' && x);
  if (!list.length) return new Map();
  const db = await need();
  const q = db.prepare(`SELECT p.id AS id, p.label AS label, p.u_start AS u, p.face AS face, r.name AS rack, m.name AS room, s.name AS site FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id
    JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE p.id = ?`);
  const out = new Map();
  for (const id of list) {
    const r = q.get(id);
    if (r) out.set(id, `${r.site} › ${r.room} › ${r.rack} · U${r.u}${WHERE_FACE[r.face] ? ` ${WHERE_FACE[r.face]}` : ''} · ${r.label || '이름 없는 장비'}`);
  }
  return out;
}

// ───────────────────────── 쓰기 ─────────────────────────

export async function addSite({ corpId, name, user }) {
  const db = await need();
  return ledgerTx(db, (touch) => {
    touch(corpId);
    ensureBaseline(db, corpId);
    if (nameTaken(db.prepare('SELECT id, name FROM rack_site WHERE corp_id = ?').all(corpId), name)) fail(409, '같은 이름의 데이터센터가 이 법인에 이미 있습니다.');
    const id = newId();
    const sort = (db.prepare('SELECT MAX(sort) AS m FROM rack_site WHERE corp_id = ?').get(corpId)?.m ?? -1) + 1;
    db.prepare('INSERT INTO rack_site (id,corp_id,name,sort,created_at) VALUES (?,?,?,?,?)').run(id, corpId, name, sort, Date.now());
    log(db, { user, corpId, action: 'site.add', detail: name });
    return { id };
  });
}

export async function renameSite({ id, name, user }) {
  const db = await need();
  return ledgerTx(db, (touch) => {
    const s = siteRow(db.prepare('SELECT * FROM rack_site WHERE id = ?').get(id));
    if (!s) fail(404, '데이터센터를 찾지 못했습니다.');
    touch(s.corpId);
    const verdict = renameVerdict(db.prepare('SELECT id, name FROM rack_site WHERE corp_id = ?').all(s.corpId), s.name, name, id);
    if (verdict === 'same') return { id, unchanged: true };   // 같은 이름 — 판 · 이력(기준 판 포함)을 만들지 않는다
    if (verdict === 'taken') fail(409, '같은 이름의 데이터센터가 이 법인에 이미 있습니다.');
    ensureBaseline(db, s.corpId);
    db.prepare('UPDATE rack_site SET name = ? WHERE id = ?').run(name, id);
    log(db, { user, corpId: s.corpId, action: 'site.rename', detail: `${s.name} → ${name}` });
    return { id };
  });
}

/** 데이터센터 삭제 — 전산실이 남아 있으면 거절(아래 자료를 조용히 지우지 않는다). */
export async function removeSite({ id, user }) {
  const db = await need();
  return ledgerTx(db, (touch) => {
    const s = siteRow(db.prepare('SELECT * FROM rack_site WHERE id = ?').get(id));
    if (!s) fail(404, '데이터센터를 찾지 못했습니다.');
    touch(s.corpId);
    ensureBaseline(db, s.corpId);
    const n = db.prepare('SELECT COUNT(*) AS n FROM rack_room WHERE site_id = ?').get(id).n;
    if (n) fail(409, `전산실 ${n}곳이 남아 있어 지울 수 없습니다 — 전산실을 먼저 지우세요.`);
    db.prepare('DELETE FROM rack_site WHERE id = ?').run(id);
    log(db, { user, corpId: s.corpId, action: 'site.remove', detail: s.name });
    return { id };
  });
}

export async function addRoom({ siteId, name, user }) {
  const db = await need();
  return ledgerTx(db, (touch) => {
    const s = siteRow(db.prepare('SELECT * FROM rack_site WHERE id = ?').get(siteId));
    if (!s) fail(404, '데이터센터를 찾지 못했습니다.');
    touch(s.corpId);
    ensureBaseline(db, s.corpId);
    if (nameTaken(db.prepare('SELECT id, name FROM rack_room WHERE site_id = ?').all(siteId), name)) fail(409, '같은 이름의 전산실이 이미 있습니다.');
    const id = newId();
    const sort = (db.prepare('SELECT MAX(sort) AS m FROM rack_room WHERE site_id = ?').get(siteId)?.m ?? -1) + 1;
    db.prepare('INSERT INTO rack_room (id,site_id,name,sort,rev,updated_at) VALUES (?,?,?,?,0,?)').run(id, siteId, name, sort, Date.now());
    log(db, { user, corpId: s.corpId, roomId: id, action: 'room.add', detail: `${s.name} › ${name}` });
    return { id };
  });
}

export async function renameRoom({ id, name, user }) {
  const db = await need();
  return ledgerTx(db, (touch) => {
    const m = roomRow(db.prepare('SELECT * FROM rack_room WHERE id = ?').get(id));
    if (!m) fail(404, '전산실을 찾지 못했습니다.');
    touch(db.prepare('SELECT corp_id AS c FROM rack_site WHERE id = ?').get(m.siteId)?.c);
    const verdict = renameVerdict(db.prepare('SELECT id, name FROM rack_room WHERE site_id = ?').all(m.siteId), m.name, name, id);
    if (verdict === 'same') return { id, unchanged: true };   // 같은 이름 — 판 · 이력을 만들지 않는다(중복 검사보다 먼저 — 7회차 C1)
    if (verdict === 'taken') fail(409, '같은 이름의 전산실이 이미 있습니다.');
    const s = siteRow(db.prepare('SELECT * FROM rack_site WHERE id = ?').get(m.siteId));
    ensureBaseline(db, s?.corpId);
    db.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run(name, id);
    log(db, { user, corpId: s?.corpId || '', roomId: id, action: 'room.rename', detail: `${m.name} → ${name}` });
    return { id };
  });
}

export async function removeRoom({ id, user }) {
  const db = await need();
  return ledgerTx(db, (touch) => {
    const m = roomRow(db.prepare('SELECT * FROM rack_room WHERE id = ?').get(id));
    if (!m) fail(404, '전산실을 찾지 못했습니다.');
    touch(db.prepare('SELECT corp_id AS c FROM rack_site WHERE id = ?').get(m.siteId)?.c);
    const n = db.prepare('SELECT COUNT(*) AS n FROM rack_rack WHERE room_id = ?').get(id).n;
    if (n) fail(409, `랙 ${n}개가 남아 있어 지울 수 없습니다 — 랙을 먼저 지우세요.`);
    const s = siteRow(db.prepare('SELECT * FROM rack_site WHERE id = ?').get(m.siteId));
    ensureBaseline(db, s?.corpId);
    roomFloors(db).bump(m.id, m.rev);
    db.prepare('DELETE FROM rack_room WHERE id = ?').run(id);
    // 점검 C11: 이력은 지우지 않는다 — 판으로 전산실을 되살리면 이력도 함께 보인다(되돌리기와 같은 규칙 · 전산실마다 상한은 그대로).
    log(db, { user, corpId: s?.corpId || '', action: 'room.remove', detail: `${s?.name || ''} › ${m.name}` });
    return { id };
  });
}

export async function addType({ name, heightU, widthMm = null, depthMm = null }) {
  const db = await need();
  return ledgerTx(db, () => {   // 법인을 알리지 않는다 — 랙 종류는 전 법인 공용(모든 조회가 다시 읽는다)
    if (nameTaken(db.prepare('SELECT id, name FROM rack_type').all(), name)) fail(409, '같은 이름의 랙 종류가 이미 있습니다.');
    const id = newId();
    db.prepare('INSERT INTO rack_type (id,name,height_u,width_mm,depth_mm) VALUES (?,?,?,?,?)').run(id, name, heightU, widthMm, depthMm);
    return { id };
  });
}

/** 랙 종류 삭제 — 쓰는 랙이 있으면 거절. */
let typeGen = 0;   // 랙 종류가 지워지면 '되돌리면 바뀌는 것' 이 달라진다(지워진 종류 → 직접 높이) — 차이 캐시 키에 넣는다
export async function removeType({ id }) {
  const db = await need();
  typeGen += 1;
  return ledgerTx(db, () => {   // 전 법인 공용(위와 같다)
    const n = db.prepare('SELECT COUNT(*) AS n FROM rack_rack WHERE type_id = ?').get(id).n;
    if (n) fail(409, `이 종류를 쓰는 랙 ${n}개가 있어 지울 수 없습니다.`);
    const r = db.prepare('DELETE FROM rack_type WHERE id = ?').run(id);
    if (!r.changes) fail(404, '랙 종류를 찾지 못했습니다.');
    return { id };
  });
}

// ───────────────────────── 데모 시드(mock 전용 — `mock/demo/rack.js` 가 부른다 · 2026-12-03 사용자 요청 'mock 데이터 빠졌는데 추가해줘') ─────────────────────────
//   장비를 화면 쓰기(addPlace)로 하나씩 넣으면 쓰기마다 법인 원장 전체를 판으로 남겨(1,200대면 판 수천 개 · 제곱 시간) 판 30개가 데모 넣기로 다 찬다 —
//   **법인마다 트랜잭션 하나**로 넣고 판 · 법인 이력은 하나씩만 남긴다(이 파일 머리말 '대량 가져오기는 한 트랜잭션에 판 하나').
//   상태: rack_meta `demoSeed` — 0(없음) = 넣은 적 없음 · 1 = 넣는 중(법인마다 트랜잭션 — 중단되면 다음 기동이 남은 법인을 이어서) · 2 = 끝.
//   rack_demo(kind, id, ver, sig): 'corp'(id = 법인 · ver = 넣을 때 남긴 판 id — 실서비스 정리가 '사람 손이 닿지 않았는가' 를 이것으로 본다) · 'type'(넣은 랙 종류 id) ·
//   'site' · 'room' · 'rack' · 'place'(넣은 데이터센터 · 전산실 · 랙 · 장비 id · ver = 그 법인의 넣은 판 id — 반증 D5: 사람 손이 닿아 정리가 남긴 법인에 데모 자료가
//   얼마나 남았는지 화면이 밝힌다 · `demoMarks`).
//   **sig = 넣을 때의 내용 서명**(`demoSigOf` — 장비: 종류 · 이름 · 모델 · 시리얼 · 추가 시리얼 / 그 밖: 이름). 데모인가 = 표시가 있고 **지금 내용의 서명이 같다**
//   (서명이 빈(NULL) 표시 = 3.78.0 이전 장비 표시를 아직 채우지 못한 것 — 예전처럼 데모 · 20회차 R20L-5).
//   랙 종류 표시('type')는 실서비스 정리가 지울 종류를 고르는 데만 쓴다 — 화면에 '(데모)' 로 싣지 않는다(20회차 R20W-7 · R20L-3: 종류는 이름을 고칠 길이 없어
//   쓰는 랙이 남은 데모 종류는 표시를 풀 방법이 없었다 · 정리가 지우지 못한 종류는 표시도 지운다 — 쓰는 랙이 있으면 사람 자료다).
//   **실제 자료로 받아들이기**(`demoAccept` · 20회차 R20W-1): 데모 값과 실제 값이 같으면(흔한 랙 이름 'A01' 등) 서명 판정으로는 표시를 풀 길이 없다 —
//   관리자가 법인 단위로 표시를 지운다(법인 표시도 — 정리가 그 법인을 지우지 않게).
//   19회차 반증 L19-1(재현): 장비만 표시해, 남긴 법인에서 데모 장비를 다 빼면 안내가 사라졌는데 데모 데이터센터 · 전산실 · 랙(빈 예비 랙 포함) · 랙 종류는 표시 없이 남았다.
//   L19-2 · W19-2(재현): 고치기가 표시를 지우고(되돌려 데모 내용이 돌아와도 표시 없음) 빼기는 표시를 남겨 판 되돌리기 뒤 표시와 내용이 어긋났다 — 이제 표시는 지우지 않고
//   서명으로 판정하므로 되돌리기 · 이름 되돌림 뒤에도 내용 그대로 맞는다(같은 내용이면 데모다).
const DEMO_META = 'demoSeed';
const DEMO_HELD_KINDS = ['site', 'room', 'rack', 'place'];   // 법인 원장 안의 표시(ver = 그 법인의 넣은 판 id)
const demoExtra = (v) => { if (Array.isArray(v)) return v; try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
/**
 * 데모 표시의 내용 서명(순수) — 장비는 정체(종류 · 이름 · 모델 · 시리얼 · 추가 시리얼), 데이터센터 · 전산실 · 랙 · 랙 종류는 이름. 원장 행(snake_case)과 변환한 행 모두 받는다.
 * 자리 · 메모 · 전력 · 무게 · 랙 높이 · PDU 는 넣지 않는다(옮기거나 숫자만 고친 데모 장비는 여전히 데모 — 예전 판정과 같은 경계).
 * @param {'place'|'site'|'room'|'rack'|'type'} kind
 */
export function demoSigOf(kind, r) {
  if (!r) return '';
  if (kind === 'place') return JSON.stringify([String(r.kind ?? ''), String(r.label ?? ''), String(r.model ?? ''), String(r.serial ?? ''), demoExtra(r.extraSerials ?? r.extra_serials).map(String)]);
  return JSON.stringify([String(r.name ?? '')]);
}
/**
 * 옛 데모 표시(3.75.0 ~ 3.78.0 — 서명 칸이 없던 때)에 서명을 채운다(열 때 · 서명이 빈 표시가 있을 때만 · 동기 · 데모 원장 크기만큼).
 *  · 넣은 판(ver)이 남아 있으면 **그 판의 내용으로** 데이터센터 · 전산실 · 랙 · 장비를 표시한다(20회차 R20L-4 — 재현: 19회차 판은 지금 내용으로 서명해,
 *    업그레이드 전에 고친 장비(그 판은 고치면 표시를 지웠다)와 뺀 장비(행이 없어 표시를 지웠다)는 판 되돌리기로 데모 내용이 돌아와도 데모가 아니었다 —
 *    새로 넣은 원장은 서명이 영구라 되돌리면 다시 데모다). 이미 서명이 있는 표시는 건드리지 않는다.
 *  · 넣은 판이 잘린 법인(30개를 넘겨): 남은 장비 표시는 지금 내용으로(그 판은 정체를 고치면 표시를 지웠다 — 남은 표시 = 손대지 않은 정체) · 행이 없는 표시는 알 수 없어 지운다.
 *  · 법인 · 랙 종류 표시는 서명을 쓰지 않는다('' — 정리 판정은 판 id · 쓰는 랙으로 한다).
 * 서명이 빈 표시가 없으면 읽기 한 번으로 끝난다(쓰기 잠금을 잡지 않는다 — R20L-2 와 같은 규칙).
 */
function demoSigUpgrade(db) {
  if (!db.prepare('SELECT 1 AS x FROM rack_demo WHERE sig IS NULL LIMIT 1').get()) return;
  tx(db, () => {
    const vers = db.prepare("SELECT DISTINCT ver FROM rack_demo WHERE kind IN ('place', 'corp') AND ver > 0").all().map((r) => r.ver);
    const upsert = db.prepare(`INSERT INTO rack_demo (kind, id, ver, sig) VALUES (?, ?, ?, ?)
      ON CONFLICT(kind, id) DO UPDATE SET sig = excluded.sig WHERE rack_demo.sig IS NULL`);
    for (const ver of vers) {
      const v = db.prepare('SELECT corp_id, data FROM rack_version WHERE id = ?').get(ver);
      const snap = v ? unpackSnap(v.data, v.corp_id) : null;
      if (!snap) continue;
      for (const [kind, list] of [['site', snap.sites], ['room', snap.rooms], ['rack', snap.racks], ['place', snap.places]]) {
        for (const x of list || []) upsert.run(kind, x.id, ver, demoSigOf(kind, x));
      }
    }
    const up = db.prepare("UPDATE rack_demo SET sig = ? WHERE kind = 'place' AND id = ?");
    for (const r of db.prepare("SELECT p.* FROM rack_demo d JOIN rack_place p ON p.id = d.id WHERE d.kind = 'place' AND d.sig IS NULL").all()) up.run(demoSigOf('place', r), r.id);
    db.prepare("DELETE FROM rack_demo WHERE kind = 'place' AND sig IS NULL").run();
    db.prepare("UPDATE rack_demo SET sig = '' WHERE sig IS NULL").run();
  });
}
/** 표시가 데모인가 — 서명이 빈(옛) 표시는 예전처럼 데모(R20L-5 — 서명 채우기가 실패해도 안내 글과 판정이 같다) · 그 밖은 지금 내용의 서명이 같을 때. */
const demoHeld = (kind, row, sig) => sig == null || sig === demoSigOf(kind, row);
const DEMO_STARTED = 1;
const DEMO_DONE = 2;
/** 데모 넣기 상태 — 원장이 한 번도 쓰이지 않았는가(데이터센터 · 판 · 이력 · 랙 종류가 모두 없다) · 넣은 법인. */
export async function demoSeedState() {
  const db = await need();
  const any = (t) => !!db.prepare(`SELECT 1 AS x FROM ${t} LIMIT 1`).get();
  return {
    flag: metaGet(db, DEMO_META),
    untouched: !any('rack_site') && !any('rack_version') && !any('rack_log') && !any('rack_type'),
    corps: new Set(db.prepare("SELECT id FROM rack_demo WHERE kind = 'corp'").all().map((r) => r.id)),
  };
}
/**
 * 데모 넣기 시작(한 트랜잭션) — 원장이 한 번도 쓰이지 않았을 때만(또는 넣는 중이던 것을 이어서) 상태를 1 로 두고 랙 종류를 넣는다.
 * @param {{types:Array<{name:string,heightU:number,widthMm?:number|null,depthMm?:number|null}>}} plan
 * @returns {Promise<{ok:true, typeIds:Object<string,string>}|{skipped:string}>}
 */
export async function demoSeedBegin({ types = [] } = {}) {
  const db = await need();
  return ledgerTx(db, () => {   // 랙 종류는 전 법인 공용 — 법인을 알리지 않는다(모든 조회가 다시 읽는다)
    const flag = metaGet(db, DEMO_META);
    if (flag === DEMO_DONE) return { skipped: 'done' };
    if (flag !== DEMO_STARTED) {
      const any = (t) => !!db.prepare(`SELECT 1 AS x FROM ${t} LIMIT 1`).get();
      if (any('rack_site') || any('rack_version') || any('rack_log') || any('rack_type')) return { skipped: 'not-empty' };
      db.prepare('INSERT INTO rack_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(DEMO_META, DEMO_STARTED);
    }
    const have = db.prepare('SELECT id, name FROM rack_type').all();
    const typeIds = {};
    for (const t of types) {
      const name = canonName(t.name);
      const hit = have.find((r) => visName(r.name) === visName(name));
      if (hit) { typeIds[t.name] = hit.id; continue; }
      const id = newId();
      db.prepare('INSERT INTO rack_type (id,name,height_u,width_mm,depth_mm) VALUES (?,?,?,?,?)').run(id, name, t.heightU, t.widthMm ?? null, t.depthMm ?? null);
      db.prepare("INSERT OR IGNORE INTO rack_demo (kind, id, ver, sig) VALUES ('type', ?, 0, ?)").run(id, demoSigOf('type', { name }));
      have.push({ id, name }); typeIds[t.name] = id;
    }
    return { ok: true, typeIds };
  });
}
/**
 * 법인 하나의 데모 원장을 한 트랜잭션으로(데이터센터 · 전산실 · 랙 · 장비 · 키 색인 · 시리얼 기록 · 이력 · 판 하나).
 * 입력은 화면 쓰기와 같은 정리를 거친 값이어야 한다(`cleanRackInput` · `cleanPlaceInput` — `mock/demo/rack.js` 가 한다). 여기서는 원장 규칙을 다시 본다:
 * 겹침(`placementIssue`) · 랙 하나의 장비 수 · 전산실 하나의 랙 수 · 법인 안 시리얼 중복 · 이름 중복 · 판 상한(`saveVersion`). 어긋나면 던져 그 법인을 통째로 취소한다.
 * 넣는 중(상태 1)이 아니거나 그 법인에 이미 원장 · 데모 표시가 있으면 아무것도 하지 않는다(사람이 그 사이 만든 원장을 건드리지 않는다).
 * @param {{corpId:string, detail?:string, sites:Array<{name:string, rooms:Array<{name:string, racks:Array<{input:object, places:object[]}>}>}>}} plan
 */
export async function demoSeedCorp(plan) {
  const db = await need();
  const corpId = String(plan?.corpId || '');
  if (!corpId) fail(400, '법인이 없습니다.');
  return ledgerTx(db, (touch) => {
    if (metaGet(db, DEMO_META) !== DEMO_STARTED) return { skipped: 'not-started' };
    if (db.prepare('SELECT 1 AS x FROM rack_site WHERE corp_id = ? LIMIT 1').get(corpId)) return { skipped: 'has-ledger' };
    if (db.prepare("SELECT 1 AS x FROM rack_demo WHERE kind = 'corp' AND id = ?").get(corpId)) return { skipped: 'seeded' };
    // 반증 D2(재현): 데이터센터는 없어도 판 · 이력 · 시리얼 기록이 있으면 사람이 만들었다 지운 법인이다 — 넣으면 실서비스 정리가 그 사람의 판 · 이력까지 지운다.
    //   (넣는 중에 이어 넣기(상태 1)는 '원장이 비었나' 를 다시 보지 않으므로 법인마다 여기서 본다.)
    for (const t of ['rack_version', 'rack_log', 'rack_serial_seen']) {
      if (db.prepare(`SELECT 1 AS x FROM ${t} WHERE corp_id = ? LIMIT 1`).get(corpId)) return { skipped: 'has-history' };
    }
    touch(corpId);
    const now = Date.now();
    const insSite = db.prepare('INSERT INTO rack_site (id,corp_id,name,sort,created_at) VALUES (?,?,?,?,?)');
    const insRoom = db.prepare('INSERT INTO rack_room (id,site_id,name,sort,rev,updated_at) VALUES (?,?,?,?,?,?)');
    const insRack = db.prepare('INSERT INTO rack_rack (id,room_id,name,row_name,type_id,height_u,role,pdu_a,pdu_b,sort) VALUES (?,?,?,?,?,?,?,?,?,?)');
    const insPlace = db.prepare(`INSERT INTO rack_place (id,rack_id,face,u_start,u_size,kind,label,model,serial,serial_key,extra_serials,note,rated_w,op_w,weight_kg,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const typeOf = new Map(db.prepare('SELECT * FROM rack_type').all().map((r) => [r.id, typeRow(r)]));
    // 전산실 id 는 새로 만든다(newId) — 옛 rev 를 가진 화면이 있을 수 없으니 1(19회차 S19-3: 전역 최댓값 + 1 은 다른 법인 전산실의 쓰기 수를 드러냈다).
    const rev = 1;
    const corpKeys = new Set();
    const n = { sites: 0, rooms: 0, racks: 0, places: 0 };
    const roomLogs = [];
    const siteRows = [];
    const marks = [];   // [kind, id, sig] — 넣은 데이터센터 · 전산실 · 랙 · 장비(L19-1)
    for (const [si, s] of (plan.sites || []).entries()) {
      const sname = canonName(s.name);
      if (!sname || nameTaken(siteRows, sname)) fail(409, `데모 데이터센터 이름이 비었거나 겹칩니다: ${sname}`);
      const siteId = newId(); siteRows.push({ id: siteId, name: sname });
      insSite.run(siteId, corpId, sname, si, now); n.sites += 1; marks.push(['site', siteId, demoSigOf('site', { name: sname })]);
      const roomRows = [];
      for (const [ri, m] of (s.rooms || []).entries()) {
        const mname = canonName(m.name);
        if (!mname || nameTaken(roomRows, mname)) fail(409, `데모 전산실 이름이 비었거나 겹칩니다: ${mname}`);
        if ((m.racks || []).length > LIMITS.maxRacksPerRoom) fail(409, `전산실 하나에 랙은 ${LIMITS.maxRacksPerRoom}개까지입니다.`);
        const roomId = newId(); roomRows.push({ id: roomId, name: mname });
        insRoom.run(roomId, siteId, mname, ri, rev, now); n.rooms += 1; marks.push(['room', roomId, demoSigOf('room', { name: mname })]);
        const rackRows = [];
        let placesInRoom = 0;
        for (const [ki, k] of (m.racks || []).entries()) {
          const input = k.input || {};
          if (!canonName(input.name) || nameTaken(rackRows, input.name)) fail(409, `데모 랙 이름이 비었거나 겹칩니다: ${input.name}`);
          const t = input.typeId ? typeOf.get(input.typeId) : null;
          if (input.typeId && !t) fail(400, '랙 종류를 찾지 못했습니다.');
          const heightU = t ? t.heightU : input.heightU;
          const rackId = newId(); rackRows.push({ id: rackId, name: input.name });
          insRack.run(rackId, roomId, input.name, input.row || '', input.typeId || '', heightU, input.role || '', input.pduA || 0, input.pduB || 0, ki);
          n.racks += 1; marks.push(['rack', rackId, demoSigOf('rack', { name: input.name })]);
          const rack = { id: rackId, heightU };
          const placed = [];
          if ((k.places || []).length > LIMITS.maxPlacesPerRack) fail(409, `랙 하나에 장비는 ${LIMITS.maxPlacesPerRack}대까지입니다.`);
          for (const p of k.places || []) {
            const issue = placementIssue(rack, placed, p);
            if (issue) fail(409, `데모 배치가 원장 규칙에 맞지 않습니다(${input.name} · ${p.label || p.serial}): ${issue.reason}`);
            const keys = keysOf(p);
            for (const key of keys) { if (corpKeys.has(key)) fail(409, `데모 시리얼이 법인 안에서 겹칩니다: ${p.serial}`); }
            for (const key of keys) corpKeys.add(key);
            const id = newId();
            insPlace.run(id, rackId, p.face, p.uStart, p.uSize, p.kind, p.label || '', p.model || '', p.serial || '', serialKeyOf(p.serial || ''),
              JSON.stringify(p.extraSerials || []), p.note || '', p.ratedW ?? null, p.opW ?? null, p.weightKg ?? null, now);
            setPlaceKeys(db, id, keys);
            placed.push({ ...p, id });
            marks.push(['place', id, demoSigOf('place', { kind: p.kind, label: p.label || '', model: p.model || '', serial: p.serial || '', extraSerials: p.extraSerials || [] })]);
            n.places += 1; placesInRoom += 1;
          }
        }
        roomLogs.push({ roomId, detail: `${sname} › ${mname} — 랙 ${rackRows.length}개 · 장비 ${placesInRoom}대` });
      }
    }
    seeSerials(db, corpId, corpKeys);
    // 법인 이력 하나(판 하나 — 넣은 원장 전체) + 전산실마다 이력 한 줄(판 없이 — 그 전산실 화면의 이력이 비지 않게).
    log(db, { user: 'system', corpId, action: 'demo.seed', detail: String(plan.detail || '데모(mock) 원장 — 시연용 합성 자료'), tags: [] });
    const ver = db.prepare('SELECT id FROM rack_version WHERE corp_id = ? ORDER BY id DESC LIMIT 1').get(corpId)?.id;
    if (!Number.isInteger(ver)) fail(500, '데모 판을 남기지 못했습니다.');
    for (const r of roomLogs) log(db, { user: 'system', corpId, roomId: r.roomId, action: 'demo.seed', detail: r.detail, version: false, tags: [] });
    db.prepare("INSERT INTO rack_demo (kind, id, ver, sig) VALUES ('corp', ?, ?, '')").run(corpId, ver);
    const insMark = db.prepare('INSERT INTO rack_demo (kind, id, ver, sig) VALUES (?, ?, ?, ?)');
    for (const [kind, id, sig] of marks) insMark.run(kind, id, ver, sig);
    return { ok: true, ...n, versionId: ver };
  });
}
/** 데모 넣기를 끝으로 표시한다(그 뒤로는 비어 있어도 다시 넣지 않는다 — 관리자가 데모 원장을 지운 것을 되살리지 않게). */
export async function demoSeedFinish() {
  const db = await need();
  if (metaGet(db, DEMO_META) !== DEMO_STARTED) return false;
  tx(db, () => db.prepare('INSERT INTO rack_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(DEMO_META, DEMO_DONE));
  return true;
}
/** 실서비스 정리가 볼 데모 표시(법인 · 랙 종류)가 남아 있는가(매 조회의 비용을 피하는 데 쓴다 — 한 행). 장비 표시('place')는 정리 대상이 아니다(남긴 법인의 안내용). */
export async function demoRowsLeft() {
  const db = await need();
  return !!db.prepare("SELECT 1 AS x FROM rack_demo WHERE kind IN ('corp', 'type') LIMIT 1").get();
}
const DEMO_ANY_HELD = `SELECT 1 AS x FROM rack_demo WHERE kind IN ('site', 'room', 'rack', 'place') LIMIT 1`;
/**
 * 그 전산실에서 데모(mock)가 넣은 그대로인 것(반증 2차 N1 · 19회차 L19-1) — { site, room, racks:Set, places:Set }. 표시가 있고 지금 내용의 서명이 같은 것만.
 * 표시가 하나도 없으면 한 행 질의로 끝난다.
 */
export async function demoMarksInRoom(roomId) {
  const db = await need();
  const out = { site: false, room: false, racks: new Set(), places: new Set() };
  if (!db.prepare(DEMO_ANY_HELD).get()) return out;
  const rid = String(roomId || '');
  for (const r of db.prepare(`SELECT p.*, d.sig AS dsig FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id JOIN rack_demo d ON d.kind = 'place' AND d.id = p.id
    WHERE r.room_id = ?`).all(rid)) if (demoHeld('place', r, r.dsig)) out.places.add(r.id);
  for (const r of db.prepare("SELECT r.id, r.name, d.sig AS dsig FROM rack_rack r JOIN rack_demo d ON d.kind = 'rack' AND d.id = r.id WHERE r.room_id = ?").all(rid)) {
    if (demoHeld('rack', r, r.dsig)) out.racks.add(r.id);
  }
  const m = db.prepare("SELECT m.name, d.sig AS dsig FROM rack_room m JOIN rack_demo d ON d.kind = 'room' AND d.id = m.id WHERE m.id = ?").get(rid);
  out.room = !!m && demoHeld('room', m, m.dsig);
  const t = db.prepare("SELECT s.name, d.sig AS dsig FROM rack_room m JOIN rack_site s ON s.id = m.site_id JOIN rack_demo d ON d.kind = 'site' AND d.id = s.id WHERE m.id = ?").get(rid);
  out.site = !!t && demoHeld('site', t, t.dsig);
  return out;
}
/** 시험 · 옛 이름 — 그 전산실의 데모 장비 id(`demoMarksInRoom(roomId).places`). */
export async function demoPlaceIdsInRoom(roomId) { return (await demoMarksInRoom(roomId)).places; }
/**
 * 원장에 남은 데모 자료(반증 D5 · 19회차 L19-1) — 법인별 대수(장비 · 랙 · 전산실 · 데이터센터) + 데모인 데이터센터 · 전산실 id(랙 종류는 싣지 않는다 — 머리말).
 * 데모인가 = 표시가 있고 지금 내용의 서명이 같다(사람이 지우면 줄고 · 이름 · 정체를 고치면 빠지고 · 되돌려 같은 내용이 되면 다시 센다).
 * 표시가 하나도 없으면 한 행 질의로 끝난다. 데모 원장 크기만큼 읽는다(넣은 표시 수 — 시연 규모 법인 30 · 장비 1,200).
 * @returns {Promise<{byCorp: Map<string,{places:number,racks:number,rooms:number,sites:number}>, sites:Set<string>, rooms:Set<string>}>}
 */
export async function demoMarks() {
  const db = await need();
  const out = { byCorp: new Map(), sites: new Set(), rooms: new Set() };
  if (!db.prepare(DEMO_ANY_HELD).get()) return out;
  const bump = (corp, k) => { const c = String(corp); let x = out.byCorp.get(c); if (!x) { x = { places: 0, racks: 0, rooms: 0, sites: 0 }; out.byCorp.set(c, x); } x[k] += 1; };
  for (const r of db.prepare(`SELECT p.*, s.corp_id AS corp, d.sig AS dsig FROM rack_demo d
    JOIN rack_place p ON p.id = d.id JOIN rack_rack r ON r.id = p.rack_id JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id
    WHERE d.kind = 'place'`).all()) if (demoHeld('place', r, r.dsig)) bump(r.corp, 'places');
  for (const r of db.prepare(`SELECT r.name, s.corp_id AS corp, d.sig AS dsig FROM rack_demo d
    JOIN rack_rack r ON r.id = d.id JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE d.kind = 'rack'`).all()) {
    if (demoHeld('rack', r, r.dsig)) bump(r.corp, 'racks');
  }
  for (const r of db.prepare(`SELECT m.id, m.name, s.corp_id AS corp, d.sig AS dsig FROM rack_demo d
    JOIN rack_room m ON m.id = d.id JOIN rack_site s ON s.id = m.site_id WHERE d.kind = 'room'`).all()) {
    if (demoHeld('room', r, r.dsig)) { bump(r.corp, 'rooms'); out.rooms.add(r.id); }
  }
  for (const r of db.prepare("SELECT s.id, s.name, s.corp_id AS corp, d.sig AS dsig FROM rack_demo d JOIN rack_site s ON s.id = d.id WHERE d.kind = 'site'").all()) {
    if (demoHeld('site', r, r.dsig)) { bump(r.corp, 'sites'); out.sites.add(r.id); }
  }
  return out;
}
/** 데모가 넣은 장비 중 원장에 아직 있는(넣은 그대로인) 것의 법인별 대수(옛 이름 — 시험 · `demoMarks().byCorp` 의 장비 수). */
export async function demoLeftByCorp() {
  const m = await demoMarks();
  return new Map([...m.byCorp].filter(([, v]) => v.places > 0).map(([k, v]) => [k, v.places]));
}
/**
 * 법인 하나의 데모(mock) 표시를 지운다 — '실제 자료로 받아들이기'(20회차 R20W-1 — 재현: 데모 값과 실제 값이 같으면(랙 'A01' · 전산실 '2층 전산실' 등)
 *   서명 판정으로는 표시를 풀 길이 없었다 — 이름을 바꿨다 되돌리면 다시 데모). 원장 내용은 바꾸지 않는다(판 · rev 없음 · 이력 한 줄).
 * 지우는 것: 그 법인의 법인 표시(실서비스 정리가 이 법인을 지우지 않게) + 그 법인의 넣은 판 id(ver)를 가진 데이터센터 · 전산실 · 랙 · 장비 표시(지금 원장에 없는
 *   행의 표시도 — 되돌리기로 돌아와도 데모가 아니다). 넣은 판 id 는 법인 표시와 지금 원장 행의 표시에서 모은다(판 id 는 법인마다 다르다 — AUTOINCREMENT).
 * @returns {Promise<{ok:true, removed:number}>}
 */
export async function demoAccept(corpId, user) {
  const db = await need();
  const c = String(corpId || '');
  if (!c) fail(400, '법인이 없습니다.');
  return ledgerTx(db, (touch) => {
    const vers = new Set();
    const corpMark = db.prepare("SELECT ver FROM rack_demo WHERE kind = 'corp' AND id = ?").get(c);
    if (corpMark) vers.add(corpMark.ver);
    const inCorp = {
      site: 'SELECT s.id FROM rack_site s WHERE s.corp_id = ?',
      room: 'SELECT m.id FROM rack_room m JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?',
      rack: 'SELECT r.id FROM rack_rack r JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?',
      place: 'SELECT p.id FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?',
    };
    for (const [kind, sql] of Object.entries(inCorp)) {
      for (const r of db.prepare(`SELECT DISTINCT d.ver FROM rack_demo d WHERE d.kind = ? AND d.id IN (${sql})`).all(kind, c)) vers.add(r.ver);
    }
    if (!vers.size) return { ok: true, removed: 0 };
    touch(c);
    let removed = 0;
    if (corpMark) removed += db.prepare("DELETE FROM rack_demo WHERE kind = 'corp' AND id = ?").run(c).changes;
    const del = db.prepare(`DELETE FROM rack_demo WHERE kind IN (${DEMO_HELD_KINDS.map(() => '?').join(',')}) AND ver = ?`);
    for (const v of vers) removed += del.run(...DEMO_HELD_KINDS, v).changes;
    log(db, { user, corpId: c, action: 'demo.accept', detail: '데모(mock) 표시를 지움 — 실제 자료로 받아들임', version: false, tags: [] });
    return { ok: true, removed };
  });
}
/**
 * 실서비스(데이터 소스가 mock 이 아님)에서 데모 원장을 걷어 낸다(한 트랜잭션) — **사람 손이 닿지 않은 법인만**: 그 법인의 최신 판이 넣을 때 남긴 판 그대로인가
 * (원장을 바꾸는 쓰기 · 되돌리기는 모두 새 판을 남긴다 — 판이 30개를 넘어 넣은 판이 잘렸어도 '닿음' 이다). 닿은 법인은 사람 자료로 보고 법인 표시만 지운다 — 장비 표시('place')는 남겨 화면이 '데모 장비 N대가 남음' 을 밝힌다(반증 D5 · `demoLeftByCorp`).
 * 지우는 것: 그 법인의 장비 · 키 색인 · 랙 · 전산실(rev 는 바닥값으로 기억) · 데이터센터 · 이력 · 판 · 시리얼 기록, 그리고 쓰는 랙이 없는 데모 랙 종류.
 * 닿은 법인이 없으면 상태를 지운다(다시 mock 으로 돌아와 원장이 비어 있으면 다시 넣을 수 있게).
 */
export async function demoPurge() {
  const db = await need();
  const rows = db.prepare("SELECT kind, id, ver FROM rack_demo WHERE kind IN ('corp', 'type')").all();
  if (!rows.length) return null;
  const out = { corps: 0, skippedCorps: 0, sites: 0, rooms: 0, racks: 0, places: 0, types: 0 };
  const inCorpRooms = 'SELECT m.id FROM rack_room m JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?';
  const inCorpRacks = `SELECT r.id FROM rack_rack r WHERE r.room_id IN (${inCorpRooms})`;
  const r = ledgerTx(db, (touch) => {
    for (const row of rows) {
      if (row.kind !== 'corp') continue;
      const corpId = row.id;
      db.prepare("DELETE FROM rack_demo WHERE kind = 'corp' AND id = ?").run(corpId);
      const latest = db.prepare('SELECT id FROM rack_version WHERE corp_id = ? ORDER BY id DESC LIMIT 1').get(corpId)?.id;
      if (latest !== row.ver) { out.skippedCorps += 1; continue; }
      touch(corpId);
      db.prepare(`INSERT INTO rack_room_floor (id, rev) SELECT m.id, m.rev FROM rack_room m JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?
        ON CONFLICT(id) DO UPDATE SET rev = MAX(rev, excluded.rev)`).run(corpId);   // 지우는 전산실의 rev 바닥값(S19-3 — 전산실마다)
      db.prepare(`DELETE FROM rack_place_key WHERE place_id IN (SELECT id FROM rack_place WHERE rack_id IN (${inCorpRacks}))`).run(corpId);
      out.places += db.prepare(`DELETE FROM rack_place WHERE rack_id IN (${inCorpRacks})`).run(corpId).changes;
      out.racks += db.prepare(`DELETE FROM rack_rack WHERE room_id IN (${inCorpRooms})`).run(corpId).changes;
      out.rooms += db.prepare('DELETE FROM rack_room WHERE site_id IN (SELECT id FROM rack_site WHERE corp_id = ?)').run(corpId).changes;
      out.sites += db.prepare('DELETE FROM rack_site WHERE corp_id = ?').run(corpId).changes;
      db.prepare('DELETE FROM rack_log WHERE corp_id = ?').run(corpId);
      db.prepare('DELETE FROM rack_version WHERE corp_id = ?').run(corpId);
      db.prepare('DELETE FROM rack_serial_seen WHERE corp_id = ?').run(corpId);
      db.prepare(`DELETE FROM rack_demo WHERE kind IN (${DEMO_HELD_KINDS.map(() => '?').join(',')}) AND ver = ?`).run(...DEMO_HELD_KINDS, row.ver);   // 그 법인의 표시(판 id 는 법인마다 다르다 — AUTOINCREMENT)
      out.corps += 1;
    }
    for (const row of rows) {
      if (row.kind !== 'type') continue;
      const gone = db.prepare('DELETE FROM rack_type WHERE id = ? AND NOT EXISTS (SELECT 1 FROM rack_rack WHERE type_id = ?)').run(row.id, row.id).changes;
      out.types += gone;
      // 쓰는 랙이 남아 지우지 못한 랙 종류는 사람 자료다(그 랙을 사람이 남겼다) — 표시도 지운다(20회차 R20L-3 · R20W-7: 19회차 'type-kept' 는 풀 길이 없는 '(데모)' 를 남겼다)
      db.prepare("DELETE FROM rack_demo WHERE kind = 'type' AND id = ?").run(row.id);
    }
    if (!out.skippedCorps) db.prepare('DELETE FROM rack_meta WHERE k = ?').run(DEMO_META);
    return out;
  });
  if (r.types) typeGen += 1;
  dropRoomFrags();
  clearDetailCache();
  return r;
}

/**
 * 전산실 단위 쓰기(랙 · 배치) — rev 대조 + 올림 + 이력을 한 트랜잭션에.
 * @param {(ctx:{db:object, room:object, corpId:string, racksById:Map, placesOf:(rackId:string)=>object[]}) => {result?:object, action:string, detail:string}} fn
 */
async function roomWrite(roomId, rev, user, fn) {
  const db = await need();
  return ledgerTx(db, (touch) => {
    const room = roomRow(db.prepare('SELECT * FROM rack_room WHERE id = ?').get(String(roomId || '')));
    if (!room) fail(404, '전산실을 찾지 못했습니다.');
    if (!Number.isInteger(rev)) fail(400, '판 번호(rev)가 없습니다 — 화면을 새로 고친 뒤 다시 하세요.', { code: 'revRequired' });
    if (rev !== room.rev) fail(409, '다른 사람이 이 전산실을 먼저 바꿨습니다 — 최신 배치를 불러온 뒤 다시 하세요.', { code: 'revConflict', rev: room.rev });
    const site = siteRow(db.prepare('SELECT * FROM rack_site WHERE id = ?').get(room.siteId));
    touch(site?.corpId);
    ensureBaseline(db, site?.corpId);
    const racksById = new Map(db.prepare('SELECT * FROM rack_rack WHERE room_id = ?').all(room.id).map((r) => [r.id, rackRow(r)]));
    const placesOf = (rackId) => db.prepare('SELECT * FROM rack_place WHERE rack_id = ?').all(rackId).map(placeRow);
    const out = fn({ db, room, corpId: site?.corpId || '', racksById, placesOf });
    // 1회차 점검 정확성 1: 바뀐 것이 없으면 rev · 판 · 이력을 만들지 않는다 — 제자리 저장 30번이 판 30개를 채워 실제 변경의 되돌릴 지점을 밀어냈다.
    if (out.noop) return { ...(out.result || {}), rev: room.rev, unchanged: true };
    const next = room.rev + 1;
    db.prepare('UPDATE rack_room SET rev = ?, updated_at = ? WHERE id = ?').run(next, Date.now(), room.id);
    log(db, { user, corpId: site?.corpId || '', roomId: room.id, action: out.action, detail: out.detail, tags: out.tags });
    return { ...(out.result || {}), rev: next };
  });
}

export function addRack({ roomId, rev, user, input }) {
  return roomWrite(roomId, rev, user, ({ db, room, racksById }) => {
    if (racksById.size >= LIMITS.maxRacksPerRoom) fail(409, `전산실 하나에 랙은 ${LIMITS.maxRacksPerRoom}개까지입니다.`);
    if (nameTaken([...racksById.values()], input.name)) fail(409, '같은 이름의 랙이 이 전산실에 이미 있습니다.');
    let heightU = input.heightU;
    if (input.typeId) {
      const t = typeRow(db.prepare('SELECT * FROM rack_type WHERE id = ?').get(input.typeId));
      if (!t) fail(400, '랙 종류를 찾지 못했습니다.');
      heightU = t.heightU;
    }
    // 19회차 반증 S19-4: 높이가 정수가 아니면(입력 정리가 놓친 경로) SQLite 바인드 오류 → 500 이 아니라 400 으로 막는다.
    if (!Number.isInteger(heightU)) fail(400, `랙 높이는 ${LIMITS.minHeightU}~${LIMITS.maxHeightU}U 정수입니다.`);
    const id = newId();
    const sort = racksById.size ? Math.max(...[...racksById.values()].map((r) => r.sort)) + 1 : 0;
    db.prepare('INSERT INTO rack_rack (id,room_id,name,row_name,type_id,height_u,role,pdu_a,pdu_b,sort) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, room.id, input.name, input.row || '', input.typeId || '', heightU, input.role || '', input.pduA || 0, input.pduB || 0, sort);
    return { result: { id }, action: 'rack.add', detail: `${input.row ? `${input.row} 줄 ` : ''}${input.name} · ${heightU}U` };
  });
}

export function updateRack({ roomId, rev, user, id, input }) {
  return roomWrite(roomId, rev, user, ({ db, racksById, placesOf }) => {
    const cur = racksById.get(id);
    if (!cur) fail(404, '랙을 찾지 못했습니다.');
    const next = { ...cur, ...input };
    // 반증 F8: 높이만 고치고 종류를 고르지 않았으면 '직접 높이' 로 본다(종류의 높이와 어긋난 채 종류 이름이 남지 않게).
    if (input.heightU != null && !input.typeId) next.typeId = '';
    if (input.name != null) {
      const verdict = renameVerdict([...racksById.values()], cur.name, input.name, id);
      if (verdict === 'taken') fail(409, '같은 이름의 랙이 이 전산실에 이미 있습니다.');
      if (verdict === 'same') next.name = cur.name;   // 바꾸지 않은 이름(폭만 다른 쌍둥이 포함)은 그대로 — 다른 칸의 고치기를 막지 않는다(7회차 C1)
    }
    if (input.typeId) {
      const t = typeRow(db.prepare('SELECT * FROM rack_type WHERE id = ?').get(input.typeId));
      if (!t) fail(400, '랙 종류를 찾지 못했습니다.');
      next.heightU = t.heightU;
    }
    if (!Number.isInteger(next.heightU)) fail(400, `랙 높이는 ${LIMITS.minHeightU}~${LIMITS.maxHeightU}U 정수입니다.`);   // 19회차 반증 S19-4 — addRack 과 같은 막음
    const over = overflowOnResize(placesOf(id), next.heightU);
    if (over.length) fail(409, `높이를 ${next.heightU}U 로 줄이면 장비 ${over.length}대가 랙 밖으로 나갑니다 — 장비를 먼저 옮기세요.`, { overflow: over });
    const stored = { name: next.name, row: next.row || '', typeId: next.typeId || '', heightU: next.heightU, role: next.role || '', pduA: next.pduA || 0, pduB: next.pduB || 0 };
    if (Object.keys(stored).every((k) => stored[k] === cur[k])) return { noop: true, result: { id } };
    db.prepare('UPDATE rack_rack SET name=?, row_name=?, type_id=?, height_u=?, role=?, pdu_a=?, pdu_b=? WHERE id=?')
      .run(next.name, next.row || '', next.typeId || '', next.heightU, next.role || '', next.pduA || 0, next.pduB || 0, id);
    return { result: { id }, action: 'rack.update', detail: `${cur.name}${cur.name !== next.name ? ` → ${next.name}` : ''} · ${next.heightU}U` };
  });
}

/** 랙 삭제 — 장비가 남아 있으면 거절(장비를 조용히 지우지 않는다). */
export function removeRack({ roomId, rev, user, id }) {
  return roomWrite(roomId, rev, user, ({ db, racksById, placesOf }) => {
    const cur = racksById.get(id);
    if (!cur) fail(404, '랙을 찾지 못했습니다.');
    const n = placesOf(id).length;
    if (n) fail(409, `장비 ${n}대가 남아 있어 랙을 지울 수 없습니다 — 장비를 먼저 옮기거나 빼세요.`);
    db.prepare('DELETE FROM rack_rack WHERE id = ?').run(id);
    return { result: { id }, action: 'rack.remove', detail: cur.name };
  });
}

const where = (p) => `U${p.uStart}${p.uSize > 1 ? `–${p.uStart + p.uSize - 1}` : ''}${p.face === 'front' ? '(앞)' : p.face === 'rear' ? '(뒤)' : ''}`;
// 반증 F1: 이력 detail 은 범위 비관리자에게도 나간다 — 시리얼을 싣지 않는다(이름이 없으면 '이름 없는 장비').
const nameOf = (p) => p.label || '이름 없는 장비';

/** 이 배치의 시리얼 키(본 시리얼 + 추가 시리얼). */
// ── 법인별 시리얼 기록(가림 재료 — 1회차 반증 B-2) ──
//   시리얼을 가리는 판본은 표시 이름 · 이력 · 판 글에서 '그 법인 원장의 시리얼' 을 걷어 낸다. 지금 원장에 있는 시리얼만 재료로 쓰면
//   ① 원장에서 뺀 장비 ② 글이 쓰인 **뒤에** 시리얼을 넣은 장비(놓을 때는 빈칸)의 옛 글이 가려지지 않는다 — 한 번이라도 원장에 있었던 시리얼의 비교 키를 법인별로 남긴다.
//   (장비 수만큼만 는다 · 지우지 않는다 · 응답에 싣지 않는다)
const SEEN_META = 'seenKeys'; const SEEN_VER = 6;   // 2 = 비교 키가 폭에 무관해졌다 · 3 = 보이지 않는 글자도 지운다(9회차 R9C-2) · 4 = 글자 허용 목록 밖 글자를 공백으로 보는 눈(51회차 R51S-2) · 5 = 허용 목록 블록 통째 · NFC · 결합 문자 지움(52회차) · 6 = NFC 앞 결합 문자 연속 30자 상한(53회차 R53L-1) — 다시 채워 새 키를 더한다(옛 키는 남겨 둔다)
let _seenReady = false;   // 이 핸들에서 시리얼 기록 채우기가 끝났는가(열 때 실패했으면 false — corpSerials 가 다시 시도한다)
let _seenRetryAt = 0;
let _seenWait = 0;        // 그 간격의 길이(inRetryWindow — 간격을 건 시각 = _seenRetryAt - _seenWait)
let _seenFails = 0;       // 읽을 때 다시 채우기가 이어서 실패한 횟수(간격을 늘리는 데 쓴다 — 성공 · 다시 열기에 0)
const SEEN_RETRY_MAX_DOUBLINGS = 5;   // 30초 × 2^5 = 16분
/**
 * 열 때 시리얼 기록을 채우지 못했으면(업그레이드로 판이 바뀐 직후의 잠금 · 디스크 가득 · I/O 오류) 간격이 지났을 때 다시 채운다.
 *   실패가 이어지면 간격을 두 배씩 늘린다(30초 → 1분 → … 최대 16분): 채우기는 판 전부를 풀어 읽은 **뒤에야** 쓰기에서 실패하므로(디스크 가득 등),
 *   고정 30초면 그동안 범위 계정 조회 한 건이 30초마다 그 비용을 통째로 치른다(4회차 점검 성능 1 — 장비 5,600대 · 판 420개에서 재시도 1회 0.4~0.5초 실측).
 *   다시 채우면 법인 시리얼 재료가 쓰기 없이 늘어난다 — 모든 법인 번호를 올린다(법인 시리얼 색인 캐시 · 진행 중인 조회 계정 읽기가 다시 만든다 · 13회차 L13-1).
 *   14회차 R14L-1(재현): 이 시도가 `corpSerials` 안에만 있었는데 13회차의 법인 시리얼 색인 캐시는 표가 같으면 `corpSerials` 를 부르지 않아,
 *   쓰기가 없는 법인에서 시도가 영영 돌지 않았다(판에만 남은 옛 시리얼이 22분 넘게 조회 계정에 원문) — 캐시도 꺼내기 **앞**에 이것을 부른다(`retrySeenBackfill`).
 */
function retrySeenWith(db) {
  if (_seenReady || inRetryWindow(Date.now(), _seenRetryAt, _seenWait)) return;
  try { tx(db, () => backfillSeen(db)); _seenReady = true; _seenFails = 0; bumpLedger(null); } catch (e) {
    const wait = KEYS_RETRY_MS * 2 ** Math.min(_seenFails, SEEN_RETRY_MAX_DOUBLINGS); _seenFails += 1;
    _seenRetryAt = Date.now() + wait; _seenWait = wait;
    console.warn(`[rack-db] 시리얼 기록(가림 재료)을 채우지 못했습니다 — ${Math.round(wait / 1000)}초 뒤 다시 시도합니다:`, e.message);
  }
}
/** 시리얼 기록 다시 채우기(때가 되었을 때만 — 위 `retrySeenWith`). 법인 시리얼 색인 캐시가 꺼내기 앞에 부른다(14회차 R14L-1). */
export async function retrySeenBackfill() {
  if (_seenReady || inRetryWindow(Date.now(), _seenRetryAt, _seenWait)) return;
  retrySeenWith(await need());
}
/** 시리얼 기록이 이 핸들에서 채워졌는가(진단 · 시험). */
export const seenReady = () => _seenReady;
/** 시험용 — 시리얼 기록을 '아직 채우지 못함' 으로 붙잡는다(on=false 면 놓아 다음 읽기가 다시 채운다 · 33회차 R33S-1 의 못 읽음 갈래). */
export function _holdSeenForTest(on = true) { if (on) { _seenReady = false; _seenRetryAt = Number.MAX_SAFE_INTEGER; _seenWait = Number.MAX_SAFE_INTEGER; } else { _seenRetryAt = 0; _seenWait = 0; } }   // 간격 길이도 함께(inRetryWindow — 길이 0 이면 '시계 역행' 으로 보고 곧바로 다시 채운다)
function seeSerials(db, corpId, keys) {
  if (!corpId || !keys || !keys.size) return;
  const ins = db.prepare('INSERT OR IGNORE INTO rack_serial_seen (corp_id, key) VALUES (?, ?)');
  for (const k of keys) ins.run(corpId, k);
}
function backfillSeen(db) {
  // 키를 법인별 집합으로 먼저 모아 **새 키만** 넣는다 — 판 30개에 같은 장비가 되풀이되므로 장비마다 넣으면 시도의 97% 가 중복이다
  //   (3회차 점검 성능 4 실측: 장비 70,230대 · 판 420개에서 넣기 시도 253만 회 3.7초 → 집합으로 모으면 0.15초).
  const byCorp = new Map();
  const add = (c, k) => { let g = byCorp.get(c); if (!g) { g = new Set(); byCorp.set(c, g); } g.add(k); };
  for (const r of db.prepare(`SELECT t.corp_id AS c, p.serial AS serial, p.extra_serials AS extra_serials FROM rack_place p JOIN rack_rack r ON r.id = p.rack_id
    JOIN rack_room m ON m.id = r.room_id JOIN rack_site t ON t.id = m.site_id WHERE p.serial <> '' OR p.extra_serials <> '[]'`).all()) {
    for (const k of keysOf(placeRow({ ...r, serial_key: '' }))) add(r.c, k);
  }
  for (const v of db.prepare('SELECT corp_id AS c, data FROM rack_version').all()) {
    const snap = unpackSnap(v.data, v.c);
    for (const p of snap?.places || []) for (const k of keysOf(p)) add(v.c, k);
  }
  const ins = db.prepare('INSERT OR IGNORE INTO rack_serial_seen (corp_id, key) VALUES (?, ?)');
  for (const [c, g] of byCorp) for (const k of g) ins.run(c, k);
  db.prepare('INSERT INTO rack_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(SEEN_META, SEEN_VER);
}

// ── 시리얼 키 색인(개선 2 — 2026-11-26 사용자 요청) ──
//   예전 중복 검사는 쓰기마다 법인 장비 전부를 읽고 행마다 추가 시리얼 JSON 을 풀었다(5,000대 법인 약 10ms · 전산실 조회의 placedSerialKeys 도 같은 훑기).
//   rack_place_key(key, place_id) 에 장비마다 비교 키(주 시리얼 + 추가 시리얼 · serialKeyOf)를 둔다 — 장비 행을 쓰는 곳(놓기 · 고치기 · 빼기 · 되돌리기)이
//   같은 트랜잭션에서 `setPlaceKeys` 로 맞춘다. 색인이 없던 원장은 열 때 한 번 채운다(rack_meta placeKeys).
const PLACE_KEYS_META = 'placeKeys'; const PLACE_KEYS_VER = 6;   // 2 = 2026-11-27 비교 키가 폭에 무관해졌다 · 3 = 보이지 않는 글자도 지운다(9회차 R9C-2) · 4 = 글자 허용 목록 눈(51회차 R51S-2 — `layout.js serialKeyOf` · 키 칸 · 색인을 다시 만든다) · 5 = 52회차 눈(블록 통째 · NFC · 결합 문자 지움) · 6 = 53회차 결합 문자 연속 상한
/** 시험 · 점검용 — 원장 옆 표들의 판 번호(키 함수가 바뀌면 올린다 — 열 때 다시 채운다). */
export const RACK_META_VERSIONS = Object.freeze({ seenKeys: SEEN_VER, placeKeys: PLACE_KEYS_VER });
let _keysReady = false;   // 이 핸들에서 색인이 원장과 맞춰졌는가(열 때 채우기에 실패했으면 false — 1회차 점검 정확성 4)
let _keysRetryAt = 0;     // 다시 채우기가 실패했으면 이 시각까지는 다시 시도하지 않는다(그동안은 원장 훑기로 판정)
const KEYS_RETRY_MS = 30_000;
/**
 * 색인을 쓸 수 있는가. 열 때 채우지 못했으면(잠금 · 디스크 오류) 여기서 다시 채운다 — 그래도 못 하면 false 를 돌려주고 부르는 쪽이 원장 훑기로 판정한다
 * (예전엔 빈 색인으로 계속 돌아 놓인 서버가 미배치로 보이고 같은 시리얼이 두 자리에 들어갔다). `inTx` = 이미 쓰기 트랜잭션 안(SAVEPOINT 로 감싼다).
 */
function keysUsable(db, inTx) {
  if (_keysReady) return true;
  // 2회차 점검 성능 5: 실패가 이어지는 동안(다른 연결의 잠금 · 고장 난 색인 표) 요청마다 다시 시도하면 조회 1회가 잠금 대기 3초를 통째로 물고 경고가 줄줄이 찍혔다 —
  //   한 번 실패하면 KEYS_RETRY_MS 동안은 훑기로만 답한다(경고도 그때 한 번).
  if (inRetryWindow(Date.now(), _keysRetryAt, KEYS_RETRY_MS)) return false;
  try {
    if (inTx) {
      db.exec('SAVEPOINT rack_keys');
      try { rebuildPlaceKeys(db); db.exec('RELEASE rack_keys'); } catch (e) {
        // SAVEPOINT 로 되돌리지 못하면(‘no such savepoint’) 바깥 쓰기 트랜잭션이 통째로 사라진 것이다 — 표식을 달아 올린다.
        //   `db.isTransaction` 은 Node 22.16 에 생긴 속성이라 그 전 버전(engines 는 22.5 부터)에서는 undefined 다(3회차 점검 정확성 2).
        try { db.exec('ROLLBACK TO rack_keys'); db.exec('RELEASE rack_keys'); } catch { e.rackTxLost = true; }
        throw e;
      }
    } else tx(db, () => rebuildPlaceKeys(db));
    _keysReady = true;
  } catch (e) {
    // 1회차 반증 C-1: 디스크 가득 · I/O 오류는 SQLite 가 **쓰기 트랜잭션 전체**를 스스로 되돌린다 — 그 상태로 쓰기를 이어 가면 변경이 트랜잭션 밖에서 하나씩 확정된다
    //   (재현: places · rev · 판 · 이력이 늘고 응답은 500). 트랜잭션이 사라졌으면 훑기로 넘어가지 않고 오류를 올려 이 쓰기를 멈춘다.
    _keysRetryAt = Date.now() + KEYS_RETRY_MS;
    if (inTx && (e?.rackTxLost === true || db.isTransaction === false)) throw e;
    console.warn(`[rack-db] 시리얼 키 색인을 다시 만들지 못했습니다 — ${Math.round(KEYS_RETRY_MS / 1000)}초 동안 원장을 훑어 판정합니다:`, e.message);
  }
  return _keysReady;
}
function setPlaceKeys(db, placeId, keys) {
  if (!_keysReady) return;   // 아직 못 채운 색인 — 다음 keysUsable 이 원장에서 통째로 다시 만든다(여기서 조각만 넣으면 '채워진 것처럼' 보인다)
  db.prepare('DELETE FROM rack_place_key WHERE place_id = ?').run(placeId);
  if (!keys || !keys.size) return;
  const ins = db.prepare('INSERT OR IGNORE INTO rack_place_key (key, place_id) VALUES (?, ?)');
  for (const k of keys) ins.run(k, placeId);
}
function rebuildPlaceKeys(db) {
  db.exec('DELETE FROM rack_place_key');
  const ins = db.prepare('INSERT OR IGNORE INTO rack_place_key (key, place_id) VALUES (?, ?)');
  const fix = db.prepare('UPDATE rack_place SET serial_key = ? WHERE id = ?');
  // 장비 행의 키 칸(serial_key — 등록 서버와 잇는 키)도 지금 키 함수로 맞춘다(키 함수가 바뀐 판에서 옛 키가 남지 않게).
  for (const r of db.prepare("SELECT id, serial, serial_key, extra_serials FROM rack_place WHERE serial <> '' OR serial_key <> '' OR extra_serials <> '[]'").all()) {
    const k0 = serialKeyOf(r.serial);
    if (k0 !== r.serial_key) fix.run(k0, r.id);
    for (const k of keysOf(placeRow({ ...r, serial_key: '' }))) ins.run(k, r.id);
  }
  db.prepare('INSERT INTO rack_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(PLACE_KEYS_META, PLACE_KEYS_VER);
}

function keysOf(p) {
  const out = new Set();
  const k = serialKeyOf(p.serial); if (k) out.add(k);
  for (const x of p.extraSerials || []) { const kx = serialKeyOf(x); if (kx) out.add(kx); }
  return out;
}
/**
 * 반증 F7: 같은 법인 원장에 같은 시리얼이 두 자리에 있으면 거절한다 — 한 장비가 두 곳에 '연결됨' 으로 보이면 어느 쪽이 맞는지 알 수 없다.
 * (법인 안 모든 데이터센터 · 전산실을 본다 · 자기 자신은 뺀다)
 */
function serialClash(db, corpId, keys, ignoreId = '') {
  if (!keys.size) return null;
  if (!keysUsable(db, true)) return serialClashScan(db, corpId, keys, ignoreId);
  const q = db.prepare(`SELECT p.id, p.label, r.name AS rack, m.name AS room FROM rack_place_key k JOIN rack_place p ON p.id = k.place_id
    JOIN rack_rack r ON r.id = p.rack_id JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id
    WHERE k.key = ? AND s.corp_id = ? AND k.place_id <> ? LIMIT 1`);
  let hit = null;
  for (const k of keys) { const r = q.get(k, corpId, ignoreId); if (r) { hit = { id: r.id, where: `${r.room} › ${r.rack}`, label: r.label || '이름 없는 장비' }; break; } }
  if (SELF_CHECK() && !!hit !== !!serialClashScan(db, corpId, keys, ignoreId)) throw new Error('[rack-db] 자기 점검: 시리얼 키 색인의 중복 판정이 원장 훑기와 다릅니다');
  return hit;
}
/** 색인 없이 원장을 훑는 예전 판정 — 자기 점검(RACK_SELF_CHECK=1)에서만 색인 결과와 대조한다. */
function serialClashScan(db, corpId, keys, ignoreId = '') {
  const rows = db.prepare(`SELECT p.id, p.label, p.serial AS s, p.extra_serials AS x, r.name AS rack, m.name AS room FROM rack_place p
    JOIN rack_rack r ON r.id = p.rack_id JOIN rack_room m ON m.id = r.room_id JOIN rack_site s ON s.id = m.site_id WHERE s.corp_id = ?`).all(corpId);
  for (const r of rows) {
    if (r.id === ignoreId) continue;
    const k0 = serialKeyOf(r.s || '');   // 저장된 키 칸이 아니라 지금 키 함수로(7회차 C8 — 위 placeRow 와 같은 까닭)
    const theirs = new Set(k0 ? [k0] : []);
    try { for (const x of JSON.parse(r.x || '[]')) { const kx = serialKeyOf(x); if (kx) theirs.add(kx); } } catch { /* */ }
    for (const k of keys) if (theirs.has(k)) return { id: r.id, where: `${r.room} › ${r.rack}`, label: r.label || '이름 없는 장비' };
  }
  return null;
}

export function addPlace({ roomId, rev, user, rackId, input }) {
  return roomWrite(roomId, rev, user, ({ db, racksById, placesOf, corpId }) => {
    const rack = racksById.get(rackId);
    if (!rack) fail(404, '랙을 찾지 못했습니다.');
    const places = placesOf(rackId);
    if (places.length >= LIMITS.maxPlacesPerRack) fail(409, `랙 하나에 장비는 ${LIMITS.maxPlacesPerRack}대까지입니다.`);
    const issue = placementIssue(rack, places, input);
    if (issue) fail(409, issue.reason, { code: issue.code, withId: issue.withId });
    const dup = serialClash(db, corpId, keysOf(input));
    if (dup) fail(409, `같은 시리얼이 이미 ${dup.where} 의 ${dup.label} 에 있습니다 — 한 장비를 두 자리에 둘 수 없습니다.`, { code: 'serialDup', withId: dup.id });
    const id = newId();
    db.prepare(`INSERT INTO rack_place (id,rack_id,face,u_start,u_size,kind,label,model,serial,serial_key,extra_serials,note,rated_w,op_w,weight_kg,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, rackId, input.face, input.uStart, input.uSize, input.kind, input.label || '', input.model || '', input.serial || '',
        serialKeyOf(input.serial), JSON.stringify(input.extraSerials || []), input.note || '', input.ratedW ?? null, input.opW ?? null, input.weightKg ?? null, Date.now());
    setPlaceKeys(db, id, keysOf(input));
    seeSerials(db, corpId, keysOf(input));
    return { result: { id }, action: 'place.add', detail: `${nameOf(input)} → ${rack.name} ${where(input)}`, tags: serialsOf(input) };
  });
}

/** 장비 고치기 · 옮기기 — input 에 있는 필드만 바꾼다. rackId 가 오면 다른 랙으로 옮긴다(같은 전산실 안). */
export function updatePlace({ roomId, rev, user, id, rackId = '', input }) {
  return roomWrite(roomId, rev, user, ({ db, racksById, placesOf, corpId }) => {
    const curRow = db.prepare('SELECT * FROM rack_place WHERE id = ?').get(id);
    const cur = placeRow(curRow);
    if (!cur || !racksById.has(cur.rackId)) fail(404, '장비를 찾지 못했습니다.');
    const toRackId = rackId || cur.rackId;
    const rack = racksById.get(toRackId);
    if (!rack) fail(404, '옮길 랙을 이 전산실에서 찾지 못했습니다.');
    const next = { ...cur, ...input, rackId: toRackId };
    // 반증 F4: 고친 결과가 이름도 시리얼도 없는 장비가 되면 거절(새로 놓을 때와 같은 기준).
    if (!next.label && !next.serial) fail(400, '장비 이름이나 시리얼 중 하나는 있어야 합니다.');
    const there = placesOf(toRackId);
    // 반증 F5: 다른 랙으로 옮길 때도 랙당 장비 상한을 지킨다(놓을 때만 보던 상한).
    if (toRackId !== cur.rackId && there.length >= LIMITS.maxPlacesPerRack) fail(409, `랙 하나에 장비는 ${LIMITS.maxPlacesPerRack}대까지입니다.`);
    const issue = placementIssue(rack, there, next, id);
    if (issue) fail(409, issue.reason, { code: issue.code, withId: issue.withId });
    if ('serial' in input || 'extraSerials' in input) {
      const dup = serialClash(db, corpId, keysOf(next), id);
      if (dup) fail(409, `같은 시리얼이 이미 ${dup.where} 의 ${dup.label} 에 있습니다 — 한 장비를 두 자리에 둘 수 없습니다.`, { code: 'serialDup', withId: dup.id });
    }
    const storedP = {
      rackId: toRackId, face: next.face, uStart: next.uStart, uSize: next.uSize, kind: next.kind, label: next.label || '', model: next.model || '', serial: next.serial || '',
      note: next.note || '', ratedW: next.ratedW ?? null, opW: next.opW ?? null, weightKg: next.weightKg ?? null,
    };
    if (Object.keys(storedP).every((k) => storedP[k] === cur[k]) && JSON.stringify(next.extraSerials || []) === JSON.stringify(cur.extraSerials || [])) return { noop: true, result: { id } };
    db.prepare(`UPDATE rack_place SET rack_id=?, face=?, u_start=?, u_size=?, kind=?, label=?, model=?, serial=?, serial_key=?, extra_serials=?, note=?,
      rated_w=?, op_w=?, weight_kg=?, updated_at=? WHERE id=?`)
      .run(toRackId, next.face, next.uStart, next.uSize, next.kind, next.label || '', next.model || '', next.serial || '', serialKeyOf(next.serial),
        JSON.stringify(next.extraSerials || []), next.note || '', next.ratedW ?? null, next.opW ?? null, next.weightKg ?? null, Date.now(), id);
    if ('serial' in input || 'extraSerials' in input) { setPlaceKeys(db, id, keysOf(next)); seeSerials(db, corpId, keysOf(next)); }
    // 데모 반증 2차 N1: 데모(mock)가 넣은 장비의 이름 · 시리얼 · 모델 · 종류 · 추가 시리얼을 사람이 고치면 사람 장비로 본다 — 19회차 L19-2 부터 표시는 지우지 않고
    //   **서명으로** 판정한다(`demoSigOf` — 고친 내용은 서명과 달라 데모가 아니다 · 판 되돌리기로 넣은 그대로가 돌아오면 다시 데모). 자리 · 메모 · 전력 · 무게만 바꾼 것은 그대로 데모.
    //   서명이 없는 옛 표시(열 때 채우지 못한 경우)만 예전처럼 지운다.
    if (['label', 'serial', 'model', 'kind'].some((k) => storedP[k] !== cur[k]) || JSON.stringify(next.extraSerials || []) !== JSON.stringify(cur.extraSerials || [])) {
      db.prepare("DELETE FROM rack_demo WHERE kind = 'place' AND id = ? AND sig IS NULL").run(id);
    }
    const moved = toRackId !== cur.rackId || next.uStart !== cur.uStart || next.face !== cur.face || next.uSize !== cur.uSize;
    const fromRack = racksById.get(cur.rackId);
    return {
      result: { id },
      action: moved ? 'place.move' : 'place.update',
      detail: moved ? `${nameOf(next)}: ${fromRack?.name || ''} ${where(cur)} → ${rack.name} ${where(next)}` : `${nameOf(next)} 정보 수정`,
      tags: serialsOf(cur, next),
    };
  });
}

export function removePlace({ roomId, rev, user, id }) {
  return roomWrite(roomId, rev, user, ({ db, racksById }) => {
    const cur = placeRow(db.prepare('SELECT * FROM rack_place WHERE id = ?').get(id));
    if (!cur || !racksById.has(cur.rackId)) fail(404, '장비를 찾지 못했습니다.');
    db.prepare('DELETE FROM rack_place WHERE id = ?').run(id);
    setPlaceKeys(db, id, null);
    return { result: { id }, action: 'place.remove', detail: `${nameOf(cur)} ← ${racksById.get(cur.rackId)?.name || ''} ${where(cur)}`, tags: serialsOf(cur) };
  });
}

// ───────────────────────── 판 조회 · 되돌리기 ─────────────────────────

/** 한 법인의 판 목록(최신 먼저 · 최대 VERSION_KEEP 개). */
export async function listVersions(corpId, { maskRow = null } = {}) {
  const db = await need();
  return db.prepare('SELECT seq, ts, user, action, detail, counts, tags FROM rack_version WHERE corp_id = ? ORDER BY id DESC LIMIT ?')
    .all(String(corpId || ''), VERSION_KEEP)
    .map((r) => { let c = {}; try { c = JSON.parse(r.counts || '{}'); } catch { c = {}; } return { id: r.seq, ts: r.ts, user: r.user, action: r.action, detail: maskRow ? maskRow(r.detail, rowTags(r.tags), r.action) : r.detail, counts: c }; });
}

/**
 * 판 하나의 차이 두 가지 — ① 이 판에서 바뀐 것(바로 앞 판 → 이 판) ② 되돌리면 바뀌는 것(지금 원장 → 이 판).
 * 판을 읽지 못하면(손상) readable:false. 없거나 다른 법인 판이면 null.
 */
const DETAIL_CACHE = new Map();   // `${corp}\0${판 순번}\0${최신 판 순번}\0${종류 세대}\0${r|-}` → 결과(최근 40개) — 최신 판이 바뀌면 키가 달라져 자연히 버려진다
const DETAIL_CACHE_MAX = 40;
// 26회차 R26L-2(재현): 판 상세는 판 풀기 · 검사 · 차이 두 번이 양보 없는 한 덩어리였고(장비 2만 대 회당 약 0.37초 · 최대 0.53초 정지),
//   비관리자 요청도 응답에서 버릴 '되돌리기 미리 보기'(지금 원장 → 이 판 차이)를 계산했다.
//   이제 ① 원장 읽기는 첫 양보 **앞에서** 모두(한 시점 — 양보 뒤에는 핸들을 만지지 않는다) ② 계산 단계 사이에 양보(15ms 넘게 돌았으면 이벤트 루프 한 바퀴 — nextLoopTurn)
//   ③ 미리 보기는 restore:true(관리자 판본)일 때만 — 그 결과는 restore:false 요청도 쓴다(위 집합) ④ 같은 키의 계산은 하나만(DETAIL_INFLIGHT — 동시 열람이 같은 계산을 겹쳐 돌리지 않게)
//   ⑤ 계산 도중 캐시가 비워졌으면(새 핸들 · 데모 정리) 그 결과를 캐시에 넣지 않는다(DETAIL_GEN).
// 27회차 R27L-1(재현): 양보하는 계산이 여럿 동시에 돌면(서로 다른 판을 잇달아 열기 · 여러 사람) 이벤트 루프 한 바퀴에 계산마다 한 단계씩 이어 붙어
//   정지가 '단계 × 동시 수' 가 되고(장비 2만 대 · 판 10개 동시 최대 1.1초 — 26회차 전 요청당 약 0.5초보다 길다) 판 2~3개씩을 함께 쥐어 힙이 +290MB 였다.
//   이제 ⑥ 계산은 한 번에 하나(DETAIL_GATE — 들어온 순서) — 계산은 모두 주 스레드라 겹쳐 돌려도 빨라지지 않는다 ⑦ 줄 서 있는 동안 받을 사람이 모두 떠나면
//   시작하지 않는다(DETAIL_SKIPPED) — 화면은 판을 바꿔 누르면 앞 요청을 끊는다.
// 28회차 R28L-1 · R28L-2(재현 — 27회차의 '도는 계산도 멈춤' 과 '요청 때 키' 가 만든 것): 줄 선 사이 같은 법인에 쓰기가 끼면 그때 원장으로 계산하고도
//   요청 때 키와 달라 어느 키에도 넣지 않았다 — 한 시점 다시 읽기(stableRead)가 같은 계산을 줄 끝에서 또 했다(장비 2만 대 · 1초마다 쓰기 503 20/30).
//   마지막 요청이 떠나면 도는 계산도 멈춰, 웹 시한으로 끊긴 뒤 다시 보낸 요청이 매번 처음부터 했다(시한을 넘는 규모에서 끝내 받지 못함).
//   단순화(2026-12-08 사용자 결정 — 덧대지 않고 줄 규칙을 줄였다): ⑧ **시작한 계산은 끝까지 돌려 캐시에 넣는다**(떠난 요청은 자기만 빠진다 · 다시 보낸 요청은 합류하거나 캐시로 받는다 ·
//   한 번에 하나라 버려질 수 있는 계산은 많아야 하나) ⑨ 캐시 키는 **계산하는 시점**에 — 원장 읽기(versionDetailRaw 의 첫 양보 앞)와 같은 동기 덩어리에서 정하고,
//   그 키가 이미 캐시에 있으면 계산하지 않는다(키와 읽은 원장이 늘 같은 시점이다).
const DETAIL_INFLIGHT = new Map();   // 요청 때 키 → { run, live(기다리는 요청 수) } — 다시 보낸 같은 요청은 끝날 때까지 여기서 합류한다
let DETAIL_GEN = 0;
function clearDetailCache() { DETAIL_CACHE.clear(); DETAIL_INFLIGHT.clear(); DETAIL_GEN += 1; }
let DETAIL_RUNS = 0;
let DETAIL_SKIPPED = 0;
let DETAIL_ACTIVE = 0; let DETAIL_PEAK = 0;   // 지금 도는 계산 수 · 그 최댓값(시험이 '한 번에 하나' 를 본다)
let DETAIL_GATE = Promise.resolve();
const detailAborted = () => Object.assign(new Error('요청이 끊겨 판 상세를 기다리지 않습니다.'), { code: 'aborted' });
const latestSeqOf = (db, corpId) => db.prepare('SELECT seq FROM rack_version WHERE corp_id = ? ORDER BY id DESC LIMIT 1').get(String(corpId))?.seq ?? 0;
const detailBase = (db, corpId, versionId) => `${corpId}\0${Number(versionId)}\0${latestSeqOf(db, corpId)}\0${typeGen}`;
function cacheDetail(k, r) { DETAIL_CACHE.set(k, r); while (DETAIL_CACHE.size > DETAIL_CACHE_MAX) DETAIL_CACHE.delete(DETAIL_CACHE.keys().next().value); }
/** 시험 전용 — 캐시 키(끝 글자 r = 미리 보기 담음 · - = 안 담음) · 진행 중 계산 수 · 계산한 횟수 · 시작 전에 건너뛴 수. */
export function _detailCacheForTest({ resetPeak = false } = {}) {
  if (resetPeak) DETAIL_PEAK = DETAIL_ACTIVE;
  return { keys: [...DETAIL_CACHE.keys()].map((k) => k.split("\0")), inflight: DETAIL_INFLIGHT.size, runs: DETAIL_RUNS, skipped: DETAIL_SKIPPED, active: DETAIL_ACTIVE, peak: DETAIL_PEAK };
}
/** 시험 전용 — 줄을 붙잡는다(돌려준 함수를 부를 때까지 뒤에 선 계산이 시작하지 않는다). 계산 시간에 기대지 않고 '줄 선 사이' 를 만든다(28회차 R28W 추정 — 빠른 기계). */
export function _holdDetailGateForTest() {
  let release; const hold = new Promise((r) => { release = r; });
  DETAIL_GATE = DETAIL_GATE.then(() => hold);
  return release;
}
function startDetailRun(key, corpId, versionId, restore) {
  const ent = { live: 0, run: null };   // live = 지금 기다리는 요청 수
  // ⑦ 시작 전이고 받을 요청이 없으면 건너뛴다 — 진행 표에서 **판정과 같은 동기 덩어리에서** 뺀다(29회차 R29S-1 — 재현: 던진 뒤 finally 가 지우기까지
  //   몇 마이크로태스크 사이에 같은 키로 들어온 요청이 이 항목에 합류해 남의 '끊김' 거절을 받았고, 라우트는 그 요청에 응답하지 않았다)
  const skip = () => { DETAIL_SKIPPED += 1; if (DETAIL_INFLIGHT.get(key) === ent) DETAIL_INFLIGHT.delete(key); throw detailAborted(); };
  const job = async () => {
    if (ent.live === 0) skip();
    const db = await need();
    if (ent.live === 0) skip();
    // ⑨ 이 시점의 키 — 아래 versionDetailRaw 의 원장 읽기와 같은 동기 덩어리(그 사이에 await 를 넣지 말 것)
    const base = detailBase(db, corpId, versionId);
    const hit = DETAIL_CACHE.get(`${base}\0r`) || (restore ? null : DETAIL_CACHE.get(`${base}\0-`));
    if (hit) return hit;
    const gen = DETAIL_GEN;
    DETAIL_ACTIVE += 1; DETAIL_PEAK = Math.max(DETAIL_PEAK, DETAIL_ACTIVE);
    try {
      const r = await versionDetailRaw(db, corpId, versionId, { restore });
      if (r && gen === DETAIL_GEN) cacheDetail(`${base}\0${restore ? 'r' : '-'}`, r);   // 계산 도중 캐시가 비워졌으면(새 핸들 · 데모 정리) 넣지 않는다
      return r;
    } finally { DETAIL_ACTIVE -= 1; }
  };
  const p = DETAIL_GATE.then(job, job);
  DETAIL_GATE = p.then(() => {}, () => {});
  ent.run = p.finally(() => { if (DETAIL_INFLIGHT.get(key) === ent) DETAIL_INFLIGHT.delete(key); });
  ent.run.catch(() => {});   // 기다리는 요청이 하나도 붙지 않은 채 건너뛰어도(이미 끊긴 첫 요청) 처리되지 않은 거절이 되지 않게 — 요청마다 자기 거절은 joinDetailRun 이 받는다
  DETAIL_INFLIGHT.set(key, ent);
  return ent;
}
/** 진행 중 계산에 합류 — 신호가 끊기면 **이 요청만** 빠진다(거절 code aborted). 계산은 건드리지 않는다(⑦ 시작 전이고 남은 요청이 없으면 그 차례에 건너뛴다 · ⑧ 시작했으면 끝까지). */
function joinDetailRun(ent, signal) {
  if (signal?.aborted) return Promise.reject(detailAborted());   // 이미 끊긴 요청은 기다리는 수에 넣지 않는다
  ent.live += 1;
  if (!signal) return ent.run;   // 끊을 수 없는 요청 — 계산이 끝날 때까지 남는다
  return new Promise((resolve, reject) => {
    let left = false;
    const leave = () => { if (left) return false; left = true; ent.live -= 1; signal.removeEventListener('abort', onAbort); return true; };
    function onAbort() { if (leave()) reject(detailAborted()); }
    signal.addEventListener('abort', onAbort, { once: true });
    ent.run.then((r) => { if (leave()) resolve(r); }, (e) => { if (leave()) reject(e); });
  });
}
/**
 * @param {object} [o] 비관리자 판본의 가림 함수(routes/api/rack.js textMaskOf) — 캐시에는 가리지 않은 결과를 두고, 꺼낸 사본에 요청마다 적용한다.
 * @param {(detail:string, tags:string[]|null, action:string)=>string} [o.maskRow]  판 글(version.detail)
 * @param {(name:string, tags:string[])=>string} [o.maskItem]  차이 항목 이름(장비면 그 장비의 시리얼을 함께 넘긴다)
 * @param {AbortSignal|null} [o.signal]  받을 사람이 떠나면 이 요청만 빠진다(거절 code aborted — 28회차: 시작한 계산은 끝까지 돌아 캐시에 든다)
 * 캐시 안의 `_tags`(시리얼 원문)는 **여기서 반드시 지우고** 돌려준다 — 이 함수가 유일한 출구다.
 */
export async function versionDetail(corpId, versionId, { maskRow = null, maskItem = null, restore = true, signal = null } = {}) {
  if (signal?.aborted) throw detailAborted();
  const db = await need();
  const base = detailBase(db, corpId, versionId);
  const fullKey = `${base}\0r`; const key = restore ? fullKey : `${base}\0-`;
  let raw = DETAIL_CACHE.get(fullKey) || DETAIL_CACHE.get(key);   // 미리 보기를 담은 결과는 담지 않은 요청도 쓴다
  if (!raw) {
    const ent = DETAIL_INFLIGHT.get(fullKey) || DETAIL_INFLIGHT.get(key) || startDetailRun(key, corpId, versionId, restore);
    raw = await joinDetailRun(ent, signal);
  }
  if (!raw) return raw;
  const out = structuredClone(raw);
  if (maskRow) out.version.detail = maskRow(out.version.detail, out.version._tags, out.version.action);
  delete out.version._tags;
  for (const part of [out.changes, out.restore]) {
    for (const it of part?.items || []) { if (maskItem) it.name = maskItem(it.name, it._tags || []); delete it._tags; }
  }
  return out;
}
async function versionDetailRaw(db, corpId, versionId, { restore = true } = {}) {
  // 원장 읽기는 모두 여기서(첫 양보 앞 — 한 시점 · 부르는 쪽이 같은 동기 덩어리에서 캐시 키를 정한다). 아래 계산은 읽은 값만 쓴다.
  const v = db.prepare('SELECT id, seq, ts, user, action, detail, data, tags FROM rack_version WHERE seq = ? AND corp_id = ?').get(Number(versionId), String(corpId));
  if (!v) return null;
  DETAIL_RUNS += 1;
  const prev = db.prepare('SELECT data FROM rack_version WHERE corp_id = ? AND id < ? ORDER BY id DESC LIMIT 1').get(String(corpId), v.id);
  const cur = currentSnapshot(db, corpId);
  // 50회차 R50W-2: 미리 보기를 계산한 원장의 최신 판 번호(같은 동기 덩어리 — 캐시 키 `detailBase` 의 그 값) — 화면은 되돌리기의 expectLatestId 로 **이 값**을 보낸다.
  //   목록 다시 읽기(되돌리기 신호)가 최신 판 번호만 바꾸고 미리 보기는 옛것인 채 확인하면 서버 대조를 통과했다(49회차 R49W-3 ② 고침의 회귀).
  const restoreBase = latestSeqOf(db, corpId);
  const typeIds = restore ? new Set(db.prepare('SELECT id FROM rack_type').all().map((r) => r.id)) : null;
  let last = performance.now();
  const step = async () => {   // 단계 사이 양보(26회차) — 시작한 계산은 끝까지 간다(28회차 ⑧ — 멈추지 않는다)
    if (performance.now() - last < 15) return;
    await nextLoopTurn(); last = performance.now();
  };
  const snap = unpackSnap(v.data, corpId);
  const head = { id: v.seq, ts: v.ts, user: v.user, action: v.action, detail: v.detail, _tags: rowTags(v.tags) };
  if (!snap) return { version: head, readable: false, restoreBase };
  await step();
  const prevSnap = prev ? unpackSnap(prev.data, corpId) : null;
  await step();
  // 지금 원장은 미리 보기가 없어도 검사한다 — 차이 항목의 시리얼(_tags · 가림 재료)에 지금 값도 넣는다(예전과 같은 가림)
  const now = validateSnapshot(cur, corpId);
  await step();
  // 차이 항목(장비)마다 그 장비의 시리얼을 `_tags` 로 붙여 둔다 — 판 세 개(앞 · 이 판 · 지금)에 있는 값 전부(지금 원장에 없는 옛 장비 포함).
  //   versionDetail 이 가림 함수에 넘기고 지운다(응답에 싣지 않는다).
  const serialsById = new Map();
  for (const sn of [prevSnap, snap, now]) for (const p of sn?.places || []) {
    const xs = [p.serial, ...(p.extraSerials || [])].filter(Boolean);
    if (xs.length) serialsById.set(p.id, [...new Set([...(serialsById.get(p.id) || []), ...xs])]);
  }
  const hide = (d) => (d ? { ...d, items: d.items.map((it) => (it.type === 'place' ? { ...it, _tags: serialsById.get(it.id) || [] } : it)) } : d);
  await step();
  const changes = prevSnap ? hide(diffSnapshots(prevSnap, snap)) : null;
  await step();
  // 되돌리면 실제로 들어갈 모습(점검 C10) — 관리자 판본만(비관리자 응답은 restore 를 싣지 않는다 · 2026-11-27 P2)
  const restoreDiff = restore && now ? hide(diffSnapshots(now, restorableSnapshot(snap, (id) => typeIds.has(id)))) : null;
  return {
    version: head, readable: true, counts: countsOf(snap), changes,
    prevUnreadable: !!prev && !prevSnap,   // 점검 C13: 앞 판이 '없음' 과 '손상' 을 가른다(화면이 '가장 오래된 판' 으로 잘못 설명했다)
    restore: restoreDiff, restoreBase,
    // 51회차 R51L-1: 미리 보기를 계산한 종류 상태의 표지(위 typeIds — restoreBase 와 같은 동기 덩어리) — 화면은 되돌리기의 expectTypes 로 이 값을 보낸다(관리자 판본만).
    ...(restore ? { restoreTypes: missingTypesSig(snap, (id) => typeIds.has(id)) } : {}),
  };
}

/**
 * 법인 원장을 고른 판의 모습으로 되돌린다(한 트랜잭션 — 지우기 · 다시 넣기 · 판 · 이력이 함께).
 *  · expectLatestId: 화면이 본 최신 판 id — 그 사이 누가 바꿨으면 409(덮어쓰지 않는다).
 *  · 판 안의 id 가 다른 법인 자료와 겹치면 거절(다른 법인 원장을 건드리지 않는다).
 *  · 랙 종류가 그 사이 지워졌으면 그 랙은 '직접 높이' 로(높이는 판 값 그대로).
 *  · 전산실 rev 는 새 값으로 올린다 — 열려 있던 편집 화면은 다음 저장에서 충돌로 최신을 다시 불러온다.
 *  · 되돌리기 자체도 새 판으로 남는다(되돌리기를 되돌릴 수 있다).
 */
export async function restoreVersion({ corpId, versionId, expectLatestId, expectTypes, user }) {
  const db = await need();
  return ledgerTx(db, (touch) => {
    touch(corpId);
    const latest = db.prepare('SELECT id, seq FROM rack_version WHERE corp_id = ? ORDER BY id DESC LIMIT 1').get(corpId);
    if (!latest) fail(404, '이 법인에는 저장된 판이 없습니다.');
    // 판 번호는 법인별 순번(seq — 19회차 S19-3) · 같은 판인지는 표의 id 로 가른다
    if (!Number.isInteger(expectLatestId) || expectLatestId !== latest.seq) {
      fail(409, '그 사이 이 법인의 랙 실장도가 바뀌었습니다 — 판 목록을 다시 불러온 뒤 고르세요.', { code: 'versionConflict', latestId: latest.seq });
    }
    const v = db.prepare('SELECT id, seq, ts, data FROM rack_version WHERE seq = ? AND corp_id = ?').get(Number(versionId), corpId);
    if (!v) fail(404, '판을 찾지 못했습니다.');
    if (v.id === latest.id) fail(409, '고른 판이 지금 원장과 같은 최신 판입니다.', { code: 'versionSame' });
    const snap = unpackSnap(v.data, corpId);
    if (!snap) fail(409, '이 판을 읽지 못했습니다(손상) — 되돌리지 않았습니다.', { code: 'versionUnreadable' });
    // 51회차 R51L-1: 미리 보기를 계산한 뒤 랙 종류가 지워졌으면(판을 만들지 않는 변화 — 최신 판 번호로는 못 본다) 되돌리지 않는다.
    //   화면은 판 상세의 restoreTypes 를 보낸다 — 보내지 않은 요청(옛 화면 · 직접 호출)은 최신 판 번호 대조만 한다(타협 · rack.md 51회차).
    if (typeof expectTypes === 'string') {
      const typeHas = db.prepare('SELECT 1 AS x FROM rack_type WHERE id = ?');
      if (missingTypesSig(snap, (id) => !!typeHas.get(id)) !== expectTypes) {
        fail(409, '그 사이 랙 종류가 지워져 되돌리면 바뀌는 것이 달라졌습니다 — 미리 보기를 다시 불러온 뒤 고르세요.', { code: 'versionConflict', why: 'types', latestId: latest.seq });
      }
    }
    const cur = corpRows(db, corpId);
    const mine = { site: new Set(cur.sites.map((x) => x.id)), room: new Set(cur.rooms.map((x) => x.id)), rack: new Set(cur.racks.map((x) => x.id)), place: new Set(cur.places.map((x) => x.id)) };
    const exists = {
      site: db.prepare('SELECT 1 AS x FROM rack_site WHERE id = ?'), room: db.prepare('SELECT 1 AS x FROM rack_room WHERE id = ?'),
      rack: db.prepare('SELECT 1 AS x FROM rack_rack WHERE id = ?'), place: db.prepare('SELECT 1 AS x FROM rack_place WHERE id = ?'),
    };
    for (const [k, list] of [['site', snap.sites], ['room', snap.rooms], ['rack', snap.racks], ['place', snap.places]]) {
      for (const x of list) if (!mine[k].has(x.id) && exists[k].get(x.id)) fail(409, '판의 자료가 다른 법인 원장과 겹쳐 되돌릴 수 없습니다.', { code: 'versionIdClash' });
    }
    // 반증 L-2 · 19회차 S19-3: 지우는 전산실의 rev 를 그 전산실의 바닥값으로 남기고, 되살리는 전산실은 그 바닥값 + 1 — 지워졌다 되살아난 전산실도 옛 rev 를 다시 받지 않는다.
    //   전역 최댓값을 쓰지 않는다(rev 는 조회 계정에도 실려 다른 법인 전산실의 쓰기 수가 보였다).
    const floors = roomFloors(db);
    for (const r of cur.rooms) floors.bump(r.id, r.rev);
    // 지금 원장 지우기(이 법인 것만). 반증 L-3: 이력(rack_log)은 지우지 않는다 — 그 전산실이 다시 되돌려지면 이력도 함께 보인다(전산실마다 2,000건 상한은 그대로).
    const del = { place: db.prepare('DELETE FROM rack_place WHERE id = ?'), rack: db.prepare('DELETE FROM rack_rack WHERE id = ?'), room: db.prepare('DELETE FROM rack_room WHERE id = ?'), site: db.prepare('DELETE FROM rack_site WHERE id = ?') };
    // 시리얼 키 색인도 함께(색인을 아직 못 채운 핸들이면 건너뛴다 — 다음 keysUsable 이 원장에서 통째로 다시 만든다). 문장은 반복문 밖에서 한 번만 준비한다
    //   (1회차 점검 성능 축 — 실측: 장비마다 setPlaceKeys 를 부르면 문장 준비 때문에 5,100대 되돌리기가 145 → 225ms).
    const delKeys = _keysReady ? db.prepare('DELETE FROM rack_place_key WHERE place_id = ?') : null;
    const insKey = _keysReady ? db.prepare('INSERT OR IGNORE INTO rack_place_key (key, place_id) VALUES (?, ?)') : null;
    const insSeen = db.prepare('INSERT OR IGNORE INTO rack_serial_seen (corp_id, key) VALUES (?, ?)');
    for (const p of cur.places) { del.place.run(p.id); if (delKeys) delKeys.run(p.id); }
    for (const r of cur.racks) del.rack.run(r.id);
    for (const r of cur.rooms) del.room.run(r.id);
    for (const s of cur.sites) del.site.run(s.id);
    // 판 넣기(문장은 반복문 밖에서 한 번만 준비 — 반증 M-1)
    const now = Date.now();
    const typeOk = db.prepare('SELECT 1 AS x FROM rack_type WHERE id = ?');
    const ins = {
      site: db.prepare('INSERT INTO rack_site (id,corp_id,name,sort,created_at) VALUES (?,?,?,?,?)'),
      room: db.prepare('INSERT INTO rack_room (id,site_id,name,sort,rev,updated_at) VALUES (?,?,?,?,?,?)'),
      rack: db.prepare('INSERT INTO rack_rack (id,room_id,name,row_name,type_id,height_u,role,pdu_a,pdu_b,sort) VALUES (?,?,?,?,?,?,?,?,?,?)'),
      place: db.prepare(`INSERT INTO rack_place (id,rack_id,face,u_start,u_size,kind,label,model,serial,serial_key,extra_serials,note,rated_w,op_w,weight_kg,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
    };
    for (const s of snap.sites) ins.site.run(s.id, corpId, s.name, s.sort, now);
    for (const r of snap.rooms) ins.room.run(r.id, r.siteId, r.name, r.sort, floors.next(r.id), now);
    for (const r of restorableSnapshot(snap, (id) => !!typeOk.get(id)).racks) ins.rack.run(r.id, r.roomId, r.name, r.row, r.typeId, r.heightU, r.role, r.pduA, r.pduB, r.sort);
    for (const p of snap.places) {
      ins.place.run(p.id, p.rackId, p.face, p.uStart, p.uSize, p.kind, p.label, p.model, p.serial, serialKeyOf(p.serial), JSON.stringify(p.extraSerials), p.note, p.ratedW, p.opW, p.weightKg, now);
      const ks = keysOf(p);
      if (insKey) for (const k of ks) insKey.run(k, p.id);
      for (const k of ks) insSeen.run(corpId, k);
    }
    const detail = `판 #${v.seq} 상태로 되돌림`;   // 30회차 R30W-3: '#2 으로' — 조사가 숫자 받침에 따라 달라 틀렸다(화면 알림 '판 #N 상태로 되돌렸습니다' 와 같은 꼴)
    for (const r of snap.rooms) log(db, { user, corpId, roomId: r.id, action: 'version.restore', detail, version: false });
    saveVersion(db, corpId, { user, action: 'version.restore', detail });
    const next = db.prepare('SELECT seq FROM rack_version WHERE corp_id = ? ORDER BY id DESC LIMIT 1').get(corpId);
    // 65회차 R65W-1(W 재현 · 판 되돌리기 도입(11-20)부터): 되돌리기도 데이터센터 · 전산실을 없애고 되살리는 쓰기다 — 화면이 지우기(64회차 R64W-1)처럼
    //   없앤 항목을 내 쓰기 뒤 목록까지 숨기고 숨겼던 항목을 되살리게, 그 id 를 싣는다(관리자 ∧ 그 법인 쓰기 범위 응답 · 법인 원장 상한(SNAP_CAPS)만큼).
    const snapSite = new Set(snap.sites.map((x) => x.id)); const snapRoom = new Set(snap.rooms.map((x) => x.id));
    const removedIds = [...cur.sites.filter((x) => !snapSite.has(x.id)), ...cur.rooms.filter((x) => !snapRoom.has(x.id))].map((x) => x.id);
    const revivedIds = [...snap.sites.filter((x) => !mine.site.has(x.id)), ...snap.rooms.filter((x) => !mine.room.has(x.id))].map((x) => x.id);
    return { restoredFrom: v.seq, latestId: next.seq, counts: countsOf(snap), removedIds, revivedIds };
  });
}
