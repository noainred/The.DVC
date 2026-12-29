/**
 * keyvault/targetView.js — ‘대상 하나를 열었을 때’ 와 ‘고른 대상 N대’ 의 순수한 부분(단계 줄 · 접속 시험의 차례와 멈춤 · 구분 바꾸기 · 승인에 보낼 것). React · api.js 를 import 하지 않는다.
 *
 *  · 어느 계정이 쓰이는지는 서버가 정해 준다(adapters target 의 steps — use). 여기서는 말로 옮기기만 한다.
 *  · 접속 시험은 한 대씩 차례로, 계정마다 한 번이다. 여러 대가 함께 쓰는 계정이 한 대에서 거부되면 그 계정의 나머지는 보내지 않는다(계정 잠금 방지). 다시 시도하지 않는다.
 *  · 구분 바꾸기 · 승인은 베어메탈만(설계 docs/design/key-vault §11.4).
 */
import { authText, featuresText, num, splitText, stateOf } from './kvText.js';
import { edgeServer, familyOf, targetWhy } from './accountForm.js';

/* ── 대상 하나 ───────────────────────────────────────────────── */

const OS_ONLY = { linux: '(Linux 만)', windows: '(Windows 만)' };
/** 구분 이름 — 사용자 구분은 바탕을 함께(‘DB 서버(베어메탈 Linux)’). */
export function kindTitle(t, nameOf = (k) => k) {
  if (t?.kindMissing) return `${t.kindMissing}(키볼트에 없는 구분)`;
  return !t?.base || t.kind === t.base ? nameOf(t?.kind || '') : `${nameOf(t.kind)}(${nameOf(t.base)})`;
}
/** 카드 머리 한 줄 — ‘kr-db-014 · 한국 · DB 서버(베어메탈 Linux) · 192.0.2.14:22’ */
export const headText = (t, { corpName = (c) => c, kindName = (k) => k } = {}) => [t.name, corpName(t.corp), kindTitle(t, kindName), t.addr].filter(Boolean).join(' · ');

/** 단계의 자리 이름 — ‘대상 전용’ · ‘한국 › DB 서버’ · ‘묶음 vCenter A(Linux 만)’. */
export function placeOf(step, corp = '') {
  if (step.level === 'target') return '대상 전용';
  if (step.level === 'group') return `묶음 ${step.label || ''}`.trim() + (OS_ONLY[step.os] || '');
  return [corp, step.label].filter(Boolean).join(' › ');
}
const LIVE = new Set(['used', 'part', 'wait', 'issue']);
/** 이 계정이 실제로 쓰이는 기능 — 전용 계정이 일부 기능을 맡았으면 물려받은 쪽은 그 나머지다. 제한이 없는 계정도 직접 켜야 하는 기능은 쓰지 않는다. */
function sharedFeatures(step, own, catalog) {
  return (catalog || []).filter((f) => (Array.isArray(step.features) ? step.features.includes(f.id) : !f.explicit) && !(own?.features || []).includes(f.id)).map((f) => f.id);
}
/**
 * 단계 줄(시안 ‘이 대상에 쓰이는 계정’). 계정이 없는 단계는 줄로 그리지 않고 empty 로 준다.
 * @returns {{rows:{key:string, n:number, off:boolean, who:string, tone:string, chip:string, text:string, why:string}[], empty:string[]}}
 */
