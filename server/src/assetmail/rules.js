/**
 * assetmail/rules.js — '인프라 자산 주간 메일' 의 순수 규칙(설정 · 담당자 · 받는 사람 계획 · 파일 묶기 · 이름). 파일·타이머·발송 없음.
 *
 * 사용자 요청(2026-12-07): "각각의 법인별 모든 VM/가상화 호스트/베어메탈 서버/모든 물리서버/IP 사용 스캔 자료/IP 대장의 가장 상세한 리스트를
 *   … 매주 1회 지정한 사용자들에게 … 메일로 보내는 기능" + 결정 8가지(승인 시안 https://claude.ai/artifact/5BhKqQnrtCzQEioFS73KmT ⑩ ·
 *   레퍼런스 docs/design/infra-asset-mail/):
 *   1. 설정에 법인 인프라/서비스 담당자를 추가하는 기능 — 받는 사람은 '전체 법인 담당자' · '법인 담당자' 두 묶음.
 *   2. IP 스캔은 스캔한 엣지(agent)가 속한 법인 기준 · 대역별 시트.  3. IP 대장은 대역별 시트.  4. 호스트별 시트.
 *   5. iDRAC 하드웨어 정보는 관리자에게만(담당자의 '판본' — admin · normal).  6. GPU 포함.  7. 제안한 추가 항목 모두.
 *   8. 법인마다 엑셀 여러 개를 압축 파일 1개로.
 *
 * ── 법인 = DataCenter(법인 묶음 · datacenter/store.js) — 법인 하나에 vCenter(서비스) 여럿 ─────────────────────────
 *  · 루트 CLAUDE.md '법인 1 : 데이터센터 N · 서비스(vCenter) N'(11-13 · 11-20 — '법인 = vCenter' 는 옛 가정). 사용자 결정(2026-12-07): **법인(DataCenter) 단위**.
 *  · 법인 id 는 `dc:<DataCenter id>`. DataCenter 에 지정되지 않은 vCenter 는 혼자 한 법인 `vc:<vCenter id>`(빠뜨리지 않는다 — 장비 시트는 '지정 없음').
 *  · 압축 파일은 법인마다 1개. 그 안에서 01 VM · 02 가상화 호스트 · 07 IP 대장은 vCenter 마다 한 파일, 나머지는 법인 기준 한 파일(시트에 vCenter 열).
 *  · 담당자의 법인은 corpId 로 저장한다. 그 법인이 없어졌으면 담당자는 남기되 '모르는 법인' 으로 세고 보내지 않는다(조용히 지우지 않는다).
 *  · vCenter 가 없는 DataCenter(장비만 있는 법인)는 그 법인 담당자가 있을 때만 보낸다(전 법인 담당자에게 빈 압축 파일 수십 통이 가지 않게).
 *
 * ── 받는 사람(법인 × 판본) ─────────────────────────────────────────────────────────────────────────────
 *  · 법인 A 의 관리자 판본 = A 법인 담당자(관리자) ∪ 전체 법인 담당자(관리자) ∪ (고르면) 통합 관리자(메일 설정의 기본 받는 사람 — 관리자 판본).
 *  · 법인 A 의 일반 판본 = A 법인 담당자(일반) ∪ 전체 법인 담당자(일반). 같은 법인에서 관리자 판본을 받는 주소는 일반 판본에서 뺀다(두 통 받지 않게).
 *  · 받는 사람이 없는 판본은 만들지 않는다. 받는 사람이 하나도 없는 법인은 파일도 만들지 않는다(장비·vCenter 조회를 하지 않는다).
 *  · 전체 법인 담당자(와 통합 관리자)는 법인별 메일과 별도로 '전 법인 요약' 한 통(첨부 없음)을 받는다.
 *
 * ── 첨부 ──────────────────────────────────────────────────────────────────────────────────────────────
 *  · 공용 SMTP 첨부 상한(util/smtp.js — 한 통 5개 · 합계 5MB)을 지킨다. 한 법인의 엑셀을 압축 파일 하나에 담되, 상한을 넘으면
 *    순서대로 나눠 여러 압축 파일(1/2 · 2/2)로 만들고 **한 통에 하나씩** 보낸다. 00(목차)은 모든 조각에 넣는다(조각마다 스스로 읽히게).
 *    한 파일만으로 상한을 넘으면 그 파일은 넣지 않고 본문과 다음 회차 기록에 '크기 때문에 뺌' 으로 남긴다(조용히 빼지 않는다).
 *  · 첨부 파일 이름은 ASCII 만(공용 SMTP 화이트리스트) — 압축 파일 안의 엑셀 이름은 한글이다(zip UTF-8 플래그).
 */
