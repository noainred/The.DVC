/**
 * cvp/db.js — CloudVision(CVP) 수집 전용 DB(v2.608, 사용자 요청 "데이터 용량이 많으니까 별도의 DB 로").
 *
 * 파일: <dbDir|configDir>/cvp.db — 0600 · WAL(util/sqliteOpen) · insights/dbLocation MIGRATABLE 등재.
 *
 * 표(행 수 계산·결정 근거는 docs/CVP.md '용량 계산'):
 *  - device_latest (PK agent,cvp_id,device_key) — 인벤토리·버전·부품·BGP 최신값(장비당 1행).
 *  - port_latest   (PK agent,cvp_id,device_key,port) — 포트 구성 + 마지막 처리량·사용률·오류(포트당 1행).
 *  - port_sample   원시(지표를 열로 — v2.550 bmusage 규약) · **링크가 올라온 포트만** · 기본 7일.
 *                  UNIQUE(agent,cvp_id,device_key,port,ts) — 엣지 재전송 중복을 걸러 롤업 이중 계수를 막는다(INSERT OR IGNORE + changes).
 *  - port_daily    일 롤업(평균 = 합/표본수 · 최대) · 기본 730일. **null 은 평균의 분모에 넣지 않는다.** 하루 경계는 util/dayKey.
 *  - cvp_fault_state (PK agent,cvp_id,device_key,fault_key) — **지금 열린 장애**(v2.640, 판정은 faults.js). 파트 수만큼만 존재.
 *  - cvp_fault_event  전이만 append(open/change/close) · 보존은 dailyRetentionDays · `at` 단독 인덱스 + (agent,cvp_id,device_key,at).
 *  agent '' = 이 노드가 직접 수집한 행. 중앙은 엣지 push 를 인증된 엣지 이름으로 적재한다.
 *
 * 규약: 진행 중인 open 공유(_opening — v2.580 BUG-A) · 잠금은 래치하지 않고 재시도(createLockRetry — v2.599) ·
 *   대량 쓰기는 트랜잭션 1회 · 최신 upsert 는 `WHERE excluded.ts > ts`(엣지 push 는 순서대로 오지 않는다 — v2.531) ·
 *   '최신 1건씩' 을 GROUP BY + MAX 로 만들지 않는다(최신 전용 표 — v2.550.3) · prune 은 createPruneFlight + chunkedDelete ·
 *   ts 단독 인덱스 · COUNT(*) 는 짧게 캐시하고 캐시임을 밝힌다(countsAt).
 */
import fs from 'node:fs';
import { isIPv4 } from 'node:net';
import crypto from 'node:crypto';   // v2.924(B-②): L2 내용 해시
import zlib from 'node:zlib';       // v3.38 작업 전후 비교 스냅샷(장비마다 gzip JSON)
import { createYielder, runSlicedTxn, yieldTurn } from '../util/timeSlice.js';
import { pushAll } from '../util/pushAll.js';
import path from 'node:path';
import { config } from '../config.js';
import { openSqlite, createLockRetry } from '../util/sqliteOpen.js';
import { chunkedDelete, createPruneFlight } from '../util/chunkedPrune.js';
import { walWriteTurn } from '../util/walCheckpointer.js';   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 스레드)
/** 쓰기 차례 안에서 동기 쓰기 fn(await 금지 — 차례를 await 너머로 쥐지 않는다). 트랜잭션 밖 단건 쓰기(autocommit)용. */
async function inWriteTurn(conn, fn) { const done = await walWriteTurn(conn); try { return fn(); } finally { done(); } }
import { dayIndex, dayStartMs, DAY_MS } from '../util/dayKey.js';
import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';
import { portsSummary, sampleSpanMs } from './parse.js';

export const LOCAL_AGENT = '';
const lockRetry = createLockRetry();
const FILE = () => path.join(config.dbDir || config.configDir, 'cvp.db');
let _db = null;       // { conn, st } | 'unavailable'
let _opening = null;
let _counts = null;   // { at, device, port, sample, daily }
const pruneFlight = createPruneFlight({ covers: (a, b) => a.raw <= b.raw && a.daily <= b.daily && (a.ev ?? 0) <= (b.ev ?? 0) });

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
    // v3.80 3차(2026-12-04 깨끗한 측정 2/2 — 데모 75.2초 장비 저장 COMMIT 211~223ms): 자동 체크포인트(fsync)가 주 스레드 COMMIT 안에서 돌았다 —
    //   워커 스레드로(util/walCheckpointer.js). 이 파일은 수명 중 지우거나 다시 만들지 않는다(DB 위치 이동은 재시작 뒤).
    //   ⚠ 이 연결의 쓰기는 전부 쓰기 차례 안에서(BEGIN 블록 · runSlicedTxn/chunkedDelete 의 turn · inWriteTurn) — test/walGate3800 ③ 이 스윕한다.
    conn = openSqlite(new DatabaseSync(FILE()), { walWorker: true });
    try { fs.chmodSync(FILE(), 0o600); } catch { /* best effort */ }
    conn.exec(`CREATE TABLE IF NOT EXISTS device_latest (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, ts INTEGER NOT NULL,
        hostname TEXT, model TEXT, serial TEXT, mgmt_ip TEXT, eos_version TEXT, streaming INTEGER,
        telemetry TEXT, parts_json TEXT, parts_at INTEGER, bgp_json TEXT, ports_read INTEGER, extra_json TEXT,
        PRIMARY KEY (agent, cvp_id, device_key));
      CREATE TABLE IF NOT EXISTS port_latest (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, port TEXT NOT NULL, ts INTEGER NOT NULL,
        descr TEXT, speed_bps REAL, oper TEXT, admin TEXT, vlan TEXT, lag TEXT,
        in_bps REAL, out_bps REAL, in_util REAL, out_util REAL, in_err INTEGER, out_err INTEGER, rate_ts INTEGER,
        PRIMARY KEY (agent, cvp_id, device_key, port));
      CREATE TABLE IF NOT EXISTS port_sample (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, port TEXT NOT NULL, ts INTEGER NOT NULL,
        in_bps REAL, out_bps REAL, in_util REAL, out_util REAL, in_err INTEGER, out_err INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_ps_key ON port_sample (agent, cvp_id, device_key, port, ts);
      CREATE INDEX IF NOT EXISTS idx_ps_ts ON port_sample (ts);
      CREATE TABLE IF NOT EXISTS port_daily (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, port TEXT NOT NULL, day INTEGER NOT NULL,
        samples INTEGER NOT NULL DEFAULT 0,
        in_bps_sum REAL NOT NULL DEFAULT 0, in_bps_n INTEGER NOT NULL DEFAULT 0, in_bps_max REAL,
        out_bps_sum REAL NOT NULL DEFAULT 0, out_bps_n INTEGER NOT NULL DEFAULT 0, out_bps_max REAL,
        in_util_sum REAL NOT NULL DEFAULT 0, in_util_n INTEGER NOT NULL DEFAULT 0, in_util_max REAL,
        out_util_sum REAL NOT NULL DEFAULT 0, out_util_n INTEGER NOT NULL DEFAULT 0, out_util_max REAL,
        in_err_sum INTEGER, out_err_sum INTEGER,
        in_err_n INTEGER NOT NULL DEFAULT 0, out_err_n INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (agent, cvp_id, device_key, port, day));
      CREATE INDEX IF NOT EXISTS idx_pd_day ON port_daily (day);
      CREATE TABLE IF NOT EXISTS cvp_fault_state (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, fault_key TEXT NOT NULL,
        kind TEXT NOT NULL, label TEXT, detail TEXT, state TEXT NOT NULL,
        first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, hold_reason TEXT, notified_at INTEGER, device_name TEXT,
        PRIMARY KEY (agent, cvp_id, device_key, fault_key));
      CREATE TABLE IF NOT EXISTS cvp_fault_event (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, device_name TEXT,
        fault_key TEXT NOT NULL, kind TEXT NOT NULL, label TEXT, event TEXT NOT NULL,
        state TEXT, prev_state TEXT, detail TEXT, close_reason TEXT);
      CREATE INDEX IF NOT EXISTS idx_cfe_at ON cvp_fault_event (at);
      CREATE INDEX IF NOT EXISTS idx_cfe_dev ON cvp_fault_event (agent, cvp_id, device_key, at);
      CREATE TABLE IF NOT EXISTS device_sample (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, ts INTEGER NOT NULL, cpu_pct REAL, mem_pct REAL);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_ds_key ON device_sample (agent, cvp_id, device_key, ts);
      CREATE INDEX IF NOT EXISTS idx_ds_ts ON device_sample (ts);
      CREATE TABLE IF NOT EXISTS cvp_event (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, ev_key TEXT NOT NULL, ts INTEGER NOT NULL,
        severity TEXT NOT NULL, title TEXT, descr TEXT, ev_type TEXT, devices_json TEXT, ack INTEGER, updated_at INTEGER, deleted INTEGER, seen_at INTEGER NOT NULL,
        PRIMARY KEY (agent, cvp_id, ev_key, ts));
      CREATE INDEX IF NOT EXISTS idx_ce_ts ON cvp_event (ts);
      CREATE INDEX IF NOT EXISTS idx_ce_seen ON cvp_event (seen_at);`);
    // v2.924(SAN·CVP 설계 B-②): LLDP 이웃 · MAC 테이블(장비마다 최신 한 벌) + 메타(읽은 시각 · 개수 · 내용 해시 — 엣지 push 가 바뀐 장비만 보낸다).
    //   vlan 은 모르면 -1(기본키 열에 NULL 을 두지 않는다). sys_lc·sys_short 는 호스트 이름 조회용 소문자(전체 · 첫 점 앞).
    conn.exec(`CREATE TABLE IF NOT EXISTS l2_fdb (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, mac TEXT NOT NULL, vlan INTEGER NOT NULL DEFAULT -1, port TEXT NOT NULL, ts INTEGER NOT NULL,
        PRIMARY KEY (agent, cvp_id, device_key, mac, vlan));
      CREATE INDEX IF NOT EXISTS idx_l2fdb_mac ON l2_fdb (mac);
      CREATE TABLE IF NOT EXISTS l2_lldp (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, port TEXT NOT NULL, idx TEXT NOT NULL,
        sys_name TEXT, sys_lc TEXT, sys_short TEXT, port_id TEXT, port_desc TEXT, chassis_id TEXT, ts INTEGER NOT NULL,
        PRIMARY KEY (agent, cvp_id, device_key, port, idx));
      CREATE INDEX IF NOT EXISTS idx_l2lldp_lc ON l2_lldp (sys_lc);
      CREATE INDEX IF NOT EXISTS idx_l2lldp_short ON l2_lldp (sys_short);
      CREATE TABLE IF NOT EXISTS l2_meta (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL,
        fdb_at INTEGER, fdb_n INTEGER, fdb_truncated INTEGER, fdb_over_json TEXT, fdb_hash TEXT, fdb_fail_at INTEGER,
        lldp_at INTEGER, lldp_n INTEGER, lldp_truncated INTEGER, lldp_hash TEXT, lldp_fail_at INTEGER,
        PRIMARY KEY (agent, cvp_id, device_key));`);
    // v2.935(SAN·CVP 설계 C-③): CVP EndpointLocation — MAC 마다 최신 위치 한 벌(교체) + 메타(물어본 시각 · 상태). vlan 은 모르면 -1.
    //   device 는 CVP 가 준 장비 식별자(보통 시리얼) — 화면은 device_latest 와 맞춰 호스트명을 붙인다. at 은 물어본 시각(이 노드 시계).
    conn.exec(`CREATE TABLE IF NOT EXISTS ep_loc (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, mac TEXT NOT NULL, device TEXT NOT NULL, port TEXT NOT NULL, vlan INTEGER NOT NULL DEFAULT -1,
        learned_at TEXT, mac_type TEXT, likelihood TEXT, at INTEGER NOT NULL,
        PRIMARY KEY (agent, cvp_id, mac, device, port, vlan));
      CREATE INDEX IF NOT EXISTS idx_eploc_mac ON ep_loc (mac);
      CREATE INDEX IF NOT EXISTS idx_eploc_at ON ep_loc (at);
      CREATE TABLE IF NOT EXISTS ep_meta (
        agent TEXT NOT NULL, cvp_id TEXT NOT NULL, mac TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL, n INTEGER, reason TEXT, seq INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (agent, cvp_id, mac));
      CREATE INDEX IF NOT EXISTS idx_epmeta_at ON ep_meta (at);
      CREATE INDEX IF NOT EXISTS idx_epmeta_mac ON ep_meta (mac);`);
    // v2.935 반증 L-5: 엣지 push 변경분 커서는 '물어본 시각' 이 아니라 쓸 때마다 늘어나는 순번(seq)이다 — 같은 at 이 상한 경계에 여럿이거나,
    //   늦게 커밋된 더 작은 at 이 있으면 시각 커서는 그 행을 건너뛰었다(재현). 이 브랜치의 개발 DB 에는 열이 없을 수 있어 없으면 더한다.
    { const have = new Set(conn.prepare('PRAGMA table_info(ep_meta)').all().map((r) => r.name));
      if (!have.has('seq')) { try { conn.exec('ALTER TABLE ep_meta ADD COLUMN seq INTEGER NOT NULL DEFAULT 0'); } catch (e) { if (!/duplicate column name/i.test(String(e?.message || ''))) throw e; } }
      // v2.940(C-③ 반증 L-10): 엣지가 보낸 원래 시각(수신 시각으로 잘렸을 때만 — 엣지 시계가 빠른 것을 화면이 밝힌다). 없으면 null.
      if (!have.has('edge_at')) { try { conn.exec('ALTER TABLE ep_meta ADD COLUMN edge_at INTEGER'); } catch (e) { if (!/duplicate column name/i.test(String(e?.message || ''))) throw e; } }
      conn.exec('CREATE INDEX IF NOT EXISTS idx_epmeta_seq ON ep_meta (seq); CREATE INDEX IF NOT EXISTS idx_epmeta_cvpseq ON ep_meta (agent, cvp_id, seq);'); }
    addDailyErrCountCols(conn);
    addDeviceInfoCols(conn);
    addPortDetailCols(conn);
    addPortDropCols(conn);   // v2.922(3a): 포트 드롭(discards — 추정 경로)
    addPortSpanCol(conn);    // v3.88(통신 경로 점검 — 덮음 재설계 A): 표본 한 행이 덮는 실제 시간
    addNetTables(conn);      // v3.38 네트워크 기능(docs/design/cvp-network-features) — 마지막 링크일 · 플랩 · 장비 포트 수 · GBIC 일 최저 · 스냅샷
    const maxOf = (col) => `NULLIF(MAX(IFNULL(port_daily.${col},-1e308), IFNULL(excluded.${col},-1e308)), -1e308)`;
    const st = {
      upDevice: conn.prepare(`INSERT INTO device_latest (agent,cvp_id,device_key,ts,hostname,model,serial,mgmt_ip,eos_version,streaming,telemetry,parts_json,parts_at,bgp_json,ports_read,extra_json,info_json,sys_ts,cpu_pct,mem_pct,mem_total)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(agent,cvp_id,device_key) DO UPDATE SET ts=excluded.ts, hostname=excluded.hostname, model=excluded.model, serial=excluded.serial,
          mgmt_ip=excluded.mgmt_ip, eos_version=excluded.eos_version, streaming=excluded.streaming, telemetry=excluded.telemetry,
          parts_json=CASE WHEN excluded.parts_at IS NULL THEN device_latest.parts_json ELSE excluded.parts_json END,
          parts_at=CASE WHEN excluded.parts_at IS NULL THEN device_latest.parts_at ELSE excluded.parts_at END,
          bgp_json=excluded.bgp_json, ports_read=excluded.ports_read,
          extra_json=CASE WHEN excluded.parts_at IS NULL THEN device_latest.extra_json ELSE excluded.extra_json END,
          info_json=excluded.info_json,
          sys_ts=CASE WHEN excluded.sys_ts IS NULL OR IFNULL(device_latest.sys_ts,0) > excluded.sys_ts THEN device_latest.sys_ts ELSE excluded.sys_ts END,
          cpu_pct=CASE WHEN excluded.sys_ts IS NULL OR IFNULL(device_latest.sys_ts,0) > excluded.sys_ts THEN device_latest.cpu_pct ELSE excluded.cpu_pct END,
          mem_pct=CASE WHEN excluded.sys_ts IS NULL OR IFNULL(device_latest.sys_ts,0) > excluded.sys_ts THEN device_latest.mem_pct ELSE excluded.mem_pct END,
          mem_total=CASE WHEN excluded.sys_ts IS NULL OR IFNULL(device_latest.sys_ts,0) > excluded.sys_ts THEN device_latest.mem_total ELSE excluded.mem_total END
        WHERE excluded.ts > device_latest.ts`),
      // v2.641 ③: CPU·메모리 — 원시(7일, port_sample 과 같은 보존) + 최신값은 device_latest 열. 엣지 push 의 devSamples 도 여기로 온다.
      insDevSample: conn.prepare('INSERT OR IGNORE INTO device_sample (agent,cvp_id,device_key,ts,cpu_pct,mem_pct) VALUES (?,?,?,?,?,?)'),
      sysLatest: conn.prepare(`UPDATE device_latest SET sys_ts=?, cpu_pct=?, mem_pct=?, mem_total=COALESCE(?, mem_total)
        WHERE agent=? AND cvp_id=? AND device_key=? AND IFNULL(sys_ts,0) < ?`),
      // v2.641 ④: 이벤트 — (agent,cvp,key,ts) upsert. seen_at 은 그 이벤트를 **처음 받은 시각**(보존 기준 — 이벤트 시각이 아니다).
      upEvent: conn.prepare(`INSERT INTO cvp_event (agent,cvp_id,ev_key,ts,severity,title,descr,ev_type,devices_json,ack,updated_at,deleted,seen_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(agent,cvp_id,ev_key,ts) DO UPDATE SET severity=excluded.severity, title=excluded.title, descr=excluded.descr, ev_type=excluded.ev_type,
          devices_json=excluded.devices_json, ack=excluded.ack, updated_at=excluded.updated_at, deleted=excluded.deleted`),
      // v2.649: 설명·세부 열은 NULL(이번에 못 읽음)이면 직전 값을 유지한다 — '' 는 '설명 없음' 으로 그대로 저장한다.
      upPort: conn.prepare(`INSERT INTO port_latest (agent,cvp_id,device_key,port,ts,descr,speed_bps,oper,admin,vlan,lag,in_bps,out_bps,in_util,out_util,in_err,out_err,rate_ts,duplex,fwd_model,mac,mtu,oper_raw,in_drop,out_drop)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(agent,cvp_id,device_key,port) DO UPDATE SET ts=excluded.ts, descr=COALESCE(excluded.descr, port_latest.descr), speed_bps=excluded.speed_bps, oper=excluded.oper,
          admin=excluded.admin, vlan=excluded.vlan, lag=excluded.lag,
          duplex=COALESCE(excluded.duplex, port_latest.duplex), fwd_model=COALESCE(excluded.fwd_model, port_latest.fwd_model),
          mac=COALESCE(excluded.mac, port_latest.mac), mtu=COALESCE(excluded.mtu, port_latest.mtu), oper_raw=COALESCE(excluded.oper_raw, port_latest.oper_raw),
          in_bps=CASE WHEN IFNULL(port_latest.rate_ts,0) > excluded.rate_ts THEN port_latest.in_bps ELSE excluded.in_bps END,
          out_bps=CASE WHEN IFNULL(port_latest.rate_ts,0) > excluded.rate_ts THEN port_latest.out_bps ELSE excluded.out_bps END,
          in_util=CASE WHEN IFNULL(port_latest.rate_ts,0) > excluded.rate_ts THEN port_latest.in_util ELSE excluded.in_util END,
          out_util=CASE WHEN IFNULL(port_latest.rate_ts,0) > excluded.rate_ts THEN port_latest.out_util ELSE excluded.out_util END,
          in_err=CASE WHEN IFNULL(port_latest.rate_ts,0) > excluded.rate_ts THEN port_latest.in_err ELSE excluded.in_err END,
          out_err=CASE WHEN IFNULL(port_latest.rate_ts,0) > excluded.rate_ts THEN port_latest.out_err ELSE excluded.out_err END,
          in_drop=CASE WHEN IFNULL(port_latest.rate_ts,0) > excluded.rate_ts THEN port_latest.in_drop ELSE excluded.in_drop END,
          out_drop=CASE WHEN IFNULL(port_latest.rate_ts,0) > excluded.rate_ts THEN port_latest.out_drop ELSE excluded.out_drop END,
          rate_ts=MAX(IFNULL(port_latest.rate_ts,0), excluded.rate_ts)
        WHERE excluded.ts > port_latest.ts`),
      // 원시 표본이 오면 그 포트의 마지막 처리량도 갱신한다(엣지는 구성이 바뀌지 않은 장비 레코드를 매번 보내지 않는다 — push.js).
      rateFromSample: conn.prepare(`UPDATE port_latest SET in_bps=?, out_bps=?, in_util=?, out_util=?, in_err=?, out_err=?, in_drop=?, out_drop=?, rate_ts=?
        WHERE agent=? AND cvp_id=? AND device_key=? AND port=? AND IFNULL(rate_ts,0) < ? AND IFNULL(oper,'') <> 'unknown'`),   // v3.42(3회차 반증 R5): '모름' 행은 채우지 않는다
      // v2.922(반증 D3): 구 엣지 10칸 표본(드롭 칸 자체가 없다)은 port_latest 의 드롭을 **덮지 않는다** — 장비 레코드가 준 값이 null 로 지워졌다.
      rateFromSampleNoDrop: conn.prepare(`UPDATE port_latest SET in_bps=?, out_bps=?, in_util=?, out_util=?, in_err=?, out_err=?, rate_ts=?
        WHERE agent=? AND cvp_id=? AND device_key=? AND port=? AND IFNULL(rate_ts,0) < ? AND IFNULL(oper,'') <> 'unknown'`),   // v3.42(3회차 반증 R5): '모름' 행은 채우지 않는다
      // v2.611(EDGE2611-04): 행이 **있으면** 센다(ts 는 더 클 때만 오른다) — changes 가 '중앙에 그 장비 행이 있는가' 를 말해야
      //   엣지가 없는 행을 touch 로만 보내는 것을 알아채고 레코드를 다시 보낸다(예전 `AND ts < ?` 는 같은 ts 재전송을 0 으로 셌다).
      touchDevice: conn.prepare('UPDATE device_latest SET ts=MAX(ts, ?) WHERE agent=? AND cvp_id=? AND device_key=?'),
      delPortsOld: conn.prepare('DELETE FROM port_latest WHERE agent=? AND cvp_id=? AND device_key=? AND ts < ?'),
      // v3.42(버그 점검 3회차 — 일부 목록 다시 설계): 일부 목록(portsPartial)에서 빠진 옛 행은 **저장할 때** '모름' 으로 적는다(처리량 · 오류도 비운다 — 지금 값이 아니다).
      //   읽는 쪽은 아무것도 보정하지 않는다(2회차의 '읽을 때 보정' 은 경로 4곳이 빠지고 엣지 · 중앙이 어긋났다). 이미 '모름' 인 행은 다시 쓰지 않는다.
      //   3회차 반증 R6: 표시한 때를 rate_ts 에 적는다('모름' 행의 rate_ts = 모름이 된 시각 — 처리량은 비웠으니 다른 뜻이 없다). 시한 삭제는 이 시각 기준이다.
      markPortsStale: conn.prepare(`UPDATE port_latest SET oper='unknown', in_bps=NULL, out_bps=NULL, in_util=NULL, out_util=NULL, in_err=NULL, out_err=NULL, in_drop=NULL, out_drop=NULL, rate_ts=?
        WHERE agent=? AND cvp_id=? AND device_key=? AND ts < ? AND oper <> 'unknown'`),
      selPortsGoingStale: conn.prepare("SELECT port FROM port_latest WHERE agent=? AND cvp_id=? AND device_key=? AND ts < ? AND oper='up'"),
      delPortsStaleOld: conn.prepare("DELETE FROM port_latest WHERE agent=? AND cvp_id=? AND device_key=? AND ts < ? AND oper='unknown' AND IFNULL(rate_ts, ts) < ?"),
      //   4회차 A2-F2: 장비가 원래 'unknown' 으로 보고하던 포트(rate_ts 가 '모름이 된 시각' 이 아니다 — 비었거나 행 시각 이하)가 목록에서 빠지면 지금을 그 시각으로 적는다.
      //   안 그러면 오래 조용하던 장비의 첫 일부 목록에서 그 행이 유예 없이 바로 지워졌다(192 → 186행).
      stampNativeUnknown: conn.prepare("UPDATE port_latest SET rate_ts=? WHERE agent=? AND cvp_id=? AND device_key=? AND ts < ? AND oper='unknown' AND IFNULL(rate_ts, ts) <= ts"),
      selDevTs: conn.prepare('SELECT ts FROM device_latest WHERE agent=? AND cvp_id=? AND device_key=?'),
      insSample: conn.prepare('INSERT OR IGNORE INTO port_sample (agent,cvp_id,device_key,port,ts,in_bps,out_bps,in_util,out_util,in_err,out_err,in_drop,out_drop,span_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)'),
      upDaily: conn.prepare(`INSERT INTO port_daily (agent,cvp_id,device_key,port,day,samples,in_bps_sum,in_bps_n,in_bps_max,out_bps_sum,out_bps_n,out_bps_max,
          in_util_sum,in_util_n,in_util_max,out_util_sum,out_util_n,out_util_max,in_err_sum,out_err_sum,in_err_n,out_err_n,in_drop_sum,out_drop_sum,in_drop_n,out_drop_n)
        VALUES (?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(agent,cvp_id,device_key,port,day) DO UPDATE SET samples=port_daily.samples+1,
          in_bps_sum=port_daily.in_bps_sum+excluded.in_bps_sum, in_bps_n=port_daily.in_bps_n+excluded.in_bps_n, in_bps_max=${maxOf('in_bps_max')},
          out_bps_sum=port_daily.out_bps_sum+excluded.out_bps_sum, out_bps_n=port_daily.out_bps_n+excluded.out_bps_n, out_bps_max=${maxOf('out_bps_max')},
          in_util_sum=port_daily.in_util_sum+excluded.in_util_sum, in_util_n=port_daily.in_util_n+excluded.in_util_n, in_util_max=${maxOf('in_util_max')},
          out_util_sum=port_daily.out_util_sum+excluded.out_util_sum, out_util_n=port_daily.out_util_n+excluded.out_util_n, out_util_max=${maxOf('out_util_max')},
          in_err_sum=CASE WHEN excluded.in_err_sum IS NULL THEN port_daily.in_err_sum ELSE IFNULL(port_daily.in_err_sum,0)+excluded.in_err_sum END,
          out_err_sum=CASE WHEN excluded.out_err_sum IS NULL THEN port_daily.out_err_sum ELSE IFNULL(port_daily.out_err_sum,0)+excluded.out_err_sum END,
          in_err_n=port_daily.in_err_n+excluded.in_err_n, out_err_n=port_daily.out_err_n+excluded.out_err_n,
          in_drop_sum=CASE WHEN excluded.in_drop_sum IS NULL THEN port_daily.in_drop_sum ELSE IFNULL(port_daily.in_drop_sum,0)+excluded.in_drop_sum END,
          out_drop_sum=CASE WHEN excluded.out_drop_sum IS NULL THEN port_daily.out_drop_sum ELSE IFNULL(port_daily.out_drop_sum,0)+excluded.out_drop_sum END,
          in_drop_n=port_daily.in_drop_n+excluded.in_drop_n, out_drop_n=port_daily.out_drop_n+excluded.out_drop_n`),
      // ── 장애 전이(v2.640, faults.js) — 전이만 적재. state 표는 파트 수만큼만 존재하고 event 는 open/change/close 만 append.
      fOpen: conn.prepare(`INSERT INTO cvp_fault_state (agent,cvp_id,device_key,fault_key,kind,label,detail,state,first_seen,last_seen,hold_reason,notified_at,device_name)
        VALUES (?,?,?,?,?,?,?,?,?,?,NULL,NULL,?)
        ON CONFLICT(agent,cvp_id,device_key,fault_key) DO UPDATE SET kind=excluded.kind, label=excluded.label, detail=excluded.detail, state=excluded.state,
          last_seen=excluded.last_seen, hold_reason=NULL, device_name=excluded.device_name`),
      fChange: conn.prepare('UPDATE cvp_fault_state SET state=?, detail=?, label=?, last_seen=?, hold_reason=NULL, device_name=? WHERE agent=? AND cvp_id=? AND device_key=? AND fault_key=?'),
      fSustain: conn.prepare('UPDATE cvp_fault_state SET detail=?, last_seen=?, hold_reason=NULL WHERE agent=? AND cvp_id=? AND device_key=? AND fault_key=?'),
      fHold: conn.prepare('UPDATE cvp_fault_state SET hold_reason=? WHERE agent=? AND cvp_id=? AND device_key=? AND fault_key=?'),
      fDel: conn.prepare('DELETE FROM cvp_fault_state WHERE agent=? AND cvp_id=? AND device_key=? AND fault_key=?'),
      fGet: conn.prepare('SELECT * FROM cvp_fault_state WHERE agent=? AND cvp_id=? AND device_key=? AND fault_key=?'),
      fNotified: conn.prepare('UPDATE cvp_fault_state SET notified_at=? WHERE agent=? AND cvp_id=? AND device_key=? AND fault_key=?'),
      // ── v3.38 네트워크 기능 — 기록 표(전부 upsert · 스칼라 MIN/MAX — 집계 함수 아님)
      upLastLink: conn.prepare(`INSERT INTO port_lastlink (agent,cvp_id,device_key,port,day) VALUES (?,?,?,?,?)
        ON CONFLICT(agent,cvp_id,device_key,port) DO UPDATE SET day=excluded.day WHERE excluded.day > port_lastlink.day`),
      upFirstDay: conn.prepare(`INSERT INTO dev_linkhist (agent,cvp_id,device_key,first_day) VALUES (?,?,?,?)
        ON CONFLICT(agent,cvp_id,device_key) DO UPDATE SET first_day=excluded.first_day WHERE excluded.first_day < dev_linkhist.first_day`),
      selPortOper: conn.prepare('SELECT port, oper, rate_ts FROM port_latest WHERE agent=? AND cvp_id=? AND device_key=?'),
      // v3.47(D-5): 포트 처음 본 날 — 한 번 적으면 바꾸지 않는다(OR IGNORE). 장비마다 적힌 포트를 한 번 읽어 기억한다(재시작 뒤 첫 주기에 전 포트를 다시 쓰지 않게 — 5회차 A4-F1).
      insPortFirst: conn.prepare('INSERT OR IGNORE INTO port_firstseen (agent,cvp_id,device_key,port,first_day,seed) VALUES (?,?,?,?,?,?)'),
      selPortFirstOf: conn.prepare('SELECT port FROM port_firstseen WHERE agent=? AND cvp_id=? AND device_key=?'),
      upPortFirst: conn.prepare(`INSERT INTO port_firstseen (agent,cvp_id,device_key,port,first_day,seed) VALUES (?,?,?,?,?,?)
        ON CONFLICT(agent,cvp_id,device_key,port) DO UPDATE SET first_day=MIN(port_firstseen.first_day, excluded.first_day),
          seed=CASE WHEN excluded.first_day < port_firstseen.first_day THEN excluded.seed WHEN excluded.first_day > port_firstseen.first_day THEN port_firstseen.seed ELSE MAX(port_firstseen.seed, excluded.seed) END`),
      delPortFirstGone: conn.prepare(`DELETE FROM port_firstseen WHERE agent=? AND cvp_id=? AND device_key=?
        AND port NOT IN (SELECT port FROM port_latest WHERE agent=? AND cvp_id=? AND device_key=?)`),
      upFlap: conn.prepare(`INSERT INTO port_flap_daily (agent,cvp_id,device_key,port,day,downs) VALUES (?,?,?,?,?,1)
        ON CONFLICT(agent,cvp_id,device_key,port,day) DO UPDATE SET downs=port_flap_daily.downs+1`),
      upDevPort: conn.prepare(`INSERT INTO dev_port_daily (agent,cvp_id,device_key,day,total,used_max,used_last) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(agent,cvp_id,device_key,day) DO UPDATE SET total=excluded.total, used_max=MAX(dev_port_daily.used_max, excluded.used_max), used_last=excluded.used_last`),
      upXcvrDay: conn.prepare(`INSERT INTO xcvr_daily (agent,cvp_id,device_key,intf,day,rx_min,tx_min,n) VALUES (?,?,?,?,?,?,?,1)
        ON CONFLICT(agent,cvp_id,device_key,intf,day) DO UPDATE SET
          rx_min=CASE WHEN excluded.rx_min IS NULL THEN xcvr_daily.rx_min WHEN xcvr_daily.rx_min IS NULL THEN excluded.rx_min ELSE MIN(xcvr_daily.rx_min, excluded.rx_min) END,
          tx_min=CASE WHEN excluded.tx_min IS NULL THEN xcvr_daily.tx_min WHEN xcvr_daily.tx_min IS NULL THEN excluded.tx_min ELSE MIN(xcvr_daily.tx_min, excluded.tx_min) END,
          n=xcvr_daily.n+1`),
      fEvent: conn.prepare(`INSERT INTO cvp_fault_event (at,agent,cvp_id,device_key,fault_key,device_name,kind,label,event,state,prev_state,detail,close_reason)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`),
    };
    _db = { conn, st };
    lockRetry.ok();
    return _db;
  } catch (e) {
    try { conn?.close(); } catch { /* 이미 닫힘 */ }
    if (lockRetry.onFail(e)) { console.warn(`[cvp-db] ${lockRetry.note()}`); return null; }
    console.warn(`[cvp-db] DB 사용 불가(수집 화면은 동작, 이력·최신값 저장만 비활성): ${e.message}`);
    _db = 'unavailable';
    return null;
  }
}

