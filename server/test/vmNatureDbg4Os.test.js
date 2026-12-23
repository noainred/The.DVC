import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 OS 인벤토리 DB 를 쓴다
/**
 * vmNatureDbg4Os.test.js — VM 성격 지정이 기대는 **재료**(제품 정보 · OS 근거) 쪽 디버깅 4회차(2026-12-23) 확정 결함 고정. 화면 · 저장 쪽은 vmNatureDbg4.test.js.
 *   P 구성(config)이 오지 않은 VM(접근 불가 등)의 빈 답은 '제품 정보 없음' 이 아니다 — 묻지 않고 마지막 값을 둔다 · 묻는 사이에 그렇게 됐으면 '읽지 못함' · 3.123 까지 거부를 NULL 로 적은 행도
 *   O OS 견주기 — 보고가 끊긴 VM 도 더 새로운 게스트 조회가 이긴다 · 같은 빌드의 LTSC 와 일반 판은 출처 차이일 뿐 · 견줄 수 없는 이름은 까닭을 따로 말한다
 *   K 점검 카드 — 저장소를 못 읽어 어플라이언스 판정이 달라졌을 수 있을 때만 표지를 싣는다
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { env } from './_fakeVcenter.js';

const DIR = process.env.CONFIG_DIR;
Object.assign(process.env, { DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'live', SSRF_ALLOW_LOOPBACK: 'true' });
delete process.env.CENTRAL_URL;

const H = 3_600_000; const DAY = 24 * H;
const NOW = Math.floor(Date.now() / H) * H;   // 정시 경계(docs/rules/common.md)

const { config } = await import('../src/config.js');
const { vmConfigUnread, parseVmGosProps, normalizeGos } = await import('../src/inventory/guestDetail.js');
const { parseObjectContent, MISSING_MAX } = await import('../src/vcenter/soapParse.js');
const { collectFromVCenterSoap } = await import('../src/vcenter/soapClient.js');
const { refreshVmCfg } = await import('../src/vmcfg/collect.js');
const VC = await import('../src/vmcfg/cache.js');
const { autoProductOf, decideNature, natureKey } = await import('../src/inventory/vmNature.js');
const { osDb, FILE: OS_DB_FILE, _resetOsDb } = await import('../src/inventory/osDb.js');
const REC = await import('../src/inventory/osRecorder.js');
const OSS = await import('../src/inventory/osStore.js');
const ACT = await import('../src/inventory/osActual.js');
const { identifyOs, identifyGuest, labelOfIdentity, confidentId } = await import('../src/inventory/osIdentity.js');
const { osChangeOf, natureStateOf, natureRows, shownOsDiffers } = await import('../src/inventory/natureView.js');
const { buildOsProbe } = await import('../src/inventory/osProbe.js');
const { scopedOsProbe } = await import('../src/routes/admin/opsSettings.js');
const { statusText } = await import('../../web/src/views/tools/realOsProbeText.js');

function resetDb() {
  OSS._resetOsStore(); REC._resetOsRecorder(); _resetOsDb();
  for (const f of [OS_DB_FILE(), `${OS_DB_FILE()}-wal`, `${OS_DB_FILE()}-shm`]) fs.rmSync(f, { recursive: true, force: true });
}
const VCS = [{ id: 'vcA', name: 'A', status: 'connected' }];
const C7 = { familyName: 'Linux', distroName: 'CentOS Linux', distroVersion: '7', prettyName: 'CentOS Linux 7 (Core)', architecture: 'X86', bitness: '64' };
const PRODUCT = { name: 'Backup Appliance', vendor: 'Acme', version: '7.1' };
const vm = (id, extra = {}) => ({ id: `vcA:${id}`, vcenterId: 'vcA', name: id, instanceUuid: `uu-${id}`, powerState: 'POWERED_ON', template: false, guestOS: 'CentOS 7 (64-bit)', cpuCount: 2, memMB: 4096, storageGB: 40, gos: null, ...extra });
const gosOf = (d, at = NOW - H, extra = {}) => normalizeGos({ at, asked: true, parse: 'ok', detailed: d, vapp: null, ...extra });
const record = (vms, now = NOW) => REC.runOsRecordOnce({ now, snap: { vcenters: VCS, vms }, unread: new Map() });

// ── P 구성이 오지 않은 VM ─────────────────────────────────────────────────────────

const PATHS = ['name', 'parent', 'guest.ipAddress'];
const miss = (...paths) => paths.map((path) => ({ path, fault: 'NoPermission' }));

test('P1 구성이 오지 않은 VM 가르기 — 접근 불가 · 무효는 늘 · 그 밖은 구성 칸이 없고 거부 표지도 없을 때 · 표지가 상한까지 찼으면 묻는다 · 증분 수집은 연결 상태로', () => {
  const o = (conn, version, extra = {}) => ({ props: { name: 'x', ...(conn ? { 'runtime.connectionState': conn } : {}), ...(version ? { 'config.version': 'vmx-19' } : {}) }, ...extra });
  const many = miss(...Array.from({ length: MISSING_MAX }, (_, i) => `summary.x${i}`));
  const rows = [
    ['연결됨 · 구성 옴', o('connected', true), false], ['호스트가 끊김 · 구성 옴(마지막 값)', o('disconnected', true), false], ['고아 · 구성 옴', o('orphaned', true), false],
    ['접근 불가', o('inaccessible', false), true], ['접근 불가인데 구성 칸은 옴', o('inaccessible', true), true], ['무효', o('invalid', true), true], ['대소문자', o('Inaccessible', true), true],
    ['고아 · 구성 안 옴', o('orphaned', false), true], ['연결됨 · 구성 안 옴(만드는 중)', o('connected', false), true], ['상태도 구성도 안 옴', o('', false), true],
    ['권한으로 거부 — 물어야 읽기 거부로 센다', o('connected', false, { missing: miss('config.version', 'config.instanceUuid') }), false],
    ['다른 칸만 거부', o('connected', false, { missing: miss(...PATHS) }), true],
    ['거부 표지가 상한까지 참 — 구성 칸의 표지가 잘렸을 수 있다', o('connected', false, { missing: many }), false], ['상한 바로 아래', o('connected', false, { missing: many.slice(1) }), true],
    ['증분 · 연결됨(표지를 받지 못한다)', o('connected', false, { missingUnknown: true }), false], ['증분 · 상태 모름', o('', false, { missingUnknown: true }), false],
    ['증분 · 고아', o('orphaned', false, { missingUnknown: true }), true], ['증분 · 고아 · 구성 옴', o('orphaned', true, { missingUnknown: true }), false], ['증분 · 접근 불가', o('inaccessible', true, { missingUnknown: true }), true],
    ['빈 객체', null, true],
  ];
  assert.deepEqual(rows.map(([what, x]) => [what, vmConfigUnread(x)]), rows.map(([what, , want]) => [what, want]));
});

test('P2 빈 답 읽기 — 구성 칸도 물었는데 오지 않았으면 제품 정보는 \'없음\' 이 아니라 읽지 못함 · 구성이 왔으면 없음 · 묻지 않은 옛 요청의 답은 그대로', () => {
  const g = (props, opt) => { const x = parseVmGosProps(props, NOW, { asked: true, configAsked: true, ...opt }); return [x.parse, x.vapp?.name ?? null, x.vappUnreadable === true]; };
  const detail = "familyName='Linux' distroName='CentOS Linux' distroVersion='7' prettyName='CentOS Linux 7 (Core)' bitness='64' architecture='X86'";
  assert.deepEqual(g({ 'guest.guestDetailedData': detail, 'config.version': 'vmx-19' }), ['ok', null, false], '구성이 왔고 제품 정보가 없다 — 없음');
  assert.deepEqual(g({ 'guest.guestDetailedData': detail }), ['ok', null, true], 'Tools 보고만 오고 구성이 빠졌다');
  assert.deepEqual(g({})[2], true, '아무것도 오지 않았다');
  assert.deepEqual(g({ 'config.version': 'vmx-19' }, { missing: miss('config.vAppConfig.product') })[2], true, '제품 정보만 거부');
  assert.deepEqual(g({ 'config.vAppConfig.product': '<VAppProductInfo><name>X</name></VAppProductInfo>' }), [null, 'X', false], '제품 정보가 왔으면 구성 칸이 없어도 그것이다');
  assert.deepEqual(g({ 'config.vAppConfig.product': '' }), ['empty', null, false].map((x, i) => (i ? x : null)), '제품 정보 칸이 빈 채로 왔다(빈 배열) — 읽었고 없다');
  assert.deepEqual(g({}, { configAsked: false })[2], false);
});

/** 가짜 vCenter — VM 의 상태(ok · inaccessible · denied · deniedAll)마다 인벤토리와 제품 정보 요청에 답한다. asked — 제품 정보를 물은 VM 목록(요청마다). */
async function fakeVc(vms) {
  const asked = [];
  const val = (n, v) => `<propSet><name>${n}</name><val xsi:type="xsd:string">${v}</val></propSet>`;
  const no = (...paths) => paths.map((p) => `<missingSet><path>${p}</path><fault><fault xsi:type="NoPermission"></fault><localizedMessage>x</localizedMessage></fault></missingSet>`).join('');
  const DENIED = ['runtime.host', 'resourcePool', 'summary.config.numCpu', 'summary.config.memorySizeMB', 'summary.config.guestFullName', 'summary.config.template', 'summary.quickStats.overallCpuUsage', 'summary.quickStats.guestMemoryUsage',
    'summary.storage.committed', 'summary.storage.uncommitted', 'guest.ipAddress', 'guest.net', 'guest.ipStack', 'guest.toolsRunningStatus', 'guest.toolsVersion', 'guest.toolsVersionStatus2', 'config.annotation', 'snapshot', 'layoutEx.file', 'config.version', 'config.instanceUuid'];
  const base = (r) => val('name', `n-${r}`) + val('runtime.powerState', 'poweredOn');
  const inv = (r, s) => base(r) + (s === 'inaccessible' ? val('runtime.connectionState', 'inaccessible') : val('runtime.connectionState', 'connected')
    + (s === 'denied' ? no('config.version', 'config.instanceUuid') : s === 'deniedAll' ? no(...DENIED) : val('config.version', 'vmx-19') + val('config.instanceUuid', `uu-${r}`)));
  const detail = val('guest.guestDetailedData', "architecture='X86' bitness='64' distroName='CentOS Linux' distroVersion='7' familyName='Linux' kernelVersion='3.10.0-1160' prettyName='CentOS Linux 7 (Core)'");
  const product = (r) => `<propSet><name>config.vAppConfig.product</name><val xsi:type="ArrayOfVAppProductInfo"><VAppProductInfo xsi:type="VAppProductInfo"><key>0</key><name>P-${r}</name><vendor>Acme</vendor><version>7.1</version></VAppProductInfo></val></propSet>`;
  const os = (r, s) => (s === 'inaccessible' || s === 'race' ? '' : s === 'denied' ? detail + no('config.vAppConfig.product', 'config.version') : s === 'deniedAll' ? no('guest.guestDetailedData', 'config.vAppConfig.product', 'config.version') : detail + product(r) + val('config.version', 'vmx-19'));
  const objects = (list) => env(`<RetrievePropertiesExResponse xmlns="urn:vim25"><returnval>${list.map(([r, body]) => `<objects><obj type="VirtualMachine">${r}</obj>${body}</objects>`).join('')}</returnval></RetrievePropertiesExResponse>`);
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
      const ok = (x) => { res.writeHead(200, { 'content-type': 'text/xml' }); res.end(x); };
      if (b.includes('<RetrieveServiceContent')) return ok(env('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector>'
        + '<viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><about><version>8.0.3</version><build>1</build><apiVersion>8.0.3.0</apiVersion></about></returnval></RetrieveServiceContentResponse>'));
      if (b.includes('<Login ')) return ok(env('<LoginResponse xmlns="urn:vim25"><returnval><key>s</key></returnval></LoginResponse>'));
      if (b.includes('<CreateContainerView')) return ok(env('<CreateContainerViewResponse xmlns="urn:vim25"><returnval type="ContainerView">session[1]view-1</returnval></CreateContainerViewResponse>'));
      if (b.includes('<RetrievePropertiesEx') && b.includes('type="ContainerView"')) return ok(objects(Object.entries(vms).map(([r, s]) => [r, inv(r, s)])));
      if (b.includes('<pathSet>config.vAppConfig.product</pathSet>')) {
        const refs = [...b.matchAll(/<obj type="VirtualMachine">([^<]+)<\/obj>/g)].map((m) => m[1]);
        asked.push({ refs: refs.sort(), paths: [...b.matchAll(/<pathSet>([^<]+)<\/pathSet>/g)].map((m) => m[1]) });
        return ok(objects(refs.map((r) => [r, os(r, vms[r])])));
      }
      if (b.includes('<RetrievePropertiesEx')) return ok(objects([]));
      return ok(env('<OkResponse xmlns="urn:vim25"/>'));
    });
  });
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  return { host: `http://127.0.0.1:${port}`, asked, close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }) };
}

