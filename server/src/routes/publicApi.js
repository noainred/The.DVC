/**
 * `/api/v1/*` — 외부 포탈이 읽는 공개 조회 API (v2.562).
 *
 * ⚠⚠ **내부 라우트를 그대로 노출하지 않는다.** 여기서 응답을 만들 때는 반드시
 * `allowlist.project()` 를 통과시켜 **선언된 필드만** 내보낸다. 내부 스냅샷 객체를
 * `{...row}` 로 펼치면 지금 없는 필드가 나중에 들어오면서 조용히 새고(v2.503 S-3 와 같은
 * 사고), 반대로 내부 필드명이 바뀌면 상대 포탈이 깨진다.
 *
 * ⚠⚠ **이 파일에 있는 것은 전부 GET 이다.** 상태변경은 카탈로그(allowlist.js ACTIONS)에 선언된 동작만, `routes/publicApiActions.js` 의 문 하나로 등록한다 —
 * `test/publicApi2562.test.js` 가 소스에서 이 파일의 `v1.post|put|patch|delete` 가 0 이고 등록된 쓰기 경로가 ACTIONS 와 같음을 고정한다.
 *
 * 범위는 **합성 사용자를 통해 기존 판정이 걸린다**(`publicapi/auth.js`):
 *   `scopedVcenterIds(req.user, snap)` → `null` 이면 제한 없음, Set 이면 그 vCenter 만.
 * ⚠ `null` 을 '빈 집합' 으로 읽지 말 것 — 뒤집으면 전체 범위 키가 아무것도 못 본다.
 *
 * 응답 봉투는 **고정 계약**이다: `{ ok, apiVersion, generatedAt, data, meta }`.
 * ⚠ `meta` 에 범위·상한·잘린 개수를 밝힌다(조용한 상한 금지 — CLAUDE.md 전반 규약).
 */

import express from 'express';
import { store, dsUsageReadable, dsUsedOf, dsUsageUnknownOf, siteInventoryStale, vcAlarmsUnknown } from '../store.js';
import { scopedVcenterIds } from '../auth/scope.js';
import { config } from '../config.js';
import { apiKeyAuth } from '../publicapi/auth.js';
import { setKnownVcenterSource, unknownScopeVcenters } from '../publicapi/keys.js';
import fs from 'node:fs';
import path from 'node:path';
import { endpointAllowed, project, projectAll, ENDPOINTS, GROUPS, ENDPOINT_BY_PATH } from '../publicapi/allowlist.js';
import { buildOpenApi } from '../publicapi/openapi.js';
import { registerActions, writeRate, actionsView, recordUnknownWrite } from './publicApiActions.js';   // 쓰기(선언된 동작만) — 문은 그 파일 하나
import { numOrNull } from '../util/numOrNull.js';
import { vmSumsOf } from '../vcenter/vmSums.js'; // v3.19.2 — VM 할당 합(vmVcpu · vmRamMB)의 '못 읽음' 판정은 내부 /summary 와 같은 코어
import { clusterCountOf } from '../clustercfg/analyze.js'; // v2.743 LEFT-07 — 내부 /summary 와 같은 클러스터 개수
import { msOrNull, vcCollectedAtOf, isMaintenanceVc } from '../publicapi/time.js';
import { unreadVcenterReasons } from '../metrics/unreadVcenters.js';   // 126회차: '지금 값이 아닌 vCenter' 공용 판정(지표 샘플러 · 알림 · /metrics 와 한 벌)
import { isAdminReq, addressMatcher, extendMatcher, maskedNameLabel } from '../auth/addressMask.js';

import { wrapAsyncRouter } from '../util/asyncRoute.js';
import { newRid } from '../perf/requestId.js';   // 결정(56~75) 67 ①: 500 응답의 요청 id(index.js 가 붙이지 않은 경로 — 시험 mount 등)
import { deviceContextOf, buildListCore, runCheck } from '../sanswitch/storagePerfCore.js';   // v2.953 — SAN 스토리지 성능 판정 코어(화면 · 알림 · 보고서와 같은 함수)
import { pageQueryOf, pageOf, vcenterPickOf, rawQueryShapeIssue, hostRows, vmRowsMemo, networkRows, clusterRows, licenseRows, snapshotRowsMemo,
  gpuRows, powerSummary, backupRows, backupJobsPage, cloneJobsPage } from './publicApiRows.js';   // v3.42.0 2차 경로의 행(내부 화면과 같은 판정 함수 — 그 파일 머리말)
export const API_VERSION = 'v1';
/** 목록 응답 상한 — 넘치면 `meta.truncated`·`meta.omitted` 로 **밝힌다**. */
const LIST_MAX = 5000;

const v1 = express.Router();
// v2.574 BUG-03: express 4 는 async 핸들러의 throw 를 잡지 않아 그 요청이 **응답 없이
// 매달린다**(소켓 fd 가 잡힌다). 라우트를 등록하기 **전에** 감싸 전역 에러 핸들러로 보낸다.
// ⚠ 라우트 등록보다 아래로 옮기지 말 것 — 그 뒤에 등록된 것만 보호된다.
wrapAsyncRouter(v1);

/* ── 공용 ─────────────────────────────────────────────────────────────────── */

/**
 * 지금 존재하는 vCenter id — 등록부 ∪ 스냅샷(v2.601 WEB2601-04). 스냅샷만 보면 방금 등록해 아직 수집 전인
 * vCenter 를 '없다' 고 하고, 등록부만 보면 목(mock) 데이터 모드의 vCenter 를 '없다' 고 한다.
 * 둘 다 읽지 못하면 null(= 모른다 — 경고·거절하지 않는다).
 */
// ⚠ `vcenter/registry.js loadRegistry()` 를 쓰지 않는다 — 매 요청 비밀 복호(openSecretsDeep)·손상 보존까지 한다.
//   id 만 필요하므로 파일을 읽기 전용으로 파싱하고 mtime 으로 캐시한다(못 읽으면 스냅샷만 — 조용히 넓히지 않는다).
let _regIds = { mtimeMs: -1, ids: null };
function registryVcenterIds() {
  const file = path.join(config.configDir, 'vcenters.json');
  let st;
  try { st = fs.statSync(file); } catch { return new Set(); }        // 파일 없음 = 등록 0개(읽은 것이다)
  if (st.mtimeMs === _regIds.mtimeMs && _regIds.ids) return _regIds.ids;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const ids = new Set((Array.isArray(parsed?.vcenters) ? parsed.vcenters : []).map((v) => String(v?.id || '')).filter(Boolean));
    _regIds = { mtimeMs: st.mtimeMs, ids };
    return ids;
  } catch { return null; }
}
export function knownVcenterIdsNow(snap = store.get()) {
  const ids = new Set();
  let read = false;
  const reg = registryVcenterIds();
  if (reg) { for (const id of reg) ids.add(id); read = true; }
  if (snap && Array.isArray(snap.vcenters)) { for (const v of snap.vcenters) if (v?.id) ids.add(String(v.id)); read = true; }
  return read ? ids : null;
}
setKnownVcenterSource(() => knownVcenterIdsNow());

function envelope(res, apiPath, data, meta = {}) {
  return res.json({
    ok: true,
    apiVersion: API_VERSION,
    endpoint: apiPath,
    generatedAt: Date.now(),
    data,
    meta,
  });
}

/**
 * v2.604 AUTHZ-2604-01: 스토리지 장비 이름이 관리 주소(IP·호스트명)이면 가린다 — 내부 비-admin 라우트
 * (`/tools/storage` 의 `maskDeviceAddress`, v2.599 AUTHZ-2599-03)와 같은 기준. 키의 합성 사용자는
 * `role:'viewer'`(publicapi/auth.js)라 비-admin 규칙을 따른다. 이름 대신 `maskedNameLabel`(타입 + 내부 id)이고
 * 키 집합은 그대로다(투사 계약 — 필드를 지우지 않는다). 등록부를 못 읽으면 IP·IPv6 리터럴 판정만 한다.
 * @returns {Promise<(row:{deviceId?:string,type?:string,name?:string}) => string|null>} 가린 이름(가릴 필요 없으면 null)
 */
async function storageNameMasker() {
  let devs = [];
  try { devs = (await import('../storage/registry.js')).listDevices() || []; } catch { devs = []; }
  const hostById = new Map(devs.filter((d) => d && d.id).map((d) => [String(d.id), typeof d.host === 'string' ? d.host : '']));
  const base = addressMatcher(devs.map((d) => d?.host).filter((h) => typeof h === 'string' && h));
  return (row) => {
    const own = hostById.get(String(row?.deviceId || ''));
    const match = own ? extendMatcher(base, [own]) : base;
    return match(row?.name) ? maskedNameLabel({ type: row?.type, deviceId: row?.deviceId }) : null;
  };
}

