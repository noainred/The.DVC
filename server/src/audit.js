/**
 * Audit log — records security/operational actions (who did what, when) so the
 * portal's write operations (VM 생성, 원격접속, 설정 변경 등)이 추적된다. Appended
 * to CONFIG_DIR/audit.ndjson (one JSON per line), capped to the most recent
 * AUDIT_MAX lines; older lines move to CONFIG_DIR/audit-archive/audit-YYYY-MM.ndjson
 * and are kept AUDIT_RETENTION_DAYS (v3.102 D12). Read-only viewing via the admin API.
 */

import fs from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { config } from './config.js';
import { atomicWriteFileSync } from './util/atomicWrite.js';
import { refuseWorkerWrite, inCollectWorker, workerNote } from './util/workerMode.js'; // 수집 작업자는 감사 로그를 직접 쓰지 않는다(포탈이 남긴다)
import { clientIp } from './util/rateLimit.js'; // v2.479(감사 코어 B-4): XFF 는 TRUST_PROXY 일 때만
import { inRetryWindow } from './util/jsonFileRead.js'; // 시간 창 판정 하나(벽시계가 뒤로 가도 창이 늘지 않는다)
import { envPositive } from './util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)

const FILE = path.join(config.configDir, 'audit.ndjson');
const MAX = envPositive(process.env.AUDIT_MAX, 20000);
/**
 * v3.102(결정 D12 — 사용자 '작업 기록 보관 3년'): 줄 수 상한(MAX)을 넘어 앞에서 잘리는 줄은 **버리지 않고** 달별 보관 파일
 *   (`audit-archive/audit-YYYY-MM.ndjson`)로 옮긴다. 보관 파일은 보관 기간(기본 1,095일 = 3년)이 지난 달만 지운다.
 *   지금 파일(audit.ndjson)은 예전처럼 최근 MAX 줄 — 화면 · 검색 · 로그인 기록 이관이 읽는 곳은 바뀌지 않는다.
 */
const ARCHIVE_DIR = path.join(config.configDir, 'audit-archive');
export const AUDIT_RETENTION_DAYS = envPositive(process.env.AUDIT_RETENTION_DAYS, 1095);
const ARCHIVE_NAME_RE = /^audit-(\d{4})-(0[1-9]|1[0-2])\.ndjson$/;   // 달은 01~12 만(반증 3 — 00 · 13 을 받으면 1900년으로 계산돼 곧바로 지워졌다)
// v3.102 작업 기록 전수: 결과 값(실패 · 거부 줄에만 싣는다)과 그 한글 표기. auditLine · listAudit · 미들웨어가 함께 쓰므로 맨 위에 둔다(TDZ).
export const AUDIT_RESULTS = new Set(['ok', 'denied', 'fail', 'error']);
const RESULT_WORD = { denied: '거부', fail: '실패', error: '오류' };

// Human labels for the auto-logged admin/remote write routes (method + path).
function describe(method, urlPath) {
  const p = urlPath.replace(/^\/api/, '');
  if (method === 'GET') return `내보내기 · 내려받기 ${p}`;   // GET 이 여기 오는 것은 민감한 조회(D11)뿐
  const rules = [
    [/^\/admin\/vcenters\/.+$/, { PUT: 'vCenter 수정', DELETE: 'vCenter 삭제' }],
    [/^\/admin\/vcenters$/, { POST: 'vCenter 추가' }],
    [/^\/admin\/vcenter-order$/, { PUT: 'vCenter 순서 변경' }],
    [/^\/admin\/nsx\/managers/, { POST: 'NSX Manager 추가', PUT: 'NSX Manager 수정', DELETE: 'NSX Manager 삭제' }],
    [/^\/admin\/data-source$/, { PUT: '데이터 소스 변경' }],
    [/^\/alarm-mutes$/, { POST: '알람 음소거 규칙 추가' }],
    [/^\/alarm-mutes\/.+$/, { DELETE: '알람 음소거 규칙 삭제' }],
    [/^\/vms\/upgrade-tools$/, { POST: 'VMware Tools 업그레이드(게스트 재부팅 가능)' }],
    [/^\/admin\/provision\/jobs$/, { POST: 'VM 생성 작업 시작' }],
    [/^\/admin\/provision\/saved/, { PUT: '저장작업 메모/태그 수정', DELETE: '저장작업 삭제' }],
    [/^\/admin\/users/, { POST: '사용자 추가', PUT: '사용자 수정', DELETE: '사용자 삭제' }],
    [/^\/admin\/ipam\/settings$/, { PUT: 'IPMS 설정 변경' }],
    [/^\/admin\/packages\/settings$/, { PUT: '패키지 저장소 설정 변경' }],
    [/^\/admin\/packages\/download$/, { POST: '패키지 다운로드' }],
    [/^\/remote\/mappings/, { POST: '원격접속 매핑 생성', DELETE: '원격접속 매핑 삭제' }],
    [/^\/remote\/proxies/, { POST: '중계서버 저장', DELETE: '중계서버 삭제' }],
    [/^\/remote\/config$/, { PUT: '중계서버 설정 변경' }],
    [/^\/remote\/deploy$/, { POST: 'HAProxy 배포' }],
    [/^\/tools\/ipam\/annotation$/, { PUT: 'IP 메모/태그 저장' }],
    [/^\/upgrade\/apply$/, { POST: '업그레이드 적용' }],
    [/^\/upgrade\/restart$/, { POST: '서비스 재시작' }],
    [/^\/upgrade\/settings$/, { PUT: '자동 업그레이드 설정 변경' }],
    [/^\/upgrade\/bundle$/, { POST: '업그레이드 번들 업로드' }],
    [/^\/upgrade\/check$/, { POST: '업그레이드 확인' }],
    [/^\/ping\/targets/, { POST: 'Ping 대상 추가', PUT: 'Ping 대상 수정', DELETE: 'Ping 대상 삭제' }],
    [/^\/ping\/seed-vcenters$/, { POST: 'Ping 대상 vCenter 시드' }],
    [/^\/ping\/vcport\/ports$/, { PUT: 'vCenter 포트 점검 설정 변경' }],
    [/^\/admin\/usage\/settings$/, { PUT: '기능 사용 기록 설정 변경' }],   // v2.913 설정 › 사용자 › 기능 사용 현황
    [/^\/admin\/usage\/purge$/, { POST: '기능 사용 기록 삭제' }],
  ];
  for (const [re, map] of rules) if (re.test(p) && map[method]) return map[method];
  return `${method} ${p}`;
}

