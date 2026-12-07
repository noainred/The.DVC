// 인프라 자산 주간 메일 라우트 — 특수 기능 '인프라 자산 주간 메일'(도구 키 asset-mail · 세그먼트 = 키 — auth/toolAccess.js).
// 사용자 요청(2026-12-07): 법인별 VM · 가상화 호스트 · 베어메탈 · 물리 서버 · IP 스캔 · IP 대장 … 상세 목록을 매주 1회 지정한 사람(전체 법인 담당자 ·
//   법인 담당자)에게 법인별 압축 파일(엑셀 13개)로 보낸다. 승인 시안 https://claude.ai/artifact/5BhKqQnrtCzQEioFS73KmT · docs/design/infra-asset-mail/.
//
// 게이트(전 법인 자산 목록과 사람의 메일 주소를 다룬다 — 스토리지 사용량 메일과 같은 기준):
//   · 조회(설정 · 담당자 · 상태): 관리자 + 전체 범위(fullScopeOnly) + tools 권한
//   · 저장 · 지금 보내기 · 멈추기: + 설정 소유자(requireSettingsOwner) — 메일을 실제로 내보내는 동작이다. 감사 한 줄(res.locals.auditDetail).
//   · 내려받기(법인 압축 파일) · 담당자 CSV: + data.csv(내보내기 규약) · 무거운 내보내기 동시 1건(exportBusy) · 감사 한 줄.
// 기록 · 상태 응답에는 주소를 싣지 않는다(개수만). 주소는 설정 조회(GET /tools/asset-mail)의 contacts 에만 있다.
// 못 읽음(반증 2회차 N1 · N2): 설정 파일 · 법인(DataCenter) 등록부를 못 읽으면 조회는 503(settingsUnreadable · registryUnreadable — 빈 목록 · 기본값을
//   내려보내지 않는다) · 저장은 화면이 연 판의 표지(rev)가 지금 판과 같을 때만(409 settings-changed).
import { fullScopeOnlyWith, requireSettingsOwner } from '../admin/shared.js';
import { requireRole, requirePerm } from '../../auth/auth.js';
import { acquireExport } from '../../util/exportBusy.js';
import { codeOf503 } from '../../util/persistent503.js';
import { logAudit } from '../../audit.js';
import { csvLine, CSV_BOM, parseCsvRows } from '../../util/csv.js';
import { fileStamp, DAY_OFFSET_MIN } from '../../util/dayKey.js';
import { isEmail, MAIL_LIST_MAX } from '../../isidu/mailRules.js';
import { load as loadMailCfg } from '../../mail/settings.js';
import {
  FILES, EDITIONS, ROLES, SCOPES, SKIP_CODES, VIEW_PATH, CONTACTS_MAX, NAME_MAX, DOMAINS_MAX, PART_MAX_BYTES,
  contactsCsvRows, contactsFromCsvRows, normalizeContacts, normalizeSettings, settingsOf, planDeliveries, plannedMailCount,
} from '../../assetmail/rules.js';
import {
  loadAssetMailSettings, saveAssetMailSettings, assetMailStatus, startAssetMailNow, abortAssetMail, buildCorpZip, corpState, assetMailLoadError, settingsRev,
} from '../../assetmail/service.js';
import { CHANGE_DAYS, STALE_BACKUP_DAYS } from '../../assetmail/build.js';

const adminOnly = requireRole('admin');
const toolsPerm = requirePerm('tools');
const csvPerm = requirePerm('data.csv');
const SCOPE_REASON = '인프라 자산 주간 메일은 전 법인 자산 목록을 다루므로 전체 범위(vCenter 제한 없는) 계정만 쓸 수 있습니다.';
const fullScopeOnly = fullScopeOnlyWith(SCOPE_REASON);
// 읽기성 POST(받는 사람 세기 — 저장 없음)는 조회 범위만 본다 — 쓰기 범위만 줄인 관리자도 화면의 수를 본다(반증 4회차 E6 · cvp parse-preview 와 같은 예외)
const fullScopeReadPost = fullScopeOnlyWith(SCOPE_REASON, { readPost: true });
export const CSV_TEXT_MAX = 512 * 1024;

