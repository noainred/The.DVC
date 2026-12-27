// 정책 준수 현황이 **모르는 것 · 빠진 것 · 낡은 것을 ‘적용됨’ 이라 하지 않는가**(pwrotate/policyView.js · idracLink.js). 앞 시험 pwrotatePolicyView 는 상태 분류 자체를 본다.
//  실제 원장 · 등록부 · 정지 기록 · 엣지 보고 저장소를 쓴다(장비 접속 없음). 재현된 결함마다 한 시험.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwtruth-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', name: 'KR-SEL', host: '127.0.0.9', username: 'u', password: 'x' }, { id: 'vcB', name: 'PL-WAW', host: '127.0.0.8', username: 'u', password: 'x' }] }));
const P = await import('../src/pwrotate/policyView.js'); const L = await import('../src/pwrotate/ledger.js'); const { pwDb } = await import('../src/pwrotate/db.js'); const SE = await import('../src/pwrotate/storeEntry.js');
const REG = await import('../src/idrac/registry.js'); const { store } = await import('../src/store.js'); const { createAuthGuard } = await import('../src/util/authGuard.js'); const { idracAuthDev } = await import('../src/idrac/authDev.js');
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const db = await pwDb(); const DAY = 86_400_000; const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const vcenters = [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }]; const up = (o = {}) => new Map([['vcA', { status: 'connected', stale: false }], ['vcB', { status: 'connected', stale: false }], ...Object.entries(o)]);
const row = (key, over = {}) => ({ key, kind: key.startsWith('vm:') ? 'vm-linux' : key.startsWith('idrac:') ? 'idrac' : 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: key.split(':')[1], ip: '10.0.0.1', corp: 'vcA', corpName: 'KR-SEL', exec: 'local', ad: 'unknown', laps: false, vmFolder: '', twin: null, ...over });
const many = (from, n, over) => Array.from({ length: n }, (_, i) => row(`vm:${from}${i}`, over));
const view = (rows, { at = NOW, kind = 'os', vcState = up() } = {}) => P.policyRows(kind, { at, _loaded: { rows, vcenters, vcState } }); const of = (v, key) => v.rows.find((r) => r.key === key);
const op = (id, method) => db.run("INSERT INTO ops (id, campaign, kind, scope, title, status, phase, cfg, created_at, updated_at) VALUES (?,?,'os','{}','','done','wave',?,?,?)", id, id, JSON.stringify({ method, settings: {} }), NOW, NOW);
op('r1', 'random'); op('s1', 'single');
/** 실제 길(예정 → 보냄 → 확정)로 바꾼 기록 하나. ip = 그때 접속한 주소. */
async function change(key, account, daysAgo, { method = 'random', ip = '10.0.0.1', value = `V#${key}${account}${daysAgo}` } = {}) {
  await L.planValues(method === 'random' ? 'r1' : 's1', 'c', [{ key, account, value, ip }]); await L.markSent(method === 'random' ? 'r1' : 's1', key, account);
  const r = await L.commitVerified(method === 'random' ? 'r1' : 's1', 'c', key, account, { oldValue: 'Old#1', at: NOW - daysAgo * DAY, method }); assert.equal(r.ok, true); return value;
}
const wipe = () => { db.run('DELETE FROM seen_targets'); db.run('DELETE FROM seen_base'); db.run("DELETE FROM meta WHERE k LIKE 'seen%'"); };

/* iDRAC 준비 — 정지 기록은 폴러가 처음 읽기 전에 적어 둔다(실제 파일). 첫 시험보다 앞이다: 파일 중간에서 기다리면 정리(after)가 먼저 돈다 */
const at = (n) => `10.9.0.${n}`; const RND = (n) => `Rnd#Value-${n}`; const entry = (n, over = {}) => ({ id: `SVR-${n}`, name: `esx-${n}`, host: at(n), username: 'root', password: RND(n), vcenterId: 'vcA', ...over });
assert.equal(REG.importServers([entry(1), entry(2), entry(3, { password: 'Old#Common' }), entry(4)], 'replace').ok, true);
const guard = createAuthGuard({ file: 'idrac-auth-stops.json' }); for (const id of ['SVR-2', 'SVR-3']) { const e = REG.loadRegistry().find((x) => x.id === id); guard.markAuthStopped(id, idracAuthDev(e), '거부(시험)'); }
for (const n of [1, 2, 3, 4]) await change(`idrac:SVR-${n}`, 'root', 1, { ip: at(n), value: RND(n) });

