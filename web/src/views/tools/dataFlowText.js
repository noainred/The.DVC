/**
 * dataFlowText.js — '데이터 흐름 지도' 의 문구·색(v2.587, 순수).
 *
 * 판정은 서버(`server/src/dataflow/build.js`)가 `state`·`kind`·`cat` 코드로 주고, 이 모듈은 **문장만** 만든다
 * (v2.553 규약). 코드 키 집합은 테스트가 서버와 대조한다 — 한쪽만 늘면 화면이 코드를 그대로 보여준다.
 * ⚠ 문구에 백틱 금지(BoldText 는 **강조** 만 해석한다).
 */
import { ageText, spanText, bytesText } from './commMapText.js';
import { numOrNull } from '../../numOrNull.js';

export { ageText, spanText, bytesText };

export const STATE_LABEL = Object.freeze({ ok: '정상', stale: '낡음', fail: '실패·거부', none: '기록 없음' });
export const STATE_COLOR = Object.freeze({ ok: '#d7dbe3', stale: '#e0a43a', fail: '#e5484d', none: '#5b6272' });
export const STATE_DOT = Object.freeze({ ok: '#3fb6a8', stale: '#e0a43a', fail: '#e5484d', none: '#5b6272' });

/** 방향(서버 KINDS 와 1:1). */
export const KIND_LABEL = Object.freeze({
  push: '엣지 → 중앙 · 자료 올림',
  reply: '엣지 → 중앙 · 작업 결과 회신',
  pull: '엣지 ← 중앙 · 설정·자료 가져감',
  job: '엣지 ← 중앙 · 작업 인출',
  cpull: '중앙 → 엣지 · 중앙이 가져옴',
  cpush: '중앙 → 엣지 · 중앙이 보냄(명령·번들)',
});
export const KIND_SHORT = Object.freeze({ push: '↑ push', reply: '↑ 회신', pull: '↓ pull', job: '↓ 작업', cpull: '⇠ 중앙 pull', cpush: '⇢ 중앙 push' });

/** 데이터 종류 머리띠 색(서버 CATS 와 1:1 + other). */
export const CAT_COLOR = Object.freeze({
  inv: '#2f7a4f', idrac: '#2c5f9e', gpu: '#6a4bb0', power: '#a8742a', storage: '#a05a2c',
  san: '#8a6d1f', watch: '#9b3a3a', users: '#2e7f86', ops: '#55606f', reg: '#4c5b86', other: '#6b3f6b',
  backup: '#3d7a6e',   // v2.763(V2-3): Veeam 백업 결과·배정은 인벤토리(vCenter) 칸이 아니다
});

/** 경로 표시 이름 — 중앙 수신은 /api/central, 중앙→엣지는 /api/collector 접두. */
export function routePath(r) {
  const x = r && typeof r === 'object' ? r : {}; // null 도 받는다(기본 인자는 undefined 만 막는다 — 사라진 경로의 눈금 title 이 던졌다)
  return `${x.side === 'collector' ? '/api/collector' : '/api/central'}${typeof x.path === 'string' ? x.path : ''}`;
}

/** 상단 한 줄 — 기록이 언제부터인지 밝힌다(인메모리 계측이라 중앙 재시작 뒤만 있다). */
export function sinceNote(data = {}, now = Date.now()) {
  const since = Number(data.since) || 0;
  // since = 중앙의 기록기가 시작된 시각(≈ 중앙이 시작된 시각 — server dataflow/build.js). **가장 오래된 기록의 시각이 아니다** — 기록이 하나도 없어도 값이 있다.
  //   v3.131.1 점검 중에 이 문구를 ‘가장 오래된 기록 N 전’ 으로 바꿨다가 되돌렸다(반증 D5 — 연결 0개인 화면에 ‘가장 오래된 기록 3일 전’ 이 떴다).
  const head = since ? `기록은 중앙이 시작된 뒤(${ageText(since, now)})부터만 있습니다` : '아직 기록이 없습니다';
  const parts = [`${head} — 그 전의 통신은 알 수 없고, 기록이 없는 경로는 **회색**이며 정상으로 칠하지 않습니다.`];
  // v3.131.1: 서버가 경로별 누적 · 마지막 거부 시각으로 선에 올린다 — 남는 것은 경로를 가를 수 없는 건(경로 종류 상한을 넘어 합쳐진 것)과 시각이 없는 건이다.
  if (Number(data.rejectsWithoutTime) > 0) parts.push(`거부 ${data.rejectsWithoutTime}건은 경로나 시각을 몰라 선에 넣지 않았습니다(개수만 압니다).`);
  if (data.unmapped?.length) parts.push(`**분류되지 않은 경로 ${data.unmapped.length}개**가 있습니다 — ‘분류 안 됨’ 종류에 모았습니다.`);
  if (data.undeclared?.length) parts.push(`지금 라우터에 없는 경로로 온 기록 ${data.undeclared.length}개(구버전 엣지일 수 있습니다)도 함께 그렸습니다.`);
  const un = unauthNote(data, now);
  if (un) parts.push(un);
  const sh = sharedUrlNote(data);
  if (sh) parts.push(sh);
  return parts.join(' ');
}

