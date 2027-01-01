import './_isolateConfig.js';
/**
 * pwrotateHunt3123e2.test.js — v3.141 수정분 반증(2026-12-23)에서 다시 나온 결함: 비밀번호를 받을 엣지의 판정 · AD 목록.
 *   D-3 비밀번호를 받을 엣지를 '마지막으로 인벤토리를 올린 이름' 이 정했다 — 공유 토큰으로 이름만 바꾼 엣지가 다른 법인의 비밀번호를 받았다.
 *   D-8 AD 연결이 바뀌었는데 옛 도메인의 목록이 쓰였다 · D-9 옛 엣지가 읽은 목록을 '끝까지 읽음' 으로 믿었다 · D-11 담당을 모르는 법인의 AD 를 중앙이 직접 읽었다.
 * 실제 중앙 라우터 · 실제 개별 토큰 · 실제 등록부로 돌린다(서버 · AD 에는 접속하지 않는다).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123e2-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';
delete process.env.SSRF_ALLOW_LOOPBACK;
const SHARED = 'shared-token-pwhunt-3123e2-abcdefghijklmnop';
process.env.CENTRAL_TOKEN = SHARED;
process.env.CENTRAL_INVENTORY_OWNER_HANDOVER_HOURS = '5';   // 자동 인계를 켠 설치 — 시한 안에서는 끈 설치와 같다(이름이 바뀐 표지의 7시간보다 짧게 — 둘이 겹치는 자리까지 본다)
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const site = (id, i, o = {}) => ({ id, name: id, host: `https://10.8.40.${i}`, collectMode: 'site', ...o });
const VCS = ['own', 'shared', 'legacy', 'expire', 'back', 'admin', 'release', 'held', 'hand', 'case', 'chain', 'blank', 'quiet', 'held2', 'hand2', 'outage'].map((id, i) => site(id, i + 1))
  .concat([site('corp', 40, { managedBy: 'corp', corpAgent: 'edge-a' })])
  // AD 목록 시험의 법인 — 중앙이 직접 수집 셋 · 담당 모름 · 어긋남(등록부 edge-1 ↔ 인증된 edge-a) · 확인 못 함(공유 토큰) · 엣지
  .concat(['ad-l1', 'ad-l2', 'ad-l3'].map((id, i) => site(id, i + 50, { collectMode: 'direct' })), [site('ad-none', 60), site('ad-conf', 61, { remoteAgent: 'edge-1' }), site('ad-unver', 62), site('ad-edge', 63)]);
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: VCS }));

const INV = await import('../src/central/inventory.js');
const DIS = await import('../src/vmclone/dispatch.js');
const { issueAgentToken } = await import('../src/central/agentTokens.js');
const { loadVcenterConfig } = await import('../src/config.js');
const express = (await import('express')).default;
const { centralRouter } = await import('../src/routes/central.js');
const A = await import('../src/pwrotate/ad.js');
const T = await import('../src/pwrotate/targets.js');
const E = await import('../src/pwrotate/edgeOps.js');
const C = await import('../src/pwrotate/classify.js');
const { runPwRotateJob } = await import('../src/agent/pwrotateWorker.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const { store } = await import('../src/store.js');
const adb = await pwDb();
const app = express(); app.use(express.json({ limit: '4mb' })); app.use('/api/central', centralRouter);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}/api/central`;
const TOK = Object.fromEntries(['edge-a', 'edge-b', 'edge-c'].map((n) => [n, issueAgentToken(n).token]));
after(() => { E._resetForTest(); srv.close(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const HOUR = 3_600_000;
/** 포탈이 엣지들의 push 를 계속 듣고 있었다(h 시간 전부터 m 분 전까지 10분마다) — 침묵은 듣고 있던 동안만 센다. 따로 말하지 않은 시험은 이틀 동안 듣고 있던 포탈이다. */
const heard = (h, m = 0) => { const end = Date.now() - m * 60_000; for (let t = Date.now() - h * HOUR; t < end; t += 600_000) INV.noteInventoryHeard(t); INV.noteInventoryHeard(end); };
heard(48);
const slice = (id, o = {}) => ({ vcenterId: id, source: 'live', vcenter: { id, name: id, status: 'connected' }, hosts: [{ id: `${id}:host-1`, vcenterId: id, name: 'esx1' }], vms: [], datastores: [], networks: [], alarms: [], ...o });
/** 엣지가 자료를 올린다. by = 개별 토큰의 이름 · as = 공유 토큰으로 주장한 이름. */
const push = async (id, { by = '', as = '', ...o }) => {
  const r = await fetch(`${base}/inventory`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': by ? TOK[by] : SHARED }, body: JSON.stringify({ agent: by || as, ...slice(id, o) }) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const rowOf = (id) => INV.listInventory().find((r) => r.vcenterId === id);
/** 비밀번호를 받을 곳(trusted) · VM 백업 등 다른 기능의 판정(예전 그대로). */
const secretTo = (id) => { const t = DIS.execTargets(loadVcenterConfig().vcenters, INV.listInventory(), { mock: false, trusted: true }).get(id); return t.where === 'edge' ? `edge:${t.agent}` : t.where; };
const backupTo = (id) => { const t = DIS.execTargets(loadVcenterConfig().vcenters, INV.listInventory(), { mock: false }).get(id); return t.where === 'edge' ? `edge:${t.agent}` : t.where; };

/* ── D-3 비밀번호를 받을 엣지 ─────────────────────────────────────────────── */

test('D-3 ① 공유 토큰이 이름을 바꿔 올려도 비밀번호를 받을 엣지는 개별 토큰으로 인증된 담당 그대로다 — 이름만 바꾼 엣지는 자기 토큰으로도 자리를 얻지 못하고, 진짜 담당은 막히지 않는다', async () => {
  assert.equal((await push('own', { by: 'edge-a' })).status, 200);
  assert.equal(secretTo('own'), 'edge:edge-a');
  assert.equal((await push('own', { as: 'edge-b' })).status, 200, '공유 토큰의 자료는 예전처럼 받는다');
  assert.equal(rowOf('own').agent, 'edge-b', '전제: 마지막으로 올린 이름은 바뀐다(다른 기능이 보는 값 — 그대로)');
  assert.equal(rowOf('own').verifiedAgent, 'edge-a', '인증된 담당은 공유 토큰이 바꾸지 못한다');
  assert.equal(secretTo('own'), 'edge:edge-a', '비밀번호는 인증된 담당에게만');
  assert.equal(backupTo('own'), 'edge:edge-b', '다른 기능(VM 백업 위임)의 판정은 바꾸지 않았다');
  const b = await push('own', { by: 'edge-b' });
  assert.equal(b.status, 403, '두 번째 길 — 이름을 바꿔 놓은 뒤 자기 개별 토큰으로 올려 담당이 되던 것');
  assert.equal(b.body.owner, 'edge-a', '거부 응답은 진짜 담당을 가리킨다');
  assert.match(b.body.reason, /'edge-a' 소유/);
  assert.equal(secretTo('own'), 'edge:edge-a');
  assert.equal((await push('own', { by: 'edge-a' })).status, 200, '진짜 담당의 push 는 막히지 않는다(예전에는 403 — 관리자가 풀 때까지)');
  assert.equal(rowOf('own').agent, 'edge-a', '스스로 낫는다');
  assert.equal(backupTo('own'), 'edge:edge-a');
});

test('D-3 ② 공유 토큰만 쓰는 법인 — 자료는 예전과 똑같이 받고, 비밀번호는 아무에게도 보내지 않는다(확인 못 함)', async () => {
  assert.equal(secretTo('shared'), 'none', '올린 엣지가 없으면 예전처럼 모름');
  assert.equal((await push('shared', { as: 'edge-a' })).status, 200);
  assert.equal(rowOf('shared').verifiedAgent, '');
  assert.equal(secretTo('shared'), 'unverified');
  assert.equal(backupTo('shared'), 'edge:edge-a');
  assert.equal((await push('shared', { as: 'edge-c' })).status, 200);
  assert.equal(rowOf('shared').agent, 'edge-c');
  assert.equal(backupTo('shared'), 'edge:edge-c');
  assert.equal(secretTo('shared'), 'unverified');
  const t = DIS.execTargets(loadVcenterConfig().vcenters, INV.listInventory(), { trusted: true }).get('shared');
  assert.equal(t.agent, 'edge-c'); assert.match(t.reason, /개별 토큰/);
});

test('D-3 ③ 인증된 담당이 아직 없는 항목의 두 번째 길 — 공유 토큰으로 이름을 바꿔 놓고 자기 개별 토큰으로 올려도 담당으로 확인되지 않는다(자료는 받는다) · 앞 이름의 엣지가 자기 토큰으로 올리면 그 엣지가 담당', async () => {
  await push('back', { as: 'edge-a' });
  await push('back', { as: 'edge-b' });
  assert.equal((await push('back', { by: 'edge-b' })).status, 200, '자료는 예전처럼 받는다');
  assert.equal(rowOf('back').verifiedAgent, '', '이름이 방금 공유 토큰으로 바뀐 것이다 — 확인하지 않는다');
  assert.equal(secretTo('back'), 'unverified');
  assert.equal((await push('back', { by: 'edge-c' })).status, 403, '아무 상관 없는 엣지는 예전처럼 거절');
  assert.equal((await push('back', { by: 'edge-a' })).status, 200, '앞 이름의 엣지는 막히지 않는다(예전에는 403)');
  assert.equal(secretTo('back'), 'edge:edge-a');
  assert.equal((await push('back', { by: 'edge-b' })).status, 403, '그 뒤로는 자리를 얻지 못한다');
  // 이름을 비워 올리는 길도 같다
  await push('blank', { as: 'edge-a' }); await push('blank', { as: '' });
  assert.equal((await push('blank', { by: 'edge-b' })).status, 200);
  assert.equal(secretTo('blank'), 'unverified', '빈 이름으로 지운 뒤 올려도 확인하지 않는다');
});

test('D-3 ④ 앞 이름이 7시간 넘게 조용하면 새 이름을 확인한다(공유 토큰으로 엣지를 교체한 뒤 개별 토큰을 받은 설치가 막혀 있지 않게) — 그 전에는 아니고, 앞 이름이 다시 올라오면 처음부터', async () => {
  await push('expire', { as: 'edge-a' });
  await push('expire', { as: 'edge-b' });
  const e = INV.getInventory('expire');
  e.renamed.at = Date.now() - 7 * HOUR + 60_000;
  await push('expire', { by: 'edge-b' });
  assert.equal(secretTo('expire'), 'unverified', '6시간 59분 — 아직(살아 있는 엣지도 vCenter 를 못 읽으면 빈 조각을 6시간까지 보류한다)');
  INV.getInventory('expire').renamed.at = Date.now() - 7 * HOUR - 60_000;
  await push('expire', { by: 'edge-b' });
  assert.equal(secretTo('expire'), 'edge:edge-b', '7시간 넘게 앞 이름이 조용했다');
  assert.equal(INV.getInventory('expire').renamed, undefined, '표지는 남지 않는다');
  // 앞 이름이 살아 있으면(다시 올라오면) 표지는 지워지고, 다음 이름 바꿈은 그때부터 센다
  await push('case', { as: 'edge-a' }); await push('case', { as: 'edge-b' });
  INV.getInventory('case').renamed.at = Date.now() - 5 * HOUR;
  await push('case', { as: 'Edge-A' });
  assert.equal(INV.getInventory('case').renamed, undefined, '앞 이름(대소문자 무시)이 돌아왔다');
  await push('case', { as: 'edge-b' }); await push('case', { by: 'edge-b' });
  assert.equal(secretTo('case'), 'unverified', '방금까지 앞 이름이 올리고 있었다');
  // 시계가 뒤로 가도 그 차만큼 굳지 않는다 — 앞선 시각은 지금으로 읽는다
  INV.getInventory('case').renamed.at = Date.now() + 1000 * HOUR;
  await push('case', { by: 'edge-b' });
  assert.ok(INV.getInventory('case').renamed.at <= Date.now());
  // 이름을 두 번 이어 바꿔도 처음 이름을 잃지 않는다 — 그 엣지는 막히지 않고, 끝 이름은 확인되지 않는다
  await push('chain', { as: 'edge-a' }); await push('chain', { as: 'x' }); await push('chain', { as: 'edge-b' });
  await push('chain', { by: 'edge-b' });
  assert.equal(secretTo('chain'), 'unverified'); assert.equal(INV.getInventory('chain').renamed.from, 'edge-a');
  // 앞 이름이 시한을 넘긴 뒤의 새 이름 바꿈은 **지금 이름**에서 센다(옛 표지의 지난 시한으로 통과시키지 않는다)
  INV.getInventory('chain').renamed.at = Date.now() - 8 * HOUR;
  await push('chain', { as: 'edge-c' });
  assert.equal(INV.getInventory('chain').renamed.from, 'edge-b');
  await push('chain', { by: 'edge-c' });
  assert.equal(secretTo('chain'), 'unverified');
  await push('chain', { by: 'edge-b' });
  assert.equal(secretTo('chain'), 'edge:edge-b');
  // 시한은 이름을 바꾼 때가 아니라 앞 이름의 마지막 push 부터다 — 옛 엣지를 끈 지 오래된 교체는 새 엣지가 자기 토큰으로 처음 올릴 때 확인된다
  await push('quiet', { as: 'edge-a' }); { const q = INV.getInventory('quiet'); q.at = q.pushAt = Date.now() - 8 * HOUR; }
  await push('quiet', { as: 'edge-b' }); await push('quiet', { by: 'edge-b' });
  assert.equal(secretTo('quiet'), 'edge:edge-b');
  // 인증된 담당이 있으면 이름이 바뀐 표지가 남아 있어도(손으로 고친 저장본 등) 그 이름을 받지 않는다
  assert.equal(INV.mayPushInventory({ agent: 'edge-b', verifiedAgent: 'edge-a', renamed: { from: 'edge-b', at: Date.now() } }, 'edge-b'), false);
});

test('D-3 ⑤ 업그레이드 직후(저장본에 인증 기록이 없음) — 확인 못 함으로 시작해, 담당이 자기 토큰으로 한 번 올리면 풀린다', async () => {
  INV.setInventory('legacy', slice('legacy'), 'edge-a', null);
  assert.ok(!('verifiedAgent' in INV.getInventory('legacy')), '전제: 이전 판이 저장한 모양(칸이 없다)');
  assert.equal(secretTo('legacy'), 'unverified');
  assert.equal((await push('legacy', { by: 'edge-b' })).status, 403, '다른 엣지는 예전처럼 막힌다');
  assert.equal((await push('legacy', { by: 'edge-a' })).status, 200);
  assert.equal(secretTo('legacy'), 'edge:edge-a');
});

test('D-3 ⑥ 관리자가 소유를 지정하면 그 엣지가 담당, 해제하면 확인된 담당이 없어지고 다음 개별 토큰 push 가 담당 — 감사 줄의 앞 주인은 인증된 담당', async () => {
  await push('admin', { by: 'edge-a' }); await push('admin', { as: 'edge-b' });
  const r = INV.setInventoryOwner('admin', 'edge-c');
  assert.deepEqual([r.ok, r.from, r.to], [true, 'edge-a', 'edge-c']);
  assert.equal(secretTo('admin'), 'edge:edge-c');
  assert.equal((await push('admin', { by: 'edge-a' })).status, 403);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'central-inventory.json'), 'utf8')).inventory.admin.verifiedAgent, 'edge-c', '지정은 곧바로 저장된다');
  await push('release', { by: 'edge-a' });
  INV.setInventoryOwner('release', '');
  assert.equal(rowOf('release').verifiedAgent, ''); assert.equal(secretTo('release'), 'none');
  assert.equal((await push('release', { by: 'edge-b' })).status, 200);
  assert.equal(secretTo('release'), 'edge:edge-b');
  // 지정 · 해제는 이름이 바뀐 표지도 지운다
  await push('blank', { as: 'edge-a' }); await push('blank', { as: 'edge-c' });
  INV.setInventoryOwner('blank', '');
  assert.equal((await push('blank', { by: 'edge-b' })).status, 200);
  assert.equal(secretTo('blank'), 'edge:edge-b', '관리자가 풀었다 — 다음 개별 토큰 push 가 담당');
});

