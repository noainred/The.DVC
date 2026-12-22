/**
 * rack/material.js — 랙 실장도 조회 계정 가림의 **재료**(등록 서버의 관리 주소 · 서비스 태그): 모으기 · 기록에 흡수 · 세대별 색인 · 주기 흡수.
 *
 * 설계 docs/design/rack-mask-redesign(J4 '재료는 줄지 않는다') · 2026-11-27 6회차 점검 반영:
 *  · 재료는 원장 옆 기록(`rack/db.js maskAbsorb` · 표 rack_mask_seen)에 한 번이라도 본 값을 남기고, 가림은 **기록** 으로 만든다 — 엣지가 올린 서버 목록은 메모리뿐이라
 *    재시작 직후 · 수집 서버를 끈 뒤에도 가림이 풀리지 않게.
 *  · **흡수는 모든 길에서**: 조회(관리자 포함 — 등록부 칸은 매번 · 인벤토리 태그는 `INV_EVERY_MS` 에 한 번) · 쓰기(장비를 놓을 때 이름이 등록부 이름으로 채워진다) ·
 *    주기(`startMaterialWatch` — 아무도 랙 도구를 열지 않아도 · 원장 파일이 있을 때만). 6회차 정확성 D3 · 보안 1 · 반증 R2: 관리자 요청이 60초에 한 번만 기록해
 *    등록부에서 지워진 · 엣지 목록이 비워진 서버의 이름이 원문으로 나갔다.
 *  · **색인은 세대마다 한 번**(`materialIndex`): 기록이 바뀔 때만 다시 만들고 요청끼리 나눠 쓴다. 만들 때는 조각으로 나눠 양보하고(`createYielder`),
 *    진행 중인 빌드는 함께 기다린다(6회차 성능 1 · 2: 요청마다 기록 전체로 만들어 범위 30법인 목록이 1.4 → 335ms · 기록 20만에서 17초).
 *  · 법인 원장의 시리얼(`rack/db.js corpSerials`)은 작은 색인으로 따로 — 함대 색인과 함께 `stripTags` 에 넘긴다(여러 색인을 한 번에 훑는다).
 * ⚠ 재료를 요청 판본 · 범위로 줄이는 최적화를 넣지 말 것(범위 밖 서버의 주소가 든 이름이 범위 계정에게 나갔던 2회차 점검 1).
 * ⚠ 이 모듈의 값(기록 · 색인)은 **응답에 싣지 말 것** — 관리 화면(전체 범위 관리자)만 `rack/db.js maskSeenRead` · `maskSeenSnap`(흡수 차례 끝 갈고리 `atEnd` 에서 확정 — 45회차)으로 본다.
 */
import fs from 'node:fs';
import { isIP } from 'node:net';
import { analysisServersWithRemote, analysisServersWithRemoteAndDropped, invForServer, collectorDcMaps, remoteServersResolved } from '../insights/analysisServers.js';
import { isPlaceholderTag, KNOWN_COMMON_TAGS } from '../bmusage/commonTag.js';
import { hostVariants, hostForms, trimTrailingDots, urlHostStem } from '../auth/addressMask.js';
import { createYielder, nextLoopTurn, VALUE_SLICE } from '../util/timeSlice.js';
import { flatStr } from '../util/capStr.js';
import { inRetryWindow } from '../util/jsonFileRead.js';
import { HOST_MAX_LEN, registryLoadError as idracRegistryLoadError, canonIdracForm, idracHostStages } from '../idrac/registry.js';
import { loadCollectors, registryLoadError as collectorRegistryLoadError } from '../collector/registry.js';
import { isPullTarget } from '../collector/pullTarget.js';
import { hasCollectorServers, collectorServersDropped, remoteDedupKey } from '../collector/remoteInventory.js';
import { scanRangesLoadError } from '../idrac/scanRanges.js';
import { datacentersLoadError } from '../datacenter/store.js';
import { store } from '../store.js';
import { seenText, capMarkRuns } from './layout.js';
import { tagIndexOf, tagIndexOfAsync, mergeTagIndexes, needleIndexOf, needleIndexOfAsync, needleForm, needleAccept, matchLow, tagKeyLength, TAG_KEY_MAX } from './textMask.js';
import * as R from './db.js';

/**
 * 식별자로 쓸 수 있는 서비스 태그 · 시리얼인가 — 자리표시 값('To Be Filled By O.E.M.' · 'None' · '0000000' · 영숫자 4자 미만 — `bmusage/commonTag.js isPlaceholderTag` ·
 * 다른 기능이 '서비스 태그를 열쇠로 써도 되는가' 에 쓰는 그 판정)이 아니어야 한다. **가림 재료**(2회차 반증 C2 — 'phone-01 none' 이 지워졌다)와 **연결 키**(라우트 corpServers)가 같이 쓴다.
 * 그 판정은 ASCII 영숫자만 남겨서 보므로 **비 ASCII 글자 · 숫자가 든 값은 자리표시로 보지 않는다**(4회차 점검 보안 1 · 정확성 2: 시리얼 '자산1234' · '본사-0000' 이
 * '1234' · '0000' 으로 읽혀 가림 재료에서 빠졌다). 예외는 **호환 정규화(NFKC) 뒤에도 남는 글자 · 숫자**에만 준다 — 전각('Ｎｏｎｅ' · '０００００００') · NBSP 가 낀
 * 'Default string' · 기호가 낀 값은 그 판정이 이미 자리표시로 잡는 변형이다(4회차 반증 B-2 · C-2: 그런 값이 진짜 태그가 되어 'spare default string unit' 이 지워졌다).
 */
const NON_ASCII_WORD = /(?![\u0000-\u007f])[\p{L}\p{N}]/u;
// 53회차 R53L-2: NFKC 도 결합 문자 연속의 정렬이 길이 제곱이다 — 눈과 같은 상한(`layout.js capMarkRuns`)을 먼저.
const NON_ASCII = { test: (t) => NON_ASCII_WORD.test(capMarkRuns(t).normalize('NFKC')) };
// 판정은 글자만으로 정해진다 — 같은 태그를 다시 판정하지 않는다(태그 2만여 개 · 약 10ms 실측 — 4회차 점검 성능). 상한을 넘으면 통째로 비운다.
const TAG_OK = new Map(); const TAG_OK_MAX = 200_000; const TAG_OK_KEY_MAX = 64;
export const usableTag = (t) => {
  if (typeof t !== 'string' || !t) return false;
  // 긴 값은 기억하지 않는다 — 엣지가 올린 과대 serviceTag 는 잘린 문자열이 원문(수십 KB)을 붙든 채 키가 되어 Map 이 그 원문을 놓지 않았다
  //   (5회차 점검 성능 2 재현: 서버 1,000대 × 50KB 태그가 수집마다 다르면 5회에 239MB). 진짜 태그는 이보다 훨씬 짧다(가림 색인의 키 상한도 64).
  if (t.length > TAG_OK_KEY_MAX) return NON_ASCII.test(t) || !isPlaceholderTag(t);
  let ok = TAG_OK.get(t);
  if (ok === undefined) { ok = NON_ASCII.test(t) || !isPlaceholderTag(t); if (TAG_OK.size >= TAG_OK_MAX) TAG_OK.clear(); TAG_OK.set(t, ok); }
  return ok;
};

// 가림 재료도 판정 대상 글과 **같은 눈으로** 본다 — 글에서만 보이지 않는 글자를 지우면, 그런 글자가 시리얼과 이름 양쪽에 든 옛 값이 서로 어긋나 가려지지 않았다(5회차 점검 정확성 1 · 재현).
// 51회차: 눈은 `layout.js seenText` 하나(보이지 않는 글자 지움 · 전각 접기 · 글자 허용 목록 밖 글자는 공백) — 글 쪽(가림 판정이 `seenText` 로 본 글)과 재료 쪽(등록부 태그 · 주소 · 원장 시리얼)이
//   같은 모양이 되게(점자 빈칸이 낀 등록 주소가 같은 꼴의 이름에서 가려지지 않았다). 자리표시 판정(`usableTag`)도 그 눈으로 본 값에 한다.
export const cleanTag = (t) => (typeof t === 'string' ? seenText(t).trim() : t);
/**
 * 태그 칸의 글(24회차 R24S-1 — 재현 · 그 전부터): 글은 그대로 · 유한한 수는 글로(엣지 정제 `collector/remoteInventory.js remoteStr` 과 같은 규칙) · 그 밖(불리언 · 객체 · 없음)은 빈 값.
 * 연결 키 · 미배치 태그(`routes/api/rack.js corpServers`)와 가림 재료(`addMaterialOf`)가 **이 하나로** 본다 — 엣지 인벤토리 잎은 수를 수로 남겨(`scalar`)
 * 수로 온 태그가 연결 · 미배치에서는 태그(`String()`)인데 가림 재료에서는 빠져(`typeof === 'string'`) 시리얼을 못 보는 계정의 이름 · 이력 글에 원문으로 나갔다.
 */
export const tagTextOf = (v) => (typeof v === 'string' ? v : (typeof v === 'number' && Number.isFinite(v) ? String(v) : ''));
/** 가림 재료로 쓸 태그만(자리표시 제외 · 정리한 값). */
export const realTags = (arr) => (arr || []).map(cleanTag).filter(usableTag);

/** 등록부(중앙 + 엣지가 올린 서버) 전체 — 범위로 자르지 않는다. 요청 하나 · 주기 한 번에 한 번 읽는다. 연결 · 미배치 · 범위 판정용(원격은 물리 키로 합친 목록). */
export const fleetServers = (user = null) => analysisServersWithRemote({ user, query: {} });
/**
 * 등록부 목록(`all` = `fleetServers()` 와 같다)과 **재료를 모을 서버**(`mat` = `all` + 그 목록을 만들며 빠진 원격 서버)를 한 번 읽기로.
 * 12회차 X12-1(재현 · 높음 — 그 전부터): 원격 목록 합치기(`collector/remoteInventory.js dedupRemoteServers` — 키가 서비스 태그 우선)가 자리표시 태그('To Be Filled By O.E.M.' · 'None')
 *   서버 여러 대 · 같은 진짜 태그를 다른 주소로 올린 엣지 서버를 한 대로 합쳐, 둘째 이후 서버의 관리 FQDN 이 재료(흡수 · 기록 관리의 '지금 값' · 지우기 차례의 '지금 값' · 가림 집계 출처)에서
 *   빠졌다 — 그 FQDN 이 든 이름이 조회 계정에 늘 원문으로 나갔고, 기록 관리가 지금 서버의 주소를 '지울 후보' 로 보여 지우게 했다.
 *   재료는 등록부에 올라온 관리 주소 **전부**다 — 합치기는 목록 · 집계(연결 · 서버 분석)의 일이라 그쪽은 그대로 둔다.
 */
export function fleetAndMaterialServers() {
  const { servers, dropped, merged } = analysisServersWithRemoteAndDropped({ query: {} });
  // `resolvedRemote` = 그 읽기의 법인을 풀고 합친 원격 서버 — `fleetSourceGaps(이 값)` 이 같은 읽기로 공백을 판정한다(23회차 R23L-1: 공백이 원격 서버 전부를 한 번 더 베꼈다)
  return { all: servers, mat: dropped.length ? servers.concat(dropped) : servers, resolvedRemote: merged };
}

/**
 * 서버 목록을 만든 재료 가운데 **다 읽지 못한 것**(20회차 반증 R20S-1~4 — 재현 · 그 전부터 / 19회차 S19-1 이 iDRAC 등록부만 막은 남은 틈).
 * `fleetServers` · `fleetAndMaterialServers` 는 재료를 못 읽어도 던지지 않고 빈 · 줄어든 목록을 돌려준다 — 그 목록으로 '찾지 못함(연결 안 됨)' · '미배치 0' ·
 *   '지금 등록부에 없음(지울 후보)' 을 단정하면 못 읽은 값을 없음으로 답한다(루트 CLAUDE.md '못 읽은 값은 0 이 아니다').
 * 판정은 이 함수 하나 — 전산실 조회의 연결 · 미배치(`routes/api/rack.js roomReadOf`), 기록 관리(mask-seen · mask.forget · `forgetMaterial`)가 같이 쓴다.
 *  · `material: true` = 목록에 **들어갈 서버**를 바꾸는 재료 — iDRAC 등록부 · 수집 서버 목록 · 기동 뒤 아직 받지 못한 엣지 서버 목록.
 *    가림 재료(주소 · 태그)의 '지금 값' 이 이것에 달렸다(기록 관리가 지금 값을 지울 후보로 내놓으면 지운 뒤 그 값이 든 이름이 조회 계정에 원문으로 나갔다 — R20S-4 재현).
 *  · `material: false` = 서버의 **법인**을 정하는 재료 — iDRAC 스캔 대역 · 법인 목록 · vCenter 할당 · vCenter 첫 수집 전(호스트 → vCenter 매핑).
 *    목록의 서버는 그대로지만 법인이 비어 '그 법인 서버 없음' 이 된다(R20S-3 — 연결 · 미배치에만).
 * 사람에게 보이는 `what` 에는 수집 서버 이름 · 수를 싣지 않는다(조회 계정도 받는 응답 — 설정 정보).
 * ⚠ 등록부 읽기(`fleetAndMaterialServers`)와 **같은 동기 덩어리에서** 불러야 그 읽기의 판정이다(R20S-1 — 따로 부르면 그 사이 30초 다시 읽기가 끼었다).
 * ⚠ 개별 vCenter 수집 실패(그 vCenter 호스트가 스냅샷에 없음)는 보지 않는다 — 영구 장애 하나로 전 법인 판정이 '못 읽음' 에 묶인다(타협 · rack.md 20회차).
 * @param {{ resolvedRemote?: object[] }|null} [src] 같은 동기 덩어리에서 읽은 `fleetAndMaterialServers()` 결과 — 주면 그 읽기의 합친 원격 서버로 `floating` 을 판정한다(없으면 여기서 다시 푼다).
 * @returns {{ code: string, what: string, material: boolean, corps?: string[]|null, edges?: string[], floating?: Set<string> }[]}
 */
