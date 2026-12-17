/**
 * storageLink3900 — 스토리지 연결 끊김 표시 · 생존 확인 연결 · 수집 실패 메일(v3.90.0).
 *
 * 사용자 신고(2026-12-15): "‘스토리지 현황’ 메뉴에서는 아이실론이 1일전에 끊겨도 ‘정상’ 이라고 나온다" ·
 * 요청: "수집은 10분마다, 살아있는지 여부는 1분마다 체크, 수집/살아있는지 여부는 설정에서 지정, 연결 끊기면 관리자에게 메일".
 *
 * 고정하는 것:
 *  ① 수집 주기 기본 10분 · 생존 확인은 포탈 서비스 상태(svcstatus)의 기본값(60초 · 연속 3회 · 끊김 메일 켬)을 그대로 쓴다(새 폴러를 만들지 않았다).
 *  ② svcstatus.storageLinkStates — 스토리지 대상 행을 장비 id 로 꿴다(끊김 판정은 judge 그대로 · 칸 없이 · 메모 · 던지지 않음).
 *  ③ /tools/storage 가 장비마다 link · 응답에 linkRules 를 싣는다(엣지 노드는 싣지 않는다) · 주소 · 포트를 싣지 않는다.
 *  ④ 수집 실패 메일 판정(planCollectMail) — 기준점 · 새 결과만 센다 · 연속 N회 · 인증 실패 즉시 · 연결 끊김이면 보내지 않음 · 회복 · 비활성 · 삭제 · 주소 가림.
 *  ⑤ 틱(collectMailTick) — 정책상 못 보냄은 커서 이동 · 발송 실패는 커서 유지 + 다시 시도 · 바뀐 때만 상태 파일 쓰기 · 엣지는 돌지 않음 · 데모는 보내지 않음.
 *  ⑥ 설정 — 정규화 · 빈 칸은 현재 값 유지 · 받는 사람 형식 오류 · 상한 400 · 읽기 오류 409.
 *  ⑦ 배선 — 메일 종류 · 기동 목록 · 상태 파일 등재 · 라우트 게이트(관리자 ∧ 전체 범위).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'storagelink3900-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';
const rmTmp = () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } };
after(() => { rmTmp(); process.once('exit', rmTmp); });

const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
const bare = (p) => stripComments(fs.readFileSync(path.join(SRC, p), 'utf8'));
const HOUR = 3_600_000; const MIN = 60_000;
const NOW = Math.floor(Date.now() / HOUR) * HOUR - 30 * MIN;   // 정시 경계에서 떨어뜨린 실제 시각(docs/rules/common.md)

const IV = await import('../src/storage/intervals.js');
const SET = await import('../src/svcstatus/settings.js');
const SVC = await import('../src/svcstatus/service.js');
const DB = await import('../src/svcstatus/db.js');
const CM = await import('../src/storage/collectMail.js');

/* ───────────── ① 기본값 ───────────── */
test('① 수집 주기 기본 10분 · 생존 확인은 서비스 상태 기본값(60초 · 3회 · 끊김 메일 켬 · 스토리지 측정 켬)', () => {
  assert.equal(IV.INTERVAL_SPEC.find((s) => s.key === 'pollMs').def, 10 * MIN);
  const d = SET.normalizeSettings({});
  assert.equal(d.intervalMs, 60_000);
  assert.equal(d.failThreshold, 3);
  assert.equal(d.alerts.down, true);
  assert.equal(d.kinds.storage, true);
  assert.equal(d.enabled, true);
});