/**
 * v2.600 WEB2600-04: 인증에 실패한 요청 집계 칸의 안내(없으면 ''). 이 칸은 엣지가 아니라 이름을 버리고 모은
 * 것이라 노드로 그리지 않는다 — 누가 보냈는지는 알 수 없고, 조치는 토큰 대조다.
 */
export function unauthNote(data = {}, now = Date.now()) {
  const u = data?.unauth;
  const cnt = Number(u?.count) || 0;
  if (!u || cnt <= 0) return '';
  const when = u.lastAt ? ` · 마지막 ${ageText(u.lastAt, now)}` : '';
  const routes = Array.isArray(u.routes) ? u.routes.length : 0;
  // v3.131.1: 경로 종류 상한을 넘어 경로를 가르지 못한 건(otherCount)도 건수에 들어 있다 — 경로 수와 건수가 어긋나 보이지 않게 밝힌다.
  const other = Number(u.otherCount) > 0 ? ` · 그중 ${Number(u.otherCount)}건은 경로를 가르지 못함` : '';
  return `**인증에 실패한 요청 ${cnt}건**(경로 ${routes}개${other}${when})은 엣지로 그리지 않았습니다 — 토큰이 맞지 않아 보낸 쪽을 알 수 없습니다. 포탈 점검 › 토큰 점검에서 각 엣지의 토큰을 대조하세요.`;
}

/**
 * v2.601(감사 WEB2601-02): 같은 주소(origin + 경로 접두)를 쓰는 수집 서버가 둘 이상이면 중앙 → 엣지 기록을 주소로는
 * 가를 수 없다. 서버는 호출부가 수집 서버를 아는 호출(태그)만 엣지별로 나누고, 나머지는 선에 넣지 않은 채
 * `sharedUrl` 로 밝힌다. 긴 설명은 여기 한 번(머리말), 카드에는 `sharedMark` 짧은 표지만.
 */
export function sharedUrlNote(data = {}) {
  const shared = (data.edges || []).filter((e) => Array.isArray(e.sharedUrlWith) && e.sharedUrlWith.length);
  if (!shared.length) return '';
  const labels = shortEdgeLabels(shared.map((e) => String(e.name || e.id)), 16);
  const names = labels.slice(0, 6).join(', ') + (labels.length > 6 ? ` 외 ${labels.length - 6}곳` : '');
  const rows = Array.isArray(data.sharedUrl) ? data.sharedUrl : [];
  const cnt = rows.reduce((a, r) => a + (Number(r.count) || 0), 0);
  const routes = new Set(rows.flatMap((r) => r.routes || [])).size;
  const tail = rows.length
    ? `그 밖의 중앙 → 엣지 호출 ${cnt}회(경로 ${routes}개)는 어느 엣지의 것인지 몰라 선에 넣지 않았습니다.`
    : '어느 엣지의 것인지 모르는 기록은 지금 없습니다.';
  return `**같은 주소를 쓰는 엣지 ${shared.length}곳**(${names}) — 중앙이 수집 서버를 알고 부르는 호출(인벤토리 pull 등)은 엣지별로 나눴고, ${tail} 설정 › 엣지·원격 › 수집 서버(원격)에서 주소가 맞는지 확인하세요.`;
}

/** 엣지 카드의 짧은 표지('주소 공유') — 없으면 ''. */
export function sharedMark(e = {}) {
  return Array.isArray(e.sharedUrlWith) && e.sharedUrlWith.length ? '주소 공유' : '';
}

/**
 * 연결에서 관측한 요청 수(성공 + 실패). 서버 `seen`(v3.131.1)을 쓰고, 없는 응답(구버전 · 손으로 만든 입력)은 `count` 로 내려간다.
 * ⚠ `count + failCount` 로 더하지 말 것 — `count` 는 방향마다 뜻이 다르다(엣지 push 는 성공만 · 엣지 요청과 중앙 → 엣지는 실패 포함).
 *   예전 표는 `count` 를 그대로 보여 **거부만 있는 push 연결이 ‘0’** 이었다(상태는 실패인데 횟수 0).
 */
