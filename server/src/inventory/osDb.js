/**
 * inventory/osDb.js — 실제 설치 OS 저장소(실제 OS 3단계 · docs/design/real-os/README.md §4 '저장'). 파일: `os-inventory.db`(dbDir 또는 configDir).
 *
 * 표 넷:
 *   · `vm_os_latest` — VMware Tools 보고(vm.gos — inventory/guestDetail.js)의 **VM 별 최신 1행**. 키 (vCenter, VM 열쇠).
 *       VM 열쇠는 instanceUuid(있으면) · 없으면 'vm:<vmId>'(osKeyOf 하나). 원문 칸만 둔다 — 종류 · 버전 판정은 읽을 때 판정 코어(osIdentity.js)가 한다
 *       (판정 결과를 저장하면 코어를 고친 뒤 옛 판정이 남는다 — '판정 코어는 하나').
 *       꺼진 VM · 보고가 잠시 없는 VM 은 마지막 값과 그 확인 시각(observed_at)을 그대로 둔다. VM 이 지워졌을 때만 지운다(osRecorder.js 정리 규칙).
 *   · `vm_os_change` — OS 가 **바뀐 때만** 1행(첫 관측은 변경이 아니다). 바뀜 = **확실히 판정된** 새 관측이 기준점(conf_detail — 마지막으로 확실히 판정된 보고의 원문)과
 *       같은 판정 코어로 읽어 다르다(osRecorder.js confidentId · differentOs). 확실하지 않은 관측(이름 없는 보고 · 제품 이름 없는 Windows · 마이너 단위인데 마이너 없음)은
 *       기준점을 바꾸지 않는다 — 중간에 끼어도 다음 확실한 관측이 기준점과 비교되므로 변경이 사라지지 않는다(반증 2회차 N1) —
 *       Tools 판이 바뀌어 칸 모양만 달라진 것(추가 판 칸이 새로 옴 등) · 판정 코어를 고친 것은 변경이 아니다. 커널 · 누적 업데이트 번호(Windows 보고 이름의
 *       'Build 17763.1879') · 포인트 판(Ubuntu 22.04.4 → 22.04.5) · cpe 도 아니다 — 판정은 확정된 '버전 행' 단위다.
 *       보관 CHANGE_KEEP_DAYS 일(at 단독 인덱스 + 청크 삭제).
 *   · `vm_os_guest` — 게스트 조회(osScanner — 게스트 로그인으로 os-release · Win32_OperatingSystem)의 결과. 예전 `os-inventory.json` 맵을 옮긴 것이고
 *       키는 예전과 같은 vmId 다(조회 대상 선정 · 정리 규칙이 vmId 로 돈다 — 5단계에서 게스트 조회를 다시 짤 때 다시 본다).
 *       v3.76.1: 행마다 쓰기 순서 표지(`wt` · `sq` — 레코드를 쓴 순서 · 시도 칸을 가른다)와 OS 칸 표지(`ok_wt` · `ok_sq` — OS 칸을 마지막으로 정한 쓰기의 표지 ·
 *       OS 칸을 가른다)를 둔다(osStore.js 머리 주석). 표지는 순서만 말한다 — 화면 · API 의 시각(at · ok_at · error_at)은 관측한 벽시계 그대로다.
 *       미룬 표시(`pa` · `po`): 시도 칸 · OS 칸을 **JSON 을 읽지 못한 동안**(미룬 들여오기) 썼다 — 그 파일이 다시 읽히면 그 파일의 기록보다 나중이다.
 *   · `vm_os_guest_gone` — v3.76.1 삭제 표지(정리가 지운 VM 과 그때의 쓰기 순서 표지 · `pd` = 미룬 동안 지움). 들여오기는 그보다 먼저 쓰인 그 VM 의 레코드를
 *       되살리지 않는다(옛 사본을 되돌려도 — 반증 6회차 N2). 평소 것은 보관 기간(osStore TOMB_KEEP_MS)이 지나면 지운다.
 *       미룬 표시 · 삭제 표지는 들여오기가 끝나면(들여옴 · 같은 내용 · 파일 없음 · 손상) 비운다(보통은 비어 있다).
 *       표지 칸 · 이 표를 옛 파일에 더하지 못하면(디스크 가득) 표지 없이 열고(`_x.stamped` false — 예전 규칙) 1분마다 다시 더한다.
 *   · `os_meta` — 마지막으로 내보내거나 들여온 JSON 의 내용(`json_hash` — sha256 · 같으면 기동이 읽지 않는다) · 내보내기 표지(`json_imported_at` · `json_export_sq` —
 *       **디스크에 있는(DB 가 흡수한) 파일의 가장 큰 레코드 표지**: 내보낼 때 · 들여올 때 · 폴백 뒤 게스트 결과 저장이 성공할 때 정한다) ·
 *       미룸이 시작될 때 그 파일의 식별(`pend_file` — 장치 · inode · 크기 · 수정 시각 · 모르면 '?' · 미룬 표시를 믿을지 가른다) 등.
 *       옛 판이 쓰던 `json_mtime` 은 더 쓰지 않는다(남아 있어도 읽지 않는다).
 *
 * 왜 동기(DatabaseSync)로 바로 여는가: 게스트 조회 저장소(osStore.js)의 API 가 동기이고, 종료 직전 저장(registerExitFlush)도 동기여야 한다.
 *   node:sqlite 는 createRequire 로 읽는다(없는 런타임이면 null — 저장소는 JSON 으로 돈다 · 기록기는 '사용 불가' 를 말한다).
 * 규약(docs/rules/perf-db.md): '키별 최신값' 은 최신 전용 표 + 관측 시각이 클 때만 갱신 · 쓰기는 트랜잭션으로 묶는다 · 정리는 청크 + 양보 ·
 *   잠금으로 못 열면 래치하지 않고 잠시 뒤 다시(createLockRetry) · 파일 권한 0600(openSqlite).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { config } from '../config.js';
import { openSqlite, createLockRetry } from '../util/sqliteOpen.js';
import { inRetryWindow } from '../util/jsonFileRead.js';   // 반증 11e: 재시도 간격 판정은 공용 하나
import { walTryTurn, _walReleaseAllSyncForTest } from '../util/walCheckpointer.js';   // v3.82: 체크포인트는 워커 — 동기 트랜잭션(inTx)은 차례가 비어 있으면 잡는다

export const FILE = () => path.join(config.dbDir || config.configDir, 'os-inventory.db');
/** 변경 이력 보관(일). OS 변경은 드물다(VM 당 몇 년에 몇 번) — 3년. */
export const CHANGE_KEEP_DAYS = 1095;
/** 원문 칸 상한(guestDetail.js VALUE_MAX 와 같다 — 이미 그 상한으로 잘려 온다. 여기서는 다시 지킨다). */
const TEXT_MAX = 256;

