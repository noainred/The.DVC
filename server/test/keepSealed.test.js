// 암호화 키가 바뀐 설치 — 지금 키로 못 연 비밀번호의 암호문을 다른 저장이 지우지 않는다(security/keepSealed.js) · 게스트 Windows 공용 비밀번호(winPassword)도 봉인한다.
//   재현(2026-12-23 열한 번째 반증): 법인 엣지의 키가 바뀐 채 설정을 한 번 내려받고 iDRAC 한 대를 바꾸자 나머지 69개의 암호문이 빈 값이 됐고, 원래 키를 되돌려도 살아나지 않았다. 기록 docs/design/key-vault/README.md §10.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'keepseal-'));
const at = (f) => path.join(tmp, f); const u = (p) => JSON.stringify(new URL(p, import.meta.url).href);
const mode = (m) => { for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(at(f), JSON.stringify({ mode: m, level: 1 })); };
const key = (c) => { fs.rmSync(at('secrets-key'), { force: true }); if (c) fs.writeFileSync(at('secrets-key'), c.repeat(43), { mode: 0o600 }); };
const wipe = () => { for (const f of fs.readdirSync(tmp)) fs.rmSync(at(f), { force: true, recursive: true }); mode('encrypted'); key('A'); };
const read = (f) => JSON.parse(fs.readFileSync(at(f), 'utf8')); const text = (f) => fs.readFileSync(at(f), 'utf8');
/** 재시작 한 번 — 새 프로세스가 지금 놓인 키로 읽는다. */
function run(code, env = {}) {
  const r = execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `
    const print = console.log; for (const k of ['log', 'warn', 'error']) console[k] = () => {}; const out = {}; const fs = (await import('node:fs')).default;
    const SV = await import(${u('../src/security/secretVault.js')}); const K = await import(${u('../src/security/keepSealed.js')});
    const I = await import(${u('../src/idrac/registry.js')}); const S = await import(${u('../src/idrac/scanRanges.js')}); const G = await import(${u('../src/gpu/settings.js')}); const AG = await import(${u('../src/central/agentGpuGuestConfig.js')});
    const ipw = () => Object.fromEntries(I.loadRegistry().map((x) => [x.id, x.password || ''])); const gv = (id) => G.loadGpuGuestSettings().vcenters?.[id];
    ${code}
    print('@@' + JSON.stringify(out)); process.exit(0);`], { env: { ...process.env, CONFIG_DIR: tmp, DATA_SOURCE: 'live', SECRETS_KEY: '', SECRETS_KEY_LOST: '', ...env }, encoding: 'utf8' });
  return JSON.parse(r.split('@@')[1]);
}
const idracs = `for (const n of [1, 2, 3, 4, 5]) I.addServer({ id: 'i' + n, name: 'i' + n, host: '10.8.7.' + n, username: 'root', password: 'I#' + n });`;
const sealedOf = () => Object.fromEntries(read('idrac.json').servers.map((s) => [s.id, s.password ?? '']));

test('iDRAC — 키가 바뀐 채 다른 서버를 고쳐도 못 연 암호문은 바이트까지 그대로 · 주소 · 계정을 바꾸거나 새 비밀번호를 넣거나 지운 것은 버린다 · 메모리(접속)에는 넣지 않는다', () => {
  wipe(); run(idracs); const was = sealedOf(); assert.ok(Object.values(was).every((v) => v.startsWith('enc$1$')), '전제');
  key('B');
  const r = run(`out.seen = ipw(); I.addServer({ id: 'n1', name: 'n1', host: '10.8.7.99', username: 'root', password: 'N#1' }); I.updateServer('i1', { name: '이름만' }); I.updateServer('i2', { host: '10.8.7.22' }); I.updateServer('i3', { username: 'other' });
    I.updateServer('i4', { password: 'N#4' }); I.removeServer('i5'); out.after = ipw(); out.has = I.listRegistry().find((x) => x.id === 'i1').hasPassword;`);
  assert.deepEqual(r.seen, { i1: '', i2: '', i3: '', i4: '', i5: '' }); assert.deepEqual(r.after, { i1: '', i2: '', i3: '', i4: 'N#4', n1: 'N#1' }, '봉인문을 비밀번호로 쓰지 않는다'); assert.equal(r.has, false);
  const now = sealedOf(); assert.equal(now.i1, was.i1); assert.equal(now.i2, '', '주소를 바꿨다 — 옛 주소의 비밀번호를 새 주소에 붙이지 않는다'); assert.equal(now.i3, '', '계정을 바꿨다'); assert.notEqual(now.i4, was.i4); assert.equal('i5' in now, false);
  key('A'); assert.deepEqual(run('out.pw = ipw();').pw, { i1: 'I#1', i2: '', i3: '', i4: '', n1: '' }, '원래 키를 되돌리면 이어진다(다른 키로 넣은 값은 그 키로만 열린다)');
});