/**
 * 126회차(공통 스윕 — 수집이 멈춘 vCenter 의 마지막 값): 범위 안에서 **지금 값이 아닌** vCenter 의 표지(meta 조각).
 *   store 는 수집이 멈춘 vCenter(점검중 · 수집 실패 이월 · 담당 엣지의 보고 끊김)의 마지막 인벤토리를 계속 서빙한다 — 그 데이터스토어 용량 · 경보 · 합계가
 *   이 응답에 그대로 실린다. 예전에는 그 사실이 `/inventory/vcenters` · `/inventory/collection` 에만 있어 용량 · 경보만 읽는 소비자는 알 길이 없었고,
 *   점검중 vCenter 는 그 두 경로에도 '낡았다' 는 표지가 없었다. 판정은 공용 `metrics/unreadVcenters.js`(사본 금지). 인벤토리가 비어 행이 없는
 *   vCenter(장기 장애 · 첫 캐시 없음)도 여기 든다 — 행이 없는 것은 '0 개' 가 아니다.
 */
function notCurrentMetaOf(snap, inScope) {
  const ids = [...unreadVcenterReasons(snap).keys()].filter((id) => inScope(id));
  return { notCurrentVcenters: ids.length, notCurrentVcenterIds: ids };
}
const NOT_CURRENT_NOTE = (n) => (n ? ` 수집이 멈춘 vCenter ${n}곳(점검중 · 접속 실패 · 엣지 보고 끊김 — notCurrentVcenterIds)의 값은 마지막으로 읽은 값이고 지금 값이 아닙니다(행이 없으면 0 이 아니라 모르는 것입니다).` : '');

/** 상한 적용 + 잘린 사실 표기. */
function capped(rows) {
  const all = Array.isArray(rows) ? rows : [];
  if (all.length <= LIST_MAX) return { rows: all, meta: { count: all.length, truncated: false, omitted: 0, limit: LIST_MAX } };
  return { rows: all.slice(0, LIST_MAX), meta: { count: LIST_MAX, truncated: true, omitted: all.length - LIST_MAX, limit: LIST_MAX } };
}

/**
 * 허용 목록 게이트 + 스냅샷·범위 준비.
 * ⚠ 게이트를 핸들러마다 손으로 쓰면 한 곳을 빠뜨린다 — 이 래퍼를 반드시 쓸 것.
 */
/** 결정(56~75 남긴 것) 67 ①: 공개 API 500 의 외부 문구(원문 없음 — 요청 id 로 서버 로그와 대조). */
export const publicInternalReason = (rid) => `내부 오류 — 요청 id ${String(rid || '').slice(0, 64) || '—'}(포탈 관리자에게 이 id 와 시각을 알려 주세요).`;

/**
 * 120회차(114 F7 반증 — 재현): 범위 키의 vCenter 가 **전부** 등록돼 있지 않은가(scope-empty) — 게이트(guarded)와 자기점검(GET /)이 같은 판정을 쓴다.
 *   114회차는 자기점검의 allowed 를 endpointAllowed 하나로 맞췄지만 게이트에는 403 이 하나 더 있었다(scope-empty) — 그 키의 자기점검은 여전히
 *   allowed:true 인데 실제 호출은 전부 403 이었다. 존재 여부를 모르면(unknown == null) 비었다고 하지 않는다(게이트와 같게).
 * @param {Set<string>} allowed  범위 vCenter id(null 이 아닌 것만 넘긴다)
 */
function scopeUnknownOf(allowed, snap) {
  const unknown = unknownScopeVcenters([...allowed], knownVcenterIdsNow(snap));
  return { unknown, empty: !!(unknown && allowed.size > 0 && unknown.length === allowed.size) };
}

function guarded(apiPath, handler) {
  return (req, res) => {
    const gate = endpointAllowed(req.apiKey, apiPath);
    if (!gate.ok) {
      return res.status(gate.code === 'unknown-endpoint' ? 404 : 403)
        .json({ ok: false, error: gate.code, code: gate.code, reason: gate.reason, endpoint: apiPath });
    }
    const snap = store.get();
    /*
     * ⚠ '수집 전' 과 '실패' 를 구분한다(v2.509 규약) — 빈 배열로 '없다' 고 말하지 않는다.
     * v3.42.0(반증 B-1 — 재현): v2.675 부터 첫 병합 전에 **골격 스냅샷**(store.publishSkeleton — initial:true · 인벤토리 없음)이 먼저 게시돼
     *   `!snap` 만 보던 이 503 이 사실상 사라졌다 — 첫 수집 동안 전 경로가 200 + 0 · 빈 배열을 줬다(문서 §5 · OpenAPI 는 503 을 약속). 골격이면 503 이고,
     *   수집 상태 경로(servesSkeleton — pending 수가 값 자체)만 답한다.
     */
    //   재확인(R-1 · R-2): vCenter 인벤토리가 원천인 경로(scoped)만 — 스토리지 · SAN · 부품 장애 · 전력은 vCenter 첫 병합과 무관하다. 골격 게시 전
    //   (생성자의 빈 스냅샷 · 기동 때부터 등록부 읽기 오류)도 첫 병합 전이다(store.beforeFirstCollection — 정체성 판정).
    const beforeFirstMerge = !snap || snap.initial === true || store.beforeFirstCollection?.() === true;
    if (!snap || (beforeFirstMerge && gate.endpoint.scoped === true && gate.endpoint.servesSkeleton !== true)) {
      return res.status(503).json({ ok: false, error: 'not-collected', code: 'not-collected',
        reason: '첫 수집이 아직 끝나지 않았습니다 — 잠시 뒤 다시 시도하세요(수집 진행은 GET /inventory/collection).' });
    }
    const allowed = scopedVcenterIds(req.user, snap);   // null = 제한 없음
    const inScope = (vcId) => allowed == null || allowed.has(vcId);
    const fields = gate.endpoint.fields;
    const scopeMeta = { scopedToVcenters: allowed == null ? null : [...allowed].length };
    /*
     * ⚠⚠ v2.601 WEB2601-04 — 범위의 vCenter 가 **전부** 존재하지 않으면(오타·삭제) 그 키는 아무것도 볼 수 없다.
     *   예전에는 합계 0·빈 목록을 ok:true 로 줘 상대 포탈이 '자원 0개' 로 읽었다(v2.509 '없다' 와 '못 본다' 구분).
     *   403 `scope-empty` 로 거절한다(키는 유효하고 인가가 빈 것 — no-groups 와 같은 등급). 일부만 없으면 진행하고
     *   개수를 밝힌다. 존재 여부를 **모르면**(등록부·스냅샷 둘 다 못 읽음) 거절하지 않는다.
     */
    if (allowed != null) {
      const { unknown, empty } = scopeUnknownOf(allowed, snap);   // 120회차: 자기점검(GET /)과 같은 판정 하나
      if (empty) {
        return res.status(403).json({ ok: false, error: 'scope-empty', code: 'scope-empty', endpoint: apiPath,
          reason: `이 키의 범위 vCenter ${unknown.length}곳이 전부 등록돼 있지 않습니다(삭제됐거나 id 가 틀렸습니다) — 설정 › 연동 키에서 범위를 고쳐야 합니다.` });
      }
      if (unknown && unknown.length) scopeMeta.scopeUnknownVcenters = unknown.length;
    }
    /*
     * ⚠⚠ **async 핸들러의 throw 를 반드시 잡는다** — express 4 는 그것을 잡지 않아 요청이
     *   응답 없이 **매달린다**(v2.548 S1 에서 실측한 hang). `Promise.resolve().then()` 으로
     *   감싸면 동기 throw 와 async reject 를 **한 경로에서** 받는다.
     *   ⚠ `try { return handler(...) } catch` 만 두면 async reject 를 놓친다.
     */
    Promise.resolve()
      .then(() => handler({ req, res, snap, inScope, fields, scopeMeta, apiPath }))
      .catch((e) => {
        /*
         * 결정(56~75 남긴 것) 67 ①: 외부 포탈로 나가는 reason 에 내부 예외 원문(SQLite · TypeError 문구 — 최대 200자)을 싣지 않는다.
         *   일반 문구 + 요청 id(응답 requestId · X-Request-Id 헤더 — index.js 가 /api 요청마다 붙인다)만 주고, 원문은 서버 로그에만 남겨 요청 id 로 대조한다.
         */
        const rid = String(req.reqId || '') || newRid();
        try { console.error(`[public-api] 500 ${apiPath} 요청 id ${rid} 키 ${String(req.apiKey?.fp || '').slice(0, 16) || '—'}: ${e?.stack || e}`); } catch { /* 로깅 실패가 응답을 막지 않게 */ }
        if (res.headersSent) return;   // 이미 보낸 뒤의 오류는 덮어쓰지 않는다
        res.status(500).json({ ok: false, error: 'internal', code: 'internal', requestId: rid,
          reason: publicInternalReason(rid) });
      });
  };
}

/* ── 카탈로그(키 없이도 볼 수 있어야 유용한가? 아니다 — 키를 요구한다) ────────── */

v1.use(apiKeyAuth());
v1.use(writeRate());   // 조회가 아닌 요청 전부 — 조회 상한과 다른 통

