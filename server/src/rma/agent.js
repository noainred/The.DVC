#!/usr/bin/env node
/**
 * RMA — 엣지 원격 명령·점검 에이전트(별도 프로세스, v2.416 / v2.418 확장).
 *
 *   node server/src/rma/agent.js        (systemd: vmware-portal-rma@<인스턴스>, portal.env 공유)
 *
 * 포탈 본체(index.js)와 **다른 프로세스**로 돈다. 이유:
 *  1. 포탈이 죽거나 업그레이드 재시작 중에도 원격에서 '서비스 상태/로그/재시작' 명령을 받을 수 있다
 *     (HostMonitor RMA 가 감시 대상과 분리된 서비스로 상주하는 것과 같은 이유).
 *  2. 명령 실행(spawn·출력 버퍼링)이 포탈의 수집 이벤트 루프와 섞이지 않는다.
 *  3. 권한 분리 — sudo 규칙(install.sh sudoers)은 이 프로세스의 실행 계정에만 필요하다.
 *
 * 동작(Active RMA 모델 — 엣지가 중앙으로 아웃바운드만):
 *   loop: POST {CENTRAL_URL}/api/central/rma-poll { agent, instance, info, wait, results, scheduleVersion }
 *         ← { jobs[], schedule?, config? }
 *         jobs[]: 서명 검증(RMA_PASSWORD) → 카탈로그+정책 재검증(buildCommand) → 실행 → POST rma-result
 *         schedule: 중앙 점검 스케줄(버전이 바뀔 때만 내려옴) → 파일 보관 → 주기 실행 → 결과는 다음 폴에 동봉
 *         (중앙 불통이면 outbox 파일에 보관했다가 재접속 시 전송 — Active RMA 의 '결과 보관·재전송')
 * 환경변수(portal.env 와 공유):
 *   CENTRAL_URL, CENTRAL_TOKEN|EDGE_TOKEN(개별 토큰 권장), AGENT_NAME|COLLECTOR_DATACENTER(기본 hostname)
 *   RMA_INSTANCE / RMA_PRIORITY / RMA_PASSWORD / RMA_ALLOW_CUSTOM / RMA_LONGPOLL_MS / RMA_MAX_OUTPUT  (v2.416 참조)
 *   RMA_COMMENT              화면에 표시할 설명(HostMonitor 'Comment')
 *   RMA_ENABLED_COMMANDS     허용 명령 id 목록(쉼표, 비우거나 * = 전부) / RMA_DISABLED_COMMANDS 차단 목록
 *   RMA_ENABLED_TESTS        허용 점검 id 목록 / RMA_DISABLED_TESTS
 *   RMA_SERVICE_UNITS        service-start/stop/restart 가 다룰 수 있는 유닛 목록(sudoers 도 같은 목록으로 생성)
 *   RMA_ALLOW_REBOOT         true 면 reboot 프리셋 허용(sudoers 도 함께)
 *   RMA_FILE_ROOTS           파일 점검 허용 루트(쉼표, 기본 /var/log)
 *   RMA_ALLOW_SSH            true 면 SSH 원격 실행/점검(ssh-exec·ssh) 허용(기본 false) — 계정은 중앙 브로커에서 메모리로만 받음
 *   RMA_SSH_TARGETS          SSH 대상 허용 목록(IP/CIDR/호스트명/*.suffix, 쉼표, 비우면 전부)
 *   RMA_TEST_CONCURRENCY     동시 점검 수(기본 4)
 *   RMA_REMOTE_MANAGE        true 면 중앙이 내려주는 원격 설정(longpoll·동시성·점검 허용 축소)을 받아들인다(기본 false)
 *   RMA_AUDIT_LOG            성공 감사 로그 파일(jsonl) / RMA_FAILURE_LOG 거부·실패 로그 파일
 *   RMA_OFFLINE_MINUTES      중앙 무연결이 N분 이상이면 아래 명령 실행(HostMonitor 'Alerts' 대응)
 *   RMA_OFFLINE_PING_HOST    무연결 시 ping 할 호스트(선택) → 응답이면 RMA_OFFLINE_CMD_OK, 아니면 RMA_OFFLINE_CMD_FAIL
 *   RMA_OFFLINE_CMD_OK / RMA_OFFLINE_CMD_FAIL / RMA_RESTORE_CMD   현장 담당자가 portal.env 에 두는 셸 명령(중앙이 못 바꾼다)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resilientFetch } from '../util/resilientFetch.js';
import { buildCommand, commandAllowed, parseList } from './commands.js';
import { verifyJob, SKEW_MS, verifyScheduleItem, scheduleSignRequired, scheduleSignInstance } from './signing.js';
import { runCommand, DEFAULT_MAX_OUTPUT } from './exec.js';
import { pathAllowed } from './testRunner.js';  // 파일 경로 realpath 검사(점검과 같은 판정)
import { buildTest } from './tests.js';
import { runTest, openSshLogin, sshLoginStopped } from './testRunner.js';
import { inRetryWindow } from '../util/jsonFileRead.js';
import { envPositive, ENV_INT_MAX } from '../util/envNumber.js'; // 102회차: 별칭(env 객체) 수치도 공용 해석기로
import { isMainModule } from '../util/isMainModule.js';   // 진입 판정 하나(설치 폴더가 링크면 main 을 부르지 않고 끝 코드 0 으로 끝나던 결함)
import { agentNameHeader } from '../util/agentNameHeader.js'; // v2.629: 헤더로 안전한 이름만(비-ASCII 는 fetch 가 요청째 던진다)

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const CENTRAL_URL = (env.CENTRAL_URL || '').replace(/\/+$/, '');
// v2.776(반증 F7): 같은 portal.env 를 읽는다 — 엣지 포탈과 같은 우선순위(AGENT_CENTRAL_TOKEN = 중앙이 내려준 개별 토큰이 먼저).
const TOKEN = env.AGENT_CENTRAL_TOKEN || env.CENTRAL_TOKEN || env.EDGE_TOKEN || '';
const AGENT = env.AGENT_NAME || env.COLLECTOR_DATACENTER || os.hostname();
const INSTANCE = (env.RMA_INSTANCE || os.hostname()).trim().slice(0, 64) || 'default';
const PRIORITY = Number.isFinite(Number(env.RMA_PRIORITY)) && env.RMA_PRIORITY !== '' ? Number(env.RMA_PRIORITY) : 100;
const PASSWORD = env.RMA_PASSWORD || '';
const ALLOW_CUSTOM = env.RMA_ALLOW_CUSTOM === 'true';
const REMOTE_MANAGE = env.RMA_REMOTE_MANAGE === 'true';
const COMMENT = String(env.RMA_COMMENT || '').slice(0, 200);
const CONFIG_DIR = env.CONFIG_DIR || path.resolve(HERE, '..', '..', 'config');
const MAX_OUTPUT = DEFAULT_MAX_OUTPUT;

/** 엣지 정책(현장 담당자의 portal.env 가 진실 — 중앙은 축소만 가능). */
export const POLICY = {
  enabled: parseList(env.RMA_ENABLED_COMMANDS), disabled: parseList(env.RMA_DISABLED_COMMANDS),
  enabledTests: parseList(env.RMA_ENABLED_TESTS), disabledTests: parseList(env.RMA_DISABLED_TESTS),
  serviceUnits: parseList(env.RMA_SERVICE_UNITS), allowReboot: env.RMA_ALLOW_REBOOT === 'true',
  allowSsh: env.RMA_ALLOW_SSH === 'true', sshTargets: parseList(env.RMA_SSH_TARGETS),
  fileRoots: (() => { const l = parseList(env.RMA_FILE_ROOTS).filter((p) => /^\/[A-Za-z0-9._/-]*$/.test(p)); return l.length ? l : ['/var/log']; })(),
};
/** 원격 관리로 바뀔 수 있는 값(RMA_REMOTE_MANAGE=true 일 때만 중앙 config 를 받아들인다). */
const runtime = {
  longpollMs: Math.min(55_000, Math.max(5_000, Number(env.RMA_LONGPOLL_MS) || 20_000)),
  testConcurrency: Math.max(1, Math.min(16, Number(env.RMA_TEST_CONCURRENCY) || 4)),
  remoteDisabledTests: [], // 중앙이 축소한 점검 목록(원격 관리 시)
};

