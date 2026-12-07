// assetMailText.js — 특수 기능 '인프라 자산 주간 메일'(도구 키 asset-mail) 화면 규칙(순수).
// 서버 assetmail/rules.js 와 같은 판정이 필요한 것(주소 형식 · 허용 도메인 · 받는 사람 세기)은 **같은 입력으로 대조**한다(assetMailText.test.js — 번들 경계라 두 벌).
// 법인 = DataCenter(vCenter 여럿) · DataCenter 지정 없는 vCenter 는 혼자 한 법인 — id 는 'dc:<id>' · 'vc:<id>'(서버 rules.corpsOf). 담당자는 corpId 로 법인을 가리킨다.
// ⚠ 문구에 백틱 금지(BoldText 는 **강조** 만 해석) · 값 인용은 ‘ ’.

/** 보내지 않은 사유 — 서버 SKIP_CODES 와 1:1(테스트가 서버 소스에서 뽑아 대조). */
export const SKIP_TEXT = Object.freeze({
  'no-recipients': '받는 사람이 없습니다 — 담당자를 추가하거나 통합 관리자를 포함하세요.',
  'no-corps': '법인(DataCenter · vCenter)이 없습니다.',
  'mail-off': '메일 발송이 꺼져 있거나 SMTP 가 설정되지 않았습니다(설정 › 메일 발송).',
  'auth-stopped': 'SMTP 인증 실패로 자동 발송이 멈춘 상태입니다(설정 › 메일 발송).',
  unreadable: '설정 파일을 읽지 못해 보내지 않았습니다 — 서비스 점검에서 확인하십시오.',
  registry: '법인(DataCenter) 등록부를 읽지 못해 보내지 않았습니다 — 법인 구조를 지어내 보내지 않습니다.',
  'rate-limit': '시간당 메일 한도 때문에 일부를 보내지 못했습니다(설정 › 메일 발송의 시간당 한도).',
  oversize: '파일이 메일 첨부 상한보다 커서 뺐습니다.',
  'build-failed': '일부 법인의 파일을 만들지 못했습니다.',
  initial: '포탈이 막 시작해 첫 수집이 끝나지 않아 보내지 않았습니다(빈 목록을 보내지 않음).',
  restart: '포탈이 회차 도중 재시작돼 끊겼습니다(보낸 만큼만 나갔습니다).',
});
export const MISSED_TEXT = Object.freeze({
  down: '포탈이 꺼져 있던 동안의 회차(몰아서 보내지 않음)',
  late: '정한 시각보다 30분 넘게 늦게 확인(몰아서 보내지 않음)',
  clock: '서버 시계가 뒤로 감',
  'busy-restart': '다른 회차 · 내려받기가 돌던 중 포탈이 재시작돼 보내지 못함(몰아서 보내지 않음)',
  'busy-late': '다른 회차가 너무 오래 돌았거나 그 사이 다음 회차가 옴(몰아서 보내지 않음)',
  'schedule-changed': '다른 회차가 도는 동안 일정을 바꾸거나 꺼서 보내지 않음',
  initial: '포탈이 막 시작해 첫 수집을 기다리다 유예를 넘김(빈 목록을 보내지 않음)',
});
const BLOCKED_BY_TEXT = Object.freeze({ download: '압축 파일 내려받기', manual: '지금 보내기', run: '다른 회차' });
export const STATE_TEXT = Object.freeze({ sent: '보냄', partial: '일부 보냄', skipped: '생략', failed: '실패', missed: '놓침', aborted: '멈춤' });
export const STATE_TONE = Object.freeze({ sent: 'var(--green)', partial: 'var(--amber)', skipped: 'var(--amber)', failed: 'var(--red)', missed: 'var(--amber)', aborted: 'var(--amber)' });
export const EDITION_TEXT = Object.freeze({ admin: '관리자', normal: '일반' });
export const ROLE_TEXT = Object.freeze({ infra: '인프라', svc: '서비스' });
export const SCOPE_TEXT = Object.freeze({ all: '전체 법인', corp: '법인' });
export const DAY_LABELS = Object.freeze(['일', '월', '화', '수', '목', '금', '토']);
/** 진행 단계(서버 build.js BUILDER_KEYS) → 글자. */
export const STEP_TEXT = Object.freeze({
  vm: 'VM', host: '가상화 호스트', phys: '물리 서버', gpu: 'GPU', storage: '스토리지', network: '네트워크 장비', ipLedger: 'IP 대장',
  ipScan: 'IP 스캔', backup: '백업', checks: '만료 · 점검', changes: '주간 변경', power: '전력',
});

