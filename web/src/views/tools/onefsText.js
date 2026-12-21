/**
 * 아이실론 OneFS 내장 메뉴(v3.89.0) — 화면 판정 · 문구(순수 — onefsText.test.js).
 *
 * 서버가 장비 응답을 그대로(상한까지) 넘기고, 이 모듈이 표 행 · 열 · 값 문구 · 수정 양식을 만든다.
 * 규칙:
 *  · 못 읽은 값은 '—'(0 으로 쓰지 않는다 · 단위를 붙이지 않는다 — numOrNull 규약).
 *  · 카탈로그의 열 이름이 장비 응답과 다르면(버전 차이) 그 열은 빼고, 남는 열이 없으면 응답의 스칼라 칸으로 그린다(지어내지 않는다).
 *  · 일반 수정 양식은 스칼라 칸(글자 · 수 · 예/아니오)과 문자열 배열만 — 서버 plan.cleanChanges 와 같은 범위.
 */
import { numOrNull } from '../../numOrNull.js';
import { permsText, OCTAL_RE, OCTAL_MAX, octalText, parseOctal } from './onefsView.js';

export const MAX_AUTO_COLS = 7;

/** 점 경로 값. */
export function getPath(obj, dotted) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (dotted in obj) return obj[dotted];
  let o = obj;
  for (const k of String(dotted).split('.')) { if (o === null || typeof o !== 'object') return undefined; o = o[k]; }
  return o;
}

/** 탭 응답 → 표 행. flatten 이면 바깥 목록의 각 항목 안 배열을 펼치고 '@lnn' 을 붙인다. */
export function rowsOf(tab, data) {
  if (!tab?.list || !data || typeof data !== 'object') return [];
  const outer = Array.isArray(data[tab.list]) ? data[tab.list] : [];
  if (!tab.flatten) return outer.filter((r) => r && typeof r === 'object');
  const rows = [];
  for (const o of outer) {
    if (!o || typeof o !== 'object') continue;
    for (const r of Array.isArray(o[tab.flatten]) ? o[tab.flatten] : []) if (r && typeof r === 'object') rows.push({ '@lnn': o.lnn ?? o.id ?? null, ...r });
  }
  return rows;
}

const isScalar = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

/** 열 고르기 — 카탈로그 열 중 값이 하나라도 있는 것, 없으면 응답의 스칼라 칸(앞에서 MAX_AUTO_COLS 개 · name · id 먼저). */
export function pickColumns(tab, rows) {
  const has = (f) => rows.some((r) => getPath(r, f) !== undefined);
  const declared = (tab?.columns || []).filter((c) => has(c.f));
  if (declared.length) return { columns: declared, auto: false, dropped: (tab?.columns || []).length - declared.length };
  const keys = [];
  for (const r of rows.slice(0, 30)) for (const [k, v] of Object.entries(r)) if (isScalar(v) && !keys.includes(k)) keys.push(k);
  const pri = (k) => (k === 'name' ? 0 : k === 'id' ? 1 : 2);
  const cols = keys.sort((a, b) => pri(a) - pri(b)).slice(0, MAX_AUTO_COLS).map((k) => ({ f: k, l: k }));
  return { columns: cols, auto: true, dropped: 0 };
}