export function fleetSourceGaps(src = null) {
  const out = [];
  const bad = (fn) => { try { return !!fn(); } catch { return true; } };
  if (bad(idracRegistryLoadError)) out.push({ code: 'registry', what: 'iDRAC 등록부', material: true });
  const colBad = bad(collectorRegistryLoadError);
  if (colBad) out.push({ code: 'collectors', what: '수집 서버(엣지) 목록', material: true });
  else {
    // 21회차 R21S-1(재현 · 20회차 수정이 만든 것): 받지 못한 엣지 **하나**가 모든 법인의 연결 · 미배치를 '못 읽음' 으로 묶었다(꺼진 엣지면 끌어오기가 실패해도 · 재시작마다).
    //   그 엣지가 올릴 서버의 법인은 사용자가 그 수집 서버를 법인에 매칭했을 때만 정해진다(`analysisServers.collectorDcMaps` manual — 서버 법인 해석과 같은 표 · 매칭이 이긴다).
    //   매칭된 엣지만이면 `corps` = 그 법인들(전산실 조회는 그 법인에만 — `gapAppliesTo`), 매칭 없는 엣지가 하나라도 있으면 null(엣지 태그 · 이름 맞춤 · vCenter 할당 중 무엇이 될지 모른다 — 전 법인).
    //   기록 관리(전 법인 공용 기록)는 어느 쪽이든 닫힌다 — `edges` 는 그 503 사유에 싣는 이름(기록 관리는 전체 범위 관리자 전용 — 조회 계정 응답에는 싣지 않는다).
    const what = '수집 서버(엣지)가 보고한 서버 목록(포탈이 켜진 뒤 아직 받지 못함)';
    // 33회차 R33L-1(재현 · 그 전부터 — 20회차 공백 설계가 빠뜨린 재료): 받은 목록이 **일부**인 엣지(상한 `COLLECTOR_REMOTE_SERVERS_MAX` 를 넘었거나 형식이 틀린 원소를 버림 —
    //   `collectorServersDropped`)도 받지 못한 엣지와 같다 — 버린 서버가 '찾지 못함(연결 안 됨)' · 미배치 수에서 빠지고 기록 관리가 그 서버의 주소 · 태그를 지울 후보로 내놓았다
    //   (재현: 상한 100 · 150대 → 버린 50대 장비 not-found · 기록 관리 200 + 지울 후보 100건). 법인 · 떠 있는 열쇠 판정은 받지 못한 엣지와 같은 함수(`edgeGap`).
    const cutWhat = '수집 서버(엣지)가 보고한 서버 목록(상한을 넘었거나 형식이 틀려 일부만 받음)';
    let pend = null; let cut = null; let manual; let manualRead = false; let resolved;
    try {
      const cols = loadCollectors().filter((c) => isPullTarget(c));
      pend = cols.filter((c) => !hasCollectorServers(c.id));
      cut = cols.filter((c) => hasCollectorServers(c.id) && collectorServersDropped(c.id) > 0);
    } catch { pend = null; cut = null; }
    // 22회차 R22S-1(재현 · 21회차 수정이 연 틈): 받지 못한 매칭 엣지가 들어오면 원격 합치기(`dedupRemoteServers` — 같은 물리 키면 법인이 있는 쪽으로 바꿔 넣는다)가
    //   이미 받은 **법인 없는** 같은 서버(vCenter · 대역으로 다른 법인에 귀속돼 있던 것)를 그 엣지 판으로 바꿔 넣어 **그 다른 법인**의 연결 · 미배치도 바뀐다 —
    //   `corps` 만으로는 그 법인이 공백 없이 단정했다. 그런 서버의 합치기 키(`floating`)를 싣고, 전산실 조회는 그 법인 서버 가운데 하나라도 그 키면 공백으로 본다
    //   (`gapAppliesTo` 의 셋째 인자 — 어느 법인인지는 서버 법인 해석이 정한다. 여기서 따로 풀지 않는다). 법인 없는 받은 서버가 없으면(모든 엣지가 매칭 · 이름 맞춤 · 엣지 태그) 그대로.
    // 23회차 R23S-1(재현 · 22회차 수정이 만든 것): 열쇠를 합치기 **전** 사본마다 모아, 같은 서버를 법인 있는 사본과 법인 없는 사본이 함께 올리면(같은 엣지를 수집 서버
    //   두 항목이 끌어오는 'nj' · 'NJ' 꼴 — 합치기가 있는 까닭) 합치기가 이미 법인 있는 사본을 남겨 받지 못한 엣지가 무엇을 올려도 답이 바뀌지 않는 법인까지 '못 읽음' 으로 묶었다.
    //   합치기는 **남은 사본에 법인이 없을 때만** 바꿔 넣는다(`dedupRemoteServers`) — 목록을 만드는 바로 그 해석 · 합치기(`remoteServersResolved` — 매칭 → 엣지 태그 → 이름 맞춤 → 합치기)의
    //   결과에서 법인이 빈 **남은 사본**의 열쇠만 싣는다(판정을 따로 흉내 내지 않는다 — 판정 코어는 하나). 받지 못한 엣지는 아직 표에 없어 합치기 순서에 끼지 못한다(들어오면 끝에 붙는다).
    const edgeGap = (code, gw, list, field) => {
      if (!manualRead) { manualRead = true; try { ({ manual } = collectorDcMaps()); } catch { manual = null; } }
      const corps = new Set(); let anyCorp = !manual;
      for (const c of list) { const k = manual?.get(String(c.id)); if (k) corps.add(String(k)); else anyCorp = true; }
      let floating = null;
      if (!anyCorp) {
        try {
          if (resolved === undefined) resolved = Array.isArray(src?.resolvedRemote) ? src.resolvedRemote : remoteServersResolved();
          for (const s of resolved) {
            if (String(s.datacenterId || '')) continue;
            const key = remoteDedupKey(s);
            if (key) (floating ||= new Set()).add(key);
          }
        } catch { anyCorp = true; }   // 받은 목록을 못 훑으면 어느 법인이 바뀔지 모른다 — 전 법인
      }
      return { code, what: gw, material: true, corps: anyCorp ? null : [...corps], [field]: list.map((c) => String(c.name || c.id || '')).filter(Boolean), ...(floating && !anyCorp ? { floating } : {}) };
    };
    if (pend === null) out.push({ code: 'remotePending', what, material: true, corps: null, edges: [] });
    else {
      if (pend.length) out.push(edgeGap('remotePending', what, pend, 'edges'));
      if (cut.length) out.push(edgeGap('remotePartial', cutWhat, cut, 'cutEdges'));
    }
  }
  if (bad(scanRangesLoadError)) out.push({ code: 'scanRanges', what: 'iDRAC 스캔 대역', material: false });
  if (bad(datacentersLoadError)) out.push({ code: 'datacenters', what: '법인 목록 · vCenter 할당', material: false });
  if (bad(() => store.beforeFirstCollection())) out.push({ code: 'vcenterPending', what: 'vCenter 첫 수집(아직 끝나지 않음)', material: false });
  return out;
}
/**
 * 그 법인의 서버 목록에 닿는 공백인가 — `corps` 가 없으면(법인을 모름) 모든 법인(21회차 R21S-1). 전산실 조회의 연결 · 미배치가 쓴다(기록 관리는 법인을 가리지 않는다).
 * `floating`(22회차 R22S-1 — 받지 못한 엣지가 들어오면 합치기가 다른 법인 판으로 바꿔 넣을 수 있는 받은 서버의 키)이 있으면 그 법인 서버(`servers` — 원격 서버만 본다)
 *   가운데 하나라도 그 키일 때도 닿는다. `servers` 를 주지 않으면 닿는 것으로 본다(모르면 못 읽음 — 단정하지 않는다).
 * @param {object} g 공백 · @param {string} corpId · @param {object[]} [servers] 그 법인 서버(등록부 항목 — `remote` · 합치기 키 칸)
 */
export function gapAppliesTo(g, corpId, servers) {
  if (!Array.isArray(g?.corps) || g.corps.includes(String(corpId))) return true;
  if (!(g.floating instanceof Set) || !g.floating.size) return false;
  // 23회차 R23L-1: 전산실 조회는 그 법인 원격 서버의 키 집합을 한 번만 만들어(`remoteKeysOf` — 필요할 때 · 함수로 넘긴다) 공백마다 다시 내지 않는다
  const keys = typeof servers === 'function' ? servers() : servers;
  if (keys instanceof Set) {
    const [few, many] = g.floating.size <= keys.size ? [g.floating, keys] : [keys, g.floating];
    for (const k of few) if (many.has(k)) return true;
    return false;
  }
  if (!Array.isArray(keys)) return true;
  return keys.some((s) => s?.remote && g.floating.has(remoteDedupKey(s)));
}
/** 서버 목록 가운데 원격 서버의 합치기 키(`remoteDedupKey`) 집합 — `gapAppliesTo` 의 셋째 인자로(23회차 R23L-1). */
export function remoteKeysOf(servers) {
  const out = new Set();
  for (const s of servers || []) { if (!s?.remote) continue; const k = remoteDedupKey(s); if (k) out.add(k); }
  return out;
}
/**
 * 기록 관리용 — 가림 재료의 '지금 값' 을 바꾸는 재료만(`fleetSourceGaps` 의 material). 없으면 null.
 * 22회차 R22S-2(재현 · 21회차부터): 첫 공백 하나만 돌려줘, 등록부와 엣지 목록을 함께 못 읽으면 503 사유에서 엣지 쪽 재료 · 받지 못한 수집 서버 이름이 빠졌다 —
 *   material 공백을 모두 합친다(`what` 은 ' · ' 로 잇고 `edges` 는 합친다 · `code` 는 첫 공백).
 */
export function materialGapOf(gaps) {
  const all = (gaps || []).filter((g) => g?.material);
  if (all.length <= 1) return all[0] || null;
  const edges = [...new Set(all.flatMap((g) => (Array.isArray(g.edges) ? g.edges : [])))];
  const cutEdges = [...new Set(all.flatMap((g) => (Array.isArray(g.cutEdges) ? g.cutEdges : [])))];   // 33회차 R33L-1 — 일부만 받은 수집 서버
  return { ...all[0], what: all.map((g) => g.what).join(' · '), edges, cutEdges, corps: null };
}
/** 기록 관리가 '지금 값' 을 가를 수 없을 때(차례 안 판정) — 라우트가 503 `registryUnreadable` 로 바꾼다. */
export class MaterialGap extends Error {
  constructor(gap) { super(`${gap?.what || '서버 목록 재료'} 을(를) 다 읽지 못했습니다`); this.name = 'MaterialGap'; this.gap = gap || null; }
}

/**
 * 가림 재료(주소 · 태그) — 등록부 **전체**에서 모은다(범위로 자르지 않는다 — 2회차 점검 1: 원장은 법인 단위로 보이는데 재료를 조회자 범위 안 서버로만 만들면,
 *   같은 법인의 다른 vCenter 서버 · 귀속 없는 베어메탈의 관리 주소가 든 표시 이름이 범위 계정에게만 원문으로 나갔다).
 * `invTags` = 인벤토리에서만 읽힌 태그도 넣는다(2회차 반증 B-1 — 인벤토리 조회는 메모리 캐시 한 번이다 · `invCache.getInventory`).
 * 돌려주는 값은 정리한(`cleanTag`) 글이다.
 */
// 주소 몸에 글자 · 숫자가 있는가(14회차 M14-2) — `hostVariants` 의 몸 떼기(스킴 · 경로 · 포트 · 대괄호)와 같은 뜻을 선형으로(엣지 입력 — 앵커 없는 `/\/.*$/` 는 줄바꿈이 끼면 되짚는다)
//   15회차 M15-1: 글자 · 숫자가 있어도 자리표시 값('N/A' · 'none' · 'unknown' · '0' · 'TBD' · '443' · 'https://x' · 'null')은 주소가 아니다 — id 규칙에 넘긴다.
//   16회차 M16-1(재현 — 15회차 수정이 만든 것): 15회차 판은 **서비스 태그** 판정(`isPlaceholderTag` — 영숫자 4자 미만 · 연속 숫자 · 알려진 낱말)을 그대로 써
//   'bmc' · 'r01' · 'db1' · 'kvm' · 'kr1' 같은 짧은 정상 관리 주소를 재료에서 뺐다(id 에 점 · 콜론이 없으면 아주 빠져 그 주소가 든 이름이 조회 계정에 원문 · 기록 관리가
//   지울 후보로 권함). 주소의 자리표시는 **좁게**(`addrPlaceholder`): 알려진 자리표시 낱말 · 숫자 · 점뿐(포트 · '0' — 17회차 M17-1: 몸 글자로) · 한 글자 반복('x' · '-' · 'n/a:443' 의 몸 'n')만.
//   그 밖의 이름(한 글자 반복이 아닌 영숫자 2자 이상)은 주소다(가림 바늘 최소 3자 — `HOST_NEEDLE.min`). 대괄호 없는 IPv6('2345::1')의 마지막 마디를 포트로 떼지 않는다(그 전부터 — 판정만 틀렸다).
const ADDR_KNOWN = new Set([...KNOWN_COMMON_TAGS, 'null', 'nil', 'none', 'n/a', 'na', 'tbd', 'tba', 'undefined', 'unknown'].map((x) => x.toLowerCase()));
const ADDR_KNOWN_ALNUM = new Set([...ADDR_KNOWN].map((x) => x.replace(/[^a-z0-9]/g, '')).filter(Boolean));
function addrPlaceholder(b) {
  const low = b.toLowerCase();
  if (ADDR_KNOWN.has(low)) return true;
  const a = low.replace(/[^a-z0-9]/g, '');
  if (!a) return true;
  if (ADDR_KNOWN_ALNUM.has(a)) return true;                   // 'N/A' · 'Not_Specified' · 'n.a.'
  // 57회차 R57L-2(L 재현 · 56회차 고침 ①이 드러냄): 공백도 마디 구분자 — 마디가 **전부** 자리표시면 자리표시('1 2' · '10 20' · 'unknown 0' — 엣지 host 의 공백 ·
  //   눈이 허용 목록 밖 글자를 공백으로 바꾼 등록 '10ก20'). 56회차가 바늘을 안 가린 낱말 구간 통째로 찾게 되자 그 바늘이 숫자 든 글에서 처음 맞아 '랙 1 2' ·
  //   'PDU 10 20 A' 가 조회 계정 3종에 '(주소 가림)' 이었다(18회차 M18-1 · 15회차 M15-1 이 막은 과잉 가림의 공백 꼴). 'idrac-ab.   .example' 처럼 이름 마디가 있으면 그대로 주소.
  if (/\s/.test(b)) return b.split(/\s+/).every((x) => !x || addrPlaceholder(x));
  // 숫자뿐 — 포트 · '0' · '-1' · '100234'(inet_aton 이 정수 IP 로 읽는 꼴 — 이름이 아니다 · 자산 번호와 겹친다) · '1.2.3'(펌웨어 판 꼴 — 점 넷 IP 는 위 isIP 와
  //   라우트의 IPv4 판정이 따로 가린다). **몸 글자로** 본다(17회차 M17-1 — 재현 · 16회차 수정이 만든 것: 영숫자만 남긴 값으로 보아 '10-20-30-40' · '192_168_1_10' 같은
  //   구분자 숫자 관리 이름까지 자리표시가 됐다 — 재료에서 빠져 조회 계정에 원문 · 기록 관리가 지울 후보로 권함 · 시리얼 칸 검사 통과). '-' · '_' 가 든 숫자 이름은 주소다.
  if (/^-?[0-9.]+$/.test(low)) return true;
  // 구분자 숫자 이름은 **마디가 셋 이상**일 때만 주소(18회차 M18-1 — '1-2' · '12-3' · '10-20' 이 바늘이 되어 '랙 1-2' 같은 흔한 글을 가리고 그 값을 시리얼로 못 썼다 ·
  //   '10-20-30-40' · '192_168_1_10' · '010-020-030' 은 그대로 주소). 숫자 마디와 '-' · '_' 만인 몸에만 — 글자가 섞이면 위 규칙 밖.
  if (/^[0-9]+(?:[-_][0-9]+)?$/.test(low)) return true;
  return /^(.)\1*$/.test(a);                                // 한 글자 반복 — 'x' · 'xxx' · '000'(길이는 HOST_MAX_LEN 으로 이미 잘렸다)
}
/** 입력한 몸 — URL 이 호스트로 읽는 자리를 글자는 바꾸지 않고 자른 꼴(스킴 · 스킴 뒤 '/' · '\' · 사용자 정보 · 경로 · '?' · '#' · 포트 · 대괄호 · 끝 점을 뗀다). */
let _typedBodyCalls = 0;   // 시험 전용 셈(41회차 R41L-1 — 값 하나에 한 번만 도는지)
export const _typedBodyCallsForTest = () => _typedBodyCalls;
function typedBody(h) {
  _typedBodyCalls += 1;
  let b = h;
  const sch = /^[a-z][a-z0-9+.-]*:\/\//i.exec(b); if (sch) b = b.slice(sch[0].length);
  // 자리는 URL 과 같게(40회차 — 스킴 뒤 '/' 가 더 붙은 'https:///idrac-l1…' 를 빈 몸으로 읽어 R40S-1 이 고친 꼴이 다시 재료에서 빠졌다 · 가림 행렬이 잡음) — 선형
  let i = 0; while (i < b.length && (b[i] === '/' || b[i] === '\\')) i += 1;
  let e = i; while (e < b.length && b[e] !== '/' && b[e] !== '\\' && b[e] !== '?' && b[e] !== '#') e += 1;
  b = b.slice(i, e);
  const at = b.lastIndexOf('@'); if (at >= 0) b = b.slice(at + 1);
  // 퍼센트 꼴은 푼 글자로(URL 도 호스트를 풀어 읽는다 — 'https://%E2%80%94' 는 '—' · 메인이 40회차 수정 뒤 찾은 같은 갈래) · 풀 수 없으면 그대로
  if (b.includes('%')) { try { b = decodeURIComponent(b); } catch { /* 그대로 */ } }
  if (b.startsWith('[')) { const k = b.indexOf(']'); return k > 0 ? b.slice(1, k) : b.slice(1); }
  if (isIP(b)) return b;                                       // 대괄호 없는 IPv6 — 마지막 마디는 포트가 아니다
  // 끝 점(DNS 절대 이름)도 뗀다 — `hostVariants` 가 뗀 꼴을 바늘로 쓰므로 자리표시 판정도 같은 몸으로(38회차 R38S-1: '1-2.' 이 '1-2' 와 달리 주소로 읽혀 '1-2' 바늘이 생기지 않게) · 빈 포트(':')도
  return trimTrailingDots(b.replace(/:\d*$/, ''));
}
function HOST_BODY_HAS_ADDR(h) {
  // 입력한 몸에 글자 · 숫자가 없으면 주소가 아니다(14회차 M14-2) — URL 이름이 글자를 만들어도(40회차 R40L-1 — 재현 · 39회차 수정이 만든 것:
  //   '—' · '・' · '※' · '℡' 같은 기호뿐인 등록을 URL 이 'xn--8ug' · 'tel' 로 읽어 주소로 판정 — 서버 id 의 FQDN 이 재료에서 빠져 조회 계정에 원문 · 시리얼 칸 검사 통과)
  //   입력한 몸은 **한 번만** 자른다(41회차 R41L-1 — 재현 · 40회차 수정이 만든 것: 평문 값마다 두 번 잘라 기록 관리의 동기 덩어리가 39회차 판보다 약 1.4배였다).
  const tb = typedBody(h);
  if (!/[\p{L}\p{N}]/u.test(tb)) return false;
  // URL 이 실제로 읽는 이름이 있으면 그것이 몸이다 — `hostVariants` 가 그 꼴을 바늘로 쓰므로 자리표시 판정도 같은 몸으로(39회차 R39S-1: '1-2。' 가 '1-2' 바늘을 만들지 않게 · 38회차 '1-2.' 와 같은 결정)
  const u = urlHostStem(h);
  if (u && !/[\p{L}\p{N}]/u.test(u)) return false;
  const b = u || tb;
  if (isIP(b) || NON_ASCII.test(b)) return true;   // 비 ASCII 값은 자리표시로 보지 않는다(`usableTag` 와 같은 예외)
  return !addrPlaceholder(b);
}
const URL_TAB_NL = /[\t\n\r]/g;   // WHATWG URL 이 입력에서 지우는 글자(ASCII 탭 · 줄바꿈) — 52회차
/** 서버 하나의 주소 재료 중 첫 값(정리한 host · 없으면 id 꼴 · 없으면 '') — 시험 전용. */
export const _hostOfServerForTest = (s) => hostsOfServer(s)[0] || '';
/**
 * 서버 하나의 주소 재료 전부 — host 갈래(`hostFormsOf` — 정리한 host · 눈이 바꾼 host 의 URL 이름)가 비면 id 갈래.
 * 정리한 host 가 비면(공백 · 보이지 않는 글자뿐) id 규칙으로 넘어간다(13회차 M13-4 — 고장 · 악성 엣지가 host ' ' 로 올리면 id 의 FQDN 이 재료에서 빠졌다)
 *   스킴 · 경로 · 포트 · 대괄호를 뗀 주소 몸에 글자 · 숫자가 없어도('https://' · '-' · ':443' · '[]') 주소가 아니다 — id 규칙으로(14회차 M14-2: 13회차 수정은
 *   빈 값만 다뤄 그 값이 그대로 가림 바늘이 되고 id 의 FQDN 이 빠졌다). 몸은 `auth/addressMask.js hostVariants` 와 같은 규칙으로 뗀다.
 * host 없이 올라온 원격 서버는 id 가 관리 주소일 수 있다(2회차 점검 6) — 주소처럼 보이는 id(점 · 콜론이 든 것)만 넣는다.
 *   서비스 태그 같은 id 까지 '주소' 로 넣으면 시리얼을 볼 수 있는 계정에게도 그 태그가 가려진다(3회차 점검 5).
 *   56회차 R56L-2(L 재현 · 6회차 id 갈래부터): id 갈래에도 host 갈래와 같은 관문(`HOST_BODY_HAS_ADDR`) — host 가 비었거나 자리표시('N/A')인 엣지 서버의 id
 *   '1-2:443' · 'none.' · 'unknown:0' 이 관문 없이 재료가 되어 변형 '1-2' · 'none' · 'unknown' 이 바늘로(공개 이름 가림 · 전체 범위 관리자의 시리얼 '1-2' 400 — 18회차 M18-1 · 15/16회차 M15-1 과 같은 증상).
 * 57회차 R57L-1(L 재현 · 56회차 고침 ②가 만듦): host 갈래는 **host 글자별로 기억**한다(`formsMemo` — 랙 전용 · 상한을 넘으면 비운다) — 56회차 판은 랙 요청의 흡수 ·
 *   범위 관리자 시리얼 칸 쓰기마다 눈이 바꾼 host 의 URL 이름을 다시 읽고 변형을 한 벌 더 만들었고, 원문 열쇠가 공용 기억(`urlHostStem` 상한 10만)을 털어
 *   눈이 바꾼 host 6만 대에서 흡수가 1.7~2.7배 · 시리얼 칸 검사가 3~4배였다. 값은 host 글자로만 정해진다(눈 · 관문은 코드 상수).
 */
