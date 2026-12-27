/**
 * apikeys/writeText.js — 연동 키 ‘쓰기 동작’ · ‘승인 대기’ · ‘쓰기 기록’ 의 셈과 문구(순수 — 시안 docs/design/public-api-write/ ②③④).
 * 판정(무엇이 허용되는가 · 늘리는 저장인가 · 사전 점검)은 서버가 한다 — 여기는 서버 값을 글로 옮기기만 한다.
 */
import { changeFailText } from '../changeResult.js';
import { numOrNull } from '../../numOrNull.js';
import { dayStamp } from '../../dayStamp.js';

const HOUR = 3_600_000;

export const WRITE_OFF_NOTE = '꺼져 있습니다 — 이 키는 조회 전용이고, 쓰기 경로(/api/v1/actions/…)는 전부 403 action-denied 입니다. 지금 발급된 키는 모두 이 상태입니다.';
export const modeText = (mode) => (mode === 'approval' ? '승인 뒤' : '바로');

/** 만료일 입력의 기본 · 최대 — 오늘 + 최대 일수(로컬 날짜). 서버 상한(writeLimits)을 그대로 쓴다. */
export const maxExpiryDay = (maxDays, now = Date.now()) => { const d = new Date(now); d.setDate(d.getDate() + maxDays); return dayStamp(d); };
/** 쓰기를 켤 때의 만료일 — 비었거나 상한을 넘으면 상한으로(화면에 보이는 값이 바뀐다), 아니면 그대로. */
export const expiryForWrite = (day, maxDays, now = Date.now()) => { const max = maxExpiryDay(maxDays, now); return !day || day > max ? max : day; };

/** 쓰기 범위 후보 — 조회 범위가 전체면 등록된 vCenter 전부, 아니면 고른 것만. 이미 골라 둔 것 중 후보에 없는 것(삭제 · 조회에서 뺌)도 보여야 뺄 수 있다. */
export function writeScopeRows(form, vcenters) {
  const name = new Map((vcenters || []).map((v) => [String(v.id), v.name || v.id]));
  const base = form.vcenters.length ? form.vcenters.map(String) : [...name.keys()];
  const rows = base.map((id) => ({ id, name: name.get(id) || id, stale: '' }));
  const have = new Set(base);
  for (const id of form.writeVcenters) if (!have.has(String(id))) rows.push({ id: String(id), name: name.get(String(id)) || String(id), stale: form.vcenters.length ? '조회 범위 밖 — 저장하려면 빼세요' : '등록돼 있지 않음' });
  return rows;
}
export const readScopeText = (vcenters, total) => (vcenters.length ? `${vcenters.length}곳` : total ? `전체(${total}곳)` : '전체');

/** 오른쪽 요약의 쓰기 칸. */
export function writeSummary(form, actions, limits) {
  if (!form.writeOn) return { head: '꺼짐 — 조회 전용', tone: 'muted', line: '쓰기 경로는 전부 403 입니다.', hasApproval: false, noScope: false };
  const on = (actions || []).filter((a) => form.writeActions.includes(a.key));
  const appr = on.filter((a) => a.mode === 'approval').length;
  const n = form.writeVcenters.length;
  return {
    head: on.length ? `동작 ${on.length}개` : '켜졌지만 고른 동작이 없습니다', tone: on.length ? 'warn' : 'bad',
    line: `바로 ${on.length - appr} · 승인 뒤 ${appr} · 쓰기 범위 ${n}곳 · 분당 ${form.writeRpm || limits?.rpmDefault || '—'}회 · ${form.expiresDay ? `${form.expiresDay} 만료` : '만료일 없음'}`,
    hasApproval: appr > 0, noScope: on.length > 0 && n === 0,
  };
}

/** 저장 본문의 쓰기 칸 — 꺼져 있으면 빈 목록(끄기). OTP 는 켜져 있을 때만 싣는다. */
export function writeBody(form) {
  if (!form.writeOn) return { writeActions: [] };
  return { writeActions: form.writeActions, writeVcenters: form.writeVcenters, writeRpm: form.writeRpm === '' ? undefined : Number(form.writeRpm), sourceIps: form.sourceIps, ...(form.otp.trim() ? { otp: form.otp.trim() } : {}) };
}
/** 저장을 막을 이유(없으면 ''). 형식 검사는 서버가 한다. */
export const writeBlock = (form) => (form.writeOn && !form.writeActions.length ? '쓰기가 켜졌지만 고른 동작이 없습니다 — 동작을 고르거나 쓰기를 끄세요.' : '');