/**
 * 감사 필드는 **무조건 문자열**이다(v2.569).
 *
 * ⚠⚠ 왜 강제하는가 — 실제 사고: 라우트 11곳이 `logAudit(req, '액션', {...})` 로 불러
 * **express `req` 를 옵션 객체 자리에** 넘겼다. 이 함수는 첫 인자를 구조분해하므로
 * `user = req.user` 가 되어 `{username, role, name, scope, mustEnrollOtp}` **객체가 그대로**
 * 파일에 저장됐고, 감사 로그 화면이 그것을 React 자식으로 렌더하다
 * **Minified React error #31 로 설정 탭 전체가 죽었다**(사용자 신고, v2.568 실화면).
 * 같은 호출이 `action` 도 잃어(= `req.action` 이 undefined) 기록이 무의미해졌다.
 *
 * 그래서 방어선을 두 개 둔다 — 여기(쓰기)와 `listAudit`(읽기). 쓰기만 고치면 **이미 저장된
 * 줄**이 계속 화면을 죽이고, 읽기만 고치면 새 줄이 계속 오염된다. 둘 다 유지할 것.
 */
function auditStr(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  // 객체가 왔다 — 잘못된 호출이다. 값을 **지어내지 않고** 아는 이름만 되살린다.
  if (typeof v === 'object') {
    const name = typeof v.username === 'string' ? v.username : '';
    return name || '(형식 오류)';
  }
  return String(v);
}

/**
 * v2.606(감사 SEC2606-06): target·detail 한 칸의 상한. AUDIT_MAX 는 **줄 수** 기준이라, 요청 1건이 16KB 줄을 만들면
 * 파일이 수백 MB 로 자라고 500건마다 도는 트림(readFileSync+split)이 이벤트 루프를 수 초 막는다. 모든 호출부를 여기서 막는다.
 * 잘랐다는 사실은 값 끝에 밝힌다(조용한 절단 금지).
 */
export const AUDIT_FIELD_MAX = 1000;
export const AUDIT_TRUNC_MARK = '…(잘림)';
function auditClip(s) {
  return s.length > AUDIT_FIELD_MAX ? s.slice(0, AUDIT_FIELD_MAX) + AUDIT_TRUNC_MARK : s;
}
/**
 * v2.689(B2): `ip`·`xff` 칸의 상한. IP 는 IPv6 + 존 표기까지 64자면 충분하고, 예전에는 상한이 없어 헤더 한도(16KB)까지
 * 한 줄에 실렸다(로그인 성공·잠금 차단 줄은 출처당 게이트가 없다). 잘랐다는 사실은 값 끝에 밝힌다.
 */
export const AUDIT_IP_MAX = 64;
function auditIpClip(s) {
  return s.length > AUDIT_IP_MAX ? s.slice(0, AUDIT_IP_MAX) + AUDIT_TRUNC_MARK : s;
}

export function logAudit(opts = {}, ...rest) {
  // ⚠ `logAudit(req, '액션', {...})` 오용 감지 — 조용히 넘기면 위 사고가 반복된다.
  //   express req 는 `method`·`headers` 를 갖는다(감사 옵션 객체에는 없다).
  if (opts && typeof opts === 'object' && opts.headers && opts.method && rest.length) {
    console.warn(`[audit] logAudit(req, …) 오용 — 옵션 객체로 호출할 것 (action=${String(rest[0]).slice(0, 60)})`);
    const [action, extra] = rest;
    opts = {
      user: opts.user?.username || 'unknown', action,
      detail: extra && typeof extra === 'object' ? JSON.stringify(extra).slice(0, 300) : String(extra ?? ''),
      ip: opts.ip || '',
    };
  }
  markRouteWrote();
  if (inCollectWorker()) { relayFromWorker([opts]); return; }
  try { appendLines(auditLine(opts, new Date().toISOString()), 1); } catch { /* best effort */ }
}

/**
 * v3.102: 요청 하나의 '라우트가 이미 감사 줄을 남겼나' 표지. 실패 · 거부를 미들웨어가 자동으로 남기게 되면서, 실패를 직접 남기는
 *   라우트(보안 자료 가져오기 '(실패)' 등 — 사유가 더 자세하다)와 두 줄이 됐다. 라우트가 남겼으면 미들웨어는 실패 줄을 더하지 않는다.
 *   성공 줄은 예전 규칙 그대로(라우트는 res.locals.auditDetail 로 한 줄에 싣는다 — 이 표지로 성공 줄을 빼지 않는다).
 */
const routeAudit = new AsyncLocalStorage();
function markRouteWrote() { const st = routeAudit.getStore(); if (st) st.wrote = true; }

