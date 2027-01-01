/**
 * pwrotate/views.js — 화면용 조회(값 없음): 로그인 정보 종합 · 대상 목록에 원장 · 회차 상태 붙이기 · 추가 대상(사람이 넣은 물리 서버) · 사람이 지정한 종류.
 * 응답에 비밀번호 · 지문을 싣지 않는다.
 */
import { ssrfBlockReason } from '../util/ssrfBlock.js';
import crypto from 'node:crypto';
import { pwDb, jparse } from './db.js';
import { SURVEY_LABEL, ESCALATION_LABEL, reasonText } from './classify.js';
import { loadTargets, KIND_LABEL, normHost, ambiguousHost, sameUnit } from './targets.js';
import { effState, twinView } from './ops.js';
import { DOUBTED } from './stale.js';
import { LOGIN_ONLY } from './ledger.js';
import { createYielder } from '../util/timeSlice.js';
import { csvLine, CSV_BOM } from '../util/csv.js';
import { localStamp } from '../util/dayKey.js';

const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const opError = (status, reason) => Object.assign(new Error(reason), { status, expose: true });
const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,253}[A-Za-z0-9])?$/;

/**
 * 화면이 보이는 '통로 없음' 사유 가운데 `classify.REASONS` 에 아직 없는 것(v3.116 — 대상 목록이 새로 내는 사유. 사유 표에 들어가면 그쪽이 먼저다).
 *   모르는 코드를 영문 그대로 보이지 않게 — 웹 `pwText.js REASON_EXTRA` 와 같은 표(두 벌 · 시험이 대조).
 */
export const VIEW_REASONS = Object.freeze({ 'idrac-plain-http': 'iDRAC 주소가 http:// 로 등록돼 있습니다 — 평문으로는 보내지 않습니다' });
export const noChannelTextOf = (code) => { if (!code) return ''; const t = reasonText(code); return t && t !== code ? t : (VIEW_REASONS[code] || t || ''); };

/**
 * 법인 값이 등록부에 있는 vCenter id 인가 — 아니면 400(v3.116 점검 D11: 없는 법인으로 추가 대상 · AD 연결이 저장됐다).
 * 등록부를 못 읽으면 `loadTargets` 가 503 을 던진다(모르는 것을 '없는 법인' 으로 단정하지 않는다).
 */
export async function assertCorp(corp, { _vcenters = null } = {}) {
  const id = s(corp, 128);
  const vcenters = _vcenters || (await loadTargets('esxi')).vcenters;
  if (!id || !vcenters.some((v) => String(v.id) === id)) throw opError(400, '등록부에 없는 법인(vCenter)입니다 — 저장하지 않았습니다');
  return id;
}

/**
 * 법인 값 여럿이 등록부에 있는 vCenter id 인가(v3.118 — 설정의 법인별 시간대에 새로 넣는 법인). 등록부는 한 번만 읽는다. 못 읽으면 `loadTargets` 의 503.
 * 등록부를 읽는 검사라 라우트는 **OTP 확인 뒤**에 부른다(OTP 없이 '이 법인이 있는가' 를 캐묻는 통로를 만들지 않는다).
 */
export async function assertCorps(corps, { _vcenters = null } = {}) {
  const ids = [...new Set((Array.isArray(corps) ? corps : []).map((c) => s(c, 128)))];
  if (!ids.length) return;
  const vcenters = _vcenters || (await loadTargets('esxi')).vcenters;
  const known = new Set(vcenters.map((v) => String(v.id)));
  if (ids.some((id) => !id || !known.has(id))) throw opError(400, '등록부에 없는 법인(vCenter)입니다 — 저장하지 않았습니다');
}

/** 법인(vCenter) id → 표시 이름. 등록부를 못 읽어도 표는 보여 준다(이름만 id 로 남는다). */
export async function corpNames() {
  const names = new Map();
  try { const { vcenters } = await loadTargets('esxi'); for (const v of vcenters) names.set(v.id, v.name); } catch { /* 이름 없이 id 로 */ }
  return names;
}

