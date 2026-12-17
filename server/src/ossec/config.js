/**
 * ossec/config.js — OS 보안 점검 설정 문서 · 변경 연산 · 대상 고르기(v3.78 안). **순수**.
 *
 * 설정은 보안 서비스의 DB 에 한 문서로 산다(rev 로 겹친 저장을 막는다 — 다른 사람의 저장을 조용히 덮지 않는다).
 * 포탈은 저장 · 조회를 정해 둔 호출(`config`)로만 한다. 판정 규칙은 설계 §5-10 · 결정 4 · 23 · 24 · 25 · 36.
 *
 *  - **기본 꺼짐**(결정 4): 켜지 않으면 주기 점검이 돌지 않는다. 수동 '지금 점검' 은 켜짐과 무관하게 관리자가 누를 수 있다.
 *  - 주기(1차): 주 1회 · 요일 · 시각(포탈 시각 KST). 법인 현지 시각 · 백업 시간대 피하기는 2차(타협 — 설계 결정 4 의 일부).
 *  - vCenter 마다 'all'(전부) · 'selected'(고른 대상만) · 'off'(끔). 기본 'all'.
 *  - 빼기(제외)는 **바뀌지 않는 대상 id** 로 · 사유 필수 · 기한 필수(최장 365일) · **기한이 지나도 저절로 다시 넣지 않는다**
 *    (결정 24 — '날짜 지남' 으로 따로 센다). 빼기를 풀어야 다시 들어간다.
 *  - 예외(항목 단위 보류): (대상, 항목) · 사유 · 기한 필수(최장 365일). 기한이 지나면 판정이 원래 결과로 돌아간다(judge.js).
 */
import { checkById } from './catalog.js';

export const CONFIG_V = 1;
export const MAX_DAYS = 365;
// selected 1만은 개수 상한이다 — 통신 크기를 보장하지 않는다: 요청 본문은 봉인(base64) 뒤 약 4/3 배라 대상 id 가 길면(약 75자 이상 × 1만)
// 통신 상한(1MB)을 넘는다. 크기는 라우트가 바이트로 막는다(dbg1 a5 · f1-6 — 예전 주석 '1만 ≈ 0.6MB 라 상한 안' 은 봉인 팽창을 빼고 셈한 것).
export const LIMITS = Object.freeze({ exclusions: 5000, exceptions: 5000, selected: 10_000, reason: 200, vcenters: 200 });
/**
 * 기한이 지난 예외를 남겨 두는 날(사용자 결정 2026-12-12 · 반증 10회차 S10-6): 예외를 더할 때 기한이 지난 지 이 날수를 넘은 예외를 먼저 지운 뒤 개수 상한을 본다
 * (지난 예외가 상한 5000 을 채워 새 예외를 막았다). 이 날수 동안은 누가 언제 끝났는지 화면에서 볼 수 있다. 예외는 지나면 원래 결과라 지워도 판정이 같다.
 * 빼기(결정 24 — 기한이 지나도 저절로 다시 넣지 않음)는 건드리지 않는다.
 */
export const EXCEPTION_EXPIRED_KEEP_DAYS = 30;
/**
 * 설정 수 칸의 범위 — 정규화(normalizeConfig) · 저장 검사(applyConfigOp) · 오류 문구가 이 상수 하나를 쓴다.
 * 화면은 숫자를 박지 않고 이 값을 받는다(라우트가 설정 조회 응답에 싣는다 — 루트 CLAUDE.md '주기 · 상한 숫자를 화면에 박지 말 것').
 */
export const CONFIG_RANGES = Object.freeze({
  concurrency: Object.freeze({ min: 1, max: 16 }),
  targetTimeoutSec: Object.freeze({ min: 30, max: 600 }),
});
/**
 * 회차 안에서 동시에 도는 vCenter 수(계약 C1 · 반증 10회차 S10-1) — 실행기(runner.js VC_PARALLEL)와 보안 서비스의 연결 상한(service/main.js MAX_CONN)이
 * **같은 상수**에서 셈한다. 일꾼은 vCenter 마다 '동시에 점검' 수(CONFIG_RANGES.concurrency 최대 16)만큼이고 일꾼마다 결과를 연결 하나로 넣으므로
 * 보안 서비스가 동시에 받는 적재는 최대 RUN_VC_PARALLEL × concurrency.max 다(예전 연결 상한 32 는 4 × 16 = 64 보다 작아 회차가 거짓 '응답 없음' 으로 멈췄다).
 */
