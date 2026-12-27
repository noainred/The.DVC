/**
 * central/focusMonEdge.js — 집중 모니터링 **엣지 동기화**의 중앙 쪽(v2.976): 받은 묶음 정제 · 적재 · 그 엣지가 지금 수집할 목록 응답 · 엣지 깨우기.
 *
 * ── 엣지가 보낸 것은 믿지 않는다(루트 CLAUDE.md ‘엣지가 보낸 것은 정제한다’ · server/CLAUDE.md central 규약) ─────────────
 *  · 이름은 **토큰으로 인증된 agent** 만 쓴다(본문의 agent 를 읽지 않는다). 라우트가 개별 토큰(agent 모드)이 아니면 403.
 *  · 그 엣지가 맡지 않은 대상 id 는 버린다 — 다른 법인 서버의 값 · 상태 · 시험 결과를 덮어쓰지 못한다(버린 수를 센다).
 *  · 아는 필드만 · 객체만 · 배열 상한(대상 20 × 표본 300 · 인터페이스 64 · 장치 512 · 프로세스 30) · 문자열은 글자 · 길이 검사 · 수치는 numOrNull.
 *  · 엣지 시각은 **수신 시각으로 옮긴다**: ts = 수신 시각 − (엣지 보낸 시각 − 엣지 표본 시각), 앞뒤를 [수신 − 10분, 수신] 으로 자른다(엣지 시계 오차에 둔감).
 *  · 응답의 목록(주소 · 포트 · 계정 · 주기)은 비밀이 아니다 — 비밀번호 · 개인키는 이 경로에 없다(엣지는 자기 키를 쓴다).
 *  · 응답의 `validUntil`(30초) — 엣지는 그 안에 다시 동기화하지 못하면 모든 수집기를 닫는다(받는 쪽 TTL 보다 짧은 보류 시한).
 */
import { numOrNull } from '../util/numOrNull.js';
import { strOf } from '../util/coercionTrap.js';
import { pullFromEdge } from './edgePull.js';
import { featureMinEdgeVersion } from './featureMinEdgeVersion.js';
import * as store from '../focusmon/store.js';
import { listTargets, registryLoadError, getSettings, MAX_TARGETS } from '../focusmon/registry.js';
import { unreadableNote } from '../util/registryCore.js';
import { setWakeImpl, setAlertDeps } from '../focusmon/service.js';
import { procEveryFor } from '../focusmon/tune.js'; // v3.16.0 ⑯ C3 — 엣지 서버의 프로세스 표본 주기도 중앙의 자동 조절을 따른다
import { enqueueNotify, noteEventSent, deliveryOutcome } from '../alerts.js'; // v3.16.0 ⑯ C1 — 포탈의 기존 알람 · 메일 채널(대기열 — 한 번에 하나씩)
import { IOSTAT_COLS, TOP_N, APP_TOP, APP_KERNEL, APP_SESSION, APP_NOSVC, APP_ALL_MAX } from '../focusmon/rates.js';
import { okMount, BOOT_ID_RE } from '../focusmon/parse.js'; // v3.12.0 ⑬ 파일시스템 마운트 이름 규칙(수집 파서와 같은 함수)
import { FS_ROWS_MAX } from '../focusmon/codec.js';
import { INTERVALS, PROC_EVERY_CHOICES } from '../focusmon/script.js';
import { cleanHello, LOGIN_KINDS } from '../focusmon/hello.js';
import { handleEdgeBench } from '../focusmon/bench/service.js'; // 디스크 속도 측정(별도 칸 — 옛 엣지는 모른다)
import { handleEdgeAudit, endpointKey, KNOWN_MAX } from '../focusmon/audit/service.js'; // v3.11.0 디스크 점검 — 작업 배달 · 원문 결과 받기(중앙이 다시 해석)

export const VALID_MS = 30_000;
export const MAX_SAMPLES = 6000;
export const MAX_PER_TARGET = 300;
const BACKLOG_MS = 10 * 60_000;
const STATES = new Set(['connecting', 'ok', 'stale', 'auth', 'hostkey', 'unreachable', 'no-key', 'unsupported-os', 'limit', 'stopped', 'error']);
const TEST_KINDS = new Set(LOGIN_KINDS);
const NAME_RE = /^[^\s:/]{1,32}$/;
const DEV_RE = /^[A-Za-z0-9_.!:+-]{1,64}$/;
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const n = numOrNull;
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const enumOr = (v, set, def) => (typeof v === 'string' && set.has(v) ? v : def);
const nameOr = (v, re = NAME_RE) => (typeof v === 'string' && re.test(v) ? v : null);

export { cleanHello }; // v3.18.0: 정제 코어는 focusmon/hello.js 하나(접속 준비 결과도 같이 쓴다)