// 서버 isidu/mailRules.js EMAIL_RE 와 같은 규칙(테스트가 같은 입력으로 대조).
const EMAIL_RE = /^[A-Za-z0-9.!#$%&*+/=?^_{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+$/;
export const isEmail = (s) => typeof s === 'string' && s.length <= 254 && EMAIL_RE.test(s);

/** 요일 목록 → '월·수·금' / '매일' / '평일'(서버 isidu/digestRules.daysLabel 과 같은 글자). */
export function daysText(days) {
  const d = [...new Set((Array.isArray(days) ? days : []).filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))].sort((a, b) => a - b);
  if (d.length === 7) return '매일';
  if (d.join(',') === '1,2,3,4,5') return '평일';
  if (!d.length) return '요일 없음';
  return d.map((x) => DAY_LABELS[x]).join('·');
}

/** 허용 도메인(서버 rules.domainAllowed 와 같은 규칙 — 비었으면 모두 · 하위 도메인 허용). */
export function domainAllowed(email, allow) {
  const list = Array.isArray(allow) ? allow : [];
  if (!list.length) return true;
  const d = String(email || '').split('@').pop().toLowerCase();
  return list.some((x) => d === x || d.endsWith(`.${x}`));
}

/** 법인 고르기 글자 — 'corp-seoul · vCenter 2' / 장비만 있는 법인은 'vCenter 없음'. */
export function corpLabel(c) {
  if (!c) return '';
  const n = Number(c.vcenters);
  return `${c.name}${Number.isFinite(n) ? (n > 0 ? ` · vCenter ${n}` : ' · vCenter 없음') : ''}`;
}

/** 담당자 한 줄의 문제(화면이 저장 전에 칸 옆에 보인다 — 최종 판정은 서버). 없으면 ''. */
export function contactIssue(c, corpIds = null, allowDomains = []) {
  if (!c) return '형식 오류';
  const email = String(c.email || '').trim();
  if (!isEmail(email)) return '메일 주소 형식';
  if (!domainAllowed(email, allowDomains)) return '허용 도메인 밖';
  if (c.scope === 'corp' && !c.corpId) return '법인을 고르세요';
  if (c.scope === 'corp' && corpIds && !corpIds.has(c.corpId)) return '지금 없는 법인(지워졌거나 DataCenter 지정이 바뀜) — 보내지 않습니다';
  return '';
}

/**
 * 받는 사람 세기(서버 rules.planDeliveries 와 같은 규칙 — 주소는 화면에 이미 있다). 저장 전 화면 값으로 센다.
 *   vCenter 없는 법인(장비만 — corps[].vcenters === 0)은 그 법인 담당자가 있을 때만 보낸다.
 * @param {Array<{id:string, vcenters?:number}>} corps GET /tools/asset-mail 의 corps
 * @returns {{ corps:number, mails:number, summary:number, withoutOwn:number }}
 */
export function planCount(settings, corps, adminTo = 0) {
  const s = settings || {};
  const allow = s.allowDomains || [];
  // adminTo: 통합 관리자 주소의 도메인 목록(GET adminToDomains — 주소는 내려오지 않는다) 또는 수. 서버처럼 허용 도메인 밖은 세지 않는다(반증 2회차 N14).
  const adminToCount = Array.isArray(adminTo) ? adminTo.filter((d) => domainAllowed(`x@${d}`, allow)).length : (Number(adminTo) || 0);
  const list = (s.contacts || []).filter((c) => { const e = String(c.email || '').trim(); return c.enabled !== false && isEmail(e) && domainAllowed(e, allow); });
  const all = { admin: new Set(), normal: new Set() };
  for (const c of list) if (c.scope === 'all') all[c.edition === 'admin' ? 'admin' : 'normal'].add(c.email.trim().toLowerCase());
  const adminExtra = s.includeAdmin ? adminToCount : 0;
  let mails = 0; let n = 0; let withoutOwn = 0;
  for (const corp of corps || []) {
    const own = list.filter((c) => c.scope === 'corp' && c.corpId === corp.id);
    const hasVc = !Number.isFinite(Number(corp.vcenters)) || Number(corp.vcenters) > 0;
    if (!hasVc && !own.length) continue;
    if (!own.length) withoutOwn++;
    const admin = new Set([...own.filter((c) => c.edition === 'admin').map((c) => c.email.trim().toLowerCase()), ...all.admin]);
    const normal = new Set([...own.filter((c) => c.edition !== 'admin').map((c) => c.email.trim().toLowerCase()), ...all.normal].filter((a) => !admin.has(a)));
    const hasAdmin = admin.size > 0 || adminExtra > 0;
    if (hasAdmin || normal.size) { n++; mails += (hasAdmin ? 1 : 0) + (normal.size ? 1 : 0); }
  }
  const summary = all.admin.size + all.normal.size + adminExtra > 0 ? 1 : 0;
  return { corps: n, mails: mails + summary, summary, withoutOwn };
}

