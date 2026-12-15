/**
 * storageLinkMailText.js — 설정 › 스토리지 수집 주기의 '생존 확인 · 끊김 메일 · 수집 실패 메일' 구역 문구 · 폼 변환(순수, v3.90.0).
 *
 * 생존 확인(주기 · 연속 실패 · 끊김 메일)은 포탈 서비스 상태 모니터링 설정이 진실이다 — 이 구역은 그 값을 **읽어 보이고** 그 설정 화면으로 보낸다(두 곳에서 고치게 두지 않는다).
 * 수집 실패 메일(storage/collectMail.js)의 설정만 이 구역에서 읽고 쓴다. 범위 · 기본값은 서버 응답(limits · defaults)을 따른다(숫자를 박지 않는다).
 */
import { intervalText } from './tools/svcStatusText.js';
import { numOrNull } from '../numOrNull.js';

const t = (v) => String(v ?? '').trim();

/** 서버 설정 → 폼(받는 사람은 줄바꿈 글자). */
export function formOf(s = {}) {
  return { enabled: s.enabled !== false, after: numOrNull(s.after) ?? '', recovery: s.recovery !== false, includeAdmin: s.includeAdmin !== false, to: (Array.isArray(s.to) ? s.to : []).join('\n') };
}

/** 폼 → 저장 본문. 받는 사람은 쉼표 · 세미콜론 · 줄바꿈으로 나눈다(형식 검사 · 상한은 서버가 400 으로). 횟수 빈 칸은 보내지 않는다(현재 값 유지). */
export function bodyOf(f = {}) {
  const to = t(f.to).split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  const after = numOrNull(f.after);
  return { enabled: !!f.enabled, recovery: !!f.recovery, includeAdmin: !!f.includeAdmin, to, ...(after != null ? { after } : {}) };
}

/** 횟수 선택지(서버 범위). */
export function afterOptions(limits = {}) {
  const l = limits?.after || {};
  const min = numOrNull(l.min) ?? 1; const max = numOrNull(l.max) ?? min;
  const out = [];
  for (let i = min; i <= max && out.length < 50; i += 1) out.push(i);
  return out;
}

/** 생존 확인 요약 한 줄(서비스 상태 설정 값). 못 읽으면 그 사실. */
export function svcSummaryText(svc) {
  if (!svc) return '포탈 서비스 상태 모니터링 설정을 읽지 못했습니다.';
  if (svc.enabled === false) return '측정이 꺼져 있습니다 — 장비가 살아 있는지 확인하지 않고, 끊김 메일도 나가지 않습니다.';
  if (svc.storageOn === false) return '스토리지 측정이 꺼져 있습니다(다른 종류만 잽니다) — 스토리지 끊김을 알 수 없습니다.';
  const every = intervalText(svc.intervalMs);
  const n = numOrNull(svc.failThreshold);
  const mail = svc.alertsDown === false ? '끊김 메일은 꺼져 있습니다' : '끊기면 메일을 보냅니다';
  return `${every}마다 등록된 주소:포트에 TCP 로 접속해 보고${n != null ? ` ${n}회 연달아 실패하면` : ''} 끊김으로 봅니다 · ${mail}.`;
}

/** 마지막 틱이 보내지 않은 까닭(서버 정책 코드) → 사람 말(5축 점검 #8 — 코드를 그대로 보이지 않는다). 모르는 코드는 그대로. */
export const POLICY_TEXT = Object.freeze({
  off: '포탈 메일 발송이 꺼져 있음', 'no-smtp': 'SMTP 서버 미설정', 'kind-off': '이 메일 종류가 꺼져 있음', 'no-recipients': '받는 사람 없음',
  demo: '데모 모드 — 보내지 않음', 'settings-off': '이 메일이 꺼져 있음',
});
export function policyText(code) { const k = t(code); return Object.hasOwn(POLICY_TEXT, k) ? POLICY_TEXT[k] : k; }

/** 수집 실패 메일이 실제로 나가는가 — 메일 설정 · 받는 사람 상태를 한 줄로. */
export function mailStateText(p = {}) {
  const m = p.mail;
  if (!m) return { tone: 'amber', text: '메일 설정을 읽지 못했습니다 — 보낼 수 있는지 알 수 없습니다.' };
  if (!m.enabled) return { tone: 'amber', text: '포탈 메일 발송이 꺼져 있습니다(설정 › 메일 발송) — 저장해도 메일은 나가지 않습니다.' };
  if (!m.smtp) return { tone: 'amber', text: 'SMTP 서버가 설정되지 않았습니다(설정 › 메일 발송).' };
  if (m.kindOff) return { tone: 'amber', text: '메일 발송 설정에서 ‘스토리지 수집 실패’ 종류가 꺼져 있습니다.' };
  const admin = Array.isArray(p.adminTo) ? p.adminTo.length : 0;
  const extra = Array.isArray(p.settings?.to) ? p.settings.to.length : 0;
  const inc = p.settings?.includeAdmin !== false;
  if (!(inc ? admin : 0) && !extra) return { tone: 'amber', text: '받는 사람이 없습니다 — 관리자 받는 사람(메일 발송 설정의 기본 · 종류별 받는 사람)이 비어 있고 추가 받는 사람도 없습니다.' };
  return { tone: 'green', text: `받는 사람: ${inc ? `관리자 ${admin}명` : '관리자 제외'}${extra ? ` + 추가 ${extra}명` : ''}.` };
}
