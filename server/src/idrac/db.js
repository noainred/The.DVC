/**
 * Time-series storage for iDRAC power samples.
 *
 * Primary backend is Node 22's built-in SQLite (node:sqlite) — zero external
 * dependencies, ideal for the air-gapped Rocky 9 deployment. It requires the
 * --experimental-sqlite flag (set via NODE_OPTIONS in the systemd unit). When
 * the flag/module is unavailable we transparently fall back to an append-only
 * NDJSON file so the feature still works (with reduced query efficiency).
 */

import { withHistoryLinks } from './historyLinks.js';
import fs from 'node:fs';
import { atomicWriteFileSync } from '../util/atomicWrite.js';   // v2.741(LEFT-13): NDJSON 폴백 재기록은 tmp → rename
import { shouldStore, policyFromEnv } from '../metrics/deadband.js';
import { stepBuckets, STEP_SLACK_MS } from '../metrics/db.js'; // v2.660: 기간 조회 step 채움(순수 함수)   // v2.451: 변화분만 저장
import path from 'node:path';
import { config } from '../config.js';
import { chunkedDelete } from '../util/chunkedPrune.js';
import { createYielder } from '../util/timeSlice.js';   // v2.731(A6-03): 서버 표 전력 요약 — 서버 사이 시간 기준 양보
import { openSqlite, retryOnLock } from '../util/sqliteOpen.js';   // v2.599 DB2599-02: 첫 open 잠금 → 기다렸다 재시도(NDJSON 폴백 래치 금지)
import { walWriteTurn } from '../util/walCheckpointer.js';   // v3.80 2차: 쓰기 차례(워커가 WAL 을 다시 시작하는 동안 비동기로 기다린다)
import { envPositive } from '../util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)
import { yieldTurn } from '../util/timeSlice.js';

const DB_PATH = config.idrac.dbPath;
const deadbandPolicy = policyFromEnv();

let impl = null; // chosen backend