test('P3 수집 한 번(가짜 vCenter) — 접근 불가 VM 에는 제품 정보를 묻지 않고 마지막 값 · 수는 상태에 · 권한으로 거부된 VM 은(속성 전부가 거부돼도) 물어서 \'읽기 거부\' · 묻는 사이에 구성이 사라지면 \'없음\' 이 아니라 읽지 못함', async () => {
  const vms = { 'vm-1': 'ok', 'vm-2': 'ok', 'vm-3': 'ok', 'vm-4': 'ok', 'vm-5': 'ok' };
  const vc = await fakeVc(vms); const keep = config.vmOsRefreshMs; const warn = console.warn; console.warn = () => {};
  try {
    config.vmOsRefreshMs = 1;   // 수집마다 모두 다시 묻는다
    const collect = async () => {
      await new Promise((r) => { setTimeout(r, 3); }); vc.asked.length = 0;
      const s = await collectFromVCenterSoap({ id: 'vc-p3', name: 'p3', host: vc.host, username: 'u', password: 'p', timeoutMs: 5000 });
      const st = VC.vmCfgStatus().vcenters.find((x) => x.vcenterId === 'vc-p3');
      return { asked: vc.asked.flatMap((x) => x.refs), noConfig: st.osNoConfig, gos: Object.fromEntries(s.vms.map((v) => [v.name.slice(2), [v.gos?.parse ?? null, v.gos?.vapp?.name ?? null, v.gos?.vappUnreadable === true]])) };
    };
    const good = (r) => ['ok', `P-${r}`, false];
    assert.deepEqual(await collect(), { asked: Object.keys(vms), noConfig: 0, gos: Object.fromEntries(Object.keys(vms).map((r) => [r, good(r)])) }, '모두 읽힘');
    Object.assign(vms, { 'vm-2': 'inaccessible', 'vm-3': 'denied', 'vm-4': 'deniedAll', 'vm-5': 'race' });
    const bad = await collect();
    assert.deepEqual([bad.asked, bad.noConfig], [['vm-1', 'vm-3', 'vm-4', 'vm-5'], 1]);
    assert.deepEqual(bad.gos, { 'vm-1': good('vm-1'), 'vm-2': good('vm-2'), 'vm-3': ['ok', null, true], 'vm-4': ['unreadable', null, true], 'vm-5': [null, null, true] });
    for (const r of Object.keys(vms)) vms[r] = 'ok';
    assert.deepEqual(await collect(), { asked: Object.keys(vms), noConfig: 0, gos: Object.fromEntries(Object.keys(vms).map((r) => [r, good(r)])) }, '돌아오면 다시 읽는다 · 센 수도 지워진다');
  } finally { config.vmOsRefreshMs = keep; console.warn = warn; await vc.close(); }
});