function hostsOfServer(s) {
  let m = null;
  if (typeof s.host === 'string' && s.host) {
    m = formsMemo.get(s.host);
    if (m === undefined) { m = hostFormsOf(s.host); formsMemo.set(s.host, m, memoWeigh(s.host, m.f)); }
    if (m.ok) return m.f;   // 정리한 host 가 관문을 지났다 — id 갈래는 보지 않는다(예전 그대로)
  }
  const idh = s.id != null && /[.:]/.test(String(s.id)) ? cleanTag(String(s.id)) : '';
  if (!idh || !HOST_BODY_HAS_ADDR(idh)) return m ? m.f : NO_FORMS;
  // 58회차 R58S-1(S 재현 · 57회차 고침 ③이 만듦): 정리한 host 가 관문에서 떨어지고 URL 이름만 남아도 id 갈래 값을 먼저 — 56회차 판의 `[id, URL 이름]` 그대로.
  //   57회차 판은 URL 이름('https://ไทย' → 'xn--o3cw4h')만 주어 FQDN id('idrac-th.corp.example' — CSV 가져오기의 이름)가 재료에서 빠졌다(조회 계정 원문 · 시리얼 칸 통과).
  if (!m || !m.f.length) return [idh];
  const vs = hostVariants(idh);
  const extra = m.f.filter((c) => !vs.includes(c));
  return extra.length ? [idh, ...extra] : [idh];
}
const NO_FORMS = Object.freeze([]);
/**
 * 두 세대 기억(58회차 R58L-1 — L 재현 · 57회차 고침 ① ③이 만듦): 57회차 판은 개수 상한(2^18)만 두어 엣지가 push 마다 다른 host 를 올리면 **지금 함대에 없는 host** 까지
 *   상한만큼 쥐었다(태국 250자 host 회전 홍수에서 상주 힙 3.6~5.4배 · 엣지가 목록을 비워도 남음). 이제 지금 세대 · 지난 세대 둘 — 그 기억을 쓰는 한 바퀴의 시작(`turn`)이
 *   지금 세대를 지난 세대로 돌리고, 지난 세대에서 찾은 값은 지금 세대로 옮긴다 — 두 바퀴 동안 쓰지 않은 열쇠는 버려진다. 바퀴는 기억마다 그 값을 전부 훑는 일이다:
 *   host 갈래(`formsMemo`)는 함대 재료 한 바퀴(흡수 · 지금 값 집합 — `memoTurn`) · 랙 판 변형(`rackMemo`)은 세대 색인 빌드(`buildIndex` — 기록 값 전부).
 *   (랙 판 변형을 흡수마다 돌리면 색인을 다시 만들지 않는 요청 두 번에 기억이 비어 다음 색인 빌드가 처음부터 계산했다 — 메인 측정 · 퓨니코드 6만 1.0~1.2초.)
 *   한 세대는 칸 수 · 바이트(무게 — 60회차 · 아래) 상한까지만 담는다 — 넘치면 그 바퀴의 나머지는 계산만 하고 담지 않는다(상주는 두 세대 상한 · 긴 host 도 바이트로 막힌다).
 *   (넘칠 때 그 자리에서 돌리면 한 바퀴가 상한보다 큰 기록 집합에서 다음 바퀴가 앞쪽을 모두 놓쳐 매번 처음부터 계산했다 — 담지 않으면 앞쪽 상한만큼은 계속 맞는다.)
 *   지난 세대에서 찾아 옮긴 값은 지난 세대에서 지운다(지난 세대에는 이번 바퀴가 아직 쓰지 않은 값만 남는다). 값은 열쇠 글자로만 정해진다(눈 · 관문은 코드 상수).
 */
function twoGenMemo(max) {
  let cur = new Map(); let prev = new Map(); let bytes = 0;
  const put = (k, e) => {   // e = { v, w, k } — 값 · 그 무게(만들 때 한 번 잰다 · 옮길 때 다시 재지 않는다) · 처음 열쇠 객체
    if (cur.size >= max.n || bytes + e.w > max.bytes) return;
    cur.set(k, e); bytes += e.w;
  };
  return {
    get(k) {
      const e = cur.get(k);
      if (e !== undefined) return e.v;
      const p = prev.get(k);
      if (p === undefined) return undefined;
      // 61회차 R61L-1(L 재현 · 58회차부터 두 벌 · 60회차 바이트 무게에서 계약이 깨짐): 옮길 때 **처음 열쇠 객체**로 다시 넣는다 — 부른 쪽 열쇠(같은 글 · 다른 객체 —
      //   중앙 등록부 `loadRegistry` 는 부를 때마다 structuredClone · 엣지는 push 마다 JSON.parse)로 넣으면 Map 열쇠만 새 객체가 되고 값 목록은 처음 열쇠를 가리켜
      //   같은 host 글을 두 벌 쥐는데 무게(`memoWeigh` · `ownList` — 값이 열쇠와 같으면 세지 않는다)는 한 벌만 셌다(실제 힙 ÷ 무게 1.2~1.8 — 등록부 5천 대 · 2,048자).
      prev.delete(k); put(p.k, p);
      return p.v;
    },
    set(k, v, w) { put(k, { v, w, k }); },
    turn() { prev = cur; cur = new Map(); bytes = 0; },
    clear() { prev = new Map(); cur = new Map(); bytes = 0; },
    sizes() { return { cur: cur.size, prev: prev.size, bytes }; },
  };
}
/**
 * 60회차 R60L-1 · R60L-2(L 재현 · 59회차 고침 ④가 드러냄 — 57회차부터): 무게는 **힙 바이트**로 잰다 — 59회차 판은 글자 수만 세어
 *   ① 값 문자열이 다듬기(`trim`) 조각이라 눈 꼴 원문(두 바이트 · 256자)을 붙잡았고(칸 하나 570B 를 50 으로 셈 — 돌림 홍수 상주 916MB · 58회차 187 · 57회차 184)
 *   ② 두 바이트 글자(태국 글자 — 한 글자 2B)와 칸 머리(Map 칸 · 값 객체 · 배열)를 세지 않아 상한 2^27 '글자' 가 실제로는 약 2.7배 바이트였고
 *   ③ 랙 판 변형 기억은 무거운 기록 값(칸당 약 800자)을 16만 9천 칸에서 멈춰 '기록 한 바퀴 25만 값을 담는다'(59회차 주석 · 시험 이름)가 거짓이었다(시험은 칸 수만 셌다).
 * 이제 ㉠ 기억에 넣는 값 문자열은 열쇠 그 자체 · **평탄한 새 문자열**(`flatStr` — 원문을 붙잡지 않는다) · (랙 판 변형만) 열쇠나 같은 칸 값을 가리키는 조각이고 ㉡ 무게는 문자열마다 머리 + 글자 폭(한 바이트 · 두 바이트) +
 *   칸 머리(`MEMO_ENTRY_BYTES` — 실측) ㉢ 상한은 기억마다 바이트로(`MEMO_GEN_DEFAULT` — 산수는 시험 rackR60fix1221 이 실제 함수로 잰다 · 무게가 실제 힙보다 작지 않은지도 잰다).
 * 열쇠는 함대 · 기록이 쥔 글 그대로다(엣지 정제 `remoteStr` · 기록 `db.js ownStr` 은 평탄 · 지금 눈 꼴은 `currentEyeHost` 가 평탄하게 · 함대 host 갈래 값은 이 기억이 평탄하게) —
 *   무게는 열쇠 바이트도 센다(함대 · 기록이 함께 쥐는 동안은 겹쳐 센다 — 상한 쪽으로 틀린다). 기억이 쥐는 열쇠는 처음 열쇠 객체 한 벌이다 — 지난 세대에서 옮길 때도
 *   그 객체로 넣는다(61회차 R61L-1 — 60회차 판은 부른 쪽 새 객체로 바꿔 끼워 두 벌을 쥐고 한 벌만 셌다 · 새 객체 둘째 바퀴는 시험 rackR61fix1221 이 잰다).
 */
const TWO_BYTE = /[^\x00-\xff]/;   // 한 글자라도 Latin-1 밖이면 V8 은 두 바이트로 둔다(평탄화한 문자열은 글자대로 — 60회차 실측)
/** 문자열 하나의 힙 바이트(평탄한 연속 문자열 — 머리 · 여유 24 + 글자 폭 · 8 바이트 맞춤). 13자 미만은 평탄화하지 않으므로(V8 이 복사한다) 두 바이트로 센다. */
export function strBytes(s) { return 24 + ((s.length * (s.length < 13 || TWO_BYTE.test(s) ? 2 : 1) + 7) & ~7); }
// 칸 하나의 머리 — Map 칸(늘어날 때 두 배 · 지운 자리 포함) · { v, w } · 값 객체 · 얼린 배열 머리(값 문자열 칸은 8B 씩 따로). 실측은 시험이 한다(무게 ≥ 실제 힙).
const MEMO_ENTRY_BYTES = 256;
/** 기억 칸의 무게 — 열쇠 + 값 문자열(열쇠와 같은 객체면 세지 않는다) + 칸 머리. */
function memoWeigh(k, list) {
  let w = strBytes(k) + MEMO_ENTRY_BYTES + 8 * list.length;
  for (const x of list) if (x !== k) w += strBytes(x);
  return w;
}
/** host 갈래 값 문자열 — 열쇠와 같으면 열쇠 객체를, 아니면 평탄한 새 문자열을(다듬기 조각이 눈 꼴 원문을 붙잡지 않게 · 60회차 R60L-1).
 *   이 값은 다른 곳(랙 판 변형 기억 · 시리얼 칸 검사)의 열쇠가 되므로 조각으로 두지 않는다 — 조각 열쇠는 그 기억이 세지 않는 원문(host)을 붙잡는다. */
const ownOf = (k) => (x) => (x === k ? k : flatStr(x));
// 조각 문자열 하나의 바이트(V8 SlicedString — 머리 · 부모 · 시작 32 + 여유 8). 13자 미만은 V8 이 조각을 만들지 않고 복사한다(`util/capStr.js`).
const SLICE_BYTES = 40; const SLICED_MIN = 13;
/**
 * 랙 판 변형 값 목록(60회차 R60L-1) — 열쇠와 같으면 열쇠 객체 · 열쇠나 앞서 담은 값의 **부분 문자열이면 그것을 가리키는 조각**(스킴 · 경로 · 포트 · 끝 점을 뗀 몸 —
 *   'https://idrac-1.관리.example' 의 'idrac-1.관리.example' · 소문자 꼴의 몸 — 부모는 이 칸이 이미 쥔다) · 아니면 평탄한 새 문자열(사람 꼴 · URL 이름 · 눈 꼴 — 다듬기 조각이
 *   기억이 세지 않는 원문을 붙잡지 않게). 무게(바이트)를 함께 돌려준다 — 조각은 머리만, 나머지는 `strBytes`.
 *   (전부 평탄화하면 스킴이 붙은 등록 꼴마다 몸을 한 벌 더 복사했다 — 255자 한글 IDN 칸 1.6KB · 조각이면 약 1.1KB.)
 */