test('D-3 ⑦ 목록 보존 갈래(엣지가 vCenter 를 못 읽어 빈 조각)도 같은 규칙 — 공유 토큰은 담당을 못 바꾸고, 개별 토큰은 정한다', async () => {
  const down = { vcenter: { id: 'held', name: 'held', status: 'unreachable' }, hosts: [], vms: [] };
  await push('held', { as: 'edge-a' });
  const h = await push('held', { by: 'edge-a', ...down });
  assert.equal(h.body.held, true, '전제: 목록 보존 갈래');
  assert.equal(secretTo('held'), 'edge:edge-a');
  assert.equal((await push('held', { as: 'edge-b', ...down })).body.held, true);
  assert.equal(rowOf('held').agent, 'edge-b'); assert.equal(rowOf('held').verifiedAgent, 'edge-a');
  assert.equal(secretTo('held'), 'edge:edge-a');
  assert.equal((await push('held', { by: 'edge-b', ...down })).status, 403);
  // 이름이 바뀐 표지도 이 갈래에서 두고 지운다
  await push('held2', { as: 'edge-a' }); assert.equal((await push('held2', { as: 'edge-b', ...down })).body.held, true);
  assert.equal(INV.getInventory('held2').renamed.from, 'edge-a');
  await push('held2', { as: 'edge-a', ...down }); assert.ok(!('renamed' in INV.getInventory('held2')), '앞 이름이 돌아왔다');
});

