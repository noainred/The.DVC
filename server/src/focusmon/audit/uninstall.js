/**
 * focusmon/audit/uninstall.js — 디스크 점검 프로그램 **자동 제거**(v3.83.0 묶음 C ⑨ — 사용자 "모두 넣어서 구현해줘" · 11-20 남은 일 '디스크 점검 제거 단추' ·
 * 고른 것 '기존 화면 틀로 바로 구현'). 중앙과 엣지가 같은 파일을 쓴다 — 그 서버를 맡은 노드가 설치와 같은 계정(‘설치’ 를 직접 켠 키)으로 한다.
 *
 * 한 서버 제거(서버당 시한 `UNINSTALL_TIMEOUT_MS` — 세션을 실제로 끊는다):
 *  ① 설치 계정(installCred — 설치와 같은 기능 · 같은 판정) ② 그 키로 접속 ③ 권한 확인(설치와 같은 `PRIV_COMMAND` — 비밀번호 없는 sudo 가 아니면 끝: 아무것도 올리지 않는다)
 *  ④ 제거 파일(bundle.uninstallScript — 디렉터리 · 판본 sha 는 파일 안에 고정 · **인자 없음**)을 0600 · 난수 이름으로 올려 root 로 한 번(같은 명령 끝에서 그 파일을 지운다)
 *  ⑤ 수집 계정 · 집중 모니터링 키로 준비 확인(그 디렉터리 하나) — 'notinstalled' 면 다 지운 것.
 *  · 지우는 것은 **포탈이 놓은 그대로인 것만**: 판본(sha256)이 같은 두 파일 · 포탈이 쓴 꼴의 sudoers. 손댄 것은 두고 알린다('partial').
 *  · 출력은 `##DU` 표지 줄만 읽고, 경로는 그 작업의 세 경로와 같을 때만 역할 이름(sudoers · wrapper · program)으로 바꿔 싣는다 — 원격 글은 결과 · 감사 · 화면에 싣지 않는다.
 *  · 인증 거부는 자동으로 다시 시도하지 않는다(같은 키 연속 거부 기억은 설치 · 준비와 같이 쓴다).
 */
import crypto from 'node:crypto';
import { withSsh, isSshAuthError, isSshHostKeyError } from '../../proxy/sshExec.js';
import { READY_TIMEOUT_MS } from '../collector.js';
import { uninstallScript, programSha, dirIssue, pathsFor, SUDOERS_PATH, UNINSTALL_FAILS } from './bundle.js';
import { installCredFor } from './installCred.js';
import { auditOnce } from './runner.js';
import { PRIV_COMMAND, within, keyStopped, noteAuth, INSTALL_PRIV_MS, INSTALL_UPLOAD_MS, INSTALL_CLEANUP_MS, INSTALL_MARGIN_MS } from './install.js';
import { isDemoTarget } from '../mock.js';
import { demoAuditOutput } from './mock.js';

/** 시한 산수(시험 고정): 접속 + 권한 확인 + 파일 올림 + 제거 exec + 정리 exec + 여유 ≤ 서버당 시한 · 원격 시한 + KILL 유예 < 제거 exec 시한. */
export const UNINSTALL_EXEC_MS = 60_000;
export const UNINSTALL_TIMEOUT_MS = 140_000;
/** 결과 까닭(웹 `UNINSTALL_CODE_TEXT` 와 같다 · 시험 대조). 'partial' = 손댄 것이 있어 일부만 지움 · 'check' = 지웠지만 확인 못 함. */
export const UNINSTALL_CODES = Object.freeze(['ok', 'partial', 'check', 'cred', 'bad-dir', 'version', 'key-stopped', 'auth', 'hostkey', 'unreachable', 'timeout',
  'sudo-password', 'sudo-tty', 'upload', 'script', 'script-other', 'not-mine', 'lost', 'busy', 'queue-full']);
/** 남긴 까닭(표지 그대로 — 웹 `UNINSTALL_KEEP_TEXT`). */
export const UNINSTALL_KEEPS = Object.freeze(['changed', 'link', 'notfile', 'rmfail']);
export const UNINSTALL_ROLES = Object.freeze(['sudoers', 'wrapper', 'program']);
/** 지정 디렉터리를 둔 까닭(묶음 C 반증 uninstall-2 — 설치가 만들지 않은 폴더 · 다른 것이 든 폴더 · 링크). */
export const UNINSTALL_KEEPDIR = Object.freeze(['nomark', 'notempty', 'link']);
export const UNINSTALL_FILE_RE = /^\.dvc-da-uninstall\.[0-9a-f]{16}\.sh$/;
/** 제거 실행 — 값은 이 노드의 난수 파일 이름(UNINSTALL_FILE_RE)뿐(인자 없음). 같은 명령 끝에서 올린 파일을 지운다. */
export function uninstallCommand({ sudo, file }) {
  if (!UNINSTALL_FILE_RE.test(file)) throw new Error('제거 파일 이름이 규칙에 맞지 않습니다');
  return `${sudo ? 'sudo -n ' : ''}/bin/sh "$HOME/${file}"; echo "##DU rc $?"; rm -f "$HOME/${file}"`;
}
export function uninstallCleanupCommand(file) {
  if (!UNINSTALL_FILE_RE.test(file)) throw new Error('제거 파일 이름이 규칙에 맞지 않습니다');
  return `rm -f "$HOME/${file}"`;
}

