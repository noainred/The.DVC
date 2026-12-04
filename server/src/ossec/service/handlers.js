/**
 * ossec/service/handlers.js — 보안 서비스의 호출 다섯 가지(health · run · ingest · query · config).
 *
 * 1차 구성(설계 §5-14 '나' · 결정 42): 포탈 프로세스가 인벤토리 · 계정을 가지고 대상에서 **고정 스크립트**를 돌린 뒤,
 * 출력 원문을 이 서비스에 넘긴다(`ingest`). **해석 · 판정 · 저장 · 집계는 여기서만** 한다 — 포탈은 출력을 해석하지 않는다.
 * 목업 ㉔ 은 '보안 → 포탈: 고정 스크립트 실행 요청' 을 그렸으나, 1차는 실행 시점을 포탈의 스케줄러가 정한다(인벤토리 · 계정 · 정지 기록이
 * 포탈에 있다). 계정이 보안 서비스로 오지 않는다는 성질은 같다 — README §5-14 '1차 구현에서 달라진 것'.
 *
 * 범위: 포탈이 사용자의 범위(scope.vcenters — null 이면 전체)와 관리자 판본 여부(detail)를 붙여 묻는다. 이 서비스는 그 범위로
 * 자르고, detail 이 아니면 대상 이름이 든 목록을 내지 않는다(결정 3 — 이름 · 읽은 값은 관리자만).
 */