export function stepRows(t, { corpName = (c) => c, catalog = [] } = {}) {
  const steps = t?.steps || []; const corp = corpName(t?.corp || ''); const bm = familyOf(t?.ref) === 'bm'; const own = steps.find((s) => s.level === 'target' && s.use !== 'none') || null;
  const rows = []; const empty = []; const bare = new Set();
  steps.forEach((s, i) => {
    const place = placeOf(s, corp); const key = `${s.n}-${s.level}-${s.os || ''}-${i}`;
    if (s.use === 'none') { if (!steps.some((x) => x.n === s.n && x.use !== 'none') && !bare.has(s.n)) { bare.add(s.n); empty.push(`${s.n} ${placeOf({ ...s, os: '' }, corp)}${s.why ? `(${s.why})` : ''}`); } return; }
    if (s.use === 'hidden') {
      const by = steps.slice(0, i).filter((x) => LIVE.has(x.use) && !(x.level === 'target' && x.use === 'part')).pop();   // 일부 기능만 맡은 전용 계정은 뒤 단계를 가리지 않는다
      const text = by ? (by.n === s.n ? '같은 단계의 OS 별 계정이 먼저라 쓰이지 않음' : `더 좁은 ${by.n}번이 있어 쓰이지 않음`) : s.why || (t.edge ? '엣지가 수집하는 대상이라 이 포탈의 계정은 쓰이지 않음' : '쓰이지 않음');
      rows.push({ key, n: s.n, off: true, who: s.who || '이름 모름', tone: 'muted', chip: '가려짐', text: `${place} — ${text}`, why: '' }); return;
    }
    if (s.use === 'issue') { const st = stateOf(s.state || 'unknown'); rows.push({ key, n: s.n, off: true, who: s.who || '—', tone: st.tone, chip: st.t, text: place, why: s.why || '' }); return; }
    const st = stateOf(s.use === 'wait' ? 'pending' : s.state); const auth = [authText(s.auth) === '—' ? '' : authText(s.auth), s.keyName ? `키 ${s.keyName}` : '', splitText(s)].filter(Boolean);
    let feats = '';
    if (bm && s.use !== 'wait') { if (s.level !== 'target') feats = featuresText(sharedFeatures(s, own?.use === 'part' ? own : null, catalog), catalog); else feats = s.use === 'part' && Array.isArray(s.features) ? `${featuresText(s.features, catalog)}에만` : featuresText(s.features ?? null, catalog); }
    rows.push({ key, n: s.n, off: s.use === 'wait', who: s.who || '이름 모름', tone: st.tone, chip: st.t, text: [place, ...auth, feats].filter(Boolean).join(' · '), why: s.why || '' });
  });
  return { rows, empty };
}

/** 전용 계정 넣기의 처음 값 — 이미 전용 계정이 있으면 그 이름 · 인증 · 기능을 채운다(값은 없다). 그때는 이 응답의 표지(접속처 · 회차)도 함께 — 저장 · 지우기가 그것을 되돌려 보낸다(accountForm.seenOf). */
export function ownPrefill(t) {
  const own = (t.lines || []).find((l) => l.level === 'target');
  return { scope: 'target', ref: t.ref, name: t.name, corp: t.corp, kind: t.kind, ...(own ? { expectAddr: t.expectAddr ?? '', rev: t.rev || '', account: { level: 'target', kind: t.kind, corp: t.corp, name: t.name, who: own.who, auth: own.auth, keyName: own.keyName || '', features: own.features ?? null, expires: own.expires ?? null, note: own.note || '', ...(own.sharedName ? { sharedName: own.sharedName } : {}) } } : {}) };
}

/* ── 접속 시험 ───────────────────────────────────────────────── */

