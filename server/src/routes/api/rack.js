/**
 * routes/api/rack.js — 특수 기능 '랙 실장도'(도구 키 `rack` · 설계 docs/design/rack-elevation/README.md · 1차 = 원장 + 조회 + 편집 + 엑셀 내보내기).
 *
 * ── 권한 ───────────────────────────────────────────────────────────────────
 *  · 조회: `tools` + 도구 접근(`rack` — toolGate) + **법인 범위**. 법인(DataCenter)은 그 법인에 할당된 vCenter 중 하나라도 조회 범위에 있으면 보인다
 *    (`collectorsDc.js scopedDatacenterView` 와 같은 판정). 할당 vCenter 가 없는 법인은 범위 계정에 보이지 않는다('귀속 없는 데이터 미노출').
 *    범위 밖 전산실 · 법인은 **404**(존재 은닉).
 *  · 편집: **관리자만**(2026-11-20 사용자 결정 '관리자만 편집') — `requireRole('admin')` + 데모 계정 아님(`isAdminDetailUser`) +
 *    그 법인의 할당 vCenter 가 **모두** 쓰기 범위 안(조회 밖 404 → 쓰기 밖 403). 할당 vCenter 가 없는 법인은 전체 범위(조회 ∧ 쓰기) 관리자만.
 *  · 랙 종류(전 법인 공용 목록): 조회 ∧ 쓰기 전체 범위 관리자만(`isFullReadWriteScope`).
 *  · 연결 정보(iDRAC): 서버만 서비스 태그로 잇는다(2026-11-19 사용자 결정). 서버 목록은 범위로 먼저 자른다(`scopeIdracServers`).
 *    관리 주소 · 등록부 서버 이름 · OS 호스트 이름 · 미배치 서버 목록은 관리자 판본에만(2026-11-27 — 조회 계정 응답은 칸 목록 투영 `rack/project.js` · `linkView`).
 *    시리얼(서비스 태그)은 관리자 또는 전체(조회) 범위 계정에게만(2026-11-20 사용자 결정 — rack/CLAUDE.md) — 범위 비관리자에게는 싣지 않고
 *    원장의 글(표시 이름 · 모델 · 랙/전산실/데이터센터/랙 종류 이름 · 이력 · 판)에 든 태그도 걷어 낸다(`textMaskOf`). ⚠ 물리서버 폴더는 범위 관리자에게도 태그를 숨긴다 — 랙은 관리자가 원장을 편집하므로
 *    관리자에게는 보인다(점검 C26: 예전 주석의 '폴더와 같은 기준' 은 틀린 말이었다).
 *  · 엑셀 내보내기: `data.csv` 권한 + 조회와 같은 범위.
 * ── 동시 편집 ──────────────────────────────────────────────────────────────
 *  · 전산실 단위 쓰기(랙 · 장비)는 본문 `rev` 가 지금 판과 같을 때만 반영한다 — 아니면 409 `revConflict` + 지금 rev(조용히 덮어쓰지 않는다).
 * ⚠ 폴링하지 않는다 — 화면은 열 때 1회 + 새로 고침 + 쓰기 뒤 재조회. 응답 캐시는 두지 않는다(원장이 쓰기마다 바뀌고 조회가 가볍다).
 */
import { requirePerm, requireRole } from '../../auth/auth.js';
import { isAdminDetailUser } from '../../auth/demoGuest.js';
import { scopedVcenterIds, writeScopedVcenterIds, isFullReadWriteScope } from '../../auth/scope.js';
import { listDatacenters, getDatacenterAssign, datacentersLoadError } from '../../datacenter/store.js';
import { store } from '../../store.js';
import { logAudit } from '../../audit.js';
import { clientIp } from '../../util/rateLimit.js';
import { invForServer } from '../../insights/analysisServers.js';
import { scopeIdracServers } from '../admin/idracCore.js';
import { loadRegistry as loadIdracRegistry } from '../../idrac/registry.js';
import { unreadableNote } from '../../util/registryCore.js';
import { hwSummaryOf, mgmtHostOf } from '../../idrac/hwSummary.js';
import { partHealthRollup } from '../../idrac/invView.js';
import { cleanText, cleanPlaceInput, cleanRackInput, intIn, rackTotals, serialKeyOf, seenText, matchFold, serialAddressLike, serverCorpOf, LIMITS, KIND_LABEL } from '../../rack/layout.js';
import { altIpLike } from '../../rack/altIp.js';   // 가림 집계의 '구분자를 바꾼 IPv4' 판정(50회차 R50L-1 재설계)
import { projectSite, projectRoom, projectType, projectRack, projectPlace, projectLink, projectDiff } from '../../rack/project.js';
import * as R from '../../rack/db.js';
import { VERSION_KEEP } from '../../rack/versions.js';
import { acquireExport } from '../../util/exportBusy.js';
import { abortWhenClientGone } from '../../util/clientGone.js';
import { createYielder } from '../../util/timeSlice.js';
import { maskedIdToken, MASK_TOKEN_PREFIX } from '../../auth/addressMask.js';
import { tagIndexOf, stripTags, needleIndexOfAsync, replaceNeedles, needleSpans, needleHit, matchLow, charKind } from '../../rack/textMask.js';
import { cleanTag, firstLabelsOf, tagTextOf, realTags, usableTag, fleetServers, fleetAndMaterialServers, absorbFleet, forgetMaterial, currentMaterialSetsAsync, materialSetsOf, materialIndex, ledgerSerialIndex, scopedSerialHostHit, materialSources, fleetSourceGaps, gapAppliesTo, remoteKeysOf, materialGapOf, MaterialGap } from '../../rack/material.js';
import { renderRoomXlsx } from '../../rack/roomXlsx.js';   // 엑셀은 워커에서(26회차 R26L-1)
import { isIPv6 } from 'node:net';
import { ensureRackDemo, purgeRackDemoIfLive } from '../../mock/demo/rack.js';   // 데모(mock 전용 · 빈 원장에만 · 2026-12-03)
import { isMockMode } from '../../mock/demo/flags.js';

const toolsPerm = requirePerm('tools');
const csvPerm = requirePerm('data.csv');
const adminRole = requireRole('admin');
const userOf = (req) => req.user?.username || 'anonymous';
const audit = (req, action, target, detail = '') => logAudit({ user: userOf(req), action, target, detail, ip: clientIp(req) });
const ID_RE = /^[a-f0-9]{16}$/;
const isId = (v) => typeof v === 'string' && ID_RE.test(v);

// ───────────────────────── 범위(법인) ─────────────────────────

/** 법인 → 할당 vCenter 목록. */
function corpVcenters() {
  const out = new Map();
  for (const [vc, dc] of Object.entries(getDatacenterAssign() || {})) {
    const d = String(dc || ''); if (!d) continue;
    if (!out.has(d)) out.set(d, []);
    out.get(d).push(String(vc));
  }
  return out;
}

/**
 * 이 사용자가 보는 · 고칠 수 있는 법인(순수에 가깝게 — 입력은 스냅샷 · 할당표).
 * @returns {{ read: Set<string>|null, write: Set<string>|null, isAdmin: boolean }}  null = 전부
 */
export function corpAccessOf(user, snap, vcOfCorp = corpVcenters()) {
  const rset = scopedVcenterIds(user, snap);
  const wset = writeScopedVcenterIds(user, snap);
  const isAdmin = isAdminDetailUser(user);
  let read = null;
  if (rset) {
    read = new Set();
    for (const [corp, vcs] of vcOfCorp) if (vcs.some((v) => rset.has(v))) read.add(corp);
  }
  let write = null;
  if (!isAdmin) write = new Set();
  else if (wset) {
    write = new Set();
    for (const [corp, vcs] of vcOfCorp) if (vcs.length && vcs.every((v) => wset.has(v)) && (!read || read.has(corp))) write.add(corp);
  }
  return { read, write, isAdmin };
}
const canRead = (acc, corp) => !acc.read || acc.read.has(corp);
const canWrite = (acc, corp) => acc.isAdmin && (!acc.write || acc.write.has(corp));
const accessOf = (req) => corpAccessOf(req.user, store.get());
/** 시리얼을 보여 줄 수 있는가 — 전체(조회) 범위 계정 또는 관리자. */
const serialsVisible = (req) => isAdminDetailUser(req.user) || !scopedVcenterIds(req.user, store.get());

/**
 * 19회차 반증 S19-1(재현): 법인 목록 · vCenter 할당(datacenters.json)을 못 읽으면 범위 판정(`corpAccessOf`) · 서버의 법인(`serverCorpOf`)이 빈 표로 돌았다 —
 *   범위 계정은 200 + 빈 목록 · 자기 전산실 404, 전체 범위 관리자는 모든 법인이 '법인 목록에 없음' · 서버가 전부 '찾지 못함' · 미배치 0 을 받고 쓰기도 통과했다.
 *   못 읽은 것을 '없음' 으로 답하지 않는다(루트 CLAUDE.md — 등록부 · 설정을 못 읽었으면 빈 목록 대신 503). 조건이 전역이라 id 마다 답이 갈리지 않는다(존재 은닉 유지).
 * @returns {null|R.RackError}
 */
function corpListUnreadable() {
  let le = null;
  try { le = datacentersLoadError(); } catch { le = { reason: '' }; }
  if (!le) return null;
  return new R.RackError(503, `법인 목록(DataCenter · vCenter 할당)을 읽지 못해 지금은 랙 실장도를 보여 주거나 고치지 않습니다(${unreadableNote(le, { short: true })}) — 법인 범위를 가를 수 없어 빈 목록으로 답하지 않습니다. 관리자에게 알리세요.`, { code: 'settingsUnreadable' });
}
/**
 * 기록 관리(mask-seen · mask.forget)가 '지금 값' 을 가를 수 없을 때의 503 본문 — 판정은 `rack/material.js fleetSourceGaps` 하나(19회차 S19-1 · 20회차 R20S-4).
 * 코드는 19회차 그대로 `registryUnreadable`(화면 · 시험이 보는 값) · 사유에 어느 재료인지.
 */
function materialGapBody(gap, tail) {
  // 21회차 R21S-1: 받지 못한 엣지면 어느 수집 서버인지 밝힌다(기록 관리는 전체 범위 관리자 전용 — 설정에서 보는 이름) · 꺼진 엣지가 기록 관리를 붙잡고 있을 때 할 일.
  const edges = Array.isArray(gap?.edges) ? gap.edges.slice(0, 10) : [];
  const who = edges.length ? ` 받지 못한 수집 서버: ${edges.join(', ')}${gap.edges.length > edges.length ? ` 외 ${gap.edges.length - edges.length}곳` : ''} — 응답하지 않으면 설정의 수집 서버 상태를 확인하고, 쓰지 않는 수집 서버면 끄세요(꺼진 수집 서버는 기다리지 않습니다).` : '';
  // 33회차 R33L-1: 일부만 받은 수집 서버(상한 · 형식으로 원소를 버림) — 할 일이 다르다(기다려도 풀리지 않는다)
  const cutAll = Array.isArray(gap?.cutEdges) ? gap.cutEdges : [];
  const cut = cutAll.slice(0, 10);
  const whoCut = cut.length ? ` 일부만 받은 수집 서버: ${cut.join(', ')}${cutAll.length > cut.length ? ` 외 ${cutAll.length - cut.length}곳` : ''} — 설정의 수집 서버 상태에서 버린 서버 원소 수를 확인하세요(상한 COLLECTOR_REMOTE_SERVERS_MAX 를 넘었거나 형식이 틀린 원소).` : '';
  return { ok: false, code: 'registryUnreadable', reason: `${gap?.what || '서버 목록 재료'} 을(를) 다 읽지 못해 지금 등록부에 있는 값인지 가를 수 없습니다 — ${tail}${who}${whoCut}` };
}

/** 27회차 R27S-1: 엑셀 만들기 실패 본문 — 공용 워커 코드(timeout · worker-oom · worker-exit · worker-error)는 `code` 로도 싣는다(화면은 사유만 본다). */
export function xlsxFailBody(e) {
  const msg = String(e instanceof Error ? e.message : (e ?? '')).trim().slice(0, 200).replace(/[.。]+$/, '');   // 빈 메시지 Error 는 'Error' 가 아니라 사유 없음
  console.error('[rack] 엑셀 만들기 실패:', msg);
  const code = typeof e?.code === 'string' && /^(?:timeout|worker-[a-z]+)$/.test(e.code) ? `xlsx-${e.code}` : 'xlsx-failed';
  return { ok: false, code, reason: `엑셀을 만들지 못했습니다${msg ? ` — ${msg}` : ''}.` };
}

function sendErr(res, e) {
  if (e instanceof R.RackError) return res.status(e.status).json({ ok: false, reason: e.reason, ...e.extra });
  console.error('[rack] 처리 실패:', e?.message);
  return res.status(500).json({ ok: false, reason: '처리하지 못했습니다(서버 오류).' });
}

// ───────────────────────── 연결(서버 — 서비스 태그) ─────────────────────────

// 자리표시 태그 판정 · 태그 정리 · 재료 모으기는 `rack/material.js` 로 옮겼다(2026-11-27 — 재료 하위 체계: 세대별 색인 · 흡수 · 주기 흡수).
export { usableTag };
/** 테스트 전용 — 가림 함수(시리얼 칸 검사의 세대 색인 판정과 범위 판정을 대조한다). */
export { textMaskOf as _textMaskOfForTest };
export { _resetAbsorbForTest } from '../../rack/material.js';

export const UNPLACED_MAX = 2000;   // 미배치 서버 목록에 싣는 최대 대수(법인 하나) — 넘으면 unplacedTotal 이 더 크고 화면이 밝힌다
const HEALTH = { ok: 'ok', warning: 'warn', critical: 'crit' };
// 23회차 R23S-2(재현 · 그 전부터): 엣지가 올린 값으로 일반 객체를 찾아 '__proto__' · 'constructor' 가 객체 · 함수를 돌려줬다(관리자 응답 '{}' · 칸 사라짐 · 조회 계정 '[object Object]') — 제 칸만.
const healthOf = (v) => { const k = String(v || '').toLowerCase(); return Object.hasOwn(HEALTH, k) ? HEALTH[k] : (v ? 'unknown' : ''); };

/** 그 법인의 서버(범위로 먼저 자름) — 서비스 태그 키 → 서버. `all` = 요청당 한 번 읽은 등록부(`viewerOf`). */
function corpServers(req, corpId, all) {
  const assign = getDatacenterAssign() || {};
  const { servers } = scopeIdracServers(req, all);
  const byKey = new Map();
  const list = [];
  for (const s of servers) {
    if (serverCorpOf(s, assign) !== corpId) continue;   // 법인 판정은 하나(`rack/layout.js serverCorpOf` — 데모 원장 넣기와 같은 함수)
    let inv = null; try { inv = invForServer(s); } catch { inv = null; }
    // 등록부 칸이 자리표시 값('None' 등)이면 인벤토리의 진짜 태그로 넘어간다(5회차 점검 정확성 관찰 4 — 진짜 태그가 있는데도 잇지 못하는 서버가 됐다).
    //   태그는 보이지 않는 글자를 지우고 다듬은 값으로 본다(연결 키 · 화면에 싣는 태그 · 가림 재료가 같은 값 — 등록부는 trim 만 한다 · 5회차 점검 보안 1 의 남은 쪽).
    //   태그 글은 가림 재료(`rack/material.js addMaterialOf`)와 같은 함수로 만든다(24회차 R24S-1 — 수로 온 태그가 여기서는 태그인데 재료에서는 빠졌다).
    const regTag = cleanTag(tagTextOf(s.serviceTag)); const invTag = cleanTag(tagTextOf(inv?.system?.serviceTag));
    const tag = usableTag(regTag) ? regTag : usableTag(invTag) ? invTag : (regTag || invTag);
    // 자리표시 태그('To Be Filled By O.E.M.' 같은 화이트박스 기본값 · 'None' · '0000000')는 **연결 키가 아니다**(4회차 점검 정확성 4 — 재현): 서로 다른 서버 여러 대가 같은 값이라,
    //   키로 쓰면 원장의 장비가 그중 먼저 온 서버에 이어져 남의 상태를 보이고, 한 대를 놓는 순간 나머지가 미배치 목록에서 사라졌다. 태그를 못 읽은 서버와 함께 센다(serversNoTag).
    //   ⚠ 진짜 태그가 둘인 것(중앙 등록 + 엣지가 올린 같은 서버)은 그대로 먼저 온 서버에 잇는다 — 같은 장비다.
    const key = usableTag(tag) ? serialKeyOf(tag) : '';
    const row = { s, inv, tag, key };
    list.push(row);
    if (key && !byKey.has(key)) byKey.set(key, row);
  }
  return { byKey, list };
}

/**
 * 비관리자 판본의 글자 가림(요청당 하나 — 1회차 점검 S1 · S2 · 2회차 점검 1~6). **가림은 이 함수 하나가 정한다**(순서 · 재료 · 판정):
 *  ① 주소 먼저: 낱말 단위로 IP 리터럴(IPv4 가 든 낱말 · **엄격한** IPv6 리터럴 · 대괄호 + 포트)과 등록 주소와 같은 낱말 → 토큰,
 *     그다음 가림 재료(등록부 **전체** + 한 번이라도 본 값의 기록 — `rack/material.js` 세대별 색인)의 관리 주소(대소문자 무시) → '(주소 가림)' — FQDN · IP 는 글 속 어디든, 점 없는 짧은 이름은 호스트 이름 낱말 통째일 때만
 *     (`rack/textMask.js` 경계 규칙). ⚠ IPv6 는 다른 iDRAC 화면의 `addressMatcher`(콜론 2개 + 16진이면 주소 — 식별자 칸용)보다 **엄격하다**:
 *     글에는 시각 '12:30:45' · 포트 '1:2:3' · 이력의 '이름: 랙' 이 흔하다(2회차 반증 C3 가) — 16진 · 콜론 구간의 마디 묶음이 유효한 IPv6('::' 또는 8마디) · MAC 일 때만(`hasIpv6`).
 *  · 판정 앞에서 글과 **재료 양쪽**의 보이지 않는 글자를 지운다(`layout.js dropInvisible` — 한쪽만 지우면 어긋난다).
 *  · 태그 재료에서 자리표시 값(`bmusage/commonTag.js isPlaceholderTag` — 'None' · 'Default string' · '0000000')은 뺀다(2회차 반증 C2 — 'phone-01 none' 이 지워졌다).
 *  ② 태그 나중: 시리얼을 가리는 판본(범위 비관리자)만 — 등록부 서비스 태그 + 그 법인 원장의 시리얼 + (그 행 · 그 장비의 시리얼)을 비교 키로 걷어 낸다.
 *     순서가 반대면 'idrac-<태그>.<도메인>' 에서 태그가 먼저 '•••' 가 되어 주소가 등록 주소와 맞지 않는다(2회차 점검 3).
 *  · `name(s, tags?)` = 이름 하나(표시 이름 · 랙/전산실/데이터센터/랙 종류 이름 · 판 차이의 항목 이름) — 통째로 주소면 '이름 가림', 아니면 ① ②.
 *    (등록부 서버 이름은 2026-11-27 부터 조회 계정에 싣지 않는다 — 가리지 않고 뺀다.)
 *  · `text(s, tags?)` = 글 한 줄 — ① ②.
 *  · `row(detail, tags, action)` = 이력 · 판 행(db 층이 그 행의 tags 를 넘겨준다) — tags 를 모르는(null) 옛 장비 글은 시리얼을 가리는 판본에 통째로 가린다.
 * ⚠ 원장 표시 이름(label)은 관리자가 공개한 이름으로 본다 — 주소와 (가림 판본의) 태그만 가리고, 호스트 이름처럼 보이는 이름은 그대로 둔다(랙 그림의 장비 이름이 비면 조회 계정에게 쓸모가 없다).
 */