/** 표본 하나 정제(rates.computeSample 모양만 통과). */
export function cleanSample(s) {
  if (!isObj(s)) return null;
  const cpu = isObj(s.cpu) ? { pct: n(s.cpu.pct), usr: n(s.cpu.usr), sys: n(s.cpu.sys), iow: n(s.cpu.iow), stl: n(s.cpu.stl), irq: n(s.cpu.irq), cores: arr(s.cpu.cores, 1024).map(n) } : null;
  const mem = isObj(s.mem) ? Object.fromEntries(['pct', 'total', 'used', 'avail', 'bc', 'free', 'swT', 'swU', 'dirty', 'slab'].map((k) => [k, n(s.mem[k])])) : null;
  const net = arr(s.net, 64).filter(isObj).map((x) => ({
    n: nameOr(x.n), k: enumOr(x.k, new Set(['bond', 'phys', 'virt']), 'virt'), sp: n(x.sp), st: typeof x.st === 'string' && /^[a-z]{2,16}$/.test(x.st) ? x.st : null,
    m: nameOr(x.m), md: typeof x.md === 'string' && /^[a-z0-9-]{2,20}$/.test(x.md) ? x.md : null, mem: arr(x.mem, 16).map((y) => nameOr(y)).filter(Boolean), act: nameOr(x.act),
    rx: n(x.rx), tx: n(x.tx), u: n(x.u), er: n(x.er), dr: n(x.dr),
  })).filter((x) => x.n);
  const dsk = arr(s.dsk, 512).filter(isObj).map((d) => ({
    n: nameOr(d.n, DEV_RE), dn: d.dn == null ? null : strOf(d.dn, 128), k: enumOr(d.k, new Set(['disk', 'part', 'lvm', 'mpath', 'raid', 'other']), 'other'),
    p: nameOr(d.p, DEV_RE), mp: strOf(d.mp, 200), sz: n(d.sz),
    v: IOSTAT_COLS.map((_, i) => n(Array.isArray(d.v) ? d.v[i] : null)), fl: n(d.fl), ...(d.stuck === true ? { stuck: true } : {}),
  })).filter((d) => d.n);
  const dtot = Array.isArray(s.dtot) ? IOSTAT_COLS.map((_, i) => n(s.dtot[i])) : null;
  // v3.12.0(⑬ 더할 지표) — 아는 칸만 · 0 이상 · 상한(음수 · 글자 · 무한은 null) · 마운트는 parse.okMount · 프로세스 이름은 COMM 규칙
  const pos = (v, max) => { const x = n(v); return x == null || x < 0 || x > max ? null : x; };
  const int = (v, max) => { const x = pos(v, max); return x != null && Number.isInteger(x) ? x : null; };
  const sched = isObj(s.sched) ? { cs: pos(s.sched.cs, 1e9), in: pos(s.sched.in, 1e9), fk: pos(s.sched.fk, 1e7) } : null;
  const vmp = isObj(s.vmp) ? Object.fromEntries(['si', 'so', 'mf', 'sc', 'sl'].map((k) => [k, pos(s.vmp[k], 1e10)])) : null;
  const tcp = isObj(s.tcp) ? { rt: pos(s.tcp.rt, 100), lo: pos(s.tcp.lo, 1e7), ld: pos(s.tcp.ld, 1e7), es: int(s.tcp.es, 1e8), tw: int(s.tcp.tw, 1e8), iu: int(s.tcp.iu, 1e8) } : null;
  const pst = isObj(s.pst) ? {
    D: int(s.pst.D, 1e6), Z: int(s.pst.Z, 1e6),
    pd: arr(s.pst.pd, 8).filter(isObj).map((x) => ({ pid: int(x.pid, 4_194_304), c: typeof x.c === 'string' && /^[A-Za-z0-9._:@+-]{1,64}$/.test(x.c) ? x.c : null, s: int(x.s, 1e9) })).filter((x) => x.pid != null && x.c),
  } : null;
  const fs = isObj(s.fs) ? {
    rc: int(s.fs.rc, 255), irc: int(s.fs.irc, 255), age: int(s.fs.age, 3600),
    rows: arr(s.fs.rows, FS_ROWS_MAX).filter(isObj).map((r) => ({
      m: okMount(r.m) ? r.m : null, t: typeof r.t === 'string' && /^([a-z0-9._-]{1,24}|\?)$/.test(r.t) ? r.t : '?', d: typeof r.d === 'string' && /^([A-Za-z0-9._:/@+=-]{1,128}|\?)$/.test(r.d) ? r.d : '?',
      kb: pos(r.kb, 1e15), pct: pos(r.pct, 100), ipct: pos(r.ipct, 100),
    })).filter((r, i, a) => r.m && a.findIndex((y) => y.m === r.m) === i),
  } : null;
  return {
    dt: n(s.dt), up: pos(s.up, 1e10), cpu, mem, net, dsk, dtot, nPhys: n(s.nPhys),
    load: Array.isArray(s.load) ? [n(s.load[0]), n(s.load[1]), n(s.load[2])] : null, run: n(s.run), blk: n(s.blk), thr: n(s.thr),
    sched, vmp, tcp, ...(pst ? { pst } : {}), ...(fs ? { fs } : {}), ...(isObj(s.km) ? { km: cleanKm(s.km) } : {}),
  };
}

/** comm(프로세스 이름) — 원격 awk 가 바꾼 안전한 글자만. */
const COMM_RE = /^[A-Za-z0-9._:@+*-]{1,64}$/;
/** 서비스 이름(v2.981) — parse.js UNIT_RE 와 같은 규칙(.service · .scope · 점 둘 없음). */
const UNIT_OK = (v) => typeof v === 'string' && /^(?!.*\.\.)[A-Za-z0-9@_:-][A-Za-z0-9@._:-]{0,95}$/.test(v) && /\.(service|scope)$/.test(v);
/** 0 이상 · 상한 이하 수(음수 · 글자 · 무한 → null). */
const nn = (v, max = 1e12) => { const x = n(v); return x == null || x < 0 || x > max ? null : x; };
/** 0 이상 정수 · 상한(반증 F9: sk 1.5 · 1e21 이 그대로 통과해 화면이 400 을 5초마다 되풀이했다). */
const ii = (v, max) => { const x = n(v); return x != null && Number.isInteger(x) && x >= 0 && x <= max ? x : null; };
/** 엣지가 실은 새 칸(v2.981) — 값이 있는 것만(null 칸은 싣지 않는다 · 반증 F10 DB 크기). */
function procExtra(x) {
  const o = {
    us: nn(x.us, 1e6), sy: nn(x.sy, 1e6), pp: ii(x.pp, 4_194_304), pc: typeof x.pc === 'string' && COMM_RE.test(x.pc) ? x.pc : null,
    sv: UNIT_OK(x.sv) ? x.sv : null, ns: ii(x.ns, 1e6),
    ni: (() => { const v = n(x.ni); return v != null && Number.isInteger(v) && v >= -20 && v <= 19 ? v : null; })(),
    st: typeof x.st === 'string' && /^[A-Za-z]$/.test(x.st) ? x.st : null,
    vsz: nn(x.vsz, 1e9), mf: nn(x.mf, 1e9), io: nn(x.io, 1e4), rb: nn(x.rb, 1e7), wb: nn(x.wb, 1e7), sk: ii(x.sk, Number.MAX_SAFE_INTEGER),
  };
  for (const k of Object.keys(o)) if (o[k] == null) delete o[k];
  return o;
}
export function cleanProcs(p) {
  if (!isObj(p)) return null;
  return {
    n: n(p.n),
    top: arr(p.top, TOP_N).filter(isObj).map((x) => ({
      pid: n(x.pid), c: typeof x.c === 'string' && COMM_RE.test(x.c) ? x.c : '?',
      u: typeof x.u === 'string' && /^[A-Za-z0-9._@+-]{1,32}$/.test(x.u) ? x.u : null,
      cpu: n(x.cpu), sh: n(x.sh), rss: n(x.rss), th: n(x.th), et: n(x.et),
      ...procExtra(x), // v2.981 프로세스 세부 정보 — 아는 칸만 · 형식 · 범위 · 옛 엣지는 없음(읽는 쪽 null)
    })).filter((x) => x.pid != null),
    da: p.da === true ? true : p.da === false ? false : null,
    ...(isObj(p.apps) ? { apps: cleanApps(p.apps) } : {}),
  };
}