export function seenOf(l = {}) {
  const v = l?.seen ?? l?.count;
  const n = typeof v === 'number' && Number.isFinite(v) ? v : null;
  return n == null || n < 0 ? null : n;
}

/** 연결 한 줄의 설명. */
export function linkText(l = {}, now = Date.now()) {
  const st = STATE_LABEL[l.state] || (typeof l.state === 'string' && l.state ? l.state : '상태 모름');
  const bits = [`${st} · 마지막 ${ageText(l.lastAt, now)}`];
  if (l.intervalMs) bits.push(`간격 약 ${spanText(l.intervalMs)}`);
  const n = seenOf(l);
  if (n) bits.push(`${n}회`);
  if (l.state === 'fail' && l.reason) bits.push(`사유 ${l.reason}`);
  const un = unverifiedText(l);
  if (un) bits.push(un);
  return bits.join(' · ');
}

/**
 * 연결의 이름 검증 표지(없으면 '').
 * v3.131.1(반증 D3): 개별 토큰으로 확인된 엣지에 붙은 미검증 연결(서버 `claimed`)은 그 엣지의 것인지 모른다 — 카드 상태 · 방향 요약 · 시각에서 뺐다는 사실까지 밝힌다.
 */
export function unverifiedText(l = {}) {
  if (l?.claimed) return '이름 미검증 · 이 엣지의 상태에서 제외';
  return l?.unverified ? '이름 미검증' : '';
}

/**
 * 엣지 카드의 짧은 표지(‘미검증 N’) — 그 이름을 주장했지만 이 엣지의 토큰으로 확인되지 않은 연결 수(서버 `edges[].claimed`). 없으면 null.
 * 카드 배지 · 사용 경로 수 · 시각은 이 연결을 빼고 낸다 — 뺀 것이 있다는 사실을 카드에서 바로 보이게 한다(설명은 title · 범례).
 */
export function claimedMark(e = {}) {
  const n = Number(e?.claimed) || 0;
  if (n <= 0) return null;
  const fail = Number(e?.claimedFail) || 0;
  return {
    text: `미검증 ${n}`,
    title: `공유 토큰으로 이 이름을 쓴 요청의 연결 ${n}개${fail ? `(실패 ${fail})` : ''}는 이 엣지의 토큰으로 확인된 것이 아니어서 카드의 상태 · 시각에 넣지 않았습니다 — 상세 표에 ‘이름 미검증’ 으로 있습니다.`,
  };
}

/** 수집 서버 등록부를 못 읽은 응답에서 ‘등록되지 않은’ 엣지를 부르는 말 — 등록 여부를 **모른다**(없다고 단정하지 않는다). */
export function unregisteredText(data = {}) {
  return data?.registryUnreadable ? '등록 여부 모름' : '등록부에 없음';
}

/**
 * 엣지 카드 배지.
 * v3.131.1: ① 등록부를 못 읽은 응답(registryUnreadable)에서는 전 엣지가 ‘등록부에 없음’(빨강)으로 보였다 — 그때는 등록 여부로 판정하지 않는다(아래 주석).
 *   ② 비활성 엣지의 실패가 ‘비활성’ 한 낱말에 가려졌다 — 실패 수를 함께 적는다(색은 그대로 — 꺼 둔 엣지다).
 */
export function edgeBadge(e = {}, { registryUnreadable = false } = {}) {
  // 등록부를 못 읽었으면 등록 여부는 **전 엣지가 모름** 이다 — 카드마다 같은 배지를 달면 이름 칸만 줄고(Chromium 판독: 이름이 ‘E… EDGE01’ 로 줄었다)
  //   알려 주는 것이 없다. 그 사실은 위 배너와 상세 상자가 말하고, 카드는 관측한 상태를 보인다.
  if (!e.registered && !registryUnreadable) return { text: '등록부에 없음', tone: 'bad' };
  if (e.registered && e.enabled === false) return { text: e.fail ? `비활성 · 실패 ${e.fail}` : '비활성', tone: 'muted' };
  if (!e.used) return { text: '기록 없음', tone: 'muted' };
  if (e.fail) return { text: `실패 ${e.fail}`, tone: 'bad' };
  if (e.stale) return { text: `낡음 ${e.stale}`, tone: 'warn' };
  return { text: '정상', tone: 'ok' };
}
export const TONE_HEAD = Object.freeze({ bad: '#8f2f33', warn: '#7c5a1c', ok: '#23484a', muted: '#3a4150' });