const RESULT = Object.freeze({
  ok: ['ok', '접속됨'], 'auth-rejected': ['bad', '로그인 거부'], hostkey: ['warn', '호스트키 신뢰 전'], tls: ['warn', '인증서 신뢰 전'], connect: ['bad', '접속하지 못함'],
  'account-stopped': ['bad', '계정 정지'], 'corp-stopped': ['bad', '법인 사용 중지'], 'account-corp-stopped': ['bad', '법인 사용 중지'], 'kind-unapproved': ['muted', '승인 대기'],
  'no-account': ['muted', '계정 없음'], 'not-configured': ['muted', '계정 없음'], 'own-feature': ['muted', '계정 없음'], 'no-secret': ['bad', '저장된 값 없음'], 'split-missing': ['bad', '저장된 값 없음'], 'winrm-needs-password': ['bad', '저장된 값 없음'],
  'edge-delegated': ['muted', '엣지에서 정함'], 'cannot-verify': ['muted', '시험할 수 없음'], gone: ['muted', '대상 없음'], 'not-found': ['muted', '대상 없음'], 'auth-unresolved': ['bad', '쓸 계정을 정하지 못함'],
  // VM 게스트(adapters/vm.js) · 관리 보드 · 네트워크 장비가 주는 것
  auth: ['bad', '로그인 거부'], blocked: ['bad', '계정 정지'], busy: ['muted', '이미 확인 중'], vcenter: ['bad', 'vCenter 에 붙지 못함'], 'vc-session': ['bad', 'vCenter 에 붙지 못함'], tools: ['warn', 'VMware Tools 응답 없음'], 'guest-perm': ['warn', '게스트 작업 권한 없음'],
  timeout: ['warn', '응답 없음'], unsupported: ['muted', '지원하지 않음'], 'read-failed': ['warn', '로그인은 됨 — 읽지 못함'],
  'account-login-unknown': ['warn', '결과 모름'], unknown: ['warn', '결과 모름'], held: ['muted', '보내지 않음'], slipped: ['muted', '보내지 않음'], skipped: ['muted', '시험하지 않음'],
  'no-password-login': ['warn', '비밀번호 로그인을 받지 않음'],   // 키만 받는 서버 — 비밀번호를 보내지 않았다(거부가 아니다 · 계정은 멈추지 않는다)
  'pw-unasked': ['warn', '비밀번호 확인 안 됨'],   // 19회차 PN-L5: 서버가 비밀번호(키)를 묻지 않고 받아 줬다(까닭은 서버의 reason) — 접속 실패도 성공도 아니다
});
/** 접속 시험 한 번의 결과 → 칩과 까닭(E18 — 원인별로). 모르는 코드는 서버의 까닭을 그대로 보인다. */
export function resultText(r) {
  const k = r?.connected ? 'ok' : r?.kind || 'unknown';
  const [tone, chip] = RESULT[k] || (/unreadable|lost/.test(k) ? ['muted', '모름'] : ['bad', '접속하지 못함']);
  return { tone, chip, why: r?.reason || '' };
}
/** 응답(또는 던져진 오류)을 결과 하나로 — 응답을 받지 못했으면 거부됐는지도 모른다(‘결과 모름’). */
export function toResult(r, err = null) {
  if (err) { const b = err.body; return b ? { connected: false, kind: b.kind || b.code || (err.status >= 400 && err.status < 500 ? 'cannot-verify' : 'unknown'), reason: b.reason || err.message } : { connected: false, kind: 'unknown', reason: `응답을 받지 못했습니다(${String(err.message || err).slice(0, 120)}) — 로그인이 거부됐을 수도 있습니다.` }; }
  const connected = r?.connected === undefined ? r?.ok === true : r.connected === true;
  return { connected, kind: connected ? 'ok' : r?.kind || r?.code || 'unknown', reason: r?.reason || '', account: r?.account || '', who: typeof r?.who === 'string' ? r.who : '', ...(r?.refusedHere === true ? { refusedHere: true } : {}) };
}
/** 이 결과 뒤에 같은 계정을 더 보내면 계정이 잠길 수 있는가. refusedHere — 그 서버만 거부했고 계정은 멈추지 않았다(서버가 다른 서버로 확인했다): 나머지는 계속한다. */
export const stopsAccount = (r) => r?.refusedHere !== true && ['auth-rejected', 'auth', 'account-stopped', 'blocked', 'account-login-unknown', 'same-cred-rejected', 'unknown'].includes(r?.kind);

