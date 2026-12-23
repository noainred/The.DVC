/**
 * util/authGuard.js — 인증 실패(401/403) 대상의 **주기 수집 정지** 공용 코어(v2.535).
 *
 * 왜 공용인가: 스토리지(v2.528)가 먼저 가졌던 `storage/authGuard.js` 를 여기로 올렸다.
 * v2.535 자격증명 감사에서 **Horizon 세션 수집에는 같은 방어가 없다**는 것이 확인됐다 —
 * `horizon/sessionCollect.js:82` 가 401/403 을 `kind:'auth'` 로 정확히 분류하는데 폴러는
 * 화면 표시용 `errors` 에 담기만 하고 다음 주기에 같은 AD 계정으로 다시 로그인한다.
 * 주기 기본 5분·하한 60초이므로 서버 1대당 하루 288~1,440회 실패 로그인이고, 그것이
 * **AD 서비스 계정을 스스로 잠그는 경로**다. 20줄을 복사하면 다음 도구에서 또 빠지므로
 * (CLAUDE.md '코어는 하나다') 파일명만 주입하는 팩토리로 만든다.
 *
 * ── 반드시 지킬 것(스토리지 v2.528 규약 그대로) ────────────────────────────────
 * 1. **조용히 멈추지 않는다.** 정지 사실·시각·시도 횟수를 응답에 실어 화면이 말한다.
 *    말없이 멈추면 사용자는 '수집이 되는 줄' 안다 — 이 기능이 만들 수 있는 최악의 거짓이다.
 * 2. **자격증명이 바뀌면 자동 재개**한다(`credHash` 비교). 비밀번호를 고치는 것이 곧 조치인데
 *    버튼을 한 번 더 눌러야 하면 '고쳤는데 왜 안 되지' 가 된다.
 * 3. **수동 실행은 막지 않는다.** 사람이 1회 누르는 것은 잠금 위험이 없고, 고쳤는지 확인할
 *    길을 없애면 안 된다. 막는 것은 **주기 수집뿐**이다.
 * 4. **401/403 만 대상**이다. 타임아웃·연결 실패·형식 오류로 멈추면 일시적 네트워크 장애가
 *    수집을 영구 정지시킨다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from './atomicWrite.js';
import { registerStateFile } from './stateFiles.js'; // v2.613 PERSIST2613-08
import { credFingerprintParts } from './credFingerprint.js';
import { poolRun } from './pool.js';
import { parseJsonObject } from './jsonObject.js'; // v3.17.2: 객체가 아닌 JSON(수 · 글자 · 배열)은 깨진 JSON 과 같이 — 손상 보존 경로로
import { makeJsonFileReader, nowMs } from './jsonFileRead.js'; // 119회차: 읽기 오류 ≠ 없음 · 손상(공용 읽기 — 30초 간격 재읽기) · 127회차: 탐침 시한도 같은 시계(테스트 시계 포함)

/**
 * 문구가 '인증 실패' 인가(순수).
 * ⚠ 넓게 잡지 말 것 — '연결 실패' 까지 포함하면 네트워크 장애가 수집을 영구 정지시킨다.
 *
 * ⚠⚠ **v2.541 에 고친 실제 결함 — SSH 인증 실패를 통째로 놓치고 있었다.**
 * ssh2 가 인증에 실패할 때 내는 문구는 `All configured authentication methods failed`
 * 하나뿐인데(`node_modules/ssh2/lib/client.js:863`, `err.level='client-authentication'`),
 * 예전 패턴은 `authentication fail` **연속 일치**만 봤다 — 실제 문구는 사이에 `methods` 가
 * 끼어 있어 **매치되지 않았다**(사용자 화면: `SSH 수집 실패: All configured authentication
 * methods failed`). 결과는 두 가지였다:
 *   ① Unity·Isilon 같은 SSH 수집기는 자격증명이 틀려도 **주기 수집이 멈추지 않아** 매 주기
 *      같은 계정으로 다시 로그인했다 — v2.528 이 막으려던 바로 그 **계정 잠금 경로**다.
 *   ② 화면에 `authStopped`(정지 사실·지문 대조 안내)가 **영원히 뜨지 않아**, 엣지 위임 장비의
 *      '중앙 배포가 상했나 / 실제 비밀번호가 다른가' 를 가려낼 단서가 사라졌다.
 * 그래서 `authentication <낱말 0~3개> fail` 로 넓히고 `client-authentication`(ssh2 의 level)도
 * 함께 본다. 낱말 반복은 `{0,3}` 으로 **상한을 둔다**(무한 반복은 긴 비매치 입력에서 백트래킹).
 *
 * ⚠ 아래 것들은 **여전히 잡지 않는다**(잡으면 규칙 4 위반 — 일시 장애가 수집을 영구 정지시킨다):
 *   `ETIMEDOUT` · `ECONNREFUSED` · `ENOTFOUND` · `socket hang up` · `self signed certificate` ·
 *   `Handshake failed: no matching key exchange algorithm`(협상 실패 — 'failed' 가 들어 있지만
 *   자격증명 문제가 아니다) · `Cannot parse privateKey`(설정 오류이고 **서버에 로그인 시도가
 *   도달하지 않아** 계정을 잠그지 않는다) · 파싱·예산 초과.
 * `test/sshAuthStop2541.test.js` 가 양성 12건·음성 11건을 전부 고정한다.
 * @param {...string} texts
 */
/**
 * 2026-10-09 검토 S-01·S-02: 장비 신원 거부(SSH 호스트키·TLS 인증서)는 인증 실패가 아니다 — 비밀번호를 보내기 **전에** 끊었다.
 * 거부 문구에는 장비 주소·제시된 지문이 들어가므로('array-403'·지문 조각) 아래 정규식의 401/403 에 우연히 걸릴 수 있다.
 * 걸리면 주기 수집이 '인증 정지' 되고 자격증명을 바꿔야 풀린다(지문을 승인해도 다시 붙지 않는다). 그래서 표지를 먼저 본다.
 * util 은 도메인을 import 하지 않으므로(arch2579) 표지 문자열을 여기 적는다 — proxy/sshExec.js SSH_HOSTKEY_ERROR_CODE ·
 * security/tlsTrust.js TLS_PEER_ERROR_CODE·buildMessage 와 같은 값이어야 한다(test/rvLead_rejectMarkers.test.js 가 대조).
 */
export const PEER_REJECT_MARKERS = Object.freeze(['[SSH_HOSTKEY_UNTRUSTED]', 'ERR_TLS_PEER_UNTRUSTED', '장비 인증서를 신뢰할 수 없어 연결을 끊었습니다']);
export function isPeerRejectText(...texts) {
  return texts.some((t) => { const s = String(t || ''); return PEER_REJECT_MARKERS.some((m) => s.includes(m)); });
}

