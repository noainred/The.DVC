/**
 * svcmon/settingsSync.js — **설정 연동**(v2.915): 포탈 설정에 등록된 시스템을 골라 Monitoring(성능점검) 대상으로 등록하고,
 * 설정이 바뀌면(새 항목 · 주소 변경 · 사라짐) 차이를 알린다.
 *
 * 사용자 요청(2026-11-06): "이 솔루션에서 사용하는, 설정한 모든 정보(edge · vCenter · proxy · CVP · 스토리지 …)를 모니터링 기능에
 * 사용자 선택해서 추가" + 시안 2차 "Datadog 대시보드 참고 · 기술 뷰". 설계 `docs/design/monitoring-autoreg/README.md`.
 *
 * ── 지키는 것 ────────────────────────────────────────────────────────────────
 * 1. **열거기를 새로 만들지 않는다** — 통신 점검의 설정 카탈로그(`linkcheck/settingsLinks.js buildSettingsTargets`)를 그대로 읽는다.
 *    같은 등록부를 두 곳에서 읽으면 한쪽만 고쳐진다(그 카탈로그가 이미 비밀 제거본만 읽고 export 이름 변경을 sourceErrors 로 올린다).
 * 2. **자격증명을 옮기지 않는다** — 만드는 점검은 무인증(TCP · 인증서 · HTTP 상태 · SSH/SMTP 배너)뿐이다(`checksFor`).
 *    무인증 장비의 HTTP 는 기대 코드를 비워 500 미만을 정상으로 본다(checker.js — 401/403 = 살아 있고 인증을 요구한다).
 * 3. **출처(origin)는 서버만 발급한다**(store.cleanOrigin 머리말) — 동기화의 조인 키는 `origin.key`(= 카탈로그 id `set:<kind>|<ref>`).
 * 4. **사라짐은 지우지 않는다** — 기본은 '중지 + origin.gone 표지'. 등록부를 못 읽은 출처(sourceErrors)의 대상은 사라짐이 아니라
 *    '판정 보류(held)' 다(servicemap 의 유령 키 보류와 같은 fail-closed — 손상 한 번이 전 대상을 중지시키지 않게).
 * 5. **자동 등록은 기본 끔** — 켜도 '한 번도 연동된 적 없는 키(known 밖)' 만, 중지 상태로 등록한다(지운 대상을 되살리지 않는다).
 * 6. 감지(5분)는 **카탈로그 읽기만** 한다(파일·메모리) — 네트워크 점검이 아니다. 엣지 노드(CENTRAL_URL)는 돌리지 않는다
 *    (엣지의 svcmon 대상은 중앙 배정 사본이다).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { preserveCorrupt } from '../util/atomicWrite.js';
import { writeFileQueued, writeFileNowSync, flushQueuedSync } from '../util/queuedWrite.js';
import { fileStamp, dayKey } from '../util/dayKey.js';
import { SETTING_KINDS, SETTINGS_PATHS, GROUP_ORDER, DEPTH_LABEL } from '../linkcheck/settingsKinds.js';
import {
  listTargets, bulkAddTargets, updateTarget, updateTest, addTest, deleteTest, deleteTarget, getTarget, validateEndpoint, cleanOrigin, LIMITS, svcmonStoreReadError,
} from './store.js';

const FILE = () => path.join(config.configDir, 'svcmon-settings-sync.json');
const t = (v) => String(v ?? '').trim();

/** 트리 최상위 폴더 — 설정 연동이 만든 대상은 이 아래 `<그룹>\<법인>` 에 놓인다. */
export const SYNC_ROOT = '설정 연동';
/** 점검 템플릿 표지(test.tpl) — 재동기화가 '설정 연동이 만든 점검' 만 고치는 근거(사람이 더한 점검은 건드리지 않는다). */
export const SYNC_TPL = 'settings';
/** 응답 행 상한 — 카탈로그가 이보다 크면 truncated 로 밝힌다(조용히 자르지 않는다). */
export const MAX_ROWS = 5000;
/** 한 번에 적용할 수 있는 항목 상한 — 대량 등록 1회 상한과 같다. */
export const MAX_APPLY = LIMITS.maxBulkRows;

/** 기본으로 등록하지 않는 종류와 이유(화면이 그대로 보여 준다). */
export const EXCLUDED_KINDS = Object.freeze({
  'set:webhook': '웹훅 URL 자체가 비밀(봉인 저장)입니다 — 호스트만 싣더라도 경로를 유추할 단서가 되어 Monitoring 대상으로 옮기지 않습니다.',
  'set:central': '엣지 → 중앙 링크는 엣지 자신이 잽니다(통신 점검 · 전송 속도).',
  'set:upgrade-src': '외부 인터넷 주소라 폐쇄망 엣지에서 전면 실패합니다 — 통신 점검이 잽니다.',
  'set:package-repo': '외부 저장소 주소 — 통신 점검이 잽니다.',
  'set:llm': '대개 이 포탈 자신(localhost)이라 SSRF 가드가 막습니다 — 통신 점검이 잽니다.',
  // v2.915(반증 H1·M7): 통합 계정의 '계정 이름 → 호스트' 매핑은 관리자 전용 정보다(통합 계정 목록 adminOnly). 등록하면 대상 이름·출처로
  //   /state 를 통해 범위 계정에도 보인다 — 옮기지 않는다(같은 호스트는 다른 종류로 이미 등록돼 있는 경우가 대부분이다).
  'set:credential-host': '통합 계정의 계정 이름과 호스트의 연결은 관리자 전용 정보라 Monitoring 대상(범위 계정도 보는 화면)으로 옮기지 않습니다.',
});

/**
 * 응답에 싣는 주소 — 사용자 정보(user:pw@)·쿼리·조각을 지운다(반증 H1: 봉인 비밀인 웹훅 URL 원문이 카탈로그 응답으로 나갔다).
 * 제외 종류(웹훅 등)는 주소 자체를 싣지 않는다 — 경로에 토큰이 있다.
 */
