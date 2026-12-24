/**
 * util/bigJsonGate.js — 대용량 JSON 파서를 **인증된 요청에만** 태우는 게이트(v2.538).
 *
 * 문제: `app.use('/api/central/inventory', express.json({limit:'16mb'}))` 처럼 마운트하면 그 파서는
 * 라우터의 토큰 검사보다 **먼저** 돈다. 토큰 없는 요청도 16MB 를 다 읽고 JSON.parse 한 뒤에야
 * 403 을 받는다 — 무인증 메모리 증폭(실측 무토큰 15MB ×6 동시 → RSS +238MB).
 *
 * 해법: 파싱 전에 "이 요청이 이미 유효한 토큰/세션을 들고 있는가" 만 본다.
 *  - 예 → 큰 파서 실행(그 뒤 전역 1MB 파서는 `req._body` 로 건너뛴다)
 *  - 아니오 → next() (본문은 읽지 않는다). 이어지는 전역 1MB 파서가 Content-Length > 1MB 면
 *    본문을 읽지 않고 413 을 내고, 그 아래면 라우터 인증이 401/403 을 낸다.
 * ⚠ 판정기의 부작용(보안 잔여 11-27 L4 — 예전 '부작용 없는 조회' 는 틀렸다):
 *   · central 판정(routes/central.js resolveCentralAuth — 인자 하나)은 **사용 시각을 기록하지 않는다**. 예전에는 유효 토큰이면
 *     agentTokens touch → 동기 원자적 쓰기(에이전트당 60초 스로틀)를 본문을 읽기도 전에 했다. 기록은 centralRouter 인증 미들웨어 한 곳이다.
 *     토큰 캐시가 없거나 무효일 때의 동기 파일 읽기(손상이면 보존 rename)는 남는다.
 *   · session 판정(auth.js resolveTokenUser)의 부작용은 sessionState 의 '처음 본 활동 시각' 기록 하나다 — 멱등이고, 곧 이어지는
 *     authMiddleware 가 같은 일을 하며, 판정 결과를 바꾸지 않는다(저장은 묶어서 나중에).
 *
 * ⚠ 이것은 **권한 판정이 아니다** — 인증·인가는 여전히 각 라우터가 한다. 여기서 허용해도 라우터가
 *   거부할 수 있고, 여기서 거부해도(파싱 생략) 라우터가 다시 본다. 두 판정이 어긋나도 안전한 쪽
 *   (파싱 생략)으로 실패한다.
 * ⚠ 마운트 안에서는 `req.path` 가 마운트 기준(`/`)이라 `req.baseUrl + req.path` 로 전체 경로를 본다.
 *
 * @param {import('express').RequestHandler} parser  express.json({limit:big})
 * @param {{ central:(req)=>({ok:boolean, agent?:string}|boolean), session:(req)=>(object|false), sessionAllowed?:(req, user, full)=>boolean }} resolvers
 *   경로 계열별 '이미 인증됐나' 판정 — 불리언이나 신원 객체(central {ok, agent} · session 사용자 객체)를 돌려준다(아래 ident).
 */
/**
 * v2.617: 동시 해석 상한. 2026-09-26 운영 중앙이 기동 약 5분 뒤 한 코어 100%·RSS 5GB 로 멈췄다(GC 헛돎 추정 — 확정 아님).
 * 중앙이 재시작하면 엣지 ~30곳이 인벤토리·게스트 디스크·스파이크·설정 사본 등을 한꺼번에 다시 올리는데, 큰 본문 하나가
 * 버퍼 → 문자열(한글이면 2배) → 객체(JSON 의 3~6배) → 정제 사본으로 여러 겹 산다. 개수·바이트 제한이 없어 순간 힙이
 * 0.7~1.5GB(추정) 늘 수 있었다. 이제 동시에 해석 중인 본문을 **개수(maxConcurrent)와 선언 크기 합(maxBytes)** 으로
 * 묶고, 넘으면 본문을 읽지 않고 503 + Retry-After 로 돌려보낸다(엣지 resilientFetch 는 503 을 재시도한다 — 조용한 소실이
 * 아니다). 들어온 것이 하나도 없으면 한도보다 큰 단일 본문도 받는다(안 받으면 영원히 못 들어온다).
 * 슬롯은 응답이 끝날 때(close) 돌려준다 — 해석된 객체는 핸들러가 끝날 때까지 산다.
 */