/** 로그인 정보 종합 — 서버마다 마지막으로 로그인해 본 결과(사전 점검 · 변경할 때의 확인이 채운다. 닿지 못한 시도는 앞서 알게 된 줄을 덮지 않는다 — `runner.saveSurvey`). */
export async function surveyRows() {
  const db = await pwDb();
  const names = await corpNames();
  return db.all('SELECT * FROM survey ORDER BY corp, name').map((r) => {
    const a = jparse(r.accounts, {});
    return {
      key: r.key, ts: r.ts, corp: r.corp || '', corpName: names.get(r.corp) || r.corp || '법인 미지정', kind: r.kind || '', type: r.kind || '', name: r.name || '', ip: r.ip || '', family: r.family || '',
      login: r.login || 'unknown', account: r.account || '', escalation: r.escalation || '', escalationLabel: ESCALATION_LABEL[r.escalation] || '', cls: r.cls || 'unknown', clsLabel: SURVEY_LABEL[r.cls] || SURVEY_LABEL.unknown || '모름',
      isAdmin: r.is_admin == null ? null : r.is_admin === 1, isDc: r.is_dc == null ? null : r.is_dc === 1, builtinAdmin: r.builtin_admin || '', domain: typeof a.domain === 'boolean' ? a.domain : (a.domain || null),
      change: Array.isArray(a.change) ? a.change : [], skipped: Array.isArray(a.skipped) ? a.skipped.map((x) => ({ account: x.account, why: reasonText(x.why) || x.why })) : [],
      isLocal: a.isLocal || {}, uses: a.uses || {}, reason: r.reason || '', reasonText: reasonText(r.reason), opId: r.op_id || '',
    };
  });
}

/** 전각 기호로 시작하는 칸 — 공용 수식 가드(`util/csv.js`)는 반각(= + - @)만 본다. 전각(＝ ＋ － ＠)도 수식으로 읽힐 수 있어 여기서 더한다(v3.141 C24 — 공용 함수는 웹 · pyportal 과 세 벌이 같아야 해 두었다). */
const wideGuard = (v) => (typeof v === 'string' && /^[＝＋－＠]/.test(v) ? `'${v}` : v);
/** 이 기능의 CSV 한 줄 — 공용 가드(`csvLine`) + 전각 가드. 로그인 정보 종합과 정책 준수 현황(policyView.js)이 함께 쓴다. */
export const csvRow = (cells) => csvLine(cells.map(wideGuard));
const stampOf = (ts) => (Number.isFinite(ts) && ts > 0 ? localStamp(ts) : '');
/** 로그인 정보 종합 CSV(비밀 없음 · 수식 주입 방지 · 시각은 포탈 시각 `localStamp` — 다른 CSV 와 같은 규약). 열은 맨 뒤에만 더한다(이름 · 순서로 읽는 쪽이 있다). */
export function surveyCsv(rows) {
  const head = ['법인', '서버', '주소', '종류', '로그인', '로그인 계정', '분류', '승격', '관리자', '도메인 컨트롤러', '바꿀 계정', '건너뛴 계정', '사유', '점검 시각', '도메인 가입'];
  const yn = (v) => (v == null ? '모름' : v ? '예' : '아니오');
  const lines = [csvRow(head)];
  for (const r of rows) lines.push(csvRow([r.corpName, r.name, r.ip, KIND_LABEL[r.kind] || r.kind, r.login === 'ok' ? '됨' : r.login === 'reject' ? '안 됨(거부)' : '확인 못 함', r.account, r.clsLabel, r.escalationLabel, r.family === 'windows' ? yn(r.isAdmin) : '', r.family === 'windows' ? yn(r.isDc) : '', r.change.join(' '), r.skipped.map((x) => `${x.account}(${x.why})`).join(' '), r.reasonText, stampOf(r.ts),
    r.family !== 'windows' ? '' : typeof r.domain === 'string' && r.domain ? r.domain : yn(r.domain)]));
  return `${CSV_BOM}${lines.join('\r\n')}\r\n`;
}

/* ── 대상 줄의 회차 상태(v3.141 F-1 · H1 · H2) ─────────────────────────────
 * 예전에는 열린 회차의 상태만 붙였다 — 회차를 닫는 순간 '제외 · 일부만 변경 · 되돌림 · 거절 · 불일치' 가 사라지고 원장 단계만 남아,
 *   계정 하나만 바뀐 서버와 되돌린 서버가 '변경 · 검증됨' 으로, 손대지 못한 서버가 '변경 기록 없음' 으로 보였다(재현 `pwrotateHunt3123w` F-1).
 *   그래서 열린 회차가 다루지 않는 서버에는 **마지막으로 닫은 회차의 결과**(`last`)를 함께 싣는다. 값 · 지문 · 계정 목록은 싣지 않는다. */