test('D-3 ⑧ 법인 관리 항목은 등록부의 담당 엣지다 — 누가 어떤 이름으로 올렸든 비밀번호는 그 엣지에만', async () => {
  assert.equal(secretTo('corp'), 'edge:edge-a', '아직 아무도 올리지 않았어도 등록부가 정한다');
  assert.equal(backupTo('corp'), 'none', '다른 기능은 예전 그대로');
  await push('corp', { as: 'edge-c' }); await push('corp', { as: 'edge-b' });
  assert.deepEqual([rowOf('corp').agent, INV.getInventory('corp').renamed.from], ['edge-b', 'edge-c'], '전제: 공유 토큰은 법인 관리 항목에도 이름을 바꿔 넣는다');
  assert.equal(secretTo('corp'), 'edge:edge-a');
  assert.equal((await push('corp', { by: 'edge-b' })).status, 403);
  assert.equal((await push('corp', { by: 'edge-a' })).status, 200);
  assert.equal(rowOf('corp').verifiedAgent, 'edge-a', '담당이 자기 토큰으로 올리면 이름 바뀐 표지와 상관없이 확인된다(중앙 관리로 되돌려도 이어진다)');
});

test('D-3 ⑨ 자동 인계의 시한은 담당 엣지의 침묵을 잰다 — 다른 이름의 공유 토큰 push 가 가리지 않고, 넘겨받은 엣지가 새 담당', async () => {
  await push('hand', { by: 'edge-a' });
  await push('hand', { as: 'edge-c' });
  const e = INV.getInventory('hand');
  assert.ok(e.ownerPushAt > 0, '담당의 마지막 push 시각');
  e.ownerPushAt = Date.now() - 4.9 * HOUR;
  await push('hand', { as: 'edge-c' });
  const no = await push('hand', { by: 'edge-b' });
  assert.equal(no.status, 403); assert.equal(no.body.owner, 'edge-a');
  assert.ok(no.body.ownerSilentMs >= 4.9 * HOUR, `담당의 침묵: ${no.body.ownerSilentMs}`);
  INV.getInventory('hand').ownerPushAt = Date.now() - 5.1 * HOUR;
  const ok = await push('hand', { by: 'edge-b' });
  assert.equal(ok.status, 200); assert.equal(ok.body.ownerHandover.from, 'edge-a');
  assert.equal(secretTo('hand'), 'edge:edge-b');
  assert.equal((await push('hand', { by: 'edge-a' })).status, 403, '넘어간 뒤에는 옛 담당이 거절된다');
  // 담당 이름의 push 는 공유 토큰이어도 침묵을 푼다(예전과 같다 — 토큰 종류로 살아 있음을 가리지 않는다)
  INV.getInventory('hand').ownerPushAt = Date.now() - 5.1 * HOUR;
  await push('hand', { as: 'edge-b' });
  assert.equal((await push('hand', { by: 'edge-c' })).status, 403);
  // 관리자가 막 지정한 엣지의 자리를 옛 시각으로 넘겨받지 못한다
  INV.getInventory('hand').ownerPushAt = Date.now() - 5.1 * HOUR;
  INV.setInventoryOwner('hand', 'edge-a');
  assert.equal((await push('hand', { by: 'edge-c' })).status, 403);
  // 인증된 담당이 없는 항목 — 인계 시한이 넘긴 자리를 이름이 바뀐 표지(7시간)가 다시 막지 않는다
  await push('hand2', { as: 'edge-a' }); await push('hand2', { as: 'edge-c' });
  { const h = INV.getInventory('hand2'); h.at = h.pushAt = h.renamed.at = Date.now() - 5.5 * HOUR; }
  assert.equal((await push('hand2', { by: 'edge-b' })).body.ownerHandover.from, 'edge-c');
  assert.equal(secretTo('hand2'), 'edge:edge-b');
});

test('D-3 ⑬ 듣지 못하던 시간은 담당의 침묵이 아니다 — 포탈이 막 켜졌거나 통신이 끊겼다 이어졌으면 한 시간을 계속 들은 뒤에만 바뀐 이름을 확인하고 자리를 넘긴다', async () => {
  const old = (h) => { const e = INV.getInventory('outage'); for (const k of ['at', 'pushAt', 'ownerPushAt']) if (e[k]) e[k] = Date.now() - h * HOUR; };
  const cut = (h) => INV.noteInventoryHeard(Date.now() - h * HOUR);   // 그 뒤로 어느 엣지도 닿지 못했다(꺼져 있었거나 · 통신이 끊겼거나 · 시계가 그만큼 뛰었거나 — 포탈에게는 같다)
  const b = async () => { const r = await push('outage', { by: 'edge-b' }); return [r.status, secretTo('outage')]; };
  try {
    await push('outage', { as: 'edge-a' }); old(9); cut(9);
    await push('outage', { as: 'edge-b' });
    assert.deepEqual(await b(), [200, 'unverified'], '올려도 받을 곳이 없던 시간이다 — 이름만 바꿔 놓은 엣지를 확인하지 않는다');
    assert.equal((await push('outage', { by: 'edge-a' })).status, 200, '살아 있던 담당이 다음 주기에 올린다'); assert.equal(secretTo('outage'), 'edge:edge-a');
    // 자동 인계(5시간)도 같다
    old(9); cut(9); const no = await push('outage', { by: 'edge-b' }); assert.equal(no.status, 403); assert.match(no.body.reason, /1시간/);
    old(9); heard(0.98); assert.deepEqual(await b(), [403, 'edge:edge-a'], '아직 59분');
    old(9); heard(48, 31); assert.deepEqual(await b(), [403, 'edge:edge-a'], '30분 넘게 아무도 닿지 않았으면 다시 처음부터 듣는다');
    old(9); INV.noteInventoryHeard(Date.now() + 240 * HOUR); heard(1.01); assert.deepEqual(await b(), [200, 'edge:edge-b'], '한 시간을 들어도 조용했다 · 시계가 뒤로 가도 그 차만큼 굳지 않는다');
    old(9); heard(48, 29); assert.equal((await push('outage', { by: 'edge-a' })).status, 200, '잠깐(30분 안)의 공백은 듣기를 끊지 않는다');
  } finally { heard(48); }
  // 지금 듣고 있지 않으면 침묵을 말하지 않는다(push 없이 판정하는 자리 — 저장본을 다시 읽어 합칠 때)
  const at = Date.now() - 9 * HOUR;
  heard(48, 31); assert.equal(INV.edgeSilentFor(at, 7 * HOUR), false);
  heard(48, 0); assert.deepEqual([INV.edgeSilentFor(at, 7 * HOUR), INV.edgeSilentFor(at, 10 * HOUR)], [true, false]);
  INV.noteInventoryHeard(Date.now() - 2_000); assert.equal(INV.edgeSilentFor(at, 7 * HOUR), true, '시각 동기화로 시계가 조금 뒤로 간 것은 듣기를 끊지 않는다(자주 맞추는 서버가 한 시간을 영영 못 채우지 않게)');
  // 들음을 적는 것은 수신 라우트다 — 거절한 push 도 닿은 것이다
  for (const [id, who, status] of [['shared', { as: 'edge-a' }, 200], ['own', { by: 'edge-b' }, 403], ['corp', { by: 'edge-b' }, 403]]) {
    heard(48, 29); const soon = () => INV.edgeSilentFor(at, 7 * HOUR, Date.now() + 5 * 60_000);
    assert.equal(soon(), false, '전제: 34분째 아무도 닿지 않았다'); assert.equal((await push(id, who)).status, status); assert.equal(soon(), true, `${id} — 방금 닿았다`);
  }
});

