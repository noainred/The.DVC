/**
 * RMA 점검 실행기(엣지, v2.418) — tests.js 카탈로그 항목 하나를 현지에서 실행해 판정을 돌려준다.
 * 가능한 한 **네이티브(Node)** 로 구현해 외부 바이너리 의존을 줄였다(tcp/dns/url/cert/disk/cpu/memory/
 * load/process/service/files). ping/trace/ntp/service 는 argv spawn(셸 없음, exec.js runCommand).
 *
 * 파일 계열은 `fileRoots`(RMA_FILE_ROOTS, 기본 /var/log) 아래 경로만 허용한다 — realpath 로 심볼릭
 * 링크 탈출까지 막는다(portal.env 등 비밀 파일 읽기 차단).
 * 반환: { status, reply, value, durationMs }  (status: ok|warn|bad|unknown)
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';
import path from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';
import { runCommand, sshExec } from './exec.js';
import { buildTest, judge } from './tests.js';
import { readBodyPrefix } from '../util/readPrefix.js';
import { localStamp } from '../util/dayKey.js';

const unknown = (reply) => ({ status: 'unknown', reply });

/*
 * ── SSH 로그인 문(v3.141 S11) — 인증이 거부된 계정으로 주기마다 다시 로그인하지 않는다 ──
 * 결함(재현): 비밀번호가 바뀐 서버(관리자 비밀번호 일괄 변경 · 서버 쪽 변경)에 예약 SSH 점검이 주기마다 같은 틀린 로그인을 넣었다(8주기 8번 · 주기 하한 30초 —
 *   계정 잠금 경로). 규약은 util/authGuard.js 머리말의 네 가지 그대로다:
 *   1. 조용히 멈추지 않는다 — 멈춘 점검도 주기마다 bad 로 회신하고, 문구가 거부된 시각 · 횟수 · 푸는 길을 말한다(에이전트 콘솔에도 한 줄).
 *   2. 자격이 바뀌면 자동 재개 — 멈춘 동안에도 계정은 인출하고(접속은 하지 않는다 · 받은 계정은 캐시에 기본 10분) 비밀의 지문을 대조한다.
 *   3. 수동 실행(ssh-exec 잡 · 계정 연결 테스트)은 막지 않는다 — 통하면 정지를 푼다.
 *   4. 인증 거부만 — 연결 실패 · 시한 · 호스트키 거부 · 명령 결과로는 멈추지 않는다.
 * 열쇠는 점검 항목이 아니라 (대상 host:port, 계정)이고, 그 안에서 **거부된 비밀마다** 기록 하나다. 계정마다 하나로 두면 같은 계정 이름의 저장 계정 둘(하나는 옛 값)이
 *   번갈아 기록을 지워 옛 값이 주기마다 다시 나간다. '바뀌었는가' 는 저장 계정마다 마지막으로 내려온 자격과 견준다 — 예전에 거부된 값으로 바뀌었어도(되돌림 ·
 *   다른 저장 계정에서 거부된 값) 한 번은 시도한다. 처음 보는 저장 계정은 바뀐 것이 아니다(이미 거부된 값이면 보내지 않는다).
 * 기록은 메모리에만 둔다(이 폴더 CLAUDE.md — 브로커에서 받은 것은 메모리로만). 지문은 이 프로세스만 아는 열쇠의 HMAC 이고 회신 · 콘솔에 싣지 않는다. createAuthGuard 를 쓰지 않은
 *   까닭도 같다 — 그 기록은 파일이고(계정 이름 · 비밀번호 길이가 실린다), 대상마다 하나이며, 개인키를 보지 않는다.
 *   대가: 프로세스가 다시 뜨면(업그레이드 · RMA 재시작) 멈춘 대상마다 한 번 다시 로그인한다. 인스턴스가 여럿이면 인스턴스마다 한 번이다.
 */