/* v3.16.0(⑯ C2) 커널 메시지 증분 — 아는 칸만 · 시각은 글자(부팅 뒤 초 · 소수 6자리) · 이름은 COMM · 20개 · 원문 칸은 없다. */
const KTS_RE = /^\d{1,10}(\.\d{1,6})?$/;
function cleanKm(k) {
  const ts = (v) => (typeof v === 'string' && KTS_RE.test(v) ? v : null);
  const rc = Number.isInteger(k.rc) && k.rc >= 0 && k.rc <= 255 ? k.rc : null;
  const boot = (() => { const x = n(k.boot); return x != null && x > 0 && x < 1e10 ? Math.round(x) : null; })();
  const oom = (Array.isArray(k.oom) ? k.oom.slice(0, 20) : []).filter(isObj).map((o) => ({ s: ts(o.s), c: typeof o.c === 'string' && COMM_RE.test(o.c) && !o.c.includes('*') ? o.c : null })).filter((o) => o.s && o.c);
  const en = Number.isInteger(k.en) && k.en >= 0 && k.en <= 1e9 ? k.en : null;
  const on = Number.isInteger(k.on) && k.on > 20 && k.on <= 1e9 ? k.on : null;
  return { rc, boot, oom, en, es: ts(k.es), last: ts(k.last), on, f: k.f === true, bid: typeof k.bid === 'string' && BOOT_ID_RE.test(k.bid) ? k.bid : null };
}
/**
 * 반증 M4 · M7: 커널 메시지는 대상마다 **표본 시각으로 50초에 한 번**만 받는다(정상 엣지는 60초에 한 번 싣는다 — 위조한 km 으로
 *   동기화마다 사건 수만 개를 만들어 기록 대기열에서 다른 서버의 분 묶음을 밀어내지 못하게) · 켜진 시각은 **중앙이 다시 계산**한다
 *   (옮긴 표본 시각 − 표본 가동 시간 — 엣지 시계를 믿지 않는다: 시계가 앞선 엣지의 최근 OOM 이 '미래' 로 버려졌다).
 */
export const KM_MIN_GAP_MS = 50_000;
export const KM_FIRST_GAP_MS = 5_000; // 첫 확인(f — 다시 연결한 새 세션)은 앞 확인 직후에도 온다(보는 화면을 열고 닫으면 주기가 바뀌어 다시 연결) — 짧은 간격만
const kmSeen = new Map(); // targetId → 마지막으로 받은 km 의 표본 시각(중앙 시각)
export function _resetKmGateForTest() { kmSeen.clear(); }
export function gateKm(id, ts, s) {
  if (!s.km) return true;
  const prev = kmSeen.get(id);
  const ok = s.up != null && (prev == null || ts - prev >= (s.km.f ? KM_FIRST_GAP_MS : KM_MIN_GAP_MS));
  if (!ok) { delete s.km; return false; }
  kmSeen.set(id, ts);
  if (kmSeen.size > 5000) kmSeen.delete(kmSeen.keys().next().value);
  s.km = { ...s.km, boot: Math.round(ts / 1000 - s.up) };
  return true;
}

/* v3.14.0(⑮) 앱 단위 묶음 — 아는 칸만 · 기준마다 APP_TOP · 이름은 서비스 · 프로그램 이름 규칙(또는 정해진 세 이름) · 수는 0 이상 · 상한. */
const APP_UNIT_RE = /^(?!.*\.\.)[A-Za-z0-9@_:-][A-Za-z0-9@._:-]{0,95}\.(service|scope)$/;
const APP_FIXED = new Set([APP_KERNEL, APP_SESSION, APP_NOSVC]);
function cleanApps(a) {
  const pos = (v, max) => { const x = n(v); return x == null || x < 0 || x > max ? null : x; };
  const one = (x, keyOk) => {
    if (!isObj(x) || typeof x.k !== 'string' || !keyOk(x.k)) return null;
    const io = ['all', 'part', 'none'].includes(x.io) ? x.io : 'none';
    const row = { k: x.k, n: pos(x.n, 1e6), th: pos(x.th, 1e7), cpu: pos(x.cpu, 1e6), rss: pos(x.rss, 1e9), io, un: pos(x.un, 1e5) };
    if (io !== 'none') { row.rb = pos(x.rb, 1e6); row.wb = pos(x.wb, 1e6); }
    if (typeof x.u === 'string' && /^[A-Za-z0-9._@+-]{1,32}$/.test(x.u)) row.u = x.u;
    return row.n == null ? null : row;
  };
  const list = (v, keyOk) => (Array.isArray(v) ? v.slice(0, APP_TOP).map((x) => one(x, keyOk)).filter(Boolean) : null);
  // v3.16.0 ⑯ 반증 H1: 서비스마다 프로세스 수(all) — 서비스 이름만 · 정수 · 상한 개수(필수 앱 알림 판정)
  let all = null;
  let allCut = a.allCut === true ? true : a.allCut === 'nonsvc' ? 'nonsvc' : false;   // 29회차 F6 · 30회차 E: 엣지가 잘랐다는 표시(아는 값만) — 여기서 상한 · 거른 칸이 있으면 true
  if (isObj(a.all)) {
    all = Object.create(null); let c = 0;
    for (const [k, v] of Object.entries(a.all)) { if (c >= APP_ALL_MAX) { allCut = true; break; } if (!APP_UNIT_RE.test(k)) { allCut = true; continue; } const x = n(v); if (x == null || !Number.isInteger(x) || x < 0 || x > 1e6) { allCut = true; continue; } all[k] = x; c += 1; }
  }
  // v3.57.0 묶음 B 반증(alerts F2 — 재현): 'nonsvc' 를 true 로 뭉개 엣지 서버에서는 30회차 E(없는 .service = 죽음)가 듣지 않았다 — 정제한 값 그대로
  return { sv: list(a.sv, (k) => APP_FIXED.has(k) || APP_UNIT_RE.test(k)), cm: list(a.cm, (k) => COMM_RE.test(k)) || [], ...(all ? { all, ...(allCut ? { allCut } : {}) } : {}) };
}