/** 허용 도메인 칸의 글 → 목록(저장할 때 · 셀 때 — 칸 글은 사람이 친 그대로 둔다: 칠 때마다 나눠 다시 합치면 쉼표 · 공백이 사라져 둘째 도메인을 칠 수 없었다 · 반증 2회차 N15). */
export const parseDomains = (text) => [...new Set(String(text || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];

/** 저장한 값과 화면 값이 다른가(바뀐 칸이 있으면 '지금 보내기' 를 잠근다 — 저장된 설정으로 보낸다). */
export function settingsDirty(form, saved) {
  if (!form || !saved) return false;
  const pick = (s) => JSON.stringify({ enabled: s.enabled, days: s.days, time: s.time, includeAdmin: s.includeAdmin, vmLive: s.vmLive, files: s.files,
    allowDomains: s.allowDomains, contacts: (s.contacts || []).map(({ id, scope, corpId, name, email, role, edition, enabled }) => ({ id, scope, corpId: scope === 'corp' ? corpId : '', name, email, role, edition, enabled: enabled !== false })) });
  return pick(form) !== pick(saved);
}

/** 새 담당자 줄(화면에서 추가 — id 는 서버가 정한다). */
export const newContact = (scope = 'corp', corpId = '') => ({ id: '', scope, corpId: scope === 'corp' ? corpId : '', name: '', email: '', role: 'infra', edition: 'normal', enabled: true });

/** 기록 한 줄의 설명. */
export function historyText(h) {
  if (!h) return '';
  if (h.state === 'missed') return MISSED_TEXT[h.code] || h.reason || '';
  if (h.state === 'skipped') return SKIP_TEXT[h.code] || h.reason || '';
  const parts = [];
  if (h.corps != null) parts.push(`법인 ${h.corps}곳`);
  if (h.mails != null) parts.push(`메일 ${h.mails}통`);
  if (h.failed) parts.push(`못 보냄 ${h.failed}통`);
  if (h.reason) parts.push(h.reason);
  return parts.join(' · ');
}

/** 진행 중 회차 글자. */
export function runningText(r) {
  if (!r) return '';
  const step = r.step ? ` › ${STEP_TEXT[r.step] || r.step}` : '';
  return `${r.kind === 'manual' ? '지금 보내기' : '예약 회차'} 진행 중 — 법인 ${r.done}/${r.total}${r.current ? ` (${r.current}${step})` : ''} · 보냄 ${r.sent}통${r.failed ? ` · 못 보냄 ${r.failed}통` : ''}${r.waiting ? ' · 시간당 메일 한도 때문에 기다리는 중' : ''}`;
}

/**
 * 막힌 회차 안내(반증 6회차 G2 · 8회차 재설계) — 서버 전망(outlook — 틱과 같은 판정)대로만 말한다. 상한(until)은 서버 값(숫자를 박지 않는다).
 * @param {{slot:number, by?:string, until?:number, outlook?:'wait'|'send'|'initial'|'miss'|'clock', code?:string}|null} b 상태 응답 blocked
 */
export function blockedText(b, offsetMin = 540) {
  if (!b) return '';
  const by = BLOCKED_BY_TEXT[b.by] || BLOCKED_BY_TEXT.run;
  const at = slotText(b.slot, offsetMin);
  if (b.outlook === 'wait') return `${at} 예약 회차가 ${by} 때문에 기다리는 중입니다 — 끝나면 곧바로 보냅니다(${slotText(b.until, offsetMin)} 까지 · 그 뒤로 넘기거나 그 사이 일정을 바꾸면 보내지 않고 기록에 남깁니다).`;
  if (b.outlook === 'send') return `${at} 예약 회차 — 막았던 일이 끝나 곧 보냅니다.`;
  if (b.outlook === 'initial') return `${at} 예약 회차 — 포탈이 막 시작해 첫 수집이 끝나기를 기다립니다(회차 유예 안에 끝나면 보내고, 넘기면 놓침으로 기록합니다).`;
  if (b.outlook === 'miss') return `${at} 예약 회차는 보내지 않고 놓침으로 기록합니다(${MISSED_TEXT[b.code] || '사유는 기록 참고'}).`;
  if (b.outlook === 'clock') return `${at} 예약 회차는 서버 시계가 그 시각 앞으로 돌아가 있어, 그 시각이 다시 오면 보냅니다.`;
  return '';
}
/** 상태를 다시 읽을 때인가 — 도는 중이거나 막힌 회차가 곧 바뀔 때(wait · send · initial · miss — 다음 틱 · 바쁜 일 · 첫 수집이 끝날 때 바뀐다). 시계 역행(clock)은 읽지 않는다. */
export const watchingStatus = (st) => !!st?.running || ['wait', 'send', 'initial', 'miss'].includes(st?.blocked?.outlook);

/** 시각(epoch ms) → 'YYYY-MM-DD HH:MM'(포탈 시각 — offsetMin). */
export function slotText(ms, offsetMin = 540) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return new Date(n + offsetMin * 60_000).toISOString().slice(0, 16).replace('T', ' ');
}