/**
 * v2.741(감사 DEV-01): 숫자 401·403 은 **HTTP 상태 문맥이 붙어 있을 때만** 인증 실패다.
 * 예전 `\b401\b|\b403\b` 는 숫자만 보고 문맥을 보지 않았다. 그런데 오류 문구에는 장비 주소와 명령 경로가 그대로 실린다 —
 * `storage/collectors/netError.js describeFetchError` 는 모든 갈래에 `<host>:<port>` 를 붙이고, ssh2 의 이름 해석 실패는
 * 호스트명을 싣고, 아이실론 du 시한 문구는 조사 경로를 싣는다. 그래서 호스트명 `unity-401.corp` 의 DNS 실패·시한 초과,
 * 포트 401 의 연결 거부, 경로 `/ifs/data/proj-401` 의 du 시한이 전부 '인증 실패' 가 되어 **주기 수집이 영구 정지**됐다
 * (규칙 4 위반 — 재현: 실제 PowerStore REST·Unity SSH·isidu 연결 시험). 그래서 숫자 앞뒤의 문맥을 요구한다.
 * 받아들이는 꼴(이 저장소의 생산자가 실제로 쓰는 것): `HTTP 401` · `HTTP/1.1 403` · `401 Unauthorized` · `403 Forbidden` ·
 * `status 401` · `status code: 403` · `-> 401`(Redfish·OME). 한국어 문구는 `인증 실패(401)` 처럼 낱말이 먼저 판정한다.
 * ⚠ 문맥 앞뒤에 하이픈·점을 허용하지 말 것 — `unity-401`·`http-401.corp` 같은 호스트명이 다시 걸린다.
 */
const AUTH_STATUS_RE = /\bHTTP(?:\s+|\s*\/\s*\d(?:\.\d)?\s+)40[13]\b|\b40[13]\s+(?:Unauthorized|Forbidden|Authorization\s+Required)\b|\bstatus(?:\s*code)?(?:\s*[:=]\s*|\s+)40[13]\b|(?:->|→)\s*40[13]\b/i;
const AUTH_WORD_RE = /인증 실패|authentication (?:\w+\s+){0,3}fail|client-authentication|permission denied|invalid (?:user|password|credential)|auth(?:entication)? (?:rejected|denied)/i;

export function isAuthFailureText(...texts) {
  if (isPeerRejectText(...texts)) return false;
  return texts.some((t) => { const s = String(t || ''); return AUTH_WORD_RE.test(s) || AUTH_STATUS_RE.test(s); });
}

/** 자격증명 지문 해시 — 바뀌면 자동 재개의 신호다(평문 미포함 — credFingerprint 규약). */
export function credHashOf(dev) {
  const p = credFingerprintParts(dev?.username, dev?.password);
  return `${p.user}:${p.len}:${p.hash}`;
}
/**
 * 접속처 지문(선택 — dev.addr 을 준 도구만 · 베어메탈 두 폴러). 자격 지문에는 주소가 없어서, 틀린 주소에서 거부된 서버를 주소와 **같은 비밀번호**로 고쳐도
 *   한 번도 거부한 적 없는 새 주소를 계속 건너뛰었다(재현 — 키볼트 단계 1 점검). 기록과 지금이 둘 다 접속처를 알고 서로 다를 때만 ‘다른 곳의 거부’ 로 본다(예전 기록 · 주지 않는 도구는 그대로).
 */
const addrHashOf = (dev) => (dev?.addr ? credFingerprintParts('', String(dev.addr)).hash : '');
const otherAddr = (rec, dev) => { const h = addrHashOf(dev); return !!(h && rec?.addrHash && rec.addrHash !== h); };
/**
 * 이 결과(dev 의 자격으로 낸 것)가 **손대면 안 되는 기록**인가 — 기록이 다른 자격 · 다른 접속처의 것이고, 이 결과의 자격이 지금 그 대상의 자격이 아니다(또는 모른다).
 *   옛 비밀번호로 접속해 있는 동안 비밀번호를 고치고 새 값이 거부돼 멈췄는데, 늦게 끝난 옛 비밀번호의 성공 · 거부가 그 기록을 풀거나 덮어 거부된 새 값이 한 번 더 나갔다(재현 — 스토리지 · 사용률 · 집중 수집 · 사람 실행).
 *   ‘언제의 결과인가’ 로 가르지 않는다: 시각을 넘기지 않은 경로마다 같은 결함이 남았고, 시계를 되돌리거나 비밀번호를 바꿨다 되돌리면 진짜 거부를 적지 않았다(재현).
 *   dev.isCurrent() — 지금 등록부의 자격이 이 결과의 자격인가(다른 자격의 기록을 만났을 때만 부른다 · 못 읽으면 false). 주지 않는 도구는 예전 그대로다(기록을 풀고 덮는다).
 */
const notMine = (rec, dev) => {
  if (!rec || typeof dev?.isCurrent !== 'function' || (rec.credHash === credHashOf(dev) && !otherAddr(rec, dev))) return false;
  try { return dev.isCurrent() !== true; } catch { return true; }
};

