import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 지정 파일 · DB 를 쓴다
/**
 * vmNature380.test.js — v3.80 실제 OS · VM 성격 수동 지정(설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06 '모두 제안대로').
 *   N1 판정 한 벌(vmNature.decideNature · natureOfVm) — 양방향 · 고유 ID 규칙
 *   N2 저장(natureManual) — 판 · 여러 건 원자성 · 사유 필수 · 못 읽음 503 + 직전 목록 유지 · 손상 · 같은 열쇠 두 번 · 세대(밖에서 고친 파일)
 *   N3 세 집계(Summary 합계 · VM 목록 · 점검 카드)가 같은 어플라이언스 수 · 일반 VM 으로 지정한 VM 은 경고에 · 칩 'manual' · generalStatus · noKey
 *   N4 라우트 — 관리자 · 조회 밖 404 → 쓰기 밖 403(하나라도 걸리면 무변경) · 고유 ID 없음 400 · 판 409 · 감사 · 저장 즉시 반영(응답 캐시 세대) · 엣지 409
 *   N5 지정 목록 — 범위 · 관리자 판본 · 상태(정리 대상 · 다시 확인 · 모름) · 다시 확인함
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const DIR = process.env.CONFIG_DIR;
Object.assign(process.env, { DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'mock', API_RATE_DISABLED: 'true' });
delete process.env.CENTRAL_URL;

const H = 3_600_000; const DAY = 24 * H;
const NOW = Math.floor(Date.now() / H) * H;   // 정시 경계(docs/rules/common.md)
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-1', name: 'Seoul', host: '127.0.0.1' }, { id: 'vc-2', name: 'Warsaw', host: '127.0.0.1' }, { id: 'vc-3', name: 'Rest', host: '127.0.0.1' }] }));

const express = (await import('express')).default;
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const { store } = await import('../src/store.js');
const { config } = await import('../src/config.js');
const { normalizeGos } = await import('../src/inventory/guestDetail.js');
const { decideNature, natureOfVm, natureUuidOf, natureKey } = await import('../src/inventory/vmNature.js');
const NM = await import('../src/inventory/natureManual.js');
const { buildOsActual, buildOsActualVms } = await import('../src/inventory/osActual.js');
const { buildOsProbe } = await import('../src/inventory/osProbe.js');
const { natureRows, majorChanged } = await import('../src/inventory/natureView.js');
const { osDb } = await import('../src/inventory/osDb.js');
const { listAudit } = await import('../src/audit.js');
const { hasVisibleText, hasControlChar } = await import('../src/util/visibleText.js');
const WEB_VT = await import('../../web/src/visibleText.js');   // 웹 한 벌(번들 경계 — 같은 입력으로 대조 · 디버깅 1회차)
const { dayKey } = await import('../src/util/dayKey.js');
const { makeWatchedJsonFile } = await import('../src/util/watchedJsonFile.js');

const D = (distroName, distroVersion, prettyName) => ({ familyName: 'Linux', distroName, distroVersion, prettyName, architecture: 'X86', bitness: '64' });
const C7 = D('CentOS Linux', '7', 'CentOS Linux 7 (Core)');
const U20 = D('Ubuntu', '20.04', 'Ubuntu 20.04.6 LTS');
const R94 = D('Rocky Linux', '9.4', 'Rocky Linux 9.4 (Blue Onyx)');
const gos = (d, vapp = null) => normalizeGos({ at: NOW - H, asked: true, parse: 'ok', detailed: d, vapp });
const PROD = { name: 'Fancy Proxy', vendor: 'Acme', version: '3.1' };
const vm = (id, vc, name, d, more = {}) => ({ id, vcenterId: vc, name, instanceUuid: `uu-${id.replace(/[^a-z0-9]/gi, '')}`, powerState: 'POWERED_ON', template: false,
  guestOS: 'CentOS 7 (64-bit)', cpuCount: 2, memMB: 4096, storageGB: 40, toolsStatus: 'RUNNING', toolsVersion: 12352, toolsRunningStatus: 'guestToolsRunning', gos: gos(d, more.vapp || null), ...more });
const VMS = () => [
  vm('vc-1:a', 'vc-1', 'sec-proxy-01', C7),                         // 제품 정보 없음 — 어플라이언스로 지정할 대상
  vm('vc-1:b', 'vc-1', 'sec-proxy-02', C7),
  vm('vc-1:c', 'vc-1', 'web-ubuntu-031', U20, { vapp: PROD, guestOS: 'Ubuntu Linux (64-bit)' }),   // 제품 정보 있음 — 일반 VM 으로 지정할 대상
  vm('vc-1:d', 'vc-1', 'nouuid-01', C7, { instanceUuid: '' }),     // 고유 ID 없음
  vm('vc-2:e', 'vc-2', 'erp-batch-11', C7),                          // 다른 법인
  vm('vc-2:f', 'vc-2', 'rocky-01', R94, { guestOS: 'Rocky Linux (64-bit)' }),
  vm('vc-3:g', 'vc-3', 'rest-vm', C7),                               // REST 로 받는 vCenter
];
let snapSeq = 0;
const SNAP = () => ({
  generatedAt: new Date(NOW + (snapSeq += 1)).toISOString(), source: 'mock',   // 스냅샷마다 시각이 다르다(실제 수집처럼 — 응답 캐시 열쇠)
  vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected' }, { id: 'vc-2', name: 'Warsaw', status: 'connected' }, { id: 'vc-3', name: 'Rest', status: 'connected', collectMethod: 'rest' }],
  hosts: [{ id: 'h1', vcenterId: 'vc-1', name: 'esx1' }, { id: 'h2', vcenterId: 'vc-2', name: 'esx2' }], datastores: [], alarms: [], networks: [],
  vms: VMS(),
});
store.snapshot = SNAP();
const KEY_A = natureKey('vc-1', 'uu-vc1a'); const KEY_C = natureKey('vc-1', 'uu-vc1c');

const USERS = {
  fadm: { username: 'fadm', role: 'admin' },
  kim: { username: 'kim', role: 'admin' },
  sadm: { username: 'sadm', role: 'admin', scope: { vcenters: ['vc-1'] } },
  wadm: { username: 'wadm', role: 'admin', scope: { vcenters: ['vc-1', 'vc-2'], writeVcenters: ['vc-1'] } },
  rw2: { username: 'rw2', role: 'admin', scope: { vcenters: ['vc-1', 'vc-2'] } },
  view: { username: 'view', role: 'viewer' },
  op: { username: 'op', role: 'operator' },   // 도구(tools) 권한은 있고 관리자가 아님
};
const { api } = await import('../src/routes/api.js');
const app = express();
app.use(queryNormalizer());
app.use(express.json());
app.use((req, _res, next) => { if (req.headers['x-u']) req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', api);
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => res.status(Number(err?.status) || 500).json({ ok: false, error: 'internal error' }));
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const PORT = srv.address().port;
test.after(() => { srv.close(); });

function send(user, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method, headers: { 'x-u': user, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => { t += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, body: j }); });
    });
    req.setTimeout(20_000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data); req.end();
  });
}
const FILE = path.join(DIR, NM.NATURE_FILE_NAME);
function reset() { try { fs.rmSync(FILE, { recursive: true, force: true }); } catch { /* 없음 */ } NM._resetNaturesForTest(); store.snapshot = SNAP(); }
const revOf = (k) => { const e = NM.natureLookup().map.get(k); return e ? NM.natureRev(e) : null; };
const URL = '/api/tools/guest-os/nature';

// 시험 사이에 최상위 await 를 두지 않는다(tmpCleanup3188 ③) — 뒤 절에서 쓰는 모듈도 첫 시험 앞에서 불러 온다. 닫는 훅은 서버를 여는 자리 바로 뒤에 둔다(늦은 await 가 던져도 닫힌다).
const { scopedOsProbe } = await import('../src/routes/admin/opsSettings.js');

test('N1 판정 한 벌 — 자동 판정(제품 정보) · 수동 지정이 앞섬(양방향) · 모르는 성격은 없는 것 · 고유 ID 규칙', () => {
  assert.deepEqual([decideNature(null, null).appliance, decideNature(PROD, null).appliance], [false, true]);
  const a = decideNature(null, { nature: 'appliance', product: ' 보안 장비 ' });
  assert.deepEqual([a.appliance, a.auto, a.manual, a.same, a.product.name, a.product.manual], [true, 'general', 'appliance', false, '보안 장비', true]);
  const g = decideNature(PROD, { nature: 'general' });
  assert.deepEqual([g.appliance, g.auto, g.manual, g.same, g.product, g.autoProduct.name], [false, 'appliance', 'general', false, null, 'Fancy Proxy']);
  assert.equal(decideNature(PROD, { nature: 'appliance' }).same, true, '자동 판정과 같은 지정 — 정리 대상');
  assert.equal(decideNature(PROD, { nature: 'appliance' }).product.name, 'Fancy Proxy', '제품 이름을 적지 않으면 자동 판정의 제품');
  assert.equal(decideNature(null, { nature: 'system' }).manual, null, '모르는 성격은 지정이 없는 것');
  assert.equal(decideNature({ name: '', vendor: '' }, null).appliance, false, '빈 제품 정보는 어플라이언스가 아니다');
  assert.equal(natureUuidOf({ instanceUuid: 'vm:vc-1:a' }), null, '기록기 자리표시(vm:)');
  assert.equal(natureUuidOf({ instanceUuid: 'a b' }), null, '모양이 다른 고유 ID');
  assert.equal(natureUuidOf({ instanceUuid: ' 5001-ab ' }), '5001-ab');
  const m = new Map([[natureKey('vc-1', 'uu-1'), { nature: 'appliance' }]]);
  assert.equal(natureOfVm({ vcenterId: 'vc-1', instanceUuid: 'uu-1' }, null, m).appliance, true);
  assert.equal(natureOfVm({ vcenterId: 'vc-2', instanceUuid: 'uu-1' }, null, m).appliance, false, '열쇠에 vCenter 가 들어간다(다른 법인의 같은 uuid)');
  assert.equal(natureOfVm({ vcenterId: 'vc-1', instanceUuid: 'uu-1' }, null, null).appliance, false, '지정 목록을 넘기지 않으면 자동 판정만');
});

test('N2 저장 — 판 · 여러 건 원자성 · 사유 필수 · 되돌리기 · 다시 확인 · 같은 밀리초 판 · 상한', () => {
  reset();
  const T = (k, expectRev = null) => ({ vcenterId: 'vc-1', uuid: k, expectRev });
  assert.equal(NM.setNatures([T('uu-vc1a')], { nature: 'appliance', reason: '' }, 'fadm', NOW).status, 400, '사유 필수');
  assert.equal(NM.setNatures([T('uu-vc1a')], { nature: 'system', reason: 'x' }, 'fadm', NOW).status, 400);
  assert.equal(NM.setNatures([T('uu-vc1a'), T('uu-vc1a')], { nature: 'appliance', reason: 'x' }, 'fadm', NOW).status, 400, '같은 VM 두 번');
  let r = NM.setNatures([T('uu-vc1a'), T('uu-vc1b')], { nature: 'appliance', product: '보안 장비', reason: 'ISO 설치' }, 'fadm', NOW);
  assert.equal(r.ok, true); assert.equal(r.changed.length, 2);
  const rev = revOf(natureKey('vc-1', 'uu-vc1a'));
  assert.equal(rev, NOW);
  // 판이 다른 대상이 하나라도 있으면 아무것도 바꾸지 않는다
  r = NM.setNatures([T('uu-vc1a', rev), T('uu-vc1b', null)], { nature: 'general', reason: '바꿈' }, 'kim', NOW + 1);
  assert.deepEqual([r.status, r.code], [409, 'nature-changed']);
  assert.equal(NM.natureLookup().map.get(natureKey('vc-1', 'uu-vc1a')).nature, 'appliance', '409 는 무변경');
  // 같은 밀리초 · 시계가 뒤로 가도 판은 앞 판보다 크다(옛 화면의 판과 겹치지 않게)
  r = NM.setNatures([T('uu-vc1a', rev)], { nature: 'general', reason: '바꿈' }, 'kim', NOW);
  assert.equal(r.ok, true);
  assert.ok(revOf(natureKey('vc-1', 'uu-vc1a')) > rev, '같은 시각에 다시 써도 판이 오른다');
  // 다시 확인 — 없는 지정 · 옛 판은 409 · 지정은 그대로 두고 확인 날짜만
  const rv = revOf(natureKey('vc-1', 'uu-vc1b'));
  assert.equal(NM.reviewNatures([T('uu-vc1z', 5)], 'kim', NOW + 5).status, 409, '없는 지정');
  assert.equal(NM.reviewNatures([T('uu-vc1b', rv - 1)], 'kim', NOW + 5).status, 409, '옛 판');
  r = NM.reviewNatures([T('uu-vc1b', rv)], 'kim', NOW + 5 * DAY);
  assert.equal(r.ok, true);
  const eb = NM.natureLookup().map.get(natureKey('vc-1', 'uu-vc1b'));
  assert.deepEqual([eb.nature, eb.by, eb.reviewedBy, eb.reviewedAt], ['appliance', 'fadm', 'kim', NOW + 5 * DAY]);
  // 되돌리기(auto) — 지운다 · 없던 것은 바꾼 것 없음
  r = NM.setNatures([T('uu-vc1b', NM.natureRev(eb)), T('uu-vc1q', null)], { nature: 'auto' }, 'kim', NOW + 6 * DAY);
  assert.equal(r.ok, true); assert.equal(r.changed.length, 1);
  assert.equal(NM.natureLookup().map.has(natureKey('vc-1', 'uu-vc1b')), false);
  // 파일 모양 — 손으로 읽는 파일 · 백업 대상(*.json)
  const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  assert.ok(Array.isArray(j.items) && j.items.length === 1 && j.items[0].reason === '바꿈');
});

