/**
 * Small SSH helper built on ssh2: connect, run commands, and upload files via
 * SFTP. Shared by the proxy auto-deploy and the agent auto-deploy features.
 * Returns a structured log so the UI can show what happened on the remote host.
 */

import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { Client as SSHClient } from 'ssh2';
import crypto from 'node:crypto';
import net from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import { createRequire } from 'node:module';
import { reqTimeoutMs } from '../agent/envTimeout.js';
import { withDeadline, deadlineMs } from '../util/deadline.js';
import { checkPeer, peerApproveWhere } from '../security/peerTrust.js';
import { sendGate } from '../util/sendGuard.js';
import { octalHost, OCTAL_HOST_TEXT } from '../util/ipv4.js';
// v2.605(감사 TIM2605-04 — 재현): 'Number(env) || 기본값' 은 음수·2^31 초과를 통과시켜 setTimeout 이 1ms 가 됐다 —
//   SSH_EXEC_TIMEOUT_MS=3000000000 이면 모든 SSH 수집(스토리지·SAN·PDU·베어메탈)의 exec 가 2ms 만에 '타임아웃' 이었다.
//   [1초, 30분] 에 가둔다(빈 값·0·비숫자는 기본값).
const SSH_READY_TIMEOUT_MS = reqTimeoutMs(process.env.SSH_READY_TIMEOUT_MS, 60_000);
const SSH_EXEC_TIMEOUT_MS = reqTimeoutMs(process.env.SSH_EXEC_TIMEOUT_MS, 60_000, { max: 1_800_000 });
/**
 * v2.736: 스스로 끝나는데 **오래 걸리는** 명령(아이실론 `du` — 사용자 보고 "원격으로 돌리는데 10분이 넘게 걸릴 때도 있어")만
 * `{ long: true }` 로 상한을 연다. 기본 관문(30분)은 그대로다 — 다른 호출부의 env 값이 넓어지지 않게.
 * v2.739: 2시간 → 3시간(사용자 요청 "대기 시간을 최대 3시간까지"). `util/deadline.js DEADLINE_LONG_MAX_MS` 와 같은 값이다
 * (세션 시한이 명령 시한보다 짧으면 명령 결과가 버려진다 — 세션 쪽도 `withDeadline(…, { long: true })` 로 연다).
 */
export const EXEC_LONG_MAX_MS = 10_800_000;
/**
 * v2.606(TIM2606-03): 호출자가 넘긴 명령 시한의 **단일 관문**. v2.605 는 이 모듈의 env 만 좁혔는데 호출자
 * (SANSW_CLI_TIMEOUT_MS·STORAGE_CLI_TIMEOUT_MS …)가 2^31 초과·NaN 을 넘기면 `Math.max(1000, v)` 가 그대로
 * setTimeout 으로 가 1ms 에 '타임아웃' 이 됐다. 호출자 env 를 전부 쫓지 않아도 여기서 [1초, 30분] 에 가둔다
 * (숫자 아님·0 이하는 SSH_EXEC_TIMEOUT_MS).
 */
export function execTimeoutMs(v, { long = false } = {}) {
  return reqTimeoutMs(v, SSH_EXEC_TIMEOUT_MS, { max: long ? EXEC_LONG_MAX_MS : 1_800_000 });
}

/**
 * SSH 호스트키 확인(2026-10-09 검토 S-01) — **모든 SSH 연결이 지나는 단일 관문**이다(이 모듈의 connect 와 웹 SSH
 * 게이트웨이 `proxy/sshGateway.js` 가 같은 함수를 쓴다).
 *
 * 왜: ssh2 는 `hostVerifier` 가 없으면 **어떤 호스트키든 받아들인다**(ssh2/lib/protocol/kex.js 'Host accepted by
 * default'). 경로·DNS 를 가로챈 쪽이 자기 SSH 서버로 접속을 유도하면 포탈은 장비 비밀번호를 그대로 보냈다.
 * hostVerifier 는 키 교환(KEX) 안에서, **인증(비밀번호 전송) 이전에** 불린다 — 여기서 false 면 ssh2 가
 * 'Host denied (verification failed)' 로 끊고 비밀번호는 서버에 닿지 않는다(테스트가 서버 쪽 authentication 이벤트 0 으로 고정).
 *
 * 판정은 `security/peerTrust.js checkPeer('ssh', host, port, 지문)` 하나다(정책 enforce/observe·승인·거부·변경 감지는
 * 그 모듈이 소유). 지문은 OpenSSH `ssh-keygen -lf` 와 같은 표기 `SHA256:<base64, 패딩 없음>` — 관리자가 장비 콘솔에서
 * 직접 확인한 값과 눈으로 대조할 수 있어야 한다.
 *
 * ⚠⚠ 거부 오류는 **인증 실패가 아니다** — `code = SSH_HOSTKEY_ERROR_CODE`, 문구에 '인증'·authentication 을 쓰지 않는다.
 *   수집기들은 `isSshAuthError`·`util/authGuard.js isAuthFailureText` 로 '계정 잠금 방지 주기 정지' 를 판정하는데,
 *   호스트키 거부를 인증 실패로 읽으면 ① 사용자가 멀쩡한 비밀번호를 고치고 ② 주기 수집이 '인증 정지' 된다
 *   (자격증명을 바꿔야 풀리는 정지라 키를 승인해도 다시 붙지 않는다). 조치는 '설정에서 지문 승인' 이다.
 *   문구에 장비 호스트명도 넣지 않는다(이름에 '…-403' 이 있으면 문구 판정 \b403\b 에 걸린다 — 호출자 화면이 장비를 이미 안다).
 */
export const SSH_HOSTKEY_ERROR_CODE = 'SSH_HOSTKEY_UNTRUSTED';