import { createHash } from 'node:crypto';
import { numOrNull } from '../util/numOrNull.js';
import { unguardCell } from '../util/csv.js';
import { isEmail, MAIL_LIST_MAX, normalizeMailList } from '../isidu/mailRules.js';
import { TIME_RE } from '../isidu/digestRules.js';

export const MAIL_KIND = 'asset-mail';
export const TOOL_KEY = 'asset-mail';
export const VIEW_PATH = '특수 기능 › 인프라 자산 주간 메일';
export const HISTORY_MAX = 30;
export const CONTACTS_MAX = 500;
export const NAME_MAX = 60;
export const DOMAINS_MAX = 20;
/** 압축 파일 한 개(= 메일 한 통 첨부)의 상한 — 공용 SMTP 합계 상한(5MB)보다 조금 작게(헤더·이름 여유). */
export const PART_MAX_BYTES = 5 * 1024 * 1024 - 64 * 1024;

/**
 * 압축 파일에 들어가는 엑셀(순서 = 파일 번호). adminParts = 관리자 판본에만 들어가는 부분의 설명(일반 판본의 00 이 '뺀 것' 으로 적는다).
 * key 는 저장값(files 켜기/끄기)에 남는다 — 바꾸지 말 것.
 */
export const FILES = Object.freeze([
  { key: 'readme', no: '00', name: '00_README_요약.xlsx', label: '목차 · 요약', fixed: true },
  { key: 'vm', no: '01', name: '01_VM.xlsx', label: 'VM 전체 정보(vCenter 마다 파일)', src: 'VM 전체 정보 내보내기', perVc: true },
  { key: 'host', no: '02', name: '02_가상화호스트.xlsx', label: '가상화 호스트 · 클러스터(vCenter 마다 파일 · 호스트별 시트)', src: '호스트 · 클러스터 엑셀', adminParts: '호스트 시트의 하드웨어(iDRAC) 묶음', perVc: true },
  { key: 'phys', no: '03', name: '03_물리서버.xlsx', label: '베어메탈 · 물리 서버 전체', src: '통합 서버 인벤토리 · 서버 분석', adminParts: '하드웨어(iDRAC) 열 · ‘물리 서버 전체’ 시트 · 주소로 된 서버 이름' },
  { key: 'gpu', no: '04', name: '04_GPU.xlsx', label: 'GPU 할당', src: 'GPU 할당율' },
  { key: 'storage', no: '05', name: '05_스토리지.xlsx', label: '데이터스토어 · 스토리지', src: 'vCenter별 스토리지 · 데이터스토어·경로 점검 · 스토리지 모니터링' },
  { key: 'network', no: '06', name: '06_네트워크_전원장비.xlsx', label: '네트워크 · 전원 장비', src: 'Arista CloudVision · SAN 스위치 · PDU' },
  { key: 'ipLedger', no: '07', name: '07_IP대장.xlsx', label: 'IP 대장(vCenter 마다 파일 · 대역별 시트)', src: 'IP관리', perVc: true },
  { key: 'ipScan', no: '08', name: '08_IP스캔.xlsx', label: 'IP 스캔(스캔 대역별 시트)', src: 'IP관리 › 스캔' },
  { key: 'backup', no: '09', name: '09_백업.xlsx', label: '백업', src: 'Backup 현황' },
  { key: 'checks', no: '10', name: '10_만료_점검.xlsx', label: '만료 · 점검', src: '라이선스 · 인증서 · 스냅샷 · 구성 점검 · 중복 IP' },
  { key: 'changes', no: '11', name: '11_주간변경.xlsx', label: '주간 변경', src: 'VM 생성·삭제 · 이동·구성 변경 이력' },
  { key: 'power', no: '12', name: '12_전력.xlsx', label: '전력', src: '전체 소비 전력', adminParts: '주소로 된 서버 이름' },
]);
export const FILE_KEYS = Object.freeze(FILES.map((f) => f.key));
const FILE_BY_KEY = new Map(FILES.map((f) => [f.key, f]));
export const fileOf = (key) => FILE_BY_KEY.get(key) || null;

