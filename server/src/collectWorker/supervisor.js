/**
 * collectWorker/supervisor.js — 수집 작업자 프로세스의 감독(포탈 안 — 설계 docs/design/multi-process §4-2 · 2026-12-16 사용자 결정 '포탈이 직접 띄우고 감시').
 *
 * 포탈이 `fork` 로 작업자를 띄우고 통로(IPC)로 일을 맡긴다. 이 모듈이 지키는 것(되돌리지 말 것):
 *  - **작업자가 죽어도 포탈은 산다.** 맡긴 일은 `WorkerGoneError` 로 실패하고(그 대상의 값은 '오래됨' 으로 남는다) 작업자는 다시 뜬다
 *    (2초부터 두 배 · 최대 60초 · 5분 넘게 돌았으면 처음부터 — ossec/supervisor.js 와 같은 관례).
 *  - **계속 죽으면 멈춘다(안전 복귀).** HALT_WINDOW_MS 안에 HALT_AFTER 번, 또는 긴 창(HALT_LONG_WINDOW_MS) 안에 HALT_LONG_AFTER 번 끝나면 다시 띄우지 않고 'halted' — 일을 맡기려는 쪽은
 *    `WorkerUnavailableError` 를 받고 포탈 안 수집으로 되돌아간다. 사람이 `resume()`(화면의 '다시 시도')으로만 푼다.
 *  - **걸린 작업자를 끝낸다.** 살아 있는데 응답하지 않으면(메인 스레드가 붙잡힘) PING_MS 마다 묻고 PING_MISSES 번 연속 무응답에 SIGKILL.
 *    끝날 때만 다시 띄우면 걸린 작업자는 영원히 남는다.
 *  - **포탈이 pid 를 쥔다.** '끝났다' 는 exit/close 로 확정한다(추정하지 않는다) — 같은 대상을 둘이 수집하지 않게 하는 근거.
 *  - **작업자에 비밀을 물려주지 않는다.** 환경에서 비밀 꼴(토큰 · 비밀번호 · 세션 서명 키 · 봉인 키)을 뺀다 — 수집에 필요한 자격증명은 일의 인자로만 간다.
 *  - 포탈이 끝나면 작업자도 끝난다(shutdown — SIGTERM → 기다림 → SIGKILL). 통로가 끊기면 작업자가 스스로 끝난다(child.js).
 *
 * 이 파일은 '틀' 이다 — 무엇을 작업자에 맡길지(vCenter 수집 등)는 부르는 쪽이 정한다. 설정 · 배정 · 화면은 다음 조각.
 */
import { fork as nodeFork } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PROTOCOL_V, isChildMessage, reviveError, serializeError, jsonIssue, WorkerUnavailableError, WorkerGoneError } from './protocol.js';
import { envPositive } from '../util/envNumber.js';
import { waitDrain } from '../util/waitDrain.js';

export const CHILD_PATH = fileURLToPath(new URL('./child.js', import.meta.url));
/**
 * 디스크의 앱 판(저장소 루트 package.json)을 읽는다 — 못 읽으면 null. 포탈이 뜰 때의 값(BOOT_VERSION)과 다르면 **업그레이드가 적용됐고 재시작을 기다리는 중**이다:
 * 그때 새로 띄운 작업자는 새 판의 코드로, 메모리의 옛 포탈 밑에서 돈다(재점검 운영 1 — 실측: 규약 판이 달라 준비 신호가 버려지고 15초 시한 종료가 5번 이어진 뒤 멈췄고,
 * 화면 · 로그는 '15초 안에 준비되지 않아' 만 말했다. 판은 같고 내용만 다른 조합은 시험된 적이 없다). 그 창에서는 **띄우지 않고 멈춘다**(포탈이 직접 수집 — 재시작하면 풀린다).
 */
const APP_PACKAGE_JSON = fileURLToPath(new URL('../../../package.json', import.meta.url));
export function readAppVersion(file = APP_PACKAGE_JSON) {
  try { const v = JSON.parse(fs.readFileSync(file, 'utf8'))?.version; return typeof v === 'string' && v ? v.slice(0, 40) : null; } catch { return null; }
}
const BOOT_VERSION = readAppVersion();
let _bootVersionWarned = false;
/** 포탈이 뜬 뒤 디스크의 판이 바뀌었는가 — { from, to } 또는 null(같음 · 어느 쪽이든 못 읽음). */
export function codeDriftOf(boot = BOOT_VERSION, now = readAppVersion()) { return boot && now && boot !== now ? { from: boot, to: now } : null; }
/** 작업자의 stderr 꼬리(죽은 까닭을 화면 · 멈춘 사유에 싣는다 — 재점검 운영 4: '10분 안에 5번 끝났습니다(종료 코드 1)' 만으로는 원인을 찾지 못했다). */
export const TAIL_LINES = 20;
const TAIL_LINE_MAX = 300;
/** NODE_OPTIONS 의 낱말(따옴표 값은 다루지 않는다 — 아래 childExecArgv 가 값 없는 안전한 표지만 고른다). */
export const nodeOptionTokens = (s) => (typeof s === 'string' ? s.split(/\s+/).filter(Boolean).slice(0, 64) : []);
const BACKOFF_MIN_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;
const STABLE_MS = 5 * 60_000;
export const HALT_AFTER = 5;                 // 이만큼 연달아(창 안에) 끝나면 멈춘다
export const HALT_WINDOW_MS = 10 * 60_000;
/**
 * 둘째 멈춤 기준 — **긴 창**(재점검 반증 C-2): 몇 분마다 한 번씩 죽는 작업자는 위 기준(10분 안 5번)에 걸리지 않고, 죽을 때마다의 공백(다시 띄우기 대기 최대 60초)이
 * 유예(배분 WORKER_FAULT_GRACE_MS) 안이라 '실패' 로도 올라가지 않았다(실측: 3분마다 죽으면 44분 가운데 18% 를 수집하지 못하는데 멈추지도 알리지도 않았다).
 * 이 창 안에 이만큼 끝나면 — 오래 돌다 끝난 것도 센다 — 멈춘다(포탈이 직접 수집 · 화면 · 로그 · 알림이 말한다).
 */
export const HALT_LONG_AFTER = 6;
export const HALT_LONG_WINDOW_MS = 60 * 60_000;
/** 끄기(stop)가 '끝났다' 를 기다리는 상한 — SIGKILL 뒤에도 끝남을 못 보면(죽일 수 없는 상태) 여기서 풀고 false 로 답한다(재점검 반증 E-3: 상한이 없어 수집 주기가 매달렸다). */
export const STOP_CONFIRM_MS = 5_000;
const READY_TIMEOUT_MS = 15_000;             // 띄운 뒤 'ready' 를 이만큼 기다린다(넘으면 끝내고 다시)
const RUN_READY_WAIT_MS = 10_000;            // run() 이 준비를 기다리는 기본 상한(부른 쪽이 opts.readyWaitMs 로 바꾼다 — vCenter 배분은 5초). 시험은 deps.readyWaitMs 로 넉넉히(2026-12-19)
const PING_MS = 10_000;
const PING_MISSES = 3;
const STOP_KILL_MS = 1_500;                  // 끝낼 때 SIGTERM 뒤 SIGKILL 까지
// 작업자 하나가 보내는 물음 · 알림의 상한(창마다). 정상 양은 TLS 연결 수 정도다(주기당 수십) — 넘는 것은 결함이므로 버리고(물음은 거절 = 닫힘) 센다.
export const TALK_WINDOW_MS = 10_000;
export const TALK_MAX = 1_000;   // 재점검 보안 축: 5,000 은 정상 양(연결 수 — 주기당 수십 ~ 수백)에 비해 너무 넉넉해, 상한 바로 아래로 물어 포탈을 15초 멈출 수 있었다
// 상한을 넘긴 창이 이만큼 **연달아** 이어지면 그 작업자를 끝낸다(다시 뜬다 · 계속되면 멈춘다 — 점검 S-M3: 버리기만 하면 고장 난 작업자가 통로를 계속 채운다).
export const TALK_KILL_WINDOWS = 3;
// 작업자의 콘솔 줄(stdout · stderr)을 포탈의 로그에 싣는 상한 — 줄 길이 · 창마다 줄 수. 넘는 줄은 세고 버린다(포탈의 표준 출력에는 그대로 흘린다).
const NODE_FLAG_NOISE = /^\(node:\d+\) SecurityWarning: The flag --allow-worker must be used|^\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)$/;
export const LOG_LINE_MAX = 8_192;
/** 틀 하나(콘솔 한 번의 출력)를 기다리는 상한 — 넘으면 끝 표지를 기다리지 않고 내보낸다(끝 표지가 오지 않는 출력이 메모리를 붙잡지 않게). */
const LOG_FRAME_MAX = 65_536;
export const LOG_WINDOW_MS = 10_000;
export const LOG_MAX_LINES = 400;
// 작업자 한 개의 힙 상한(MB). 넘으면 그 작업자만 끝나고 다시 뜬다(포탈은 영향 없음).
export const WORKER_HEAP_MB = Math.min(8_192, Math.max(256, envPositive(process.env.COLLECT_WORKER_HEAP_MB, 1_024, { max: 8_192 })));