/** 한 문장이 읽는 줄 수 — 회차 하나가 2만 대일 수 있다. 문장 사이에서 시간 기준으로 양보한다. */
const PAGE = 2000;
/** 찾을 서버가 이만큼 이하로 줄면 회차를 통째로 읽지 않고 그 서버만 짚는다(옛 회차에만 있는 몇 대 때문에 큰 회차들을 전부 읽지 않게). */
const TAIL = 500;
/** 값이 바뀌었(을 수 있)거나 바꾸는 중인 상태 — 이 밖(대기 · 불일치 · 닿지 못함 · 거절 · 제외)은 '남은 계정을 바꾸지 않았다' 다. 웹 `pwText.js TOUCHED`(`rowStatus`)와 같은 목록(시험이 대조). */
export const TOUCHED = new Set(['running', 'sent', 'changed', 'verify-pending', 'check', 'reverted']);
/** 결과로 보는 회차 — 닫은 회차 + 변경을 시작한 뒤 취소된 회차(v3.122 까지는 그럴 수 있었다). 시작 전에 취소한 회차는 아무것도 하지 않았다. */
const CLOSED = "(o.status = 'done' OR (o.status = 'cancelled' AND o.wave >= 0))";
/** 회차가 그 서버를 다룬 줄 — 건너뜀(같은 작전에서 이미 끝남) · 다른 회차가 잡고 있어 뺀 줄은 결과가 아니다(더 앞 회차를 본다: 나중에 만든 회차가 먼저 닫혀도 결과를 가리지 않게). */
const HANDLED = "t.state != 'skipped' AND NOT (t.state = 'excluded' AND t.reason IS 'in-other-op')";
const isHandled = (t) => t.state !== 'skipped' && !(t.state === 'excluded' && t.reason === 'in-other-op');

/** 회차 대상에서 읽는 칸. `part` = 이 회차가 바꾼 계정이 하나라도 있는가(계정 목록 JSON 을 열지 않고 글자로 본다 — 목록은 `runner.mergeAccounts` 가 쓴다). */
const OPT_COLS = `t.key, t.state, t.pre_state, t.reason, t.pre_reason, instr(t.accounts, '"state":"changed"') > 0 AS part`;
/** 회차 하나의 대상을 나눠 읽는다. */
async function eachTarget(db, opId, pause, fn) {
  let from = '';
  for (;;) {
    const page = db.all(`SELECT ${OPT_COLS} FROM op_targets t WHERE t.op_id = ? AND t.key > ? ORDER BY t.key LIMIT ${PAGE}`, opId, from);
    for (const t of page) fn(t);
    if (page.length < PAGE) return;
    from = page[page.length - 1].key; await pause();
  }
}

/** 원장을 나눠 읽는다(2만 줄을 한 문장으로 읽으면 그동안 다른 요청이 기다린다). 값 칸은 읽지 않는다. */
async function eachLedger(db, pause, fn) {
  let from = 0;
  for (;;) {
    const page = db.all(`SELECT rowid AS rid, key, account, phase, campaign, changed_at, verified_at, cur IS NOT NULL AS has, ${DOUBTED()} AS maybe, ${LOGIN_ONLY()} AS login FROM ledger WHERE rowid > ? ORDER BY rowid LIMIT ${PAGE}`, from);
    for (const l of page) fn(l);
    if (page.length < PAGE) return;
    from = page[page.length - 1].rid; await pause();
  }
}

/**
 * 마지막으로 닫은 회차의 결과 — 서버마다 그 서버를 다룬 가장 최근 회차. 최신 회차부터 회차마다 읽고 전부 풀리면 멈춘다(대상 수만큼 조회하지 않는다).
 * 한 서버를 실제로 잡는 회차는 시간이 겹치지 않으므로(`ops.createOp` 의 busy) 만든 순서가 곧 다룬 순서다.
 * @param {string[]} keys @param {(t:object, o:object) => object|null} toRow null 이면 원장이 답이다(이 작전에서 전부 검증됨)
 */
