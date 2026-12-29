/**
 * RMA 실행기(엣지) — buildCommand() 결과를 실행한다. 셸 없이 spawn(argv) 가 기본이고,
 * 자유 명령(shell)만 /bin/sh -c 를 쓴다(엣지 opt-in 시에만 여기까지 온다).
 *
 * 안전장치:
 *  - 타임아웃: SIGTERM → 3초 뒤 SIGKILL. 프로세스 그룹(detached) 으로 띄워 자식까지 정리.
 *  - 출력 상한(maxOutput 바이트): 넘치면 잘라내고 truncated 표시 + 프로세스 종료(무한 출력 방어).
 *  - maxLines: 긴 목록형 출력(ps/top)은 앞 N줄만.
 *  - stdin 은 닫는다(입력 대기로 매달리지 않게).
 *  - 환경: PATH 최소 + LANG=C(출력 파싱·표시 안정).
 */
import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import net from 'node:net';
import dgram from 'node:dgram';
import os from 'node:os';
import { pwUnsentWhy } from '../sshaccess/loginMark.js';   // 무의존 모듈(포탈 설정을 읽지 않는다)

export const DEFAULT_MAX_OUTPUT = envPositive(process.env.RMA_MAX_OUTPUT, 256 * 1024);

const SAFE_ENV = { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', LANG: 'C', LC_ALL: 'C', HOME: process.env.HOME || '/tmp' };

function clipLines(s, maxLines) {
  if (!maxLines) return { text: s, clipped: false };
  const lines = s.split('\n');
  if (lines.length <= maxLines) return { text: s, clipped: false };
  return { text: lines.slice(0, maxLines).join('\n') + '\n', clipped: true };
}

/** TCP 포트 접속 확인(네이티브 — nc 유무에 의존하지 않음). */
export function tcpPortCheck(host, port, timeoutMs = 5_000) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const sock = net.connect({ host, port: Number(port) });
    const done = (ok, reason) => { try { sock.destroy(); } catch { /* */ } resolve({ ok, exitCode: ok ? 0 : 1, stdout: ok ? `open ${host}:${port} (${Date.now() - t0}ms)\n` : '', stderr: ok ? '' : `${reason}\n`, durationMs: Date.now() - t0, timedOut: false, truncated: false }); };
    sock.setTimeout(Math.max(500, timeoutMs));
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false, `timeout after ${timeoutMs}ms`));
    sock.once('error', (e) => done(false, e?.code || e?.message || 'error'));
  });
}

/**
 * 실행. spec = buildCommand() 의 ok 결과. 반환:
 * { ok, exitCode, signal, stdout, stderr, durationMs, timedOut, truncated, clipped }
 * ok = 정상 종료(exit 0) 이고 타임아웃/출력초과 없음.
 */
/** TCP 전송 — 연결 후 문자열을 보내고 응답 앞부분(최대 4KB, 2초)을 회신. */
export function tcpSend(host, port, data = '', timeoutMs = 10_000) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const sock = net.connect({ host, port: Number(port) });
    let out = ''; let done = false;
    const dec = new StringDecoder('utf8');   // 157회차(재현): TCP 조각 경계에 걸린 여러 바이트 글자(한글 응답)가 조각마다 toString() 에서 깨졌다 — runCommand 와 같이 잇는다
    const fin = (ok, reason) => { if (done) return; done = true; try { sock.destroy(); } catch { /* */ } resolve({ ok, exitCode: ok ? 0 : 1, stdout: out, stderr: ok ? '' : `${reason}\n`, durationMs: Date.now() - t0, timedOut: false, truncated: false }); };
    sock.setTimeout(Math.max(500, timeoutMs));
    sock.once('connect', () => { if (data) sock.write(data.replace(/\\n/g, '\n').replace(/\\r/g, '\r')); setTimeout(() => fin(true), 2000).unref?.(); });
    sock.on('data', (b) => { out += dec.write(b); if (out.length > 4096) { out = out.slice(0, 4096); fin(true); } });
    sock.once('end', () => fin(true));
    sock.once('timeout', () => fin(!!out, 'timeout')); sock.once('error', (e) => fin(false, e?.code || e?.message));
  });
}
/** UDP 전송(응답 기대 없음 — 송신 성공만 보고). */
export function udpSend(host, port, data) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    const buf = Buffer.from(String(data), 'utf8');
    s.send(buf, Number(port), host, (err) => { try { s.close(); } catch { /* */ } resolve(err ? { ok: false, exitCode: 1, stdout: '', stderr: `${err.code || err.message}\n`, durationMs: Date.now() - t0 } : { ok: true, exitCode: 0, stdout: `sent ${buf.length} bytes to ${host}:${port}\n`, stderr: '', durationMs: Date.now() - t0 }); });
  });
}
/** Syslog(RFC 3164, facility user=1) — UDP 로 전송. */
export function syslogSend(host, port, message, severity = 6) {
  const pri = 1 * 8 + Math.max(0, Math.min(7, Number(severity) || 0));
  const ts = new Date().toString().slice(4, 24); // 'Sep  7 12:34:56' 형식 근사
  return udpSend(host, port, `<${pri}>${ts} ${os.hostname()} vmware-portal-rma: ${String(message).slice(0, 900)}`);
}

