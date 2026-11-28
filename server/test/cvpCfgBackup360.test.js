/**
 * test/cvpCfgBackup360.test.js — v3.60 CVP 설정 백업(docs/design/cvp-config-backup) 회귀.
 *  ① 가림 — 규칙별 비밀이 출력에 남지 않는다 · 멱등(가린 판을 다시 돌려도 같은 글 · 들어온 지문 유지) · 긴 줄 · PEM · 'snmp-server host' 커뮤니티
 *  ② 비교 — 더함 · 뺌 · 비밀 값 바뀜(~) · 지문 세대가 다르면 '비교할 수 없음'(바뀜으로 세지 않음) · 규칙이 바뀐 뒤 새로 가린 줄은 변경 아님
 *  ③ 저장소 — 같으면 확인 시각만 · 바뀐 판 · 기준 · 보존 정리가 기준 · 최신 판을 남긴다 · 엣지 '보냄' 표시
 *  ④ 중앙 수신 정제 — 위임 밖 거절 · 엣지가 놓친 비밀을 중앙이 가림(지문 없음) · 같은 판 두 번(src_id) · 지문 모양 정제
 *  ⑤ 엣지 → 실제 centralRouter 왕복(pushCfgNow → /api/central/cvp-cfg → 중앙 DB) · 구버전 중앙 보류
 *  ⑥ 수집 — 경로 후보 순서 · uri 따라가기 · 실패 종류 · 받을 때 판정(현지 시각) · 지문 키(중앙 하나 · 손상이면 새로 만들지 않음 · 엣지 세대 대조)
 *  ⑦ 라우트 권한 — 비관리자 403 · 범위 계정 403 · 낱말 빼기는 소유자 등급 + OTP · 미리보기는 저장하지 않음 · 찾기 글자 길이
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvpcfg360-'));
process.env.CONFIG_DIR = tmp;
process.env.AUTH_ENABLED = 'true';
process.env.CENTRAL_TOKEN = 'ctok-360';
process.env.CVP_CFG_GAP_MS = '0';
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const C = await import('../src/cvp/cfgbak/core.js');
const KEY = Buffer.alloc(32, 7);
const KEY2 = Buffer.alloc(32, 9);
const RAW = [
  '! Command: show running-config',
  '! device: leaf1 (DCS-7050SX3, EOS-4.30.5M)',
  '!',
  'daemon TerminAttr',
  '   exec /usr/bin/TerminAttr -cvaddr=10.9.0.40:9910 -cvauth=key,TERMSECRET1 -cvvrf=MGMT -taillogs',
  '!',
  'hostname leaf1',
  'username admin privilege 15 role network-admin secret sha512 $6$SALT$HASHVALUE1',
  'enable password sha512 $6$ENABLEHASH',
  'aaa root secret sha512 $6$ROOTHASH',
  'snmp-server community COMMRO1 ro',
  'snmp-server host 10.9.0.20 version 2c COMMHOST1',
  'snmp-server user u1 g1 v3 auth sha AUTHPW1 priv aes PRIVPW1',
  'tacacs-server host 10.9.0.30 key 7 TACKEY1',
  'radius-server key 7 RADKEY1',
  'ntp authentication-key 1 sha1 7 NTPKEY1',
  'router bgp 65101',
  '   neighbor 10.255.0.1 password 7 BGPPW1',
  '   neighbor 10.255.0.1 maximum-routes 12000',
  'interface Ethernet1',
  '   ip ospf message-digest-key 1 md5 7 OSPFKEY1',
  '   mtu 9214',
  'management security',
  '   ssl key mykey.pem',
  '-----BEGIN RSA PRIVATE KEY-----',
  'PEMLINE1SECRET',
  'PEMLINE2SECRET',
  '-----END RSA PRIVATE KEY-----',
  'end',
].join('\n');
const SECRETS = ['TERMSECRET1', 'HASHVALUE1', 'ENABLEHASH', 'ROOTHASH', 'COMMRO1', 'COMMHOST1', 'AUTHPW1', 'PRIVPW1', 'TACKEY1', 'RADKEY1', 'NTPKEY1', 'BGPPW1', 'OSPFKEY1', 'PEMLINE1SECRET', 'PEMLINE2SECRET'];

test('① 가림 — 규칙별 비밀이 남지 않고 · 머리 주석을 빼고 · 멱등이다', () => {
  const m = C.maskConfig(RAW, { key: KEY });
  assert.equal(m.ok, true);
  const txt = m.lines.join('\n');
  for (const s of SECRETS) assert.ok(!txt.includes(s), `비밀이 남았다: ${s}`);
  assert.ok(!txt.includes('! Command:') && !txt.includes('! device:'), '머리 주석(읽을 때마다 바뀜)을 뺀다');
  assert.ok(txt.includes('snmp-server community (가림) ro'), '커뮤니티는 다음 낱말만');
  assert.ok(txt.includes('snmp-server host 10.9.0.20 version 2c (가림)'), '알림 대상 커뮤니티(이름 없는 자리)');
  assert.ok(txt.includes('ntp authentication-key 1 sha1 7 (가림)'), '키 번호 · 방식은 남긴다');
  assert.ok(txt.includes('-cvauth=(가림)') && txt.includes('-cvvrf=MGMT'), "'이름=값' 은 값만");
  assert.ok(txt.includes('   neighbor 10.255.0.1 maximum-routes 12000'), '비밀 없는 줄은 그대로');
  assert.ok(m.keyGen && m.keyGen === C.keyGenOf(KEY));
  for (const v of Object.values(m.fps)) assert.match(v, /^[0-9a-f]{24}$/);
  // 멱등 — 가린 판을 다시(키 없이) 돌려도 같은 글 · 들어온 지문 그대로 · 새로 가린 줄 0
  const again = C.maskConfig(m.lines.join('\n'), { keepFps: m.fps });
  assert.deepEqual(again.lines, m.lines);
  assert.deepEqual(again.fps, m.fps);
  assert.equal(again.newlyMasked, 0);
  // 더한 낱말
  const w = C.maskConfig('hostname a\nfoo shared-thing XYZSECRET\nbar mytoken9 ok', { words: ['mytoken9'] });
  assert.ok(!w.lines.join('\n').includes('ok') || w.lines[2] === 'bar mytoken9 (가림)');
  assert.equal(w.lines[2], 'bar mytoken9 (가림)');
});

test('① 가림 — 긴 줄은 가린 뒤에 자르고 다시 돌려도 같다 · 가린 줄은 자르지 않는다', () => {
  const long = `description ${'x'.repeat(C.LINE_MAX + 50)}`;
  const sec = `   neighbor 10.1.1.1 description ${'y'.repeat(C.LINE_MAX)} password 7 LONGSECRET`;
  const m = C.maskConfig(`hostname a\n${long}\n${sec}`, { key: KEY });
  assert.ok(m.lines[1].endsWith(C.TRUNC) && m.lines[1].length <= C.LINE_MAX + 1);
  assert.ok(m.lines[2].endsWith(C.MASK) && !m.lines[2].includes('LONGSECRET'), '가린 줄은 자르지 않는다(표지가 잘려 나가지 않게)');
  const again = C.maskConfig(m.lines.join('\n'), { keepFps: m.fps });
  assert.deepEqual(again.lines, m.lines);
  assert.equal(again.newlyMasked, 0);
  assert.equal(C.maskConfig('x'.repeat(C.CONFIG_MAX_CHARS + 1)).reason, 'too-large');
  assert.equal(C.maskConfig('   \n  ').reason, 'empty');
});

test('② 비교 — 더함 · 뺌 · 비밀 값 바뀜 · 세대가 다르면 비교할 수 없음', () => {
  const A = C.maskConfig(RAW, { key: KEY });
  const B = C.maskConfig(RAW.replace('mtu 9214', 'mtu 1500').replace('COMMRO1', 'COMMRO2').replace('   neighbor 10.255.0.1 maximum-routes 12000\n', ''), { key: KEY });
  const d = C.diffLines(A, B);
  assert.deepEqual([d.add, d.del, d.sec, d.unk], [1, 2, 1, 0]);
  const marks = d.hunks.flatMap((h) => h.lines).filter((l) => l.s !== ' ' && l.s !== '@');
  assert.ok(marks.some((l) => l.s === '~' && l.t === 'snmp-server community (가림) ro'));
  assert.ok(marks.every((l) => !SECRETS.some((s) => l.t.includes(s))));
  const ch = C.changedLinesOf(d);
  assert.deepEqual(C.changedKindsOf(ch), ['intf', 'route', 'mgmt'], 'mtu(interface) · maximum-routes(라우팅) · 커뮤니티(관리)');
  // 다른 키(세대) — 비밀 값이 바뀌어도 '~' 로 세지 않고 unk 로 센다
  const B2 = C.maskConfig(RAW.replace('COMMRO1', 'COMMRO2'), { key: KEY2 });
  const d2 = C.diffLines(A, B2);
  assert.equal(d2.sec, 0);
  assert.ok(d2.unk >= 10, `세대가 다르면 비밀 줄 비교 불가로 센다(${d2.unk})`);
  assert.deepEqual([d2.add, d2.del], [0, 0]);
  // 같은 판끼리 — 차이 0
  const d0 = C.diffLines(A, A);
  assert.deepEqual([d0.add, d0.del, d0.sec, d0.unk, d0.hunks.length], [0, 0, 0, 0, 0]);
  // 묶음 서명 — 같은 변경은 같은 서명, 다른 구획의 같은 줄은 다른 서명
  const s1 = C.changeSigOf([{ s: '+', t: '   mtu 1500', head: 'interface Ethernet1' }]);
  const s2 = C.changeSigOf([{ s: '+', t: '   mtu 1500', head: 'interface Ethernet1' }]);
  const s3 = C.changeSigOf([{ s: '+', t: '   mtu 1500', head: 'interface Ethernet2' }]);
  assert.equal(s1, s2); assert.notEqual(s1, s3);
});

test('② 규칙이 바뀐 뒤 — 예전 판을 지금 규칙으로 다시 가려 비교한다(새로 가린 줄은 변경 아님)', () => {
  const old = C.maskConfig('hostname a\nfoo special-x VALUE1', { key: KEY, words: [] });
  const now = C.maskConfig('hostname a\nfoo special-x VALUE1', { key: KEY, words: ['special-x'] });
  assert.notEqual(old.maskRev, now.maskRev);
  const raw = C.diffLines(old, now);
  assert.ok(raw.add + raw.del > 0, '다시 가리지 않으면 변경으로 보인다');
  const fixed = C.diffLines(C.remaskForCompare(old, now.words), now);
  assert.deepEqual([fixed.add, fixed.del, fixed.sec], [0, 0, 0]);
  assert.equal(fixed.unk, 1);
});

test('② 큰 차이는 집합 비교로 줄인다(요청 경로 시간 상한)', () => {
  const a = { lines: Array.from({ length: 20_000 }, (_, i) => `line a${i}`), fps: {} };
  const b = { lines: Array.from({ length: 20_000 }, (_, i) => `line b${i}`), fps: {} };
  const t0 = Date.now();
  const d = C.diffLines(a, b, { hunkLinesMax: 50 });
  assert.equal(d.approx, true);
  assert.deepEqual([d.add, d.del], [20_000, 20_000]);
  assert.ok(Date.now() - t0 < 3_000, `${Date.now() - t0}ms`);
});

test('③ 저장소 — 같으면 확인 시각만 · 바뀐 판 · 기준 · 보존 정리 · 엣지 보냄 표시', async () => {
  const S = await import('../src/cvp/cfgbak/store.js');
  const T0 = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 100 * 86_400_000;
  const m1 = C.maskConfig(RAW, { key: KEY });
  const r1 = await S.addVersion({ agent: '', cvpId: 'c1', key: 'D1', hostname: 'leaf1', masked: m1, at: T0 });
  assert.ok(r1.ok && !r1.same);
  const r1b = await S.addVersion({ agent: '', cvpId: 'c1', key: 'D1', hostname: 'leaf1', masked: m1, at: T0 + 86_400_000 });
  assert.ok(r1b.same, '같은 판은 새로 저장하지 않는다');
  const m2 = C.maskConfig(RAW.replace('mtu 9214', 'mtu 1500'), { key: KEY });
  const r2 = await S.addVersion({ agent: '', cvpId: 'c1', key: 'D1', hostname: 'leaf1', masked: m2, at: T0 + 2 * 86_400_000 });
  assert.ok(r2.ok && r2.id !== r1.id);
  const h = await S.history('', 'c1', 'D1');
  assert.equal(h.total, 2);
  assert.equal(h.rows[0].add, 1); assert.equal(h.rows[0].del, 1); assert.equal(h.rows[1].first, true);
  assert.equal((await S.setBase('', 'c1', 'D1', r1.id, { by: 'adm', note: '월간 점검' })).ok, true);
  assert.equal((await S.setBase('', 'c1', 'OTHER', r1.id)).ok, false, '다른 장비의 판은 기준이 될 수 없다');
  // 보존 정리 — 판을 하나 더 넣고 상한 1 로 정리해도 기준(r1) · 최신(r3)은 남는다
  const m3 = C.maskConfig(RAW.replace('mtu 9214', 'mtu 9000'), { key: KEY });
  const r3 = await S.addVersion({ agent: '', cvpId: 'c1', key: 'D1', hostname: 'leaf1', masked: m3, at: T0 + 3 * 86_400_000 });
  await S.pruneVersions({ retentionDays: 1, maxVersions: 1, now: T0 + 200 * 86_400_000 });
  const left = (await S.history('', 'c1', 'D1')).rows.map((r) => r.id).sort((a, b) => a - b);
  assert.deepEqual(left, [r1.id, r3.id]);
  // 엣지 보냄
  const up = await S.unpushed({});
  assert.ok(up.rows.length >= 2 && up.rows.every((r) => typeof r.bodyGz === 'string'));
  await S.markPushed(up.rows.map((r) => r.srcId));
  assert.equal((await S.unpushed({})).rows.length, 0);
  // 같은 글 · 다른 세대 = 키만 바뀐 판(변경으로 세지 않는다)
  const rk = await S.addVersion({ agent: '', cvpId: 'c1', key: 'D1', hostname: 'leaf1', masked: C.maskConfig(RAW.replace('mtu 9214', 'mtu 9000'), { key: KEY2 }), at: T0 + 4 * 86_400_000 });
  const v = await S.getVersion(rk.id);
  assert.equal(v.rekey, true);
  const ch = await S.changesSince(T0);
  assert.ok(!ch.rows.some((r) => r.id === rk.id), '키만 바뀐 판은 변경 흐름에 넣지 않는다');
});

test('④ 중앙 수신 정제 — 위임 밖 거절 · 놓친 비밀을 중앙이 가림 · 같은 판 두 번 · 지문 모양', async () => {
  const E = await import('../src/central/cvpCfgEdge.js');
  const S = await import('../src/cvp/cfgbak/store.js');
  const owned = new Set(['cvpE']);
  const leaky = 'hostname e1\nsnmp-server community LEAKED1 ro\n   neighbor 1.1.1.1 password 7 (가림)';   // 구버전 엣지가 놓친 커뮤니티
  const gz = (t) => zlib.gzipSync(Buffer.from(t)).toString('base64');
  const body = {
    states: [{ cvpId: 'cvpE', key: 'E1', hostname: 'edge-leaf-1', lastOkAt: Date.now() + 10 * 86_400_000, errKind: 'bogus' }, { cvpId: 'other', key: 'X' }, 'str'],
    versions: [
      { srcId: 5, cvpId: 'cvpE', key: 'E1', seenAt: Date.now(), bodyGz: gz(leaky), fps: { 2: 'a'.repeat(24), 9: 'zz', '__proto__': 'x' }, keyGen: 'abcdef012345', words: [] },
      { srcId: 6, cvpId: 'other', key: 'X', bodyGz: gz('hostname x\nend') },
      { srcId: 7, cvpId: 'cvpE', key: 'E2', bodyGz: 'not-base64-gzip' },
    ],
  };
  const r = await E.importEdgeCfg('edge-a', body, owned);
  assert.deepEqual(r.ids, [5]);
  assert.equal(r.dropped.notOwned, 2);
  assert.equal(r.dropped.body, 1);
  assert.equal(r.centralMasked, 1);
  const st = (await S.listStates({ cvpId: 'cvpE' })).rows.find((x) => x.key === 'E1');
  assert.ok(st.lastOkAt <= Date.now() + 5_000, '엣지 시각은 수신 시각으로 자른다');
  assert.equal(st.errKind, null, '모르는 오류 종류는 버린다');
  const v = await S.getVersion(st.latestId);
  assert.ok(!v.lines.join('\n').includes('LEAKED1'), '중앙이 한 번 더 가린다');
  assert.equal(v.fps['1'], null, '중앙이 새로 가린 줄은 지문이 없다(비교할 수 없음)');
  assert.equal(v.fps['2'], 'a'.repeat(24), '이미 가린 줄은 들어온 지문을 그대로');
  assert.equal(v.centralMasked, 1);
  // 같은 판 두 번(엣지가 답을 못 받아 다시 보냄) — 새 판을 만들지 않고 같은 번호를 답한다
  const r2 = await E.importEdgeCfg('edge-a', { versions: [body.versions[0]] }, owned);
  assert.deepEqual(r2.ids, [5]);
  assert.equal((await S.history('edge-a', 'cvpE', 'E1')).total, 1);
  // 더 새 판(8)을 받은 뒤 옛 판(5)과 새 판(8)이 함께 다시 와도 — 옛 판을 최신으로 다시 넣지 않는다(src_id 로 거른다 · 순서가 뒤집히지 않는다)
  const v8 = { ...body.versions[0], srcId: 8, bodyGz: gz(leaky.replace('e1', 'e1b')) };
  assert.deepEqual((await E.importEdgeCfg('edge-a', { versions: [v8] }, owned)).ids, [8]);
  const r3 = await E.importEdgeCfg('edge-a', { versions: [body.versions[0], v8] }, owned);
  assert.deepEqual(r3.ids, [5, 8]);
  const h3 = await S.history('edge-a', 'cvpE', 'E1');
  assert.equal(h3.total, 2, '다시 온 옛 판을 새 판으로 넣지 않는다');
  assert.equal(h3.rows[0].srcId, 8, '최신 판은 그대로 8');
});

test('⑤ 엣지 → 실제 centralRouter 왕복 · 받은 판만 보냄 표시 · 구버전 중앙 보류', async () => {
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js');
  const reg = await import('../src/cvp/registry.js');
  const S = await import('../src/cvp/cfgbak/store.js');
  const W = await import('../src/cvp/cfgbak/worker.js');
  const { config } = await import('../src/config.js');
  const srvRec = reg.saveServer({ name: 'CVP-E', host: 'https://10.99.0.9', authMode: 'token', token: 't', agent: 'edge-z' });
  const app = express();
  app.use(express.json({ limit: '16mb', inflate: true }));
  app.use('/api/central', centralRouter);
  const central = await new Promise((r) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => r(s)); });
  const old = await new Promise((r) => { const s = http.createServer((_q, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, saved: { devices: 0 } })); }).listen(0, '127.0.0.1', () => r(s)); });
  try {
    // 엣지 로컬 판(agent '') — 이 노드 몫 CVP 의 판
    await S.addVersion({ agent: '', cvpId: srvRec.id, key: 'Z1', hostname: 'z1', masked: C.maskConfig('hostname z1\nsnmp-server community ZC ro', { key: KEY }), at: Date.now() - 1000 });
    W._resetCfgWorkerForTest();
    config.agent.centralUrl = `http://127.0.0.1:${old.address().port}`; config.agent.centralToken = 'ctok-360'; config.agent.name = 'edge-z';
    const r0 = await W.pushCfgNow();
    assert.equal(r0.ok, false);
    assert.match(r0.reason, /구버전 중앙/);
    assert.ok((await S.unpushed({})).rows.some((x) => x.cvpId === srvRec.id), '구버전 중앙에 보낸 판은 보낸 것으로 치지 않는다');
    assert.equal((await W.pushCfgNow()).held, true, '보류 시간 안에는 보내지 않는다');
    W._resetCfgWorkerForTest();
    config.agent.centralUrl = `http://127.0.0.1:${central.address().port}`;
    const r1 = await W.pushCfgNow();
    assert.equal(r1.ok, true, r1.reason);
    assert.ok(r1.sent >= 1);
    assert.ok(!(await S.unpushed({})).rows.some((x) => x.cvpId === srvRec.id));
    const st = (await S.listStates({ cvpId: srvRec.id })).rows.find((x) => x.agent === 'edge-z' && x.key === 'Z1');
    assert.ok(st && st.latestId, '중앙 DB 에 엣지 이름으로 들어갔다');
    const v = await S.getVersion(st.latestId);
    assert.ok(v.lines.includes('snmp-server community (가림) ro'));
    assert.equal(W.cfgAckOf({ saved: { cfg: { ids: [1, 'x', -2] } } }).ids.length, 1);
  } finally {
    config.agent.centralUrl = ''; config.agent.centralToken = '';
    central.close(); old.close();
  }
});

test('⑥ 수집 — 후보 순서 · uri 따라가기 · 실패 종류 · 받을 때(현지 시각)', async () => {
  const F = await import('../src/cvp/cfgbak/fetch.js');
  const W = await import('../src/cvp/cfgbak/worker.js');
  const calls = [];
  const sess = (routes) => ({ get: async (p) => { calls.push(p); for (const [re, r] of routes) if (re.test(p)) return r; return { ok: false, status: 404 }; } });
  const CFG = 'hostname a\ninterface Ethernet1\n   mtu 9214\nend';
  // 후보 1(cvpservice) — MAC 이 있으면 먼저
  let r = await F.fetchRunningConfig(sess([[/cvpservice/, { ok: true, status: 200, text: JSON.stringify({ output: CFG }) }]]), { key: 'S1', mac: '00:1c:73:aa:bb:cc' });
  assert.deepEqual([r.ok, r.path], [true, 'cvpservice']);
  // 후보 2 — uri 를 한 번 따라간다(같은 CVP 의 상대 경로만)
  calls.length = 0;
  r = await F.fetchRunningConfig(sess([[/configstatus/, { ok: true, status: 200, text: JSON.stringify({ value: { uri: '/api/v3/cfg/S1/running' } }) }], [/\/api\/v3\/cfg/, { ok: true, status: 200, text: CFG }]]), { key: 'S1' });
  assert.deepEqual([r.ok, r.path], [true, 'configstatus']);
  assert.ok(calls.includes('/api/v3/cfg/S1/running'));
  assert.equal(F.extractConfig(JSON.stringify({ uri: '//evil.example/x' })), null, '다른 호스트로 가는 uri 는 따라가지 않는다');
  assert.equal(F.extractConfig(JSON.stringify({ uri: '/a/../b' })), null);
  // 지난번에 된 후보를 먼저
  calls.length = 0;
  await F.fetchRunningConfig(sess([[/Config\/running/, { ok: true, status: 200, text: JSON.stringify({ notifications: [{ updates: [{ value: `${CFG}\n${'!'.repeat(300)}` }] }] }) }]]), { key: 'S1', mac: 'm' }, 'telemetry');
  assert.match(calls[0], /Config\/running/);
  // 실패 종류
  r = await F.fetchRunningConfig(sess([]), { key: 'S1', mac: 'm' });
  assert.deepEqual([r.ok, r.kind], [false, 'no-path']);
  r = await F.fetchRunningConfig(sess([[/./, { ok: false, status: 403 }]]), { key: 'S1', mac: 'm' });
  assert.equal(r.kind, 'denied');
  r = await F.fetchRunningConfig(sess([[/./, { ok: true, status: 200, text: '{"something":1}' }]]), { key: 'S1', mac: 'm' });
  assert.equal(r.kind, 'unread');
  assert.equal(F.statusSummary({ cvpservice: 404, telemetry: 0 }), 'cvpservice HTTP 404 · telemetry 연결 실패');
  // 받을 때 — 오늘 받은 적 없고 현지 시각이 지났다
  const d = new Date(); d.setHours(3, 0, 0, 0);
  const at = d.getTime();
  assert.equal(W.cfgDue({ now: at, runAt: '02:00', lastRunDay: null }), true);
  assert.equal(W.cfgDue({ now: at, runAt: '04:00', lastRunDay: null }), false);
  assert.equal(W.cfgDue({ now: at, runAt: '02:00', lastRunDay: W.localDayOf(at) }), false);
  assert.ok(W.cvpBudgetMs(10_000) <= W.CVP_MAX_MS);
});

test('⑥ 지문 키 — 중앙은 하나만 만든다 · 손상이면 새로 만들지 않는다 · 엣지는 세대를 대조한다', async () => {
  const K = await import('../src/cvp/cfgbak/key.js');
  K._resetCfgKeyForTest();
  const a = K.ensureCentralKey();
  assert.ok(a && a.gen);
  K._resetCfgKeyForTest();
  const b = K.ensureCentralKey();
  assert.equal(b.gen, a.gen, '다시 읽어도 같은 키');
  const file = path.join(tmp, 'cvp-cfgbak-key.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(!String(raw.key).includes(a.key.toString('base64')) || raw.key === a.key.toString('base64'), '봉인 정책이 plain 이면 평문(설치 정책을 따른다)');
  const kept = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, '{broken');
  K._resetCfgKeyForTest();
  assert.equal(K.ensureCentralKey(), null, '손상이면 새 키(새 세대)를 만들지 않는다');
  assert.ok(fs.existsSync(file) && fs.readFileSync(file, 'utf8') === '{broken', '손상 파일을 옮기지 않는다(옮기면 곧바로 새 세대)');
  assert.match(K.cfgKeyStatus().error, /손상/);
  fs.writeFileSync(file, kept);
  K._resetCfgKeyForTest();
  const e = K.keyForEdge();
  assert.equal(K.setEdgeKey({ ...e, gen: '000000000000' }), false, '세대가 맞지 않으면 버린다');
  assert.equal(K.setEdgeKey({ key: 'AAAA', gen: e.gen }), false);
  assert.equal(K.setEdgeKey(e), true);
});

test('⑦ 라우트 — 관리자 판본 · 범위 · 낱말 빼기 게이트 · 미리보기 · 찾기 길이', async () => {
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  let who = { username: 'adm', role: 'admin', scope: null };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = who; next(); });
  app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const get = (p) => fetch(base + p);
  const post = (p, b, m = 'POST') => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  try {
    assert.equal((await get('/tools/cvp/cfgbak')).status, 200);
    who = { username: 'op', role: 'operator', scope: null };
    assert.equal((await get('/tools/cvp/cfgbak')).status, 403, '운영자도 볼 수 없다(관리자 전용)');
    who = { username: 'adm2', role: 'admin', scope: { vcenters: ['vc1'] } };
    assert.equal((await get('/tools/cvp/cfgbak')).status, 403, '범위 계정 403');
    who = { username: 'adm', role: 'admin', scope: null };
    // 미리보기 — 가린 글만 돌려주고 저장하지 않는다
    const pv = await (await post('/tools/cvp/cfgbak/mask-preview', { text: 'hostname a\nsnmp-server community PREVSECRET ro' })).json();
    assert.ok(pv.ok && pv.lines.join('\n').includes('(가림)') && !JSON.stringify(pv).includes('PREVSECRET'));
    const auditFile = path.join(tmp, 'audit.ndjson');
    assert.ok(!fs.existsSync(auditFile) || !fs.readFileSync(auditFile, 'utf8').includes('PREVSECRET'), '미리보기 글은 감사에도 싣지 않는다');
    // 낱말 더하기(관리자) · 빼기(소유자 등급 + OTP — OTP 없는 계정은 소유자가 아니면 403)
    const put = await (await post('/tools/cvp/cfgbak/settings', { extraWords: ['mysecretword'], enabled: true }, 'PUT')).json();
    assert.deepEqual(put.settings.extraWords, ['mysecretword']);
    const putLess = await (await post('/tools/cvp/cfgbak/settings', { extraWords: [] }, 'PUT')).json();
    assert.deepEqual(putLess.settings.extraWords, ['mysecretword'], '저장은 낱말을 빼지 않는다');
    assert.deepEqual(putLess.removedIgnored, ['mysecretword']);
    const rm = await post('/tools/cvp/cfgbak/words/remove', { words: ['mysecretword'] });
    assert.equal(rm.status, 403, '소유자 등급 + OTP 없이는 뺄 수 없다');
    // 찾기 글자 길이
    assert.equal((await get('/tools/cvp/cfgbak/search?q=ab')).status, 400);
    assert.equal((await get(`/tools/cvp/cfgbak/search?q=${'x'.repeat(200)}`)).status, 400);
    const sr = await (await get('/tools/cvp/cfgbak/search?q=hostname')).json();
    assert.ok(sr.counts && typeof sr.counts.has === 'number');
    // 없는 장비 · 판은 404
    assert.equal((await get('/tools/cvp/cfgbak/device?cvpId=nope&key=x')).status, 404);
    assert.equal((await get('/tools/cvp/cfgbak/version?id=999999')).status, 404);
  } finally { srv.close(); }
});

test('⑧ 복원 — 가림 낱말은 줄이지 않는다(낱말 빼기는 소유자 등급 + OTP · 복원은 OTP 를 묻지 않는다)', async () => {
  const R = await import('../src/cvp/cfgbak/restoreRule.js');
  const bak = JSON.stringify({ version: 1, enabled: false, extraWords: ['alpha-word'] });
  const cur = JSON.stringify({ version: 1, enabled: true, extraWords: ['alpha-word', 'beta-word'] });
  const r = R.reconcileCfgSettingsText(bak, cur);
  assert.deepEqual(r.keptWords, ['beta-word']);
  const j = JSON.parse(r.text);
  assert.deepEqual(j.extraWords, ['alpha-word', 'beta-word']);
  assert.equal(j.enabled, false, '나머지 칸은 백업 판본');
  assert.equal(R.reconcileCfgSettingsText(bak, null).text, bak, '지금 파일이 없으면(재해 복구) 백업 그대로');
  assert.equal(R.reconcileCfgSettingsText('{broken', cur).text, '{broken');
  const SR = await import('../src/backup/stagedRestore.js');
  fs.writeFileSync(path.join(tmp, 'cvp-cfgbak.json'), cur);
  const out = SR.reconcileForApply('cvp-cfgbak.json', bak, tmp);
  assert.deepEqual(JSON.parse(out.content).extraWords, ['alpha-word', 'beta-word']);
  assert.match(out.warning.reason, /가림을 줄이지 않습니다/);
  assert.ok(SR.RESTORE_KEEP_CURRENT.has('cvp-cfgbak-key.json') && SR.RESTORE_KEEP_CURRENT.has('cvp-cfgbak-state.json'));
});

/* ── 반증 1인(확정 12건) 회귀 ─────────────────────────────────────────────── */

