/**
 * OS 보안 점검 — 디버깅 13회차 S 묶음(보안 서비스 · 판정 · 라우트). 반증 보고 dbg13 S.md 의 S13-1 · S13-2 · 관찰 1.
 *
 *  S13-1 뺀 대상 목록(state=excluded)도 생성기 코어의 쪽 · 양보 — 뺀 대상 id 를 쪽(PAGE_ROWS)마다 요약 칸으로 읽고 yield
 *        (예전: 상한 5,000 을 yield 없이 한 덩어리 · 항목 JSON 까지 — 약 90ms).
 *  S13-2 살아남은 변이 다섯:
 *        N13 · N14 범위 밖 행(rowid 쪽) · 설정으로 범위 밖인 vCenter 행(대상 id 쪽)의 쪽 넘김 — 3만 규모를 **SQL 로 따로 센 수**와 대조
 *                  (동기 판 · 양보 판은 같은 코어라 둘이 함께 틀린다 — 서로의 대조로는 잡지 못했다).
 *        N1 · N17 닫을 때 · 시작이 실패할 때 연결이 **다** 닫힌다 — 마지막 연결이 닫혀야 SQLite 가 -wal · -shm 을 지운다(파일로 본다 — 처리기 안의 연결을 꺼내지 않고).
 *        N19 읽기 연결도 공용 열기 규칙(util/sqliteOpen.js openSqlite — busy_timeout · WAL · synchronous)을 쓴다.
 *  스윕  생성기 코어를 쓰는 조회 전부 — planOf 의 생성기 보기 × 대상 목록의 state 갈래 전부(목록은 **소스에서 읽어** 빠짐을 막는다)가 같은 대조를 받는다:
 *        동기 판 = 양보 판 · 양보 판의 한 조각이 읽는 행은 쪽 하나(PAGE_ROWS × 4) 이하. 보안 모듈 가운데 양보 판을 쓰는 파일도 소스로 고정.
 *  관찰 1 설정 문맥 기억 — 원문이 같으면 다시 해석하지 않는다(health · 조회 · 같은 얼린 객체) · 원문이 바뀌면(설정 연산 · 손으로 고친 DB) 바로 새 값 ·
 *        설정 연산(get · set)은 기억과 나누지 않는다(부르는 쪽이 고쳐도 기억에 닿지 않음).
 *  C11   '정지 대상도 시도' 표지(메인 결정) — 서비스가 begin 의 retryStopped(정확히 true)를 회차 표에 적고 회차 목록 · 현황 · health 의 lastRun 에 싣는다
 *        (포탈이 다시 시작해 실행기의 메모리 last 가 사라져도 남는다) · 옛 DB 칸 이주 · 라우트 허용 목록은 모든 판본에.
 * 기준 시각은 실제 시각을 정시 경계로 떨어뜨려 고정한다(docs/rules/common.md).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(SERVER, 'src');
const HND = await import('../src/ossec/service/handlers.js');
const SVC = await import('../src/ossec/service/main.js');
const RPC = await import('../src/ossec/rpc.js');
const { openOssecDb, openOssecReadDb } = await import('../src/ossec/service/db.js');
const { _turnStats } = await import('../src/util/timeSlice.js');

const HOUR = 3_600_000;
const DAY = 86_400_000;
const MIN = 60_000;
const T0 = Math.floor(Date.now() / HOUR) * HOUR - 30 * DAY + 30 * MIN;   // 정시 경계에서 30분 떨어뜨린 고정 시각
const NONCE = 'a1b2c3d4e5f60718';
const QUIET = { log() {}, warn() {}, error() {} };
const tmps = [];
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg13s-')); tmps.push(d); return d; };
let bigP = null;   // 3만 자료(아래 bigData) — 끝나면 연결을 닫은 뒤 폴더를 지운다
test.after(async () => {
  if (bigP) { try { (await bigP).close(); } catch { /* 자료를 못 만든 시험 — 그 시험이 이미 실패로 알렸다 */ } }
  for (const d of tmps) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});

const HSRC = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'handlers.js'), 'utf8'));
/** 한 조각이 읽어도 되는 행 — 원천 문장 가운데 가장 큰 쪽(범위 밖 id 쪽 PAGE_ROWS × 4). 소스가 그 값임을 아래 스윕이 본다. */
const PAGE_ROWS = 500;
const SLICE_ROWS_MAX = PAGE_ROWS * 4;

async function idle(h) { for (let i = 0; i < 50000 && h.health().lifecycleRejudge.state === 'running'; i++) await new Promise((r) => setImmediate(r)); }
/** 수명 다시 판정 기준 시각을 지금으로(처리기를 따로 만들어 견줄 때 lifecycleBasisAt 만 달라지지 않게 — ossecDbg12S 와 같은 까닭). */
async function alignLife(h) { h.maybeDailyRejudge(); await idle(h); }

/**
 * 읽기 연결 감싸기 — 양보 판의 **조각마다** 원천 문장이 일한 양(all 은 돌려준 행 수 · get 은 부른 수 — 없는 id 도 일이다)을 센다.
 * 조각의 경계는 공용 차례 줄이 깨운 수(_turnStats().wakes)다 — 조각 시간을 아주 작게(sliceMs) 주면 yield 마다 한 번 깨어난다.
 */