/** 환경에서 빼는 이름(비밀 꼴). 값이 아니라 이름으로 가린다 — 목록에 없는 새 비밀도 꼴이 같으면 빠진다. */
const SECRET_NAME = /(^|_)(SECRET|SECRETS|TOKEN|TOKENS|PASSWORD|PASSWD|PASS|PASSPHRASE|CREDENTIAL|CREDENTIALS)(_|$)|(^|_)KEY$|^SECRETS_KEY$/i;
/** 이름은 비밀 꼴이 아니지만 **값 안에** 비밀이 든 것(점검 S-L3): UPGRADE_EDGES 는 JSON 목록에 엣지 관리자 토큰이 들어 있다. */
const SECRET_VALUE_NAMES = new Set(['UPGRADE_EDGES']);
/** 작업자 한 개의 SOAP 해석 스레드 수(포탈 기본은 코어에서 최대 4 — 작업자마다 그만큼이면 16코어 · 작업자 4개에 스레드 16개가 된다: 점검 P-D5). 운영자가 정했으면 그 값. */
export const WORKER_SOAP_PARSE_WORKERS = '2';
/**
 * 작업자에 넘길 환경. 수집 설정(시한 · 동시 수 · TLS 신뢰 · 프록시 등)은 포탈과 같아야 결과가 같으므로 물려주되, **비밀 꼴 이름은 뺀다**
 * (AUTH_SECRET · *_TOKEN · *_PASSWORD · SECRETS_KEY · *_KEY — 파일 경로를 가리키는 *_KEY_FILE 은 남는다). 진단 포트를 여는 NODE_OPTIONS 도 넘기지 않는다.
 * ⚠ 이것은 **위생이지 격리가 아니다** — 작업자는 포탈과 같은 계정으로 돌아 `/proc/<부모 pid>/environ` 과 설정 폴더를 읽을 수 있다. 막는 것은
 *   '작업자 안의 코드가 무심코 환경을 로그 · 오류에 싣는' 경로다. 작업자를 신뢰 경계 밖으로 보려면 다른 계정 · 네임스페이스가 필요하다(이 단계의 범위 밖).
 */
export function childEnv(env = process.env, { name = 'worker', testTasks = false } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== 'string' || SECRET_NAME.test(k) || SECRET_VALUE_NAMES.has(k.toUpperCase()) || k === 'NODE_OPTIONS' || k === 'NODE_CHANNEL_FD' || k === 'NODE_CHANNEL_SERIALIZATION_MODE') continue;
    out[k] = v;
  }
  if (out.SOAP_PARSE_WORKERS == null) out.SOAP_PARSE_WORKERS = WORKER_SOAP_PARSE_WORKERS;
  out.COLLECT_WORKER = '1';                  // 이 프로세스가 수집 작업자라는 표지(쓰기 금지 판정 · 로그)
  out.COLLECT_WORKER_NAME = String(name).slice(0, 32);
  if (testTasks) out.COLLECT_WORKER_TEST_TASKS = '1'; else delete out.COLLECT_WORKER_TEST_TASKS;
  return out;
}
/** 작업자의 node 인자 — 부모의 실험 기능 표지만 물려주고(--experimental-sqlite 등) 진단 포트(--inspect*)는 물려주지 않는다. 힙 상한을 건다. */
export function childExecArgv(parentArgv = process.execArgv, heapMb = WORKER_HEAP_MB, allowed = process.allowedNodeEnvironmentFlags) {
  // 물려주는 것: 값 없는 실험 기능 표지(--experimental-sqlite 등) · 경고 끄기. **코드를 싣는 표지는 물려주지 않는다**(--experimental-loader · --import · --require 류 — 포탈에 붙인
  //   계측 · 로더가 작업자 안에서 돌면 쓰기 금지 · 통로 규약 밖의 코드가 실린다 — 재점검 보안 축). 값을 받는 실험 표지(=)도 뺀다.
  //   값을 띄어 받는 실험 표지(`--experimental-default-type module`)는 표지만 넘어가면 작업자가 'requires an argument' 로 뜨지 못한다(재확인 보안 N5) — 뒤 낱말이 표지 꼴이 아니면 버린다.
  const bare = (a) => /^--experimental-[a-z0-9-]+$/.test(a) && !/loader|import|require|permission/.test(a);
  const keep = [...new Set(parentArgv.filter((a, i) => (bare(a) && !(parentArgv[i + 1] != null && !String(parentArgv[i + 1]).startsWith('-'))) || /^--no-warnings$/.test(a) || /^--disable-warning=[A-Za-z0-9_-]+$/.test(a)))];
  return [...keep, ...permissionArgv(allowed), `--max-old-space-size=${heapMb}`];
}
/**
 * 작업자의 **프로세스 수준 쓰기 금지**(Node 권한 모델). 읽기는 전부 허용(코드 · 설정 · CA 묶음), 쓰기 허용은 주지 않는다 — 작업자 안의 어떤 코드가
 * fs 로 쓰려 해도(직접 `fs.writeFileSync` · append · mkdir · rename · unlink) `ERR_ACCESS_DENIED` 다. 자식 프로세스 실행도 막힌다(허용하지 않음).
 * 스레드는 허용한다(`--allow-worker` — SOAP 해석 풀 util/soapParsePool.js 가 쓴다 · 스레드도 같은 금지를 물려받는다).
 * 실측(Node 22.23.5): 네트워크는 그대로 · `node:sqlite` 는 **막지 않는다** — 그래서 안쪽 방어선(util/workerMode.js refuseWorkerWrite · util/sqliteOpen.js)이 따로 있다.
 * 표지가 없는 Node(22.13 미만은 `--experimental-permission`, 그것도 없으면 없음)에서는 있는 것만 쓴다 — 모르는 표지를 주면 작업자가 뜨지 못한다.
 */
export function permissionArgv(allowed = process.allowedNodeEnvironmentFlags) {
  const has = (f) => { try { return allowed.has(f); } catch { return false; } };
  const flag = has('--permission') ? '--permission' : has('--experimental-permission') ? '--experimental-permission' : null;
  if (!flag || !has('--allow-fs-read') || !has('--allow-worker')) return [];
  return [flag, '--allow-fs-read=*', '--allow-worker'];
}
export function nextBackoff(prev) { return Math.min(BACKOFF_MAX_MS, Math.max(BACKOFF_MIN_MS, prev ? prev * 2 : BACKOFF_MIN_MS)); }