const SSH_VERDICT_MS = 15_000;      // 로그인의 판정을 들을 하한(다른 SSH 로그인 시한과 같은 값) — sshd 는 거부를 몇 초 늦춰 답하므로, 점검 시한(하한 1초)이 그 전에 끊으면 거부인지 모른 채 주기마다 또 보낸다
export const SSH_STOP_MAX = 2_000;  // 기억 상한(스케줄 상한 500 의 4배) — 넘치면 가장 오래 묻지 않은 것부터 잊는다
const FP_KEY = randomBytes(32);
const sshStops = new Map();         // `${대상}|${계정}|${지문}` → { at, attempts } — 거부된 자격(마지막으로 거부된 때 · 횟수)
const sshSeen = new Map();          // `${대상}|${저장 계정 id}` → 그 저장 계정이 이 대상에 마지막으로 내려 준 자격(위와 같은 열쇠)
const sshFlying = new Map();        // 같은 열쇠 → 판정 전인 로그인 하나 { done: 판정의 약속, until: 이때까지만 기다린다(단조 시계), sent: 비밀번호를 보냈는가(수동은 알 수 없어 보낸 것으로 본다) }

/** 통했다는 알림(passed) 없이 끝난 로그인의 판정 — 'held'(비밀번호를 보내지 않고 물러남) · 'rejected'(인증 거부) · 'other'(그 밖 — 멈추지 않는다) · 'ok'(명령까지 갔다). */
function sshVerdict(r, isAuthFailureText) {
  if (r?.held) return 'held';
  if (r?.exitCode != null) return 'ok';
  return !r?.timedOut && isAuthFailureText(r?.reason) ? 'rejected' : 'other';
}
const sshTargetOf = (a) => `${String(a.host).toLowerCase()}:${Number(a.port) || 22}`;
const credKeyOf = (a) => `${sshTargetOf(a)}|${a.credentialId}`;
/** 이 저장 계정의 예약 로그인이 이 대상에서 멈춰 있는가 — 엣지가 중앙에 알린다(agent.js info). 중앙은 계정 연결 테스트를 멈춘 인스턴스로 보낸다(jobs.js). */
export const sshLoginStopped = (a) => !!a?.credentialId && sshStops.has(sshSeen.get(credKeyOf(a)));
/** 최근 것이 뒤로 가게 다시 넣고, 상한을 넘으면 앞(가장 오래된 것)부터 뺀다. */
const keepLast = (map, key, value) => { map.delete(key); map.set(key, value); while (map.size > SSH_STOP_MAX) map.delete(map.keys().next().value); };

/**
 * SSH 로그인 하나의 문. 예약 점검은 거부로 멈춘 자격이면 `{ stop: { at, attempts } }` 을 받고 접속하지 않는다. 그 밖에는 `{ sending, passed, settle }` — 로그인이 통한 순간 `passed()` 를,
 * 다 끝나면 `settle(결과)` 를 부른다(먼저 부른 쪽이 판정이다 · 판정을 돌려준다 · 기다리던 점검을 깨운다 — 결과 없이 불러도 된다). 수동 실행은 기다리지도 막히지도 않는다.
 * 같은 자격의 로그인이 진행 중이면 그 판정을 기다린다 — 비밀번호가 바뀐 직후의 주기에 점검 여럿이 한꺼번에 틀리면 그것만으로 잠긴다(faillock 기본값 3번). 통했으면 다음도 하나씩 가고
 * (그 사이에 바뀌어도 틀리는 것은 하나), 연결 실패이거나 판정을 들을 시간이 지났으면 기다리던 것이 함께 접속한다 — 죽은 서버 앞에 점검 수만큼 줄 서지 않게. 함께 접속한 것도 비밀번호는
 * 하나씩 보낸다(`sending()` — 보내기 직전에 판정을 기다리는 비밀번호가 이미 있거나 그 사이 거부됐으면 보내지 않고 문 앞으로 돌아온다): 꺼졌던 서버가 바뀐 비밀번호로 살아나는 순간 넷이
 * 한꺼번에 틀리지 않게.
 * ⚠ 기다리는 것은 **로그인의 판정까지**다. 앞 점검의 명령이 끝나기를 기다리면 오래 걸리는 점검들이 한 줄로 서고, 명령이 15초를 넘는 사이에 비밀번호가 바뀌면 기다리던 것이 한꺼번에 틀린다(둘 다 재현).
 * @param {{host:string, port?:number, command?:string, credentialId?:string}} a  1회 입력 계정이면 credentialId 가 없다(그 거부는 예약 점검을 멈추지 않는다)
 * @param {{username?:string, password?:string, privateKey?:string, passphrase?:string}} secret
 * @param {{manual?:boolean, again?:boolean, waitMs?:number, park?:(wait:Promise<void>)=>Promise<void>}} [o]  again = 비밀번호를 보내지 않고 물러났던 점검이 같은 비밀을 들고 돌아왔다 ·
 *   waitMs = 뒤에 온 점검이 이 로그인의 판정을 기다려 줄 시간 · park = 기다리는 동안 동시 점검 칸을 내놓고 다시 받는다(agent.js)
 */
