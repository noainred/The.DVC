/**
 * v3.133 Windows Hyper-V — 등록 · 수집 · 엣지 수신 · 조회 범위 · 서비스 인벤토리 연동 회귀.
 *
 * 무엇을 고정하나(되돌리면 재발하는 것만):
 *  ① 수집 스크립트는 읽기 전용이고 명령 길이가 Windows 명령줄 상한 안이다
 *  ② 못 읽은 값은 0 이 아니다(실패 호스트 · 꺼진 VM · 읽은 호스트 없음)
 *  ③ 첫 인증 실패 뒤에는 남은 호스트를 시도하지 않는다(계정 잠금) · 주기 수집은 인증 정지된 등록을 건너뛴다
 *  ④ 접속처가 넓어지면(주소 추가 · 계정 · 포트 변경) 저장 비밀번호를 승계하지 않는다 — 빼기만 하면 승계
 *  ⑤ 응답에 비밀번호가 없다 · 비관리자 판본에는 접속 주소가 없다 · 범위 밖은 목록에서 빠지고 단건은 404
 *  ⑥ 엣지가 보낸 것은 인증된 agent 이름으로 · 위임받지 않은 등록은 버린다 · clusterNodes 가 공용 정제에 지워지지 않는다
 *  ⑦ Hyper-V VM 은 폴더 · 태그 없이 이름 규칙으로만 분류된다 · 못 읽은 등록의 hv: 고정은 유령이 아니라 보류
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hyperv-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live'; // 데모 시드가 끼어들지 않게

let collect, shape, reg, poller, view, edge, apiRoute, resolve, build;
before(async () => {
  collect = await import('../src/hyperv/collect.js');
  shape = await import('../src/hyperv/shape.js');
  reg = await import('../src/hyperv/registry.js');
  poller = await import('../src/hyperv/poller.js');
  view = await import('../src/hyperv/view.js');
  edge = await import('../src/central/hypervEdge.js');
  apiRoute = await import('../src/routes/api/hyperv.js');
  resolve = await import('../src/servicemap/resolve.js');
  build = await import('../src/servicemap/build.js');
});
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const GB = 1024 ** 3;
/** 호스트 한 대의 PowerShell 출력(JSON 한 줄). */
const hostJson = (name, vms = []) => JSON.stringify({
  v: 1, name, errors: [], lp: 32, memBytes: 256 * GB, serial: `SN-${name}`, model: 'PowerEdge R750', vendor: 'Dell Inc.', os: 'Windows Server 2022',
  freeKb: 64 * 1024 * 1024, upSec: 3600, cpuPct: 20, vms,
});
const vmOn = (id, name) => ({ id, name, state: 'Running', cpu: 4, cpuPct: 11, memAssigned: 8 * GB, memStartup: 8 * GB, memDemand: 4 * GB, diskBytes: 100 * GB });
const vmOff = (id, name) => ({ id, name, state: 'Off', cpu: 2, cpuPct: 0, memAssigned: 0, memStartup: 4 * GB, memDemand: 0 });

test('① 수집 스크립트: 읽기 전용 cmdlet 만 · 명령 길이는 Windows 명령줄 상한 안', () => {
  assert.ok(collect.HYPERV_COMMAND.length < 8000, `명령 ${collect.HYPERV_COMMAND.length}자 — cmd.exe 상한(8191)에 가깝다`);
  assert.match(collect.HYPERV_COMMAND, /^powershell\.exe -NoLogo -NoProfile -NonInteractive -InputFormat None -EncodedCommand [A-Za-z0-9+/=]+$/);
  const b64 = collect.HYPERV_COMMAND.split(' ').pop();
  assert.equal(Buffer.from(b64, 'base64').toString('utf16le'), collect.HYPERV_SCRIPT, '인코딩된 스크립트가 원문과 다르다');
  // 상태를 바꾸는 동사는 하나도 없어야 한다(조회만 — 전원 · 체크포인트 · 이동 없음)
  const bad = collect.HYPERV_SCRIPT.match(/\b(Set|Start|Stop|New|Remove|Restart|Suspend|Resume|Move|Checkpoint|Restore|Save|Enable|Disable|Add|Rename|Invoke|Import|Export)-[A-Za-z]+/g) || [];
  // New-Object 는 출력 인코딩 객체(System.Text.UTF8Encoding)를 만드는 한 곳뿐이다 — 그 밖의 New-* 는 막는다
  assert.deepEqual(bad.filter((x) => x !== 'New-Object'), [], `상태를 바꿀 수 있는 cmdlet: ${bad.join(', ')}`);
  assert.deepEqual(collect.HYPERV_SCRIPT.match(/New-Object\s+[\w.]+/g), ['New-Object System.Text.UTF8Encoding']);
  assert.doesNotMatch(collect.HYPERV_SCRIPT, /\biex\b|DownloadString|Start-Process/i);
});

test('② 파서: 배너가 섞여도 JSON 을 읽고 · 바이트를 MB/GB 로 · 꺼진 VM 의 사용률과 수요 0 은 null', () => {
  const r = collect.parseHostOutput(`Windows PowerShell\r\n${hostJson('HV1', [vmOn('AAAA-1', 'erp-01'), vmOff('BBBB-2', 'old')])}\r\n`, { address: '10.1.1.1' });
  assert.equal(r.host.ok, true);
  assert.equal(r.host.memTotalMB, 256 * 1024);
  assert.equal(r.host.lp, 32);
  const [on, off] = r.vms.map((v) => shape.normVm(v));
  assert.equal(on.id, 'aaaa-1', 'VMId 는 소문자로 맞춘다(키 안정)');
  assert.equal(on.memAssignedMB, 8192); assert.equal(on.memDemandMB, 4096); assert.equal(on.powered, true);
  assert.equal(off.powered, false);
  assert.equal(off.cpuPct, null, '꺼진 VM 의 CPU 0% 는 측정값이 아니다');
  assert.equal(off.memDemandMB, null, '수요 0 은 못 읽은 것이다');
});

test('② 파서: JSON 이 없거나 VM 목록을 못 읽었으면 실패다(VM 0대로 읽지 않는다)', () => {
  assert.equal(collect.parseHostOutput('Access is denied.', { address: 'h' }).ok, false);
  const r = collect.parseHostOutput(JSON.stringify({ v: 1, name: 'HV1', vmsError: 'You do not have the required permission', vms: [] }), { address: 'h' });
  assert.equal(r.ok, false); assert.match(r.error, /VM 목록을 읽지 못했습니다/);
  assert.equal(collect.parseHostOutput(JSON.stringify({ v: 1, name: 'HV1' }), { address: 'h' }).ok, false, 'vms 가 없는 출력을 VM 0대로 읽었다');
});

test('② 요약: 읽은 호스트가 없으면 수량은 null · 일부만 읽으면 partial 이고 읽은 만큼만', async () => {
  const none = shape.summarize(shape.emptySnapshot({ id: 'x', name: 'x', vcenterId: 'vc1', hosts: ['10.1.1.1'] }, '연결 실패'));
  assert.equal(none.vms, null); assert.equal(none.cpuPct, null); assert.equal(none.memTotalGB, null);
  assert.equal(shape.poweredOf('Running'), true); assert.equal(shape.poweredOf('Off'), false); assert.equal(shape.poweredOf('Starting'), null);
});

