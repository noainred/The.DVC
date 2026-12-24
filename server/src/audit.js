/**
 * Audit log — records security/operational actions (who did what, when) so the
 * portal's write operations (VM 생성, 원격접속, 설정 변경 등)이 추적된다. Appended
 * to CONFIG_DIR/audit.ndjson (one JSON per line), capped to the most recent
 * AUDIT_MAX lines; older lines move to CONFIG_DIR/audit-archive/audit-YYYY-MM.ndjson
 * and are kept AUDIT_RETENTION_DAYS (v3.102 D12). Read-only viewing via the admin API.
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import readline from 'node:readline';
import { config } from './config.js';
import { atomicWriteFileSync } from './util/atomicWrite.js';
import { refuseWorkerWrite, inCollectWorker, workerNote } from './util/workerMode.js'; // 수집 작업자는 감사 로그를 직접 쓰지 않는다(포탈이 남긴다)
import { clientIp } from './util/rateLimit.js'; // v2.479(감사 코어 B-4): XFF 는 TRUST_PROXY 일 때만
import { inRetryWindow } from './util/jsonFileRead.js'; // 시간 창 판정 하나(벽시계가 뒤로 가도 창이 늘지 않는다)
import { envPositive } from './util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)
import { createYielder } from './util/timeSlice.js';   // v3.111 A12: 기간 조회 · 이음 검사의 시간 기준 양보

const FILE = path.join(config.configDir, 'audit.ndjson');
const MAX = envPositive(process.env.AUDIT_MAX, 20000);
/**
 * v3.102(결정 D12 — 사용자 '작업 기록 보관 3년'): 줄 수 상한(MAX)을 넘어 앞에서 잘리는 줄은 **버리지 않고** 달별 보관 파일
 *   (`audit-archive/audit-YYYY-MM.ndjson`)로 옮긴다. 보관 파일은 보관 기간(기본 1,095일 = 3년)이 지난 달만 지운다.
 *   지금 파일(audit.ndjson)은 예전처럼 최근 MAX 줄 — 화면 · 검색 · 로그인 기록 이관이 읽는 곳은 바뀌지 않는다.
 */
const ARCHIVE_DIR = path.join(config.configDir, 'audit-archive');
/**
 * v3.111(작업 기록 설계 정렬 A15 — 결정 D12 '보관 3년'): 보관 기간의 **하한은 1,095일**이다. 예전에는 AUDIT_RETENTION_DAYS 로 3년보다 짧게
 *   줄일 수 있었다(설계 위반 — 법인 관리자가 env 하나로 흔적을 일찍 지울 수 있었다). 더 작은 값은 무시하고 경고한다(늘리는 것은 된다).
 */
export const AUDIT_RETENTION_MIN_DAYS = 1095;
export function auditRetentionDaysOf(raw) {
  const v = envPositive(raw, AUDIT_RETENTION_MIN_DAYS);
  return v < AUDIT_RETENTION_MIN_DAYS ? { days: AUDIT_RETENTION_MIN_DAYS, ignored: v } : { days: v, ignored: null };
}
const _retention = auditRetentionDaysOf(process.env.AUDIT_RETENTION_DAYS);
if (_retention.ignored != null) console.warn(`[audit] AUDIT_RETENTION_DAYS=${_retention.ignored} 은 작업 기록 보관 하한(${AUDIT_RETENTION_MIN_DAYS}일 — 결정 D12 '3년')보다 짧아 무시하고 ${AUDIT_RETENTION_MIN_DAYS}일로 보관합니다.`);
export const AUDIT_RETENTION_DAYS = _retention.days;
/** 정리 함수에 넘어온 기간도 하한 아래로 내려가지 않게(같은 하한 하나). */
const retentionFloor = (days) => Math.max(AUDIT_RETENTION_MIN_DAYS, Number(days) || AUDIT_RETENTION_MIN_DAYS);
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
  writeAudit([opts], liveRouteCtx(opts));
}

/**
 * v3.102: 요청 하나의 '라우트가 이미 감사 줄을 남겼나' 표지. 실패 · 거부를 미들웨어가 자동으로 남기게 되면서, 실패를 직접 남기는
 *   라우트(보안 자료 가져오기 '(실패)' 등 — 사유가 더 자세하다)와 두 줄이 됐다. 라우트가 남겼으면 미들웨어는 실패 줄을 더하지 않는다.
 *   성공 줄은 예전 규칙 그대로(라우트는 res.locals.auditDetail 로 한 줄에 싣는다 — 이 표지로 성공 줄을 빼지 않는다).
 * v3.111(A18 · A1): 같은 표지에 **묶음 번호(batch)** 와 **사유(reason — 요청 본문의 선택 칸)** 를 싣는다 — 한 요청이 남긴 줄은 모두 같은 묶음 번호와
 *   사유를 갖는다(라우트가 logAudit 을 여러 번 불러도 · logAuditMany 로 건마다 남겨도). 줄에 직접 batch · reason 을 넘기면 그것이 앞선다.
 */
const routeAudit = new AsyncLocalStorage();
/**
 * 살아 있는 요청 문맥만 — 응답이 끝난(finish · close) 뒤에는 쓰지 않는다(반증 v3.111-3: 요청 안에서 무장된 타이머 · 리스너가
 *   AsyncLocalStorage 문맥을 물려받아, 나중의 시스템 줄에 그 요청의 사유 · 묶음 번호가 붙었다).
 */
//   반증 2차: 응답을 먼저 보내고(202) 그 요청이 시작한 작업이 나중에 남기는 줄은 같은 묶음 · 사유를 가져야 한다(A18) — 끝난 문맥은
//   **그 요청의 사용자 이름으로 남기는 줄에만** 쓴다(타이머의 'system' 줄 등 다른 사용자 줄에는 붙이지 않는다).
function liveRouteCtx(opts) {
  const st = routeAudit.getStore();
  if (!st) return null;
  if (!st.done) return st;
  const u = opts && typeof opts.user === 'string' ? opts.user : '';
  return u && st.user && u === st.user ? st : null;
}
function markRouteWrote() { const st = routeAudit.getStore(); if (st && !st.done) st.wrote = true; }
/** 묶음 번호 — 12자리 16진수(요청 · 묶음 호출마다 새로). */
export function newAuditBatch() { return crypto.randomBytes(6).toString('hex'); }
const BATCH_RE = /^[0-9a-f]{6,32}$/;
/** 사유 칸 상한 — 사람이 적는 한두 문장. */
export const AUDIT_REASON_MAX = 300;
/**
 * 요청 본문의 사유(선택 칸 `reason`) — 문자열일 때만 · 앞뒤 공백 제거 · 상한. 없으면 ''.
 *   ⚠ 화면 입력칸은 아직 없다(v3.111 남긴 것) — API 로 보낸 사유와 이미 사유 칸을 받는 기능(스냅샷 · 원격 실행 등)이 여기로 같이 남는다.
 */
export function auditReasonOf(req) {
  const r = req && req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body.reason : undefined;
  if (typeof r !== 'string') return '';
  const t = r.slice(0, AUDIT_REASON_MAX * 2).trim();
  return t.length > AUDIT_REASON_MAX ? t.slice(0, AUDIT_REASON_MAX) + AUDIT_TRUNC_MARK : t;
}

/**
 * 수집 작업자 안의 감사 줄은 통로로 포탈에 보낸다(포탈이 logAuditMany 로 남긴다 — collectWorker/notes.js). 작업자가 직접 붙이면 두 프로세스가 같은 파일을
 * 붙이고 줄여 줄이 섞이거나 사라지고, 조용히 버리면 감사 기록이 무음으로 빠진다. 글자 칸만 보낸다(ip · xff 는 요청이 없는 작업자에 해당 없음).
 */
function relayFromWorker(list) {
  const pick = (o) => ({ user: auditStr(o?.user) || 'system', action: auditStr(o?.action), target: auditClip(auditStr(o?.target)), detail: auditClip(auditStr(o?.detail)),
    ...(typeof o?.before === 'string' ? { before: changeClip(o.before) } : {}), ...(typeof o?.after === 'string' ? { after: changeClip(o.after) } : {}) });
  workerNote('audit', list.slice(0, 200).map(pick));
}