/*
 * ── 127회차(124회차 결정 D-A → 권장안 구현): 정지 기록 파일을 못 읽는 동안은 **자격 지문(credHash)마다 한 대상만** 먼저 시도한다 ──
 * 119회차는 못 읽는 동안 '모르는 대상 = 정지' 로 닫았다(정지돼 있던 대상에 같은 틀린 자격으로 자동 재로그인하지 않게). 그 대가가 124회차 실측이다 —
 *   기동 때 못 읽으면(권한 · 소유자) 스스로 낫지 않고, 그 도구의 주기 수집 전부(vCenter 면 전 vCenter + 보조 수집 9곳 · 메일이면 자동 메일 전체)가 **시한 없이** 멈춘다
 *   (CLAUDE.md '보류에는 반드시 시한'). 둘을 함께 지킨다 — ① 틀린 자격증명으로의 자동 재로그인은 지문마다 한 대상을 넘지 않는다 ② 파일을 못 읽는다는 이유만으로 전부가 멈추지 않는다.
 * 못 읽는 창(_unread) 안에서 이 창이 아직 모르는 대상(기록도 해제도 없는 대상)을 물으면:
 *   1. 그 지문이 이 창에서 **거부**됐으면(같은 지문의 대상이 markAuthStopped) → 정지.
 *   2. 그 지문이 이 창에서 **통과**했으면(탐침 대상의 성공 신호 clearAuthStop) → 정지 아님(대상마다 평소처럼 — 거부되면 그 대상만 기록).
 *   3. 같은 지문을 다른 대상이 탐침 중이면 → 이번에는 정지(판정이 나면 1 · 2 로 간다).
 *   4. 탐침이 없으면 → **이 대상이 탐침**이다(정지 아님 — 평소의 '기록 없는 대상' 과 똑같이 다룬다. 그 대상을 여러 수집기가 함께 쓰면 평소의 첫 거부처럼 수집기 수만큼 나갈 수 있다).
 *   5. 탐침이 UNREAD_PROBE_TTL_MS 동안 결과 없이(인증 거부도 성공 신호도 없이 — 시한 · 통신 오류 · 수집하지 않는 대상) 지나면 **다른** 대상에 새 탐침을 준다
 *      (닿지 않는 한 대상이 같은 지문 전체를 붙잡지 않게 — 기다리는 대상이 없으면 같은 대상이 이어서 한다. 한 바퀴 돌면 처음부터).
 *   · peekAuthStop 은 **보기만** 한다 — 탐침을 주지 않는다(주인의 판정을 지문으로 따라간다: 탐침 대상 · 통과 = 정지 아님, 그 밖 = 정지).
 *   · 지문을 만들 수 없는 대상(계정 · 비밀번호가 둘 다 빈 값) · 상한을 넘은 지문은 119회차 그대로 정지다.
 *   · 창이 끝나면(파일이 읽힘) 탐침 상태는 버리고 119 · 124회차의 합치기 규칙대로다.
 *
 * UNREAD_PROBE_TTL_MS = 10분의 근거(env 로 굳히지 않는다 — 테스트는 createAuthGuard 의 probeTtlMs 로 주입):
 *   · 장비 시한: 주기 수집의 장비당 시한 기본값은 60~180초다(bmusage 60 · PDU 90 · SAN 120 · 스토리지 180). 그보다 짧으면 첫 탐침이 아직 로그인 중인데 둘째 탐침이 나간다.
 *   · 주기: 주 폴러 기본 30초~5분 — 10분이면 탐침 대상이 적어도 두 주기는 시도할 기회를 갖는다(주기가 더 긴 수집기는 주기마다 한 대상씩 옮겨 간다).
 *   · 계정 잠금: 결과 없는 탐침이 실제로는 실패 로그온으로 세어지는 최악(거부를 인증 실패로 분류하지 못한 수집기)에도 **새 대상**은 10분에 하나다(30분에 3곳).
 *     ⚠ 130회차 정정(실측 — 127회차는 여기에 '30분에 3회' 라고 적었다): 줄어드는 것은 **대상 수**이지 시도 횟수가 아니다. 탐침 대상은 평소의 '기록 없는 대상' 과 같아(규칙 4)
 *       시한 안에서는 그 수집기의 **주기마다** 다시 시도한다 — 30분에 30초 주기 60회 · 1분 주기 30회 · 5분 주기 6회(파일이 읽히는 평소에는 그 수집기가 전 대상에 주기마다 시도한다:
 *       공용 계정 28곳이면 28배). 이 최악은 가드가 아니라 거부를 분류하지 못하는 수집기의 결함이고, 분류하는 수집기에서는 창 전체에서 지문당 1회다.
 *     더 길게 잡으면 닿지 않는 대상 하나가 같은 지문을 그만큼 붙잡는다.
 */
export const UNREAD_PROBE_TTL_MS = 10 * 60_000;
const UNREAD_FPS_MAX = 4_096;      // 한 창에서 따라가는 지문 수 상한(넘으면 그 지문은 119회차 그대로 정지)
const UNREAD_TRIED_MAX = 2_048;    // 한 지문에서 '결과 없이 끝난 탐침 대상' 기억 상한(iDRAC 대역 2,048 IP — 넘으면 한 바퀴 돈 것으로 본다)
const UNREAD_IDS_MAX = 16_384;     // 창 안의 대상 id 기억 상한(해제 · 정지로 답한 대상 · 탐침을 받은 대상 — 124회차 E3: 예전에는 상한이 없었다)

/** 127회차: 만든 가드의 등록부(파일 이름 → 못 읽는 중인가) — 서비스 점검 · 엣지 로그가 한곳에서 본다(가드마다 unreadable() 을 부르는 소비처는 0곳이었다 — 무음). */
const _guards = new Map();
/**
 * 정지 기록 파일을 못 읽는 중인 가드 목록(없으면 빈 배열). 파일 이름은 CONFIG_DIR 아래 기본 이름뿐이다(경로 · 내용 · 대상 id 없음).
 * @returns {Array<{file:string, since:number, code:string, probing:number, passed:number, rejected:number}>}
 */
export function unreadableAuthGuards() {
  const out = [];
  for (const [file, fn] of _guards) { let u = null; try { u = fn(); } catch { u = null; } if (u) out.push({ file, ...u }); }
  return out;
}
/** 엣지 로그 표(edgelog/spec.js service.authStops)용 상태 — 값에 비밀 · 대상 id 없음. */
export function authGuardFilesStatus() {
  const unreadable = unreadableAuthGuards();
  return { ok: unreadable.length === 0, guards: _guards.size, unreadable };
}
/**
 * 서비스 점검(health/services.js)의 한 행 — 가드마다 한 줄이 아니라 '정지 기록 파일을 못 읽는 도구 N개' 하나다(CLAUDE.md '무음 실패 금지').
 * @returns {{status:'ok'|'warn', detail:string, at:number, files?:Array<object>}}
 */
export function authGuardHealthRow(now = Date.now()) {
  const bad = unreadableAuthGuards();
  if (!bad.length) return { status: 'ok', detail: `인증 정지 기록 파일 읽기 정상(도구 ${_guards.size}개)`, at: now };
  const names = bad.slice(0, 6).map((x) => `${x.file}(${x.code})`).join(', ');
  const sum = (k) => bad.reduce((n, x) => n + (x[k] || 0), 0);
  return {
    status: 'warn',
    detail: `정지 기록 파일을 읽지 못하는 도구 ${bad.length}개(${names}${bad.length > 6 ? ` 외 ${bad.length - 6}개` : ''}) — 인증 실패가 확인된 것이 아닙니다. `
      + `그동안 같은 자격증명을 쓰는 대상은 하나로 먼저 로그인을 확인한 뒤 수집합니다(자격 지문 기준 — 확인 중 ${sum('probing')} · 통과 ${sum('passed')} · 거부 ${sum('rejected')}). `
      + '원본은 그대로 두고 30초마다 다시 읽습니다 — 설정 폴더(CONFIG_DIR)에서 그 파일의 권한 · 소유자를 확인하세요.',
    at: Math.min(...bad.map((x) => x.since || now)),
    files: bad,
  };
}

/**
 * 도구 하나의 정지 저장소를 만든다.
 * @param {{file:string, probeTtlMs?:number}} opts file — CONFIG_DIR 아래 파일명(도구마다 달라야 한다. 한 파일에
 *   섞으면 도구 A 의 id 와 도구 B 의 id 가 충돌해 엉뚱한 대상이 멈춘다) · probeTtlMs — 테스트 주입(운영은 기본값)
 */