/*
 * ⚠⚠ v2.617 보안 점검 SEC-1 로 다시 짰다(같은 릴리스 — 게시 전): 첫 판은 슬롯이 **전역 풀 하나**였고 세션 계열(로그 분석
 *   붙여넣기·svcmon 가져오기)도 같은 풀을 썼다. 세션 판정은 '유효한 세션인가' 뿐이라 viewer 계정이 느린 본문 6개로 슬롯을
 *   다 잡으면(express.json 에는 본문 읽기 시한이 없다) **모든 엣지 push 가 503** 이 됐다(재현). 이제
 *   ① 풀을 계열별로 나눈다 — 엣지(`/api/central/`)와 세션은 서로의 슬롯을 먹지 못한다
 *   ② 요청자(엣지 이름·사용자)당 동시 슬롯 상한 — 한 요청자가 풀을 독점하지 못한다
 *   ③ 본문 읽기 시한(BIG_JSON_READ_DEADLINE_MS, 기본 300초 — 고RTT 법인의 16MB 도 들어오는 값) — 넘으면 소켓을 끊고 슬롯을 돌려준다.
 */
const newPool = () => ({ inflight: 0, bytes: 0, rejected: 0, lastRejectAt: null, peakInflight: 0, peakBytes: 0, lastLogAt: 0, deadlineCut: 0, byWho: new Map() });
const _pools = { central: newPool(), session: newPool() };
export function bigJsonStats(cls) {
  const view = (p) => { const { byWho, ...rest } = p; return { ...rest, requesters: byWho.size }; };
  if (cls) return view(_pools[cls] || newPool());
  // 예전 형태(합계)도 함께 — 진단 화면·테스트 호환
  const c = view(_pools.central), s = view(_pools.session);
  return { inflight: c.inflight + s.inflight, bytes: c.bytes + s.bytes, rejected: c.rejected + s.rejected, central: c, session: s };
}
const num = (v, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : d; };

// v2.621(감사 RECENT-06): 범위 계정도 통과하는 svcmon 큰 본문 경로(canEdit 뿐 — 저장하지 않는 변환).
const SVCMON_HOSTMAP_PARSE = '/api/svcmon/targets/hostmap/parse';
const ONBOARD_UPLOAD = new Set(['/api/tools/bm-usage/onboard/analyze', '/api/tools/bm-usage/onboard/apply']);
/*
 * 108회차 A4(재현 — 실제 express): 7b 서버 등록 업로드는 **한 번도 큰 파서를 타지 못했다**. index.js 가 두 경로에 이 게이트를 달았지만
 *   ① classify 가 /api/central · /api/svcmon · /api/admin/log-analysis 만 세션 · 엣지 계열로 알아 이 경로는 next() 로 넘겼고
 *   ② `app.use(경로, 게이트)` 로 달리면 full(baseUrl + path)이 끝 '/' 로 끝나 ONBOARD_UPLOAD.has(full) 도 빗나갔다
 *   → 전역 1MB 파서가 413(2MB 본문 실측 — 머리말 '파일 4MB → base64 약 5.4MB' 는 닿을 수 없었다). 끝 '/' 하나를 떼고 본다.
 */