/** 로그인을 보내지 않은 결과 — 서버가 보내기 전에 멈춘 것이다. ‘실패’ 로 세면 틀린 비밀번호가 그만큼 나간 것처럼 읽힌다. */
const NOT_SENT = new Set(['held', 'slipped', 'account-stopped', 'blocked', 'corp-stopped', 'account-corp-stopped', 'kind-unapproved', 'no-account', 'not-configured', 'own-feature', 'no-secret', 'split-missing', 'winrm-needs-password', 'edge-delegated', 'cannot-verify', 'gone', 'not-found', 'auth-unresolved', 'busy']);
/** 나머지를 보내지 않는 까닭 — 앞의 결과가 무엇이었는지에 따라. 이미 정지된 계정은 앞 대상도 거부한 적이 없다. */
const heldWhy = ({ name, kind }) => (kind === 'account-stopped' || kind === 'blocked' ? '이 계정은 이미 정지돼 있어 보내지 않았습니다(계정 잠금 방지).'
  : kind === 'unknown' || kind === 'account-login-unknown' ? `같은 계정을 ${name} 에 보낸 결과를 몰라 보내지 않았습니다(계정 잠금 방지).` : `같은 계정이 ${name} 에서 거부되어 보내지 않았습니다(계정 잠금 방지).`);

/** 이 줄을 시험할 수 없는 까닭('' = 할 수 있다). */
export function testWhy(row) {
  if (row.edge && familyOf(row.ref) === 'bm') return `엣지 ${row.edge} 가 수집하는 서버입니다 — 그 엣지 포탈에서 시험합니다.`;
  if (row.canTest === false) return row.testWhy ? `${row.testWhy}.` : row.edge ? `엣지(${row.edge})가 수집하는 대상입니다 — 이 포탈에서 직접 붙지 않습니다.` : '지금 이 포탈에서 직접 붙을 수 없는 대상입니다.';
  if (row.state === 'pending') return '승인 대기입니다 — 승인하기 전에는 이 계정을 보내지 않습니다.';
  if (!row.level) return row.state === 'unknown' ? `쓸 계정을 모릅니다${row.why ? ` — ${row.why}` : ''}.` : '쓰는 계정이 없습니다.';
  return '';
}
/** 함께 쓰는 계정의 열쇠 — 하나가 거부되면 나머지를 멈출 묶음. 그 대상만의 계정 · 키(‘own:’ · 전용 SSH 키 · 이 서버만의 비밀번호)는 묶지 않는다(''). */
const sharedAcct = (row) => (!row.acct || row.split || String(row.acct).startsWith('own:') || (row.level === 'target' && row.auth === 'ssh-key') ? '' : String(row.acct));
/** 시험할 차례 — 대상 × 계정마다 한 번. why 가 있으면 보내지 않고 그 까닭만 적는다. */
export function testPlan(rows) {
  const seen = new Set(); const out = [];
  for (const r of rows || []) {
    const id = `${r.ref}|${r.level || ''}|${r.acct || ''}`; if (seen.has(id)) continue; seen.add(id);
    out.push({ id, ref: r.ref, name: r.name, addr: r.addr || '', who: r.who || '', acct: sharedAcct(r), why: testWhy(r), body: { ref: r.ref, ...(familyOf(r.ref) === 'bm' && r.level && r.level !== 'target' ? { which: 'shared' } : {}) } });
  }
  return out;
}
/**
 * 차례대로 한 대씩 시험한다(동시에 보내지 않는다 · 다시 보내지 않는다).
 * @param {object[]} plan testPlan 의 것 @param {(body:object)=>Promise<object>} send 한 번 보내기 @param {{onStep?:(done:object[])=>void, stopped?:()=>boolean}} o @returns {Promise<object[]>} 결과 줄(item + result)
 */