export function createAuthGuard({ file, probeTtlMs = UNREAD_PROBE_TTL_MS }) {
  if (!file) throw new Error('authGuard: file 이 필요합니다.');
  registerStateFile(file); // v2.613 PERSIST2613-08: 인증 정지 기록 — 폴러가 스스로 쓰는 상태 파일(이름 규약 -stops 와 이중)
  const FILE = () => path.join(config.configDir, file);

  /* 캐시 성격 — 손상되면 `preserveCorrupt` 하지 않고 새로 시작한다(재생성 가능한 상태이고,
     여기서 원본을 보존해 봐야 쓸모없는 파일만 쌓인다. util/activityLog.js 와 같은 취급). */
  let _mem = null;
  /*
   * 119회차(113회차 결정 D2 → 권장안 구현 · 재현 — EIO): **읽기 오류**(EACCES · EIO · EISDIR — 파일은 있는데 못 읽음)를 '없음 · 손상' 과 같은 catch 로 받아 빈 기록으로
   *   시작했다 — ① 정지돼 있던 대상 전부가 '정지 아님' 이 되어 다음 주기에 같은 틀린 자격으로 **자동으로 다시 로그인**했고(대상 하나에 수집기 여럿 · 공용 계정이면 그 수만큼 —
   *   계정 잠금 경로) ② 그 뒤 첫 기록이 온전한 원본을 한 건짜리 파일로 덮었다. 이제 읽기 단계만 가른다(공용 읽기 · 30초 간격 재읽기):
   *     · 원본을 두고 **쓰지 않는다**. 그동안의 기록 · 해제는 메모리(_over · _cleared)에만 두고 읽히면 파일의 기록에 합쳐 한 번 쓴다.
   *     · 그동안 '정지였는지 모르는' 대상은 **정지로 답한다**(authStopFor · peekAuthStop — 주기 수집을 건너뛴다. 사유에 읽기 오류를 밝힌다 — 규칙 1).
   *       이 창 안에서 기록된 대상은 그 기록대로, 해제된 대상(수동 실행 성공 · 자격증명 변경 뒤 재개)은 정지 아님으로 답한다. 수동 실행은 막지 않는다(규칙 3).
   *       ⚠ 127회차: '모르는 대상 = 전부 정지' 는 **자격 지문마다 한 대상을 먼저 시도** 로 바뀌었다(createAuthGuard 위 머리말 — 전부 정지는 시한이 없었다). 나머지는 그대로다.
   *       해제 · 정지로 답한 대상의 기억은 UNREAD_IDS_MAX 까지다(넘친 해제는 읽힌 뒤 파일의 기록에서 지워지지 않는다 — 그 대상은 다음 성공 때 풀린다).
   *     · 없음(ENOENT) · 손상(parse 실패)은 예전과 같다 — 빈 기록으로 시작하고 보존하지 않는다(캐시 성격).
   *   반환 꼴은 그대로다({ since, at, attempts, reason }).
   */
  const _reader = makeJsonFileReader(FILE, { parse: parseJsonObject, preserve: false, tag: 'authGuard' });
  let _unread = null;          // { since, code } — 읽기 오류로 기록을 모르는 중
  let _over = {};              // 그동안 메모리에만 둔 기록(id → rec)
  const _cleared = new Set();  // 그동안 해제된 id(이 창 안에서 '정지 아님' 이 확인된 대상)
  const _rekeys = [];          // 그동안 요청된 신원 모양 이관([id, fromHash, toHash])
  const _purges = [];          // 124회차: 그동안 요청된 일괄 정리 조건(purgeWhere) — 읽히면 파일의 기록에 적용한다(상한 PURGES_MAX)
  const PURGES_MAX = 8;
  // 127회차 탐침 상태(창이 끝나면 버린다): 지문 → { st: 'probing'|'ok'|'rejected', id(탐침 · 거부 대상 — probing 에서 null 이면 빈 자리), at, waiting, tried, vacantAt }
  const _probes = new Map();
  const _probeOf = new Map();  // 대상 id → 그 대상이 탐침을 받은 지문(늦게 온 성공 신호를 그 지문에 잇는다)
  const _denied = new Set();   // 이 창에서 '정지' 로 답한 모르는 대상(clearAuthStop 의 '풀었는가' 판정 — 124회차 A2)
  const K = (id) => String(id);
  const TTL = Math.max(1, Number(probeTtlMs) || UNREAD_PROBE_TTL_MS);
  const resetUnread = () => { _unread = null; _over = {}; _cleared.clear(); _rekeys.length = 0; _purges.length = 0; _probes.clear(); _probeOf.clear(); _denied.clear(); };
  const load = () => {
    if (_mem) return _mem;
    const r = _reader.read();
    if (r.kind === 'read-error') {
      if (!_unread) _unread = { since: Date.now(), code: String(r.error?.code || 'read-error').slice(0, 32) };
      return null;   // 모름 — 캐시하지 않는다
    }
    _mem = r.kind === 'ok' ? r.value : {};
    if (!_mem || typeof _mem !== 'object') _mem = {};
    if (_unread) {
      // 읽혔다 — 못 읽은 동안의 이관 · 해제 · 기록을 파일의 기록에 합친다(같은 자격의 기록이면 처음 시각을 지키고 시도 수를 더한다).
      for (const [id, from, to] of _rekeys) if (_mem[id]?.credHash === from) _mem[id].credHash = to;
      let purged = 0;
      for (const pred of _purges) for (const id of Object.keys(_mem)) { let hit = false; try { hit = !!pred(id); } catch { hit = false; } if (hit) { delete _mem[id]; purged++; } }
      for (const id of _cleared) delete _mem[id];
      for (const [id, rec] of Object.entries(_over)) {
        const old = _mem[id];
        _mem[id] = old && old.credHash === rec.credHash ? { ...rec, since: old.since, attempts: (old.attempts || 0) + (rec.attempts || 0) } : rec;
      }
      const changed = _rekeys.length || _cleared.size || Object.keys(_over).length || purged;
      resetUnread();   // 127회차: 탐침 상태도 버린다 — 읽힌 뒤에는 파일의 기록이 판정한다
      if (changed) persist();
    }
    return _mem;
  };
  const persist = () => {
    if (_unread) return;   // 119회차: 못 읽은 원본 위에 쓰지 않는다
    try { atomicWriteFileSync(FILE(), JSON.stringify(_mem || {}, null, 2), { mode: 0o600 }); }
    catch { /* 정지 상태를 못 써도 수집은 계속돼야 한다 */ }
  };
  /**
   * 못 읽은 동안 '모르는 대상' 에 돌려주는 정지(반환 꼴은 정지 기록과 같다).
   * 124회차(119 반증 — 재현): 이 정지는 **인증 실패가 아니다**. 소비처 다수가 사유(reason) 대신 자기 문장('인증 실패로 … 정지(N회) — 비밀번호를 고치면 자동 재개')을
   *   만들어, 화면 · 메일 이력이 '인증 실패(0회)' 와 '비밀번호를 고치면 재개' 를 말했다(둘 다 사실이 아니다 — 모르는 대상은 자격증명을 고쳐도 정지로 답한다).
   *   그래서 표지 `unread: true` 를 싣는다. **`attempts: 0` 은 이 정지에만 쓴다**(실제 정지 기록은 1 이상) — 표지를 떨구는 옛 view 함수를 지나도 화면이 가릴 수 있다.
   */
  const unreadStop = () => ({
    since: _unread.since, at: _unread.since, attempts: 0, unread: true,
    reason: `정지 기록 파일(${file})을 읽지 못해 주기 수집을 건너뜁니다 — 읽기 오류(${_unread.code})이고 원본은 그대로 있습니다. 정지돼 있던 대상에 자동으로 다시 로그인하지 않으려는 것입니다(30초마다 다시 읽습니다 · 연결 시험이나 수동 수집이 성공하면 그 대상은 풀립니다).`,   // 124회차: '수동 실행은 막지 않습니다' 는 사실이 아니었다 — Veeam 실행 대행 · vCenter 주문형 조회는 정지면 사람이 누른 것도 보내지 않는다(실측)
  });
  /*
   * 127회차: 탐침 규칙의 두 정지(둘 다 인증 실패가 **이 대상에서** 확인된 것이 아니다 — 표지 unread · 시도 0회 그대로).
   *   ⚠ 사유에 다른 대상의 id · 주소 · 거부 문구를 싣지 않는다 — 이 문장은 이 대상을 볼 수 있는 계정이면 누구에게나 나간다(범위 밖 대상이 새지 않게).
   *     거부된 대상은 목록에서 실제 정지(시도 1회 이상)로 보인다.
   */
  const waitingStop = () => ({
    since: _unread.since, at: _unread.since, attempts: 0, unread: true,
    reason: `정지 기록 파일(${file})을 읽지 못해 이 대상의 주기 수집을 잠시 건너뜁니다 — 읽기 오류(${_unread.code})이고 원본은 그대로 있습니다. 같은 자격증명을 쓰는 대상 하나로 먼저 로그인을 확인하고, 통하면 이 대상도 다시 수집합니다(정지돼 있던 대상들에 한꺼번에 다시 로그인하지 않으려는 것입니다 · 30초마다 파일을 다시 읽습니다 · 연결 시험이나 수동 수집이 성공하면 이 대상은 바로 풀립니다).`,
  });
  const rejectedStop = (p) => ({
    since: p.at, at: p.at, attempts: 0, unread: true,
    reason: `정지 기록 파일(${file})을 읽지 못해 확인할 수 없는 동안 같은 자격증명이 다른 대상에서 거부돼, 이 대상의 주기 수집도 건너뜁니다 — 읽기 오류(${_unread.code})이고 원본은 그대로 있습니다. 같은 계정으로 대상 수만큼 다시 로그인하지 않으려는 것입니다(자격증명을 고치면 한 대상으로 다시 확인합니다 · 30초마다 파일을 다시 읽습니다 · 연결 시험이나 수동 수집이 성공하면 이 대상은 풀립니다).`,
  });
  /** 지문 — 계정 · 비밀번호가 둘 다 비면 '같은 자격증명' 을 말할 수 없다(null → 119회차 그대로 정지). */
  const fingerprintOf = (dev) => ((String(dev?.username ?? '') || String(dev?.password ?? '')) ? credHashOf(dev) : null);
  const deny = (id, stop) => { if (_denied.size < UNREAD_IDS_MAX) _denied.add(K(id)); return stop; };
  const pass = (id) => { _denied.delete(K(id)); return null; };
  /** 이 대상을 지문 h 의 탐침 대상으로 세운다. 다른 지문의 탐침을 쥐고 있었으면(자격증명이 바뀜) 그 자리는 비운다. */
  const hold = (p, h, k, now) => {
    const old = _probeOf.get(k);
    if (old && old !== h) { const q = _probes.get(old); if (q?.st === 'probing' && q.id === k) { q.id = null; q.vacantAt = now; } }
    if (_probeOf.has(k) || _probeOf.size < UNREAD_IDS_MAX) _probeOf.set(k, h);
    p.id = k; p.at = now;
  };
  /** 결과 없이 끝난 탐침 대상을 기억한다(다음 탐침은 다른 대상에 — 상한을 넘으면 한 바퀴 돈 것으로 본다). */
  const tried = (p, k) => { if (!p.tried) p.tried = new Set(); if (p.tried.size >= UNREAD_TRIED_MAX) p.tried.clear(); p.tried.add(k); };
  /**
   * 못 읽는 창에서 '모르는 대상' 의 판정(머리말 1~5). grant = false 면 보기만(peekAuthStop) — 탐침을 주지도 옮기지도 않는다.
   * @returns {null | object} null = 정지 아님
   */
  const unreadVerdict = (dev, grant) => {
    const k = K(dev.id);
    const h = fingerprintOf(dev);
    if (!h) return deny(k, unreadStop());
    const now = nowMs();
    let p = _probes.get(h);
    if (p?.st === 'ok') return pass(k);                                   // 2. 통과한 지문
    if (p?.st === 'rejected') return deny(k, rejectedStop(p));            // 1. 거부된 지문
    if (!p) {                                                             // 4. 탐침이 없다
      if (!grant) return deny(k, waitingStop());
      if (_probes.size >= UNREAD_FPS_MAX) return deny(k, unreadStop());
      p = { st: 'probing', id: null, at: now, waiting: false, tried: null, vacantAt: 0 };
      _probes.set(h, p); hold(p, h, k, now);
      return pass(k);
    }
    // 130회차(127 반증 · 125회차 F2 의 형제 — 재현): 벽시계가 뒤로 가면(NTP 보정 · RTC 가 로컬 시각이던 장비의 첫 동기화) `now - p.at` 이 음수라 그 차만큼 '시한 안' 이었다 —
    //   9시간 뒤로 가면 결과 없는 탐침 하나가 같은 지문을 9시간 10분 붙잡았다(정상 10분). 기준 시각이 지금보다 뒤면 지금으로 당긴다
    //   (시한을 지금부터 다시 센다 — 다른 대상으로 더 빨리 넘기지 않는다 · 탐침을 주거나 옮기는 것이 아니라 보기만 하는 조회에서도 같다).
    if (p.at > now) p.at = now;
    if (p.vacantAt > now) p.vacantAt = now;
    const live = now - p.at < TTL;
    if (p.id === k) {                                                     // 탐침 대상 자신
      if (live) return pass(k);
      if (!p.waiting) { if (grant) p.at = now; return pass(k); }          // 5. 기다리는 대상이 없다 — 같은 대상이 이어서
      if (!grant) return deny(k, waitingStop());
      tried(p, k); p.id = null; p.vacantAt = now;                         // 5. 결과 없이 시한이 지났다 — 다른 대상에 넘긴다
    } else if (p.id != null) {                                            // 3. 다른 대상이 탐침 중
      if (live || !grant) { if (grant) p.waiting = true; return deny(k, waitingStop()); }
      tried(p, p.id); p.id = null; p.vacantAt = now;                      // 5.
    }
    if (!grant) return deny(k, waitingStop());                            // 빈 자리 — 보기만 하는 조회는 채우지 않는다
    if (p.tried?.has(k)) {
      if (now - p.vacantAt < TTL) return deny(k, waitingStop());          // 방금 결과 없이 끝난 대상 — 다른 대상이 먼저
      p.tried.clear();                                                    // 시한 동안 아무도 맡지 않았다(한 바퀴) — 처음부터
    }
    p.waiting = true;                                                     // 넘겨받은 탐침 — 앞 대상이 기다린다
    hold(p, h, k, now);
    return pass(k);
  };
  /** 이 창에서 지문 h 가 거부됐다(통과가 확인된 지문은 뒤집지 않는다 — 그 대상만의 사정이다). */
  const noteRejected = (h, id) => {
    const p = _probes.get(h);
    if (p?.st === 'ok' || p?.st === 'rejected') return;
    if (!p && _probes.size >= UNREAD_FPS_MAX) return;
    _probes.set(h, { st: 'rejected', id: K(id), at: nowMs() });
  };

  // v2.591: 한 번의 실행에서 기록이 수백~수천 건 바뀌는 호출자(iDRAC 대역 스캔 — 대역당 최대 2,048 IP)를 위한
  //   **지연 기록**. 건마다 persist 하면 파일 전체를 매번 다시 쓴다(N건 × 파일 크기 — 2,048건이면 수백 MB·
  //   fsync 2,048회). `{ defer: true }` 로 메모리만 바꾸고 실행 끝에 `flush()` 를 한 번 부른다.
  let _dirty = false;
  const save = (defer) => { if (defer) { _dirty = true; return; } _dirty = false; persist(); };
  // 자격이 바뀐 것을 **보고** 푸는 것(authStopFor)은 목록을 거르는 동기 루프에서 대상마다 불린다 — 건마다 파일 전체를 다시 쓰면 2,000대를 한꺼번에 고친 뒤 포탈이 10초 멈춘다(재현).
  //   메모리는 바로 풀고 쓰기는 잠시 뒤 한 번. 서버마다 따로 기다리는 비동기 주기(iDRAC 주 폴러)는 한 루프가 아니라서 짧은 타이머로 묶는다(마이크로태스크로는 2,000대에 1,985번 썼다 — 재현).
  //   그 사이 꺼져도 잃는 것이 없다(다음에도 자격이 다른 기록이라 다시 푼다).
  let _soon = false; const SOON_MS = 200;
  const flushDirty = () => { if (_dirty) { _dirty = false; persist(); } };
  const flushSoon = () => { if (_soon) return; _soon = true; setTimeout(() => { _soon = false; flushDirty(); }, SOON_MS).unref(); };

  // 127회차: 등록부 — 한 번 못 읽은 가드만 다시 본다(읽히지 않은 가드의 파일을 서비스 점검이 열지 않게 · 간격 안에서는 디스크를 보지 않는다).
  _guards.set(file, () => {
    if (!_unread) return null;
    load();
    if (!_unread) return null;
    let probing = 0; let passed = 0; let rejected = 0;
    for (const p of _probes.values()) { if (p.st === 'ok') passed += 1; else if (p.st === 'rejected') rejected += 1; else probing += 1; }
    return { since: _unread.since, code: _unread.code, probing, passed, rejected };
  });

  return {
    /** 정지 기록. 같은 자격증명으로 반복 실패해도 `since` 는 **처음 시각**을 유지한다. 다른 자격의 기록은 dev.isCurrent 가 참일 때만 덮는다(notMine). */
    markAuthStopped(id, dev, reason, { defer = false } = {}) {
      const db = load() || _over;   // 119회차: 못 읽은 동안은 메모리에만
      if (notMine(db[id], dev)) return db[id];
      const credHash = credHashOf(dev); const addrHash = addrHashOf(dev);
      const prev = db[id]?.credHash === credHash && !otherAddr(db[id], dev) ? db[id] : null;
      db[id] = {
        credHash,
        ...(addrHash ? { addrHash } : {}),
        since: prev ? prev.since : Date.now(),
        at: Date.now(),
        attempts: (prev?.attempts || 0) + 1,
        reason: String(reason || '인증 실패').slice(0, 200),
      };
      if (db === _over) {
        const k = K(id);
        _cleared.delete(k); _denied.delete(k);
        // 127회차: 같은 지문의 다른 대상은 이 거부를 따라 멈춘다(지문당 한 번). 이 대상이 그 지문의 탐침 대상이었으면 탐침은 끝났다.
        if (fingerprintOf(dev)) noteRejected(credHash, k);
        if (_probeOf.get(k) === credHash) _probeOf.delete(k);
        return db[id];
      }
      _mem = db; save(defer);
      return db[id];
    },
    /**
     * 성공했거나 사용자가 해제 — 기록 제거.
     * 127회차: **로그인이 통했다는 신호**이기도 하다(못 읽는 창에서 탐침 대상의 성공이 같은 지문을 연다). 성공이 아닌 정리 — 대상 삭제 · 접속처 변경 ·
     *   시도 없이 사람이 누른 해제 · 낡은 기록 정리 — 는 `{ verified: false }` 를 준다(그 대상만 풀고 지문은 열지 않는다 — 탐침은 다음 대상이 이어받는다).
     *   새 호출부는 `test/authGuardProbe127.test.js` 의 분류표에 올린다(성공인가 · 정리인가).
     * dev(선택): 통한 자격 — 다른 자격의 기록은 dev.isCurrent 가 참일 때만 푼다(notMine). 성공으로 푸는 호출부는 넘긴다.
     */
    clearAuthStop(id, { defer = false, verified = true, dev = null } = {}) {
      const db = load();
      if (notMine((db || _over)[id], dev)) return false;
      // 119회차: 읽히면 파일의 기록에서도 지운다. 124회차: '풀렸는가' 는 이 호출 전에 정지로 답하고 있었는가다(그동안의 기록이 있었거나 · 정지로 답한 모르는 대상이었거나) —
      //   예전에는 모르는 대상을 풀고도 false 를 돌려줘 연결 시험이 '정지를 풀었다' 고 말하지 않았다. 127회차: 탐침 대상 · 통과한 지문의 대상은 정지로 답한 적이 없다(false).
      if (!db) {
        const k = K(id);
        const rec = _over[id];
        const had = !!rec || _denied.has(k);
        delete _over[id]; _denied.delete(k);
        if (_cleared.size < UNREAD_IDS_MAX) _cleared.add(k);
        // 이 대상의 거부로 닫혀 있던 지문은 다시 '모름' 으로 — 다음 묻는 대상 하나가 확인한다(이 성공이 어느 자격증명으로 된 것인지 이 호출은 모른다 — 바로 열지 않는다).
        if (rec) { const q = _probes.get(rec.credHash); if (q?.st === 'rejected' && q.id === k) _probes.delete(rec.credHash); }
        const h = _probeOf.get(k);
        if (h) {
          _probeOf.delete(k);
          const p = _probes.get(h);
          if (verified) { if (p && p.st !== 'ok') _probes.set(h, { st: 'ok', id: k, at: nowMs() }); }   // 탐침을 받은 대상의 성공 — 그 지문은 통한다(늦게 와도 · 그사이 다른 대상이 거부됐어도)
          else if (p?.st === 'probing' && p.id === k) { p.id = null; p.vacantAt = nowMs(); }              // 성공이 아닌 정리 — 탐침 자리만 비운다
        }
        return had;
      }
      if (!db[id]) return false;
      delete db[id];
      _mem = db; save(defer);
      return true;
    },
    /** `defer` 로 미룬 변경을 한 번에 쓴다(변경이 없으면 쓰지 않는다). */
    flush() { flushDirty(); },
    /**
     * 주기 수집에서 이 대상을 건너뛸 것인가.
     * @returns {null | {since:number, at:number, attempts:number, reason:string}}
     */
    authStopFor(dev) {
      if (!dev?.id) return null;
      const db = load();
      const rec = (db || _over)[dev.id];
      // 119회차: 못 읽은 동안 모르는 대상은 정지로(해제된 대상은 아님) → 127회차: 지문마다 한 대상을 먼저 시도한다(unreadVerdict — 머리말 1~5).
      if (!rec) return db || _cleared.has(K(dev.id)) ? null : unreadVerdict(dev, true);
      // 자격증명(또는 접속처)이 바뀌었으면 자동 재개(규칙 2) — 기록을 지우고 이번 주기부터 다시 시도한다.
      //   단, 이 자격이 지금 등록부의 자격이 아니면(주기 시작 때 읽은 옛 비밀번호 — 그 사이 고친 새 값이 거부돼 적힌 기록이다) 지우지 않는다(notMine).
      if (rec.credHash !== credHashOf(dev) || otherAddr(rec, dev)) {
        if (notMine(rec, dev)) return db ? null : unreadVerdict(dev, true);
        if (db) { if (this.clearAuthStop(dev.id, { defer: true })) flushSoon(); return null; }
        // 127회차: 못 읽는 창 — 그 기록은 옛 자격증명의 것이다. 새 자격증명은 이 창이 모르는 것이므로 탐침 규칙으로 본다(고친 값이 여러 대상에 한꺼번에 나가지 않게).
        delete _over[dev.id];
        return unreadVerdict(dev, true);
      }
      return { since: rec.since, at: rec.at, attempts: rec.attempts, reason: rec.reason };
    },
    /**
     * v2.847(Bareos S2-1 · E2-4): 신원 문자열의 **모양만** 바뀐 업그레이드에서 옛 모양으로 남긴 기록을 새 모양 해시로 옮긴다(같은 id · 비밀번호는 그대로일 때만).
     * 옮기지 않으면 authStopFor 가 '자격이 바뀜' 으로 보고 지워 같은 틀린 자격으로 한 번 다시 로그인한다(자동 재시도 금지). 옮겼으면 true.
     */
    rekeyAuthStop(fromDev, toDev) {
      if (!fromDev?.id || fromDev.id !== toDev?.id || fromDev.password !== toDev.password) return false;
      const db = load();
      if (!db) { _rekeys.push([fromDev.id, credHashOf(fromDev), credHashOf(toDev)]); return false; }   // 119회차: 읽히면 그때 옮긴다(그동안은 '모름' = 정지)
      const rec = db[fromDev.id];
      if (!rec || rec.credHash !== credHashOf(fromDev)) return false;
      rec.credHash = credHashOf(toDev);
      _mem = db; save(false);
      return true;
    },
    /**
     * **읽기 전용** 조회(v2.590) — 다른 수집기가 '같은 계정이 이미 멈췄나' 를 볼 때 쓴다.
     * ⚠ `authStopFor` 와 달리 기록을 **지우지 않는다**. 호출자가 넘긴 자격증명이 기록과 다르면 null 을
     *   돌려줄 뿐이다 — 호출자 쪽 값이 조금 달라도(예: 앞뒤 공백을 다듬은 사본) 기록의 주인(주 폴러)의
     *   정지를 풀어 버리면 그 폴러가 다음 틱에 다시 로그인한다. 해제는 주인만 한다.
     */
    peekAuthStop(dev) {
      if (!dev?.id) return null;
      const db = load();
      const rec = (db || _over)[dev.id];
      // 119회차: 못 읽은 동안 모르는 대상은 정지로 → 127회차: 주인의 판정을 지문으로 따라간다(보기만 — 탐침을 주지 않는다). 창 안의 기록이 다른 자격증명의 것이어도 같다.
      if (!db && (rec ? rec.credHash !== credHashOf(dev) || otherAddr(rec, dev) : !_cleared.has(K(dev.id)))) return unreadVerdict(dev, false);
      if (!rec || rec.credHash !== credHashOf(dev) || otherAddr(rec, dev)) return null;
      return { since: rec.since, at: rec.at, attempts: rec.attempts, reason: rec.reason };
    },
    /**
     * v2.612 RECENT2612-03: 조건에 맞는 id 를 한 번에 지운다(지운 개수). 읽는 곳이 없는 옛 기록 정리용 —
     *   건마다 clearAuthStop 을 부르면 파일 전체를 건수만큼 다시 쓴다.
     */
    purgeWhere(pred) {
      const db = load() || _over;   // 119회차: 못 읽은 동안은 메모리 기록만
      // 124회차(재현): 호출부(iDRAC 스캔 정리)는 프로세스당 한 번만 부른다 — '다음 호출이 지운다' 는 없었고 파일의 옛 기록이 재시작까지 남았다. 조건을 기억했다가 읽히면 적용한다.
      if (db === _over && typeof pred === 'function' && _purges.length < PURGES_MAX) _purges.push(pred);
      let n = 0;
      for (const id of Object.keys(db)) { if (pred(id)) { delete db[id]; n++; } }
      if (n && db !== _over) { _mem = db; save(false); }
      return n;
    },
    /** 119회차: 정지 기록 파일을 못 읽어(읽기 오류 — 원본 그대로) 모르는 대상을 정지로 답하는 중이면 { since, code }, 아니면 null. */
    unreadable() { load(); return _unread ? { ..._unread } : null; },
    _resetForTest() { _mem = null; _dirty = false; _reader.reset(); resetUnread(); try { fs.rmSync(FILE()); } catch { /* 없음 */ } },
    _fileForTest() { return FILE(); },
  };
}

