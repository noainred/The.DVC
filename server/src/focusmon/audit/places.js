/**
 * 서버 집중 모니터링 디스크 점검 — **포탈 파일이 있을 수 있는 곳** 목록(rec.places · 묶음 C 통합 반증 3차 — 위치 기억을 다시 짬).
 *
 * 왜 목록 하나인가: 위치를 칸으로 나눠 기억했더니(반증 3차의 lastDir 한 칸 → 통합 반증 2차의 확인 lastDir + 의심 stopDir 두 칸) 회차마다 새 결함이 나왔다 —
 *   칸이 덮여 앞 곳을 잊고(두 번 연속 실패한 설치), 결과를 못 받아 세운 칸을 늦게 온 결과가 거두지 못하고, 같은 곳이 두 칸에 서고(설치함 · 준비 안 됨),
 *   접속 준비 + 디스크 점검 갈래는 규칙을 따르지 않았다(통합 반증 3차 new 1 · 2 · 4 · 9). 이제 곳마다 한 줄인 목록 하나를 **이 파일의 함수로만** 바꾸고 읽는다.
 *
 * 한 줄 = {dir, at, how, from?, runIds?, kept?}. how(근거 — 센 순서):
 *   'seen'  설치 성공 · 확인(from 'install') 또는 준비 확인이 두 파일 가운데 하나라도 봄(from 'ready')
 *   'files' 실패한 설치가 파일 단계에 들어섬(엣지 install.touched 'files' · 옛 엣지는 멈춘 단계 4 files · 5 sudoers)
 *   'dir'   실패한 설치가 지정 디렉터리를 만들기 시작함(파일은 놓기 전 — 빈 폴더 + 표지뿐일 수 있다)
 *   'cut'   설치 파일을 돌리기 시작한 뒤 세션이 끊기거나 시한에 걸림(결과는 받았지만 원격이 어디까지 했는지 모름)
 *   'lost'  결과를 받지 못함(배달 안 됨은 빼고 — 그 작업들의 runId 를 둔다(runIds — 같은 곳에서 거듭 lost 면 모두 · 통합 반증 4차 N3):
 *           늦게 온 결과는 자기 runId 만 거두고, 남은 runId 가 없을 때만 줄이 빠진다 — 그 뒤 실제 결과로 다시 적는다)
 * kept(남김 표지 — 통합 반증 5차 new-1 · 6차 · 7차에서 다시 짬): 다시 설치의 옛 위치 정리가 그곳에서 포탈 판과 다른 파일(판본이 다름 · 심링크 · 지우지 못함)을 두고 왔다.
 *   true = 그곳에 남겼음이 결과로 정해졌다(노드가 그 디렉터리를 말함 · 또는 그 작업의 옛 위치가 하나뿐 — 7차 d7-2). 줄의 근거를 'files' 아래로 두지 않는다
 *     (늦게 온 '놓지 않음' 결과가 그 줄을 거두지 못하게 · 6차 new6-1) ·
 *   'maybe' = 어디에 남겼는지 결과로 가를 수 없었다(옛 노드 · 남긴 수와 곳이 어긋남 — 6차 new6-3 · 깨끗이 지운 곳에 단정하지 않는다). 앞선 true 도 maybe 로 바꾼다
 *     (7차 new7-1 S11 — 그 사이 손으로 정리했을 수 있다: 가장 최근 결과가 가를 수 없으면 가를 수 없다고 말한다).
 *   keptAt = 표지를 마지막으로 정한 시각(다시 본 차례 — 7차 new7-2 · 앞선 표지들보다 뒤 — 8차 new8-1: 미래 값이 있어도 차례가 돈다 ·
 *     안전한 정수만 — 넘는 값(손으로 고친 상태)은 읽지 않고, 새 값이 넘으면 표지 곳의 차례를 1, 2, … 로 다시 매긴다: 9차 new9-1 — 2^53 위에서는 +1 이 같은 값이라 차례가 멈췄다).
 *   두 역할을 가른다(6차 new6-2): 화면을 여는 옛 위치(oldDirsOf — 행 oldDirs · moves · '옛 위치 정리(다시 설치)')에서는 뺀다 — 다시 설치해도 같은 판정으로 또 두므로
 *   (예전엔 정리 결과가 모두 아니면 전무라 그 서버에 '옛 위치 정리(다시 설치)' 가 끝없이 열렸고, 일괄 설치가 매번 동작 중인 서버에 root 설치를 되풀이했다).
 *   작업이 정리할 곳(cleanDirsOf — 접수)에는 **표지 없는 옛 위치가 없을 때만** 넣는다(7차 new7-1 — 한 작업에 섞으면 옛 노드의 '모두 아니면 전무' 가 표지 곳의 남김을
 *   깨끗한 곳에까지 퍼뜨렸다 · 떠나는 준비 상태의 위치는 표지가 있어도 정리하고 섞음으로 세지 않는다 — 8차 new8-2 · 9차 new9-2) · 가장 오래 다시 보지 않은 곳부터
 *   (keptAt — 상한 3 · 7차 new7-2: 예전엔 목록 순서라 넷째 곳은 영영 다시 보지 않았다). 정리할 곳 · 기다리는 표지 곳 · 그 까닭은 한 함수(cleanPlanOf — 행 keptWait · 9차).
 *   그 작업(판본 맞춤 · 옮김 · 행의 '남김 곳 다시 보기')이 다시 보고, 손으로 정리했으면 잊는다.
 *   표지는 포탈이 그곳에 다시 손댄 기록(그곳의 설치 · 결과 없는 설치)이 풀고, 준비 확인의 관측(seen · ready)으로는 풀지 않는다(남긴 파일을 보고 다시 열면 같은 고리).
 *   지우는 것은 다른 줄과 같다 — 그곳에서 두 파일 없음으로 끝난 제거 · 그곳에 남긴 것 없이 끝난 옛 위치 정리 · 의심 줄이면 준비 확인의 없음.
 * 같은 곳의 새 기록: 센 쪽을 남긴다 — 새 근거가 약하면 그 줄은 그대로(실패한 다시 설치가 확인된 곳을 의심으로 낮추거나 '본 시각' 을 바꾸지 않는다).
 * 지움(그곳에 포탈 파일이 없다는 증거만 — 지우는 함수는 forgetPlace 하나):
 *   · 그곳에서 두 파일 없음으로 끝난 제거(지우려다 못 지운 것 rmfail 없이 — 남은 sudoers 가 그곳 실행 파일을 가리킬 수 있다 · 반증 4차 uninstall4-2)
 *   · 그곳을 옛 위치로 넘겨받아 그곳에 남긴 것 없이 끝난 설치 파일(노드 결과 ok · check — 새 sudoers 가 옛 줄을 덮는다 · 실패한 설치의 oldKeep 0 은 정리했다는 뜻이 아니다 ·
 *     디렉터리마다 판정 — 노드가 남긴 곳(oldKeepDirs)을 싣는다 · 옛 노드는 모두 아니면 전무)
 *   · 설치 · 점검의 준비 확인이 그곳에서 두 파일과 그 디렉터리까지 모두 없음을 끝까지 본 **의심 줄**(디렉터리가 남았으면 둔다 — 'dir' · 'cut' 이 기억하려던 빈 폴더 · 4차 N4 ·
 *     확인된 줄은 지우지 않는다 — 손으로 파일만 지운 곳에 포탈 sudoers 가 남을 수 있다 ·
 *     제거 작업의 준비 줄은 여기서 보지 않는다 — 제거 갈래가 rmfail 까지 보고 정한다)
 * 상한 PLACES_MAX — 넘으면 의심 줄 가운데 가장 약한 근거(lost < cut < dir < files), 같으면 가장 오래된 줄을 버린다(방금 적은 줄도 후보 —
 *   통합 반증 4차 N2: 예전엔 새 줄을 빼고 골라 확인된 줄이 밀려났다). 의심 줄이 없으면 가장 오래된 확인된 줄. 표지 곳은 근거를 'files' 아래로
 *   보지 않는다(10차 suspect10-1 — 남긴 파일을 아는 곳이 약한 근거로 먼저 밀려나지 않게). 실제로는 한 서버에 한두 곳.
 * 준비 확인 후보(dirCandidates)에는 의심 줄을 넣지 않는다 — 후보 3칸(옛 엣지 상한)에서 기본 경로가 밀려났다(통합 반증 3차 new 3). 의심 줄 · 표지 곳은 제거 · 다시 설치의 옛 위치 정리가 본다.
 */
