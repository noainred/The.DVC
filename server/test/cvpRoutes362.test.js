import './_isolateConfig.js';
/**
 * test/cvpRoutes362.test.js — v3.62 ⑪ 흐름 · ⑭ 경로 라우트 회귀(점검 반영 — 보안 F11 '라우트 단위 시험 없음').
 *  ① 게이트: 범위 계정 403 · 비관리자 설정 403 · 넓히는 저장(켜기)은 소유자 등급 + OTP · 좁히는 저장은 관리자 · 송신원 더하기의 노드 검사
 *  ② 비관리자 판본 가림: 흐름 순위(키 · 주소) · 수신 점검(받을 주소 · 버린 송신원 · 더한 송신원) · 경로 표 상태(MAC 모양 장비 키)
 *  ③ 입력: 노드 표식('a:' = 중앙 직접 — 빈 값이 '전부' 가 되지 않음) · 설정 문구 수집기 주소 엄격 · 경로 질의 빈 값 400
 *  ④ 중앙 /cvp-l3: 위임 밖 · 장비 목록에 없는 장비 거절 · need
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvproutes362-'));
process.env.CONFIG_DIR = tmp;
process.env.AUTH_ENABLED = 'true';

const H = 3600_000;
const NOW = Math.floor(Date.now() / H) * H;   // 실제 시각을 정시로(docs/rules/common.md)
// 흐름 구간은 라우트가 **실제 지금** 으로 범위를 잡으므로 지금에서 30분 전 5분 경계(6시간 범위 안 — 시각과 무관하게)
const TS = Math.floor((Date.now() - 30 * 60_000) / 300_000) * 300_000;
let srv; let base; let who; let cvpId; let edgeCvp;
const ADMIN = { username: 'noainred', role: 'admin', scope: null };
const VIEWER = { username: 'v1', role: 'viewer', scope: null };
const OPER = { username: 'op1', role: 'operator', scope: null };   // 도구 권한이 있는 비관리자
const OPADMIN = { username: 'adm2', role: 'admin', scope: null };
const SCOPED = { username: 's1', role: 'admin', scope: { vcenters: ['vc-x'] } };

before(async () => {
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const reg = await import('../src/cvp/registry.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = who; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
  cvpId = reg.saveServer({ name: 'CVP-R', host: 'https://10.99.0.51', authMode: 'token', token: 't', agent: '' }).id;
  edgeCvp = reg.saveServer({ name: 'CVP-E', host: 'https://10.99.0.52', authMode: 'token', token: 't', agent: 'edge-a' }).id;
  // 흐름 구간 하나(중앙 직접) — 대화 키에 주소
  const fs2 = await import('../src/cvp/flow/store.js');
  await fs2.writeBucket({ agent: '', res: 300, ts: TS, node: { bytes: 5000, pkts: 5, samples: 5, tops: { conv: [['10.1.1.1>10.2.2.2|6|443', 5000, 5]], src: [['10.1.1.1', 5000, 5]] } }, at: NOW });
  await fs2.writeBucket({ agent: 'edge-a', res: 300, ts: TS, node: { bytes: 7000, pkts: 7, samples: 7, tops: { conv: [['10.3.3.3>10.4.4.4|6|22', 7000, 7]] } }, at: NOW });
  // 경로 표 상태 — 이름 없는 장비(key = 시스템 MAC)
  const l3 = await import('../src/cvp/l3/store.js');
  await l3.saveL3('', cvpId, [{ key: '001c73aabbcc', ts: NOW, ips: [{ intf: 'Vlan10', ip: '10.1.0.1', len: 24 }], routes: null }]);
});
after(() => { try { srv?.close(); } catch { /* */ } try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const req = async (method, p, body) => {
  const r = await fetch(`${base}${p}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  let j = null; try { j = await r.json(); } catch { /* */ }
  return { s: r.status, j };
};

test('① 게이트 — 범위 계정은 흐름 · 경로 403 · 비관리자는 설정 403', async () => {
  who = SCOPED;
  for (const p of ['/tools/cvp/flow', '/tools/cvp/flow/status', '/tools/cvp/path?a=10.1.1.1&b=10.2.2.2', '/tools/cvp/path/l3']) assert.equal((await req('GET', p)).s, 403, p);
  who = VIEWER;
  assert.equal((await req('GET', '/tools/cvp/flow/settings')).s, 403);
  assert.equal((await req('PUT', '/tools/cvp/flow/settings', { fineHours: 24 })).s, 403);
  assert.equal((await req('POST', '/tools/cvp/flow/sources', { sources: ['10.9.0.0/16'] })).s, 403);
});

test('① 넓히는 저장(켜기)은 소유자 등급 + OTP · 좁히는 저장은 관리자 · 송신원 노드 검사', async () => {
  who = OPADMIN;   // 관리자지만 소유자 아님
  const w = await req('PUT', '/tools/cvp/flow/settings', { enabled: true });
  assert.equal(w.s, 403, '켜기는 소유자 등급');
  const n = await req('PUT', '/tools/cvp/flow/settings', { fineHours: 24 });
  assert.equal(n.s, 200, '보관 바꾸기는 관리자 쓰기');
  assert.equal(n.j.settings.fineHours, 24);
  assert.equal((await req('GET', '/tools/cvp/flow/settings')).j.otpRequired, true, '인증이 켜진 포탈 — 화면이 OTP 칸을 연다');
  who = ADMIN;     // 소유자지만 OTP 미등록 → OTP 게이트까지 간다
  const o = await req('PUT', '/tools/cvp/flow/settings', { enabled: true });
  assert.equal(o.s, 403);
  assert.ok(o.j.needEnroll || o.j.needOtp, 'OTP 게이트가 막는다');
  // 송신원 노드 — 등록부에 없는 엣지 이름은 OTP 앞에서도 거르지 않는다(OTP 게이트가 먼저) — 게이트 순서만 고정
  const s = await req('POST', '/tools/cvp/flow/sources', { sources: ['10.9.0.0/16'], node: 'nope' });
  assert.equal(s.s, 403, '소유자 + OTP 게이트가 먼저');
});

test('② 비관리자 판본 — 흐름 순위 키 · 주소를 가리고 · 관리자는 원문', async () => {
  who = OPER;
  const v = await req('GET', '/tools/cvp/flow?range=6h&dim=conv&node=a:');
  assert.equal(v.s, 200);
  assert.equal(v.j.addressHidden, true);
  assert.equal(v.j.node, '', "'a:' = 중앙 직접(빈 값이 '전부' 가 되지 않는다 — 정직 H1)");
  assert.equal(v.j.total.bytes, 5000, '중앙 직접 몫만');
  assert.equal(v.j.rows[0].k, null);
  assert.ok(!JSON.stringify(v.j.rows).includes('10.1.1.1'), '이름 없는 주소는 가린다');
  who = ADMIN;
  const a = await req('GET', '/tools/cvp/flow?range=6h&dim=conv');
  assert.equal(a.j.total.bytes, 12000, '전부');
  assert.ok(JSON.stringify(a.j.rows).includes('10.1.1.1'));
  const none = await req('GET', '/tools/cvp/flow?range=6h&dim=conv&node=a:nobody');
  assert.equal(none.j.total.bytes, null, '기록 없음은 0 이 아니라 null(정직 H3)');
});

test('② 수신 점검 · 경로 표 상태 — 비관리자 판본 가림', async () => {
  who = OPER;
  const st = await req('GET', '/tools/cvp/flow/status');
  assert.equal(st.s, 200);
  assert.equal(st.j.settings.bind, '(주소 가림)');
  for (const e of st.j.settings.extraSources) assert.equal(e.src, '(주소 가림)');
  const l3 = await req('GET', '/tools/cvp/path/l3');
  assert.equal(l3.s, 200);
  assert.equal(l3.j.rows[0].hostname, '(이름 없는 장비)', 'MAC 모양 장비 키는 비관리자에게 싣지 않는다(보안 F8)');
  who = ADMIN;
  assert.equal((await req('GET', '/tools/cvp/path/l3')).j.rows[0].hostname, '001c73aabbcc');
});

test('③ 입력 — 설정 문구 수집기 주소 엄격 · 경로 질의 빈 값', async () => {
  who = ADMIN;
  const bad = await req('GET', `/tools/cvp/flow/snippet?cvpId=${encodeURIComponent(cvpId)}&key=x&addr=${encodeURIComponent('10.1.1.1\n  x')}`);
  assert.equal(bad.s, 400);
  assert.equal((await req('GET', '/tools/cvp/path?a=&b=10.1.1.1')).s, 400);
});

test('④ 중앙 /cvp-l3 정제 — 위임 밖 · 장비 목록에 없는 장비 거절 · 모르는 장비의 beat 는 need', async () => {
  const CE = await import('../src/central/cvpL3Edge.js');
  const owned = new Set([edgeCvp]);
  const keys = new Set(['leafA']);
  const H24 = 'a'.repeat(24);
  const r = await CE.importEdgeL3('edge-a', { devices: [
    { cvpId: 'other', key: 'leafA', ts: NOW, hashes: { ips: H24, routes: null, arp: null }, ips: [] },
    { cvpId: edgeCvp, key: 'ghost', ts: NOW, hashes: { ips: H24, routes: null, arp: null }, ips: [] },
    { cvpId: edgeCvp, key: 'leafA', beat: true, hashes: { ips: H24, routes: null, arp: null } },
  ] }, owned, { now: NOW, deviceKeysOf: async () => keys });
  assert.equal(r.dropped.notOwned, 1);
  assert.equal(r.dropped.unknownDevice, 1);
  assert.deepEqual(r.need, [{ cvpId: edgeCvp, key: 'leafA' }], '중앙에 없는 장비의 beat 는 need(통째로 다시)');
  assert.equal(r.acks.length, 0);
});