const lockRetry = createLockRetry();
let _x = null;       // { db, st }
let _tried = false;  // 잠금이 아닌 이유로 실패했다(래치) — 이 프로세스에서는 다시 열지 않는다
let _err = '';
/**
 * v3.76.1 디스크 · 입출력 실패는 래치하지 않고 1분 뒤 다시 연다(반증 F4 · G5). 디스크 가득은 SQLite 가 SQLITE_FULL(13)로도,
 *   공유 메모리 파일을 늘리다 SQLITE_IOERR(10 — 예 4874 IOERR_SHMSIZE)로도 알린다(남은 공간 16KB 이하에서 실측) — 둘 다 공간이 풀리면 낫는다.
 *   예전에는 둘 다 래치해 Tools 보고 기록(vm_os_latest)까지 재시작 전까지 멈췄다.
 */
const SPACE_RETRY_MS = 60_000;
let _spaceAt = 0;
export function isSpaceOrIoError(e) {
  const c = e && (e.errcode ?? e.errno);
  const prim = typeof c === 'number' && c > 0 ? (c & 0xff) : null;   // 확장 코드의 아래 8비트가 기본 코드
  if (prim === 13 || prim === 10) return true;
  if (['ENOSPC', 'EDQUOT', 'EIO'].includes(e?.code)) return true;
  return /database or disk is full|disk I\/O error|SQLITE_(FULL|IOERR)/i.test(String(e?.message || ''));
}
/** 벽시계가 뒤로 갔으면(NTP) 막지 않는다 — createLockRetry 와 같은 규칙. */
const waiting = (at, now = Date.now()) => at > 0 && inRetryWindow(now, at, SPACE_RETRY_MS);
/**
 * v3.76.1 쓰기 순서 표지 칸(vm_os_guest.wt · sq) · 삭제 표지 표(vm_os_guest_gone). 옛 판 파일에 더하는 것은 **쓰기**라 디스크가 가득이면 실패한다 —
 *   그때는 표지 없이(예전 규칙으로) 열고 1분마다 다시 더해 본다(반증 G5: 열지 못하면 main 이 열던 옛 파일을 새 판만 못 열었다). `_x.stamped` 가 그 여부.
 */