import { dirIssue } from './bundle.js';

export const PLACE_HOW = Object.freeze(['seen', 'files', 'dir', 'cut', 'lost']);
export const PLACE_FROM = Object.freeze(['install', 'ready']);
export const PLACES_MAX = 6;
/** 다시 설치가 한 번에 정리하는 옛 위치 수(설치 파일 oldClean · 엣지 정제 slice(0, 3) 과 같다). */
export const OLD_DIRS_MAX = 3;
/** lost 줄 하나가 들고 있는 작업 runId 수(같은 곳의 결과 없는 작업이 이보다 많으면 가장 오래된 것부터 잊는다 — 그 작업의 늦은 결과는 줄을 거두지 못한다). */
export const LOST_IDS_MAX = 4;
const RANK = Object.freeze({ seen: 5, files: 4, dir: 3, cut: 2, lost: 1 });
const okDir = (d) => typeof d === 'string' && !dirIssue(d);
/** 남김 표지 값(통합 반증 6차 new6-3) — true(노드가 그 디렉터리를 말함) · 'maybe'(어디에 남겼는지 모름). 그 밖은 표지 없음. */
export const KEPT_VALUES = Object.freeze([true, 'maybe']);
const keptOf = (v) => (KEPT_VALUES.includes(v) ? v : null);
const idsOf = (v) => [...new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x).map((x) => x.slice(0, 40)))].slice(0, LOST_IDS_MAX);