/** 바이트 → 사람이 읽는 크기(1024 단위). 못 읽음은 '—'. */
export function bytesText(v) {
  const n = numOrNull(v);
  if (n === null || n < 0) return '—';
  const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let x = n; let i = 0;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i += 1; }
  return `${i ? x.toFixed(x >= 100 ? 0 : 1) : x} ${u[i]}`;
}
const pad = (n) => String(n).padStart(2, '0');
/** 유닉스 초 → 'YYYY-MM-DD HH:mm'(브라우저 현지 시각). 0 · 못 읽음은 '—'. */
export function epochText(v) {
  const n = numOrNull(v);
  if (n === null || n <= 0) return '—';
  const d = new Date(n * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const personaName = (p) => (p && typeof p === 'object' ? String(p.name || p.trustee?.name || p.id || '') : String(p ?? ''));

/** 칸 값 → 표 문구. */
export function cellText(v, fmt) {
  if (v === undefined || v === null || v === '') return '—';
  if (fmt === 'bytes') return bytesText(v);
  if (fmt === 'epoch') return epochText(v);
  if (fmt === 'http-date') return String(v);
  if (fmt === 'smbperms' && Array.isArray(v)) return permsText(v);   // v3.108.0 시안: 'DOM\\design-rw 전체 · Everyone 읽기'(한 곳 — onefsView.permsText)
  if (fmt === 'ranges' && Array.isArray(v)) return v.map((r) => `${r?.low ?? '?'}~${r?.high ?? '?'}`).join(', ') || '—';
  if (fmt === 'ifaces' && Array.isArray(v)) return v.map((r) => `${r?.lnn ?? '?'}:${r?.iface ?? '?'}`).join(', ') || '—';
  if (fmt === 'personas' && Array.isArray(v)) return v.map(personaName).filter(Boolean).join(', ') || '—';
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  if (Array.isArray(v)) {
    if (!v.length) return '—';
    const parts = v.map((x) => (isScalar(x) ? String(x) : personaName(x) || JSON.stringify(x)));
    const s = parts.join(', ');
    return s.length > 120 ? `${s.slice(0, 117)}…` : s;
  }
  if (typeof v === 'object') { const s = JSON.stringify(v); return s.length > 120 ? `${s.slice(0, 117)}…` : s; }
  return String(v);
}
/** 정렬 값(STable data-sort) — 수는 수로, 못 읽음은 빈 값(항상 뒤로). */
export function sortValue(v, fmt) {
  if (v === undefined || v === null || v === '') return '';
  if ((fmt === 'bytes' || fmt === 'epoch') && numOrNull(v) !== null) return String(numOrNull(v));
  if (typeof v === 'number') return String(v);
  return cellText(v, fmt);
}

/** 객체 탭 → 보여 줄 객체(응답이 { settings:{…} } 처럼 키 하나로 감싸면 벗긴다). */
export function objectOf(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const keys = Object.keys(data);
  if (keys.length === 1 && data[keys[0]] && typeof data[keys[0]] === 'object' && !Array.isArray(data[keys[0]])) return data[keys[0]];
  return data;
}
/** 객체 → [{k, v, editable}] 줄(이름순). editable = 일반 수정으로 바꿀 수 있는 모양. */
export function objectRows(obj) {
  if (!obj) return [];
  return Object.keys(obj).sort().map((k) => ({ k, v: obj[k], editable: editableValue(obj[k]) && /^[A-Za-z0-9_]{1,64}$/.test(k) && k !== 'id' }));
}
export function editableValue(v) {
  return isScalar(v) || (Array.isArray(v) && v.every((x) => typeof x === 'string'));
}

/** 일반 수정 양식의 칸(행 · 객체 → 바꿀 수 있는 칸만). */
export function editFields(obj, opts = {}) {
  const octal = opts.octal instanceof Set ? opts.octal : new Set(opts.octal || []);
  return objectRows(obj).filter((r) => r.editable).map((r) => {
    // v3.114.0 반증 재확인 1: 카탈로그가 8진수(t:'octal')로 정한 칸(권한 마스크)은 수정 양식에서도 8진수로 보이고 받는다.
    // 반증 4차 D1 · D2(재현): 장비 값이 정수 범위 밖 · null · 글자면 수 · 글자 칸으로 떨어져 '0644' 가 10진 644 로 나가거나
    //   (서버가 8진수 칸에 글자를 거부해) 그 칸을 영영 못 바꿨다 → 8진수로 정한 칸은 값 모양과 관계없이 늘 8진수 칸.
    //   처음 값: 0~0o7777 정수는 '0700' 꼴 · null 은 빈 칸 · 앞에 0 이 붙은 8진수 글자('0755')만 같은 꼴로 · 그 밖은 장비 값 원문 그대로
    //   (지어내지 않는다 — 반증 5차 E2: 글자 '420' 은 10진일 수도 있어 '0420' 으로 바꿔 보이지 않는다. 그대로 두면 보내지 않고, 고치면 8진수로만 받는다).
    if (octal.has(r.k) && (r.v === null || typeof r.v === 'number' || typeof r.v === 'string')) {
      let initial;
      if (Number.isInteger(r.v) && r.v >= 0 && r.v <= OCTAL_MAX) initial = octalText(r.v);
      else if (r.v === null) initial = '';
      else if (typeof r.v === 'string' && r.v.trim().startsWith('0') && parseOctal(r.v) !== null) initial = octalText(parseOctal(r.v));
      else initial = String(r.v);
      return { k: r.k, kind: 'octal', initial };
    }
    return {
      k: r.k, kind: typeof r.v === 'boolean' ? 'bool' : typeof r.v === 'number' ? 'num' : Array.isArray(r.v) ? 'list' : 'text',
      initial: Array.isArray(r.v) ? r.v.join('\n') : r.v === null ? '' : r.v,
    };
  });
}

/** 8진수 칸 판정은 onefsView 에 하나(확인 단계 병기도 같은 것을 쓴다) — 여기서는 다시 내보낸다(서버 시험이 이 모듈에서 가져간다). */
export { OCTAL_RE, octalText, parseOctal };
/**
 * 일반 수정 양식의 8진수 칸 빈 칸 안내 — 만들기 양식(카탈로그 directory_create_mask 의 ph)과 같은 글자(서버 시험이 대조).
 * 사용자 결정(2026-12-21 반증 5차 E3 '빈 칸 안내 넣기'): 장비 값이 비었거나 모양이 달라 '0700' 꼴 처음 값이 없는 칸도 8진수 칸임을 보인다.
 */
export const OCTAL_PH = '0700 (8진수)';
/**
 * 일반 수정 양식(행 수정 · 설정 수정)에서 8진수로 보이고 받는 칸 이름.
 *  · 메뉴 전체의 만들기 칸 중 t:'octal'(같은 프로토콜의 같은 칸 이름은 같은 뜻 — SMB 공유의 directory_create_mask = 공유 기본값의 그것)
 *  · 그 동작이 카탈로그에 적은 `octal`(사용자 결정 2026-12-21 '권한 칸 모두 8진수' — 이름 규칙으로 짐작하지 않는다)
 */
export function octalKeys(menu, action) {
  const out = new Set();
  for (const x of menu?.actions || []) for (const f of x.fields || []) if (f.t === 'octal') out.add(f.k);
  for (const k of Array.isArray(action?.octal) ? action.octal : []) if (typeof k === 'string' && k) out.add(k);
  return out;
}
/**
 * 양식 값과 원래 값을 비교해 바뀐 칸만 → { changes, error }. 수 칸에 수가 아닌 값이면 error(그 칸).
 * 빈 글자는 원래가 null 이었으면 '안 바뀜', 아니면 빈 글자로 바꿈.
 */
export function diffChanges(fields, form) {
  const changes = {};
  for (const f of fields) {
    const cur = form[f.k];
    if (cur === undefined) continue;
    if (f.kind === 'bool') { if (cur !== f.initial) changes[f.k] = !!cur; continue; }
    if (f.kind === 'octal') {
      // 반증 5차 E1: 처음 값이 원문(앞뒤 공백 포함 — ' abc ')이면 다듬은 입력과 같지 않아 손대지 않은 칸이 양식 전체를 막았다 → 양쪽을 다듬어 비교
      if (String(cur).trim() === String(f.initial).trim()) continue;
      const n = parseOctal(String(cur));
      if (n === null) return { changes: null, error: { field: f.k, reason: `'${f.k}' 은 8진수(예: 0700)로 입력하세요.` } };
      // 반증 6차 F1(재현): 원문으로 둔 처음 값('420' — 10진일 수도 있다)을 8진수로 읽어 비교하면 '0420' 을 '안 바뀜' 으로 조용히 빼먹었다.
      //   정규화한 처음 값('0700' 꼴 — editFields 가 octalText 로 만든 것)만 수로 비교하고, 원문 처음 값은 다듬은 글자가 다르면 보낸다(위에서 이미 비교).
      const base = parseOctal(String(f.initial));
      const normalized = base !== null && octalText(base) === String(f.initial);
      if (!normalized || n !== base) changes[f.k] = n;   // '700' 과 '0700' 은 같은 값 — 안 바뀜
      continue;
    }
    if (f.kind === 'num') {
      if (String(cur).trim() === String(f.initial)) continue;
      const n = Number(String(cur).trim());
      if (String(cur).trim() === '' || !Number.isFinite(n)) return { changes: null, error: { field: f.k, reason: `'${f.k}' 은 수여야 합니다.` } };
      changes[f.k] = n; continue;
    }
    if (f.kind === 'list') {
      if (String(cur) === String(f.initial)) continue;
      changes[f.k] = String(cur).split(/\r?\n/).map((s) => s.trim()).filter(Boolean); continue;
    }
    if (String(cur) !== String(f.initial)) changes[f.k] = String(cur);
  }
  return { changes, error: null };
}

/** 만들기 · 명령 양식의 초기값. */
export function initialForm(fields) {
  const f = {};
  for (const x of fields || []) f[x.k] = x.t === 'bool' ? (x.def === true) : (x.def ?? '');
  return f;
}

/** 실패 · 결과 코드 → 사람 문구(서버 사유가 따로 붙는다). */
export const RESULT_TEXT = Object.freeze({
  'not-sent': '보내지 않음',
  unknown: '결과 모름',
  timeout: '시한 초과',
  auth: '조회용 계정 인증 실패',
  'auth-write': '변경용 계정 인증 실패',
  'no-write-account': '변경용 계정 없음',
  'bad-input': '입력 확인',
  confirm: '이름 확인',
  otp: 'OTP 확인',
  'otp-enroll': 'OTP 등록 필요',
  busy: '진행 중',
  scope: '범위',
  demo: '데모 계정',
  'registry-unreadable': '등록부 읽기 실패',
  'not-found': '장비 없음',
  disabled: '수집 꺼진 장비',
  'super-admin-only': '슈퍼 관리자만',
  error: '실패',
});
export function resultTitle(r) {
  if (!r) return '';
  if (r.ok) return r.synthesized ? '완료 — 데모(장비에 보내지 않음)' : '완료';
  const code = String(r.code || 'error');
  return RESULT_TEXT[code] || (code.startsWith('http-') ? `장비 응답 ${code.slice(5)}` : '실패');
}

/**
 * v3.114.0 반증 재확인 4: 변경(/change) 응답 → 결과 봉투. 상태를 버리지 않는 쓰기(api.sendJsonStatus)의 결과로 가른다.
 *  · 2xx — 서버 봉투 그대로(클러스터 거부 http-NNN · 성공).
 *  · 서버가 코드를 달아 답한 거절(400 · 403 · 409 · 503 …) — 그 코드.
 *  · 코드 없는 4xx(역할 · 권한 · 슈퍼 관리자 게이트 · 401 세션 만료) — 요청이 라우트에 닿기 전에 막혔다 → '보내지 않음'(아는 사유 글자면 그 코드).
 *  · 답을 받지 못함(연결 · 시한) · 코드 없는 5xx(앞단 502 · 504 — 포탈이 보냈을 수 있다) · 다른 주소로 넘겨짐 · JSON 이 아닌 2xx — '결과 모름'.
 * @param {{status:number, data:any, redirected?:boolean}|null} res
 * @param {any} [err] sendJsonStatus 가 던진 것(연결 · 시한 · 401)
 */
export function changeOutcome(res, err) {
  const unknown = (why) => ({ ok: false, code: 'unknown', unknown: true,
    reason: `응답을 받지 못했습니다(${String(why).slice(0, 120)}) — 포탈이 클러스터에 보냈는지 알 수 없습니다. 목록을 다시 읽어 확인하세요(자동으로 다시 보내지 않음).` });
  if (err || !res) {
    if (err?.status === 401) return { ok: false, code: 'not-sent', reason: String(err.message || 'HTTP 401') };
    return unknown(err?.message || err || '응답 없음');
  }
  const { status, data, redirected } = res;
  if (redirected) return unknown(`HTTP ${status} · 다른 주소로 넘겨짐`);
  const obj = data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  const str = (v) => (typeof v === 'string' && v ? v : null);
  if (status >= 200 && status < 300) return obj && typeof obj.ok === 'boolean' ? obj : unknown(`HTTP ${status} · 결과 봉투가 아님`);
  if (obj && str(obj.code)) return { ...obj, ok: false, code: obj.code, reason: str(obj.reason) || str(obj.error) || `HTTP ${status}` };
  if (status >= 400 && status < 500) {
    const known = str(obj?.reason) && Object.prototype.hasOwnProperty.call(RESULT_TEXT, obj.reason) ? obj.reason : null;
    return { ok: false, code: known || 'not-sent', reason: [`HTTP ${status}`, str(obj?.reason), str(obj?.error)].filter(Boolean).join(' · ') };
  }
  return unknown(`HTTP ${status}`);
}

/** 읽기 경로 문구(어디서 읽었나). */
export function viaText(via, agent) {
  if (via === 'demo') return '데모 — 장비에 접속하지 않은 합성 값';
  if (via === 'edge') return `법인 엣지 '${agent}' 가 로컬 클러스터에서 읽음`;
  return '중앙이 직접 읽음';
}

/** 화면 시한(서버 대기 시간 + 여유) — 숫자를 박지 않는다. */
export function waitMs(limits, kind) {
  const pick = Number(limits?.pickupMs) || 60_000;
  const res = Number(limits?.resultMs?.[kind]) || 90_000;
  return pick + res + 15_000;
}

/** 변경 작업 열림 시한(화면) — 15분 뒤 조회 전용으로 돌아간다. */
export const WRITE_WINDOW_MS = 15 * 60_000;