const HIDDEN_ADDR = '(주소 가림)';
/** 가림 집계가 '조회 계정이 받는 글' 에서 가린 자리를 찾는 표지 — 토큰(`maskedIdToken` — 'masked-' + 16진 12자) · '(주소 가림)' · '(이름 가림)'(55회차 R55S-1). */
const CENSUS_MASK_MARK = new RegExp(`${MASK_TOKEN_PREFIX}[0-9a-f]{12}|\\((?:주소|이름) 가림\\)`, 'g');
/** 집계가 '넓히면' 두 칸을 볼 조각(순수 — 시험용으로도 내보낸다): 가림이 바꾸지 않았으면 글 통째 · 바꿨으면 가린 자리에서 끊은 나머지(토큰 끝의 숫자가 이웃 숫자와 IPv4 창을 만들지 않게). */
export const censusParts = (c, masked) => (masked !== c ? masked.split(CENSUS_MASK_MARK) : [c]);
const PLAIN_MASK = Object.freeze({ admin: true, showSerial: true, name: (s) => s, text: (s) => s, row: (s) => s, serial: (s) => s, match: () => false });
const OPEN_P = new Set(['(', '[', '{', '<', '"', "'", '‘', '“']);
const CLOSE_P = new Set([')', ']', '}', '>', '"', "'", '’', '”', ',', ';', '.', ':']);   // ':' = 이력 글의 '이름: 랙'
/**
 * 낱말의 앞뒤 문장 부호를 뗀 알맹이의 구간 [a, b)(정규식의 `+$` 를 쓰지 않는다 — 긴 입력에서 O(n²)). 대괄호 IPv6(+ 포트)는 대괄호 안.
 * `plain` = 뗀 것이 문장 부호뿐인가(대괄호 지름길이 아니다 — 그때는 앞뒤 조각을 그대로 붙여도 된다).
 */
function coreSpan(w) {
  let a = 0; let b = w.length;
  if (w[a] === '[') { const k = w.indexOf(']'); if (k > 1) return { a: 1, b: k, plain: false }; }
  while (a < b && OPEN_P.has(w[a])) a += 1;
  while (b > a && CLOSE_P.has(w[b - 1])) b -= 1;
  return { a, b, plain: true };
}
const wordCore = (w) => { const { a, b } = coreSpan(w); return w.slice(a, b); };
// 낱말 안에서 16진 구간의 이웃이 '이어지는 글자' 인가 — 라틴 글자 · 숫자만(한글 조사 'fe80::1에' · 문장 부호는 경계 — textMask.js 의 글자 갈래와 같은 기준).
const isLatinLD = (ch) => charKind(ch) === 1;
/** 가린 낱말의 토큰 — 공용 함수는 'masked-' 로 시작하는 값을 이미 토큰으로 보고 그대로 돌려준다. 글에서는 그런 낱말도 원문이므로 한 번 감싼다(4회차 점검 보안 5). */
const textToken = (v) => maskedIdToken(v.startsWith(MASK_TOKEN_PREFIX) ? `text:${v}` : v);
/** 낱말 안에 IPv4 꼴(점으로 나뉜 1~3자리 숫자 묶음이 4개 이상 이어짐)이 있는가 — 'node.10.20.30.97' · '[BMC]10.20.31.11' · '10.20.30.99.' · 'Unity 5.3.0.0' 의 낱말. */
function hasIpv4(w) {
  for (const m of w.matchAll(/[0-9.]+/g)) {
    if (m[0].length < 7) continue;
    let n = 0;
    for (const part of m[0].split('.')) { n = part.length >= 1 && part.length <= 3 ? n + 1 : 0; if (n >= 4) return true; }
  }
  return false;
}
const MAC_RE = /^[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}$/;
const IPV6_RUN_MAX = 80;      // 이보다 긴 16진 · 콜론 구간은 주소가 아니다(IPv6 는 39자 · 뒤에 포트 · 이름표가 붙어도 이 안)
/**
 * 낱말 안에 IPv6 리터럴 · MAC 이 있는가(엄격). 16진 · 콜론이 이어진 구간을 콜론으로 나눈 **마디의 연속 묶음** 가운데 하나라도
 *   ① 통째로 유효한 IPv6 이고(`net.isIPv6`) '::' 가 있거나 8마디이거나 ② MAC(두 자리 × 6)이면 주소다.
 * 묶음이 구간의 처음(끝)에서 시작하면(끝나면) 그 앞(뒤) 글자가 라틴 글자 · 숫자가 아니어야 한다('std::string' 의 'd::' · 'xfe80::1' 제외) —
 *   구간 안쪽의 묶음은 콜론이 경계다. 그래서 이름표나 포트가 콜론으로 붙은 꼴도 잡는다: 'ip:2001:db8::a1' · 'MAC:0a:1b:2c:3d:4e:5f' · 'fe80::77:end' ·
 *   '1:2:3:4:5:6:7:8:8443' · 이력의 '이름: 랙'(4회차 점검 보안 2 · 정확성 1 — 예전엔 앞뒤 글자 검사가 콜론을 떼는 것보다 먼저라 주석과 달랐다).
 * 'https://[2001:db8::a]/ui' · 'net 2001:db8::a/64' · 'ip=fe80::1%eth0' 는 주소, '12:30:45' · '1:2:3' · 'AB:CD:' 는 아니다.
 */
function hasIpv6(w) {
  for (const m of w.matchAll(/[0-9a-fA-F:]+/g)) {
    const run = m[0];
    if (run.length < 3 || run.length > IPV6_RUN_MAX || !run.includes(':')) continue;
    if (!/[0-9a-fA-F]/.test(run)) continue;   // 콜론뿐인 구간은 묶음을 만들어 보지 않는다(':' × 80 에 89µs 였다 — 5회차 점검 성능 관찰)
    const parts = run.split(':');
    const n = parts.length;
    const leftOpen = !isLatinLD(w[m.index - 1]); const rightOpen = !isLatinLD(w[m.index + run.length]);
    for (let i = 0; i < n; i += 1) {
      if (i === 0 && !leftOpen) continue;
      // IPv6 는 많아야 8마디 + '::' 의 빈 마디 — 묶음 길이는 9 까지만 본다(구간이 길어도 일은 '마디 수 × 9').
      for (let j = Math.min(n - 1, i + 8); j > i; j -= 1) {
        if (j === n - 1 && !rightOpen) continue;
        const cand = parts.slice(i, j + 1).join(':');
        if (cand.length === 17 && MAC_RE.test(cand)) return true;
        if ((j - i === 7 || cand.includes('::')) && /[0-9a-fA-F]/.test(cand) && isIPv6(cand)) return true;
      }
    }
  }
  return false;
}
/**
 * 가림 함수 하나 — `ix` = 세대별 색인(`rack/material.js materialIndex` — 주소 변형 집합 · 글 속 주소 색인 · 함대 태그 색인),
 * `corpIdx` = 원장 시리얼의 색인(`rack/material.js ledgerSerialIndex` — 전 법인을 합친 하나 · 배열도 받는다). 시리얼을 보는 판본은 태그를 가리지 않는다.
 */
function textMaskOf({ admin, showSerial, ix, corpIdx = null }) {
  if (admin) return PLAIN_MASK;
  const { addrSet, hostIdx } = ix;
  const spIdx = ix.spIdx !== undefined ? ix.spIdx : hostIdx;   // 공백 든 바늘 색인(`material.js hostIndexOf`) — 없는 색인(시험이 손으로 만든 것)이면 전체로(같은 답 · 느릴 뿐)
  // 53회차 R53S-1(재현 · 52회차 NFC 가 만든 것): 판정은 눈 글을 **판정용 접기**(`layout.js matchFold` — 'é' → 'e' · 같은 길이)로 본 글에서, 바꾸기는 눈 글에서 한다.
  //   주소 통째 · IPv4 · IPv6 · MAC 판정(아래 `f` 로 시작하는 인자)은 접은 글을, 바늘 · 태그 찾기(`replaceNeedles` · `needleHit` · `stripTags`)는 안에서 같은 접기를 쓴다.
  const hostEq = (v) => !!v && addrSet.has(matchLow(v.trim()));
  const match = (v) => { if (typeof v !== 'string' || !v.trim()) return false; const f = matchFold(v).trim(); return hostEq(f) || hasIpv4(f) || hasIpv6(f); };
  // corpIdx = 법인 하나의 색인 또는 여러 법인의 색인 배열(13회차 L13-1 — 법인마다 캐시한 색인을 그대로 · `stripTags` 는 색인 여럿을 한 번에 훑는다)
  const tagIdxs = showSerial ? [] : [ix.fleetTagIdx, ...(Array.isArray(corpIdx) ? corpIdx : [corpIdx])].filter(Boolean);
  /**
   * 낱말 하나가 IP 리터럴(또는 등록 주소 그대로)을 품었는가.
   *  · 문장 부호를 뗀 알맹이 · 낱말 통째가 등록 주소와 같은가(대소문자 무시).
   *  · 낱말 안의 IPv4 꼴 · 엄격한 IPv6 리터럴 — 문장 부호 · 다른 글자와 붙은 주소('[BMC]10.20.31.11' · 'https://[2001:db8::a]/ui' ·
   *    'net 2001:db8::a/64' · 'ip=fe80::1%eth0' · 'node.10.20.30.97')도 잡는다(3회차 점검 1 · 4).
   */
  const ipWord = (fw) => {   // fw = 접은 낱말
    const core = wordCore(fw);
    if (hostEq(core) || hostEq(fw)) return true;
    return hasIpv4(fw) || hasIpv6(fw);
  };
  /**
   * IP 낱말 하나를 토큰으로. 알맹이가 주소이고 뗀 것이 문장 부호뿐이면 부호는 남긴다('(10.9.8.201):' → '(masked-…):' — 같은 주소는 어느 글에서나 같은 토큰).
   * 그 밖에는(주소가 알맹이 밖에 걸친 '[BMC]10.20.31.11' · 대괄호 + 포트) 낱말 통째를 토큰 하나로 — 주소 조각을 남기지 않는다.
   */
  const maskWord = (w, fw) => {   // w = 눈 글의 낱말 · fw = 그 낱말을 접은 것(같은 길이 — 위치는 fw 로 정하고 남기는 부호는 w 에서)
    const { a, b, plain } = coreSpan(fw);
    const core = fw.slice(a, b);
    if (plain && core && (hostEq(core) || hasIpv4(core) || hasIpv6(core))) return w.slice(0, a) + textToken(core) + w.slice(b);
    return textToken(fw);
  };
  // 순서: ① IP 리터럴 낱말을 **원문 낱말에서 먼저** 토큰으로 ② 그다음 등록 주소를 글 속에서 치환.
  //   반대면 등록 IP '10.20.30.4' 가 다른 IP '10.20.30.45' 의 앞부분만 가려 '(주소 가림)5' 가 남는다(3회차 점검 2).
  // 56회차 R56S-2(S 재현 · 51회차 허용 목록부터): 등록 주소 찾기는 **토큰으로 바꾸지 않은 낱말이 이어진 구간 통째**(사이 공백째)에서 한다 — 전에는 숫자가 든 글을
  //   낱말마다 찾아, 눈이 허용 목록 밖 글자(태국 · 아랍 …)를 공백으로 바꾼 등록 주소('idrac-ab.   .example' — 공백 든 바늘)가 숫자 든 글(모델 'U12 console …' ·
  //   이력 'bmc … → K U3')에서 걸리지 않았다(50회차 판은 가렸다 · 숫자 없는 글은 그때도 통째로 찾았다). 토큰으로 바꾼 낱말은 다시 훑지 않는다(토큰의 16진 글자를 짧은 주소가 건드리지 않게).
  // 56회차 R56S-1(S 재현 · 11-26 부터): **칸 값 통째가 낱말 하나**면 숫자가 없어도 이름 칸(`name`)과 같은 통째 판정(`ipWord` — 등록 주소와 같은가) — 전에는 랙 이름 'db' 는
  //   가리고 줄 · 용도 · 모델 · 이력의 'db' 는 원문이었다(가림 집계는 '가려져 보이는 글' 로 셌다). 여러 낱말 글 속의 3자 미만 주소는 그대로 찾지 않는다([m20] 11-27 결정 —
  //   짧은 이름 과잉 가림 방지 · 타협으로 rack.md 56). 통째 값의 숫자 없는 주소도 숫자 든 주소처럼 토큰이 된다(같은 주소는 어느 칸에서나 같은 토큰).
  // 57회차 R57S-2(S 재현 · 51회차 허용 목록부터 — 56회차 R56S-2 의 덜 고침): 공백 든 등록 주소(눈 꼴 'idrac-ab.   .example')가 **토큰으로 바꿀 낱말에 걸치면**
  //   ('bmc idrac-ab.ไทย.example(10.20.30.40)' · ',10.20.30.41' · '/fe80::1' 이 붙은 꼴) 걸친 낱말을 모두 묶어 토큰 하나로 — 전에는 IP 낱말 '.example(10.20.30.40)' 이
  //   먼저 토큰이 되어 바늘이 그 경계를 넘지 못해 'bmc idrac-ab.   masked-…)' 로 첫 마디 조각이 남았다(50회차 판은 낱말 하나라 통째 토큰). 걸침은 공백 든 바늘만 만들 수 있다
  //   (공백 없는 바늘은 낱말 하나 안) — 글 전체를 그 바늘의 작은 색인(`spIdx`)으로 한 번 훑고, 토큰 낱말이 하나도 없으면 훑지 않는다. 걸침이 없으면 56회차 판과 같은 결과.
  const addr = (s) => {
    const f = matchFold(s);   // 같은 길이(53회차) — 낱말 자리는 f 로 찾고 글자는 s 에서 자른다
    const one = !/\s/.test(f.trim());   // 칸 값 통째가 낱말 하나
    const words = []; let any = false;   // [시작, 끝, 토큰 | null]
    for (const m of f.matchAll(/\S+/g)) {
      const fw = m[0]; const at = m.index;
      let hit = null;
      if (fw.length > 300) { if (/[\d:]/.test(fw)) hit = textToken(fw.slice(0, 300)); }
      else if (/[\d:]/.test(fw) ? ipWord(fw) : one && ipWord(fw)) hit = maskWord(s.slice(at, at + fw.length), fw);
      if (hit != null) any = true;
      words.push([at, at + fw.length, hit]);
    }
    if (!any) return replaceNeedles(s, hostIdx, HIDDEN_ADDR);
    // 묶음: 낱말 경계를 넘은 공백 든 바늘 구간이 닿는 낱말 범위 — 낱말을 나눠 가진 범위끼리는 합친다(한 바늘이 묶음에 반만 들어가 조각이 남지 않게) ·
    //   토큰 낱말이 든 범위만 묶는다(나머지는 아래 구간 통째 찾기가 그대로 가린다 — 56회차 판)
    const spans = []; let w = 0;
    for (const [a, b] of needleSpans(s, spIdx)) {
      while (w < words.length && words[w][1] <= a) w += 1;
      let j = w; while (j < words.length && words[j][0] < b) j += 1;
      if (j - w < 2) continue;   // 낱말 하나 안의 주소는 그 낱말의 판정 그대로(`maskWord` 가 문장 부호를 남긴다)
      const g = spans[spans.length - 1];
      if (g && w <= g[1]) g[1] = Math.max(g[1], j - 1); else spans.push([w, j - 1]);
    }
    const groups = spans.filter(([i, k]) => { for (let x = i; x <= k; x += 1) if (words[x][2] != null) return true; return false; });
    let out = ''; let from = 0; let gi = 0;
    const flush = (to) => { if (from < to) out += replaceNeedles(s.slice(from, to), hostIdx, HIDDEN_ADDR); };
    for (let i = 0; i < words.length; i += 1) {
      const [at, end, hit] = words[i];
      if (gi < groups.length && groups[gi][0] === i) {
        const last = words[groups[gi][1]];
        flush(at); out += textToken(f.slice(at, last[1])); from = last[1]; i = groups[gi][1]; gi += 1;
      } else if (hit != null) { flush(at); out += hit; from = end; }
    }
    flush(s.length);
    return out;
  };
  // 그 행 · 그 장비의 시리얼(own)과 함대 · 법인 색인을 **한 번에** 훑는다(따로 훑으면 짧은 own 이 다른 장비의 긴 시리얼을 깨뜨려 꼬리가 남는다 — 3회차 점검 정확성 1).
  const tagsOut = (t, own) => (showSerial ? t : stripTags(t, own && own.length ? tagIndexOf(realTags(own)) : null, ...tagIdxs));
  // 판정 앞에서 보이지 않는 글자를 지운다(4회차 점검 보안 4 — '10.20<U+FE0F>.31.5' 는 화면에 주소로 보이는데 판정은 비켜 갔다). 새 입력은 cleanText 가 같은 글자를 지운다 —
  //   48회차 R48S-1 전에는 공백으로 바꿔 저장해 그 전에 저장된 '10.20 .30.71' 꼴은 그대로 보인다(가림 집계 altIp 가 센다).
  const text = (s0, own) => { const s = seenText(s0); return typeof s !== 'string' || !s ? s : tagsOut(addr(s), own); };
  return {
    admin: false, showSerial: !!showSerial, match, text,
    // 이름이 **낱말 하나**이고 그것이 주소면 통째로 '이름 가림'. 여러 낱말이면 주소인 낱말만 가린다('Unity 5.3.0.0 array' 를 통째로 지우지 않는다 — 1회차 반증 판단 2).
    name: (s0, own) => {
      const s = seenText(s0);
      if (typeof s !== 'string' || !s) return s;
      const one = matchFold(s.trim());
      return !/\s/.test(one) && one.length <= 300 && ipWord(one) ? `${textToken(one)} (이름 가림)` : text(s, own);
    },
    row: (detail, own, action) => (!showSerial && own == null && /^place\./.test(String(action || '')) ? R.LEGACY_DETAIL_HIDDEN : text(detail, own || [])),
    // 시리얼 칸의 값(시리얼을 보는 판본) — 주소 꼴(IP · MAC · 등록 주소)이 들어 있으면 비운다(2026-11-27 반증 P3: 시리얼 칸에 적힌 관리 주소가 원문으로 나갔다).
    //   새 입력은 `layout.js cleanPlaceInput` 이 저장 때 거절한다 — 여기는 그 전에 저장된 값 · 되돌린 판의 값.
    //   입력 거절과 같은 판정(`layout.js serialAddressLike` — IP · URL) + 글 속 IP 꼴(MAC 포함) + 등록 주소. 6회차 보안 4: 출력이 URL 을 보지 않았다.
    serial: (s0) => {
      const s = seenText(s0);
      if (typeof s !== 'string' || !s) return '';
      if (serialAddressLike(s)) return '';
      if (matchFold(s).split(/\s+/).some((w) => w && (w.length > 300 || ipWord(w)))) return '';
      return needleHit(s, hostIdx) ? '' : s;   // 맞은 구간이 있는가로(10회차 P10-5 — 치환 결과 비교는 원문이 '(주소 가림)' 이면 '없음' 이 됐다)
    },
    /** 글 속에 등록 주소가 있는가(입력 검사용 — 시리얼 칸에 적힌 등록 주소를 저장 때 거절한다). */
    hasHost: (s0) => { const s = seenText(String(s0 ?? '')); return !!s && (hostEq(s) || needleHit(s, hostIdx)); },
  };
}
/**
 * 요청 하나의 '보는 눈'(판본) — 관리자 여부 · 시리얼 판본 · 가림 함수.
 *  · **재료 흡수는 누가 보든**(관리자 포함): 등록부의 지금 재료를 원장 옆 기록에 더한다(`rack/material.js absorbFleet` — 새 값만 · 인벤토리 태그는 간격).
 *    관리자 요청이 60초에 한 번만 기록해 그 사이 등록됐다 사라진 · 엣지 목록이 비워진 서버의 이름이 원문으로 나갔다(6회차 정확성 D3 · 보안 1 · 반증 R2).
 *  · 비관리자는 세대별 색인(`materialIndex`)으로 가린다 — 기록을 못 읽으면 **503**(6회차 보안 2 — 닫힌 쪽으로 실패).
 *  · `forCorp(법인)` · `forCorps(법인들)` = 원장 글에 쓰는 가림 — 19회차 반증 S19-2 부터 어느 쪽이든 **전 법인 원장의 시리얼**로 가린다(인자는 부르는 쪽 모양 그대로 · 쓰지 않는다).
 */