test('평문으로 바꾼 설치 · 키를 잃었다고 확정한 설치 — 평문이어도 남은 암호문은 지키고, 확정했으면 버린다', () => {
  wipe(); run(idracs); const was = sealedOf(); key('B'); mode('plain'); run(`I.updateServer('i4', { password: 'N#4' });`); const now = sealedOf(); assert.equal(now.i4, 'N#4'); assert.equal(now.i1, was.i1);
  key('A'); assert.equal(run('out.pw = ipw();').pw.i1, 'I#1');
  mode('encrypted'); key('B'); run(`I.updateServer('i4', { password: 'N#5' });`, { SECRETS_KEY_LOST: 'true' }); assert.equal(sealedOf().i1, '', '되살릴 키가 없다고 사람이 확정했다');
});

test('iDRAC 스캔 대역 — 실행 이력만 적는 저장도 못 연 암호문(iDRAC · iLO)을 지우지 않는다 · 대역을 바꾸면 버린다', () => {
  wipe(); const { a, b } = run(`out.a = S.saveScanRanges({ datacenterId: 'dc1', ranges: ['10.1.0.0/28'], username: 'root', password: 'S#1', iloUsername: 'ilo', iloPassword: 'L#1' }).id; out.b = S.saveScanRanges({ datacenterId: 'dc2', ranges: ['10.2.0.0/28'], username: 'root', password: 'S#2' }).id;`);
  const box = () => read('idrac-scan-ranges.json').entries; const was = structuredClone(box()); assert.ok(was[a].password.startsWith('enc$1$') && was[a].ilo.password.startsWith('enc$1$') && was[b].password.startsWith('enc$1$'), '전제');
  const pw = `const e = S.getScanRangeRaw('${a}'); out.pw = [e.password, e.ilo.password];`;
  key('B'); const r = run(`S.recordScanRangeRun('${a}', { at: 1, ok: true }); ${pw} S.saveScanRanges({ id: '${b}', datacenterId: 'dc2', ranges: ['10.3.0.0/28'] });`);
  assert.deepEqual(r.pw, ['', '']); assert.ok(box()[a].lastRun, '이력은 적혔다'); assert.deepEqual([box()[a].password, box()[a].ilo.password], [was[a].password, was[a].ilo.password]); assert.equal(box()[b].password, '');
  // 수행 엣지를 바꾸면 버린다 — 그 비밀번호를 다른 엣지로 보내지 않는다(대역 · 계정이 그대로여도)
  const moved = JSON.stringify({ id: a, datacenterId: 'dc1', ranges: ['10.1.0.0/28'], username: 'root', iloUsername: 'ilo', agent: 'edge9' }); const keepFile = text('idrac-scan-ranges.json'); run(`S.saveScanRanges(${moved});`); assert.equal(box()[a].agent, 'edge9', '전제'); assert.deepEqual([box()[a].password || '', box()[a].ilo?.password || ''], ['', '']); fs.writeFileSync(at('idrac-scan-ranges.json'), keepFile);
  key('A'); assert.deepEqual(run(pw).pw, ['S#1', 'L#1']);
});