const REAL_DEPS = () => ({
  fork: nodeFork, now: () => Date.now(), setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, log: console, env: process.env, execArgv: process.execArgv,
  childPath: CHILD_PATH, readyTimeoutMs: READY_TIMEOUT_MS, readyWaitMs: RUN_READY_WAIT_MS, pingMs: PING_MS, pingMisses: PING_MISSES, stopKillMs: STOP_KILL_MS,
  backoffMinMs: BACKOFF_MIN_MS, haltAfter: HALT_AFTER, haltWindowMs: HALT_WINDOW_MS, stableMs: STABLE_MS, testTasks: false,
  haltLongAfter: HALT_LONG_AFTER, haltLongWindowMs: HALT_LONG_WINDOW_MS, stopConfirmMs: STOP_CONFIRM_MS,
  // 작업자의 물음 · 알림을 처리하는 곳(포탈 쪽 등록부). 처음 올 때 싣는다 — 이 '틀' 이 판정 모듈(장비 신뢰 · 감사 로그)을 미리 끌어오지 않게.
  onAsk: async (kind, payload, ctx) => (await notesModule()).answerWorkerAsk(kind, payload, ctx),
  onNote: async (kind, payload, ctx) => (await notesModule()).handleWorkerNote(kind, payload, ctx),
  talkWindowMs: TALK_WINDOW_MS, talkMax: TALK_MAX, talkKillWindows: TALK_KILL_WINDOWS,
  // 작업자의 콘솔 줄 → 포탈의 로그 버퍼(실시간 로그 · 로그 분석 · 엣지 로그가 읽는 곳 — 점검 P-M2: stdio 를 그대로 물려주면 표준 출력에만 가고 버퍼에는 없었다).
  onLog: (level, line) => { logModule().then((m) => m.pushLog(level, line), () => {}); },
  // 포탈의 표준 출력으로 그대로 흘린다. 출력이 밀리면(느린 소비자) 작업자 쪽 읽기를 멈췄다가 비워지면 잇는다 — 멈추지 않으면 밀린 글이 포탈 메모리에 쌓인다(재점검: 100MB 에 RSS +143MB).
  //   대기는 **출력(out)마다 하나**다(공용 util/waitDrain — 끊김에도 풀리고 건 리스너를 모두 뗀다): 멈춘 스트림들을 모아 두었다가 비워지면 함께 푼다. 스트림마다 · 틀마다 drain 을
  //   걸면 죽은 작업자의 스트림마다 리스너가 남는다(재확인 동시성 추정 — 11개째에 Node 경고). ⚠ 멈춘 스트림은 EOF 를 읽지 못해 'close' 가 오지 않는다 —
  //   그래서 stop() 은 'exit' 로도 풀린다(재점검 동시성 확정 1: 포탈 출력이 밀린 채 끄면 끄기가 풀리지 않아 수집 전체가 섰다).
  echo: (which, text, src) => {
    const out = which === 'stderr' ? process.stderr : process.stdout;
    let ok = true;
    try { ok = out.write(text); } catch { return; }
    if (ok === false && typeof src?.pause === 'function') holdUntilDrain(out, src);
  },
  // 앱 판을 못 읽으면(루트 package.json 없음 · 읽기 오류) 판 확인은 조용히 꺼진다 — 한 번은 말한다(재확인 동시성 추정: 사본에서 실제로 꺼져 있었다).
  codeDrift: () => {
    if (BOOT_VERSION == null && !_bootVersionWarned) { _bootVersionWarned = true; console.warn('[collect-worker] 앱 판(루트 package.json)을 읽지 못해 업그레이드 적용 뒤의 판 확인을 하지 않습니다 — 업그레이드를 적용했으면 포탈을 곧바로 재시작하세요'); }
    return codeDriftOf();
  },
  logWindowMs: LOG_WINDOW_MS, logMaxLines: LOG_MAX_LINES, allowedFlags: undefined,
});
/** 출력이 밀린 동안 멈춰 둔 작업자 스트림(out → Set) — 비워지면 함께 푼다. */
const _held = new Map();
function holdUntilDrain(out, src) {
  let set = _held.get(out);
  if (!set) {
    set = new Set(); _held.set(out, set);
    const mine = set;
    waitDrain(out).then(() => { if (_held.get(out) === mine) _held.delete(out); for (const x of mine) { try { x.resume(); } catch { /* 끝남 */ } } });
  }
  if (!set.has(src)) { set.add(src); src.pause(); }
}
/** 시험용 — 출력 역압의 묶음 대기(시험이 가짜 출력 · 가짜 스트림으로 부른다). */
export const _holdUntilDrainForTest = holdUntilDrain;
let _logModule = null;
const logModule = () => (_logModule ||= import('../logbuffer.js'));
let _notesModule = null;
const notesModule = () => (_notesModule ||= import('./notes.js'));

/**
 * 감독 하나를 만든다(포탈에는 하나 — 아래 `supervisor`). 시험은 deps 로 시계 · 간격 · fork 를 바꾼다.
 * 작업자 상태: starting(띄우는 중) → ready(일 받음) → backoff(끝남 — 다시 띄우기 대기) → halted(계속 죽어 멈춤) · stopped(내가 끔).
 */