/**
 * 제거 파일 출력 → 표지만(순수 — 시험 고정). 경로는 이 디렉터리의 세 경로와 같을 때만 역할 이름으로 — 그 밖의 경로 줄은 버린다.
 * @returns {{steps:string[], fail:string|null, ok:boolean, rc:number|null, removed:object, kept:object, absent:object, rmdir:boolean}}
 */
export function parseUninstallOut(text, dir = '') {
  const P = pathsFor(dir) || pathsFor('');
  const roleOf = (p) => (p === SUDOERS_PATH ? 'sudoers' : p === P.wrapper ? 'wrapper' : p === P.program ? 'program' : null);
  const out = { steps: [], fail: null, ok: false, rc: null, removed: {}, kept: {}, absent: {}, rmdir: false, keepdir: null };
  for (const raw of String(text || '').split('\n').slice(0, 200)) {
    const l = raw.trim();
    if (!l.startsWith('##DU ')) continue;
    const [, k, a, b] = l.split(' ');
    if (k === 'step' && ['sudoers', 'files'].includes(a) && !out.steps.includes(a)) out.steps.push(a);
    else if (k === 'fail' && out.fail == null) out.fail = UNINSTALL_FAILS.includes(a) ? a : 'other';
    else if (k === 'ok' && a === undefined) out.ok = true;
    else if (k === 'rc' && /^\d{1,3}$/.test(a || '')) out.rc = Number(a);
    else if (k === 'rm' && roleOf(a)) out.removed[roleOf(a)] = true;
    else if (k === 'absent' && roleOf(a)) out.absent[roleOf(a)] = true;
    else if (k === 'keep' && roleOf(a)) out.kept[roleOf(a)] = UNINSTALL_KEEPS.includes(b) ? b : 'changed';
    else if (k === 'rmdir') out.rmdir = true;
    else if (k === 'keepdir' && a === (P.dir || '/usr/local/libexec/dvc') && out.keepdir == null) out.keepdir = UNINSTALL_KEEPDIR.includes(b) ? b : 'nomark';
  }
  return out;
}
const stepOf = (p) => (p.ok ? 3 : p.steps.includes('files') ? 3 : p.steps.includes('sudoers') ? 2 : 2);

/**
 * 한 서버 제거.
 * @param {{id, name, host, port, username, demo?}} t
 * @param {{keys, connect?, expect:{program, dir, pick, edge, edgeVcs?, edgeLocal?, corpVcs?}, credOf?, onPhase?, timeoutMs?, now?}} o
 * @returns {Promise<object>} { mode:'uninstall', ok, kind, error, uninstall:{code, fail, step, rc, acct, key, src, priv, cred, removed, kept, absent, rmdir}, ready, dir, ms }
 */