/* ───────────── ② storageLinkStates ───────────── */
function cat() {
  return {
    targets: [
      { id: 'set:storage-api|isi-1', kind: 'set:storage-api', ref: 'isi-1', name: 'isi', host: '10.4.1.1', port: 8080, enabled: true, agent: '', facts: { type: 'isilon', defaultPort: 8080 } },
      { id: 'set:storage-ssh|pl-1', kind: 'set:storage-ssh', ref: 'pl-1', name: 'pl', host: '10.5.1.1', port: 22, enabled: true, agent: 'edge-pl', facts: { type: 'isilon', defaultPort: 22 } },
      { id: 'set:vcenter|vc-d', kind: 'set:vcenter', ref: 'vc-d', name: 'vc', host: '10.1.1.10', port: 443, scheme: 'https', enabled: true, agent: '', facts: { collectMode: 'direct' } },
    ],
    problems: [], sourceErrors: [],
  };
}
test('② 스토리지 대상 id → 장비 id(다른 종류 · 빈 ref 는 null)', () => {
  assert.equal(SVC.storageDeviceIdOf({ kind: 'storage', id: 'set:storage-api|isi-1' }), 'isi-1');
  assert.equal(SVC.storageDeviceIdOf({ kind: 'storage', id: 'set:storage-ssh|a|b' }), 'a|b', '첫 | 뒤 전부가 ref');
  assert.equal(SVC.storageDeviceIdOf({ kind: 'storage', id: 'set:storage-api|-' }), null);
  assert.equal(SVC.storageDeviceIdOf({ kind: 'vcenter', id: 'set:vcenter|vc-d' }), null);
});
test('② 연결 판정 — 엣지 보고 연속 실패는 끊김 · 메모 · 주소 없음 · 서비스 상태 판정을 그대로', async (t) => {
  if (!(await DB.available())) { t.skip('측정 DB(SQLite) 없음'); return; }
  SVC._resetSvcStatusServiceForTest();
  await SVC.getPlan({ force: true, deps: { build: async () => cat(), siteOwner: new Map(), corpOf: () => ({ key: '', label: '' }), settings: SET.normalizeSettings({}), mock: false } });
  // 엣지 edge-pl 이 자기 몫(pl-1)을 세 번 연달아 실패로 보고 — 연속 3회 = 끊김
  for (let i = 0; i < 3; i++) {
    const r = await SVC.putEdgeReport('edge-pl', { version: '3.90.0', results: [{ id: 'set:storage-ssh|pl-1', host: '10.5.1.1', port: 22, ok: false, fk: 'timeout', a: 0 }] }, { now: NOW + i * MIN });
    assert.equal(r.status ?? 200, 200);
  }
  const link = await SVC.storageLinkStates({ now: NOW + 2 * MIN + 1_000, force: true });
  assert.ok(link, '판정이 있어야 한다');
  assert.equal(link.failThreshold, 3); assert.equal(link.intervalMs, 60_000); assert.equal(link.measuring, true); assert.equal(link.kindOn, true);
  const pl = link.byDevice.get('pl-1');
  assert.equal(pl.state, 'down');
  assert.equal(pl.byEdge, true); assert.equal(pl.by, 'edge-pl'); assert.equal(pl.failKind, 'timeout');
  assert.ok(!('host' in pl) && !('port' in pl) && !('address' in pl), '주소 · 포트를 싣지 않는다');
  assert.ok(!link.byDevice.has('vc-d'), '스토리지가 아닌 대상은 꿰지 않는다');
  // 메모 — 강제가 아니면 같은 객체(10초 안)
  const again = await SVC.storageLinkStates({ now: NOW + 2 * MIN + 2_000 });
  assert.equal(again, link);
});
test('② 못 읽으면 null(던지지 않는다) — 행을 만들다 던지면 null · 메모하지 않는다', async () => {
  SVC._resetSvcStatusServiceForTest();
  const warn = console.warn; console.warn = () => {};
  try {
    const r = await SVC.storageLinkStates({ force: true, rowsFn: async () => { throw new Error('DB 고장'); } });
    assert.equal(r, null);
    const r2 = await SVC.storageLinkStates({ force: true, rowsFn: async () => ({ rows: [{ kind: 'storage', id: 'set:storage-api|z', state: 'ok' }], settings: SET.normalizeSettings({}), staleMs: 1, dbOk: true }) });
    assert.equal(r2.byDevice.get('z').state, 'ok', '다음 호출은 다시 계산한다(실패를 메모하지 않았다)');
  } finally { console.warn = warn; }
});
test('② 응답 경로는 칸(25시간)을 읽지 않는다 — currentRows({ buckets:false })', () => {
  const s = bare('svcstatus/service.js');
  assert.match(s, /buckets: withBuckets = true/);
  assert.match(s, /withBuckets \? await db\.bucketsSince/);
  const fn = s.slice(s.indexOf('export async function storageLinkStates'), s.indexOf('export async function mainPayload'));
  assert.match(fn, /currentRows\(\{ now, buckets: false \}\)/);
});

