/**
 * views/tools/focusMonText.js — 특수 기능 ‘집중 모니터링’ 화면의 문구 · 표기(순수 · v2.976).
 *
 * 판정(상한 · 주기 · 임계 · iostat 식)은 서버가 한다 — 여기는 서버 값을 글자로 바꾸고, 임계는 응답(settings)에서 읽는다(숫자를 박지 않는다).
 * 값이 없으면 단위를 붙이지 않고 ‘—’(루트 CLAUDE.md). 문구에 백틱을 쓰지 않는다(BoldText 는 별표 강조만 해석한다).
 */
import { numOrNull } from '../../numOrNull.js';

export const DASH = '—';
const n = numOrNull;

/** 상태 → 배지 문구 · 색조(색만으로 말하지 않는다 — 낱말을 붙인다). 서버 collector 상태 1:1(테스트가 대조). */
export const STATE_TEXT = Object.freeze({
  connecting: { label: '연결 중', tone: 'off' },
  ok: { label: '정상', tone: 'ok' },
  stale: { label: '지연', tone: 'off' },
  auth: { label: '키 로그인 거부', tone: 'warn' },
  hostkey: { label: '호스트키 승인 필요', tone: 'warn' },
  unreachable: { label: '닿지 않음', tone: 'crit' },
  'no-key': { label: '키 없음', tone: 'warn' },
  'unsupported-os': { label: '리눅스 아님', tone: 'warn' },
  limit: { label: '노드 상한', tone: 'warn' },
  stopped: { label: '멈춤', tone: 'off' },
  error: { label: '오류', tone: 'crit' },
});
export const STATE_KEYS = Object.freeze(Object.keys(STATE_TEXT));

/** 연결 시험 결과 code → 문구(서버 TEST_KINDS 1:1). */
export const TEST_TEXT = Object.freeze({
  ok: '정상 — 키 로그인 · RHEL 7 확인',
  'os-unverified': '접속됨 — RHEL 7 이 아닌 리눅스(값이 일부 빌 수 있음)',
  'no-key': '이 노드에 SSH 키가 없습니다',
  auth: '키 로그인 거부 — 공개키를 확인하세요',
  'auth-stopped': '키 로그인 거부로 멈춤 — 공개키를 넣은 뒤 다시 연결',
  hostkey: '호스트키 승인 필요 — 설정 › 장비 신뢰',
  timeout: '시한 초과',
  unreachable: '닿지 않음',
  'unsupported-os': '리눅스가 아닙니다',
  'bad-output': '서버 정보를 읽지 못했습니다',
});

export const MODE_TEXT = Object.freeze({ watch: '잠깐 보기', record: '계속 수집' });
export const ENDED_TEXT = Object.freeze({ stopped: '사람이 끝냄', timeout: '시한이 지나 끝남', 'no-viewer': '보는 화면이 없어 끝남', moved: '서버를 계속 수집으로 넘겨 끝남', removed: '서버를 모두 빼 끝남' });

/* ── v2.979 진행 중인 수집 · 중복 방지(사용자 '모니터링 종료 버튼' · '중복 모니터링 방지' · '기존 모니터링 돌고 있는데 추가하면 잘 안 돼') ── */

/** 서버 → 그 서버를 수집하는 수집(서버는 수집 하나에만 있다 — 서버 store.planJoin). */
export function sessionIndex(sessions) {
  const m = new Map();
  for (const s of sessions || []) for (const t of s.targets || []) if (!m.has(t)) m.set(t, s);
  return m;
}
/** 진행 중인 수집 한 줄 글. */
export function sessionLabel(s, now) {
  if (!s) return '';
  const remain = s.mode === 'watch' && s.until ? ` · 남은 ${remainText(s.until - now)}` : '';
  return `${MODE_TEXT[s.mode] || s.mode} · ${(s.targets || []).length}대 · ${s.interval}초${s.by ? ` · ${s.by}` : ''}${remain}`;
}
/**
 * 시작 전에 미리 알려 줄 글 — 고른 서버 중 이미 수집 중인 것(서버가 빼거나 넘겨받는다). 없으면 ''.
 * @param {{picked:string[], index:Map, mode:'watch'|'record'}} o
 */
export function startNote({ picked, index, mode }) {
  let skip = 0; let move = 0;
  for (const id of picked || []) {
    const s = index.get(id);
    if (!s) continue;
    if (mode === 'record' && s.mode === 'watch') move += 1; else skip += 1;
  }
  if (!skip && !move) return '';
  const parts = [];
  if (skip) parts.push(`${skip}대는 이미 수집 중이라 빼고 시작합니다`);
  if (move) parts.push(`${move}대는 잠깐 보기에서 계속 수집으로 넘겨받습니다`);
  return `고른 ${(picked || []).length}대 가운데 ${parts.join(' · ')}.`;
}
/** 시작 · 추가 응답 → 알림 글(뺀 수 · 넘겨받은 수를 숨기지 않는다). */
export function joinResultText(r, { verb = '시작했습니다' } = {}) {
  if (!r?.ok) return r?.reason || '';
  const n = r.added ? r.added.length : (r.session?.targets || []).length;
  const extra = [];
  if (r.skipped?.length) extra.push(`이미 수집 중인 ${r.skipped.length}대는 뺐습니다`);
  if (r.moved?.length) extra.push(`${r.moved.length}대는 잠깐 보기에서 넘겨받았습니다`);
  return `${n}대 수집을 ${verb}${extra.length ? ` — ${extra.join(' · ')}` : ''}.`;
}

export const TABS = Object.freeze([
  { key: 'overview', label: '개요' },
  { key: 'compare', label: '비교' },
  { key: 'procs', label: '프로세스' },
  { key: 'load', label: '수집 부하' },
  { key: 'audit', label: '디스크 점검' }, // v3.11.0 배드 섹터 점검 프로그램(시안 ⑰)
  { key: 'bench', label: '디스크 속도 측정' },
  { key: 'alerts', label: '알림' }, // v3.16.0 ⑯ 지속 시간 알림 · OOM · 자동 조절(시안 Alerts)
  { key: 'targets', label: '대상 · 키' },
]);

/** iostat 열 — 서버 IOSTAT_COLS 순서. 이름은 iostat 그대로, 아래에 한글. */
export const IOSTAT_LABEL = Object.freeze({
  rrqm: '읽기 병합', wrqm: '쓰기 병합', r: '읽기 횟수', w: '쓰기 횟수', rMB: '읽기량', wMB: '쓰기량', rqsz: '요청 크기', qu: '대기열',
  await: '지연', rAwait: '읽기 지연', wAwait: '쓰기 지연', svctm: '서비스 시간', util: '사용률',
});
/** 디스크 표의 요약 열(결정 2026-11-11 — 처음 열 때 요약 열). */
export const SUMMARY_COLS = Object.freeze(['r', 'w', 'rMB', 'wMB', 'rAwait', 'wAwait', 'qu', 'util']);

/** 비교 지표 · 항목. */
export const METRICS = Object.freeze([
  { key: 'cpu', label: 'CPU', items: [['pct', '사용률'], ['usr', '사용자'], ['sys', '시스템'], ['iow', 'I/O 대기'], ['stl', 'steal']], unit: '%' },
  { key: 'mem', label: '메모리', items: [['pct', '사용률'], ['swU', '스왑 사용']], unit: '%' },
  { key: 'net', label: '네트워크', items: [['u', '사용률'], ['rx', '수신'], ['tx', '송신'], ['er', '오류'], ['dr', '드롭']], unit: '' },
  { key: 'disk', label: '디스크', items: [['r', ''], ['w', ''], ['rMB', ''], ['wMB', ''], ['rAwait', ''], ['wAwait', ''], ['await', ''], ['qu', ''], ['rqsz', ''], ['svctm', ''], ['util', ''], ['rrqm', ''], ['wrqm', '']], unit: '' },
  // v3.12.0(⑬ ⑤ '비교 탭에도') — 서버 query.seriesKeyFor 와 같은 열쇠
  { key: 'fs', label: '파일시스템', items: [['pct', '사용률'], ['ipct', 'inode']], unit: '%' },
  { key: 'tcp', label: 'TCP', items: [['rt', '재전송률'], ['lo', '리슨 큐 넘침'], ['es', '연결'], ['tw', 'TIME_WAIT']], unit: '' },
  { key: 'sched', label: '스케줄링', items: [['cs', '컨텍스트 스위치'], ['in', '인터럽트'], ['fk', 'fork'], ['run', '실행 대기'], ['D', 'D 상태'], ['Z', '좀비']], unit: '' },
  { key: 'vmp', label: '메모리 압박', items: [['si', '스왑 들어옴'], ['so', '스왑 나감'], ['mf', 'major fault'], ['sc', '페이지 회수']], unit: '' },
]);

const fix = (v, d) => Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

export function pctText(v, d = 0) { const x = n(v); return x == null ? DASH : `${fix(x, d)}%`; }
export function msText(v) { const x = n(v); return x == null ? DASH : `${fix(x, x >= 100 ? 0 : 1)} ms`; }
export function numText(v, d = 2) { const x = n(v); return x == null ? DASH : fix(x, d); }
/** 비트/초 → Gb/s · Mb/s · Kb/s. */
export function bpsText(v) {
  const x = n(v);
  if (x == null) return DASH;
  if (x >= 1e9) return `${fix(x / 1e9, 1)} Gb/s`;
  if (x >= 1e6) return `${fix(x / 1e6, 0)} Mb/s`;
  if (x >= 1e3) return `${fix(x / 1e3, 0)} Kb/s`;
  return `${fix(x, 0)} b/s`;
}
export function bytesText(v) {
  const x = n(v);
  if (x == null) return DASH;
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0; let y = x;
  while (y >= 1024 && i < u.length - 1) { y /= 1024; i += 1; }
  return `${fix(y, y >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}
/** 저장 장치 크기(10진 — 디스크 표기 관례). */
export function sizeText(v) {
  const x = n(v);
  if (x == null) return '';
  if (x >= 1e12) return `${fix(x / 1e12, 1)} TB`;
  if (x >= 1e9) return `${fix(x / 1e9, 0)} GB`;
  if (x >= 1e6) return `${fix(x / 1e6, 0)} MB`;
  return `${fix(x, 0)} B`;
}
/** 지표 · 항목 → 값 글자. */
export function metricValueText(metric, item, v) {
  if (metric === 'cpu' || (metric === 'mem' && item === 'pct') || metric === 'fs' || (metric === 'tcp' && item === 'rt')) return pctText(v, metric === 'tcp' ? 2 : 1);
  if (metric === 'tcp' && item === 'lo') return n(v) == null ? DASH : numText(n(v) * 60, 1); // 회/분
  if (metric === 'tcp' || (metric === 'sched' && ['run', 'D', 'Z'].includes(item))) return numText(v, 0);
  if (metric === 'sched' || metric === 'vmp') return numText(v, n(v) != null && n(v) < 10 ? 1 : 0);
  if (metric === 'mem') return bytesText(v);
  if (metric === 'net') return item === 'u' ? pctText(v, 1) : item === 'rx' || item === 'tx' ? bpsText(v) : numText(v, 0);
  if (metric === 'disk') return iostatText(item, v);
  return numText(v);
}
export function metricUnitText(metric, item) {
  if (metric === 'cpu' || (metric === 'mem' && item === 'pct') || (metric === 'net' && item === 'u') || (metric === 'disk' && item === 'util') || metric === 'fs' || (metric === 'tcp' && item === 'rt')) return '%';
  if (metric === 'tcp') return item === 'lo' ? '회/분' : '개';
  if (metric === 'sched') return ({ cs: '회/초', in: '회/초', fk: '개/초', run: '개', D: '개', Z: '개' })[item] ?? '';
  if (metric === 'vmp') return item === 'mf' ? '회/초' : '페이지/초';
  if (metric === 'net' && (item === 'rx' || item === 'tx')) return 'b/s';
  if (metric === 'disk') return ({ rAwait: 'ms', wAwait: 'ms', await: 'ms', svctm: 'ms', rMB: 'MB/s', wMB: 'MB/s', r: '회/초', w: '회/초', rrqm: '회/초', wrqm: '회/초', qu: '', rqsz: '섹터' })[item] ?? '';
  if (metric === 'mem') return 'B';
  return '';
}
/** iostat 칸 글자 — iostat 처럼 소수 둘째 자리(못 구하면 ‘—’ — iostat 은 0.00). */
export function iostatText(col, v) { const x = n(v); if (x == null) return DASH; return col === 'util' ? `${fix(x, 0)}%` : fix(x, 2); }

/** 남은 시간 mm:ss. */
export function remainText(ms) {
  const x = n(ms);
  if (x == null) return DASH;
  const s = Math.max(0, Math.round(x / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
/** 시각 HH:MM:SS(브라우저 시계). 날짜를 붙이면 MM-DD HH:MM:SS. */
export function clockText(ts, withDate = false) {
  const x = n(ts);
  if (x == null) return DASH;
  const d = new Date(x);
  const p = (v) => String(v).padStart(2, '0');
  const t = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return withDate ? `${p(d.getMonth() + 1)}-${p(d.getDate())} ${t}` : t;
}
export function agoShort(ts, now) {
  const x = n(ts);
  if (x == null) return DASH;
  const s = Math.max(0, Math.round((now - x) / 1000));
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.round(s / 60)}분 전`;
  return `${Math.round(s / 3600)}시간 전`;
}
export function etText(sec) {
  const x = n(sec);
  if (x == null) return DASH;
  const d = Math.floor(x / 86400); const h = Math.floor((x % 86400) / 3600); const m = Math.floor((x % 3600) / 60); const s = Math.floor(x % 60);
  const p = (v) => String(v).padStart(2, '0');
  return d > 0 ? `${d}일 ${p(h)}:${p(m)}` : `${p(h)}:${p(m)}:${p(s)}`;
}

/** 값의 수준(임계는 응답 settings 에서). 사용률류만. */
export function levelOf(v, settings) {
  const x = n(v);
  if (x == null || !settings) return '';
  if (x >= settings.critPct) return 'crit';
  if (x >= settings.warnPct) return 'warn';
  return '';
}
export function awaitLevel(v, settings) {
  const x = n(v);
  if (x == null || !settings) return '';
  if (x >= settings.wAwaitWarnMs * 50) return 'crit';
  if (x >= settings.wAwaitWarnMs) return 'warn';
  return '';
}

/** 카드 배지 — 상태가 정상이 아니면 그 상태, 정상이면 가장 높은 지표의 주의/위험. */
export function cardBadge(target, sum, settings) {
  const st = target?.status;
  if (st && st.state !== 'ok') return { label: STATE_TEXT[st.state]?.label || st.state, tone: STATE_TEXT[st.state]?.tone || 'off' };
  if (st?.stale) return { label: '지연', tone: 'off' };
  if (!sum) return { label: '값 없음', tone: 'off' };
  if (sum.stuck) return { label: '응답 없는 디스크', tone: 'crit' };
  const items = [['CPU', sum?.cpu], ['메모리', sum?.mem], ['네트워크', sum?.net], ['디스크', sum?.disk]].filter(([, v]) => n(v) != null);
  let worst = null;
  for (const [name, v] of items) { if (!worst || v > worst[1]) worst = [name, v]; }
  const lv = worst ? levelOf(worst[1], settings) : '';
  return lv ? { label: `${lv === 'crit' ? '위험' : '주의'} · ${worst[0]}`, tone: lv } : null;
}

/** 시간 띠 아래 글. */
/** 구간 길이 글자(v3.13.0 ⑭) — 5분 · 1시간 · 24시간 · 7일 · 30일. */
export function winText(w) {
  const x = n(w);
  if (x == null || x <= 0) return DASH;
  if (x < 60) return `${x}분`;
  if (x === 1440) return '24시간';
  if (x % 1440 === 0) return `${x / 1440}일`;
  if (x % 60 === 0) return `${x / 60}시간`;
  return `${x}분`;
}
/** 긴 구간(요약 표 — 1시간부터)인가. */
export const isLongWin = (w) => (n(w) ?? 0) >= 60;
export function windowCaption({ past, from, to, win, raw = false }) {
  const long = isLongWin(win);
  const span = `${clockText(from, true)} ~ ${long ? clockText(to, true) : clockText(to)}`;
  const src = !long ? '' : raw ? ' · 원본 표본' : win <= 1440 ? ' · 칸마다 1분 요약(최저 · 평균 · 최고)' : ' · 칸마다 1시간 요약(최저 · 평균 · 최고)';
  return past
    ? `과거 구간 · ${span} · ${winText(win)}${src} · 이 구간은 갱신하지 않습니다 — 수집과 기록은 계속됩니다`
    : long
      ? `최근 구간 · ${span} · ${winText(win)}${src} · 기록은 DB 에 보관합니다`
      : `최근 구간 · ${span} · ${winText(win)} · 슬라이더는 최근 24시간(날짜를 고르면 그 날 하루) · 기록은 DB 에 보관합니다`;
}

/**
 * 표의 값 단추(v2.979 — 사용자 요청 '네트워크 · 디스크 시간별로 보기' 의 선택 ‘구간 평균 단추를 카드에’).
 * ‘구간 평균’ 은 시간 띠에서 고른 구간(1 · 5 · 10 · 30분) 전체의 평균 — 단추 글에 그 길이를 적어 무엇의 평균인지 보이게 한다.
 */
export const AT_KEYS = Object.freeze(['end', 'avg']);
export function atOptions(win) { return [['end', '구간 끝 순간'], ['avg', `${win}분 평균`]]; }
/** 저장된 값 → 쓸 값(모르는 값 · 못 읽음은 ‘구간 끝 순간’). */
export function normAt(v) { return AT_KEYS.includes(v) ? v : 'end'; }

/**
 * 카드 제목 옆에 붙이는 지금 보는 값 — 응답이 실제로 덮는 시간을 본다(v2.979 반증 2: 수집이 20분 전에 끝났는데 ‘지금’ · ‘최근 30분 평균’ 이라고 했다).
 * @param {{win:number, past:boolean, lastAt?:number|null, coverMs?:number|null, now?:number, staleMs?:number}} o
 *   lastAt = 구간 안 마지막 표본 시각 · coverMs = 평균이 덮는 시간(서버 시간 가중의 무게 합) · staleMs = 이보다 오래된 마지막 표본은 ‘지금’ 이 아니다
 */
