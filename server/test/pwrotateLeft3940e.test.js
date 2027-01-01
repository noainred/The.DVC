// v3.94 반증 반영의 회귀 시험 — 단계 삽입 승인 우회 · 약화 판정에 빠진 칸 · 바뀌는 칸 목록 · 대기 요청 덮어쓰기 · 엣지 등록부 포트 대조 · 줄 선 엣지 묶음(멈춤 · 인출 직전 재확인)
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwleft-e-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';   // 실제 모드의 일을 시험한다 — 데모는 등록부에 쓰지도 엣지에 맡기지도 않는다(v3.141)
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const St = await import('../src/pwrotate/settings.js');
const E = await import('../src/pwrotate/edgeOps.js');
const C = await import('../src/pwrotate/credsync.js');
const B = await import('../src/bmstor/registry.js');

const base = St.normalizeSettings({});
const weak = (patch, from = base) => St.weakenings(from, St.normalizeSettings(patch, from));

test('반증 1 — 단계를 끼워 넣어 승인 없이 닿는 비율을 올리는 것은 약화다(자리 비교만으로는 못 잡았다)', () => {
  assert.deepEqual(base.waves, [5, 25, 100]);
  assert.deepEqual(weak({ waves: [5, 25, 99, 100] }), ['waves-ratio-up']);
  assert.deepEqual(weak({ waves: [5, 25, 97, 98, 99, 100] }), ['waves-ratio-up']);
  assert.deepEqual(weak({ waves: [5, 24, 26, 100] }), ['waves-ratio-up'], '끝에서 둘째 값이 25 → 26');
  assert.deepEqual(weak({ waves: [5, 10, 25, 100] }), [], '더 잘게 나누는 것은 약화가 아니다');
  assert.deepEqual(weak({ waves: [1, 20, 100] }), []);
  assert.ok(weak({ waves: [100] }).includes('waves-fewer'));
  assert.deepEqual(St.weakenings(St.normalizeSettings({ waves: [100] }), St.normalizeSettings({ waves: [50, 100] })), ['waves-ratio-up'], '전부 승인 단계이던 것에 승인 없는 50% 를 만든다');
});

test('반증 2 — 허용 창을 넓히거나 옮기기 · 시간대 바꾸기 · 되돌리기 끔 · 재검증 끔 · Windows 재설정 방식은 약화다', () => {
  const on = St.normalizeSettings({ window: { enabled: true, start: '22:00', end: '06:00' } });
  const w = (patch) => St.weakenings(on, St.normalizeSettings(patch, on));
  assert.deepEqual(w({ window: { start: '00:00', end: '23:59' } }), ['window-moved']);
  assert.deepEqual(w({ window: { start: '20:00' } }), ['window-moved'], '넓힘');
  assert.deepEqual(w({ window: { start: '23:00', end: '07:00' } }), ['window-moved'], '옮김 — 06~07시가 새로 열린다');
  assert.deepEqual(w({ window: { start: '23:00', end: '05:00' } }), [], '좁히는 것은 약화가 아니다');
  assert.deepEqual(w({ window: { tz: 'Europe/Warsaw' } }), ['window-moved']);
  assert.deepEqual(w({ window: { tzByCorp: { 'vc-a': 'America/New_York' } } }), ['window-moved']);
  assert.deepEqual(w({ window: { enabled: false } }), ['window-off']);
  assert.deepEqual(weak({ window: { start: '00:00', end: '23:59' } }), [], '창이 꺼져 있으면 시각을 바꿔도 지금 막는 것이 없다');
  assert.deepEqual(weak({ window: { enabled: true, start: '00:00', end: '23:59' } }), [], '창을 켜는 것은 강화다');
  assert.deepEqual(weak({ revert: false }), ['revert-off']);
  assert.deepEqual(weak({ reverifyHours: 0 }), ['reverify-off']); assert.deepEqual(weak({ reverifyHours: 48 }), []);
  assert.deepEqual(weak({ winMode: 'reset' }), ['win-reset']);
  for (const code of ['window-moved', 'revert-off', 'reverify-off', 'win-reset']) assert.ok(St.WEAKEN_TEXT[code], code);
});

