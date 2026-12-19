/**
 * 수집 작업자 시험의 감시(생존 확인) 고정(2026-12-19 — 까닭은 _collectWorkerPing.js 머리말).
 * 실제 작업자를 띄우는 시험이 감시를 실제 시간으로 짧게(150 · 200ms × 3) 돌리면 CI 러너가 바쁠 때 감시가 멀쩡한 작업자를 SIGKILL 해 흔들린다
 *   (릴리스 실행 50441245908 '작업자가 죽으면' · 재점검 동시성 4). 그래서:
 *   - 시험 코드에 pingMs 를 직접 적지 않는다 — 감시를 보지 않는 감독은 CALM_PING, 감시를 보는 시험은 manualPing()(주기를 손으로 돌린다).
 *   - 실제 작업자를 띄우는 감독(가짜 fork 를 주지 않는 createSupervisor)은 모두 CALM_PING 을 펼친다.
 * 1차 수정의 고정(짧은 값은 '감시 시험' 표지 줄에서만)은 반증이 깼다 — 표지 줄은 값과 무관하게 면제돼 옛 흔들림 값(100 × 2)으로 되돌려도 통과했고,
 *   주석 안의 숫자에 거짓 실패했다. 이 판은 주석을 걷어 내고(`_stripComments.js`) 키 꼴(따옴표 · 할당)도 본다.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pingHelper from './_collectWorkerPing.js';
import { stripComments } from './_stripComments.js';

const { CALM_PING, manualPing } = pingHelper;
const DIR = new URL('./', import.meta.url);
const files = fs.readdirSync(DIR).filter((f) => /^collectWorker.*\.test\.js$/.test(f) && f !== 'collectWorkerPing1219.test.js').sort();
const code = (f) => stripComments(fs.readFileSync(new URL(f, DIR), 'utf8'));

/** `createSupervisor(` 부터 짝이 맞는 `)` 까지(인자 전체) — 글자 · 템플릿 안의 괄호는 이 파일들에서 감독 인자에 없다(있으면 아래 시험이 잘못 자른 것을 보인다). */
function supervisorCalls(src) {
  const out = [];
  for (let i = src.indexOf('createSupervisor('); i >= 0; i = src.indexOf('createSupervisor(', i + 1)) {
    let depth = 0; let j = i + 'createSupervisor'.length;
    for (; j < src.length; j++) { if (src[j] === '(') depth += 1; else if (src[j] === ')' && --depth === 0) break; }
    out.push(src.slice(i, j + 1));
  }
  return out;
}

test('넉넉한 감시 값 — 시험 시간 안에 감시가 돌지 않는다(운영 기본 10초 × 3 보다 짧지 않다) · 도우미는 두 가지만 내보낸다', () => {
  // 도우미 파일(`_` — 아래 스윕 밖)에 짧은 값을 하나 더 두고 펼치는 길을 막는다(반증 2차 N1)
  assert.deepEqual(Object.keys(pingHelper).sort(), ['CALM_PING', 'manualPing']);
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

test('시험 코드에 pingMs 를 직접 적지 않는다(CALM_PING · manualPing 로만)', () => {
  assert.ok(files.length >= 7, `수집 작업자 시험 파일을 찾지 못했습니다: ${files.join(', ')}`);
  const bad = [];
  for (const f of files) {
    code(f).split('\n').forEach((line, i) => {
      // 객체 키(따옴표 포함) · 할당 — `CALM_PING.pingMs` 같은 읽기는 괜찮다
      if (/['"]?\bpingMs\b['"]?\s*:/.test(line) || /\bpingMs\s*=(?![=>])/.test(line)) bad.push(`${f}:${i + 1} ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(bad, []);
});

test('실제 작업자를 띄우는 감독은 모두 넉넉한 감시를 쓴다 · 감시 시험은 손으로 돌린다', () => {
  let real = 0;
  for (const f of files) {
    for (const call of supervisorCalls(code(f))) {
      if (/\bfork\s*:/.test(call)) continue;   // 가짜 fork(가짜 시계)로 감독만 보는 시험
      real += 1;
      assert.match(call, /\.\.\.CALM_PING\b/, `${f}: ${call.slice(0, 160)}`);
    }
  }
  assert.ok(real >= 10, `실제 작업자를 띄우는 감독 수 ${real}`);
  const sup = code('collectWorkerSupervisor.test.js');
  assert.ok((sup.match(/\bmanualPing\(\)/g) || []).length >= 3, "'걸리면' · '답하는 작업자' · '상태' 가 감시를 손으로 돌린다");
});