/** v3.92 비밀번호 원장 사본 복원 시험 — 같은 함정(app.use 로 달리면 full 이 '/' 로 끝난다)이라 끝 '/' 하나를 떼고 본다. 분류(classify) · 허용(sessionBigBodyAllowed)이 함께 쓴다. */
const PW_OFFSITE_TEST = '/api/admin/pwrotate/ledger/offsite-test';
const isPwOffsiteTest = (full) => { const f = String(full || ''); return (f.endsWith('/') ? f.slice(0, -1) : f) === PW_OFFSITE_TEST; };
/**
 * v3.124 키볼트 계정 가져오기(파일 4MB → base64 약 5.4MB) — index.js 에 등록만 되고 여기 없어 750KB 를 넘는 파일이 413 이었다(재현 — 108회차 A4 와 같은 결함). 등록과 이 표의 대조는 시험이 한다(bigJsonRoutes3124).
 *   1MB 이하는 이 게이트를 **지나지 않는다**(전역 파서로 충분하다): 세션 풀은 사용자당 동시 1건이라, 미리보기의 체크 상자를 빨리 바꾸면 뒤의 요청이 503 이 된다.
 */
/** 전역 파서(index.js express.json 1mb)의 상한. */
const SMALL_BODY = 1_048_576;
const KEYVAULT_IMPORT = new Set(['/api/settings/key-vault/import/preview', '/api/settings/key-vault/import/apply']);
const isKeyVaultImport = (full) => { const f = String(full || ''); return KEYVAULT_IMPORT.has(f.endsWith('/') ? f.slice(0, -1) : f); };
const isOnboardUpload = (full) => { const f = String(full || ''); return ONBOARD_UPLOAD.has(f.endsWith('/') ? f.slice(0, -1) : f); };

/**
 * v2.620(RECENT2620-03·SEC2620-06): 세션 계열 큰 본문은 **그 라우트를 통과할 수 있는 사용자만** 슬롯을 잡는다.
 *   예전에는 '유효한 세션인가' 만 봐서 viewer 계정 2개가 느린 본문으로 세션 풀(동시 2)을 최대 300초 붙잡아 관리자의 로그 분석
 *   붙여넣기·svcmon 가져오기가 503 이었다(재현 gate2.mjs). 권한 판정의 **사본**이 아니라 '파싱 허가' 의 사전 거름이다 —
 *   여기서 통과해도 라우트가 다시 본다(안전한 쪽으로 실패). 거른 요청은 파싱하지 않고 next() → 전역 1MB 파서가 413 을 내거나
 *   라우트가 403 을 낸다.
 *   · `/api/admin/log-analysis/` — routes/admin/logAnalysis.js: adminOnly + fullScopeOnly
 *   · `/api/svcmon/`            — index.js 마운트 requirePerm('svcmon') + routes/svcmon canEdit(admin·operator) + (import) fullScopeOnly
 *   라우트 게이트를 바꾸면 이 표도 함께 고칠 것(audit2620d 가 소스를 대조한다).
 *   v2.621(감사 RECENT-06): '(import) fullScopeOnly' 를 **svcmon 전 경로**에 적용하고 있었다. hostmap/parse 는 canEdit 뿐인
 *   (저장하지 않는 변환 — routes/svcmon/shared.js) 라우트라 범위 operator·admin 의 750KB 넘는 xlsx 가 1MB 파서에서 413 이었다.
 *   범위 판정은 import 에만 한다(그 밖의 모르는 svcmon 경로는 예전처럼 범위 계정이면 파싱하지 않는다 — 안전한 쪽).
 *   v2.744(감사 후속 FB-4): **데모 계정(mock 모드 내장 데모 — 요청 문맥 role 'admin' + demoGuest)은 403 을 받을 경로에서 슬롯을 잡지 않는다.**
 *   로그 분석 붙여넣기는 auth/demoGuest.js READ_DENY('/api/admin/log-analysis'), svcmon 가져오기(import)는 SAFE_ACTIONS·읽기성 POST
 *   (auditSkipped) 밖이라 authMiddleware 의 denyDemoGuest 가 403 이다. 그런데 이 게이트는 그 미들웨어보다 **먼저**(본문 파서 단계) 돌아
 *   role 'admin' 만 보고 통과시켰다 — 데모 계정이 세션 풀 슬롯(동시 2 · 요청자당 1)을 붙잡고 최대 16MB 를 해석한 뒤에야 403 이었다.
 *   hostmap/parse 는 읽기성 POST(audit.js AUDIT_SKIP)라 데모 계정에도 열려 있으므로 예전처럼 통과한다.
 *   이 모듈은 util/ 이라 auth/demoGuest.js 를 import 하지 않는다(arch2579 ②) — 같은 표지(user.demoGuest)만 본다. 판정이 갈라지지 않게
 *   audit2744l FB-4 가 세 경로 각각을 demoGuestDenial 과 대조한다(데모 계정의 허용 범위를 바꾸면 그 테스트가 먼저 깨진다).
 * @param {object} user   resolveTokenUser 결과({role, scope, mustEnrollOtp, demoGuest})
 * @param {string} full   전체 경로
 * @param {{permsOf?:(role)=>Set<string>, scoped?:(user)=>boolean}} deps
 */