// 43회차 R43S-2(S 추정 · 메인 재현 — 6회차 기록 관리 · 가림 집계 도입부터): 가림 재료를 쓰지 못한 503 이 사유와 받는 사람을 틀리게 말했다 —
//   ① 관리자만 여는 두 화면(기록 관리 `mask-seen` · 가림 집계 `mask-census`)도 조회 계정용 글('…조회 계정에 원장을 보여 줄 수 없습니다 …(계속되면 관리자에게 알리세요)')을 냈고
//   ② 차례 시한 · 기다림 시한 · 흡수 시한도 '가림 재료 기록을 읽지 못해' 로 보였다(메인 재현 — 등록부 3,000대 · 시한 1ms · 관리자 기록 관리 503).
//   관리자에게는 실제 사유(`MaskUnavailable` 의 글)를 · 조회 계정에는 사유를 단정하지 않는 고정 글을 준다(조회 계정 응답에는 예외 글을 싣지 않는다 —
//   지금 이 경로의 글은 모두 고정 문구지만, 기록 지우기의 일부 지움처럼 안쪽 오류 글을 담는 예외가 앞으로 이 경로로 올 수 있다).
const MASK_UNAVAILABLE_REASON = '가림 재료를 지금 쓸 수 없어 조회 계정에 원장을 보여 줄 수 없습니다 — 잠시 뒤 다시 시도하세요(계속되면 관리자에게 알리세요).';
//   사유 끝의 '(잠시 뒤 다시 시도합니다)' 는 뒤에 붙이는 말과 겹치므로 뗀다.
function adminMaskReason(e) {
  const m = String(e?.message || '').trim().replace(/\(잠시 뒤 다시 시도합니다\)\.$/, '.');
  return `${m || '가림 재료 기록을 지금 쓸 수 없습니다.'} 잠시 뒤 다시 시도하세요.`;
}
export { MASK_UNAVAILABLE_REASON as _MASK_UNAVAILABLE_REASON_FOR_TEST, adminMaskReason as _adminMaskReasonForTest };
const MASK_SATURATED_REASON = '가림 재료가 상한을 넘어 지금은 조회 계정에 원장을 보여 줄 수 없습니다 — 관리자에게 알리세요(관리자는 랙 실장도의 가림 집계 화면에서 재료를 보내는 곳(수집 서버 · 중앙 등록부)을 확인해 고치거나 끄고, 지금 등록부에 없는 기록을 정리합니다).';
let _absorbWarn = '';
async function viewerOf(req) {
  const admin = isAdminDetailUser(req.user);
  // 흡수는 재료 차례 안에서(11회차 구조 재설계 — `rack/material.js absorbFleet`): 등록부는 차례가 온 뒤에 읽고(같은 차례를 기다리는 요청끼리 함께 탄다) ·
  //   읽기 → 모으기 → 대조 사이는 양보하되(9회차 S9-3) 다른 흡수 · 기록 지우기는 끼지 않는다. 이 요청은 그 흡수가 읽은 등록부(`out.all`)를 쓴다.
  const out = { short: 0, shortBy: { h: 0, t: 0 }, all: null };
  if (admin) {
    // 관리자는 가리지 않는다 — 흡수 실패는 경고만(주기 흡수 · 다음 요청이 다시 한다)
    try { await absorbFleet(null, { out }); _absorbWarn = ''; } catch (e) {
      const why = String(e?.message || e).slice(0, 200);
      if (why !== _absorbWarn) { _absorbWarn = why; console.warn('[rack] 가림 재료를 흡수하지 못했습니다(관리자 요청 — 응답은 그대로):', why); }
    }
    // 흡수가 실패해 목록을 따로 읽으면 '다 읽지 못한 재료' 도 그 읽기 바로 옆에서(20회차 R20S-1)
    let all = out.all; let gaps = out.gaps ?? null;
    //   목록과 공백은 같은 읽기 하나로(23회차 R23L-1 — 공백이 원격 서버를 다시 풀지 않게 · `fleetServers()` 와 같은 목록)
    if (all == null) { const fm = fleetAndMaterialServers(); all = fm.all; gaps = fleetSourceGaps(fm); }
    return { admin: true, showSerial: true, all, gaps, ledger: out.ledger ?? null, forCorp: async () => PLAIN_MASK, forCorps: async () => PLAIN_MASK, keepAll: () => {} };
  }
  const showSerial = serialsVisible(req);
  let ix;
  // 시리얼을 가리는 판본(범위 계정)은 인벤토리에서만 읽힌 태그도 **매번** 흡수한다(2회차 반증 B-1 — 그 태그는 이 판본에서만 가린다. 간격을 두면 새로 읽힌 태그가 그 사이 보인다).
  try {
    //   가림 색인은 그 흡수의 **차례 안에서** 베낀 값으로(`index` — 차례가 끝난 뒤에 부르면 기록 지우기 차례가 먼저 돌아 이 요청이 읽은 지금 값이 빠졌다 · 11회차 S11-2)
    await absorbFleet(null, { forceInv: !showSerial, out, index: showSerial ? 'h' : 'ht' });
    // 지금 재료를 다 담지 못했다(기록 상한 + 메모리 몫을 넘은 고장 — `rack/db.js` ⓓ) — 그 값이 든 이름이 원문으로 나가므로 닫힌 쪽으로(7회차 P7-1 · C4 대책의 끝).
    //   **색인을 만들기 전에** 판정한다(8회차 N8-1: 503 을 내기 전에 기록 전체로 색인을 다시 만들어 요청마다 CPU 2.5초+) · 태그는 이 판본이 태그를 가릴 때만 센다(N8-4: 시리얼을 보는 판본까지 503).
    if (out.shortBy.h || (!showSerial && out.shortBy.t)) throw new R.RackError(503, MASK_SATURATED_REASON, { code: 'maskUnavailable' });
    if (!out.ix) throw new R.MaskUnavailable('가림 색인을 받지 못했습니다.');   // 위 판정을 지났으면 늘 있다(없으면 닫힌 쪽으로)
    ix = await out.ix;
  } catch (e) {
    if (e instanceof R.MaskUnavailable) throw new R.RackError(503, MASK_UNAVAILABLE_REASON, { code: 'maskUnavailable' });
    throw e;
  }
  const mark = out.ledger || null;   // 그 흡수가 등록부를 읽기 바로 앞에 잡은 원장 표식(`stableRead` 가 비교한다 · 13회차 L13-1)
  const pause = createYielder(15);
  const keep = new Set();   // 이 요청이 읽은 · 읽는 법인 전부(캐시 상한에서 버리지 않는다 — 14회차 R14L-2)
  // 19회차 반증 S19-2(재현): 법인 글은 그 법인 원장의 시리얼로만 가렸다 — 다른 법인 원장에만 있는 시리얼(등록부에 없는 장비)이 이 법인 글에 적혀 있으면 범위 계정에 원문으로 나갔다.
  //   이제 **모든 원장 글을 전 법인 원장 시리얼 하나로** 가린다(랙 종류 이름과 같은 재료 — 6회차 F1). 색인은 법인마다 캐시한 것(`corpSerialIndex` — 13회차 L13-1 · 원장 표)을
  //   합친 한 벌(`ledgerSerialIndex` — 색인 여럿을 그대로 넘기면 법인 수만큼 느려진다 · 실측). 읽기 · 만들기는 전산실마다 · 조각으로(8회차 N8-5).
  //   이 요청이 읽는 법인(`keep`)은 캐시 상한에서 버리지 않는다(14회차 R14L-2) — 원장 법인 전부를 넣는다.
  //   ⚠ 한 시점 판정(`stableRead`)은 읽은 법인의 번호만 본다(13회차 L13-1 — 다른 법인의 쓰기로 다시 읽지 않게): 응답 도중 다른 법인에 새로 적힌 시리얼은 그 응답 한 번은 재료에 없을 수 있다.
  //   그 시리얼이 이 법인 글에 이미 적혀 있던 경우만 해당한다(다음 요청부터 가린다).
  let allIdx = null;
  const tagMaskOnce = async () => {
    if (!allIdx) {
      allIdx = (async () => {
        const ids = await R.ledgerCorpIds();
        for (const id of ids) keep.add(String(id || ''));
        return ledgerSerialIndex(ids, { labelOf: (id) => (mark ? R.ledgerCorpLabel(id, mark) : null), pause, keep });
      })();
    }
    return textMaskOf({ admin: false, showSerial, ix, corpIdx: await allIdx });
  };
  // forCorps(법인들) · forCorp(법인) — 시리얼을 보는 판본은 태그를 가리지 않고, 가리는 판본은 전 법인 시리얼로 가린다 — 어느 쪽이든 법인과 무관하게 가림 하나(부르는 쪽 모양은 그대로 둔다).
  let one = null;
  const forCorps = async () => {
    if (!one) one = showSerial ? Promise.resolve(textMaskOf({ admin: false, showSerial, ix, corpIdx: null })) : tagMaskOnce();
    return one;
  };
  // keepAll(법인들) — 이 요청이 곧 읽을 법인을 **첫 만들기 앞에** 캐시 상한에서 지킨다(15회차 X15-2: 목록이 법인 하나씩 forCorp 를 부르면 keep 에 '이미 만진 법인' 만 있어,
  //   다른 요청이 담긴 법인 하나를 밀어낸 뒤에는 다음 forCorp 가 곧 읽을 범위 법인을 버리는 연쇄가 났다 — 목록은 원장 법인 전부를 먼저 알린다).
  const keepAll = (corpIds) => { if (!showSerial) for (const c of corpIds || []) keep.add(String(c || '')); };
  return { admin: false, showSerial, all: out.all, gaps: out.gaps ?? null, ix, ledger: mark, forCorp: () => forCorps(), forCorps, keepAll };
}

/**
 * 조회 계정 판본의 읽기를 원장 쓰기와 맞춘다(12회차 X12-2 — 재현 · 그 전부터): 가림 색인은 그 요청의 흡수 차례에서 베끼고 원장은 그 뒤에 읽는다 —
 *   그 사이에 끝난 관리자 쓰기가 막 등록된 서버의 FQDN 을 이름에 넣으면, 이 요청은 그 서버가 없는 색인으로 새 이름을 실어 그 응답 한 번에 원문이 나갔다
 *   (쓰기의 흡수가 기록은 맞추지만 이미 베낀 색인은 맞추지 못한다 · 쓰기의 흡수 실패는 쓰기를 막지 않는다).
 *   흡수 차례가 등록부를 읽기 **바로 앞**에서 원장 표식(`R.ledgerMark`)을 잡고(13회차 L13-1 — 12회차 판은 차례를 기다리기 전), 원장을 다 읽은 뒤 **읽은 법인**
 *   (`corpIds` — 전산실 · 판은 그 법인 하나, 목록은 null = 모든 법인 · 랙 종류 — 랙 종류 이름은 전 법인 시리얼로 가린다)의 번호가 그대로면 읽은 글은 모두 그 등록부 읽기 전에
 *   쓰인 것이다 — 그때 등록돼 있던 주소는 색인에 있다. 바뀌었으면 흡수부터 다시(많아야 `STABLE_TRIES` 번 — 넘으면 503 · 일시 오류). 다시 읽어도 법인 시리얼 색인은
 *   바뀌지 않은 법인의 것을 그대로 쓴다(`corpSerialIndex`). 13회차 L13-1(재현): 번호가 원장 전체에 하나라 다른 법인의 사람 속도 쓰기에도 다시 읽었다.
 *   **관리자 판본도 같은 판정**(16회차 K16-1 — 재현 · 그 전부터): 관리자는 가리지 않지만 응답 하나가 여러 번 읽는다(getRoom · placedSerialIndex · placeWhere —
 *   각각 await). 같은 흡수 차례를 기다린 쓰기 요청은 그 사이(마이크로태스크)에 끼어 커밋한다 — 15회차 X15-1 의 '양보 앞 = 같은 동기 덩어리' 전제는 이 길에서 거짓이었고
 *   (위치 글 4,000곳이 응답에 없는 랙 · 전산실 이름 · 뺀 장비가 목록에 남고 겹침에서는 빠짐), 관리자 판본은 다시 읽지 않았다. 관리자의 표식은 흡수 뒤 · 읽기 **바로 앞**에서
 *   잡는다(가림 색인을 쓰지 않으므로 등록부 읽기 시점과 맞출 까닭이 없다 — 흡수를 기다리는 동안의 쓰기로 헛 다시 읽지 않게). 넘으면 조회 계정과 같은 503(일시 · 웹이 다시 보낸다).
 *   `read(v)` 는 응답 자료만 돌려준다(보내지 않는다 · 다시 불려도 해가 없어야 한다).
 */
export const STABLE_TRIES = 3;
const LEDGER_BUSY_REASON = '랙 원장이 바뀌는 중이라 한 시점의 화면을 맞추지 못했습니다 — 잠시 뒤 다시 시도하세요.';   // 관리자도 받는다(16회차 K16-1)
let _afterViewerForTest = null;
let _beforeDupTotalsForTest = null;
let _dupIdsSpanForTest = null;
/** 시험 전용 — 관리자 전산실 조회의 상대 id 고르기 구간 앞뒤에 **동기로** 부를 일(`fn('start')` · `fn('end')` — 그 구간 안의 최대 정지를 잰다 · 17회차 T17-1). 없으면 null. */
export function _setDupIdsSpanForTest(fn = null) { _dupIdsSpanForTest = fn; }
/** 시험 전용 — 관리자 전산실 조회가 상대 수를 세기(양보) 바로 앞에 끼울 일(그 틈의 원장 쓰기가 응답을 어긋나게 하지 않는지 — 15회차 X15-1). 없으면 null. */
export function _setBeforeDupTotalsForTest(fn = null) { _beforeDupTotalsForTest = fn; }
/** 시험 전용 — 흡수(가림 색인)와 원장 읽기 사이에 끼울 일(끼어드는 쓰기의 순서를 고정한다). 없으면 null. */
export function _setAfterViewerForTest(fn = null) { _afterViewerForTest = fn; }
let _beforeProjectForTest = null;
/** 시험 전용 — 전산실 조회의 한 시점 읽기가 끝나고 투영을 시작하기 바로 앞에 끼울 일(그 틈의 쓰기가 다시 읽기 · 503 을 부르지 않는지 — 48회차 R48L-2). 없으면 null. */
export function _setBeforeProjectForTest(fn = null) { _beforeProjectForTest = fn; }
let _censusRoomPauseForTest = null;
/** 시험 전용 — 가림 집계가 법인 하나를 읽는 틈에 끼울 일(`fn(corpId, try, where)` — where 'index' = 색인을 만든 뒤 글을 읽기 앞 · 'room' = 전산실마다의 양보 틈 · 63회차 R63L-1 ·
 *   'material' = 재료를 다 센 뒤 세대를 다시 보기 앞(corpId null · try = 재료 시도 · 64회차 R64S-1)). 없으면 null. */
