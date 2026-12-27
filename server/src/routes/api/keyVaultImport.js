/**
 * routes/api/keyVaultImport.js — 설정 › 보안 › 키볼트 › **가져오기** API(시안 Import · 설계 docs/design/key-vault/README.md §12). 본체는 keyvault/import*.js.
 *
 *  · 권한은 키볼트와 같다(routes/api/keyVault.js 의 ownerRead · ownerWrite): 양식 · 미리보기 · 접속 시험 = 관리자 + 설정 소유자, 적용 · 대기 지우기 = 거기에 판정(dryRun) → **본인 OTP(마지막)**.
 *    접속 시험이 대기 계정을 쓰이게 하지만 OTP 를 다시 묻지 않는다 — 무엇을 어느 대상에 넣을지는 적용할 때 본인 OTP 로 정했고, 시험은 그것 말고는 아무것도 바꾸지 못한다.
 *  · 파일은 요청 본문(base64)으로만 받는다: 디스크 · 로그 · 감사에 쓰지 않고, 미리보기 뒤 서버는 값을 들고 있지 않는다(적용 때 같은 파일을 다시 받는다). 응답의 행은 importPlan.publicRow 뿐이다.
 *  · 파일을 다루는 셋(양식 · 미리보기 · 적용)은 ‘CSV 가져오기/내보내기’(data.csv) 권한도 본다. 상태 · 접속 시험 · 대기 지우기는 파일을 다루지 않아 보지 않는다(test/superAdmin2643 의 목록).
 *  · 미리보기의 limit — 한 대 먼저 확인할 계정이 대기의 남은 자리보다 많으면 {code:'too-many', need, room}(아니면 null). 적용도 같은 판정으로 **OTP 를 묻기 전에** 거절한다.
 *  · 한 번에 하나씩 읽는다(serial) — 4MB 엑셀 여럿을 함께 풀지 않는다.
 */
import { ownerRead, ownerWrite, vaultRead, send } from './keyVault.js';
import { requirePerm } from '../../auth/auth.js';
import { logAudit } from '../../audit.js';
import { textFields, strOf } from '../../util/coercionTrap.js';
import * as A from '../../keyvault/accounts.js';
import { BM_FEATURES, FEATURE_SETS } from '../../keyvault/ops.js';
import { planImport, publicRow } from '../../keyvault/importPlan.js';
import { applyImport, holdLimit } from '../../keyvault/importApply.js';
import { startTest, stopTest, jobView, testable } from '../../keyvault/importTest.js';
import { blankTargets, templateCsv, templateXlsx } from '../../keyvault/importTemplate.js';
import { COLUMNS } from '../../keyvault/importFile.js';
import { MAX_UPLOAD_BYTES, MAX_ROWS, MAX_CELL, MAX_COLS } from '../../bmusage/onboard/importParse.js';