export function atCaption(at, { win, past, lastAt = null, coverMs = null, now = Date.now(), staleMs = 10_000 } = {}) {
  if (at === 'avg') {
    const base = `${past ? '고른' : '최근'} ${win}분 평균`;
    const c = Number(coverMs);
    if (coverMs != null && Number.isFinite(c) && c < win * 60_000 * 0.9) return `${base} · 표본은 ${c < 60_000 ? '1분 미만' : `${Math.round(c / 60_000)}분치`}`;
    return base;
  }
  if (past) return lastAt ? `고른 구간의 마지막 표본 · ${clockText(lastAt)}` : '고른 구간 끝 순간';
  if (lastAt && now - lastAt > staleMs) return `마지막 표본 · ${agoShort(lastAt, now)}`;
  return '지금(가장 최근 표본)';
}

/** 수집 상태 알약 글. */
export function sessionPill(s, now) {
  if (!s) return { live: false, text: '수집 안 함', sub: '대상 · 키 탭에서 서버를 고르고 시작하세요' };
  const remain = s.mode === 'watch' && s.until ? remainText(s.until - now) : null;
  return { live: true, text: '수집 중', sub: `${s.targets.length}대 · 주기 ${s.interval}초 · ${MODE_TEXT[s.mode] || s.mode}`, remain };
}

/**
 * 공개키 한 줄 → authorized_keys 에 넣을 줄(restrict + 종류 + 블롭 + 주석). 규칙 밖이면 null.
 * 서버의 접속 자동 준비(focusmon/audit/prep.js pubKeyForLine + keyLineFor)와 **같은 규칙 · 같은 글자** — 손으로 넣은 줄과 자동 준비가 넣는 줄이 한 글자도 다르지 않아야
 * 자동 준비가 ‘이미 있음(have)’ 으로 본다(다르면 ‘같은 키가 다른 옵션으로 있음’ 이라고 잘못 알린다 — 반증 1-7). server/test/focusMonLogin31221 이 같은 입력으로 대조한다.
 *  · 첫 줄만(줄바꿈 뒤의 글은 쓰지 않는다) · 주석의 규칙 밖 글자는 ‘-’(공백 · 따옴표 · $ · 백틱 · ! 이 명령 글에 들어가지 않는다) · 주석이 없으면 ‘dvc-focusmon’
 */
export const INSTALL_KEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) ([A-Za-z0-9+/]{40,}={0,3})(?: ([A-Za-z0-9@._:+-]{1,100}))?$/;
export const INSTALL_KEY_MAX = 16384;
export function installKeyLine(pub) {
  const first = String(pub ?? '').trim().split('\n')[0].replace(/\r/g, '').trim();
  if (!first || first.length > INSTALL_KEY_MAX) return null;
  const i = first.indexOf(' ');
  const j = i < 0 ? -1 : first.indexOf(' ', i + 1);
  let s = first;
  if (j >= 0) {
    const c = first.slice(j + 1, j + 1 + 400).replace(/[^A-Za-z0-9@._:+-]/g, '-').slice(0, 100);
    s = /[A-Za-z0-9]/.test(c) ? `${first.slice(0, j)} ${c}` : first.slice(0, j);
  }
  const m = INSTALL_KEY_RE.exec(s);
  return m ? `restrict ${m[1]} ${m[2]} ${m[3] || 'dvc-focusmon'}` : null;
}