export const EDITIONS = Object.freeze(['admin', 'normal']);
export const EDITION_TEXT = Object.freeze({ admin: '관리자 판본', normal: '일반 판본' });
export const ROLES = Object.freeze(['infra', 'svc']);
export const ROLE_TEXT = Object.freeze({ infra: '인프라', svc: '서비스' });
export const SCOPES = Object.freeze(['all', 'corp']);
export const SCOPE_TEXT = Object.freeze({ all: '전체 법인', corp: '법인' });
// eslint-disable-next-line no-control-regex
export const CORP_ID_RE = /^(dc|vc):[^\u0000-\u001f\u007f]{1,200}$/;

/**
 * 법인 목록(순수) — DataCenter(법인 묶음)마다 하나 + DataCenter 에 지정되지 않은 vCenter 마다 하나.
 * @param {Array<{id,name}>} vcenters 스냅샷 vCenter · @param {Array<{id,name}>} datacenters 등록부 · @param {Record<string,string>} assign vCenter → DataCenter
 * @returns {Array<{ id:string, name:string, dcId:string, vcIds:string[] }>} 이름 순(vCenter 가 있는 법인 먼저)
 */
export function corpsOf(vcenters = [], datacenters = [], assign = {}) {
  const dcName = new Map((datacenters || []).filter((d) => d && d.id != null).map((d) => [String(d.id), String(d.name || d.id)]));
  const byDc = new Map([...dcName.keys()].map((id) => [id, []]));
  const loose = [];
  for (const v of vcenters || []) {
    if (!v || v.id == null) continue;
    const id = String(v.id); const dc = String((assign || {})[id] || '');
    if (dc && byDc.has(dc)) byDc.get(dc).push(id);
    else if (dc) { byDc.set(dc, [id]); if (!dcName.has(dc)) dcName.set(dc, dc); }
    else loose.push(v);
  }
  const out = [...byDc.entries()].map(([dc, vcIds]) => ({ id: `dc:${dc}`, name: dcName.get(dc) || dc, dcId: dc, vcIds: vcIds.sort() }));
  for (const v of loose) out.push({ id: `vc:${v.id}`, name: `${v.name || v.id} (DataCenter 지정 없음)`, dcId: '', vcIds: [String(v.id)] });
  return out.sort((a, b) => (b.vcIds.length > 0) - (a.vcIds.length > 0) || a.name.localeCompare(b.name, 'ko', { numeric: true }));
}

/** 보내지 않은 사유 — 웹 assetMailText.SKIP_TEXT 와 1:1(웹 테스트가 이 소스에서 뽑아 대조). */
/** 놓친 회차의 사유 코드(service.js MISSED_TEXT 와 웹 MISSED_TEXT 가 1:1 — 웹 시험이 대조). */
export const MISSED_CODES = Object.freeze(['down', 'late', 'clock', 'busy-restart', 'busy-late', 'schedule-changed', 'initial']);
export const SKIP_CODES = Object.freeze(['no-recipients', 'no-corps', 'mail-off', 'auth-stopped', 'unreadable', 'registry', 'rate-limit', 'oversize', 'build-failed', 'initial', 'restart']);

export const DEFAULTS = Object.freeze({
  enabled: false, days: Object.freeze([1]), time: '08:00', since: null,
  includeAdmin: false, vmLive: true,
  files: Object.freeze(Object.fromEntries(FILE_KEYS.map((k) => [k, true]))),
  allowDomains: Object.freeze([]),
  contacts: Object.freeze([]),
});

// eslint-disable-next-line no-control-regex
const CTRL_RE = /[\u0000-\u001f\u007f]/g;
const clean = (s, max) => String(s ?? '').replace(CTRL_RE, ' ').trim().slice(0, max);
const intDays = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b);
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\.)+[a-z]{2,63}$/;
const ID_RE = /^[a-z0-9]{6,24}$/;

/** 주소의 도메인(소문자). */
export const domainOf = (email) => String(email || '').split('@').pop().toLowerCase();
/** 허용 도메인 목록이 비었으면 모두 허용. 하위 도메인도 허용(a.example.com ⊂ example.com). */
export function domainAllowed(email, allow) {
  const list = Array.isArray(allow) ? allow : [];
  if (!list.length) return true;
  const d = domainOf(email);
  return list.some((x) => d === x || d.endsWith(`.${x}`));
}