const t = (v, max = 256) => strOf(v, max).trim(); const q1 = (v, max) => (typeof v === 'string' ? t(v, max) : '');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v); const bodyOf = (req) => (isObj(req.body) ? req.body : {}); const who = (req) => req.user?.username || '';
const MIME = Object.freeze({ csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
const HISTORY = 100;
let _tail = Promise.resolve();
const serial = (fn) => { const p = _tail.then(fn, fn); _tail = p.catch(() => {}); return p; };
export const serialForTest = serial;   // 시험이 앞자리를 붙잡아 둔다(끊긴 미리보기)

/** 요청 본문 → 판정 함수의 인자. 파일이 틀리면 {err}. */
function argsOf(req) {
  const b = bodyOf(req); const data = typeof b.data === 'string' ? b.data : ''; const bad = (code, reason, status = 400) => ({ err: { ok: false, code, reason, status } });
  if (!data) return bad('bad-file', '파일 내용이 없습니다.');
  if (data.length > Math.ceil(MAX_UPLOAD_BYTES * 4 / 3) + 8) return bad('too-large', `파일이 ${MAX_UPLOAD_BYTES / 1048576}MB 를 넘습니다 — 나눠 올리세요.`, 413);
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(data.slice(0, 64))) return bad('bad-file', '파일 내용 형식(base64)이 아닙니다.');
  return { buf: Buffer.from(data, 'base64'), fileName: t(b.fileName, 200), options: { overwrite: b.overwrite === true, shared: b.shared === true, shapeOk: b.shapeOk === true, features: Array.isArray(b.features) ? b.features.slice(0, 40).map((x) => t(x, 32)) : null }, ack: Array.isArray(b.ack) ? b.ack.slice(0, MAX_ROWS).filter((x) => Number.isInteger(x)) : [], planSig: t(b.planSig, 80) };
}
/** 접속 시험이 끝났을 때의 감사 한 줄 — 건수와 거부된 대상 · 계정 이름(앞 20개까지 · 값 없음). 넘치는 것은 수로 — 잘린 글자로 남기지 않는다. */
const REJECTS_MAX = 20;
export function endDetail(e) {
  const list = []; let size = 0; for (const x of e.rejects.slice(0, REJECTS_MAX)) { const s = `${t(x.ref, 120)}(${t(x.who, 60) || '계정 없음'})`; if (size + s.length > 700) break; size += s.length + 2; list.push(s); } const more = e.rejects.length - list.length;
  return `${e.stopped ? '멈춤 · ' : ''}시험 ${e.done}/${e.total} · 확인됨 ${e.ok} · 거부됨 ${e.rejected} · 접속 실패 ${e.failed} · 아직 안 쓰임 ${e.held} · 보내지 않음 ${e.skipped} · 확인하지 못함 ${e.unverified} · 여기서 시험할 수 없음 ${e.edge}${list.length ? ` — 거부: ${list.join(', ')}${more ? ` 외 ${more}건` : ''}` : ''}`;
}
const holdLabel = (h) => `${h.corpName} · ${h.kindName}${h.group ? ` · ${h.group}` : ''}${h.scope === 'many' ? ` · ${A.holdName(h)}(${h.who})` : ''}`;
const audit = (req, action, target, detail) => logAudit({ user: who(req), action: `key-vault.import-${action}`, target: t(target, 128), ip: req.ip || '', detail: JSON.stringify(detail).slice(0, 400), before: '', after: '' });

export function registerKeyVaultImport(api) {
  const P = '/settings/key-vault/import';
  api.get(P, ...ownerRead, vaultRead('가져오기 상태', async () => {
    A.purgeHolds(); const x = await testable(); const hist = A.listImports({ limit: HISTORY + 1 }); const holds = A.listHolds();
    return { ok: true, columns: COLUMNS.map(([key, label]) => ({ key, label })), limits: { mb: MAX_UPLOAD_BYTES / 1048576, rows: MAX_ROWS, cell: MAX_CELL, cols: MAX_COLS, holdDays: A.HOLD_MS / 86_400_000 }, features: BM_FEATURES.map((f) => ({ ...f })), featureSets: FEATURE_SETS.map((s) => ({ ...s, features: [...s.features] })),
      writeIssue: A.kvWriteIssue({ secret: true, peek: true }), history: (hist || []).slice(0, HISTORY), historyMore: (hist || []).length > HISTORY, historyUnreadable: hist === null, holds: (holds || []).map((h) => (h.saved ? { ...h, using: null, left: null, ...(x.uses.get(h.id) || {}) } : h)), holdsUnreadable: holds === null, testable: x.testable, testableError: x.error, job: jobView() };
  }));
  api.get(`${P}/template`, ...ownerRead, requirePerm('data.csv'), async (req, res, next) => {
    try {
      const format = q1(req.query.format, 8) === 'csv' ? 'csv' : 'xlsx'; let rows = []; let name = 'key-vault-template';
      if (req.query.fill === '1') { const r = await blankTargets({ corp: q1(req.query.corp, 64), kind: q1(req.query.kind, 40) }); if (!r.ok) return send(res, r); rows = r.rows; name = 'key-vault-targets'; audit(req, 'template', `${r.corpName} · ${r.kindName}`, { rows: rows.length, values: false }); }
      const body = format === 'csv' ? templateCsv(rows) : await templateXlsx(rows);
      res.set({ 'Cache-Control': 'no-store', 'Content-Type': MIME[format], 'Content-Disposition': `attachment; filename="${name}.${format}"` }); return res.send(body);
    } catch (e) { return next(e); }
  });
  api.post(`${P}/preview`, ...ownerRead, requirePerm('data.csv'), textFields('data', 'fileName'), async (req, res, next) => {
    try {
      const a = argsOf(req); if (a.err) return send(res, a.err); const p = await serial(() => (res.destroyed ? null : planImport(a))); if (!p) return undefined;   // 화면이 끊은 요청은 차례가 와도 판정하지 않는다 — 체크를 이어 바꾸면 끊긴 판정이 쌓여 다른 사람까지 기다렸다. 적용에는 넣지 않는다(답을 못 받아도 저장은 끝낸다)
      if (!p.ok) return send(res, p);
      return send(res, { ...p, limit: await holdLimit(p), rows: p.rows.map(publicRow) });
    } catch (e) { return next(e); }
  });
  api.post(`${P}/apply`, requirePerm('data.csv'), ...ownerWrite(['data', 'fileName', 'planSig', 'otp'], async (req) => { const a = argsOf(req); return a.err || serial(() => applyImport({ ...a, dryRun: true })); }), async (req, res, next) => {
    try {
      const a = argsOf(req); const r = await serial(() => applyImport({ ...a, by: who(req) }));
      audit(req, 'apply', a.fileName || '(이름 없음)', { ok: !!r.ok, code: r.code, importId: r.importId, saved: r.saved, held: r.held, direct: r.direct, waitingApprove: r.waitingApprove, ...(r.inheritLost ? { inheritLost: r.inheritLost } : {}), overwrite: a.options.overwrite, kinds: (r.kinds || []).map((k) => `${k.key || '?'}:${k.added}`).join(' ').slice(0, 120) });
      return send(res, r);
    } catch (e) { return next(e); }
  });
  api.post(`${P}/test`, ...ownerRead, async (req, res, next) => {
    try {
      const by = who(req); const ip = req.ip || ''; const r = await startTest({ by, onEnd: (e) => logAudit({ user: by, action: 'key-vault.import-test-end', target: `${e.done}건`, ip, detail: endDetail(e), before: '', after: '' }), onRelease: (x) => logAudit({ user: by, action: 'key-vault.import-release', target: t(holdLabel(x.hold), 128), ip, detail: JSON.stringify({ ok: x.ok, ...(x.ok ? {} : { code: t(x.code, 40), saved: true }), place: t(x.hold.place, 160), verified: x.verified, approved: x.approved, ...(x.rows ? { targets: x.rows } : {}), ...(x.inheritLost ? { inheritLost: x.inheritLost } : {}), server: t(x.server, 60), ...(x.note ? { note: t(x.note, 60) } : {}) }).slice(0, 500), before: '', after: '' }) });
      if (r.ok) { audit(req, 'test', `${r.total}건`, { total: r.total }); r.finished.catch(() => {}); } const { finished: _f, ...rest } = r; return send(res, rest);
    } catch (e) { return next(e); }
  });
  api.post(`${P}/test/stop`, ...ownerRead, (req, res) => { const r = stopTest(); if (r.ok) audit(req, 'test-stop', '접속 시험', {}); return send(res, r); });
  api.delete(`${P}/holds/:id`, ...ownerWrite([], async (req) => (A.listHolds() || []).some((h) => h.id === req.params.id) ? { ok: true } : { ok: false, code: 'not-found', reason: '대기 중인 계정을 찾을 수 없습니다.', status: 404 }), (req, res) => {
    const h = (A.listHolds() || []).find((x) => x.id === req.params.id); const r = A.dropHolds([t(req.params.id, 32)], { by: who(req) }); audit(req, 'hold-delete', h ? holdLabel(h) : req.params.id, { ok: r.ok, place: h?.place || '' }); return send(res, r);
  });
}
