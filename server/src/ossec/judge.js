/**
 * ossec/judge.js — 읽은 값 → 항목 판정 · 대상 점수(v3.78 안). **순수 · 판정 코어는 이것 하나**(루트 CLAUDE.md '판정 코어는 하나').
 *
 * 설계 `docs/design/os-security/README.md` §5:
 *  - 결과 5종: pass(통과) · fail(실패) · na(해당 없음) · unread(못 읽음 — 권한 부족 · 명령 없음 · 시한 · 해석 실패) · exception(예외 — 만료일이 있는 보류).
 *  - **못 읽음은 0 이 아니다**: 통과에도 실패에도 넣지 않고 따로 센다. 값이 없으면 '—'(화면) — 여기서는 null.
 *  - 점수 = 통과 ÷ (통과 + 실패) × 100. 해당 없음 · 못 읽음 · 예외는 분모에서 뺀다.
 *  - **판정 비율(판정 ÷ 해당) 이 3분의 2 미만이면 점수를 내지 않고 '판정 부족'**(§10 D-11 · 결정 38) — 권한이 낮은 계정의 점수가 올라가지 않게.
 *    예외 항목은 원래 결과가 통과 · 실패면 이 비율에서 '판정' 으로 센다(점수에서만 뺀다 — dbg1 f1-2). 해당 항목이 있는데 판정 0건이면 '판정 부족'.
 *  - 시각은 대상의 시계 둘(마지막 갱신 · 지금)의 차로 센다 — 대상과 포탈의 시계가 달라도 나이가 틀리지 않게(§10 D-33).
 *    지원 종료일은 포탈 시각(now)으로 견준다.
 */
import { checkById, checksFor } from './catalog.js';
import { linuxEolSourced, windowsEolSourced, eolEndMs } from './lifecycle.js';
import { numOrNull } from '../util/numOrNull.js';

export const RESULTS = Object.freeze(['pass', 'fail', 'na', 'unread', 'exception']);
export const SCORE_MIN_RATIO = 2 / 3;
export const PATCH_MAX_DAYS = 90;
export const LOCKOUT_MAX = 5;
const DAY = 86_400_000;

const ERROR_TEXT = Object.freeze({ perm: '권한 부족', nocmd: '읽을 명령 · 파일 없음', fail: '명령 실패', timeout: '시한 초과' });
const P = (observed) => ({ result: 'pass', observed });
const F = (observed) => ({ result: 'fail', observed });
const NA = (observed) => ({ result: 'na', observed });
const U = (reason) => ({ result: 'unread', observed: null, reason });
// 10진 정수만(대상이 준 '0x10' · '1e3' 같은 글자를 수로 받지 않는다) — 빈 값은 null(못 읽음이지 0 이 아니다).
const intOf = (s) => { const t = String(s ?? '').trim(); return /^-?\d{1,15}$/.test(t) ? numOrNull(t) : null; };
const words = (s) => String(s ?? '').split(' ').map((x) => x.trim()).filter(Boolean);
const regOf = (s) => { const t = String(s ?? '').trim(); return t === 'absent' || t === 'nokey' ? null : intOf(t); };
/**
 * 레지스트리 칸의 **아는 값**만(반증 11회차 S11-5): 'absent' · 'nokey'(설정 없음 → null) · 10진 정수(그 수). 그 밖(빈 글 · REG_BINARY 꼴 '1 0 0 0' · REG_SZ 글)은
 * 모르는 값(undefined) — 부르는 쪽이 못 읽음으로. regOf 는 모르는 값도 null(설정 없음)로 접어 정책 칸이 로컬 값으로 넘어갔다(W-RD-01 거짓 통과 · 거짓 해당 없음).
 */
const regKnown = (s) => { const t = String(s ?? '').trim(); if (t === 'absent' || t === 'nokey') return null; const n = intOf(t); return n == null ? undefined : n; };
/** 칸에 글이 있는가 — 빈 칸(설정 없음)과 '읽었지만 수가 아님'(못 읽음)을 가른다(dbg1 f1-1). */
const given = (s) => String(s ?? '').trim() !== '';
/** /etc/shadow 를 그룹이 읽어도 되는 그룹(L-FS-02 — 사용자 결정 2026-12-12 'root · shadow 그룹만 허용'). */
export const SHADOW_READ_GROUPS = Object.freeze(['root', 'shadow']);
/** L-AC-03 잠금 모듈의 아는 이름(스크립트 script.js 의 LR · MOD 와 같은 셋 — 시험이 대조) · 'none' 은 따로. 밖이면 못 읽음(반증 11회차 S11-5). */
export const LOCK_MODULES = Object.freeze(['pam_faillock', 'pam_tally2', 'pam_tally']);
/** L-SV-01 평문 원격 서비스 포트 — 스크립트가 내는 것은 이 다섯(grep -xE) 또는 '-'(없음)뿐. 밖의 낱말은 모르는 값(반증 11회차 S11-5). */
export const CLEARTEXT_PORTS = Object.freeze(['21', '23', '512', '513', '514']);
/** Windows 빌드 번호 — 10진 3~6자리(lifecycle.js 의 꾸러미 표 키 BUILD_RE 와 같은 규칙). */
const WIN_BUILD_RE = /^\d{3,6}$/;