async function lastResults(db, kind, keys, toRow, pause) {
  const out = new Map();
  // 결과가 있는 서버만 먼저 고른다 — 회차에 든 적 없는 서버가 섞이면 '전부 풀림' 이 되지 않아 옛 회차를 끝까지 훑게 된다
  const want = new Set();
  for (let i = 0; i < keys.length; i += PAGE) {
    for (const r of db.all(`SELECT k.value AS key FROM json_each(?) k WHERE EXISTS (SELECT 1 FROM op_targets t JOIN ops o ON o.id = t.op_id WHERE t.key = k.value AND o.kind = ? AND ${CLOSED} AND ${HANDLED})`, JSON.stringify(keys.slice(i, i + PAGE)), kind)) want.add(r.key);
    await pause();
  }
  if (!want.size) return out;
  for (const o of db.all(`SELECT o.id, o.campaign FROM ops o WHERE o.kind = ? AND ${CLOSED} ORDER BY o.created_at DESC, o.rowid DESC`, kind)) {
    const take = (t) => { if (!want.has(t.key) || !isHandled(t)) return; want.delete(t.key); const v = toRow(t, o); if (v) out.set(t.key, v); };
    if (want.size <= TAIL) db.all(`SELECT ${OPT_COLS} FROM json_each(?) k CROSS JOIN op_targets t ON t.op_id = ? AND t.key = k.value`, JSON.stringify([...want]), o.id).forEach(take);
    else await eachTarget(db, o.id, pause, take);
    if (!want.size) break;
    await pause();
  }
  return out;
}

/**
 * 대상 목록 + 원장 상태 + 회차 상태(화면: 대상 · VM 폴더).
 *  · `op`   = 열린 회차에서의 상태(한 서버가 열린 회차 둘에 있으면 실제로 다루는 쪽 — 제외 · 건너뜀이 아닌 쪽)
 *  · `last` = 열린 회차가 다루지 않는 서버의, 마지막으로 닫은 회차의 결과 `{ opId, campaign, state, reason, partial }`(없으면 null)
 *  · `partial` = 그 작전에서 계정 일부만 바뀌었다(그 회차의 계정별 결과, 또는 같은 작전의 앞 회차가 검증한 계정이 있는데 이 회차가 나머지를 바꾸지 않음)
 *  · `moved` = 이 등록이 **다른 서버를 가리키게 됐다**(주소 · vCenter 가 바뀜) — 앞 서버의 원장은 남아 있고 이 줄은 새 기록이다. 같은 서버를 옮긴 것이면 사람이 앞 비밀번호를 후보로 넣어야 한다(칸은 그때만 있다)
 *  · `gaps` = 목록에 넣지 못한 것(`targets.loadTargets` 가 준 그대로 · 주지 않으면 null)
 */