/**
 * 수집 작업자 안의 감사 줄은 통로로 포탈에 보낸다(포탈이 logAuditMany 로 남긴다 — collectWorker/notes.js). 작업자가 직접 붙이면 두 프로세스가 같은 파일을
 * 붙이고 줄여 줄이 섞이거나 사라지고, 조용히 버리면 감사 기록이 무음으로 빠진다. 글자 칸만 보낸다(ip · xff 는 요청이 없는 작업자에 해당 없음).
 */
function relayFromWorker(list) {
  const pick = (o) => ({ user: auditStr(o?.user) || 'system', action: auditStr(o?.action), target: auditClip(auditStr(o?.target)), detail: auditClip(auditStr(o?.detail)) });
  workerNote('audit', list.slice(0, 200).map(pick));
}

/** 감사 한 줄(정제 · 칸 상한 — logAudit · logAuditMany 공용). */
function auditLine(opts, at) {
  const { user = 'unknown', action, target = '', detail = '', ip = '', xff = '', result = '', status = '' } = opts || {};
  // `xff`(선택): 로그인 경로가 남기는 X-Forwarded-For 원문(판정에 쓰지 않는 참고값). 비어 있으면 키를 싣지 않는다.
  const xffStr = auditIpClip(auditStr(xff));
  return JSON.stringify({
    at,
    user: auditStr(user) || 'unknown',
    // v3.102(반증 F1): action 도 상한 — describe() 의 대체값이 경로 전체를 담아, 실패 줄이 생긴 뒤 15KB 경로 한 번이 16KB 줄이 됐다(실측).
    action: auditClip(auditStr(action)),
    target: auditClip(auditStr(target)),
    detail: auditClip(auditStr(detail)),
    ip: auditIpClip(auditStr(ip)),
    ...(xffStr ? { xff: xffStr } : {}),
    // v3.102(작업 기록 전수): 실패 · 거부 줄만 결과를 싣는다(성공 줄은 예전 모양 그대로 — 화면 · 집계가 '결과 없음 = 성공' 으로 읽는다).
    ...(AUDIT_RESULTS.has(result) && result !== 'ok' ? { result, status: auditStr(status).slice(0, 3) } : {}),
  }) + '\n';
}
function appendLines(text, n) {
  refuseWorkerWrite(FILE);   // 두 프로세스가 같은 파일을 붙이고 · 줄이면 줄이 섞이거나 사라진다 — 작업자의 사실은 통로로 포탈에 간다
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.appendFileSync(FILE, text, { mode: 0o600 });
  ensurePerms();
  maybeTrim(n);
}

/**
 * v3.77.0(스냅샷 보류 결정 2 — 사용자 '결정 1 2 3 권장안대로 구현해줘'): 한 요청이 여러 건을 바꿀 때 **건마다 한 줄**을 남긴다 —
 *   줄마다 logAudit 을 부르면 줄마다 동기 append(+ 500줄마다 파일 전체를 읽는 정리)라 2,000건이면 이벤트 루프를 막는다.
 *   여기서는 줄을 모아 **한 번에** 쓰고 정리 셈은 줄 수만큼 올린다(정리는 많아야 한 번). 같은 시각(at)을 찍어 한 요청의 줄임을 밝힌다.
 *   오용 감지(req 를 넘김)는 logAudit 하나에만 있다 — 여기는 옵션 객체 배열만 받는다(아니면 그 줄을 건너뛴다).
 * @param {object[]} list logAudit 과 같은 옵션 객체들
 */
export function logAuditMany(list) {
  const xs = Array.isArray(list) ? list.filter((o) => o && typeof o === 'object' && !(o.headers && o.method)) : [];
  if (!xs.length) return;
  markRouteWrote();
  if (inCollectWorker()) { relayFromWorker(xs); return; }
  const at = new Date().toISOString();
  try { appendLines(xs.map((o) => auditLine(o, at)).join(''), xs.length); } catch { /* best effort */ }
}

// mode 옵션은 신규 생성 시에만 적용되므로, 프로세스당 1회 0600을 보장한다(append 핫패스 보호).
let permsEnsured = false;
function ensurePerms() {
  if (permsEnsured) return;
  permsEnsured = true;
  try { fs.chmodSync(FILE, 0o600); } catch { /* */ }
}

// 카운터는 프로세스 메모리라, 자동 업그레이드로 재시작이 잦은 환경에서 재시작 사이 500건 미만이면
// 트림이 영영 안 돌아 파일이 MAX를 넘어 계속 자란다 — 첫 append 시 1회는 무조건 트림을 시도한다.
let appendsSinceTrim = 499;
function maybeTrim(n = 1) {
  appendsSinceTrim += n;
  if (appendsSinceTrim < 500) return;
  appendsSinceTrim = 0;
  try {
    const lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean);
    // 감사 로그 트림도 원자적으로 — 대량 재작성 중 크래시/정전 시 보안 감사 기록이 통째로
    // 잘리거나 비는 것을 방지(atomicWrite: 온전한 이전본 또는 새본만 남음).
    if (lines.length > MAX) {
      // D12: 잘라 낼 줄을 먼저 보관 파일에 붙이고, **붙인 줄까지만** 자른다. 붙이기가 실패하면(디스크 가득 · 권한) 나머지는 지금 파일에
      //   남긴다 — 지금 파일이 커지는 것이 기록을 잃는 것보다 낫다(그 대신 크게 경고한다). 붙인 뒤 자르기 전에 죽으면 다음 정리가
      //   같은 줄을 한 번 더 붙인다(중복은 남아도 빠지지는 않는다).
      const r = archiveAuditLines(lines.slice(0, lines.length - MAX));
      if (r.archived > 0) atomicWriteFileSync(FILE, lines.slice(r.archived).join('\n') + '\n', { mode: 0o600 });
      if (r.error) {
        const left = lines.length - r.archived;
        console.warn(`[audit] 보관 파일에 옮기지 못해 감사 로그 ${left - MAX}줄을 자르지 않았습니다(${r.error.code || 'error'} · 지금 파일 ${left}줄 — 상한 ${MAX}). 보관 폴더(audit-archive)의 디스크 · 권한을 확인하십시오.`);
      }
    }
  } catch { /* ignore */ }
  try { pruneAuditArchive(); } catch { /* best effort */ }
}