/**
 * v3.38 네트워크 기능 기록 표(docs/design/cvp-network-features §3 · docs/rules/cvp.md).
 *  - port_lastlink  포트별 **마지막 링크 날**(최신 전용 표 — '키별 최신값' 을 port_daily GROUP BY MAX 로 만들지 않는다). 표본이 들어올 때 upsert.
 *                   v3.38 이전 기록은 backfillLastLink 가 장비마다 한 번 옮긴다(양보하며).
 *  - dev_linkhist   장비별 **기록 시작 날**(그보다 앞은 '기록 없음' — 일수로 세지 않는다).
 *  - port_firstseen 포트별 **처음 본 날**(v3.47 결정 D-5) — 회수 '기록 시작 뒤 사용 없음' 의 기준. 장비가 나중에 단 포트(새 라인카드 · 브레이크아웃)를
 *                   장비 기록 시작일부터 센 탓에 바로 후보가 되던 것을 막는다. 처음 적을 때 직전 목록에 있던 포트(업그레이드 전부터 있던 포트)는 **seed=1**
 *                   — 날짜를 굳히지 않고 '장비 기록 시작일을 따른다'(5회차 A1-1 · A2-F1: 첫 저장 순간의 시작일로 굳혔더니 그 뒤 백필 · 이름 모으기가 시작일을
 *                   앞당겨도 따라가지 않아 예전 후보가 전부 '아직 판단 못 함' 이 됐다). 직전 목록에 없던 포트 · 장비 첫 레코드는 seed=0 · 그날.
 *                   포트 행이 지워지면(장비에서 사라짐) 이 행도 지운다 — 다시 나타나면 그날부터 다시 센다.
 *  - port_flap_daily 포트 · 날별 '링크 내려감' 횟수 — 장비 레코드를 받을 때 직전 oper 가 up 이었고 지금 down/nolink 면 1. 수집 주기보다 짧은 플랩은 놓친다(화면이 밝힌다).
 *  - dev_port_daily 장비 · 날별 포트 수(전체 · 사용 최대 · 마지막) — 포트 고갈 예측용. 포트 목록을 읽은 레코드만.
 *  - xcvr_daily     트랜시버 · 날별 최저 Rx/Tx(dBm) — **링크가 올라온 포트만**(링크 없는 날은 행이 없다). 부품을 읽은 레코드만.
 *  - cvp_snap · cvp_snap_dev  작업 전후 비교 스냅샷(중앙 DB 복사 — 장비 접속 0). 장비마다 gzip JSON 한 행.
 *  - cvp_kv         작은 표지(백필 완료 등).
 */
function addNetTables(conn) {
  conn.exec(`CREATE TABLE IF NOT EXISTS port_lastlink (
      agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, port TEXT NOT NULL, day INTEGER NOT NULL,
      PRIMARY KEY (agent, cvp_id, device_key, port));
    CREATE TABLE IF NOT EXISTS dev_linkhist (
      agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, first_day INTEGER NOT NULL,
      PRIMARY KEY (agent, cvp_id, device_key));
    CREATE TABLE IF NOT EXISTS port_firstseen (
      agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, port TEXT NOT NULL, first_day INTEGER NOT NULL, seed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (agent, cvp_id, device_key, port));
    CREATE TABLE IF NOT EXISTS port_flap_daily (
      agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, port TEXT NOT NULL, day INTEGER NOT NULL, downs INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (agent, cvp_id, device_key, port, day));
    CREATE INDEX IF NOT EXISTS idx_pfd_day ON port_flap_daily (day);
    CREATE TABLE IF NOT EXISTS dev_port_daily (
      agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, day INTEGER NOT NULL,
      total INTEGER NOT NULL, used_max INTEGER NOT NULL, used_last INTEGER NOT NULL,
      PRIMARY KEY (agent, cvp_id, device_key, day));
    CREATE INDEX IF NOT EXISTS idx_dpd_day ON dev_port_daily (day);
    CREATE TABLE IF NOT EXISTS xcvr_daily (
      agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, intf TEXT NOT NULL, day INTEGER NOT NULL,
      rx_min REAL, tx_min REAL, n INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (agent, cvp_id, device_key, intf, day));
    CREATE INDEX IF NOT EXISTS idx_xd_day ON xcvr_daily (day);
    CREATE TABLE IF NOT EXISTS cvp_snap (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, by_user TEXT, label TEXT, cvp_id TEXT,
      n_dev INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS cvp_snap_dev (
      snap_id INTEGER NOT NULL, agent TEXT NOT NULL, cvp_id TEXT NOT NULL, device_key TEXT NOT NULL, body BLOB NOT NULL,
      PRIMARY KEY (snap_id, agent, cvp_id, device_key));
    CREATE TABLE IF NOT EXISTS cvp_kv (k TEXT PRIMARY KEY, v TEXT);`);
  // v3.65 개발 중(브랜치 판 2096c3b7b ~ c0102541f)에만 만든 MAC 키 기록 표 — 반증 3차 뒤 색인 없이 모양으로 가리는 구조로 바꿔 쓰지 않는다(cvp/keyMask.js 머리말).
  //   그 판을 돌린 DB 에 남은 표 · 표지를 지운다(남겨 둬도 쓰지 않지만 옛 구조가 다음 판의 새 표와 이름이 겹치지 않게 — 반증 3차 T1).
  try { conn.exec("DROP TABLE IF EXISTS mac_key_seen; DELETE FROM cvp_kv WHERE k IN ('mac_key_seen_v1', 'mac_key_seen_v2')"); } catch { /* best effort */ }
  // v3.47 개발 중 만든 port_firstseen(seed 열 없음)을 맞춘다 — 릴리스된 판에는 없던 표라 빈 열 추가만.
  try { if (!conn.prepare('PRAGMA table_info(port_firstseen)').all().some((c) => c.name === 'seed')) conn.exec('ALTER TABLE port_firstseen ADD COLUMN seed INTEGER NOT NULL DEFAULT 0'); } catch { /* 표가 없으면 위 CREATE 가 만든다 */ }
}

/**
 * v2.611(DB2611-06): 일 롤업 오류 합의 표본 수 열 — 없는 열만 더한다(table_info 로 확인 · 'duplicate column name' 만 삼킨다 —
 * 잠금 등 다른 오류를 '열 있음' 으로 삼키면 이후 upsert 가 매번 실패한다: v2.603 DB2603-01 규약).
 */
function addDailyErrCountCols(conn) {
  const have = new Set(conn.prepare('PRAGMA table_info(port_daily)').all().map((r) => r.name));
  for (const col of ['in_err_n', 'out_err_n']) {
    if (have.has(col)) continue;
    try { conn.exec(`ALTER TABLE port_daily ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`); }
    catch (e) { if (!/duplicate column name/i.test(String(e?.message || ''))) throw e; }
  }
}

/**
 * v2.922(3a · 설계 PROFILES §10): 포트 드롭 열 — port_latest·port_sample 의 in_drop/out_drop, port_daily 의 합·개수.
 *   CREATE 문이 아니라 ALTER 로 더한다(기존 DB 와 새 DB 가 같은 경로 · 'duplicate column name' 만 삼킨다 — DB2603-01).
 *   ⚠ 카운터 필드 이름은 추정(parse.parseCounters inDiscards)이다 — 못 읽으면 null(드롭 0 이 아니다).
 */
export const PORT_DROP_COLS = Object.freeze({
  port_latest: [['in_drop', 'INTEGER'], ['out_drop', 'INTEGER']],
  port_sample: [['in_drop', 'INTEGER'], ['out_drop', 'INTEGER']],
  port_daily: [['in_drop_sum', 'INTEGER'], ['out_drop_sum', 'INTEGER'], ['in_drop_n', 'INTEGER NOT NULL DEFAULT 0'], ['out_drop_n', 'INTEGER NOT NULL DEFAULT 0']],
});
export function addPortDropCols(conn) {
  let added = 0;
  for (const [table, cols] of Object.entries(PORT_DROP_COLS)) {
    const have = new Set(conn.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name));
    for (const [col, type] of cols) {
      if (have.has(col)) continue;
      try { conn.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); added += 1; }
      catch (e) { if (!/duplicate column name/i.test(String(e?.message || ''))) throw e; }
    }
  }
  return added;
}
/**
 * v3.88(통신 경로 점검 — 덮음 재설계 A · 점검 A R3-1): port_sample.span_ms — 그 행의 차이가 덮는 실제 시간(직전 표본 → 이 표본 ms · portDelta spanMs).
 *   '표본이 기간을 얼마나 덮었나' 를 설정 주기 × 표본 수로 추정하면 실제 간격(주기 + 실행 시간) · 주기 변경 때 정상 포트를 '기간 일부' 로 말했다.
 *   옛 행 · 옛 엣지 행은 null(모름) — 읽는 쪽이 추정으로 대신하고 '추정' 이라고 밝힌다. ALTER 로 더한다(새 DB · 기존 DB 같은 경로).
 */
export function addPortSpanCol(conn) {
  const have = new Set(conn.prepare('PRAGMA table_info(port_sample)').all().map((r) => r.name));
  if (have.has('span_ms')) return 0;
  try { conn.exec('ALTER TABLE port_sample ADD COLUMN span_ms INTEGER'); return 1; }
  catch (e) { if (!/duplicate column name/i.test(String(e?.message || ''))) throw e; return 0; }
}
/** v2.649: port_latest 의 인터페이스 세부 정보 열(duplex·forwarding model·MAC·MTU·원래 상태 문자열) — 없는 열만 더한다. */
function addPortDetailCols(conn) {
  const have = new Set(conn.prepare('PRAGMA table_info(port_latest)').all().map((r) => r.name));
  for (const [col, type] of [['duplex', 'TEXT'], ['fwd_model', 'TEXT'], ['mac', 'TEXT'], ['mtu', 'INTEGER'], ['oper_raw', 'TEXT']]) {
    if (have.has(col)) continue;
    try { conn.exec(`ALTER TABLE port_latest ADD COLUMN ${col} ${type}`); }
    catch (e) { if (!/duplicate column name/i.test(String(e?.message || ''))) throw e; }
  }
}

/** v2.641: device_latest 의 개요·CPU·메모리 열 — 없는 열만 더한다(DB2603-01 규약: 'duplicate column name' 만 삼킨다). */
function addDeviceInfoCols(conn) {
  const have = new Set(conn.prepare('PRAGMA table_info(device_latest)').all().map((r) => r.name));
  for (const [col, type] of [['info_json', 'TEXT'], ['sys_ts', 'INTEGER'], ['cpu_pct', 'REAL'], ['mem_pct', 'REAL'], ['mem_total', 'REAL']]) {
    if (have.has(col)) continue;
    try { conn.exec(`ALTER TABLE device_latest ADD COLUMN ${col} ${type}`); }
    catch (e) { if (!/duplicate column name/i.test(String(e?.message || ''))) throw e; }
  }
}

export async function available() { return !!(await open()); }

const txt = (v, n = 256) => { const s = capStr(v, n); return s === '' ? null : s; };
// v2.649: 설명은 '' 을 값으로 남긴다(설명 없음) — null 만 '못 읽음' 이다.
const descOf = (v) => (v == null || (typeof v !== 'string' && typeof v !== 'number') ? null : capStr(String(v), 200));
const mtuOf = (v) => { const n = numOrNull(v); return n != null && n > 0 && n < 100_000 ? Math.round(n) : null; };
/** port_latest 행 → 화면·push 공용 세부 필드(v2.649). 설명이 NULL 이면 null('못 읽음'). */
const portDetailOf = (p) => ({ desc: p.descr == null ? null : p.descr, duplex: p.duplex ?? null, fwdModel: p.fwd_model ?? null, mac: p.mac ?? null, mtu: p.mtu ?? null, operRaw: p.oper_raw ?? null });
const jsonOrNull = (v, max = 256 * 1024) => {
  if (v == null) return null;
  try { const s = JSON.stringify(v); return s.length > max ? null : s; } catch { return null; }
};
const parseJson = (s) => { if (s == null) return null; try { return JSON.parse(s); } catch { return null; } };
const boolInt = (v) => (v === true ? 1 : v === false ? 0 : null);
/** 0~100 퍼센트만(범위 밖은 null — 지어낸 100% 로 자르지 않는다: v2.578 D3). */
const pctOrNull = (v) => { const n = numOrNull(v); return n == null || n < 0 || n > 100 ? null : n; };
/**
 * v2.641 ②: 장비 개요 — 아는 필드만 저장(엣지가 보낸 값도 cvpEdge.cleanDevice 가 먼저 좁힌다). 없으면 null(행의 개요를 지운다 —
 *   이번 주기에 못 읽었다는 뜻이다. '예전 값' 을 지금 값처럼 두지 않는다).
 */