const objOf = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
/** 못 읽음 응답 — 설정 파일 · 법인 등록부(지속 503 표지 — util/persistent503.js 가 머리를 단다). 둘 다 읽혔으면 null. */
function unreadable() {
  const le = assetMailLoadError();
  if (le) return { status: 503, body: { ok: false, code: 'settingsUnreadable', error: `인프라 자산 주간 메일 설정 파일을 읽지 못했습니다(${le.readError ? '읽기 오류 — 원본은 그대로 있습니다' : '손상'}) — 서비스 점검에서 확인하십시오.`, readError: !!le.readError } };
  const cs = corpState();
  if (cs.error) return { status: 503, body: { ok: false, code: 'registryUnreadable', error: `법인(DataCenter) 등록부를 읽지 못했습니다(${cs.error.readError ? '읽기 오류' : '손상'}) — 법인 목록을 지어내지 않습니다(서비스 점검 참고).`, readError: !!cs.error.readError } };
  return null;
}

export function registerAssetMail(api) {
  /** 설정 · 담당자 · 법인 · 파일 목록 · 상태. */
  api.get('/tools/asset-mail', adminOnly, fullScopeOnly, toolsPerm, (_req, res) => {
    const u = unreadable();
    if (u) return res.status(u.status).set('Cache-Control', 'no-store').json({ ...u.body, status: assetMailStatus() });
    // 통합 관리자 주소는 싣지 않는다 — 수와 도메인만(화면이 허용 도메인으로 세는 데 쓴다 · 반증 2회차 N14).
    let adminToDomains = [];
    try { adminToDomains = (loadMailCfg().defaultTo || []).filter(isEmail).slice(0, MAIL_LIST_MAX).map((a) => String(a).split('@').pop().toLowerCase()); } catch { adminToDomains = []; }
    const settings = loadAssetMailSettings();
    res.set('Cache-Control', 'no-store').json({
      ok: true, settings, rev: settingsRev(settings), corps: corpState().corps.map((c) => ({ id: c.id, name: c.name, vcenters: c.vcIds.length, dc: !!c.dcId })), status: assetMailStatus(),
      adminTo: adminToDomains.length, adminToDomains,
      files: FILES.map(({ key, no, name, label, src, adminParts, fixed }) => ({ key, no, name, label, src: src || '', adminParts: adminParts || '', fixed: !!fixed })),
      limits: { contacts: CONTACTS_MAX, name: NAME_MAX, domains: DOMAINS_MAX, partMb: Math.floor((PART_MAX_BYTES / 1048576) * 10) / 10, changeDays: CHANGE_DAYS, staleBackupDays: STALE_BACKUP_DAYS },
      editions: EDITIONS, roles: ROLES, scopes: SCOPES, skipCodes: SKIP_CODES, viewPath: VIEW_PATH, offsetMin: DAY_OFFSET_MIN,
    });
  });

  /** 상태만(진행 중인 회차를 화면이 볼 때 — 가볍다: 파일 · 설정 기억 · 스냅샷 vCenter 목록만 읽는다). */
  api.get('/tools/asset-mail/status', adminOnly, fullScopeOnly, toolsPerm, (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ ok: true, status: assetMailStatus() });
  });

  api.put('/tools/asset-mail', adminOnly, fullScopeOnly, toolsPerm, requireSettingsOwner, (req, res) => {
    const b = objOf(req.body);
    // 화면이 연 판의 표지 — 없으면 거절(옛 화면 · 손으로 부른 저장이 잠깐 못 읽은 동안의 기본값 위에 쓰지 않게 · 반증 2회차 N1)
    if (typeof b.rev !== 'string' || !b.rev) return res.status(400).json({ error: '설정 판 표지(rev)가 없습니다 — 화면을 새로 불러온 뒤 저장하세요.', field: 'rev' });
    const r = saveAssetMailSettings(b.settings, Date.now(), { rev: b.rev });
    if (!r.ok) return res.status(r.status).json({ error: r.error, field: r.field || null, ...(r.code ? { code: r.code } : {}), ...codeOf503(r) });
    const s = r.settings;
    res.locals.auditDetail = `asset-mail.json · enabled=${s.enabled} days=${s.days.join(',')} time=${s.time} contacts=${s.contacts.length}(전체 ${s.contacts.filter((c) => c.scope === 'all').length} · 관리자 판본 ${s.contacts.filter((c) => c.edition === 'admin').length}) admin=${s.includeAdmin} files=${Object.entries(s.files).filter(([, v]) => !v).map(([k]) => `-${k}`).join(',') || 'all'} domains=${s.allowDomains.length}`;
    res.json({ ok: true, settings: s, rev: r.rev, status: assetMailStatus() });
  });

  /**
   * 받는 사람 세기(저장 전 화면 값으로 — 서버 판정 하나 · 반증 3회차 D10: 화면은 통합 관리자 주소를 모르므로 같은 사람이 전체 법인 일반 담당자이기도 하면
   *   일반 판본에서 빼지 못해 통 수가 달랐다). 저장 · 발송하지 않는다 · 주소를 돌려주지 않는다(수만).
   */
  api.post('/tools/asset-mail/plan', adminOnly, fullScopeReadPost, toolsPerm, (req, res) => {
    const u = unreadable();
    if (u) return res.status(u.status).json(u.body);
    const b = objOf(req.body);
    const s = settingsOf(objOf(b.settings));
    let adminTo = [];
    try { adminTo = (loadMailCfg().defaultTo || []).filter(isEmail).slice(0, MAIL_LIST_MAX); } catch { adminTo = []; }
    const p = planDeliveries(s, corpState().corps, adminTo);
    res.set('Cache-Control', 'no-store').json({ ok: true, corps: p.corps.length, mails: plannedMailCount(p), summary: p.summaryTo.length ? 1 : 0, withoutOwn: p.corpsWithoutOwn.length });
  });

  /** 지금 보내기(전 법인 또는 한 법인) — 오래 걸리므로 시작만 하고 바로 돌려준다(진행은 /status). 이미 진행 중이면 409. */
  api.post('/tools/asset-mail/send', adminOnly, fullScopeOnly, toolsPerm, requireSettingsOwner, (req, res) => {
    const b = objOf(req.body);
    const corpId = b.corpId == null || b.corpId === '' ? null : String(b.corpId).slice(0, 210);
    const u = unreadable();
    if (u) return res.status(u.status).json(u.body);
    if (corpId && !corpState().corps.some((c) => c.id === corpId)) return res.status(404).json({ error: '법인을 찾을 수 없습니다.' });
    const r = startAssetMailNow(req.user?.username || 'admin', { corpId });
    if (!r.ok) return res.status(409).json({ error: r.reason, state: r.state, ...(r.state === 'state-unreadable' ? { code: 'state-unreadable' } : {}) });
    res.locals.auditDetail = `지금 보내기 시작 · ${corpId ? `법인 ${corpId}` : '전 법인'}`;
    res.status(202).json({ ok: true, state: r.state, status: assetMailStatus() });
  });

  api.post('/tools/asset-mail/stop', adminOnly, fullScopeOnly, toolsPerm, requireSettingsOwner, (_req, res) => {
    const stopped = abortAssetMail();
    if (!stopped) return res.status(409).json({ error: '진행 중인 회차가 없습니다.' });
    res.locals.auditDetail = '진행 중인 회차 멈춤';
    res.json({ ok: true, status: assetMailStatus() });
  });

  /** 한 법인 · 한 판본의 압축 파일 내려받기(첨부 상한 없이 파일 전부 · 메일은 보내지 않는다). */
  api.post('/tools/asset-mail/download', adminOnly, fullScopeOnly, toolsPerm, csvPerm, async (req, res) => {
    res.locals.perfExpectSlow = true;
    const b = objOf(req.body);
    const corpId = String(b.corpId || '').slice(0, 210);
    const edition = EDITIONS.includes(b.edition) ? b.edition : null;
    if (!corpId || !edition) return res.status(400).json({ error: '법인과 판본(admin · normal)을 고르세요.' });
    const u = unreadable();
    if (u) return res.status(u.status).json(u.body);
    if (!corpState().corps.some((c) => c.id === corpId)) return res.status(404).json({ error: '법인을 찾을 수 없습니다.' });
    const lock = acquireExport('asset-mail.zip', req);
    if (!lock.ok) return res.status(lock.status).json(lock.body);
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableFinished) ac.abort(); });
    try {
      const r = await buildCorpZip(corpId, edition, { signal: ac.signal });
      if (ac.signal.aborted) return;
      if (!r.ok) return res.status(r.status).json({ error: r.error, ...codeOf503(r) });
      res.locals.auditDetail = `${corpId} · ${edition} · 파일 ${r.files.filter((f) => f.bytes).length}개 · ${(r.buffer.length / 1048576).toFixed(1)}MB`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${r.name}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Asset-Files', encodeURIComponent(JSON.stringify(r.files.map((f) => ({ k: f.key, s: f.state })))));
      res.send(r.buffer);
    } catch (e) {
      if (ac.signal.aborted || e?.code === 'aborted') return;
      if (!res.headersSent) res.status(500).json({ error: `압축 파일을 만들지 못했습니다(${String(e?.message || e).slice(0, 200)}).` });
    } finally { lock.release(); }
  });

  /** 담당자 CSV 내려받기(저장된 담당자). */
  api.get('/tools/asset-mail/contacts.csv', adminOnly, fullScopeOnly, toolsPerm, csvPerm, (req, res) => {
    const u = unreadable();
    if (u) return res.status(u.status).json(u.body);
    const s = loadAssetMailSettings();
    // 반증 F11: 사람의 메일 주소 목록을 통째로 내보낸다 — GET 은 감사 미들웨어가 남기지 않으므로 직접 한 줄 남긴다.
    logAudit({ user: req.user?.username, action: 'asset-mail.contacts.csv', target: 'asset-mail', detail: `담당자 ${s.contacts.length}명`, ip: req.ip || '' });
    const names = new Map(corpState().corps.map((c) => [c.id, c.name]));
    const rows = contactsCsvRows(s.contacts, (id) => names.get(id) || id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="asset-mail-contacts-${fileStamp()}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(CSV_BOM + rows.map((r) => csvLine(r)).join('\r\n') + '\r\n');
  });

  /** 담당자 CSV 읽기 — 저장하지 않는다(화면이 결과를 보여 주고 사람이 저장한다). 틀린 행이 하나라도 있으면 400 + 행별 사유. */
  // 2회차 추정 확인: 화면은 CSV 권한으로 잠그는데 API 는 열려 있었다 — 같은 권한(data.csv)으로.
  api.post('/tools/asset-mail/contacts/parse', adminOnly, fullScopeOnly, toolsPerm, csvPerm, (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    if (!text.trim()) return res.status(400).json({ error: 'CSV 가 비어 있습니다.' });
    if (text.length > CSV_TEXT_MAX) return res.status(413).json({ error: `CSV 는 ${CSV_TEXT_MAX / 1024}KB 까지입니다.` });
    let rows;
    try { rows = parseCsvRows(text, { maxRows: CONTACTS_MAX + 1, maxCell: 400 }); } catch (e) { return res.status(400).json({ error: String(e?.message || e).slice(0, 200) }); }
    const u = unreadable();
    if (u) return res.status(u.status).json(u.body);
    const corps = corpState().corps;
    const r = contactsFromCsvRows(rows, corps);
    if (r.errors.length) return res.status(400).json({ error: `CSV 에 틀린 행이 ${r.errors.length}개 있습니다.`, errors: r.errors.slice(0, 50) });
    // 허용 도메인은 화면이 보낸 값(저장 전 칸 — 화면과 같은 판정)이 있으면 그것, 없으면 저장값(반증 3회차 추정 — 칸을 바꾼 채 올리면 화면과 서버 판정이 갈렸다)
    let allow = loadAssetMailSettings().allowDomains;
    if (Array.isArray(req.body?.allowDomains)) {
      const v = normalizeSettings({ allowDomains: req.body.allowDomains }, settingsOf(null));
      if (v.error) return res.status(400).json({ error: v.error, field: 'allowDomains', errors: [v.error] });
      allow = v.settings.allowDomains;
    }
    const n = normalizeContacts(r.contacts, { knownCorpIds: new Set(corps.map((c) => c.id)), allowDomains: allow });
    if (n.error) return res.status(400).json({ error: n.error, errors: [n.error] });
    res.json({ ok: true, contacts: n.contacts });
  });
}