test('반증 3 · 11 — 승인 요청은 바뀌는 칸을 전부(전 → 후) 싣고, 다른 사람의 대기 요청을 말없이 덮어쓰지 않는다', () => {
  St._resetSettingsPendingForTest();
  const r = St.proposeSettings({ twoPerson: false, batchSize: 3, window: { enabled: true } }, { by: 'bob', approvers: 1 });
  assert.equal(r.applied, false);
  const ch = Object.fromEntries(r.pending.changes.map((c) => [c.key, c]));
  assert.deepEqual(Object.keys(ch).sort(), ['batchSize', 'twoPerson', 'window.enabled'], '약화가 아닌 칸(batchSize · 창 켜기)도 보인다');
  assert.deepEqual([ch.twoPerson.before, ch.twoPerson.after], ['true', 'false']);
  assert.deepEqual([ch.batchSize.before, ch.batchSize.after], [String(base.batchSize), '3']);
  assert.deepEqual(St.pendingSettings().changes, r.pending.changes);
  // 재확인 C — 법인별 시간대는 바뀐 법인만 편다(법인 60곳 가운데 끝쪽 하나만 바꿔도 전 → 후가 다르게 보인다)
  { const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`vc-corp-${String(i).padStart(2, '0')}`, 'Asia/Seoul']));
    const b0 = St.normalizeSettings({ window: { enabled: true, tzByCorp: many } });
    const d = St.settingsDiff(b0, St.normalizeSettings({ window: { tzByCorp: { ...many, 'vc-corp-59': 'Europe/Warsaw', 'vc-new': 'UTC' } } }, b0));
    assert.deepEqual(d, [{ key: 'window.tzByCorp.vc-corp-59', before: 'Asia/Seoul', after: 'Europe/Warsaw' }, { key: 'window.tzByCorp.vc-new', before: '(없음)', after: 'UTC' }]); }
  // 다른 사람의 새 요청 — 거절(대기 요청은 그대로)
  assert.throws(() => St.proposeSettings({ revert: false }, { by: 'carol', approvers: 1 }), (e) => e.status === 409 && e.code === 'approval-pending');
  assert.equal(St.pendingSettings().digest, r.pending.digest);
  // 같은 사람의 새 요청은 앞의 것과 합친다(v3.141 3차 YE-4 — 예전에는 앞의 것을 말없이 덮었다)
  const r2 = St.proposeSettings({ revert: false }, { by: 'bob', approvers: 1 });
  assert.notEqual(r2.pending.digest, r.pending.digest);
  assert.deepEqual(r2.pending.changes.map((c) => c.key), ['batchSize', 'revert', 'twoPerson', 'window.enabled']); assert.deepEqual(r2.merged, ['batchSize', 'twoPerson', 'window.enabled']);
  St._resetSettingsPendingForTest();
});

test('반증 4 — 엣지 등록부 갱신은 SSH 포트까지 대조한다(같은 주소 · 다른 포트의 다른 서버를 덮지 않는다)', async () => {
  const s0 = B.saveBmServer({ name: 'server-B', host: '10.0.0.1', port: 2202, username: 'root', password: 'B-own-password', os: 'linux', mounts: ['/'] });
  assert.notEqual(s0?.ok, false);
  const pwOf = () => B.listBmServersRaw().find((s) => s.name === 'server-B').password;
  const before = pwOf();
  const run = (port, extra = {}) => C.syncEdgeStored({ mode: 'change', enabled: true,
    targets: [{ key: 'bm:central-A', host: '10.0.0.1', port, family: 'linux', vcenterId: 'vc1', channel: 'ssh', ...extra }],
    results: [{ key: 'bm:central-A', state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }],
    secrets: { 'bm:central-A': { plan: { root: 'A-new-password' } } } });
  let out = await run(2201);
  assert.equal(out.updated, 0, '포트가 다른 서버는 건드리지 않는다'); assert.equal(pwOf(), before);
  out = await run(undefined);
  assert.equal(out.updated, 0, '포트를 모르는 SSH 대상은 고르지 않는다'); assert.equal(pwOf(), before);
  out = await run(2202);
  assert.equal(out.updated, 1, '같은 주소 · 같은 포트면 갱신'); assert.notEqual(pwOf(), before);
  // 재확인 A — WinRM 대상은 등록부의 Windows 항목만 고른다(같은 주소의 Linux 항목을 덮지 않는다)
  const mid = pwOf();
  out = await C.syncEdgeStored({ mode: 'change', enabled: true,
    targets: [{ key: 'bm:central-W', host: '10.0.0.1', port: 5986, family: 'windows', vcenterId: 'vc1', channel: 'winrm' }],
    results: [{ key: 'bm:central-W', state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }],
    secrets: { 'bm:central-W': { plan: { root: 'W-new-password' } } } });
  assert.equal(out.updated, 0); assert.equal(pwOf(), mid);
});