export const emptyWrite = Object.freeze({ writeOn: false, writeActions: [], writeVcenters: [], writeRpm: '', sourceIps: '', otp: '' });
export const writeFormOf = (k) => ({
  writeOn: (k.writeActions || []).length > 0, writeActions: [...(k.writeActions || [])], writeVcenters: [...(k.writeVcenters || [])],
  writeRpm: k.writeRpm == null ? '' : String(k.writeRpm), sourceIps: (k.sourceIps || []).join(', '), otp: '',
});
/** 키 목록의 쓰기 한 줄. */
export const writeRowText = (k) => ((k.writeActions || []).length ? `쓰기 ${k.writeActions.length}개 · ${(k.writeVcenters || []).length}곳` : '');

/* ── 승인 대기 · 쓰기 기록 ─────────────────────────────────────────────── */

const p2 = (n) => String(n).padStart(2, '0');
/** ‘오늘 08:02’ · ‘어제 22:10’ · ‘12-20 09:15’ — 브라우저 시각. 못 읽으면 ‘—’. */
export function whenText(ms, now = Date.now(), withSec = false) {
  const t = numOrNull(ms);
  if (t == null) return '—';
  const d = new Date(t); const day = dayStamp(t);
  const y = new Date(now); y.setDate(y.getDate() - 1);
  const head = day === dayStamp(now) ? '오늘' : day === dayStamp(y) ? '어제' : day.slice(5);
  return `${head} ${p2(d.getHours())}:${p2(d.getMinutes())}${withSec ? `:${p2(d.getSeconds())}` : ''}`;
}
/** 지문 줄임 — 서버 표기 ‘sha256:829d025e(len=50)’ 에서 값만. */
export const fpShort = (fp) => { const m = /^sha256:([0-9a-f]{4,16})/.exec(String(fp || '')); return m ? `${m[1]}…` : String(fp || '—'); };

export function leftText(expiresAt, now) {
  const t = numOrNull(expiresAt);
  if (t == null) return { text: '—', soon: false };
  const min = Math.floor((t - now) / 60_000);
  if (min < 0) return { text: '만료됨', soon: true };
  return min < 60 ? { text: `${min}분 — 곧 만료`, soon: true } : { text: `${Math.floor(min / 60)}시간 ${min % 60}분`, soon: false };
}

export const CODE_TEXT = Object.freeze({
  'write-scope-denied': '쓰기 범위 밖', 'source-ip-denied': '출처 IP 밖', 'action-denied': '허용하지 않은 동작', 'unknown-target': '대상 없음 · 조회 범위 밖',
  'rate-limited': '쓰기 분당 상한 초과', 'too-soon': '너무 잦은 점검', 'bad-body': '본문 형식 오류', 'bad-query': '쿼리 형식 오류', 'idempotency-required': 'Idempotency-Key 없음',
  'idempotency-conflict': '같은 Idempotency-Key 의 다른 요청', 'idempotency-unknown': '앞선 요청의 결과를 모름', 'already-pending': '이미 승인 대기 중', 'already-running': '이미 도는 중',
  'unknown-endpoint': '없는 동작', 'not-runnable': '지금 실행할 수 없음', limit: '개수 상한', busy: '대상이 바쁨', conflict: '지금 상태와 충돌', unavailable: '저장소를 열 수 없음', internal: '처리 중 오류',
});
const codeText = (c) => CODE_TEXT[c] || c || '사유 없음';