/** 이 키로 무엇을 쓸 수 있는지 — 상대 포탈이 스스로 확인하는 자기점검 경로. */
v1.get('/', (req, res) => {
  const mine = new Set(req.apiKey?.groups || []);
  // 120회차(재현): 범위의 vCenter 가 전부 등록돼 있지 않은 키는 게이트가 모든 경로를 403 scope-empty 로 거절한다 — 자기점검도 그렇게 말한다.
  //   첫 수집 전(snap 없음 — 게이트는 503 not-collected)에는 판정하지 않는다.
  const snap = store.get();
  const scope = snap ? scopedVcenterIds(req.user, snap) : null;
  const scopeEmpty = scope != null && scopeUnknownOf(scope, snap).empty;
  envelope(res, '/', {
    key: { name: req.apiKey?.name || '', groups: [...mine], fp: req.apiKey?.fp || '', expiresAt: req.apiKey?.expiresAt ?? null },
    groups: GROUPS.map((g) => ({ ...g, allowed: mine.has(g.key) })),
    // 114회차(110 추정 4 — 재현): 경로의 allowed 는 실제 게이트와 **같은 판정 하나**(endpointAllowed)로 낸다. 예전에는 분류만 봐서(mine.has) 범위를 지정한 키에
    //   전체 범위 전용 경로(requiresFullScope — 스토리지 · 부품 장애 · SAN)가 allowed:true 로 나갔다 — 실제 호출은 403 needs-full-scope 인데 아래 문구는
    //   'allowed:false 가 403' 이라고 했다(자기점검이 틀린 답). 안 되는 까닭은 deniedBy 에 싣는다(조치가 다르다 — 분류 켜기 / 범위 없는 키).
    endpoints: ENDPOINTS.map((e) => {
      const gate = endpointAllowed(req.apiKey, e.path);
      const code = gate.ok ? (scopeEmpty ? 'scope-empty' : null) : gate.code;   // 게이트의 순서 그대로(분류 · 전체 범위 전용 → 범위가 빔)
      return { path: e.path, method: e.method, group: e.group, summary: e.summary, fields: e.fields, allowed: !code, ...(code ? { deniedBy: code } : {}) };
    }),
    actions: actionsView(req.apiKey).map(({ name, method, path: p, mode, allowed, deniedBy }) => ({ name, method, path: p, mode, allowed, ...(deniedBy ? { deniedBy } : {}) })),   // 자세한 것은 GET /actions
  }, { note: 'allowed:false 인 항목은 이 키로 403 입니다 — deniedBy 가 까닭입니다(group-denied · no-groups = 설정 › 연동 키에서 분류를 켜야 합니다 · needs-full-scope = vCenter 범위를 지정한 키로는 조회할 수 없는 자원입니다 — 범위 없는 키가 필요합니다 · scope-empty = 이 키의 범위 vCenter 가 전부 등록돼 있지 않습니다 — 설정 › 연동 키에서 범위를 고쳐야 합니다).' });
});

/** OpenAPI 3.1 — 이 키가 쓸 수 있는 것만 담는다(없는 경로를 문서로 알려주지 않는다). */
v1.get('/openapi.json', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(buildOpenApi({ groups: req.apiKey?.groups || [], key: req.apiKey, baseUrl: `${req.protocol}://${req.get('host')}/api/${API_VERSION}` }));
});

/* ── inventory ────────────────────────────────────────────────────────────── */

/**
 * v3.19.2: /inventory/summary 의 VM 할당 합 — 내부 /summary 와 같은 판정 코어(vcenter/vmSums.js · 템플릿 포함).
 * 못 읽은 cpuCount · memMB(null · '')는 0 으로 더하지 않고 센다: 합은 읽은 VM 만(값 · 타입은 예전 그대로 — 수),
 * 못 읽어 뺀 VM 수는 vmVcpuUnknown · vmRamUnknown(vmStorageUnknown 과 같은 규약).
 * ⚠ VM 을 하나도 못 읽었을 때 내부 /summary 는 null 을 주지만 여기는 계약(수)을 지켜 0 이다 — 소비자는
 *   vmVcpuUnknown === vms 로 '모름' 을 가린다(docs/API-PUBLIC.md).
 * ⚠ 핸들러 밖에 둔 이유: scripts/api-doc.mjs 스캐너는 guarded(...) 인자를 3000자까지만 읽는다 — 핸들러 본문에 긴 주석을 더하면 문서 생성이 실패한다.
 */
function vmAllocFields(vms) {
  const s = vmSumsOf(vms, { includeTemplates: true });
  return { vmVcpu: s.vcpu, vmRamMB: s.memMB, vmVcpuUnknown: s.vcpuUnknown, vmRamUnknown: s.memUnknown };
}

