/**
 * 수집 작업자 시험의 감시(생존 확인) 고정(2026-12-19 — 까닭은 _collectWorkerPing.js 머리말).
 * 실제 작업자를 띄우는 시험이 감시를 실제 시간으로 짧게(150 · 200ms × 3) 돌리면 CI 러너가 바쁠 때 감시가 멀쩡한 작업자를 SIGKILL 해 흔들린다
 *   (릴리스 실행 50441245908 '작업자가 죽으면' · 재점검 동시성 4). 그래서:
 *   - 시험 코드에 pingMs 를 직접 적지 않는다 — 감시를 보지 않는 감독은 CALM_PING, 감시를 보는 시험은 manualPing()(주기를 손으로 돌린다).
 *   - 실제 작업자를 띄우는 감독(가짜 fork 를 주지 않는 createSupervisor)은 모두 CALM_PING 을 펼친다.
 *   - 실제 작업자를 띄우는 감독과 그 감독을 배분에 주입하는 곳은 CALM_BOOT(기동 · 준비 대기)를 펼친다 — 굶김에서 기동이 5초를 넘어 배분이
 *     '5초 안에 준비되지 않았습니다' 로 3건 실패했다(2026-12-19 실측). 기다림 도우미(until)의 기본 상한 · 가짜 vCenter 의 요청 시한도 넉넉히.
 * 1차 수정의 고정(짧은 값은 '감시 시험' 표지 줄에서만)은 반증이 깼다 — 표지 줄은 값과 무관하게 면제돼 옛 흔들림 값(100 × 2)으로 되돌려도 통과했고,
 *   주석 안의 숫자에 거짓 실패했다. 이 판은 주석을 걷어 내고(`_stripComments.js`) 키 꼴(따옴표 · 할당)도 본다.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pingHelper from './_collectWorkerPing.js';
import { stripComments } from './_stripComments.js';
import { vcOf } from './_fakeVcenter.js';

const { CALM_PING, CALM_BOOT, SLOW_TEST, manualPing } = pingHelper;
const DIR = new URL('./', import.meta.url);
const files = fs.readdirSync(DIR).filter((f) => /^collectWorker.*\.test\.js$/.test(f) && f !== 'collectWorkerPing1219.test.js').sort();
const code = (f) => stripComments(fs.readFileSync(new URL(f, DIR), 'utf8'));

/** `<fn>(` 부터 짝이 맞는 `)` 까지(인자 전체) — 글자 · 템플릿 안의 괄호는 이 파일들에서 이 호출의 인자에 없다(있으면 아래 시험이 잘못 자른 것을 보인다). */
function callsOf(src, fn) {
  const out = [];
  for (let i = src.indexOf(`${fn}(`); i >= 0; i = src.indexOf(`${fn}(`, i + 1)) {
    if (/[\w$]/.test(src[i - 1] || '')) continue;   // 다른 이름의 끝(…xcreateSupervisor()만 뺀다 — `sv.createSupervisor(` 같은 네임스페이스 호출은 센다(반증 3차 c-1)
    let depth = 0; let j = i + fn.length;
    for (; j < src.length; j++) { if (src[j] === '(') depth += 1; else if (src[j] === ')' && --depth === 0) break; }
    out.push(src.slice(i, j + 1));
  }
  return out;
}
const supervisorCalls = (src) => callsOf(src, 'createSupervisor');
/** 배분 의존 주입 호출(`disp._setVcenterDispatchDepsForTest(…)`) — null(되돌리기)은 뺀다. */
function dispatchCalls(src) {
  const out = [];
  for (let i = src.indexOf('_setVcenterDispatchDepsForTest('); i >= 0; i = src.indexOf('_setVcenterDispatchDepsForTest(', i + 1)) {
    let depth = 0; let j = i + '_setVcenterDispatchDepsForTest'.length;
    for (; j < src.length; j++) { if (src[j] === '(') depth += 1; else if (src[j] === ')' && --depth === 0) break; }
    const call = src.slice(i, j + 1);
    if (!/\(\s*null\s*\)$/.test(call)) out.push(call);
  }
  return out;
}
/** 실제 작업자를 띄우는 감독(가짜 fork 를 주지 않은 createSupervisor)이 이 파일에 있는가. */
/** 가짜 fork(가짜 시계로 감독만 보는 시험)인가 — `fork: f.fork` · `fork: fakeFork().fork` 꼴만. 실제 fork 를 감싼 `fork: (...a) => fork(...a)` 는 가짜가 아니다(반증 4차). */
const isFakeFork = (call) => /\bfork\s*:\s*[\w$]+(?:\(\))?\.fork\b/.test(call);
const spawnsRealWorker = (src) => supervisorCalls(src).some((c) => !isFakeFork(c));
/** 호출 글자의 맨 바깥 인자들 — 괄호 · 대괄호 · 중괄호 · 따옴표 안의 쉼표로는 나누지 않는다. */
function topArgs(call) {
  const inner = call.slice(call.indexOf('(') + 1, -1);
  const out = []; let depth = 0; let q = null; let cur = '';
  for (let k = 0; k < inner.length; k++) {
    const ch = inner[k];
    if (q) { cur += ch; if (ch === '\\') cur += inner[++k] ?? ''; else if (ch === q) q = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { q = ch; cur += ch; continue; }
    if ('([{'.includes(ch)) depth += 1; else if (')]}'.includes(ch)) depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

test('넉넉한 감시 · 기동 값 — 시험 시간 안에 감시가 돌지 않고(운영 기본 10초 × 3 보다 짧지 않다) 기동을 몇 초로 가정하지 않는다 · 도우미는 세 가지만 내보낸다', () => {
  // 도우미 파일(`_` — 아래 스윕 밖)에 짧은 값을 하나 더 두고 펼치는 길을 막는다(반증 2차 N1)
  assert.deepEqual(Object.keys(pingHelper).sort(), ['CALM_BOOT', 'CALM_PING', 'SLOW_TEST', 'manualPing']);
  assert.deepEqual(Object.keys(SLOW_TEST), ['timeout']);
  assert.ok(SLOW_TEST.timeout >= 300_000 && Object.isFrozen(SLOW_TEST), JSON.stringify(SLOW_TEST));
  assert.deepEqual(Object.keys(CALM_BOOT).sort(), ['readyTimeoutMs', 'readyWaitMs']);
  assert.ok(CALM_BOOT.readyTimeoutMs >= 60_000 && CALM_BOOT.readyWaitMs >= 30_000, JSON.stringify(CALM_BOOT));
  assert.ok(Object.isFrozen(CALM_BOOT));
  assert.ok(vcOf({ host: 'http://127.0.0.1:1' }, 'x').timeoutMs >= 30_000, '가짜 vCenter 의 요청 시한(굶김에서 5초를 넘는 답이 있었다)');
  assert.equal(manualPing().deps.pingMs, CALM_PING.pingMs);
  assert.ok(CALM_PING.pingMs >= 30_000, `pingMs ${CALM_PING.pingMs}`);
  assert.ok(Number.isInteger(CALM_PING.pingMisses) && CALM_PING.pingMisses >= 1);
  assert.ok(Object.isFrozen(CALM_PING));
});

test('손으로 돌리는 감시 — 감시 간격만 붙잡고 다른 간격은 진짜 타이머로 넘긴다', () => {
  const mp = manualPing();
  let n = 0;
  const h = mp.deps.setInterval(() => { n += 1; }, mp.deps.pingMs);
  assert.equal(h.unref(), h);
  assert.equal(mp.armed, 1);
  assert.equal(mp.tick(), 1); assert.equal(mp.tick(), 1);
  assert.equal(n, 2);
  mp.deps.clearInterval(h);
  assert.equal(mp.tick(), 0, '풀린 감시는 돌지 않는다');
  const real = mp.deps.setInterval(() => {}, 1_000);
  try { assert.equal(mp.armed, 0, '감시가 아닌 간격은 붙잡지 않는다'); assert.equal(typeof real.hasRef, 'function', '진짜 타이머'); } finally { mp.deps.clearInterval(real); }
});

test('시험 코드에 pingMs 를 직접 적지 않는다(CALM_PING · manualPing 로만) · 준비 시한 · 대기도 실제 작업자 시험에서는 CALM_BOOT 로만', () => {
  assert.ok(files.length >= 7, `수집 작업자 시험 파일을 찾지 못했습니다: ${files.join(', ')}`);
  const bad = [];
  const key = (k) => [new RegExp(`['"]?\\b${k}\\b['"]?\\s*:`), new RegExp(`\\b${k}\\s*=(?![=>])`)];
  for (const f of files) {
    const src = code(f);
    // 준비 시한 · 대기의 동작은 가짜 fork · 가짜 시계로 본다 — 그 파일(모든 감독이 가짜 fork)만 그 키를 적어도 된다
    const fakeOnly = supervisorCalls(src).every(isFakeFork);
    const keys = fakeOnly ? ['pingMs'] : ['pingMs', 'readyTimeoutMs', 'readyWaitMs'];
    src.split('\n').forEach((line, i) => {
      // 객체 키(따옴표 포함) · 할당 — `CALM_PING.pingMs` 같은 읽기는 괜찮다
      for (const k of keys) if (key(k).some((re) => re.test(line))) bad.push(`${f}:${i + 1} ${k} — ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(bad, []);
});

test('실제 작업자를 띄우는 감독은 모두 넉넉한 감시를 쓴다 · 감시 시험은 손으로 돌린다', () => {
  let real = 0;
  for (const f of files) {
    for (const call of supervisorCalls(code(f))) {
      if (isFakeFork(call)) continue;   // 가짜 fork(가짜 시계)로 감독만 보는 시험
      real += 1;
      assert.match(call, /\.\.\.CALM_PING\b/, `${f}: ${call.slice(0, 160)}`);
      assert.match(call, /\.\.\.CALM_BOOT\b/, `${f}: 기동 · 준비 대기 — ${call.slice(0, 160)}`);
    }
  }
  assert.ok(real >= 10, `실제 작업자를 띄우는 감독 수 ${real}`);
  const sup = code('collectWorkerSupervisor.test.js');
  assert.ok((sup.match(/\bmanualPing\(\)/g) || []).length >= 3, "'걸리면' · '답하는 작업자' · '상태' 가 감시를 손으로 돌린다");
});

test('실제 작업자를 띄우는 파일의 배분 주입은 넉넉한 준비 대기를 쓴다 · 작업자 기동이 들어가는 기다림의 상한도 넉넉하다', () => {
  // 감독이 진짜인지 가짜인지를 이름으로 쫓지 않는다(`mkSup()` · 도우미 인자로 넘기면 놓쳤다 — 반증 3차 c-2): 실제 작업자를 띄우는 파일이면 그 파일의 배분 주입은 모두 펼친다.
  let real = 0; let untilDefs = 0; let untilCalls = 0;
  for (const f of files) {
    const src = code(f);
    if (!spawnsRealWorker(src)) continue;
    for (const call of dispatchCalls(src)) {
      real += 1;
      assert.match(call, /\.\.\.CALM_BOOT\b/, `${f}: 배분의 준비 대기(운영 5초)를 기동이 넘는다 — ${call.slice(0, 160)}`);
    }
    // 기다림 도우미(until)의 상한 — 기본값과 호출에서 준 값 모두(정상이면 곧 풀리고, 상한은 실패를 가르는 데만 쓴다)
    const defs = [...src.matchAll(/\buntil\s*=\s*async\s*\(\s*\w+\s*,\s*\w+\s*=\s*([\d_]+)/g)];
    for (const u of defs) {
      untilDefs += 1;
      assert.ok(Number(u[1].replace(/_/g, '')) >= 30_000, `${f}: until 기본 상한 ${u[1]}`);
    }
    const uses = callsOf(src, 'until');
    // 파일마다 — until 을 쓰면 셀 수 있는 꼴(`const until = async (fn, ms = 숫자`)의 정의가 그 파일에 있어야 한다(다른 꼴의 짧은 정의가 합계 하한에 묻히지 않게 · 반증 4차)
    if (uses.length) assert.ok(defs.length >= 1, `${f}: until 을 쓰는데 상한을 셀 수 있는 정의가 없다`);
    for (const call of uses) {
      const args = topArgs(call);
      if (args.length < 2) continue;
      untilCalls += 1;
      // 상한은 숫자 글자로 — 이름 · 식(`LIMIT` · `2 * 1000`)은 셀 수 없어 건너뛰던 것을 막는다(반증 4차)
      assert.match(args[1], /^[\d_]+$/, `${f}: until 상한은 숫자 글자로 — ${call.slice(0, 120)}`);
      assert.ok(Number(args[1].replace(/_/g, '')) >= 30_000, `${f}: until 상한 ${args[1]} — ${call.slice(0, 120)}`);
    }
  }
  assert.ok(real >= 4, `실제 작업자를 띄우는 파일의 배분 주입 ${real}(Vcenter 2 · Tls 1 · Stage1Fix 1)`);
  assert.ok(untilDefs >= 5 && untilCalls >= 3, `until 정의 ${untilDefs} · 상한을 준 호출 ${untilCalls}`);
});