/**
 * 공개키를 대상 서버에 넣는 명령(복사용). from= 은 그 노드 주소를 사람이 확인해 넣는다 — 모르면 줄을 빼라고 말한다.
 *
 * v3.122.1 다시 씀(사용자 보고 2026-12-23 '로그인이 안 돼' — 실제 sshd 로 재현 · 반증 2인의 지적을 받아 한 번 더 다시 짰다):
 *  · 예전 명령은 **계정 이름과 같은 이름의 그룹**이 있다고 가정했다(`install -o u -g u` · `chown u:u`). 이미 있는 계정의 기본 그룹은 이름이 다른 일이 흔해
 *    (`install: invalid group`) .ssh 를 못 만들거나 authorized_keys 가 root 소유 600 으로 남았다 — sshd 는 그 계정 권한으로 파일을 읽어 ‘Permission denied’ → 키 로그인 거부.
 *    마지막 줄이 `|| true` 라 붙여 넣은 사람에게는 끝난 것처럼 보였다.
 *  · 이제 **그 계정 권한으로**(runuser) 쓴다 — 접속 자동 준비(prep.js)의 쓰기 부분과 같은 순서(심링크면 멈춤 · 같은 키가 있으면 더 넣지 않음 · 줄바꿈 보정 · 700/600).
 *    root 는 계정이 바꿀 수 있는 경로에 쓰지도 chown 하지도 않고, **그렇게 하라고 권하지도 않는다**(반증 1-1 — 재현: ‘chown -h 로 고치라’ 는 안내를 따르면
 *    계정이 `.ssh` 를 남의 디렉터리로 가는 심링크로 바꿔 둔 서버에서 남의 authorized_keys 가 그 계정 소유가 됐다). 소유가 다를 때의 안내는 **그 계정 권한으로** 옮겨 두기뿐이다.
 *    홈이 **root 소유이고 그룹 · 다른 사용자가 못 쓰는** 디렉터리이며 .ssh 가 없을 때만 root 가 만든다(그 홈 안의 이름은 root 만 바꿀 수 있어 검사와 mkdir · chown 사이에
 *    끼어들 길이 없다 · mkdir 는 이미 있으면 실패 · chown -h 는 심링크를 따라가지 않는다 — 예전 명령으로 되던 서버가 안 되지 않게 · 반증 1-3). 그 밖의 홈은 그 계정이 만든다.
 *  · 소유 비교는 **숫자 uid**(반증 1-2 — 이름으로 견주면 uid 를 같이 쓰는 계정은 영원히 막혔다) · 실패하면 그 뒤에 까닭을 가려 알린다(미리 보지 않는다 — 검사와 쓰기 사이가 없다).
 *  · 안쪽(그 계정 권한)의 순서 — **6판**. 5판(반증 4회차)에서 **판정 · 쓰기 · 확인을 모두 안쪽에서** 하고 기준을 ‘sshd 가 실제로 하는 일’ 하나로 맞췄다(그 계정 권한으로 · 심링크를 따라가서 ·
 *    가장 오래된 읽기 = OpenSSH 7.4 대로). 6판(반증 5회차)은 그 기준은 두고 틀린 곳을 고쳤다 — 5판은 ⓐ 붙여 넣을 때 키 줄 앞에 빈 줄이 끼면 키 파일의 빈 줄을 ‘같은 줄’ 로 보아
 *    넣지 않고 OK 라고 했고(5-1 — 4판부터 있던 거짓 OK) ⓑ 서버가 버리는 옵션 줄(오타 · cert-authority)을 ‘있음’ 이라고 했다(5-5). ‘이미 있음’ 판정은 이제 **실제 sshd 두 판(7.4 · 9.6)의
 *    로그인 결과와 표로 대조한다**(옵션 꼴 · 겹침 · 값 · 무작위 조합 — 표와 남긴 것은 docs/rules/focusmon.md ‘6판’):
 *    **7판**(반증 6회차 — 실제 sshd 두 판으로 재현): ⓐ 손으로 고친 **키 줄의 옵션**을 보지 않고 넣었다(오타 · 닫지 않은 따옴표 · 서버 판에 따라 거부하는 옵션 → ‘OK’ 인데 서버가 그 줄을
 *    버려 로그인 거부 · 6-1) → 넣기 전에 ㉠과 **같은 판정**(`known`)으로 보고, 아니면 멈춘다. ⓑ 붙여 넣다 블롭 · 종류의 글자가 빠지거나 바뀌면 **다른 키**를 넣고 OK 라고 했다(6-1b) →
 *    명령 맨 위에 `KEY=종류:블롭` 을 한 번 더 싣고(따옴표 없는 한 줄 — 고른 글자뿐이라 셸에 뜻이 없다) 키 줄의 종류 · 블롭과 **글자 그대로** 견준다(길이 어림이 아니다 — 같은 길이로 바뀐 글자 ·
 *    종류 이름의 손상도 잡는다). ⓒ root 환경의 `GREP_OPTIONS` 가 runuser 를 건너 안쪽 grep 에 붙었다(grep 2.20 이하 = RHEL 7: `--color=always` · `-n` 은 과한 FAIL, `-v` 는 갈래가 뒤집히고,
 *    `-m 0` 은 같은 줄을 또 넣었다 · 6-2 — 6판이 grep 단계를 늘리며 커진 회귀) → 안쪽을 **빈 환경**에서 돌린다(`env -i PATH="$PATH" LC_ALL=C`): 변수 하나를 끄는 대신 root 셸의 환경이
 *    판정에 새는 길을 닫는다(GREP_OPTIONS · 로케일 · bash 가 sh 이름으로도 들이는 내보낸 함수 `export -f grep` — 실제 bash 4.2 로 확인). PATH 만 넘긴다.
 *    **8판**(반증 7회차 — 실제 sshd 두 판으로 재현 · 한 건은 8판을 다시 읽다 스스로 찾음): ⓐ 7판은 키 줄을 판정에 넣기 전의 손질이 키 파일 줄과 달랐다 — **탭 · 공백으로 시작하는 키 줄**을 막았고
 *    (7-1 — 6판은 넣었다: 회귀) 옵션 값 자리의 **날 0x02** 를 값 표지로 읽어 통과시켰다(7-2 — OK 인데 두 판 모두 그 줄을 버린다) → 손질을 `norm` **하나**로 모았다(NUL 에서 끊기 · 앞 공백 떼기 ·
 *    주석 줄 지우기 · 따옴표 표지 · 값 줄이기): 키 줄(먼저 `nul` 을 거친다) · V(모든 판이 읽는 줄) · G(아래) 가 같은 함수를 거치고 `known` 은 grep 둘뿐이다. 키 줄은 읽을 때 앞 공백을 뗀다(sshd 와 같다 · 쓰는 줄도 뗀 줄).
 *    ⓑ **다른 옵션이 붙은 이 키의 줄을 일부 sshd 만 읽는 꼴**을 7판은 ‘없는 것’ 으로 보고 옆에 온전한 줄을 넣었다 — 그 줄을 읽는 서버에서 **그 줄의 주소 제한이 풀렸다**(반증 7회차 1-2 · 실제 로그인으로 확인:
 *    종류와 블롭 사이가 탭 · 공백 둘[7.8 부터 읽는다] · 종류 이름의 별칭[rsa-sha2-256 · 512 는 두 판 모두, rsa · ed25519 같은 짧은 이름은 7.4 만] · NUL 줄의 다음 줄 · 16KB 이상인 줄 · 블롭 바로 뒤가 NUL 인 줄[7.8 부터]) →
 *    **G 갈래**: 키 줄과 **다른 옵션 덩이** + 낱말 하나(종류 이름 자리) + 이 블롭이 셋째 칸인 줄이 파일의 **어느 줄에든** 있으면 넣지 않고 멈춘다(‘… with other options (…), on a line that is not in the plain form …’ — 9판에서 고친 글).
 *    옵션 덩이가 키 줄의 것과 글자가 같으면(제한이 달라지지 않는다) · 옵션이 없으면(넘어설 제한이 없다) · 둘째 칸이 블롭이면(예전 명령이 앞 키의 블롭에 붙여 쓴 줄) 전처럼 온전한 줄을 넣고 알린다.
 *    불변식: **이 키가 다른 옵션으로 걸린 줄을 어떤 sshd 든 읽을 수 있으면 그 옆에 온전한 줄을 넣지 않는다.** 남긴 것: 옵션 이름이 같고 값만 다른 줄(값은 보지 않는다). 8판이 남긴 ‘블롭 **가운데**에 탭이 낀 줄’ 은 9판에서 닫았다(아래 9판 ⓐ — 같은 자리의 CR · VT · FF 는 두 판이 모두 읽었다).
 *    ⓒ **잠긴 계정**(shadow 비밀번호 칸이 잠금 표시로 시작 — useradd 만 한 계정 · 예전 명령이 만든 계정)은 UsePAM no 인 sshd 가 키 로그인도 거부한다(1-1 — 두 판으로 확인: OK 인데 거부) → root 쪽이 OK 앞에 알린다.
 *    있는 계정은 스스로 바꾸지 않는다(관리자가 일부러 잠갔을 수 있다 — 알림에 적은 명령을 사람이 고른다 · UsePAM yes 인 서버에서도 알림은 나온다: sshd 설정을 읽어 가리지 않는다).
 *    ⓓ 계정 만들기가 실패하면 FAIL 한 줄로 멈춘다(7판은 useradd 의 글만 남기고 FAIL 줄 없이 끝났다 — 같은 이름의 그룹만 있는 서버 · D-7b). ⓔ 키 줄의 옵션에 **값**이 있으면 넣은 뒤 ‘값은 보지 않았다’ 고 알린다
 *    (값의 꼴 · 뜻은 여전히 보지 않는다 — 꼴이 틀린 permitopen · 다른 주소의 from 은 OK 인데 거부된다: 알림이 포탈의 시험을 보라고 말한다).
 *    **9판**(반증 8회차 — 8판이 바꾼 곳의 회귀 · 거짓 OK 는 0건. 아래 ⓐ ⓑ 는 7판에도 있던, 8판의 불변식이 덮지 못한 자리다 · 실제 sshd 두 판으로 재현): ⓐ **키 글자 사이 · 앞에 낀 공백류** — sshd 는 키(base64)를
 *    풀 때 공백류를 건너뛴다: CR · VT · FF 가 낀 줄은 9.6 · 7.4 **둘 다**, 탭이 낀 줄은 7.4 가(블롭을 다음 공백까지로 본다) 그 옵션이 걸린 이 키로 읽는다(1-A — CRLF 로 접힌 키 글을 줄바꿈만 지워 이은 줄도 그렇다).
 *    8판의 G 는 블롭이 이어진 글자로 있을 때만 찾아, 그런 줄 옆에 **알림도 없이** 온전한 줄을 넣었다 → `other`: 같은 판정(`gm`)을 **세 가지 읽기**에 건다 — 적힌 그대로 · CR VT FF 를 뺀 것(새 판의 읽기) ·
 *    첫 칸 뒤를 공백 하나로 맞추고 탭 · CR · VT · FF 를 뺀 것(7.4 의 읽기). 멈추는 쪽으로만 넓힌다(이 갈래는 멈출 뿐이라 거짓 OK 를 만들지 못한다) · V(그대로 둠)와 ‘읽지 못할 줄’ 알림은 8판 그대로다.
 *    ⓑ **authorized_keys2** — OpenSSH 의 기본 AuthorizedKeysFile 은 두 파일이다(Ubuntu 24.04 의 9.6 은 기본값 그대로 · RHEL 계열의 설정 파일은 하나만 적는다 — sshd -T 로 확인). 그 파일에만 있는 주소 제한 줄을 두고
 *    authorized_keys 에 온전한 줄을 넣어 제한이 풀렸다(1-B) → 넣을 것이 있으면 **무엇을 쓰기 전에** 그 파일도 `other` 로 본다: 다른 옵션으로 있으면 꼴을 가리지 않고 멈춘다(그 파일의 온전한 줄은 읽는 서버에서는
 *    살아 있는 제한이고 읽지 않는 서버에서는 없는 줄이라, ‘그대로 둠 + OK’ 라고도 ‘없다’ 고도 할 수 없다). 보통 파일일 때만 읽는다(FIFO 를 열면 멈춰 선다) · 읽기만 한다 · 같은 옵션 덩이 · 옵션 없는 줄이면 지금처럼 넣는다.
 *    ⓒ **만료된 계정 · 사용 기간이 지난(바꿔야 하는) 비밀번호** — ‘잠금 + 만료’ 계정은 잠금 알림의 처방(usermod -p)만으로 풀리지 않았고 다시 돌리면 알림도 없었다(3-3). 만료된 계정은 UsePAM yes · no 모두,
 *    사용 기간이 지났거나 다음 로그인에 바꾸게 된 비밀번호는 UsePAM yes 인 sshd 가 키 로그인을 닫는다(sshd 네 개로 확인 — 비밀번호 칸이 ‘*’ 여도) → root 쪽이 shadow 줄을 한 번 읽어 OK 앞에 알린다
 *    (비밀번호 칸은 **첫 글자만** 셸로 들인다 — 해시는 관 안의 `LC_ALL=C sed` 가 잘라 낸다: 줄을 통째로 변수에 담아 printf 로 넘기면 printf 가 내장 명령이 아닌 sh 에서는 해시가 명령 인자[ps]에 보인다 ·
 *    있는 계정은 바꾸지 않는다 · 알림에 적은 chage 명령을 그대로 실행하면 로그인된다 — 실제로 확인). 수로 견주는 칸은 `num` 을 거친 것만이다(앞에 0 이 붙은 수 · 긴 수 · 글을 셸 산술에 넣으면 8진수로 읽히거나
 *    오류로 OK 를 내지 못하고 끝난다) · 오늘을 모르면(date 실패) 날짜 판정을 하지 않는다.
 *    **반증 9회차**(이 판을 커밋하기 전에 받은 점검 — 아래 셋은 9판 초안의 구멍이다 · 실제 sshd 네 개로 재현): 바꾼 날 칸이 **빈** 계정(이미지 · 설치기가 만든 계정)은 pam_unix 가 그 칸을 -1 로 읽어,
 *    최대 사용 기간이 오늘 일 수 이하면 UsePAM yes 가 키 로그인을 닫는다(확정 1 — 초안은 알리지 않았고 시험 표가 그 틀린 가정을 고정하고 있었다) → `P`(기간이 지나기까지 남은 날 — 0 이하면 지났다)를 한 줄에서 셈한다.
 *    `num` 은 **한 줄짜리** 수만 받는다(확정 2 — 명령 치환이 끝 줄바꿈을 떼어, 줄바꿈이 낀 값이 ‘수’ 로 통과해 산술에서 OK 없이 죽었다: 표지 글자를 붙여 견준다 · 진짜 glibc getent · date 는 한 줄만 낸다 — 방어).
 *    **아직 오지 않은** 만료일 · 최대 사용 기간도 3650일 안이면 미리 알린다(3-2 — 사용 기간 정책이 걸린 계정에 키를 넣는 것이 흔한 경우다: 지금은 되지만 그날부터 같은 까닭으로 거부된다 · 99999 같은 기본값은 알리지 않는다).
 *    같은 회차의 키 파일 쪽(반증 2 — 9판이 바꾼 곳의 회귀 · 거짓 OK 는 0건 · 아래는 8판에도 있던 자리다): 7.7 까지의 sshd 는 줄을 16383바이트 **조각**으로 읽으면서 NUL 로 시작하는 조각을 건너뛴다 —
 *    NUL 로 시작하는 긴 줄에서는 그런 조각들 뒤에 남은 것(조각보다 짧을 때)이 **새 줄**로 읽힌다(실제 7.4: 그 자리의 from= 줄이 주소 제한 줄 그대로 읽혔고, 8판 · 9판 초안이 넣은 온전한 줄로 제한이 풀렸다 ·
 *    9.6 은 읽지 않는다 · 경계 16382 / 16383바이트 · 줄 끝 없는 마지막 줄까지 실측) → `rows`: `other` 의 세 읽기가 파일의 줄에 더해 그 **숨은 줄**도 본다(멈추는 쪽으로만 넓힌다 — authorized_keys2 도 같다).
 *    보통 줄은 awk 를 거치지 않는다: 숨은 줄을 찾는 awk 가 죽어도 못 보는 것은 숨은 줄뿐이다. 줄마다 자리만 옮겨 가며 본다(긴 줄에서도 일은 줄 길이에 비례한다).
 *    그 조각 읽기는 **`hid` 하나**이고 `rows` 만 부른다. 12 · 13번 글에서는 ‘마지막 줄의 키 + NUL’ 가드도 불렀다(조각 뒤에 남은 ‘남의 키 + NUL’ 을 보려고 — 처음에는 `rows` 에만 넣어 가드가 그 꼴을
 *    보지 못하고 덧붙였다: 실제 7.4 로 재현). 14번 글의 가드는 읽기 모형을 쓰지 않는다(아래 ⑤). 읽기 모형을 쓰는 곳이 늘면 이 함수를 부른다(따로 흉내 내지 않는다).
 *    ⓓ G 의 멈춤 글을 ‘… not in the plain form … some sshd may read such a line, and then …’ 으로(8-1: 종류 이름을 틀리게 쓴 줄은
 *    어느 판도 읽지 않는데 8판 글은 ‘넘어선다’ 고 단정했다). ⓔ useradd 가 0 이 아닌 값으로 끝나면 계정이 생겨 있어도 멈춘다는 것을 행동 시험으로 고정했다(8-2 — 글 고정 시험만 잡던 변이).
 *    남긴 것: 옵션 이름이 같고 값만 다른 줄 · sshd_config 가 다른 자리의 키 파일을 더 읽는 서버(AuthorizedKeysFile 의 다른 경로 · AuthorizedKeysCommand) · shadow 줄이 없거나 풀 수 없는 **로컬** 계정
 *    (3-4 · 9회차 3-1 — UsePAM yes 인 sshd 두 판이 거부한다[실측]: 알리지 않는다 — LDAP · SSSD 계정도 shadow 줄이 없어 ‘줄 없음’ 만으로는 가를 수 없다) · **RSA 키를 표준과 다른 글자로 다시 적은 줄**
 *    (같은 키 · 다른 base64 — 수 앞에 0 바이트를 하나 더 둔 꼴을 두 판이 모두 그 키로 읽었다[실측 — 반증 2 · 3 · 나]: 글 대조로는 찾지 못해 그 줄의 제한을 보지 못한다 · ECDSA · Ed25519 의 그런 꼴[덧붙인 바이트 · 압축 꼴]은 두 판이 거부했다 ·
 *    **블롭 안쪽의 종류 이름을 표준과 다르게 적은 줄**(같은 키 · 다른 base64 — Ed25519 의 ‘ED25519’ 는 7.4 · 7.7 · 9.6 이, RSA 의 ‘RSA’ · ‘rsa-sha2-256’ · ‘rsa-sha2-512’ 는 7.4 · 9.6 이 그 키로 읽었다[실측 — 반증 2 · 14 · 15번 글 재확인 ·
 *    ‘ED25519’ · ‘RSA’ 는 나도 쟀다 · 7.7 의 RSA 는 재지 못했다(시험 빌드가 RSA 를 읽지 못한다)]: 역시 글 대조로는 찾지 못한다 · ECDSA 는 두 판이 거부) ·
 *    포탈이 스스로 만드는 키는 ECDSA 라 id_rsa · id_ed25519 를 복사해 쓰는 포탈만 해당하고, OpenSSH 도구는 그런 줄을 만들지 않는다(손으로 만든 줄 — 다른 도구는 확인하지 못했다) — 시험이 이 ‘닫지 못한 것’ 둘을 고정한다 · 닫으려면 글자가 아니라 키 바이트(지문)로 견줘야 한다) · 7.4 보다 옛 sshd 의 줄 읽기(조각 길이가 다를 수 있다 — 재지 않았다).
 *    그 서버의 ssh-keygen -lf 로 ‘이 키로 읽히는 줄’ 을 세는 설계(반증 3 의 제안 — 위 RSA 줄도 같은 지문을 낸다[실측 · 두 판] · sshd 와 같은 읽기인지는 7줄 × 두 판만 확인됐다)가 다음 후보다.
 *    ① **키 줄부터 읽는다 — 그 계정 쪽에서 아무것도 바꾸기 전에**(계정이 없던 서버라면 root 쪽이 **계정은 이미 만든 뒤**다 — 다시 돌리면 그 계정에 넣는다): 블록 뒤의 **첫 비지 않은 줄 하나**(붙여 넣기가 줄마다 빈 줄을 더해도 같다 · 5-1 · 줄 앞의 공백 · 탭은 뗀다 — 8판). 종류를 이름으로 찾는다(첫 칸이 ssh-* · ecdsa-* 면
 *       거기서, 아니면 둘째 칸 — 칸 번호로 읽으면 restrict 를 지운 줄에서 칸이 밀렸다 · 반증 4-7). 줄은 16,383 바이트 미만(그보다 길면 7.4 가 통째로 버린다) · 종류 · 블롭은 정규식에 넣기 전에
 *       글자를 본다. 꼴이 아니면 ‘key line … copy the command again’ 으로 멈춘다 — **권한도 바꾸지 않는다**. 이어서 종류 · 블롭이 맨 위 `KEY=` 와 같은지(7판 ⓑ) · 옵션이 ㉠ 꼴인지(7판 ⓐ)
 *       본다 — 아니면 그 까닭으로 멈춘다. awk 가 없는 서버도 여기서 멈춘다.
 *    ② **그 계정 것이면 권한을 맞춘다**(.ssh 700 → 그 **뒤에** 키 파일의 꼴을 본다 → 키 파일 600). 닫힌(000) .ssh 안의 심링크 · FIFO 를 못 보고 지나치지 않는다(반증 4-6).
 *       남의 것이면 조용히 실패하고 표시(D)만 남긴다. 읽기 전용(400) · 권한 없는(000) 자기 파일이 여기서 고쳐진다.
 *    ③ **‘이미 있음’ 은 모든 sshd(7.4 ~ 9.x)가 그 키로 읽는 줄에 있을 때만**:
 *       · `good()` = 어느 sshd 나 읽는 줄 — **NUL 이 든 줄 · 그 바로 다음 줄 · 16,383 바이트 이상인 줄**을 뺀다. 7.7 까지는 fgets(16KB 버퍼)로 읽어 NUL 줄의 다음 줄까지 버리는 일이 있고
 *         긴 줄은 통째로 버린다(5-2). 5판은 ‘맨 앞이 NUL 인 줄은 그 줄만 버린다’ 고 흉내 냈는데 버퍼보다 긴 줄에서는 틀렸다(실제 7.4 로 확인) — 흉내 대신 보수적으로 센다
 *         (세지 않은 줄에만 있던 키는 빈 줄 뒤에 한 줄 더 들어간다). NUL 은 \001 로 바꿔 본다 — 진짜 \001 · \002 바이트는 \003 으로 옮겨 두 표지와 겹치지 않는다(5-6).
 *       · 같은 줄이 통째로 있거나, 줄 맨 앞 · 옵션 한 덩이 바로 뒤에 `종류␠블롭` 이 **공백 한 칸**으로 있고 블롭 뒤가 공백이나 줄 끝일 때. 7.6 까지는 종류와 블롭을 공백 한 칸으로만
 *         가른다 — 탭 · 공백 둘은 그 줄을 키로 읽지 못한다(반증 4-1 · 실제 7.4 로 확인).
 *       · 옵션 덩이는 **세 갈래**(8판부터 넷 — 아래 ㉣)다. 값(`="…"`)은 \002 하나로 줄이고 `\"` 는 \001 로 남긴 뒤 본다(따옴표 안의 공백과 \" 는 옵션의 일부 — sshd 와 같은 읽기 · 8판부터 이 손질은 `norm` 하나다):
 *         ㉠ 7.4 부터 9.x 까지 **모든 sshd 가 아는 옵션**의 쉼표 목록(이름 대소문자 무시 · 쉼표 사이가 비어도 된다 — sshd 와 같다)이고 command= · from= 이 한 번씩뿐 → **그대로 둔다**
 *            (NOTE + OK — 주소 제한 줄 옆에 제한 없는 줄을 더 넣지 않는다 · 반증 1-5).
 *         ㉡ 옵션 글자로만 됐는데 ㉠이 아닌 것 — 오타 · 모르는 옵션 · cert-authority · principals=(9.6 거부 · 7.4 받음) · 새 판에만 있는 옵션(expiry-time · permitlisten ·
 *            touch/verify-required — 7.4 거부) · 두 번 온 command= / from=(9.6 거부 · 7.4 받음) → **판정하지 않는다**: 넣지도 OK 라고 하지도 않고 그 옵션을 알리며 멈춘다
 *            (오타면 서버가 그 줄을 버리지만, 옆에 온전한 줄을 넣으면 그 줄이 뜻한 제한을 넘어선다 — 사람이 고친다. 포탈의 시험이 되면 그대로 두라고 말한다).
 *            cert-authority 는 ‘판마다 다른 옵션’ 이 아니다 — 모든 판이 받지만 그 줄은 CA 줄이라 평문 키 로그인에 쓰이지 않는다(글에서 따로 부른다 · 반증 6회차).
 *         ㉢ 옵션 꼴이 아닌 것(BOM · 값 자리가 아닌 따옴표 · 닫히지 않은 따옴표) · 블롭이 **줄의 다른 자리**에만 있는 것(예전 명령이 앞 줄 끝에 붙여 쓴 줄 · 탭으로 나뉜 줄) →
 *            없는 것이다: 온전한 줄을 넣고 NOTE 로 알린다.
 *         ㉣ (8판) ㉢ 가운데 **키 줄과 다른 옵션 덩이 + 낱말 하나 + 이 블롭**인 줄(탭 · 공백 둘로 나뉜 줄 · 종류 이름을 달리 쓴 줄 · NUL 주변 · 16KB 이상인 줄 · 9판: 키 글자 사이에 탭 · CR · VT · FF 가 낀 줄 · authorized_keys2 의 줄은 꼴을 가리지 않는다) → 일부 sshd 는 그 줄을 그 옵션이 걸린 이 키로 읽는다:
 *            넣지 않고 멈춘다(옆의 온전한 줄이 그 제한을 넘어선다 — 위 8판 ⓑ). 포탈의 시험이 되면 그대로 두고, 안 되면 그 줄을 고치라고 말한다(옵션 · 종류 · 키 사이는 공백 한 칸).
 *         **값의 뜻은 보지 않는다**(from= 의 주소 · 틀린 값 · command= 가 무엇을 돌리는지 — 남긴 것): ㉠의 NOTE 가 ‘포탈의 시험이 안 되면 그 줄의 옵션을 보라’ 고 말한다.
 *    ④ **넣어야 하는데 ②가 실패했으면(남의 것) 쓰기 전에 멈춘다** — 누구나 쓸 수 있는(666) 남의 파일에도 덧붙이지 않는다. 소유(숫자 uid)를 **그 자리에서** 보고 까닭을 말한다.
 *    ⑤ **쓴다**: 끝 바이트가 줄바꿈이 아니면 줄을 바꾼다 — `tail -c 1 | wc -l` 로 본다(`$(tail -c 1)` 은 NUL 을 버려, NUL 로 끝나는 파일에서 키가 NUL 뒤에 붙었다 · 반증 4-2).
 *       파일에 NUL 이 있으면 **빈 줄 하나 뒤에** 넣는다(7.7 까지 버려지는 ‘다음 줄’ 자리를 빈 줄이 채운다 — 실제 7.4 로 확인).
 *       줄 끝 없는 마지막 줄에 ‘글 + NUL’ 이 있으면 **덧붙이지 않고 멈춘다** — 7.7 까지의 sshd(`read_keyfile_line` · fgets)는 그런 줄을 **마지막 줄인 동안만** 첫 NUL 앞까지 읽는다(파일 끝이라 받아 준다 ·
 *       줄 끝이 붙으면 같은 바이트가 ‘너무 긴 줄’ 이 된다): 덧붙이면 그 줄의 키(남의 키일 수 있다)가 죽는다(5-4 · 실제 7.4 · 7.7 로 확인 — 7.8 부터는 getline 이라 해당 없다: 소스로 확인).
 *       **무엇을 키로 읽는지는 흉내 내지 않는다**(14번 글). 11 ~ 13번 글의 가드는 그 줄에서 ‘공백 + AAAA’ 꼴을 찾았고 회차마다 놓쳤다 — 조각 뒤의 남은 것(12번) · 키 글자 사이의 탭 · CR · VT · FF(13번) ·
 *       7.7 이 종류와 키를 탭에서도 끊는 것(반증 2 · 13번 글 재확인의 의심 1 — 7.7p1 을 직접 빌드해 쟀다: ‘종류 + 탭 + 키 + NUL’ 네 꼴에서 13번 글이 덧붙였고 그 남의 키가 7.7 에서 끊겼다).
 *       근거는 줄 읽기 하나다: 키를 잃으려면 sshd 가 받은 조각이 NUL 아닌 바이트로 시작해 키 줄 한 벌을 담고 그 뒤에 NUL 이 와야 한다 → 마지막 줄에 **‘NUL 아닌 바이트 40개 이상 + 바로 뒤 NUL’** 이
 *       없으면 잃을 키가 없다(로그인이 되는 키 줄은 그보다 길다 — 잰 것 가운데 가장 짧은 줄이 68바이트다[7.4 실측 — 반증 2 · 15번 글 최종 확인 · 나도 다시 쟀다: 별칭 종류 이름 ‘DSA’ + 안쪽 종류도 별칭인 퇴화한 DSA 키의 블롭 64자(RHEL 7 의 7.4 는 DSA 를 기본으로 받는다) ·
 *       Ed25519 는 별칭 꼴 72 · 표준 꼴 80]. 이 수를 명령 글의 주석에 ‘80’(14번 글) · ‘72’(15번 글)로 적었다가 **두 번 틀렸다** — 16번 글부터 주석에서 수를 뺐다.
 *       문턱 40 이 그 아래라는 근거는 **종류마다** 따진다: Ed25519 는 공개키가 32바이트로 정해져 있어 줄 72바이트 이상 · DSA 는 q 가 160비트보다 작으면 서명이 검증되지 않아(OpenSSL 1.0.2k[sshd 7.4 가 쓰는 것] 의 DSA_do_verify 를 직접 불러 쟀다 · 3.0.13 도 같다) 줄 64바이트 이상 ·
 *       RSA 는 PKCS#1 서명이 들어가려면 n 이 46바이트 이상이라 줄 88바이트 이상[계산] · ECDSA 는 점이 65바이트(P-256)부터라 그보다 길다[계산 — 압축 꼴은 두 판이 거부했다: 위]. ‘가장 작은 공개키는 Ed25519 의 32바이트 — 형식과 무관’ 이라던 14번 글 때의 근거는 틀렸다(DSA 의 수는 더 작을 수 있다 — q 검사가 없는 라이브러리로 빌드한 옛 sshd 는 재지 않았다). 조각 크기 · 종류와 키를 끊는 글자 · 키 안에서 건너뛰는 글자와 무관하다 — 그래서 `hid` 도 부르지 않는다).
 *       넣는 꼴: 끝 줄이 NUL 뿐(전원 장애 뒤의 꼬리) · NUL 뒤에 글만 있고 그 글 뒤에 NUL 이 없다(덧붙여도 계속 읽힌다 — 실제 7.4 · 7.7) · UTF-16(글자마다 NUL) · 40바이트보다 짧은 글 + NUL.
 *       과하게 멈추는 꼴(잃을 키는 없다): 키가 아닌 40바이트 이상의 글 + NUL · 13번 글이 ‘어느 sshd 도 읽지 않는다’ 고 보아 넣던 꼴(남은 것이 16383바이트인 조각 등). 손상된 파일이라 사람이 보게 한다.
 *       멈춤 글은 **사람이 정하게** 한다: 그 키가 아직 필요하면 키 줄만 남겨 다시 쓰고(옵션은 그대로 · NUL 없이 · 줄 끝) 아니면 지운다 — 13번 글은 다시 쓰라고만 해서, 새 sshd 에서 죽어 있던 줄을
 *       살리라는 안내가 됐다(확정 C · 실측). ‘줄 끝만 더하기’ 는 안 된다고 적는다(NUL 이 남아 7.7 까지는 그 키를 읽지 않게 된다 — 반증 2 실측 · 이 명령은 그 뒤의 파일을 막지 못한다: 그 줄은 이미 마지막 줄이 아니다).
 *       15번 글(반증 2 · 14번 글 재확인 2-1 · 2-2 — 가드는 그대로 · 글만): 두 갈래를 먼저 적고(그 줄의 키가 필요 없으면 지운다 · 필요하면 **그 줄 전체를** 키 줄만으로 바꾼다) 안 되는 길 둘을 맨 뒤에 둔다
 *       (줄 끝만 더하기 · 그 아래에 키를 다시 적기 — 7.7 까지는 NUL 줄 바로 다음 줄을 버린다: 반증 2 실측). 14번 글의 ‘… is not enough; if not, delete the line’ 은 ‘모자라면 지워라’ 로도 읽혔다.
 *       가드는 **키를 넣는 갈래 안**에 둔다 — 이 키가 이미 있으면 마지막 줄이 손상돼 있어도 넣을 것이 없어 멈추지 않는다(다시 돌려도 손대지 않을 파일을 고치라고 하지 않는다 · 확정 A: 시험이 그 자리를 고정한다).
 *       알림(붙은 줄 · NUL)은 **쓴 뒤에** 낸다 — 쓰지 못했으면 ‘넣었다’ 고 하지 않는다(5-3).
 *    ⑥ **‘OK’ 는 서버가 받는 꼴인지 확인한 뒤에만 — 서버가 보는 눈으로**(안쪽 · 읽기만): 홈 · .ssh · authorized_keys 가 **그 계정이나 root 소유이고 그룹 · 다른 사용자가 못 쓸 때**
 *       (sshd StrictModes — uid + 권한 글자). `stat -L`(심링크를 따라간다 — 홈이 심링크인 계정을 4판은 FAIL 이라고 했다 · 반증 4-3) · **그 계정 권한으로**(root 가 홈 안을 못 보는
 *       NFS root_squash 에서 4판은 FAIL 이라고 했다 · 반증 4-4 — sshd 도 그 계정 권한으로 본다). 아니면 ‘key is in place, but sshd (StrictModes) refuses …’ 로 그 경로와 지금 상태를 알린다.
 *       그 계정만 든 그룹의 쓰기를 받아 주는 서버(데비안 계열)에서는 지나치게 엄격하다 — 안내 글에 적었다.
 *    파일은 바이트로 읽는다(LC_ALL=C — 7판부터 env 가 넣는다: sed · grep 이 자식 프로세스라 셸 변수로는 닿지 않는다 · grep -a). 디렉터리가 아닌 .ssh · 보통 파일이 아닌 키 파일(디렉터리 · FIFO)은 심링크와 같이 멈춘다(FIFO 를 읽다 서지 않는다).
 *    까닭은 **안쪽이 한 줄로 말하고 90 으로 끝난다** — root 쪽은 줄을 더하지 않는다(예전의 81 ~ 85 번역을 없앴다 — 번역이 틀린 까닭을 말한 것이 반증 4-7). 그 밖의 종료값은 안쪽이 돌지 못한 것이다
 *    (runuser 없음 · 세션 거부) — root 쪽이 종료값을 알린다.
 *  · root 가 하는 일은 그대로다: 계정 만들기 · 남이 못 쓰는 root 소유 홈에 .ssh 만들기(심링크를 **따라가지 않는다** — 심링크 너머의 root 소유 홈에는 만들지 않는다: 그 길을 계정이 바꿀 수 있는
 *    서버에서 root 가 임의의 root 소유 디렉터리 안에 그 계정 소유 폴더를 만들게 된다) · restorecon · 마지막 OK 한 줄.
 *  · **`sh <<':'` 로 통째로 넘긴다**: root 의 셸이 무엇이든 같은 sh 가 실행하고, 운영자 셸에는 아무것도 남지 않는다(set -e · 변수 · umask · 현재 폴더).
 *    끝 표지가 `':'` 인 까닭(실제 tcsh 로 확인): csh 는 따옴표 붙은 표지를 **따옴표째** 견준다 — 이름 표지(`<<'X'` … `X`)는 csh 에서 끝나지 않아 붙여 넣은 글과
 *    그 뒤에 치는 글이 통째로 삼켜졌다(아무 출력 없이 멈춘 것처럼 보인다). 맨 끝 두 줄 `':'` · `:` 는 sh 계열(bash · dash · zsh · ksh)이 `:` 줄에서, csh 가 `':'` 줄에서
 *    끝나고, 남는 한 줄은 어느 셸에서나 아무 일도 하지 않는 명령이다(sh 안의 `':'` · csh 의 `:`). sh 계열에서는 블록의 종료값이 그대로 남는다(실패 1 · 성공 0).
 *    1차 판(괄호 서브셸)은 csh 에서 오류만 나고 아무것도 되지 않았다(tcsh 로 확인 — 현재 폴더 권한이 바뀐다는 반증의 추정은 재현되지 않았다).
 *    줄 하나하나도 변수가 비면 아무것도 하지 못하게 썼다(현재 폴더 · 상대 경로에 쓰는 줄이 없다) · 대화형 셸의 이력 확장에 걸리지 않게 ! 뒤는 공백이나 = 뿐.
 *  · **새로 만든 계정만** 비밀번호 칸을 ‘*’ 로(잠금 표시 ‘!’ 는 UsePAM no 에서 키 로그인도 막는다) · 만료를 푼다 — 만료 정책이 있는 서버에서는 만든 지 그 일수 뒤부터
 *    서버가 키 로그인 세션을 닫는다(‘Your password has expired’). 이미 있는 계정은 건드리지 않는다 — 잠겨 있거나 만료됐거나(될 날이 다가오거나) 비밀번호 사용 기간이 지났으면(지날 날이 다가오면) OK 앞에 알리기만 한다(8판 ⓒ · 9판 ⓒ).
 *  · 한 줄이라도 실패하면 거기서 멈추고 **‘OK: key installed’ 가 나오지 않는다** · 셸 오류 줄을 섞지 않는다(cd · mkdir · chmod · 쓰기의 오류 글은 버리고 까닭 한 줄만).
 *  · **붙여 넣는 글 전부가 ASCII**(주석 줄도 — 반증 4-5: 한글 주석 줄이 bracketed paste 가 꺼진 bash + 8비트를 메타로 읽는 readline 설정에서 이력 명령을 불러 root 로 실행됐다) ·
 *    출력도 ASCII · 탭 없음 · ! 뒤는 공백이나 = 뿐 · 안쪽(작은따옴표 글)에는 작은따옴표가 없다. 키 줄은 installKeyLine 이 고른 글자만.
 * 회귀: focusMonText.test.js 가 이 글을 **실제로 실행**한다(가짜 useradd · runuser 를 PATH 앞에 두고). 실제 계정 · sshd(OpenSSH 9.6 과 CentOS 7.8 사용자 공간의 7.4) 확인 기록은 docs/rules/focusmon.md ‘v3.122.1’.
 */