test('반증 C1 · C2 · C3 — TerminAttr 다른 인자 · URL 계정 · 플래그 값 · VRRP · IPsec · SNMP 알고리즘 · 머리글 — 남지 않고 멱등', () => {
  const W = C.normalizeWords([]);
  const cases = [
    ['exec /usr/bin/TerminAttr -cvauth=key,AAA1 -cvopt=cv2.auth=key,CVOPTSECRET -cvproxy=http://pxuser:PROXYPASS@10.0.0.9:3128 -cvvrf=MGMT', ['AAA1', 'CVOPTSECRET', 'PROXYPASS', 'pxuser'], '-cvvrf=MGMT'],
    ['exec /usr/bin/TerminAttr -cvauth key,TAKEY2 -taillogs', ['TAKEY2'], '-taillogs'],
    ['vrrp 1 peer authentication text VRRPTXT', ['VRRPTXT'], 'authentication text'],
    ['ospfv3 authentication ipsec spi 256 sha1 0 ABCDEF0123', ['ABCDEF0123'], 'spi 256 sha1'],
    ['snmp-server user u g v3 auth sha512 AUTHX priv aes192c PRIVPASS', ['AUTHX', 'PRIVPASS'], 'priv aes192c'],
    ['snmp-server user u g v3 auth sha-256 AX2 priv aes-256 PY2', ['AX2', 'PY2'], 'auth sha-256'],
    ['alias foo bash curl -u admin:CURLPASS https://svc:URLPASS@host/x', ['CURLPASS', 'URLPASS'], 'admin:'],
    ['curl -H X-Api-Key: APIKEYVAL', ['APIKEYVAL'], 'X-Api-Key:'],
    ['curl -H Authorization: Bearer TOKVAL', ['TOKVAL', 'Bearer'], 'Authorization:'],
    ['PASS=XPASSV', ['XPASSV'], 'PASS='],
  ];
  for (const [line, secrets, keep] of cases) {
    const m = C.maskLine(line, W);
    for (const x of secrets) assert.ok(!m.text.includes(x), `${line} → ${m.text}`);
    assert.ok(m.text.includes(keep), `남길 것 ${keep}: ${m.text}`);
    const again = C.maskLine(m.text, W);
    assert.equal(again.text, m.text, `멱등: ${m.text}`);
    assert.equal(again.values.length, 0);
  }
  // 과다 가림을 줄였다 — 라우팅 정책의 community · 인증 방식만 적힌 줄 · aaa 는 그대로
  for (const ok of ['set community 65000:100', '   neighbor X send-community extended', 'ip ospf authentication message-digest', 'aaa authorization exec default local', '-cvcompression=gzip -taillogs']) {
    assert.equal(C.maskLine(ok, W).text, ok);
  }
  assert.equal(C.maskLine('snmp-server community PUBLIC9 ro', W).text, 'snmp-server community (가림) ro');
});