/** 상태 칸 places 를 검사해 읽는다(상태 파일은 손으로 고칠 수 있다 — 규칙 밖 줄 · 겹친 곳은 버린다). 늘 새 배열. */
export function placesOf(rec) {
  const v = rec && typeof rec === 'object' && Array.isArray(rec.places) ? rec.places : [];
  const out = [];
  for (const p of v.slice(0, PLACES_MAX * 2)) {
    if (!p || typeof p !== 'object' || !okDir(p.dir) || !PLACE_HOW.includes(p.how) || out.some((x) => x.dir === p.dir)) continue;
    const row = { dir: p.dir, at: Number.isFinite(Number(p.at)) ? Number(p.at) : 0, how: p.how };
    if (p.how === 'seen') row.from = PLACE_FROM.includes(p.from) ? p.from : null;
    if (p.how === 'lost') { const ids = idsOf(p.runIds); if (ids.length) row.runIds = ids; }
    if (keptOf(p.kept)) { row.kept = p.kept; const ka = Number(p.keptAt); if (Number.isSafeInteger(ka) && ka > 0) row.keptAt = ka; }   // 9차 new9-1: 안전한 정수만
    out.push(row);
    if (out.length >= PLACES_MAX) break;
  }
  return out;
}

/** 한 곳을 적는다(맨 앞 — 가장 최근에 바뀐 곳). 같은 곳의 더 센 근거가 이미 있으면 그대로 둔다. */
export function notePlace(rec, { dir, how, at, from = null, runId = null }) {
  if (!rec || typeof rec !== 'object' || !okDir(dir) || !PLACE_HOW.includes(how)) return rec;
  const cur = placesOf(rec);
  const old = cur.find((x) => x.dir === dir);
  // 남김 표지(kept)는 준비 확인의 관측(seen · ready)으로는 풀지 않는다 — 포탈이 그곳에 다시 손댄 기록만 푼다(통합 반증 5차 new-1)
  const keepKept = !!keptOf(old?.kept) && how === 'seen' && from === 'ready';
  if (old && RANK[old.how] > RANK[how]) { rec.places = keepKept ? cur : cur.map((x) => (x === old ? unkept(x) : x)); return rec; }
  const row = { dir, at: Number.isFinite(Number(at)) ? Number(at) : 0, how };
  if (how === 'seen') row.from = PLACE_FROM.includes(from) ? from : null;
  if (how === 'lost') {   // 같은 곳의 앞 lost 작업도 잇는다(통합 반증 4차 N3 — 뒤 작업의 늦은 '놓지 않음' 결과가 앞 작업의 의심까지 지우지 않게)
    const ids = idsOf([runId, ...(old && old.how === 'lost' ? old.runIds || [] : [])]);
    if (ids.length) row.runIds = ids;
  }
  if (keepKept) { row.kept = old.kept; if (old.keptAt) row.keptAt = old.keptAt; }
  const next = [row, ...cur.filter((x) => x.dir !== dir)];
  while (next.length > PLACES_MAX) {
    // 의심 줄 가운데 가장 약한 근거 · 같으면 가장 오래된 줄(뒤에서부터 보고 더 약할 때만 바꾼다 — 방금 적은 줄도 후보) → 의심 줄이 없으면 가장 오래된 확인된 줄.
    //   표지 곳은 근거를 'files' 아래로 보지 않는다(10차 suspect10-1 — maybe 표지는 근거를 올리지 않아 cut · lost 표지 곳이 먼저 밀려나 남긴 파일을 잊었다 · true 는 markKept 가 이미 'files')
    let i = -1;
    for (let k = next.length - 1; k >= 0; k--) if (next[k].how !== 'seen' && (i < 0 || holdRank(next[k]) < holdRank(next[i]))) i = k;
    next.splice(i >= 0 ? i : next.length - 1, 1);
  }
  rec.places = next;
  return rec;
}