test('게스트 설정 · 엣지 배포 사본 — 내려받기 한 번 · 다른 vCenter 저장이 못 연 공용(Linux · Windows) · VM 전용 비밀번호를 지우지 않는다 · 계정을 바꾸거나 비밀번호 없는 계정으로 바꾸면 버린다', () => {
  const vc = `{ enabled: true, username: 'root', password: 'G#1', winUsername: 'Administrator', winPassword: 'W#1', vms: { v1: { username: 'root', password: 'V#1' }, v2: { username: 'root', password: 'V#2' }, v3: { username: 'root', password: 'V#3' } } }`;
  wipe(); run(`G.saveGpuGuestSettings({ enabled: true, vcenters: { vcA: ${vc} } }); AG.setAssignedGpuGuest('E1', { enabled: true, vcenters: { vcA: ${vc} } });`);
  const flat = (s) => [s.vcenters.vcA.password, s.vcenters.vcA.winPassword, ...['v1', 'v2', 'v3'].map((v) => s.vcenters.vcA.vms[v].password)]; const local = () => read('gpu-guest.json'); const copy = () => read('central-agent-gpu-guest.json').E1;
  const was = [flat(local()), flat(copy())]; assert.ok(was.flat().every((v) => v.startsWith('enc$1$')), `전제: 다섯 칸 모두 봉인 — ${was.flat().filter((v) => !v.startsWith('enc$1$')).length}칸이 평문`);
  key('B');
  const r = run(`G.applyPulledGpuGuestSettings({ enabled: true, vcenters: { vcB: { enabled: true, username: 'root', password: 'C#1', vms: {} } } }); out.pulled = [gv('vcA').password, gv('vcA').winPassword, gv('vcB').password]; AG.setAssignedGpuGuest('E2', { enabled: true, vcenters: { vcA: ${vc} } }); AG.setAssignedGpuGuest('e1', { vcenters: { vcC: { username: 'root', password: 'C#2' } } });`);
  assert.deepEqual(r.pulled, ['', '', 'C#1']); assert.deepEqual([flat(local()), flat(copy())], was, '암호문이 바이트까지 그대로');
  run(`AG.setAssignedGpuGuest('E3', { enabled: true, vcenters: { vcA: { enabled: true, username: 'root', winUsername: 'Administrator', vms: {} } } });`); const e3 = read('central-agent-gpu-guest.json').E3?.vcenters?.vcA; assert.ok(e3, '전제'); assert.deepEqual([e3.password || '', e3.winPassword || ''], ['', ''], '비밀번호 없이 넣은 엣지에 다른 엣지의 암호문을 붙이지 않는다');
  run(`G.saveGpuGuestSettings({ vcenters: { vcA: { username: 'svc', vms: { v1: { username: 'svc' }, v2: { username: 'root', passwordless: true } } } } });`);
  assert.deepEqual(flat(local()).map((v, i) => (v === was[0][i] ? '그대로' : v || '')), ['', '그대로', '', '', '그대로'], '공용 계정 · v1 은 계정이 바뀜 · v2 는 비밀번호 없는 계정');
  key('A'); assert.deepEqual(run(`const e = AG.getAssignedGpuGuest('E1').vcenters.vcA; out.pw = [e.password, e.winPassword, e.vms.v1.password, gv('vcA').winPassword, gv('vcA').vms.v3.password];`).pw, ['G#1', 'W#1', 'V#1', 'W#1', 'V#3']);
});