export function safeAddress(addr, kind = '') {
  const a = t(addr);
  if (!a) return '';
  if (EXCLUDED_KINDS[kind]) return '';
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(a);
    if (!hasScheme) return a.replace(/^[^@/]*@/, '').replace(/[?#].*$/, '').slice(0, 300);
    const u = new URL(a);
    return `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`.slice(0, 300);
  } catch { return ''; }
}

/**
 * 종류 → 카탈로그 로더 이름(buildSettingsTargets 의 sourceErrors[].source). 그 출처를 못 읽었으면 그 종류의 연동 대상은
 * '사라짐' 이 아니라 '판정 보류' 다. ⚠ settingsLinks.js 의 load('<이름>') 과 같은 문자열이어야 한다(테스트가 대조).
 */
export const SOURCE_OF_KIND = Object.freeze({
  'set:vcenter': 'vcenters', 'set:nsx': 'nsx', 'set:horizon': 'horizon', 'set:collector': 'collectors', 'set:central': 'central',
  'set:deploy': 'deploy', 'set:relaytopo': 'relaytopo', 'set:idrac': 'idrac', 'set:ome': 'idrac', 'set:bmstor': 'bmstor',
  'set:gpu-physical': 'gpuPhysical', 'set:storage-api': 'storage', 'set:storage-ssh': 'storage', 'set:sanswitch-ssh': 'sanswitch',
  'set:sanswitch-rest': 'sanswitch', 'set:pdu': 'pdu', 'set:cvp': 'cvp', 'set:veeam': 'veeam', 'set:veeam-em': 'veeamEm',
  'set:bareos-dir': 'bareos', 'set:isidu-host': 'isidu', 'set:llm': 'llm', 'set:dataplane': 'remote', 'set:remote-ssh': 'remote',
  'set:capture': 'capture', 'set:credential-host': 'credentials', 'set:smtp': 'mail', 'set:webhook': 'alerts', 'set:ad': 'ad',
  'set:upgrade-src': 'upgrade', 'set:package-repo': 'packages',
});

/** 상태 — 화면 알약·패싯이 같은 키를 쓴다. */
export const SYNC_STATES = Object.freeze(['new', 'linked', 'changed', 'gone', 'held', 'problem', 'excluded']);

/* ───────────────────────────── 순수 판정 ───────────────────────────── */

/** 트리 경로 한 단계 — 폴더 이름에 못 쓰는 글자를 '_' 로(store addFolder SAFE_SEG 와 같은 금지 문자). */
export function pathSeg(v) {
  const s = t(v).replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').slice(0, 60).trim();
  return s || '-';
}

/**
 * 법인 이름 — 카탈로그 항목의 vcenterId(종류에 따라 datacenterId 가 실린다 — settingsLinks 의 storage·pdu·cvp)를 사람이 읽는 이름으로.
 * vCenter 면 그 vCenter 의 DataCenter 이름(배정돼 있으면) → vCenter 이름 순. 모르면 '전역'.
 * v2.960(쉬운 등록 C — 법인 판정 보강): ① `facts.datacenterId`(iDRAC · SAN 스위치 등록부의 소속 법인) ② vCenter 등록부에 없는 vCenter id 도
 *   DataCenter 할당(`vcAssign`)으로 ③ 수집 서버의 `facts.datacenter`(이름)는 DataCenter id · 이름과 **대소문자만 무시하고 같을 때**만(지어내지 않는다).
 *   `key` = 법인 묶음 키(DataCenter 가 있으면 그 id — 같은 법인의 vCenter 둘이 따로 묶이지 않게). `id` 는 예전 뜻 그대로.
 * @param {object} x 카탈로그 항목
 * @param {{vcNames?:Map, dcNames?:Map, dcOfVc?:Map, vcAssign?:Map, dcByName?:Map}} ctx
 */
export function corpOf(x, ctx = {}) {
  const vcNames = ctx.vcNames || new Map();
  const dcNames = ctx.dcNames || new Map();
  const dcOfVc = ctx.dcOfVc || new Map();
  const vcAssign = ctx.vcAssign || new Map();
  const dcByName = ctx.dcByName || new Map();
  // 설정 연동 1회차 C10(재현): 수집 서버(엣지 포탈)의 법인은 서버 분석 · IP 관리 · 집중 모니터링과 같은 규칙(사용자 매칭 → 이름 맞춤 — collector/datacenterMatch.js)이 먼저다 —
  //   예전에는 귀속 vCenter(facts.vcenterId)가 사용자가 고른 법인을 이겼다. ctx.collectorDc 는 loadCorpContext 가 같은 순수 함수로 만든다.
  if (t(x?.kind) === 'set:collector') {
    const dc = (ctx.collectorDc || new Map()).get(t(x.ref).toLowerCase());
    if (dc && dcNames.has(dc)) return { id: dc, key: dc, label: dcNames.get(dc) };
  }
  const ids = [t(x?.vcenterId), t(x?.facts?.vcenterId), t(x?.facts?.datacenterId), t(x?.facts?.datacenter)].filter(Boolean);
  for (const id of ids) {
    if (vcNames.has(id)) {
      const dc = dcOfVc.get(id) || vcAssign.get(id);
      if (dc && dcNames.has(dc)) return { id, key: dc, label: dcNames.get(dc) };
      return { id, key: id, label: vcNames.get(id) };
    }
    if (dcNames.has(id)) return { id, key: id, label: dcNames.get(id) };
    const viaAssign = vcAssign.get(id);
    if (viaAssign && dcNames.has(viaAssign)) return { id, key: viaAssign, label: dcNames.get(viaAssign) };
    const byName = dcByName.get(id.toLowerCase());
    if (byName && dcNames.has(byName)) return { id: byName, key: byName, label: dcNames.get(byName) };
  }
  return { id: '', key: '', label: '전역' };
}

/**
 * 법인 담당 엣지 — 순수(v2.960 쉬운 등록 C '법인 엣지에 배정'). 근거는 둘뿐이다(지어내지 않는다):
 *   ① 현지 수집 vCenter 를 실제로 수집한 엣지(카탈로그 set:vcenter 의 agent · 스냅샷 `collectedBy` — `ctx.vcEdge`)
 *   ② 수집 서버 등록부의 법인(vcenterId · datacenter → corpOf) — 그 수집 서버 이름이 배정 후보일 때.
 * 한 법인에 서로 다른 엣지가 둘 이상이면 **고르지 않는다**(ambiguous) — 사람이 대상마다 정한다.
 * @returns {Map<string,{agent:string, ambiguous:string[]}>} 법인 key → 담당 엣지
 */
export function corpEdgesOf(builtTargets = [], ctx = {}, candidates = new Map()) {
  const seen = new Map();   // key -> Set(agent)
  const add = (key, agent) => {
    const k = t(key); const hit = candidates.get(t(agent).toLowerCase());
    if (!k || !hit) return;
    if (!seen.has(k)) seen.set(k, new Set());
    seen.get(k).add(hit);
  };
  for (const [vcId, agent] of (ctx.vcEdge || new Map())) add(corpOf({ vcenterId: vcId }, ctx).key, agent);
  for (const x of builtTargets) {
    if (t(x?.kind) === 'set:vcenter' && t(x.agent)) add(corpOf(x, ctx).key, x.agent);
    // 1회차 C9(재현): 엣지 이름(배정 후보)은 수집 서버 id(ref)다 — 표시 이름을 먼저 보면 이름을 바꾼 수집 서버의 법인 엣지를 잃었다. id 로 먼저, 없으면 이름으로.
    if (t(x?.kind) === 'set:collector') add(corpOf(x, ctx).key, candidates.has(t(x.ref).toLowerCase()) ? x.ref : (x.name || x.ref));
  }
  const out = new Map();
  for (const [k, set] of seen) {
    const list = [...set].sort();
    out.set(k, list.length === 1 ? { agent: list[0], ambiguous: [] } : { agent: '', ambiguous: list });
  }
  return out;
}

/** 대상 트리 경로 — `설정 연동\<그룹>\<법인>`. */
export function syncPathOf(x, corp) {
  return `${SYNC_ROOT}\\${pathSeg(x?.group || '기타')}\\${pathSeg(corp?.label || '전역')}`;
}

/** 출처 표지 — store.cleanOrigin 이 다시 정규화한다(이 함수는 키 모양만 만든다). */
export function originOf(x, corp, now = Date.now(), { registering = false } = {}) {
  // 1회차 C1 · C13: 스킴 · 경로 접두사 · 선언된 담당 엣지(없으면 '-')도 남긴다 — 그것만 바뀐 설정을 '연동' 으로 놓쳤다(비교는 classifyCatalog).
  return {
    key: t(x.id), kind: t(x.kind), ref: t(x.ref), host: t(x.host), port: Number(x.port) || undefined, corp: t(corp?.label), syncedAt: now,
    // 반증 N2: 담당을 모르면(agentUnknown) 주소 반영은 via 를 쓰지 않는다 — 기존 출처의 via 를 승계한다(모름을 '중앙' 으로 굳히지 않게).
    //   반증 재확인 R2-N3(재현): **등록**은 예외 — 그때 대상의 담당은 실제로 빈 값(중앙)으로 놓이므로 '-' 를 남긴다(없으면 옛 출처로 보여 담당 변경 감지가 영구히 꺼졌다).
    scheme: t(x.scheme).toLowerCase() || undefined, basePath: t(x.basePath), ...(t(x.kind) === 'set:collector' || (x.agentUnknown && !registering) ? {} : { via: t(x.agent) || VIA_NONE }),
  };
}
/** 선언된 담당 엣지가 없음(중앙이 잰다) — origin.via 의 표지(빈 값은 '기록 안 함(옛 출처)' 과 구별되지 않는다). */
export const VIA_NONE = '-';

const isHttps = (x) => t(x.scheme).toLowerCase() === 'https';
const DEFAULT_PORT_OF = { https: 443, http: 80 };

/**
 * 카탈로그 항목 → 만들 점검(무인증). 순수 함수 — 같은 입력이면 같은 점검(재동기화가 tplKey 로 맞춰 고친다).
 * 인터벌: TCP 120초 · HTTP·SSH·SMTP 300초 · 인증서 1일.
 * @returns {object[]} store.cleanTest 입력 모양 + tpl/tplKey
 */
/** 엣지 포탈(수집 서버) HTTP 점검 — 무인증으로 200 을 주는 공개 경로와 그 본문의 표지(v3.18.14 결함 D1). */
export const COLLECTOR_PROBE_PATH = '/api/auth/config';
export const COLLECTOR_PROBE_KEYWORD = 'authEnabled';
/** v2.915 ~ v3.18.13 가 만든 엣지 포탈 HTTP 점검의 경로 — 로그인이 필요해 인증 포탈에서 늘 401 이었다. */
const LEGACY_COLLECTOR_PATH = '/api/health';
const urlPathOf = (u) => { try { return new URL(String(u || '')).pathname; } catch { return ''; } };

/**
 * 설정 연동이 만든 점검(tpl='settings') 중 **옛 정의라 고쳐야 하는 것**인가 — 지금은 엣지 포탈 HTTP 점검의 옛 경로 하나뿐(결함 D1).
 *   주소 비교로 일반화하지 않는다: 버전마다 URL 표기가 조금씩 달라(대괄호 · 기본 포트) 정상 대상이 대량으로 '변경' 이 된다.
 * @returns {boolean}
 */
export function isLegacyCheck(kind, test) {
  // 1회차 C8(재현): 옛 checksFor 는 basePath 를 앞에 붙였다(ee5cd7d8^) — 경로 전체가 아니라 **끝이** 옛 경로인지 본다(그 경로 하나만이라는 규칙은 그대로).
  return t(kind) === 'set:collector' && test?.tpl === SYNC_TPL && test?.tplKey === 'http' && urlPathOf(test.url).endsWith(LEGACY_COLLECTOR_PATH);
}

export function checksFor(x) {
  const spec = SETTING_KINDS[t(x?.kind)];
  if (!spec) return [];
  const port = Number(x.port) || spec.defaultPort || 443;
  const mk = (tplKey, o) => ({ tpl: SYNC_TPL, tplKey, enabled: true, ...o });
  const tcp = mk('tcp', { type: 'tcp', name: `TCP ${port}`, port, intervalSec: 120 });
  const cert = mk('cert', { type: 'cert', name: `인증서 만료(${port})`, port, warnDays: 30, intervalSec: 86400 });
  const mode = spec.probe?.mode;
  if (mode === 'http') {
    const scheme = isHttps(x) ? 'https' : 'http';
    // 엣지 포탈의 카탈로그 프로브(/api/collector/ping)는 포탈 토큰을 보낸다 — Monitoring 은 토큰을 싣지 않으므로 **무인증 경로**를 쓴다.
    //   v3.18.14(결함 D1 — 재현): v2.915 부터 '/api/health' 였는데 그 경로는 `/api` 인증 라우터 아래라 인증을 켠 포탈(운영 기본)에서 늘 401 →
    //   200 고정 점검이 'HTTP 401' 실패였다. 로그인 화면이 쓰는 공개 설정 경로(/api/auth/config — 200 · 'authEnabled' 가 실린다)로 바꾼다.
    const probePath = t(x.kind) === 'set:collector' ? COLLECTOR_PROBE_PATH : t(spec.probe?.path);
    const hostPart = x.host && String(x.host).includes(':') && !String(x.host).startsWith('[') ? `[${x.host}]` : t(x.host);
    const portPart = port === DEFAULT_PORT_OF[scheme] ? '' : `:${port}`;
    const url = `${scheme}://${hostPart}${portPart}${t(x.basePath)}${probePath}` || `${scheme}://${hostPart}${portPart}/`;
    const identity = spec.depth === 'identity';
    const http = mk('http', {
      type: 'http', name: `HTTP ${t(x.basePath)}${probePath || '/'}`.slice(0, 80), url: url.slice(0, 500), intervalSec: 300,
      // 인증서 **신뢰**는 이 점검의 질문이 아니다(자체서명 장비가 대부분) — 만료는 cert 점검이 본다.
      insecure: true,
      ...(identity ? { expectStatus: 200 } : {}),
      ...(t(x.kind) === 'set:collector' ? { keyword: COLLECTOR_PROBE_KEYWORD } : {}),
    });
    return scheme === 'https' ? [tcp, cert, http] : [tcp, http];
  }
  if (mode === 'tls') return [tcp, cert];
  if (mode === 'ssh') return [mk('ssh', { type: 'ssh', name: `SSH 배너(${port})`, port, intervalSec: 300 })];
  if (mode === 'smtp') {
    // 465(암묵 TLS)는 평문 배너가 오지 않는다 — 포트 + 인증서로 본다.
    if (port === 465 || x.facts?.secure === true) return [tcp, cert];
    return [mk('smtp', { type: 'smtp', name: `SMTP 배너(${port})`, port, send: 'EHLO svcmon', intervalSec: 300 })];
  }
  // 1회차 C6: AD 는 URL 포트(글로벌 카탈로그 3268/3269)를 그대로 쓴다 — 인증서는 포트가 아니라 ldaps 여부로 고른다.
  if (mode === 'tcp') return (port === 636 || x.facts?.ldaps === true) ? [tcp, cert] : [tcp];
  return [tcp];
}

const PRISTINE_KEYS = ['type', 'name', 'intervalSec', 'warnDays', 'expectStatus', 'keyword', 'send'];
/**
 * 반증 N13: 주소 반영이 지울 설정 연동 점검 — 새 정의에 없는 tplKey 중 **옛 출처로 다시 만든 템플릿과 같은 것만** 지운다.
 *   사람이 이름 · 주기 · 표지 · 사용 여부를 손본 점검(마법사는 tpl 을 남긴다)은 남기고 알린다. 미리보기와 적용이 같이 쓴다(판정 코어 하나). 순수.
 * @param {object} target 수정 **전** 대상(출처 · 점검)
 * @param {object} x 지금 카탈로그 항목
 * @returns {{remove:object[], keep:object[]}}
 */
export function staleTplTests(target, x) {
  const tests = Array.isArray(target?.tests) ? target.tests : [];
  const want = new Set(checksFor(x).map((s) => s.tplKey));
  const o = target?.origin || {};
  let oldScheme = t(o.scheme).toLowerCase();
  if (!oldScheme) {
    const h = tests.find((y) => y?.tpl === SYNC_TPL && y.tplKey === 'http' && y.url);
    try { oldScheme = h ? new URL(h.url).protocol.replace(':', '') : ''; } catch { oldScheme = ''; }
  }
  const oldX = { ...x, host: t(o.host) || t(target?.host), port: Number(o.port) || Number(x?.port) || undefined, scheme: oldScheme || t(x?.scheme), basePath: typeof o.basePath === 'string' ? o.basePath : (basePathFromTests(x?.kind, tests) ?? t(x?.basePath)) };
  const oldSpec = new Map(checksFor(oldX).map((s) => [s.tplKey, s]));
  const remove = []; const keep = [];
  for (const test of tests) {
    if (test?.tpl !== SYNC_TPL || want.has(test.tplKey)) continue;
    const s = oldSpec.get(test.tplKey);
    const pristine = !!s && test.enabled !== false && PRISTINE_KEYS.every((k) => !(k in s) || String(s[k] ?? '') === String(test[k] ?? ''));
    (pristine ? remove : keep).push(test);
  }
  return { remove, keep };
}

/** 옛 출처의 경로 접두사 — 설정 연동 HTTP 점검 URL 경로가 지금 탐침 경로로 끝나면 그 앞, 아니면 null(모름). 순수. */
export function basePathFromTests(kind, tests = []) {
  const spec = SETTING_KINDS[t(kind)];
  if (spec?.probe?.mode !== 'http') return null;
  const probe = t(kind) === 'set:collector' ? COLLECTOR_PROBE_PATH : t(spec.probe?.path);
  if (!probe || probe === '/') return null;
  const h = (Array.isArray(tests) ? tests : []).find((y) => y?.tpl === SYNC_TPL && y.tplKey === 'http' && y.url);
  if (!h) return null;
  let p = '';
  try { p = new URL(h.url).pathname; } catch { return null; }
  return p.endsWith(probe) ? p.slice(0, p.length - probe.length) : null;   // URL 표기 그대로(%XX) — 비교는 samePathPrefix 가 양쪽을 같은 표기로
}
/**
 * 반증 재확인 R2-N2(재현): 경로 접두사 비교 — 한글 · 공백은 URL 이 %XX 로 싣고 카탈로그 값도 %XX 일 수 있다. 한쪽만 풀어 비교하면 거짓 '변경' 이었다.
 *   양쪽을 같은 규칙으로 풀어(못 풀면 원문) 견준다. 순수.
 */
export function samePathPrefix(a, b) {
  const norm = (v) => { const s = t(v); try { return decodeURI(s); } catch { return s; } };
  return norm(a) === norm(b);
}

/**
 * 1회차 C1: 스킴이 바뀌었나 — 출처에 스킴이 있으면 그것과, 없으면(옛 출처) 설정 연동이 만든 HTTP 점검 URL 의 스킴과 비교한다. 순수.
 *   HTTP 탐침 종류(probe.mode 'http')만 — TCP · SSH 류의 스킴('tcp')은 점검에 쓰이지 않는다.
 */
export function schemeDrift(origin = {}, row = {}, tests = []) {
  if (SETTING_KINDS[t(row.kind)]?.probe?.mode !== 'http') return false;
  const now = t(row.scheme).toLowerCase();
  if (!now) return false;
  if (t(origin.scheme)) return t(origin.scheme).toLowerCase() !== now;
  const http = (Array.isArray(tests) ? tests : []).find((x) => x?.tpl === SYNC_TPL && x?.tplKey === 'http' && x?.url);
  if (!http) return false;
  let was = '';
  try { was = new URL(String(http.url)).protocol.replace(/:$/, '').toLowerCase(); } catch { return false; }
  return !!was && was !== now;
}

/** 화면용 점검 요약(유형 · 이름). */
const checkBrief = (list) => list.map((c) => ({ type: c.type, name: c.name, port: c.port || null, url: c.url || '' }));

/**
 * 카탈로그 × Monitoring 대상 → 행 목록과 집계. **순수**(입력만 본다).
 *
 * @param {{targets:object[], problems:object[], sourceErrors:object[]}} built buildSettingsTargets() 결과
 * @param {object[]} svcTargets store.listTargets()
 * @param {{ctx?:object, candidates?:Map<string,string>, known?:Set<string>}} opts
 *   candidates: 소문자 엣지 이름 → 표기(배정 후보 — 토큰 발급 또는 보고 중) · known: 한 번이라도 연동된 키
 */
export function classifyCatalog(built = {}, svcTargets = [], { ctx = {}, candidates = new Map(), known = new Set() } = {}) {
  const linkedByKey = new Map();
  for (const st of svcTargets) {
    const k = t(st?.origin?.key);
    if (!k) continue;
    if (!linkedByKey.has(k)) linkedByKey.set(k, []);
    linkedByKey.get(k).push(st);
  }
  const failedSources = new Set((built.sourceErrors || []).map((e) => t(e?.source)).filter(Boolean));
  const present = new Set();
  const corpEdges = corpEdgesOf(built.targets || [], ctx, candidates);   // v2.960(C): 법인 → 담당 엣지(근거 있는 것만)
  const rows = [];

  const agentOf = (x) => {
    if (t(x.kind) === 'set:collector') return { agent: '', declared: '', note: '엣지 포탈은 중앙에서 잽니다(엣지가 자기 자신을 재면 회선 장애를 못 본다).' };
    const declared = t(x.agent);
    if (!declared) return { agent: '', declared: '', note: '' };
    const hit = candidates.get(declared.toLowerCase());
    return hit ? { agent: hit, declared, note: '' } : { agent: '', declared, note: `담당 엣지 '${declared}' 가 배정 후보가 아닙니다(토큰·보고 없음) — 중앙에서 잽니다.` };
  };

  const baseRow = (x, corp) => {
    const spec = SETTING_KINDS[t(x.kind)] || {};
    const ag = agentOf(x);
    return {
      key: t(x.id), kind: t(x.kind), kindLabel: spec.label || t(x.kind), group: spec.group || '기타', depth: spec.depth || '',
      settings: spec.settings || '', name: t(x.name) || t(x.ref), ref: t(x.ref),
      host: t(x.host), port: Number(x.port) || null, scheme: t(x.scheme),
      settingsEnabled: x.enabled !== false, corp: corp.label, corpId: corp.id, corpKey: corp.key || '', address: safeAddress(x.address, t(x.kind)),
      agent: ag.agent, agentDeclared: ag.declared, agentNote: ag.note,
      // v2.960(C): 이 항목의 법인 담당 엣지(항목 자체에 엣지가 없을 때 '법인 엣지에 배정' 이 쓴다). 엣지 포탈 자신은 중앙이 잰다.
      corpAgent: t(x.kind) === 'set:collector' ? '' : (corpEdges.get(corp.key)?.agent || ''),
      path: syncPathOf({ group: spec.group }, corp),
    };
  };

  for (const x of (built.targets || [])) {
    const key = t(x.id);
    if (!key) continue;
    present.add(key);
    const corp = corpOf(x, ctx);
    const row = baseRow(x, corp);
    const checks = checksFor(x);
    row.checks = checkBrief(checks);
    const linked = linkedByKey.get(key) || [];
    if (EXCLUDED_KINDS[row.kind] && !linked.length) {
      // 제외 종류는 주소·점검을 싣지 않는다(웹훅 URL 은 비밀 · 통합 계정 매핑은 관리자 전용).
      rows.push({ ...row, host: row.kind === 'set:webhook' ? '' : row.host, port: row.kind === 'set:webhook' ? null : row.port, checks: [], state: 'excluded', reason: EXCLUDED_KINDS[row.kind] });
      continue;
    }
    if (linked.length) {
      const st = linked[0];
      const o = st.origin || {};
      const hostChanged = t(st.host).toLowerCase() !== row.host.toLowerCase();
      const portChanged = !!(o.port && row.port && Number(o.port) !== row.port);
      // v2.915(반증 M3 — 재현): 사라짐으로 표지(·중지)된 대상이 설정에 다시 나타나면 '연동' 으로 두면 영구히 중지·표지가 남았다 —
      //   '변경(다시 나타남)' 으로 올려 적용이 표지를 지우고, 설정 연동이 중지한 것이었으면 다시 켠다(goneOff).
      const reappeared = !!o.gone;
      // v3.18.14(결함 D1): 옛 정의(엣지 포탈 HTTP 점검 '/api/health' — 인증 포탈에서 늘 401)가 남은 연동 대상은 '변경' 으로 올린다.
      //   감지는 읽기만 한다(적용은 사람이) — 적용하면 점검 id 를 승계한 채 경로 · 표지만 고친다(executePlan).
      const defStale = !reappeared && (Array.isArray(st.tests) ? st.tests : []).some((x2) => isLegacyCheck(row.kind, x2));
      // 1회차 C1(재현): 같은 포트에서 http→https(S-09 전환) · 경로 접두사만 바뀌어도 옛 URL 점검이 남아 계속 실패하는데 '연동' 이었다.
      //   URL 을 통째로 비교하지 않는다(§12 — 표기 차이로 대량 '변경'). 출처에 남긴 스킴 · 경로 접두사와 비교하고, 그 칸이 없는 옛 출처는
      //   설정 연동이 만든 HTTP 점검(tpl)의 **스킴만** 본다(경로는 버전마다 탐침 경로가 달라 옛 출처에서는 비교하지 않는다).
      const schemeChanged = schemeDrift(o, row, st.tests);
      // 반증 재확인(C1 일부): 옛 출처(basePath 없음)는 설정 연동 HTTP 점검 URL 이 **지금 탐침 경로로 끝날 때만** 그 앞을 옛 접두사로 읽는다(옛 탐침 경로면 모름 — 비교 안 함).
      const oldBase = typeof o.basePath === 'string' ? o.basePath : basePathFromTests(row.kind, st.tests);
      const basePathChanged = SETTING_KINDS[row.kind]?.probe?.mode === 'http' && oldBase !== null && !samePathPrefix(oldBase, x.basePath);
      // 1회차 C13(재현): 등록부의 담당 엣지가 바뀌어도 '연동' 이었다(중앙이 WAN 너머로 계속 잰다). 출처에 선언값(via)을 남긴 대상만 비교한다 —
      //   옛 출처 · 법인 엣지 배정(선언 없음 '-')은 그대로 두어 감지마다 전부 '변경' 이 되지 않게.
      const agentChanged = !!o.via && row.kind !== 'set:collector' && !x.agentUnknown && t(o.via).toLowerCase() !== (t(x.agent) || VIA_NONE).toLowerCase();
      const changed = hostChanged || portChanged || reappeared || defStale || schemeChanged || basePathChanged || agentChanged;
      // v2.988(쉬운 등록 후속 — '법인 폴더로 정리'): 대상이 **설정 연동이 놓은 자리**(등록 때 법인의 기본 경로)에 그대로 있는데 지금 법인 판정으로는
      //   다른 폴더여야 하면(법인 판정 보강 전에 '전역' 으로 등록된 것 · DataCenter 이름이 바뀐 것) 옮길 경로를 싣는다. 사람이 옮긴 대상은 건드리지 않는다.
      const placedAt = syncPathOf({ group: SETTING_KINDS[t(x.kind)]?.group }, { label: t(o.corp) || '전역' });
      //   v2.988(반증 R3): 지금 법인을 **알 때만**(corpKey — '전역' 이 아님) · 법인 등록부를 읽었을 때만 — 모르는 판정으로 거꾸로 옮기지 않는다.
      const repath = !changed && !ctx?.corpUnreadable && row.corpKey && t(st.path) === placedAt && row.path && row.path !== t(st.path) ? row.path : '';
      rows.push({
        ...row, state: changed ? 'changed' : 'linked', ...(repath ? { repath } : {}), ...(reappeared ? { reappeared: true, reason: '설정에 다시 나타났습니다 — 적용하면 사라짐 표지를 지웁니다(설정 연동이 중지했다면 다시 켭니다).' } : {}),
        ...(defStale && !hostChanged && !portChanged && !schemeChanged && !basePathChanged ? { defChanged: true, reason: `점검 정의 갱신 — 옛 HTTP 경로(${LEGACY_COLLECTOR_PATH})는 인증 포탈에서 늘 401 이었습니다. 적용하면 공개 경로로 고칩니다(점검 id 승계).` } : {}),
        ...(!reappeared && !hostChanged && !portChanged && (schemeChanged || basePathChanged) ? { reason: `주소 방식 변경 — ${schemeChanged ? '스킴' : ''}${schemeChanged && basePathChanged ? ' · ' : ''}${basePathChanged ? '경로 접두사' : ''}이(가) 바뀌었습니다. 적용하면 점검 URL 을 고칩니다(점검 id 승계).` } : {}),
        ...(agentChanged ? { agentChanged: true, prevAgent: t(o.via) === VIA_NONE ? '' : t(o.via), ...(!reappeared && !hostChanged && !portChanged && !schemeChanged && !basePathChanged && !defStale ? { reason: `담당 엣지 변경(${t(o.via) === VIA_NONE ? '중앙' : t(o.via)} → ${t(x.agent) || '중앙'}) — 적용하면 대상의 담당 엣지를 고칩니다(사람이 바꾼 담당은 그대로 둡니다).` } : {}) } : {}),
        targetId: st.id, targetPath: st.path, targetName: st.name, targetEnabled: st.enabled !== false, targetAgent: t(st.agent),
        tests: Array.isArray(st.tests) ? st.tests.length : 0, syncedAt: o.syncedAt || null, ...(o.gone ? { wasGone: o.gone } : {}),
        // 1회차 S10(재현): 켜진 점검 수 — 대상은 켜져 있어도 점검이 하나도 켜져 있지 않으면(점검 없이 등록 · 전부 끔) 아무것도 재지 않는다.
        testsOn: (Array.isArray(st.tests) ? st.tests : []).filter((x2) => x2 && x2.enabled !== false).length,
        ...(changed ? { prevHost: t(st.host), prevPort: o.port || null } : {}),
        ...(linked.length > 1 ? { dupTargets: linked.length } : {}),
      });
      continue;
    }
    const err = row.host ? validateEndpoint({ host: row.host }) : '주소가 비어 있습니다.';
    if (err) { rows.push({ ...row, state: 'problem', reason: err }); continue; }
    rows.push({ ...row, state: 'new', everLinked: known.has(key) });
  }

  // 카탈로그가 주소를 해석하지 못한 항목(설정 문제) — 연동 대상이 있으면 그 대상의 상태도 함께 싣는다.
  for (const p of (built.problems || [])) {
    const kind = t(p?.kind);
    const key = `${kind}|${t(p?.ref) || '-'}`;
    present.add(key);
    const spec = SETTING_KINDS[kind] || {};
    const linked = (linkedByKey.get(key) || [])[0];
    rows.push({
      key, kind, kindLabel: spec.label || kind, group: spec.group || '기타', depth: spec.depth || '', settings: spec.settings || '',
      name: t(p?.name) || t(p?.ref), ref: t(p?.ref), host: '', port: null, scheme: '', address: safeAddress(p?.address, kind), settingsEnabled: true,
      corp: '전역', corpId: '', agent: '', agentDeclared: '', agentNote: '', path: '', checks: [],
      state: 'problem', reason: t(p?.reason) || '주소를 해석하지 못했습니다.', ...(linked ? { targetId: linked.id, targetPath: linked.path } : {}),
    });
  }

  // 연동 대상인데 카탈로그에 없는 것 — 출처 등록부를 못 읽었으면 보류, 아니면 사라짐.
  for (const [key, list] of linkedByKey) {
    if (present.has(key)) continue;
    const st = list[0];
    const o = st.origin || {};
    const kind = t(o.kind);
    const spec = SETTING_KINDS[kind] || {};
    const held = failedSources.has(SOURCE_OF_KIND[kind] || '');
    rows.push({
      key, kind, kindLabel: spec.label || kind, group: spec.group || '기타', depth: spec.depth || '', settings: spec.settings || '',
      name: t(st.name), ref: t(o.ref), host: t(st.host), port: o.port || null, scheme: '', address: '', settingsEnabled: false,
      corp: t(o.corp) || '전역', corpId: '', agent: t(st.agent), agentDeclared: '', agentNote: '', path: t(st.path), checks: [],
      targetId: st.id, targetPath: st.path, targetName: st.name, targetEnabled: st.enabled !== false, tests: (st.tests || []).length,
      syncedAt: o.syncedAt || null, state: held ? 'held' : 'gone',
      reason: held ? `출처 등록부(${SOURCE_OF_KIND[kind]})를 읽지 못해 판정을 보류합니다 — 사라졌다고 단정하지 않습니다.`
        : (o.gone ? '설정에서 사라져 중지 표지가 붙어 있습니다.' : '설정에서 사라졌습니다 — 대상은 남아 있습니다.'),
      ...(o.gone ? { goneAt: o.gone } : {}),
    });
  }

  rows.sort((a, b) => {
    const ga = GROUP_ORDER.indexOf(a.group); const gb = GROUP_ORDER.indexOf(b.group);
    return (ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb) || a.kindLabel.localeCompare(b.kindLabel) || a.corp.localeCompare(b.corp) || a.name.localeCompare(b.name);
  });
  const corpEdgeList = [...corpEdges].map(([key, v]) => ({ key, agent: v.agent, ambiguous: v.ambiguous }));
  return { rows, counts: countsOf(rows), corpEdges: corpEdgeList };
}

/** 상태별 · 종류별 집계(화면 Query Value · 커버리지 Top List · 패싯이 같은 값을 쓴다). */
export function countsOf(rows = []) {
  const c = { total: rows.length };
  for (const s of SYNC_STATES) c[s] = 0;
  const byKind = {};
  for (const r of rows) {
    c[r.state] = (c[r.state] || 0) + 1;
    const k = byKind[r.kind] || (byKind[r.kind] = { kind: r.kind, label: r.kindLabel, group: r.group, total: 0, linked: 0 });
    if (r.state === 'gone' || r.state === 'held') continue;   // 설정에 없는 행은 커버리지 분모에 넣지 않는다
    k.total += 1;
    if (r.state === 'linked' || r.state === 'changed') k.linked += 1;
  }
  // v2.960(B): 연동됐지만 중지된 대상 — 개요 '감시 범위' 카드가 '감시 중' 과 '등록됐지만 중지' 를 가른다.
  c.linkedOff = rows.filter((r) => (r.state === 'linked' || r.state === 'changed') && r.targetEnabled === false).length;
  // 1회차 S10: 켜져 있지만 켜진 점검이 0개인 연동 대상 — '감시 중' 에 넣지 않는다(testsOn 이 없는 옛 행은 세지 않는다 — 지어내지 않는다).
  c.linkedNoChecks = rows.filter((r) => (r.state === 'linked' || r.state === 'changed') && r.targetEnabled !== false && r.testsOn === 0).length;
  c.repath = rows.filter((r) => r.repath).length;   // v2.988: 법인 폴더로 옮길 수 있는 연동 대상
  // v3.30.6: '변경' 중 점검 정의만 바뀐 것(v3.18.14 결함 D1 — 옛 엣지 포탈 HTTP 경로) — 화면이 '주소 변경' 과 따로 센다(같은 '변경' 상태 · 적용 경로도 같다).
  c.defChanged = rows.filter((r) => r.state === 'changed' && r.defChanged).length;
  // 아직 처리하지 않은 사라짐(표지 없음) — 배너는 이것만 센다(중지 처리한 뒤에도 계속 뜨지 않게 — 반증 낮음).
  c.goneOpen = rows.filter((r) => r.state === 'gone' && !r.goneAt).length;
  const denom = rows.filter((r) => r.state !== 'gone' && r.state !== 'held' && r.state !== 'excluded').length;
  c.coveragePct = denom ? Math.round(((c.linked + c.changed) / denom) * 1000) / 10 : null;
  c.byKind = Object.values(byKind).sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
  return c;
}

/* ───────────────────────────── 상태 파일 ───────────────────────────── */

const MAX_KNOWN = 20000;
const DAILY_KEEP = 30;

let _state = null;
let _stateReadErr = null;   // 1회차 S5: 읽기 오류(EIO · EACCES 등 — 파일은 그대로) 코드. 손상(파싱 실패)과 다르다
function emptyState() { return { version: 1, options: { autoKinds: [] }, known: {}, seen: {}, baselineAt: 0, ackAt: 0, daily: [] }; }
/**
 * 상태 파일 읽기. 1회차 S5(재현): 예전에는 읽기 오류도 손상처럼 보고 빈 상태로 굳혔다 — 자동 등록이 꺼지고(options 소실),
 *   다시 켜면 known 이 비어 사람이 지운 대상을 되살렸다(134회차 분류의 '다음 수집이 채운다' 는 options · known 에 틀렸다).
 *   이제 ENOENT 만 '없음', 그 밖의 읽기 오류는 **캐시하지 않는 빈 상태**를 돌려주고(다음 호출에 다시 읽는다) 저장 · 자동 등록을 막는다.
 */
function loadState() {
  if (_state) return _state;
  let text = null;
  try { text = fs.readFileSync(FILE(), 'utf8'); }
  catch (e) {
    if (e?.code === 'ENOENT') { _stateReadErr = null; _state = emptyState(); return _state; }
    const code = String(e?.code || 'EIO');
    if (_stateReadErr !== code) console.warn(`[svcmon] 설정 연동 상태 파일을 읽지 못했습니다(${code}) — 다시 읽힐 때까지 자동 등록 · 상태 저장을 멈춥니다.`);
    _stateReadErr = code;
    return emptyState();
  }
  _stateReadErr = null;
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('형식 오류');
    _state = {
      version: 1,
      options: { autoKinds: cleanAutoKinds(raw.options?.autoKinds) },
      known: raw.known && typeof raw.known === 'object' && !Array.isArray(raw.known) ? raw.known : {},
      // 배너의 '새 항목' 기준 — 키를 처음 본 시각 · 첫 감지 시각(그때 있던 것은 '새' 가 아니다) · 사람이 '확인' 한 시각.
      seen: raw.seen && typeof raw.seen === 'object' && !Array.isArray(raw.seen) ? raw.seen : {},
      baselineAt: Number(raw.baselineAt) || 0,
      ackAt: Number(raw.ackAt) || 0,
      daily: Array.isArray(raw.daily) ? raw.daily.filter((d) => d && typeof d.day === 'string').slice(-DAILY_KEEP) : [],
    };
    return _state;
  } catch (e) { preserveCorrupt(FILE(), e?.message); }   // 파싱 실패(손상)만 보존 — 읽기 오류는 위에서 갈랐다
  _state = emptyState();
  return _state;
}
/**
 * 상태 저장. 사용자 동작(옵션 · 확인)은 동기로 써서 저장 여부를 돌려준다. 주기 감지 · 자동 등록(queued)은 대기열 원자 쓰기(v3.80 3차 — 스레드 풀:
 *   주 스레드가 fsync 로 디스크 저널 커밋을 기다리지 않는다) — 읽기는 메모리 상태(_state)가 진실이고 실패는 대기열이 10분에 한 번 경고 · 다음 저장 · 종료 flush 가 다시 쓴다.
 */