export async function runTests(plan, send, { onStep = () => {}, stopped = () => false } = {}) {
  const done = []; const held = new Map();   // 계정 → 멈추게 한 대상과 그 결과
  for (const x of plan) {
    let result;
    if (x.why) result = { connected: false, kind: 'skipped', reason: x.why };
    else if (stopped()) result = { connected: false, kind: 'skipped', reason: '사람이 멈췄습니다.' };
    else if (x.acct && held.has(x.acct)) result = { connected: false, kind: 'held', reason: heldWhy(held.get(x.acct)) };
    else {
      try { result = toResult(await send(x.body)); } catch (e) { result = toResult(null, e); }
      if (x.acct && stopsAccount(result)) held.set(x.acct, { name: x.name, kind: result.kind });
    }
    done.push({ ...x, result }); onStep([...done]);
  }
  return done;
}
/** 결과의 합 — ‘접속됨 3 · 실패 1 · 보내지 않음 2 · 시험하지 않음 1’. 시험하지 않음 = 화면이 묻지도 않은 것. */
export function testSummary(done, total = null) {
  const c = { ok: 0, bad: 0, unknown: 0, held: 0, skipped: 0 };
  for (const { result: r } of done) { if (r.connected) c.ok += 1; else if (r.kind === 'skipped') c.skipped += 1; else if (NOT_SENT.has(r.kind)) c.held += 1; else if (r.kind === 'unknown' || r.kind === 'account-login-unknown') c.unknown += 1; else c.bad += 1; }
  const text = [`접속됨 ${num(c.ok)}`, `실패 ${num(c.bad)}`, c.unknown && `결과 모름 ${num(c.unknown)}`, c.held && `보내지 않음 ${num(c.held)}`, c.skipped && `시험하지 않음 ${num(c.skipped)}`].filter(Boolean).join(' · ');
  return { ...c, tone: c.bad ? 'bad' : c.unknown || c.held ? 'warn' : c.ok ? 'ok' : 'muted', text: total != null && done.length < total ? `${num(done.length)} / ${num(total)} — ${text}` : text };
}

/* ── 고른 대상 — 구분 바꾸기 · 승인 ───────────────────────────── */

const osOf = (r) => (r.os === 'windows' ? 'windows' : 'linux');   // 서버(ops.js setServersKind)와 같은 셈 — OS 를 모르는 베어메탈은 Linux 로 본다
/** 한 대상에 줄이 둘이어도 대상은 하나. */
export function targetsOf(rows) { const m = new Map(); for (const r of rows || []) { const x = m.get(r.ref); if (x) x.lines.push(r); else m.set(r.ref, { ...r, lines: [r] }); } return [...m.values()]; }
/** 보낼 대상 — id 는 ref 에서 ‘bm:’ 을 뗀 것. 화면이 본 주소 · 자리를 함께(그 사이 바뀌었으면 서버가 거절한다). */
export const memberItems = (targets) => targets.map((x) => ({ id: String(x.ref).slice(String(x.ref).indexOf(':') + 1), expectAddr: x.expectAddr, expectKey: x.expectKey }));
/** POST /members 의 본문. 사용자 구분에서 빼기만 하는 저장(outOnly)은 승인을 싣지 않는다 — 실으면 서버가 엣지 서버라 통째로 거절한다. */
export const membersBody = (targets, { kind, approve = false, outOnly = false, verifyServerId = '', otp = '' }) => ({ items: memberItems(targets), kind, approve: approve && !outOnly, ...(verifyServerId ? { verifyServerId } : {}), otp: otp.trim() });
/** 고를 수 있는 구분 — 베어메탈 바탕 가운데 고른 대상과 같은 OS. 숨긴 구분은 지금 그 구분인 대상이 있을 때만. */
export const kindChoices = (kinds, targets) => { const os = new Set(targets.map(osOf)); const now = new Set(targets.map((x) => x.kind)); return os.size === 1 ? (kinds || []).filter((k) => k.family === 'bm' && os.has(k.os) && (!k.hidden || now.has(k.key))) : []; };

/**
 * 고른 대상으로 무엇을 할 수 있나 — 할 수 없으면 까닭. outOnly — 엣지가 수집하는 서버가 사용자 구분에 남아 있다: 빼는 것만 할 수 있다(막아 두면 그 구분을 지울 길이 없다). kinds = view.kinds
 * @returns {{targets:object[], pending:object[], kindWhy:string, approveWhy:string, testWhy:string, tests:object[], outOnly:boolean}}
 */