/** 엣지 한 곳에서 마지막 push / pull / 중앙 호출 시각. */
export function edgeLasts(edgeId, links = [], routesById = new Map()) {
  const out = { up: 0, down: 0, central: 0 };
  for (const l of links) {
    // 주장만 한 연결(claimed)은 뺀다 — 공유 토큰 요청의 성공이 죽은 엣지의 ‘↑ 올림 3초 전’ 을 만들지 않게(반증 D3).
    if (l.edge !== edgeId || l.claimed) continue;
    const k = routesById.get(l.route)?.kind;
    const slot = k === 'push' || k === 'reply' ? 'up' : k === 'pull' || k === 'job' ? 'down' : 'central';
    if (l.okAt > out[slot]) out[slot] = l.okAt;
  }
  return out;
}

/**
 * 엣지 내부 수집 항목 한 줄 요약(엣지 로그 pull 의 status 항목 — 값은 모듈마다 모양이 다르다).
 * ⚠ 값에서 **시각·오류가 명시된 것만** 꺼낸다. 없으면 '실행 기록 없음' 이라 말하고 정상이라 단정하지 않는다.
 */
export function innerItemText(it = {}, now = Date.now()) {
  if (it.ok === false) return { tone: 'bad', text: `확인하지 못함 — ${it.error || '사유 미상'}` };
  const v = it.value && typeof it.value === 'object' ? it.value : {};
  // 모듈마다 '마지막 실행' 을 담는 자리가 다르다(v2.587 실측: last · lastRun · lastResult · at · lastRunTs …).
  const rec = [v.last, v.lastRun, v.lastResult].find((x) => x && typeof x === 'object') || {};
  // ⚠ 시각은 숫자이거나 숫자 문자열일 때만 — '' 를 0 시각으로 읽지 않는다(Number('') === 0).
  //   v2.591 C1: ISO 문자열(`generatedAt` — 인벤토리 폴러)도 받는다. 단 **숫자 문자열은 Date.parse 에 넘기지
  //   않는다**(`Date.parse('12345')` 는 연도 12345 — v2.562 규약). ISO 날짜 꼴일 때만 해석한다.
  const tsOf = (x) => {
    if (typeof x === 'number') return x > 1e12 ? x : 0;
    if (typeof x !== 'string' || x.trim() === '') return 0;
    if (/^\d+$/.test(x.trim())) return Number(x) > 1e12 ? Number(x) : 0;
    if (!/^\d{4}-\d{2}-\d{2}T/.test(x.trim())) return 0;
    const t = Date.parse(x);
    return Number.isFinite(t) && t > 1e12 ? t : 0;
  };
  const at = [rec.at, v.at, v.lastAt, v.lastRunTs, v.lastRunAt, v.lastTickAt, v.lastTick, v.lastPollAt, v.finishedAt, v.generatedAt].map(tsOf).find((x) => x) || 0;
  const str = (x) => (typeof x === 'string' ? x : '');
  const failText = (o) => str(o.reason) || str(o.error) || (o.status ? `HTTP ${o.status}` : '실패');
  // v2.591 C1: 최상위 `{at, ok:false, reason}` 모양(selfRegister·pdu push·pdu 설정 pull)도 실패다 — 예전에는
  //   rec(last/lastRun/lastResult) 의 ok 만 봐서 실패한 push 가 초록 '마지막 N분 전' 으로 보였다.
  const err = str(v.lastPollError?.detail) || str(v.lastError?.detail) || str(v.lastError) || str(v.lastErr) || str(v.error) ||
    str(rec.error) || (Array.isArray(rec.errors) && rec.errors.length ? `오류 ${rec.errors.length}건` : '') ||
    (rec.ok === false ? failText(rec) : '') || (v.ok === false ? failText(v) : '') || str(v.pushError);
  const bits = [];
  if (v.running === true || v.inFlight === true || v.busy === true) bits.push('실행 중');
  if (at) bits.push(`마지막 ${ageText(at, now)}`);
  // v3.131.1: 건수는 수(또는 숫자 글자)일 때만 — `failed: true`(불리언 표지) 를 ‘실패 1’ 로 읽었다(Number(true) === 1).
  const failedN = [rec.failed, v.failed].map(numOrNull).find((x) => x != null && x > 0);
  if (failedN) bits.push(`실패 ${failedN}`);
  if (err) return { tone: 'bad', text: [...bits, String(err).slice(0, 160)].join(' · ') };
  const skipped = str(rec.skipped);
  if (skipped) return { tone: 'muted', text: [...bits, `건너뜀(${skipped})`].join(' · ') };
  if (v.enabled === false) return { tone: 'muted', text: [...bits, '꺼짐'].join(' · ') };
  if (!at && !bits.length) return { tone: 'muted', text: '실행 기록 없음(또는 시각을 싣지 않는 항목)' };
  const note = str(rec.reason) || str(rec.note);
  return { tone: 'ok', text: [...bits, ...(note ? [note.slice(0, 80)] : [])].join(' · ') };
}

