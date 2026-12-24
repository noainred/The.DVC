/**
 * routes/api/keyVault.js — 설정 › 보안 › **키볼트** API(설계 docs/design/key-vault §11.5 · 본체 `keyvault/` — 읽기 view.js · 구분과 구분 전체 계정 ops.js · 대상 전용과 묶음 targets.js).
 *
 * 권한(재컨펌 ④ · D4):
 *  · 조회 = 관리자 + **설정 소유자 등급**(requireSettingsOwner: 소유자 ∧ 전체 범위). 한 화면이 전 법인을 보여 주므로 행 단위 범위를 두지 않는다.
 *  · 쓰기 = 관리자 → 설정 소유자 → 본문 모양(textFields) → **판정(dryRun — 로그인 · 쓰기 없음)** → **본인 OTP(마지막)** → 저장 → 감사.
 *    판정 거절(없는 대상 · 구분 불일치 · 확인할 서버 고르기 · 저장 방식 …)이 1회용 코드를 먼저 쓰지 않게 하고, OTP 뒤에서 같은 판정을 다시 한다(그 사이 바뀌었을 수 있다).
 *  · 접속 시험 = 조회 등급(저장된 자격으로 한 번 — 서버 접속 화면과 같다).
 * 응답 · 감사 · 내보내기에 비밀 값이 없다(D5). 감사는 `key-vault.*`(이름 · 구분 · 대수 · code · 비밀 칸은 ‘바뀜’ 만).
 */
import { requireRole, requirePerm } from '../../auth/auth.js';
import { requireSettingsOwner } from '../admin/shared.js';
import { reauth } from './reauth.js';
import { logAudit, listAuditByActionPrefix } from '../../audit.js';
import { auditChangeFields, withSecretChanges } from '../../auditChange.js';
import { textFields, stripCoercionTraps, strOf } from '../../util/coercionTrap.js';
import { csvLine, CSV_BOM } from '../../util/csv.js';
import * as V from '../../keyvault/view.js';
import * as O from '../../keyvault/ops.js';
import * as TG from '../../keyvault/targets.js';
import { listBmVaultOrphans, dropBmVaultOrphans } from '../../bmstor/registry.js';
import * as A from '../../keyvault/accounts.js';

const adminOnly = requireRole('admin');
export const ownerRead = [adminOnly, requireSettingsOwner];
const t = (v, max = 256) => strOf(v, max).trim();
const q1 = (v, max) => (typeof v === 'string' ? t(v, max) : '');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const bodyOf = (req) => (isObj(req.body) ? req.body : {});
const who = (req) => req.user?.username || '';
const numOf = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));