v1.get('/inventory/summary', guarded('/inventory/summary', ({ res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const vcs = (snap.vcenters || []).filter((v) => inScope(v.id));
  const ids = new Set(vcs.map((v) => v.id));
  const hosts = (snap.hosts || []).filter((h) => ids.has(h.vcenterId));
  const vms = (snap.vms || []).filter((v) => ids.has(v.vcenterId));
  const dss = (snap.datastores || []).filter((d) => ids.has(d.vcenterId));
  const nets = (snap.networks || []).filter((n) => ids.has(n.vcenterId));
  const dssR = dss.filter((d) => d && dsUsageReadable(d));
  const sum = (arr, fn) => arr.reduce((a, x) => a + (numOrNull(fn(x)) || 0), 0);
  /*
   * ⚠ 이 합계는 내부 `/summary` 와 **같은 값이어야 한다**. 집계가 그 라우트 안에 인라인으로
   *   있어 꺼내 쓸 함수가 없으므로, `test/publicApi2562.test.js` 가 두 값을 대조해 고정한다 —
   *   갈라지면 CI 가 깨진다(중복 구현이 조용히 어긋나는 것을 막는 유일한 수단).
   */
  const row = {
    vcenters: vcs.length,
    hosts: hosts.length,
    vms: vms.length,
    vmsPoweredOn: vms.filter((v) => v.powerState === 'POWERED_ON').length,
    templates: vms.filter((v) => v.template).length,
    datastores: dss.length,
    networks: nets.length,
    // v2.743(감사 LEFT-07): 내부 /summary 와 같은 함수 — 클러스터 묶음 키 수('standalone' 은 세지 않고, clusterRef 를 실은 vCenter 는
    //   같은 이름 다른 클러스터를 따로 센다). 예전 `${vcenterId}/${cluster}` 이름 셈보다 작거나 같다.
    clusters: clusterCountOf(hosts),
    cpuCores: sum(hosts, (h) => h.cpuCores),
    cpuTotalMhz: sum(hosts, (h) => h.cpuTotalMhz),
    cpuUsedMhz: sum(hosts, (h) => h.cpuUsageMhz),
    memTotalMB: sum(hosts, (h) => h.memTotalMB),
    memUsedMB: sum(hosts, (h) => h.memUsageMB),
    // v2.632(감사 AX2-2632-01·AX1-2632-06): 내부 /summary(v2.631)와 같은 기준 — 사용량을 읽은 DS 만 용량·사용 양쪽에
    //   넣는다(사용량 미상 DS 를 사용 0 으로 더하면 소비자가 계산하는 사용률이 낮아지는 거짓). freeGB 만 있는 DS 는
    //   dsUsedOf 로 되돌린다. 설치 용량 전체는 storageCapacityAllGB, 뺀 DS 수는 datastoresUsageUnknown 로 밝힌다.
    storageCapacityGB: sum(dssR, (d) => d.capacityGB),
    storageUsedGB: sum(dssR, dsUsedOf),
    storageCapacityAllGB: sum(dss, (d) => d.capacityGB),
    datastoresUsageUnknown: dss.filter(dsUsageUnknownOf).length,
    ...vmAllocFields(vms),   // v3.19.2: vmVcpu · vmRamMB(읽은 VM 만) + vmVcpuUnknown · vmRamUnknown
    // v2.727(감사 C-01): storageGB 는 v2.719 부터 못 읽으면 null — 합은 읽은 VM 만이고(sum 이 null 을 건너뛴다) 뺀 수를
    //   vmStorageUnknown 으로 밝힌다(내부 /summary allocation.vmStorageUnknown · datastoresUsageUnknown 과 같은 규약).
    vmProvisionedGB: sum(vms, (v) => v.storageGB),
    vmStorageUnknown: vms.filter((v) => numOrNull(v.storageGB) == null).length,
  };
  // 126회차: 합계에는 수집이 멈춘 vCenter 의 마지막 값이 섞여 있다(내부 /summary 와 같은 합 — 값은 그대로 두고 표지만 싣는다).
  const nc = notCurrentMetaOf(snap, inScope);
  return envelope(res, apiPath, project(row, fields), { ...scopeMeta, collectedAt: msOrNull(snap.generatedAt), ...nc, ...(nc.notCurrentVcenters ? { note: NOT_CURRENT_NOTE(nc.notCurrentVcenters).trim() } : {}) });
}));

/**
 * v2.732(점검 2회차 B2-01): vCenter 행의 수집 시각 — **실제로 그 값을 받은 시각**이고 지어내지 않는다.
 *  · 위임(site) vCenter → 담당 엣지의 push 를 중앙이 받은 시각(`receivedAt`). 아직 받은 적 없으면 null.
 *  · 접속 실패로 마지막 정상 값을 이월 중인 직접 수집 vCenter → 그 정상 수집 시각(`staleSince`).
 *  · 그 밖(직접 수집 정상) → 예전처럼 스냅샷 시각.
 * 예전에는 vCenter 객체에 **없는 필드**(`collectedAt` — 수집기 grep 0건)를 읽어 언제나 스냅샷 시각이었고, 담당 엣지가
 * 3일 전에 멈춘 vCenter 도 '방금 수집' 으로 나갔다(문서는 'generatedAt 과 collectedAt 의 차이가 데이터의 나이' 라고 안내한다).
 * ⚠ `snap.generatedAt` 은 ISO 문자열이다(`store.js`) — msOrNull 로 epoch ms 로 통일한다.
 */
// v2.771(R6-F3-5): export 는 회귀 테스트(audit2771e)가 직접 부르기 위해서다. 130회차: 본체는 publicapi/time.js 로 옮겼다 — VM 내보내기(vcenter/vmExport.js)가
//   같은 판정으로 '인벤토리를 읽은 시각' 을 말해야 하는데 도메인은 routes/ 를 import 할 수 없다(arch2579 ①). 판정은 그 파일 하나다(사본 금지).
export { vcCollectedAtOf };

v1.get('/inventory/vcenters', guarded('/inventory/vcenters', ({ res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const rows = (snap.vcenters || []).filter((v) => inScope(v.id)).map((v) => {
    const cnt = (arr, k) => (arr || []).reduce((a, x) => a + (x[k] === v.id ? 1 : 0), 0);
    return {
      id: v.id, name: v.name, status: v.status || null, version: v.version || null,
      hosts: cnt(snap.hosts, 'vcenterId'), vms: cnt(snap.vms, 'vcenterId'),
      datastores: cnt(snap.datastores, 'vcenterId'),
      // v2.732(B2-05): 경보를 조회하지 않은 vCenter(REST 폴백)의 0 건은 '0 건' 이 아니라 '모른다' — null.
      //   내부 알림 엔진·일일 헬스체크·웹 카드와 같은 판정(store.vcAlarmsUnknown). 개수는 meta.alarmsUnknownCount.
      alarms: vcAlarmsUnknown(v) ? null : cnt(snap.alarms, 'vcenterId'),
      collectedAt: vcCollectedAtOf(v, snap),
      // v2.732(B2-01): 이 행의 값이 낡았는가 — 담당 엣지의 push 가 기준 시간을 넘긴 위임 vCenter(status 는 엣지가 마지막으로
      //   보낸 값 그대로) 또는 접속 실패로 마지막 정상 값을 이월 중인 vCenter(status unreachable).
      // 126회차: 점검중도 직전 캐시(지금 값이 아니다) — 상태만으로는 소비자가 '값이 얼어 있다' 를 알 수 없었다.
      stale: v.stale === true || isMaintenanceVc(v),
    };
  });
  const c = capped(rows);
  const staleCount = rows.filter((r) => r.stale).length;
  const alarmsUnknownCount = rows.filter((r) => r.alarms == null).length;
  return envelope(res, apiPath, projectAll(c.rows, fields), {
    ...scopeMeta, ...c.meta, staleCount, alarmsUnknownCount,
    note: 'stale:true 인 행은 지금 값이 아닙니다 — collectedAt 이 그 값을 받은 시각입니다(점검중이라 그 시각을 모르면 null). alarms:null 은 경보를 조회하지 않은 vCenter(0 건이 아닙니다).',
  });
}));

v1.get('/inventory/collection', guarded('/inventory/collection', ({ res, snap, inScope, fields, scopeMeta, apiPath }) => {
  /*
   * ⚠⚠ '첫 수집 중'(pending)과 '접속 실패'(unreachable)를 **합치지 말 것** — 조치가 정반대다
   *   (v2.509 규약. pending 은 기다리면 되고 unreachable 은 기다려도 안 된다).
   * ⚠ 상태값은 `/health`(`overviewNsx.js:88`)와 **같은 정확 비교**를 쓴다 — 추측 정규식으로
   *   분류하면 두 경로가 다른 수를 말한다.
   */
  // v2.599(AUTHZ-2599-04): 범위 제한 키에는 **그 범위 vCenter 만** 센다. 예전에는 전 함대 개수·상태 분포를 줬다 —
  //   내부 /health 는 v2.583 부터 사용자 범위로 센다('같은 기준' 이라는 주석이 거짓이 돼 있었다). meta.scopedToVcenters 가 밝힌다.
  const vcs = (snap.vcenters || []).filter((v) => inScope(v.id));
  const by = (st) => vcs.filter((v) => v.status === st).length;
  const row = {
    registered: vcs.length,
    connected: by('connected'),
    pending: by('pending'),
    unreachable: by('unreachable'),
    maintenance: by('maintenance'),
    // v2.732(B2-01): 담당 엣지의 push 가 기준 시간을 넘긴 위임 vCenter 수 — 위 상태 개수와 **겹치는 별도 축**이다(대개 connected 로
    //   함께 세어진다). 내부 /health vcentersStale 과 같은 판정(store.siteInventoryStale). 직접 수집의 접속 실패 이월은 unreachable 로 센다.
    stale: vcs.filter(siteInventoryStale).length,
    // v3.42.0(반증 재확인 D-1): 첫 병합을 마쳤는가 — false 인 동안 vCenter 범위 경로는 503 not-collected 다(pending 수와 다르다: 첫 병합 뒤에도
    //   새로 등록했거나 엣지 보고를 기다리는 vCenter 는 pending 으로 남는다).
    firstCollectionDone: !(snap.initial === true || store.beforeFirstCollection?.() === true),
    generatedAt: msOrNull(snap.generatedAt),
    source: snap.source || null,
    intervalMs: numOrNull(config.pollIntervalMs),
  };
  return envelope(res, apiPath, project(row, fields), {
    ...scopeMeta,
    note: 'pending 은 첫 수집이 끝나지 않은 것이고 unreachable 은 접속 실패입니다 — 조치가 다릅니다. '
      + 'stale 은 담당 엣지의 보고가 끊겨 마지막으로 받은 값을 보여 주는 위임 vCenter 수입니다(상태 개수와 겹칩니다).',
  });
}));

/* ── capacity ─────────────────────────────────────────────────────────────── */

v1.get('/capacity/datastores', guarded('/capacity/datastores', ({ res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const rows = (snap.datastores || []).filter((d) => inScope(d.vcenterId)).map((d) => {
    const cap = numOrNull(d.capacityGB); const used = numOrNull(d.usedGB);
    return {
      id: d.id, vcenterId: d.vcenterId, name: d.name, type: d.type || null,
      capacityGB: cap, usedGB: used,
      freeGB: cap != null && used != null ? Math.max(0, cap - used) : null,
      // ⚠ 0 으로 나누지 않는다 — 용량이 0 이거나 미상이면 퍼센트는 null 이다(지어내지 않는다).
      usedPct: cap != null && cap > 0 && used != null ? Math.round((used / cap) * 1000) / 10 : null,
    };
  });
  const c = capped(rows);
  const nc = notCurrentMetaOf(snap, inScope);   // 126회차: 수집이 멈춘 vCenter 의 용량은 마지막 값이다(행은 그대로 — 표지만)
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta, ...nc, ...(nc.notCurrentVcenters ? { note: NOT_CURRENT_NOTE(nc.notCurrentVcenters).trim() } : {}) });
}));

v1.get('/capacity/storage', guarded('/capacity/storage', async ({ req, res, fields, apiPath }) => {
  /*
   * ⚠ 목록은 **로컬 + 엣지 push 분** 둘을 합쳐야 한다(`routes/api/storageMon.js:48` 과 같은 조합).
   *   로컬만 쓰면 위임 법인의 장비가 통째로 빠져 '장비가 없다' 는 거짓이 된다.
   */
  const [{ localSnapshots }, { edgeStorageSnapshots }] = await Promise.all([
    import('../storage/store.js'),
    import('../central/storageEdge.js'),
  ]);
  // v2.599(EDGE2599-02): 같은 deviceId 가 로컬·엣지(또는 재배정 직후 두 엣지)에 함께 있으면 **최신 collectedAt 하나**만 —
  //   내부 /tools/storage 와 같은 판정 하나(`storage/latestSnapshots.js`). 예전에는 그대로 이어 붙여 같은 장비가 두 행이었다.
  const { latestByDevice } = await import('../storage/latestSnapshots.js');
  const hide = !isAdminReq(req);
  const maskName = hide ? await storageNameMasker() : () => null;
  let namesHidden = 0;
  let capacityUnread = 0;
  const rows = latestByDevice([localSnapshots() || [], edgeStorageSnapshots() || []]).map((s2) => {
    /*
     * v2.732(점검 2회차 B2-04): 수집 실패 스냅샷(emptySnapshot 그대로 — capacity 0/0)과 용량 섹션이 없는 장비(VPLEX 등)의 0 은
     *   '0 바이트' 가 아니라 **못 읽음** 이다. 예전에는 totalBytes:0 · usedBytes:0 · usedUnknown:false 로 나가 외부 포탈이 그 장비를
     *   '용량 0 · 사용 0(읽음)' 으로 적재했다. 내부 Overview(`overviewCards.js storageCapacityTotals`)와 **같은 판정** —
     *   `!(total > 0) || ok === false` 면 용량·사용량·사용률을 null 로 두고 usedUnknown:true. 개수는 meta.capacityUnreadCount.
     */
    const total0 = numOrNull(s2.capacity?.totalBytes);
    const capRead = total0 != null && total0 > 0 && s2.ok !== false;
    if (!capRead) capacityUnread += 1;
    const total = capRead ? total0 : null;
    const used = capRead ? numOrNull(s2.capacity?.usedBytes) : null;
    const name0 = s2.name || s2.deviceId;
    const masked = maskName({ deviceId: s2.deviceId, type: s2.type, name: name0 });
    if (masked) namesHidden += 1;
    return {
      deviceId: s2.deviceId, name: masked || name0, type: s2.type || null,
      totalBytes: total, usedBytes: used,
      // ⚠ 0 으로 나누지 않고, 사용량이 미상이면 퍼센트도 null 이다(지어내지 않는다).
      usedPct: total != null && total > 0 && used != null ? Math.round((used / total) * 1000) / 10 : null,
      // ⚠ v2.561 규약 — 읽지 못한 사용량은 **null** 이고 0 으로 채우지 않는다. 그 사실을 밝힌다.
      usedUnknown: used == null,
      collectedAt: msOrNull(s2.collectedAt),
    };
  });
  const c = capped(rows);
  const unknown = c.rows.filter((r) => r.usedUnknown).length;
  return envelope(res, apiPath, projectAll(c.rows, fields), {
    ...c.meta, usedUnknownCount: unknown,
    // v2.732(B2-04): 용량 자체를 읽지 못한 장비 수(수집 실패·용량 섹션 없음) — usedUnknownCount 에 포함된다.
    capacityUnreadCount: capacityUnread,
    // v2.604 AUTHZ-2604-01: 관리 주소와 같은 이름을 가린 개수 — 조용히 바꾸지 않는다.
    ...(hide ? { namesHidden } : {}),
    note: (unknown
      ? `사용량을 읽지 못한 장비 ${unknown}대는 usedBytes 가 null 입니다 — 0 으로 채우지 않았습니다.`
      : '사용량을 읽지 못한 장비는 usedBytes 가 null 로 나갑니다(0 으로 채우지 않습니다).')
      + (capacityUnread
        ? ` 그중 용량을 읽지 못한 장비 ${capacityUnread}대(수집 실패·용량 미수집)는 totalBytes 도 null 입니다.`
        : ''),
  });
}));

/** v2.681(R2D-03): 등록 장비 id 목록 — 등록부를 못 읽으면 null(퇴역 판정을 하지 않는다). */
async function storageKnownIds() {
  const reg = await import('../storage/registry.js').catch(() => null);
  try {
    if (typeof reg?.listDevices !== 'function' || reg.registryLoadError?.()) return null;
    return reg.listDevices().map((d) => d.id);
  } catch { return null; }
}

/**
 * v2.682(R3A-07): 이 장비가 meta 의 합계 기준에서 빠졌는가 — 'retired'(등록 해제) | 'stale'(장기 미관측) | null(합계에 든다).
 * 행은 그대로 싣는다(이력·증가량은 그 장비 기준으로 유효). meta.staleCount·retiredCount 가 어느 행인지 이 필드로 알 수 있다.
 * (헬퍼로 뺀 이유: 라우트 본문이 길어지면 scripts/api-doc.mjs 가 인자 목록을 읽지 못한다.)
 */
function excludedFromTotalsOf(d) { return d.retired ? 'retired' : (d.stale ? 'stale' : null); }
/**
 * v2.682(R3A-07): unknownUsedCount 는 합계 기준(excludedFromTotals 가 null 인 행) 중 사용량을 못 읽은 수다 — 행의
 * unknownUsed:true 개수와 다를 수 있다(제외 장비도 행에는 있다). 행 기준 개수는 unknownUsedRows 로 따로 싣는다.
 * v2.681: staleCount·retiredCount = 합계 기준에서 빠진 장비 수(장기 미관측 / 등록 해제). 장비 행은 그대로 실린다.
 */
/**
 * v2.604(COL-2604-01 후속): 내부 화면과 같은 기준 — 반올림 표기 용량 장비의 해상도를 growthMatrix meta 로 넘긴다.
 * (v2.733: 라우트 본문에서 헬퍼로 뺐다 — 본문이 길어지면 scripts/api-doc.mjs 가 인자 목록을 읽지 못한다.)
 */
async function storageApproxMeta() {
  const meta = new Map();
  const [st, se] = await Promise.all([import('../storage/store.js').catch(() => null), import('../central/storageEdge.js').catch(() => null)]);
  for (const s2 of [...(st?.localSnapshots?.() || []), ...(se?.edgeStorageSnapshots?.() || [])]) {
    const id = s2?.deviceId || s2?.id;
    if (id && s2.extra?.capacityApprox && typeof s2.extra.capacityApprox === 'object') meta.set(id, { capacityApprox: s2.extra.capacityApprox });
  }
  return meta;
}
/**
 * v2.733(C2-03): 장비 행의 기간별 **실제 비교 구간(일)** — 요청한 날짜에 수집이 없으면 더 이른 날과 비교하므로 요청 기간보다 길 수 있다.
 * 증가량이 null 인 칸은 null(비교하지 않았다). 이 값이 meta.maxSpanDays 를 넘는 칸은 요청 기간보다 크게 긴 증가라 포탈 합계에서 뺀다.
 */
function growthSpanDaysOf(d, periods) {
  return Object.fromEntries(periods.map((p) => {
    const g = d.growth?.[p.key];
    return [p.key, g?.bytes == null ? null : (g.spanDays ?? null)];
  }));
}
/**
 * v2.733(C2-03): 합계 기준(countsBasis 'totals')의 구간 판정 — maxSpanDays(기간별 한계) · inexactCount(한계를 넘어 합계에서 뺀 장비 수).
 * 공개 API 는 합계를 싣지 않으므로, 상대 포탈이 행을 더할 때 같은 기준을 쓸 수 있게 한계와 개수를 밝힌다.
 */
function storageGrowthSpanMeta(m, periods) {
  return {
    maxSpanDays: Object.fromEntries(periods.map((p) => [p.key, m.totals?.growth?.[p.key]?.maxSpanDays ?? null])),
    inexactCount: Object.fromEntries(periods.map((p) => [p.key, m.totals?.growth ? (m.totals.growth[p.key]?.inexact ?? 0) : null])),
    spanNote: '요청한 날짜에 수집이 없으면 더 이른 날과 비교합니다 — growthSpanDays 가 maxSpanDays 를 넘는 칸은 요청 기간보다 긴 구간의 증가이므로 기간 합계에 더하지 마세요(포탈 화면 합계는 뺍니다).',
  };
}
function storageGrowthCounts(out, m, knownIds) {
  return {
    unknownUsedCount: m.totals?.unknownUsed ?? null,
    unknownUsedRows: out.filter((r) => r.unknownUsed).length,
    countsBasis: 'totals',
    staleCount: m.totals?.staleDevices ?? null,
    retiredCount: knownIds ? (m.totals?.retiredDevices ?? null) : null,
  };
}

v1.get('/capacity/storage-growth', guarded('/capacity/storage-growth', async ({ req, res, fields, apiPath }) => {
  const db = await import('../storage/db.js').catch(() => null);
  const g = await import('../storage/growth.js').catch(() => null);
  if (!db || !g) return res.status(503).json({ ok: false, error: 'unavailable', code: 'unavailable', reason: '증가량 모듈을 불러올 수 없습니다.' });
  /*
   * ⚠⚠ **`normalizePeriods` 는 배열이 아니라 `{periods, dropped}` 를 돌려준다**
   *   (`storage/growth.js:43`). v2.562 초판이 반환값을 그대로 `periods` 로 넘겨
   *   `periods.map is not a function` 으로 **이 경로가 통째로 500** 이었다(실측).
   *   버린 기간 수(`dropped`)도 응답에 밝힌다 — 조용히 버리지 않는다.
   */
  const { periods, dropped } = g.normalizePeriods([1, 7, 30]);
  const rows = await db.dailySeries(null, 0);
  const meta = await storageApproxMeta();
  // v2.681(R2D-03): 내부 화면과 같은 기준 — 오늘 기준(asOfDay)으로 장기 미관측 장비를 가르고, 등록부를 읽을 수 있으면
  //   등록 해제 장비를 '퇴역' 으로 가른다(합계용 — 장비 행은 그대로 싣는다). 등록부를 못 읽으면 퇴역 판정은 하지 않는다.
  const knownIds = await storageKnownIds();
  const m = g.growthMatrix(rows, { periods, meta, asOfDay: db.dayIndex(Date.now()), knownIds });
  // v2.604 AUTHZ-2604-01: 같은 장비 이름이 이 경로에도 실린다(형제 경로가 우회로가 되지 않게 — v2.550.3 규약).
  const hide = !isAdminReq(req);
  const maskName = hide ? await storageNameMasker() : () => null;
  let namesHidden = 0;
  const out = (m.devices || []).map((d) => ({
    deviceId: d.deviceId,
    name: (() => { const mk = maskName({ deviceId: d.deviceId, type: d.type, name: d.name }); if (mk) namesHidden += 1; return mk || d.name; })(),
    usedBytes: d.usedBytes, totalBytes: d.totalBytes,
    observedDays: d.observedDays,
    // 기간별 증가 바이트만 — 내부 growth 객체를 그대로 싣지 않는다(내부 필드가 새지 않게).
    growth: Object.fromEntries(periods.map((p) => [p.key, d.growth?.[p.key]?.bytes ?? null])),
    growthSpanDays: growthSpanDaysOf(d, periods),
    unknownUsed: d.usedBytes == null,
    // v2.604: 반올림 표기 용량이면 그 해상도(바이트) — 이보다 작은 증가는 0 이 아니라 '보이지 않는 것'. 정확하면 null.
    resolutionBytes: d.capacityApprox?.resolutionBytes ?? null,
    excludedFromTotals: excludedFromTotalsOf(d),
  }));
  const c = capped(out);
  return envelope(res, apiPath, projectAll(c.rows, fields), {
    ...c.meta, periods: periods.map((p) => p.key), periodsDropped: dropped,
    approxCount: m.totals?.approxDevices ?? 0,
    ...(hide ? { namesHidden } : {}),
    ...storageGrowthCounts(out, m, knownIds),
    ...storageGrowthSpanMeta(m, periods),
    note: '기준선이 없는 기간은 null 입니다 — 관측이 짧은 구간을 추정으로 메우지 않습니다.',
  });
}));

/* ── faults ───────────────────────────────────────────────────────────────── */

v1.get('/faults/alarms', guarded('/faults/alarms', ({ res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const rows = (snap.alarms || []).filter((a) => inScope(a.vcenterId)).map((a) => ({
    id: a.id, vcenterId: a.vcenterId, entity: a.entity || null, entityType: a.entityType || null,
    name: a.name || null, severity: a.severity || a.status || null,
    triggeredAt: msOrNull(a.triggeredAt),
    // ⚠ 음소거된 알람을 **빼지 않는다** — 빼면 '알람 없음' 이라는 거짓이 된다. 표시만 한다.
    muted: a.muted === true,
  }));
  const c = capped(rows);
  /*
   * v2.732(점검 2회차 B2-05): 경보를 **조회하지 않은** vCenter(REST 폴백) — 그 vCenter 의 행이 없는 것은 '경보 0 건' 이 아니다.
   *   예전에는 meta 가 그 사실을 말하지 않아 외부 포탈이 그 법인을 '경보 없음' 으로 표시했다. 범위 안 vCenter 만 센다.
   */
  const unknownVcIds = (snap.vcenters || []).filter((v) => inScope(v.id) && vcAlarmsUnknown(v)).map((v) => String(v.id));
  const nc = notCurrentMetaOf(snap, inScope);   // 126회차: 수집이 멈춘 vCenter 의 경보는 마지막으로 읽은 목록이다(새 경보 · 해소를 모른다)
  return envelope(res, apiPath, projectAll(c.rows, fields), {
    ...scopeMeta, ...c.meta, mutedCount: c.rows.filter((r) => r.muted).length,
    alarmsUnknownVcenters: unknownVcIds.length,
    alarmsUnknownVcenterIds: unknownVcIds,
    ...nc,
    note: '음소거된 알람도 포함하고 muted:true 로 표시합니다 — 목록에서 빼지 않습니다.'
      + (unknownVcIds.length
        ? ` 경보를 조회하지 않은 vCenter ${unknownVcIds.length}곳(REST 폴백 수집)은 목록에 없습니다 — 0 건이 아니라 모르는 것입니다(alarmsUnknownVcenterIds).`
        : '') + NOT_CURRENT_NOTE(nc.notCurrentVcenters),
  });
}));

v1.get('/faults/parts', guarded('/faults/parts', async ({ req, res, fields, apiPath }) => {
  const pf = await import('../partfault/db.js').catch(() => null);
  if (!pf?.openFaults) {
    return res.status(503).json({ ok: false, error: 'unavailable', code: 'unavailable', reason: '부품 장애 모듈을 불러올 수 없습니다.' });
  }
  const open0 = (await pf.openFaults()) || [];
  /*
   * v2.604 AUTHZ-2604-02: IP 로 등록한 iDRAC 은 deviceKey·partKey 가 곧 관리 IP 다. 내부 `/tools/part-faults` 는
   *   비-admin 에 `maskPartRow`(v2.601 AUTHZ-2601-02)로 불투명 토큰을 주는데 이 경로는 원문을 그대로 줬다.
   *   **같은 함수**를 쓴다(판정 복제 금지 — 두 경로의 토큰이 같아야 상대 포탈이 내부 화면과 대조할 수 있다).
   */
  const hide = !isAdminReq(req);
  let open = open0;
  if (hide) {
    const { maskPartRow, partFaultHosts } = await import('./api/partFaults.js');
    const hosts = await partFaultHosts();
    const match = addressMatcher(hosts);
    open = open0.map((f) => maskPartRow(f, match, hosts));
  }
  /*
   * v2.604 AUTHZ-2604-06: `partfault/db.js rowToPart` 의 필드는 `firstSeenAt`·`holdReason` 이다 — 예전 투사는
   *   `opened_at/openedAt`·`reason` 을 읽어 **모든 행에서 항상 null** 이었다(오류 없이 빈 계약 필드).
   *   옛 이름은 뒤 폴백으로만 남긴다.
   */
  const rows = open.map((f) => ({
    partKey: f.part_key ?? f.partKey ?? null, agent: f.agent ?? null, scope: f.scope ?? null,
    deviceKey: f.device_key ?? f.deviceKey ?? null, kind: f.kind ?? null, partId: f.part_id ?? f.partId ?? null,
    state: f.state ?? null, openedAt: msOrNull(f.firstSeenAt ?? f.first_seen ?? f.opened_at ?? f.openedAt),
    lastSeenAt: msOrNull(f.last_seen_at ?? f.lastSeenAt ?? f.last_seen),
    reason: f.holdReason ?? f.hold_reason ?? f.reason ?? null,
  }));
  const c = capped(rows);
  return envelope(res, apiPath, projectAll(c.rows, fields), {
    ...c.meta,
    ...(hide ? { addressHidden: true } : {}),
    note: "확인 불가(unknown)·빈 슬롯(absent)은 장애로 세지 않습니다 — state 를 그대로 보세요."
      + (hide ? ' 관리 주소(IP)로 된 장비 식별자는 내부 화면과 같은 불투명 토큰(masked-…)으로 가렸습니다(토큰은 포탈 재시작마다 바뀝니다).' : ''),
  });
}));

/* ── v2.953 SAN 스토리지 성능 — 법인 축만(vCenter 범위로 나눌 수 없다 → 허용 목록 `requiresFullScope` 가 게이트에서 403 needs-full-scope · 빈 목록을 주지 않는다 — /capacity/storage 와 같은 규약) ── */
v1.get('/san-storage/arrays', guarded('/san-storage/arrays', async ({ req, res, fields, scopeMeta, apiPath }) => {
  const ctx = await deviceContextOf({ admin: isAdminReq(req), dcQuery: req.query.datacenterId });
  const b = await buildListCore(ctx, null);
  const rows = b.rows.map((r) => ({
    key: r.key, name: r.name, vendor: r.vendor, serial: r.serial || null, datacenterId: r.datacenterId || null, datacenterName: r.datacenterName || null, state: r.state,
    nowBps: r.now?.bps ?? null, nowAt: r.now?.ts ?? null, utilPct: r.utilPct ?? null, avg24Bps: r.avg24 ?? null, peak24Bps: r.peak24 ?? null, delta7dPct: r.delta7d ?? null,
    imbalanceGroup: r.imbalance?.group ?? null, imbalanceRatio: r.imbalance?.ratio ?? null,
    directors: (r.directors || []).filter((d) => d.parsed).length, ports: r.portCount ?? null, switches: (r.switches || []).length,
    storageDeviceId: r.capacity?.deviceId ?? null, capacityPct: r.capacity?.pct ?? null, alertsUnresolved: r.capacity?.alerts ?? null,
    growth30dBytes: r.growth?.bytes30d ?? null, daysToFull: r.growth?.daysToFull ?? null,
  }));
  const c = capped(rows);
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta, computedAt: b.agg7d?.computedAt ?? null, intervalMs: b.st?.intervalMs ?? null,
    hostsExcluded: b.counts?.host ?? null, unit: 'bytesPerSec',
    note: 'nowBps 는 수집 주기 안에서 팹 A/B 표본이 다 모인 마지막 칸(없으면 null — 0 이 아닙니다). growth30dBytes · daysToFull 은 시리얼로 짝 지은 스토리지 장비의 일 롤업(없으면 null).' });
}));
v1.get('/san-storage/check', guarded('/san-storage/check', async ({ req, res, fields, scopeMeta, apiPath }) => {
  const ctx = await deviceContextOf({ admin: isAdminReq(req), dcQuery: req.query.datacenterId });
  const b = await buildListCore(ctx, null);
  const r = await runCheck(b, { signal: null });
  const rows = r.results.map((x) => ({
    key: x.key, name: x.name, datacenterId: x.datacenterId || null, datacenterName: x.datacenterName || null, overall: x.overall, uncheckedCount: x.uncheckedCount ?? 0,
    items: Object.fromEntries(Object.entries(x.items || {}).map(([k, v]) => [k, v.status])),
    arraySideKeys: x.arraySide?.keys || [], arraySideLastSampleAt: x.arraySide?.lastSampleTs ?? null, judgedAt: r.judgedAt,
  }));
  const c = capped(rows);
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta, summary: r.summary, itemLabels: Object.fromEntries((r.items || []).map((i) => [i.k, i.label])),
    note: "unknown 은 '확인 불가'(기준 없음 · 표본 없음 · 짝 없음) — 정상이 아닙니다. 항목 상태 ok · warn · bad · unknown · na." });
}));

