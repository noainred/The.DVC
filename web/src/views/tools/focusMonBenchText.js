/**
 * focusMonBenchText.js — ‘디스크 속도 측정’ 탭의 글 · 판정(순수 함수 — 시안 docs/design/focus-mon/disk-bench).
 *  · 값 판정(끝까지 쟀나 · 같은 모델 대비 · 준비 상태)은 서버 응답 그대로다 — 여기서는 글로만 옮긴다.
 *  · 못 잰 값은 ‘—’ 이고 단위를 붙이지 않는다(0 이 아니다) · 한도 숫자는 응답 limits 에서.
 */
import { numOrNull } from '../../numOrNull.js';

export const DASH = '—';
const n = numOrNull;
const comma = (v) => Math.round(v).toLocaleString('en-US');
export const mbps = (v) => { const x = n(v); return x == null ? DASH : `${comma(x / 1e6)} MB/s`; };
export const iops = (v, unit = true) => { const x = n(v); return x == null ? DASH : `${comma(x)}${unit ? ' IOPS' : ''}`; };
const ms1 = (ns) => { const x = ns / 1e6; return x < 1 ? x.toFixed(2) : x.toFixed(1); };
export const latText = (mean, p99) => { const a = n(mean); const b = n(p99); return a == null && b == null ? DASH : `${a == null ? DASH : ms1(a)} · ${b == null ? DASH : ms1(b)} ms`; };
export function sizeText(b) {
  const x = n(b); if (x == null || x < 0) return DASH;
  if (x >= 1e12) return `${(x / 1e12).toFixed(1)} TB`;
  return x >= 1e9 ? `${Math.round(x / 1e9)} GB` : `${Math.round(x / 1e6)} MB`;
}
const p2 = (v) => String(v).padStart(2, '0');
export const atText = (at) => { const x = n(at); if (x == null) return DASH; const d = new Date(x); return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const dayText = (at) => atText(at).slice(0, 5);
export function spanText(ms) { const x = n(ms); if (x == null || x < 0) return DASH; const s = Math.round(x / 1000); return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${p2(s % 60)}초`; }
export const toolText = (tool, ver) => (tool === 'fio' ? `fio${ver ? ` ${ver}` : ''}` : tool === 'self' ? '자체 프로그램' : DASH);
export const nodeShort = (agent) => (agent ? `엣지 ${agent}` : '중앙');

export const PROFILES = Object.freeze([
  { key: 'quick', label: '빠르게' },
  { key: 'read', label: '표준(읽기)' },
  { key: 'write', label: '쓰기 포함' },
]);
export const profileNote = (k, L) => (k === 'quick' ? `순차 읽기만 · 디스크마다 ${L.est.quick}초` : k === 'read' ? `순차 · 랜덤 읽기 · 디스크마다 약 ${L.est.read}초` : '표준 + 허용 자리에 파일 쓰기');
export const PROFILE_RUN_TEXT = Object.freeze({ quick: '순차 읽기만', read: '읽기만', write: '읽기 + 쓰기' });
export const ITEM_TEXT = Object.freeze({ rseq: '순차 읽기', rr1: '랜덤 읽기', rr32: '랜덤 읽기', wseq: '순차 쓰기', wr1: '랜덤 쓰기' });
export const SKIP_TEXT = Object.freeze({ san: 'SAN LUN', conf: '서버 설정에서 뺌', small: '1 GB 미만' });
/** 준비 안 됨 — 서버 readyState 의 state 와 1:1(시험 대조). */
export const READY_BAD = Object.freeze({
  'bad-output': '확인 출력 이상', notlinux: '리눅스 아님', nosudo: 'sudo 규칙 없음', version: '판본 다름', owner: '설치 파일 소유 · 권한', conf: '서버 설정 권한', confread: '서버 설정을 읽지 못함', skip: '뺄 디스크 이름 이상', notool: '도구 없음',
});
/** 부하를 걸기 전에 끝난 까닭 · 끝까지 못 잰 까닭(서버 OUTCOMES · KINDS 와 1:1 — 시험 대조). */
export const OUTCOME_TEXT = Object.freeze({
  done: '측정함', errors: '일부 항목 못 잼', stopped: '중단함', timeout: '시한 초과', cut: '접속이 끊김', busy: '디스크가 바쁨', conf: '서버 설정 권한', tmp: '임시 폴더를 만들지 못함', notool: '도구 없음', nodisk: '잴 디스크 없음',
  nobusy: '바쁨을 읽지 못함', stuck: '디스크가 응답하지 않음', left: '임시 파일을 지우지 못함', running: '이미 측정 중', nolock: '잠금을 만들지 못함', args: '실행 인자 거절', nonce: '난수를 읽지 못함', 'sudo-denied': 'sudo 규칙 없음', 'sudo-tty': 'sudo 가 터미널을 요구함', 'no-start': '실행 파일이 시작되지 않음',
  'not-ready': '준비 안 됨', 'no-key': 'SSH 키 없음', 'auth-stopped': '키 로그인 거부(정지됨)', auth: '키 로그인 거부', hostkey: '호스트키 승인 필요', unreachable: '접속 안 됨', 'too-big': '결과가 너무 큼', 'queue-full': '줄이 가득 참', lost: '결과를 받지 못함', db: '결과를 저장하지 못함', 'dup-job': '이미 작업이 있음', recent: '서버가 막음(얼마 전에 쟀음)', skip: '뺄 디스크 이름 이상', 'too-soon': '얼마 전에 쟀음',
});
const HINT = Object.freeze({ nosudo: '아래 ‘대상 서버 준비’ 참고', version: '설치 묶음을 다시 설치해야 합니다', notool: 'fio · python3 둘 중 하나를 설치하세요', notlinux: '지원하지 않습니다', skip: '서버 설정의 skip_devices 를 고치세요', confread: '서버 설정 파일을 수집 계정이 읽게 하세요(0644)', auth: '대상 · 키 탭의 ‘다시 연결’', 'auth-stopped': '대상 · 키 탭의 ‘다시 연결’', hostkey: '설정 › 장비 신뢰에서 승인' });
const CONN_BAD = ['auth', 'auth-stopped', 'hostkey', 'no-key', 'unreachable'];

const itemsText = (its) => [...new Set(its.map((i) => ITEM_TEXT[i] || i))].join(' · ');
const KIND = { rseq: 'rs', rr1: 'rr', rr32: 'rr', wseq: 'w', wr1: 'w' };
/** 진행값 → 단계 표 줄 + 지금 몇 번째 · 끝난 비율. 끝난 · 기다리는 디스크는 한 줄, 재는 디스크만 종류(순차 읽기 · 랜덤 읽기 · 쓰기)로 나눈다 — 같은 종류의 QD1 · QD32 를 가르면 총수가 재는 동안 늘었다 줄었다 한다. */
export function stepRows(prog) {
  const out = []; let all = 0; let fin = 0;
  const done = new Set(prog?.done || []); const open = (dev, i) => !done.has(`${dev} ${i}`);
  // 단계와 단계 사이에는 도는 것이 없다 — 다음 항목을 재는 중으로 본다(총수가 흔들리지 않게)
  const next = (prog?.plan || []).flatMap((q) => q.items.map((i) => ({ dev: q.dev, item: i }))).find((x) => open(x.dev, x.item)); const at = prog?.cur && open(prog.cur.dev, prog.cur.item) ? prog.cur : next;
  for (const q of prog?.plan || []) {
    const v = (prog.vals || []).find((x) => x.dev === q.dev) || {};
    const cur = at?.dev === q.dev ? KIND[at.item] : null; const isDone = (i) => !open(q.dev, i);
    all += q.items.length; fin += q.items.filter(isDone).length;
    const val = (i) => (i === 'rseq' ? mbps(v.seq) : i === 'rr1' ? iops(v.q1) : i === 'rr32' ? iops(v.q32) : i === 'wseq' ? mbps(v.wseq) : iops(v.wr1));
    const groups = cur ? [...new Set(q.items.map((i) => KIND[i]))].map((k) => q.items.filter((i) => KIND[i] === k)) : [q.items];
    for (const g of groups) {
      const state = cur && KIND[g[0]] === cur ? 'cur' : g.every(isDone) ? 'done' : 'wait';
      out.push({ dev: q.dev, items: itemsText(g), state, value: (state === 'done' && g.map(val).filter((x) => x !== DASH).join(' · ')) || DASH });
    }
  }
  const ci = out.findIndex((x) => x.state === 'cur');
  return { rows: out, now: ci >= 0 ? ci + 1 : out.filter((x) => x.state === 'done').length, total: out.length, pct: all ? Math.round((fin * 100) / all) : 0, curText: ci >= 0 ? `${out[ci].dev} ${out[ci].items}` : '' };
}
export const STEP_STATE = Object.freeze({ done: { tone: 'ok', label: '끝남' }, cur: { tone: 'live', label: '재는 중' }, wait: { tone: 'off', label: '기다림' } });

/** 중단 · 시한 뒤 서버에 다시 접속해 본 것 → 글. 확인하지 못했으면 지웠다고 하지 않는다. */
export function afterText(t) {
  const a = t?.after;
  if (a?.running === true || (t?.alive && a?.running !== false)) return `측정 프로그램이 아직 ${t?.alive ? '끝나지 않고 남아 있습니다(디스크가 응답하지 않음)' : '도는 중입니다'} — ‘준비 상태 다시 확인’ 으로 다시 보세요`;
  if (a && n(a.left) > 0) return `임시 파일 ${sizeText(a.left)} 남음`;
  if (a?.dirty) return '임시 파일 남음(크기 모름)';
  if (t?.clean === false && n(a?.left) !== 0) return '임시 파일을 지우지 못함';
  const end = a?.running === false || t?.clean != null;   // 실행 파일이 정리까지 말했거나 다시 접속해 봤을 때만 끝났다고 한다
  return `${end ? '프로그램 끝남' : '프로그램이 끝났는지 확인하지 못함'} · ${t?.clean === true || n(a?.left) === 0 ? '임시 파일 없음' : '임시 파일을 확인하지 못함'}`;
}
const isRun = (m) => PROFILES.some((p) => p.key === m);
/** 표의 ‘준비 · 상태’ 칸. can = 측정을 누를 수 있나(누른 뒤 서버가 다시 판정한다). */
export function rowStatus(r, limits, now = Date.now()) {
  const j = r?.job;
  if (j) {
    if (j.stopping) return { tone: 'live', label: '중단하는 중', sub: '프로그램을 끝내고 임시 파일을 확인합니다', can: false, job: true };
    if (j.state !== 'running') return { tone: 'off', label: '차례를 기다림', sub: j.position ? `${j.position}번째` : j.node ? `엣지 ${j.node} ${j.delivered ? '가 받음' : '가 받아 가기를 기다림'}` : '', can: false, job: true };
    if (isRun(j.mode) && j.runAt) { const s = stepRows(j.prog); return { tone: 'live', label: s.total ? `측정 중 · ${s.now}/${s.total} 단계` : '측정 중', sub: [s.curText, `${spanText(now - j.runAt)} 지남`].filter(Boolean).join(' · '), can: false, job: true, measuring: true }; }
    return { tone: 'live', label: j.mode === 'install' ? '설치 중' : j.mode === 'clean' ? '임시 파일 지우는 중' : '준비 확인 중', sub: j.phase || '', can: false, job: true };
  }
  const e = r?.lastError; const rd = r?.ready;
  if (e && CONN_BAD.includes(e.kind)) return { tone: 'bad', label: OUTCOME_TEXT[e.kind], sub: HINT[e.kind] || e.error || '', title: e.error || '', can: !['auth', 'auth-stopped', 'no-key'].includes(e.kind) };
  if (rd && rd.state !== 'ready') return { tone: rd.state === 'notlinux' ? 'off' : 'bad', label: rd.state === 'notlinux' ? '리눅스 아님' : `준비 안 됨 · ${READY_BAD[rd.state] || rd.state}`, sub: HINT[rd.state] || rd.reason || '', title: rd.reason || '', can: false };
  if (rd?.info?.left > 0 || rd?.info?.dirty) {
    const bad = r.lastClean && !r.lastClean.ok ? `${atText(r.lastClean.at)} 지우기 실패(${OUTCOME_TEXT[r.lastClean.outcome] || r.lastClean.outcome}) · ` : '';
    return { tone: 'bad', label: '임시 파일이 남음', sub: `${bad}${rd.info.left > 0 ? sizeText(rd.info.left) : '크기 모름'} — 다음 측정이 먼저 지웁니다`, can: true, left: true };
  }
  const t = r?.lastTry; const f = r?.final;
  if (t?.unsaved && (!f || t.at > f.ended)) return { tone: 'warn', label: OUTCOME_TEXT.db, sub: `${atText(t.at)} · 측정은 끝났지만 결과를 쓰지 못했습니다`, can: true };
  if (e && ['lost', 'db', 'too-big', 'queue-full', 'dup-job', 'timeout'].includes(e.kind) && (!f || e.at > f.ended) && !(t && t.at >= e.at)) return { tone: 'warn', label: OUTCOME_TEXT[e.kind], sub: e.error || '', title: e.error || '', can: true };
  if (t && !['done', 'errors'].includes(t.outcome) && (!f || t.at > f.ended)) {
    if (t.outcome === 'busy') return { tone: 'warn', label: '시작하지 않음 · 디스크가 바쁨', sub: `${atText(t.at)} · 바쁨 ${n(t.busy) == null ? DASH : `${n(t.busy)}%`} (기준 ${limits?.busyPct ?? DASH}%)`, can: true };
    const what = t.outcome === 'too-soon' ? `${limits?.runGapMin ?? DASH}분 안에 쟀음` : OUTCOME_TEXT[t.outcome] || t.outcome;
    const cut = t.loaded && ['stopped', 'timeout', 'cut', 'stuck'].includes(t.outcome);
    return { tone: 'warn', label: t.loaded || t.outcome === 'stopped' ? what : `시작하지 않음 · ${what}`, sub: `${atText(t.at)}${t.loaded ? ' · 일부만(요약에 넣지 않음)' : ''}${cut ? ` · ${afterText(t)}` : ''}`, can: true };
  }
  if (f) {
    if (f.failed || f.outcome === 'errors') return { tone: 'warn', label: OUTCOME_TEXT.errors, sub: `${PROFILE_RUN_TEXT[f.profile]} · ${f.failed ? `못 잰 항목 ${f.failed}` : '임시 파일 확인 필요'}`, can: true };
    const count = `${f.best?.disks ?? DASH}개 모두 잼`;
    const sub = f.profile === 'write' && n(f.best?.wseq) != null ? `읽기 · 쓰기 · ${count}` : `${f.profile === 'quick' ? '순차 읽기만' : '읽기만'} · ${f.tool === 'self' ? 'fio 없음' : count}`;
    return r.slow?.length ? { tone: 'warn', label: `같은 모델보다 느림 ${r.slow.length}`, sub, can: true } : { tone: 'ok', label: '측정함', sub, title: n(f.best?.wdisks) > 0 && f.best.wdisks < f.best.disks ? `쓰기는 허용 자리가 있는 디스크 ${f.best.wdisks}개만 쟀습니다` : '', can: true };
  }
  return { tone: 'off', label: '측정한 적 없음', sub: rd ? '준비됨' : '준비 상태를 아직 확인하지 않음', can: true };
}

/** 요약 네 칸. */
export function kpis(rows) {
  const f = rows.filter((r) => r.final); const slow = rows.flatMap((r) => (r.slow || []).map((s) => ({ ...s, name: r.name })));
  const conn = (r) => (r.lastError && CONN_BAD.includes(r.lastError.kind) ? OUTCOME_TEXT[r.lastError.kind] : '');   // 접속이 안 되는 서버를 ‘준비됨’ 으로 세지 않는다
  const bad = rows.filter((r) => conn(r) || (r.ready && r.ready.state !== 'ready')); const by = {};
  for (const r of bad) { const k = conn(r) || READY_BAD[r.ready.state] || r.ready.state; by[k] = (by[k] || 0) + 1; }
  const run = rows.filter((r) => r.job?.state === 'running' && isRun(r.job.mode)); const wait = rows.filter((r) => r.job && r.job.state !== 'running').length;
  return { total: rows.length, done: f.length, disks: f.reduce((a, r) => a + (r.final.best?.disks || 0), 0), oldest: f.length ? Math.min(...f.map((r) => r.final.at)) : null,
    slow, bad: bad.length, badText: Object.entries(by).map(([k, v]) => `${k} ${v}`).join(' · '), unknown: rows.filter((r) => !r.ready && !conn(r)).length, running: run.length, runNames: run.map((r) => r.name), wait };
}

/** 작업 목록 응답(J)과 전체 응답(d)이 어긋났나 — 전체에는 진행 중인데 더 새 목록에 없으면 끝난 것이다(다시 읽는다). 다시 읽기가 실패해도 다음 목록에서 또 걸린다. */
export const jobsStale = (d, J, seen = null) => { if (!d || !J?.jobs || J.now < d.now) return false; const ids = new Set(J.jobs.map((j) => j.id)); return d.rows.some((r) => r.job && !ids.has(r.id)) || !!seen?.some((x) => !ids.has(x)); };
/** 고를 수 있나(시안: 준비 안 됨 · 측정 중인 서버의 고르기 칸은 잠근다). */
export const canPick = (r, s) => !s.job && s.can;

/** 준비 확인이 확인 창을 열기에 너무 오래됐나. */
export const needsCheck = (r, limits, now = Date.now()) => !r.job && (!r.ready || now - r.ready.at > (limits?.checkGapSec ?? 60) * 1000);

/**
 * 실행 확인 — 서버에서 확인한 것 → 줄 목록 · 실제로 시작할 서버 · 예상 시간(초).
 * @returns {{items:Array<{tone,label,text}>, todo:string[], est:number|null, nodes:number}}
 */
export function runChecks(rows, mode, limits, now = Date.now()) {
  const items = []; const one = rows.length === 1; const todo = []; const est = {};
  const okBusy = []; const hot = []; const noBusy = []; const ver = [];
  const add = (tone, label, text) => items.push({ tone, label, text });
  for (const r of rows) {
    const s = r.ready; const e = r.lastError;
    if (r.job) { add('off', '건너뜀', `${r.name} 은 이미 작업이 진행 중입니다`); continue; }
    if (e && CONN_BAD.includes(e.kind)) { add('bad', '시작 안 함', `${r.name} — ${OUTCOME_TEXT[e.kind]}`); continue; }
    if (!s) { add('off', '모름', `${r.name} 의 준비 상태를 아직 확인하지 못했습니다`); continue; }
    if (s.state !== 'ready') { add('bad', '시작 안 함', `${r.name} — 준비 안 됨 · ${READY_BAD[s.state] || s.state}`); continue; }
    if (r.nextAt && r.nextAt > now) { add('warn', '시작 안 함', `${r.name} — ${limits.runGapMin}분 안에 쟀음(${Math.ceil((r.nextAt - now) / 60_000)}분 뒤에 다시 잴 수 있습니다)`); continue; }
    if (e && e.at > s.at) { add('bad', '시작 안 함', `${r.name} — 준비 상태를 다시 확인하지 못했습니다(${OUTCOME_TEXT[e.kind] || e.kind}) · 예전 값으로 시작하지 않습니다`); continue; }
    if (s.info?.running) { add('warn', '시작 안 함', `${r.name} — 서버에서 측정 프로그램이 아직 도는 중입니다`); continue; }
    if (s.info && s.info.running == null) add('off', '모름', `${r.name} — 측정 프로그램이 이미 도는지 확인하지 못했습니다(도는 중이면 서버가 시작을 거절합니다)`);
    ver.push(r); const b = now - s.at > (limits.checkGapSec ?? 60) * 3000 ? null : n(s.info?.busy);   // 오래된 바쁨을 ‘지금’ 이라고 하지 않는다
    if (b == null) noBusy.push(r); else if (b >= limits.busyPct) { hot.push(r); continue; } else okBusy.push(r);
    todo.push(r);
  }
  const busyOf = (list) => list.map((r) => (one ? `${r.ready.info.busy}%` : `${r.name} ${r.ready.info.busy}%`)).join(' · ');
  const head = [];
  if (okBusy.length) head.push({ tone: 'ok', label: '통과', text: `디스크가 한가합니다 — 지금 바쁨 ${busyOf(okBusy)} (기준 ${limits.busyPct}% 미만)` });
  if (hot.length) head.push({ tone: 'warn', label: '시작 안 함', text: `디스크가 바쁩니다 — 지금 바쁨 ${busyOf(hot)} (기준 ${limits.busyPct}% 미만)` });
  if (noBusy.length) head.push({ tone: 'off', label: '모름', text: `바쁨을 읽지 못했습니다 — ${noBusy.map((r) => r.name).join(' · ')} (시작 직전에 다시 봅니다)` });
  if (ver.length) head.push({ tone: 'ok', label: '통과', text: `설치된 실행 파일 · 프로그램의 판본이 포탈 판본과 같습니다${ver.length < rows.length && !one ? ` — ${ver.map((r) => r.name).join(' · ')}` : ''}` });
  if (todo.length) {
    const meas = (r) => (r.ready.info?.disks || []).filter((d) => !d.skip); const san = todo.flatMap((r) => (r.ready.info?.disks || []).filter((d) => d.skip === 'san'));
    const list = one ? `잴 디스크 ${meas(todo[0]).length}개 — ${meas(todo[0]).map((d) => d.dev).join(' · ')}` : `잴 디스크: ${todo.map((r) => `${r.name} ${meas(r).length}개`).join(' · ')}`;
    const cut = todo.reduce((a, r) => a + (r.ready.info?.cut || 0), 0); if (cut) head.push({ tone: 'off', label: '건너뜀', text: `디스크가 많아 ${cut}개는 목록에서 뺐습니다(재지 않는 SAN LUN · 뺀 디스크부터)` });
    head.push({ tone: 'ok', label: '통과', text: `${list}${san.length ? ` (SAN LUN ${one ? `${san.map((d) => d.dev).join(' · ')} ` : `${san.length}개`}는 뺐습니다)` : ''}` });
  }
  let writes = 0;
  for (const r of todo) {
    const W = r.ready.info?.wdirs || []; const ok = mode === 'write' ? W.filter((w) => w.state === 'ok') : []; const dim = mode === 'write' ? W.filter((w) => w.state === 'noread') : [];
    const nd = (r.ready.info?.disks || []).filter((d) => !d.skip).length; writes += ok.length + dim.length;
    const key = r.agent || ''; const sec = 15 + nd * (mode === 'quick' ? limits.est.quick : limits.est.read) + (new Set(ok.map((w) => w.disk)).size + dim.length) * limits.est.write; est[key] = (est[key] || 0) + sec;
    if (sec > limits.runLimitSec) head.push({ tone: 'warn', label: '시한 넘음', text: `${r.name} 은 디스크가 ${nd}개라 예상 시간(${estText(sec)})이 한 번에 재는 시간 상한(${estText(limits.runLimitSec)})을 넘습니다 — 뒤쪽 디스크를 재지 못하고 ‘일부만’ 으로 남습니다. ‘빠르게’ 로 재거나 서버 설정 skip_devices 로 나눠 재세요` });
    if (mode !== 'write') continue;
    const at = one ? '' : `${r.name} `;
    if (ok.length) head.push({ tone: 'ok', label: '통과', text: `쓰기 자리${one ? '' : ':'} ${at}${ok.map((w) => `‘${w.dir}’ 여유 ${sizeText(w.avail)}`).join(' · ')}${one ? ' — ' : ' ('}파일 ${r.ready.info.wsizeGb ?? DASH} GB 를 쓰고 지웁니다${one ? '' : ')'}` });
    const low = W.filter((w) => w.state === 'space');
    if (low.length) head.push({ tone: 'warn', label: '건너뜀', text: `${at}쓰기 자리 ${low.map((w) => `‘${w.dir}’`).join(' · ')} 는 여유 공간이 모자라 쓰지 않습니다(읽기는 잽니다)` });
    if (dim.length) head.push({ tone: 'warn', label: '모름', text: `${at}쓰기 자리 ${dim.map((w) => `‘${w.dir}’`).join(' · ')} 는 수집 계정이 볼 수 없습니다 — 서버가 root 로 다시 판정해 조건이 맞으면 씁니다` });
    const odd = W.filter((w) => !['ok', 'space', 'dup', 'noread'].includes(w.state));
    if (odd.length) head.push({ tone: 'warn', label: '건너뜀', text: `${at}쓰기 자리 ${odd.map((w) => `‘${w.dir}’(${WDIR_TEXT[w.state] || w.state})`).join(' · ')} 는 쓸 수 없습니다` });
    if (!W.length) head.push({ tone: 'off', label: '건너뜀', text: `${r.name} 은 서버 설정에 쓰기 허용 자리가 없어 읽기만 잽니다` });
    else if (one && !dim.length) { const no = (r.ready.info?.disks || []).filter((d) => !d.skip && !W.some((w) => w.disk === d.dev)); if (no.length) head.push({ tone: 'off', label: '건너뜀', text: `${no.map((d) => `${d.dev}${d.os ? '(OS 디스크)' : ''}`).join(' · ')}${no.at(-1).os ? '' : ' '}는 서버 설정에 쓰기 허용 자리가 없어 읽기만 잽니다` }); }
  }
  const times = Object.values(est);
  return { items: [...head, ...items], todo: todo.map((r) => r.id), est: times.length ? Math.max(...times) : null, nodes: times.length, writes };
}
export const WDIR_TEXT = Object.freeze({ path: '경로 이름을 쓸 수 없음', none: '폴더 없음', noread: '수집 계정이 볼 수 없음', owner: 'root 소유가 아님', folder: '전용 폴더 이상', nodev: '로컬 디스크가 아님', multi: '디스크 여러 개에 걸침', thin: 'LVM 씬 풀 · 스냅샷', space: '여유 공간 부족', notmeasured: '재지 않는 디스크', dup: '같은 디스크의 두 번째 자리' });
export const estText = (s) => (n(s) == null ? DASH : `약 ${Math.max(1, Math.round(s / 60))}분`);

export function peerText(p, limits) {
  if (!p) return { text: DASH, pct: null, low: false };
  if (p.pct == null) return p.why === 'few' ? { text: '표본 적음', pct: null, low: false, title: `디스크 모델 · 구성 · 측정 도구가 같은 디스크가 ${limits.peerMin}개 이상일 때만 견줍니다` } : { text: DASH, pct: null, low: false, title: p.why === 'unknown' ? '모델이나 구성을 몰라 견주지 않습니다' : '' };
  return { text: p.low ? `${p.pct}% · 느림` : `${p.pct}% · ${p.n}개 중`, pct: p.pct, low: !!p.low };
}
export const confText = (d) => (d.skip ? '재지 않음' : d.conf || '구성 모름');
export const modelText = (d) => (d.skip === 'san' ? `(SAN LUN${d.tran ? ` · ${String(d.tran).toUpperCase()}` : ''})` : d.model || '모델 모름');
/** 결과 표 아래 설명 — 응답 값에서만 만든다. prev = 같은 서버의 바로 앞 회차. */
export function resultNotes(run, prev, limits) {
  if (!run) return []; const out = []; const D = run.disks || []; const names = (l) => l.map((d) => d.dev).join(' · ');
  if (!run.final) out.push(`끝까지 재지 못한 회차입니다(${OUTCOME_TEXT[run.outcome] || run.outcome}) — 값은 참고이고 서버 요약 · 같은 모델 대비에는 넣지 않습니다.`);
  const err = D.filter((d) => d.err); if (err.length) out.push(`${err.map((d) => `${d.dev} ${[...new Set(d.err.items.map((i) => ITEM_TEXT[i]))].join(' · ')}`).join(', ')} 은 재지 못했습니다 — ${err[0].err.text}`);
  const san = D.filter((d) => d.skip === 'san'); if (san.length) out.push(`${names(san)} 는 SAN LUN 이라 재지 않았습니다.`);
  const cf = D.filter((d) => d.skip === 'conf'); if (cf.length) out.push(`${names(cf)} 는 서버 설정(skip_devices)에서 빼 재지 않았습니다.`);
  const sm = D.filter((d) => d.skip === 'small'); if (sm.length) out.push(`${names(sm)} 는 1 GB 미만이라 재지 않았습니다.`);
  if (run.cutDisks > 0) out.push(`디스크가 많아 ${run.cutDisks}개는 목록에서 뺐습니다(잴 디스크를 먼저 싣고, 재지 않는 SAN LUN · 뺀 디스크부터 뺍니다).`);
  const nd = D.filter((d) => d.wstate === 'nodir'); if (nd.length) out.push(`${names(nd)} 는 서버 설정에 쓰기 허용 자리가 없어 쓰기를 재지 않았습니다.`);
  const ws = D.filter((d) => d.wstate && !['ok', 'nodir', 'dup'].includes(d.wstate)); if (ws.length) out.push(`${ws.map((d) => `${d.dev}(${WDIR_TEXT[d.wstate] || d.wstate})`).join(' · ')} 는 쓰기를 재지 않았습니다.`);
  if (run.badDirs?.length) out.push(`쓰기 자리 ${run.badDirs.map((x) => `‘${x.dir}’(${WDIR_TEXT[x.state] || x.state})`).join(' · ')} 에는 쓰지 않았습니다.`);
  const vd = D.filter((d) => d.vd && n(d.wr1) != null); if (vd.length) out.push(`${names(vd)} 의 랜덤 쓰기는 RAID 컨트롤러 캐시가 받은 값이라 디스크 자체의 속도보다 높게 나옵니다.`);
  const vs = D.filter((d) => d.vd && n(d.wseq) != null); if (vs.length) out.push(`${names(vs)} 의 순차 쓰기도 컨트롤러 캐시가 받아 높게 나왔을 수 있습니다.`);
  if (run.tool === 'self') out.push('fio 가 없어 자체 프로그램으로 쟀습니다 — 동시 요청 32개(QD32) 값은 재지 못합니다. 같은 모델 대비는 자체 프로그램으로 잰 디스크끼리만 견'
    + (run.final && !D.some((d) => d.peer?.pct != null) && D.some((d) => d.peer?.why === 'few') ? `주는데 ${limits.peerMin}개가 안 돼 표시하지 않습니다.` : '줍니다.'));
  for (const d of D.filter((x) => x.peer?.low)) {
    const old = prev?.final && prev.tool === run.tool && prev.sameHost !== false && run.sameHost !== false ? (prev.disks || []).find((x) => x.dev === d.dev && x.model === d.model) : null; const o = n(old?.seq);
    out.push(`${d.dev} 의 순차 읽기가 같은 모델 중앙값(${mbps(d.peer.median)})의 ${d.peer.pct}% 입니다. 까닭은 이 측정만으로 알 수 없습니다 — ${o == null ? '' : `지난 회차(${dayText(prev.at)} · ${mbps(o)})${d.seq < o * 0.9 ? '와 견주어 내려갔으므로 ' : d.seq > o * 1.1 ? '보다는 올랐습니다. ' : '와 비슷합니다. '}`}디스크 점검 · iDRAC 기록을 함께 보세요.`);
  }
  if (!run.final && ['stopped', 'timeout', 'cut', 'stuck'].includes(run.outcome)) out.push(`멈춘 뒤 확인: ${afterText(run)}.`);
  if (run.clean === false) out.push('끝난 뒤 임시 파일을 지우지 못했습니다 — 서버 표의 ‘지우기’ 를 누르세요.');
  if (!D.some((d) => d.peer?.pct != null) && run.final && run.tool !== 'self' && D.some((d) => d.peer?.why === 'few')) out.push(`같은 모델 대비는 견줄 디스크가 ${limits.peerMin}개가 안 돼 표시하지 않습니다.`);
  return out;
}
/** 결과 머리의 회차 설명. */
export const runMeta = (r) => [atText(r.at), spanText(r.ended - r.at), PROFILE_RUN_TEXT[r.profile] + (r.tool === 'self' ? ' · fio 없음' : ''), n(r.busy) == null ? '' : `측정 전 바쁨 ${r.busy}%`, r.node ? `엣지 ${r.node} 가 실행` : ''].filter(Boolean).join(' · ');

/** ‘시작하지 않거나 끝까지 못 잰 경우’ 표(시안 States) — 숫자는 응답에서. */
export const caseRows = (L) => [
  ['warn', '시작하지 않음 · 디스크가 바쁨', '시작 직전 2초 표본의 바쁨이 기준 이상', '재지 않습니다. 한가한 시간에 다시 누릅니다. 자동으로 다시 시도하지 않습니다.'],
  ['warn', '시작하지 않음 · 여유 공간 부족', `쓰기 자리의 여유가 쓰고 난 뒤 ${L.keepFreePct}% · ${L.keepFreeGb} GB 아래`, '그 자리의 쓰기만 건너뛰고 읽기는 잽니다.'],
  ['warn', `시작하지 않음 · ${L.runGapMin}분 안에 쟀음`, '같은 서버를 연달아 누름', '남은 시간을 보여 줍니다.'],
  ['bad', '준비 안 됨 · sudo 규칙 없음', '설치하지 않았거나 수집 계정이 다름', '‘대상 서버 준비’ 의 설치 묶음을 root 로 설치합니다.'],
  ['bad', '준비 안 됨 · 판본 다름', '서버의 실행 파일 · 프로그램 sha256 이 포탈 판본과 다름', '무엇이 실행될지 알 수 없어 실행하지 않습니다. 다시 설치합니다.'],
  ['bad', '준비 안 됨 · 도구 없음', 'fio 도 python3 도 없음', '둘 중 하나를 설치합니다(포탈이 꾸러미를 설치하지 않습니다).'],
  ['bad', '키 로그인 거부', '수집 계정 키가 거부됨', '자동으로 다시 시도하지 않습니다(계정 잠금 방지). 대상 · 키 탭의 ‘다시 연결’.'],
  ['warn', '중단함', '사람이 ‘중단’ 을 누름', '프로그램을 끝내고 임시 파일을 지웠는지 확인해 표시합니다. 결과는 ‘일부만’.'],
  ['warn', '시한 초과', '서버당 시한 안에 끝나지 않음', '강제로 끝냅니다. 결과는 ‘일부만’ · 요약에 넣지 않습니다.'],
  ['bad', '임시 파일이 남음', '끝난 뒤 전용 폴더에 파일이 남아 있음(강제 종료 · 서버 재부팅)', '다음 실행이 먼저 지웁니다. 화면에 남은 크기를 보여 주고 ‘지우기’ 단추를 둡니다.'],
  ['off', '재지 않음 · SAN LUN', '전송 종류가 FC · iSCSI 인 디스크', '기본으로 뺍니다. 어레이 성능은 SAN 스토리지 화면에서 봅니다.'],
  ['off', '리눅스 아님', '대상이 리눅스가 아님', '지원하지 않습니다.'],
];
export const CONF_SAMPLE = `# /etc/dvc/disk-bench.conf
write_dirs = /data /nvme     # 비우면 쓰기 측정 안 함
skip_devices = sdc           # 재지 않을 디스크
write_size_gb = 4            # 임시 파일 크기(상한 16)`;
export const filesText = (p) => { const f = [[p.wrapper, '감싸는 실행 파일(root · 0755)'], [p.program, '자체 프로그램(root · 0644)'], [p.conf, '서버 설정(root · 0644)'], [p.sudoers, '아래 세 줄만 허용']]; const w = Math.max(...f.map((x) => x[0].length)) + 2;
  return `${f.map(([a, b]) => a.padEnd(w) + b).join('\n')}\n\n${(p.sudoersLines || []).join('\n')}`; };