function saveState({ queued = false } = {}) {
  const st = loadState();
  if (_stateReadErr) return false;   // 1회차 S5: 못 읽은 원본(옵션 · known)을 빈 상태로 덮지 않는다(대기열 저장도 같다)
  if (queued) { writeFileQueued(FILE(), JSON.stringify(st), { tag: 'svcmon-settings-sync' }); return true; }
  try { writeFileNowSync(FILE(), JSON.stringify(st)); return true; }
  catch (e) { console.warn('[svcmon] 설정 연동 상태 저장 실패:', e?.code || 'error'); return false; }
}
/** 1회차 S5: 상태 파일 읽기 오류 코드(없으면 null) — 라우트가 409 로 밝히고 감지가 자동 등록을 건너뛴다. */
export function syncStateReadError() { loadState(); return _stateReadErr; }
/** 자동 등록 종류 — 카탈로그에 있고 제외 목록이 아닌 것만. */
export function cleanAutoKinds(v) {
  return [...new Set((Array.isArray(v) ? v : []).map(t).filter((k) => SETTING_KINDS[k] && !EXCLUDED_KINDS[k]))].slice(0, 64);
}
export function getOptions() { return { autoKinds: [...loadState().options.autoKinds] }; }
export function setOptions(input = {}) {
  const st = loadState();
  if (_stateReadErr) return { ...getOptions(), saved: false, readError: _stateReadErr };
  // 1회차 S8(재현): 메모리를 먼저 바꿔 저장 실패(500) 뒤에도 다음 감지가 그 종류를 자동 등록했다 — 저장이 실패하면 되돌린다.
  const prev = st.options;
  st.options = { autoKinds: cleanAutoKinds(input.autoKinds) };
  const saved = saveState();
  if (!saved) st.options = prev;
  return { ...getOptions(), saved };
}
function markKnown(keys, now = Date.now()) {
  const st = loadState();
  for (const k of keys) if (k) st.known[k] = now;
  const ks = Object.keys(st.known);
  if (ks.length > MAX_KNOWN) {
    ks.sort((a, b) => st.known[a] - st.known[b]);
    for (const k of ks.slice(0, ks.length - MAX_KNOWN)) delete st.known[k];
  }
}
export function knownKeys() { return new Set(Object.keys(loadState().known)); }