test('N2b 못 읽음 · 손상 · 같은 열쇠 두 번 · 밖에서 고친 파일의 세대', () => {
  reset();
  NM._setNaturesRacyMsForTest(0);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: '사유' }, 'fadm', NOW).ok, true);
  const g0 = NM.natureGeneration();
  // 밖에서 고친 파일(복원 · 손으로) — 세대가 오르고 판정이 따라온다
  const e = JSON.parse(fs.readFileSync(FILE, 'utf8')).items[0];
  fs.writeFileSync(FILE, JSON.stringify({ items: [{ ...e, nature: 'general' }, { ...e, nature: 'appliance', reason: '두 번째' }] }));
  const t = new Date(Date.now() - 10_000); fs.utimesSync(FILE, t, t);
  assert.ok(NM.natureGeneration() > g0, '밖에서 고친 파일');
  assert.equal(NM.natureLookup().map.get(KEY_A).nature, 'general', '같은 열쇠가 두 번이면 앞의 것');
  assert.equal(NM.natureLookup().map.size, 1);
  // 못 읽음(읽기 오류 — 디렉터리) — 지정 없음이 아니다: 직전 목록을 이어 쓰고 쓰기는 503
  fs.rmSync(FILE); fs.mkdirSync(FILE);
  NM._resetNaturesForTest();
  assert.equal(NM.natureLookup().unreadable, true);
  let r = NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'appliance', reason: 's' }, 'fadm', NOW);
  assert.deepEqual([r.status, r.code], [503, 'natureUnreadable']);
  fs.rmSync(FILE, { recursive: true });
  // 손상 — 보존하고 빈 목록
  fs.writeFileSync(FILE, '{ "items": [ 깨짐');
  NM._resetNaturesForTest();
  assert.equal(NM.natureLookup().map.size, 0);
  assert.ok(fs.readdirSync(DIR).some((f) => f.startsWith(`${NM.NATURE_FILE_NAME}.corrupt`)), '손상 원본을 보존');
  r = NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'appliance', reason: 's' }, 'fadm', NOW);
  assert.equal(r.ok, true, '손상은 보존 뒤 빈 목록에서 쓸 수 있다');
  NM._setNaturesRacyMsForTest();
});

test('N3 세 집계가 같은 판정 — 어플라이언스 수 · 일반 VM 으로 지정한 VM 은 경고에 · 칩 manual · generalStatus · noKey · 관리자 판본', () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }, { vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'appliance', reason: '보안 장비' }, 'fadm', NOW).ok, true);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1c', expectRev: null }], { nature: 'general', reason: 'OVA 웹 서버' }, 'fadm', NOW + 1).ok, true);
  const natures = NM.natureLookup().map;
  const snap = SNAP();
  const vcs = snap.vcenters.filter((v) => v.id !== 'vc-3');
  const vms = snap.vms.filter((v) => v.vcenterId !== 'vc-3');
  const sum = buildOsActual(vms, vcs, { now: NOW, natures });
  const list = buildOsActualVms(vms, vcs, { now: NOW, natures, manualDetail: true });
  const probe = buildOsProbe(vms, vcs, [], { now: NOW, natures });
  const sumNo = buildOsActual(vms, vcs, { now: NOW });
  assert.equal(sumNo.support.appliance, 1, '지정 전 — 제품 정보 VM 하나');
  assert.equal(sum.support.appliance, 2, '어플라이언스로 지정 2 · 일반 VM 으로 지정 1(제품 정보 VM)');
  assert.deepEqual(sum.support.manual, { appliance: 2, general: 1 });
  assert.equal(probe.classify.summary.appliance, sum.support.appliance, '점검 카드 = Summary');
  assert.deepEqual(probe.natureManual, { appliance: 2, general: 1 });
  assert.equal(list.items.filter((r) => r.nature === 'appliance').length, sum.support.appliance, 'VM 목록 = Summary');
  // 일반 VM 으로 지정한 Ubuntu 20.04 — 지원 상태 경고에 든다 · CentOS 7 두 대는 '제조사 관리'
  const c = list.items.find((r) => r.name === 'web-ubuntu-031');
  assert.deepEqual([c.nature, c.manual, c.auto, c.autoProduct.name, c.manualBy, c.manualReason], ['general', 'general', 'appliance', 'Fancy Proxy', 'fadm', 'OVA 웹 서버']);
  assert.notEqual(c.status, 'vendor');
  const a = list.items.find((r) => r.name === 'sec-proxy-01');
  assert.deepEqual([a.status, a.nature, a.manual, a.generalStatus], ['vendor', 'appliance', 'appliance', 'ended'], '어플라이언스도 일반 VM 이라면의 상태(미리 보기)');
  assert.equal(a.manualRev, NOW);
  assert.equal(sum.support.ended, sumNo.support.ended - 2, '어플라이언스로 지정한 CentOS 7 두 대는 지원 종료 경고에서 빠진다');
  // 칩 manual · noKey · 관리자 판본이 아니면 지정자 · 사유 없음
  assert.deepEqual(buildOsActualVms(vms, vcs, { now: NOW, natures, chip: 'manual' }).items.map((r) => r.name).sort(), ['sec-proxy-01', 'sec-proxy-02', 'web-ubuntu-031']);
  assert.equal(list.counts.manual, 3);
  assert.equal(list.items.find((r) => r.name === 'nouuid-01').noKey, true);
  assert.equal(list.items.find((r) => r.name === 'erp-batch-11').noKey, undefined);
  const plain = buildOsActualVms(vms, vcs, { now: NOW, natures });
  assert.equal(Object.hasOwn(plain.items.find((r) => r.name === 'web-ubuntu-031'), 'manualBy'), false);
  // REST 로 받는 vCenter 의 VM 은 지정할 수 없다(고유 ID 를 믿을 수 없다)
  const restList = buildOsActualVms(snap.vms, snap.vcenters, { now: NOW, natures });
  assert.equal(restList.items.find((r) => r.name === 'rest-vm')?.noKey, true);
});

test('N4 라우트 — 관리자만 · 조회 밖 404 → 쓰기 밖 403(무변경) · 고유 ID 없음 400 · 판 409 · 감사 · 저장 즉시 반영', async () => {
  reset();
  const t = (vmId, expectRev = null) => ({ vcenterId: vmId.split(':')[0], vmId, expectRev });
  const before = await send('fadm', 'GET', '/api/tools/guest-os/actual-vms');
  assert.equal(before.status, 200);
  assert.equal(before.body.canDesignate, true);
  assert.equal(before.body.items.find((r) => r.name === 'sec-proxy-01').nature, 'general');
  // 역할
  assert.equal((await send('view', 'PUT', URL, { nature: 'appliance', reason: 'x', targets: [t('vc-1:a')] })).status, 403);
  assert.equal((await send('op', 'PUT', URL, { nature: 'appliance', reason: 'x', targets: [t('vc-1:a')] })).status, 403, '운영자는 지정하지 못한다(결정 ②)');
  assert.equal((await send('op', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: 1 }] })).status, 403);
  // 조회 밖(sadm 은 vc-1 만) — 섞어 보내도 404 · 무변경
  let r = await send('sadm', 'PUT', URL, { nature: 'appliance', reason: 'x', targets: [t('vc-1:a'), t('vc-2:e')] });
  assert.equal(r.status, 404); assert.equal(NM.natureLookup().map.size, 0);
  // 쓰기 밖(wadm 은 vc-2 를 조회만) — 403 · 무변경
  r = await send('wadm', 'PUT', URL, { nature: 'appliance', reason: 'x', targets: [t('vc-1:a'), t('vc-2:e')] });
  assert.equal(r.status, 403); assert.equal(NM.natureLookup().map.size, 0);
  // 고유 ID 없음 — 400 no-key · 무변경
  r = await send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'x', targets: [t('vc-1:a'), t('vc-1:d')] });
  assert.deepEqual([r.status, r.body.code], [400, 'no-key']); assert.equal(NM.natureLookup().map.size, 0);
  // 모양 — 사유 · 성격 · 판
  assert.equal((await send('fadm', 'PUT', URL, { nature: 'appliance', reason: '', targets: [t('vc-1:a')] })).status, 400);
  assert.equal((await send('fadm', 'PUT', URL, { nature: 'x', reason: 'r', targets: [t('vc-1:a')] })).status, 400);
  assert.equal((await send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:a' }] })).status, 400, 'expectRev 없음');
  assert.equal((await send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [] })).status, 400);
  // 정상 — 두 대 · 감사 두 줄
  const audit0 = listAudit({ limit: 500 }).items.filter((a) => a.action === 'os.nature').length;
  r = await send('fadm', 'PUT', URL, { nature: 'appliance', product: '보안 장비', reason: 'ISO 로 설치', targets: [t('vc-1:a'), t('vc-1:b')] });
  assert.equal(r.status, 200); assert.equal(r.body.changed, 2);
  const lines = listAudit({ limit: 500 }).items.filter((a) => a.action === 'os.nature');
  assert.equal(lines.length - audit0, 2, '감사는 VM 마다 한 줄');
  assert.match(lines.map((l) => l.detail).join('\n'), /성격 지정 어플라이언스\(보안 장비\)\(여러 건 2건 중 1\) · 사유: ISO 로 설치/);
  // 저장 즉시 반영 — 같은 스냅샷의 응답 캐시가 옛 판정을 주지 않는다(genKey)
  const after = await send('fadm', 'GET', '/api/tools/guest-os/actual-vms');
  const row = after.body.items.find((x) => x.name === 'sec-proxy-01');
  assert.deepEqual([row.nature, row.manual, row.product.name], ['appliance', 'appliance', '보안 장비']);
  const sumR = await send('fadm', 'GET', '/api/summary/os-actual');
  assert.equal(sumR.body.support.manual.appliance, 2);
  // 판 — 옛 판(null)으로 다시 보내면 409 · 무변경
  r = await send('kim', 'PUT', URL, { nature: 'general', reason: 'r', targets: [t('vc-1:a', null)] });
  assert.deepEqual([r.status, r.body.code], [409, 'nature-changed']);
  assert.equal(NM.natureLookup().map.get(KEY_A).nature, 'appliance');
  // 쓰기 범위 밖 줄은 ro(관리자 · 화면이 고르기를 잠근다) — 응답 캐시가 쓰기 범위가 다른 계정끼리 섞이지 않는다
  const w = await send('wadm', 'GET', '/api/tools/guest-os/actual-vms');
  assert.equal(w.body.items.find((x) => x.name === 'erp-batch-11').ro, true);
  const rw = await send('rw2', 'GET', '/api/tools/guest-os/actual-vms');
  assert.equal(rw.body.items.find((x) => x.name === 'erp-batch-11').ro, undefined, '같은 조회 범위 · 다른 쓰기 범위');
  // 관리자 판본이 아니면 지정자 · 사유 · 고르기 없음
  const v = await send('op', 'GET', '/api/tools/guest-os/actual-vms');
  assert.equal(v.body.canDesignate, false);
  assert.equal(Object.hasOwn(v.body.items.find((x) => x.name === 'sec-proxy-01'), 'manualBy'), false);
  // 엣지 포탈 — 지정은 중앙에서만
  const prev = { ...config.agent };
  config.agent.centralUrl = 'https://central.example'; config.agent.centralToken = 't';
  try {
    r = await send('fadm', 'PUT', URL, { nature: 'general', reason: 'r', targets: [t('vc-1:a', revOf(KEY_A))] });
    assert.deepEqual([r.status, r.body.code], [409, 'central-only']);
  } finally { config.agent.centralUrl = prev.centralUrl; config.agent.centralToken = prev.centralToken; }
});

test('N5 지정 목록 — 범위 · 관리자 판본 · 상태(정리 대상 · 다시 확인 · 모름) · 되돌리기(VM 없음) · 다시 확인함', async () => {
  reset();
  const set = (k, nature, at, vc = 'vc-1') => assert.equal(NM.setNatures([{ vcenterId: vc, uuid: k, expectRev: null, vmName: k }], { nature, reason: `사유 ${k}` }, 'kim', at).ok, true);
  // 시각 순서대로 지정한다(판은 이 프로세스가 낸 마지막 판보다 크게 적힌다 — 시계가 앞으로 가는 실제 순서)
  set('uu-vc1a', 'appliance', NOW - 400 * DAY);   // 1년 넘음 → 다시 확인
  set('uu-vc2f', 'appliance', NOW - 10 * DAY, 'vc-2');   // 지정 뒤 OS 주 버전이 바뀜 → 다시 확인
  set('uu-vc1c', 'appliance', NOW - DAY);         // 제품 정보가 있는 VM 을 어플라이언스로 → 자동 판정과 같음 → 정리 대상
  set('uu-gone', 'appliance', NOW - DAY + 1);     // VM 이 없음(vc-1 은 다 읽음) → 정리 대상
  set('uu-vc2e', 'general', NOW - DAY + 2, 'vc-2');   // 다른 법인
  // 변경 이력 — 지정 뒤 Rocky 8 → 9(주 버전), 지정 전의 바뀜은 세지 않는다
  const x = osDb();
  const ins = x.db.prepare('INSERT INTO vm_os_change (vc, vkey, src, vm_id, vm_name, at, prev_at, from_text, to_text, from_label, to_label) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  ins.run('vc-2', 'uu-vc2f', 'tools', 'vc-2:f', 'rocky-01', NOW - 2 * DAY, NOW - 3 * DAY, 'Rocky Linux 8.9', 'Rocky Linux 9.4', 'rocky|8.9|', 'rocky|9.4|');
  ins.run('vc-1', 'uu-vc1c', 'tools', 'vc-1:c', 'web', NOW - 30 * DAY, NOW - 31 * DAY, 'Ubuntu 18.04', 'Ubuntu 20.04', 'ubuntu|18.04 LTS|', 'ubuntu|20.04 LTS|');
  let r = await send('fadm', 'GET', URL);
  assert.equal(r.status, 200);
  const by = (u) => r.body.rows.find((x) => x.uuid === u);
  assert.deepEqual([by('uu-vc1a').state, by('uu-vc1a').why], ['review', ['old']]);
  assert.deepEqual([by('uu-vc1c').state, by('uu-vc1c').why], ['cleanup', ['sameAsAuto']], '지정 전의 OS 바뀜은 세지 않는다');
  assert.deepEqual([by('uu-gone').state, by('uu-gone').why, by('uu-gone').present], ['cleanup', ['missing'], false]);
  assert.deepEqual([by('uu-vc2f').state, by('uu-vc2f').why, by('uu-vc2f').osChange.to], ['review', ['osChanged'], 'Rocky Linux 9.4']);
  assert.equal(by('uu-vc1a').reason, '사유 uu-vc1a'); assert.equal(by('uu-vc1a').by, 'kim');
  assert.equal(r.body.total, 5);
  assert.equal(r.body.rows[0].state, 'review', '다시 확인이 맨 앞');
  // 범위 · 관리자 판본
  const s = await send('sadm', 'GET', URL);
  assert.deepEqual(s.body.rows.map((x) => x.vcenterId).sort(), ['vc-1', 'vc-1', 'vc-1']);
  assert.equal(s.body.total, null, '범위 계정에는 전체 건수를 주지 않는다');
  assert.equal((await send('view', 'GET', URL)).status, 403, '도구 권한이 없으면 목록도 없다');
  const v = await send('op', 'GET', URL);
  assert.equal(Object.hasOwn(v.body.rows[0], 'reason'), false); assert.equal(Object.hasOwn(v.body.rows[0], 'by'), false);
  assert.equal(v.body.canDesignate, false);
  const w = await send('wadm', 'GET', URL);
  assert.equal(w.body.rows.find((x) => x.uuid === 'uu-vc2e').writable, false);
  // 다 읽지 못한 vCenter — VM 이 없어도 '없음' 으로 단정하지 않는다
  store.snapshot = { ...SNAP(), vcenters: SNAP().vcenters.map((vc) => (vc.id === 'vc-1' ? { ...vc, status: 'disconnected' } : vc)) };
  r = await send('fadm', 'GET', URL);
  assert.deepEqual([by('uu-gone').state, by('uu-gone').present], ['unknown', null]);
  store.snapshot = SNAP();
  // 되돌리기 — VM 이 없는 지정도(고유 ID 로) · 없는 지정은 404
  r = await send('fadm', 'PUT', URL, { nature: 'auto', targets: [{ vcenterId: 'vc-1', uuid: 'uu-gone', expectRev: revOf(natureKey('vc-1', 'uu-gone')) }] });
  assert.equal(r.status, 200); assert.equal(NM.natureLookup().map.has(natureKey('vc-1', 'uu-gone')), false);
  r = await send('fadm', 'PUT', URL, { nature: 'auto', targets: [{ vcenterId: 'vc-1', uuid: 'uu-nothing', expectRev: null }] });
  assert.equal(r.status, 404);
  // 고유 ID 로 지정(appliance)은 VM 이 있어야 한다
  r = await send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [{ vcenterId: 'vc-1', uuid: 'uu-gone', expectRev: null }] });
  assert.equal(r.status, 404);
  // 다시 확인함 — 판 필요 · 범위 · 확인 날짜만
  const rv = revOf(KEY_A);
  assert.equal((await send('fadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }] })).status, 400);
  assert.equal((await send('wadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-2', uuid: 'uu-vc2e', expectRev: revOf(natureKey('vc-2', 'uu-vc2e')) }] })).status, 403);
  assert.equal((await send('sadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-2', uuid: 'uu-vc2e', expectRev: revOf(natureKey('vc-2', 'uu-vc2e')) }] })).status, 404);
  r = await send('fadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: rv }] });
  assert.equal(r.status, 200);
  r = await send('fadm', 'GET', URL);
  assert.deepEqual([by('uu-vc1a').state, by('uu-vc1a').reviewedBy], ['ok', 'fadm'], '확인하면 1년 셈이 다시 시작된다');
  assert.equal(by('uu-vc1a').nature, 'appliance');
});