export async function targetsWithStatus(kind = 'os', { _load = loadTargets } = {}) {
  const { rows, vcenters, gaps = null } = await _load(kind);
  const db = await pwDb();
  const pause = createYielder();
  const led = new Map();
  // v3.141(재현 `pwrotateHunt3123a` S1): 원장의 현재 값이 그 서버에서 거부된 계정(거부 표지)이 있으면 함께 알린다 — 예전에는 회차를 닫고 나면 그 서버가 '변경 · 검증됨'(초록)으로 보였다
  const stale = new Map(db.all('SELECT key, account, why FROM ledger_stale').map((r) => [`${r.key}\n${r.account}`, r.why])); const has = new Set(); const maybe = new Set();   // has = 원장에 현재 값이 있는 기록 · maybe = 그 값이 바뀌었을 수 있다(같은 서버일 수 있는 다른 기록에서 바꿨다 — stale.js)
  const doneIn = new Map();   // '서버\n작전' → 그 작전에서 검증된 계정 수(원장의 작전 이름은 검증될 때만 바뀐다)
  await eachLedger(db, pause, (l) => {
    if (l.phase === 'verified' && l.campaign && !stale.has(`${l.key}\n${l.account}`)) { const k = `${l.key}\n${l.campaign}`; doneIn.set(k, (doneIn.get(k) || 0) + 1); }
    const cur = led.get(l.key); if (l.has) { has.add(l.key); if (l.maybe) maybe.add(l.key); }
    if (l.login) return;   // 로그인에만 쓴 계정은 이 서버에서 바꿀 계정이 아니다 — 세면 전부 바꾼 서버가 '전부 바뀜' 이 아니게 된다
    // 서버 한 대에 계정이 여럿이면 가장 주의가 필요한 단계를 보인다
    const rank = { sent: 5, check: 4, planned: 3, verified: 2, none: 1 };
    if (!cur || (rank[l.phase] || 0) > (rank[cur.phase] || 0)) led.set(l.key, { phase: l.phase, campaign: l.campaign || '', changedAt: l.changed_at ?? null, verifiedAt: l.verified_at ?? null, accounts: (cur?.accounts || 0) + 1 });
    else cur.accounts += 1;
  });
  const weight = (why) => (why === 'elsewhere' ? 1 : why === 'other-server' ? 2 : 3);   // 계정마다 까닭이 다르면 거부된 것(까닭 없음)을 먼저, 그다음 다른 서버의 값을 말한다
  for (const [k, why] of stale) { const l = led.get(k.slice(0, k.indexOf('\n'))); if (!l) continue; if (!l.stale || weight(why) > weight(l.staleWhy)) l.staleWhy = weight(why) === 3 ? '' : why; l.stale = true; }
  for (const k of maybe) { const l = led.get(k); if (!l.stale) l.maybe = true; }
  // 사람이 지정한 종류(v3.116 D7) — 화면이 '사람 지정' 을 표시하고 풀 수 있게. 대상 수만큼 묻지 않는다(한 문장)
  const marked = new Map(db.all("SELECT key, kind FROM marks WHERE kind IN ('linux','windows')").map((m) => [m.key, m.kind]));
  // 이 작전에서 원장의 계정이 전부 검증된 서버가 회차를 만들 때 꺼져 있었으면 '건너뜀' 이 아니라 '제외' 로 적힌다(통로 판정이 먼저다) — 값은 이미 바뀌었으니 건너뜀으로 읽는다
  const allDone = (t, o) => t.state === 'excluded' && doneIn.has(`${t.key}\n${o.campaign}`) && doneIn.get(`${t.key}\n${o.campaign}`) === led.get(t.key)?.accounts;
  const toRow = (t, o) => {
    if (allDone(t, o)) return null;
    const state = effState(t);
    return { opId: o.id, campaign: o.campaign, state, reason: (state === t.state ? t.reason : t.pre_reason) || '', partial: !TOUCHED.has(state) && (!!t.part || doneIn.has(`${t.key}\n${o.campaign}`)) };
  };
  const live = new Map();   // key → { n: 고를 순서(3 다루는 중 · 2 제외 · 1 다루지 않음), v }
  for (const o of db.all("SELECT id, campaign FROM ops WHERE status IN ('idle','running','paused') ORDER BY created_at, rowid")) {
    await eachTarget(db, o.id, pause, (t) => {
      const v = isHandled(t) ? toRow(t, o) : null;
      const n = !v ? 1 : t.state === 'excluded' ? 2 : 3;
      if (n >= (live.get(t.key)?.n || 0)) live.set(t.key, { n, v: v || { opId: o.id, campaign: o.campaign, state: isHandled(t) ? 'skipped' : t.state, reason: isHandled(t) ? '' : t.reason || '', partial: false } });
    });
    await pause();
  }
  // 앞 회차가 '결과 모름 · 확인 필요' 로 남긴 서버는 새 회차가 아직 손대기 전이면 그 회차의 결과도 함께 준다(화면이 '변경 대기' 로 덮지 않게)
  const needLast = (r) => { const l = live.get(r.key); if (!l || l.n === 1) return true; const ph = led.get(r.key)?.phase; return !TOUCHED.has(l.v.state) && (ph === 'sent' || ph === 'check'); };
  const last = await lastResults(db, kind, rows.filter(needLast).map((r) => r.key), toRow, pause);
  return {
    vcenters, gaps,
    rows: rows.map((r) => ({
      key: r.key, kind: r.kind, type: r.kind, family: r.family, channel: r.channel, noChannel: r.noChannel, noChannelText: noChannelTextOf(r.noChannel), name: r.name, ip: r.ip, corp: r.corp, corpName: r.corpName, vcenterId: r.vcenterId, datacenterId: r.datacenterId,
      exec: r.exec, ad: r.ad, adDc: r.adDc, laps: r.laps, folderPath: r.folderPath, vmFolder: r.vmFolder, power: r.power, tools: r.tools, source: r.source || '', alt: r.alt || '', twin: twinView(r.twin), marked: marked.get(r.reg ?? r.key) || null, ...(!has.has(r.key) && r.was?.some((k) => has.has(k)) ? { moved: true } : {}),
      ledger: led.get(r.key) || null, op: live.get(r.key)?.v || null, last: last.get(r.key) || null,
    })),
  };
}

/* ── 추가 대상(물리 서버를 사람이 넣는다) ──────────────────────────────── */

export async function listExtra() { const db = await pwDb(); return db.all('SELECT id, corp, kind, name, host, port, agent, note, created_at FROM extra_targets ORDER BY corp, name'); }