/* ── v3.42.0 2차 — 자원 목록 · 점검/준수 · 백업 · 전력/GPU ─────────────────────────────────────────────────────
 * 사용자 요청 '없는 API 추가해줘'(선택: 1차 핵심 조회 · 쓰기는 설계부터 · 전체 검증). 행은 routes/publicApiRows.js 가 내부 화면과 **같은 판정 함수**로 만들고,
 * 여기서는 게이트(guarded) → ?vcenterId 해석 → 투사(project/projectAll) → 봉투만 한다(핸들러 본문이 3000자를 넘으면 api-doc 생성이 실패한다).
 * 새 분류 넷(objects · compliance · backup · resources)은 관리자가 키마다 켜야 열린다 — 기존 분류 키로는 403 group-denied.
 */

/**
 * ?vcenterId 해석 — 실패면 응답을 보내고 null(핸들러는 그대로 return). 범위 밖 · 없는 id 는 같은 404(존재를 흘리지 않는다).
 * @returns {{ id: string|null, inPick: (vcId:string)=>boolean } | null}
 */
function pickedVcenter(req, res, snap, inScope, apiPath) {
  // 원문 쿼리 모양 먼저(반증 A C-2) — 같은 이름 여러 번 · 객체 모양은 400(운영 정규화가 조용히 마지막 값 · 버림으로 바꾸기 전에)
  const shape = rawQueryShapeIssue(req.originalUrl, (ENDPOINT_BY_PATH[apiPath]?.params || []).map((x) => x.name), req.query);   // 재확인 R-3: 그 경로가 받는 인자만 · A: 파싱에서 빠진 인자도
  if (shape) { badQuery(res, apiPath, shape); return null; }
  const p = vcenterPickOf(req.query, inScope, knownVcenterIdsNow(snap));
  if (!p.ok) {
    pickFail(res, p, apiPath);
    return null;
  }
  return { id: p.id, inPick: (vcId) => inScope(vcId) && (!p.id || vcId === p.id) };
}

