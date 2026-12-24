// 베어메탈 스토리지(v2.340, 사용자 요구) — 서버 SSH(df)로 로컬 디스크 마운트 용량을 주기 수집해
// 서버/그룹/전체 합산(총·사용·가용)을 보여준다. 전부 adminOnly(SSH 자격증명·호스트 구성).
import { requireRole, getUser } from '../../auth/auth.js';
import { config } from '../../config.js';
import { logAudit } from '../../audit.js';
import { listBmServers, listBmServersRaw, saveBmServer, removeBmServer, getBmSettings, saveBmSettings, bmServerInputIssue, bmServerRoomIssue, registryWriteRefusal, registryLoadError, bmVaultOn, bmVaultWriteRefusal, registryFileFailure, MAX_BM_SERVERS, inheritActive, hasOwnCred } from '../../bmstor/registry.js';
import { registryMark } from '../settingsUnreadMark.js';   // 128회차: 등록부를 못 읽은 동안의 빈 목록은 '등록 없음' 이 아니다
import { KeyvaultError } from '../../keyvault/own.js';
import { accessOf, splitUse } from '../../bmusage/onboard/refs.js';
import { getBmLatest, bmCollectNow, bmPollerStatus } from '../../bmstor/poller.js';
import { isDemoGuest, isAdminDetailUser } from '../../auth/demoGuest.js'; // v2.720(감사 R1-03) · 보안 잔여 11-27 L7(데모 판본)
import { aggregate } from '../../bmstor/agg.js';
import { bmServersToCsv, sampleCsv as bmSampleCsv, parseBmServersCsv, analyzeBmServersImport } from '../../bmstor/csv.js';
import { listCollectors, findCollectorByName } from '../../collector/registry.js';
import { bmHistoryStatus } from '../../bmstor/historySampler.js';
import { bmHistoryRange, bmHistoryDbStatus } from '../../bmstor/historyDb.js';
import { historyPeriodOf, seriesFromRows, HISTORY_PERIODS } from '../../bmstor/history.js';
import { requireSettingsOwner, fullScopeOnlyWith } from '../admin/shared.js';
import { requirePerm as requireCsvPerm } from '../../auth/auth.js';
import { isAdminReq, maskDeviceAddress, scrubHosts } from '../../auth/addressMask.js';
// ── v2.915 SAN 비교 · 장비별 디스크 성능 차트(설계 docs/design/bm-san-compare §4) ──
import { numOrNull } from '../../util/numOrNull.js';
import { listDatacenters, datacenterOfVcenter } from '../../datacenter/store.js';
import { listDevices as listStorageDevices } from '../../storage/registry.js';
import { localSnapshots as storageLocalSnaps } from '../../storage/store.js';
import { edgeStorageSnapshots } from '../../central/storageEdge.js';
import { listDevices as listSanSwitches } from '../../sanswitch/registry.js';
import { storageSeriesMulti, arraySerialOf, endpointKind, available as perfDbAvailable, rangeOf as sanRangeOf, latestSampleTs } from '../../sanswitch/perfDb.js';
import { loadPerfSettings } from '../../sanswitch/perfSettings.js';
import { sumArrayTraffic } from '../../sanswitch/trafficTotal.js';
import { demoOn, isMockMode } from '../../mock/demo/flags.js';
import { isDemoId, demoBmIoSeries, demoBmIoMetrics } from '../../mock/demo/storage.js';
// v2.962 비교 세트(SAN A ↔ SAN B · 법인 SAN ↔ 베어메탈 …) — 조립은 bmstor/compareSet.js(순수), 어레이 측 표본은 SAN 스토리지 성능과 같은 코어.
import { parseSetIds, gridMs, bmMetricsFromRaw, bmMetricsFromRollup, combineBm, switchTput, feMetrics, finishMetric, METRIC_KEYS } from '../../bmstor/compareSet.js';
import { capacityIndexFor } from '../../sanswitch/storagePerfCore.js';
import { feEligibility, feWindowKind } from '../../sanswitch/arraySideLoad.js';
import { unitsForArray } from '../../sanswitch/arraySide.js';
import { nodeLoadQuery, nodeUnitsOf } from '../../storage/db.js';
import { datacenterOfBmServer, parseDcQuery, NONE_DC } from '../../bmstor/corp.js';
import { parseTypes, latestSnapshotMap, sanArrayRows, attachThroughput, compareSummary, datacenterChips, stripHost, norm as normSerial, BLOCK_ARRAY_TYPES } from '../../bmstor/compare.js';
import { RANGES, rangeKeyOf, bucketsOf, sourceFor, seriesFromRaw, seriesFromRollup, sumSeries, summarize, parseSeriesIds, metricOf, sanAllPeakRaw } from '../../bmstor/ioSeries.js';
import { ioRawRows, ioRollupRows, ioMeasuredServerIds, ioRank, bmIoDbStatus, ioRetention } from '../../bmstor/ioDb.js';
import { textFields } from '../../util/coercionTrap.js';   // 163회차: 본문 값이 객체 · 배열이면 String()/Number()/.trim() 이 던져 500 이었다 — 400

/**
 * 보안 잔여 11-27 L7: 이 도구는 adminOnly(operator 판본이 없다)라 mock 모드 데모 계정(요청 문맥 role admin)에는 **데모(mock-) 서버만** 싣는다 —
 *   예전에는 사람이 등록한 서버의 이름(카나리 실측)과 서버 절대 경로(DB 위치)가 나갔다. 판정이 던지면 데모 아님(제외).
 *   현황 · SAN 비교 · I/O 시계열 · 비교 세트가 이 목록 하나로 서버를 고르므로(서버 id 로 고르는 계열도 이 목록에 없는 id 는 '모르는 서버') 여기서 건다.
 */
const bmDemoView = (req) => !!req && isDemoGuest(req.user);
const keepDemoBm = (id) => { try { return isDemoId(id); } catch { return false; } };
/** 등록 서버 + 법인(corp.datacenterOfBmServer — 폼 값 → 엣지의 법인 → ''). 비밀은 이미 가려져 있다(listBmServers). 엣지 조회는 등록부 코어 하나(findCollectorByName). */
function serversWithCorp(req = null) {
  const findCollector = (q) => { const c = findCollectorByName(q); return c ? { vcenterId: c.vcenterId } : null; };   // vcenterId 만 — 토큰은 꺼내지 않는다
  const list = bmDemoView(req) ? listBmServers().filter((s) => keepDemoBm(s?.id)) : listBmServers();
  return list.map((s) => ({ ...s, ...datacenterOfBmServer(s, { findCollector, datacenterOfVcenter }) }));
}
/** 보안 잔여 11-27 L7: DB 상태의 서버 절대 경로는 관리자 상세(데모 계정 제외)에게만 — v2.743 scopeDbStatus 와 같은 판정(오류 문구 속 경로도). */
function dbStatusView(db, req) {
  if (!db || typeof db !== 'object' || isAdminDetailUser(req?.user)) return db;
  const { path: p, ...rest } = db;
  return { ...rest, ...(rest.error && p ? { error: String(rest.error).split(String(p)).join('(경로 가림)') } : {}), pathHidden: true };
}
function dcNameFn() {
  try { const m = new Map(listDatacenters().map((d) => [String(d.id), d.name || d.id])); return (id) => m.get(String(id)) || String(id || '') || '(법인 미지정)'; }
  catch { return (id) => String(id || '') || '(법인 미지정)'; }
}
/** SAN 집계의 버킷(값이 있는 것만 · 희소) → 우리 격자. 같은 bucketMs 라 인덱스로 맞춘다. */
function regrid(aggBuckets, values, buckets, bucketMs, mode = 'avg') {
  // v2.962: SAN 집계 칸이 우리 격자보다 촘촘하면(격자를 표본 간격으로 넓힌 경우) 한 칸에 여러 값이 들어온다 — **합하지 않고** 평균(avg) · 최댓값(max).
  //   v2.956 은 두 격자가 같아서 합 = 한 값이었다. 격자가 달라진 지금 합으로 두면 값이 칸 수만큼 부풀었다.
  const out = new Array(buckets.length).fill(null);
  if (!Array.isArray(aggBuckets) || !Array.isArray(values) || !buckets.length) return out;
  const b0 = buckets[0]; const cnt = new Array(buckets.length).fill(0);
  for (let i = 0; i < aggBuckets.length; i++) {
    const j = Math.floor((Number(aggBuckets[i]) - b0) / bucketMs);
    if (j < 0 || j >= out.length || values[i] == null) continue;
    const v = Number(values[i]);
    if (mode === 'max') out[j] = out[j] == null ? v : Math.max(out[j], v);
    else { out[j] = (out[j] ?? 0) + v; cnt[j] += 1; }
  }
  if (mode !== 'max') for (let j = 0; j < out.length; j++) if (cnt[j] > 1) out[j] /= cnt[j];
  return out;
}
// v2.643: CSV·텍스트 가져오기/내보내기는 관리자 이상 + 'data.csv' 권한(super_admin 항상, admin 은 권한 설정에서 끌 수 있다).
const csvPerm = requireCsvPerm('data.csv');

const adminOnly = requireRole('admin');
// v2.612 AUTHZ2612-06: 베어메탈 서버는 법인 축이 없다(엣지만) — 범위 제한 admin 도 403(스토리지 모니터링과 같은 기준).
const fullScopeOnly = fullScopeOnlyWith('베어메탈 스토리지는 vCenter 범위 밖이라 전체 범위(vCenter 제한 없는) 계정만 쓸 수 있습니다.');