function sliceMeter(rdb) {
  const box = { slices: new Map(), on: false };
  const note = (n) => { if (!box.on) return; const w = _turnStats().wakes; box.slices.set(w, (box.slices.get(w) || 0) + n); };
  const wrapStmt = (s) => new Proxy(s, { get(t, k) {
    if (k === 'all') return (...a) => { const r = t.all(...a); note(r.length); return r; };
    if (k === 'get') return (...a) => { const r = t.get(...a); note(1); return r; };
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const db = new Proxy(rdb, { get(t, k) {
    if (k === 'prepare') return (sql) => wrapStmt(t.prepare(sql));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  return {
    db,
    async measure(fn) {
      box.slices.clear(); box.on = true;
      try { const v = await fn(); return { v, max: Math.max(0, ...box.slices.values()), slices: [...box.slices.values()].filter((n) => n > 0).length }; } finally { box.on = false; }
    },
  };
}

/* ═════════ 3만 자료(한 번 만들어 이 파일의 큰 시험들이 함께 쓴다) ═════════ */
const N = 30_000;
const VCS = ['vc0', 'vc1', 'vc2', 'vc3', 'vc4'];
const NAMES = ['web', '디비', 'app', 'Zeta', 'alpha', '가나', 'b'];
const T = (i) => ({ id: `vm|${VCS[i % VCS.length]}|u-${String(i).padStart(6, '0')}`, vcenterId: VCS[i % VCS.length], name: `${NAMES[i % NAMES.length]}-${i % 41}`, os: i % 7 === 0 ? 'windows' : 'linux', kind: 'vm' });
const linuxOut = (i) => ({ stdout: [`OSSEC1 H nonce=${NONCE} pid=1 os=linux uid=${i % 31 === 0 ? 1000 : 0} v=1`, `OSSEC1 V L-AC-01 count ${i % 4 === 0 ? 1 : 0}`, 'OSSEC1 V L-AC-01 names ', 'OSSEC1 V L-AC-04 names root',
  `OSSEC1 V L-SSH-01 permitrootlogin ${i % 3 ? 'no' : 'yes'}`, `OSSEC1 V L-SSH-02 permitemptypasswords ${i % 5 ? 'no' : 'yes'}`, `OSSEC1 V L-FS-02 stat root ${i % 2 ? 'root' : 'shadow'} ${['600', '640', '644'][i % 3]}`,
  'OSSEC1 V L-SV-01 tool ss', 'OSSEC1 V L-SV-01 listen 3', 'OSSEC1 V L-SV-01 bad -', ...(i % 11 ? ['OSSEC1 END'] : []), ''].join('\n'), stderr: '' });
const winOut = (i) => ({ stdout: [`OSSEC1 H nonce=${NONCE} pid=1 os=windows admin=1 v=1`, `OSSEC1 V W-AC-01 v ${i % 2}`, 'OSSEC1 END', ''].join('\n'), stderr: '' });

/**
 * 3만 대상 · vCenter 다섯(각 6,000):
 *  · DB 범위 밖(gone_at — rowid 쪽): vc0 의 90% · vc1 의 절반 · vc2 전부(등록부에서 지움) — 약 14,400행(현황 쪽 2,000 · 목록 쪽 500 을 여러 번 넘는다)
 *  · 설정으로 범위 밖(대상 id 쪽): vc3 끔(6,000행) · vc4 고른 대상만(고른 것 1/3) — 한 vCenter 가 쪽 500 을 여러 번 넘는다
 *  · 뺀 대상 5,000(상한 LIMITS.exclusions — DB 범위 밖 · 끈 vCenter · 고르지 않음 · 범위 안 · DB 에 없는 id 섞음) · 예외 몇백
 *  · 결과: 판정 · 못 읽음 · 겹침 · 관리자 아님 섞음 + 앞 2,000 대상은 두 번째 회차에 못 읽음(지난 판정이 든 못 읽은 행 — 현황이 항목 JSON 을 더 읽는다)
 */
function bigData() {
  bigP ??= (async () => {
    const d = mkTmp();
    const file = path.join(d, 'ossec.db');
    const db = await openOssecDb(file);
    const rdb = await openOssecReadDb(file);
    const meter = sliceMeter(rdb);
    const clock = { t: T0 };
    const h = HND.createHandlers({ db, readDb: meter.db, now: () => clock.t, startedAt: T0, sliceMs: 0.001 });
    await idle(h);
    const all = Array.from({ length: N }, (_, i) => T(i));
    h.run({ phase: 'begin', id: 'r1', trigger: 'manual', actor: 'a', planned: N });
    for (const [i, t] of all.entries()) {
      clock.t += 1;
      const k = i % 20;
      if (k < 4) h.ingest({ runId: 'r1', target: t, nonce: NONCE, output: t.os === 'linux' ? linuxOut(i) : winOut(i) });
      else if (k === 4) h.ingest({ runId: 'r1', target: t, nonce: NONCE, output: { stdout: `OSSEC1 H nonce=${NONCE} pid=1 os=${t.os} busy=1 v=1\n`, stderr: '' } });
      else h.ingest({ runId: 'r1', target: t, failure: { code: k % 2 ? 'tools' : 'timeout' } });
      if (i % 2000 === 0) await new Promise((r) => setImmediate(r));
    }
    h.run({ phase: 'end', id: 'r1', done: N, note: '' });
    clock.t += 7 * DAY;
    h.run({ phase: 'begin', id: 'r2', trigger: 'manual', actor: 'a', planned: 2000 });
    for (let i = 0; i < 2000; i++) { clock.t += 1; h.ingest({ runId: 'r2', target: all[i], failure: { code: 'tools' } }); }
    h.run({ phase: 'end', id: 'r2', done: 2000, note: '' });
    // DB 범위 밖 — vc0 은 10% 만 남김 · vc1 은 절반 · vc2 는 등록부에서 지움(known 밖)
    h.run({ phase: 'present', id: 'p1', vcenterId: 'vc0', ids: all.filter((t, i) => t.vcenterId === 'vc0' && i % 10 === 0).map((t) => t.id) });
    h.run({ phase: 'present', id: 'p1', vcenterId: 'vc1', ids: all.filter((t, i) => t.vcenterId === 'vc1' && i % 2 === 0).map((t) => t.id) });
    h.run({ phase: 'present', id: 'p2', known: ['vc0', 'vc1', 'vc3', 'vc4'] });
    // 큰 설정은 저장 모양 그대로 한 번에(연산 5,000번은 O(n²)) — 실제 연산 하나로 세대를 올린다(ossecDbg12S · 재현 l1-slice 와 같은 방식)
    const until = clock.t + 30 * DAY;
    const cur = h.config({ op: 'get' });
    const exclIds = [];
    for (let i = 0; exclIds.length < 4999; i += 6) exclIds.push(i % 300 === 0 ? `vm|vc1|nope-${i}` : all[i].id);   // 50개에 하나는 DB 에 없는 id
    const doc = {
      ...cur,
      vcenters: { vc3: { mode: 'off', selected: [] }, vc4: { mode: 'selected', selected: all.filter((t, i) => t.vcenterId === 'vc4' && i % 3 === 0).map((t) => t.id) } },
      exclusions: exclIds.map((targetId, k) => ({ id: `e${k}`, targetId, name: '', vcenterId: '', reason: '뺄 사유 13', until, by: 'a', at: clock.t })),
      exceptions: all.filter((t, i) => i % 97 === 1).map((t, k) => ({ id: `x${k}`, targetId: t.id, checkId: t.os === 'linux' ? 'L-SSH-01' : 'W-AC-01', name: '', vcenterId: '', reason: '예외 사유 13', until, by: 'a', at: clock.t })),
    };
    db.prepare("INSERT INTO kv (k, v, at) VALUES ('config', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at").run(JSON.stringify(doc), clock.t);
    h.config({ op: 'set', actor: 'a', req: { op: 'exclude-add', rev: doc.rev, targetId: all[1].id, reason: '뺄 사유 하나', until } });
    const cfg = h.config({ op: 'get' });
    assert.equal(cfg.exclusions.length, 5000, '뺀 대상 상한까지');
    await alignLife(h);
    const y = HND.createHandlers({ db, now: () => clock.t, startedAt: clock.t });   // 캐시가 따로인 동기 판(같은 DB · 같은 시계)
    await idle(y);
    return { d, file, db, rdb, meter, clock, h, y, all, cfg, close: () => { for (const x of [rdb, db]) { try { x.close(); } catch { /* 이미 닫힘 */ } } } };
  })();
  return bigP;
}

/** SQL 로 따로 센 기대값 — 처리기의 쪽 넘김 · 판정 코어를 쓰지 않는다(범위 밖 = DB 표시 · 끈 vCenter · 고르지 않음 / 뺀 대상 = 설정의 id). */
function oracle(x, scope) {
  const rows = x.db.prepare('SELECT target_id AS id, vcenter_id AS vc, gone_at, state FROM latest').all();
  const excl = new Set(x.cfg.exclusions.map((e) => e.targetId));
  const sel4 = new Set(x.cfg.vcenters.vc4.selected);
  const inS = (r) => !scope || scope.includes(r.vc);
  const gone = (r) => r.gone_at != null || r.vc === 'vc3' || (r.vc === 'vc4' && !sel4.has(r.id));
  const mine = rows.filter(inS);
  const counted = mine.filter((r) => !excl.has(r.id) && !gone(r));
  const n = (f) => mine.filter(f).length;
  return {
    rows,
    dbGone: rows.filter((r) => r.gone_at != null).length,
    excluded: n((r) => excl.has(r.id)),
    gone: n((r) => !excl.has(r.id) && gone(r)),
    targets: counted.length,
    ok: counted.filter((r) => r.state === 'ok').length,
    unread: counted.filter((r) => r.state !== 'ok' && r.state !== 'busy').length,
    busy: counted.filter((r) => r.state === 'busy').length,
    vc3Live: rows.filter((r) => r.vc === 'vc3' && r.gone_at == null).length,
  };
}

/* ═════════ S13-2 N13 · N14 — 범위 밖 · 끈 vCenter 행의 쪽 넘김(3만 · SQL 대조) ═════════ */
test('S13-2 N13 · N14 범위 밖 행(rowid 쪽) · 설정으로 범위 밖인 vCenter 행(대상 id 쪽)이 여러 쪽이어도 — 현황 · 목록의 수가 SQL 로 센 값과 같다(동기 · 양보 둘 다 · 범위 계정 포함)', { timeout: 300_000 }, async () => {
  const x = await bigData();
  const o0 = oracle(x, null);
  // 자료가 쪽을 여러 번 넘는지 먼저 본다(시험이 헛돌지 않게)
  assert.ok(o0.dbGone > PAGE_ROWS * 4 * 3, `DB 범위 밖 ${o0.dbGone} — 현황 쪽(2,000)을 여러 번 넘는다`);
  assert.ok(o0.vc3Live > PAGE_ROWS * 5, `끈 vCenter 의 범위 안 행 ${o0.vc3Live} — 목록 쪽(500)을 여러 번 넘는다`);
  for (const scope of [null, ['vc1'], ['vc3', 'vc4'], ['vc2']]) {
    const e = oracle(x, scope);
    const sc = scope ? { vcenters: scope } : null;
    for (const [name, q] of [['동기', async (a) => x.y.query(a)], ['양보', (a) => x.h.queryAsync(a)]]) {
      const tag = `${name} · 범위 ${JSON.stringify(scope)}`;
      const ov = await q({ view: 'overview', scope: sc });
      assert.equal(ov.totals.gone, e.gone, `${tag} — 현황 범위 밖`);
      assert.equal(ov.totals.excluded, e.excluded, `${tag} — 현황 뺀 대상`);
      assert.equal(ov.totals.targets, e.targets, `${tag} — 현황 대상`);
      assert.deepEqual([ov.totals.ok, ov.totals.unread, ov.totals.busy], [e.ok, e.unread, e.busy], `${tag} — 현황 점검함 · 못 읽음 · 겹침`);
      const tl = (st) => q({ view: 'targets', scope: sc, detail: true, params: { state: st, limit: 1 } });
      assert.equal((await tl('gone')).total, e.gone, `${tag} — 범위 밖 목록`);
      assert.equal((await tl('excluded')).total, e.excluded, `${tag} — 뺀 대상 목록`);
      assert.equal((await tl(undefined)).total, e.targets, `${tag} — 기본 목록`);
    }
  }
});

/* ═════════ 스윕 — 생성기 코어를 쓰는 조회 전부가 같은 대조를 받는다 ═════════ */
/** planOf 에서 생성기 보기(mk 가 있는 case)를 읽는다 · 대상 목록의 state 갈래 목록(stateF 허용 목록)을 읽는다. */
function coverageFromSource() {
  const plan = HSRC.slice(HSRC.indexOf('function planOf('), HSRC.indexOf('function query('));
  assert.ok(plan.length > 100, 'planOf 를 찾는다');
  const mkViews = []; const cores = new Set();
  for (const seg of plan.split(/\bcase '/).slice(1)) {
    const view = seg.slice(0, seg.indexOf("'"));   // split 이 다음 case 앞에서 자른다 — 한 조각은 그 case 하나(마지막 조각의 default 에는 mk 가 없다)
    const m = /\bmk: \(src\) => (\w+)\(/.exec(seg);
    if (m) { mkViews.push(view); cores.add(m[1]); }
  }
  const sm = /const stateF = \[([^\]]+)\]\.includes\(p\.state\)/.exec(HSRC);
  assert.ok(sm, '대상 목록의 state 허용 목록을 찾는다');
  const states = [...sm[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);
  return { mkViews, cores, states };
}
/** 대조 요청 — 소스에서 읽은 보기 · 갈래로 만든다(모르는 보기가 생기면 던진다: 대조 요청을 만들 것). */
function sweepRequests() {
  const { mkViews, states } = coverageFromSource();
  const reqs = [];
  for (const sc of [null, { vcenters: ['vc1', 'vc3'] }]) {
    for (const v of mkViews) {
      if (v === 'overview' || v === 'checks') reqs.push({ view: v, scope: sc });
      else if (v === 'check') for (const id of ['L-SSH-01', 'L-FS-02', 'W-AC-01']) reqs.push({ view: v, scope: sc, detail: true, params: { id } });
      else if (v === 'targets') {
        for (const st of [undefined, ...states]) reqs.push({ view: v, scope: sc, detail: true, params: { state: st, limit: 500 } });
        reqs.push({ view: v, scope: sc, detail: true, params: { q: 'we', offset: 3, limit: 50 } }, { view: v, scope: sc, detail: true, params: { vcenterId: 'vc3', state: 'gone', limit: 50 } });
      } else throw new Error(`대조 요청을 모르는 생성기 보기 '${v}' — 이 시험의 sweepRequests 에 요청을 만들 것`);
    }
  }
  return reqs;
}

test('스윕 — 생성기 코어 · 그 보기 · 대상 목록 갈래를 소스에서 읽어 대조 목록이 빠짐없이 덮는다 · 원천 문장의 쪽 크기 · 양보 판을 쓰는 보안 모듈', () => {
  const { mkViews, cores, states } = coverageFromSource();
  assert.deepEqual([...mkViews].sort(), ['check', 'checks', 'overview', 'targets'], '생성기 보기 — 늘면 sweepRequests 가 던져 알린다');
  // 생성기 함수는 planOf 가 쓰는 코어이거나 쪽 · 정렬 도우미 — 새 생성기는 어느 쪽인지 정하고 대조를 붙인다
  const gens = [...HSRC.matchAll(/function\* (\w+)\(/g)].map((m) => m[1]);
  const HELPERS = ['stableSortGen', 'livePages', 'ridPages', 'vcPages', 'idPages'];
  for (const g of gens) assert.ok(cores.has(g) || HELPERS.includes(g), `생성기 '${g}' — planOf 의 코어도, 알려진 쪽 도우미도 아니다(대조 시험에 넣을 것)`);
  for (const c of cores) assert.ok(gens.includes(c), `코어 '${c}' 가 생성기다`);
  // 대상 목록의 따로 읽는 갈래(범위 밖 · 뺀 대상)는 state 목록 안에 있다 — 대조 목록이 state 전부를 돌므로 덮인다
  for (const m of HSRC.matchAll(/if \(stateF === '(\w+)'\) \{/g)) assert.ok(states.includes(m[1]), m[1]);
  const reqs = sweepRequests();
  for (const st of ['excluded', 'gone', ...states]) assert.ok(reqs.some((r) => r.view === 'targets' && r.params?.state === st), `대상 목록 갈래 ${st}`);
  for (const v of mkViews) assert.ok(reqs.some((r) => r.view === v), v);
  // 원천 문장의 쪽 — PAGE_ROWS 500 · 가장 큰 쪽은 × 4(SLICE_ROWS_MAX) · 항목 JSON 을 통째로 읽는 latest 문장은 항목별 · 항목 상세의 쪽(liveFull) 하나뿐
  assert.match(HSRC, /const PAGE_ROWS = 500;/);
  const ms = HSRC.slice(HSRC.indexOf('const makeSource = (conn) => ({'), HSRC.indexOf('const mainSrc = makeSource(db);'));
  for (const m of ms.matchAll(/LIMIT \$\{PAGE_ROWS( \* (\d+))?\}/g)) assert.ok(PAGE_ROWS * Number(m[2] || 1) <= SLICE_ROWS_MAX, m[0]);
  assert.equal([...ms.matchAll(/SELECT \* FROM latest/g)].length, 1, 'SELECT * FROM latest 은 liveFull 하나');
  assert.match(ms, /liveFull: conn\.prepare\(`SELECT \* FROM latest/);
  assert.match(ms, /oneSum: conn\.prepare\(`SELECT \$\{SUM_COLS\} FROM latest WHERE target_id = \?`\)/, '뺀 대상 목록은 요약 칸만(S13-1)');
  // 보안 모듈 가운데 양보 판(drainGeneratorSliced)을 쓰는 파일 — 처리기 하나(새로 쓰면 이 시험의 대조에 넣을 것)
  const users = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js') && /drainGeneratorSliced\(/.test(stripComments(fs.readFileSync(p, 'utf8')))) users.push(path.relative(path.join(SRC, 'ossec'), p)); } };
  walk(path.join(SRC, 'ossec'));
  assert.deepEqual(users, [path.join('service', 'handlers.js')]);
});

test('스윕 · S13-1 — 생성기 코어 조회 전부(보기 × 갈래 × 범위): 동기 판 = 양보 판 · 양보 판의 한 조각이 읽는 행 ≤ 쪽 하나 · 뺀 대상 5,000 목록도 여러 조각(3만)', { timeout: 600_000 }, async () => {
  const x = await bigData();
  const reqs = sweepRequests();
  let maxAll = 0;
  for (const r of reqs) {
    const tag = JSON.stringify(r);
    x.clock.t += 11_000;   // 두 판 모두 캐시 밖(MEMO_MS) — 앞 시험이 같은 열쇠를 계산했어도 이번에 새로 센다(같은 시계라 두 판의 '지금' 은 같다)
    const m = await x.meter.measure(() => x.h.queryAsync(r));
    const s = x.y.query(r);
    assert.deepEqual(JSON.parse(JSON.stringify(m.v)), JSON.parse(JSON.stringify(s)), `동기 = 양보 — ${tag}`);
    assert.ok(m.max <= SLICE_ROWS_MAX, `한 조각이 읽은 행 ${m.max} ≤ ${SLICE_ROWS_MAX} — ${tag}`);
    maxAll = Math.max(maxAll, m.max);
    if (r.view === 'targets' && r.params.state === 'excluded' && r.scope == null) {
      assert.equal(m.v.total, oracle(x, null).excluded);
      assert.ok(m.slices >= Math.ceil(x.cfg.exclusions.length / PAGE_ROWS), `뺀 대상 ${x.cfg.exclusions.length} id 를 쪽마다 — 읽은 조각 ${m.slices}`);
    }
  }
  assert.ok(maxAll >= PAGE_ROWS, `측정이 헛돌지 않는다(가장 큰 조각 ${maxAll})`);
});

/* ═════════ S13-2 N1 · N17 · N19 — 연결 닫기 · 공용 열기 규칙 ═════════ */
const walOf = (f) => [`${f}-wal`, `${f}-shm`].filter((p) => fs.existsSync(p));

test('S13-2 N1 서비스를 닫으면 연결 둘 다 닫힌다 — 큰 조회(읽기 연결) · 적재(주 연결)를 실제 소켓으로 한 뒤 닫으면 마지막 연결이 -wal · -shm 을 지운다', { skip: process.platform === 'win32' }, async () => {
  const d = mkTmp(); const dir = path.join(d, 'sec'); const dbFile = path.join(d, 'o.db');
  const s = await SVC.startService({ configDir: d, dir, dbFile, log: QUIET });
  let closed = false;
  try {
    const call = (c, args) => RPC.callService({ socketPath: s.socketPath, token: RPC.readToken(dir), call: c, args });
    await call('run', { phase: 'begin', id: 'r1', trigger: 'manual', actor: 'a', planned: 1 });
    await call('ingest', { runId: 'r1', target: T(2), failure: { code: 'tools' } });
    const ov = await call('query', { view: 'overview', scope: null });
    assert.equal(ov.totals.unread, 1, '큰 조회가 읽기 연결로 돌았다');
    assert.deepEqual(walOf(dbFile).map((p) => path.basename(p)), ['o.db-wal', 'o.db-shm'], '연결이 열린 동안은 있다(시험이 헛돌지 않게)');
    await s.close(); closed = true;
    assert.deepEqual(walOf(dbFile), [], '닫은 뒤 남은 연결이 없다(읽기 연결 포함) — 마지막 연결이 지운다');
  } finally { if (!closed) await s.close(); }
});

test('S13-2 N17 시작이 DB 를 연 뒤 실패하면(소켓 자리에 소켓이 아닌 파일) 연 DB 둘을 닫는다 · 끝 코드 판정 갈래는 그대로', { skip: process.platform === 'win32' }, async () => {
  const d = mkTmp(); const dir = path.join(d, 'sec'); const dbFile = path.join(d, 'o.db');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(RPC.socketPathFor(dir), '소켓 아님');
  await assert.rejects(SVC.startService({ configDir: d, dir, dbFile, log: QUIET }), (e) => /소켓이 아닙니다/.test(e.message) && e.code !== 'already-running');
  assert.ok(fs.existsSync(dbFile), 'DB 는 열었다(실패는 연 뒤)');
  assert.deepEqual(walOf(dbFile), [], '시작 실패 때 연결 둘 다 닫았다');
  // 같은 폴더에서 다시 시작하면 뜬다(남은 연결 · 표지 없음) — 소켓 자리를 치운 뒤
  fs.unlinkSync(RPC.socketPathFor(dir));
  const s = await SVC.startService({ configDir: d, dir, dbFile, log: QUIET });
  await s.close();
  assert.deepEqual(walOf(dbFile), []);
});

test('S13-2 N19 읽기 연결도 공용 열기 규칙(openSqlite) — busy_timeout · WAL · synchronous 가 주 연결과 같고 쓰지 않는다(query_only) · db.js 의 연결은 모두 openSqlite 로', async () => {
  const f = path.join(mkTmp(), 'o.db');
  const db = await openOssecDb(f);
  const rdb = await openOssecReadDb(f);
  try {
    const pr = (c, p) => Object.values(c.prepare(`PRAGMA ${p}`).get())[0];
    assert.ok(pr(db, 'busy_timeout') >= 1000, `주 연결 busy_timeout ${pr(db, 'busy_timeout')}`);
    for (const p of ['busy_timeout', 'journal_mode', 'synchronous']) assert.equal(pr(rdb, p), pr(db, p), `읽기 연결 ${p}`);
    assert.equal(pr(rdb, 'synchronous'), 1, 'NORMAL');
    assert.equal(pr(rdb, 'journal_mode'), 'wal');
    assert.equal(pr(rdb, 'query_only'), 1);
    assert.equal(pr(db, 'query_only'), 0);
  } finally { rdb.close(); db.close(); }
  const src = stripComments(fs.readFileSync(path.join(SRC, 'ossec', 'service', 'db.js'), 'utf8'));
  const opens = [...src.matchAll(/new DatabaseSync\(/g)].length;
  assert.equal(opens, 2, '주 연결 · 읽기 연결');
  assert.equal([...src.matchAll(/openSqlite\(new DatabaseSync\(file\)\)/g)].length, opens, '모든 연결이 공용 열기 규칙으로');
});

/* ═════════ 관찰 1 — 설정 문맥 기억 ═════════ */
test('관찰 1 설정 문맥 기억 — 원문이 같으면 health · 조회가 다시 해석하지 않는다(같은 얼린 객체) · 원문이 바뀌면(연산 · 손으로 고친 DB) 바로 새 값 · 설정 연산은 기억과 나누지 않는다', async () => {
  const d = mkTmp();
  const db = await openOssecDb(path.join(d, 'o.db'));
  const clock = { t: T0 };
  const h = HND.createHandlers({ db, now: () => clock.t, startedAt: T0 });
  try {
    await idle(h);
    h.run({ phase: 'begin', id: 'r1', trigger: 'manual', actor: 'a', planned: 3 });
    for (let i = 0; i < 3; i++) h.ingest({ runId: 'r1', target: T(i * 5), nonce: NONCE, output: linuxOut(i) });   // 셋 다 vc0 · Linux
    const id = T(0).id;
    const cfgSet = (req) => h.config({ op: 'set', actor: 'a', req: { ...req, rev: h.config({ op: 'get' }).rev } });
    cfgSet({ op: 'exclude-add', targetId: id, reason: '뺄 사유', until: clock.t + 30 * DAY });
    const tq = () => h.query({ view: 'target', scope: null, detail: true, params: { id } });
    const raw = () => db.prepare("SELECT v FROM kv WHERE k = 'config'").get().v;
    // 원문이 같으면 같은 해석 — 같은 객체 · 얼림(고치면 던진다 — 기억을 조용히 더럽히지 않게)
    const a = tq(); const b = tq();
    assert.ok(a.exclusion && a.exclusion === b.exclusion, '같은 원문 — 같은 해석');
    assert.ok(Object.isFrozen(a.exclusion));
    assert.throws(() => { a.exclusion.reason = '바꿈'; }, TypeError);
    // health · 조회(현황 — 캐시 밖)가 설정 원문을 다시 JSON 으로 풀지 않는다
    const raw0 = raw(); const orig = JSON.parse; let parsed = 0;
    JSON.parse = function (s, ...rest) { if (s === raw0) parsed += 1; return orig.call(this, s, ...rest); };
    try {
      for (let k = 0; k < 3; k++) { h.health(); clock.t += 11_000; h.query({ view: 'overview', scope: null }); tq(); }
    } finally { JSON.parse = orig; }
    assert.equal(parsed, 0, 'health · 현황 · 대상 상세는 원문이 같으면 다시 풀지 않는다');
    // 설정 연산은 기억과 나누지 않는다 — get 결과를 고쳐도 기억(조회 · health)에 닿지 않는다
    const g = h.config({ op: 'get' });
    assert.ok(!Object.isFrozen(g) && !Object.isFrozen(g.exclusions[0]), '설정 연산의 값은 새로 푼 것(고칠 수 있다)');
    g.exclusions[0].reason = '고친 값'; g.enabled = true;
    assert.equal(tq().exclusion.reason, '뺄 사유');
    assert.equal(h.health().enabled, false);
    // 원문이 바뀌면 — 설정 연산(세대도 오름)
    const rev0 = h.health().configRev;
    cfgSet({ op: 'exclude-extend', id: a.exclusion.id, reason: '늘린 사유', until: clock.t + 40 * DAY });
    assert.equal(tq().exclusion.reason, '늘린 사유');
    assert.equal(h.health().configRev, rev0 + 1);
    // 손으로 고친 DB(세대 그대로 · 설정 연산 없음) — 원문을 대조하므로 다음 읽기가 새 값
    const doc = JSON.parse(raw()); doc.enabled = true; doc.rev += 5; doc.exclusions[0].reason = '손으로 고침';
    db.prepare("UPDATE kv SET v = ? WHERE k = 'config'").run(JSON.stringify(doc));
    assert.equal(h.health().configRev, rev0 + 6);
    assert.equal(h.health().enabled, true);
    assert.equal(tq().exclusion.reason, '손으로 고침');
    // 원문이 깨지면 기본 설정(예전과 같음) · 원문이 다시 바뀌면 다시 본다
    db.prepare("UPDATE kv SET v = '{' WHERE k = 'config'").run();
    assert.equal(h.health().configRev, 0);
    assert.equal(tq().exclusion, null);
    db.prepare("UPDATE kv SET v = ? WHERE k = 'config'").run(JSON.stringify(doc));
    assert.equal(h.health().configRev, rev0 + 6);
  } finally { db.close(); }
});

/* ═════════ 계약 C11 — '정지 대상도 시도' 표지를 서비스가 회차에 적는다(메인 결정 — 포탈이 다시 시작해도 마지막 회차의 표지가 남게) ═════════ */
test('계약 C11 — begin 의 retryStopped(정확히 true 일 때만)를 회차에 적고 회차 목록 · 현황 lastRun · health lastRun · 끝 기록에 싣는다 · 처리기를 새로 만들어도 · 끊긴 회차로 닫혀도 남는다 · 라우트는 모든 판본에', async () => {
  const d = mkTmp();
  const db = await openOssecDb(path.join(d, 'o.db'));
  const clock = { t: T0 };
  try {
    let h = HND.createHandlers({ db, now: () => clock.t, startedAt: T0 });
    await idle(h);
    const cases = [['c-true', true, true], ['c-str', 'true', false], ['c-one', 1, false], ['c-none', undefined, false], ['c-false', false, false], ['c-obj', { x: 1 }, false]];
    for (const [id, v, want] of cases) {
      clock.t += MIN;
      h.run({ phase: 'begin', id, trigger: 'manual', actor: 'a', planned: 0, ...(v === undefined ? {} : { retryStopped: v }) });
      const runs = h.query({ view: 'runs', scope: null }).runs;
      assert.deepEqual([runs[0].id, runs[0].retryStopped], [id, want], `회차 목록 ${id}`);
      assert.equal(h.health().lastRun.retryStopped, want, `health lastRun ${id}`);
      clock.t += 11_000;   // 현황 캐시 밖(MEMO_MS)
      assert.equal(h.query({ view: 'overview', scope: null }).lastRun.retryStopped, want, `현황 lastRun ${id}`);
      assert.equal(h.run({ phase: 'end', id, done: 0, note: '' }).retryStopped, want, `끝 기록의 회차 보기 ${id}`);
    }
    // 마지막 회차가 표지를 실은 회차 — 처리기를 새로 만들어도(서비스 재시작 · 메모리 상태 없음) DB 의 표지가 이어진다
    clock.t += MIN;
    h.run({ phase: 'begin', id: 'last1', trigger: 'manual', actor: 'a', planned: 0, retryStopped: true });
    h.run({ phase: 'end', id: 'last1', done: 0, note: '' });
    h = HND.createHandlers({ db, now: () => clock.t, startedAt: clock.t });
    await idle(h);
    assert.deepEqual([h.health().lastRun.id, h.health().lastRun.retryStopped], ['last1', true]);
    assert.deepEqual(h.query({ view: 'runs', scope: null }).runs.slice(0, 2).map((r) => [r.id, r.retryStopped]), [['last1', true], ['c-obj', false]]);
    // 끝 기록 없이 끊긴 회차로 닫혀도(다음 회차 시작 — closeOpenRunsIn) 표지는 그대로 · 표지 없는 주기 회차는 false
    clock.t += MIN;
    h.run({ phase: 'begin', id: 'cut1', trigger: 'manual', actor: 'a', planned: 0, retryStopped: true });
    clock.t += 2 * MIN;
    h.run({ phase: 'begin', id: 'after', trigger: 'schedule', actor: '주기 점검', planned: 0 });
    const rs = h.query({ view: 'runs', scope: null }).runs;
    assert.deepEqual([rs[0].id, rs[0].retryStopped], ['after', false]);
    assert.deepEqual([rs[1].id, rs[1].cut, rs[1].retryStopped], ['cut1', true, true]);
    // 라우트 허용 목록(계약 C8 의 RUN_KEYS_ALL)이 서비스의 실제 회차 보기에서 retryStopped 를 판본 넷 모두에 넘긴다
    const R = await import('../src/routes/api/osSecurity.js');
    const lr = rs[1];
    for (const detail of [true, false]) {
      for (const scoped of [false, true]) {
        const v = R._forViewerForTest(detail, scoped, { runner: { running: null, last: lr, starting: false }, health: { lastRun: lr }, runs: [lr] });
        for (const r of [v.runner.last, v.health.lastRun, v.runs[0]]) assert.equal(r.retryStopped, true, `detail=${detail} scoped=${scoped}`);
      }
    }
  } finally { db.close(); }
});

test('계약 C11 — 실제 서비스(소켓): begin 의 retryStopped 가 통신을 지나 적히고 서비스를 다시 띄워도 회차 목록 · health 에 남는다', { skip: process.platform === 'win32' }, async () => {
  const d = mkTmp(); const dir = path.join(d, 'sec'); const dbFile = path.join(d, 'o.db');
  const callOf = (s) => (c, args) => RPC.callService({ socketPath: s.socketPath, token: RPC.readToken(dir), call: c, args });
  let s = await SVC.startService({ configDir: d, dir, dbFile, log: QUIET });
  try {
    const call = callOf(s);
    await call('run', { phase: 'begin', id: 'svc1', trigger: 'manual', actor: 'a', planned: 0, retryStopped: true });
    await call('run', { phase: 'end', id: 'svc1', done: 0, note: '' });
  } finally { await s.close(); }
  s = await SVC.startService({ configDir: d, dir, dbFile, log: QUIET });
  try {
    const call = callOf(s);
    const runs = (await call('query', { view: 'runs', scope: null })).runs;
    assert.deepEqual(runs.map((r) => [r.id, r.retryStopped]), [['svc1', true]]);
    assert.equal((await call('health', {})).lastRun.retryStopped, true);
    assert.equal((await call('query', { view: 'overview', scope: null })).lastRun.retryStopped, true);
  } finally { await s.close(); }
});

test('계약 C11 — 옛 DB(runs 에 retry_stopped 칸 없음)를 열면 칸을 더하고 옛 회차는 false · 새 회차는 적힌다', async () => {
  const { openRawDb } = await import('./_rawDb.js');
  const file = path.join(mkTmp(), 'o.db');
  const raw = openRawDb(file);
  try {
    // 12회차 판의 runs 표(cut · resume_of 까지)와 옛 회차 한 줄
    raw.exec(`CREATE TABLE runs (id TEXT PRIMARY KEY, started INTEGER NOT NULL, finished INTEGER, trigger TEXT NOT NULL, actor TEXT NOT NULL DEFAULT '',
      planned INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, skipped TEXT NOT NULL DEFAULT '{}', note TEXT NOT NULL DEFAULT '', cut INTEGER NOT NULL DEFAULT 0, resume_of TEXT)`);
    raw.prepare("INSERT INTO runs (id, started, finished, trigger, actor) VALUES ('old1', ?, ?, 'manual', 'a')").run(T0, T0 + MIN);
  } finally { raw.close(); }
  const db = await openOssecDb(file);
  try {
    assert.ok(db.prepare('PRAGMA table_info(runs)').all().some((c) => c.name === 'retry_stopped'), '칸을 더했다');
    const h = HND.createHandlers({ db, now: () => T0 + HOUR, startedAt: T0 + HOUR });
    await idle(h);
    assert.deepEqual(h.query({ view: 'runs', scope: null }).runs.map((r) => [r.id, r.retryStopped]), [['old1', false]]);
    h.run({ phase: 'begin', id: 'new1', trigger: 'manual', actor: 'a', planned: 0, retryStopped: true });
    assert.deepEqual([h.health().lastRun.id, h.health().lastRun.retryStopped], ['new1', true]);
    // 표지는 정확히 1 만 참(코드는 0 · 1 만 쓴다 — 손으로 고친 DB 의 다른 값을 표지로 읽지 않는다)
    db.prepare("UPDATE runs SET retry_stopped = 2 WHERE id = 'old1'").run();
    assert.equal(h.query({ view: 'runs', scope: null }).runs.find((r) => r.id === 'old1').retryStopped, false);
  } finally { db.close(); }
  // 두 번째 열기는 칸을 다시 더하지 않는다(있으면 그대로)
  const db2 = await openOssecDb(file);
  try { assert.equal(db2.prepare('PRAGMA table_info(runs)').all().filter((c) => c.name === 'retry_stopped').length, 1); } finally { db2.close(); }
});