test('D-3 ⑩ 실행 위치 판정(순수) — trusted 가 없으면 예전 그대로, trusted 면 등록부가 정한 담당 · 인증된 담당만', () => {
  const at = (vc, row, o) => { const m = DIS.execTargets([{ id: 'v', ...vc }], row ? [{ vcenterId: 'v', ...row }] : [], o); const t = m.get('v'); return t.where === 'edge' ? `edge:${t.agent}` : t.where; };
  const S = { collectMode: 'site' };
  const cases = [
    // [등록부 항목, 인벤토리 행, trusted 없음, trusted]
    [{}, { agent: 'e2', verifiedAgent: 'e2' }, 'local', 'local'],
    [S, null, 'none', 'none'],
    [S, { agent: '' }, 'none', 'none'],
    [S, { agent: 'e1' }, 'edge:e1', 'unverified'],
    [S, { agent: 'e1', verifiedAgent: 'e1' }, 'edge:e1', 'edge:e1'],
    [S, { agent: 'e2', verifiedAgent: 'e1' }, 'edge:e2', 'edge:e1'],
    [S, { agent: '', verifiedAgent: 'e1' }, 'none', 'edge:e1'],
    [S, { agent: 'e1', verifiedAgent: { x: 1 } }, 'edge:e1', 'unverified'],
    // 등록부에 사람이 적은 담당(remoteAgent — 저장 화면은 이 칸을 떨어뜨린다)은 관리자가 정한 값이다
    [{ ...S, remoteAgent: 'e1' }, null, 'edge:e1', 'edge:e1'],
    [{ ...S, remoteAgent: 'e1' }, { agent: 'E1' }, 'edge:e1', 'edge:e1'],
    [{ ...S, remoteAgent: 'e1' }, { agent: 'e2' }, 'conflict', 'conflict'],
    [{ ...S, remoteAgent: 'e1' }, { agent: 'e2', verifiedAgent: 'e1' }, 'conflict', 'edge:e1'],
    [{ ...S, remoteAgent: 'e1' }, { agent: 'e1', verifiedAgent: 'e2' }, 'edge:e1', 'conflict'],
    // 법인 관리 항목 — 수신이 이미 corpAgent 만 받는다
    [{ ...S, managedBy: 'corp', corpAgent: 'e1' }, null, 'none', 'edge:e1'],
    [{ ...S, managedBy: 'corp', corpAgent: 'e1' }, { agent: 'e2', verifiedAgent: 'e2' }, 'edge:e2', 'edge:e1'],
    [{ ...S, managedBy: 'corp', corpAgent: '' }, { agent: 'e2' }, 'edge:e2', 'unverified'],
    [{ collectMode: 'direct', managedBy: 'corp', corpAgent: 'e1' }, { agent: 'e2' }, 'local', 'local'],
  ];
  for (const [vc, row, plain, trusted] of cases) {
    const say = JSON.stringify([vc, row]);
    assert.equal(at(vc, row, { mock: false }), plain, `예전 판정: ${say}`);
    assert.equal(at(vc, row, { mock: false, trusted: true }), trusted, `비밀번호용 판정: ${say}`);
    assert.equal(at(vc, row, { mock: true, trusted: true }), 'local', `데모: ${say}`);
  }
  assert.equal(DIS.execTargetOf(undefined, '', { trusted: true }).where, 'none', '등록부에 없는 법인');
  for (const w of ['none', 'conflict', 'unverified']) {
    const t = w === 'none' ? DIS.execTargetOf(S, '', { trusted: true }) : w === 'conflict' ? DIS.execTargetOf({ ...S, remoteAgent: 'e1' }, 'e2', { trusted: true }) : DIS.execTargetOf(S, 'e2', { trusted: true });
    assert.equal(t.where, w); assert.ok(t.reason && !t.reason.includes('`'), '사유가 있고 백틱이 없다');
  }
});

/* ── 저장 파일을 못 읽는 동안(읽기 오류 창)과 다시 읽힌 뒤 — 자식 프로세스 ── */
function child(dir, body, { deny = [], env = {} } = {}) {
  const script = `
    import fs from 'node:fs';
    const real = fs.readFileSync; const DENY = ${JSON.stringify(deny)}; globalThis.__deny = true;
    fs.readFileSync = function (p, ...a) { if (globalThis.__deny && DENY.includes(String(p))) { const e = new Error('EACCES: permission denied'); e.code = 'EACCES'; throw e; } return real.call(this, p, ...a); };
    console.warn = () => {};
    const out = {};
    const INV = await import(${JSON.stringify(path.join(SRC, 'central/inventory.js'))});
    const { runExitFlush } = await import(${JSON.stringify(path.join(SRC, 'util/exitFlush.js'))});
    const row = (id) => INV.listInventory().find((r) => r.vcenterId === id);
    const slice = (id) => ({ vcenter: { id, name: id, status: 'connected' }, hosts: [{ id: id + ':h' }], vms: [] });
    ${body}
    console.log('@@' + JSON.stringify(out)); process.exit(0);`;
  const r = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, CONFIG_DIR: dir, ...env }, encoding: 'utf8', timeout: 50_000 });
  return JSON.parse(r.split('\n').find((l) => l.startsWith('@@')).slice(2));
}

test('D-3 ⑪ 인증된 담당은 다시 시작해도 남고, 저장본을 못 읽는 동안 잡힌 담당은 확인된 것으로 내보내지 않는다 · 다시 읽히면 저장본의 담당으로', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123e2-win-'));
  const F = path.join(dir, 'central-inventory.json');
  const wrote = child(dir, `
    INV.setInventory('vc-a', slice('vc-a'), 'edge-a', null, { verified: true });
    INV.setInventory('vc-a', slice('vc-a'), 'edge-b', null);
    INV.setInventory('vc-b', slice('vc-b'), 'edge-a', null, { verified: true });
    INV.setInventory('vc-c', slice('vc-c'), 'edge-a', null, { verified: true });
    for (const id of ['vc-e', 'vc-f']) for (const name of ['edge-a', 'edge-b']) INV.setInventory(id, slice(id), name, null);   // 이름이 방금 바뀐 표지가 있는 항목
    runExitFlush('test'); out.row = row('vc-a');`);
  assert.deepEqual([wrote.row.agent, wrote.row.verifiedAgent], ['edge-b', 'edge-a']);
  assert.deepEqual(child(dir, `out.row = row('vc-a');`).row.verifiedAgent, 'edge-a', '다시 시작해도 남는다');

  const win = child(dir, `
    out.blocked = INV.inventoryReadBlocked();
    INV.setInventory('vc-a', slice('vc-a'), 'edge-b', null, { verified: true });   // 창 동안은 소유가 비어 첫 push 가 잡는다(받는 동작은 그대로)
    INV.setInventory('vc-b', slice('vc-b'), 'edge-a', null);                       // 같은 담당이 공유 토큰으로 — 저장본의 인증 기록을 잃지 않는다
    INV.setInventory('vc-c', slice('vc-c'), 'edge-c', null);                       // 공유 토큰이 다른 이름으로
    INV.setInventory('vc-d', slice('vc-d'), 'edge-c', null, { verified: true });   // 저장본에 없는 항목
    INV.setInventory('vc-e', slice('vc-e'), 'edge-b', null, { verified: true });   // 표지를 모르는 창 동안 새 이름의 엣지가 자기 토큰으로
    INV.setInventory('vc-f', slice('vc-f'), 'edge-b', null); out.assigned = INV.setInventoryOwner('vc-f', 'edge-b').ok;   // 관리자가 지정했다
    INV.setInventory('vc-g', slice('vc-g'), 'edge-a', null, { verified: true }); INV.setInventory('vc-g', slice('vc-g'), '', null);
    out.again = INV.setInventory('vc-g', slice('vc-g'), 'edge-b', null);          // 이름이 비었어도 담당이 있는 항목이다 — 빈 소유를 잡은 것이 아니다
    out.during = ['vc-a', 'vc-b', 'vc-d'].map((id) => row(id).verifiedAgent);
    globalThis.__deny = false; const now = Date.now; Date.now = () => now() + 31_000; runExitFlush('test'); Date.now = now;
    out.after = ['vc-a', 'vc-b', 'vc-c', 'vc-d'].map((id) => row(id).verifiedAgent); out.marked = ['vc-e', 'vc-f', 'vc-g'].map((id) => row(id).verifiedAgent);
    out.audit = real(${JSON.stringify(path.join(dir, 'audit.ndjson'))}, 'utf8').split('\\n').filter((l) => l.includes('unread-window-merge')).map((l) => JSON.parse(l).detail);`, { deny: [F] });
  assert.equal(win.blocked, true, '전제: 읽기 오류 창');
  assert.deepEqual(win.during, ['', '', ''], '저장본과 대조하기 전에는 확인된 담당이 없다');
  assert.deepEqual(win.after, ['edge-a', 'edge-a', 'edge-a', 'edge-c'], '저장본의 담당으로 되돌리고, 저장본에 없는 것은 그대로');
  assert.deepEqual([win.assigned, win.marked], [true, ['', 'edge-b', 'edge-a']], '저장본의 이름 바뀐 표지는 창을 지나도 남는다(두 번째 길) · 관리자 지정은 그대로');
  assert.equal(win.again.claimedWhileUnread, undefined);
  assert.equal(win.audit.length, 1);
  assert.match(win.audit[0], /소유 7건\(파일과 같음 3 · 파일에 없어 그대로 2\) · 파일 쪽으로 되돌린 소유 2건/, '같음은 이름이 아니라 담당으로 센다');
  assert.match(win.audit[0], /vc-a: edge-b → edge-a/, '되돌린 것을 감사 줄이 말한다');
  assert.doesNotMatch(win.audit[0], /vc-b: /, '담당이 같은 것은 되돌린 것이 아니다');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});

/** 씨앗을 고정한 무작위(순서 공격용) — 실패하면 같은 순서로 다시 난다. */
const dice = (seed) => { let x = seed; const rnd = () => { x = (x * 48271) % 2147483647; return x / 2147483647; }; return { rnd, pick: (a) => a[Math.floor(rnd() * a.length)] }; };