function initSqlite() {
  // node:sqlite import throws if the experimental flag is missing — caught below.
  // eslint-disable-next-line import/no-unresolved
  return import('node:sqlite').then(({ DatabaseSync }) => {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const db = openSqlite(new DatabaseSync(DB_PATH), { walWorker: true });   // busy_timeout 먼저 · 잠금이면 닫고 던진다 · v3.80 체크포인트는 워커 스레드(util/walCheckpointer.js)
    // WAL + synchronous=NORMAL: 커밋당 fsync 2회(DELETE 저널) → 배치화(단건 insert 5ms→0.01ms 실측).
    // busy_timeout: 동시 접근 시 즉시 SQLITE_BUSY 실패 대신 대기.
    db.exec(`
      CREATE TABLE IF NOT EXISTS power_samples (
        server_id TEXT NOT NULL,
        watts INTEGER NOT NULL,
        ts INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_power_server_ts ON power_samples (server_id, ts);
      CREATE INDEX IF NOT EXISTS idx_power_ts ON power_samples (ts);
      -- 시간당 롤업(전력 대시보드 집계 가속): 원시 power_samples 24h 스캔(90일 수렴 시 수억 행,
      -- 캐시 미스 첫 요청이 초 단위 블로킹) 대신, (server_id, 시간버킷)별 합/개수/최대/최소/최근ts를
      -- 증분 유지해 24h 통계를 ~24행 스캔으로 계산한다. 원시 테이블은 상세 차트(history)용으로 유지.
      CREATE TABLE IF NOT EXISTS power_hourly (
        server_id TEXT NOT NULL,
        hb INTEGER NOT NULL,        -- floor(ts / 3600000) 시간 버킷
        sumw INTEGER NOT NULL,
        cnt INTEGER NOT NULL,
        maxw INTEGER NOT NULL,
        minw INTEGER NOT NULL,
        last_ts INTEGER NOT NULL,
        PRIMARY KEY (server_id, hb)
      );
      CREATE INDEX IF NOT EXISTS idx_power_hourly_hb ON power_hourly (hb);
    `);
    // 구버전 DB(원시 샘플만 있고 롤업이 비어 있음) 최초 마이그레이션: 기존 원시 데이터를 1회 백필.
    // (풀스캔 1회 — 신규 설치는 원시가 비어 즉시 통과, 기존 설치는 기동 시 1회만 수행.)
    try {
      // v2.675: '비었는가' 는 EXISTS 로(첫 행에서 멈춘다). 예전 COUNT(*) 는 기동마다 롤업 전부(운영 90일 × 서버 1천 ≈ 216만 행)를 셌다.
      const hh = db.prepare('SELECT EXISTS(SELECT 1 FROM power_hourly) AS has').get();
      if (!hh.has) {
        const ps = db.prepare('SELECT EXISTS(SELECT 1 FROM power_samples) AS has').get();
        if (ps.has) {
          db.exec(`INSERT INTO power_hourly (server_id, hb, sumw, cnt, maxw, minw, last_ts)
            SELECT server_id, CAST(ts / 3600000 AS INTEGER) AS hb, SUM(watts), COUNT(*), MAX(watts), MIN(watts), MAX(ts)
            FROM power_samples GROUP BY server_id, hb`);
          console.log('[idrac] power_hourly 롤업 백필 완료(구버전 원시 데이터 → 시간당 집계).');
        }
      }
    } catch (e) { console.warn('[idrac] power_hourly 백필 실패(무시, 이후 증분으로 채워짐):', e.message); }
    try { fs.chmodSync(DB_PATH, 0o600); } catch { /* best effort */ }
    const insertStmt = db.prepare('INSERT INTO power_samples (server_id, watts, ts) VALUES (?, ?, ?)');
    const latestStmt = db.prepare('SELECT watts, ts FROM power_samples WHERE server_id = ? ORDER BY ts DESC LIMIT 1');
    // v2.675(운영 멈춤 후보 — 합성 2,160만 행 실측): 서버별 최신값 시드는 **인덱스를 건너뛰며** 서버를 찾는다(loose index scan).
    //   예전 `JOIN (SELECT server_id, MAX(ts) … GROUP BY server_id)` 는 power_samples 전부를 훑어 1.6초(운영 29GB 면 수십 초 추정)
    //   동안 기동 직후 포탈을 멈췄다(withLatestCache 가 첫 getDb() 에서 부른다). 이 형태는 서버 수 × 인덱스 탐색 2회라 6ms 다.
    //   ⚠ GROUP BY + MAX 로 되돌리지 말 것 — 행 수에 비례한다.
    const latestAllStmt = db.prepare(`WITH RECURSIVE ks(k) AS (
        SELECT (SELECT MIN(server_id) FROM power_samples)
        UNION ALL
        SELECT (SELECT MIN(server_id) FROM power_samples WHERE server_id > ks.k) FROM ks WHERE ks.k IS NOT NULL)
      SELECT ks.k AS server_id,
        (SELECT watts FROM power_samples WHERE server_id = ks.k ORDER BY ts DESC LIMIT 1) AS watts,
        (SELECT MAX(ts) FROM power_samples WHERE server_id = ks.k) AS ts
      FROM ks WHERE ks.k IS NOT NULL`);
    // 최신 limit개를 뽑아야 한다(ASC+LIMIT은 '가장 오래된' limit개를 반환해 최근 데이터가 잘림
    // — 60s 폴×24h=1440 > limit 1000이면 최근 ~7h가 차트에서 사라짐). DESC로 최신 limit개를
    // 선택한 뒤 오름차순으로 되돌려 NDJSON 폴백(slice(-limit))과 순서·의미를 일치시킨다.
    const historyStmt = db.prepare('SELECT ts, watts FROM power_samples WHERE server_id = ? AND ts >= ? ORDER BY ts DESC LIMIT ?');
    // v2.660: iDRAC 통합 추이 — [start, end) 버킷 평균. 1시간 정배수면 롤업, 그 외 원본. CAST 는 node:sqlite 가 JS 수를
    //   REAL 로 바인딩하기 때문이다(v2.598 DB2598-01 — 없으면 버킷이 나뉘지 않는다).
    const rangeRawStmt = db.prepare('SELECT ts, watts FROM power_samples WHERE server_id = ? AND ts >= ? AND ts < ? ORDER BY ts');
    // v2.687: 한 서버의 시간별 평균·최대·최소(서버 표 '변화 시각' 목록 — 시간당 롤업 그대로, 인덱스 (server_id, hb) 범위).
    const hourlyStatsStmt = db.prepare('SELECT hb, sumw, cnt, maxw, minw FROM power_hourly WHERE server_id = ? AND hb >= ? AND hb < ? ORDER BY hb');
    const rangeHourlyStmt = db.prepare('SELECT CAST(hb / ? AS INTEGER) AS bk, SUM(sumw) AS s, SUM(cnt) AS n FROM power_hourly WHERE server_id = ? AND hb >= ? AND hb < ? GROUP BY bk ORDER BY bk');
    // 청크 DELETE (v2.453) — metrics/db.js 와 같은 이유. idrac-power.db 도 운영 실측 26.9GB 라
    // 한 방 DELETE 는 이벤트 루프를 수 분 멈춘다. rowid 서브쿼리 + LIMIT 으로 끊는다.
    const pruneStmt = db.prepare('DELETE FROM power_samples WHERE rowid IN (SELECT rowid FROM power_samples WHERE ts < ? LIMIT ?)');
    // 집계(전력 대시보드): 서버별 24h 피크/평균/최소/마지막 + 시간버킷 평균 — SQL GROUP BY로 효율 계산.
    // 비-시간 버킷(예외적)만 원시 테이블에서 계산 — 현재 대시보드는 항상 1시간 버킷이라 롤업 사용.
    const bucketStmt = db.prepare('SELECT server_id, CAST(ts / ? AS INTEGER) AS bk, AVG(watts) AS avgw FROM power_samples WHERE ts >= ? GROUP BY server_id, bk');
    // v2.605(DB2605-02): DISTINCT 는 (server_id, ts) 인덱스를 끝까지 훑는다(행 수 비례). 다음 server_id 로 건너뛰는
    //   skip-scan(서버 수 × log n)으로 같은 목록을 얻는다.
    const firstIdStmt = db.prepare('SELECT server_id AS id FROM power_samples ORDER BY server_id LIMIT 1');
    const nextIdStmt = db.prepare('SELECT server_id AS id FROM power_samples WHERE server_id > ? ORDER BY server_id LIMIT 1');
    // v2.605(DB2605-02): 서버 단위 삭제도 청크로 끊는다(prune 과 같은 이유 — 한 방 DELETE 는 이벤트 루프를 멈춘다).
    const delChunkStmt = db.prepare('DELETE FROM power_samples WHERE rowid IN (SELECT rowid FROM power_samples WHERE server_id = ? LIMIT ?)');
    // ── 시간당 롤업 문장 ──
    const HOUR_MS = 3_600_000;
    // 증분 upsert: 같은 (server_id, 시간버킷)이면 합/개수 누적, 최대/최소/최근ts 갱신.
    const rollupStmt = db.prepare(`
      INSERT INTO power_hourly (server_id, hb, sumw, cnt, maxw, minw, last_ts)
      VALUES (?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT(server_id, hb) DO UPDATE SET
        sumw = sumw + excluded.sumw,
        cnt = cnt + 1,
        maxw = CASE WHEN excluded.maxw > maxw THEN excluded.maxw ELSE maxw END,
        minw = CASE WHEN excluded.minw < minw THEN excluded.minw ELSE minw END,
        last_ts = CASE WHEN excluded.last_ts > last_ts THEN excluded.last_ts ELSE last_ts END`);
    const rollupOne = (serverId, watts, ts) => rollupStmt.run(serverId, Math.floor(ts / HOUR_MS), watts, watts, watts, ts);
    // 24h 통계를 시간당 롤업에서 계산: peak=MAX(maxw), min=MIN(minw), avg=SUM(sumw)/SUM(cnt), last=MAX(last_ts).
    const statsHourlyStmt = db.prepare('SELECT server_id, MAX(maxw) AS peak, MIN(minw) AS minw, SUM(sumw) AS sumw, SUM(cnt) AS cnt, MAX(last_ts) AS last FROM power_hourly WHERE hb >= ? GROUP BY server_id');
    // v2.731(A6-03): 위 문장은 `GROUP BY server_id` 때문에 플래너가 PK(server_id, hb)를 골라 **보존기간 전부**를 훑는다
    //   (1,000대 × 90일 = 216만 행 합성: 24시간 창 130ms · 30일 1.2초 동기 — iDRAC 통합 추이 '서버 표' 의 전력 요약).
    //   요청 경로는 서버를 인덱스로 건너뛰며 찾고(loose index scan) 서버마다 PK 범위(server_id=? AND hb>=?)만 읽는다 —
    //   읽는 행 = 창 안의 행뿐이고 서버 사이에 양보할 수 있다(statsSinceAsync). 결과는 statsSince 와 같다(테스트 대조).
    const hourlyIdsStmt = db.prepare(`WITH RECURSIVE ks(k) AS (
        SELECT (SELECT MIN(server_id) FROM power_hourly)
        UNION ALL
        SELECT (SELECT MIN(server_id) FROM power_hourly WHERE server_id > ks.k) FROM ks WHERE ks.k IS NOT NULL)
      SELECT ks.k AS server_id FROM ks WHERE ks.k IS NOT NULL`);
    const statsHourlyOneStmt = db.prepare('SELECT MAX(maxw) AS peak, MIN(minw) AS minw, SUM(sumw) AS sumw, SUM(cnt) AS cnt, MAX(last_ts) AS last FROM power_hourly WHERE server_id = ? AND hb >= ?');
    const statsUntilStmt = db.prepare('SELECT MAX(maxw) AS peak, MIN(minw) AS minw, SUM(sumw) AS sumw, SUM(cnt) AS cnt, MAX(last_ts) AS last FROM power_hourly WHERE server_id = ? AND hb >= ? AND hb <= ?');
    const bucketsHourlyStmt = db.prepare('SELECT server_id, hb, sumw, cnt FROM power_hourly WHERE hb >= ?');
    // v2.670: 함대 전력 추이(경영 보기 Overview 스파크라인) — **지정한 시간(hb)들만** 인덱스로 읽어 시간마다 서버별 평균의 합을 낸다.
    //   창 전체를 서버별로 묶으면 90일 × 서버 1천 대 = 216만 행을 훑어 실측 3.7초 동기 정지였다(v2.670 측정). 칸마다 대표 시간
    //   몇 개만 읽으면 결과가 칸 수 × 표본 수 행이다(호출부 overview/trend.js sampleHours).
    const pruneHourlyStmt = db.prepare('DELETE FROM power_hourly WHERE rowid IN (SELECT rowid FROM power_hourly WHERE hb < ? LIMIT ?)');
    const delOneHourlyStmt = db.prepare('DELETE FROM power_hourly WHERE server_id = ?');
    // v2.599 DB2599-01: 롤업의 서버별 마지막 관측 시각 — dead-band 로 원시 저장을 건너뛴 표본도 롤업에는 들어가므로
    // power_samples 의 MAX(ts) 보다 늦을 수 있다. 기동 시드(withLatestCache)가 이 값을 함께 봐야 재시작 직후
    // 엣지가 같은 ts 로 다시 주는 표본(puller 의 sTs <= prevTs 중복 검사)을 걸러낸다. 최근 구간만 본다(기동 1회).
    const lastTsHourlyStmt = db.prepare('SELECT server_id, MAX(last_ts) AS ts FROM power_hourly WHERE hb >= ? GROUP BY server_id');
    // dead-band 상태(v2.451): serverId -> 마지막으로 **원본에 저장한** 샘플. 메모리 전용이라
    // 재시작하면 서버당 1행이 한 번 더 저장될 뿐이다. 크기는 등록 서버 수로 유계.
    const lastKeptW = new Map();
    let _skippedW = 0;
    // 다수 샘플을 한 트랜잭션으로 적재(매 폴 590+ 호스트 기록이 이벤트 루프를 막지 않게).
    // 원시 + 시간당 롤업을 같은 트랜잭션에서 갱신해 항상 정합(원시와 집계가 어긋나지 않음).
    const insertMany = (samples) => {
        if (!samples || !samples.length) return 0;
        // v2.451 — **변화분만 원본에 저장**(dead-band, metrics/deadband.js 와 같은 규약).
        // 유휴 서버의 소비전력은 몇 W 안에서만 진동하는데 매 폴마다 전량 적재돼
        // idrac-power.db 가 26.9GB 까지 자랐다(운영 실측).
        // 시간당 롤업(power_hourly)은 **생략분까지 전부** 갱신하므로 대시보드의 24h 피크·평균·
        // 최소는 정확히 유지된다(집계는 롤업에서 계산한다 — statsHourlyStmt 참조).
        db.exec('BEGIN IMMEDIATE');   // v3.82: 차례 없이 여는 동기 적재 — IMMEDIATE(util/walCheckpointer.js 머리 ⚠ 늦춘 BEGIN 의 snapshot busy)
        try {
          for (const s of samples) {
            const prev = lastKeptW.get(s.serverId) || null;
            if (shouldStore(prev, { v: s.watts, ts: s.ts }, deadbandPolicy.power)) {
              insertStmt.run(s.serverId, s.watts, s.ts);
              lastKeptW.set(s.serverId, { v: s.watts, ts: s.ts });
            } else { _skippedW++; }
            rollupOne(s.serverId, s.watts, s.ts);   // 롤업은 전량
          }
          db.exec('COMMIT');
        } catch (e) { try { db.exec('ROLLBACK'); } catch { /* */ } throw e; }
        return samples.length;
    };
    return {
      kind: 'sqlite',
      insert: (serverId, watts, ts) => { const r = insertStmt.run(serverId, watts, ts); rollupOne(serverId, watts, ts); return r; },
      insertMany,
      /**
       * v3.80 2차: 쓰기 차례를 기다린 뒤 insertMany(util/walCheckpointer.js — 워커가 WAL 을 옮기고 다시 시작하는 동안 주 스레드는 비동기로 기다린다.
       *   차례 없이 쓰면 다 옮긴 WAL 을 주 스레드가 다시 시작하며 헤더를 fsync 했다 — 기동 31초 197ms). 주기 경로(폴러 · 중앙 pull · 주 폴러 전력)는 이것을 쓴다.
       */
      insertManyAsync: async (samples) => {
        if (!samples || !samples.length) return 0;
        const done = await walWriteTurn(db);
        try { return insertMany(samples); } finally { done(); }
      },
      /** 진단용 — dead-band 로 생략한 누적 샘플 수. */
      deadbandSkipped: () => _skippedW,
      serverIds: () => {
        const out = [];
        let r = firstIdStmt.get();
        while (r && r.id != null) { out.push(r.id); r = nextIdStmt.get(r.id); }
        return out;
      },
      /**
       * v2.605(DB2605-02): 서버별 전 이력 삭제 — **비동기·청크**. 예전에는 한 BEGIN…COMMIT 안에서 server_id 별 DELETE 를 동기로
       * 돌아 mode='all' 정리(vc:* 수백 대 + rmt:*)가 수백만 행을 한 번에 지우며 포탈 전체를 멈췄다(감사 실측 60만 행 1.6초 —
       * 운영 26.9GB 규모는 그 수십 배). 청크 사이에 양보한다. ⚠ 트랜잭션 원자성(원시·롤업 동시 삭제)은 잃는다 — 중간에 멈추면
       * 일부 서버만 지워질 뿐이고, 다시 누르면 나머지를 지운다(정리 동작이라 부분 완료가 해가 없다).
       */
      deleteServers: async (ids) => {
        let n = 0;
        for (const id of ids || []) {
          const r = await chunkedDelete(delChunkStmt, [id], { maxRows: 0, label: 'idrac.deleteServers', turn: () => walWriteTurn(db) });
          n += r.deleted;
          const done = await walWriteTurn(db);
          try { delOneHourlyStmt.run(id); } finally { done(); }
          lastKeptW.delete(id);
          await yieldTurn();
        }
        return n;
      },
      latest: (serverId) => latestStmt.get(serverId) || null,
      latestAll: () => {
        const map = new Map();
        for (const r of latestAllStmt.all()) if (r.ts != null) map.set(r.server_id, { watts: r.watts, ts: r.ts });
        return map;
      },
      /** 롤업 기준 서버별 마지막 관측 ts(dead-band 생략분 포함) — withLatestCache 시드 보정용. */
      lastSeenTsAll: (nowMs = Date.now()) => {
        const windowMs = Math.max(48 * HOUR_MS, (deadbandPolicy.power?.maxGapMs || 0) + 2 * HOUR_MS);
        const map = new Map();
        for (const r of lastTsHourlyStmt.all(Math.floor((nowMs - windowMs) / HOUR_MS))) if (r.ts != null) map.set(r.server_id, r.ts);
        return map;
      },
      history: (serverId, sinceTs, limit) => historyStmt.all(serverId, sinceTs, limit).reverse(),
      bucketRange: (serverId, startTs, endTs, bucketMs, offsetMs = 0) => {
        if (bucketMs >= HOUR_MS && bucketMs % HOUR_MS === 0) {
          const per = bucketMs / HOUR_MS;
          // v2.680(A-07): 1일 버킷을 포탈 날짜(한국 시각 0시)에 맞출 때 — 시간 행(per=1)을 받아 오프셋 경계로 다시 묶는다(합·개수라 정확하다).
          const off = Number.isFinite(offsetMs) && offsetMs !== 0 && offsetMs % HOUR_MS === 0 ? offsetMs : 0;
          if (off) {
            const offH = off / HOUR_MS; const acc = new Map();
            for (const r of rangeHourlyStmt.all(1, serverId, Math.floor(startTs / HOUR_MS), Math.ceil(endTs / HOUR_MS))) {
              const ts = Math.floor((Number(r.bk) + offH) / per) * bucketMs - off;
              const g = acc.get(ts) || { s: 0, n: 0 }; g.s += Number(r.s) || 0; g.n += Number(r.n) || 0; acc.set(ts, g);
            }
            return [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([ts, g]) => ({ ts, watts: g.n ? Math.round(g.s / g.n) : null }));
          }
          return rangeHourlyStmt.all(per, serverId, Math.floor(startTs / HOUR_MS), Math.ceil(endTs / HOUR_MS))
            .map((r) => ({ ts: r.bk * bucketMs, watts: r.n ? Math.round(r.s / r.n) : null }));
        }
        // 원본은 dead-band(3W·최대 30분) 저장이라 안정 구간에 행이 없다 — 창 직전 행을 이월해 step 채움(metrics historyStep 과 같은 규칙).
        const p = deadbandPolicy.power;
        const gap = p && p.eps > 0 ? p.maxGapMs : 0;
        const rows = rangeRawStmt.all(serverId, startTs - gap - STEP_SLACK_MS, endTs).map((r) => ({ v: r.watts, ts: r.ts }));
        const { points } = stepBuckets({ carry: null, rows, start: startTs, nowTs: endTs - 1, bucketMs, maxGapMs: gap, lastActualTs: null });
        return points.map((pt) => ({ ts: pt.ts, watts: Math.round(pt.avg) }));
      },
      // 시간당 롤업에서 계산(24h 윈도우 ≈ 24 시간버킷 스캔). 윈도우는 시간 단위로 정렬됨(대시보드 집계엔 무해).
      hourlyStats: (serverId, startTs, endTs) => hourlyStatsStmt.all(String(serverId), Math.floor(startTs / HOUR_MS), Math.ceil(endTs / HOUR_MS))
        .filter((r) => r.cnt > 0).map((r) => ({ ts: r.hb * HOUR_MS, avg: Math.round(r.sumw / r.cnt), min: Math.round(r.minw), max: Math.round(r.maxw) })),
      /** 한 서버의 [since, until] 통계 — 시간당 롤업(until 이 든 한 시간까지). 없으면 null(v3.128 — idrac/historyLinks.js). */
      statsUntil: (serverId, since, until) => { const r = statsUntilStmt.get(String(serverId), Math.floor(since / HOUR_MS), Math.floor(until / HOUR_MS)); return r?.cnt ? { peak: Math.round(r.peak), min: Math.round(r.minw), avg: Math.round(r.sumw / r.cnt), last: Math.min(r.last, until), count: r.cnt } : null; },
      statsSince: (sinceTs) => {
        const hbSince = Math.floor(sinceTs / HOUR_MS);
        const m = new Map();
        for (const r of statsHourlyStmt.all(hbSince)) m.set(r.server_id, { peak: Math.round(r.peak), min: Math.round(r.minw), avg: Math.round(r.sumw / r.cnt), last: r.last, count: r.cnt });
        return m;
      },
      /**
       * v2.731(A6-03): statsSince 의 요청 경로판 — 서버마다 PK 범위 seek + 시간 기준 양보(metrics statsSinceAllAsync 와 같은 모양).
       * 창 밖 행을 읽지 않는다. 창 안에 행이 없는 서버는 예전처럼 결과에 없다(0 으로 채우지 않는다).
       * @param {{maybeYield?: () => Promise<unknown>}} [opts] 양보 함수 주입(테스트) — 기본 15ms 시간 기준
       */
      statsSinceAsync: async (sinceTs, opts = {}) => {
        const maybeYield = typeof opts.maybeYield === 'function' ? opts.maybeYield : createYielder(15);
        const hbSince = Math.floor(sinceTs / HOUR_MS);
        const m = new Map();
        for (const { server_id: id } of hourlyIdsStmt.all()) {
          const r = statsHourlyOneStmt.get(id, hbSince);
          if (r && r.cnt != null) m.set(id, { peak: Math.round(r.peak), min: Math.round(r.minw), avg: Math.round(r.sumw / r.cnt), last: r.last, count: r.cnt });
          await maybeYield();
        }
        return m;
      },
      bucketsSince: (sinceTs, bucketMs) => {
        if (bucketMs === HOUR_MS) {
          const hbSince = Math.floor(sinceTs / HOUR_MS);
          return bucketsHourlyStmt.all(hbSince).map((r) => ({ serverId: r.server_id, bucket: r.hb * HOUR_MS, avg: r.sumw / r.cnt }));
        }
        // 비-시간 버킷은 원시 테이블에서(현재 대시보드는 항상 1시간이라 이 경로는 예외적).
        return bucketStmt.all(bucketMs, sinceTs).map((r) => ({ serverId: r.server_id, bucket: r.bk * bucketMs, avg: r.avgw }));
      },
      fleetHourSums: (hbs) => {
        const list = [...new Set((hbs || []).map(Number).filter(Number.isFinite))];
        const out = [];
        for (let i = 0; i < list.length; i += 400) {
          const part = list.slice(i, i + 400);
          const q = db.prepare(`SELECT hb, SUM(sumw * 1.0 / cnt) AS w, COUNT(*) AS n FROM power_hourly WHERE hb IN (${part.map(() => '?').join(',')}) AND cnt > 0 GROUP BY hb`);
          for (const r of q.all(...part)) out.push({ hb: r.hb, watts: r.w, servers: r.n });
        }
        return out.sort((a, b) => a.hb - b.hb);
      },
      // v2.451: 원본과 롤업의 보존기간 분리(metrics/db.js 와 같은 규약).
      // rollupBeforeTs 생략 시 기존 동작(둘 다 같은 기준).
      prune: async (beforeTs, rollupBeforeTs = null) => {
        const r = await chunkedDelete(pruneStmt, [beforeTs], { label: 'idrac.power_samples', turn: () => walWriteTurn(db) });
        if (r.deleted > 0) console.log(`[idrac] 전력 원본 prune ${r.deleted.toLocaleString()}행 삭제(${r.chunks}청크)${r.done ? '' : ' — 상한 도달, 다음 주기에 계속'}`);
        const rb = rollupBeforeTs == null ? beforeTs : rollupBeforeTs;
        try { await chunkedDelete(pruneHourlyStmt, [Math.floor(rb / HOUR_MS)], { label: 'idrac.power_hourly', turn: () => walWriteTurn(db) }); }
        catch (e) { console.warn(`[idrac] 롤업 prune 실패: ${e.message}`); }
        return r.deleted;
      },
    };
  });
}