/** 상한에서 남길 힘 — 근거 순서(RANK) · 표지 곳은 'files' 이상(그곳에 남긴 파일이 있다 — 10차 suspect10-1). */
const holdRank = (x) => (x.kept ? Math.max(RANK[x.how], RANK.files) : RANK[x.how]);
const unkept = (x) => { const y = { ...x }; delete y.kept; delete y.keptAt; return y; };

/**
 * 다시 설치의 옛 위치 정리가 그곳에 남긴 것이 있다 — 남김 표지(통합 반증 5차 new-1 · 6차). 목록에 없던 곳(준비 상태의 위치였던 곳)은 'files' 로 적고 단다
 * (남긴 파일이 포탈 판이 아닐 수 있어도 포탈 sudoers 가 가리킬 수 있는 곳이다).
 *  sure(그곳에 남겼음이 결과로 정해짐 — 노드가 그 디렉터리를 말했거나 그 작업의 옛 위치가 하나뿐: 8차 d8-1): 표지 true · 근거가 'files' 보다 약하면(dir · cut · lost)
 *    'files' 로 올리고 lost 작업(runIds)을 뗀다 — 늦게 온 '놓지 않음' 결과가 dropLost 로 그 줄을 통째로 지워 남긴 파일을 잊었다(6차 new6-1).
 *  sure 가 아니면(어디에 남겼는지 결과로 가를 수 없음) 'maybe' — 근거는 그대로 · 앞선 true 도 maybe 로(7차 new7-1 S11 — 그 사이 손으로 정리했을 수 있다).
 *  keptAt = at — 다만 앞선 표지들의 keptAt 보다 뒤(가장 큰 값 + 1 이상 · 8차 new8-1: 시계가 뒤로 가거나 손으로 고친 미래 값이 있으면
 *    새로 다시 본 곳이 그곳보다 앞에 서서 그곳을 영영 다시 보지 못했다). 그 값이 안전한 정수를 넘으면 다른 표지 곳의 차례를 지금 순서대로 1, 2, … 로 다시 매기고
 *    이 곳을 그 뒤로(9차 new9-1 — 2^53 위에서는 +1 이 같은 값이라 차례가 멈췄다). cleanPlanOf 가 가장 오래 다시 보지 않은 곳부터 넣는다(7차 new7-2).
 *    한 결과에서 여러 곳을 달면 단 순서(작업의 옛 위치 순서)대로 커진다.
 */
