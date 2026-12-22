/**
 * bmOnboardText.js — 7b단계 서버 등록 · SSH 키 저장소 · 누락 점검 화면 문구(순수 · vitest).
 * ⚠ 판정은 서버가 한다(분석 행의 action · code · reason · warnings · 누락 점검 bucket) — 여기는 표시 이름 · 숫자 꼴만. 서버 판정을 복제하지 않는다.
 */
import { toCsv } from '../../util/csv.js';
import { agoText } from './relTime.js';
import { droppedSecretKeys, keyLabel } from '../droppedSecretText.js';

export const ACTION_TEXT = Object.freeze({ new: '신규', update: '갱신', unchanged: '변화 없음', reject: '거부' });
export const ACTION_TONE = Object.freeze({ new: 'ok', update: 'info', unchanged: 'muted', reject: 'bad' });
export const BUCKET_TEXT = Object.freeze({
  both: '둘 다(OS + iDRAC)', os: 'OS 만', idrac: 'iDRAC 만', none: '없음', unassigned: '미귀속', unknown: '모름(수집 기록 없음)',
  untracked: 'OS 만 — 성능 수집 안 됨',
});
export const BUCKET_ORDER = Object.freeze(['both', 'os', 'idrac', 'none', 'unassigned', 'unknown', 'untracked']);
/** 누락 점검 사유 code → 문구(서버 NO_PATH_REASON 의 짧은 꼴 — 모르는 code 는 그대로). */
export const MISS_REASON_TEXT = Object.freeze({
  'no-record': '아직 수집 기록이 없습니다(등록 직후이거나 주기가 돌지 않음)',
  'edge-no-record': '엣지 보관분에 이 서버 기록이 없습니다',
  'registry-only': 'OS 계정 등록부에만 있습니다 — 이 노드 함대(iDRAC · vCenter)에 없어 성능 수집 대상이 아닙니다(디스크 용량만)',
  unassigned: '법인 귀속 없음 — 기본 제외',
  'corp-off': '이 법인은 수집을 켜지 않음',
  'no-idrac': 'iDRAC 등록 없음',
  'no-idrac-cred': 'iDRAC 계정 없음',
  'no-os-cred': 'OS 계정 없음',
  'both-off': 'iDRAC · OS 수집이 모두 꺼짐',
  'os-ambiguous': 'OS 등록을 하나로 못 정함(같은 이름 · 주소 등록이 여럿이거나 법인 미지정) — 법인 미지정이면 CSV 로 그 서버의 corp(법인)를 적어 올리고, 같은 법인에 이름이 같은 등록이 여럿이면 베어메탈 스토리지에서 한쪽을 지우거나 이름을 바꾸면 풀립니다',   // 2차 재확인 G3
  'os-foreign': 'OS 등록이 다른 법인으로 지정돼 있어 쓰지 않음 — 법인이 잘못 적혔으면 CSV 로 맞는 corp 를 적어 올립니다',
  // 1회차 점검 D3 · D4
  'idrac-disabled': 'iDRAC 등록이 ‘사용 안 함’ 이라 쓰지 않음 — CSV 로 그 서버의 enabled=true 를 적어 올리면 풀립니다',
  'os-disabled': 'OS 계정 등록이 ‘사용 안 함’ 이라 쓰지 않음 — 특수 기능 › 베어메탈 스토리지에서 켜면 풀립니다',
  'os-edge': 'OS 계정 등록이 엣지 지정이라 이 노드에서는 접속하지 않음 — 그 엣지 포탈에 OS 등록이 있어야 수집',
  'key-conflict': '식별 키가 이 노드의 다른 서버와 겹쳐 수집하지 않음(값이 섞이지 않게) — CSV 로 그 서버의 service_tag 를 적어 올리면 풀립니다',   // 다음 점검 ①
  'edge-name-clash': '엣지 이름이 다른 수집 서버의 id · 이름과 겹쳐 그 엣지 보관분을 이름으로 가릴 수 없음 — 모름(수집 서버 이름을 서로 다르게 바꾸면 풀립니다)',   // 재확인 R1
  'remote-collector-unknown': '원격 수집 서버(엣지)가 맡은 서버인데 그 수집 서버의 이름을 등록부에서 확인하지 못함(등록부 못 읽음 · 등록부에 없음 · 이름이 빈 등록) — 어느 엣지인지 몰라 모름으로 둡니다',   // v2.961 · 반증 의심 2
});
export const KEY_STATUS_TEXT = Object.freeze({ active: '사용', retired: '퇴역(회전됨)' });
export const ACCOUNT_KIND_TEXT = Object.freeze({ os: 'OS(SSH)', idrac: 'iDRAC' });

