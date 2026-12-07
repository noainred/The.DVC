/**
 * routes/admin/secfeed.js — 보안 자료 꾸러미(secfeed-bundle) 관리 API(v3.79 · 설계 docs/design/secfeed-bundle/README.md §4-4).
 *   마운트: /api/admin(authMiddleware · requireEnrolled · auditMiddleware 뒤) — 화면은 Fable 시안을 거쳐 다음 단계에서 붙인다.
 *
 *   GET  /secfeed                 상태(지금 · 앞 판 · 보류 · 마지막 확인 · 출처별 받은 시각 · 신뢰 키 요약 · 설정 · 보안 서비스 대조)
 *   GET  /secfeed/data?kind=&q=&limit=&offset=   자료 보기(kev · eol · rmm)
 *   PUT  /secfeed/settings        { auto?, intervalHours?, baseUrl?, rev }
 *   POST /secfeed/check           지금 확인(릴리스에서 받기)
 *   POST /secfeed/import[?confirm=1]  본체(application/octet-stream · secfeed-<판>.json.gz) + 헤더 x-secfeed-manifest(manifest 글의 base64)
 *   POST /secfeed/rollback[?confirm=1]  앞 판으로(지금 판 보류 — 앞 판이 보류한 판 · 더 높은 판이면 확인 필요)
 *   POST /secfeed/release-hold    { version } 보류 풀기
 *
 * 게이트(되돌리지 말 것): **관리자 + 전체 범위 + 관리자 판본**(꾸러미는 법인 축으로 나눌 수 없는 전 법인 자료 — 조회는 조회 범위 전체 · 바꾸기는 조회 ∧ 쓰기 전체 —
 *   fullScopeOnlyWith 가 메서드로 가른다). 조회도 관리자 판본(`isAdminDetailUser`)이다 — 상태에 사내 미러 주소 · 관리자 계정명 · 키 ID 가 실린다(데모 계정은 adminOnly 를 지난다 ·
 *   점검 A4-01 · 형제 os-security 설정 GET 과 같은 층). auth/demoGuest.js READ_DENY 에도 '/api/admin/secfeed' 가 있다(두 겹).
 *   파일 가져오기는 파일 가져오기 권한(`data.csv`)도 본다(CSV · 파일 가져오기 라우트 공통 — superAdmin2643 스윕).
 *   감사: 성공은 자동 감사 줄 하나에 세부(res.locals.auditDetail — 두 줄을 만들지 않는다 · 점검 A4-04), 실패(4xx · 5xx — 자동 줄이 없다)는 라우트가 남긴다.
 *   판 · 결과 코드 · 크기만(본문 · manifest 원문 없음).
 *   가져오기 본문은 **인증 · 게이트를 지난 뒤에만** 읽는다(라우트 안 express.raw · 상한 = 본체 상한 + 1KiB · Content-Length 가 넘으면 읽지 않고 413 ·
 *   보낸 바이트 그대로 — Content-Encoding 을 풀지 않는다(inflate:false — 서명 대조는 보낸 바이트로 · 점검 A2-12)).
 */
import express from 'express';
import { logAudit } from '../../audit.js';
import { requirePerm } from '../../auth/auth.js';
import { isFullReadWriteScope } from '../../auth/scope.js';
import { store } from '../../store.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { strictBase64 } from '../../upgrade/signatureCore.js';
import { adminOnly, fullScopeOnlyWith } from './shared.js';
import { LIMITS, isBundleVersion } from '../../secfeed/bundleDoc.js';
import { secfeedOverview, secfeedData, checkNow, importBundle, rollbackBundle, releaseHold } from '../../secfeed/service.js';
import { saveSecfeedSettings } from '../../secfeed/settings.js';

export const MANIFEST_HEADER = 'x-secfeed-manifest';
const MANIFEST_HEADER_MAX = 12_288;   // base64 글자 — node 기본 헤더 총량 16KB 안(서명 manifest 는 1KB 안팎)
const IMPORT_LIMIT = LIMITS.bodyGzBytes + 1024;
const fleetOnly = fullScopeOnlyWith('보안 자료 꾸러미는 전 법인에 걸친 자료라 전체 범위(vCenter 제한 없는) 관리자만 다룹니다.');
const detailOnly = (req, res, next) => (isAdminDetailUser(req.user) ? next() : res.status(403).json({ ok: false, error: 'forbidden', reason: '이 계정으로는 보안 자료 꾸러미를 보거나 바꿀 수 없습니다' }));
const csvPerm = requirePerm('data.csv');
/** 시험용 — 게이트(순서대로). */
export const SECFEED_READ_GATES = Object.freeze([adminOnly, fleetOnly, detailOnly]);
export const SECFEED_WRITE_GATES = Object.freeze([adminOnly, fleetOnly, detailOnly]);
const who = (req) => String(req.user?.username || '').slice(0, 64);
const send = (res, r) => res.status(r.ok ? 200 : (r.status || 400)).json(r.ok ? r : { ok: false, code: r.code, reason: r.reason, ...(r.needConfirm ? { needConfirm: true, version: r.version, current: r.current } : {}) });
/** 감사 — 성공은 자동 줄의 세부로(한 줄), 실패는 라우트가 직접(자동 줄이 남지 않는다). */
function audit(req, res, r, action, detail) {
  const d = `${action} · ${detail}`.slice(0, 300);
  if (r.ok) { if (res.locals) res.locals.auditDetail = d; return; }
  logAudit({ user: who(req), action: `${action}(실패)`, detail: d, ip: req.ip });
}
const verOf = (r) => (r.version && isBundleVersion(r.version) ? ` · ${r.version}` : '');