/** 정지 기록 → 화면·API 용(자격증명 해시 제외). */
export const authStopView = (rec) => (rec ? { since: rec.since, at: rec.at, attempts: rec.attempts, reason: rec.reason, ...(rec.unread === true ? { unread: true } : {}) } : null);
/** 124회차: 이 정지가 '정지 기록 파일을 못 읽어 건너뜀'(인증 실패 아님)인가 — 소비처가 자기 문장을 만들 때 가른다. */
export const isUnreadStop = (rec) => !!rec && (rec.unread === true || rec.attempts === 0);
/**
 * 127회차(124회차 A1 의 남은 소비처): 정지 사유 문구 — 못 읽음 정지(인증 실패가 이 대상에서 확인된 것이 아니다)면 가드가 준 사유를 **그대로**, 실제 인증 정지면 호출부 문장을 쓴다.
 *   소비처가 '인증 실패로 … 정지(N회) — 비밀번호를 고치면 자동 재개' 를 직접 만들면 못 읽음 정지에도 그 말이 나갔다(0회 · 사실이 아닌 조치). 판정은 isUnreadStop 하나 — 복제하지 말 것.
 * @param {null|object} stop  authStopFor · peekAuthStop 의 반환
 * @param {string|((stop:object) => string)} real  실제 인증 정지일 때의 문장(함수면 그때만 부른다)
 */