/* ───────────── ③ /tools/storage 배선 ───────────── */
test('③ /tools/storage — 장비마다 link · linkRules · 엣지 노드는 싣지 않음', () => {
  const s = bare('routes/api/storageMon.js');
  const fn = s.slice(s.indexOf("api.get('/tools/storage', toolsPerm"), s.indexOf("api.get('/tools/storage', toolsPerm") + 4000);
  assert.match(fn, /async \(req, res\)/);
  assert.match(fn, /link: link\?\.byDevice\?\.get\(String\(d\.id\)\) \|\| null/);
  assert.match(fn, /linkRules: link \?/);
  const helper = s.slice(s.indexOf('async function storageLinkFor'), s.indexOf('export function registerStorageMon'));
  assert.match(helper, /if \(config\.agent\?\.centralUrl\) return null/);
  assert.match(helper, /catch \{ return null; \}/);
});

/* ───────────── ④ planCollectMail ───────────── */
const dev = (id, snap, o = {}) => ({ id, name: `${id}-name`, type: 'isilon', host: '10.1.2.3', agent: 'edge-de', datacenterId: 'de', enabled: true, snap, ...o });
const ok = (at) => ({ ok: true, collectedAt: at });
const bad = (at, extra = {}) => ({ ok: false, collectedAt: at, error: 'API 500 from 10.1.2.3:8080 — X', ...extra });
test('④ 처음 본 장비는 기준점만 · 이미 실패하던 장비는 실패가 이어져도 보내지 않는다(업그레이드 직후 폭주 금지)', () => {
  const p = CM.planCollectMail([dev('a', ok(1)), dev('b', bad(1))], {}, { after: 2, now: NOW });
  assert.equal(p.events.length, 0);
  const p2 = CM.planCollectMail([dev('a', ok(1)), dev('b', bad(2))], p.next, { after: 2, now: NOW });
  const p3 = CM.planCollectMail([dev('a', ok(1)), dev('b', bad(3))], p2.next, { after: 2, now: NOW });
  assert.equal(p3.events.length, 0, '기준점이 실패였으면 회복 전까지 보내지 않는다');
  const p4 = CM.planCollectMail([dev('b', ok(4))], p3.next, { after: 2, now: NOW });
  assert.equal(p4.events.length, 0, '기준점 실패의 회복은 보낸 적이 없으니 회복 메일도 없다');
});
test('④ 새 수집 결과만 센다(재전송 = 같은 결과) · 연속 N회 · 회복 한 통', () => {
  let st = CM.planCollectMail([dev('a', ok(1))], {}, { after: 2 }).next;
  let p = CM.planCollectMail([dev('a', bad(2))], st, { after: 2, now: NOW }); assert.equal(p.events.length, 0); st = p.next;
  p = CM.planCollectMail([dev('a', bad(2))], st, { after: 2, now: NOW }); assert.equal(p.events.length, 0, '같은 스냅샷 재전송은 세지 않는다'); st = p.next;
  p = CM.planCollectMail([dev('a', bad(3))], st, { after: 2, now: NOW });
  assert.equal(p.events.length, 1); assert.equal(p.events[0].to, 'fail'); assert.equal(p.events[0].streak, 2);
  assert.equal(p.events[0].firstFailAt, 2);
  st = p.next;
  p = CM.planCollectMail([dev('a', bad(4))], st, { after: 2, now: NOW }); assert.equal(p.events.length, 0, '한 번 보낸 실패는 다시 보내지 않는다'); st = p.next;
  p = CM.planCollectMail([dev('a', ok(5))], st, { after: 2, now: NOW });
  assert.deepEqual(p.events.map((e) => e.to), ['recover']); assert.equal(p.events[0].firstFailAt, 2);
});
test('④ 엣지 재전송 식별은 엣지 원래 시각(edgeCollectedAt) — 중앙 수신 시각이 바뀌어도 같은 결과', () => {
  let st = CM.planCollectMail([dev('a', ok(1))], {}, { after: 1 }).next;
  let p = CM.planCollectMail([dev('a', { ...bad(10), edgeCollectedAt: 9 })], st, { after: 3 }); st = p.next;
  p = CM.planCollectMail([dev('a', { ...bad(20), edgeCollectedAt: 9 })], st, { after: 3 });
  assert.equal(p.next.a.streak, 1, 'collectedAt 이 바뀌어도 edgeCollectedAt 이 같으면 같은 결과');
});
test('④ 인증 실패로 멈춤은 곧바로 · 연결 끊김 장비는 보내지 않음(연결 메일이 맡는다) · 연결이 돌아오면 보냄', () => {
  let st = CM.planCollectMail([dev('a', ok(1)), dev('b', ok(1))], {}, { after: 3 }).next;
  let p = CM.planCollectMail([dev('a', bad(2, { extra: { authStopped: { since: 1 } } })), dev('b', bad(2))], st, { after: 3, linkDown: new Set() });
  assert.deepEqual(p.events.map((e) => [e.id, e.auth]), [['a', true]]);
  st = CM.planCollectMail([dev('c', ok(1))], {}, { after: 1 }).next;
  p = CM.planCollectMail([dev('c', bad(2))], st, { after: 1, linkDown: new Set(['c']) });
  assert.equal(p.events.length, 0); assert.equal(p.next.c.notified, null, '보내지 않았으니 커서는 그대로');
  p = CM.planCollectMail([dev('c', bad(2))], p.next, { after: 1, linkDown: new Set() });
  assert.equal(p.events.length, 0, '반증 D2: 끊긴 동안의 실패는 세지 않았다 — 연결이 돌아온 직후(새 수집 전) 사후 실패 메일 없음');
  p = CM.planCollectMail([dev('c', bad(3))], p.next, { after: 1, linkDown: new Set() });
  assert.equal(p.events.length, 1, '연결이 돌아온 뒤의 새 실패부터 센다 — 그때 보낸다');
});
test('④ 비활성은 잊고 · 지운 장비는 dropped · 결과 없는 장비는 그대로', () => {
  const st = CM.planCollectMail([dev('a', ok(1)), dev('b', ok(1))], {}, { after: 1 }).next;
  const p = CM.planCollectMail([dev('a', bad(2), { enabled: false }), dev('c', null)], st, { after: 1 });
  assert.equal(p.events.length, 0);
  assert.ok(!('a' in p.next), '비활성은 상태에서 빠진다(다시 켜면 기준점부터)'); assert.deepEqual(p.dropped, ['b'], '등록부에서 지운 장비만 dropped');
});
test('④ 글에 장비 주소를 싣지 않는다(대소문자 무시) · 길이 상한 · 선형', () => {
  assert.ok(!CM.maskedErrorOf('connect ECONNREFUSED 10.1.2.3:8080', '10.1.2.3').includes('10.1.2.3'));
  assert.ok(!/isi\.corp\.local/i.test(CM.maskedErrorOf('TLS fail at isi.corp.local:8080', 'ISI.Corp.local')), '대소문자 표기 변형도');
  assert.equal(CM.maskedErrorOf('connect ETIMEDOUT 10.1.2.3:22', 'isi01.corp.local'), 'connect ETIMEDOUT (주소 가림):22', '반증 D7: 호스트명 등록 장비의 해석된 IP');
  assert.equal(CM.maskedErrorOf('at 17:50:12 v9.5.0.4 fail', 'h'), 'at 17:50:12 v9.5.0.4 fail', '시각 · 판 번호는 건드리지 않는다');
  assert.ok(CM.maskedErrorOf('x'.repeat(5_000), 'h').length <= 200);
  const big = 'a'.repeat(1_000_000);
  const t0 = process.hrtime.bigint(); CM.maskedErrorOf(big, 'a'); const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 500, `긴 입력도 빨리(${ms}ms)`);
  const mail = CM.buildCollectMail([{ id: 'a', to: 'fail', device: dev('a', null), streak: 2, firstFailAt: NOW, auth: false, error: CM.maskedErrorOf('boom 10.1.2.3', '10.1.2.3') }],
    { typeLabel: { isilon: 'PowerScale' }, dcName: new Map([['de', '독일 법인']]) });
  assert.ok(!mail.text.includes('10.1.2.3') && !mail.html.includes('10.1.2.3'));
  void 0;
  assert.match(mail.subject, /^\[스토리지 수집\] 실패 1 — a-name$/);
  assert.match(mail.text, /PowerScale · 독일 법인 · 엣지 edge-de/);
});
test('④ 받는 사람 — 관리자 + 추가, 중복 제거 · 관리자 제외', () => {
  const s = CM.normalizeCollectMailSettings({ to: ['ops@x.kr', 'Admin@x.kr'] });
  assert.deepEqual(CM.collectMailRecipients(s, ['admin@x.kr']), ['admin@x.kr', 'ops@x.kr']);
  assert.deepEqual(CM.collectMailRecipients({ ...s, includeAdmin: false }, ['admin@x.kr']), ['ops@x.kr', 'Admin@x.kr']);
});

