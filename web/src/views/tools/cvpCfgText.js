/**
 * CVP › 설정 백업(v3.60) 화면 문구 · 순수 도우미 — 판정은 서버(cvp/cfgbak) 하나이고 여기는 글자 · 색 · 거르기만.
 * 문구 규칙: 백틱 금지(값 인용은 ‘ ’) · 숫자 상한을 박지 않는다(API 값) · 못 받은 것은 '같음' 이 아니다.
 */
import { agoText } from './relTime.js';

export const CFG_VIEWS = Object.freeze([['devices', '장비별'], ['feed', '변경 흐름'], ['search', '설정에서 찾기']]);
export const CFG_NOTE = '스위치 실행 설정을 하루 한 번 받아 두고, 바뀌면 무엇이 바뀌었는지 줄 단위로 보여 줍니다. 비밀 줄은 법인 엣지에서 값을 지운 뒤에 올라옵니다(‘(가림)’ — 값이 바뀌었는지만 압니다). 포탈은 설정을 고치거나 되돌리지 않습니다.';
export const TONE = Object.freeze({ green: 'var(--green)', amber: 'var(--amber)', red: 'var(--red)', blue: 'var(--accent-2)', dim: 'var(--text-dim)', purple: '#c4b5fd' });
export const STATES = Object.freeze({
  same: { label: '같음', tone: TONE.green },
  diff: { label: '기준과 다름', tone: TONE.amber },
  nobase: { label: '기준 없음', tone: TONE.dim },
  fail: { label: '받지 못함', tone: TONE.red },
  none: { label: '받은 판 없음', tone: TONE.dim },
  unknown: { label: '비교 못 함', tone: TONE.dim },
});
export const CHIPS = Object.freeze([['all', '전체'], ['diff', '기준과 다름'], ['recent', '24시간 안에 바뀜'], ['fail', '받지 못함'], ['nobase', '기준 없음']]);
export const KIND_LABEL = Object.freeze({ intf: 'interface', route: '라우팅', mgmt: '관리(계정 · SNMP · NTP)', acl: 'ACL', etc: '그 밖' });
export const KIND_CHIPS = Object.freeze([['all', '전체'], ['intf', 'interface'], ['route', '라우팅'], ['mgmt', '관리(계정 · SNMP · NTP)'], ['acl', 'ACL']]);
export const PERIODS = Object.freeze([['1', '24시간'], ['7', '7일'], ['30', '30일']]);
export const SEARCH_EXAMPLES = Object.freeze(['ntp server', 'logging host', 'ip helper-address', 'snmp-server community']);
export const ERR_TEXT = Object.freeze({
  'no-path': '조회 경로를 찾지 못했습니다', denied: 'CVP 가 거부했습니다(권한)', conn: 'CVP 에 연결하지 못했습니다', unread: '응답에서 설정 글을 찾지 못했습니다',
  'too-large': '설정이 상한보다 큽니다', server: 'CVP 오류 응답', auth: '로그인 실패', 'auth-stopped': '인증 실패로 멈춤', timeout: '시간 초과', empty: '빈 설정',
  'too-many-lines': '줄 수가 상한보다 많습니다', 'no-devices': '장비 목록이 아직 없습니다', 'no-mac': '장비 MAC 을 모릅니다',
});

