/**
 * test/sanStorage2953Clock.test.js — `sanStorage2953` ④(실제 라우트)를 **정한 '지금'** 에서 다시 돌린다(2026-12-22).
 *
 * 왜: ④ 는 라우트가 실제 시각을 쓰는 시험이라 CI 가 어느 요일 · 시각에 도느냐에 따라 결과가 갈렸다 — 옛 판본은 기준선의 3배 칸을
 *   '월요일 09시' 로 박아 두어 **월 09:00 ~ 10:55(포탈 시각 · 가짜 시계 실측)에만** 최근 1분 표본이 그 칸에 섞여 offCount 1 ~ 4(시각마다 다름 —
 *   CI 가 실패한 10:04 는 4)로 실패했다(PR #1276 이 3배 칸을
 *   `cellOf(now + 12h)` 로 옮겨 고침). 그런 결함은 CI 가 마침 그 시각에 돌 때만 드러난다. 이 파일은 실패했던 시각과 달 경계를
 *   가짜 시계(`_fakeClock.js` — 자식 프로세스의 Date 만 옮긴다)로 고정해 **언제 돌든** 그 시각들을 지나가게 한다.
 *
 * 시각은 실제 지금에서 가장 가까운 과거로 잡는다(고정 epoch 는 날짜가 지나며 보관 창 밖으로 밀린다 — docs/rules/common.md):
 *   지난 월요일 09:31 · 10:31(옛 실패 구간 두 칸) · 이번 달 1일 00:02 · 지난달 말일 23:58(포탈 시각 — `DAY_OFFSET_MIN`).
 *
 * 근거(2026-12-22 측정 — 가짜 시계 · 같은 방식): 지금 판본은 일주일 168시간 × 3(분 :02 · :31 · :58) + 달 · 해 경계 8 = 512개 시각 모두 통과,
 *   옛 판본은 168개(:31) 중 월 09:31 · 10:31 두 개만 실패(월 09:30 · 10:10 실패 · 11:30 · 화요일 통과도 따로 확인).
 *   이 파일의 변이 확인: ④ 를 옛 판본으로 되돌리면 월요일 두 칸이 실패 · 가짜 시계를 빈 파일로 바꾸면 ① 이 실패.
 *   반증(같은 날 1인): 건너뜀 판정이 종료 코드보다 먼저라 sqlite 없는 환경에서 자식의 다른 실패가 묻히던 것 · ① 목표가 고정 epoch 라
 *   그 1분에 실제 시각이 걸리면 빈 가짜 시계로도 통과하던 것 · 출력 조각을 바이트 경계에서 글자로 바꾸던 것을 고쳤다.
 *
 * 지키는 범위: '월 09시 고정' 의 재발과 달 경계 — 다른 요일 · 시로 다시 박으면 이 네 시각으로는 잡히지 않는다(그때는 위 전수 방식으로 확인).
 * ② 는 자식 파일 전체의 종료 코드를 본다 — ④ 밖(①~③ · ⑤)의 실패도 여기서 실패로 드러난다.
 * 알려진 기존 결함(이 파일과 무관): env `PORTAL_TZ_OFFSET_MIN` 을 540 이 아닌 값으로 두면 대상 파일 ③ 이 실제 시각에서도 실패한다(KST 고정 시각을 넣는다).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cellOf } from '../src/sanswitch/storageBaseline.js';
import { DAY_OFFSET_MIN } from '../src/util/dayKey.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLOCK = path.join(HERE, '_fakeClock.js');
const TARGET = path.join(HERE, 'sanStorage2953.test.js');
const MIN = 60_000; const HOUR = 3_600_000;
const OFF = DAY_OFFSET_MIN * MIN;

/** 실제 지금(`now`) 이하에서 가장 가까운 '포탈 시각 요일 · 시 칸 idx 의 mm분'(월 = day 0). 일주일 안에 반드시 있다. */
function lastCellMinute(now, idx, mm) {
  const hourStart = Math.floor((now + OFF) / HOUR) * HOUR - OFF;
  for (let k = 0; k <= 7 * 24; k++) {
    const hs = hourStart - k * HOUR;
    if (cellOf(hs).idx === idx && hs + mm * MIN <= now) return hs + mm * MIN;
  }
  throw new Error(`칸 ${idx} 를 찾지 못함`);
}