test('재확인 A — 엣지 iDRAC 등록부는 주소에 실린 포트까지 대조한다(NAT 로 포트만 다른 iDRAC)', async () => {
  const I = await import('../src/idrac/registry.js');
  const add = I.addServer({ id: 'idrac-b', name: 'idrac-B', host: 'https://10.0.9.1:8444', username: 'root', password: 'B-idrac-own', hosts: [] });
  const id = I.loadRegistry().find((x) => x.id === 'idrac-b')?.id;
  assert.ok(id, `시험 등록부에 넣었다: ${JSON.stringify(add).slice(0, 200)}`);
  assert.match(String(I.loadRegistry().find((x) => x.id === id).host), /8444/, '포트가 host 에 실려 저장된다');
  const pw = () => I.loadRegistry().find((x) => x.id === id).password;
  const before = pw();
  let r = await C.syncStored({ key: 'idrac:central-9', host: 'https://10.0.9.1:8443' }, 'root', 'A-idrac-new', { match: 'host' });
  assert.deepEqual(r.updated, []); assert.equal(pw(), before, '포트가 다른 iDRAC 은 건드리지 않는다');
  r = await C.syncStored({ key: 'idrac:central-9', host: '10.0.9.1' }, 'root', 'A-idrac-new', { match: 'host' });
  assert.deepEqual(r.updated, []); assert.equal(pw(), before, '포트 없음(443) ≠ 8444');
  r = await C.syncStored({ key: 'idrac:central-9', host: '10.0.9.1:8444' }, 'root', 'A-idrac-new', { match: 'host' });
  assert.deepEqual(r.updated, ['idrac']); assert.notEqual(pw(), before);
});

