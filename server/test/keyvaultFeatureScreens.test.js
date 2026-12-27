/**
 * 키볼트 단계 2 — 기능 화면(베어메탈 스토리지 · 서버 정보 · 서버 명령 · 사용률)이 계정 입력 칸 대신 상태 · 이유 · 링크를 보이는 데 필요한 서버 쪽 재료.
 *  F1 계정 이름 칸이 없는 저장은 있던 이름과 비밀번호를 지킨다(키볼트가 켜진 화면은 그 칸이 없다 — root 로 읽으면 비밀번호가 폐기된다)
 *  F2 계정 때문에 접속하지 않은 결과는 까닭의 코드를 싣는다(화면이 문구를 뜯어 보지 않는다) · 앞 주기의 코드가 남지 않는다
 *  F3 네 화면의 응답이 키볼트가 켜졌는지를 말한다
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveBmServer, listBmServersRaw, listBmServers } from '../src/bmstor/registry.js';
import { bindOfWrite, bodyUser } from '../src/bmusage/onboard/bindRule.js';
import { collectServer } from '../src/bmstor/collect.js';
import { aggregate } from '../src/bmstor/agg.js';

const raw = (id) => listBmServersRaw().find((s) => s.id === id);

test('F1 계정 이름 칸이 없는 저장 — 있던 계정과 비밀번호를 그대로 둔다', () => {
  const r = saveBmServer({ name: 'f1', host: '10.90.0.1', username: 'monitor', password: 'pw-F1-secret', mounts: '/' });
  assert.equal(r.ok, true);
  const again = saveBmServer({ id: r.server.id, name: 'f1-새 이름', host: '10.90.0.1', port: 22, mounts: '/\n/data' });
  assert.equal(again.ok, true); assert.equal(again.droppedSecrets, undefined, '계정이 바뀐 것이 아니다');
  assert.equal(raw(r.server.id).username, 'monitor'); assert.equal(raw(r.server.id).password, 'pw-F1-secret'); assert.equal(raw(r.server.id).name, 'f1-새 이름');
  // 주소를 바꾸면 예전처럼 폐기한다 — 이름은 남는다
  const moved = saveBmServer({ id: r.server.id, name: 'f1', host: '10.90.0.2', mounts: '/' });
  assert.deepEqual(moved.droppedSecrets, ['password']); assert.equal(raw(r.server.id).username, 'monitor');
  // 칸을 주면 그 값(빈 값 = root) · 새 서버는 root
  assert.deepEqual([bodyUser({ username: '' }, { username: 'monitor' }), bodyUser({ username: ' ops ' }, { username: 'monitor' }), bodyUser({}, null), bodyUser({}, { username: 'monitor' })], ['root', 'ops', 'root', 'monitor']);
  assert.equal(saveBmServer({ name: 'f1b', host: '10.90.0.3', mounts: '/' }).server.username, 'root');
});

test('F1b 묶음 판정도 같은 이름으로 — 키로 붙는 서버의 이름만 고친 저장이 ‘새 묶음’ 이 되지 않는다', () => {
  const ex = { host: '10.90.0.5', port: 22, username: 'monitor', keyRef: 'k1' };
  assert.deepEqual(bindOfWrite(ex, { host: '10.90.0.5' }), { binds: false, moved: false, cred: '', key: 'k1' });
  assert.equal(bindOfWrite(ex, { host: '10.90.0.5', username: 'root' }).moved, true);
});

test('F2 까닭의 코드 — 계정 판정에서 막힌 결과만 · 성공이면 비운다', async () => {
  const held = await collectServer({ host: '10.90.0.9', mounts: ['/'], authError: '키볼트 저장소를 읽지 못했습니다', authErrorCode: 'vault-unreadable' });
  assert.equal(held.ok, false); assert.equal(held.credCode, 'vault-unreadable');
  assert.equal(held.authErrorCode, undefined, '정지 판정이 보는 칸은 그대로다');
  const s = { id: 'a', host: 'h', mounts: ['/'], enabled: true };
  const code = (r) => aggregate([s], new Map([['a', r]])).perServer[0].credCode;
  assert.equal(code(held), 'vault-unreadable');
  assert.equal(code({ ok: false, mounts: [], error: 'x', authErrorCode: 'not-configured' }), 'not-configured');
  assert.equal(code({ ok: false, mounts: [], error: '정지', credCode: '', authErrorCode: 'not-configured' }), '', '정지로 덮은 결과에 앞 주기의 코드가 남지 않는다');
  assert.equal(code({ ok: true, mounts: [], credCode: 'vault-unreadable' }), '');
  assert.equal(aggregate([s], new Map()).perServer[0].credCode, '');
});

test('F3 네 화면의 응답이 키볼트가 켜졌는지를 말한다', async () => {
  const info = (await import('../src/serverinfo/service.js')).buildView(); const cmd = (await import('../src/servercmd/service.js')).buildView();
  const { bmVaultOn } = await import('../src/bmstor/registry.js');
  assert.equal(info.keyvault, bmVaultOn()); assert.equal(cmd.keyvault, bmVaultOn());
  assert.equal(JSON.stringify([info, cmd, listBmServers()]).includes('pw-F1-secret'), false);
});

test('F4 지금 붙을 수 있는가 — 기능 화면이 ‘미설정’ 을 지어내지 않는다: 코드 · 계정의 출처 · 누구로 · 비밀은 없다', async () => {
  const { accessOf } = await import('../src/bmusage/onboard/refs.js'); const mk = (o) => { const r = saveBmServer({ name: `a${o.host}`, port: 22, mounts: ['/'], enabled: true, os: 'linux', ...o }); assert.equal(r.ok, true, r.reason); return raw(r.server.id); };
  const own = mk({ host: '10.88.0.1', username: 'svc', password: 'pw-F4-secret' }); const none = mk({ host: '10.88.0.2', username: 'svc' });
  assert.deepEqual(accessOf(own, 'server-cmd'), { code: '', source: 'own', who: 'svc', name: '' }); const n = accessOf(none, 'server-cmd'); assert.ok(n.code, '계정이 없으면 까닭의 코드가 있다'); assert.equal(n.who, '');
  const info = (await import('../src/serverinfo/service.js')).buildView(); const cmd = (await import('../src/servercmd/service.js')).buildView(); const ssh = (await import('../src/sshaccess/service.js'));
  for (const v of [info, cmd]) { const s = v.servers.find((x) => x.id === own.id); assert.deepEqual([s.account.access.code, s.account.access.source, s.account.access.who], ['', 'own', 'svc']); assert.ok(v.servers.find((x) => x.id === none.id).account.access.code); }
  const all = JSON.stringify([info, cmd, ssh.buildView ? ssh.buildView({ user: { role: 'admin' } }) : null]); assert.equal(all.includes('pw-F4-secret'), false);
});