test('반증 C9 — 머리 주석은 맨 앞 주석 덩어리에서만 뺀다(중앙에서 다시 돌려도 줄 · 지문이 같다)', () => {
  const lines = ['! Command: show running-config', '! device: a (x, EOS-1)', '!', 'hostname a', 'banner motd', ...Array.from({ length: 18 }, (_, i) => `line ${i}`), '! Time: inside banner', 'EOF', 'username admin secret sha512 HASH1'];
  const m = C.maskConfig(lines.join('\n'), { key: KEY });
  assert.ok(m.lines.includes('! Time: inside banner'), '배너 안의 같은 모양 줄은 남긴다');
  const again = C.maskConfig(m.lines.join('\n'), { keepFps: m.fps });
  assert.deepEqual(again.lines, m.lines);
  assert.deepEqual(again.fps, m.fps);
});

test('반증 C11 — 큰 차이(집합 비교)에서도 비밀 값 바뀜을 센다', () => {
  const half = (p) => Array.from({ length: 6_500 }, (_, i) => `${p}${i}`);
  // 비밀 줄이 공통 앞 · 뒤가 아닌 가운데에 있다(집합 비교가 짝짓는 줄)
  const A = C.maskConfig([...half('a'), 'snmp-server community OLDC ro', ...half('b')].join('\n'), { key: KEY });
  const B = C.maskConfig([...half('c'), 'snmp-server community NEWC ro', ...half('d')].join('\n'), { key: KEY });
  const d = C.diffLines(A, B, { hunkLinesMax: 10 });
  assert.equal(d.approx, true);
  assert.equal(d.sec, 1);
});

