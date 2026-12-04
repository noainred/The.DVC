/**
 * secfeed/ossecSync.js — 꾸러미의 수명 표를 **OS 보안 점검(보안 서비스)** 에 넘긴다(v3.79 · 사용자 결정 2026-12-04 '기존 config 호출에 싣기').
 *
 * - 길: 보안 서비스 호출 다섯 가지 그대로 — `config` 호출의 op 'lifecycle'(ossec/service/handlers.js). 보안 서비스가 lifecycle.js normLifecycleTable 로 **다시 검사**한다.
 * - 무엇을: 포탈이 **서명 · 해시 · 형식을 확인한** 지금 판의 endoflife.date 값 중 판정에 쓸 수 있는 것만 —
 *   Linux: os-release ID 로 바꿀 수 있는 배포판(아래 LINUX_IDS)의 주 번호 판(Ubuntu 는 'YY.MM') · Windows Server: latest 의 빌드 번호.
 *   SLES 는 빼었다 — 서비스 팩마다 수명이 다른데 판정 함수가 주 번호로만 찾는다(잘못된 판정보다 내장 표 · '수명 표에 없음' 이 낫다).
 *   날짜가 아닌 종료(참/거짓)는 쓰지 않는다.
 *   같은 빌드가 여러 판에 있으면(17763 = 1809 SAC · 2019 LTSC, 3790 = 2003 · SP1 · SP2 — 실제 표본 · 점검 A5-03):
 *     ① 날짜가 있는 장기 지원(lts) 판이 **하나**면 그 판 ② 아니면 후보가 모두 날짜를 가질 때 [이름들, 가장 이른 종료일, 가장 늦은 종료일](범위 — 판정은
 *     후보가 모두 같은 쪽일 때만 · judge.js eolJudge) ③ 날짜 없는 후보가 끼면 뺀다. 예전에는 겹친 빌드를 통째로 빼서 내장 표가 2019 로 판정하고
 *     근거가 '꾸러미에 없는 판' 이라고 거짓으로 말했다.
 * - 언제: 지금 판이 바뀔 때(받기 · 가져오기 · 앞 판으로 · 기동) + 5분마다 대조(보안 서비스가 다시 시작했거나 그때 응답이 없었을 때). health 의 lifecycle.hash 와
 *   보낼 값의 **전체 해시**(표 + 판 · 라벨)가 같으면 보내지 않는다 — 판만 바뀌어도 보낸다(화면의 '지금 표' 가 새 판을 말하게). 보안 서비스는 표 해시가 같으면
 *   다시 판정하지 않는다(행을 다시 쓰지 않음 — 반증 O1). 판이 없으면 table: null(내장 표로).
 * - 보안 서비스가 없거나(설치 필요 · 꺼짐) 응답하지 않으면 **아무 데도 연결하지 않거나 실패로 기록**하고 꾸러미 쪽 동작은 그대로다(점검 화면이 '내장 표' 를 밝힌다).
 */
import { ossecCall } from '../ossec/client.js';
import { ossecMode } from '../ossec/mode.js';
import { normLifecycleTable } from '../ossec/lifecycle.js';

/** endoflife.date 제품 → os-release ID. */
export const LINUX_IDS = Object.freeze({ rhel: 'rhel', centos: 'centos', 'rocky-linux': 'rocky', almalinux: 'almalinux', 'oracle-linux': 'ol', ubuntu: 'ubuntu', debian: 'debian' });

const NAME_MAX = 80;
const winName = (e) => String(e.label || `Windows Server ${e.cycle}`).slice(0, NAME_MAX);
const isDate = (s) => typeof s === 'string';   // 꾸러미 형식이 이미 달력 날짜로 검사했다(bundleDoc EOL_SPEC dateOrBool) — 여기서는 날짜인지(참/거짓 아님)만

/** 같은 빌드의 후보들 → 실을 항목([이름, 날짜] · [이름, 이른 날, 늦은 날]) 또는 null(뺌). 순수. */
export function windowsEntryOf(cands) {
  if (cands.length === 1) return isDate(cands[0].eol) ? [winName(cands[0]), cands[0].eol] : null;
  const lts = cands.filter((e) => e.lts === true && isDate(e.eol));
  if (lts.length === 1) return [winName(lts[0]), lts[0].eol];
  if (!cands.every((e) => isDate(e.eol))) return null;
  const days = cands.map((e) => e.eol).sort();
  const lo = days[0]; const hi = days[days.length - 1];
  const names = [...new Set(cands.map(winName))];
  const joined = names.join(' · ');
  const name = joined.length <= NAME_MAX ? joined : `${names[0].slice(0, NAME_MAX - 12)} 외 ${names.length - 1}개 판`;
  return lo === hi ? [name, lo] : [name, lo, hi];
}

/**
 * 꾸러미 문서 → 보낼 수명 표. 순수.
 * @returns {{ want: object|null, error: string|null }} want = normLifecycleTable 결과(ok) · 쓸 값이 없으면 null · error = 포탈 쪽 정규화 실패 사유
 */
