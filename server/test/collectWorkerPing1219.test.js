/**
 * 수집 작업자 시험의 감시(생존 확인) 값 고정(2026-12-19 — 까닭은 _collectWorkerPing.js 머리말).
 * 실제 작업자를 띄우는 시험이 감시를 짧게(< 2초) 잡으면 CI 러너가 바쁠 때 감시가 멀쩡한 작업자를 SIGKILL 해 흔들린다
 *   (릴리스 실행 50441245908 '작업자가 죽으면' · 재점검 동시성 4). 감시 자체를 보는 시험만 짧게 쓰고 그 줄에 '감시 시험' 표지를 단다.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CALM_PING } from './_collectWorkerPing.js';

const DIR = new URL('./', import.meta.url);
const files = fs.readdirSync(DIR).filter((f) => /^collectWorker.*\.test\.js$/.test(f)).sort();

test('넉넉한 감시 값 — 시험 시간 안에 감시가 돌지 않는다(운영 기본 10초 × 3 보다 짧지 않다)', () => {
  assert.ok(CALM_PING.pingMs >= 30_000, `pingMs ${CALM_PING.pingMs}`);
  assert.ok(Number.isInteger(CALM_PING.pingMisses) && CALM_PING.pingMisses >= 1);
  assert.ok(Object.isFrozen(CALM_PING));
});

test("짧은 감시(< 2초)는 '감시 시험' 표지가 있는 줄에서만", () => {
  assert.ok(files.length >= 6, `수집 작업자 시험 파일을 찾지 못했습니다: ${files.join(', ')}`);
  const bad = [];
  let short = 0;
  for (const f of files) {
    fs.readFileSync(new URL(f, DIR), 'utf8').split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/pingMs:\s*([\d_]+)/g)) {
        const v = Number(m[1].replace(/_/g, ''));
        if (v >= 2_000) continue;
        short += 1;
        if (!line.includes('감시 시험')) bad.push(`${f}:${i + 1} pingMs ${v}`);
      }
    });
  }
  assert.deepEqual(bad, []);
  assert.equal(short, 2, "감시 시험은 '작업자가 걸리면' · '상태' 둘이다(늘리면 이 수와 까닭을 함께 고칠 것)");
});

test('실제 작업자를 띄우는 공용 감독 틀은 넉넉한 감시를 쓴다', () => {
  for (const f of ['collectWorkerSupervisor.test.js', 'collectWorkerStage1Fix.test.js', 'collectWorkerReadonly.test.js', 'collectWorkerTls.test.js']) {
    const src = fs.readFileSync(new URL(f, DIR), 'utf8');
    assert.match(src, /_collectWorkerPing\.js/, `${f}: CALM_PING 을 가져오지 않는다`);
    assert.match(src, /\.\.\.CALM_PING/, `${f}: 감독 틀에 CALM_PING 이 없다`);
  }
});