test('남기는 것은 지금 키로 못 여는 값뿐 — 열리는 값이 새 내용에서 비면 지운 것이다 · 남길 것이 없으면 받은 객체를 그대로 돌려준다 · 받은 객체는 고치지 않는다', () => {
  wipe(); const slots = `function* sl(d) { for (const s of d.list) yield { id: s.id, same: s.host, box: s, field: 'password' }; }`; const f = JSON.stringify(at('t.json'));
  const w = run(`${slots} fs.writeFileSync(${f}, JSON.stringify(SV.sealSecretsDeep({ list: [{ id: 'a', host: 'h', password: 'P#1' }, { id: 'b', host: 'h', password: 'P#2' }] }))); const d = { list: [{ id: 'a', host: 'h', password: '' }, { id: 'b', host: 'h', password: 'P#2' }] }; out.same = K.keepLostSeals(${f}, d, sl) === d;`);
  assert.equal(w.same, true, '열리는 값 — 되살리지 않는다'); key('B');
  const r = run(`${slots} const d = { list: [{ id: 'a', host: 'h', password: '' }, { id: 'b', host: 'x', password: '' }, { id: 'c', host: 'h', password: '' }] }; const o = K.keepLostSeals(${f}, d, sl); out.o = o.list.map((x) => x.password.slice(0, 6)); out.d = d.list.map((x) => x.password); out.full = K.keepLostSeals(${f}, { list: [{ id: 'a', host: 'h', password: 'N' }] }, sl).list[0].password;
    out.none = K.keepLostSeals(${f} + '.none', d, sl) === d; fs.writeFileSync(${f} + '.bad', '{ "enc$1$'); out.bad = K.keepLostSeals(${f} + '.bad', d, sl) === d;`);
  assert.deepEqual(r, { o: ['enc$1$', '', ''], d: ['', '', ''], full: 'N', none: true, bad: true });
  // 키 파일이 없는 평문 포탈 — 옛 암호문은 남기고, 사람이 지운 평문 비밀번호는 되살리지 않는다
  key(null); mode('plain'); const old = JSON.parse(text('t.json')); old.list[1].password = 'Plain#2'; fs.writeFileSync(at('t.json'), JSON.stringify(old));
  assert.deepEqual(run(`${slots} const d = { list: [{ id: 'a', host: 'h', password: '' }, { id: 'b', host: 'h', password: '' }] }; out.o = K.keepLostSeals(${f}, d, sl).list.map((x) => x.password.slice(0, 6));`).o, ['enc$1$', '']);
});