test('새로 보임 — 물리 서버가 먼저 보인 법인에 VM 이 늦게 들어와도 새 서버가 아니다(출처마다 기준이 따로) · 그 뒤에 나타난 VM 만 새 서버다', async () => {
  wipe(); const bm = row('bm:p1', { corp: 'vcB', corpName: 'PL-WAW' }); const vms = many('late', 300, { corp: 'vcB', corpName: 'PL-WAW' });
  assert.equal((await view([bm])).total.fresh, 0); assert.equal((await view([bm, ...vms], { at: NOW + DAY })).total.fresh, 0, '수정 전: 300대가 통째로 새 서버');
  const v = await view([bm, ...vms, row('vm:new1', { corp: 'vcB', corpName: 'PL-WAW' }), row('bm:p2', { corp: 'vcB', corpName: 'PL-WAW' }), row('x:e1', { corp: 'vcB', corpName: 'PL-WAW' })], { at: NOW + 2 * DAY });
  assert.deepEqual(v.rows.filter((r) => r.firstSeen).map((r) => r.key), ['vm:new1', 'bm:p2', 'x:e1'], '등록부의 서버(물리 · 추가 대상)는 한 출처다'); assert.equal(v.total.fresh, 3);
  // 법인이 뒤에 바뀌어도 답이 변하지 않는다 — 적는 순간의 판정이다
  assert.deepEqual((await view([row('vm:new1', { corp: 'vcA' }), row('vm:late0', { corp: 'vcA' })], { at: NOW + 9 * DAY })).rows.map((r) => r.firstSeen), [NOW + 2 * DAY, null]);
});

test('새로 보임 — 겹친 첫 조회(시각이 앞 · 뒤 어느 쪽이 먼저 적어도)가 서로의 서버를 새 서버로 만들지 않는다', async () => {
  const rows = Array.from({ length: 4000 }, (_, i) => row(`vm:r${i}`, { corp: `c${i % 9}` }));
  for (const [a, b] of [[0, 1], [1, 0], [5, 0], [0, 0]]) { wipe(); await Promise.all([P.noteTargets('os', rows, { at: NOW + a }), P.noteTargets('os', rows, { at: NOW + b })]); assert.equal((await P.noteTargets('os', rows, { at: NOW + DAY })).size, 0, `${a} · ${b}`); }
  assert.equal(db.get('SELECT COUNT(*) n FROM seen_base').n, 9);
});

test('하루 한 번 적기 — 기동 직후 아직 받지 못한 vCenter 가 있으면 그날치를 끝낸 것으로 적지 않는다(두 시간까지)', async () => {
  wipe(); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL', status: 'connected' }, { id: 'vcB', name: 'PL-WAW', status: 'pending' }], vms: [], hosts: [] }; const mark = () => db.get("SELECT v FROM meta WHERE k = 'seenAt'")?.v;
  assert.equal(await P.noteTargetsDaily({ at: NOW, upMs: 60_000 }), true); assert.equal(mark(), undefined); assert.equal(await P.noteTargetsDaily({ at: NOW + 600_000, upMs: 660_000 }), true, '다음 틱에 다시 본다');
  assert.equal(await P.noteTargetsDaily({ at: NOW, upMs: 3 * 3_600_000 }), true); assert.equal(Number(mark()), NOW, '오래 못 받는 vCenter 때문에 매 틱 읽지 않는다');
  wipe(); store.snapshot = { ...store.get(), vcenters: store.get().vcenters.map((v) => ({ ...v, status: 'connected' })) }; await P.noteTargetsDaily({ at: NOW, upMs: 60_000 }); assert.equal(Number(mark()), NOW);
});