function ownList(k, list) {
  const held = [k];
  let w = strBytes(k) + MEMO_ENTRY_BYTES + 8 * list.length;
  // `map` — 배열 칸이 값 수와 같다(빈 배열에 `push` 하면 V8 이 17칸을 잡고 얼려도 줄지 않는다 — 칸당 약 130B 더 · 60회차 실측)
  const out = list.map((x) => {
    if (x === k) return k;
    if (x.length >= SLICED_MIN) for (const p of held) { const i = p.indexOf(x); if (i >= 0) { w += SLICE_BYTES; return p.slice(i, i + x.length); } }
    const y = flatStr(x); held.push(y); w += strBytes(y);
    return y;
  });
  return { out, w };
}
// 한 세대의 상한(기억마다) — 칸 수 · 바이트. **상주 상한은 두 세대 × 두 기억 = 336MiB**(무게 기준 — 실제 힙은 무게 이하 · 시험 rackR60fix1221 · 새 객체 둘째 바퀴는 rackR61fix1221 이 잰다).
//   실제 상주는 지난 두 바퀴에 쓴 값까지다(평문 주소 함대는 칸당 약 300B · 랙 판 변형은 사람 꼴이 있는 host 만 담는다).
//   담는 기준(60회차 R60L-2 — 산수는 시험이 실제 함수로 잰다): 한 세대가 함대 6만 대 × 기준 꼴의 가장 무거운 칸을 담는다 — 기준 꼴은 엣지 상한(256자) 안의
//   소문자 등록 IDN(59회차 L 측정 꼴 넷 · 돌림 홍수 꼴 · 같은 글자를 이어 붙인 255자 태국/한글 이름 · 사용자 · 포트 — host 갈래 칸 최대 약 1.4KB · 랙 판 변형 약 1.2KB).
//   그보다 무거운 칸은 앞쪽 상한만큼만 담고 나머지는 매번 계산한다(60회차 타협 — 바이트는 상한을 넘지 않는다): 무작위 글자 · 섞인 문자 체계 IDN(퓨니코드가 길어진다 —
//   host 갈래 최대 약 1.9KB) · 대문자 · 사용자 · 포트 · 끝 점이 한꺼번에 붙은 IDN(소문자 꼴이 한 벌 더 — 랙 판 변형 최대 약 2.7KB) · 관리자 등록부의 긴 host(2,048자 — 경로) ·
//   기록 한 바퀴(25만 값)가 모두 무거운 IDN 일 때(59회차 '기록 한 바퀴를 담는다' 는 칸 수만 본 거짓이었다 — 60회차 정정).
const MEMO_GEN_DEFAULT = Object.freeze({
  forms: Object.freeze({ n: 1 << 18, bytes: 88 * 1024 * 1024 }),
  rack: Object.freeze({ n: 1 << 18, bytes: 80 * 1024 * 1024 }),
});
const MEMO_GEN_MAX = { forms: { ...MEMO_GEN_DEFAULT.forms }, rack: { ...MEMO_GEN_DEFAULT.rack } };
const formsMemo = twoGenMemo(MEMO_GEN_MAX.forms);
/** 함대 재료 한 바퀴의 시작 — host 갈래 기억을 한 세대 돌린다(랙 판 변형 기억은 세대 색인 빌드가 돌린다). */
function memoTurn() { formsMemo.turn(); }
const maxCopy = () => ({ forms: { ...MEMO_GEN_MAX.forms }, rack: { ...MEMO_GEN_MAX.rack } });
export const _formsMemoForTest = () => ({ forms: formsMemo.sizes(), rack: rackMemo.sizes(), max: maxCopy(), defaults: { forms: { ...MEMO_GEN_DEFAULT.forms }, rack: { ...MEMO_GEN_DEFAULT.rack } } });
/** 시험용 — 두 기억의 한 세대 상한(칸 수 · 바이트)을 바꾸고 비운다. 인자 없이 부르면 기본값으로. 바이트를 주지 않으면 기억마다 기본 바이트. */
export const _setFormsMemoMaxForTest = (n, bytes) => {
  for (const m of ['forms', 'rack']) { MEMO_GEN_MAX[m].n = n ?? MEMO_GEN_DEFAULT[m].n; MEMO_GEN_MAX[m].bytes = bytes ?? MEMO_GEN_DEFAULT[m].bytes; }
  formsMemo.clear(); rackMemo.clear();
};
export const _memoTurnForTest = () => { memoTurn(); rackMemo.turn(); };
export const _memoWeighForTest = (k, list) => memoWeigh(k, list);
/**
 * host 갈래 — 정리한 host(관문을 지나면)와, 눈이 host 의 글자를 바꿨으면 **URL 이 실제로 읽는 이름**(`urlHostStem` — 퓨니코드 · 이체 마침표를 읽은 꼴 · 관문을 지나면).
 * 52회차: URL 은 탭 · 줄바꿈(U+0009 · 000A · 000D)을 어디서나 지우고 읽는다(WHATWG URL — 수집이 붙는 이름) — 눈(`seenText`)은 그 글자를 정리와 같이 공백으로 보므로
 *   주소 재료는 URL 처럼 먼저 지운다(R40 무작위 대조가 잡음: 'b_c。ＡＢ<탭>｡example' 이 'b_c。AB ｡example' 로 남아 수집 이름 'b_c.ab.example' 이 변형에서 빠졌다).
 * 56회차 R56S-2(S 재현 · 51회차 허용 목록부터): 허용 목록 밖 문자 체계(태국 · 아랍 · 히브리 …)가 든 host 는 눈이 그 글자를 공백으로 바꿔 'https://idrac-ab.   .example' 이 되고,
 *   공백 든 글은 URL 로 읽히지 않아 변형(`hostVariants`)에서 수집이 실제로 붙는 이름 'idrac-ab.xn--o3cw4h.example' 이 빠졌다(50회차 판은 가렸다). 원문 host 로 읽어 함께 넣는다.
 * 57회차: URL 이름은 정리한 host 가 관문에서 떨어져도 넣는다(R57L-2 관문이 눈 꼴 '10 20' 을 자리표시로 보아도 수집이 붙는 이름 'xn--1020-6do' 는 주소다) —
 *   그때 주소 꼴 id 가 있으면 `hostsOfServer` 가 id 갈래 값을 앞에 둔다(58회차 R58S-1 — 56회차 판 `[id, URL 이름]`) · host 갈래가 비면 id 갈래로.
 */
function hostFormsOf(host) {
  const base = hostFormsOne(host);
  // 65회차 R65S-1(S 관찰 · 메인 재현 — iDRAC 등록부가 생긴 때부터): 옛 판 등록부가 대문자 · 역빗금 · 다른 스킴 앞에 'https://' 를 한 번 더 붙여 저장한 값
  //   ('https://HTTPS://idrac-01.example' — URL 이 읽는 이름 'https')은 사람이 적은 이름('idrac-01.example')이 재료에서 빠져 운영자 화면에 원문으로 나갔다.
  //   등록부의 주소 꼴(`canonIdracHost` 하나)로 읽은 이름을 **더한다** — 수집이 실제로 붙는 이름('https')은 그대로 둔다(40회차 불변식 '수집이 붙는 이름은 가림 변형에 있다' —
  //   관리자가 다시 저장하면 바른 꼴이 되어 사라진다). 스킴이 겹치지 않은 값(정상 저장값 · 엣지 원문 — 거의 전부)은 예전 그대로.
  //   등록부 상한(`HOST_MAX_LEN`)을 넘는 값은 정규식 앞에서 그대로 둔다(155회차).
  //   66회차 R66S-1: 탭 · 줄바꿈이 낀 스킴('https://HTTPS:<탭>//x')과 숨은 글자 · 전각 · 빠진 콜론으로 흉내 낸 스킴('https://<ZWSP>https://x' · 'https://ｈｔｔｐｓ://x' ·
  //   'https://https//x')도 등록부 함수가 겹침(`nested ≥ 2`)과 안쪽 이름으로 돌려준다 — 여기는 그대로.
  //   67회차 R67S-1(S 재현 · 66회차가 만든 것): 66 판은 권한부 뒤 '//' · ':/' 를 앞부분이 무엇이든 스킴 흉내로 떼어, 옛 · 엣지 저장값의 경로 첫 마디('redfish' · 'console')를
  //   주소로 더하고(공개 낱말 가림) 마지막 꼴만 더해 사람이 적은 이름('https://HTTPS://idrac-kr71…//console' 의 idrac-kr71…)을 잃었다(원문 누출). 등록부 함수는 이제 스킴 낱말 꼴만 떼고,
  //   여기는 **떼는 단계마다 나온 꼴을 모두** 더한다(`idracHostStages` — 글자뿐인 한 마디 이름은 스킴과 꼴이 같아 떼므로 사람이 적은 이름이 중간에 있을 수 있다 · 더하기만).
  const c = host.length <= HOST_MAX_LEN ? canonIdracForm(host) : null;   // 67회차 R67L-1: 꼴만(판정 없이 — 같은 host · nested)
  if (!c || c.nested < 2) return base;
  const f = [...base.f];
  let ok = base.ok;
  for (const st of idracHostStages(host)) {
    const more = hostFormsOne(st);
    for (const v of more.f) if (!f.includes(v)) f.push(v);
    ok = ok || more.ok;
  }
  return Object.freeze({ f: Object.freeze(f.map(ownOf(host))), ok });
}
function hostFormsOne(host) {
  const raw = host.replace(URL_TAB_NL, '');
  const h = cleanTag(raw);
  const ok = !!h && HOST_BODY_HAS_ADDR(h);
  const out = ok ? [h] : [];
  if (h !== raw.trim()) {   // 눈이 바꾼 것이 없으면 `hostVariants(h)` 가 같은 이름을 이미 준다
    const c = cleanTag(urlHostStem(raw));
    // 원문 host 도 관문을 지나야 한다(40회차 R40L-1 — 입력한 몸에 글자 · 숫자가 없는 기호뿐인 등록 '—' 을 URL 이 'xn--8ug' 로 읽어도 주소가 아니다 · id 갈래로)
    if (c && c !== h && HOST_BODY_HAS_ADDR(c) && HOST_BODY_HAS_ADDR(raw) && !(ok && hostVariants(h).includes(c))) out.push(c);
  }
  // 60회차 R60L-1: 값은 열쇠(host) 객체이거나 평탄한 새 문자열 — 눈 꼴(`cleanTag` 의 다듬기 조각)이 눈 꼴 원문을 붙잡지 않게(기억 무게가 실제 힙을 센다)
  return Object.freeze({ f: Object.freeze(out.map(ownOf(host))), ok });   // ok — 정리한 host 가 관문을 지났는가(아니면 `hostsOfServer` 가 id 갈래를 앞에 둔다 · 58회차)
}
/**
 * 랙이 쓰는 주소 변형 — `hostVariants` 에, 사람 꼴 이름(`hostForms(...).human` — 퓨니코드를 푼 유니코드)을 **지금 눈**으로 본 꼴을 더한다(관문을 지나면 · 다르면).
 * 57회차 R57S-1(S 재현 · 그 전부터): 랙 글은 눈을 거쳐 비교하므로 허용 목록 밖 문자 체계의 사람 꼴('idrac-ab.ไทย.example')은 눈 꼴('idrac-ab.   .example')이어야 맞는다 —
 *   'https://root@idrac-zz.ไทย.example' · 'https://idrac-pn.xn--o3cw4h.example' 로 등록하고 사람 꼴로 적으면 그 꼴이 변형에 없어 원문 조각이 나갔다.
 *   색인 · 집계 첫 마디 · 범위 관리자 시리얼 칸 검사가 이 하나를 쓴다. 눈 꼴은 사람 꼴 글자별로 기억한다(퓨니코드 이름만 들어온다).
 */
export function rackVariants(h) {
  const hit = rackMemo.get(h);
  if (hit !== undefined) return hit;
  const { list, human } = hostForms(h);
  if (!human) return list;   // 사람 꼴이 없으면 예전 목록 그대로(기억하지 않는다 — `hostVariants` 와 같은 값 · 같은 비용)
  // 58회차 R58S-2(S 재현 · 57회차 고침 ①이 만듦): 눈이 사람 꼴의 **가장자리**를 지우면(첫 · 끝 마디의 허용 목록 밖 글자 — 'ไทย.corp.example' → '   .corp.example')
  //   다듬은 눈 꼴은 남은 조각('.corp.example' · 'idrac-01.' · 'bmc.')이라 그 도메인의 공개 이름을 모두 가렸다 — 남은 조각은 허용 문자뿐이라 눈에서 공개 이름과 구별되지 않으므로 더하지 않는다.
  //   (60회차 정정 — S 관찰: 58회차 주석의 '그 글에서 눈이 지운 마디는 이미 보이지 않으므로' 는 마디 일부만 지운 꼴('ไทยidrac-01.…')에서 틀린 이유였다 — 남은 글자 'idrac-01' 은 보인다.)
  //   눈이 안쪽만 바꾼 꼴('idrac-ab.   .example')은 그대로 바늘(57회차 R57S-1).
  // 59회차 R59S-1(S 재현 · 58회차 고침 ②가 만듦): 가장자리를 잃었어도 다듬은 꼴에 **안쪽 공백 묶음**이 남으면 바늘로 둔다('ไทย.idrac-ab.ไทย.example' → '.idrac-ab.   .example' ·
  //   'ไทยidrac-01.ไทย.example' → 'idrac-01.   .example') — 58회차 판은 이 꼴까지 빼서 식별 마디가 조회 계정에 원문으로 나갔다(57회차 판은 가렸다).
  //   안쪽 공백 묶음은 눈이 허용 목록 밖 글자를 지운 자리다. 60회차 정정(S 관찰 · 메인 재현): 59회차 주석의 '같은 눈 모양의 IDN 글에만 맞는다(허용 문자 공개 이름과는 겹치지 않는다)' 는 틀렸다 —
  //   점 없는 한 칸 바늘(한 마디 안에서 허용 문자와 섞인 IDN — 사람 꼴 'ไdellไr740' → 'dell r740')은 ASCII 자유 글('Dell R740' · 'DELL R740 (2U)' · 'Row A1')에도 맞아 가린다.
  //   가리는 쪽(보수)으로 틀리고 57회차 판부터 같다(안쪽만 바뀐 꼴 — 그런 등록 꼴은 현실 등록에서 찾지 못했다 · rack.md §60 타협). 유니코드 등록 길과 같은 답이다.
  //   빼는 것은 가장자리를 잃고 안쪽 공백도 없는 조각(허용 문자만 남아 공개 이름과 겹치는 꼴 — R58S-2)뿐이다.
  const v = seenText(human);
  const c = v.trim();
  const e = c && (c === v || INNER_SPACE.test(c)) && c !== human && HOST_BODY_HAS_ADDR(c) ? c : '';
  // 58회차 R58L-2(L 재현 · 57회차 고침 ①이 만듦): 눈이 바꾸는 사람 꼴 자체는 랙 글(늘 눈을 거친다)에서 맞을 수 없는 바늘이다 — 목록에 사람 꼴 몫으로만 들어왔으면 뺀다
  //   (사람 꼴은 `hostForms` 목록의 맨 끝 · 다른 꼴과 같으면 그 자리라 원래 목록의 값이니 둔다). 결과는 host 글자별로 두 세대 기억(색인을 세대마다 다시 만들 때 다시 계산하지 않게).
  // 60회차 R60L-1: 값은 열쇠(h) 객체 · 열쇠(나 앞 값)의 조각 · 평탄한 새 문자열(`ownList` — 눈 꼴 `e` 는 다듬기 조각이라 사람 꼴의 눈 꼴 원문을 붙잡았다).
  const vals = v !== human && list[list.length - 1] === human && list.indexOf(human) === list.length - 1 ? list.slice(0, -1) : list.slice();
  if (e && !vals.includes(e)) vals.push(e);
  const { out, w } = ownList(h, vals);
  Object.freeze(out);
  rackMemo.set(h, out, w);
  return out;
}
const rackMemo = twoGenMemo(MEMO_GEN_MAX.rack);
const INNER_SPACE = /\S\s+\S/;   // 다듬은 꼴의 안쪽 공백 묶음(59회차 — 색인의 `SPACED` 와 같은 판정)
export const _hostsOfServerForTest = (s) => hostsOfServer(s);
/** 서버 하나의 재료를 목록에 더한다(`fleetMaterial` · `fleetMaterialAsync` 공용). */
function addMaterialOf(s, invTags, hosts, tags) {
  for (const h of hostsOfServer(s)) hosts.push(h);
  const reg = tagTextOf(s.serviceTag);   // 태그 글은 연결 쪽(`corpServers`)과 같은 함수로(R24S-1)
  if (reg) { const t = cleanTag(reg); if (t) tags.push(t); }
  if (invTags) {   // 등록부 칸이 있어도 인벤토리 값이 다를 수 있다(손으로 적은 태그 ≠ 장비가 답한 태그) — 둘 다 재료로
    let t = ''; try { t = tagTextOf(invForServer(s)?.system?.serviceTag); } catch { t = ''; }
    if (t && t !== reg) { const c = cleanTag(t); if (c) tags.push(c); }
  }
}
// 시험 전용 셈(41회차 R41L-1) — 재료를 몇 번 · 어느 쪽(한 덩어리 · 조각)으로 모았는가
const _matPasses = { sync: 0, async: 0 };
export const _materialPassesForTest = () => ({ ..._matPasses });
export function fleetMaterial(all, { invTags = false } = {}) {
  _matPasses.sync += 1;
  const hosts = []; const tags = [];
  for (const s of all || []) addMaterialOf(s, invTags, hosts, tags);
  return { hosts, tags };
}
/**
 * `fleetMaterial` 과 같은 결과를 조각으로(16대마다 `pause` — `VALUE_SLICE` · 56회차 R56L-1) — 요청 경로의 흡수가 쓴다.
 * 9회차 S9-3 · P9-3: 랙 요청 앞의 흡수(등록부 읽기 → 재료 모으기 → 기록 대조)가 한 덩어리 동기라 6만 대 엣지 홍수에서 포화 503 한 건이 이벤트 루프를 0.13~0.19초 막았다 —
 *   모으기를 조각으로 나누고 단계 사이에 양보해 가장 긴 정지를 단계 하나 크기로 줄인다(합한 일은 같다 — '타협한 것' 은 rack.md 9회차 절).
 */