export function markKept(rec, dir, at, sure = true) {
  if (!rec || typeof rec !== 'object' || !okDir(dir)) return rec;
  if (!placesOf(rec).some((x) => x.dir === dir)) notePlace(rec, { dir, how: 'files', at });
  let ps = placesOf(rec);
  const t = Number(at);
  let ka = Number.isFinite(t) && t > 0 ? Math.max(t, ps.reduce((m, x) => Math.max(m, x.keptAt || 0), 0) + 1) : null;
  if (ka !== null && !Number.isSafeInteger(ka)) {   // 9차 new9-1: 차례를 다시 매긴다(지금 순서 그대로 · 이 곳은 그 뒤)
    const order = keptOrder(ps, (x) => x.dir !== dir);
    const rank = new Map(order.map((x, k) => [x.dir, k + 1]));
    ps = ps.map((x) => (rank.has(x.dir) ? { ...x, keptAt: rank.get(x.dir) } : x));
    ka = order.length + 1;
  }
  rec.places = ps.map((x) => {
    if (x.dir !== dir) return x;
    const y = { ...x, kept: sure ? true : 'maybe' };
    if (ka !== null) y.keptAt = ka;
    if (sure && RANK[y.how] < RANK.files) { y.how = 'files'; y.at = Number.isFinite(Number(at)) ? Number(at) : y.at; delete y.runIds; }
    return y;
  });
  return rec;
}

/** 한 곳을 지운다(그곳에 포탈 파일이 없다는 증거가 있을 때만 — 위 '지움'). */
export function forgetPlace(rec, dir) {
  if (!rec || typeof rec !== 'object' || typeof dir !== 'string') return rec;
  rec.places = placesOf(rec).filter((x) => x.dir !== dir);
  return rec;
}

/** 의심 줄만 지운다(준비 확인이 그곳에서 두 파일 모두 없음을 끝까지 봤을 때). */
export function forgetDoubt(rec, dir) {
  if (!rec || typeof rec !== 'object' || typeof dir !== 'string') return rec;
  rec.places = placesOf(rec).filter((x) => x.dir !== dir || x.how === 'seen');
  return rec;
}

/**
 * 결과를 못 받아 적은 줄에서 그 작업을 거둔다 — 늦게 온 결과를 반영하기 전에(통합 반증 3차 new 1). 그 줄에 다른 작업(runIds)이 남으면 줄은 둔다(4차 N3).
 *  어느 작업의 결과든 부른다(접속 준비 + 점검이 설치 칸 없이 끝난 결과 — 인증 실패 · 점검 건너뜀 — 도 그 디렉터리에 손대지 않았다 · 4차 N1).
 */
export function dropLost(rec, runId) {
  if (!rec || typeof rec !== 'object' || typeof runId !== 'string' || !runId) return rec;
  rec.places = placesOf(rec).flatMap((x) => {
    if (x.how !== 'lost' || !(x.runIds || []).includes(runId)) return [x];
    const ids = x.runIds.filter((y) => y !== runId);
    return ids.length ? [{ ...x, runIds: ids }] : [];
  });
  return rec;
}