export async function openSshLogin(a, secret, { manual = false, again = false, waitMs = SSH_VERDICT_MS, park = (wait) => wait } = {}) {
  const { isAuthFailureText } = await import('../util/authGuard.js');   // exec.js 의 sshExec 처럼 SSH 를 쓸 때만 부른다 — 이 프로세스는 기동 때 포탈 설정(config.js)을 읽지 않는다
  const target = sshTargetOf(a);
  const key = `${target}|${String(secret?.username ?? '')}|${createHmac('sha256', FP_KEY).update(JSON.stringify([secret?.password || '', secret?.privateKey || '', secret?.passphrase || ''])).digest('base64url')}`;
  const cred = a.credentialId ? credKeyOf(a) : '';
  // 규칙 2: 이 저장 계정의 자격이 바뀌었으면 새 자격의 옛 거부 기록을 버린다 — 바뀐 자격은 한 번 시도한다. 물러났다 돌아온 점검의 비밀은 바뀐 것이 아니다(그 사이 저장 계정을 고쳤으면 오히려 옛 값이다)
  if (cred && !again) { const was = sshSeen.get(cred); if (was && was !== key) sshStops.delete(key); keepLast(sshSeen, cred, key); }
  const stopNow = () => { const s = sshStops.get(key); if (!s) return null; keepLast(sshStops, key, s); return { stop: s }; };
  for (let seen = ''; !manual;) {
    const stop = stopNow(); if (stop) return stop;
    const ahead = sshFlying.get(key); const left = ahead ? ahead.until - performance.now() : 0;
    if (left <= 0 || seen === 'other') break;
    let timer; const turn = Promise.race([ahead.done, new Promise((r) => { timer = setTimeout(r, left, ''); })]);
    await park(turn.then((v) => { clearTimeout(timer); seen = v || (ahead.until > performance.now() ? '' : 'other'); }));   // 그 사이 앞 점검이 비밀번호를 보냈으면 판정을 더 기다린다
  }
  const startedAt = performance.now(); let wake; const mine = { done: new Promise((r) => { wake = r; }), until: startedAt + waitMs, sent: manual };
  if (!(sshFlying.get(key)?.until > startedAt)) sshFlying.set(key, mine);   // 앞이 없거나 오래됐으면 내가 앞이다 — 뒤에 온 것은 나를 기다린다
  let verdict = '';
  const land = (v) => {
    if (verdict) return verdict;   // 로그인이 통한 뒤에 명령이 어떻게 끝나든 판정은 그대로다 — 그 사이의 거부 기록도 지우지 않는다
    verdict = v;
    if (v === 'ok') sshStops.delete(key);
    if (v === 'rejected' && cred) keepLast(sshStops, key, { at: Date.now(), attempts: (sshStops.get(key)?.attempts || 0) + 1 });
    if (sshFlying.get(key) === mine) sshFlying.delete(key);
    wake(v); return v;
  };
  /** 비밀번호를 보내기 직전 — 보내도 되면 true(이제 내가 앞이다 · 판정을 들을 시간은 지금부터 잰다). */
  const sending = () => {
    const now = performance.now(); const ahead = sshFlying.get(key);
    if (sshStops.has(key) || (ahead?.sent && ahead.until > now)) return false;
    mine.sent = true; mine.until = now + waitMs; sshFlying.set(key, mine); return true;
  };
  return { sending, passed: () => land('ok'), settle: (result) => land(sshVerdict(result, isAuthFailureText)) };
}
/** 시험용 — 정지 · 마지막 자격 · 진행 중 기억을 비운다. */
export function _resetSshLoginsForTest() { for (const m of [sshStops, sshSeen, sshFlying]) m.clear(); }