/** 모르는 수(null)는 '—'(0 으로 보이지 않는다). */
export const numOr = (v) => (Number.isFinite(v) ? Number(v).toLocaleString() : '—');

/** 분석 요약 칩 — 서버 summary 그대로(경고는 신규 · 갱신 중 경고가 붙은 행 수). */
export function summaryChips(s = {}) {
  return [
    { k: 'new', label: '신규', n: s.new, tone: 'ok' },
    { k: 'update', label: '갱신', n: s.update, tone: 'info' },
    { k: 'warn', label: '경고', n: s.warn, tone: 'warn' },
    { k: 'reject', label: '거부', n: s.reject, tone: 'bad' },
    { k: 'unchanged', label: '변화 없음', n: s.unchanged, tone: 'muted' },
  ].map((c) => ({ ...c, text: `${c.label} ${numOr(c.n)}` }));
}

/** 적용할 행이 있나(신규 · 갱신). */
export const applicable = (summary) => (Number(summary?.new) || 0) + (Number(summary?.update) || 0) > 0;

/**
 * 엣지 배포 반영 상태 — 중앙 기록(인메모리)이 없으면 '모름'(재시작 직후).
 * 결정(76~105 남긴 것 · 2026-11-20) A3: 마지막 인출에서 엣지가 적용 상태 파일을 **읽지 못했다고 알렸으면**(서버 stateUnread 엄격한 true) '대기' 대신 그 사유 —
 *   엣지는 읽힐 때까지 배포를 적용하지 않는다. 칸이 없거나 거짓(옛 엣지 · 읽히는 엣지)이면 예전 그대로. 마지막 인출 시각을 함께 보인다(인출이 멈춘 엣지의 옛 기록일 수 있다).
 */
export function edgeSyncText(a = {}, now = Date.now()) {
  if (!a.pulledAt) return { tone: 'muted', text: '모름 — 이 엣지가 중앙 재시작 뒤 아직 받으러 오지 않았습니다' };
  if (a.stateUnread === true) return { tone: 'bad', text: `엣지가 적용 상태 파일을 읽지 못함(권한 · 디스크 확인) — 읽힐 때까지 배포를 적용하지 않습니다 · 마지막 인출 ${agoText(a.pulledAt, now)}` };
  // 69회차 R69W-1: 거부가 있는데 초록 '반영됨' 만 보이면 어디에도 등록되지 않은 서버가 정상으로 읽힌다(수를 모르면 예전 문구)
  if (a.inSync === true && Number.isFinite(a.applied?.rejected) && a.applied.rejected > 0) return { tone: 'bad', text: `반영됨 — ${numOr(a.applied.rejected)}행은 엣지가 거부했습니다(엣지 포탈에서 확인)` };
  if (a.inSync === true) return { tone: 'ok', text: '반영됨' };
  return { tone: 'warn', text: '대기 — 엣지가 다음 인출에서 반영합니다(계속 이 상태면 엣지 포탈의 이 화면에서 까닭을 확인하세요)' };
}

/** 중앙 등록 되살리기 결과 한 줄 — 넣지 않은 것 · 계층 승인을 다시 받아야 하는 것(70회차 R70S-5)을 함께 말한다. */
export function restoredText(name, r = {}) {
  if (r?.skipped && !r?.os && !r?.idrac) return `넣지 않았습니다 — ${name} 은(는) 이미 중앙에 등록되어 있습니다(같은 서버이거나 같은 법인의 같은 주소 — 지금 등록을 그대로 두고 보관만 지웠습니다)`;   // 70회차 R70W-1
  const extra = [r?.skipped ? `이미 중앙에 등록된 ${numOr(r.skipped)}건은 넣지 않았습니다` : '', r?.inheritAsleep ? `계층 지정 키 · 계정으로 접속하던 ${numOr(r.inheritAsleep)}대는 서버 접속 화면에서 다시 승인해야 접속합니다` : '',
    r?.twins ? '같은 법인에 이름이 같은 다른 서버가 이미 있습니다 — 한쪽의 이름을 바꾸세요' : ''].filter(Boolean);   // 73회차 R73L-2: 예전에는 앞 서버를 버리고 ‘이미 등록되어 있습니다’ 라고 했다
  return `되살렸습니다 — ${name}${extra.length ? `(${extra.join(' · ')})` : ''}`;
}