export async function fleetMaterialAsync(all, { invTags = false } = {}, pause = null) {
  _matPasses.async += 1;
  const hosts = []; const tags = [];
  let i = 0;
  for (const s of all || []) { addMaterialOf(s, invTags, hosts, tags); if ((++i & VALUE_SLICE) === 0 && pause) await pause(); }
  return { hosts, tags };
}

// 인벤토리 태그까지 모으는 간격 — 등록부 칸(주소 · 등록 태그)은 매번 흡수한다(싸다 — 집합 대조뿐). 인벤토리 훑기는 서버마다 캐시를 한 번 보므로 간격을 둔다.
export const INV_EVERY_MS = 60_000;
let _invAt = 0;
/** 테스트 전용 — 다음 흡수가 인벤토리 태그까지 모으게 한다. */
export function _resetAbsorbForTest() {
  _invAt = 0;
  // 재시작 흉내 — 도는 차례는 죽은 것으로(늦게 끝나도 쓰지 않는다) · 기다리는 차례는 거절
  if (_turnNow) _turnNow.dead = true;
  _turnNow = null;
  for (const j of _turns.splice(0)) j.reject(new R.MaskUnavailable('다시 띄움(시험)'));
}
/**
 * ── 재료 차례(11회차 구조 재설계 · S11-1 · S11-2 · S11-3) ──
 * 흡수(등록부 읽기 → 재료 모으기 → 기록 대조)와 기록 지우기를 **한 줄로** 세운다 — 한 차례가 끝나기 전에 다른 흡수 · 지우기가 시작하지 않는다.
 *  · 9회차(S9-3)에 흡수 사이사이 양보를 넣자 다른 흡수 · 지우기가 그 틈에 끼어(10회차 P10-2 · P10-3) 10회차는 읽기 번호로 뒤에서 맞췄는데,
 *    그 맞춤이 다시 포화 503 을 건너뛰고(S11-1 — 조회 계정에 담지 못한 주소 원문) · 지운 뒤 돌아온 지금 값을 빼고(S11-2) · 흡수마다 지운 값 표를 찾았다(S11-3).
 *    맞추지 않고 끼어들기를 없앤다: 등록부는 **차례가 온 뒤에** 읽고(부르는 쪽이 미리 읽어 넘기지 않는다), 대조까지 그 차례 안에서 끝낸다 — 흡수의 대조 순서 = 읽기 순서.
 *  · 같은 차례를 기다리는 흡수 요청은 **아직 시작하지 않은 다음 흡수 하나**를 함께 탄다(그 흡수의 등록부 읽기는 기다리기 시작한 뒤라 그 요청에 '지금' 이다) —
 *    동시 요청 N건이 흡수 N번을 겹쳐 돌리던 것(10회차 P10-1 의 동시 쓰기 힙)이 많아야 두 번(도는 것 + 다음 것)으로 준다.
 *  · 양보(루프 한 바퀴 · 15ms 조각)는 그대로 둔다 — 그 사이에 도는 것은 랙 밖의 일과 읽기뿐이다(기록을 바꾸는 길은 이 줄뿐 — 시험이 소스로 막는다).
 *  · 시한: 한 차례가 `TURN_RUN_MS` 를 넘으면 놓아 주고(다음 차례가 돈다) 그 차례는 늦게 깨어나도 쓰지 않는다(`alive` — `rack/db.js maskAbsorb` · `maskForget`) ·
 *    기다리는 쪽은 차례가 `TURN_WAIT_MS` 안에 **시작하지 않으면** 그만 기다린다(`MaskUnavailable` — 조회 계정 503 · 관리자는 경고). 시작한 차례는 그 차례의 시한이 끝을 정한다.
 *    지우기는 시작 전에 그만 기다리면 줄에서 빼(지우지 않는다 — 감사 없이 늦게 지우지 않게) · 끝나지 않는 차례가 줄을 영원히 붙잡지 않게.
 */
export const TURN_RUN_MS = 30_000;
export const TURN_WAIT_MS = 45_000;
const _turns = [];       // 기다리는 차례(앞부터)
let _turnNow = null;     // 도는 차례 { job, dead }
let _turnRunMs = TURN_RUN_MS;
let _turnWaitMs = TURN_WAIT_MS;
/** 테스트 전용 — 시한을 줄인다(없으면 기본값으로). */
export function _setTurnLimitsForTest({ runMs = TURN_RUN_MS, waitMs = TURN_WAIT_MS } = {}) { _turnRunMs = runMs; _turnWaitMs = waitMs; }
/** 테스트 전용 — 줄 상태(도는 차례가 있는가 · 기다리는 수). */
export function _turnStateForTest() { return { running: !!_turnNow, waiting: _turns.length, kinds: _turns.map((j) => j.kind) }; }

function newJob(kind, work, extra = {}) {
  let resolve; let reject;
  const p = new Promise((a, b) => { resolve = a; reject = b; });
  p.catch(() => {});   // 기다리던 쪽이 모두 그만뒀어도 처리되지 않은 거절로 남지 않게
  return { kind, work, p, resolve, reject, started: false, ...extra };
}
function pumpTurns() {
  if (_turnNow || !_turns.length) return;
  const job = _turns.shift();
  job.started = true;
  const cur = { job, dead: false };
  _turnNow = cur;
  const ms = _turnRunMs;
  const timer = setTimeout(() => {
    if (_turnNow !== cur) return;
    cur.dead = true; _turnNow = null;
    console.warn(`[rack-material] 가림 재료 차례(${job.kind === 'forget' ? '기록 지우기' : '흡수'}) 하나가 ${Math.round(ms / 1000)}초를 넘어 놓아 줍니다 — 그 차례는 늦게 끝나도 기록을 바꾸지 않습니다(다음 차례가 다시 흡수합니다).`);
    job.reject(new R.MaskUnavailable('가림 재료 차례가 시한을 넘었습니다(잠시 뒤 다시 시도합니다).'));
    pumpTurns();
  }, ms);
  timer.unref?.();
  (async () => job.work(() => !cur.dead))().then(job.resolve, job.reject).finally(() => {
    clearTimeout(timer);
    if (_turnNow === cur) { _turnNow = null; pumpTurns(); }
  });
}
/** 차례를 기다린다 — 시작하지 않은 채 `TURN_WAIT_MS` 가 지나면 그만둔다(`cancel` = 줄에서 뺀다). 시작했으면 그 차례의 결과(시한 포함)를 기다린다. */
function awaitTurn(job, { cancel = false } = {}) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      if (job.started) return;
      if (cancel) { const i = _turns.indexOf(job); if (i >= 0) _turns.splice(i, 1); }
      reject(new R.MaskUnavailable('가림 재료 차례를 기다리다 시한을 넘었습니다(잠시 뒤 다시 시도합니다).'));
    }, _turnWaitMs);
    t.unref?.();
    job.p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/**
 * 등록부의 지금 재료를 기록에 흡수한다(새 값만 — `rack/db.js maskAbsorb`) · 차례 안에서. 기록을 읽지 못하면 · 차례 시한을 넘으면 던진다(`R.MaskUnavailable`).
 * `index` = 그 흡수가 끝난 **그 차례 안에서** 가림 색인의 값을 베낀다(`out.ix` — 색인 Promise). 차례가 끝난 뒤에 색인을 부르면 다음 차례(기록 지우기 ·
 *   메모리 몫을 비우는 흡수)가 먼저 돌아, 이 요청이 읽은 등록부의 지금 값이 색인에서 빠질 수 있다(11회차 S11-2 재현 — 차례만 세운 첫 시안에서도 5/5 노출).
 *   'h' = 주소를 다 담았을 때만 · 'ht' = 주소 · 태그를 다 담았을 때만(담지 못했으면 부르는 쪽이 503 — 색인을 만들지 않는다 · 8회차 N8-1) · 'any' = 늘.
 * @param {object[]|null} all  `null`(운영) = 차례가 온 뒤에 `fleetServers()` 를 읽는다 — 같은 차례를 기다리는 요청끼리 그 흡수 하나를 함께 탄다.
 *   배열(시험) = 그 목록을 등록부로 쓴다(함께 타지 않는 차례).
 * @param {{ forceInv?: boolean, out?: object, pause?: Function }} [o]
 *   `out` 에 그 흡수의 결과를 싣는다: `short` · `shortBy`(메모리 상한 때문에 담지 못한 지금 값의 수 — 종류별 · 라우트가 조회 계정에 503) ·
 *   `all`(그 흡수가 읽은 등록부 — 부르는 쪽은 이것을 쓴다: 등록부를 다시 읽지 않고 · 가림 색인과 같은 때의 목록) ·
 *   `mat`(그 흡수가 재료를 모은 서버 — `all` + 합치기로 빠진 원격 서버 · 12회차 X12-1. 재료 · '지금 값' 판정은 이것으로) · `gen`.
 *   `pause` = 배열 차례의 양보기(시험). 운영 차례는 늘 양보한다(등록부 읽기 바로 뒤 루프 한 바퀴 · 모으기 16대마다 · 대조 앞).
 * @returns {Promise<number>} 세대
 */
export async function absorbFleet(all = null, { forceInv = false, out = null, pause = null, index = null, atEnd = null } = {}) {
  // 'ht'(주소 · 태그를 다 담았을 때만 색인) 는 인벤토리 태그까지 모은 흡수에서만 '태그를 다 담았다' 가 참이다(N8-3) — 부르는 쪽이 빠뜨려도 묶는다(12회차 관찰 — 지금 부르는 곳은 늘 함께 준다)
  if (index === 'ht') forceInv = true;
  let job;
  const tail = _turns[_turns.length - 1];
  if (all == null && tail && tail.kind === 'absorb' && tail.shared && !tail.started) {
    job = tail;
    if (forceInv) job.forceInv = true;   // 아직 시작하지 않았다 — 인벤토리 태그까지 모으게
  } else {
    job = newJob('absorb', (alive) => runAbsorb(job, alive), { shared: all == null, all, forceInv, pause, index: new Set(), ends: [] });
    if (index) job.index.add(index);
    _turns.push(job);
    pumpTurns();
  }
  if (index) job.index.add(index);   // 함께 타는 쪽(아직 시작 전) — 그 차례가 이 꼴의 색인도 베낀다
  // 45회차(R45L-1 · R45L-2): 기록을 바꾼 **그 차례 안에서**(기록 대조 바로 뒤 · 동기) 부를 함수 — 기록 관리가 기록 · 개수를 이 흡수의 지금 값과 같은 순간으로 확정한다.
  //   함께 타는 쪽도 아직 시작 전이라 그 차례가 부른다. 이 함수는 던지지 않게 쓴다(던져도 다른 요청이 함께 탄 흡수는 실패시키지 않는다 — `runAbsorb`).
  if (typeof atEnd === 'function') job.ends.push(atEnd);
  const r = await awaitTurn(job);
  if (out) {
    out.short = r.short; out.shortBy = { ...r.shortBy }; out.all = r.all; out.mat = r.mat; out.gaps = r.gaps; out.gen = r.gen; out.ledger = r.ledger;
    out.material = r.material;   // 그 흡수가 `mat` 에서 모은 재료(인벤토리 태그는 `forceInv` 일 때) — 기록 관리가 다시 모으지 않게(41회차 R41L-1)
    out.ix = index && r.ix && (index === 'any' || (r.shortBy.h === 0 && (index === 'h' || r.shortBy.t === 0))) ? r.ix : null;
  }
  return r.gen;
}
async function runAbsorb(job, alive) {
  // 양보기는 등록부를 읽기 전에(읽기가 길면 곧바로 양보) — 운영 차례는 늘, 배열 차례는 넘겨받은 것만
  const pause = job.shared ? createYielder(15) : job.pause;
  // 원장 쓰기 표식은 등록부를 읽기 **바로 앞**에서(13회차 L13-1 — 12회차 판은 차례를 기다리기 전에 잡아 기다린 시간만큼 다시 읽기 창이 넓었다):
  //   이 표식 뒤의 원장 쓰기가 없으면, 읽은 글은 모두 이 등록부 읽기 앞에 쓰인 것이다(`routes/api/rack.js stableRead`). 함께 탄 요청은 이 차례의 표식을 쓴다.
  const ledger = R.ledgerMark();
  // 차례가 온 뒤에 읽는다(이 읽기 앞에 기다리기 시작한 요청에게 '지금') · 재료는 합치기 전 원격 서버까지(`fleetAndMaterialServers` — 12회차 X12-1)
  const fm = job.shared ? fleetAndMaterialServers() : { all: job.all, mat: job.all };
  const { all, mat } = fm;
  // 그 읽기의 '다 읽지 못한 재료'(20회차 R20S-1) — 같은 동기 덩어리에서(읽은 뒤 다시 부르면 그 사이 다시 읽기로 풀려 표지 없이 '찾지 못함' 이 났다) · 그 읽기의 합친 원격 서버로(23회차 R23L-1). 넘겨받은 배열은 모른다(null).
  const gaps = job.shared ? fleetSourceGaps(fm) : null;
  const inv = job.forceInv || !inRetryWindow(Date.now(), _invAt + INV_EVERY_MS, INV_EVERY_MS);   // 반증 11f: 시계가 뒤로 가면 곧바로 인벤토리까지 모은다(새 태그가 가림 재료에 늦게 들지 않게)
  // 등록부 읽기(동기 — 6만 대 수십~백 ms) 바로 뒤에는 루프 한 바퀴를 넘긴다(10회차 P10-4: setImmediate 한 번은 I/O 처리기에서 같은 바퀴에 이어져 쪼개지 못했다)
  if (pause) await nextLoopTurn();
  memoTurn();   // 함대 재료 한 바퀴 — 두 바퀴 동안 쓰지 않은 host 의 기억은 버려진다(58회차 R58L-1)
  const m = pause ? await fleetMaterialAsync(mat, { invTags: inv }, pause) : fleetMaterial(mat, { invTags: inv });
  if (pause) await pause();   // 모으기와 기록 대조 사이(대조는 한 덩어리 — `rack/db.js maskAbsorb`)
  // 태그 목록은 인벤토리까지 모았을 때만 '지금 값 전부'(8회차 N8-3)
  const res = { short: 0, shortBy: { h: 0, t: 0 } };
  // 20회차(R20S 추정 — 반증): 목록을 만든 재료를 다 읽지 못했으면 이 흡수는 '지금 값 전부' 가 아니다 — 메모리 몫이 넘쳐도 목록에 없다는 까닭으로 값을 버리지 않는다(N8-3 과 같은 규칙)
  const partial = !!materialGapOf(gaps);
  const complete = { h: !partial, t: inv && !partial };
  _lastAbsorbComplete = complete;
  const gen = await R.maskAbsorb(m.hosts, m.tags, { out: res, complete, alive });
  // 차례 끝 갈고리(45회차 — 위 `atEnd`): 기록 대조 바로 뒤 · 차례를 쥔 채 · 동기. 이 차례 안에서는 기록 지우기 · 다른 흡수가 끼지 못한다.
  for (const f of job.ends) { try { f(); } catch (e) { console.warn('[rack-material] 흡수 차례 끝 갈고리가 실패했습니다(흡수는 그대로):', e?.message); } }
  if (inv) _invAt = Date.now();   // 흡수를 마친 뒤에 간격을 시작한다(못 마친 흡수가 간격만 먹지 않게)
  // 색인 값은 이 차례 안에서 베낀다(빌드는 차례 밖에서 — 기다리는 쪽이 받는다). 담지 못했으면 그 꼴을 원한 쪽에는 만들지 않는다(N8-1).
  const want = job.index;
  let ix = null;
  if (want.has('any') || (res.shortBy.h === 0 && (want.has('h') || (want.has('ht') && res.shortBy.t === 0)))) {
    ix = indexOfState(await R.maskState());
    Promise.resolve(ix).catch(() => {});   // 기다리는 쪽이 모두 503 으로 끝나도 처리되지 않은 거절로 남지 않게
  }
  return { gen, all, mat, gaps, short: res.short, shortBy: res.shortBy, ix, ledger, material: { hosts: m.hosts, tags: m.tags, invTags: inv } };
}