/**
 * v3.111(A1 · A2 — 설계 '누가 · 언제 · 어디서 · 무엇을 · 전 · 후 값 · 사유 · 결과'): 전 · 후 값 칸의 상한. 값은 `auditChange.js auditChange` 가 만든
 *   글자(바뀐 칸만 · 비밀은 '(바뀜)')다 — 여기서는 글자로 다시 고정하고 자르기만 한다.
 */
export const AUDIT_CHANGE_MAX = 2000;
function changeClip(v) {
  const s = auditStr(v);
  return s.length > AUDIT_CHANGE_MAX ? s.slice(0, AUDIT_CHANGE_MAX) + AUDIT_TRUNC_MARK : s;
}
/** 합친 줄의 대상 · IP 목록 상한(A6). */
export const AUDIT_MERGE_TARGETS_MAX = 20;
export const AUDIT_MERGE_IPS_MAX = 10;
const strList = (v, n, each) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).slice(0, n).map((x) => (x.length > each ? x.slice(0, each) + AUDIT_TRUNC_MARK : x)) : []);
const isoOrEmpty = (v) => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : '');

/** 감사 한 줄(정제 · 칸 상한 — 모든 쓰기 경로 공용). 객체를 돌려준다 — 이음(prev)은 appendLines 가 붙인다. */
function auditLine(opts, at, ctx = null) {
  const { user = 'unknown', action, target = '', detail = '', ip = '', xff = '', result = '', status = '' } = opts || {};
  // `xff`(선택): 로그인 경로가 남기는 X-Forwarded-For 원문(판정에 쓰지 않는 참고값). 비어 있으면 키를 싣지 않는다.
  const xffStr = auditIpClip(auditStr(xff));
  const before = opts && opts.before != null ? changeClip(opts.before) : '';
  const after = opts && opts.after != null ? changeClip(opts.after) : '';
  const reasonRaw = opts && typeof opts.reason === 'string' ? opts.reason : (ctx?.reason || '');
  const reason = reasonRaw.length > AUDIT_REASON_MAX ? reasonRaw.slice(0, AUDIT_REASON_MAX) + AUDIT_TRUNC_MARK : reasonRaw;
  const batchRaw = opts && typeof opts.batch === 'string' ? opts.batch : (ctx?.batch || '');
  const batch = BATCH_RE.test(batchRaw) ? batchRaw : '';
  const merged = opts && Number.isInteger(opts.merged) && opts.merged > 0 ? opts.merged : 0;
  const targets = strList(opts?.targets, AUDIT_MERGE_TARGETS_MAX, 200);
  const ips = strList(opts?.ips, AUDIT_MERGE_IPS_MAX, AUDIT_IP_MAX);
  return {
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
    // v3.111: 전 · 후 값 · 사유 · 묶음 번호 · 합친 기록(빈 칸은 싣지 않는다 — 옛 줄과 같은 모양을 유지).
    ...(before ? { before } : {}),
    ...(after ? { after } : {}),
    ...(reason ? { reason } : {}),
    ...(batch ? { batch } : {}),
    ...(merged ? { merged, ...(isoOrEmpty(opts.firstAt) ? { firstAt: opts.firstAt } : {}), ...(isoOrEmpty(opts.lastAt) ? { lastAt: opts.lastAt } : {}), ...(targets.length ? { targets } : {}), ...(ips.length ? { ips } : {}), ...(Number.isInteger(opts.moreTargets) && opts.moreTargets > 0 ? { moreTargets: opts.moreTargets } : {}) } : {}),
  };
}

/**
 * v3.111(A10 — 설계 '변조 탐지(앞 줄 해시 잇기)'): 줄마다 **바로 앞 줄 원문의 sha256** 을 `prev` 로 싣는다. 줄을 지우거나 고치면 그다음 줄의 prev 가
 *   맞지 않아 드러난다(verifyAuditChain). 옛 줄(prev 없음)과는 호환된다 — 첫 새 줄은 마지막 옛 줄의 해시를 잇는다.
 *   · prev '' = 이음 새로 시작(파일이 없거나 비었거나 끝 줄을 읽지 못함) — 처음 한 번은 정상이고, 그 뒤에 또 나오면 파일이 지워지거나 비워졌다는 뜻이다.
 *   · 이 프로세스가 마지막으로 쓴 뒤 파일 크기가 바뀌었으면(콘솔 도구 user-admin · 정리 · 손으로 붙인 줄) 끝 줄을 다시 읽어 잇는다.
 *   · 파일이 줄바꿈 없이 끝나 있으면(쓰다 죽은 조각) 줄바꿈을 먼저 넣는다 — 조각이 새 줄과 한 줄로 붙어 둘 다 못 읽게 되지 않게(조각도 한 줄로 이음에 든다).
 *   · 줄 수 상한으로 보관 파일로 옮겨도 줄 내용 · 순서는 그대로라 이음은 보관 파일 → 지금 파일로 이어진다.
 */
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const auditLineHash = sha256;
const PREV_RE = /^[0-9a-f]{64}$/;
const TAIL_READ = 256 * 1024;
let chainState = null;   // { hash, size } — 이 프로세스가 마지막으로 쓴 뒤의 끝 줄 해시와 파일 크기
/** 파일 끝 줄의 해시(없으면 '' · 못 읽으면 null)와 줄바꿈으로 끝나는가. */
function readTailState() {
  let fd = null;
  try {
    fd = fs.openSync(FILE, 'r');
    const size = fs.fstatSync(fd).size;
    if (!size) return { hash: '', nl: true, size };
    const n = Math.min(size, TAIL_READ);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    let text = buf.toString('utf8');
    const nl = text.endsWith('\n');
    if (nl) text = text.slice(0, -1);
    const i = text.lastIndexOf('\n');
    if (i < 0 && n < size) return { hash: null, nl, size };   // 끝 줄이 읽기 창보다 길다 — 모른다(지어내지 않는다)
    return { hash: sha256(i < 0 ? text : text.slice(i + 1)), nl, size };
  } catch (e) {
    return e?.code === 'ENOENT' ? { hash: '', nl: true, size: 0 } : { hash: null, nl: true, size: -1 };
  } finally {
    if (fd != null) { try { fs.closeSync(fd); } catch { /* */ } }
  }
}
function currentChain() {
  let size = -1;
  try { size = fs.statSync(FILE).size; } catch (e) { size = e?.code === 'ENOENT' ? 0 : -1; }
  if (chainState && size >= 0 && size === chainState.size) return { hash: chainState.hash, nl: true };
  const t = readTailState();
  return { hash: t.hash, nl: t.nl };
}
export function _resetAuditChainForTest() { chainState = null; }

/** 줄들을 붙인다 — 이음(prev)을 줄마다 싣고, 쓴 뒤의 끝 해시 · 크기를 기억한다. */
function appendLines(objs) {
  refuseWorkerWrite(FILE);   // 두 프로세스가 같은 파일을 붙이고 · 줄이면 줄이 섞이거나 사라진다 — 작업자의 사실은 통로로 포탈에 간다
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const c = currentChain();
  let prev = typeof c.hash === 'string' ? c.hash : '';
  let out = c.nl ? '' : '\n';
  for (const o of objs) {
    const l = JSON.stringify({ ...o, prev });
    out += l + '\n';
    prev = sha256(l);
  }
  fs.appendFileSync(FILE, out, { mode: 0o600 });
  try { chainState = { hash: prev, size: fs.statSync(FILE).size }; } catch { chainState = null; }
  ensurePerms();
  maybeTrim(objs.length);
}

/** 쓰기 하나(logAudit · logAuditMany · 미들웨어 · 합친 기록 공용). ctx = 요청 문맥(묶음 번호 · 사유) 또는 null. */
function writeAudit(list, ctx) {
  if (inCollectWorker()) { relayFromWorker(list); return; }
  const at = new Date().toISOString();
  // 묶음 호출(여러 줄)은 요청 문맥이 없어도 한 묶음 번호를 갖는다(A18 — '한 번의 작업은 같은 묶음 번호로').
  const c = ctx || (list.length > 1 ? { batch: newAuditBatch(), reason: '' } : null);
  try { appendLines(list.map((o) => auditLine(o, at, c))); } catch { /* best effort */ }
}