function cleanStatus(st, now, sentAt = null) {
  if (!isObj(st)) return null;
  return {
    state: enumOr(st.state, STATES, 'error'), error: strOf(st.error, 240),
    // 29회차 F2(재현): 표본 시각처럼 '보낸 시각 − 표본 시각' 으로 옮긴다 — 위쪽만 자르면 시계가 20초 늦은 엣지의 모든 서버가 '지연'(상태 나이 21초),
    //   시계가 앞선 엣지는 10분 전 상태도 지연이 아니었다.
    //   30회차 F(재현): 보낸 시각이 상태 시각보다 앞서면(sentAt 0 등 — 비정상) 나이를 믿을 수 없다 — 예전처럼 위쪽만 자른다('방금' 을 지어내지 않게).
    lastSampleAt: (() => { const v = n(st.lastSampleAt); if (v == null) return null; return sentAt != null && sentAt >= v ? edgeTimeToCentral(v, sentAt, now) : Math.min(v, now); })(),
    interval: INTERVALS.includes(n(st.interval)) ? n(st.interval) : null,
    osVerified: st.osVerified === true ? true : st.osVerified === false ? false : null,
    hello: cleanHello(st.hello),
  };
}

/** 엣지 공개키 보기(지문 · 공개키 · 종류만 — 개인키 칸은 애초에 없다). */
export function cleanKey(k) {
  if (!isObj(k)) return null;
  const pub = typeof k.publicKey === 'string' && /^(ecdsa-sha2-nistp(256|384|521)|ssh-ed25519|ssh-rsa) [A-Za-z0-9+/=]{20,8192}( [\x20-\x7e]{0,80})?$/.test(k.publicKey) ? k.publicKey : null;
  return {
    present: k.present === true, usable: k.usable === true, type: typeof k.type === 'string' && /^[a-z0-9-]{3,40}$/.test(k.type) ? k.type : null,
    fingerprint: typeof k.fingerprint === 'string' && /^SHA256:[A-Za-z0-9+/]{20,64}$/.test(k.fingerprint) ? k.fingerprint : null,
    publicKey: pub, source: enumOr(k.source, new Set(['env', 'generated', 'copied']), null), error: k.error ? strOf(k.error, 200) : undefined,
  };
}

/**
 * 엣지 연결 진단(v2.978) 정제 — 수치는 음수 · 비수치를 null 로, 상한으로 자른다. 시각은 **나이(ms)** 로만 받는다(엣지 시계를 믿지 않는다 —
 * 중앙이 수신 시각에서 빼 시각을 만든다 · 최대 7일). 글자는 마지막 오류 한 줄(200자) — 엣지 콘솔 원문이 아니라 워커가 만든 사유다.
 */
const DIAG_AGE_MAX = 7 * 86_400_000;
export function cleanDiag(d, now = Date.now()) {
  if (!isObj(d)) return null;
  const cnt = (v, max) => { const x = n(v); return x == null || x < 0 ? null : Math.min(max, Math.round(x)); };
  const age = cnt(d.lastErrorAgoMs, DIAG_AGE_MAX);
  const err = d.lastError ? strOf(d.lastError, 200).replace(/[\x00-\x1f\x7f]/g, ' ') : '';
  return {
    rttMs: cnt(d.rttMs, 600_000), fails: cnt(d.fails, 1_000_000), buffered: cnt(d.buffered, 100_000), dropped: cnt(d.dropped, 1e12),
    collectors: cnt(d.collectors, 1000), testsBusy: cnt(d.testsBusy, 1000), idleMs: cnt(d.idleMs, 3_600_000),
    lastError: err || null, lastErrorAt: err && age != null ? now - age : null,
  };
}

/**
 * v2.983 수집 부하 창 정제(엣지가 보낸 것) — 아는 칸만 · 수는 0 이상 상한 · 정수 칸은 정수 · 주기는 허용 목록. 모르는 칸 · 글자 · at · demo 는 버린다.
 * 필수 칸(windowS · cpuPct 중 하나라도 수가 아님)이 없으면 null.
 */