test('N5b 판정 열쇠의 종류 · 주 버전 비교 — 마이너 · 서비스 팩 · 패치는 지정을 낡게 하지 않는다', () => {
  assert.equal(majorChanged('rocky|9.4|', 'rocky|9.6|'), false);
  assert.equal(majorChanged('rocky|8.9|', 'rocky|9.4|'), true);
  assert.equal(majorChanged('centos|7|', 'rocky|9.4|'), true);
  assert.equal(majorChanged('sles|15 SP4|', 'sles|15 SP6|'), false);
  assert.equal(majorChanged('windows-server|2019|Standard', 'windows-server|2022|Standard'), true);
  assert.equal(majorChanged('?Kylin|10.1|', '?Kylin|10.3|'), false);
  assert.equal(majorChanged(null, 'rocky|9.4|'), false, '못 읽은 열쇠는 바뀜으로 보지 않는다');
  // 저장소를 못 여는 중 — '바뀌지 않음' 으로 말하지 않는다
  const rows = natureRows([{ vcenterId: 'vc-1', uuid: 'u1', nature: 'appliance', at: NOW, reviewedAt: null, reason: '', by: null }], {
    vmByKey: new Map(), rowsByVm: new Map(), scope: null, restVc: new Set(), latestOf: () => undefined, changesOf: () => undefined, now: NOW, admin: true, writable: null, vcNames: new Map() });
  assert.deepEqual([rows[0].osChangeUnread, rows[0].state, rows[0].present], [true, 'unknown', null]);
});

test('N2c 판 — 손으로 고친 파일의 미래 시각 하나가 다른 지정의 시각을 끌고 가지 않는다 · 그 VM 의 판보다는 크다', () => {
  reset();
  fs.writeFileSync(FILE, JSON.stringify({ items: [{ vcenterId: 'vc-1', uuid: 'uu-future', nature: 'appliance', reason: '손으로', at: NOW + 1000 * DAY }] }));
  NM._resetNaturesForTest();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  assert.equal(revOf(KEY_A), NOW, '다른 VM 의 미래 시각은 보지 않는다');
  const fut = revOf(natureKey('vc-1', 'uu-future'));
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-future', expectRev: fut }], { nature: 'general', reason: 'r' }, 'fadm', NOW + 1).ok, true);
  assert.ok(revOf(natureKey('vc-1', 'uu-future')) > fut, '그 VM 의 지금 판보다는 크다(옛 판 전제가 통과하지 않게)');
  assert.equal(NM.natureLookup().map.get(natureKey('vc-1', 'uu-future')).at, NOW + 1, '지정 시각은 지금 — 판을 따라 미래로 가지 않는다(반증 E 2회차 N3)');
  // 같은 밀리초에 지우고 다시 지정 — 판이 겹치지 않는다(ABA)
  const r0 = revOf(KEY_A);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: r0 }], { nature: 'auto' }, 'fadm', r0).ok, true);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', r0).ok, true);
  assert.notEqual(revOf(KEY_A), r0);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: r0 }], { nature: 'general', reason: 'r' }, 'kim', r0).status, 409, '옛 화면(지우기 전 판)의 전제는 새 지정을 통과하지 않는다');
});

/* ───────────── 5축 점검 · 반증 E 반영(v3.80 구현 2회차) ───────────── */
const R9 = (v) => D('Rocky Linux', `9.${v}`, `Rocky Linux 9.${v} (Blue Onyx)`);

test('F1(5축 H1 · 반증 A1) VM 목록의 성격 필터 — 일반 VM 만 · 어플라이언스 · 시스템 VM 만 이 실제로 거른다 · 칩 수 = Summary', () => {
  reset();
  const snap = SNAP();
  const vms = [...snap.vms.filter((v) => v.vcenterId === 'vc-1'), vm('vc-1:s', 'vc-1', 'vcls-01', C7, { cfg: { managedBy: { extensionKey: 'com.vmware.vcls', type: 'vCLS' } } })];
  const vcs = snap.vcenters.filter((v) => v.id === 'vc-1');
  for (const nature of ['general', 'special']) {
    const list = buildOsActualVms(vms, vcs, { now: NOW, nature });
    const sum = buildOsActual(vms, vcs, { now: NOW, nature });
    const want = nature === 'general' ? ['nouuid-01', 'sec-proxy-01', 'sec-proxy-02'] : ['vcls-01', 'web-ubuntu-031'];
    assert.deepEqual(list.items.map((r) => r.name).sort(), want, nature);
    assert.equal(list.counts.all, sum.vms, `${nature}: 칩 수 = Summary`);
  }
});

test('F2(5축 M2 · 반증 A5) 미리 보기는 서버 판정 함수로 — 다른 VM 의 최신 마이너 판정 변화까지(함대 효과)', async () => {
  reset();
  const base = SNAP();
  store.snapshot = { ...base, vms: [...base.vms.filter((x) => x.vcenterId === 'vc-2'),
    vm('vc-1:r1', 'vc-1', 'r99-a', R9(9), { guestOS: 'Rocky Linux (64-bit)' }), vm('vc-1:r2', 'vc-1', 'r99-b', R9(9), { guestOS: 'Rocky Linux (64-bit)' }), vm('vc-1:r3', 'vc-1', 'r99-c', R9(9), { guestOS: 'Rocky Linux (64-bit)' }),
    vm('vc-1:p1', 'vc-1', 'r910-p1', R9(10), { vapp: PROD, guestOS: 'Rocky Linux (64-bit)' }), vm('vc-1:p2', 'vc-1', 'r910-p2', R9(10), { vapp: PROD, guestOS: 'Rocky Linux (64-bit)' }),
  ] };
  const r = await send('fadm', 'POST', `${URL}/preview`, { nature: 'general', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:p1' }, { vcenterId: 'vc-1', vmId: 'vc-1:p2' }] });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.after.notLatestMinor - r.body.before.notLatestMinor, r.body.after.appliance - r.body.before.appliance], [3, -2], '9.10 두 대가 일반 VM 이 되면 9.9 세 대가 최신 마이너 아님(고른 줄 밖의 변화)');
  assert.equal(NM.natureLookup().map.size, 0, '미리 보기는 저장하지 않는다');
  assert.equal((await send('op', 'POST', `${URL}/preview`, { nature: 'general', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:p1' }] })).status, 403, '관리자만');
  assert.equal((await send('sadm', 'POST', `${URL}/preview`, { nature: 'general', targets: [{ vcenterId: 'vc-2', vmId: 'vc-2:e' }] })).status, 404, '조회 밖');
  assert.equal((await send('wadm', 'POST', `${URL}/preview`, { nature: 'general', targets: [{ vcenterId: 'vc-2', vmId: 'vc-2:e' }] })).status, 200, '쓰기 범위는 저장 때 본다');
  store.snapshot = SNAP();
});

test('F3(5축 M1 · 반증 A3 · C2) 지정 파일을 못 읽음 · 손상 — Summary · VM 목록 · 점검 카드 · 지정 목록이 표지를 싣는다(캐시에 남지 않는다)', async () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  let s = await send('fadm', 'GET', '/api/summary/os-actual');
  assert.equal(s.body.natureUnreadable, undefined);
  fs.rmSync(FILE); fs.mkdirSync(FILE); NM._resetNaturesForTest();
  s = await send('fadm', 'GET', '/api/summary/os-actual');
  assert.equal(s.body.natureUnreadable, true, '못 읽음 표지 — 같은 스냅샷의 캐시가 옛 응답을 주지 않는다');
  const av = (await send('fadm', 'GET', '/api/tools/guest-os/actual-vms')).body;
  assert.deepEqual([av.natureUnreadable, av.natureNeverRead], [true, true]);
  const pr = scopedOsProbe(USERS.fadm, store.get(), { now: NOW });
  assert.deepEqual([pr.natureUnreadable, pr.natureNeverRead], [true, true]);
  const gl = await send('fadm', 'GET', URL);
  assert.deepEqual([gl.body.unreadable, gl.body.neverRead], [true, true], '지정 목록도 — 빈 목록을 마지막으로 읽은 지정이라 하지 않는다');
  // 처음부터 못 읽음 — 지정 수는 모른다(0 이 아니다 · 3회차 화면 확인): 수를 싣지 않는다
  assert.deepEqual([s.body.natureReview, s.body.support.manual], [undefined, null], 'Summary — 다시 확인 줄 · 수동 지정 수 없음');
  assert.equal(av.natureTotal, undefined, 'VM 목록 칩 수 없음');
  assert.equal(pr.natureManual, null, '점검 카드 수 없음');
  assert.equal(gl.body.total, null, '지정 목록 전체 수 없음');
  assert.equal(s.body.natureNeverRead, true, '기동 뒤 한 번도 못 읽음 — 서버가 안다(5축 2회차 N6)');
  fs.rmSync(FILE, { recursive: true }); NM._resetNaturesForTest();   // 리더의 재읽기 간격(못 읽은 뒤 30초)이 지난 것으로 — 그 안의 쓰기는 503 이 맞다
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW + 2).ok, true);
  fs.rmSync(FILE); fs.mkdirSync(FILE);
  s = await send('fadm', 'GET', '/api/summary/os-actual');
  assert.deepEqual([s.body.natureUnreadable, s.body.natureNeverRead], [true, undefined], '읽은 적이 있으면 마지막으로 읽은 지정으로 센다');
  const av2 = (await send('fadm', 'GET', '/api/tools/guest-os/actual-vms')).body;
  assert.deepEqual([av2.natureUnreadable, av2.natureNeverRead, av2.natureTotal], [true, undefined, 1], '읽은 적이 있으면 마지막 목록의 수');
  assert.deepEqual(s.body.natureReview, { total: 1, old: 0, afterDays: 365 });
  assert.deepEqual([(await send('fadm', 'GET', URL)).body.unreadable, (await send('fadm', 'GET', URL)).body.neverRead], [true, undefined]);
  assert.equal(scopedOsProbe(USERS.fadm, store.get(), { now: NOW }).natureNeverRead, undefined);
  fs.rmSync(FILE, { recursive: true });
  fs.writeFileSync(FILE, '{ 깨짐'); NM._resetNaturesForTest();
  NM._setNaturesRacyMsForTest(0);   // 막 쓴 파일로 보지 않는다(쓰는 중인 파일은 손상으로 옮기지 않는다 — G2 · ctime 은 utimes 로 되돌릴 수 없다)
  assert.equal((await send('fadm', 'GET', '/api/summary/os-actual')).body.natureCorrupt, true, '손상 표지');
  NM._setNaturesRacyMsForTest();
  assert.equal((await send('fadm', 'GET', URL)).body.corrupt, true);
  NM._resetNaturesForTest();   // 재시작 — 원본은 .corrupt.* 로 옮겨져 이제 '없음' 이다
  assert.equal((await send('fadm', 'GET', '/api/summary/os-actual')).body.natureCorrupt, true, '재시작 뒤에도 보존 파일이 있으면 손상 표지(5축 2회차 N3)');
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW + 5).ok, true);
  // 디버깅 1회차: 손상 위에 저장해도 보존 파일이 남아 있는 동안 표지는 남는다(예전에는 저장이 표지를 지워 앞의 지정이 사라진 사실이 어디에도 남지 않았다) · 지우면 풀린다
  assert.equal((await send('fadm', 'GET', '/api/summary/os-actual')).body.natureCorrupt, true, '저장해도 보존 파일이 있으면 남는다');
  const dir = path.dirname(FILE);
  for (const n of fs.readdirSync(dir)) if (n.startsWith(`${path.basename(FILE)}.corrupt`)) fs.rmSync(path.join(dir, n), { recursive: true });
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: revOf(KEY_A) }], { nature: 'general', reason: 'r' }, 'fadm', NOW + 6).ok, true);
  assert.equal((await send('fadm', 'GET', '/api/summary/os-actual')).body.natureCorrupt, undefined, '보존 파일을 지우면 풀린다');
});