/**
 * SSH 원격 실행(v2.419) — creds = { username, password? | privateKey?, passphrase? } 는 호출자(agent.js)가
 * 브로커/1회 입력에서 받아 **메모리로만** 넘긴다. 결과에 creds 를 절대 싣지 않는다.
 * onLogin(선택) = 로그인이 통한 순간 한 번 부른다(명령을 보내기 전 — 그 뒤에 명령이 실패해도 로그인은 통한 것이다).
 * beforePassword(선택) = 비밀번호를 보내기 직전에 부른다 — false 를 돌려주면 보내지 않고 끊는다(결과에 `held: true`). 개인키 계정에서는 부르지 않는다.
 * verdictMs(선택) = 시한(timeoutMs)이 이보다 짧으면, **비밀번호를 보낸 로그인만** 판정이 올 때까지 여기까지 더 기다린다 — sshd 는 거부를 몇 초 늦춰 답한다. 아직 보내지 않았거나(답이 없는 서버)
 *   이미 통했으면(명령이 도는 중) 시한에서 세션을 끊고, 시한 뒤에 통한 로그인에는 명령을 보내지 않는다. 주지 않으면 예전 그대로다.
 */
export async function sshExec({ host, port = 22, command, timeoutMs = 60_000 }, creds, { maxOutput = DEFAULT_MAX_OUTPUT, onLogin = null, beforePassword = null, verdictMs = 0 } = {}) {
  const t0 = Date.now();
  const { withSsh, withDeadline } = await import('../proxy/sshExec.js');
  if (!creds || !creds.username) return { ok: false, exitCode: null, stdout: '', stderr: '계정 정보 없음\n', durationMs: 0, reason: 'SSH 계정 정보가 없습니다.' };
  const more = verdictMs > timeoutMs; const cut = new AbortController(); let sent = false, held = false, passed = false, over = false;
  const timer = more ? setTimeout(() => { over = true; if (passed || !sent) cut.abort(); }, timeoutMs) : null;
  try {
    const r = await withDeadline(more ? verdictMs : timeoutMs, (signal) => withSsh(
      { host, port: Number(port) || 22, username: creds.username, password: creds.password || '', privateKey: creds.privateKey || undefined, passphrase: creds.passphrase || undefined, signal: AbortSignal.any([signal, cut.signal]), onPasswordSent: () => { held = beforePassword?.() === false; if (held) cut.abort(); else sent = true; }, singlePasswordAttempt: true },   // 거부 한 번 = 틀린 로그인 한 번(v3.141 — ssh2 는 password 거부 뒤 keyboard-interactive 로 같은 값을 한 번 더 보낸다)
      async (sh) => {
        passed = true; try { onLogin?.(); } catch { /* 알림 실패는 실행을 바꾸지 않는다 */ }
        if (over) throw new Error('로그인이 시한을 넘겼다');
        const x = await sh.exec(command, more ? verdictMs : Math.max(1000, timeoutMs - 5000)); return { x };
      },
    ), 'SSH 실행 타임아웃');
    const out = String(r.x.stdout || '').slice(0, maxOutput), err = String(r.x.stderr || '').slice(0, 64 * 1024);
    const code = r.x.code;
    return { ok: code === 0, exitCode: code, signal: null, stdout: out, stderr: err, durationMs: Date.now() - t0, timedOut: false, truncated: String(r.x.stdout || '').length > maxOutput, ...(code !== 0 ? { reason: `원격 종료 코드 ${code}` } : {}) };
  } catch (e) {
    const refused = !passed && /All configured authentication methods failed/i.test(e.message);   // 통한 뒤의 오류 문구에는 명령이 실린다 — 그 글자로 거부를 말하지 않는다
    // v3.141: 비밀번호를 보내지 않은 채 끝났다 — 비밀번호 로그인을 받지 않는 서버면 거부가 아니다: 예약 점검을 멈추지 않는다(loginMark). 첫 물음에 답하지 않고 끊었으면 서버는 실패로 센다 — 거부로 말해 멈춘다
    const how = { denied: refused, privateKey: creds.privateKey, sent }; const unanswered = !passed && !sent && e?.sshSecondFactor === true;
    const msg = pwUnsentWhy(e, how) || (unanswered ? `SSH 인증 실패 — ${e.message}` : refused ? 'SSH 인증 실패(계정/비밀번호/키 확인)' : over ? `SSH 실행 타임아웃(${Math.round(timeoutMs / 1000)}초)` : e.message);
    const timedOut = /타임아웃|취소/.test(msg);
    return { ok: false, exitCode: null, signal: null, stdout: '', stderr: `${msg}\n`, durationMs: Date.now() - t0, timedOut, truncated: false, reason: msg, ...(held ? { held } : {}) };
  } finally { clearTimeout(timer); }
}