function readVersion() { try { return JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'package.json'), 'utf8')).version || ''; } catch { return ''; } }
const VERSION = readVersion();
const STARTED = Date.now();
let busy = false;
let stopping = false;
let restartAfterPost = false;
const stats = { active: 0, performed: 0, rejected: 0, testsRun: 0, testsFailed: 0 };

const log = (...a) => console.log(`[rma ${new Date().toISOString()}]`, ...a);
const headers = () => ({ 'Content-Type': 'application/json', ...agentNameHeader(AGENT), ...(TOKEN ? { 'X-Central-Token': TOKEN } : {}) });

// ── 감사 로그(엣지, jsonl) — HostMonitor 'Successful/Failure audit log' 대응 ──
function audit(file, rec) {
  if (!file) return;
  try { fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), instance: INSTANCE, ...rec }) + '\n', { mode: 0o600 }); } catch { /* best effort */ }
}
const auditOk = (rec) => audit(env.RMA_AUDIT_LOG, rec);
const auditFail = (rec) => audit(env.RMA_FAILURE_LOG, rec);

/** 이 엣지가 원격 SSH 실행(ssh-exec — 계정 연결 테스트)을 받는가. 막아 두었으면 연결 테스트로 멈춘 점검을 풀 수 없다. */
const SSH_TEST_OK = commandAllowed('ssh-exec', POLICY);
/** 인증 거부로 멈춘 예약 SSH 점검의 저장 계정 · 대상(비밀 없음) — 중앙이 계정 연결 테스트를 이 인스턴스로 보내는 근거다(정지는 인스턴스마다 이 프로세스의 메모리에만 있다). */
const stoppedLogins = () => (SSH_TEST_OK ? schedule.tests.map((t) => t.args).filter(sshLoginStopped).map(({ credentialId, host, port }) => ({ credentialId, host, port })) : []);