// v3.42(2회차 반증 R9): portsPartial(마지막 포트 목록이 일부)도 장비 info 에 남긴다 — 엣지 DB 에 남지 않아, 늘 같은 자리에서 잘리는 장비는 중앙이 포트 수 160 을 적었다.
export const INFO_KEYS = Object.freeze(['mac', 'fqdn', 'hwRevision', 'bootAt', 'status', 'complianceCode', 'complianceIndication', 'container', 'ztpMode', 'mlag', 'internalVersion', 'lifecycle', 'bugs', 'readKinds', 'portsEmpty', 'bgpEmpty', 'mlagStatus', 'cfgReadAt', 'portsPartial']);
function infoOf(d) {
  const src = d && typeof d.info === 'object' && d.info ? d.info : {};
  const out = {};
  for (const k of INFO_KEYS) {
    const v = Object.hasOwn(src, k) ? src[k] : Object.hasOwn(d || {}, k) ? d[k] : undefined;
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** 일부 목록에서 빠진 옛 포트 행을 남겨 두는 기간(그 뒤에는 지운다). */
export const PARTIAL_STALE_KEEP_MS = 7 * 86_400_000;
/** 포트 행이 원시 표본으로 적재될 만한가 — 링크가 올라와 있고 지표가 하나라도 있다. */
export const sampleWorthy = (p) => !!p && p.oper === 'up' && ['inBps', 'outBps', 'inUtil', 'outUtil', 'inErr', 'outErr'].some((k) => p[k] != null);

/**
 * 장비 레코드 목록을 적재한다(트랜잭션 1회). 엣지 push·로컬 수집 공용.
 * device: { key, ts, hostname, model, serial, mgmtIp, eosVersion, streaming, telemetry, parts(undefined=이번에 안 읽음·null=못 읽음·배열),
 *   partsAt, partsMissingKinds, bgp(null|배열), ports(null|배열) } · ports[]: { name, desc, speedBps, oper, admin, vlan, lag, inBps.. }
 * @param {{agent:string, cvpId:string, devices:object[], samples?:boolean}} a  samples=true 면 포트 지표를 원시 표본으로도 넣는다(로컬 수집).
 * @returns {Promise<{devices:number, ports:number, samples:number, duplicates:number, unavailable?:boolean}>}
 */
/**
 * v2.612 PERF2612-02: 장비 SAVE_TXN_DEVICES 대씩 트랜잭션을 나누고 **COMMIT 뒤** 양보한다(importSamples 와 같은 모양 — v2.611 DB2611-04).
 *   예전에는 CVP 한 대분(1,000대 × 64포트)을 한 트랜잭션으로 써 매 주기 약 0.6초 이벤트 루프가 멈췄다. 한 장비의 포트·표본·
 *   delPortsOld 는 같은 트랜잭션 안에 남으므로 재전송 이중 계수 방지는 그대로다.
 */
export const SAVE_TXN_DEVICES = 30;
const SAVE_SLICE_MS = 15;   // v3.80 2차: 한 조각(트랜잭션)의 시간 상한 — 대수 상한(SAVE_TXN_DEVICES)과 함께 건다
export async function saveDevices({ agent = LOCAL_AGENT, cvpId, devices = [], samples = false, txnDevices = SAVE_TXN_DEVICES }) {
  const db = await open();
  if (!db) return { devices: 0, ports: 0, samples: 0, duplicates: 0, unavailable: true };
  const { st, conn } = db;
  let nd = 0; let np = 0; let ns = 0; let dup = 0; let stalePorts = 0;
  const per = Math.max(1, Math.floor(Number(txnDevices)) || SAVE_TXN_DEVICES);
  const list = Array.isArray(devices) ? devices : [];
  // v3.80 2차(2026-12-04 재측정 — 데모 74.8초 166~208ms): 장비 N 대씩 자르면 포트가 많은 장비 30대가 한 조각에 160ms 넘게 걸렸다 —
  //   시간 기준 조각(runSlicedTxn — 장비 사이에서만 자르고 COMMIT 뒤 루프 한 바퀴)에 대수 상한(txnDevices)을 함께 건다. 한 장비의 포트 · 표본 · delPortsOld 는
  //   여전히 한 트랜잭션이다(재전송 이중 계수 방지 — v2.612). 실패하면 그 조각만 되돌리고 멈춘다(예전과 같이 던진다 — 앞 조각은 들어가 있다).
  const r = await runSlicedTxn(conn, list, (d) => {
    const ts = numOrNull(d.ts);
    const key = txt(d.key, 128);
    if (!key || ts == null) return;
    // v2.612 DB2612-01: 이미 같거나 더 새 레코드가 있으면 포트 목록을 건드리지 않는다 — 늦게 온 옛 레코드의 upPort INSERT 가
    //   그 사이 지워진 포트를 되살리고 delPortsOld 가 새 포트를 지울 수 있었다(장비 행은 upsert 의 ts 가드가 막는다).
    const prevTs = numOrNull(st.selDevTs.get(agent, cvpId, key)?.ts);
    const olderRecord = prevTs != null && ts <= prevTs;
    const partsAt = d.parts === undefined ? null : (numOrNull(d.partsAt) ?? ts);
    const extra = d.partsMissingKinds || d.cvpVersion ? { partsMissingKinds: Array.isArray(d.partsMissingKinds) ? d.partsMissingKinds.slice(0, 8) : undefined } : null;
    st.upDevice.run(agent, cvpId, key, ts, txt(d.hostname), txt(d.model), txt(d.serial), txt(d.mgmtIp, 64), txt(d.eosVersion, 64),
      boolInt(d.streaming), txt(d.telemetry, 32), d.parts === undefined ? null : jsonOrNull(d.parts), partsAt,
      jsonOrNull(d.bgp), Array.isArray(d.ports) ? 1 : 0, jsonOrNull(extra),
      jsonOrNull(infoOf(d), 64 * 1024), numOrNull(d.sysAt), pctOrNull(d.cpuPct), pctOrNull(d.memPct), numOrNull(d.memTotal));
    nd++;
    // v2.641 ③: CPU·메모리 원시 표본(로컬 수집만 — 엣지 push 는 devSamples 로 따로 온다).
    if (samples && numOrNull(d.sysAt) != null && (pctOrNull(d.cpuPct) != null || pctOrNull(d.memPct) != null)) {
      const r = st.insDevSample.run(agent, cvpId, key, numOrNull(d.sysAt), pctOrNull(d.cpuPct), pctOrNull(d.memPct));
      if (Number(r.changes)) ns++;
    }
    // v3.38 ⑮: 트랜시버 일 최저 광량(링크가 올라온 것만 — 링크 없는 날은 행을 만들지 않는다).
    if (Array.isArray(d.parts) && !olderRecord) recordXcvrDay(st, agent, cvpId, key, partsAt ?? ts, d.parts);
    if (Array.isArray(d.ports)) {
      if (olderRecord) stalePorts++;
      // v3.38 ⑩ · ⑨: 직전 oper(플랩 — up → down/nolink 만 센다) · 장비 포트 수 일 기록. 옛 레코드는 건너뛴다(순서 뒤바뀜을 플랩으로 세지 않게).
      const prevRows = !olderRecord && prevTs != null ? st.selPortOper.all(agent, cvpId, key) : null;
      const prevOper = prevRows ? new Map(prevRows.map((r) => [r.port, r.oper])) : null;
      const prevRate = prevRows ? new Map(prevRows.map((r) => [r.port, r.rate_ts])) : null;   // '모름' 행의 rate_ts = 모름이 된 시각
      if (!olderRecord) recordDevPorts(st, agent, cvpId, key, ts, d.ports, prevOper, d.portsPartial === true, prevRate);
      for (const p of d.ports) {
        const name = txt(p?.name, 64);
        if (!name) continue;
        if (!olderRecord) {
          st.upPort.run(agent, cvpId, key, name, ts, descOf(p.desc), numOrNull(p.speedBps), txt(p.oper, 16), txt(p.admin, 16), txt(p.vlan, 32), txt(p.lag, 64),
            numOrNull(p.inBps), numOrNull(p.outBps), numOrNull(p.inUtil), numOrNull(p.outUtil), numOrNull(p.inErr), numOrNull(p.outErr), ts,
            txt(p.duplex, 48), txt(p.fwdModel, 48), txt(p.mac, 32), mtuOf(p.mtu), txt(p.operRaw, 48), numOrNull(p.inDrop), numOrNull(p.outDrop));
          np++;
        }
        if (samples && sampleWorthy(p)) {
          const r = insertSample(st, [agent, cvpId, key, name, ts, p.inBps, p.outBps, p.inUtil, p.outUtil, p.inErr, p.outErr, p.inDrop, p.outDrop, p.spanMs]);
          if (r) ns++; else dup++;
        }
      }
      // 이번 목록에 없는 포트(장비에서 사라진 것)는 지운다 — 목록을 읽었을 때만, 그리고 이 레코드가 최신일 때만(DB2612-01).
      //   v3.42(반증 A2-P1): 목록이 일부(portsPartial — 포인터 추종 · 상한에 잘림)면 지우지 않는다 — 빠진 포트는 장비에서 사라진 것이 아니다.
      //   일부 목록이면: 빠진 행을 '모름' 으로 적고, PARTIAL_STALE_KEEP_MS 넘게 목록에 없던 행은 지운다(보류에는 시한 — 늘 잘리는 장비에서 실제로 사라진 포트가 영원히 남았다).
      if (!olderRecord) {
        if (d.portsPartial === true) {
          // 먼저 시한 지난 '모름' 행(모름이 된 지 PARTIAL_STALE_KEEP_MS 넘음)을 지우고, 이번에 빠진 행을 '모름' 으로 적는다 — 순서가 반대면 방금 표시한 행이
          //   마지막으로 본 때(ts)가 오래됐다는 이유로 바로 지워진다(3회차 반증 R6: 8일 넘게 조용하던 장비의 첫 목록이 일부면 192 → 160행).
          st.stampNativeUnknown.run(ts, agent, cvpId, key, ts);
          if (Number(st.delPortsStaleOld.run(agent, cvpId, key, ts, ts - PARTIAL_STALE_KEEP_MS).changes)) dropPortFirstGone(st, agent, cvpId, key);
          for (const r of st.selPortsGoingStale.all(agent, cvpId, key, ts)) noteStaleWasUp(agent, cvpId, key, r.port, ts);
          st.markPortsStale.run(ts, agent, cvpId, key, ts);
        }
        else if (Number(st.delPortsOld.run(agent, cvpId, key, ts).changes)) dropPortFirstGone(st, agent, cvpId, key);
      }
    }
  }, { sliceMs: SAVE_SLICE_MS, maxItems: per, turn: () => walWriteTurn(conn) });
  if (!r.ok) { resetLinkDayMemo(); throw r.error; }
  if (nd || ns) _counts = null;
  return { devices: nd, ports: np, samples: ns, duplicates: dup, ...(stalePorts ? { stalePorts } : {}) };
}

/*
 * 일부 목록에서 빠지기 직전에 올라와 있던 포트의 기억(프로세스 메모리 — 재시작하면 잊는다: 그 사이의 플랩 한 번을 못 셀 뿐 틀린 값을 만들지 않는다).
 *   다시 목록에 보이면 꺼내 쓴다(takeStaleWasUp 이 지운다). 상한을 넘으면 통째로 비운다.
 */
const STALE_WAS_UP_MAX = 200_000;
let _staleWasUp = new Map();   // 포트 키 → 모름으로 적은 시각(그 행의 rate_ts)
const staleKey = (agent, cvpId, key, port) => `${agent}\u0000${cvpId}\u0000${key}\u0000${port}`;
function noteStaleWasUp(agent, cvpId, key, port, at) { if (_staleWasUp.size >= STALE_WAS_UP_MAX) _staleWasUp.clear(); _staleWasUp.set(staleKey(agent, cvpId, key, port), at); }
/**
 * 기억을 꺼낸다 — **그 행이 기억할 때 적은 바로 그 '모름' 행일 때만**(행의 rate_ts = 기억한 시각) 참.
 *   4회차 A2-F1: 기억이 행이 지워지는 경로(온전한 목록에서 사라짐 · 시한 삭제 · 장비 정리 · ROLLBACK)에서 안 지워져, 나중에 같은 포트가 내려간 채 빠졌다가
 *   다시 보이면 링크 내려감을 한 번 더 셌다. 시각으로 대조하면 지우는 경로를 일일이 따라가지 않아도 된다.
 */
function takeStaleWasUp(agent, cvpId, key, port, rowRateTs) {
  const k = staleKey(agent, cvpId, key, port); const at = _staleWasUp.get(k);
  _staleWasUp.delete(k);
  return at != null && rowRateTs != null && Number(rowRateTs) === Number(at);
}

/** v3.38: 링크 내려감으로 세는 oper(관리상 꺼짐은 플랩이 아니다 — 호출자가 admin 을 본다). */
const FLAP_DOWN = new Set(['down', 'nolink']);
/** v3.38 ⑩ · ⑨: 플랩(직전 up → 지금 down/nolink · 관리상 켜짐) + 장비 포트 수 일 기록. */
function recordDevPorts(st, agent, cvpId, key, ts, ports, prevOper, partial = false, prevRate = null) {
  const day = dayIndex(ts);
  const pf = portFirstSetOf(st, agent, cvpId, key);
  let total = 0; let used = 0;
  for (const p of ports) {
    const name = txt(p?.name, 64);
    if (!name) continue;
    // v3.42(반증 N5): 관리 포트는 포트 수(고갈 예측)에 넣지 않는다 — 포트 구성도 개수(portmap countSubs)와 같은 기준.
    const mgmt = /^management/i.test(name);
    if (!mgmt) total++;
    if (!mgmt && !pf.has(name)) {   // v3.47(D-5): 처음 보는 포트 — 직전 목록에 있었으면 seed(장비 기록 시작일을 따른다), 아니면 그날
      st.insPortFirst.run(agent, cvpId, key, name, day, prevOper && prevOper.has(name) ? 1 : 0);
      pf.add(name);
    }
    const oper = txt(p.oper, 16);
    if (oper === 'up') { if (!mgmt) used++; markLinkDay(st, agent, cvpId, key, name, day); }   // v3.42(A1-14): 카운터 표본이 없는 포트도 링크가 올라와 있으면 그날 쓴 것이다
    // 3회차 반증 R4: 일부 목록에서 빠져 '모름' 으로 적힌 포트가 그 전에 올라와 있었으면(기억 — _staleWasUp) 다시 보였을 때 내려가 있는 것은 플랩이다.
    const prev = prevOper ? prevOper.get(name) : undefined;
    const wasUp = prev === 'up' || (prev === 'unknown' && takeStaleWasUp(agent, cvpId, key, name, prevRate ? prevRate.get(name) : null));
    if (wasUp && FLAP_DOWN.has(oper) && txt(p.admin, 16) !== 'down') st.upFlap.run(agent, cvpId, key, name, day);
  }
  // v3.42(2회차 A2-F2): 일부 목록(portsPartial)이면 포트 수를 적지 않는다 — 192포트 장비가 total 160 으로 적혀 고갈 예측이 틀렸다(링크 날 · 플랩은 본 포트만이라 그대로).
  if (total > 0 && !partial) st.upDevPort.run(agent, cvpId, key, day, total, used, used);
}
/** v3.38 ⑮: 부품 목록의 트랜시버 → 그날 최저 Rx/Tx. 인터페이스는 optic.intf(없으면 부품 이름의 인터페이스 조각). */
const XCVR_DAY_MAX = 1024;
function recordXcvrDay(st, agent, cvpId, key, at, parts) {
  const day = dayIndex(at);
  let n = 0;
  for (const p of parts) {
    if (!p || p.kind !== 'xcvr' || p.state === 'absent') continue;
    const o = p.optic && typeof p.optic === 'object' ? p.optic : null;
    if (!o || o.linked !== true) continue;
    const intf = txt(o.intf, 64) || txt(String(p.name || '').split(' › ').map((x) => x.trim()).find((x) => /^(ethernet|et)[\d/]+$/i.test(x)), 64);
    const rx = numOrNull(o.rx ?? p.dom?.rxPower); const tx = numOrNull(o.tx ?? p.dom?.txPower);
    if (!intf || (rx == null && tx == null)) continue;
    // dBm 은 -60 ~ +15 밖이면 못 읽은 값으로 본다(장비가 -inf 대신 -40 · -99 같은 표식을 주기도 한다 — 0 으로 채우지 않는다).
    const ok = (v) => (v != null && v >= -60 && v <= 15 ? v : null);
    if (ok(rx) == null && ok(tx) == null) continue;
    st.upXcvrDay.run(agent, cvpId, key, intf, day, ok(rx), ok(tx));
    if (++n >= XCVR_DAY_MAX) break;
  }
}

/** 원시 표본 1행 + 일 롤업(표본이 새로 들어갔을 때만 — 재전송 이중 계수 방지). 반환: 새로 넣었는가. */
function insertSample(st, [agent, cvpId, key, port, ts, inBps, outBps, inUtil, outUtil, inErr, outErr, inDrop, outDrop, spanMs]) {
  // v2.922: 드롭 두 칸을 뒤에 붙였다(구버전 엣지 push 행은 없다 → undefined → null — 드롭 0 이 아니다).
  const v = [numOrNull(inBps), numOrNull(outBps), numOrNull(inUtil), numOrNull(outUtil), numOrNull(inErr), numOrNull(outErr), numOrNull(inDrop), numOrNull(outDrop)];
  // v3.88: 덮은 시간(span_ms)은 일 롤업에 넣지 않는다 — 원시 행에만(못 읽으면 null)
  const r = st.insSample.run(agent, cvpId, key, port, ts, ...v, sampleSpanMs(spanMs));
  if (Number(r.changes) === 0) return false;
  const [ib, ob, iu, ou, ie, oe, id, od] = v;
  st.upDaily.run(agent, cvpId, key, port, dayIndex(ts),
    ib ?? 0, ib == null ? 0 : 1, ib, ob ?? 0, ob == null ? 0 : 1, ob,
    iu ?? 0, iu == null ? 0 : 1, iu, ou ?? 0, ou == null ? 0 : 1, ou, ie, oe, ie == null ? 0 : 1, oe == null ? 0 : 1,
    id, od, id == null ? 0 : 1, od == null ? 0 : 1);
  // v3.38: 마지막 링크 날 · 기록 시작 날(표본은 링크가 올라온 포트만 들어온다 — sampleWorthy).
  markLinkDay(st, agent, cvpId, key, port, dayIndex(ts));
  return true;
}
/*
 * v3.42(버그 점검 1회차 A4-F6): 표본마다 같은 날 같은 값을 다시 쓰던 upsert(적재 비용 +30% 실측)를 그날 처음 한 번으로 줄인다.
 *   기억은 (장비, 포트, 날) — 날이 바뀌면 비운다. 저장된 값보다 작은 날은 SQL 이 무시하므로 기억이 틀려도 값이 틀리지 않는다(쓰기만 한 번 더).
 */
/*
 * v3.47(결정 D-5): 포트 처음 본 날. 기억(_portFirstMemo)은 **장비별** 이미 적힌 포트 집합 — 장비를 처음 만질 때 DB 에서 한 번 읽는다
 *   (5회차 A4-F1: 포트별 기억은 재시작 뒤 첫 주기에 전 포트를 다시 적고, 포트 하나가 사라지면 함대 전체 기억을 비웠다).
 *   포트 행을 지운 장비는 그 장비 기억만 버린다(dropPortFirstGone) · ROLLBACK · 장비 정리 · 모으기 뒤에는 통째로 비운다.
 */
let _portFirstMemo = new Map();   // agent␀cvp␀key → Set(port)
const PORT_FIRST_MEMO_DEVS = 20_000;
function portFirstSetOf(st, agent, cvpId, key) {
  const dk = `${agent}\u0000${cvpId}\u0000${key}`;
  let set = _portFirstMemo.get(dk);
  if (!set) {
    if (_portFirstMemo.size >= PORT_FIRST_MEMO_DEVS) _portFirstMemo.clear();
    set = new Set(st.selPortFirstOf.all(agent, cvpId, key).map((r) => r.port));
    _portFirstMemo.set(dk, set);
  }
  return set;
}
function dropPortFirstGone(st, agent, cvpId, key) {
  if (Number(st.delPortFirstGone.run(agent, cvpId, key, agent, cvpId, key).changes)) _portFirstMemo.delete(`${agent}\u0000${cvpId}\u0000${key}`);
}
let _linkDayMemo = { day: null, set: new Set() };
/** v3.42(2회차 A2-F4): ROLLBACK · 장비 정리 · 이름 모으기 뒤에는 메모를 비운다 — 메모는 최적화일 뿐이라 비워도 결과는 같다(행을 다시 적는다). */
function resetLinkDayMemo() { _linkDayMemo = { day: null, set: new Set() }; _portFirstMemo = new Map(); }   // v3.47: 포트 처음 본 날 기억도 같이
const LINK_DAY_MEMO_MAX = 400_000;
function markLinkDay(st, agent, cvpId, key, port, day) {
  if (_linkDayMemo.day !== day) _linkDayMemo = { day, set: new Set() };
  const mk = `${agent}\u0000${cvpId}\u0000${key}\u0000${port}`;
  if (_linkDayMemo.set.has(mk)) return;
  if (_linkDayMemo.set.size >= LINK_DAY_MEMO_MAX) _linkDayMemo.set.clear();
  _linkDayMemo.set.add(mk);
  st.upLastLink.run(agent, cvpId, key, port, day);
  st.upFirstDay.run(agent, cvpId, key, day);
}

/**
 * 중앙: 엣지 push 의 원시 표본 행 적재. rows: [[cvpId, deviceKey, port, ts, inBps, outBps, inUtil, outUtil, inErr, outErr(, inDrop, outDrop — v2.922 새 엣지 12칸)(, spanMs — v3.88 13칸)], …]
 * ⚠ 호출자가 소유권(cvpId ∈ serversForAgent(agent))을 먼저 걸러야 한다.
 */
export const IMPORT_TXN_ROWS = 2_000;
export async function importSamples(agent, rows = []) {
  const db = await open();
  if (!db) return { inserted: 0, duplicates: 0, unavailable: true };
  let ins = 0; let dup = 0;
  /*
   * v2.611(DB2611-04): 2,000행 단위 트랜잭션 + **COMMIT 뒤** 양보. 한 번에 수만 행을 동기로 넣으면 그동안 이벤트 루프가 멈춘다
   *   (30만 행 표에서 7,600행 170ms 실측). ⚠ 양보는 반드시 COMMIT 뒤 — BEGIN 을 연 채 양보하면 같은 연결을 쓰는 다른 요청의
   *   BEGIN 이 'cannot start a transaction within a transaction' 으로 실패한다(재현). 한 행의 INSERT·일 롤업·최신 갱신은
   *   같은 하위 트랜잭션 안이라 재전송 이중 계수 방지(INSERT OR IGNORE + changes — v2.550.3)는 그대로다.
   */
  for (let i = 0; i < rows.length; i += IMPORT_TXN_ROWS) {
    if (i > 0) await yieldTurn();
    const part = rows.slice(i, i + IMPORT_TXN_ROWS);
    const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
    try {
      db.conn.exec('BEGIN IMMEDIATE');
      try {
        for (const r of part) {
          if (insertSample(db.st, [agent, r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11], r[12]])) {
            ins++;
            if (r.length >= 12) db.st.rateFromSample.run(...[r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11]].map(numOrNull), r[3], agent, r[0], r[1], r[2], r[3]);
            else db.st.rateFromSampleNoDrop.run(...[r[4], r[5], r[6], r[7], r[8], r[9]].map(numOrNull), r[3], agent, r[0], r[1], r[2], r[3]);
          } else dup++;
        }
        db.conn.exec('COMMIT');
      } catch (e) { resetLinkDayMemo(); try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
    } finally { turnDone(); }
  }
  if (ins) _counts = null;
  return { inserted: ins, duplicates: dup };
}

/**
 * 중앙: 구성이 바뀌지 않아 레코드 없이 온 장비의 수집 시각만 올린다(엣지 push 의 touch — [cvpId, key, ts]).
 * ⚠ 호출자가 소유권을 먼저 걸러야 한다.
 */
export async function touchDevices(agent, touch = []) {
  if (!touch.length) return { touched: 0 };
  const db = await open();
  if (!db) return { touched: 0, unavailable: true };
  let n = 0;
  const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
  try {
    db.conn.exec('BEGIN IMMEDIATE');
    try {
      for (const [cvpId, key, ts] of touch) n += Number(db.st.touchDevice.run(ts, agent, cvpId, key).changes);
      db.conn.exec('COMMIT');
    } catch (e) { try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
  } finally { turnDone(); }
  return { touched: n };
}

/**
 * 그 agent·cvp 의 장비 중 keepKeys 에 없는 것을 지운다(인벤토리를 **온전히** 읽었을 때만 부를 것 — 일부만 보고 지우면 거짓 삭제).
 * cvpIds 가 주어지면 그 agent 의 **그 밖의 cvp** 행도 지운다(등록부에서 빠진 CVP).
 */
export async function pruneDevices(agent, keepByCvp = {}, { cvpIds = null } = {}) {
  const db = await open();
  if (!db) return { removed: 0 };
  let removed = 0;
  const dropCvps = [];
  const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
  try {
    db.conn.exec('BEGIN IMMEDIATE');
    try {
      if (Array.isArray(cvpIds)) {
        const keep = new Set(cvpIds.map(String));
        const have = db.conn.prepare('SELECT DISTINCT cvp_id AS c FROM device_latest WHERE agent=?').all(agent).map((r) => r.c);
        for (const c of have) if (!keep.has(c)) {
          removed += Number(db.conn.prepare('DELETE FROM device_latest WHERE agent=? AND cvp_id=?').run(agent, c).changes);
          db.conn.prepare('DELETE FROM port_latest WHERE agent=? AND cvp_id=?').run(agent, c);
          db.conn.prepare('DELETE FROM port_lastlink WHERE agent=? AND cvp_id=?').run(agent, c);   // v3.38 최신 표(장비 수 × 포트)
          db.conn.prepare('DELETE FROM dev_linkhist WHERE agent=? AND cvp_id=?').run(agent, c);
          db.conn.prepare('DELETE FROM port_firstseen WHERE agent=? AND cvp_id=?').run(agent, c);   // v3.47 D-5
          dropCvps.push(c);   // v2.924(B-② · 반증 L-2): L2 는 COMMIT 뒤 조각으로
        }
      }
      for (const [cvpId, keys] of Object.entries(keepByCvp)) {
        if (!Array.isArray(keys)) continue;
        const keep = new Set(keys.map(String));
        const have = db.conn.prepare('SELECT device_key AS k FROM device_latest WHERE agent=? AND cvp_id=?').all(agent, cvpId).map((r) => r.k);
        for (const k of have) if (!keep.has(k)) {
          removed += Number(db.conn.prepare('DELETE FROM device_latest WHERE agent=? AND cvp_id=? AND device_key=?').run(agent, cvpId, k).changes);
          db.conn.prepare('DELETE FROM port_latest WHERE agent=? AND cvp_id=? AND device_key=?').run(agent, cvpId, k);
          db.conn.prepare('DELETE FROM port_lastlink WHERE agent=? AND cvp_id=? AND device_key=?').run(agent, cvpId, k);   // v3.38
          db.conn.prepare('DELETE FROM dev_linkhist WHERE agent=? AND cvp_id=? AND device_key=?').run(agent, cvpId, k);
          db.conn.prepare('DELETE FROM port_firstseen WHERE agent=? AND cvp_id=? AND device_key=?').run(agent, cvpId, k);   // v3.47 D-5
          dropL2(db.conn, agent, cvpId, k);   // v2.924(B-②)
        }
      }
      db.conn.exec('COMMIT');
      if (removed) resetLinkDayMemo();   // v3.42(2회차 A2-F4 · 3회차 A2-F4): 링크 날 행을 **지웠을 때만** 메모를 비운다(늘 비우면 주기마다 전 포트를 다시 upsert 했다)
    } catch (e) { try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
  } finally { turnDone(); }
  if (removed) _counts = null;
  // v2.924(B-② · 반증 L-2·L-6): 위임에서 빠진 CVP 의 L2 전체 · 목록을 받은 CVP 의 고아 L2(장비 행이 없는 키) — 조각으로 지운다.
  try {
    for (const c of dropCvps) { await dropL2Where(db.conn, 'agent=? AND cvp_id=?', [agent, c]); await dropEpWhere(db.conn, 'agent=? AND cvp_id=?', [agent, c]); }   // v2.935 C-③
    for (const cvpId of Object.keys(keepByCvp || {})) {
      if (!Array.isArray(keepByCvp[cvpId])) continue;
      /*
       * v2.932(점검 E1-06): 예전에는 push 마다 고아가 0건이어도 그 CVP 의 L2 행 전부를 NOT IN 으로 훑었다(40만 행 68ms — cvp-data 청크 0 마다).
       *   고아 장비 키는 장비당 1행인 l2_meta 에서 먼저 고르고 그 키만 지운다(스캔 비용 = 장비 수). l2_meta 없이 남은 행(예외 경로)은
       *   전체 훑기를 (agent, CVP)마다 L2_FULL_SWEEP_MS 에 한 번만 한다 — 정리를 없애지 않고 횟수만 줄인다.
       */
      const orphan = db.conn.prepare('SELECT device_key AS k FROM l2_meta WHERE agent=? AND cvp_id=? AND device_key NOT IN (SELECT device_key FROM device_latest WHERE agent=? AND cvp_id=?)')
        .all(agent, cvpId, agent, cvpId).map((r) => r.k);
      for (const k of orphan) await dropL2Where(db.conn, 'agent=? AND cvp_id=? AND device_key=?', [agent, cvpId, k]);
      const sweepKey = `${agent}\u0000${cvpId}`;
      const last = _l2FullSweepAt.get(sweepKey) || 0;
      if (Date.now() - last >= L2_FULL_SWEEP_MS) {
        _l2FullSweepAt.set(sweepKey, Date.now());
        if (_l2FullSweepAt.size > 4096) _l2FullSweepAt.delete(_l2FullSweepAt.keys().next().value);
        await dropL2Where(db.conn, 'agent=? AND cvp_id=? AND device_key NOT IN (SELECT device_key FROM device_latest WHERE agent=? AND cvp_id=?)', [agent, cvpId, agent, cvpId]);
      }
    }
  } catch (e) { console.warn(`[cvp-db] L2 정리 실패(다음 정리 때 다시): ${e.message}`); }
  return { removed };
}

/**
 * v2.611(CEN2611-02): 같은 엣지가 대소문자만 다른 이름으로 남긴 행을 저장 키(agentKey) 하나로 모은다(프로세스당 키마다 1회).
 * 변형 이름은 작은 최신 표(device_latest·port_latest)에서 찾고, 표본·일 롤업은 인덱스 선행열(agent)로 옮긴다.
 *
 * v2.612 PERF2612-01: 옮기기는 **행 청크**(ADOPT_CHUNK_ROWS)마다 트랜잭션 · COMMIT 뒤 양보다. 예전에는 표마다 UPDATE 한 문장이라
 *   원시 표본 100만 행에 약 13초 이벤트 루프가 멈췄다(cvp-data 요청 처리 중). 그리고 **요청을 붙잡지 않는다** — 호출부
 *   (routes/central.js 의 cvp-data)는 결과를 기다리지만 이 함수는 옮기기를 백그라운드로 시작하고 곧바로 돌아온다(키마다 한 번만 —
 *   진행 중이면 같은 작업을 공유). 옮기는 동안 새 push 는 저장 키로 적재되고 변형 행과의 충돌은 아래 규칙이 합친다.
 *   { wait:true } 는 끝날 때까지 기다린다(테스트·수동 정리).
 * v2.612 RECENT2612-04: 충돌을 **버리지 않고 합친다** — 예전 UPDATE OR IGNORE 뒤 DELETE 는 같은 날 일 롤업(표본 수·합·최대)을
 *   통째로 잃었다. 일 롤업은 upDaily 와 같은 규칙(합·표본 수는 더하고 최대는 MAX)으로 저장 키 행에 더하고, 최신 표는 ts 가 더 큰
 *   쪽을 남긴다. 원시 표본은 (…, ts) 가 같으면 같은 측정이라 한 벌만 남긴다.
 */
export const ADOPT_CHUNK_ROWS = 5_000;
const _adopted = new Set();
const _adopting = new Map(); // key → Promise
const ADOPT_PK = {
  device_latest: ['cvp_id', 'device_key'],
  port_latest: ['cvp_id', 'device_key', 'port'],
  port_sample: ['cvp_id', 'device_key', 'port', 'ts'],
  port_daily: ['cvp_id', 'device_key', 'port', 'day'],
  // v2.680(감사 F-01): v2.640/641 에 같은 agent 축으로 추가된 표도 옮긴다 — 빠지면 담당 엣지 표기가 대소문자만 바뀌었을 때
  //   옛 이름의 열린 장애가 영구 보류되고(관측에 없다) 새 키로 다시 열려 알림이 한 번 더 나가며, 이벤트·CPU 추이가 두 벌이 된다.
  device_sample: ['cvp_id', 'device_key', 'ts'],
  cvp_event: ['cvp_id', 'ev_key', 'ts'],
  cvp_fault_state: ['cvp_id', 'device_key', 'fault_key'],
  cvp_fault_event: [], // PK 가 id 라 충돌이 없다 — agent 만 바꾼다
  // v3.42(버그 점검 1회차 A4-F8): v3.38 네트워크 기능 표도 옮긴다 — 빠지면 엣지 이름이 대소문자만 바뀌었을 때 마지막 링크 날 · 기록 시작 날이
  //   옛 이름 행에 남아 회수 · 예측 기록이 끊겼다(백필은 한 번만 돈다). 겹치는 행은 합친다(NET_MERGE — 2회차 A2-F1: 예전 '변형 행은 버림' 은 기록 시작 날을 오늘로 바꿨다).
  port_lastlink: ['cvp_id', 'device_key', 'port'],
  dev_linkhist: ['cvp_id', 'device_key'],
  port_firstseen: ['cvp_id', 'device_key', 'port'],   // v3.47 D-5 — 겹치면 이른 날
  port_flap_daily: ['cvp_id', 'device_key', 'port', 'day'],
  dev_port_daily: ['cvp_id', 'device_key', 'day'],
  xcvr_daily: ['cvp_id', 'device_key', 'intf', 'day'],
};
/** 최신 행 비교 열 — 변형 쪽이 더 새면 저장 키 행을 비우고 변형 행을 옮긴다. */
const NEWER_COL = { device_latest: 'ts', port_latest: 'ts', cvp_fault_state: 'last_seen', port_lastlink: 'day' };
const IN_CHUNK = 'rowid IN (SELECT value FROM json_each(?))';
function dailyMergeSql() {
  const mx = (c) => `${c}=NULLIF(MAX(IFNULL(port_daily.${c},-1e308), IFNULL(v.${c},-1e308)), -1e308)`;
  const errSum = (c) => `${c}=CASE WHEN v.${c} IS NULL THEN port_daily.${c} ELSE IFNULL(port_daily.${c},0)+v.${c} END`;
  const sums = ['in_bps', 'out_bps', 'in_util', 'out_util'].flatMap((m) => [`${m}_sum=port_daily.${m}_sum+v.${m}_sum`, `${m}_n=port_daily.${m}_n+v.${m}_n`, mx(`${m}_max`)]);
  return `UPDATE port_daily SET samples=port_daily.samples+v.samples, ${sums.join(', ')},
      ${errSum('in_err_sum')}, ${errSum('out_err_sum')}, in_err_n=port_daily.in_err_n+v.in_err_n, out_err_n=port_daily.out_err_n+v.out_err_n,
      ${errSum('in_drop_sum')}, ${errSum('out_drop_sum')}, in_drop_n=port_daily.in_drop_n+v.in_drop_n, out_drop_n=port_daily.out_drop_n+v.out_drop_n
    FROM (SELECT * FROM port_daily WHERE ${IN_CHUNK}) AS v
    WHERE port_daily.agent=? AND ${ADOPT_PK.port_daily.map((c) => `port_daily.${c}=v.${c}`).join(' AND ')}`;
}
/*
 * v3.42(버그 점검 2회차 A2-F1): v3.38 네트워크 표는 같은 키가 겹치면 **합친다**(변형 행을 버리지 않는다). 수신 핸들러는 모으기를 기다리지 않고
 *   새 이름으로 바로 적재하므로, 모으기가 닿을 때는 오늘 행이 먼저 있다 — 버리면 기록 시작 날이 '오늘' 로 바뀌어 회수 'never' 후보가 사라졌다.
 *   기록 시작 날 = 더 이른 날 · 플랩 = 합 · 포트 수 = 사용 최대는 큰 쪽(전체 · 마지막은 저장 키 쪽 — 최신 레코드) · GBIC 최저 = 작은 쪽 · 표본 수 = 합.
 */
const nnMin = (t, c) => `${c}=CASE WHEN v.${c} IS NULL THEN ${t}.${c} WHEN ${t}.${c} IS NULL THEN v.${c} ELSE MIN(${t}.${c}, v.${c}) END`;
const PF_SEED_MERGE = (t, v) => `CASE WHEN ${v}.first_day < ${t}.first_day THEN ${v}.seed WHEN ${v}.first_day > ${t}.first_day THEN ${t}.seed ELSE MAX(${t}.seed, ${v}.seed) END`;
const NET_MERGE = {
  dev_linkhist: () => 'first_day=MIN(dev_linkhist.first_day, v.first_day)',
  // 처음 본 날은 이른 쪽 · seed 도 **이른 쪽 행의 값**(같은 날이면 MAX) — 수정 검토 V1: MAX 만 보면 모으기 도중 새 이름 첫 저장이 만든 seed 행(오늘)이
  //   옛 이름의 seed 0 행(업그레이드 뒤 새로 단 포트 · 20일 전)을 seed 로 바꿔 거짓 'never' 후보를 냈다. SQLite 의 SET 식은 모두 갱신 전 값으로 계산한다.
  port_firstseen: () => `first_day=MIN(port_firstseen.first_day, v.first_day), seed=${PF_SEED_MERGE('port_firstseen', 'v')}`,
  port_flap_daily: () => 'downs=port_flap_daily.downs+v.downs',
  dev_port_daily: () => 'used_max=MAX(dev_port_daily.used_max, v.used_max)',
  xcvr_daily: () => `${nnMin('xcvr_daily', 'rx_min')}, ${nnMin('xcvr_daily', 'tx_min')}, n=xcvr_daily.n+v.n`,
};
function netMergeSql(t) {
  return `UPDATE ${t} SET ${NET_MERGE[t]()} FROM (SELECT * FROM ${t} WHERE ${IN_CHUNK}) AS v WHERE ${t}.agent=? AND ${ADOPT_PK[t].map((c) => `${t}.${c}=v.${c}`).join(' AND ')}`;
}
async function adoptTable(db, t, key, variant, chunkRows) {
  const pk = ADOPT_PK[t];
  const sel = db.conn.prepare(`SELECT rowid AS r FROM ${t} WHERE agent=? LIMIT ?`);
  const nc = NEWER_COL[t];
  // 장애 상태는 어느 쪽이 남든 처음 본 시각은 더 이른 쪽이다(먼저 저장 키 행에 반영해 둔다).
  const keepFirstSeen = t === 'cvp_fault_state'
    ? db.conn.prepare(`UPDATE cvp_fault_state SET first_seen=MIN(cvp_fault_state.first_seen, v.first_seen)
        FROM (SELECT * FROM cvp_fault_state WHERE ${IN_CHUNK}) AS v
        WHERE cvp_fault_state.agent=? AND ${pk.map((c) => `cvp_fault_state.${c}=v.${c}`).join(' AND ')}`)
    : null;
  // v2.681(감사 R2A-04): 변형 행이 더 새로워 그쪽이 남는 경우도 처음 본 시각은 더 이른 쪽이어야 한다.
  const keepFirstSeenVariant = t === 'cvp_fault_state'
    ? db.conn.prepare(`UPDATE cvp_fault_state SET first_seen=MIN(cvp_fault_state.first_seen, k.first_seen)
        FROM (SELECT * FROM cvp_fault_state WHERE agent=?) AS k
        WHERE cvp_fault_state.${IN_CHUNK} AND ${pk.map((c) => `cvp_fault_state.${c}=k.${c}`).join(' AND ')}`)
    : null;
  const newerVariant = nc
    ? db.conn.prepare(`DELETE FROM ${t} WHERE agent=? AND EXISTS (SELECT 1 FROM ${t} v WHERE v.${IN_CHUNK} AND v.agent=? AND ${pk.map((c) => `v.${c}=${t}.${c}`).join(' AND ')} AND v.${nc} > ${t}.${nc})`)
    : null;
  const mergeDaily = t === 'port_daily' ? db.conn.prepare(dailyMergeSql()) : NET_MERGE[t] ? db.conn.prepare(netMergeSql(t)) : null;
  const move = db.conn.prepare(`UPDATE OR IGNORE ${t} SET agent=? WHERE agent=? AND ${IN_CHUNK}`);
  const dropRest = db.conn.prepare(`DELETE FROM ${t} WHERE agent=? AND ${IN_CHUNK}`);
  let moved = 0; let merged = 0;
  for (;;) {
    const ids = sel.all(variant, chunkRows).map((x) => x.r);
    if (!ids.length) break;
    const j = JSON.stringify(ids);
    const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
    try {
      db.conn.exec('BEGIN IMMEDIATE');
      try {
        if (keepFirstSeen) { keepFirstSeen.run(j, key); keepFirstSeenVariant.run(key, j); }
        if (newerVariant) newerVariant.run(key, j, variant);          // 변형 쪽이 더 새 최신 행이면 저장 키 행을 비운다
        if (mergeDaily) merged += Number(mergeDaily.run(j, key).changes); // 같은 날 일 롤업은 합친다
        moved += Number(move.run(key, variant, j).changes);
        dropRest.run(variant, j);                                        // 남은 것은 합쳤거나(일 롤업) 저장 키 쪽이 새것·같은 측정이다
        db.conn.exec('COMMIT');
      } catch (e) { try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
    } finally { turnDone(); }
    await yieldTurn(); // COMMIT 뒤에만 양보(v2.611 DB2611-04)
  }
  return { moved, merged };
}
async function runAdopt(db, key, variants, chunkRows) {
  let moved = 0; let merged = 0;
  resetLinkDayMemo();
  // v2.924(B-②): L2(LLDP·MAC 테이블)는 '장비마다 최신 한 벌' 이라 옮겨 합치면 두 시각의 목록이 섞인다 — 변형 이름의 행은 지운다.
  //   엣지가 지금 쓰는 이름(key)으로 다시 보내고(바뀐 장비 · 전량 갱신 주기), 그동안 매칭은 key 의 행만 쓴다.
  for (const v of variants) { await dropL2Where(db.conn, 'agent=?', [v]); await dropEpWhere(db.conn, 'agent=?', [v]); }   // 반증 L-2: 조각으로 · v2.935 EndpointLocation 도
  for (const v of variants) {
    for (const t of Object.keys(ADOPT_PK)) {
      const r = await adoptTable(db, t, key, v, chunkRows);
      moved += r.moved; merged += r.merged;
    }
  }
  _counts = null;
  console.warn(`[cvp-db] 대소문자만 다른 엣지 이름 ${variants.map((x) => `'${capStr(x, 64)}'`).join(', ')} 의 행을 '${capStr(key, 64)}' 로 모았습니다(${moved}행 이동 · 같은 날 일 롤업 ${merged}행 합침)`);
  return { moved, merged, variants };
}
export async function adoptAgentVariants(agentKey, { wait = false, chunkRows = ADOPT_CHUNK_ROWS } = {}) {
  const key = String(agentKey ?? '');
  if (!key || _adopted.has(key)) return { moved: 0, variants: [] };
  let job = _adopting.get(key);
  if (!job) {
    const db = await open();
    if (!db) return { moved: 0, variants: [], unavailable: true };
    job = _adopting.get(key); // open 을 기다리는 사이 다른 호출이 시작했을 수 있다
    if (!job) {
      const lo = key.toLowerCase();
      const found = new Set();
      for (const t of ['device_latest', 'port_latest', 'cvp_fault_state', 'cvp_event']) {
        for (const r of db.conn.prepare(`SELECT DISTINCT agent AS a FROM ${t} WHERE agent <> '' AND LOWER(TRIM(agent)) = ?`).all(lo)) if (r.a !== key) found.add(r.a);
      }
      if (!found.size) { _adopted.add(key); return { moved: 0, variants: [] }; }
      const per = Math.max(1, Math.floor(Number(chunkRows)) || ADOPT_CHUNK_ROWS);
      job = runAdopt(db, key, [...found], per)
        .then((r) => { _adopted.add(key); return r; })
        .catch((e) => { console.warn(`[cvp-db] 엣지 이름 변형 행 모으기 실패('${capStr(key, 64)}') — 다음 push 때 다시 시도합니다: ${e.message}`); throw e; })
        .finally(() => { _adopting.delete(key); });
      job.catch(() => { /* 위에서 콘솔에 남겼다 — 백그라운드 실행의 unhandled rejection 방지 */ });
      _adopting.set(key, job);
    }
  }
  if (wait) return job;
  return { moved: 0, variants: [], background: true };
}

/** 그 agent·cvp 의 장비 행 수(COL2611-05 prune 보류 판정용). DB 불가면 null. */
export async function deviceCount(agent, cvpId) {
  const db = await open();
  if (!db) return null;
  return Number(db.conn.prepare('SELECT COUNT(*) AS n FROM device_latest WHERE agent=? AND cvp_id=?').get(agent, cvpId)?.n || 0);
}

/** 최신 장비 목록(행 → 공개 모양). agent 가 null 이면 전부. */
export async function listDeviceRows({ agent = null, cvpId = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const where = []; const args = [];
  if (agent != null) { where.push('agent=?'); args.push(agent); }
  if (cvpId != null) { where.push('cvp_id=?'); args.push(cvpId); }
  const rows = db.conn.prepare(`SELECT * FROM device_latest ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY cvp_id, hostname LIMIT 20000`).all(...args);
  // 포트 요약은 장비별 집계 1회(GROUP BY 는 합계라 '최신 1건' 문제와 무관 — port_latest 는 이미 최신 표다).
  const pw = []; const pa = [];
  if (agent != null) { pw.push('agent=?'); pa.push(agent); }
  if (cvpId != null) { pw.push('cvp_id=?'); pa.push(cvpId); }
  const ports = db.conn.prepare(`SELECT agent, cvp_id, device_key, COUNT(*) AS total, SUM(oper='up') AS up, SUM(oper='down' AND admin='up') AS down, SUM(oper='nolink') AS nolink FROM port_latest ${pw.length ? `WHERE ${pw.join(' AND ')}` : ''} GROUP BY agent, cvp_id, device_key`).all(...pa);
  const pmap = new Map(ports.map((r) => [`${r.agent}\u0000${r.cvp_id}\u0000${r.device_key}`, { total: Number(r.total), up: Number(r.up || 0), down: Number(r.down || 0), ...(Number(r.nolink) > 0 ? { noLink: Number(r.nolink) } : {}) }]));
  // v3.42(2회차 A4-F8): 장비마다 parts_json 을 푸는 변환(500대 35~95ms)을 시간 기준 양보로 나눈다.
  const out = []; const y = createYielder(15);
  for (const r of rows) { out.push(rowToDevice(r, pmap.get(`${r.agent}\u0000${r.cvp_id}\u0000${r.device_key}`))); await y(); }
  return { rows: out };
}

/**
 * v2.680(감사 E-04): parts_json·bgp_json 파싱 기억 — 장애 판정이 적재마다(디바운스 15초) 전 장비를 읽는데 부품 목록은
 *   30분 주기로만 바뀐다(200대 × 부품 110개 = 호출당 68~101ms). 원문 문자열이 같을 때만 직전 파싱 결과를 재사용한다
 *   (호출부는 목록을 제자리에서 바꾸지 않는다 — grep 확인). 상한을 넘으면 통째로 비운다(장비 수 규모라 드물다).
 */
const _parsedCache = new Map();
const PARSED_CACHE_MAX = 4_000;
function parseJsonCached(slot, raw) {
  if (raw == null) return parseJson(raw);
  const hit = _parsedCache.get(slot);
  if (hit && hit.raw === raw) return hit.val;
  const val = parseJson(raw);
  if (_parsedCache.size >= PARSED_CACHE_MAX) _parsedCache.clear();
  _parsedCache.set(slot, { raw, val });
  return val;
}

function rowToDevice(r, portSum) {
  const slot = `${r.agent}\u0000${r.cvp_id}\u0000${r.device_key}`;
  const parts = parseJsonCached(`p\u0000${slot}`, r.parts_json);
  const bgp = parseJsonCached(`b\u0000${slot}`, r.bgp_json);
  return {
    agent: r.agent, cvpId: r.cvp_id, key: r.device_key, collectedAt: Number(r.ts),
    hostname: r.hostname || '', model: r.model || '', serial: r.serial || '', mgmtIp: r.mgmt_ip || '', eosVersion: r.eos_version || '',
    streaming: r.streaming == null ? null : r.streaming === 1,
    telemetry: r.telemetry || '',
    partsList: Array.isArray(parts) ? parts : null, partsAt: r.parts_at == null ? null : Number(r.parts_at),
    bgpPeers: Array.isArray(bgp) ? bgp : null,
    portsRead: r.ports_read === 1,
    ports: r.ports_read === 1 ? (portSum || { total: 0, up: 0, down: 0 }) : null,
    extra: parseJson(r.extra_json) || {},
    // v2.641: 개요·CPU·메모리(열이 없던 구버전 행은 null — 못 읽음)
    info: parseJson(r.info_json) || null,
    sysAt: r.sys_ts == null ? null : Number(r.sys_ts), cpuPct: r.cpu_pct ?? null, memPct: r.mem_pct ?? null, memTotal: r.mem_total ?? null,
  };
}

/**
 * v2.643: 이벤트의 장비 식별자(대개 시리얼) → 장비 키·호스트명 색인. 이벤트 화면이 시리얼 대신 호스트명을 보이고
 *   클릭하면 장비 상세를 열게 한다. 행 수는 장비 수(수백)라 가볍다 — 이벤트 행마다 조회하지 않고 한 번에 읽는다.
 * @returns {Promise<{rows:Array<{agent:string,cvpId:string,key:string,serial:string,hostname:string}>, unavailable?:true}>}
 */
export async function deviceNameIndex({ cvpId = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const rows = db.conn.prepare(`SELECT agent, cvp_id, device_key, serial, hostname FROM device_latest ${cvpId != null ? 'WHERE cvp_id=?' : ''} LIMIT 20000`).all(...(cvpId != null ? [cvpId] : []));
  return { rows: rows.map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.device_key, serial: r.serial || '', hostname: r.hostname || '' })) };
}

/** 장비 하나의 최신(부품·BGP 원소 포함) + 포트 목록. */
export async function deviceDetail(agent, cvpId, key) {
  const db = await open();
  if (!db) return null;
  const r = db.conn.prepare('SELECT * FROM device_latest WHERE agent=? AND cvp_id=? AND device_key=?').get(agent, cvpId, key);
  if (!r) return null;
  const ports = db.conn.prepare('SELECT * FROM port_latest WHERE agent=? AND cvp_id=? AND device_key=? ORDER BY port LIMIT 4096').all(agent, cvpId, key)
    .map((p) => ({ name: p.port, speedBps: p.speed_bps, oper: p.oper || 'unknown', admin: p.admin || 'unknown', vlan: p.vlan || '', lag: p.lag || '',
      inBps: p.in_bps, outBps: p.out_bps, inUtil: p.in_util, outUtil: p.out_util, inErr: p.in_err, outErr: p.out_err, inDrop: p.in_drop ?? null, outDrop: p.out_drop ?? null, ts: Number(p.ts), ...portDetailOf(p) }));
  // v2.630 A2-02: 합계 판정은 parse.portsSummary 하나를 쓴다(미연결 'nolink' 는 down 이 아니다 — 개수는 noLink).
  const pSum = portsSummary(ports);
  return { device: rowToDevice(r, pSum), ports: r.ports_read === 1 ? ports : null };
}

/**
 * v2.923(B-①): 포트 몇 개의 최근 창(기본 24시간) 오류·드롭 합 — 원시 표본(port_sample, 고유 인덱스 (agent,cvp,key,port,ts))을 읽어 JS 로 더한다
 *   (집계 함수 두 개를 한 문장에 쓰지 않는다 — perf-db 규약). 값이 없는 표본(첫 주기·간격 비정상·리셋·드롭 수집 전·구버전 엣지)은 더하지 않고
 *   n 에 세지 않는다 — 화면이 '표본 n/전체' 로 부분 합임을 밝힌다.
 *   v3.88(통신 경로 점검): 포트당 표본 상한 `limit`(기본 5,000 — 예전 값) — 닿으면 **가장 최근 표본부터** 읽고 `truncated:true` 를 단다
 *   (예전에는 아무 5,000행을 읽고 말없이 잘랐다 — 7일 창 · 1분 주기면 10,080행이라 합이 모자랐다). 큰 창은 호출자가 limit 을 창 ÷ 최소 주기로 준다.
 *   span:true 면 읽은 표본의 oldestTs · newestTs 도 싣는다(기본은 싣지 않는다 — 기존 호출자의 모양 그대로).
 * @param {Array<{agent:string,cvpId:string,key:string,port:string}>} ports  상한 16
 * @returns {Promise<Map<string,{inErr:number|null,outErr:number|null,inDrop:number|null,outDrop:number|null,samples:number,dropN:number,errN:number,truncated?:true}>>} 키 `${agent}\u0000${cvpId}\u0000${key}\u0000${port}`
 */
export const PORT_WINDOW_LIMIT_MAX = 20_000;
export async function portWindowSums(ports = [], { sinceMs = 24 * 3600_000, recentMs = 0, now = Date.now(), limit = 5000, span = false } = {}) {
  const out = new Map();
  const db = await open();
  if (!db) return out;
  const lim = Math.min(PORT_WINDOW_LIMIT_MAX, Math.max(1, Math.floor(Number(limit) || 5000)));
  const q = db.conn.prepare(`SELECT ts, in_err, out_err, in_drop, out_drop${span ? ', span_ms' : ''} FROM port_sample WHERE agent=? AND cvp_id=? AND device_key=? AND port=? AND ts>=? ORDER BY ts DESC LIMIT ?`);
  // 창 밖 바로 앞 저장 행(span:true · 상한에 닿지 않았을 때) — 창 안 가장 오래된 행의 간격도 실제 저장 간격으로 자른다(반증 5회차 E4 · 점검 B5-3: 그 행만 엣지 주장 그대로였다)
  const qPrev = span ? db.conn.prepare('SELECT ts FROM port_sample WHERE agent=? AND cvp_id=? AND device_key=? AND port=? AND ts<? ORDER BY ts DESC LIMIT 1') : null;
  const rec = Number(recentMs) > 0 ? now - Number(recentMs) : null;
  const since = now - sinceMs;
  // 행 루프는 덩어리마다 시간 기준 양보(반증 4회차 P1 · 점검 A P1: 1만 행 포트 하나가 18ms 로 조각 예산을 넘었다) — DB 읽기(q.all) 자체는 한 번
  const y = createYielder(15);
  const CHUNK = 2_000;
  for (const p of (Array.isArray(ports) ? ports : []).slice(0, 16)) {
    const fresh = () => ({ inErr: null, outErr: null, inDrop: null, outDrop: null, samples: 0, dropN: 0, errN: 0 });
    const acc = fresh();
    const recent = rec != null ? fresh() : null;   // v2.925(B-③): 같은 행에서 최근 창(예: 1시간)도 함께 — ESXi 실시간 1시간과 나란히 놓는다
    const got = q.all(String(p.agent ?? ''), String(p.cvpId), String(p.key), String(p.port), since, lim + 1);
    const n = Math.min(got.length, lim);
    const prevTs = qPrev && got.length && got.length <= lim ? numOrNull(qPrev.get(String(p.agent ?? ''), String(p.cvpId), String(p.key), String(p.port), since)?.ts) : null;
    if (got.length > lim) acc.truncated = true;
    /*
     * span(선택 · v3.88): 가장 이른 · 늦은 시각 · 간격 중앙값(medStep — 엣지 포트는 그 엣지 주기를 모른다) · **덮은 시간**(재설계 A · 점검 A R3-1) — 한 번에 돈다.
     *   덮은 시간 = 칸마다 값이 있는 표본이 실제로 덮은 시간(span_ms — 직전 표본 → 이 표본)의 창 안 몫. 엣지가 보낸 span 은 **더 오래된 저장 행까지의 간격**을 넘을 수 없다
     *   (그 사이 표본은 저장되지 않았을 뿐 수집은 됐다 — 반증 4회차 B4-9: 표본 둘이 '하루' 씩 주장하면 창 전체를 덮었다). span 을 모르는 옛 행은 더 오래된 저장 행까지의
     *   간격을 상한으로 잘라 추정 몫(estMs)에 더한다(반증 4회차 D6: 옛 행을 한 간격으로 곱하면 주기를 바꾼 이력에서 크게 틀렸다). 상한 = 이웃 간격(앞 · 자기 · 뒤)의
     *   중앙값 × 3(차이 계산 한계 '주기 × 3' 과 같은 근거 — 그때의 주기를 따라가므로 주기를 바꾼 이력에서도 맞고, 이웃보다 튀는 공백은 잘린다). 지금 설정 주기를 바닥으로
     *   쓰지 않는다(반증 5회차 E5 · 점검 A5-1: 주기를 늘린 뒤 옛 행의 공백이 '다 덮음' 이 됐다). 지금 설정 주기를 **상한**으로도 쓰지 않는다(반증 8회차 H1: 주기 × 4 상한이
     *   주기를 줄인 직후의 옛 행 · 실행 시간이 주기의 3배를 넘는 고지연 수집을 '기간 일부' 로 말했다 — 4회차 D6 재발). 고르게 빠진 옛 행(이웃 간격이 모두 길다 — 반증 7회차 G4)은
     *   덮음으로 읽힌다(타협 — 옛 행만 · 추정 표지 · 그때 주기를 몰라 정상 긴 주기와 가를 수 없다). 가장 이른 행의 간격은 창 밖 바로 앞 저장 행(prevTs)까지 · 그것도 없으면 옛 행은 개수만(estN — 판정이 추정 간격으로 대신)
     *   · 새 행은 관측 간격 중앙값 × 3 으로 자른다. newestSpan = 마지막 표본의 간격 · oldestStart = 가장 이른 표본이 덮기 시작한 때.
     */
    const legacy = span ? [] : null;   // [i, t, gap, di, dO, vi, vo] — 상한(이웃 간격)은 다 돈 뒤에 안다
    const gapAt = span ? new Array(n).fill(null) : null;
    const cov = span ? { inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 } : null;
    const estMs = span ? { inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 } : null;
    const est = span ? { inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 } : null;
    const gaps = span && n > 1 ? [] : null;
    let oldestStart = null; let newestSpan = null;
    for (let i = 0; i < n; i++) {
      if (i > 0 && i % CHUNK === 0) await y();
      const r = got[i];
      const t = Number(r.ts);
      const vi = numOrNull(r.in_err); const vo = numOrNull(r.out_err); const di = numOrNull(r.in_drop); const dO = numOrNull(r.out_drop);
      acc.samples += 1;
      if (vi != null) acc.inErr = (acc.inErr ?? 0) + vi;
      if (vo != null) acc.outErr = (acc.outErr ?? 0) + vo;
      if (di != null) acc.inDrop = (acc.inDrop ?? 0) + di;
      if (dO != null) acc.outDrop = (acc.outDrop ?? 0) + dO;
      if (vi != null || vo != null) acc.errN += 1;
      if (di != null || dO != null) acc.dropN += 1;
      if (recent && t >= rec) {
        recent.samples += 1;
        if (vi != null) recent.inErr = (recent.inErr ?? 0) + vi;
        if (vo != null) recent.outErr = (recent.outErr ?? 0) + vo;
        if (di != null) recent.inDrop = (recent.inDrop ?? 0) + di;
        if (dO != null) recent.outDrop = (recent.outDrop ?? 0) + dO;
        if (vi != null || vo != null) recent.errN += 1;
        if (di != null || dO != null) recent.dropN += 1;
      }
      if (!span) continue;
      const older = i + 1 < got.length ? Number(got[i + 1].ts) : prevTs;   // 더 오래된 저장 행(창 안 · 상한 밖 한 행 · 창 밖 바로 앞 행)
      const gap = older != null && t > older ? t - older : null;
      if (gaps && gap != null && i + 1 < n) gaps.push(gap);
      gapAt[i] = gap;
      let sp = sampleSpanMs(r.span_ms);
      if (sp != null && gap != null && sp > gap) sp = gap;
      if (i === 0) newestSpan = sp;
      // 옛 행 · 더 오래된 행을 모르는 새 행(간격을 자를 수 없다) — 아래에서 상한을 정해 더한다
      if (sp == null || gap == null) { legacy.push([i, t, gap, di, dO, vi, vo, sp]); continue; }
      const part = Math.max(0, Math.min(t, now) - Math.max(t - sp, since));
      if (oldestStart == null || t - sp < oldestStart) oldestStart = t - sp;
      if (di != null) cov.inDrop += part; if (dO != null) cov.outDrop += part; if (vi != null) cov.inErr += part; if (vo != null) cov.outErr += part;
    }
    if (span && n > 1 && gaps.length) { gaps.sort((a, b) => a - b); acc.medStep = gaps[Math.floor(gaps.length / 2)]; }
    if (legacy && legacy.length) {
      // 셋의 가운데 값(없는 값은 빼고 — 둘이면 작은 값) · 배열을 만들지 않는다(옛 행 1만 개 포트 — 점검 A5-2)
      const med3 = (a, b, c) => {
        if (a == null) return b == null ? c : c == null ? b : Math.min(b, c);
        if (b == null) return c == null ? a : Math.min(a, c);
        if (c == null) return Math.min(a, b);
        return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
      };
      for (let x = 0; x < legacy.length; x++) {
        if (x > 0 && x % CHUNK === 0) await y();   // 옛 행 루프도 양보(점검 A5-2)
        const [i, t, gap, di, dO, vi, vo, sp] = legacy[x];
        let len; let exact = false;
        if (sp != null) { len = acc.medStep != null ? Math.min(sp, acc.medStep * 3) : sp; exact = true; }   // 새 행인데 더 오래된 행을 모른다 — 관측 간격 × 3 으로
        else if (gap == null) len = acc.medStep ?? null;   // 간격을 모르는 가장 오래된 옛 행 — 관측 간격 하나(창에서 자른다 · 모르면 개수만)
        else {
          // 이웃 간격(앞 · 뒤)이 하나도 없으면 간격을 늘리지 않고 개수로만(반증 6회차 F6 — 창에 옛 행 하나 · 앞 행이 며칠 전이면 그 며칠을 '덮음' 으로 읽었다)
          const nb0 = i > 0 ? gapAt[i - 1] : null; const nb1 = i + 1 < n ? gapAt[i + 1] : null;
          if (nb0 == null && nb1 == null) len = null;
          else { const local = med3(nb0, gap, nb1); len = local != null && local > 0 ? Math.min(gap, local * 3) : gap; }
        }
        const part = len == null ? null : Math.max(0, Math.min(t, now) - Math.max(t - len, since));
        const st0 = len == null ? t : t - len;
        if (oldestStart == null || st0 < oldestStart) oldestStart = st0;
        const put = (k, v) => { if (v == null) return; if (part == null) est[k] += 1; else if (exact) cov[k] += part; else estMs[k] += part; };
        put('inDrop', di); put('outDrop', dO); put('inErr', vi); put('outErr', vo);
      }
    }
    if (span && n) {
      acc.newestTs = Number(got[0].ts); acc.oldestTs = Number(got[n - 1].ts);
      acc.covMs = cov; acc.estMs = estMs; acc.estN = est; acc.oldestStart = oldestStart; acc.newestSpan = newestSpan;
    }
    if (recent) acc.recent = recent;
    out.set(`${p.agent ?? ''}\u0000${p.cvpId}\u0000${p.key}\u0000${p.port}`, acc);
  }
  return out;
}

/**
 * v2.920(호스트 업링크 매칭): 포트 설명(descr)에 단서가 든 포트 행 — 호스트 짧은 이름·NIC MAC(콜론·하이픈·점·붙임 표기). SQL LIKE 로 거른 뒤
 *   토큰 경계 판정은 cvp/hostMatch.js 가 한다(여기서는 넉넉히 뽑는다). 장비 호스트명을 붙여 준다. 단서 8개·결과 200행 상한.
 * @param {string[]} terms 소문자 단서(LIKE 의 % _ 는 이스케이프)
 */
/*
 * v2.932(점검 A1-07): 예전에는 단서를 앞 8개만 썼다 — 호스트가 MAC 표기 4가지 × NIC 수를 넘겨 vmnic2 부터의 MAC 은 묻지도 않았고 잘림 표시도 없었다.
 *   이름 단서(`terms`)는 그대로 lower(descr) LIKE 로, MAC(`macs` — 12자 16진)은 설명에서 ':' '-' '.' 를 뺀 글자에 **한 표기로** 묻는다
 *   (표기 4가지를 단서 4개로 늘리지 않는다 — 한 번 훑는 OR 길이를 NIC 수에 비례하게). 상한을 넘긴 단서는 `termsTruncated` 로 밝힌다.
 *   경계 판정(다른 16진 문자열 안의 우연 일치)은 지금처럼 cvp/hostMatch matchUplinks 가 한다.
 */
export const DESC_NAME_TERMS_MAX = 8;
export const DESC_MAC_TERMS_MAX = 32;
export async function portsByDesc(terms = [], { limit = 200, macs = [] } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const all = [...new Set((Array.isArray(terms) ? terms : []).map((t) => String(t || '').trim().toLowerCase()).filter((t) => t.length >= 3))];
  const macAll = [...new Set((Array.isArray(macs) ? macs : []).map((m) => String(m || '').toLowerCase().replace(/[^0-9a-f]/g, '')).filter((m) => m.length === 12))];
  const ts = all.slice(0, DESC_NAME_TERMS_MAX);
  const ms = macAll.slice(0, DESC_MAC_TERMS_MAX);
  const termsTruncated = all.length > ts.length || macAll.length > ms.length;
  if (!ts.length && !ms.length) return { rows: [] };
  const esc = (t) => t.replace(/[\\%_]/g, (c) => `\\${c}`);
  const NORM = "replace(replace(replace(lower(p.descr), ':', ''), '-', ''), '.', '')";
  // 주소 단서는 숫자로 이어진 것(192.0.2.10 ↔ 192.0.2.100)을 여기서 뺀다 — LIKE 로 뽑으면 앞자리가 같은 포트가 상한을 채워 정작 그 포트가 밀려난다. '192-0-2-10' 표기도 함께(판정은 hostMatch).
  const ADDR = "' ' || replace(replace(p.descr, '-', '.'), '_', '.') || ' ' GLOB ?";
  const where = [...ts.map((t) => (isIPv4(t) ? ADDR : "lower(p.descr) LIKE ? ESCAPE '\\'")), ...ms.map(() => `${NORM} LIKE ?`)].join(' OR ');
  const lim = Math.max(1, Math.min(1000, Math.trunc(Number(limit)) || 200));
  const rows = db.conn.prepare(`SELECT p.*, d.hostname AS dev_hostname, d.serial AS dev_serial FROM port_latest p
      LEFT JOIN device_latest d ON d.agent = p.agent AND d.cvp_id = p.cvp_id AND d.device_key = p.device_key
      WHERE p.descr IS NOT NULL AND p.descr != '' AND (${where}) ORDER BY p.cvp_id, p.device_key, p.port LIMIT ?`).all(...ts.map((t) => (isIPv4(t) ? `*[^0-9]${t}[^0-9]*` : `%${esc(t)}%`)), ...ms.map((m) => `%${m}%`), lim + 1);
  const out = rows.slice(0, lim).map((p) => ({ agent: p.agent, cvpId: p.cvp_id, key: p.device_key, hostname: p.dev_hostname || '', serial: p.dev_serial || '',
    port: p.port, desc: p.descr, speedBps: p.speed_bps ?? null, oper: p.oper || 'unknown', admin: p.admin || 'unknown', vlan: p.vlan || '', lag: p.lag || '',
    inBps: p.in_bps ?? null, outBps: p.out_bps ?? null, inUtil: p.in_util ?? null, outUtil: p.out_util ?? null, inErr: p.in_err ?? null, outErr: p.out_err ?? null,
    inDrop: p.in_drop ?? null, outDrop: p.out_drop ?? null,   // v2.922(3a): 포트 드롭(추정 경로 — 못 읽으면 null)
    rateTs: p.rate_ts == null ? null : Number(p.rate_ts), ts: Number(p.ts), mac: p.mac ?? null, mtu: p.mtu ?? null }));
  return { rows: out, ...(rows.length > lim ? { truncated: true, limit: lim } : {}), ...(termsTruncated ? { termsTruncated: true } : {}) };
}

/** 그 장비 행을 가진 agent 목록(최신 순) — 화면이 등록부 담당과 맞는 행을 고르는 데 쓴다. */
export async function agentsForDevice(cvpId, key) {
  const db = await open();
  if (!db) return [];
  return db.conn.prepare('SELECT agent FROM device_latest WHERE cvp_id=? AND device_key=? ORDER BY ts DESC LIMIT 16').all(cvpId, key).map((r) => r.agent);
}

/** 포트 채널 소속(멤버 포트 → 채널 이름) — 경로 추적이 'Port-Channel 로 나가는 경로' 를 멤버 포트의 LLDP 링크로 잇는다(v3.62 반증 N1'). */
export async function lagMembers() {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  return { rows: db.conn.prepare("SELECT agent, cvp_id, device_key, port, lag FROM port_latest WHERE lag IS NOT NULL AND lag<>'' LIMIT 200000").all()
    .map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.device_key, port: r.port, lag: r.lag })) };
}

