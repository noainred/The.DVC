/**
 * Audit log — records security/operational actions (who did what, when) so the
 * portal's write operations (VM 생성, 원격접속, 설정 변경 등)이 추적된다. Appended
 * to CONFIG_DIR/audit.ndjson (one JSON per line), capped to the most recent
 * AUDIT_MAX lines. Read-only viewing via the admin API.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { atomicWriteFileSync } from './util/atomicWrite.js';
import { refuseWorkerWrite, inCollectWorker, workerNote } from './util/workerMode.js'; // 수집 작업자는 감사 로그를 직접 쓰지 않는다(포탈이 남긴다)
import { clientIp } from './util/rateLimit.js'; // v2.479(감사 코어 B-4): XFF 는 TRUST_PROXY 일 때만
import { envPositive } from './util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)

const FILE = path.join(config.configDir, 'audit.ndjson');
const MAX = envPositive(process.env.AUDIT_MAX, 20000);

// Human labels for the auto-logged admin/remote write routes (method + path).
function describe(method, urlPath) {
  const p = urlPath.replace(/^\/api/, '');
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
  if (inCollectWorker()) { relayFromWorker([opts]); return; }
  try { appendLines(auditLine(opts, new Date().toISOString()), 1); } catch { /* best effort */ }
}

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
  const { user = 'unknown', action, target = '', detail = '', ip = '', xff = '' } = opts || {};
  // `xff`(선택): 로그인 경로가 남기는 X-Forwarded-For 원문(판정에 쓰지 않는 참고값). 비어 있으면 키를 싣지 않는다.
  const xffStr = auditIpClip(auditStr(xff));
  return JSON.stringify({
    at,
    user: auditStr(user) || 'unknown',
    action: auditStr(action),
    target: auditClip(auditStr(target)),
    detail: auditClip(auditStr(detail)),
    ip: auditIpClip(auditStr(ip)),
    ...(xffStr ? { xff: xffStr } : {}),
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
    if (lines.length > MAX) atomicWriteFileSync(FILE, lines.slice(lines.length - MAX).join('\n') + '\n', { mode: 0o600 });
  } catch { /* ignore */ }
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

/** Express middleware: auto-logs successful mutating requests on a router. */
export function auditMiddleware(req, res, next) {
  if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) return next();
  // 같은 요청이 두 마운트를 지나면(예: /api/admin 라우터가 못 찾아 /api 로 넘어온 경우) 한 번만 건다.
  if (req.__auditAttached) return next();
  req.__auditAttached = true;
  const urlPath = req.originalUrl.split('?')[0];
  if (auditSkipped(req.method, urlPath)) return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    logAudit({
      user: req.user?.username || 'anonymous',
      action: describe(req.method, urlPath),
      target: urlPath,
      // v2.913: 라우트가 '무엇을 어떻게' 를 res.locals.auditDetail(문자열)로 남기면 같은 줄에 싣는다(두 줄을 만들지 않는다 — vm-export 가 AUDIT_SKIP 으로 피한 문제).
      ...(typeof res.locals?.auditDetail === 'string' ? { detail: res.locals.auditDetail } : {}),
      ip: clientIp(req), // 프록시 없는 배포에서 임의 클라이언트가 헤더로 감사 IP 를 위조하던 경로 차단
    });
  });
  next();
}

/** Read audit entries (newest first) with optional filters. */
export function listAudit({ limit = 100, offset = 0, user = '', q = '' } = {}) {
  let lines = [];
  try { lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean); } catch { lines = []; }
  // ⚠ 읽기 소독 — 이미 저장된 오염 줄(위 주석의 사고)이 화면을 죽이지 않게 한다.
  //   과거 줄은 고칠 수 없으므로 **여기서 문자열로 되돌린다**(값은 지어내지 않는다).
  const clean = (e) => ({
    ...e,
    user: auditStr(e.user) || 'unknown',
    action: auditStr(e.action),
    target: auditStr(e.target),
    detail: auditStr(e.detail),
    ip: auditStr(e.ip),
    ...(e.xff != null ? { xff: auditStr(e.xff) } : {}),
  });
  let items = lines.map((l) => { try { return clean(JSON.parse(l)); } catch { return null; } }).filter(Boolean).reverse();
  if (user) items = items.filter((e) => e.user === user);
  if (q) { const t = q.toLowerCase(); items = items.filter((e) => `${e.user} ${e.action} ${e.target} ${e.detail}`.toLowerCase().includes(t)); }
  const total = items.length;
  const lim = Math.max(1, Math.min(1000, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  return { total, items: items.slice(off, off + lim), users: [...new Set(items.map((e) => e.user))].sort() };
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
