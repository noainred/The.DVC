/**
 * 설정 › 서버 성능 측정 › CPU 탭 문구 · 판정(순수 — perfCpuText.test.js 가 고정).
 * 설계: docs/design/cpu-stability(R1) — 사용자 신고 'node 한 프로세스 CPU 가 높다'(2026-12-16).
 *
 * 숫자는 전부 **한 코어 = 100%** 기준이다(4코어 서버의 프로세스 합은 400% 까지 나올 수 있다).
 * 못 읽은 값(null)은 '—' 이고 0% 로 쓰지 않는다.
 */
import { numOrNull } from '../numOrNull.js';

export const pctText = (v) => { const n = numOrNull(v); return n == null ? '—' : `${n}%`; };

/** 최근 창 → 배지. 메인 스레드 값이 있으면 그것으로, 없으면 프로세스 합으로 본다. */
export function cpuBadge(last) {
  const main = numOrNull(last?.mainPct);
  const proc = numOrNull(last?.cpuPct);
  const v = main ?? proc;
  if (v == null) return { label: '측정 전', color: 'gray' };
  if (v >= 85) return { label: main != null ? '메인 스레드 포화' : '높음', color: 'red' };
  if (v >= 60) return { label: '높음', color: 'amber' };
  return { label: '여유', color: 'green' };
}

/** 스레드별 한 줄. */
export function threadLine(last) {
  if (numOrNull(last?.mainPct) == null && numOrNull(last?.libuvPct) == null) return '스레드별 값 없음(리눅스에서만 나옵니다)';
  return `메인 ${pctText(last.mainPct)} · libuv ${pctText(last.libuvPct)} · 그 밖(V8 · GC 보조 · 워커) ${pctText(last.otherPct)}`;
}

/** 어느 스레드가 많이 쓰는지에 따른 읽는 법(단정하지 않는다). */
export function threadHint(last) {
  const main = numOrNull(last?.mainPct); const uv = numOrNull(last?.libuvPct); const other = numOrNull(last?.otherPct);
  if (main == null || uv == null || other == null) return '';
  const max = Math.max(main, uv, other);
  if (max < 30) return '';
  if (max === main) return '메인 스레드가 가장 바쁩니다 — 폴러 · 동기 DB · 본문 해석 같은 JS 작업 쪽입니다. 아래 CPU 프로파일이 어느 기능인지 보여 줍니다.';
  if (max === uv) return 'libuv 작업 스레드가 가장 바쁩니다 — 응답 압축 · 파일 · DNS · 암호 쪽입니다(프로파일은 메인 스레드만 봅니다).';
  return 'V8 · GC 보조 · 워커 스레드가 가장 바쁩니다 — 가비지 수집이나 워커 작업 쪽입니다(프로파일은 메인 스레드만 봅니다). 메모리 카드의 힙 사용량을 함께 보세요.';
}

export const reasonText = (r) => (r === 'auto' ? '자동' : r === 'manual' ? '직접' : String(r || '—'));

/** 채취 상태 한 줄. */
export function runningText(status, now = Date.now()) {
  const r = status?.running;
  if (!r) return '';
  const left = Math.max(0, Math.ceil((Number(r.untilMs) - now) / 1000));
  return `${reasonText(r.reason)} 채취 중 — ${left > 0 ? `약 ${left}초 남음` : '요약하는 중'}(${r.seconds}초)`;
}

/** 자동 채취 규칙 한 줄. */
export function autoRuleText(auto) {
  if (!auto) return '';
  if (!auto.enabled) return '자동 채취 꺼짐 — 설정 탭에서 켤 수 있습니다.';
  const mins = Math.round((Number(auto.windows) || 0) * 30 / 60 * 10) / 10;
  return `메인 스레드(없으면 이벤트 루프 이용률)가 ${auto.pct}% 이상인 30초 창이 ${auto.windows}개(약 ${mins}분) 이어지면 ${auto.seconds}초 자동 채취 · `
    + `간격 ${auto.cooldownMin}분 이상 · 하루 ${auto.perDay}회까지 · 오늘 ${auto.today ?? 0}회`;
}

/** 요약 한 건의 머리 한 줄. */
export function profileHeadline(item) {
  if (!item) return '';
  const o = item.owners?.[0] || item.topOwner;
  return `메인 스레드 바쁨 ${pctText(item.busyPct)} · GC ${pctText(item.gcPct)}${o ? ` · 가장 많이 쓴 기능 ${o.name} ${pctText(o.pct)}` : ''}`;
}

/** 과부하 보호(R2) 한 줄 — 상태 · 5초 평균 · 기준 · 횟수. */
export function governorLine(g) {
  if (!g) return '';
  if (!g.enabled) return '꺼짐(LOAD_GOVERNOR=0) — 과부하여도 폴러를 미루지 않습니다.';
  if (!g.started) return '시작 전';
  const label = g.state === 'overload' ? '과부하' : g.state === 'busy' ? '바쁨' : '정상';
  return `${label} — 메인 스레드 이용률 최근 5초 평균 ${pctText(g.avgPct)} · 과부하 기준 ${g.overloadPct}% · 기동 후 과부하 ${g.overloadEpisodes ?? 0}회`;
}

/* ── 로컬 수집 프로세스(R3-B) ── */
/** 카드 머리 한 줄. */
export function collectorHeadline(d) {
  if (!d) return '';
  // v3.91.1: 엣지에서는 '설치하세요' 를 안내하지 않는다(중앙 서버 전용 — 사유는 edgeNotice 가 말한다).
  if (!d.configured) return d.edge ? '' : (d.reason || '설치되지 않았습니다.');
  const n = (d.vcenters || []).filter((v) => v.assigned).length;
  const p = d.probe;
  const alive = p?.ok ? `응답함(v${p.version || '?'} · vCenter ${p.vcenters} · VM ${(p.vms || 0).toLocaleString()})` : `응답 없음(${p?.reason || '사유 미상'})`;
  return `127.0.0.1:${d.port ?? '?'} · ${d.agent || 'local-collector'} — ${alive} · 넘긴 vCenter ${n}개`;
}
/**
 * v3.91.1: 법인 엣지에서의 안내. 엣지가 아니면 ''. 이미 넘긴 것이 있으면(v3.91.0 으로 엣지에서 켠 경우) 되돌리라고 말한다.
 */
export function edgeNotice(d) {
  if (!d?.edge) return '';
  const n = (d.vcenters || []).filter((v) => v.assigned).length;
  const base = d.edgeReason || '이 서버는 법인 엣지라 로컬 수집 프로세스를 쓸 수 없습니다.';
  return n > 0 ? `${base} 지금 넘긴 vCenter ${n}개는 중앙으로 올라가지 않고 있습니다 — 체크를 풀고 저장해 되돌리세요.` : base;
}
/** 저장 전 바뀐 것. */
export function assignDiff(rows, sel) {
  const cur = new Set((rows || []).filter((v) => v.assigned).map((v) => v.id));
  return { added: [...sel].filter((id) => !cur.has(id)), removed: [...cur].filter((id) => !sel.has(id)) };
}
/** '마지막으로 받은 때' 칸. 직접 수집이면 — (받는 것이 아니다). */
export function pushText(v, agent) {
  if (v?.collectMode !== 'site') return '—';
  if (!v.pushAt) return '아직 받지 못함';
  const mins = Math.max(0, Math.round((Date.now() - v.pushAt) / 60_000));
  const who = v.pushAgent && v.pushAgent !== agent ? ` · 보낸 곳 ${v.pushAgent}` : '';
  return `${mins < 1 ? '방금' : `${mins}분 전`}${who}`;
}