test('세지 못한 법인 — vCenter 상태와 그 목록에서 온 줄 수로 정한다: 물리 서버 한 대가 ‘VM 을 못 받았다’ 는 안내를 끄지 못한다 · 이월된 목록은 따로 말한다 · CSV 에도 있다', async () => {
  const bm = row('bm:p1', { corp: 'vcB', corpName: 'PL-WAW' }); const a = row('vm:a1'); const b = row('vm:b1', { corp: 'vcB', corpName: 'PL-WAW' });
  for (const code of ['pending', 'unreachable', 'maintenance', 'disabled']) { const v = await view([a, bm], { vcState: up({ vcB: { status: code, stale: false } }) }); assert.deepEqual([v.empty, v.gaps.map((g) => g.code), v.stale], [['PL-WAW'], [code], []], code); assert.ok(v.gaps[0].text); }
  let v = await view([a, bm]); assert.deepEqual([v.empty, v.gaps.map((g) => g.code)], [['PL-WAW'], ['none']]); v = await view([a, b, bm]); assert.deepEqual([v.empty, v.gaps, v.stale], [[], [], []]);
  v = await view([a, b], { vcState: up({ vcB: { status: 'unreachable', stale: true } }) }); assert.deepEqual([v.empty, v.stale, v.gaps.map((g) => g.code)], [[], ['PL-WAW'], ['stale']], '마지막으로 받은 목록은 숫자에 들어 있다 — ‘없는 법인’ 이 아니다');
  const csv = await P.policyCsv(v); assert.match(csv, /PL-WAW,\(법인 전체\),,,지금 목록이 아님,/); assert.match(await P.policyCsv(await view([a, bm], { vcState: up({ vcB: { status: 'pending' } }) })), /PL-WAW,\(법인 전체\),,,세지 않음,.*아직 수집하지 못했습니다/);
  assert.deepEqual(P.coverageGaps('esxi', [row('esxi:h1', { corp: 'vcA' }), b], vcenters, up()).map((g) => g.corp), ['vcB'], 'ESXi 는 호스트 줄로만 본다'); assert.deepEqual(P.coverageGaps('idrac', [], vcenters, up()), []);
  // 실제 목록(loadTargets)이 상태를 함께 준다
  store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL', status: 'connected' }, { id: 'vcB', name: 'PL-WAW', status: 'unreachable' }], vms: [], hosts: [] }; assert.deepEqual((await P.policyRows('os', { at: NOW })).gaps.map((g) => [g.corp, g.code]), [['vcA', 'none'], ['vcB', 'unreachable']]);
});

test('같은 서버의 두 줄 — 계정마다 나중에 바꾼 기록이 이긴다 · 결과를 모르는 쪽이 먼저다 · 두 줄이 늘 같은 답이다', async () => {
  const pair = (n) => [row(`vm:${n}`, { twin: { key: `bm:${n}`, name: `phys-${n}` } }), row(`bm:${n}`, { twin: { key: `vm:${n}`, name: n } })]; const st = async (n) => { const v = await view(pair(n)); return [of(v, `vm:${n}`).status, of(v, `bm:${n}`).status, !!of(v, `vm:${n}`).twin, !!of(v, `bm:${n}`).twin]; };
  await change('vm:t1', 'root', 20); await change('bm:t1', 'root', 1, { method: 'single' }); assert.deepEqual(await st('t1'), ['other', 'other', true, false], '수정 전: VM 줄은 옛 기록으로 ‘적용됨’');
  await change('vm:t2', 'root', 20); await L.markStale('r1', 'vm:t2', 'root'); await change('bm:t2', 'root', 1); assert.deepEqual(await st('t2'), ['ok', 'ok', true, false], '먼저 바꾼 값이 거부된 것은 나중 변경의 당연한 결과다');
  await change('bm:t3', 'root', 20); await change('vm:t3', 'root', 1); await L.markStale('r1', 'vm:t3', 'root'); assert.deepEqual((await st('t3')).slice(0, 2), ['rejected', 'rejected'], '나중에 바꾼 값이 거부됐으면 거부됨');
  await change('vm:t4', 'root', 1); await L.planValues('r1', 'c', [{ key: 'bm:t4', account: 'root', value: 'N#1' }]); await L.markSent('r1', 'bm:t4', 'root'); assert.deepEqual((await st('t4')).slice(0, 2), ['unknown', 'unknown']);
  await change('vm:t5', 'root', 1); await change('bm:t5', 'admin', 1, { method: 'single' }); const v = await view(pair('t5')); for (const k of ['vm:t5', 'bm:t5']) assert.deepEqual([of(v, k).status, of(v, k).accounts.map((a) => a.account).sort()], ['other', ['admin', 'root']], '계정이 다르면 둘 다 센다');
});