test('P4 접근 불가가 길어져도 — 어플라이언스 판정 · 경고 수 · 저장된 제품 정보가 그대로이고 \'일반 VM\' 지정은 \'지워도 판정이 같습니다\' 가 되지 않는다(건너뛴 경우 · 묻는 사이에 그렇게 된 경우 · 답의 모양 셋)', async () => {
  const xml = (...b) => `<propSet>${b.join('')}</propSet>`;
  const DETAIL = xml('<name>guest.guestDetailedData</name>', '<val xsi:type="xsd:string">architecture=\'X86\' bitness=\'64\' distroName=\'CentOS Linux\' distroVersion=\'7\' familyName=\'Linux\' prettyName=\'CentOS Linux 7 (Core)\'</val>');
  const PROD = xml('<name>config.vAppConfig.product</name>', '<val xsi:type="ArrayOfVAppProductInfo"><VAppProductInfo><key>0</key><name>Backup Appliance</name><vendor>Acme</vendor><version>7.1</version></VAppProductInfo></val>');
  const VERSION = xml('<name>config.version</name>', '<val xsi:type="xsd:string">vmx-19</val>');
  const MISS = '<missingSet><path>config.vAppConfig.product</path><fault><fault xsi:type="SystemError"></fault></fault></missingSet>';
  const SET = { vmCfgScan: false, vmOsScan: true, vmOsRefreshMs: 6 * H, vmOsPerCycle: 1000 };
  const T0 = NOW - 30 * H;
  for (const [shape, gone] of [['Tools 보고만', DETAIL], ['아무것도 안 옴', ''], ['제품 정보 표지', DETAIL + MISS]]) for (const skip of [true, false]) {
    const what = `${shape} · ${skip ? '건너뜀' : '묻는 사이'}`; const ref = `vm-${shape.length}${skip ? 's' : 'r'}`;
    resetDb(); let ok = true;
    const client = { sc: { apiVersion: '8.0.3.0' }, retrieveManyObjectProps: async (type, refs) => parseObjectContent(refs.map((r) => `<returnval><obj type="VirtualMachine">${r}</obj>${ok ? DETAIL + PROD + VERSION : gone}</returnval>`).join('')) };
    const step = async (now) => {
      await refreshVmCfg(client, 'vcA', [ref], { now, settings: SET, osSkip: ok || !skip ? null : new Set([ref]) });
      const v = vm(ref, { instanceUuid: ok ? `uu-${ref}` : '', connectionState: ok ? 'connected' : 'inaccessible', gos: VC.get('vcA', ref)?.os || null });
      await record([v], now); const latestOf = REC.osLatestBatch();
      const a = ACT.buildOsActual([v], VCS, { now, latestOf }); const p = ACT.pickVmOs(v, {}, { latestOf });
      return [a.support.appliance, a.support.ended, decideNature(p.product, { nature: 'general', at: T0 }).same, osDb().db.prepare('SELECT vapp_name FROM vm_os_latest').get()?.vapp_name];
    };
    const same = [1, 0, false, PRODUCT.name];
    assert.deepEqual(await step(T0), same, `${what} — 정상`);
    ok = false; assert.deepEqual(await step(T0 + 7 * H), same, `${what} — 접근 불가 7시간`);
    assert.deepEqual(await step(T0 + 14 * H), same, `${what} — 접근 불가 14시간`);
    ok = true; assert.deepEqual(await step(T0 + 15 * H), same, `${what} — 복구`);
  }
  VC._resetVmCfgCache();
});