/** 키볼트 단계 1 — 이 저장이 서버 비밀번호를 넣거나 바꾸는가(빈 값 · 가림 표시는 ‘그대로 둠’ — registry.applyServerInput 과 같은 규칙). */
const bmSetsPassword = (b) => b.password !== undefined && b.password !== null && String(b.password) !== '' && b.password !== '********';
const KEYVAULT_OWNER_ONLY = '서버 비밀번호는 키볼트에 저장됩니다 — 넣거나 바꾸는 저장은 설정 소유자(전체 범위)가 본인 OTP 로만 할 수 있습니다. 비밀번호 칸을 비우고 저장하거나 소유자에게 맡기세요.';
/** 이 서버만의 비밀번호(등록부 splits) — 편집 창이 그것을 바꾸겠다고 밝힌 저장(본문 passwordFor: 'split')만 줄에 쓴다. 밝히지 않은 비밀번호(옛 화면 · CSV)는 서버 칸에만 남으므로 말해 준다. */
const SPLIT_KEPT = '넣은 비밀번호는 서버 칸에만 저장했습니다 — 이 서버에는 이 서버만의 비밀번호가 따로 있고 그 비밀번호는 바꾸지 않았습니다. 바꾸려면 화면을 새로 고친 뒤 서버 편집 창에서 넣으세요.';
const SPLIT_REMOVED = '이 서버만의 비밀번호도 함께 지웠습니다 — 같은 서버를 다시 등록하면 수집을 켜기 전에 그 비밀번호를 넣거나 비밀번호 일괄 변경의 재검증을 먼저 하세요(공통 비밀번호로 접속하면 거부될 수 있습니다).';
const splitKeptCsvNote = (n, done) => `이 서버만의 비밀번호로 접속하는 서버 ${n}대 — 파일의 비밀번호는 서버 칸에만 저장${done ? '했고' : '하고'} 접속에는 쓰지 않습니다. 바꾸려면 서버 편집 창에서 넣으세요.`;
/** 물려받는 서버에 비밀번호를 넣으면 그 서버 자신의 자격이 되어 물려받기 승인이 지워진다(registry.hasOwnCred) — 편집 창은 저장하기 전에 말하는데 CSV 는 말하지 않았다. lines — 그 가운데 이 서버만의 비밀번호로 접속하던 대수(줄은 남지만 쓰이지 않는다). */
const inheritLostCsvNote = (n, lines, done) => `위 단계에서 물려받${done ? '던' : '는'} 서버 ${n}대 — 파일의 비밀번호를 ${done ? '넣어 이제' : '넣으면'} 물려받지 않고 서버에 적은 계정과 그 비밀번호로 접속합니다.${lines ? ` 그 가운데 ${lines}대가 쓰던 이 서버만의 비밀번호는 지우지 않지만 접속에는 쓰지 않습니다.` : ''} 다시 물려받게 하려면 설정 › 보안 › 서버 접속의 ‘물려받기로 되돌리기’ 를 쓰세요.`;
/** 이 서버만의 비밀번호가 **다른 공통 계정**에 묶여 있고 로그인 이름이 이 계정과 같은가 — 이 계정으로 바꾸면 그 비밀번호는 잠들고 이 계정의 공통 비밀번호가 나가 거부될 수 있다. 말하는 데만 쓴다(옮기는 것은 정상 작업이다). 판정은 refs.splitOfOther · 키로 붙으면 아니다(placement.effectiveKeyOf). */
const splitOtherOf = async () => {
  const [REFS, KS, PL] = await Promise.all(['refs', 'keyStore', 'placement'].map((m) => import(`../../bmusage/onboard/${m}.js`)));
  return (s, accId, osAuth = s?.osAuth) => !!s?.split && REFS.splitOfOther(s, KS.accountById(accId)) && !PL.effectiveKeyOf({ key: '', cred: accId, osAuth: osAuth === 'password' ? 'password' : '' }, { keyById: KS.keyById, accountById: KS.accountById });
};
const SPLIT_OTHER = '이 서버에는 다른 공통 계정에 묶인 이 서버만의 비밀번호가 있습니다 — 고른 공통 계정의 비밀번호로는 붙지 못할 수 있습니다. 서버의 비밀번호를 고른 계정의 것으로 맞춘 것이 아니면 원래 공통 계정으로 되돌리세요.';
const usesSplit = (s) => !!s?.split && splitUse(s) === 'used';
/** 본인 OTP 로 확인해야 하는데 코드를 보내지 않았는가 — 검증을 부르지 않는다(빈 코드도 실패로 세어 다섯 번이면 잠겼다 — 재현). 화면은 needOtp 를 받으면 칸을 연다. 인증이 꺼진 설치 · OTP 를 등록하지 않은 소유자는 reauth 가 판정한다. */
const otpAsked = (req) => config.auth.enabled && !!getUser(req.user?.username || '')?.totpEnabled;
const otpBlank = (req) => otpAsked(req) && !String(req.body?.otp ?? '').trim();
/** 키볼트가 저장을 거절했거나 등록부 파일을 못 쓴 오류 → 응답(그 밖의 오류는 null — 예전 처리 그대로). 문구에 값이 없다. 파일 오류는 까닭 없는 500 이었다(재현 — 디스크 가득). */
const vaultFailure = (e) => {
  if (e instanceof KeyvaultError) return { status: e.status, body: { ok: false, code: e.code, reason: e.message } };
  if (['SECRETS_POLICY_UNAVAILABLE', 'SECRETS_KEY_MISSING'].includes(e?.code)) return { status: 503, body: { ok: false, code: e.code, reason: String(e.message).slice(0, 1400) } };   // 암호화 쪽 — 문구는 고정 글자뿐이다(secretVault.js)
  const f = registryFileFailure(e); return f ? { status: f.status, body: { ok: false, code: f.code, reason: f.reason } } : null;
};

/**
 * 7b: 요청이 키 · 공통 계정 참조를 **새로 묶는지**(새 항목 · 주소 변경 · 다른 참조) 판정하고 참조를 확인한다(존재 · 퇴역 · 종류).
 * @returns {Promise<{binds:boolean}|{error:string, code:string, status?:number}>}
 */
export async function bmBindCheck(body = {}) {
  const KS = await import('../../bmusage/onboard/keyStore.js');
  const { bindOfWrite } = await import('../../bmusage/onboard/bindRule.js');
  const ex = body.id ? listBmServersRaw().find((x) => x.id === body.id) || null : null;
  for (const [f, kind] of [['keyRef', 'key'], ['credRef', 'acc']]) {
    if (body[f] === undefined) continue;
    const v = String(body[f] || '').trim();
    if (!v) continue;   // 떼기 — 확인할 참조가 없다
    if (kind === 'key') { const k = KS.keyById(v); if (!k) return { error: 'SSH 키가 키 저장소에 없습니다.', code: 'key-missing' }; if (k.status === 'retired') return { error: '회전으로 퇴역한 키는 고를 수 없습니다.', code: 'key-retired' }; }
    else { const a = KS.accountById(v); if (!a) return { error: '공통 계정이 없습니다.', code: 'account-missing' }; if (a.kind !== 'os') return { error: 'OS 공통 계정만 고를 수 있습니다.', code: 'account-kind' }; }
  }
  // 7b r3(R-N1): 묶음 판정은 등록부 choke point 와 **같은 함수 · 같은 입력**(bindRule.bindOfWrite) — 두 벌을 두지 않는다.
  const bind = bindOfWrite(ex, body);
  const pi = await bmPlacementIssue(body, ex, bind);
  if (pi) return pi;
  return { binds: bind.binds };
}

/**
 * 저장 뒤 인증(효력 키 · 공통 계정)을 이 서버에 써도 되는가 — bmBindCheck(저장)와 키 · 계정 고르기 목록(GET auth-choices — 6회차 B4)이 **같은 함수**를 쓴다.
 *   4회차 점검 D1: 저장 뒤 효력 키(bind.key · bind.cred = 등록부가 저장할 참조)가 이 서버의 폴더(법인 · 서버) 밖이면 **쓰기 전에 거절**한다 —
 *   저장하면 수집이 매 주기 key-folder 로 접속하지 않는다(B-4). 판정은 placement.keyWriteIssue(= keyPlacementIssue · 온보딩 분석 · 회전과 같은 함수).
 *   법인 · 이름은 등록부 저장 규칙 그대로(applyServerInput: vcenterId 는 주면 그 값 · 안 주면 기존 · name 은 빈 값이면 주소). 키 · 법인 · 이름이 그대로면 판정하지 않는다.
 *   허용 기능 제한은 여기서 막지 않는다(이 화면은 스토리지 전용 키를 일부러 고를 수 있다 — 수집 건강 · 서버 상세가 key-feature 를 말한다).
 *   6회차 A2: 공통 계정의 법인 ≠ 서버 법인(둘 다 있을 때)도 거절한다 — 온보딩 분석 cred-other-corp · 계정 저장(refs.accountUseIssue)과 같은 함수(placement.accountCorpOk).
 *   계정 · 법인이 그대로인(이미 어긋나 있던) 저장은 판정하지 않는다.
 * @returns {Promise<null | {error:string, code:string, status:number}>}
 */
export async function bmPlacementIssue(body = {}, ex = null, bind = null) {
  const KS = await import('../../bmusage/onboard/keyStore.js');
  const { bindOfWrite, entryTokens } = await import('../../bmusage/onboard/bindRule.js');
  const PL = await import('../../bmusage/onboard/placement.js');
  const b = bind || bindOfWrite(ex, body);
  const look = { keyById: KS.keyById, accountById: KS.accountById };
  const osAuthAfter = body.osAuth !== undefined ? (body.osAuth === 'password' ? 'password' : '') : (ex?.osAuth === 'password' ? 'password' : '');
  const after = PL.effectiveKeyOf({ key: b.key, cred: b.cred, osAuth: osAuthAfter }, look);
  const before = ex ? { keyId: PL.effectiveKeyOf(entryTokens(ex), look)?.id || '', vcenterId: ex.vcenterId, name: ex.name } : null;
  const server = { vcenterId: body.vcenterId !== undefined ? String(body.vcenterId || '').trim().slice(0, 128) : String(ex?.vcenterId || ''), name: String(body.name || '').trim() || String(body.host || '').trim() };
  if (PL.keyWriteIssue(after, server, before).folder) {
    // 4회차 재확인 I1: 이 화면의 '법인' 칸은 데이터센터라 vcenterId 를 보내지 못한다 — 법인(vCenter) 귀속이 없는 서버에는 어느 법인 폴더 키도 맞지 않으니
    //   '이 법인 폴더 키를 고르세요' 대신 갈 길(전역 키 · 서버 등록에서 법인 지정)을 말한다. 키 이름 · 폴더는 싣지 않는다(존재 은닉).
    if (!server.vcenterId) return { error: '이 서버에는 법인(vCenter) 귀속이 없어 법인 · 서버 폴더에 있는 SSH 키(직접 고른 키 또는 공통 계정의 기본 키)를 쓸 수 없습니다 — 전역 키를 고르거나, 서버 등록(CSV)에서 법인을 지정한 뒤 고르세요.', code: 'key-folder', status: 409 };
    return { error: 'SSH 키(직접 고른 키 또는 공통 계정의 기본 키)가 다른 법인 · 다른 서버의 폴더에 있어 이 서버에는 쓸 수 없습니다 — 이 서버 법인(또는 이 서버)의 폴더에 있는 키를 고르세요(설정 › 보안 › 서버 접속(SSH · Windows)).', code: 'key-folder', status: 409 };
  }
  const acc = b.cred ? KS.accountById(b.cred) : null;
  const unchanged = !!ex && String(ex.credRef || '') === b.cred && String(ex.vcenterId || '') === server.vcenterId;
  if (acc && !unchanged && !PL.accountCorpOk(acc.corp, server.vcenterId)) return { error: '다른 법인의 공통 계정입니다 — 이 서버 법인의 공통 계정을 고르세요(전 법인 공용 계정은 어느 법인에나 쓸 수 있습니다).', code: 'cred-other-corp', status: 409 };
  return null;
}