function ageJudge(f, labelWhat) {
  const last = intOf(f.last); const now = intOf(f.now);
  if (last == null || now == null) return U(`${labelWhat}을 읽지 못함`);
  if (last > now + 86_400) return U('대상의 시계가 마지막 기록보다 이릅니다(시계 확인 필요)');
  // 대상 시계보다 하루 안쪽으로 미래인 마지막 갱신은 '0일 전'(dbg1 a16 — '-1일 전' 이 나왔다)
  const days = Math.max(0, Math.floor((now - last) / 86_400));
  return days <= PATCH_MAX_DAYS ? P(`${days}일 전(대상 시계)`) : F(`${days}일 전(대상 시계) · 기준 ${PATCH_MAX_DAYS}일`);
}
/**
 * v3.79: ctx.lifecycle = 보안 자료 꾸러미의 수명 표(lifecycle.js normLifecycleTable 결과 — 보안 서비스가 다시 검사한 것). 있으면 그 표를 먼저,
 *   없는 판만 내장 표로 본다. **어느 표로 판정했는지는 `life`({ src: 'bundle'|'builtin'|null, hash: 그때 꾸러미 표의 표 해시(tableHash — 판 · 라벨 제외)|null })** 에 남긴다 —
 *   읽은 값(observed)에 꾸러미 판 번호를 넣지 않는다(판이 매일 바뀌어 '실패한 대상의 읽은 값' 이 판마다 쪼개졌다 · 점검 A5-04).
 *   화면은 '읽는 방법' 줄에 표를 밝힌다(lifecycle.js lifeBasisText — 보안 서비스 target · check 보기).
 * 같은 빌드의 판이 여럿(eolMax — 점검 A5-03)이면 후보가 모두 같은 쪽일 때만 판정한다: 모두 지원 중 → 통과 · 모두 끝남 → 실패 · 그 밖 → 못 읽음.
 * 표의 날짜(eol · eolMax)를 해석하지 못했거나 기준 시각이 없으면 못 읽음 — 'now < null' 이 false 라 '지남(실패)' 이 되던 것(dbg1 a15 · f1-13).
 *   못 읽음에도 `life` 근거를 붙인다(어느 표에서 날짜를 해석하지 못했는지).
 */
function eolJudge(found, label, now, life = null) {
  const basis = { src: found ? found.src : null, hash: life?.ok ? life.tableHash : null };   // 표 해시 — 판만 바뀐 꾸러미로 행을 다시 쓰지 않게(반증 O1)
  if (!found) return { ...U(`수명 표에 없는 판(${label || '모름'})`), life: basis };
  const end = eolEndMs(found.eol);
  const endMax = found.eolMax ? eolEndMs(found.eolMax) : null;
  if (end == null || (found.eolMax && endMax == null)) return { ...U(`수명 표의 날짜를 해석하지 못함(${found.name})`), life: basis };
  if (!Number.isFinite(now)) return { ...U('기준 시각이 없어 지원 종료를 견주지 못함'), life: basis };
  if (found.eolMax) {
    const txt = `${found.name} · 지원 종료 ${found.eol}~${found.eolMax}(같은 빌드의 판 여럿)`;
    if (now < end) return { ...P(txt), life: basis };
    if (now >= endMax) return { ...F(`${txt}(모두 지남)`), life: basis };
    return { ...U(`같은 빌드의 판이 여럿이고 일부만 지원이 끝났습니다(${found.name} · ${found.eol}~${found.eolMax}) — 판을 가를 수 없음`), life: basis };
  }
  const txt = `${found.name} · 지원 종료 ${found.eol}`;
  return { ...(now < end ? P(txt) : F(`${txt}(지남)`)), life: basis };
}
/**
 * 수명 표로 판정하는 항목과 그 판정에 쓰는 읽은 칸 — 보안 서비스가 이 칸을 판정과 함께 저장해 두었다가(`f`) 수명 표가 바뀌면 **다시 판정**한다
 * (rejudgeLifecycle — 점검 A5-02: 표가 바뀌어도 저장된 판정이 예전 표 그대로였다 · 주기 점검은 기본 꺼짐이라 무기한 이어질 수 있었다).
 */
