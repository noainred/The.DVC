/**
 * PDU 모니터링 라우트(v2.424) — 특수기능 'PDU 정보' 화면용.
 *
 * 접근 규약은 스토리지/SAN 스위치와 동일하다:
 *  - 조회: `tools` 권한 + **전체 범위 계정만**. PDU 는 vCenter 귀속이 없는 인프라 장비라
 *    범위 계정에 노출하지 않는다('vCenter 귀속 없는 데이터는 범위 계정 미노출' — server/CLAUDE.md).
 *  - 변경(등록/수정/삭제/테스트/수집/주기/CSV): adminOnly + 감사로그.
 *  - CSV 비밀번호 포함 내보내기는 **설정 소유자 전용**(평문 자격증명 덤프이므로).
 */

import { isDemoGuest, DEMO_ONLY_REASON } from '../../auth/demoGuest.js';
import { isDemoId as isDemoPduId } from '../../mock/demo/pdu.js'; // v2.720(감사 R1-06)
import { requireRole, requirePerm } from '../../auth/auth.js';
import { isAdminReq, maskDeviceAddress, maskSnapAddress } from '../../auth/addressMask.js';
import { requireSettingsOwner } from '../admin/shared.js';
import { scopeDbStatus } from '../../auth/scopeStatus.js';
import { store } from '../../store.js';
import { logAudit } from '../../audit.js';
import { auditChangeFields, withSecretChanges } from '../../auditChange.js';   // v3.111 A1 · A2 — 등록부 전 · 후 값(비밀은 '바뀜' 만)
import {
  listDevices, listDevicesWithSecrets, saveDevice, deleteDevice, deviceInputIssue, getDeviceWithSecret, pduAccessMoved, registryLoadError, registryWriteRefusal,
} from '../../pdu/registry.js';
import { summarizeRegistryError } from '../../util/registryCore.js';
import { collectDeviceNow, testDeviceConnection, pollOnce, pduPollerStatus, localSnapshots, getLocalSnapshot } from '../../pdu/poller.js';
import { edgePduSnapshots, edgePduStatus } from '../../central/pduEdge.js';
import { requestCollect, hasPendingRequest, recentCollectDrops } from '../../pdu/collectRequests.js';
import { INTERVAL_SPEC, saveIntervals, runtimeIntervals, intervalsForEdge, pduIntervalsLoadError } from '../../pdu/intervals.js';
import { THRESHOLD_SPEC, loadThresholds, saveThresholds, evaluateSnapshot, activeViolations, pduThresholdsLoadError, pduThresholdsWriteRefusal } from '../../pdu/thresholds.js';
import { unreadMark } from '../settingsUnreadMark.js';   // 133회차: 임계치 파일 읽기 오류 표지(112회차 규약 — 화면이 기본값으로 채운 창의 저장을 잠근다)
import { powerSeries, envSeries, dbStats } from '../../pdu/db.js';
import { devicesToCsv, csvToDevices, sampleCsv } from '../../pdu/csv.js';
import { fillBlankFromSaved } from '../../util/bulkImport.js';
import { summarize } from '../../pdu/types.js';
import { listDatacenters, datacenterChoices } from '../../datacenter/store.js';
import { knownAgentNames } from '../../central/knownAgents.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { isMockMode } from '../../mock/demo/flags.js'; // v2.708 데모(mock 전용)
import { pduDemoActive } from '../../mock/demo/pdu.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400
/** v2.769(점검 R4-D4-01): 시계열 라우트 조회 창 상한(시간) — 웹 PduCharts RANGES 의 최대(30일)와 같다. */
const SERIES_MAX_HOURS = 24 * 30;
// v2.643: CSV·텍스트 가져오기/내보내기는 관리자 이상 + 'data.csv' 권한(super_admin 항상, admin 은 권한 설정에서 끌 수 있다).
const csvPerm = requirePerm('data.csv');