function info() {
  return {
    hostname: os.hostname(), version: VERSION, os: `${os.type()} ${os.release()}`, pid: process.pid, priority: PRIORITY,
    uptimeSec: Math.round((Date.now() - STARTED) / 1000), allowCustom: ALLOW_CUSTOM, signed: !!PASSWORD, busy,
    comment: COMMENT, remoteManage: REMOTE_MANAGE, stats: { ...stats },
    policy: { enabled: POLICY.enabled, disabled: POLICY.disabled, enabledTests: POLICY.enabledTests, disabledTests: POLICY.disabledTests, serviceUnits: POLICY.serviceUnits, allowReboot: POLICY.allowReboot, fileRoots: POLICY.fileRoots, allowSsh: POLICY.allowSsh, sshTargets: POLICY.sshTargets },
    scheduleVersion: schedule.version, scheduledTests: schedule.tests.length, outbox: outbox.length,
    scheduleSigRejected: schedule.tests.filter((t) => t && t.sigIssue).length,   // 결정(56~75) 64 F7: 서명 없음/불일치로 멈춘 script · ssh 점검 수(중앙 화면)
    sshStops: stoppedLogins(),
    runtime: { longpollMs: runtime.longpollMs, testConcurrency: runtime.testConcurrency },
  };
}

async function postResult(reqId, result) {
  // v2.591 PR-9(재현): resilientFetch 는 비-2xx 를 throw 하지 않고 응답을 돌려준다 — 예전엔 .catch 만 있어 413·403·500 이
  // 로그 한 줄 없이 사라졌고, 중앙은 그 잡을 '미회신' 으로 종결했다(MAX_CLAIMS=1 — 재실행 없음). 상태 코드도 남긴다.
  try {
    const r = await resilientFetch(`${CENTRAL_URL}/api/central/rma-result`, {
      method: 'POST', headers: headers(), body: JSON.stringify({ agent: AGENT, instance: INSTANCE, reqId, result }), timeoutMs: 20_000, retries: 3,
    });
    if (r && r.ok === false) {
      // 64회차 F3: 403 은 토큰 거부만이 아니다(접속 허용 IP 밖 · 남의 reqId) — 중앙이 준 사유를 함께 남긴다.
      let why = ''; try { why = String((await r.json())?.reason || '').slice(0, 200); } catch { /* 본문 없음 */ }
      const hint = r.status === 413 ? ' — 결과 본문이 중앙 한도를 넘었습니다(출력 상한 RMA_MAX_OUTPUT·중앙 JSON_BODY_LIMIT 확인)'
        : r.status === 403 ? (why ? ` — ${why}` : ' — 중앙이 이 엣지의 토큰을 거부했습니다(개별 토큰 전용)') : '';
      log(`결과 회신 실패 reqId=${reqId}: HTTP ${r.status}${hint}`);
    } else if (r && typeof r.json === 'function') {
      // v2.622(감사 EDGE-01): 200 이어도 stale:true 면 중앙이 결과를 **반영하지 않았다**(기한 초과로 이미 '미회신' 종결·잡 정리됨).
      //   예전에는 r.ok 만 봐서 아무것도 남지 않았다 — 중앙 화면은 '재실행하라' 고 하는데 엣지 로그는 성공처럼 보였다.
      let body = null; try { body = await r.json(); } catch { /* 본문 없음 */ }
      if (body && body.stale === true) log(`결과 회신은 도착했지만 중앙이 반영하지 않음(stale) reqId=${reqId} — 중앙에서 이 명령은 기한 초과(미회신)로 이미 종결됐습니다. 실제 실행 결과: ok=${result?.ok === true}`);
    }
  } catch (e) {
    log(`결과 회신 실패 reqId=${reqId}: ${e.message}`);
  }
}

/** 테스트용 — 결과 회신 경로(stale 로그 확인). */
export const _postResultForTest = (reqId, result) => postResult(reqId, result);

/**
 * 64회차 개선: 서명 잡의 **재전송** 거부 — 서명은 ±10분 창(signing.js SKEW_MS) 안에서는 같은 잡을 다시 보내도 통과했다. 중앙은 같은 reqId 를
 *   두 번 내보내지 않으므로(MAX_CLAIMS = 1) 같은 reqId 가 다시 오면 선로 · 가짜 중앙의 재전송이다(서비스 재시작 등 비멱등 명령이 두 번 돈다).
 *   창(2×SKEW)이 지난 항목만 지운다 — 그보다 오래된 재전송은 서명 시각 검사가 막는다. 프로세스 메모리라 재시작 · 다른 인스턴스는 막지 않는다.
 */
const SEEN_SIGNED = new Map(); // reqId → 받은 시각
const SEEN_SIGNED_MAX = 5000;
function signedReplay(reqId, now) {
  const id = String(reqId || '');
  for (const [k, at] of SEEN_SIGNED) { if (now - at > 2 * SKEW_MS || SEEN_SIGNED.size > SEEN_SIGNED_MAX) SEEN_SIGNED.delete(k); else break; }
  if (!id || SEEN_SIGNED.has(id)) return true;
  SEEN_SIGNED.set(id, now);
  return false;
}