/**
 * 엣지 ↔ MAIN 두 가닥(v2.591) — **데이터가 가는 방향**이다(사용자 선택). 누가 요청했는지가 아니다:
 * 메인이 엣지에서 가져온 자료(cpull)는 엣지 → 메인, 엣지가 메인에서 가져간 설정(pull)은 메인 → 엣지다.
 * 방향별 종류 집합은 `dataFlowLayout.js UP_KINDS·DOWN_KINDS` 가 소유한다.
 */
export const DIR_LABEL = Object.freeze({ up: '엣지 → 메인', down: '메인 → 엣지' });
export const DIR_ARROW = Object.freeze({ up: '↑', down: '↓' });
export const DIR_KINDS_TEXT = Object.freeze({
  up: 'push · 결과 회신 · 메인이 가져옴',
  down: '설정·자료 가져감 · 작업 인출 · 메인이 보냄',
});

/**
 * MAIN 카드·상세 표의 방향 칸 — `edgeDirections()` 결과 하나를 짧은 글자와 긴 설명으로.
 * ⚠ 기록이 없으면 '—' 이고 정상이라 말하지 않는다. 실패는 '실패' 와 사유(설명)로 — 시각만 보여주면 초록처럼 읽힌다.
 */
export function dirCellText(d = {}, now = Date.now()) {
  const state = d.state || 'none';
  const counts = `정상 ${d.ok || 0} · 낡음 ${d.stale || 0} · 실패 ${d.fail || 0}`;
  if (state === 'none' || !d.links) return { text: '—', short: '—', title: `이 방향으로 오간 기록이 없습니다(정상이라는 뜻이 아닙니다).${d.claimed ? ` 이 이름을 쓴 미검증 연결 ${d.claimed}개는 이 엣지의 토큰으로 확인되지 않아 넣지 않았습니다.` : ''}`, state: 'none' };
  const recent = d.okAt ? `가장 최근 성공 ${ageText(d.okAt, now)}` : '성공 기록 없음';
  const unv = d.worstUnverified ? ` · 그중 ${d.worstUnverified}개는 이름 미검증(요청이 주장한 이름)` : '';
  // v3.131.1(반증 D3): 이 방향에서 뺀 연결(이 엣지의 토큰으로 확인되지 않은 것 — edgeDirections 의 claimed)이 있으면 어느 상태에서든 맨 뒤에 밝힌다.
  const clm = d.claimed ? ` · 이 엣지의 토큰으로 확인되지 않은 연결 ${d.claimed}개는 뺌` : '';
  if (state === 'fail') {
    const rs = Array.isArray(d.reasons) && d.reasons.length ? d.reasons : (d.reason ? [d.reason] : []);
    const why = rs.length ? ` · 사유 ${rs.slice(0, 3).join(' / ')}${rs.length > 3 ? ` 외 ${rs.length - 3}가지` : ''}` : '';
    return { text: '실패', short: '실패', title: `실패 ${d.fail || 0}개(마지막 ${ageText(d.failAt || d.lastAt, now)})${why}${unv} · ${recent} · 연결 ${d.links}개(${counts})${clm}`, state };
  }
  if (state === 'stale') {
    // 낡음 칸의 시각은 **낡은 연결의 마지막 성공**이다 — 다른 연결의 최근 성공을 보이면 주황 점 옆에 '30초' 가 뜬다.
    const at = d.worstOkAt || 0;
    const text = at ? ageText(at, now) : '—';
    return { text, short: text.replace(/\s*전$/, ''), title: `낡음 ${d.stale || 0}개 · 낡은 연결의 마지막 성공 ${at ? ageText(at, now) : '없음'}${unv} · ${recent} · 연결 ${d.links}개(${counts})${clm}`, state };
  }
  const at = d.okAt || d.lastAt;
  const text = at ? ageText(at, now) : '—';
  // short — MAIN 카드의 좁은 칸용(열 머리가 '경과' 라 '전' 을 뺀다: '12초 전' → '12초').
  return { text, short: text.replace(/\s*전$/, ''), title: `${STATE_LABEL[state] || state} · ${recent} · 연결 ${d.links}개(${counts})${clm}`, state };
}