/** 지금 등록부의 재료 집합(인벤토리 태그까지) — 기록 관리가 '지금 값' 을 가린다. `mat` = 재료를 모을 서버(`fleetAndMaterialServers().mat` · 흡수의 `out.mat`). */
export function currentMaterialSets(mat) {
  memoTurn();
  const m = fleetMaterial(mat, { invTags: true });
  return { h: new Set(m.hosts), t: new Set(m.tags) };
}
/**
 * 위와 같은 집합을 조각으로(16대마다 `pause`) — 기록 지우기 차례가 쓴다(41회차 R41L-1: 6만 대 한 덩어리 0.08~0.13초 · 기억이 빈 뒤 약 1초를 루프를 막지 않고).
 * 재료를 모으는 서버 목록(`mat`)은 부르는 쪽이 이미 읽은 사본이다 — 조각 사이에 등록부가 바뀌어도 이 집합은 그 읽기의 것이다(흡수 `fleetMaterialAsync` 와 같은 규칙).
 */
export async function currentMaterialSetsAsync(mat, pause) {
  memoTurn();
  const m = await fleetMaterialAsync(mat, { invTags: true }, pause);
  return { h: new Set(m.hosts), t: new Set(m.tags) };
}
/** 흡수가 모은 재료(`absorbFleet` 의 `out.material`)를 집합으로 — 인벤토리 태그까지 모은 흡수가 아니면 null(부르는 쪽이 `forceInv` 를 빼먹은 것). */
export function materialSetsOf(material) {
  if (!material || !material.invTags) return null;
  return { h: new Set(material.hosts), t: new Set(material.tags) };
}
/**
 * 기록에서 지운다(전체 범위 관리자 라우트만 — 권한 · 감사는 라우트) · **차례 안에서**: 지금 등록부를 그 차례에서 읽어 지금 값은 건너뛰고 나머지를 지운다.
 * 진행 중인 흡수가 지운 값을 다시 넣거나(10회차 P10-2) · 지운 뒤 돌아온 지금 값을 흡수가 빼는(11회차 S11-2) 일이 없다 — 앞뒤 흡수와 겹치지 않는다.
 * 차례가 시작하기 전에 기다리기를 그만두면 줄에서 빠진다(지우지 않는다 — 늦게 · 감사 없이 지우지 않게).
 * @returns {Promise<{ removed: number, forget: {kind,key}[], skippedCurrent: number }>}
 */
export async function forgetMaterial(items = []) {
  // 36회차 R36S-2(재현 — 35회차 R35S-1 이 지운 수만 고치고 건너뜀은 남겼다): 같은 (종류, 값)을 여러 번 보내면 주소 · 태그의 '건너뜀' 은 요청 항목 수로 세고
  //   원장 시리얼은 서로 다른 키로 세어(`serialSeenForget`) 한 줄 안에서 기준이 섞였다('지금 등록부 · 원장에 있어 건너뜀 4' — 실제로 건너뛴 값 2). 처음에 한 번만 남긴다.
  const seen = new Set();
  const uniq = [];
  for (const x of items) { const k = `${x.kind}\u0000${x.key}`; if (!seen.has(k)) { seen.add(k); uniq.push(x); } }
  // 33회차 R33S-1: 원장 시리얼 기록('s' — `R.serialSeenForget`)도 같은 요청에서 — 판정할 수 없으면 **아무것도 지우기 전에** 던진다(한쪽만 지우고 503 을 주지 않게).
  const ht = uniq.filter((x) => x.kind !== 's');
  const ss = uniq.filter((x) => x.kind === 's');
  const job = newJob('forget', async (alive) => {
    if (ss.length) await R.serialSeenCheck();
    // 19회차 반증 S19-1: 등록부를 못 읽으면 지금 값이 빈 표로 판정돼 지금 값까지 지웠다 — 차례 안에서 다시 본다(라우트 앞 판정과 차례 사이에 못 읽게 될 수 있다).
    //   20회차 R20S-4(재현): iDRAC 등록부만 봤다 — 엣지 목록을 아직 받지 못한 동안 · 수집 서버 목록을 못 읽은 동안에도 그 서버의 값이 '지금 없음' 이 됐다.
    //   판정은 등록부 읽기와 같은 동기 덩어리에서(`fleetSourceGaps` 의 material 재료).
    const fm = fleetAndMaterialServers();
    const { mat } = fm;
    const gap = materialGapOf(fleetSourceGaps(fm));
    if (gap) throw new MaterialGap(gap);
    // 지금 값은 그 읽기의 사본에서 조각으로 모은다(41회차 R41L-1 — 6만 대 한 덩어리였다). 등록부 읽기(동기) 바로 뒤에는 루프 한 바퀴를 넘긴다(흡수와 같은 규칙 · 10회차 P10-4).
    //   42회차 R42L-1: 주소 · 태그를 고르지 않았으면 모으지 않는다(원장 시리얼은 지우는 트랜잭션 안에서 지금 원장과 대조한다 — 6만 대에서 약 0.3초 헛일이었다).
    const pause = createYielder(15);
    await nextLoopTurn();
    const cur = ht.length ? await currentMaterialSetsAsync(mat, pause) : null;
    const forget = cur ? ht.filter((x) => !cur[x.kind]?.has(x.key)) : [];
    // 35회차 R35S-1(그 전부터 — 재현): 감사의 주소 · 태그 수가 `forget`(요청 중 지금 값이 아닌 것 — 시도한 수)이었다 — 기록에 이미 없던 값(두 창이 함께 지움 · API 직접)도
    //   '주소 n' 으로 남아 같은 줄의 합계(실제 지운 수)와 어긋났다. 종류별 **실제로 지운 수**를 받는다.
    const byKind = { h: 0, t: 0 };
    const removed = forget.length ? await R.maskForget(forget, { alive, counts: byKind }) : 0;
    const htSkipped = ht.length - forget.length;
    // 원장 시리얼은 주소 · 태그를 지운 **뒤** 따로 한 트랜잭션(둘은 다른 표 · 다른 트랜잭션이다). 차례 시한은 **여기서도** 지우기 직전에 본다(42회차 R42L-1 — 재현:
    //   41회차가 차례 안에 양보를 넣은 뒤 지울 주소 · 태그가 없으면(시리얼만 · 지금 값뿐) 시한을 아무도 보지 않아, 놓인 차례가 시리얼을 지우고 라우트는 503 '지우지 않았습니다' · 감사 0 이었다).
    //   앞에서 판정할 수 있음을 봤어도 그 사이 원장 핸들이 다시 열리면 던질 수 있다 — 주소 · 태그를 이미 지웠으면 '지우지 않았다' 가 아니라 **일부만 지웠다** 로 올린다
    //   (`partial` — 라우트가 지운 몫을 감사에 남기고 그대로 답한다).
    let sr = { removed: 0, skippedCurrent: 0 };
    if (ss.length) {
      try { sr = await R.serialSeenForget(ss.map((x) => x.key), { alive }); } catch (e) {
        if (!removed) throw e;
        // 안쪽 오류 글(SQLite 영문 · 'database is locked')은 마침표 없이 끝난다 — 라우트가 뒤에 이을 문장과 붙지 않게 마침표를 맞춘다(35회차)
        const why = String(e?.message || e).trim();
        const p = new R.MaskUnavailable(`주소 · 태그 ${removed}건은 지웠지만 원장 시리얼 기록은 지우지 못했습니다 — ${why}${/[.!?。]$/.test(why) ? '' : '.'}`);
        p.partial = { removed, forget, byKind, skippedCurrent: htSkipped };
        throw p;
      }
    }
    return { removed: removed + sr.removed, forget, byKind, serialRemoved: sr.removed, skippedCurrent: htSkipped + sr.skippedCurrent };
  });
  _turns.push(job);
  pumpTurns();
  return awaitTurn(job, { cancel: true });
}

/**
 * 세대별 색인 — { gen, addrSet(주소 변형 · 소문자), hostIdx(글 속 주소 찾기), fleetTagIdx(함대 태그 · 기록 태그), hosts, tags }.
 * 기록이 바뀌지 않았으면 같은 객체를 돌려준다. 만드는 중이면 그 빌드를 함께 기다린다. 기록을 읽지 못하면 던진다(`R.MaskUnavailable`).
 */
let _ix = null;
let _ixBuild = null;
export async function materialIndex() { return indexOfState(await R.maskState()); }
/** 지금 사본(`R.maskState()` 결과)의 색인 — 값은 **이 자리에서 동기로** 베낀다(재료 차례 안에서 부르면 그 차례가 끝난 때의 기록 그대로 · `absorbFleet` 의 `index`). */
function indexOfState(st) {
  if (_ix && _ix.gen === st.gen) return _ix;
  if (_ixBuild && _ixBuild.gen === st.gen) return _ixBuild.p;
  const gen = st.gen;
  // 값은 지금 베껴 둔다 — 만드는 동안 다른 요청이 흡수해도 이 세대의 색인은 이 세대의 값으로(더 많은 값이 섞여도 해롭지 않지만 세대 표가 거짓말을 하지 않게)
  const hosts = [...st.hosts, ...st.overHosts];
  const tags = [...st.tags, ...st.overTags];
  const p = buildIndex(gen, hosts, tags).then((ix) => { if (!_ix || _ix.gen <= gen) _ix = ix; return ix; })
    .finally(() => { if (_ixBuild && _ixBuild.p === p) _ixBuild = null; });
  _ixBuild = { gen, p };
  return p;
}
// 글 속 주소 찾기 색인의 길이 — 상한은 등록부 host 상한(`idrac/registry.js HOST_MAX_LEN` 2,048)과 같게: 255자 넘는 주소(경로가 붙은 URL)도 글 속에서 찾는다
//   (7회차 C5: 예전 상한 255 라 그런 주소는 이름 통째가 같을 때만 가렸다. 파일에는 255자까지만 남긴다 — `rack/db.js` ⓓ).
export const HOST_NEEDLE = Object.freeze({ min: 3, max: HOST_MAX_LEN });
/**
 * 기록 값을 **지금 눈**으로도 본 목록(54회차 R54S-2 — S 재현 · 52회차부터): 가림 기록(`rack_mask_seen`)은 흡수 때의 눈으로 남고 눈이 바뀌어도 다시 쓰지 않는다 —
 *   51회차 눈으로 남은 분해형 악센트 주소(`…example`+U+0301)는 52회차 눈(NFC — 'é')을 거친 글과 맞지 않아, 지운 서버 · 다시 올리기 전 엣지 서버의 주소가 조회 계정에 원문으로 나갔다.
 *   색인을 만들 때 기록 값마다 지금 정리(`cleanTag` — 눈 + 앞뒤 공백)를 한 번 더 거친 꼴을 함께 넣는다(옛 꼴도 둔다 · 지금 눈으로 쓴 기록은 같은 값이라 늘지 않는다 ·
 *   기록 파일은 바꾸지 않는다). 눈은 멱등이라 다음 눈 변경에도 같은 자리에서 맞춰진다.
 *   55회차 R55S-2(54회차 수정이 만듦): 지금 눈 꼴도 **지금 재료와 같은 관문**을 지난 것만(`eyeOf` — 주소 `currentEyeHost` · 태그 `currentEyeTag`) —
 *   관문 없이 넣으면 옛 기록 'https://ไทย' 가 지금 눈에서 몸이 빈 'https://' 바늘이 되어 조회 계정의 모든 URL 머리를 가렸다.
 */
export async function withCurrentEye(list, pause, eyeOf) {
  const out = []; let i = 0;
  for (const v of list) {
    out.push(v);
    const e = eyeOf(v);
    if (e) out.push(e);
    // 16개마다 시간 기준 양보(55회차 L: 1,024개마다면 2,000자 안팎 한글 주소 4천 개가 0.6초 한 덩어리였다 — 값 하나의 눈 비용이 길이에 비례)
    if ((++i & VALUE_SLICE) === 0) await pause();
  }
  return out;
}
/**
 * 주소 기록 값 하나의 **지금 눈** 꼴 — 흡수(`hostOfServer`)와 같은 관문(탭 · 줄바꿈 지움 · 정리 · `HOST_BODY_HAS_ADDR`)을 지난 꼴만(같으면 null).
 * 55회차 R55S-2 · R55L-2(S · L 재현 — 54회차 수정이 만듦): 관문 없이 넣어 옛 눈 기록 'https://ไทย'(51회차 전 눈은 태국 문자를 남겼다 — 지금 눈은 공백)의 지금 꼴
 *   'https://' 가 바늘이 되어 조회 계정의 모든 'https://' 를 '(주소 가림)' 으로 바꿨다(지금 등록부 값이면 관문이 막는 꼴). 색인 · 집계 첫 마디가 같은 함수를 쓴다.
 */
export function currentEyeHost(v) {
  const e = cleanTag(String(v ?? '').replace(URL_TAB_NL, ''));
  // 60회차 R60L-1: 평탄한 새 문자열로 — 이 꼴이 랙 판 변형 기억의 열쇠가 된다(다듬기 조각이면 눈 꼴 원문을 붙잡는다)
  return e && e !== v && HOST_BODY_HAS_ADDR(e) ? flatStr(e) : null;
}
/**
 * 집계(`GET /tools/rack/mask-census`)의 '등록 주소의 첫 마디' 후보 — 주소 기록 값(옛 눈으로 남은 기록은 지금 눈 꼴도 — 54회차 R54S-2 · 흡수와 같은 관문 `currentEyeHost` — 55회차 R55S-2)의
 * 변형(`hostVariants`)에서 경로 · 포트 꼴을 빼고 점 앞 4자 이상 마디(IPv4 꼴 제외)를 소문자로. 16개마다 양보(`VALUE_SLICE` — 56회차 R56L-1: 값 하나의 눈 · 변형 비용이 길이에 비례).
 * @param {Iterable<string>} hosts  @param {Function} pause  `createYielder`
 */
export async function firstLabelsOf(hosts, pause) {
  const out = new Set();
  let n = 0;
  for (const h0 of hosts) {   // 변형은 랙 판(`rackVariants` — 사람 꼴의 눈 꼴까지 · 57회차)
    const e0 = currentEyeHost(h0);
    for (const v of (e0 ? [h0, e0] : [h0]).flatMap((h) => rackVariants(h))) {
      if (v.includes('/') || v.includes(':')) continue;
      const i = v.indexOf('.');
      if (i >= 4 && !/^[0-9.]+$/.test(v)) out.add(v.slice(0, i).toLowerCase());
    }
    if ((++n & VALUE_SLICE) === 0) await pause();
  }
  return out;
}
/** 태그 기록 값의 지금 눈 꼴(같으면 null) — 태그는 색인에서 `usableTag` 가 거른다. */
const currentEyeTag = (v) => { const e = cleanTag(v); return e && e !== v ? e : null; };
async function buildIndex(gen, hosts0, tags0) {
  const pause = createYielder(15);
  const hosts = await withCurrentEye(hosts0, pause, currentEyeHost); const tags = await withCurrentEye(tags0, pause, currentEyeTag);
  rackMemo.turn();   // 기록 값 전부를 훑는 한 바퀴 — 두 번의 빌드 동안 쓰지 않은 랙 판 변형은 버려진다(58회차 R58L-1)
  const { addrSet, hostIdx, spIdx } = await hostIndexOfAsync(hosts, pause);
  const usable = []; let i = 0;
  for (const t of tags) { if (usableTag(t)) usable.push(t); if ((++i & VALUE_SLICE) === 0) await pause(); }
  const fleetTagIdx = await tagIndexOfAsync(usable, pause);
  return { gen, addrSet, hostIdx, spIdx, fleetTagIdx, hosts: hosts0.length, tags: tags0.length };
}
/**
 * 주소 목록(정리한 글) 하나로 만든 작은 주소 색인 — `materialIndex` 의 주소 칸과 같은 꼴({ addrSet, hostIdx }). 동기라 작은 목록에만.
 * 시리얼 칸 입력 검사가 **쓰는 사람의 조회 범위 안 서버**로만 판정할 때 쓴다(7회차 S7-1: 함대 색인으로 거절하면 범위 관리자가 후보 이름을 넣어
 *   400 · 200 차이로 다른 법인 서버가 등록돼 있는지 알아냈다 — 설계 5.5 · 반증 2-2 가 막기로 한 길).
 */