test('D-3 ⑫ 무작위 순서 — 진짜 담당이 포탈이 듣는 동안 7시간 안에 계속 올리는 한(통신이 길게 끊겼다 이어지면 한 시간 안에), 다른 엣지는 자기 토큰과 공유 토큰(아무 이름)을 어떤 순서로 섞어 올려도 비밀번호를 받을 자리를 얻지 못하고, 진짜 담당은 막히지 않는다', () => {
  const { rnd, pick } = dice(20261223); const real = Date.now; let now = real();
  const body = (id) => (rnd() < 0.7 ? { vcenter: { id, status: 'connected' }, hosts: [{ id: `${id}:h` }], vms: [] } : { vcenter: { id, status: 'unreachable' }, hosts: [], vms: [] });
  // 수신 라우트와 같은 판정 순서(소유 확인 → 저장) — 라우트 자신은 위 시험들이 본다
  const own = (id, name) => { const cur = INV.getInventory(id); if (INV.inventoryOwnerOf(cur) && !INV.mayPushInventory(cur, name)) return false; INV.setInventory(id, body(id), name, null, { verified: true }); return true; };
  const to = (id) => { const t = DIS.execTargetOf({ id, collectMode: 'site' }, rowOf(id).agent, { trusted: true, verifiedAgent: rowOf(id).verifiedAgent }); return t.where === 'edge' ? t.agent.toLowerCase() : t.where; };
  let confirmed = 0; let cuts = 0; Date.now = () => now;
  const go = (t) => { while (now < t) { now = Math.min(now + 1_200_000, t); INV.noteInventoryHeard(now); } };   // 그동안 다른 법인의 엣지들이 올리고 있다
  try {
    for (let r = 0; r < 150; r += 1) {
      const id = `rnd-${r}`; const hasOwn = rnd() < 0.7; let due = now + 6.9 * HOUR; const trail = ['담당'];   // 담당이 개별 토큰을 가진 설치 · 공유 토큰만 쓰는 설치
      if (hasOwn && rnd() < 0.5) own(id, 'edge-a'); else INV.setInventory(id, body(id), 'edge-a', null);
      for (let i = 0; i < 40; i += 1) {
        if (rnd() < 0.06) { now += (1 + rnd() * 20) * HOUR; due = now + 0.95 * HOUR; cuts += 1; trail.push('단절'); }   // 아무도 닿지 못한다
        go(Math.min(now + rnd() * (rnd() < 0.4 ? 0.2 : 3) * HOUR, due));
        const act = now >= due ? '담당' : pick(['담당', '담당', '자기 토큰', '자기 토큰', '자기 토큰', 'edge-b', 'edge-b', 'x', '', 'EDGE-A']); trail.push(act || '(빈 이름)');
        if (act === '담당') {
          due = now + 6.9 * HOUR;
          if (hasOwn && rnd() < 0.6) { assert.equal(own(id, 'edge-a'), true, `담당이 막혔다: ${trail.join(' → ')}`); assert.equal(to(id), 'edge-a', trail.join(' → ')); confirmed += 1; } else INV.setInventory(id, body(id), 'edge-a', null);
        } else if (act === '자기 토큰') own(id, 'edge-b'); else INV.setInventory(id, body(id), act, null);
        assert.ok(['edge-a', 'none', 'unverified'].includes(to(id)), `${to(id)} 가 담당이 됐다: ${trail.join(' → ')}`);
      }
    }
  } finally { Date.now = real; heard(48); }
  assert.ok(cuts > 200, `전제: 통신이 끊긴 적이 충분하다(${cuts})`);
  assert.ok(confirmed > 300, `전제: 담당이 자기 토큰으로 확인된 적이 충분하다(${confirmed})`);
});

/* ── AD 목록(D-8 · D-9 · D-11) ────────────────────────────────────────────── */