/**
 * 범위 안 '첫 수집 중(pending)' vCenter — 행이 없는 것이 0 개가 아니라는 표지(반증 B-1). notCurrentMetaOf(멈춘 vCenter)와 겹치지 않는다
 * (공용 판정 unreadVcenterReasons 는 pending 을 일부러 뺀다 — 기다리면 채워지는 상태라서). 상태값 비교는 /inventory/collection 과 같다.
 */
function pendingMetaOf(snap, inPick) {
  const ids = (snap.vcenters || []).filter((v) => v && v.status === 'pending' && inPick(v.id)).map((v) => String(v.id));
  return { pendingVcenters: ids.length, pendingVcenterIds: ids };
}
const PENDING_NOTE = (n) => (n ? ` 첫 수집 중인 vCenter ${n}곳(pendingVcenterIds)은 아직 행이 없습니다 — 0 개가 아니라 기다리면 채워집니다.` : '');

/** 쿼리 형식 오류(400) — 조용히 기본값으로 바꾸지 않는다. */
function badQuery(res, apiPath, field) {
  return res.status(400).json({ ok: false, error: 'bad-query', code: 'bad-query', field, endpoint: apiPath,
    reason: `${field} 형식이 틀렸습니다 — 0 이상의 정수만 받습니다(limit 은 1~${LIST_MAX}).` });
}
/** vcenterPickOf 의 실패 응답 — field 는 400 일 때만 있다. */
function pickFail(res, p, apiPath) {
  return res.status(p.status).json({ ok: false, error: p.code, code: p.code, ...(p.field ? { field: p.field } : {}), reason: p.reason, endpoint: apiPath });
}