/**
 * 멈춘 점검을 푸는 길 — 실제로 되는 것만 말한다. 저장 계정을 고친 것은 저절로 반영되지만 곧바로는 아니다(엣지는 받은 계정을 캐시에 둔다 — agent.js CRED_CACHE_MS). 연결 테스트는 그 자리에서 새로 받아
 *   접속하므로 서버를 고쳤든 저장 계정을 고쳤든 곧바로 푼다. 원격 SSH 실행(ssh-exec)을 막아 둔 엣지에는 연결 테스트가 오지 못한다. 점검 결과 표의 좁은 칸에 실리는 글이라 짧게 둔다.
 */
const sshResume = (byTest, credCacheMs) => {
  const auto = `자동으로 다시 점검합니다${credCacheMs > 0 ? `(옛 값이 최대 ${Math.ceil(credCacheMs / 60_000)}분 남습니다)` : ''}.`;
  return byTest
    ? `비밀번호 · 키를 고친 뒤 통합 계정 관리의 연결 테스트(같은 대상 · 포트)가 이 RMA 인스턴스에서 통과하면 다음 주기부터 다시 점검합니다. 저장 계정을 고쳤으면 연결 테스트 없이도 ${auto}`
    : `저장 계정을 고치면 ${auto} 서버 쪽을 고쳤으면 이 RMA 를 다시 시작하세요 — 한 번 다시 시도합니다(원격 SSH 실행을 막은 엣지라 연결 테스트로는 풀리지 않습니다).`;
};

/** 파일 경로가 허용 루트 아래인지(realpath 기준). */
export function pathAllowed(p, roots) {
  let real;
  try { real = fs.realpathSync(p); } catch { real = path.resolve(p); } // 없는 파일은 해석 경로로 판정(존재 점검용)
  return (roots || []).some((r) => { const rr = path.resolve(r); return real === rr || real.startsWith(rr.endsWith('/') ? rr : rr + '/'); });
}

function parsePing(stdout) {
  const m = /(\d+) packets transmitted, (\d+) (?:packets )?received/.exec(stdout);
  const rtt = /= [\d.]+\/([\d.]+)\//.exec(stdout);
  return { sent: m ? Number(m[1]) : 0, received: m ? Number(m[2]) : 0, avgMs: rtt ? Math.round(Number(rtt[1])) : null };
}

async function cpuPct(sampleSec) {
  const read = () => { const c = os.cpus(); let idle = 0, total = 0; for (const x of c) { idle += x.times.idle; for (const v of Object.values(x.times)) total += v; } return { idle, total }; };
  const a = read(); await new Promise((r) => setTimeout(r, Math.max(500, sampleSec * 1000))); const b = read();
  const dt = b.total - a.total; if (dt <= 0) return null;
  return Math.round((1 - (b.idle - a.idle) / dt) * 100);
}

function globToRe(pat) { return new RegExp('^' + String(pat).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'); }

function dirSize(p, depth = 0) {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.size;
  if (depth > 12) return 0;
  let n = 0;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    try { const c = path.join(p, e.name); n += e.isDirectory() ? dirSize(c, depth + 1) : fs.statSync(c).size; } catch { /* */ }
  }
  return n;
}

/** url 점검이 읽는 본문 앞부분 상한(v2.603) — 'contains' 검사는 이 범위 안에서만 본다. */
export const URL_BODY_MAX = 256 * 1024;

export async function fetchUrl(url, { timeoutMs, insecure }) {
  const t0 = Date.now();
  let dispatcher;
  // v2.537: DNS 리바인딩(TOCTOU) 차단 — util/ssrfLookup.js 머리말. 예전에는 insecure 일 때만 dispatcher 를
  // 만들었고(훅 없음) 아니면 전역 fetch 였다(전역 fetch 에는 lookup 이 없다 — v2.506 문서). 이제 두 경우
  // 모두 lookup 훅이 붙은 dispatcher 를 쓴다(TLS 검증 여부는 그대로 insecure 가 정한다). undici 를
  // 못 불러오는 환경이면 예전처럼 전역 fetch 로 폴백한다(그 사실은 바꾸지 않았다).
  try {
    const { Agent } = await import('undici');
    const { withSsrfLookup } = await import('../util/ssrfLookup.js');
    dispatcher = new Agent({ connect: withSsrfLookup({ rejectUnauthorized: !insecure }) });
  } catch { /* undici 미탑재 환경 — 전역 fetch 폴백 */ }
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual', ...(dispatcher ? { dispatcher } : {}) });
  // v2.603(감사 SEC2603-03 후속): 예전에는 본문 **전체**를 읽은 뒤 256KB 로 잘랐다 — 큰 응답 하나가 엣지 메모리를 밀어 올린다.
  //   앞 256KB 까지만 스트림으로 읽고 취소한다(util/readPrefix.js — svcmon 키워드 검사와 같은 헬퍼).
  const { text: body, capped } = await readBodyPrefix(res, URL_BODY_MAX).catch(() => ({ text: '', capped: false }));
  return { status: res.status, ms: Date.now() - t0, body, capped };
}

function certDays(host, port, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const s = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: timeoutMs }, () => {
      const c = s.getPeerCertificate();
      s.end();
      if (!c || !c.valid_to) return resolve(null);
      resolve({ days: Math.floor((new Date(c.valid_to).getTime() - Date.now()) / 86400e3), subject: c.subject?.CN || '', issuer: c.issuer?.CN || '', validTo: c.valid_to });
    });
    s.once('timeout', () => { s.destroy(); reject(new Error('timeout')); });
    s.once('error', reject);
  });
}