/**
 * 이동을 취소해 **저절로** 되살린 서버들의 결과(74회차 R74W-5 — 예전에는 손으로 되살릴 때만 말했다: 이미 등록되어 넣지 않은 것 · 이름이 겹친 것이 화면 어디에도 없었다).
 * 문장은 손으로 되살릴 때와 같은 함수(`restoredText`). **사람이 할 일이 있는 것부터**(넣지 않음 · 이름 겹침 · 다시 승인), 같은 무리 안에서는 새것부터 max 줄까지(75회차 R75W-1 — 예전에는 뒤에 있으면
 * 수로만 말했다). 나머지는 감사 로그에 서버마다 이름이 남는다(`routes/central/storageRoutes.js` — 20대씩).
 */
export function autoRestoredLines(list = [], now = Date.now(), max = 5) {
  const todo = (x) => !!(x?.skipped || x?.twins || x?.inheritAsleep); const all = Array.isArray(list) ? list : []; const l = [...all.filter(todo), ...all.filter((x) => !todo(x))];
  const more = l.slice(max).filter(todo).length;
  const lines = l.slice(0, max).map((x) => `${agoText(x.at, now)}${x.agent ? ` · ${x.agent}` : ''} — ${restoredText(x.name, x)}`);
  return l.length > max ? [...lines, `그 밖에 ${numOr(l.length - max)}대(${more ? `그중 확인할 것 ${numOr(more)}대 — ` : ''}모두 감사 로그에 있습니다)`] : lines;
}

/** 요청 실패의 까닭 한 줄 — 서버가 준 사유가 먼저. */
export const errText = (e) => e?.body?.reason || e?.message || String(e);

/** 배포에서 뺄 때 묻는 말 — 보관 중인 중앙 등록이 있으면 그것이 어떻게 되는지도 말한다. */
export function edgeRemoveAsk(agent, name, held = []) {
  const k = String(name || '').toLowerCase();
  return `${agent} 배포 목록에서 서버를 뺍니다(${name}) — 엣지가 다음 인출에서 자기가 만든 등록을 지웁니다.${(held || []).some((h) => String(h?.name || '').toLowerCase() === k) ? ' 보관 중인 중앙 등록은 엣지가 반영한 뒤 되살립니다.' : ''}`;
}

/** 보관 되살리기 한 번 — 묻고 · 부르고 · 결과를 한 줄로. 취소했으면 null(부르지 않는다). 실패를 성공으로 말하지 않는다(70회차 R70W-9 — 화면 안에 있어 시험이 없었다). */
export async function restoreHeldFlow(name, { ask, post }) {
  if (!ask(`${name} 의 중앙 등록을 되살립니다 — 엣지가 아직 이 서버를 수집하고 있으면 두 곳이 같은 서버를 엽니다.`)) return null;
  try { const r = await post(name); return r?.ok === false ? `되살리지 못했습니다(${name}) — ${r.reason || r.code || '까닭을 받지 못했습니다'}` : restoredText(name, r); }
  catch (e) { return `되살리지 못했습니다(${name}) — ${errText(e)}`; }
}

/** 되살리는 중인 이름들에 하나를 넣거나(on) 뺀 **새 집합**(72회차 R72W-3 — 이름을 하나만 기억해, 두 서버를 잇달아 누르면 먼저 누른 서버의 잠금이 풀렸다). */
export function busyNames(set, name, on) { const n = new Set(set); if (on) n.add(name); else n.delete(name); return n; }

