// Horizon 등록·svcmon 할당 — admin.js(구 2,410줄) 분할(v2.285.0). 본문은 원본 그대로, 등록 순서는 admin.js 호출 순서가 보존한다.
import { config } from '../../config.js';
import { listHorizon as listHorizonServers, upsertHorizon, removeHorizon, testHorizon, horizonInputIssue, featureSummary, invalidateHorizonLicenseCache, horizonLoadError } from '../../horizon/horizon.js';
import { clearHzNoEndpoint } from '../../horizon/sessionPoller.js';
import * as hzBulk from '../../horizon/bulk.js';                     // v2.525: CSV/자유텍스트 대량 등록
import { enrichAdvice, selectRows } from '../../util/bulkImport.js';
import { startBulkTest, publicRun, passedLines } from '../../util/bulkRun.js';
import { logAudit } from '../../audit.js';
import { auditChangeFields } from '../../auditChange.js';
import { listCollectors } from '../../collector/registry.js';
import { listAssignments, removeAssignment, getResults, mergeKnownAgents } from '../../central/assignments.js';
import { adminOnly, fullScopeOnlyWith } from './shared.js';
import { requirePerm as requireCsvPerm } from '../../auth/auth.js';
import { planFold, foldAssignments } from '../../central/legacyAssignFold.js'; // v3.128 옛 배정을 대역으로
import { demoRegistryView, isAdminDetailUser } from '../../auth/demoGuest.js';   // 보안 잔여 11-27 L7: 데모 계정에는 데모(mock-) 할당만
import { isDemoEdgeId, isDemoCollector } from '../../mock/demo/edge.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
// v2.643: CSV·텍스트 가져오기/내보내기는 관리자 이상 + 'data.csv' 권한(super_admin 항상, admin 은 권한 설정에서 끌 수 있다).
const csvPerm = requireCsvPerm('data.csv');
// v2.611 AUTHZ2611: 전 법인 등록부·동작은 전체 범위 계정만(v2.607 fleetWideOnly 의 형제 등록부).
const fleetOnly = fullScopeOnlyWith('Horizon 연결 서버·엣지 스캔 배정은 vCenter(법인) 축이 없는 전 법인 등록부라 전체 범위(vCenter 제한 없는) 계정만 조회·변경할 수 있습니다.');