test('F4(5축 L2) 응답 캐시 · 배선 — Summary 는 같은 스냅샷에서도 지정 직후 바뀐다 · 점검 카드가 지정 목록을 받는다', async () => {
  reset();
  const s0 = await send('fadm', 'GET', '/api/summary/os-actual');
  assert.deepEqual(s0.body.support.manual, { appliance: 0, general: 0 });
  assert.equal((await send('fadm', 'PUT', URL, { nature: 'general', reason: 'OVA', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:c', expectRev: null }] })).status, 200);
  const s1 = await send('fadm', 'GET', '/api/summary/os-actual');
  assert.deepEqual(s1.body.support.manual, { appliance: 0, general: 1 }, '같은 스냅샷 · 같은 주소 — 세대 열쇠');
  assert.equal(s1.body.support.appliance, s0.body.support.appliance - 1);
  const p = scopedOsProbe(USERS.fadm, store.get(), { now: NOW });
  assert.deepEqual(p.natureManual, { appliance: 0, general: 1 }, '점검 카드 배선');
});

test('F5(반증 A4 · 5축 L5) 칩 수는 지정 수 — 지정한 VM 이 인벤토리에서 사라져도 지정 목록에 갈 수 있다', async () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-gone', expectRev: null }, { vcenterId: 'vc-2', uuid: 'uu-vc2e', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'kim', NOW).ok, true);
  const f = await send('fadm', 'GET', '/api/tools/guest-os/actual-vms');
  assert.deepEqual([f.body.counts.manual, f.body.natureTotal], [1, 2], 'VM 이 있는 지정 1 · 지정 2');
  assert.equal((await send('sadm', 'GET', '/api/tools/guest-os/actual-vms')).body.natureTotal, 1, '범위 안만');
  assert.equal((await send('fadm', 'GET', '/api/tools/guest-os/actual-vms?vcenterId=vc-2')).body.natureTotal, 1, '고른 vCenter');
});

test('F6(반증 B2) 화면이 본 VM 과 지금 그 VM id 의 VM 이 다르면 저장하지 않는다(moref 재사용) · 관리자 판본 줄에만 고유 ID', async () => {
  reset();
  const l = await send('fadm', 'GET', '/api/tools/guest-os/actual-vms');
  const row = l.body.items.find((x) => x.name === 'sec-proxy-01');
  assert.equal(row.uuid, 'uu-vc1a');
  assert.equal(Object.hasOwn((await send('op', 'GET', '/api/tools/guest-os/actual-vms')).body.items.find((x) => x.name === 'sec-proxy-01'), 'uuid'), false);
  // 그 사이 vc-1:a 가 다른 VM 이 됐다
  store.snapshot = { ...SNAP(), vms: SNAP().vms.map((x) => (x.id === 'vc-1:a' ? { ...x, name: 'NEW-db', instanceUuid: 'uu-brand-new' } : x)) };
  const r = await send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', uuid: 'uu-vc1a', expectRev: null }] });
  assert.deepEqual([r.status, r.body.code], [409, 'nature-vm-changed'], 'VM id 재사용은 다른 코드(화면이 서버 사유를 그대로 보인다 — 디버깅 1회차)');
  assert.equal(NM.natureLookup().map.size, 0);
  store.snapshot = SNAP();
});

test('F7(반증 B1 · 5축 L7) 같은 vCenter 에 고유 ID 가 겹친 VM — 지정을 붙이지 않고 지정할 수도 없다', async () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'kim', NOW).ok, true);
  store.snapshot = { ...SNAP(), vms: [...SNAP().vms, vm('vc-1:z', 'vc-1', 'clone-of-a', C7, { instanceUuid: 'uu-vc1a' })] };
  const l = await send('fadm', 'GET', '/api/tools/guest-os/actual-vms');
  const two = l.body.items.filter((x) => x.name === 'sec-proxy-01' || x.name === 'clone-of-a');
  assert.deepEqual(two.map((x) => [x.nature, x.manual ?? null, x.dupKey ?? false, x.noKey ?? false]), [['general', null, true, false], ['general', null, true, false]], '겹침은 dupKey(이유가 다르다 — 5축 2회차 N4)');
  const lr = (await send('fadm', 'GET', URL)).body.rows.find((x) => x.uuid === 'uu-vc1a');
  assert.deepEqual([lr.state, lr.present, lr.why], ['unknown', null, ['dupKey']], '지정 목록도 정상이라 하지 않는다(5축 2회차 N2)');
  const s = await send('fadm', 'GET', '/api/summary/os-actual');
  assert.equal(s.body.support.manual.appliance, 0);
  const r = await send('fadm', 'PUT', URL, { nature: 'general', reason: 'r', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:z', expectRev: null }] });
  assert.deepEqual([r.status, r.body.code], [400, 'dup-key']);
  assert.deepEqual((await send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: lr.rev }] })).body.code, 'dup-key', '고유 ID 로 보내도 지정은 막는다');
  // 반증 E 2회차 N1: 다시 확인 · 지우기는 VM 이 아니라 지정(열쇠)에 하는 쓰기 — 받는다(지정한 뒤 겹친 지정을 치울 길이 있어야 한다)
  const rv = await send('fadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: lr.rev }] });
  assert.equal(rv.status, 200, JSON.stringify(rv.body));
  const lr2 = (await send('fadm', 'GET', URL)).body.rows.find((x) => x.uuid === 'uu-vc1a');
  assert.equal((await send('fadm', 'POST', `${URL}/preview`, { nature: 'auto', targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a' }] })).status, 200, '지우기 미리 보기도');
  const del = await send('fadm', 'PUT', URL, { nature: 'auto', targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: lr2.rev }] });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(NM.natureLookup().map.has('vc-1\nuu-vc1a'), false, '지워졌다');
  store.snapshot = SNAP();
});

test('F8(반증 B3 · B4 · 5축 L1) 상한 넘침은 쓰기 거절 · 판은 재시작 뒤에도 겹치지 않는다 · 고유 ID 를 이번에 못 읽은 VM 은 없음이 아니다', async () => {
  reset();
  const many = Array.from({ length: NM.NATURE_MAX + 2 }, (_, i) => ({ vcenterId: 'vc-1', uuid: `uu-m${i}`, nature: 'appliance', reason: 'r', at: NOW }));
  fs.writeFileSync(FILE, JSON.stringify({ items: many })); NM._resetNaturesForTest();
  assert.equal(NM.natureLookup().map.size, NM.NATURE_MAX);
  const r = NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-m0', expectRev: NOW }], { nature: 'auto' }, 'fadm', NOW + 1);
  assert.deepEqual([r.status, r.code], [409, 'nature-over-limit']);
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).items.length, NM.NATURE_MAX + 2, '넘친 지정을 지우지 않는다');
  // 재시작(메모리 판 초기화) 뒤 벽시계가 뒤로 가도 — 파일의 lastRev 보다 큰 판
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW + 100).ok, true);
  const r0 = revOf(KEY_A);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: r0 }], { nature: 'auto' }, 'fadm', NOW + 100).ok, true);
  NM._resetNaturesForTest();   // 재시작 — 메모리 판은 0
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', vmId: 'vc-1:a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  assert.ok(revOf(KEY_A) > r0, '재시작 뒤 앞 판보다 크다(지우기 전 판의 전제가 통과하지 않게)');
  // 고유 ID 를 이번에 못 읽은 VM — '없음' 이 아니라 모른다
  store.snapshot = { ...SNAP(), vms: SNAP().vms.map((x) => (x.id === 'vc-1:a' ? { ...x, instanceUuid: '' } : x)) };
  const g = await send('fadm', 'GET', URL);
  const row = g.body.rows.find((x) => x.uuid === 'uu-vc1a');
  assert.deepEqual([row.state, row.present, row.why], ['unknown', null, ['uuidUnread']]);
  store.snapshot = SNAP();
});

test('F9(5축 2회차) 미리 보기는 감사에 남지 않는다 · Summary 에 지정 수와 기한을 넘긴 지정 수(메모리 — DB 조회 없음)', async () => {
  reset();
  const { auditSkipped } = await import('../src/audit.js');
  assert.equal(auditSkipped('POST', '/api/tools/guest-os/nature/preview'), true, '읽기성 POST(5축 2회차 N1)');
  assert.equal(auditSkipped('PUT', '/api/tools/guest-os/nature'), false, '지정은 감사 대상');
  // 오래전에 지정했어도 최근에 '다시 확인함' 이면 기한 안이다(기준 = 지정 · 확인 가운데 나중 시각 — natureBaseOf · 판이 아니다)
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-rev', expectRev: null }], { nature: 'general', reason: 'r' }, 'kim', NOW - 500 * DAY).ok, true);
  const at0 = NM.natureLookup().map.get('vc-1\nuu-rev').at;
  assert.equal(at0, NOW - 500 * DAY, '지정 시각은 기한 밖');
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'kim', NOW - 400 * DAY).ok, true);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }, { vcenterId: 'vc-2', uuid: 'uu-vc2e', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'kim', NOW - DAY).ok, true);
  assert.equal(NM.reviewNatures([{ vcenterId: 'vc-1', uuid: 'uu-rev', expectRev: revOf('vc-1\nuu-rev') }], 'kim', NOW - 2 * DAY).ok, true);
  assert.deepEqual([NM.natureLookup().map.get('vc-1\nuu-rev').at, NM.natureLookup().map.get('vc-1\nuu-rev').reviewedAt], [at0, NOW - 2 * DAY], '다시 확인은 지정 시각을 바꾸지 않는다 · 확인 시각은 지금');
  const s = await send('fadm', 'GET', '/api/summary/os-actual');
  assert.deepEqual(s.body.natureReview, { total: 4, old: 1, afterDays: 365 });
  assert.deepEqual((await send('sadm', 'GET', '/api/summary/os-actual')).body.natureReview, { total: 3, old: 1, afterDays: 365 }, '범위 안만');
});

test('F10(반증 E 2회차 N3) 판과 지정 시각은 다르다 — 파일의 lastRev 가 미래여도 지정 · 확인 시각은 지금 · 그 사이 OS 가 바뀌면 다시 확인', async () => {
  reset();
  const FUT = NOW + 365 * DAY;
  fs.writeFileSync(FILE, JSON.stringify({ items: [], lastRev: FUT })); NM._resetNaturesForTest();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', vmId: 'vc-1:a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  const e = NM.natureLookup().map.get(KEY_A);
  assert.equal(e.at, NOW, '지정 시각은 지금(하루 미래로 적히지 않는다)');
  assert.ok(e.rev > FUT && NM.natureRev(e) === e.rev, '판은 파일의 lastRev 보다 크다(재시작 뒤 ABA 없음 — 반증 E B4 그대로)');
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).lastRev, e.rev);
  // 지정 한 시간 뒤 OS 주 버전이 바뀜 — 판(미래)과 비교했으면 놓쳤다
  const { natureRows } = await import('../src/inventory/natureView.js');
  const rowOf = (ent, changes, now = NOW + 2 * H) => natureRows([ent], { vmByKey: new Map([[KEY_A, { id: 'vc-1:a', name: 'a' }]]), rowsByVm: new Map(), scope: null, restVc: new Set(),
    latestOf: () => null, changesOf: () => changes, now, admin: true, writable: null, vcNames: new Map() })[0];
  const ch = [{ at: NOW + H, from_label: 'centos|7|', to_label: 'rocky|9|', from_text: 'CentOS 7', to_text: 'Rocky Linux 9' }];
  assert.deepEqual([rowOf(e, ch).state, rowOf(e, ch).why], ['review', ['osChanged']]);
  assert.equal(rowOf(e, []).state, 'ok', '기한도 판이 아니라 시각으로 — 1년 미래 판이 기한을 늦추지 않는다');
  assert.deepEqual(rowOf(e, [], NOW + 366 * DAY).why, ['old']);
  // 다시 확인 — 벽시계가 지정 시각보다 뒤면 지정 시각으로(확인이 지정보다 앞서 버려지지 않게)
  assert.equal(NM.reviewNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: e.rev }], 'kim', NOW - 5 * DAY).ok, true);
  const e2 = NM.natureLookup().map.get(KEY_A);
  assert.deepEqual([e2.at, e2.reviewedAt, e2.reviewedBy], [NOW, NOW, 'kim']);
  assert.ok(e2.rev > e.rev);
  // Summary 의 '다시 확인' 수도 시각으로 — 판이 미래여도 400일 전 지정은 기한을 넘었다
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1c', expectRev: null }], { nature: 'general', reason: 'r' }, 'fadm', NOW - 400 * DAY).ok, true);
  assert.ok(revOf(KEY_C) > FUT);
  assert.deepEqual((await send('fadm', 'GET', '/api/summary/os-actual')).body.natureReview, { total: 2, old: 1, afterDays: 365 });
  // 판 상한 — 손으로 적은 거대한 lastRev 는 판으로 받지 않는다(+1 이 같은 수가 되지 않게)
  fs.writeFileSync(FILE, JSON.stringify({ items: [], lastRev: Number.MAX_SAFE_INTEGER })); NM._resetNaturesForTest();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  const e3 = NM.natureLookup().map.get(KEY_A);
  assert.ok(Number.isSafeInteger(e3.rev) && e3.rev < 2 ** 52);
  assert.ok(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: e3.rev }], { nature: 'general', reason: 'r' }, 'fadm', NOW).ok);
  assert.notEqual(revOf(KEY_A), e3.rev);
});

