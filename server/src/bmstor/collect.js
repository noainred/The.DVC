/**
 * bmstor/collect.js — 베어메탈 스토리지(v2.340): SSH `df` 로 서버 로컬 디스크(지정 마운트
 * 포인트)의 총/사용/가용 용량을 수집한다. 파서·검증은 순수 함수로 분리(vitest 대상).
 *
 * 명령은 POSIX `df -P -k -- <mounts...>` — -B1(GNU 전용) 대신 -k(1024 블록)로 이식성 확보.
 * ssh2 exec 는 셸을 거치므로 **마운트 경로는 엄격한 허용 문자만** 통과시킨다(명령 주입 방어).
 * df 는 없는 마운트가 섞여도 있는 것은 출력하고 exit≠0 — 있는 것은 살리고 없는 것만 오류 표기.
 */

import { markLoggedIn, markPasswordSent, wasLoggedIn, markPwUnproven, wasPwUnproven, pwUnprovenLogin, noPwLoginText, pwUnsentLogin, pwUnsentWhy, markPwUnsent } from '../sshaccess/loginMark.js';   // 점검 2회차 Q1(b) · B1 · 비밀번호를 받기 전에 받아 준 로그인
import { makeCredGate, credKey, usesOwnPassword, makeProbeOrder, PROBE_MISS_MAX, SAME_CRED_TEXT } from '../sshaccess/credGate.js';   // 점검 3회차 R3S-2 · 반증 F8: 세 경로(중앙 · 엣지 잡 · 중앙 PUSH)가 같은 일괄 문
import { isPeerRejectText } from '../util/authGuard.js';
import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { withSsh, isSshAuthError } from '../proxy/sshExec.js';
import { reqTimeoutMs } from '../agent/envTimeout.js';
import { octalHost, OCTAL_HOST_TEXT } from '../util/ipv4.js';
import { ioSampleSec, ioSampleCommand, ioResultFromExec } from './diskstats.js'; // v2.915: 디스크 I/O 표본(설계 bm-san-compare §4.1)

/** 146회차: 접속 자격이 없어 붙지 않은 결과 문구(엣지에서도 같은 판 — refs 를 들이지 않는다: 등록부 ↔ 이 모듈 순환 import 를 만들지 않게). */
export const NO_CRED_TEXT = '이 서버에 접속 자격(키 · 비밀번호)이 없어 접속하지 않았습니다(빈 비밀번호로 시도하지 않습니다) — 이 서버를 등록한 포탈의 설정 › 보안 › 키볼트(꺼져 있으면 서버 등록)에서 계정을 정하세요.';

/** 마운트 경로 검증 — 절대경로 + 안전 문자만(공백/따옴표/셸 메타문자 거부 = 명령 주입 방어). */
export const MOUNT_RE = /^\/[A-Za-z0-9._\/-]*$/;

/**
 * 마운트 목록 정규화/검증. 문자열(줄바꿈·쉼표·세미콜론 구분) 또는 배열을 받는다.
 * @returns {{mounts:string[], errors:string[]}} 중복 제거·정렬 없음(입력 순서 보존).
 */
export function sanitizeMounts(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[\n,;]/);
  const mounts = []; const errors = []; const seen = new Set();
  // v2.595(감사 C2595-04): 끝의 '/' 는 떼어 저장한다 — df 는 '/data' 로 답하는데 '/data/' 로 대조하면 영원히 '못 찾음' 이었다.
  // v2.602(SEC2602-03): 길이 검사를 **정규식보다 먼저** 한다 — `replace(/\/+$/)` 는 슬래시가 길게 이어진 입력에서 O(n²)
  //   (8만 자 ≈ 5초)였다. 끝 슬래시는 정규식 대신 루프로 뗀다(선형).
  //   예전과 같은 뜻: 두 글자 이상이면 끝 슬래시를 전부 떼고, 그 결과가 비면(슬래시만 있던 값) 버린다.
  const trimSlash = (s) => { if (s.length <= 1) return s; let e = s.length; while (e > 0 && s.charCodeAt(e - 1) === 47) e -= 1; return s.slice(0, e); };
  for (const t of raw.map((s) => String(s).trim()).filter(Boolean)) {
    if (t.length > 256) { errors.push(`마운트 경로가 너무 김: ${t.slice(0, 40)}…`); continue; }
    const m = trimSlash(t);
    if (!m) continue;
    if (!MOUNT_RE.test(m)) { errors.push(`허용되지 않는 마운트 경로: ${m} (절대경로 + 영숫자/._-/ 만)`); continue; }
    if (!seen.has(m)) { seen.add(m); mounts.push(m); }
  }
  return { mounts, errors };
}