/** 담당자 1명(읽는 경로 — 형식이 틀리면 null). */
export function contactOf(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const email = String(c.email ?? '').trim();
  if (!isEmail(email)) return null;
  const scope = SCOPES.includes(c.scope) ? c.scope : null;
  if (!scope) return null;
  const corpId = scope === 'corp' ? clean(c.corpId, 210) : '';
  if (scope === 'corp' && !CORP_ID_RE.test(corpId)) return null;
  return {
    id: ID_RE.test(String(c.id || '')) ? String(c.id) : '',
    scope, corpId,
    name: clean(c.name, NAME_MAX),
    email,
    role: ROLES.includes(c.role) ? c.role : 'infra',
    edition: c.edition === 'admin' ? 'admin' : 'normal',
    enabled: c.enabled !== false,
  };
}

/** 저장된 설정(빈 값 보정 — 옛 파일·손으로 고친 파일). 순수. */
export function settingsOf(raw) {
  const d = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const since = numOrNull(d.since);
  const files = {};
  const f = d.files && typeof d.files === 'object' && !Array.isArray(d.files) ? d.files : {};
  for (const k of FILE_KEYS) files[k] = fileOf(k).fixed ? true : f[k] !== false;
  const seen = new Set();
  const contacts = [];
  for (const c0 of Array.isArray(d.contacts) ? d.contacts : []) {
    const c = contactOf(c0);
    if (!c) continue;
    if (!c.id || seen.has(c.id)) c.id = idFor(contacts.length, c.email, seen);
    seen.add(c.id);
    contacts.push(c);
    if (contacts.length >= CONTACTS_MAX) break;
  }
  return {
    enabled: d.enabled === true,
    days: Array.isArray(d.days) ? intDays(d.days) : [...DEFAULTS.days],
    time: TIME_RE.test(String(d.time || '')) ? String(d.time) : DEFAULTS.time,
    since: since != null && since > 0 ? since : null,
    includeAdmin: d.includeAdmin === true,
    vmLive: d.vmLive !== false,
    files,
    allowDomains: (Array.isArray(d.allowDomains) ? d.allowDomains : []).map((x) => String(x || '').trim().toLowerCase()).filter((x) => DOMAIN_RE.test(x)).slice(0, DOMAINS_MAX),
    contacts,
  };
}

/** 결정적 id(순수 — 같은 입력이면 같은 값. 저장 경로는 이미 있는 id 를 그대로 쓴다). */
function idFor(i, email, seen) {
  let h = 2166136261;
  for (const ch of `${i}|${String(email).toLowerCase()}`) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  let id = `c${h.toString(36)}`.padEnd(7, '0').slice(0, 12);
  let n = 1;
  while (seen.has(id)) id = `c${(h + n++).toString(36)}`.padEnd(7, '0').slice(0, 12);
  return id;
}

/**
 * 담당자 목록 정규화(저장 경로) — 틀린 칸은 조용히 버리지 않고 오류로 돌려준다.
 * @param {unknown} list
 * @param {{knownCorpIds?:Set<string>|null, prevCorpIds?:Set<string>, allowDomains?:string[]}} o
 *   knownCorpIds: 지금 있는 법인 id(새로 고른 법인은 여기 있어야 한다). prevCorpIds: 이미 저장돼 있던 담당자의 법인(없어진 법인을
 *   가리켜도 그대로 둔다 — 저장 한 번에 다른 담당자가 사라지지 않게).
 * @returns {{contacts:object[]}|{error:string, field:string}}
 */
