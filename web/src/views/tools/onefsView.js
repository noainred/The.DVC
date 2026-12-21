/**
 * 아이실론 OneFS 화면(v3.108.0) — 시안 docs/design/isilon-onefs(Main · Change) 의 카드 · 표 · 패널 문구를 만드는 순수 함수(onefsView.test.js).
 *
 * 사용자 지적(2026-12-19): v3.89.0 화면이 컨펌한 시안과 많이 달랐다 — 이 모듈은 시안의 글자 모양을 그대로 만든다.
 *   · 용량 카드 '612.4 / 864.0 TiB' · '71% 사용 · HDD 598.1 · SSD 14.3 TiB'
 *   · 노드 표 '75.6 / 108 TiB' · '92 / 141 Mb/s' · 상태 '주의 — 드라이브 1'
 *   · SMB 권한 'DOM\design-rw 전체 · Everyone 읽기' · 쿼터 상태 '권고 초과' · 스냅샷 만료 '만료 없음'
 * 규칙: 못 읽은 값은 '—'(0 으로 쓰지 않는다 · 단위를 붙이지 않는다 — numOrNull) · 노드 상태 판정은 서버 healthWord 결과(state)를 그대로 쓴다.
 */
import { numOrNull } from '../../numOrNull.js';
import { pctTone } from './storageUsageText.js';
import { isStaleSnap, faultJudgeOpts } from './storageFaultText.js';

const KiB = 1024;
const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
const pad = (n) => String(n).padStart(2, '0');

/** 시안 막대 색(톤 → 색). 시안: 정상 #60a5fa · 주의 #fbbf24 · 이상 #f87171. */
export const BAR_COLOR = Object.freeze({ ok: '#60a5fa', warn: '#fbbf24', bad: '#f87171', unk: '#64748b' });

/* ── 메뉴 ─────────────────────────────────────────────── */

/**
 * 메뉴 옆 표시(시안 범례): 표시 없음 = 지금도 포탈이 이 영역을 읽고 있음 · '새 수집' = 새로 읽어야 함 · '요청 시' = 누를 때만 읽음.
 * 카탈로그의 area(수집 중인 영역)가 없으면 '새 수집', 경로를 줘야 읽는 탭(ask)이 있으면 '요청 시'.
 */