export function barState(rows, kinds = []) {
  const targets = targetsOf(rows); const tests = testPlan(rows); const pending = targets.filter((x) => x.lines.some((l) => l.state === 'pending'));
  const none = '대상을 먼저 고르세요.'; let why = '';
  if (!targets.length) return { targets, pending, tests, kindWhy: none, approveWhy: none, testWhy: none, outOnly: false };
  const other = targets.filter((x) => familyOf(x.ref) !== 'bm').length; const stuck = targets.filter((x) => targetWhy(x)); const custom = (x) => !!edgeServer(x) && (!!x.kindMissing || !!kinds?.find((k) => k.key === x.kind)?.custom); const edge = stuck.find((x) => !custom(x)) || stuck[0]; const outOnly = !other && stuck.length > 0 && stuck.every(custom);
  if (other) why = `${other === targets.length ? '' : `베어메탈이 아닌 대상 ${num(other)}대가 섞여 있습니다 — `}구분 바꾸기와 승인은 베어메탈만 합니다.`; else if (outOnly) why = `${edge.name} — 엣지 ${edge.edge} 가 수집하는 서버입니다. 승인은 그 엣지 포탈에서 하고, 여기서는 사용자 구분에서 빼는 것만 할 수 있습니다.`; else if (edge) why = `${edge.name} — ${targetWhy(edge)}`;
  const kindWhy = (outOnly ? '' : why) || (new Set(targets.map(osOf)).size > 1 ? 'Linux 서버와 Windows 서버가 섞여 있습니다 — OS 마다 나눠 바꾸세요.' : '');
  let approveWhy = why;
  if (!approveWhy && !pending.length) approveWhy = '승인 대기인 대상이 없습니다.';
  if (!approveWhy && pending.some((x) => x.kindMissing)) approveWhy = '키볼트에 없는 구분에 넣은 대상이 있습니다 — 구분을 먼저 바꾸세요.';
  if (!approveWhy && new Set(pending.map((x) => x.kind)).size > 1) approveWhy = '승인 대기인 대상의 구분이 여럿입니다 — 한 구분씩 고르세요.';
  return { targets, pending, tests, kindWhy, approveWhy, testWhy: tests.some((x) => !x.why) ? '' : tests[0]?.why || none, outOnly };
}
/** 저장한 뒤의 한 줄. */
export function membersText(r, { approve = false, kindName = '' } = {}) {
  const e = r?.effect || {}; const out = [];
  if (approve) out.push(r?.approved ? `${num(r.approved)}대를 승인했습니다.` : '승인한 대상이 없습니다.');
  else { out.push(`${num(r?.changed)}대의 구분을 바꿨습니다(‘${kindName}’).`); if (r?.approved) out.push(`${num(r.approved)}대는 새 구분의 계정을 승인했습니다.`); else if (e.inheritLost) out.push(`${num(e.inheritLost)}대는 승인이 풀려 다시 승인할 때까지 접속하지 않습니다.`); }
  if (r?.verified?.ok) out.push(`${r.verified.server} 에서 먼저 확인했습니다.`);
  const m = e.splitMissing; if (m?.n) out.push(`${approve ? '승인했지만' : '그 가운데'} ${num(m.n)}대${m.names?.length ? `(${m.names.join(' · ')}${m.n > m.names.length ? ' 등' : ''})` : ''}는 이 서버만의 비밀번호가 없어 접속하지 않습니다 — 그 서버의 비밀번호를 다시 넣거나 설정 › 보안 › 서버 접속에서 공통 비밀번호로 되돌리세요.`);
  if (e.none) out.push(`${num(e.none)}대에는 물려받을 계정이 없습니다.`); if (e.own) out.push(`${num(e.own)}대는 대상 전용 계정을 그대로 씁니다.`);
  return out.join(' ');
}
/** 승인했는데 붙지 않는 서버가 있으면 초록으로 말하지 않는다. */
export const membersTone = (r) => (r?.effect?.splitMissing?.n ? 'warn' : 'ok');