/**
 * 사용률 — df 의 Capacity 와 같은 정의(v2.599 감사 C2599-09): used / (used + available).
 * ext4 의 예약 블록(기본 5%)은 root 만 쓸 수 있어 total 에는 들어가도 사용자가 쓸 공간이 아니다 — used/total 로 재면
 * **가용 0 인 가득 찬 디스크가 95%** 로 보인다. 분모가 0 이면(읽을 수 없는 값) 0 이 아니라 null 이다.
 */
export function dfUsedPct(usedBytes, availBytes) {
  const den = usedBytes + availBytes;
  return den > 0 ? Math.round((usedBytes / den) * 1000) / 10 : null;
}

/**
 * `df -P -k` 출력 파싱 → 요청 마운트별 용량(바이트).
 * POSIX -P 는 6컬럼(fs, 1024-blocks, used, available, capacity, mounted-on)을 보장하고,
 * mounted-on 은 마지막 컬럼이므로 공백 포함 경로도 뒤에서부터 안전하게 잡는다.
 * @returns {{mounts:Array<{mount,totalBytes,usedBytes,availBytes,usedPct}>, missing:string[]}}
 */
export function parseDfOutput(stdout, requestedMounts, stderr = '') {
  const byMount = new Map();
  const ordered = [];   // v2.604: 출력 순서(= 인자 순서) — 마운트 지점이 아닌 디렉터리 판별에 쓴다
  for (const line of String(stdout || '').split(/\r?\n/).slice(1)) { // 1행 = 헤더
    const t = line.trim();
    if (!t) continue;
    const cols = t.split(/\s+/);
    if (cols.length < 6) continue;
    // 마운트 경로에 공백이 있으면 컬럼이 6개를 넘는다 → 숫자 4개(2~5번째) 뒤 전부가 경로.
    const nums = cols.slice(1, 5);
    const totalKb = Number(nums[0]); const usedKb = Number(nums[1]); const availKb = Number(nums[2]);
    if (!Number.isFinite(totalKb) || !Number.isFinite(usedKb) || !Number.isFinite(availKb)) continue;
    const mount = cols.slice(5).join(' ');
    const totalBytes = totalKb * 1024; const usedBytes = usedKb * 1024; const availBytes = availKb * 1024;
    const row = {
      mount, totalBytes, usedBytes, availBytes,
      usedPct: dfUsedPct(usedBytes, availBytes),
    };
    byMount.set(mount, row);
    ordered.push(row);
  }
  /*
   * v2.604(감사 COL-2604-05): 마운트 지점이 아닌 **디렉터리**(예: '/' 위의 '/var')를 넣으면 df 는 그 디렉터리가 속한
   *   파일시스템의 줄('/ ')을 찍는다 — Mounted-on 이름으로만 대조하면 '/var' 는 '미발견(미마운트/오타)' 이 되는데 그 말은
   *   틀리다(경로는 있다). df -P 는 **인자마다 한 줄을 인자 순서대로** 찍고, 없는 경로는 stderr 에 적고 줄을 건너뛴다.
   *   그래서 stderr 에 나온 경로를 빼고 남은 인자 수가 출력 줄 수와 **정확히 같을 때만** 순서로 짝을 짓는다
   *   (다르면 판단 근거가 없으므로 예전처럼 이름 대조만 한다). 디렉터리는 그 파일시스템의 용량을 자기 것으로
   *   보이지 않게 mounts 에 넣지 않고, missing 에 **사유를 붙여** 남긴다(화면이 '미발견' 목록에 그대로 보여 준다).
   */
  const req = requestedMounts || [];
  const errPaths = new Set();
  for (const l of String(stderr || '').split(/\r?\n/)) {
    const em = /^df:\s*['‘"]?(\/[^'’":]*)['’"]?:/.exec(l.trim());
    if (em) errPaths.add(em[1]);
  }
  const live = req.filter((m) => !errPaths.has(m));
  const paired = live.length === ordered.length ? new Map(live.map((m, i) => [m, ordered[i]])) : null;
  const under = (fs, p) => fs === '/' ? p.startsWith('/') : p.startsWith(`${fs}/`);
  const mounts = []; const missing = []; const notMountPoints = [];
  for (const m of req) {
    const hit = byMount.get(m);
    if (hit) { mounts.push(hit); continue; }
    const row = paired?.get(m);
    if (row && under(row.mount, m)) {
      notMountPoints.push({ path: m, mount: row.mount });
      missing.push(`${m} (마운트 지점 아님 — ${row.mount} 파일시스템 안의 디렉터리)`);
      continue;
    }
    missing.push(m); // df 가 그 마운트를 못 찾음(미마운트/오타) — 서버 전체 실패로 만들지 않는다
  }
  return { mounts, missing, notMountPoints };
}