let _upAt = 0;
function upgrade(db) {
  // 자기 트랜잭션으로 — 칸 · 표를 한꺼번에. 다른 트랜잭션이 열려 있으면 BEGIN 이 던져 여기서 멈춘다(그 트랜잭션이 되돌려지면 ALTER 도 함께 사라져,
  // 표지 있는 문장으로 바꾼 연결이 'no such column' 으로 깨지지 않게 — 1분 뒤 다시).
  // v3.82: IMMEDIATE — 쓰기 차례 없이 열고(여는 때 · 1분 재시도) 첫 문장이 읽기(PRAGMA table_info)다. 늦춘 BEGIN 이면 읽은 뒤 워커의 WAL 다시 시작
  //   커밋이 끼는 순간 ALTER 가 SQLITE_BUSY(snapshot)로 곧바로 던진다(busy_timeout 이 돕지 못한다 — util/walCheckpointer.js 머리 ⚠).
  db.exec('BEGIN IMMEDIATE');
  try {
    ensureColumns(db, 'vm_os_guest', [['wt', 'INTEGER'], ['sq', 'INTEGER'], ['ok_wt', 'INTEGER'], ['ok_sq', 'INTEGER'], ['pa', 'INTEGER'], ['po', 'INTEGER']]);
    db.exec('CREATE TABLE IF NOT EXISTS vm_os_guest_gone (vm_id TEXT PRIMARY KEY, wt INTEGER NOT NULL, sq INTEGER NOT NULL, pd INTEGER)');
    ensureColumns(db, 'vm_os_guest_gone', [['pd', 'INTEGER']]);   // 반증 6회차 R7 — 미룬 동안 지운 것(1) · 평소 지운 것(NULL)
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* */ } throw e; }
}
const inOtherTx = (e) => /within a transaction/i.test(String(e?.message || ''));

let _sqlite;
function sqliteMod() {
  if (_sqlite !== undefined) return _sqlite;
  try { _sqlite = createRequire(import.meta.url)('node:sqlite'); } catch { _sqlite = null; }
  return _sqlite;
}

/** 글자 칸 정리 — 글자가 아니면 null · 상한. */
export function t(v, n = TEXT_MAX) {
  if (typeof v !== 'string') return null;
  const s = v.length > n ? v.slice(0, n) : v;
  return s === '' ? null : s;
}
/** 정수 시각 · 수 — 유한한 수가 아니면 null. */
export function ms(v) { return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null; }

/**
 * VM 열쇠 — instanceUuid 가 있으면 그것, 없으면 'vm:<vmId>'. 둘 다 없으면 null(기록하지 않는다).
 * instanceUuid 는 수집기가 64자로 자른다(vcenter/soapClient.js). 'vm:' 로 시작하는 값은 UUID 가 아니다(형식이 다르다).
 */
export function osKeyOf(vm) {
  const u = typeof vm?.instanceUuid === 'string' ? vm.instanceUuid.trim().slice(0, 64) : '';
  if (u && !u.startsWith('vm:')) return u;
  const id = vm?.id;
  return id == null || id === '' ? null : `vm:${String(id).slice(0, 200)}`;
}