test('F11(반증 E 3회차) 판 상한은 거절 · 목록과 표지는 한 읽기 · 보존 파일은 지우면 풀림(이름 · 시각) · Summary 지정 수 = 칩 수', async () => {
  reset();
  // R-1: 판이 상한에 닿으면 조용히 시각 판으로 떨어지지 않고 거절한다
  const CAP = 2 ** 52;
  fs.writeFileSync(FILE, JSON.stringify({ items: [], lastRev: CAP - 2 })); NM._resetNaturesForTest();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  const e1 = NM.natureLookup().map.get(KEY_A);
  assert.deepEqual([e1.rev, NM.natureRev(e1)], [CAP - 1, CAP - 1], '상한 바로 아래 판은 그대로 판');
  const before = fs.readFileSync(FILE, 'utf8');
  let r = NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: e1.rev }], { nature: 'auto' }, 'fadm', NOW);
  assert.deepEqual([r.ok, r.status, r.code], [false, 409, 'nature-rev-exhausted']);
  assert.equal(fs.readFileSync(FILE, 'utf8'), before, '거절은 무변경');
  assert.equal(NM.reviewNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: e1.rev }], 'kim', NOW).code, 'nature-rev-exhausted');
  fs.writeFileSync(FILE, JSON.stringify({ items: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'appliance', reason: 'x', at: CAP }] })); NM._resetNaturesForTest();
  assert.equal(NM.natureLookup().map.size, 0, '상한 밖 시각은 시각이 아니다(판 없는 항목의 판이 상한 밖으로 가지 않게)');
  // R-2: 라우트는 목록과 표지를 한 번에 읽는다(따로 물으면 그 사이 재읽기가 끼었다)
  const { stripComments: strip } = await import('./_stripComments.js');
  for (const f of ['src/routes/api/inventory.js', 'src/routes/api/toolsInfo.js', 'src/routes/api/guestOsNature.js', 'src/routes/admin/opsSettings.js']) {
    const src = strip(fs.readFileSync(new globalThis.URL(`../${f}`, import.meta.url), 'utf8'));
    assert.equal(/natureFileState\s*\(/.test(src), false, `${f} — natureState 하나로`);
  }
  // R-3: 지정 파일이 없고 보존 파일이 있으면 손상(이름 · 시각) · 보존 파일을 지우면 재시작 없이 다음 읽기에 풀린다
  reset();
  let t = 1_000_000; NM._setNaturesClockForTest(() => t);
  try {
    if (fs.existsSync(FILE)) fs.rmSync(FILE, { recursive: true });
    const dir = path.dirname(FILE);   // 앞 시험(F3 · N2b)이 남긴 보존 파일을 치운다 — 남아 있으면 그것이 표지를 켠다(맞는 동작)
    for (const n of fs.readdirSync(dir)) if (n.startsWith(`${path.basename(FILE)}.corrupt`)) fs.rmSync(path.join(dir, n));
    const sib = `${FILE}.corrupt.${NOW - 90 * DAY}`;
    fs.writeFileSync(sib, '{ 옛 손상'); NM._resetNaturesForTest();
    let s = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
    assert.equal(s.natureCorrupt, true);
    assert.equal(s.natureCorruptFile.name, path.basename(sib));
    assert.ok(Number.isFinite(s.natureCorruptFile.at));
    const gl = (await send('fadm', 'GET', URL)).body;
    assert.deepEqual([gl.corrupt, gl.corruptFile?.name], [true, path.basename(sib)], '지정 목록도 이름');
    fs.rmSync(sib); t += 31_000;   // 다시 읽기 간격(30초)이 지남
    s = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
    assert.deepEqual([s.natureCorrupt, s.natureCorruptFile], [undefined, undefined], '보존 파일을 지우면 풀린다(오래된 보존 파일 하나가 표지를 영원히 켜지 않게)');
  } finally { NM._setNaturesClockForTest(); }
  // R-4: Summary 의 지정 수는 칩(natureTotal)과 같은 집합 — 등록에서 빠진 vCenter 의 지정도
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }, { vcenterId: 'vc-gone', uuid: 'uu-x', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  const sum = (await send('fadm', 'GET', '/api/summary/os-actual')).body.natureReview.total;
  const chip = (await send('fadm', 'GET', '/api/tools/guest-os/actual-vms')).body.natureTotal;
  assert.deepEqual([sum, chip], [2, 2]);
  assert.equal((await send('fadm', 'GET', '/api/summary/os-actual?vcenterId=vc-1')).body.natureReview.total, 1, '요청이 vCenter 를 좁히면 그 vCenter 만');
  assert.equal((await send('sadm', 'GET', '/api/summary/os-actual')).body.natureReview.total, 1, '범위 밖 vCenter 의 지정은 세지 않는다');
});

test('F12(반증 E 4회차) Summary 좁힘은 쿼리로 · 보존 파일은 보존이 만든 이름의 일반 파일만(시각 = 이름) · 읽을 수 없는 항목은 표지 + 쓰기 거절', async () => {
  reset();
  // S-1: 지금 있는 vCenter 전부를 고른 요청은 '좁힘' 이다 — 고르지 않은 빠진 vCenter 의 지정을 세지 않는다
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }, { vcenterId: 'vc-2', uuid: 'uu-vc2e', expectRev: null }, { vcenterId: 'vc-gone', uuid: 'uu-x', expectRev: null }],
    { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  const tot = async (q, who = 'fadm') => (await send(who, 'GET', `/api/summary/os-actual${q}`)).body.natureReview.total;
  assert.equal(await tot(''), 3, '필터 없음 — 빠진 vCenter 의 지정도(칩과 같다)');
  assert.equal(await tot('?vcenterIds=vc-1,vc-2,vc-3'), 2, '지금 있는 vCenter 전부를 골라도 고른 것만');
  assert.equal(await tot('?vcenterIds=vc-1,vc-gone'), 2, '빠진 vCenter 를 고르면 그것도');
  assert.equal(await tot('?q=Seoul'), 1, '이름 필터 — 맞는 지금 있는 vCenter 만(빠진 vCenter 는 이름을 모른다)');
  // S-2 · S-3: 보존이 만든 이름('<이름>.corrupt.<ms>')의 일반 파일만 · 시각은 이름의 ms
  const dir = path.dirname(FILE); const base = path.basename(FILE);
  for (const n of fs.readdirSync(dir)) if (n.startsWith(`${base}.corrupt`)) fs.rmSync(path.join(dir, n), { recursive: true });
  fs.rmSync(FILE);
  fs.mkdirSync(path.join(dir, `${base}.corrupt-archive`)); fs.mkdirSync(path.join(dir, `${base}.corrupt.1700000000001`));
  fs.writeFileSync(path.join(dir, `${base}.corrupt.12ab`), 'x'); fs.writeFileSync(path.join(dir, `${base}.corrupt.<img>`), 'x');
  NM._resetNaturesForTest();
  let st = NM.natureState();
  assert.deepEqual([st.corrupt, st.corruptFile], [false, null], '폴더 · 숫자가 아닌 꼬리는 보존 파일이 아니다');
  fs.writeFileSync(path.join(dir, `${base}.corrupt.1700000000000`), '{ 손상');
  NM._resetNaturesForTest();
  st = NM.natureState();
  assert.deepEqual([st.corrupt, st.corruptFile], [true, { name: `${base}.corrupt.1700000000000`, at: 1700000000000 }], '시각은 이름의 ms(보존한 시각) — 수정 시각이 아니다');
  for (const n of fs.readdirSync(dir)) if (n.startsWith(`${base}.corrupt`)) fs.rmSync(path.join(dir, n), { recursive: true });
  // S-4: 읽을 수 없는 항목 · 같은 열쇠 두 번째 — 판정에서 빼되 표지를 달고 쓰기를 거절한다(저장하면 그 항목이 지워진다)
  const items = [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'appliance', reason: 'r', at: NOW }, { vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'general', reason: '두 번', at: NOW },
    { vcenterId: 'vc-1', uuid: 'uu-big', nature: 'general', reason: 'r', at: 2 ** 52 }, { vcenterId: 'vc-1', uuid: 'uu-vc1c', nature: 'system', at: NOW }];
  fs.writeFileSync(FILE, JSON.stringify({ items })); NM._resetNaturesForTest();
  assert.equal(NM.natureLookup().map.size, 1);
  assert.equal((await send('fadm', 'GET', '/api/summary/os-actual')).body.natureDropped, 3);
  assert.equal((await send('fadm', 'GET', '/api/tools/guest-os/actual-vms')).body.natureDropped, 3);
  assert.equal((await send('fadm', 'GET', URL)).body.dropped, 3);
  assert.equal(scopedOsProbe(USERS.fadm, store.get(), { now: NOW }).natureDropped, 3);
  const raw = fs.readFileSync(FILE, 'utf8');
  const r = NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW + 1);
  assert.deepEqual([r.status, r.code], [409, 'nature-dropped-items']);
  assert.equal(NM.reviewNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: revOf(KEY_A) }], 'kim', NOW + 1).code, 'nature-dropped-items');
  assert.equal(fs.readFileSync(FILE, 'utf8'), raw, '손으로 적은 항목이 지워지지 않는다');
});

test('F13(반증 E 5 · 6회차) 열쇠 칸은 자르지 않는다(읽을 수 없음) · 바꿔 읽은 항목은 따로 센다(쓰기는 막지 않음 · 포탈이 쓴 항목은 아님) · 경고는 한 번 · 보존 파일 시각 범위', async () => {
  reset();
  const base = { vcenterId: 'vc-1', nature: 'general', reason: 'r', at: NOW };
  const items = [
    { ...base, uuid: 'u'.repeat(65) },                                       // 64자 넘는 열쇠 — 잘라 맞추지 않는다(다른 VM 의 열쇠가 된다)
    { ...base, vcenterId: 'v'.repeat(201), uuid: 'uu-long-vc' },              // vCenter id 도
    { ...base, uuid: 'uu-ok-1' },                                            // 그대로
    { ...base, uuid: 'uu-alt-1', reason: '가'.repeat(201) },                  // 긴 사유 — 잘라 읽음
    { ...base, uuid: 'uu-alt-2', reviewedAt: NOW - DAY, reviewedBy: 'k' },    // 지정보다 앞선 확인 — 버림
    { ...base, uuid: 'uu-alt-3', note: '손으로 적은 메모' },                   // 모르는 칸 — 버림
    { ...base, uuid: 'uu-alt-4', product: '일반 VM 의 제품 이름' },             // 일반 VM 의 제품 이름 — 버림
    { ...base, uuid: 'uu-alt-5', rev: 2 ** 53 },                              // 판으로 받지 않는 rev
  ];
  fs.writeFileSync(FILE, JSON.stringify({ items })); NM._resetNaturesForTest();
  const st = NM.natureState();
  assert.deepEqual([st.map.size, st.dropped, st.altered], [6, 2, 5]);
  assert.equal(st.map.has(natureKey('vc-1', 'u'.repeat(64))), false, '잘린 열쇠로 읽지 않는다');
  assert.equal((await send('fadm', 'GET', '/api/summary/os-actual')).body.natureAltered, 5);
  assert.equal((await send('fadm', 'GET', URL)).body.altered, 5);
  // 포탈이 쓴 항목은 바꿔 읽지 않는다(거짓 표지 없음)
  fs.writeFileSync(FILE, JSON.stringify({ items: [] })); NM._resetNaturesForTest();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', product: '보안 장비', reason: 'r' }, 'fadm', NOW).ok, true);
  const LONG = `ad-${'x'.repeat(150)}`;   // 128자 넘는 계정 이름(AD) — 지정 · 다시 확인 모두 같은 정규화(6회차 U-1: 다시 확인이 자르지 않고 써서 거짓 '고쳐 읽음' 표지)
  assert.equal(NM.reviewNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: revOf(KEY_A) }], LONG, NOW + DAY).ok, true);
  NM._resetNaturesForTest();   // 다시 확인이 쓴 파일을 바로 읽는다(다음 쓰기가 다시 정규화해 가리기 전에)
  assert.deepEqual([NM.natureState().dropped, NM.natureState().altered], [0, 0], '다시 확인이 쓴 파일');
  assert.equal(NM.natureLookup().map.get(KEY_A).reviewedBy, LONG.slice(0, 128));
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).items[0].reviewedBy.length, 128, '파일에도 잘라 쓴다');
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'general', reason: 'r' }, LONG, NOW + DAY).ok, true);
  NM._resetNaturesForTest();
  assert.deepEqual([NM.natureState().dropped, NM.natureState().altered], [0, 0], '지정이 쓴 파일');
  // 바꿔 읽은 항목만 있으면 쓰기는 된다(알리기만) · 같은 내용을 다시 읽어도 경고는 한 번(6회차 U-2: 30초 재확인마다 같은 줄)
  const warns = []; const w0 = console.warn; console.warn = (...a) => { warns.push(String(a[0])); };
  try {
    fs.writeFileSync(FILE, JSON.stringify({ items: [{ ...base, uuid: 'uu-alt-3', note: 'x' }] })); NM._resetNaturesForTest();
    let t = 5_000_000; NM._setNaturesClockForTest(() => t);
    for (let i = 0; i < 5; i += 1) { NM.natureState(); t += 31_000; }
    NM._setNaturesClockForTest();
  } finally { console.warn = w0; }
  assert.equal(warns.filter((x) => x.includes('고쳐 읽었습니다')).length, 1, JSON.stringify(warns));
  // 7회차 V-1: 파일이 없어졌다가 같은 문제로 돌아오면 · 수가 같아도 다른 항목이면 다시 알린다
  //   (시험 초기화는 경고 열쇠도 비우므로 쓰지 않는다 — 파일이 바뀌면 다음 물음에 다시 읽는다)
  const warns2 = []; console.warn = (...a) => { warns2.push(String(a[0])); };
  try {
    const t0 = { ...base, uuid: 'uu-alt-3' };
    fs.writeFileSync(FILE, JSON.stringify({ items: [{ ...t0, note: 'x' }] })); NM._resetNaturesForTest(); NM.natureState();   // 알림 1
    NM.natureState();                                                                                                      // 같은 상태 — 알림 없음
    fs.rmSync(FILE); NM.natureState();                                                                                     // 없음
    fs.writeFileSync(FILE, JSON.stringify({ items: [{ ...t0, note: 'x' }] })); NM.natureState();                           // 같은 문제로 돌아옴 — 알림 2
    fs.writeFileSync(FILE, JSON.stringify({ items: [t0, { ...base, uuid: 'uu-alt-9', note: 'y' }] })); NM.natureState();   // 수는 같고 다른 항목 — 알림 3
  } finally { console.warn = w0; }
  assert.equal(warns2.filter((x) => x.includes('고쳐 읽었습니다')).length, 3, JSON.stringify(warns2));
  fs.writeFileSync(FILE, JSON.stringify({ items: [{ ...base, uuid: 'uu-alt-3', note: 'x' }] })); NM._resetNaturesForTest();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW + 1).ok, true);
  // 보존 파일 이름의 ms 가 2000년 ~ 지금(+1일) 밖이면 — 표지는 켜되 날짜는 비운다(보존 때 시계가 틀렸어도 진짜 보존 파일이다 · 6회차 U-3) ·
  //   범위 안의 보존 파일이 있으면 그것을 고른다(미래 이름이 진짜 보존 파일을 가리지 않게 · 5회차 T-3)
  const dir = path.dirname(FILE); const bn = path.basename(FILE);
  for (const n of fs.readdirSync(dir)) if (n.startsWith(`${bn}.corrupt`)) fs.rmSync(path.join(dir, n), { recursive: true });
  fs.rmSync(FILE);
  for (const t of ['7', '0000000000001', '9000000000000', '9999999999999999']) fs.writeFileSync(path.join(dir, `${bn}.corrupt.${t}`), 'x');
  NM._resetNaturesForTest();
  assert.deepEqual([NM.natureState().corrupt, NM.natureState().corruptFile], [true, { name: `${bn}.corrupt.9999999999999999`, at: null }]);
  fs.writeFileSync(path.join(dir, `${bn}.corrupt.${NOW - DAY}`), 'x'); NM._resetNaturesForTest();
  assert.deepEqual(NM.natureState().corruptFile, { name: `${bn}.corrupt.${NOW - DAY}`, at: NOW - DAY }, '미래 이름(2255)이 진짜 보존 파일을 가리지 않는다');
  for (const n of fs.readdirSync(dir)) if (n.startsWith(`${bn}.corrupt`)) fs.rmSync(path.join(dir, n), { recursive: true });
});