export function hostIndexOf(hosts) {
  const addrSet = new Set(); const variants = []; const spaced = [];
  for (const h of hosts || []) for (const v of rackVariants(h)) { addrSet.add(matchLow(v)); variants.push(v); if (SPACED.test(v)) spaced.push(v); }   // 주소 통째 판정의 꼴(53회차 — 라우트 hostEq 와 같은 matchLow)
  return { addrSet, hostIdx: needleIndexOf(variants, HOST_NEEDLE), spIdx: needleIndexOf(spaced, HOST_NEEDLE) };
}
/**
 * 공백 든 바늘(`spIdx` — 눈이 허용 목록 밖 글자를 공백으로 바꾼 등록 주소 'idrac-ab.   .example')만 모은 작은 색인 — 라우트 `textMaskOf` 가 그런 주소가 토큰으로 바꿀 낱말
 *   (IP 꼴 '….example(10.20.30.40)')에 걸쳤는지 볼 때 글 전체를 이것으로만 훑는다(57회차 R57S-2 — 공백 없는 바늘은 낱말 하나 안에 있어 걸칠 수 없다).
 */
const SPACED = /\S\s+\S/;   // 안쪽 공백(앞뒤 공백은 `needleForm` 이 뗀다) — 공백 묶음마다 한 번 훑는다(선형)
/**
 * 같은 색인을 조각으로(16개마다 — 56회차 R56L-1 · 색인 꼬리까지 양보) — 세대 색인(`materialIndex`)이 쓴다.
 * 8회차 S8-4: 시리얼 칸 입력 검사가 동기 판(`hostIndexOf`)으로 쓰기마다 만들어 7,000대 32~65ms · 엣지 홍수(6만 대 · 256자) 1.7~2.6초 동안 이벤트 루프를 막았다
 *   (9회차에 그 검사는 색인을 만들지 않게 바꿨다 — 아래 `scopedSerialHostHit`).
 */
export async function hostIndexOfAsync(hosts, pause) {
  const addrSet = new Set(); const variants = []; const spaced = [];
  let i = 0;
  for (const h of hosts || []) {
    for (const v of rackVariants(h)) { addrSet.add(matchLow(v)); variants.push(v); if (SPACED.test(v)) spaced.push(v); }
    if ((++i & VALUE_SLICE) === 0) await pause();
  }
  const hostIdx = await needleIndexOfAsync(variants, HOST_NEEDLE, pause);
  // 공백 든 바늘이 없으면(거의 언제나) 빈 색인을 양보 없이 — 있으면 같은 조각 빌드(엣지 홍수에서 그 꼴이 수만 개일 수 있다)
  return { addrSet, hostIdx, spIdx: spaced.length ? await needleIndexOfAsync(spaced, HOST_NEEDLE, pause) : needleIndexOf(spaced, HOST_NEEDLE) };
}
/**
 * 시리얼 칸 입력 검사(범위 관리자) — 쓰는 사람이 볼 수 있는 서버(`servers` — 범위로 자른 등록부)의 등록 주소가 시리얼 글 속에 있는가.
 * 판정은 세대 색인으로 하는 `textMaskOf(...).hasHost` 와 같다(주소 통째 일치 + 글 속 찾기 · 경계 규칙 `needleAccept` 같음 — 시험이 무작위로 대조한다).
 * 9회차 P9-1 · S9-1(재현): 쓰기마다 범위 서버 전부로 찾기 색인을 만들어 6만 대 엣지 홍수에서 쓰기 한 건 CPU 2.5초, 동시 쓰기의 조각 빌드가 겹쳐 힙이 동시 수만큼 늘었다.
 * 10회차 P10-1(재현): 9회차 판(글 길이 이하 주소만 집합에)도 **짧은 주소 홍수 + 64자 시리얼**이면 쓰기마다 범위 서버 전부의 변형을 집합에 쥐고 양보해
 *   동시 16건이 1GB 를 넘었다 — 방향을 뒤집는다: **글의 부분 문자열 표**(글 하나 2천여 개 — 글 길이² 에만 비례)를 먼저 만들고, 범위 서버의 주소 변형을 하나씩 그 표에서 찾는다.
 *   변형은 모아 두지 않는다(쓰기 하나의 메모리 = 글 길이² · 일 = 범위 서버 수). 걸리는 시간은 범위 서버와 글 길이로만 정해진다(다른 법인 등록 여부와 무관 — 7회차 S7-1).
 * @param {string[]} texts  시리얼 칸 값(주 시리얼 · 추가 시리얼)  @param {object[]} servers  범위로 자른 등록부  @param {Function} [pause]  `createYielder`
 */
export async function scopedSerialHostHit(texts, servers, pause = null, stats = null) {
  const probes = (texts || []).map((x) => seenText(String(x ?? ''))).filter(Boolean);   // `textMaskOf(...).hasHost` 와 같은 눈(51회차 — 허용 목록 밖 글자는 공백)
  if (!probes.length) return false;
  const eq = new Set(probes.map((p) => matchLow(p.trim())));   // 판정용 접기(53회차 R53S-1) — 라우트 hostEq · addrSet 과 같은 꼴
  let eqMax = 0; for (const e of eq) if (e.length > eqMax) eqMax = e.length;
  // 글의 부분 문자열 표: needleForm 꼴(판정용 접기 · 글자마다 소문자 · 길이 같음) → [글 번호, 시작, 끝, …]
  const lows = probes.map((p) => matchLow(p));
  const accepts = lows.map((l) => needleAccept(l));
  const subs = new Map(); let maxLen = 0;
  lows.forEach((low, gi) => {
    if (low.length > maxLen) maxLen = low.length;
    for (let a = 0; a < low.length; a += 1) {
      for (let b = a + HOST_NEEDLE.min; b <= low.length; b += 1) {
        const k = low.slice(a, b); const g = subs.get(k);
        if (g) g.push(gi, a, b); else subs.set(k, [gi, a, b]);
      }
    }
  });
  let looked = 0; let i = 0;
  const done = (hit) => { if (stats) { stats.looked = looked; stats.maxLen = maxLen; stats.subs = subs.size; } return hit; };
  for (const s of servers || []) {
    for (const h of hostsOfServer(s)) {
      for (const v of rackVariants(h)) {
        if (v.length <= eqMax && eq.has(matchLow(v))) return done(true);   // matchLow 는 길이를 바꾸지 않는다 — 더 긴 변형은 같을 수 없다
        const t = v.trim();
        if (t.length > maxLen || t.length < HOST_NEEDLE.min) continue;   // 글보다 긴 주소는 들 수 없다 — 소문자로 만들지도 않는다
        looked += 1;
        const g = subs.get(needleForm(t));
        if (g) for (let j = 0; j < g.length; j += 3) if (accepts[g[j]](g[j + 1], g[j + 2])) return done(true);
      }
    }
    if ((++i & VALUE_SLICE) === 0 && pause) await pause();
  }
  return done(false);
}
/**
 * 재료를 보내는 쪽(중앙 등록부 · 수집 서버)별로 **기록 파일에 들지 못한 지금 값**(메모리 몫에만 있거나 담지 못한 값)의 수 — 종류(주소 · 태그)마다 많은 순 10곳을 합쳐(많아야 20곳) 합 순으로.
 * 포화(조회 계정 503) 때 관리자가 원인 수집 서버를 찾게 한다(8회차 S8-2: 원인이 화면에 없고, 안내는 듣지 않는 '기록 정리' 를 가리켰다). **값은 싣지 않는다** — 수만.
 *  · `values` = 그 쪽이 보내는 서로 다른 값의 수(같은 쪽이 같은 값을 두 번 보내도 하나) — **이 순서로**(실제 기여).
 *  · `only` = 그 가운데 **그 쪽만** 보내는 값의 수 — 그 쪽을 끄면 실제로 빠지는 값(화면이 담지 못한 수와 견줘 할 일을 고른다).
 *  · `valuesBy` · `onlyBy` = 같은 수의 종류별({h, t}) — 상한 · 담지 못한 수는 종류마다라 화면은 이것으로 견준다(11회차 W11-1).
 * 9회차 S9-5(재현): 서버별로 더하기만 해, 같은 목록을 올리는 두 수집 서버가 둘 다 맨 앞에 서고 1위를 꺼도 503 이 남았다 — `only` 를 더했다.
 * 10회차 R10U-1(재현): 9회차는 `only` 순으로 세워 조금 보내는 곳(1~3건)이 실제 원인(함께 올리는 큰 수집 서버)을 화면 앞 3곳에서 밀어냈다 — 순서는 `values`.
 * 10회차 R10U-2: 값마다 '종류\0값' 키를 새로 만들어 홍수에서 힙 정점이 2.4~6배였다 — 종류별 Map 에 원래 값 글을 키로 · 보내는 쪽은 번호로.
 * 13회차 W13-4(재현 · 그 전부터): 앞 10곳 밖에 '그곳 하나만 꺼도 풀리는' 곳이 있으면 화면이 목록만 보고 '한 곳만 꺼서는 풀리지 않습니다' 라고 틀리게 단정했다 —
 *   `short`(종류별 담지 못한 수)를 받으면 순위와 무관하게 ⓐ 막힌 종류마다 그곳만 ≥ 담지 못한 수인 곳 가운데 그곳만 합이 가장 큰 곳 ⓑ 두 종류가 다 막혔으면 주소만 푸는 곳 가운데
 *   그곳만 주소가 가장 큰 곳을 더한다(화면이 고르는 곳과 같은 기준). 부르는 쪽은 응답에 `sourcesFor`(이 `short`)를 실어 화면이 '목록이 판정에 충분하다' 를 안다.
 * @param {object[]} all  재료를 모을 서버(`fleetAndMaterialServers().mat` · 흡수의 `out.mat`)  @param {{ hosts:Set, tags:Set }} st  `R.maskState()`(hosts · tags = 기록 파일의 값)
 * @param {Function|null} pause  @param {{ h:number, t:number }|null} [short]
 */
export async function materialSources(all, st, pause, short = null) {
  const names = []; const idOf = new Map();
  const srcNo = (name) => { let n = idOf.get(name); if (n === undefined) { n = names.length; names.push(name); idOf.set(name, n); } return n; };
  const by = { h: new Map(), t: new Map() };   // 값 → 보내는 쪽 번호 · 둘 이상이면 Set
  const note = (m, v, n) => {
    const cur = m.get(v);
    if (cur === undefined) m.set(v, n);
    else if (typeof cur === 'number') { if (cur !== n) m.set(v, new Set([cur, n])); } else cur.add(n);
  };
  let i = 0;
  for (const s of all || []) {
    const n = srcNo(s.remote ? `collector:${s.collectorId || '?'}` : 'central');
    const { hosts, tags } = fleetMaterial([s], { invTags: true });
    for (const h of hosts) if (!st.hosts.has(h)) note(by.h, h, n);
    for (const t of tags) if (!st.tags.has(t) && tagKeyLength(t) <= TAG_KEY_MAX) note(by.t, t, n);   // 키가 64자를 넘는 태그는 재료가 아니다(흡수하지 않는다)
    if ((++i & VALUE_SLICE) === 0 && pause) await pause();
  }
  // 종류별로도 센다(11회차 W11-1 — 재현: 화면이 주소 + 태그 합을 종류별 '담지 못한 수' 와 견줘, 주소가 막혔는데 태그만 많이 보내는 정상 수집 서버를 '그곳 하나만 꺼도 풀린다' 고 했다.
  //   상한 · 담지 못한 수는 종류마다 따로다 — 한 곳을 꺼서 풀리려면 막힌 종류마다 그곳만 보내는 수 ≥ 담지 못한 수).
  const z = () => new Array(names.length).fill(0);
  const valuesBy = { h: z(), t: z() }; const onlyBy = { h: z(), t: z() };
  for (const k of ['h', 't']) {
    for (const cur of by[k].values()) {
      if (typeof cur === 'number') { valuesBy[k][cur] += 1; onlyBy[k][cur] += 1; } else for (const x of cur) valuesBy[k][x] += 1;
      if ((++i & 4095) === 0 && pause) await pause();
    }
  }
  const rows = names.map((source, n) => ({
    source, values: valuesBy.h[n] + valuesBy.t[n], only: onlyBy.h[n] + onlyBy.t[n],
    valuesBy: { h: valuesBy.h[n], t: valuesBy.t[n] }, onlyBy: { h: onlyBy.h[n], t: onlyBy.t[n] },
  })).filter((x) => x.values > 0);
  const order = (a, b) => b.values - a.values || b.only - a.only || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0);
  // 종류마다 앞 10곳(그 종류의 기여 순)을 합친다 — 막힌 종류가 하나뿐이면 다른 종류를 많이 보내는 곳이 그 종류의 원인을 밀어내지 않게(W11-1) · 싣는 순서는 합(기여) 순
  const topOf = (k) => rows.filter((x) => x.valuesBy[k] > 0).sort((a, b) => b.valuesBy[k] - a.valuesBy[k] || b.onlyBy[k] - a.onlyBy[k] || order(a, b)).slice(0, 10);
  const extra = [];
  const blocked = ['h', 't'].filter((k) => Number(short?.[k]) > 0);
  if (blocked.length) {
    const best = (ok, score) => rows.filter(ok).sort((a, b) => score(b) - score(a) || order(a, b))[0];
    const one = best((x) => blocked.every((k) => x.onlyBy[k] >= short[k]), (x) => blocked.reduce((a, k) => a + x.onlyBy[k], 0));
    if (one) extra.push(one);
    else if (blocked.length === 2) { const h = best((x) => x.onlyBy.h >= short.h, (x) => x.onlyBy.h); if (h) extra.push(h); }
  }
  return [...new Set([...topOf('h'), ...topOf('t'), ...extra])].sort(order);
}
/** 법인 원장 시리얼의 작은 색인(요청 안에서 법인마다 한 번). */
export const corpTagIndexOf = (serials) => tagIndexOf(realTags(serials));
/** 같은 색인을 조각으로(가림 집계처럼 법인 원장 전부를 훑는 긴 작업 — 7회차 P7-5). 결과는 `corpTagIndexOf` 와 같다. */
export async function corpTagIndexOfAsync(serials, pause) {
  const usable = []; let i = 0;
  for (const s of serials || []) { const t = cleanTag(s); if (usableTag(t)) usable.push(t); if ((++i & VALUE_SLICE) === 0) await pause(); }
  return tagIndexOfAsync(usable, pause);
}
/**
 * 법인 원장 시리얼 색인 캐시(13회차 L13-1) — 열쇠 = 그 법인의 원장 표(`R.ledgerCorpLabel` — 핸들 · 전 법인 번호 · 그 법인 번호).
 *   12회차 판은 시리얼을 가리는 조회 계정의 요청마다(다시 읽기마다) 법인 시리얼을 전부 읽어 색인을 새로 만들었다(5만 대 법인 1~2초) — 그만큼 다시 읽기 창이 넓었고
 *   다른 법인의 쓰기 하나에도 그 일을 되풀이했다(재현: 목록 p50 1.4 → 14초 · 503 3/5).
 *   ⓐ 표가 같으면 그 사이 그 법인 원장 · 시리얼 기록이 바뀌지 않았다 — 만들 때 표를 **먼저** 읽고 시리얼을 그 뒤에 읽으므로 색인은 그 표 때의 시리얼을 모두 담는다.
 *   ⓑ 부르는 쪽이 넘기는 표(`label`)는 그 요청 흡수의 원장 표식에서 뽑은 것 — 캐시의 표와 **같을 때만** 꺼낸다(다르면 새로 — 새로 만든 색인의 표가 요청 표보다 새로우면
 *      그 요청은 `stableRead` 가 어차피 다시 읽는다).
 *   ⓒ 같은 표로 만드는 중이면 함께 기다린다.
 *   ⓓ 자기 점검(`RACK_SELF_CHECK=1` — 랙 시험 전부)은 캐시에서 꺼낼 때마다 새로 만든 색인과 키 집합을 대조한다(번호를 올리지 않는 원장 쓰기 경로가 생기면 던진다).
 *   ⓔ 꺼내기 **앞**에 시리얼 기록 다시 채우기를 시도한다(`R.retrySeenBackfill` — 때가 되었을 때만). 14회차 R14L-1(재현): 그 시도가 `corpSerials` 안에만 있어,
 *      캐시가 맞는 동안(쓰기가 없는 법인) 열 때 채우기에 실패한 원장이 영영 다시 채워지지 않았다 — 판에만 남은 옛 시리얼이 22분 넘게 조회 계정에 원문으로 나갔다.
 *      자기 점검이 `corpSerials` 를 불러 다시 채우기를 대신 돌렸으므로 시험은 자기 점검을 끄고 본다.
 *   ⓕ 상한(`CORP_IDX_MAX` — 색인의 **고유 키 + 원문 꼴 항목** 합 · 메모리는 키 길이 · 글자에 따라 약 8~36MB, 한글 64자 키 최악 약 49MB — 아래 실측)을 넘으면 오래 쓰지 않은 법인부터 버리되, 부르는 쪽이 이 요청에서 읽는다고 알린 법인(`keep`)은 버리지 않고
 *      그래도 넘으면 **새 것을 담지 않는다**. 14회차 R14L-2(재현): 목록 하나가 법인 전부를 차례로 만들며 상한을 넘으면 같은 요청이 먼저 만든 법인부터 버려(순환 접근 > 용량)
 *      목록마다 거의 모든 법인을 다시 만들었다 — 담는 쪽을 고정하면 목록은 담긴 법인을 계속 꺼내고 나머지만 만든다. 법인 하나가 상한을 혼자 넘으면 담지 않는다.
 *      (13회차 판은 원문과 기록 키를 두 번 세어 고유 시리얼 약 10만에서 넘었다.)
 *   ⓖ 늦게 끝난 만들기가 더 새 표의 항목을 덮지 않는다(14회차 R14L-4 — 다음 요청이 같은 색인을 한 번 더 만들었다 · 노출은 없음).
 */