/**
 * places 칸이 없는 상태 파일(이 칸은 v3.82.0 부터 — 그 전 모든 판)을 읽을 때 한 번 채운다. 마지막 설치가 그 뒤 같은 디렉터리에서 '지움 확인(ok)' 으로 끝난
 *  제거로 비워지지 않았으면: 성공 · 확인 = 확인된 곳(지금 위치를 모를 때만) · 결과 없음(배달 안 됨 빼고) = lost · 실패한 설치의 단계 4 이상 = files
 *  (살아 있는 결과의 옛 엣지 규칙과 같다 — 통합 반증 4차 N7). 그다음 준비 상태의 위치(rec.dir · 준비 확인)를 확인된 곳으로(맨 앞).
 *  채울 것이 없으면 빈 목록(다시 채우지 않는다).
 */
export function migratePlaces(rec) {
  if (!rec || typeof rec !== 'object' || rec.places !== undefined) return rec;
  rec.places = [];
  const li = rec.lastInstall && typeof rec.lastInstall === 'object' ? rec.lastInstall : null;
  const lu = rec.lastUninstall && typeof rec.lastUninstall === 'object' ? rec.lastUninstall : null;
  const clearedAfter = !!(li && lu && (Number(lu.at) || 0) > (Number(li.at) || 0) && lu.code === 'ok' && lu.dir === li.dir);
  if (li && okDir(li.dir) && !clearedAfter) {
    const at = Number(li.at) || 0;
    if (li.ok === true) { if (!okDir(rec.dir)) notePlace(rec, { dir: li.dir, how: 'seen', at, from: 'install' }); }
    else if (li.code === 'lost') { if (li.why !== 'undelivered') notePlace(rec, { dir: li.dir, how: 'lost', at }); }
    else if (Number(li.step) >= 4) notePlace(rec, { dir: li.dir, how: 'files', at });
  }
  if (okDir(rec.dir)) notePlace(rec, { dir: rec.dir, how: 'seen', at: Number(rec.at) || 0, from: 'ready' });
  return rec;
}

/** 제거가 겨눌 디렉터리 근거(화면 글 — 웹 focusMonAuditInstallText.js UNINSTALL_BASIS_TEXT 와 1:1). */
export const UNINSTALL_BASIS = Object.freeze(['here', 'last', 'stop', 'settings']);
/**
 * 제거가 겨눌 디렉터리 + 근거(판정 코어 하나 — requestUninstall 과 행 응답 unTarget 이 같은 함수 · 화면은 행의 값을 그대로 쓴다).
 *  · 확인된 곳(seen — 가장 최근)이 있으면 그곳 — 지금 준비 상태의 위치(rec.dir)와 같으면 'here', 다르면 'last'.
 *  · 없으면 의심 곳(가장 최근 — 'stop' · how 로 까닭) → 준비 상태의 위치('here') → 남김 표지 곳(kept — 같은 순서) → 설정의 설치 디렉터리('settings') → 모름({dir:null, basis:null}).
 *    남김 표지 곳은 표지 없는 곳 · 준비 상태의 위치 뒤다(통합 반증 5차 new-1 — 그곳의 제거는 또 남기므로 앞에 서면 다른 곳에 닿지 못한다).
 *    단 표지 곳이 곧 준비 상태의 위치면(동작 중인 곳을 지운 뒤 준비 확인이 그곳을 봄) 'here' 로 서고 표지를 함께 싣는다(6차 new6-4 — 확인 창이 표지를 말한다).
 *  · others: 겨눈 곳 말고 포탈 파일이 있을 수 있는 곳(목록의 다른 줄 + 목록에 없는 준비 상태의 위치 — how null). 화면은 '이 제거가 그곳을 비우면
 *    다음 제거가 남은 곳을 본다' 로 조건을 붙여 알린다(통합 반증 3차 new 6 · 12). 다른 곳의 제거는 준비 상태의 위치를 지우지 않는다(service — 4차 N6)
 *    그래서 목록에 없는 준비 상태의 위치도 목록이 빈 뒤 다음 제거가 본다.
 * @returns {{dir:string|null, basis:'here'|'last'|'stop'|'settings'|null, at:number|null, how:string|null, from:string|null, others:{dir:string, how:string|null, kept?:true|'maybe'}[], kept?:true|'maybe'}}
 */