export function sessionBigBodyAllowed(user, full, deps = {}) {
  if (!user || typeof user !== 'object') return false;
  if (user.mustEnrollOtp) return false; // requireEnrolled 가 403 을 낸다
  const demo = !!user.demoGuest;         // v2.744(감사 후속 FB-4): 데모 계정 — 403 을 받을 경로는 슬롯을 잡지 않는다(위 머리말)
  const role = String(user.role || '');
  const scoped = () => { try { return !!deps.scoped?.(user); } catch { return true; } }; // 판정 실패는 '범위 계정' 으로(파싱 안 함)
  const f = String(full || '');
  // 7b 서버 등록 업로드(ONBOARD_UPLOAD) — 관리자 · 데모 계정 제외 · 범위 계정 포함(행 단위로 자기 법인만 적용된다). 로그 분석 붙여넣기와 한 판정.
  const onboard = isOnboardUpload(f);
  // v3.92 비밀번호 원장 사본 복원 시험 — 8,000대 규모 봉인 사본은 1MB 를 넘는다. 라우트 게이트(admin · 전체 범위 · 설정 소유자)보다 넓지 않게: 관리자 · 데모 제외 · 범위 계정 제외(아래 한 판정).
  const pwOffsite = isPwOffsiteTest(f);
  // v3.124 키볼트 가져오기 — 라우트(설정 소유자 · 전체 범위)보다 넓지 않게 같은 판정.
  if (onboard || pwOffsite || isKeyVaultImport(f) || f.startsWith('/api/admin/log-analysis/')) return role === 'admin' && !demo && (onboard || !scoped());
  if (f.startsWith('/api/svcmon/')) {
    if (role !== 'admin' && role !== 'operator') return false;
    if (role !== 'admin') { let set = null; try { set = deps.permsOf?.(role); } catch { set = null; } if (!set || !set.has?.('svcmon')) return false; }
    if (f === SVCMON_HOSTMAP_PARSE || f.startsWith(`${SVCMON_HOSTMAP_PARSE}/`)) return true; // v2.621 RECENT-06: canEdit 뿐(범위 무관) · 데모 계정에도 열린 읽기성 POST
    if (demo) return false; // v2.744(감사 후속 FB-4): svcmon 가져오기 등 상태 변경 POST 는 데모 계정에 403
    return !scoped();
  }
  return false; // 모르는 세션 경로는 파싱하지 않는다(안전한 쪽)
}