export const LIFE_CHECKS = Object.freeze({ 'L-PT-02': Object.freeze(['id', 'version']), 'W-PT-02': Object.freeze(['build', 'producttype']) });
const lifeFieldsOf = (id, f) => {
  const keys = LIFE_CHECKS[id];
  const out = {};
  for (const k of keys) { if (f && Object.hasOwn(f, k) && typeof f[k] === 'string') out[k] = f[k].slice(0, 64); }
  return out;
};

/**
 * 판정에 쓰는 칸 — 스크립트가 그 항목에서 **늘 내는** 칸 중 판정이 읽는 것(반증 10회차 R-D1 · 계약 C5). 하나라도 출력에 없으면 그 항목을 끝까지 읽지 못한 것이라
 * 판정하지 않고 못 읽음이다(칸이 없음 ≠ 설정 없음). 키는 catalog 의 항목 번호와 같아야 하고, 칸 이름은 스크립트가 그 항목으로 내는 칸이어야 한다(시험이 대조).
 * L-AC-03 은 PAM 줄의 deny 가 비었으면(pam_deny 칸이 빈 값) faillock.conf 칸(conf_deny)이 뒤따라야 한다 — 그 칸 또는 오류 줄(E)이 그 항목의 끝이다(needFieldsOf).
 * 표시에만 쓰는 칸(L-AC-01 names · L-PT-01 source · W-PT-01 kb)과 있을 때만 나오는 칸(L-AC-03 nolock · chain_unread — pam_deny 앞에 나온다)은 넣지 않는다.
 */
export const NEED_FIELDS = Object.freeze({
  'L-AC-01': Object.freeze(['count']),
  'L-AC-03': Object.freeze(['module', 'pam_deny']),
  'L-AC-04': Object.freeze(['names']),
  'L-SSH-01': Object.freeze(['permitrootlogin']),
  'L-SSH-02': Object.freeze(['permitemptypasswords']),
  'L-FS-02': Object.freeze(['stat']),
  'L-SV-01': Object.freeze(['tool', 'listen', 'bad']),
  'L-PT-01': Object.freeze(['last', 'now']),
  'L-PT-02': Object.freeze(['id', 'version']),
  'W-AC-01': Object.freeze(['disabled']),
  'W-AC-03': Object.freeze(['lockout']),
  'W-AC-04': Object.freeze(['value']),
  'W-AC-05': Object.freeze(['complexity']),
  'W-RD-01': Object.freeze(['deny', 'deny_policy', 'nla', 'nla_policy']),
  'W-SV-01': Object.freeze(['smb1', 'source']),
  'W-PT-01': Object.freeze(['last', 'now']),
  'W-PT-02': Object.freeze(['build', 'producttype']),
  'W-AV-01': Object.freeze(['mode', 'rtp']),
});
/** 그 항목의 출력에서 판정에 필요한 칸(칸 값에 따라 더해지는 것까지). */
export function needFieldsOf(id, fields) {
  const base = NEED_FIELDS[id] || [];
  if (id === 'L-AC-03' && String(fields?.module ?? '').trim() !== 'none' && Object.hasOwn(fields || {}, 'pam_deny') && !given(fields.pam_deny)) return [...base, 'conf_deny'];
  return base;
}
const missingFields = (id, fields) => { const f = fields && typeof fields === 'object' ? fields : {}; return needFieldsOf(id, f).filter((k) => !Object.hasOwn(f, k)); };
/** 다시 판정할 수 있는 수명 항목인가(rejudgeLifecycle 이 실제로 다시 보는 항목과 같은 판정) — 읽은 칸이 다 있고 예외가 얹히기 전. */
export const lifeRejudgable = (it) => Object.hasOwn(LIFE_CHECKS, it?.id) && !!it.fields && typeof it.fields === 'object' && !missingFields(it.id, it.fields).length;
/**
 * '칸이 없으면 기본값 · 꺼짐' 으로 읽는 항목(반증 10회차 R-D1 — 카탈로그 18항목 전수):
 *  · L-AC-03 — nolock · chain_unread 줄이 없으면 '잠금 있음', pam_deny · conf_deny 가 비면 기본값(pam_faillock 3회).
 *  · W-RD-01 — 정책 칸이 없거나 absent 면 로컬 값, deny 가 1 이 아니면 '켜짐' 으로 NLA 를 본다.
 * END 줄이 없는 출력(끊김 · 시한 · 스크립트가 죽음)에서는 그 칸들이 아직 나오지 않았는지 알 수 없다 — 이 항목은 판정하지 않고 못 읽음(거짓 통과 · 거짓 해당 없음 금지).
 * 다른 항목은 판정이 읽은 칸의 값만 보거나(없으면 못 읽음) 칸이 다 있어야 판정한다(NEED_FIELDS) — END 와 무관하게 안전하다(시험이 줄 경계 · 글자 경계 전수로 본다).
 */