/** 줄의 달(YYYY-MM) — at 이 맨 앞이므로 싼 정규식으로 먼저 보고, 못 읽으면 지금 달. */
function lineMonth(l, fallback) {
  const m = /^\{"at":"(\d{4})-(0[1-9]|1[0-2])-/.exec(l);
  if (!m) return fallback;
  const k = `${m[1]}-${m[2]}`;
  // 반증 3: 시계가 1970 으로 돌아가 있던 동안 쓴 줄(2000년 전) · 미래 달은 지금 달 파일로 — 곧바로 지워지거나 영원히 남지 않게.
  return Number(m[1]) < 2000 || k > fallback ? fallback : k;
}
/**
 * 잘려 나갈 줄을 달별 보관 파일에 붙인다(D12). 실패는 `auditArchive` 표지를 단 오류로 던진다(부르는 쪽이 자르기를 멈춘다).
 * @param {string[]} lines
 */
export function archiveAuditLines(lines, now = new Date()) {
  if (!Array.isArray(lines) || !lines.length) return { archived: 0, error: null };
  const cur = now.toISOString().slice(0, 7);
  // 반증 5: 순서대로 '같은 달이 이어지는 묶음' 단위로 붙이고, 몇 줄까지 붙였는지 돌려준다 — 중간에 실패하면 부르는 쪽이
  //   **붙인 줄까지만** 지금 파일에서 뗀다(다음 정리가 같은 줄을 또 붙여 보관 파일에 중복이 쌓이지 않게).
  const runs = [];
  for (const l of lines) {
    const k = lineMonth(l, cur);
    const last = runs[runs.length - 1];
    if (last && last.k === k) last.ls.push(l); else runs.push({ k, ls: [l] });
  }
  let archived = 0;
  try {
    refuseWorkerWrite(ARCHIVE_DIR);
    fs.mkdirSync(ARCHIVE_DIR, { recursive: true, mode: 0o700 });
    for (const r of runs) {
      fs.appendFileSync(path.join(ARCHIVE_DIR, `audit-${r.k}.ndjson`), r.ls.join('\n') + '\n', { mode: 0o600 });
      archived += r.ls.length;
    }
  } catch (e) {
    return { archived, error: e };
  }
  return { archived, error: null };
}
/** 보관 기간이 지난 달 파일을 지운다 — 그 달의 **마지막 날**이 기간 밖일 때만(달 중간 줄을 일찍 지우지 않는다). */
/**
 * 반증 2(시계가 앞으로 튀면 3년치가 한 번에 지워졌다 — 재현): ① 한 번에 **가장 오래된 한 달**만 지운다 ② 가장 최근 보관 달보다
 *   지금 시각이 `ARCHIVE_CLOCK_SKEW_DAYS` 넘게 앞서 있으면 시계를 의심하고 지우지 않는다(정상 운영이면 최근 달 파일은 길어야 한두 달 전이다)
 *   ③ 지운 일은 감사 줄로 남긴다.
 */
const ARCHIVE_CLOCK_SKEW_DAYS = 120;
let pruneSkewWarned = false;
export function pruneAuditArchive(now = Date.now(), days = AUDIT_RETENTION_DAYS) {
  if (inCollectWorker()) return 0;   // 수집 작업자는 지우지 않는다(포탈이 정리한다)
  let names = [];
  try { names = fs.readdirSync(ARCHIVE_DIR); } catch { return 0; }
  const months = names.map((name) => ({ name, m: ARCHIVE_NAME_RE.exec(name) })).filter((x) => x.m)
    .map((x) => ({ name: x.name, month: `${x.m[1]}-${x.m[2]}`, nextMonth: Date.UTC(Number(x.m[1]), Number(x.m[2]), 1) }))   // Date.UTC 의 달은 0부터 — m[2] 그대로가 '다음 달 1일'
    .sort((a, b) => a.nextMonth - b.nextMonth);
  if (!months.length) return 0;
  const newest = months[months.length - 1];
  if (now - newest.nextMonth > ARCHIVE_CLOCK_SKEW_DAYS * 86_400_000) {
    if (!pruneSkewWarned) { pruneSkewWarned = true; console.warn(`[audit] 지금 시각이 가장 최근 보관 달(${newest.month})보다 ${ARCHIVE_CLOCK_SKEW_DAYS}일 넘게 앞서 있어 시계를 의심하고 보관 파일을 지우지 않습니다.`); }
    return 0;
  }
  const cut = now - days * 86_400_000;
  const oldest = months[0];
  if (oldest.nextMonth > cut || oldest === newest) return 0;   // 가장 최근 달은 지우지 않는다(지금 붙이는 중일 수 있다)
  try { fs.unlinkSync(path.join(ARCHIVE_DIR, oldest.name)); } catch { return 0; }
  logAudit({ user: 'system', action: '감사 로그 보관 파일 삭제(보관 기간 경과)', target: oldest.name, detail: `보관 기간 ${days}일` });
  return 1;
}
/** 보관 파일 목록(최신 달 먼저) — 화면 · 내려받기용. */
export function listAuditArchive() {
  let names = [];
  try { names = fs.readdirSync(ARCHIVE_DIR); } catch { return []; }
  const out = [];
  for (const name of names) {
    const m = ARCHIVE_NAME_RE.exec(name);
    if (!m) continue;
    let bytes = null;
    try { bytes = fs.statSync(path.join(ARCHIVE_DIR, name)).size; } catch { /* */ }
    out.push({ month: `${m[1]}-${m[2]}`, bytes });
  }
  return out.sort((a, b) => (a.month < b.month ? 1 : -1));
}
/** 한 달 보관 파일의 경로(형식이 맞고 있을 때만 — 아니면 null). */
export function auditArchivePath(month) {
  if (typeof month !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) return null;
  const f = path.join(ARCHIVE_DIR, `audit-${month}.ndjson`);
  try { return fs.statSync(f).isFile() ? f : null; } catch { return null; }
}

/**
 * v2.689(I3): `auditMiddleware` 를 `/api`·`/api/svcmon` 마운트에도 단다. 그 마운트에는 **상태를 바꾸지 않는 POST**(본문으로
 * 조회 조건을 받는 경로)가 섞여 있고, 일부는 viewer 화면이 자주 부른다 — 그대로 기록하면 감사 로그(줄 수 상한 AUDIT_MAX)를
 * 읽기 기록이 밀어낸다. 아래는 **메서드 + 경로(앞의 /api 를 뗀 것)** 가 정확히 맞을 때만 건너뛴다(접두 매칭 금지 — 같은 접두의
 * 변경 경로가 조용히 빠진다). 경로를 더할 때는 그 핸들러가 정말 저장·원격 실행을 하지 않는지 확인할 것.
 */
const AUDIT_SKIP = new Set([
  'POST /tool-usage',               // 메뉴 사용 횟수 집계 — 화면이 도구를 열 때마다 부른다(viewer 포함)
  'POST /usage/track',              // v2.913 기능 사용 추적 — 화면 전환 · 10초 머문 조각(viewer 포함 · 계정은 req.user · usage/store.js)
  'POST /vms/usage',                // VM 사용률 조회(본문 = VM 목록)
  'POST /perf/client-stall',        // 브라우저 지연 보고(텔레메트리, 자체 스로틀)
  'POST /provision/preview',        // VM 생성 미리보기(실행 아님)
  'POST /tools/asset-mail/plan',    // v3.85 인프라 자산 메일 — 받는 사람 수 세기(저장 · 발송 없음 · 수만) — 칸을 고칠 때마다 부른다(반증 4회차 E3)
  'POST /search/nl',                // 자연어 검색
  'POST /tools/esxi-temp/spark',    // 스파크라인 조회
  'POST /tools/waste/spark',        // 스파크라인 조회
  'POST /tools/vm-finder',          // VM 찾기 조회
  'POST /tools/deep-search',        // 심층 검색(스냅샷 조회)
  'POST /tools/cvp/parse-preview',  // 파서 시험 — 왕복 0·저장 0
  'POST /tools/san-flow/preview',   // v2.935 SAN 플로우 만들기 미리보기(명령 글자만 — 스위치 · 저장 0 · 체크박스마다 부른다)
  'POST /tools/rma/tests/validate', // 테스트 정의 검증(저장 아님)
  'POST /tools/credentials/inspect-key', // 개인키 사전 검증(저장하지 않고 지문만)
  'POST /svcmon/targets/hostmap/parse',  // 호스트맵 텍스트 파싱(저장 아님)
  'POST /tools/vm-export/preview',  // VM 전체 정보 미리보기(대상 첫 3대 — 저장 아님, v2.799)
  'POST /tools/guest-os/nature/preview',   // v3.80 VM 성격 지정 미리 보기(지정 전후 Summary 수 계산만 — 저장 0 · 성격 라디오마다 부른다 · 5축 2회차 N1)
  'POST /tools/vm-export.csv',      // VM 전체 정보 내려받기 — 라우트가 조건·행 수를 담은 감사 줄을 직접 남긴다(두 줄 방지, v2.799)
  'POST /tools/vm-export.xlsx',     // 〃 엑셀
  'POST /tools/host-export.xlsx',   // 호스트 · 클러스터 엑셀 — 라우트가 대상·묶음을 담은 감사 줄을 직접 남긴다(두 줄 방지, v2.802)
]);
export function auditSkipped(method, urlPath) {
  return AUDIT_SKIP.has(`${method} ${String(urlPath || '').replace(/^\/api(?=\/)/, '')}`);
}

/**
 * v3.102(작업 기록 전수 — 사용자 '엣지에서 사용자가 추가/수정/삭제 등의 모든 작업을 기록'): 변경 요청은 **성공뿐 아니라 실패 · 거부도** 남긴다.
 *   예전에는 2xx 만 남겨 '권한 없는 계정이 무엇을 시도했나' · '삭제가 왜 안 됐나' 가 기록에 없었다.
 *   결과 판정은 이 함수 하나(상태 코드 → ok · denied · fail · error). 429(요청 제한)는 남기지 않는다 — 넘치는 요청을 줄마다 쓰면
 *   줄 수 상한(AUDIT_MAX)이 실제 작업 기록을 밀어낸다. 같은 이유로 실패 · 거부는 아래 합치기 창을 지난다.
 */
export function auditResultOf(statusCode) {
  const c = Number(statusCode);
  if (!Number.isInteger(c) || c < 100) return null;
  if (c < 400) return 'ok';
  if (c === 429) return null;
  if (c === 401 || c === 403) return 'denied';
  if (c < 500) return 'fail';
  return 'error';
}

/**
 * 실패 · 거부 합치기(v3.102 · 반증 F1 · F2 반영) — 로그인한 아무 계정이나 실패 줄을 만들 수 있으므로 줄 수 상한(AUDIT_MAX)을 지킨다.
 *   ① 열쇠는 **라우트 모양**(req.baseUrl + req.route.path — 맞는 라우트가 없으면 '(없는 경로)')이다. 원 경로를 열쇠로 쓰면 경로를 바꿔 가며
 *      요청마다 한 줄을 만들 수 있었다(반증 F1 실측 — 분당 1,800줄 · 11분에 2만 줄).
 *   ② 같은 열쇠는 창(60초) 안에서 첫 줄만 쓰고 나머지는 센다.
 *   ③ 사용자 한 명의 실패 줄은 창마다 AUDIT_FAIL_PER_USER 줄까지 — 넘으면 그 사용자의 '상한 초과' 칸에 센다.
 *   ④ 센 건수는 **버리지 않는다**: 창이 끝나면(주기 정리 · unref 타이머) · 칸을 밀어낼 때 '합친 기록' 한 줄로 쓴다(반증 F2 — 예전 판은
 *      같은 실패가 다시 와야만 건수를 밝혀, 멈추거나 칸이 밀리면 조용히 사라졌다).
 *   표는 상한(2,000칸) — 열쇠가 라우트 모양이라 칸 하나는 짧다(반증 F3).
 */
export const AUDIT_FAIL_WINDOW_MS = 60_000;
export const AUDIT_FAIL_PER_USER = 30;
const AUDIT_FAIL_KEYS_MAX = 2000;
const failSeen = new Map();   // key → { at, merged, line: { user, action, target, result, status, ip } }
const failPerUser = new Map(); // user → { at, n }
let failTimer = null;
// 창 안인가 — 공용 판정(leftover128 A0): 벽시계가 뒤로 가면 창이 그 차만큼 늘어 실패 줄이 몇 시간씩 합쳐지지 않게 곧바로 창을 닫는다.
const inFailWindow = (at, now) => inRetryWindow(now, at + AUDIT_FAIL_WINDOW_MS, AUDIT_FAIL_WINDOW_MS);
export function _resetAuditFailWindow() { failSeen.clear(); failPerUser.clear(); }

function writeMergedSummary(ent) {
  if (!ent || !ent.merged) return;
  const word = ent.line.result === 'ok' ? '내보내기 · 내려받기' : (RESULT_WORD[ent.line.result] || '실패');
  logAudit({ ...ent.line, action: `${ent.line.action} — 합친 기록`, detail: `앞 ${AUDIT_FAIL_WINDOW_MS / 1000}초 동안 같은 ${word} ${ent.merged}건을 합쳤습니다` });
  ent.merged = 0;
}
/** 창이 끝난 칸의 합친 건수를 줄로 쓰고 칸을 지운다(주기 타이머 · 시험이 부른다). */
export function flushAuditFailWindow(now = Date.now()) {
  for (const [k, ent] of failSeen) {
    if (inFailWindow(ent.at, now)) continue;
    writeMergedSummary(ent);
    failSeen.delete(k);
  }
  for (const [u, c] of failPerUser) if (!inFailWindow(c.at, now)) failPerUser.delete(u);
}
function ensureFailTimer() {
  if (failTimer) return;
  failTimer = setInterval(() => { try { flushAuditFailWindow(); } catch { /* best effort */ } }, AUDIT_FAIL_WINDOW_MS);
  failTimer.unref?.();
}
/**
 * @param {string} key 라우트 모양 열쇠
 * @param {object} line 첫 줄로 쓸 감사 옵션(user · action · target · result · status · ip)
 * @returns {{write:boolean}}
 */
export function auditFailGate(key, line, now = Date.now()) {
  ensureFailTimer();
  const cur = failSeen.get(key);
  if (cur && inFailWindow(cur.at, now)) { cur.merged += 1; return { write: false }; }
  if (cur) { writeMergedSummary(cur); failSeen.delete(key); }
  const user = String(line?.user || '');
  let pu = failPerUser.get(user);
  if (!pu || !inFailWindow(pu.at, now)) { pu = { at: now, n: 0 }; failPerUser.set(user, pu); }
  if (pu.n >= AUDIT_FAIL_PER_USER) {
    const ok = `${user}\u0000(상한 초과)`;
    const over = failSeen.get(ok);
    if (over && inFailWindow(over.at, now)) over.merged += 1;
    else {
      if (over) writeMergedSummary(over);
      failSeen.delete(ok);
      failSeen.set(ok, { at: now, merged: 1, line: { user, action: `실패 · 거부 · 내려받기 기록 상한 초과(분당 ${AUDIT_FAIL_PER_USER}줄)`, target: '', result: line?.result || 'fail', status: '', ip: line?.ip || '' } });
    }
    return { write: false };
  }
  pu.n += 1;
  failSeen.set(key, { at: now, merged: 0, line });
  while (failSeen.size > AUDIT_FAIL_KEYS_MAX) {
    const [k0, e0] = failSeen.entries().next().value;
    writeMergedSummary(e0);
    failSeen.delete(k0);
  }
  return { write: true };
}

/**
 * v3.102(결정 D11 — '쓰기 + 민감한 조회'): 조회 중에서 **데이터를 밖으로 가져가는 것**(내보내기 · 내려받기 파일)도 남긴다.
 *   모든 조회를 남기면 상시 폴링이 기록을 덮어 정작 찾을 것이 묻힌다(D11 근거). 판정은 GET 경로 모양 하나:
 *   끝이 .csv · .xlsx · .txt · .zip · .ndjson, 또는 '/export' · '/download' · '/offline-export' 조각. 서식 견본(sample.csv)은 데이터가 아니라 뺀다.
 *   원격 접속 · 비밀 보기는 POST(티켓 발급 · reveal)라 이미 쓰기로 남는다.
 */
const SENSITIVE_READ_RE = /(\.(?:csv|xlsx|txt|zip|ndjson)$)|(\/(?:csv|xlsx)$)|(\/(?:export|download)(?:[/.]|$))/;
const SENSITIVE_READ_SKIP_RE = /\/(?:sample|template)\.(?:csv|txt)$/;   // 서식 견본 — 데이터가 아니다
/** 경로 모양 판정용 정규화(반증 1): express 는 대소문자 · 끝 슬래시를 가리지 않으므로 '/X.CSV/' 로 기록을 피하지 못하게 소문자 · 끝 '/' 제거. */
function normReadPath(urlPath) {
  let p = String(urlPath || '').slice(0, 2048).toLowerCase();
  let end = p.length;
  while (end > 1 && p.charCodeAt(end - 1) === 47) end -= 1;   // '/' — 정규식 /\/+$/ 금지 규약(O(n²))이라 선형으로
  return p.slice(0, end);
}
export function auditSensitiveRead(method, urlPath) {
  if (method !== 'GET') return false;
  const p = normReadPath(urlPath);
  return SENSITIVE_READ_RE.test(p) && !SENSITIVE_READ_SKIP_RE.test(p);
}

/**
 * v3.106(결정 D11 남긴 것 — v3.102 '/api/insights 내보내기 미기록'): 쓰기 감사를 달지 않은 마운트(/api/insights · /api/capacity —
 *   읽기성 POST 가 섞여 있다)에 **민감한 조회(내보내기 · 내려받기)만** 기록하는 미들웨어. 판정 · 줄 모양은 auditMiddleware 와 같다(한 벌).
 */
export function auditSensitiveReadMiddleware(req, res, next) {
  const p = String(req.originalUrl || '').split('?')[0];
  // 이 마운트들의 내보내기는 '/export' 가 아니라 '…-export' 로 끝난다(insights '/fleet/hardware-export') — 끝 조각이 그 꼴이면 민감 조회로 본다.
  //   전역 판정식(SENSITIVE_READ_RE)은 넓히지 않는다 — '/tools/host-export/status' 같은 상태 조회까지 기록하게 된다.
  const hyphenExport = req.method === 'GET' && /-(?:export|download)$/.test(normReadPath(p));
  if (!hyphenExport && !auditSensitiveRead(req.method, p)) return next();
  req.__auditSensitive = true;
  return auditMiddleware(req, res, next);
}

/** Express middleware: auto-logs mutating requests on a router(성공 · 실패 · 거부 — v3.102) · 민감한 조회(D11). */
export function auditMiddleware(req, res, next) {
  const sensitiveRead = req.__auditSensitive === true || auditSensitiveRead(req.method, req.originalUrl.split('?')[0]);
  if (!sensitiveRead && !['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) return next();
  // 같은 요청이 두 마운트를 지나면(예: /api/admin 라우터가 못 찾아 /api 로 넘어온 경우) 한 번만 건다.
  if (req.__auditAttached) return next();
  req.__auditAttached = true;
  const urlPath = req.originalUrl.split('?')[0];
  if (auditSkipped(req.method, urlPath)) return next();
  const st = { wrote: false };
  res.on('finish', () => {
    const result = auditResultOf(res.statusCode);
    if (!result) return;
    const user = req.user?.username || 'anonymous';
    const detail = typeof res.locals?.auditDetail === 'string' ? res.locals.auditDetail : '';
    // 민감한 조회는 라우트가 직접 남겼으면(내보내기 조건 · 행 수를 담은 줄) 성공 줄도 더하지 않는다.
    if (sensitiveRead && st.wrote) return;
    // 반증 4: 성공한 민감 조회도 같은 합치기 창을 지난다 — 내려받기 URL 을 되풀이해 기록을 밀어내지 못하게(건수는 '합친 기록' 줄로 남는다).
    if (sensitiveRead && result === 'ok') {
      const shape = req.route?.path != null ? `${req.baseUrl || ''}${req.route.path}` : '(없는 경로)';
      const line = { user, action: describe(req.method, urlPath), target: urlPath, result: 'ok', status: '', ip: clientIp(req) };
      if (!auditFailGate(`${user}\u0000GET\u0000${shape}\u0000ok`, line).write) return;
    }
    if (result !== 'ok') {
      if (st.wrote) return;   // 라우트가 사유를 담아 직접 남겼다 — 같은 실패를 두 줄로 만들지 않는다
      // 열쇠는 라우트 모양(반증 F1) — 맞는 라우트가 없으면 사용자 · 메서드 · 상태마다 한 칸.
      const shape = req.route?.path != null ? `${req.baseUrl || ''}${req.route.path}` : '(없는 경로)';
      const line = { user, action: `${describe(req.method, urlPath)} (${RESULT_WORD[result]})`, target: urlPath, result, status: String(res.statusCode), ip: clientIp(req) };
      if (!auditFailGate(`${user}\u0000${req.method}\u0000${shape}\u0000${res.statusCode}`, line).write) return;
    }
    logAudit({
      user,
      action: result === 'ok' ? describe(req.method, urlPath) : `${describe(req.method, urlPath)} (${RESULT_WORD[result]})`,
      target: urlPath,
      // v2.913: 라우트가 '무엇을 어떻게' 를 res.locals.auditDetail(문자열)로 남기면 같은 줄에 싣는다(두 줄을 만들지 않는다 — vm-export 가 AUDIT_SKIP 으로 피한 문제).
      ...(detail ? { detail } : {}),
      ...(result === 'ok' ? {} : { result, status: String(res.statusCode) }),
      ip: clientIp(req), // 프록시 없는 배포에서 임의 클라이언트가 헤더로 감사 IP 를 위조하던 경로 차단
    });
  });
  routeAudit.run(st, next);
}

/** Read audit entries (newest first) with optional filters. */
export function listAudit({ limit = 100, offset = 0, user = '', q = '', result = '' } = {}) {
  let lines = [];
  try { lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean); } catch { lines = []; }
  // ⚠ 읽기 소독 — 이미 저장된 오염 줄(위 주석의 사고)이 화면을 죽이지 않게 한다.
  //   과거 줄은 고칠 수 없으므로 **여기서 문자열로 되돌린다**(값은 지어내지 않는다).
  // result · status 는 원본에서 떼고 아래에서 아는 값만 다시 싣는다(손으로 넣은 이상한 값이 화면에 가지 않게 — v3.102).
  const clean = ({ result: _r, status: _s, ...e }) => ({
    ...e,
    user: auditStr(e.user) || 'unknown',
    action: auditStr(e.action),
    target: auditStr(e.target),
    detail: auditStr(e.detail),
    ip: auditStr(e.ip),
    ...(e.xff != null ? { xff: auditStr(e.xff) } : {}),
    // v3.102: 결과는 아는 값만(손으로 고친 줄 · 옛 줄의 이상한 값은 싣지 않는다 — 없으면 성공으로 읽는다).
    ...(AUDIT_RESULTS.has(_r) && _r !== 'ok' ? { result: _r, status: auditStr(_s).slice(0, 3) } : {}),
  });
  let items = lines.map((l) => { try { return clean(JSON.parse(l)); } catch { return null; } }).filter(Boolean).reverse();
  if (user) items = items.filter((e) => e.user === user);
  // 사용자 목록은 결과로 거르기 전에 만든다(반증 — '실패만' 을 고르면 드롭다운이 줄었다).
  const userList = [...new Set(items.map((e) => e.user))].sort();
  // result: 'problem' = 실패 · 거부 · 오류 전부 / 'denied' · 'fail' · 'error' = 그것만 / 그 밖(빈 값 · 모르는 값) = 거르지 않음.
  if (result === 'problem') items = items.filter((e) => e.result);
  else if (RESULT_WORD[result]) items = items.filter((e) => e.result === result);
  if (q) { const t = q.toLowerCase(); items = items.filter((e) => `${e.user} ${e.action} ${e.target} ${e.detail}`.toLowerCase().includes(t)); }
  const total = items.length;
  const lim = Math.max(1, Math.min(1000, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  return { total, items: items.slice(off, off + lim), users: userList, failWindowSec: AUDIT_FAIL_WINDOW_MS / 1000, failPerUser: AUDIT_FAIL_PER_USER };
}

/**
 * v3.9.0(SSH 공용 접속 › 키 보안 ‘키 변경 기록’): `action` 이 주어진 접두 중 하나로 시작하는 줄(최신 먼저 · 읽기 소독 후 · 상한 limit).
 * 비동기 읽기 — 요청 경로에서 큰 감사 파일을 동기로 읽어 이벤트 루프를 막지 않는다.
 */
export async function listAuditByActionPrefix(prefixes = [], { limit = 200 } = {}) {
  const pre = (Array.isArray(prefixes) ? prefixes : []).map((x) => String(x || '')).filter(Boolean);
  if (!pre.length) return [];
  let text = '';
  try { text = await fs.promises.readFile(FILE, 'utf8'); } catch { return []; }
  const lines = text.split('\n');
  const lim = Math.max(1, Math.min(1000, Number(limit) || 200));
  const out = [];
  for (let i = lines.length - 1; i >= 0 && out.length < lim; i -= 1) {
    const l = lines[i];
    if (!l || !pre.some((p) => l.includes(`"${p}`))) continue;   // 싼 거르기 — 정확한 판정은 아래
    let e = null;
    try { e = JSON.parse(l); } catch { continue; }
    const action = e && typeof e === 'object' ? auditStr(e.action) : '';
    if (!pre.some((p) => action.startsWith(p))) continue;
    out.push({ at: auditStr(e.at), user: auditStr(e.user) || 'unknown', action, target: auditStr(e.target), detail: auditStr(e.detail), ip: auditStr(e.ip) });
  }
  return out;
}

/**
 * 감사 로그에 남아 있는 줄 중 `action` 이 **정확히** 같은 것(오래된 것이 앞, 읽기 소독 후). v2.912: 로그인 기록
 * (`security/loginHistory.js`)이 처음 만들어질 때 한 번 옮겨 오는 데 쓴다 — 접두 매칭이 아니다('로그인 실패' 는 들어오지 않는다).
 */
export function auditEntriesWithAction(action) {
  const want = String(action ?? '');
  if (!want) return [];
  let lines = [];
  try { lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean); } catch { return []; }
  const out = [];
  for (const l of lines) {
    let e = null;
    try { e = JSON.parse(l); } catch { continue; }
    if (!e || typeof e !== 'object' || auditStr(e.action) !== want) continue;
    out.push({ at: auditStr(e.at), user: auditStr(e.user) || 'unknown', action: want, detail: auditStr(e.detail), ip: auditStr(e.ip) });
  }
  return out;
}