/* ───────────────────────────── 메모리 이력 ───────────────────────────── */

const RING_SLOTS = 288;          // 24시간 × 5분
const EVENT_MAX = 100;
let _ring = [];                  // [{ at, new, changed, gone, held, problem, linked }]
let _events = [];                // [{ at, kind:'drift'|'gone'|'apply'|'auto', text }]
let _last = null;                // { at, ms, counts, sourceErrors }
let _prevKeys = null;            // { new:Set, changed:Set, gone:Set }
let _lastAutoSummary = '';       // v2.932(점검 D1-04): 바로 앞 자동 등록 실패 문구(같은 실패를 5분마다 쌓지 않게)

export function pushEvent(ev) {
  _events.push({ at: Date.now(), ...ev, text: t(ev?.text).slice(0, 400) });
  if (_events.length > EVENT_MAX) _events.splice(0, _events.length - EVENT_MAX);
}
export function syncEvents() { return _events.slice().reverse(); }
export function driftRing() { return _ring.slice(); }
export function dailySummary() { return loadState().daily.slice(); }
/**
 * /svcmon/state 배너용 — 수만(이름·주소 없음). 아직 한 번도 감지하지 않았으면 null.
 * ⚠ `new` 는 '미등록 전부' 가 아니라 **기준점(첫 감지 · 마지막 확인) 이후 설정에 새로 생긴 미등록 항목** 이다 — 미등록은 변경이 아니다
 *   (Chromium 실측: 기준점 없이 미등록 258건을 '설정이 바뀌었습니다' 로 띄웠다). 주소 변경·사라짐은 연동 대상의 불일치라 늘 센다.
 */
