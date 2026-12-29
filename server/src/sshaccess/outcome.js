/**
 * sshaccess/outcome.js — 접속 결과를 **본 곳**(폴러 · 연결 시험)이 부르는 하나(v3.24 서버 접속 — 설계 docs/design/server-access §4.4).
 *
 *  · 키로 접속했으면 키 사용 기록(usage.noteKeyUse — v3.9.0 그대로).
 *  · 공통 계정 **비밀번호**로 접속했으면 계정 사용 기록(같은 파일 · 지문 칸 `ACCT:<id>`) — 그리고 로그인 거부면 `accountTrust.judgeRefusal` 이
 *    다른 서버 한 대로 확인해 그 서버만 멈출지 계정을 멈출지(state.setAccountStop — 그 비밀번호 판 동안 그 계정을 쓰는 서버 전부) 정하고 기록한다. 서버마다 한 번씩
 *    틀린 비밀번호를 보내 AD 계정 잠금 횟수를 넘기지 않게다. 비밀번호를 새로 넣으면 판이 바뀌어 풀린다(refs.resolveOsAuth 가 판을 대조한다).
 *    문(accountGate)을 지난 접속은 문이 이미 판정했다 — 사용 기록(noteCredUse)만 남긴다.
 *  · 키볼트 단계 2: **서버 전용 비밀번호**로 접속했으면 사용 기록만(`OWN:<서버 id>`) — 계정 단위 판정은 없다(그 서버의 인증 정지는 폴러의 authGuard 가 한다). 데모 서버 · 엣지가 수집한 결과는 적지 않는다.
 *  · 자격 해석이 막아 **접속하지 않은** 결과(authErrorCode)는 사용이 아니다 — 쌓지 않는다(반증 D3 와 같은 규칙).
 *  · 로그인 거부 판정은 **호출부가 접속 단계에서 본 값**(`rejected` — bm-storage `authFailed` · bm-usage `isSshAuthError` · 연결 시험 kind 'auth-rejected')만 쓴다.
 *    문구로 다시 판정하지 않는다(반증 F3 — 로그인에 성공한 뒤 df 의 'Permission denied' 가 문구 판정에 걸려 법인 전체 수집을 멈췄다).
 * 판정(접속 허락)에는 이 기록을 쓰지 않는다 — 정지 여부 판정은 refs.resolveOsAuth 하나다.
 */
import { noteKeyUse, accountUseFingerprint, ownUseFingerprint } from './usage.js';
import { noteOk, noteSent, noteMiss, judgeRefusal, restingAt, stopAccount, stopOf, sentSoFar, isCurrent, sendsShared, SENT_STOP_TOTAL, SERVER_SENT_HOLD_MS } from './accountTrust.js';
import { accountRefusedAt } from './state.js';

/**
 * 사용 기록만 남긴다(동기) — **탐침 문(accountGate)을 지난 접속**은 이것을 부른다: 거부 · 성공의 뜻은 문이 그 자리에서 이미 정했다. 주기 끝에 다시 판정하면 그 사이 사람이 푼 정지를 되살린다.
 * @param {object} srv  withResolvedAuth 가 해석한 서버(keyFingerprint · credAccountId · credVersion — 비밀 아님) 또는 resolveOsAuth 결과를 덧씌운 서버
 * @param {{ok:boolean, rejected?:boolean, code?:string, feature:string, trigger?:string, by?:string, authStopped?:boolean, notSent?:boolean}} r  rejected — 접속 단계의 로그인 거부(호출부 판정) · notSent — 접속하지 않았다(loginOnce 의 결과): 적지 않는다. 적던 판은 멈춘 계정으로 승인을 누를 때마다 ‘접속 시험’ 횟수가 늘었다(재현)
 * @returns {{recorded:boolean}}
 */