export const ABSENT_DEFAULT_CHECKS = Object.freeze(['L-AC-03', 'W-RD-01']);
const ABSENT_DEFAULT = new Set(ABSENT_DEFAULT_CHECKS);

/** 항목별 판정 함수 — 키는 catalog 의 항목 번호와 같아야 한다(시험이 대조). */
export const JUDGES = Object.freeze({
  'L-AC-01': (f) => {
    const n = intOf(f.count);
    if (n == null) return U('개수를 읽지 못함');
    return n === 0 ? P('빈 암호 계정 없음') : F(`빈 암호 계정 ${n}개: ${words(f.names).join(', ') || '이름 못 읽음'}`);
  },
  'L-AC-03': (f) => {
    const mod = String(f.module || '').trim();
    if (!mod) return U('잠금 모듈을 읽지 못함');
    if (mod === 'none') return F('잠금 모듈 없음(pam_faillock · pam_tally)');
    // 5회차 R4-L5 · 6회차 R5-L1: 로그인이 실제로 쓰는 스택(sshd · login 에서 include · substack · @include 를 따라감)에 잠금 모듈이 없으면 그 로그인은 잠기지 않는다 — 실패.
    // 따라가다 못 읽은 파일이 있으면 못 읽음(거짓 실패 금지). 둘 다면 실패가 앞선다(읽은 사실).
    const kind = (s) => (s === 'sshd' || s === 'password-auth' ? `${s}(원격 로그인)` : `${s}(로컬 로그인)`);
    const nolock = words(f.nolock);
    if (nolock.length) return F(`잠금 모듈이 없는 로그인 스택: ${nolock.map(kind).join(', ')} — 그 로그인은 잠기지 않음`);
    // 아는 모듈 이름만(반증 11회차 S11-5 — 모르는 이름은 pam 줄 deny 로 판정해 통과가 됐다). 잠금 없는 스택(위 — 읽은 사실)이 앞선다
    if (!LOCK_MODULES.includes(mod)) return U(`잠금 모듈 이름을 모름(${mod.slice(0, 40)})`);
    const unreadChain = words(f.chain_unread);
    if (unreadChain.length) return U(`로그인 스택을 끝까지 읽지 못함: ${unreadChain.map(kind).join(', ')}`);
    const pam = intOf(f.pam_deny); const conf = intOf(f.conf_deny);
    // 칸에 글이 **있는데** 10진 정수가 아니면 못 읽음 — '설정 없음(기본 3회)' 으로 치지 않는다(dbg1 f1-1: 꼬리 주석이 붙은 '10#was3' 이 기본 3회 통과였다)
    if (given(f.pam_deny) && pam == null) return U('PAM 줄의 잠금 횟수(deny)를 해석하지 못함');
    if (pam == null && mod === 'pam_faillock' && given(f.conf_deny) && conf == null) return U('faillock.conf 의 잠금 횟수(deny)를 해석하지 못함');
    // pam 줄의 deny 가 설정 파일보다 앞선다. pam_faillock 은 둘 다 없으면 기본 3회, pam_tally(2) 는 기본값이 잠그지 않는다.
    const eff = pam ?? (mod === 'pam_faillock' ? (conf ?? 3) : null);
    const where = pam != null ? 'PAM 줄' : (conf != null ? 'faillock.conf' : '기본값');
    if (eff == null) return F(`${mod} 에 잠금 횟수(deny)가 없음 — 잠그지 않음`);
    if (eff < 0) return U(`${mod} deny=${eff}(${where}) — 음수는 해석하지 못함`);
    if (eff === 0) return F(`${mod} deny=0(${where}) — 잠그지 않음`);
    return eff <= LOCKOUT_MAX ? P(`${mod} deny=${eff}(${where})`) : F(`${mod} deny=${eff}(${where}) · 기준 ${LOCKOUT_MAX} 이하`);
  },
  'L-AC-04': (f) => {
    const names = words(f.names);
    if (!names.length) return U('UID 0 계정을 읽지 못함');
    return names.length === 1 && names[0] === 'root' ? P('root') : F(`UID 0: ${names.join(', ')}`);
  },
  'L-SSH-01': (f) => {
    const v = String(f.permitrootlogin || '').trim().toLowerCase();
    if (!v) return U('설정 값을 읽지 못함');
    return ['no', 'prohibit-password', 'without-password', 'forced-commands-only'].includes(v) ? P(`PermitRootLogin ${v}`) : F(`PermitRootLogin ${v}`);
  },
  'L-SSH-02': (f) => {
    const v = String(f.permitemptypasswords || '').trim().toLowerCase();
    if (v === 'no') return P('PermitEmptyPasswords no');
    if (v === 'yes') return F('PermitEmptyPasswords yes');
    return U('설정 값을 읽지 못함');
  },
  'L-FS-02': (f) => {
    // 스크립트는 'stat -c %U %G %a' — 소유자 · 그룹 **이름** · 권한(8진). 그룹 칸이 없으면 권한 칸도 없어 못 읽음(거짓 통과 금지)
    const [owner, group, mode] = words(f.stat);
    if (!owner || !group || !/^[0-7]{1,4}$/.test(mode || '')) return U('권한을 읽지 못함');
    const m = parseInt(mode, 8);
    const txt = `${owner}:${group} ${mode}`;
    if (owner !== 'root' || (m & 0o027) !== 0) return F(txt);
    // 그룹 읽기(040)는 그룹이 root · shadow 일 때만(사용자 결정 2026-12-12 · 반증 10회차 S10-8: 'chgrp users /etc/shadow' 면 그 그룹 구성원이 해시를 읽는데 통과였다)
    if ((m & 0o040) !== 0 && !SHADOW_READ_GROUPS.includes(group)) return F(`${txt} — 그룹 ${group} 이 읽을 수 있음(root · shadow 그룹만 허용)`);
    return P(txt);
  },
  'L-SV-01': (f) => {
    if (!f.tool) return U('포트 목록을 읽지 못함');
    // 스크립트는 '없음' 을 '-' 로 낸다 — 칸이 없거나 비면 파이프가 깨진 것이라 통과로 치지 않는다(5축 점검 1-4)
    if (f.bad == null || String(f.bad).trim() === '') return U('포트 목록을 다 읽지 못함');
    // 듣는 소켓을 하나도 읽지 못했으면 목록을 이해하지 못한 것 — '-'(없음)를 통과로 치지 않는다(5축 재확인 N7)
    const lc = intOf(f.listen);
    if (lc == null || lc < 1) return U('듣는 포트 목록을 읽지 못함');
    // 아는 값만(반증 11회차 S11-5 — 포트 꼴이 아닌 낱말을 조용히 버려 통과였다): 다섯 포트 중 듣는 것이 있으면 실패(읽은 사실이 앞선다 — L-AC-03 과 같은 순서) ·
    // 없음은 '-' 하나뿐 · 그 밖의 낱말이 있으면 못 읽음
    const toks = words(f.bad);
    const bad = toks.filter((p) => CLEARTEXT_PORTS.includes(p));
    if (bad.length) return F(`듣는 포트: ${bad.join(', ')}`);
    if (toks.length !== 1 || toks[0] !== '-') return U(`포트 목록에 모르는 값이 있음(${toks.join(' ').slice(0, 40)})`);
    return P('23 · 21 · 512 · 513 · 514 듣지 않음');
  },
  'L-PT-01': (f) => ageJudge(f, '마지막 갱신 시각'),
  'L-PT-02': (f, ctx) => eolJudge(linuxEolSourced(f.id, f.version, ctx.lifecycle, ctx.linuxTable), `${f.id || '?'} ${f.version || '?'}`, ctx.now, ctx.lifecycle),

  'W-AC-01': (f) => {
    const d = intOf(f.disabled);
    if (d == null) return U('상태를 읽지 못함');
    return d === 1 ? P('사용 안 함') : F('사용 중');
  },
  'W-AC-03': (f) => {
    const n = intOf(f.lockout);
    if (n == null) return U('잠금 임계값을 읽지 못함');
    if (n < 0) return U(`잠금 임계값 ${n} — 음수는 해석하지 못함`);   // 하한(dbg1 f1-1 같은 뿌리 — '-1회' 통과였다)
    if (n === 0) return F('잠금 안 함(0)');
    return n <= LOCKOUT_MAX ? P(`${n}회`) : F(`${n}회 · 기준 ${LOCKOUT_MAX} 이하`);
  },
  'W-AC-04': (f) => {
    const raw = String(f.value || '').trim();
    if (raw === 'nokey' || raw === '') return U('레지스트리 값을 읽지 못함');
    if (raw === 'absent') return P('값 없음 — 기본값(1)');
    const n = intOf(raw);
    if (n == null) return U('값 형식을 모름');
    return n === 1 ? P('1') : F(String(n));
  },
  'W-AC-05': (f) => {
    const n = intOf(f.complexity);
    if (n == null) return U('복잡도 설정을 읽지 못함');
    return n === 1 ? P('사용') : F('사용 안 함');
  },
  'W-RD-01': (f) => {
    // 정책 칸이 먼저(설정 없음 — absent · nokey — 이면 로컬 값). 보는 칸의 값이 아는 값이 아니면 못 읽음(반증 11회차 S11-5 — 정책 칸이 글 · 빈 값이면
    // 로컬 값으로 넘어가 통과 · 해당 없음이었다. Windows 가 그 정책을 어떻게 읽는지는 실기 미확인 — 모르는 것을 통과로 만들지 않는다)
    const denyPol = regKnown(f.deny_policy);
    if (denyPol === undefined) return U('원격 데스크톱 정책 값(fDenyTSConnections)을 해석하지 못함');
    const deny = denyPol ?? regKnown(f.deny);
    if (deny === undefined) return U('원격 데스크톱 값(fDenyTSConnections)을 해석하지 못함');
    if (deny === 1) return NA('원격 데스크톱 꺼짐');
    const nlaPol = regKnown(f.nla_policy);
    if (nlaPol === undefined) return U('NLA 정책 값(UserAuthentication)을 해석하지 못함');
    const nla = nlaPol ?? regKnown(f.nla);
    if (nla === undefined) return U('NLA 값(UserAuthentication)을 해석하지 못함');
    const src = nlaPol != null ? '그룹 정책' : '로컬 설정';
    if (nla == null) return U('NLA 값을 읽지 못함');
    return nla === 1 ? P(`NLA 사용(${src})`) : F(`NLA 사용 안 함(${src})`);
  },
  'W-SV-01': (f) => {
    const raw = String(f.smb1 || '').trim();
    if (f.source === 'registry' && raw === 'absent') return F('값 없음 — 이 판의 기본값은 켜짐');
    const n = regOf(raw);
    if (n == null) return U('SMBv1 설정을 읽지 못함');
    return n === 0 ? P('꺼짐') : F('켜짐');
  },
  'W-PT-01': (f) => (String(f.last || '').trim() === '' && intOf(f.now) != null ? U('설치일이 있는 업데이트가 없음') : ageJudge(f, '최근 업데이트 설치일')),
  'W-PT-02': (f, ctx) => {
    const pt = intOf(f.producttype);
    // 제품 종류를 못 읽으면 '수명 표에 없는 판' 이 아니다(dbg1 a16 — 빈 값이 Number('')=0 으로 그 사유가 나왔다)
    if (pt == null) return U('제품 종류(서버 · 클라이언트)를 읽지 못함');
    if (pt === 1) return U('클라이언트 판 — 수명 표에 없음');
    // 1 · 2 · 3 밖은 모르는 값 — '수명 표에 없는 판' 이 아니다(반증 10회차 S10-7: 표에 있는 빌드에 그 사유가 나왔다)
    if (pt !== 2 && pt !== 3) return U(`제품 종류 값을 모름(${pt})`);
    // 빌드 번호도 10진 정수만(반증 10회차 S10-7 — 이 칸만 Number() 를 타 '0x4563' · '1.7763e4' 가 17763 으로 통과했다) — lifecycle.js windowsEol 도 같은 규칙
    const build = String(f.build ?? '').trim();
    if (!WIN_BUILD_RE.test(build)) return U(build ? `빌드 번호 형식을 모름(${build.slice(0, 20)})` : '빌드 번호를 읽지 못함');
    return eolJudge(windowsEolSourced(build, String(pt), ctx.lifecycle, ctx.windowsTable), `빌드 ${build}`, ctx.now, ctx.lifecycle);
  },
  'W-AV-01': (f) => {
    const mode = String(f.mode || '').trim();
    if (/passive|edr/i.test(mode)) return NA(`다른 백신이 주 백신(Defender ${mode})`);
    const rtp = intOf(f.rtp);
    if (rtp == null) return U('실시간 보호 상태를 읽지 못함');
    return rtp === 1 ? P(`실시간 보호 켜짐${mode ? `(${mode})` : ''}`) : F('실시간 보호 꺼짐');
  },
});