test('등록 주소를 다른 서버로 고치면 ‘확인 필요’ 다 — 물리 서버 · 추가 대상 · iDRAC(포트까지) · VM 은 주소가 바뀔 수 있어 보지 않는다 · 예전 판이 바꾼 줄은 회차가 적어 둔 주소로 견준다', async () => {
  await change('bm:mv', 'root', 1, { ip: '10.7.0.1' }); let v = await view([row('bm:mv', { ip: '10.7.0.1' })]); assert.equal(of(v, 'bm:mv').status, 'ok');
  v = await view([row('bm:mv', { ip: '10.7.0.2' })]); assert.deepEqual([of(v, 'bm:mv').status, of(v, 'bm:mv').accounts[0].why], ['unknown', 'address']); assert.match(of(v, 'bm:mv').note, /등록된 주소나 포트가 바뀌었습니다/); assert.match(await P.policyCsv(v), /등록된 주소나 포트가 바뀌었습니다/);
  assert.equal(of(await view([row('bm:mv', { ip: ' 10.7.0.1 ' })]), 'bm:mv').status, 'ok', '같은 주소의 다른 표기'); assert.equal(of(await view([row('bm:mv', { ip: '' })]), 'bm:mv').status, 'ok', '못 견주면 다르다고 하지 않는다');
  await change('vm:mv', 'root', 1, { ip: '10.1.0.1' }); assert.equal(of(await view([row('vm:mv', { ip: '10.1.0.99' })]), 'vm:mv').status, 'ok');
  assert.deepEqual([['idrac', '10.9.0.1', 'https://10.9.0.1'], ['idrac', '10.9.0.1', 'https://10.9.0.1:443/'], ['idrac', '10.9.0.1', 'https://10.9.0.1:8443'], ['idrac', '10.9.0.1', '10.9.0.2'], ['esxi', 'a', 'b'], ['bm-linux', `h${'x'.repeat(63)}`, `h${'x'.repeat(80)}`]].map((x) => P.movedFrom(...x)), [false, false, true, true, false, false], '원장의 주소는 64자까지다');
  // 짝의 기록이 다른 서버의 것이면(주소가 바뀜) 쓰지 않는다 — 자기 기록만 있으면 ‘확인 필요’ 를 말한다
  await change('bm:tw9', 'root', 5, { ip: '10.7.0.1' }); await change('vm:tw9', 'root', 1, { method: 'single' }); v = await view([row('bm:tw9', { ip: '10.7.0.9', twin: { key: 'vm:tw9', name: 'q' } }), row('vm:tw9', { ip: '10.7.0.9', twin: { key: 'bm:tw9', name: 'p' } })]); assert.deepEqual(v.rows.map((r) => r.status), ['other', 'other']);
  // 예전 판(주소 칸을 모름)이 바꾼 줄 — 이력의 회차에서 찾고 적어 둔다
  await change('bm:pre', 'root', 1, { ip: '10.7.1.1' }); db.run("UPDATE ledger SET addr = NULL, ip = '10.7.1.2' WHERE key = 'bm:pre'"); db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, ip, state) VALUES ('r1', 'bm:pre', 1, 'vcA', 'local', 'bm-linux', 'ssh', '10.7.1.1', 'changed')");
  assert.equal(of(await view([row('bm:pre', { ip: '10.7.1.2' })]), 'bm:pre').status, 'unknown', '원장의 ip 칸은 다음 회차가 덮는다 — 그것으로 견주지 않는다'); assert.match(db.get("SELECT addr FROM ledger WHERE key = 'bm:pre'").addr, /\|10\.7\.1\.1\|0$/, '그 회차가 포트를 적지 않았으면 0(모름)이다');
});

