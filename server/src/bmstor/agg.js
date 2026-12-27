/**
 * bmstor/agg.js — 베어메탈 스토리지 합산(순수 함수, v2.340). 서버별(자기 마운트 합) →
 * 그룹별(사용자 요구 — 그룹 설정 시 합산 표시) → 전체 순으로 총/사용/가용을 더한다.
 * 오류 서버는 합계에서 제외하되 개수·사유를 정직하게 노출한다(축소 보고 금지).
 */
import { numOrNull } from '../util/numOrNull.js';

// v2.599(감사 C2599-09): 사용률은 df Capacity 와 같은 정의 — used / (used + avail). ext4 예약 블록은 total 에 들어가도
//   사용자가 쓸 공간이 아니라 used/total 이면 가용 0 인 가득 찬 디스크가 95% 로 보였다. 분모 0 은 0% 가 아니라 null(모름).
//   마운트 단위(collect.js dfUsedPct)와 같은 식이어야 한다 — 두 곳이 다르면 한 서버의 마운트와 합계가 다른 말을 한다.
const pct = (used, avail) => (used + avail > 0 ? Math.round((used / (used + avail)) * 1000) / 10 : null);
const zero = () => ({ totalBytes: 0, usedBytes: 0, availBytes: 0 });

/*
 * v2.915(설계 bm-san-compare §4.1): 디스크 I/O 합 — **측정된 서버만** 더하고 개수를 밝힌다. 못 읽은 서버를 0 으로 더하지 않는다.
 *   measured < total 이면 부분 합(partial) — 화면이 호박색으로 따로 그린다. 측정 0 이면 속도는 null.
 */
const ioZero = () => ({ readBps: 0, writeBps: 0, totalBps: 0, busyMax: null, measured: 0, total: 0, partial: false });
function ioAdd(acc, io) {
  acc.total += 1;
  // v2.977(전체 점검 — 재현): `Number.isFinite(Number(null))` 은 참이다 — busyPct:null(v2.971 F4 경로)이 0 으로, totalBps:null 이 '측정 0' 으로 세였다. numOrNull 로 판정한다.
  const total = numOrNull(io?.totalBps);
  if (!io || total == null) return;
  acc.measured += 1;
  acc.readBps += numOrNull(io.readBps) ?? 0; acc.writeBps += numOrNull(io.writeBps) ?? 0; acc.totalBps += total;
  const busy = numOrNull(io.busyPct);
  if (busy != null && (acc.busyMax == null || busy > acc.busyMax)) acc.busyMax = busy;
}
function ioClose(acc) {
  if (!acc.measured) return { ...acc, readBps: null, writeBps: null, totalBps: null, partial: false };
  return { ...acc, partial: acc.measured < acc.total };
}

// 서버당 그룹 상한(v2.344, 사용자 요구 — 한 서버가 여러 합산 그룹에 속할 수 있게).
export const MAX_GROUPS_PER_SERVER = 3;

/**
 * 그룹 입력 정규화(순수 — registry 저장·CSV 가져오기 공용 단일 소스).
 * 배열 또는 문자열(쉼표/세미콜론/줄바꿈 구분)을 받아 trim·중복 제거하고 상한을 검증한다.
 * @returns {{groups:string[], error:string|null}}
 */
export function normalizeBmGroups(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[,;\n]/);
  const groups = []; const seen = new Set();
  for (const g of raw.map((s) => String(s).trim()).filter(Boolean)) {
    if (g.length > 64 || [...g].some((c) => c.charCodeAt(0) < 32)) return { groups: [], error: `그룹 이름이 올바르지 않습니다: ${g.slice(0, 40)}` };
    const k = g.toLowerCase();
    if (!seen.has(k)) { seen.add(k); groups.push(g); }
  }
  if (groups.length > MAX_GROUPS_PER_SERVER) return { groups: [], error: `그룹은 서버당 최대 ${MAX_GROUPS_PER_SERVER}개입니다(입력 ${groups.length}개).` };
  return { groups, error: null };
}

/** 서버 레코드의 그룹 배열 — 신형 groups 배열 우선, 구형 단일 group 문자열 하위호환. */
export const groupsOf = (s) => (Array.isArray(s?.groups) && s.groups.length ? s.groups : (s?.group ? [s.group] : []));

/**
 * @param {Array} servers listServers() 결과(redact — id·name·group·agent·mounts·enabled)
 * @param {Map<string,object>} latest id → collectServer 결과(+at). 없으면 '미수집'.
 * @returns {{ total, groups, perServer }}
 */