export function installCommand(pub, user = 'dvcmon') {
  const line = installKeyLine(pub);
  if (!line) return '';
  const u = typeof user === 'string' && /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/.test(user) ? user : 'dvcmon'; // 글일 때만(정규식은 null · 배열을 글로 바꿔 견준다 — ‘null’ 이라는 계정이 나갔다)
  const [, kt, kb] = line.split(' ');
  return [
    `sh <<':'`,
    `# Run once as root on the target server (the account name is an example - use the account you registered)`,
    `set -e`,
    `U=${u}`,
    `KEY=${kt}:${kb}`,
    `fail() { echo "FAIL: $*"; exit 1; }`,
    `[ "$(id -u)" = 0 ] || fail "run this as root"`,
    `if ! id "$U" >/dev/null 2>&1; then`,
    `  useradd -m "$U" || fail "useradd could not create $U (its message is above) - create the account by hand, then run this again"`,
    `  usermod -p '*' "$U" || echo "WARN: usermod -p failed"`,
    `  chage -M 99999 -E -1 -I -1 "$U" || echo "WARN: chage failed"`,
    `fi`,
    `N=$(id -u "$U"); H=$(getent passwd "$U" | cut -d: -f6); S=$H/.ssh`,
    `[ -d "$H" ] || fail "no home directory for $U"`,
    `if [ ! -e "$S" ] && [ ! -L "$S" ]; then case "$(stat -c %u%A "$H")" in 0d????-??-?)`,
    `  mkdir -m 700 "$S" && chown -h "$N:$(id -g "$U")" "$S" || fail "could not create $S";; esac; fi`,
    `R=0`,
    `runuser -u "$U" -- env -i PATH="$PATH" LC_ALL=C /bin/sh -c '`,
    `  # everything below runs as the account, not as root - and in an empty environment (env -i: no GREP_OPTIONS, locale or shell functions of the root shell)`,
    `  H=$1; U=$2; N=$3; S=$H/.ssh; F=$S/authorized_keys; Z=$(printf "\\001"); Y=$(printf "\\002")`,
    `  fail() { echo "FAIL: $*"; exit 90; }`,
    `  # nul: NUL bytes become \\001 (real \\001 and \\002 bytes become \\003, so both are free to use as marks below)`,
    `  nul() { tr "\\000\\001\\002" "\\001\\003\\003"; }`,
    `  # norm: lines (after nul) as sshd reads them - cut at a NUL byte, blanks at the start and comment lines dropped, each escaped quote kept as \\001, each quoted value cut to \\002`,
    `  norm() { sed -e "s/$Z.*//" -e "s/^[[:blank:]]*//" -e "/^#/d" -e "s/[\\\\]\\"/$Z/g" -e "s/=\\"[^\\"]*\\"/=$Y/g"; }`,
    `  # known: of the lines on stdin (after norm), those whose options every sshd (7.4 to 9.x) accepts - command= and from= once at most`,
    `  O="restrict|(no-)?(port-forwarding|agent-forwarding|x11-forwarding|pty|user-rc)|(command|from|environment|permitopen|tunnel)=$Y"`,
    `  known() { grep -aiE "^((($O)?(,($O)?)*)[[:blank:]]+)?(ssh|ecdsa)-[^[:blank:]]* AAAA" |`,
    `    grep -aiv -e "^[^[:blank:]]*command=[^[:blank:]]*command=" -e "^[^[:blank:]]*from=[^[:blank:]]*from="; }`,
    `  # opts: the options word of the first line on stdin, as it is shown in a message`,
    `  opts() { sed -n "1{s/[[:blank:]].*//;s/$Y/\\"\\"/g;p;}" | cut -c1-80; }`,
    `  # gm: of the lines on stdin, those with an options word, one more word (where the type name stands), then this key as the third word`,
    `  gm() { grep -a "^[A-Za-z0-9=,$Y-]\\{1,\\}[[:blank:]]\\{1,\\}[^[:blank:]]\\{1,\\}[[:blank:]]\\{1,\\}\${B}\\([[:space:]].*\\)\\{0,1\\}\\$"; }`,
    `  # other <file>: its lines that hold this key after other options than the key line has and a type name, in a form some sshd may read - looked for three ways:`,
    `  #   as written (tabs, another type name, NUL bytes ...), without CR VT FF (sshd skips them inside a key), and as sshd 7.4 reads a line (it skips tabs inside a key too)`,
    `  # rows <file>: its lines (after nul), an empty line, then the hidden ones - sshd up to 7.7 reads a line in pieces of 16383 bytes and skips a piece that starts with a NUL byte,`,
    `  #   so after such pieces at the start of a line it takes what is left (if shorter than a piece) for a line of its own - hid: of the lines on stdin (after nul), what is read that way`,
    `  hid() { awk -v z="$Z" "{ n = length(\\$0); p = 1; while (p + 16382 <= n && substr(\\$0, p, 1) == z) p += 16383; if (p > 1 && n - p < 16382) print substr(\\$0, p) }"; }`,
    `  rows() { nul < "$1"; echo; nul < "$1" | hid; }`,
    `  other() { { rows "$1" | norm | gm; rows "$1" | norm | tr -d "\\013\\014\\015" | gm`,
    `    rows "$1" | norm | sed -e "s/^\\([^[:blank:]]*\\)[[:blank:]]\\{1,\\}/\\1 /" | tr -d "\\011\\013\\014\\015" | gm; } | grep -av -e "^$KO[[:blank:]]" -e "^[^[:blank:]]*[[:blank:]]\\{1,\\}AAAA"; }`,
    `  # the key line is the first non-empty line after this block (a paste can add empty lines; blanks at its start are dropped, as sshd does)`,
    `  K=$(sed -n "/[^[:space:]]/{s/^[[:blank:]]*//;p;q;}"); T=$(printf "%s\\n" "$K" | cut -s -d" " -f1); B=$(printf "%s\\n" "$K" | cut -s -d" " -f2)`,
    `  case "$T" in ssh-*|ecdsa-*) ;; *) T=$B; B=$(printf "%s\\n" "$K" | cut -s -d" " -f3);; esac`,
    `  case "$T $B" in ssh-*" AAAA"*|ecdsa-*" AAAA"*) ;; *) T=;; esac`,
    `  [ -n "$T" ] && [ "\${#K}" -lt 16383 ] && [ -z "$(printf "%s" "$T$B" | tr -d "A-Za-z0-9@.+/=-")" ] ||`,
    `    fail "the key line of this command is not: [options] type key comment (was it edited? no spaces inside options) - copy the command again"`,
    `  [ "$T:$B" = "$4" ] || fail "the key line of this command does not hold the key this command was made for (the KEY= line at the top) - damaged when pasted? copy the command again"`,
    `  C=$(printf "%s\\n" "$K" | nul | norm)`,
    `  [ -n "$(printf "%s\\n" "$C" | known)" ] || { X=$(printf "%s\\n" "$K" | cut -d" " -f1 | tr -c "A-Za-z0-9=,.:\\"\\n-" "?" | cut -c1-60)`,
    `    fail "the key line of this command has options this command cannot check ($X) - a typo, or from= or command= twice? write them like from=\\"10.0.0.1,10.0.0.2\\",restrict (values in double quotes, a comma between options, no spaces); for an option only some sshd versions accept (expiry-time, permitlisten ...) add the key line by hand"; }`,
    `  # KO: the options word of the key line (empty if it has none)`,
    `  case "$C" in "$T "*) KO=;; *) KO=\${C%% *};; esac`,
    `  command -v awk >/dev/null 2>&1 || fail "awk is missing on this server - add the key line by hand"`,
    `  cd "$H" 2>/dev/null || fail "$U cannot enter $H - check the owner and mode of that directory"`,
    `  [ ! -L "$S" ] && { [ ! -e "$S" ] || [ -d "$S" ]; } || fail "$S is a symlink or not a directory - not handled by this command: add the key line by hand (if it is not there already)"`,
    `  D=0; [ ! -d "$S" ] || chmod 700 "$S" 2>/dev/null || D=1`,
    `  [ ! -L "$F" ] && { [ ! -e "$F" ] || [ -f "$F" ]; } || fail "$F is a symlink or not a plain file - not handled by this command: add the key line by hand (if it is not there already)"`,
    `  [ ! -e "$F" ] || chmod 600 "$F" 2>/dev/null || D=1`,
    `  # the lines every sshd reads: not a line with a NUL byte, not the line after one (sshd up to 7.7 can drop both), not a line of 16 KB or more`,
    `  good() { nul < "$F" | awk -v z="$Z" "{ n = index(\\$0, z); if (n == 0 && p == 0 && length(\\$0) < 16383) print; p = n }"; }`,
    `  A=0; J=0`,
    `  if [ -f "$F" ] && [ -r "$F" ]; then`,
    `    # V: the lines that hold this key where every sshd reads it - at the start, or after one word of options, one space before the key`,
    `    V=$(good | norm | grep -a "^\\([A-Za-z0-9=,$Y-]\\{1,\\}[[:blank:]]\\{1,\\}\\)\\{0,1\\}\${T} \${B}\\( .*\\)\\{0,1\\}[[:space:]]*\\$")`,
    `    G=$(other "$F")`,
    `    if good | grep -aqxF -- "$K"; then`,
    `      echo "NOTE: this key is already in authorized_keys - nothing added"; A=1`,
    `    elif [ -n "$(printf "%s\\n" "$V" | known)" ]; then`,
    `      echo "NOTE: this key is already in authorized_keys with other options or comment - left as is (if the test from the portal fails, check the options on that line)"; A=1`,
    `    elif [ -n "$V" ]; then X=$(printf "%s\\n" "$V" | opts)`,
    `      fail "authorized_keys already has this key with options this command cannot check ($X) - a typo, a repeated option, a cert-authority line, or an option not every sshd accepts (principals, expiry-time ...): if the test from the portal logs in, leave it as is; else correct that line, or add the key line by hand"`,
    `    elif [ -n "$G" ]; then X=$(printf "%s\\n" "$G" | opts)`,
    `      fail "authorized_keys already has this key with other options ($X), on a line that is not in the plain form (a tab or two spaces between the fields, another name for the key type, a tab or control character inside the key, NUL bytes or a very long line?) - some sshd may read such a line, and then a new line next to it would lift those options, so nothing is added: if the test from the portal logs in, leave it as is; else correct that line (one space between options, type and key), or add the key line by hand"`,
    `    elif grep -av "^[[:space:]]*#" "$F" | grep -aqF -- "$B"; then J=1`,
    `    fi`,
    `  fi`,
    `  if [ "$A" = 0 ]; then`,
    `    # authorized_keys2: sshd reads that file too unless sshd_config names only authorized_keys - a line there with other options counts the same, whatever its form`,
    `    G=; [ ! -f "\${F}2" ] || [ ! -r "\${F}2" ] || G=$(other "\${F}2")`,
    `    [ -z "$G" ] || { X=$(printf "%s\\n" "$G" | opts)`,
    `      fail "authorized_keys2 has this key with other options ($X) - sshd reads that file too unless sshd_config names only authorized_keys, and then a new line in authorized_keys would lift those options, so nothing is added: if the test from the portal logs in, leave it as is; else correct or remove that line, or add the key line by hand"; }`,
    `    for P in "$S" "$F"; do [ "$D" = 0 ] || [ ! -e "$P" ] || [ "$(stat -c %u "$P")" = "$N" ] ||`,
    `      fail "$P is not owned by $U - if it is a leftover: runuser -u $U -- mv $P $P.bak and run this again; if root manages it on purpose: add the key line by hand"; done`,
    `    [ "$D" = 0 ] || fail "$U could not set the mode of $S or $F - read-only or immutable (lsattr)?"`,
    `    [ -d "$S" ] || mkdir -m 700 "$S" 2>/dev/null || fail "$U could not create $S - check the owner and mode of $H"`,
    `    # sshd up to 7.7 takes a last line with no line end for a line as far as its first NUL byte, but only while it is the last one: once a line end comes after it, the same bytes make a line that is too long. What it reads as a key there differs by version and is not judged - stop when 40 or more bytes that are not NUL come right before a NUL byte (a key that can log in needs more than that)`,
    `    [ ! -s "$F" ] || [ "$(tail -c 1 "$F" | wc -l)" -eq 1 ] || ! tail -n 1 "$F" | nul | grep -aq "[^$Z]\\{40\\}$Z" ||`,
    `      fail "the last line of $F has NUL bytes after text and no line end - an old sshd (up to 7.7) reads such a line only while it is the last one, so a key on it would stop working once a line is added. Decide by hand: if no key on that line is still wanted, delete the line; if one is, replace the whole line with that key entry alone (its options if it has any, type, key, comment), with no NUL bytes and with a line end. Adding only a line end, or the key again on a new line below, is not enough while the NUL bytes stay. Then run this again"`,
    `    W=0; Q=0`,
    `    if [ -s "$F" ]; then`,
    `      [ "$(tail -c 1 "$F" | wc -l)" -eq 1 ] || echo >> "$F" || W=1`,
    `      ! nul < "$F" | grep -aq "$Z" || { Q=1; echo >> "$F" || W=1; }`,
    `    fi 2>/dev/null`,
    `    { printf "%s\\n" "$K" >> "$F" && chmod 600 "$F"; } 2>/dev/null || W=1`,
    `    [ "$W" = 0 ] || fail "$U could not write $F - read-only or immutable file (lsattr), or the disk is full"`,
    `    [ "$J" = 0 ] || echo "NOTE: authorized_keys had this key on a line sshd may not read as this key (joined to another line, tabs, broken options?) - added a clean line, check the old one"`,
    `    [ "$Q" = 0 ] || echo "NOTE: authorized_keys has NUL bytes (damaged or UTF-16 file?) - added the key after an empty line, check the other lines"`,
    `    case "$KO" in *=*) echo "NOTE: the option values of the key line (from= ...) are not checked by this command - if the test from the portal fails, check them";; esac`,
    `  fi`,
    `  # say OK only if sshd (StrictModes) accepts the home, .ssh and the key file as they are now`,
    `  E=0`,
    `  for P in "$H" "$S" "$F"; do case "$(stat -L -c %u%A "$P" 2>/dev/null)" in 0[d-]????-??-?|"$N"[d-]????-??-?) ;; *)`,
    `    echo "FAIL: key is in place, but sshd (StrictModes) refuses it while $P is $(stat -L -c "%U %A" "$P" 2>&1) - it must be owned by $U or root and not writable by group or others"; E=1;; esac; done`,
    `  [ "$E" = 0 ] || exit 90`,
    `' sh "$H" "$U" "$N" "$KEY" <<'DVC_KEY_LINE' || R=$?`,
    line,
    `DVC_KEY_LINE`,
    `[ "$R" = 0 ] || [ "$R" = 90 ] || fail "the key step did not run as $U (exit code $R) - check runuser and /bin/sh on this server"`,
    `[ "$R" = 0 ] || exit 1`,
    `restorecon -R "$S" 2>/dev/null || true`,
    `# the account in /etc/shadow - told, not changed: a locked password (its field starts with \\041) - sshd with UsePAM no refuses every login of that account, key logins too;`,
    `#   an account on or past its expiry date - every sshd refuses it (with UsePAM no from the day after); a password past its maximum age, or one that must be changed - sshd with UsePAM yes refuses key logins too`,
    `#   an expiry date or a maximum age that is still ahead is told as well, when that day comes within 3650 days`,
    `#   of the password field only the first character comes into this shell - the rest (the hash) is cut off inside the pipe`,
    `W=$(getent shadow "$U" 2>/dev/null | LC_ALL=C sed -e "s/^\\([^:]*:[^:]\\{0,1\\}\\)[^:]*/\\1/") || W=`,
    `L=$(printf "\\041"); case "$(printf "%s\\n" "$W" | cut -d: -f2)" in "$L"*)`,
    `  echo "NOTE: the password of $U is locked (/etc/shadow) - an sshd with UsePAM no refuses key logins of a locked account too: if the test from the portal fails, run usermod -p '*' $U (that also drops a locked password, if there was one)";; esac`,
    `# num <text> <most digits>: a plain number on one line (no sign, no zero in front) - only such a field is compared`,
    `num() { case "$1" in ""|0?*) return 1;; esac; [ "\${#1}" -le "$2" ] && [ "$(printf "%s." "$1" | tr -d 0-9)" = . ]; }`,
    `D=$(date +%s 2>/dev/null) || D=; if num "$D" 12; then D=$((D / 86400)); else D=0; fi`,
    `C=$(printf "%s\\n" "$W" | cut -d: -f3); M=$(printf "%s\\n" "$W" | cut -d: -f5); E=$(printf "%s\\n" "$W" | cut -d: -f8)`,
    `if [ "$D" -gt 0 ] && num "$E" 7; then if [ "$E" -le "$D" ]; then`,
    `  echo "NOTE: the account $U is expired (/etc/shadow) - sshd refuses its logins (an sshd with UsePAM no from the day after the expiry date): if the test from the portal fails, run chage -E -1 $U (no expiry date)"`,
    `elif [ "$((E - D))" -le 3650 ]; then`,
    `  echo "NOTE: the account $U expires in $((E - D)) day(s) (/etc/shadow) - from that day on sshd refuses its logins (an sshd with UsePAM no from the day after): chage -E -1 $U takes the expiry date off"; fi; fi`,
    `# P: the days until the password passes its maximum age (0 or less: it has, or it must be changed now) - an empty changed-day field counts as the day before day 0, as pam_unix reads it`,
    `P=; if [ "$D" -gt 0 ]; then if [ "$C" = 0 ]; then P=0; elif num "$M" 7; then if [ -z "$C" ]; then P=$((M - D)); elif num "$C" 7; then P=$((C + M + 1 - D)); fi; fi; fi`,
    `if [ -n "$P" ] && [ "$P" -le 0 ]; then`,
    `  echo "NOTE: the password of $U is past its maximum age or must be changed (/etc/shadow) - an sshd with UsePAM yes refuses key logins then: if the test from the portal fails, run chage -d $D $U (marks it as changed today; chage -M 99999 $U takes the age limit off)"`,
    `elif [ -n "$P" ] && [ "$P" -le 3650 ]; then`,
    `  echo "NOTE: the password of $U passes its maximum age in $P day(s) (/etc/shadow) - from then on an sshd with UsePAM yes refuses key logins too: chage -M 99999 $U takes the age limit off"; fi`,
    `echo "OK: key installed for $U"`,
    `':'`,
    `:`,
  ].join('\n');
}
/** 키 로그인 거부일 때 — 가장 흔한 원인(사용자 보고 2026-11-12: ssh-copy-id 로 넣었는데 거부). */
export const AUTH_HINT = '포탈 전용 키(노드 카드의 공개키)를 넣어야 합니다 — ssh-copy-id 는 셸 계정의 키를 넣어 포탈 연결에는 쓰이지 않습니다. 넣은 뒤 다시 연결을 누르세요.';
/** 노드 셸에서 포탈 키를 직접 확인하는 법(경로는 설치 기본값 — 설정 폴더가 다르면 그 아래 ssh). */
export const KEY_FILE_NOTE = '노드 셸(root)에서 같은 공개키를 뽑으려면: ssh-keygen -y -f /etc/vmware-portal/ssh/focusmon_key (설정 폴더가 다르면 그 아래 ssh/focusmon_key) — 지문이 카드와 같은지 확인하세요. 포탈 서비스는 홈 디렉터리의 ~/.ssh 키를 읽지 않습니다.';
/**
 * ‘다시 연결’ 을 누른 뒤의 안내(v3.122.1 — 순수 · 시험 고정). r = 라우트 응답(routes/api/focusMon.js retry).
 * 엣지 서버: 예전 문구는 r.test 를 보지 않고 늘 ‘한 번 시험합니다’ 라고 했다 — 방금 시험해 시험 문턱에 걸린 요청은 **정지만** 푼다
 * (시험 → ‘거부로 멈춤’ → 곧바로 다시 연결이 가장 흔한 순서라, 화면 말과 달리 결과 칸이 그대로였다). 60초 안의 두 번째 요청은 라우트가 429 로 알린다(run 이 그 까닭을 보인다).
 */
