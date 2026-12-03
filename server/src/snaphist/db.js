/**
 * snaphist/db.js — VM 별 스냅샷 이력 DB(v3.26.0 — 사용자 ‘VM 별 스냅샷 이력 DB 추가’ · 설계 docs/design/snapshots §5).
 * CONFIG_DIR(또는 dbDir)/snap-history.db — 업그레이드에 보존. node:sqlite 가 없으면 기능 비활성(상태 API 가 사유를 말한다).
 *
 * 표(틀은 vmtrack/db.js 와 같다 — 슬롯 기록 · 바뀐 것만 · 현재 집합):
 *   snap_vcday(day, vcenter_id, status, vms, snaps, gb, gb_unknown, age_unknown, over, ts) — vCenter 하나의 그날 합계.
 *       status 'ok' 가 아니면(점검중 · 수집 실패 · 낡음 · 첫 수집 중 · REST 폴백 'no-snap') 합계는 NULL — **‘0’ 이 아니라 ‘빠진 날’** 이다
 *       (추이는 점검중 · 비활성 · 'no-snap' 을 그날 묶음에서 빼고, 나머지는 빠진 날로 센다 — history.excludeKindOf · 147회차).
 *       'partial' = 개수를 못 읽은 VM 이 있었다(count_unknown) — 다른 못 읽은 사유와 같이 **사유만** 남긴다(합계 NULL · 행 · 항목 갱신 없음 — commitDay 의
 *       status !== 'ok' 분기. 138회차 정정: 예전 머리말은 ‘합계 · 행은 넣는다’ 였다). 추이에는 넣지 않고(부분 합 금지) 같은 날 다시 시도한다.
 *   snap_day(day, vcenter_id, vm_id, name, count, gb, oldest_ts, power, judged, over, ts) — 그날 스냅샷이 있던 VM 한 대.
 *   snap_item(vcenter_id, vm_id, skey, name, vm_name, create_ts, mem, quiesced, first_seen, last_seen, gone_at, gone_reason) — 스냅샷 하나의 생애.
 *       gone_at = ‘없어진 것을 처음 본 시각’ — 실제로 지운 시각은 last_seen 과 gone_at 사이다(하루 한 번 기록이라). gone_reason 'snap' | 'vm'(VM 이 없어짐).
 *   snap_meta(k, v) — 'started' = 첫 기록 날.
 *   snap_demo(vcenter_id, day) + snap_item.demo — v3.76.0 **데모 표지**(재반증 5차 R4 — 구조 재설계): 데모 기록(목 인벤토리 — `snap.source === 'mock'` ·
 *       자동 모드에서 목으로 채운 vCenter `vc.mock`(6차 X2) · 데모 백필)이 쓴 (vCenter, 날)과 데모 기록이 만든 항목. 실제 기록은 그 (vCenter, 날)을 'ok' 여도
 *       실제 값으로 덮고 표지를 지운다(7차 Y3 — 6차의 '이미 ok 면 다시 쓰지 않는다' 를 바꿨다 · poller 가 그날을 다시 쓸 일로 본다). 데모 기록은 표지 없는 행 · 실제 항목을
 *       바꾸지 않는다(commitDay). 실제 기록이 데모 항목을 보면 항목 표지를 벗긴다.
 *       데이터 소스를 live 로 바꾸면 정리(mock/demo/purge.js → purgeDemoSnapHist)가 **표지가 있는 것만** 지운다 — 예전처럼 '목 사이트 id 중 지금 등록부에 없는 것' 을
 *       지우면 복원으로 등록부가 옛 판이 됐을 때 예제 id(vc-ap-northeast 등)를 그대로 쓴 실제 vCenter 의 이력이 사라졌다(재현 — 30일치).
 * 규약(루트 CLAUDE.md · docs/rules/perf-db.md): WAL · busy_timeout(openSqlite) · 하루치 쓰기는 **한 트랜잭션** · prune 은 스로틀 + 청크 · ts 단독 인덱스 ·
 *   집계 함수 2개 이상 한 문장 금지(합은 기록 때 snap_vcday 에 미리 넣는다) · ‘키별 최신값’ 을 GROUP BY + MAX 로 만들지 않는다(최신은 지금 인벤토리).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { openSqlite, withOpenCleanup, createLockRetry } from '../util/sqliteOpen.js';
import { chunkedDelete } from '../util/chunkedPrune.js';
import { createYielder } from '../util/timeSlice.js';
import { fileMissing } from '../util/fileMissing.js';   // v3.76.0 데모 정리 — DB 파일이 없으면 만들지 않는다
import { addMissingColumns } from '../vmtrack/db.js';
import { envPositive } from '../util/envNumber.js';
import { isBareKey, dayKeyOf } from './record.js';

const lockRetry = createLockRetry();
const DB_PATH = process.env.SNAPHIST_DB_PATH || path.join(config.dbDir || config.configDir, 'snap-history.db');
const DAY = 86_400_000;
export const RETENTION_DAYS_DEFAULT = 400;
export function retentionDays() {
  const n = envPositive(process.env.SNAPHIST_RETENTION_DAYS, RETENTION_DAYS_DEFAULT, { max: 3650 });
  return Math.max(30, n);   // 30일 아래는 7일 변화 · 30일 추이가 비므로 30일로 올린다
}

let impl = null;
let ready = null;
let initError = null;
let _gen = 0;   // 쓰기 세대 — 읽기 메모의 열쇠(쓰면 바뀐다)
export function snapHistGeneration() { return _gen; }

function initSqlite() {
  // eslint-disable-next-line import/no-unresolved
  return import('node:sqlite').then(({ DatabaseSync }) => {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const db = openSqlite(new DatabaseSync(DB_PATH));
    db.exec(`
      CREATE TABLE IF NOT EXISTS snap_vcday (
        day TEXT NOT NULL, vcenter_id TEXT NOT NULL, status TEXT NOT NULL,
        vms INTEGER, snaps INTEGER, gb REAL, gb_unknown INTEGER, age_unknown INTEGER, over INTEGER, count_unknown INTEGER,
        ts INTEGER NOT NULL,
        PRIMARY KEY (day, vcenter_id)
      );
      CREATE INDEX IF NOT EXISTS idx_snapvcday_ts ON snap_vcday (ts);
      CREATE TABLE IF NOT EXISTS snap_day (
        day TEXT NOT NULL, vcenter_id TEXT NOT NULL, vm_id TEXT NOT NULL,
        name TEXT, count INTEGER NOT NULL, gb REAL, oldest_ts INTEGER, power TEXT, judged INTEGER NOT NULL DEFAULT 0, over INTEGER NOT NULL DEFAULT 0,
        ts INTEGER NOT NULL,
        PRIMARY KEY (day, vcenter_id, vm_id)
      );
      CREATE INDEX IF NOT EXISTS idx_snapday_vm ON snap_day (vcenter_id, vm_id, day);
      CREATE INDEX IF NOT EXISTS idx_snapday_ts ON snap_day (ts);
      CREATE TABLE IF NOT EXISTS snap_item (
        vcenter_id TEXT NOT NULL, vm_id TEXT NOT NULL, skey TEXT NOT NULL,
        name TEXT, vm_name TEXT, create_ts INTEGER, mem INTEGER, quiesced INTEGER,
        first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, gone_at INTEGER, gone_reason TEXT,
        PRIMARY KEY (vcenter_id, vm_id, skey)
      );
      CREATE INDEX IF NOT EXISTS idx_snapitem_open ON snap_item (vcenter_id, gone_at);
      CREATE INDEX IF NOT EXISTS idx_snapitem_gone ON snap_item (gone_at);
      CREATE TABLE IF NOT EXISTS snap_meta (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS snap_demo (vcenter_id TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (vcenter_id, day));
    `);
    // 나중에 더한 열 — 없는 열만 더한다(잠금 · 그 밖의 오류는 던진다 — vmtrack/db.js addMissingColumns 와 같은 함수)
    addMissingColumns(db, 'snap_vcday', [['count_unknown', 'INTEGER']]);
    addMissingColumns(db, 'snap_item', [['demo', 'INTEGER NOT NULL DEFAULT 0']]);   // v3.76.0 데모 표지(아래 머리말 · purgeDemoSnapHist)
    db.exec('CREATE INDEX IF NOT EXISTS idx_snapitem_demo ON snap_item (demo) WHERE demo = 1');   // 부분 색인 — 표지 있는 항목만(정리 · 빠른 길이 전체를 훑지 않게)
    db.exec('CREATE INDEX IF NOT EXISTS idx_snapdemo_day ON snap_demo (day)');   // 재반증 8차 P1: 폴러가 매 분 부르는 날짜 조회(demoOfDay)가 표를 훑지 않게 — 기본 키는 (vcenter_id, day) 라 day 단독 조회에 못 쓴다
    try { fs.chmodSync(DB_PATH, 0o600); } catch { /* best effort */ }
    const st = {
      vcdayStatus: db.prepare('SELECT status FROM snap_vcday WHERE day = ? AND vcenter_id = ?'),
      dayStatuses: db.prepare('SELECT vcenter_id, status FROM snap_vcday WHERE day = ?'),
      insVcday: db.prepare(`INSERT INTO snap_vcday (day, vcenter_id, status, vms, snaps, gb, gb_unknown, age_unknown, over, count_unknown, ts)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(day, vcenter_id) DO UPDATE SET status=excluded.status, vms=excluded.vms, snaps=excluded.snaps, gb=excluded.gb,
          gb_unknown=excluded.gb_unknown, age_unknown=excluded.age_unknown, over=excluded.over, count_unknown=excluded.count_unknown, ts=excluded.ts
        WHERE snap_vcday.status <> 'ok'`),   // 같은 날 'ok' 로 한 번 기록했으면 덮지 않는다(하루 한 번)
      delDayVc: db.prepare('DELETE FROM snap_day WHERE day = ? AND vcenter_id = ?'),
      insDay: db.prepare(`INSERT OR REPLACE INTO snap_day (day, vcenter_id, vm_id, name, count, gb, oldest_ts, power, judged, over, ts)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
      openItems: db.prepare('SELECT vm_id, skey, name, demo FROM snap_item WHERE vcenter_id = ? AND gone_at IS NULL'),
      // demo — 데모 기록이 만든 항목 1 · 실제 기록 0. 겹치면 작은 쪽(실제 기록이 본 항목은 데모 표지를 벗는다 · 데모 기록은 실제 항목에 표지를 달지 않는다)
      upItem: db.prepare(`INSERT INTO snap_item (vcenter_id, vm_id, skey, name, vm_name, create_ts, mem, quiesced, first_seen, last_seen, gone_at, gone_reason, demo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)
        ON CONFLICT(vcenter_id, vm_id, skey) DO UPDATE SET name=excluded.name, vm_name=excluded.vm_name, mem=excluded.mem, quiesced=excluded.quiesced,
          last_seen=excluded.last_seen, gone_at=NULL, gone_reason=NULL, demo=MIN(snap_item.demo, excluded.demo)
        WHERE snap_item.demo >= excluded.demo`),   // 재반증 7차 Y3(b): 데모 기록(1)은 실제 항목(0)을 고치거나 되살리지 않는다 — 실제 기록(0)은 무엇이든
      seenItem: db.prepare('UPDATE snap_item SET last_seen = ?, vm_name = ?, demo = MIN(demo, ?) WHERE vcenter_id = ? AND vm_id = ? AND skey = ?'),
      goneItem: db.prepare('UPDATE snap_item SET gone_at = ?, gone_reason = ? WHERE vcenter_id = ? AND vm_id = ? AND skey = ? AND gone_at IS NULL'),
      metaGet: db.prepare('SELECT v FROM snap_meta WHERE k = ?'),
      metaSet: db.prepare('INSERT INTO snap_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v'),
      // 읽기
      vcdaySince: db.prepare('SELECT day, vcenter_id, status, vms, snaps, gb, gb_unknown, age_unknown, over, count_unknown FROM snap_vcday WHERE day >= ? ORDER BY day'),
      // 반증 2: ‘기록 시작’ = 그 vCenter 의 첫 행(상태 무관) — 첫 ok 로 잡으면 그 전의 못 읽은 날이 빠진 것으로 세지지 않아 부분 합이 추이에 들어갔다
      firstDay: db.prepare('SELECT MIN(day) AS d FROM snap_vcday WHERE vcenter_id = ?'),
      lastDay: db.prepare('SELECT MAX(day) AS d FROM snap_vcday'),
      vmDays: db.prepare('SELECT day, count, gb, oldest_ts, over FROM snap_day WHERE vcenter_id = ? AND vm_id = ? AND day >= ? ORDER BY day'),
      dayRows: db.prepare('SELECT vcenter_id, vm_id, count, gb FROM snap_day WHERE day = ?'),
      okDaysOf: db.prepare("SELECT day FROM snap_vcday WHERE vcenter_id = ? AND status = 'ok' AND day >= ? ORDER BY day"),
      goneSince: db.prepare(`SELECT vcenter_id, vm_id, skey, name, vm_name, create_ts, first_seen, last_seen, gone_at, gone_reason FROM snap_item
        WHERE gone_at >= ? ORDER BY gone_at DESC LIMIT ?`),
      itemsOfVm: db.prepare(`SELECT skey, name, create_ts, mem, quiesced, first_seen, last_seen, gone_at, gone_reason FROM snap_item
        WHERE vcenter_id = ? AND vm_id = ? ORDER BY first_seen, skey LIMIT 200`),
      // 정리(청크)
      pruneVcday: db.prepare('DELETE FROM snap_vcday WHERE rowid IN (SELECT rowid FROM snap_vcday WHERE ts < ? LIMIT ?)'),
      pruneDay: db.prepare('DELETE FROM snap_day WHERE rowid IN (SELECT rowid FROM snap_day WHERE ts < ? LIMIT ?)'),
      pruneItem: db.prepare('DELETE FROM snap_item WHERE rowid IN (SELECT rowid FROM snap_item WHERE gone_at IS NOT NULL AND gone_at < ? LIMIT ?)'),
      // v3.76.0 데모 정리 — 남은 첫 날(시작일을 고친다)
      firstAnyDay: db.prepare('SELECT MIN(day) AS d FROM snap_vcday'),
      metaDel: db.prepare('DELETE FROM snap_meta WHERE k = ?'),
      // v3.76.0 데모 표지 — (vCenter, 날) 하나 = 데모 기록이 쓴 날. 실제 기록이 그 날을 쓰면 지운다.
      insDemo: db.prepare('INSERT OR IGNORE INTO snap_demo (vcenter_id, day) VALUES (?, ?)'),
      delDemo: db.prepare('DELETE FROM snap_demo WHERE vcenter_id = ? AND day = ?'),
      isDemoDay: db.prepare('SELECT 1 AS x FROM snap_demo WHERE vcenter_id = ? AND day = ?'),
      demoOfDay: db.prepare('SELECT vcenter_id FROM snap_demo WHERE day = ?'),
      anyDemoDay: db.prepare('SELECT 1 AS x FROM snap_demo LIMIT 1'),
      anyDemoItem: db.prepare('SELECT 1 AS x FROM snap_item WHERE demo = 1 LIMIT 1'),
      demoDays: db.prepare('SELECT vcenter_id, day FROM snap_demo ORDER BY day, vcenter_id LIMIT ?'),
      purgeDemoVcday: db.prepare('DELETE FROM snap_vcday WHERE day = ? AND vcenter_id = ?'),
      purgeDemoItems: db.prepare('DELETE FROM snap_item WHERE rowid IN (SELECT rowid FROM snap_item WHERE demo = 1 LIMIT ?)'),
      pruneDemo: db.prepare('DELETE FROM snap_demo WHERE rowid IN (SELECT rowid FROM snap_demo WHERE day < ? LIMIT ?)'),
    };
    return { db, st };
  });
}

/*
 * v3.76.0(재반증 6차 X1 — 재현): 표지는 **기록하는 순간에만** 단다(commitDay — 데모 백필 · 목 인벤토리 · auto 의 목 채움 vCenter).
 *   표지 이전 판의 기록에 나중에 표지를 다는 옮김(목 vCenter id 로 판정 — 처음 판)은 없앴다: 목 id(vc-us-east · vc-ap-northeast …)는 사람이 그대로 쓸 만한 이름이라,
 *   예전 판에서 실제 이력을 쌓은 뒤 mock 인 동안 이 판이 처음 뜨면 그 id 의 실제 30일 이력에 표지가 붙어 live 정리가 지웠다(되돌릴 수 없다 — 백업 번들에 없다).
 *   등록부로 빼는 판정도 5차 R4(복원으로 바뀐 등록부)와 같은 부류라 쓰지 않는다. 그래서 예전 판의 mock 매일 기록은 남는다(보관 기간이 지나면 빠진다 — docs/rules/demo.md '타협').
 */

/** DB 준비(1회). 실패하면 null — 예외를 던지지 않는다. */
export async function getSnapHistDb() {
  if (impl) return impl;
  if (!ready && lockRetry.blocked()) return null;
  if (!ready) {
    ready = withOpenCleanup(initSqlite)
      .then((x) => { impl = x; lockRetry.ok(); return x; })
      .catch((err) => {
        if (lockRetry.onFail(err)) { console.warn(`[snaphist] ${lockRetry.note()}`); ready = null; return null; }
        initError = err.message || String(err);
        console.warn(`[snaphist] DB 초기화 실패 — 기능 비활성: ${initError}`);
        return null;
      });
  }
  return ready;
}

export function snapHistDbStatus() {
  return { available: Boolean(impl), error: impl ? null : (initError || lockRetry.note() || null) };
}

/** 그날 이미 'ok' 로 기록한 vCenter 집합. */
export async function okVcentersOfDay(day) {
  const x = await getSnapHistDb();
  if (!x) return null;
  return new Set(x.st.dayStatuses.all(day).filter((r) => r.status === 'ok').map((r) => r.vcenter_id));
}

/** v3.76.0(재반증 7차 Y3): 그날 데모 기록이 쓴(표지 달린) vCenter 집합 — 실제 값을 읽게 되면 그날을 다시 쓴다(poller). DB 를 못 열면 null. */
export async function demoVcentersOfDay(day) {
  const x = await getSnapHistDb();
  if (!x) return null;
  return new Set(x.st.demoOfDay.all(day).map((r) => r.vcenter_id));
}

/**
 * VM 하나의 지금 항목을 열린 항목과 맞춘다(순수 — 시험용). 열쇠가 같으면 같은 스냅샷. 한쪽이 이름만 열쇠('|이름')이면 **이름이 같은 열린 항목 하나와**
 * 양방향으로 맞춘다(반증 5 — 줄기 → 이름만 → 줄기에서 둘로 갈라지지 않게 · 반증 6 — 같은 이름 여럿은 하나씩만 짝짓는다).
 * @returns {{matched:Set<string>, upsert:object[], touch:{skey:string, vmName:string}[]}}
 */
export function matchItems(opens, list) {
  const byKey = new Map(opens.map((o) => [o.skey, o]));
  const matched = new Set(); const upsert = []; const touch = [];
  const free = (pred) => opens.find((o) => !matched.has(o.skey) && pred(o));
  for (const it of list) {
    if (byKey.has(it.key) && !matched.has(it.key)) { matched.add(it.key); upsert.push(it); continue; }
    const other = isBareKey(it.key) ? free((o) => !isBareKey(o.skey) && o.name === it.name) : free((o) => isBareKey(o.skey) && o.name === it.name);
    if (other) { matched.add(other.skey); touch.push({ skey: other.skey, vmName: it.vmName }); continue; }
    upsert.push(it);
  }
  return { matched, upsert, touch };
}

/**
 * 하루치 기록(한 트랜잭션). rec = record.dayRecord() 결과. 이미 'ok' 인 vCenter 는 건너뛴다(하루 한 번).
 * v3.76.0 데모 표지: `rec.demo === true`(데모 백필) 또는 `vc.demo === true`(목 인벤토리 — record.dayRecord 가 단다)면 그 (vCenter, 날)에 표지를 달고 만든 항목에 demo=1,
 *   아니면(실제 기록) 그 (vCenter, 날)의 표지를 지우고 본 항목의 표지를 벗긴다.
 * 재반증 7차 Y3 — **데모 기록은 실제 자료를 바꾸지 않는다**: 데모 기록은 표지 없는 행(실제 기록 — 'ok' 가 아니어도)을 덮지 않고, 실제 항목을 닫거나 고치거나 되살리지 않는다(데모 항목만 본다).
 *   실제 기록은 데모가 쓴 날을 'ok' 여도 덮는다(그날의 VM 행을 먼저 비운다) — auto 모드에서 목으로 채운 날이 같은 날 복구돼도 실제 값이 남는다(정리를 기다리지 않는다).
 * @returns {{ok:boolean, recorded:number, missing:number, gone:number, reason?:string}}
 */
export async function commitDay(rec) {
  const x = await getSnapHistDb();
  if (!x) return { ok: false, recorded: 0, missing: 0, gone: 0, reason: 'snap-history DB 사용 불가' };
  const { db, st } = x;
  const { day, ts } = rec;
  let recorded = 0; let missing = 0; let gone = 0;
  db.exec('BEGIN');
  try {
    for (const vc of rec.perVc) {
      const cur = st.vcdayStatus.get(day, vc.vcenterId);
      const demo = rec.demo === true || vc.demo === true ? 1 : 0;
      const marked = cur ? Boolean(st.isDemoDay.get(vc.vcenterId, day)) : false;
      if (cur && (demo ? !marked || cur.status === 'ok' : cur.status === 'ok' && !marked)) continue;   // 7차 Y3: 데모는 실제 행을 덮지 않고 · 실제는 데모 행을 덮는다
      if (marked && !demo) {   // 데모가 쓴 그날 — 합계 행(insVcday 는 'ok' 행을 덮지 않는다 · 하루 한 번)과 VM 행을 비우고 실제 값으로 쓴다('ok' 가 아니어도 가짜 행을 남기지 않는다)
        st.purgeDemoVcday.run(day, vc.vcenterId);
        st.delDayVc.run(day, vc.vcenterId);
      }
      if (demo) st.insDemo.run(vc.vcenterId, day); else st.delDemo.run(vc.vcenterId, day);
      if (vc.status !== 'ok') {
        st.insVcday.run(day, vc.vcenterId, vc.status, null, null, null, null, null, null, null, ts);
        missing += 1;
        continue;
      }
      const s = vc.sum;
      st.insVcday.run(day, vc.vcenterId, vc.status === 'partial' ? 'partial' : 'ok', s.vms, s.snaps, s.gb, s.gbUnknown, s.ageUnknown, s.over, s.countUnknown || 0, ts);
      st.delDayVc.run(day, vc.vcenterId);
      for (const r of vc.rows) st.insDay.run(day, vc.vcenterId, r.vmId, r.name, r.count, r.gb, r.oldestTs, r.power, r.judged ? 1 : 0, r.over ? 1 : 0, ts);
      // 항목 — 지금 있는 것은 넣거나 last_seen 을 올리고, 열린 것 중 안 보이는 것은 닫는다(집합을 아는 VM · 없어진 VM 만)
      const byVm = new Map();
      for (const it of vc.items) { if (!byVm.has(it.vmId)) byVm.set(it.vmId, []); byVm.get(it.vmId).push(it); }
      const open = st.openItems.all(vc.vcenterId).filter((o) => !demo || o.demo === 1);   // 7차 Y3(b): 데모 기록은 데모 항목만 짝짓고 닫는다
      const openByVm = new Map();
      for (const o of open) { if (!openByVm.has(o.vm_id)) openByVm.set(o.vm_id, []); openByVm.get(o.vm_id).push(o); }
      const matchedByVm = new Map();
      for (const [vmId, list] of byVm) {
        const m = matchItems(openByVm.get(vmId) || [], list);
        matchedByVm.set(vmId, m.matched);
        for (const t of m.touch) st.seenItem.run(ts, t.vmName, demo, vc.vcenterId, vmId, t.skey);
        for (const it of m.upsert) {
          st.upItem.run(vc.vcenterId, vmId, it.key, it.name, it.vmName, it.createTs, it.mem == null ? null : it.mem ? 1 : 0, it.quiesced == null ? null : it.quiesced ? 1 : 0, ts, ts, demo);
        }
      }
      for (const [vmId, opens] of openByVm) {
        const inInv = vc.vmIds.has(vmId);
        if (inInv && !vc.knownVms.has(vmId)) continue;   // 집합을 모른다 — 닫지 않는다
        const matched = matchedByVm.get(vmId) || new Set();
        for (const o of opens) {
          if (inInv && matched.has(o.skey)) continue;
          st.goneItem.run(ts, inInv ? 'snap' : 'vm', vc.vcenterId, vmId, o.skey);
          gone += 1;
        }
      }
      recorded += 1;
    }
    if (recorded && !st.metaGet.get('started')) st.metaSet.run('started', day);
    db.exec('COMMIT');
    _gen += 1;
    return { ok: true, recorded, missing, gone };
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* */ }
    _gen += 1;
    return { ok: false, recorded: 0, missing: 0, gone: 0, reason: e.message };
  }
}

/** 보관 기간 정리(청크). 기동 첫 틱에 부르지 않는다(poller 가 지킨다). */
export async function pruneSnapHist(days = retentionDays()) {
  const x = await getSnapHistDb();
  if (!x) return { ok: false };
  const cut = Date.now() - days * DAY;
  const opt = { targetMs: 50 };
  const a = await chunkedDelete(x.st.pruneVcday, [cut], opt);
  const b = await chunkedDelete(x.st.pruneDay, [cut], opt);
  const c = await chunkedDelete(x.st.pruneItem, [cut], opt);
  await chunkedDelete(x.st.pruneDemo, [dayKeyOf(cut)], opt);   // v3.76.0: 기록이 보관 기간을 넘겨 지워진 날의 데모 표지(남은 행 수에는 넣지 않는다)
  _gen += 1;
  return { ok: true, deleted: (a?.deleted || 0) + (b?.deleted || 0) + (c?.deleted || 0) };
}

/**
 * v3.76.0 데모 정리(mock/demo/purge.js 가 live 에서 부른다 — 재반증 N8 · 5차 R4 구조 재설계): **데모 표지가 있는 것만** 걷어 낸다 —
 *   표지 달린 (vCenter, 날)의 하루 합계(snap_vcday) · VM 행(snap_day)과 표지 달린 항목(snap_item.demo = 1), 그리고 그 표지. 실제 기록이 쓴 날 · 본 항목은 표지가 없다
 *   (commitDay 가 지운다) — 예제 id 를 그대로 쓴 실제 vCenter 의 기록도, 복원으로 등록부가 바뀌어도 지우지 않는다. 몇 번 돌아도 같다(지울 표지가 없으면 쓰지 않는다).
 *   시작일('started')은 남은 기록의 첫 날로 고친다(남은 기록이 없으면 지운다 — 다음 기록이 다시 정한다). **DB 파일이 없으면 만들지 않는다**.
 *   (vCenter, 날) 묶음마다 한 트랜잭션 · 시간 기준 양보(perf-db) · 재반증 3차 E1: 묶음마다 `shouldStop`(다시 mock 이 됐다)을 본다 — 멈추면 `stopped: true`
 *   (지운 만큼은 시작일을 고친다 — 남은 표지는 다음 정리가 본다).
 * @param {{shouldStop?:()=>boolean, batch?:number}} [o]
 * 재반증 7차 Y2: DB 를 못 열면 null('나중에')이 아니라 `{ error }` — null 은 정리 횟수 상한을 풀어 그 기동 내내 60초마다 다시 돌았다(조용히).
 * @returns {Promise<{rows:number, stopped?:boolean}|{error:string}>} 지운 행 수 · DB 를 못 열면 error
 */
export async function purgeDemoSnapHist({ shouldStop = null, batch = 50 } = {}) {
  if (!impl && fileMissing(DB_PATH)) return { rows: 0 };
  const x = await getSnapHistDb();
  if (!x) return { error: 'snap-history DB 를 열지 못함' };
  const { db, st } = x;
  if (!st.anyDemoDay.get() && !st.anyDemoItem.get()) return { rows: 0 };   // 빠른 길 — 표지가 없으면 읽기 두 번뿐
  const stop = () => { try { return typeof shouldStop === 'function' && shouldStop() === true; } catch { return true; } };   // 판정이 던지면 멈춘다(지우는 쪽이 물러난다)
  const n = Number.isInteger(batch) && batch > 0 ? batch : 50;
  const yielder = createYielder(15);
  let rows = 0; let stopped = false;
  for (;;) {
    if (stop()) { stopped = true; break; }
    const keys = st.demoDays.all(n);
    if (!keys.length) break;
    db.exec('BEGIN');
    try {
      for (const k of keys) {
        rows += Number(st.delDayVc.run(k.day, k.vcenter_id).changes || 0);   // 그 (날, vCenter)의 VM 행 — 다시 기록할 때 쓰는 문장과 같다
        rows += Number(st.purgeDemoVcday.run(k.day, k.vcenter_id).changes || 0);
        st.delDemo.run(k.vcenter_id, k.day);
      }
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* */ } throw e; }
    await yielder();
  }
  if (!stopped) {
    if (stop()) stopped = true;
    else rows += (await chunkedDelete(st.purgeDemoItems, [], { targetMs: 50, maxRows: 0 }))?.deleted || 0;
  }
  if (rows) {
    const first = st.firstAnyDay.get()?.d || null;
    if (first) st.metaSet.run('started', first); else st.metaDel.run('started');
  }
  _gen += 1;
  return { rows, ...(stopped ? { stopped: true } : {}) };
}

export async function snapHistMeta() {
  const x = await getSnapHistDb();
  if (!x) return null;
  return { started: x.st.metaGet.get('started')?.v || null, lastDay: x.st.lastDay.get()?.d || null };
}

/** 읽기 문 묶음(history.js 가 쓴다). DB 가 없으면 null. */
export async function snapHistStmts() {
  const x = await getSnapHistDb();
  return x ? x.st : null;
}