const OBJ_NOTE = '못 읽은 수치는 0 이 아니라 null 입니다.';

v1.get('/objects/hosts', guarded('/objects/hosts', ({ req, res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const pick = pickedVcenter(req, res, snap, inScope, apiPath);
  if (!pick) return undefined;
  const rows = hostRows(snap, pick.inPick);
  const c = capped(rows);
  const nc = notCurrentMetaOf(snap, pick.inPick);
  const pc = pendingMetaOf(snap, pick.inPick);
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta, vcenterId: pick.id, ...nc, ...pc,
    usageUnknownCount: rows.filter((r) => r.usageUnknown).length,
    note: `${OBJ_NOTE} 끊긴 호스트(DISCONNECTED · NOT_RESPONDING)의 사용률은 null 이고 usageUnknown:true 입니다.${NOT_CURRENT_NOTE(nc.notCurrentVcenters)}${PENDING_NOTE(pc.pendingVcenters)}` });
}));

v1.get('/objects/vms', guarded('/objects/vms', async ({ req, res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const pick = pickedVcenter(req, res, snap, inScope, apiPath);
  if (!pick) return undefined;
  const pq = pageQueryOf(req.query, LIST_MAX);
  if (!pq.ok) return badQuery(res, apiPath, pq.field);
  const pg = pageOf(await vmRowsMemo(snap, req.user, pick.inPick, pick.id), pq);
  const nc = notCurrentMetaOf(snap, pick.inPick);
  const pc = pendingMetaOf(snap, pick.inPick);
  return envelope(res, apiPath, projectAll(pg.rows, fields), { ...scopeMeta, ...pg.meta, vcenterId: pick.id, snapshotAt: msOrNull(snap.generatedAt), ...nc, ...pc,
    note: `${OBJ_NOTE} id 순서이고 truncated:true 면 offset=nextOffset 으로 다음 쪽을 받습니다. 쪽 사이에 snapshotAt 이 바뀌면 순서가 밀릴 수 있으니 처음부터 다시 받으세요. ipAddresses:null 은 IP 를 읽지 못한 것이고 [] 는 보고된 IP 가 없는 것입니다.${NOT_CURRENT_NOTE(nc.notCurrentVcenters)}${PENDING_NOTE(pc.pendingVcenters)}` });
}));

v1.get('/objects/networks', guarded('/objects/networks', ({ req, res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const pick = pickedVcenter(req, res, snap, inScope, apiPath);
  if (!pick) return undefined;
  const c = capped(networkRows(snap, pick.inPick));
  const nc = notCurrentMetaOf(snap, pick.inPick);
  const pc = pendingMetaOf(snap, pick.inPick);
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta, vcenterId: pick.id, ...nc, ...pc,
    note: `${OBJ_NOTE}${NOT_CURRENT_NOTE(nc.notCurrentVcenters)}${PENDING_NOTE(pc.pendingVcenters)}` });
}));

v1.get('/objects/clusters', guarded('/objects/clusters', ({ req, res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const pick = pickedVcenter(req, res, snap, inScope, apiPath);
  if (!pick) return undefined;
  const r = clusterRows(snap, req.user, pick.id);
  const c = capped(r.rows);
  const nc = notCurrentMetaOf(snap, pick.inPick);
  const pc = pendingMetaOf(snap, pick.inPick);
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta,
    truncated: c.meta.truncated || r.omitted > 0, omitted: c.meta.omitted + r.omitted, vcenterId: pick.id, ...nc, ...pc,
    notCollected: numOrNull(r.coverage?.notCollected),
    note: `구성을 아직 읽지 못한 클러스터(collected:false)의 HA · DRS · EVC 는 false 가 아니라 null 입니다. sameName 이 2 이상이면 이름만으로 구분할 수 없습니다(ref · vcDatacenter 로 가리세요).${NOT_CURRENT_NOTE(nc.notCurrentVcenters)}${PENDING_NOTE(pc.pendingVcenters)}` });
}));

v1.get('/compliance/licenses', guarded('/compliance/licenses', ({ req, res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const pick = pickedVcenter(req, res, snap, inScope, apiPath);
  if (!pick) return undefined;
  const r = licenseRows(snap, pick.inPick);
  const c = capped(r.rows);
  const nc = notCurrentMetaOf(snap, pick.inPick);   // 반증 B-7: 점검중 · 이월 vCenter 의 라이선스는 마지막으로 읽은 값이다(store 가 vCenter 객체를 통째로 이월)
  const pc = pendingMetaOf(snap, pick.inPick);
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta, vcenterId: pick.id, ...nc, ...pc,
    vcentersUnread: r.unread.length, vcentersUnreadList: r.unread,
    note: `라이선스 키 값은 주지 않습니다. NSX · Horizon 라이선스는 이 경로에 없습니다. 라이선스를 읽지 못한 vCenter(vcentersUnreadList — why 가 까닭)의 행이 없는 것은 0 개가 아니라 모르는 것입니다.${NOT_CURRENT_NOTE(nc.notCurrentVcenters)}${PENDING_NOTE(pc.pendingVcenters)}` });
}));