const adminOnly = requireRole('admin');
const toolsPerm = requirePerm('tools');
// v2.583: 같은 6줄이 라우트 파일 8곳에 복사돼 있었다 — 공용 팩토리 하나로(사유 문구는 그대로).
// v2.612 AUTHZ2612-01·02: PDU 장비 등록·삭제·내보내기·수집·주기/임계 설정도 전 법인 공용이라 adminOnly 에 이 게이트를 함께 건다
//   (조회만 막혀 있어 범위 제한 admin 이 다른 법인 장비를 내보내고 지울 수 있었다).
const fullScopeOnly = fullScopeOnlyWith('PDU 정보는 전체 범위(vCenter 제한 없는) 계정만 조회할 수 있습니다.');

/**
 * 78회차 개선: 등록부 · 임계치 · 주기 파일을 못 읽었으면 그 사실을 목록 응답에 싣는다 — 예전 화면은 빈 장비 목록 · 기본 임계치를
 * 정상처럼 보였다(엣지 pull 은 503 · 서비스 점검에만 보였다). 사유는 요약만(등록부는 summarizeRegistryError — 파일 조각 없음). 없으면 null.
 */
export function pduLoadErrors() {
  const out = {};
  const rg = registryLoadError();
  if (rg) out.registry = summarizeRegistryError(rg)?.text || '사유 미상';
  const th = pduThresholdsLoadError();
  if (th) out.thresholds = String(th.reason || '사유 미상').slice(0, 300);
  const iv = pduIntervalsLoadError();
  if (iv) out.intervals = String(iv.reason || '사유 미상').slice(0, 300);
  return Object.keys(out).length ? out : null;
}

/** 중앙 직접 수집분 + 엣지 push 분을 합친다(같은 id 는 최신 것 우선). */
function allSnapshots() {
  const byId = new Map();
  for (const s of [...localSnapshots(), ...edgePduSnapshots()]) {
    const prev = byId.get(s.id);
    if (!prev || (s.collectedAt || 0) > (prev.collectedAt || 0)) byId.set(s.id, s);
  }
  return [...byId.values()];
}