export function normalizeContacts(list, { knownCorpIds = null, prevCorpIds = new Set(), allowDomains = [] } = {}) {
  if (!Array.isArray(list)) return { error: '담당자 목록 형식이 잘못됐습니다.', field: 'contacts' };
  if (list.length > CONTACTS_MAX) return { error: `담당자는 ${CONTACTS_MAX}명까지입니다.`, field: 'contacts' };
  const out = []; const ids = new Set(); const keys = new Set();
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    const at = `${i + 1}번째 담당자`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) return { error: `${at} 형식이 잘못됐습니다.`, field: `contacts.${i}` };
    const email = String(r.email ?? '').trim();
    if (!isEmail(email)) return { error: `${at}의 메일 주소 형식이 잘못됐습니다.`, field: `contacts.${i}.email` };
    if (!domainAllowed(email, allowDomains)) return { error: `${at}의 메일 도메인(${domainOf(email)})이 허용 도메인에 없습니다.`, field: `contacts.${i}.email` };
    if (!SCOPES.includes(r.scope)) return { error: `${at}의 묶음(전체 법인 · 법인)을 고르세요.`, field: `contacts.${i}.scope` };
    if (r.role != null && !ROLES.includes(r.role)) return { error: `${at}의 역할(인프라 · 서비스)이 잘못됐습니다.`, field: `contacts.${i}.role` };
    if (r.edition != null && !EDITIONS.includes(r.edition)) return { error: `${at}의 판본(관리자 · 일반)이 잘못됐습니다.`, field: `contacts.${i}.edition` };
    const name = String(r.name ?? '');
    if (name.length > NAME_MAX) return { error: `${at}의 이름은 ${NAME_MAX}자까지입니다.`, field: `contacts.${i}.name` };
    let corpId = '';
    if (r.scope === 'corp') {
      corpId = String(r.corpId ?? '').trim();
      if (!corpId) return { error: `${at}의 법인을 고르세요.`, field: `contacts.${i}.corpId` };
      if (!CORP_ID_RE.test(corpId)) return { error: `${at}의 법인 형식이 잘못됐습니다.`, field: `contacts.${i}.corpId` };
      if (knownCorpIds && !knownCorpIds.has(corpId) && !prevCorpIds.has(corpId)) return { error: `${at}의 법인을 찾을 수 없습니다.`, field: `contacts.${i}.corpId` };
    }
    const key = `${r.scope}|${corpId}|${email.toLowerCase()}`;
    if (keys.has(key)) return { error: `${at}: 같은 묶음 · 법인에 같은 주소(${email})가 이미 있습니다.`, field: `contacts.${i}.email` };
    keys.add(key);
    let id = ID_RE.test(String(r.id || '')) && !ids.has(String(r.id)) ? String(r.id) : '';
    if (!id) id = idFor(i, email, ids);
    ids.add(id);
    out.push({ id, scope: r.scope, corpId, name: clean(name, NAME_MAX), email, role: r.role || 'infra', edition: r.edition === 'admin' ? 'admin' : 'normal', enabled: r.enabled !== false });
  }
  return { contacts: out };
}

/**
 * 설정 정규화(저장 경로). 빠진 칸은 이전 값(부분 저장이 다른 칸을 지우지 않게). 틀린 칸은 { error, field }.
 * @param {unknown} input @param {object} prev 저장돼 있던 값 @param {number} now
 * @param {{knownCorpIds?:Set<string>}} [o]
 */
export function normalizeSettings(input, prev, now = Date.now(), { knownCorpIds = null } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: '설정 형식이 잘못됐습니다.', field: 'settings' };
  const p = settingsOf(prev);
  const enabled = typeof input.enabled === 'boolean' ? input.enabled : p.enabled;
  const days = Array.isArray(input.days) ? intDays(input.days) : p.days;
  if (enabled && !days.length) return { error: '보낼 요일을 하나 이상 고르세요.', field: 'days' };
  const time = input.time == null ? p.time : String(input.time).trim();
  if (!TIME_RE.test(time)) return { error: '보내는 시각은 00:00~23:59 형식이어야 합니다.', field: 'time' };
  const flag = (k) => (typeof input[k] === 'boolean' ? input[k] : p[k]);
  const files = { ...p.files };
  if (input.files != null) {
    if (typeof input.files !== 'object' || Array.isArray(input.files)) return { error: '담을 파일 형식이 잘못됐습니다.', field: 'files' };
    for (const [k, v] of Object.entries(input.files)) {
      if (!FILE_BY_KEY.has(k)) return { error: `모르는 파일입니다: ${String(k).slice(0, 40)}`, field: 'files' };
      if (typeof v !== 'boolean') return { error: '담을 파일은 켬 · 끔으로만 고릅니다.', field: `files.${k}` };
      files[k] = fileOf(k).fixed ? true : v;
    }
  }
  let allowDomains = p.allowDomains;
  if (input.allowDomains != null) {
    const raw = Array.isArray(input.allowDomains) ? input.allowDomains : String(input.allowDomains).split(/[\s,;]+/);
    const list = [...new Set(raw.map((x) => String(x || '').trim().toLowerCase().replace(/^@/, '')).filter(Boolean))];
    const bad = list.filter((x) => !DOMAIN_RE.test(x));
    if (bad.length) return { error: `허용 도메인 형식이 잘못됐습니다: ${bad.slice(0, 3).join(', ')}`, field: 'allowDomains' };
    if (list.length > DOMAINS_MAX) return { error: `허용 도메인은 ${DOMAINS_MAX}개까지입니다.`, field: 'allowDomains' };
    allowDomains = list;
  }
  let contacts = p.contacts;
  const prevCorpIds = new Set(p.contacts.filter((c) => c.scope === 'corp').map((c) => c.corpId));
  if (input.contacts != null) {
    const r = normalizeContacts(input.contacts, { knownCorpIds, prevCorpIds, allowDomains });
    if (r.error) return r;
    contacts = r.contacts;
  } else if (input.allowDomains != null) {
    // 허용 도메인만 바꿔도 이미 있는 담당자가 새 규칙에 맞는지 본다(맞지 않는 주소로 계속 보내지 않게).
    const bad = contacts.find((c) => !domainAllowed(c.email, allowDomains));
    if (bad) return { error: `이미 등록된 담당자 주소(${bad.email})가 새 허용 도메인에 없습니다 — 먼저 그 담당자를 고치거나 지우세요.`, field: 'allowDomains' };
  }
  const out = { enabled, days, time, since: p.since, includeAdmin: flag('includeAdmin'), vmLive: flag('vmLive'), files, allowDomains, contacts };
  // 켜거나 요일·시각을 바꾸면 기준 시각을 지금으로 — 그 이전 회차(오늘 이미 지난 시각)를 소급 발송하지 않는다(종합 메일과 같은 규칙).
  const sameDef = p.enabled && JSON.stringify(p.days) === JSON.stringify(out.days) && p.time === out.time;
  if (enabled && !(sameDef && p.since)) out.since = now;
  if (!enabled) out.since = null;
  return { settings: out };
}