test('③ 첫 인증 실패 뒤에는 남은 호스트에 접속하지 않는다(계정 잠금 방지)', async () => {
  const tried = [];
  const snap = await collect.collectRegistration({ id: 'hv-a', name: 'a', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.1.1.1', '10.1.1.2', '10.1.1.3'] }, {
    exec: async (addr) => { tried.push(addr); if (addr === '10.1.1.2') throw new Error('All configured authentication methods failed'); return { stdout: hostJson('HV1', [vmOn('a-1', 'erp-01')]), stderr: '' }; },
  });
  assert.deepEqual(tried, ['10.1.1.1', '10.1.1.2'], '인증 실패 뒤 셋째 호스트를 시도했다');
  assert.equal(snap.ok, true); assert.equal(snap.partial, true);
  assert.equal(collect.snapshotAuthFailed(snap), false, '읽은 호스트가 있으면 등록 전체를 멈추지 않는다(그 호스트만 건너뛴다 — 아래)');
  assert.equal(snap.hosts[1].authFailed, true);
  // 주기 수집: 지난번 인증에 실패한 호스트는 다시 로그인하지 않고, 나머지는 계속 읽는다
  const tried2 = [];
  const snap2 = await collect.collectRegistration({ id: 'hv-a', name: 'a', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.1.1.1', '10.1.1.2', '10.1.1.3'] }, {
    skipHosts: new Set(['10.1.1.2']), exec: async (addr) => { tried2.push(addr); return { stdout: hostJson(`HV-${addr}`, []), stderr: '' }; },
  });
  assert.deepEqual(tried2, ['10.1.1.1', '10.1.1.3']);
  assert.equal(snap2.hosts[1].authSkipped, true, '건너뛴 호스트의 표지가 사라지면 다음 주기에 다시 로그인한다');
  assert.notEqual(snap2.hosts[1].authFailed, true, '건너뜀을 authFailed 로 실으면 이번 주기의 인증 실패로 읽힌다(점검 I-1)');
  // 건너뛴 호스트만 남고 나머지가 인증과 무관하게 실패한 주기 — 로그인 시도가 없었으므로 인증 정지가 아니다
  const skipOnly = await collect.collectRegistration({ id: 'hv-a', name: 'a', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.1.1.1', '10.1.1.2'] }, {
    skipHosts: new Set(['10.1.1.2']), exec: async () => { throw new Error('Timed out while waiting for handshake'); },
  });
  assert.equal(skipOnly.ok, false);
  assert.equal(collect.snapshotAuthFailed(skipOnly), false, '로그인 시도 없이 인증 정지로 굳는다(점검 I-1)');
  // 비밀번호가 없는 등록은 접속하지 않는다(빈 비밀번호 로그인도 실패 횟수를 올린다) — exec 를 주지 않은 실제 경로
  const noPw = await collect.collectRegistration({ id: 'hv-n', name: 'n', vcenterId: 'vc1', kind: 'standalone', hosts: ['10.255.255.1'], username: 'u', password: '' });
  assert.equal(noPw.ok, false); assert.match(noPw.error, /비밀번호가 없습니다/); assert.ok(noPw.durationMs < 1000, '비밀번호 없이 접속을 시도했다');
  assert.equal(collect.snapshotAuthFailed(noPw), false);
  // 시한 초과 문구에 명령 전문(base64)을 싣지 않는다
  const tmo = await collect.collectRegistration({ id: 'hv-t', name: 't', vcenterId: 'vc1', kind: 'standalone', hosts: ['10.1.1.1'] }, { exec: async () => { throw new Error(`SSH exec 타임아웃(90s): ${collect.HYPERV_COMMAND}`); } });
  assert.equal(tmo.hosts[0].error, 'SSH exec 타임아웃(90s)');
  const allFail = await collect.collectRegistration({ id: 'hv-b', name: 'b', vcenterId: 'vc1', kind: 'standalone', hosts: ['10.1.1.9'] }, { exec: async () => { throw new Error('All configured authentication methods failed'); } });
  assert.equal(collect.snapshotAuthFailed(allFail), true);
  const s = shape.summarize(snap);
  assert.equal(s.hostsOk, 1); assert.equal(s.hostsFailed, 2); assert.equal(s.vms, 1);
  assert.deepEqual(snap.unlistedNodes, [], '못 읽은 호스트가 있으면 "등록에 없는 노드" 를 단정하지 않는다');
});