export const RUN_VC_PARALLEL = 4;
const DAY = 86_400_000;
// 대상 id — VM 은 `vm|<vCenter id>|<instanceUuid>`(재등록 · 이름 변경에도 같다 — 설계 §10 D-22), instanceUuid 가 없으면 `vmid|<VM id>`(runner.js targetIdOf).
// 대상 id — `vm|<encodeURIComponent(vCenter id)>|<instanceUuid>` · `vmid|<encodeURIComponent(VM id)>`(runner.js targetIdOf).
// vCenter id 를 인코딩해 넣으므로 % · encodeURIComponent 가 남기는 글자를 받는다(반증 2 — 등록부 id 에 '/' · 공백이 있으면 대상이 조용히 빠졌다).
export const TARGET_ID_RE = /^[A-Za-z0-9._:@/|%!~*'()-]{1,1400}$/;   // 한글 128자 vCenter id 는 %XX 로 1,152자(반증 2차 — 600 이면 그 vCenter 의 대상이 빠졌다)
// vCenter id — 등록부(vcenter/registry.js normalize)와 같은 규칙: 1~128자 · 코드 32 미만 제어 문자 없음. **DEL(U+007F)은 등록부가 받는다**(dbg1 a11 —
// 여기서 좁히면 그 vCenter 의 대상 · 범위 알림이 400 으로 빠졌다). 등록부는 UTF-16 단위 128 · 여기는 코드 포인트 128 이라 여기가 더 넓다(좁지 않게).
export const VC_ID_RE = /^[^\u0000-\u001f]{1,128}$/u;
const MODES = Object.freeze(['all', 'selected', 'off']);

export function defaultConfig() {
  return { v: CONFIG_V, rev: 0, enabled: false, schedule: { weekday: 2, hour: 2 }, scheduleSetAt: null, concurrency: 4, targetTimeoutSec: 120, vcenters: Object.create(null), exclusions: [], exceptions: [], updatedAt: null, updatedBy: '' };
}

const clampInt = (v, lo, hi, def) => (Number.isSafeInteger(v) && v >= lo && v <= hi ? v : def);
const cleanText = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').trim().slice(0, max);

/** 저장된 문서를 읽을 때의 정규화 — 모르는 칸은 버리고, 틀린 항목은 뺀다(읽기는 관대하게, 쓰기는 엄격하게). */
export function normalizeConfig(doc) {
  const d = defaultConfig();
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return d;
  d.rev = clampInt(doc.rev, 0, Number.MAX_SAFE_INTEGER, 0);
  d.enabled = doc.enabled === true;
  d.schedule = { weekday: clampInt(doc.schedule?.weekday, 0, 6, 2), hour: clampInt(doc.schedule?.hour, 0, 23, 2) };
  d.scheduleSetAt = Number.isSafeInteger(doc.scheduleSetAt) && doc.scheduleSetAt > 0 ? doc.scheduleSetAt : null;
  d.concurrency = clampInt(doc.concurrency, CONFIG_RANGES.concurrency.min, CONFIG_RANGES.concurrency.max, 4);
  d.targetTimeoutSec = clampInt(doc.targetTimeoutSec, CONFIG_RANGES.targetTimeoutSec.min, CONFIG_RANGES.targetTimeoutSec.max, 120);
  // 원형 없는 객체 — vCenter id '__proto__' 가 원형을 바꾸고 조용히 사라지지 않게 · 'constructor' 같은 이름이 Object 의 것을 돌려주지 않게(dbg1 a10 · f1-14)
  d.vcenters = Object.create(null);
  if (doc.vcenters && typeof doc.vcenters === 'object' && !Array.isArray(doc.vcenters)) {
    for (const [vc, row] of Object.entries(doc.vcenters).slice(0, LIMITS.vcenters)) {
      if (!VC_ID_RE.test(vc) || !row || typeof row !== 'object') continue;
      const mode = MODES.includes(row.mode) ? row.mode : 'all';
      const selected = Array.isArray(row.selected) ? [...new Set(row.selected.filter((t) => typeof t === 'string' && TARGET_ID_RE.test(t)))].slice(0, LIMITS.selected) : [];
      d.vcenters[vc] = { mode, selected };
    }
  }
  const keepRow = (r) => r && typeof r === 'object' && typeof r.id === 'string' && TARGET_ID_RE.test(String(r.targetId || '')) && Number.isSafeInteger(r.until);
  d.exclusions = (Array.isArray(doc.exclusions) ? doc.exclusions : []).filter(keepRow).slice(0, LIMITS.exclusions)
    .map((r) => ({ id: r.id.slice(0, 40), targetId: r.targetId, name: cleanText(r.name, 200), vcenterId: VC_ID_RE.test(String(r.vcenterId || '')) ? r.vcenterId : '', reason: cleanText(r.reason, LIMITS.reason), until: r.until, by: cleanText(r.by, 80), at: Number.isSafeInteger(r.at) ? r.at : 0 }));
  d.exceptions = (Array.isArray(doc.exceptions) ? doc.exceptions : []).filter((r) => keepRow(r) && checkById.has(r.checkId)).slice(0, LIMITS.exceptions)
    .map((r) => ({ id: r.id.slice(0, 40), targetId: r.targetId, name: cleanText(r.name, 200), vcenterId: VC_ID_RE.test(String(r.vcenterId || '')) ? r.vcenterId : '', checkId: r.checkId, reason: cleanText(r.reason, LIMITS.reason), until: r.until, by: cleanText(r.by, 80), at: Number.isSafeInteger(r.at) ? r.at : 0 }));
  d.updatedAt = Number.isSafeInteger(doc.updatedAt) ? doc.updatedAt : null;
  d.updatedBy = cleanText(doc.updatedBy, 80);
  return d;
}

const bad = (msg) => Object.assign(new Error(msg), { status: 400, code: 'invalid' });
/** 기한 하한 — 화면은 '1일' 부터 받는다. 시계 차이를 위해 하루에서 한 시간을 뺀다(반증 6 — 지금 + 1ms 같은 0일 기한을 받았다). */
const UNTIL_SLACK_MS = 3_600_000;
const UNTIL_MIN_MS = DAY - UNTIL_SLACK_MS;
function untilOf(v, now) {
  // 수만(배열 · 16진 글자 · '1e15' 같은 글자를 Number() 로 바꿔 받지 않는다 — 반증 6)
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw bad('기한(날짜)이 필요합니다');
  if (v < now + UNTIL_MIN_MS) throw bad('기한은 하루 뒤부터입니다');
  // 상한에도 하한과 같은 한 시간 여유 — 브라우저 시계가 몇 초만 빨라도 '365일' 이 거절됐다(dbg1 d8)
  if (v > now + MAX_DAYS * DAY + UNTIL_SLACK_MS) throw bad(`기한은 최장 ${MAX_DAYS}일입니다`);
  return v;
}
/** 보이지 않는 글자(폭 없는 공백 · 방향 표시 · BOM) — 사유의 길이를 셀 때 뺀다(반증 6 — 그 글자만으로 된 사유를 받았다). */
// 서식 문자(Cf) · 공백(Z) · 제어(Cc) · 채움 글자(한글 채움 U+3164 · U+FFA0 · U+115F/1160 · 점자 빈칸 U+2800 · U+17B4/17B5) — 반증 2차에서 남은 것까지
const INVISIBLE_RE = /[\p{Cf}\p{Z}\p{Cc}\u3164\uFFA0\u115F\u1160\u2800\u17B4\u17B5\u034F]/gu;
const LETTER_RE = /[\p{L}\p{N}]/gu;
function reasonOf(v) {
  if (typeof v !== 'string') throw bad('사유는 글자여야 합니다');   // 객체가 '[object Object]' 로 저장됐다(반증 6)
  const r = cleanText(v, LIMITS.reason + 1);
  // 글자 · 숫자(\p{L} · \p{N})가 2자 이상 — 변형 선택자 · 결합 부호 · 몽골 변형 선택자 같은 보이지 않는 글자 둘만으로 된 사유를 받았다(dbg1 a9).
  // 채움 글자(U+3164 등)는 글자(Lo)라 INVISIBLE_RE 로 먼저 뺀다.
  if ((r.replace(INVISIBLE_RE, '').match(LETTER_RE) || []).length < 2) throw bad('사유를 적어 주세요(글자 · 숫자 2자 이상)');
  if (r.length > LIMITS.reason) throw bad(`사유는 ${LIMITS.reason}자까지입니다`);
  return r;
}
const targetOf = (v) => { const t = String(v ?? ''); if (!TARGET_ID_RE.test(t)) throw bad('대상 id 형식이 아닙니다'); return t; };

/**
 * 변경 연산 하나를 적용한 **새 문서**를 돌려준다(입력은 바꾸지 않는다). rev 가 다르면 409.
 * @param {object} cur normalizeConfig 결과
 * @param {{ op:string, rev:number, ... }} req
 * @param {{ now:number, actor:string, newId:()=>string, osOf?:(targetId:string)=>('linux'|'windows'|null), stats?:object }} ctx  osOf — 대상의 최신 결과 OS(예외 검사) ·
 *   stats — 넘기면 연산이 한 일을 적는다(exception-add: prunedExceptions — 지운 지난 예외 수)
 */
export function applyConfigOp(cur, req, { now, actor, newId, osOf = null, stats = null }) {
  if (!req || typeof req !== 'object') throw bad('요청 형식이 아닙니다');
  if (req.rev !== cur.rev) throw Object.assign(new Error('다른 사람이 먼저 설정을 바꿨습니다 — 화면을 새로 읽고 다시 저장하세요'), { status: 409, code: 'rev-mismatch', rev: cur.rev });
  const next = structuredClone(cur);
  next.vcenters = Object.assign(Object.create(null), next.vcenters);   // structuredClone 이 원형 없는 객체를 보통 객체로 만든다 — 다시 원형 없이(dbg1 a10)
  const by = cleanText(actor, 80);
  switch (req.op) {
    case 'schedule': {
      const s = req.schedule || {};
      if (typeof req.enabled !== 'boolean') throw bad('켜짐 여부가 필요합니다');
      next.enabled = req.enabled;
      next.schedule = { weekday: clampInt(s.weekday, 0, 6, NaN), hour: clampInt(s.hour, 0, 23, NaN) };
      if (Number.isNaN(next.schedule.weekday) || Number.isNaN(next.schedule.hour)) throw bad('요일(0~6) · 시각(0~23)이 틀렸습니다');
      const { concurrency: cr, targetTimeoutSec: tr } = CONFIG_RANGES;
      next.concurrency = clampInt(req.concurrency, cr.min, cr.max, NaN);
      next.targetTimeoutSec = clampInt(req.targetTimeoutSec, tr.min, tr.max, NaN);
      if (Number.isNaN(next.concurrency) || Number.isNaN(next.targetTimeoutSec)) throw bad(`동시 점검 수(${cr.min}~${cr.max}) · 대상 시한(${tr.min}~${tr.max}초)이 틀렸습니다`);
      // 켜거나 요일 · 시각을 바꾼 순간 — 그 뒤의 슬롯부터 돈다(켜자마자 지난 슬롯을 '놓친 것' 으로 보고 업무 시간에 돌지 않게 — 5축 1-2)
      if (next.enabled && (!cur.enabled || cur.schedule.weekday !== next.schedule.weekday || cur.schedule.hour !== next.schedule.hour || !cur.scheduleSetAt)) next.scheduleSetAt = now;
      break;
    }
    case 'vcenter-mode': {
      const vc = String(req.vcenterId ?? '');
      if (!VC_ID_RE.test(vc)) throw bad('vCenter id 형식이 아닙니다');
      if (!MODES.includes(req.mode)) throw bad('방식은 전부 · 고른 대상만 · 끔 중 하나입니다');
      const sel = req.selected == null ? ((Object.hasOwn(next.vcenters, vc) ? next.vcenters[vc].selected : null) || []) : req.selected;
      if (!Array.isArray(sel) || sel.length > LIMITS.selected) throw bad('고른 대상 목록이 틀렸습니다');
      next.vcenters[vc] = { mode: req.mode, selected: [...new Set(sel.map(targetOf))] };
      if (Object.keys(next.vcenters).length > LIMITS.vcenters) throw bad('vCenter 가 너무 많습니다');
      break;
    }
    case 'exclude-add': {
      const targetId = targetOf(req.targetId);
      if (next.exclusions.some((x) => x.targetId === targetId)) throw Object.assign(new Error('이미 뺀 대상입니다 — 기한을 바꾸려면 연장하세요'), { status: 409, code: 'exists' });
      if (next.exclusions.length >= LIMITS.exclusions) throw bad('뺀 대상이 너무 많습니다');
      next.exclusions.push({ id: newId(), targetId, name: cleanText(req.name, 200), vcenterId: VC_ID_RE.test(String(req.vcenterId || '')) ? req.vcenterId : '', reason: reasonOf(req.reason), until: untilOf(req.until, now), by, at: now });
      break;
    }
    case 'exclude-extend': {
      const x = next.exclusions.find((e) => e.id === req.id);
      if (!x) throw Object.assign(new Error('그 빼기 항목이 없습니다'), { status: 404, code: 'not-found' });
      x.until = untilOf(req.until, now); x.reason = reasonOf(req.reason); x.by = by; x.at = now;
      break;
    }
    case 'exclude-remove': {
      const before = next.exclusions.length;
      next.exclusions = next.exclusions.filter((e) => e.id !== req.id);
      if (next.exclusions.length === before) throw Object.assign(new Error('그 빼기 항목이 없습니다'), { status: 404, code: 'not-found' });
      break;
    }
    case 'exception-add': {
      const targetId = targetOf(req.targetId);
      if (!checkById.has(req.checkId)) throw bad('모르는 항목 번호입니다');
      // 그 대상의 OS 항목에만(dbg1 d1) — 최신 결과의 OS 를 아는 때만 본다(모르면 얹힐 결과가 없다)
      const tos = typeof osOf === 'function' ? osOf(targetId) : null;
      if (tos && checkById.get(req.checkId).os !== tos) throw bad(`이 대상(${tos === 'linux' ? 'Linux' : 'Windows'})의 항목이 아닙니다`);
      // 기한이 지난 예외는 없는 것으로 보고 새 것으로 바꾼다(dbg1 d9 — '이미 예외가 있습니다' 409 였다)
      next.exceptions = next.exceptions.filter((x) => !(x.targetId === targetId && x.checkId === req.checkId && x.until <= now));
      // 기한이 지난 지 EXCEPTION_EXPIRED_KEEP_DAYS 를 넘은 예외를 지운 뒤 상한을 본다(사용자 결정 2026-12-12) — 지운 수는 stats 로(감사 로그)
      const keepFrom = now - EXCEPTION_EXPIRED_KEEP_DAYS * DAY;
      const before = next.exceptions.length;
      next.exceptions = next.exceptions.filter((x) => x.until >= keepFrom);   // 지난 지 정확히 30일은 남긴다(30일을 "넘은" 것만)
      if (stats) stats.prunedExceptions = before - next.exceptions.length;
      if (next.exceptions.some((x) => x.targetId === targetId && x.checkId === req.checkId)) throw Object.assign(new Error('이미 예외가 있습니다'), { status: 409, code: 'exists' });
      if (next.exceptions.length >= LIMITS.exceptions) throw bad('예외가 너무 많습니다');
      // 이름 · vCenter 도 싣는다 — 빼기 목록과 같이 화면이 내부 id 대신 이름을 보인다(Chromium 판독: 예외 목록에 'vm|vc…|uuid' 가 나왔다).
      next.exceptions.push({ id: newId(), targetId, name: cleanText(req.name, 200), vcenterId: VC_ID_RE.test(String(req.vcenterId || '')) ? req.vcenterId : '', checkId: req.checkId, reason: reasonOf(req.reason), until: untilOf(req.until, now), by, at: now });
      break;
    }
    case 'exception-remove': {
      const before = next.exceptions.length;
      next.exceptions = next.exceptions.filter((e) => e.id !== req.id);
      if (next.exceptions.length === before) throw Object.assign(new Error('그 예외가 없습니다'), { status: 404, code: 'not-found' });
      break;
    }
    default: throw bad('모르는 설정 연산입니다');
  }
  next.rev = cur.rev + 1;
  next.updatedAt = now;
  next.updatedBy = by;
  return normalizeConfig(next);
}

/**
 * 설정이 정한 점검 범위 판정 — 회차의 대상 고르기와 조회(보안 서비스의 '범위 밖')가 **같은 판정**을 쓴다(dbg1 f8 · 판정 코어 하나).
 * 돌려주는 함수: (vCenter id, 대상 id) → 'off'(그 vCenter 를 끔) · 'notSelected'(고른 대상만인데 고르지 않음) · null(범위 안).
 * vCenter 마다 고른 대상 Set 하나(includes 는 대상 × 고른 수 — 5축 3-2) · own 판정(설정이 통신으로 오면 보통 객체 — '__proto__' · 'constructor').
 */
export function configScopeOf(cfg) {
  const vcs = cfg?.vcenters || {};
  const sets = new Map();
  return (vcId, targetId) => {
    const vc = Object.hasOwn(vcs, vcId) ? vcs[vcId] : null;
    if (!vc || vc.mode === 'all') return null;
    if (vc.mode === 'off') return 'off';
    if (vc.mode === 'selected') {
      let x = sets.get(vcId);
      if (!x) { x = new Set(Array.isArray(vc.selected) ? vc.selected : []); sets.set(vcId, x); }
      return x.has(targetId) ? null : 'notSelected';
    }
    return null;
  };
}

/**
 * 이번 회차에 점검할 대상을 고른다. 후보는 포탈이 인벤토리에서 만든다({ id, vcenterId, name, os, collectable, why }).
 * @returns {{ targets: object[], skipped: Object<string, number> }}
 */
export function selectTargets(candidates, cfg, { now, onlyIds = null } = {}) {
  const skipped = { off: 0, notSelected: 0, excluded: 0, excludedExpired: 0, notCollectable: 0, notRequested: 0 };
  const excl = new Map(cfg.exclusions.map((e) => [e.targetId, e]));
  const only = onlyIds ? new Set(onlyIds) : null;
  const outOf = configScopeOf(cfg);
  const targets = [];
  for (const c of candidates) {
    if (only && !only.has(c.id)) { skipped.notRequested += 1; continue; }
    const why = outOf(c.vcenterId, c.id);
    if (why) { skipped[why] += 1; continue; }
    const x = excl.get(c.id);
    if (x) { if (x.until <= now) skipped.excludedExpired += 1; else skipped.excluded += 1; continue; }   // 결정 24 — 기한이 지나도 저절로 넣지 않는다
    if (c.collectable === false) { skipped.notCollectable += 1; continue; }
    targets.push(c);
  }
  return { targets, skipped };
}

/** 주기 점검을 돌릴 때인가 — 이번 주의 정한 요일 · 시각이 지났고 그 뒤로 주기 점검이 없었으면. now · lastScheduledAt 은 ms, tzOffsetMin 은 포탈 시각의 UTC 차(분). */
/** 놓친 슬롯을 따라잡는 창 — 포탈이 슬롯 시각에 꺼져 있었으면 이 안에서만 돈다(그 뒤는 다음 주 — 백업 시간대를 피해 정한 시각이 업무 시간으로 밀리지 않게). */
export const CATCHUP_MS = 3 * 3_600_000;
/** 한 슬롯에 도는 주기 회차의 최대 수 — 끊긴 회차(포탈 재시작 · 업그레이드)를 한 번만 더 돈다(계약 C2 · 반증 10회차 S10-2 · R-D3). */
export const SLOT_RUNS_MAX = 2;
/** now 이하의 가장 가까운 슬롯(epoch ms) — 포탈 시각(tzOffsetMin) 기준. */
function lastSlotAt(cfg, now, tzOffsetMin) {
  const local = new Date(now + tzOffsetMin * 60_000);
  const dow = local.getUTCDay();
  const slotLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - ((dow - cfg.schedule.weekday + 7) % 7), cfg.schedule.hour);
  let slot = slotLocal - tzOffsetMin * 60_000;
  if (slot > now) slot -= 7 * DAY;
  return slot;
}
/**
 * 끊긴 회차인가 — 끝 기록이 없거나(포탈이 끝 기록을 보내지 못함) 보안 서비스가 '끊김' 으로 끝 기록을 적은 회차(cut).
 * 단 **지금 이 포탈에서 도는 회차**(runningId — 실행기 runnerStatus().running.id)는 끝 기록이 아직 없을 뿐 끊긴 것이 아니다(반증 11회차 S11-4:
 * 도는 동안 설정 화면의 '다음' 이 이미 지난 그 슬롯을 가리켰다). 끊긴 것인지는 끝난 뒤(끝 기록 · cut)에 안다.
 */