/** 잡 1건 처리 — 검증 실패도 결과로 회신한다(중앙 UI 가 즉시 사유를 본다). */
export async function handleJob(job, { password = PASSWORD, allowCustom = ALLOW_CUSTOM, policy = POLICY, exec = runCommand, now } = {}) {
  const v = verifyJob(password, { ...job, agent: AGENT }, now);
  if (!v.ok) { stats.rejected++; auditFail({ kind: 'job', reqId: job.reqId, cmd: job.cmd, reason: v.reason }); return { ok: false, reason: v.reason, rejected: true }; }
  if (v.signed && signedReplay(job.reqId, Number.isFinite(now) ? now : Date.now())) {
    const reason = '이미 받은 잡(같은 reqId)이 다시 왔습니다 — 재전송으로 보고 실행하지 않습니다.';
    stats.rejected++; auditFail({ kind: 'job', reqId: job.reqId, cmd: job.cmd, reason: 'replay' }); return { ok: false, reason, rejected: true };
  }
  const b = buildCommand(job.cmd, job.args || {}, { allowCustom, timeoutMs: job.timeoutMs, policy });
  if (!b.ok) { stats.rejected++; auditFail({ kind: 'job', reqId: job.reqId, cmd: job.cmd, reason: b.issue }); return { ok: false, reason: b.issue, rejected: true }; }
  // SSH 원격 실행: 계정은 잡에 없다 — 브로커(credentialId) 또는 1회 입력(job.secret, 중앙은 인출 즉시 삭제)에서
  // 메모리로만 받아 spec 에 붙이고, 결과·감사·이력에는 싣지 않는다.
  if (b.native === 'ssh-exec') {
    if (b.args.credentialId) {
      const cr = await resolveCreds(b.args.credentialId, b.args.host, { fresh: true });   // S11: 사람이 누른 것은 고쳤는지 확인하는 길 — 캐시(최대 10분)의 옛 값으로 답하지 않는다
      if (!cr.ok) { stats.rejected++; auditFail({ kind: 'job', reqId: job.reqId, cmd: b.preset, reason: cr.reason }); return { ok: false, reason: `계정 인출 실패: ${cr.reason}`, rejected: true }; }
      b.creds = cr.secret;
    } else if (job.secret && job.secret.username) {
      b.creds = { username: String(job.secret.username), password: String(job.secret.password || '') };
    } else return { ok: false, reason: 'SSH 계정이 지정되지 않았습니다(저장된 계정 또는 1회 입력).', rejected: true };
  }
  // 파일 경로 정책 2차 검사(v2.454) — buildCommand 는 순수 모듈이라 문자열 비교만 한다.
  // 여기서 realpath 로 다시 보아 심볼릭 링크로 허용 루트 밖을 가리키는 경우를 막는다
  // (`/var/log/evil -> /etc` 같은 링크는 문자열 검사를 통과한다). testRunner 와 같은 판정 함수.
  if (b.filePolicy) {
    if (!pathAllowed(b.args?.path, policy.fileRoots)) {
      stats.rejected++;
      auditFail({ kind: 'job', reqId: job.reqId, cmd: b.preset, reason: 'file-root' });
      return { ok: false, rejected: true, reason: `경로가 허용 목록(RMA_FILE_ROOTS: ${(policy.fileRoots || []).join(', ')}) 밖입니다 — 심볼릭 링크 포함해 확인하세요.` };
    }
  }
  // S11: 수동 SSH 실행은 막지 않고 결과만 예약 점검의 정지에 반영한다(통하면 풀림 · 저장 계정이 거부되면 예약 점검이 같은 값을 또 보내지 않음)
  const login = b.native === 'ssh-exec' ? await openSshLogin(b.args, b.creds, { manual: true }) : null;
  stats.active++;
  try {
    const r = await exec(b, { maxOutput: MAX_OUTPUT, onLogin: login?.passed });
    if (login?.settle(r) === 'rejected') forgetCreds(b.args.credentialId, b.args.host);
    stats.performed++;
    (r.ok ? auditOk : auditFail)({ kind: 'job', reqId: job.reqId, cmd: b.preset, args: b.args, ok: r.ok, exitCode: r.exitCode, durationMs: r.durationMs, reason: r.reason });
    if (r.restartSelf) restartAfterPost = true;
    return { ...r, cmd: b.preset, argv: b.argv || null, instance: INSTANCE };
  } finally { stats.active--; login?.settle(); }
}