import { parseOutput, classifyNoOutput, runAsAdmin, cleanValue } from '../parse.js';
import { judgeTarget, summarize, applyExceptions, SCORE_MIN_RATIO } from '../judge.js';
import { CHECKS, checkById, AREAS } from '../catalog.js';
import { normalizeConfig, applyConfigOp, configScopeOf, TARGET_ID_RE, VC_ID_RE, MAX_DAYS, LIMITS } from '../config.js';
import { NONCE_RE } from '../script.js';
import { LIFECYCLE_SOURCE } from '../lifecycle.js';
import { pruneHistory, pruneGone, HISTORY_KEEP_DAYS } from './db.js';
import { createHash } from 'node:crypto';

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const FAILING_MAX = 500;        // 항목 상세의 실패 대상 목록 상한
const TARGETS_PAGE_MAX = 500;   // 대상별 목록 한 쪽 상한
/** 화면이 글로 쓰는 상수 — 화면에 숫자를 박지 않는다(루트 CLAUDE.md · 5축 4-3). */
const LIMITS_VIEW = Object.freeze({ checks: CHECKS.length, scoreMinRatio: SCORE_MIN_RATIO, targetsPageMax: TARGETS_PAGE_MAX, failingMax: FAILING_MAX, maxDays: MAX_DAYS, reasonMax: LIMITS.reason });
export const TRIGGERS = Object.freeze(['manual', 'schedule']);
/** 포탈 쪽 실행기가 보내는 실패 코드 → 화면 글. 모르는 코드는 '실행 실패'. */
export const FAILURE_TEXT = Object.freeze({
  'no-creds': '게스트 계정 없음',
  'guest-auth': '게스트 계정 인증 실패',
  'auth-stopped': '게스트 계정 인증 실패 — 재시도 멈춤(계정을 고친 뒤 지금 점검)',
  breaker: '같은 계정의 거부가 이어져 이번 회차에서 건너뜀',
  tools: 'VMware Tools 응답 없음',
  timeout: '시한 초과',
  'vc-login': 'vCenter 로그인 실패',
  'vc-auth-stopped': 'vCenter 인증 실패로 정지 중',
  'out-blocked': '출력 폴더 자리를 다른 계정이 먼저 차지함(게스트 임시 폴더 확인)',
  error: '실행 실패',
});
const PARSE_TEXT = Object.freeze({
  'execution-policy': 'Windows 실행 정책이 점검 스크립트를 막음',
  empty: '출력 없음',
  'missing-shell': '셸 · 파워셸을 찾지 못함',
  permission: '실행 권한 거부',
  unknown: '출력을 해석하지 못함',
  // 표준 출력에 글이 있는데 머리 줄이 없다 — '출력 없음' 이 아니다(dbg1 f1-11)
  'no-header': '출력을 해석하지 못함(점검 머리 줄 없음)',
  'nonce-mismatch': '다른 회차의 출력(버림)',
  'os-mismatch': 'OS 가 인벤토리와 다름',
});
const bad = (msg, status = 400, code = 'invalid') => Object.assign(new Error(msg), { status, code });
const intOrNull = (v) => (Number.isSafeInteger(v) ? v : null);
// 판정 직후 항목(result)과 저장된 항목(r — 짧은 키)은 모양이 다르다 — 둘을 섞어 쓰면 '지난번 실패' 가 늘 비어 '새로 실패' 가 거짓이 된다(시험 ④ 가 잡음).
const failsOf = (items) => items.filter((i) => i.result === 'fail').map((i) => i.id).join(',');
const storedFailsOf = (items) => items.filter((i) => i.r === 'fail').map((i) => i.id).join(',');
const parseItems = (s) => { try { const a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch { return []; } };
const DAY_MS = 86_400_000;
/** 이력 · 범위 밖 정리 — 적재 N건마다(기동 첫 틱 아님) 또는 마지막 정리 뒤 하루가 지났고 프로세스가 뜬 지 10분이 지났으면(dbg1 a13 · f1-4). */
export const PRUNE_EVERY_INGESTS = 500;
export const PRUNE_MIN_UPTIME_MS = 10 * 60_000;
const PRUNE_KV = 'prunedAt';
/** 조회 캐시 키 — 범위 · 인자 전체를 해시(dbg1 a3: '범위 없음' 의 '*' 와 범위 {'*'} 가 같은 키였다 · a4: 400자에서 잘라 다른 요청이 같은 키였다). */
const memoKey = (view, scope, params) => `${view}|${createHash('sha256').update(JSON.stringify([scope ? [...scope].sort() : null, params ?? null])).digest('hex')}`;

function validTarget(t) {
  if (!t || typeof t !== 'object') throw bad('대상이 없습니다');
  const id = String(t.id ?? '');
  if (!TARGET_ID_RE.test(id)) throw bad('대상 id 형식이 아닙니다');
  const vcenterId = String(t.vcenterId ?? '');
  if (!VC_ID_RE.test(vcenterId)) throw bad('vCenter id 형식이 아닙니다');
  if (!['linux', 'windows'].includes(t.os)) throw bad('OS 는 linux · windows 뿐입니다');
  if (!['vm', 'bm'].includes(t.kind)) throw bad('종류는 vm · bm 뿐입니다');
  return { id, vcenterId, os: t.os, kind: t.kind, name: cleanValue(t.name).slice(0, 200) || id, guestOS: cleanValue(t.guestOS).slice(0, 120), idStable: t.idStable !== false };
}
function scopeOf(s) {
  if (s == null || s.vcenters == null) return null;
  if (!Array.isArray(s.vcenters) || s.vcenters.length > 1000) throw bad('범위 형식이 아닙니다');
  return new Set(s.vcenters.filter((v) => typeof v === 'string' && VC_ID_RE.test(v)));
}

export function createHandlers({ db, now = () => Date.now(), app = '', startedAt = Date.now(), dbBytes = () => null }) {
  const st = {
    getCfg: db.prepare("SELECT v FROM kv WHERE k = 'config'"),
    putCfg: db.prepare("INSERT INTO kv (k, v, at) VALUES ('config', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at"),
    prev: db.prepare('SELECT score, at, items, state, admin, prev_score, prev_at, prev_fails, prev_items FROM latest WHERE target_id = ?'),
    upLatest: db.prepare(`INSERT INTO latest (target_id, vcenter_id, name, os, kind, guest_os, id_stable, run_id, at, ms, state, reason, admin, score, score_state,
        pass, fail, na, unread, exception, high_fail, items, prev_score, prev_at, prev_fails, ignored, prev_items, gone_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(target_id) DO UPDATE SET vcenter_id = excluded.vcenter_id, name = excluded.name, os = excluded.os, kind = excluded.kind, guest_os = excluded.guest_os,
        id_stable = excluded.id_stable, run_id = excluded.run_id, at = excluded.at, ms = excluded.ms, state = excluded.state, reason = excluded.reason, admin = excluded.admin,
        score = excluded.score, score_state = excluded.score_state, pass = excluded.pass, fail = excluded.fail, na = excluded.na, unread = excluded.unread,
        exception = excluded.exception, high_fail = excluded.high_fail, items = excluded.items, prev_score = excluded.prev_score, prev_at = excluded.prev_at,
        prev_fails = excluded.prev_fails, ignored = excluded.ignored, prev_items = excluded.prev_items, gone_at = NULL`),
    hist: db.prepare('INSERT INTO history (target_id, at, run_id, state, score, pass, fail, high_fail, fails, score_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    idsOfVc: db.prepare('SELECT target_id, gone_at FROM latest WHERE vcenter_id = ?'),
    vcIds: db.prepare('SELECT DISTINCT vcenter_id FROM latest'),
    setGone: db.prepare('UPDATE latest SET gone_at = ? WHERE target_id = ? AND gone_at IS NULL'),
    clearGone: db.prepare('UPDATE latest SET gone_at = NULL WHERE target_id = ? AND gone_at IS NOT NULL'),
    runBegin: db.prepare('INSERT INTO runs (id, started, trigger, actor, planned, skipped) VALUES (?, ?, ?, ?, ?, ?)'),
    // 회차는 한 번에 하나(포탈 실행기의 가드) — 새 회차가 시작될 때 끝 기록이 없는 회차는 중간에 멈춘 것이다(포탈 재시작 등).
    // 끝 시각은 모르므로 비워 두고 사유만 적는다(지어낸 끝 시각을 넣지 않는다).
    runAbandon: db.prepare("UPDATE runs SET note = '중단됨 — 끝 기록 없음(포탈이 회차 도중 멈춤)' WHERE finished IS NULL AND id <> ?"),
    runEnd: db.prepare('UPDATE runs SET finished = ?, done = ?, note = ? WHERE id = ? AND finished IS NULL'),
    runOne: db.prepare('SELECT * FROM runs WHERE id = ?'),
    runs: db.prepare('SELECT * FROM runs ORDER BY started DESC LIMIT 20'),
    lastSched: db.prepare("SELECT started FROM runs WHERE trigger = 'schedule' ORDER BY started DESC LIMIT 1"),
    latestGoneAll: db.prepare('SELECT * FROM latest WHERE gone_at IS NOT NULL'),
    liveOfVc: db.prepare('SELECT * FROM latest WHERE gone_at IS NULL AND vcenter_id = ?'),
    // 범위 안 행의 id 만(항목 JSON 없이 — idx_latest_gone 이 덮는다) — health 의 점검한 대상 수
    liveIds: db.prepare('SELECT target_id, vcenter_id FROM latest WHERE gone_at IS NULL'),
    // 범위 안 행만(dbg1 f1-3 — 범위 밖 행이 쌓여도 조회가 그 항목 JSON 을 읽지 않게 · idx_latest_gone) · 범위 밖은 이름 없이 수만 센다
    latestLive: db.prepare('SELECT * FROM latest WHERE gone_at IS NULL'),
    goneIds: db.prepare('SELECT target_id, vcenter_id FROM latest WHERE gone_at IS NOT NULL'),
    osOf: db.prepare('SELECT os FROM latest WHERE target_id = ?'),
    getKv: db.prepare('SELECT v FROM kv WHERE k = ?'),
    putKv: db.prepare('INSERT INTO kv (k, v, at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at'),
    latestOne: db.prepare('SELECT * FROM latest WHERE target_id = ?'),
    histOf: db.prepare('SELECT at, state, score, pass, fail, high_fail, score_state FROM history WHERE target_id = ? ORDER BY at DESC LIMIT 12'),
    // 집계 함수는 한 문장에 하나(루트 CLAUDE.md 성능 규칙 — MIN · MAX 단독은 색인 한 번).
    lastAt: db.prepare('SELECT MAX(at) AS last FROM latest'),
  };
  let lastIngestAt = null;
  let ingestTick = 0;
  /*
   * 조회 캐시(반증 4ⓒ — 6천 대면 현황 · 항목별 한 번에 70ms 안팎 · 뷰어가 잇달아 부르면 health 가 시한을 넘겨 감시가 자식을 끝냈다).
   * 세대(gen)가 바뀌면(결과 · 회차 · 설정 · 범위 알림) 버린다 · 예외 만료처럼 시각만으로 바뀌는 것은 MEMO_MS 로 따라간다.
   */
  const MEMO_MS = 10_000;
  let gen = 0;
  const memo = new Map();
  const bump = () => { gen += 1; memo.clear(); };
  const memoized = (key, fn) => {
    const t = now(); const m = memo.get(key);
    if (m && m.gen === gen && t - m.at >= 0 && t - m.at < MEMO_MS) return m.v;
    const v = fn();
    if (memo.size > 200) memo.clear();
    memo.set(key, { v, gen, at: t });
    return v;
  };

  const loadCfg = () => { const r = st.getCfg.get(); let d = null; try { d = r ? JSON.parse(r.v) : null; } catch { d = null; } return normalizeConfig(d); };
  const inScope = (scope) => (r) => !scope || scope.has(r.vcenter_id);
  /** 범위 안(gone_at 없음) 행 — 집계 · 항목별 · 기본 목록. */
  const rowsLive = (scope) => st.latestLive.all().filter(inScope(scope));
  /*
   * 범위 밖 · 뺀 대상 목록 거르기 — 그 행만 읽는다(반증 R7: 모든 행을 읽어 범위 밖 3만에서 488ms).
   *  · 'gone'    : DB 범위 밖(gone_at — SQL) + 설정이 범위를 좁힌 vCenter(끔 · 고른 대상만)의 범위 안 행(vCenter 로 SQL). 고른 대상 · 뺀 대상 판정은 부르는 쪽(eff).
   *  · 'excluded': 설정의 뺀 대상 id 로 한 행씩(기본 키 · 최대 LIMITS.exclusions).
   * 어느 쪽이든 부르는 쪽이 eff 로 같은 판정(gone · excluded)을 다시 걸러 — 결과는 모든 행을 읽고 거르는 것과 같다(시험이 무작위로 대조).
   */
  function rowsFor(stateF, scope, c) {
    if (stateF === 'gone') {
      const out = st.latestGoneAll.all();
      for (const [vc, row] of Object.entries(c.cfg.vcenters)) if (row && row.mode !== 'all') out.push(...st.liveOfVc.all(vc));
      return out.filter(inScope(scope));
    }
    const out = [];
    for (const id of c.excl) { const r = st.latestOne.get(id); if (r) out.push(r); }
    return out.filter(inScope(scope));
  }

  /*
   * ── 조회 때의 판정(5축 점검 1-1 · 1-7 · 1-8 · 1-9) ──────────────────────────────────────────────
   * 저장은 **원래 결과**(예외를 얹기 전)다. 조회마다 지금 설정의 예외를 지금 시각으로 얹는다(judge.js applyExceptions — 코어 하나).
   * 예외가 없는 대상은 저장된 요약 칸을 그대로 쓰고(대부분), 예외가 걸린 대상만 항목을 풀어 다시 센다.
   * 뺀 대상(설정 exclusions — 기한이 지나도 계속 뺌) · 점검 범위 밖(gone_at — 인벤토리에 없음 · 끈 · 위임 vCenter)은 집계에 넣지 않고 따로 센다.
   */
  const toRaw = (json) => parseItems(json).map((it) => ({ id: it.id, result: it.u || it.r, observed: it.o ?? null, ...(it.why ? { reason: it.why } : {}) }));
  function viewCtx() {
    const cfg = loadCfg();
    const ex = new Map();
    for (const e of cfg.exceptions) { if (!ex.has(e.targetId)) ex.set(e.targetId, new Map()); ex.get(e.targetId).set(e.checkId, { until: e.until, reason: e.reason }); }
    // 설정이 정한 범위(끈 vCenter · 고른 대상만에서 고르지 않은 대상)도 조회 때 지금 설정으로(dbg1 f8) — DB 의 gone_at 은 건드리지 않는다
    return { cfg, ex, excl: new Set(cfg.exclusions.map((x) => x.targetId)), outOf: configScopeOf(cfg), now: now() };
  }
  /** 행 하나의 지금 판정 — 요약 칸 · 지난 판정 대비를 예외를 얹어 다시 낸다. */
  function eff(r, c) {
    const exm = c.ex.get(r.target_id);
    const why = Number.isSafeInteger(r.gone_at) ? 'inventory' : c.outOf(r.vcenter_id, r.target_id);
    const out = { ...r, excluded: c.excl.has(r.target_id), gone: !!why, gone_reason: why || null };
    // 'none'(판정 0건)으로 저장된 옛 행도 지금 규칙으로 다시 센다(dbg1 f1-8 — 해당 항목이 있는데 판정 0건이면 '판정 부족')
    if (r.state === 'ok' && (exm || r.exception > 0 || r.score_state === 'none')) {
      const s = summarize(applyExceptions(toRaw(r.items), exm, c.now), { admin: r.admin == null ? null : !!r.admin });
      Object.assign(out, { score: s.score, score_state: s.scoreState, pass: s.pass, fail: s.fail, na: s.na, unread: s.unread, exception: s.exception, high_fail: s.highFail });
    }
    // 지난 점수는 **저장된 지난 점수가 있을 때만** 예외를 얹어 다시 센다 · 없으면 null 그대로(dbg1 a2 · 반증 R2).
    // 이번 회차의 관리자 여부로 다시 세면 관리자 아님이던 지난 회차에 점수가 생겼다. 예외는 원래 결과가 통과 · 실패인 항목에만 얹히고
    // 판정 비율에서 판정으로 세므로(judge.js summarize) 판정 부족 · 관리자 아님 · 판정 없음을 점수로 바꾸지 못한다 — 저장된 지난 점수가
    // 없던 회차는 예외를 얹어도 점수가 없다. 그래서 그 회차의 관리자 여부를 따로 적어 둘 필요가 없다(칸을 두면 옛 판으로 내려 깔았다
    // 다시 올릴 때 낡은 값이 남아 같은 증상이 났다). 저장된 지난 점수가 있으면 그 회차는 관리자 아님이 아니었다(admin 모름으로 셈).
    if (exm && r.prev_items && r.prev_items !== '[]' && Number.isSafeInteger(r.prev_score)) {
      const ps = summarize(applyExceptions(toRaw(r.prev_items), exm, c.now), { admin: null });
      out.prev_score = ps.scoreState === 'ok' ? ps.score : null;
    }
    return out;
  }
  const itemsOf = (r, c) => applyExceptions(toRaw(r.items), c.ex.get(r.target_id), c.now);
  /** 지난 판정의 항목별 결과(예외를 같은 기준으로 얹어) — '새로 실패' 는 지난번 **통과** 였던 항목만(5축 1-9). */
  const prevResOf = (r, c) => new Map(applyExceptions(toRaw(r.prev_items), c.ex.get(r.target_id), c.now).map((i) => [i.id, i.result]));
  const counted = (r) => !r.excluded && !r.gone;

  /*
   * 점검한 대상 수(health.latestCount — 화면 '보안 서비스' 탭의 '점검한 대상 N대') — 현황 totals.targets(범위 없음)와 **같은 뜻**:
   * DB 범위 안(gone_at 없음) · 설정 범위 안(끈 vCenter · 고르지 않은 대상 아님) · 뺀 대상 아님. 전 법인 수라 범위 계정에는 라우트가 가린다.
   * (반증 R8: 주석은 '범위 안만' 인데 설정으로 범위 밖인 대상 · 뺀 대상까지 셌다.) id 두 칸만 읽고(항목 JSON 없음) 조회 캐시를 쓴다.
   */
  const targetCount = () => memoized('health-count', () => {
    const c = viewCtx();
    let n = 0;
    for (const r of st.liveIds.all()) if (!c.excl.has(r.target_id) && !c.outOf(r.vcenter_id, r.target_id)) n += 1;
    return n;
  });
  function health() {
    const la = st.lastAt.get();
    let bytes = null;
    try { bytes = dbBytes(); } catch { bytes = null; }
    const cfg = loadCfg();
    const lr = st.runs.all()[0] || null;
    return { app, pid: process.pid, startedAt, uptimeMs: now() - startedAt, latestCount: targetCount(), lastIngestAt: lastIngestAt ?? intOrNull(la?.last), dbBytes: Number.isSafeInteger(bytes) ? bytes : null,
      historyDays: HISTORY_KEEP_DAYS, configRev: cfg.rev, enabled: cfg.enabled, lastRun: lr ? runView(lr) : null };
  }
  function runView(r) {
    let skipped = {}; try { skipped = JSON.parse(r.skipped); } catch { skipped = {}; }
    return { id: r.id, started: r.started, finished: r.finished ?? null, trigger: r.trigger, actor: r.actor, planned: r.planned, done: r.done, skipped, note: r.note };
  }

  function run(a) {
    const id = String(a.id ?? '');
    if (!RUN_ID_RE.test(id)) throw bad('회차 id 형식이 아닙니다');
    if (a.phase === 'begin') {
      if (!TRIGGERS.includes(a.trigger)) throw bad('회차 종류가 틀렸습니다');
      const planned = Number.isSafeInteger(a.planned) && a.planned >= 0 ? a.planned : 0;
      const skipped = a.skipped && typeof a.skipped === 'object' ? Object.fromEntries(Object.entries(a.skipped).filter(([k, v]) => /^[a-zA-Z]{1,24}$/.test(k) && Number.isSafeInteger(v)).slice(0, 20)) : {};
      st.runAbandon.run(id);
      st.runBegin.run(id, now(), a.trigger, cleanValue(a.actor).slice(0, 80), planned, JSON.stringify(skipped));
      bump();
      return { ok: true };
    }
    if (a.phase === 'end') {
      st.runEnd.run(now(), Number.isSafeInteger(a.done) ? a.done : 0, cleanValue(a.note).slice(0, 300), id);
      bump();
      const r = st.runOne.get(id);
      return r ? runView(r) : null;
    }
    if (a.phase === 'last-schedule') return { started: intOrNull(st.lastSched.get()?.started) };
    if (a.phase === 'present') return present(a);
    throw bad('회차 단계가 틀렸습니다');
  }

  /**
   * 점검 범위 표시(5축 1-7) — 지우지 않는다(지우기 호출 없음). 포탈이 회차 끝에 알린다:
   *  · { vcenterId, ids } — 그 vCenter 를 지금 직접 점검하며 인벤토리가 온전할 때의 대상 전부. 그 vCenter 의 행 중 목록에 없는 것은 '범위 밖'(gone_at), 있으면 푼다.
   *    끈 · 위임된 vCenter 는 ids 가 빈 목록(전부 범위 밖). 수집이 실패 · 오래된 vCenter 는 포탈이 보내지 않는다(모르는 것을 지우지 않게).
   *  · { known } — 등록부에 있는 vCenter 전부. 그 밖 vCenter 의 행은 범위 밖(등록부에서 지운 vCenter).
   * 다시 점검 결과가 들어오면(ingest) 범위 밖 표시는 풀린다.
   */
  function present(a) {
    const at = now();
    let marked = 0; let cleared = 0;
    db.exec('BEGIN');
    try {
      if (Array.isArray(a.known)) {
        if (a.known.length > LIMITS.vcenters * 5 || !a.known.every((v) => typeof v === 'string' && VC_ID_RE.test(v))) throw bad('vCenter 목록 형식이 아닙니다');
        const known = new Set(a.known);
        for (const { vcenter_id: vc } of st.vcIds.all()) {
          if (known.has(vc)) continue;
          for (const r of st.idsOfVc.all(vc)) if (r.gone_at == null) { st.setGone.run(at, r.target_id); marked += 1; }
        }
      } else {
        const vc = String(a.vcenterId ?? '');
        if (!VC_ID_RE.test(vc)) throw bad('vCenter id 형식이 아닙니다');
        if (!Array.isArray(a.ids) || a.ids.length > LIMITS.selected || !a.ids.every((x) => typeof x === 'string' && TARGET_ID_RE.test(x))) throw bad('대상 목록 형식이 아닙니다');
        const ids = new Set(a.ids);
        for (const r of st.idsOfVc.all(vc)) {
          if (ids.has(r.target_id)) { if (r.gone_at != null) { st.clearGone.run(r.target_id); cleared += 1; } }
          else if (r.gone_at == null) { st.setGone.run(at, r.target_id); marked += 1; }
        }
      }
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
    if (marked || cleared) bump();
    return { marked, cleared };
  }

  function ingest(a) {
    const t = validTarget(a.target);
    const runId = String(a.runId ?? '');
    if (!RUN_ID_RE.test(runId)) throw bad('회차 id 형식이 아닙니다');
    const at = now();
    const prev = st.prev.get(t.id) || null;
    const ms = Number.isSafeInteger(a.output?.ms) && a.output.ms >= 0 ? a.output.ms : null;
    let state = 'unread'; let reason = ''; let admin = null; let items = []; let sum = null; let ignored = 0;
    if (a.failure) {
      reason = FAILURE_TEXT[String(a.failure.code)] || FAILURE_TEXT.error;
    } else {
      if (!NONCE_RE.test(String(a.nonce ?? ''))) throw bad('회차 표지 형식이 아닙니다');
      const p = parseOutput(String(a.output?.stdout ?? ''), { os: t.os, nonce: a.nonce });
      ignored = p.ignored;
      if (!p.ok) {
        if (p.reason === 'busy') { state = 'busy'; reason = '점검이 이미 돌고 있음(겹치지 않게 건너뜀)'; }
        else if (p.reason === 'no-header') {
          // 머리 줄이 없다 — 오류 출력으로 이유를 가르되, 오류 출력이 비었는데 표준 출력에 글이 있으면 '출력 없음' 이 아니다(dbg1 f1-11)
          const cls = classifyNoOutput(a.output?.stderr);
          const hasOut = /\S/.test(String(a.output?.stdout ?? '').slice(0, 64_000).replace(/\uFEFF/g, ''));
          reason = cls === 'empty' && hasOut ? PARSE_TEXT['no-header'] : PARSE_TEXT[cls];
        } else reason = PARSE_TEXT[p.reason] || PARSE_TEXT.unknown;
      } else {
        admin = runAsAdmin(p.header);
        items = judgeTarget(p, { os: t.os, now: at });   // 원래 결과 — 예외는 조회 때 얹는다(5축 1-1)
        sum = summarize(items, { admin });
        state = 'ok';
        if (!p.end) reason = p.truncated ? '출력이 길어 잘림(일부 항목 못 읽음)' : '출력이 중간에 끊김(일부 항목 못 읽음)';
      }
    }
    // '지난 점검 대비' 는 지난 **판정된** 회차와 견준다 — 못 읽은 회차가 끼어도 비교 기준이 사라지지 않게
    const prevOk = prev?.state === 'ok';
    const prevScore = prevOk ? prev.score : (prev?.prev_score ?? null);
    const prevAt = prevOk ? prev.at : (prev?.prev_at ?? null);
    const prevFails = prevOk ? storedFailsOf(parseItems(prev.items)) : (prev?.prev_fails || '');
    // 지난 판정의 항목(원래 결과) — '새로 실패' · 예외를 얹은 지난 점수 · 못 읽은 대상의 지난 판정(5축 1-8)에 쓴다
    const prevItems = prevOk ? JSON.stringify(toRaw(prev.items).map((i) => ({ id: i.id, r: i.result, o: i.observed ?? null, ...(i.reason ? { why: i.reason } : {}) }))) : (prev?.prev_items || '[]');
    const itemsJson = JSON.stringify(items.map((i) => ({ id: i.id, r: i.result, o: i.observed ?? null, ...(i.reason ? { why: i.reason } : {}) })));
    db.exec('BEGIN');
    try {
      st.upLatest.run(t.id, t.vcenterId, t.name, t.os, t.kind, t.guestOS, t.idStable ? 1 : 0, runId, at, ms, state, reason, admin == null ? null : (admin ? 1 : 0),
        sum?.score ?? null, sum?.scoreState ?? 'none', sum?.pass ?? null, sum?.fail ?? null, sum?.na ?? null, sum?.unread ?? null, sum?.exception ?? null, sum?.highFail ?? null,
        itemsJson, prevScore, prevAt, prevFails, ignored, prevItems);
      st.hist.run(t.id, at, runId, state, sum?.score ?? null, sum?.pass ?? null, sum?.fail ?? null, sum?.highFail ?? null, failsOf(items), sum?.scoreState ?? '');
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
    lastIngestAt = at;
    bump();
    maybePrune(at);
    return { state, reason, score: sum?.score ?? null, scoreState: sum?.scoreState ?? 'none', highFail: sum?.highFail ?? 0 };
  }

  /*
   * 정리(dbg1 a13 · f1-4 · f1-3): 적재 횟수 스로틀은 프로세스 안 수라 다시 시작이 잦은(업그레이드마다 스스로 끝난다) 작은 설치본에서는 돌지 않았다.
   * 마지막 정리 시각을 DB(kv)에 남기고, '적재 500건마다' 에 더해 '마지막 정리 뒤 하루 · 뜬 지 10분' 이면 정리한다(기동 첫 틱에는 돌지 않는다).
   * 한 번에 조각(5000행)씩 — 다 지우지 못했으면 정리 시각을 남기지 않아 다음 적재가 이어 지운다.
   */
  let prunedAt;   // undefined = 아직 DB 에서 읽지 않음
  function maybePrune(at) {
    const byTick = (++ingestTick % PRUNE_EVERY_INGESTS) === 0;
    let byTime = false;
    if (!byTick && at - startedAt >= PRUNE_MIN_UPTIME_MS) {
      if (prunedAt === undefined) { const v = Number(st.getKv.get(PRUNE_KV)?.v); prunedAt = Number.isSafeInteger(v) && v > 0 ? v : null; }
      byTime = prunedAt == null || at - prunedAt >= DAY_MS || prunedAt > at;
    }
    if (!byTick && !byTime) return;
    try {
      const limit = 5000;
      const nh = pruneHistory(db, at, { limit });
      const ng = pruneGone(db, at, { limit });
      if (ng) bump();
      if (nh < limit && ng < limit) { st.putKv.run(PRUNE_KV, String(at), at); prunedAt = at; }
    } catch { /* 다음 차례에 */ }
  }

  /* ── 조회 ───────────────────────────────────────────────────────────────────────── */
  function overview(scope) {
    const c = viewCtx();
    const all = rowsLive(scope).map((r) => eff(r, c));
    const by = new Map();
    // 읽은 대상(ok)은 점수 · 판정 부족 · 관리자 아님 · 점수 없음 넷 중 하나로만 센다 — ok = scored + insufficient + noAdmin + noScore(반증 R3 · 시험이 등식을 본다)
    const tot = { targets: 0, ok: 0, unread: 0, busy: 0, scored: 0, insufficient: 0, noAdmin: 0, noScore: 0, highFail: 0, highFailTargets: 0, excluded: 0, gone: 0, unreadKnownHighFail: 0 };
    const reasons = {};
    const avg = { all: [0, 0], linux: [0, 0], windows: [0, 0] };
    const delta = [0, 0];
    for (const r of all) {
      // 뺀 대상 · 점검 범위 밖은 어느 판정에도 넣지 않고 따로 센다(화면 글 '빼면 어느 판정에도 넣지 않고 따로 셉니다' 와 같은 규칙 — 5축 1-7)
      if (r.excluded) { tot.excluded += 1; continue; }
      if (r.gone) { tot.gone += 1; continue; }
      const v = by.get(r.vcenter_id) || { vcenterId: r.vcenter_id, targets: 0, ok: 0, unread: 0, scored: 0, insufficient: 0, noScore: 0, sum: 0, highFail: 0, highFailTargets: 0 };
      by.set(r.vcenter_id, v);
      tot.targets += 1; v.targets += 1;
      if (r.state === 'ok') { tot.ok += 1; v.ok += 1; }
      else if (r.state === 'busy') tot.busy += 1;
      else { tot.unread += 1; v.unread += 1; reasons[r.reason || '모름'] = (reasons[r.reason || '모름'] || 0) + 1; }
      // 못 읽은 · 겹친 회차가 지난 판정의 높음 실패를 가리지 않게 — 따로 센다(5축 1-8 · 재확인 N10: 겹침도)
      if (r.state !== 'ok' && r.prev_items && r.prev_items !== '[]' && [...prevResOf(r, c)].some(([id, res]) => res === 'fail' && checkById.get(id)?.severity === 'high')) tot.unreadKnownHighFail += 1;
      if (r.state === 'ok' && r.score_state === 'ok' && Number.isSafeInteger(r.score)) {
        tot.scored += 1; v.scored += 1; v.sum += r.score;
        avg.all[0] += r.score; avg.all[1] += 1; avg[r.os][0] += r.score; avg[r.os][1] += 1;
        if (Number.isSafeInteger(r.prev_score)) { delta[0] += r.score - r.prev_score; delta[1] += 1; }
      }
      if (r.state === 'ok' && r.score_state === 'insufficient') { tot.insufficient += 1; v.insufficient += 1; }
      if (r.state === 'ok' && r.score_state === 'noadmin') { tot.noAdmin += 1; v.insufficient += 1; }
      // 점수 없음 — 판정할 항목이 없다(전부 해당 없음 · 판정한 항목이 전부 예외). 어느 칸에도 세어지지 않던 것(반증 R3)
      if (r.state === 'ok' && r.score_state === 'none') { tot.noScore += 1; v.noScore += 1; }
      if (r.state === 'ok' && r.high_fail > 0) { tot.highFail += r.high_fail; tot.highFailTargets += 1; v.highFail += r.high_fail; v.highFailTargets += 1; }
    }
    // 범위 밖 행 — 항목 JSON 없이 수만(뺀 대상이면 뺀 대상으로 — 예전과 같은 순서)
    for (const g of st.goneIds.all()) {
      if (scope && !scope.has(g.vcenter_id)) continue;
      if (c.excl.has(g.target_id)) tot.excluded += 1; else tot.gone += 1;
    }
    const mean = ([sum, n]) => (n ? Math.round(sum / n) : null);
    return {
      totals: tot,
      unreadReasons: Object.entries(reasons).sort((x, y) => y[1] - x[1]).slice(0, 20).map(([reason, n]) => ({ reason, n })),
      avg: { all: mean(avg.all), linux: mean(avg.linux), windows: mean(avg.windows), linuxN: avg.linux[1], windowsN: avg.windows[1] },
      delta: delta[1] ? Math.round((delta[0] / delta[1]) * 10) / 10 : null,
      byVcenter: [...by.values()].map((v) => ({ vcenterId: v.vcenterId, targets: v.targets, ok: v.ok, unread: v.unread, scored: v.scored, insufficient: v.insufficient, noScore: v.noScore,
        avg: v.scored ? Math.round(v.sum / v.scored) : null, highFail: v.highFail, highFailTargets: v.highFailTargets }))
        .sort((x, y) => (x.avg ?? 101) - (y.avg ?? 101) || x.vcenterId.localeCompare(y.vcenterId)),
      lastRun: (() => { const r = st.runs.all()[0]; return r ? runView(r) : null; })(),
      lifecycle: LIFECYCLE_SOURCE,
      limits: LIMITS_VIEW,
      generatedAt: c.now,
    };
  }
  function checks(scope) {
    const c = viewCtx();
    const rows = rowsLive(scope).map((r) => eff(r, c)).filter((r) => r.state === 'ok' && counted(r));
    const agg = new Map(CHECKS.map((k) => [k.id, { pass: 0, fail: 0, na: 0, unread: 0, exception: 0, newFail: 0 }]));
    for (const r of rows) {
      const prev = prevResOf(r, c);
      for (const it of itemsOf(r, c)) {
        const x = agg.get(it.id);
        if (!x || !Object.hasOwn(x, it.result)) continue;
        x[it.result] += 1;
        if (it.result === 'fail' && prev.get(it.id) === 'pass') x.newFail += 1;
      }
    }
    return { checks: CHECKS.map((k) => ({ id: k.id, os: k.os, area: k.area, areaLabel: AREAS[k.area], severity: k.severity, title: k.title, ...agg.get(k.id) })), targets: rows.length };
  }
  function catalogOf(id) {
    const k = checkById.get(id);
    return k ? { id: k.id, os: k.os, area: k.area, areaLabel: AREAS[k.area], severity: k.severity, title: k.title, expected: k.expected, why: k.why, fix: k.fix, readHow: k.readHow, basis: k.basis } : null;
  }
  function check(scope, id) {
    const cat = catalogOf(id);
    if (!cat) throw bad('모르는 항목입니다', 404, 'not-found');
    const c = viewCtx();
    const failing = []; const byVc = new Map(); const observed = new Map();
    let failN = 0;
    for (const r0 of rowsLive(scope)) {
      if (r0.state !== 'ok') continue;
      const r = eff(r0, c);
      if (!counted(r)) continue;
      const it = itemsOf(r, c).find((x) => x.id === id);
      if (!it || it.result !== 'fail') continue;
      const v = byVc.get(r.vcenter_id) || { vcenterId: r.vcenter_id, fail: 0 };
      v.fail += 1; byVc.set(r.vcenter_id, v); failN += 1;
      const o = String(it.observed ?? '').slice(0, 120);
      observed.set(o, (observed.get(o) || 0) + 1);
      if (failing.length < FAILING_MAX) failing.push({ targetId: r.target_id, name: r.name, vcenterId: r.vcenter_id, observed: it.observed ?? null, newFail: prevResOf(r, c).get(id) === 'pass', at: r.at });
    }
    return { check: cat, byVcenter: [...byVc.values()].sort((x, y) => y.fail - x.fail), observedTop: [...observed.entries()].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([value, n]) => ({ value, n })), failing, failingTruncated: failN > failing.length };
  }
  function targets(scope, p = {}) {
    const c = viewCtx();
    const vc = p.vcenterId ? String(p.vcenterId) : null;
    const q = p.q ? cleanValue(p.q).slice(0, 80).toLowerCase() : '';
    const stateF = ['ok', 'unread', 'busy', 'highfail', 'insufficient', 'noadmin', 'excluded', 'gone'].includes(p.state) ? p.state : null;
    let rows = stateF === 'excluded' || stateF === 'gone' ? rowsFor(stateF, scope, c) : rowsLive(scope);
    if (vc) rows = rows.filter((r) => r.vcenter_id === vc);
    if (q) rows = rows.filter((r) => r.name.toLowerCase().includes(q));
    rows = rows.map((r) => eff(r, c));
    if (stateF === 'excluded') rows = rows.filter((r) => r.excluded);
    else if (stateF === 'gone') rows = rows.filter((r) => r.gone && !r.excluded);
    else {
      rows = rows.filter(counted);   // 기본 목록은 집계와 같은 대상(뺀 대상 · 범위 밖은 그 거르기로 본다)
      if (stateF === 'highfail') rows = rows.filter((r) => r.state === 'ok' && r.high_fail > 0);
      else if (stateF === 'insufficient') rows = rows.filter((r) => r.state === 'ok' && r.score_state === 'insufficient');
      else if (stateF === 'noadmin') rows = rows.filter((r) => r.state === 'ok' && r.score_state === 'noadmin');
      else if (stateF) rows = rows.filter((r) => r.state === stateF);
    }
    rows.sort((x, y) => (x.score ?? 1000) - (y.score ?? 1000) || x.name.localeCompare(y.name));
    // 1 이상 정수가 아니면 기본값(dbg1 f1-12 — 0 을 1 로 만들어 한 줄만 나왔다)
    const limit = Number.isSafeInteger(p.limit) && p.limit >= 1 ? Math.min(TARGETS_PAGE_MAX, p.limit) : 200;
    const offset = Math.max(0, Number.isSafeInteger(p.offset) ? p.offset : 0);
    return { total: rows.length, offset, limit, rows: rows.slice(offset, offset + limit).map(rowView) };
  }
  function rowView(r) {
    return { targetId: r.target_id, name: r.name, vcenterId: r.vcenter_id, os: r.os, kind: r.kind, guestOS: r.guest_os, idStable: !!r.id_stable,
      at: r.at, ms: r.ms, state: r.state, reason: r.reason, admin: r.admin == null ? null : !!r.admin, score: r.score, scoreState: r.score_state,
      pass: r.pass, fail: r.fail, na: r.na, unread: r.unread, exception: r.exception, highFail: r.high_fail, prevScore: r.prev_score,
      excluded: !!r.excluded, gone: !!r.gone, goneAt: Number.isSafeInteger(r.gone_at) ? r.gone_at : null,
      // 범위 밖 까닭 — 'inventory'(인벤토리에 없음 · 위임 · 등록부에서 지움 — goneAt 있음) · 'off'(설정에서 끈 vCenter) · 'notSelected'(고른 대상만에서 고르지 않음) · null
      goneReason: r.gone_reason ?? (Number.isSafeInteger(r.gone_at) ? 'inventory' : null) };
  }
  function target(scope, id) {
    const r0 = st.latestOne.get(String(id ?? ''));
    if (!r0 || (scope && !scope.has(r0.vcenter_id))) throw bad('대상이 없습니다', 404, 'not-found');
    const c = viewCtx();
    const r = eff(r0, c);
    const prev = prevResOf(r, c);
    const items = itemsOf(r, c).map((it) => ({ ...catalogOf(it.id), result: it.result, observed: it.observed ?? null, reason: it.reason || null, underlying: it.underlying || null,
      exceptionUntil: it.exceptionUntil || null, newFail: it.result === 'fail' && prev.get(it.id) === 'pass' }));
    // 못 읽은 · 겹친 회차면 지난 판정을 함께 — 알려진 실패가 '못 읽음' 뒤로 숨지 않게(5축 1-8)
    const lastJudged = r.state !== 'ok' && r.prev_items && r.prev_items !== '[]'
      ? { at: r.prev_at ?? null, items: applyExceptions(toRaw(r.prev_items), c.ex.get(r.target_id), c.now).filter((i) => i.result === 'fail').map((i) => ({ id: i.id, title: checkById.get(i.id)?.title || i.id, severity: checkById.get(i.id)?.severity || null, observed: i.observed ?? null })) }
      : null;
    return { ...rowView(r), items, ignored: r.ignored, lastJudged, rev: c.cfg.rev,
      exceptions: c.cfg.exceptions.filter((e) => e.targetId === r.target_id), exclusion: c.cfg.exclusions.find((e) => e.targetId === r.target_id) || null,
      history: st.histOf.all(r.target_id).map((h) => ({ at: h.at, state: h.state, score: h.score, scoreState: h.score_state || null, pass: h.pass, fail: h.fail, highFail: h.high_fail })) };
  }

  function query(a) {
    const scope = scopeOf(a.scope);
    const detail = a.detail === true;
    const needDetail = () => { if (!detail) throw bad('관리자만 볼 수 있는 내용입니다', 403, 'forbidden'); };
    switch (a.view) {
      case 'overview': return memoized(memoKey('ov', scope), () => overview(scope));
      case 'checks': return memoized(memoKey('ck', scope), () => checks(scope));
      // 관리자 보기도 캐시(반증 2차 — check 100ms · targets 52ms 를 잇달아 부르면 health 가 시한을 넘겼다) · 키에 범위 · 인자
      case 'check': needDetail(); return memoized(memoKey('c1', scope, String(a.params?.id ?? '')), () => check(scope, a.params?.id));
      case 'targets': needDetail(); return memoized(memoKey('tl', scope, a.params || {}), () => targets(scope, a.params || {}));
      case 'target': needDetail(); return target(scope, a.params?.id);
      case 'runs': return { runs: st.runs.all().map(runView) };
      default: throw bad('모르는 보기입니다');
    }
  }

  let idSeq = 0;
  function config(a) {
    if (a.op === 'get') return loadCfg();
    if (a.op === 'set') {
      const cur = loadCfg();
      // 예외는 그 대상의 OS 항목에만(dbg1 d1) — 대상의 OS 는 최신 결과에서(없으면 검사하지 않는다: 얹힐 결과가 없다)
      const osOf = (tid) => { const o = st.osOf.get(String(tid ?? ''))?.os; return o === 'linux' || o === 'windows' ? o : null; };
      const next = applyConfigOp(cur, a.req, { now: now(), actor: String(a.actor || ''), newId: () => `x${now().toString(36)}${(++idSeq).toString(36)}`, osOf });
      st.putCfg.run(JSON.stringify(next), now());
      bump();
      return next;
    }
    throw bad('설정 연산이 틀렸습니다');
  }

  return { health, run, ingest, query, config };
}