export function lifecycleTableOf(doc) {
  if (!doc || !Array.isArray(doc.eol)) return { want: null, error: null };
  const linux = {}; const byBuild = new Map();
  for (const e of doc.eol) {
    const id = Object.hasOwn(LINUX_IDS, e.product) ? LINUX_IDS[e.product] : null;
    if (id) {
      if (!isDate(e.eol)) continue;
      const ok = id === 'ubuntu' ? /^\d{2}\.\d{2}$/.test(e.cycle) : /^\d{1,3}$/.test(e.cycle);
      if (ok) { if (!linux[id]) linux[id] = {}; linux[id][e.cycle] = e.eol; }
      continue;
    }
    if (e.product === 'windows-server') {
      const m = /^\d{1,2}\.\d{1,2}\.(\d{3,6})(?:\.\d{1,6})?$/.exec(String(e.latest || ''));
      if (!m) continue;
      if (!byBuild.has(m[1])) byBuild.set(m[1], []);
      byBuild.get(m[1]).push(e);
    }
  }
  const windows = {};
  for (const [b, cands] of byBuild) { const v = windowsEntryOf(cands); if (v) windows[b] = v; }
  if (!Object.keys(linux).length && !Object.keys(windows).length) return { want: null, error: null };
  const n = normLifecycleTable({ linux, windows }, { version: doc.version, builtAt: doc.builtAt, label: `보안 자료 꾸러미 ${doc.version}(endoflife.date)` });
  return n.ok ? { want: n, error: null } : { want: null, error: n.reason };
}
/** 꾸러미 문서 → 보안 서비스에 보낼 수명 표(normLifecycleTable 결과) · 쓸 값이 없거나 정규화 실패면 null(내장 표). 순수. */
export function lifecycleForOssec(doc) { return lifecycleTableOf(doc).want; }

const EMPTY_LAST = Object.freeze({ at: null, ok: null, code: null, reason: null, hash: null, serviceHash: null, version: null });
let last = { ...EMPTY_LAST };
let inflight = null;
let queued = null;   // { doc, promise } — 대조가 도는 중에 온 마지막 요청(점검 A5-05 — 예전에는 버려 최대 5분 예전 표가 남았다)
let _call = ossecCall; let _mode = ossecMode; let _log = console;
/** 시험 전용. */
export function _setOssecSyncForTest({ call = ossecCall, mode = ossecMode, log = console } = {}) { _call = call; _mode = mode; _log = log; last = { ...EMPTY_LAST }; inflight = null; queued = null; }
/** 상태 — hash = 보낼(포탈 쪽) 표의 해시 · serviceHash = 보안 서비스가 마지막으로 알려 준 표의 해시(둘이 다르면 아직 맞추지 못한 것). */
export const ossecSyncStatus = () => ({ ...last });

/** 결과가 바뀔 때만 콘솔 한 줄(무음 실패 금지 · 5분마다의 같은 결과는 다시 찍지 않음 — 점검 A5-06). */
function logChange(prev, cur) {
  if (prev.code === cur.code && prev.hash === cur.hash && prev.ok === cur.ok) return;
  const what = `[secfeed] OS 보안 점검 수명 표 대조 — ${cur.code}${cur.version ? `(꾸러미 ${cur.version})` : ''}${cur.reason ? ` · ${cur.reason}` : ''}`;
  if (cur.ok === false) _log.warn?.(what); else if (cur.code !== 'in-sync' || prev.code != null) _log.log?.(what);
}

function runSync(doc) {
  inflight = (async () => {
    const { want, error } = lifecycleTableOf(doc);
    const wantHash = want ? want.hash : null;
    const version = doc && typeof doc.version === 'string' ? doc.version : null;
    const rec = (ok, code, reason = null, serviceHash = last.serviceHash) => {
      const prev = last;
      last = { at: Date.now(), ok, code, reason: reason ? String(reason).slice(0, 300) : null, hash: wantHash, serviceHash, version };
      try { logChange(prev, last); } catch { /* 콘솔이 대조를 막지 않게 */ }
      return { ...last };
    };
    const m = _mode();
    if (m?.mode !== 'systemd' && m?.mode !== 'child') return rec(null, 'not-installed', '보안 서비스가 이 서버에 없습니다 — OS 보안 점검은 내장 수명 표를 씁니다', null);
    let h;
    try { h = await _call('health'); } catch (e) { return rec(false, 'unavailable', `보안 서비스 응답 없음(${e?.code || '오류'})`); }
    const svcHash = h?.lifecycle?.hash ?? null;
    // 포탈 쪽 정규화 실패 — 깨진 표를 보내지 않고 내장 표로(보안 서비스 표를 지움) · 결과는 실패로 따로 센다(예전에는 'cleared' 로 기록돼 성공처럼 보였다)
    const done = (ok, code, reason, sh) => (error ? rec(false, 'norm-failed', `꾸러미 수명 표를 만들지 못해 내장 표로 둡니다 — ${error}`, sh) : rec(ok, code, reason, sh));
    if (svcHash === wantHash) return done(true, 'in-sync', null, svcHash);
    try {
      const r = await _call('config', { op: 'lifecycle', table: want ? want.table : null, meta: want ? want.meta : null });
      return done(true, want ? 'pushed' : 'cleared', null, r?.lifecycle?.hash ?? wantHash);
    } catch (e) { return rec(false, 'push-failed', `수명 표를 넘기지 못했습니다(${e?.code || '오류'}: ${String(e?.message || '').slice(0, 160)})`, svcHash); }
  })().finally(() => { inflight = null; });
  return inflight;
}

/**
 * 지금 판(doc — 없으면 null)의 수명 표를 보안 서비스와 맞춘다. 동시에 하나 — 도는 중에 온 요청은 **마지막 것 하나를 기억했다가** 도는 대조가 끝나면
 * 그것으로 다시 맞춘다(새 판을 버리지 않는다). 기다리는 쪽은 자기 요청(또는 그 뒤의 더 새 요청)의 결과를 받는다.
 * @returns {Promise<{ at, ok, code, reason, hash, serviceHash, version }>}
 */
export function syncOssecLifecycle(doc) {
  if (queued) { queued.doc = doc; return queued.promise; }
  if (inflight) {
    const q = { doc, promise: null };
    q.promise = inflight.then(() => undefined, () => undefined).then(() => { queued = null; return runSync(q.doc); });
    queued = q;
    return q.promise;
  }
  return runSync(doc);
}