// ── 계정 브로커(v2.419) — 중앙 /rma-credential 에서 받아 메모리에만 잠시 보관(파일 저장 금지) ──
// 102회차: 예전 `Math.max(0, Number(…) || 10분)` 은 Infinity 면 **받은 비밀을 메모리에 영원히** 두어 중앙에서 바꾼 · 회수한 계정을 계속 썼다(음수는 캐시 꺼짐).
const CRED_CACHE_MS = envPositive(env.RMA_CRED_CACHE_MS, 10 * 60_000, { max: ENV_INT_MAX });
const credCache = new Map(); // `${id}|${host}` → { at, asked, secret, name }
let credAsked = 0;           // 인출을 물은 차례
const credKey = (credentialId, host) => `${credentialId}|${String(host).toLowerCase()}`;
/** S11: 거부된 자격은 캐시에서 버린다 — 거부된 뒤 곧바로 저장 계정을 고쳤으면 다음 주기에 받는다. 그 뒤로 멈춰 있는 동안에는 캐시를 그대로 쓴다(인출마다 중앙 감사 로그에 한 줄이 남고 분당 상한이 있다). */
const forgetCreds = (credentialId, host) => { credCache.delete(credKey(credentialId, host)); };
export async function resolveCreds(credentialId, host, { fresh = false } = {}) {
  const key = credKey(credentialId, host);
  const c = fresh ? null : credCache.get(key);
  // 반증 11g 참고 7: 한쪽 비교면 시계가 뒤로 간 만큼 중앙에서 바꾼 · 회수한 자격을 계속 썼다(102회차의 '최대 10분' 이 역행 때 무너짐) — 창 안만
  if (c && inRetryWindow(Date.now(), c.at + CRED_CACHE_MS, CRED_CACHE_MS)) return { ok: true, secret: c.secret, name: c.name, cached: true };
  const asked = (credAsked += 1);
  try {
    const r = await resilientFetch(`${CENTRAL_URL}/api/central/rma-credential`, {
      method: 'POST', headers: headers(), body: JSON.stringify({ agent: AGENT, instance: INSTANCE, credentialId, host }), timeoutMs: 20_000, retries: 1,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.ok) return { ok: false, reason: body.reason || `HTTP ${r.status}` };
    // 나중에 물은 답이 먼저 와 있으면 그것을 쓴다 — 그 사이에 저장 계정을 고쳤으면 늦게 온 이 답이 옛 값이다(이미 거부된 비밀번호를 '바뀐 자격' 으로 보고 한 번 더 보냈다 — 재현)
    const had = credCache.get(key); const use = had?.asked > asked ? had : { at: Date.now(), asked, secret: body.secret, name: body.name }; credCache.set(key, use);
    return { ok: true, secret: use.secret, name: use.name };
  } catch (e) { return { ok: false, reason: e.message }; }
}
setInterval(() => { const now = Date.now(); for (const [k, v] of credCache) if (!inRetryWindow(now, v.at + CRED_CACHE_MS, CRED_CACHE_MS)) credCache.delete(k); }, 60_000).unref?.();   // 역행해도 비운다

// ── 점검 스케줄(중앙 배포) + 실행 + outbox ──
const SCHEDULE_FILE = path.join(CONFIG_DIR, `rma-schedule-${INSTANCE}.json`);
const OUTBOX_FILE = path.join(CONFIG_DIR, `rma-outbox-${INSTANCE}.json`);
const OUTBOX_MAX = 5000;
let schedule = { version: 0, assignKey: '', tests: [] };
let outbox = [];
const nextRun = new Map();   // testId → 다음 실행 시각
const running = new Set();

function loadJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function saveJson(file, data) { try { const tmp = `${file}.tmp`; fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 }); fs.renameSync(tmp, file); } catch (e) { log(`파일 저장 실패 ${path.basename(file)}: ${e.message}`); } }

export function testAllowed(id, policy = POLICY) {
  if ((policy.disabledTests || []).includes(id) || runtime.remoteDisabledTests.includes(id)) return false;
  const en = policy.enabledTests || [];
  return !en.length || en.includes('*') || en.includes(id);
}

/**
 * 결정(56~75 남긴 것) 64 F7 — 점검 스케줄 항목의 서명 판정(script · ssh 만). 이 엣지에 RMA_PASSWORD 가 있으면 서명이 없거나 틀린 항목은
 *   실행하지 않는다(runOne 이 unknown 으로 회신 — 사유가 중앙 점검 상태에 그대로 보인다). 비밀번호가 없으면 예전처럼(판정 없음).
 *   fresh — 중앙에서 막 받은 스케줄(서명 시각 창 ±10분도 본다). 파일 보관본(기동)은 창을 다시 보지 않고 HMAC 만 다시 보며,
 *   받을 때 남긴 판정(sigIssue)은 그대로 이어 간다(창 밖으로 거부된 재전송이 재시작으로 살아나지 않게).
 * @returns {string} 사유('' = 실행 가능)
 */
export function scheduleSigIssue(t, { fresh = true, now = Date.now(), password = PASSWORD, agent = AGENT, instance = INSTANCE } = {}) {
  if (!password || !t || !scheduleSignRequired(t.test)) return '';
  if (!fresh && t.sigIssue) return String(t.sigIssue).slice(0, 300);
  // 반증 G1a: 서명 대상의 인스턴스는 중앙 rma-poll 이 이 엣지의 instance 를 읽는 규칙과 같게(scheduleSignInstance).
  const v = verifyScheduleItem(password, agent, t, { now, checkWindow: fresh, instance: scheduleSignInstance(instance) });
  return v.ok ? '' : v.reason;
}