export function runCommand(spec, { maxOutput = DEFAULT_MAX_OUTPUT, onLogin = null } = {}) {
  if (spec.native === 'ssh-exec') return sshExec({ host: spec.args.host, port: spec.args.port, command: spec.args.command, timeoutMs: spec.timeoutMs }, spec.creds, { maxOutput, onLogin });
  if (spec.native === 'tcp-port') return tcpPortCheck(spec.args.host, spec.args.port, Math.min(spec.timeoutMs, 30_000));
  if (spec.native === 'tcp-send') return tcpSend(spec.args.host, spec.args.port, spec.args.data || '', Math.min(spec.timeoutMs, 30_000));
  if (spec.native === 'udp-send') return udpSend(spec.args.host, spec.args.port, spec.args.data);
  if (spec.native === 'syslog') return syslogSend(spec.args.host, spec.args.port, spec.args.message, spec.args.severity);
  if (spec.native === 'rma-restart') {
    // systemd Restart=always 가 재기동한다. 결과를 먼저 회신할 수 있게 지연 종료(agent.js 가 postResult 후 exit 하도록 플래그만).
    return Promise.resolve({ ok: true, exitCode: 0, stdout: 'RMA 프로세스를 3초 뒤 종료합니다(systemd 가 재기동)\n', stderr: '', durationMs: 0, restartSelf: true });
  }
  const t0 = Date.now();
  const timeoutMs = Math.max(1000, Number(spec.timeoutMs) || 30_000);
  // v2.767(점검 R2-B2-01): 프리셋 전용 상한(du-top — commands.js 가 프리셋에서 만든 값)이 공용 상한보다 크면 그것을 쓴다(작게는 줄이지 않는다).
  const presetMax = Number(spec.maxOutput);
  if (Number.isFinite(presetMax) && presetMax > maxOutput) maxOutput = presetMax;
  return new Promise((resolve) => {
    let child;
    try {
      child = spec.shell
        ? spawn('/bin/sh', ['-c', spec.shell], { env: SAFE_ENV, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
        : spawn(spec.argv[0], spec.argv.slice(1), { env: SAFE_ENV, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    } catch (e) {
      return resolve({ ok: false, exitCode: null, signal: null, stdout: '', stderr: `spawn 실패: ${e.message}\n`, durationMs: Date.now() - t0, timedOut: false, truncated: false, reason: e.message });
    }
    let out = '', err = '', bytes = 0, truncated = false, timedOut = false, finished = false;
    // 152회차(재현): 청크마다 toString() 하면 여러 바이트 글자(한글 폴더 이름 · 로그 글)가 파이프 청크 경계에 걸릴 때 깨진다(U+FFFD) —
    //   du-top 2만 줄(1.2MB)에서 9줄의 폴더 이름이 깨져 폴더 사용량이 없는 이름을 기록했다(경계는 주기마다 달라진다). StringDecoder 로 잇는다.
    const decOut = new StringDecoder('utf8'); const decErr = new StringDecoder('utf8');
    const killGroup = (sig) => { try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* */ } } };
    const onData = (which) => (buf) => {
      bytes += buf.length;
      if (bytes > maxOutput) {
        if (!truncated) { truncated = true; const room = Math.max(0, maxOutput - (bytes - buf.length)); if (which === 'out') out += decOut.write(buf.subarray(0, room)); else err += decErr.write(buf.subarray(0, room)); killGroup('SIGTERM'); }
        return;
      }
      if (which === 'out') out += decOut.write(buf); else err += decErr.write(buf);
    };
    child.stdout.on('data', onData('out'));
    child.stderr.on('data', onData('err'));
    const timer = setTimeout(() => { timedOut = true; killGroup('SIGTERM'); setTimeout(() => killGroup('SIGKILL'), 3000).unref?.(); }, timeoutMs);
    const finish = (code, signal, spawnErr) => {
      if (finished) return; finished = true;
      clearTimeout(timer);
      if (!truncated) { out += decOut.end(); err += decErr.end(); }   // 상한에서 자른 출력에는 끊긴 글자 조각을 붙이지 않는다
      const { text, clipped } = clipLines(out, spec.maxLines);
      const ok = !spawnErr && !timedOut && !truncated && code === 0;
      const reason = spawnErr ? `실행 실패: ${spawnErr.code === 'ENOENT' ? `'${spec.argv?.[0]}' 명령이 이 엣지에 없습니다` : spawnErr.message}`
        : timedOut ? `제한 시간(${Math.round(timeoutMs / 1000)}초) 초과로 중단` : truncated ? `출력이 ${Math.round(maxOutput / 1024)}KB 를 넘어 중단` : code !== 0 ? `종료 코드 ${code}${signal ? ` (${signal})` : ''}` : '';
      resolve({ ok, exitCode: code, signal: signal || null, stdout: text, stderr: err, durationMs: Date.now() - t0, timedOut, truncated, clipped, ...(reason ? { reason } : {}) });
    };
    child.once('error', (e) => finish(null, null, e));
    child.once('close', (code, signal) => finish(code, signal));
  });
}