const numIn = (v, max) => { const x = n(v); return x == null || x < 0 ? null : Math.min(max, x); };
const intIn = (v, max) => { const x = n(v); return x == null || x < 0 || !Number.isInteger(x) ? null : Math.min(max, x); };
export function cleanLoad(l) {
  if (!isObj(l)) return null;
  const windowS = numIn(l.windowS, 600); const cpuPct = numIn(l.cpuPct, 100_000);
  if (windowS == null || cpuPct == null) return null;
  const groups = {};
  for (const g of ['base', 'topo', 'proc']) {
    const x = isObj(l.groups) && isObj(l.groups[g]) ? l.groups[g] : {};
    groups[g] = { pct: numIn(x.pct, 100_000), runs: intIn(x.runs, 100_000), msPerRun: numIn(x.msPerRun, 600_000) };
  }
  const by = isObj(l.bpsBy) ? l.bpsBy : {}; const per = isObj(l.bytesPerRun) ? l.bytesPerRun : {};
  return {
    windowS, cpuPct, serverPct: numIn(l.serverPct, 100), sshdPct: numIn(l.sshdPct, 100_000), groups,
    bps: numIn(l.bps, 1e10),
    bpsBy: { base: numIn(by.base, 1e10), topo: numIn(by.topo, 1e10), proc: numIn(by.proc, 1e10), self: numIn(by.self, 1e10) },
    bytesPerRun: { base: intIn(per.base, 1e9), topo: intIn(per.topo, 1e9), proc: intIn(per.proc, 1e9) },
    rssBytes: intIn(l.rssBytes, 1e12), sshdRssBytes: intIn(l.sshdRssBytes, 1e12), ncpu: intIn(l.ncpu, 4096),
    interval: INTERVALS.includes(n(l.interval)) ? n(l.interval) : null, procEvery: PROC_EVERY_CHOICES.includes(n(l.procEvery)) ? n(l.procEvery) : null,
    procs: intIn(l.procs, 1_000_000),
  };
}
/** v2.983 엣지 노드 표본 정제(diag.node) — 아는 칸만. 모두 수가 아니면 null. */
export function cleanNodeLoad(x) {
  if (!isObj(x)) return null;
  const out = {
    windowS: numIn(x.windowS, 3600), cpuPct: numIn(x.cpuPct, 100_000), fmPct: numIn(x.fmPct, 100_000), rssBytes: intIn(x.rssBytes, 1e13),
    elMaxMs: numIn(x.elMaxMs, 600_000), eluPct: numIn(x.eluPct, 100), rxBps: numIn(x.rxBps, 1e10), sessions: intIn(x.sessions, 10_000), txBps: numIn(x.txBps, 1e10),
  };
  return Object.values(out).some((v) => v != null) ? out : null;
}

/**
 * 엣지 시각 → 중앙 시각. 엣지 시계를 믿지 않는다 — '보낸 시각 − 표본 시각'(나이)만 쓰고 수신 시각에서 뺀다.
 * 미래(나이 < 0)는 수신 시각으로, 너무 오래된 것(BACKLOG_MS 초과)은 BACKLOG_MS 로 자른다. 값이 없으면 null.
 */
export function edgeTimeToCentral(t, sentAt, now) {
  const v = n(t);
  if (v == null) return null;
  const age = sentAt != null ? Math.max(0, sentAt - v) : 0;
  return Math.max(now - BACKLOG_MS, Math.min(now, now - age));
}
export const EDGE_BACKLOG_MS = BACKLOG_MS;

/** 엣지가 실을 수 있는 미룸 수(agent/focusMonWorker.js RETRY_DEFER_MAX 와 같게 — 시험 대조). */
export const RETRY_HOLD_MAX = 200;
/** 엣지가 기다리는 ‘다시 연결’ id → 그 엣지가 **지금** 맡은 대상의 접속처(글자 id 만 · 상한 · 중복 한 번). */
export function retryHoldFor(ids, mine) {
  const out = []; const seen = new Set();
  for (const id of arr(ids, RETRY_HOLD_MAX)) {
    if (typeof id !== 'string' || id.length > 64 || seen.has(id)) continue;
    seen.add(id);
    const t = mine.get(id);
    if (t) out.push({ id, host: t.host, port: t.port, username: t.username });
  }
  return out;
}

/** 한 본문에서 읽는 ‘받은 다시 연결’ 알림 수 — 엣지는 한 응답에서 RETRY_PER_SYNC(agent/focusMonWorker.js)건까지만 받아 기억한다(그보다 넉넉히 — 시험 대조). */
export const RETRY_ACK_MAX = 200;
/**
 * 엣지가 알린 ‘받은 다시 연결’(본문 retryAck: { 대상 id: 표지 }) 정제 — 객체만 · 그 엣지가 **지금** 맡은 대상만 · 표지는 중앙이 만든 꼴(hex 12자)만 · 상한.
 * @returns {Map<string, string>}
 */
export function cleanRetryAck(v, mine) {
  const m = new Map();
  if (!isObj(v)) return m;
  let seen = 0;
  for (const id in v) {
    if (!Object.prototype.hasOwnProperty.call(v, id)) continue;
    seen += 1;
    if (seen > RETRY_ACK_MAX) break;
    const rq = v[id];
    if (mine.has(id) && typeof rq === 'string' && store.EDGE_RETRY_RQ_RE.test(rq)) m.set(id, rq);
  }
  return m;
}

/**
 * 동기화 한 번 처리.
 * @param {string} agent  토큰으로 인증된 엣지 이름
 * @param {object} body
 * @returns {object} 응답 본문
 */
