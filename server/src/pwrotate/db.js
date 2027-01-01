/**
 * pwrotate/db.js — 관리자 비밀번호 일괄 변경의 저장소(`<dbDir|configDir>/pwrotate.db`, node:sqlite). 데모(mock)의 회차 · 원장은 옆의 `pwrotate-demo.db` 에 따로 둔다(demoMode.js).
 *
 * ⚠ 이 DB 는 **없으면 기능을 쓰지 않는다** — 다른 이력 DB 처럼 메모리로 대신하지 않는다(원장을 메모리에만 두면
 *   변경한 값을 잃는다). 열지 못하면 `PwDbUnavailable` 을 던지고 라우트가 503 으로 답한다.
 * ⚠ 비밀 값 열(ledger.cur/prev/plan · op_cands.sealed · ledger_hist.value · ad_links.password)에는 **암호문만** 들어간다 —
 *   쓰는 쪽(ledger.js · ops.js · ad.js)이 `vault.assertSealed` 를 지난 값만 넘긴다. 이 파일은 `SECRET_FILES` 에 등록하지 않는다
 *   (저장 방식 '평문' 전환이 원장을 풀어 쓰지 않게 — 설계 §4-2 E3).
 * 성능 규약(docs/rules/perf-db.md): WAL · 대량 쓰기는 `tx()` 한 트랜잭션 · 진행 중인 open 공유 · 집계 함수는 한 문장에 하나.
 * 내구성: 평소 커밋은 WAL + synchronous=NORMAL(프로세스가 죽어도 남지만 전원 장애 · OS 중단이면 마지막 커밋들이 사라질 수 있다). 서버에 보내기 전에 반드시 남아야 하는
 *   새 값 기록(`ledger.planValues`)만 `txDurable()` — 그 커밋이 디스크까지 내려간 뒤에 돌아온다(v3.141).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { openSqlite, withOpenCleanup, createLockRetry } from '../util/sqliteOpen.js';
import { createYielder } from '../util/timeSlice.js';
import { distrustOldLists } from './adMark.js';
import { fillOldRecs, outdateOld } from './oldRecs.js';
import { demoNow, byMode } from './demoMode.js';

export class PwDbUnavailable extends Error {
  constructor(reason) { super(`비밀번호 변경 저장소를 열 수 없습니다 — ${reason}`); this.code = 'PWROTATE_DB_UNAVAILABLE'; this.status = 503; }
}

/** 지금 모드의 저장소 파일 — 데모와 실제는 파일이 다르다(v3.141 반증 D-13). */
export const pwDbFile = () => (demoNow() ? path.join(config.dbDir || config.configDir, 'pwrotate-demo.db') : path.join(config.dbDir || config.configDir, 'pwrotate.db'));   // 두 이름을 따로 적는다 — `scripts/config-doc.mjs` 가 이 꼴로 파일을 찾는다