const isCutRun = (r, runningId = null) => !(typeof runningId === 'string' && runningId !== '' && r.id === runningId) && (r.finished == null || r.cut === true);
/**
 * 주기 회차를 지금 시작할까. 넷 다 맞을 때만:
 *  ① 슬롯이 켠(또는 요일 · 시각을 바꾼) 시각 **뒤** ② 슬롯에서 CATCHUP_MS 안 ③ 그 슬롯에 아직 주기 회차가 없다 —
 *     또는 ④ 그 슬롯의 주기 회차가 **하나뿐이고 끊겼다**(끝 기록 없음 · 끊김으로 끝남) — 한 번 더(한 슬롯에 최대 SLOT_RUNS_MAX 번).
 * 5축 점검 1-2(재현): 예전에는 지난 주기 회차가 없으면 바로 '돌 때' 였다 — 화 02시로 켜도 목 14:00 에 켜면 5분 안에 전 대상에 스크립트가 들어갔다.
 * 반증 10회차 S10-2 · R-D3(재현): 회차 도중 포탈이 다시 시작하면(자동 업그레이드) 끝 기록 없는 회차가 그 슬롯을 '돈 것' 으로 만들어 남은 대상이 다음 주까지 남았다.
 * recentScheduled — 보안 서비스 `run` 의 last-schedule 응답 `recent`(주기 회차 최근 2개 · 새것 먼저 · { id, started, finished, cut }). 없으면(옛 서비스) 예전 판정(lastScheduledAt 만).
 * runningId — 이 포탈에서 지금 도는 회차 id(없으면 null) · 그 회차는 끊긴 회차로 세지 않는다(isCutRun · 설정 화면의 다음 예정 — 실행기는 도는 동안 주기 확인을 하지 않는다).
 */