export function registerBmStorage(api) {
  // 현황 — 서버 목록(비밀 redact) + 최신 수집을 합산(서버/그룹/전체)해 반환. 엣지 콤보용 목록 포함.
  api.get('/tools/bm-storage', adminOnly, fullScopeOnly, (req, res) => {
    const servers = serversWithCorp(req);   // v2.915: 법인(폼 값 · 엣지 추정)도 함께 · 보안 잔여 11-27 L7: 데모 계정은 데모 서버만
    const { total, groups, perServer } = aggregate(servers, getBmLatest());
    // v2.743 AUTHZ-01: 관리 주소·SSH 계정은 관리자 상세(데모 계정 제외)에게만 — 형제 스토리지·SAN 목록과 같은 maskDeviceAddress.
    //   오류 문구 속 주소도 같은 목록으로 가린다(v2.599 '형제 경로가 우회로' 규약). 가린 사실은 addressHidden.
    const full = isAdminReq(req);
    const access = new Map(listBmServersRaw().map((s) => [String(s.id), accessOf(s, 'bm-storage')]));   // 지금 붙을 수 있는가 — 구분 전체 계정까지 본 판정(계정 이름은 관리자 상세에게만)
    const hosts = full ? [] : servers.map((x) => x?.host).filter(Boolean);
    const rows = full ? perServer : perServer.map((r) => ({ ...maskDeviceAddress(r), error: r.error ? scrubHosts(r.error, hosts) : r.error }));
    res.json({
      ok: true, total, groups, servers: rows,
      config: (full ? servers : servers.map(maskDeviceAddress)).map((s) => { const a = access.get(String(s.id)); return a ? { ...s, access: full ? a : { code: a.code, source: a.source } } : s; }), // 편집 폼용 원본(마운트 목록 포함, 비밀번호는 hasPassword 만)
      ...(full ? {} : { addressHidden: true }),
      settings: getBmSettings(), status: bmPollerStatus(),
      keyvault: bmVaultOn(),   // 화면: 비밀번호를 넣는 저장에 OTP 칸을 열고 ‘비밀번호 포함’ 내려받기를 감춘다
      agents: listCollectors().map((c) => c.id), // 위임 가능한 엣지(수집 서버) 이름 목록
      datacenters: (() => { try { return listDatacenters().map((d) => ({ id: d.id, name: d.name || d.id })); } catch { return []; } })(),   // v2.915: 폼 '법인' 선택
      ...registryMark(registryLoadError()),   // 128회차: 못 읽은 동안의 서버 목록 · 수집 주기는 저장된 값이 아니다
    });
  });

  /*
   * ── v2.915 SAN 비교(설계 docs/design/bm-san-compare §4.2 · §4.4) ──
   * 베어메탈(그룹 · 전체 · 서버) 용량 사용률 + 디스크 I/O 표본 ↔ SAN 어레이(VMAX · PowerMax 기본) 용량 사용률 + 포트 전송 속도.
   * 게이트는 현황과 같다. 응답에 **관리 주소를 싣지 않는다**(stripHost — 가림 분기 자체가 없다).
   * 무거운 것은 storageSeriesMulti 뿐이고 자체 기억(TTL = 수집 주기)이 있다 — 화면은 마운트 1회 + 버튼 + '지금 측정' 뒤 1회만 부른다.
   */
  api.get('/tools/bm-storage/compare', adminOnly, fullScopeOnly, async (req, res) => {
    const hours = Math.max(1, Math.min(24 * 7, Math.round(numOrNull(req.query.hours) ?? 1)));
    const types = parseTypes(req.query.types);
    const dcSet = parseDcQuery(req.query.datacenterId);
    const dcName = dcNameFn();
    const serversAll = serversWithCorp(req);
    const servers = dcSet ? serversAll.filter((s) => dcSet.has(String(s.datacenterId || ''))) : serversAll;
    const latest = getBmLatest();
    const bmAgg = aggregate(servers, latest);
    const bmAll = dcSet ? aggregate(serversAll, latest) : bmAgg;   // 법인 칩 개수는 필터 전 전체로
    // SAN — 등록 어레이(종류 · 활성) × 최신 스냅샷(중앙 · 엣지 중 늦은 것)
    const typeSet = new Set(types);
    let stAll = []; try { stAll = listStorageDevices().filter((d) => d.enabled !== false && typeSet.has(String(d.type || ''))); } catch { stAll = []; }
    let snapMap = new Map(); try { snapMap = latestSnapshotMap([storageLocalSnaps(), edgeStorageSnapshots()]); } catch { snapMap = new Map(); }
    const rowsAll = sanArrayRows(stAll, snapMap);
    const rows = dcSet ? rowsAll.filter((r) => dcSet.has(r.datacenterId)) : rowsAll;
    let switches = []; try { switches = listSanSwitches().filter((d) => d.enabled !== false && (!dcSet || dcSet.has(String(d.datacenterId || '')))); } catch { switches = []; }
    const perfSettings = loadPerfSettings();
    const perfEnabled = demoOn(perfSettings.enabled);
    let perfAvailable = false; let agg = null; let perfError = '';
    if (perfEnabled && switches.length) {
      try { perfAvailable = await perfDbAvailable(); } catch { perfAvailable = false; }
      if (perfAvailable) {
        try { agg = await storageSeriesMulti(switches.map((d) => d.id), { hours, groupOf: new Map(switches.map((d) => [String(d.id), String(d.datacenterId || '')])) }); }
        catch (e) { perfError = String(e?.message || e).slice(0, 200); agg = null; }
      }
    }
    const sanRows = attachThroughput(rows, agg, { perfEnabled, perfAvailable: perfAvailable && !!agg, switches: switches.length, split: true })
      .map((r) => ({ ...r, datacenterName: r.datacenterId ? dcName(r.datacenterId) : '(법인 미지정)' }));
    let lastSampleAt = null;
    if (switches.length) { try { const m = await latestSampleTs(switches.map((d) => d.id)); for (const v of m.values()) { const t = numOrNull(v); if (t != null && (lastSampleAt == null || t > lastSampleAt)) lastSampleAt = t; } } catch { lastSampleAt = null; } }
    const chips = datacenterChips({ servers: bmAll.perServer, sanRows: rowsAll, dcNameOf: dcName }).map((c) => ({ ...c, id: c.id || NONE_DC }));
    // 종류 칩 개수(필터 전 · 블록 어레이 전 종류 — 화면이 고르지 않은 종류의 대수도 보이게)
    const sanTypeCounts = {};
    try { for (const d of listStorageDevices()) { if (d.enabled === false) continue; const t = String(d.type || ''); if (BLOCK_ARRAY_TYPES.includes(t)) sanTypeCounts[t] = (sanTypeCounts[t] || 0) + 1; } } catch { /* 등록부 못 읽음 — 빈 개수 */ }
    // 법인을 골랐을 때 그룹 전체 대수('서울 2/3대' 의 분모)
    const groupTotals = dcSet ? Object.fromEntries(bmAll.groups.map((g) => [g.name, g.servers])) : null;
    res.json({
      ok: true, hours, types, datacenterIds: dcSet ? [...dcSet].map((x) => x || NONE_DC) : [], datacenters: chips, sanTypeCounts, groupTotals,
      bm: {
        total: bmAgg.total, groups: bmAgg.groups,
        servers: bmAgg.perServer.map((r) => ({ ...stripHost(r), datacenterName: r.datacenterId ? dcName(r.datacenterId) : '(법인 미지정)' })),
        status: bmPollerStatus(), settings: getBmSettings(),
      },
      san: {
        arrays: sanRows, perfEnabled, perfAvailable: perfAvailable && !!agg, perfError, switches: switches.length,
        perfIntervalMs: numOrNull(perfSettings.intervalMs), lastSampleAt, bucketMs: agg?.bucketMs ?? null,
      },
      summary: compareSummary({ bmTotal: bmAgg.total, sanRows }),
      io: dbStatusView(await bmIoDbStatus(), req),
    });
  });

  /*
   * ── v2.915 장비별 디스크 성능 시계열(설계 §4.6) ──
   * ids = bm:<id> · san:<시리얼> · bm:all · san:all (최대 10). 격자는 SAN 포트 사용량과 같다(sanRangeOf — 15분 · 1시간 정배수).
   * 베어메탈: 1시간 = 원시 표(점 = 수집 주기) · 24시간 = 15분 표 · 7일 · 30일 = 1시간 표. 평균 = 디스크별 카운터 차분 평균, 피크 = 2초 표본과 구간 평균 중 큰 값(하한 — v2.971).
   * SAN: storageSeriesMulti 의 sum(평균) · peak(표본 최댓값) 을 어레이 시리얼로 고른다. rank=1 이면 막대 비교용 전 장비 순위도 싣는다.
   */
  api.get('/tools/bm-storage/io/series', adminOnly, fullScopeOnly, async (req, res) => {
    const range = rangeKeyOf(req.query.range);
    const metric = metricOf(req.query.metric);
    const ids = parseSeriesIds(req.query.ids, { maxIds: 10 });
    const dcSet = parseDcQuery(req.query.datacenterId);
    const types = parseTypes(req.query.types);
    const wantRank = String(req.query.rank || '') === '1';
    const now = Date.now();
    const toQ = numOrNull(req.query.to);
    const until = toQ != null && toQ > 0 && toQ <= now ? Math.round(toQ) : now;
    const since = until - RANGES[range].hours * 3600e3;
    const settings = getBmSettings();
    const bmSampleMs = Math.max(60_000, settings.intervalMinutes * 60_000);
    // v2.962(결함 수정): 격자가 수집 주기보다 촘촘하면 10칸 중 9칸이 비어 선이 끊긴 점들만 남았다(점 표시 없이 그려 아예 안 보였다 — 데모는 칸마다 값을
    //   합성해 Chromium 검증에서 드러나지 않았다). 격자를 표본 간격(베어메탈 수집 주기 · SAN 포트 수집 주기 중 큰 것)으로 넓힌다 — compareSet.gridMs.
    const sanIntervalMs = numOrNull(loadPerfSettings().intervalMs) ?? 300_000;
    const bucketMs = gridMs(sanRangeOf({ from: since, to: until, points: 120 }).bucketMs, Math.max(bmSampleMs, sanIntervalMs));
    const buckets = bucketsOf(since, until, bucketMs);
    const n = buckets.length;
    const gran = sourceFor(bucketMs);
    const mock = isMockMode();
    const dcName = dcNameFn();
    const serversAll = serversWithCorp(req).filter((s) => s.enabled !== false);
    const servers = dcSet ? serversAll.filter((s) => dcSet.has(String(s.datacenterId || ''))) : serversAll;
    const serverById = new Map(servers.map((s) => [String(s.id), s]));
    const pick = (r, k) => (metric === 'read' ? r[`${k}Read`] ?? r[`${k}Rd`] : metric === 'write' ? r[`${k}Write`] ?? r[`${k}Wr`] : r[`${k}Total`] ?? r[k]);
    const bmSeriesFor = async (id) => {
      if (mock && isDemoId(id)) return demoBmIoSeries(id, { buckets, bucketMs, metric });
      if (gran === 'raw') {
        const rows = await ioRawRows(id, since, until);
        if (!rows) return null;
        return seriesFromRaw(rows.map((r) => ({ ts: r.ts, avgTotal: pick(r, 'avg'), instTotal: pick(r, 'inst'), busy: r.busy, avgBusy: r.avgBusy })), buckets, bucketMs);
      }
      const rows = await ioRollupRows(gran, id, since, until);
      if (!rows) return null;
      return seriesFromRollup(rows.map((r) => ({ b: r.b, nAvg: r.nAvg, sumAvg: metric === 'read' ? r.sumRd : metric === 'write' ? r.sumWr : r.sumAvg, maxInst: metric === 'read' ? r.maxRd : metric === 'write' ? r.maxWr : r.maxInst, maxBusy: r.maxBusy })), buckets, bucketMs);
    };
    // 측정된 서버 — DB 에 값이 있는 서버 + (mock 이면) 데모 서버(수식). 사람이 등록한 서버는 mock 모드에서도 DB 를 본다(v2.719 규칙).
    const measuredIds = async () => {
      const list = await ioMeasuredServerIds(gran, since, until);
      const out = new Set((list || []).filter((id) => serverById.has(id) && !(mock && isDemoId(id))));
      if (mock) for (const s of servers) if (isDemoId(s.id)) out.add(String(s.id));
      return [...out];
    };
    const bmBasis = { avg: 'counter', peak: 'sample2s' };
    // SAN 집계(필요할 때 1회)
    const needSan = wantRank || ids.some((x) => x.kind === 'san');
    let agg = null; let switches = []; let perfEnabled = false; let perfAvailable = false; let sanInterval = null;
    let serialName = new Map();
    if (needSan) {
      try { switches = listSanSwitches().filter((d) => d.enabled !== false && (!dcSet || dcSet.has(String(d.datacenterId || '')))); } catch { switches = []; }
      const ps = loadPerfSettings(); perfEnabled = demoOn(ps.enabled); sanInterval = numOrNull(ps.intervalMs);
      if (perfEnabled && switches.length) {
        try { perfAvailable = await perfDbAvailable(); } catch { perfAvailable = false; }
        if (perfAvailable) {
          try { agg = await storageSeriesMulti(switches.map((d) => d.id), { from: since, to: until, points: Math.max(10, Math.ceil((until - since) / bucketMs)), groupOf: new Map(switches.map((d) => [String(d.id), String(d.datacenterId || '')])) }); }
          catch { agg = null; }
        }
      }
      try {
        const typeSet = new Set(types);
        const snapMap = latestSnapshotMap([storageLocalSnaps(), edgeStorageSnapshots()]);
        for (const d of listStorageDevices()) {
          if (d.enabled === false || !typeSet.has(String(d.type || ''))) continue;
          const sn = snapMap.get(d.id);
          const k = normSerial(sn?.serial);
          if (k) serialName.set(k, { name: d.name || d.id, type: String(d.type || ''), datacenterId: String(d.datacenterId || '') });
        }
      } catch { serialName = new Map(); }
    }
    const sanBasis = { avg: 'sample5m', peak: 'sample5m' };
    const sanSeriesBySerial = new Map();
    for (const s of agg?.series || []) {
      const k = normSerial(arraySerialOf(s.key));
      if (!k) continue;
      if (dcSet && !dcSet.has(String(s.group ?? ''))) continue;
      const prev = sanSeriesBySerial.get(k);
      if (!prev || (Number(s.avgTotal) || 0) > (Number(prev.avgTotal) || 0)) sanSeriesBySerial.set(k, s);
    }
    const series = [];
    for (const { kind, key } of ids) {
      if (kind === 'bm' && key === 'all') {
        const list = [];
        for (const id of await measuredIds()) { const s = await bmSeriesFor(id); if (s) list.push(s); }
        const sum = sumSeries(list, n);
        series.push({ id: 'bm:all', kind: 'bm', name: dcSet ? `베어메탈 합(${[...dcSet].map((x) => dcName(x)).join(', ')})` : '베어메탈 전체', avg: sum.avg, peak: sum.peak, partial: sum.partial, measured: sum.measured, total: servers.length, sampleMs: bmSampleMs, basis: bmBasis, ...summarize(sum) });
      } else if (kind === 'bm') {
        const s = serverById.get(key);
        if (!s) { series.push({ id: `bm:${key}`, kind: 'bm', name: key, avg: new Array(n).fill(null), peak: new Array(n).fill(null), missing: true, reason: 'unknown-server', sampleMs: bmSampleMs, basis: bmBasis, ...summarize(null) }); continue; }
        const ser = await bmSeriesFor(key);
        const lat = getBmLatest().get(String(key));
        series.push({ id: `bm:${key}`, kind: 'bm', name: s.name || key, datacenterId: s.datacenterId || '', avg: ser?.avg || new Array(n).fill(null), peak: ser?.peak || new Array(n).fill(null), busy: ser?.busy || null, sampleMs: bmSampleMs, basis: bmBasis, dbUnavailable: ser == null, ioError: lat?.ok ? (lat.io ? null : (lat.ioError || null)) : null, ...summarize(ser) });
      } else if (kind === 'san' && key === 'all') {
        if (!agg) { series.push({ id: 'san:all', kind: 'san', name: 'SAN 전체', avg: new Array(n).fill(null), peak: new Array(n).fill(null), reason: !perfEnabled ? 'perf-disabled' : !switches.length ? 'no-switches' : 'perf-unavailable', sampleMs: sanInterval, basis: sanBasis, ...summarize(null) }); continue; }
        const t = sumArrayTraffic(agg, { isArray: (s) => endpointKind(s.key, { matched: false }) === 'array', carryMs: agg.carryMs });
        const avg = regrid(agg.buckets, t.total, buckets, bucketMs, 'avg');
        // 피크 합 — 평균 합이 있는 칸에서 어레이 피크를 더하고 평균 합 아래로 내리지 않는다(v2.971 반증 F8 · 순수 함수 ioSeries.sanAllPeakRaw — 시험 sanAllPeak1217).
        const peakRaw = sanAllPeakRaw(agg, t.total, (s) => endpointKind(s.key, { matched: false }) === 'array');
        const peak = regrid(agg.buckets, peakRaw, buckets, bucketMs, 'max');
        series.push({ id: 'san:all', kind: 'san', name: 'SAN 전체', avg, peak, arrays: t.arrays, partialBuckets: t.partialBuckets, sampleMs: sanInterval, basis: sanBasis, ...summarize({ avg, peak }) });
      } else if (kind === 'san') {
        const k = normSerial(key);
        const meta = serialName.get(k) || null;
        const s = sanSeriesBySerial.get(k) || null;
        if (!s) { series.push({ id: `san:${key}`, kind: 'san', name: meta?.name || key, type: meta?.type || '', datacenterId: meta?.datacenterId || '', avg: new Array(n).fill(null), peak: new Array(n).fill(null), reason: !agg ? (!perfEnabled ? 'perf-disabled' : !switches.length ? 'no-switches' : 'perf-unavailable') : 'serial-unmatched', sampleMs: sanInterval, basis: sanBasis, ...summarize(null) }); continue; }
        const avg = regrid(agg.buckets, s.sum, buckets, bucketMs, 'avg'); const peak = regrid(agg.buckets, s.peak, buckets, bucketMs, 'max');
        series.push({ id: `san:${key}`, kind: 'san', name: meta?.name || s.key, type: meta?.type || '', datacenterId: meta?.datacenterId || String(s.group ?? ''), avg, peak, ports: Array.isArray(s.ports) ? s.ports.length : 0, switches: Array.isArray(s.deviceIds) ? s.deviceIds.length : 0, sampleMs: sanInterval, basis: sanBasis, ...summarize({ avg, peak }) });
      }
    }
    // 순위(막대 비교) — 베어메탈은 집계 표 세 문장(ioRank) · 데모는 수식 요약 · SAN 은 agg.series 의 어레이 계열
    let rank = null;
    if (wantRank) {
      rank = [];
      const m = servers.some((s) => !(mock && isDemoId(s.id))) ? await ioRank(gran, since, until, { metric }) : new Map();
      for (const s of servers) {
        if (mock && isDemoId(s.id)) {   // 데모 서버는 수식(적재하지 않는다)
          const sm = summarize(demoBmIoSeries(s.id, { buckets, bucketMs, metric }));
          rank.push({ id: `bm:${s.id}`, kind: 'bm', name: s.name, datacenterId: s.datacenterId || '', avgBps: sm.avgTotal, peakBps: sm.peakTotal, points: sm.points, reason: sm.points ? null : 'unmeasured' });
          continue;
        }
        const r = m?.get(String(s.id)) || null;
        rank.push({ id: `bm:${s.id}`, kind: 'bm', name: s.name, datacenterId: s.datacenterId || '', avgBps: r?.avgBps ?? null, peakBps: r?.peakBps ?? null, points: r?.n ?? 0, reason: r && r.avgBps != null ? null : (m ? 'unmeasured' : 'db-unavailable') });
      }
      const seen = new Set();
      for (const [k, s] of sanSeriesBySerial) { const meta = serialName.get(k); if (!meta) continue; seen.add(k); rank.push({ id: `san:${k}`, kind: 'san', name: meta.name, type: meta.type, datacenterId: meta.datacenterId, avgBps: numOrNull(s.avgTotal), peakBps: numOrNull(s.peakTotal), points: Array.isArray(s.sum) ? s.sum.filter((v) => v != null).length : 0, ports: Array.isArray(s.ports) ? s.ports.length : 0, reason: numOrNull(s.avgTotal) == null ? 'no-samples' : null }); }
      for (const [k, meta] of serialName) { if (seen.has(k)) continue; if (dcSet && !dcSet.has(meta.datacenterId)) continue; rank.push({ id: `san:${k}`, kind: 'san', name: meta.name, type: meta.type, datacenterId: meta.datacenterId, avgBps: null, peakBps: null, points: 0, reason: !agg ? (!perfEnabled ? 'perf-disabled' : !switches.length ? 'no-switches' : 'perf-unavailable') : 'serial-unmatched' }); }
      rank.sort((a, b) => (b.avgBps ?? -1) - (a.avgBps ?? -1));
    }
    res.json({
      ok: true, range, metric, since, until, bucketMs, gran, buckets, series, rank,
      sampleMs: { bm: bmSampleMs, san: sanInterval }, retention: ioRetention(), db: dbStatusView(await bmIoDbStatus(), req),
      san: { perfEnabled, perfAvailable: !!agg, switches: switches.length },
    });
  });

  /*
   * 디스크 사용량 이력(v2.635, 사용자 요청 — 12시간마다 별도 DB 에 적재 · 1일/7일/1달/분기/반기 차트).
   * 폴링하지 않는 화면이 기간을 바꿀 때만 부른다. kind(total|group|server)로 좁힐 수 있다.
   * 이 DB 에는 호스트 주소를 저장하지 않는다(서버 id·이름·용량 수치뿐) — 게이트는 형제 라우트와 같다.
   */
  api.get('/tools/bm-storage/history', adminOnly, fullScopeOnly, async (req, res) => {
    const period = historyPeriodOf(String(req.query.period || ''));
    const kindQ = String(req.query.kind || '');
    const kind = ['total', 'group', 'server'].includes(kindQ) ? kindQ : null;
    const to = Date.now();
    const from = to - period.days * 86_400_000;
    const r = await bmHistoryRange(from, to, { kind });
    const db = await bmHistoryDbStatus();
    // 보안 잔여 11-27 L7: 데모 계정에는 데모 서버의 계열만 — 그룹 · 전체 합계는 사람이 등록한 서버가 하나도 없을 때만(합에 사람 서버 값이 섞이지 않을 때).
    //   뺀 계열 수를 밝힌다(demoMasked).
    let rows = r.rows; let demoMasked = null;
    if (bmDemoView(req)) {
      const human = listBmServers().some((x) => !keepDemoBm(x?.id));
      const keep = (x) => (x?.kind === 'server' ? keepDemoBm(x.key) : !human);
      const all = new Set((rows || []).map((x) => `${x?.kind}|${x?.key}`));
      rows = (rows || []).filter(keep);
      demoMasked = all.size - new Set(rows.map((x) => `${x.kind}|${x.key}`)).size;
    }
    res.json({
      ok: true, available: r.available, period: period.key, periods: HISTORY_PERIODS, from, to, kind,
      series: seriesFromRows(rows, { servers: bmDemoView(req) ? listBmServers().filter((x) => keepDemoBm(x?.id)) : listBmServers() }),
      ...(demoMasked ? { demoMasked } : {}),
      span: r.span, status: bmHistoryStatus(),
      dbError: r.available ? '' : (db.error || 'node:sqlite 를 쓸 수 없습니다'),
    });
  });

  /*
   * ── v2.962 비교 세트(사용자 요청 2026-11-10 — "SAN 스토리지 A / SAN 스토리지 B · 가 법인의 SAN 스토리지 A / 가 법인의 베어메탈 AA …") ──
   * GET /tools/bm-storage/compare-set?ids=bm:<id>,bmg:<그룹>,bmc:<법인 id>,san:<시리얼>&range=1h|24h|7d|30d[&to=ms]
   * 대상 2~4개(종류를 섞어서)를 **같은 격자**에 놓고 지표 넷(전송 속도 · IOPS · 응답 시간 · 바쁨)과 용량을 나란히 준다. 조립 규칙은 bmstor/compareSet.js 머리말.
   * 게이트 · 주소 규칙은 compare 와 같다(전체 범위 관리자 · 관리 주소 없음). 장비 호출 0 — DB · 메모리만 읽는다. 화면은 마운트 · 대상 변경 · 버튼 때만 부르고
   * 실시간 1시간(최근 구간)만 공용 usePolling 으로 다시 읽는다.
   */
  api.get('/tools/bm-storage/compare-set', adminOnly, fullScopeOnly, async (req, res) => {
    const range = rangeKeyOf(req.query.range);
    const targets = parseSetIds(req.query.ids);
    const now = Date.now();
    const toQ = numOrNull(req.query.to);
    const until = toQ != null && toQ > 0 && toQ <= now ? Math.round(toQ) : now;
    const since = until - RANGES[range].hours * 3600e3;
    const settings = getBmSettings();
    const bmSampleMs = Math.max(60_000, settings.intervalMinutes * 60_000);
    const perfSt = loadPerfSettings();
    const sanIntervalMs = numOrNull(perfSt.intervalMs) ?? 300_000;
    const FE_SAMPLE_MS = 300_000;   // 어레이 측 5분 표본(storage intervals nodeLoadMs 기본) — 위임 엣지 현장 값은 중앙이 모른다(arraySideLoad.sampleMsOf 와 같은 한계)
    const hasBm = targets.some((t) => t.kind !== 'san'); const hasSan = targets.some((t) => t.kind === 'san');
    const bucketMs = gridMs(sanRangeOf({ from: since, to: until, points: 120 }).bucketMs,
      Math.max(hasBm ? bmSampleMs : 0, hasSan ? Math.max(sanIntervalMs, FE_SAMPLE_MS) : 0));
    const buckets = bucketsOf(since, until, bucketMs);
    const n = buckets.length;
    const gran = sourceFor(bucketMs);
    const mock = isMockMode();
    const dcName = dcNameFn();
    const serversAll = serversWithCorp(req).filter((s) => s.enabled !== false);
    const serverById = new Map(serversAll.map((s) => [String(s.id), s]));
    const latest = getBmLatest();
    const empty = () => ({ avg: new Array(n).fill(null), peak: new Array(n).fill(null) });
    let dbDown = false;

    const bmMetricsOf = async (id) => {
      if (mock && isDemoId(id)) return demoBmIoMetrics(id, { buckets, bucketMs });
      if (gran === 'raw') { const rows = await ioRawRows(id, since, until); if (!rows) { dbDown = true; return null; } return bmMetricsFromRaw(rows, buckets, bucketMs); }
      const rows = await ioRollupRows(gran, id, since, until);
      if (!rows) { dbDown = true; return null; }
      return bmMetricsFromRollup(rows, buckets, bucketMs);
    };
    const bmTarget = async (t, members, meta) => {
      const ms = [];
      for (const s of members) { const m = await bmMetricsOf(String(s.id)); if (m) ms.push(m); }
      const single = t.kind === 'bm';
      const c = single ? null : combineBm(ms, n);
      const metrics = single ? (ms[0] || { tput: empty(), iops: empty(), lat: empty(), busy: empty() }) : c.metrics;
      const tot = aggregate(members, latest).total;
      let at = null;
      for (const s of members) { const r = latest.get(String(s.id)); if (r?.at && (at == null || r.at > at)) at = r.at; }
      const lr = single ? latest.get(String(t.key)) : null;
      // 사유 — 서버 한 대면 마지막 수집의 I/O 사유(엣지 구버전 · Linux 아님 …)가 가장 정확하다. 그 밖은 코드.
      const ioReason = dbDown ? 'db-unavailable' : (lr?.ok && !lr.io && lr.ioError ? lr.ioError : null);
      const base = ioReason || 'no-io-data';
      return {
        id: t.id, kind: t.kind, key: t.key, ...meta,
        members: { total: members.length, ok: tot.ok, measured: c ? c.measured : null, partial: c ? c.partial : null },
        capacity: tot.totalBytes > 0 ? { totalBytes: tot.totalBytes, usedBytes: tot.usedBytes, pct: tot.usedPct, basis: 'df', at } : null,
        metrics: {
          tput: finishMetric(metrics.tput, { source: 'diskstats', reason: base }),
          iops: finishMetric(metrics.iops, { source: 'diskstats', reason: ioReason || 'no-iops-data' }),
          lat: finishMetric({ avg: metrics.lat.avg, peak: metrics.lat.peak }, { source: 'diskstats', reason: ioReason || 'no-iops-data' }),
          // v2.971(반증 F3): 처리량 평균은 있는데 바쁨 평균만 없으면 ‘표본 없음’ 이 아니다 — 디스크별 카운터가 없는 구간(구버전 엣지 · v2.971 이전 기록 · 업그레이드 첫 구간).
          busy: finishMetric(metrics.busy, { source: 'diskstats-busy', reason: ioReason || ((metrics.tput.avg || []).some((v) => v != null) ? 'busy-avg-unknown' : base) }),
        },
      };
    };

    // SAN — 스위치 포트 합은 대상이 몇이든 한 번만(같은 격자 · 법인 분리 집계).
    let sanCtx = null;
    const sanContext = async () => {
      if (sanCtx) return sanCtx;
      const switches = (() => { try { return listSanSwitches().filter((d) => d.enabled !== false); } catch { return []; } })();
      const perfEnabled = demoOn(perfSt.enabled);
      let agg = null; let perfAvailable = false;
      if (perfEnabled && switches.length) {
        try { perfAvailable = await perfDbAvailable(); } catch { perfAvailable = false; }
        if (perfAvailable) {
          try {
            agg = await storageSeriesMulti(switches.map((d) => d.id), { from: since, to: until, points: Math.max(10, Math.ceil((until - since) / bucketMs)),
              groupOf: new Map(switches.map((d) => [String(d.id), String(d.datacenterId || '')])) });
          } catch { agg = null; }
        }
      }
      let devRows = [];
      try {
        const snapMap = latestSnapshotMap([storageLocalSnaps(), edgeStorageSnapshots()]);
        devRows = sanArrayRows(listStorageDevices().filter((d) => d.enabled !== false && BLOCK_ARRAY_TYPES.includes(String(d.type || ''))), snapMap);
      } catch { devRows = []; }
      let capIdx = null;
      try { capIdx = capacityIndexFor({ split: true, admin: true }); } catch { capIdx = null; }   // 내부 사용 — 응답에는 deviceId · 종류 · 수집 방식만 쓴다(주소 없음)
      sanCtx = { switches, perfEnabled, perfAvailable, agg, devRows, capIdx };
      return sanCtx;
    };
    const sanTarget = async (t) => {
      const ctx = await sanContext();
      const k = normSerial(t.key);
      const row = ctx.devRows.find((r) => r.serialKeys.includes(k)) || null;
      const dcId = row ? row.datacenterId : '';
      const meta = { name: row?.name || t.key, type: row?.type || '', serial: row?.serial || t.key, datacenterId: dcId, datacenterName: dcId ? dcName(dcId) : '(법인 미지정)' };
      if (!row) return { id: t.id, kind: 'san', key: t.key, ...meta, missing: true, reason: 'unknown-target', capacity: null,
        metrics: Object.fromEntries(METRIC_KEYS.map((mk) => [mk, finishMetric(empty(), { reason: 'unknown-target' })])) };
      // 전송 속도 — 스위치 포트(같은 법인 계열 우선)
      let sw = null;
      for (const s of ctx.agg?.series || []) {
        if (normSerial(arraySerialOf(s.key)) !== k) continue;
        if (row && (s.group ?? '') !== dcId && sw) continue;
        if (!sw || ((s.group ?? '') === dcId && (sw.group ?? '') !== dcId) || (Number(s.avgTotal) || 0) > (Number(sw.avgTotal) || 0)) sw = s;
      }
      const swReason = !ctx.perfEnabled ? 'perf-disabled' : !ctx.switches.length ? 'no-switches' : !ctx.perfAvailable || !ctx.agg ? 'perf-unavailable' : 'serial-unmatched';
      // 어레이 측 5분 표본(IOPS · 응답 시간 · 바쁨 · 호스트 처리량)
      const cap = ctx.capIdx ? ctx.capIdx.lookup(row.serial || t.key, dcId) : null;
      const el = feEligibility(cap);
      let fe = null;
      if (el.eligible) {
        try {
          const units = unitsForArray(await nodeUnitsOf(cap.deviceId), { serial: row.serial || t.key });
          const wk = feWindowKind(since, until, { now });
          const q = await nodeLoadQuery(cap.deviceId, { group: 'fe', kind: wk.kind, from: since, to: until, bucketMs: wk.bucketMs });
          fe = feMetrics(q.rows, units, buckets, bucketMs);
        } catch { fe = null; }
      }
      const feReason = el.eligible ? (fe && fe.samples ? null : 'fe-no-sample') : `fe-${el.reason || 'no-device'}`;
      let tput = null; let tputSource = null;
      if (sw) { tput = switchTput(ctx.agg.buckets, sw.sum, sw.peak, buckets, bucketMs); tputSource = 'switch-port'; }
      else if (fe && (fe.hbps.avg || []).some((v) => v != null)) { tput = fe.hbps; tputSource = 'array-fe-hbps'; }
      return {
        id: t.id, kind: 'san', key: t.key, ...meta,
        capacity: row.capacity ? { ...row.capacity, basis: row.capacity.basis || 'unisphere' } : null,
        fe: { eligible: el.eligible, reason: feReason, units: fe?.units ?? 0, busyBasis: fe?.busyBasis ?? null },
        switchPorts: sw ? (Array.isArray(sw.ports) ? sw.ports.length : 0) : 0,
        metrics: {
          tput: finishMetric(tput || empty(), { source: tputSource, reason: tput ? null : swReason }),
          iops: finishMetric(fe?.iops || empty(), { source: 'array-fe', reason: feReason }),
          lat: finishMetric(fe?.lat || empty(), { source: 'array-fe', reason: feReason }),
          busy: finishMetric(fe?.busy || empty(), { source: fe?.busyBasis === 'cpu' ? 'array-fe-cpu' : 'array-fe-busy', reason: feReason }),
        },
      };
    };

    const out = [];
    for (const t of targets) {
      if (t.kind === 'san') { out.push(await sanTarget(t)); continue; }
      let members = []; let meta = {};
      if (t.kind === 'bm') {
        const s = serverById.get(String(t.key));
        if (s) members = [s];
        meta = { name: s?.name || t.key, groups: s?.groups || [], datacenterId: s?.datacenterId || '', datacenterName: s?.datacenterId ? dcName(s.datacenterId) : '(법인 미지정)', datacenterSource: s?.datacenterSource || '' };
      } else if (t.kind === 'bmg') {
        members = serversAll.filter((s) => (s.groups || []).includes(t.key));
        const dcs = [...new Set(members.map((s) => s.datacenterId || ''))];
        meta = { name: t.key, datacenterId: dcs.length === 1 ? dcs[0] : null, datacenterName: dcs.length === 1 ? (dcs[0] ? dcName(dcs[0]) : '(법인 미지정)') : `법인 ${dcs.length}곳` };
      } else {
        const dc = t.key === NONE_DC ? '' : t.key;
        members = serversAll.filter((s) => String(s.datacenterId || '') === dc);
        meta = { name: dc ? dcName(dc) : '(법인 미지정)', datacenterId: dc, datacenterName: dc ? dcName(dc) : '(법인 미지정)' };
      }
      if (!members.length) {
        out.push({ id: t.id, kind: t.kind, key: t.key, ...meta, missing: true, reason: 'unknown-target', capacity: null, members: { total: 0 },
          metrics: Object.fromEntries(METRIC_KEYS.map((mk) => [mk, finishMetric(empty(), { reason: 'unknown-target' })])) });
        continue;
      }
      out.push(await bmTarget(t, members, meta));
    }
    res.json({
      ok: true, range, since, until, bucketMs, gran, buckets, targets: out,
      sampleMs: { bm: bmSampleMs, san: sanIntervalMs, fe: FE_SAMPLE_MS }, retention: ioRetention(), db: dbStatusView(await bmIoDbStatus(), req),
      ...(mock ? { demo: true } : {}),
    });
  });

  // 서버 추가/수정 — body { id?, name, host, port, username, password?, agent, groups(최대 3개), mounts, enabled }
  api.post('/tools/bm-storage/servers', adminOnly, fullScopeOnly, textFields('id', 'name', 'host', 'username', 'vcenterId', 'password', 'passwordFor'), async (req, res) => {
    // 7b 메인 결정(감사 H-1 · 반증 F1 · Q4): SSH 키 · 공통 계정을 이 주소에 **묶는(바꾸는)** 저장은 그 비밀을 관리하는 등급과 같다 —
    //   설정 소유자 등급 + 본인 OTP(마지막). 존재 · 퇴역 · 종류도 여기서 본다(형식만 보던 것). 참조를 떼는 것(빈 값)은 묶음이 아니다.
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const bind = await bmBindCheck(body);
    if (bind.error) return res.status(bind.status || 400).json({ ok: false, code: bind.code, reason: bind.error });
    // 키볼트(설계 docs/design/key-vault D4): 서버 비밀번호를 넣거나 바꾸는 저장도 같은 두 게이트다. 평문 저장 방식 포탈은 키볼트를 쓰지 않는다 — 예전 그대로(D10).
    const setsPw = bmVaultOn() && bmSetsPassword(body);
    // 일괄 변경이 이 서버의 비밀번호를 바꾸는 몇 초 사이에 공통 계정 · 키를 묶으면 곧 거부될 비밀번호가 나간다(서버 접속의 고르기는 막는데 여기는 받았다 — 재현). 회차 자신의 저장도 saveBmServer 를 쓰므로 막는 곳은 이 라우트다.
    const { splitBusy } = await import('../../pwrotate/splitShared.js');
    const busy = () => (bind.binds && body.id && splitBusy(body.id) ? { ok: false, code: 'busy', reason: '일괄 비밀번호 변경이 지금 이 서버의 비밀번호를 바꾸는 중입니다 — 끝난 뒤 다시 저장하세요.' } : null);
    if (bind.binds || setsPw) {
      const { runGate } = await import('./bmOnboard.js');
      const { reauth } = await import('./reauth.js');
      const g1 = await runGate(requireSettingsOwner, req);
      if (!g1.ok) return res.status(g1.status).json({ ...g1.body, reason: bind.binds ? '공통 계정 · SSH 키를 서버 주소에 묶는 저장은 설정 소유자(전체 범위)만 할 수 있습니다 — 소유자에게 맡기세요.' : KEYVAULT_OWNER_ONLY });
      if (setsPw) {   // 저장이 거절될 것이 분명하면 1회용 OTP 를 쓰지 않는다(저장이 다시 같은 판정을 한다)
        const no = registryWriteRefusal() || bmVaultWriteRefusal(); if (no) return res.status(no.status || 409).json({ ok: false, code: no.code, reason: no.reason });
        const bad = bmServerInputIssue(body) || bmServerRoomIssue(body); if (bad) return res.status(400).json({ ok: false, reason: bad });
      }
      if (busy()) return res.status(409).json(busy());   // 1회용 OTP 를 쓰기 전에
      if (otpBlank(req)) return res.status(403).json({ ok: false, needOtp: true, reason: `${bind.binds ? '공통 계정 · SSH 키를 서버 주소에 묶는 저장(주소 · 포트 · 계정 이름을 바꾸는 저장 포함)' : '서버 비밀번호를 넣는 저장'}은 본인 OTP 가 필요합니다 — OTP 6자리를 입력하고 다시 저장하세요.` });
      const g2 = await runGate(reauth, req);
      if (!g2.ok) return res.status(g2.status).json(g2.body);
    }
    // 7b r3(R-N1): bindApproved 는 **위 두 게이트를 통과했을 때만** 이 라우트가 세운다 — 클라이언트가 보낸 값은 버린다(등록부 choke point 가 이 칸만 본다).
    //   passwordFor 는 권한이 아니라 뜻이다(어느 비밀번호를 바꾸는가) — 게이트는 위의 setsPw 그대로. 본문에서 떼어 둘째 인자로만 넘긴다.
    const { otp, bindApproved: _clientApproval, passwordFor, ...rest } = body; void otp; void _clientApproval;
    const leavesLine = bind.binds && body.id ? await splitOtherOf() : null; const was = leavesLine ? listBmServersRaw().find((x) => x.id === body.id) || null : null;
    if (busy()) return res.status(409).json(busy());   // OTP 를 확인하는 사이에 회차가 시작됐을 수 있다 — 여기서 저장까지 await 가 없다
    let r;
    try { r = saveBmServer(bind.binds ? { ...rest, bindApproved: true } : rest, { toSplit: passwordFor === 'split' }); }
    catch (e) { const f = vaultFailure(e); if (!f) throw e; return res.status(f.status).json(f.body); }
    if (r.ok && bind.binds) logAudit({ user: req.user?.username, action: '베어메탈 서버 인증 참조 묶음', target: r.server?.host || '', detail: JSON.stringify({ keyRef: rest.keyRef || '', credRef: rest.credRef || '', osAuth: rest.osAuth || '' }).slice(0, 200), ip: req.ip || '' });
    if (r.ok) logAudit({ user: req.user?.username, action: '베어메탈 스토리지 서버 저장', target: r.server?.host || '', detail: `mounts ${(r.server?.mounts || []).length}개${r.server?.agent ? ` · 엣지 ${r.server.agent}` : ''}${bmSetsPassword(rest) ? (r.splitSaved ? ' · 이 서버만의 비밀번호 바꿈(값 미기재)' : ' · 비밀번호 바꿈(값 미기재)') : ''}${r.splitKept ? ' · 이 서버만의 비밀번호는 그대로' : ''}${r.droppedSecrets?.includes('split') ? ' · 주소가 바뀌어 이 서버만의 비밀번호 지움' : ''}`, ip: req.ip || '' });
    const now = r.ok && was ? listBmServersRaw().find((x) => x.id === was.id) : null; const splitOther = !!now?.credRef && !now.keyRef && now.credRef !== was.credRef && leavesLine(was, now.credRef, now.osAuth);
    const notes = [r.ok && r.splitKept ? SPLIT_KEPT : '', splitOther ? SPLIT_OTHER : ''].filter(Boolean);
    res.status(r.ok ? 200 : (r.status || 400)).json(notes.length ? { ...r, ...(splitOther ? { splitOther: true } : {}), note: notes.join(' ') } : r);   // 결정(78 남긴 것 ①): 등록부 읽기 오류는 409
  });

  /*
   * 6회차 B4: 서버 폼의 인증 드롭다운 — **이 서버에 쓸 수 있는 키 · 공통 계정만** 고르게 한다(예전: 활성 키 전부 → 법인 폴더 키를 고르면 저장이 409 · OTP 칸이 비었다).
   *   판정은 저장과 같은 bmPlacementIssue(서버가 판정 — 웹 사본 없음 · SSH 공용 접속의 서버별 키 후보와 같은 keyPlacementIssue). 폼과 같은 입력(id · name · host —
   *   법인 vcenterId 는 이 폼이 보내지 않으므로 기존 항목 값)으로 고른 것마다 본다. 고를 수 없는 것도 issue 와 함께 싣는다(지금 쓰는 것은 current — 화면이 남긴다).
   *   설정 소유자 등급만(드롭다운이 소유자에게만 보인다 · 키 이름은 /tools/bm-usage/ssh-keys 와 같은 범위).
   */
  api.get('/tools/bm-storage/auth-choices', adminOnly, fullScopeOnly, requireSettingsOwner, async (req, res) => {
    const KS = await import('../../bmusage/onboard/keyStore.js');
    if (KS.keyStoreLoadError()) return res.status(503).json({ ok: false, code: 'registry-unreadable', reason: 'SSH 키 저장소를 읽지 못했습니다.' });
    const id = String(req.query.id || '').slice(0, 64);
    const ex = id ? listBmServersRaw().find((x) => x.id === id) || null : null;
    const base = { ...(ex ? { id: ex.id } : {}), name: String(req.query.name || '').slice(0, 128), host: String(req.query.host || '').slice(0, 256) };
    const keys = []; const accounts = []; const leavesLine = await splitOtherOf();
    for (const k of KS.listKeysRaw()) {
      if (k.status !== 'active') continue;
      const pi = await bmPlacementIssue({ ...base, keyRef: k.id, credRef: '' }, ex);
      keys.push({ id: k.id, name: k.name, algo: k.algo, selectable: !pi, issue: pi?.code || '', current: !!ex && String(ex.keyRef || '') === k.id });
    }
    for (const a of KS.listAccountsRaw()) {
      if (a.kind !== 'os') continue;
      const pi = await bmPlacementIssue({ ...base, credRef: a.id, keyRef: '' }, ex);
      const current = !!ex && String(ex.credRef || '') === a.id && !ex.keyRef;
      accounts.push({ id: a.id, name: a.name, username: a.username, selectable: !pi, issue: pi?.code || '', current, ...(!current && leavesLine(ex, a.id) ? { splitOther: true } : {}) });
    }
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, corpless: !String(ex?.vcenterId || ''), keys, accounts });
  });

  api.delete('/tools/bm-storage/servers/:id', adminOnly, fullScopeOnly, (req, res) => {
    let r; const had = !!listBmServers().find((s) => String(s.id) === String(req.params.id))?.split;   // 이 서버만의 비밀번호는 서버와 함께 지워진다 — 그 값은 다른 곳(공통 계정)에 없다
    try { r = removeBmServer(req.params.id); } catch (e) { const f = vaultFailure(e); if (!f) throw e; return res.status(f.status).json(f.body); }
    if (r.ok) logAudit({ user: req.user?.username, action: '베어메탈 스토리지 서버 삭제', target: req.params.id, ...(had ? { detail: '이 서버만의 비밀번호도 지움' } : {}), ip: req.ip || '' });
    if (r.ok && had) r = { ...r, splitRemoved: true, note: SPLIT_REMOVED };
    res.status(r.ok ? 200 : (r.status || 404)).json(r);   // 결정(78 남긴 것 ①): 등록부 읽기 오류는 409
  });

  // 수집 주기 저장(분) — 폴러가 30초 틱마다 설정을 다시 읽으므로 재기동 없이 반영된다.
  api.put('/tools/bm-storage/settings', adminOnly, fullScopeOnly, (req, res) => {
    let r;
    try { r = saveBmSettings(req.body || {}); } catch (e) { const f = vaultFailure(e); if (!f) throw e; return res.status(f.status).json(f.body); }
    if (r.ok) logAudit({ user: req.user?.username, action: '베어메탈 스토리지 주기 변경', target: `${r.settings.intervalMinutes}분`, ip: req.ip || '' });
    res.status(r.ok ? 200 : (r.status || 400)).json(r);   // 결정(78 남긴 것 ①): 등록부 읽기 오류는 409
  });

  /* ── 서버 CSV 일괄 관리(v2.341, 사용자 요구 — 다수 서버 등록). 수집 서버 CSV(v2.338)와 동일 골격:
   * 기본 export 는 비밀번호 제외(?secrets=1 은 설정 소유자 + 감사로그), 가져오기는 드라이런 →
   * 덮어쓰기(overwrite=true 명시) 2단계. agent 는 등록된 수집 서버(원격) 이름만 허용. ── */
  api.get('/tools/bm-storage/export.csv', csvPerm, adminOnly, fullScopeOnly, (req, res, next) => {
    const withPw = String(req.query.secrets || '') === '1';
    const send = async () => {
      // 키볼트(재컨펌 2026-12-22): 저장한 비밀번호는 다시 꺼내지 않는다 — 평문 저장 방식 포탈만 예전 그대로
      if (withPw && bmVaultOn()) return res.status(409).json({ ok: false, code: 'keyvault-no-export', reason: '비밀번호는 키볼트에 있고 다시 꺼내지 않습니다 — 비밀번호 칸 없이 내려받으세요.' });
      const list = withPw ? listBmServersRaw() : listBmServers();
      // 비밀번호 포함 파일(평문 포탈) — 이 서버만의 비밀번호는 싣지 않는다. 말하지 않으면 이 파일로 옮긴 포탈에서 그 서버들이 옛 비밀번호로 접속한다.
      const own = withPw ? list.filter(usesSplit).length : 0;
      const csv = bmServersToCsv(list, { includeSecrets: withPw, notes: own ? [`이 서버만의 비밀번호로 접속하는 서버 ${own}대 — 그 비밀번호는 이 파일에 없습니다(password 칸은 접속에 쓰지 않는 서버 칸의 값입니다). 이 파일로 다른 포탈에 등록하면 수집을 켜기 전에 그 비밀번호를 서버 편집 창에서 넣으세요(값은 비밀번호 일괄 변경의 원장에서 봅니다).`] : [] });
      logAudit({ user: req.user?.username, action: withPw ? '베어메탈 스토리지 CSV 내보내기(비밀번호 포함)' : '베어메탈 스토리지 CSV 내보내기', detail: `${list.length}대${own ? ` · 이 서버만의 비밀번호 ${own}대는 뺌` : ''}`, ip: req.ip || '' });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="bm-storage-servers${withPw ? '-with-passwords' : ''}.csv"`);
      res.send(csv);
    };
    const run = () => send().catch(next);
    if (withPw) return requireSettingsOwner(req, res, run);
    run();
  });

  api.get('/tools/bm-storage/sample.csv', csvPerm, adminOnly, fullScopeOnly, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="bm-storage-servers-sample.csv"');
    res.send(bmSampleCsv());
  });

  api.post('/tools/bm-storage/import', csvPerm, adminOnly, fullScopeOnly, textFields('csv'), async (req, res) => {
    const refused = registryWriteRefusal();   // 결정(78 남긴 것 ①): 읽기 오류 중에는 409 — 빈 목록과 대조하면 전부 '추가' 로 보인다(드라이런 포함)
    if (refused) return res.status(409).json(refused);
    const { rows, error } = parseBmServersCsv(String(req.body?.csv || ''));
    if (error) return res.status(400).json({ ok: false, reason: error });
    if (!rows.length) return res.status(400).json({ ok: false, reason: '가져올 데이터 행이 없습니다.' });

    const all = listBmServers();
    const existingId = (host, port, user) => all.find((s) =>
      String(s.host).trim() === String(host).trim()
      && String(s.port || 22) === String(port || 22)
      && String(s.username || '') === String(user || ''))?.id;
    const agentSet = new Set(listCollectors().map((c) => String(c.id).toLowerCase()));
    const validAgent = (a) => agentSet.has(String(a).trim().toLowerCase());
    // v2.915: 법인 열 — 등록된 DataCenter 의 id 또는 이름(대소문자 무시)만 id 로 푼다. 모르는 값은 analyze 가 오류로 적는다.
    const dcList = (() => { try { return listDatacenters(); } catch { return []; } })();
    const resolveDatacenter = (txt) => {
      const t = String(txt || '').trim().toLowerCase();
      if (!t) return '';
      const hit = dcList.find((d) => String(d.id).toLowerCase() === t) || dcList.find((d) => String(d.name || '').trim().toLowerCase() === t);
      return hit ? String(hit.id) : null;
    };

    const { report, summary } = analyzeBmServersImport(rows, { existingId, validate: bmServerInputIssue, validAgent, resolveDatacenter });
    // 키볼트(D4): 비밀번호 칸이 채워진 행이 있으면 화면에서 하나씩 넣는 것과 같은 등급 — 설정 소유자 + 본인 OTP(마지막 · 미리보기에는 묻지 않고 ownerOtpRows 로 알린다)
    const pwRows = bmVaultOn() ? rows.filter((r) => r._hasPassword).length : 0;
    const verdictByLine = new Map(report.map((r) => [r.line, r])); // O(rows²) find → O(rows) (v2.342 성능)
    // 실제로 저장될 비밀번호 행이 있을 때만 1회용 OTP 를 쓴다(오류 행 · 덮어쓰기를 허용하지 않은 기존 행 · 상한을 넘는 추가만 있으면 묻지 않는다) — 미리보기도 같은 셈으로 알린다
    const pwPlan = { add: 0, overwrite: 0 };
    if (pwRows) {
      let room = MAX_BM_SERVERS - all.length;
      for (const row of rows) {
        if (verdictByLine.get(row._line)?.action === 'error') continue;
        const has = !!existingId(row.host, row.port, row.username);
        if (!has && room-- <= 0) continue;
        if (row._hasPassword) pwPlan[has ? 'overwrite' : 'add'] += 1;
      }
    }
    // 이 서버만의 비밀번호로 접속하는 서버의 비밀번호 행 — 파일의 값은 서버 칸에만 남는다(계정 이름이 그 비밀번호의 로그인과 같아도). 대수를 미리보기와 결과에 말한다.
    const byId = new Map(all.map((s) => [String(s.id), s]));
    const keepsSplit = (id) => { const s = byId.get(String(id)); return !!s?.split && s.credRef === s.split.acct && usesSplit(s); };   // 물려받는 서버(자기 지정이 없음)에 넣은 비밀번호는 서버 자신의 것으로 쓰인다 — 여기에 들지 않는다
    // 지금 위 단계에서 물려받는 서버(자기 비밀번호가 있으면 이미 물려받지 않는다) — 저장하기 전 상태로 가른다
    const inheriting = new Set(listBmServersRaw().filter((s) => inheritActive(s) && !hasOwnCred(s)).map((s) => String(s.id)));
    const lostNote = (ids, done) => inheritLostCsvNote(ids.size, [...ids].filter((id) => usesSplit(byId.get(id))).length, done);
    if (req.body?.dryRun) {
      const pwIds = rows.filter((r) => r._hasPassword && verdictByLine.get(r._line)?.action !== 'error').map((r) => existingId(r.host, r.port, r.username)).filter(Boolean).map(String);
      const kept = new Set(pwIds.filter(keepsSplit)).size; const lost = new Set(pwIds.filter((id) => inheriting.has(id)));
      return res.json({ ok: true, dryRun: true, report, summary, total: rows.length, ...(pwPlan.add || pwPlan.overwrite ? { ownerOtpRows: pwPlan, ...(otpAsked(req) ? {} : { ownOtp: false }) } : {}), ...(kept ? { splitKept: kept } : {}), ...(lost.size ? { inheritLost: lost.size } : {}), ...(kept || lost.size ? { notes: [kept ? splitKeptCsvNote(kept, false) : '', lost.size ? lostNote(lost, false) : ''].filter(Boolean) } : {}) });
    }
    const allowOverwrite = req.body?.overwrite === true;
    const pwWrites = pwPlan.add + (allowOverwrite ? pwPlan.overwrite : 0);
    if (pwWrites) {
      const { runGate } = await import('./bmOnboard.js');
      const { reauth } = await import('./reauth.js');
      const g1 = await runGate(requireSettingsOwner, req);
      if (!g1.ok) return res.status(g1.status).json({ ...g1.body, reason: KEYVAULT_OWNER_ONLY });
      const no = registryWriteRefusal() || bmVaultWriteRefusal(); if (no) return res.status(no.status || 409).json({ ok: false, code: no.code, reason: no.reason });
      if (otpBlank(req)) return res.status(403).json({ ok: false, needOtp: true, reason: '서버 비밀번호를 넣는 저장은 본인 OTP 가 필요합니다 — OTP 6자리를 입력하고 다시 가져오세요.' });
      const g2 = await runGate(reauth, req);
      if (!g2.ok) return res.status(g2.status).json(g2.body);
    }

    let added = 0, overwritten = 0; const failed = []; const skipped = []; let stopped = ''; const keptIds = new Set(); const lostIds = new Set();
    try { for (const row of rows) {
      const verdict = verdictByLine.get(row._line);
      if (verdict?.action === 'error') { failed.push({ line: verdict.line, host: row.host, reason: verdict.reason }); continue; }
      const id = existingId(row.host, row.port, row.username);
      if (id && !allowOverwrite) { skipped.push({ line: row._line, host: row.host, reason: '기존 항목 — 덮어쓰기 미허용(overwrite 확인 필요)' }); continue; }
      const input = { id, name: row.name, host: row.host, port: row.port, username: row.username,
        groups: row.groups, agent: row.agent, dispatch: row.dispatch, mounts: row.mounts, enabled: row.enabled };
      if (row.datacenter) input.datacenterId = resolveDatacenter(row.datacenter) || '';   // v2.915: 빈 칸은 기존 유지(미전달)
      if (row._hasPassword && pwRows && !pwWrites) { failed.push({ line: row._line, host: row.host, reason: '서버는 최대 1,000대까지 등록할 수 있습니다.' }); continue; }   // 게이트를 지나지 않은 비밀번호는 어떤 길로도 저장하지 않는다
      if (row._hasPassword) input.password = row.password; // 비우면 기존 유지(saveBmServer 규칙)
      if (stopped) { failed.push({ line: row._line, host: row.host, reason: stopped }); continue; }
      let r;
      try { r = saveBmServer(input, { src: 'import' }); } catch (e) {
        const f = vaultFailure(e); if (!f) throw e; r = f.body;
        if (r.code === 'registry-write-failed') stopped = '앞 행에서 서버 등록부 파일을 쓰지 못해 저장하지 않았습니다.';   // 같은 까닭으로 남은 행을 하나씩 다시 써 보지 않는다
      }
      if (r.ok) { if (id) overwritten++; else added++; if (r.splitKept && keepsSplit(id)) keptIds.add(String(id)); if (row._hasPassword && inheriting.has(String(id))) lostIds.add(String(id)); }
      else failed.push({ line: row._line, host: row.host, reason: r.reason });
    } } finally {   // 중간에 던져도 이미 바뀐 건수와 손대지 못한 행을 남긴다(재현 — 앞 행만 바뀐 채 500 · 감사는 ‘실패 0’)
      const left = rows.length - added - overwritten - skipped.length - failed.length;
      logAudit({ user: req.user?.username, action: '베어메탈 스토리지 CSV 가져오기', detail: `추가 ${added}·덮어쓰기 ${overwritten}·건너뜀 ${skipped.length}·실패 ${failed.length}${left > 0 ? ` · 처리하지 못한 행 ${left}` : ''}${pwRows ? ` · 비밀번호가 든 행 ${pwRows}` : ''}${keptIds.size ? ` · 이 서버만의 비밀번호는 그대로 둔 서버 ${keptIds.size}` : ''}${lostIds.size ? ` · 물려받지 않게 된 서버 ${lostIds.size}` : ''}`, ip: req.ip || '' });
    }
    res.json({ ok: true, added, overwritten, skipped, failed, total: rows.length, ...(keptIds.size ? { splitKept: keptIds.size } : {}), ...(lostIds.size ? { inheritLost: lostIds.size } : {}), ...(keptIds.size || lostIds.size ? { notes: [keptIds.size ? splitKeptCsvNote(keptIds.size, true) : '', lostIds.size ? lostNote(lostIds, true) : ''].filter(Boolean) } : {}) });
  });

  // 지금 수집 — 진행 중이면 skipped(재진입 가드 공유, net/monitor.runMonitorNow 패턴).
  api.post('/tools/bm-storage/collect', adminOnly, fullScopeOnly, async (req, res) => {
    const r = await bmCollectNow('manual', { demoOnly: isDemoGuest(req.user) }); // v2.720(감사 R1-03·B2-01): 데모 계정은 데모 서버만
    if (r.ok) logAudit({ user: req.user?.username, action: '베어메탈 스토리지 수동 수집', detail: `서버 ${r.servers} · 성공 ${r.okCount} · 오류 ${r.errors}`, ip: req.ip || '' });
    res.status(r.ok ? 200 : 409).json(r);
  });
}