/* ───────────── ⑤ 틱 ───────────── */
function seq(lists) { let i = 0; return async () => lists[Math.min(i++, lists.length - 1)]; }
test('⑤ 틱 — 보냄 · 발송 실패는 커서 유지 후 다시 · 정책은 커서 이동 · 바뀐 때만 쓰기 · 데모 · 엣지', async () => {
  CM._resetCollectMailForTest();
  const stateFile = path.join(tmp, 'storage-collect-mail-state.json');
  try { fs.rmSync(stateFile); } catch { /* */ }
  const sent = [];
  const send = async (m) => { sent.push(m); return { ok: true }; };
  const base = { linkDown: async () => new Set(), baseTo: () => ['admin@x.kr'], mock: false, force: true };
  let r = await CM.collectMailTick({ ...base, devices: async () => [dev('a', ok(1))], send, now: NOW });
  assert.equal(r.events, 0); assert.ok(fs.existsSync(stateFile));
  const m1 = fs.statSync(stateFile).mtimeMs;
  await new Promise((res) => setTimeout(res, 20));
  r = await CM.collectMailTick({ ...base, devices: async () => [dev('a', ok(1))], send, now: NOW });
  assert.equal(fs.statSync(stateFile).mtimeMs, m1, '바뀐 것이 없으면 쓰지 않는다');
  await CM.collectMailTick({ ...base, devices: async () => [dev('a', bad(2))], send, now: NOW });
  r = await CM.collectMailTick({ ...base, devices: async () => [dev('a', bad(3))], send, now: NOW });
  assert.equal(r.sent, 1); assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['admin@x.kr']); assert.equal(sent[0].kind, 'storage-collect');
  // 발송 실패 — 커서를 옮기지 않고 다시 시도 시각
  CM._resetCollectMailForTest(); try { fs.rmSync(stateFile); } catch { /* */ }
  const fails = [];
  const sendFail = async (m) => { fails.push(m); return { ok: false, reason: 'SMTP 오류' }; };
  const warn = console.warn; console.warn = () => {};
  try {
    await CM.collectMailTick({ ...base, devices: async () => [dev('x', ok(1))], send: sendFail, now: NOW });
    await CM.collectMailTick({ ...base, devices: async () => [dev('x', bad(2))], send: sendFail, now: NOW });
    r = await CM.collectMailTick({ ...base, devices: async () => [dev('x', bad(3))], send: sendFail, now: NOW });
    assert.equal(r.sent, 0); assert.ok(r.retryAt > NOW);
    r = await CM.collectMailTick({ ...base, devices: async () => [dev('x', bad(3))], send, now: NOW + 1_000 });
    assert.equal(r.sent, 1, '다음 시도에 같은 사건을 보낸다(커서가 남아 있었다)');
  } finally { console.warn = warn; }
  // 정책(받는 사람 없음) — 커서를 옮긴다(나중에 켰을 때 쏟지 않게)
  CM._resetCollectMailForTest(); try { fs.rmSync(stateFile); } catch { /* */ }
  const none = { ...base, baseTo: () => [] };
  await CM.collectMailTick({ ...none, devices: async () => [dev('y', ok(1))], send, now: NOW });
  await CM.collectMailTick({ ...none, devices: async () => [dev('y', bad(2))], send, now: NOW });
  r = await CM.collectMailTick({ ...none, devices: async () => [dev('y', bad(3))], send, now: NOW });
  assert.equal(r.policy, 'no-recipients');
  r = await CM.collectMailTick({ ...base, devices: async () => [dev('y', bad(4))], send, now: NOW });
  assert.equal(r.events, 0, '정책상 못 보낸 사건은 이미 알린 것으로 친다');
  const n0 = sent.length;
  r = await CM.collectMailTick({ ...base, devices: async () => [dev('y', ok(5))], send, now: NOW });
  assert.equal(sent.length, n0, '실패 메일을 받은 적 없으니 회복 메일도 없다(5축 점검 #11)');
  // 데모 — 보내지 않고 커서는 옮긴다
  CM._resetCollectMailForTest(); try { fs.rmSync(stateFile); } catch { /* */ }
  const before = sent.length;
  await CM.collectMailTick({ ...base, mock: true, devices: async () => [dev('z', ok(1))], send, now: NOW });
  await CM.collectMailTick({ ...base, mock: true, devices: async () => [dev('z', bad(2))], send, now: NOW });
  r = await CM.collectMailTick({ ...base, mock: true, devices: async () => [dev('z', bad(3))], send, now: NOW });
  assert.equal(sent.length, before); assert.equal(r.policy, 'demo');
  // 이 기능을 꺼 두면 settings-off(커서는 옮긴다)
  CM._resetCollectMailForTest(); try { fs.rmSync(stateFile); } catch { /* */ }
  CM.saveCollectMailSettings({ enabled: false });
  await CM.collectMailTick({ ...base, devices: async () => [dev('q', ok(1))], send, now: NOW });
  await CM.collectMailTick({ ...base, devices: async () => [dev('q', bad(2))], send, now: NOW });
  r = await CM.collectMailTick({ ...base, devices: async () => [dev('q', bad(3))], send, now: NOW });
  assert.equal(r.policy, 'settings-off');
  CM.saveCollectMailSettings({ enabled: true });
  // 등록부를 못 읽으면 상태를 지우지 않는다
  r = await CM.collectMailTick({ ...base, devices: async () => null, send, now: NOW });
  assert.equal(r.skipped, 'registry-unreadable');
  void seq;
});
test('⑤ 다시 시도 대기 · 회복 메일 재시도는 실패 시작 시각을 남긴다 · 회복 메일 끔', async () => {
  CM._resetCollectMailForTest();
  try { fs.rmSync(path.join(tmp, 'storage-collect-mail-state.json')); } catch { /* */ }
  const sent = []; let fail = false;
  const send = async (m) => { sent.push(m); return fail ? { ok: false, reason: 'x' } : { ok: true }; };
  const base = { linkDown: async () => new Set(), baseTo: () => ['admin@x.kr'], mock: false };
  const warn = console.warn; console.warn = () => {};
  try {
    await CM.collectMailTick({ ...base, force: true, devices: async () => [dev('r', ok(1))], send, now: NOW });
    await CM.collectMailTick({ ...base, force: true, devices: async () => [dev('r', bad(2))], send, now: NOW });
    await CM.collectMailTick({ ...base, force: true, devices: async () => [dev('r', bad(3))], send, now: NOW });
    assert.equal(sent.length, 1);
    fail = true;
    let r = await CM.collectMailTick({ ...base, force: true, devices: async () => [dev('r', ok(4))], send, now: NOW });
    assert.ok(r.retryAt > NOW);
    r = await CM.collectMailTick({ ...base, devices: async () => [dev('r', ok(4))], send, now: NOW + 1_000 });
    assert.equal(r.skipped, 'retry-wait', '다시 시도 시각 전에는 돌지 않는다');
    fail = false;
    r = await CM.collectMailTick({ ...base, devices: async () => [dev('r', ok(4))], send, now: NOW + CM.MAIL_RETRY_MS + 1 });
    assert.equal(r.sent, 1);
    assert.match(sent.at(-1).text, /\[회복\]/);
    assert.match(sent.at(-1).text, /실패가 시작된 때/, '다시 보낸 회복 메일에도 실패 시작 시각(5축 점검 #10)');
    // 회복 메일 끔 — 회복은 보내지 않는다
    CM.saveCollectMailSettings({ recovery: false });
    await CM.collectMailTick({ ...base, force: true, devices: async () => [dev('r', bad(5))], send, now: NOW });
    await CM.collectMailTick({ ...base, force: true, devices: async () => [dev('r', bad(6))], send, now: NOW });
    const n0 = sent.length;
    await CM.collectMailTick({ ...base, force: true, devices: async () => [dev('r', ok(7))], send, now: NOW });
    assert.equal(sent.length, n0);
    CM.saveCollectMailSettings({ recovery: true });
  } finally { console.warn = warn; }
});
test('⑤ 끊김 메일이 실제로 나가는 설정일 때만 수집 실패 메일을 뺀다(5축 점검 #4)', () => {
  const s = bare('storage/collectMail.js');
  const fn = s.slice(s.indexOf('async function linkDownIds'), s.indexOf('export function startStorageCollectMail'));
  assert.match(fn, /link\.measuring === false \|\| link\.kindOn === false \|\| link\.alertsDown === false\) return new Set\(\)/);
  assert.match(fn, /if \(!cfg\?\.enabled \|\| \(cfg\.kinds \|\| \{\}\)\['svc-status'\]\?\.enabled === false\) return new Set\(\)/);
});
test('⑤ 엣지 노드에서는 돌지 않는다 · 기동하지 않는다', () => {
  const s = bare('storage/collectMail.js');
  assert.match(s, /if \(!deps\.force && isEdgeNode\(\)\) return \{ skipped: 'edge' \}/);
  assert.match(s, /export function startStorageCollectMail\(\) \{\n  if \(isEdgeNode\(\)\) return null;/);
});

/* ───────────── ⑥ 설정 ───────────── */
test('⑥ 설정 — 기본값 · 빈 칸 유지 · 형식 오류 · 상한 · 범위', () => {
  CM._resetCollectMailForTest();
  const d = CM.loadCollectMailSettings();
  assert.deepEqual(d, { enabled: true, after: 2, recovery: true, includeAdmin: true, to: [] });
  let s = CM.saveCollectMailSettings({ after: 5, to: 'a@x.kr, b@x.kr' });
  assert.equal(s.after, 5); assert.deepEqual(s.to, ['a@x.kr', 'b@x.kr']);
  s = CM.saveCollectMailSettings({ after: '', enabled: false });
  assert.equal(s.after, 5, "빈 칸은 현재 값 유지(Number('')===0 함정)"); assert.equal(s.enabled, false);
  assert.equal(CM.saveCollectMailSettings({ after: 99 }).after, 10, '상한으로 자른다');
  assert.throws(() => CM.saveCollectMailSettings({ to: 'not-an-email' }), (e) => e.status === 400 && e.field === 'to');
  assert.throws(() => CM.saveCollectMailSettings({ to: Array.from({ length: CM.TO_MAX + 1 }, (_, i) => `u${i}@x.kr`) }), (e) => e.status === 400);
  CM._resetCollectMailForTest();
  assert.equal(CM.loadCollectMailSettings().after, 10, '디스크에서 다시 읽는다');
});
test('⑥ 손상 파일은 보존하고 기본값 — 확정 전에는 저장 409', () => {
  const f = path.join(tmp, 'storage-collect-mail.json');
  fs.writeFileSync(f, '{bad');
  CM._resetCollectMailForTest();
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(CM.loadCollectMailSettings().enabled, true);
    assert.ok(CM.collectMailSettingsLoadError(), '로드 오류 표지');
    assert.ok(CM.collectMailWriteRefusal(), '저장 거절');
    assert.throws(() => CM.saveCollectMailSettings({ after: 3 }), (e) => e.status === 409);
    assert.ok(fs.readdirSync(tmp).some((n) => n.startsWith('storage-collect-mail.json.corrupt.')), '원본 보존');
  } finally { console.warn = warn; }
});