export function send(res, r) {
  res.set('Cache-Control', 'no-store');
  if (r?.ok) return res.json(r);
  const { status, ...rest } = r || { reason: '알 수 없는 오류' };
  return res.status(Number(status) || (/-unreadable$/.test(String(r?.code || '')) ? 503 : 400)).json({ ...rest, ok: false });
}
/** 판정 → OTP. 던지면 500 이 아니라 공용 오류 처리로. */
const judgeFirst = (fn) => async (req, res, next) => { try { const r = await fn(req); if (!r?.ok) return send(res, r); return next(); } catch (e) { return next(e); } };
const untrap = (req, _res, next) => { stripCoercionTraps(req.body); next(); };   // 본문에 {toString:…} 을 넣으면 글자로 바꾸는 자리마다 500 이었다(재현)
export const ownerWrite = (texts, judge) => [adminOnly, requireSettingsOwner, untrap, textFields(...texts), judgeFirst(judge), reauth];
export const vaultRead = (what, fn) => async (req, res) => { try { send(res, await fn(req)); } catch (e) { console.warn(`[키볼트] ${what} 실패: ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); send(res, { ok: false, status: 500, reason: `${what}을(를) 읽지 못했습니다(서버 기록을 확인하세요).` }); } };
/** 되살린 키(이름) — 새 키로 저장했다고만 적으면 어느 키가 되살아났는지 남지 않는다. */
const restoredOf = (r) => (r.keyRestored ? { keyRestored: r.keyRestored } : {});
/** 저장 뒤 — 화면 캐시를 버리고 감사에 남긴다. before/after 는 비밀을 뗀 줄(auditChange 가 비밀 이름 칸을 한 번 더 가린다). */
function done(req, res, r, { action, target, detail = {}, before = null, after = null, secrets = [] }) {
  V.invalidate();
  const body = { ...bodyOf(req), ...(isObj(bodyOf(req).newKey) ? { privateKey: bodyOf(req).newKey.privateKey } : {}) };
  logAudit({ user: who(req), action: `key-vault.${action}`, target: t(target, 128), ip: req.ip || '', detail: JSON.stringify({ ok: !!r.ok, code: r.code, verified: r.verified?.ok, ...detail }).slice(0, 400), ...withSecretChanges(auditChangeFields(before, r.ok ? after : before), r.ok ? body : {}, secrets) });
  return send(res, r);
}

const SECRET_KEYS = ['password', 'token', 'privateKey'];
const newKeyOf = (b) => (isObj(b.newKey) ? { name: t(b.newKey.name, 80), privateKey: typeof b.newKey.privateKey === 'string' ? b.newKey.privateKey : '', passphrase: typeof b.newKey.passphrase === 'string' ? b.newKey.passphrase : '' } : undefined);
/** 두 저장(구분 전체 · 대상 전용)이 함께 쓰는 자격 칸. 없는 칸은 undefined(= 지금 값 유지). */
const credOf = (b) => ({
  auth: b.auth === undefined ? undefined : t(b.auth, 16), username: b.username === undefined ? undefined : t(b.username), domain: b.domain === undefined ? undefined : t(b.domain, 253),
  password: typeof b.password === 'string' ? b.password : undefined, token: typeof b.token === 'string' ? b.token : undefined, keyRef: b.keyRef === undefined ? undefined : t(b.keyRef, 32), newKey: newKeyOf(b),
  features: b.features === undefined ? undefined : b.features === null ? null : Array.isArray(b.features) ? b.features.map((x) => t(x, 32)) : [], ackPassword: b.ackPassword === true,
});
const CRED_TEXT = ['auth', 'username', 'domain', 'password', 'token', 'keyRef', 'verifyServerId', 'otp'];
const metaOf = (b) => ({ expires: b.expires === undefined ? undefined : b.expires === null ? null : t(b.expires, 16), note: b.note === undefined ? undefined : t(b.note, 200) });
const acctArgs = (req) => { const b = bodyOf(req); return { input: { ...credOf(b), ...metaOf(b), corp: t(b.corp, 64), kind: t(b.kind, 40), id: t(b.id, 32), updatedAt: numOf(b.updatedAt), via: b.via === undefined ? undefined : t(b.via, 8), port: b.port === undefined ? undefined : b.port }, verifyServerId: t(b.verifyServerId, 64) }; };
const dropArgs = (req) => ({ id: t(req.params.id, 32), updatedAt: numOf(q1(req.query.updatedAt, 20)), verifyServerId: q1(req.query.verifyServerId, 64), confirmLosing: req.query.confirmLosing === '1' });
const ownArgs = (req) => { const b = bodyOf(req); return { ref: t(b.ref, 240), rev: t(b.rev, 64), expectAddr: typeof b.expectAddr === 'string' ? t(b.expectAddr, 400) : null, input: { ...credOf(b), ...metaOf(b) }, verify: b.verify !== false }; };
const ownDropArgs = (req) => ({ ref: q1(req.query.ref, 240), rev: q1(req.query.rev, 64), expectAddr: typeof req.query.expectAddr === 'string' ? t(req.query.expectAddr, 400) : null });
/** acct — 화면이 본 그 묶음의 지금 계정('' = 없었음). 없는 칸은 undefined(대조하지 않음). */
const groupArgs = (req) => { const b = bodyOf(req); return { corp: t(b.corp, 64), kind: t(b.kind, 40), groupId: t(b.groupId, 200), acct: b.acct === undefined ? undefined : t(b.acct, 240), rev: t(b.rev, 64), input: { ...credOf(b), ...metaOf(b), via: b.via === undefined ? undefined : t(b.via, 8), port: b.port === undefined ? undefined : b.port }, verifyServerId: t(b.verifyServerId, 240) }; };
const groupDropArgs = (req) => ({ corp: q1(req.query.corp, 64), kind: q1(req.query.kind, 40), groupId: q1(req.query.groupId, 200), acct: req.query.acct === undefined ? undefined : q1(req.query.acct, 240), rev: q1(req.query.rev, 64), verifyServerId: q1(req.query.verifyServerId, 240), confirmLosing: req.query.confirmLosing === '1' });
const orphanIds = (req) => { const b = bodyOf(req); return Array.isArray(b.ids) ? b.ids.slice(0, 2000).filter((x) => typeof x === 'string').map((x) => t(x, 64)).filter(Boolean) : []; };
const memberArgs = (req) => { const b = bodyOf(req); return { items: Array.isArray(b.items) ? b.items.slice(0, 1001).filter(isObj).map((x) => ({ id: t(x.id, 64), expectAddr: typeof x.expectAddr === 'string' ? t(x.expectAddr, 400) : null, expectKey: typeof x.expectKey === 'string' ? t(x.expectKey, 600) : null })) : [], kind: t(b.kind, 40), approve: b.approve === true, verifyServerId: t(b.verifyServerId, 64) }; };
const kindArgs = (req, create) => { const b = bodyOf(req); return { input: { key: create ? t(b.key, 40) : t(req.params.key, 40), ...(b.name !== undefined ? { name: t(b.name, 80) } : {}), ...(b.base !== undefined ? { base: t(b.base, 40) } : {}), ...(b.auths !== undefined ? { auths: Array.isArray(b.auths) ? b.auths.map((x) => t(x, 16)) : [] } : {}), ...(b.features !== undefined ? { features: b.features === null ? null : Array.isArray(b.features) ? b.features.map((x) => t(x, 32)) : [] } : {}), ...(b.note !== undefined ? { note: t(b.note, 200) } : {}) }, create }; };
const orderArgs = (req) => { const b = bodyOf(req); return { order: Array.isArray(b.order) ? b.order.slice(0, 200).map((x) => t(x, 40)) : null, prefs: Array.isArray(b.prefs) ? b.prefs.slice(0, 50).filter(isObj).map((x) => ({ key: t(x.key, 40), ...(x.name !== undefined ? { name: t(x.name, 80) } : {}), ...(x.hidden !== undefined ? { hidden: x.hidden === true } : {}) })) : null }; };
const pub = (id) => A.acctView(A.acctById(id));

export function registerKeyVault(api) {
  /* ── 조회 ─────────────────────────────────────────────────── */
  api.get('/settings/key-vault', ...ownerRead, vaultRead('키볼트 상태', async () => ({ ok: true, ...(await V.buildVaultView()) })));
  api.get('/settings/key-vault/scope', ...ownerRead, vaultRead('계정 목록', async (req) => { const r = await V.buildScope({ corp: q1(req.query.corp, 64), kind: q1(req.query.kind, 40) }); return r ? { ok: true, ...r } : { ok: false, status: 404, code: 'kind-missing', reason: '구분을 찾을 수 없습니다.' }; }));
  api.get('/settings/key-vault/target', ...ownerRead, vaultRead('대상', async (req) => { const r = await V.buildTarget(q1(req.query.ref, 240)); return !r ? { ok: false, status: 404, code: 'not-found', reason: '대상을 찾을 수 없습니다.' } : r.error ? { ok: false, status: 503, ...r.error } : { ok: true, target: r }; }));
  api.get('/settings/key-vault/effect', ...ownerRead, vaultRead('걸리는 대상', async (req) => O.previewKindAccount({ corp: q1(req.query.corp, 64), kind: q1(req.query.kind, 40) })));
  api.get('/settings/key-vault/groups', ...ownerRead, vaultRead('묶음 목록', async (req) => TG.groupChoices({ corp: q1(req.query.corp, 64), kind: q1(req.query.kind, 40) })));
  api.get('/settings/key-vault/orphans', ...ownerRead, vaultRead('목록에 없는 비밀번호', async () => { const items = listBmVaultOrphans(); return { ok: true, items, ...(items ? {} : { reason: 'OS 계정 등록부나 키볼트 저장소를 읽지 못해 어느 것이 목록에 없는지 모릅니다.' }) }; }));
  api.get('/settings/key-vault/usage', ...ownerRead, vaultRead('사용 기록', async (req) => ({ ok: true, ...(await V.buildUsage({ corp: typeof req.query.corp === 'string' ? t(req.query.corp, 64) : null, kind: q1(req.query.kind, 40), acct: q1(req.query.acct, 80), q: q1(req.query.q, 80), limit: Number(q1(req.query.limit, 6)) || 500 })) })));
  api.get('/settings/key-vault/history', ...ownerRead, vaultRead('변경 이력', async () => { const items = A.vaultHistory({ limit: 300 }); return { ok: true, items: items || [], unreadable: items === null, audit: await listAuditByActionPrefix(['key-vault.'], { limit: 200 }) }; }));
  api.get('/settings/key-vault/export', ...ownerRead, requirePerm('data.csv'), async (req, res, next) => {
    try {
      const r = await V.buildExport({ corp: typeof req.query.corp === 'string' ? t(req.query.corp, 64) : null, kind: q1(req.query.kind, 40) });
      const errs = Object.entries(r.errors).map(([f, e]) => String(e?.reason || f).trim());
      if (errs.length || r.unread.length) return send(res, { ok: false, status: 503, code: 'registry-unreadable', reason: `못 읽은 저장소가 있어 파일을 만들지 않았습니다(빠진 줄을 ‘계정 없음’ 으로 읽게 됩니다). ${[...(r.unread.length ? [`못 읽은 것: ${r.unread.join(' · ')}.`] : []), ...errs].join(' ')}` });
      logAudit({ user: who(req), action: 'key-vault.export', target: '키볼트', ip: req.ip || '', detail: JSON.stringify({ rows: r.rows.length, values: false, gapCorps: new Set(r.gaps.map((g) => g.corp)).size }), before: '', after: '' });
      res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="key-vault.csv"' });
      return res.send(`${CSV_BOM}${[r.head, ...r.rows].map(csvLine).join('\r\n')}\r\n`);
    } catch (e) { return next(e); }
  });
  api.post('/settings/key-vault/test', ...ownerRead, textFields('ref', 'which'), async (req, res, next) => {
    try {
      const b = bodyOf(req); const r = await TG.testRef({ ref: t(b.ref, 240), which: b.which === 'shared' ? 'shared' : '', by: who(req) });
      V.invalidate(); logAudit({ user: who(req), action: 'key-vault.test', target: t(b.ref, 80), ip: req.ip || '', detail: JSON.stringify({ ok: !!r.ok, kind: r.kind, code: r.code }), before: '', after: '' });
      return send(res, r.ok || r.kind ? { ...r, ok: true, connected: !!r.ok } : r);
    } catch (e) { return next(e); }
  });

  // 새 키의 형식만 읽는다(저장 · 접속 없음 — 그래서 OTP 를 묻지 않는다). 키 내용은 응답 · 감사 · 로그 어디에도 없다.
  api.post('/settings/key-vault/keys/read', ...ownerRead, textFields('privateKey', 'passphrase'), (req, res) => { const b = bodyOf(req); return send(res, O.readKey({ privateKey: b.privateKey, passphrase: b.passphrase })); });

  /* ── 구분 전체 계정(법인 × 구분) ───────────────────────────── */
  api.post('/settings/key-vault/accounts', ...ownerWrite([...CRED_TEXT, 'corp', 'kind', 'id', 'expires', 'note', 'via'], (req) => O.saveKindAccount({ ...acctArgs(req), dryRun: true })), async (req, res, next) => {
    try { const a = acctArgs(req); const before = a.input.id ? pub(a.input.id) : null; const r = await O.saveKindAccount({ ...a, by: who(req) }); done(req, res, r, { action: before ? 'account.update' : 'account.add', target: `${a.input.corp}/${a.input.kind}`, detail: { ...(r.effect || {}), ...restoredOf(r) }, before, after: r.account || null, secrets: SECRET_KEYS }); } catch (e) { next(e); }
  });
  api.delete('/settings/key-vault/accounts/:id', ...ownerWrite([], (req) => O.removeKindAccount({ ...dropArgs(req), dryRun: true })), async (req, res, next) => {
    try { const before = pub(t(req.params.id, 32)); const r = await O.removeKindAccount({ ...dropArgs(req), by: who(req) }); done(req, res, r, { action: 'account.delete', target: before ? `${before.corp}/${before.kind}` : req.params.id, detail: r.effect || {}, before }); } catch (e) { next(e); }
  });

  /* ── 묶음에 걸린 계정(vCenter · 스캔 대역) ─────────────────── */
  api.post('/settings/key-vault/groups/account', ...ownerWrite([...CRED_TEXT, 'corp', 'kind', 'groupId', 'acct', 'rev', 'via', 'expires', 'note'], (req) => TG.saveGroupAccount({ ...groupArgs(req), dryRun: true })), async (req, res, next) => {
    try { const a = groupArgs(req); const r = await TG.saveGroupAccount({ ...a, by: who(req) }); done(req, res, r, { action: 'group.account', target: `${a.corp}/${a.kind} · ${a.groupId}`, detail: { uses: r.effect?.uses, created: r.created, ...restoredOf(r) }, before: null, after: { username: a.input.username, auth: a.input.auth, features: a.input.features ?? null }, secrets: SECRET_KEYS }); } catch (e) { next(e); }
  });
  api.delete('/settings/key-vault/groups/account', ...ownerWrite([], (req) => TG.removeGroupAccount({ ...groupDropArgs(req), dryRun: true })), async (req, res, next) => {
    try { const a = groupDropArgs(req); const r = await TG.removeGroupAccount({ ...a, by: who(req) }); done(req, res, r, { action: 'group.account-delete', target: `${a.corp}/${a.kind} · ${a.groupId}`, detail: { moving: r.effect?.moving, losing: r.effect?.losing, accountRemoved: r.accountRemoved }, before: { username: r.account?.username || '' }, after: { username: '' } }); } catch (e) { next(e); }
  });

  /* ── 대상 전용 계정 · 대상의 구분 ──────────────────────────── */
  api.put('/settings/key-vault/target', ...ownerWrite([...CRED_TEXT, 'ref', 'expectAddr', 'rev', 'expires', 'note'], (req) => TG.saveTargetAccount({ ...ownArgs(req), dryRun: true })), async (req, res, next) => {
    try { const a = ownArgs(req); const r = await TG.saveTargetAccount({ ...a, by: who(req) }); done(req, res, r, { action: 'target.account', target: `${r.server?.name || r.name || ''} ${a.ref}`.trim(), detail: { auth: a.input.auth, verify: a.verify, ...restoredOf(r) }, before: null, after: { username: a.input.username, auth: a.input.auth, features: a.input.features ?? null }, secrets: SECRET_KEYS }); } catch (e) { next(e); }
  });
  api.delete('/settings/key-vault/target', ...ownerWrite([], (req) => TG.removeTargetAccount({ ...ownDropArgs(req), dryRun: true })), async (req, res, next) => {
    try { const a = ownDropArgs(req); const r = await TG.removeTargetAccount({ ...a, by: who(req) }); done(req, res, r, { action: 'target.account-delete', target: a.ref, detail: r.effect || {}, before: { own: true }, after: { own: false } }); } catch (e) { next(e); }
  });
  api.post('/settings/key-vault/members', ...ownerWrite(['kind', 'verifyServerId', 'otp'], (req) => O.setServersKind({ ...memberArgs(req), dryRun: true })), async (req, res, next) => {
    try { const a = memberArgs(req); const r = await O.setServersKind({ ...a, by: who(req) }); done(req, res, r, { action: 'members', target: a.kind || '기본 구분', detail: { servers: a.items.length, changed: r.changed, approved: r.approved }, before: null, after: { kind: a.kind, servers: a.items.map((x) => x.id).slice(0, 20) } }); } catch (e) { next(e); }
  });

  /* ── 등록부에 없는 서버의 비밀번호(고아 점검 E1) — 포탈은 스스로 지우지 않는다. 사람이 고른 것만 ── */
  api.post('/settings/key-vault/orphans/delete', ...ownerWrite(['otp'], (req) => dropBmVaultOrphans(orphanIds(req), { dryRun: true })), (req, res) => {
    const ids = orphanIds(req); const r = dropBmVaultOrphans(ids); return done(req, res, r, { action: 'orphans.delete', target: `${ids.length}건`, detail: { removed: r.removed, kept: r.kept }, before: { ids: ids.slice(0, 20) }, after: { ids: [] } });
  });

  /* ── 구분 관리 ─────────────────────────────────────────────── */
  api.post('/settings/key-vault/kinds', ...ownerWrite(['key', 'name', 'base', 'note', 'otp'], (req) => O.saveKind({ ...kindArgs(req, true), dryRun: true })), (req, res) => {
    const a = kindArgs(req, true); const r = O.saveKind({ ...a, by: who(req) }); return done(req, res, r, { action: 'kind.add', target: a.input.key, after: r.kind || null });
  });
  api.put('/settings/key-vault/kinds/:key', ...ownerWrite(['name', 'base', 'note', 'otp'], (req) => O.saveKind({ ...kindArgs(req, false), dryRun: true })), (req, res) => {
    const a = kindArgs(req, false); const before = A.kindByKey(a.input.key); const r = O.saveKind({ ...a, by: who(req) }); return done(req, res, r, { action: 'kind.update', target: a.input.key, before, after: r.kind || null });
  });
  api.delete('/settings/key-vault/kinds/:key', ...ownerWrite([], (req) => O.removeKind({ key: t(req.params.key, 40), dryRun: true })), (req, res) => {
    const key = t(req.params.key, 40); const before = A.kindByKey(key); const r = O.removeKind({ key, by: who(req) }); return done(req, res, r, { action: 'kind.delete', target: key, before });
  });
  api.post('/settings/key-vault/kinds-order', ...ownerWrite(['otp'], (req) => O.arrangeKinds(orderArgs(req), { dryRun: true })), (req, res) => {
    const view = () => Object.fromEntries(A.listKinds().map((k, i) => [k.key, `${i + 1} · ${k.name}${k.hidden ? ' · 숨김' : ''}`])); const before = view(); const r = O.arrangeKinds(orderArgs(req), { by: who(req) }); return done(req, res, r, { action: 'kind.arrange', target: '구분 순서 · 표시', before, after: view() });
  });
}