/** 한 줄이 쓰는 글자 칸 → 최대 길이(포트는 따로 본다). 이름 · 메모는 보이는 글이라 넘치면 자르고, 나머지는 거절한다 — 자르면 다른 서버 · 다른 엣지를 가리킨다. */
const EXTRA_TEXT = Object.freeze({ host: 255, corp: 128, agent: 64, kind: 255, name: 120, note: 200 }); const EXTRA_CUT = ['name', 'note'];
/** 한 줄의 형(순수 · 맞으면 '') — 형이 틀린 값을 바꿔 저장하지 않는다(v3.141 반증 E-17 — 재현: 배열 · 참거짓이 주소 · 포트로 저장됐다). 모르는 칸의 이름은 이름 꼴일 때만 되풀이한다. */
function extraIssue(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return '서버 정보의 형식이 아닙니다';
  const odd = Object.keys(x).find((k) => k !== 'port' && !Object.hasOwn(EXTRA_TEXT, k));
  if (odd !== undefined) return `모르는 칸이 있습니다${/^\w{1,40}$/.test(odd) ? ` — ‘${odd}’` : ''}`;
  for (const [k, max] of Object.entries(EXTRA_TEXT)) {
    if (x[k] == null) continue;
    if (typeof x[k] !== 'string') return `‘${k}’ 칸은 글자여야 합니다`;
    if (!EXTRA_CUT.includes(k) && x[k].trim().length > max) return `‘${k}’ 칸이 너무 깁니다(최대 ${max}자)`;
  }
  const p = x.port; return p == null || p === '' || Number.isInteger(p) || (typeof p === 'string' && /^-?\d{1,10}$/.test(p)) ? '' : '포트는 정수여야 합니다';
}
const lineErrors = (errors) => Object.assign(opError(400, errors[0]), { errors: errors.slice(0, 20) });

/**
 * 추가 대상 요청의 **형식 검사**(순수 — DB · 등록부를 읽지 않는다. v3.118: 라우트가 OTP 확인 앞에서도 부른다 — 판정은 이 함수 하나).
 * 줄: { corp(vCenter id), kind:'bm-linux'|'bm-windows', name, host, port?, agent?, note? }. 틀리면 400(첫 사유 + errors 20건까지), 맞으면 정리한 줄 목록(id 는 저장할 때 붙인다).
 */
export function parseExtra(list = []) {
  if (!Array.isArray(list) || !list.length) throw opError(400, '넣을 서버가 없습니다');
  if (list.length > 5000) throw opError(400, '한 번에 5,000대까지 넣을 수 있습니다');
  const clean = []; const errors = [];
  list.forEach((x, i) => {
    const no = (why) => { errors.push(`${i + 1}번째 줄: ${why}`); };
    const odd = extraIssue(x); if (odd) { no(odd); return; }
    const host = s(x.host, 255); const kind = x.kind === 'bm-windows' || x.kind === 'bm-linux' ? x.kind : null;
    // 물리 Windows 의 통로는 WinRM 이고 포트는 설정값이다(`targets.js` — 여기 적은 포트는 쓰이지 않는다). 22 로 적어 두면 화면이 '주소:22' 로 보였다(v3.116 D10) → 0(없음)
    const port = kind === 'bm-windows' ? 0 : (x.port == null || x.port === '' ? 22 : Number(x.port));
    if (!HOST_RE.test(host)) { no('주소 형식이 아닙니다'); return; }
    if (ambiguousHost(host)) { no('주소 형식이 아닙니다 — 숫자로 된 주소는 0 을 채우지 않은 네 칸(예: 10.1.2.3)으로 적어 주세요'); return; }   // v3.141 반증 E-2: '010.0.0.5' 를 받아 8.0.0.5 로 접속했다
    { const why = ssrfBlockReason(`https://${host.includes(':') ? `[${host}]` : host}`); if (why) { no(`쓸 수 없는 주소입니다 — ${why}`); return; } }   // v3.93 점검 ④-5: 후보 비밀번호를 루프백 · 링크 로컬 · 메타데이터 주소로 보내지 않는다
    if (!kind) { no('종류는 bm-linux 또는 bm-windows 입니다'); return; }
    if (kind !== 'bm-windows' && !(port >= 1 && port <= 65535)) { no('포트가 범위 밖입니다'); return; }
    clean.push({ corp: s(x.corp, 128), kind, name: s(x.name, 120) || s(host, 120), host, port, agent: s(x.agent, 64), note: s(x.note, 200) });
  });
  // v3.116 D11: 한 요청 안의 같은 주소 · 포트 · 종류는 받지 않는다(뒤의 것이 '중복 주소 제외' 로만 남았다) · 법인은 등록부에 있는 id 만(빈 값 = 법인 미지정 — 중앙에서 실행 — 은 그대로)
  if (!errors.length) {
    const seen = new Map();
    clean.forEach((c, i) => { const k = `${c.kind}|${normHost(c.host)}|${c.port}`; if (seen.has(k)) errors.push(`${i + 1}번째 줄: ${seen.get(k) + 1}번째 줄과 같은 주소입니다`); else seen.set(k, i); });
  }
  if (errors.length) throw lineErrors(errors);
  return clean;
}