test('게스트 Windows 공용 비밀번호 — 암호화 저장이면 두 파일 모두 봉인 · 예전 판이 평문으로 남긴 값은 다음 저장과 ‘저장 방식’ 저장에서 봉인된다 · 읽으면 같은 값', () => {
  wipe(); const plain = { enabled: true, vcenters: { vcA: { enabled: true, username: 'root', password: 'G#1', winUsername: 'Administrator', winPassword: 'WinPlain#1', vms: {} } } };
  const put = () => { fs.writeFileSync(at('gpu-guest.json'), JSON.stringify(plain)); fs.writeFileSync(at('central-agent-gpu-guest.json'), JSON.stringify({ E1: plain })); };
  put(); const a = run(`out.read = [gv('vcA').winPassword, AG.getAssignedGpuGuest('E1').vcenters.vcA.winPassword]; G.saveGpuGuestSettings({ concurrency: 3 }); AG.setAssignedGpuGuest('E1', { concurrency: 3 }); out.again = [gv('vcA').winPassword, AG.getAssignedGpuGuest('E1').vcenters.vcA.winPassword];`);
  assert.deepEqual([a.read, a.again], [['WinPlain#1', 'WinPlain#1'], ['WinPlain#1', 'WinPlain#1']]); for (const f of ['gpu-guest.json', 'central-agent-gpu-guest.json']) { assert.doesNotMatch(text(f), /WinPlain/, f); assert.match(text(f), /"winPassword": ?"enc\$1\$/, f); }
  put(); const m = run(`const r = SV.migrateSecretFiles(SV.loadSecretsPolicy()); out.changed = r.files.filter((x) => x.changed).map((x) => x.file).sort(); out.errors = r.errors;`); assert.deepEqual(m, { changed: ['central-agent-gpu-guest.json', 'gpu-guest.json'], errors: [] });
  for (const f of ['gpu-guest.json', 'central-agent-gpu-guest.json']) assert.doesNotMatch(text(f), /WinPlain|G#1/, f);
});

test('못 연 값은 이 프로세스에서 다시 유도하지 않는다 — 값마다 salt 가 다른 옛 봉인이 파생키 캐시보다 많으면 이름만 고친 저장이 약 80초 멈췄다 · 열리는 값과 새 값은 그대로 열린다', () => {
  wipe(); run(`const list = []; for (let n = 1; n <= 5; n += 1) list.push({ id: 'i' + n, name: 'i' + n, host: '10.8.7.' + n, username: 'root', password: 'I#' + n }); I.importServers(list);`);
  // 값마다 salt 를 다르게 — 프로세스 다섯이 한 대씩 다시 봉인한다
  for (const n of [1, 2, 3, 4, 5]) run(`I.updateServer('i${n}', { password: 'J#${n}' });`); assert.equal(new Set(Object.values(sealedOf()).map((v) => v.split('$')[4])).size, 5, '전제'); const was = sealedOf();
  key('B'); const r = run(`const n0 = SV._vaultStats().scryptCalls; ipw(); const n1 = SV._vaultStats().scryptCalls; const real = SV.openIfKeyReady('${was.i1}'); for (let k = 0; k < 3; k += 1) I.updateServer('i1', { name: '이름 ' + k }); const n2 = SV._vaultStats().scryptCalls;
    I.updateServer('i2', { password: 'N#2' }); out.v = [n1 - n0, n2 - n1, real, I.loadRegistry().find((x) => x.id === 'i2').password, SV.openSecret('${was.i3}'), SV.decryptFailureCount() > 5, SV._vaultStats().lost, SV._vaultStats().lostHits > 0];`);
  assert.deepEqual(r.v, [5, 0, null, 'N#2', '', true, 5, true], '파생키 캐시가 넘친 뒤에도 다시 유도하지 않는 근거는 이 기억이다(캐시 크기만큼 만드는 시험은 약 80초라 기억한 수로 본다)'); const now = sealedOf(); assert.deepEqual([now.i1, now.i3], [was.i1, was.i3]); key('A'); assert.equal(run('out.pw = ipw();').pw.i1, 'J#1');
});

test('읽은 뒤에 못 읽게 된 파일은 덮지 않는다 — 로더는 수정 시각만 보고 캐시를 쓴다(저장은 성공했다고 하고 암호문이 모두 빈 값이 됐다) · 비어 있는 칸이 없으면 예전처럼 저장된다', () => {
  wipe(); run(idracs); const was = text('idrac.json'); const deny = `ipw(); const real = fs.readFileSync; fs.readFileSync = (p, ...a) => { if (String(p).endsWith('idrac.json')) throw Object.assign(new Error('EACCES: permission denied, open ' + p), { code: 'EACCES' }); return real(p, ...a); }; (await import('node:module')).syncBuiltinESMExports();`;
  key('B'); const r = run(`${deny} try { I.updateServer('i1', { name: '이름만' }); out.e = null; } catch (e) { out.e = [e.code, e.status, e.message.includes('읽지 못해(EACCES)'), e.message.includes('/')]; }`); assert.deepEqual(r.e, ['registry-unreadable', 503, true, false]); assert.equal(text('idrac.json'), was);
  key('A'); assert.equal(run(`${deny} out.ok = I.updateServer('i1', { name: '이름만' }).ok;`).ok, true); assert.equal(run('out.pw = ipw();').pw.i1, 'I#1');
});

test('물려받지 않는 저장(전체 교체)은 남기지 않는다 · 대소문자만 다른 엣지 사본이 둘이면 최근 것의 암호문이 남는다 — 최근 것이 비어 있으면 옛 것 · 최근 것에 계정 이름만 없으면 최근 비밀번호(로더가 합치는 값과 같다)', () => {
  wipe(); run(idracs); key('B'); run(`I.importServers([1, 2].map((n) => ({ id: 'i' + n, name: 'i' + n, host: '10.8.7.' + n, username: 'root' })), 'replace');`); assert.deepEqual(sealedOf(), { i1: '', i2: '' });
  key('A'); wipe(); run(idracs); const was = sealedOf(); key('B'); run(`I.importServers([1, 2].map((n) => ({ id: 'i' + n, name: 'i' + n, host: '10.8.7.' + n, username: 'root' })), 'merge');`); assert.deepEqual([sealedOf().i1, sealedOf().i5], [was.i1, was.i5], '병합은 물려받는다');
  for (const [blank, want] of [[false, 'NOW#1'], [true, 'OLD#1'], ['user', 'NOW#1']]) {
    wipe(); const vc = (pw) => `{ enabled: true, vcenters: { vcA: { enabled: true, username: 'root', password: '${pw}' } } }`; run(`AG.setAssignedGpuGuest('edge-a', ${vc('NOW#1')}); AG.setAssignedGpuGuest('zz', ${vc('OLD#1')});`);
    const f = read('central-agent-gpu-guest.json'); const next = { 'edge-a': { ...f['edge-a'], _updatedAt: 2000 }, 'Edge-A': { ...f.zz, _updatedAt: 1000 } }; if (blank === true) next['edge-a'].vcenters.vcA.password = ''; if (blank === 'user') next['edge-a'].vcenters.vcA.username = ''; fs.writeFileSync(at('central-agent-gpu-guest.json'), JSON.stringify(next));
    key('B'); run(`AG.setAssignedGpuGuest('other', { enabled: true });`); key('A'); assert.deepEqual(run(`const v = AG.getAssignedGpuGuest('edge-a').vcenters.vcA; out.pw = [v.username, v.password];`).pw, ['root', want], String(blank));
  }
});

test('권한만 바뀌어 지금은 열리지 않는 파일 — 장비를 바꾸기 전에 묻는 확인도, 화면 저장의 사유(409)도, 스캔 등록의 회신도 같은 답을 한다 · 읽어 둔 목록은 그대로 쓴다', () => {
  wipe(); run(`${idracs} S.saveScanRanges({ datacenterId: 'dc1', ranges: ['10.1.0.0/28'], username: 'root', password: 'S#1' }); AG.setAssignedGpuGuest('E1', { enabled: true, vcenters: { vcA: { enabled: true, username: 'root', password: 'G#1', winUsername: 'Administrator' } } });`);
  const files = ['idrac.json', 'idrac-scan-ranges.json', 'central-agent-gpu-guest.json']; const was = files.map(text);
  const r = run(`ipw(); S.listScanRanges(); const real = fs.openSync; const bad = ${JSON.stringify(files)}; fs.openSync = (p, ...a) => { if (bad.some((f) => String(p).endsWith('/' + f))) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return real(p, ...a); }; (await import('node:module')).syncBuiltinESMExports();
    const say = (x) => x && [x.code, x.status, /파일 권한/.test(x.reason)]; const got = (f) => { try { return say(f()); } catch (e) { return ['던짐', e.code, e.status]; } };
    out.idrac = [got(() => I.registryFileRefusal()), got(() => I.registryWriteRefusal()), got(() => I.updateServer('i1', { name: 'x' })), got(() => I.importServers([{ id: 'i9', name: 'i9', host: '10.8.7.9', username: 'root', password: 'p' }]))];
    const reg = I.registerScanned([{ ip: '10.8.7.8', vendor: 'dell' }], 'root', 'p'); out.reg = [reg.ok, reg.code]; out.scan = got(() => S.scanRangesWriteRefusal());
    out.edge = [AG.gpuGuestConfigFileRefusal()?.code, got(() => AG.gpuGuestConfigWriteRefusal()), got(() => AG.setAssignedGpuGuest('E1', { concurrency: 3 }))]; out.pw = [ipw().i1, AG.getAssignedGpuGuest('E1').vcenters.vcA.password];
    fs.openSync = real; (await import('node:module')).syncBuiltinESMExports(); out.back = [I.registryFileRefusal(), S.scanRangesWriteRefusal(), AG.gpuGuestConfigWriteRefusal(), AG.gpuGuestConfigFileRefusal()];`);
  const no = ['registry-unreadable', 409, true]; assert.deepEqual(r.idrac.slice(0, 2), [no, no]); for (const x of r.idrac.slice(2)) assert.ok(['registry-unreadable', '던짐'].includes(x?.[0]) && x.includes('registry-unreadable') && x.includes(409), JSON.stringify(x));
  assert.deepEqual([r.reg, r.scan], [[false, 'registry-unreadable'], no]); assert.deepEqual(r.edge, ['registry-write-failed', ['settings-unreadable', 409, true], ['던짐', 'settings-unreadable', 409]]);
  assert.deepEqual([r.pw, r.back], [['I#1', 'G#1'], [null, null, null, null]]); assert.deepEqual(files.map(text), was, '원본은 그대로');
});

test('권한만 바뀐 파일 — 이 프로세스가 아직 읽지 않은 등록부도 지금 열어 본다(암호문을 확인하는 등록부만 — mustOpen) · 쓰기만 막힌 파일(읽기 전용)은 바꿔 놓을 수 있으므로 막지 않는다 · 배포 저장 · 조회 라우트가 까닭을 싣는다', () => {
  wipe(); run(`${idracs} AG.setAssignedGpuGuest('E1', { enabled: true, vcenters: { vcA: { enabled: true, username: 'root', password: 'G#1' } } });`); const was = text('central-agent-gpu-guest.json');
  const r = run(`const { makeLoadError } = await import(${u('../src/util/registryCore.js')}); const { fileWriteProblem } = await import(${u('../src/util/atomicWrite.js')}); const { adminRouter } = await import(${u('../src/routes/admin.js')}); const express = (await import('express')).default;
    const app = express(); app.use(express.json()); app.use((q, _r, n) => { q.user = { username: 'adm', role: 'admin', scope: null }; n(); }); app.use('/a', adminRouter); const srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
    const call = async (method, body) => { const x = await fetch('http://127.0.0.1:' + srv.address().port + '/a/gpu-guest/deploy/E1', { method, headers: { 'content-type': 'application/json' }, body }); return [x.status, await x.json()]; };
    const file = ${JSON.stringify('idrac.json')}; const reg = process.env.CONFIG_DIR + '/' + file; const real = fs.openSync; let only = ''; const sync = async () => (await import('node:module')).syncBuiltinESMExports();
    fs.openSync = (p, f, ...a) => { if (['idrac.json', 'central-agent-gpu-guest.json'].some((x) => String(p).endsWith('/' + x)) && (only === 'all' || (only === 'w' && f === 'r+'))) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return real(p, f, ...a); }; await sync();
    const fresh = makeLoadError({ label: '등록부', file: reg, mustOpen: true }); const bare = makeLoadError({ label: '등록부', file: reg }); out.ok = [fresh.writeRefusal(), fileWriteProblem(reg)]; only = 'w'; out.w = [fresh.writeRefusal(), fileWriteProblem(reg)]; only = 'all'; out.all = [fresh.writeRefusal()?.code, fileWriteProblem(reg), bare.writeRefusal()];
    const [s, j] = await call('PUT', '{"concurrency":3}'); out.put = [s, j.code, /파일 권한/.test(j.reason)]; const [gs, g] = await call('GET'); out.get = [gs, !!g.loadError || !!g.readError || !!g.unread, JSON.stringify(g).includes('G#1')]; only = ''; const [s2, j2] = await call('PUT', '{"concurrency":3}'); out.back = [s2, j2.ok]; const [, g2] = await call('GET'); out.clean = [!!g2.loadError, !!g2.readError, !!g2.unread]; srv.closeAllConnections(); srv.close();`);
  assert.deepEqual([r.ok, r.w, r.all], [[null, null], [null, null], ['registry-unreadable', 'EACCES', null]]); assert.deepEqual(r.put, [409, 'settings-unreadable', true]); assert.deepEqual([r.get, r.back, r.clean], [[200, true, false], [200, true], [false, false, false]]); assert.notEqual(text('central-agent-gpu-guest.json'), was);
});

test('암호문을 확인하는 등록부와 ‘지금 열리는가’ 를 묻는 등록부는 같다 — 나머지 등록부의 저장은 권한만 바뀌었다고 거절하지 않는다(재현 — 장비를 바꾼 뒤 저장이 거절되고, 예약 백업이 표시 없이 멈췄다)', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url)); const files = fs.readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith('.js')); const code = (f) => stripComments(fs.readFileSync(path.join(src, f), 'utf8'));
  const keep = files.filter((f) => f !== path.join('security', 'keepSealed.js') && /\bkeepLostSeals\(/.test(code(f))).sort(); const must = files.filter((f) => /mustOpen:\s*true|\bopenProblem\(FILE\)/.test(code(f))).sort();
  const fresh = path.join('gpu', 'settings.js'); assert.match(code(fresh), /function readFile\(\)[^]{0,400}readFileSync\(FILE/, '부를 때마다 파일을 읽는다 — 지금 못 읽으면 그 자리에서 안다');
  assert.ok(keep.length >= 4 && keep.includes(fresh), keep.join()); assert.deepEqual(must, keep.filter((f) => f !== fresh));
});