/**
 * v3.77.0(스냅샷 보류 결정 2 — 사용자 '결정 1 2 3 권장안대로 구현해줘'): 한 요청이 여러 건을 바꿀 때 **건마다 한 줄**을 남긴다 —
 *   줄마다 logAudit 을 부르면 줄마다 동기 append(+ 500줄마다 파일 전체를 읽는 정리)라 2,000건이면 이벤트 루프를 막는다.
 *   여기서는 줄을 모아 **한 번에** 쓰고 정리 셈은 줄 수만큼 올린다(정리는 많아야 한 번). 같은 시각(at)을 찍어 한 요청의 줄임을 밝힌다.
 *   v3.111(A18): 같은 묶음 번호(batch)도 싣는다(요청 문맥이면 그 요청의 번호, 아니면 이 호출의 새 번호).
 *   오용 감지(req 를 넘김)는 logAudit 하나에만 있다 — 여기는 옵션 객체 배열만 받는다(아니면 그 줄을 건너뛴다).
 * @param {object[]} list logAudit 과 같은 옵션 객체들
 */
export function logAuditMany(list) {
  const xs = Array.isArray(list) ? list.filter((o) => o && typeof o === 'object' && !(o.headers && o.method)) : [];
  if (!xs.length) return;
  markRouteWrote();
  writeAudit(xs, liveRouteCtx(xs[0]));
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
  const keepDays = retentionFloor(days);   // v3.111 A15: 넘어온 기간도 하한(3년) 아래로 내려가지 않는다
  const cut = now - keepDays * 86_400_000;
  const oldest = months[0];
  if (oldest.nextMonth > cut || oldest === newest) return 0;   // 가장 최근 달은 지우지 않는다(지금 붙이는 중일 수 있다)
  try { fs.unlinkSync(path.join(ARCHIVE_DIR, oldest.name)); } catch { return 0; }
  // 시스템 줄 — 그때 돌던 요청의 묶음 번호 · 사유를 붙이지 않는다(요청 문맥 없이 쓴다).
  writeAudit([{ user: 'system', action: '감사 로그 보관 파일 삭제(보관 기간 경과)', target: oldest.name, detail: `보관 기간 ${keepDays}일` }], null);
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
 * v3.111(A7 — 설계 '성공뿐 아니라 실패 · 거부도'): 여기 있는 경로도 **실패 · 거부는 남긴다** — 건너뛰는 것은 성공 줄뿐이다(합치기 창을 지난다).
 */
const AUDIT_SKIP = new Set([
  'POST /tool-usage',               // 메뉴 사용 횟수 집계 — 화면이 도구를 열 때마다 부른다(viewer 포함)
  'POST /usage/track',              // v2.913 기능 사용 추적 — 화면 전환 · 10초 머문 조각(viewer 포함 · 계정은 req.user · usage/store.js)
  'POST /vms/usage',                // VM 사용률 조회(본문 = VM 목록)
  'POST /perf/client-stall',        // 브라우저 지연 보고(텔레메트리, 자체 스로틀)
  'POST /provision/preview',        // VM 생성 미리보기(실행 아님)
  'POST /settings/key-vault/import/preview', // 키볼트 계정 가져오기 미리보기(파일을 읽어 판정만 — 저장 · 로그인 없음 · 옵션 · 체크를 바꿀 때마다 부른다)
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
  // v3.111(A3 — insights 마운트에 감사 미들웨어를 단 뒤): 본문으로 조회 조건만 받는 POST(저장 · 원격 실행 없음).
  'POST /insights/chatops',         // ChatOps 질의(본문 = 질문 · 조회 답만 — 저장 0 · routes/insights.js)
]);
/**
 * v3.111(A3 — /api/auth 마운트에 감사 미들웨어를 단 뒤): 세션 유지 신호 — 성공 줄은 건너뛴다(실패 · 거부는 남는다).
 *   활동 신호는 분마다 · 연장은 만료 전마다 화면이 스스로 부른다(사람의 작업이 아니다 — 기록이 이것으로 덮인다).
 */
AUDIT_SKIP.add('POST /auth/activity');
AUDIT_SKIP.add('POST /auth/extend');
/**
 * v3.111: 라우트가 **모든 결과(성공 · 실패 · 거부)** 를 자기 홍수 방어(util/denyAuditGate.js)와 함께 직접 남기는 경로 — 미들웨어는 줄을 더하지 않는다.
 *   로그인은 실패 · 잠금 차단을 출처당 1분 한 줄로 합쳐 남긴다(합친 줄을 미들웨어가 다시 쓰면 같은 시도가 두 벌이 된다).
 */
const AUDIT_SELF_LOGGED = new Set(['POST /auth/login']);
const pathKey = (method, urlPath) => `${method} ${String(urlPath || '').replace(/^\/api(?=\/)/, '')}`;
/**
 * v3.114.0(반증 9): 경로에 장비 id 가 들어 있어 위 정확 일치로는 못 거는 미리 보기 — 모양 전체를 앵커로 맞춘다(접두 매칭 금지 규칙 그대로 · id 조각 길이 상한).
 *   OneFS 확인 단계 미리 보기: 실행과 같은 판정으로 요청 글자만 만든다 — 장비 · 엣지에 보내지 않고 저장 0(routes/api/isilonOnefs.js).
 */
const AUDIT_SKIP_SHAPES = [/^POST \/tools\/isilon-onefs\/[^/]{1,200}\/preview$/];
export function auditSkipped(method, urlPath) {
  const key = pathKey(method, urlPath);
  return AUDIT_SKIP.has(key) || (key.length <= 400 && AUDIT_SKIP_SHAPES.some((re) => re.test(key)));
}
export function auditSelfLogged(method, urlPath) { return AUDIT_SELF_LOGGED.has(pathKey(method, urlPath)); }

/**
 * v3.102(작업 기록 전수 — 사용자 '엣지에서 사용자가 추가/수정/삭제 등의 모든 작업을 기록'): 변경 요청은 **성공뿐 아니라 실패 · 거부도** 남긴다.
 *   예전에는 2xx 만 남겨 '권한 없는 계정이 무엇을 시도했나' · '삭제가 왜 안 됐나' 가 기록에 없었다.
 *   결과 판정은 이 함수 하나(상태 코드 → ok · denied · fail · error). 실패 · 거부는 아래 합치기 창을 지난다(줄 수 상한 보호).
 * v3.111(A5): **429(요청 제한)도 거부로 남긴다**(v3.102 는 남기지 않았다 — 설계 '거부도' 와 어긋남). 넘치는 요청이 줄 수 상한을 밀어내지 않는 것은
 *   합치기 창이 맡는다(같은 사용자 · 라우트 · 상태는 창마다 한 줄 + 합친 건수 한 줄 · 사용자당 분당 상한). 결과 값은 옛 판 중앙도 아는 'denied'
 *   (상태 429) — 새 결과 값을 만들면 옛 판 중앙이 그 줄을 '성공' 으로 읽는다.
 */
export function auditResultOf(statusCode) {
  const c = Number(statusCode);
  if (!Number.isInteger(c) || c < 100) return null;
  if (c < 400) return 'ok';
  if (c === 401 || c === 403 || c === 429) return 'denied';
  if (c < 500) return 'fail';
  return 'error';
}
/** 결과 표기 — 429 는 '거부(요청 제한)'. */
function resultWord(result, status) {
  if (result === 'denied' && String(status) === '429') return '거부 — 요청 제한';
  return RESULT_WORD[result] || '실패';
}

/**
 * 실패 · 거부 합치기(v3.102 · 반증 F1 · F2 반영) — 로그인한 아무 계정이나 실패 줄을 만들 수 있으므로 줄 수 상한(AUDIT_MAX)을 지킨다.
 *   ① 열쇠는 **라우트 모양**(req.baseUrl + req.route.path — 맞는 라우트가 없으면 '(없는 경로)')이다. 원 경로를 열쇠로 쓰면 경로를 바꿔 가며
 *      요청마다 한 줄을 만들 수 있었다(반증 F1 실측 — 분당 1,800줄 · 11분에 2만 줄).
 *   ② 같은 열쇠는 창(60초) 안에서 첫 줄만 쓰고 나머지는 센다.
 *   ③ 사용자 한 명의 실패 줄은 창마다 AUDIT_FAIL_PER_USER 줄까지 — 넘으면 그 사용자의 '상한 초과' 칸에 센다.
 *   ④ 센 건수는 **버리지 않는다**: 창이 끝나면(주기 정리 · unref 타이머) · 칸을 밀어낼 때 '합친 기록' 한 줄로 쓴다(반증 F2 — 예전 판은
 *      같은 실패가 다시 와야만 건수를 밝혀, 멈추거나 칸이 밀리면 조용히 사라졌다).
 *   ⑤ v3.111(A6): 합친 줄에 **합친 요청들의 대상(원 경로) 목록 · IP 목록**(상한 20 · 10 — 넘친 대상 수는 moreTargets)과 **첫 · 마지막 시각**을 싣는다.
 *      예전에는 첫 줄의 target · ip 만 남아 '무엇을 시도했나' 가 사라졌다.
 *   표는 상한(2,000칸) — 열쇠가 라우트 모양이라 칸 하나는 짧다(반증 F3).
 */
export const AUDIT_FAIL_WINDOW_MS = 60_000;
export const AUDIT_FAIL_PER_USER = 30;
const AUDIT_FAIL_KEYS_MAX = 2000;
const failSeen = new Map();   // key → { at, merged, line, targets:Set, ips:Set, moreTargets, firstAt, lastAt }
const failPerUser = new Map(); // user → { at, n }
let failTimer = null;
// 창 안인가 — 공용 판정(leftover128 A0): 벽시계가 뒤로 가면 창이 그 차만큼 늘어 실패 줄이 몇 시간씩 합쳐지지 않게 곧바로 창을 닫는다.
const inFailWindow = (at, now) => inRetryWindow(now, at + AUDIT_FAIL_WINDOW_MS, AUDIT_FAIL_WINDOW_MS);
export function _resetAuditFailWindow() { failSeen.clear(); failPerUser.clear(); }

function newFailEntry(now, merged, line) { return { at: now, merged, line, targets: new Set(), ips: new Set(), moreTargets: 0, firstAt: 0, lastAt: 0 }; }
/** 합친 요청 하나를 칸에 센다(대상 · IP 목록은 상한까지 — 넘친 대상은 수로). */
function countInto(ent, line, now) {
  ent.merged += 1;
  if (!ent.firstAt) ent.firstAt = now;
  ent.lastAt = now;
  const t = typeof line?.target === 'string' ? line.target.slice(0, 200) : '';
  if (t && !ent.targets.has(t)) { if (ent.targets.size < AUDIT_MERGE_TARGETS_MAX) ent.targets.add(t); else ent.moreTargets += 1; }
  const ip = typeof line?.ip === 'string' ? line.ip.slice(0, AUDIT_IP_MAX) : '';
  if (ip && ent.ips.size < AUDIT_MERGE_IPS_MAX) ent.ips.add(ip);
}
function writeMergedSummary(ent) {
  if (!ent || !ent.merged) return;
  const word = ent.line.result === 'ok' ? '내보내기 · 내려받기' : resultWord(ent.line.result, ent.line.status);
  const iso = (t) => (t ? new Date(t).toISOString() : '');
  const nT = ent.targets.size + ent.moreTargets;
  // 합친 줄은 시스템이 나중에 쓴다 — 그때 돌던 다른 요청의 묶음 번호 · 사유를 붙이지 않는다(요청 문맥 없이).
  writeAudit([{
    ...ent.line,
    action: `${ent.line.action} — 합친 기록`,
    detail: `앞 ${AUDIT_FAIL_WINDOW_MS / 1000}초 동안 같은 ${word} ${ent.merged}건을 합쳤습니다${nT > 1 ? ` · 대상 ${nT}가지` : ''}`,
    merged: ent.merged, firstAt: iso(ent.firstAt), lastAt: iso(ent.lastAt), targets: [...ent.targets], ips: [...ent.ips], moreTargets: ent.moreTargets,
  }], null);
  ent.merged = 0; ent.targets.clear(); ent.ips.clear(); ent.moreTargets = 0; ent.firstAt = 0; ent.lastAt = 0;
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
  if (cur && inFailWindow(cur.at, now)) { countInto(cur, line, now); return { write: false }; }
  if (cur) { writeMergedSummary(cur); failSeen.delete(key); }
  const user = String(line?.user || '');
  let pu = failPerUser.get(user);
  if (!pu || !inFailWindow(pu.at, now)) { pu = { at: now, n: 0 }; failPerUser.set(user, pu); }
  if (pu.n >= AUDIT_FAIL_PER_USER) {
    const ok = `${user}\u0000(상한 초과)`;
    const over = failSeen.get(ok);
    if (over && inFailWindow(over.at, now)) countInto(over, line, now);
    else {
      if (over) writeMergedSummary(over);
      failSeen.delete(ok);
      const ent = newFailEntry(now, 0, { user, action: `실패 · 거부 · 내려받기 기록 상한 초과(분당 ${AUDIT_FAIL_PER_USER}줄)`, target: '', result: line?.result || 'fail', status: '', ip: line?.ip || '' });
      countInto(ent, line, now);
      failSeen.set(ok, ent);
    }
    return { write: false };
  }
  pu.n += 1;
  failSeen.set(key, newFailEntry(now, 0, line));
  while (failSeen.size > AUDIT_FAIL_KEYS_MAX) {
    const [k0, e0] = failSeen.entries().next().value;
    writeMergedSummary(e0);
    failSeen.delete(k0);
  }
  return { write: true };
}
/**
 * 결과가 있는 줄 하나를 남긴다 — 성공(민감 조회 제외)은 바로, 실패 · 거부 · 민감 조회 성공은 합치기 창을 지난다. 원격 콘솔(WS) · 인증 앞 단계처럼
 *   express 라우트 모양이 없는 곳이 쓴다(열쇠를 부르는 쪽이 정한다 — 원 경로 · 대상 값을 열쇠에 넣지 말 것: 반증 F1).
 */
export function logAuditGated(key, line) {
  if (!line || typeof line !== 'object') return false;
  if (line.result && line.result !== 'ok' && !auditFailGate(key, line).write) return false;
  writeAudit([line], null);
  return true;
}

/**
 * v3.102(결정 D11 — '쓰기 + 민감한 조회'): 조회 중에서 **데이터를 밖으로 가져가는 것**(내보내기 · 내려받기 파일)도 남긴다.
 *   모든 조회를 남기면 상시 폴링이 기록을 덮어 정작 찾을 것이 묻힌다(D11 근거). 판정은 GET 경로 모양:
 *   끝이 .csv · .xlsx · .txt · .zip · .ndjson, 또는 '/export' · '/download' · '/offline-export' 조각. 서식 견본(sample.csv)은 데이터가 아니라 뺀다.
 *   원격 접속 · 비밀 보기는 POST(티켓 발급 · reveal)라 이미 쓰기로 남는다.
 * v3.111(A8): 경로 모양 하나로는 빠지는 내려받기가 있었다(`/tools/vmware-config?download` · `/attach/file/:id` · `/tools/bm-folders/case-bundle` ·
 *   `/tools/ps-inspect/report?format=html` · `/tools/periodic-report/runs/:id/report.html` · `/remote/rdp/:id`). 이제 **응답이
 *   `Content-Disposition: attachment` 이면** 경로와 상관없이 내려받기로 본다(isAttachmentResponse — 응답이 끝난 뒤 머리를 본다).
 *   경로 판정은 응답 전에 알아야 하는 곳(거부 · 실패 줄)에 그대로 쓴다.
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
/** 응답이 내려받기(첨부)인가 — Content-Disposition 이 attachment 로 시작하면(대소문자 무시 · 앞 공백 허용). inline 은 아니다. */
export function isAttachmentResponse(res) {
  let v = '';
  try { v = res?.getHeader?.('content-disposition'); } catch { v = ''; }
  if (Array.isArray(v)) v = v[0];
  return typeof v === 'string' && /^\s{0,8}attachment\b/i.test(v.slice(0, 64));
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);
/** 라우트 모양 열쇠(반증 F1) — 맞는 라우트가 없으면 '(없는 경로)'. */
const shapeOf = (req) => (req.route?.path != null ? `${req.baseUrl || ''}${req.route.path}` : '(없는 경로)');

/**
 * 감사 미들웨어 만들기(한 벌 — 마운트마다 옵션만 다르다).
 * @param {{ writes?: boolean, routeOwnsSuccess?: boolean }} o
 *   writes=false — 민감한 조회만(v3.106 auditSensitiveReadMiddleware 의 옛 동작 — 쓰기가 없는 /api/capacity).
 *   routeOwnsSuccess=true — 라우트가 그 요청에서 직접 감사 줄을 남겼으면 **성공 줄도** 더하지 않는다(/api/insights · /api/auth —
 *     라우트가 무엇을 바꿨는지 담아 직접 남기는 마운트. 실패 · 거부는 다른 마운트와 같다). 라우트가 남기지 않은 성공은 미들웨어가 남긴다(빠짐 없음).
 */
function makeAuditMiddleware({ writes = true, routeOwnsSuccess = false, hyphenExport = false } = {}) {
  return function auditMiddleware(req, res, next) {
    // 같은 요청이 두 마운트를 지나면(예: /api/admin 라우터가 못 찾아 /api 로 넘어온 경우) 한 번만 건다.
    if (req.__auditAttached) return next();
    req.__auditAttached = true;
    const method = req.method;
    const urlPath = String(req.originalUrl || '').split('?')[0];
    const isWrite = writes && WRITE_METHODS.has(method);
    // hyphenExport: 이 마운트의 내보내기는 '/export' 가 아니라 '…-export' 로 끝난다(insights '/fleet/hardware-export' — v3.106) — 실패 · 거부도 남기려면
    //   응답 전에 알아야 해서 경로로도 본다(첨부 머리는 성공 응답에만 있다).
    const pathSensitive = req.__auditSensitive === true || auditSensitiveRead(method, urlPath) || (hyphenExport && method === 'GET' && /-(?:export|download)$/.test(normReadPath(urlPath)));
    const skipped = auditSkipped(method, urlPath);
    if (auditSelfLogged(method, urlPath)) return next();   // 라우트가 모든 결과를 직접 남긴다(위 AUDIT_SELF_LOGGED)
    const st = { wrote: false, done: false, batch: newAuditBatch(), reason: isWrite ? auditReasonOf(req) : '' };
    const closeCtx = () => { if (!st.done) { st.user = req.user?.username || ''; st.done = true; } };
    res.on('close', closeCtx);   // 끊긴 요청 — finish 없이 닫혀도 문맥을 닫는다
    res.on('finish', () => {
      closeCtx();   // 이 뒤로 이 문맥을 물려받은 비동기 일(타이머 등)은 요청 문맥 없이 쓴다
      const result = auditResultOf(res.statusCode);
      if (!result) return;
      // 민감한 조회(D11) — 경로 모양 또는 응답이 첨부(A8). GET 만(HEAD 는 본문이 없다).
      const sensitiveRead = !isWrite && method === 'GET' && (pathSensitive || (result === 'ok' && isAttachmentResponse(res)));
      if (!isWrite && !sensitiveRead) return;
      if (skipped && result === 'ok') return;   // A7: 건너뛰는 것은 성공 줄뿐 — 실패 · 거부는 남긴다
      const user = req.user?.username || 'anonymous';
      const detail = typeof res.locals?.auditDetail === 'string' ? res.locals.auditDetail : '';
      const ch = res.locals?.auditChange && typeof res.locals.auditChange === 'object' ? res.locals.auditChange : null;
      const ctx = { batch: st.batch, reason: st.reason };
      // 민감한 조회는 라우트가 직접 남겼으면(내보내기 조건 · 행 수를 담은 줄) 성공 줄도 더하지 않는다.
      if (sensitiveRead && st.wrote) return;
      if (routeOwnsSuccess && result === 'ok' && st.wrote) return;
      // 반증 4: 성공한 민감 조회도 같은 합치기 창을 지난다 — 내려받기 URL 을 되풀이해 기록을 밀어내지 못하게(건수는 '합친 기록' 줄로 남는다).
      if (sensitiveRead && result === 'ok') {
        const line = { user, action: describe('GET', urlPath), target: urlPath, result: 'ok', status: '', ip: clientIp(req) };
        if (!auditFailGate(`${user}\u0000GET\u0000${shapeOf(req)}\u0000ok`, line).write) return;
      }
      if (result !== 'ok') {
        if (st.wrote) return;   // 라우트가 사유를 담아 직접 남겼다 — 같은 실패를 두 줄로 만들지 않는다
        const line = { user, action: `${describe(method, urlPath)} (${resultWord(result, res.statusCode)})`, target: urlPath, result, status: String(res.statusCode), ip: clientIp(req) };
        if (!auditFailGate(`${user}\u0000${method}\u0000${shapeOf(req)}\u0000${res.statusCode}`, line).write) return;
      }
      writeAudit([{
        user,
        action: result === 'ok' ? describe(sensitiveRead ? 'GET' : method, urlPath) : `${describe(method, urlPath)} (${resultWord(result, res.statusCode)})`,
        target: urlPath,
        // v2.913: 라우트가 '무엇을 어떻게' 를 res.locals.auditDetail(문자열)로 남기면 같은 줄에 싣는다(두 줄을 만들지 않는다 — vm-export 가 AUDIT_SKIP 으로 피한 문제).
        ...(detail ? { detail } : {}),
        // v3.111(A1): 라우트가 res.locals.auditChange = auditChange(전, 후) 를 세우면 같은 줄에 전 · 후 값을 싣는다.
        ...(ch && typeof ch.before === 'string' ? { before: ch.before } : {}),
        ...(ch && typeof ch.after === 'string' ? { after: ch.after } : {}),
        ...(result === 'ok' ? {} : { result, status: String(res.statusCode) }),
        ip: clientIp(req), // 프록시 없는 배포에서 임의 클라이언트가 헤더로 감사 IP 를 위조하던 경로 차단
      }], ctx);
    });
    routeAudit.run(st, next);
  };
}

/** Express middleware: auto-logs mutating requests on a router(성공 · 실패 · 거부 — v3.102) · 민감한 조회(D11 — 경로 모양 · 첨부 응답). */
export const auditMiddleware = makeAuditMiddleware();
/**
 * v3.111(A3): 라우트가 직접 감사 줄을 남기는 마운트용(/api/insights · /api/auth) — 쓰기 · 민감 조회를 모두 덮되, 라우트가 그 요청에서 남겼으면
 *   성공 줄을 더하지 않는다(두 줄 방지). 예전에는 이 마운트들에 쓰기 감사가 없어 실패 · 거부와 라우트가 깜빡한 성공이 빠졌다.
 */
export const auditRouteOwnedMiddleware = makeAuditMiddleware({ routeOwnsSuccess: true, hyphenExport: true });
const auditReadOnlyMiddleware = makeAuditMiddleware({ writes: false });
/**
 * v3.106(결정 D11 남긴 것 — v3.102 '/api/insights 내보내기 미기록'): 쓰기 감사를 달지 않은 마운트(/api/capacity — 쓰기 경로가 없다)에
 *   **민감한 조회(내보내기 · 내려받기)만** 기록하는 미들웨어. 판정 · 줄 모양은 auditMiddleware 와 같다(한 벌 — makeAuditMiddleware).
 */
export function auditSensitiveReadMiddleware(req, res, next) {
  const p = String(req.originalUrl || '').split('?')[0];
  // 이 마운트들의 내보내기는 '/export' 가 아니라 '…-export' 로 끝난다(insights '/fleet/hardware-export') — 끝 조각이 그 꼴이면 민감 조회로 본다.
  //   전역 판정식(SENSITIVE_READ_RE)은 넓히지 않는다 — '/tools/host-export/status' 같은 상태 조회까지 기록하게 된다.
  if (req.method === 'GET' && /-(?:export|download)$/.test(normReadPath(p))) req.__auditSensitive = true;
  return auditReadOnlyMiddleware(req, res, next);
}

/**
 * v3.111(A4 — 설계 '성공뿐 아니라 실패 · 거부도'): **감사 미들웨어에 닿기 전에** 끝난 변경 요청 · 민감 조회의 거부 · 실패를 남긴다.
 *   예전에는 인증(401) · OTP 미등록(403) · 마운트 권한(requirePerm 403) · 전역 요청 제한(429) · 본문 파서(400 · 413) · 봉인 값 거름(400)이
 *   감사 미들웨어 **앞**이라 한 줄도 남지 않았다(v3.102 의 '거부(401 · 403)까지' 서술은 과장이었다 — 정정 기록 docs/rules/security-api.md v3.111).
 *   자리: 전역 요청 제한 **앞**(index.js) — 응답이 끝날 때 감사 미들웨어가 붙지 않은 요청만 본다(붙었으면 그쪽이 남긴다 — 두 줄 없음).
 *   기계 경로(엣지 ↔ 중앙 토큰 · 수집 토큰 · 장비 이벤트 · 공개 조회 API — 자기 거부 기록이 따로 있다)는 뺀다. 성공 줄은 쓰지 않는다
 *   (감사 미들웨어 없이 성공한 변경 경로는 시험 test/auditCoverage3111 이 막는다). 홍수 방어는 같은 합치기 창(열쇠 '(인증 앞 단계)' + 상태).
 */
const EARLY_SKIP_PREFIXES = ['/api/central', '/api/collector', '/api/bm-events', '/api/v1', '/api/health'];
export function auditEarlyMiddleware(req, res, next) {
  const raw = String(req.originalUrl || req.url || '').split('?')[0];
  const lc = raw.slice(0, 2048).toLowerCase();   // express 는 대소문자를 가리지 않는다(48회차 F3 — '/API/…')
  if (!lc.startsWith('/api')) return next();
  for (const p of EARLY_SKIP_PREFIXES) if (lc === p || lc.startsWith(`${p}/`)) return next();
  const method = req.method;
  const isWrite = WRITE_METHODS.has(method);
  if (!isWrite && !(method === 'GET' && auditSensitiveRead(method, raw))) return next();
  res.on('finish', () => {
    if (req.__auditAttached) return;   // 감사 미들웨어까지 갔다 — 그쪽이 남긴다
    const result = auditResultOf(res.statusCode);
    if (!result || result === 'ok') return;
    const user = req.user?.username || 'anonymous';
    const word = resultWord(result, res.statusCode);
    logAuditGated(`${user}\u0000${method}\u0000(인증 앞 단계)\u0000${res.statusCode}`, {
      user, action: `${describe(method, raw)} (${word} — 인증 · 권한 · 요청 제한 단계)`, target: raw, result, status: String(res.statusCode), ip: clientIp(req),
    });
  });
  return next();
}

/**
 * 읽기 소독(한 벌 — listAudit · 기간 조회 · 접두 조회 공용). 이미 저장된 오염 줄(위 auditStr 주석의 사고)이 화면을 죽이지 않게 문자열로 되돌린다.
 *   result · status 는 아는 값만(손으로 넣은 이상한 값은 싣지 않는다 — 없으면 성공으로 읽는다). v3.111: 전 · 후 값 · 사유 · 묶음 번호 · 합친 기록 칸도 같은 규칙.
 *   이음(prev)은 화면에 싣지 않는다(검증은 verifyAuditChain).
 */
export function cleanAuditEntry(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  const s = (v) => auditStr(v);
  const out = {
    at: s(e.at),
    user: s(e.user) || 'unknown',
    action: s(e.action),
    target: s(e.target),
    detail: s(e.detail),
    ip: s(e.ip),
    ...(e.xff != null ? { xff: s(e.xff) } : {}),
    ...(AUDIT_RESULTS.has(e.result) && e.result !== 'ok' ? { result: e.result, status: s(e.status).slice(0, 3) } : {}),
  };
  if (typeof e.before === 'string' && e.before) out.before = changeClip(e.before);
  if (typeof e.after === 'string' && e.after) out.after = changeClip(e.after);
  if (typeof e.reason === 'string' && e.reason) out.reason = e.reason.slice(0, AUDIT_REASON_MAX + AUDIT_TRUNC_MARK.length);
  if (typeof e.batch === 'string' && BATCH_RE.test(e.batch)) out.batch = e.batch;
  if (Number.isInteger(e.merged) && e.merged > 0) {
    out.merged = e.merged;
    if (isoOrEmpty(e.firstAt)) out.firstAt = e.firstAt;
    if (isoOrEmpty(e.lastAt)) out.lastAt = e.lastAt;
    const t = strList(e.targets, AUDIT_MERGE_TARGETS_MAX, 200); if (t.length) out.targets = t;
    const i = strList(e.ips, AUDIT_MERGE_IPS_MAX, AUDIT_IP_MAX); if (i.length) out.ips = i;
    if (Number.isInteger(e.moreTargets) && e.moreTargets > 0) out.moreTargets = e.moreTargets;
  }
  return out;
}
const textOf = (e) => `${e.user} ${e.action} ${e.target} ${e.detail} ${e.reason || ''} ${e.before || ''} ${e.after || ''} ${(e.targets || []).join(' ')}`.toLowerCase();
function filterEntries(items, { result = '', q = '' } = {}) {
  let out = items;
  // result: 'problem' = 실패 · 거부 · 오류 전부 / 'denied' · 'fail' · 'error' = 그것만 / 그 밖(빈 값 · 모르는 값) = 거르지 않음.
  if (result === 'problem') out = out.filter((e) => e.result);
  else if (RESULT_WORD[result]) out = out.filter((e) => e.result === result);
  if (q) { const t = String(q).toLowerCase(); out = out.filter((e) => textOf(e).includes(t)); }
  return out;
}

/** Read audit entries (newest first) with optional filters — 지금 파일(최근 AUDIT_MAX 줄). 기간 조회는 searchAuditRange. */
export function listAudit({ limit = 100, offset = 0, user = '', q = '', result = '' } = {}) {
  let lines = [];
  try { lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean); } catch { lines = []; }
  let items = lines.map((l) => { try { return cleanAuditEntry(JSON.parse(l)); } catch { return null; } }).filter(Boolean).reverse();
  if (user) items = items.filter((e) => e.user === user);
  // 사용자 목록은 결과로 거르기 전에 만든다(반증 — '실패만' 을 고르면 드롭다운이 줄었다).
  const userList = [...new Set(items.map((e) => e.user))].sort();
  items = filterEntries(items, { result, q });
  const total = items.length;
  const lim = Math.max(1, Math.min(1000, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  return { total, items: items.slice(off, off + lim), users: userList, failWindowSec: AUDIT_FAIL_WINDOW_MS / 1000, failPerUser: AUDIT_FAIL_PER_USER };
}

/**
 * v3.111(A12 — 결정 D12 '보관 3년'): **기간을 지정해 보관분까지** 찾는다. 예전 화면 검색은 지금 파일(최근 2만 줄)만 읽어 3년 보관분은 내려받기로만 볼 수 있었다.
 *   · 기간 [from, to](ISO · 'YYYY-MM-DD' — to 는 그날 끝까지)에 걸치는 달의 보관 파일 + 지금 파일을 읽는다(달 파일 이름으로 먼저 거른다).
 *   · 요청 경로의 큰 파싱 — 시간 기준 양보(createYielder · perf-db 규약) · 읽는 바이트 상한(AUDIT_RANGE_MAX_BYTES — 넘으면 거기서 멈추고 partial 로 밝힌다) ·
 *     맞은 줄 보관 상한(AUDIT_RANGE_MAX_MATCH — 넘으면 capped · total 은 '그 이상').
 *   · 보관 파일과 지금 파일이 겹치는 줄(정리 중 죽어 두 번 옮겨진 줄)은 그대로 보인다(빠지는 것보다 겹치는 쪽 — maybeTrim 규약).
 *   · 못 읽은 달은 0 이 아니다 — unreadable 목록으로 밝힌다.
 */
export const AUDIT_RANGE_MAX_BYTES = 512 * 1024 * 1024;
export const AUDIT_RANGE_MAX_MATCH = 50_000;
export const AUDIT_RANGE_MAX_DAYS = AUDIT_RETENTION_MIN_DAYS + 62;
function rangeBound(v, end) {
  if (typeof v !== 'string' || !v || v.length > 40) return null;
  const s = /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${end ? '23:59:59.999' : '00:00:00.000'}Z` : v;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}
/** 기간 질의 해석 — { from, to }(ms) 또는 { error }. 둘 다 필요 · from ≤ to · 3년 + 두 달 이내. */
export function parseAuditRange(from, to) {
  const f = rangeBound(from, false); const t = rangeBound(to, true);
  if (f == null || t == null) return { error: '기간(from · to — YYYY-MM-DD 또는 ISO 시각)을 둘 다 주십시오.' };
  if (f > t) return { error: '시작이 끝보다 늦습니다.' };
  if (t - f > AUDIT_RANGE_MAX_DAYS * 86_400_000) return { error: `기간은 ${AUDIT_RANGE_MAX_DAYS}일 이내로 주십시오(보관 기간 + 두 달).` };
  return { from: f, to: t };
}
/**
 * 읽을 파일 고르기(반증 v3.111-4): 바이트 상한에 닿으면 **오래된 쪽을 버린다** — 최신(지금 파일)부터 거꾸로 크기를 더해 상한 안의 것만 고르고,
 *   고른 것은 시간 순서(오래된 것 먼저)로 돌려준다. 예전에는 오래된 달부터 읽다 상한에서 멈춰 가장 중요한 최근 기록(지금 파일)이 빠졌다.
 * @param {Array<{f:string,label:string}>} files 시간 순서(오래된 것 먼저)
 * @returns {Promise<{ chosen:Array<{f:string,label:string,size:number}>, partial:boolean, skipped:string[], unreadable:string[] }>}
 */
async function pickNewestWithinBudget(files, maxBytes) {
  const chosen = []; const skipped = []; const unreadable = [];
  let bytes = 0; let full = false;
  for (let i = files.length - 1; i >= 0; i -= 1) {
    const { f, label } = files[i];
    let st;
    try { st = await fs.promises.stat(f); } catch (e) { if (e?.code !== 'ENOENT') unreadable.push(label); continue; }
    if (full || bytes + st.size > maxBytes) { full = true; skipped.push(label); continue; }
    bytes += st.size;
    chosen.push({ f, label, size: st.size });
  }
  chosen.reverse(); skipped.reverse(); unreadable.reverse();
  return { chosen, partial: skipped.length > 0, skipped, unreadable };
}
/**
 * 파일을 줄 단위로 흘려 읽는다(반증 v3.111-6 — 큰 보관 파일을 통째로 읽어 split 하면 그 한 번에 수백 ms 를 막았다).
 *   onLine(line) 이 false 를 돌려주면 멈춘다. 시간 기준 양보는 1,024줄마다.
 */
async function forEachLine(f, yielder, onLine) {
  const stream = fs.createReadStream(f, { encoding: 'utf8', highWaterMark: 256 * 1024 });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let n = 0;
  try {
    for await (const l of rl) {
      if ((++n & 1023) === 0) await yielder();
      if (onLine(l) === false) break;
    }
  } finally { rl.close(); stream.destroy(); }
}
export async function searchAuditRange({ from, to, limit = 100, offset = 0, user = '', q = '', result = '' } = {}, { maxBytes = AUDIT_RANGE_MAX_BYTES, maxMatch = AUDIT_RANGE_MAX_MATCH } = {}) {
  const range = parseAuditRange(from, to);
  if (range.error) return { ok: false, code: 'bad-range', reason: range.error };
  const ym = (t) => new Date(t).toISOString().slice(0, 7);
  const lo = ym(range.from); const hi = ym(range.to);
  let names = [];
  try { names = (await fs.promises.readdir(ARCHIVE_DIR)).filter((n) => ARCHIVE_NAME_RE.test(n)); } catch { names = []; }
  const files = names.map((n) => ({ f: path.join(ARCHIVE_DIR, n), month: n.slice(6, 13) })).filter((x) => x.month >= lo && x.month <= hi)
    .sort((a, b) => (a.month < b.month ? -1 : 1)).map((x) => ({ f: x.f, label: x.month }));
  // 반증 2차-4: 지금 파일의 첫 줄이 기간 끝보다 늦으면 기간과 겹치지 않는다 — 예산을 먼저 차지해 정작 필요한 옛 달을 버리지 않게 뺀다.
  let curFirst = NaN;
  try {
    const fh = await fs.promises.open(FILE, 'r');
    try { const buf = Buffer.alloc(512); const { bytesRead } = await fh.read(buf, 0, 512, 0); const m = /^\{"at":"([^"]{1,40})"/.exec(buf.subarray(0, bytesRead).toString('utf8')); curFirst = m ? Date.parse(m[1]) : NaN; } finally { await fh.close(); }
  } catch { curFirst = NaN; }
  if (!(Number.isFinite(curFirst) && curFirst > range.to)) files.push({ f: FILE, label: 'current' });
  const yielder = createYielder(15);
  const matches = []; const users = new Set();
  let capped = false; let scanned = 0;
  const pick = await pickNewestWithinBudget(files, maxBytes);
  const unreadable = pick.unreadable.slice();
  const { partial, skipped } = pick;
  let bytes = 0;
  for (const { f, label, size } of pick.chosen) {
    try {
      await forEachLine(f, yielder, (l) => {
        if (!l) return true;
        const m = /^\{"at":"([^"]{1,40})"/.exec(l);   // 싼 시각 거르기 — 못 읽으면 파싱해서 본다
        let t = m ? Date.parse(m[1]) : NaN;
        if (Number.isFinite(t) && (t < range.from || t > range.to)) return true;
        let e; try { e = cleanAuditEntry(JSON.parse(l)); } catch { e = null; }
        if (!e) return true;
        if (!Number.isFinite(t)) { t = Date.parse(e.at); if (!Number.isFinite(t) || t < range.from || t > range.to) return true; }
        scanned += 1;
        users.add(e.user);
        if (user && e.user !== user) return true;
        if (filterEntries([e], { result, q }).length === 0) return true;
        matches.push(e);
        // 상한의 두 배가 되면 오래된 쪽을 한 번에 버린다(최신을 남긴다 — 줄마다 shift 하면 O(n²)).
        if (matches.length >= maxMatch * 2) { matches.splice(0, matches.length - maxMatch); capped = true; }
        return true;
      });
      bytes += size;
    } catch { unreadable.push(label); }
  }
  if (matches.length > maxMatch) { matches.splice(0, matches.length - maxMatch); capped = true; }
  matches.reverse();   // 최신 먼저(파일 순서 = 시간 순서)
  const lim = Math.max(1, Math.min(1000, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  return { ok: true, range: { from: new Date(range.from).toISOString(), to: new Date(range.to).toISOString() }, total: matches.length, capped, partial, ...(skipped.length ? { skipped } : {}), unreadable, scanned, bytes,
    items: matches.slice(off, off + lim), users: [...users].sort(), failWindowSec: AUDIT_FAIL_WINDOW_MS / 1000, failPerUser: AUDIT_FAIL_PER_USER };
}

/**
 * v3.9.0(SSH 공용 접속 › 키 보안 ‘키 변경 기록’): `action` 이 주어진 접두 중 하나로 시작하는 줄(최신 먼저 · 읽기 소독 후 · 상한 limit).
 * 비동기 읽기 — 요청 경로에서 큰 감사 파일을 동기로 읽어 이벤트 루프를 막지 않는다.
 * v3.111(A12): 지금 파일에서 limit 을 못 채우면 **보관 파일(최신 달부터)** 로 이어 찾는다 — 예전에는 최근 2만 줄에서 밀려난 키 변경 기록이 사라져 보였다.
 *   읽는 바이트 상한(maxBytes)과 시간 기준 양보를 둔다. 상한에 걸리면 결과 배열의 `partial` 속성으로 밝힌다(배열 모양은 예전 그대로).
 */
// 보관 파일별 맞은 줄 기억(반증 v3.111-9): 보관 파일은 회전 뒤 바뀌지 않으므로(크기 · 수정 시각이 같으면) 한 번 찾은 결과를 다시 쓴다 —
//   키 변경 기록처럼 드문 접두는 limit 을 못 채워 화면을 열 때마다 3년치 보관분을 끝까지 읽었다. 키 = 파일 + 접두 목록.
const _prefixArchiveCache = new Map();
const PREFIX_CACHE_MAX = 400;
function prefixEntry(e, action) {
  return { at: auditStr(e.at), user: auditStr(e.user) || 'unknown', action, target: auditStr(e.target), detail: auditStr(e.detail), ip: auditStr(e.ip),
    ...(typeof e.before === 'string' && e.before ? { before: changeClip(e.before) } : {}), ...(typeof e.after === 'string' && e.after ? { after: changeClip(e.after) } : {}),
    ...(typeof e.reason === 'string' && e.reason ? { reason: e.reason.slice(0, AUDIT_REASON_MAX + AUDIT_TRUNC_MARK.length) } : {}) };
}
export async function listAuditByActionPrefix(prefixes = [], { limit = 200, maxBytes = AUDIT_RANGE_MAX_BYTES } = {}) {
  const pre = (Array.isArray(prefixes) ? prefixes : []).map((x) => String(x || '')).filter(Boolean);
  if (!pre.length) return [];
  const preKey = JSON.stringify(pre);
  const lim = Math.max(1, Math.min(1000, Number(limit) || 200));
  const out = [];
  let names = [];
  try { names = (await fs.promises.readdir(ARCHIVE_DIR)).filter((n) => ARCHIVE_NAME_RE.test(n)).sort().reverse(); } catch { names = []; }
  const files = [{ f: FILE, archive: false }, ...names.map((n) => ({ f: path.join(ARCHIVE_DIR, n), archive: true }))];
  const yielder = createYielder(15);
  let bytes = 0; let partial = false;
  for (const { f, archive } of files) {
    if (out.length >= lim) break;
    let st;
    try { st = await fs.promises.stat(f); } catch { continue; }
    const ck = `${f}\u0000${preKey}`;
    const hit = archive ? _prefixArchiveCache.get(ck) : null;
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) {   // 기억한 결과(최신 먼저) — 다시 읽지 않는다
      for (const e of hit.items) { if (out.length >= lim) break; out.push(e); }
      continue;
    }
    if (bytes + st.size > maxBytes) { partial = true; break; }
    bytes += st.size;
    // 보관 파일은 limit 과 상관없이 끝까지 모아 기억한다(다음에 다시 읽지 않게). 지금 파일은 limit 까지만.
    const found = [];
    try {
      await forEachLine(f, yielder, (l) => {
        if (!l || !pre.some((p) => l.includes(`"${p}`))) return true;   // 싼 거르기 — 정확한 판정은 아래
        let e = null;
        try { e = JSON.parse(l); } catch { return true; }
        const action = e && typeof e === 'object' ? auditStr(e.action) : '';
        if (!pre.some((p) => action.startsWith(p))) return true;
        found.push(prefixEntry(e, action));
        return true;
      });
    } catch { continue; }
    found.reverse();   // 최신 먼저
    if (archive) {
      if (_prefixArchiveCache.size >= PREFIX_CACHE_MAX) _prefixArchiveCache.delete(_prefixArchiveCache.keys().next().value);
      _prefixArchiveCache.set(ck, { size: st.size, mtimeMs: st.mtimeMs, items: found.slice(0, 1000) });
    }
    for (const e of found) { if (out.length >= lim) break; out.push(e); }
  }
  if (partial) Object.defineProperty(out, 'partial', { value: true, enumerable: false });
  return out;
}