test('예정만 세운 계정은 셈에서 빠지지 않는다 — 그 뒤의 사전 점검이 ‘서버에 없음’ 으로 읽은 계정만 뺀다', async () => {
  await change('bm:pl', 'root', 1); await L.planValues('r1', 'c', [{ key: 'bm:pl', account: 'admin', value: 'P#1' }]); await L.dropPlan('r1', 'bm:pl', 'admin', 'closed'); const st = async () => { const r = of(await view([row('bm:pl')]), 'bm:pl'); return [r.status, r.accounts.map((a) => [a.account, a.status, a.why || '']).sort(), r.changedAt]; };
  assert.deepEqual(await st(), ['none', [['admin', 'none', ''], ['root', 'ok', '']], NOW - DAY], '있는 줄 아는 관리자 계정이 난수가 아니다');
  const survey = (isLocal, ts, login = 'ok') => { db.run("DELETE FROM survey WHERE key = 'bm:pl'"); db.run('INSERT INTO survey (key, op_id, ts, login, accounts) VALUES (?,?,?,?,?)', 'bm:pl', 'r1', ts, login, JSON.stringify({ isLocal, change: [], skipped: [] })); };
  survey({ admin: 'missing', root: 'local' }, NOW); assert.deepEqual(await st(), ['ok', [['admin', 'none', 'account-missing'], ['root', 'ok', '']], NOW - DAY]);
  survey({ admin: 'missing' }, NOW, 'auth'); assert.equal((await st())[0], 'none', '로그인하지 못한 점검은 근거가 아니다'); survey({ admin: 'unknown' }, NOW); assert.equal((await st())[0], 'none');
  survey({ root: 'missing' }, NOW - 2 * DAY); assert.deepEqual([(await st())[0], (await st())[1].find((x) => x[0] === 'root')], ['none', ['root', 'ok', '']], '바꾸기 전의 점검은 그 뒤의 변경을 지우지 못한다');
  await L.planValues('r1', 'c', [{ key: 'bm:pl', account: 'admin', value: 'P#2' }]); await L.markSent('r1', 'bm:pl', 'admin'); survey({ admin: 'missing' }, NOW); assert.deepEqual([(await st())[0], (await st())[1].find((x) => x[0] === 'admin')], ['unknown', ['admin', 'unknown', '']], '결과를 모르는 계정은 점검이 없다고 읽었어도 뺀 것으로 치지 않는다');
});

test('CSV — 조회가 도는 사이에 확정된 변경의 날수는 0 이다(음수 아님)', async () => { await change('bm:neg', 'root', -1); const line = (await P.policyCsv(await view([row('bm:neg')]))).split('\r\n')[1]; assert.match(line, /,0,,/); assert.doesNotMatch(line, /-\d+,/); });

test('수집기가 원장의 값으로 거부당해 멈춘 iDRAC 은 ‘바꾼 값이 거부됨’ 이다 — 다른 값(저장 계정을 갱신하지 않은 회차의 옛 값)으로 멈춘 것은 그 근거가 아니다', async () => {
  const v = await P.policyRows('idrac', { at: NOW }); assert.deepEqual(v.rows.map((r) => [r.key, r.status, r.accounts[0].why || '']), [['idrac:SVR-1', 'ok', ''], ['idrac:SVR-2', 'rejected', 'auth-stop'], ['idrac:SVR-3', 'ok', ''], ['idrac:SVR-4', 'ok', '']]);
  assert.match(of(v, 'idrac:SVR-2').note, /거부돼 멈춰/); assert.deepEqual(v.gaps, []); const all = JSON.stringify(v) + await P.policyCsv(v); for (const s of ['Rnd#', 'Old#', 'enc$']) assert.equal(all.includes(s), false, s);
});