/** 중앙 스케줄 적용(버전이 다를 때만 호출됨). 지터: 첫 실행을 주기 안에 분산해 동시 폭주 방지. */
export function applySchedule(sch, { fresh = true, now = Date.now(), password = PASSWORD } = {}) {
  if (!sch || typeof sch !== 'object') return;
  // 64 F7: 받은 항목의 sigIssue 는 믿지 않는다(fresh 면 다시 판정) — 판정 결과만 항목에 붙여 보관한다.
  const tests = (Array.isArray(sch.tests) ? sch.tests : []).filter((t) => t && t.id && t.test).slice(0, 500).map((t) => {
    const { sigIssue: prevIssue, ...rest } = t;
    const issue = scheduleSigIssue(fresh ? rest : { ...rest, sigIssue: prevIssue }, { fresh, now, password });
    return issue ? { ...rest, sigIssue: issue } : rest;
  });
  // 64 F7: 파일 보관본에 서명이 필요한 항목이 있으면 assignKey 를 비워 첫 폴에서 중앙 사본을 한 번 다시 받는다(그때 시각 창까지 다시 본다 —
  //   비밀번호를 바꾼 뒤 재시작했거나 받을 때 거부된 항목도 새 서명으로 다시 판정된다).
  const refetch = !fresh && !!password && tests.some((t) => scheduleSignRequired(t.test));
  // 반증(결정 G1a): 서명 시각 창(±10분) 밖으로만 거부된 항목은 assignKey 가 중앙과 같아 다시 내려오지 않았다 — 시계를 맞춰도 재시작 전까지
  //   그 점검이 영원히 멈췄다(보류에 시한 없음 — 재현). SKEW_MS 뒤 첫 폴에서 한 번 다시 받는다(scheduleAssignKeyForPoll). HMAC 은 맞는 항목만 —
  //   서명 없음 · 불일치는 중앙 비밀번호를 고치면 assignKey(:k 지문)가 바뀌어 다시 내려간다.
  const windowOnly = fresh && !!password && tests.some((t) => t.sigIssue && verifyScheduleItem(password, AGENT, t, { now, checkWindow: false, instance: scheduleSignInstance(INSTANCE) }).ok);
  schedule = { version: Number(sch.version) || 0, assignKey: refetch ? '' : String(sch.assignKey || ''), tests, refetchAt: windowOnly ? now + SKEW_MS : 0 }; leftover = [];
  const ids = new Set(tests.map((t) => t.id));
  for (const id of [...nextRun.keys()]) if (!ids.has(id)) nextRun.delete(id);
  for (const t of tests) if (!nextRun.has(t.id)) nextRun.set(t.id, Date.now() + Math.floor(Math.random() * Math.min(30_000, (Number(t.intervalSec) || 300) * 1000)));
  saveJson(SCHEDULE_FILE, { ...schedule, assignKey: String(sch.assignKey || '') });
  const rejected = tests.filter((t) => t.sigIssue).length;
  log(`점검 스케줄 적용 v${schedule.version} — ${tests.length}개${rejected ? ` (서명 없음/불일치로 실행하지 않는 외부 스크립트 · SSH 점검 ${rejected}개)` : ''}`);
}

function pushOutbox(r) {
  outbox.push(r);
  if (outbox.length > OUTBOX_MAX) outbox.splice(0, outbox.length - OUTBOX_MAX);
}

/*
 * 동시 점검 칸(v3.123) — 같은 계정의 앞선 SSH 로그인을 기다리는 점검은 그동안 칸을 내놓고, 접속하러 갈 때 다시 받는다. 쥐고 기다리면 답이 없는 서버 · 로그인이 느린 서버의 점검들이
 *   칸을 다 차지해 다른 서버의 점검이 밀린다(재현 — 답이 없는 서버의 점검 여섯: 다른 서버의 점검이 15초 → 25초). 함께 도는 수(칸을 쥔 것)는 늘 상한 안이다.
 */
let parked = 0;        // 돌고 있는 점검 가운데 칸을 내놓은 것
const lane = [];       // 칸을 다시 받으려고 줄 선 것(먼저 온 것부터)
let leftover = [];     // 이번 틱에 칸이 없어 시작하지 못한 점검 — 내놓은 칸은 다음 틱(5초)을 기다리지 않고 이것이 받는다
const freeSlots = () => Math.max(0, runtime.testConcurrency - (running.size - parked));
const nextInLane = () => { while (lane.length && freeSlots()) { parked -= 1; lane.shift()(); } };
async function park(wait) {
  parked += 1; nextInLane();
  while (leftover.length && freeSlots()) runOne(leftover.shift());
  await wait;
  await new Promise((go) => { lane.push(go); nextInLane(); });
}

async function runOne(t) {
  if (running.has(t.id)) return;
  running.add(t.id);
  const t0 = Date.now();
  try {
    let r;
    if (!testAllowed(t.test)) r = { status: 'unknown', reply: `이 엣지에서 허용되지 않은 점검(${t.test}) — RMA_ENABLED_TESTS/RMA_DISABLED_TESTS`, durationMs: 0 };
    // 결정(56~75) 64 F7: 서명 없음/불일치(applySchedule 판정) — 실행하지 않고 사유를 회신한다.
    else if (t.sigIssue) { r = { status: 'unknown', reply: String(t.sigIssue), durationMs: 0 }; auditFail({ kind: 'test', id: t.id, test: t.test, reason: 'schedule-signature' }); }
    else {
      const b = buildTest(t.test, t.args || {});
      r = b.ok ? await runTest(b, { fileRoots: POLICY.fileRoots, allowCustom: ALLOW_CUSTOM, resolveCreds, allowSsh: POLICY.allowSsh, sshTargets: POLICY.sshTargets, sshTest: SSH_TEST_OK, credCacheMs: CRED_CACHE_MS, park }) : { status: 'unknown', reply: b.issue, durationMs: 0 };
      if (r.sshRejected) { forgetCreds(b.args.credentialId, b.args.host); log(`SSH 점검 ${t.id} — ${b.args.host}:${b.args.port} 로그인이 거부되어 이 자격의 예약 로그인을 멈춥니다(저장 계정을 고치면 자동으로 다시 점검)`); }
    }
    stats.testsRun++; if (r.status === 'bad' || r.status === 'unknown') stats.testsFailed++;
    pushOutbox({ id: t.id, test: t.test, name: t.name || '', status: r.status, reply: r.reply, value: r.value ?? null, at: Date.now(), durationMs: r.durationMs, instance: INSTANCE });
  } catch (e) {
    pushOutbox({ id: t.id, test: t.test, name: t.name || '', status: 'unknown', reply: `실행 오류: ${e.message}`, value: null, at: Date.now(), durationMs: Date.now() - t0, instance: INSTANCE });
  } finally {
    running.delete(t.id);
    nextRun.set(t.id, Date.now() + Math.max(30, Number(t.intervalSec) || 300) * 1000);
    nextInLane();
  }
}