v1.get('/compliance/snapshots', guarded('/compliance/snapshots', async ({ req, res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const pick = pickedVcenter(req, res, snap, inScope, apiPath);
  if (!pick) return undefined;
  const r = await snapshotRowsMemo(snap, req.user, pick.id);
  const c = capped(r.rows);
  const t = r.thresholds || {};
  const nc = notCurrentMetaOf(snap, pick.inPick);
  const pc = pendingMetaOf(snap, pick.inPick);
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta, vcenterId: pick.id, ...nc, ...pc,
    thresholds: { snapAgeDays: numOrNull(t.snapAgeDays), snapCount: numOrNull(t.snapCount), snapSizeGB: numOrNull(t.snapSizeGB), settingsUnreadable: t.hygieneUnreadable === true },
    snapshotUnknownVms: r.snapshotUnknownVms, cacheTtlMs: 20_000,
    note: `기준(thresholds)은 포탈 'VM 구성 점검' 설정입니다. judged:false(템플릿 · 예외 · 보류 · 설정 없음 — skip 이 까닭)인 행의 overAge · overCount · overSize 는 null 입니다. 스냅샷 개수를 못 읽은 VM(snapshotUnknownVms)은 행이 없습니다 — 스냅샷이 없다는 뜻이 아닙니다.${NOT_CURRENT_NOTE(nc.notCurrentVcenters)}${PENDING_NOTE(pc.pendingVcenters)}` });
}));

v1.get('/backup/summary', guarded('/backup/summary', async ({ req, res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const pick = pickedVcenter(req, res, snap, inScope, apiPath);
  if (!pick) return undefined;
  const r = await backupRows(req.user, snap);
  const c = capped(r.rows.filter((x) => pick.inPick(x.vcenterId)));
  const nc = notCurrentMetaOf(snap, pick.inPick);
  const pc = pendingMetaOf(snap, pick.inPick);
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta, vcenterId: pick.id, ...nc, ...pc,
    registryUnreadable: r.registryUnreadable, marksUnreadable: r.marksUnreadable, cacheTtlMs: 60_000,
    note: `Backup › Summary 와 같은 집계입니다(전원 전체 · 템플릿 · vCLS 제외 · 최대 60초 전 값). inventoryUnknown:true 인 법인은 VM 목록을 아직 못 받아 수가 전부 null 입니다(0 대가 아닙니다). policy:null 은 백업 방식 표시를 읽지 못한 것입니다(marksUnreadable). veeamState 가 ok · unlinked 가 아니면 Veeam 몫(results24h · success7d.veeam · running)은 일부이거나 모릅니다. bareosUnknown:true 인 법인은 Bareos 결과를 모릅니다.${NOT_CURRENT_NOTE(nc.notCurrentVcenters)}${PENDING_NOTE(pc.pendingVcenters)}` });
}));

v1.get('/resources/power', guarded('/resources/power', async ({ res, fields, apiPath }) => {
  const p = await powerSummary();
  return envelope(res, apiPath, project(p.row, fields), { ...p.errors, unit: 'watts', cacheTtlMs: 20_000,
    note: 'Overview 카드 · 전체 소비 전력과 같은 합입니다. watts 는 측정 장비(measured)와 일부 PSU 만 읽은 장비(partial)의 합이라 partial 이 있으면 실제보다 작습니다. 못 읽음(unread) · 낡음(stale) · 시각 없음(noTime) · 전력 미지원(unsupported) 장비와 vCenter 추정 전력(excludedVcenter)은 합에서 빠집니다. 서버 devices 는 서버 분석 등록 대수(모르면 null)이고 measured 에는 OME 로 읽은 장비가 들어가 devices 보다 클 수 있습니다. 읽은 장비가 하나도 없는 원천의 watts 와, 어느 원천도 못 읽었을 때의 totalWatts 는 0 이 아니라 null 입니다. errors 는 실패한 원천의 이름만 밝힙니다.' });
}));

v1.get('/resources/gpu', guarded('/resources/gpu', async ({ req, res, snap, inScope, fields, scopeMeta, apiPath }) => {
  const pick = pickedVcenter(req, res, snap, inScope, apiPath);
  if (!pick) return undefined;
  const r = await gpuRows(snap, scopedVcenterIds(req.user, snap), pick.id);
  const c = capped(r.rows);
  const nc = notCurrentMetaOf(snap, pick.inPick);
  const pc = pendingMetaOf(snap, pick.inPick);
  return envelope(res, apiPath, projectAll(c.rows, fields), { ...scopeMeta, ...c.meta, vcenterId: pick.id, ...nc, ...pc,
    note: `GPU 인벤토리 화면과 같은 행입니다. utilPct 가 null 이면 사용률을 읽지 못한 것입니다(utilSource 가 출처 — esxi · guest). 할당 VM 이름은 주지 않습니다.${NOT_CURRENT_NOTE(nc.notCurrentVcenters)}${PENDING_NOTE(pc.pendingVcenters)}` });
}));

/**
 * v3.141.0 — 백업 · 복제 잡 목록(id 가 그대로 POST /actions/…/{id}/run 의 {id}). 두 경로가 이 함수 하나를 쓴다.
 *   쓰기 범위는 보지 않는다 — 조회 범위만 건다(쓰기 범위 밖 잡의 실행 요청은 문이 403 으로 막는다).
 */
function readJobs({ req, res, snap, inScope, scopeMeta, apiPath }, pageFn, what, note) {
  const pick = pickedVcenter(req, res, snap, inScope, apiPath);
  if (!pick) return null;   // 답은 이미 나갔다
  const pq = pageQueryOf(req.query, LIST_MAX);
  if (!pq.ok) { badQuery(res, apiPath, pq.field); return null; }
  const r = pageFn(pick.inPick, knownVcenterIdsNow(snap), pq);
  if (r.unreadable) {
    res.status(503).json({ ok: false, error: 'registry-unreadable', code: 'registry-unreadable', endpoint: apiPath, reason: `${what} 원장을 읽지 못한 상태입니다 — 잡이 없다는 뜻이 아닙니다. 계속되면 포탈 관리자에게 알려 주세요.` });
    return null;
  }
  return { rows: r.rows, meta: { ...scopeMeta, ...r.meta, vcenterId: pick.id, unregisteredVcenterJobs: r.unregistered,
    note: `id 순서이고 truncated:true 면 offset=nextOffset 으로 다음 쪽을 받습니다. id 는 실행 요청 주소의 {id} 에 그대로 넣습니다. running:null 은 도는지 모르는 것입니다. ${note}${r.unregistered ? ` 등록이 풀린 vCenter 의 잡 ${r.unregistered}건은 실행을 요청할 수 없어 뺐습니다(unregisteredVcenterJobs).` : ''}` } };
}
v1.get('/jobs/backup', guarded('/jobs/backup', (ctx) => {
  const g = readJobs(ctx, backupJobsPage, '백업 대상', '포탈이 관리하는 Bareos 대상만 있습니다(Veeam 잡은 없습니다). demo:true 는 시험용 대상이라 실제로 백업되지 않습니다.');
  return g ? envelope(ctx.res, ctx.apiPath, projectAll(g.rows, ctx.fields), g.meta) : undefined;
}));
v1.get('/jobs/vm-clone', guarded('/jobs/vm-clone', (ctx) => {
  const g = readJobs(ctx, cloneJobsPage, 'VM 복제 잡', 'resultKnown:false 는 실행을 맡은 엣지의 보고가 없어 마지막 결과를 모르는 것입니다 — 돈 적이 없다는 뜻이 아닙니다.');
  return g ? envelope(ctx.res, ctx.apiPath, projectAll(g.rows, ctx.fields), g.meta) : undefined;
}));

/* ── 쓰기 동작 ─────────────────────────────────────────────────────────────── */

registerActions(v1, envelope);

/* ── 미선언 경로 ──────────────────────────────────────────────────────────── */

/**
 * ⚠ 404 에 **무엇이 있는지 알려주지 않는다** — 카탈로그(`GET /api/v1/`)가 그 역할이고
 *   거기서는 이미 키가 검증된 상태다. 여기서 경로 목록을 흘리면 열거 단서가 된다.
 */
v1.use(async (req, res) => {
  await recordUnknownWrite(req).catch(() => {});   // 쓰기 시도만 기록한다. 깨진 JSON · 깨진 경로(%zz)는 여기까지 오지 않아 남지 않는다
  return res.status(404).json({
    ok: false, error: 'unknown-endpoint', code: 'unknown-endpoint',
    reason: '공개되지 않은 경로입니다 — GET /api/v1/ 로 이 키가 쓸 수 있는 목록을 확인하세요.',
  });
});

export default v1;
