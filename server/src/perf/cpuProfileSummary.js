/**
 * perf/cpuProfileSummary.js — V8 CPU 프로파일(`Profiler.stop` 결과) → 사람이 읽는 요약(순수 함수, 설계 `docs/design/cpu-stability` R1).
 *
 * 워커 스레드(`cpuProfileWorker.js`)가 부른다 — 수 MB 프로파일을 **메인에서 해석하지 않는다.** 테스트도 이 함수를 직접 부른다.
 *
 * 요약 세 가지(무엇이 CPU 를 썼나를 서로 다른 높이에서):
 *  · functions — 함수별 **자기 시간**(그 함수 안에서 직접 쓴 시간). 가장 뜨거운 지점.
 *  · modules   — 자기 시간을 **파일 단위**로 합친 것(`server/src/<폴더>/<파일>` · `npm:<패키지>` · `node:<내부>` · 특수 노드).
 *  · owners    — 각 표본의 호출 스택에서 **가장 바깥의 `server/src` 프레임**(그 일을 시작한 폴러 · 라우트 · 모듈)별 합 —
 *                "어느 기능이 이 CPU 를 쓰게 했나". 안쪽(가장 가까운) `server/src` 프레임도 함께 적는다(leaf).
 *                ⚠ 요청은 **마지막 라우터 프레임 뒤의** 첫 포탈 프레임이다(2026-12-16 운영 프로파일 — 모든 /api 요청 맨 앞의 검사 `security/sealedInput.js` 가
 *                '시작한 기능' 28.7% 로 나왔다: 미들웨어는 `next()` 로 다음 처리를 **자기 스택 안에서** 부르므로 가장 바깥 포탈 프레임이 늘 맨 앞 미들웨어다).
 *                그 미들웨어가 스스로 쓴 시간은 그대로 그 이름으로 잡힌다(그 뒤에 라우터 프레임이 없으니까).
 *  · callers   — 각 표본에서 **가장 안쪽의 `server/src` 함수**(이름 · 줄)별 합 — 그 아래 Node 내부 · 라이브러리 시간을 포함한다.
 *                SQL(node:sqlite 의 all · run · exec) · 압축(zlib) · JSON 해석은 자기 시간이 Node 내부에 잡혀 functions 에서는 'all' 로만 보인다 —
 *                어느 포탈 함수가 그것을 불렀는지는 이 표가 말한다(같은 날 프로파일: `focusmon/db.js` 78% 인데 어느 질의인지 알 수 없었다).
 * 특수 노드: `(idle)` 은 유휴(바쁨에서 뺀다) · `(garbage collector)` 는 GC · `(program)` 은 V8 이 JS 밖에서 쓴 시간(파싱 · 컴파일 등).
 *
 * 경로는 설치 경로를 지우고 `server/src/` 아래 상대 경로만 남긴다(관리자 화면이지만 절대 경로를 실을 이유가 없다).
 */

const TOP_N = 25;