/** 엣지 포탈: 중앙이 보낸 서버 등록을 받은 결과 한 줄(69회차 R69W-1 — 중앙 화면이 '엣지 포탈에서 확인' 이라고 말한다). 받은 적이 없으면 null(절을 그리지 않는다). */
export function edgeReceivedText(r = null) {
  if (!r) return null;
  if (r.unread === true) return { tone: 'bad', text: '받은 결과(bm-onboard-applied.json)를 읽지 못했습니다 — 몇 행을 거부했는지 모릅니다(권한 · 디스크 확인).' };
  const counts = `적용 ${numOr(r.applied)} · 거부 ${numOr(r.rejected)} · 지움 ${numOr(r.removed)}`;
  // 70회차 R70L-5: 실패한 적용을 앞 판의 수로 덮어 '방금 성공' 처럼 보이지 않게 — 실패는 실패라고 말하고, 수는 끝까지 적용한 판의 것이라고 적는다
  if (r.error) return { tone: 'bad', at: r.failedAt || null, text: `마지막 적용이 끝나지 않았습니다 — ${r.error}`, prev: r.at ? `끝까지 적용한 마지막 결과: ${counts}` : '' };
  if (!r.at) return null;
  const rej = Number.isFinite(r.rejected) ? r.rejected : null;
  return { tone: rej === null ? 'warn' : rej > 0 ? 'bad' : 'ok', text: counts };
}

/**
 * 69회차 R69W-1: 엣지로 옮기는 중인 중앙 항목(보관) 한 대의 상태 — 판정은 서버(settleHold)가 한다. 여기는 지금 무엇을 기다리는지 말할 뿐이다.
 * @param {object} h  서버 held 항목 { name, agent, onRow, os, idrac }
 * @param {object[]} agents  같은 응답의 엣지 목록(반영 상태 · 거부 수)
 */
export function heldStateText(h = {}, agents = []) {
  const a = (Array.isArray(agents) ? agents : []).find((x) => String(x?.agent || '').toLowerCase() === String(h.agent || '').toLowerCase());
  const rej = a?.applied?.rejected;
  if (h.onRow !== true) return { tone: 'warn', text: '배포에서 뺐습니다 — 엣지가 반영하면 중앙 등록으로 되살립니다', canRestore: true };
  if (a?.inSync === true && Number.isFinite(rej) && rej > 0) return { tone: 'bad', text: `엣지가 이 배포에서 ${numOr(rej)}행을 거부했습니다(어느 행인지는 엣지 포탈에서 확인) — 거부가 0건이 될 때까지 지우지 않습니다`, canRestore: false };
  return { tone: 'muted', text: '엣지가 거부 0건으로 반영하면 지웁니다', canRestore: false };
}

/**
 * 엣지 배포 행의 공통 계정 · 키 칸(v2.954 점검 A-4). 범위 계정에는 서버가 이름 대신 '있는지(true/false)' 만 준다 —
 * 불리언을 그대로 이으면 'true · true' 가 된다. 이름이면 이름, true 면 '종류 지정됨', 없으면 뺀다.
 */
export function edgeCredText(r = {}) {
  const part = (v, label) => (v === true ? `${label} 지정됨` : (typeof v === 'string' && v ? v : ''));
  return [part(r.idracCred, 'iDRAC 계정'), part(r.osCred, 'OS 계정'), part(r.osKey, 'SSH 키')].filter(Boolean).join(' · ') || '—';
}

/** 지문 줄임(화면 폭) — 전체는 title. */
export const shortFp = (fp) => { const s = String(fp || ''); return s.length > 28 ? `${s.slice(0, 18)}…${s.slice(-6)}` : s; };