/** 기한이 된 점검을 동시성 상한 안에서 실행(HostMonitor 'Do not start more than N tests' 대응). */
export async function tickSchedule(now = Date.now()) {
  const due = schedule.tests.filter((t) => t.enabled !== false && (nextRun.get(t.id) || 0) <= now && !running.has(t.id));
  const slots = freeSlots(); leftover = due.slice(slots);
  await Promise.all(due.slice(0, slots).map((t) => runOne(t)));
  return { due: due.length, started: Math.min(due.length, slots) };
}

// ── 무연결 알림 명령(HostMonitor 'Alerts' 대응 — 현장 셸 명령, portal.env 에서만 설정) ──
const OFFLINE_MIN = envPositive(env.RMA_OFFLINE_MINUTES, 0, { int: false });   // 0 · 빈 값 = 사용 안 함(의미 — 기본값 0) · 102회차: 음수 · Infinity 도 0
let lastContact = Date.now();
let offlineFired = false;
async function offlineCheck() {
  if (!OFFLINE_MIN) return;
  const mins = (Date.now() - lastContact) / 60_000;
  if (mins >= OFFLINE_MIN && !offlineFired) {
    offlineFired = true;
    let cmd = env.RMA_OFFLINE_CMD_FAIL || '';
    if (env.RMA_OFFLINE_PING_HOST) {
      const p = await runCommand({ argv: ['ping', '-n', '-c', '2', '-W', '2', env.RMA_OFFLINE_PING_HOST], timeoutMs: 15_000 });
      cmd = p.ok ? (env.RMA_OFFLINE_CMD_OK || '') : (env.RMA_OFFLINE_CMD_FAIL || '');
      log(`중앙 무연결 ${Math.round(mins)}분 — ping ${env.RMA_OFFLINE_PING_HOST}: ${p.ok ? '응답' : '무응답'}`);
    }
    if (cmd) { const r = await runCommand({ shell: cmd, timeoutMs: 60_000 }); log(`무연결 명령 실행: exit ${r.exitCode}`); auditFail({ kind: 'offline-alert', mins: Math.round(mins), exitCode: r.exitCode }); }
  }
}
async function onContact() {
  lastContact = Date.now();
  if (offlineFired) {
    offlineFired = false;
    if (env.RMA_RESTORE_CMD) { const r = await runCommand({ shell: env.RMA_RESTORE_CMD, timeoutMs: 60_000 }); log(`복구 명령 실행: exit ${r.exitCode}`); }
  }
}

function applyRemoteConfig(cfg) {
  if (!REMOTE_MANAGE || !cfg || typeof cfg !== 'object') return;
  if (cfg.longpollMs) runtime.longpollMs = Math.min(55_000, Math.max(5_000, Number(cfg.longpollMs) || runtime.longpollMs));
  if (cfg.testConcurrency) runtime.testConcurrency = Math.max(1, Math.min(16, Number(cfg.testConcurrency) || runtime.testConcurrency));
  if (Array.isArray(cfg.disabledTests)) runtime.remoteDisabledTests = cfg.disabledTests.map(String).slice(0, 200); // 축소만 — 허용 확대는 불가
}

let lastRefused = null; // v2.607 RECENT2607-05: 중앙이 인스턴스 상한으로 거절한 마지막 기록 { at, reason }

/** 테스트·진단용 — 연락·거절 상태. */
export function rmaContactState() { return { lastContact, offlineFired, lastRefused }; }
/** 테스트용 — 적용된 스케줄 · 미전송 결과(64 F7 서명 판정 확인). */
export const _scheduleForTest = () => schedule;
export const _outboxForTest = () => outbox.slice();

/** 폴 본문의 assignKey — 시각 창 밖 거부 뒤 재요청 시각이 지났으면 '' (중앙이 스케줄을 새 서명으로 다시 내려보낸다). */
export function scheduleAssignKeyForPoll(now = Date.now()) {
  return schedule.refetchAt && now >= schedule.refetchAt ? '' : schedule.assignKey;
}