export function driftSummary() {
  if (!_last) return null;
  const c = _last.counts || {};
  return { at: _last.at, new: newSinceCount(), unregistered: c.new || 0, changed: c.changed || 0, defChanged: c.defChanged || 0, gone: c.goneOpen ?? c.gone ?? 0, held: c.held || 0 };
}
let _lastNewKeys = [];
function newSinceCount() {
  const st = loadState();
  const floor = Math.max(st.baselineAt || 0, st.ackAt || 0);
  return _lastNewKeys.filter((k) => (st.seen[k] || 0) > floor).length;
}
/** 배너 '확인' — 지금까지 생긴 새 항목을 본 것으로 둔다(미등록 상태는 그대로 — 설정 연동 탭에서 계속 보인다). */
export function ackDrift(now = Date.now()) {
  const st = loadState();
  const prev = st.ackAt;
  st.ackAt = now;
  const saved = saveState();
  if (!saved) st.ackAt = prev;   // 1회차 S8: 저장하지 못한 확인을 메모리에만 남기지 않는다(재시작하면 다시 뜨는 배너가 지금은 사라지는 어긋남)
  return { saved, ackAt: saved ? now : prev };
}
export function lastDetection() { return _last ? { ..._last } : null; }

const keysOf = (rows, state) => new Set(rows.filter((r) => r.state === state).map((r) => r.key));
const namesOf = (rows, keys, n = 4) => {
  const out = rows.filter((r) => keys.has(r.key)).slice(0, n).map((r) => `${r.kindLabel} ${r.name}`);
  return out.join(' · ') + (keys.size > n ? ` 외 ${keys.size - n}` : '');
};

/**
 * 감지 결과를 이력에 반영한다(링버퍼 · 이벤트 · 일별 요약). 순수에 가깝다 — 파일 쓰기는 일별 요약이 바뀔 때만.
 * @returns {{newKeys:Set, changedKeys:Set, goneKeys:Set}} 이번에 **새로** 나타난 키(이벤트 근거)
 */
export function noteDetection(result, { at = Date.now(), ms = 0, sourceErrors = [] } = {}) {
  const rows = result?.rows || [];
  const counts = result?.counts || countsOf(rows);
  _last = { at, ms, counts: { ...counts, byKind: undefined }, sourceErrors: sourceErrors.slice(0, 20) };
  _ring.push({ at, new: counts.new || 0, changed: counts.changed || 0, gone: counts.gone || 0, held: counts.held || 0, linked: counts.linked || 0 });
  if (_ring.length > RING_SLOTS) _ring.splice(0, _ring.length - RING_SLOTS);
  const cur = { new: keysOf(rows, 'new'), changed: keysOf(rows, 'changed'), gone: keysOf(rows, 'gone') };
  const fresh = { newKeys: new Set(), changedKeys: new Set(), goneKeys: new Set() };
  if (_prevKeys) {
    for (const k of cur.new) if (!_prevKeys.new.has(k)) fresh.newKeys.add(k);
    for (const k of cur.changed) if (!_prevKeys.changed.has(k)) fresh.changedKeys.add(k);
    for (const k of cur.gone) if (!_prevKeys.gone.has(k)) fresh.goneKeys.add(k);
    const parts = [];
    if (fresh.newKeys.size) parts.push(`새 항목 ${fresh.newKeys.size} (${namesOf(rows, fresh.newKeys)})`);
    if (fresh.changedKeys.size) parts.push(`주소 변경 ${fresh.changedKeys.size} (${namesOf(rows, fresh.changedKeys)})`);
    if (fresh.goneKeys.size) parts.push(`설정에서 사라짐 ${fresh.goneKeys.size} (${namesOf(rows, fresh.goneKeys)})`);
    if (parts.length) pushEvent({ kind: fresh.goneKeys.size ? 'gone' : 'drift', text: `감지 — ${parts.join(' · ')} · 카탈로그 ${ms}ms` });
  }
  _prevKeys = cur;
  // 처음 본 시각 — 첫 감지 때 있던 키는 기준점(baselineAt)과 같아 '새 항목' 으로 세지 않는다.
  const st = loadState();
  let seenDirty = false;
  if (!st.baselineAt) { st.baselineAt = at; seenDirty = true; }
  for (const r of rows) {
    if (r.state === 'gone' || r.state === 'held' || !r.key || st.seen[r.key]) continue;
    st.seen[r.key] = at; seenDirty = true;
  }
  const sk = Object.keys(st.seen);
  if (sk.length > MAX_KNOWN) { sk.sort((a, b) => st.seen[a] - st.seen[b]); for (const k of sk.slice(0, sk.length - MAX_KNOWN)) delete st.seen[k]; }
  _lastNewKeys = [...cur.new];
  // 일별 요약(스파크라인 30일) — 그날의 마지막 감지 값으로 덮어쓴다.
  const day = dayKey(at);
  const entry = { day, total: counts.total || 0, linked: (counts.linked || 0) + (counts.changed || 0), new: counts.new || 0, changed: counts.changed || 0, gone: counts.gone || 0 };
  const lastEntry = st.daily[st.daily.length - 1];
  const same = lastEntry && lastEntry.day === day && ['total', 'linked', 'new', 'changed', 'gone'].every((k) => lastEntry[k] === entry[k]);
  if (!same) {
    if (lastEntry && lastEntry.day === day) st.daily[st.daily.length - 1] = entry;
    else st.daily.push(entry);
    if (st.daily.length > DAILY_KEEP) st.daily.splice(0, st.daily.length - DAILY_KEEP);
  }
  if (!same || seenDirty) saveState({ queued: true });
  return fresh;
}

/** 테스트 전용 — 메모리 이력·캐시 초기화. */
export function _resetSettingsSyncForTest() { flushQueuedSync(FILE()); _state = null; _stateReadErr = null; _ring = []; _events = []; _last = null; _prevKeys = null; _lastNewKeys = []; _lastAutoSummary = ''; }

/* ───────────────────────────── 카탈로그 읽기(입출력) ───────────────────────────── */

/**
 * 카탈로그 + 문맥(법인 이름 · 배정 후보)을 읽어 분류한다. 네트워크 왕복 없음.
 * @param {{build?:Function, ctx?:object, candidates?:Map}} deps 테스트 주입
 */
export async function readCatalog(deps = {}) {
  const t0 = Date.now();
  const build = deps.build || (async () => (await import('../linkcheck/settingsLinks.js')).buildSettingsTargets());
  const built = await build();
  const ctx = deps.ctx || await loadCorpContext();
  const candidates = deps.candidates || await loadCandidates();
  const result = classifyCatalog(built, deps.svcTargets || listTargets(), { ctx, candidates, known: knownKeys() });
  return { ...result, sourceErrors: built.sourceErrors || [], ms: Date.now() - t0, at: Date.now() };
}

export async function loadCorpContext() {   // v3.54: 포탈 서비스 상태 모니터링도 같은 법인 판정 문맥을 쓴다(사본 금지)
  const vcNames = new Map(); const dcNames = new Map(); const dcOfVc = new Map();
  const vcAssign = new Map(); const dcByName = new Map(); const vcEdge = new Map();
  try { for (const v of (await import('../vcenter/registry.js')).listRegistry()) if (t(v.id)) vcNames.set(t(v.id), t(v.name) || t(v.id)); } catch { /* 이름 없이 진행 */ }
  try {
    const dc = await import('../datacenter/store.js');
    for (const d of dc.listDatacenters()) {
      if (!t(d.id)) continue;
      dcNames.set(t(d.id), t(d.name) || t(d.id));
      dcByName.set(t(d.id).toLowerCase(), t(d.id));
      if (t(d.name) && !dcByName.has(t(d.name).toLowerCase())) dcByName.set(t(d.name).toLowerCase(), t(d.id));
    }
    for (const id of vcNames.keys()) { const x = t(dc.datacenterOfVcenter(id)); if (x) dcOfVc.set(id, x); }
    // v2.960(C): 등록부에 없는 vCenter id(iDRAC 의 vcenterId 등)도 DataCenter 할당으로 법인을 찾는다.
    for (const [vc, d] of Object.entries(dc.getDatacenterAssign?.() || {})) if (t(vc) && t(d)) vcAssign.set(t(vc), t(d));
  } catch { /* DataCenter 없이 진행 */ }
  // v2.960(C): 현지 수집 vCenter 를 실제로 수집한 엣지(스냅샷 collectedBy) — 법인 담당 엣지의 근거. mock 이면 데모 엣지 표지(통신 지도와 같은 사본).
  try {
    const snap = (await import('../store.js')).store.get();
    let vcs = Array.isArray(snap?.vcenters) ? snap.vcenters : [];
    try { vcs = (await import('../mock/demo/edge.js')).demoDecorateVcenters(vcs) || vcs; } catch { /* 데모 표지 없이 */ }
    for (const v of vcs) if (t(v?.id) && t(v?.collectedBy)) vcEdge.set(t(v.id), t(v.collectedBy));
  } catch { /* 스냅샷 없이 진행 */ }
  // v2.988(반증 R3 — 재현): DataCenter · vCenter 등록부가 손상돼 못 읽으면 법인 판정이 '전역' · vCenter 이름으로 내려앉는다 — 그 판정으로 '법인 폴더로 정리' 를 제안하면
  //   이미 정리된 대상을 거꾸로 옮긴다. 손상 판정은 settingsStatus/sources.js damaged 하나(복제 금지).
  let corpUnreadable = false;
  try { const { damaged } = await import('../settingsStatus/sources.js'); corpUnreadable = damaged('datacenters.json') || damaged('vcenters.json'); } catch { corpUnreadable = false; }
  // 1회차 C4(재현): damaged() 는 '파일 없음 ∧ 보존본' 만 본다 — **읽기 오류**(파일은 그대로 · 빈 목록)는 놓쳐 정리 제안이 vCenter 이름 폴더로 역이동했다. 모듈의 읽기 오류 표지도 본다.
  if (!corpUnreadable) {
    try { corpUnreadable = !!(await import('../datacenter/store.js')).datacentersLoadError?.(); } catch { corpUnreadable = true; }
  }
  if (!corpUnreadable) {
    try { corpUnreadable = !!(await import('../vcenter/registry.js')).registryLoadError?.(); } catch { corpUnreadable = true; }
  }
  // 1회차 C10: 수집 서버 → 법인(서버 분석 · IP 관리 · 집중 모니터링과 같은 규칙 — 사용자 매칭 → 이름 맞춤). 분석 모듈 전체를 끌어오지 않고 같은 순수 함수 둘로(focusmon/audit/corp.js 와 같다).
  const collectorDc = new Map();
  try {
    const dcs = (await import('../datacenter/store.js')).listDatacenters();
    const { resolvePickedDc, matchDatacenterId } = await import('../collector/datacenterMatch.js');
    for (const c of (await import('../collector/registry.js')).loadCollectors()) {
      const dc = resolvePickedDc(c.datacenterId, dcs) || matchDatacenterId([c.datacenter, c.id, c.name], dcs);
      if (dc && t(c.id)) collectorDc.set(t(c.id).toLowerCase(), t(dc));
    }
  } catch { /* 수집 서버 법인 없이 — 예전 규칙(corpOf 의 id 순서)으로 */ }
  return { vcNames, dcNames, dcOfVc, vcAssign, dcByName, vcEdge, collectorDc, corpUnreadable };
}