export function noteCredUse(srv, { ok = false, rejected = false, code = '', feature = '', trigger = 'poll', by = '', authStopped = false, notSent = false } = {}) {
  if (!srv || typeof srv !== 'object' || srv.authErrorCode || notSent) return { recorded: false };
  const id = String(srv.id || ''); const own = !srv.keyFingerprint && !srv.credAccountId;
  if (own && (authStopped || !srv.password || !id || id.startsWith('mock-') || String(srv.agent || '').trim())) return { recorded: false };
  const outCode = ok ? 'ok' : authStopped ? 'auth-stopped' : rejected === true ? 'auth-rejected' : (code || 'fail');
  const w = noteKeyUse({ fingerprint: own ? ownUseFingerprint(id, { split: srv.credSplit === true }) : srv.keyFingerprint || accountUseFingerprint(srv.credAccountId), keyName: (own ? '' : srv.keyFingerprint ? srv.keyName : srv.credAccountName) || '',
    server: String(srv.name || srv.host || '').slice(0, 128), corp: String(srv.vcenterId || ''), feature, ok: !!ok, code: outCode, trigger, by });
  return { recorded: own ? !!w.recorded : true };
}
/**
 * 문을 **지나지 않은** 로그인(사람이 누른 연결 시험 · 한 대 먼저 확인 · 설치된 키 읽기 · 진단 스냅샷)의 결과 — 사용 기록 + 판정(accountTrust). 거부면 다른 서버로 확인하는 로그인까지 기다린다(확인할 서버가 없으면 첫 await 전에 정지가 선다).
 * @param {{started?:number, via?:''|'ssh'|'winrm', moved?:boolean, passwordSent?:boolean, loggedIn?:boolean, unsent?:boolean}} r  위에 더해 —
 *   started — 보내기 직전에 받은 번호(accountTrust.loginStart). **반드시 넘긴다**: 번호가 없는 성공은 근거로 세지 않는다(그 사이의 거부보다 먼저 나갔을 수 있다).
 *   via — 붙은 통로(그 서버로 확인하러 갈 때 같은 통로로 간다).
 *   passwordSent — 비밀번호를 보냈는데 답을 받지 못했다. **넘겨야 한다**: 거부였을 수 있다 — 문을 지난 접속과 같은 셈에 들고 그 서버의 수집은 30분 쉰다(그 서버로는 확인하러 가지 않는다 · 성공 없이 쌓이면 확인하지 않고 멈춘다 — accountTrust.SENT_STOP_TOTAL).
 *   unsent — 거부인데 비밀번호는 보내지 않았다(loginMark.pwUnsentLogin). **넘겨야 한다**: 그 비밀번호의 거부가 아니다 — 그 서버만 멈춘다(넘기지 않으면 다른 서버로 확인하러 가거나 계정이 멈춘다).
 *   loggedIn — 실패했지만 로그인은 통했다(명령 채널 · WinRM 셸만 거절). 비밀번호는 맞다 — 그 서버의 거부 기록을 지우고 통한 것으로 센다(문을 지난 접속과 같게). 계정 정지를 푸는 것은 부르는 곳이 ok 일 때만 한다.
 *   moved — 그 서버가 접속하는 사이 이 계정에서 떨어져 나갔다(refs.leftAccount). 등록부의 자격으로 붙은 곳(연결 시험 · 설치된 키 읽기 · 스냅샷)이 넘긴다 — 계정을 멈추지 않는다.
 *     아직 쓰지 않는 계정을 먼저 확인하는 곳(‘한 대 먼저 확인’ — service.probeOne)은 계정에서 떨어졌는지로 묻지 않고, 접속하는 사이 이 서버만의 **다른** 비밀번호가 생겼을 때만 넘긴다.
 * @returns {Promise<{recorded:boolean, counted?:boolean, latest?:boolean, accountStopped?:boolean, alreadyStopped?:boolean, refusedHere?:boolean, by?:string, unsure?:boolean, old?:boolean, held?:boolean, resting?:boolean, sentN?:number}>}
 *   counted · latest — 성공의 뜻(accountTrust.noteOk — 정지를 풀 근거는 latest 뿐) · accountStopped = 계정이 멈췄다(alreadyStopped — 이 로그인을 보내기 전부터 멈춰 있었다) · refusedHere = 그 서버만 멈췄다(by = 같은 비밀번호로 로그인된 다른 서버) · unsure = 비밀번호를 보낸 뒤 답을 받지 못했다(held · resting · sentN 은 unsureNow) · old = 지난 일이라 기록하지 않았다(그 사이 새 비밀번호를 저장했거나 그 서버가 다시 통했다)
 */