/** 실제 지금 이하에서 가장 가까운 '포탈 시각 그달 1일 00:02'. */
function lastMonthStart(now) {
  const d = new Date(now + OFF);
  const first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 2) - OFF;
  return first <= now ? first : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1, 0, 2) - OFF;
}

const childEnv = (epochMs) => {
  // 바깥 node --test 의 NODE_TEST_CONTEXT 를 물려주면 자식이 tap 대신 내부 형식으로 보고한다(ciShard3875 와 같은 처리)
  const env = { ...process.env, FAKE_EPOCH_MS: String(epochMs) }; delete env.NODE_TEST_CONTEXT;
  return env;
};
const sqliteFlag = process.execArgv.filter((a) => a === '--experimental-sqlite');

function run(args, epochMs) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [...sqliteFlag, '--import', CLOCK, ...args], { cwd: path.join(HERE, '..'), env: childEnv(epochMs) });
    let out = '';
    // 글자 단위로 받는다 — 조각을 바이트 경계에서 글자로 바꾸면 '④'(3바이트)가 갈려 결과 줄을 못 찾을 수 있다
    c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8');
    c.stdout.on('data', (b) => { out += b; }); c.stderr.on('data', (b) => { out += b; });
    const timer = setTimeout(() => c.kill('SIGKILL'), 90_000);
    c.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, out }); });
  });
}

test('① 가짜 시계가 자식 프로세스의 Date 를 실제로 옮긴다(아니면 아래 시험은 실제 시각에서 돈 것과 같다)', async () => {
  // 시각 자체는 무엇이든 — 옮겨졌는지만 본다. 실제 지금에서 400일 앞(과거)이라 실제 시각과 겹칠 수 없다(고정 epoch 면 그 1분에 빈 가짜 시계도 통과).
  const target = Math.floor(Date.now() / MIN) * MIN - 400 * 24 * HOUR;
  const r = await run(['-e', 'const a = Date.now(); const b = new Date().getTime(); console.log(JSON.stringify({ a, b, inst: new Date() instanceof Date, s: typeof Date(), z: new Date(0).getTime() }))'], target);
  assert.equal(r.code, 0, r.out);
  const j = JSON.parse(r.out.trim().split('\n').pop());
  assert.ok(Math.abs(j.a - target) < 30_000 && Math.abs(j.b - target) < 30_000, `옮긴 지금이 목표 근처여야 한다: ${r.out}`);
  assert.deepEqual([j.inst, j.s, j.z], [true, 'string', 0], 'instanceof · new 없는 Date() · 인자 있는 new Date 는 그대로');
});

test('② ④ 를 옛 실패 구간(월 09 · 10시)과 달 경계에서 돌린다 — 모두 통과', async (t) => {
  const now = Date.now();
  const moments = [
    ['지난 월요일 09:31', lastCellMinute(now, 9, 31)],
    ['지난 월요일 10:31', lastCellMinute(now, 10, 31)],
    ['이번 달 1일 00:02', lastMonthStart(now)],
    ['지난달 말일 23:58', lastMonthStart(now) - 4 * MIN],
  ];
  for (const [, ms] of moments) assert.ok(ms <= now && now - ms < 32 * 24 * HOUR, '가까운 과거만(보관 창 안)');
  assert.equal(cellOf(moments[0][1]).idx, 9); assert.equal(cellOf(moments[1][1]).idx, 10);
  const results = await Promise.all(moments.map(([, ms]) => run(['--test-reporter=tap', TARGET], ms)));
  let skipped = 0;
  results.forEach((r, i) => {
    const label = `${moments[i][0]}(${new Date(moments[i][1]).toISOString()})`;
    const line = r.out.split('\n').find((l) => /^ok \d+ - ④/.test(l) || /^not ok \d+ - ④/.test(l));
    // 종료 코드를 먼저 본다 — 건너뜀을 먼저 세면 sqlite 없는 환경에서 자식의 ①~③ · ⑤ 실패가 '건너뜀' 에 묻힌다(반증 F1 재현)
    assert.equal(r.code, 0, `${label} 에서 실패:\n${r.out.slice(-3000)}`);
    if (line && /# SKIP/.test(line)) { skipped++; return; }
    assert.ok(line && line.startsWith('ok '), `${label}: ④ 결과 줄이 없다:\n${r.out.slice(-1500)}`);
  });
  if (skipped === results.length) t.skip('node:sqlite 없음 — ④ 가 건너뛰어졌다');
  else assert.equal(skipped, 0, '일부만 건너뛰면 환경이 섞였다');
});