export function _setCensusRoomPauseForTest(fn = null) { _censusRoomPauseForTest = fn; }
let _beforeDemoMarksForTest = null;
/** 시험 전용 — 전산실 · 목록 응답의 데모 표시를 읽기 직전(21회차: 표시도 한 시점 읽기 안에서 읽는다 · 목록이면 인자 'tree', 전산실이면 그 응답). */
export function _setBeforeDemoMarksForTest(fn = null) { _beforeDemoMarksForTest = fn; }
/**
 * 받는 쪽이 이미 끊은 요청인가(17회차 K17-1 — 재현: 화면은 쓰기 뒤 다시 불러오기마다 새 GET 을 보내고 앞 응답은 버리는데, 서버는 그 앞 GET 도 끝까지 다시 읽어
 *   병적 원장의 이어 끌어 놓기에서 읽기가 2.1~2.4배 · 마지막 화면이 약 4배 늦었다). 끊긴 요청은 다시 읽지 않는다 — 실측: 클라이언트가 끊으면 `res.destroyed` ·
 *   `req.socket.destroyed` 가 참(keep-alive 의 다음 요청은 거짓). 판정이 틀려도 해는 '다시 읽지 않고 503(일시)' 뿐이다 — 섞인 응답을 보내지 않는다.
 */
const requestGone = (req) => req?.res?.destroyed === true || req?.socket?.destroyed === true;
/**
 * @param {{ adminOnePoint?: boolean }} [o] adminOnePoint — `read` 가 원장을 **한 동기 덩어리에서** 읽어 관리자 응답이 그 결과 하나뿐인 길(판 상세 — 28회차 ⑨)에서만 참.
 *   관리자 판본은 그 사이 쓰기가 있어도 다시 읽지 않는다(29회차 R29L-1 — 재현: 계산마다 쓰기 1건이면 맞는 결과를 세 번 버리고 503 · 장비 2만 대 쓰기 300ms 간격 18/18).
 *   여러 번 나눠 읽는 길(전산실 보기 — 16회차 K16-1)과 가림 재료를 맞춰야 하는 조회 계정은 그대로 비교한다.
 */
async function stableRead(req, read, corpIds = null, { adminOnePoint = false } = {}) {
  for (let i = 0; i < STABLE_TRIES; i += 1) {
    if (i > 0 && requestGone(req)) break;   // 받을 쪽이 없다 — 다시 읽지 않는다(17회차 K17-1)
    const pre = R.ledgerMark();   // 흡수가 표식을 돌려주지 않은 때(없어야 한다)의 닫힌 쪽 — 차례를 기다리기 전
    const v = await viewerOf(req);
    if (_afterViewerForTest) await _afterViewerForTest(i, v);
    const mark = v.admin ? R.ledgerMark() : (v.ledger || pre);
    const out = await read(v);
    // 20회차 R20S-2(재현): 법인 목록 판정은 라우트 입구 한 번이었다 — 읽는 도중 못 읽게 되면 같은 응답이 빈 할당으로(서버 '찾지 못함' · 미배치 0 · 법인 이름이 id) 200 으로 나갔다.
    //   읽은 뒤 다시 본다(못 읽음 상태는 한 번 들면 30초 다시 읽기 간격 동안 유지된다 — 요청 하나 안에서 풀렸다 다시 드는 틈은 그보다 길어야 한다).
    { const ce = corpListUnreadable(); if (ce) throw ce; }
    if (adminOnePoint && v.admin) return out;
    if (!R.ledgerChanged(mark, corpIds)) return out;
  }
  throw new R.RackError(503, LEDGER_BUSY_REASON, { code: 'ledgerBusy' });
}

/**
 * 연결된 서버(iDRAC 등록 서버 — 서비스 태그로 이은 것)의 정보.
 *  · 관리자: 등록부 이름 · OS 호스트 이름 · 관리 주소까지.
 *  · 비관리자: **등록부 서버 이름 · OS 호스트 이름 · 관리 주소는 싣지 않는다**(2026-11-27 사용자 결정 — 설계 docs/design/rack-mask-redesign 결정 6).
 *    IP 로 등록한 서버는 이름이 곧 관리 주소이고, 등록부 이름은 원장의 글이 아니라 사람이 공개 여부를 정한 적이 없다 — 조회 계정은 원장의 표시 이름을 본다.
 *    id 는 항상 토큰(id 가 주소 · 서비스 태그인 등록부가 있다 — 화면은 키로만 쓴다). 모델 · 하드웨어 요약은 칸 목록으로(`project.js projectHw`).
 */
function linkView(row, v) {
  const { s, inv } = row;
  const sys = inv?.system || {};
  const parts = inv ? { psu: partHealthRollup(inv.psus), disk: partHealthRollup(inv.disks), mem: partHealthRollup(inv.memoryDimms), fan: partHealthRollup(inv.fans) } : null;
  const ps = String(sys.powerState || inv?.powerState || '');
  const model = String(sys.model || s.model || '');
  if (v.admin) {
    const rollup = (r) => (r.state ? { state: r.state, ...r.counts } : null);
    return {
      serverId: String(s.id), name: s.name || sys.hostName || '', hostname: sys.hostName || '', model,
      powerState: ps, health: healthOf(sys.health), remote: !!s.remote, collectedAt: Number(inv?.collectedAt) || null,
      parts: parts ? { psu: rollup(parts.psu), disk: rollup(parts.disk), mem: rollup(parts.mem), fan: rollup(parts.fan) } : null,
      hw: hwSummaryOf(inv), mgmtHost: mgmtHostOf(s.host),
    };
  }
  // 비관리자는 칸 목록 투영으로만(`rack/project.js projectLink` — 전원 상태 열거값 · 부품 개수 · 하드웨어 요약 · 가린 모델. 7회차 반증 R7-2)
  return projectLink({
    serverToken: maskedIdToken(String(s.id ?? '')), model, powerState: ps, health: healthOf(sys.health), remote: s.remote,
    collectedAt: inv?.collectedAt, parts, hw: hwSummaryOf(inv),
  }, v);
}

// ───────────────────────── 조회 ─────────────────────────

async function treeView(req, v) {
  const acc = accessOf(req);
  const corps = listDatacenters().filter((d) => canRead(acc, String(d.id)))
    .map((d) => ({ id: String(d.id), name: d.name || String(d.id), writable: canWrite(acc, String(d.id)) }));
  const ids = new Set(corps.map((c) => c.id));
  // 범위 밖 법인의 원장(법인 목록에서 지워진 법인 포함)은 범위 계정에 주지 않는다 — 전체 범위면 '법인 목록에 없음' 으로 밝힌다.
  //   22회차 R22L-1(재현 · 그 전부터): 전체 범위 계정도 범위 목록으로 한 번 훑고 그 결과를 버린 뒤 전체로 다시 훑었다(같은 동기 훑기 두 번 — 장비 18만에서 요청당 약 18~20ms 더) — 한 번만.
  const tree = await R.listTree(acc.read ? ids : null);
  if (!acc.read) {
    const known = new Set(listDatacenters().map((d) => String(d.id)));
    for (const s of tree.sites) if (!known.has(s.corpId) && !corps.some((c) => c.id === s.corpId)) corps.push({ id: s.corpId, name: `${s.corpId}(법인 목록에 없음)`, writable: canWrite(acc, s.corpId), orphan: true });
  }
  // 이름은 그 법인의 가림을 거쳐 칸 목록으로(전산실은 소속 데이터센터의 법인) — 예전엔 원장 행을 그대로 실어 데이터센터 · 전산실 이름이 원문으로 나갔다.
  const corpOfSite = new Map(tree.sites.map((s) => [s.id, s.corpId]));
  const sites = []; for (const s of tree.sites) sites.push(projectSite(s, await v.forCorp(s.corpId)));
  const rooms = []; for (const r of tree.rooms) rooms.push(projectRoom(r, await v.forCorp(corpOfSite.get(r.siteId) || '')));
  return { corps, sites, rooms, ledgerCorps: [...new Set(tree.sites.map((s) => s.corpId))] };
}

/** 겹친 시리얼의 상대 위치를 장비마다 몇 곳까지 싣는가(나머지는 수만 — `serialDupMore`). */
export const SERIAL_DUP_SHOW = 20;
// 위치 글 정렬(숫자 자연 순 — U2 가 U10 앞에) · 콜레이터는 하나를 다시 쓴다(12회차 P12-1 · LW12-1 — 재현: 비교마다 `localeCompare` 가 콜레이터를 새로 만들어
//   큰 겹침 무리에서 전산실 조회가 동기로 0.6~2초 · docs/rules/perf-db.md 의 '정렬 비교기는 Intl.Collator 하나' 규약).
const DUP_ORDER = new Intl.Collator('ko', { numeric: true });
const KEY_ORDER = new Intl.Collator();   // `a.localeCompare(b)`(인자 없음)와 같은 순서
/**
 * 기록 관리의 지울 후보 — 지금 값(`cur`)이 아닌 행의 수와 **가장 오래된 n 건**(처음 본 시각 → 값 · 콜레이터 하나).
 * 43회차 R43L-2(L 재현 · 6회차 정렬 도입부터 — 42회차 L '30만 정지 50~71ms · 결함 아님' 정정: 처음 본 시각이 하나인 꼴(거의 정렬된 입력)에서만 쟀다 ·
 *   흡수 15묶음 꼴 30만 150~202ms · 기록 40만 130~216ms): 지울 후보 전부를 한 덩어리로 거르고 정렬했다. 이제 조각(1,024행)마다 양보하며 후보 2n 개까지 모아
 *   n 개로 줄인다(정렬은 2n 개씩) — 결과는 `전부.sort(같은 비교).slice(0, n)` 과 같다(정렬은 안정 · 후보는 들어온 순서로 쌓고 문턱과 같은 값은 받지 않는다 —
 *   같은 비교 값이면 먼저 들어온 것이 앞).
 */
async function staleTop(rows, cur, n, pause) {
  const cmp = (a, b) => (a.firstSeen || 0) - (b.firstSeen || 0) || KEY_ORDER.compare(a.key, b.key);
  let buf = []; let worst = null; let total = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    if (!cur[r.kind]?.has(r.key)) {
      total += 1;
      if (!worst || cmp(r, worst) < 0) {
        buf.push(r);
        if (buf.length >= 2 * n) { buf.sort(cmp); buf.length = n; worst = buf[n - 1]; }
      }
    }
    if ((i & 1023) === 1023) await pause();
  }
  buf.sort(cmp);
  if (buf.length > n) buf = buf.slice(0, n);
  return { total, list: buf };
}
export { staleTop as _staleTopForTest };
/** 가장 작은 n 개(`rack/db.js smallestN` — 13회차에 상대 무리와 함께 옮겼다 · 시험이 이 이름으로 부른다). */
export const smallestN = R.smallestN;
/** 그 전산실의 법인(조회 범위 밖 · 없으면 '' — 존재를 흘리지 않는다). */
//   있는 전산실 · 없는 전산실이 같은 일을 하게 권한은 늘 먼저 셈하고 늘 견준다(14회차 M14-4 — 법인을 찾았을 때만 셈하던 단락 평가가 범위 밖 · 없음의 시간 차를 넓혔다 · 관찰).
async function readableRoomCorp(req, roomId, acc = accessOf(req)) {
  const corpId = await R.corpOf('room', roomId).then((x) => x?.corpId || '');
  const readable = canRead(acc, corpId);
  return corpId && readable ? corpId : '';
}
async function roomView(req, roomId) {
  const acc = accessOf(req);
  const corpId = await readableRoomCorp(req, roomId, acc);
  if (!corpId) return null;
  // 데모 표시도 같은 한 시점 안에서(21회차 — 원장 번호 확인 뒤에 따로 읽으면 그 사이 쓰기로 장비 내용과 표시가 다른 시점일 수 있었다 · 반증 추정 → 구조로 닫음)
  // 48회차 R48L-2(L 재측정 — 첫 고침의 부작용): 한 시점 확인(`stableRead`)은 **읽기**만 덮는다. 투영 · 가림(`roomProjectOf`)은 그 읽기가 잡아 둔 자료만 쓰므로
  //   표식 확인 **뒤에** 조각 양보하며 돈다 — 첫 고침은 투영 안에서 양보해 범위 계정의 읽기 구간이 4~5초로 늘었고, 그 사이 같은 법인 쓰기 한 번이면 처음부터 다시 읽어
  //   쓰기 5초 간격에서 조회가 5/5 503(`ledgerBusy`)이었다(고치기 전 2/5 · 투영이 한 덩어리라 쓰기가 끼지 못했다).
  const got = await stableRead(req, (v) => roomReadOf(req, roomId, corpId, v), [corpId]);
  if (got && _beforeProjectForTest) await _beforeProjectForTest(got);
  return got ? roomProjectOf(got, corpId, acc) : null;
}
/** 전산실 조회의 읽기 단계 — 원장 · 시리얼 색인 · 상대 위치 · 데모 표시를 한 시점(`stableRead`) 안에서 읽어 그대로 돌려준다(투영하지 않는다 · 다시 불려도 해가 없다). */
async function roomReadOf(req, roomId, corpId, v) {
  const { admin } = v;
  // 1회차 점검 S1: 표시 이름(label)과 그 이름으로 만든 이력 글에도 주소 · 태그 가림.
  // 2026-11-27: 응답은 칸 목록으로(`rack/project.js`) — 메모는 관리자만, 나머지 자유 글(모델 · 랙의 이름 · 줄 · 용도 · 전산실 · 데이터센터 이름)은 전부 가림을 거친다.
  const mask = await v.forCorp(corpId);
  const { byKey, list } = corpServers(req, corpId, v.all);
  // 19회차 반증 S19-1: 못 읽었으면 찾지 못한 서버는 '판정 불가'(unknown) · 미배치 수는 null(부분 목록을 전체처럼 말하지 않는다).
  //   20회차 R20S-1 · R20S-3(재현): 판정은 **그 목록을 읽은 덩어리의 것**(흡수가 함께 넘긴 `v.gaps` — 따로 부르면 그 사이 다시 읽기로 풀려 표지 없이 '찾지 못함' 이 났다) ·
  //   iDRAC 등록부만이 아니라 서버 목록 · 법인을 정하는 재료 전부(`rack/material.js fleetSourceGaps` — 수집 서버 목록 · 엣지 목록 미수신 · 스캔 대역 · 법인 할당 · vCenter 첫 수집 전).
  //   21회차 R21S-1(재현): 받지 못한 엣지가 법인에 매칭돼 있으면 그 법인에만(`gapAppliesTo` — 무관한 법인의 미배치 목록까지 비우지 않는다).
  //   22회차 R22S-1(재현): 다른 법인에 매칭된 엣지라도 들어오면 합치기가 이 법인 서버를 그 법인 판으로 바꿔 넣을 수 있으면(`floating`) 이 법인에도 닿는다 — 이 법인 서버 목록으로 본다.
  //   23회차 R23L-1: 그 법인 원격 서버의 키 집합은 닿는지 물을 때 한 번만 만든다(공백마다 다시 내지 않는다).
  let rk = null;
  const remoteKeys = () => (rk ??= remoteKeysOf(list.map((r) => r.s)));
  const gaps = (v.gaps ?? fleetSourceGaps()).filter((g) => gapAppliesTo(g, corpId, remoteKeys));
  const regBad = gaps.length > 0;
  const data = await R.getRoom(roomId, { maskRow: admin ? null : mask.row });   // 이력 글은 db 층이 그 행의 tags 와 함께 가림 함수에 넘긴다(tags 는 돌려주지 않는다)
  if (!data || data.site.corpId !== corpId) return null;
  // 상대 무리는 관리자만 만든다(13회차 L13-2 — 조회 계정은 상대 위치를 쓰지 않는데 무리 판정 비용을 치렀다)
  const { keys: placedKeys, serverDups, shared } = await R.placedSerialIndex(corpId, { partners: admin });
  // 겹친 시리얼의 상대 위치(관리자만 — 위치 글은 관리자가 이미 보는 원장 이름) · 장비마다 앞 SERIAL_DUP_SHOW 곳(id 순)과 남은 수(11회차 S11-5 — 묶음 상한에 걸린 장비가 소리 없이 빈 목록을 받았다)
  //   상대 고르기는 무리마다 한 번(`rack/db.js sharedGroups` — 13회차 L13-2) · 여러 큰 무리가 겹친 꼴은 합집합 셈이 무리 크기의 곱이라 조각으로 양보한다(14회차 R14L-5).
  //   한 응답이 한 시점인 것은 **원장 표식**이 지킨다(`stableRead` — 관리자 판본도 · 16회차 K16-1): 읽는 도중 그 법인에 커밋된 쓰기가 있으면 통째로 다시 읽는다.
  //   그래서 상대 id 고르기(무리 여럿 꼴은 장비 4천에 0.2초 — 16회차 K16-2: 15회차 판은 '싸다' 며 getRoom · placedSerialIndex 와 한 동기 덩어리로 묶어 최대 정지가
  //   두 배가 됐다)도 상대 수와 함께 양보하며 돈다 — 메모리 무리(placedSerialIndex 의 시점)만 읽으므로 양보해도 답이 바뀌지 않는다.
  let dupIds = null; let dupWhere = null;
  if (admin) {
    dupIds = new Map();
    const dp = createYielder(15);
    if (_dupIdsSpanForTest) _dupIdsSpanForTest('start');
    for (const p of data.places) if (shared.has(p.id)) { dupIds.set(p.id, { ids: shared.idsOf(p.id, SERIAL_DUP_SHOW), total: 0 }); await dp(); }
    if (_dupIdsSpanForTest) _dupIdsSpanForTest('end');
    dupWhere = await R.placeWhere([...dupIds.values()].flatMap((x) => x.ids));
    if (_beforeDupTotalsForTest) await _beforeDupTotalsForTest();
    for (const [id, d] of dupIds) { d.total = await shared.totalAsync(id, dp); await dp(); }
  }
  // 데모 표시도 이 한 시점 안에서 읽는다(21회차) — 붙이는 것은 투영 뒤(`applyDemoMarks`).
  const demo = await readDemoMarks(roomId, data);
  // 49회차 R49L-1(L 재현 · 48회차 `7302ab38` 부터): 법인 이름도 이 한 시점 안에서 읽는다 — 투영에서 읽으면 법인 목록 확인(`stableRead` 끝) 뒤라,
  //   그 사이 손상된 datacenters.json 이 빈 목록으로 읽혀 법인 id 가 이름 자리로 200 · 엑셀 머리 칸에 나갔다.
  const corpName = listDatacenters().find((d) => String(d.id) === corpId)?.name || '';
  return { v, mask, byKey, list, gaps, regBad, data, placedKeys, serverDups, dupIds, dupWhere, demo, corpName };
}
/**
 * 전산실 조회의 투영 단계 — 읽기 단계(`roomReadOf`)가 잡아 둔 자료만 쓴다(원장 · 등록부 · 데모 표시를 다시 읽지 않는다).
 * 48회차 R48L-2(재현 — 32회차 '남긴 것' 의 추정 정정): 투영 · 가림 루프에 양보가 없어 상한 전산실(랙 400 × 120 · 긴 글)에서 범위 조회 계정 응답 하나가
 *   루프를 4.2~4.8초 붙잡았다(32회차는 1.5초로 외삽 — 정지는 대수만이 아니라 글 길이에 크게 좌우된다). 장비 · 랙마다 조각 양보한다 — 읽은 자료만 쓰므로 양보 사이의
 *   쓰기가 이 응답을 바꾸지 못하고, 한 시점 확인(`stableRead`)의 구간에도 들지 않는다(그 구간 안에서 양보하면 다시 읽기 · 503 이 늘었다 — 위 `roomView`).
 */