function initJsonFallback() {
  const file = DB_PATH.replace(/\.db$/, '') + '.ndjson';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // SQLite 없이 동작하는 폴백이라 prune만으로는 상한이 없다(90일 보존·다수 서버면 수백만 행이
  // 전부 RAM 상주 → OOM 위험). ts 오름차순 append 특성을 이용해 상한 초과 시 가장 오래된 행을
  // 잘라내고 파일도 재기록한다(newest 우선 보존). SQLite가 정상이면 이 경로는 애초에 안 탄다.
  const MAX_ROWS = envPositive(process.env.POWER_NDJSON_MAX_ROWS, 2_000_000);   // v3.17.6: 음수면 아래 정리가 전 행을 버렸다
  let rows = [];
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const r = JSON.parse(line); if (r && r.s) rows.push(r); } catch { /* skip */ }
    }
  }
  // v2.741(감사 LEFT-13): 재기록은 원자적으로(tmp → fsync → rename) — writeFileSync 는 먼저 0바이트로 자르므로 그 사이 종료(업그레이드 재시작)면 전력 이력을 잃는다.
  const rewrite = () => { try { atomicWriteFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600 }); } catch (e) { console.warn(`[idrac] NDJSON 폴백 재기록 실패(메모리는 정리됨 — 다음 정리 때 다시 씁니다): ${e.message}`); } };
  // 상한 초과 시 오래된 앞부분을 10% 잘라 파일 재기록(잦은 재기록 방지 위해 여유분을 남긴다).
  const capRows = () => { if (rows.length > MAX_ROWS) { rows = rows.slice(rows.length - Math.floor(MAX_ROWS * 0.9)); rewrite(); } };
  return {
    kind: 'json',
    insert: (serverId, watts, ts) => {
      const r = { s: serverId, w: watts, t: ts };
      rows.push(r);
      try { fs.appendFileSync(file, JSON.stringify(r) + '\n', { mode: 0o600 }); } catch { /* best effort */ }
      capRows();
    },
    insertMany: (samples) => {
      if (!samples || !samples.length) return 0;
      const lines = [];
      for (const s of samples) { const r = { s: s.serverId, w: s.watts, t: s.ts }; rows.push(r); lines.push(JSON.stringify(r)); }
      try { fs.appendFileSync(file, lines.join('\n') + '\n', { mode: 0o600 }); } catch { /* best effort */ }
      capRows();
      return samples.length;
    },
    serverIds: () => [...new Set(rows.map((r) => r.s))],
    deleteServers: (ids) => { const set = new Set(ids); const before = rows.length; rows = rows.filter((r) => !set.has(r.s)); const n = before - rows.length; if (n) rewrite(); return n; },
    latest: (serverId) => {
      let best = null;
      for (const r of rows) if (r.s === serverId && (!best || r.t > best.ts)) best = { watts: r.w, ts: r.t };
      return best;
    },
    latestAll: () => {
      const map = new Map();
      for (const r of rows) {
        const cur = map.get(r.s);
        if (!cur || r.t > cur.ts) map.set(r.s, { watts: r.w, ts: r.t });
      }
      return map;
    },
    history: (serverId, sinceTs, limit) =>
      rows.filter((r) => r.s === serverId && r.t >= sinceTs).sort((a, b) => a.t - b.t).slice(-limit)
        .map((r) => ({ ts: r.t, watts: r.w })),
    bucketRange: (serverId, startTs, endTs, bucketMs, offsetMs = 0) => {
      const off = Number.isFinite(offsetMs) && offsetMs % 3_600_000 === 0 ? offsetMs : 0;
      const acc = new Map();
      for (const r of rows) if (r.s === serverId && r.t >= startTs && r.t < endTs) { const b = Math.floor((r.t + off) / bucketMs) * bucketMs - off; const g = acc.get(b) || { s: 0, n: 0 }; g.s += r.w; g.n++; acc.set(b, g); }
      return [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([ts, g]) => ({ ts, watts: Math.round(g.s / g.n) }));
    },
    hourlyStats: (serverId, startTs, endTs) => {
      const acc = new Map();
      for (const r of rows) if (r.s === serverId && r.t >= startTs && r.t < endTs) { const b = Math.floor(r.t / 3_600_000) * 3_600_000; const g = acc.get(b) || { s: 0, n: 0, mn: Infinity, mx: -Infinity }; g.s += r.w; g.n++; g.mn = Math.min(g.mn, r.w); g.mx = Math.max(g.mx, r.w); acc.set(b, g); }
      return [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([ts, g]) => ({ ts, avg: Math.round(g.s / g.n), min: Math.round(g.mn), max: Math.round(g.mx) }));
    },
    statsUntil: (id, since, until) => {
      const l = rows.filter((r) => r.s === String(id) && r.t >= since && r.t <= until); if (!l.length) return null;
      return { peak: l.reduce((a, r) => Math.max(a, r.w), -Infinity), min: l.reduce((a, r) => Math.min(a, r.w), Infinity), avg: Math.round(l.reduce((a, r) => a + r.w, 0) / l.length), last: l.reduce((a, r) => Math.max(a, r.t), 0), count: l.length };
    },
    statsSince: (sinceTs) => {
      const acc = new Map(); // s -> {peak,min,sum,n,last}
      for (const r of rows) {
        if (r.t < sinceTs) continue;
        const a = acc.get(r.s) || { peak: -Infinity, min: Infinity, sum: 0, n: 0, last: 0 };
        a.peak = Math.max(a.peak, r.w); a.min = Math.min(a.min, r.w); a.sum += r.w; a.n++; a.last = Math.max(a.last, r.t);
        acc.set(r.s, a);
      }
      const m = new Map();
      for (const [s, a] of acc) m.set(s, { peak: a.peak, min: a.min, avg: Math.round(a.sum / a.n), last: a.last, count: a.n });
      return m;
    },
    // v2.731(A6-03): SQLite 판과 같은 API 만 맞춘다(NDJSON 폴백은 개발용 소규모).
    async statsSinceAsync(sinceTs) { return this.statsSince(sinceTs); },
    bucketsSince: (sinceTs, bucketMs) => {
      const acc = new Map(); // `${s}|${bk}` -> {sum,n}
      for (const r of rows) {
        if (r.t < sinceTs) continue;
        const bk = Math.floor(r.t / bucketMs);
        const k = `${r.s}|${bk}`;
        const a = acc.get(k) || { s: r.s, bucket: bk * bucketMs, sum: 0, n: 0 };
        a.sum += r.w; a.n++; acc.set(k, a);
      }
      return [...acc.values()].map((a) => ({ serverId: a.s, bucket: a.bucket, avg: a.sum / a.n }));
    },
    // v2.670: SQLite 경로와 같은 모양(지정 시간마다 서버별 평균의 합 + 서버 수).
    fleetHourSums: (hbs) => {
      const want = new Set((hbs || []).map(Number));
      const acc = new Map(); // `${s}|${hb}` -> {sum,n}
      for (const r of rows) {
        const hb = Math.floor(r.t / 3_600_000);
        if (!want.has(hb)) continue;
        const k = `${r.s}|${hb}`;
        const a = acc.get(k) || { hb, sum: 0, n: 0 };
        a.sum += r.w; a.n++; acc.set(k, a);
      }
      const byHb = new Map();
      for (const a of acc.values()) { const x = byHb.get(a.hb) || { w: 0, n: 0 }; x.w += a.sum / a.n; x.n += 1; byHb.set(a.hb, x); }
      return [...byHb.entries()].sort((x, y) => x[0] - y[0]).map(([hb, x]) => ({ hb, watts: x.w, servers: x.n }));
    },
    prune: (beforeTs) => {
      const next = rows.filter((r) => r.t >= beforeTs);
      if (next.length !== rows.length) {
        rows = next;
        rewrite();
      }
    },
  };
}