/** 날짜(YYYY-MM-DD) — ms 가 아니면 '—'. */
export function ymd(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const d = new Date(ms);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** ArrayBuffer → base64(업로드 본문). 큰 파일도 호출 스택을 넘지 않게 조각으로. */
export function bufToBase64(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** 누락 점검 제안 → 등록 CSV(템플릿 열 순서 · 수식 가드). 사람이 고쳐 올린다(자동 등록 없음). */
export const TEMPLATE_COLUMNS = Object.freeze(['name', 'corp', 'idrac_host', 'idrac_cred', 'service_tag', 'os_host', 'os_port', 'os_cred', 'os_key',
  'collect_via', 'class', 'purposes', 'role', 'mounts', 'switch_port', 'enabled', 'note']);
export function suggestCsv(rows = []) {
  const body = [TEMPLATE_COLUMNS.slice()];
  for (const r of rows) {
    if (!r?.suggest) continue;
    const s = r.suggest;
    body.push(TEMPLATE_COLUMNS.map((c) => (c === 'service_tag' ? s.service_tag : s[c]) ?? ''));
  }
  return `﻿${toCsv(body)}\r\n`;
}

/**
 * 키 회전 결과 한 줄(4회차 점검 D1) — 서버가 판정한 경고(warnings — 새 키로 막히는 수집 기능)를 문구 그대로 붙이고 그때는 주의 색으로.
 *   판정은 서버(refs.rotateKey — keyPlacementIssue)다. 여기는 이어 붙이기만 한다.
 */
export function rotateResultText(r = {}) {
  const servers = Array.isArray(r.servers) ? r.servers.length : 0;
  const warn = (Array.isArray(r.warnings) ? r.warnings : []).map((w) => (typeof w?.text === 'string' ? w.text : '')).filter(Boolean).join(' ');
  const base = `회전했습니다 — 서버 ${servers}대 · 공통 계정 ${numOr(r.accounts)}개가 새 키를 씁니다.${Number.isFinite(r.moving) && r.moving > 0 ? ` 엣지로 옮기는 중인 서버 ${numOr(r.moving)}대의 보관 항목도 새 키로 바꿨습니다.` : ''}${r.retestAdvised ? ' 서버마다 ‘연결 시험’ 을 다시 하세요(자동 재시험 없음).' : ''}`;
  return warn ? { text: `${base} 주의: ${warn}`, tone: 'warn' } : { text: base, tone: 'ok' };
}

/**
 * 공통 계정 저장 결과 한 줄(71회차 R71W-6 — 화면에서 뗐다. 화면 안에 있어 사본 대수 문구에 시험이 없었다). 대수는 서버가 센다(refs.idracCopyCounts):
 *   `copiesStale` — 이 계정과 다른 비밀번호 사본(다시 적용해야 들어간다 — 주의 색) · `copiesOwn` — 그 서버만 따로 바꾼 비밀번호(그대로 둔다 — 알리기만) ·
 *   `copiesMoving` — 엣지로 옮기는 중(보관)인 옛 사본(지금 다시 적용해도 들어가지 않는다 — 되살린 뒤에 할 일을 말한다 · 72회차 R72W-1).
 */
export function accountSavedText(r = {}) {
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const dropped = droppedSecretKeys(r).map(keyLabel);
  const text = `저장했습니다 — ${r.account?.name || ''}${dropped.length ? ` (법인 · 계정명이 바뀌어 잇지 않았습니다: ${dropped.join(' · ')} — 다시 입력하세요)` : ''}`
    + `${n(r.copiesStale) ? ` · iDRAC ${n(r.copiesStale)}대에 이 계정과 다른 비밀번호 사본이 있습니다 — 이 포탈에 같은 CSV 를 다시 적용해야 이 비밀번호가 들어갑니다(설정 소유자)` : ''}`
    + `${n(r.copiesMoving) ? ` · 엣지로 옮기는 중인 iDRAC ${n(r.copiesMoving)}대의 보관 항목은 옛 비밀번호입니다 — 지금 다시 적용해도 바뀌지 않으니, 중앙으로 되살리면 그 뒤에 같은 CSV 를 다시 적용하세요` : ''}`
    + `${n(r.copiesOwn) ? ` · iDRAC ${n(r.copiesOwn)}대는 이 계정과 따로 바꾼 비밀번호라 그대로 둡니다` : ''}`;
  return { text, tone: dropped.length || n(r.copiesStale) || n(r.copiesMoving) ? 'warn' : 'ok' };
}

/** 적용이 멈춘 단계의 화면 이름(서버 onboardRun.js 의 fail 이 보내는 값 — 시험이 소스와 대조한다 · 72회차 R72M-2: 내부 이름이 그대로 나왔다). */
export const STEP_TEXT = Object.freeze({
  hold: '중앙 등록 보관', edge: '엣지 배포 목록', os: 'OS 등록', idrac: 'iDRAC 등록', 'idrac-remove': '엣지로 옮긴 iDRAC 등록 빼기', tags: '분류 · 용도', seal: '비밀번호 봉인', write: '파일 쓰기', 'idrac-copies': '공통 iDRAC 계정의 사용처 기록',
});
/** 적용이 끊겼을 때의 한 줄 — 어디까지 저장했는지(부분 적용 · 멈춘 단계)를 뺀 말이 되지 않게(72회차 R72W-5: 화면 안에 있어 시험이 없었다). */
export const applyFailText = (fileName, e) => `적용하지 못했습니다(${fileName}) — ${errText(e)}${e?.body?.partial ? ` · 부분 적용(멈춘 곳: ${STEP_TEXT[e.body.step] || e.body.step || '모름'}) — 스냅샷으로 되돌릴 수 있습니다` : ''}`;

/**
 * 적용 결과 한 줄(68회차 R68W-2 — 화면에서 뗐다). 서버 `onboardRun.applyOnboard` 의 applied 를 그대로 잇는다:
 *   · `idracCredDropped` — iDRAC 주소가 바뀌어 저장 비밀번호를 버린 항목 수(예전에는 응답에 없고 화면도 '적용했습니다' 만 말했다 — 폴러는 조용히 뺀다)
 *   · `idracSkipped` — 등록부가 받지 않은 iDRAC 행 수(예전에도 응답에는 있었지만 화면에 나오지 않았다)
 *   둘 중 하나라도 있으면 주의 색이다. 어느 파일의 결과인지도 말한다(71회차 R71W-5).
 */
export function applyResultText(r = {}, fileName = '') {
  const a = r && typeof r.applied === 'object' && r.applied ? r.applied : {};
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  if (r?.nothing) return { text: `적용할 행이 없습니다${n(a.blocked) ? `(쓸 수 없는 값과 겹쳐 막은 행 ${n(a.blocked)})` : ''}.`, tone: n(a.blocked) ? 'warn' : 'ok' };
  const extra = [
    n(a.blocked) ? `쓸 수 없는 값과 겹쳐 막은 행 ${n(a.blocked)}` : '',
    n(a.idracSkipped) ? `iDRAC 등록부가 받지 않은 행 ${n(a.idracSkipped)}` : '',
  ].filter(Boolean).map((x) => ` · ${x}`).join('');
  const dropped = n(a.idracCredDropped)
    ? ` 주의: iDRAC 주소가 바뀐 ${n(a.idracCredDropped)}대는 저장된 iDRAC 비밀번호를 잇지 않았습니다 — 그 서버의 행에 idrac_cred(공통 계정 이름)를 적어 다시 올려야 수집합니다.`
    : '';
  // 69회차 R69W-2: OS 접속처가 바뀌어 저장된 비밀번호 · 키 · 공통 계정 지정을 버린 항목 수(iDRAC 쪽과 같은 뜻)
  const osDropped = n(a.osCredDropped)
    ? ` 주의: OS 접속처(주소 · 포트 · 계정)가 바뀐 ${n(a.osCredDropped)}대는 저장된 비밀번호 · SSH 키 · 공통 계정 지정을 잇지 않았습니다 — 계정을 다시 정해야 OS 수집을 합니다.`
    : '';
  // 69회차 R69W-1: 엣지로 옮긴 중앙 항목은 지우지 않고 보관한다(엣지 배포 목록에서 확인)
  const held = n(a.held) ? ` 엣지로 옮긴 ${n(a.held)}대의 중앙 등록은 보관 중입니다 — 엣지가 거부 0건으로 반영하면 지웁니다(엣지 배포 목록에서 확인).` : '';
  const text = `적용했습니다${fileName ? `(${fileName})` : ''} — OS ${numOr(a.os)} · iDRAC ${numOr(a.idrac)} · 엣지 배포 ${numOr(a.edge)} · 중앙에서 뺌 ${numOr(a.removed)}${n(a.tags) ? ` · 태그 ${n(a.tags)}` : ''}${extra}(직전 등록부 스냅샷: 설정 폴더 onboard-prev).${dropped}${osDropped}${held}`;
  return { text, tone: n(a.blocked) || n(a.idracSkipped) || n(a.idracCredDropped) || n(a.osCredDropped) ? 'warn' : 'ok' };
}

/** 분석 행의 사유 · 경고 한 칸(서버 문구 그대로). */
export function rowNote(r = {}) {
  if (r.action === 'reject') return r.reason || '거부';
  return (r.warnings || []).map((w) => w.text).join(' / ');
}

/** 이 계정이 키 · 공통 계정을 관리할 수 있나(설정 소유자 등급) — 서버가 다시 막는다. */
export function canManageKeys(u, isAdmin) {
  if (!isAdmin) return false;
  return u?.settingsOwnerTier === true || u?.name === 'Anonymous';
}

/**
 * 수집 건강 법인 행의 RTT 한 줄(7b — 중앙 직접 수집 법인만 서버가 싣는다). 서버의 rttHigh 를 그대로 쓴다(기준 800ms 를 화면이 다시 판정하지 않는다).
 * @returns {{text:string, tone:string}|null}  RTT 칸이 없는 행(엣지 · 엣지 노드)은 null
 */
export function rttLine(r = {}) {
  if (!r || !Object.hasOwn(r, 'rttHigh')) return null;
  if (r.rttHigh === true) return { text: `중앙 직접 · RTT ${numOr(r.rttMs)}ms — 엣지 수집 권장`, tone: 'warn' };
  if (r.rttHigh === false) return { text: `중앙 직접 · RTT ${numOr(r.rttMs)}ms`, tone: 'muted' };
  return { text: '중앙 직접 · RTT 모름(핑 값 없음)', tone: 'muted' };
}

/** 호스트키 정책 안내(감사 H-1 권고 ② 를 이번에 하지 않은 대신 정직하게 밝힌다). */
export const HOSTKEY_OBSERVE_NOTE = '호스트키 정책이 observe(업그레이드 설치 기본)면 첫 접속에 지문 승인 없이 이 자격으로 접속합니다 — enforce 로 두면 설정 › 장비 신뢰에서 지문을 승인한 뒤에만 보냅니다.';

/** 기존 서버 등록부 항목 → 인증 선택 값('' · key:<id> · acc:<id>). */
export function authChoiceOf(c) {
  if (!c) return '';
  if (c.keyRef) return `key:${c.keyRef}`;
  if (c.credRef) return `acc:${c.credRef}`;
  return '';
}
/**
 * 6회차 B4 — bm-storage 서버 폼의 인증 드롭다운 목록. 판정은 서버(GET /tools/bm-storage/auth-choices — 저장과 같은 bmPlacementIssue)의 selectable 그대로다.
 *   고를 수 있는 것과 지금 설정(current — 맞지 않아도 남긴다 · fit:false)만 싣고, 뺀 수와 법인 귀속 없음을 안내에 쓴다. 응답을 못 읽으면 목록을 비우고 error.
 */
export function authChoicesView(r) {
  if (!r || r.ok !== true) return { keys: [], accounts: [], hidden: 0, corpless: false, error: true };
  const pick = (l) => (Array.isArray(l) ? l : []).filter((x) => x && (x.selectable === true || x.current === true)).map((x) => ({ ...x, fit: x.selectable === true }));
  const all = [...(Array.isArray(r.keys) ? r.keys : []), ...(Array.isArray(r.accounts) ? r.accounts : [])];
  return { keys: pick(r.keys), accounts: pick(r.accounts), hidden: all.filter((x) => x && x.selectable !== true && x.current !== true).length, corpless: r.corpless === true, error: false };
}
/** 드롭다운 아래 안내 한 줄(빼낸 것이 있을 때 · 못 읽었을 때). 없으면 ''. */
export function authChoicesNote(v = {}) {
  if (v.error) return '이 서버에 쓸 수 있는 키 · 공통 계정 목록을 읽지 못했습니다 — 개별 비밀번호만 고를 수 있습니다.';
  if (!v.hidden) return '';
  const base = `이 서버에 쓸 수 없는 키 · 공통 계정 ${v.hidden}개는 목록에서 뺐습니다(키 폴더 · 계정 법인이 이 서버와 맞지 않음).`;
  return v.corpless ? `${base} 이 서버는 법인 귀속이 없어 법인 폴더 키를 쓸 수 없습니다 — 법인 폴더 키는 서버 등록(CSV)에서 법인을 정한 뒤 고르세요.` : base;
}

/** 인증 선택 → 저장 본문의 참조 칸(바뀌지 않으면 보내지 않는다 — 서버가 '묶음' 으로 보지 않게). */
export function authBodyOf(choice = '', c = null) {
  const cur = authChoiceOf(c);
  if ((choice || '') === cur) return {};
  if (!choice) return { keyRef: '', credRef: '' };
  if (choice.startsWith('key:')) return { keyRef: choice.slice(4), credRef: '' };
  if (choice.startsWith('acc:')) return { credRef: choice.slice(4), keyRef: '' };
  return {};
}