/** 종류 · 포트 · 주소 — 이것이 같아야 같은 서버일 수 있다. 종류는 사람이 지정했으면 그 값(`targets.js` 의 목록과 같다) · Windows 의 포트는 설정값이라 보지 않는다. 포트만 다른 줄은 잇지 않는다(한 주소에 포트로 여러 서버를 여는 곳이 있다). */
const spotOf = (x, mark) => `${(mark ? mark === 'windows' : x.kind === 'bm-windows') ? 'winrm' : `ssh:${Number(x.port) || 22}`}\n${normHost(x.host)}`;
const agentKey = (r) => s(r.agent, 64).toLowerCase();
/** 자리(`spotOf`)가 같은 두 줄이 같은 서버**일 수 있는가**(순수) — 목록의 중복 판정과 같은 규칙(`targets.js sameUnit`)에, 같은 엣지 이름을 적은 두 줄을 더한 것이다. 그때도 법인이 양쪽에 다 있고 다르면 아니다. */
const sameExtra = (a, b) => sameUnit(a, b) || (agentKey(a) === agentKey(b) && !(a.corp && b.corp && a.corp !== b.corp));
const extraName = (r) => `${r.name && r.name !== r.host ? `${r.name} ` : ''}${r.host}${r.port ? `:${r.port}` : ''}`;

/** 한꺼번에 넣기 — 형식은 `parseExtra`, 법인이 등록부에 있는지 · 이미 있는 줄과 같은 서버인지는 여기서(등록부 · DB 를 읽는다). 하나라도 걸리면 아무것도 넣지 않는다. 지웠던 서버를 다시 넣으면 새 번호를 받는다 — 앞 기록은 `records.peersOf` 가 찾는다. */
export async function addExtra(list = [], { _vcenters = null } = {}) {
  const clean = parseExtra(list);
  const corps = clean.some((c) => c.corp) ? new Set((_vcenters || (await loadTargets('esxi')).vcenters).map((v) => String(v.id))) : null;
  if (clean.some((c) => c.corp && !corps.has(c.corp))) throw opError(400, '등록부에 없는 법인(vCenter)이 있습니다 — 넣지 않았습니다');
  const db = await pwDb();
  db.tx(() => {
    const marks = new Map(db.all("SELECT key, kind FROM marks WHERE kind IS NOT NULL AND key LIKE 'x:%'").map((m) => [m.key, m.kind]));
    const live = new Map(); for (const r of db.all('SELECT id, corp, kind, name, host, port, agent FROM extra_targets')) { const k = spotOf(r, marks.get(`x:${r.id}`)); const l = live.get(k); if (l) l.push(r); else live.set(k, [r]); }
    const errors = []; clean.forEach((c, i) => { const r = (live.get(spotOf(c)) || []).find((x) => sameExtra(x, c)); if (r) errors.push(`${i + 1}번째 줄: 이미 있는 추가 대상과 같은 주소입니다(${extraName(r)}) — 고치려면 그 줄을 지운 뒤 다시 넣으세요. 주소만 같은 다른 서버이면 두 줄에 각자의 법인을 적거나 한쪽에 엣지 이름을 적어 구분하세요`); });
    if (errors.length) throw lineErrors(errors);
    for (const c of clean) db.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)', crypto.randomBytes(8).toString('hex'), c.corp, c.kind, c.name, c.host, c.port, c.agent, c.note, Date.now());
  });
  return { added: clean.length, names: clean.map(extraName) };   // names 는 감사 기록용(어느 서버를 넣었는가)
}
/** 지우기. ledger = 그 서버의 원장에 현재 값이 있는 계정 수: 지워도 원장은 남는다(화면이 알린다). */
export async function removeExtra(id) {
  const db = await pwDb(); const x = String(id);
  return db.tx(() => {
    const row = db.get('SELECT name, host, port FROM extra_targets WHERE id = ?', x); if (!row) return { removed: 0, ledger: 0, name: '' };
    db.run('DELETE FROM extra_targets WHERE id = ?', x);
    return { removed: 1, ledger: Number(db.get('SELECT COUNT(*) AS n FROM ledger WHERE key = ? AND cur IS NOT NULL', `x:${x}`).n), name: extraName(row) };
  });
}