async function roomProjectOf(got, corpId, acc) {
  const { v, mask, byKey, list, gaps, regBad, data, placedKeys, serverDups, dupIds, dupWhere, demo, corpName } = got;
  const { admin, showSerial } = v;
  const pp = createYielder(15);
  const places = [];
  for (const p of data.places) {
    // 9회차 R9C-3 · 10회차 R10L-1: 서버 장비 둘 이상의 주 시리얼이 같으면 어느 쪽도 잇지 않고 '중복'(dup — 둘 다 같은 등록 서버에 이어져 어느 쪽이 맞는지 알 수 없다 · 반증 F7).
    //   상대가 추가 시리얼 · 서버 아닌 장비뿐이면 잇되(예전처럼) 관리자 판본에 겹침과 상대 위치를 싣는다(`serialDupWith` — 겹친 장비 **양쪽** 모두). 새 쓰기는 `serialClash` 가 막는다.
    const dup = p.kind === 'server' && !!p.serialKey && serverDups.has(p.serialKey);
    const row = p.kind === 'server' && p.serialKey && !dup ? byKey.get(p.serialKey) : null;
    const out = { ...projectPlace(p, mask), link: row ? linkView(row, mask) : null, linkState: p.kind !== 'server' ? 'n/a' : !p.serialKey ? 'no-serial' : dup ? 'dup' : row ? 'linked' : regBad ? 'unknown' : 'not-found' };
    if (dupIds?.has(p.id)) {
      const { ids, total } = dupIds.get(p.id);
      out.serialDupWith = ids.map((id) => dupWhere.get(id)).filter(Boolean).sort(DUP_ORDER.compare);   // U2 가 U10 앞에
      if (total > SERIAL_DUP_SHOW) out.serialDupMore = total - SERIAL_DUP_SHOW;
    }
    places.push(out);
    await pp();
  }
  const placesByRack = new Map();
  for (const p of places) { if (!placesByRack.has(p.rackId)) placesByRack.set(p.rackId, []); placesByRack.get(p.rackId).push(p); }
  // 점검 C3(재현): 예전엔 후면 전용 장비를 걸러 전력 · 무게 · 대수 합에서 통째로 빠졌다(부분 합이 '몇 대 중 몇 대' 없이 전체처럼 보였다).
  //   rackTotals 가 앞 · 뒤가 같은 U 면 한 번만 세므로 그대로 넘긴다.
  const racks = [];
  for (const r of data.racks) { racks.push({ ...projectRack(r, mask), totals: rackTotals(r, placesByRack.get(r.id) || []) }); await pp(); }
  // 미배치 = 이 법인 서버 중 원장 어디에도(이 법인 전 데이터센터) 서비스 태그가 없는 것.
  const unplacedAll = list.filter((x) => x.key && !placedKeys.has(x.key));
  // 목록(등록부 서버 이름 · 호스트 이름 · 태그)은 **관리자에게만** 싣는다 — 놓을 수 있는 계정만 쓰는 목록이고 등록부 이름은 조회 계정에 싣지 않는다(결정 6). 그 밖에는 대수만.
  //   개선 3(2026-11-26): 화면이 검색어로 걸러 끌어 놓으므로 앞 300대로 자르지 않는다(법인 하나의 서버 수 — 상한은 응답 크기 보호용).
  const unplaced = admin && !regBad ? unplacedAll.slice(0, UNPLACED_MAX).map((x) => ({
    serverId: String(x.s.id), name: x.s.name || x.inv?.system?.hostName || '', model: x.inv?.system?.model || x.s.model || '',
    hostname: x.inv?.system?.hostName || '', serviceTag: x.tag,
  })) : [];
  const noTag = regBad ? null : list.filter((x) => !x.key).length;   // 태그를 못 읽었거나 자리표시 값인 서버(등록부를 못 읽었으면 null — 세지 못함)
  return applyDemoMarks({
    ok: true,
    corp: { id: corpId, name: corpName || corpId },
    site: projectSite(data.site, mask), room: projectRoom(data.room, mask), rev: data.room.rev,
    racks, places,
    unplaced, unplacedListed: admin, unplacedTotal: regBad ? null : unplacedAll.length, serversNoTag: noTag,
    ...(regBad ? { registryUnreadable: true, registryGaps: gaps.map((g) => g.what) } : {}),   // 무엇을 못 읽었나(이름 · 수 없이 — 조회 계정도 받는다)
    logs: data.logs.map((l) => ({ ts: l.ts, action: l.action, detail: l.detail, user: admin ? l.user : '' })),   // detail 은 getRoom 이 이미 가렸다(maskRow)
    canEdit: canWrite(acc, corpId),
    serialsHidden: !showSerial,
    limits: LIMITS,
  }, demo);
}

// ───────────────────────── 엑셀 내보내기(사용자 엑셀 실장도와 같은 꼴) ─────────────────────────
// 26회차 R26L-1: 조립 · 직렬화는 rack/roomXlsx.js(워커 — 직렬화가 메인 이벤트 루프를 0.6~0.9초 멈췄다). 기존 시험이 이 경로로 부르므로 같은 이름을 다시 내보낸다.
export { sheetNameOf, RACKS_PER_SHEET, sheetNamesOf, buildRoomXlsx } from '../../rack/roomXlsx.js';

// ───────────────────────── 쓰기 ─────────────────────────

const intRev = (v) => (Number.isInteger(v) ? v : (typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : null));

/** 쓰기 대상의 법인을 찾아 '조회 밖 404 → 쓰기 밖 403'. 통과하면 { corpId, roomId }. */
async function gate(req, res, kind, id) {
  if (!isId(id)) { res.status(400).json({ ok: false, reason: '대상 id 가 올바르지 않습니다.' }); return null; }
  const found = await R.corpOf(kind, id);
  const acc = accessOf(req);
  if (!found || !canRead(acc, found.corpId)) { res.status(404).json({ ok: false, reason: '대상을 찾지 못했습니다.' }); return null; }
  if (!canWrite(acc, found.corpId)) { res.status(403).json({ ok: false, error: 'forbidden', reason: '이 법인의 랙 실장도를 고칠 권한이 없습니다(관리자 · 그 법인 쓰기 범위만).' }); return null; }
  return found;
}

/** 본문 { op, ... } 하나로 받는 쓰기 연산. */
const MASK_FORGET_MAX = 1000;
async function runOp(req, res) {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const op = cleanText(b.op, 32);
  const user = userOf(req);
  const rev = intRev(b.rev);
  const name = cleanText(b.name, LIMITS.name);
  try {
    // 쓰기도 재료를 흡수한다 — 미배치 서버를 놓으면 이름이 그 서버의 등록부 이름(관리 주소일 수 있다)으로 채워진다. 그 서버가 기록되기 전에 등록부에서 사라지면
    //   그 이름이 조회 계정에 원문으로 나갔다(6회차 보안 1 재현). 실패는 쓰기를 막지 않는다(주기 흡수 · 다음 조회가 다시 한다).
    //   등록부 읽기는 쓰기 하나에 한 번(9회차 P9-1 — 시리얼 칸 검사가 동기로 한 번 더 읽었다): 흡수가 차례 안에서 읽은 목록을 쓰고 · 흡수가 실패했을 때만 직접 읽는다.
    const ap = createYielder(15);
    const head = { all: null, mat: null, ix: null };
    // 범위 관리자의 시리얼 칸 검사는 **볼 수 있는 서버**(합친 목록을 범위로 자른 것 — 서버 분석 목록과 같다).
    //   13회차 M13-1(재현 · 12회차 수정이 만든 것): 12회차 판은 재료 목록(합치기로 빠진 원격 서버까지)을 범위로 잘라 판정했는데, 빠진 서버의 vCenter 귀속은 같은 id 의 중앙 서버 ·
    //   같은 자리표시 태그의 ESXi 에서 빌려 와 다른 법인 서버가 범위 안으로 들어왔다 — S7-1 오라클(400 · 409 차이)이 다시 열렸다. 출력은 이 검사와 무관하게 닫혀 있다
    //   (`textMaskOf.serial` 이 함대 색인 — 재료 전부 — 으로 비운다) · 재료 목록은 가림 재료에만 쓴다.
    const fleetNow = () => (head.all ??= fleetServers(req.user));
    // 전체 범위 관리자의 시리얼 칸 검사는 세대 색인으로 — 그 흡수의 차례 안에서 베낀 값(11회차 S11-2 와 같은 까닭)
    const pl = b.place && typeof b.place === 'object' ? b.place : null;
    const wantIx = (op === 'place.add' || op === 'place.update') && !!pl && (!!pl.serial || (Array.isArray(pl.extraSerials) && pl.extraSerials.length > 0))
      && isFullReadWriteScope(req.user, store.get());
    // 19회차 반증 S19-1: 법인 목록을 못 읽으면 법인 범위 · '법인 목록에 있는가' 판정이 빈 표로 돈다 — 법인에 걸린 쓰기는 멈춘다(랙 종류 · 가림 기록은 법인과 무관).
    if (op !== 'mask.forget' && op !== 'type.add' && op !== 'type.remove') { const ce = corpListUnreadable(); if (ce) return sendErr(res, ce); }
    if (op !== 'mask.forget') { try { await absorbFleet(null, { out: head, index: wantIx ? 'any' : null }); } catch { /* 위 주석 */ } }
    switch (op) {
      case 'mask.forget': {
        // 가림 재료 기록에서 지운다(6회차 반증 R1 · 보안 3: 잘못 들어간 값 — 등록부 host 칸의 오타 · HPE SKU 를 태그로 적은 것 — 이 이름을 영구히 가렸다).
        //   전 법인 재료라 **조회 ∧ 쓰기 전체 범위 관리자만** · 지금 등록부에 있는 값은 지우지 않는다(바로 다시 흡수된다 — 지운 척하지 않게) · 감사.
        if (!isAdminDetailUser(req.user) || !isFullReadWriteScope(req.user, store.get())) {
          return res.status(403).json({ ok: false, error: 'forbidden', reason: '가림 재료 기록은 조회 · 쓰기 모두 전체 범위인 관리자만 지울 수 있습니다.' });
        }
        // 34회차 R34S-2(33회차가 만든 것 — 재현): 목록(GET mask-seen)은 주소 · 태그와 원장 시리얼을 **따로** 상한까지 싣는다 — 상한도 종류 묶음마다 따로 센다
        //   (합으로 세면 두 묶음이 합쳐 1,000건을 넘는 동안 '보이는 것 모두 고르기' → 지우기가 늘 400 이었다).
        const raw = Array.isArray(b.items) ? b.items.slice(0, 2 * MASK_FORGET_MAX + 1) : [];
        const nSerial = raw.filter((x) => x?.kind === 's').length;
        if (!raw.length || nSerial > MASK_FORGET_MAX || raw.length - nSerial > MASK_FORGET_MAX) {
          return res.status(400).json({ ok: false, reason: `지울 값을 고르세요 — 주소 · 태그 ${MASK_FORGET_MAX.toLocaleString()}개 · 원장 시리얼 ${MASK_FORGET_MAX.toLocaleString()}개까지입니다.` });
        }
        // 33회차 R33S-1: 's' = 원장 시리얼 기록(시리얼 칸에 한 번 들어간 값 — 전 법인 조회 계정의 글을 가린다 · 지금 원장에 있는 값은 건너뛴다)
        const items = raw.filter((x) => x && (x.kind === 'h' || x.kind === 't' || x.kind === 's') && typeof x.key === 'string' && x.key && x.key.length <= 255);
        if (items.length !== raw.length) return res.status(400).json({ ok: false, reason: '지울 값의 꼴이 올바르지 않습니다.' });
        // 19회차 반증 S19-1: iDRAC 등록부를 못 읽으면 '지금 등록부에 있는 값은 지우지 않는다' 가 빈 등록부로 판정돼 지금 값까지 지웠다.
        //   20회차 R20S-4(재현): 엣지 목록을 아직 받지 못한 동안 · 수집 서버 목록을 못 읽은 동안도 같다 — 판정 하나(`fleetSourceGaps` 의 material 재료)를
        //   **차례 안에서 한 번**(`forgetMaterial` — 등록부 읽기와 같은 덩어리). 20회차 변이 검증: 라우트 앞 판정은 같은 결과의 사본이라(어느 한쪽을 빼도 시험이 못 잡는다) 뺐다.
        //   '지금 값인가' 판정과 지우기는 재료 차례 안에서 함께(11회차 S11-2 — 진행 중인 흡수와 겹치면 지운 값이 되살아나거나 돌아온 지금 값이 빠졌다).
        let done;
        try { done = await forgetMaterial(items); } catch (e) {
          // 기록을 못 읽음 · 차례 시한(시작 전에 그만 기다리면 지우지 않는다) — 서버 오류(500)가 아니라 사유와 함께
          // 33회차: 주소 · 태그를 지운 뒤 원장 시리얼에서 멈췄으면(`partial`) 지운 몫을 감사에 남기고 그 사실대로 답한다('지우지 않았습니다' 를 붙이지 않는다)
          if (e instanceof R.MaskUnavailable && e.partial) {
            // 35회차 R35S-1: 종류별 수는 실제로 지운 수(`byKind`) · 지금 등록부 값이라 건너뛴 수도 남긴다(성공 줄과 같은 기준)
            const pk = e.partial.byKind || { h: 0, t: 0 };
            audit(req, 'rack.mask.forget', 'all', `${e.partial.removed}건(주소 ${pk.h} · 태그 ${pk.t} · 원장 시리얼 0 — 원장 시리얼은 지우지 못함) · 지금 등록부에 있어 건너뜀 ${e.partial.skippedCurrent ?? 0}`);
            return res.status(503).json({ ok: false, reason: `${e.message} 잠시 뒤 원장 시리얼만 다시 지우세요.`, code: 'maskPartial', removed: e.partial.removed });
          }
          if (e instanceof R.MaskUnavailable) return res.status(503).json({ ok: false, reason: `${e.message} 기록은 지우지 않았습니다.`, code: 'maskUnavailable' });
          if (e instanceof MaterialGap) return res.status(503).json(materialGapBody(e.gap, '기록은 지우지 않았습니다.'));
          throw e;
        }
        const { removed, byKind, skippedCurrent, serialRemoved = 0 } = done;
        // 35회차 R35S-1(그 전부터 — 재현): 종류별 수는 **실제로 지운 수** — 예전엔 주소 · 태그만 요청 수라 '2건(주소 5 · …)' 처럼 한 줄 안에서 기준이 섞였다
        audit(req, 'rack.mask.forget', 'all', `${removed}건(주소 ${byKind.h} · 태그 ${byKind.t} · 원장 시리얼 ${serialRemoved}) · 지금 등록부 · 원장에 있어 건너뜀 ${skippedCurrent}`);
        return res.json({ ok: true, removed, skippedCurrent });
      }
      case 'site.add': {
        const corpId = cleanText(b.corpId, 64);
        const acc = accessOf(req);
        // 점검 C16: 법인 목록에서 지워진 법인(원장은 남음 — 전체 범위 계정에만 보인다)은 다른 쓰기(전산실 · 랙)와 같게 다룬다(예전엔 site.add 만 404).
        const known = listDatacenters().some((d) => String(d.id) === corpId) || (!acc.read && corpId && (await R.listTree(new Set([corpId]))).sites.length > 0);
        if (!corpId || !canRead(acc, corpId) || !known) return res.status(404).json({ ok: false, reason: '법인을 찾지 못했습니다.' });
        if (!canWrite(acc, corpId)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '이 법인의 랙 실장도를 고칠 권한이 없습니다(관리자 · 그 법인 쓰기 범위만).' });
        if (!name) return res.status(400).json({ ok: false, reason: '데이터센터 이름이 비어 있습니다.' });
        const r = await R.addSite({ corpId, name, user });
        audit(req, 'rack.site.add', corpId, name);
        return res.json({ ok: true, ...r });
      }
      case 'site.rename': case 'site.remove': {
        const g = await gate(req, res, 'site', b.id); if (!g) return undefined;
        if (op === 'site.rename' && !name) return res.status(400).json({ ok: false, reason: '이름이 비어 있습니다.' });
        const r = op === 'site.rename' ? await R.renameSite({ id: b.id, name, user }) : await R.removeSite({ id: b.id, user });
        // 36회차 R36S-1(그 전부터 — 재현): 지우기도 본문 name 을 적었다 — 지우기 요청에 다른 데이터센터 이름을 실으면 감사가 지우지 않은 대상을 지웠다고 적었다.
        //   지우기는 서버가 확인한 id(문지기 `gate` 가 원장에서 찾은 것 — 랙 · 장비 감사와 같다) · 이름 바꾸기는 저장한 새 이름.
        if (!r?.unchanged) audit(req, `rack.${op}`, g.corpId, op === 'site.rename' ? name : String(b.id));   // 바뀐 것이 없는 저장은 감사에도 남기지 않는다
        return res.json({ ok: true, ...r });
      }
      case 'room.add': {
        const g = await gate(req, res, 'site', b.siteId); if (!g) return undefined;
        if (!name) return res.status(400).json({ ok: false, reason: '전산실 이름이 비어 있습니다.' });
        const r = await R.addRoom({ siteId: b.siteId, name, user });
        audit(req, 'rack.room.add', g.corpId, name);
        return res.json({ ok: true, ...r });
      }
      case 'room.rename': case 'room.remove': {
        const g = await gate(req, res, 'room', b.id); if (!g) return undefined;
        if (op === 'room.rename' && !name) return res.status(400).json({ ok: false, reason: '이름이 비어 있습니다.' });
        const r = op === 'room.rename' ? await R.renameRoom({ id: b.id, name, user }) : await R.removeRoom({ id: b.id, user });
        if (!r?.unchanged) audit(req, `rack.${op}`, g.corpId, op === 'room.rename' ? name : String(b.id));   // 지우기는 id(36회차 R36S-1 — 위 데이터센터와 같다) · 바뀐 것이 없는 저장은 감사에 남기지 않는다
        return res.json({ ok: true, ...r });
      }
      case 'version.restore': {
        const corpId = cleanText(b.corpId, 64);
        const acc = accessOf(req);
        if (!corpId || !canRead(acc, corpId)) return res.status(404).json({ ok: false, reason: '법인을 찾지 못했습니다.' });
        if (!canWrite(acc, corpId)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '이 법인의 랙 실장도를 고칠 권한이 없습니다(관리자 · 그 법인 쓰기 범위만).' });
        const versionId = intRev(b.versionId); const expectLatestId = intRev(b.expectLatestId);
        if (versionId == null) return res.status(400).json({ ok: false, reason: '판 번호가 올바르지 않습니다.' });
        // 51회차 R51L-1: 판 상세의 종류 표지(restoreTypes) — 글자일 때만 대조한다(길이는 종류 id 수만큼 — 상한으로 자른다).
        const expectTypes = typeof b.expectTypes === 'string' ? b.expectTypes.slice(0, 65536) : undefined;
        const r = await R.restoreVersion({ corpId, versionId, expectLatestId, expectTypes, user });
        audit(req, 'rack.version.restore', corpId, `판 #${versionId} → 새 판 #${r.latestId}`);
        return res.json({ ok: true, ...r });
      }
      case 'demo.accept': {
        // 데모(mock) 표시를 지운다 — '실제 자료로 받아들이기'(20회차 R20W-1 · `rack/db.js demoAccept`). 원장 쓰기와 같은 문(관리자 ∧ 그 법인 쓰기 범위) · 감사.
        //   mock 모드에서는 하지 않는다(원장 전부가 데모 — 표시를 싣지 않고, 지우면 실서비스 정리가 그 법인을 남긴다).
        const corpId = cleanText(b.corpId, 64);
        const acc = accessOf(req);
        // 법인 목록에 있거나 원장이 남은 법인만(site.add 와 같은 판정 — 모르는 법인에 200 '지울 것 없음' 으로 답하지 않는다).
        //   21회차 R21S-2(재현 · 20회차 수정이 만든 것): 조회 범위를 먼저 보고, 원장 훑기(listTree)는 전체 조회 범위 계정에만 — 범위 계정이 모르는 id 에만 원장 훑기가 돌아
        //   404 가 걸리는 시간으로 '법인 목록에 있는 id 인가' 를 알 수 있었다(site.add 와 같은 순서).
        if (!corpId || !canRead(acc, corpId)) return res.status(404).json({ ok: false, reason: '법인을 찾지 못했습니다.' });
        const known = listDatacenters().some((d) => String(d.id) === corpId) || (!acc.read && (await R.listTree(new Set([corpId]))).sites.length > 0);
        if (!known) return res.status(404).json({ ok: false, reason: '법인을 찾지 못했습니다.' });
        if (!canWrite(acc, corpId)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '이 법인의 랙 실장도를 고칠 권한이 없습니다(관리자 · 그 법인 쓰기 범위만).' });
        if (isMockMode()) return res.status(409).json({ ok: false, reason: '데모(mock) 모드에서는 원장 전부가 데모라 받아들일 표시가 없습니다.' });
        const r = await R.demoAccept(corpId, user);
        if (r.removed) audit(req, 'rack.demo.accept', corpId, `데모 표시 ${r.removed}개를 지움`);
        return res.json({ ok: true, ...r });
      }
      case 'type.add': case 'type.remove': {
        if (!isAdminDetailUser(req.user) || !isFullReadWriteScope(req.user, store.get())) {
          return res.status(403).json({ ok: false, error: 'forbidden', reason: '랙 종류는 전 법인 공용 목록이라 조회 · 쓰기 모두 전체 범위인 관리자만 바꿀 수 있습니다.' });
        }
        if (op === 'type.remove') {
          if (!isId(b.id)) return res.status(400).json({ ok: false, reason: '대상 id 가 올바르지 않습니다.' });
          const r = await R.removeType({ id: b.id });
          audit(req, 'rack.type.remove', b.id);
          return res.json({ ok: true, ...r });
        }
        const heightU = intIn(b.heightU, LIMITS.minHeightU, LIMITS.maxHeightU);
        if (!name || heightU == null) return res.status(400).json({ ok: false, reason: `이름과 높이(${LIMITS.minHeightU}~${LIMITS.maxHeightU}U)를 넣으세요.` });
        const mm = (v) => (v === '' || v == null ? null : intIn(v, 100, 3000));
        // 점검 C18: 넣었는데 범위 밖이면 조용히 null 로 저장하지 않는다
        for (const k of ['widthMm', 'depthMm']) if (b[k] !== '' && b[k] != null && mm(b[k]) == null) return res.status(400).json({ ok: false, reason: '너비 · 깊이는 100~3000mm 정수로 넣으세요(모르면 비워 두세요).' });
        const r = await R.addType({ name, heightU, widthMm: mm(b.widthMm), depthMm: mm(b.depthMm) });
        audit(req, 'rack.type.add', name, `${heightU}U`);
        return res.json({ ok: true, ...r });
      }
      case 'rack.add': case 'rack.update': case 'rack.remove': {
        const g = await gate(req, res, op === 'rack.add' ? 'room' : 'rack', op === 'rack.add' ? b.roomId : b.id); if (!g) return undefined;
        let r;
        if (op === 'rack.remove') r = await R.removeRack({ roomId: g.roomId, rev, user, id: b.id });
        else {
          const c = cleanRackInput(b.rack, { partial: op === 'rack.update' });
          if (c.error) return res.status(400).json({ ok: false, reason: c.error });
          if (c.value.typeId && !isId(c.value.typeId)) return res.status(400).json({ ok: false, reason: '랙 종류 id 가 올바르지 않습니다.' });
          r = op === 'rack.add' ? await R.addRack({ roomId: g.roomId, rev, user, input: c.value }) : await R.updateRack({ roomId: g.roomId, rev, user, id: b.id, input: c.value });
        }
        if (!r?.unchanged) audit(req, `rack.${op}`, g.corpId, String(op === 'rack.add' ? (r?.id || '') : b.id));
        return res.json({ ok: true, ...r });
      }
      case 'place.add': case 'place.update': case 'place.remove': {
        const g = await gate(req, res, op === 'place.add' ? 'rack' : 'place', op === 'place.add' ? b.rackId : b.id); if (!g) return undefined;
        let r;
        if (op === 'place.remove') r = await R.removePlace({ roomId: g.roomId, rev, user, id: b.id });
        else {
          const c = cleanPlaceInput(b.place, { partial: op === 'place.update' });
          if (c.error) return res.status(400).json({ ok: false, reason: c.error });
          // 시리얼 칸에 등록된 관리 주소(FQDN)를 적은 것도 거절한다 — IP · URL 은 `cleanPlaceInput` 이 거절하고, 등록 주소는 재료를 아는 여기서(입력 · 출력 판정을 맞춘다 — 6회차 보안 4).
          //   판정 재료는 **쓰는 사람이 볼 수 있는 서버만**(7회차 S7-1 — 재현): 함대 색인(전 법인 등록부 · 엣지 목록 · 지운 서버 기록)으로 거절하면 범위 관리자가 후보 이름을 넣어
          //   400 · 200(낡은 rev 면 400 · 409 — 저장 · 감사 없이) 차이로 다른 법인 서버가 등록돼 있는지 알아냈다. 조회 ∧ 쓰기 전체 범위 관리자만 함대 색인(기록 포함)으로 본다.
          //   범위 밖 주소가 저장되더라도 출력은 닫혀 있다 — 시리얼을 보는 조회 계정에는 `textMaskOf.serial` 이 함대 색인으로 비우고, 범위 계정에는 시리얼이 나가지 않는다.
          //   재료 기록을 못 읽으면(전체 범위 관리자) 이 검사만 건너뛴다(쓰기를 막지 않는다 — 출력은 조회 계정에 503 으로 닫힌다).
          //   범위 관리자는 색인을 만들지 않는다(9회차 P9-1 · S9-1 — 쓰기마다 범위 서버 전부로 색인을 만들어 홍수에서 쓰기 한 건 2.5초 · 동시 쓰기로 힙 고갈):
          //   시리얼 글보다 짧은 범위 주소만 집합에 담아 같은 판정(`rack/material.js scopedSerialHostHit`).
          const sers = [c.value.serial, ...(c.value.extraSerials || [])].filter(Boolean);
          if (sers.length) {
            let hit = false;
            if (isFullReadWriteScope(req.user, store.get())) {
              let hostIx = null; try { hostIx = await (head.ix ?? materialIndex()); } catch { hostIx = null; }
              hit = !!hostIx && sers.some((x) => textMaskOf({ admin: false, showSerial: true, ix: hostIx }).hasHost(x));
            } else {
              // 14회차 M14-3: 그 관리자가 서버 목록(/idrac)에서 보는 OME 연결 주소도 — 서버 분석 목록(fleetNow)은 OME 를 빼므로 등록부에서 더하고 같은 범위 절단을 건다
              //   (입력 판정 = 쓰는 사람이 볼 수 있는 서버 · 13회차 M13-3 이 OME 를 출력 재료에 넣어 입력 쪽과 어긋났다).
              const omes = loadIdracRegistry().filter((s) => s?.type === 'ome');
              hit = await scopedSerialHostHit(sers, scopeIdracServers(req, omes.length ? fleetNow().concat(omes) : fleetNow()).servers, ap);
            }
            if (hit) {
              return res.status(400).json({ ok: false, reason: '시리얼 칸에 등록된 관리 주소가 있습니다 — 주소는 메모에 적으세요(메모는 관리자에게만 보입니다).' });
            }
          }
          if (op === 'place.add') r = await R.addPlace({ roomId: g.roomId, rev, user, rackId: b.rackId, input: c.value });
          else {
            if (b.rackId != null && b.rackId !== '' && !isId(b.rackId)) return res.status(400).json({ ok: false, reason: '옮길 랙 id 가 올바르지 않습니다.' });
            r = await R.updatePlace({ roomId: g.roomId, rev, user, id: b.id, rackId: b.rackId || '', input: c.value });
          }
        }
        if (!r?.unchanged) audit(req, `rack.${op}`, g.corpId, String(op === 'place.add' ? (r?.id || '') : b.id));
        return res.json({ ok: true, ...r });
      }
      default:
        return res.status(400).json({ ok: false, reason: '알 수 없는 연산입니다.' });
    }
  } catch (e) { return sendErr(res, e); }
}

