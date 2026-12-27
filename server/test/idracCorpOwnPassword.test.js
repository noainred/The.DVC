import './_isolateConfig.js';
// 법인 관리 전환(5-2)과 난수 비밀번호 정책이 만나는 자리: 일괄 변경이 바꾼 iDRAC 은 주기 스캔이 일부러 로그인하지 않는다(idrac/scanAuth.js own). 그 대수를 전환 판정에 알리지 않으면
//   대역의 장비를 모두 난수로 바꾼 엣지는 ‘서버를 하나도 찾지 못했습니다’ 로 영영 전환되지 않고, 사람이 누른 스캔은 당연한 거부 때문에 ‘인증 실패’ 로 막힌다.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const H = await import('../src/central/idracHandover.js'); const P = await import('../src/agent/idracRangePush.js'); const R = await import('../src/central/edgeIdracRanges.js');
const SR = await import('../src/idrac/scanRanges.js'); const REG = await import('../src/idrac/registry.js'); const SP = await import('../src/idrac/scanPoller.js');
const RANGE = ['10.9.0.1-10.9.0.2'];
/** 엣지의 마지막 실행 기록 → 요약 → 중앙 정제 → 전환 판정(실제 함수 넷을 그대로 지난다). */
const judge = (lastRun, h = {}) => {
  const it = R.sanitizeEdgeRangeItem(JSON.parse(JSON.stringify({ id: 'e1', ranges: RANGE, enabled: true, holds: 1, last: P.lastScanOf({ at: 100, ...lastRun, handedReq: 'R' }) })), { now: 1e13 });
  return { last: it.last, ...H.judgeFirstScan({ ranges: RANGE, handover: { state: 'saved', reqId: 'R', ...h } }, it) };
};

test('대역의 장비가 모두 자기 비밀번호를 쓰면 — 실제 주기 스캔은 로그인하지 않고, 그 결과로 전환된다', async () => {
  assert.equal(REG.importServers([1, 2].map((n) => ({ id: `SVR-${n}`, name: `SVR-${n}`, host: `10.9.0.${n}`, username: 'root', password: `Rand-${n}` })), 'merge').ok, true);
  const { id } = SR.saveScanRanges({ datacenterId: 'DC1', service: 's', ranges: RANGE, username: 'root', password: 'Range#1', enabled: true });
  await SP.runIdracScanOnce();   // 주기 — 두 대 모두 건너뛰므로 망에 아무것도 보내지 않는다
  const run = SR.getScanRangeRaw(id).lastRun; assert.deepEqual([run.found, run.authFailed, run.ownPasswordSkipped, run.error], [0, 0, 2, null]);
  const j = judge(run); assert.deepEqual([j.ok, j.last.own, j.last.state], [true, 2, 'ok'], j.why);
});

test('거부한 장비 가운데 자기 비밀번호를 쓰는 것은 넘겨준 계정의 잘못이 아니다 — 그 밖의 거부 · 인증 정지 · 빈 대역은 그대로 보류한다', () => {
  assert.equal(judge({ scanned: 5, found: 3, authFailed: 2, ownPasswordFailed: 2 }).ok, true);
  const mixed = judge({ scanned: 5, found: 2, authFailed: 3, ownPasswordFailed: 2 }); assert.deepEqual([mixed.ok, mixed.why], [false, '전환 보류 — 엣지 스캔 인증 실패 1대']);
  const all = judge({ scanned: 5, found: 0, authFailed: 2, ownPasswordFailed: 2 }); assert.deepEqual([all.last.state, all.ok], ['ok', true], '사람이 누른 스캔은 모두 시도한다 — 거부했다는 것은 그 자리에 있다는 뜻이다');
  assert.equal(judge({ scanned: 5, found: 0, authFailed: 1, ownPasswordSkipped: 4 }).ok, false, '자기 비밀번호가 아닌 장비의 거부');
  assert.equal(judge({ scanned: 5, found: 0, authSkipped: 1, ownPasswordSkipped: 4 }).ok, false);
  assert.equal(judge({ scanned: 5, found: 0, authFailed: 0 }).ok, false, '빈 대역');
  assert.deepEqual([judge({ scanned: 5, found: 1, authFailed: 1, ownPasswordFailed: 9 }).last.ownFailed, judge({ scanned: 5, found: 1, authFailed: 0, ownPasswordFailed: 9 }).last.ownFailed], [1, undefined], '거부보다 많을 수 없다');
});

test('시작할 때의 ‘빈 대역’ 확인 — 자기 비밀번호라 로그인하지 않은 장비가 있으면 빈 것이 아니다', () => {
  assert.equal(H.knownEmpty({ found: 0 }), true); assert.equal(H.knownEmpty({ found: 0, ownPassword: 3, ownPasswordSkipped: 3 }), false);
});

test('엣지가 보낸 수는 정제한다 — 음수 · 글자 · 터무니없는 값은 싣지 않고, 모르는 엣지(칸 없음)는 예전과 같다', () => {
  const S = (l) => R.sanitizeEdgeRangeItem({ id: 'e', ranges: RANGE, last: { at: 1, state: 'ok', found: 0, authFailed: 0, ...l } }, { now: 10 }).last;
  for (const v of [-1, 'x', 1e12, 0, null, {}]) assert.deepEqual([S({ own: v }).own, S({ ownFailed: v }).ownFailed], [undefined, undefined], String(v));
  assert.deepEqual(['own' in S({}), 'ownFailed' in S({}), S({ own: '3' }).own], [false, false, 3]);
});

test('중앙의 스캔 요청(v3.127) — 끝 회신도 거부 가운데 자기 비밀번호 장비가 몇 대인지 말한다', async () => {
  const W = await import('../src/agent/idracScanWorker.js');
  const reply = (r) => W.rangeScanReply(P.lastScanOf({ at: 100, scanned: 5, ...r }));
  assert.deepEqual(reply({ found: 0, authFailed: 3, ownPasswordFailed: 2 }), { state: 'done', found: 0, authFailed: 3, ownFailed: 2 });
  assert.deepEqual([reply({ found: 2, authFailed: 0 }), W.rangeScanReply(null).state, reply({ stopped: true, found: 1 }).reason, reply({ error: 'x' }).state], [{ state: 'done', found: 2, authFailed: 0 }, 'failed', '중지됨', 'failed']);
});