export function scheduleDue(cfg, { now, lastScheduledAt, tzOffsetMin = 540, recentScheduled = null, runningId = null }) {
  if (!cfg.enabled) return false;
  const slot = lastSlotAt(cfg, now, tzOffsetMin);
  if (Number.isSafeInteger(cfg.scheduleSetAt) && slot <= cfg.scheduleSetAt) return false;
  if (now - slot > CATCHUP_MS) return false;
  if (Array.isArray(recentScheduled)) {
    const inSlot = recentScheduled.filter((r) => r && typeof r === 'object' && Number.isFinite(r.started) && r.started >= slot);
    // 서비스가 준 목록이 lastScheduledAt 과 어긋나면(목록이 비었는데 lastScheduledAt 은 슬롯 뒤) 덜 도는 쪽(돌지 않음)으로 — 같은 슬롯을 거듭 돌리지 않는다
    if (!inSlot.length) return !(Number.isFinite(lastScheduledAt) && lastScheduledAt >= slot);
    if (inSlot.length >= SLOT_RUNS_MAX) return false;
    return isCutRun(inSlot[0], runningId);
  }
  return !(Number.isFinite(lastScheduledAt) && lastScheduledAt >= slot);
}
/** 다음 주기 회차 예정 시각(화면) — 꺼져 있으면 null. 지금 슬롯이 아직 돌 수 있으면(따라잡기 창 안 · 끊긴 회차의 한 번 더 포함) 그 슬롯. */
export function nextScheduledAt(cfg, { now, lastScheduledAt, tzOffsetMin = 540, recentScheduled = null, runningId = null }) {
  if (!cfg.enabled) return null;
  if (scheduleDue(cfg, { now, lastScheduledAt, tzOffsetMin, recentScheduled, runningId })) return lastSlotAt(cfg, now, tzOffsetMin);
  return lastSlotAt(cfg, now, tzOffsetMin) + 7 * DAY;
}