export function bigJsonGate(parser, resolvers, opts = {}) {
  const { central, session } = resolvers || {};
  const limits = {
    central: {
      maxConcurrent: num(opts.maxConcurrent ?? process.env.BIG_JSON_MAX_CONCURRENT, 6),
      maxBytes: Math.max(1_048_576, num(opts.maxBytes ?? process.env.BIG_JSON_MAX_BYTES, 96 * 1_048_576)),
      perWho: num(opts.perWho ?? process.env.BIG_JSON_PER_AGENT, 2),
    },
    session: {
      maxConcurrent: num(opts.sessionMaxConcurrent ?? process.env.BIG_JSON_SESSION_MAX_CONCURRENT, 2),
      maxBytes: Math.max(1_048_576, num(opts.sessionMaxBytes, 32 * 1_048_576)),
      perWho: 1,
    },
  };
  const readDeadlineMs = Math.min(1_800_000, num(opts.readDeadlineMs ?? process.env.BIG_JSON_READ_DEADLINE_MS, 300_000));
  // v2.620(RECENT2620-03): 세션 계열은 사람이 브라우저로 올리는 본문(로그 붙여넣기 8MB·svcmon 가져오기)이라 5분이 필요 없다 —
  //   짧게 두어 느린 본문이 슬롯을 붙잡는 창을 줄인다(엣지 계열 시한보다 길어지지는 않는다).
  const sessionReadDeadlineMs = Math.min(readDeadlineMs, num(opts.sessionReadDeadlineMs ?? process.env.BIG_JSON_SESSION_READ_DEADLINE_MS, 120_000));
  const deadlineOf = (cls) => (cls === 'session' ? sessionReadDeadlineMs : readDeadlineMs);
  const onReject = typeof opts.onReject === 'function' ? opts.onReject : null;
  const retryAfterSec = Math.max(1, Math.floor(Number(opts.retryAfterSec) || 5));
  // 판정 함수는 불리언이나 신원 객체({ok, agent} · 사용자 {username})를 돌려준다 — 신원이 있으면 요청자별 상한에 쓴다.
  const ident = (r) => {
    if (!r) return null;
    if (r === true) return '';
    if (typeof r === 'object') { if (r.ok === false) return null; return String(r.agent || r.username || r.name || ''); }
    return null;
  };
  const classify = (req) => {
    const full = String((req.baseUrl || '') + (req.path || ''));
    try {
      if (full.startsWith('/api/central/')) { const w = ident(central && central(req)); return w == null ? null : { cls: 'central', who: w }; }
      // v2.590: 로그 분석 붙여넣기(adminOnly, 라우트가 8MB 를 재검사)도 세션 계열이다.
      if (full.startsWith('/api/svcmon/') || full.startsWith('/api/admin/log-analysis/') || isOnboardUpload(full) || isPwOffsiteTest(full) || isKeyVaultImport(full)) {   // 108회차 A4: 서버 등록 업로드도 세션 계열
        if (isKeyVaultImport(full)) { const len = Number(req.get?.('content-length')); if (len > 0 && len <= SMALL_BODY) return null; }   // 작은 본문은 전역 1MB 파서로(위 KEYVAULT_IMPORT)
        const u = session && session(req);
        const w = ident(u); if (w == null) return null;
        // v2.620(RECENT2620-03): 라우트를 통과하지 못할 사용자는 슬롯을 잡지 않는다(판정기가 주어졌을 때만 — 없으면 예전 동작).
        if (typeof resolvers?.sessionAllowed === 'function' && !resolvers.sessionAllowed(req, u, full)) return null;
        return { cls: 'session', who: w };
      }
    } catch { /* 판정 오류는 '미인증' 으로 — 파싱하지 않는다 */ }
    return null;
  };
  const admit = (req, res, next, { cls, who }) => {
    if (!res || typeof res.once !== 'function') return parser(req, res, next); // 응답 객체가 없는 호출(단위 테스트 더블)
    const pool = _pools[cls]; const lim = limits[cls];
    // v2.620(RECENT2620-02): 이름 없는 엣지 요청을 `ip:` 한 칸으로 묶지 않는다 — NAT·HAProxy 중계 뒤의 엣지 여럿이 한 출발 IP 로
    //   오면 전 엣지가 perWho(2) 한 칸을 나눠 풀 상한과 무관하게 동시 2건만 들어왔다(재현 gate.mjs: 200,200,503,503,503).
    //   엣지 push 는 이제 X-Agent-Name 을 싣는다. 그래도 이름이 없으면(구버전 엣지) X-Agent-Hostname 을 쓰고, 그것도 없으면
    //   요청자별 상한을 적용하지 않는다(풀 상한만 — 공유 토큰은 이름을 검증할 수 없어 요청자 상한이 보안 경계가 아니다).
    //   세션 계열은 사용자명이 항상 있으므로 예전처럼 IP 로 떨어진다.
    let whoKey = who || '';
    if (!whoKey && cls === 'central') {
      const h = String(req.get?.('X-Agent-Hostname') || '').trim();
      whoKey = h ? `host:${h.slice(0, 64)}` : '';
    } else if (!whoKey) whoKey = `ip:${req.ip || req.socket?.remoteAddress || '?'}`;
    const len = Math.max(0, Number(req.get?.('content-length')) || 0);
    const mine = whoKey ? (pool.byWho.get(whoKey) || 0) : 0;
    const busy = (whoKey && mine >= lim.perWho)
      || (pool.inflight > 0 && (pool.inflight >= lim.maxConcurrent || pool.bytes + len > lim.maxBytes));
    if (busy) {
      pool.rejected += 1; pool.lastRejectAt = Date.now();
      if (Date.now() - pool.lastLogAt >= 60_000) {
        pool.lastLogAt = Date.now();
        try { console.warn(`[bigjson] 큰 본문 동시 해석 상한(${cls}) — 진행 중 ${pool.inflight}건·${Math.round(pool.bytes / 1_048_576)}MB · 요청자 진행 ${mine}건 · 이 요청 ${Math.round(len / 1_048_576)}MB 을 503 으로 돌려보냈습니다(엣지가 재시도합니다. 누적 ${pool.rejected}건)`); } catch { /* */ }
      }
      // v2.620(RECENT2620-04): 이 503 은 라우터·전역 오류 처리기 앞에서 끝나 거부 기록(ingestReject)에 엣지별로 남지 않았다 —
      //   데이터 흐름 지도·인벤토리 점검이 '보냈는데 막혔다' 대신 '기록 없음' 으로 보였다. 기록 실패가 응답을 막지 않는다.
      if (onReject) { try { onReject(req, { cls, who: who || '', status: 503, len, reason: `중앙이 큰 본문 동시 해석 상한(${cls})에 걸려 ${retryAfterSec}초 뒤 재시도를 요청했습니다(진행 중 ${pool.inflight}건 · 요청자 진행 ${mine}건)` }); } catch { /* 진단은 best-effort */ } }
      res.set('Retry-After', String(retryAfterSec));
      res.status(503).json({ ok: false, error: 'busy', reason: 'central-parse-busy', retryAfterSec });
      return;
    }
    pool.inflight += 1; pool.bytes += len; if (whoKey) pool.byWho.set(whoKey, mine + 1);
    pool.peakInflight = Math.max(pool.peakInflight, pool.inflight);
    pool.peakBytes = Math.max(pool.peakBytes, pool.bytes);
    let released = false;
    let timer = null;
    const release = () => {
      if (released) return; released = true;
      if (timer) clearTimeout(timer);
      pool.inflight -= 1; pool.bytes -= len;
      if (whoKey) {
        const n = (pool.byWho.get(whoKey) || 1) - 1;
        if (n > 0) pool.byWho.set(whoKey, n); else pool.byWho.delete(whoKey);
      }
    };
    res.once('close', release);
    res.once('finish', release);
    // 본문 읽기 시한 — 본문이 끝나면(complete) 해제, 시한 안에 안 끝나면 끊는다(느린 본문으로 슬롯을 붙잡지 못하게).
    timer = setTimeout(() => {
      if (req.complete) return;
      pool.deadlineCut += 1;
      try { console.warn(`[bigjson] 본문을 ${Math.round(deadlineOf(cls) / 1000)}초 안에 다 받지 못해 연결을 끊었습니다(${cls} · ${whoKey || '(이름 없음)'})`); } catch { /* */ }
      release();
      try { req.destroy?.(); } catch { /* */ }
    }, deadlineOf(cls));
    timer.unref?.();
    if (typeof req.once === 'function') req.once('end', () => { if (timer) { clearTimeout(timer); timer = null; } });
    parser(req, res, next);
  };
  const gate = (req, res, next) => {
    const c = classify(req);
    return c ? admit(req, res, next, c) : next();
  };
  gate._bigJsonGate = true; // 테스트·진단용 표식
  return gate;
}