/**
 * v3.111(A10): 줄 이음 검사(순수) — 줄 원문 배열(파일 순서)을 받아 이음이 끊긴 곳 · 새로 시작한 곳 · 옛 줄(prev 없음) 수를 센다.
 * @param {string[]} lines 원문 줄
 * @param {string|null} prevHash 첫 줄 앞 줄의 해시(모르면 null — 첫 줄은 검사하지 못한다)
 * @returns {{ lines:number, linked:number, legacy:number, unchecked:number, starts:Array<{i:number,at:string}>, breaks:Array<{i:number,at:string}>, lastHash:string|null }}
 */
export function verifyAuditChain(lines, prevHash = null) {
  const r = { lines: 0, linked: 0, legacy: 0, unchecked: 0, starts: [], breaks: [], lastHash: prevHash };
  let expect = typeof prevHash === 'string' && PREV_RE.test(prevHash) ? prevHash : null;
  for (let i = 0; i < (Array.isArray(lines) ? lines.length : 0); i += 1) {
    const raw = lines[i];
    if (typeof raw !== 'string' || !raw) continue;
    r.lines += 1;
    let o = null; try { o = JSON.parse(raw); } catch { o = null; }
    const at = o && typeof o.at === 'string' ? o.at.slice(0, 40) : '';
    const p = o && typeof o.prev === 'string' ? o.prev : null;
    if (p === null) r.legacy += 1;
    else if (p === '') r.starts.push({ i, at });
    else if (!PREV_RE.test(p)) r.breaks.push({ i, at });
    else if (expect == null) r.unchecked += 1;
    else if (p !== expect) r.breaks.push({ i, at });
    else r.linked += 1;
    expect = sha256(raw);
  }
  r.lastHash = expect;
  return r;
}
/**
 * 이 포탈의 작업 기록 전체(보관 파일 오래된 달부터 → 지금 파일)의 이음을 검사한다 — 관리자 화면 '이음 검사' 버튼. 시간 기준 양보 · 바이트 상한.
 *   끊긴 곳은 상한(200)까지 위치(파일 · 줄 · 시각)를 돌려준다.
 */