test('P5 제품 정보 — 지금 읽기가 거부된 VM 은 저장된 \'없음\'(NULL)도 모름이다(3.123 까지는 거부를 NULL 로 적었다) · 지금 읽은 것이 없는 VM(꺼짐 · 재시작 직후)은 저장된 \'없음\' 그대로', async () => {
  const row = (name) => () => ({ vapp_name: name, vapp_vendor: name ? 'Acme' : null, vapp_version: null });
  const deny = { vappUnreadable: true };
  assert.deepEqual([autoProductOf(deny, row(null)), autoProductOf(null, row(null)), autoProductOf(deny, row(''))], [undefined, null, undefined]);
  assert.deepEqual([autoProductOf(null, row('')), autoProductOf(deny, row('X')).name, autoProductOf({}, row('X')), autoProductOf(deny, null)], [undefined, 'X', null, undefined]);
  // 저장소를 지난 뒤에도 — 옛 판이 거부를 NULL 로 적은 행이 있는 VM 에 '일반 VM' 지정
  resetDb(); const a = vm('old');
  await record([{ ...a, gos: gosOf(C7, NOW - 10 * H) }]);   // 옛 판 — vappUnreadable 표지 없이 NULL
  const denied = { ...a, gos: gosOf(C7, NOW - H, { vappUnreadable: true }) }; await record([denied]);
  const e = { vcenterId: 'vcA', uuid: a.instanceUuid, vmId: a.id, vmName: a.name, nature: 'general', at: NOW - 5 * DAY, by: 'x', reason: 'r', product: '' };
  const view = (v) => {
    const l = ACT.buildOsActualVms([v], VCS, { now: NOW, latestOf: REC.osLatestBatch(), natures: new Map([[natureKey('vcA', a.instanceUuid), e]]), manualSeen: true });
    const r = natureRows([e], { idx: null, rowsByVm: new Map([[natureKey('vcA', a.instanceUuid), l.items[0]]]), scope: null, changesOf: () => [], now: NOW, admin: true, writable: null, vcNames: new Map() })[0];
    return [l.items[0].productUnread === true, l.items[0].auto, r.state, r.why];
  };
  assert.deepEqual(view(denied), [true, null, 'unknown', ['productUnread']]);
  assert.deepEqual(view({ ...a, gos: null }), [false, 'general', 'cleanup', ['sameAsAuto']], '읽은 적이 있고 없었다 — 자동 판정도 일반 VM');
});