export async function noteCredOutcome(srv, { ok = false, rejected = false, authStopped = false, moved = false, started = 0, via = 'ssh', passwordSent = false, loggedIn = false, unsent = false, ...rest } = {}) {
  const rej = !ok && !authStopped && rejected === true;
  const w = noteCredUse(srv, { ...rest, ok, authStopped, rejected: rej });
  // 비밀번호 판(credVersion)이 있을 때만 — 키로 접속한 계정 · 판을 모르는 결과로는 계정을 멈추지 않는다.
  if (!w.recorded || srv.keyFingerprint || srv.credVersion == null) return w;
  const v = String(srv.credVersion);
  if (ok || (loggedIn && !rej && !authStopped)) { const { counted, latest } = noteOk(srv, srv.credAccountId, v, started, via); return { ...w, counted, latest }; }
  if (moved || authStopped) return w;
  if (!rej) {
    if (!passwordSent) { noteMiss(srv, srv.credAccountId, v, via); return w; }
    // 성공 없이 쌓인 수의 끝은 문을 지난 접속과 같다(accountGate.bumpSent) — 여기서만 멈추지 않으면 사람이 세 번 눌러 본 뒤 다음 수집이 네 번째를 보낸다
    const stood = stoodAt(srv.credAccountId, v);
    if (noteSent(srv, srv.credAccountId, v, started) >= SENT_STOP_TOTAL) stopAccount(srv.credAccountId, v, { server: String(srv.name || srv.host || '').slice(0, 128), feature: rest.feature || '', cause: 'timeout', accountName: String(srv.credAccountName || '') });
    return { ...w, ...unsureNow(srv, stood) };
  }
  const stood = stoodAt(srv.credAccountId, v); const x = await judgeRefusal(srv, srv.credAccountId, v, { started, via, feature: rest.feature || '', unsent });
  return { ...w, ...(x.verdict === 'here' ? { refusedHere: true, by: x.by || '' } : x.verdict === 'stop' ? { accountStopped: true, ...(stood ? { alreadyStopped: true } : {}) } : { old: true }) };
}
/** 결과를 기록하기 전에 이미 멈춰 있는가 — 이번 일로 멈췄다고 말하지 않으려고 본다. 상태 파일을 못 읽는 것은 멈춘 것으로 치지 않는다(그때는 이번에 메모리 정지를 건다). */
export const stoodAt = (id, v) => { const st = stopOf(id, String(v)); return !!st && !st.unreadable; };
/**
 * 비밀번호를 보낸 뒤 답을 받지 못한 로그인을 **센 다음**의 형편 — 말을 만드는 곳이 둘(사람이 누른 로그인 · 진단 스냅샷)이라 여기서만 읽는다.
 * @param {boolean} stood  기록하기 전에 이미 계정이 멈춰 있었다(stoodAt)
 * @returns {{unsure:true, old?:true, accountStopped?:true, alreadyStopped?:true, held?:true, resting?:true, sentN?:number}}
 *   old — 그 사이 새 비밀번호가 저장됐다: 옛 비밀번호의 셈 · 쉼 · 거부를 지금 일처럼 말하지 않는다 ·
 *   accountStopped — 이번으로 성공 없이 셋이 차 계정이 멈췄다 · held — 그 서버는 앞서 거부해 멈춰 있다(기다려도 풀리지 않는다) · resting — 그 서버의 수집이 잠시 쉰다 · sentN — 성공 없이 이어진 수(다음에 무슨 일이 생기는지 말한다)
 */
export function unsureNow(srv, stood = false) {
  const id = srv?.credAccountId; const v = String(srv?.credVersion);
  if (!id || srv.keyFingerprint || srv.credVersion == null) return { unsure: true };
  if (!isCurrent(id, v)) return { unsure: true, old: true };
  const st = stopOf(id, v); if (st) return { unsure: true, ...(st.unreadable ? {} : stood ? { alreadyStopped: true } : { accountStopped: true }) };
  const n = sentSoFar(id, v);
  return { unsure: true, ...(accountRefusedAt(id, v, srv)?.at > 0 ? { held: true } : restingAt(srv) ? { resting: true } : {}), ...(n ? { sentN: n } : {}) };
}
/** 답을 받지 못한 로그인이 더 이어지면 무슨 일이 생기는가 — 하나 더로 멈추는 자리(그때는 어느 서버의 거부도 확인 없이 멈춘다 — accountTrust.spent)를 따로 말한다. held — 앞서 거부해 멈춘 서버는 또 거부해도 계정을 멈추지 않는다. 세지 않은 것(더 늦은 성공이 있다)이면 빈 글자. */
const nextText = (sentN, held) => (!(sentN > 0) ? '' : sentN + 1 >= SENT_STOP_TOTAL
  ? ` 한 번 더 답이 없거나${held ? '' : ', 이 서버든'} 다른 서버${held ? '가' : '든'} 거부하면 이 공통 계정을 쓰는 서버를 모두 멈춥니다(그 사이 다른 서버에 로그인되면 처음부터 다시 셉니다).`
  : ` 이런 로그인이 성공 없이 ${SENT_STOP_TOTAL}번 이어지면 이 공통 계정을 쓰는 서버를 모두 멈춥니다(지금 ${sentN}번).`);