// ───────────────────────── 가림 집계(관리자 · 읽기 전용) ─────────────────────────

// 구분자를 바꿔 적은 IPv4(집계의 altIp) 판정은 `rack/altIp.js` 하나 — 48 · 49회차 정규식 갈래의 경위와 셈 기준은 그 머리말(50회차 R50L-1 재설계).
export const CENSUS_SAMPLE_MAX = 300;
const CENSUS_FIELDS = Object.freeze(['label', 'model', 'rackName', 'rackRow', 'rackRole', 'roomName', 'siteName']);
/**
 * 조회 계정에 가려져 보이는 글이 원장에 얼마나 있는가(읽기만) — 설계 docs/design/rack-mask-redesign ⑤ · 결정 4.
 * 운영 원장의 분포(주소 · 태그가 든 글 수, 검사의 폭을 넓히면 더 걸릴 글 수)를 모르는 채로 다음 단계(통째 판정)의 폭을 정하지 않으려고 둔다.
 *  · 대상: 법인 원장의 자유 글(표시 이름 · 모델 · 랙의 이름 · 줄 · 용도 · 전산실 · 데이터센터 이름) — **(법인, 칸, 글) 이 서로 다른 것**을 센다. 메모는 건수만(조회 계정에 싣지 않는다).
 *  · addr = 지금 가림이 주소로 고쳐 보이는 글 · tag = 주소는 아니고 범위 계정 판본에서만 고쳐 보이는 글(태그 · 시리얼)
 *  · 폭을 넓히면: firstLabel = 등록 주소(FQDN)의 첫 마디가 낱말로 든 글 · altIp = 구분자를 바꿔 적은 IPv4 — 지금은 둘 다 그대로 보인다
 * 가림 재료(등록 주소 · 태그)의 **값은 싣지 않는다** — 개수만. 표본에는 원장의 글(관리자가 이미 보는 값)과 걸린 종류만.
 */
/**
 * 가림 집계의 재료 한 순간(64회차 R64S-1 — S 재현 · 메인 재현 · 집계 도입(6회차)부터 · 63회차 R63L-1 이 덜 고친 것): 63회차 판은 법인 글과 전 법인 원장 시리얼 색인만 법인마다 맞추고,
 *   주소 가림(`ix`) · 첫 마디 색인 · 출처는 집계 처음의 흡수(그 뒤 따로 읽은 `maskState`)에서 · 재료 개수는 집계 **끝**에서 읽었다 — 법인 글의 대조 표식도 그 법인을 읽을 때 새로 잡아
 *   흡수 뒤 · 그 법인 차례 전의 쓰기를 보지 못했다. 재현: 집계 도중 서버를 등록하고 그 주소를 다른 법인 장비 이름에 적으면 '글 +1 · 주소 가림 +0'(등록 → 적기 순서라 어느 순간에도
 *   없던 수 · 그때 조회 계정은 가려 본다) · 집계 도중 기록 지우기는 가림 수(앞 기록)와 재료 개수(뒤 기록)를 한 응답에 함께 냈다.
 *   이제 재료는 흡수 하나의 순간이다: 세대 · 개수는 그 흡수 **차례 끝 갈고리**(`atEnd` — 그 차례에는 기록 지우기 · 다른 흡수가 끼지 못한다 · 기록 관리 45회차와 같은 장치)에서,
 *   가림 색인은 같은 차례에서 베낀 값(`got.ix` — 세대가 같아야 한다)이고, 첫 마디 · 출처는 그 뒤 기록을 읽어 세되 다 센 뒤 세대가 그대로일 때만 쓴다(바뀌었으면 흡수부터 다시 ·
 *   `STABLE_TRIES` 번 · 넘으면 503 — 25만 × 2 값을 차례 안에서 베끼면 수십 ms 정지라 베끼지 않는다). 법인 글은 먼저 그 흡수의 원장 표식(등록부를 읽기 바로 앞 — 조회 계정 판본
 *   `stableRead` 와 같은 표식)으로 대조한다(`censusCorpRead` — 조회 계정이 그 흡수로 받았을 응답과 같은 규칙) · 그 뒤 쓰기가 있었던 법인은 읽기 순간의 글로 세고 다 센 뒤 재료 세대를 확인한다(65회차 R65L-1).
 *   모든 법인은 같은 재료로 센다 — 세대가 바뀌었으면 처음 법인부터 다시 센다(`censusCount` · 응답의 재료 개수가 모든 법인의 가림과 같은 재료).
 */