/** 일정 판정 함수(isidu/digestRules)가 읽는 모양. */
export const scheduleOf = (s) => ({ enabled: s.enabled, days: s.days, time: s.time, since: s.since });

/**
 * 받는 사람 계획(순수).
 * @param {object} s settingsOf 결과
 * @param {Array<{id:string,name?:string,vcIds?:string[]}>} corps 지금 있는 법인(corpsOf) — vCenter 가 없는 법인은 그 법인 담당자가 있을 때만 보낸다
 * @param {string[]} adminTo 메일 설정의 기본 받는 사람(통합 관리자)
 * @returns {{ corps: Array<{id,name,admin:string[],normal:string[]}>, summaryTo: string[], unknownCorpContacts: number,
 *   disabled: number, blockedDomain: number, corpsWithoutOwn: string[] }}
 */
export function planDeliveries(s, corps = [], adminTo = []) {
  const g = settingsOf(s);
  const known = new Map(corps.map((c) => [String(c.id), c]));
  const active = g.contacts.filter((c) => c.enabled);
  let blockedDomain = 0;
  const ok = active.filter((c) => { const a = domainAllowed(c.email, g.allowDomains); if (!a) blockedDomain++; return a; });
  const all = { admin: [], normal: [] };
  for (const c of ok) if (c.scope === 'all') all[c.edition].push(c.email);
  if (g.includeAdmin) for (const a of Array.isArray(adminTo) ? adminTo : []) { const v = String(a ?? '').trim(); if (isEmail(v) && domainAllowed(v, g.allowDomains)) all.admin.push(v); }
  const byCorp = new Map();
  let unknownCorpContacts = 0;
  for (const c of ok) {
    if (c.scope !== 'corp') continue;
    if (!known.has(c.corpId)) { unknownCorpContacts++; continue; }
    if (!byCorp.has(c.corpId)) byCorp.set(c.corpId, { admin: [], normal: [] });
    byCorp.get(c.corpId)[c.edition].push(c.email);
  }
  const uniq = (list, drop = new Set()) => {
    const out = []; const seen = new Set(drop);
    for (const a of list) { const k = a.toLowerCase(); if (seen.has(k)) continue; seen.add(k); out.push(a); }
    return out;
  };
  const out = [];
  const corpsWithoutOwn = [];
  for (const c of corps) {
    const own = byCorp.get(String(c.id)) || { admin: [], normal: [] };
    const hasOwn = own.admin.length > 0 || own.normal.length > 0;
    const hasVc = !Array.isArray(c.vcIds) || c.vcIds.length > 0;
    if (!hasVc && !hasOwn) continue;   // vCenter 없는 법인은 그 법인 담당자가 있을 때만
    if (!hasOwn) corpsWithoutOwn.push(String(c.id));
    const admin = uniq([...own.admin, ...all.admin]);
    const normal = uniq([...own.normal, ...all.normal], new Set(admin.map((a) => a.toLowerCase())));
    if (admin.length || normal.length) out.push({ id: String(c.id), name: c.name || String(c.id), admin, normal });
  }
  const summaryTo = uniq([...all.admin, ...all.normal]);
  return { corps: out, summaryTo, unknownCorpContacts, disabled: g.contacts.length - active.length, blockedDomain, corpsWithoutOwn };
}