/**
 * 해석된 출력(parse.js) → 항목 판정 목록(원래 결과 — 예외는 조회 때 applyExceptions 로 얹는다). 출력에 없는 항목은 '못 읽음 · 출력에 없음'.
 * 끝까지 읽었는가(반증 10회차 R-D1 · 계약 C5 — 끊긴 출력의 L-AC-03 이 '기본값 3회' 로 통과였다):
 *  ① 판정에 쓰는 칸(needFieldsOf)이 하나라도 없으면 못 읽음 — END 가 있어도(옛 스크립트 · 다른 이유의 빠짐).
 *  ② END 줄이 없는 출력(parsed.end !== true)이면 '칸 없음 = 기본값' 항목(ABSENT_DEFAULT_CHECKS)은 판정하지 않는다.
 * @param {ReturnType<import('./parse.js').parseOutput>} parsed  ok 인 것만(end — END 줄을 보았는가)
 * @param {{ os:'linux'|'windows', now:number, linuxTable?, windowsTable?, lifecycle? }} ctx  lifecycle = 꾸러미 수명 표(v3.79)
 */
export function judgeTarget(parsed, ctx) {
  const now = Number(ctx.now);
  const ended = parsed?.end === true;
  return checksFor(ctx.os).map((c) => {
    const it = parsed?.items?.[c.id];
    let r;
    if (!it) r = U('출력에 없음');
    else if (it.na) r = NA('해당 없음');
    else if (it.error) r = U(Object.hasOwn(ERROR_TEXT, it.error) ? ERROR_TEXT[it.error] : '못 읽음');
    else {
      const miss = missingFields(c.id, it.fields);
      if (miss.length) r = U(`출력에 판정할 칸이 없음(${miss.join(' · ')}) — 끝까지 읽지 못함`);
      else if (!ended && ABSENT_DEFAULT.has(c.id)) r = U('출력이 끝까지 오지 않아 판정하지 않음(칸이 없으면 기본값으로 보는 항목)');
      else {
        try { r = JUDGES[c.id](it.fields, { ...ctx, now }); } catch { r = U('판정 실패'); }
        // 표가 바뀌면 다시 판정하려고(저장은 보안 서비스) — 판정한 항목에만(칸이 모자라 못 읽은 항목은 다시 판정하지 않는다)
        if (Object.hasOwn(LIFE_CHECKS, c.id)) r = { ...r, fields: lifeFieldsOf(c.id, it.fields) };
      }
    }
    return { id: c.id, ...r };
  });
}