// ── O OS 견주기 ─────────────────────────────────────────────────────────────

test('O1 저장된 기준점과 게스트 조회 결과 — 지금 보고가 없는 VM 도 더 새롭고 확실한 게스트 조회가 이긴다 · 더 오래됐거나 확실하지 않으면 기준점 · 지금 확실한 보고가 있으면 그것', async () => {
  resetDb(); const a = vm('a');
  await record([{ ...a, gos: gosOf(C7, NOW - 20 * DAY) }], NOW - 20 * DAY + H);
  const guest = (os, osVersion, okAt) => ({ os, osId: '', osVersion, family: 'Linux', kernel: '', okAt });
  const pick = (gos, g) => { const p = ACT.pickVmOs({ ...a, gos }, {}, { latestOf: REC.osLatestBatch(), guestOf: () => g }); return [p.src, labelOfIdentity(p.id), p.at, p.uncertain, p.newerUnsure]; };
  const R94 = guest('Rocky Linux 9.4 (Blue Onyx)', '9.4', NOW - 2 * DAY);
  const anchor = ['stored', 'centos|7|', NOW - 20 * DAY, false, false];
  assert.deepEqual(pick(null, null), anchor);
  assert.deepEqual(pick(null, R94), ['guest', 'rocky|9.4|', NOW - 2 * DAY, false, false], '보고가 끊긴 VM(엣지가 새로 조회해 올렸다)');
  assert.deepEqual(pick(null, { ...R94, okAt: NOW - 21 * DAY }), anchor, '기준점보다 오래된 조회');
  assert.deepEqual(pick(null, { ...R94, okAt: NOW - 20 * DAY }), anchor, '같은 때');
  assert.deepEqual(pick(null, { ...R94, okAt: null }), anchor, '성공 시각을 모름');
  const vague = guest('CentOS Linux', '', NOW - DAY); assert.equal(confidentId(identifyGuest(vague)), false, '전제 — 판을 모른다');
  assert.deepEqual(pick(null, vague), anchor, '확실하지 않은 조회');
  // 지금 보고는 있는데 확실하지 않은 VM 도 같은 규칙(이전 동작) · 확실한 보고가 있으면 보고
  const unsure = gosOf({ familyName: 'Linux', distroName: 'CentOS Linux', prettyName: 'CentOS Linux' }); assert.equal(confidentId(identifyOs(unsure.detailed)), false);
  assert.deepEqual([pick(unsure, R94), pick(unsure, null)], [['guest', 'rocky|9.4|', NOW - 2 * DAY, false, false], ['stored', 'centos|7|', NOW - 20 * DAY, false, true]]);
  assert.deepEqual(pick(gosOf(C7), R94)[0], 'live');
  // 화면까지 — CentOS 7 로 보고 지정한 꺼진 VM 을 엣지가 조회해 Rocky 9.4 로 읽었다: '지정한 뒤 OS 가 바뀜' 이 뜬다(전에는 '정상')
  const e = { vcenterId: 'vcA', uuid: a.instanceUuid, vmId: a.id, vmName: 'a', nature: 'appliance', at: NOW - 10 * DAY, seenOs: 'centos|7|', seenOsSrc: 'tools', seenAuto: 'general' };
  const p = ACT.pickVmOs(a, {}, { latestOf: REC.osLatestBatch(), guestOf: () => R94 });
  const st = natureStateOf(e, { cur: ACT.seenOf(p), presenceOf: () => assert.fail('붙은 지정이다'), changesOf: () => [], now: NOW });
  assert.deepEqual([st.state, st.why, st.osChange.from, st.osChange.to], ['review', ['osChanged'], 'CentOS 7', 'Rocky Linux 9.4']);
});