export const authStopText = (stop, real) => (isUnreadStop(stop) ? String(stop.reason || '') : (typeof real === 'function' ? String(real(stop) ?? '') : String(real ?? '')));

/**
 * **한 실행 안의 회로 차단기**(v2.591 — 감사 F2). 대상마다 멈추는 정지 기록(`createAuthGuard`)만으로는
 * '계정 하나로 수백~수천 대를 도는' 실행의 **첫 실행**을 막지 못한다 — 도메인 계정이 틀리면 그 한 번에
 * 대상 수만큼 실패 로그온이 쌓이고, AD 잠금 임계(보통 5~10회)는 첫 실행에서 넘는다(게스트 조사 기본
 * 100대·최대 2,000대). 그래서 **같은 자격증명(credHash)의 거부가 연속 `threshold` 회**면 그 실행에서 그
 * 자격증명의 남은 대상을 **시작하지 않는다**.
 *
 * ⚠ '연속' 이다 — 한 번이라도 그 자격증명으로 로그인이 통하면(성공) 카운터를 0 으로 되돌린다. 게스트마다
 *   로컬 계정이 따로인 환경에서 몇 대만 비밀번호가 다른 것은 정상 구성이라, 누적으로 세면 멀쩡한 실행을
 *   끊는다.
 * ⚠ 조용히 끊지 않는다 — `tripped()`·`skipped` 를 호출자가 결과·화면에 싣는다(authGuard 규칙 1).
 * ⚠ 동시 실행(풀) 중이면 이미 시작한 대상은 끝까지 간다 — 그래서 호출자는 **첫 성공 전까지는 하나씩**
 *   돌려야 상한이 `threshold` 로 지켜진다(`warmupSequential`).
 * ⚠ **인증과 무관한 실패는 성공이 아니다**(`neutral`) — 게스트 작업은 첫 호출(파일 전송 요청)이 인증을 겸하므로
 *   'VMware Tools 미동작'·시한 초과로 끝난 VM 은 계정이 맞는지 **확인하지 못한 것**이다. `ok` 로 세면 연속 카운터가
 *   리셋돼 차단기가 무력해진다. 대신 워밍업(하나씩)이 그런 VM 들 때문에 실행 시간을 N배로 늘리지 않게,
 *   무관한 실패가 `threshold` 회 쌓이면 워밍업을 끝낸다 — 그 경우의 상한은 `threshold + 동시수 − 1` 이다(정직 기록).
 */