export function registerHorizonAssign(adminRouter) {

// ---- Horizon Connection Server (라이선스 만료일 확인용 등록) ---------------
// 36회차 F4: 등록부를 못 읽었으면 GET 이 그 사실(loadError)을 싣고 쓰기는 409 — 빈 목록이 '등록 없음' 으로 읽히지 않게.
adminRouter.get('/horizon', adminOnly, fleetOnly, (_req, res) => { const servers = listHorizonServers(); const le = horizonLoadError(); res.json({ servers, ...(le ? { loadError: { reason: le.reason, at: le.at } } : {}) }); });
adminRouter.post('/horizon', adminOnly, fleetOnly, textFields('id'), (req, res) => {
  const r = upsertHorizon(req.body || {});
  if (r.ok) logAudit({ user: req.user?.username, action: 'Horizon 서버 등록/수정', target: String(req.body?.id || ''), ip: req.ip || '' });
  res.status(r.ok ? 200 : (r.status || 400)).json(r);
});
adminRouter.delete('/horizon/:id', adminOnly, fleetOnly, (req, res) => {
  const r = removeHorizon(req.params.id);
  if (r.ok) logAudit({ user: req.user?.username, action: 'Horizon 서버 삭제', target: req.params.id, ip: req.ip || '' });
  res.status(r.ok ? 200 : (r.status || 400)).json(r);
});
adminRouter.post('/horizon/test', adminOnly, fleetOnly, textFields('id'), async (req, res) => {
  const r = await testHorizon(req.body || {});
  // v2.686 HZ2686-R2: 저장된 서버의 테스트가 세션·라이선스 조회 성공을 확인하면 '이 서버에 없음' 기억(6시간)을 버린다 —
  //   Horizon 을 업그레이드한 뒤 테스트는 '됨' 인데 수집·라이선스 화면은 몇 시간 동안 옛 404 를 말하던 것.
  const id = String(req.body?.id || '');
  if (id && r?.ok && r.features) {
    if (r.features.sessions?.kind === 'ok') clearHzNoEndpoint(id);
    if (r.features.license?.kind === 'ok') invalidateHorizonLicenseCache(id);
  }
  res.json(r);
});

/* ══════════════════ Horizon 서버 대량 등록(CSV·자유텍스트, v2.525) ══════════════════
 * 사용자 요청(2026-09-16): "호라이즌 서비스에 호라이즌 서버 등록이 필요하면 csv/text
 * import/export 기능 추가해줘".
 *
 * ⚠ 스토리지·SAN 스위치와 **같은 코어·같은 화면 컴포넌트**를 쓴다(`util/bulkImport.js` +
 *   웹 `views/tools/BulkDeviceIo.jsx`). 복제하면 판정이 갈라진다(v2.513 규약).
 * ⚠ 식별 키는 **`id` 단독**이다(`upsertHorizon` 이 id 로 찾는다) — `horizon/bulk.js` 머리말 참조.
 * ⚠ 경로 조각이 `servers` 인 이유: 이 도구의 대상은 장비가 아니라 Connection Server 다.
 *   웹 컴포넌트는 `resource` prop 으로 이 조각을 받는다(경로를 두 벌 만들지 않기 위해).
 *
 * 흐름(화면과 1:1): ① import {dryRun:true} → ② import/test → ③ import {selectLines[,testRunId]}
 * 전부 adminOnly. 내보내기·샘플에 **비밀번호는 담기지 않는다**.
 */

/** 입력 본문 → 파싱 결과 + 형식 구분. `text` 가 있으면 자유텍스트, 아니면 CSV. */
function hzParseBody(body = {}) {
  const raw = String(body.text ?? body.csv ?? '');
  const format = body.format === 'text' || (body.text != null && body.csv == null) ? 'text' : 'csv';
  if (format === 'text') {
    const r = hzBulk.parseServersText(raw, { defaults: body.defaults || {} });
    return { ...r, format, raw };
  }
  const r = hzBulk.parseServersCsv(raw);
  return { ...r, warnings: [], headerUsed: null, order: r.order || hzBulk.COLUMNS, format, raw };
}

const hzExistingMap = () => new Map(listHorizonServers().map((s) => [String(s.id).trim().toLowerCase(), s]));

adminRouter.get('/horizon/servers/export.csv', csvPerm, adminOnly, fleetOnly, (req, res) => {
  const servers = listHorizonServers();
  logAudit({ user: req.user?.username, action: 'Horizon 서버 CSV 내보내기', detail: `${servers.length}대`, ip: req.ip || '' });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="horizon-servers.csv"');
  res.send(hzBulk.serversToCsv(servers));
});

adminRouter.get('/horizon/servers/export.txt', csvPerm, adminOnly, fleetOnly, (req, res) => {
  const servers = listHorizonServers();
  logAudit({ user: req.user?.username, action: 'Horizon 서버 자유텍스트 내보내기', detail: `${servers.length}대`, ip: req.ip || '' });
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="horizon-servers.txt"');
  res.send(hzBulk.serversToText(servers));
});

adminRouter.get('/horizon/servers/sample.csv', csvPerm, adminOnly, fleetOnly, (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="horizon-servers-sample.csv"');
  res.send(hzBulk.sampleCsv());
});

adminRouter.get('/horizon/servers/sample.txt', csvPerm, adminOnly, fleetOnly, (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="horizon-servers-sample.txt"');
  res.send(hzBulk.sampleText());
});

/**
 * ② 실제 연결 테스트 — 저장 **전에** 행마다 Horizon 로그인을 시도한다.
 * ⚠ 자동 재시도 없음(잘못된 비밀번호 반복 = AD 계정 잠금). `bulkRun` 이 강제한다.
 */
adminRouter.post('/horizon/servers/import/test', csvPerm, adminOnly, fleetOnly, textFields('csv'), (req, res) => {
  const p = hzParseBody(req.body || {});
  if (p.error) return res.status(400).json({ ok: false, reason: p.error });
  const existing = hzExistingMap();
  // 형식 오류 행은 테스트하지 않는다(로그인 시도가 무의미하고 계정 잠금 위험만 만든다).
  const { report } = hzBulk.analyzeImport(p.rows, {
    existingId: (id) => existing.get(String(id).trim().toLowerCase()),
    validate: horizonInputIssue,
  });
  const okLines = new Set(report.filter((r) => r.action !== 'error').map((r) => r.line));
  const targets = p.rows.filter((r) => okLines.has(r._line));
  if (!targets.length) return res.status(400).json({ ok: false, reason: '형식 검증을 통과한 행이 없습니다 — 먼저 오류를 고치세요.' });

  const started = startBulkTest({
    kind: 'horizon', rows: targets, user: req.user?.username || '',
    testOne: async (row) => {
      // 비밀번호를 비운 행은 `testHorizon` 이 저장값을 쓰고 **host 도 저장값으로 고정**한다
      // (v2.480 감사 S6 — body.host 만 바꿔 평문 비밀번호를 받아 가는 경로 차단). 그래서
      // 접속처를 바꾼 행은 비밀번호를 적어야 하고, 안 적으면 위 검증이 먼저 거른다.
      const r = await testHorizon({ ...hzBulk.toSaveInput(row) });
      // v2.686 HZT-12: 단건 테스트와 같은 기능별 판정을 요약한다 — 예전에는 라이선스 404 를 숨기고 초록 '로그인 성공' 만 말했다.
      return r?.ok
        ? { ok: true, detail: { summary: featureSummary(r) || (r.licenses != null ? `로그인 성공 · 라이선스 ${r.licenses}건` : '로그인 성공') } }
        : { ok: false, reason: r?.reason || '로그인 실패', detail: { hint: r?.hint } };
    },
  });
  if (!started.ok) return res.status(409).json(started);
  logAudit({ user: req.user?.username, action: 'Horizon 서버 대량 연결 테스트', detail: `${targets.length}대 시도(형식 오류 ${p.rows.length - targets.length}건 제외)`, ip: req.ip || '' });
  res.json({ ok: true, id: started.id, total: targets.length });
});

/** 연결 테스트 진행률·결과(폴링). 자격증명은 응답에 없다(`bulkRun publicRun`). */
adminRouter.get('/horizon/servers/import/test/:id', csvPerm, adminOnly, fleetOnly, (req, res) => {
  const run = publicRun(req.params.id);
  if (!run || run.kind !== 'horizon') return res.status(404).json({ ok: false, reason: '실행을 찾을 수 없습니다(15분 지나 폐기되었을 수 있습니다).' });
  res.json({ ok: true, ...run });
});

/**
 * ①/③ 가져오기 — `dryRun:true` 면 검증만, 아니면 저장.
 * 걸러낸 행은 버리지 않고 `skipped` 로 사유와 함께 돌려준다.
 */
adminRouter.post('/horizon/servers/import', csvPerm, adminOnly, fleetOnly, textFields('csv'), (req, res) => {
  const p = hzParseBody(req.body || {});
  if (p.error) return res.status(400).json({ ok: false, reason: p.error });

  const existing = hzExistingMap();
  const base = hzBulk.analyzeImport(p.rows, {
    existingId: (id) => existing.get(String(id).trim().toLowerCase()),
    validate: horizonInputIssue,
  });
  const { report, hints } = enrichAdvice(base.report, p.rows, {
    text: p.raw, order: p.order, format: p.format, fields: hzBulk.COLUMNS, ctx: {},
    hostForm: 'url-auto', // Horizon 의 host 는 URL 이고(기본 IP/호스트명 조언은 틀린 조언), v2.685 부터 스킴이 없으면 저장이 https:// 를 붙인다

  });

  if (req.body?.dryRun) {
    return res.json({ ok: true, dryRun: true, report, summary: base.summary, hints,
      warnings: p.warnings, headerUsed: p.headerUsed, format: p.format, total: p.rows.length });
  }

  const tested = req.body?.testRunId ? passedLines(req.body.testRunId) : null;
  if (req.body?.testRunId && tested == null) {
    return res.status(400).json({ ok: false, reason: '연결 테스트 결과를 찾을 수 없습니다(15분 지나 폐기되었을 수 있습니다) — 다시 테스트하세요.' });
  }
  const { picked, skipped } = selectRows(p.rows, report, {
    lines: Array.isArray(req.body?.selectLines) ? req.body.selectLines : null,
    requireTested: tested,
  });

  let added = 0; let updated = 0; const failed = [];
  const droppedSecretRows = [];
  for (const row of picked) {
    const prev = existing.get(String(row.id).trim().toLowerCase());
    const r = upsertHorizon(hzBulk.toSaveInput(row));
    if (!r.ok) { failed.push({ line: row._line, name: row.name || row.id, reason: r.reason }); continue; }
    if (prev) updated++; else added++;
    // 접속처가 바뀌어 저장 비밀이 폐기된 행은 **조용히 넘기지 않는다**(다음 수집이 실패한다).
    if (r.droppedSecrets?.length) droppedSecretRows.push({ line: row._line, name: row.name || row.id, reason: '접속처(host·계정·도메인)가 바뀌어 저장된 비밀번호를 폐기했습니다 — 비밀번호를 다시 등록하세요.' });
  }
  logAudit({ user: req.user?.username, action: `Horizon 서버 대량 가져오기(${p.format === 'text' ? '자유텍스트' : 'CSV'})`,
    detail: `추가 ${added}·수정 ${updated}·실패 ${failed.length}·제외 ${skipped.length}${tested ? ' (연결 통과분만)' : ''}`, ip: req.ip || '' });
  res.json({ ok: true, added, updated, failed, skipped: [...skipped, ...droppedSecretRows], total: p.rows.length, format: p.format });
});

// ---- Agent scan assignments (central orchestration) -----------------------

// List per-agent IP assignments (credentials redacted) + each agent's last
// reported scan result.
adminRouter.get('/assignments', adminOnly, fleetOnly, (req, res) => {
  // knownAgents: 폼에서 '에이전트 이름'을 직접 타이핑하지 않고 목록에서 고르게 한다(AGENT_NAME
  // 오타로 인한 잡 인출 불일치 방지). 출처 = 등록된 수집 서버(원격, 실제 AGENT_NAME) + 중앙에
  // 한 번이라도 보고한 에이전트 + 기존 할당. mergeKnownAgents가 대소문자 무시 중복 제거.
  const A = listAssignments(); const R0 = getResults(); const R = R0 || {}; const C = listCollectors();
  // 보안 잔여 11-27 L7: 데모 계정(요청 문맥 role admin — adminOnly 를 통과한다)에는 데모 엣지(mock-) 의 할당 · 보고 결과만 — 사람이 넣은 할당의
  //   스캔 대역 · iDRAC 계정 이름 · 찾은 IP · 서비스태그 · 실제 엣지 이름은 빼고 개수를 밝힌다(demoMasked). 판정이 던지면 데모 아님(제외).
  if (demoRegistryView(req)) {
    const keep = (name) => { try { return isDemoEdgeId(String(name ?? '').trim()); } catch { return false; } };
    const assignments = A.filter((a) => keep(a?.agent));
    const results = Object.fromEntries(Object.entries(R).filter(([k]) => keep(k)));
    const collectors = C.filter((c) => { try { return isDemoCollector(c) && keep(c?.id); } catch { return false; } });
    const knownAgents = mergeKnownAgents({ assignments, results, collectors }).filter((a) => keep(a?.name));
    const masked = { assignments: A.length - assignments.length, results: Object.keys(R).length - Object.keys(results).length };
    // 뺀 것이 없으면(사람이 넣은 할당이 없는 데모 설치본) 관리자와 같은 모양 — 표지를 싣지 않는다.
    return res.json({ assignments, results: R0 == null && !masked.results ? R0 : results, knownAgents, centralEnabled: Boolean(config.central.token),
      ...(masked.assignments || masked.results ? { demoMasked: masked } : {}) });
  }
  const knownAgents = mergeKnownAgents({ assignments: A, results: R0, collectors: C });
  res.json({ assignments: A, results: R0, knownAgents, centralEnabled: Boolean(config.central.token) });
});

/*
 * v3.128(iDRAC 법인 전환 5-4 · 결정 I7): 새 배정 · 수정 · 가져오기를 닫았다 — 계정이 스캔마다 엣지로 내려가는 두 번째 길이라 iDRAC 스캔 대역 하나로 합친다.
 *   남은 배정은 아래 fold 로 옮긴다(미리 보기 → 실행). 옮기기 전까지는 엣지가 예전대로 받아 간다.
 */
const assignClosed = (res) => res.status(410).json({ ok: false, code: 'assign-closed', reason: '엣지별 IP 배정은 더 만들거나 고칠 수 없습니다 — 설정의 iDRAC 스캔 대역에서 스캔 주체를 그 엣지로 정해 등록하세요. 남은 배정은 ‘스캔 대역으로 옮기기’ 로 옮깁니다.' });
adminRouter.post('/assignments', adminOnly, fleetOnly, (_req, res) => assignClosed(res));
adminRouter.put('/assignments/:agent', adminOnly, fleetOnly, (_req, res) => assignClosed(res));
adminRouter.post('/assignments/import', csvPerm, adminOnly, fleetOnly, (_req, res) => assignClosed(res));
adminRouter.post('/assignments/fold', adminOnly, fleetOnly, (req, res) => {
  if (!isAdminDetailUser(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '배정 옮기기는 관리자 판본에서만 할 수 있습니다.' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const corps = {};
  for (const [k, v] of Object.entries(b.corps && typeof b.corps === 'object' && !Array.isArray(b.corps) ? b.corps : {}).slice(0, 1000)) if (typeof v === 'string' && k !== '__proto__') corps[k.trim().toLowerCase()] = v;
  const fail = (r) => res.status(r.code === 'registry-unreadable' ? 503 : 500).json(r);
  if (b.dryRun === true) { const p = planFold(corps); return p.ok ? res.json(p) : fail(p); }
  if (!Array.isArray(b.agents) || !b.agents.length || b.agents.some((x) => typeof x !== 'string')) return res.status(400).json({ ok: false, code: 'bad-agents', reason: '옮길 엣지를 고르세요.' });
  const r = foldAssignments(b.agents, corps);
  if (!r.ok) return fail(r);
  for (const m of r.moved) logAudit({ user: req.user?.username, action: '옛 엣지별 IP 배정을 iDRAC 스캔 대역으로 옮김', target: m.agent, detail: `${m.action === 'create' ? '새 대역' : m.fill ? '이미 있는 대역에 계정 채움' : '이미 있는 대역(배정만 지움)'} · 대역 ${m.ranges}개`, ip: req.ip || '',
    ...auditChangeFields({ 등록: '엣지별 배정' }, { 등록: 'iDRAC 스캔 대역', 법인: m.corp }) });
  return res.json(r);
});

adminRouter.delete('/assignments/:agent', adminOnly, fleetOnly, (req, res) => {
  const result = removeAssignment(req.params.agent);
  if (result.ok) logAudit({ user: req.user?.username, action: '옛 엣지별 IP 배정 삭제', target: String(req.params.agent).slice(0, 64), detail: '그 엣지는 다음 확인부터 이 배정으로 스캔하지 않습니다', ip: req.ip || '', ...auditChangeFields({ 등록: '엣지별 배정' }, { 등록: '' }) });
  res.status(result.ok ? 200 : (result.status || 404)).json(result);
});
}