export function handleEdgeSync(agent, body, now = Date.now()) {
  const b = isObj(body) ? body : {};
  const key = String(agent || '').toLowerCase();
  // 등록부를 못 읽으면 빈 목록(200)을 주지 않는다 — 엣지가 수집기를 다 닫고 '대상 없음' 으로 잘못 기록한다(반증 10번 · registryUnreadable 규약).
  { const le = registryLoadError(); if (le) return { ok: false, code: 'registryUnreadable', reason: `중앙의 집중 모니터링 등록부를 읽지 못했습니다 — 중앙 관리자가 확인해야 합니다(${unreadableNote(le, { short: true })}).` }; }   // 조치는 오류 종류로(랙 17회차 F1)
  const mine = new Map(listTargets().filter((t) => String(t.agent || '').toLowerCase() === key).map((t) => [t.id, t]));
  const sentAt = n(b.sentAt);
  const toCentral = (t) => edgeTimeToCentral(t, sentAt, now);
  const got = { samples: 0, procs: 0, foreign: 0, bad: 0, idle: 0 };
  const perTarget = new Map();
  // 지금 수집 중이거나 막 끝난 수집의 대상만 받는다 — 아무도 시작하지 않은 대상의 값을 엣지가 밀어 넣어 메모리 · DB 를 채우지 못하게(반증 1번).
  const accepting = store.acceptingTargetIds(now);
  // v3.57.0 묶음 B 반증 F2(재현): 주소 · 담당 노드를 고친 뒤 깨우기 동기화가 예전 서버의 밀린 표본을 실어 와 지운 지금 값 · OS 를 다시 채우고 '재부팅' 사건을 만들었다.
  //   엣지는 수집기를 연 기계 열쇠(ep)를 값마다 붙인다 — 지금 열쇠와 다르면 받지 않는다(oldEp). 열쇠가 없는 옛 엣지는 바뀐 뒤 동기화 두 번 받지 않는다(store.edgeFenced).
  const epNow = new Map([...mine].map(([id, t]) => [id, store.machineKeyOf(t)]));
  const oldEp = (id, ep, hello = null) => (typeof ep === 'string' && store.MACHINE_KEY_RE.test(ep) ? ep !== epNow.get(id) : store.edgeFenced(id, now, hello));
  const skipOld = (id, ep, hello = null) => { if (!oldEp(id, ep, hello)) return false; got.oldEp = (got.oldEp || 0) + 1; return true; };
  for (const x of arr(b.samples, MAX_SAMPLES)) {
    if (!isObj(x) || typeof x.id !== 'string') { got.bad += 1; continue; }
    if (!mine.has(x.id)) { got.foreign += 1; continue; }
    if (!accepting.has(x.id)) { got.idle += 1; continue; }
    if (skipOld(x.id, x.ep, isObj(x.hello) ? cleanHello(x.hello) : null)) continue;
    const c = (perTarget.get(x.id) || 0) + 1; perTarget.set(x.id, c);
    if (c > MAX_PER_TARGET) { got.bad += 1; continue; }
    const ts = toCentral(x.t); const s = cleanSample(x.s);
    if (ts == null || !s) { got.bad += 1; continue; }
    if (!gateKm(x.id, ts, s)) got.kmDropped = (got.kmDropped || 0) + 1;
    if (store.ingestSample(x.id, ts, s, cleanHello(x.hello), now)) got.samples += 1;
  }
  for (const id of perTarget.keys()) store.flushReopened(id); // 늦은 표본은 분마다 한 번만 다시 쓴다
  for (const x of arr(b.procs, 2000)) {
    if (!isObj(x) || typeof x.id !== 'string') { got.bad += 1; continue; }
    if (!mine.has(x.id)) { got.foreign += 1; continue; }
    if (!accepting.has(x.id)) { got.idle += 1; continue; }
    if (skipOld(x.id, x.ep)) continue;
    const ts = toCentral(x.t); const p = cleanProcs(x.p);
    if (ts == null || !p) { got.bad += 1; continue; }
    if (store.ingestProcs(x.id, ts, p)) got.procs += 1;
  }
  if (isObj(b.status)) {
    for (const [id, st] of Object.entries(b.status).slice(0, MAX_TARGETS)) {
      if (!mine.has(id)) { got.foreign += 1; continue; }
      if (isObj(st) && skipOld(id, st.ep)) continue; // 예전 서버 수집기의 '연결됨 · OS' · 멈춤을 새 서버의 것처럼 두지 않는다
      const c = cleanStatus(st, now, sentAt);   // 보낸 시각이 없거나 상태 시각보다 앞서면(옛 · 비정상 엣지) 예전처럼 위쪽만 자른다(나이 0 으로 '방금' 을 지어내지 않게)
      if (c) store.setStatus(id, { ...c, via: 'edge' }, now);
    }
  }
  for (const x of arr(b.tests, 50)) {
    if (!isObj(x) || !mine.has(x.id) || !isObj(x.result)) continue;
    // 시험은 접속처 전체(노드 · 주소 · 포트 · 계정)의 결과 — 엣지가 돌려준 표지가 지금 접속처와 다르면 예전 접속처의 것이다
    //   반증 EDGE-F2: 버린 결과 때문에 새 시험이 60초(다시 배달 간격) 늦지 않게 바로 다시 배달한다(엣지는 같은 서버의 시험이 돌고 있으면 새 시험을 건너뛴다) ·
    //   표지가 없는 옛 엣지: 접속처를 바꿀 때 엣지에서 돌던 시험이 있었으면 그 뒤 첫 결과 하나는 그것이다(store.takeStaleTest — 시험은 표본보다 늦게 끝나 울타리만으로는 못 막는다) ·
    //   기계가 바뀐 직후(울타리 동안)의 결과도 받지 않는다 — 예전 주소의 '연결됨' 이 새 주소의 결과로 남지 않게
    const tagged = typeof x.ep === 'string' && /^[a-f0-9]{12}$/.test(x.ep);
    if (tagged ? x.ep !== endpointKey(mine.get(x.id)) : (store.takeStaleTest(x.id, now) || store.edgeFenced(x.id, now))) { got.oldEp = (got.oldEp || 0) + 1; store.redeliverTest(x.id); continue; }
    const r = x.result;
    store.putTestResult(x.id, { ok: r.ok === true, kind: enumOr(r.kind, TEST_KINDS, 'unreachable'), error: r.error ? strOf(r.error, 240) : '', hello: cleanHello(r.hello), ms: n(r.ms), via: 'edge' }, now);
  }
  // v2.983 수집 부하 — 이 엣지가 맡고 지금 받는 대상만 · 정제(cleanLoad 화이트리스트) · 시각은 수신 시각
  if (isObj(b.load)) {
    for (const [id, l] of Object.entries(b.load).slice(0, MAX_TARGETS)) {
      if (!mine.has(id)) { got.foreign += 1; continue; }
      if (!accepting.has(id)) { got.idle += 1; continue; }
      if (isObj(l) && skipOld(id, l.ep)) continue;
      const c = cleanLoad(l);
      if (c) store.setLoad(id, { ...c, via: 'edge' }, now); else got.bad += 1;
    }
  }
  const diag = cleanDiag(b.diag, now); // 노드 카드 진단 · 아래 시험 배달(진행 중 시험 수)이 같은 정제값을 쓴다
  const node = isObj(b.diag) ? cleanNodeLoad(b.diag.node) : null;
  // 반증 F1: 맡은 서버가 없거나 수집기가 0 인 엣지의 표본은 받지 않는다(집중 모니터링을 쓰지 않아도 엣지마다 분당 한 줄이 쌓였다) · 같은 표본의 재전송은 store 가 거른다
  if (node && mine.size > 0 && node.sessions > 0) store.setNodeLoad(key, node, now);
  store.noteEdgeSync(agent, { version: typeof b.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(b.version) ? b.version : '', key: cleanKey(b.key), diag }, now);

  // v3.11.0 디스크 점검 — 그 엣지가 맡은 대상의 작업만 · 결과는 원문으로 받아 중앙이 해석한다(audit/service cleanEdgeResult · analyzeRun)
  const audit = handleEdgeAudit(key, mine, b.audit, now);
  const bench = handleEdgeBench(key, mine, b.bench, now);
  // 측정 도구 자동 설치도 root 작업이다 — 엣지가 '맡은 서버 목록에 있는 대상' 만 돌리므로 그 목록을 함께 싣는다
  if (bench?.jobs.some((j) => j.mode === 'install') && !audit.known) audit.known = [...mine.values()].slice(0, KNOWN_MAX).map((t) => ({ id: t.id, name: t.name, host: t.host, port: t.port, username: t.username }));
  const desired = store.desiredFor(key, (id) => mine.get(id) || null, now);
  // v3.122.1 반증 3회차(확정 1): ‘다시 연결’ 은 엣지가 **받았다고 알릴 때까지** 들고 있다가 다시 싣는다(store.js ‘다시 연결’ 주석).
  //   받았다고 알릴 줄 아는 엣지 = 본문에 retryAck 칸이 있다(빈 객체여도). 옛 판 엣지는 예전 그대로 꺼내면 지운다(다시 보내면 받을 때마다 다시 로그인한다).
  //   다시 싣는 것(again)은 **그 응답에 같이 실었던** 연결 시험(withTest)도 다시 배달한다 — 엣지는 그 응답을 받지 못했다(안 하면 시험만 60초 늦게 가
  //   ‘정지를 풀었는데 시험이 없는’ 틈이 생긴다). 다른 응답으로 먼저 간 시험은 건드리지 않는다(엣지에서 돌고 있을 수 있다 — 다시 주면 클릭 한 번에 로그인 두 번).
  //   시험 배달(pendingTestsFor)보다 먼저 정하고, 배달한 뒤에 이번 응답에 같이 실은 시험을 적어 둔다(noteEdgeRetryTests).
  //   반증 5회차(확정 A): 다시 싣는 것은 **처음 실어 보낸 그 프로세스에게만**(본문 retryBoot — 엣지가 시작할 때 만든 표지). 엣지의 ‘받은 표지’ 기억은 메모리라
  //   다시 시작한 엣지에 다시 보내면 한 번 더 한다(로그인 2 → 4회 — 실제 프로세스 종료로 재현). 표지가 다르면 지우고 콘솔에 남긴다(실행 여부를 알 수 없다 —
  //   같이 보낸 시험은 건드리지 않는다: 예전 규칙대로 60초 뒤 다시 가 지금 상태를 보여 준다). 표지를 싣지 않았거나 꼴이 틀리면 옛 판 엣지로 다룬다(다시 보내지 않는다).
  const boot = typeof b.retryBoot === 'string' && store.EDGE_RETRY_BOOT_RE.test(b.retryBoot) ? b.retryBoot : '';
  const ackMode = isObj(b.retryAck) && boot !== '';
  if (ackMode) store.ackEdgeRetries(key, cleanRetryAck(b.retryAck, mine));
  let lostRetries = 0;
  const onLost = () => { lostRetries += 1; };
  const retryList = ackMode ? store.pendingEdgeRetries(key, now, (id) => mine.has(id), boot, onLost) : store.takeEdgeRetries(key, now, onLost).filter((id) => mine.has(id)).map((id) => ({ id }));
  // 버릴 때마다 남긴다(사람이 누른 만큼만 생긴다 · 이름은 토큰으로 인증된 엣지 이름) — 까닭을 하나로 단정하지 않는다
  if (lostRetries) console.warn(`[focusmon] 엣지 ${key} 에 이미 보낸 ‘다시 연결’ ${lostRetries}건을 다시 보내지 않고 지웠습니다 — 그 엣지가 다시 시작했거나(또는 같은 이름의 엣지가 둘) 옛 판으로 바뀌어, 앞서 받은 쪽이 실행했는지 알 수 없습니다. 화면의 시험 결과가 ‘거부로 멈춤’ 이면 다시 누르세요`);
  for (const x of retryList) if (x.again && x.withTest) store.redeliverTest(x.id);
  const tests = store.pendingTestsFor(key, now, { busy: diag ? diag.testsBusy : null }).filter((id) => mine.has(id)).map((id) => { const t = mine.get(id); return { id, host: t.host, port: t.port, username: t.username, ep: endpointKey(t) }; });
  if (ackMode) store.noteEdgeRetryTests(key, tests.map((t) => t.id));
  store.edgeFenceSynced([...mine.keys()]); // 옛 엣지 울타리 — 이 엣지의 동기화 한 번을 마쳤다(본문은 위에서 거름)
  return {
    ok: true, now, validUntil: now + VALID_MS,
    // v2.983 procEvery — 프로세스 표본 주기(중앙 설정 · v3.16.0 자동 조절) · v3.57.0 ep — 기계 열쇠(엣지가 그 수집기의 값에 붙여 돌려보낸다)
    targets: desired.map((d) => ({ id: d.id, host: d.host, port: d.port, username: d.username, interval: d.interval, procEvery: procEveryFor(d.id, getSettings().procEvery), ep: epNow.get(d.id) })),
    // retries(id) 는 옛 판 엣지용 · retryTargets(v2.978)는 접속 정보까지 — 수집 중이 아닌 대상(시험만 한 서버)의 인증 정지도 엣지가 풀 수 있게.
    //   예전에는 엣지가 수집 목록에서만 대상을 찾아, 시험만 한 서버의 '다시 연결' 이 아무것도 풀지 못했다(사용자 보고 2026-11-12 — 키를 넣어도 '거부로 멈춤').
    //   rq(v3.122.1) = 받았다고 알릴 표지 — 받았다고 알릴 줄 아는 엣지(본문에 retryAck 객체 + retryBoot)에게만 싣는다.
    retries: retryList.map((x) => x.id),
    retryTargets: retryList.map((x) => { const t = mine.get(x.id); return { id: x.id, host: t.host, port: t.port, username: t.username, ...(x.rq ? { rq: x.rq } : {}) }; }),
    // v3.122.1 반증 F1: 엣지가 60초 문 때문에 미뤄 둔 ‘다시 연결’ 의 id(retryWait)에 **지금 접속처**를 답한다 — 엣지는 여기 있는 것만, 접속처가 같을 때만 실행한다.
    //   그 엣지가 맡은 대상만(삭제 · 다른 노드로 옮긴 것은 빠진다 → 엣지가 버린다). 칸을 실은 엣지에게만 답한다(옛 엣지는 모른다).
    ...(Array.isArray(b.retryWait) ? { retryHold: retryHoldFor(b.retryWait, mine) } : {}),
    tests,
    ...(audit.jobs.length || audit.ack.length || audit.cancel.length || audit.known ? { audit } : {}),
    ...(bench && (bench.jobs.length || bench.ack.length || bench.cancel.length || bench.stop.length) ? { bench } : {}),
    ensureKey: mine.size > 0,
    // v2.978 시작 지연 줄이기: 맡은 서버가 있는 엣지는 쉬는 동안에도 이 주기로 조회한다(깨우기가 닿지 않는 중계 엣지 — 예전 30초 고정).
    // 맡은 서버가 없으면 싣지 않는다(엣지 기본 30초). 옛 판 엣지는 이 칸을 모르고 30초를 쓴다.
    ...(mine.size > 0 ? { idleMs: getSettings().edgeIdleSec * 1000 } : {}),
    accepted: got,
  };
}