let _verifyBusy = false;
export async function verifyAuditFiles({ maxBytes = AUDIT_RANGE_MAX_BYTES } = {}) {
  // 동시 1건(반증 v3.111-6) — 파일 전체를 읽는 검사가 겹쳐 돌지 않게.
  if (_verifyBusy) return { ok: false, code: 'busy', reason: '이음 검사가 이미 진행 중입니다 — 끝난 뒤 다시 누르십시오.' };
  _verifyBusy = true;
  try {
    let names = [];
    try { names = (await fs.promises.readdir(ARCHIVE_DIR)).filter((n) => ARCHIVE_NAME_RE.test(n)).sort(); } catch { names = []; }
    const files = [...names.map((n) => ({ f: path.join(ARCHIVE_DIR, n), label: n })), { f: FILE, label: 'audit.ndjson' }];
    const yielder = createYielder(15);
    // 상한에 닿으면 오래된 쪽을 버리고 지금 파일은 반드시 검사한다(반증 v3.111-4). 버린 쪽 바로 뒤 첫 줄은 앞 줄을 몰라 '못 본 줄' 이 된다.
    const pick = await pickNewestWithinBudget(files, maxBytes);
    const sum = { files: 0, lines: 0, linked: 0, legacy: 0, unchecked: 0, starts: [], breaks: [], unreadable: pick.unreadable.slice(), partial: pick.partial, ...(pick.skipped.length ? { skipped: pick.skipped } : {}), bytes: 0 };
    let prev = null;
    let lastIdx = -1;
    for (const { f, label, size } of pick.chosen) {
      // 못 읽은 파일을 건너뛰었으면 그 뒤 첫 줄의 앞 줄을 모른다.
      const idx = files.findIndex((x) => x.f === f);
      if (lastIdx >= 0 && idx !== lastIdx + 1) prev = null;
      lastIdx = idx;
      // 조각(2,000줄)마다 이음을 검사하고 양보한다(반증 v3.111-6 — 30만 줄 파일 한 번에 938ms 를 막았다).
      let buf = []; let base = 0;
      const flush = () => {
        const r = verifyAuditChain(buf, prev);
        sum.lines += r.lines; sum.linked += r.linked; sum.legacy += r.legacy; sum.unchecked += r.unchecked;
        for (const x of r.starts) if (sum.starts.length < 200) sum.starts.push({ file: label, line: base + x.i + 1, at: x.at });
        for (const b of r.breaks) if (sum.breaks.length < 200) sum.breaks.push({ file: label, line: base + b.i + 1, at: b.at });
        prev = r.lastHash; base += buf.length; buf = [];
      };
      try {
        await forEachLine(f, yielder, (l) => { if (!l) return true; buf.push(l); if (buf.length >= 2000) flush(); return true; });
        if (buf.length) flush();
        sum.files += 1; sum.bytes += size;
      } catch { sum.unreadable.push(label); prev = null; }
    }
    return { ok: true, ...sum };
  } finally { _verifyBusy = false; }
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