/**
 * MAIN 카드 엣지 목록의 짧은 이름(v2.591 검토). 칸이 좁아 앞부분만 쓰면 'LGES-HG01'·'LGES-HG02' 가 둘 다 'LGES-HG…' 로
 * 보여 어느 엣지가 실패인지 알 수 없다(v2.511 WWN labelMap 과 같은 유형). 앞부분이 겹치는 것만 **뒷부분**으로 바꾸고,
 * 그래도 겹치면 원래 이름(말줄임은 화면이 한다)을 쓴다. 전체 이름은 title 로 남긴다.
 */
export function shortEdgeLabels(names = [], max = 10) {
  const chars = names.map((n) => Array.from(typeof n === 'string' ? n : String(n ?? '')));
  // m = 꼬리로 남기는 글자 수. m=0 앞부분만 · m=max-1 뒷부분만 · 그 사이는 ‘앞…뒤’.
  const cut = (i, m) => {
    const c = chars[i];
    if (c.length <= max) return c.join('');
    const head = max - 1 - m;
    return `${c.slice(0, head).join('')}…${m ? c.slice(-m).join('') : ''}`;
  };
  const full = chars.map((c) => c.join('')), out = chars.map((_, i) => cut(i, 0));
  const dupGroups = () => {
    const m = new Map();
    out.forEach((l, i) => { if (!m.has(l)) m.set(l, []); m.get(l).push(i); });
    return [...m.values()].filter((g) => g.length > 1);
  };
  // 1) 앞부분이 겹치는 것만 뒷부분으로(v2.591).
  for (const g of dupGroups()) for (const i of g) out[i] = cut(i, max - 1);
  // 2) v3.131.1: 그래도 겹치면(…-EDGE01 꼴 — 앞도 뒤도 같고 가운데가 다르다) ‘앞…뒤’ 로 가를 수 있는 가장 짧은 꼬리를 찾는다.
  //    예전에는 여기서 원래 이름으로 돌아가 화면이 앞부분만 남겼고, 두 엣지가 같은 글자로 보였다(28곳 합성 화면 판독).
  //    ⚠ 2) · 3) 모두 남긴 글자가 **그 이름 하나만** 가리켜야 한다 — 이름표끼리만 다르면 되는 것으로 두었더니 자르는 자리를 한 칸씩 밀어 ‘PL01-Wr…r’ ‘PL01-W…er’,
  //      ‘…Line01-…’ ‘…-Line01…’ 로 갈랐고, 네 동이 글자는 다른데 어느 동인지 알 수 없었다(v3.138.0 반증).
  const only = (g, hits) => g.every((i) => full.every((n, j) => j === i || !hits(n, chars[i])));
  /** 묶음 g 가운데 who 를 가른다 — 모두 한 이름만 가리키는 자리를 찾으면 out 을 쓰고 true. */
  const split = (who, g) => {
    for (let m = 1; m <= max - 2; m++) {
      if (only(who, (n, c) => n.startsWith(c.slice(0, max - 1 - m).join('')) && n.endsWith(c.slice(-m).join('')))) { for (const i of who) out[i] = cut(i, m); return true; }
    }
    // 3) v3.138.0: 앞도 뒤도 길게 같고 가운데 번호만 다르면(‘EDGE-Illinois 07 미국 일리노이 물류센터’) ‘…가운데…’ — 처음 갈리는 글자가 든 낱말부터 남긴다.
    //    여기 온 묶음은 뒤 max-1 글자가 모두 같으므로 갈리는 자리(p)는 늘 그보다 앞이다 — 창이 이름 끝에 닿지 않는다.
    const first = chars[g[0]], w = max - 2;
    let p = 0; while (p < first.length && g.every((i) => chars[i][p] === first[p])) p++;
    let t = p; while (t > 1 && /[\p{L}\p{N}]/u.test(first[t - 1])) t--;
    const starts = []; // 낱말 처음 → 더 왼쪽(다른 묶음에도 있을 때) → 오른쪽(낱말이 창보다 길 때 — 갈리는 끝자리가 다 들도록)
    for (let s = t; s >= 1; s--) starts.push(s);
    for (let s = t + 1; s <= p; s++) starts.push(s);
    for (const s of starts) {
      const mid = (c) => c.slice(s, s + w).join('');
      if (only(who, (n, c) => n.includes(mid(c)))) { for (const i of who) out[i] = `…${mid(chars[i])}…`; return true; }
    }
    return false;
  };
  // 4) 묶음째 같은 모양으로 가르고, 안 되면 이름마다 따로(하나 때문에 묶음 전체가 같은 글자로 돌아가지 않게). 그래도 못 가른 이름만 원래 이름(말줄임은 화면이 한다) — 지어낸 구분을 만들지 않는다.
  for (const g of dupGroups()) if (!split(g, g)) for (const i of g) if (!split([i], g)) out[i] = full[i];
  return out;
}