/** 결과 칸 — {text, tone}. 승인 요청은 접수 줄이 결정 · 결과로 바뀐다(시안 ‘승인(22:31 · kim) → 끝남 · 성공’). */
export function resultOf(row, now = Date.now()) {
  const r = row.request;
  if (row.outcome === 'accepted' && r) {
    const who = `${whenText(r.decidedAt, now).replace(/^오늘 /, '')} · ${r.decidedBy || '—'}`;
    if (r.state === 'rejected') return { text: `거절(${who}) — 실행하지 않음`, tone: 'bad' };
    if (r.state === 'expired') return { text: '만료 — 24시간 안에 답이 없어 실행하지 않음', tone: 'muted' };
    if (r.state === 'done') return { text: `승인(${who}) → 끝남 · ${r.detail || '성공'}`, tone: 'ok' };
    if (r.state === 'failed') return { text: `승인(${who}) → 실패 · ${r.detail || '사유 없음'}`, tone: 'bad' };
    if (r.state === 'approved') return r.unknown ? { text: `승인(${who}) → 결과를 모름 · ${r.detail || '실행을 보냈지만 결과를 받지 못했습니다'}`, tone: 'warn' } : { text: `승인(${who}) → 도는 중`, tone: 'warn' };
  }
  if (row.outcome === 'run') return { text: `${row.status} 실행`, tone: 'ok' };
  if (row.outcome === 'accepted') return { text: `${row.status} 접수 — 승인 대기`, tone: 'warn' };
  if (row.outcome === 'dry') return { text: `${row.status} 사전 점검만(dryRun)${row.code ? ` · ${codeText(row.code)}` : ''}`, tone: 'muted' };
  if (row.outcome === 'replayed') return { text: `${row.status} 첫 결과 다시 보냄(실행 없음)`, tone: 'muted' };
  return { text: `${row.status} ${codeText(row.code)}`, tone: 'bad' };
}

/**
 * 승인 · 거절 응답 → 화면에 보일 것 {text, tone}. postJson 은 400 · 409 를 던지지 않고 본문을 돌려준다(api.js) — 본문을 보지 않으면
 *   실행하지 않은 승인이 '보냈습니다' 로 보인다. 200 이어도 실행하지 못했거나(failed) 결과를 모를(unknown) 수 있다.
 */
export function decisionText(r, what, name) {
  const why = changeFailText(r, '처리하지 못했습니다.');
  if (why != null) return { text: why, tone: 'bad' };
  if (what === 'reject') return { text: `거절했습니다 — ${name}은 실행하지 않습니다.`, tone: 'ok' };
  if (r?.state === 'failed') return { text: r.reason || '승인했지만 실행하지 못했습니다.', tone: 'bad' };
  if (r?.unknown) return { text: r.reason || '실행을 보냈지만 결과를 모릅니다.', tone: 'warn' };
  if (r?.state !== 'approved') return { text: '서버 응답을 읽지 못했습니다 — 쓰기 기록에서 결과를 확인하세요.', tone: 'warn' };
  return { text: `승인했습니다 — ${name}을 보냈습니다. 결과는 쓰기 기록에 나옵니다.`, tone: 'ok' };
}

/** KPI 네 칸 — 서버 셈을 그대로. 범위 계정에는 키 수가 오지 않는다(‘—’). */
export function inboxKpis(d, now = Date.now()) {
  const soon = d.pending.filter((p) => p.expiresAt - now < HOUR).length;
  const t = d.today; const denied = t.denied.reduce((s, x) => s + x.n, 0);
  const pick = (c) => t.denied.find((x) => x.code === c)?.n || 0;
  const scope = pick('write-scope-denied'); const ip = pick('source-ip-denied'); const rest = denied - scope - ip;
  return [
    { label: '승인 대기', value: d.pending.length, sub: soon ? `그중 ${soon}건은 1시간 안에 만료` : '1시간 안에 만료되는 요청 없음', tone: d.pending.length ? 'warn' : '' },
    { label: '오늘 실행', value: t.now + t.approved, sub: `바로 ${t.now} · 승인 뒤 ${t.approved}`, tone: '' },
    { label: '오늘 거절(문에서 막힘)', value: denied, sub: `쓰기 범위 밖 ${scope} · 출처 IP 밖 ${ip}${rest ? ` · 그 밖 ${rest}` : ''}`, tone: '' },
    { label: '쓰기가 켜진 키', value: d.keys ? d.keys.writeOn : '—', sub: d.keys ? `전체 ${d.keys.total}개 중` : '전 법인 계정만 봅니다', tone: '' },
  ];
}
/** 알람 무시 규칙의 기한 — API 가 건 것만 있다. */
export const muteUntilText = (m, now = Date.now()) => (m.until == null ? '없음' : `${whenText(m.until, now)} 까지`);