/** 짧은 시각(현지 · 월-일 시:분). 없으면 '—'. */
export function timeText(ts) {
  const t = Number(ts);
  if (ts == null || !Number.isFinite(t) || t <= 0) return '—';
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 변경 수 글자: '+4 −2 · 비밀 1' · 같으면 '같음'. vs 가 없으면 '—'. */
export function countsText(vs) {
  if (!vs || typeof vs !== 'object') return '—';
  const parts = [];
  if (vs.add || vs.del) parts.push(`+${vs.add || 0} −${vs.del || 0}`);
  if (vs.sec) parts.push(`비밀 ${vs.sec}`);
  return parts.length ? parts.join(' · ') : '같음';
}

/** 장비 표의 '기준 대비' 칸(알약 글자 · 색). */
export function stateCell(d) {
  const st = STATES[d?.state] || STATES.unknown;
  if (d?.state === 'diff') return { label: countsText(d.vsBase), tone: st.tone, title: st.label };
  return { label: st.label, tone: st.tone, title: d?.state === 'fail' ? failText(d) : st.label };
}

/** 받지 못한 장비 사유(값 없음 — 종류 · 마지막으로 받은 때). */
export function failText(d) {
  if (!d) return '';
  const what = d.err || ERR_TEXT[d.errKind] || d.errKind || '받지 못함';
  return `${what} · 마지막으로 받은 때 ${d.lastOkAt ? `${timeText(d.lastOkAt)}(${agoText(d.lastOkAt)})` : '없음'}`;
}

/** 칩 거르기(순수). */
export function chipFilter(devices, chip) {
  const list = Array.isArray(devices) ? devices : [];
  if (chip === 'diff') return list.filter((d) => d.state === 'diff');
  if (chip === 'recent') return list.filter((d) => d.changedRecent);
  if (chip === 'fail') return list.filter((d) => d.state === 'fail');
  if (chip === 'nobase') return list.filter((d) => d.state === 'nobase');
  return list;
}
export function chipCounts(devices) {
  return Object.fromEntries(CHIPS.map(([k]) => [k, chipFilter(devices, k).length]));
}

/** 장비별 타일([라벨, 값, 설명, 색]). */
export function deviceTiles(t) {
  const x = t || {};
  return [
    ['백업한 장비', `${x.backedUp ?? 0} / ${x.total ?? 0}`, '받지 못한 장비는 빼고 셉니다', null],
    ['기준과 다른 장비', x.diff ?? 0, `기준 판을 정한 ${x.withBase ?? 0}대 중`, TONE.amber],
    ['24시간 안에 바뀐 장비', x.recent ?? 0, '직전 판과 다름', TONE.blue],
    ['받지 못함', x.fail ?? 0, '같음으로 세지 않음 — 마지막으로 받은 판은 볼 수 있습니다', TONE.red],
    ['기준 없음', x.nobase ?? 0, '기준 판을 아직 정하지 않음', TONE.dim],
  ];
}
export function feedTiles(t) {
  const x = t || {};
  return [
    ['바뀐 장비', x.devices ?? 0, `받은 ${x.read ?? 0}대 중`, TONE.blue],
    ['변경 묶음', x.groups ?? 0, '같은 줄이 바뀐 장비끼리 한 묶음', null],
    ['비밀 줄이 바뀐 장비', x.secret ?? 0, '값은 저장하지 않음 — 바뀐 사실만', TONE.purple],
    ['기준에서 벗어난 장비', x.drift ?? 0, '이 기간에 바뀌었고 지금 기준과 다름', TONE.amber],
  ];
}
export function searchTiles(r) {
  const c = r?.counts || {};
  return [
    ['찾은 대상', r?.scanned ?? 0, '가장 최근 판을 받은 장비', null],
    ['이 줄이 있는 장비', c.has ?? 0, `줄 모양 ${(r?.groups || []).length}가지`, TONE.green],
    ['이 줄이 없는 장비', c.no ?? 0, '받은 판에 줄이 없음', TONE.amber],
    ['알 수 없음', c.unknown ?? 0, '받지 못해 ‘없음’ 으로 세지 않음', TONE.red],
  ];
}

/** 비교 쌍 글자. */
export function pairText(r) {
  if (!r?.b) return '';
  const b = `지금 ${timeText(r.b.seenAt)} 판`;
  if (!r.a) return b;
  return r.mode === 'prev' ? `직전 ${timeText(r.a.seenAt)} 판  ↔  ${b}` : `기준 ${timeText(r.a.seenAt)} 판${r.device?.baseNote ? `(${r.device.baseNote})` : ''}  ↔  ${b}`;
}
/** 비교가 없을 때 문구. */
export function noteText(r) {
  if (!r) return '';
  if (r.note === 'none') return '아직 받은 판이 없습니다.';
  if (r.note === 'nobase') return '기준으로 삼은 판이 없습니다 — ‘지금 판을 기준으로 삼기’ 를 누르면 다음부터 기준과 비교합니다.';
  if (r.note === 'first') return '첫 판입니다 — 비교할 직전 판이 없습니다(첫 판 전체를 더해진 줄로 세지 않습니다).';
  return '';
}
/** 비교 결과 요약(같음 · 수 · 비밀 줄 비교 불가 · 줄인 비교). */
export function diffSummary(diff) {
  if (!diff) return '';
  const parts = [];
  const n = (diff.add || 0) + (diff.del || 0) + (diff.sec || 0);
  parts.push(n ? `+${diff.add} −${diff.del} 줄${diff.sec ? ` · 비밀 줄 ${diff.sec}개 값이 바뀜(값은 없이 ‘바뀜’ 만)` : ''}` : '차이 없음');
  if (diff.unk) parts.push(`비밀 줄 ${diff.unk}개는 비교할 수 없습니다(지문 키 세대가 다르거나 지문이 없음 — 바뀜으로 세지 않음)`);
  if (diff.approx) parts.push('차이가 커서 순서를 보지 않는 비교로 줄였습니다');
  if (diff.truncated) parts.push('보여 줄 줄 수 상한에서 잘랐습니다 — 판 전체 보기로 확인하세요');
  return parts.join(' · ');
}
/** 줄 표시 색. */
export function lineStyle(s) {
  if (s === '+') return { background: 'rgba(34,197,94,0.14)', color: 'var(--text)' };
  if (s === '-') return { background: 'rgba(248,113,113,0.16)', color: 'var(--text)' };
  if (s === '~') return { background: 'rgba(167,139,250,0.18)', color: 'var(--text)' };
  if (s === '@') return { color: 'var(--accent-2)', background: 'transparent' };
  return { color: 'var(--text-dim)', background: 'transparent' };
}
export const SIGN = Object.freeze({ '+': '+', '-': '−', '~': '~', '@': '@', ' ': ' ' });

/** 이력 한 줄 글자. */
export function historyText(h) {
  if (!h) return '';
  if (h.first) return '첫 판 — 비교할 직전 판 없음';
  if (h.rekey) return '지문 키 세대만 바뀜(설정 글은 같음)';
  const kinds = (h.kinds || []).map((k) => KIND_LABEL[k] || k).join(' · ');
  return `${countsText(h)}${kinds ? ` · ${kinds}` : ''}${h.centralMasked ? ` · 중앙이 더 가린 줄 ${h.centralMasked}` : ''}`;
}

/** 지문 키 상태 글자. */
export function keyText(k) {
  if (!k) return '';
  if (k.gen) return `비밀 줄 지문 키 세대 ${k.gen}${k.role === 'central' ? '(중앙 — 엣지에 내려보냅니다)' : ''}`;
  return `비밀 줄 지문 키 없음${k.error ? ` — ${k.error}` : ''} · 비밀 줄은 ‘비교할 수 없음’ 으로 보입니다`;
}

/** CVP 단위 줄(읽은 경로 · 사유). */
export function cvpRowText(c) {
  if (!c) return '';
  if (c.errKind) return `${ERR_TEXT[c.errKind] || c.errKind}${c.err ? ` — ${c.err}` : ''}`;
  return c.pathLabel ? `읽은 경로: ${c.pathLabel}` : '아직 받지 않았습니다';
}

/** 변경 흐름 묶음 제목. */
export function groupTitle(g) {
  const n = g?.devicesTotal ?? (g?.devices || []).length;
  const kinds = (g?.kinds || []).map((k) => KIND_LABEL[k] || k).join(' · ');
  return `${n > 1 ? `같은 변경이 ${n}대에` : '한 대'} — ${kinds || '그 밖'}`;
}
export function groupDelta(g) {
  const parts = [];
  if (g?.add || g?.del) parts.push(`+${g.add || 0} −${g.del || 0}`);
  if (g?.sec) parts.push(`비밀 ${g.sec}`);
  return parts.join(' · ') || '—';
}

/** 설정 폼 ↔ 저장 값. 빈 칸은 보내지 않는다(서버가 이전 값 유지). */
export function cfgSettingsToForm(s) {
  const x = s || {};
  return { enabled: x.enabled === true, runAt: x.runAt || '02:00', retentionDays: x.retentionDays ?? '', maxVersions: x.maxVersions ?? '', mailDaily: x.mailDaily === true, mailAt: x.mailAt || '09:10', newWord: '' };
}
export function cfgSettingsPayload(f) {
  const out = { enabled: !!f.enabled, mailDaily: !!f.mailDaily };
  if (HM_RE.test(String(f.runAt || '').trim())) out.runAt = String(f.runAt).trim();
  if (HM_RE.test(String(f.mailAt || '').trim())) out.mailAt = String(f.mailAt).trim();
  for (const k of ['retentionDays', 'maxVersions']) { const v = String(f[k] ?? '').trim(); if (v !== '') out[k] = Number(v); }
  return out;
}
export const WORD_RE = /^[a-z][a-z0-9-]{2,39}$/;
/** 시:분(00:00~23:59 — 서버 settings.TIME_RE 와 같은 모양). */
export const HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