export function createSupervisor(over = {}) {
  const deps = { ...REAL_DEPS(), ...over };
  const workers = new Map();   // name → w
  let seq = 0;
  let shuttingDown = false;
  let permWarned = false;

  const mk = (name) => ({
    name, state: 'stopped', want: false, child: null, pid: null, starts: 0, restarts: 0, exits: [], exitsLong: [], lastExit: null, lastStartAt: null, readyAt: null,
    backoff: 0, timer: null, readyTimer: null, pingTimer: null, pingId: 0, misses: 0, lastPongAt: null, stats: null, prevCpu: null, cpuPct: null,
    inflight: new Map(), waiters: [], haltedAt: null, haltReason: '', tasks: [],
    asks: 0, notes: 0, talkDropped: 0, talkAt: 0, talkN: 0, talkWarned: false, talkOverRun: 0, noteTail: Promise.resolve(),
    stopping: null, logAt: 0, logN: 0, logDropped: 0, permission: null, nextStartAt: null, tail: [], exitTail: null, oom: false, exitOom: false,
  });
  /** 사람이 풀 때까지(또는 포탈 재시작까지) 띄우지 않는다 — 일을 맡기려는 쪽은 'halted' 를 받고 포탈 안 수집으로 되돌아간다. */
  //   kind — 'deaths'(계속 죽음 — 사람의 '다시 시도' 로 푼다) · 'version'(판이 다름 — 포탈 재시작으로만 풀린다: '다시 시도' 를 권하지 않는다).
  const haltWith = (w, reason, kind = 'deaths') => {
    w.state = 'halted'; w.haltedAt = deps.now(); w.haltReason = String(reason).slice(0, 400); w.haltKind = kind; w.haltTail = [...(w.exitTail || w.tail)];
    flushWaiters(w, new WorkerUnavailableError(`수집 작업자 ${w.name}: 멈춰 있습니다 — ${w.haltReason}`, w.name, 'halted'));
  };
  /** 끝난 까닭의 실마리(stderr 꼬리에서) — 힙 부족이면 조치를 말한다. */
  //   **마지막으로 끝난 그 실행**이 Node 의 치명 오류 줄(틀 없는 출력)로 힙 부족을 말했을 때만(재확인 반증 N-1: 꼬리를 다시 뜰 때 비우지 않고 일상 경고 줄까지 훑어, 장비가 준 글에
  //   'Allocation failed' 가 있으면 SIGKILL 로 죽어도 힙 부족이라 안내했다 — 그 글이 알림 · 엣지 상태로 나갔다).
  const tailHint = (w) => (w.exitOom ? ` — 메모리(힙) 부족으로 끝났습니다: 환경 변수 COLLECT_WORKER_HEAP_MB(지금 ${WORKER_HEAP_MB})를 올리거나, 작업자 수를 늘린 뒤 ‘다시 배정’ 으로 vCenter 를 나누세요` : '');
  /**
   * 통로로 보낸다 — **콜백을 준다**(점검 C1): 콜백 없이 보내다 실패하면(통로가 닫힘 — 작업자가 방금 죽음) Node 는 던지지 않고 ChildProcess 에 'error' 이벤트를 낸다.
   * 듣는 곳이 없으면 그 이벤트가 포탈의 uncaughtException 이 된다(try/catch 로는 잡히지 않는다). 실패는 onErr 로 돌려준다.
   */
  const sendTo = (child, msg, onErr = null) => {
    try { child.send(msg, (e) => { if (e) onErr?.(e); }); return true; } catch (e) { onErr?.(e); return false; }
  };
  const clearT = (w, k) => { if (w[k]) { (k === 'pingTimer' ? deps.clearInterval : deps.clearTimeout)(w[k]); w[k] = null; } };
  const unref = (t) => { t?.unref?.(); return t; };

  function failInflight(w, mkErr) {
    for (const [, p] of w.inflight) { p.cleanup(); p.reject(mkErr()); }
    w.inflight.clear();
  }
  function flushWaiters(w, err0) {
    // 포탈이 끝나는 중에는 어떤 길로도 '끝난 것이 확정(꺼짐 · 멈춤)' 으로 답하지 않는다 — 부른 쪽이 곧 버려질 직접 수집을 시작한다(재확인 동시성 3의 남은 구멍: 다시 띄우기 대기 중 ·
    //   상한의 떼어 내기 · 종료 중 판 다른 ready 세 곳). not-ready = 이 주기의 실패.
    const err = shuttingDown && err0 && err0.state && err0.state !== 'not-ready' ? new WorkerUnavailableError(`수집 작업자 ${w.name}: 포탈이 끝나는 중입니다`, w.name, 'not-ready') : err0;
    const list = w.waiters; w.waiters = [];
    for (const x of list) { deps.clearTimeout(x.timer); if (err) x.reject(err); else x.resolve(); }
  }

  function spawn(w) {
    if (shuttingDown || !w.want || w.child) return;
    clearT(w, 'timer');
    // 포탈이 뜬 뒤 디스크의 판이 바뀌었으면(업그레이드 적용 · 재시작 대기) 띄우지 않는다 — readAppVersion 머리말.
    let drift = null;
    try { drift = deps.codeDrift?.() || null; } catch { drift = null; }
    if (drift) {
      const why = `포탈 코드가 디스크에서 바뀌었습니다(v${drift.from} → v${drift.to} — 업그레이드가 적용됐고 재시작을 기다리는 중) — 포탈이 재시작하면 작업자가 다시 뜹니다`;
      deps.log.warn?.(`[collect-worker] ${w.name}: 띄우지 않습니다 — ${why}. 그때까지 이 작업자의 대상은 포탈이 직접 수집합니다`);
      haltWith(w, why, 'version');
      return;
    }
    let child;
    try {
      // 명령줄뿐 아니라 NODE_OPTIONS 의 **안전한 표지**도 물려준다(단위 파일은 표지를 NODE_OPTIONS 로만 준다 — 재점검 운영 7: 작업자가 --experimental-sqlite 없이 떴다).
      //   NODE_OPTIONS 자체는 물려주지 않는다(childEnv — 진단 포트 · 로더). 고르는 규칙은 childExecArgv 하나다.
      const argv = childExecArgv([...deps.execArgv, ...nodeOptionTokens(deps.env?.NODE_OPTIONS)], WORKER_HEAP_MB, deps.allowedFlags ?? process.allowedNodeEnvironmentFlags);
      // 바깥 겹(프로세스 수준 쓰기 금지)이 실제로 걸렸는가 — 표지가 없는 Node 면 조용히 빠지므로 상태 · 로그에 밝힌다(점검 S-I2). 안쪽 겹(쓰기 진입점 거절)은 늘 있다.
      w.permission = argv.some((a) => a === '--permission' || a === '--experimental-permission');
      if (!w.permission && !permWarned) { permWarned = true; deps.log.warn?.('[collect-worker] 이 Node 에는 권한 모델 표지가 없어 작업자의 프로세스 수준 쓰기 금지가 걸리지 않습니다 — 쓰기 진입점의 거절만 동작합니다'); }
      // 인자의 `--collect-worker=<이름>` 은 `ps` 에서 어느 작업자인지 보이게 하는 표지다(작업자는 읽지 않는다 — 이름은 환경으로 받는다). process.title 로 바꾸면 명령줄 전체가
      //   덮여 힙 상한 · 권한 표지를 `ps` 로 볼 수 없고 파일 이름으로 찾던 도구가 못 찾는다(재확인 운영: 새로 만든 문제 2).
      child = deps.fork(deps.childPath, [`--collect-worker=${String(w.name).slice(0, 32)}`], {
        env: childEnv(deps.env, { name: w.name, testTasks: deps.testTasks }), execArgv: argv,
        serialization: 'json', stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,   // JSON — 'advanced'(v8 역직렬화)로 되돌리지 말 것: protocol.js 머리말 ⚠
      });
    } catch (e) {
      onEnd(w, null, null, null, String(e?.message || e).slice(0, 200));
      return;
    }
    w.child = child; w.pid = child.pid ?? null; w.state = 'starting'; w.starts += 1; w.lastStartAt = deps.now(); w.readyAt = null;
    w.misses = 0; w.stats = null; w.prevCpu = null; w.cpuPct = null; w.lastPongAt = null;
    w.tail = []; w.oom = false;   // 꼬리는 실행마다 처음부터 — 앞 실행의 줄이 이번 실행의 죽은 까닭처럼 보이지 않게(끝난 실행의 꼬리는 exitTail 이 쥔다)
    deps.log.log?.(`[collect-worker] ${w.name}: 띄웁니다(pid ${w.pid ?? '?'}${w.restarts > 0 ? ` · 다시 띄운 횟수 ${w.restarts}` : ''})`);
    // 끝남은 한 번만 처리한다 — 실행 자체가 실패하면(ENOENT · EAGAIN) 'exit' 없이 'error' · 'close' 만 온다.
    let ended = false;
    const end = (code, signal, error) => { if (ended) return; ended = true; onEnd(w, child, code, signal, error); };
    // 'error' 는 **계속** 듣는다(once 가 아니다 — 점검 C1): 실행 실패 말고도 통로 오류가 이 이벤트로 온다. 듣는 곳이 없으면 포탈이 죽는다.
    child.on('error', (e) => { if (child.pid == null) end(null, null, String(e?.message || e).slice(0, 200)); });
    pipeLog(w, child.stdout, 'stdout'); pipeLog(w, child.stderr, 'stderr');
    child.once('exit', (code, signal) => end(code, signal));
    child.once('close', (code, signal) => end(code, signal));
    child.on('message', (m) => onMessage(w, child, m));
    w.readyTimer = unref(deps.setTimeout(() => {
      if (w.child !== child || w.state !== 'starting') return;
      deps.log.warn?.(`[collect-worker] ${w.name}: ${Math.round(deps.readyTimeoutMs / 1000)}초 안에 준비되지 않아 끝내고 다시 띄웁니다`);
      kill(child, 'SIGKILL');
    }, deps.readyTimeoutMs));
  }

  function kill(child, sig) { try { child.kill(sig); } catch { /* 이미 끝남 */ } }

  /**
   * 작업자의 콘솔 출력을 받는다 — 포탈의 표준 출력에 흘리고(journal 은 예전과 같다) 포탈의 로그 버퍼에 넣는다(P-M2 · 재점검 N1).
   * 작업자는 콘솔 한 번의 출력을 틀로 감싼다(child.js — \x1e 수준 \x1f 본문 \x1d): **수준이 그대로 오고**(warn 과 error 는 같은 stderr 라 틀 없이는 가르지 못한다)
   * 여러 줄짜리 출력이 **한 항목**이 된다(포탈이 직접 찍을 때와 같다). 틀 없는 출력(Node 자체의 치명 오류 · 가로채지 않은 쓰기)은 줄 단위로: stdout → info · stderr → error.
   * 본문은 고치지 않되 제어 문자는 바꾼다(ESC · CR · NUL 등 — 장비가 준 글이 그대로 실려 터미널 · 로그 화면을 흐트러뜨리지 않게). 한 항목의 길이 · 창마다 항목 수에 상한.
   */
  function pipeLog(w, stream, which) {
    if (!stream || typeof stream.on !== 'function') return;
    try { stream.setEncoding?.('utf8'); } catch { /* */ }
    let buf = '';
    const LEVEL = { i: 'info', w: 'warn', e: 'error' };
    const emit = (text0, level, framed = false) => {
      // eslint-disable-next-line no-control-regex
      const text1 = text0.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ');
      if (!text1.trim()) return;
      // 틀 없는 출력(콘솔을 거치지 않은 것 — Node 의 치명 오류 · 잡지 못한 예외의 스택)에는 작업자 이름을 머리에 붙인다: 포탈이 직접 찍는 줄이 아니라 **작업자가 죽은 까닭**이고,
      //   두 작업자의 스택이 섞이면 누구 것인지 알 수 없었다(재점검 운영 4). 표준 출력(journal)에도 같은 머리로(재확인 운영: 로그 버퍼에만 붙어 journalctl 로 보는 운영자에게는 그대로였다).
      //   콘솔 줄(틀)은 그대로 둔다 — 포탈이 직접 수집할 때와 같은 줄이어야 로그 분석 규칙(줄 머리의 [태그])이 같이 맞는다.
      const head = framed ? '' : `[collect-worker] ${w.name} 출력: `;
      // 우리가 일부러 준 표지(--allow-worker)에 Node 가 작업자를 띄울 때마다 찍는 경고 두 줄은 어디에도 싣지 않는다(운영자가 할 일이 없는 줄이 뜰 때마다 '작업자 출력' 으로 찍혔다 — 마지막 재확인 운영 3)
      if (!framed && NODE_FLAG_NOISE.test(text1)) return;
      deps.echo(which, framed ? `${text1}\n` : `${text1.split('\n').map((l) => `${head}${l}`).join('\n')}\n`, stream);
      // 꼬리(stderr 만 — 경고 · 오류 · 치명 오류): 상한과 무관하게 쥔다(죽기 직전의 줄이 상한에 걸려 버려지면 원인을 잃는다). 줄마다 자른다.
      if (which === 'stderr' && !framed && /heap out of memory|Allocation failed - JavaScript heap/i.test(text1)) w.oom = true;
      if (which === 'stderr' && !NODE_FLAG_NOISE.test(text1)) {
        for (const l of text1.split('\n')) { if (l.trim()) w.tail.push(l.length > TAIL_LINE_MAX ? `${l.slice(0, TAIL_LINE_MAX)}…` : l); }
        if (w.tail.length > TAIL_LINES) w.tail.splice(0, w.tail.length - TAIL_LINES);
      }
      const now = deps.now();
      if (now - w.logAt >= deps.logWindowMs || now < w.logAt) { w.logAt = now; w.logN = 0; }
      w.logN += 1;
      if (w.logN > deps.logMaxLines) { w.logDropped += 1; return; }
      const text2 = text1.length > LOG_LINE_MAX ? `${text1.slice(0, LOG_LINE_MAX)}…` : text1;
      const text = `${head}${text2}`;
      try { deps.onLog(level, text, w.name); } catch { /* 로그가 수집을 막지 않는다 */ }
    };
    const untagged = which === 'stdout' ? 'info' : 'error';
    const drain = (final) => {
      for (;;) {
        if (!buf) return;
        if (buf.charCodeAt(0) === 0x1e) {
          // 틀: \x1e L \x1f 본문 \x1d [\n]
          const end = buf.indexOf('\x1d');
          if (end < 0) {
            if (buf.length > LOG_FRAME_MAX || final) { emit(buf.slice(buf.charCodeAt(2) === 0x1f ? 3 : 1), LEVEL[buf[1]] || untagged, true); buf = ''; }
            return;   // 본문이 아직 다 오지 않았다
          }
          const tagged = buf.charCodeAt(2) === 0x1f;
          emit(buf.slice(tagged ? 3 : 1, end), (tagged && LEVEL[buf[1]]) || untagged, true);
          buf = buf.slice(end + 1);
          if (buf.charCodeAt(0) === 0x0a) buf = buf.slice(1);
          continue;
        }
        // 틀 없는 출력 — 줄바꿈 또는 다음 틀의 시작까지
        const nl = buf.indexOf('\n'); const fr = buf.indexOf('\x1e');
        const cut = nl >= 0 && (fr < 0 || nl < fr) ? nl : fr;
        if (cut < 0) {
          if (buf.length > LOG_LINE_MAX * 2 || final) { emit(buf, untagged); buf = ''; }   // 줄바꿈 없이 길게 오는 출력 — 붙잡지 않는다
          return;
        }
        emit(buf.slice(0, cut), untagged);
        buf = buf.slice(cut === nl ? cut + 1 : cut);
      }
    };
    stream.on('data', (chunk) => { buf += String(chunk); drain(false); });
    stream.on('end', () => drain(true));
    stream.on('error', () => { /* 끝나는 중 */ });
  }

  function onMessage(w, child, m) {
    if (w.child !== child) return;
    // 준비 신호의 규약 판이 다르다 — 작업자가 **다른 판의 코드**로 떴다(디스크의 코드가 포탈이 뜬 뒤 바뀜). 버리기만 하면 15초 뒤 '준비되지 않아' 로 죽이고 다시 띄우기를
    //   되풀이한다(재점검 운영 1). 죽음으로 세지 않고 까닭을 적어 멈춘다(포탈이 직접 수집 · 재시작하면 풀린다).
    if (m && typeof m === 'object' && m.t === 'ready' && m.v !== PROTOCOL_V && w.state === 'starting') {
      clearT(w, 'readyTimer');
      const why = `작업자 코드의 판이 포탈과 다릅니다(통로 규약 ${Number.isSafeInteger(m.v) ? m.v : '?'} ≠ ${PROTOCOL_V} — 업그레이드가 적용됐고 재시작을 기다리는 중으로 보입니다) — 포탈이 재시작하면 맞습니다`;
      deps.log.error?.(`[collect-worker] ${w.name}: 멈춥니다 — ${why}. 이 작업자의 대상은 포탈이 직접 수집합니다`);
      w.stopping = child;   // 이 끝남은 내가 요청한 것이다(죽음으로 세지 않는다)
      haltWith(w, why, 'version');
      kill(child, 'SIGKILL');
      return;
    }
    if (!isChildMessage(m)) return;
    if (m.t === 'ready') {
      clearT(w, 'readyTimer');
      w.state = 'ready'; w.readyAt = deps.now();
      { const ms = Math.max(0, w.readyAt - (w.lastStartAt ?? w.readyAt)); deps.log.log?.(`[collect-worker] ${w.name}: 준비됐습니다(pid ${w.pid ?? '?'} · ${ms < 1000 ? `${ms}ms` : `${Math.round(ms / 100) / 10}초`})`); } w.tasks = Array.isArray(m.tasks) ? m.tasks.slice(0, 64).filter((x) => typeof x === 'string').map((x) => x.slice(0, 64)) : [];   // 자른 뒤에 거른다
      armPing(w, child);
      flushWaiters(w, null);
      return;
    }
    if (m.t === 'pong') {
      if (m.id !== w.pingId) return;
      w.misses = 0; w.pingAnswered = true; w.lastPongAt = deps.now();
      const cpuUs = (Number(m.cpu?.user) || 0) + (Number(m.cpu?.system) || 0);
      if (w.prevCpu && w.lastPongAt > w.prevCpu.at) w.cpuPct = Math.max(0, Math.round(((cpuUs - w.prevCpu.us) / 1000) / (w.lastPongAt - w.prevCpu.at) * 1000) / 10);
      w.prevCpu = { us: cpuUs, at: w.lastPongAt };
      w.stats = { rss: Number(m.rss) || null, heapUsed: Number(m.heapUsed) || null, elu: typeof m.elu === 'number' ? m.elu : null, running: Number(m.running) || 0, uptimeS: Number(m.uptimeS) || 0 };
      return;
    }
    if (m.t === 'ask' || m.t === 'note') { onTalk(w, child, m); return; }
    // result
    const p = w.inflight.get(m.id);
    if (!p) return;   // 늦게 온 답(이미 시한 · 중단으로 버린 일) — 버린다
    w.inflight.delete(m.id);
    p.cleanup();
    if (m.ok) p.resolve(m.value); else p.reject(reviveError(m.error));
  }

  /**
   * 작업자의 물음(ask — 답을 돌려준다) · 알림(note — 답 없음). 판정 · 기록은 포탈 쪽 등록부(deps.onAsk · onNote)가 한다.
   * 물음에 답하지 못하면(모르는 kind · 처리 오류 · 상한 초과) **거절**로 답한다 — 작업자는 그것을 '닫힘' 으로 다룬다(답 없이 두면 시한까지 붙잡는다).
   * 알림은 온 순서대로 처리한다(같은 대상의 사실이 뒤바뀌지 않게).
   */
  function onTalk(w, child, m) {
    const now = deps.now();
    if (now - w.talkAt >= deps.talkWindowMs || now < w.talkAt) {
      w.talkOverRun = w.talkWarned ? w.talkOverRun + 1 : 0;   // 방금 끝난 창이 상한을 넘겼는가 — 연달아 넘기는 창을 센다
      w.talkAt = now; w.talkN = 0; w.talkWarned = false;
    }
    w.talkN += 1;
    const over = w.talkN > deps.talkMax;
    if (over) {
      w.talkDropped += 1;
      if (!w.talkWarned) {
        w.talkWarned = true;
        if (w.talkOverRun + 1 >= deps.talkKillWindows) {
          deps.log.warn?.(`[collect-worker] ${w.name} 의 물음 · 알림이 ${deps.talkKillWindows}번 연달아 상한(${Math.round(deps.talkWindowMs / 1000)}초에 ${deps.talkMax}건)을 넘어 끝내고 다시 띄웁니다`);
          kill(child, 'SIGKILL');
          return;
        }
        deps.log.warn?.(`[collect-worker] ${w.name} 의 물음 · 알림이 ${Math.round(deps.talkWindowMs / 1000)}초에 ${deps.talkMax}건을 넘어 버립니다(물음은 거절로 답합니다)`);
      }
    }
    const answer = (msg) => { if (w.child !== child) return; sendTo(child, { t: 'answer', id: m.id, ...msg }); };
    const ctx = { worker: w.name };
    if (m.t === 'ask') {
      w.asks += 1;
      if (over) { answer({ ok: false, error: { name: 'Error', message: '물음이 너무 많아 거절했습니다' } }); return; }
      Promise.resolve().then(() => deps.onAsk(m.kind, m.payload, ctx)).then(
        (value) => answer({ ok: true, value }),
        (e) => answer({ ok: false, error: serializeError(e) }),
      );
      return;
    }
    w.notes += 1;
    if (over) return;
    w.noteTail = w.noteTail.then(() => deps.onNote(m.kind, m.payload, ctx)).catch((e) => {
      deps.log.warn?.(`[collect-worker] ${w.name} 의 알림(${String(m.kind).slice(0, 32)})을 처리하지 못했습니다: ${String(e?.message || e).slice(0, 200)}`);
    });
  }

  function armPing(w, child) {
    clearT(w, 'pingTimer');
    w.pingAnswered = true;
    w.pingTimer = unref(deps.setInterval(() => {
      if (w.child !== child) return;
      if (!w.pingAnswered) {
        w.misses += 1;
        if (w.misses >= deps.pingMisses) {
          deps.log.warn?.(`[collect-worker] ${w.name} (pid ${w.pid}): ${w.misses}번 연속 응답하지 않아 끝내고 다시 띄웁니다`);
          clearT(w, 'pingTimer');
          kill(child, 'SIGKILL');
          return;
        }
      }
      w.pingAnswered = false; w.pingId = ++seq;
      sendTo(child, { t: 'ping', id: w.pingId });   // 실패 = 끝나는 중 — exit 가 처리한다
    }, deps.pingMs));
  }

  function onEnd(w, child, code, signal, error) {
    if (child && w.child !== child) return;
    clearT(w, 'readyTimer'); clearT(w, 'pingTimer');
    const now = deps.now();
    const ranMs = w.lastStartAt ? now - w.lastStartAt : 0;
    w.child = null; w.pid = null;
    w.exitTail = [...w.tail]; w.exitOom = w.oom === true;   // 끝난 실행의 꼬리 · 힙 부족 표지(다시 띄우는 중 · 멈춤의 까닭으로 보인다)
    // 끝난 작업자의 수치를 남기지 않는다(재점검 운영 7: 멈춘 줄에 죽기 전 CPU · 메모리가 남아 합계에도 들어갔다)
    w.stats = null; w.cpuPct = null; w.prevCpu = null; w.misses = 0;
    // 멈춰 둔 출력 스트림을 푼다(echo 의 역압) — 끝난 프로세스의 남은 글을 읽어 'close' 까지 가게
    if (child) { for (const s of [child.stdout, child.stderr]) { try { s?.resume?.(); } catch { /* */ } } }
    const asked = !!child && w.stopping === child;   // 내가 끈 것(stop) — 죽음으로 세지 않는다
    // 요청한 끝남에는 표지를 단다 — 화면이 운영자의 끄기를 '끝났습니다(종료 코드 0)' · '다시 띄우는 중' 으로 말하지 않게(재점검 화면 13).
    w.lastExit = { at: now, code: code ?? null, signal: signal ?? null, ...(error ? { error } : {}), ranMs, ...(asked ? { requested: true } : {}) };
    failInflight(w, () => new WorkerGoneError(`수집 작업자 ${w.name}: 일을 끝내기 전에 끝났습니다${signal ? `(${signal})` : code != null ? `(종료 코드 ${code})` : ''}`, w.name));
    if (asked) {
      w.stopping = null;
      // 껐다 켜면 '다시 띄운 횟수' 는 처음부터 센다(멈춤은 남는다 — haltedAt · 죽은 기록 exits 도 남는다: 껐다 켜서 멈춤 기준을 피하지 못한다).
      if (!w.haltedAt) w.restarts = 0;
    }
    if (shuttingDown) {
      // 포탈이 끝나는 중 — '꺼짐' 으로 답하지 않는다(재점검 동시성 3: 줄 서 있던 vCenter 를 포탈이 그제야 직접 로그인해, 곧 버려질 수집을 시작했다). not-ready = 이 주기의 실패.
      w.state = 'stopped'; flushWaiters(w, new WorkerUnavailableError(`수집 작업자 ${w.name}: 포탈이 끝나는 중입니다`, w.name, 'not-ready')); return;
    }
    if (!w.want) {
      // 멈춘(halted) 작업자를 껐다가 다시 켜도 멈춤은 풀리지 않는다(아래 ensure — 사람의 '다시 시도' 만 푼다). 여기서는 상태만 '꺼짐'.
      if (asked) deps.log.log?.(`[collect-worker] ${w.name}: 껐습니다`);
      w.state = 'stopped'; flushWaiters(w, new WorkerUnavailableError(`수집 작업자 ${w.name}: 꺼져 있습니다`, w.name, 'stopped')); return;
    }
    if (asked) {
      // 끄는 도중에 다시 켜졌다(대상 수가 줄었다 늘어난 경우) — 이 끝남은 요청한 것이다. 죽음으로 세지 않고 곧바로 다시 띄운다(점검 C8).
      if (w.haltedAt) { w.state = 'halted'; flushWaiters(w, new WorkerUnavailableError(`수집 작업자 ${w.name}: 멈춰 있습니다 — ${w.haltReason}`, w.name, 'halted')); return; }
      w.state = 'backoff'; spawn(w);
      return;
    }
    w.restarts += 1;
    // 오래 돌다 끝난 것은 '계속 죽음' 으로 세지 않는다(처음부터).
    if (ranMs >= deps.stableMs) { w.exits = []; w.backoff = 0; }
    w.exits = [...w.exits.filter((t) => now - t <= deps.haltWindowMs), now];
    w.exitsLong = [...w.exitsLong.filter((t) => now - t <= deps.haltLongWindowMs), now];   // 긴 창 — 오래 돌다 끝난 것도 센다(HALT_LONG_AFTER 머리말)
    const quick = w.exits.length >= deps.haltAfter;
    if (quick || w.exitsLong.length >= deps.haltLongAfter) {
      const [win, n] = quick ? [deps.haltWindowMs, w.exits.length] : [deps.haltLongWindowMs, w.exitsLong.length];
      const why = `${Math.round(win / 60_000)}분 안에 ${n}번 끝났습니다(마지막: ${signal || (code != null ? `종료 코드 ${code}` : error || '알 수 없음')})${tailHint(w)}`;
      deps.log.error?.(`[collect-worker] ${w.name}: 멈춥니다 — ${why}. 이 작업자의 대상은 포탈이 직접 수집합니다(화면에서 다시 시도할 수 있습니다)`);
      haltWith(w, why);
      return;
    }
    w.backoff = Math.max(deps.backoffMinMs, w.backoff ? Math.min(BACKOFF_MAX_MS, w.backoff * 2) : deps.backoffMinMs);
    w.state = 'backoff';
    deps.log.warn?.(`[collect-worker] ${w.name}: 끝났습니다(${signal || (code != null ? `종료 코드 ${code}` : error || '알 수 없음')}) — ${Math.round(w.backoff / 100) / 10}초 뒤 다시 띄웁니다`);
    w.nextStartAt = now + w.backoff;   // 화면의 '다음 시도 N초 뒤'
    w.timer = unref(deps.setTimeout(() => { w.timer = null; w.nextStartAt = null; spawn(w); }, w.backoff));
  }

  /** 작업자가 일을 받을 때까지 기다린다(띄우는 중 · 다시 띄우기 대기일 때만 — 멈춤 · 꺼짐은 바로 거절). */
  function whenReady(w, waitMs, failFastOnBackoff = false) {
    // 끄는 중(끝난 것을 아직 못 봤다)은 '꺼짐' 이 아니다 — 그 작업자가 앞 주기의 일을 아직 하고 있을 수 있다. '꺼짐' 으로 답하면 부른 쪽이 직접 수집을 시작해 겹친다(점검 C8).
    if (w.child && (w.stopping === w.child || !w.want)) return Promise.reject(new WorkerUnavailableError(`수집 작업자 ${w.name}: 끄는 중입니다`, w.name, 'not-ready'));
    if (w.state === 'ready') return Promise.resolve();
    if (w.state === 'halted') return Promise.reject(new WorkerUnavailableError(`수집 작업자 ${w.name}: 멈춰 있습니다 — ${w.haltReason}`, w.name, 'halted'));
    if (w.state === 'stopped' || !w.want) return Promise.reject(new WorkerUnavailableError(`수집 작업자 ${w.name}: 꺼져 있습니다`, w.name, 'stopped'));
    // 끝난 뒤 다시 띄우기를 기다리는 중 — 기다려 봐야 그 시간 안에 뜨지 않는다(2초부터 두 배). 곧바로 돌려보낸다: 기다리면 수집 주기 전체가 그만큼 늦어지고
    //   다른 작업자 · 위임 vCenter 의 스냅샷 게시까지 함께 늦는다(재점검 동등성 N6 — 한 주기에 최대 10초). 띄우는 중(starting)은 곧 준비되므로 기다린다.
    //   부른 쪽이 고른다(`failFastOnBackoff` — vCenter 배분은 켠다: 그 주기는 '작업자 장애' 로 넘기고 다음 주기에 다시 한다).
    if (failFastOnBackoff && w.state === 'backoff') return Promise.reject(new WorkerUnavailableError(`수집 작업자 ${w.name}: 다시 띄우기를 기다리는 중입니다`, w.name));
    return new Promise((resolve, reject) => {
      const x = { resolve, reject, timer: null };
      x.timer = unref(deps.setTimeout(() => {
        w.waiters = w.waiters.filter((y) => y !== x);
        reject(new WorkerUnavailableError(`수집 작업자 ${w.name}: ${Math.round(waitMs / 1000)}초 안에 준비되지 않았습니다`, w.name));
      }, waitMs));
      w.waiters.push(x);
    });
  }

  return {
    /** 이 이름의 작업자를 켠다(이미 있으면 그대로). */
    ensure(name) {
      if (shuttingDown) return;
      let w = workers.get(name);
      if (!w) { w = mk(name); workers.set(name, w); }
      if (w.want && (w.child || w.timer || w.state === 'halted')) return;
      w.want = true;
      // 멈춤은 껐다 켜도 남는다(haltedAt — 점검 C8: stop 이 상태를 '꺼짐' 으로 바꿔 다음 ensure 가 '다시 시도' 없이 띄웠다). 사람의 resume 만 푼다.
      if (w.state === 'halted' || w.haltedAt) { if (!w.child) w.state = 'halted'; return; }
      spawn(w);   // 끄는 중이면(w.child 가 남아 있다) 띄우지 않는다 — 그 끝남을 본 onEnd 가 곧바로 띄운다
    },
    /** 멈춘(halted) 작업자를 사람이 다시 시도한다 — 죽은 기록을 비우고 띄운다. */
    resume(name) {
      const w = workers.get(name);
      if (!w || shuttingDown) return false;
      w.want = true; w.exits = []; w.exitsLong = []; w.backoff = 0; w.haltedAt = null; w.haltReason = ''; w.haltKind = null; w.haltTail = null; w.exitOom = false;
      if (!w.child && !w.timer) spawn(w);
      return true;
    },
    /** 이 작업자를 끈다 — 끝난 것을 확인한 뒤에 풀린다(같은 대상을 둘이 수집하지 않게: 부른 쪽은 이 약속을 기다린 뒤 직접 수집을 시작한다). */
    stop(name) {
      const w = workers.get(name);
      if (!w) return Promise.resolve(true);
      w.want = false; clearT(w, 'timer');
      const child = w.child;
      if (!child) { w.state = 'stopped'; flushWaiters(w, new WorkerUnavailableError(`수집 작업자 ${w.name}: 꺼져 있습니다`, w.name, 'stopped')); return Promise.resolve(true); }
      w.stopping = child;
      return new Promise((resolve) => {
        // '끝났다' 는 exit **또는** close 로 확정한다(프로세스가 사라진 것은 exit 로 충분하다 — close 는 출력 통로가 닫히기까지 더 기다린다: 손자 프로세스가 출력을 쥐고 있으면 오지 않는다).
        // SIGKILL 뒤에도 못 보면(죽일 수 없는 상태 — 커널에 묶인 프로세스) 상한에서 풀고 false: 부른 쪽을 영원히 붙잡지 않는다. 그 프로세스가 뒤늦게 끝나면 onEnd 가 정리한다.
        let done = false;
        const fin = (ok) => { if (done) return; done = true; deps.clearTimeout(t); deps.clearTimeout(cap); resolve(ok); };
        const t = unref(deps.setTimeout(() => kill(child, 'SIGKILL'), deps.stopKillMs));
        const cap = unref(deps.setTimeout(() => deps.setImmediate(() => {
          // 한 바퀴 넘긴 뒤에 판정한다(setImmediate): 포탈의 이벤트 루프가 상한보다 길게 막혔다 풀리면 타이머 단계가 폴 단계보다 먼저 돌아, **이미 죽은** 작업자의 exit 를 보기 전에
          //   이 상한이 돈다(재확인 동시성 — 실제 작업자 20/20: '끝난 것을 확인하지 못했습니다' 가 사실과 달랐다). 그 exit 가 처리되면 done 이 서 있다.
          if (done) return;
          deps.log.error?.(`[collect-worker] ${w.name} (pid ${child.pid ?? '?'}): 끝내라고 한 뒤 ${Math.round((deps.stopKillMs + deps.stopConfirmMs) / 1000)}초가 지나도 끝난 것을 확인하지 못했습니다 — 기다리지 않고 진행합니다(그 프로세스가 남아 있는지 확인하세요)`);
          // 그 프로세스를 감독에서 떼어 낸다(다시 켜면 새 작업자를 띄울 수 있게 — 붙여 두면 이 이름은 영원히 '끄는 중' 이다). SIGKILL 을 받고도 남은 프로세스는
          //   커널에 묶여 수집을 하지 못한다 — 새 작업자와 겹치지 않는다. 뒤늦은 exit 는 onEnd 가 '내 것이 아님' 으로 버린다.
          if (w.child === child) {
            clearT(w, 'readyTimer'); clearT(w, 'pingTimer');
            w.child = null; w.pid = null; w.stopping = null; w.state = 'stopped';
            w.lastExit = { at: deps.now(), code: null, signal: null, error: '끝난 것을 확인하지 못했습니다', ranMs: w.lastStartAt ? deps.now() - w.lastStartAt : 0, requested: true };
            failInflight(w, () => new WorkerGoneError(`수집 작업자 ${w.name}: 끝내는 중에 일을 버렸습니다`, w.name));
            flushWaiters(w, new WorkerUnavailableError(`수집 작업자 ${w.name}: 꺼져 있습니다`, w.name, 'stopped'));
            if (w.want && !shuttingDown) { if (w.haltedAt) w.state = 'halted'; else spawn(w); }   // 끄는 도중에 다시 켜졌다
          }
          fin(false);
        }), deps.stopKillMs + deps.stopConfirmMs));
        child.once('exit', () => fin(true));
        child.once('close', () => fin(true));
        sendTo(child, { t: 'shutdown' });   // 실패 = 통로가 이미 닫힘
        kill(child, 'SIGTERM');
      });
    },
    /**
     * 작업자에게 일을 맡긴다. 결과로 풀리거나, 일의 오류(같은 name · code · status) · WorkerGoneError(끝남) · WorkerUnavailableError(멈춤 · 꺼짐) · AbortError(signal)로 거절된다.
     * @param {{signal?:AbortSignal, timeoutMs?:number, readyWaitMs?:number}} [opts]
     */
    async run(name, task, args, { signal = null, timeoutMs = 0, readyWaitMs = deps.readyWaitMs ?? RUN_READY_WAIT_MS, failFastOnBackoff = false } = {}) {
      // 포탈이 끝나는 중에는 어떤 일도 새로 맡기지 않고, '끝난 것이 확정' 으로도 답하지 않는다(부른 쪽이 직접 수집을 시작하지 않게 — 재점검 동시성 3).
      if (shuttingDown) throw new WorkerUnavailableError(`수집 작업자 ${name}: 포탈이 끝나는 중입니다`, name, 'not-ready');
      const w = workers.get(name);
      if (!w) throw new WorkerUnavailableError(`수집 작업자 ${name}: 없습니다`, name, 'missing');
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : Object.assign(new Error('중단됨'), { name: 'AbortError' });
      // 통로는 JSON 이다 — 인자에 옮길 수 없는 값(함수 · Map · Date …)이 있으면 조용히 빠지거나 바뀐다. 보내기 전에 부른 쪽 결함으로 돌려준다.
      const badArg = jsonIssue(args);
      if (badArg) throw Object.assign(new Error(`수집 작업자에 맡기는 일의 인자에 통로(JSON)로 옮길 수 없는 값이 있습니다 — ${badArg.replace(/^결과/, '인자')}`), { code: 'WORKER_BAD_ARGS' });
      await whenReady(w, readyWaitMs, failFastOnBackoff);
      // 준비를 기다리는 동안 온 중단을 놓치지 않는다(점검 C7 — 시한을 이미 넘긴 일을 그제야 보내면 작업자가 헛수집한다).
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : Object.assign(new Error('중단됨'), { name: 'AbortError' });
      const child = w.child;
      if (!child || w.state !== 'ready') throw new WorkerUnavailableError(`수집 작업자 ${name}: 준비되지 않았습니다`, name);
      const id = ++seq;
      return new Promise((resolve, reject) => {
        let timer = null; let onAbort = null;
        const cleanup = () => { if (timer) deps.clearTimeout(timer); if (onAbort) signal.removeEventListener('abort', onAbort); };
        const drop = (err) => {
          if (!w.inflight.has(id)) return;
          w.inflight.delete(id); cleanup();
          sendTo(child, { t: 'cancel', id });   // 실패 = 끝나는 중
          reject(err);
        };
        w.inflight.set(id, { resolve, reject, cleanup, task, at: deps.now() });
        if (signal) { onAbort = () => drop(signal.reason instanceof Error ? signal.reason : Object.assign(new Error('중단됨'), { name: 'AbortError' })); signal.addEventListener('abort', onAbort, { once: true }); }
        if (timeoutMs > 0) timer = unref(deps.setTimeout(() => drop(Object.assign(new Error(`수집 작업자 ${name}: 맡긴 일이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다`), { name: 'TimeoutError', code: 'WORKER_TASK_TIMEOUT', task })), timeoutMs));
        // 보내지 못했다: 인자를 직렬화하지 못했거나(동기로 던진다 — 부른 쪽 결함) 통로가 닫혔다(콜백으로 온다 — 작업자가 방금 죽었다 · exit 가 곧 온다). 어느 쪽이든 이 일은 실패.
        sendTo(child, { t: 'run', id, task, args }, (e) => {
          if (!w.inflight.has(id)) return;
          w.inflight.delete(id); cleanup();
          const closed = e?.code === 'ERR_IPC_CHANNEL_CLOSED' || e?.code === 'EPIPE' || e?.code === 'ERR_IPC_DISCONNECTED' || child.connected === false;
          reject(closed ? new WorkerGoneError(`수집 작업자 ${name} 의 통로가 닫혔습니다`, name) : e);
        });
      });
    },
    /** 화면 · 상태용(비밀 없음). */
    status() {
      const now = deps.now();
      return [...workers.values()].map((w) => ({
        name: w.name, state: w.state, pid: w.pid, starts: w.starts, restarts: w.restarts, lastStartAt: w.lastStartAt, readyAt: w.readyAt,
        lastExit: w.lastExit ? { ...w.lastExit } : null, haltedAt: w.haltedAt, haltReason: w.haltReason || null, haltKind: w.haltedAt ? (w.haltKind || 'deaths') : null, inflight: w.inflight.size,
        // 긴 창(1시간) 안에 끝난 횟수 — 멈춤 기준에 못 미치는 간격(13분마다 등)으로 죽는 작업자를 서비스 점검이 '자주 다시 뜸' 으로 말한다(재확인 운영 7: 6시간 28번 죽고도 조용했다)
        recentExits: w.exitsLong.filter((t) => now - t <= deps.haltLongWindowMs).length,
        // 멈췄을 때의 stderr 꼬리(죽은 까닭) · 지금까지의 꼬리 · 연달아 놓친 응답 수(걸린 작업자 — 끝내기 전까지 화면이 '수집 중' 이라고만 하지 않게)
        //   tail — 돌고 있으면 이번 실행의 것, 끝났거나 다시 띄우는 중이면 **끝난 실행**의 것(죽은 까닭)
        haltTail: w.haltedAt && Array.isArray(w.haltTail) ? [...w.haltTail] : null, tail: [...(w.state === 'ready' || !w.exitTail ? w.tail : w.exitTail)], misses: w.misses,
        cpuPct: w.cpuPct, rss: w.stats?.rss ?? null, heapUsed: w.stats?.heapUsed ?? null, elu: w.stats?.elu ?? null,
        lastPongAt: w.lastPongAt, pongAgeMs: w.lastPongAt ? now - w.lastPongAt : null, tasks: [...w.tasks],
        asks: w.asks, notes: w.notes, talkDropped: w.talkDropped, logDropped: w.logDropped,
        nextStartAt: w.state === 'backoff' ? w.nextStartAt : null,
        // 프로세스 수준 쓰기 금지(Node 권한 모델)가 걸렸는가 — false 면 안쪽 겹(쓰기 진입점 거절)만 동작한다. 아직 띄운 적이 없으면 null.
        permission: w.permission,
      }));
    },
    get(name) { return this.status().find((x) => x.name === name) || null; },
    /** 포탈이 끝날 때 — 다시 띄우지 않고 모두 끝낸다. */
    async shutdown() {
      shuttingDown = true;
      // 끝난 것을 확인하되 **붙잡히지 않는다**(점검 S-I4): SIGKILL 뒤에도 close 가 오지 않는 경우(좀비 · 닫히지 않는 출력)에 포탈 종료가 매달리지 않게 상한을 둔다.
      //   상한도 한 바퀴 넘긴 뒤에 판정한다(stop 의 상한과 같은 까닭 — 포탈이 상한보다 길게 막혔다 풀리면 타이머 단계가 이미 와 있는 exit 보다 먼저 돌아
      //   끝난 작업자를 '확인하지 못함'(false)으로 답했다 · 2026-12-19 반증 3차. 회귀 collectWorkerRecheck).
      const cap = new Promise((r) => { unref(deps.setTimeout(() => deps.setImmediate(() => r(false)), deps.stopKillMs + 1_500)); });
      const done = Promise.all([...workers.keys()].map((n) => this.stop(n))).then((oks) => oks.every((x) => x === true));
      return Promise.race([done, cap]);
    },
    _protocol: PROTOCOL_V,
  };
}

/** 포탈의 감독(하나). */
export const supervisor = createSupervisor();