/** 스크립트 URL → 짧은 모듈 이름. */
export function moduleOf(url, fnName = '') {
  const u = String(url || '');
  if (!u) {
    if (fnName === '(garbage collector)') return '(GC)';
    if (fnName === '(program)') return '(program)';
    if (fnName === '(idle)') return '(idle)';
    if (fnName === '(root)') return '(root)';
    return '(native)';
  }
  const src = u.indexOf('/server/src/');
  if (src >= 0) return `server/src/${u.slice(src + '/server/src/'.length)}`;
  const nm = u.lastIndexOf('/node_modules/');
  if (nm >= 0) {
    const parts = u.slice(nm + '/node_modules/'.length).split('/');
    return `npm:${parts[0].startsWith('@') ? `${parts[0]}/${parts[1] || ''}` : parts[0]}`;
  }
  if (u.startsWith('node:')) return u.split('/').slice(0, 2).join('/');
  if (/^(file:\/\/)?\/.*\/web\//.test(u)) return 'web';
  return u.replace(/^file:\/\//, '').split('/').slice(-2).join('/');
}

/** 요청을 다음 처리로 넘기는 틀의 프레임인가 — express 4 의 lib/router/(index · layer · route) · express 5 의 router 패키지. 응답 도우미(res.json 등)는 아니다. */
export function isRouterFrame(url) {
  const u = String(url || '');
  return u.includes('/node_modules/express/lib/router/') || u.includes('/node_modules/router/');
}

/**
 * 남의 일을 대신 불러 주기만 하는 포탈 모듈 — '시작한 기능' 으로 치지 않는다(그 안쪽에 다른 포탈 프레임이 있으면 그것이 시작한 기능이다).
 *   · `util/asyncRoute.js` — 라우터 단위로 모든 핸들러를 감싼다. 이것을 그대로 두면 요청의 첫 await 앞(동기 구간)이 전부 이 한 줄로 뭉쳐 '어느 라우트인가' 를 다시 잃는다
 *     (v3.93.1 Chromium 실측: 목 서버 채취에서 `util/asyncRoute.js` 44ms 가 라우트 파일과 따로 한 줄).
 *   · `util/timeSlice.js` — 조각 내 실행(`runSlicedTxn` 등)이 부른 쪽의 콜백을 돌린다(같은 채취: 4,226ms 가 이 줄 · 가장 안쪽 `metrics/db.js`).
 * 안쪽에 다른 포탈 프레임이 없으면(이 모듈 자신의 시간 · await 뒤에 이어진 구간) 그대로 이 모듈 이름으로 남는다 — 지어내지 않는다.
 */
export const PASS_THROUGH_MODULES = new Set(['server/src/util/asyncRoute.js', 'server/src/util/timeSlice.js']);

/** 모듈 이름 → '소유' 단위(폴더 — 폴러 · 라우트 묶음). server/src 밖이면 null. */
export function ownerOf(mod) {
  const m = String(mod || '');
  if (!m.startsWith('server/src/')) return null;
  const parts = m.slice('server/src/'.length).split('/');
  // 라우트는 파일까지(반증 ②-1 — 두 단계로 자르면 routes/api 의 132개 파일이 한 줄로 뭉쳐 '어느 화면의 요청인가' 를 말하지 못했다). 그 밖은 폴더/파일 두 단계.
  if (parts[0] === 'routes') return m;
  return parts.length > 1 ? `server/src/${parts[0]}/${parts[1]}` : `server/src/${parts[0]}`;
}

const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const top = (map, n, whole) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
  .map(([name, us]) => ({ name, ms: Math.round(us / 1000), pct: pct(us, whole) }));

/**
 * @param profile  V8 Profiler.Profile({ nodes, startTime, endTime, samples, timeDeltas })
 * @returns 요약 — pct 는 **바쁜 시간 대비**(유휴 제외), busyPct 는 **벽시계 대비**(메인 스레드가 바빴던 몫).
 */
export function summarizeProfile(profile, { topN = TOP_N } = {}) {
  const nodes = Array.isArray(profile?.nodes) ? profile.nodes : [];
  const samples = Array.isArray(profile?.samples) ? profile.samples : [];
  const deltas = Array.isArray(profile?.timeDeltas) ? profile.timeDeltas : [];
  const byId = new Map();
  for (const n of nodes) if (n && n.id != null) byId.set(n.id, n);
  const parent = new Map();
  for (const n of nodes) for (const c of n?.children || []) parent.set(c, n.id);

  // 노드 → { fnKey, mod, owner, leafOwner, special } (노드마다 한 번만 계산)
  const memo = new Map();
  const infoOf = (id) => {
    const hit = memo.get(id);
    if (hit) return hit;
    const n = byId.get(id);
    const cf = n?.callFrame || {};
    const fn = cf.functionName || '(익명)';
    const mod = moduleOf(cf.url, cf.functionName);
    // 잎 → 뿌리로 올라간다. outer = 가장 바깥 포탈 프레임 — 단 라우터 프레임(요청을 다음 처리로 넘기는 express 의 router · layer · route)을 만나면
    //   그 바깥의 포탈 프레임(앞선 미들웨어)은 '시작한 기능' 이 아니므로 거기서 멈춘다(머리말 ⚠). 라우터 프레임 안쪽에 포탈 프레임이 없으면 틀 자체의 시간이다.
    let outer = null; let outerAny = null; let inner = null; let innerFn = null; let viaRouter = false;
    for (let cur = id, guard = 0; cur != null && guard < 4096; cur = parent.get(cur), guard++) {
      const c = byId.get(cur)?.callFrame;
      if (c && isRouterFrame(c.url)) { viaRouter = true; break; }
      const m = c ? moduleOf(c.url, c.functionName) : '';
      if (m.startsWith('server/src/')) {
        if (!inner) { inner = m; const ln = Number(c.lineNumber); innerFn = `${c.functionName || '(익명)'} · ${m}${Number.isFinite(ln) && ln >= 0 ? `:${ln + 1}` : ''}`; }
        outerAny = m;
        if (!PASS_THROUGH_MODULES.has(m)) outer = m;   // 대신 불러 주는 모듈은 건너뛴다(위 ⚠)
      }
    }
    if (!outer) outer = outerAny;
    const line = Number(cf.lineNumber);
    const info = {
      special: fn === '(idle)' ? 'idle' : fn === '(garbage collector)' ? 'gc' : fn === '(program)' ? 'program' : null,
      fnKey: `${fn} · ${mod}${Number.isFinite(line) && line >= 0 && cf.url ? `:${line + 1}` : ''}`,
      mod,
      owner: outer ? ownerOf(outer) : viaRouter ? '(요청 처리 틀 · express)' : `(${mod.startsWith('npm:') || mod.startsWith('node:') ? mod : 'server/src 밖'})`,
      leaf: inner,
      caller: innerFn,
    };
    memo.set(id, info);
    return info;
  };

  let total = 0; let idle = 0; let gc = 0; let program = 0;
  const fnMap = new Map(); const modMap = new Map(); const ownMap = new Map(); const ownLeaf = new Map(); const callMap = new Map();
  for (let i = 0; i < samples.length; i++) {
    const d = Number(deltas[i]) || 0;
    if (d <= 0) continue;
    total += d;
    const info = infoOf(samples[i]);
    if (info.special === 'idle') { idle += d; continue; }
    if (info.special === 'gc') gc += d;
    if (info.special === 'program') program += d;
    fnMap.set(info.fnKey, (fnMap.get(info.fnKey) || 0) + d);
    modMap.set(info.mod, (modMap.get(info.mod) || 0) + d);
    ownMap.set(info.owner, (ownMap.get(info.owner) || 0) + d);
    if (info.caller) callMap.set(info.caller, (callMap.get(info.caller) || 0) + d);
    if (info.leaf) {
      let m = ownLeaf.get(info.owner);
      if (!m) { m = new Map(); ownLeaf.set(info.owner, m); }
      m.set(info.leaf, (m.get(info.leaf) || 0) + d);
    }
  }
  const wallUs = Number(profile?.endTime) - Number(profile?.startTime);
  const wall = Number.isFinite(wallUs) && wallUs > 0 ? wallUs : total;
  const busy = Math.max(0, total - idle);
  const owners = top(ownMap, topN, busy).map((o) => {
    const leafs = ownLeaf.get(o.name);
    const lt = leafs ? [...leafs.entries()].sort((a, b) => b[1] - a[1])[0] : null;
    return { ...o, leaf: lt ? lt[0] : null };
  });
  return {
    wallMs: Math.round(wall / 1000),
    sampledMs: Math.round(total / 1000),
    samples: samples.length,
    busyMs: Math.round(busy / 1000),
    busyPct: pct(busy, wall),
    gcPct: pct(gc, busy),
    programPct: pct(program, busy),
    functions: top(fnMap, topN, busy),
    modules: top(modMap, topN, busy),
    owners,
    callers: top(callMap, topN, busy),
  };
}