/** MAIN 카드 합계 한 줄(엣지 수 기준). */
export function dirSumText(s = {}) {
  return `정상 ${s.ok || 0} · 낡음 ${s.stale || 0} · 실패 ${s.fail || 0} · 없음 ${s.none || 0}`;
}

export const LEGEND = Object.freeze([
  '선은 **기록이 있는 연결만** 그립니다. 굵은 빨간 선은 마지막 실패가 마지막 성공보다 뒤인 연결, 주황은 관측 간격의 {factor}배(하한 {min})를 넘겨 새 기록이 없는 연결입니다.',
  '가운데 버스의 눈금 하나가 경로 하나입니다. 회색 눈금은 중앙이 기록을 한 번도 받지 못한 경로입니다 — 쓰지 않는 기능일 수도, 막혀 있을 수도 있습니다.',
  '공유 토큰으로 온 요청의 엣지 이름은 요청이 주장한 값이라 **검증되지 않았습니다**. 개별 토큰으로 확인된 기록이 있는 연결은 그 기록만으로 판정하고, 없는 연결은 ‘이름 미검증’ 으로 표시합니다. 개별 토큰으로 확인된 엣지에 붙은 미검증 연결은 점선으로 그리고, 그 엣지의 카드 상태에 넣지 않은 채 ‘미검증 N’ 으로 수만 밝힙니다.',
  '엣지 **안의** 수집 상태는 엣지를 고른 뒤 아래 상세의 ‘내부 수집 가져오기’ 버튼을 누를 때만 그 엣지에서 가져옵니다.',
  '엣지와 **MAIN** 사이 두 가닥은 **데이터가 가는 방향**입니다 — 메인을 향하는 화살표는 push·결과 회신·메인이 가져간 자료, 엣지를 향하는 화살표는 엣지가 가져간 설정·자료·작업과 메인이 보낸 명령입니다. 선 색은 그 방향 연결 중 가장 나쁜 상태이고, 기록이 없으면 회색 점선입니다.',
  '엣지 카드의 ‘↑ 올림 · ↓ 가져감 · ⇄ 중앙 호출’ 은 **요청한 쪽** 기준이라 MAIN 선의 방향과 축이 다릅니다 — 메인이 엣지에서 가져온 자료는 카드에서는 ‘중앙 호출’, 선에서는 메인을 향합니다.',
]);

/**
 * 범례 — 낡음 경계는 서버가 주는 값(`rules.staleFactor`·`staleMinMs`)으로 채운다(v2.589: 숫자를 박아 두면
 * 서버 상수를 바꾼 날 화면이 거짓말을 한다). 값이 없으면 숫자를 지어내지 않고 '서버 설정' 이라 말한다.
 */
export function legendLines(rules = {}) {
  const factor = Number.isFinite(rules?.staleFactor) ? String(rules.staleFactor) : '(서버 설정)';
  const min = Number.isFinite(rules?.staleMinMs) ? spanText(rules.staleMinMs) : '서버 설정';
  return LEGEND.map((s) => s.replace('{factor}', factor).replace('{min}', min));
}

/**
 * ‘N% 정상’(v3.131.1) — 반올림으로 100 이 되면 실패 · 낡음이 있는데 ‘100% 정상’ 이었다(199/200). 전부 정상일 때만 100 이다.
 * @returns {string} 기록이 없으면 ‘기록 없음’
 */
export function okPctText(c = {}) {
  const ok = Number(c.ok) || 0;
  const n = ok + (Number(c.stale) || 0) + (Number(c.fail) || 0);
  if (!n) return '기록 없음';
  return `${ok === n ? 100 : Math.min(99, Math.floor((ok / n) * 100))}% 정상`;
}