export function registerPdu(api) {

  // ---- 목록/현황 ------------------------------------------------------------
  api.get('/tools/pdu', toolsPerm, fullScopeOnly, (req, res) => {
    // v2.708: mock 모드에서 아직 한 번도 수집하지 않았으면 데모 시드 + 첫 수집을 바로 시작한다(폴러 첫 주기는 기동 45초 뒤).
    //   응답을 기다리게 하지 않는다 — 다음 새로고침부터 채워진다. 재진입은 pollOnce 의 가드가 막는다.
    if (isMockMode() && !localSnapshots().length && !pduPollerStatus().running) pollOnce().catch(() => {});
    const th = loadThresholds();
    const snaps = new Map(allSnapshots().map((s) => [s.id, s]));
    // v2.606(감사 CEN2606-02): 장비별로 방어한다 — 한 장비의 깨진 스냅샷(엣지 보고 units:'x' 등)이 목록 전체를 500 으로
    //   만들지 않게. 실패한 장비는 **숨기지 않고** 스냅샷 형식 오류를 밝힌다(조용한 제외 금지).
    const devices = listDevices().map((d) => {
      const s = snaps.get(d.id) || null;
      try { return deviceRow(d, s); } catch (e) {
        return {
          ...d,
          snapshot: {
            ok: false, error: `스냅샷 형식 오류로 이 장비의 값을 표시하지 못했습니다(${String(e?.message || e).slice(0, 120)})`,
            collectedAt: s?.collectedAt ?? null, agent: typeof s?.agent === 'string' ? s.agent : '',
            malformed: true, summary: summarize({}), units: [], sensors: [], notes: [], violations: [],
          },
        };
      }
    });
    function deviceRow(d, s) {
      return {
        ...d,
        snapshot: s ? {
          ok: s.ok, error: s.error || '', collectedAt: s.collectedAt, agent: s.agent || '',
          authStopped: s.authStopped || null,   // v2.590: 인증 실패로 주기 수집이 멈췄다(화면이 말한다)
          model: s.model || '', serial: s.serial || '',
          summary: summarize(s),
          units: (s.units || []).map((u) => ({
            index: u.index, powerW: u.powerW, energyKwh: u.energyKwh, appPowerW: u.appPowerW, pf: u.pf,
            banks: u.banks || [], phases: u.phases || [],
          })),
          sensors: s.sensors || [],
          notes: s.notes || [],
          // 임계치 위반을 장비 행에 함께 실어 화면이 별도 조회 없이 배지를 그린다.
          violations: evaluateSnapshot(s, th),
        } : null,
      };
    }
    // v2.599(AUTHZ-2599-03): 비-admin 에는 관리 IP·계정명을 가리고 밝힌다(v2.593 relaytopo 와 같은 기준).
    const admin = isAdminReq(req);
    const loadErrors = pduLoadErrors();
    const thUnread = unreadMark(pduThresholdsWriteRefusal()).loadError;
    res.json({
      ok: true,
      ...(pduDemoActive(listDevices()) ? { demo: true } : {}),
      ...(loadErrors ? { loadErrors } : {}),   // 78회차 개선
      devices: admin ? devices : devices.map(maskDeviceAddress),
      ...(admin ? {} : { addressHidden: true }),
      datacenters: datacenterChoices(),   // G7 반증 6회차 정정: id · 이름만(메모 없음 — datacenter/store.js)
      agents: knownAgentNames(),
      poller: pduPollerStatus(),
      edges: edgePduStatus(),
      // v2.591: 엣지가 가져갔지만 새 수집 결과가 오지 않아 재인출 뒤 폐기한 '지금 수집' 요청(조용한 소실 금지).
      collectDrops: recentCollectDrops(),
      intervals: runtimeIntervals(),
      // v2.630(WEB2630-02 후속): 중앙이 지정한 키만 — 화면이 지정값과 엣지 상속값을 구분해 보인다.
      intervalsForEdge: intervalsForEdge(),
      intervalSpec: INTERVAL_SPEC,
      thresholds: th,
      // 133회차: 임계치 파일을 읽기 오류로 못 읽은 동안의 thresholds 는 기본값이다 — 임계치 창은 늘 전 키를 저장하므로 화면이 그 창의 저장을 잠근다(다시 읽힌 뒤에도).
      ...(thUnread ? { thresholdsLoadError: thUnread } : {}),
      thresholdSpec: THRESHOLD_SPEC,
      activeViolations: activeViolations(),
    });
  });

  api.post('/tools/pdu/thresholds', adminOnly, fullScopeOnly, (req, res) => {
    let next;
    try { next = saveThresholds(req.body || {}); } catch (e) {   // 78회차 F6: 읽기 오류 중에는 409(원본을 기본값으로 덮지 않는다)
      if (e?.status === 409) return res.status(409).json({ ok: false, code: e.code, reason: e.message });
      throw e;
    }
    logAudit({ user: req.user?.username, action: 'PDU 임계치 변경', target: JSON.stringify(next) });
    res.json({ ok: true, thresholds: next });
  });

  // v2.603 AUTHZ-2603-03: 예전에는 이 라우트가 `/tools/pdu/:id` **뒤**에 있어 도달 불가였다(:id 가 'db-stats' 를
  //   잡아 404 '수집된 데이터가 없습니다'). 정적 경로이므로 :id 앞에 둔다. 살리면서 DB 절대 경로(`file`)는
  //   admin 에게만 준다(scopeDbStatus 규약 — pdu/db.js dbStats 는 경로 키가 `path` 가 아니라 `file` 이라 여기서 뺀다).
  api.get('/tools/pdu/db-stats', toolsPerm, fullScopeOnly, async (req, res) => {
    const st = await dbStats();
    if (isAdminReq(req) || !st || typeof st !== 'object') return res.json({ ok: true, stats: st });
    const { file, ...rest } = st;
    void file;
    res.json({ ok: true, stats: scopeDbStatus(rest, req.user), pathHidden: true });
  });

  api.get('/tools/pdu/:id', toolsPerm, fullScopeOnly, (req, res) => {
    const s = allSnapshots().find((x) => x.id === req.params.id) || getLocalSnapshot(req.params.id);
    if (!s) return res.status(404).json({ ok: false, reason: '수집된 데이터가 없습니다.' });
    // v2.599(AUTHZ-2599-03): 단건 조회도 목록과 같은 기준(형제 경로가 우회로가 되지 않게).
    const admin = isAdminReq(req);
    const snapshot = { ...s, summary: summarize(s) };
    res.json({ ok: true, snapshot: admin ? snapshot : maskSnapAddress(snapshot), ...(admin ? {} : { addressHidden: true }) });
  });

  // ---- 시계열(별도 DB) ------------------------------------------------------
  // v2.769(점검 R4-D4-01): 조회 창 상한 = 화면의 가장 긴 범위(PduCharts RANGES '30일'). 예전에는 보존기간(기본 400일 = 9,600h)까지
  //   받아 hours=9600 한 번이 pdu_sample 전체를 훑었다. 화면 범위를 늘리면 이 값도 함께 늘릴 것(테스트가 웹 RANGES 와 대조).
  api.get('/tools/pdu/series/power', toolsPerm, fullScopeOnly, async (req, res) => {
    const ids = String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean);
    const r = await powerSeries(ids, {
      hours: Number(req.query.hours) || 24,
      points: Math.min(500, Number(req.query.points) || 120),
      from: req.query.from ? Number(req.query.from) : null,
      to: req.query.to ? Number(req.query.to) : null,
      maxHours: SERIES_MAX_HOURS,
    });
    res.json({ ok: true, ...r });
  });

  api.get('/tools/pdu/series/env', toolsPerm, fullScopeOnly, async (req, res) => {
    const ids = String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean);
    const r = await envSeries(ids, {
      hours: Number(req.query.hours) || 24,
      points: Math.min(500, Number(req.query.points) || 120),
      from: req.query.from ? Number(req.query.from) : null,
      to: req.query.to ? Number(req.query.to) : null,
      maxHours: SERIES_MAX_HOURS,
    });
    res.json({ ok: true, ...r });
  });

  // ---- 등록/수정/삭제 -------------------------------------------------------
  // ⚠ 정적 경로를 파라미터 경로보다 먼저 등록한다(/tools/pdu/csv 가 :id 로 잡히지 않게).
  api.get('/tools/pdu/csv/export', csvPerm, adminOnly, fullScopeOnly, (req, res) => {
    const withPw = String(req.query.passwords || '') === '1';
    /*
     * ⚠ **소유자 게이트를 조건부로 두지 말 것**(v2.535 감사에서 고친 것):
     * 예전 코드는 `if (withPw && !req.user?.isSettingsOwner)` 였다. 그런데 `req.user` 는
     * `isSettingsOwner` 를 **담지 않는다** — `auth/auth.js resolveTokenUser` 의 반환은
     * `{username, role, name, scope, mustEnrollOtp}` 뿐이고, `isSettingsOwner` 는
     * `routes/auth.js` 의 로그인·`/auth/me` **응답 필드로만** 계산된다. 그래서 그 조건은
     * 언제나 참이 되어 결과적으로 닫혀 있었다 — 즉 **우연히** 안전했다.
     * 누군가 성능을 이유로 그 필드를 미들웨어로 올리는 순간(그럴 만한 코드가 이미 있다)
     * 평문 자격증명 일괄 덤프가 소유자 검사 없이 나간다. v2.500 C-1('경로 문자열 비교로
     * 보안 게이트를 만들지 말 것')과 같은 유형 — **우연히 성립하는 게이트**다.
     * 이 저장소의 다른 14개 파일처럼 `requireSettingsOwner` 를 무조건 통과시킨다.
     */
    if (withPw) return requireSettingsOwner(req, res, () => sendCsv(req, res, true));
    return sendCsv(req, res, false);
  });
  function sendCsv(req, res, withPw) {
    const dcName = (id) => (listDatacenters().find((d) => d.id === id)?.name || id || '');
    const devices = withPw ? listDevicesWithSecrets() : listDevices();
    logAudit({ user: req.user?.username, action: 'PDU CSV 내보내기', target: `${devices.length}대`, detail: withPw ? '비밀번호 포함' : '비밀번호 제외' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pdu-devices.csv"');
    res.send(devicesToCsv(devices, dcName, { includePasswords: withPw }));
  }

  api.get('/tools/pdu/csv/sample', csvPerm, adminOnly, fullScopeOnly, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pdu-devices-sample.csv"');
    res.send(sampleCsv());
  });

  /** 결정(78 남긴 것 ③): CSV 행 필드 ← 저장 장비(비밀 없음). 수정 행의 빈 칸만 이것으로 채운다. */
  const PDU_CSV_FROM_SAVED = {
    name: (d) => d.name || d.host, username: (d) => d.username || '', sshPort: (d) => Number(d.sshPort) || 22,
    datacenterId: (d) => d.datacenterId || '', agent: (d) => d.agent || '', enabled: (d) => d.enabled !== false, note: (d) => d.note || '',
  };
  api.post('/tools/pdu/csv/import', csvPerm, adminOnly, fullScopeOnly, textFields('csv'), (req, res) => {
    const text = String(req.body?.csv || '');
    if (!text.trim()) return res.status(400).json({ ok: false, reason: 'CSV 내용이 비어 있습니다.' });
    const dcs = listDatacenters();
    const dcIdOf = (v) => {
      const s = String(v || '').trim();
      if (!s) return '';
      return (dcs.find((d) => d.id === s) || dcs.find((d) => (d.name || '').toLowerCase() === s.toLowerCase()))?.id || s;
    };
    // 결정(78 남긴 것 ①): 등록부를 읽기 오류로 못 읽었으면 행마다 같은 실패를 늘어놓지 않고 409 하나로 답한다(빈 목록과 대조하면 전부 '추가' 로 보인다).
    const refused = registryWriteRefusal();
    if (refused) return res.status(refused.status || 409).json(refused);
    const parsed = csvToDevices(text, dcIdOf);
    const existing = listDevices();
    const findPrev = (r) => existing.find((d) => d.host.toLowerCase() === r.host.toLowerCase());
    // 78회차 F5 → 결정(78 남긴 것 ③): 수정 행의 빈 칸(이름 · 계정 · 포트 · 법인 · agent · enabled · note)은 저장값 유지 — 검증 · 저장 전에 행을 저장값으로 채운다.
    //   기본값('apc' · 22 · 켬 · 빈 값)은 새 장비에만(pdu/csv.js `_blank`). 값을 지우려면 `-`.
    const rows = fillBlankFromSaved(parsed.rows, findPrev, PDU_CSV_FROM_SAVED);
    const { errors } = parsed;
    let added = 0, updated = 0;
    const failed = [...errors];
    const droppedSecrets = [];   // 78회차 F5: 접속처가 바뀌어 저장 비밀번호를 버린 행(조용히 버리지 않는다 — horizonAssign · veeam CSV 와 같은 규약)
    for (const r of rows) {
      // 멱등 키 = host. 있으면 그 id 로 수정, 없으면 신규.
      const prev = findPrev(r);
      const input = prev ? { ...r, id: prev.id } : r;
      const out = saveDevice(input);
      if (!out.ok) { failed.push(`${r._line}행(${r.host}): ${out.reason}`); continue; }
      if (prev) updated++; else added++;
      if (out.droppedSecrets?.length) droppedSecrets.push({ line: r._line, host: r.host, reason: '접속처(host · 계정 · SSH 포트)가 바뀌어 저장된 비밀번호를 폐기했습니다 — 비밀번호를 다시 입력하세요.' });
    }
    logAudit({ user: req.user?.username, action: 'PDU CSV 가져오기', target: `추가 ${added} · 수정 ${updated}`, detail: [failed.length ? `실패 ${failed.length}건` : '', droppedSecrets.length ? `비밀번호 폐기 ${droppedSecrets.length}건` : ''].filter(Boolean).join(' · ') });
    res.json({ ok: true, added, updated, failed, total: rows.length, ...(droppedSecrets.length ? { droppedSecrets } : {}) });
  });

  api.post('/tools/pdu/test', adminOnly, fullScopeOnly, textFields('host', 'name', 'username', 'sshPort'), async (req, res) => {   // 165회차: 옆 칸 계정 · SSH 포트도 deviceInputIssue 의 String() · Number() 를 지난다
    const b = req.body || {};
    const issue = deviceInputIssue(b);
    if (issue) return res.status(400).json({ ok: false, reason: issue });
    // 비밀번호를 안 보내면 저장된 값 사용(재입력 없이 재테스트) — vCenter/스토리지와 동일 규약.
    // 78회차 F1: host 만 보던 것을 저장 경로(saveDevice)와 **같은 판정**(host · 계정 · SSH 포트 — pduAccessMoved)으로 —
    //   스토리지(23회차 S-1) · SAN(v2.770 R5-E3-4) 의 형제 누락. 계정 · 포트만 바꿔 테스트하면 저장 비밀번호가 바뀐 계정 · 포트로 나갔다.
    let password = String(b.password ?? '');
    let moved = false;
    // 79회차 반증(재현): 판정은 같은 함수인데 **접속에 쓰는 값**이 달랐다 — 요청에 없는 칸(계정 · SSH 포트)을 판정은 '저장값 유지' 로 보고(accessMoved 규약)
    //   접속은 요청값(계정 없음 · 포트 22)으로 했다. 저장 포트 2222 인 장비를 포트 없이 테스트하면 저장 비밀번호가 22 번으로 나갔다.
    //   이제 수정 장비(b.id)는 저장 경로(normalize)와 같은 규칙으로 실제 접속값을 먼저 정하고 그 값으로 판정 · 접속한다.
    let target = { host: b.host, username: b.username, sshPort: Number(b.sshPort) || 22 };
    if (b.id) {
      const saved = getDeviceWithSecret(b.id);
      if (saved) {
        target = { host: String(b.host ?? saved.host ?? '').trim(), username: String(b.username ?? saved.username ?? '').trim(), sshPort: Number(b.sshPort ?? saved.sshPort ?? 22) || 22 };
        if (!password) { moved = pduAccessMoved(saved, target); if (!moved) password = saved.password || ''; }
      }
    }
    if (!password) {
      return res.status(400).json({ ok: false, reason: moved
        ? '접속처(host · 계정 · SSH 포트)를 바꿨으므로 비밀번호를 다시 입력해야 테스트할 수 있습니다(저장된 비밀번호는 바뀐 접속처로 보내지 않습니다).'
        : '비밀번호가 필요합니다.' });
    }
    const device = { ...b, ...target, password, id: b.id || `test-${Date.now()}` };
    logAudit({ user: req.user?.username, action: 'PDU 연결 테스트', target: `${b.name || ''}(${b.host})` });
    const r = await testDeviceConnection(device, { timeoutMs: 60_000 });
    res.json(r);
  });

  api.post('/tools/pdu/intervals', adminOnly, fullScopeOnly, (req, res) => {
    let next;
    try { next = saveIntervals(req.body || {}); } catch (e) {   // 78회차 F6: 읽기 오류 중에는 409
      if (e?.status === 409) return res.status(409).json({ ok: false, code: e.code, reason: e.message });
      throw e;
    }
    logAudit({ user: req.user?.username, action: 'PDU 수집 주기 변경', target: JSON.stringify(next) });
    res.json({ ok: true, intervals: runtimeIntervals(), saved: next, forEdge: intervalsForEdge() });
  });

  // v3.111 A1 · A2: 등록부 레코드의 전 값(못 읽으면 null — 그때는 전 값 없이 후 값만)
  const devRecOf = (id) => { if (!id) return null; try { return listDevices().find((d) => d.id === String(id)) || null; } catch { return null; } };
  api.post('/tools/pdu/devices', adminOnly, fullScopeOnly, textFields('host', 'name', 'username', 'sshPort'), (req, res) => {   // 165회차(163 반증 — 재현): 계정이 객체면 여전히 500 이었다
    const prevDev = devRecOf((req.body || {}).id);
    const r = saveDevice(req.body || {});
    if (r.ok) logAudit({ user: req.user?.username, action: 'PDU 등록/수정', target: `${r.device.name}(${r.device.host})`, detail: r.device.agent ? `엣지 ${r.device.agent}` : '중앙 직접', ...withSecretChanges(auditChangeFields(prevDev, r.device), req.body, ['password'], r.droppedSecrets || r.device?.droppedSecrets) });
    res.status(r.ok ? 200 : (r.status || 400)).json(r);   // 결정(78 남긴 것 ①): 등록부 읽기 오류는 409
  });

  api.delete('/tools/pdu/devices/:id', adminOnly, fullScopeOnly, (req, res) => {
    const prevDev = devRecOf(req.params.id);
    const r = deleteDevice(req.params.id);
    if (r.ok) logAudit({ user: req.user?.username, action: 'PDU 삭제', target: req.params.id, ...(prevDev ? auditChangeFields(prevDev, null) : {}) });
    res.status(r.ok ? 200 : (r.status || 404)).json(r);   // 결정(78 남긴 것 ①): 등록부 읽기 오류는 409
  });

  /**
   * 지금 수집 — 중앙 직접 수집 장비는 즉시, 엣지 위임 장비는 **재수집 요청 등록**
   * (중앙은 엣지에 명령을 밀어넣을 수 없어, 엣지가 다음 config pull 때 가져가 즉시 수집·push).
   */
  api.post('/tools/pdu/devices/:id/collect', adminOnly, fullScopeOnly, async (req, res) => {
    const dev = listDevices().find((d) => d.id === req.params.id);
    if (!dev) return res.status(404).json({ ok: false, reason: '없는 장비입니다.' });
    if ((dev.agent || '').trim()) {
      // v2.720(감사 R1-06): 데모 계정은 엣지 위임 장비에도 데모(mock-) 장비만 — 사람이 등록한 위임 장비에 재수집을 걸면 엣지가
      //   다음 설정 pull 때 실제로 로그인한다(아래 중앙 분기의 demoOnly 보다 이 분기가 먼저라 빠져 있었다).
      if (isDemoGuest(req.user) && !isDemoPduId(dev.id)) return res.status(403).json({ ok: false, error: 'forbidden', demoGuest: true, skipped: true, reason: DEMO_ONLY_REASON });
      const dup = hasPendingRequest(dev.id);
      requestCollect(dev.id, dev.agent);
      logAudit({ user: req.user?.username, action: 'PDU 재수집 요청(엣지)', target: `${dev.name}(${dev.id})`, detail: `엣지 ${dev.agent}` });
      return res.status(202).json({
        ok: true, requested: true,
        reason: `${dup ? '이미 재수집 요청이 대기 중입니다' : '재수집 요청 등록'} — 엣지 '${dev.agent}' 의 다음 설정 pull 때 즉시 수집하고 바로 push 합니다.`,
      });
    }
    const r = await collectDeviceNow(dev.id, { demoOnly: isDemoGuest(req.user) }); // v2.719(감사 R1-06): 데모 계정은 데모 장비만
    logAudit({ user: req.user?.username, action: 'PDU 즉시 수집', target: dev.id });
    res.status(r.ok ? 200 : 502).json(r);
  });

  api.post('/tools/pdu/collect-all', adminOnly, fullScopeOnly, async (req, res) => {
    const r = await pollOnce({ manual: true, demoOnly: isDemoGuest(req.user) }); // v2.719(R1-06) 데모 계정은 데모 장비만 · v2.590: 수동 실행은 인증 실패 정지 장비도 1회 시도한다
    logAudit({ user: req.user?.username, action: 'PDU 전체 수집', target: `${r.devices ?? 0}대` });
    res.json(r);
  });

}