/**
 * '서버별 최신 샘플' 인메모리 캐시 래퍼 — latestAll의 GROUP BY MAX는 테이블 전체 인덱스
 * 스캔이라(90일 보존 수렴 시 수억 행) 매 refresh(30초)마다 3회 호출되며 이벤트 루프를
 * 초 단위로 블로킹했다. 기동 시 1회만 시드하고 이후 쓰기 경로에서 O(1) 갱신, 읽기는 O(서버수).
 */
function withLatestCache(db) {
  const cache = db.latestAll(); // 시드(기동 시 1회 — v2.675 부터 서버 수 × 인덱스 탐색. 예전 GROUP BY MAX 는 풀스캔이었다) — 이후 재스캔 없음
  // v2.599 DB2599-01: 시드는 power_samples 만 보므로 dead-band 로 원시 저장을 건너뛴 마지막 표본의 ts 를 모른다.
  // 재시작 직후 puller 가 엣지의 같은 표본을 '새 것' 으로 받아 롤업(power_hourly)에 한 번 더 더했다(재현: cnt 2→3).
  // 롤업의 마지막 관측 ts 가 더 늦으면 ts 만 앞당긴다 — 값(watts)은 생략 판정상 저장값과 dead-band 이내다.
  try {
    const seen = typeof db.lastSeenTsAll === 'function' ? db.lastSeenTsAll() : null;
    if (seen) for (const [id, ts] of seen) { const cur = cache.get(id); if (cur && ts > cur.ts) cache.set(id, { watts: cur.watts, ts }); }
  } catch (e) { console.warn('[idrac] 최신 캐시 롤업 보정 실패(무시):', e.message); }
  const bump = (serverId, watts, ts) => {
    const cur = cache.get(serverId);
    if (!cur || ts >= cur.ts) cache.set(serverId, { watts, ts });
  };
  return {
    ...db,
    insert: (serverId, watts, ts) => { const r = db.insert(serverId, watts, ts); bump(serverId, watts, ts); return r; },
    insertMany: (samples) => {
      const n = db.insertMany(samples);
      for (const s of samples || []) bump(s.serverId, s.watts, s.ts);
      return n;
    },
    // ⚠ v3.80 2차: `...db` 로 넘어온 insertManyAsync 를 그대로 두면 최신값 캐시(bump)를 건너뛴다 — 여기서 감싼다.
    ...(typeof db.insertManyAsync === 'function' ? {
      insertManyAsync: async (samples) => {
        const n = await db.insertManyAsync(samples);
        for (const s of samples || []) bump(s.serverId, s.watts, s.ts);
        return n;
      },
    } : {}),
    deleteServers: async (ids) => { const n = await db.deleteServers(ids); for (const id of ids) cache.delete(id); return n; },
    // prune으로 beforeTs 이전 행이 전부 지워진 서버(죽은 서버)는 캐시에서도 축출한다.
    // 안 그러면 latest/latestAll이 사라진 서버의 낡은 최신값을 영원히 반환한다.
    prune: async (beforeTs, rollupBeforeTs = null) => { const r = await db.prune(beforeTs, rollupBeforeTs); for (const [id, v] of cache) if (v.ts < beforeTs) cache.delete(id); return r; },
    latest: (serverId) => cache.get(serverId) || null,
    latestAll: () => new Map(cache),
  };
}

/** Lazily initialize and memoize the storage backend (single-flight — 동시 첫 호출 시 이중 커넥션 방지). */
let ready = null;
export async function getDb() {
  if (impl) return impl;
  if (!ready) {
    ready = retryOnLock(initSqlite, { tag: 'idrac' }).then((db) => {
      impl = withHistoryLinks(withLatestCache(db));   // v3.128: 법인 관리로 바꾼 서버의 전환 전 전력을 서비스 태그로 잇는다
      console.log(`[idrac] power DB: SQLite (${DB_PATH})`);
      return impl;
    }).catch((err) => {
      impl = withHistoryLinks(withLatestCache(initJsonFallback()));
      console.warn(`[idrac] node:sqlite 사용 불가(${err.code || err.message}); NDJSON 폴백 사용. ` +
        `SQLite를 쓰려면 NODE_OPTIONS=--experimental-sqlite 로 실행하세요.`);
      return impl;
    });
  }
  return ready;
}