function schema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vm_os_latest (
      vc TEXT NOT NULL, vkey TEXT NOT NULL,
      vm_id TEXT, vm_name TEXT,
      family_name TEXT, distro_name TEXT, distro_ver TEXT, distro_addl TEXT, pretty TEXT,
      kernel TEXT, build TEXT, arch TEXT, bitness TEXT, cpe TEXT,
      parse TEXT,                       -- 'ok' | 'partial'(guestDetail.js parse — 그 밖은 기록하지 않는다)
      vapp_name TEXT, vapp_vendor TEXT, vapp_version TEXT,   -- 마지막으로 **읽은** 제품 정보. NULL = 읽었고 없음 · vapp_name '' = 읽은 적 없음(읽기 거부만 — vmNature.VAPP_UNREAD)
      sig TEXT NOT NULL,                -- 원문 열쇠(osSigOf — 커널 · cpe 제외 · 같으면 다시 판정하지 않는다)
      conf_detail TEXT,                 -- 기준점: 마지막으로 '확실히 판정된' 보고의 원문 칸(JSON — 판정 결과가 아니다 · osRecorder.js confidentId)
      conf_at INTEGER,                  -- 기준점 관측 시각
      since_at INTEGER NOT NULL,        -- 지금 OS 를 처음 본 관측 시각(기준점이 바뀐 관측 · 확실한 판정이 아직 없으면 첫 관측)
      observed_at INTEGER NOT NULL,     -- 마지막 관측 시각(vm.gos.at — 이보다 큰 관측만 반영한다 · 미래면 새 관측 — OBS_FUTURE_SLACK_MS)
      written_at INTEGER NOT NULL,      -- 이 행을 마지막으로 쓴 시각(이 프로세스 시계)
      PRIMARY KEY (vc, vkey)
    );
    CREATE INDEX IF NOT EXISTS idx_os_latest_vm ON vm_os_latest(vm_id);
    CREATE TABLE IF NOT EXISTS vm_os_change (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vc TEXT NOT NULL, vkey TEXT NOT NULL, src TEXT NOT NULL,   -- 'tools' | 'guest'
      vm_id TEXT, vm_name TEXT,
      at INTEGER NOT NULL,              -- 바뀐 것을 본 관측 시각
      prev_at INTEGER,                  -- 바뀌기 전 OS 를 마지막으로 **확실히** 본 관측 시각(기준점 conf_at — 바뀐 때는 prev_at 과 at 사이 어딘가)
      from_text TEXT, to_text TEXT,     -- 화면용 한 줄(보고된 이름 그대로)
      from_label TEXT, to_label TEXT    -- 판정 열쇠(osRecorder.js idLabel — 종류 · 버전 행 · 에디션)
    );
    CREATE INDEX IF NOT EXISTS idx_os_change_at ON vm_os_change(at);
    CREATE INDEX IF NOT EXISTS idx_os_change_vm ON vm_os_change(vc, vkey, at);
    CREATE TABLE IF NOT EXISTS vm_os_guest (
      vm_id TEXT PRIMARY KEY,
      vc TEXT, vkey TEXT, vm_name TEXT, host TEXT, cluster TEXT, esxi_guest_os TEXT,
      os TEXT, os_id TEXT, os_version TEXT, family TEXT, kernel TEXT,
      mismatch INTEGER NOT NULL DEFAULT 0, error TEXT,
      at INTEGER, ok_at INTEGER, error_at INTEGER,
      wt INTEGER, sq INTEGER,           -- v3.76.1 쓰기 순서 표지(osStore.js — 쓴 순서 · 같은 밀리초 안 순번). 옛 행은 NULL(시도 시각 at 으로 폴백)
      ok_wt INTEGER, ok_sq INTEGER,     -- v3.76.1 OS 칸 표지(OS 칸을 마지막으로 정한 쓰기). 옛 행 · OS 를 읽은 적 없는 행은 NULL(성공 시각 ok_at 으로 폴백)
      pa INTEGER, po INTEGER            -- v3.76.1 미룬 동안 쓴 묶음(1 — 시도 칸 · OS 칸을 JSON 을 읽지 못한 동안 썼다 · 들여오기가 끝나면 NULL · osStore.js 머리 주석)
    );
    CREATE TABLE IF NOT EXISTS os_meta (k TEXT PRIMARY KEY, v TEXT);`);
}

/** 표에 없는 칸을 더한다(CREATE TABLE IF NOT EXISTS 는 이미 있는 표를 고치지 않는다 — 칸을 더한 판이 옛 파일을 열면 prepare 가 'no such column' 으로 실패한다). */
function ensureColumns(db, table, cols) {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, type] of cols) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}

/**
 * 저장된 관측 시각이 지금보다 이보다 더 미래면 포탈 시계가 앞섰던 때의 값이다(시계를 바로잡은 뒤). 그 시각까지 새 관측을 버리지 않는다 — 디버깅 4회차(재현): 30일 앞섰다 돌아온 뒤 28일 동안
 *   새 보고를 하나도 적지 않아, VM 이 꺼지면 옛 OS 로 돌아가고 지정 목록이 '정상' 이라 했다. 여유는 지정 시각과 같다(natureView.NATURE_FUTURE_SLACK_MS).
 */
export const OBS_FUTURE_SLACK_MS = 3_600_000;

/**
 * 최신 행 쓰기 — keepVapp 이면 이미 있는 행의 제품 정보(vapp_*)를 건드리지 않는다(그 관측은 제품 정보를 읽지 못했다 — 못 읽은 값은 '없음' 이 아니다). 인자는 같다.
 *   저장된 것보다 나중 관측만 받는다(저장된 시각이 미래면 받는다 — 위). 기준점 시각도 그 관측보다 뒤로 남기지 않는다(확실하지 않은 관측이 먼저 오면 기준점은 그대로라 미래로 남았다).
 */
const latestUpsertSql = (keepVapp) => `INSERT INTO vm_os_latest (vc, vkey, vm_id, vm_name, family_name, distro_name, distro_ver, distro_addl, pretty, kernel, build, arch, bitness, cpe,
        parse, vapp_name, vapp_vendor, vapp_version, sig, conf_detail, conf_at, since_at, observed_at, written_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(vc, vkey) DO UPDATE SET vm_id=excluded.vm_id, vm_name=excluded.vm_name, family_name=excluded.family_name, distro_name=excluded.distro_name,
        distro_ver=excluded.distro_ver, distro_addl=excluded.distro_addl, pretty=excluded.pretty, kernel=excluded.kernel, build=excluded.build, arch=excluded.arch,
        bitness=excluded.bitness, cpe=excluded.cpe, parse=excluded.parse, ${keepVapp ? '' : 'vapp_name=excluded.vapp_name, vapp_vendor=excluded.vapp_vendor, vapp_version=excluded.vapp_version,'}
        sig=excluded.sig, conf_detail=COALESCE(excluded.conf_detail, vm_os_latest.conf_detail), conf_at=COALESCE(excluded.conf_at, MIN(vm_os_latest.conf_at, excluded.observed_at)),
        since_at=excluded.since_at, observed_at=excluded.observed_at, written_at=excluded.written_at
      WHERE excluded.observed_at > vm_os_latest.observed_at OR vm_os_latest.observed_at > excluded.written_at + ${OBS_FUTURE_SLACK_MS}`;

function prepare(db, stamped = true) {
  const st = {
    latestAll: db.prepare('SELECT vc, vkey, vm_id, vm_name, sig, since_at, observed_at FROM vm_os_latest ORDER BY observed_at'),
    // conf_detail · conf_at 은 NULL 을 넘기면 그대로 둔다(확실하지 않은 관측은 기준점을 바꾸지 않는다).
    latestUpsert: db.prepare(latestUpsertSql(false)),
    latestUpsertKeepVapp: db.prepare(latestUpsertSql(true)),   // 제품 정보를 읽지 못한 관측(디버깅 3회차)
    latestDel: db.prepare('DELETE FROM vm_os_latest WHERE vc=? AND vkey=?'),
    latestRekey: db.prepare('UPDATE vm_os_latest SET vkey=?, vm_id=?, vm_name=? WHERE vc=? AND vkey=?'),
    confOf: db.prepare('SELECT conf_detail, conf_at FROM vm_os_latest WHERE vc=? AND vkey=?'),
    changeRekey: db.prepare('UPDATE vm_os_change SET vkey=? WHERE vc=? AND vkey=?'),
    guestOf: db.prepare('SELECT * FROM vm_os_guest WHERE vm_id=?'),
    latestOf: db.prepare('SELECT * FROM vm_os_latest WHERE vc=? AND vkey=?'),
    latestOfVc: db.prepare('SELECT * FROM vm_os_latest WHERE vc=?'),
    changeIns: db.prepare('INSERT INTO vm_os_change (vc, vkey, src, vm_id, vm_name, at, prev_at, from_text, to_text, from_label, to_label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    changeOfVm: db.prepare('SELECT * FROM vm_os_change WHERE vc=? AND vkey=? ORDER BY at DESC, id DESC LIMIT ?'),
    changeOfVmSince: db.prepare('SELECT * FROM vm_os_change WHERE vc=? AND vkey=? AND at>? ORDER BY at ASC, id ASC LIMIT ?'),   // 지정 목록 — 지정 뒤 변경(오래된 순)
    changeSince: db.prepare('SELECT * FROM vm_os_change WHERE at>=? ORDER BY at DESC, id DESC LIMIT ?'),
    changePrune: db.prepare('DELETE FROM vm_os_change WHERE rowid IN (SELECT rowid FROM vm_os_change WHERE at<? LIMIT ?)'),
    guestAll: db.prepare('SELECT * FROM vm_os_guest'),
    guestDel: db.prepare('DELETE FROM vm_os_guest WHERE vm_id=?'),
    guestAtOf: db.prepare('SELECT at FROM vm_os_guest WHERE vm_id=?'),
    metaGet: db.prepare('SELECT v FROM os_meta WHERE k=?'),
    metaSet: db.prepare('INSERT INTO os_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v'),
  };
  const cols = 'vm_id, vc, vkey, vm_name, host, cluster, esxi_guest_os, os, os_id, os_version, family, kernel, mismatch, error, at, ok_at, error_at';
  const set = `vc=excluded.vc, vkey=excluded.vkey, vm_name=excluded.vm_name, host=excluded.host, cluster=excluded.cluster,
        esxi_guest_os=excluded.esxi_guest_os, os=excluded.os, os_id=excluded.os_id, os_version=excluded.os_version, family=excluded.family, kernel=excluded.kernel,
        mismatch=excluded.mismatch, error=excluded.error, at=excluded.at, ok_at=excluded.ok_at, error_at=excluded.error_at`;
  if (stamped) {
    // 인자 23개(…, wt, sq, ok_wt, ok_sq, pa, po) — osStore.rowArgs
    st.guestUpsert = db.prepare(`INSERT INTO vm_os_guest (${cols}, wt, sq, ok_wt, ok_sq, pa, po) VALUES (${Array(23).fill('?').join(', ')})
      ON CONFLICT(vm_id) DO UPDATE SET ${set}, wt=excluded.wt, sq=excluded.sq, ok_wt=excluded.ok_wt, ok_sq=excluded.ok_sq, pa=excluded.pa, po=excluded.po`);
    // 미룬 동안 쓴 묶음 표시(pa · po) — 들여오기가 그 파일과 견줄 때 읽고(osStore.loadFromDb — 보통 0행 · 전체 훑기 1회) 끝나면 지운다.
    st.guestFlagged = db.prepare('SELECT vm_id, pa, po FROM vm_os_guest WHERE pa IS NOT NULL OR po IS NOT NULL');
    st.flagClear = db.prepare('UPDATE vm_os_guest SET pa=NULL, po=NULL WHERE pa IS NOT NULL OR po IS NOT NULL');
    // 행의 가장 큰 쓰기 표지(옛 행은 시도 시각) · OS 칸 표지(옛 행은 성공 시각) — DB 로 옮길 때 이 프로세스의 표지가 그보다 나중이게(osStore.switchToDb).
    //   집계는 문장마다 하나(perf-db 규약). 그 값이 표지 한도면 그 한도의 가장 큰 순번도(반증 6회차 N1 — 한도에서는 순번만 남는다 · 그때만 부른다).
    st.guestMaxWt = db.prepare('SELECT MAX(COALESCE(wt, at)) AS w FROM vm_os_guest');
    st.guestMaxOk = db.prepare('SELECT MAX(COALESCE(ok_wt, ok_at)) AS w FROM vm_os_guest');
    st.guestMaxSqAt = db.prepare('SELECT MAX(sq) AS s FROM vm_os_guest WHERE wt = ?');
    st.guestMaxOkSqAt = db.prepare('SELECT MAX(ok_sq) AS s FROM vm_os_guest WHERE ok_wt = ?');
    // 삭제 표지 — 정리가 지운 VM 과 그때의 쓰기 순서 표지. 들여오기는 그보다 먼저 쓰인 그 VM 의 레코드를 되살리지 않는다(osStore.importOsJson — 옛 사본을 되돌려도).
    //   pd = 미룬 동안(JSON 을 읽지 못한 동안) 지웠다(믿으면 표지와 무관하게 이긴다 · 그 파일을 다 들여오면 NULL). 평소 것은 보관 기간이 지나면 지운다(osStore TOMB_KEEP_MS).
    st.goneSet = db.prepare('INSERT INTO vm_os_guest_gone (vm_id, wt, sq, pd) VALUES (?, ?, ?, ?) ON CONFLICT(vm_id) DO UPDATE SET wt=excluded.wt, sq=excluded.sq, pd=excluded.pd');
    st.goneAll = db.prepare('SELECT vm_id, wt, sq, pd FROM vm_os_guest_gone');
    st.goneMaxWt = db.prepare('SELECT MAX(wt) AS w FROM vm_os_guest_gone');
    st.goneMaxSqAt = db.prepare('SELECT MAX(sq) AS s FROM vm_os_guest_gone WHERE wt = ?');
    st.gonePendAny = db.prepare('SELECT 1 AS x FROM vm_os_guest_gone WHERE pd IS NOT NULL LIMIT 1');
    st.gonePendClear = db.prepare('UPDATE vm_os_guest_gone SET pd=NULL WHERE pd IS NOT NULL');
    st.goneExpire = db.prepare('DELETE FROM vm_os_guest_gone WHERE pd IS NULL AND wt < ?');
  } else {
    // 표지 칸이 없는 옛 파일(칸을 더하지 못함 — 디스크 가득): 같은 인자 23개를 받아 표지 넷 · 미룬 표시 둘은 버린다 · 삭제 표지 없음(예전 규칙 — 미룬 표시는 메모리에만)
    const raw = db.prepare(`INSERT INTO vm_os_guest (${cols}) VALUES (${Array(17).fill('?').join(', ')}) ON CONFLICT(vm_id) DO UPDATE SET ${set}`);
    st.guestUpsert = { run: (...a) => raw.run(...a.slice(0, 17)) };
    st.guestMaxWt = db.prepare('SELECT MAX(at) AS w FROM vm_os_guest');
  }
  return st;
}

/**
 * 연결 { db, st } 또는 null(사용 불가). 동기. 잠금이면 래치하지 않고 잠시 뒤 다시 연다(그동안 null).
 * 잠금이 아닌 실패(런타임에 node:sqlite 없음 · 파일 손상 · 권한)는 이 프로세스 동안 래치한다 — 매 호출마다 다시 열어 로그를 채우지 않게. 디스크 가득 · 입출력 오류는 1분 뒤 다시(v3.76.1 — 위 SPACE_RETRY_MS).
 */
export function osDb() {
  if (_x) { if (!_x.stamped && !waiting(_upAt)) tryUpgrade(); return _x; }
  if (_tried || lockRetry.blocked()) return null;
  if (waiting(_spaceAt)) return null;
  const mod = sqliteMod();
  if (!mod?.DatabaseSync) { _tried = true; _err = '이 Node 런타임에 node:sqlite 가 없습니다'; return null; }
  let db = null;
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    db = openSqlite(new mod.DatabaseSync(FILE()), { walWorker: true });   // v3.82: 체크포인트 · WAL 다시 시작은 워커(디스크 경합 실험 io2 — 이 파일 fsync 최대 168ms)
    schema(db);
    ensureColumns(db, 'vm_os_latest', [['conf_detail', 'TEXT'], ['conf_at', 'INTEGER']]);
    let stamped = true;
    try { upgrade(db); } catch (e) {   // v3.76.1 — 옛 판이 만든 파일
      if (!isSpaceOrIoError(e)) throw e;
      stamped = false; _upAt = Date.now() + SPACE_RETRY_MS;
      console.warn(`[os-db] 쓰기 순서 표지 칸을 더하지 못해(디스크) 표지 없이 엽니다 — 1분마다 다시 더해 봅니다: ${String(e?.message || e).slice(0, 160)}`);
    }
    _x = { db, st: prepare(db, stamped), stamped };
    lockRetry.ok();
    _spaceAt = 0;
    _err = '';
    return _x;
  } catch (e) {
    try { db?.close(); } catch { /* 이미 닫힘 */ }
    if (lockRetry.onFail(e)) { _err = lockRetry.note(); console.warn(`[os-db] ${_err}`); return null; }
    if (isSpaceOrIoError(e)) {
      const first = !_spaceAt;
      _spaceAt = Date.now() + SPACE_RETRY_MS;
      _err = `디스크가 가득 차거나 입출력 오류로 열지 못했습니다(1분 뒤 다시 시도합니다): ${String(e?.message || e).slice(0, 160)}`;
      if (first) console.warn(`[os-db] ${_err}`);
      return null;
    }
    _tried = true;
    _err = String(e?.message || e).slice(0, 200);
    console.warn(`[os-db] 사용 불가(게스트 조회 결과는 JSON 으로 저장합니다): ${_err}`);
    return null;
  }
}

/** 표지 칸 · 삭제 표지 표를 다시 더해 본다 — 되면 표지 있는 문장으로 바꾼다(새 객체 — 이미 받아 간 연결은 옛 문장 그대로 끝까지 돈다). */
function tryUpgrade() {
  try {
    upgrade(_x.db);
    _x = { db: _x.db, st: prepare(_x.db, true), stamped: true };
    console.log('[os-db] 쓰기 순서 표지 칸을 더했습니다');
  } catch (e) {
    _upAt = Date.now() + SPACE_RETRY_MS;
    if (!isSpaceOrIoError(e) && !inOtherTx(e)) console.warn(`[os-db] 쓰기 순서 표지 칸을 더하지 못했습니다(1분 뒤 다시): ${String(e?.message || e).slice(0, 160)}`);
  }
}

/** 상태 문구(열지 못한 이유) — 열려 있으면 ''. */
export function osDbError() { return _x ? '' : _err; }

/**
 * 트랜잭션 하나로 fn 을 돈다(던지면 되돌림). 호출부가 동기 흐름이라(기록기 · 저장소) 쓰기 차례는 기다리지 않고 비어 있으면 잡는다
 * (v3.82 walTryTurn — 워커가 쥐고 있으면 차례 없이 쓴다: 드물게 워커의 WAL 다시 시작이 끝날 때까지 busy_timeout 안에서 기다린다).
 * ⚠ **BEGIN IMMEDIATE** — fn 은 읽고 나서 쓴다(switchToDb · 기록기). 차례 없이 늦춘 BEGIN 으로 열면 읽은 뒤 워커의 다시 시작 커밋이 끼는 순간
 *   첫 쓰기가 SQLITE_BUSY(snapshot)로 곧바로 던졌다(realOsStamp3761 간헐 실패의 원인 — 계측으로 확정, walRelease3820 ⑨ 가 재현).
 */
export function inTx(x, fn) {
  const turnDone = walTryTurn(x.db);
  try {
    x.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); x.db.exec('COMMIT'); return r; } catch (e) { try { x.db.exec('ROLLBACK'); } catch { /* */ } throw e; }
  } finally { turnDone(); }
}

export function metaGet(x, k) { try { return x.st.metaGet.get(k)?.v ?? null; } catch { return null; } }
export function metaSet(x, k, v) { x.st.metaSet.run(k, String(v)); }

/** 시험용 — 연결을 닫고 상태를 비운다(설정 격리 디렉터리를 바꾼 뒤 다시 열게). */
export function _resetOsDb() {
  try { _x?.db.close(); } catch { /* */ }
  _walReleaseAllSyncForTest();   // v3.82: 시험은 닫은 바로 뒤 파일을 지우고 옮긴다 — 워커가 옛 연결을 닫은 뒤에(util/walCheckpointer.js)
  _x = null; _tried = false; _err = ''; _spaceAt = 0; _upAt = 0; lockRetry.ok();
}

/** 최신 행의 원문 칸 → identifyOs 입력(detailed 모양) — 기록기 · 4단계 집계 공용. */
export function detailOfRow(r) {
  if (!r) return null;
  const d = {};
  const put = (k, v) => { if (typeof v === 'string' && v) d[k] = v; };
  put('familyName', r.family_name); put('distroName', r.distro_name); put('distroVersion', r.distro_ver); put('distroAddlVersion', r.distro_addl);
  put('prettyName', r.pretty); put('kernelVersion', r.kernel); put('buildNumber', r.build); put('architecture', r.arch); put('bitness', r.bitness); put('cpeString', r.cpe);
  return Object.keys(d).length ? d : null;
}