test('G1(디버깅 2026-12-08) 사유 · 제품 이름은 길면 자르지 않고 거절 · 엣지 포탈 VM 목록에 엣지 표지', async () => {
  reset();
  const T = (k) => ({ vcenterId: 'vc-1', uuid: k, expectRev: null });
  let r = NM.setNatures([T('uu-vc1a')], { nature: 'appliance', reason: '가'.repeat(201) }, 'fadm', NOW);
  assert.deepEqual([r.ok, r.status, r.field], [false, 400, 'reason'], '201자 사유 — 예전에는 200자로 잘라 저장했다(감사 기록도 잘림)');
  r = NM.setNatures([T('uu-vc1a')], { nature: 'appliance', reason: 'r', product: 'P'.repeat(101) }, 'fadm', NOW);
  assert.deepEqual([r.ok, r.status, r.field], [false, 400, 'product']);
  assert.equal(NM.natureLookup().map.size, 0, '거절은 무변경');
  assert.equal(NM.setNatures([T('uu-vc1a')], { nature: 'appliance', reason: '가'.repeat(200), product: 'P'.repeat(100) }, 'fadm', NOW).ok, true, '상한 그대로는 받는다');
  assert.equal(NM.setNatures([T('uu-vc1b')], { nature: 'general', reason: 'r', product: 'P'.repeat(300) }, 'fadm', NOW + 1).ok, true, '일반 VM 의 제품 이름은 쓰지 않으므로 길이를 보지 않는다');
  assert.equal(NM.setNatures([{ ...T('uu-vc1a'), expectRev: revOf(KEY_A) }], { nature: 'auto', reason: '가'.repeat(500) }, 'fadm', NOW + 2).ok, true, '되돌리기는 사유를 쓰지 않는다');
  // 라우트 — 400 · field(화면이 칸을 가리킨다)
  const res = await send('fadm', 'PUT', URL, { nature: 'appliance', reason: '나'.repeat(250), targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', expectRev: null }] });
  assert.deepEqual([res.status, res.body.field], [400, 'reason']);
  // 엣지 포탈 — VM 목록에 엣지 표지(화면이 '중앙에서 지정' 을 말한다) · 중앙에는 없다
  assert.equal((await send('fadm', 'GET', '/api/tools/guest-os/actual-vms')).body.natureEdge, undefined);
  const prev = { ...config.agent };
  config.agent.centralUrl = 'https://central.example'; config.agent.centralToken = 't';
  try {
    const v = (await send('fadm', 'GET', '/api/tools/guest-os/actual-vms?edge=1')).body;
    assert.deepEqual([v.natureEdge, v.canDesignate], [true, false]);
    assert.equal((await send('fadm', 'GET', `${URL}?edge=1`)).body.central, false);
  } finally { config.agent.centralUrl = prev.centralUrl; config.agent.centralToken = prev.centralToken; }
});

test('G2(디버깅 1회차) 막 바뀐 파일의 파싱 실패는 손상으로 옮기지 않는다(쓰는 중) — 창이 지나도 깨져 있으면 그때 보존', async () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  const dir = path.dirname(FILE); const base = path.basename(FILE);
  const sibs = () => fs.readdirSync(dir).filter((n) => n.startsWith(`${base}.corrupt`));
  for (const n of sibs()) fs.rmSync(path.join(dir, n), { recursive: true });
  // 제자리에서 반쯤 쓴 글(포탈이 그 사이 읽음)
  const full = fs.readFileSync(FILE, 'utf8');
  fs.writeFileSync(FILE, full.slice(0, Math.floor(full.length / 2)));
  let st = NM.natureState();
  assert.deepEqual([st.unreadable, st.corrupt, sibs().length, st.map.size], [true, false, 0, 1], '못 읽음(직전 목록 그대로) · 손상 아님 · 원본을 옮기지 않음');
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW + 1).status, 503, '그동안 쓰기는 거절(반쯤 쓴 파일을 덮지 않는다)');
  // 다 씀 — 다음 읽기에 정상
  fs.writeFileSync(FILE, full);
  st = NM.natureState();
  assert.deepEqual([st.unreadable, st.corrupt, st.map.size], [false, false, 1]);
  // 창이 지나도 깨져 있으면 그때 손상으로 보존
  fs.writeFileSync(FILE, '{ 정말 깨짐');
  st = NM.natureState();
  assert.deepEqual([st.unreadable, st.corrupt, sibs().length], [true, false, 0], '아직 창 안 — 옮기지 않는다');
  NM._setNaturesRacyMsForTest(0);   // 창이 지남
  try { st = NM.natureState(); } finally { NM._setNaturesRacyMsForTest(); }
  assert.deepEqual([st.unreadable, st.corrupt, sibs().length], [false, true, 1]);
  for (const n of sibs()) fs.rmSync(path.join(dir, n), { recursive: true });
});

// ───────────── 디버깅 반복 1회차(2026-12-23 · '버그 안나올때까지 디버깅') — 서버 쪽 확정 결함 고정 ─────────────

test('G1(#13) 보이는 글자 판정 — 서버 · 웹 두 벌이 같은 입력에 같은 답(번들 경계) · 사유 · 제품 이름 400', async () => {
  const corpus = ['', ' ', '사유', ' a ', 'é', '😀', '-', '\u200b', '\u200b\u200d', '\u0000', 'a\u0000', 'a\tb', '\u0301\u0301', '\u3164', '\u115F\u1160', '\uFFA0', '\u2800', '\u202E', '\u202Ex', '\u00A0\u2003', 'ㄱ', '1', '\uFEFF', null, 5, undefined];
  for (const v of corpus) {
    assert.equal(WEB_VT.hasVisibleText(v), hasVisibleText(v), `hasVisibleText ${JSON.stringify(v)}`);
    assert.equal(WEB_VT.hasControlChar(v), hasControlChar(v), `hasControlChar ${JSON.stringify(v)}`);
  }
  assert.deepEqual(['사유', '\u200b\u200d', '\u0301', '\u3164', 'a'].map(hasVisibleText), [true, false, false, false, true]);
  reset();
  const put = (body) => send('fadm', 'PUT', URL, { targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', expectRev: null }], ...body });
  for (const reason of ['\u200b\u200d', '\u0301\u0301', '\u3164', '   ']) {
    const r = await put({ nature: 'appliance', reason });
    assert.deepEqual([r.status, r.body.field], [400, 'reason'], JSON.stringify(reason));
  }
  for (const reason of ['a\u0000b', 'a\tb', '줄\n바꿈']) assert.deepEqual([(await put({ nature: 'appliance', reason })).status], [400], JSON.stringify(reason));
  assert.deepEqual([(await put({ nature: 'appliance', reason: '보안 장비', product: '\u200b' })).body.field], ['product']);
  assert.deepEqual([(await put({ nature: 'appliance', reason: '보안 장비', product: 'a\u0007' })).body.field], ['product']);
  assert.equal(NM.natureLookup().map.size, 0, '하나도 저장하지 않았다');
  assert.equal((await put({ nature: 'appliance', reason: '보안 장비', product: '' })).status, 200, '빈 제품 이름은 된다');
});

test('G3(#2 · #14 · #15) 감사 날짜는 포탈의 하루 기준(KST) · 대상 이름은 지금 인벤토리 이름(지정 때 이름이 다르면 덧붙인다) · 다시 확인이 이름을 새로 적는다', async () => {
  reset();
  // UTC 로는 전날인 시각(KST 00~09시) — 예전에는 UTC 날짜가 적혔다
  const at = Date.UTC(2026, 11, 20, 16, 30);   // KST 2026-12-21 01:30
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', vmId: 'vc-1:a', vmName: 'old-name', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'kim', at).ok, true);
  assert.equal(NM.natureLookup().map.get(KEY_A).vmName, 'old-name');
  const before = listAudit({ limit: 500 }).items.filter((a) => a.action === 'os.nature').length;
  const r = await send('fadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: revOf(KEY_A) }] });
  assert.equal(r.status, 200);
  const lines = listAudit({ limit: 500 }).items.filter((a) => a.action === 'os.nature');
  assert.equal(lines.length, before + 1);
  const ln = lines.find((a) => /다시 확인함/.test(a.detail));
  assert.equal(dayKey(at), '2026-12-21');
  assert.match(ln.detail, /지정 2026-12-21/, 'KST 날짜');
  assert.equal(ln.target, 'vc-1/sec-proxy-01', '지금 인벤토리 이름');
  assert.match(ln.detail, /지정 때 이름 old-name/);
  assert.equal(NM.natureLookup().map.get(KEY_A).vmName, 'sec-proxy-01', '다시 확인이 지금 이름을 적는다');
  // 되돌리기(지운 뒤 항목 없음) — 지정 때 이름이 아니라 지금 이름이 대상
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', vmId: 'vc-1:b', vmName: 'b-old', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'kim', at).ok, true);
  const rv = await send('fadm', 'PUT', URL, { nature: 'auto', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:b', expectRev: revOf(natureKey('vc-1', 'uu-vc1b')) }] });
  assert.equal(rv.status, 200);
  const del = listAudit({ limit: 500 }).items.filter((a) => a.action === 'os.nature' && /지움/.test(a.detail) && /지정 때 이름 b-old/.test(a.detail));
  assert.equal(del.length, 1);
  assert.equal(del[0].target, 'vc-1/sec-proxy-02', '되돌리기도 지금 이름');
});

test('G4(#16) 판 전제는 판으로 받을 수 있는 값만 — 0 · 소수 · 2^52 이상은 400(거짓 충돌 409 가 아니다)', async () => {
  reset();
  for (const expectRev of [0, 1.5, 2 ** 52, -1, '5']) {
    const r = await send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', expectRev }] });
    assert.equal(r.status, 400, JSON.stringify(expectRev));
  }
});

test('G5(#19) 손으로 적은 큰 판에 한 번 쓴 뒤 파일을 바로잡으면 재시작 없이 다시 쓸 수 있다', () => {
  reset();
  const big = 2 ** 52 - 2;   // 한 번 쓰면 2^52 - 1(마지막 판) — 그다음 판은 상한
  fs.writeFileSync(FILE, JSON.stringify({ lastRev: big, items: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'appliance', reason: 'r', by: 'x', at: NOW - DAY, rev: big }] }));
  NM._resetNaturesForTest();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true, '판 상한 아래 — 한 번은 된다');
  // 관리자가 파일을 바로잡음(판을 작게)
  const fixed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  fixed.lastRev = NOW - DAY; for (const it of fixed.items) it.rev = NOW - DAY;
  fs.writeFileSync(FILE, JSON.stringify(fixed));
  NM._setNaturesRacyMsForTest(0);
  try {
    NM.natureState();
    const r = NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1c', expectRev: null }], { nature: 'general', reason: 'r' }, 'fadm', NOW + 1);
    assert.deepEqual([r.ok, r.code], [true, undefined], '예전에는 재시작 전까지 nature-rev-exhausted');
  } finally { NM._setNaturesRacyMsForTest(); }
});

test('G6(#10) 범위 계정 — 범위 밖 항목 문제의 수는 싣지 않고 \'다른 범위\' 표지만 · 저장 거절 사유도 수 없이', async () => {
  reset();
  fs.writeFileSync(FILE, JSON.stringify({ items: [
    { vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'appliance', reason: 'r', by: 'x', at: NOW - DAY },
    { vcenterId: 'vc-2', uuid: 'uu-vc2e', nature: 'bogus', reason: 'r', by: 'x', at: NOW - DAY },   // 읽을 수 없는 항목(범위 밖 vc-2)
    { vcenterId: 'vc-2', uuid: 'uu-vc2f', nature: 'general', reason: 'r', by: 'x', at: NOW - DAY },
    { vcenterId: 'vc-2', uuid: 'uu-vc2f', nature: 'general', reason: 'r2', by: 'x', at: NOW - DAY },   // 같은 열쇠 두 번(범위 밖)
  ] }));
  NM._resetNaturesForTest();
  const full = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
  assert.deepEqual([full.natureDropped, full.natureIssueElsewhere], [2, undefined], '전체 범위 — 수 그대로');
  const sc = (await send('sadm', 'GET', '/api/summary/os-actual')).body;
  assert.deepEqual([sc.natureDropped, sc.natureIssueElsewhere], [undefined, true], '범위 계정 — 범위 밖 수는 싣지 않는다');
  const av = (await send('sadm', 'GET', '/api/tools/guest-os/actual-vms')).body;
  assert.deepEqual([av.natureDropped, av.natureIssueElsewhere], [undefined, true]);
  const list = (await send('sadm', 'GET', URL)).body;
  assert.deepEqual([list.dropped, list.issueElsewhere], [undefined, true]);
  const w = await send('sadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:b', expectRev: null }] });
  assert.equal(w.status, 409);
  assert.doesNotMatch(w.body.reason, /\d+건/, '범위 밖 수를 말하지 않는다');
  assert.match(w.body.reason, /전체 범위 관리자/);
  assert.match((await send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:b', expectRev: null }] })).body.reason, /2건/, '전체 범위 — 수 그대로');
});

test('G7(#17) 법인 엣지 — 남은 지정 파일은 판정에 쓰지 않고 수만 알린다', async () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }, { vcenterId: 'vc-1', uuid: 'uu-vc1c', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  const central = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
  assert.equal(central.support.manual.appliance, 1, '중앙 — 판정을 바꾼 지정 1(c 는 제품 정보로 이미 어플라이언스)');
  const prev = { ...config.agent };
  config.agent.centralUrl = 'https://central.example'; config.agent.centralToken = 't';
  try {
    store.snapshot = SNAP();
    const st = NM.natureState();
    assert.deepEqual([st.map.size, st.edgeIgnored], [0, 2]);
    const s = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
    assert.deepEqual([s.support.manual, s.natureEdgeIgnored, s.support.appliance], [{ appliance: 0, general: 0 }, 2, central.support.appliance - 1]);
    const av = (await send('fadm', 'GET', '/api/tools/guest-os/actual-vms')).body;
    assert.deepEqual([av.natureEdge, av.natureEdgeIgnored, av.items.filter((r) => r.manual).length], [true, 2, 0]);
  } finally { config.agent.centralUrl = prev.centralUrl; config.agent.centralToken = prev.centralToken; store.snapshot = SNAP(); }
});