/** 엣지에 집중 모니터링이 처음 실린 판(안내 문구용 — 게이트가 아니다. featureMinEdgeVersion 규약). */
export const FOCUS_EDGE_TITLE_RE = /특수 기능 › 서버 › 집중 모니터링/;
/** 엣지 연결 진단 · 쉬는 주기 단축이 처음 실린 판(v2.978 표지 — 릴리스 노트 제목에 그대로 넣는다). */
export const FOCUS_DIAG_TITLE_RE = /서버 집중 모니터링 — CSV 대량 등록/;
export const focusEdgeMinVersion = (o) => featureMinEdgeVersion(FOCUS_EDGE_TITLE_RE, o);
export const focusDiagMinVersion = (o) => featureMinEdgeVersion(FOCUS_DIAG_TITLE_RE, o);

/**
 * 엣지 깨우기 — 수집 시작 · 시험 · 다시 연결 때 한 번(실패해도 엣지의 쉬는 주기 조회가 받는다). 결과는 노드 카드 진단에 남긴다(v2.978).
 * 옛 판(경로 없음 → 401/404)은 kind 'old-version'. 이름 검사는 pullFromEdge 의 등록부 조회가 한다(등록부에 없는 이름은 접속하지 않는다).
 */
export async function wakeEdge(agent, { by = 'auto', pull = pullFromEdge } = {}) {
  let out;
  try {
    const r = await pull(agent, '/api/collector/focus-mon/wake', {
      method: 'POST', jsonBody: {}, retries: 0, timeoutMs: 8_000, missing401: true, minVersion: focusEdgeMinVersion(),
      what: '서버 집중 모니터링을 엣지에서 돌릴', label: '엣지 집중 모니터링 깨우기', bodyOk: (body) => isObj(body) && body.ok === true,
    });
    out = { ok: !!r.ok, kind: r.ok ? 'ok' : (r.kind || 'error'), ms: n(r.ms), reason: r.ok ? '' : strOf(r.reason, 200) };
  } catch (e) { out = { ok: false, kind: 'error', ms: null, reason: String(e?.message || e).slice(0, 160) }; }
  store.noteEdgeWake(agent, { ...out, by });
  return out;
}
setWakeImpl((agent) => { wakeEdge(agent).catch(() => {}); });
// v3.16.0 ⑯ C1 — 알림 발송(기존 채널 대기열) · 정비 창 판정기(베어메탈 사용률의 정비 창 — 처음 쓸 때 불러온다)
// 반증 L6: 발송 결과를 포탈 '최근 통지' 에 남기고(같은 엔진 밖 발송인 ipam/changeNotify 와 같은 길) 판정(delivered · failed · skipped)을 돌려준다 — failed 면 다음 주기에 다시
setAlertDeps({ send: async (a) => { let res = []; try { res = await enqueueNotify(a); } catch (e) { res = [`queue:err ${String(e?.message || e).slice(0, 120)}`]; } try { noteEventSent(a, res); } catch { /* 최근 통지는 보조 */ } return deliveryOutcome(res); }, maintJudge: async (now) => (await import('../bmusage/maint/runtime.js')).maintJudge({ now }) });
