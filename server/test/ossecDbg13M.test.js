/**
 * 반증 13회차 — 메인 합치기 몫(사용자 결정 1 의 엣지 export 새 필드).
 * GPU 게스트 수집이 포탈 전체 계정 장부에 들어오며 폴러 진단(vCenter 한 칸)에 acctSkippedVms · acctUnread · vcAcctStopped · acctCut 이,
 * 결과 행에 acctSkipped 가 생겼다. 엣지가 보낸 것은 중앙이 아는 필드만 담는다(gpuGuestDiag 화이트리스트) — 빠지면 중앙 화면에서 건너뜀이 사라지거나
 * '실패' 로 보인다. 범위 계정의 lastRun 은 허용 목록이라 새 집계(acctSkippedVms)가 실리지 않는다.
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sanitizeGpuGuestDiag, MAX_ACCT_CUT } from '../src/central/gpuGuestDiag.js';
import { scopeGpuGuestStatus } from '../src/routes/admin/gpuGuest.js';

test('13M-1 중앙 정제는 계정 판정 칸을 아는 꼴로만 담는다', () => {
  const out = sanitizeGpuGuestDiag({ at: 1, mode: 'live', vcenters: [{
    vcId: 'vc1', stage: '완료', acctSkippedVms: '5', acctUnread: 2, vcAcctStopped: true,
    acctCut: [{ vcenterId: 'vc1', kind: 'nobasis', secret: 'x' }, 'bad', ...Array.from({ length: 40 }, (_, i) => ({ vcenterId: `v${i}`, kind: 'k' }))],
    results: [{ vm: 'a', ok: false, acctSkipped: true, error: '건너뜀' }, { vm: 'b', ok: false, acctSkipped: 'true', error: 'x' }, { vm: 'c', ok: true }],
  }] });
  const v = out.vcenters[0];
  assert.equal(v.acctSkippedVms, 5);          // 글자 수치는 수로
  assert.equal(v.acctUnread, 2);
  assert.equal(v.vcAcctStopped, true);
  assert.ok(v.acctCut.length <= MAX_ACCT_CUT, '끊김 목록 상한');
  assert.deepEqual(v.acctCut[0], { vcenterId: 'vc1', kind: 'nobasis' }, '아는 칸만(secret 버림)');
  assert.ok(v.acctCut.every((x) => x && typeof x === 'object'), '객체만');
  assert.equal(v.results[0].acctSkipped, true);
  assert.equal('acctSkipped' in v.results[1], false, '정확히 true 만');
  assert.equal('acctSkipped' in v.results[2], false);
});

test('13M-2 칸이 없으면(옛 엣지) 만들지 않는다 · 형식이 틀린 값은 못 읽음', () => {
  const v = sanitizeGpuGuestDiag({ vcenters: [{ vcId: 'vc1' }] }).vcenters[0];
  for (const k of ['acctSkippedVms', 'acctUnread', 'vcAcctStopped', 'acctCut']) assert.equal(k in v, false, k);
  const w = sanitizeGpuGuestDiag({ vcenters: [{ vcId: 'vc1', acctSkippedVms: 'x', vcAcctStopped: 'true', acctCut: 'x' }] }).vcenters[0];
  assert.equal(w.acctSkippedVms, null);       // 못 읽은 값은 0 이 아니다
  assert.equal('vcAcctStopped' in w, false);
  assert.equal('acctCut' in w, false);
});

test('13M-3 폴러가 싣는 진단 칸은 전부 중앙 정제를 지난다(소스 대조 — 새 칸을 더하면 화이트리스트에도)', () => {
  const src = fs.readFileSync(new URL('../src/gpu/poller.js', import.meta.url), 'utf8');
  const keys = new Set([...src.matchAll(/diag\.(acct\w+|vcAcct\w+)\s*=/g)].map((m) => m[1]));
  assert.ok(keys.size >= 4, `폴러 계정 판정 칸을 찾음 — ${[...keys]}`);
  const sample = Object.fromEntries([...keys].map((k) => [k, k === 'acctCut' ? [{ vcenterId: 'v', kind: 'k' }] : k === 'vcAcctStopped' ? true : 1]));
  const v = sanitizeGpuGuestDiag({ vcenters: [{ vcId: 'vc1', ...sample }] }).vcenters[0];
  for (const k of keys) assert.ok(k in v, `${k} 가 중앙 정제에서 빠졌다`);
  assert.match(src, /acctSkipped: true/, '결과 행 표지');
});

test('13M-4 범위 계정의 lastRun 에는 전 함대 집계 acctSkippedVms 가 실리지 않는다(허용 목록)', () => {
  const st = { lastRun: { at: 1, mode: 'live', hosts: 3, vms: 9, acctSkippedVms: 4, authStoppedVms: 1 } };
  const scoped = scopeGpuGuestStatus(st, new Set(['vc1']), { vcenters: {} });
  assert.equal('acctSkippedVms' in scoped.lastRun, false);
  assert.equal(scoped.lastRun.authStoppedVms, null);
});