export function uninstallTargetOf(rec, settingsDir) {
  const r = rec && typeof rec === 'object' ? rec : {};
  const here = okDir(r.dir) ? r.dir : null;
  const ps = placesOf(r);
  // 통합 반증 5차 new-1: 남김 표지 곳은 뒤로 — 앞에 서면 그곳의 제거가 또 남기고(같은 판정) 다른 곳에 닿지 못했다
  const live = ps.filter((x) => !x.kept);
  const othersOf = (dir) => {
    const o = ps.filter((x) => x.dir !== dir).map((x) => ({ dir: x.dir, how: x.how, ...(x.kept ? { kept: x.kept } : {}) }));
    if (here !== null && here !== dir && !o.some((x) => x.dir === here)) o.push({ dir: here, how: null });
    return o;
  };
  const of = (p) => ({ dir: p.dir, basis: p.how !== 'seen' ? 'stop' : p.dir === here ? 'here' : 'last', at: p.at || null, how: p.how, from: p.from ?? null, others: othersOf(p.dir), ...(p.kept ? { kept: p.kept } : {}) });
  const pick = live.find((x) => x.how === 'seen') || live[0] || null;
  if (pick) return of(pick);
  if (here !== null) {
    const hk = ps.find((x) => x.dir === here)?.kept;   // 6차 new6-4: 준비 상태의 위치가 표지 곳이면 표지를 싣는다
    return { dir: here, basis: 'here', at: Number(r.at) || null, how: null, from: null, others: othersOf(here), ...(hk ? { kept: hk } : {}) };
  }
  const kp = ps.find((x) => x.how === 'seen') || ps[0] || null;   // 남김 표지 곳뿐 — 손으로 정리했는지 그 제거가 본다
  if (kp) return of(kp);
  if (okDir(settingsDir)) return { dir: settingsDir, basis: 'settings', at: null, how: null, from: null, others: [] };
  return { dir: null, basis: null, at: null, how: null, from: null, others: [] };
}