const CENSUS_BUSY_REASON = '세는 동안 랙 원장이나 가림 재료가 계속 바뀌어 한 시점으로 세지 못했습니다 — 잠시 뒤 다시 세기를 누르세요.';
async function censusMaterial(pause) {
  for (let i = 0; i < STABLE_TRIES; i += 1) {
    const got = {}; let at = null;
    // 집계 앞에서 지금 재료를 기록에 흡수한다(인벤토리 태그까지) — 집계는 **원장을 바꾸지 않지만** 이 흡수로 가림 재료 기록(rack_mask_seen)에는 쓸 수 있다.
    await absorbFleet(null, { forceInv: true, out: got, index: 'any', atEnd: () => { at = R.maskCountsNow(); } });
    const ix = got.ix ? await got.ix : null;
    // 차례 끝 갈고리를 부르지 않은 흡수 · 표식 · 색인이 없는 흡수는 일어나면 안 된다 — 다른 순간의 값으로 세지 않는다(기록 관리와 같은 닫힌 쪽 · 라우트가 503)
    if (!at?.counts || !got.ledger || !ix || ix.gen !== at.gen) throw new R.MaskUnavailable('가림 재료를 한 시점으로 읽지 못했습니다.');
    const st = await R.maskState();
    if (st.gen !== at.gen) continue;   // 차례가 끝난 뒤 · 이 읽기 앞에 기록이 바뀌었다 — 흡수부터 다시(이른 탈출 — 아래 '다 센 뒤 대조' 가 같은 변화를 잡는다 · 첫 마디 · 출처를 헛되이 세지 않게)
    // 포화 원인 — 기록 파일에 들지 못한 지금 값을 보내는 쪽(8회차 S8-2) · 하나만 고쳐도 풀리는 곳은 순위와 무관하게(13회차 W13-4 — 판정에 쓴 담지 못한 수를 `sourcesFor` 로 함께)
    //   담지 못한 수는 출처를 고르는 **같은 흡수**(got — forceInv 라 두 종류 모두 그 흡수의 값)에서 — 14회차 M14-1(재현): 13회차 판은 그 뒤 따로 읽은 전역 '마지막 흡수' 값이라
    //   경합 때 다른 등록부의 수가 짝지어져 화면이 '한 곳만 꺼서는 풀리지 않습니다' 를 틀리게 단정했다. 응답 short 와 다르면 화면이 스스로 유보한다.
    const sourcesFor = { h: Number(got.shortBy?.h) || 0, t: Number(got.shortBy?.t) || 0 };
    const sources = await materialSources(got.mat, st, pause, sourcesFor);   // 재료를 모은 서버(합치기로 빠진 원격 서버까지 — 12회차 X12-1)
    const firstLabels = await firstLabelsOf([...st.hosts, ...st.overHosts], pause);   // 16개마다 양보(56회차 R56L-1 — 1,024개 묶음은 2,000자 한글 주소 4천 개에 0.35초 한 덩어리)
    const labelIdx = await needleIndexOfAsync([...firstLabels], { min: 4 }, pause);
    const hook = _censusRoomPauseForTest;
    if (hook) await hook(null, i, 'material');
    if (R.maskGenNow() !== at.gen) continue;   // 세는 동안(양보 틈) 기록이 바뀌었다 — 섞인 첫 마디 · 출처를 쓰지 않고 다시
    const c = at.counts;
    return {
      gen: at.gen, mark: got.ledger, ix, labelIdx, addrMask: textMaskOf({ admin: false, showSerial: true, ix }),
      material: { hosts: c.hosts, tags: c.tags, firstLabels: firstLabels.size, pending: c.pending, overflow: c.overflow, overflowBy: c.overflowBy, max: c.max, overMax: c.overMax, short: c.short, sources, sourcesFor },
    };
  }
  throw new R.RackError(503, CENSUS_BUSY_REASON, { code: 'ledgerBusy' });   // 화면(재시도 0 · 180초 시한)은 이 사유를 그대로 보인다
}
/**
 * 가림 집계의 법인 하나 읽기 — 그 법인 글과 전 법인 시리얼 색인을 **한 시점**에서(63회차 R63L-1 · 64회차 R64S-1 · 65회차 R65L-1).
 *   `corpTexts` 는 전산실마다 읽고 양보한다(6회차 성능 5 — 통째로 읽으면 장비 5만 대 법인에서 0.4초 정지). 63회차 R63L-1(L 추정 → 메인 재현 · 집계 도입부터): 그 틈의 쓰기가 앞 전산실은 옛 원장 ·
 *   뒤 전산실은 새 원장으로 섞인 수를 만들었다(메모가 있는 장비 1대를 전산실 A 에서 B 로 옮기면 '메모가 있는 장비 2 · 장비 2'). 색인도 집계 처음에 한 번 만들어 집계 도중 새로 적힌 시리얼이 든 글을
 *   '글은 새 원장 · 색인은 옛 원장' 으로 셌다.
 *   그 글이 어느 순간의 글인가는 둘 중 하나로 정한다(앞 것부터):
 *    · `at: 'material'` — 재료 흡수의 원장 표식(`M.mark` — 등록부를 읽기 바로 앞) 뒤에 **이 법인** 쓰기가 없다 → 그 재료 순간의 글(조회 계정 판본 `stableRead` 와 같은 규칙 · 64회차 R64S-1).
 *    · `at: 'read'` — 그 뒤 쓰기는 있었지만 **이 읽기 직전의 새 표식** 뒤에는 없다 → 이 읽기 순간의 글(63회차 판의 창). 이 글은 재료 흡수 뒤의 글이라 그 사이 등록부가 바뀌었을 수 있다 —
 *      집계가 모든 법인을 센 뒤 흡수 한 번으로 재료 세대를 확인한다(`censusCount` — 같으면 그 사이 기록이 바뀌지 않았고 이 글을 읽을 때 있던 등록부 값도 기록에 있었다 · 다르면 처음부터).
 *   둘 다 아니면(읽는 동안 이 법인 쓰기) 이 법인만 다시 읽는다 — **재료는 다시 흡수하지 않는다**(65회차 R65L-1 — L 재현 · 64회차 수정이 만든 것: 64회차 판은 다시 읽을 때마다
 *   재료 흡수 · 첫 마디 · 출처부터 다시 해 대조 창이 '흡수 + 파생 + 색인 + 읽기' 로 넓어져, 등록부 6만 · 조회 계정 동시 · 큰 법인에 사람 속도(약 2초) 쓰기에서 재료는 그대로인데 503 이 25/28 났다 · 63 판 0/28).
 *   `STABLE_TRIES` 번 · 끊긴 요청은 다시 읽지 않음 · 넘으면 503 ledgerBusy — 섞인 수를 내지 않는다.
 *   법인끼리는 제 시점이다 — 원장은 법인마다 따로고(장비가 법인을 넘어 옮겨지지 않는다 · 되돌리기는 다른 법인 id 와 겹치면 거절) 집계 전체를 한 시점으로 묶으면 어느 법인
 *   쓰기 하나가 전체를 다시 읽게 한다. 전 법인 시리얼 색인은 읽을 때의 원장으로 만든다(조회 계정 판본과 같은 한계 — 13회차 L13-1: 다른 법인에 집계 도중 적힌 시리얼은 그 법인 글의 가림에 한 번 빠지거나 든다).
 */
async function censusCorpRead(req, corpId, pause, M) {
  for (let i = 0; i < STABLE_TRIES; i += 1) {
    if (i > 0 && requestGone(req)) break;   // 받을 쪽이 없다 — 다시 읽지 않는다(17회차 K17-1)
    const mark = R.ledgerMark();   // 이 읽기 직전(`at: 'read'` 의 기준)
    const ids = await R.ledgerCorpIds();
    const corpIdx = await ledgerSerialIndex(ids, { pause, keep: new Set(ids.map((x) => String(x || ''))) });
    const hook = _censusRoomPauseForTest;
    if (hook) await hook(corpId, i, 'index');
    const t = await R.corpTexts(corpId, { pause: hook ? async () => { await hook(corpId, i, 'room'); await pause(); } : pause });
    if (!R.ledgerChanged(M.mark, [corpId])) return { t, corpIdx, at: 'material' };
    if (!R.ledgerChanged(mark, [corpId])) return { t, corpIdx, at: 'read' };
  }
  throw new R.RackError(503, CENSUS_BUSY_REASON, { code: 'ledgerBusy' });   // 화면(재시도 0 · 180초 시한)은 이 사유를 그대로 보인다
}
async function maskCensus(req, corpIds) {
  const pause = createYielder();
  for (let round = 0; round < STABLE_TRIES; round += 1) {
    if (round > 0 && requestGone(req)) break;   // 받을 쪽이 없다 — 다시 세지 않는다(17회차 K17-1)
    const M = await censusMaterial(pause);   // 회차마다 재료 한 순간(처음부터 다시 셀 때는 새 흡수 — 마지막 회차 뒤에는 흡수하지 않는다)
    const out = await censusCount(req, corpIds, pause, M);
    if (!out.restart) return out.body;
  }
  throw new R.RackError(503, CENSUS_BUSY_REASON, { code: 'ledgerBusy' });   // 화면(재시도 0 · 180초 시한)은 이 사유를 그대로 보인다
}
/**
 * 가림 집계 한 회차 — 모든 법인을 **같은 재료**(`M` — 흡수 하나의 순간)로 센다(64회차 R64S-1 보강). 법인 글이 재료 순간의 글이 아닌 법인(`at: 'read'`)이 있으면 다 센 뒤
 *   흡수 한 번으로 재료 세대를 확인하고, 바뀌었으면(서버 등록 · 기록 지우기 · 새 태그) `{ restart }` 를 돌려 처음 법인부터 새 재료로 다시 센다(65회차 R65L-1 — 법인을 다시 읽을 때마다 흡수하지 않는다).
 *   응답의 재료 개수(`material`)는 모든 법인을 센 그 재료의 것이다. 법인끼리 원장은 제 시점(63회차 R63L-1).
 */
async function censusCount(req, corpIds, pause, M) {
  const blank = () => ({ total: 0, addr: 0, tag: 0, firstLabel: 0, altIp: 0 });
  const fields = Object.fromEntries(CENSUS_FIELDS.map((f) => [f, blank()]));
  const samples = []; let sampleOmitted = 0; let notes = 0; let places = 0; let racks = 0;
  // 시리얼 가림은 조회 계정 판본과 같은 재료 — 전 법인 원장 시리얼 하나(19회차 반증 S19-2). 읽기 · 만들기는 전산실마다 · 조각으로(7회차 P7-5).
  //   그 색인과 법인 글은 **법인마다 한 시점**에서(`censusCorpRead` — 63회차 R63L-1). 색인이 앞 법인과 같은 것이면 가림을 다시 만들지 않는다.
  //   재료(주소 가림 · 첫 마디)는 모든 법인이 같은 재료(64회차 R64S-1) — 읽기 순간의 글로 센 법인이 있으면 다 센 뒤 재료 세대를 확인하고 바뀌었으면 처음 법인부터(`maskCensus` · 65회차 R65L-1).
  let tagMask = null; let tagIdx = null;
  let readMoment = false;   // 재료 순간이 아닌 읽기 순간의 글로 센 법인이 있다 — 다 센 뒤 재료 세대를 확인한다
  for (const corpId of corpIds) {
    const { t, corpIdx, at } = await censusCorpRead(req, corpId, pause, M);
    if (at === 'read') readMoment = true;
    if (corpIdx !== tagIdx) { tagIdx = corpIdx; tagMask = textMaskOf({ admin: false, showSerial: false, ix: M.ix, corpIdx }); }   // 가림 색인은 회차 안에서 같은 세대(같은 값)
    notes += t.notes; places += t.places; racks += t.racks;
    const seen = new Set();
    for (const x of t.texts) {
      await pause();
      const c = seenText(x.text);
      const key = `${x.field}\u0000${c}`;
      if (seen.has(key) || !fields[x.field]) continue;
      seen.add(key);
      const f = fields[x.field]; f.total += 1;
      const a = M.addrMask.name(c);
      const hits = [];
      if (a !== c) { f.addr += 1; hits.push('addr'); }
      else if (tagMask.name(c, x.own) !== c) { f.tag += 1; hits.push('tag'); }
      // '넓히면' 두 칸은 조회 계정이 **받는 글**로 본다 — 주소 가림이 일부만 바꿨으면 가린 자리를 뺀 나머지로(55회차 R55S-1 · S 재현 · 집계 도입부터:
      //   '10.20.30.93 / 10 20 30 94' 는 주소로만 세어 남은 띄운 IP · 등록 주소 첫 마디가 원문으로 나가는데 집계에 없었다). 가린 자리는 조각을 끊는다(IPv4 창이 건너 잇지 않게).
      const parts = censusParts(c, a);
      const rest = parts.join(' \u0000 ');
      if (replaceNeedles(rest, M.labelIdx, '\u0000') !== rest) { f.firstLabel += 1; hits.push('firstLabel'); }
      if (c.length <= 300 && parts.some((p) => altIpLike(p))) { f.altIp += 1; hits.push('altIp'); }
      if (hits.length) { if (samples.length < CENSUS_SAMPLE_MAX) samples.push({ corpId, field: x.field, where: x.where, text: x.text, hits }); else sampleOmitted += 1; }
    }
  }
  if (readMoment) {
    // 65회차 R65L-1: 읽기 순간의 글은 재료 흡수 뒤의 글이다 — 다 센 뒤 흡수 한 번(인벤토리 태그까지 · 처음 재료와 같은 꼴)의 세대가 처음 재료와 같으면 그 사이 기록은 바뀌지 않았고
    //   (세대는 오르기만 한다 · 기록을 바꾸는 길은 모두 세대를 올린다) 그 글을 읽을 때 있던 등록부 값도 기록에 있었다(지금 등록부에 남은 값이면 이 흡수가 담는다). 다르면 처음 법인부터 새 재료로.
    //   한계(타협 — rack.md 65회차): 그 글을 읽은 뒤 · 이 흡수 앞에 등록됐다 빠진 서버는 이 흡수가 보지 못한다(그 사이 어느 흡수도 없었을 때만 — 조회 계정 요청 · 60초 주기가 흡수한다).
    const hook = _censusRoomPauseForTest;
    if (hook) await hook(null, 0, 'final');
    if ((await absorbFleet(null, { forceInv: true })) !== M.gen) return { restart: true };
  }
  const sum = blank();
  for (const f of CENSUS_FIELDS) for (const k of Object.keys(sum)) sum[k] += fields[f][k];
  // 재료 개수 · 출처는 모든 법인을 센 재료 세대의 흡수(64회차 R64S-1 — 63회차 판은 집계 끝에 따로 읽어 가림 수와 다른 순간이었다)
  return { body: { fields, sum, notes, places, racks, samples, sampleOmitted, material: M.material } };
}

/**
 * 실서비스 목록 응답의 데모(mock) 표시 — 반증 D5 · 19회차 L19-1: 실서비스 정리는 사람 손이 닿은 법인을 통째로 남기므로(사람 자료를 지우지 않는다) 그 법인에 데모 자료가
 * 섞여 있음을 화면이 밝힌다. `demoLeft` = 보이는 법인마다 남은 데모 장비 · 랙 · 전산실 · 데이터센터 수(이름 · 시리얼은 싣지 않는다) · 데모인 데이터센터 · 전산실에
 * `demo: true`(보이는 것만 — 목록에 든 것에만 단다 · 랙 종류는 싣지 않는다 — 20회차 R20W-7). 데모인가 = 넣은 그대로인가(`rack/db.js demoSigOf` — 고치면 빠지고 되돌려 같아지면 다시 ·
 * 관리자가 '실제 자료로 받아들이기'(`demo.accept`)를 하면 그 법인 표시가 없어진다).
 * mock 이면 표시 없음(원장 전부가 데모다) · 못 읽으면 표시 없음(목록 조회를 막지 않는다). 응답 객체는 새로 만든다.
 */
async function treeDemoMarks() {
  if (isMockMode()) return null;
  if (_beforeDemoMarksForTest) await _beforeDemoMarksForTest('tree');
  try { return await R.demoMarks(); } catch (e) { console.warn(`[rack] 남은 데모 자료를 세지 못했습니다: ${e?.message || e}`); return null; }
}
/** `m` = `treeDemoMarks()`(목록과 같은 한 시점 읽기 안에서 읽은 것 — 21회차) · null 이면 표시 없음. */
function withTreeDemo(body, m) {
  if (!m) return { ...body, demoLeft: [] };
  const demoLeft = [];
  for (const c of body.corps || []) {
    const x = m.byCorp.get(String(c.id));
    if (x && (x.places || x.racks || x.rooms || x.sites)) demoLeft.push({ corpId: c.id, places: x.places, racks: x.racks, rooms: x.rooms, sites: x.sites });
  }
  const mark = (arr, set) => (set.size ? (arr || []).map((x) => (set.has(x.id) ? { ...x, demo: true } : x)) : arr);
  return { ...body, demoLeft, sites: mark(body.sites, m.sites), rooms: mark(body.rooms, m.rooms) };
}

/**
 * 실서비스 전산실 응답의 데모(mock) 표시(demo: true) — 반증 2차 N1(장비) · 19회차 L19-1(랙 · 전산실 · 데이터센터): 안내가 대수만 알려 어느 것이 데모인지 알 수 없었다.
 * 응답 객체를 바꾸지 않고 새로 만든다(조회 캐시를 더럽히지 않게). mock 이면 그대로(전부 데모) · 못 읽으면 그대로(조회를 막지 않는다). 엑셀도 이것을 거친다(W19-1).
 */
async function readDemoMarks(roomId, data) {
  if (isMockMode()) return null;
  if (_beforeDemoMarksForTest) await _beforeDemoMarksForTest(data);   // 읽기 단계의 원장 자료(places · racks · room · site)
  try { return await R.demoMarksInRoom(roomId); } catch (e) { console.warn(`[rack] 데모 표시를 읽지 못했습니다: ${e?.message || e}`); return null; }
}
/** 읽어 둔 데모 표시(`readDemoMarks`)를 응답에 붙인다 — 응답 객체를 바꾸지 않고 새로 만든다. 표시가 없으면(못 읽음 · mock) 그대로. */
function applyDemoMarks(v, m) {
  if (!m || (!m.places.size && !m.racks.size && !m.room && !m.site)) return v;
  return {
    ...v,
    site: m.site ? { ...v.site, demo: true } : v.site,
    room: m.room ? { ...v.room, demo: true } : v.room,
    racks: m.racks.size ? (v.racks || []).map((r) => (m.racks.has(r.id) ? { ...r, demo: true } : r)) : v.racks,
    places: m.places.size ? (v.places || []).map((p) => (m.places.has(p.id) ? { ...p, demo: true } : p)) : v.places,
  };
}