export const CORP_IDX_MAX = 150_000;   // 단위 = 고유 키 + 원문 꼴 항목(`corpIdxUnits`). 16회차 반증 실측(색인만 · 전역 판정 캐시 TAG_OK 제외 · 진짜 무작위 키 · 상한에서):
                                       //   구조적 시리얼 8~10MB · 무작위 7자 약 25MB · 12~20자 27~28MB · 64자(입력 상한) 법인 30곳 약 36MB · 한글 64자(두 바이트 글자) 39~49MB · 짧은 구분자 키 21~26MB.
                                       //   15회차 서술 '일반 키 8~25MB' 는 7자 키 한 가지로 넓혀 적은 것이었다(K16-8 — 64자는 넘는다). 상한은 키 **수** 단위라 메모리는 키 길이 · 글자에 따른다
                                       //   (바이트 단위 상한은 하지 않았다 — 운영 규모는 상한의 약 1/75 · rack.md 16회차 '타협한 것'). 혼자 넘는 법인은 담지 않아 요청마다 다시 만든다(X15-6)
let _corpIdxMax = CORP_IDX_MAX;
const _corpIdx = new Map();        // 법인 → { label, idx, n }  (Map 순서 = 최근 사용 순 · n = 그 색인의 단위 `corpIdxUnits`)
const _corpIdxBuild = new Map();   // 법인 → { label, p }
let _corpIdxN = 0;
let _corpIdxBuilds = 0;            // 만든 횟수(시험 · 진단)
/**
 * 캐시 상한에 세는 단위 — 색인의 고유 키 + 짧은 키의 원문 꼴(shapes) 항목(15회차 X15-5: 키만 세면 4~5자 구분자 키가 많은 법인의 색인이 상한의 2~2.6배 메모리를 쥐었다 —
 *   반증 실측 색인만 45~57MB). 앞머리 색인(heads)은 키의 앞 세 글자라 키 수를 넘지 않으므로 키 수로 묶인다.
 */
export function corpIdxUnits(idx) {
  let n = idx.set.size;
  for (const g of idx.shapes.values()) n += g.size;
  return n;
}
/** 두 색인이 같은가 — 키 집합과 **짧은 키의 원문 꼴(shapes)** 까지(15회차 T15-L2: 키만 보면 'A-101' 같은 짧은 구분자 시리얼의 꼴이 옛것인 캐시를 자기 점검이 못 봤다 — 그 꼴은 원문이 있을 때만 가린다). */
function sameTagIndex(a, b) {
  if (a.set.size !== b.set.size || a.shapes.size !== b.shapes.size) return false;
  for (const k of a.set) if (!b.set.has(k)) return false;
  for (const [k, g] of a.shapes) { const h = b.shapes.get(k); if (!h || h.size !== g.size) return false; for (const x of g) if (!h.has(x)) return false; }
  return true;
}
/** 표 a 가 b 보다 옛것인가 — 표는 '핸들.전 법인 번호.그 법인 번호' 이고 세 수는 시간에 따라 줄지 않으므로 앞에서부터 수로 견준다. */
function labelOlder(a, b) {
  const x = String(a).split('.').map(Number); const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0; }
  return false;
}
function corpIdxStore(c, label, idx, keep) {
  const old = _corpIdx.get(c);
  if (old && labelOlder(label, old.label)) return;   // ⓖ 더 새 표가 이미 있다
  if (old) { _corpIdxN -= old.n; _corpIdx.delete(c); }
  const n = corpIdxUnits(idx);
  if (n > _corpIdxMax) return;   // ⓕ 혼자 상한을 넘는 법인은 담지 않는다
  _corpIdx.set(c, { label, idx, n }); _corpIdxN += n;
  if (_corpIdxN <= _corpIdxMax) return;
  for (const [k, v] of _corpIdx) {   // 오래 쓰지 않은 것부터 — 이 요청이 읽는 법인 · 방금 담은 것은 빼고
    if (_corpIdxN <= _corpIdxMax) return;
    if (k === c || keep?.has(k)) continue;
    _corpIdx.delete(k); _corpIdxN -= v.n;
  }
  if (_corpIdxN > _corpIdxMax) { _corpIdx.delete(c); _corpIdxN -= n; }   // 남은 것이 모두 이 요청 몫 — 새 것을 담지 않는다(담긴 쪽을 고정)
}
export async function corpSerialIndex(corpId, opts = {}) { return (await corpSerialIndexL(corpId, opts)).idx; }
/** `corpSerialIndex` 와 같고 그 색인의 법인 표(label)를 함께 — 합친 색인 캐시(`ledgerSerialIndex`)가 열쇠로 쓴다(20회차 R20L-1). */
async function corpSerialIndexL(corpId, { label = null, pause = null, keep = null } = {}) {
  const c = String(corpId || '');
  await R.retrySeenBackfill();   // ⓔ 꺼내기 앞(성공하면 모든 법인 번호가 올라 이 요청은 stableRead 가 다시 읽는다)
  const want = label ?? R.ledgerCorpLabel(c);
  const hit = _corpIdx.get(c);
  if (hit && hit.label === want) {
    _corpIdx.delete(c); _corpIdx.set(c, hit);   // 최근 사용으로
    if (process.env.RACK_SELF_CHECK === '1') {
      const fresh = corpTagIndexOf(await R.corpSerials(c));
      if (R.ledgerCorpLabel(c) === want && !sameTagIndex(fresh, hit.idx)) {
        throw new Error('[rack-material] 자기 점검: 법인 시리얼 색인 캐시가 원장과 다르다(원장 쓰기 번호를 올리지 않은 쓰기 · 표를 시리얼 읽기 뒤에 잡음)');
      }
    }
    return { idx: hit.idx, label: hit.label };
  }
  const b = _corpIdxBuild.get(c);
  if (b && b.label === want) return { idx: await b.p, label: b.label };
  const now = R.ledgerCorpLabel(c);   // 시리얼을 읽기 **앞**의 표(ⓐ)
  _corpIdxBuilds += 1;
  const p = (async () => {
    const serials = await R.corpSerials(c, { pause });
    const idx = pause ? await corpTagIndexOfAsync(serials, pause) : corpTagIndexOf(serials);
    corpIdxStore(c, now, idx, keep);
    return idx;
  })();
  _corpIdxBuild.set(c, { label: now, p });
  try { return { idx: await p, label: now }; } finally { if (_corpIdxBuild.get(c)?.p === p) _corpIdxBuild.delete(c); }
}
/**
 * 전 법인 원장 시리얼을 하나로 합친 색인(19회차 반증 S19-2 — 재현: 조회 계정 판본은 그 법인 원장의 시리얼로만 가려, **다른 법인 원장에만 있는** 시리얼(등록부에 없는
 *   스위치 · 스토리지 등)이 이 법인 글에 적혀 있으면 범위 계정에 원문으로 나갔다. 랙 종류 이름은 이미 전 법인 시리얼로 가렸다 — 6회차 F1).
 *   법인마다의 색인(`corpSerialIndexL` — 캐시 · 법인 표)을 합친다. 색인 여럿을 그대로 넘기지 않는 까닭은 `mergeTagIndexes` 머리말(실측).
 * 캐시(20회차 R20L-1 — 재현): 합친 것은 한 칸 · 열쇠 = **법인 목록 + 법인마다의 표(label)**. 19회차 판은 열쇠가 법인 색인 **객체**라, 법인 색인 합이 `CORP_IDX_MAX` 를 넘어
 *   캐시에 담기지 못한 법인(ⓕ)은 요청마다 새 객체로 다시 만들어지고 합치기도 요청마다 다시 돌았다(법인 6 × 3만 대: 판 목록 4~6 → 262~339ms · 전산실 101~120 → 438~598ms).
 *   표가 그대로면 법인 색인을 꺼내지 않고 합친 것을 돌려준다 — 그 앞에서 시리얼 기록 다시 채우기(ⓔ)는 늘 부르고, 자기 점검(ⓓ)은 합친 것을 새로 만든 것과 대조한다.
 *   쓰기 하나 뒤의 비용 = 그 법인 색인(캐시에 있으면 그것만) 다시 만들기 + 합치기(키 수에 비례 · 4,096개마다 양보).
 *   늦게 끝난 합치기는 더 새 표의 캐시를 덮지 않는다(ⓖ 와 같은 규칙). 메모리: 법인 색인 캐시와 같은 키를 한 벌 더 든다(캐시 상한 `CORP_IDX_MAX` 밖 — 한 칸).
 * @param {string[]} corpIds  원장 법인 전부(`R.ledgerCorpIds()`)
 * @param {{labelOf?:((c:string)=>string)|null, pause?:Function|null, keep?:Set<string>|null}} [o]
 */
let _allIdx = null;     // { ids, labels, idx } — ids = 법인 목록 글 · labels = 법인마다 그 색인의 표
let _allBuild = null;   // { ids, labels, p }
let _allBuilds = 0;     // 시험 · 진단 — 합치기를 실제로 돈 수
const sameLabels = (a, b) => !!a && a.length === b.length && a.every((x, i) => x === b[i]);
export async function ledgerSerialIndex(corpIds, { labelOf = null, pause = null, keep = null } = {}) {
  const ids = [...new Set((corpIds || []).map((c) => String(c || '')))].sort();
  const idsKey = ids.join('\u0000');
  await R.retrySeenBackfill();   // ⓔ 합친 캐시를 쓰더라도 건너뛰지 않는다(19회차 첫 판이 건너뛰었다 — 시험이 잡았다)
  const want = ids.map((c) => (labelOf ? labelOf(c) : null) ?? R.ledgerCorpLabel(c));
  if (_allIdx && _allIdx.ids === idsKey && sameLabels(_allIdx.labels, want)) {
    if (process.env.RACK_SELF_CHECK === '1') {
      const fresh = await mergeTagIndexes(await Promise.all(ids.map(async (c) => corpTagIndexOf(await R.corpSerials(c)))), null);
      if (sameLabels(ids.map((c) => R.ledgerCorpLabel(c)), want) && !sameTagIndex(fresh, _allIdx.idx)) {
        throw new Error('[rack-material] 자기 점검: 합친 시리얼 색인 캐시가 원장과 다르다(원장 쓰기 번호를 올리지 않은 쓰기)');
      }
    }
    return _allIdx.idx;
  }
  if (_allBuild && _allBuild.ids === idsKey && sameLabels(_allBuild.labels, want)) return _allBuild.p;
  const parts = []; const labels = [];
  for (let i = 0; i < ids.length; i += 1) {
    const r = await corpSerialIndexL(ids[i], { label: want[i], pause, keep });
    parts.push(r.idx); labels.push(r.label);
  }
  _allBuilds += 1;
  const p = mergeTagIndexes(parts, pause).then((idx) => {
    // ⓖ 늦게 끝난 합치기가 더 새 표의 캐시를 덮지 않게(같은 법인 목록에서 어느 법인이든 더 옛 표면 담지 않는다)
    if (!(_allIdx && _allIdx.ids === idsKey && labels.some((l, i) => labelOlder(l, _allIdx.labels[i])))) _allIdx = { ids: idsKey, labels, idx };
    return idx;
  });
  _allBuild = { ids: idsKey, labels: want, p };
  try { return await p; } finally { if (_allBuild && _allBuild.p === p) _allBuild = null; }
}
/** 시험 전용 — 합친 색인을 실제로 합친 수. */
export const _allIdxBuildsForTest = () => _allBuilds;
/** 시험 전용 — 법인 시리얼 색인 캐시 상태. */
export function _corpIdxStateForTest() { return { corps: [..._corpIdx.keys()], labels: Object.fromEntries([..._corpIdx].map(([k, v]) => [k, v.label])), n: _corpIdxN, building: _corpIdxBuild.size, builds: _corpIdxBuilds }; }
/** 시험 전용 — 캐시 상한(시리얼 합)을 바꾼다(없으면 기본). */
export function _setCorpIdxMaxForTest(n = null) { _corpIdxMax = n ?? CORP_IDX_MAX; }

/** 테스트 전용 — 색인 캐시를 버린다. */
let _lastAbsorbComplete = null;   // 시험용 — 마지막 운영 흡수가 '지금 값 전부' 로 넘긴 종류(20회차 변이 '흡수 partial 무시' 가 살아남아 배선을 직접 본다)
export const _lastAbsorbCompleteForTest = () => _lastAbsorbComplete;
export function _dropAllIdxForTest() { _allIdx = null; _allBuild = null; }   // 합친 색인 캐시만(법인 색인 캐시는 그대로) — 14 · 15회차 '연쇄 없음' 검사를 20회차 뒤에도 보려고
export function _dropIndexForTest() { _ix = null; _ixBuild = null; _corpIdx.clear(); _corpIdxBuild.clear(); _corpIdxN = 0; _allIdx = null; _allBuild = null; }

// ───────────────────────── 주기 흡수 ─────────────────────────
/**
 * 아무도 랙 도구를 열지 않아도 등록부의 재료를 기록에 남긴다 — 서버가 등록부에 있는 동안 한 번이라도 흡수되면, 뒤에 지워지거나 엣지 목록이 비어도 가린다.
 *  · 원장 파일(rack.db)이 **있을 때만** 돈다 — 랙 실장도를 쓰지 않는 포탈(엣지 등)에 파일을 만들지 않는다(없음은 ENOENT 로만 판정 — 134회차 규약).
 *  · 재진입하지 않는다 · 한 번이 `WATCH_DEADLINE_MS` 를 넘으면 그 회차의 표식을 풀어 다음 회차가 돌 수 있게 한다(끝나지 않는 회차가 표식을 영원히 붙잡지 않게).
 *  · 실패는 경고만(같은 사유는 한 번) — 조회 요청이 그 자리에서 다시 흡수하므로 가림이 이 작업에 기대지 않는다.
 */
export const WATCH_EVERY_MS = 60_000;
const WATCH_DEADLINE_MS = 5 * 60_000;
let _watchTimer = null;
let _watchRunning = 0;
let _watchLastWarn = '';
export async function materialWatchTick({ fileExists = defaultFileExists } = {}) {
  if (_watchRunning && Date.now() - _watchRunning < WATCH_DEADLINE_MS) return { skipped: 'running' };
  _watchRunning = Date.now();
  const mine = _watchRunning;
  try {
    if (!(await fileExists(R.rackDbFile()))) return { skipped: 'no-ledger' };
    const gen = await absorbFleet(null, { forceInv: true });   // 차례가 온 뒤에 등록부를 읽는다(기다리는 요청과 함께 탄다)
    _watchLastWarn = '';
    return { gen };
  } catch (e) {
    const why = String(e?.message || e).slice(0, 200);
    if (why !== _watchLastWarn) { _watchLastWarn = why; console.warn('[rack-material] 가림 재료를 주기적으로 흡수하지 못했습니다(조회 때 다시 흡수합니다):', why); }
    return { error: why };
  } finally { if (_watchRunning === mine) _watchRunning = 0; }
}
async function defaultFileExists(file) {
  try { await fs.promises.stat(file); return true; } catch (e) { if (e?.code === 'ENOENT') return false; throw e; }
}
/** 포탈 시작 때 한 번 부른다(index.js). 두 번 불러도 하나만 돈다. */
export function startMaterialWatch() {
  if (_watchTimer) return;
  _watchTimer = setInterval(() => { materialWatchTick().catch(() => {}); }, WATCH_EVERY_MS);
  _watchTimer.unref?.();
  setTimeout(() => { materialWatchTick().catch(() => {}); }, 15_000).unref?.();   // 첫 회차 — 시작 직후의 부하를 피해 조금 뒤
}
export function stopMaterialWatch() { if (_watchTimer) { clearInterval(_watchTimer); _watchTimer = null; } }