test('G8(#20 · #24) 손상 보존 파일이 심볼릭 링크여도 표지 · 보존 파일이 있는 동안 표지(정상 읽기 · 저장 뒤에도)', async () => {
  reset();
  const dir = path.dirname(FILE); const base = path.basename(FILE);
  for (const n of fs.readdirSync(dir)) if (n.startsWith(`${base}.corrupt`)) fs.rmSync(path.join(dir, n), { recursive: true });
  const target = path.join(dir, 'kept-elsewhere.json'); fs.writeFileSync(target, '{ 깨짐');
  const link = path.join(dir, `${base}.corrupt.${NOW}`); fs.symlinkSync(target, link);
  try {
    let st = NM.natureState();
    assert.deepEqual([st.corrupt, st.corruptFile?.name], [true, `${base}.corrupt.${NOW}`], '링크도 보존 파일이다');
    NM._setNaturesRacyMsForTest(0);   // 저장 직후 다시 읽지 않는 경로(막 바뀐 파일 창 없음) — 저장 자체가 표지를 지우지 않는지
    try {
      assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
      st = NM.natureState();
      assert.equal(st.corrupt, true, '저장해도 보존 파일이 있으면 남는다');
    } finally { NM._setNaturesRacyMsForTest(); }
    const dirOnly = path.join(dir, `${base}.corrupt.${NOW + 1}`); fs.mkdirSync(dirOnly);
    fs.rmSync(link);
    NM._resetNaturesForTest(); st = NM.natureState();
    assert.equal(st.corrupt, false, '폴더는 보존 파일이 아니다 · 링크를 지우면 풀린다');
    fs.rmSync(dirOnly, { recursive: true });
  } finally { try { fs.rmSync(link); } catch { /* */ } fs.rmSync(target, { force: true }); }
  // 감시기 계약 — 저장(commit) 직후(다시 읽기 전)에도 보존 파일이 있으면 표지(응답 캐시 열쇠 natureGenKey 는 다시 읽지 않고 이 값을 본다)
  const f2 = path.join(dir, 'wjf-g8.json'); const sib = `${f2}.corrupt.${NOW}`; fs.writeFileSync(sib, '{ 깨짐');
  try {
    const w = makeWatchedJsonFile(() => f2, { parse: JSON.parse, normalize: (v) => v, tag: 'g8', corruptSibling: true });
    w.load(); assert.equal(w.corrupt(), true, '없음 + 보존 파일');
    w.commit('{}', {}); assert.equal(w.corrupt(), true, '저장 직후에도');
    fs.rmSync(sib); w.commit('{"a":1}', { a: 1 }); assert.equal(w.corrupt(), false, '보존 파일을 지우면 저장이 푼다');
  } finally { fs.rmSync(sib, { force: true }); fs.rmSync(f2, { force: true }); }
});

test('G9(#25) 주 버전은 종류의 판 단위로 — Windows 10 · 11 기능 업데이트는 같은 판 · 서버 판 이름 전체 · 옛 윈도 판 이름 전체', () => {
  const cases = [
    ['windows-10|21H2|Pro', 'windows-10|22H2|Pro', false], ['windows-11|22H2|', 'windows-11|23H2|', false],
    ['windows-10|21H2|', 'windows-10|LTSC 2021|', true], ['windows-10|LTSC 2019|', 'windows-10|LTSC 2021|', true], ['windows-10|21H2|', 'windows-11|23H2|', true],
    ['windows-server|2012|', 'windows-server|2012 R2|', true], ['windows-server|SAC 1909|', 'windows-server|SAC 2004|', true], ['windows-server|2019|Std', 'windows-server|2019|DC', false],
    ['windows-legacy|8|', 'windows-legacy|8.1|', true], ['rocky|9.3|', 'rocky|9.4|', false], ['rocky|8.9|', 'rocky|9.4|', true], ['sles|15 SP4|', 'sles|15 SP5|', false],
    ['?Foo|3.1|', '?Foo|4.0|', true], ['windows-10||', 'windows-10|22H2|', false],
  ];
  for (const [a, b, want] of cases) assert.equal(majorChanged(a, b), want, `${a} → ${b}`);
});

test('G10(#29) Summary · 점검 카드의 수동 지정 수는 판정을 바꾼 지정만(자동 판정과 같은 지정은 정리 대상 — 수에 넣지 않는다)', () => {
  reset();
  // c 는 제품 정보로 이미 어플라이언스 — 어플라이언스 지정은 판정을 바꾸지 않는다 · a 는 바꾼다 · b(제품 정보 없음)를 일반 VM 으로 — 바꾸지 않는다
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }, { vcenterId: 'vc-1', uuid: 'uu-vc1c', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'general', reason: 'r' }, 'fadm', NOW + 1).ok, true);
  const natures = NM.natureLookup().map;
  const snap = SNAP();
  const vcs = snap.vcenters.filter((v) => v.id !== 'vc-3'); const vms = snap.vms.filter((v) => v.vcenterId !== 'vc-3');
  const sum = buildOsActual(vms, vcs, { now: NOW, natures });
  const probe = buildOsProbe(vms, vcs, [], { now: NOW, natures });
  assert.deepEqual(sum.support.manual, { appliance: 1, general: 0 });
  assert.deepEqual(probe.natureManual, { appliance: 1, general: 0 });
  assert.equal(sum.support.appliance - sum.support.manual.appliance, 1, '제품 정보로 판정 1(c) — 예전에는 0 으로 보였다');
});

test('G11(#1 · #26) Summary \'다시 확인\' 수 = 지정 목록의 \'다시 확인 · 기한 넘음\' 수(정리 대상은 빼고 — 같은 판정 naturePresenceOf)', async () => {
  reset();
  const old = NOW - 400 * DAY;
  fs.writeFileSync(FILE, JSON.stringify({ items: [
    { vcenterId: 'vc-1', uuid: 'uu-vc1a', vmId: 'vc-1:a', nature: 'appliance', reason: 'r', by: 'x', at: old },      // 판정을 바꿈 · 기한 넘음 → 다시 확인
    { vcenterId: 'vc-1', uuid: 'uu-vc1c', vmId: 'vc-1:c', nature: 'appliance', reason: 'r', by: 'x', at: old },      // 제품 정보로 이미 어플라이언스 → 정리 대상(자동 판정과 같음)
    { vcenterId: 'vc-1', uuid: 'uu-vc1b', vmId: 'vc-1:b', nature: 'general', reason: 'r', by: 'x', at: old },        // 원래 일반 VM → 정리 대상
    { vcenterId: 'vc-2', uuid: 'uu-vc2f', vmId: 'vc-2:f', nature: 'appliance', reason: 'r', by: 'x', at: NOW - DAY }, // 기한 안 → 정상
  ] }));
  NM._resetNaturesForTest();
  const s = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
  const list = (await send('fadm', 'GET', URL)).body;
  const reviewOld = list.rows.filter((r) => r.state === 'review' && r.why.includes('old')).length;
  assert.deepEqual(list.rows.map((r) => [r.vmName, r.state]).sort(), [['rocky-01', 'ok'], ['sec-proxy-01', 'review'], ['sec-proxy-02', 'cleanup'], ['web-ubuntu-031', 'cleanup']]);
  assert.deepEqual([s.natureReview.total, s.natureReview.old, reviewOld], [4, 1, 1], 'Summary 다시 확인 = 목록 다시 확인 · 기한 넘음(예전에는 3)');
  // 같은 셈 — 범위 계정
  const ss = (await send('sadm', 'GET', '/api/summary/os-actual')).body;
  assert.deepEqual([ss.natureReview.total, ss.natureReview.old], [3, 1]);
});

// ───────────── 디버깅 반복 2회차(2026-12-23) — 서버 쪽 확정 결함 고정 ─────────────
test('H1(#2 · #35 · #38) 법인 엣지 — 지정 파일은 판정 경로에 올리지 않는다: 있음 · 건수만 · 못 읽음 · 손상 · 항목 문제 표지 없음 · 손상 파일을 옮기지 않음', async () => {
  reset();
  const dir = path.dirname(FILE); const base = path.basename(FILE);
  const sibs = () => fs.readdirSync(dir).filter((n) => n.startsWith(`${base}.corrupt`));
  for (const n of sibs()) fs.rmSync(path.join(dir, n), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ items: [
    { vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'appliance', reason: 'r', by: 'x', at: NOW - DAY, unknownKey: 1 },   // 고쳐 읽을 항목
    { vcenterId: 'vc-1', uuid: 'bad uuid!', nature: 'appliance', at: NOW },                                         // 읽을 수 없는 항목
  ] }));
  NM._resetNaturesForTest();
  const prev = { ...config.agent };
  config.agent.centralUrl = 'https://central.example'; config.agent.centralToken = 't';
  try {
    store.snapshot = SNAP();
    let st = NM.natureState();
    assert.deepEqual([st.map.size, st.unreadable, st.corrupt, st.dropped, st.altered, st.edgeIgnored], [0, false, false, 0, 0, 2]);
    assert.deepEqual(NM.natureFlagsOf(st), { natureEdgeIgnored: 2 }, '쓰지 않는 파일의 건수만');
    const s = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
    assert.deepEqual([s.natureDropped, s.natureAltered, s.natureUnreadable, s.natureEdgeIgnored, s.support.manual], [undefined, undefined, undefined, 2, { appliance: 0, general: 0 }]);
    const l = (await send('fadm', 'GET', URL)).body;
    assert.deepEqual([l.central, l.dropped, l.altered, l.edgeIgnored, l.rows.length], [false, undefined, undefined, 2, 0]);
    // 손상 — 엣지는 옮기지 않는다 · '읽을 수 없는 파일' 하나만
    fs.writeFileSync(FILE, '{ "items": [ 깨짐');
    st = NM.natureState();
    assert.deepEqual([st.corrupt, st.unreadable, sibs().length, NM.natureFlagsOf(st)], [false, false, 0, { natureEdgeFileUnreadable: true }]);
    const s2 = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
    assert.deepEqual([s2.natureCorrupt, s2.natureUnreadable, s2.natureEdgeFileUnreadable, s2.support.manual], [undefined, undefined, true, { appliance: 0, general: 0 }]);
    assert.equal((await send('fadm', 'GET', URL)).body.edgeFileUnreadable, true);
    assert.ok(fs.existsSync(FILE), '원본이 그대로');
    fs.rmSync(FILE);
    assert.deepEqual(NM.natureFlagsOf(NM.natureState()), {}, '파일이 없으면 아무 표지도 없다');
  } finally { config.agent.centralUrl = prev.centralUrl; config.agent.centralToken = prev.centralToken; store.snapshot = SNAP(); NM._resetNaturesForTest(); }
});

test('H2(#40) 판 회복은 이 프로세스가 낸 보통 판 아래로 내리지 않는다 — 실행 중 파일이 옛 사본으로 돌아가도 같은 밀리초에 앞 판을 다시 내지 않는다', () => {
  reset();
  NM._setNaturesRacyMsForTest(0);
  try {
    const T0 = NOW + 5000;
    assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'alice', T0).ok, true);
    assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1b', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'bob', T0).ok, true);
    const bobRev = revOf(natureKey('vc-1', 'uu-vc1b'));
    // 한 시간 전 사본으로 되돌림(지정 없음 · lastRev 옛 값)
    fs.writeFileSync(FILE, JSON.stringify({ items: [], lastRev: NOW - H }));
    NM.natureState();
    assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1c', expectRev: null }], { nature: 'general', reason: 'r' }, 'carol', T0).ok, true);
    assert.equal(NM.setNatures([{ vcenterId: 'vc-2', uuid: 'uu-vc2e', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'dave', T0).ok, true);
    const revs = [revOf(KEY_C), revOf(natureKey('vc-2', 'uu-vc2e'))];
    assert.ok(revs.every((r) => r > bobRev), `앞서 낸 판(${bobRev})보다 커야 한다: ${revs}`);
    // 옛 화면(bob 의 판)의 다시 확인은 dave 의 지정에 통과하지 않는다
    assert.equal(NM.reviewNatures([{ vcenterId: 'vc-2', uuid: 'uu-vc2e', expectRev: bobRev }], 'x', T0).ok, false);
  } finally { NM._setNaturesRacyMsForTest(); }
});