/** ssh2 hostVerifier 가 주는 키(Buffer — SSH wire 형식 공개키) → 'SHA256:<base64>'(OpenSSH 표기). */
export function sshHostKeyFingerprint(key) {
  if (!Buffer.isBuffer(key) || !key.length) return '';
  return `SHA256:${crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
}

/** 공개키 blob 의 첫 문자열(키 종류 — 'ssh-ed25519'·'ecdsa-sha2-nistp256' …). 못 읽으면 ''. */
export function sshHostKeyAlgo(key) {
  try {
    if (!Buffer.isBuffer(key) || key.length < 5) return '';
    const n = key.readUInt32BE(0);
    if (n < 1 || n > 64 || key.length < 4 + n) return '';
    const s = key.toString('latin1', 4, 4 + n);
    return /^[\x21-\x7e]+$/.test(s) ? s : '';
  } catch { return ''; }
}

const HOSTKEY_REASON_TEXT = Object.freeze({
  unknown: '아직 승인되지 않은 장비 키입니다',
  changed: '승인(또는 관찰)된 키와 다릅니다 — 장비 키가 교체됐거나 다른 서버로 연결됐을 수 있습니다(같은 주소 뒤에 서버가 여럿인 로드밸런서면 서버마다 지문을 확인해 추가 승인합니다)',
  rejected: '관리자가 거부한 키입니다',
  'not-approved': '관찰만 된 키입니다(정책이 승인된 지문만 허용으로 바뀌었습니다)',
  'bad-fingerprint': '서버가 내민 키를 읽지 못했습니다',
  internal: '장비 신뢰 저장소를 확인하지 못했습니다',
});

/**
 * 키 하나를 판정한다(순수에 가까운 래퍼 — 상태 기록은 checkPeer 가 한다). 저장소 오류는 **닫는 쪽**(거부)이다:
 * 판정을 못 하는데 통과시키면 그것이 곧 무음 TOFU 다.
 * @returns {{ok:boolean, reason:string, fp:string, algo:string, mode?:string, host:string, port:number}}
 */
export function verifySshHostKey(host, port, key) {
  const fp = sshHostKeyFingerprint(key);
  const algo = sshHostKeyAlgo(key);
  const p = Number(port) || 22;
  try {
    const r = checkPeer('ssh', host, p, fp, { algo });
    return { ok: !!r.ok, reason: r.reason, mode: r.mode, fp, algo, host: String(host ?? ''), port: p };
  } catch (e) {
    console.warn(`[sshExec] 호스트키 판정 실패(연결 거부): ${e?.message || e}`);
    return { ok: false, reason: 'internal', fp, algo, host: String(host ?? ''), port: p };
  }
}

/** ssh2 `hostVerifier` 옵션 — 판정 결과를 onResult 로 넘긴다(오류 문구를 바꾸는 데 쓴다). */
export function makeSshHostVerifier(host, port, onResult) {
  return (key) => {
    const r = verifySshHostKey(host, port, key);
    try { onResult?.(r); } catch { /* */ }
    return r.ok;
  };
}

/**
 * 호스트키 거부 오류 — 인증 실패와 구분되는 code·문구(머리말 ⚠⚠).
 * v2.731(A1-02): 승인할 노드를 말한다 — 엣지가 만든 이 문구는 스냅샷 오류로 중앙 화면에 그대로 실리는데, 승인 저장소는 노드마다
 * 따로라 중앙에서는 승인할 수 없다(peerTrust.js peerApproveWhere — 엣지 이름은 인증 판정 낱말이 없을 때만 싣는다).
 */
/**
 * 오류 문구를 n 자로 자르되 끝의 장비 신뢰 표지(`[SSH_HOSTKEY_UNTRUSTED]`)는 남긴다(점검 3회차 R3S-2 재반증 R1 — 재현): 표지는 문구 맨 끝에 붙는데
 *   bm-usage OS 수집기가 300자로 잘라 표지가 사라졌다 — 일괄 문의 호스트키 건너뜀(skip)이 듣지 않아 정상 서버가 ‘망 끊김 추정’ 으로 보류됐고 결측 사유도 host-key 가 아니라 ssh-error 였다.
 */
export function clipSshError(msg, n = 300) {
  const s = String(msg ?? '');
  if (s.length <= n) return s;
  const tag = `[${SSH_HOSTKEY_ERROR_CODE}]`;
  return s.includes(tag) ? `${s.slice(0, Math.max(0, n - tag.length - 2))}… ${tag}` : s.slice(0, n);
}
export function sshHostKeyError(r = {}) {
  const why = HOSTKEY_REASON_TEXT[r.reason] || HOSTKEY_REASON_TEXT.unknown;
  let where = { text: '설정 › 장비 신뢰(SSH 호스트키·TLS 인증서)', note: '' };
  try { where = peerApproveWhere(); } catch { /* 문구만 덜 구체적이 된다 — 거부 판정은 그대로 */ }
  const err = new Error(
    `SSH 호스트키 확인 거부 — 이 장비가 내민 키(${r.algo || '종류 미상'} ${r.fp || '지문 없음'})는 ${why}. 비밀번호는 보내지 않았습니다. `
    + `장비 콘솔 등 별도 경로로 지문을 확인한 뒤 관리자가 ${where.text}에서 승인해야 연결됩니다${where.note ? `(${where.note})` : ''}. `
    + `[${SSH_HOSTKEY_ERROR_CODE}]`,
  );
  err.code = SSH_HOSTKEY_ERROR_CODE;
  err.level = 'host-key';
  err.hostKey = { fp: r.fp || '', algo: r.algo || '', reason: r.reason || 'unknown', mode: r.mode || null };
  return err;
}

/** 오류가 호스트키 거부인가 — 객체(code)·문구(표지) 둘 다 본다(문구만 남은 결과 객체에서도 판정되게). */
export function isSshHostKeyError(err) {
  if (!err) return false;
  if (err.code === SSH_HOSTKEY_ERROR_CODE) return true;
  return String(err.message ?? err).includes(`[${SSH_HOSTKEY_ERROR_CODE}]`);
}
/**
 * 구형 장비 호환 알고리즘(v2.421). ssh2 기본 목록은 현대 알고리즘만 켜 두는데, 구형 Fabric OS/iDRAC 등은
 * diffie-hellman-group1-sha1 · ssh-dss · aes-cbc · hmac-sha1-96 만 제공하는 경우가 있어 "no matching key
 * exchange algorithm" 으로 핸드셰이크가 실패한다. 이때 **1회만** 라이브러리가 지원하는 전 목록으로 재시도한다
 * (SSH_LEGACY_FALLBACK=0 으로 끔). 호스트키 확인(S-01, 위 verifySshHostKey)은 이 재시도에도 그대로 걸린다 — 알고리즘
 * 호환과 키 신뢰는 별개다. 약한 알고리즘 사용은 추적 로그에 남긴다.
 */
const LEGACY_FALLBACK = process.env.SSH_LEGACY_FALLBACK !== '0';
const LEGACY_ALGOS = (() => {
  try {
    const c = createRequire(import.meta.url)('ssh2/lib/protocol/constants.js'); // 공개 API 가 아니라 방어적으로 로드
    return { kex: c.SUPPORTED_KEX, serverHostKey: c.SUPPORTED_SERVER_HOST_KEY, cipher: c.SUPPORTED_CIPHER, hmac: c.SUPPORTED_MAC };
  } catch { return null; }
})();
const NO_MATCH = /no matching (key exchange|host key|cipher|MAC|compression)|Handshake failed/i;

/*
 * 17회차(반증 R16-L2): keyboard-interactive 프롬프트가 **비밀번호를 묻는가** — 글이 비밀번호 낱말을 담고 일회용 코드 · 토큰 낱말을 담지 않을 때만(서버가 준 글자 — 길이를 먼저 자른다 ·
 *   앵커 없는 반복 없음). 'Passcode' 는 비밀번호 낱말이 아니다(password 가 아님). 모르는 글(PIN 등)은 묻지 않는 것으로 본다(보내지 않는 쪽).
 * 19회차(R18-L4 — 15개 표 중 7개 어긋남 · 재현): ① 'One-time password (OATH)' · 'One Time Password' · '2차 비밀번호' 는 코드다(비밀번호 낱말이 있어도) —
 *   코드 낱말에 one-time · oath · 2차 · 2단계 · motp 등을 더했다. ② 프롬프트에 든 **계정 · 호스트 이름**의 code · token · otp 는 코드 낱말이 아니다 —
 *   '@' 가 든 토막(user@host · user@REALM)은 빼고 보고, 영어 코드 낱말은 낱말 경계로 본다('svc_token' · 'decoder' · 'barcode01' 은 이름이다). 토막 나누기는 공백 한 번 쪼개기(선형).
 *   'for <이름>' 의 이름은 빼지 않는다 — 'Password for OTP:' 같은 코드 프롬프트에 비밀번호를 보내게 된다(이름이 낱말 그대로 code · token 이면 보내지 않는 쪽 — 한계).
 */
const PW_PROMPT_RE = /password|passwd|암호|비밀번호/i;
// 20회차(반증 R20-L4 — 재현): ① 영어 코드 낱말의 경계는 '글자 · 숫자 · 밑줄 · 하이픈이 아닌 것'(\b 는 하이픈을 경계로 봐 'code-runner' · 'svc-code-deploy' 계정 이름을 코드로 읽었다) ·
//   ② 비밀번호 낱말에 붙은 코드 낱말('OTPpassword' · 'password_otp')은 코드다 · ③ 코드 낱말 더함 — 1회용 · 일회 용 · 보안카드 · SecurID · Challenge · 2factor.
//   모두 앵커 · 고정 낱말의 선택지뿐(중첩 반복 없음 — 길이는 위에서 200자로 자른다).
// 21회차(반증 R21-L4): 낱말 더함 — duo · sms · 2-factor · secondfactor · 일회성 · 추가 인증 · 이름 토막(점 · 역슬래시가 글자 사이에 든 것 — mfa.svc · CORP\\otp · token.example.com ·
//   소유격 verify's)은 빼고 본다(비밀번호 낱말이 든 토막은 빼지 않는다 — 'Password.OTP').
// 22회차(반증 R22-M1 — 재현 · 21회차 판이 만든 회귀): 21회차 판은 이름을 가리려고 **경계 글자**에 빗금 · 점 · 역슬래시 · 따옴표를 더해 'Password/OTP' · 'OTP/Password' ·
//   'Password (MFA/OTP)' · 'Password.OTP' · "Enter 'otp' password" 를 비밀번호 프롬프트로 읽었다(코드 자리로 비밀번호가 나간다). 경계는 20회차 판(글자 · 숫자 · 밑줄 · 하이픈이 아닌 것)으로
//   되돌리고, 이름은 토막째 뺀다. 낱말 rsa · dynamic · 임시 는 뺐다(R22-L1 — 'RSA key password' · 'Dynamic DNS password' · 임시 비밀번호 변경 프롬프트가 보통 말이다).
const CODE_CORE = '(?:codes?|otp|[mth]otp|tokens?|passcode|verification|verify|one[ -]?time|oath|2fa|mfa|2[ -]?factor|two[ -]?factor|second[ -]?factor|authenticator|yubikey|securid|challenge|duo|sms)';
const CODE_WORD_RE = new RegExp(`(?:^|[^a-z0-9_-])${CODE_CORE}(?=$|[^a-z0-9_-])|코드|일회용|일회 ?용|일회성|1회 ?용|보안 ?카드|인증 ?번호|추가 ?인증|2 ?차|이차|2 ?단계`, 'i');
const GLUED_CODE_RE = new RegExp(`(?:password|passwd)[_-]?${CODE_CORE}|${CODE_CORE}[_-]?(?:password|passwd)`, 'i');
/** 이름 토막인가 — user@host · 점 · 역슬래시가 글자 사이에 든 것 · 소유격('s) — 비밀번호 낱말이 든 토막은 이름으로 보지 않는다. */
const NAME_PIECE_RE = /@|[a-z0-9][.\\][a-z0-9]/i;
const POSSESSIVE_RE = /^\(?([\w.-]{1,64})'s\b/i;
/*
 * 23회차(반증 R23-L1 — 재현): 이름은 **이름이 올 자리**의 토막만 뺀다 — 맨 앞 토막 · 'for' 바로 뒤 · 괄호로 싸인 토막('@' 토막은 어디서든 이름).
 *   22회차 판은 자리를 보지 않아 'Password and otp.code' · 'Password + OTP(v2.0)' · 'Password and OTP\\PIN' 같은 코드 프롬프트의 토막을 이름으로 빼 비밀번호로 답했다.
 *   소유격은 밑말이 코드 낱말이 아닐 때만 이름이다("verify's" 는 이름일 수도 있지만 'otp's' 와 가르지 못한다 — 보내지 않는 쪽: 답하지 않음).
 */
const namePiece = (w, i, ws) => {
  if (PW_PROMPT_RE.test(w)) return false;
  if (w.includes('@')) return true;
  const atName = i === 0 || /^for$/i.test(ws[i - 1] || '') || /^\(.*\)[:,]?$/.test(w);
  if (!atName) return false;
  if (NAME_PIECE_RE.test(w)) return true;
  const m = POSSESSIVE_RE.exec(w);
  return !!m && !CODE_WORD_RE.test(` ${m[1]} `);
};
/** 일회용 코드 · 토큰을 묻는 프롬프트인가(코드 낱말이 있다 — 이름 자리의 이름 토막은 빼고 본다). 비밀번호 낱말과 무관하다. */
/** 26회차(반증 R26-L2): '비밀번호' 낱말은 앞 200자와 뒤 200자에서 찾는다 — 접힌 프롬프트(안내 + 줄바꿈 + 'Password:')의 묻는 말이 끝에 있다. 400자로 묶인다(선형). */
const clip = (text) => { const s = String(text ?? ''); return s.length <= 400 ? s : `${s.slice(0, 200)} ${s.slice(-200)}`; };
/**
 * 27회차(반증 R27-L1 · L2 — 재현): 코드 낱말은 **자르지 않고** 1,000자까지 통째로 본다(26회차 판은 앞뒤 200자만 봐 가운데의 'verification code' 를 놓치고 비밀번호로 답했고,
 *   자른 자리가 낱말을 쪼개 'en|code' 같은 조각을 코드 낱말로 읽었다). 1,000자를 넘으면 앞 500자 · 뒤 500자이고, 자른 끝에 걸친 토막은 버린다(조각을 낱말로 읽지 않게 · 선형 — 한 번 훑기).
 */
const isSpace = (c) => /\s/.test(c);   // 28회차(R28-L1): NBSP · 전각 공백도(/\s/ 와 같게)
const codeText = (text) => {
  const s = String(text ?? '');
  if (s.length <= 1000) return s;
  let i = 500; while (i > 0 && !isSpace(s[i - 1])) i -= 1;
  let j = s.length - 500; while (j < s.length && !isSpace(s[j])) j += 1;
  if (i === 0) i = 500;               // 28회차(R28-L1): 자를 곳(빈칸)이 없으면 버리지 않고 500자에서 자른다(앞 500자가 통째로 버려졌다)
  if (j >= s.length) j = s.length - 500;
  return `${s.slice(0, i)}\n${s.slice(j)}`;
};
export function isCodePrompt(text) {
  const s = codeText(text);
  const ws = s.split(/\s/);
  const bare = ws.filter((w, i) => !namePiece(w, i, ws)).join(' ');   // 이름 자리의 이름 토막은 빼고 본다
  return CODE_WORD_RE.test(bare) || GLUED_CODE_RE.test(bare);
}
export function isPasswordPrompt(text) {
  return PW_PROMPT_RE.test(clip(text)) && !isCodePrompt(text);
}
/*
 * 2단계(일회용 코드 · 토큰)를 마치지 못한 로그인의 오류 셋 — 셋 모두 level 'client-authentication'(isSshAuthError 참 · 17 · 19회차 그대로).
 * 20회차(반증 R20-H1 — 재현 · 사용자 결정 2026-12-25 '이번엔 예전 꼴'): **둘째 대화부터**의 오류(비밀번호를 보냄)를 인증 실패 꼴로 — level 에 더해 문구에
 *   '인증 실패(authentication failed)' 를 넣어 글로만 가르는 호출부(사용률 폴러 · 연결 시험 · 엣지 결과)도 거부로 본다. 19회차 판은 level 도 낱말도 없어
 *   주기 수집기 넷이 멈추지 않고 같은 비밀번호를 주기마다 다시 보냈다(GPU 폴 VM 6대 — 수정 전 3 · 0 · 0 · 0 → 6 · 6 · 6 · 6).
 *   '판정 모름' 은 표지 `pwVerdictUnknown` 으로만 — 그것을 읽는 것은 비밀번호 일괄 변경(pwrotate chSsh — 보낸 뒤 판정 모름 'error')뿐이다.
 *   대가(예전과 같음): 비밀번호가 맞았을 수도 있는 계정이 계정 장부에서 거부로 세어진다. 그 서버만 따로 멈추는 장치는 장부 재설계 회차에서 만든다.
 * 21회차(반증 R21-M1 — 재현): 결정의 범위는 둘째 대화다. 20회차 첫 판은 나머지 둘(첫 대화 — 비밀번호를 보내지 않음 · 부분 성공 — 비밀번호가 맞음)의 문구에도 같은 낱말을 넣어
 *   글로 가르는 호출부가 그 둘을 '로그인 거부' 로 셌다(보내지 않은 서버 하나가 공통 계정 전체를 멈춤 · 연결 시험이 수정 전과 다름) — 두 문구를 19회차 그대로 되돌렸다.
 */
/** 17회차(R16-L2): 부분 성공 뒤 서버가 일회용 코드 · 토큰을 요구 — 비밀번호는 받아들여졌다(표지 sshSecondFactor · partialAuth). */
export const SSH_SECOND_FACTOR_TEXT = 'SSH 2단계 인증을 마치지 못함(비밀번호 뒤 서버가 일회용 코드 · 토큰을 요구 — 보내지 않았습니다)';
/** 19회차(사용자 결정 ③ — R18-L5 · PN-L6): 첫 요소 keyboard-interactive 의 첫 대화가 비밀번호와 함께 코드를 물었다 — 아무것도 보내지 않고 끝냈다(비밀번호를 보내지 않음). */
export const SSH_FIRST_FACTOR_CODE_TEXT = 'SSH 로그인에서 서버가 비밀번호와 함께 일회용 코드 · 토큰을 물어 답하지 않았습니다(비밀번호를 보내지 않았습니다 — 2단계 인증은 지원하지 않습니다)';
/** 19회차(사용자 결정 ③): 첫 요소 keyboard-interactive 의 **둘째 대화부터** 비밀번호가 아닌 것을 물었다 — 비밀번호는 첫 대화에 보냈고 그 판정은 받지 못했다(PAM 은 비밀번호가 틀려도 다음 모듈의 코드를 묻는다). */
export const SSH_LATER_FACTOR_TEXT = 'SSH 인증 실패(authentication failed) — 서버가 비밀번호 다음에 일회용 코드 · 토큰을 물어 답하지 않고 끝냈습니다(비밀번호는 보냈습니다 — 맞았는지는 모릅니다 · 2단계 인증은 지원하지 않습니다)';
/** 28회차(사용자 결정 '답 상한'): 서버가 비밀번호를 둘보다 많이 거듭 물어 셋째부터 답하지 않았다 — 비밀번호는 보냈다(판정 모름 · 인증 실패 꼴 — 둘째 대화 오류와 같은 꼴). */
export const SSH_ASK_CAP_TEXT = 'SSH 인증 실패(authentication failed) — 서버가 비밀번호를 거듭 물어 한 로그인의 상한(비밀번호 두 번)을 넘는 물음에는 답하지 않고 끝냈습니다(비밀번호는 보냈습니다 — 맞았는지는 모릅니다)';
/** 29회차(R29-L1): 첫 대화가 비밀번호를 셋 이상 한꺼번에 물어 답하지 않았다 — 비밀번호를 보내지 않았다(문구에 인증 실패 낱말을 넣지 않는다 — 글로 가르는 호출부가 거부로 세지 않게). */
export const SSH_ASK_CAP_FIRST_TEXT = 'SSH 로그인에서 서버가 한 번에 비밀번호를 셋 이상 물어 답하지 않았습니다(비밀번호를 보내지 않았습니다 — 한 로그인에 비밀번호는 두 번까지)';
/** 31회차(R31-L1): 글은 '셋째부터' 가 아니라 '상한을 넘는 물음' — 한 대화에 둘을 물으면 둘째부터 막힌다. 30회차(R30-M1): 부분 성공(비밀번호는 받아들여졌다) 뒤 서버가 비밀번호를 거듭 물어 상한에서 끝냈다 — 인증 실패 꼴(글로 가르는 수집기가 주기 재전송을 멈추게) · partialAuth. */
export const SSH_PARTIAL_CAP_TEXT = 'SSH 인증 실패(authentication failed) — 비밀번호는 받아들여졌으나 서버가 비밀번호를 거듭 물어 한 로그인의 상한(비밀번호 두 번)을 넘는 물음에는 답하지 않고 끝냈습니다(2단계 인증은 지원하지 않습니다)';
/** 28회차: 한 접속에서 비밀번호로 답하는 수의 상한(password 방식 · k-i 프롬프트 하나하나). */
export const PW_ANSWER_MAX = 2;
//   병합(main v3.130 partialAuth): 부분 성공 뒤의 오류에는 'partialAuth' 표지도 단다(pwrotate chSsh 가 'more-auth' 로 가른다 · 비밀번호는 맞았다).
//   v3.141(6E 반증 R3 — 재현): 부분 성공이 없던 답 상한 둘(cap · capfirst)에는 'askCap' 표지도 단다 — 서버가 물은 것은 비밀번호뿐이라 '2단계 인증을 요구함' 이라 할 근거가 없다(비밀번호만 보는 서버가 거부하고 다시 물어도 이 자리다).
function sshSecondFactorError(kind = 'partial') {
  if (kind === 'cap') return Object.assign(new Error(SSH_ASK_CAP_TEXT), { level: 'client-authentication', code: 'SSH_ASK_CAP', sshSecondFactor: true, askCap: true, pwVerdictUnknown: true });
  if (kind === 'partialcap') return Object.assign(new Error(SSH_PARTIAL_CAP_TEXT), { level: 'client-authentication', code: 'SSH_ASK_CAP', sshSecondFactor: true, partialAuth: true });
  if (kind === 'capfirst') return Object.assign(new Error(SSH_ASK_CAP_FIRST_TEXT), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR', sshSecondFactor: true, askCap: true });   // 보내지 않음 — 'first' 와 같은 꼴(문구에 인증 실패 낱말 없음 · 21회차 R21-M1)
  if (kind === 'later') return Object.assign(new Error(SSH_LATER_FACTOR_TEXT), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR_UNSURE', sshSecondFactor: true, pwVerdictUnknown: true });
  if (kind === 'first') return Object.assign(new Error(SSH_FIRST_FACTOR_CODE_TEXT), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR', sshSecondFactor: true });
  return Object.assign(new Error(SSH_SECOND_FACTOR_TEXT), { level: 'client-authentication', code: 'SSH_SECOND_FACTOR', sshSecondFactor: true, partialAuth: true });
}

/*
 * ── 비밀번호 일괄 변경이 쓰는 더 엄한 로그인(선택 `strictLogin` · 기본은 예전 그대로 · 한 번만 모드와 함께 켠다) ──
 * 위의 판정(코드 프롬프트 · 답 상한 · 부분 성공)에 셋을 더한다. 바꾸는 쪽은 맞는 값을 '틀린 값' 으로 적으면 안 된다 — 그 값으로 다시 들어가지 않는다.
 *  ① **만료**: 질문형만 받는 서버에서 만료된 계정은 '새 비밀번호' 를 묻는다. 같은 비밀번호로 답하면 거부로 끝나 맞는 값이 틀린 값으로 굳었다 — 답하지 않고 끊고 `SSH_LOGIN_EXPIRED` 로 던진다.
 *     비밀번호 방식의 만료(RFC 4252 §8 PASSWD_CHANGEREQ)도 같다 — ssh2 는 듣는 이가 없으면 시한까지 매달린다.
 *  ② **첫 대화의 물음 하나도** 다른 확인(코드 · PIN)을 묻는 말이면 답하지 않는다(위 판정은 낯선 장비를 위해 첫 물음 하나에는 답한다 — 여기의 대상은 Linux 서버의 sshd 다).
 *  ③ 비워 둬도 되는 물음(SSSD 의 'Second Factor (optional): ')은 빈칸으로 답한다 — 비밀번호를 두 번 넣으면 비밀번호 + 인증번호를 붙여 쓴 값으로 읽는다(pam_sss.c prompt_2fa).
 */
export const SSH_LOGIN_EXPIRED = 'SSH_LOGIN_EXPIRED';   // 서버가 새 비밀번호를 정하라고 한다(만료 · 다음 로그인 때 변경)
/** accepted = 보낸 비밀번호가 **맞았다**는 것을 서버의 다음 걸음이 말해 준다. ⚠ 문구에 '인증 실패' 를 쓰지 않는다 — 자격증명이 틀린 것이 아니다(`isSshAuthError` · `util/authGuard.js` 가 문구를 본다). */
function sshExpiredError(accepted) {
  return Object.assign(new Error('SSH 서버가 새 비밀번호를 정하라고 합니다(만료) — 답하지 않고 끊었습니다.'), { code: SSH_LOGIN_EXPIRED, ...(accepted ? { accepted: true } : {}) });
}
const ASK_NEW = /\bnew\b.{0,40}passw|새 .{0,10}(?:암호|비밀번호)/i;
/** 만료 대화의 다른 물음(현재 비밀번호를 다시 · 만료를 말하는 물음) — 이미 한 번 답한 뒤에만 그렇게 읽는다. */
const ASK_CHANGE = /\b(?:current|old)\b.{0,40}passw|passwords? (?:has |have |is )?expired|change your password|(?:현재|이전)\)? .{0,10}(?:암호|비밀번호)|(?:암호|비밀번호).{0,20}만료/i;
/** 코드 낱말(`isCodePrompt`)에 없는 다른 확인의 물음 — PIN · 답 글 칸. 낱말의 경계는 그쪽과 같다(이름에 든 'pin-svc' 를 물음으로 읽지 않는다). */
const ASK_OTHER = /(?:^|[^a-z0-9_-])(?:pin|response)(?=$|[^a-z0-9_-])|보안 ?(?:번호|코드)/i;
/** 비워 둬도 되는 물음 — 빈 답이 '비밀번호만' 이라는 뜻이다. */
const ASK_OPTIONAL = /\(optional\)/i;
/** 물음 글의 마지막 줄 — sshd(PAM)는 앞선 안내 글을 다음 물음 앞에 붙여 한 글로 보낸다. */
const askLine = (s) => String(s ?? '').slice(-2000).split('\n').map((x) => x.trim()).filter(Boolean).pop() || '';
/** 물음에 든 '계정@서버' 는 빼고 본다('Password for root@new-01: ' — Kerberos · FreeBSD) — 서버 이름의 낱말로 만료 대화라고 읽지 않는다. */
const noHost = (ask) => ask.replace(/\S{1,64}@\S{1,253}/g, ' ');
/**
 * 질문형 대화 하나의 종류(순수 · `strictLogin`). 'password' = 비밀번호로 답해도 된다 · 'change' = 새 비밀번호를 정하라는 것 · 'more' = 다른 확인(인증번호 · PIN 등)을 묻는 것.
 *  · 다른 확인의 낱말은 위의 `isCodePrompt` 하나로 본다(판정 코어는 하나). 'Password & verification code:' 처럼 함께 묻는 것도 답하지 않는다 — 비밀번호만 넣으면 거부가 쌓인다.
 *  · 낯선 말(위 낱말이 없는 물음)은 첫 물음일 때만 여기서 막지 않는다 — 둘째 대화부터는 부르는 쪽(`judge`)이 비밀번호 물음 · 빈 물음에만 답한다.
 *  · **물음 줄만** 본다 — 앞에 붙은 안내('90일마다 바꿔야 합니다' 같은 고정 문구)로 '만료' 라고 하지 않는다: 답한 뒤의 'change' 는 앞의 답이 맞았다는 근거로 쓰인다(`accepted`).
 * @param {string[]} asks 물음 글 · @param {{first?:string|null}} [o] first = 이미 답한 첫 물음(없으면 null)
 */
export function sshAskKind(asks, { first = null } = {}) {
  let kind = 'password';
  for (const raw of asks) {
    const ask = askLine(raw); const words = noHost(ask);
    if (ASK_NEW.test(words) || (first != null && ASK_CHANGE.test(words))) return 'change';
    if (ASK_OPTIONAL.test(ask)) continue;
    if (isCodePrompt(ask) || ASK_OTHER.test(words)) kind = 'more';
  }
  return kind;
}

function connect({ host, port = 22, username, password, privateKey, passphrase, readyTimeout = SSH_READY_TIMEOUT_MS, signal, trace = null, verbose = false, _legacy = false, singlePasswordAttempt = false, onPasswordSent = null, onKeySent = null, maySend = null, lookup = null, strictLogin = false }) {
  // 2회차 보안 B1: 비밀번호(또는 k-i 답)를 **실제로 보냈는가** — 보낸 뒤 시한 · 끊김이면 판정은 서버 쪽에서 끝났을 수 있다(계정 잠금 횟수에 든다).
  //   호출부(계정 탐침)가 ‘연결 실패(비밀번호 안 감)’ 와 가르게 알린다. 오류를 바꾸지 않는다(호출부 콜백 한 번).
  let pwSentNoted = false;
  let partialAuth = false;   // 서버가 ‘보낸 비밀번호는 맞다 · 다른 인증이 더 필요하다’ 고 답했다(RFC 4252 5.1 partial success — 2단계 인증). 한 번만 모드에서만 본다
  const notePwSent = () => { if (pwSentNoted) return; pwSentNoted = true; try { onPasswordSent?.(); } catch { /* 알림 실패는 접속을 바꾸지 않는다 */ } };
  // 17회차(R16-L2): 부분 성공 뒤의 keyboard-interactive 인가(한 번만 처리기가 표지) · 비밀번호가 아닌 것을 물어 답하지 않고 끝냈나
  let afterPartial = false;
  let secondFactorRefused = '';   // '' | 'partial'(부분 성공 뒤) | 'first'(첫 대화 — 보내지 않음) | 'later'(둘째 대화부터 — 비밀번호는 보냄) | 'cap' · 'capfirst' · 'partialcap'(답 상한 — 28 · 29 · 30회차)
  let noMethod = false;   // v3.141(7E-2): 서버가 알린 방식에 password 도 keyboard-interactive 도 없어 **아무 방식도 시작하지 않고** 끝냈다(한 번만 처리기) — 오류에 표지 `noPwMethod`. 시작한 로그인이 묻지도 않고 거부된 것과 ssh2 의 글이 같다
  let pwRight = 0;   // v3.141(6E 반증 R1 — 재현): 부분 성공을 들은 때까지 비밀번호로 답한 수. 그 뒤에 더 답했으면(pwAnswers 가 더 크면) 그 답은 받아들였다는 말을 듣지 못했다 — 2단계 자리의 틀린 답으로 셌을 수 있다
  /** 부분 성공을 들은 접속의 오류에 다는 표지 — partialAuth: 비밀번호는 맞았다 · pwAgain: 그 뒤에 비밀번호로 더 답했다(그 답의 결말은 모른다). */
  const noted = (e) => { try { if (noMethod) e.noPwMethod = true; if (partialAuth) { e.partialAuth = true; if (pwAnswers > pwRight) e.pwAgain = true; } } catch { /* 표지만 없다 */ } return e; };
  let kiAsked = 0; let emptyAnswered = 0; let pwAnswers = 0;   // pwAnswers — 28회차: 이 접속에서 비밀번호로 답한 수(password 방식 · k-i 프롬프트)   // emptyAnswered — 25회차 R25-L1: 판정한 대화에서 빈 프롬프트에 답한 수(한 번까지)                // 19회차(결정 ③): 이 접속에서 프롬프트가 하나 이상인 keyboard-interactive 대화 수(안내만 있는 대화는 세지 않는다)
  const say = (msg, level) => { try { trace?.(msg, level); } catch { /* */ } };
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('SSH 접속 취소(타임아웃)'));
    const conn = new SSHClient();
    const t0 = Date.now();
    // maySend — 비밀번호 · k-i 답을 보내는 그 틱(키는 공개키를 내미는 틱)에 묻는다. 아니면 보내지 않고 **그 자리에서** 끝낸다 — 상대가 연결을 닫을 때까지 기다리면 시한까지 매달린다(재현). 인증 실패가 아니다(util/sendGuard.js)
    const gate = sendGate(maySend); let held = null;
    const go = () => { try { gate?.ask(); return true; } catch (e) { held = e; } say('비밀을 보내기 직전에 멈춤 — 부른 쪽의 판정이 바뀌었습니다', 'warn'); signal?.removeEventListener('abort', onAbort); reject(held); try { conn.end(); } catch { /* */ } return false; };
    let hk = null; // 호스트키 판정(S-01) — 거부면 error 를 호스트키 오류로 바꾼다
    say(`SSH 접속 시도 → ${host}:${port} 계정=${username || '(없음)'} 인증=${privateKey ? '개인키' : '비밀번호'}${_legacy ? ' [구형 알고리즘 포함 재시도]' : ''} (readyTimeout ${Math.round(readyTimeout / 1000)}s)`);
    // 취소(signal) — 호출자의 장비당 타임아웃이 접속 대기 중에 만료되면 접속 시도 자체를 끊는다.
    let naming = null;     // 이름이 풀리기를 기다리는 소켓(lookup 을 준 호출만) — 취소되면 여기서 끊는다(뒤늦게 풀려 붙지 않게)
    const onAbort = () => { try { conn.end(); naming?.destroy(); } catch { /* */ } say('SSH 접속 취소(호출자 타임아웃)', 'error'); reject(new Error('SSH 접속 취소(타임아웃)')); };
    signal?.addEventListener('abort', onAbort, { once: true });
    // strictLogin 이 로그인을 그만둔 자리(만료) — 뒤이어 오는 error · close 는 이 접속의 결말이 아니다
    let halted = false;
    const halt = (e) => { halted = true; settled = true; signal?.removeEventListener('abort', onAbort); say(`${e.message} +${Date.now() - t0}ms`, 'warn'); try { conn.end(); } catch { /* */ } reject(e); };
    conn.on('ready', () => {
      signal?.removeEventListener('abort', onAbort);
      // 16회차(반증 R15-L5 ⓐ): 한 번만 모드(비밀번호 길)에서 서버가 비밀번호를 받기 **전에** 로그인을 받아 주면(none 수락 — 빈 비밀번호 허용 · 질문 없는 keyboard-interactive)
      //   로그인은 되지만 저장한 비밀번호가 맞다는 근거는 없다 — onPasswordSent 가 울리지 않는다. 그 로그인을 '비밀번호가 통함'(계정 장부의 통함 · 계정 단위 정지 풀기 ·
      //   비밀번호 일괄 변경의 '검증됨')으로 쓰는 호출부는 onPasswordSent 로 가른다(GPU 게스트 수집 · 게스트 테스트 — sshCollect sshPwSent · 비밀번호 일괄 변경 — pwrotate/chSsh.js 'pw-unasked' ·
      //   서버 접속 · 베어메탈 사용률 · 스토리지 — sshaccess/loginMark.js pwUnprovenLogin · markPwUnproven). 접속 자체는 막지 않는다
      //   (서버가 받아 준 접속의 읽기 결과는 사실이다 · 모든 것을 받아 주는 가짜 서버를 쓰는 시험과 장비 — 결정 밖 판단 · 보고서).
      say(`SSH 세션 준비 완료(인증 성공${singlePasswordAttempt && !privateKey && !pwSentNoted ? ' — 비밀번호를 보내기 전에 서버가 받아 줌: 비밀번호 확인 아님' : ''}) +${Date.now() - t0}ms`);
      resolve(conn);
    });
    conn.on('error', (e) => {
      if (halted) return;
      signal?.removeEventListener('abort', onAbort);
      if (held) return;   // 이미 끝냈다(go)
      // S-01: 호스트키 거부는 ssh2 가 'Host denied (verification failed)' 로만 말한다 — 원인(승인 대기·변경·거부)과
      //   조치(설정에서 승인)를 담은 오류로 바꾼다. 인증 실패로 읽히지 않게 code 가 따로 있다(머리말 ⚠⚠).
      if (hk && !hk.ok) {
        const he = sshHostKeyError(hk);
        say(`SSH 호스트키 거부(${hk.reason}) ${hk.algo} ${hk.fp} +${Date.now() - t0}ms`, 'error');
        try { conn.end(); } catch { /* */ }
        return reject(he);
      }
      if (secondFactorRefused) { try { conn.end(); } catch { /* */ } return reject(noted(sshSecondFactorError(secondFactorRefused))); }   // 17회차 R16-L2: 우리가 끝낸 2단계 — 끊김 오류로 바꾸지 않는다
      say(`SSH 오류: ${e.message}${e.level ? ` (level=${e.level})` : ''}${e.code ? ` code=${e.code}` : ''} +${Date.now() - t0}ms`, 'error');
      // 구형 알고리즘 폴백 — 협상 실패에만, 1회만.
      if (LEGACY_FALLBACK && LEGACY_ALGOS && !_legacy && NO_MATCH.test(e.message || '')) {
        say('알고리즘 협상 실패 → 구형 알고리즘(diffie-hellman-group1-sha1/ssh-dss/aes-cbc 등)까지 열어 1회 재시도합니다.', 'warn');
        try { conn.end(); } catch { /* */ }
        connect({ host, port, username, password, privateKey, passphrase, readyTimeout, signal, trace, verbose, _legacy: true, singlePasswordAttempt, onPasswordSent, onKeySent, maySend, lookup, strictLogin }).then(resolve, reject);
        return;
      }
      reject(noted(e));
    });
    // 준비(ready) 전에 연결이 닫히면(서버가 핸드셰이크/인증 중 소켓을 끊는 경우 ssh2 는 'error' 없이 'close' 만 낼 수 있다)
    // 반드시 reject 한다 — 안 하면 이 Promise 가 영원히 미결로 남아 호출자가 매달린다(v2.421 CI 에서 실제 발생:
    // 'Promise resolution is still pending but the event loop has already resolved').
    let settled = false;
    conn.once('ready', () => { settled = true; });
    conn.once('error', () => { settled = true; });
    conn.on('close', () => {
      if (trace) say(`SSH 연결 종료 +${Date.now() - t0}ms`, 'debug');
      if (!settled) { settled = true; signal?.removeEventListener('abort', onAbort); reject(held || (hk && !hk.ok ? sshHostKeyError(hk) : secondFactorRefused ? noted(sshSecondFactorError(secondFactorRefused)) : new Error('SSH 연결이 준비 전에 닫혔습니다(서버가 세션을 끊음 — 접속 제한/알고리즘/배너 확인)'))); }
    });
    if (trace) {
      conn.on('banner', (msg) => say(`서버 배너: ${String(msg).trim().slice(0, 300)}`));
      conn.on('handshake', (n) => say(`핸드셰이크 완료 +${Date.now() - t0}ms — kex=${n?.kex} hostkey=${n?.serverHostKey} cipher=${n?.cs?.cipher} mac=${n?.cs?.mac || '(AEAD)'}`));
    }
    // password 대신 keyboard-interactive 만 허용하는 서버 지원(ssh2는 명시적으로 켜야 시도).
    // 같은 비밀번호로 모든 프롬프트에 응답한다.
    // 28회차(사용자 결정 2026-12-25 '답 상한' — 반증 R28 구조 권고 2): 한 번만 모드 · maySend 의 한 접속에서 비밀번호로 답하는 수(password 방식 · k-i 프롬프트 하나하나)는 **둘까지** —
    //   글 판정이 놓쳐도 새는 양이 정해진다. main v3.131.5 의 두 단계 서버(K1 ~ K3)는 둘이면 통과한다 · 셋 이상 묻는 장비는 막힌다(보내지 않는 쪽 · '거듭 물음').
    // ⚠(main v3.131.5 — 위 상한 안에서) ‘또 물으면 답하지 않는다’ 로 바꾸지 말 것 — 틀린 비밀번호가 물은 수만큼 나가는 것을 알고 둔다. 두 단계로 묻는 서버(PAM 을 겹친 LDAP 등)와 구분할 길이 없다: 끊는 판을 세 번 만들었고 세 번 다 맞는 비밀번호가 막혔다(설계 key-vault §12 · 회귀 keyvaultImportAnswer K1~K3).
    let firstAsk = null;   // strictLogin — 이미 답한 첫 물음
    conn.on('keyboard-interactive', (name, instr, lang, prompts, finish) => {
      // 17회차(반증 R16-L2 — 재현 rv2 §V7: 맞는 비밀번호면 부분 성공 뒤 'Verification code' 자리에 같은 비밀번호를 보냈다 · OTP 실패 1 이 더해짐):
      //   한 번만 모드에서 **부분 성공 뒤의** keyboard-interactive 는 프롬프트가 모두 비밀번호를 물을 때만 답한다. 일회용 코드 · 토큰 등을 물으면 보내지 않고 접속을 끝낸다
      //   (결과는 예전과 같은 인증 실패 — 2단계를 마치지 못함 · 비밀번호는 이미 받아들여졌다). 첫 요소의 k-i(서버가 k-i 만 받음)는 예전 그대로.
      // 19회차(사용자 결정 ③ — R18-L5 · PN-L6 재현: 첫 요소 k-i 가 'Verification code' 만 묻는 서버에 맞는 비밀번호를 코드 자리로 보냈고, 그 값이 '거부된 값' 으로 남았다):
      //   첫 요소 k-i 도 **한 대화에 프롬프트가 둘 이상이거나 둘째 대화부터**는 같은 판정을 한다. 첫 대화의 프롬프트 하나에는 예전처럼 비밀번호로 답한다
      //   (프롬프트 글이 낯선 장비 — 스토리지 · 스위치 — 의 로그인을 깨지 않는다 · 'Verification code' 하나만 묻는 서버는 여전히 비밀번호를 받는다 — 한계).
      //   첫 대화에서 끝내면 아무것도 보내지 않았다(onPasswordSent 없음 · 문구는 19회차 그대로) · 둘째 대화부터면 비밀번호는 보냈고 판정은 모른다(표지 pwVerdictUnknown · 문구도 인증 실패 — 20회차 R20-H1 · 위 오류 셋의 머리말).
      // 24회차(R24-L2): 인증 처리기를 켠 조건(한 번만 모드 · maySend)과 같은 조건으로 판정한다 — maySend 만 넘기는 호출부(SAN 스위치 연결 시험)가 부분 성공 뒤 코드 자리에 비밀번호를 보내지 않게
      // strictLogin(비밀번호 일괄 변경): 만료 대화에는 답하지 않는다(끊고 까닭을 던진다) · 빈칸으로 둘 물음은 셈에 넣지 않는다 · 첫 물음 하나도 다른 확인이면 답하지 않는다(위 머리말 ① ~ ③)
      const kind = strictLogin && prompts.length ? sshAskKind(prompts.map((p) => p?.prompt), { first: firstAsk }) : '';
      if (kind === 'change') return halt(sshExpiredError(pwSentNoted));
      const blank = (p) => strictLogin && ASK_OPTIONAL.test(askLine(p?.prompt));
      const asks = prompts.filter((p) => !blank(p));
      const judge = (singlePasswordAttempt || !!maySend) && asks.length > 0 && (afterPartial || asks.length > 1 || kiAsked > 0);
      if (prompts.length) kiAsked += 1;
      // 병합(main v3.131.5 — 또 묻는 서버 · 설계 key-vault §12 · 회귀 keyvaultImportAnswer K1 ~ K3): 두 단계로 묻는 서버(PAM 을 겹친 LDAP · 빈 프롬프트)는 글로 '다음 단계' 와
      //   '틀렸으니 다시' 를 가를 수 없다 — 첫 요소 k-i 의 둘째 대화 · 여러 프롬프트는 **비밀번호 프롬프트이거나 빈 프롬프트**에만 답한다.
      //   24회차(반증 R24-M1 — 실제 ssh2 서버로 재현 · 사용자 결정 2026-12-25 '좁게'): 병합 첫 판은 '코드 낱말이 있는 것만 답하지 않음' 이라 둘째 대화의 PIN · Response · Answer ·
      //   'Press enter when approved' 자리와 한 대화의 [Username, Password] 이름 칸에도 비밀번호가 나갔다([Password][PIN][PIN][PIN] 이면 한 로그인에 넷). K1 ~ K3 에 필요한 것은 빈 프롬프트까지다.
      //   대가: 둘째 대화에 낯선 안내 글을 묻는 장비는 막힌다('2단계 인증 서버' 로 보임 — 보내지 않는 쪽). 부분 성공 뒤는 17회차 그대로 비밀번호 프롬프트에만.
      //   25회차(반증 R25-M1 — 재현): 제목(name) · 안내(instructions)도 본다 — 코드를 묻는 말이 안내에 있고 프롬프트가 비면(또는 'Password:') 비밀번호로 답했다.
      //   R25-L1: 빈 프롬프트 답은 한 접속에 한 번만(K1 의 두 단계 서버는 한 번) — [Password][''][''][''] 이면 한 로그인에 넷 나갔다. 비밀번호 낱말이 든 되묻기는 main 이 알고 둔 그대로.
      //   26회차(반증 R26-L1 · L3): 빈 프롬프트는 **프롬프트 수로** 센다(한 대화의 ['', '', ''] 도 한 번까지). 프롬프트 없는 대화의 안내는 볼 수 없다 —
      //   ssh2 1.17 이 그런 대화에 스스로 빈 답을 보내고 이 이벤트를 내지 않는다(client.js — 실측: 안내 + 빈 프롬프트 다음 대화는 판정 재료가 없다 · 한계).
      const empty = (p) => String(p?.prompt ?? '').trim() === '';
      const emptyN = asks.filter(empty).length;
      const answerable = (p) => isPasswordPrompt(p?.prompt) || (!afterPartial && empty(p) && emptyAnswered + emptyN <= 1);
      // 27회차(R27-L2): 제목과 안내는 따로 판정한다(합쳐 자르면 제목이 길 때 안내 몫이 줄었다)
      const refused = kind === 'more' || (judge && (!asks.every(answerable) || isCodePrompt(name) || isCodePrompt(instr)));
      const overCap = !refused && (singlePasswordAttempt || !!maySend) && pwAnswers + asks.length > PW_ANSWER_MAX;   // 판정이 먼저(그 까닭이 더 정확하다)
      if (refused || overCap) {
        //   29회차(반증 R29-L1 · L2): 부분 성공 뒤면 상한이어도 'partial'(비밀번호는 받아들여졌다 — partialAuth · pwrotate more-auth) · 보내기 전 상한(첫 대화 프롬프트 셋 이상)은 그 까닭의 글('capfirst')
        //   30회차(반증 R30-M1 — 재현): 부분 성공 뒤의 **상한**은 따로 한 갈래('partialcap') — 'partial' 의 글('코드를 요구 — 보내지 않음')은 인증 실패로 읽히지 않아
        //   사용률 수집이 주기마다 password 1 + k-i 1 을 다시 보냈다(R20-H1 과 같은 종류). 글은 인증 실패 꼴 · 표지는 partialAuth(비밀번호는 받아들여졌다 — pwrotate more-auth) · 판정 모름 표지 없음
        secondFactorRefused = afterPartial ? (overCap ? 'partialcap' : 'partial') : overCap ? (pwSentNoted ? 'cap' : 'capfirst') : pwSentNoted ? 'later' : 'first';
        say(`${afterPartial ? '부분 성공 뒤' : pwSentNoted ? '비밀번호를 보낸 뒤' : '첫 대화에서'} 서버가 비밀번호가 아닌 것(일회용 코드 · 토큰 등)을 물어 답하지 않고 끝냅니다 — 2단계 인증은 지원하지 않습니다`, 'warn');
        try { conn.end(); } catch { /* */ }
        return;
      }
      if (judge) emptyAnswered += emptyN;
      if (strictLogin && firstAsk == null && asks.length) firstAsk = askLine(asks[0]?.prompt);
      say(`keyboard-interactive 프롬프트 ${prompts.length}개 — 같은 비밀번호로 응답`, 'debug');
      // 14회차 R14-M1: 한 번만 모드에서는 빈 비밀번호로 답해도 '보냄' 이다(서버가 그 답을 확인한다 — 잠금 횟수에 든다)
      if (prompts.length && !go()) return;   // 답하지 않고 끊었다
      if ((password || singlePasswordAttempt) && asks.length) notePwSent();   // 빈칸으로 둔 물음만이면 비밀번호를 보낸 것이 아니다
      pwAnswers += asks.length;
      finish(prompts.map((p) => (blank(p) ? '' : password || '')));
    });
    // 비밀번호 방식의 만료(RFC 4252 §8 PASSWD_CHANGEREQ) — ssh2 는 듣는 이가 없으면 시한까지 매달린다. 규격이 '맞은 값' 까지 약속하지는 않는다(accepted 없음)
    if (strictLogin) conn.on('change password', () => halt(sshExpiredError(false)));
    const auth = { host, port, username, readyTimeout, keepaliveInterval: 15000 };
    // S-01: 호스트키 확인 — 키 교환 안에서, 비밀번호를 보내기 **전에** 판정한다. 이 줄을 지우면 ssh2 가 어떤 키든 받는다.
    auth.hostVerifier = makeSshHostVerifier(host, port, (r) => {
      hk = r;
      if (r.ok && r.reason !== 'approved') say(`SSH 호스트키 ${r.algo} ${r.fp} — ${r.reason === 'observed-new' ? '처음 관찰(미승인 · 관찰 모드)' : '관찰 키(미승인 · 관찰 모드)'}`, 'warn');
    });
    if (privateKey) {
      auth.privateKey = privateKey; if (passphrase) auth.passphrase = passphrase;
      // 19회차 PN-L8: 키 로그인도 ssh2 기본 처리기는 'none' 을 먼저 보낸다 — 서버가 none 을 받아 주면(빈 비밀번호 + PermitEmptyPasswords · 질문 없는 PAM) 키를 내지 않은 채
      //   로그인된다(키가 맞는지 · 설치됐는지 근거가 아니다). `onKeySent` 를 준 호출부는 publickey 를 고르는 순간 알림을 받는다(ssh2 기본 처리기의 목록 그대로 — 이 경로는
      //   password · agent · hostbased · k-i 를 켜지 않는다). 'none' 이 받아들여지면 처리기가 다시 불리지 않아 울리지 않는다.
      //   병합(main v3.131.4 maySend): 같은 처리기 하나 — none → (서버가 publickey 를 받거나 목록이 없으면) 내밀기 직전에 부른 쪽의 판정(go) → 알림 → publickey.
      //   둘 다 주지 않은 호출부는 예전 그대로(ssh2 기본 처리기).
      if (typeof onKeySent === 'function' || maySend) {
        let step = 0; let told = false;
        auth.authHandler = (left) => {
          step += 1;
          if (step === 1) return 'none';
          if (step === 2 && (!Array.isArray(left) || left.includes('publickey')) && go()) {
            if (!told) { told = true; try { onKeySent?.(); } catch { /* 알림 실패는 접속을 바꾸지 않는다 */ } }
            return 'publickey';
          }
          return false;
        };
      }
    } else {
      auth.password = password; auth.tryKeyboard = true;
      // v3.25(서버 접속 반증 F1 — 재현): ssh2 의 기본 처리기는 서버가 허용한 방식을 보지 않고 password 가 거부되면 **같은 비밀번호로 keyboard-interactive 를
      //   한 번 더** 보낸다 — 로그인 한 번에 틀린 비밀번호가 두 번 닿아 계정 잠금 횟수가 두 배가 된다(SSSD/AD 처럼 k-i 를 켠 서버).
      //   `singlePasswordAttempt` 면 password 한 번만 — 서버가 password 방식을 **아예 받지 않을 때만**(그 시도는 비밀번호 확인까지 가지 않는다) k-i 로 간다.
      //   계정 단위 정지를 쓰는 경로(서버 접속 코어 · 한 대 확인 · 연결 시험 · 베어메탈 사용률 · 스토리지 수집 · 14회차부터 GPU 게스트 수집 SSH)가 켠다. 다른 장비 수집기는 예전 그대로.
      // 14회차 R14-M1(반증 — 재현): 예전에는 첫 시도로 password 를 바로 보내 서버가 비밀번호 방식을 아예 받지 않아도(PasswordAuthentication no ·
      //   publickey 만) onPasswordSent 가 불렸다 — 호출부가 '틀린 비밀번호' 와 '비밀번호 로그인을 받지 않음' 을 가를 수 없었고, GPU 게스트 수집이 그 SSH 실패를
      //   포탈 전체 계정 장부의 거부로 셌다(맞는 계정이 포탈 전체에서 끊김). 이제 OpenSSH 클라이언트처럼 먼저 'none' 으로 서버가 받는 방식을 묻고
      //   (RFC 4252 5.2 — 비밀번호를 싣지 않는다 · OpenSSH 는 none 실패를 MaxAuthTries 에 세지 않는다), 그 목록에 있는 방식으로만 비밀번호를 **한 번** 보낸다:
      //   password 가 있으면 password · 없고 keyboard-interactive 가 있으면 k-i · 둘 다 없으면 보내지 않고 끝낸다(오류는 같은 client-authentication).
      //   그래서 한 번만 모드의 onPasswordSent = '서버가 받는 방식으로 비밀번호를 실제로 보냄'(빈 비밀번호 포함 — 서버가 확인한다)이다.
      //   대가: 로그인마다 왕복 한 번(none) — v3.25 전의 ssh2 기본 처리기(none → password → k-i)와 같은 왕복 수다.
      // 16회차(반증 R15-L5 — 가장자리 셋 · ⓐ 는 위 'ready'):
      //   ⓑ 2단계 인증(AuthenticationMethods password,keyboard-interactive) — 서버가 그 방식을 **부분 성공**(partial success)으로 받으면 아직 쓰지 않은 다음 방식으로 간다(방식마다 한 번).
      //      부분 성공은 비밀번호가 맞았다는 뜻이라 거부 로그온이 아니다. 완전한 실패 뒤에는 다음 방식으로 가지 않는다(로그인 한 번에 비밀번호 한 번 — v3.25 F1 그대로).
      //   ⓒ 비밀번호가 문자열이 아니면(undefined) password · keyboard-interactive 를 고르지 않는다 — ssh2 가 그 방식을 건너뛰는데 '보냄' 알림이 먼저 울렸다(지금 호출부는 모두 '' 로 넘겨 잠재).
      // 병합(main v3.131.4): maySend 를 준 호출부도 이 처리기를 쓴다 — password 를 고르기 직전에 부른 쪽의 판정(go) · k-i 는 답하기 직전(위 처리기).
      if (singlePasswordAttempt || maySend) {
        let step = 0;
        const used = new Set();
        const hasPw = typeof password === 'string';
        auth.authHandler = (left, partial) => {
          step += 1;
          if (partial === true && pwSentNoted) { partialAuth = true; pwRight = pwAnswers; }   // 아무것도 보내기 전의 '부분 성공'(none 을 받아 준 척하는 서버)은 비밀번호가 맞다는 뜻이 아니다
          if (step === 1) return 'none';
          if (!Array.isArray(left) || !hasPw) return false;
          if (step > 2 && partial !== true) return false;   // 비밀번호(또는 k-i 답)가 완전히 거부됨 — 다른 방식으로 다시 보내지 않는다
          if (step === 2) say(`서버가 받는 인증 방식: ${String(left.join(',')).replace(/[^\x20-\x7e]/g, '?').slice(0, 200) || '(없음)'}`, 'debug');   // 서버가 준 글자 — 길이 · 글자 제한
          else say(`부분 성공 — 서버가 다음 방식을 더 요구: ${String(left.join(',')).replace(/[^\x20-\x7e]/g, '?').slice(0, 200) || '(없음)'}`, 'debug');
          if (left.includes('password') && !used.has('password')) { if (!go()) return false; used.add('password'); notePwSent(); pwAnswers += 1; return 'password'; }   // 병합(main v3.131.4): 보내기 직전에 부른 쪽의 판정
          if (left.includes('keyboard-interactive') && !used.has('keyboard-interactive')) { used.add('keyboard-interactive'); afterPartial = step > 2; return 'keyboard-interactive'; }   // 프롬프트에 답할 때 notePwSent(위 처리기) · 17회차: 부분 성공 뒤면 비밀번호 프롬프트에만 답함
          noMethod = step === 2;   // 첫 목록에 둘 다 없다(위에서 고르지 못했다) — 부분 성공 뒤에 고를 것이 없는 것은 아니다
          return false;
        };
      }
    }
    if (_legacy) auth.algorithms = LEGACY_ALGOS;
    // '자세히'(ssh -vvv 상당): ssh2 의 debug 콜백은 소켓 연결·ident 교환·KEXINIT·인증 방식 시도·채널 열기까지
    // 프로토콜 단계마다 한 줄씩 남긴다. 비밀번호는 찍히지 않는다(ssh2 가 로그에 넣지 않음).
    if (verbose && trace) auth.debug = (m) => say(`ssh2: ${m}`, 'debug');
    // v3.141(선택): 이름으로 적은 대상은 **접속하는 순간** 풀린 주소를 본다(`util/ssrfLookup.js` — 포탈 자신 · 링크로컬이면 붙지 않는다). ssh2 는 lookup 을 받지 않고
    //   열린 소켓만 받으므로 소켓을 여기서 연다(그 뒤의 시한 · 오류 · 닫힘은 ssh2 가 똑같이 다룬다). 주지 않으면 예전 그대로다 — 주소로 적은 대상은 풀 이름이 없다.
    if (!lookup || net.isIP(String(host))) return conn.connect(auth);
    // 반증 A-8: 접속 시한(readyTimeout)은 **이름이 풀린 뒤부터** 잰다(이름 풀이는 lookup 이 자기 시한을 갖는다). 함께 재면 이름이 늦게 풀린 서버에서 비밀번호를 보낸 뒤에 시한이 걸려
    //   '답을 받지 못한 시도' 가 된다. 주소가 여럿인 이름(서버의 주소 둘 · 듀얼스택)은 Node 가 앞 주소를 250ms 만에 끊는다(실측 253ms) — 왕복 800ms 법인은 붙지 못하므로 3초를 준다.
    const sock = net.connect({ host, port, lookup, autoSelectFamilyAttemptTimeout: 3_000 });
    sock.setMaxListeners(0); auth.sock = sock; naming = sock;
    const fail = (e) => { signal?.removeEventListener('abort', onAbort); sock.destroy(); reject(e); };
    // 'lookup' 은 풀지 못한 때도 온다 — 그 오류는 바로 뒤에(다음 틱) 소켓의 error 로 와서 ssh2 를 거쳐 위의 처리기로 간다
    sock.once('lookup', () => { naming = null; try { conn.connect(auth); } catch (e) { fail(e); } });
    sock.once('error', (e) => { if (naming) fail(e); });
  });
}
/**
 * 표준 입력을 준 명령에서 그 입력을 **한 바이트도 보내지 못한** 실패에 표지를 단다(v3.141 반증 A-9 — 표준 입력은 채널을 받은 뒤에 쓰므로, 채널을 받기 전의 실패는 전부 그렇다).
 *  · noInput — 표준 입력이 나가지 않았다. 명령은 빈 입력으로 돌았을 수 있다(요청을 보낸 뒤 끊긴 것도, 서버가 명령을 거절한 것도 ssh2 는 같은 'Unable to exec' 로 준다).
 *  · notStarted — 명령 요청 자체가 나가지 않았다: 이미 끊긴 접속 · 채널이 열리지 않음(그때의 끊김이 'No response from server').
 * 시한 · 채널 오류에는 달지 않는다 — 그때는 값이 나갔을 수 있다. 표준 입력을 주지 않는 호출(다른 기능 대부분)의 오류는 그대로다.
 */
const NOT_ASKED = /^(?:Not connected|No free channels available|Channel is not open|No response from server|\(SSH\) Channel open failure)/;
function unsent(e, opts) {
  if (typeof opts?.stdin !== 'string' || !e || typeof e !== 'object') return e;
  try { e.noInput = true; if (NOT_ASKED.test(String(e.message || ''))) e.notStarted = true; } catch { /* 고정된 객체 — 표지 없이 던진다 */ }
  return e;
}

// exec 는 **반드시 타임아웃 + stream error 처리**가 있어야 한다. 멈춘 mount 위의 df 처럼
// 원격 명령이 hang 하면 'close' 이벤트가 오지 않아 이 Promise 가 영원히 미결로 남고,
// 이를 await 하는 폴러(bmstor 수집 등)가 running=true 로 영구 고착된다(실측 장애). Promise.race
// 대신 인라인 타이머로 stream 을 닫고 reject 해, 매달린 채널도 정리한다.
// 출력 누적 상한(v2.417) — 고장 장비가 타임아웃까지 출력을 흘리면 메모리가 무한히 자란다.
// 넘치면 채널을 닫고 reject(정직: 절단본을 성공으로 넘기지 않는다). execCapture 는 자체 2MB 캡.
export const EXEC_MAX_OUTPUT = Math.max(64 * 1024, envPositive(process.env.SSH_EXEC_MAX_OUTPUT, 4 * 1024 * 1024));
function exec(conn, command, rawTimeoutMs = SSH_EXEC_TIMEOUT_MS, opts = {}) {
  const timeoutMs = execTimeoutMs(rawTimeoutMs, opts);
  return new Promise((resolve, reject) => {
    const run = (cb) => { try { conn.exec(command, cb); } catch (e) { reject(unsent(e, opts)); } };   // 끊긴 접속이면 ssh2 가 그 자리에서 던진다('Not connected')
    run((err, stream) => {
      if (err) return reject(unsent(err, opts));
      let stdout = '', stderr = '', done = false, bytes = 0;
      const finish = (fn, arg) => { if (done) return; done = true; clearTimeout(timer); fn(arg); };
      const kill = () => { try { stream.close?.(); } catch { /* */ } try { stream.destroy?.(); } catch { /* */ } };
      // v3.25(서버 접속 반증 F6): `partial: true` 면 시한 · 출력 상한에서 던지지 않고 **받은 만큼** 돌려준다(timedOut · truncated 표지) —
      //   구획 표지로 나눈 읽기 묶음이 끝까지 오지 못해도 온 칸은 쓴다(끝 표지가 없으면 호출부가 ‘잘림’ 으로 본다). 기본은 예전 그대로(던진다).
      const timer = setTimeout(() => {
        kill();
        if (opts.partial) return finish(resolve, { command, code: null, stdout, stderr, timedOut: true });
        finish(reject, new Error(`SSH exec 타임아웃(${Math.round(timeoutMs / 1000)}s): ${command}`));
      }, timeoutMs);
      timer.unref?.();
      // 점검 1회차(2026-11-20) U8: 덩어리마다 toString 하면 덩어리 경계에 걸린 UTF-8 글자(한글 3바이트)가 깨졌다 — 흐름마다 StringDecoder 로 잇는다.
      const dec = { out: new StringDecoder('utf8'), err: new StringDecoder('utf8') };
      const onChunk = (which) => (d) => {
        const cap = opts.partial && Number(opts.maxBytes) > 0 ? Math.min(Number(opts.maxBytes), EXEC_MAX_OUTPUT) : EXEC_MAX_OUTPUT;
        if (bytes + d.length > cap) {
          kill();
          if (opts.partial) {
            // U7: 상한에 걸린 마지막 덩어리도 상한까지는 싣는다(예전에는 통째로 버려 64KB 상한에 45,056자만 남았다)
            const room = cap - bytes;
            if (room > 0) { const part = dec[which].write(d.subarray(0, room)); if (which === 'out') stdout += part; else stderr += part; }
            bytes = cap;
            return finish(resolve, { command, code: null, stdout, stderr, truncated: true });
          }
          return finish(reject, new Error(`SSH exec 출력 상한(${Math.round(cap / 1024)}KB) 초과: ${command}`));
        }
        bytes += d.length;
        if (which === 'out') stdout += dec.out.write(d); else stderr += dec.err.write(d);
      };
      stream.on('data', onChunk('out'));
      stream.stderr.on('data', onChunk('err'));
      stream.on('error', (e) => finish(reject, e));          // 채널/연결 오류로도 반드시 결말 짓는다
      stream.stderr.on('error', () => { /* stderr 스트림 오류는 비치명 — 무시 */ });
      stream.on('close', (code) => { if (!done) { stdout += dec.out.end(); stderr += dec.err.end(); } finish(resolve, { command, code, stdout, stderr }); });
      // v3.92: 표준 입력(선택) — 비밀을 명령줄 · 원격 파일에 두지 않고 넘긴다(pwrotate 의 chpasswd). 주지 않으면 예전과 같다.
      //   ⚠ 값은 반환 객체 · 로그 어디에도 싣지 않는다(command 에 넣지 말 것).
      if (typeof opts.stdin === 'string') { try { stream.end(opts.stdin); } catch { /* 채널이 이미 닫힘 — close 가 결말을 낸다 */ } }
    });
  });
}

/**
 * v2.976 집중 모니터링 — **스스로 끝나지 않는 명령의 줄을 그때그때 넘긴다**(execCapture 는 정해진 시간을 모은 뒤 한 번에 돌려준다).
 * 대상 서버에서 2초마다 /proc 을 찍는 반복문이 몇 시간 돈다 — 출력을 쌓아 두면 메모리가 계속 자라므로 **줄 단위로 넘기고 버린다**.
 *  · 줄이 `maxLine`(기본 16KB)보다 길면 그 세션을 끊는다(정상 /proc 줄은 수백 바이트 — 끝없는 한 줄은 이상 출력이다).
 *    `cutLong: true` 면 끊지 않고 앞 `maxLine` 만 한 줄로 넘기고 다음 줄바꿈까지 버린다(v3.11.0 디스크 점검 — 출력에 대상 서버 로그가 들어간다). 자른 줄 수는 `cutLines`.
 *  · stderr 는 앞 4KB 만 남긴다(진단용). 채널이 닫히면 `{code, stderr, lines}` 로 끝난다.
 *  · `signal` 이 오면 채널을 닫는다(세션은 withSsh 가 같은 signal 로 끊는다).
 *  · UTF-8 이 청크 경계에서 잘려도 깨지지 않게 StringDecoder 로 잇는다.
 */
const STREAM_STDERR_MAX = 4096;
function execStream(conn, command, { onLine, maxLine = 16 * 1024, cutLong = false, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('SSH 스트림 취소'));
    conn.exec(command, { pty: false }, (err, stream) => {
      if (err) return reject(err);
      const dec = new StringDecoder('utf8');
      let buf = ''; let stderr = ''; let lines = 0; let done = false; let skip = false; let cutLines = 0;
      const kill = () => { try { stream.close?.(); } catch { /* */ } try { stream.destroy?.(); } catch { /* */ } };
      const onAbort = () => { kill(); finish(resolve, { command, code: null, aborted: true, stderr, lines, cutLines }); };
      const finish = (fn, arg) => { if (done) return; done = true; signal?.removeEventListener('abort', onAbort); fn(arg); };
      signal?.addEventListener('abort', onAbort, { once: true });
      const emit = (line) => { lines += 1; try { onLine?.(line); } catch { /* 소비자 오류가 스트림을 끊지 않게 */ } };
      stream.on('data', (d) => {
        if (done) return;
        buf += dec.write(d);
        let i;
        if (skip) { i = buf.indexOf('\n'); if (i < 0) { buf = ''; return; } buf = buf.slice(i + 1); skip = false; }
        while ((i = buf.indexOf('\n')) >= 0) { emit(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1); }
        if (buf.length > maxLine) {
          if (cutLong) { emit(buf.slice(0, maxLine)); buf = ''; skip = true; cutLines += 1; return; }
          kill(); finish(reject, new Error(`SSH 스트림 한 줄이 상한(${Math.round(maxLine / 1024)}KB)을 넘었습니다`));
        }
      });
      stream.stderr.on('data', (d) => { if (stderr.length < STREAM_STDERR_MAX) stderr += d.toString().slice(0, STREAM_STDERR_MAX - stderr.length); });
      stream.on('error', (e) => finish(reject, e));
      stream.stderr.on('error', () => { /* 비치명 */ });
      stream.on('close', (code) => { if (buf && !skip) emit(buf); buf = ''; finish(resolve, { command, code, stderr, lines, cutLines }); });
    });
  });
}

/**
 * 계속 갱신되는(스스로 끝나지 않는) 명령을 정해진 시간만 캡처하고 채널을 닫는다(v2.411).
 *
 * 왜 필요한가: Brocade `portperfshow` 는 Ctrl-C 전까지 화면을 계속 다시 그린다. 일반 exec 은
 * 타임아웃 시 **reject 하면서 그때까지 받은 stdout 을 버리므로** 이런 명령은 영원히 수집할 수
 * 없다. 여기서는 같은 타임아웃을 '수집 종료 신호'로 쓰고 **모아 둔 출력을 resolve** 한다.
 *
 * ⚠ 일반 명령에는 쓰지 말 것 — 정상 종료를 기다리지 않고 잘라내므로, 끝이 있는 명령에 쓰면
 *   출력이 중간에 끊긴 것을 성공으로 오인한다.
 */
const CAPTURE_STDERR_MAX = 64 * 1024;
function execCapture(conn, command, captureMs) {
  return new Promise((resolve, reject) => {
    conn.exec(command, { pty: false }, (err, stream) => {
      if (err) return reject(err);
      let stdout = ''; let stderr = ''; let done = false; let stderrTruncated = false;
      const finish = (fn, arg) => { if (done) return; done = true; clearTimeout(timer); fn(arg); };
      const stop = () => {
        try { stream.close?.(); } catch { /* */ }
        try { stream.destroy?.(); } catch { /* */ }
        finish(resolve, { command, code: null, stdout, stderr, captured: true, ...(stderrTruncated ? { stderrTruncated } : {}) });
      };
      const timer = setTimeout(stop, deadlineMs(captureMs)); // v2.607 TIM2607-02: 단일 관문(2^31 초과·NaN → 1ms 방지)
      timer.unref?.();
      stream.on('data', (d) => {
        stdout += d.toString();
        // 폭주 방어 — 갱신형 명령이 예상보다 빨리 그리면 메모리가 부풀 수 있다.
        if (stdout.length > 2_000_000) stop();
      });
      // v2.607 SEC2607-04: stderr 도 상한 — 예전엔 stdout 만 2MB 에서 멈추고 stderr 는 캡처 시간 내내 무한히 쌓였다.
      //   캡처 경로는 stdout 이 본체라 stderr 는 앞 64KB 만 남기고 나머지는 버린다(버린 사실은 stderrTruncated).
      stream.stderr.on('data', (d) => {
        if (stderr.length >= CAPTURE_STDERR_MAX) { stderrTruncated = true; return; }
        stderr += d.toString();
        if (stderr.length > CAPTURE_STDERR_MAX) { stderr = stderr.slice(0, CAPTURE_STDERR_MAX); stderrTruncated = true; }
      });
      stream.on('error', (e) => finish(reject, e));
      stream.stderr.on('error', () => { /* 비치명 */ });
      stream.on('close', (code) => finish(resolve, { command, code, stdout, stderr, captured: false, ...(stderrTruncated ? { stderrTruncated } : {}) }));
    });
  });
}

/**
 * **페이저(--More-- / Type <CR> to continue)로 멈추는 명령**을 자동 응답으로 끝까지 받는다(v2.522).
 *
 * 왜 필요한가: 사용자 현장 계정(`rbash`)에는 비대화형 `errdump` 가 **없고** `errshow` 만 있다
 * (스크린샷으로 확인). `errshow` 는 페이지마다
 *     Type <CR> to continue, Q<CR> to stop:
 * 로 입력을 기다리므로 일반 `exec` 은 시한까지 매달린 뒤 **출력을 버리고** reject 한다 —
 * 그래서 v2.519~2.521 까지 RASLog 는 영영 '확인 불가' 였다.
 *
 * 설계(안전 규칙)
 *  · **응답 횟수에 상한**(`maxPages`). 상한에 닿으면 `q` 를 보내 스스로 끝낸다 — 무한히 개행을
 *    밀어 넣어 세션을 붙잡지 않는다.
 *  · 전체 시한·출력 상한은 일반 exec 과 같다. 다만 시한이 되면 **모아 둔 출력을 살려 돌려준다**
 *    (버리면 이 경로의 존재 이유가 없다). 그때는 `truncated`·`timedOut` 을 켠다.
 *  · 페이저 프롬프트 줄은 출력에서 제거한다(파서가 로그 줄로 오인하지 않게).
 *  · 기본 `pty: true` — 페이저가 붙는 명령은 TTY 를 전제로 도는 경우가 많고, 사용자가 본 출력도
 *    TTY 였다. pty 에서는 ANSI 제어문자가 섞이므로 걸러낸다.
 *
 * ⚠ **실장비로 검증하지 못했다** — 이 환경에 FOS 스위치가 없다. 프롬프트 정규식은 관용적이고,
 *   프롬프트가 한 번도 안 나오면 일반 실행과 같게 끝난다(부작용 없음).
 */
const PAGER_PROMPT = /(--\s*more\s*--|Type\s*<CR>\s*to\s*continue[^\n]*|\(END\)|press\s+any\s+key[^\n]*)\s*$/i;
const PAGER_STRIP = /(--\s*more\s*--|Type\s*<CR>\s*to\s*continue,?\s*Q<CR>\s*to\s*stop:?|\(END\))/gi;
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

/**
 * 프롬프트 자동 응답용 PTY 창 크기(v2.530 — **확정된 근본 원인 수정**).
 *
 * ⚠ ssh2 의 `{ pty: true }` 는 **80×24** 를 요청한다. 장비 CLI 는 TTY 폭에 맞춰 출력을 접으므로
 *   80칸을 넘는 줄이 전부 하드랩된다 — 그리고 우리 파서는 **접힌 줄을 읽지 못한다**.
 *   Dell Unity `uemcli` 에서 실측(2026-09-16, 사용자 제공 실제 출력으로 재현):
 *     · `-output csv` : 헤더와 데이터 줄이 같은 지점에서 접혀 `Current allocation` 이
 *       `"29973242855424 (27.2T"` 로 **잘리고**, 접힌 조각이 데이터 줄로 읽혀
 *       **`ID=47%` · 이름 `38 x 3.8T SAS Flash 4` 라는 없는 풀 1개가 만들어졌다.**
 *     · 사용자가 손으로 돌린 넓은 터미널에서는 같은 명령이 멀쩡했다 — 즉 **파서가 아니라
 *       우리가 요청한 터미널 폭이 변수**였다(v2.517 `portperfshow` 줄바꿈과 같은 계열).
 *   v2.525·v2.529 가 CSV 를 1순위로 두고, v2.526 이 평문을 1순위로 두고 **셋 다 실패**한 이유가
 *   이것이다 — 순서는 원인이 아니었다.
 *
 * ⚠ 장비가 요청 폭을 무시할 수 있으므로 이것만 믿지 않는다 — `cliSsh.parseCsv` 가 **줄이 따옴표
 *   안에서 끊겼는지**(접힘의 흔적)를 보고 CSV 를 통째로 거부한다(이중 방어).
 * `rows` 를 크게 두는 것은 페이저가 덜 뜨게 하려는 것이고, 페이저 자동 응답은 그대로 둔다.
 */
const WIDE_PTY = Object.freeze({
  rows: Math.max(24, envPositive(process.env.SSH_PTY_ROWS, 200)),
  cols: Math.max(80, envPositive(process.env.SSH_PTY_COLS, 1000)),
  width: 0,
  height: 0,
  term: 'vt100',
});

/**
 * 대화형 프롬프트 자동 응답 규칙(v2.526 — v2.522 의 페이저 전용 경로를 일반화).
 *
 * 왜 일반화했나: Dell Unity 의 `uemcli` 는 **자체서명 인증서 수락 프롬프트**에서 멈춘다
 * (사용자 제공 실제 출력 2026-09-16: `Would you like to: [1] Accept the certificate for this
 * session / [2] Reject / [3] Accept and store`). 비대화형 `exec` 은 아무도 답하지 않아 배너만
 * 받고 시한까지 매달렸고, 그 배너가 `Key: Value` 로 파싱돼 **알맹이 없는 레코드**가 되어
 * 화면에 '없는 SP' 가 보였다. 페이저와 **같은 메커니즘**이므로 규칙 표로 합쳤다.
 *
 * ⚠ **`[3] Accept and store` 를 쓰지 않는다** — 장비에 인증서를 저장하는 **상태 변경**이다.
 *   포탈은 남의 장비 상태를 바꾸지 않는다(v2.519 `portstatsclear` 금지와 같은 판단).
 *   항상 `1`(이 세션만 수락)로 답한다.
 * ⚠ 응답 횟수 상한(`maxAnswers`)을 지우지 말 것 — 예상 못 한 프롬프트 루프가 세션을
 *   무한히 붙잡는다. 상한에 걸리면 `truncated` 로 **밝힌다**(조용한 절단 금지).
 * ⚠ 규칙에 없는 프롬프트(예: 계정/비밀번호 요구)가 나오면 답하지 않고 시한까지 기다렸다가
 *   **모아 둔 출력을 살려** 돌려준다 — 그 출력이 '무엇을 더 물었는지' 를 화면이 보여주는 근거다.
 */
/**
 * ⚠⚠ **`sudo` 비밀번호 프롬프트는 답하지 않고 즉시 중단한다**(v2.543 — 사용자 재현으로 확정).
 *
 * 재현(사용자, 2026-09-17, Unity 10.94.41.237 · 계정 `service`):
 *   `ssh    service@host 'uemcli /stor/config/pool show -detail'` → **정상 출력**
 *   `ssh -tt service@host 'uemcli /stor/config/pool show -detail'` → `[sudo] password for root:` 에서 **정지**
 * 계정·명령·호스트가 같고 **`-tt`(PTY 강제) 하나만** 다른데 증상이 그대로 재현됐다. 그리고 그
 * 프롬프트는 SSH 인증 직후, **출력이 시작되기 전에** 떴다 — 즉 `uemcli` 는 **실행조차 되지 않았다**.
 *
 * ⚠ **여기에 비밀번호를 자동으로 보내지 말 것.** 장비가 묻는 것은 **`root`** 비밀번호인데 우리가
 * 가진 것은 접속 계정(`service`) 비밀번호다. 틀린 값을 매 주기 반복하면 계정이 잠긴다
 * (`util/bulkRun.js` 의 '자동 재시도 금지' 와 같은 이유). 그래서 `answer` 가 아니라 `abort` 다.
 * ⚠ 45초 시한을 기다리지 않는다 — 명령 3개면 135초를 통째로 버린다(실측: 사용자 화면 45.1초 × 3).
 */
export const ABORT_PROMPTS = Object.freeze({
  sudoPassword: {
    re: /\[sudo\]\s*password\s+for\s+\S+\s*:\s*$/i,
    reason: 'sudo 비밀번호를 요구합니다 — PTY 세션에서 계정 환경이 sudo 를 부릅니다.'
      + ' 포탈은 root 비밀번호를 가지고 있지 않고, 틀린 값을 반복하면 계정이 잠기므로 응답하지 않습니다.',
  },
});

export const PROMPT_RULES = Object.freeze({
  pager: { re: PAGER_PROMPT, answer: '\n', capAnswer: 'q\n' },
  // uemcli 인증서 수락. 꼬리에서만 본다 — 선택지 블록이거나 실제 입력 프롬프트일 때.
  // ⚠ 두 형태를 **둘 다** 받는다: 선택지가 먼저 오고 `Please input your selection …` 이 뒤따르는데,
  //   데이터가 그 프롬프트와 **같은 줄에 이어 붙어** 오므로(실측) 어느 쪽에 걸려도 답해야 한다.
  certAccept: {
    re: /(\[1\][^\n]*Accept the certificate[\s\S]{0,300}|Please input your selection[^\n]*)\s*$/i,
    answer: '1\n',
    capAnswer: null,
  },
});

/**
 * uemcli 배너·인증서 블록 제거(v2.526).
 *
 * ⚠ **응답 프롬프트와 첫 데이터가 같은 줄에 붙어 나온다**(사용자 제공 실측 2026-09-16):
 *   `Please input your selection (The default selection is [1]): 1:    System name  = DE411224865949`
 *   이걸 그대로 두면 `parseKeyValueBlocks` 가 **앞쪽 `:` 를 키 경계로 읽어** 그 줄을 통째로 잃는다
 *   (첫 레코드가 시스템 이름·모델인데 그게 사라진다). 프롬프트 접두만 잘라내고 뒤는 남긴다.
 * ⚠ 배너(`Storage system address:` · `Remote certificate:` 블록)도 지운다 — 남겨 두면
 *   `Issuer: CN=…` 같은 줄이 **알맹이 없는 레코드**가 되어 '없는 장비' 로 보인다(v2.525 실제 사고).
 */
/**
 * 인증서 블록 — `Remote certificate:` 줄부터 뒤따르는 첫 `[3]` 선택지 줄까지 지운다(v2.598 INJ-06, O(n)).
 * 블록은 실장비에서 수십 줄이다 — `CERT_BLOCK_MAX_LINES` 안에 `[3]` 이 없으면 블록으로 보지 않고 남긴다
 * (예전 정규식은 거리 제한이 없었지만, 수백 줄 떨어진 `[3]` 까지 지우면 데이터를 먹는다).
 */
const CERT_BLOCK_MAX_LINES = 80;
function stripCertBlocks(text) {
  const lines = text.split('\n');
  // 뒤에서부터 '다음 [3] 줄' 위치를 한 번에 계산한다.
  const next3 = new Array(lines.length);
  let nx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^\s*\[3\]/.test(lines[i])) nx = i;
    next3[i] = nx;
  }
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('Remote certificate:')) {
      const j = next3[i];
      if (j >= 0 && j - i <= CERT_BLOCK_MAX_LINES) { i = j; continue; }
    }
    out.push(lines[i]);
  }
  return out.join('\n');
}

export function stripUemcliBanner(text) {
  return String(text || '')
    /*
     * 응답 프롬프트 접두 — 같은 줄에 붙은 데이터는 보존한다.
     *
     * ⚠⚠ **레코드 번호(`1:`)를 먹지 말 것**(v2.544 에 고친 **v2.542 회귀**).
     * 실장비는 프롬프트 줄 **뒤에 이어서** 데이터를 낸다:
     *   `Please input your selection (The default selection is [1]): 1:    ID = pool_2`
     * 여기엔 `1` 이 둘 있다 — 프롬프트의 기본 선택과 **uemcli 출력의 레코드 번호 `1:`**.
     * v2.526 은 `\d*:?` 로 뒤의 `1:` 까지 지웠다. 그때 파서(`parseKeyValueBlocks`)가 `:` 를
     * 키 경계로 읽어 그 줄을 통째로 잃었기 때문이고, **그 시점엔 맞는 규칙이었다**.
     * v2.542 가 파서를 ` = ` 규칙으로 바꾸면서 **레코드 경계를 `^N:` 으로 정했는데** 이 규칙은
     * 그대로 남아, 새 파서가 반드시 필요로 하는 표시를 지우고 있었다.
     * 증상: 명령은 성공(`✓ 성공 3 · 실패 0`)인데 섹션은 `풀 출력을 읽지 못했습니다`.
     * ⚠ 풀이 2개 이상이면 **더 나쁘다** — 프롬프트 줄에 붙는 것은 첫 레코드뿐이라
     *   `2:` 이후만 살아남아 **오류 없이 용량이 과소 보고**된다(실측으로 확인).
     */
    .replace(/^.*Please input your selection[^:]*:[ \t]*/gm, '')
    // 접속 배너
    .replace(/^Storage system (address|port):.*$/gm, '')
    .replace(/^HTTPS connection\s*$/gm, '')
    // 인증서 블록 — `Remote certificate:` 부터 선택지 마지막 줄까지
    // ⚠ v2.598 INJ-06: 예전 `/^Remote certificate:[\s\S]*?^\s*\[3\].../gm` 는 `[3]` 줄이 없는 출력에서
    //   'Remote certificate:' 줄마다 끝까지 훑어 O(n²) 였다(실측 800KB → 7.9초 루프 정지). 줄 단위 O(n) 으로 바꿨다.
    .replace(/[\s\S]*/, stripCertBlocks)
    .replace(/^(Issuer|Subject|Valid from|Valid to|Serial|Id):[^\n]*\n?/gm, '')
    .replace(/^Would you like to:\s*\n?/gm, '')
    .replace(/[\s\S]*/, stripChoiceLines);
}

/**
 * 선택지 줄(`[1]`·`[2]`·`[3]`)과 그 **바로 앞의 공백뿐인 줄**을 지운다(순수·O(n) — v2.603 감사 SEC2603-02).
 * 예전 `/^\s*\[[123]\][^\n]*\n?/gm` 은 `\s*` 가 개행을 넘어, 빈 줄이 이어진 출력에서 줄 시작마다 그 빈 구간을
 * 끝까지 다시 훑어 O(n²) 였다(v2.598 INJ-06 은 인증서 블록만 선형으로 바꿨다 — 빈 줄 10만 개에 수 초).
 * 결과는 예전 정규식과 **같다**(테스트가 결정적 난수 입력으로 대조한다):
 *  · 매치는 '줄 시작'(문자열 처음 또는 줄 끝 문자 \n·\r·U+2028·U+2029 바로 뒤 — JS `m` 플래그의 `^`)에서만 시작하고,
 *  · 거기서 공백(`\s`, 개행 포함)을 건너뛴 첫 글자가 `[1]`~`[3]` 이면
 *  · 그 뒤 첫 `\n` 까지(포함, 없으면 끝까지)를 지운다. 공백 건너뛰기는 뒤에서 한 번 계산한 표로 O(1) 이다.
 */
export function stripChoiceLines(text) {
  const n = text.length;
  if (!n) return text;
  // nextNonWs[i] = i 이상에서 처음 나오는 \s 아닌 글자 위치(없으면 n)
  const nextNonWs = new Int32Array(n + 1);
  nextNonWs[n] = n;
  for (let i = n - 1; i >= 0; i--) nextNonWs[i] = /\s/.test(text[i]) ? nextNonWs[i + 1] : i;
  const isLT = (c) => c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029';
  let out = '';
  let keepFrom = 0;
  let i = 0;
  while (i < n) {
    if (i === 0 || isLT(text[i - 1])) {
      const j = nextNonWs[i];
      if (text[j] === '[' && (text[j + 1] === '1' || text[j + 1] === '2' || text[j + 1] === '3') && text[j + 2] === ']') {
        const nl = text.indexOf('\n', j + 3);
        const end = nl < 0 ? n : nl + 1;
        out += text.slice(keepFrom, i);
        keepFrom = end;
        i = end;
        continue;
      }
    }
    i++;
  }
  return out + text.slice(keepFrom);
}

/**
 * 프롬프트 자동 응답 실행. `rules` 는 `PROMPT_RULES` 의 키 배열(앞에서부터 먼저 검사).
 * 반환: `{ command, code, stdout, stderr, pages, answers, truncated, timedOut }`
 *  · `pages`  — 페이저 응답 횟수(v2.522 호환).
 *  · `answers`— 규칙별 응답 횟수(`{pager, certAccept}`) — 화면이 '인증서를 자동 수락했다' 를 말한다.
 */
/**
 * ⚠⚠ v2.539 — **에코 루프**(사용자 신고 "지금 파싱이 안되, 처음에는 됐었는데"): 프롬프트에 `1\n` 을 쓰면
 * pty 가 그 입력을 **에코**하고, 그 에코가 `data` 이벤트로 돌아온다. 꼬리 400자에는 아직 프롬프트 문구가
 * 남아 있으므로 정규식이 다시 매치 → 또 `1\n` → 또 에코 … 실제 출력이 400자 쌓이기 전까지 자기 자신과
 * 핑퐁하다 `maxAnswers`(400) 에서 `kill()` 했다. 그 결과 uemcli 의 진짜 출력은 오지 않거나 잘렸고,
 * 파서는 배너만 보고 "형식이 예상과 다릅니다" 라고 **원인을 잘못 말했다**(실측: 정규식이 에코 뒤·
 * 실제 출력 120자 뒤에도 매치 — 400자 이후에만 안 매치). 400회 × RTT 가 세션 예산까지 먹었다.
 * 수정: **마지막 응답 이후에 새로 도착한 출력**에서만 프롬프트를 찾는다(`answeredUpTo`). 페이저처럼
 * 프롬프트가 반복해서 *새로* 나오는 경우는 그대로 동작한다.
 */
export function execAnswered(conn, command, {
  timeoutMs: rawTimeoutMs = SSH_EXEC_TIMEOUT_MS,
  maxAnswers = Math.max(1, envPositive(process.env.SSH_PAGER_MAX_PAGES, 400)),
  rules = ['pager'],
  pty = true,
} = {}) {
  const timeoutMs = execTimeoutMs(rawTimeoutMs);   // v2.606 TIM2606-03: 단일 관문
  const active = rules.map((k) => [k, PROMPT_RULES[k]]).filter(([, r]) => r);
  const clean = (t) => String(t).replace(ANSI_RE, '').replace(/\r/g, '').replace(PAGER_STRIP, '');
  return new Promise((resolve, reject) => {
    conn.exec(command, { pty: pty === true ? WIDE_PTY : pty }, (err, stream) => {
      if (err) return reject(err);
      let stdout = ''; let stderr = ''; let done = false; let bytes = 0; let total = 0; let truncated = false;
      // 157회차(152 결정 D3 — 재현): exec 와 같은 꼴 — 청크마다 toString() 이면 여러 바이트 글자(스토리지 CLI 가 내는 LUN · 파일시스템 이름 · 설명 칸의 한글)가 청크 경계에서 깨진다.
      //   StringDecoder 로 잇는다(프롬프트는 ASCII 라 꼬리 판정은 그대로 · 끝까지 오지 않은 조각은 채널이 닫힐 때만 낸다 — 시한 · 중단 결과에는 붙이지 않는다).
      const decOut = new StringDecoder('utf8'); const decErr = new StringDecoder('utf8');
      const answers = {};
      for (const [k] of active) answers[k] = 0;
      const out = (extra) => ({ command, stdout: clean(stdout), stderr, pages: answers.pager || 0, answers, truncated, ...extra });
      const finish = (fn, arg) => { if (done) return; done = true; clearTimeout(timer); fn(arg); };
      const kill = () => { try { stream.close?.(); } catch { /* */ } try { stream.destroy?.(); } catch { /* */ } };
      const timer = setTimeout(() => {
        kill();
        // 시한이 되면 모아 둔 출력을 **살려** 돌려준다(일반 exec 은 버린다 — 그러면 이 경로의 존재 이유가 없다).
        truncated = true;
        finish(resolve, out({ code: null, truncated: true, timedOut: true }));
      }, timeoutMs);
      timer.unref?.();
      let answeredUpTo = 0; // 마지막으로 응답했을 때의 stdout 길이 — 그 뒤에 온 출력에서만 프롬프트를 찾는다
      stream.on('data', (d) => {
        bytes += d.length;
        if (bytes > EXEC_MAX_OUTPUT) { kill(); return finish(reject, new Error(`SSH exec 출력 상한(${Math.round(EXEC_MAX_OUTPUT / 1024)}KB) 초과: ${command}`)); }
        stdout += decOut.write(d);
        // 꼬리에서만 프롬프트를 본다 — 본문에 같은 문구가 있어도 오응답하지 않게.
        // ⚠ 그리고 **마지막 응답 이후 새로 온 부분**만 본다(위 머리말 — 우리 응답의 에코로 다시 매치하지 않게).
        const tail = stdout.slice(Math.max(answeredUpTo, stdout.length - 400)).replace(ANSI_RE, '');
        // ⚠ 답할 수 없는 프롬프트(sudo)를 만나면 **기다리지 않고** 끝낸다 — 시한까지 매달리면
        //   명령마다 45초를 버리고, 화면에는 '형식 문제' 처럼 보인다(v2.543 실제 사고).
        for (const [k, r] of Object.entries(ABORT_PROMPTS)) {
          if (!r.re.test(tail)) continue;
          kill();
          return finish(resolve, out({ code: null, truncated: true, aborted: k, abortReason: r.reason }));
        }
        const hit = active.find(([, r]) => r.re.test(tail));
        if (!hit) return;
        const [key, rule] = hit;
        if (total >= maxAnswers) {
          truncated = true;
          if (rule.capAnswer) {
            try { stream.write(rule.capAnswer); } catch { /* */ }
            const t2 = setTimeout(() => { kill(); finish(resolve, out({ code: null, truncated: true })); }, 300);
            t2.unref?.();
            return;
          }
          kill();
          return finish(resolve, out({ code: null, truncated: true }));
        }
        total += 1; answers[key] += 1;
        answeredUpTo = stdout.length;
        try { stream.write(rule.answer); } catch { /* */ }
      });
      // v2.607 SEC2607-04: stderr 도 stdout 과 **합산**해 EXEC_MAX_OUTPUT 을 본다(exec() 의 onChunk 와 같은 규칙).
      //   예전엔 stdout 만 세어 장비가 stderr 로 흘리면 시한(최대 30분)까지 무한히 쌓였다(감사 재현 24MB).
      stream.stderr.on('data', (d) => {
        bytes += d.length;
        if (bytes > EXEC_MAX_OUTPUT) { kill(); return finish(reject, new Error(`SSH exec 출력 상한(${Math.round(EXEC_MAX_OUTPUT / 1024)}KB) 초과: ${command}`)); }
        stderr += decErr.write(d);
      });
      stream.on('error', (e) => finish(reject, e));
      stream.stderr.on('error', () => { /* 비치명 */ });
      stream.on('close', (code) => { if (!done) { stdout += decOut.end(); stderr += decErr.end(); } finish(resolve, out({ code })); });
    });
  });
}

/** 페이저 전용(v2.522 호환) — `maxPages` 이름을 그대로 받는다. */
function execPaged(conn, command, { maxPages, ...rest } = {}) {
  return execAnswered(conn, command, { ...rest, maxAnswers: maxPages, rules: ['pager'] });
}

// v2.612 LEFT2612-07: SFTP 읽기 상한 — 예전 sftp.readFile 은 파일 전량을 메모리로 읽었다(대상 호스트의 그 파일이 비정상적으로
//   크면 중앙 메모리가 그만큼 는다). 읽는 파일은 설치 디렉터리 JSON·haproxy.cfg 같은 작은 설정이다. exec 출력 상한과 같은 값.
const SFTP_READ_MAX = EXEC_MAX_OUTPUT;
// v2.822.3(I2-1·P2-8 — 재현): 세 함수 모두 SFTP 채널을 **닫지 않았다**(ssh2 의 스트림 close 는 파일 핸들만 닫는다) — 파일마다 세션 채널이
//   쌓여 sshd MaxSessions(기본 10)를 넘으면 그 뒤 exec 가 'Channel open failure' 로 거부됐다(Bareos 자동 설정 첫 실행 실패 ·
//   실패 뒤 되돌리기가 깨져 '세션이 끊겨' 라는 틀린 문구 · RMA·엣지 배포도 같은 함수). 끝나면(성공·실패 모두) sftp.end().
const endSftp = (sftp) => { try { sftp?.end?.(); } catch { /* 이미 닫힘 */ } };
function sftpReadFile(conn, path, { maxBytes = SFTP_READ_MAX } = {}) {
  const cap = Math.max(1, Number(maxBytes) || SFTP_READ_MAX);
  const tooBig = (n) => new Error(`SFTP 파일 크기 상한(${Math.ceil(cap / 1024)}KB) 초과${n != null ? `(${Math.ceil(n / 1024)}KB)` : ''} — 읽지 않았습니다: ${path}`);
  return new Promise((res0, rej0) => {
    let ch = null;
    const resolve = (v) => { endSftp(ch); res0(v); };
    const reject = (e) => { endSftp(ch); rej0(e); };
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      ch = sftp;
      // ① stat 으로 먼저 거른다 ② 그 사이 파일이 자라도 스트림이 상한+1 바이트까지만 읽는다(stat 만 믿지 않는다).
      sftp.stat(path, (se, st) => {
        if (se) return reject(se);
        const size = Number(st?.size);
        if (Number.isFinite(size) && size > cap) return reject(tooBig(size));
        const chunks = []; let bytes = 0; let done = false;
        const rs = sftp.createReadStream(path, { start: 0, end: cap });   // end 는 포함 — 최대 cap+1 바이트
        const fin = (fn, v) => { if (done) return; done = true; fn(v); };
        rs.on('data', (d) => {
          bytes += d.length;
          if (bytes > cap) { fin(reject, tooBig(null)); try { rs.destroy(); } catch { /* 닫는 중 */ } return; }
          chunks.push(d);
        });
        rs.on('error', (e) => fin(reject, e));
        rs.on('end', () => fin(resolve, Buffer.concat(chunks).toString('utf8')));
        rs.on('close', () => fin(reject, new Error(`SFTP 읽기가 끝나기 전에 닫혔습니다: ${path}`)));   // 잘린 내용을 온전한 파일인 척 돌려주지 않는다
      });
    });
  });
}
export { sftpReadFile as _sftpReadFileForTest };

/**
 * opts.onProgress(sent, total) — 선택(v2.844 Bareos 완전 설치의 번들 전송 진행률). 주지 않으면 예전과 같다.
 * opts.mode — 원격 파일 권한(선택).
 */
function sftpPutFile(conn, localPath, remotePath, opts = {}) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      const o = {};
      if (typeof opts.onProgress === 'function') o.step = (sent, _chunk, total) => { try { opts.onProgress(sent, total); } catch { /* 진행률 표시 실패가 전송을 끊지 않게 */ } };
      if (Number.isInteger(opts.mode)) o.mode = opts.mode;
      sftp.fastPut(localPath, remotePath, o, (e) => { endSftp(sftp); return e ? reject(e) : resolve(); });
    });
  });
}

function sftpWriteFile(conn, path, content, mode = 0o644) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      let done = false;
      const fin = (fn, v) => { if (done) return; done = true; endSftp(sftp); fn(v); };
      const ws = sftp.createWriteStream(path, { mode });
      ws.on('close', () => fin(resolve));
      ws.on('error', (e) => fin(reject, e));
      ws.end(Buffer.isBuffer(content) ? content : Buffer.from(content));
    });
  });
}

/**
 * Open a session, run fn({exec, readFile, writeFile, log}), and always close.
 * `log` accumulates {command, code, stdout, stderr} entries for the response.
 */
/**
 * ssh2 가 던진 오류가 **자격증명 거부**인가(순수, v2.541).
 *
 * ⚠ 왜 문자열이 아니라 여기서 판정하나: ssh2 의 인증 실패 문구는
 * `All configured authentication methods failed` 하나뿐이고(`ssh2/lib/client.js:863`)
 * 그 객체에 **`level = 'client-authentication'`** 가 붙는다. 영문 문구만 보던 예전
 * 판정(`util/authGuard.js`)은 사이에 `methods` 가 끼어 있어 **매치하지 못했고**, 그래서
 * 자격증명이 틀린 SSH 장비의 주기 수집이 멈추지 않았다(v2.541 에 고친 실제 결함).
 * `level` 은 라이브러리가 직접 붙이는 값이라 문구가 바뀌어도 살아남는다 — 그것을 **먼저** 본다.
 *
 * ⚠ 여기에 협상 실패(`no matching key exchange algorithm`)·타임아웃·`ECONNREFUSED` 를
 * 넣지 말 것 — 일시 장애로 주기 수집을 영구 정지시키게 된다(authGuard 규칙 4).
 * @param {any} err
 */
export function isSshAuthError(err) {
  if (!err) return false;
  // S-01: 호스트키 거부는 자격증명 문제가 아니다 — 주기 수집을 '인증 정지' 시키면 키를 승인해도 다시 붙지 않는다.
  if (isSshHostKeyError(err)) return false;
  if (err.level === 'client-authentication') return true;
  return /all configured authentication methods failed|authentication (?:\w+\s+){0,3}fail/i.test(String(err.message || ''));
}

export async function withSsh(creds, fn, { signal = creds?.signal } = {}) {
  if (octalHost(creds?.host)) throw new Error(OCTAL_HOST_TEXT);
  const conn = await connect({ ...creds, signal });
  const log = [];
  const trace = typeof creds?.trace === 'function' ? creds.trace : null;
  const say = (m, lv) => { try { trace?.(m, lv); } catch { /* */ } };
  const traced = async (label, cmd, run) => {
    const t0 = Date.now();
    say(`실행: ${cmd}`);
    try {
      const r = await run();
      say(`완료(${label}): exit=${r.code ?? '—'} stdout ${Buffer.byteLength(r.stdout || '')}B stderr ${Buffer.byteLength(r.stderr || '')}B +${Date.now() - t0}ms${r.captured ? ' [캡처 종료]' : ''}`);
      return r;
    } catch (e) { say(`실패(${label}): ${e.message} +${Date.now() - t0}ms`, 'error'); throw e; }
  };
  // 취소(signal, v2.417): 호출자의 장비당 타임아웃이 만료되면 **세션을 실제로 끊는다**. 예전에는
  // 호출자가 Promise.race 로 결과만 포기하고 세션은 남은 명령을 끝까지 돌렸다(최대 ~8.5분) —
  // 동시성 상한이 실효를 잃고 다음 주기가 같은 장비에 두 번째 세션을 열었다(리뷰 확정).
  let onAbort = null;
  const aborted = new Promise((_, reject) => {
    if (!signal) return;
    onAbort = () => { try { conn.end(); } catch { /* */ } reject(new Error('SSH 세션 취소(타임아웃)')); };
    if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
  });
  aborted.catch(() => {}); // 취소가 없으면 영원히 미결 — unhandled 방지
  const api = {
    // timeoutMs 는 선택 — 생략하면 exec 의 기본값(SSH_EXEC_TIMEOUT_MS 또는 60s). 원격에서
    // `timeout <N> tcpdump` 처럼 **의도적으로 오래 도는** 명령은 반드시 명시해야 한다(과거
    // pcap/트래픽 캡처가 최대 120초를 허용하면서 전송 계층은 60초에 끊어 항상 실패했다).
    exec: async (cmd, timeoutMs, opts) => { const r = await (trace ? traced('exec', cmd, () => exec(conn, cmd, timeoutMs, opts)) : exec(conn, cmd, timeoutMs, opts)); log.push(r); return r; },
    // 스스로 끝나지 않는 갱신형 명령(portperfshow 등) 전용 — captureMs 만큼 모으고 채널을 닫는다.
    // v2.976 집중 모니터링 — 끝나지 않는 명령의 줄을 그때그때 넘긴다(쌓지 않는다). 세션 시한은 호출자의 signal 이 정한다.
    execStream: (cmd, opts) => execStream(conn, cmd, opts),
    execCapture: async (cmd, captureMs) => { const r = await (trace ? traced('capture', cmd, () => execCapture(conn, cmd, captureMs)) : execCapture(conn, cmd, captureMs)); log.push(r); return r; },
    // 페이저로 멈추는 명령(errshow 등) — 프롬프트에 자동 응답해 끝까지 받는다(상한·시한 있음).
    execPaged: async (cmd, opts) => { const r = await (trace ? traced('paged', cmd, () => execPaged(conn, cmd, opts)) : execPaged(conn, cmd, opts)); log.push(r); return r; },
    // 대화형 프롬프트 자동 응답(v2.526) — `rules:['certAccept','pager']` 처럼 규칙을 고른다.
    // uemcli 인증서 수락처럼 **페이저가 아닌** 프롬프트를 다루는 유일한 경로다.
    execAnswered: async (cmd, opts) => { const r = await (trace ? traced('answered', cmd, () => execAnswered(conn, cmd, opts)) : execAnswered(conn, cmd, opts)); log.push(r); return r; },
    readFile: (p) => sftpReadFile(conn, p),
    writeFile: (p, c, m) => sftpWriteFile(conn, p, c, m),
    putFile: (local, remote, opts) => sftpPutFile(conn, local, remote, opts),
    log,
  };
  try {
    const result = signal ? await Promise.race([fn(api), aborted]) : await fn(api);
    return { ok: true, log, ...result };
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    try { conn.end(); } catch { /* ignore */ }
  }
}

/**
 * 장비당 타임아웃 헬퍼(v2.417) — 코어는 util/deadline.js 하나다(v2.607 TIM2607-02: 시한 단일 관문 [1초, 2시간],
 * NaN·0 이하는 기본값. 예전엔 여기서 `Math.max(1000, ms)` 하한만 있어 2^31 초과가 1ms 가 됐다). 재수출은
 * import + export 형태다(`export … from` 은 이 모듈 스코프에 이름을 만들지 않는다 — v2.575).
 */
export { withDeadline, deadlineMs };
/** 테스트 전용 — 내보내지 않는 캡처 경로의 상한을 가짜 채널로 확인한다(v2.607 SEC2607-04). */
export const _sshExecInternals = { execCapture };

/** 시험 전용 — 가짜 연결로 줄 넘기기 · 긴 줄 자르기를 고정한다(test/focusMonAudit3110 ⑪). */
export { execStream as _execStreamForTest };