export async function pollOnce() {
  const batch = outbox.slice(0, 500);
  const r = await resilientFetch(`${CENTRAL_URL}/api/central/rma-poll`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ agent: AGENT, instance: INSTANCE, info: info(), wait: runtime.longpollMs, results: batch, scheduleVersion: schedule.version, assignKey: scheduleAssignKeyForPoll() }),
    timeoutMs: runtime.longpollMs + 15_000, retries: 0,
  });
  if (r.status === 403 || r.status === 404) {
    let j = null; try { j = await r.json(); } catch { /* */ }
    const reason = String(j?.reason || '').slice(0, 300);
    // v2.607(감사 RECENT2607-05): v2.606 이 인스턴스 상한 거절을 403 + refused:true 로 바꾸자, 중앙에 **실제로 닿고 있는** 인스턴스가
    //   onContact 를 부르지 못해 RMA_OFFLINE_MINUTES 뒤 현장 무연결 명령(RMA_OFFLINE_CMD_*)을 실행했다. refused 는 '연결됨 · 작업 없음'
    //   이다 — 연락 시각을 갱신하고, 오류로 던져 main 루프가 백오프하게 한다(즉시 재폴하지 않게).
    if (r.status === 403 && j?.refused === true) {
      await onContact();
      lastRefused = { at: Date.now(), reason };
      throw Object.assign(new Error(`중앙이 이 인스턴스를 받지 않았습니다(연결됨 · 작업 없음)${reason ? ` — ${reason}` : ''}`), { refused: true });
    }
    throw new Error(`중앙 거부 HTTP ${r.status}${reason ? ` — ${reason}` : ''}`);
  }
  // v2.632(감사 AX1-2632-01): 중앙 스케줄 파일을 못 읽은 503(settingsUnreadable)은 **중앙에 닿은** 응답이다 — 하트비트는 이미
  //   기록됐다. 연락 시각을 갱신하지 않으면 RMA_OFFLINE_MINUTES 뒤 현장 무연결 명령을 실행했다(v2.607 refused 와 같은 결함).
  //   연락은 갱신하고, 오류로 던져 main 루프가 백오프하게 한다. outbox·스케줄은 그대로 둔다(중앙이 결과를 받지 않았다).
  if (r.status === 503) {
    let j = null; try { j = await r.json(); } catch { /* */ }
    if (j?.reason === 'settingsUnreadable') {
      await onContact();
      const detail = String(j?.detail || '').slice(0, 300);
      lastRefused = { at: Date.now(), reason: `settingsUnreadable${detail ? ` — ${detail}` : ''}` };
      throw Object.assign(new Error(`중앙이 RMA 스케줄 파일을 읽지 못했습니다(연결됨 · 결과 보류)${detail ? ` — ${detail}` : ''}`), { settingsUnreadable: true });
    }
    throw new Error('HTTP 503');
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const body = await r.json();
  await onContact();
  lastRefused = null;
  // v2.590 P17: 보낸 항목만 **정체성으로** 지운다. 앞에서 batch 개수만큼 자르면, 폴(최대 55초) 도중 상한(OUTBOX_MAX)에
  // 걸려 pushOutbox 가 앞을 잘라낸 경우 **보내지 않은 결과**가 대신 잘려 조용히 사라졌다.
  if (batch.length) { const sent = new Set(batch); outbox = outbox.filter((x) => !sent.has(x)); saveJson(OUTBOX_FILE, outbox); }
  if (body.schedule) applySchedule(body.schedule);
  if (body.config) applyRemoteConfig(body.config);
  for (const job of body.jobs || []) {
    busy = true;
    const t0 = Date.now();
    log(`실행 reqId=${job.reqId} cmd=${job.cmd}`);
    let result;
    try { result = await handleJob(job); } catch (e) { result = { ok: false, reason: e.message }; }
    busy = false;
    log(`완료 reqId=${job.reqId} ok=${result.ok}${result.reason ? ` (${result.reason})` : ''} ${Date.now() - t0}ms`);
    await postResult(job.reqId, result);
    if (restartAfterPost) { log('RMA 재시작 요청 — 3초 뒤 종료(systemd 재기동)'); setTimeout(() => process.exit(0), 3000); }
  }
}

async function main() {
  if (!CENTRAL_URL) { console.error('[rma] CENTRAL_URL 이 비어 있습니다 — portal.env 에 중앙 주소를 설정하세요.'); process.exit(2); }
  if (!TOKEN) { console.error('[rma] CENTRAL_TOKEN/EDGE_TOKEN 이 비어 있습니다 — 이 엣지의 개별 토큰을 설정하세요.'); process.exit(2); }
  log(`시작 agent=${AGENT} instance=${INSTANCE} priority=${PRIORITY} central=${CENTRAL_URL} version=${VERSION} signed=${!!PASSWORD} custom=${ALLOW_CUSTOM} remoteManage=${REMOTE_MANAGE} longpoll=${runtime.longpollMs}ms`);
  if (!PASSWORD) log('⚠ RMA_PASSWORD 미설정 — 서명 없는 명령을 실행합니다. 중앙 토큰만이 방어선이므로 비밀번호 설정을 권장합니다.');
  // 재시작 후에도 스케줄·미전송 결과를 이어간다(Active RMA 의 결과 보관).
  const savedSch = loadJson(SCHEDULE_FILE, null);
  if (savedSch?.tests) { applySchedule(savedSch, { fresh: false }); }
  outbox = (loadJson(OUTBOX_FILE, []) || []).slice(-OUTBOX_MAX);
  if (outbox.length) log(`미전송 점검 결과 ${outbox.length}건 복원`);
  // 점검 틱(5초) — 폴 루프와 독립(중앙 불통이어도 점검은 계속 돌고 결과는 outbox 에 쌓인다)
  const tick = setInterval(() => { tickSchedule().catch(() => {}); offlineCheck().catch(() => {}); if (outbox.length && outbox.length % 50 === 0) saveJson(OUTBOX_FILE, outbox); }, 5000);
  tick.unref?.();
  let backoff = 2_000;
  while (!stopping) {
    try { await pollOnce(); backoff = 2_000; }
    catch (e) {
      log(`폴링 실패: ${e.message} — ${Math.round(backoff / 1000)}초 후 재시도`);
      if (outbox.length) saveJson(OUTBOX_FILE, outbox);
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(60_000, backoff * 2);
    }
  }
}

if (isMainModule(import.meta)) {
  const shutdown = () => { stopping = true; if (outbox.length) saveJson(OUTBOX_FILE, outbox); log('종료'); setTimeout(() => process.exit(0), 200).unref?.(); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', () => { stopping = true; process.exit(0); });
  main().catch((e) => { console.error('[rma] 치명적 오류', e); process.exit(1); });
}
