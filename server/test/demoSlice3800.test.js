import './_isolateConfig.js';
/**
 * v3.80 — 데모 · 주기 끝 단계의 양보(2026-12-04 이벤트 루프 멈춤 프로파일 확정분). 고정하는 것:
 *   ① 데모 합성 양보판(generateSnapshotAsync) = 같은 코어 — 모양 · 수량이 generateSnapshot 과 같고 최대 연속 블록 ≪ 동기 판
 *   ② 데모 주 폴러(store.js mock 경로)는 양보판을 쓴다
 *   ③ 데모 iDRAC 틱의 데모 다섯 가지는 한 줄 — 같은 마이크로태스크 묶음에서 잇달아 돌지 않는다(기동 7.2초 241ms)
 *   ④ bmusage 주기 끝 단계 사이마다 루프 한 바퀴(데모 94.4초 233ms) · 적재 조각 사이도 루프 한 바퀴
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripComments } from './_stripComments.js';

process.env.DATA_SOURCE = 'mock';
const G = await import('../src/mock/generator.js');
const src = (f) => stripComments(fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'));

test('① 데모 합성 양보판 — 같은 모양 · 수량, 최대 연속 블록 ≪ 동기 판', async () => {
  G.generateSnapshot();   // JIT 예열
  const gapOf = async (fn) => {
    let last = performance.now(); let max = 0;
    const iv = setInterval(() => { const n = performance.now(); max = Math.max(max, n - last); last = n; }, 1);
    await new Promise((r) => setTimeout(r, 20));
    last = performance.now(); max = 0;
    const out = await fn();
    await new Promise((r) => setTimeout(r, 5));
    clearInterval(iv);
    return { max, out };
  };
  const a = await gapOf(async () => G.generateSnapshot());
  const b = await gapOf(() => G.generateSnapshotAsync());
  console.log(`  합성 최대 블록 — 동기 ${a.max.toFixed(1)}ms · 양보판 ${b.max.toFixed(1)}ms (VM ${b.out.vms.length})`);
  for (const k of ['vcenters', 'hosts', 'vms', 'datastores', 'networks']) assert.equal(b.out[k].length, a.out[k].length, k);
  assert.deepEqual(b.out.vcenters.map((v) => v.id), a.out.vcenters.map((v) => v.id));
  assert.deepEqual(b.out.vms.map((v) => v.id), a.out.vms.map((v) => v.id), '같은 VM 집합 · 순서');
  assert.equal(b.out.source, 'mock');
  assert.ok(a.max >= 50, `시험 크기가 충분하다(동기 ${a.max.toFixed(1)}ms)`);
  assert.ok(b.max <= Math.max(a.max / 2, 40), `양보판 ${b.max.toFixed(1)}ms ≤ 동기 ${a.max.toFixed(1)}ms 의 1/2`);
});

test('② 데모 주 폴러는 양보판 합성을 쓴다', () => {
  const s = src('store.js');
  const mock = s.slice(s.indexOf("if (dataSource === 'mock') {"), s.indexOf("if (dataSource === 'mock') {") + 600);
  assert.match(mock, /await generateSnapshotAsync\(\)/);
  assert.doesNotMatch(mock, /[^.\w]generateSnapshot\(\)/);
});

test('③ 데모 iDRAC 틱 — 데모 다섯 가지는 한 줄(사이마다 루프 한 바퀴)', () => {
  const s = src('mock/demo/idrac.js');
  const tick = s.slice(s.indexOf('export async function mockIdracDemoTick'), s.indexOf('let _sideDemoRun'));
  for (const m of ['guestscan.js', 'docs.js', 'edgetoken.js', 'backupRun.js', 'ipscan.js']) {
    assert.doesNotMatch(tick, new RegExp(`import\\('\\./${m.replace('.', '\\.')}'\\)\\.then`), `${m} 를 따로 띄우지 않는다`);
    assert.match(tick, new RegExp(`import\\('\\./${m.replace('.', '\\.')}'\\)`), `${m} 는 줄 안에 있다`);
  }
  assert.match(tick, /for \(const \[what, step\] of steps\) \{\s*await nextLoopTurn\(\);/, '단계마다 루프 한 바퀴');
  assert.match(tick, /if \(!_sideDemoRun\)/, '앞 줄이 돌고 있으면 건너뛴다(겹쳐 쌓이지 않게)');
});

test('④ bmusage 주기 끝 단계 사이 · 적재 조각 사이 루프 한 바퀴', () => {
  const p = src('bmusage/poller.js');
  const end = p.slice(p.indexOf('prepareCycleOps(results.filter'), p.indexOf('MAINT.auditCycle({ group: \'cycle\' })'));
  const turns = (end.match(/await nextLoopTurn\(\);/g) || []).length;
  assert.ok(turns >= 8, `주기 끝 단계 사이 양보 ${turns}곳(사실 비교 · 적재 · 변경 · Top-N · 로그 · 알림 · 건강 · 성능 알림)`);
  const d = src('bmusage/db.js');
  const ins = d.slice(d.indexOf('export async function insertUsage'), d.indexOf('export async function insertUsage') + 4000);
  assert.match(ins, /if \(ci\) await nextLoopTurn\(\);/);
});