/** (agent, cvpId) 장비 키 집합 — 중앙이 엣지가 장비 레코드로 보고한 장비의 부속 자료(L3)만 받을 때(v3.62 점검 반영 — 보안 F6). null = DB 못 엶. */
export async function deviceKeySet(agent, cvpId) {
  const db = await open();
  if (!db) return null;
  return new Set(db.conn.prepare('SELECT device_key FROM device_latest WHERE agent=? AND cvp_id=? LIMIT 20000').all(agent, cvpId).map((r) => r.device_key));
}

/** 한 장비의 모든 행(엣지 push 용) — 장비 레코드 모양으로. */
export async function deviceRecordsFor(agent, cvpId) {
  const db = await open();
  if (!db) return null;
  const devs = db.conn.prepare('SELECT * FROM device_latest WHERE agent=? AND cvp_id=?').all(agent, cvpId);
  // v3.42(3회차 A2-F1 · F2 · F5): 일부 목록 장비의 옛 행(장비 레코드 시각보다 오래된 포트 행)은 레코드에 싣지 않는다 — 실으면 중앙이 옛 값을 새 시각으로 받는다.
  //   중앙은 portsPartial 표지를 보고 자기 옛 행을 스스로 '모름' 으로 적는다(같은 saveDevices).
  const partialTs = new Map();
  for (const r of devs) if (r.ports_read === 1 && parseJson(r.info_json)?.portsPartial === true) partialTs.set(r.device_key, Number(r.ts));
  const portsBy = new Map();
  for (const p of db.conn.prepare('SELECT * FROM port_latest WHERE agent=? AND cvp_id=?').all(agent, cvpId)) {
    const k = p.device_key;
    if (partialTs.has(k) && Number(p.ts) < partialTs.get(k)) continue;
    if (!portsBy.has(k)) portsBy.set(k, []);
    portsBy.get(k).push({ name: p.port, speedBps: p.speed_bps, oper: p.oper, admin: p.admin, vlan: p.vlan || '', lag: p.lag || '',
      inBps: p.in_bps, outBps: p.out_bps, inUtil: p.in_util, outUtil: p.out_util, inErr: p.in_err, outErr: p.out_err, inDrop: p.in_drop ?? null, outDrop: p.out_drop ?? null, ...portDetailOf(p) });
  }
  return devs.map((r) => {
    const x = parseJson(r.extra_json) || {};
    return {
      key: r.device_key, ts: Number(r.ts), hostname: r.hostname || '', model: r.model || '', serial: r.serial || '', mgmtIp: r.mgmt_ip || '',
      eosVersion: r.eos_version || '', streaming: r.streaming == null ? null : r.streaming === 1, telemetry: r.telemetry || '',
      parts: r.parts_at == null ? undefined : parseJson(r.parts_json), partsAt: r.parts_at == null ? null : Number(r.parts_at),
      ...(Array.isArray(x.partsMissingKinds) ? { partsMissingKinds: x.partsMissingKinds } : {}),
      bgp: parseJson(r.bgp_json), ports: r.ports_read === 1 ? (portsBy.get(r.device_key) || []) : null,
      ...(partialTs.has(r.device_key) ? { portsPartial: true } : {}),
      info: parseJson(r.info_json) || null,
      sysAt: r.sys_ts == null ? null : Number(r.sys_ts), cpuPct: r.cpu_pct ?? null, memPct: r.mem_pct ?? null, memTotal: r.mem_total ?? null,
    };
  });
}