export function aggregate(servers, latest) {
  const perServer = [];
  const groupMap = new Map();
  const total = { ...zero(), servers: 0, ok: 0, errors: 0, pending: 0 };
  const totalIo = ioZero();

  for (const s of servers || []) {
    const r = (latest && latest.get(s.id)) || null;
    const sums = zero();
    for (const m of r?.mounts || []) {
      sums.totalBytes += m.totalBytes || 0;
      sums.usedBytes += m.usedBytes || 0;
      sums.availBytes += m.availBytes || 0;
    }
    const groups = groupsOf(s);
    // v2.915: 디스크 I/O 표본(없으면 ioError 가 사유). v2.971: 누적 카운터(counters — 디스크별 맵 포함)는 시계열 DB 재료라 화면 응답에 싣지 않는다
    //   (서버당 디스크 수 × 6 수 — 현황 응답이 그만큼 커진다 · 화면은 쓰지 않는다).
    const io = r?.ok && r.io && typeof r.io === 'object' ? (({ counters, ...pub }) => pub)(r.io) : null;
    const row = {
      id: s.id, name: s.name || s.host, host: s.host,
      groups, group: groups.join(', '), // group(문자열)은 표시/하위호환용 — 진실은 groups 배열
      agent: s.agent || '',
      // v2.915(설계 §4.4): 법인 — 호출부가 corp.datacenterOfBmServer 로 채워 넣은 값을 그대로 싣는다(없으면 '').
      datacenterId: String(s.datacenterId || ''), datacenterSource: String(s.datacenterSource || ''),
      enabled: s.enabled !== false, mountCount: (s.mounts || []).length,
      ...sums, usedPct: pct(sums.usedBytes, sums.availBytes),
      ok: !!r?.ok, error: r?.error || null, missing: r?.missing || [], at: r?.at || null,
      authStopped: r?.authStopped || null,   // v2.590: 인증 실패로 주기 수집이 멈췄다(화면이 말한다)
      ...(r?.pwUnproven === true ? { pwUnproven: true } : {}),   // 19회차 PN-L5: 서버가 비밀번호를 묻지 않고 받아 준 수집(읽기는 사실 · 비밀번호 확인 아님 — 정지가 풀리지 않는 까닭)
      credCode: r && !r.ok ? String(r.credCode ?? r.authErrorCode ?? '') : '',   // 키볼트: 계정 때문에 접속하지 않은 까닭의 코드(화면이 문구를 뜯어 보지 않게)
      mounts: r?.mounts || [],
      io, ioError: r?.ok ? (io ? null : (r.ioError || (r.io === undefined ? 'edge-legacy' : null))) : null,
    };
    perServer.push(row);
    if (s.enabled === false) continue;      // 비활성 서버는 합계·그룹에서 제외(표에는 남김)
    total.servers++;
    if (!r) { total.pending++; }
    else if (r.ok) {
      total.ok++;
      total.totalBytes += sums.totalBytes; total.usedBytes += sums.usedBytes; total.availBytes += sums.availBytes;
      ioAdd(totalIo, io);
    } else total.errors++;

    // 멀티 그룹(v2.344): 서버가 속한 '모든' 그룹에 합산된다 — 그룹 표의 합이 전체 KPI 보다
    // 클 수 있음(의도: 그룹은 관점별 묶음이지 분할이 아님). 전체 KPI 는 서버당 1회만 집계.
    for (const g of groups.length ? groups : ['']) {
      if (!groupMap.has(g)) groupMap.set(g, { name: g || '(그룹 없음)', servers: 0, ok: 0, errors: 0, pending: 0, ...zero(), io: ioZero(), members: [] });
      const gm = groupMap.get(g);
      gm.servers++;
      gm.members.push(s.id);
      if (!r) gm.pending++;
      else if (r.ok) { gm.ok++; gm.totalBytes += sums.totalBytes; gm.usedBytes += sums.usedBytes; gm.availBytes += sums.availBytes; ioAdd(gm.io, io); }
      else gm.errors++;
    }
  }

  const groups = [...groupMap.values()]
    .map((g) => ({ ...g, usedPct: pct(g.usedBytes, g.availBytes), io: ioClose(g.io) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { total: { ...total, usedPct: pct(total.usedBytes, total.availBytes), io: ioClose(totalIo) }, groups, perServer };
}