export function menuMark(menu) {
  if (!menu) return null;
  if ((menu.tabs || []).some((t) => t.ask)) return { label: '요청 시', tone: 'unk' };
  if (!menu.area) return { label: '새 수집', tone: 'info' };
  return null;
}
/** 메뉴 이름의 괄호 덧말을 뺀 짧은 이름 — 'Windows 공유 (SMB)' → 'Windows 공유'. */
export function shortLabel(label) {
  const s = String(label || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  return s || String(label || '');
}
/** 시안 소제목 경로 — '프로토콜 › Windows 공유'. */
export function crumbOf(groupLabel, menuLabel) {
  return `${groupLabel || ''} › ${shortLabel(menuLabel)}`;
}
/** 화면에 보이는 탭(숨김 탭 제외 — 대시보드 연결 수처럼 카드가 대신 읽는 탭). */
export function visibleTabs(menu) {
  return (menu?.tabs || []).filter((t) => !t.hidden);
}

/* ── 수 · 크기 · 시각 ──────────────────────────────────── */

function unitIndex(bytes) {
  let i = 0; let x = bytes;
  while (x >= KiB && i < UNITS.length - 1) { x /= KiB; i += 1; }
  return i;
}
const inUnit = (bytes, i) => bytes / KiB ** i;
const fix = (x, d) => x.toFixed(d);

/** '612.4 / 864.0 TiB' — 단위는 전체 값으로 고르고 둘 다 소수 한 자리(PiB 는 두 자리). 못 읽은 쪽은 '—'. */
export function capacityPair(used, total) {
  const t = numOrNull(total); const u = numOrNull(used);
  if (t === null || t <= 0) return { used: u === null ? '—' : sizeText(u), total: '—', unit: '' };
  const i = unitIndex(t);
  const d = UNITS[i] === 'PiB' ? 2 : 1;
  return { used: u === null ? '—' : fix(inUnit(u, i), d), total: fix(inUnit(t, i), d), unit: UNITS[i] };
}
/** 노드 HDD '75.6 / 108 TiB' — 100 이상은 정수, 아래는 소수 한 자리(시안 그대로). */
export function nodePair(used, total) {
  const t = numOrNull(total); const u = numOrNull(used);
  if (t === null || t <= 0) return '—';
  const i = unitIndex(t);
  const f = (x) => { const v = inUnit(x, i); return fix(v, v >= 100 ? 0 : 1); };
  return `${u === null ? '—' : f(u)} / ${f(t)} ${UNITS[i]}`;
}
/** 크기 하나 '1.8 TiB' · '212 GiB'(100 이상 정수). */
export function sizeText(bytes) {
  const n = numOrNull(bytes);
  if (n === null || n < 0) return '—';
  const i = unitIndex(n);
  const v = inUnit(n, i);
  return `${i ? fix(v, v >= 100 ? 0 : 1) : v} ${UNITS[i]}`;
}
/**
 * 같은 단위로 맞춘 크기 묶음 — 시안 '612.4 / 864.0 TiB' 옆 'HDD 598.1 · SSD 14.3 TiB'.
 * v3.114.0 반증 11: 단위는 큰 숫자(capacityPair)와 **같은 기준(전체 용량)** · 자릿수도 같게(PiB 두 자리) — 예전은 사용량으로 골라 'PiB' 옆에 'TiB' 가 섞였다.
 * 못 읽은 값은 '—' 이고 그 뒤에 단위를 붙이지 않는다(단위는 마지막 숫자 뒤에).
 */
export function mediaText(items, basis) {
  const b = numOrNull(basis);
  const known = items.map((x) => numOrNull(x.v)).filter((v) => v !== null);
  if (!known.length) return items.map((x) => `${x.label} —`).join(' · ');
  const i = unitIndex(b !== null && b > 0 ? b : Math.max(...known, 1));
  const d = UNITS[i] === 'PiB' ? 2 : 1;
  const lastNum = items.map((x) => numOrNull(x.v) !== null).lastIndexOf(true);
  return items.map((x, k) => {
    const v = numOrNull(x.v);
    return `${x.label} ${v === null ? '—' : fix(inUnit(v, i), d)}${k === lastNum ? ` ${UNITS[i]}` : ''}`;
  }).join(' · ');
}
/** bits/s → 'Mb/s' 정수 · 'Gb/s' 소수 둘. */
export function mbps(bps) { const n = numOrNull(bps); return n === null ? null : Math.round(n / 1e6); }
export function gbps(bps) { const n = numOrNull(bps); return n === null ? null : (n / 1e9).toFixed(2); }
/** 시각(ms 또는 초) → 'MM-DD HH:mm' (브라우저 현지 시각). 못 읽음 '—'. */
export function shortTime(t) {
  const n = numOrNull(t);
  if (n === null || n <= 0) return '—';
  const d = new Date(n < 1e12 ? n * 1000 : n);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function shortDate(t) {
  const s = shortTime(t);
  return s === '—' ? s : s.slice(0, 5);
}
export function clockTime(ms) {
  const n = numOrNull(ms);
  if (n === null || n <= 0) return '—';
  const d = new Date(n);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function intText(n) {
  const v = numOrNull(n);
  return v === null ? '—' : Math.round(v).toLocaleString('en-US');
}

/* ── 상태 줄 ──────────────────────────────────────────── */

/**
 * 연결 태그 — 수집 스냅샷 기준. v3.114.0 반증 8: 낡은 스냅샷을 '연결 정상' 으로 보이지 않는다 — 낡음 판정은 스토리지 현황과 같은
 * storageFaultText.isStaleSnap 하나(경계 = 서버가 준 주기 · judge 는 /summary 응답). 주기를 모르면 낡음을 판정하지 않는다(스토리지 현황과 같다).
 */
export function connTag(summary, { judge = null, agent = '', now = Date.now() } = {}) {
  if (!summary || !summary.collected) return { tone: 'unk', label: '수집 전' };
  if (!summary.ok) return { tone: 'bad', label: '연결 실패' };
  const stale = judge ? isStaleSnap({ agent: agent || '', snap: { collectedAt: summary.collectedAt, staleMs: summary.staleMs } }, faultJudgeOpts(judge, now)) : false;
  if (stale) return { tone: 'warn', label: '수집 오래됨' };
  return { tone: 'ok', label: '연결 정상' };
}
/** 수집 경로 문구 — 시안 '법인 엣지 → 로컬 클러스터'. */
/** 시안 ② 1단계 고급 설정 안내 — 세 칸까지는 모두, 넘으면 앞 셋 + ' 등'. */
export function advNote(labels) {
  const ls = (labels || []).filter(Boolean);
  if (!ls.length) return '';
  const head = ls.length > 3 ? `${ls.slice(0, 3).join(' · ')} 등` : ls.join(' · ');
  return `고급 설정(${head})은 접어 둡니다 — 건드리지 않으면 클러스터 기본값 그대로 보냅니다.`;
}
/** OneFS 버전 글자 — 수집값이 'OneFS 9.5.0.4' 처럼 앞에 제품 이름을 달고 오면 뗀다(화면이 'OneFS' 를 이미 붙인다). 못 읽으면 '—'. */
export function versionText(v) {
  const t = String(v ?? '').trim().replace(/^onefs\s+/i, '');
  return t || '—';
}
export function collectText(dev) {
  if (!dev) return '—';
  if (dev.demo) return '데모 — 장비에 접속하지 않음';
  return dev.agent ? '법인 엣지 → 로컬 클러스터' : '중앙 → 클러스터(이 법인에는 엣지가 없음)';
}

/* ── 대시보드 카드 ────────────────────────────────────── */

/** 용량 카드 — 막대 색은 스토리지 현황과 같은 판정(storageUsageText.pctTone). */
export function capacityCard(summary) {
  const cap = summary?.capacity || null;
  const pair = capacityPair(cap?.usedBytes, cap?.totalBytes);
  const pct = numOrNull(cap?.pct);
  const tone = pctTone(pct);
  const md = summary?.media || null;
  const mText = md && (md.hdd || md.ssd) ? mediaText([{ label: 'HDD', v: md.hdd?.usedBytes ?? null }, { label: 'SSD', v: md.ssd?.usedBytes ?? null }], cap?.totalBytes ?? cap?.usedBytes) : '';
  return {
    big: pair.used, total: pair.total, unit: pair.unit,
    pct, barPct: pct === null ? 0 : Math.max(0, Math.min(100, pct)),
    color: tone === 'crit' ? BAR_COLOR.bad : tone === 'warn' ? BAR_COLOR.warn : tone === 'ok' ? BAR_COLOR.ok : BAR_COLOR.unk,
    foot: `${pct === null ? '—' : `${Math.round(pct)}%`} 사용${mText ? ` · ${mText}` : ''}`,
  };
}

/** 드라이브 상태 — 교체가 필요한 것. EMPTY(빈 베이)는 드라이브로 세지 않는다. */
const DRIVE_BAD = /^(REPLACE|SMARTFAIL|FAILED|STALLED|PREPARING_TO_SMARTFAIL)/i;
/** hardware.drives 응답 → { total, bad, byNode: Map(lnn → 교체 필요 수) } · 못 읽었으면 null. */
export function driveStats(data) {
  const nodes = Array.isArray(data?.nodes) ? data.nodes : null;
  if (!nodes) return null;
  let total = 0; let bad = 0;
  const byNode = new Map();
  for (const n of nodes) {
    const lnn = n?.lnn ?? n?.id;
    for (const d of Array.isArray(n?.drives) ? n.drives : []) {
      const st = String(d?.ui_state || d?.state || '');
      if (/^EMPTY/i.test(st)) continue;
      total += 1;
      if (DRIVE_BAD.test(st)) { bad += 1; byNode.set(String(lnn), (byNode.get(String(lnn)) || 0) + 1); }
    }
  }
  return { total, bad, byNode };
}
/** 노드 한 줄의 상태 태그 — 드라이브 교체가 있으면 '주의 — 드라이브 N'(먼저), 그다음 노드 상태. */
export function nodeTag(node, drives) {
  const k = drives?.byNode?.get(String(node?.id)) || 0;
  const h = String(node?.health ?? '').trim();
  // 시안 '주의 — 드라이브 1' 은 드라이브 때문에 주의(attn) · 성능 저하(degraded)인 노드다. 노드 자체가 내려간(down · offline · smartfail …) 이상은
  // 드라이브 문제가 함께 있어도 주의로 낮추지 않는다(v3.108.0 변이 검증 중 발견 — 예전 순서는 down 노드를 주황으로 보였다).
  if (k > 0 && (node?.state !== 'bad' || /^(att|degraded$)/i.test(h))) return { tone: 'warn', label: `주의 — 드라이브 ${k}` };
  if (node?.state === 'bad') return { tone: 'bad', label: `${h ? `이상 — ${h}` : '이상'}${k > 0 ? ` · 드라이브 ${k}` : ''}` };
  if (node?.state === 'unknown') return { tone: 'unk', label: '못 읽음' };
  return { tone: 'ok', label: '정상' };
}
/**
 * 표에 없는 노드 — 수집 스냅샷은 노드 목록을 앞 64대까지만 싣는다(storage/collectors/isilon.js) · 이상 · 못 읽음 수는 전체 노드로 센다(nodes.unhealthy · unknown).
 * v3.114.0 반증 3: 예전 카드는 잘린 목록만 세어 65번째 이후의 이상 노드가 사라졌다. 없으면 null.
 * @returns {{ rest:number, bad:number, unk:number, ok:number }|null}
 */
export function nodeOverflow(summary) {
  const list = summary?.nodes?.list || [];
  const count = numOrNull(summary?.nodes?.count);
  if (count === null || count <= list.length) return null;
  const rest = count - list.length;
  const badIn = list.filter((n) => n?.state === 'bad').length;
  const unkIn = list.filter((n) => n?.state === 'unknown').length;
  const uh = numOrNull(summary?.nodes?.unhealthy); const uk = numOrNull(summary?.nodes?.unknown);
  const bad = Math.min(rest, Math.max(0, (uh ?? badIn) - badIn));
  const unk = Math.min(rest - bad, Math.max(0, (uk ?? unkIn) - unkIn));
  // 전체 이상 · 못 읽음 수를 모르면 나머지를 정상으로 단정하지 않는다
  const unknownRest = uh === null || uk === null;
  return { rest, bad, unk: unknownRest ? rest - bad : unk, ok: unknownRest ? 0 : rest - bad - unk };
}
/** 노드 표 끝의 묶음 줄 — 시안 '4 ~ 8 | 정상 5 | 노드마다 한 줄' 모양으로 표 밖 노드를 한 줄에. */
export function nodeOverflowRow(summary) {
  const o = nodeOverflow(summary);
  if (!o) return null;
  const list = summary?.nodes?.list || [];
  // v3.114.0 반증 재확인(낮음 4): 한 가지만 보이면 '이상 1' 옆의 못 읽음 · 정상이 사라졌다 — 있는 것을 모두(카드 태그와 같은 순서) · 색은 가장 나쁜 것
  const label = [o.ok ? `정상 ${o.ok}` : '', o.bad ? `이상 ${o.bad}` : '', o.unk ? `못 읽음 ${o.unk}` : ''].filter(Boolean).join(' · ');
  const tag = { tone: o.bad ? 'bad' : o.unk ? 'unk' : 'ok', label };
  return { id: `나머지 ${o.rest}대`, tag, note: `수집 값은 앞 ${list.length}대까지만 실립니다 — 이 ${o.rest}대는 줄마다 보지 못합니다` };
}
/** 노드 카드 — 수 · 태그(정상은 늘, 나머지는 있을 때만) · 드라이브 줄. */
export function nodesCard(summary, drives) {
  const list = summary?.nodes?.list || [];
  const count = numOrNull(summary?.nodes?.count) ?? (list.length || null);
  const c = { ok: 0, warn: 0, bad: 0, unk: 0 };
  for (const n of list) c[nodeTag(n, drives).tone] += 1;
  const o = nodeOverflow(summary);
  if (o) { c.ok += o.ok; c.bad += o.bad; c.unk += o.unk; }
  const tags = [{ tone: 'ok', label: `정상 ${c.ok}` }];
  if (c.warn) tags.push({ tone: 'warn', label: `주의 ${c.warn}` });
  if (c.bad) tags.push({ tone: 'bad', label: `이상 ${c.bad}` });
  if (c.unk) tags.push({ tone: 'unk', label: `못 읽음 ${c.unk}` });
  const foot = drives ? `드라이브 ${intText(drives.total)} 중 교체 필요 ${intText(drives.bad)}` : '드라이브 — (읽지 못함)';
  return { big: count === null ? '—' : String(count), tags: list.length ? tags : [], foot };
}
/** 노드 표 한 줄. */
export function nodeRow(node, drives) {
  const tag = nodeTag(node, drives);
  const hp = numOrNull(node?.hdd?.pct);
  const inM = mbps(node?.inBps); const outM = mbps(node?.outBps);
  const cpu = numOrNull(node?.cpuPct);
  return {
    id: node?.id ?? '—', tag,
    barPct: hp === null ? null : Math.max(0, Math.min(100, hp)), barColor: BAR_COLOR[tag.tone],
    hdd: nodePair(node?.hdd?.usedBytes, node?.hdd?.totalBytes),
    ssd: node?.ssd ? sizeText(node.ssd.totalBytes) : '—',
    io: inM === null && outM === null ? '—' : `${inM ?? '—'} / ${outM ?? '—'} Mb/s`,
    cpu: cpu === null ? '—' : `${Math.round(cpu)}%`,
  };
}

const SEV = (s) => {
  const v = String(s || '').toLowerCase();
  if (v === 'emergency' || v === 'critical') return 'crit';
  if (v === 'warning') return 'warn';
  return 'info';
};
/**
 * 목록을 다 받았는가 — OneFS 는 한 번에 limit 개까지 주고 나머지는 resume 토큰 · total 로 알린다(menu.js 의 limit=1000 · 500).
 * v3.114.0 반증 7: 잘린 목록을 전체처럼 세지 않게. value 는 읽기 결과(exec — truncated 는 포탈이 자른 것).
 * @returns {{ more:boolean, total:number|null }} total 은 장비가 알려 준 전체 수가 받은 수보다 클 때만.
 */
export function listMore(value, n) {
  const d = value?.data;
  const total = numOrNull(d?.total);
  const resume = typeof d?.resume === 'string' && d.resume !== '';
  const bigger = total !== null && total > n;
  return { more: resume || !!value?.truncated || bigger, total: bigger ? total : null };
}
const moreText = (n, more) => (!more?.more ? '' : more.total !== null ? `전체 ${intText(more.total)}개 중 앞 ${intText(n)}개만 읽음` : `앞 ${intText(n)}개만 읽음 — 더 있음`);

/** events.open 응답 → 미해결 이벤트 카드. 못 읽었으면 수집 스냅샷의 미해결 수로(태그 없음). more = listMore(…). */
export function eventsCard(data, summary, more = null) {
  const groups = Array.isArray(data?.eventgroups) ? data.eventgroups.filter((e) => e && !e.resolved) : null;
  if (!groups) {
    const n = numOrNull(summary?.alerts?.unresolved);
    return { big: n === null ? '—' : String(n), tags: [], foot: '이벤트 목록을 읽지 못했습니다 — 수는 수집 스냅샷' };
  }
  const c = { crit: 0, warn: 0, info: 0 };
  let latest = null;
  for (const e of groups) {
    c[SEV(e.severity)] += 1;
    const t = numOrNull(e.time_noticed);
    if (t !== null && (latest === null || t > latest)) latest = t;
  }
  const tags = [];
  if (c.crit) tags.push({ tone: 'bad', label: `위급 ${c.crit}` });
  if (c.warn) tags.push({ tone: 'warn', label: `경고 ${c.warn}` });
  if (c.info) tags.push({ tone: 'info', label: `정보 ${c.info}` });
  if (more?.more) return { big: more.total !== null ? intText(more.total) : `${intText(groups.length)}+`, tags, foot: `${moreText(groups.length, more)} — 태그는 읽은 것만 셈` };
  return { big: String(groups.length), tags, foot: latest === null ? '미해결 이벤트 없음' : `가장 최근 ${shortTime(latest)}` };
}
/** overview.clients 응답(stats) → { smb, nfs } — 못 읽으면 null. */
export function clientCounts(data) {
  const rows = Array.isArray(data?.stats) ? data.stats : null;
  if (!rows) return null;
  let smb = null; let nfs = null; let missing = 0;
  for (const r of rows) {
    const v = numOrNull(r?.value);
    if (v === null) { missing += 1; continue; }
    if (/connected\.smb$/.test(String(r?.key))) smb = (smb || 0) + v;
    if (/connected\.nfs$/.test(String(r?.key))) nfs = (nfs || 0) + v;
  }
  return { smb, nfs, partial: missing > 0 };
}
/** 처리량 카드 — 노드 합(외부 네트워크). 노드 값이 하나도 없으면 '—'. */
export function throughputCard(summary, clients) {
  const list = summary?.nodes?.list || [];
  let inS = null; let outS = null; let full = 0;
  for (const n of list) {
    const i = numOrNull(n.inBps); const o = numOrNull(n.outBps);
    if (i !== null) inS = (inS || 0) + i;
    if (o !== null) outS = (outS || 0) + o;
    if (i !== null && o !== null) full += 1;
  }
  // v3.114.0 반증 10: 일부 노드만 더한 값은 클러스터 전체로 보이지 않는다 — 몇 대의 합인지 밝힌다(표 밖 노드 포함)
  const count = Math.max(numOrNull(summary?.nodes?.count) ?? list.length, list.length);
  const both = inS === null && outS === null ? null : (inS || 0) + (outS || 0);
  const partial = (inS === null) !== (outS === null);
  return {
    big: both === null || partial ? '—' : gbps(both), unit: both === null || partial ? '' : 'Gb/s',
    io: `In ${inS === null ? '—' : gbps(inS)} · Out ${outS === null ? '—' : gbps(outS)} Gb/s`,
    conn: clients ? `연결 SMB ${intText(clients.smb)} · NFS ${intText(clients.nfs)}${clients.partial ? ' (일부 노드 값만)' : ''}` : '연결 — (읽지 못함)',
    partial: inS !== null || outS !== null ? (full < count ? `노드 ${intText(count)}대 중 ${intText(full)}대의 합` : '') : '',
  };
}

/* ── 표 문구 ──────────────────────────────────────────── */

const PERM = { full: '전체', change: '변경', read: '읽기' };
/** 잘 알려진 대상의 한글 이름 — 시안 ① 'home' 공유의 '본인 전체'(OneFS 'Creator Owner'). 그 밖은 장비가 준 이름 그대로. */
const WELL_KNOWN = { 'creator owner': '본인' };
/** SMB 권한 목록 → 'DOM\design-rw 전체 · Everyone 읽기'(거부는 '(거부)'). */
export function permsText(perms) {
  if (!Array.isArray(perms) || !perms.length) return '—';
  return perms.map((p) => {
    const raw = p?.trustee?.name || p?.trustee?.id || '?';
    const who = WELL_KNOWN[String(raw).toLowerCase()] || raw;
    const what = PERM[String(p?.permission || '').toLowerCase()] || String(p?.permission || '');
    return `${who} ${what}${p?.permission_type === 'deny' ? '(거부)' : ''}`.trim();
  }).join(' · ');
}
/** 요청 미리보기용 영문 권한 — 'DOM\apollo-rw full · Everyone read'(시안 ② 그대로). */
export function permsWire(perms) {
  if (!Array.isArray(perms) || !perms.length) return '[]';
  return perms.map((p) => `${p?.trustee?.name || '?'} ${p?.permission || ''}${p?.permission_type === 'deny' ? ' deny' : ''}`.trim()).join(' · ');
}

const QTYPE = { directory: '디렉터리', user: '사용자', group: '그룹', 'default-user': '기본 사용자', 'default-group': '기본 그룹', 'default-directory': '기본 디렉터리' };
/** 쿼터 한 줄 — 유형 · 경로 · 사용량 · 하드 한도 · 사용률 막대 · 상태 태그. */
export function quotaRow(q) {
  const th = q?.thresholds || {};
  const used = numOrNull(q?.usage?.fslogical ?? q?.usage?.logical);
  const hard = numOrNull(th.hard);
  const anyLimit = hard !== null || numOrNull(th.soft) !== null || numOrNull(th.advisory) !== null;
  let tag;
  if (th.hard_exceeded) tag = { tone: 'bad', label: '하드 한도 도달' };
  else if (th.soft_exceeded) tag = { tone: 'warn', label: '소프트 초과' };
  else if (th.advisory_exceeded) tag = { tone: 'warn', label: '권고 초과' };
  else if (!anyLimit) tag = { tone: 'unk', label: '집계' };
  else tag = { tone: 'ok', label: '정상' };
  const pct = hard !== null && hard > 0 && used !== null ? Math.round((used / hard) * 100) : null;
  return {
    type: QTYPE[q?.type] || String(q?.type || '—'),
    path: `${q?.path || '—'}${q?.persona?.name ? ` · ${q.persona.name}` : ''}`,
    used: used === null ? '—' : sizeText(used),
    hard: hard !== null ? sizeText(hard).replace(/\.0 /, ' ') : null,   // 시안 '50 TiB' — 한도는 떨어지는 값이라 .0 을 붙이지 않는다
    hardNote: hard !== null ? '' : anyLimit ? '하드 한도 없음' : '한도 없음(집계만)',
    pct, barPct: pct === null ? null : Math.max(0, Math.min(100, pct)), barColor: BAR_COLOR[tag.tone],
    tag, exceeded: !!(th.hard_exceeded || th.soft_exceeded || th.advisory_exceeded),
    usedRaw: used, hardRaw: hard,
  };
}
/** 소제목의 개수 문구 — 시안 '공유 4개' · '쿼터 214개 중 한도 초과 2' · 스냅샷은 카드가 대신해 없음. more = listMore(…)(잘렸으면 밝힌다). */
export function countText(menuKey, tab, rows, more = null) {
  if (!tab?.list || !Array.isArray(rows)) return '';
  if (menuKey === 'snapshots' && tab.key === 'snapshots') return '';
  const n = rows.length;
  if (menuKey === 'quotas' && tab.key === 'quotas') {
    const over = rows.filter((q) => quotaRow(q).exceeded).length;
    return more?.more ? `쿼터 ${moreText(n, more)} · 읽은 것 중 한도 초과 ${over}` : `쿼터 ${n.toLocaleString('en-US')}개 중 한도 초과 ${over}`;
  }
  return more?.more ? `${tab.label} ${moreText(n, more)}` : `${tab.label} ${n.toLocaleString('en-US')}개`;
}

/** 스냅샷 카드 3장 — 수(예약 · 수동) · 차지하는 용량(클러스터 용량 대비) · 7일 안에 만료(만료 없음). */
export function snapshotCards(rows, capacityTotal, nowSec, more = null) {
  const list = Array.isArray(rows) ? rows : [];
  const scheds = new Set();
  let manual = 0; let size = 0; let sizeKnown = false; let soon = 0; let never = 0;
  for (const s of list) {
    if (s?.schedule) scheds.add(String(s.schedule)); else manual += 1;
    const b = numOrNull(s?.size);
    if (b !== null) { size += b; sizeKnown = true; }
    const ex = numOrNull(s?.expires);
    if (ex === null || ex <= 0) never += 1;
    else if (ex >= nowSec && ex <= nowSec + 7 * 86400) soon += 1;
  }
  const total = numOrNull(capacityTotal);
  const sz = sizeKnown ? sizeText(size).split(' ') : ['—', ''];
  const part = more?.more ? ` (${moreText(list.length, more)})` : '';
  return [
    { label: '스냅샷', big: more?.more ? (more.total !== null ? intText(more.total) : `${intText(list.length)}+`) : intText(list.length), unit: '',
      foot: `예약 ${scheds.size}개가 만든 것 ${intText(list.length - manual)} · 수동 ${intText(manual)}${part}` },
    { label: '차지하는 용량', big: sz[0], unit: sz[1] || '', foot: `${sizeKnown && total ? `클러스터 용량의 ${((size / total) * 100).toFixed(1)}%` : '클러스터 용량 대비 —'}${part ? ' · 읽은 것만 더함' : ''}` },
    { label: '7일 안에 만료', big: intText(soon), unit: '', foot: `만료 없는 스냅샷 ${intText(never)}${part ? ' · 읽은 것만 셈' : ''}` },
  ];
}
/** 스냅샷 한 줄의 만료 칸 — 만료 없음은 태그. */
export function snapExpiry(s) {
  const ex = numOrNull(s?.expires);
  if (ex === null || ex <= 0) return { tag: { tone: 'warn', label: '만료 없음' } };
  return { text: shortDate(ex) };
}

/** 검색(이름 · 경로 · 설명) — 대소문자 무시 · 빈 검색은 전부. */
export function searchRows(rows, q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return rows;
  return rows.filter((r) => ['name', 'id', 'path', 'description'].some((k) => String(r?.[k] ?? '').toLowerCase().includes(s))
    || (Array.isArray(r?.paths) && r.paths.some((p) => String(p).toLowerCase().includes(s))));
}

/** 오른쪽 상세 패널의 줄 — 객체를 점 경로로 한 단계 펼친다(배열 · 깊은 객체는 글자로). */
export function detailRows(row, fmtOf = () => null) {
  if (!row || typeof row !== 'object') return [];
  const out = [];
  for (const k of Object.keys(row)) {
    if (k.startsWith('@')) continue;
    const v = row[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const k2 of Object.keys(v)) out.push({ k: `${k}.${k2}`, v: v[k2], fmt: fmtOf(`${k}.${k2}`) });
    } else out.push({ k, v, fmt: fmtOf(k) });
  }
  return out;
}

/* ── 변경 흐름(시안 ②) ───────────────────────────────── */

/** 행 하나의 이름(대상 표시용). */
export function targetOf(row, idKey) {
  if (!row) return '';
  const v = row[idKey || 'id'] ?? row.name ?? row.id ?? '';
  return `${row['@lnn'] != null ? `노드 ${row['@lnn']} · ` : ''}${String(v)}`;
}
/** 메뉴 이름 괄호의 영문 표식 — 'Windows 공유 (SMB)' → 'SMB '(한글이면 없음). 시안 '하는 일' · 감사 줄 'SMB 공유 만들기'. */
export function menuTag(menu) {
  const tag = /\(([^)]+)\)\s*$/.exec(String(menu?.label || ''))?.[1];
  return tag && !/[가-힣]/.test(tag) ? `${tag} ` : '';
}
/** 끝 '/' 떼기 — 선형(정규식 '/\/+$/' 금지 규칙 — 장비 출력에 O(n²)). '/' 하나는 남긴다. */
export function trimSlash(p) {
  let t = String(p ?? '');
  let e = t.length;
  while (e > 1 && t.charCodeAt(e - 1) === 47) e -= 1;
  return t.slice(0, e);
}
/**
 * 만들 경로의 부모 · 이름 — '/ifs/data/projects/apollo/' → { parent:'/ifs/data/projects', name:'apollo' }. /ifs 아래가 아니면 null.
 * (확인 단계에서 부모 폴더를 한 번 읽어 그 이름이 이미 있는지 본다 — 사용자 결정 2026-12-20 '폴더를 읽어 정확히')
 */
export function parentOf(path) {
  const t = trimSlash(String(path ?? '').trim());
  if (!t.startsWith('/ifs/') || t.length > 1024) return null;
  const i = t.lastIndexOf('/');
  const name = t.slice(i + 1);
  if (!name || name === '.' || name === '..') return null;
  return { parent: t.slice(0, i), name };
}
/**
 * 부모 폴더 읽기 결과 → 그 이름이 있는가. 'absent'(없음 — 폴더 1개 생성) · 'present'(폴더가 이미 있음) · 'file'(같은 이름의 파일) · 'unknown'(읽지 못함 · 목록이 잘림).
 * 부모가 없을 때(404)는 'unknown' — 여러 단계를 만들 수 있어 '1개' 라고 단정하지 않는다.
 */
export function folderState(res, name) {
  if (!res || !res.ok) return 'unknown';
  const kids = Array.isArray(res.value?.data?.children) ? res.value.data.children : null;
  if (!kids) return 'unknown';
  const hit = kids.find((c) => String(c?.name ?? '') === name);
  if (hit) return String(hit.type || '').toLowerCase() === 'container' ? 'present' : 'file';
  return listMore(res.value, kids.length).more ? 'unknown' : 'absent';
}
const FOLDER_TEXT = {
  absent: ' · 폴더 1개 생성',
  present: ' · 폴더는 이미 있음(새로 만들지 않음)',
  file: ' · 그 경로에 같은 이름의 파일이 있음(클러스터가 거절할 수 있음)',
  unknown: ' · 폴더가 있는지 확인하지 못함(없으면 만듦)',
  loading: ' · 폴더가 있는지 확인하는 중…',
};
/** '하는 일' — 시안 "SMB 공유 ‘proj-apollo’ 를 새로 만든다 · 폴더 1개 생성". folder = folderState(…) 또는 'loading'. */
export function doingText(a, menu, { params, row, changes, idKey, tabLabel, folder = null } = {}) {
  const tag = menuTag(menu).trim();
  const noun = String(a?.label || '').replace(/\s*(만들기|수정|삭제|추가)$/, '').trim();
  const head = `${tag ? `${tag} ` : ''}${noun || tabLabel || shortLabel(menu?.label)}`;
  const name = row ? targetOf(row, idKey) : String(params?.name ?? params?.path ?? '').trim();
  const q = name ? ` ‘${name}’` : '';
  const made = /(만들기|추가)$/.test(String(a?.label || ''));
  if (a?.kind === 'create' && made) return `${head}${q} 를 새로 만든다${params?.create_path === true ? FOLDER_TEXT[folder] || FOLDER_TEXT.unknown : ''}`;
  if (a?.kind === 'delete') return `${head}${q} 를 지운다`;
  if (a?.kind === 'edit') return `${head}${q} 의 칸 ${Object.keys(changes || {}).length}개를 바꾼다`;
  if (a?.kind === 'settings') return `${shortLabel(menu?.label)} 설정 칸 ${Object.keys(changes || {}).length}개를 바꾼다`;
  return `${tag ? `${tag} ` : ''}${a?.label || ''}${q ? ` —${q}` : ''}`;
}
/** '실행 위치' — 시안 "폴란드 법인 엣지 → 로컬 클러스터 (중앙은 작업만 보냄)". */
export function whereText(dev) {
  if (!dev) return '—';
  if (dev.demo) return '데모 — 장비에 보내지 않음(포탈 안에서 결과만 만듦)';
  const corp = dev.datacenter ? `${dev.datacenter} ` : '';
  return dev.agent ? `${corp}엣지 → 로컬 클러스터 (중앙은 작업만 보냄)` : '중앙 → 클러스터 (이 법인에는 엣지가 없어 중앙이 직접 보냄)';
}
/** 미리보기(POST /preview 응답) → 요청 상자 줄들. 권한 칸은 시안처럼 한 줄로. */
/** 8진수 칸 — 서버 plan.fieldValue 'octal' 과 같은 형식(server/test 가 같은 입력으로 대조한다). */
export const OCTAL_RE = /^0?[0-7]{1,4}$/;
export const OCTAL_MAX = 0o7777;
/** 정수 → '0700' 꼴(앞에 0 을 붙인 8진수 · 세 자리 미만은 0 으로 채움 — 0 → '0000' · 7 → '0007'). */
export function octalText(n) { return `0${n.toString(8).padStart(3, '0')}`; }
/** 8진수 글자 → 정수 | null(형식이 아니면). */
export function parseOctal(s) {
  const t = typeof s === 'string' ? s.trim() : '';
  return OCTAL_RE.test(t) ? parseInt(t, 8) : null;
}

/**
 * ② 확인 단계 '클러스터에 보낼 요청' 줄. 8진수 칸(opts.octal)은 보낼 정수 뒤에 8진수를 함께 적는다(사용자 결정 2026-12-21 '병기' — 보내는 값은 정수 그대로).
 */
export function previewLines(pv, opts = {}) {
  if (!pv || !pv.ok) return [];
  const octal = opts.octal instanceof Set ? opts.octal : new Set(opts.octal || []);
  const lines = [`${pv.method} ${pv.path}`];
  const body = pv.body;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    for (const [k, v] of Object.entries(body)) {
      if (k === 'permissions' && Array.isArray(v)) lines.push(`${k}: ${permsWire(v)}`);
      else if (octal.has(k) && Number.isInteger(v) && v >= 0 && v <= OCTAL_MAX) lines.push(`${k}: ${v} (8진수 ${octalText(v)})`);
      else lines.push(`${k}: ${v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
    }
  } else if (body !== undefined && body !== null) lines.push(JSON.stringify(body));
  return lines;
}

const LOCKED = new Set(['no-write-account', 'scope', 'demo', 'super-admin-only', 'otp-enroll', 'disabled', 'registry-unreadable']);
/** 결과 → 시안 ③ 태그(성공 · 거부 · 결과 모름 · 잠김 · 실패). */
export function resultTone(r) {
  if (!r) return null;
  if (r.ok) return { tone: 'ok', label: '성공' };
  const c = String(r.code || 'error');
  if (c.startsWith('http-')) return { tone: 'bad', label: '거부' };
  if (c === 'unknown' || c === 'timeout') return { tone: 'warn', label: '결과 모름' };
  if (LOCKED.has(c)) return { tone: 'unk', label: '잠김' };
  if (c === 'not-sent') return { tone: 'unk', label: '보내지 않음' };
  return { tone: 'bad', label: '실패' };
}
const DONE_WORD = { create: '만들어짐', delete: '지워짐', edit: '바뀜', settings: '바뀜', command: '실행됨' };
/**
 * 시안 ③ 진행 줄 — [{ title, time, sub, tone:'done'|'wait'|'bad'|'warn' }].
 * r 이 없으면 보낸 직후(접수만 표시 · 나머지는 기다림).
 */
export function timelineSteps({ dev, kind, sentAt, r, verify }) {
  const corp = dev?.datacenter ? `${dev.datacenter} ` : '';
  const via = r?.timeline?.via || (dev?.demo ? 'demo' : dev?.agent ? 'edge' : 'central');
  const tl = r?.timeline || {};
  const steps = [];
  // v3.114.0 반증 4: 포탈이 보내기 전에 거절한 요청(진행 중 · 변경용 계정 없음 · 꺼진 장비 · 권한 · 범위 — 서버가 코드를 달아 답했고 진행 시각이 없다)을
  //   '작업 접수 — 보냄' 으로 그리지 않는다. 응답 자체를 받지 못한 경우(연결 · 시한 — code 'unknown')는 보냈을 수 있으므로 여기에 넣지 않는다.
  if (r && !r.ok && !r.timeline && r.code !== 'unknown') {
    steps.push({ title: '보내지 않음', time: clockTime(sentAt), tone: 'bad', sub: '포탈이 클러스터에 보내기 전에 멈췄습니다 — 클러스터는 바뀌지 않았습니다' });
    return steps;
  }
  // v3.114.0 반증 3차 R2 · 사용자 결정 2026-12-21 '노란 응답 없음 한 줄': 포탈의 답 자체를 받지 못했으면(진행 기록 없음 — 연결 끊김 · 앞단 5xx) 접수 · 보냄을 단정하지 않는다.
  //   시안의 '결과 모름'(접수는 확실하고 엣지가 시한 안에 답하지 않음 — 진행 기록 있음)은 아래 그대로 그린다.
  if (r && !r.ok && !r.timeline && r.code === 'unknown') {
    steps.push({ title: '포탈에 요청 보냄 — 응답 없음', time: clockTime(sentAt), tone: 'warn', sub: '포탈이 클러스터에 보냈는지 알 수 없습니다' });
    return steps;
  }
  steps.push({ title: '작업 접수', time: clockTime(tl.queuedAt || sentAt), tone: 'done',
    sub: via === 'edge' ? `중앙이 작업 1건을 ${corp}엣지 앞으로 올림` : via === 'demo' ? '데모 — 장비에 보내지 않고 포탈 안에서 결과를 만듦' : '중앙이 클러스터에 직접 보냄(이 법인에는 엣지가 없음)' });
  if (via === 'edge') {
    const notSent = r && !r.ok && r.code === 'not-sent';
    steps.push({ title: '엣지가 받아 실행', time: r ? clockTime(tl.pickedAt) : '—', tone: !r ? 'wait' : notSent ? 'bad' : tl.pickedAt ? 'done' : 'warn',
      sub: !r ? '엣지가 가져가기를 기다리는 중'
        : notSent ? (tl.pickedAt ? '엣지가 받았지만 장비에 보내지 않음' : '엣지가 가져가지 않음 — 장비에 보내지 않음')
          : tl.pickedAt ? '엣지가 로컬 클러스터에 요청 1번 — 다시 보내지 않음' : '엣지가 가져갔는지 확인하지 못함' });
  }
  if (!r) {
    steps.push({ title: '클러스터 응답', time: '—', tone: 'wait', sub: '응답을 기다리는 중' });
    return steps;
  }
  const rt = resultTone(r);
  const title = r.ok ? `클러스터 응답 — ${DONE_WORD[kind] || '완료'}` : `클러스터 응답 — ${rt.label}`;
  const tone = r.ok ? 'done' : rt.tone === 'warn' ? 'warn' : r.code === 'not-sent' ? 'wait' : 'bad';
  // 실패 사유는 아래 결과 줄(시안 ③ '거부 · 결과 모름' 태그 + 클러스터 문구)이 한 번만 보인다 — 여기서 되풀이하지 않는다(v3.108.0 화면 대조)
  let sub = '';
  if (r.ok && verify) sub = verify.text;
  if (!r.ok && r.code === 'unknown') sub = '됐는지 단정하지 않습니다. 목록을 다시 읽어 확인하세요(자동으로 다시 보내지 않음).';
  steps.push({ title, time: clockTime(tl.doneAt || null), tone, sub });
  return steps;
}
/**
 * 성공 뒤 확인 — 같은 탭을 다시 읽은 행에서 대상이 보이는지 · 없어졌는지.
 * @returns {{ ok:boolean|null, text:string }}
 */
export function verifyAfter({ kind, name, idKey, rows, listLabel }) {
  const nm = trimSlash(String(name || '').trim());
  const lbl = listLabel || '목록';
  if (!nm || !Array.isArray(rows) || !['create', 'delete'].includes(kind)) {
    return { ok: null, text: `${lbl}을 다시 읽었습니다` };
  }
  // v3.114.0 반증 13: 경로는 끝 '/' 를 떼고 비교(양식 '/ifs/a/' 와 장비 '/ifs/a')
  const eq = (v) => trimSlash(String(v ?? '')) === nm;
  const has = rows.some((r) => eq(r?.[idKey || 'id']) || eq(r?.name) || (Array.isArray(r?.paths) && r.paths.some(eq)) || eq(r?.path));
  if (kind === 'create') return has ? { ok: true, text: `${lbl}을 다시 읽어 ‘${nm}’ 가 보이는지 확인함` } : { ok: false, text: `${lbl}을 다시 읽었지만 ‘${nm}’ 가 보이지 않음 — 클러스터에서 확인하세요` };
  return !has ? { ok: true, text: `${lbl}을 다시 읽어 ‘${nm}’ 가 없어졌는지 확인함` } : { ok: false, text: `${lbl}을 다시 읽었지만 ‘${nm}’ 가 아직 보임 — 클러스터에서 확인하세요` };
}
/** SMB 열린 파일 중 이 공유 경로 아래 것(삭제 확인 — 시안 "이 공유를 쓰는 연결 수"). */
export function shareOpenFiles(sharePath, openfiles) {
  const root = trimSlash(String(sharePath || ''));
  if (!root || /%/.test(root) || !Array.isArray(openfiles)) return null;
  const files = openfiles.filter((f) => {
    const p = String(f?.file || '').replace(/\\/g, '/').replace(/^[A-Za-z]:/, '');
    return p === root || p.startsWith(`${root}/`);
  });
  return { files: files.length, users: [...new Set(files.map((f) => String(f?.user || '')).filter(Boolean))] };
}
/** 감사 로그 한 줄(시안 ③ '… · PL-ISILON-01 · SMB 공유 만들기 proj-apollo · 성공') — 서버가 돌려준 audit 요약 + 메뉴 표식. */
export function auditLine(audit, target, menu = null) {
  if (!audit) return '';
  return `감사 로그 · ${shortTime(audit.at)} · ${audit.user || '—'} · 아이실론 OneFS 변경 · ${audit.device || '—'} · ${menuTag(menu)}${audit.label || ''}${target ? ` ${target}` : ''} · ${audit.result === '성공' ? '성공' : `실패(${audit.result})`}`;
}
/**
 * 존 칸을 쓰는 탭인가 — 카탈로그의 zone 이 있어도 화면이 존 칸을 보이지 않는 탭(시안 SmartQuotas 제목 줄 — 존 칸이 없다)은 존을 싣지 않는다.
 * v3.114.0 반증 5: 예전에는 칸을 숨긴 채 다른 메뉴에서 고른 존으로 쿼터를 읽었다(보이지 않는 거름).
 */
export function zoneTab(menu, tab) {
  if (!tab?.zone) return false;
  return !(menu?.key === 'quotas' && tab.key === 'quotas');
}