/**
 * 서버 1대 수집 — SSH 접속 → df 실행 → 파싱. 실패해도 throw 하지 않고 {ok:false, error}.
 * @param {{host,port,username,password,mounts:string[]}} server
 * @param {{signal?:AbortSignal, onLoggedIn?:() => void, onPasswordSent?:() => void}} [o]  로그인 · 비밀번호 송신 표시(계정 탐침 판정 — sshaccess/accountGate · loginMark)
 * @returns {Promise<{ok:boolean, mounts:Array, missing?:string[], error?:string}>}
 */
/**
 * 4회차 상태 R4S-3(재현 — 탐침이 된 수집이 멈추면 같은 공통 계정의 다른 서버가 시한 없이 기다렸다): 중앙 수집 한 대의 **장비 시한**(세션을 실제로 끊는다 — withDeadline + signal).
 *   로그인 시한 + df exec 시한 + I/O 표본(켜졌으면 표본 + 20초) + 여유 10초 — 세션이 쓸 수 있는 시간보다 크다(산수를 시험이 고정).
 */
export function collectDeadlineMs(env = process.env) {
  const ready = reqTimeoutMs(env.BMSTOR_SSH_TIMEOUT_MS, 15_000);
  const execMs = reqTimeoutMs(env.SSH_EXEC_TIMEOUT_MS, 60_000, { max: 1_800_000 });
  const sec = ioSampleSec(env);
  return ready + execMs + (sec > 0 ? (sec + 20) * 1000 : 0) + 10_000;
}
export async function collectServer(server, { signal, onLoggedIn = null, onPasswordSent = null, onUnproven = null } = {}) {
  const { mounts, errors } = sanitizeMounts(server.mounts);
  if (!mounts.length) return { ok: false, mounts: [], error: errors[0] || '측정할 마운트 포인트가 없습니다.' };
  // 7b: 키 · 공통 계정 참조를 해석하지 못했으면 접속하지 않는다(bmusage/onboard/refs.js withResolvedAuth — 빈 비밀번호로 시도해 계정을 잠그지 않게).
  if (server.authError) return { ok: false, mounts: [], error: String(server.authError).slice(0, 300), credCode: String(server.authErrorCode || 'cred').slice(0, 40) };   // credCode — 화면이 까닭을 가르는 표지만(정지 판정 · 사용 기록은 예전처럼 문구 · authErrorCode 를 본다)
  // 점검 2회차 Q1(b) · B1: 로그인 뒤 실패는 markLoggedIn(계정 탐침이 성공으로 본다 — 직렬 풀기 금지) · 비밀번호를 보낸 뒤 판정 모름은 markPasswordSent
  let logged = false; let pwSent = false; let keySent = false; let unproven = false;   // keySent — 키를 실제로 냈다(19회차 PN-L8) · unproven — 서버가 비밀번호를 받기 전에 로그인을 받아 줬다(loginMark.js — 읽은 것은 그대로 · 비밀번호의 판정은 아니다)
  // 146회차(141 결정 D2): 비밀번호도 키도 없으면 접속하지 않는다 — 엣지 위임 잡(agent/bmstorWorker) · 중앙 PUSH(/api/collector/bmstor-collect)가 받은 서버도
  //   이 함수로 붙는다(옛 중앙이 빈 비밀번호를 실어 보내도 root + 빈 비밀번호로 로그인하지 않는다). 중앙 경로는 refs.withResolvedAuth 가 먼저 막는다(not-configured).
  if (!server.privateKey && !(typeof server.password === 'string' && server.password)) return { ok: false, mounts: [], error: NO_CRED_TEXT, authErrorCode: 'not-configured' };
  if (octalHost(server.host)) return { ok: false, mounts: [], error: OCTAL_HOST_TEXT, notConnected: true };   // v3.141(7E-4): 0 을 채운 주소는 접속하지 않는다(withSsh 도 던진다) — 문이 닿지 않은 서버로 세지 않게 여기서 말한다
  try {
    const r = await withSsh({
      host: server.host, port: Number(server.port) || 22,
      username: server.username || 'root', password: server.password || '',
      privateKey: server.privateKey || undefined, passphrase: server.passphrase || undefined,
      readyTimeout: reqTimeoutMs(process.env.BMSTOR_SSH_TIMEOUT_MS, 15_000),   // v2.605 TIM2605-04: [1초, 10분]
      singlePasswordAttempt: true,   // v3.25 반증 F1: 비밀번호는 한 번만(k-i 재시도 없음 — 계정 잠금 횟수)
      onPasswordSent: () => { pwSent = true; try { onPasswordSent?.(); } catch { /* */ } },
      onKeySent: () => { keySent = true; },
      ...(signal ? { signal } : {}),
    }, async ({ exec }) => {
      logged = true; unproven = pwUnprovenLogin({ privateKey: server.privateKey, sent: pwSent, keySent });
      if (!unproven) try { onLoggedIn?.(); } catch { /* */ }   // 일괄 문의 '로그인 순간 대기자 풀기' 는 비밀번호로 확인된 로그인만(묻지 않고 받아 준 로그인으로 같은 비밀번호를 풀어 보내지 않는다)
      else try { onUnproven?.(); } catch { /* */ }   // 19회차 PN-L2: 묻지 않고 받아 준 로그인 — 판정 없이 탐침 자리만 놓는다(credGate · accountGate)
      const out = await exec(`df -P -k -- ${mounts.join(' ')}`);
      // v2.915: 같은 세션에서 디스크 I/O 표본(상수 명령 · 입력 없음). df 가 요청 마운트를 하나도 못 찾았으면 I/O 는 시도하지 않는다.
      //   시한 = 표본 간격 + 20초(명령 자체는 cat 넷 · sleep 하나). 0 이면 끔(df 만 — 예전 동작).
      const sec = ioSampleSec();
      const dfOk = parseDfOutput(out.stdout, mounts, out.stderr).mounts.length > 0;
      const io = sec > 0 && dfOk ? await exec(ioSampleCommand(sec), (sec + 20) * 1000) : null;
      return { out, io, sec };
    });
    const { mounts: rows, missing } = parseDfOutput(r.out.stdout, mounts, r.out.stderr);
    if (!rows.length) {
      const err = (r.out.stderr || '').trim().split('\n')[0] || 'df 출력에서 요청 마운트를 찾지 못했습니다.';
      const o = markLoggedIn({ ok: false, mounts: [], missing, error: err });
      return unproven ? markPwUnproven(o) : o;
    }
    const ioPart = r.sec > 0 ? ioResultFromExec(r.io) : { io: null, ioError: 'I/O 표본 꺼짐(BMSTOR_IO_SAMPLE_SEC=0)' };
    const ok = { ok: true, mounts: rows, missing, ...ioPart };
    return unproven ? markPwUnproven(ok) : ok;
  } catch (e) {
    // v2.590(감사 F2): 자격증명 거부를 출처에서 못 박는다 — 폴러가 주기 수집을 멈출 수 있게. 엣지도 회신에 이 표지를
    // 싣는다(agent/bmstorWorker.js — 8E-3). 표지가 없는 회신(옛 엣지)은 폴러가 문구(ssh2 정식 문구)로 본다.
    // v3.141: 비밀번호를 보내지 않은 채 끝난 것은 까닭의 글로 바꾼다 — 비밀번호 로그인을 받지 않는 서버면 거부가 아니다(loginMark — 중앙은 옛 엣지의 회신을 글로 가른다).
    const denied = !logged && isSshAuthError(e); const how = { denied, privateKey: server.privateKey, sent: pwSent }; const noPw = noPwLoginText(e, how);
    const out = { ok: false, mounts: [], error: pwUnsentWhy(e, how) || e.message, ...(denied && !noPw ? { authFailed: true } : {}) };
    if (logged) return unproven ? markPwUnproven(markLoggedIn(out)) : markLoggedIn(out);
    if (pwUnsentLogin(how)) return markPwUnsent(out);
    return pwSent && !out.authFailed ? markPasswordSent(out) : out;
  }
}