/**
 * 수명 표가 바뀐 뒤 — 저장된 읽은 칸(fields)이 있는 수명 항목만 **지금 표로 다시 판정**한다(판정 코어 하나 — JUDGES 를 그대로 부른다).
 * 시각(ctx.now)은 부르는 쪽이 정한다 — 보안 서비스는 그 다시 판정 차례의 시각(행의 수집 시각보다 이르지 않게 · handlers.js scheduleRejudge).
 * 읽은 칸이 없는 항목(v3.78 저장분 · 못 읽음)은 그대로 둔다.
 * @param {Array} items  원래 결과(예외를 얹기 전 — 보안 서비스 toRaw)
 * @returns {{ items: Array, changed: boolean }}
 */
export function rejudgeLifecycle(items, ctx) {
  let changed = false;
  const now = Number(ctx.now);
  const out = items.map((it) => {
    // 판정할 칸이 모자란 저장분은 그대로(judgeTarget 과 같은 규칙) · 예외가 얹힌 옛 저장분도 그대로
    if (!lifeRejudgable(it) || it.underlying) return it;
    let r;
    try { r = JUDGES[it.id](it.fields, { ...ctx, now }); } catch { r = U('판정 실패'); }
    const next = { id: it.id, ...r, fields: lifeFieldsOf(it.id, it.fields) };
    if (next.result !== it.result || (next.observed ?? null) !== (it.observed ?? null) || (next.reason || null) !== (it.reason || null)
      || (next.life?.src ?? null) !== (it.life?.src ?? null) || (next.life?.hash ?? null) !== (it.life?.hash ?? null)) changed = true;
    return next;
  });
  return { items: out, changed };
}