test('반증 C5 · C12 · E3 — 재설치 뒤 같은 번호 · 키 없는 같은 글 · 엣지 미전송 판 보존', async () => {
  const S = await import('../src/cvp/cfgbak/store.js');
  const E = await import('../src/central/cvpCfgEdge.js');
  const gz = (t) => zlib.gzipSync(Buffer.from(t)).toString('base64');
  const owned = new Set(['cvpR']);
  const v = (srcId, text) => ({ srcId, cvpId: 'cvpR', key: 'R1', seenAt: Date.now(), bodyGz: gz(text), fps: {}, keyGen: '', words: [] });
  await E.importEdgeCfg('edge-r', { versions: [v(1, 'hostname r1\nmtu 1')] }, owned);
  // 재설치 — 같은 번호 1 · 다른 글
  const r = await E.importEdgeCfg('edge-r', { versions: [v(1, 'hostname r1\nmtu 2')] }, owned);
  assert.deepEqual(r.ids, [1]);
  const h = await S.history('edge-r', 'cvpR', 'R1');
  assert.equal(h.total, 2, '새 판으로 받는다');
  const latest = await S.getVersion(h.rows[0].id);
  assert.ok(latest.lines.includes('mtu 2'));
  // 확인 시각은 엣지 최신 판과 같은 글일 때만
  const before = latest.checkedAt;
  await E.importEdgeCfg('edge-r', { states: [{ cvpId: 'cvpR', key: 'R1', checkedAt: Date.now(), latestSha: 'f'.repeat(64) }] }, owned);
  assert.equal((await S.getVersion(latest.id)).checkedAt, before, '다른 판의 확인 시각으로 올리지 않는다');
  // 키 없는 같은 글 — 새 판이 아니다
  const k1 = C.maskConfig('hostname kk\nsnmp-server community KC ro', { key: KEY });
  const k0 = C.maskConfig('hostname kk\nsnmp-server community KC ro', { key: null });
  const a1 = await S.addVersion({ agent: '', cvpId: 'cK', key: 'K1', masked: k1, at: Date.now() });
  const a2 = await S.addVersion({ agent: '', cvpId: 'cK', key: 'K1', masked: k0, at: Date.now() });
  assert.equal(a2.same, true);
  assert.equal(a2.id, a1.id);
  // 엣지 미전송 판은 보존 · 상한 정리에서 지우지 않는다
  for (let i = 0; i < 4; i += 1) await S.addVersion({ agent: '', cvpId: 'cU', key: 'U1', masked: C.maskConfig(`hostname u\nmtu ${i}`), at: Date.now() - (500 - i) * 86_400_000 });
  await S.pruneVersions({ retentionDays: 30, maxVersions: 1, keepUnpushed: true });
  assert.equal((await S.history('', 'cU', 'U1')).total, 4);
  // 위임에서 빠진 CVP 의 판 · 상태는 명시해서 지운다 · 보낼 판은 이 엣지 몫만
  assert.equal((await S.unpushed({ cvpIds: ['nope'] })).rows.length, 0);
  assert.ok((await S.unpushed({ cvpIds: ['cU'] })).rows.length >= 1);
  await S.dropCvpRows(['cU']);
  assert.equal((await S.history('', 'cU', 'U1')).total, 0);
});