/*
 * 점검 3회차 R3S-2 · 반증 F8(코드 확정): **서버 단독 비밀번호**(공통 계정 · 키 아님)는 이 호출 하나(= 중앙 주기 · 엣지 위임 잡 · 중앙 PUSH 한 번)의 일괄 문을 지난다
 *   (sshaccess/credGate.js — 같은 계정명 · 비밀번호는 탐침 하나의 결과를 본 뒤에 · 거부 · 보낸 뒤 모름이면 나머지를 보내지 않음 · 연결 실패 PROBE_MISS_MAX 연속이면 이번엔 보류).
 *   엣지 위임 잡에는 키 · 공통 계정 서버를 싣지 않으므로(bmstor/poller.js) 엣지 경로는 전부 서버 단독 비밀번호다 — 예전에는 폴러만 문을 씌워 그 법인은 주기 한 번에 N번 받았다.
 *   탐침은 로그인되는 순간 대기자를 푼다(onLoggedIn — 반증 F5) · 실행 순서만 탐침 순서(bmOwnPwOrder — 최근 닿은 서버부터 · 거부 · 보낸 뒤 모름은 맨 뒤)이고 결과는 입력 자리 그대로.
 *   비밀번호를 보냈는데 답이 두 번 이어 없던 서버는 30분 쉰다(8E-1 — order.resting). 사람이 누른 ‘지금 수집’(서버 객체의 `manual` — 엣지로 보내는 서버에도 중앙이 싣는다)은 쉬지 않는다.
 *   보내지 않은 결과는 authErrorCode(same-cred-* · account-login-unknown) — 문구는 인증 실패로 읽히지 않는다(엣지 회신은 이 칸을 빼고 문구만 보낸다 · 중앙 서버별 정지가 문구를 본다 — 시험이 고정).
 */