test('④ 등록부: 비밀번호는 응답에 없고 파일은 0600 · 접속처가 넓어지면 저장 비밀번호를 버린다', () => {
  reg._resetForTest();
  const bad = reg.saveDevice({ name: 'x', vcenterId: 'vc1', kind: 'standalone', hosts: ['10.1.1.1', '10.1.1.2'], username: 'u', password: 'p' });
  assert.equal(bad.ok, false, '독립 호스트에 주소 2개를 받았다');
  assert.equal(reg.saveDevice({ name: 'x', vcenterId: 'vc1', kind: 'cluster', hosts: ['169.254.169.254'], username: 'u', password: 'p' }).ok, false, '링크로컬 주소를 받았다');
  assert.equal(reg.saveDevice({ name: 'x', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.1.1.1; rm -rf /'], username: 'u', password: 'p' }).ok, false, '주소 형식 검증이 없다');

  const a = reg.saveDevice({ name: 'HV-A', vcenterId: 'vc1', kind: 'cluster', hosts: '10.1.1.1\n10.1.1.2', username: 'CORP\\svc', password: 'S3cret!' });
  assert.equal(a.ok, true, a.reason);
  assert.equal(a.device.password, undefined); assert.equal(a.device.hasPassword, true);
  assert.ok(!JSON.stringify(reg.listDevices()).includes('S3cret!'));
  const mode = fs.statSync(path.join(tmp, 'hyperv.json')).mode & 0o777;
  assert.equal(mode, 0o600, `hyperv.json 권한 ${mode.toString(8)}`);

  // 주소를 빼기만 — 승계
  const less = reg.saveDevice({ id: a.device.id, name: 'HV-A', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.1.1.1'], username: 'CORP\\svc' });
  assert.equal(less.ok, true); assert.equal(less.droppedSecrets, undefined);
  assert.equal(reg.getDeviceWithSecret(a.device.id).password, 'S3cret!');
  // 주소 추가 — 폐기(저장 비밀번호가 새 주소로 나가지 않게)
  const more = reg.saveDevice({ id: a.device.id, name: 'HV-A', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.1.1.1', '10.9.9.9'], username: 'CORP\\svc' });
  assert.deepEqual(more.droppedSecrets, ['password']);
  assert.equal(reg.getDeviceWithSecret(a.device.id).password || '', '');
  assert.equal(reg.hypervAccessMoved({ hosts: ['a.corp'], username: 'u', sshPort: 22 }, { hosts: ['A.CORP'], username: 'u', sshPort: 22 }), false, 'DNS 이름 대소문자만 다른 것은 같은 접속처');
  assert.equal(reg.hypervAccessMoved({ hosts: ['a'], username: 'u', sshPort: 22 }, { hosts: ['a'], username: 'u2', sshPort: 22 }), true);
  assert.equal(reg.hypervAccessMoved({ hosts: ['a'], username: 'u', sshPort: 22 }, { hosts: ['a'], username: 'u', sshPort: 2222 }), true);

  // 같은 호스트를 다른 등록에 또 넣지 않는다(VM 이 두 번 세진다)
  assert.equal(reg.saveDevice({ name: 'HV-dup', vcenterId: 'vc2', kind: 'standalone', hosts: ['10.1.1.1'], username: 'u', password: 'p' }).ok, false);
});

test('③⑤ 폴러 · 조회: 실패하면 직전 값을 낡은 값으로 남기고 · 인증 정지 뒤 주기 수집은 접속하지 않는다 · 범위와 주소 가림', async () => {
  reg._resetForTest(); poller._resetForTest();
  for (const d of reg.listDevices()) reg.deleteDevice(d.id);
  const a = reg.saveDevice({ name: 'HV-A', vcenterId: 'vc1', kind: 'standalone', hosts: ['10.1.1.1'], username: 'u', password: 'p' }).device;
  const b = reg.saveDevice({ name: 'HV-B', vcenterId: 'vc2', kind: 'standalone', hosts: ['10.2.2.2'], username: 'u', password: 'p' }).device;
  const okExec = async () => ({ stdout: hostJson('HV1', [vmOn('a-1', 'erp-01'), vmOff('b-2', 'old')]), stderr: '' });
  assert.equal((await poller.collectNow(a.id, { exec: okExec })).ok, true);
  assert.equal((await poller.collectNow(b.id, { exec: okExec })).ok, true);

  // 조회 라우트 — 가짜 라우터로 핸들러를 직접 부른다
  const routes = {};
  apiRoute.registerHyperv({ get: (p, ...h) => { routes[p] = h[h.length - 1]; } });
  const call = (p, user, params = {}) => { let status = 200; let body = null; const res = { status(c) { status = c; return this; }, json(x) { body = x; return this; } }; routes[p]({ user, params }, res); return { status, body }; };
  const admin = { username: 'adm', role: 'admin' };
  const scoped = { username: 'v1', role: 'viewer', scope: { vcenters: ['vc1'] } };

  const all = call('/hyperv', admin).body.items;
  assert.equal(all.length, 2);
  assert.ok(!JSON.stringify(all).includes('10.1.1.1'), '목록에 접속 주소가 실렸다');
  assert.ok(!/"username"|"password"/.test(JSON.stringify(all)), '목록에 계정이 실렸다');
  assert.deepEqual(call('/hyperv', scoped).body.items.map((x) => x.id), [a.id], '범위 밖 등록이 목록에 보인다');
  assert.equal(call('/hyperv/:id', scoped, { id: b.id }).status, 404, '범위 밖 단건은 404(존재 은닉)');
  assert.equal(call('/hyperv/:id', admin, { id: 'nope' }).status, 404);
  const mine = call('/hyperv/:id', scoped, { id: a.id }).body;
  assert.equal(mine.addressHidden, true);
  assert.ok(mine.hosts.length === 1 && !('address' in mine.hosts[0]), '비관리자 판본에 접속 주소가 실렸다');
  assert.equal(call('/hyperv/:id', admin, { id: a.id }).body.hosts[0].address, '10.1.1.1');
  assert.equal(mine.summary.vms, 2); assert.equal(mine.summary.vmsOn, 1);

  // 실패 → 직전 값이 낡은 값으로 남는다(구성원 · 분류가 흔들리지 않게), 인증 실패면 정지
  let hits = 0;
  const authFail = async () => { hits++; throw new Error('All configured authentication methods failed'); };
  const f = await poller.collectNow(a.id, { exec: authFail });
  assert.equal(f.ok, false); assert.ok(f.authStopped, '인증 실패가 정지로 기록되지 않았다');
  const e = view.hypervEntries().find((x) => x.reg.id === a.id);
  assert.equal(e.state, 'stale'); assert.equal(e.snap.vms.length, 2, '실패 한 번에 VM 목록이 비었다');
  assert.equal(view.isLiveState(e.state), false);
  // 주기 수집은 정지된 등록에 접속하지 않는다(자동 재시도 금지)
  const again = await poller.collectNow(a.id, { periodic: true, exec: authFail });
  assert.equal(again.skipped, true); assert.equal(hits, 1, '인증 정지된 등록에 주기 수집이 다시 로그인했다');
  // 일부만 읽는 클러스터: 인증에 실패한 노드는 주기 수집이 다시 로그인하지 않는다 · 사람이 누른 수집은 전부 다시 시도한다
  const c = reg.saveDevice({ name: 'HV-C', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.3.3.1', '10.3.3.2'], username: 'u', password: 'p' }).device;
  const seen = [];
  const mixed = async (addr) => { seen.push(addr); if (addr === '10.3.3.2') throw new Error('All configured authentication methods failed'); return { stdout: hostJson('N1', []), stderr: '' }; };
  assert.equal((await poller.collectNow(c.id, { exec: mixed })).partial, true);
  await poller.collectNow(c.id, { periodic: true, exec: mixed });
  await poller.collectNow(c.id, { periodic: true, exec: mixed });
  assert.deepEqual(seen, ['10.3.3.1', '10.3.3.2', '10.3.3.1', '10.3.3.1'], '주기 수집이 인증 실패 노드에 다시 로그인했다');
  await poller.collectNow(c.id, { exec: mixed });
  assert.equal(seen.filter((x) => x === '10.3.3.2').length, 2, '사람이 누른 수집은 실패 노드도 다시 시도해야 한다');
  // 호스트 의사 행(통합 서버 인벤토리의 가상화 호스트 분류)에는 낡은 값도 남는다 — 수집 한 번 실패에 서버가 '베어메탈' 로 넘어가지 않게
  const pseudo = view.hypervPseudoHosts();
  assert.ok(pseudo.some((h) => h.hypervId === a.id));
  assert.ok(pseudo.some((h) => h.hypervId === b.id && h.platform === 'hyperv' && h.serviceTag === 'SN-HV1'));
});

test('⑥ 중앙 수신: 인증된 agent 이름으로 저장 · clusterNodes 보존 · 모르는 필드와 문자열 수치 정제', () => {
  edge._resetForTest();
  const r = edge.saveEdgeHyperv('Edge-PL', [{
    id: 'hv-e1', name: 'HV-PL', vcenterId: 'vc-pl', kind: 'cluster', agent: 'someone-else', ok: true, collectedAt: 1000,
    cluster: 'CL1', clusterNodes: [{ name: 'N1', state: 'Up' }, { name: 'N2', state: 'Down' }],
    hosts: [{ address: '10.5.5.1', name: 'N1', ok: true, lp: '16', memTotalMB: '65536', evil: '<script>' }],
    vms: [{ id: 'V-1', name: 'mes-01', state: 'Running', cpuCount: '4', memAssignedMB: 4096 }, { id: 'v-1', name: 'dup', state: 'Running' }],
    password: 'leak', extra: { a: 1 },
  }]);
  assert.equal(r.ok, true); assert.equal(r.count, 1);
  const [s] = edge.edgeHypervSnapshots();
  assert.equal(s.agent, 'Edge-PL', '본문이 말한 agent 를 믿었다');
  assert.equal(s.clusterNodes.length, 2, '공용 정제가 clusterNodes 를 지웠다');
  assert.equal(s.hosts[0].lp, 16); assert.equal(s.hosts[0].evil, undefined);
  assert.equal(s.password, undefined); assert.equal(s.extra, undefined);
  assert.equal(s.vms.length, 1, 'VMId 중복(대소문자)이 두 대로 들어왔다');
  assert.equal(s.vms[0].cpuCount, 4);
  // 보고가 끊기면 지우지 않고 낡았다고 표지한다
  const late = edge.edgeHypervSnapshots(Date.now() + edge.HYPERV_EDGE_STALE_MS + 1000);
  assert.equal(late.length, 1); assert.equal(late[0].stale, true); assert.equal(late[0].edgeSilent, true);
});

test('⑥ 중앙 수신 라우트: 위임받지 않은 등록 · 중앙 직접 수집 등록의 스냅샷은 버리고 · 실패 스냅샷의 수집 시각을 지어내지 않는다', async () => {
  reg._resetForTest(); edge._resetForTest();
  for (const d of reg.listDevices()) reg.deleteDevice(d.id);
  // 엣지 이름은 아는 이름만 받는 것은 관리 라우트(pickAgent)가 한다 — 등록부는 받은 대로 저장한다
  const mine = reg.saveDevice({ name: 'HV-PL', vcenterId: 'vc-pl', kind: 'standalone', hosts: ['10.5.5.1'], username: 'u', password: 'p', agent: 'edge-pl' }).device;
  const other = reg.saveDevice({ name: 'HV-US', vcenterId: 'vc-us', kind: 'standalone', hosts: ['10.6.6.1'], username: 'u', password: 'p', agent: 'edge-us' }).device;
  const direct = reg.saveDevice({ name: 'HV-KR', vcenterId: 'vc-kr', kind: 'standalone', hosts: ['10.7.7.1'], username: 'u', password: 'p' }).device;
  const { centralRouter } = await import('../src/routes/central.js');
  const layer = centralRouter.stack.find((l) => l.route?.path === '/hyperv-data' && l.route.methods.post);
  assert.ok(layer, '/hyperv-data 라우트가 없다');
  assert.ok(layer.route.stack.length >= 2, '/hyperv-data 에 인증 미들웨어가 없다');
  const handler = layer.route.stack[layer.route.stack.length - 1].handle;
  const post = async (body, agent = 'edge-pl') => { let status = 200; let out = null; const res = { status(c) { status = c; return this; }, json(x) { out = x; return this; } }; await handler({ body, centralAuth: { mode: 'agent', agent }, query: {} }, res); return { status, out }; };
  const future = Date.now() + 86_400_000;
  const snapOf = (d, extra = {}) => ({ id: d.id, name: d.name, vcenterId: d.vcenterId, ok: true, collectedAt: future, hosts: [{ address: d.hosts[0], name: 'N', ok: true, lp: 8, memTotalMB: 1024 }], vms: [{ id: `${d.id}-v`, name: 'vm', state: 'Running' }], ...extra });
  const r = await post({ agent: 'edge-us', snapshots: [snapOf(mine), snapOf(other), snapOf(direct), { id: mine.id + 'x', ok: true }] });
  assert.equal(r.status, 200, JSON.stringify(r.out));
  const kept = edge.edgeHypervSnapshots();
  assert.deepEqual(kept.map((s) => s.id), [mine.id], '남의 등록 · 중앙 직접 등록 · 모르는 id 가 저장됐다');
  assert.equal(kept[0].agent, 'edge-pl', '본문의 agent 로 저장됐다(개별 토큰의 이름이어야 한다)');
  assert.ok(kept[0].collectedAt <= Date.now(), '엣지의 미래 시각을 그대로 받았다');
  // 실패 스냅샷(collectedAt 없음)은 '방금 읽음' 이 되지 않는다
  await post({ snapshots: [{ id: mine.id, name: 'HV-PL', vcenterId: 'vc-pl', ok: false, error: 'timeout', failedAt: future, hosts: [], vms: [] }] });
  const [failed] = edge.edgeHypervSnapshots();
  assert.equal(failed.ok, false); assert.equal(failed.collectedAt, null, '못 읽은 스냅샷에 수집 시각이 생겼다');
  assert.ok(failed.failedAt <= Date.now());
  // 공유 토큰(agent 바인딩 없음 — mode 'shared')이어도 **중앙 직접 수집 등록**의 스냅샷은 받지 않는다(onlyDelegated).
  //   개별 토큰 경로는 뒤의 '이 엣지 몫' 필터가 같은 것을 걸러 주므로, 이 사례가 없으면 앞 검사를 지워도 테스트가 통과한다(변이 M2 생존 → 추가).
  edge._resetForTest();
  { let status = 200; let out = null; const res = { status(c) { status = c; return this; }, json(x) { out = x; return this; } };
    await handler({ body: { agent: 'edge-kr', snapshots: [snapOf(direct)] }, centralAuth: { mode: 'shared', agent: null }, query: {}, headers: {}, get() { return ''; } }, res);
    assert.equal(status, 200, JSON.stringify(out));
    assert.deepEqual(edge.edgeHypervSnapshots().map((x) => x.id), [], '공유 토큰이 중앙 직접 수집 등록의 값을 덮었다'); }
  await post({ snapshots: [{ id: mine.id, name: 'HV-PL', vcenterId: 'vc-pl', ok: false, error: 'timeout', failedAt: future, hosts: [], vms: [] }] });
  // 화면 판정: 위임 등록은 그 엣지 것만 본다(다른 엣지가 같은 id 로 보낸 것은 쓰지 않는다)
  const st = view.hypervEntries().find((x) => x.reg.id === mine.id);
  assert.equal(st.state, 'error');
  assert.equal(view.hypervEntries().find((x) => x.reg.id === other.id).state, 'pending');
});

test('⑦ 분류: Hyper-V VM 은 이름 규칙으로 들어가고, 규칙이 없으면 전용 사유로 미지정(폴더 · 태그 사유가 아니다)', () => {
  const map = { corps: { vc1: { services: [{ id: 's-erp', name: 'ERP' }], folderRules: [{ prefix: '/', serviceId: 's-erp' }], aliases: [], nameRules: [{ match: 'prefix', value: 'erp-', serviceId: 's-erp' }], tagEnabled: true } } };
  const idx = resolve.buildIndex(map);
  const hv = (name) => ({ key: `hv:reg1:${name}`, kind: 'vm', platform: 'hyperv', corp: 'vc1', name, folderPath: null, tags: [] });
  const hit = resolve.autoResolve(hv('erp-01'), idx, { tagCategory: 'service' });
  assert.equal(hit.serviceId, 's-erp'); assert.equal(hit.src, 'rule');
  const miss = resolve.autoResolve(hv('web-01'), idx, { tagCategory: 'service' });
  assert.equal(miss.serviceId, null); assert.equal(miss.reason, 'hyperv-no-name-rule', `사유 ${miss.reason}`);
  // vSphere VM 의 같은 상황은 예전 사유 그대로(판정 순서를 바꾸지 않았다)
  const vs = resolve.autoResolve({ key: 'iu:x', kind: 'vm', corp: 'vc1', name: 'web-01', folderPath: null, tags: [] }, idx, { tagCategory: 'service' });
  assert.notEqual(vs.reason, 'hyperv-no-name-rule');
});

test('⑦ 유령 판정: 못 읽은 등록의 hv: 고정은 보류 · 온전히 읽었는데 없으면 유령 · Hyper-V VM 만 있는 법인이 vSphere VM 고정을 유령으로 풀지 않는다', () => {
  const map = { corps: { vc1: { services: [{ id: 's1', name: 'ERP' }], folderRules: [], aliases: [], nameRules: [] } } };
  const members = [{ key: 'hv:reg1:live', kind: 'vm', platform: 'hyperv', corp: 'vc1', name: 'erp-01', folderPath: null, aliasKeys: [] }];
  const pins = {
    'hv:reg1:live': { serviceId: 's1', corp: 'vc1' },
    'hv:reg1:gone': { serviceId: 's1', corp: 'vc1' },
    'hv:reg2:gone': { serviceId: 's1', corp: 'vc1' },
    'iu:vsphere-vm': { serviceId: 's1', corp: 'vc1' },
  };
  const q = build.buildInventory({ members, map, pins, hypervHold: new Set(['reg2']) }).queues;
  assert.deepEqual(q.ghosts.map((g) => g.key), ['hv:reg1:gone'], '온전히 읽은 등록에서 사라진 VM 만 유령이다');
  const held = Object.fromEntries(q.ghostsHeld.map((g) => [g.key, g.held]));
  assert.equal(held['hv:reg2:gone'], 'hyperv-unread');
  assert.equal(held['iu:vsphere-vm'], 'corp-no-vms', 'Hyper-V VM 을 vSphere VM 으로 세어 iu: 고정을 유령으로 풀었다');
});

test('⑧ 법인 사용률: Hyper-V 호스트는 Hyper-V 수집값으로 채우고(출처 hyperv) · vCenter 가 안 읽혀도 그 값을 쓰며 · 낡은 등록 · 못 읽은 호스트는 못 읽음이다', async () => {
  const { judgeServer, buildCorpUsage } = await import('../src/corpusage/build.js');
  const now = Date.now();
  const hvHost = { connectionState: 'CONNECTED', cpuUsagePct: 41, memUsagePct: 63, usageSrc: 'hyperv' };
  const a = judgeServer({ role: 'virt', host: hvHost, now, freshMs: 60_000, vcUnread: null });
  assert.deepEqual([a.state, a.cpuPct, a.memPct, a.src], ['ok', 41, 63, 'hyperv']);
  // 그 법인 vCenter 가 안 읽혀도 Hyper-V 값은 지금 값이다(다른 수집 경로) — ESXi 호스트는 예전 그대로 오래됨
  assert.equal(judgeServer({ role: 'virt', host: hvHost, now, freshMs: 60_000, vcUnread: 'maintenance' }).state, 'ok');
  const esx = judgeServer({ role: 'virt', host: { connectionState: 'CONNECTED', cpuUsagePct: 41, memUsagePct: 63 }, now, freshMs: 60_000, vcUnread: 'maintenance' });
  assert.equal(esx.state, 'stale'); assert.equal(esx.src, 'vcenter');
  assert.equal(judgeServer({ role: 'virt', host: { connectionState: 'CONNECTED', cpuUsagePct: 41, memUsagePct: 63 }, now, freshMs: 60_000 }).src, 'vcenter');
  // 집계: 출처별 대수에 hyperv 가 따로 선다(vcenter 로 세지 않는다)
  const out = buildCorpUsage({ vcenters: [{ id: 'vc1', name: 'A' }], virtHosts: [{ name: 'HV-N1', vcenterId: 'vc1', serviceTag: 'SVC0001', cpuCores: 32, memGB: 256, platform: 'hyperv' }],
    hostByKey: new Map([['vc1|hv-n1', hvHost]]), now, freshMs: 60_000 });
  const corp = out.corps.find((c) => c.vcenterId === 'vc1');
  assert.equal(corp.virt.src.hyperv, 1); assert.equal(corp.virt.src.vcenter, 0); assert.equal(corp.virt.unread, 0);

  // view.hypervHostUsageMap: 지금 읽은 등록의 읽은 호스트만 · 메모리 = (전체 − 여유) / 전체
  reg._resetForTest(); poller._resetForTest(); edge._resetForTest();
  for (const d of reg.listDevices()) reg.deleteDevice(d.id);
  const d = reg.saveDevice({ name: 'HV-U', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.3.3.1', '10.3.3.2'], username: 'u', password: 'p' }).device;
  const exec = async (addr) => {
    if (addr === '10.3.3.2') throw new Error('connect ETIMEDOUT');
    return { stdout: hostJson('HV-U1', []), stderr: '' };
  };
  await poller.collectNow(d.id, { exec });
  const m = view.hypervHostUsageMap();
  assert.deepEqual([...m.keys()], ['vc1|hv-u1'], '못 읽은 노드가 사용률 맵에 있다');
  assert.deepEqual([m.get('vc1|hv-u1').cpuUsagePct, m.get('vc1|hv-u1').memUsagePct, m.get('vc1|hv-u1').usageSrc], [20, 75, 'hyperv']);
  // 다음 수집이 통째로 실패하면(낡은 값) 지금 값으로 싣지 않는다
  await poller.collectNow(d.id, { exec: async () => { throw new Error('connect ETIMEDOUT'); } });
  assert.equal(view.hypervHostUsageMap().size, 0, '낡은 값을 지금 사용률로 실었다');
});


test('⑨ 점검 반영: 낡은 인증 정지 표지 · 일부 실패 호스트의 직전 식별값 · 오류 문구의 주소 가림 · 보류 집합', async () => {
  reg._resetForTest(); poller._resetForTest();
  for (const d of reg.listDevices()) reg.deleteDevice(d.id);
  const c = reg.saveDevice({ name: 'HVC', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.3.1.1', '10.3.1.2'], username: 'u', password: 'p' }).device;
  const exec = (failB, msg = 'connect ETIMEDOUT 10.3.1.2:22') => async (addr) => {
    if (addr === '10.3.1.2' && failB) throw new Error(msg);
    const n = addr === '10.3.1.1' ? 'HVA' : 'HVB';
    return { stdout: JSON.stringify({ ...JSON.parse(hostJson(n, [vmOn(`${n}-1`, `vm-${n}`)])), cores: 16 }), stderr: '' };
  };
  assert.equal((await poller.collectNow(c.id, { exec: exec(false) })).ok, true);
  assert.deepEqual(view.hypervPseudoHosts().map((h) => h.name).sort(), ['HVA', 'HVB']);
  assert.equal(view.hypervPseudoHosts()[0].cpuCores, 16, 'cpuCores 는 물리 코어다(논리 프로세서 32 가 아니다 — ESXi 와 같은 뜻)');
  assert.equal(view.hypervHoldIds().size, 0, '온전히 읽은 등록이 보류됐다');

  // 한 호스트만 실패: 그 호스트는 직전 식별값으로 가상화 호스트 분류에 남고(베어메탈로 되돌아가지 않는다), 사용률은 싣지 않는다
  const r = await poller.collectNow(c.id, { exec: exec(true) });
  assert.equal(r.ok, true); assert.equal(r.partial, true);
  assert.deepEqual(view.hypervPseudoHosts().map((h) => h.name).sort(), ['HVA', 'HVB'], '한 주기 실패로 호스트가 분류에서 빠졌다(점검 M-3)');
  assert.deepEqual([...view.hypervHostUsageMap().keys()], ['vc1|hva'], '못 읽은 호스트의 사용률을 실었다');
  assert.ok(view.hypervHoldIds().has(c.id), '일부만 읽은 등록은 보류다');
  assert.deepEqual([view.hypervTreeInput().rows.map((x) => x.vm.name), view.hypervTreeInput().unreadVcs], [['vm-HVA'], ['vc1']], '일부만 읽은 등록은 읽은 VM 만 싣고 따로 센다');
  // 실패가 이어져도 직전 식별값이 이어진다(last 의 last)
  await poller.collectNow(c.id, { exec: exec(true) });
  assert.deepEqual(view.hypervPseudoHosts().map((h) => h.name).sort(), ['HVA', 'HVB']);

  // 오류 문구의 접속 주소 — 비관리자 판본에서 가린다(address 필드만 빼면 문구로 샌다 — 점검 I-3)
  const routes = {};
  apiRoute.registerHyperv({ get: (p, ...h) => { routes[p] = h[h.length - 1]; } });
  const call = (p, user, params = {}) => { let body = null; routes[p]({ user, params }, { status() { return this; }, json(x) { body = x; return this; } }); return body; };
  const viewer = { username: 'v1', role: 'viewer', scope: { vcenters: ['vc1'] } };
  const one = call('/hyperv/:id', viewer, { id: c.id });
  assert.ok(!JSON.stringify(one).includes('10.3.1.'), `비관리자 단건에 접속 주소가 실렸다: ${JSON.stringify(one.hosts)}`);
  assert.match(one.hosts[1].error, /ETIMEDOUT \(주소 가림\)/);
  assert.match(call('/hyperv/:id', { username: 'adm', role: 'admin' }, { id: c.id }).hosts[1].error, /10\.3\.1\.2:22/, '관리자 판본은 원문 그대로');
  assert.equal(view.maskHostError('getaddrinfo ENOTFOUND hv-node-9.corp.example', ['HV-NODE-9.corp.example']), 'getaddrinfo ENOTFOUND (주소 가림)');
  // 전부 실패 → 목록의 error 도 가린다
  await poller.collectNow(c.id, { exec: async (addr) => { throw new Error(`connect ECONNREFUSED ${addr}:22`); } });
  const row = call('/hyperv', viewer).items[0];
  // 서비스 트리 입력: 낡은 등록의 VM 은 싣지 않고(그 vCenter 의 정상 합계에 낡은 값이 들지 않게) 그 법인을 '온전히 읽지 못함' 으로 따로 센다
  assert.deepEqual([view.hypervTreeInput().rows.length, view.hypervTreeInput().unreadVcs], [0, ['vc1']], '낡은 등록의 VM 이 서비스 트리 합계에 들어간다');
  assert.equal(row.state, 'stale'); assert.ok(row.error && !row.error.includes('10.3.1.'), `목록 오류 문구에 주소가 실렸다: ${row.error}`);

  // 인증 정지 표지: 정지가 풀린 뒤의 다른 실패가 화면에 계속 '인증 정지' 로 남지 않는다(점검 M-1)
  await poller.collectNow(c.id, { exec: async () => { throw new Error('All configured authentication methods failed'); } });
  assert.equal(view.listRow(view.hypervEntries()[0]).authStopped, true);
  reg.saveDevice({ id: c.id, name: 'HVC', vcenterId: 'vc1', kind: 'cluster', hosts: ['10.3.1.1', '10.3.1.2'], username: 'u', password: 'p2' });   // 비밀번호를 고쳤다 → 정지 해제
  const again = await poller.collectNow(c.id, { periodic: true, exec: async () => { throw new Error('Timed out while waiting for handshake'); } });
  assert.notEqual(again.skipped, true, '비밀번호를 고쳤는데 주기 수집이 건너뛰었다');
  assert.equal(view.listRow(view.hypervEntries()[0]).authStopped, false, '풀린 정지가 화면에 남았다');

  // 인증 정지는 로그인이 통한 수집(사람이 누른 ‘지금 수집’)이 푼다 — 같은 비밀번호 그대로여도 다음 주기가 건너뛰지 않는다
  await poller.collectNow(c.id, { exec: async () => { throw new Error('All configured authentication methods failed'); } });
  assert.equal((await poller.collectNow(c.id, { periodic: true, exec: exec(false) })).skipped, true, '인증 정지된 등록에 주기 수집이 접속했다');
  assert.equal((await poller.collectNow(c.id, { exec: exec(false) })).ok, true);
  assert.equal((await poller.collectNow(c.id, { periodic: true, exec: exec(false) })).ok, true, '로그인이 통했는데 정지가 풀리지 않았다');

  // 등록에 없는 노드가 있는 등록은 ok 여도 보류(그 노드의 VM 을 못 봤다 — 점검 M-2)
  const nodesExec = async (addr) => ({ stdout: JSON.stringify({ ...JSON.parse(hostJson(addr === '10.3.1.1' ? 'HVA' : 'HVB', [])), cluster: 'CL', nodes: [{ name: 'HVA', state: 'Up' }, { name: 'HVB', state: 'Up' }, { name: 'HVZ', state: 'Up' }] }), stderr: '' });
  assert.equal((await poller.collectNow(c.id, { exec: nodesExec })).ok, true);
  assert.equal(view.hypervEntries()[0].state, 'ok');
  assert.ok(view.hypervHoldIds().has(c.id), '등록에 없는 노드가 있는데 보류하지 않았다');
  assert.equal(view.hypervKeyHeld(view.hypervHoldIds(), `hv:${c.id}:abc`), true);
  assert.equal(view.hypervKeyHeld(new Set(['*']), 'hv:other:abc'), true, "'*' 는 전부 보류다");
  assert.equal(view.hypervKeyHeld(new Set(), `hv:${c.id}:abc`), false);

  // VM 상한에서 잘린 등록도 ok 여도 보류다(잘린 VM 의 고정을 유령으로 풀지 않는다)
  const { snapshots } = await import('../src/hyperv/snapStore.js');
  assert.equal((await poller.collectNow(c.id, { exec: exec(false) })).ok, true); assert.equal(view.hypervHoldIds().has(c.id), false);
  snapshots.set(c.id, { ...snapshots.get(c.id), vmsOmitted: 3 }); assert.ok(view.hypervHoldIds().has(c.id), 'VM 상한에서 잘렸는데 보류하지 않았다');
  // 가상화 호스트 키: 호스트를 하나도 모르는 등록의 보류는 기동 뒤 30분까지만(보류에는 시한 — 영영 올리지 않는 엣지가 전 법인 베어메탈 유령 판정을 막지 않게)
  const { fleetKeySources } = await import('../src/insights/fleetInventory.js');
  const fresh = reg.saveDevice({ name: 'HV-NEW', vcenterId: 'vc1', kind: 'standalone', hosts: ['10.3.9.9'], username: 'u', password: 'p' }).device;
  const heldNow = () => fleetKeySources({ vcenters: [], hosts: [] }).unreadable.some((u) => u.source === 'hyperv' && u.id === fresh.id);
  const up = process.uptime;
  try { process.uptime = () => 60; assert.equal(heldNow(), true, '수집 전 등록을 보류하지 않았다'); process.uptime = () => 31 * 60; assert.equal(heldNow(), false, '보류에 시한이 없다'); } finally { process.uptime = up; }
  reg.deleteDevice(fresh.id);

  // 등록부를 못 읽으면 전부 보류('*') — 빈 목록을 '등록이 삭제됐다' 로 읽지 않는다(점검 I-2)
  fs.writeFileSync(path.join(tmp, 'hyperv.json'), '{ 손상');
  reg._resetForTest();
  assert.equal(reg.listDevices().length, 0);
  assert.ok(reg.registryLoadError(), '손상된 등록부를 오류로 알리지 않는다');
  assert.ok(view.hypervHoldIds().has('*'), '등록부를 못 읽었는데 hv: 고정을 보류하지 않는다');
  assert.deepEqual(view.hypervTreeInput().unreadVcs, ['*'], '등록부를 못 읽어 Hyper-V VM 이 전부 빠지는데 서비스 트리에 알리지 않는다');
  const q = build.buildInventory({ members: [], map: { corps: { vc1: { services: [{ id: 's1', name: 'ERP' }], folderRules: [], aliases: [], nameRules: [] } } }, pins: { [`hv:${c.id}:a1`]: { serviceId: 's1', corp: 'vc1' } }, hypervHold: view.hypervHoldIds() }).queues;
  assert.deepEqual(q.ghosts.map((g) => g.key), [], '등록부를 못 읽은 동안 hv: 고정이 유령이 됐다');
  assert.equal(q.ghostsHeld[0]?.held, 'hyperv-unread');
});

test('⑨ 등록 검증: 잘못된 포트를 조용히 22 로 바꾸지 않는다 · 수신 라우트는 목록이 아닌 본문을 받지 않는다', async () => {
  const base = { name: 'x', vcenterId: 'vc1', kind: 'standalone', hosts: ['10.9.9.9'], username: 'u' };
  assert.match(reg.deviceInputIssue({ ...base, sshPort: 'abc' }) || '', /SSH 포트/);
  assert.match(reg.deviceInputIssue({ ...base, sshPort: 0 }) || '', /SSH 포트/);
  assert.equal(reg.deviceInputIssue({ ...base, sshPort: '' }), null);
  assert.equal(reg.deviceInputIssue({ ...base, sshPort: '2222' }), null);
  // 수신 라우트 — snapshots 가 목록이 아니면 400(빈 목록으로 읽어 그 엣지의 보관분을 지우지 않는다)
  for (const f of fs.readdirSync(tmp)) if (f.startsWith('hyperv.json')) fs.rmSync(path.join(tmp, f), { recursive: true, force: true });   // 앞 테스트가 손상시킨 등록부 — 남으면 수신 라우트가 503 을 먼저 낸다
  reg._resetForTest();
  const { centralRouter } = await import('../src/routes/central.js');
  const handler = centralRouter.stack.find((l) => l.route?.path === '/hyperv-data' && l.route.methods.post).route.stack.at(-1).handle;
  for (const body of [{ agent: 'edge-pl' }, { agent: 'edge-pl', snapshots: 'x' }, { agent: 'edge-pl', snapshots: { 0: {} } }]) {
    let status = 200; await handler({ body, centralAuth: { mode: 'agent', agent: 'edge-pl' }, query: {} }, { status(c) { status = c; return this; }, set() { return this; }, json() { return this; } });
    assert.equal(status, 400, `목록이 아닌 본문을 받았다: ${JSON.stringify(body)}`);
  }
  // 단건 조회에는 인벤토리 기능 권한 게이트가 있다(호스트 시리얼 · VM 이름 · IP 가 실린다) — 목록은 요약뿐이라 없다
  const stacks = {}; apiRoute.registerHyperv({ get: (p, ...h) => { stacks[p] = h.length; } });
  assert.deepEqual([stacks['/hyperv'], stacks['/hyperv/:id']], [1, 3], '단건 조회의 권한 게이트(inv.hosts · inv.vms)가 빠졌다');
  // 컴퓨터 이름을 못 읽었으면 이름은 빈 값이다 — 접속 주소를 이름 칸(비관리자 판본 · 서비스 트리에 실린다)에 넣지 않는다
  const noName = collect.parseHostOutput(JSON.stringify({ ...JSON.parse(hostJson('X', [vmOn('n-1', 'vm-n')])), name: '' }), { address: '10.7.7.7' });
  assert.equal(noName.ok, true); assert.ok(!JSON.stringify({ n: noName.host.name, v: noName.vms.map((v) => v.host) }).includes('10.7.7.7'), '이름 칸에 접속 주소가 들어갔다');
});

test('⑩ 서비스 트리: Hyper-V VM 은 등록의 법인(vCenter) 맨 위에 VM 장비로 들어가고 · 폴더(서비스)에 넣을 수 있으며 · 범위 밖에는 보이지 않고 · 못 읽은 등록의 기록은 없어졌다고 하지 않는다', async () => {
  const F = await import('../src/svctree/forest.js');
  const St = await import('../src/svctree/store.js');
  const regA = { id: 'hv-a', vcenterId: 'vc1' }; const regB = { id: 'hv-b', vcenterId: 'vc2' };
  const hv = (r, id, name, extra = {}) => F.hvDevice(r, { id, name, host: 'HV1', powered: true, cpuCount: 4, cpuPct: 30, memAssignedMB: 8192, memStartupMB: 8192, memDemandMB: 4096, diskGB: 100, diskUsedGB: 40, ips: ['10.0.0.5'], ...extra }, true);
  const d = hv(regA, 'AAAA-1', 'erp-hv-01');
  assert.equal(d.key, 'hv:hv-a:aaaa-1'); assert.equal(St.isVmKey(d.key), true, '서비스 트리 저장소가 Hyper-V VM 키를 받지 않는다(폴더에 넣을 수 없다)');
  assert.equal(d.kind, 'vm'); assert.equal(d.id, '', 'vCenter VM 상세 링크가 만들어진다'); assert.equal(d.cpu, 30); assert.equal(d.memPct, 50); assert.equal(d.ds, null);
  // 낡은 등록 · 꺼진 VM 의 사용률은 싣지 않는다(0 이 아니다)
  const staleVm = F.hvDevice(regA, { id: 'x', name: 'x', powered: true, cpuPct: 30, memAssignedMB: 8192, memDemandMB: 4096 }, false);
  assert.equal(staleVm.cpu, null); assert.deepEqual([staleVm.on, staleVm.off], [false, false], '지금 읽지 못한 등록의 VM 을 켜짐 · 꺼짐으로 단정했다(전원 상태는 모름이다)');
  const offVm = F.hvDevice(regA, { id: 'y', name: 'y', powered: false, cpuCount: 2, memAssignedMB: 0, memStartupMB: 4096 }, true);
  assert.equal(offVm.off, true); assert.equal(offVm.cpu, null); assert.equal(offVm.memMB, 4096, '꺼진 VM 의 메모리는 시작 메모리다(할당 0 을 0 MB 로 싣지 않는다)');

  const vcs = [{ id: 'vc1', name: 'KR' }, { id: 'vc2', name: 'US' }];
  const vms = [{ id: 'vc1:vm-1', vcenterId: 'vc1', name: 'esx-vm', instanceUuid: 'u1', powerState: 'POWERED_ON', cpuCount: 2, memMB: 2048, vcDcPath: 'DC1', folderPath: '/ERP' }];
  const keyOf = (v) => ({ key: `iu:${v.vcenterId}:${v.instanceUuid}`, keyKind: 'uuid' });
  const prepOf = (hvHeld) => F.prepare({ snap: { vcenters: vcs, vms }, bms: [], vmKeyOf: keyOf, vmAliasKeys: () => [], now: 1_000_000_000, refreshMs: 60_000, hvVms: [hv(regA, 'AAAA-1', 'erp-hv-01'), hv(regB, 'BBBB-1', 'us-hv-01'), hv({ id: 'hv-x', vcenterId: 'no-such-vc' }, 'c', 'orphan')], hvHeld });
  const data = St.emptyStore();
  const p = prepOf(() => false);
  const all = F.buildForest(p, data, {});
  const kr = all.byId.get('vc1');
  assert.equal(all.total.a.n, 3, 'vCenter VM 1 + Hyper-V VM 2(법인 없는 등록의 VM 은 넣지 않는다)');
  assert.deepEqual((kr.at.get('')?.vms || []).map((x) => x.name), ['erp-hv-01'], 'Hyper-V VM 은 그 vCenter 의 맨 위에 놓인다');
  assert.deepEqual([kr.sum.a.kHv, kr.sum.a.kNone], [1, 1],   // Hyper-V VM 1 · 백업 자료가 없는 vCenter VM 1
    'Hyper-V VM 은 백업 분모에서 뺀다(해당 없음 — 안 됨도 · 그 vCenter 가 백업과 이어지지 않았다는 말도 아니다)');
  // 범위 계정 — 다른 법인의 Hyper-V VM 은 줄도 수도 없다
  const mine = F.buildForest(p, data, { allowed: new Set(['vc1']) });
  assert.equal(mine.list.length, 1); assert.equal(mine.total.a.n, 2); assert.ok(!mine.placeOf.has('hv:hv-b:bbbb-1'), '범위 밖 Hyper-V VM 이 보인다');

  // 폴더(서비스)에 넣기 — 배치 기록이 있으면 그 폴더에 놓인다
  const folder = [...kr.tree.nodes.keys()].find((k) => kr.tree.nodes.get(k).name === 'ERP');
  assert.ok(folder, `시험 폴더를 찾지 못했다: ${[...kr.tree.nodes.keys()]}`);
  const placed = { ...St.emptyStore(), vms: { 'hv:hv-a:aaaa-1': { vc: 'vc1', folder, from: 'vc1', at: 5, name: 'erp-hv-01' }, 'hv:hv-a:gone': { vc: 'vc1', folder, from: 'vc1', at: 6, name: 'old-hv' } } };
  const f2 = F.buildForest(p, placed, {});
  assert.deepEqual(f2.placeOf.get('hv:hv-a:aaaa-1'), { vc: 'vc1', k: folder }, '배치 기록대로 폴더에 놓이지 않았다');
  // 없어진 Hyper-V VM 의 기록 — 온전히 읽은 등록이면 '없음', 못 읽은 등록(호스트 꺼짐 · 등록부 못 읽음)이면 단정하지 않는다
  const goneOf = (prep, data2) => F.changesOf(F.buildForest(prep, data2, {}).byId.get('vc1'), data2, prep, F.buildForest(prep, data2, {})).find((c) => c.key === 'hv:hv-a:gone')?.gone;
  assert.equal(goneOf(p, placed), 'sure');
  assert.equal(goneOf(prepOf(() => true), placed), 'maybe', '못 읽은 등록의 Hyper-V VM 기록을 없어진 장비로 단정했다');
  // vCenter 가 VM 을 0대 준 주기 — Hyper-V VM 이 있다고 해서 그 vCenter 의 VM 기록을 '없어졌다' 고 단정하지 않는다
  const p0 = F.prepare({ snap: { vcenters: vcs, vms: [] }, bms: [], vmKeyOf: keyOf, vmAliasKeys: () => [], now: 1_000_000_000, refreshMs: 60_000, hvVms: [hv(regA, 'AAAA-1', 'erp-hv-01')], hvHeld: () => false });
  const d0 = { ...St.emptyStore(), vms: { 'iu:vc1:u1': { vc: 'vc1', folder: '', from: 'vc1', at: 7, name: 'esx-vm' } } }; const f0 = F.buildForest(p0, d0, {});
  assert.equal(F.changesOf(f0.byId.get('vc1'), d0, p0, f0).find((c) => c.key === 'iu:vc1:u1')?.gone, 'maybe', 'Hyper-V VM 만 있는 주기에 vCenter VM 기록을 없어진 장비로 단정했다');
});

test('⑪ 등록부 읽기 오류는 손상이 아니다(원본을 덮지 않고 저장을 거절) · 접속처를 넓혀 저장하면 인증 정지가 한 번 풀리고 빼기만 하면 남는다', async () => {
  const { hypervAuthGuard: G } = await import('../src/hyperv/authGuard.js');
  const FILE = path.join(tmp, 'hyperv.json');
  // ── 인증 정지 × 접속처 변경 ──
  for (const f of fs.readdirSync(tmp)) if (f.startsWith('hyperv.json')) fs.rmSync(path.join(tmp, f), { recursive: true, force: true });   // 앞 테스트가 남긴 손상 보존본까지
  reg._resetForTest(); G._resetForTest();
  const base = { name: 'HV-M', vcenterId: 'vc1', kind: 'cluster', username: 'CORP\\svc', password: 'Pw-1!' };
  const a = reg.saveDevice({ ...base, hosts: ['10.3.1.1', '10.3.1.2'] }); assert.equal(a.ok, true, a.reason);
  const id = a.device.id; const cur = () => reg.getDeviceWithSecret(id);
  G.markAuthStopped(id, cur(), 'Permission denied'); assert.equal(G.authStopFor(cur())?.attempts, 1);
  assert.equal(reg.saveDevice({ id, ...base, name: '이름만', hosts: ['10.3.1.1', '10.3.1.2'] }).ok, true); assert.equal(G.authStopFor(cur())?.attempts, 1, '이름만 고쳤는데 정지가 풀렸다');
  assert.equal(reg.saveDevice({ id, ...base, hosts: ['10.3.1.1'] }).ok, true); assert.equal(G.authStopFor(cur())?.attempts, 1, '주소를 빼기만 했는데 정지가 풀렸다(거부된 비밀번호가 다시 나간다)');
  // 같은 비밀번호로 새 주소를 더했다 — 그 주소는 거부한 적이 없다(자격 지문만 보면 영영 건너뛴다)
  assert.equal(reg.saveDevice({ id, ...base, hosts: ['10.3.1.1', '10.3.1.9'] }).ok, true); assert.equal(G.authStopFor(cur()), null, '접속처를 넓혀 저장했는데 정지가 남았다');
  // ── 읽기 오류(EACCES) — 손상 보존본을 만들지 않고 · 빈 목록으로 덮지 않고 · 저장 · 삭제 · 엣지 pull 을 거절한다 ──
  //   폴더는 쓸 수 있어 원자적 쓰기(rename)는 통한다 — 막는 것은 등록부의 방어선뿐이다(root 는 권한 0 도 읽으므로 건너뛴다).
  const good = fs.readFileSync(FILE, 'utf8');
  if (process.getuid?.() !== 0) {
    fs.chmodSync(FILE, 0o000); reg._resetForTest();
    assert.deepEqual(reg.listDevices(), []); assert.equal(reg.registryLoadError()?.readError, true, '읽기 오류 표지가 없다');
    const refused = reg.saveDevice({ ...base, name: 'HV-N', hosts: ['10.3.2.1'] });
    assert.equal(refused.ok, false); assert.equal(refused.readError, true, JSON.stringify(refused));
    assert.equal(reg.deleteDevice(id).readError, true, '읽지 못한 빈 목록으로 ‘없는 등록’ 을 답했다');
    assert.throws(() => reg.applyPulledDevices([]), /읽지 못한/, '읽기 오류 중에 엣지 pull 이 원본을 덮었다');
    fs.chmodSync(FILE, 0o600);
    assert.equal(fs.readFileSync(FILE, 'utf8'), good, '읽기 오류 중에 원본이 바뀌었다');
    assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.startsWith('hyperv.json.corrupt')), [], '읽기 오류를 손상으로 보고 보존본을 만들었다');
  }
  // ── 손상(parse 실패)은 보존본으로 옮기고 오류를 세운다 ──
  fs.writeFileSync(FILE, '{ 깨짐'); reg._resetForTest();
  assert.deepEqual(reg.listDevices(), []); assert.ok(reg.registryLoadError(), '손상 표지가 없다');
  assert.equal(fs.readdirSync(tmp).filter((f) => f.startsWith('hyperv.json.corrupt')).length, 1);
  for (const f of fs.readdirSync(tmp)) if (f.startsWith('hyperv.json')) fs.rmSync(path.join(tmp, f), { recursive: true, force: true });
  fs.writeFileSync(FILE, good); reg._resetForTest(); assert.equal(reg.listDevices().length, 1); assert.equal(reg.registryLoadError(), null);
  fs.rmSync(FILE); reg._resetForTest(); G._resetForTest();
});

test('⑫ 관리 라우트: 손상된 등록부는 저장으로 다시 시작할 수 있고(보존본은 남는다) · 읽기 오류일 때만 저장을 잠근다', async (t) => {
  const { registerHypervAdmin } = await import('../src/routes/admin/hyperv.js');
  const h = {}; const grab = (m) => (p, ...fns) => { h[`${m} ${p}`] = fns.at(-1); };
  registerHypervAdmin({ get: grab('GET'), post: grab('POST'), put: grab('PUT'), delete: grab('DELETE') });
  const call = async (k, body = {}) => { let status = 200; let out = null; await h[k]({ body, params: {}, query: {}, user: { username: 'adm', role: 'admin' } }, { status(c) { status = c; return this; }, set() { return this; }, json(x) { out = x; return this; } }); return { status, out }; };
  const FILE = path.join(tmp, 'hyperv.json'); const wipe = () => { for (const f of fs.readdirSync(tmp)) if (f.startsWith('hyperv.json')) fs.rmSync(path.join(tmp, f), { recursive: true, force: true }); };
  const body = { name: 'HV-N', vcenterId: 'no-such-vc', kind: 'standalone', hosts: ['10.8.8.8'], username: 'u', password: 'p' };
  // 손상 — 보존본으로 옮겨 뒀다. 저장은 등록부 검사를 지나 다음 검증(법인 선택)까지 간다 · 화면 잠금 표지는 없다
  wipe(); fs.writeFileSync(FILE, '{ 손상'); reg._resetForTest();
  const g1 = await call('GET /hyperv'); assert.ok(g1.out.registryError, '손상을 알리지 않는다'); assert.equal(g1.out.registryLocked, undefined, '손상인데 저장을 잠갔다(셸에서 파일을 손봐야만 풀린다)');
  const p1 = await call('POST /hyperv', body); assert.equal(p1.status, 400, JSON.stringify(p1)); assert.match(p1.out.reason, /법인/);
  assert.equal(fs.readdirSync(tmp).filter((f) => f.startsWith('hyperv.json.corrupt.')).length, 1, '손상 보존본이 없다');
  // 읽기 오류 — 원본이 그대로 있다. 저장 거절(409) + 화면 잠금 표지
  if (typeof process.getuid === 'function' && process.getuid() === 0) return t.diagnostic('root — 읽기 오류 구간 건너뜀');
  wipe(); fs.writeFileSync(FILE, JSON.stringify({ devices: [] })); fs.chmodSync(FILE, 0o000); reg._resetForTest();
  try {
    assert.equal((await call('GET /hyperv')).out.registryLocked, true);
    const p2 = await call('POST /hyperv', body); assert.equal(p2.status, 409, JSON.stringify(p2)); assert.equal(p2.out.readError, true);
  } finally { fs.chmodSync(FILE, 0o600); wipe(); reg._resetForTest(); }
});