test('H3(#11) 지정 파일 쓰기 실패 — 503 natureWriteFailed(아무것도 바뀌지 않음) · 파일 · 목록 · 감사 그대로 · 저널 한 줄', async () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);
  const before = fs.readFileSync(FILE, 'utf8');
  const auditN = listAudit({ limit: 500 }).items.filter((a) => a.action === 'os.nature').length;
  const origRename = fs.renameSync; const origWarn = console.warn; const warns = [];
  fs.renameSync = function renameFail(a, b) { if (String(b) === FILE) { const e = new Error('EACCES: permission denied'); e.code = 'EACCES'; throw e; } return origRename.apply(this, arguments); };
  console.warn = (...a) => { warns.push(a.join(' ')); };
  let r; let rv;
  try {
    r = await send('fadm', 'PUT', URL, { nature: 'general', reason: 'r2', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:b', expectRev: null }] });
    rv = await send('fadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: revOf(KEY_A) }] });
  } finally { fs.renameSync = origRename; console.warn = origWarn; }
  assert.deepEqual([r.status, r.body.code, rv.status, rv.body.code], [503, 'natureWriteFailed', 503, 'natureWriteFailed']);
  assert.match(r.body.reason, /아무것도 바뀌지 않았습니다/);
  assert.equal(fs.readFileSync(FILE, 'utf8'), before, '파일 그대로');
  assert.equal(NM.natureLookup().map.size, 1, '목록 그대로');
  assert.equal(listAudit({ limit: 500 }).items.filter((a) => a.action === 'os.nature').length, auditN, '감사 줄 없음');
  assert.equal(warns.filter((w) => /지정 파일을 쓰지 못했습니다\(EACCES\)/.test(w)).length, 1, '같은 원인은 한 줄');
  for (const f of fs.readdirSync(path.dirname(FILE))) if (f.startsWith(`${path.basename(FILE)}.`) && f.endsWith('.tmp')) fs.rmSync(path.join(path.dirname(FILE), f), { force: true });
  assert.equal((await send('fadm', 'PUT', URL, { nature: 'general', reason: 'r3', targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:b', expectRev: null }] })).status, 200, '권한이 돌아오면 다시 된다');
});

test('H4(#37) 겹친 고유 ID 지정의 다시 확인 · 되돌리기는 적힌 VM id · 이름을 그대로 둔다(스냅샷의 첫 VM 이름으로 덮지 않음)', async () => {
  reset();
  // vc-1 에 고유 ID 가 같은 VM 둘 — 첫 VM 은 clone-b
  const dupSnap = () => ({ ...SNAP(), vms: [vm('vc-1:z', 'vc-1', 'clone-b', C7, { instanceUuid: 'uu-vc1a' }), ...SNAP().vms] });
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', vmId: 'vc-1:a', vmName: 'sec-proxy-01', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'kim', NOW).ok, true);
  store.snapshot = dupSnap();
  try {
    const r = await send('fadm', 'POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: revOf(KEY_A) }] });
    assert.equal(r.status, 200);
    const e = NM.natureLookup().map.get(KEY_A);
    assert.deepEqual([e.vmId, e.vmName], ['vc-1:a', 'sec-proxy-01']);
    const line = listAudit({ limit: 500 }).items.find((a) => a.action === 'os.nature' && /다시 확인함/.test(a.detail));
    assert.equal(line.target, 'vc-1/sec-proxy-01');
    const rv = await send('fadm', 'PUT', URL, { nature: 'auto', targets: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: revOf(KEY_A) }] });
    assert.equal(rv.status, 200);
    const del = listAudit({ limit: 500 }).items.find((a) => a.action === 'os.nature' && /지움/.test(a.detail));
    assert.equal(del.target, 'vc-1/sec-proxy-01');
  } finally { store.snapshot = SNAP(); }
});

test('H5(#3 · #23) 글자 방향 제어 문자 — 사유 · 제품 이름 400 · 손으로 적은 파일은 지우고 고쳐 읽음 · 감사 줄에 남지 않음', async () => {
  reset();
  for (const [field, body] of [['reason', { reason: '사유\u202e끝' }], ['product', { reason: '사유', product: '제품\u2067' }], ['reason', { reason: '\u200f사유' }]]) {
    const r = await send('fadm', 'PUT', URL, { nature: 'appliance', ...body, targets: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', expectRev: null }] });
    assert.deepEqual([r.status, r.body.field], [400, field], JSON.stringify(body));
  }
  fs.writeFileSync(FILE, JSON.stringify({ items: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'appliance', product: '\u202eRLO제품', reason: '사유\u202e', by: 'k\u2066im', at: NOW - DAY }] }));
  NM._resetNaturesForTest();
  const st = NM.natureState();
  const e = st.map.get(KEY_A);
  assert.deepEqual([e.product, e.reason, e.by, st.altered], ['RLO제품', '사유', 'kim', 1]);
});

test('H6(#33) 앞의 BOM 은 손상이 아니다 — 지정 그대로', () => {
  reset();
  fs.writeFileSync(FILE, '\uFEFF' + JSON.stringify({ items: [{ vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'appliance', reason: 'r', by: 'x', at: NOW - DAY }] }));
  NM._resetNaturesForTest();
  NM._setNaturesRacyMsForTest(0);
  try { const st = NM.natureState(); assert.deepEqual([st.corrupt, st.unreadable, st.map.size], [false, false, 1]); } finally { NM._setNaturesRacyMsForTest(); }
});

test('H7(#12 · #13 · #19) 저장소 조회가 던지면 지정 목록은 200 · storeUnavailable · 그 줄은 \'확인 못 함\' · Summary 도 표지', async () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW - DAY).ok, true);
  const x = osDb();
  const orig = { since: x.st.changeOfVmSince, latest: x.st.latestOf, latestVc: x.st.latestOfVc };
  const boom = { all() { throw new Error('database disk image is malformed'); }, get() { throw new Error('database disk image is malformed'); } };
  x.st.changeOfVmSince = boom; x.st.latestOf = boom; x.st.latestOfVc = boom;
  try {
    store.snapshot = SNAP();
    const r = await send('fadm', 'GET', URL);
    assert.equal(r.status, 200);
    assert.equal(r.body.storeUnavailable, true);
    const row = r.body.rows.find((z) => z.uuid === 'uu-vc1a');
    assert.deepEqual([row.state, row.osChangeUnread], ['unknown', true], '정상이라 하지 않는다');
    const s = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
    assert.equal(s.storeUnavailable, true, '조회가 던진 VM 이 있으면 Summary 도 표지');
  } finally { Object.assign(x.st, { changeOfVmSince: orig.since, latestOf: orig.latest, latestOfVc: orig.latestVc }); store.snapshot = SNAP(); }
});

test('H8(#14 · #17 · #5) 지정 뒤 변경 — 게스트 조회 이력도 판정 코어로 읽고 · 줄 수와 관계없이 · Ubuntu 판(yy.mm)', () => {
  const run = (changes, base = NOW - 10 * DAY) => natureRows([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'appliance', at: base, rev: base }], {
    vmByKey: new Map([[KEY_A, { id: 'vc-1:a', name: 'a' }]]), rowsByVm: new Map(), scope: null, restVc: new Set(),
    latestOf: () => null, changesOf: (vc, u, since) => changes.filter((c) => c.at > since), now: NOW, admin: true, writable: null, vcNames: new Map() })[0];
  const g = (at, fromT, toT, fromL, toL) => ({ at, src: 'guest', from_text: fromT, to_text: toT, from_label: fromL, to_label: toL });
  let r = run([g(NOW - DAY, 'Rocky Linux 8.10 (Green Obsidian)', 'Rocky Linux 9.4 (Blue Onyx)', 'Linux|rocky|8.10', 'Linux|rocky|9.4')]);
  assert.deepEqual([r.state, r.why], ['review', ['osChanged']], '게스트 조회 Rocky 8 → 9');
  r = run([g(NOW - DAY, 'Microsoft Windows Server 2019 Standard', 'Microsoft Windows Server 2022 Standard', 'Windows|windows|10.0.17763', 'Windows|windows|10.0.20348')]);
  assert.deepEqual([r.state, r.why], ['review', ['osChanged']], '게스트 조회 Server 2019 → 2022');
  r = run([g(NOW - DAY, 'Rocky Linux 9.3 (Blue Onyx)', 'Rocky Linux 9.4 (Blue Onyx)', 'Linux|rocky|9.3', 'Linux|rocky|9.4')]);
  assert.equal(r.state, 'ok', '마이너는 아니다');
  // 주 버전 변경 하나 뒤에 마이너 60줄 — 묻히지 않는다(지금 OS 는 마지막 줄)
  const t = (at, f, to, fl, tl) => ({ at, src: 'tools', from_text: f, to_text: to, from_label: fl, to_label: tl });
  const many = [t(NOW - 9 * DAY, 'Rocky Linux 8.10', 'Rocky Linux 9.0', 'rocky|8.10|', 'rocky|9.0|')];
  for (let i = 0; i < 60; i += 1) many.push(t(NOW - 8 * DAY + i * H, `Rocky Linux 9.${i % 2}`, `Rocky Linux 9.${(i + 1) % 2}`, `rocky|9.${i % 2}|`, `rocky|9.${(i + 1) % 2}|`));
  r = run(many);
  assert.deepEqual([r.state, r.osChange.from, r.osChange.to], ['review', 'Rocky Linux 8.10', many.at(-1).to_text]);
  assert.equal(majorChanged('ubuntu|22.04 LTS|', 'ubuntu|22.10|'), true);
  assert.equal(majorChanged('ubuntu|23.04|', 'ubuntu|23.10|'), true);
  assert.equal(majorChanged('ubuntu|22.04 LTS|', 'ubuntu|22.04 LTS|Pro'), false);
});

test('H9(#17) osChangesSinceByKey — 지정 뒤 줄만 오래된 순으로 상한 없이(최근 50줄이 아니다)', async () => {
  const { osChangesSinceByKey } = await import('../src/inventory/osRecorder.js');
  const x = osDb();
  x.db.exec("DELETE FROM vm_os_change WHERE vc='vc-9'");
  for (let i = 0; i < 70; i += 1) x.st.changeIns.run('vc-9', 'uu-z', 'tools', 'vc-9:z', 'z', NOW + i, NOW + i - 1, 'a', 'b', `rocky|9.${i}|`, `rocky|9.${i + 1}|`);
  const rows = osChangesSinceByKey('vc-9', 'uu-z', NOW + 4);
  assert.equal(rows.length, 65);
  assert.deepEqual([rows[0].at, rows.at(-1).at], [NOW + 5, NOW + 69]);
  x.db.exec("DELETE FROM vm_os_change WHERE vc='vc-9'");
});

test('H10(#15 · #20 · #18) 데모로 채운 vCenter · 첫 병합 전 · 시각이 미래 — \'정리 대상\' 으로 단정하지 않는다', async () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-gone', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'kim', NOW - DAY).ok, true);
  const gone = () => (send('fadm', 'GET', URL)).then((r) => r.body.rows.find((z) => z.uuid === 'uu-gone'));
  assert.deepEqual([(await gone()).state, (await gone()).why], ['cleanup', ['missing']], '다 읽은 vCenter — VM 없음(대조)');
  store.snapshot = { ...SNAP(), vcenters: SNAP().vcenters.map((v) => (v.id === 'vc-1' ? { ...v, mock: true } : v)) };
  assert.deepEqual([(await gone()).state, (await gone()).present], ['unknown', null], '데모 vCenter');
  // 첫 병합 전 — 스냅샷에 아직 없는 vCenter 를 '등록에서 빠짐' 으로 보지 않는다(목 모드는 등록 파일이 없어 모든 지정이 그렇게 보였다).
  //   등록부에도 스냅샷에도 없는 vc-9 의 지정: 병합 뒤에는 '등록에서 빠짐'(정리 대상), 병합 전에는 모른다
  assert.equal(NM.setNatures([{ vcenterId: 'vc-9', uuid: 'uu-nine', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'kim', NOW - DAY + 5).ok, true);
  const nine = () => (send('fadm', 'GET', URL)).then((r) => r.body.rows.find((z) => z.uuid === 'uu-nine'));
  assert.deepEqual([(await nine()).state, (await nine()).why], ['cleanup', ['vcRemoved']], '병합 뒤(대조)');
  store.snapshot = { ...SNAP(), initial: true, vcenters: [], vms: [] };
  assert.deepEqual([(await nine()).state, (await nine()).why], ['unknown', []], '첫 병합 전 — 등록에서 빠졌다고 하지 않는다');
  assert.deepEqual([(await gone()).state, (await gone()).why], ['unknown', []], '첫 병합 전 — 없다고 단정하지 않는다');
  store.snapshot = SNAP();
  // 시각이 미래(시계가 앞서 있던 포탈) — 확인 못 함 · 이유
  const FUT = NOW + 400 * DAY;
  const r = natureRows([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', nature: 'appliance', at: FUT, rev: FUT }], { vmByKey: new Map([[KEY_A, { id: 'vc-1:a', name: 'a' }]]), rowsByVm: new Map(), scope: null, restVc: new Set(),
    latestOf: () => null, changesOf: () => [], now: NOW, admin: true, writable: null, vcNames: new Map() })[0];
  assert.deepEqual([r.state, r.why], ['unknown', ['futureAt']]);
});

test('H11(#16) 꺼진 어플라이언스의 저장된 제품 정보는 원문 출처(게스트 조회)와 관계없이 쓴다', async () => {
  const { pickVmOs } = await import('../src/inventory/osActual.js');
  const v = { id: 'vc-1:q', vcenterId: 'vc-1', name: 'q', powerState: 'POWERED_OFF' };   // 지금 Tools 보고 없음
  const row = { vapp_name: 'Acme Proxy', vapp_vendor: 'Acme', vapp_version: '1', observed_at: NOW - DAY, detail: null };
  const guestOf = () => ({ os: 'CentOS Linux 7 (Core)', osId: 'centos', osVersion: '7', family: 'Linux', okAt: NOW - H });
  const p = pickVmOs(v, { rest: false }, { latestOf: () => row, guestOf });
  assert.equal(p.src, 'guest');
  assert.deepEqual([p.appliance, p.product?.name], [true, 'Acme Proxy']);
});

test('H12(#36) 포탈 DB · 안내에 두 사용자 데이터 파일이 설명과 함께 있다', async () => {
  const { detailFor } = await import('../src/insights/portalDb.js');
  const { guideFor } = await import('../src/insights/dbGuide.js');
  for (const f of ['vm-nature-manual.json', 'vm-snapshot-holds.json']) {
    assert.ok(detailFor(f)?.keeps, `${f} 자세히`);
    assert.ok(guideFor(f)?.summary, `${f} 안내`);
  }
});

test('H13(시안 ③ · ①) 종류 · 버전 행의 수동 지정 수 · 점검 JSON 의 판 번호 · VM 목록 \'수동 지정만\' 필터 · 좁힌 응답 표지', async () => {
  reset();
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1a', expectRev: null }, { vcenterId: 'vc-1', uuid: 'uu-vc1c', expectRev: null }], { nature: 'appliance', reason: 'r' }, 'fadm', NOW).ok, true);   // a 는 바꿈 · c 는 자동 판정과 같음
  assert.equal(NM.setNatures([{ vcenterId: 'vc-1', uuid: 'uu-vc1c', expectRev: revOf(KEY_C) }], { nature: 'general', reason: 'r' }, 'fadm', NOW + 1).ok, true);   // c(제품 정보 있음)를 일반 VM 으로
  const s = (await send('fadm', 'GET', '/api/summary/os-actual')).body;
  const kind = (k) => s.classify.kinds.find((x) => x.kind === k);
  assert.deepEqual([kind('centos').manual, kind('centos').versions[0].manual], [{ appliance: 1, general: 0 }, { appliance: 1, general: 0 }]);
  assert.deepEqual(kind('ubuntu').manual, { appliance: 0, general: 1 });
  assert.equal(Object.hasOwn(kind('rocky'), 'manual'), false, '수동 지정이 없는 행에는 칸이 없다');
  assert.equal(s.natureReview.narrowed, undefined);
  assert.equal((await send('fadm', 'GET', '/api/summary/os-actual?power=on')).body.natureReview.narrowed, true);
  // 점검 JSON — 수와 판 번호만(이름 · 사유 · 지정자 없음) · 종류 행에는 수동 칸을 싣지 않는다
  const p = scopedOsProbe(USERS.fadm, store.get(), { now: NOW });
  assert.equal(p.natureRev, revOf(KEY_C), '파일이 마지막으로 낸 판');
  assert.deepEqual(p.natureManual, { appliance: 1, general: 1 });
  assert.equal(p.classify.kinds.some((k) => Object.hasOwn(k, 'manual')), false);
  assert.doesNotMatch(JSON.stringify([p.natureRev, p.natureManual]), /fadm|sec-proxy/);
  // 목록 필터 — 수동 지정한 VM 만(Summary 의 성격 필터에는 없다 — 모르는 값은 전체)
  const l = (await send('fadm', 'GET', '/api/tools/guest-os/actual-vms?nature=manual')).body;
  assert.deepEqual(l.items.map((r) => r.name).sort(), ['sec-proxy-01', 'web-ubuntu-031']);
  assert.equal((await send('fadm', 'GET', '/api/summary/os-actual?nature=manual')).body.filters.nature, 'all');
});