const bmRejected = (r) => r?.authFailed === true;
const bmPeerRefused = (r) => isPeerRejectText(String(r?.error || ''));   // 호스트키 · 인증서 불신은 비밀번호 전에 끊긴다 — 연결 실패 연속으로 세지 않는다
/** 문이 보내지 않은 결과(스토리지 결과 모양). */
export const sameCredHeld = (code) => ({ ok: false, mounts: [], error: SAME_CRED_TEXT[code] || SAME_CRED_TEXT['same-cred-rejected'], authErrorCode: code });
/** 탐침 순서 — 프로세스 하나에 하나(중앙 폴러 · 엣지 워커가 각자 · 주기를 넘어 남는다 · 상한). */
export const bmOwnPwOrder = makeProbeOrder();

/** 일괄 문 하나(스토리지 판정 표지 · 결과 모양) — collectMany 가 호출마다 하나 만들고, 엣지 워커는 한 번 인출한 잡 여럿이 하나를 나눠 쓴다(재반증 R4 — 밀린 잡을 한꺼번에 받으면 잡마다 1번씩 더 갔다). */
export const makeBmstorCredGate = ({ held = sameCredHeld } = {}) => makeCredGate({ rejected: bmRejected, skip: bmPeerRefused, missMax: PROBE_MISS_MAX, held, recheck: true });

/** 소규모 동시성 풀 — 서버 수십 대를 한꺼번에 SSH 하지 않게 제한(기본 4). collect(s, { onLoggedIn }) — 서버 단독 비밀번호면 두 번째 인자로 탐침의 로그인 순간을 받는다. */
export async function collectMany(servers, { concurrency = envPositive(process.env.BMSTOR_CONCURRENCY, 4), collect = collectServer, held = sameCredHeld, order = bmOwnPwOrder, credGate = makeBmstorCredGate({ held }) } = {}) {
  const list = [...servers];
  const results = new Array(list.length);
  const seq = order.order(list.map((s, i) => ({ s, i })), (x) => x.s?.id);
  let idx = 0;
  const worker = async () => {
    while (idx < seq.length) {
      const { s, i } = seq[idx++];
      const byHand = s.manual === true; const rest = !byHand && order.resting(s); let out;
      if (rest) out = held('account-login-unknown');
      else if (usesOwnPassword(s)) {
        out = await credGate(credKey(s), (hooks) => collect(s, { onLoggedIn: hooks.loggedIn, onUnproven: hooks.unproven }), { again: !byHand && order.unsent(s.id) });
      } else out = await collect(s);
      if (!rest) order.note(s.id, out, bmRejected, bmPeerRefused, s);   // 공통 계정 서버도(v3.141 — 7E-1): 계정 탐침은 하나씩이라 앞쪽이 비밀번호를 받지 않는 서버들이면 주기마다 줄을 섰다 — 통하던 서버가 먼저 가면 나머지는 동시에 간다
      const row = wasLoggedIn(out) ? markLoggedIn({ id: s.id, ...out }) : { id: s.id, ...out };
      results[i] = wasPwUnproven(out) ? markPwUnproven(row) : row;   // 비밀번호를 받기 전에 받아 준 로그인 표시도 잇는다   // 3회차 F4: 펼쳐도 로그인 표시를 잇는다   // v3.24: 폴러가 계정 탐침(sshaccess/accountGate)으로 감싼 함수를 넘긴다
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length)) }, worker));
  return results;
}