export function retrySentText(t, r) {
  const name = t?.name || '';
  if (r?.via === 'edge') {
    return { ok: true, reason: r.test === false
      ? `${name}: 엣지 ${t?.agent || ''} 에 다시 연결을 보냈습니다 — 정지를 풉니다(수집 중이면 수집기가 한 번 시도). 방금 시험해 연결 시험은 건너뜁니다 — 10초 뒤에 ‘시험’ 을 누르면 한 번 접속합니다.`
      : `${name}: 엣지 ${t?.agent || ''} 에 다시 연결을 보냈습니다 — 정지를 풀고 한 번 시험합니다(결과는 키 로그인 칸 · 엣지가 받아 간 뒤에 나옵니다).` };
  }
  if (r?.result) return { ok: !!r.result.ok, reason: `${name}: ${TEST_TEXT[r.result.kind] || r.result.kind}${r.result.error ? ` — ${r.result.error}` : ''}` };
  if (r?.running) return { ok: true, reason: `${name} 을(를) 다시 연결합니다(수집기가 한 번 시도).` };
  return { ok: true, reason: `${name}: 정지를 풀었습니다 — 방금 시험해 10초 뒤에 ‘시험’ 을 누르면 한 번 접속합니다.` };
}
/** 다시 연결 버튼을 보일 상태(중앙 정지 · 수집 상태 · 시험 결과 어느 쪽이든 — 엣지 서버는 시험 결과로만 안다). */
export function needsRetry(t) {
  return !!(t && (t.status?.state === 'auth' || t.authStop || ['auth', 'auth-stopped'].includes(t.test?.result?.kind)));
}
/* ── 등록된 서버 수정(v2.980 — 사용자 '등록된 서버 수정하는 기능 추가') ─────────────────────────────
 * 서버 registry.EDIT_FIELDS · targetChanges 와 같은 칸 · 같은 규칙(담당 노드 대소문자 무시) — 서버 테스트가 칸 목록을 대조한다.
 * 판정은 서버가 한다(응답 moved · cleared). 여기는 저장 전 미리보기(저장 단추 · 안내 글)다. */
export const EDIT_FIELDS = Object.freeze(['name', 'host', 'port', 'username', 'agent', 'group', 'corp']);
export const EDIT_FIELD_TEXT = Object.freeze({ name: '이름', host: 'IP', port: '포트', username: '계정', agent: '담당 노드', group: '그룹', corp: '법인' });
const ENDPOINT_FIELDS = new Set(['host', 'port', 'username', 'agent']);
/** 수정 칸의 처음 값(등록부 값 그대로 — 포트는 글자). */
export function editFormOf(t) {
  return { name: t?.name ?? '', host: t?.host ?? '', port: t?.port == null || t?.port === '' ? '22' : String(t.port), username: t?.username ?? '', agent: t?.agent ?? '', group: t?.group ?? '', corp: t?.corp ?? '' };
}
const editKey = (k, v) => {
  const x = String(v ?? '').trim();
  if (k === 'port') return x === '' ? '22' : /^\d{1,5}$/.test(x) ? String(Number(x)) : x; // 서버: 빈 칸 = 22 · 수로 읽는다
  if (k === 'agent') return x.toLowerCase();
  return x;
};
/** 고친 칸 — { changes:[{k,label,from,to}], endpoint } (endpoint = 주소 · 포트 · 계정 · 담당 노드 중 하나라도 바뀜). */
export function editChanges(t, form, { corpName = (id) => id } = {}) {
  const changes = [];
  for (const k of EDIT_FIELDS) {
    const was = k === 'port' ? (t?.port ?? 22) : t?.[k];
    if (editKey(k, was) === editKey(k, form?.[k])) continue;
    const now = String(form?.[k] ?? '').trim();
    const corpL = (v) => (v ? corpName(v) || v : '지정 안 함(담당 엣지의 법인)');
    changes.push({ k, label: EDIT_FIELD_TEXT[k], from: k === 'agent' ? nodeText(was) : k === 'group' ? groupLabel(was) : k === 'corp' ? corpL(was) : String(was ?? '') || DASH, to: k === 'agent' ? nodeText(now) : k === 'group' ? groupLabel(now) : k === 'corp' ? corpL(now) : now || (k === 'port' ? '22' : DASH) });
  }
  return { changes, endpoint: changes.some((c) => ENDPOINT_FIELDS.has(c.k)) };
}
/** 저장 전에 알릴 글 — 접속처가 바뀌면 생기는 일(다시 연결 · 시험 결과 지움 · 키 · 기록이 이어짐)을 숨기지 않는다. 이름만이면 없음. */
export function editNotes(t, form, { inSession = false } = {}) {
  const { changes, endpoint } = editChanges(t, form);
  if (!endpoint) return [];
  const has = (k) => changes.some((c) => c.k === k);
  const out = [];
  if (inSession) out.push('수집 중인 서버입니다 — 저장하면 새 접속처로 다시 연결합니다.');
  out.push('예전 접속처의 연결 시험 결과 · 상태를 지웁니다 — 저장한 뒤 ‘시험’ 으로 확인하세요.');
  if (has('agent')) out.push(`담당 노드가 바뀝니다 — 그 서버 계정의 authorized_keys 에 ${nodeText(String(form?.agent ?? '').trim())}의 공개키가 있어야 합니다.`);
  if (has('host')) out.push('기록은 이 서버 줄로 이어집니다 — 다른 서버로 바꾸는 것이면 수정 대신 새로 등록하세요(기록이 섞입니다).');
  return out;
}
/** 저장 응답 → 알림 글. */
export function editResultText(r, name = '') {
  if (!r?.ok) return r?.reason || '';
  if (!r.changes?.length) return '바뀐 값이 없습니다 — 저장하지 않았습니다.';
  const what = r.changes.map((c) => EDIT_FIELD_TEXT[c.k] || c.k).join(' · ');
  return `${r.target?.name || name} 을(를) 고쳤습니다(${what})${r.cleared ? ' — 접속처가 바뀌어 예전 연결 시험 결과를 지웠습니다. ‘시험’ 으로 확인하세요' : ''}.`;
}
/* ── 프로세스 세부 정보(v2.981 — 사용자 '프로세스를 클릭하면 어떤 프로세스인지 · 네트워크 · 디스크 · CPU' · 시안 ⑩ 컨펌 '구현해줘') ─────────
 * '이름으로 본 설명' — comm(프로세스 이름 · 최대 15자)만 보고 붙이는 사전 문구다. 이름을 바꾼 프로그램이면 틀릴 수 있어 화면이 '이름으로 본 설명' 이라고 적는다.
 * 사전에 없으면 null(화면 '아는 설명이 없습니다'). 같은 java 라도 무슨 프로그램인지는 서비스 이름(cgroup)으로 본다. */