/**
 * 예외 얹기 — **판정 코어 하나**(보안 서비스가 조회할 때마다 부른다). 원래 결과(통과 · 실패)에 지금 걸린 예외를 얹는다.
 * v3.78(5축 점검 1-1 — 재현): 예전에는 결과를 넣을 때 한 번만 얹어 저장했다 — 예외를 풀거나 만료돼도 다음 점검(주기는 기본 꺼짐)까지
 * 실패를 계속 가렸고, 새로 건 예외도 다음 점검까지 보이지 않았다. 이제 원래 결과를 저장하고 지금 시각 · 지금 설정으로 얹는다.
 * 이미 얹힌 항목(underlying 이 있는 옛 저장분)은 원래 결과로 되돌린 뒤 다시 얹는다.
 * @param {Array<{id:string,result:string,observed?:*,reason?:string,underlying?:string}>} items
 * @param {Map<string,{until:number,reason?:string}>} exceptions
 */
export function applyExceptions(items, exceptions, now) {
  const ex = exceptions || new Map();
  const t = Number(now);
  return items.map((it0) => {
    const it = it0.underlying ? { id: it0.id, result: it0.underlying, observed: it0.observed, ...(it0.reason ? { reason: it0.reason } : {}), ...(it0.life ? { life: it0.life } : {}) } : it0;
    const e = ex.get(it.id);
    if (e && Number(e.until) > t && (it.result === 'fail' || it.result === 'pass')) {
      return { id: it.id, result: 'exception', observed: it.observed, underlying: it.result, exceptionUntil: Number(e.until), exceptionReason: String(e.reason || '').slice(0, 200), ...(it.life ? { life: it.life } : {}) };
    }
    return it;
  });
}