/** 배정 후보 엣지 — 개별 토큰이 발급됐거나 보고 중인 엣지(routes/svcmon/edge.js candidates 와 같은 합집합). */
export async function loadCandidates() {
  const m = new Map();
  try { for (const x of (await import('../central/agentTokens.js')).listAgentTokens()) if (t(x.agent)) m.set(t(x.agent).toLowerCase(), t(x.agent)); } catch { /* 없음 */ }
  try { for (const e of (await import('../central/svcmonEdge.js')).edgeSummary()) if (t(e.agent)) m.set(t(e.agent).toLowerCase(), t(e.agent)); } catch { /* 없음 */ }
  // v2.988: 데모(mock)에서는 데모 엣지(mock-Edge-*)도 배정 후보로 본다 — 개별 토큰도 보고도 없어 '법인 엣지에 배정' 이 늘 '엣지 없음' 이었다(데모 전용 · live 무관).
  try {
    const { isMockMode } = await import('../mock/demo/flags.js');
    if (isMockMode()) for (const e of (await import('../mock/demo/edge.js')).demoEdgeList()) if (t(e.name)) m.set(t(e.name).toLowerCase(), t(e.name));
  } catch { /* 데모 없이 */ }
  return m;
}

/* ───────────────────────────── 미리보기 · 적용 ───────────────────────────── */

const APPLY_STATES = new Set(['new', 'changed', 'gone']);
export const GONE_ACTIONS = Object.freeze(['disable', 'keep', 'delete']);
const NAME_MAX = 120;   // svcmon/testSchema.js TARGET_FIELDS name.max — 넘치면 cleanTarget 이 거부한다
/** 같은 폴더 안 이름 키 — store.js dupKey(구분+경로+이름 소문자)와 같은 뜻(설정 연동 대상은 언제나 구분 infra). */
const nameKeyOf = (p, name) => `${t(p)}\u0001${t(name).toLowerCase()}`;

/**
 * v2.932(점검 D1-04 — 재현): 설정 연동 대상의 이름 정하기. 같은 엣지가 '수집 서버' 와 '에이전트 배포 대상' 에 같은 이름(KR-EDGE)으로 있으면
 *   둘 다 `설정 연동\중앙↔엣지\전역` 에 놓여 경로+이름이 같다 → 둘째는 대량 등록 중복 규칙(store dupKey)으로 늘 '건너뜀' 이 되어 영원히 '새 항목' 이었다.
 *   폴더 안 이름이 대상의 식별자라는 규칙(CSV 묶음 · 엣지 사본 조인 · 개요 조인)은 그대로 두고, **겹칠 때만** 종류 라벨을 붙인다(`KR-EDGE (에이전트 배포 대상)`).
 *   붙여도 겹치면 null(건너뜀 — 대량 가져오기 등 다른 경로의 이름 중복 규칙은 바꾸지 않는다).
 */
export function syncNameFor(r, taken) {
  const base = t(r?.name).slice(0, NAME_MAX);
  if (!taken.has(nameKeyOf(r?.path, base))) return base;
  const suffix = ` (${t(r?.kindLabel) || t(r?.kind)})`;
  const alt = `${base.slice(0, Math.max(1, NAME_MAX - suffix.length))}${suffix}`.slice(0, NAME_MAX);
  return taken.has(nameKeyOf(r?.path, alt)) ? null : alt;
}

/**
 * 고른 키 → 실행 계획(저장 없음). 서버가 **지금** 다시 분류한 행으로만 판정한다(화면이 본 상태를 믿지 않는다).
 * @param {object[]} rows classifyCatalog().rows
 * @param {string[]} keys
 * @param {{enabled?:boolean, goneAction?:string, withChecks?:boolean, builtByKey?:Map}} o
 */
export function planApply(rows, keys, { enabled = false, goneAction = 'disable', withChecks = true, builtByKey = new Map(), now = Date.now(), svcTargets = null, corpEdge = false, restoreGoneOff = true } = {}) {
  const want = new Set((Array.isArray(keys) ? keys : []).map(t).filter(Boolean));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const add = []; const change = []; const gone = []; const skip = [];
  // v2.932(점검 D1-04): 이미 있는 대상(구분 infra)과 이번 계획에서 앞서 정한 이름 — syncNameFor 가 겹침을 본다.
  const taken = new Set();
  const allTargets = svcTargets || listTargets();
  for (const st of allTargets) if (t(st?.kind || 'infra') === 'infra') taken.add(nameKeyOf(st.path, st.name));
  const targetById = new Map(allTargets.map((st) => [st.id, st]));
  for (const k of want) {
    const r = byKey.get(k);
    if (!r) { skip.push({ key: k, name: '', reason: '카탈로그에 없습니다(새로 고친 뒤 다시 고르세요).' }); continue; }
    if (!APPLY_STATES.has(r.state)) { skip.push({ key: k, name: r.name, reason: r.state === 'linked' ? '이미 연동돼 있습니다.' : (r.reason || `상태 ${r.state} — 적용 대상이 아닙니다.`) }); continue; }
    const x = builtByKey.get(k);
    if (r.state === 'new') {
      if (!x) { skip.push({ key: k, name: r.name, reason: '카탈로그 항목을 다시 읽지 못했습니다.' }); continue; }
      const name = syncNameFor(r, taken);
      if (!name) { skip.push({ key: k, name: r.name, reason: `같은 폴더(${r.path})에 같은 이름의 대상이 이미 있습니다(종류 라벨을 붙여도 겹칩니다) — 한쪽 이름을 바꾸세요.` }); continue; }
      taken.add(nameKeyOf(r.path, name));
      // v2.960(C): '법인 엣지에 배정' — 항목 자체에 담당 엣지가 없으면 그 법인의 담당 엣지(근거 있는 것만 — corpEdgesOf)로.
      const agent = r.agent || (corpEdge && r.corpAgent ? r.corpAgent : '');
      add.push({
        key: k, name, kindLabel: r.kindLabel, path: r.path, host: r.host, port: r.port, agent, ...(agent && !r.agent ? { agentFrom: 'corp' } : {}),
        row: {
          kind: 'infra', path: r.path, name, host: r.host, enabled, ...(agent ? { agent } : {}),
          tests: withChecks ? checksFor(x) : [], origin: originOf(x, { label: r.corp }, now, { registering: true }),
        },
      });
    } else if (r.state === 'changed') {
      if (!x) { skip.push({ key: k, name: r.name, reason: '카탈로그 항목을 다시 읽지 못했습니다.' }); continue; }
      // 반증 N13: 미리보기에 지울 점검 · 손봐서 남길 점검을 싣는다(예전에는 적용 결과에서야 '점검 삭제 N' 을 알았다).
      const stale = targetById.get(r.targetId) ? staleTplTests(targetById.get(r.targetId), x) : { remove: [], keep: [] };
      change.push({ key: k, name: r.name, kindLabel: r.kindLabel, targetId: r.targetId, prevHost: r.prevHost, prevPort: r.prevPort, host: r.host, port: r.port, x, corp: r.corp, ...(r.defChanged ? { defChanged: true } : {}), ...(r.agentChanged ? { agentChanged: true, prevAgent: r.prevAgent, agent: r.agent } : {}),
        ...(stale.remove.length ? { removeTests: stale.remove.map((y) => t(y.name)).slice(0, 20) } : {}), ...(stale.keep.length ? { keptTests: stale.keep.map((y) => t(y.name)).slice(0, 20) } : {}) });
    } else if (r.state === 'gone') {
      gone.push({ key: k, name: r.name, kindLabel: r.kindLabel, targetId: r.targetId, action: GONE_ACTIONS.includes(goneAction) ? goneAction : 'disable' });
    }
  }
  // 반증 N8(재현): 감시 범위 카드는 적용 **뒤에** 스스로 켜거나 시험한다 — 다시 나타난 대상을 적용이 먼저 켜면 시험이 '이미 사용 중' 으로 건너뛰어
  //   '시험 점검 후 등록' 인데도 시험 없이 켜졌다. 카드는 restoreGoneOff:false 로 표지만 지우고 켜기는 맡긴다(설정 연동 탭의 적용은 예전처럼 되살린다).
  return { add, change, gone, skip, restoreGoneOff: restoreGoneOff !== false };
}

/** 계획을 미리보기 응답 모양으로(내부 x·row 를 싣지 않는다). */
export function previewOf(plan, bulkPlan = null) {
  return {
    add: plan.add.map((a) => ({ key: a.key, name: a.name, kindLabel: a.kindLabel, path: a.path, host: a.host, port: a.port, agent: a.agent, ...(a.agentFrom ? { agentFrom: a.agentFrom } : {}), checks: checkBrief(a.row.tests) })),
    change: plan.change.map((c) => ({ key: c.key, name: c.name, kindLabel: c.kindLabel, targetId: c.targetId, prevHost: c.prevHost, prevPort: c.prevPort, host: c.host, port: c.port, ...(c.defChanged ? { defChanged: true } : {}), ...(c.agentChanged ? { agentChanged: true, prevAgent: c.prevAgent, agent: c.agent } : {}), ...(c.removeTests ? { removeTests: c.removeTests } : {}), ...(c.keptTests ? { keptTests: c.keptTests } : {}) })),
    gone: plan.gone.map((g) => ({ key: g.key, name: g.name, kindLabel: g.kindLabel, targetId: g.targetId, action: g.action })),
    skip: plan.skip.slice(0, 500),
    ...(bulkPlan ? {
      errors: bulkPlan.errors.slice(0, 200), over: bulkPlan.over, bulkSkipped: bulkPlan.skipped.slice(0, 200),
      newTests: bulkPlan.newTests, newFolders: bulkPlan.newFolders,
    } : {}),
  };
}

/**
 * 계획 실행. 추가는 대량 등록(전부 성공 또는 전부 취소) · 변경·사라짐은 대상별로 하고 결과를 그대로 보고한다(부분 실패를 숨기지 않는다).
 * @returns {{batch:string, added:number, addErrors:object[], addSkipped:object[], changed:object[], gone:object[], errors:object[], agents:string[]}}
 */