test('O2 같은 빌드의 LTSC 와 일반 판 — 출처(Tools · 게스트 조회)가 다르면 바뀐 것이 아니다 · 같은 출처면 바뀐 것 · 빌드가 다르면 출처와 무관하게 바뀐 것 · 저장 거절(화면이 본 OS)도', () => {
  const tools = (name, build) => labelOfIdentity(identifyOs({ familyName: 'Windows', prettyName: `${name}, 64-bit (Build ${build}.1)`, buildNumber: String(build), bitness: '64' }));
  const guest = (name, build) => labelOfIdentity(identifyGuest({ os: `Microsoft ${name}`, osVersion: `10.0.${build}`, osId: '', family: 'Windows' }));
  const pairs = [['Windows 10 Enterprise 2015 LTSB', 'Windows 10 Enterprise', 10240], ['Windows 10 Enterprise 2016 LTSB', 'Windows 10 Enterprise', 14393], ['Windows 10 Enterprise LTSC 2019', 'Windows 10 Enterprise', 17763],
    ['Windows 10 Enterprise LTSC 2021', 'Windows 10 Enterprise', 19044], ['Windows 11 Enterprise LTSC 2024', 'Windows 11 Enterprise', 26100]].map(([l, g, b]) => [guest(l, b), tools(g, b)]);
  assert.deepEqual(pairs.map(([l]) => l.split('|')[1]), ['LTSB 2015', 'LTSB 2016', 'LTSC 2019', 'LTSC 2021', 'LTSC 2024'], '전제 — 게스트 조회는 채널을 안다');
  assert.deepEqual(pairs.map(([, g]) => g.split('|')[1]), ['1507', '1607', '1809', '21H2', '24H2'], '전제 — Tools 이름에는 표식이 없다');
  const run = (from, fromSrc, to, toSrc) => { const r = osChangeOf({ seenOs: from, seenOsSrc: fromSrc }, { cur: { label: to, src: toSrc }, changesOf: () => [], base: NOW - DAY }); return [!!r.change, r.unread]; };
  for (const [l, g] of pairs) {
    assert.deepEqual([run(l, 'guest', g, 'tools'), run(g, 'tools', l, 'guest')], [[false, false], [false, false]], `${l} ↔ ${g}`);
    assert.deepEqual([run(l, 'tools', g, 'tools'), run(g, 'guest', l, 'guest')], [[true, false], [true, false]], `${l} — 같은 출처: 채널을 실제로 바꿨다`);
    assert.deepEqual([shownOsDiffers(l, g), shownOsDiffers(g, l)], [false, false], `${l} — 저장`);
  }
  assert.deepEqual([run(pairs[2][0], 'guest', pairs[3][1], 'tools'), shownOsDiffers(pairs[2][0], pairs[3][1])], [[true, false], true], 'LTSC 2019 → 21H2 는 다른 빌드');
  assert.deepEqual([run(pairs[4][0], 'guest', pairs[3][1], 'tools')[0], run('windows-10|LTSC 2019|', 'guest', 'windows-11|24H2|', 'tools')[0]], [true, true], '10 ↔ 11');
});