test('반증 6 — 줄 선 엣지 묶음: 멈추면 거두고(가져간 묶음은 그대로), 인출 직전에 조건을 다시 본다', async () => {
  E._resetForTest();
  const settled = (p) => { const s = { done: false, v: null }; p.then((v) => { s.done = true; s.v = v; }); return s; };
  const tick = () => new Promise((r) => setImmediate(r));
  const a = settled(E.enqueueEdgeJob('edge-q', 'change', { targets: [{ key: 'x:0' }] }, { targets: {} }, { tag: 'op-1' }));
  const b = settled(E.enqueueEdgeJob('edge-q', 'change', { targets: [{ key: 'x:1' }] }, { targets: { 'x:1': { plan: { root: 'v' } } } }, { tag: 'op-1' }));
  const c = settled(E.enqueueEdgeJob('edge-q', 'change', { targets: [{ key: 'x:2' }] }, { targets: {} }, { tag: 'op-2' }));
  const g = E.takeEdgeJobs('edge-q'); assert.equal(g.length, 1);   // a 는 가져갔다
  assert.equal(E.cancelQueuedEdgeJobs('op-1'), 1, '줄 선 b 만 거둔다'); await tick();
  assert.equal(b.done, true); assert.equal(b.v.ok, false); assert.equal(b.v.notSent, true); assert.match(b.v.reason, /보내지 않았습니다/);
  assert.equal(a.done, false, '가져간 묶음은 끝까지 받는다'); assert.equal(c.done, false, '다른 회차의 묶음은 그대로');
  assert.equal(E._peekForTest().some((j) => j.hasSecret && j.kind === 'change' && j.status === 'queued' && j.id !== g[0].id) , true);
  assert.equal(E.cancelQueuedEdgeJobs(''), 0);
  E.completeEdgeJob(g[0].id, 'edge-q', { ok: true, results: [] }); await tick(); assert.equal(a.done, true);
  E._resetForTest();
  // 인출 직전 재확인 — 조건이 깨진 묶음은 내주지 않고 닫고, 다음 묶음을 준다. 판정이 던져도 보내지 않는다.
  let stop = false;
  const d = settled(E.enqueueEdgeJob('edge-q', 'change', { targets: [{ key: 'x:3' }] }, { targets: { 'x:3': { plan: { root: 'v' } } } }, { guard: () => (stop ? '회차를 멈췄습니다' : null) }));
  const e = settled(E.enqueueEdgeJob('edge-q', 'change', { targets: [{ key: 'x:4' }] }, { targets: {} }, { guard: () => { throw new Error('boom'); } }));
  const f = settled(E.enqueueEdgeJob('edge-q', 'verify', { targets: [{ key: 'x:5' }] }, { targets: {} }));
  stop = true;
  const g2 = E.takeEdgeJobs('edge-q'); await tick();
  assert.equal(g2.length, 1); assert.equal(g2[0].kind, 'verify', '조건이 깨진 변경 묶음 둘은 건너뛴다');
  assert.equal(d.done, true); assert.equal(d.v.notSent, true); assert.match(d.v.reason, /회차를 멈췄습니다/);
  assert.equal(e.done, true); assert.equal(e.v.notSent, true); assert.equal(/boom/.test(e.v.reason), false, '오류 원문은 싣지 않는다');
  assert.equal(f.done, false);
  assert.equal(E._peekForTest().some((j) => j.hasSecret), false, '닫힌 묶음의 비밀은 남지 않는다');
  E._resetForTest();
});

test('소스 — 재검증 거부 표지 · 줄 선 묶음 재확인이 실제 경로에 배선돼 있다', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const { fileURLToPath } = await import('node:url');
  const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'pwrotate');
  const rd = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
  const runner = rd('runner.js'); const ledger = rd('ledger.js'); const cs = rd('credsync.js');
  // '끝난 계정' 을 묻는 러너의 두 질의와 공통 계정 갱신의 '전부 검증됨' 은 표지를 뺀다
  const ops = rd('ops.js');   // 만들 값 · 넣을 서버의 판정은 ops.planGaps 하나다(v3.141)
  assert.equal((runner.match(/phase = 'verified' AND plan IS NULL AND \$\{L\.NOT_STALE\(\)\}/g) || []).length, 1);
  assert.equal((ops.match(/phase = 'verified' AND plan IS NULL AND \$\{NOT_STALE\(\)\}/g) || []).length, 1);
  assert.equal(/phase = 'verified' AND plan IS NULL["'`]/.test(runner), false, '표지를 보지 않는 질의가 남지 않았다');   // 회차 만들기의 campaignDoneKeys 는 거부된 계정을 따로 읽어 ‘남은 계정’ 으로 센다
  assert.match(cs, /l\.phase = 'verified'[^"]*NOT EXISTS \(SELECT 1 FROM ledger_stale/);
  // 새 값이 검증되면 표지를 지운다
  assert.match(ledger.slice(ledger.indexOf('export async function commitVerified'), ledger.indexOf('export async function markCheck')), /DELETE FROM ledger_stale/);
  // 러너: 엣지 묶음에 회차 표지 · 인출 직전 판정(멈춤 · 허용 시간)을 싣고, 멈출 때 줄 선 묶음을 거둔다
  assert.match(runner, /tag: op\.id,/); { const g = runner.slice(runner.indexOf('guard: bindMode(() => {'), runner.indexOf('beforeStart: bindMode(markStarted')); assert.match(g, /if \(run\.stop\) return/); assert.match(g, /liveOp\(op\)\.cfg\.settings/); assert.match(g, /!windowOpen\(cur, corpsOf\(x\.t\)\)/); }
  assert.match(runner, /export function stopOp\(opId\) \{[^}]*cancelQueuedEdgeJobs\(opId/);
});