/** 메일 한 회차의 통 수(법인 × 판본 × 조각은 만들어 봐야 안다 — 조각 1개로 셈) + 요약 1통. 시간당 한도 안내용. */
export function plannedMailCount(plan) {
  const p = plan || { corps: [], summaryTo: [] };
  return p.corps.reduce((n, c) => n + (c.admin.length ? 1 : 0) + (c.normal.length ? 1 : 0), 0) + (p.summaryTo.length ? 1 : 0);
}

/** 파일 이름에 쓰는 ASCII 조각(공용 SMTP 첨부 이름 화이트리스트 — 영문·숫자·._-). 비면 'corp'. */
export function asciiSlug(s, max = 40) {
  const t = String(s ?? '').normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-._]+/, '').slice(0, max).replace(/[-._]+$/, '');
  return t || 'corp';
}

/**
 * 법인 → 파일 이름 조각(ASCII · 법인마다 다르다). id('dc:<id>' · 'vc:<id>')가 그대로 ASCII 조각이면 그것 — DataCenter id 는 [a-z0-9._-] 라 늘 그렇다.
 *   옮기며 글자가 빠지거나 잘리면(비 ASCII · 긴 vCenter id) 이름 조각 + id 해시 6자리. 이름만으로 지으면 한글 이름 법인이 전부 'corp' 가 됐다
 *   (2026-12-07 Chromium 실측 — 전체 법인 담당자가 받는 28통의 첨부 이름이 같았다). 문자열을 주면 이름으로 본다.
 */
export function corpSlugOf(corp) {
  if (!corp || typeof corp !== 'object') return asciiSlug(corp, 40);
  const raw = String(corp.id ?? '').replace(/^(dc|vc):/, '');
  const slug = asciiSlug(raw, 40);
  if (raw && slug === raw) return slug;
  const h = createHash('sha256').update(String(corp.id ?? corp.name ?? '')).digest('hex').slice(0, 6);
  return `${asciiSlug(corp.name || raw, 32)}-${h}`;
}

/** 압축 파일 이름 — infra-assets_<법인 조각>_<YYYYMMDD>[_admin][_partN-of-M].zip(ASCII · 100자 이하). corp = { id, name } 또는 이름. */
export function zipNameOf(corp, ymd, { edition = 'normal', part = 1, parts = 1 } = {}) {
  const base = `infra-assets_${corpSlugOf(corp)}_${String(ymd).replace(/[^0-9]/g, '').slice(0, 8) || 'date'}${edition === 'admin' ? '_admin' : ''}`;
  return `${base}${parts > 1 ? `_part${part}-of-${parts}` : ''}.zip`;
}

/**
 * 파일 묶기(순수) — 순서를 지키며 앞에서부터 채운다. readme(있으면)는 모든 조각에 넣는다.
 * @param {Array<{key:string,name:string,bytes:number}>} files 만든 파일(readme 포함 — key 는 파일마다 유일: vCenter 마다 파일은 'vm@<vcId>' 꼴)
 * @param {number} limit 조각 한 개의 원본 합계 상한
 * @returns {{ parts: Array<string[]>, oversize: string[] }} parts = 조각마다 파일 key 목록
 */
export function packParts(files, limit = PART_MAX_BYTES) {
  const list = (Array.isArray(files) ? files : []).filter((f) => f && Number.isFinite(f.bytes));
  const readme = list.find((f) => f.key === 'readme') || null;
  const base = readme ? readme.bytes : 0;
  const parts = []; const oversize = [];
  let cur = null; let size = 0;
  for (const f of list) {
    if (f.key === 'readme') continue;
    if (base + f.bytes > limit) { oversize.push(f.key); continue; }
    if (!cur || size + f.bytes > limit) { cur = readme ? ['readme'] : []; size = base; parts.push(cur); }
    cur.push(f.key); size += f.bytes;
  }
  if (!parts.length && readme) parts.push(['readme']);
  return { parts, oversize };
}

/* ── 담당자 CSV ─────────────────────────────────────────────────────────────── */
export const CONTACT_CSV_HEAD = Object.freeze(['묶음', '법인', '이름', '메일', '역할', '판본', '사용']);
const SCOPE_IN = { 전체법인: 'all', '전체 법인': 'all', all: 'all', 법인: 'corp', corp: 'corp' };
const ROLE_IN = { 인프라: 'infra', infra: 'infra', 서비스: 'svc', svc: 'svc', service: 'svc' };
const EDITION_IN = { 관리자: 'admin', admin: 'admin', '관리자 판본': 'admin', 일반: 'normal', normal: 'normal', '일반 판본': 'normal' };
const YES_IN = { 예: true, y: true, yes: true, true: true, 1: true, 아니오: false, n: false, no: false, false: false, 0: false };