const PROC_DESC_EXACT = Object.freeze({
  java: 'Java 프로그램(JVM) — 무슨 프로그램인지는 서비스 이름으로 봅니다',
  postgres: 'PostgreSQL 데이터베이스', postmaster: 'PostgreSQL 데이터베이스',
  mysqld: 'MySQL 데이터베이스', mariadbd: 'MariaDB 데이터베이스',
  oracle: 'Oracle 데이터베이스 서버 프로세스', tnslsnr: 'Oracle 리스너',
  mongod: 'MongoDB 데이터베이스', 'redis-server': 'Redis',
  nginx: 'nginx 웹 서버', httpd: 'Apache 웹 서버', 'php-fpm': 'PHP-FPM',
  node: 'Node.js 프로그램', perl: 'Perl 프로그램',
  sshd: 'SSH 서버(접속 세션마다 하나씩)', systemd: 'systemd(서비스 관리자)',
  'systemd-journal': '시스템 로그 수집(journald)', 'systemd-journald': '시스템 로그 수집(journald)', 'systemd-logind': '로그인 관리(logind)', 'systemd-udevd': '장치 관리(udev)',
  rsyslogd: '시스템 로그(rsyslog)', crond: '예약 작업(cron)', auditd: '감사 로그(auditd)', chronyd: '시간 동기화(chrony)', ntpd: '시간 동기화(ntp)',
  NetworkManager: '네트워크 관리', firewalld: '방화벽(firewalld)', tuned: '성능 프로필(tuned)', irqbalance: '인터럽트 분산',
  dockerd: '컨테이너 런타임(Docker)', containerd: '컨테이너 런타임(containerd)', kubelet: 'Kubernetes 노드 에이전트',
  kthreadd: '커널 스레드 관리', kswapd0: '커널 메모리 회수(스왑)', khugepaged: '커널 큰 페이지 정리',
  bash: '셸', sh: '셸', ksh: '셸', zsh: '셸', csh: '셸',
  rsync: '파일 동기화(rsync)', scp: '파일 복사(scp)', tar: '파일 묶기 · 풀기', gzip: '압축', pigz: '압축', bzip2: '압축', xz: '압축', zstd: '압축',
  cp: '파일 복사', dd: '블록 복사(dd)', find: '파일 찾기', updatedb: '파일 색인(locate)',
  awk: '명령줄 도구 — 이 포탈의 수집도 awk · cat 을 씁니다', cat: '명령줄 도구 — 이 포탈의 수집도 awk · cat 을 씁니다', grep: '명령줄 도구', sleep: '명령줄 도구',
  vmtoolsd: 'VMware Tools', snmpd: 'SNMP 에이전트', zabbix_agentd: '모니터링 에이전트(Zabbix)', node_exporter: '모니터링 에이전트(Prometheus)',
  telegraf: '모니터링 에이전트(Telegraf)', collectd: '모니터링 에이전트(collectd)', splunkd: '로그 전송(Splunk)', filebeat: '로그 전송(Filebeat)', fluentd: '로그 전송(fluentd)',
  haproxy: '부하 분산(HAProxy)', keepalived: '고가용성(keepalived)', named: 'DNS 서버(BIND)', smbd: '파일 공유(Samba)', nfsd: 'NFS 서버',
  'bareos-fd': 'Bareos 백업 — 파일 데몬', 'bareos-dir': 'Bareos 백업 — 디렉터', 'bareos-sd': 'Bareos 백업 — 저장 데몬', dsmc: 'TSM 백업 클라이언트', dsmcad: 'TSM 백업 클라이언트',
  multipathd: '다중 경로(multipath) 관리', iscsid: 'iSCSI', lvmetad: 'LVM', dmeventd: 'LVM 이벤트', polkitd: '권한 관리(polkit)', 'dbus-daemon': '시스템 메시지 버스',
  sssd: '인증(SSSD)', sssd_be: '인증(SSSD)', gssproxy: '인증(GSS)',
});
const PROC_DESC_RULES = Object.freeze([
  [/^ora_[a-z0-9]+_/, 'Oracle 데이터베이스 백그라운드 프로세스'],
  [/^python[0-9.]*$/, 'Python 프로그램'],
  [/^containerd-shim/, '컨테이너 1개를 맡은 shim'],
  [/^kworker[_/]/, '커널 작업 스레드'], [/^ksoftirqd[_/]/, '커널 소프트 인터럽트 처리'], [/^migration[_/]/, '커널 CPU 간 작업 이동'],
  [/^rcu_/, '커널 RCU'], [/^jbd2[_/]/, 'ext4 저널 기록(커널)'], [/^xfs/, 'XFS 파일시스템(커널)'], [/^kblockd/, '커널 블록 입출력'],
  [/^watchdog[_/]/, '커널 감시'], [/^cpuhp[_/]/, '커널 CPU 핫플러그'], [/^scsi_/, '커널 SCSI'],
]);
/** '이름으로 본 설명'(없으면 null). comm 은 원격이 안전한 글자로 바꾼 값('/' → '_')이다. */
export function procDescOf(comm) {
  const c = String(comm || '');
  if (!c) return null;
  if (Object.hasOwn(PROC_DESC_EXACT, c)) return PROC_DESC_EXACT[c];
  for (const [re, d] of PROC_DESC_RULES) if (re.test(c)) return d;
  return null;
}
/** 프로세스 상태(/proc/<pid>/stat 3번째 칸). */
export const PROC_STATE_TEXT = Object.freeze({ R: '실행 중', S: '잠듦(기다림)', D: '디스크 대기(끊을 수 없음)', Z: '좀비(끝났지만 부모가 거두지 않음)', T: '멈춤', t: '추적 중', I: '유휴(커널 스레드)', X: '끝남' });
/** 펼친 줄 열쇠 — 서버 · pid · 시작 tick(같은 pid 재사용을 가른다). */
export const procKey = (id, p) => `${id}|${p?.pid}|${p?.sk ?? ''}`;
/** 상위 30 에 든 시간 — '이 구간의 82% 동안 상위 30 에 있었습니다'. 덮은 시간을 모르면 ''. */
export function procCoverText(cover) {
  const tot = Number(cover?.totalMs); const inn = Number(cover?.inTopMs);
  if (!(tot > 0) || !Number.isFinite(inn)) return '';
  const pct = Math.round((inn / tot) * 100);
  // 반증 F11: 덮은 시간은 '수집한 시간' 기준이다(수집하지 않은 시간은 분모에 없다)
  if (pct >= 100) return '이 구간에 수집한 시간 내내 CPU 상위 30 에 있었습니다.';
  return `이 구간에 수집한 시간의 ${pct}% 동안 CPU 상위 30 에 있었습니다 — 그 밖의 시간은 값을 모릅니다(차트가 끊긴 곳 · 0 이 아닙니다).`;
}
/**
 * 스레드가 여럿인 프로세스의 안내(반증 F3): /proc/<pid>/stat 의 상태 · 디스크 대기 tick 은 **주 스레드 하나**의 값이다
 * (CPU 시간 · major fault 는 스레드 합). 스레드가 하나면 ''.
 */
export function procThreadNote(th) {
  const n = Number(th);
  if (!Number.isFinite(n) || n <= 1) return '';
  return `스레드 ${n}개 — 상태와 디스크를 기다린 시간은 주 스레드 하나의 값입니다(다른 스레드가 기다린 시간은 들어가지 않아 실제보다 작게 나올 수 있습니다). CPU 와 major fault 는 모든 스레드의 합입니다.`;
}
/** 디스크 읽기 · 쓰기를 못 읽은 까닭(값이 있으면 ''). */
export function procIoNote(info) {
  if (info && (info.rb != null || info.wb != null)) return '';
  return '이 프로세스의 읽기 · 쓰기 양은 읽을 수 없습니다 — /proc/<pid>/io 는 그 프로세스의 계정이나 root 만 읽습니다(수집 계정에 sudo 를 주지 않습니다). 수집 계정이 띄운 프로세스만 값이 나옵니다.';
}
/** 디스크 대기를 아는지(da: 지연 집계) → 안내('' = 앎). */
export function procWaitNote(da) {
  if (da === true) return '';
  if (da === false) return '이 서버는 지연 집계(task_delayacct)가 꺼져 있어 디스크를 기다린 시간을 알 수 없습니다(리눅스 5.14 이후 기본 꺼짐).';
  return '이 서버가 지연 집계를 쓰는지 모릅니다(새 판 수집으로 다시 시작하면 나옵니다).';
}
export const PROC_NET_NOTE = '리눅스는 프로세스별 네트워크 바이트를 /proc 에 남기지 않습니다(root 권한 도구 nethogs · eBPF 가 필요하고 RHEL 7.8 기본 설치에 없습니다). 아래는 같은 시간의 서버 전체 수신 · 송신 — 이 프로세스의 몫이 아닌 참고입니다.';
export const PROC_ARGS_NOTE = '명령 인자 · 환경은 수집하지 않습니다(인자에 비밀번호가 흔합니다) — 같은 이름이라도 무슨 프로그램인지는 서비스 이름으로 봅니다.';
/** MB/s 글(값이 없으면 —). */
export function mbsText(v) {
  const x = Number(v);
  if (v == null || v === '' || !Number.isFinite(x)) return DASH;
  return x >= 100 ? `${Math.round(x)} MB/s` : x >= 10 ? `${x.toFixed(1)} MB/s` : `${x.toFixed(2)} MB/s`;
}
/** 메모리 MB → 'N MB' · 'N.N GB'(값이 없으면 —). */
export function mbText(v) {
  const x = Number(v);
  if (v == null || v === '' || !Number.isFinite(x)) return DASH;
  return x >= 1024 ? `${(x / 1024).toFixed(1)} GB` : `${Math.round(x)} MB`;
}

/* ── 서버 그룹(v2.982 — 사용자 '등록된 서버를 그룹별로 분류해서 보는 기능' · 시안 ⑫ · 컨펌 '구현해줘' = 기본값) ───────────────
 * 서버마다 그룹 하나('' = 그룹 없음) · 순서는 응답 groups.list(만든 순서) · 그룹 이름 규칙은 서버 registry.GROUP_RE 와 같다(테스트가 대조). */
export const GROUP_NONE = '그룹 없음';
export const GROUP_RE = /^[A-Za-z0-9가-힣][A-Za-z0-9가-힣._ -]{0,31}$/;
export function groupLabel(g) { return g ? String(g) : GROUP_NONE; }
/**
 * 대상 → 그룹 묶음(순서: 응답 그룹 순서 → 그 밖에 쓰인 이름 → 그룹 없음). 빈 그룹은 keepEmpty 일 때만.
 * @returns {{key:string, label:string, targets:object[]}[]}  key '' = 그룹 없음
 */
export function groupSections(targets = [], list = [], { keepEmpty = false } = {}) {
  const order = (list || []).map((g) => g.name);
  for (const t of targets) if (t.group && !order.includes(t.group)) order.push(t.group);
  const out = order.map((name) => ({ key: name, label: name, targets: targets.filter((t) => t.group === name) }));
  const none = targets.filter((t) => !t.group);
  const all = [...out, { key: '', label: GROUP_NONE, targets: none }];
  return keepEmpty ? all : all.filter((x) => x.targets.length);
}
/** 그룹 단추(전체 + 그룹마다 + 그룹 없음) — 대수가 0 인 그룹은 뺀다. key 'all' · '' · 이름. */
export function groupChips(targets = [], list = []) {
  return [{ key: 'all', label: '전체', n: targets.length }, ...groupSections(targets, list).map((x) => ({ key: x.key, label: x.label, n: x.targets.length }))];
}
/**
 * 그룹 단추로 거르기 — sel 이 'all' 이거나 **지금 목록에 그 그룹이 없으면 그대로**(그룹 없음 포함). 단추 쪽도 같은 경우 '전체' 를 켠다
 * (groupChipOn) — 고른 그룹이 지워지거나 서버가 다 옮겨져도 화면이 빈 목록에 머물지 않게.
 */
export function filterByGroup(targets = [], sel = 'all') {
  if (sel === 'all' || sel == null) return targets;
  const hit = targets.filter((t) => (t.group || '') === sel);
  return hit.length ? hit : targets;
}
/** 단추가 켜져 있는가 — filterByGroup 과 같은 판정(고른 그룹이 단추 목록에 없으면 '전체'). */
export function groupChipOn(chips = [], sel, key) {
  return sel === key || (key === 'all' && !chips.some((c) => c.key === sel && c.key !== 'all'));
}
/** 그룹 묶음 한 줄 요약(개요 · 그룹별로 나눠 보기): 'N대 · 평균 CPU x% · 가장 바쁜 이름 y%'. 값이 없는 서버는 평균에 넣지 않는다. */
export function groupSummary(rows = []) {
  const vals = rows.filter((x) => x?.sum?.cpu != null && Number.isFinite(x.sum.cpu));
  const avg = vals.length ? vals.reduce((a, x) => a + x.sum.cpu, 0) / vals.length : null;
  const top = vals.reduce((a, x) => (a == null || x.sum.cpu > a.sum.cpu ? x : a), null);
  return { n: rows.length, valued: vals.length, avg, top: top ? { name: top.t?.name ?? top.id, cpu: top.sum.cpu } : null };
}
/**
 * 자동 묶기 제안(시안 ⑫ 컨펌 ③) — **그룹 없음** 서버만 · 이미 그룹이 있는 서버는 건드리지 않는다. 둘 이상 묶이는 것만 제안한다.
 *  · prefix: 이름의 마지막 '-숫자' 앞(lab-test-01 → lab-test) · node: 담당 노드(중앙 · 엣지 이름) · subnet: IPv4 /24
 *  · v3.83.0 그룹별 쓰기 권한: `canWrite(t)` 가 false 인 서버(제한 그룹 서버의 별칭 — 서버 aclBlocked)는 빼고, `groupWritable(이름)` 이 false 인
 *    기존 제한 그룹으로 가는 묶음은 내지 않는다 — 하나라도 섞이면 서버가 묶음 전체를 403 으로 막는다(묶음 C 반증 4차 docNotes — 안내가 거절로 이끌던 것).
 * @param {{canWrite?:(t:object)=>boolean, groupWritable?:(name:string)=>boolean}} [acl]
 * @returns {{kind:string, title:string, moves:{group:string, ids:string[], names:string[]}[]}[]}
 */
export function groupSuggestions(targets = [], existing = [], { canWrite = null, groupWritable = null } = {}) {
  const free = targets.filter((t) => !t.group && !t.demo && (typeof canWrite !== 'function' || canWrite(t)));
  const exist = new Map((existing || []).map((g) => [String(g.name || g).toLowerCase(), String(g.name || g)]));
  const clean = (x) => String(x || '').replace(/[^A-Za-z0-9가-힣._ -]/g, '-').replace(/^[^A-Za-z0-9가-힣]+/, '').slice(0, 32);
  const build = (kind, title, keyOf) => {
    const m = new Map();
    for (const t of free) { const k = clean(keyOf(t)); if (!k || !GROUP_RE.test(k)) continue; const name = exist.get(k.toLowerCase()) || k; const x = m.get(name) || { group: name, ids: [], names: [] }; x.ids.push(t.id); x.names.push(t.name); m.set(name, x); }
    const moves = [...m.values()].filter((x) => x.ids.length >= 2 && (typeof groupWritable !== 'function' || groupWritable(x.group))).sort((a, b) => b.ids.length - a.ids.length);
    return moves.length ? { kind, title, moves } : null;
  };
  return [
    build('prefix', '이름 앞부분으로', (t) => { const m = /^(.*?)[-_ .]?\d+$/.exec(String(t.name || '')); return m && m[1] ? m[1] : ''; }),
    build('node', '담당 노드로', (t) => (t.agent ? t.agent : '중앙')),
    build('subnet', 'IP 대역(/24)으로', (t) => { const m = /^(\d+)\.(\d+)\.(\d+)\.\d+$/.exec(String(t.host || '')); return m ? `${m[1]}.${m[2]}.${m[3]}` : ''; }),
  ].filter(Boolean);
}
/** 제안 한 줄 글 — 'lab-test 2대(lab-test-01 · lab-test-02) · …'. */
export function suggestionText(sg, existing = []) {
  const have = new Set((existing || []).map((g) => String(g.name || g)));
  return sg.moves.slice(0, 6).map((m) => `${m.group}${have.has(m.group) ? '' : '(새 그룹)'} ${m.ids.length}대(${m.names.slice(0, 3).join(' · ')}${m.names.length > 3 ? ' …' : ''})`).join(' · ') + (sg.moves.length > 6 ? ` 외 ${sg.moves.length - 6}묶음` : '');
}

/* ── 개요 카드 아래 줄(v2.992 — 사용자 '빨간 부분을 선택해서 볼 수 있게 · Disk write/read · Network in/out · disk wait 등') ──────────
 * 값은 서버 요약(rates.summaryOf) 그대로 — 디스크는 물리 디스크 합(지연은 요청 수 가중) · 못 읽은 값은 '—'(0 아님). 고른 목록은 브라우저가 기억(fm.ov.line).
 */
export const CARD_LINE_MAX = 4;
export const CARD_LINE_DEFAULT = Object.freeze(['net', 'wAwait']); // 예전 고정 줄과 같다
const swapText = (u, t) => { const tt = n(t); if (tt === 0) return '없음'; const uu = n(u); return uu == null ? DASH : bytesText(uu); };
const mbNum = (v) => { const x = n(v); return x == null ? DASH : x >= 100 ? String(Math.round(x)) : x >= 10 ? x.toFixed(1) : x.toFixed(2); };
/** 읽기 · 쓰기 MB/s 한 칸(R 읽기 · W 쓰기 — 카드 반 칸에 들어가게 · 단위는 한 번 · 둘 다 없으면 단위 없음). 1440px 카드에서 '읽기 173 · 쓰기 272 MB/s' 가 잘렸다(2026-11-13 화면 확인). */
const rwText = (r, w) => `R ${mbNum(r)} · W ${mbNum(w)}${n(r) == null && n(w) == null ? '' : ' MB/s'}`;
export const CARD_LINE_ITEMS = Object.freeze([
  { key: 'net', label: '네트워크 수신 · 송신', title: '가장 바쁜 본딩(없으면 물리) 인터페이스의 수신 ↓ · 송신 ↑', text: (x) => `↓${bpsText(x?.netRx)} ↑${bpsText(x?.netTx)}` },
  { key: 'diskRw', label: '디스크 읽기 · 쓰기', title: '물리 디스크 합 — R 읽기 · W 쓰기 MB/s(iostat rMB/s · wMB/s)', text: (x) => rwText(x?.rMB, x?.wMB) },
  { key: 'iops', label: '디스크 IOPS', title: '물리 디스크 합 — 초당 읽기 / 쓰기 횟수(iostat r/s · w/s)', text: (x) => `IOPS ${numText(x?.rIo, 0)} / ${numText(x?.wIo, 0)}` },
  { key: 'rAwait', label: '디스크 읽기 지연', title: '물리 디스크 — 읽기 요청 수로 가중한 평균 지연(iostat r_await)', text: (x) => `읽기 지연 ${msText(x?.rAwait)}` },
  { key: 'wAwait', label: '디스크 쓰기 지연', title: '물리 디스크 — 쓰기 요청 수로 가중한 평균 지연(iostat w_await)', text: (x) => `쓰기 지연 ${msText(x?.wAwait)}` },
  { key: 'qu', label: '디스크 대기열', title: '물리 디스크 합 — 평균 대기열 길이(iostat avgqu-sz)', text: (x) => `대기열 ${numText(x?.qu, 2)}` },
  { key: 'iow', label: 'CPU I/O 대기', title: 'CPU 가 디스크 I/O 를 기다린 시간 비율(iowait)', text: (x) => `I/O 대기 ${pctText(x?.iow, 1)}` },
  { key: 'stl', label: 'CPU steal', title: '가상 머신에서 하이퍼바이저가 가져간 시간 비율(steal)', text: (x) => `steal ${pctText(x?.stl, 1)}` },
  { key: 'load', label: '부하 평균(1분)', title: '/proc/loadavg 1분 값 · 코어 수와 비교해 보세요', text: (x) => `부하 ${numText(x?.load1, 2)}${n(x?.cores) ? ` / ${x.cores}코어` : ''}` },
  { key: 'swap', label: '스왑 사용', title: '쓰고 있는 스왑(전체 - 남은 것) — 스왑이 없으면 없음', text: (x) => `스왑 ${swapText(x?.swU, x?.swT)}` },
  // v3.12.0(⑬ ⑤ '카드 줄에도') — 서버 rates.summaryOf 의 fsMax · tcpRt · procD · rq · swIo(못 읽음 '—')
  { key: 'fsMax', label: '파일시스템 최대', title: '로컬 파일시스템 중 가장 높은 사용률(60초마다 df)', text: (x) => `FS 최대 ${pctText(x?.fsMax, 0)}` },
  { key: 'tcpRt', label: 'TCP 재전송률', title: '재전송 세그먼트 ÷ 보낸 세그먼트(표본 사이 차이)', text: (x) => `재전송 ${pctText(x?.tcpRt, 2)}` },
  { key: 'procD', label: 'D 상태 프로세스', title: '디스크 대기에서 멈춘(D) 프로세스 수 — 이어지면 디스크 · NFS 를 보세요', text: (x) => `D 상태 ${numText(x?.procD, 0)}` },
  { key: 'rq', label: '실행 대기 / 코어', title: '실행 대기(procs_running) ÷ 코어 수 — 1 을 오래 넘으면 CPU 가 모자랍니다', text: (x) => `실행 대기/코어 ${numText(x?.rq, 2)}` },
  { key: 'swIo', label: '스왑 입출력', title: '스왑 들어옴 + 나감(페이지/초) — 스왑 사용량보다 실제로 느려지는 원인', text: (x) => `스왑 입출력 ${numText(x?.swIo, 0)}/s` },
]);
const LINE_KEYS = new Set(CARD_LINE_ITEMS.map((x) => x.key));
/** 저장된 목록 정리 — 아는 열쇠만 · 겹침 없이 · 최대 CARD_LINE_MAX · 비면 기본값(카드 아래 줄이 사라지지 않게). */
export function normCardLine(v) {
  const out = [];
  for (const k of Array.isArray(v) ? v : []) if (typeof k === 'string' && LINE_KEYS.has(k) && !out.includes(k)) out.push(k);
  return out.length ? out.slice(0, CARD_LINE_MAX) : [...CARD_LINE_DEFAULT];
}
/** 체크를 바꿨을 때의 새 목록 — 고른 순서대로 · 넷이면 더 못 고른다 · 마지막 하나는 끄지 못한다(빈 줄 방지). */
export function toggleCardLine(list, key) {
  const cur = normCardLine(list);
  if (cur.includes(key)) return cur.length > 1 ? cur.filter((k) => k !== key) : cur;
  return cur.length >= CARD_LINE_MAX || !LINE_KEYS.has(key) ? cur : [...cur, key];
}
/** 카드 아래 줄 칸들 — [{ key, text, title }] · 요약이 없으면 값은 '—'. */
export function cardLineCells(sum, list) {
  return normCardLine(list).map((k) => { const it = CARD_LINE_ITEMS.find((x) => x.key === k); return { key: k, text: it.text(sum || null), title: `${it.label} — ${it.title}` }; });
}