/**
 * 종류 지정 요청의 **형식 검사**(순수 — v3.118: 라우트가 OTP 확인 앞에서도 부른다). 대상 번호 꼴 · 종류 값.
 * 모르는 종류 값은 '지움' 으로 읽지 않고 거절한다(예전에는 `kind:'solaris'` 가 말없이 지정을 지웠다 — 요청한 것과 다른 동작).
 */
export function markFormat(key, { kind = '', laps = null } = {}) {
  const k = typeof key === 'string' ? s(key, 300) : '';
  if (!/^[A-Za-z]{1,8}:[^\s]{1,280}$/.test(k)) throw opError(400, '대상 번호 형식이 아닙니다');
  if (!(kind == null || kind === '' || kind === 'linux' || kind === 'windows')) throw opError(400, '종류는 linux · windows 또는 빈 값(지정 풀기)입니다 — 바꾸지 않았습니다');
  if (!(laps == null || typeof laps === 'boolean')) throw opError(400, 'LAPS 표지는 참 · 거짓 또는 빈 값입니다 — 바꾸지 않았습니다');
  return { k, kd: kind === 'linux' || kind === 'windows' ? kind : null, lp: laps === true ? 1 : laps === false ? 0 : null };
}

/**
 * 사람이 지정한 종류 · LAPS 표지(게스트 OS 를 못 읽은 서버 · AD 로 알 수 없는 서버). kind: 'linux'|'windows'|''(지움) · laps: 참|거짓|null(지움).
 *  **주지 않은 칸은 그대로 둔다**(v3.141 — 재현: 화면의 '종류 지정' 은 종류만 보내는데 사람이 지정한 'LAPS 아님' 이 함께 지워져, 그 서버가 다음 회차에서 말없이 'LAPS' 로 제외됐다). 둘 다 비면 줄을 지운다.
 *  지정은 **등록 번호**에 붙는다(records.js) — 화면이 보내는 번호는 기록 번호라 목록에서 찾아 바꾼다. 겹쳐서 뺀 줄에 한 LAPS 지정은 남은 줄에도 쓰인다(`targets.composeTargets`) — 그 줄에서 풀려면 지우지 말고 거짓(아님)을 지정한다.
 */
export async function setMark(key, { kind, laps, by = '', _targets = null } = {}) {
  const { k: asked, kd, lp } = markFormat(key, { kind, laps }); let k = asked;
  const db = await pwDb(); const listed = async () => (_targets || (await loadTargets('os')).rows).find((r) => r.key === asked);
  const read = () => { const m = db.get('SELECT kind, laps FROM marks WHERE key = ?', k); return { kind: m?.kind ?? null, laps: m?.laps ?? null }; };
  const put = (m) => {
    if (m.kind == null && m.laps == null) { db.run('DELETE FROM marks WHERE key = ?', k); return; }
    db.run('INSERT INTO marks (key, kind, laps, by, at) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, laps = excluded.laps, by = excluded.by, at = excluded.at', k, m.kind, m.laps, s(by, 64), Date.now());
  };
  const merged = () => { const m = read(); return { kind: kind === undefined ? m.kind : kd, laps: laps === undefined ? m.laps : lp }; };   // 읽고 쓰는 사이에 기다리지 않는다(다른 사람의 지정을 옛 값으로 덮지 않게)
  // 지우기는 대상 목록에 없어도 받는다(인벤토리에서 사라진 서버의 지정을 치울 수 있게). 지운 것이 없으면 그렇게 답한다.
  if (!kd && lp == null) {
    if (!db.get('SELECT 1 AS x FROM marks WHERE key = ?', k)) k = (await listed())?.reg ?? k;
    const was = read(); const m = merged(); const cleared = was.kind !== m.kind || was.laps !== m.laps; if (cleared) put(m);
    return { ok: true, cleared };
  }
  // v3.116 점검 D7(재현): 없는 키에도 200 이었다 — 지정은 지금 대상 목록(서버 OS)에 있는 서버에만. 목록을 못 읽으면 loadTargets 가 503.
  const row = await listed(); if (!row) throw opError(404, '대상 목록에 없는 서버입니다 — 지정하지 않았습니다');
  k = row.reg ?? k; put(merged());
  return { ok: true };
}