/**
 * 실행. spec = buildTest() ok 결과 또는 { test, args }. opts = { fileRoots, allowCustom }.
 */
export async function runTest(spec, { fileRoots = ['/var/log'], allowCustom = false, resolveCreds = null, allowSsh = false, sshTargets = [], sshTest = true, credCacheMs = 0, park = undefined } = {}) {
  const t0 = Date.now();
  const done = (r) => ({ ...r, durationMs: Date.now() - t0 });
  const b = spec.ok ? spec : buildTest(spec.test, spec.args || {});
  if (!b.ok) return done({ status: 'unknown', reply: b.issue });
  const a = b.args;
  try {
    switch (b.test) {
      case 'rma-itself': return done({ status: 'ok', reply: '에이전트 응답(엣지 실행 아님)' });
      case 'ping': {
        const r = await runCommand({ argv: ['ping', '-n', '-c', String(a.count), '-W', '2', a.host], timeoutMs: (a.count + 2) * 3000 });
        if (r.reason && /없습니다|spawn/.test(r.reason)) return done(unknown(r.reason));
        return done(judge.ping(parsePing(r.stdout), a));
      }
      case 'trace': {
        const r = await runCommand({ argv: ['traceroute', '-n', '-w', '2', '-m', String(a.maxHops), a.host], timeoutMs: 90_000 });
        if (r.reason && /없습니다|spawn/.test(r.reason)) return done(unknown(r.reason));
        const lines = r.stdout.split('\n').filter((l) => /^\s*\d+\s/.test(l));
        const last = lines[lines.length - 1] || '';
        const reached = lines.some((l) => l.includes(a.host)) || (last && !/\*\s*\*\s*\*/.test(last) && lines.length < a.maxHops);
        return done(reached ? { status: 'ok', reply: `${lines.length}홉 도달`, value: lines.length } : { status: 'bad', reply: `${a.maxHops}홉 내 미도달`, value: lines.length });
      }
      case 'tcp': {
        const r = await new Promise((resolve) => {
          const s = net.connect({ host: a.host, port: a.port });
          const fin = (ok, why) => { try { s.destroy(); } catch { /* */ } resolve({ ok, why, ms: Date.now() - t0 }); };
          s.setTimeout(a.timeoutMs); s.once('connect', () => fin(true)); s.once('timeout', () => fin(false, 'timeout')); s.once('error', (e) => fin(false, e.code || e.message));
        });
        return done(r.ok ? { status: 'ok', reply: `open (${r.ms}ms)`, value: r.ms } : { status: 'bad', reply: `closed/${r.why}`, value: null });
      }
      case 'dns': {
        const resolver = new dns.promises.Resolver({ timeout: 5000, tries: 2 });
        if (a.server) resolver.setServers([a.server]);
        let addrs = [];
        try { addrs = await (a.server ? resolver.resolve4(a.name) : dns.promises.lookup(a.name, { all: true }).then((l) => l.map((x) => x.address))); }
        catch (e) { return done({ status: 'bad', reply: `조회 실패: ${e.code || e.message}` }); }
        if (!addrs.length) return done({ status: 'bad', reply: '결과 없음' });
        if (a.expect && !addrs.includes(a.expect)) return done({ status: 'bad', reply: `기대 ${a.expect} ≠ ${addrs.join(',')}`, value: addrs.length });
        return done({ status: 'ok', reply: addrs.join(','), value: addrs.length });
      }
      case 'ntp': {
        const r = await runCommand({ argv: ['chronyc', 'tracking'], timeoutMs: 10_000 });
        if (!r.ok) return done(unknown(r.reason || 'chronyc 실패'));
        const m = /System time\s*:\s*([\d.]+) seconds (slow|fast)/.exec(r.stdout);
        const leap = /Leap status\s*:\s*(\S+)/.exec(r.stdout)?.[1] || '';
        if (!m) return done(unknown('chronyc 출력 형식을 읽지 못함'));
        const offMs = Math.round(Number(m[1]) * 1000);
        if (/not synch/i.test(leap)) return done({ status: 'bad', reply: `동기화 안 됨(${leap})`, value: offMs });
        return done(judge.threshold(offMs, { badAbove: a.maxOffsetMs, unit: 'ms' }));
      }
      case 'url': {
        let r;
        try { r = await fetchUrl(a.url, { timeoutMs: Math.max(a.maxMs * 2, 3000), insecure: a.insecure === 1 }); }
        catch (e) { return done({ status: 'bad', reply: `요청 실패: ${e.cause?.code || e.name || e.message}` }); }
        if (r.status !== a.expectStatus) return done({ status: 'bad', reply: `HTTP ${r.status} ≠ ${a.expectStatus} (${r.ms}ms)`, value: r.ms });
        if (a.contains && !r.body.includes(a.contains)) return done({ status: 'bad', reply: `본문에 '${a.contains}' 없음${r.capped ? `(앞 ${URL_BODY_MAX / 1024}KB 만 확인)` : ''} (${r.ms}ms)`, value: r.ms });
        if (r.ms > a.maxMs) return done({ status: 'warn', reply: `HTTP ${r.status}, ${r.ms}ms > ${a.maxMs}ms`, value: r.ms });
        return done({ status: 'ok', reply: `HTTP ${r.status}, ${r.ms}ms`, value: r.ms });
      }
      case 'cert-expiry': {
        let c;
        try { c = await certDays(a.host, a.port); } catch (e) { return done({ status: 'bad', reply: `TLS 접속 실패: ${e.code || e.message}` }); }
        const j = judge.certDays(c?.days ?? null, a);
        return done({ ...j, reply: `${j.reply}${c?.subject ? ` (CN=${c.subject}, ${c.validTo})` : ''}` });
      }
      case 'disk-free': {
        const st = await fs.promises.statfs(a.path).catch(() => null);
        if (!st) return done({ status: 'bad', reply: `경로 없음/접근 불가: ${a.path}` });
        const total = st.blocks * st.bsize, free = st.bavail * st.bsize;
        const pct = total ? Math.round((free / total) * 100) : 0, gb = Math.round(free / 1e9);
        if (pct < a.minFreePct) return done({ status: 'bad', reply: `여유 ${pct}% (${gb}GB) < ${a.minFreePct}%`, value: pct });
        if (a.minFreeGB != null && gb < a.minFreeGB) return done({ status: 'bad', reply: `여유 ${gb}GB < ${a.minFreeGB}GB (${pct}%)`, value: pct });
        return done({ status: 'ok', reply: `여유 ${pct}% (${gb}GB / ${Math.round(total / 1e9)}GB)`, value: pct });
      }
      case 'cpu': { const p = await cpuPct(a.sampleSec); return done(judge.threshold(p, { badAbove: a.maxPct, unit: '%' })); }
      case 'memory': {
        const freeMB = Math.round(os.freemem() / 1048576), pct = Math.round((os.freemem() / os.totalmem()) * 100);
        if (freeMB < a.minFreeMB) return done({ status: 'bad', reply: `여유 ${freeMB}MB (${pct}%) < ${a.minFreeMB}MB`, value: freeMB });
        if (a.minFreePct != null && pct < a.minFreePct) return done({ status: 'bad', reply: `여유 ${pct}% < ${a.minFreePct}%`, value: freeMB });
        return done({ status: 'ok', reply: `여유 ${freeMB}MB (${pct}%)`, value: freeMB });
      }
      case 'load': {
        const perCore = os.loadavg()[0] / Math.max(1, os.cpus().length);
        return done(judge.threshold(Math.round(perCore * 100) / 100, { badAbove: a.maxLoadPerCore / 10, unit: '/core' }));
      }
      case 'process': {
        const r = await runCommand({ argv: ['pgrep', '-c', '-f', a.name], timeoutMs: 10_000 });
        const n = Number(String(r.stdout).trim()) || 0;
        if (n < a.min) return done({ status: 'bad', reply: `${n}개 < 최소 ${a.min}`, value: n });
        if (a.max != null && n > a.max) return done({ status: 'warn', reply: `${n}개 > 최대 ${a.max}`, value: n });
        return done({ status: 'ok', reply: `${n}개`, value: n });
      }
      case 'service': {
        const r = await runCommand({ argv: ['systemctl', 'is-active', a.unit], timeoutMs: 10_000 });
        const state = String(r.stdout).trim() || 'unknown';
        const expect = String(a.expect || 'active').toLowerCase();
        return done(state === expect ? { status: 'ok', reply: state } : { status: 'bad', reply: `${state} ≠ ${expect}` });
      }
      case 'interfaces': {
        const ifs = os.networkInterfaces();
        const r = await runCommand({ argv: ['ip', '-br', 'link'], timeoutMs: 10_000 });
        const rows = r.stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((t) => t.length >= 2 && t[0] !== 'lo');
        const want = a.iface ? rows.filter((t) => t[0].replace(/@.*/, '') === a.iface) : rows.filter((t) => !/^(veth|docker|br-|virbr)/.test(t[0]));
        if (a.iface && !want.length) return done({ status: 'bad', reply: `인터페이스 없음: ${a.iface}` });
        const down = want.filter((t) => t[1] !== 'UP').map((t) => `${t[0]}:${t[1]}`);
        void ifs;
        return done(down.length ? { status: 'bad', reply: `DOWN ${down.join(', ')}`, value: down.length } : { status: 'ok', reply: `${want.length}개 UP`, value: 0 });
      }
      case 'file-exists': case 'file-size': case 'file-age': case 'count-files': case 'text-log': {
        if (!pathAllowed(a.path, fileRoots)) return done({ status: 'unknown', reply: `허용되지 않은 경로(RMA_FILE_ROOTS: ${fileRoots.join(', ')})` });
        const exists = fs.existsSync(a.path);
        if (b.test === 'file-exists') return done((exists ? 1 : 0) === a.expect ? { status: 'ok', reply: exists ? '있음' : '없음' } : { status: 'bad', reply: exists ? '있음(없어야 함)' : '없음(있어야 함)' });
        if (!exists) return done({ status: 'bad', reply: `없음: ${a.path}` });
        if (b.test === 'file-size') { const mb = Math.round(dirSize(a.path) / 1048576); return done(judge.threshold(mb, { badAbove: a.maxMB, unit: 'MB' })); }
        if (b.test === 'file-age') { const min = Math.round((Date.now() - fs.statSync(a.path).mtimeMs) / 60000); return done(judge.threshold(min, { badAbove: a.maxAgeMin, unit: '분 경과' })); }
        if (b.test === 'count-files') {
          const re = a.pattern ? globToRe(a.pattern) : null;
          const n = fs.readdirSync(a.path).filter((f) => !re || re.test(f)).length;
          return done(judge.threshold(n, { badAbove: a.max, unit: '개' }));
        }
        // text-log: 끝에서 tailLines 줄만 읽어 패턴 일치 수
        const st = fs.statSync(a.path);
        // v2.601(감사 TIM2601-01 — 재현): 경로가 디렉터리면 openSync 는 성공하고 readSync 가 EISDIR 로 던져 closeSync 에
        // 닿지 않았다 — 실행마다 fd 1개 누수(50회 21 → 71). 파일이 아니면 읽지 않고 말하고, 읽기는 finally 로 닫는다.
        if (!st.isFile()) return done(unknown(`파일이 아닙니다(디렉터리 등): ${a.path}`));
        const readBytes = Math.min(st.size, a.tailLines * 512, 8 * 1024 * 1024);
        const buf = Buffer.alloc(readBytes);
        const fd = fs.openSync(a.path, 'r');
        try { fs.readSync(fd, buf, 0, readBytes, Math.max(0, st.size - readBytes)); } finally { fs.closeSync(fd); }
        const lines = buf.toString('utf8').split('\n').slice(-a.tailLines);
        let re; try { re = new RegExp(a.pattern); } catch { return done(unknown('정규식 오류')); }
        const hits = lines.filter((l) => re.test(l));
        const j = judge.threshold(hits.length, { badAbove: a.maxMatches, unit: '건' });
        return done({ ...j, reply: `${j.reply}${hits.length ? ` — 마지막: ${hits[hits.length - 1].slice(0, 160)}` : ''}` });
      }
      case 'ssh': {
        if (!allowSsh) return done(unknown('SSH 점검은 이 엣지에서 허용되지 않았습니다(RMA_ALLOW_SSH=true 필요)'));
        const { targetAllowed } = await import('./commands.js');
        if (!targetAllowed(a.host, sshTargets)) return done(unknown(`대상 '${a.host}' 은 이 엣지의 SSH 허용 목록(RMA_SSH_TARGETS)에 없습니다`));
        if (typeof resolveCreds !== 'function') return done(unknown('계정 브로커 없음'));
        const cr = await resolveCreds(a.credentialId, a.host);
        if (!cr.ok) return done({ status: 'unknown', reply: `계정 인출 실패: ${cr.reason}` });
        let r; let verdict = '';
        do {   // 비밀번호를 보내기 직전에 물러났으면(held) 문 앞에서 다시 기다린다 — 접속만 다시 하고 비밀번호는 아직 나가지 않았다
          const login = await openSshLogin(a, cr.secret, { park, again: verdict === 'held' });   // S11: 거부된 자격이면 접속하지 않는다(위 SSH 로그인 문)
          if (login.stop) return done({ status: 'bad', reply: `인증 거부로 SSH 로그인을 멈춘 상태입니다(${localStamp(login.stop.at)} · 거부 ${login.stop.attempts}회) — 계정이 잠기지 않게 접속하지 않았습니다. ${sshResume(sshTest, credCacheMs)}` });
          try { r = await sshExec({ host: a.host, port: a.port, command: a.command, timeoutMs: a.timeoutMs }, cr.secret, { maxOutput: 64 * 1024, beforePassword: login.sending, onLogin: login.passed, verdictMs: SSH_VERDICT_MS }); } finally { verdict = login.settle(r); }
        } while (verdict === 'held');
        const out = (r.stdout || r.stderr || '').trim().split('\n').pop() || '';
        if (verdict === 'rejected') return done({ status: 'bad', reply: `${r.reason} — 계정이 잠기지 않게 이 자격으로는 더 로그인하지 않습니다. ${sshResume(sshTest, credCacheMs)}`, sshRejected: true });
        if (r.exitCode == null) return done({ status: 'bad', reply: r.reason || 'SSH 실패' });
        if (a.contains && !(r.stdout || '').includes(a.contains)) return done({ status: 'bad', reply: `출력에 '${a.contains}' 없음 (exit ${r.exitCode})`, value: r.exitCode });
        const st = r.exitCode === 0 ? 'ok' : r.exitCode === 1 ? 'warn' : 'bad';
        return done({ status: st, reply: `exit ${r.exitCode}${out ? ` — ${out.slice(0, 200)}` : ''}`, value: r.exitCode });
      }
      case 'script': {
        if (!allowCustom) return done(unknown('외부 스크립트는 이 엣지에서 허용되지 않았습니다(RMA_ALLOW_CUSTOM=true 필요)'));
        const r = await runCommand({ shell: a.command, timeoutMs: a.timeoutMs }, { maxOutput: 64 * 1024 });
        const out = (r.stdout || r.stderr || '').trim().split('\n').pop() || '';
        if (r.timedOut) return done({ status: 'bad', reply: `타임아웃 — ${out}`.slice(0, 200) });
        const st = r.exitCode === 0 ? 'ok' : r.exitCode === 1 ? 'warn' : 'bad';
        return done({ status: st, reply: `exit ${r.exitCode}${out ? ` — ${out.slice(0, 200)}` : ''}`, value: r.exitCode });
      }
      default: return done(unknown(`실행기 미구현: ${b.test}`));
    }
  } catch (e) { return done({ status: 'unknown', reply: `실행 오류: ${e.message}` }); }
}