/**
 * 대상 하나의 점수 요약. 점수를 내지 못하면 score null + 이유(insufficient · none).
 */
export function summarize(items, { admin = null } = {}) {
  const n = { pass: 0, fail: 0, na: 0, unread: 0, exception: 0 };
  let highFail = 0;
  for (const it of items) {
    if (Object.hasOwn(n, it.result)) n[it.result] += 1;
    if (it.result === 'fail' && checkById.get(it.id)?.severity === 'high') highFail += 1;
  }
  // 예외는 **읽어서 판정한** 항목이다 — 판정 비율(문턱)에는 판정으로 센다(원래 결과가 통과 · 실패인 것만). 점수(통과 ÷ 판정)에서는 뺀다.
  // dbg1 f1-2(재현): 예외를 분자 · 분모에서 함께 빼고 못 읽음은 분모에 남겨, 예외를 하나 걸면 6/9(83점)가 5/8 '판정 부족' 으로 점수가 사라졌다.
  let exJudged = 0;
  for (const it of items) if (it.result === 'exception' && (it.underlying === 'pass' || it.underlying === 'fail')) exJudged += 1;
  const applicable = items.length - n.na - (n.exception - exJudged);   // 판정 비율의 분모
  const judged = n.pass + n.fail;                                       // 점수의 분모
  const ratioJudged = judged + exJudged;                                // 판정 비율의 분자
  let score = null; let scoreState = 'ok';
  // 관리자가 아닌 계정으로 읽었으면 점수를 내지 않는다(반증 1 — 재현): root 전용 항목(빈 암호 · sshd 설정 · 계정 정책)을 못 읽고도
  // 판정 비율이 정확히 3분의 2 라 문턱을 넘었고, 실패가 많은 그 항목들이 빠져 오히려 점수가 높았다(비 root 83 · 같은 서버 root 78).
  if (admin === false) scoreState = 'noadmin';
  // 해당 항목이 없다(전부 해당 없음 · 판정 없는 예외) — 판정할 것이 없다
  else if (applicable <= 0) scoreState = 'none';
  // 해당 항목이 있는데 판정이 0건이면 '판정 부족'(dbg1 f1-8 — 'none' 은 현황 어느 칸에도 세어지지 않았다)
  else if (ratioJudged / applicable < SCORE_MIN_RATIO) scoreState = 'insufficient';
  // 판정한 항목이 전부 예외 — 점수의 분모가 없다
  else if (judged === 0) scoreState = 'none';
  else score = Math.round((n.pass / judged) * 100);
  return { ...n, total: items.length, applicable, judged, score, scoreState, highFail };
}