// recs = 기록 번호가 **어느 서버의 것인가**(v3.141 — records.js). 원장 · 시도 · 점검 · 회차 대상의 key 가 이 번호다. 줄은 지우지 않는다(정리 대상이 아니다).
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
  CREATE TABLE IF NOT EXISTS recs (
    key TEXT PRIMARY KEY, reg TEXT NOT NULL, host TEXT NOT NULL, vc_uuid TEXT NOT NULL, vc_addr TEXT NOT NULL, vm_uuid TEXT NOT NULL, spot TEXT NOT NULL,
    corp TEXT NOT NULL, place TEXT NOT NULL, name TEXT NOT NULL, port INTEGER NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_recs_reg ON recs (reg);
  CREATE INDEX IF NOT EXISTS idx_recs_spot ON recs (spot) WHERE spot != '';
  CREATE INDEX IF NOT EXISTS idx_recs_host ON recs (host) WHERE host != '';
  CREATE INDEX IF NOT EXISTS idx_recs_unit ON recs (vm_uuid) WHERE vm_uuid != '';
  CREATE TABLE IF NOT EXISTS twins (
    key TEXT NOT NULL, other TEXT NOT NULL, named INTEGER NOT NULL, cur INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (key, other)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS idx_twins_other ON twins (other);
  CREATE TABLE IF NOT EXISTS ops (
    id TEXT PRIMARY KEY, campaign TEXT NOT NULL, kind TEXT NOT NULL, scope TEXT NOT NULL, title TEXT,
    status TEXT NOT NULL, phase TEXT NOT NULL, wave INTEGER NOT NULL DEFAULT -1, cfg TEXT NOT NULL,
    created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER,
    digest TEXT, approvals TEXT, note TEXT, req TEXT, filled INTEGER, shared_left TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ops_created ON ops (created_at);
  CREATE TABLE IF NOT EXISTS op_cands (
    op_id TEXT NOT NULL, idx INTEGER NOT NULL, account TEXT, fp TEXT NOT NULL, sealed TEXT NOT NULL, PRIMARY KEY (op_id, idx)
  );
  CREATE TABLE IF NOT EXISTS op_targets (
    op_id TEXT NOT NULL, key TEXT NOT NULL, seq INTEGER NOT NULL, corp TEXT NOT NULL, exec TEXT NOT NULL, kind TEXT NOT NULL, channel TEXT NOT NULL,
    name TEXT, ip TEXT, ref TEXT, ad TEXT, wave INTEGER NOT NULL DEFAULT -1, pilot INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL, reason TEXT, detail TEXT, login_account TEXT, escalation TEXT, accounts TEXT, combo TEXT,
    pre_state TEXT, pre_reason TEXT, pre_at INTEGER,
    started_at INTEGER, sent_at INTEGER, done_at INTEGER, ms INTEGER, hint TEXT, reason_prev TEXT, re_at INTEGER, approved INTEGER, edge_unsaved TEXT, edge_by TEXT, edge_kept TEXT,
    PRIMARY KEY (op_id, key)
  );
  CREATE INDEX IF NOT EXISTS idx_opt_corp ON op_targets (op_id, corp, wave, state);
  CREATE INDEX IF NOT EXISTS idx_opt_key ON op_targets (key);
  CREATE INDEX IF NOT EXISTS idx_opt_done ON op_targets (op_id, wave, done_at);
  CREATE TABLE IF NOT EXISTS ledger (
    key TEXT NOT NULL, account TEXT NOT NULL, name TEXT, ip TEXT, corp TEXT, kind TEXT, others TEXT,
    cur TEXT, prev TEXT, plan TEXT, plan_op TEXT, phase TEXT NOT NULL, campaign TEXT,
    changed_at INTEGER, verified_at INTEGER, updated_at INTEGER NOT NULL, seen TEXT, past TEXT, doubt INTEGER, doubt_near INTEGER, how TEXT, addr TEXT,
    PRIMARY KEY (key, account)
  );
  CREATE INDEX IF NOT EXISTS idx_ledger_corp ON ledger (corp);
  CREATE INDEX IF NOT EXISTS idx_ledger_ip ON ledger (ip, corp) WHERE ip != '' AND corp != '';
  CREATE INDEX IF NOT EXISTS idx_ledger_plan_key ON ledger (plan_op, key) WHERE plan_op IS NOT NULL;
  CREATE TABLE IF NOT EXISTS ledger_stale (
    key TEXT NOT NULL, account TEXT NOT NULL, ts INTEGER NOT NULL, op_id TEXT, why TEXT, login INTEGER,
    PRIMARY KEY (key, account)
  );
  CREATE TABLE IF NOT EXISTS reverify_sent (
    key TEXT NOT NULL, account TEXT NOT NULL, fp TEXT NOT NULL, ts INTEGER NOT NULL, op_id TEXT,
    PRIMARY KEY (key, account, fp)
  );
  CREATE TABLE IF NOT EXISTS ledger_hist (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, key TEXT NOT NULL, account TEXT NOT NULL,
    op_id TEXT, event TEXT NOT NULL, value TEXT, by TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_hist_key ON ledger_hist (key, account, ts);
  CREATE INDEX IF NOT EXISTS idx_hist_ts ON ledger_hist (ts);
  CREATE INDEX IF NOT EXISTS idx_hist_op ON ledger_hist (op_id, key);
  CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, key TEXT NOT NULL, account TEXT NOT NULL, fp TEXT NOT NULL, result TEXT NOT NULL, op_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_att_key ON attempts (key, ts);
  CREATE INDEX IF NOT EXISTS idx_att_ts ON attempts (ts);
  CREATE TABLE IF NOT EXISTS attempt_holds (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, batch TEXT NOT NULL, op_id TEXT, key TEXT NOT NULL, account TEXT NOT NULL, fp TEXT NOT NULL, kind TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hold_key ON attempt_holds (key, ts);
  CREATE INDEX IF NOT EXISTS idx_hold_batch ON attempt_holds (batch);
  CREATE INDEX IF NOT EXISTS idx_hold_ts ON attempt_holds (kind, ts);
  CREATE TABLE IF NOT EXISTS survey (
    key TEXT PRIMARY KEY, ts INTEGER NOT NULL, corp TEXT, kind TEXT, name TEXT, ip TEXT, family TEXT,
    login TEXT, account TEXT, escalation TEXT, cls TEXT, is_local INTEGER, is_dc INTEGER, is_admin INTEGER,
    builtin_admin TEXT, accounts TEXT, reason TEXT, op_id TEXT, combo TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_survey_corp ON survey (corp);
  CREATE TABLE IF NOT EXISTS extra_targets (
    id TEXT PRIMARY KEY, corp TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL, port INTEGER, agent TEXT, note TEXT, created_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS seen_base (kind TEXT NOT NULL, src TEXT NOT NULL, corp TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, src, corp));
  CREATE TABLE IF NOT EXISTS seen_targets (key TEXT PRIMARY KEY, kind TEXT NOT NULL, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, late INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS marks (key TEXT PRIMARY KEY, kind TEXT, laps INTEGER, note TEXT, by TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS ad_links (
    corp TEXT PRIMARY KEY, cfg TEXT NOT NULL, password TEXT, updated_at INTEGER, last_at INTEGER, last_ok INTEGER, last_reason TEXT, complete INTEGER, count INTEGER
  );
  CREATE TABLE IF NOT EXISTS ad_computers (
    corp TEXT NOT NULL, name TEXT NOT NULL, dns TEXT, os TEXT, last_logon INTEGER, disabled INTEGER, dc INTEGER, laps INTEGER, PRIMARY KEY (corp, name)
  );
`;

/**
 * 나중에 더한 칸(이미 만들어진 DB 에는 `CREATE TABLE IF NOT EXISTS` 가 칸을 더해 주지 않는다) — 없을 때만 더한다. 옛 판은 이 칸들을 모르고도 그대로 돈다(이름 붙인 INSERT · SELECT *).
 *  · op_targets.hint        — 대상 행의 표지(v3.118: 'twin' = '같은 서버의 다른 통로에서 이미 변경됨' 메모가 붙은 불일치 · 화면 배지와 차단기 중립이 이 칸만 본다)
 *  · op_targets.reason_prev — 사유를 잠깐 덮을 때(검증의 `via-rejected`) 덮기 전 사유(풀리면 되돌린다). 덮는 것은 runner.js `WAIT_REASONS` 다: `via-rejected` · `no-via` · `other-vcenter` · `target-gone` · 실행할 곳을 못 정한 까닭(`exec-…` · `other-server` — 결과를 모르는 서버에 할 일을 말한다)
 *  · op_targets.re_at       — 재검증이 이 서버를 **더 보지 않기로 한** 시각(v3.141): 통과 · 거부 · 값을 넣었지만 결론이 없음(자동은 두 번 넣지 않는다) · 다른 등록에서 바뀐 것을 앎 · 끝난 재검증의 나머지. 닿지 못한 서버만 비어 있어 주기 재검증이 다시 본다
 *  · ops.req                — 만들기 요청의 표지(v3.141 — 응답을 받지 못해 같은 요청을 다시 보내면 회차를 또 만들지 않는다)
 *  · op_targets.approved    — 어떤 시작으로 단계에 넣었나(approval.js): 1 = 다른 사람의 승인을 받음 · 0 = 2인 승인이 꺼져 있었음 · 2 = 승인 없이 · 비어 있음 = 단계에 넣지 않음, 또는 이 칸을 모르는 앞 판이 넣음(`fillApproved` 가 채운다)
 *  · ledger_stale.why       — 그 현재 값을 믿지 않는 까닭: 'elsewhere' = 같은 서버의 다른 줄에서 바꿈(`ledger.commitVerified`) · 'other-server' = 이 번호가 전에 가리키던 다른 서버의 값(oldRecs.js) · 비어 있음 = 이 서버가 거부함
 *  · ledger_stale.login     — 'elsewhere' 의 근거: 때 = 다른 줄의 회차가 **다른 값으로 로그인됐다**고 안 때(사람이 서버에서 바꿨다 — 되돌렸을 수도 있어, 사람이 누른 재검증은 한 번 넣어 본다. `ts` 와 다르면 그 뒤에 거부됐다) · 비어 있음 = 이 포탈이 다른 줄에서 바꿔 확인했다(stale.js)
 *  · attempt_holds.put_at   — 보류를 **적은 때**. `ts` 는 답을 기다리는 시한의 끝이라, 그 전에 끝난 확인보다 뒤로 읽힌다 — 확정과의 앞뒤는 이 칸으로 견준다(ledger.js autoHold). 비어 있음 = 답을 기다리기를 그쳐 `ts` 가 실제 때다
 *  · ops.filled             — 앞 판이 만든 회차의 자료가 어느 서버의 것인지 가렸는가(oldRecs.js): 비어 있음 = 아직 · 1 = 물리 서버 · iDRAC 까지 · 2 = 끝(새 판이 만든 회차는 처음부터 2)
 *  · ops.shared_left         — 닫을 때 새 값으로 갱신하지 못한 공통 계정의 번호(JSON 배열 — 회차 메모 ‘회차를 닫을 때 공통 계정 …’ 의 짝 · '?' = 어느 계정인지 모름 · 비어 있음 = 남긴 것이 없거나 이 칸이 없던 판의 회차). 화면에 내보내지 않는다(credsync.js)
 *  · ledger.seen             — `<회차>|<지문들>`: 원장에 확정하는 순간 포탈의 저장 계정에 있던 값의 지문(‘?’ = 못 읽음 · ‘?’ 뒤에 지문이 붙으면 같은 서버인지 몰라 적지 않고 둔 자리의 값 · ‘?=’ 는 앞 회차에서 이어받은 앞 비밀번호). 앞에 ‘=’ 가 있거나 지문이 비면 포탈에 적은 것을 확인함 · ‘~’ 면 적지 않고 둔 자리만 남음 · NULL 이나 다른 회차의 것이면 모름(ledger.js seenFps)
 *  · ledger.past             — 이 계정이 지나온 값들의 지문(새것부터 · 원장의 이전 값은 한 세대뿐이라 두 회차 전의 백업을 되돌린 것을 몰랐다 — ledger.js pastFps)
 *  · ledger.others           — 그 주소에 다른 VM 이 보이는 동안 포탈의 저장 자리에 있던 값들의 지문(새것부터 — 회차와 상관없이 남는다). 그 값이 든 자리는 이 계정의 로그인으로 확인된 값이 아니면 덮지 않는다(ledger.js addOthers · unsaved.js theirs)
 *  · ledger.doubt            — 그 현재 값이 **바뀌었을 수 있다**고 안 때(stale.js): 같은 서버일 수 있는 다른 기록(전에 같은 서버였다 · 주소만 같다 · 포트나 담당 엣지만 다르다 — `records.maybeIn`)에서 이 계정을 바꿨다. 보이기만 하고 실행의 판정에는 쓰지 않는다. 새로 검증되거나 그 값이 통하면 비운다
 *  · ledger.doubt_near       — 그 의심의 근거: 1 = 같은 서버일 수 있을 뿐인 기록뿐(주소만 같다 · 포트나 담당 엣지만 다르다) · 비어 있음 = 전에 같은 서버였던 기록, 또는 이 칸이 없던 판이 적음 — 이때는 그 값을 다른 번호의 기록에 후보로 내주지 않고, 저장된 값과 견주지도 않는다(`stale.DOUBTED_KIN`)
 *  · ledger.how              — `<변경 시각>|<방식>`: 지금 값을 어떤 방식으로 만들었는가(정책 준수 현황 — policyView.js). 변경 시각이 다르면 믿지 않고 이력에서 다시 찾는다
 *  · ledger.addr             — `<변경 시각>|<주소>`: 지금 값을 넣은 곳(정책 준수 현황 — 등록 주소가 그 뒤 다른 서버로 바뀌었는지). `ledger.ip` 는 새 회차의 예정이 덮어 쓰므로 여기에 쓰지 못한다. 변경 시각이 다르면 믿지 않고 이력의 회차에서 다시 찾는다
 *  · seen_targets.addr · addr_at · addr_ok — 마지막으로 본 주소 · 그 주소로 **바뀐** 때(처음 본 주소면 NULL) · 그 주소로 있는 것을 마지막으로 본 때(하루 한 번). 꺼진 VM 의 주소와, 등록 항목의 주소를 그 뒤에 고쳤는지를 안다(정책 준수 현황)
 *  · op_targets.edge_unsaved — 법인 엣지가 자기 등록부에 적지 못한 계정(JSON — 계정 → 까닭 코드 · 값 없음) · '' = 엣지가 모두 적었다고 답함 · NULL = 모름(이 칸을 모르는 엣지 · 옛 회차)
 *  · op_targets.edge_by     — 위의 것을 알려 온 엣지(v3.141). 담당이 중앙이나 다른 엣지로 바뀌면 앞 엣지가 말한 것은 세지 않는다(unsaved.js toldHere) · NULL = 앞 판이 적음
 *  · op_targets.edge_kept   — 그 앞의 담당 엣지들이 알려 온 채 남은 것(JSON — [[엣지, {계정: 까닭}], …]). 담당이 돌아오면 다시 그 엣지의 일이다
 */
const ADDED_COLUMNS = Object.freeze([['op_targets', 'hint', 'TEXT'], ['op_targets', 'reason_prev', 'TEXT'], ['op_targets', 're_at', 'INTEGER'], ['op_targets', 'approved', 'INTEGER'], ['ops', 'req', 'TEXT'], ['ops', 'filled', 'INTEGER'], ['ops', 'typed', 'TEXT'], ['ops', 'shared_left', 'TEXT'], ['ledger_stale', 'why', 'TEXT'], ['ledger_stale', 'login', 'INTEGER'], ['attempt_holds', 'put_at', 'INTEGER'], ['ledger', 'others', 'TEXT'],
  ['op_targets', 'edge_unsaved', 'TEXT'], ['op_targets', 'edge_by', 'TEXT'], ['op_targets', 'edge_kept', 'TEXT'], ['ledger', 'seen', 'TEXT'], ['ledger', 'past', 'TEXT'], ['ledger', 'doubt', 'INTEGER'], ['ledger', 'doubt_near', 'INTEGER'], ['ledger', 'how', 'TEXT'], ['ledger', 'addr', 'TEXT'], ['seen_targets', 'addr', 'TEXT'], ['seen_targets', 'addr_at', 'INTEGER'], ['seen_targets', 'addr_ok', 'INTEGER']]);
function addColumns(conn) {
  const have = new Map();
  for (const [table, col, type] of ADDED_COLUMNS) {
    if (!have.has(table)) have.set(table, new Set(conn.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name)));
    if (have.get(table).has(col)) continue;
    conn.exec('BEGIN IMMEDIATE');
    try { conn.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`); conn.exec('COMMIT'); }
    catch (e) { try { conn.exec('ROLLBACK'); } catch { /* 이미 되돌려짐 */ } throw e; }
  }
}
/** 단계에 들어 있는데 승인 표지가 빈 줄 — 새 판은 넣을 때 언제나 적으므로 앞 판이 넣은 것이다. 색인이 있는 조건 그대로 쓴다(보통은 한 줄도 없다). */
const UNMARKED = 'wave >= 0 AND approved IS NULL';
/**
 * 앞 판이 단계에 넣은 서버의 승인 표지를 채운다 — 승인받은 단계의 서버까지 '승인 없이 바꾼 서버' 로 세면, 올린 뒤 같은 작전의 시험 단계마다 승인을 요구한다.
 *   마지막 단계는 그 판에서도 승인을 받아야만 시작됐고(닫을 때 승인 기록은 지워진다), 앞 단계를 승인받은 회차는 남아 있는 승인 기록으로 안다. 그 밖은 승인 없이다.
 *   열 때마다 본다 — 앞 판으로 되돌린 동안 시작한 단계도 있다(재현: 칸을 더할 때 한 번만 채우던 판은 승인받아 바꾼 서버를 승인 없이 바꾼 것으로 셌다).
 *   회차마다 한 트랜잭션 — 큰 회차 여럿을 한 번에 고치면 여는 동안 포탈이 멈춘다(실측 2만 대 다섯 회차 0.4초). 도중에 끊기면 남은 빈 줄은 다음에 열 때 채운다.
 */
async function fillApproved(conn) {
  const ids = conn.prepare(`SELECT DISTINCT op_id FROM op_targets WHERE ${UNMARKED}`).all().map((r) => r.op_id); if (!ids.length) return;
  const parse = (text) => { try { return JSON.parse(text || 'null'); } catch { return null; } };
  const read = conn.prepare('SELECT cfg, approvals FROM ops WHERE id = ?'); const mark = conn.prepare(`UPDATE op_targets SET approved = ? WHERE op_id = ? AND ${UNMARKED} AND (wave >= ? OR wave = ?)`);
  const pause = createYielder();
  for (const id of ids) {
    await pause(); conn.exec('BEGIN IMMEDIATE');
    try {
      const o = read.get(id); const set = parse(o?.cfg)?.settings; const ap = parse(o?.approvals); const last = Array.isArray(set?.waves) ? set.waves.length : null;
      if (set?.twoPerson === false) mark.run(0, id, 0, 0);
      else if (last !== null) mark.run(1, id, last, ap?.approvedAt && Number.isInteger(ap.wave) ? ap.wave : last);
      mark.run(2, id, 0, 0);
      conn.exec('COMMIT');
    } catch (e) { try { conn.exec('ROLLBACK'); } catch { /* 이미 되돌려짐 */ } throw e; }
  }
}

/** 모드마다 하나 — db: 연결 · opening: 진행 중인 open 공유(arch2580 — 같은 파일에 핸들이 둘 생기지 않게) · lock: 잠긴 파일을 다시 열기까지의 쉼. */
const slot = byMode(() => ({ db: null, opening: null, lock: createLockRetry(30_000) }));

function wrap(conn) {
  const cache = new Map();
  const q = (sql) => { let s = cache.get(sql); if (!s) { s = conn.prepare(sql); cache.set(sql, s); } return s; };
  let depth = 0;
  const api = {
    conn,
    run: (sql, ...a) => q(sql).run(...a),
    get: (sql, ...a) => q(sql).get(...a),
    all: (sql, ...a) => q(sql).all(...a),
    /** 한 트랜잭션으로 묶는다(중첩 호출은 바깥 트랜잭션에 합친다). 던지면 전부 되돌린다. */
    tx(fn) {
      if (depth > 0) return fn();
      conn.exec('BEGIN IMMEDIATE'); depth = 1;
      try { const r = fn(); conn.exec('COMMIT'); return r; }
      catch (e) { try { conn.exec('ROLLBACK'); } catch { /* 이미 되돌려짐 */ } throw e; }
      finally { depth = 0; }
    },
    /**
     * `tx` 와 같되 **커밋이 디스크까지 내려간 뒤에** 돌아온다 — 이 커밋만 synchronous=FULL(v3.141). WAL 은 한 파일이라 앞서 커밋된 것도 함께 내려간다.
     * 왜: 새 값은 서버에 보내기 전에 원장에 남아야 한다. 평소 방식으로는 기록 직후 전원이 나가면 원장에서만 사라지고, 그사이 바뀐 서버의 무작위 값은 되찾을 길이 없었다.
     * 커밋마다 디스크를 기다리므로 잦은 쓰기에는 쓰지 않는다. 동기 방식은 트랜잭션 밖에서만 바꿀 수 있다 — 앞에서 켜고, 던져도 되돌린다.
     * 한계: 이미 열린 트랜잭션 안에서 부르면 바깥에 합치고 **이 약속을 하지 않는다**(커밋은 바깥이 한다). 저장 장치가 쓰기 캐시만 채우고 '썼다' 고 답하는 것은 막지 못한다.
     */
    txDurable(fn) {
      if (depth > 0) return fn();
      const before = Number(conn.prepare('PRAGMA synchronous').get()?.synchronous);
      if (before >= 2) return api.tx(fn);   // 이미 커밋마다 내리는 방식(2 = FULL · 3 = EXTRA)
      conn.exec('PRAGMA synchronous=2');
      try { return api.tx(fn); }
      finally { try { conn.exec(`PRAGMA synchronous=${before === 0 ? 0 : 1}`); } catch { /* 되돌리지 못하면 더 튼튼한 쪽으로 남는다(느려질 뿐이다) */ } }
    },
  };
  return api;
}

async function openInner(s, file) {
  if (s.db) return s.db;
  if (s.lock.blocked()) throw new PwDbUnavailable(s.lock.note() || 'DB 파일이 잠겨 있습니다');
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); }
  catch (e) { throw new PwDbUnavailable(`이 Node 에 SQLite 모듈이 없습니다(${String(e.message).slice(0, 80)})`); }
  try {
    return await withOpenCleanup(async () => {
      const conn = openSqlite(new DatabaseSync(file));   // 0600 + busy_timeout + WAL
      try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
      conn.exec(SCHEMA);
      addColumns(conn);
      conn.exec('CREATE INDEX IF NOT EXISTS idx_ops_req ON ops (req) WHERE req IS NOT NULL');   // 나중에 더한 칸의 색인 — 칸이 생긴 뒤에
      conn.exec(`CREATE INDEX IF NOT EXISTS idx_opt_unmarked ON op_targets (op_id) WHERE ${UNMARKED}`); await fillApproved(conn);
      // '검증됨' 은 검증 시각이 있는 줄만이다(v3.141 — `ledger.dropPlanSync`). 앞 판은 현재 값이 있다는 것만으로 '검증됨' 이라 적었다 — 한 번도 바꾸지 못한 서버가 그렇게 남아 있다
      conn.exec("UPDATE ledger SET phase = 'none' WHERE phase = 'verified' AND verified_at IS NULL");
      const api = wrap(conn);
      distrustOldLists(api);   // 이전 판이 저장한 AD 목록의 '끝까지 읽음' 을 내린다 — 대상 목록이 이 칸을 그대로 읽는다(adMark.js · v3.141 반증 D-9). 던지면 열지 않은 것이라 연결을 두기 전에
      await fillOldRecs(api); await outdateOld(api);   // 앞 판이 적은 자료가 어느 서버의 것인지 · 그것이 바꾼 서버의 다른 기록에 남은 옛 값 — 누가 원장을 읽거나 회차를 이어 하기 전에(oldRecs.js). 그 사이 부른 쪽은 `s.opening` 을 기다린다
      s.db = api;
      s.lock.ok();
      return api;
    });
  } catch (e) {
    if (s.lock.onFail(e)) throw new PwDbUnavailable('DB 파일이 잠겨 있습니다(30초 뒤 다시 엽니다)');
    throw new PwDbUnavailable(String(e.message || e).slice(0, 160));
  }
}

/** DB 핸들. 열지 못하면 PwDbUnavailable 을 던진다. */
export async function pwDb() {
  const s = slot();
  if (s.db) return s.db;
  if (!s.opening) s.opening = openInner(s, pwDbFile()).finally(() => { s.opening = null; });
  return s.opening;
}

export const jparse = (s, d = null) => { if (s == null || s === '') return d; try { return JSON.parse(s); } catch { return d; } };

export const opError = (status, reason, extra = {}) => Object.assign(new Error(reason), { status, expose: true, ...extra });
/** 회차 한 줄(설정 · 승인은 풀어서) — 설정은 **만들 때 값 그대로**다. 회차를 돌리고 보이는 코드는 `ops.opRow` 를 쓴다(그 사이 조인 보호 설정을 함께 건다). ops.js 가 아니라 여기 둔다 — 저장 계정 갱신(credsync.js)도 읽는데, ops.js 는 화면 판정(unsaved.js)을 거쳐 credsync.js 로 되돌아온다. */
export async function opRowRaw(id) {
  const db = await pwDb();
  const r = db.get('SELECT * FROM ops WHERE id = ?', String(id || ''));
  if (!r) throw opError(404, '없는 회차입니다');
  const { typed: _typed, ...rest } = r;   // 승인 분모의 재료(번호 목록 — 수만 개일 수 있다)는 `approval.typedTotals` 가 저장소 안에서만 센다
  return { ...rest, cfg: jparse(r.cfg, {}), approvals: jparse(r.approvals, null) };
}

/** 테스트 전용 — 핸들(두 모드 것 모두)을 닫고 잊는다. */
export function _closePwDbForTest() { for (const s of slot.all()) { try { s.db?.conn.close(); } catch { /* */ } s.db = null; s.opening = null; s.lock.ok(); } }