const OLD = { url: 'ldaps://dc1.old.example', baseDn: 'DC=old,DC=example', bindDn: 'CN=ro,DC=old,DC=example', domain: 'old.example' };
const NEW = { url: 'ldaps://dc1.new.example', baseDn: 'DC=new,DC=example', bindDn: 'CN=ro,DC=new,DC=example', domain: 'new.example' };
const PEM = '-----BEGIN CERTIFICATE-----\nMIIBAAAA\n-----END CERTIFICATE-----\n';
const LIST = [{ name: 'olddc', dns: 'olddc.old.example', dc: true, laps: true }, { name: 'web01', dns: 'web01.old.example', dc: false, laps: true }];
const READ = { ok: true, complete: true, computers: LIST, unreadable: 0, referrals: 0, refsCounted: true };
const BLANK = { last_at: null, last_ok: null, last_reason: null, complete: null, count: null };
const cfgOf = (corp) => JSON.parse(adb.get('SELECT cfg FROM ad_links WHERE corp = ?', corp).cfg);
const saved = (corp) => { const r = adb.get('SELECT last_at, last_ok, last_reason, complete, count FROM ad_links WHERE corp = ?', corp); return r ? { ...r } : undefined; };
const listed = (corp) => adb.all('SELECT name FROM ad_computers WHERE corp = ? ORDER BY name', corp).map((x) => x.name);
const view = async (corp) => (await A.listLinks()).find((l) => l.corp === corp);
const link = (corp, cfg = OLD, password = 'Read#Only-1') => A.saveLink(corp, { ...cfg, password });
const read = (corp, r = READ) => A.syncCorp(corp, { _exec: 'local', _fetch: async () => r });
/** 읽기가 시작된 뒤 `act` 를 하고, 그다음에 회신이 온다. */
async function during(corp, act, r = READ) {
  let begun; let give; const started = new Promise((x) => { begun = x; });
  const p = A.syncCorp(corp, { _exec: 'local', _fetch: () => new Promise((x) => { give = () => x(r); begun(); }) });
  await started; await act(); give(); return p;
}
/** 시한 안의 답 — 거절해야 할 읽기가 엣지 묶음으로 들어가 버리면, 시험이 인출 시한(2분)까지 기다리지 않고 곧바로 실패한다. */
const within = (p) => Promise.race([p.then((value) => ({ value }), (error) => ({ error })), new Promise((r) => { setTimeout(() => r({ late: true }), 3_000).unref(); })]);
let snapN = 0;
/** 그 법인의 Windows VM(게스트가 답한 이름)이 대상 목록에서 어떻게 판정되는가 — 실제 `loadTargets('os')`. */
async function adOf(corp, names) {
  snapN += 1;
  store.snapshot = { ...store.snapshot, initial: false, vcenters: [{ id: corp, status: 'connected' }], hosts: [], generatedAt: new Date(Date.UTC(2026, 11, 23) + snapN * 1000).toISOString(),
    vms: names.map((n, i) => ({ id: `${corp}:vm-${i + 1}`, vcenterId: corp, name: n, guestOS: 'Microsoft Windows Server 2019 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, ipAddress: `10.9.0.${i + 1}`, dns: { servers: [], nics: [], stack: { servers: [], search: [], dhcp: false, hostName: n, domain: null } } })) };
  const { rows } = await T.loadTargets('os');
  return Object.fromEntries(rows.filter((r) => r.corp === corp).map((r) => [r.name, r.adDc ? `${r.ad} · dc` : r.ad]));
}

test('D-8 ① 읽는 동안 연결이 바뀌면 그 회신은 버린다 — 성공도 실패도 새 연결에 적지 않는다(연결 칸 다섯 모두 · 전부 바뀐 경우)', async () => {
  const pw = (cfg) => ({ ...cfg });
  const changes = { url: { url: 'ldaps://dc2.old.example' }, baseDn: { baseDn: 'OU=Servers,DC=old,DC=example' }, bindDn: { bindDn: 'CN=other,DC=old,DC=example' }, domain: { domain: 'renamed.example' }, caPem: { caPem: PEM }, all: NEW };
  for (const [what, c] of Object.entries(changes)) {
    for (const [kind, r] of [['성공', READ], ['실패', { ok: false, reason: '읽는 중 끊겼습니다' }], ['0대', { ...READ, computers: [] }]]) {
      const corp = `d8-${what}-${kind}`; await link(corp);
      const out = await during(corp, () => link(corp, pw({ ...OLD, ...c })), r);
      assert.equal(out.ok, false, corp); assert.match(out.reason, /^읽는 동안 연결이 바뀌어 저장하지 않았습니다 — 다시 읽으세요/, corp);
      assert.deepEqual(listed(corp), [], corp); assert.deepEqual(saved(corp), BLANK, `${corp}: 아직 읽지 않은 연결 그대로`);
    }
  }
  // 앞서 읽은 목록이 있던 연결도 같다 — 주소만 바꾼 연결의 목록과 표지는 그대로 남고, 늦은 회신은 덮지 않는다
  await link('d8-keep'); await read('d8-keep'); const was = saved('d8-keep');
  assert.equal((await during('d8-keep', () => link('d8-keep', { ...OLD, url: 'ldaps://dc2.old.example' }), { ...READ, computers: [{ name: 'late01' }] })).ok, false);
  assert.deepEqual([listed('d8-keep'), saved('d8-keep')], [['olddc', 'web01'], was]);
  assert.equal((await during('d8-keep', () => link('d8-keep', OLD), { ok: false, reason: '늦은 실패' })).ok, false); assert.deepEqual(saved('d8-keep'), was, '늦은 실패가 읽어 둔 목록의 표지를 내리지 않는다');
});

test('D-8 ① 바뀐 것이 아니면 저장한다 — 비밀번호만 다시 넣은 저장 · 같은 설정의 저장 · 바꿨다가 되돌린 저장 · 그사이 끝난 다른 사람의 읽기', async () => {
  for (const [what, act] of [['비밀번호만', (c) => link(c, OLD, 'Other#Read-2')], ['같은 설정', (c) => link(c)], ['되돌림', async (c) => { await link(c, NEW); await link(c); }], ['겹친 읽기', (c) => read(c)]]) {
    const corp = `d8s-${what}`; await link(corp);
    const out = await during(corp, () => act(corp)); assert.deepEqual([out.ok, out.complete, out.count], [true, true, 2], what);
    assert.deepEqual(listed(corp), ['olddc', 'web01']); assert.equal(saved(corp).complete, 1, what);
  }
});

test('D-8 ② 읽는 동안 지운 연결의 목록은 저장하지 않는다 — 다시 연결해도 옛 도메인의 목록이 나타나지 않는다', async () => {
  for (const r of [READ, { ok: false, reason: '끊김' }]) {
    await link('d8-gone'); const out = await during('d8-gone', () => A.removeLink('d8-gone'), r);
    assert.equal(out.ok, false); assert.match(out.reason, /다시 읽으세요/); assert.deepEqual([listed('d8-gone'), saved('d8-gone')], [[], undefined]);
  }
  await link('d8-back'); assert.equal((await during('d8-back', async () => { await A.removeLink('d8-back'); await link('d8-back', NEW); })).ok, false);
  assert.deepEqual([listed('d8-back'), saved('d8-back')], [[], BLANK]);
  // 앞 판이 연결 없이 남겨 둔 목록 — 새로 연결할 때 지운다
  adb.run('INSERT INTO ad_computers (corp, name, dns, dc, laps) VALUES (?,?,?,?,?)', 'ad-l1', 'olddc', 'olddc.old.example', 1, 1);
  await link('ad-l1', NEW); assert.deepEqual([listed('ad-l1'), saved('ad-l1')], [[], BLANK]);
  assert.deepEqual(await adOf('ad-l1', ['olddc']), { olddc: 'unknown' }, '새 도메인의 같은 이름 서버를 도메인 컨트롤러로 보지 않는다');
  await A.removeLink('ad-l1');
});

test('D-8 ③ 다른 도메인으로 바꾼 저장은 옛 목록과 읽은 표지를 함께 지운다 — 주소 · 도메인 이름 칸 · 같은 도메인 안의 기준 DN 은 지우지 않는다', async () => {
  const at = () => adOf('ad-l1', ['web01', 'olddc', 'app77']);
  await link('ad-l1'); await read('ad-l1'); assert.deepEqual(await at(), { web01: 'joined', olddc: 'joined · dc', app77: 'unjoined' }, '전제');
  await link('ad-l1', NEW);
  assert.deepEqual([listed('ad-l1'), saved('ad-l1')], [[], BLANK]); assert.deepEqual(await at(), { web01: 'unknown', olddc: 'unknown', app77: 'unknown' }, '다시 읽을 때까지 전부 모름');
  assert.ok(!('refsAt' in cfgOf('ad-l1')), '지운 목록의 표지를 새 연결에 남기지 않는다');
  { const v = await view('ad-l1'); assert.deepEqual([v.lastAt, v.lastOk, v.lastReason, v.complete, v.count, v.baseDn], [null, null, '', false, null, NEW.baseDn], '화면은 아직 안 읽음'); }
  // 기준 DN 만 바꿔도(주소 · 계정 그대로) 다른 도메인이면 같다 · 하위 도메인도 다른 도메인이다
  for (const baseDn of ['DC=new,DC=example', 'OU=Servers,DC=new,DC=example', 'DC=child,DC=old,DC=example', 'DC=example', 'O=old']) { await link('ad-l1'); await read('ad-l1'); await link('ad-l1', { ...OLD, baseDn }); assert.deepEqual([listed('ad-l1'), saved('ad-l1')], [[], BLANK], baseDn); }
  // 도메인을 가를 수 없는 기준 DN 은 조금이라도 다르면 다른 도메인이다 — DC= 가 없는 것 · 이스케이프한 쉼표 뒤가 DC= 처럼 보이는 것
  for (const [from, to] of [['O=one', 'O=two'], ['OU=a\\,DC=x,DC=old,DC=example', 'OU=b,DC=x,DC=old,DC=example']]) { await link('ad-l1', { ...OLD, baseDn: from }); await read('ad-l1'); assert.equal(listed('ad-l1').length, 2, '전제'); await link('ad-l1', { ...OLD, baseDn: to }); assert.deepEqual([listed('ad-l1'), saved('ad-l1')], [[], BLANK], from); }
  await A.removeLink('ad-l1');
  // 같은 도메인 — 목록은 그 도메인의 것이라 찾은 증거(가입 · 도메인 컨트롤러 · LAPS)를 버리지 않는다
  for (const [what, c, complete] of [['주소', { url: 'ldaps://dc2.old.example' }, 1], ['계정', { bindDn: 'svc@old.example' }, 1], ['도메인 이름 칸', { domain: 'typo.example' }, 1], ['글자 꼴', { baseDn: 'dc=OLD , dc = example' }, 1], ['OU 로 좁힘', { baseDn: 'OU=Servers,DC=old,DC=example' }, 0]]) {
    await link('ad-l1'); await read('ad-l1'); await link('ad-l1', { ...OLD, ...c });
    assert.deepEqual([listed('ad-l1'), saved('ad-l1').complete, saved('ad-l1').count], [['olddc', 'web01'], complete, 2], what);
    assert.deepEqual(await at(), { web01: 'joined', olddc: 'joined · dc', app77: complete ? 'unjoined' : 'unknown' }, what); await A.removeLink('ad-l1');
  }
  // 옛 연결의 실패도 새 연결의 것이 아니다 — 읽어 본 적 없는 도메인을 '읽지 못함' 으로 보이지 않는다
  await link('ad-l1'); await read('ad-l1'); await read('ad-l1', { ok: false, reason: '계정 인증을 거부했습니다' }); assert.equal(saved('ad-l1').count, 2, '전제: 실패해도 앞 목록은 남아 있다');
  await link('ad-l1', NEW); assert.deepEqual([listed('ad-l1'), saved('ad-l1')], [[], BLANK]);
  // 같은 도메인이면 그 실패는 그대로 보인다(사람이 고칠 것은 그 실패다)
  await read('ad-l1', { ok: false, reason: '계정 인증을 거부했습니다' }); await link('ad-l1', { ...NEW, baseDn: 'OU=Servers,DC=new,DC=example' }); assert.deepEqual([saved('ad-l1').last_ok, saved('ad-l1').last_reason], [0, '계정 인증을 거부했습니다']);
  await A.removeLink('ad-l1');
});

test('D-8 ③ 연결 저장과 옛 목록 지우기는 한 트랜잭션이다 — 지우지 못하면 연결도 바뀌지 않는다', async () => {
  await link('d8-tx'); await read('d8-tx'); const { run } = adb;
  adb.run = (sql, ...a) => { if (/DELETE FROM ad_computers/.test(sql)) throw new Error('디스크 오류'); return run(sql, ...a); };
  try { await assert.rejects(() => link('d8-tx', NEW), /디스크 오류/); } finally { adb.run = run; }
  assert.deepEqual([(await view('d8-tx')).baseDn, listed('d8-tx').length, saved('d8-tx').complete], [OLD.baseDn, 2, 1]);
});

test('D-8 ② 엣지가 가져가기 전에 연결을 지우거나 바꾸면 그 묶음은 나가지 않는다 — 지운 연결의 비밀번호를 내주지 않는다', async () => {
  assert.equal((await push('ad-edge', { by: 'edge-a' })).status, 200);
  for (const [what, act] of [['지움', () => A.removeLink('ad-edge')], ['바꿈', () => link('ad-edge', NEW)]]) {
    await link('ad-edge'); const p = A.syncCorp('ad-edge');
    for (let i = 0; i < 400 && !E.pendingView().length; i += 1) await new Promise((r) => { setTimeout(r, 5); });
    assert.deepEqual(E.pendingView().map((j) => [j.agent, j.kind, j.status]), [['edge-a', 'ad', 'queued']], '전제: 줄 서 있다');
    await act(); assert.deepEqual(E.takeEdgeJobs('edge-a', { startAck: true }), [], what);
    const r = await p; assert.deepEqual([r.ok, r.reason], [false, '읽는 동안 연결이 바뀌어 저장하지 않았습니다 — 다시 읽으세요'], what);
    assert.deepEqual(saved('ad-edge'), what === '지움' ? undefined : BLANK, what); await A.removeLink('ad-edge');
  }
});

test('5차 E-4: 줄을 서 있는 동안 담당이 바뀌면 앞 담당에게 읽기 계정의 비밀번호를 내주지 않는다 — 까닭을 남기고, 다시 읽으면 지금 담당이 읽는다', async () => {
  const own = (who) => assert.equal(INV.setInventoryOwner('ad-edge', who).ok, true);
  for (const [what, act] of [['다른 엣지로', () => own('edge-b')], ['담당을 풂', () => own('')]]) {
    own('edge-a'); await link('ad-edge'); const p = A.syncCorp('ad-edge');
    for (let i = 0; i < 400 && !E.pendingView().length; i += 1) await new Promise((r) => { setTimeout(r, 5); });
    assert.deepEqual(E.pendingView().map((j) => [j.agent, j.kind, j.status]), [['edge-a', 'ad', 'queued']], '전제: 줄 서 있다');
    act(); assert.deepEqual(E.takeEdgeJobs('edge-a', { startAck: true }), [], what); assert.deepEqual(E.takeEdgeJobs('edge-b', { startAck: true }), [], `${what} — 새 담당에게 옛 묶음을 주지도 않는다`);
    const r = await p; assert.equal(r.ok, false); assert.match(r.reason, /^줄을 서 있는 동안 이 법인의 담당이 바뀌어 읽지 않았습니다\(다시 읽으면 지금 담당이 읽습니다\)/); assert.equal((await view('ad-edge')).lastReason, r.reason);
    if (what === '다른 엣지로') assert.equal((await viaEdge('ad-edge', 'edge-b')).ok, true); await A.removeLink('ad-edge');
  }
  // 등록부를 못 읽는 순간에는 내주지 않는다
  own('edge-a'); await link('ad-edge'); const p = A.syncCorp('ad-edge'); for (let i = 0; i < 400 && !E.pendingView().length; i += 1) await new Promise((r) => { setTimeout(r, 5); });
  const f = path.join(tmp, 'vcenters.json'); const text = fs.readFileSync(f, 'utf8'); try { fs.writeFileSync(f, '{'); assert.deepEqual(E.takeEdgeJobs('edge-a', { startAck: true }), []); } finally { fs.writeFileSync(f, text); } assert.equal((await p).ok, false); await A.removeLink('ad-edge');
});

test('D-8 무작위 순서 — 연결 저장 · 삭제와 여러 읽기의 시작 · 끝이 어떻게 섞여도 저장된 목록은 지금 연결의 도메인 것이다(연결이 없으면 목록도 없다)', async () => {
  const { rnd, pick } = dice(20261224); let stored = 0; let dropped = 0;
  const DOM = { 'DC=old,DC=ex': 'old', 'OU=s,DC=old,DC=ex': 'old', 'dc = OLD, dc=ex': 'old', 'DC=new,DC=ex': 'new', 'OU=s,DC=new,DC=ex': 'new', 'DC=kid,DC=old,DC=ex': 'kid' };
  for (let k = 0; k < 30; k += 1) {
    const corp = `rnd-ad-${k}`; const flying = []; const trail = []; const say = (what) => `${what}: ${trail.slice(-12).join(' → ')}`;
    for (let i = 0; i < 40; i += 1) {
      const act = pick(['저장', '저장', '지움', '시작', '시작', '시작', '끝', '끝', '끝', '화면']);
      if (act === '저장') { const baseDn = pick(Object.keys(DOM)); trail.push(`저장(${baseDn})`); await link(corp, { ...OLD, url: pick(['ldaps://a.ex', 'ldaps://b.ex']), baseDn }); }
      else if (act === '지움') { trail.push(act); await A.removeLink(corp); }
      else if (act === '화면') { trail.push(act); await A.listLinks(); }
      else if (act === '시작' && saved(corp)) {
        const dom = DOM[cfgOf(corp).baseDn]; let begun; let give; const started = new Promise((x) => { begun = x; });
        const p = A.syncCorp(corp, { _exec: 'local', _fetch: () => new Promise((x) => { give = x; begun(); }) }); await started; flying.push({ dom, give, p }); trail.push(`시작(${dom})`);
      } else if (act === '끝' && flying.length) {
        const [f] = flying.splice(Math.floor(rnd() * flying.length), 1); const kind = pick(['됨', '됨', '됨', '옛 판', '실패']); trail.push(`끝(${f.dom} · ${kind})`);
        const { refsCounted, ...old } = READ; f.give(kind === '실패' ? { ok: false, reason: '끊김' } : { ...old, ...(kind === '됨' ? { refsCounted } : {}), computers: [{ name: `${f.dom}-1`, dc: true, laps: true }] });
        const r = await f.p; if (r.ok) stored += 1; else dropped += 1; if (r.ok && kind === '옛 판') assert.equal(r.complete, false, say('세지 않은 회신'));
      } else continue;
      const row = saved(corp); const names = listed(corp); if (!row) { assert.deepEqual(names, [], say('연결 없이 남은 목록')); continue; }
      const { baseDn, refsAt } = cfgOf(corp); assert.ok(names.every((n) => n === `${DOM[baseDn]}-1`), say(`${names} ↔ ${baseDn}`));
      if (row.complete === 1) assert.ok(names.length && !/^OU/.test(baseDn) && refsAt === row.last_at, say('끝까지 읽음이 아니다')); if (row.last_at == null) assert.deepEqual([names, row], [[], BLANK], say('읽지 않은 연결'));
    }
    for (const f of flying) { f.give({ ok: false, reason: '끝' }); await f.p; } await A.removeLink(corp);
  }
  assert.ok(stored > 30 && dropped > 30, `전제: 저장도 버림도 충분하다(${stored} · ${dropped})`);
});

/** 가짜 LDAP — 쪽 나눔 검색처럼 참조는 안쪽 통로(childEmitter)로만 온다. */
const fakeLdap = ({ entries, refs = [] }) => ({ createClient() {
  const c = new EventEmitter(); c.bind = (_d, _p, cb) => setImmediate(() => cb(null)); c.unbind = (cb) => cb?.(); c.destroy = () => {}; setImmediate(() => c.emit('connect'));
  c.search = (_b, _o, cb) => { const r = new EventEmitter(); r.childEmitter = new EventEmitter(); cb(null, r); setImmediate(() => { for (const u of refs) r.childEmitter.emit('searchReference', { uris: [u] }); for (const e of entries) r.emit('searchEntry', { pojo: { attributes: Object.entries(e).map(([type, v]) => ({ type, values: [v] })) } }); r.emit('end', { status: 0 }); }); };
  return c;
} });
const ENTRIES = [{ name: 'OLDDC', dNSHostName: 'olddc.old.example', userAccountControl: '532480' }, { name: 'WEB01', dNSHostName: 'web01.old.example', userAccountControl: '4096' }];
/** 법인 엣지가 AD 묶음을 받아 **실제 워커**로 읽고 회신한다(LDAP 만 가짜). `edit` = 회신을 다른 판의 것으로 바꾼다. */
async function viaEdge(corp, agent, { refs = [], edit = (r) => r } = {}) {
  const p = A.syncCorp(corp); let job = null;
  for (let i = 0; i < 400 && !job; i += 1) { [job] = E.takeEdgeJobs(agent); if (!job) await new Promise((r) => { setTimeout(r, 5); }); }
  assert.ok(job, `${agent} 가 AD 묶음을 받았다`);
  const reply = await runPwRotateJob(job, { _fetchComputers: (c, pw, o) => A.fetchComputers(c, pw, { ...o, _ldap: fakeLdap({ entries: ENTRIES, refs }) }) });
  assert.deepEqual(E.completeEdgeJob(job.id, agent, edit(JSON.parse(JSON.stringify(reply)))), { ok: true });
  return p;
}

test('D-9 ① 엣지가 하위 도메인 참조를 셌다고 말한 회신만 끝까지 읽음이다 — 그 칸이 없는 회신(이전 판 엣지)은 목록을 받되 없는 서버를 모름으로 둔다(실제 큐 · 실제 워커)', async () => {
  assert.equal((await push('ad-edge', { by: 'edge-a' })).status, 200); await link('ad-edge');
  const at = () => adOf('ad-edge', ['web01', 'olddc', 'app-child']);
  let r = await viaEdge('ad-edge', 'edge-a'); assert.deepEqual([r.ok, r.complete, r.count], [true, true, 2], '지금 판의 엣지 — 하위 도메인이 없다'); assert.equal((await at())['app-child'], 'unjoined');
  r = await viaEdge('ad-edge', 'edge-a', { refs: ['ldap://child.old.example/DC=child,DC=old,DC=example'] }); assert.equal(r.complete, false); assert.match((await view('ad-edge')).lastReason, /하위 도메인 참조가 1개/); assert.doesNotMatch((await view('ad-edge')).lastReason, /이전 판/);
  { const z = await viaEdge('ad-edge', 'edge-a', { edit: ({ refsCounted: _r, ...x }) => ({ ...x, computers: [] }) }); assert.equal(z.ok, false); assert.match(z.reason, /^컴퓨터가 한 대도 나오지 않았습니다/); assert.match(z.reason, /이전 판/); }
  // 이전 판의 회신 — 칸이 없거나(v3.92 ~ v3.122) 참이 아닌 값
  for (const edit of [({ refsCounted: _r, ...x }) => x, ({ refsCounted: _r, referrals: _n, ...x }) => x, (x) => ({ ...x, refsCounted: 'true' }), (x) => ({ ...x, refsCounted: 1 }), (x) => ({ ...x, refsCounted: false })]) {
    await viaEdge('ad-edge', 'edge-a'); assert.equal((await view('ad-edge')).complete, true, '전제');
    r = await viaEdge('ad-edge', 'edge-a', { edit }); assert.deepEqual([r.ok, r.complete, r.count, cfgOf('ad-edge').refsAt], [true, false, 2, undefined]);
    const v = await view('ad-edge'); assert.deepEqual([v.lastOk, v.complete, v.count], [true, false, 2]); assert.match(v.lastReason, /이전 판/); assert.match(v.lastReason, /업그레이드/); assert.match(v.lastReason, /모름으로 둡니다$/);
    assert.deepEqual(await at(), { web01: 'joined', olddc: 'joined · dc', 'app-child': 'unknown' }, '찾은 서버의 증거는 쓴다');
  }
});

test('D-9 ② 이전 판이 저장해 둔 끝까지 읽음 표지는 믿지 않는다 — 화면을 열면 내려가고 까닭이 보인다 · 이번 판이 저장한 표지는 남는다', async () => {
  const older = (corp) => adb.run("UPDATE ad_links SET cfg = json_remove(cfg, '$.refsAt') WHERE corp = ?", corp);
  const at = () => adOf('ad-l2', ['web01', 'olddc', 'app77']);
  await link('ad-l2'); await read('ad-l2'); assert.equal((await view('ad-l2')).complete, true, '이번 판이 저장한 것');
  assert.equal(JSON.stringify(await A.listLinks()).includes('refsAt'), false, '표지는 응답에 싣지 않는다');
  older('ad-l2'); assert.equal(saved('ad-l2').complete, 1, '전제: 이전 판이 저장한 모양');
  let v = await view('ad-l2'); assert.deepEqual([v.lastOk, v.complete, v.count], [true, false, 2]); assert.match(v.lastReason, /이전 판/); assert.match(v.lastReason, /다시 읽으세요/);
  assert.equal(saved('ad-l2').complete, 0, '저장된 표지를 바로잡는다 — 대상 목록은 이 칸을 읽는다');
  assert.deepEqual(await at(), { web01: 'joined', olddc: 'joined · dc', app77: 'unknown' });
  await read('ad-l2'); assert.deepEqual([(await view('ad-l2')).complete, (await at()).app77], [true, 'unjoined'], '다시 읽으면 풀린다');
  // 주소만 바꾼 저장은 표지를 잃지 않는다 · 이전 판이 저장한 표지를 이번 판의 것으로 만들지도 않는다
  await link('ad-l2', { ...OLD, url: 'ldaps://dc2.old.example' }); assert.equal((await view('ad-l2')).complete, true);
  older('ad-l2'); await link('ad-l2', { ...OLD, url: 'ldaps://dc3.old.example' }); assert.equal((await view('ad-l2')).complete, false);
  // 이전 판으로 되돌려 그 판이 다시 읽은 경우 — 연결 설정의 표지는 남아 있어도 목록은 그 판의 것이다
  await read('ad-l2'); adb.run('UPDATE ad_links SET last_at = last_at + 1000, complete = 1, last_reason = ? WHERE corp = ?', '', 'ad-l2'); v = await view('ad-l2'); assert.equal(v.complete, false); assert.match(v.lastReason, /이전 판/);
  // OU 로 좁힌 이전 판의 목록은 두 까닭을 다 적는다 · 설정이 깨진 줄도 믿지 않는다
  await link('ad-l3', { ...OLD, baseDn: 'OU=S,DC=old,DC=example' }); await read('ad-l3'); older('ad-l3'); adb.run("UPDATE ad_links SET complete = 1, last_reason = '' WHERE corp = 'ad-l3'");
  v = await view('ad-l3'); assert.match(v.lastReason, /이전 판/); assert.match(v.lastReason, /도메인 루트/);
  adb.run("UPDATE ad_links SET complete = 1, cfg = '{' WHERE corp = 'ad-l3'"); assert.equal((await view('ad-l3')).complete, false); assert.equal(saved('ad-l3').complete, 0);
  await A.removeLink('ad-l2'); await A.removeLink('ad-l3');
});

// 화면을 열기 전에 대상 목록부터 부르는 길 — 바로잡는 자리는 저장소를 여는 곳(db.js openInner)이다.
test('D-9 ③ 저장소를 여는 때 바로잡는다 — AD 화면을 한 번도 열지 않아도 대상 목록이 이전 판의 표지로 미가입을 말하지 않는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123e2-open-'));
  for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
  const mod = (p) => JSON.stringify(path.join(SRC, p));
  child(dir, `const A = await import(${mod('pwrotate/ad.js')}); const { pwDb } = await import(${mod('pwrotate/db.js')});
    for (const c of ['old', 'now']) { await A.saveLink(c, { ...${JSON.stringify(OLD)}, password: 'x-Read-1' }); await A.syncCorp(c, { _exec: 'local', _fetch: async () => (${JSON.stringify(READ)}) }); }
    (await pwDb()).run("UPDATE ad_links SET cfg = json_remove(cfg, '$.refsAt') WHERE corp = 'old'");`);
  const r = child(dir, `const { pwDb } = await import(${mod('pwrotate/db.js')}); out.rows = (await pwDb()).all('SELECT corp, complete, count FROM ad_links ORDER BY corp');`);
  assert.deepEqual(r.rows, [{ corp: 'now', complete: 1, count: 2 }, { corp: 'old', complete: 0, count: 2 }]);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});

test('D-11 담당을 모르는 법인의 AD 는 중앙이 대신 읽지 않는다 — 까닭을 말하고 읽기 계정의 비밀번호를 어디에도 보내지 않는다', async () => {
  let dialed = 0; const _fetch = async () => { dialed += 1; return READ; };
  assert.equal((await push('ad-unver', { as: 'edge-b' })).status, 200); assert.equal((await push('ad-conf', { by: 'edge-a' })).status, 200);
  for (const [corp, code] of [['ad-none', 'exec-none'], ['ad-conf', 'exec-conflict'], ['ad-unver', 'exec-unverified'], ['gone-corp', 'exec-none']]) {
    await link(corp);
    const { error: e } = await within(A.syncCorp(corp, { _fetch })); assert.deepEqual([e?.status, e?.code, e?.expose], [409, code, true], `${corp}: 거절한다`);
    assert.ok(e.message.includes(C.reasonText(code)), e.message); assert.match(e.message, /읽지 않았습니다/);
    assert.deepEqual(saved(corp), BLANK, `${corp}: 읽지 않은 것을 실패로 적지 않는다`);
  }
  assert.equal(dialed, 0, '중앙이 붙지 않았다'); assert.deepEqual(E.pendingView(), [], '엣지에도 넣지 않았다');
  await link('ad-l2'); assert.equal((await within(A.syncCorp('ad-l2', { _fetch }))).value?.ok, true); assert.equal(dialed, 1, '중앙이 직접 수집하는 법인만 중앙이 읽는다');
  // 확인 못 함은 그 엣지가 자기 토큰으로 한 번 올리면 풀린다 — 그때는 엣지가 읽는다
  await push('ad-unver', { by: 'edge-b' }); assert.equal((await viaEdge('ad-unver', 'edge-b')).complete, true); assert.equal(dialed, 1);
  // 등록부를 못 읽으면 어느 법인도 읽지 않는다(중앙 수집으로 넘겨짚지 않는다)
  const f = path.join(tmp, 'vcenters.json'); const text = fs.readFileSync(f, 'utf8');
  try { fs.writeFileSync(f, '{'); const { error: e } = await within(A.syncCorp('ad-l2', { _fetch })); assert.deepEqual([e?.status, e?.code], [503, 'registryUnreadable']); } finally { fs.writeFileSync(f, text); }
  assert.equal(dialed, 1);
});