/** 담당자 → CSV 행(머리 포함). corpName(corpId) → 표시 이름. */
export function contactsCsvRows(contacts, corpName = (id) => id) {
  return [[...CONTACT_CSV_HEAD], ...(Array.isArray(contacts) ? contacts : []).map((c) => [
    SCOPE_TEXT[c.scope] || c.scope, c.scope === 'corp' ? corpName(c.corpId) : '', c.name || '', c.email,
    ROLE_TEXT[c.role] || c.role, c.edition === 'admin' ? '관리자' : '일반', c.enabled === false ? '아니오' : '예',
  ])];
}

/**
 * CSV 행(머리 포함) → 담당자 입력 목록(정규화는 normalizeContacts 가 한다). 법인 칸은 법인 이름 또는 id(dc:… · vc:…).
 * 칸 값은 내보낼 때 수식 가드(작은따옴표)가 붙었을 수 있어 unguardCell 로 되돌린다(왕복 — util/csv.js 규약).
 * @returns {{contacts:object[], errors:string[]}} errors 가 있으면 저장하지 않는다(호출부).
 */
export function contactsFromCsvRows(rows, corps = []) {
  const list = Array.isArray(rows) ? rows : [];
  const errors = []; const contacts = [];
  if (!list.length) return { contacts, errors: ['CSV 가 비어 있습니다.'] };
  const head = list[0].map((h) => String(h || '').trim());
  const idx = (name) => head.indexOf(name);
  const need = ['묶음', '메일'];
  const missing = need.filter((n) => idx(n) < 0);
  if (missing.length) return { contacts, errors: [`머리글에 ${missing.join(' · ')} 칸이 없습니다(머리글: ${CONTACT_CSV_HEAD.join(',')}).`] };
  const byName = new Map(); const byId = new Map();
  for (const c of corps) { byId.set(String(c.id), String(c.id)); const n = String(c.name || '').trim().toLowerCase(); if (n && !byName.has(n)) byName.set(n, String(c.id)); }
  const cell = (r, n) => (idx(n) >= 0 ? unguardCell(String(r[idx(n)] ?? '').trim()) : '');
  for (let i = 1; i < list.length; i++) {
    const r = list[i];
    const line = `${i + 1}행`;
    const scope = SCOPE_IN[cell(r, '묶음').replace(/\s+/g, ' ')] || SCOPE_IN[cell(r, '묶음').replace(/\s+/g, '')];
    if (!scope) { errors.push(`${line}: 묶음은 ‘전체 법인’ 또는 ‘법인’ 이어야 합니다.`); continue; }
    let corpId = '';
    if (scope === 'corp') {
      const raw = cell(r, '법인');
      corpId = byId.get(raw) || byName.get(raw.toLowerCase()) || '';
      if (!corpId) { errors.push(`${line}: 법인 ‘${raw.slice(0, 60)}’ 을 찾을 수 없습니다(법인 이름 또는 id).`); continue; }
    }
    const roleRaw = cell(r, '역할'); const edRaw = cell(r, '판본'); const useRaw = cell(r, '사용').toLowerCase();
    const role = roleRaw ? ROLE_IN[roleRaw.toLowerCase()] || ROLE_IN[roleRaw] : 'infra';
    if (!role) { errors.push(`${line}: 역할은 ‘인프라’ 또는 ‘서비스’ 여야 합니다.`); continue; }
    const edition = edRaw ? EDITION_IN[edRaw.toLowerCase()] || EDITION_IN[edRaw] : 'normal';
    if (!edition) { errors.push(`${line}: 판본은 ‘관리자’ 또는 ‘일반’ 이어야 합니다.`); continue; }
    const enabled = useRaw ? YES_IN[useRaw] : true;
    if (enabled == null) { errors.push(`${line}: 사용은 ‘예’ 또는 ‘아니오’ 여야 합니다.`); continue; }
    contacts.push({ scope, corpId, name: cell(r, '이름'), email: cell(r, '메일'), role, edition, enabled });
  }
  return { contacts, errors };
}

export { normalizeMailList, MAIL_LIST_MAX };