test('엣지에만 등록된 iDRAC — 법인별 대수를 함께 준다(이 포탈이 바꿀 수 없다) · 중앙에도 있는 장비 · OME 는 세지 않는다 · 주소가 같아도 서비스 태그가 다르면 다른 장비다 · CSV 에도 있다', async () => {
  const { setCollectorServers } = await import('../src/collector/remoteInventory.js'); REG.importServers([{ id: 'SVR-1', serviceTag: 'TAGA' }], 'merge');
  setCollectorServers('edge-pl', 'PL', [...[21, 22].map((n) => ({ id: at(n), name: `pl-${n}`, host: at(n), type: 'idrac', vcenterId: 'vcB' })), { id: at(1), name: 'dup', host: `https://${at(1)}`, type: 'idrac', serviceTag: 'TAGA', vcenterId: 'vcB' }, { id: at(4), name: 'dup-notag', host: at(4), type: 'idrac', vcenterId: 'vcB' }, { id: 'ome', name: 'ome', host: '10.9.9.9', type: 'ome', vcenterId: 'vcB' }]);
  setCollectorServers('edge-us', 'US-DC', [{ id: at(1), name: 'other', host: at(1), type: 'idrac', serviceTag: 'TAGZ' }]);
  const v = await P.policyRows('idrac', { at: NOW }); assert.deepEqual(v.edgeOnly, { total: 3, corps: [{ corp: 'vcB', corpName: 'PL-WAW', n: 2 }, { corp: '', corpName: 'US-DC', n: 1 }], waiting: 0 }); assert.equal(v.total.total, 4, '대상 셈에는 넣지 않는다');
  assert.match(await P.policyCsv(v), /PL-WAW,\(법인 엣지에만 등록된 iDRAC 2대\),,iDRAC,세지 않음,/); assert.equal((await view([row('vm:z')])).edgeOnly, null);
  const CR = await import('../src/collector/registry.js'); for (const id of ['edge-pl', 'edge-new', 'edge-off']) assert.equal(CR.addCollector({ id, name: id, url: 'https://10.254.0.9:8443', token: 't'.repeat(32), enabled: id !== 'edge-off' }, { admin: true }).ok, true); const w = await P.policyRows('idrac', { at: NOW });
  assert.equal(w.edgeOnly.waiting, 1, '등록부를 보낸 적 없는 엣지(꺼 둔 것은 빼고)'); assert.match(await P.policyCsv(w), /목록을 받지 못한 엣지 1곳/); assert.doesNotMatch(await P.policyCsv(v), /목록을 받지 못한/);
});

test('표지를 모르던 판이 바꾼 iDRAC — 원장의 값과 등록부의 값이 같은 항목에만 표지를 채운다 · 두 번째는 쓰지 않는다', async () => {
  const LK = await import('../src/pwrotate/idracLink.js'); const bare = () => { for (const x of REG.loadRegistry()) { REG.updateServer(x.id, { password: 'tmp#1' }); REG.updateServer(x.id, { password: x.password }); } assert.ok(REG.loadRegistry().every((x) => !x.pwBy), '사람이 다른 값을 넣으면 표지가 떨어진다'); }; bare();
  const log = console.log; console.log = () => {}; try { assert.equal(await LK.fillRotateMarks(), 3); assert.equal(await LK.fillRotateMarks(), 0); bare(); wipe(); await P.noteTargetsDaily({ at: NOW }); } finally { console.log = log; }
  assert.deepEqual(REG.loadRegistry().map((x) => [x.id, x.pwBy || '']), [['SVR-1', 'rotate'], ['SVR-2', 'rotate'], ['SVR-3', ''], ['SVR-4', 'rotate']]); assert.equal(SE.idracAddr(at(1)).port, 443);
});