test('O3 견줄 수 없는 이름 — 출처가 달라도 글자까지 같으면 같은 OS · 다르면 모르는 것이되 지금 OS 는 안다고(apart) · 지금 OS 를 모르면 apart 가 아니다', () => {
  const e = { vcenterId: 'vcA', uuid: 'u', nature: 'appliance', at: NOW - DAY, seenOs: '?Acme OS|3.1|', seenOsSrc: 'guest' };
  const st = (cur, rows = []) => { const s = natureStateOf(e, { cur: { auto: 'general', ...cur }, presenceOf: () => null, changesOf: () => rows, now: NOW }); return [s.state, s.osChangeUnread, s.osChangeApart]; };
  assert.deepEqual(st({ label: '?Acme OS|3.1|', src: 'tools' }), ['ok', false, false], '같은 이름 — 출처가 바뀌어도 같은 OS');
  assert.deepEqual(st({ label: '?Acme Linux|3.1|', src: 'tools' }), ['unknown', true, true], '이름이 다르다 — 바뀌었는지 모르지만 지금 OS 는 안다');
  assert.deepEqual(st({ label: 'rocky|9.4|', src: 'guest' }), ['unknown', true, true], '포탈이 그 사이 종류를 배웠을 수 있다');
  assert.deepEqual(st({ label: null, src: null }), ['unknown', true, false], '지금 OS 를 모른다');
  assert.deepEqual(st({ label: '?Acme Linux|3.1|', src: 'tools' }, undefined), ['unknown', true, true]);
  // 저장소를 못 읽었으면 까닭은 저장소다
  const s = natureStateOf(e, { cur: { auto: 'general', label: '?Acme Linux|3.1|', src: 'tools' }, presenceOf: () => null, changesOf: () => undefined, now: NOW });
  assert.deepEqual([s.osChangeUnread, s.osChangeApart], [true, false]);
  // 줄에 실린다(없으면 키도 없다)
  const row = (label) => natureRows([e], { idx: null, rowsByVm: new Map([[natureKey('vcA', 'u'), { id: 'x', name: 'x', auto: 'general', osLabel: label, osSrc: 'tools' }]]), scope: null, changesOf: () => [], now: NOW, admin: true, writable: null, vcNames: new Map() })[0];
  assert.deepEqual([row('?Acme Linux|3.1|').osChangeApart, 'osChangeApart' in row('?Acme OS|3.1|')], [true, false]);
});