/** 엣지 push 커서 — rowid 뒤의 원시 표본(로컬 행만). */
export async function samplesAfter(rowid = 0, limit = 20_000) {
  const db = await open();
  if (!db) return { rows: [], maxRowid: Number(rowid) || 0, unavailable: true };
  const rows = db.conn.prepare(`SELECT rowid AS rowid, cvp_id, device_key, port, ts, in_bps, out_bps, in_util, out_util, in_err, out_err, in_drop, out_drop, span_ms
      FROM port_sample WHERE rowid > ? AND +agent = '' ORDER BY rowid LIMIT ?`)
    .all(Number(rowid) || 0, Math.max(1, Math.min(100_000, Number(limit) || 20_000)));
  return {
    // v3.88: 13번째 칸 = 덮은 시간(span_ms — 옛 중앙은 12칸까지만 읽는다 · 새 중앙은 정제해 적재)
    rows: rows.map((r) => [r.cvp_id, r.device_key, r.port, Number(r.ts), r.in_bps, r.out_bps, r.in_util, r.out_util, r.in_err, r.out_err, r.in_drop, r.out_drop, r.span_ms ?? null]),
    maxRowid: rows.length ? Number(rows[rows.length - 1].rowid) : (Number(rowid) || 0),
  };
}
export async function maxRowid() {
  const db = await open();
  if (!db) return null;
  return Number(db.conn.prepare('SELECT MAX(rowid) AS m FROM port_sample').get()?.m || 0);
}

/**
 * 포트 추이. 요청 기간이 원시 보존일 안이면 원시(`raw`), 넘으면 일 롤업(`daily` — 평균·최대를 함께. 뜻이 다르다).
 * @returns {{ points: object[], source:'raw'|'daily', intervalMs:number, truncated?:boolean }}
 */
export async function portSeries({ agent, cvpId, key, port, hours = 24, rawRetentionDays = 7, intervalMs = 300_000, now = Date.now() }) {
  const db = await open();
  const h = Math.max(1, Math.min(24 * 3650, Number(hours) || 24));
  if (!db) return { points: [], source: 'raw', intervalMs, unavailable: true };
  const from = now - h * 3600_000;
  const LIMIT = 5000;
  if (h <= rawRetentionDays * 24) {
    const rows = db.conn.prepare(`SELECT ts, in_bps, out_bps, in_util, out_util, in_err, out_err, in_drop, out_drop FROM port_sample
        WHERE agent=? AND cvp_id=? AND device_key=? AND port=? AND ts>=? ORDER BY ts DESC LIMIT ?`).all(agent, cvpId, key, port, from, LIMIT + 1);
    const truncated = rows.length > LIMIT;
    const pts = rows.slice(0, LIMIT).reverse().map((r) => ({ ts: Number(r.ts), inBps: r.in_bps, outBps: r.out_bps, inUtil: r.in_util, outUtil: r.out_util, inErr: r.in_err, outErr: r.out_err, inDrop: r.in_drop ?? null, outDrop: r.out_drop ?? null }));
    return { points: pts, source: 'raw', intervalMs, ...(truncated ? { truncated: true, limit: LIMIT } : {}) };
  }
  const rows = db.conn.prepare(`SELECT * FROM port_daily WHERE agent=? AND cvp_id=? AND device_key=? AND port=? AND day>=? ORDER BY day LIMIT ?`)
    .all(agent, cvpId, key, port, dayIndex(from), LIMIT);
  const avg = (s, n) => (Number(n) > 0 ? Number(s) / Number(n) : null);
  const legacyN = (n, sum) => (Number(n) === 0 && sum != null ? null : Number(n) || 0);
  const pts = rows.map((r) => ({
    ts: dayStartMs(r.day), inBps: avg(r.in_bps_sum, r.in_bps_n), outBps: avg(r.out_bps_sum, r.out_bps_n),
    inUtil: avg(r.in_util_sum, r.in_util_n), outUtil: avg(r.out_util_sum, r.out_util_n),
    inBpsMax: r.in_bps_max, outBpsMax: r.out_bps_max, inUtilMax: r.in_util_max, outUtilMax: r.out_util_max,
    inErr: r.in_err_sum, outErr: r.out_err_sum, samples: Number(r.samples),
    // v2.611(DB2611-06): 오류 합은 **델타를 만든 표본만** 더한 부분 합이다(첫 표본·간격 비정상·카운터 리셋은 null).
    //   몇 표본의 합인지(inErrN)를 함께 준다 — samples 와 다르면 하루 전체의 오류가 아니다. 열 추가 전(구버전) 행은 null(모름).
    inErrN: legacyN(r.in_err_n, r.in_err_sum), outErrN: legacyN(r.out_err_n, r.out_err_sum),
    inDrop: r.in_drop_sum ?? null, outDrop: r.out_drop_sum ?? null, inDropN: legacyN(r.in_drop_n, r.in_drop_sum), outDropN: legacyN(r.out_drop_n, r.out_drop_sum),
  }));
  return { points: pts, source: 'daily', intervalMs: DAY_MS };
}

/* ── 장애 전이(v2.640) — 판정은 cvp/faults.js(순수), 적재는 여기. 규약은 partfault/db.js 와 같다:
 *   state 표(cvp_fault_state)는 **지우지 말 것** — 없으면 매 주기가 전부 새 장애(알림 폭주). 재시작에도 살아야 하므로 DB 다.
 *   held(유지)는 이벤트를 만들지 않는다(사유만 갱신) · 같은 상태의 지속도 이벤트가 아니다(전이 표가 전량 적재가 된다). */

const fArgs = (f) => [String(f.agent ?? ''), String(f.cvpId ?? ''), String(f.deviceKey ?? ''), String(f.faultKey ?? '')];
function rowToFault(r) {
  return {
    agent: r.agent, cvpId: r.cvp_id, deviceKey: r.device_key, deviceName: r.device_name || '',
    faultKey: r.fault_key, kind: r.kind, label: r.label || '', detail: r.detail || '', state: r.state,
    firstSeen: Number(r.first_seen), lastSeen: Number(r.last_seen), holdReason: r.hold_reason || null,
    notifiedAt: r.notified_at == null ? null : Number(r.notified_at),
  };
}
function rowToFaultEvent(r) {
  return {
    id: Number(r.id), at: Number(r.at), agent: r.agent, cvpId: r.cvp_id, deviceKey: r.device_key, deviceName: r.device_name || '',
    faultKey: r.fault_key, kind: r.kind, label: r.label || '', event: r.event, state: r.state ?? null, prevState: r.prev_state ?? null,
    detail: r.detail || '', closeReason: r.close_reason ?? null,
  };
}

/** 포트 상태 전량(port_latest — 한 쿼리). 장애 판정(faults.observeDevice)이 장비별로 묶어 쓴다. */
export async function portStateRows({ agent = null, cvpId = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const where = []; const args = [];
  if (agent != null) { where.push('agent=?'); args.push(agent); }
  if (cvpId != null) { where.push('cvp_id=?'); args.push(cvpId); }
  const rows = db.conn.prepare(`SELECT agent, cvp_id, device_key, port, oper, admin, descr FROM port_latest ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`).all(...args);
  return { rows: rows.map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.device_key, port: r.port, oper: r.oper || 'unknown', admin: r.admin || 'unknown', desc: r.descr || '' })) };
}

/** 열린 장애(공개 모양). limit 상한을 넘긴 행은 전이 입력에 없다 — v2.548 리뷰가 기록한 같은 한계. */
export async function listOpenFaults({ agent = null, cvpId = null, limit = 20_000 } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const where = []; const args = [];
  if (agent != null) { where.push('agent=?'); args.push(agent); }
  if (cvpId != null) { where.push('cvp_id=?'); args.push(cvpId); }
  const lim = Math.max(1, Math.min(50_000, Math.trunc(Number(limit)) || 20_000));
  const rows = db.conn.prepare(`SELECT * FROM cvp_fault_state ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY first_seen DESC LIMIT ?`).all(...args, lim);
  return { rows: rows.map(rowToFault), ...(rows.length >= lim ? { truncated: true, limit: lim } : {}) };
}

/**
 * 전이 결과(faults.transition)를 **트랜잭션 1회**로 반영한다. opened → INSERT + 'open' · updated(상태 변화) → UPDATE + 'change' ·
 * updated(같은 상태) → last_seen 만 · held → hold_reason 만 · closed → DELETE + 'close'. 실패하면 ROLLBACK 하고 던진다(부분 반영 금지).
 * @returns {Promise<{opened:number, updated:number, closed:number, held:number, events:number, unavailable?:boolean}>}
 */