export async function uninstallOnce(t, { keys, connect = withSsh, expect = {}, credOf = installCredFor, onPhase = () => {}, timeoutMs = UNINSTALL_TIMEOUT_MS, now = () => Date.now() } = {}) {
  const t0 = now();
  const dir = typeof expect?.dir === 'string' ? expect.dir : '';
  const res = (code, extra = {}) => ({ mode: 'uninstall', ok: code === 'ok' || code === 'partial' || code === 'check', kind: code === 'ok' || code === 'partial' || code === 'check' ? 'done' : 'not-ready', error: '', ready: [], dir, ms: now() - t0,
    uninstall: { code, fail: null, step: 0, rc: null, acct: '', key: '', src: null, priv: null, cred: null, removed: {}, kept: {}, absent: {}, rmdir: false, keepdir: null, ...extra } });
  if (dirIssue(dir)) return res('bad-dir');
  if (/^[0-9a-f]{64}$/.test(expect?.program || '') && expect.program !== programSha()) return res('version');
  if (t.demo || isDemoTarget(t.id)) {
    try { onPhase('제거'); } catch { /* */ }
    return { ...res('ok', { step: 4, acct: 'dvcadmin', key: 'demo-common', src: 'corp', priv: 'sudo', removed: { sudoers: true, wrapper: true, program: true } }), ready: demoAuditOutput(t.id, 'check', dir, { installed: false }).ready, dir };
  }
  const corpVcs = expect?.edge ? (typeof expect.edgeVcs === 'function' ? expect.edgeVcs() : []) : (Array.isArray(expect?.corpVcs) ? expect.corpVcs : []);
  const local = expect?.edge && typeof expect.edgeLocal === 'function' ? expect.edgeLocal() : null;   // v3.54.0 ④ — 공통 계정은 엣지가 아는 서버에만
  const cred = credOf(t, { edge: !!expect?.edge, corpVcs, pick: expect?.pick || null, withAuth: true, local });
  if (!cred || cred.state !== 'ok' || !cred.auth) return res('cred', { cred: cred?.state || 'error', acct: cred?.acct || '', key: cred?.key || '', src: cred?.src || null });
  const who = { acct: cred.acct, key: cred.key, src: cred.src };
  const fp = cred.auth.fingerprint || '';
  if (keyStopped(fp, now())) return res('key-stopped', { step: 1, ...who });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs); timer.unref?.();
  const file = `.dvc-da-uninstall.${crypto.randomBytes(8).toString('hex')}.sh`;
  let step = 1; let priv = null; let parsed = null; let execTimedOut = false;
  try {
    let text;
    try { text = uninstallScript({ dir }); } catch { return res('bad-dir', who); }
    onPhase('접속');
    await connect({ host: t.host, port: t.port, username: cred.auth.username, privateKey: cred.auth.privateKey, passphrase: cred.auth.passphrase || undefined, readyTimeout: READY_TIMEOUT_MS, signal: ctl.signal }, async (api) => {
      step = 2; onPhase('권한 확인');
      const pr = await api.exec(PRIV_COMMAND, INSTALL_PRIV_MS);
      const m = /##DI priv (root|sudo|tty|no)\b/.exec(String(pr.stdout || ''));
      priv = m ? m[1] : 'no';
      if (priv === 'no' || priv === 'tty') return {};
      step = 3; onPhase('제거 파일 올림');
      try { await within(api.writeFile(file, text, 0o600), INSTALL_UPLOAD_MS, '파일 올림'); } catch (e) {
        parsed = { upload: String(e?.message || e).slice(0, 80) };
        await api.exec(uninstallCleanupCommand(file), INSTALL_CLEANUP_MS).catch(() => null);
        return {};
      }
      onPhase('제거');
      let r;
      try { r = await api.exec(uninstallCommand({ sudo: priv === 'sudo', file }), UNINSTALL_EXEC_MS); } catch (e) {
        execTimedOut = /타임아웃/.test(String(e?.message || ''));
        await api.exec(uninstallCleanupCommand(file), INSTALL_CLEANUP_MS).catch(() => null);
        throw e;
      }
      parsed = parseUninstallOut(r.stdout, dir);
      return {};
    }, { signal: ctl.signal });
    noteAuth(fp, true, now());
  } catch (e) {
    if (isSshHostKeyError(e)) return res('hostkey', { step, ...who });
    if (isSshAuthError(e)) { noteAuth(fp, false, now()); return res('auth', { step: 1, ...who }); }
    if (ctl.signal.aborted || execTimedOut) return res('timeout', { step, priv, ...who });
    return res('unreachable', { step, priv, ...who });
  } finally { clearTimeout(timer); }
  if (priv === 'no' || priv === 'tty') return res(priv === 'tty' ? 'sudo-tty' : 'sudo-password', { step: 2, priv, ...who });
  if (parsed?.upload) return res('upload', { step: 3, priv, ...who });
  const marks = { removed: parsed?.removed || {}, kept: parsed?.kept || {}, absent: parsed?.absent || {}, rmdir: !!parsed?.rmdir, keepdir: parsed?.keepdir || null };
  if (!parsed?.ok && !parsed?.fail && (parsed?.rc === 124 || parsed?.rc === 137)) return res('timeout', { step: stepOf(parsed), rc: parsed.rc, priv, ...who, ...marks });
  if (!parsed?.ok) return res(parsed?.fail ? 'script' : 'script-other', { step: parsed ? stepOf(parsed) : 3, fail: parsed?.fail || null, rc: parsed?.rc ?? null, priv, ...who, ...marks });
  const partial = Object.keys(marks.kept).length > 0;
  onPhase('준비 확인');
  const ck = await auditOnce(t, { mode: 'check', keys, connect, expect: { program: expect?.program, cands: [dir] }, deadlineMs: 60_000 }).catch(() => null);
  const done = { step: 4, rc: parsed.rc, priv, ...who, ...marks };
  if (!ck || ck.kind !== 'done') return { ...res(partial ? 'partial' : 'check', done), ready: [] };
  return { ...res(partial ? 'partial' : 'ok', done), ready: ck.ready || [], dir: ck.dir ?? dir };
}

/** 제거 결과 → 작업 결과 모양(runner.createAuditRunner 의 exec 자리). */
export function uninstallExec(credOpts = {}) {
  return (target, o) => uninstallOnce(target, { ...o, expect: { ...(o.expect || {}), ...credOpts } });
}
/** 시한 산수(시험이 부른다). */
export const UNINSTALL_BUDGET = Object.freeze({ total: READY_TIMEOUT_MS + INSTALL_PRIV_MS + INSTALL_UPLOAD_MS + UNINSTALL_EXEC_MS + INSTALL_CLEANUP_MS + INSTALL_MARGIN_MS });