/* ── 수집 부하(v2.983 — 시안 ⑪ · '늘 잼 · 세 묶음') ─────────────────────────────────────────────────── */
/** 판정(서버 load.judgeLoad 와 같은 이름) — 문턱은 응답 settings(코어 1개 기준 %). */
export const LOAD_JUDGE = Object.freeze({ light: { label: '가벼움', tone: 'ok' }, mid: { label: '보통', tone: 'warn' }, heavy: { label: '큼', tone: 'crit' } });
export function loadJudgeNote(s) {
  const w = s?.loadWarnPct ?? 1; const c = s?.loadCritPct ?? 3;
  return [['light', `${w}% 미만`], ['mid', `${w}~${c}%`], ['heavy', `${c}% 이상`]];
}
/** 바이트/초 → B/s · KB/s · MB/s(보내는 양 — 네트워크 bpsText 는 비트). */
export function byteRateText(v) { const x = n(v); return x == null ? DASH : `${bytesText(x)}/s`; }
/** 세 묶음 이름(원격 스크립트의 CB · CC · CP). 구성 · 프로세스 묶음의 주기는 응답 값(cadence.topoSec · procEvery)으로 — 숫자를 박지 않는다(반증 F12). */
export function loadGroupLabel(g, procEvery, topoSec) {
  if (g === 'base') return '기본 지표(매 주기)';
  if (g === 'topo') return topoSec ? `구성(${topoSec}초)` : '구성';
  if (g === 'proc') return procEvery ? `프로세스(${procEvery}초 · 주기가 더 길면 그 주기)` : '프로세스';
  return g;
}
export const LOAD_GROUPS = Object.freeze(['base', 'topo', 'proc']);
/** 묶음마다 무엇이 들었나(줄 아래 패널). */
export const LOAD_GROUP_WHAT = Object.freeze({
  base: '/proc/stat · loadavg · meminfo · net/dev · diskstats · vmstat · net/snmp · sockstat · 60초마다 df 두 번과 반복 자체(시각 · sleep)',
  topo: '인터페이스 · 본딩 · lsblk · ps(pid → 사용자) · systemd 서비스',
  proc: '모든 프로세스의 /proc/<pid>/stat · 읽을 수 있는 /proc/<pid>/io',
});
/**
 * 줄이는 방법(이 서버 · 추정) — 응답 est(서버 load.estimateLoad)로만 말한다. 값이 없으면 빈 목록.
 * @returns {string[]}
 */
export function loadReduceTips(row, choices = null, topoSec = null) {
  const l = row?.load; const e = row?.est;
  if (!l || !e) return [];
  const peList = choices?.procEvery || Object.keys(e.byProcEvery || {}).map(Number);
  const ivList = choices?.intervals || Object.keys(e.byInterval || {}).map(Number);
  const out = [];
  const cur = n(l.cpuPct);
  const pe = row.procEvery;
  const g = l.groups || {};
  const big = LOAD_GROUPS.map((k) => [k, n(g[k]?.pct)]).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1])[0];
  if (big && cur != null && cur > 0) out.push(`가장 큰 묶음은 ${loadGroupLabel(big[0], pe, topoSec)} — 수집 CPU 의 ${Math.round((big[1] / cur) * 100)}%${big[0] === 'proc' && l.procs != null ? `(프로세스 ${l.procs}개)` : ''}.`);
  for (const p of peList) {
    const x = e.byProcEvery?.[p];
    if (pe != null && p > pe && x?.cpuPct != null) out.push(`프로세스 표본 주기 ${p}초: 약 ${pctText(x.cpuPct, 2)} · 보내는 양 약 ${byteRateText(x.bps)}(지금 ${pctText(cur, 2)} · ${byteRateText(l.bps)}).`);
  }
  for (const i of ivList) {
    const x = e.byInterval?.[i];
    if (l.interval != null && i > l.interval && x?.cpuPct != null) out.push(`주기 ${i}초: 약 ${pctText(x.cpuPct, 2)}(값이 ${i}초마다 갱신됩니다).`);
  }
  if (!row.agent && !row.demo && n(l.bps) != null) out.push('중앙이 직접 수집하는 서버입니다 — 그 법인 엣지가 맡으면 원문은 법인 안에 머물고 중앙에는 계산된 값만 갑니다.');
  return out;
}
export const LOAD_HOW = Object.freeze([
  '수집 CPU: 원격 반복문 셸이 구성 묶음 주기마다 자기 /proc/<pid>/stat 의 utime · stime · cutime · cstime(끝난 자식 grep · awk · cut · sleep 포함)을 보냅니다 — 앞 값과의 차이 ÷ 경과 = 코어 1개 기준 %.',
  'sshd: 부모(sshd 세션)의 utime + stime — 암호 처리 몫입니다. 같은 계정의 다른 SSH 세션은 섞이지 않습니다(이 세션의 pid).',
  '묶음 비용: 묶음 뒤마다 셸 내장 명령(read · set · 산술 — 새 프로세스 없음)으로 같은 tick 을 읽어 더합니다. 이 개발 환경 실측에서 이 측정 자체는 tick 오차(10ms) 안이었습니다.',
  '보내는 양: 노드가 받은 글자 수를 묶음별로 셉니다(SSH 암호 · 압축 전 원문 기준).',
  "'주기를 바꾸면' 은 잰 1회 비용 × 횟수의 추정입니다 — 실제는 캐시 · 다른 부하에 따라 다릅니다.",
]);
export const NODE_LOAD_NOTE = '포탈 CPU 는 다른 기능을 포함한 프로세스 전체입니다 · 그중 집중 모니터링은 줄을 받아 해석한 시간만입니다(16줄에 한 줄을 재서 늘린 추정 · SSH 복호 · 기록은 빠져 실제보다 작습니다) · 루프 사용률 = Node 이벤트 루프가 바빴던 시간 비율 · 가장 긴 멈춤 = 창 안에서 다른 요청을 가장 오래 기다리게 한 시간(±20ms) · 받는 양 = 대상 서버에서 SSH 로 받은 원문 · 중앙으로 = 엣지가 동기화로 보낸 양(압축 뒤) · DB 쓰기 = 기록 DB 에 쓴 줄 본문(분당 한 줄 · 최근 10분 평균). 수집기가 없는 노드는 재지 않습니다.';
/** 노드 열 묶음 합(표 아래 '모든 서버를 이 주기로' 추정의 합) — 값이 하나라도 없으면 그 묶음 합은 null. */
export function sumEstimates(rows = [], pick) {
  const by = { base: 0, topo: 0, proc: 0 }; const ok = { base: true, topo: true, proc: true };
  let bps = 0; let bok = true; let k = 0;
  for (const r of rows) {
    const x = pick(r);
    if (!x) continue;
    k += 1;
    for (const g of LOAD_GROUPS) { const v = n(x.by?.[g]); if (v == null) ok[g] = false; else by[g] += v; }
    const b = n(x.bps); if (b == null) bok = false; else bps += b;
  }
  if (!k) return null;
  const out = { n: k, by: {}, cpuPct: null, bps: bok ? Math.round(bps) : null };
  let all = true; let sum = 0;
  for (const g of LOAD_GROUPS) { out.by[g] = ok[g] ? Math.round(by[g] * 100) / 100 : null; if (out.by[g] == null) all = false; else sum += out.by[g]; }
  out.cpuPct = all ? Math.round(sum * 100) / 100 : null;
  return out;
}

/** 노드 키가 설치 명령에 넣을 수 있는 꼴이 아닐 때(installKeyLine 이 null) — 빈 상자 대신 보인다. */
export const INSTALL_NO_KEY_NOTE = '이 노드의 공개키로는 설치 명령을 만들 수 없습니다 — 넣을 수 있는 키는 ssh-ed25519 · ssh-rsa · ecdsa-sha2-nistp256/384/521 입니다(접속 자동 준비도 같은 규칙입니다).';
export const INSTALL_NOTE = '명령 끝에 ‘OK: key installed’ 가 나와야 끝난 것입니다 — 안 나오면 ‘FAIL: …’ 줄이 까닭입니다(FAIL 줄도 없이 끝났으면 붙여 넣기가 중간에 끊겼거나 셸이 명령을 실행하지 못한 것입니다 — 마지막 오류 줄을 보고 명령을 다시 복사해 붙여 넣으세요). ‘OK’ 는 키 파일과 그 경로(홈 · .ssh · authorized_keys)의 소유 · 권한까지 본 것입니다 — sshd 설정(AllowUsers · AllowGroups · DenyUsers · AuthorizedKeysFile · PubkeyAuthentication · AuthenticationMethods 등)이 막으면 OK 가 나와도 로그인이 거부됩니다: 포탈의 ‘시험’ 이 거부되면 대상 서버에서 root 로 sshd -T 의 그 항목을 확인하세요(‘접속 자동 준비’ 는 이 설정들을 먼저 보고, 막히면 까닭을 알립니다). ‘NOTE: the password of … is locked’ 는 그 계정의 비밀번호 칸이 잠금 표시(!)로 시작한다는 알림입니다(예전 명령이 만든 계정이 그렇습니다) — sshd 설정이 UsePAM no 인 서버는 잠긴 계정의 키 로그인도 거부합니다: 포탈의 ‘시험’ 이 거부되면 그 줄에 적힌 usermod -p 명령을 실행하세요(잠가 둔 비밀번호가 있었다면 없어집니다 · 이 명령은 이미 있는 계정을 스스로 바꾸지 않습니다). ‘NOTE: the account … is expired’ 는 계정 만료일이 됐다는 알림이고(UsePAM 설정과 상관없이 서버가 로그인을 거부합니다 — UsePAM no 인 서버는 만료일 다음 날부터), ‘NOTE: the password of … is past its maximum age or must be changed’ 는 비밀번호 사용 기간이 지났거나 다음 로그인에 바꾸게 되어 있다는 알림입니다(UsePAM yes 인 서버는 키 로그인도 거부합니다) — 포탈의 ‘시험’ 이 거부되면 그 줄에 적힌 chage 명령을 실행하세요. ‘… expires in N day(s)’ · ‘… passes its maximum age in N day(s)’ 는 그날이 아직 오지 않았다는 미리 알림입니다(지금은 로그인되지만 그날부터 같은 까닭으로 거부됩니다 — 그 줄에 적힌 chage 명령으로 풀어 둘 수 있습니다). ‘… is not owned’ 는 예전 명령이 root 소유로 남긴 파일일 수 있습니다 — 그 줄에 적힌 대로 그 계정 권한으로 옮겨 두고 다시 실행하세요(root 가 일부러 관리하는 파일이면 키 줄을 직접 넣으세요). ‘key is in place, but sshd (StrictModes) refuses …’ 는 키는 들어갔지만 그 줄의 경로(홈 · .ssh · authorized_keys)가 그 계정이나 root 소유가 아니거나 그룹 · 다른 사용자가 쓸 수 있다는 뜻입니다 — 서버가 키를 거부하니 소유 · 권한을 고친 뒤 다시 실행하세요(그 계정만 든 그룹의 쓰기는 받아들이는 서버도 있습니다 — 포탈의 ‘시험’ 이 되면 그대로 두어도 됩니다). ‘NOTE: …’ 는 알림입니다 — 같은 키가 서버가 읽는 줄에 이미 있으면 더 넣지 않습니다(다른 옵션 · 주석으로 있어도 그대로 둡니다 — 그런데도 포탈의 ‘시험’ 이 안 되면 그 줄의 옵션 · from= 주소 · command= 를 확인하세요 · 키 줄에 덧붙인 옵션도 이미 있는 줄에는 반영되지 않습니다 — 옵션을 바꾸려면 그 줄을 직접 고치세요). 넣을 것이 없을 때에도 그 계정의 .ssh · 키 파일 권한은 700 · 600 으로 맞춥니다. 서버가 읽지 못할 수 있는 줄(예전 명령이 앞 줄 끝에 붙여 쓴 줄 · 탭으로 나뉜 줄 · 깨진 옵션 · NUL 이 든 파일)이면 온전한 줄을 새로 넣고 알립니다 — 그 옛 줄을 확인하세요(붙은 줄이면 앞 키 — 다른 사람 키일 수 있습니다 — 가 온전한지). 다만 그런 줄에 이 명령의 키 줄과 다른 옵션이 붙어 있으면(‘… with other options (…), on a line that is not in the plain form’ — 탭 · 공백 둘로 나뉜 줄 · 종류 이름을 달리 쓴 줄 · 키 글자 사이에 탭 · 제어 글자가 낀 줄 · NUL 주변의 줄) 넣지 않고 멈춥니다 — 그 줄을 읽는 서버에서는 새 줄이 그 옵션(from= · command= 제한)을 넘어서기 때문입니다: 그 줄을 고치세요(옵션 · 종류 · 키 사이는 공백 한 칸). 같은 폴더의 authorized_keys2 에 다른 옵션으로 있을 때에도 멈춥니다(‘authorized_keys2 has this key with other options (…)’ — sshd 설정이 파일을 하나로 정해 두지 않은 서버는 그 파일도 읽습니다). ‘authorized_keys already has this key with options this command cannot check (…)’ 는 같은 키가 이 명령이 판정할 수 없는 옵션(오타 · 두 번 쓴 옵션 · 서버 판에 따라 받거나 거부하는 옵션)과 함께 있다는 뜻입니다 — 넣지 않고 멈춥니다(제한을 풀지 않습니다). 포탈의 ‘시험’ 이 되면 그대로 두고, 안 되면 그 줄의 옵션을 고치거나 키 줄을 직접 넣으세요. ‘the key line of this command …’ 로 시작하는 FAIL 은 붙여 넣은 명령의 키 줄(맨 아래 DVC_KEY_LINE 사이의 한 줄)이 까닭입니다 — 키를 넣기 전에 멈춥니다: ‘… does not hold the key this command was made for’ 는 붙여 넣는 중에 키 글자가 빠지거나 바뀐 것이니(맨 위 KEY= 줄과 다릅니다) 명령을 다시 복사해 붙여 넣고, ‘… has options this command cannot check (…)’ 는 키 줄에 덧붙인 옵션을 판정할 수 없는 것이니(오타 · 따옴표 · 두 번 쓴 from= · command= · 서버 판에 따라 받거나 거부하는 옵션) from="10.0.0.1",restrict 꼴로 고치세요(값은 큰따옴표 · 옵션 사이는 쉼표 · 공백 없이). 키는 그 계정 권한으로 넣고(runuser), root 의 셸이 무엇이든 sh 가 실행합니다(맨 끝의 ‘\':\'’ · ‘:’ 두 줄은 블록의 끝 표지입니다 — bash · sh 와 csh 가 서로 다른 줄에서 끝나므로 둘 다 두세요). 새로 만드는 계정은 비밀번호 만료를 풉니다 — 만료되면 서버가 키 로그인도 닫습니다(서버 정책대로 두려면 chage 줄을 지우세요 · 이미 있는 계정은 바꾸지 않습니다). restrict 는 포워딩 · 터미널 할당을 끕니다(OpenSSH 7.2 이상 — RHEL 7.8 은 7.4). 그 노드 주소에서만 쓰게 하려면 키 줄 앞에 from="노드 IP", 를 덧붙이세요(주소가 여럿이면 쉼표로만 — 공백 없이 · 적은 주소가 그 노드에서 나가는 주소와 다르면 OK 가 나와도 로그인이 거부됩니다 — 값이 맞는지는 이 명령이 확인하지 못합니다 — 넣은 뒤 ‘NOTE: the option values of the key line …’ 로 알립니다). 수집은 /proc · /sys 를 읽기만 하므로 root · sudo 가 필요 없습니다.';

/** 손으로 만든 폴링 루프의 다음 틱을 걸지 않을 오류(403 권한 · 404 경로 없음은 다시 물어도 같다). */
export function shouldStopPolling(err) { const st = Number(err?.status); return st === 403 || st === 404; }