export function registerRack(api) {
  api.get('/tools/rack', toolsPerm, async (req, res) => {
    // 데모(mock) 원장 — mock 모드 · 원장을 한 번도 쓰지 않았을 때만 한 번 넣는다(준비 전이면 아무것도 하지 않음) · 실서비스면 손대지 않은 데모 원장을 걷어 낸다(`mock/demo/rack.js`).
    await ensureRackDemo();
    try { await purgeRackDemoIfLive(); } catch (e) { console.warn(`[rack] 데모 원장 정리 실패: ${e?.message || e}`); }
    try {
      const ce = corpListUnreadable(); if (ce) return sendErr(res, ce);
      const acc = accessOf(req);
      const { t, types, marks } = await stableRead(req, async (v) => {
        const ledgerCorps = await R.ledgerCorpIds();
        v.keepAll(ledgerCorps);   // 15회차 X15-2 — 읽을 법인 전부를 첫 색인 만들기 앞에
        const t = await treeView(req, v);
        // 랙 종류는 전 법인 공용 목록 — 이름은 **전 법인** 원장의 시리얼까지 재료로 가린다(2026-11-27 반증 P1: 원문으로 나갔다 ·
        //   6회차 보안 5 · 테스트 F1: 보이는 법인의 시리얼만 쓰면 다른 법인 원장에만 있는 시리얼이 범위 계정에게 보였다).
        const typeMask = await v.forCorps(ledgerCorps);
        // 데모 표시도 같은 한 시점 안에서 읽는다(21회차 — 원장 번호 확인 뒤에 읽으면 그 사이 쓰기로 내용과 표시가 다른 시점일 수 있었다 · 반증 추정 → 구조로 닫음)
        return { t, types: (await R.listTypes()).map((x) => projectType(x, typeMask)), marks: await treeDemoMarks() };
      });
      res.json(withTreeDemo({
        ok: true, corps: t.corps, sites: t.sites, rooms: t.rooms, types,
        canEditTypes: isAdminDetailUser(req.user) && isFullReadWriteScope(req.user, store.get()),
        isAdmin: acc.isAdmin, kinds: KIND_LABEL, limits: LIMITS,
      }, marks));
    } catch (e) { return sendErr(res, e); }
  });
  // 가림 집계(관리자 · 읽기 전용) — 전 법인 등록부의 주소 · 태그를 재료로 '이 글이 걸리는가' 를 답하므로 **조회 ∧ 쓰기 전체 범위 관리자만**
  //   (범위 관리자에게 열면 이름 칸에 후보 글자를 적어 다른 법인 서버가 등록돼 있는지 알아내는 길이 된다 — 설계 반증 2-2). 무거운 집계라 동시 1건.
  api.get('/tools/rack/mask-census', toolsPerm, async (req, res) => {
    if (!isAdminDetailUser(req.user) || !isFullReadWriteScope(req.user, store.get())) {
      return res.status(403).json({ ok: false, error: 'forbidden', reason: '가림 집계는 조회 · 쓰기 모두 전체 범위인 관리자만 볼 수 있습니다.' });
    }
    try {
      const names = new Map(listDatacenters().map((d) => [String(d.id), d.name || String(d.id)]));
      const dcBad = !!corpListUnreadable();   // 법인 목록을 못 읽었으면 '법인 목록에 없음' 으로 단정하지 않는다(19회차 반증 S19-1)
      const ledger = [...new Set((await R.listTree(null)).sites.map((x) => x.corpId))].sort();
      const want = cleanText(req.query?.corp, 64);
      if (want && !ledger.includes(want)) return res.status(404).json({ ok: false, reason: '그 법인의 원장이 없습니다.' });
      const lock = acquireExport('rack-census', req);
      // 공용 잠금의 문구는 '내보내기' 다 — 이 화면의 동작(다시 세기)에 맞게 바꾼다(6회차 화면 D6). 경과 시간은 그대로(계정명은 원래 싣지 않는다).
      if (!lock.ok) return res.status(lock.status).json({ ...lock.body, reason: String(lock.body?.reason || '').replace('다른 내보내기가 진행 중입니다', '다른 가림 집계가 진행 중입니다') });
      let out;
      try { out = await maskCensus(req, want ? [want] : ledger); } finally { lock.release(); }
      return res.json({ ok: true, at: Date.now(), corps: (want ? [want] : ledger).map((id) => ({ id, name: names.get(id) || (dcBad ? id : `${id}(법인 목록에 없음)`) })), ...out });
    } catch (e) {
      if (e instanceof R.MaskUnavailable) return res.status(503).json({ ok: false, reason: adminMaskReason(e), code: 'maskUnavailable' });
      return sendErr(res, e);
    }
  });
  // 가림 재료 기록 관리(전체 범위 관리자) — 기록 수 · 지금 등록부에 없는 기록(지울 후보). 값은 등록 주소 · 태그 원문이므로 이 계정 등급에만.
  api.get('/tools/rack/mask-seen', toolsPerm, async (req, res) => {
    if (!isAdminDetailUser(req.user) || !isFullReadWriteScope(req.user, store.get())) {
      return res.status(403).json({ ok: false, error: 'forbidden', reason: '가림 재료 기록은 조회 · 쓰기 모두 전체 범위인 관리자만 볼 수 있습니다.' });
    }
    try {
      // 19회차 반증 S19-1: iDRAC 등록부를 못 읽으면 그 등록부의 값이 전부 '지금 등록부에 없음(지울 후보)' 으로 보였다 — 지우면 그 값이 든 이름이 조회 계정에 원문으로 나간다.
      //   20회차 R20S-4(재현): 엣지 목록을 아직 받지 못한 동안 · 수집 서버 목록을 못 읽은 동안도 같다(엣지 서버 주소가 지울 후보로) — 판정은 그 흡수가 등록부를 읽은 덩어리의 것으로.
      const SEEN_TAIL = '다시 읽힐 때까지 기록을 보여 주지 않습니다(설정의 iDRAC 등록부 · 수집 서버 상태를 확인하세요 — 수집 서버 목록은 포탈이 켜진 뒤 첫 수집이 끝나면 채워집니다).';
      //   판정은 흡수가 등록부를 읽은 덩어리의 것 하나(`got.gaps` — 앞에서 따로 보는 사본은 20회차 변이 검증에서 뺐다: 어느 한쪽을 빼도 같은 503 이라 시험이 못 잡는다).
      // 기록을 **먼저** 다 읽고, 그 **뒤** 흡수 하나(`got`)가 읽은 등록부 한 시점을 '지금 값' 으로 고른다(44회차 R44S-1 · R44S-1b):
      //   R44S-1(S 재현 · 6회차 기록 관리 도입부터 · 43회차 재설계로 넓어짐): 지금 값을 읽기 **앞** 흡수에서 잡아, 읽는 사이 등록된 서버의 값이 그 응답의 지울 후보로 나왔다
      //     (지우기 차례는 건너뛴다 — 화면만 틀림). 44회차 첫 고침은 기록 세대가 바뀌었을 때만 다시 흡수해 앞 · 뒤 지금 값을 합쳤는데,
      //   R44S-1b(44회차 커밋 뒤 메인 재현): 옛 기록 값(이미 기록에 있는 주소 · 태그)을 가진 서버가 읽는 사이 등록되면 세대가 그대로라 다시 흡수하지 않아 그 지금 값이 후보로 남았다
      //     (세대는 '기록' 의 변화이지 '등록부' 의 변화가 아니다). 이제 읽기 앞 흡수를 없애고 읽기 뒤 흡수 하나로 — 기록(읽기가 끝난 때) ≤ 지금 값(그 뒤 등록부 읽기) ·
      //     그 사이 빠진 서버의 값은 그 시점에 지금 값이 아니므로 후보다 · 재료는 한 번만 모은다(41회차 R41L-1).
      //   등록부를 못 읽으면 기록을 읽은 뒤에 503(앞에서 따로 보는 사본은 20회차 변이 검증에서 뺐다 — 위 주석).
      // 45회차 구조 재설계(R45L-1 · R45L-2 — 위 44회차 고침 `75666ee2` 가 만든 것 · L 재현): 기록을 다 읽고 등록을 푼 뒤 흡수 차례에 줄 서면, 줄에 먼저 선 기록 지우기가
      //   지운 값이 읽어 둔 행에 남아 지울 후보로 나왔고(R45L-1 — 12/12) · 개수는 사본 적재를 기다리는 사이 먼저 깨어난 흡수가 넣은 값까지 세 `total` 과 어긋났다(R45L-2 — 4/4).
      //   이제 기록을 읽는 커서를 **흡수 차례가 끝날 때까지 등록한 채로** 두고(그 사이의 쓰기 · 지우기도 받는다), 확정은 그 흡수의 **차례 안**(`atEnd` — 기록 대조 바로 뒤 · 동기)에서 한다:
      //   기록 행 · 개수 · 지금 값(그 흡수가 읽은 등록부)이 한 순간이다 — 그 차례 안에는 기록 지우기 · 다른 흡수가 끼지 못한다(11회차 차례 한 줄).
      //   아직 기록에 들지 않은 지금 값은 그 흡수가 넣으므로 이 응답의 기록 수에 든다(지금 값이라 후보는 아니다).
      const reader = await R.maskSeenRead();
      try {
        let snap = null;
        const got = {};
        await absorbFleet(null, { forceInv: true, out: got, atEnd: () => { snap = R.maskSeenSnap(reader); } });
        { const gap = materialGapOf(got.gaps); if (gap) return res.status(503).json(materialGapBody(gap, SEEN_TAIL)); }
        // 흡수가 끝났는데 확정이 없으면(차례 끝 갈고리를 부르지 않은 흡수 — 일어나면 안 된다 · 사본이 없음) 다른 순간의 값으로 고르지 않는다
        if (!snap?.counts) throw new R.MaskUnavailable('가림 재료 기록을 한 시점으로 읽지 못했습니다.');
        const { rows, counts } = snap;
        // 지금 값 = 그 흡수가 재료를 모은 서버(합치기로 빠진 원격 서버까지 — 12회차 X12-1)의 재료 — **그 흡수가 모은 것을 그대로**(41회차 R41L-1: 여기서 다시 모으면
        //   6만 대 한 덩어리 0.08~0.13초 · 기억이 빈 뒤 약 1초였다 — 흡수는 조각으로 모은다). 인벤토리 태그까지 모은 흡수가 아니면(부르는 쪽 실수) 조각으로 다시 모은다.
        //   그 흡수의 재료를 다 읽지 못했으면 503(그 덩어리의 판정 — 일부만 읽은 지금 값으로 후보를 고르지 않는다).
        const cur = materialSetsOf(got.material) || await currentMaterialSetsAsync(got.mat, createYielder(15));
        const { total: staleTotal, list: stale } = await staleTop(rows, cur, MASK_FORGET_MAX, createYielder(15));
        // 33회차 R33S-1: 원장 시리얼 기록(시리얼 칸에 한 번 들어간 값 — 장비를 고치거나 빼도 남아 전 법인 조회 계정의 글을 가린다) 가운데 지금 원장 어느 법인에도 없는 것.
        //   등록부와 무관한 기록이라 따로 싣는다 · 판정할 수 없으면(기록 · 키 색인을 아직 채우지 못함) 그 몫만 못 읽음으로 — 주소 · 태그 관리를 막지 않는다.
        let serials;
        try {
          const names = new Map(listDatacenters().map((d) => [String(d.id), d.name || String(d.id)]));
          const sv = await R.serialSeenStale({ limit: MASK_FORGET_MAX });
          serials = { total: sv.total, staleTotal: sv.staleTotal, stale: sv.stale.map((x) => ({ ...x, corps: x.corps.map((c) => names.get(c) || c) })) };
        } catch (e) {
          if (!(e instanceof R.MaskUnavailable)) throw e;
          serials = { unavailable: true, reason: `${e.message} 잠시 뒤 다시 보세요.` };
        }
        return res.json({ ok: true, counts, total: rows.length, staleTotal, stale, limit: MASK_FORGET_MAX, serials });
      } finally { R.maskSeenClose(reader); }   // 확정 전에 끝난 길(재료 공백 503 · 차례 시한 · 흡수 실패)에도 등록을 푼다
    } catch (e) {
      if (e instanceof R.MaskUnavailable) return res.status(503).json({ ok: false, reason: adminMaskReason(e), code: 'maskUnavailable' });
      return sendErr(res, e);
    }
  });
  // 법인별 판(최근 30개) — 조회는 그 법인 조회 범위 · 작업자 계정명은 관리자 판본만(변경 이력과 같은 기준).
  api.get('/tools/rack/versions', toolsPerm, async (req, res) => {
    try {
      const ce = corpListUnreadable(); if (ce) return sendErr(res, ce);
      const corpId = cleanText(req.query?.corp, 64);
      const acc = accessOf(req);
      if (!corpId || !canRead(acc, corpId)) return res.status(404).json({ ok: false, reason: '법인을 찾지 못했습니다.' });
      const versions = await stableRead(req, async (viewer) => {
        const admin = viewer.admin;
        const mask = await viewer.forCorp(corpId);
        return (await R.listVersions(corpId, { maskRow: admin ? null : mask.row }))
          .map((v) => ({ id: v.id, ts: v.ts, action: v.action, detail: v.detail, counts: v.counts, user: admin ? v.user : '' }));
      }, [corpId]);
      return res.json({ ok: true, corpId, versions, latestId: versions[0]?.id ?? null, keep: VERSION_KEEP, canRestore: canWrite(acc, corpId) });
    } catch (e) { return sendErr(res, e); }
  });
  api.get('/tools/rack/versions/:vid', toolsPerm, async (req, res) => {
    const ac = new AbortController();   // catch 도 이 요청의 신호를 본다(29회차 R29S-1)
    try {
      const ce = corpListUnreadable(); if (ce) return sendErr(res, ce);
      const corpId = cleanText(req.query?.corp, 64);
      const acc = accessOf(req);
      if (!corpId || !canRead(acc, corpId) || !/^\d{1,12}$/.test(String(req.params.vid))) return res.status(404).json({ ok: false, reason: '판을 찾지 못했습니다.' });
      // 27회차 R27L-1: 판 상세 계산은 한 번에 하나씩 줄을 선다 — 받을 사람이 떠나면(화면이 다른 판을 눌러 앞 요청을 끊음) 줄에서 빠진다(그 계산을 기다리는 요청이 없으면 시작하지 않는다).
      //   28회차: 이미 시작한 계산은 끝까지 돌아 캐시에 든다 — 시한으로 끊긴 뒤 다시 보낸 요청이 처음부터 하지 않는다(R28L-2).
      abortWhenClientGone(req, res, ac);   // 31회차 R31S-1: res 'close' 만으로는 파이프라인에 줄 선 요청의 끊김을 놓친다 — 소켓 'close' · 이미 끊긴 소켓도(32회차 R32S-1: req 'close' 는 본문을 읽으면 응답 전에 온다)
      const { mask, d } = await stableRead(req, async (v) => {
        const mask = await v.forCorp(corpId);
        // 되돌리기 미리 보기(restore)는 관리자 판본에만 싣는다 — 비관리자 요청은 계산도 하지 않는다(26회차 R26L-2 — 버릴 차이를 계산했다)
        const opts = mask.admin ? { restore: true } : { maskRow: mask.row, maskItem: mask.name, restore: false };
        return { mask, d: await R.versionDetail(corpId, Number(req.params.vid), { ...opts, signal: ac.signal }) };
      }, [corpId], { adminOnePoint: true });   // 29회차 R29L-1 — 관리자 결과는 계산 하나(한 시점)
      if (!d) return res.status(404).json({ ok: false, reason: '판을 찾지 못했습니다.' });
      if (mask.admin) return res.json({ ok: true, ...d });
      // 비관리자: 칸 목록으로 — 차이 항목의 위치 글(랙 이름)은 가림을 거치고, 관리자 전용 칸의 이름(메모)은 빼고,
      //   '되돌리면 바뀌는 것'(restore)은 **관리자 판본에만** 싣는다(2026-11-27 반증 P2 · 2-3 — 응답 표면을 줄인다. 되돌리기 자체는 관리자 ∧ 법인 쓰기 범위).
      return res.json({
        ok: true,
        version: { id: d.version.id, ts: d.version.ts, action: d.version.action, detail: d.version.detail, user: '' },
        readable: d.readable,
        ...(d.counts !== undefined ? { counts: d.counts } : {}),
        ...(d.changes !== undefined ? { changes: projectDiff(d.changes, mask) } : {}),
        ...(d.prevUnreadable !== undefined ? { prevUnreadable: d.prevUnreadable } : {}),
        restore: null,
      });
    } catch (e) {
      if (e?.code === 'aborted' && ac.signal.aborted) return undefined;   // 받을 사람이 떠났다 — 응답하지 않는다(29회차 R29S-1: **이 요청의** 신호일 때만 — 남의 끊김이면 오류로 응답해 매달리지 않게)
      return sendErr(res, e);
    }
  });
  api.get('/tools/rack/room/:id', toolsPerm, async (req, res) => {
    if (!isId(req.params.id)) return res.status(404).json({ ok: false, reason: '전산실을 찾지 못했습니다.' });
    try {
      const ce = corpListUnreadable(); if (ce) return sendErr(res, ce);
      const v = await roomView(req, req.params.id);
      if (!v) return res.status(404).json({ ok: false, reason: '전산실을 찾지 못했습니다.' });
      return res.json(v);   // 데모 표시는 roomView 가 한 시점 안에서 붙였다
    } catch (e) { return sendErr(res, e); }
  });
  api.get('/tools/rack/room/:id/xlsx', toolsPerm, csvPerm, async (req, res) => {
    if (!isId(req.params.id)) return res.status(404).json({ ok: false, reason: '전산실을 찾지 못했습니다.' });
    try {
      // 반증 F6: 무거운 내보내기는 동시 1건(util/exportBusy.js — 루트 CLAUDE.md 성능 규약). 전산실 읽기(가림 · 겹친 시리얼 상대 위치)도 잠금 안에서(12회차 P12-1 보탬 —
      //   잠금 앞에서 읽어 동시 내보내기가 그 일을 겹쳐 돌렸다). 없는 · 범위 밖 전산실은 잠금 **앞**에서 404(13회차 — 잠금을 쥔 동안 409 '진행 중' 이 404 를 가렸다 · 가벼운 점 질의 하나).
      const ce = corpListUnreadable(); if (ce) return sendErr(res, ce);
      if (!(await readableRoomCorp(req, req.params.id))) return res.status(404).json({ ok: false, reason: '전산실을 찾지 못했습니다.' });
      const lock = acquireExport('rack-xlsx', req);
      if (!lock.ok) return res.status(lock.status).json(lock.body);
      // 26회차 R26L-1: 받을 사람이 떠나면(연결 끊김) 워커를 끝내고 잠금을 푼다(ipamExport.js 와 같은 꼴) — 끊긴 요청에는 응답하지 않는다.
      const ac = new AbortController();
      abortWhenClientGone(req, res, ac);   // 31회차 R31S-1: 파이프라인에 줄 선 요청은 끊겨도 res 'close' 가 오지 않아 받을 사람 없는 파일을 끝까지 만들며 잠금을 쥐고 감사를 남겼다
      let v; let buf; let making = false;
      try {
        if (!ac.signal.aborted) v = await roomView(req, req.params.id);   // 데모 표시 포함(19회차 W19-1 — 화면과 같은 표시 · roomView 가 한 시점 안에서 붙인다) · 이미 떠났으면 읽지 않는다
        if (v && !ac.signal.aborted) { making = true; buf = await renderRoomXlsx(v, { signal: ac.signal }); }
      } catch (e) {
        if (e?.code === 'aborted' || ac.signal.aborted) return undefined;   // 응답할 곳이 없다
        // 27회차 R27S-1: 엑셀 만들기 실패(시한 · 워커 메모리 · 워커 오류 · 인라인 오류)는 사유를 싣는다 — 일반 '서버 오류' 로 바꾸면 5분 기다린 사람이 까닭을 모른다
        //   (형제 내보내기 hostExport · vmExport 와 같은 꼴 · 문구는 공용 워커가 만든 것 · 원문 조각은 200자까지). 500 그대로 — 503 이면 화면이 '바쁨' 재시도로 다시 5분을 쓸 수 있다.
        if (making && !(e instanceof R.RackError)) return res.status(500).json(xlsxFailBody(e));
        throw e;
      } finally { lock.release(); }
      if (ac.signal.aborted) return undefined;
      if (!v) return res.status(404).json({ ok: false, reason: '전산실을 찾지 못했습니다.' });
      const fname = `rack-${v.site.name}-${v.room.name}.xlsx`.replace(/[^\w.\-가-힣]/g, '_');
      audit(req, 'rack.export', v.corp.id, `${v.site.name} › ${v.room.name}`);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="rack.xlsx"; filename*=UTF-8''${encodeURIComponent(fname)}`);
      return res.end(Buffer.from(buf));
    } catch (e) { return sendErr(res, e); }
  });
  api.post('/tools/rack/op', adminRole, toolsPerm, (req, res) => {
    if (!isAdminDetailUser(req.user)) return res.status(403).json({ ok: false, error: 'forbidden', reason: '랙 실장도는 관리자만 고칠 수 있습니다.' });
    return runOp(req, res);
  });
}