export function executePlan(plan, { user = '', now = Date.now(), batchPrefix = 'settings' } = {}) {
  // 1회차 S11(재현 · 파괴적): 초 단위 id 라 같은 초의 두 적용(사람 + 자동 · 두 관리자)이 한 배치가 됐다 — 원장이 덮이고 되돌리기가 남의 적용분까지 지웠다.
  //   다른 경로(generate · transfer)처럼 임의 꼬리를 붙인다(store 가 40자로 자른다 — 꼬리가 잘리지 않게 앞을 줄인다).
  const tail = crypto.randomBytes(3).toString('hex');
  const batch = `${`${batchPrefix}:${fileStamp(now)}${String(Math.floor((now / 1000) % 60)).padStart(2, '0')}`.slice(0, 33)}-${tail}`;
  const out = { batch, added: 0, newTests: 0, addErrors: [], addSkipped: [], changed: [], gone: [], errors: [], agents: [], committed: true, addedIds: [] };
  if (plan.add.length) {
    const r = bulkAddTargets(plan.add.map((a) => a.row), { atomic: true, dedup: true, batch, trustedOrigin: true });
    out.committed = r.committed;
    // 1회차 S7(재현): 파일 저장 실패(saved:false)를 성공으로 보고했다 — 대량 등록 라우트(tree.js)처럼 실패로 밝힌다(메모리에는 있다 — 다음 저장이 다시 쓴다).
    if (r.committed && r.saved === false) out.saveFailed = true;
    out.added = r.added; out.newTests = r.newTests; out.addErrors = r.errors.slice(0, 200); out.addSkipped = r.skipped.slice(0, 200);
    // 반증 N7(재현): 저장 실패 때 known · 추가 id 를 건너뛰었는데 대상은 메모리에 남아 다음 저장이 디스크에 썼다 — 원장에 없는 배치(되돌리기 불가) ·
    //   known 빠짐(지운 대상을 자동 등록이 되살림)이 생겼다. 메모리가 진실이므로 기록은 메모리 상태대로 한다(응답만 500 으로 저장 실패를 밝힌다).
    if (r.committed && r.added) {
      // v2.932(점검 D1-04): 실제로 추가된 키만 known — 대량 등록이 건너뛴 행(row = 입력 순번 1..N)까지 넣으면 연동된 적 없는 키가 everLinked 가 됐다.
      const skippedRows = new Set((r.skipped || []).map((x) => Number(x?.row)));
      const added = plan.add.filter((_, i) => !skippedRows.has(i + 1));
      markKnown(added.map((a) => a.key), now);
      out.agents = [...new Set(added.map((a) => a.row.agent).filter(Boolean))];
      // v2.960(B·C): 추가된 대상 id — 화면이 곧바로 '시험 점검 후 사용' · '바로 사용' 으로 잇는다(출처 키로 찾는다 — 이번 배치만).
      const addedKeys = new Set(added.map((a) => a.key));
      out.addedIds = listTargets().filter((x) => x.batch === batch && addedKeys.has(t(x.origin?.key))).map((x) => x.id);
    }
  }
  for (const c of plan.change) {
    try {
      const cur = getTarget(c.targetId);
      if (!cur) { out.errors.push({ key: c.key, name: c.name, reason: '대상이 이미 지워졌습니다.' }); continue; }
      // v2.988(반증 R7 — 재현): 출처의 법인은 '놓인 자리' 다 — 주소만 고치는 적용이 법인을 지금 판정으로 덮으면 경로는 …\전역 인 채 법인만 바뀌어
      //   '법인 폴더로 정리' 후보에서 영구히 빠졌다. 경로를 옮기는 정리(executeRepath)만 법인을 바꾼다.
      const origin = { ...(cur.origin || {}), ...originOf(c.x, { label: c.corp }, now), ...(cur.origin ? { corp: t(cur.origin.corp) } : {}) };
      const stale = staleTplTests(cur, c.x);   // 반증 N13: 출처가 바뀌기 **전에** 옛 템플릿과 대조한다
      const reEnable = plan.restoreGoneOff !== false && !!(cur.origin?.gone && cur.origin?.goneOff);
      delete origin.gone; delete origin.goneOff;
      // 1회차 C13: 담당 엣지 — 대상의 담당이 **설정 연동이 놓은 값 그대로**일 때만(선언 엣지 · 중앙) 새 값으로. 사람 · 법인 엣지 배정이 정한 담당은 그대로 두고 알린다.
      let agentPatch = {}; let agentKept = false;
      if (c.agentChanged) {
        const was = t(cur.origin?.via) === VIA_NONE ? '' : t(cur.origin?.via);
        if (t(cur.agent).toLowerCase() === was.toLowerCase()) agentPatch = { agent: t(c.agent) };
        else agentKept = true;
      }
      // 반증 N3(재현): 새 담당이 '중앙'(빈 값)이면 store 의 text('') 가 이전 값을 유지해 바뀌지 않았는데 결과는 바뀐 것으로 보고했다 — 명시적으로 지운다.
      const clearAgent = 'agent' in agentPatch && !agentPatch.agent;
      updateTarget(c.targetId, { host: c.host, ...(clearAgent ? {} : agentPatch), ...(reEnable ? { enabled: true } : {}) }, { origin, ...(clearAgent ? { clearAgent: true } : {}) });
      // 설정 연동이 만든 점검(tpl='settings')만 tplKey 로 맞춰 고친다 — id 를 승계해 연속 횟수·만기가 리셋되지 않는다.
      const specs = new Map(checksFor(c.x).map((s) => [s.tplKey, s]));
      let fixed = 0; let added = 0;
      for (const test of (getTarget(c.targetId)?.tests || [])) {
        if (test.tpl !== SYNC_TPL) continue;
        const s = specs.get(test.tplKey);
        if (!s) continue;
        // 주소에 묶인 칸(포트·URL)만 고친다 — 사람이 바꾼 사용 여부·주기·이름·임계는 그대로(반증 낮음: 예전에는 전부 덮어썼다).
        //   v3.18.14(결함 D1): 옛 정의 점검은 경로와 함께 그 경로에 묶인 표지 · 기대 코드도 새 정의로(옛 표지 'status' 는 새 경로 본문에 없다).
        const legacy = isLegacyCheck(c.x?.kind, test);
        updateTest(c.targetId, test.id, Object.fromEntries(Object.entries({ port: s.port, url: s.url, ...(legacy ? { keyword: s.keyword, expectStatus: s.expectStatus } : {}) }).filter(([, v]) => v !== undefined)));
        specs.delete(test.tplKey);
        fixed += 1;
      }
      for (const s of specs.values()) {
        if ((getTarget(c.targetId)?.tests || []).some((x) => x.tpl === SYNC_TPL && x.tplKey === s.tplKey)) continue;
        addTest(c.targetId, s); added += 1;
      }
      // 1회차 C5(재현): 점검 모양이 바뀌는 변경(SMTP 25↔465 · AD 636→389 · https→http)은 새 정의에 없는 설정 연동 점검(tplKey)을 남겨 계속 실패했다 —
      //   설정 연동이 만든 점검(tpl)만 지운다(사람이 더한 점검은 그대로). 손으로 지우던 일을 대신한다.
      //   반증 N13: 옛 템플릿 그대로인 것만(사람이 손본 것은 남기고 keptTests 로 알린다).
      let removed = 0;
      for (const test of stale.remove) if (deleteTest(c.targetId, test.id)) removed += 1;
      out.changed.push({
        key: c.key, name: c.name, targetId: c.targetId, from: `${c.prevHost}${c.prevPort ? `:${c.prevPort}` : ''}`, to: `${c.host}${c.port ? `:${c.port}` : ''}`,
        testsUpdated: fixed, testsAdded: added, testsRemoved: removed, ...(stale.keep.length ? { testsKept: stale.keep.map((y) => t(y.name)).slice(0, 20) } : {}), ...(agentKept ? { agentKept: true } : {}), ...(agentPatch.agent !== undefined ? { agentTo: agentPatch.agent || '' } : {}),
      });
      if (cur.agent) out.agents.push(cur.agent);
      if (agentPatch.agent) out.agents.push(agentPatch.agent);
    } catch (e) { out.errors.push({ key: c.key, name: c.name, reason: String(e?.message || e).slice(0, 200) }); }
  }
  for (const g of plan.gone) {
    try {
      const cur = getTarget(g.targetId);
      if (!cur) { out.errors.push({ key: g.key, name: g.name, reason: '대상이 이미 지워졌습니다.' }); continue; }
      if (g.action === 'delete') { deleteTarget(g.targetId); out.gone.push({ key: g.key, name: g.name, action: 'delete' }); }
      else {
        const origin = { ...(cur.origin || {}), gone: now, ...(g.action === 'disable' && cur.enabled !== false ? { goneOff: 1 } : {}) };
        updateTarget(g.targetId, g.action === 'disable' ? { enabled: false } : {}, { origin });
        out.gone.push({ key: g.key, name: g.name, action: g.action });
      }
      if (cur.agent) out.agents.push(cur.agent);
    } catch (e) { out.errors.push({ key: g.key, name: g.name, reason: String(e?.message || e).slice(0, 200) }); }
  }
  out.agents = [...new Set(out.agents)];
  // v2.932(점검 D1-04): 자동 등록이 아무것도 바꾸지 않았으면(전부 건너뜀) 이벤트·상태 파일을 남기지 않는다 — 5분마다 '변경 없음' 이 쌓여
  //   이벤트 링(EVENT_MAX)이 실제 감지·적용 기록을 밀어냈다. 실패(추가 취소)는 같은 문구가 바로 앞 자동 이벤트와 같을 때만 생략한다(무음 실패 금지).
  const auto = batchPrefix === 'settings-auto';
  const nothing = !out.added && !out.changed.length && !out.gone.length && !out.errors.length && !out.saveFailed;
  if (auto && nothing && out.committed) return out;
  if (!auto || out.added || out.changed.length || out.gone.length) saveState({ queued: auto });
  const parts = [];
  if (out.added) parts.push(`추가 ${out.added}(점검 ${out.newTests})`);
  if (out.changed.length) parts.push(`주소 반영 ${out.changed.length}`);
  if (out.gone.length) parts.push(`사라짐 처리 ${out.gone.length}`);
  if (!out.committed) parts.push(`추가 취소(오류 ${out.addErrors.length})`);
  if (out.saveFailed) parts.push('감시 대상 파일 저장 실패(메모리에만 반영 — 포탈 로그 확인)');
  if (out.errors.length) parts.push(`실패 ${out.errors.length}`);
  const summaryText = `${parts.join(' · ') || '변경 없음'}${user ? ` · by ${user}` : ''}`;
  if (auto) {
    if (nothing && _lastAutoSummary === summaryText) return out;   // 같은 실패의 반복 — 첫 번은 남겼다
    _lastAutoSummary = nothing ? summaryText : '';
  }
  pushEvent({ kind: auto ? 'auto' : 'apply', text: `배치 ${batch} — ${summaryText}` });
  return out;
}

/**
 * v2.988 '법인 폴더로 정리' — 순수 계획. 경로 기준 엣지 배정이 맡는 대상(옮기기 전 · 뒤 어느 쪽이든)은 **건너뛴다**(사용자 결정 —
 *   옮기면 엣지 배포본과 경로가 달라지고, 배정 범위 밖으로 나가면 그 엣지가 대상을 잃는다). byAgent 엣지 대상은 옮긴 뒤 배정을 다시 굳힌다.
 * @param {object[]} rows 지금 분류한 카탈로그 행 · @param {string[]} keys · @param {(target)=>{agent,mode}} edgeOf 배정 판정(central/svcmonAssignSync edgeOfTarget)
 */