test('반증 C7 — 중앙 수신은 요청 하나의 풀기 예산을 지키고 판 사이에서 양보한다', async () => {
  const E = await import('../src/central/cvpCfgEdge.js');
  // 예산: 300KB 판 다섯 개를 예산 700KB 로 — 앞 둘만 받고 나머지는 'budget'(엣지는 받은 판만 보냄으로 친다 — 다음 push 에 다시)
  const big = zlib.gzipSync(Buffer.from(`hostname big\n${'interface Ethernet1\n   description x\n'.repeat(9_000)}`)).toString('base64');
  const five = Array.from({ length: 5 }, (_, i) => ({ srcId: 200 + i, cvpId: 'cvpB', key: `G${i}`, bodyGz: big }));
  const rb = await E.importEdgeCfg('edge-b', { versions: five }, new Set(['cvpB']), { unzipBudget: 700 * 1024 });
  assert.equal(rb.ids.length, 2);
  assert.equal(rb.dropped.budget, 3, '예산을 넘는 판부터는 이 요청에서 풀지 않는다');
  assert.equal(rb.dropped.body || 0, 0, '예산 때문에 잘린 판을 고장 난 판으로 세지 않는다');
  const bomb = zlib.gzipSync(Buffer.alloc(E.UNZIP_MAX_BYTES + 1024, 0x61)).toString('base64');
  const vers = Array.from({ length: 40 }, (_, i) => ({ srcId: 100 + i, cvpId: 'cvpB', key: `B${i}`, bodyGz: bomb }));
  let ticks = 0; const t = setInterval(() => { ticks += 1; }, 5);
  const r = await E.importEdgeCfg('edge-b', { versions: vers }, new Set(['cvpB']));
  clearInterval(t);
  assert.equal(r.ids.length, 0);
  assert.equal((r.dropped.body || 0) + (r.dropped.budget || 0), 40);
  assert.ok(ticks >= 2, `양보 없이 막았다(타이머 ${ticks}회)`);
});