/* ───────────── ⑦ 배선 ───────────── */
test('⑦ 메일 종류 · 기동 목록 · 상태 파일 · 라우트 게이트', async () => {
  const { KINDS } = await import('../src/mail/kinds.js');
  assert.ok(KINDS.some((k) => k.id === 'storage-collect'));
  const idx = bare('index.js');
  assert.match(idx, /import \{ startStorageCollectMail \} from '\.\/storage\/collectMail\.js'/);
  assert.match(idx, /startStorageCollectMail,/);
  const { RUNTIME_STATE_NAMES, isRuntimeStateFile } = await import('../src/backup/service.js');
  assert.ok(RUNTIME_STATE_NAMES.has('storage-collect-mail-state.json'));
  assert.ok(isRuntimeStateFile('storage-collect-mail-state.json'));
  assert.ok(!isRuntimeStateFile('storage-collect-mail.json'), '설정 파일은 백업 · 변경 감시 대상');
  const r = bare('routes/api/storageMon.js');
  assert.match(r, /api\.get\('\/tools\/storage\/collect-mail', adminOnly, fullScopeOnly,/);
  assert.match(r, /api\.put\('\/tools\/storage\/collect-mail', adminOnly, fullScopeOnly,/);
  assert.match(r, /collectMailWriteRefusal\(\); if \(ref\) return res\.status\(409\)/);
  assert.match(r, /logAudit\(\{ user: req\.user\?\.username, action: '스토리지 수집 실패 메일 설정 변경'/);
});

/* ───────────── ⑧ 엣지 실효 수집 주기(1차 전량 시험에서 찾은 결함) ───────────── */
test('⑧ 엣지가 portal.env 로 잡은 수집 주기를 중앙이 알고 낡음을 잰다 — 모르면 중앙 기본 10분으로 재서 1시간 주기 엣지가 늘 수집 멈춤이었다', async () => {
  const SE = await import('../src/central/storageEdge.js');
  assert.equal(SE.cleanEdgePollMs(3_600_000), 3_600_000);
  assert.equal(SE.cleanEdgePollMs('600000'), 600_000, '문자열 수치는 수로');
  for (const bad of [null, '', 0, -1, 59_999, 24 * HOUR + 1, 'x', {}, [], Infinity]) assert.equal(SE.cleanEdgePollMs(bad), null, `거절: ${String(bad)}`);
  SE.saveEdgeStorage('Edge-PL', [{ deviceId: 'pl-x', ok: true, collectedAt: NOW }], {}, { pollMs: 3_600_000 });
  assert.equal(SE.edgeStoragePollMsOf('edge-pl'), 3_600_000, '대소문자만 다른 이름도 같은 엣지');
  SE.saveEdgeStorage('Edge-PL', [{ deviceId: 'pl-x', ok: true, collectedAt: NOW }], {}, {});
  assert.equal(SE.edgeStoragePollMsOf('Edge-PL'), 3_600_000, '옛 엣지(값 없음)는 직전 값을 지우지 않는다');
  SE.saveEdgeStorage('Edge-PL', [{ deviceId: 'pl-x', ok: true, collectedAt: NOW }], {}, { pollMs: 'oops' });
  assert.equal(SE.edgeStoragePollMsOf('Edge-PL'), 3_600_000, '이상한 값은 버리고 직전 값');
  assert.equal(SE.edgeStoragePollMsOf('nobody'), null);
  const s = bare('routes/api/storageMon.js');
  const fn = s.slice(s.indexOf('export function devicePollMsByAgent'), s.indexOf('async function storageLinkFor'));
  assert.ok(fn.indexOf('edgeStoragePollMsOf(agent)') > -1 && fn.indexOf('edgeStoragePollMsOf(agent)') < fn.indexOf('intervalsForAgent(agent)'), '엣지 실효 값이 중앙 지정보다 먼저');
  assert.match(bare('storage/push.js'), /const pollMs = runtimeIntervals\(\)\.pollMs;\n\s+const json = JSON\.stringify\(\{ agent: config\.agent\.name, devices, pollMs,/);
  assert.match(bare('routes/central/storageRoutes.js'), /saveEdgeStorage\(agent, devices, info, \{ pollMs: req\.body\?\.pollMs \}\)/);
});
test('⑧ 실효 주기를 알려 주지 않는 엣지(옛 판)는 옛 기본 1시간으로 본다 — 중앙 기본 10분으로 재면 매시간 수집 멈춤(5축 점검 #1)', async () => {
  const SM = await import('../src/routes/api/storageMon.js');
  assert.equal(SM.LEGACY_EDGE_POLL_MS, 60 * MIN);
  const { pollOf, envPoll } = SM.devicePollMsByAgent([{ id: 'x1', agent: 'old-edge' }, { id: 'x2', agent: '' }, { id: 'x3', agent: 'Edge-PL' }]);
  assert.equal(pollOf.get('old-edge'), 60 * MIN, '보고 없음 · 중앙 지정 없음 → 옛 기본');
  assert.equal(pollOf.get(''), envPoll, '중앙 직접은 중앙 실효 값');
  assert.equal(envPoll, 10 * MIN);
  assert.equal(pollOf.get('Edge-PL'), 60 * MIN, '⑧ 앞 시험에서 이 엣지가 알려 준 값');
  IV.saveIntervalConfig({ global: { pollMs: 15 * MIN }, agents: {} });
  try {
    assert.equal(SM.devicePollMsByAgent([{ id: 'x1', agent: 'old-edge' }]).pollOf.get('old-edge'), 15 * MIN, '중앙이 지정했으면 옛 엣지도 그 값을 적용한다');
  } finally { IV.saveIntervalConfig({ global: {}, agents: {} }); }
});
test('⑦ 데모 계정은 수집 실패 메일 설정을 읽지 못한다(받는 사람 · 관리자 주소 — 5축 점검 #2)', async () => {
  const s = bare('auth/demoGuest.js');
  assert.match(s, /'\/api\/tools\/storage\/collect-mail',/);
});