/**
 * 거부를 어떻게 처리했는지 — 사람이 누른 로그인의 실패 글 뒤에 붙인다(noteCredOutcome 의 결과). 해당이 없으면 빈 글자.
 * @param {{names?:boolean, uses?:boolean, off?:boolean, winrm?:boolean, keep?:boolean, said?:boolean}} o
 *   names — 확인한 서버의 이름을 싣는다. **전 법인을 보는 사람(설정 소유자)에게만**: 그 서버는 같은 계정을 쓰는 다른 법인의 것일 수 있다(H-R2-1).
 *   uses — 그 서버가 지금 이 계정으로 수집하는가. 저장하기 전에 확인해 본 서버면 false — 멈춘 것이 없는데 멈췄다고 말하지 않는다(R3r-2).
 *   winrm — 그 비밀번호는 WinRM 으로만 나간다(SSH 는 키로 붙는다) — 멈춘 것은 WinRM 접속뿐이라고 말한다(반증 y2-2).
 *   off — 그 서버는 수집을 꺼 두었다(uses 는 false) — 거부 기록은 남아 다시 켜도 막히므로 그것을 말한다.
 *   keep — 보관할 글이다: 시점이 지나면 틀리는 것(쉬는 시간 · 지금 몇 번째 · 이미 멈춰 있다 · 다시 눌러 보라)은 **빼기만** 한다. 다르게 말하지 않는다 — 화면은 보관 글이 응답의 앞부분일 때만 하나로 그린다(BmSnapshotTab).
 *   said — 앞의 글이 이미 거부됐다고 말했다.
 */
export function outcomeText(n, { names = false, uses = true, off = false, winrm = false, keep = false, said = false } = {}) {
  const me = winrm ? '이 서버의 WinRM 접속' : '이 서버';
  if (n?.refusedHere) {
    const why = n.by ? `같은 비밀번호로 ${names ? `‘${n.by}’ 에는` : '다른 서버에는'} 로그인되므로 ` : '';
    return uses ? (why ? ` ${why}${me}만 멈췄습니다 — 계정은 멈추지 않았습니다.` : ` ${me}만 멈춰 있습니다 — 계정은 멈추지 않았습니다.`) : `${said ? '' : ' 이 서버가 이 계정을 거부했습니다.'} ${why}계정은 멈추지 않았습니다.${off ? ` 수집을 꺼 둔 서버입니다 — 다시 켜도 이 서버에 로그인이 통할 때까지 ${winrm ? 'WinRM 으로는 ' : ''}접속하지 않습니다.` : ''}`;
  }
  const all = n?.alreadyStopped ? (keep ? '' : ' 이 공통 계정은 이미 멈춰 있습니다 — 정지는 그대로입니다.') : n?.accountStopped ? ' 이 공통 계정을 쓰는 서버를 모두 멈췄습니다(계정 잠금 방지).' : '';
  if (n?.unsure) {
    if (n.old) return ` 옛 비밀번호로 보낸 로그인입니다 — 그 사이 새 비밀번호가 저장됐습니다.${keep ? '' : ' 다시 눌러 보세요.'}`;
    const here = !uses || keep ? '' : n.held ? ` ${me}${winrm ? '은' : '는'} 앞서 이 계정을 거부해 멈춰 있습니다 — 다시 눌러 통하거나 ‘거부한 서버 다시 시도’ 를 누를 때까지 그대로입니다.`
      : n.resting ? ` ${winrm ? me : '이 서버의 수집'}은 최대 ${SERVER_SENT_HOLD_MS / 60_000}분 쉽니다 — 다시 눌러 통하면 바로 풀립니다.` : '';
    // 다시 누르라고 권하면서 그 끝을 숨기지 않는다: 이 말대로 거듭 누르면 계정이 멈춘다(반증 p1-1)
    return ` 비밀번호를 보낸 뒤 답을 받지 못했습니다(거부였을 수 있음).${here}${all || (keep ? '' : nextText(n.sentN, n.held))}`;
  }
  if (n?.old) return ` 지난 일이라 기록하지 않았습니다 — 이 로그인을 보낸 뒤 새 비밀번호가 저장됐거나 이 서버에 다시 로그인됐습니다.${keep ? '' : ' 다시 눌러 보세요.'}`;
  return all;
}
/** 등록된 서버로 눌러 본 로그인의 글 옵션 — 그 서버가 지금 이 계정으로 수집하는가 · 꺼 두었지만 켜면 이 계정의 비밀번호로 붙는가(그때 막힌다). 아직 쓰지 않는 계정을 먼저 확인하는 곳은 uses 를 스스로 정한다. */
export const hereOf = (srv, id) => { const on = srv && { ...srv, enabled: true }; const any = sendsShared(on, id);
  return { uses: sendsShared(srv, id), off: srv?.enabled === false && any, winrm: any && !sendsShared(on, id, [false]) }; };