test('반증 C8 · C10 — 인증 정지로 건너뛴 장비는 받지 못함 · 오래된 장비 · 대기열 대소문자', async () => {
  const W = await import('../src/cvp/cfgbak/worker.js');
  const S = await import('../src/cvp/cfgbak/store.js');
  const reg = await import('../src/cvp/registry.js');
  const cdb = await import('../src/cvp/db.js');
  const P = await import('../src/cvp/poller.js');
  const settings = await import('../src/cvp/cfgbak/settings.js');
  const { config } = await import('../src/config.js');
  config.agent.centralUrl = '';
  const srv = reg.saveServer({ name: 'CVP-AS', host: 'https://10.99.0.77', authMode: 'token', token: 'tok-as', agent: '' });
  await cdb.saveDevices({ agent: '', cvpId: srv.id, devices: [{ key: 'AS1', ts: Date.now(), hostname: 'as-1', ports: [] }] });
  settings.saveCfgSettings({ enabled: true });
  P.cvpAuthGuard.markAuthStopped(srv.id, P.credOf(reg.getServerWithSecret(srv.id)), 'HTTP 401');
  W._resetCfgWorkerForTest();
  await W.runCfgBackupOnce({ only: [{ cvpId: srv.id }] });
  const row = (await S.listStates({ cvpId: srv.id })).rows.find((x) => x.key === 'AS1');
  assert.equal(row?.errKind, 'auth-stopped', '장비 줄에도 적는다(CVP 단위만 적으면 장비가 같음으로 보였다)');
  P.cvpAuthGuard.clearAuthStop(srv.id);
  const R = await import('../src/routes/api/cvpCfg.js');
  const now = Date.now();
  assert.equal(R.stateKind({ latestId: 1, baseId: 1, lastOkAt: now - 60 * 3600_000, lastTryAt: now - 60 * 3600_000 }, { now, enabled: true }), 'fail', '이틀 넘게 성공이 없으면 같음이 아니다');
  assert.equal(R.stateKind({ latestId: 1, baseId: 1, lastOkAt: now - 60 * 3600_000 }, { now, enabled: false }), 'base', '꺼 두면 오래되는 것이 정상');
  W.queueCfgRequest('Edge-Seoul', 'c1', 'k1');
  assert.deepEqual(W.takeCfgRequests('edge-seoul'), [{ cvpId: 'c1', key: 'k1' }]);
});