/**
 * 방향 표의 ‘마지막 성공’ 칸(v3.131.1) — 상태가 낡음 · 실패이면 **그 상태인 연결의** 마지막 성공(여럿이면 가장 오래된 것 — worstOkAt)이다.
 *   예전 표는 방향 전체의 가장 최근 성공(okAt)을 보여 ‘낡음’ 옆에 ‘30초 전’ 이 떴다(MAIN 카드는 v2.591 에 고쳤고 표만 남아 있었다).
 * @returns {number} 시각(ms) · 모르면 0
 */
export function dirLastOkAt(d = {}) {
  const st = d.state || 'none';
  if (st === 'stale' || st === 'fail') return Number(d.worstOkAt) || 0;
  return Number(d.okAt) || 0;
}

/** 이름 목록을 칸에 넣는 글자와 전체(title) — 여럿이면 앞 max 개 + ‘외 N곳’. */
export function namesCell(names = [], max = 4) {
  const list = (Array.isArray(names) ? names : []).filter((x) => typeof x === 'string' && x);
  if (!list.length) return { text: '—', title: '' };
  const text = list.length > max ? `${list.slice(0, max).join(', ')} 외 ${list.length - max}곳` : list.join(', ');
  return { text, title: list.length > max ? list.join(', ') : '' };
}

/**
 * ‘원천을 읽지 못했습니다’ 배너 문구(세 지도 공용 — v3.131.1). 등록부를 못 읽은 경우는 서버가 문장을 만들어 준다(`code`) — 원천 이름을 앞에 또 붙이지 않고,
 * 그때 지도에 생기는 오해(전 엣지가 ‘등록부에 없음’)를 한 줄로 밝힌다. 없으면 ''.
 */
export function sourceErrorsText(list) {
  const rows = (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object');
  if (!rows.length) return '';
  const parts = rows.map((x) => (x.code === 'registry-unreadable' || x.code === 'exception' ? String(x.error || '') : `${x.source} — ${x.error}`)).filter(Boolean);
  const reg = rows.some((x) => x.source === 'collectors');
  return `${parts.join(' · ')}${reg ? ' — 그래서 지금은 어느 엣지가 등록돼 있는지 알 수 없습니다(엣지가 없다는 뜻이 아닙니다).' : ''}`;
}

/**
 * 좁은 칸의 이름을 **앞 + 꼬리** 로 가른다(v3.131.1) — 화면이 앞쪽만 말줄임하고 꼬리는 그대로 둔다(가운데 말줄임).
 * 엣지 이름은 뒤쪽이 구분자인 경우가 많다(…-EDGE01 · …-EDGE02 · 1공장 엣지 · 2공장 엣지). 글자 수로 미리 자르면 칸 폭(배지 길이에 따라 달라진다)을
 * 맞힐 수 없어 CSS 가 한 번 더 잘라 꼬리가 사라졌다(Chromium 실측: ‘…OCHANG-EDGE01’ 이 다시 잘렸다). 폭은 화면이, 꼬리 보존은 이 함수가 맡는다.
 * @returns {{head: string, tail: string}} 짧은 이름은 통째로 head
 */
export function splitTail(name, tail = 6) {
  const chars = Array.from(typeof name === 'string' ? name : String(name ?? ''));
  if (chars.length <= tail + 4) return { head: chars.join(''), tail: '' };
  return { head: chars.slice(0, -tail).join(''), tail: chars.slice(-tail).join('') };
}

/**
 * 방향 표의 ‘연결’ 칸(v3.131.1) — 연결 수와 **정상이 아닌 것만**. 예전 ‘12 (정상 12 · 낡음 0 · 실패 0)’ 은 두 방향에 190px 씩 써서
 * 1440 화면에서 ‘실패 사유’ 열이 표 밖으로 밀렸다(Chromium 판독). 전부 정상이면 숫자만, 아니면 ‘12 (실패 11)’. 전체 내역은 title.
 * @returns {{text: string, title: string}} 기록이 없으면 ‘—’
 */
export function linkCountCell(d = {}) {
  const n = Number(d.links) || 0;
  if (!n) return { text: '—', title: '' };
  const bad = [[d.fail, '실패'], [d.stale, '낡음']].filter(([v]) => Number(v) > 0).map(([v, k]) => `${k} ${v}`);
  return { text: bad.length ? `${n} (${bad.join(' · ')})` : String(n), title: `연결 ${n}개 — 정상 ${d.ok || 0} · 낡음 ${d.stale || 0} · 실패 ${d.fail || 0}` };
}