/** 비교 차트 색(고정한 서버 최대 4대 — 어두운 바탕에서 검증한 4색). 나머지는 회색. */
export const PIN_COLORS = Object.freeze(['#3987e5', '#d95926', '#199e70', '#c98500']);
export const REST_COLOR = '#3d4a66';
export const RX_COLOR = '#3987e5';
export const TX_COLOR = '#d95926';

/* ── v2.978 CSV 대량 등록 · 일괄 시험 · 엣지 연결 진단 ──────────────────────────────────────────── */

/** CSV 미리보기 줄 처리(서버 planCsv 의 action 과 1:1 — 테스트가 대조). */
export const CSV_ACTION_TEXT = Object.freeze({
  add: { label: '새로', tone: 'ok' }, update: { label: '갱신', tone: 'warn' }, same: { label: '그대로', tone: 'off' }, error: { label: '오류', tone: 'crit' },
});
export const CSV_FIELD_TEXT = Object.freeze({ name: '이름', username: '계정', agent: '담당 노드', port: '포트', group: '그룹' });

/** 미리보기의 머리글 안내 — 못 찾은 선택 열은 기본값이 들어간다는 것 · 읽지 않은 열(반증 4: 조용한 기본값 금지). */
export function csvHeaderNotes(plan) {
  if (!plan?.header) return [];
  const out = [];
  const miss = plan.missing || [];
  if (miss.includes('port')) out.push('포트 열을 찾지 못해 모든 줄을 22 로 넣습니다.');
  if (miss.includes('agent')) out.push('담당 노드 열을 찾지 못해 모든 줄을 중앙이 맡습니다.');
  if (miss.includes('username')) out.push('계정 열을 찾지 못했습니다 — 모든 줄이 오류입니다.');
  if (plan.ignored?.length) out.push(`읽지 않은 열: ${plan.ignored.join(', ')} — 이 열의 값은 쓰지 않습니다.`);
  if (plan.groupsOver) out.push(`새 그룹 ${plan.newGroups?.length ?? 0}개를 더하면 그룹이 ${plan.groupsMax ?? 50}개를 넘습니다 — 적용할 수 없습니다. 그룹 이름을 기존 그룹으로 맞추세요.`);
  return out;
}
/** CSV 미리보기 그룹 안내 한 줄(v2.982) — 그룹 열이 없으면 기존 그룹을 그대로 둔다는 것, 있으면 새로 만들 그룹. */
export function csvGroupNote(plan) {
  if (!plan) return '';
  if (!plan.groupColumn) return '그룹 열이 없어 기존 서버의 그룹은 그대로 둡니다(새 서버는 그룹 없음).';
  const fresh = plan.newGroups || [];
  return `그룹 열을 읽어 그룹도 정합니다 — 빈 칸은 그룹 없음${fresh.length ? ` · 새로 만들 그룹 ${fresh.length}개: ${fresh.slice(0, 8).join(', ')}${fresh.length > 8 ? ' …' : ''}` : ''}.`;
}
export const nodeText = (agent) => (agent ? `엣지 ${agent}` : '중앙');

/**
 * 말줄임된 서버 이름에 마우스를 올렸을 때 보일 전체 이름(v2.978 사용자 요청 — '마우스 오버하면 생략된 이름 모두 보이게').
 * 표시 이름이 같은 서버가 여럿일 수 있어(한 서버의 두 주소 등) IP 를 붙여 구분한다. 대상이 없으면 빈 글자(제목 없음).
 */
export function nameTitle(t, extra = '') {
  if (!t) return '';
  return `${t.name || ''}${t.host ? ` (${t.host})` : ''}${extra ? ` — ${extra}` : ''}`;
}

/** 갱신 줄의 바뀌는 칸 — ‘계정 root → dvcmon’ 처럼. */
export function csvChangeText(row) {
  if (!row || row.action !== 'update') return '';
  return (row.changes || []).map((f) => {
    const a = f === 'agent' ? nodeText(row.before?.[f]) : f === 'group' ? groupLabel(row.before?.[f]) : row.before?.[f] || DASH;
    const b = f === 'agent' ? nodeText(row.value?.[f]) : f === 'group' ? groupLabel(row.value?.[f]) : row.value?.[f] || DASH;
    return `${CSV_FIELD_TEXT[f] || f} ${a} → ${b}`;
  }).join(' · ');
}

// CSV 파일 바이트 → 글자(decodeCsvBytes)는 공용 파일로 옮겼다(v3.45 — 물리서버 자산 원장도 같은 판별을 쓴다). 여기서는 다시 내보낸다(기존 import 유지).
export { decodeCsvBytes } from './csvDecode.js';

/** 깨우기 결과(서버 edgePull kind + 'ok' · 'error'). hint 는 못 닿았을 때 무엇을 볼지. */
export const WAKE_TEXT = Object.freeze({
  ok: { label: '바로 닿음', tone: 'ok' },
  timeout: { label: '시간 초과', tone: 'warn', hint: '중앙 → 엣지 직접 연결이 느리거나 막혀 있습니다(중계 엣지 · 방화벽).' },
  unreachable: { label: '못 닿음', tone: 'warn', hint: '중앙 → 엣지 직접 연결이 막혀 있습니다(중계 엣지 · 방화벽) — 수집 서버 URL 을 확인하세요.' },
  'old-version': { label: '옛 판', tone: 'crit', hint: '엣지에 이 기능 경로가 없습니다 — 엣지를 업그레이드하세요.' },
  auth: { label: '토큰 불일치', tone: 'crit', hint: '중앙에 등록한 수집 서버 토큰과 엣지의 COLLECTOR_TOKEN 이 다릅니다.' },
  disabled: { label: '엣지에서 꺼짐', tone: 'warn', hint: '엣지가 이 기능을 끈 상태로 답했습니다.' },
  'not-registered': { label: '수집 서버 미등록', tone: 'crit', hint: '설정 › 엣지 · 원격 › 수집 서버(원격)에 이 이름이 없습니다.' },
  ambiguous: { label: '이름 겹침', tone: 'crit', hint: '같은 표시 이름의 수집 서버가 둘 이상이라 어느 엣지인지 정할 수 없습니다 — 수집 서버(원격)에서 이름을 겹치지 않게 바꾸세요.' },
  'disabled-central': { label: '중앙에서 꺼 둠', tone: 'warn', hint: '중앙의 수집 서버 등록에서 비활성입니다.' },
  'no-url': { label: 'URL 없음', tone: 'crit', hint: '수집 서버 등록에 URL 이 없습니다.' },
  http: { label: 'HTTP 오류', tone: 'warn' },
  'bad-body': { label: '응답 형식 다름', tone: 'warn', hint: '엣지가 아닌 서버에 닿았을 수 있습니다.' },
  'too-large': { label: '응답 상한 초과', tone: 'warn', hint: '엣지 응답이 중앙 수신 상한(EDGE_RESPONSE_MAX_BYTES)을 넘었습니다 — 형식 오류가 아니라 크기 문제입니다.' },   // 다음 작업 ⑤(c)
  error: { label: '오류', tone: 'warn' },
});
export const WAKE_KEYS = Object.freeze(Object.keys(WAKE_TEXT));

/** 깨우기가 닿지 않을 때 시작이 얼마나 늦는지(쉬는 주기) — 값이 없으면 단정하지 않는다. */
export function wakeFallbackText(node) {
  if (!node || node.kind !== 'edge') return '';
  const s = Number(node.idleMs) > 0 ? Math.round(Number(node.idleMs) / 1000) : null;
  if (node.upgrade === 'diag' || s == null) return '깨우기가 닿지 않아도 엣지가 주기적으로 중앙을 조회해 받아 갑니다(옛 판 엣지는 30초).';
  return `깨우기가 닿지 않아도 엣지가 쉬는 동안 ${s}초마다 중앙을 조회해 받아 갑니다 — 시작이 그만큼 늦을 뿐 수집은 됩니다.`;
}

/** 업그레이드 안내(서버 판정 node.upgrade 를 문장으로). */
export function upgradeText(node, { edgeMin, diagMin } = {}) {
  if (node?.upgrade === 'feature') return `이 엣지는 서버 집중 모니터링이 없는 옛 판입니다 — v${edgeMin || '?'} 이상으로 업그레이드해야 이 엣지가 맡은 서버를 수집합니다.`;
  if (node?.upgrade === 'diag') return `연결 진단과 짧은 조회 주기는 v${diagMin || '?'} 이상 엣지에서 나옵니다(지금 v${node.version || '?'}) — 수집은 됩니다.`;
  return '';
}

/** 엣지 진단 한 줄들(값이 없으면 그 칸을 뺀다 — 0 으로 쓰지 않는다). */
export function diagItems(diag, now) {
  if (!diag) return [];
  const out = [];
  const v = (x) => (x == null || !Number.isFinite(Number(x)) ? null : Number(x));
  if (v(diag.rttMs) != null) out.push(['왕복', `${Math.round(v(diag.rttMs))} ms`]);
  if (v(diag.idleMs) != null) out.push(['쉬는 동안 조회', `${Math.round(v(diag.idleMs) / 1000)}초마다`]);
  if (v(diag.collectors) != null) out.push(['수집기', `${v(diag.collectors)}개`]);
  if (v(diag.buffered) != null) out.push(['못 보낸 표본', `${v(diag.buffered)}개`]);
  if (v(diag.dropped) != null && v(diag.dropped) > 0) out.push(['버린 표본', `${v(diag.dropped)}개`]);
  if (v(diag.fails) != null && v(diag.fails) > 0) out.push(['연속 실패', `${v(diag.fails)}번`]);
  if (diag.lastError) out.push(['마지막 오류', `${diag.lastError}${diag.lastErrorAt ? ` (${agoShort(diag.lastErrorAt, now)})` : ''}`]);
  return out;
}

/** 일괄 시험 진행 — 서버 bulkProgress 를 한 줄로. 끝난 지 30분 지난 작업은 보이지 않는다. */
export function bulkLine(p, now) {
  if (!p || !(p.total > 0)) return null;
  if (p.finished && now - p.startedAt > 30 * 60_000) return null;
  const parts = [`성공 ${p.ok}`, `실패 ${p.fail}`];
  if (p.skipped) parts.push(`건너뜀 ${p.skipped}(10초 안에 시험함)`);
  if (p.noAnswer) parts.push(`답 없음 ${p.noAnswer}`);
  const kinds = Object.entries(p.kinds || {}).filter(([k]) => k !== 'ok').sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([k, c]) => `${TEST_TEXT[k] || k} ${c}`);
  return {
    tone: p.finished ? (p.fail || p.noAnswer ? 'warn' : 'ok') : 'run',
    text: `${p.finished ? '일괄 시험 끝' : '일괄 시험 중'} — ${p.done} / ${p.total - p.skipped}대 · ${parts.join(' · ')}${kinds.length ? ` (${kinds.join(', ')})` : ''}`,
  };
}

/** 그 노드가 맡은 서버를 계정별로 묶는다 — 설치 명령은 계정마다 한 벌(같은 공개키). */
export function installGroups(targets, agent) {
  const m = new Map();
  for (const t of targets || []) {
    if (t.demo || String(t.agent || '').toLowerCase() !== String(agent || '').toLowerCase()) continue;
    if (!m.has(t.username)) m.set(t.username, []);
    m.get(t.username).push(t.host);
  }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([user, hosts]) => ({ user, hosts: [...new Set(hosts)] }));
}

/* ── 더할 지표(v3.12.0 ⑬ — 시안 Metrics · 사용자 '기본값대로 모두 구현해줘') ───────────────────────────── */
/** 파일시스템 판정 — 설정 문턱(주의 · 위험 — 다른 사용률과 같은 값). 못 읽음은 null. */
export function fsLevel(pct, settings) {
  const x = n(pct); if (x == null) return null;
  const w = n(settings?.warnPct) ?? 80; const c = n(settings?.critPct) ?? 90;
  return x >= c ? 'crit' : x >= w ? 'warn' : 'ok';
}
/** '가득 찰 때까지' 칸 — 서버 query.fillEstimate 의 결과(추정). */
export function fillText(fill, m) {
  if (!fill) return { text: DASH, tone: 'off' };
  if (fill.state === 'not-record') return { text: DASH, tone: 'off', title: '계속 수집 서버만 추정합니다' };
  if (fill.state === 'short') return { text: DASH, tone: 'off', title: `기록이 ${n(fill.spanH) ?? 0}시간 — 6시간보다 짧아 추정하지 않습니다` };
  if (fill.state !== 'ok') return { text: DASH, tone: 'off', title: '기록 DB 를 읽지 못했습니다' };
  const r = fill.rows?.[m];
  if (!r) return { text: DASH, tone: 'off', title: '이 마운트의 기록이 부족합니다' };
  if (r.trend !== 'up') return { text: r.trend === 'down' ? '줄고 있음' : '늘지 않음', tone: 'off', title: `하루 ${numText(r.perDay, 2)}%p` };
  if (r.days == null) return { text: '1년 넘게', tone: 'off', title: `하루 ${numText(r.perDay, 2)}%p 증가` };
  return { text: `약 ${numText(r.days, r.days < 10 && !Number.isInteger(r.days) ? 1 : 0)}일(추정)`, tone: r.days < 3 ? 'crit' : r.days < 14 ? 'warn' : 'off', title: `지난 ${n(fill.spanH) ?? '?'}시간 추세 — 하루 ${numText(r.perDay, 2)}%p` };
}
/** KB → 사람이 읽는 크기(2진 — df 와 같은 1024 단위). */
export function kbText(kb) { const x = n(kb); return x == null ? DASH : bytesText(x * 1024); }
/** df 결과 머리 — 응답 없음(시한) · 못 읽음 · 마지막 확인. */
export function fsHeadText(fs, now = Date.now()) {
  if (!fs) return '아직 파일시스템을 확인하지 않았습니다(60초마다)';
  if (fs.rc === 137) return 'df 가 시한(3초) 안에 끝나지 않았습니다 — 응답 없음(멈춘 마운트가 있을 수 있습니다)';
  const ago = fs.at ? Math.max(0, Math.round((now - fs.at) / 1000)) : null;
  return `60초마다 · 로컬 파일시스템만${ago != null ? ` · 마지막 확인 ${ago}초 전` : ''}`;
}
/** 서버 상세 새 카드의 칸 — [열쇠, 이름, 단위, 글자로 바꾸기, 아래 줄]. 값 · 최고는 응답 charts.ext[열쇠]. */
const perMin = (v) => (n(v) == null ? null : n(v) * 60);
export const EXT_CARDS = Object.freeze({
  tcp: [
    ['p.rt', '재전송률', '%', (v) => numText(v, 2)],
    ['p.lo', '리슨 큐 넘침', '회/분', (v) => numText(perMin(v), 1)],
    ['p.es', '연결(ESTABLISHED)', '', (v) => numText(v, 0)],
    ['p.tw', 'TIME_WAIT', '', (v) => numText(v, 0)],
  ],
  sched: [
    ['k.cs', '컨텍스트 스위치', '/s', (v) => numText(v, 0)],
    ['k.in', '인터럽트', '/s', (v) => numText(v, 0)],
    ['k.fk', '새 프로세스(fork)', '/s', (v) => numText(v, 1)],
    ['l.run', '실행 대기', '', (v) => numText(v, 0)],
    ['q.D', 'D 상태', '개', (v) => numText(v, 0)],
    ['q.Z', '좀비', '개', (v) => numText(v, 0)],
  ],
  vmp: [
    ['v.si', '스왑 들어옴', '페이지/s', (v) => numText(v, 0)],
    ['v.so', '스왑 나감', '페이지/s', (v) => numText(v, 0)],
    ['v.mf', 'major fault', '/s', (v) => numText(v, 1)],
    ['v.sc', '페이지 회수(스캔)', '/s', (v) => numText(v, 0)],
  ],
});
/** 지금(끝 순간 또는 평균) 값 — 표(table)에서. 열쇠 → 값. */
export function extNow(table, key) {
  const t = table || {};
  const [g, k] = key.split('.');
  if (g === 'p') return t.tcp?.[k] ?? null;
  if (g === 'k') return t.sched?.[k] ?? null;
  if (g === 'v') return t.vmp?.[k] ?? null;
  if (g === 'q') return t.pst?.[k] ?? null;
  if (key === 'l.run') return t.run ?? null;
  return null;
}
/** 페이지 회수 성공 비율(회수 ÷ 스캔) — 표본 사이 시점 차이로 회수가 스캔보다 크게 잡힐 수 있어 100% 로 자른다 · 스캔이 없으면 —. */
export function reclaimText(vmp) {
  const sc = n(vmp?.sc); const sl = n(vmp?.sl);
  if (sc == null || sl == null || sc <= 0) return DASH;
  return pctText(Math.min(100, (100 * sl) / sc), 0);
}
/** 칸의 경고 색 — 재전송률 0.5% 이상 · 리슨 큐 넘침 · D 상태 · 좀비 · 스왑 입출력이 0 이 아니면 주의(시안 결정 — 판정 문턱이 아니라 눈에 띄게만). */
export function extTone(key, v) {
  const x = n(v); if (x == null) return '';
  if (key === 'p.rt') return x >= 0.5 ? 'warn' : '';
  if (['p.lo', 'q.D', 'q.Z', 'v.si', 'v.so'].includes(key)) return x > 0 ? 'warn' : '';
  return '';
}
/** 아래 줄 — 최고값과 그 시각(구간 안) · 실행 대기는 코어 수와. */
export function extSub(key, ext, { cores = null, clock = (t) => String(t) } = {}) {
  const e = ext?.[key];
  const mx = n(e?.max);
  if (key === 'l.run' && n(cores)) return `코어 ${cores}개 · 최고 ${mx == null ? DASH : numText(mx, 0)}${mx != null && e.maxAt ? ` — ${clock(e.maxAt)}` : ''}`;
  if (mx == null) return '이 구간에 값이 없습니다';
  if (mx === 0) return '구간 내내 0';
  const f = EXT_CARDS.tcp.concat(EXT_CARDS.sched, EXT_CARDS.vmp).find((c) => c[0] === key);
  return `최고 ${f ? f[3](mx) : numText(mx)}${e.maxAt ? ` — ${clock(e.maxAt)}` : ''}`;
}