test('반증 C4 — 낱말을 더하면 예전 판 · 비교 · 내려받기 · 변경 흐름도 지금 규칙으로 가린다', async () => {
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const S = await import('../src/cvp/cfgbak/store.js');
  const reg = await import('../src/cvp/registry.js');
  const settings = await import('../src/cvp/cfgbak/settings.js');
  const srv = reg.saveServer({ name: 'CVP-RM', host: 'https://10.99.0.78', authMode: 'token', token: 't', agent: '' });
  const t0 = Date.now() - 3600_000;
  await S.addVersion({ agent: '', cvpId: srv.id, key: 'RM1', hostname: 'rm-1', masked: C.maskConfig('hostname rm\nfoo zzword OLDVAL'), at: t0 });
  const v2 = await S.addVersion({ agent: '', cvpId: srv.id, key: 'RM1', hostname: 'rm-1', masked: C.maskConfig('hostname rm\nfoo zzword NEWVAL'), at: t0 + 1000 });
  settings.saveCfgSettings({ extraWords: ['zzword'] });
  const app = express(); app.use(express.json()); app.use((req, _r, n) => { req.user = { username: 'adm', role: 'admin', scope: null }; n(); }); app.use('/api', api);
  const s = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
  const base = `http://127.0.0.1:${s.address().port}/api`;
  try {
    for (const p of [`/tools/cvp/cfgbak/version?id=${v2.id}`, `/tools/cvp/cfgbak/version/download?id=${v2.id}`, `/tools/cvp/cfgbak/device?cvpId=${encodeURIComponent(srv.id)}&key=RM1&mode=prev`, '/tools/cvp/cfgbak/feed?days=1']) {
      const txt = await (await fetch(base + p)).text();
      assert.ok(!txt.includes('OLDVAL') && !txt.includes('NEWVAL'), `${p} 에 값이 보인다`);
    }
  } finally { s.close(); }
});