export function planRepath(rows, keys, { svcTargets = null, edgeOf = () => ({ agent: '', mode: '' }), assignUnreadable = false } = {}) {
  const want = new Set((Array.isArray(keys) ? keys : []).map(t).filter(Boolean));
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const all = svcTargets || listTargets();
  const byId = new Map(all.map((x) => [x.id, x]));
  // v2.988(반증 R4 — 재현): 옮길 폴더에 같은 구분 · 이름의 대상이 있으면(또는 이번에 옮길 다른 대상과 겹치면) 경로 · 이름 식별이 갈린다 —
  //   엣지 bulkAddTargets(dedup) 가 한쪽을 건너뛰어 감시가 빠지고 ack 가 mismatch 였다. 설정 연동 적용의 nameKeyOf 와 같은 키(구분 포함).
  const keyOf = (kind, p, name) => `${t(kind || 'infra')}\u0001${nameKeyOf(p, name)}`;
  const taken = new Map(all.map((x) => [keyOf(x.kind, x.path, x.name), x.id]));
  const move = []; const skip = [];
  for (const k of want) {
    const r = byKey.get(k);
    if (!r || !r.repath) { skip.push({ key: k, name: r?.name || '', reason: '옮길 경로가 없습니다(지금 분류로는 이미 제자리이거나 사람이 옮긴 대상입니다).' }); continue; }
    const st = byId.get(r.targetId);
    if (!st) { skip.push({ key: k, name: r.name, reason: '대상이 이미 지워졌습니다.' }); continue; }
    // v2.988(반증 R5 — 재현): 분류(카탈로그 읽기) 뒤 사람이 옮겼으면 그 자리를 존중한다 — 지금 경로가 분류 때 경로 · 설정 연동이 놓은 자리와 같을 때만.
    const placedAt = syncPathOf({ group: SETTING_KINDS[t(st.origin?.kind || r.kind)]?.group }, { label: t(st.origin?.corp) || '전역' });
    if (t(st.path) !== t(r.targetPath) || t(st.path) !== placedAt) { skip.push({ key: k, name: r.name, reason: '대상이 그사이 다른 폴더로 옮겨졌습니다 — 사람이 옮긴 자리는 건드리지 않습니다(카탈로그를 다시 읽으세요).' }); continue; }
    if (assignUnreadable) { skip.push({ key: k, name: r.name, reason: '엣지 배정 파일을 읽지 못했습니다 — 엣지 배정 탭에서 확인한 뒤 다시 하세요.' }); continue; }
    const dest = keyOf(st.kind, r.repath, st.name);
    if (taken.has(dest) && taken.get(dest) !== st.id) { skip.push({ key: k, name: r.name, reason: `옮길 폴더(${r.repath})에 같은 이름의 대상이 이미 있습니다 — 겹치면 엣지가 한쪽을 건너뜁니다(이름을 바꾸거나 한쪽을 정리한 뒤 옮기세요).` }); continue; }
    const before = edgeOf(st); const after = edgeOf({ ...st, path: r.repath });
    if (before.mode === 'path' || after.mode === 'path') {
      skip.push({ key: k, name: r.name, reason: `경로 기준 배정 엣지(${before.mode === 'path' ? before.agent : after.agent})가 맡는 대상입니다 — 옮기면 엣지 배포본과 경로가 달라집니다(엣지 배정 탭에서 범위를 확인한 뒤 옮기세요).` });
      continue;
    }
    taken.delete(keyOf(st.kind, st.path, st.name)); taken.set(dest, st.id);
    move.push({ key: k, name: r.name, targetId: st.id, from: t(st.path), to: r.repath, corp: r.corp, agent: t(st.agent) });
  }
  return { move, skip };
}

/** 계획 실행 — 경로와 출처의 법인 이름만 고친다(대상 id · 점검 id 는 그대로 — 연속 횟수 · 만기 유지). */
export function executeRepath(plan, { now = Date.now() } = {}) {
  const out = { moved: [], errors: [], agents: [] };
  for (const m of plan.move) {
    try {
      const cur = getTarget(m.targetId);
      if (!cur) { out.errors.push({ key: m.key, name: m.name, reason: '대상이 이미 지워졌습니다.' }); continue; }
      updateTarget(m.targetId, { path: m.to }, { origin: { ...(cur.origin || {}), corp: m.corp, syncedAt: now } });
      out.moved.push({ key: m.key, name: m.name, targetId: m.targetId, from: m.from, to: m.to });
      if (m.agent) out.agents.push(m.agent);
    } catch (e) { out.errors.push({ key: m.key, name: m.name, reason: String(e?.message || e).slice(0, 200) }); }
  }
  out.agents = [...new Set(out.agents)];
  if (out.moved.length) pushEvent({ kind: 'apply', text: `법인 폴더로 정리 — ${out.moved.length}건 옮김${out.errors.length ? ` · 실패 ${out.errors.length}` : ''}` });
  return out;
}

/** 출처 해제 — 대상은 그대로 두고 '수동 대상' 으로 바꾼다(다음 동기화가 건드리지 않는다). */
export function detachTarget(id) {
  const cur = getTarget(id);
  if (!cur) return null;
  if (!cur.origin) return { target: cur, changed: false };
  const next = updateTarget(id, {}, { origin: null });
  pushEvent({ kind: 'apply', text: `연동 해제 — ${cur.name} (${cur.origin.key})` });
  return { target: next, changed: true };
}

/** 종류 메타(화면 패싯 라벨 · 설정 화면 링크 · 제외 사유). */
export function kindMeta() {
  const out = {};
  for (const [k, v] of Object.entries(SETTING_KINDS)) {
    out[k] = {
      label: v.label, group: v.group, depth: v.depth, depthLabel: DEPTH_LABEL[v.depth] || v.depth,
      settingsHash: SETTINGS_PATHS[v.settings]?.hash || '', settingsLabel: SETTINGS_PATHS[v.settings]?.label || '',
      excluded: EXCLUDED_KINDS[k] || '',
    };
  }
  return out;
}

/* ───────────────────────────── 주기 감지 ───────────────────────────── */

export const DETECT_INTERVAL_MS = 5 * 60_000;
export const FIRST_DELAY_MS = 60_000;
/** v2.932(점검 D1-08): 화면 문구용 감지 주기(카탈로그 · /state 배너가 싣는다 — 화면에 '5분' 을 박지 않게). */
export function detectTiming() { return { intervalMs: DETECT_INTERVAL_MS, firstDelayMs: FIRST_DELAY_MS }; }
let _timer = null;
let _running = false;

/** 감지 1회 — 카탈로그 읽기 + 이력 반영 + (켰으면) 자동 등록. 진행 중이면 건너뛴다. */
export async function detectOnce(deps = {}) {
  if (_running) return null;
  // 105회차 A6: 감시 대상 파일을 읽지 못한 동안(읽기 오류 — 빈 목록)에 감지하면 연동 대상이 전부 '새 항목' 으로 보여 거짓 감지 이벤트 · 일별 요약(연동 0)을
  //   남겼다(자동 등록은 save 409 로 막혔다). 다시 읽힐 때까지 감지를 건너뛴다(다음 주기에 다시 본다).
  if (!deps.svcTargets && svcmonStoreReadError()) return null;
  _running = true;
  try {
    let cat = await readCatalog(deps);
    // 1회차 S5: 상태 파일(옵션 · known)을 못 읽었으면 자동 등록을 하지 않는다 — known 이 비어 지운 대상을 되살릴 수 있다.
    const auto = new Set(syncStateReadError() ? [] : getOptions().autoKinds);
    if (auto.size) {
      const known = knownKeys();
      const keys = cat.rows.filter((r) => r.state === 'new' && auto.has(r.kind) && !known.has(r.key)).map((r) => r.key).slice(0, MAX_APPLY);
      if (keys.length) {
        const built = await (deps.build || (async () => (await import('../linkcheck/settingsLinks.js')).buildSettingsTargets()))();
        const builtByKey = new Map((built.targets || []).map((x) => [t(x.id), x]));
        // 자동 등록은 언제나 '중지' 로 — 사람이 확인하고 켠다(대량 등록 마법사의 기본과 같다).
        const plan = planApply(cat.rows, keys, { enabled: false, builtByKey });
        if (plan.add.length) {
          const r = executePlan({ add: plan.add, change: [], gone: [], skip: [] }, { user: 'auto', batchPrefix: 'settings-auto' });
          // v3.18.14(결함 D2 — 재현): 감지값을 자동 등록 **전** 카탈로그로 남겨 개요 '감시 범위' 가 다음 감지(5분)까지 '감시 0 · 미등록 N' 이었다 —
          //   대상을 더했으면 저장소 기준으로 다시 분류한 값을 남긴다(이력 · 일별 요약은 한 감지에 한 번).
          if (r.added) cat = await readCatalog({ ...deps, svcTargets: undefined });
          try {
            const { recordBatch } = await import('./batches.js');
            if (r.added) recordBatch({ id: r.batch, createdBy: 'auto', source: 'settings', kind: 'infra', path: SYNC_ROOT, targets: r.added, tests: r.newTests, note: '설정 연동 자동 등록(중지 상태)' });
          } catch { /* 원장은 부가 정보 */ }
        }
      }
    }
    noteDetection(cat, { at: cat.at, ms: cat.ms, sourceErrors: cat.sourceErrors });
    return cat;
  } catch (e) {
    console.warn('[svcmon] 설정 연동 감지 실패:', e?.message || e);
    return null;
  } finally { _running = false; }
}

/** 감지 타이머 — 엣지 노드(CENTRAL_URL)는 돌리지 않는다(엣지 svcmon 대상은 중앙 배정 사본이다). */
export function startSettingsSyncDetector() {
  if (_timer) return;
  if (String(config.agent?.centralUrl || '').trim()) return;
  const first = setTimeout(() => { detectOnce().catch(() => {}); }, FIRST_DELAY_MS);
  first.unref?.();
  _timer = setInterval(() => { detectOnce().catch(() => {}); }, DETECT_INTERVAL_MS);
  _timer.unref?.();
}
/**
 * v2.960(B): 적용 · 사용/중지 · 시험 직후 감지를 곧바로 한 번 더(2초 묶음) — 개요 '감시 범위' 카드가 다음 5분 감지까지 옛 수를 보이지 않게.
 *   감지 타이머가 돌고 있을 때만(엣지 노드 · 테스트에서는 아무것도 하지 않는다).
 */
let _reqTimer = null;
export function requestDetect(delayMs = 2000) {
  if (!_timer) return false;
  if (_reqTimer) return true;   // 이미 곧 돈다(v3.18.14 — 저장 응답의 detectQueued 가 '안 돈다' 로 거짓 보고하지 않게)
  _reqTimer = setTimeout(() => { _reqTimer = null; detectOnce().catch(() => {}); }, delayMs);
  _reqTimer.unref?.();
  return true;
}

/**
 * v2.960(B): 개요 '감시 범위' — 설정된 시스템 = 감시 중 + 등록됐지만 중지 + 미등록(제외 · 설정 문제 · 사라짐 · 보류는 분모 밖, 따로 센다). 마지막 감지 값(카탈로그를 다시 읽지 않는다).
 *   **관리자(전체 범위)에게만** 싣는다(라우트) — 카탈로그 자체가 adminOnly + fullScopeOnly 다(반증 H1).
 */
export function coverageSummary() {
  if (!_last) return null;
  const c = _last.counts || {};
  const linked = (c.linked || 0) + (c.changed || 0);
  const off = Math.min(linked, c.linkedOff || 0);
  const noChecks = Math.min(linked - off, c.linkedNoChecks || 0);   // 1회차 S10: 켜졌지만 켜진 점검 0개 — 감시 중이 아니다
  return {
    at: _last.at, configured: linked + (c.new || 0), monitored: linked - off - noChecks, stopped: off, noChecks, unregistered: c.new || 0,
    problem: c.problem || 0, excluded: c.excluded || 0, gone: c.gone || 0, held: c.held || 0, intervalMs: DETECT_INTERVAL_MS,
  };
}

/** 이 노드에서 설정 연동을 쓸 수 있는가(엣지 노드는 409). */
export function syncAvailableHere() { return !String(config.agent?.centralUrl || '').trim(); }

export { cleanOrigin };