export function createAuthBreaker({ threshold = 3 } = {}) {
  const consecutive = new Map();   // credHash → 연속 거부 수
  const tripped = new Map();       // credHash → { at, fails, user }
  let skipped = 0;
  let confirmed = false;           // 이번 실행에서 로그인이 한 번이라도 통했나(워밍업 해제 신호)
  let neutrals = 0;                // 인증과 무관한 실패 수(워밍업 해제의 두 번째 신호)
  return {
    /** 이 자격증명의 대상을 시작해도 되나. 끊겼으면 건너뛴 수를 센다. */
    allow(dev) {
      if (tripped.has(credHashOf(dev))) { skipped += 1; return false; }
      return true;
    },
    /** 로그인이 통했다(그 뒤 단계가 실패해도 자격증명은 맞다). */
    ok(dev) { consecutive.set(credHashOf(dev), 0); confirmed = true; },
    /** 인증과 무관한 실패 — 계정이 맞는지 모른다. 카운터는 건드리지 않는다(위 머리말). */
    neutral() { neutrals += 1; },
    /** 자격증명 거부. 임계에 닿으면 true(이번 호출로 끊겼다). */
    fail(dev) {
      const h = credHashOf(dev);
      const n = (consecutive.get(h) || 0) + 1;
      consecutive.set(h, n);
      if (n >= threshold && !tripped.has(h)) {
        tripped.set(h, { at: Date.now(), fails: n, user: credFingerprintParts(dev?.username, dev?.password).user });
        return true;
      }
      return false;
    },
    isTripped(dev) { return tripped.has(credHashOf(dev)); },
    /** 첫 성공 전인가 — 호출자는 이때 대상을 하나씩 돌린다(동시 실행 중인 대상이 임계를 넘겨 새지 않게). */
    warmupSequential() { return !confirmed && neutrals < threshold; },
    summary() {
      return { threshold, tripped: [...tripped.values()].map((t) => ({ user: t.user, fails: t.fails, at: t.at })), skipped };
    },
  };
}

/**
 * 워밍업 풀 — 첫 로그인 성공(`breaker.ok`) 전까지는 **하나씩**, 그 뒤로는 `concurrency` 로 돈다.
 * 회로 차단기의 상한(`threshold`)이 동시 실행으로 새지 않게 하는 실행기다. 결과 모양은 `util/pool.js poolRun`
 * 과 같다(첫 rejection 을 올린다 — 호출자 fn 이 항목별로 잡는 것이 이 저장소의 관례다).
 */
export async function runWithBreakerWarmup(items, concurrency, breaker, fn) {
  const list = Array.isArray(items) ? items : [];
  let i = 0;
  while (i < list.length && breaker.warmupSequential()) { await fn(list[i], i); i += 1; }
  if (i >= list.length) return;
  const rest = list.slice(i);
  await poolRun(rest, Math.max(1, concurrency), (it, k) => fn(it, i + k));
}