/** 가져오기 본문 크기를 읽기 전에 본다(Content-Length 가 없거나 넘으면 읽지 않는다). */
function importPrecheck(req, res, next) {
  const cl = Number(req.get('content-length'));
  if (!Number.isSafeInteger(cl) || cl <= 0) return res.status(411).json({ ok: false, code: 'length-required', reason: '본문 길이(Content-Length)가 필요합니다' });
  if (cl > IMPORT_LIMIT) return res.status(413).json({ ok: false, code: 'too-big', reason: `꾸러미 본체가 상한(${LIMITS.bodyGzBytes}바이트)보다 큽니다` });
  if (!String(req.get('content-type') || '').toLowerCase().startsWith('application/octet-stream')) return res.status(415).json({ ok: false, code: 'content-type', reason: '본체는 application/octet-stream 으로 보냅니다' });
  return next();
}

export function registerSecfeed(adminRouter) {
  // canWrite — 쓰기 게이트와 같은 판정(관리자 판본은 조회 게이트가 이미 봤다 · 쓰기 범위는 조회 ∧ 쓰기 전체 — fullScopeOnlyWith 의 쓰기 판정과 같은 함수)
  adminRouter.get('/secfeed', ...SECFEED_READ_GATES, (req, res) => {
    let canWrite = false;
    try { canWrite = isFullReadWriteScope(req.user, store.get()) === true; } catch { canWrite = false; }
    res.json({ ...secfeedOverview(), canWrite });
  });

  adminRouter.get('/secfeed/data', ...SECFEED_READ_GATES, (req, res) => {
    const q = req.query || {};
    const num = (v, d) => { const n = typeof v === 'string' && /^\d{1,7}$/.test(v) ? Number(v) : d; return n; };
    send(res, secfeedData(typeof q.kind === 'string' ? q.kind : '', { q: typeof q.q === 'string' ? q.q : '', limit: num(q.limit, 100), offset: num(q.offset, 0) }));
  });

  adminRouter.put('/secfeed/settings', ...SECFEED_WRITE_GATES, (req, res) => {
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const patch = {};
    for (const k of ['auto', 'intervalHours', 'baseUrl']) if (Object.hasOwn(b, k)) patch[k] = b[k];
    const r = saveSecfeedSettings(patch, { rev: b.rev });
    audit(req, res, r, '보안 자료 꾸러미 설정 저장', r.ok ? `자동 ${r.value.auto ? '켬' : '끔'} · 주기 ${r.value.intervalHours}시간 · 주소 ${r.value.baseUrl || '(기본)'}` : String(r.code || ''));
    res.status(r.ok ? 200 : r.status).json(r.ok ? { ok: true, settings: r.value } : r);
  });

  adminRouter.post('/secfeed/check', ...SECFEED_WRITE_GATES, async (req, res) => {
    const r = await checkNow({ trigger: 'manual', by: who(req) });
    audit(req, res, r, '보안 자료 꾸러미 지금 확인', `${r.code}${verOf(r)}`);
    send(res, r);
  });

  adminRouter.post('/secfeed/import', ...SECFEED_WRITE_GATES, csvPerm, importPrecheck, express.raw({ type: 'application/octet-stream', limit: IMPORT_LIMIT, inflate: false }), async (req, res) => {
    if (!Buffer.isBuffer(req.body)) return res.status(415).json({ ok: false, code: 'content-type', reason: '본체는 application/octet-stream 으로 보냅니다' });
    const raw = String(req.get(MANIFEST_HEADER) || '');
    if (!raw) return res.status(400).json({ ok: false, code: 'manifest-missing', reason: `서명 manifest 가 없습니다(헤더 ${MANIFEST_HEADER} — manifest 파일 내용의 base64)` });
    const buf = raw.length <= MANIFEST_HEADER_MAX ? strictBase64(raw, MANIFEST_HEADER_MAX) : null;
    if (!buf) return res.status(400).json({ ok: false, code: 'manifest-encoding', reason: `서명 manifest 헤더가 base64 가 아니거나 너무 깁니다(${MANIFEST_HEADER_MAX}자)` });
    const confirm = req.query?.confirm === '1';
    const r = await importBundle({ body: req.body, manifestText: buf.toString('utf8'), confirm, by: who(req) });
    audit(req, res, r, '보안 자료 꾸러미 파일로 가져오기', `${r.code}${verOf(r)}${confirm ? ' · 확인함' : ''}${r.held && isBundleVersion(r.held) ? ` · 보류 ${r.held}` : ''} · ${req.body.length}B`);
    send(res, r);
  });

  adminRouter.post('/secfeed/rollback', ...SECFEED_WRITE_GATES, async (req, res) => {
    const confirm = req.query?.confirm === '1';
    const r = await rollbackBundle({ by: who(req), confirm });
    audit(req, res, r, '보안 자료 꾸러미 앞 판으로', `${r.code}${verOf(r)}${confirm ? ' · 확인함' : ''}${r.held && isBundleVersion(r.held) ? ` · 보류 ${r.held}` : ''}`);
    send(res, r);
  });

  adminRouter.post('/secfeed/release-hold', ...SECFEED_WRITE_GATES, (req, res) => {
    const v = req.body && typeof req.body.version === 'string' ? req.body.version : '';
    if (!isBundleVersion(v)) return res.status(400).json({ ok: false, code: 'version', reason: '꾸러미 판 형식이 아닙니다' });
    const r = releaseHold({ version: v, by: who(req) });
    audit(req, res, r, '보안 자료 꾸러미 보류 풀기', `${r.code} · ${v}`);
    send(res, r);
  });
}