export async function applyFaultTransition(tr, { now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { opened: 0, updated: 0, closed: 0, held: 0, events: 0, unavailable: true };
  const { st, conn } = db;
  const T = (v, n = 256) => capStr(v, n);
  // 상태는 문자열 그대로(String(null) 은 'null' 이 되어 NOT NULL 제약을 지나간다 — 잘못된 전이는 제약 위반으로 트랜잭션째 실패해야 한다).
  const stateOf = (v) => (typeof v === 'string' && v ? v : null);
  const ev = (f, event, { state = f.state ?? null, prevState = null, closeReason = null, detail = f.detail } = {}) => {
    st.fEvent.run(now, ...fArgs(f), T(f.deviceName, 128), T(f.kind, 16), T(f.label, 128), event, state, prevState, T(detail, 400), closeReason);
  };
  let opened = 0; let updated = 0; let closed = 0; let held = 0; let events = 0;
  const turnDone = await walWriteTurn(conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
  try {
    conn.exec('BEGIN IMMEDIATE');
    try {
      for (const f of tr?.opened || []) {
        st.fOpen.run(...fArgs(f), T(f.kind, 16), T(f.label, 128), T(f.detail, 400), stateOf(f.state), numOrNull(f.firstSeen) ?? now, numOrNull(f.lastSeen) ?? now, T(f.deviceName, 128));
        ev(f, 'open'); opened++; events++;
      }
      for (const f of tr?.updated || []) {
        if (f.sameState) { st.fSustain.run(T(f.detail, 400), numOrNull(f.lastSeen) ?? now, ...fArgs(f)); continue; }
        st.fChange.run(stateOf(f.state), T(f.detail, 400), T(f.label, 128), numOrNull(f.lastSeen) ?? now, T(f.deviceName, 128), ...fArgs(f));
        ev(f, 'change', { prevState: f.prevState ?? null }); updated++; events++;
      }
      for (const f of tr?.held || []) { st.fHold.run(T(f.holdReason, 32) || null, ...fArgs(f)); held++; }
      for (const f of tr?.closed || []) {
        st.fDel.run(...fArgs(f));
        ev(f, 'close', { state: null, prevState: f.state ?? null, closeReason: T(f.closeReason, 64) || 'ok', detail: f.closeDetail ?? f.detail });
        closed++; events++;
      }
      conn.exec('COMMIT');
    } catch (e) { try { conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
  } finally { turnDone(); }
  return { opened, updated, closed, held, events };
}

/** 알림 발송 시각 — (agent,cvpId,deviceKey,faultKey) 를 받는다. 반환은 **실제로 갱신된 행 수**. */
export async function markFaultNotified(items, { now = Date.now() } = {}) {
  const db = await open();
  if (!db || !Array.isArray(items) || !items.length) return 0;
  let n = 0;
  const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
  try {
    db.conn.exec('BEGIN IMMEDIATE');
    try {
      for (const it of items) { if (it && it.faultKey) n += Number(db.st.fNotified.run(now, ...fArgs(it)).changes || 0); }
      db.conn.exec('COMMIT');
    } catch (e) { try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
  } finally { turnDone(); }
  return n;
}

/** 최근 전이 이벤트(at DESC). limit 은 정수 [1, 5000](node:sqlite 는 소수를 REAL 로 바인딩한다 — v2.607 DB2607-04). */
export async function recentFaultEvents({ sinceMs = 30 * 86_400_000, limit = 500, cvpId = null, agent = null, deviceKey = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const since = Math.trunc(Date.now() - Math.max(0, numOrNull(sinceMs) ?? 0));
  const lim = Math.max(1, Math.min(5_000, Math.trunc(Number(limit)) || 500));
  const where = ['at >= ?']; const args = [since];
  if (cvpId != null) { where.push('cvp_id=?'); args.push(cvpId); }
  if (agent != null) { where.push('agent=?'); args.push(agent); }
  if (deviceKey != null) { where.push('device_key=?'); args.push(deviceKey); }
  const rows = db.conn.prepare(`SELECT * FROM cvp_fault_event WHERE ${where.join(' AND ')} ORDER BY at DESC, id DESC LIMIT ?`).all(...args, lim);
  return { rows: rows.map(rowToFaultEvent), ...(rows.length >= lim ? { truncated: true, limit: lim } : {}) };
}

/**
 * 관리자 수동 닫기(장비 재배정·등록 삭제로 보고가 끊긴 장애 — 보고 부재 ≠ 고침이라 자동으로 닫지 않는다: v2.548 리뷰 C5).
 * 이벤트 close_reason 은 `manual:<user>`, detail 은 사유. 반환 {ok, closed}(없으면 closed 0).
 */
export async function closeFaultManual({ agent = '', cvpId, deviceKey, faultKey, reason = '', user = '', now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { ok: false, closed: 0, unavailable: true };
  const key = { agent, cvpId, deviceKey, faultKey };
  const row = db.st.fGet.get(...fArgs(key));
  if (!row) return { ok: true, closed: 0 };
  const f = rowToFault(row);
  const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
  try {
    db.conn.exec('BEGIN IMMEDIATE');
    try {
      db.st.fDel.run(...fArgs(f));
      db.st.fEvent.run(now, ...fArgs(f), capStr(f.deviceName, 128), capStr(f.kind, 16), capStr(f.label, 128), 'close', null, f.state,
        capStr(reason, 400), `manual:${capStr(user, 64)}`);
      db.conn.exec('COMMIT');
    } catch (e) { try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
  } finally { turnDone(); }
  return { ok: true, closed: 1 };
}

/** 등록 삭제 시 — 그 CVP 의 열린 장애를 지운다(이벤트 이력은 남긴다). agent null 이면 모든 agent. */
export async function deleteFaultsFor(agent, cvpId) {
  const db = await open();
  if (!db) return { removed: 0, unavailable: true };
  const id = String(cvpId ?? '');
  const r = await inWriteTurn(db.conn, () => (agent == null
    ? db.conn.prepare('DELETE FROM cvp_fault_state WHERE cvp_id=?').run(id)
    : db.conn.prepare('DELETE FROM cvp_fault_state WHERE agent=? AND cvp_id=?').run(String(agent), id)));
  return { removed: Number(r.changes || 0) };
}

/**
 * 결정 D7(담당 엣지 이관 · 반증 M3): 담당이 바뀐 CVP 의 **옛 담당** 열린 장애를 지운다(새 담당 행은 남긴다 — 대소문자 무시).
 *   옛 엣지를 걷어내면 그 엣지가 다시 push 하지 않아 장애 행이 영구히 남았다(장애 목록 · faultCounts 는 담당으로 거르지 않는다).
 * @param {string} cvpId
 * @param {string} keepAgent 새 담당('' = 이 노드 직접 — LOCAL_AGENT)
 */
export async function deleteFaultsExceptAgent(cvpId, keepAgent) {
  const db = await open();
  if (!db) return { removed: 0, unavailable: true };
  const r = await inWriteTurn(db.conn, () => db.conn.prepare('DELETE FROM cvp_fault_state WHERE cvp_id=? AND lower(trim(agent)) <> ?')
    .run(String(cvpId ?? ''), String(keepAgent ?? '').trim().toLowerCase()));
  return { removed: Number(r.changes || 0) };
}

/** 열린 장애 개수(표가 작아 캐시하지 않는다). */
export async function faultCounts() {
  const db = await open();
  if (!db) return { open: 0, byState: { fault: 0, warn: 0 }, held: 0, unavailable: true };
  const rows = db.conn.prepare('SELECT state, SUM(hold_reason IS NOT NULL) AS held, COUNT(*) AS n FROM cvp_fault_state GROUP BY state').all();
  const out = { open: 0, byState: { fault: 0, warn: 0 }, held: 0 };
  for (const r of rows) {
    out.open += Number(r.n); out.held += Number(r.held || 0);
    if (Object.hasOwn(out.byState, r.state)) out.byState[r.state] += Number(r.n);
  }
  return out;
}

let _pruneTick = 0;
export const PRUNE_EVERY = 12;
export const PRUNE_CHUNK = 5_000;
/*
 * v2.611(EDGE2611-05·DB2611-07): 엣지 prune 은 ts 만 보므로 **아직 중앙에 보내지 않은** 표본도 지운다(중앙 장애가 보존일보다
 *   길면 조용한 소실). 커서는 push.js 가 갖고 있어 여기서는 제공자로 받는다 — 지우기 전에 '커서 뒤 + 보존일 전' 행 수를 센다.
 */
let _cursorOf = null;
let _lostUnsent = { total: 0, last: 0, at: null };
export function setUnsentCursorProvider(fn) { _cursorOf = typeof fn === 'function' ? fn : null; }
export function lostUnsentStats() { return { ..._lostUnsent }; }
/** 보존 정리 — 스로틀은 호출자가 `(++tick % N) === 0` 로(기동 첫 틱에 돌지 않게). 여기서는 요청을 공유만 한다. */
/** v2.641: CVP 이벤트 보존일(처음 받은 시각 기준). 0 이하·빈 값은 기본 30일. */
export const EVENT_RETENTION_DAYS = (() => { const n = numOrNull(process.env.CVP_EVENT_RETENTION_DAYS); return n != null && n >= 1 ? Math.min(3650, Math.floor(n)) : 30; })();
export const EVENT_SAVE_MAX = 2000;

/**
 * v2.641 ③: 엣지 push 의 CPU·메모리 최신 표본 적재. rows: [[cvpId, key, ts, cpuPct, memPct, memTotal], …] — 호출자가 소유권을 먼저 거른다.
 * 원시 표본은 (agent,cvp,key,ts) UNIQUE 라 재전송이 두 번 들어가지 않는다. 최신 열은 ts 가 더 클 때만 갱신한다.
 */
export async function importDevSamples(agent, rows = []) {
  const db = await open();
  if (!db) return { samples: 0, unavailable: true };
  let n = 0;
  const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
  try {
    db.conn.exec('BEGIN IMMEDIATE');
    try {
      for (const r of Array.isArray(rows) ? rows : []) {
        if (!Array.isArray(r)) continue;
        const [cvpId, key, ts0, cpu0, mem0, tot0] = r;
        const ts = numOrNull(ts0); const cpu = pctOrNull(cpu0); const mem = pctOrNull(mem0);
        if (typeof cvpId !== 'string' || typeof key !== 'string' || ts == null || (cpu == null && mem == null)) continue;
        if (Number(db.st.insDevSample.run(agent, cvpId, key, ts, cpu, mem).changes)) n++;
        db.st.sysLatest.run(ts, cpu, mem, numOrNull(tot0), agent, cvpId, key, ts);
      }
      db.conn.exec('COMMIT');
    } catch (e) { try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
  } finally { turnDone(); }
  return { samples: n };
}

/** CPU·메모리 추이(원시만 — 보존은 port_sample 과 같다). */
export async function devSeries({ agent, cvpId, key, hours = 24, now = Date.now() }) {
  const db = await open();
  if (!db) return { points: [], unavailable: true };
  const h = Math.max(1, Math.min(24 * 90, Number(hours) || 24));
  const LIMIT = 5000;
  const rows = db.conn.prepare('SELECT ts, cpu_pct, mem_pct FROM device_sample WHERE agent=? AND cvp_id=? AND device_key=? AND ts>=? ORDER BY ts DESC LIMIT ?')
    .all(agent, cvpId, key, now - h * 3600_000, LIMIT + 1);
  return { points: rows.slice(0, LIMIT).reverse().map((r) => ({ ts: Number(r.ts), cpu: r.cpu_pct, mem: r.mem_pct })), ...(rows.length > LIMIT ? { truncated: true, limit: LIMIT } : {}) };
}

/**
 * v2.641 ④: 이벤트 적재(upsert). events: parse.parseEvents 의 원소. 반환 { saved, capped }.
 * 한 번에 EVENT_SAVE_MAX 건까지(넘치면 최신부터 — 목록은 최신 순이다).
 */
export async function saveEvents(agent, cvpId, events = [], { now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { saved: 0, unavailable: true };
  const list = (Array.isArray(events) ? events : []).slice(0, EVENT_SAVE_MAX);
  let n = 0;
  const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
  try {
    db.conn.exec('BEGIN IMMEDIATE');
    try {
      for (const e of list) {
        const key = txt(e?.key, 256); const ts = numOrNull(e?.ts);
        if (!key || ts == null) continue;
        db.st.upEvent.run(agent, cvpId, key, ts, txt(e.severity, 16) || 'unknown', txt(e.title, 256), txt(e.desc, 1000), txt(e.type, 128),
          jsonOrNull(Array.isArray(e.devices) ? e.devices.slice(0, 32) : []), boolInt(e.ack), numOrNull(e.updatedAt), e.deleted ? 1 : 0, now);
        n++;
      }
      db.conn.exec('COMMIT');
    } catch (err) { try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw err; }
  } finally { turnDone(); }
  return { saved: n, ...(Array.isArray(events) && events.length > EVENT_SAVE_MAX ? { capped: events.length - EVENT_SAVE_MAX } : {}) };
}

/** 이벤트 목록(최신 순) + 기간 안 심각도별 개수. deviceKeys 가 있으면 그 장비가 components 에 있는 것만. */
export async function listEvents({ agent = null, cvpId = null, cvpIds = null, sinceMs = 24 * 3600_000, severity = null, limit = 500, now = Date.now(), byCvp = false } = {}) {
  const db = await open();
  if (!db) return { events: [], counts: null, unavailable: true };
  const where = ['ts >= ?']; const args = [now - Math.max(60_000, Number(sinceMs) || 0)];
  if (agent != null) { where.push('agent=?'); args.push(agent); }
  if (cvpId != null) { where.push('cvp_id=?'); args.push(cvpId); }
  // v2.645: (CVP 서버·agent·심각도)별 개수 — 법인 필터 **전** 기준(법인 칩은 고른 법인과 무관하게 전부 보여야 한다 — deviceFacets 규칙 ①).
  //   라우트가 등록부 담당 행만 골라 법인별로 합친다. 심각도 필터 전 기준.
  const countsByCvp = byCvp
    ? db.conn.prepare(`SELECT cvp_id, agent, severity, COUNT(*) AS n FROM cvp_event WHERE ${where.join(' AND ')} GROUP BY cvp_id, agent, severity`).all(...args)
      .map((r) => ({ cvpId: r.cvp_id, agent: r.agent, severity: r.severity, n: Number(r.n) }))
    : null;
  // v2.645: 법인 필터 — 그 법인에 속한 CVP 서버 여러 대(빈 배열이면 결과 0 — '전체' 로 넓히지 않는다).
  if (Array.isArray(cvpIds)) {
    if (!cvpIds.length) return { events: [], counts: {}, ...(countsByCvp ? { countsByCvp } : {}) };
    const ids = cvpIds.slice(0, 500).map(String);
    where.push(`cvp_id IN (${ids.map(() => '?').join(',')})`); pushAll(args, ids);
  }
  const counts = {};
  for (const r of db.conn.prepare(`SELECT severity, COUNT(*) AS n FROM cvp_event WHERE ${where.join(' AND ')} GROUP BY severity`).all(...args)) counts[r.severity] = Number(r.n);
  // v2.646: 심각도 묶음(오류 = critical+error) — 배열이면 IN.
  if (Array.isArray(severity) && severity.length) { const sv = severity.slice(0, 8).map(String); where.push(`severity IN (${sv.map(() => '?').join(',')})`); pushAll(args, sv); }
  else if (severity && !Array.isArray(severity)) { where.push('severity=?'); args.push(String(severity)); }
  const lim = Math.max(1, Math.min(2000, Number(limit) || 500));
  const rows = db.conn.prepare(`SELECT * FROM cvp_event WHERE ${where.join(' AND ')} ORDER BY ts DESC LIMIT ?`).all(...args, lim + 1);
  return {
    events: rows.slice(0, lim).map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.ev_key, ts: Number(r.ts), severity: r.severity, title: r.title || '', desc: r.descr || '',
      type: r.ev_type || '', devices: parseJson(r.devices_json) || [], ack: r.ack == null ? null : r.ack === 1, updatedAt: r.updated_at == null ? null : Number(r.updated_at), deleted: r.deleted === 1 })),
    counts, ...(countsByCvp ? { countsByCvp } : {}), ...(rows.length > lim ? { truncated: true, limit: lim } : {}),
  };
}

/**
 * v2.641 ⑤: 포트 사용량 — 전 장비 포트의 최신 사용률(방향별 최대)을 높은 순으로. 사용률을 **계산할 수 없는** 포트는 사유별로 센다:
 *   링크 올라옴 + 속도 모름(noSpeed) · 링크 올라옴 + 처리량 없음(noRate — 첫 표본·카운터 못 읽음) · 링크 없음(notUp). 0% 로 세지 않는다.
 * staleMs 보다 오래된 처리량은 '지금 값' 이 아니므로 순위에서 빼고 stale 로 센다.
 */
export async function portUsage({ agent = null, cvpId = null, limit = 200, minUtil = 0, staleMs = 30 * 60_000, now = Date.now(), keep = null } = {}) {
  const db = await open();
  if (!db) return { ports: [], counts: null, unavailable: true };
  const where = []; const args = [];
  if (agent != null) { where.push('p.agent=?'); args.push(agent); }
  if (cvpId != null) { where.push('p.cvp_id=?'); args.push(cvpId); }
  const rows = db.conn.prepare(`SELECT p.*, d.hostname AS hostname FROM port_latest p LEFT JOIN device_latest d
      ON d.agent=p.agent AND d.cvp_id=p.cvp_id AND d.device_key=p.device_key ${where.length ? `WHERE ${where.join(' AND ')}` : ''} LIMIT 200000`).all(...args);
  const counts = { total: 0, measured: 0, notUp: 0, noSpeed: 0, noRate: 0, stale: 0, over80: 0, over50: 0 };
  const list = [];
  for (const r of rows) {
    // keep: 등록부 담당과 맞는 행만 센다(옛 담당 엣지 행을 개수에 섞지 않게 — 라우트의 rowBelongs 와 같은 규칙).
    if (typeof keep === 'function' && !keep({ agent: r.agent, cvpId: r.cvp_id })) continue;
    counts.total++;
    if (r.oper !== 'up') { counts.notUp++; continue; }
    const fresh = r.rate_ts != null && now - Number(r.rate_ts) <= staleMs;
    if (r.in_bps == null && r.out_bps == null) { counts.noRate++; continue; }
    if (!fresh) { counts.stale++; continue; }
    if (!(Number(r.speed_bps) > 0) || (r.in_util == null && r.out_util == null)) { counts.noSpeed++; continue; }
    const util = Math.max(r.in_util ?? -1, r.out_util ?? -1);
    counts.measured++;
    if (util >= 80) counts.over80++; else if (util >= 50) counts.over50++;
    if (util < (Number(minUtil) || 0)) continue;
    list.push({ agent: r.agent, cvpId: r.cvp_id, key: r.device_key, hostname: r.hostname || '', port: r.port, desc: r.descr || '', speedBps: r.speed_bps,
      inBps: r.in_bps, outBps: r.out_bps, inUtil: r.in_util, outUtil: r.out_util, util, inErr: r.in_err, outErr: r.out_err, inDrop: r.in_drop ?? null, outDrop: r.out_drop ?? null, rateAt: Number(r.rate_ts) });
  }
  list.sort((a, b) => b.util - a.util);
  const lim = Math.max(1, Math.min(2000, Number(limit) || 200));
  return { ports: list.slice(0, lim), counts, ...(list.length > lim ? { omitted: list.length - lim, limit: lim } : {}), staleMs };
}

/**
 * v2.645: 장비별 트래픽 합(마지막 수집의 순간값 bps) — Overview·법인별 트래픽이 쓴다.
 *   measured = 링크 올라옴 + 처리량이 staleMs 안(수신·송신 중 하나라도 값 있음) · unmeasured = 링크 올라옴인데 그렇지 않은 포트.
 *   합은 SQL SUM 이라 NULL 방향은 건너뛴다(한 방향만 읽은 포트는 그 방향만 더한다). GROUP BY 는 합계라 '최신 1건' 함정과 무관하다
 *   (port_latest 가 이미 최신 표다).
 */
export async function trafficByDevice({ staleMs = 30 * 60_000, now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const cut = Math.trunc(now - Math.max(60_000, Number(staleMs) || 0));
  const rows = db.conn.prepare(`SELECT agent, cvp_id, device_key,
      SUM(CASE WHEN fresh THEN in_bps END) AS in_sum, SUM(CASE WHEN fresh THEN out_bps END) AS out_sum,
      SUM(fresh) AS measured, SUM(oper='up' AND NOT fresh) AS unmeasured
    FROM (SELECT agent, cvp_id, device_key, oper, in_bps, out_bps,
            (oper='up' AND rate_ts IS NOT NULL AND rate_ts >= ? AND (in_bps IS NOT NULL OR out_bps IS NOT NULL)) AS fresh
          FROM port_latest)
    GROUP BY agent, cvp_id, device_key`).all(cut);
  // v2.720(감사 B1-06): 신선한 포트가 있어도 그 방향 값을 하나도 못 읽었으면(SUM 이 NULL) 0 bps 가 아니라 null — '수신 없음' 이라는 거짓을 만들지 않는다.
  return { rows: rows.map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.device_key, inBps: r.in_sum == null ? null : Number(r.in_sum), outBps: r.out_sum == null ? null : Number(r.out_sum),
    measured: Number(r.measured || 0), unmeasured: Number(r.unmeasured || 0) })) };
}

/** v3.47(결정 D-3): GBIC 일 최저 Rx(xcvr_daily) 보존일 — 읽는 창(GBIC 추세 TREND_DAYS + 7)보다 길게. 줄이면 테스트가 읽는 창과 대조한다. */
export const XCVR_KEEP_DAYS = 120;
export async function prune({ rawRetentionDays = 7, dailyRetentionDays = 730, now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { deleted: 0, unavailable: true };
  const rawCut = now - Math.max(1, rawRetentionDays) * DAY_MS;
  const dayCut = dayIndex(now) - Math.max(1, dailyRetentionDays);
  const evCut = now - Math.max(1, dailyRetentionDays) * DAY_MS; // 장애 전이 이벤트(v2.640)는 일 롤업과 같은 보존일
  return pruneFlight.run({ raw: rawCut, daily: dayCut, ev: evCut }, async () => {
    let lost = 0;
    const cur = _cursorOf ? numOrNull(_cursorOf()) : null;
    if (cur != null) {
      try { lost = Number(db.conn.prepare("SELECT COUNT(*) AS n FROM port_sample WHERE rowid > ? AND ts < ? AND +agent = ''").get(cur, rawCut)?.n || 0); } catch { lost = 0; }
    }
    // 청크 5,000(기본 2만) — 청크마다 동기 정지가 선형으로 줄어든다(DB2611-04).
    const a = await chunkedDelete(db.conn.prepare('DELETE FROM port_sample WHERE rowid IN (SELECT rowid FROM port_sample WHERE ts < ? LIMIT ?)'), [rawCut], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
    const b = await chunkedDelete(db.conn.prepare('DELETE FROM port_daily WHERE rowid IN (SELECT rowid FROM port_daily WHERE day < ? LIMIT ?)'), [dayCut], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
    const c = await chunkedDelete(db.conn.prepare('DELETE FROM cvp_fault_event WHERE rowid IN (SELECT rowid FROM cvp_fault_event WHERE at < ? LIMIT ?)'), [evCut], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
    // v2.641: CPU·메모리 원시는 포트 원시와 같은 보존 · CVP 이벤트는 처음 받은 시각 기준 EVENT_RETENTION_DAYS.
    const d2 = await chunkedDelete(db.conn.prepare('DELETE FROM device_sample WHERE rowid IN (SELECT rowid FROM device_sample WHERE ts < ? LIMIT ?)'), [rawCut], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
    const e2 = await chunkedDelete(db.conn.prepare('DELETE FROM cvp_event WHERE rowid IN (SELECT rowid FROM cvp_event WHERE seen_at < ? LIMIT ?)'), [now - EVENT_RETENTION_DAYS * DAY_MS], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
    // v3.38: 네트워크 기능 일 기록은 일 롤업과 같은 보존일(마지막 링크 날 · 기록 시작 날은 최신 표라 지우지 않는다 — 장비가 사라지면 pruneDevices 가).
    for (const t of ['port_flap_daily', 'dev_port_daily']) {
      await chunkedDelete(db.conn.prepare(`DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} WHERE day < ? LIMIT ?)`), [dayCut], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
    }
    // v3.47(결정 D-3 — 사용자 선택): GBIC 일 최저 Rx 는 XCVR_KEEP_DAYS(120일)만 둔다 — 읽는 곳(GBIC 추세)은 최근 TREND_DAYS + 7일뿐인데
    //   일 롤업 보존(기본 730 · 최대 3650일)을 따라 트랜시버 × 날 행이 쌓였다(용량 추정은 docs/rules/cvp.md). 일 롤업 보존이 더 짧으면 그쪽을 따른다.
    const xcvrCut = dayIndex(now) - Math.max(1, Math.min(dailyRetentionDays, XCVR_KEEP_DAYS));
    const x2 = await chunkedDelete(db.conn.prepare('DELETE FROM xcvr_daily WHERE rowid IN (SELECT rowid FROM xcvr_daily WHERE day < ? LIMIT ?)'), [xcvrCut], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
    // v2.935(C-③): EndpointLocation — 물어본 지 EP_RETENTION_DAYS 가 넘은 MAC(사라진 VM 등)은 지운다.
    await chunkedDelete(db.conn.prepare('DELETE FROM ep_loc WHERE rowid IN (SELECT rowid FROM ep_loc WHERE at < ? LIMIT ?)'), [now - EP_RETENTION_DAYS * DAY_MS], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
    await chunkedDelete(db.conn.prepare('DELETE FROM ep_meta WHERE rowid IN (SELECT rowid FROM ep_meta WHERE at < ? LIMIT ?)'), [now - EP_RETENTION_DAYS * DAY_MS], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
    if (lost > 0) {
      _lostUnsent = { total: _lostUnsent.total + lost, last: lost, at: Date.now() };
      console.warn(`[cvp-db] 중앙에 보내지 못한 표본 ${lost}행이 보존일(${rawRetentionDays}일)을 넘어 지워졌습니다 — 중앙 수신·push 상태를 확인하세요`);
    }
    if (a.deleted || b.deleted) _counts = null;
    return { deleted: a.deleted + b.deleted + c.deleted + d2.deleted + e2.deleted, raw: a.deleted, daily: b.deleted, faultEvents: c.deleted, devSamples: d2.deleted, cvpEvents: e2.deleted,
      xcvrDaily: x2.deleted, done: a.done && b.done && c.done && d2.done && e2.done && x2.done, ...(lost ? { lostUnsent: lost } : {}) };
  });
}
/** 폴러 틱마다 부른다 — N 틱에 한 번만 실제로 정리한다. */
export async function maybePrune(settings) {
  if ((++_pruneTick % PRUNE_EVERY) !== 0) return null;
  try { return await prune(settings); } catch (e) { console.warn(`[cvp-db] 보존 정리 실패: ${e.message}`); return null; }
}

/** 행 수(60초 캐시 — 캐시임을 countsAt 으로 밝힌다). */
export async function dbStats() {
  const db = await open();
  if (!db) return { available: false, note: lockRetry.note() || '' };
  if (!_counts || Date.now() - _counts.at > 60_000) {
    const c = (t) => Number(db.conn.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()?.n || 0);
    _counts = { at: Date.now(), device: c('device_latest'), port: c('port_latest'), sample: c('port_sample'), daily: c('port_daily') };
  }
  let bytes = null;
  try { bytes = fs.statSync(FILE()).size; try { bytes += fs.statSync(`${FILE()}-wal`).size; } catch { /* wal 없음 */ } } catch { /* */ }
  return { available: true, file: FILE(), bytes, rows: { device: _counts.device, port: _counts.port, sample: _counts.sample, daily: _counts.daily }, countsAt: _counts.at };
}

/** 테스트용 — 포트 처음 본 날 기억에 그 장비가 있는가(5회차 A4-F1: 한 장비의 포트가 사라져도 다른 장비 기억은 남는다). */
export const _portFirstMemoHas = (agent, cvpId, key) => _portFirstMemo.has(`${agent}\u0000${cvpId}\u0000${key}`);
export function _resetForTest() {
  try { if (_db && _db !== 'unavailable') _db.conn.close(); } catch { /* */ }
  _db = null; _opening = null; _counts = null; _pruneTick = 0; pruneFlight.reset(); lockRetry.ok();
  _adopted.clear(); _adopting.clear(); _lostUnsent = { total: 0, last: 0, at: null };
  _linkDayMemo = { day: null, set: new Set() };
  _staleWasUp = new Map();
  _portFirstMemo = new Map();
}

/**
 * v2.922(3a) — 베어메탈 서버 NIC ↔ 스위치 포트 대조용 포트 최신값(설명·속도·상태·처리량·오류·드롭 + 장비 이름).
 *   CVP 이력은 복제 적재하지 않는다(설계 §10) — 서버 성능 화면이 조회할 때 이 최신 표를 읽는다. cvpIds 가 빈 배열이면 0행(넓히지 않는다).
 */
export async function portLatestRows({ cvpIds = null, limit = 50_000 } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  if (Array.isArray(cvpIds) && !cvpIds.length) return { rows: [] };
  const ids = Array.isArray(cvpIds) ? cvpIds.slice(0, 256).map(String) : null;
  const where = ids ? `WHERE p.cvp_id IN (${ids.map(() => '?').join(',')})` : '';
  const rows = db.conn.prepare(`SELECT p.agent, p.cvp_id, p.device_key, p.port, p.ts, p.descr, p.speed_bps, p.oper, p.admin, p.lag, p.vlan, p.mtu, p.duplex,
      p.in_bps, p.out_bps, p.in_util, p.out_util, p.in_err, p.out_err, p.in_drop, p.out_drop, p.rate_ts, d.hostname
    FROM port_latest p LEFT JOIN device_latest d ON d.agent=p.agent AND d.cvp_id=p.cvp_id AND d.device_key=p.device_key ${where} LIMIT ?`).all(...(ids || []), limit + 1);
  return { rows: rows.slice(0, limit), ...(rows.length > limit ? { truncated: true } : {}) };
}

/* ── v2.924(SAN·CVP 설계 B-②) — LLDP 이웃 · MAC 테이블 ────────────────────────────────────────────────────────────────────
 * 장비마다 최신 한 벌만 둔다(읽을 때마다 그 장비 행을 바꾼다 — 이력은 두지 않는다). 배열을 받았을 때만 바꾸고, null(못 읽음)은 실패 시각만 적는다 —
 *   이전 목록은 남고 화면이 시각으로 오래됨을 말한다. 내용 해시를 메타에 두어 엣지 push 가 바뀐 장비만 보낸다.
 */
const L2_FDB_MAX = 4096; const L2_LLDP_MAX = 512;   // parse.FDB_MAX · LLDP_MAX 와 같은 값(정제·push 가 같은 상한)
const l2Hash = (rows) => crypto.createHash('sha1').update(JSON.stringify(rows)).digest('hex').slice(0, 20);
const macOk = (m) => typeof m === 'string' && /^[0-9a-f]{12}$/.test(m);
const vlanOf = (v) => { const n = numOrNull(v); return n != null && n >= 0 && n <= 4095 ? Math.trunc(n) : -1; };
/** 정렬된 FDB 행 [[mac, vlan, port]] — 해시·push·저장이 같은 순서를 쓴다. */
export function fdbRowsOf(list) {
  const out = [];
  for (const e of Array.isArray(list) ? list : []) {
    const mac = Array.isArray(e) ? e[0] : e?.mac; const port = txt(Array.isArray(e) ? e[2] : e?.port, 64);
    if (!macOk(mac) || !port) continue;
    out.push([mac, vlanOf(Array.isArray(e) ? e[1] : e?.vlan), port]);
    if (out.length >= L2_FDB_MAX) break;
  }
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
}
/** 정렬된 LLDP 행 [[port, idx, sysName, portId, portDesc, chassisId]]. */
export function lldpRowsOf(list) {
  const out = [];
  for (const e of Array.isArray(list) ? list : []) {
    const a = Array.isArray(e) ? e : [e?.port, e?.idx, e?.sysName, e?.portId, e?.portDesc, e?.chassisId];
    const port = txt(a[0], 64); if (!port) continue;
    out.push([port, txt(a[1], 64) || '0', txt(a[2], 255) || '', txt(a[3], 128) || '', txt(a[4], 200) || '', txt(a[5], 128) || '']);
    if (out.length >= L2_LLDP_MAX) break;
  }
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

/**
 * 장비별 L2 적재(로컬 수집 · 엣지 push 공용). items: [{ key, ts, fdb?: 배열|null|undefined, lldp?: 배열|null|undefined, fdbMeta?, lldpTruncated? }].
 *   장비마다 트랜잭션 1회 · COMMIT 뒤 양보(v2.611 DB2611-04 — BEGIN 을 연 채 양보하지 않는다). 해시가 같으면 행을 다시 쓰지 않고 시각만 올린다.
 * @returns {Promise<{devices:number, fdb:number, lldp:number, unavailable?:true}>}
 */
export async function saveL2(agent, cvpId, items = [], { requireDevice = false } = {}) {
  const db = await open();
  if (!db) return { devices: 0, fdb: 0, lldp: 0, unavailable: true };
  const c = db.conn;
  const st = db.l2st || (db.l2st = {
    meta: c.prepare('SELECT fdb_hash, lldp_hash FROM l2_meta WHERE agent=? AND cvp_id=? AND device_key=?'),
    upMeta: c.prepare(`INSERT INTO l2_meta (agent,cvp_id,device_key) VALUES (?,?,?) ON CONFLICT(agent,cvp_id,device_key) DO NOTHING`),
    fdbMeta: c.prepare('UPDATE l2_meta SET fdb_at=?, fdb_n=?, fdb_truncated=?, fdb_over_json=?, fdb_hash=? WHERE agent=? AND cvp_id=? AND device_key=?'),
    fdbFail: c.prepare('UPDATE l2_meta SET fdb_fail_at=? WHERE agent=? AND cvp_id=? AND device_key=?'),
    lldpMeta: c.prepare('UPDATE l2_meta SET lldp_at=?, lldp_n=?, lldp_truncated=?, lldp_hash=? WHERE agent=? AND cvp_id=? AND device_key=?'),
    lldpFail: c.prepare('UPDATE l2_meta SET lldp_fail_at=? WHERE agent=? AND cvp_id=? AND device_key=?'),
    delFdb: c.prepare('DELETE FROM l2_fdb WHERE agent=? AND cvp_id=? AND device_key=?'),
    insFdb: c.prepare('INSERT OR IGNORE INTO l2_fdb (agent,cvp_id,device_key,mac,vlan,port,ts) VALUES (?,?,?,?,?,?,?)'),
    delLldp: c.prepare('DELETE FROM l2_lldp WHERE agent=? AND cvp_id=? AND device_key=?'),
    insLldp: c.prepare('INSERT OR IGNORE INTO l2_lldp (agent,cvp_id,device_key,port,idx,sys_name,sys_lc,sys_short,port_id,port_desc,chassis_id,ts) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'),
    delLldpPort: c.prepare('DELETE FROM l2_lldp WHERE agent=? AND cvp_id=? AND device_key=? AND port=?'),
    allLldp: c.prepare('SELECT port, idx, sys_name, port_id, port_desc, chassis_id FROM l2_lldp WHERE agent=? AND cvp_id=? AND device_key=? ORDER BY port, idx'),
    hasDev: c.prepare('SELECT 1 AS x FROM device_latest WHERE agent=? AND cvp_id=? AND device_key=?'),
  });
  let nd = 0; let nf = 0; let nl = 0; let skipped = 0;
  for (const it of Array.isArray(items) ? items : []) {
    const key = txt(it?.key, 128); const ts = numOrNull(it?.ts);
    if (!key || ts == null || (it.fdb === undefined && it.lldp === undefined)) continue;
    // v2.924(반증 L-6): 중앙은 그 엣지가 장비 레코드로 보고한 장비의 L2 만 받는다(장비 목록에 없는 키가 무한히 쌓이지 않게 · 장비 정리가 L2 도 지운다).
    if (requireDevice && !st.hasDev.get(agent, cvpId, key)) { skipped = (skipped || 0) + 1; continue; }
    // v2.924(반증 M-3): 종류마다 읽은 시각을 따로(엣지가 보낸 fdbAt/lldpAt — 없으면 ts). 예전에는 둘 중 늦은 시각 하나로 둘 다 덮어 오래된 LLDP 가 새것처럼 보였다.
    const fdbAt = numOrNull(it.fdbAt) ?? ts; const lldpAt = numOrNull(it.lldpAt) ?? ts;
    if (nd > 0) await yieldTurn();
    const turnDone = await walWriteTurn(c);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
    try {
      c.exec('BEGIN IMMEDIATE');
      try {
        st.upMeta.run(agent, cvpId, key);
        const m = st.meta.get(agent, cvpId, key) || {};
        if (Array.isArray(it.fdb)) {
          const rows = fdbRowsOf(it.fdb); const h = l2Hash(rows);
          if (h !== m.fdb_hash) { st.delFdb.run(agent, cvpId, key); for (const r of rows) st.insFdb.run(agent, cvpId, key, r[0], r[1], r[2], fdbAt); nf += rows.length; }
          const meta = it.fdbMeta && typeof it.fdbMeta === 'object' ? it.fdbMeta : {};
          const over = Array.isArray(meta.portsOverCap) ? meta.portsOverCap.slice(0, 64).map((x) => ({ port: txt(x?.port, 64) || '', macs: numOrNull(x?.macs) })) : [];
          st.fdbMeta.run(fdbAt, rows.length, numOrNull(meta.truncated) ?? 0, over.length ? JSON.stringify(over) : null, h, agent, cvpId, key);
        } else if (it.fdb === null) st.fdbFail.run(fdbAt, agent, cvpId, key);
        if (Array.isArray(it.lldp)) {
          const rows = lldpRowsOf(it.lldp);
          const ins = (r) => { const lc = r[2].toLowerCase(); st.insLldp.run(agent, cvpId, key, r[0], r[1], r[2] || null, lc || null, lc ? lc.split('.')[0] : null, r[3] || null, r[4] || null, r[5] || null, lldpAt); };
          if (it.lldpPartial === true) {
            // v2.924(반증 M-2): 포인터 추종이 잘린 부분 읽기 — 읽은 포트만 바꾸고 못 읽은 포트의 이전 이웃은 둔다(목록 전체를 바꾸면 잘린 포트의 이웃이 사라진다).
            for (const port of new Set(rows.map((r) => r[0]))) st.delLldpPort.run(agent, cvpId, key, port);
            for (const r of rows) ins(r);
            const merged = st.allLldp.all(agent, cvpId, key).map((r) => [r.port, r.idx, r.sys_name || '', r.port_id || '', r.port_desc || '', r.chassis_id || '']);
            st.lldpMeta.run(lldpAt, merged.length, numOrNull(it.lldpTruncated) ?? 0, l2Hash(merged), agent, cvpId, key);
            nl += rows.length;
          } else {
            const h = l2Hash(rows);
            if (h !== m.lldp_hash) { st.delLldp.run(agent, cvpId, key); for (const r of rows) ins(r); nl += rows.length; }
            st.lldpMeta.run(lldpAt, rows.length, numOrNull(it.lldpTruncated) ?? 0, h, agent, cvpId, key);
          }
        } else if (it.lldp === null) st.lldpFail.run(lldpAt, agent, cvpId, key);
        c.exec('COMMIT');
        nd++;
      } catch (e) { try { c.exec('ROLLBACK'); } catch { /* */ } throw e; }
    } finally { turnDone(); }
  }
  return { devices: nd, fdb: nf, lldp: nl, ...(skipped ? { skipped } : {}) };
}

/** 엣지 push 용 메타(장비별 해시·시각) — 행은 읽지 않는다(바뀐 장비만 l2RecordFor 로 읽는다). */
export async function l2MetaFor(agent, cvpId) {
  const db = await open();
  if (!db) return null;
  return db.conn.prepare('SELECT device_key, fdb_at, fdb_hash, lldp_at, lldp_hash FROM l2_meta WHERE agent=? AND cvp_id=?').all(agent, cvpId)
    .map((r) => ({ key: r.device_key, fdbAt: r.fdb_at ?? null, fdbHash: r.fdb_hash || '', lldpAt: r.lldp_at ?? null, lldpHash: r.lldp_hash || '' }));
}
/** 엣지 push 용 장비 한 대의 L2 레코드(배열 모양 — 정제가 같은 모양을 받는다). 읽은 적 없는 쪽은 싣지 않는다. */
export async function l2RecordFor(agent, cvpId, key) {
  const db = await open();
  if (!db) return null;
  const m = db.conn.prepare('SELECT * FROM l2_meta WHERE agent=? AND cvp_id=? AND device_key=?').get(agent, cvpId, key);
  if (!m) return null;
  const out = { key, ts: Math.max(Number(m.fdb_at) || 0, Number(m.lldp_at) || 0), fdbAt: m.fdb_at ?? null, lldpAt: m.lldp_at ?? null };   // v2.924(반증 M-3): 종류마다 시각
  if (m.fdb_at != null) {
    out.fdb = db.conn.prepare('SELECT mac, vlan, port FROM l2_fdb WHERE agent=? AND cvp_id=? AND device_key=? ORDER BY mac, vlan LIMIT ?').all(agent, cvpId, key, L2_FDB_MAX).map((r) => [r.mac, r.vlan, r.port]);
    out.fdbMeta = { truncated: Number(m.fdb_truncated) || 0, portsOverCap: (() => { try { return JSON.parse(m.fdb_over_json || '[]'); } catch { return []; } })() };
  }
  if (m.lldp_at != null) {
    out.lldp = db.conn.prepare('SELECT port, idx, sys_name, port_id, port_desc, chassis_id FROM l2_lldp WHERE agent=? AND cvp_id=? AND device_key=? ORDER BY port, idx LIMIT ?').all(agent, cvpId, key, L2_LLDP_MAX)
      .map((r) => [r.port, r.idx, r.sys_name || '', r.port_id || '', r.port_desc || '', r.chassis_id || '']);
    out.lldpTruncated = Number(m.lldp_truncated) || 0;
  }
  return out;
}

const devNameJoin = 'LEFT JOIN device_latest d ON d.agent = x.agent AND d.cvp_id = x.cvp_id AND d.device_key = x.device_key';
/** MAC 목록(정규화 12자)이 학습된 포트 — 500개씩 나눠 묻는다(IN 목록 상한). 장비 호스트명을 붙인다. */
export async function fdbByMacs(macs = [], { limit = 2000 } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const list = [...new Set((Array.isArray(macs) ? macs : []).filter(macOk))].slice(0, 2048);
  const rows = []; let truncated = false;
  // v2.924(반증 L-3): 조각마다 '남은 자리 + 1' 을 물어 상한에 닿았는지 안다(예전에는 첫 조각에서 상한에 닿아도 truncated 가 서지 않았다).
  //   호출자는 NIC MAC 과 VM MAC 을 따로 묻는다 — 한 번에 물으면 VM MAC 행이 상한을 채워 NIC MAC 행이 빠진다.
  let i = 0;
  for (; i < list.length && rows.length < limit; i += 500) {
    const part = list.slice(i, i + 500);
    const room = limit - rows.length;
    const got = db.conn.prepare(`SELECT x.agent, x.cvp_id, x.device_key, x.mac, x.vlan, x.port, x.ts, d.hostname FROM l2_fdb x ${devNameJoin} WHERE x.mac IN (${part.map(() => '?').join(',')}) LIMIT ?`).all(...part, room + 1);
    if (got.length > room) truncated = true;
    for (const r of got.slice(0, room)) rows.push({ agent: r.agent, cvpId: r.cvp_id, key: r.device_key, hostname: r.hostname || '', mac: r.mac, vlan: r.vlan < 0 ? null : r.vlan, port: r.port, ts: Number(r.ts) });
  }
  if (i < list.length) truncated = true;   // 상한에 닿아 묻지 못한 MAC 조각이 남았다
  return { rows, ...(truncated ? { truncated: true } : {}) };
}
/**
 * v3.88(통신 경로 점검 법인 현황): 포트 몇 개에서 배운 MAC — 포트마다 한 문장(기본키 앞 (agent, cvp_id, device_key) 범위 + port 거르기).
 *   채널에서 배운 MAC 은 채널 이름으로 저장되므로 호출자가 멤버 포트의 채널 이름도 같이 묻는다. 포트당 상한 perPort(넘으면 truncated).
 *   **장비의 MAC 표 상태를 같이 본다**(l2_meta — v3.88 반증 R5-2 · R5-3: 빈 목록 하나로 세 가지가 섞였다):
 *     state 'never' = 그 장비의 MAC 표를 읽은 적이 없다 · 'over' = 수집 때 MAC 이 상한을 넘어 그 포트의 행을 버렸다(스위치 사이 트렁크로 봄 — parse.js portsOverCap · overMacs 에 수)
 *     · 'ok' = 읽은 표(빈 목록이면 정말 배운 MAC 없음). failing = 마지막 읽기가 실패해 직전 표다 · devTruncated = 장비 MAC 표가 수집 상한에서 잘렸다(일부 MAC 이 빠졌을 수 있다).
 *   포트 이름은 대소문자만 무시하고 맞춘다(같은 장비가 쓴 표기).
 * @param {Array<{agent:string,cvpId:string,key:string,port:string}>} list  상한 maxPorts(기본 · 최대 FDB_PORTS_MAX — 넘은 수는 skipped · 그 포트는 map 에 없다)
 * @returns {Promise<{ map: Map<string, {state:'ok'|'never'|'over', macs:string[], truncated:boolean, overMacs?:number|null, failing?:true, devTruncated?:true, fdbAt?:number}>, skipped?:number, unavailable?:true }>}  키 `${agent}\u0000${cvpId}\u0000${key}\u0000${port}`
 */
export const FDB_PORTS_MAX = 800;
export async function fdbByPorts(list = [], { perPort = 2000, stop = null, maxPorts = FDB_PORTS_MAX } = {}) {
  const db = await open();
  if (!db) return { map: new Map(), unavailable: true };
  // 장비마다 표를 한 번 읽어 포트별로 나눈다(l2_fdb 에 port 색인이 없다 — 포트마다 같은 장비 표를 다시 훑지 않게 · 점검 P3). 장비 표는 수집 상한 L2_FDB_MAX 안.
  const qd = db.conn.prepare('SELECT mac, port FROM l2_fdb WHERE agent=? AND cvp_id=? AND device_key=? LIMIT ?');
  const qm = db.conn.prepare('SELECT fdb_at, fdb_fail_at, fdb_over_json, fdb_truncated FROM l2_meta WHERE agent=? AND cvp_id=? AND device_key=?');
  const tables = new Map();
  const tableOf = (a, c, k) => {
    const dk = `${a}\u0000${c}\u0000${k}`;
    if (tables.has(dk)) return tables.get(dk);
    const byPort = new Map();
    for (const r of qd.all(a, c, k, L2_FDB_MAX + 1)) { const pl = String(r.port).toLowerCase(); if (!byPort.has(pl)) byPort.set(pl, new Set()); byPort.get(pl).add(r.mac); }
    tables.set(dk, byPort);
    return byPort;
  };
  const metas = new Map();
  const metaOf = (a, c, k) => {
    const dk = `${a}\u0000${c}\u0000${k}`;
    if (metas.has(dk)) return metas.get(dk);
    const m = qm.get(a, c, k);
    let over = new Map();
    if (m?.fdb_over_json) { try { const arr = JSON.parse(m.fdb_over_json); if (Array.isArray(arr)) over = new Map(arr.filter((x) => x && typeof x.port === 'string').map((x) => [x.port.toLowerCase(), numOrNull(x.macs)])); } catch { over = new Map(); } }
    const v = { read: !!m && m.fdb_at != null, failing: !!m && m.fdb_fail_at != null && (m.fdb_at == null || Number(m.fdb_fail_at) > Number(m.fdb_at)), over, devTruncated: !!m && Number(m.fdb_truncated) > 0,
      fdbAt: m ? numOrNull(m.fdb_at) : null };
    metas.set(dk, v);
    return v;
  };
  const map = new Map();
  const y = createYielder(15);
  const all = Array.isArray(list) ? list : [];
  const cap = Math.min(FDB_PORTS_MAX, Math.max(1, Math.floor(Number(maxPorts) || FDB_PORTS_MAX)));
  // 상한을 넘은 포트는 읽지 않고 **map 에 넣지 않는다** — 호출자가 '못 읽음' 으로 가른다(빈 목록 = 배운 MAC 없음 과 섞지 않는다)
  for (const p of all.slice(0, cap)) {
    const a = String(p.agent ?? ''); const c = String(p.cvpId); const kk = String(p.key); const port = String(p.port);
    const k = `${a}\u0000${c}\u0000${kk}\u0000${port}`;
    if (map.has(k)) continue;
    const m = metaOf(a, c, kk);
    // fdbAt = 그 장비 MAC 표를 마지막으로 읽은 시각(표가 바뀌지 않아도 읽을 때마다 갱신 — saveL2 fdbMeta). 호출자가 '오래된 표' 를 가른다(반증 2회차 R5a)
    const fl = { ...(m.failing ? { failing: true } : {}), ...(m.devTruncated ? { devTruncated: true } : {}), ...(m.fdbAt != null ? { fdbAt: m.fdbAt } : {}) };
    if (!m.read) { map.set(k, { state: 'never', macs: [], truncated: false, ...fl }); continue; }
    if (m.over.has(port.toLowerCase())) { map.set(k, { state: 'over', macs: [], truncated: false, overMacs: m.over.get(port.toLowerCase()) ?? null, ...fl }); continue; }
    const got = [...(tableOf(a, c, kk).get(port.toLowerCase()) || [])];
    map.set(k, { state: 'ok', macs: got.slice(0, perPort), truncated: got.length > perPort, ...fl });
    await y();
    stop?.();
  }
  return { map, ...(all.length > cap ? { skipped: all.length - cap } : {}) };
}
/** 장비들의 포트별 학습 MAC 수(장비마다 한 문장 · 집계 함수 하나). key: `${agent}\u0000${cvpId}\u0000${key}` → Map(port → n). */
export async function fdbPortTotals(devices = [], { max = 64 } = {}) {
  const out = new Map();
  const db = await open();
  if (!db) return out;
  const q = db.conn.prepare('SELECT port, COUNT(*) AS n FROM l2_fdb WHERE agent=? AND cvp_id=? AND device_key=? GROUP BY port');
  // v3.42(4회차 A1-N1): 예전에는 앞 64대만 읽고 표지가 없어 65번째 장비부터 'MAC 많음 = 지나는 곳' 규칙이 듣지 않았다 — 상한을 인자로(기본 64 — 호스트 업링크 화면 그대로 · 위치 찾기는 답 장비 상한을 넘긴다) 두고 양보하며 읽는다.
  const y = createYielder(15);
  for (const d of (Array.isArray(devices) ? devices : []).slice(0, max)) {
    out.set(`${d.agent ?? ''}\u0000${d.cvpId}\u0000${d.key}`, new Map(q.all(String(d.agent ?? ''), String(d.cvpId), String(d.key)).map((r) => [r.port, Number(r.n)])));
    await y();
  }
  return out;
}
/** LLDP 이웃 시스템 이름(소문자 전체 또는 첫 점 앞)이 맞는 행. */
export async function lldpByNames(names = [], { limit = 256 } = {}) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const ns = [...new Set((Array.isArray(names) ? names : []).map((n) => String(n || '').trim().toLowerCase()).filter((n) => n.length >= 3))].slice(0, 8);
  if (!ns.length) return { rows: [] };
  const ph = ns.map(() => '?').join(',');
  const rows = db.conn.prepare(`SELECT x.*, d.hostname FROM l2_lldp x ${devNameJoin} WHERE x.sys_lc IN (${ph}) OR x.sys_short IN (${ph}) LIMIT ?`).all(...ns, ...ns, limit);
  return { rows: rows.map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.device_key, hostname: r.hostname || '', port: r.port, idx: r.idx, sysName: r.sys_name || '', sysLc: r.sys_lc || '', sysShort: r.sys_short || '', portId: r.port_id || '', portDesc: r.port_desc || '', chassisId: r.chassis_id || '', ts: Number(r.ts) })) };
}
/** v2.924(반증 H-1): 포트들의 LLDP 이웃 — MAC 근거 교차 확인용(그 포트의 이웃이 다른 장비면 그 포트는 이 호스트의 업링크가 아니다). 64개 상한. */
export async function lldpByPorts(list = []) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const q = db.conn.prepare('SELECT * FROM l2_lldp WHERE agent=? AND cvp_id=? AND device_key=? AND port=? LIMIT 8');
  const rows = [];
  for (const k of (Array.isArray(list) ? list : []).slice(0, 64)) {
    for (const r of q.all(String(k.agent ?? ''), String(k.cvpId), String(k.key), String(k.port))) {
      rows.push({ agent: r.agent, cvpId: r.cvp_id, key: r.device_key, port: r.port, sysName: r.sys_name || '', sysLc: r.sys_lc || '', sysShort: r.sys_short || '', portId: r.port_id || '', chassisId: r.chassis_id || '', ts: Number(r.ts) });
    }
  }
  return { rows };
}
/** 포트 행(처리량·오류·드롭) — L2 로만 찾은 포트에 지금 값을 붙인다. 64개 상한. */
export async function portsByKeys(list = []) {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  const q = db.conn.prepare('SELECT p.*, d.hostname AS dev_hostname FROM port_latest p LEFT JOIN device_latest d ON d.agent = p.agent AND d.cvp_id = p.cvp_id AND d.device_key = p.device_key WHERE p.agent=? AND p.cvp_id=? AND p.device_key=? AND p.port=?');
  const rows = [];
  for (const k of (Array.isArray(list) ? list : []).slice(0, 64)) {
    const p = q.get(String(k.agent ?? ''), String(k.cvpId), String(k.key), String(k.port));
    if (!p) continue;
    rows.push({ agent: p.agent, cvpId: p.cvp_id, key: p.device_key, hostname: p.dev_hostname || '', port: p.port, desc: p.descr ?? '', speedBps: p.speed_bps ?? null, oper: p.oper || 'unknown', admin: p.admin || 'unknown',
      vlan: p.vlan || '', lag: p.lag || '', inBps: p.in_bps ?? null, outBps: p.out_bps ?? null, inUtil: p.in_util ?? null, outUtil: p.out_util ?? null, inErr: p.in_err ?? null, outErr: p.out_err ?? null,
      inDrop: p.in_drop ?? null, outDrop: p.out_drop ?? null, rateTs: p.rate_ts == null ? null : Number(p.rate_ts), ts: Number(p.ts), mac: p.mac ?? null });
  }
  return { rows };
}
/** CVP 서버들의 L2 수집 현황 — 장비 수(MAC 테이블을 읽은 · LLDP 를 읽은) · 가장 최근 시각. 메타 표는 장비 수만큼이라 작다. */
export async function l2Status(owners = []) {
  const db = await open();
  if (!db) return { unavailable: true, fdbDevices: 0, lldpDevices: 0, lastAt: null };
  let fdbDevices = 0; let lldpDevices = 0; let lastAt = null; let fdbFailing = 0; let lldpFailing = 0;
  const q = db.conn.prepare('SELECT fdb_at, lldp_at, fdb_fail_at, lldp_fail_at FROM l2_meta WHERE agent=? AND cvp_id=?');
  for (const o of (Array.isArray(owners) ? owners : []).slice(0, 256)) {
    for (const r of q.all(String(o.agent ?? ''), String(o.cvpId))) {
      if (r.fdb_at != null) fdbDevices++;
      if (r.lldp_at != null) lldpDevices++;
      // v2.924(반증 M-3): 마지막 시도가 실패한 장비(실패 시각이 읽은 시각보다 늦다) — 그 장비의 근거는 오래된 값이다.
      if (r.fdb_fail_at != null && (r.fdb_at == null || Number(r.fdb_fail_at) > Number(r.fdb_at))) fdbFailing++;
      if (r.lldp_fail_at != null && (r.lldp_at == null || Number(r.lldp_fail_at) > Number(r.lldp_at))) lldpFailing++;
      const t = Math.max(Number(r.fdb_at) || 0, Number(r.lldp_at) || 0);
      if (t && (lastAt == null || t > lastAt)) lastAt = t;
    }
  }
  return { fdbDevices, lldpDevices, lastAt, fdbFailing, lldpFailing };
}
/** v2.932(E1-06): l2_meta 없이 남은 고아 L2 행을 찾는 전체 훑기의 최소 간격((agent, CVP)마다 · 프로세스 메모리 — 재기동 뒤 첫 push 는 한 번 훑는다). */
export const L2_FULL_SWEEP_MS = 6 * 3_600_000;
const _l2FullSweepAt = new Map();
export function _resetL2SweepForTest() { _l2FullSweepAt.clear(); }
/** 장비 한 대가 정리되면 그 장비의 L2 행도 지운다(pruneDevices 트랜잭션 안 — 장비당 최대 4096 + 512 행). */
function dropL2(conn, agent, cvpId, key) {
  for (const t of ['l2_fdb', 'l2_lldp', 'l2_meta']) conn.prepare(`DELETE FROM ${t} WHERE agent=? AND cvp_id=? AND device_key=?`).run(agent, cvpId, key);
}
/**
 * v2.924(반증 L-2·L-6): 큰 L2 정리는 COMMIT 밖에서 조각으로(chunkedDelete — 조각마다 양보). where 는 rowid 를 고르는 조건(파라미터는 args).
 *   ① CVP 위임 해제(그 CVP 전체) ② 이름 변형 정리 ③ 장비 목록에 없는 키(고아) — 장비 레코드 없이 L2 만 남은 행.
 */
async function dropL2Where(conn, where, args) {
  let n = 0;
  for (const t of ['l2_fdb', 'l2_lldp', 'l2_meta']) {
    const stmt = conn.prepare(`DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} WHERE ${where} LIMIT ?)`);
    n += (await chunkedDelete(stmt, args, { chunk: 2000, maxRows: 0, turn: () => walWriteTurn(conn) })).deleted;
  }
  return n;
}

/* ══════════════════════════════════════════════════════════════════════════════
 * v2.935(SAN·CVP 설계 C-③) — CVP EndpointLocation(MAC → 지금 배운 스위치 · 포트). 경로 · 응답 필드는 추정(cvp/endpoint.js).
 * ══════════════════════════════════════════════════════════════════════════════ */
export const EP_RETENTION_DAYS = 8;
export const EP_LOC_MAX = 16;   // MAC 하나의 위치 상한(트렁크 · MLAG 양쪽 · Vxlan)
async function dropEpWhere(conn, where, args) {
  let n = 0;
  for (const t of ['ep_loc', 'ep_meta']) {
    const stmt = conn.prepare(`DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} WHERE ${where} LIMIT ?)`);
    n += (await chunkedDelete(stmt, args, { chunk: 2000, maxRows: 0, turn: () => walWriteTurn(conn) })).deleted;
  }
  return n;
}
/**
 * 결과 저장 — MAC 마다 위치 표를 통째로 바꾸고(옛 위치는 지운다 — vMotion 뒤 옛 포트가 남지 않게) 메타를 갱신한다. 한 트랜잭션 · COMMIT 뒤 양보.
 * @param {Array<{mac:string, at:number, status:'ok'|'none'|'error'|'unsupported', reason?:string, locations?:Array}>} results
 */
export async function saveEndpoints(agent, cvpId, results = []) {
  const db = await open();
  if (!db) return { saved: 0, unavailable: true };
  const c = db.conn; const a = String(agent ?? ''); const id = String(cvpId);
  const del = c.prepare('DELETE FROM ep_loc WHERE agent=? AND cvp_id=? AND mac=?');
  const ins = c.prepare('INSERT OR REPLACE INTO ep_loc (agent,cvp_id,mac,device,port,vlan,learned_at,mac_type,likelihood,at) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const meta = c.prepare(`INSERT INTO ep_meta (agent,cvp_id,mac,at,status,n,reason,seq,edge_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(agent,cvp_id,mac) DO UPDATE SET at=excluded.at, status=excluded.status, n=excluded.n, reason=excluded.reason, seq=excluded.seq, edge_at=excluded.edge_at`);
  let saved = 0;
  const turnDone = await walWriteTurn(c);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
  try {
    c.exec('BEGIN IMMEDIATE');
    try {
      let seq = Number(c.prepare('SELECT MAX(seq) AS s FROM ep_meta').get()?.s) || 0;   // 트랜잭션 안 — 쓰기 순서 = 순번 순서
      for (const r of (Array.isArray(results) ? results : []).slice(0, 2000)) {
        const mac = String(r?.mac || '');
        if (!/^[0-9a-f]{12}$/.test(mac) || !Number.isFinite(Number(r.at))) continue;
        const st = ['ok', 'none', 'error', 'unsupported'].includes(r.status) ? r.status : 'error';
        if (st === 'ok' || st === 'none') {
          del.run(a, id, mac);
          for (const l of (Array.isArray(r.locations) ? r.locations : []).slice(0, EP_LOC_MAX)) {
            if (!l?.device || !l?.port) continue;
            const vl = Number.isInteger(l.vlan) && l.vlan >= 0 && l.vlan <= 4095 ? l.vlan : -1;
            ins.run(a, id, mac, String(l.device).slice(0, 64), String(l.port).slice(0, 64), vl, l.learnedAt == null ? null : String(l.learnedAt).slice(0, 40),
              l.macType == null ? null : String(l.macType).slice(0, 40), l.likelihood == null ? null : String(l.likelihood).slice(0, 40), Math.trunc(Number(r.at)));
          }
        }
        // 오류 · 미지원은 위치를 지우지 않는다(직전 값이 '없음' 이 되지 않게) — 메타만 그 사실을 적는다.
        seq += 1;
        const edgeAt = Number.isFinite(Number(r.edgeAt)) && Number(r.edgeAt) > Number(r.at) ? Math.trunc(Number(r.edgeAt)) : null;   // 원본은 잘린 시각보다 뒤일 때만
        meta.run(a, id, mac, Math.trunc(Number(r.at)), st, st === 'ok' ? Math.min(EP_LOC_MAX, (r.locations || []).length) : st === 'none' ? 0 : null, r.reason ? String(r.reason).slice(0, 200) : null, seq, edgeAt);
        saved += 1;
      }
      c.exec('COMMIT');
    } catch (e) { try { c.exec('ROLLBACK'); } catch { /* */ } throw e; }
  } finally { turnDone(); }
  await yieldTurn();
  return { saved };
}
/** 그 CVP 의 MAC → 마지막으로 물어본 시각(주기 선택 · 엣지 push 의 변경분). */
export async function epMetaFor(agent, cvpId) {
  const db = await open();
  if (!db) return new Map();
  return new Map(db.conn.prepare('SELECT mac, at FROM ep_meta WHERE agent=? AND cvp_id=?').all(String(agent ?? ''), String(cvpId)).map((r) => [r.mac, Number(r.at)]));
}
/** 엣지 push — 순번 sinceSeq 뒤에 쓴 MAC 의 결과(메타 + 위치 + seq). 먼저 쓴 것부터 limit 개(v2.935 반증 L-5 — 시각 커서가 아니라 순번). */
export async function endpointsSince(agent, cvpId, sinceSeq = 0, limit = 500) {
  const db = await open();
  if (!db) return null;
  const a = String(agent ?? ''); const id = String(cvpId);
  const metas = db.conn.prepare('SELECT mac, at, status, reason, seq FROM ep_meta WHERE agent=? AND cvp_id=? AND seq > ? ORDER BY seq LIMIT ?').all(a, id, Math.trunc(Number(sinceSeq) || 0), Math.max(1, Math.min(5000, limit)));
  const loc = db.conn.prepare('SELECT device, port, vlan, learned_at, mac_type, likelihood FROM ep_loc WHERE agent=? AND cvp_id=? AND mac=?');
  return metas.map((m) => ({ mac: m.mac, at: Number(m.at), seq: Number(m.seq), status: m.status, ...(m.reason ? { reason: m.reason } : {}),
    locations: m.status === 'ok' ? loc.all(a, id, m.mac).map((l) => ({ device: l.device, port: l.port, vlan: l.vlan >= 0 ? l.vlan : null, learnedAt: l.learned_at, macType: l.mac_type, likelihood: l.likelihood })) : [] }));
}
/**
 * 화면용 — MAC 들의 위치(담당 CVP 행만 · owners = [{agent, cvpId}] 가 주어지면 그것만). 장비 호스트명을 붙인다(device = device_key 또는 시리얼).
 * @returns {{ rows: object[], meta: Map<string, object[]> }} meta: mac → [{agent,cvpId,at,status,reason}]
 */
export async function endpointsByMacs(macs = [], { owners = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], meta: new Map(), unavailable: true };
  const list = [...new Set((Array.isArray(macs) ? macs : []).map((m) => String(m || '').toLowerCase().slice(0, 64).replace(/[^0-9a-f]/g, '')).filter((m) => /^[0-9a-f]{12}$/.test(m)))].slice(0, 256);   // 콜론 · 하이픈 표기도
  if (!list.length) return { rows: [], meta: new Map() };
  // 담당 엣지 이름은 대소문자를 가리지 않는다(v2.935 반증 M-5 — 등록부 'Edge-A' · 저장 키 'edge-a' 행이 빠졌다).
  const own = Array.isArray(owners) ? new Set(owners.map((o) => `${String(o.agent ?? '').toLowerCase()}\u0000${o.cvpId}`)) : null;
  const ok = (r) => !own || own.has(`${String(r.agent ?? '').toLowerCase()}\u0000${r.cvp_id}`);
  const ph = list.map(() => '?').join(',');
  const rows = db.conn.prepare(`SELECT e.*, d.hostname AS dev_hostname, d.device_key AS dev_key FROM ep_loc e
      LEFT JOIN device_latest d ON d.agent = e.agent AND d.cvp_id = e.cvp_id AND (d.device_key = e.device OR d.serial = e.device)
      WHERE e.mac IN (${ph}) LIMIT 2000`).all(...list).filter(ok)
    .map((r) => ({ agent: r.agent, cvpId: r.cvp_id, mac: r.mac, device: r.device, key: r.dev_key || r.device, hostname: r.dev_hostname || '', port: r.port,
      vlan: r.vlan >= 0 ? r.vlan : null, learnedAt: r.learned_at, macType: r.mac_type, likelihood: r.likelihood, at: Number(r.at) }));
  const meta = new Map();
  for (const m of db.conn.prepare(`SELECT * FROM ep_meta WHERE mac IN (${ph})`).all(...list).filter(ok)) {
    if (!meta.has(m.mac)) meta.set(m.mac, []);
    meta.get(m.mac).push({ agent: m.agent, cvpId: m.cvp_id, at: Number(m.at), status: m.status, reason: m.reason || null, edgeAt: m.edge_at == null ? null : Number(m.edge_at) });
  }
  return { rows, meta };
}
/** 수집 현황 — 물어본 MAC 수 · 가장 최근 시각 · 미지원 CVP 수(owners 기준). */
export async function epStatus(owners = []) {
  const db = await open();
  if (!db) return { unavailable: true, macs: 0, lastAt: null, unsupported: 0 };
  let macs = 0; let lastAt = null; let unsupported = 0;
  const q1 = db.conn.prepare('SELECT COUNT(*) AS n FROM ep_meta WHERE agent=? COLLATE NOCASE AND cvp_id=?');
  const q2 = db.conn.prepare('SELECT MAX(at) AS t FROM ep_meta WHERE agent=? COLLATE NOCASE AND cvp_id=?');
  const q3 = db.conn.prepare("SELECT 1 FROM ep_meta WHERE agent=? COLLATE NOCASE AND cvp_id=? AND status='unsupported' LIMIT 1");
  for (const o of (Array.isArray(owners) ? owners : []).slice(0, 256)) {
    const a = String(o.agent ?? ''); const id = String(o.cvpId);
    macs += Number(q1.get(a, id)?.n || 0);
    const t = numOrNull(q2.get(a, id)?.t);
    if (t != null && (lastAt == null || t > lastAt)) lastAt = t;
    if (q3.get(a, id)) unsupported += 1;
  }
  return { macs, lastAt, unsupported };
}

/* ── v3.37 포트 구성도(docs/design/cvp-port-map) — 장비 한 대의 LLDP 이웃 · 포트별 마지막 링크 날 ─────────────────────────── */
/**
 * 장비 한 대의 LLDP 이웃 전부(최신 한 벌 · 상한 L2_LLDP_MAX) + 읽음 상태.
 * @returns {Promise<{ rows:Array<{port,sysName,portId,portDesc,chassisId}>, read:boolean, at:number|null, failing:boolean, unavailable?:true }>}
 *   read=false 는 '이웃 없음' 이 아니라 '읽은 적 없음'(화면이 일치/불일치를 판정하지 않는다).
 */
export async function lldpForDevice(agent, cvpId, key) {
  const db = await open();
  if (!db) return { rows: [], read: false, at: null, failing: false, unavailable: true };
  const m = db.conn.prepare('SELECT lldp_at, lldp_fail_at FROM l2_meta WHERE agent=? AND cvp_id=? AND device_key=?').get(String(agent ?? ''), String(cvpId), String(key));
  if (!m || m.lldp_at == null) return { rows: [], read: false, at: null, failing: !!(m && m.lldp_fail_at != null) };
  const rows = db.conn.prepare('SELECT port, idx, sys_name, port_id, port_desc, chassis_id FROM l2_lldp WHERE agent=? AND cvp_id=? AND device_key=? ORDER BY port, idx LIMIT ?')
    .all(String(agent ?? ''), String(cvpId), String(key), L2_LLDP_MAX)
    .map((r) => ({ port: r.port, sysName: r.sys_name || '', portId: r.port_id || '', portDesc: r.port_desc || '', chassisId: r.chassis_id || '' }));
  return { rows, read: true, at: Number(m.lldp_at), failing: m.lldp_fail_at != null && Number(m.lldp_fail_at) > Number(m.lldp_at) };
}
/**
 * 장비 한 대의 포트별 마지막 링크 날(일 롤업 port_daily 는 링크가 올라온 날의 표본만 쌓인다) + 기록 시작 날.
 *   집계 함수는 문장마다 하나(perf-db 규약) · 한 장비(포트 수백 · 날 730)라 기본키 (agent, cvp_id, device_key, port, day) 범위 안이다.
 * @returns {Promise<{ last: Map<string, number>, since: number|null, unavailable?:true }>}  값은 그날 시작 epoch ms
 */
export async function lastLinkDays(agent, cvpId, key) {
  const db = await open();
  if (!db) return { last: new Map(), since: null, unavailable: true };
  const a = String(agent ?? ''); const c = String(cvpId); const k = String(key);
  const rows = db.conn.prepare('SELECT port, MAX(day) AS d FROM port_daily WHERE agent=? AND cvp_id=? AND device_key=? AND samples > 0 GROUP BY port LIMIT 4096').all(a, c, k);
  const first = db.conn.prepare('SELECT MIN(day) AS d FROM port_daily WHERE agent=? AND cvp_id=? AND device_key=?').get(a, c, k);
  return { last: new Map(rows.filter((r) => r.d != null).map((r) => [r.port, dayStartMs(Number(r.d))])), since: first && first.d != null ? dayStartMs(Number(first.d)) : null };
}

/* ── v3.38 네트워크 기능(docs/design/cvp-network-features) — 조회 · 백필 · 스냅샷 ─────────────────────────────────────────────
 * 요청 경로의 큰 조회는 **날 하나씩**(day 단독 인덱스) 묻고 사이에 시간 기준 양보(createYielder — perf-db 규약). 집계 함수는 문장마다 하나.
 */
const devKeyOf = (a, c, k) => `${a}\u0000${c}\u0000${k}`;
const kvGet = (conn, k) => conn.prepare('SELECT v FROM cvp_kv WHERE k=?').get(k)?.v ?? null;
const kvSet = (conn, k, v) => conn.prepare('INSERT INTO cvp_kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v));
export const LASTLINK_BACKFILL_KEY = 'lastlink_backfill_v1';
let _backfill = null;   // 진행 중인 백필(공유)
/**
 * v3.38 이전에 쌓인 일 롤업에서 마지막 링크 날 · 기록 시작 날을 옮긴다 — 장비마다 트랜잭션 1회(그 장비의 PK 범위 안 GROUP BY) + COMMIT 뒤 양보.
 *   한 번 끝나면 표지를 남겨 다시 하지 않는다(그 뒤로는 표본 적재가 바로 갱신한다). 진행 중이면 같은 프라미스를 돌려준다.
 */
export function backfillLastLink() {
  if (_backfill) return _backfill;
  _backfill = (async () => {
    const db = await open();
    if (!db) return { done: false, unavailable: true };
    if (kvGet(db.conn, LASTLINK_BACKFILL_KEY) === 'done') return { done: true, devices: 0 };
    const devs = db.conn.prepare('SELECT agent, cvp_id, device_key FROM device_latest LIMIT 20000').all();
    const insLast = db.conn.prepare(`INSERT INTO port_lastlink (agent,cvp_id,device_key,port,day)
        SELECT agent, cvp_id, device_key, port, MAX(day) FROM port_daily WHERE agent=? AND cvp_id=? AND device_key=? AND samples > 0 GROUP BY port
        ON CONFLICT(agent,cvp_id,device_key,port) DO UPDATE SET day=excluded.day WHERE excluded.day > port_lastlink.day`);
    const minDay = db.conn.prepare('SELECT MIN(day) AS d FROM port_daily WHERE agent=? AND cvp_id=? AND device_key=?');
    const y = createYielder(15);
    let n = 0;
    for (const d of devs) {
      const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
      try {
        db.conn.exec('BEGIN IMMEDIATE');
        try {
          insLast.run(d.agent, d.cvp_id, d.device_key);
          const f = minDay.get(d.agent, d.cvp_id, d.device_key);
          if (f && f.d != null) db.st.upFirstDay.run(d.agent, d.cvp_id, d.device_key, Number(f.d));
          db.conn.exec('COMMIT');
        } catch (e) { try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
      } finally { turnDone(); }
      n++;
      await y();
    }
    await inWriteTurn(db.conn, () => kvSet(db.conn, LASTLINK_BACKFILL_KEY, 'done'));
    return { done: true, devices: n };
  })().catch((e) => { console.warn(`[cvp-db] 마지막 링크 날 백필 실패(다음 조회 때 다시): ${e.message}`); return { done: false, error: true }; })
    .finally(() => { setTimeout(() => { _backfill = null; }, 0); });
  return _backfill;
}
/** 백필이 끝났나(조회 응답이 '기록 정리 중' 을 밝힌다). */
export async function lastLinkBackfilled() {
  const db = await open();
  return !!db && kvGet(db.conn, LASTLINK_BACKFILL_KEY) === 'done';
}
/**
 * 전 장비의 포트별 마지막 링크 날(최신 표 — 포트 수만큼) + 장비별 기록 시작 날.
 * @returns {Promise<{ last: Map<string, number>, first: Map<string, number>, backfilled: boolean, unavailable?: true }>}  키 = agent␀cvp␀key(␀port) · 값 = 그날 시작 epoch ms
 */
const LASTLINK_ALL_MAX = 500_000; const LINKHIST_ALL_MAX = 20_000;
export async function lastLinkAll() {
  const db = await open();
  if (!db) return { last: new Map(), first: new Map(), portFirst: new Map(), backfilled: false, unavailable: true };
  // v3.42(반증 A4-F9 · C5): 행마다 읽고 시간 기준 양보 · 상한을 넘으면 잘림 표지(조용히 자르면 잘린 포트가 '기록 시작 뒤 사용 없음' 거짓 후보가 된다).
  const last = new Map(); const y = createYielder(15); let n = 0; let truncated = false;
  for (const r of db.conn.prepare('SELECT agent, cvp_id, device_key, port, day FROM port_lastlink LIMIT ?').iterate(LASTLINK_ALL_MAX + 1)) {
    if (++n > LASTLINK_ALL_MAX) { truncated = true; break; }
    last.set(`${devKeyOf(r.agent, r.cvp_id, r.device_key)}\u0000${r.port}`, dayStartMs(Number(r.day)));
    await y();
  }
  const fr = db.conn.prepare('SELECT agent, cvp_id, device_key, first_day FROM dev_linkhist LIMIT ?').all(LINKHIST_ALL_MAX + 1);
  if (fr.length > LINKHIST_ALL_MAX) truncated = true;
  const first = new Map(fr.slice(0, LINKHIST_ALL_MAX).map((r) => [devKeyOf(r.agent, r.cvp_id, r.device_key), dayStartMs(Number(r.first_day))]));
  // v3.47(D-5): 포트 처음 본 날 — 마지막 링크 날과 같은 상한 · 양보
  const portFirst = new Map(); n = 0;
  // seed 행(업그레이드 전부터 있던 포트)은 싣지 않는다 — 회수 판정이 장비 기록 시작일(first)로 떨어져 백필 · 모으기를 따라간다
  for (const r of db.conn.prepare('SELECT agent, cvp_id, device_key, port, first_day FROM port_firstseen WHERE seed = 0 LIMIT ?').iterate(LASTLINK_ALL_MAX + 1)) {
    if (++n > LASTLINK_ALL_MAX) { truncated = true; break; }
    portFirst.set(`${devKeyOf(r.agent, r.cvp_id, r.device_key)}\u0000${r.port}`, dayStartMs(Number(r.first_day)));
    await y();
  }
  return { last, first, portFirst, backfilled: kvGet(db.conn, LASTLINK_BACKFILL_KEY) === 'done', ...(truncated ? { truncated: true } : {}) };
}

/** 날 하나씩 묻고 양보하는 공용 루프 — fn(row) 를 행마다 부른다. */
const EACH_DAY_PAGE = 4000;
/** 호출자가 그만두라고 했을 때(stop() === true) 던지는 표지 — 무거운 조회 상한(cvp/heavyGate.js)이 기다리는 요청이 없는 계산을 멈출 때 쓴다. */
const stopErr = () => Object.assign(new Error('조회를 멈췄습니다(기다리는 요청 없음)'), { code: 'HEAVY_ABANDONED' });
async function eachDay(sql, fromDay, toDay, fn, stop = null) {
  const db = await open();
  if (!db) return { unavailable: true };
  /*
   * v3.42(버그 점검 3회차 A4-F3): 날 하나를 rowid 순 **쪽**(EACH_DAY_PAGE 행)으로 읽고 쪽 사이에서만 양보한다 — 커서를 열어 두지 않는다.
   *   2회차의 '커서를 연 채 행마다 양보' 는 벽시계를 32~48% 늘리고, 읽는 동안 적재의 체크포인트가 밀려 WAL 이 4.9 → 23~67MB 로 쌓여 읽기 뒤 첫 COMMIT 이
   *   91~181ms 멈췄다. 그 전의 '날 하나를 한 번에'(.all)는 전 장비 하루치라 조각 하나가 86~184ms 였다(2회차 A4-F1). day 단독 인덱스는 (day, rowid) 순이라 범위 읽기다.
   *   쪽 사이에 같은 표 upsert 가 끼어도 행은 rowid 를 지키므로 두 번 실리지 않는다.
   */
  const q = db.conn.prepare(`${sql.replace(/^SELECT /, 'SELECT rowid AS _rid, ')} AND rowid > ? ORDER BY rowid LIMIT ?`);
  const y = createYielder(15);
  let rows = 0;
  for (let d = fromDay; d <= toDay; d++) {
    let after = 0;
    for (;;) {
      const page = q.all(d, after, EACH_DAY_PAGE);
      for (const r of page) { fn(r, d); rows++; }
      if (page.length < EACH_DAY_PAGE) break;
      after = Number(page[page.length - 1]._rid);
      await y();
      if (stop && stop()) throw stopErr();
    }
    await y();
    if (stop && stop()) throw stopErr();
  }
  return { rows };
}
/**
 * ④ 링크 품질 — 기간(최근 days 일, 오늘 포함)의 포트별 오류 · 드롭 합(일 롤업 — 카운터 차이의 합이라 리셋 구간은 이미 빠졌다) + 읽은 날 수.
 * @returns {Promise<{ map: Map<string, {inErr:number|null,outErr:number|null,inDrop:number|null,outDrop:number|null,errDays:number,days:number}>, unavailable?:true }>}
 */
export async function errWindow({ days = 7, now = Date.now(), stop = null } = {}) {
  const map = new Map();
  const to = dayIndex(now); const from = to - Math.max(1, Math.min(90, Math.floor(days))) + 1;
  const add = (a, k, v) => { const n = numOrNull(v); if (n != null) a[k] = (a[k] ?? 0) + n; };
  const r = await eachDay(`SELECT agent, cvp_id, device_key, port, in_err_sum, out_err_sum, in_err_n, out_err_n, in_drop_sum, out_drop_sum FROM port_daily WHERE day = ? AND samples > 0`, from, to, (row) => {
    const k = `${devKeyOf(row.agent, row.cvp_id, row.device_key)}\u0000${row.port}`;
    let a = map.get(k);
    if (!a) { a = { inErr: null, outErr: null, inDrop: null, outDrop: null, errDays: 0, days: 0 }; map.set(k, a); }
    a.days++;
    if (Number(row.in_err_n) > 0 || Number(row.out_err_n) > 0) a.errDays++;
    if (Number(row.in_err_n) > 0) add(a, 'inErr', row.in_err_sum);
    if (Number(row.out_err_n) > 0) add(a, 'outErr', row.out_err_sum);
    add(a, 'inDrop', row.in_drop_sum); add(a, 'outDrop', row.out_drop_sum);
  }, stop);
  return { map, from: dayStartMs(from), ...(r.unavailable ? { unavailable: true } : {}) };
}
/** ⑩ 플랩 — 기간의 포트별 '링크 내려감' 횟수 합 + 그날별 값(최근 14일 막대용). */
export async function flapWindow({ days = 7, now = Date.now(), stop = null } = {}) {
  const map = new Map();
  const to = dayIndex(now); const from = to - Math.max(1, Math.min(90, Math.floor(days))) + 1;
  const r = await eachDay('SELECT agent, cvp_id, device_key, port, downs FROM port_flap_daily WHERE day = ?', from, to, (row, d) => {
    const k = `${devKeyOf(row.agent, row.cvp_id, row.device_key)}\u0000${row.port}`;
    let a = map.get(k);
    if (!a) { a = { downs: 0, byDay: [] }; map.set(k, a); }
    a.downs += Number(row.downs) || 0;
    a.byDay.push([dayStartMs(d), Number(row.downs) || 0]);
  }, stop);
  // 플랩 기록이 언제부터 있나(장비별이 아니라 전체 — 기록 시작 전은 0 이 아니라 '기록 없음').
  const db = await open();
  const first = db ? db.conn.prepare('SELECT MIN(day) AS d FROM port_flap_daily').get()?.d : null;
  const firstDev = db ? db.conn.prepare('SELECT MIN(day) AS d FROM dev_port_daily').get()?.d : null;
  return { map, from: dayStartMs(from), recordSince: firstDev != null ? dayStartMs(Number(firstDev)) : null, firstFlap: first != null ? dayStartMs(Number(first)) : null,
    ...(r.unavailable ? { unavailable: true } : {}) };
}
/** ⑨ 장비별 포트 수 일 기록(기간) — 키 → [[dayMs, total, usedMax]] (날 오름차순). */
export async function devPortSeries({ days = 180, now = Date.now(), stop = null } = {}) {
  const map = new Map();
  const to = dayIndex(now); const from = to - Math.max(1, Math.min(730, Math.floor(days))) + 1;
  const r = await eachDay('SELECT agent, cvp_id, device_key, total, used_max FROM dev_port_daily WHERE day = ?', from, to, (row, d) => {
    const k = devKeyOf(row.agent, row.cvp_id, row.device_key);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push([dayStartMs(d), Number(row.total), Number(row.used_max)]);
  }, stop);
  return { map, ...(r.unavailable ? { unavailable: true } : {}) };
}
/** ⑮ 트랜시버 일 최저 광량(기간) — 키(agent␀cvp␀key␀intf) → [[dayMs, rxMin, txMin]] (날 오름차순). */
export async function xcvrSeries({ days = 90, now = Date.now(), keep = null, stop = null } = {}) {
  const map = new Map();
  const to = dayIndex(now); const from = to - Math.max(1, Math.min(730, Math.floor(days))) + 1;
  // v3.42(2회차 A4-F2): 범위 밖 장비는 담지 않고(keep — 장비 id 판정) · 점은 [일, Rx] 두 칸만(Tx 는 쓰는 곳이 없다) — 요청 한 건 힙 +295MB 였다.
  const r = await eachDay('SELECT agent, cvp_id, device_key, intf, rx_min FROM xcvr_daily WHERE day = ?', from, to, (row, d) => {
    const dk = devKeyOf(row.agent, row.cvp_id, row.device_key);
    if (keep && !keep(dk)) return;
    const k = `${dk}\u0000${row.intf}`;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push([dayStartMs(d), row.rx_min ?? null]);
  }, stop);
  return { map, ...(r.unavailable ? { unavailable: true } : {}) };
}
/**
 * ⑨ 업링크 포화 — 포트들의 일 최대 사용률(%)(기간). 포트마다 PK 범위 조회 + 양보. 상한 UPLINK_SERIES_MAX 포트.
 * @returns {Promise<{ map: Map<string, Array<[number, number|null]>>, truncated?: true, unavailable?: true }>}  값 = [dayMs, max(in_util_max, out_util_max)]
 */
// v3.42(2회차 A4-F6): 업링크는 양끝에서 세어 500대면 5천 개 가까이 된다 — 2,000 에서 6,000 으로(포트마다 PK 조회 + 양보 · 5천 포트 1~2초 추정).
export const UPLINK_SERIES_MAX = 6000;
export async function utilMaxSeries(ports = [], { days = 180, now = Date.now(), stop = null } = {}) {
  const map = new Map();
  const db = await open();
  if (!db) return { map, unavailable: true };
  const to = dayIndex(now); const from = to - Math.max(1, Math.min(730, Math.floor(days))) + 1;
  const q = db.conn.prepare('SELECT day, in_util_max, out_util_max FROM port_daily WHERE agent=? AND cvp_id=? AND device_key=? AND port=? AND day >= ? AND day <= ? ORDER BY day');
  const y = createYielder(15);
  const list = Array.isArray(ports) ? ports : [];
  for (const p of list.slice(0, UPLINK_SERIES_MAX)) {
    const pts = [];
    for (const r of q.all(String(p.agent ?? ''), String(p.cvpId), String(p.key), String(p.port), from, to)) {
      const a = numOrNull(r.in_util_max); const b = numOrNull(r.out_util_max);
      pts.push([dayStartMs(Number(r.day)), a == null && b == null ? null : Math.max(a ?? -Infinity, b ?? -Infinity)]);
    }
    map.set(`${devKeyOf(p.agent ?? '', p.cvpId, p.key)}\u0000${p.port}`, pts);
    await y();
    if (stop && stop()) throw stopErr();
  }
  return { map, ...(list.length > UPLINK_SERIES_MAX ? { truncated: true } : {}) };
}
/** ⑥ ⑦ 토폴로지 — 전 장비 LLDP 행 + 장비별 읽음 상태(메타는 장비 수만큼). */
export const LLDP_ALL_MAX = 200_000;
export async function lldpAll({ stop = null } = {}) {
  const db = await open();
  if (!db) return { rows: [], meta: new Map(), unavailable: true };
  // v3.42(반증 C5 · 2회차 A2-F5): 장비마다 한 번에 읽고(.all) 장비 사이에서만 양보한다 — 커서를 연 채 양보하면 그 사이 saveL2 가 이웃을 바꿨을 때
  //   옛 행 + 새 행이 함께 읽혀(50 → 100행) 스냅샷 비교가 거짓 'LLDP 바뀜' 을 냈다. 한 장비의 목록은 늘 한 시점이다.
  const rows = []; const y = createYielder(15);
  const devQ = db.conn.prepare('SELECT agent, cvp_id, device_key, port, sys_name, sys_lc, sys_short, port_id, port_desc FROM l2_lldp WHERE agent=? AND cvp_id=? AND device_key=?');
  for (const d of db.conn.prepare('SELECT DISTINCT agent, cvp_id, device_key FROM l2_lldp').all()) {
    for (const r of devQ.all(d.agent, d.cvp_id, d.device_key)) rows.push(r);
    if (rows.length > LLDP_ALL_MAX) break;
    await y();
    if (stop && stop()) throw stopErr();
  }
  const meta = new Map(db.conn.prepare('SELECT agent, cvp_id, device_key, lldp_at, lldp_fail_at FROM l2_meta LIMIT 20000').all()
    .map((m) => [devKeyOf(m.agent, m.cvp_id, m.device_key), { at: m.lldp_at == null ? null : Number(m.lldp_at), failing: m.lldp_fail_at != null && (m.lldp_at == null || Number(m.lldp_fail_at) > Number(m.lldp_at)) }]));
  return {
    rows: rows.slice(0, LLDP_ALL_MAX).map((r) => ({ agent: r.agent, cvpId: r.cvp_id, key: r.device_key, port: r.port, sysName: r.sys_name || '', sysLc: r.sys_lc || '', sysShort: r.sys_short || '', portId: r.port_id || '', portDesc: r.port_desc || '' })),
    meta, ...(rows.length > LLDP_ALL_MAX ? { truncated: true } : {}),
  };
}

/**
 * 네트워크 기능 일 기록을 한꺼번에 넣는다(지금은 **데모 시드만** 쓴다 — mock/demo/cvp.js demoNetHistory). 날(day)은 dayIndex 정수.
 *   devPort [cvp,key,day,total,used] · xcvr [cvp,key,intf,day,rx,tx] · flap [cvp,key,port,day,downs] · lastLink [cvp,key,port,day] · firstDay [cvp,key,day]
 *   · util [cvp,key,port,day,maxUtil%] (port_daily 에 없는 날만 — INSERT OR IGNORE). 2,000행마다 트랜잭션 · COMMIT 뒤 양보.
 */
export async function importNetHistory(agent, { devPort = [], xcvr = [], flap = [], lastLink = [], firstDay = [], util = [], portFirst = [] } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  const { conn, st } = db;
  const qFlap = conn.prepare('INSERT INTO port_flap_daily (agent,cvp_id,device_key,port,day,downs) VALUES (?,?,?,?,?,?) ON CONFLICT(agent,cvp_id,device_key,port,day) DO UPDATE SET downs=excluded.downs');
  const qUtil = conn.prepare('INSERT OR IGNORE INTO port_daily (agent,cvp_id,device_key,port,day,samples,in_util_sum,in_util_n,in_util_max,out_util_sum,out_util_n,out_util_max) VALUES (?,?,?,?,?,1,?,1,?,?,1,?)');
  const jobs = [
    ...devPort.map((r) => () => st.upDevPort.run(agent, r[0], r[1], r[2], r[3], r[4], r[4])),
    ...xcvr.map((r) => () => st.upXcvrDay.run(agent, r[0], r[1], r[2], r[3], r[4] ?? null, r[5] ?? null)),
    ...flap.map((r) => () => qFlap.run(agent, r[0], r[1], r[2], r[3], r[4])),
    ...lastLink.map((r) => () => st.upLastLink.run(agent, r[0], r[1], r[2], r[3])),
    ...firstDay.map((r) => () => st.upFirstDay.run(agent, r[0], r[1], r[2])),
    // v3.47(D-5 · 5회차 A2-F2): 포트 처음 본 날 [cvpId, key, port, day, seed] — 겹치면 이른 날 · seed 는 하나라도 1 이면 1(데모 시드 · 시험)
    ...portFirst.map((r) => () => st.upPortFirst.run(agent, r[0], r[1], r[2], r[3], r[4] ? 1 : 0)),
    ...util.map((r) => () => qUtil.run(agent, r[0], r[1], r[2], r[3], r[4], r[4], r[4] * 0.6, r[4] * 0.6)),
  ];
  for (let i = 0; i < jobs.length; i += 2000) {
    const turnDone = await walWriteTurn(conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
    try {
      conn.exec('BEGIN IMMEDIATE');
      try { for (const j of jobs.slice(i, i + 2000)) j(); conn.exec('COMMIT'); } catch (e) { try { conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
    } finally { turnDone(); }
    await yieldTurn();
  }
  return { rows: jobs.length };
}

/* ── ⑬ 작업 전후 비교 스냅샷 ── 중앙 DB 의 최신값을 복사한다(장비 · 엣지 왕복 0). 장비마다 gzip JSON 한 행. 개수 · 보존일 상한. */
export const SNAP_MAX = 30;
export const SNAP_RETENTION_DAYS = 180;
export const SNAP_DEV_MAX = 5000;
const SNAP_TXN_DEVICES = 50;
/**
 * 스냅샷 저장. bodies: [{ agent, cvpId, key, body:object }] — 장비 SNAP_TXN_DEVICES 대씩 트랜잭션 · COMMIT 뒤 양보. 끝나면 done=1 · 오래된 것 정리.
 * @returns {Promise<{ id:number, devices:number, bytes:number } | { unavailable:true }>}
 */
export async function createSnap({ by = '', label = '', cvpId = null, bodies = [], now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { unavailable: true };
  const list = (Array.isArray(bodies) ? bodies : []).slice(0, SNAP_DEV_MAX);
  const id = Number(await inWriteTurn(db.conn, () => db.conn.prepare('INSERT INTO cvp_snap (at, by_user, label, cvp_id, n_dev, bytes, done) VALUES (?,?,?,?,0,0,0)')
    .run(now, capStr(by, 64), capStr(label, 120), cvpId == null ? null : capStr(cvpId, 128)).lastInsertRowid));
  const ins = db.conn.prepare('INSERT OR REPLACE INTO cvp_snap_dev (snap_id, agent, cvp_id, device_key, body) VALUES (?,?,?,?,?)');
  let bytes = 0; let n = 0;
  try {
    for (let i = 0; i < list.length; i += SNAP_TXN_DEVICES) {
      const part = list.slice(i, i + SNAP_TXN_DEVICES).map((b) => ({ ...b, z: zlib.gzipSync(Buffer.from(JSON.stringify(b.body))) }));
      const turnDone = await walWriteTurn(db.conn);   // v3.80 3차: 쓰기 차례(체크포인트 · WAL 다시 시작은 워커 — util/walCheckpointer.js)
      try {
        db.conn.exec('BEGIN IMMEDIATE');
        try {
          for (const b of part) { ins.run(id, String(b.agent ?? ''), String(b.cvpId), String(b.key), b.z); bytes += b.z.length; n++; }
          db.conn.exec('COMMIT');
        } catch (e) { try { db.conn.exec('ROLLBACK'); } catch { /* */ } throw e; }
      } finally { turnDone(); }
      await yieldTurn();
    }
    // v3.42(A3-F4 · A4-F7): 저장 중에 지워졌으면(머리 행 없음) 성공으로 돌려주지 않는다 — 감사 로그 '저장' 과 실제가 어긋났다.
    //   deleteSnap 은 먼저 done=2(지우는 중)로 표시한다 — 장비 행을 조각으로 지우는 동안 여기 UPDATE 가 끼어들어 성공으로 끝나던 틈을 막는다.
    const ch = Number(await inWriteTurn(db.conn, () => db.conn.prepare('UPDATE cvp_snap SET n_dev=?, bytes=?, done=1 WHERE id=? AND done=0').run(n, bytes, id).changes));
    if (ch !== 1) { const e = new Error('저장 중에 스냅샷이 지워졌습니다'); e.code = 'SNAP_GONE'; throw e; }
  } catch (e) {
    // 반쪽 스냅샷은 남기지 않는다(비교가 '사라진 장비' 를 지어내지 않게).
    await deleteSnap(id).catch(() => {});
    throw e;
  }
  await pruneSnaps({ now }).catch((e) => console.warn(`[cvp-db] 스냅샷 정리 실패: ${e.message}`));
  return { id, devices: n, bytes };
}
/** 스냅샷 목록(최근 순). 끝나지 않은 것(done=0 — 저장 중 · 중단)은 표시만 한다. */
export async function listSnaps() {
  const db = await open();
  if (!db) return { rows: [], unavailable: true };
  return { rows: db.conn.prepare('SELECT id, at, by_user, label, cvp_id, n_dev, bytes, done FROM cvp_snap ORDER BY id DESC LIMIT ?').all(SNAP_MAX + 20)
    .map((r) => ({ id: Number(r.id), at: Number(r.at), by: r.by_user || '', label: r.label || '', cvpId: r.cvp_id ?? null, devices: Number(r.n_dev), bytes: Number(r.bytes), done: r.done === 1 })) };
}
/** 스냅샷 하나의 장비 본문들 — Map(agent␀cvp␀key → body). 없으면 null. 장비마다 풀고 양보. */
export async function readSnap(id) {
  const db = await open();
  if (!db) return { unavailable: true };
  const head = db.conn.prepare('SELECT id, at, by_user, label, cvp_id, n_dev, done FROM cvp_snap WHERE id=?').get(Number(id));
  if (!head || head.done !== 1) return null;
  const out = new Map(); const broken = new Set();
  const y = createYielder(15);
  for (const r of db.conn.prepare('SELECT agent, cvp_id, device_key, body FROM cvp_snap_dev WHERE snap_id=?').iterate(Number(id))) {
    // v3.42(A2-F7): 깨진 행은 건너뛰지 않고 '비교 못 함' 목록에 넣는다(예전에는 반대쪽에 '새로 생김' 으로 지어졌다).
    try { out.set(devKeyOf(r.agent, r.cvp_id, r.device_key), JSON.parse(zlib.gunzipSync(Buffer.from(r.body)).toString('utf8'))); } catch { broken.add(devKeyOf(r.agent, r.cvp_id, r.device_key)); }
    await y();
  }
  // v3.42(A4-F7): 읽는 동안 지워졌으면 일부만 읽은 것이다 — 비교에 쓰지 않는다.
  const still = db.conn.prepare('SELECT done FROM cvp_snap WHERE id=?').get(Number(id));
  if (!still || still.done !== 1) return null;
  return { broken, head: { id: Number(head.id), at: Number(head.at), by: head.by_user || '', label: head.label || '', cvpId: head.cvp_id ?? null, devices: Number(head.n_dev) }, devices: out };
}
export async function deleteSnap(id) {
  const db = await open();
  if (!db) return { deleted: 0, unavailable: true };
  // v3.42(반증 C16): 머리 행을 먼저 '지우는 중'(done=2)으로 — 조각 삭제 사이에 저장(createSnap)이 끝나거나 비교(readSnap)가 읽어도 성공 · 일부로 쓰지 않게.
  //   3회차 A2-F8: 지운 것으로 답하는 기준은 **시작할 때 머리 행이 있었는가**(조각 삭제 사이에 다른 정리가 마지막 행을 먼저 지워도 지운 것이다).
  const had = Number(await inWriteTurn(db.conn, () => db.conn.prepare('UPDATE cvp_snap SET done=2 WHERE id=?').run(Number(id)).changes)) > 0;
  await chunkedDelete(db.conn.prepare('DELETE FROM cvp_snap_dev WHERE rowid IN (SELECT rowid FROM cvp_snap_dev WHERE snap_id = ? LIMIT ?)'), [Number(id)], { chunk: PRUNE_CHUNK, turn: () => walWriteTurn(db.conn) });
  await inWriteTurn(db.conn, () => db.conn.prepare('DELETE FROM cvp_snap WHERE id=?').run(Number(id)));
  return { deleted: had ? 1 : 0 };
}
/** 개수(SNAP_MAX) · 보존일(SNAP_RETENTION_DAYS) 밖 스냅샷과, 1시간 넘게 끝나지 않은 것을 지운다. */
export async function pruneSnaps({ now = Date.now() } = {}) {
  const db = await open();
  if (!db) return { deleted: 0 };
  const all = db.conn.prepare('SELECT id, at, done FROM cvp_snap ORDER BY id DESC').all();
  const cut = now - SNAP_RETENTION_DAYS * DAY_MS;
  let kept = 0; let deleted = 0;
  for (const r of all) {
    const stale = r.done !== 1 ? now - Number(r.at) > 3_600_000 : (Number(r.at) < cut || kept >= SNAP_MAX);
    if (r.done === 1 && !stale) kept++;
    if (stale) { await deleteSnap(r.id); deleted++; }
  }
  return { deleted };
}

/**
 * v3.42(버그 점검 1회차 A3-F3 · A4-F1 · A2-F2): 새 화면 라우트의 포트 행 — 장비마다 PK 범위로 읽고 시간 기준 양보.
 *   예전에는 port_latest 전량(23열 + 장비 표 JOIN, 상한 20만 행)을 한 번의 동기 .all() 로 읽어 500대 규모에서 요청마다 250~360ms 이벤트 루프가 멈췄다.
 *   **포트 목록을 못 읽은 장비(portsRead=false)의 옛 행은 싣지 않는다** — 형제 경로(listDeviceRows · /portmap/summary)와 같은 판정. 몇 대인지 따로 센다.
 * @param {Array<{agent,cvpId,key,hostname,portsRead}>} devices
 * @returns {Promise<{ rows:Array, unread:number, truncated?:true, unavailable?:true }>}
 */
export async function portRowsOf(devices = [], { limit = 200_000 } = {}) {
  const db = await open();
  if (!db) return { rows: [], unread: 0, unavailable: true };
  // v3.88(통신 경로 점검 — 점검 A R3-2): ts = 그 포트 행을 마지막으로 적은 때 — 링크 상태(oper)를 '지금' 으로 믿을지 읽는 쪽이 가른다
  const q = db.conn.prepare('SELECT port, descr, speed_bps, oper, admin, lag, vlan, mtu, duplex, ts FROM port_latest WHERE agent=? AND cvp_id=? AND device_key=?');
  const y = createYielder(15);
  const rows = []; let unread = 0; let truncated = false;
  for (const d of Array.isArray(devices) ? devices : []) {
    if (d.portsRead === false) { unread++; continue; }
    for (const r of q.all(String(d.agent ?? ''), String(d.cvpId), String(d.key))) {
      if (rows.length >= limit) { truncated = true; break; }
      rows.push({ agent: d.agent, cvpId: d.cvpId, key: d.key, hostname: d.hostname || d.key, port: r.port, oper: r.oper || 'unknown', admin: r.admin || 'unknown',
        speedBps: r.speed_bps ?? null, desc: r.descr == null ? null : r.descr, lag: r.lag ?? null, vlan: r.vlan ?? null, mtu: r.mtu ?? null, duplex: r.duplex ?? null, ts: r.ts == null ? null : Number(r.ts) });
    }
    if (truncated) break;
    await y();
  }
  return { rows, unread, ...(truncated ? { truncated: true } : {}) };
}
