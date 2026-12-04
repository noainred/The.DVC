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
import { judgeTarget, summarize } from '../judge.js';
import { CHECKS, checkById, AREAS } from '../catalog.js';
import { normalizeConfig, applyConfigOp, exceptionsFor, TARGET_ID_RE } from '../config.js';
import { NONCE_RE } from '../script.js';
import { LIFECYCLE_SOURCE } from '../lifecycle.js';
import { pruneHistory, HISTORY_KEEP_DAYS } from './db.js';

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const VC_ID_RE = /^[A-Za-z0-9._:@-]{1,120}$/;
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
  error: '실행 실패',
});
const PARSE_TEXT = Object.freeze({
  'execution-policy': 'Windows 실행 정책이 점검 스크립트를 막음',
  empty: '출력 없음',
  'missing-shell': '셸 · 파워셸을 찾지 못함',
  permission: '실행 권한 거부',
  unknown: '출력을 해석하지 못함',
  'nonce-mismatch': '다른 회차의 출력(버림)',
  'os-mismatch': 'OS 가 인벤토리와 다름',
});
const bad = (msg, status = 400, code = 'invalid') => Object.assign(new Error(msg), { status, code });
const intOrNull = (v) => (Number.isSafeInteger(v) ? v : null);
// 판정 직후 항목(result)과 저장된 항목(r — 짧은 키)은 모양이 다르다 — 둘을 섞어 쓰면 '지난번 실패' 가 늘 비어 '새로 실패' 가 거짓이 된다(시험 ④ 가 잡음).
const failsOf = (items) => items.filter((i) => i.result === 'fail').map((i) => i.id).join(',');
const storedFailsOf = (items) => items.filter((i) => i.r === 'fail').map((i) => i.id).join(',');
const parseItems = (s) => { try { const a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch { return []; } };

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
    prev: db.prepare('SELECT score, at, items, state, prev_score, prev_at, prev_fails FROM latest WHERE target_id = ?'),
    upLatest: db.prepare(`INSERT INTO latest (target_id, vcenter_id, name, os, kind, guest_os, id_stable, run_id, at, ms, state, reason, admin, score, score_state,
        pass, fail, na, unread, exception, high_fail, items, prev_score, prev_at, prev_fails, ignored)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(target_id) DO UPDATE SET vcenter_id = excluded.vcenter_id, name = excluded.name, os = excluded.os, kind = excluded.kind, guest_os = excluded.guest_os,
        id_stable = excluded.id_stable, run_id = excluded.run_id, at = excluded.at, ms = excluded.ms, state = excluded.state, reason = excluded.reason, admin = excluded.admin,
        score = excluded.score, score_state = excluded.score_state, pass = excluded.pass, fail = excluded.fail, na = excluded.na, unread = excluded.unread,
        exception = excluded.exception, high_fail = excluded.high_fail, items = excluded.items, prev_score = excluded.prev_score, prev_at = excluded.prev_at,
        prev_fails = excluded.prev_fails, ignored = excluded.ignored`),
    hist: db.prepare('INSERT INTO history (target_id, at, run_id, state, score, pass, fail, high_fail, fails) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    runBegin: db.prepare('INSERT INTO runs (id, started, trigger, actor, planned, skipped) VALUES (?, ?, ?, ?, ?, ?)'),
    // 회차는 한 번에 하나(포탈 실행기의 가드) — 새 회차가 시작될 때 끝 기록이 없는 회차는 중간에 멈춘 것이다(포탈 재시작 등).
    // 끝 시각은 모르므로 비워 두고 사유만 적는다(지어낸 끝 시각을 넣지 않는다).
    runAbandon: db.prepare("UPDATE runs SET note = '중단됨 — 끝 기록 없음(포탈이 회차 도중 멈춤)' WHERE finished IS NULL AND id <> ?"),
    runEnd: db.prepare('UPDATE runs SET finished = ?, done = ?, note = ? WHERE id = ? AND finished IS NULL'),
    runOne: db.prepare('SELECT * FROM runs WHERE id = ?'),
    runs: db.prepare('SELECT * FROM runs ORDER BY started DESC LIMIT 20'),
    lastSched: db.prepare("SELECT started FROM runs WHERE trigger = 'schedule' ORDER BY started DESC LIMIT 1"),
    latestAll: db.prepare('SELECT * FROM latest'),
    latestOne: db.prepare('SELECT * FROM latest WHERE target_id = ?'),
    histOf: db.prepare('SELECT at, state, score, pass, fail, high_fail FROM history WHERE target_id = ? ORDER BY at DESC LIMIT 12'),
    // 집계 함수는 한 문장에 하나(루트 CLAUDE.md 성능 규칙 — MIN · MAX 단독은 색인 한 번).
    count: db.prepare('SELECT COUNT(*) AS n FROM latest'),
    lastAt: db.prepare('SELECT MAX(at) AS last FROM latest'),
  };
  let lastIngestAt = null;
  let ingestTick = 0;

  const loadCfg = () => { const r = st.getCfg.get(); let d = null; try { d = r ? JSON.parse(r.v) : null; } catch { d = null; } return normalizeConfig(d); };
  const rowsInScope = (scope) => st.latestAll.all().filter((r) => !scope || scope.has(r.vcenter_id));

  function health() {
    const c = st.count.get();
    const la = st.lastAt.get();
    let bytes = null;
    try { bytes = dbBytes(); } catch { bytes = null; }
    const cfg = loadCfg();
    const lr = st.runs.all()[0] || null;
    return { app, pid: process.pid, startedAt, uptimeMs: now() - startedAt, latestCount: Number(c?.n || 0), lastIngestAt: lastIngestAt ?? intOrNull(la?.last), dbBytes: Number.isSafeInteger(bytes) ? bytes : null,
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
      return { ok: true };
    }
    if (a.phase === 'end') {
      st.runEnd.run(now(), Number.isSafeInteger(a.done) ? a.done : 0, cleanValue(a.note).slice(0, 300), id);
      const r = st.runOne.get(id);
      return r ? runView(r) : null;
    }
    if (a.phase === 'last-schedule') return { started: intOrNull(st.lastSched.get()?.started) };
    throw bad('회차 단계가 틀렸습니다');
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
        else reason = p.reason === 'no-header' ? PARSE_TEXT[classifyNoOutput(a.output?.stderr)] : (PARSE_TEXT[p.reason] || PARSE_TEXT.unknown);
      } else {
        admin = runAsAdmin(p.header);
        items = judgeTarget(p, { os: t.os, now: at, exceptions: exceptionsFor(loadCfg(), t.id) });
        sum = summarize(items);
        state = 'ok';
        if (!p.end) reason = p.truncated ? '출력이 길어 잘림(일부 항목 못 읽음)' : '출력이 중간에 끊김(일부 항목 못 읽음)';
      }
    }
    // '지난 점검 대비' 는 지난 **판정된** 회차와 견준다 — 못 읽은 회차가 끼어도 비교 기준이 사라지지 않게
    const prevOk = prev?.state === 'ok';
    const prevScore = prevOk ? prev.score : (prev?.prev_score ?? null);
    const prevAt = prevOk ? prev.at : (prev?.prev_at ?? null);
    const prevFails = prevOk ? storedFailsOf(parseItems(prev.items)) : (prev?.prev_fails || '');
    const itemsJson = JSON.stringify(items.map((i) => ({ id: i.id, r: i.result, o: i.observed ?? null, ...(i.reason ? { why: i.reason } : {}), ...(i.underlying ? { u: i.underlying, until: i.exceptionUntil } : {}) })));
    db.exec('BEGIN');
    try {
      st.upLatest.run(t.id, t.vcenterId, t.name, t.os, t.kind, t.guestOS, t.idStable ? 1 : 0, runId, at, ms, state, reason, admin == null ? null : (admin ? 1 : 0),
        sum?.score ?? null, sum?.scoreState ?? 'none', sum?.pass ?? null, sum?.fail ?? null, sum?.na ?? null, sum?.unread ?? null, sum?.exception ?? null, sum?.highFail ?? null,
        itemsJson, prevScore, prevAt, prevFails, ignored);
      st.hist.run(t.id, at, runId, state, sum?.score ?? null, sum?.pass ?? null, sum?.fail ?? null, sum?.highFail ?? null, failsOf(items));
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; }
    lastIngestAt = at;
    if ((++ingestTick % 500) === 0) { try { pruneHistory(db, at); } catch { /* 다음 차례에 */ } }
    return { state, reason, score: sum?.score ?? null, scoreState: sum?.scoreState ?? 'none', highFail: sum?.highFail ?? 0 };
  }

  /* ── 조회 ───────────────────────────────────────────────────────────────────────── */
  function overview(scope) {
    const rows = rowsInScope(scope);
    const by = new Map();
    const tot = { targets: 0, ok: 0, unread: 0, busy: 0, scored: 0, insufficient: 0, highFail: 0, highFailTargets: 0 };
    const reasons = {};
    const avg = { all: [0, 0], linux: [0, 0], windows: [0, 0] };
    const delta = [0, 0];
    for (const r of rows) {
      const v = by.get(r.vcenter_id) || { vcenterId: r.vcenter_id, targets: 0, ok: 0, unread: 0, scored: 0, insufficient: 0, sum: 0, highFail: 0, highFailTargets: 0 };
      by.set(r.vcenter_id, v);
      tot.targets += 1; v.targets += 1;
      if (r.state === 'ok') { tot.ok += 1; v.ok += 1; }
      else if (r.state === 'busy') tot.busy += 1;
      else { tot.unread += 1; v.unread += 1; reasons[r.reason || '모름'] = (reasons[r.reason || '모름'] || 0) + 1; }
      if (r.state === 'ok' && r.score_state === 'ok' && Number.isSafeInteger(r.score)) {
        tot.scored += 1; v.scored += 1; v.sum += r.score;
        avg.all[0] += r.score; avg.all[1] += 1; avg[r.os][0] += r.score; avg[r.os][1] += 1;
        if (Number.isSafeInteger(r.prev_score)) { delta[0] += r.score - r.prev_score; delta[1] += 1; }
      }
      if (r.state === 'ok' && r.score_state === 'insufficient') { tot.insufficient += 1; v.insufficient += 1; }
      if (r.state === 'ok' && r.high_fail > 0) { tot.highFail += r.high_fail; tot.highFailTargets += 1; v.highFail += r.high_fail; v.highFailTargets += 1; }
    }
    const mean = ([s, n]) => (n ? Math.round(s / n) : null);
    return {
      totals: tot,
      unreadReasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([reason, n]) => ({ reason, n })),
      avg: { all: mean(avg.all), linux: mean(avg.linux), windows: mean(avg.windows), linuxN: avg.linux[1], windowsN: avg.windows[1] },
      delta: delta[1] ? Math.round((delta[0] / delta[1]) * 10) / 10 : null,
      byVcenter: [...by.values()].map((v) => ({ vcenterId: v.vcenterId, targets: v.targets, ok: v.ok, unread: v.unread, scored: v.scored, insufficient: v.insufficient,
        avg: v.scored ? Math.round(v.sum / v.scored) : null, highFail: v.highFail, highFailTargets: v.highFailTargets }))
        .sort((a, b) => (a.avg ?? 101) - (b.avg ?? 101) || a.vcenterId.localeCompare(b.vcenterId)),
      lastRun: (() => { const r = st.runs.all()[0]; return r ? runView(r) : null; })(),
      lifecycle: LIFECYCLE_SOURCE,
      generatedAt: now(),
    };
  }
  function checks(scope) {
    const rows = rowsInScope(scope).filter((r) => r.state === 'ok');
    const agg = new Map(CHECKS.map((c) => [c.id, { pass: 0, fail: 0, na: 0, unread: 0, exception: 0, newFail: 0 }]));
    for (const r of rows) {
      const prevFails = new Set(String(r.prev_fails || '').split(',').filter(Boolean));
      const hadPrev = Number.isSafeInteger(r.prev_at);
      for (const it of parseItems(r.items)) {
        const a = agg.get(it.id);
        if (!a || !Object.hasOwn(a, it.r)) continue;
        a[it.r] += 1;
        if (it.r === 'fail' && hadPrev && !prevFails.has(it.id)) a.newFail += 1;
      }
    }
    return { checks: CHECKS.map((c) => ({ id: c.id, os: c.os, area: c.area, areaLabel: AREAS[c.area], severity: c.severity, title: c.title, ...agg.get(c.id) })), targets: rows.length };
  }
  function catalogOf(id) {
    const c = checkById.get(id);
    return c ? { id: c.id, os: c.os, area: c.area, areaLabel: AREAS[c.area], severity: c.severity, title: c.title, expected: c.expected, why: c.why, fix: c.fix, readHow: c.readHow, basis: c.basis } : null;
  }
  function check(scope, id) {
    const cat = catalogOf(id);
    if (!cat) throw bad('모르는 항목입니다', 404, 'not-found');
    const failing = []; const byVc = new Map(); const observed = new Map();
    for (const r of rowsInScope(scope)) {
      if (r.state !== 'ok') continue;
      const it = parseItems(r.items).find((x) => x.id === id);
      if (!it || it.r !== 'fail') continue;
      const prevFails = new Set(String(r.prev_fails || '').split(',').filter(Boolean));
      const v = byVc.get(r.vcenter_id) || { vcenterId: r.vcenter_id, fail: 0 };
      v.fail += 1; byVc.set(r.vcenter_id, v);
      const o = String(it.o ?? '').slice(0, 120);
      observed.set(o, (observed.get(o) || 0) + 1);
      if (failing.length < 500) failing.push({ targetId: r.target_id, name: r.name, vcenterId: r.vcenter_id, observed: it.o ?? null, newFail: Number.isSafeInteger(r.prev_at) && !prevFails.has(id), at: r.at });
    }
    return { check: cat, byVcenter: [...byVc.values()].sort((a, b) => b.fail - a.fail), observedTop: [...observed.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([value, n]) => ({ value, n })), failing, failingTruncated: failing.length >= 500 };
  }
  function targets(scope, p = {}) {
    const vc = p.vcenterId ? String(p.vcenterId) : null;
    const q = p.q ? cleanValue(p.q).slice(0, 80).toLowerCase() : '';
    const stateF = ['ok', 'unread', 'busy', 'highfail', 'insufficient'].includes(p.state) ? p.state : null;
    let rows = rowsInScope(scope);
    if (vc) rows = rows.filter((r) => r.vcenter_id === vc);
    if (q) rows = rows.filter((r) => r.name.toLowerCase().includes(q));
    if (stateF === 'highfail') rows = rows.filter((r) => r.state === 'ok' && r.high_fail > 0);
    else if (stateF === 'insufficient') rows = rows.filter((r) => r.state === 'ok' && r.score_state === 'insufficient');
    else if (stateF) rows = rows.filter((r) => r.state === stateF);
    rows.sort((a, b) => (a.score ?? 1000) - (b.score ?? 1000) || a.name.localeCompare(b.name));
    const limit = Math.min(500, Math.max(1, Number.isSafeInteger(p.limit) ? p.limit : 200));
    const offset = Math.max(0, Number.isSafeInteger(p.offset) ? p.offset : 0);
    return {
      total: rows.length, offset, limit,
      rows: rows.slice(offset, offset + limit).map(rowView),
    };
  }
  function rowView(r) {
    return { targetId: r.target_id, name: r.name, vcenterId: r.vcenter_id, os: r.os, kind: r.kind, guestOS: r.guest_os, idStable: !!r.id_stable,
      at: r.at, ms: r.ms, state: r.state, reason: r.reason, admin: r.admin == null ? null : !!r.admin, score: r.score, scoreState: r.score_state,
      pass: r.pass, fail: r.fail, na: r.na, unread: r.unread, exception: r.exception, highFail: r.high_fail, prevScore: r.prev_score };
  }
  function target(scope, id) {
    const r = st.latestOne.get(String(id ?? ''));
    if (!r || (scope && !scope.has(r.vcenter_id))) throw bad('대상이 없습니다', 404, 'not-found');
    const cfg = loadCfg();
    const prevFails = new Set(String(r.prev_fails || '').split(',').filter(Boolean));
    const items = parseItems(r.items).map((it) => ({ ...catalogOf(it.id), result: it.r, observed: it.o ?? null, reason: it.why || null, underlying: it.u || null, exceptionUntil: it.until || null,
      newFail: it.r === 'fail' && Number.isSafeInteger(r.prev_at) && !prevFails.has(it.id) }));
    // 목록 조회(정렬 · 200개 자름)를 거치지 않고 그 행을 바로 — 예전 판은 목록 첫 200개 밖의 대상에서 머리 칸이 비었다
    return { ...rowView(r), items, ignored: r.ignored,
      exceptions: cfg.exceptions.filter((e) => e.targetId === r.target_id), exclusion: cfg.exclusions.find((e) => e.targetId === r.target_id) || null,
      history: st.histOf.all(r.target_id).map((h) => ({ at: h.at, state: h.state, score: h.score, pass: h.pass, fail: h.fail, highFail: h.high_fail })) };
  }

  function query(a) {
    const scope = scopeOf(a.scope);
    const detail = a.detail === true;
    const needDetail = () => { if (!detail) throw bad('관리자만 볼 수 있는 내용입니다', 403, 'forbidden'); };
    switch (a.view) {
      case 'overview': return overview(scope);
      case 'checks': return checks(scope);
      case 'check': needDetail(); return check(scope, a.params?.id);
      case 'targets': needDetail(); return targets(scope, a.params || {});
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
      const next = applyConfigOp(cur, a.req, { now: now(), actor: String(a.actor || ''), newId: () => `x${now().toString(36)}${(++idSeq).toString(36)}` });
      st.putCfg.run(JSON.stringify(next), now());
      return next;
    }
    throw bad('설정 연산이 틀렸습니다');
  }

  return { health, run, ingest, query, config };
}