/** 표지 곳을 다시 본 차례(가장 오래 다시 보지 않은 곳부터 — keptAt · 같으면 목록 순서). */
function keptOrder(ps, pick) {
  return ps.map((x, i) => ({ x, i })).filter(({ x }) => x.kept && pick(x)).sort((a, b) => (a.x.keptAt || 0) - (b.x.keptAt || 0) || a.i - b.i).map(({ x }) => x);
}
/** 기다리는 표지 곳의 까닭(행 keptWait — 웹 focusMonAuditInstallText.js KEPT_WAIT_TEXT 와 1:1): 'old-first' 표지 없는 옛 위치를 먼저 정리 · 'cap' 한 번에 정리하는 곳 수를 넘음. */
export const KEPT_WAIT = Object.freeze(['old-first', 'cap']);
/**
 * 정리 계획(판정 코어 하나 — 접수 · 행 응답이 같은 함수: 9차 new9-2 — 화면 글이 정리 대상에서 기다림과 까닭을 다시 짜 맞추다 서버와 어긋났다 · 이제 서버가 계획째 싣는다).
 *  old  = 화면을 여는 옛 위치(행 oldDirs — moves · '옛 위치 정리(다시 설치)'): 떠나는 준비 상태의 위치(rec.dir — 새 디렉터리와 다르면 옮김 · 표지가 있어도 —
 *         8차 new8-2: 옮긴 뒤엔 rec.dir 가 바뀌어 고리가 없다) → 확인된 곳 → 의심 곳(각각 최근 순 · 새 디렉터리 · 그 밖의 남김 표지 곳 빼고 · 상한 OLD_DIRS_MAX).
 *         표지 곳은 다시 설치해도 같은 판정으로 또 남기므로 화면을 다시 열지 않는다(통합 반증 5차 new-1).
 *  dirs = 작업이 정리할 곳(접수 requestInstall · requestPrep · 행 cleanDirs): old 에 **표지 없는 곳이 없으면** 표지 곳을 가장 오래 다시 보지 않은 곳부터 상한까지 더한다.
 *         6차 new6-2: 표지 곳을 아예 빼면 동작 중인 설치가 있는 동안 화면으로 풀 길이 없었다(손으로 정리해도 그 설치를 먼저 지워야 잊음).
 *         7차 new7-1: 표지 없는 곳과 한 작업에 섞지 않는다 — 옛 노드 · 어긋난 결과(어디에 남겼는지 모름)가 표지 곳의 남김을 깨끗한 곳에까지 'maybe' 로 퍼뜨렸다.
 *         9차 new9-2: 섞음은 표지 없는 곳만 센다 — 8차는 떠나는 표지 곳 하나로도 섞음이라 보고 다른 표지 곳을 한 차례 밀었다.
 *         옛 위치 정리는 포탈 판과 같은 파일만 지우므로 다시 돌려도 안전하다 — 손으로 정리했으면 '남긴 것 없음' 으로 잊고, 아니면 다시 표지.
 *  wait = 이번에 닿지 않는 표지 곳 [{dir, why}](행 keptWait — 화면의 '이번에 다시 보지 않음 · 뒤 차례' 글은 이 값만): why 'old-first' · 'cap'(KEPT_WAIT).
 *         설치 디렉터리(dir)인 표지 곳은 어디에도 넣지 않는다 — 설치가 그곳에 놓으며 표지를 푼다.
 *  dir 가 null(설정을 못 읽음)이면 모두 빈 목록 — 설치하지 않는다.
 * @returns {{old:string[], dirs:string[], wait:{dir:string, why:'old-first'|'cap'}[]}}
 */
export function cleanPlanOf(rec, dir) {
  if (typeof dir !== 'string') return { old: [], dirs: [], wait: [] };
  const ps = placesOf(rec);
  const kept = new Set(ps.filter((x) => x.kept).map((x) => x.dir));
  const out = [];
  const add = (d, live = false) => { if (okDir(d) && d !== dir && (live || !kept.has(d)) && !out.includes(d)) out.push(d); };
  if (rec && typeof rec === 'object') add(rec.dir, true);
  for (const x of ps) if (x.how === 'seen') add(x.dir);
  for (const x of ps) if (x.how !== 'seen') add(x.dir);
  const old = out.slice(0, OLD_DIRS_MAX);
  const ks = keptOrder(ps, (x) => x.dir !== dir && !out.includes(x.dir)).map((x) => x.dir);
  if (old.some((d) => !kept.has(d))) return { old, dirs: old, wait: ks.map((d) => ({ dir: d, why: 'old-first' })) };
  const room = Math.max(0, OLD_DIRS_MAX - old.length);
  return { old, dirs: [...old, ...ks.slice(0, room)], wait: ks.slice(room).map((d) => ({ dir: d, why: 'cap' })) };
}
/** 화면을 여는 옛 위치(cleanPlanOf 의 old). */
export function oldDirsOf(rec, dir) {
  return cleanPlanOf(rec, dir).old;
}
/** 다시 설치(또는 접속 준비 + 디스크 점검)가 정리할 옛 위치(cleanPlanOf 의 dirs — 접수 requestInstall · requestPrep). */
export function cleanDirsOf(rec, dir) {
  return cleanPlanOf(rec, dir).dirs;
}
/** 남김 표지 곳(행 keptDirs — 화면의 '남김 곳 다시 보기' · 위치 안내 · 확인 창 글). [{dir, kept}] — 목록 순서. */
export function keptDirsOf(rec) {
  return placesOf(rec).filter((x) => x.kept).map((x) => ({ dir: x.dir, kept: x.kept }));
}