// ── K 점검 카드 ─────────────────────────────────────────────────────────────

test('K1 점검 카드 — 저장소를 못 열거나 조회가 던지면, 제품 정보 읽기가 거부된 VM 이 있을 때만 표지(없으면 수에 영향이 없다) · 범위 밖의 거부는 말하지 않는다', async () => {
  resetDb(); const a = vm('a', { gos: gosOf(C7) }); const den = vm('b', { gos: gosOf(C7, NOW - H, { vappUnreadable: true }) }); const user = { username: 'f', role: 'admin' };
  await record([a, { ...den, gos: gosOf(C7, NOW - 2 * H, { vapp: PRODUCT }) }]);
  const probe = (vms, u = user, vcs = VCS) => { const p = scopedOsProbe(u, { vcenters: vcs, hosts: [], vms }, { now: NOW, statuses: [], demo: false }); return [p.storeUnavailable, p.total.vappUnreadable, p.classify.support?.appliance ?? null]; };
  assert.deepEqual([probe([a]), probe([a, den])].map((x) => x.slice(0, 2)), [[undefined, 0], [undefined, 1]], '저장소가 멀쩡하면 싣지 않는다');
  const x = osDb(); const orig = { latestOf: x.st.latestOf, latestOfVc: x.st.latestOfVc }; const boom = { all() { throw new Error('database is locked'); }, get() { throw new Error('database is locked'); } };
  Object.assign(x.st, { latestOf: boom, latestOfVc: boom });
  try { assert.deepEqual([probe([a]), probe([a, den])].map((y) => y[0]), [undefined, true], '조회가 던짐'); } finally { Object.assign(x.st, orig); }
  const err = console.error; const warn = console.warn; console.error = () => {}; console.warn = () => {};
  try {
    _resetOsDb(); for (const f of [OS_DB_FILE(), `${OS_DB_FILE()}-wal`, `${OS_DB_FILE()}-shm`]) fs.rmSync(f, { force: true }); fs.mkdirSync(OS_DB_FILE());
    assert.equal(REC.osLatestBatch(), null, '전제 — 저장소를 못 연다');
    assert.deepEqual([probe([a]), probe([a, den])].map((y) => y[0]), [undefined, true], '못 엶');
    const two = [...VCS, { id: 'vcB', name: 'B', status: 'connected' }]; const far = { ...den, id: 'vcB:b', vcenterId: 'vcB' };
    const scoped = { username: 's', role: 'admin', scope: { vcenters: ['vcA'] } };
    assert.deepEqual([probe([a, far], scoped, two)[0], probe([a, far], user, two)[0]], [undefined, true]);
  } finally { console.error = err; console.warn = warn; resetDb(); }
});

test('K2 점검 행의 상태 — 구성이 오지 않아 묻지 않은 VM 수가 실린다 · 못 읽으면 null · 화면 글에 덧붙고 색은 그대로(몇 대는 늘 있을 수 있다) · 0 이면 말하지 않는다', () => {
  const st = (extra) => buildOsProbe([vm('a')], VCS, [{ vcenterId: 'vcA', osAt: NOW, osAsked: true, osFetched: 1, ...extra }], { now: NOW }).vcenters[0].status.osNoConfig;
  assert.deepEqual([st({ osNoConfig: 3 }), st({ osNoConfig: 0 }), st({}), st({ osNoConfig: -1 }), st({ osNoConfig: 'x' })], [3, 0, null, null, null]);
  const said = ' · 구성을 읽지 못한 VM 1,200대는 묻지 않고 마지막 값을 둠';
  const text = (x) => { const t = statusText({ osAt: NOW, osAsked: true, ...x }, { collectSource: 'direct' }, {}); return [t.text.endsWith(said), t.text.includes('구성을 읽지 못한'), t.tone]; };
  assert.deepEqual([text({ osNoConfig: 1200 }), text({ osNoConfig: 0 }), text({ osNoConfig: null }), text({})], [[true, true, 'ok'], [false, false, 'ok'], [false, false, 'ok'], [false, false, 'ok']]);
  assert.deepEqual([text({ osNoConfig: 1200, osLeft: 5 }), text({ osNoConfig: 1200, osBackoffVms: 2 })], [[true, true, 'amber'], [true, true, 'amber']], '일부만 읽음 · 쉬는 VM 과 함께');
});
