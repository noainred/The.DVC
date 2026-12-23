// v3.54 — 실제 설치 OS 1단계(VMware Tools 보고 guestDetailedData · 어플라이언스 제품 정보 · 수집 점검).
// ① 파서(키=값 스캐너 · 이스케이프 · 형식 밖 · 상한 · 선형) ② 제품 정보 XML ③ API 판 · Tools 판 ④ vm.gos 모양 ⑤ 엣지 수신 정제(실제 진입 함수)
// ⑥ 수집기(이 요청만 SOAP 판 8.0.2.0 · 판 미달이면 묻지 않음 · 실패 격리) ⑦ 가짜 vCenter 로 SOAPAction 헤더 ⑧ 점검 집계 · 범위 ⑨ 배선 · 웹 문구 키.
import './_isolateConfig.js';   // 기본 설정 폴더 격리 — 직접 실행(--import 없이)에도 실제 server/config 에 쓰지 않는다(첫 import 여야 한다)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import {
  parseGuestDetailedData, parseVappProduct, detailedApiOk, gosPaths, parseVmGosProps, toolsVersionParts, toolsAtLeast,
  sanitizeVmGos, DETAIL_KEYS, GOS_SOAP_VERSION, normalizeGos, PARSE_OUTCOMES, cleanText, osUnreadableRetryMs, cleanRaw,
} from '../src/inventory/guestDetail.js';
import { buildOsProbe, noDetailReason, NO_DETAIL_REASONS, reportedOsName } from '../src/inventory/osProbe.js';
import { refreshVmCfg, _resetVmCfgRetry, isPathFault, vmCfgRetryOf, OS_UNREADABLE_RETRY_MS, OS_STATUS_RESET } from '../src/vmcfg/collect.js';
import { _resetVmCfgCache, get as cacheGet, statusOf, vmCfgStatus, setStatus } from '../src/vmcfg/cache.js';
import { sanitizeInventoryList } from '../src/routes/central.js';
import { scopedOsProbe } from '../src/routes/admin/opsSettings.js';
import { VimSoapClient } from '../src/vcenter/soapClient.js';
import { parseObjectContent } from '../src/vcenter/soapParse.js';
import { REASON_TEXT, reasonText, applianceOsText, readableOf, collectPhrase, OS_OFF_BANNER, showOsOffBanner, staleText, toolsCell, pct, n as numText, statusText, periodText, topText, managedText, archText, notAskedText, versionSortKey } from '../../web/src/views/tools/realOsProbeText.js';

const ROCKY = "architecture='X86' bitness='64' distroName='Rocky Linux' distroVersion='9.4' familyName='Linux' kernelVersion='5.14.0-427.13.1.el9_4.x86_64' prettyName='Rocky Linux 9.4 (Blue Onyx)'";

test('① 키=값 스캐너 — 아는 키 · 모르는 키 · 역슬래시 이스케이프 · 형식 밖 · 잘린 값', () => {
  const r = parseGuestDetailedData(ROCKY);
  assert.equal(r.ok, true);
  assert.equal(r.fields.distroName, 'Rocky Linux');
  assert.equal(r.fields.prettyName, 'Rocky Linux 9.4 (Blue Onyx)');
  assert.equal(r.fields.kernelVersion, '5.14.0-427.13.1.el9_4.x86_64');
  assert.deepEqual(r.extra, {});
  // 모르는 키는 extra(8개 상한) · 아는 키를 덮지 않는다
  const e = parseGuestDetailedData("prettyName='A' newKey='x' " + Array.from({ length: 12 }, (_, i) => `k${i}='v${i}'`).join(' '));
  assert.equal(e.fields.prettyName, 'A');
  assert.equal(Object.keys(e.extra).length, 8);
  assert.equal(e.extra.newKey, 'x');
  // 값 안의 \' · \\
  assert.equal(parseGuestDetailedData("prettyName='it\\'s \\\\ ok'").fields.prettyName, "it's \\ ok");
  // 형식 밖 조각은 건너뛰고 뒤의 정상 조각은 읽는다
  const g = parseGuestDetailedData("garbage ===  distroName='Ubuntu' bad=x distroVersion='22.04'");
  assert.deepEqual(g.fields, { distroName: 'Ubuntu', distroVersion: '22.04' });
  // 닫는 따옴표 없이 끝난 값은 버린다(지어내지 않는다)
  const u = parseGuestDetailedData("distroName='Rocky' prettyName='Rocky Linux 9");
  assert.deepEqual(u.fields, { distroName: 'Rocky' });
  // 빈 값은 키를 만들지 않는다 · 아무것도 못 읽으면 ok=false
  assert.equal(parseGuestDetailedData("distroName=''").ok, false);
  assert.equal(parseGuestDetailedData('완전히 다른 형식').ok, false);
  for (const x of [null, undefined, 3, {}, '', '   ']) assert.equal(parseGuestDetailedData(x), null);
  // 값 상한 256
  assert.equal(parseGuestDetailedData(`prettyName='${'a'.repeat(1000)}'`).fields.prettyName.length, 256);
});

test('① 선형 — 1MB 입력도 앞 4KB 만 한 번 훑는다(정규식 반복 없음)', () => {
  const big = "a='" + "\\'".repeat(500_000);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 50; i++) parseGuestDetailedData(big);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 500, `50회 ${ms.toFixed(1)}ms`);
  const big2 = 'x'.repeat(2_000_000);
  const t1 = process.hrtime.bigint();
  parseGuestDetailedData(big2);
  assert.ok(Number(process.hrtime.bigint() - t1) / 1e6 < 50);
});

test('② 어플라이언스 제품 정보 — 이름 · 제조사가 있는 첫 항목 · 엔티티 · 주소 칸은 싣지 않음', () => {
  const xml = '<VAppProductInfo><key>0</key><name></name><vendor></vendor></VAppProductInfo>'
    + '<VAppProductInfo><key>1</key><classId></classId><name>VMware vCenter Server</name><vendor>VMware Inc.</vendor><version>8.0.3.00300</version>'
    + '<fullVersion>8.0.3.00300 Build 24322831</fullVersion><vendorUrl>http://www.vmware.com</vendorUrl><appUrl>https://10.1.2.3:5480/</appUrl></VAppProductInfo>';
  const p = parseVappProduct(xml);
  assert.deepEqual(p, { name: 'VMware vCenter Server', vendor: 'VMware Inc.', version: '8.0.3.00300', fullVersion: '8.0.3.00300 Build 24322831' });
  assert.equal(parseVappProduct('<VAppProductInfo><name>A &amp; B</name></VAppProductInfo>').name, 'A & B');
  for (const x of [null, '', '<x/>', '<VAppProductInfo><key>0</key></VAppProductInfo>']) assert.equal(parseVappProduct(x), null);
});

test('③ API 판 · Tools 판', () => {
  assert.equal(GOS_SOAP_VERSION, '8.0.2.0');
  for (const [v, want] of [['8.0.3.0', true], ['8.0.2.0', true], ['8.0.2', true], ['8.0.1.0', false], ['8.0.0.1', false], ['7.0.3.0', false], ['9.0.0.0', true], ['8.1.0.0', true], ['', false], [null, false], ['abc', false]]) {
    assert.equal(detailedApiOk(v), want, String(v));
  }
  // config.version — 구성이 왔는지 가르는 칸(디버깅 4회차 — 접근 불가 VM 의 빈 답이 '제품 정보 없음' 으로 굳었다)
  assert.deepEqual(gosPaths(true), ['guest.guestDetailedData', 'config.vAppConfig.product', 'config.version']);
  assert.deepEqual(gosPaths(false), ['config.vAppConfig.product', 'config.version']);
  assert.deepEqual(toolsVersionParts('11328'), { major: 11, minor: 2, patch: 0 });
  assert.deepEqual(toolsVersionParts(12352), { major: 12, minor: 2, patch: 0 });
  for (const x of ['2147483647', '', 'abc', '0', '-5', null, '1e3']) assert.equal(toolsVersionParts(x), null, String(x));
  assert.equal(toolsAtLeast('11328', 11, 2), true);
  assert.equal(toolsAtLeast('11296', 11, 2), false, '11.1.0');
  assert.equal(toolsAtLeast('10346', 11, 2), false);
  assert.equal(toolsAtLeast('2147483647', 11, 2), null, '판을 모르면 참·거짓으로 단정하지 않는다');
});

test('④ vm.gos 모양 — 묻지 않았으면 detailed 를 읽지 않는다 · 못 읽은 원문만 raw', () => {
  const props = { 'guest.guestDetailedData': ROCKY, 'config.vAppConfig.product': '<VAppProductInfo><name>NSX</name><vendor>VMware</vendor></VAppProductInfo>' };
  const a = parseVmGosProps(props, 1000, { asked: true });
  assert.equal(a.asked, true);
  assert.equal(a.detailed.distroName, 'Rocky Linux');
  assert.equal(a.raw, null, '정상 보고는 원문을 싣지 않는다(스냅샷 크기)');
  assert.equal(a.extra, null);
  assert.equal(a.vapp.name, 'NSX');
  const b = parseVmGosProps(props, 1000, { asked: false });
  assert.equal(b.asked, false);
  assert.equal(b.detailed, null);
  assert.equal(b.vapp.name, 'NSX', '제품 정보는 판과 무관하게 읽는다');
  const c = parseVmGosProps({ 'guest.guestDetailedData': '전혀 다른 형식' }, 1000, { asked: true });
  assert.equal(c.detailed, null);
  assert.equal(c.raw, '전혀 다른 형식', '형식을 못 읽은 원문은 실측용으로 남긴다');
  const d = parseVmGosProps({}, 1000, { asked: true });
  assert.deepEqual(d, { at: 1000, asked: true, parse: null, detailed: null, extra: null, raw: null, vapp: null });
});

test('⑤ 엣지 수신 정제 — 아는 키만 · 글자만 · 상한 · 엣지 시각은 수신 시각 이하 · 실제 진입 함수(sanitizeInventoryList)', () => {
  const NOW = 2_000_000_000_000;
  assert.equal(sanitizeVmGos({ at: 1, asked: 'true' }, NOW), null, "9회차: asked 가 불리언이 아니면 모양이 틀린 값 — null(모름)");
  const g = sanitizeVmGos({
    at: NOW + 999_999, asked: false, detailed: { distroName: 'Rocky', prettyName: { x: 1 }, evil: 'x', kernelVersion: 'k'.repeat(999) },
    extra: { newKey: 'v', distroName: 'dup', 'bad key': 'x', obj: { a: 1 } }, raw: 5, vapp: { name: ['x'], vendor: 'V' }, more: 'x',
  }, NOW);
  assert.equal(g.at, NOW, '미래 시각은 수신 시각으로 자른다');
  assert.equal(g.asked, false);
  assert.equal(g.detailed, null, '묻지 않았으면 detailed 는 없다(파서 불변조건 — 점검 1회차)');
  assert.equal(g.extra, null);
  assert.equal(g.raw, null);
  const g2 = sanitizeVmGos({ asked: true, detailed: { distroName: 'Rocky', prettyName: { x: 1 }, evil: 'x', kernelVersion: 'k'.repeat(999) },
    extra: { newKey: 'v', distroName: 'dup', 'bad key': 'x', obj: { a: 1 } } }, NOW);
  assert.deepEqual(Object.keys(g2.detailed).sort(), ['distroName', 'kernelVersion']);
  assert.equal(g2.detailed.kernelVersion.length, 256);
  assert.deepEqual(g2.extra, { newKey: 'v' }, '아는 키 · 형식 밖 이름 · 객체 값은 extra 로 받지 않는다');
  assert.deepEqual(g.vapp, { name: null, vendor: 'V', version: null, fullVersion: null });
  assert.equal(Object.hasOwn(g, 'more'), false);
  for (const x of [null, 'x', [], 3]) assert.equal(sanitizeVmGos(x), null);
  assert.equal(sanitizeVmGos({ asked: true, detailed: { evil: 1 } }).detailed, null, '아는 키가 하나도 없으면 null');
  for (const x of [{}, { junk: 1 }, { detailed: { prettyName: 'X' } }]) assert.equal(sanitizeVmGos(x), null, `모양 없는 객체 ${JSON.stringify(x)} 는 null(묻지 않음으로 지어내지 않는다)`);
  // 실제 진입 함수
  const dropped = { notObject: 0, otherVcenter: 0, badId: 0, coerced: 0 };
  const out = sanitizeInventoryList([
    { id: 'vc1:vm-1', vcenterId: 'vc1', name: 'a', gos: { at: 1, asked: true, detailed: { distroName: 'Rocky' }, junk: 1 } },
    { id: 'vc1:vm-2', vcenterId: 'vc1', name: 'b', gos: 'not-an-object' },
    { id: 'vc1:vm-3', vcenterId: 'vc1', name: 'c' },
  ], 'vc1', 10, dropped);
  assert.deepEqual(out[0].gos.detailed, { distroName: 'Rocky' });
  assert.equal(Object.hasOwn(out[0].gos, 'junk'), false);
  assert.equal(out[1].gos, null);
  assert.equal(dropped.coerced, 1);
  assert.equal(Object.hasOwn(out[2], 'gos'), false, '보내지 않은 키는 만들지 않는다(= 미수집)');
});

function fakeClient({ apiVersion = '8.0.3.0', failOs = null } = {}) {
  const calls = [];
  return {
    calls,
    sc: { apiVersion },
    async retrieveManyObjectProps(type, refs, paths, chunk, opts) {
      calls.push({ type, refs: [...refs], paths: [...paths], opts: opts || null });
      const isOs = paths.includes('config.vAppConfig.product');
      if (isOs && failOs) throw new Error(failOs);
      return refs.map((ref) => ({
        type, ref,
        props: isOs ? { 'guest.guestDetailedData': ROCKY } : paths.includes('config.hardware.device') ? { 'config.hardware.device': '' } : { 'config.changeTrackingEnabled': 'true' },
      }));
    },
  };
}
const SET = { vmCfgScan: true, vmCfgRefreshMs: 1_800_000, vmCfgPerCycle: 10, vmDevRefreshMs: 21_600_000, vmDevPerCycle: 10, vmOsScan: true, vmOsRefreshMs: 21_600_000, vmOsPerCycle: 10 };
const NOW = 1_800_000_000_000;

test('⑥ 수집기 — 판 8.0.2 이상이면 이 요청만 SOAP 8.0.2.0 · 미만이면 제품 정보만 · 다른 종류는 예전 인자 그대로', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const c = fakeClient();
  const r = await refreshVmCfg(c, 'vcA', ['vm-1', 'vm-2'], { now: NOW, settings: SET });
  assert.equal(r.os.fetched, 2);
  assert.equal(r.os.asked, true);
  const os = c.calls.find((x) => x.paths.includes('config.vAppConfig.product'));
  assert.deepEqual(os.paths, ['guest.guestDetailedData', 'config.vAppConfig.product', 'config.version']);
  assert.deepEqual(os.opts, { soapVersion: '8.0.2.0' });
  for (const x of c.calls.filter((y) => y !== os)) assert.equal(x.opts, null, 'cfg · dev 요청은 판을 바꾸지 않는다(인자 4개)');
  assert.equal(c.calls.indexOf(os), c.calls.length - 1, '12회차: cfg → dev → os(마지막)');
  assert.equal(cacheGet('vcA', 'vm-1').os.detailed.distroName, 'Rocky Linux');
  assert.equal(statusOf('vcA').osAsked, true);
  assert.equal(statusOf('vcA').osApiVersion, '8.0.3.0');
  assert.equal(vmCfgStatus().vcenters.find((v) => v.vcenterId === 'vcA').os, 2);
  // 다음 주기 — 6시간 안에는 다시 묻지 않는다
  const c2 = fakeClient();
  const r2 = await refreshVmCfg(c2, 'vcA', ['vm-1', 'vm-2'], { now: NOW + 60_000, settings: SET });
  assert.equal(r2.os, null);
  // 판 미달 — 제품 정보만 묻고 SOAP 판은 그대로
  _resetVmCfgCache(); _resetVmCfgRetry();
  const old = fakeClient({ apiVersion: '8.0.1.0' });
  const r3 = await refreshVmCfg(old, 'vcB', ['vm-1'], { now: NOW, settings: SET });
  assert.equal(r3.os.asked, false);
  const os3 = old.calls.find((x) => x.paths.includes('config.vAppConfig.product'));
  assert.deepEqual(os3.paths, ['config.vAppConfig.product', 'config.version']);
  assert.equal(os3.opts, null, '판 미달이면 SOAP 판을 바꾸지 않는다(인자 4개)');
  assert.equal(cacheGet('vcB', 'vm-1').os.asked, false);
  // 판을 못 읽은 클라이언트(sc 없음)도 묻지 않는다
  _resetVmCfgCache();
  const none = fakeClient(); delete none.sc;
  assert.equal((await refreshVmCfg(none, 'vcC', ['vm-1'], { now: NOW, settings: SET })).os.asked, false);
});

test('⑥ 수집기 — vmOsScan 이 없는 설정(옛 호출)은 묻지 않는다 · 경로 오류는 os 만 쉬고 cfg 는 성공', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const c = fakeClient();
  const { vmOsScan, ...legacy } = SET;
  const r = await refreshVmCfg(c, 'vcA', ['vm-1'], { now: NOW, settings: legacy });
  assert.equal(r.os, null);
  assert.equal(c.calls.some((x) => x.paths.includes('config.vAppConfig.product')), false);
  assert.ok(vmOsScan);
  _resetVmCfgCache(); _resetVmCfgRetry();
  const bad = fakeClient({ failOs: 'SOAP 500: ServerFaultCode InvalidProperty guest.guestDetailedData' });
  const r2 = await refreshVmCfg(bad, 'vcA', ['vm-1'], { now: NOW, settings: SET });
  assert.match(r2.os.error, /InvalidProperty/);
  assert.equal(r2.cfg.fetched, 1, 'os 실패가 cfg 를 막지 않는다');
  assert.equal(r2.dev.fetched, 1, 'os 실패가 dev 를 막지 않는다');
  assert.ok(statusOf('vcA').osBackoffUntil > NOW);
  const n0 = bad.calls.length;
  const r3 = await refreshVmCfg(bad, 'vcA', ['vm-1'], { now: NOW + 60_000, settings: { ...SET, vmCfgRefreshMs: 1, vmDevRefreshMs: 1 } });
  assert.equal(r3.os, null, '경로 오류는 갱신 주기만큼 다시 묻지 않는다');
  assert.ok(bad.calls.slice(n0).every((x) => !x.paths.includes('config.vAppConfig.product')));
});

test('⑦ 가짜 vCenter — 이 요청만 SOAPAction 8.0.2.0 · 이어 받기도 같은 판 · 형식 밖 판은 기본 판', async () => {
  const seen = [];
  const ENV = (b) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${b}</soapenv:Body></soapenv:Envelope>`;
  const obj = (i) => `<objects><obj type="VirtualMachine">vm-${i}</obj><propSet><name>guest.guestDetailedData</name><val xsi:type="xsd:string">${ROCKY.replace(/'/g, '&apos;')}</val></propSet></objects>`;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (x) => { b += x; });
    req.on('end', () => {
      const m = /<(\w+) xmlns="urn:vim25">/.exec(b)?.[1] || '?';
      seen.push({ m, action: req.headers.soapaction });
      const body = m === 'RetrievePropertiesEx'
        ? `<RetrievePropertiesExResponse xmlns="urn:vim25"><returnval><token>T1</token>${obj(1)}</returnval></RetrievePropertiesExResponse>`
        : `<ContinueRetrievePropertiesExResponse xmlns="urn:vim25"><returnval>${obj(2)}</returnval></ContinueRetrievePropertiesExResponse>`;
      res.writeHead(200, { 'content-type': 'text/xml' }); res.end(ENV(body));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const c = new VimSoapClient({ host: `http://127.0.0.1:${srv.address().port}` });
    c.sc = { propertyCollector: 'propertyCollector' };
    const out = await c.retrieveManyObjectProps('VirtualMachine', ['vm-1', 'vm-2'], ['guest.guestDetailedData'], 250, { soapVersion: '8.0.2.0' });
    assert.equal(out.length, 2);
    assert.equal(parseGuestDetailedData(out[0].props['guest.guestDetailedData']).fields.distroName, 'Rocky Linux', '엔티티 복원 뒤 그대로 읽힌다');
    assert.deepEqual(seen.map((x) => x.action), ['"urn:vim25/8.0.2.0"', '"urn:vim25/8.0.2.0"']);
    seen.length = 0;
    await c.retrieveManyObjectProps('VirtualMachine', ['vm-1'], ['name']);
    assert.equal(seen[0].action, '"urn:vim25/8.0.0.1"', '판을 주지 않은 요청은 예전 판');
    seen.length = 0;
    await c.retrieveManyObjectProps('VirtualMachine', ['vm-1'], ['name'], 250, { soapVersion: '8.0.2.0"\r\nX-Evil: 1' });
    assert.equal(seen[0].action, '"urn:vim25/8.0.0.1"', '형식 밖 판은 헤더에 싣지 않는다');
  } finally { await new Promise((r) => srv.close(r)); }
});

const vm = (id, vc, o = {}) => ({ id: `${vc}:${id}`, vcenterId: vc, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', toolsVersion: '12352', guestOS: 'CentOS 7 (64-bit)', ...o });
const rocky = { at: 1, asked: true, detailed: { familyName: 'Linux', distroName: 'Rocky Linux', distroVersion: '9.4', prettyName: 'Rocky Linux 9.4 (Blue Onyx)', kernelVersion: 'k1' }, extra: null, raw: null, vapp: null };

test('⑧ 점검 집계 — 법인별 개수 · 종류 · 사유 · 어플라이언스 · VM 이름 없음', () => {
  const vms = [
    vm('vm-1', 'vc1', { name: 'secret-name-1', gos: rocky }),
    vm('vm-2', 'vc1', { name: 'secret-name-2', powerState: 'POWERED_OFF', gos: rocky }),
    vm('vm-3', 'vc1', { gos: { ...rocky, detailed: null }, toolsVersion: '10346' }),
    vm('vm-4', 'vc1', { gos: { ...rocky, detailed: null }, toolsStatus: 'NOT_RUNNING' }),
    vm('vm-5', 'vc2', {}),
    vm('vm-6', 'vc2', { gos: { ...rocky, asked: false, detailed: null } }),
    vm('vm-7', 'vc2', { template: true, gos: { ...rocky, detailed: null } }),
    vm('vm-8', 'vc2', { powerState: 'POWERED_OFF', gos: { ...rocky, detailed: null } }),
    vm('vm-9', 'vc2', { gos: { ...rocky, detailed: null }, toolsVersion: '2147483647' }),
    vm('vm-10', 'vc2', { gos: { ...rocky, detailed: null } }),
    vm('vm-11', 'vc2', { cfg: { managedBy: { extensionKey: 'com.vmware.vim.eam', type: 'cluster-agent' } },
      gos: { ...rocky, detailed: { familyName: 'Linux', distroName: 'VMware Photon OS', distroVersion: '4.0', prettyName: 'VMware Photon OS/Linux' }, vapp: { name: 'VMware vCenter Server', vendor: 'VMware Inc.', version: '8.0.3' } } }),
    vm('vm-12', 'vc2', { gos: { ...rocky, parse: 'malformed', detailed: null, raw: '이상한 형식', extra: { newKey: 'v' } } }),
  ];
  const p = buildOsProbe(vms, [{ id: 'vc1', name: 'OC1', version: '8.0.3' }, { id: 'vc2', name: 'OC2' }], [{ vcenterId: 'vc1', osAt: 5, osAsked: true, osApiVersion: '8.0.3.0' }], { now: 10 });
  assert.equal(p.total.vms, 11); assert.equal(p.total.templates, 1);
  assert.equal(p.total.detailed, 3); assert.equal(p.total.detailedOff, 1);
  assert.deepEqual(p.noDetail, { mockFill: 0, restFallback: 0, notRead: 1, notAsked: 1, legacyEdge: 0, unreadable: 0, emptyValues: 0, unparsed: 1, template: 1, toolsOld: 1, toolsNotRunning: 1, poweredOff: 1, toolsUnknown: 1, other: 1 },
    '형식을 못 읽은 보고(raw · extra)는 Tools 미보고(other)와 섞지 않는다');
  const oc1 = p.vcenters.find((r) => r.id === 'vc1');
  assert.equal(oc1.name, 'OC1'); assert.equal(oc1.detailed, 2); assert.equal(oc1.status.apiVersion, '8.0.3.0');
  assert.equal(p.vcenters.find((r) => r.id === 'vc2').status, null, '엣지 수집 vCenter 는 이 포탈에 상태가 없다');
  const rk = p.samples.find((s) => s.distroName === 'Rocky Linux');
  assert.equal(rk.count, 2); assert.equal(rk.poweredOn, 1);
  assert.deepEqual(rk.configOs, [{ value: 'CentOS 7 (64-bit)', count: 2 }], '설정값과 실제 값을 나란히 본다');
  const ph = p.samples.find((s) => s.distroName === 'VMware Photon OS');
  assert.equal(ph.appliance, 1);
  assert.equal(ph.managed, 1);
  assert.equal(rk.appliance, 0); assert.equal(rk.managed, 0);
  assert.equal(p.appliances[0].name, 'VMware vCenter Server');
  assert.deepEqual(p.appliances[0].os, [{ value: 'VMware Photon OS/Linux', count: 1 }]);
  assert.deepEqual(p.managedBy, [{ extensionKey: 'com.vmware.vim.eam', type: 'cluster-agent', count: 1 }]);
  assert.deepEqual(p.unparsed, [{ raw: '이상한 형식', parse: 'malformed', count: 1 }]);
  assert.deepEqual(p.extraKeys, [{ key: 'newKey', count: 1, example: 'v' }]);
  assert.equal(JSON.stringify(p).includes('secret-name'), false, '내려받는 파일에 VM 이름을 싣지 않는다');
  for (const k of NO_DETAIL_REASONS) assert.equal(typeof noDetailReason(vms[0]) === 'string', true, k);
});

test('⑧ 점검 범위 — 요청 필터보다 먼저 조회 범위 · 수집 상태도 같은 범위', () => {
  const snap = {
    vcenters: [{ id: 'vc1', name: 'OC1' }, { id: 'vc2', name: 'OC2' }],
    vms: [vm('vm-1', 'vc1', { gos: rocky }), vm('vm-2', 'vc2', { gos: rocky })],
  };
  const statuses = [{ vcenterId: 'vc1', osAt: 1 }, { vcenterId: 'vc2', osAt: 1, osError: 'vc2 비밀 오류' }];
  const scoped = { username: 'a', role: 'admin', scope: { vcenters: ['vc1'] } };
  const p = scopedOsProbe(scoped, snap, { statuses, now: 1 });
  assert.equal(p.scoped, true);
  assert.deepEqual(p.vcenters.map((r) => r.id), ['vc1']);
  assert.equal(p.total.vms, 1);
  assert.equal(JSON.stringify(p).includes('vc2 비밀 오류'), false);
  // 범위 밖 vCenter 를 요청 필터로 지정해도 비어 있다
  const q = scopedOsProbe(scoped, snap, { vcenterId: 'vc2', statuses, now: 1 });
  assert.equal(q.total.vms, 0); assert.deepEqual(q.vcenters, []);
  // 전체 범위 계정 + 요청 필터
  const full = scopedOsProbe({ username: 'b', role: 'admin' }, snap, { vcenterId: 'vc2', statuses, now: 1 });
  assert.equal(full.scoped, undefined);
  assert.deepEqual(full.vcenters.map((r) => r.id), ['vc2']);
});

test('⑨ 배선 — 수집기가 vm.gos 를 싣고 · 라우트가 관리자 전용 · 웹 문구 키가 서버 사유 키와 같다', () => {
  const soap = fs.readFileSync(new URL('../src/vcenter/soapClient.js', import.meta.url), 'utf8');
  assert.match(soap, /\.\.\.\(cfgEntry\?\.os \? \{ gos: cfgEntry\.os \} : \{\}\)/);
  assert.match(soap, /SOAPAction: `"urn:vim25\/\$\{typeof soapVersion === 'string' && SOAP_VERSION_RE\.test\(soapVersion\) \? soapVersion : '8\.0\.0\.1'\}"`/);
  const ops = fs.readFileSync(new URL('../src/routes/admin/opsSettings.js', import.meta.url), 'utf8');
  assert.match(ops, /adminRouter\.get\('\/os-scan\/probe', adminOnly,/);
  const central = fs.readFileSync(new URL('../src/routes/central.js', import.meta.url), 'utf8');
  assert.match(central, /o\.gos = v;/);
  assert.deepEqual(Object.keys(REASON_TEXT).sort(), [...NO_DETAIL_REASONS].sort());
  assert.ok(DETAIL_KEYS.includes('prettyName'));
  // 웹 숫자 표기 — 못 읽은 값은 '—', 분모 0 은 0% 가 아니라 '—'
  assert.equal(numText(null), '—'); assert.equal(pct(0, 0), '—'); assert.equal(pct(1, 4), '25%');
  assert.match(statusText({ osError: 'x' }).text, /^오류/);
});

test('⑧ 묶음 키 — 값에 구분자가 있어도 다른 OS 가 합쳐지지 않는다 · 확장 관리 VM 은 어플라이언스가 아니다', () => {
  const d1 = { ...rocky, detailed: { familyName: 'L|X', distroName: 'Y' } };
  const d2 = { ...rocky, detailed: { familyName: 'L', distroName: 'X|Y' } };
  const p = buildOsProbe([
    vm('vm-1', 'vc1', { gos: d1 }), vm('vm-2', 'vc1', { gos: d2 }),
    vm('vm-3', 'vc1', { gos: rocky, cfg: { managedBy: { extensionKey: 'com.vmware.vcHms', type: 'replica' } } }),
  ], [{ id: 'vc1' }], [], { now: 1 });
  assert.equal(p.samples.length, 3);
  const rk = p.samples.find((x) => x.distroName === 'Rocky Linux');
  assert.equal(rk.appliance, 0, '복제본(managedBy)을 어플라이언스로 세지 않는다');
  assert.equal(rk.managed, 1);
  assert.equal(p.total.vapp, 0); assert.equal(p.total.managed, 1);
});

test('⑥ 수집기 — 앞 종류가 예산을 다 쓰면 os 를 시작하지 않는다', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const c = fakeClient();
  const r = await refreshVmCfg(c, 'vcA', ['vm-1'], { now: NOW, budgetMs: 0, settings: SET });
  assert.equal(r.os, null);
  assert.equal(c.calls.length, 0);
  assert.equal(statusOf('vcA')?.osAt ?? null, null, '시작하지 않은 종류는 상태(osAt)를 갱신하지 않는다');
});

test('⑦ 가짜 vCenter — 예전 방식(RetrieveProperties) · 중간 실패 뒤 취소도 같은 판', async () => {
  const { config } = await import('../src/config.js');
  const ENV = (b) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${b}</soapenv:Body></soapenv:Envelope>`;
  const FAULT = ENV('<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>boom</faultstring></soapenv:Fault>');
  const seen = [];
  let mode = 'legacy';
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (x) => { b += x; });
    req.on('end', () => {
      const m = /<(\w+) xmlns="urn:vim25">/.exec(b)?.[1] || '?';
      seen.push({ m, action: req.headers.soapaction });
      let code = 200; let body;
      if (m === 'RetrieveProperties') body = ENV('<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="VirtualMachine">vm-1</obj><propSet><name>name</name><val xsi:type="xsd:string">a</val></propSet></returnval></RetrievePropertiesResponse>');
      else if (m === 'RetrievePropertiesEx') body = ENV('<RetrievePropertiesExResponse xmlns="urn:vim25"><returnval><token>T1</token><objects><obj type="VirtualMachine">vm-1</obj></objects></returnval></RetrievePropertiesExResponse>');
      else if (m === 'ContinueRetrievePropertiesEx') { code = 500; body = FAULT; }
      else body = ENV('<CancelRetrievePropertiesExResponse xmlns="urn:vim25"></CancelRetrievePropertiesExResponse>');
      res.writeHead(code, { 'content-type': 'text/xml' }); res.end(body);
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const saved = config.vcPropsPaging;
  try {
    const c = new VimSoapClient({ host: `http://127.0.0.1:${srv.address().port}` });
    c.sc = { propertyCollector: 'propertyCollector' };
    config.vcPropsPaging = false;
    await c.retrieveManyObjectProps('VirtualMachine', ['vm-1'], ['name'], 250, { soapVersion: '8.0.2.0' });
    assert.deepEqual(seen.map((x) => [x.m, x.action]), [['RetrieveProperties', '"urn:vim25/8.0.2.0"']], '예전 방식도 같은 판');
    seen.length = 0; mode = 'paged';
    config.vcPropsPaging = true;
    await assert.rejects(c.retrieveManyObjectProps('VirtualMachine', ['vm-1'], ['name'], 250, { soapVersion: '8.0.2.0' }));
    assert.deepEqual(seen.map((x) => x.m), ['RetrievePropertiesEx', 'ContinueRetrievePropertiesEx', 'CancelRetrievePropertiesEx']);
    assert.ok(seen.every((x) => x.action === '"urn:vim25/8.0.2.0"'), '취소 요청도 같은 판');
    assert.equal(mode, 'paged');
  } finally { config.vcPropsPaging = saved; await new Promise((r) => srv.close(r)); }
});

/* ---------------------------- 점검 1회차(반증 재현) 회귀 ---------------------------- */

test('R1 정제 불변조건 — 엣지의 모순된 조합을 파서 모양으로 되돌린다', () => {
  const NOW2 = 2_000_000_000_000;
  const a = sanitizeVmGos({ asked: false, detailed: { prettyName: 'X' }, raw: 'zz', extra: { a: 'b' } }, NOW2);
  assert.deepEqual([a.detailed, a.extra, a.raw], [null, null, null], '묻지 않았으면 detailed · extra · raw 없음');
  const b = sanitizeVmGos({ asked: true, detailed: { prettyName: 'X' }, raw: 'zz' }, NOW2);
  assert.equal(b.raw, null, 'detailed 가 있으면 raw 없음');
  assert.equal(sanitizeVmGos({ detailed: { prettyName: 'X' } }, NOW2), null, '9회차: asked 생략 = 모양이 틀린 값(null)');
  const d = sanitizeVmGos({ asked: true, raw: 'zz' }, NOW2);
  assert.equal(d.raw, 'zz', '물었고 못 읽은 원문은 남긴다');
  const p = buildOsProbe([vm('vm-1', 'vc1', { gos: a }), vm('vm-2', 'vc1', { gos: b })], [{ id: 'vc1' }], [], { now: 1 });
  assert.ok(p.total.detailed <= p.total.asked, '보고 있음은 물은 수를 넘지 않는다');
  assert.deepEqual(p.unparsed, []);
});

test('R1 샘플 — 아키텍처는 다른 줄 · addl · cpe · build 는 첫 값으로 덮지 않고 값별 개수', () => {
  const mk = (arch, addl, cpe) => ({ ...rocky, detailed: { familyName: 'Linux', distroName: 'Ubuntu', distroVersion: '22.04', prettyName: 'Ubuntu 22.04.3 LTS', bitness: '64', architecture: arch, distroAddlVersion: addl, cpeString: cpe } });
  const p = buildOsProbe([
    vm('vm-1', 'vc1', { gos: mk('X86', 'jammy', 'cpe:1') }), vm('vm-2', 'vc1', { gos: mk('Arm', 'jammy-arm', 'cpe:2') }),
    vm('vm-3', 'vc1', { gos: mk('Arm', 'jammy-arm', 'cpe:3') }), vm('vm-4', 'vc1', { gos: mk('X86', 'jammy', 'cpe:1') }),
  ], [{ id: 'vc1' }], [], { now: 1 });
  assert.equal(p.schema, 20);   // v3.62: otherBreakdown · classify · v3.80: natureManual · 20: osNoConfig · storeUnavailable
  const x86 = p.samples.find((s) => s.architecture === 'X86');
  const arm = p.samples.find((s) => s.architecture === 'Arm');
  assert.equal(x86.count, 2); assert.equal(arm.count, 2);
  assert.deepEqual(arm.cpeString, [{ value: 'cpe:2', count: 1 }, { value: 'cpe:3', count: 1 }]);
  assert.deepEqual(arm.distroAddlVersion, [{ value: 'jammy-arm', count: 2 }]);
  assert.deepEqual(x86.buildNumber, []);
});

test('R1 수집 스위치 — VM_CFG_SCAN 을 꺼도 os 는 돌고, os 만 끄면 cfg · dev 는 돈다', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const c = fakeClient();
  const r = await refreshVmCfg(c, 'vcA', ['vm-1'], { now: NOW, settings: { ...SET, vmCfgScan: false } });
  assert.equal(r.os.fetched, 1);
  assert.equal(r.cfg, null); assert.equal(r.dev, null);
  assert.ok(c.calls.every((x) => x.paths.includes('config.vAppConfig.product')), 'cfg · dev 요청은 없다');
  _resetVmCfgCache(); _resetVmCfgRetry();
  const c2 = fakeClient();
  const r2 = await refreshVmCfg(c2, 'vcA', ['vm-1'], { now: NOW, settings: { ...SET, vmOsScan: false } });
  assert.equal(r2.os, null); assert.equal(r2.cfg.fetched, 1); assert.equal(r2.dev.fetched, 1);
  assert.deepEqual(await refreshVmCfg(c2, 'vcB', ['vm-1'], { now: NOW, settings: { ...SET, vmCfgScan: false, vmOsScan: false } }), { skipped: 'off' });
});

test('R1 경로 오류 판정 — fault 타입 · 타입 이름만 · \'version\' 단어 같은 일시 장애는 쉬지 않는다', async () => {
  assert.equal(isPathFault(Object.assign(new Error('SOAP 500: boom'), { fault: 'InvalidProperty' })), true);
  assert.equal(isPathFault(new Error('SOAP 500: ServerFaultCode InvalidPropertyFault guest.x')), true);
  assert.equal(isPathFault(new Error('SOAP 500: InvalidRequest')), true);
  for (const m of ['SOAP 503: Service version mismatch — retry later', 'request timed out', 'fetch failed', 'vCenter 수집 데드라인']) assert.equal(isPathFault(new Error(m)), false, m);
  _resetVmCfgCache(); _resetVmCfgRetry();
  const bad = fakeClient({ failOs: 'SOAP 503: Service version mismatch — retry later' });
  await refreshVmCfg(bad, 'vcA', ['vm-1'], { now: NOW, settings: SET });
  assert.equal(statusOf('vcA').osBackoffUntil, 0, '일시 장애로 6시간 쉬지 않는다');
});

test('R1 점검 라우트 본문 — 상태는 vCenter 마다(64개 상한 없음) · 수집 설정 · 데모 · 행의 수집 경로', () => {
  _resetVmCfgCache();
  const vcs = Array.from({ length: 70 }, (_, i) => ({ id: `vc${i}`, name: `VC${i}`, ...(i % 2 ? { collectSource: 'site' } : {}) }));
  for (const vc of vcs) setStatus(vc.id, { osAt: 5, osAsked: true });
  const p = scopedOsProbe({ username: 'a', role: 'admin' }, { vcenters: vcs, vms: [] }, { now: 10, settings: { vmCfgScan: true, vmOsScan: true, vmOsRefreshMs: 3_600_000, vmOsPerCycle: 500 }, demo: false });
  assert.equal(p.vcenters.length, 70);
  assert.ok(p.vcenters.filter((r) => r.collectSource === 'direct').every((r) => r.status && r.status.osAt === 5), '65번째 이후도 상태가 있다(직접 수집)');
  assert.ok(p.vcenters.filter((r) => r.collectSource === 'site').every((r) => r.status === null), '엣지 수집 행에는 이 포탈 상태를 붙이지 않는다(2회차)');
  assert.ok(p.vcenters.some((r) => r.id === 'vc68' && r.status), '65번째 이후 직접 수집 vCenter');
  assert.deepEqual(p.collect, { cfgEnabled: true, osEnabled: true, refreshMs: 3_600_000, perCycle: 500, unreadableRetryMs: 1_800_000 });
  assert.equal(p.demo, undefined);
  assert.equal(p.vcenters.find((r) => r.id === 'vc1').collectSource, 'site');
  assert.equal(p.vcenters.find((r) => r.id === 'vc0').collectSource, 'direct');
  assert.equal(scopedOsProbe({ role: 'admin' }, { vcenters: [], vms: [] }, { now: 1, demo: true }).demo, true);
  assert.deepEqual(scopedOsProbe({ role: 'admin' }, { vcenters: [], vms: [] }, { now: 1, demo: false, settings: { vmCfgScan: false, vmOsScan: false } }).collect,
    { cfgEnabled: false, osEnabled: false, refreshMs: null, perCycle: null, unreadableRetryMs: null }, '꺼짐 · 주기 미상은 그대로 말한다(숫자를 지어내지 않는다)');
  _resetVmCfgCache();
});

test('R1 화면 문구 — 상태가 없는 이유를 단정하지 않는다 · 주기는 응답 값', () => {
  const ok = { collect: { osEnabled: true } };
  assert.equal(statusText(null, { collectSource: 'site' }, ok).text, '엣지 수집(상태는 엣지에)');
  assert.equal(statusText(null, { collectSource: 'direct' }, ok).text, '이 포탈 수집 기록 없음(수집 전 · 접속 실패 등)');
  assert.equal(statusText(null, { collectSource: 'direct' }, { collect: { osEnabled: false } }).text, '이 포탈의 실제 OS 수집 꺼짐');
  assert.equal(statusText(null, { collectSource: 'site' }, { demo: true }).text, '데모 데이터(수집 상태 없음)');
  assert.match(statusText({ osAt: 1, osAsked: true }, { collectSource: 'direct' }, ok).text, /Tools 보고 요청/);
  assert.equal(periodText(21_600_000), '6시간'); assert.equal(periodText(300_000), '5분'); assert.equal(periodText(5_400_000), '90분');
  for (const x of [null, undefined, 0, -1, NaN, '6h']) assert.equal(periodText(x), null);
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.equal(/\d+\s*시간 주기/.test(jsx), false, '주기 숫자를 화면에 박지 않는다');
  assert.match(jsx, /useEffect\(\(\) => \{ setData\(null\); setErr\(null\); load\(\); \}, \[scope\]\)/, '범위가 바뀌면 이전 오류를 지운다');
});

/* ---------------------------- 점검 2회차(반증 재현) 회귀 ---------------------------- */

test('R2 값별 개수 목록 — 잘라낸 종류 수를 싣는다 · fullVersion 은 값별 개수', () => {
  const vms = Array.from({ length: 9 }, (_, i) => vm(`vm-${i}`, 'vc1', {
    guestOS: `cfg-${i}`,
    gos: { ...rocky, detailed: { ...rocky.detailed, kernelVersion: i < 8 ? `k${i}` : undefined }, vapp: { name: 'VMware vCenter Server', vendor: 'VMware Inc.', version: '8.0.3', fullVersion: `8.0.3 Build 2400000${i % 8}` } },
  }));
  const p = buildOsProbe(vms, [{ id: 'vc1' }], [], { now: 1 });
  const rk = p.samples[0];
  assert.equal(rk.kernels.length, 5); assert.equal(rk.kernelsOmitted, 3, '커널 8종 중 5종만 싣고 3종 생략을 밝힌다');
  assert.equal(rk.configOs.length, 5); assert.equal(rk.configOsOmitted, 4);
  for (const k of ['distroAddlVersion', 'cpeString', 'buildNumber', 'toolsGuestId']) assert.equal(rk[`${k}Omitted`], 0, k);
  const ap = p.appliances[0];
  assert.equal(ap.count, 9); assert.equal(Object.hasOwn(ap, 'fullVersion'), false);
  assert.equal(ap.fullVersions.length, 5); assert.equal(ap.fullVersionsOmitted, 3);
  assert.equal(ap.fullVersions.reduce((a, x) => a + x.count, 0), 6, '상위 5종(8.0.3 Build 24000000 은 2대)');
  assert.equal(ap.osOmitted, 0);
  assert.equal(topText(rk.kernels, 2, rk.kernelsOmitted), 'k0 (1대) · k1 (1대) 외 6가지');
  assert.equal(topText([], 3, 4), '—');
});

test('R2 형식 못 읽은 보고 수 — 가짓수 상한과 무관한 전체 VM 수', () => {
  const vms = Array.from({ length: 60 }, (_, i) => vm(`vm-${i}`, 'vc1', { gos: { ...rocky, parse: 'malformed', detailed: null, raw: `weird-${i}` } }));
  const p = buildOsProbe(vms, [{ id: 'vc1' }], [], { now: 1 });
  assert.equal(p.unparsed.length, 50); assert.equal(p.unparsedOmitted, 10);
  assert.equal(p.total.unparsedVms, 60);
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /t\.unparsedVms/, '화면은 목록 합이 아니라 전체 수를 쓴다');
  assert.match(jsx, /data\.unparsedOmitted/); assert.match(jsx, /data\.appliancesOmitted/); assert.match(jsx, /data\.extraKeysOmitted/);
  assert.match(jsx, /<th>아키텍처<\/th>/);
});

test('R2 서로게이트 — 상한 경계에서 짝 잃은 글자를 남기지 않는다', () => {
  const r = parseGuestDetailedData(`prettyName='a${'😀'.repeat(200)}'`);
  assert.equal(r.fields.prettyName.isWellFormed(), true);
  assert.ok(r.fields.prettyName.length <= 256);
  const g = sanitizeVmGos({ asked: true, detailed: { prettyName: `a${'😀'.repeat(200)}` } }, 1);
  assert.equal(g.detailed.prettyName.isWellFormed(), true);
  assert.equal(parseVappProduct(`<VAppProductInfo><name>a${'😀'.repeat(100)}</name></VAppProductInfo>`).name.isWellFormed(), true);
});

test('R2 엣지 수집 행에는 이 포탈의 상태를 붙이지 않는다 · 시스템 VM 은 구성을 읽은 VM 이 분모', () => {
  const p = buildOsProbe([
    vm('vm-1', 'vcS', { cfg: { managedBy: { extensionKey: 'x', type: 'y' } } }), vm('vm-2', 'vcS', {}),
    vm('vm-3', 'vcD', {}),
  ], [{ id: 'vcS', collectSource: 'site' }, { id: 'vcD' }], [{ vcenterId: 'vcS', osAt: 5, osError: '낡은 오류' }, { vcenterId: 'vcD', osAt: 7 }], { now: 10 });
  const s = p.vcenters.find((r) => r.id === 'vcS'); const d = p.vcenters.find((r) => r.id === 'vcD');
  assert.equal(s.status, null, '직접 수집 시절의 낡은 상태가 엣지 수집 행에 남지 않는다');
  assert.equal(d.status.osAt, 7);
  assert.equal(s.cfgRead, 1); assert.equal(s.managed, 1); assert.equal(d.cfgRead, 0); assert.equal(p.total.cfgRead, 1);
  assert.equal(managedText(0, 0, 5), '—', '구성을 하나도 못 읽었으면 0 이 아니라 —');
  assert.equal(managedText(1, 1, 2), '읽은 1대 중 1');
  assert.equal(managedText(2, 5, 5), '2');
  assert.equal(archText({ architecture: 'X86', bitness: '64' }), 'X86 · 64bit'); assert.equal(archText({}), '—');
});

test('R2 엣지 시각 원본 — 수신 시각으로 잘랐을 때만 edgeAt', () => {
  const NOW2 = 2_000_000_000_000;
  const f = sanitizeVmGos({ at: NOW2 + 5000.7, asked: true }, NOW2);
  assert.equal(f.at, NOW2); assert.equal(f.edgeAt, NOW2 + 5000);
  const past = sanitizeVmGos({ at: NOW2 - 5000, asked: true }, NOW2);
  assert.equal(past.at, NOW2 - 5000); assert.equal(Object.hasOwn(past, 'edgeAt'), false);
});

/* ---------------------------- 점검 3회차(반증 재현) 회귀 ---------------------------- */

test('R3 판이 바뀌면 주기를 기다리지 않고 다시 묻는다 · 판은 대상이 0 이어도 상태에', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const refs = Array.from({ length: 3 }, (_, i) => `vm-${i}`);
  const old = fakeClient({ apiVersion: '8.0.1.0' });
  await refreshVmCfg(old, 'vcU', refs, { now: NOW, settings: SET });
  assert.equal(cacheGet('vcU', 'vm-0').os.asked, false);
  const nu = fakeClient({ apiVersion: '8.0.3.0' });
  const r = await refreshVmCfg(nu, 'vcU', refs, { now: NOW + 60_000, settings: SET });
  assert.equal(r.os.due, 3, '6시간을 기다리지 않는다');
  assert.equal(r.os.asked, true);
  assert.equal(cacheGet('vcU', 'vm-2').os.detailed.distroName, 'Rocky Linux');
  const r2 = await refreshVmCfg(fakeClient({ apiVersion: '8.0.3.0' }), 'vcU', refs, { now: NOW + 120_000, settings: SET });
  assert.equal(r2.os, null, '다 바뀐 뒤에는 다시 주기를 따른다');
  assert.equal(statusOf('vcU').osApiVersion, '8.0.3.0');
  // 판 바뀐 VM 이 상한보다 많으면 상한만큼씩
  _resetVmCfgCache(); _resetVmCfgRetry();
  const many = Array.from({ length: 25 }, (_, i) => `vm-${i}`);
  await refreshVmCfg(fakeClient({ apiVersion: '8.0.1.0' }), 'vcM', many, { now: NOW, settings: { ...SET, vmOsPerCycle: 30 } });
  const r3 = await refreshVmCfg(fakeClient({ apiVersion: '8.0.3.0' }), 'vcM', many, { now: NOW + 1000, settings: { ...SET, vmOsPerCycle: 10 } });
  assert.equal(r3.os.due, 10);
});

test('R3 예산 건너뜀 · 일부만 읽음을 정상 톤으로 덮지 않는다', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  await refreshVmCfg(fakeClient(), 'vcB', ['vm-1'], { now: NOW, budgetMs: 0, settings: SET });
  const st = statusOf('vcB');
  assert.equal(st.osSkipReason, 'budget'); assert.equal(st.osSkippedAt, NOW); assert.equal(st.osAt ?? null, null);
  const p = buildOsProbe([], [{ id: 'vcB' }], [{ vcenterId: 'vcB', ...st }], { now: NOW });
  const t = statusText(p.vcenters[0].status, p.vcenters[0], { collect: { osEnabled: true } });
  assert.equal(t.tone, 'amber'); assert.match(t.text, /이번 주기 건너뜀/);
  await refreshVmCfg(fakeClient(), 'vcB', ['vm-1'], { now: NOW + 1000, settings: SET });
  assert.equal(statusOf('vcB').osSkipReason, null, '다음에 돌면 건너뜀 사유를 지운다');
  const cut = statusText({ osAt: 5, osAsked: true, osCut: 750 }, { collectSource: 'direct' }, { collect: { osEnabled: true } });
  assert.equal(cut.tone, 'amber'); assert.match(cut.text, /일부만 읽음\(750대 남음/);
  // 29회차: 건너뛴 뒤 다시 수집하면 수집기가 osSkipReason 을 지운다 — 사유가 남아 있으면(시계 역행으로 osAt > osSkippedAt 이어도) 건너뜀
  assert.equal(statusText({ osAt: 10, osSkippedAt: null, osSkipReason: null, osAsked: true }, { collectSource: 'direct' }, {}).tone, 'ok');
  assert.match(statusText({ osAt: 10, osSkippedAt: 5, osSkipReason: 'budget', osAsked: true, osLeft: 3 }, { collectSource: 'direct' }, {}).text, /건너뜀/);
});

test('R3 화면 — vCenter 를 법인이라 부르지 않는다 · 50행 절단을 밝힌다 · 파일 설명이 사실과 맞다 · 보고율 경계', () => {
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.equal(/법인별 수집 현황|<th className="right">법인<\/th>/.test(jsx), false);
  assert.match(jsx, /vCenter별 수집 현황/);
  // v3.63.1: 표를 SampleTable 로 떼어 냈다 — 펼침 상태를 넘기고 표가 SAMPLE_VIEW 로 자른다(그려서 보는 시험은 web realOsTableFit.test.jsx)
  assert.match(jsx, /<SampleTable samples=\{samples\} all=\{allSamples\} \/>/); assert.match(jsx, /const samples = objRows\(data\?\.samples\)/); assert.match(jsx, /limit=\{all \? 0 : SAMPLE_VIEW\}/); assert.match(jsx, /모두 보기/);
  assert.equal(/종류 · 버전 · 개수만 있습니다/.test(jsx), false, '파일에 vCenter 이름 · 오류 문구도 있다');
  assert.match(jsx, /수집 상태와 오류 문구/);
  assert.equal(pct(5849, 5850), '>99%'); assert.equal(pct(1, 5850), '<1%'); assert.equal(pct(0, 5850), '0%'); assert.equal(pct(5850, 5850), '100%'); assert.equal(pct(1, 2), '50%');
});

/* ---------------------------- 점검 4회차(반증 재현) 회귀 ---------------------------- */

test('R4 빈 값 보고는 형식 못 읽음과 다른 사유 · 엣지에서도 같은 모양', () => {
  const g = parseVmGosProps({ 'guest.guestDetailedData': "prettyName='' distroName='' familyName=''" }, 1, { asked: true });
  assert.equal(g.parse, 'empty'); assert.equal(g.raw, null); assert.equal(g.detailed, null);
  const bad = parseVmGosProps({ 'guest.guestDetailedData': '완전히 다른 형식' }, 1, { asked: true });
  assert.equal(bad.parse, 'malformed'); assert.equal(bad.raw, '완전히 다른 형식');
  const p = buildOsProbe([vm('vm-1', 'vc1', { gos: g }), vm('vm-2', 'vc1', { gos: bad })], [{ id: 'vc1' }], [], { now: 1 });
  assert.equal(p.noDetail.emptyValues, 1); assert.equal(p.noDetail.unparsed, 1);
  assert.deepEqual(p.unparsed, [{ raw: '완전히 다른 형식', parse: 'malformed', count: 1 }]);
  const e = sanitizeVmGos({ asked: true, parse: 'empty', raw: 'x' }, 2);
  assert.equal(e.parse, 'empty'); assert.equal(e.raw, null, '빈 값 보고에는 원문을 싣지 않는다');
  assert.equal(sanitizeVmGos({ asked: false, parse: 'empty' }, 2).parse, null, '묻지 않았으면 판정도 없다');
  assert.equal(sanitizeVmGos({ asked: true, parse: 'weird' }, 2).parse, null, '모르는 판정 값은 받지 않는다');
  assert.ok(REASON_TEXT.emptyValues);
});

test('R4 모르는 키 상한으로 버린 수를 센다(파서 · 정제 · 집계)', () => {
  const g = parseVmGosProps({ 'guest.guestDetailedData': "prettyName='Rocky' " + Array.from({ length: 10 }, (_, i) => `k${i}='v'`).join(' ') }, 1, { asked: true });
  assert.equal(Object.keys(g.extra).length, 8); assert.equal(g.extraDropped, 2);
  const s2 = sanitizeVmGos({ asked: true, detailed: { prettyName: 'R' }, extra: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, 'v'])), extraDropped: 3 }, 2);
  assert.equal(Object.keys(s2.extra).length, 8); assert.equal(s2.extraDropped, 5, '엣지가 버린 3 + 여기서 버린 2');
  assert.equal(sanitizeVmGos({ asked: true, extraDropped: '9' }, 2).extraDropped, 9, '9회차: 숫자 글자는 수로(루트 규칙)');
  assert.equal(Object.hasOwn(sanitizeVmGos({ asked: true, extraDropped: '9x' }, 2), 'extraDropped'), false);
  assert.equal(sanitizeVmGos({ asked: true, extraDropped: 1e12 }, 2).extraDropped, 10_000);
  const p = buildOsProbe([vm('vm-1', 'vc1', { gos: g })], [{ id: 'vc1' }], [], { now: 1 });
  assert.equal(p.total.extraDropped, 2);
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /t\.extraDropped/);
  assert.equal(/n\(8\)/.test(jsx), false, '상한 숫자를 화면에 박지 않는다');
});

test('R4 예산 건너뜀은 읽을 VM 이 있을 때만', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  await refreshVmCfg(fakeClient(), 'vcN', ['vm-1'], { now: NOW, settings: SET });
  await refreshVmCfg(fakeClient(), 'vcN', ['vm-1'], { now: NOW + 60_000, budgetMs: 0, settings: SET });
  assert.equal(statusOf('vcN').osSkipReason, null, '다시 읽을 VM 이 0대면 건너뜀이 아니다');
  assert.equal(statusOf('vcN').osSkippedAt ?? null, null);
  await refreshVmCfg(fakeClient(), 'vcN', ['vm-1', 'vm-2'], { now: NOW + 120_000, budgetMs: 0, settings: SET });
  assert.equal(statusOf('vcN').osSkipReason, 'budget', '새 VM 이 있는데 예산이 없으면 건너뜀');
});

test('R4 상태 글 — 오류 시각 · 마지막 성공 · 판 미상', () => {
  const p = buildOsProbe([], [{ id: 'vc1' }], [{ vcenterId: 'vc1', osAt: 1_000, osErrorAt: 2_000, osError: 'boom' }], { now: 3_000 });
  assert.equal(p.vcenters[0].status.osErrorAt, 2_000);
  const t = statusText(p.vcenters[0].status, p.vcenters[0], {});
  assert.match(t.text, /^오류 \d\d-\d\d \d\d:\d\d — boom · 마지막 성공 /);
  assert.match(statusText({ osError: 'x' }, null, {}).text, /성공 기록 없음/);
  assert.equal(notAskedText('8.0.1.0'), '제품 정보만(판 미달 · 8.0.1.0)');
  for (const v of ['', null, 'abc']) assert.equal(notAskedText(v), '제품 정보만(판 미상)');
  assert.match(statusText({ osAt: 5, osAsked: false, apiVersion: '' }, { collectSource: 'direct' }, {}).text, /판 미상/);
});

test('R4 화면 — 빌드 값도 그린다 · 스캔 상태 조회 실패가 점검 카드를 가리지 않는다', () => {
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /topText\(r\.buildNumber, 2, r\.buildNumberOmitted\)/);
  const g = fs.readFileSync(new URL('../../web/src/views/tools/GuestOsTools.jsx', import.meta.url), 'utf8');
  assert.match(g, /if \(err\) return <><RealOsProbe scope=\{scope\} \/><ErrorBox/);
  assert.match(g, /if \(!st\) return <><RealOsProbe scope=\{scope\} \/><Loading/);
});

/* ---------------------------- 점검 5회차 — 구조 재설계(판정 한 값 · 정규화 하나 · 글자 위생 하나 · 경로 세 값) ---------------------------- */

test('R5 판정 한 값 — ok · partial · empty · malformed (4회차 회귀: 빈 값 하나 + 형식 밖 값이 empty 로 삼켜지던 것)', () => {
  const P = (x) => parseVmGosProps({ 'guest.guestDetailedData': x }, 1, { asked: true });
  const cases = [
    ["prettyName='Rocky' distroName='R'", 'ok', true, false],
    ["prettyName='Rocky' junk", 'partial', true, true],
    ["prettyName='Rocky' distroName='R", 'partial', true, true],
    ["prettyName='' distroName=''", 'empty', false, false],
    ["prettyName='' distroName=\"Rocky Linux\"", 'malformed', false, true],
    ['zz', 'malformed', false, true],
    ["onlyUnknown='x'", 'malformed', false, true],
  ];
  for (const [x, want, hasD, hasRaw] of cases) {
    const g = P(x);
    assert.equal(g.parse, want, x); assert.equal(!!g.detailed, hasD, x); assert.equal(!!g.raw, hasRaw, x);
  }
  assert.equal(P(null).parse, null); assert.equal(parseVmGosProps({ 'guest.guestDetailedData': 'x' }, 1, { asked: false }).parse, null);
  const p = buildOsProbe([vm('a', 'vc1', { gos: P("prettyName='Rocky' junk") }), vm('b', 'vc1', { gos: P("prettyName='' distroName=\"R\"") })], [{ id: 'vc1' }], [], { now: 2 });
  assert.equal(p.total.partialVms, 1); assert.equal(p.total.unparsedVms, 1); assert.equal(p.total.detailed, 1);
  assert.equal(p.noDetail.unparsed, 1); assert.equal(p.noDetail.emptyValues, 0);
  assert.deepEqual(p.unparsed.map((x) => x.parse).sort(), ['malformed', 'partial']);
});

test('R5 정규화 하나 — 어떤 조합이 와도 묶음 규칙이 선다(수집기 · 엣지 같은 함수)', () => {
  let seed = 12345;
  const rnd = (k) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % k; };
  const pick = (arr) => arr[rnd(arr.length)];
  for (let i = 0; i < 2000; i++) {
    const input = {
      asked: pick([true, false, 'true', undefined]), parse: pick([...PARSE_OUTCOMES, null, 'weird', 5]),
      detailed: pick([null, { prettyName: 'R' }, {}, { evil: 1 }]), raw: pick([null, 'zz', '', '   ']),
      extra: pick([null, { a: 'b' }]), extraDropped: pick([0, 3, -1, '2']),
    };
    for (const g of [normalizeGos(input), sanitizeVmGos(input, 10)].filter(Boolean)) {
      const msg = JSON.stringify(input);
      if (!g.asked) { assert.equal(g.parse, null, msg); assert.equal(g.detailed, null, msg); assert.equal(g.raw, null, msg); assert.equal(g.extra, null, msg); assert.equal(Object.hasOwn(g, 'extraDropped'), false, msg); }
      if (g.detailed) assert.ok(g.parse === 'ok' || g.parse === 'partial', msg);
      else assert.ok(g.parse === null || g.parse === 'empty' || g.parse === 'malformed' || g.parse === 'legacy' || g.parse === 'unreadable', msg);
      if (g.parse === 'unreadable') assert.equal(g.raw, null, msg);   // 14회차: 읽기 거부에는 원문이 없다
      if (g.raw) assert.ok(g.parse === 'partial' || g.parse === 'malformed' || g.parse === 'legacy', msg);
      if (g.parse === 'ok' || g.parse === 'empty' || g.parse === 'unreadable') assert.equal(g.raw, null, msg);
      if (g.parse === 'partial' || g.parse === 'malformed' || g.parse === 'legacy') assert.ok(g.raw, `원문 없는 ${g.parse}: ${msg}`);
      assert.ok(g.parse === null || PARSE_OUTCOMES.includes(g.parse), msg);
    }
  }
});

test('R5 글자 위생 하나 — 입력에 원래 있던 짝 잃은 서로게이트도 정리', () => {
  assert.equal(cleanText('\ud800abc', 10).isWellFormed(), true);
  assert.equal(sanitizeVmGos({ asked: true, detailed: { prettyName: '\ud800abc' } }, 1).detailed.prettyName.isWellFormed(), true);
  assert.equal(parseVappProduct('<VAppProductInfo><name>&#xD800;x</name></VAppProductInfo>').name.isWellFormed(), true);
  assert.equal(parseGuestDetailedData("prettyName='\udc00x'").fields.prettyName.isWellFormed(), true);
});

test('R5 수집 경로 세 값 — REST 폴백 · 엣지 REST 에는 이 포탈의 낡은 상태를 붙이지 않는다', () => {
  const p = buildOsProbe([], [{ id: 'r', collectSource: 'rest' }, { id: 's', collectSource: 'site', collectMethod: 'rest' }, { id: 'd' }],
    [{ vcenterId: 'r', osAt: 5, osAsked: true }, { vcenterId: 's', osAt: 5 }, { vcenterId: 'd', osAt: 5, osAsked: true }], { now: 10 });
  const by = Object.fromEntries(p.vcenters.map((r) => [r.id, r]));
  assert.equal(by.r.collectSource, 'rest'); assert.equal(by.r.status, null);
  assert.equal(by.s.collectMethod, 'rest'); assert.equal(by.s.status, null);
  assert.equal(by.d.collectSource, 'direct'); assert.equal(by.d.status.osAt, 5);
  assert.deepEqual(statusText(by.r.status, by.r, {}), { text: 'REST 폴백 수집 — Tools 보고를 읽지 않음', tone: 'amber' });
  assert.equal(statusText(by.s.status, by.s, {}).text, '엣지 수집(REST 폴백 — Tools 보고를 읽지 않음)');
});

test('R5 오래됨은 따로 센다 · 수집을 끄면 캐시의 os 값을 버린다', async () => {
  const D = 86_400_000;
  const now = 100 * D;
  const mk = (at) => ({ ...rocky, at });
  const p = buildOsProbe([vm('a', 'v', { gos: mk(now - 1000) }), vm('b', 'v', { gos: mk(now - 3 * D) }), vm('c', 'v', { gos: mk(now - 30 * D) }), vm('d', 'v', { gos: mk(null) })], [{ id: 'v' }], [], { now });
  assert.deepEqual(p.detailedAge, { d1: 1, d7: 1, older: 1, unknown: 1 });
  _resetVmCfgCache(); _resetVmCfgRetry();
  await refreshVmCfg(fakeClient(), 'vcO', ['vm-1'], { now: NOW, settings: SET });
  assert.ok(cacheGet('vcO', 'vm-1').os);
  await refreshVmCfg(fakeClient(), 'vcO', ['vm-1'], { now: NOW + 1000, settings: { ...SET, vmOsScan: false } });
  assert.equal(cacheGet('vcO', 'vm-1').os, undefined, '끈 뒤 옛 값이 VM 에 실리지 않는다');
  assert.ok(cacheGet('vcO', 'vm-1').cfg, 'cfg 는 그대로');
  await refreshVmCfg(fakeClient(), 'vcO', ['vm-1'], { now: NOW + 2000, settings: { ...SET, vmCfgScan: false, vmOsScan: false } });
  assert.equal(cacheGet('vcO', 'vm-1').os, undefined, '둘 다 꺼도 os 는 버린다');
});

test('R5 문구 — 3.54.0 릴리스 노트 · 배너가 vCenter 를 법인이라 부르지 않는다', () => {
  const notes = JSON.parse(fs.readFileSync(new URL('../src/release-notes.json', import.meta.url), 'utf8')).notes;
  const n354 = notes.find((x) => x.version === '3.54.0').notes.join(' ');
  assert.equal(/법인별로 Tools/.test(n354), false); assert.equal(/종류 · 버전 · 개수만 들어갑니다/.test(n354), false);
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.equal(/직접 수집하는 법인/.test(jsx), false);
  assert.match(jsx, /data\.detailedAge/); assert.match(jsx, /t\.partialVms/);
});

/* ---------------------------- 점검 6회차(재설계 뒤 반증 재현) 회귀 ---------------------------- */

test('R6 같은 아는 키 중복 — 처음 값 + partial(원문 남김)', () => {
  const P = (x) => parseVmGosProps({ 'guest.guestDetailedData': x }, 1, { asked: true });
  const a = P("prettyName='A' prettyName='B'");
  assert.equal(a.detailed.prettyName, 'A'); assert.equal(a.parse, 'partial'); assert.ok(a.raw);
  const b = P("prettyName='A' prettyName=''");
  assert.equal(b.detailed.prettyName, 'A'); assert.equal(b.parse, 'partial');
  const c = P("prettyName='' prettyName='B'");
  assert.equal(c.detailed.prettyName, 'B', '7회차: 첫 값이 비면 뒤의 값이 있는 것으로'); assert.equal(c.parse, 'partial');
  assert.equal(P("prettyName='' prettyName=''").parse, 'empty', '값이 모두 비면 중복이어도 empty');
});

test('R6 partial 은 원문이 있을 때만 — 엣지가 원문 없이 보내면 ok', () => {
  for (const raw of [undefined, null, '', '   ']) {
    const g = sanitizeVmGos({ asked: true, parse: 'partial', detailed: { prettyName: 'R' }, raw }, 1);
    assert.equal(g.parse, 'ok', String(raw)); assert.equal(g.raw, null);
  }
  const g2 = sanitizeVmGos({ asked: true, parse: 'partial', detailed: { prettyName: 'R' }, raw: 'x junk' }, 1);
  assert.equal(g2.parse, 'partial'); assert.equal(g2.raw, 'x junk');
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /t\.unparsedVms > 0 \|\| t\.partialVms > 0\) && \(/, '원문 목록이 비어도 수는 보인다');
});


test('R6 · R12 예산 공정성 — dev 는 os 앞(12회차 재설계) · dev 건너뜀 사유', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const slow = (ms) => {
    const calls = [];
    return {
      calls, sc: { apiVersion: '8.0.3.0' },
      async retrieveManyObjectProps(type, refs, paths, chunk, opts) {
        calls.push({ paths: [...paths], t: Date.now() });
        await new Promise((r) => setTimeout(r, ms));
        const isOs = paths.includes('config.vAppConfig.product');
        return refs.map((ref) => ({ type, ref, props: isOs ? { 'guest.guestDetailedData': ROCKY } : paths.includes('config.hardware.device') ? { 'config.hardware.device': '' } : {} }));
      },
    };
  };
  const refs = Array.from({ length: 1000 }, (_, i) => `vm-${i}`);
  const c = slow(60);
  const r = await refreshVmCfg(c, 'vcF', refs, { now: NOW, budgetMs: 400, settings: { ...SET, vmCfgPerCycle: 250, vmOsPerCycle: 1000, vmDevPerCycle: 75 } });
  assert.ok(r.dev && r.dev.fetched > 0, `dev 도 읽는다(12회차: dev 가 os 앞): ${JSON.stringify(r)}`);
  assert.ok(r.os && r.os.fetched > 0);
  _resetVmCfgCache(); _resetVmCfgRetry();
  await refreshVmCfg(fakeClient(), 'vcG', ['vm-1'], { now: NOW, budgetMs: 0, settings: SET });
  assert.equal(statusOf('vcG').devSkipReason, 'budget', '읽을 VM 이 있는데 예산이 없으면 사유를 남긴다');
});

test('R6 화면 문구 — 나이 구간 · 버린 키 · 파일 내용', () => {
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /1~7일 \{n\(data\.detailedAge\.d7\)\}/); assert.equal(/7일 안 \{/.test(jsx), false);
  assert.match(jsx, /\{t\.extraDropped > 0 && <div>상한 · 이름 형식으로 버린 모르는 키/);
  assert.match(jsx, /문서에 없는 키의 이름 · 개수와 예시 값/);
});

/* ---------------------------- 점검 7회차(반증 재현) 회귀 ---------------------------- */

test('R7 원문 없는 malformed(엣지)는 보고 없음 — 화면 수와 원문 목록이 맞는다', () => {
  const g = sanitizeVmGos({ asked: true, parse: 'malformed', detailed: null, raw: null }, 1);
  assert.equal(g.parse, null);
  const p = buildOsProbe([vm('a', 'v', { gos: g }), vm('b', 'v', { gos: sanitizeVmGos({ asked: true, raw: 'zz' }, 1) })], [{ id: 'v' }], [], { now: 2 });
  assert.equal(p.total.unparsedVms, p.unparsed.reduce((a, x) => a + (x.parse === 'malformed' ? x.count : 0), 0));
});


test('R7 · R8 버전 정렬 키 — 실제 STable 비교기(sortKeyOf + compareKeys)로 · 마디 수가 섞여도', async () => {
  const { sortKeyOf, compareKeys } = await import('../../web/src/components/sortableText.js');
  const sortBy = (vs) => [...vs].sort((a, b) => compareKeys(sortKeyOf(versionSortKey(a)), sortKeyOf(versionSortKey(b))));
  assert.deepEqual(sortBy(['8.10', '8.4', '15.10', '8.9', '15.5', '9', '22.04']), ['8.4', '8.9', '8.10', '9', '15.5', '15.10', '22.04']);
  assert.deepEqual(sortBy(['24.04', '8.10.1', '9.4', '8.9.2', '20348.1', '20348', '7.9.2009', '3.19.1', '8.4', '22.04.3']),
    ['3.19.1', '7.9.2009', '8.4', '8.9.2', '8.10.1', '9.4', '22.04.3', '24.04', '20348', '20348.1'], '8회차: 마디 1~2개(수)와 3개 이상(글자)이 섞인 열');
  assert.deepEqual(sortBy(['10.1', '7.0.3.01000', '4.1.2.3.0', '8.0']), ['4.1.2.3.0', '7.0.3.01000', '8.0', '10.1']);
  for (const v of ['9', '22.04', '8.10.1', '15-SP5']) assert.equal(sortKeyOf(versionSortKey(v)).kind, 'str', v);
  assert.equal(versionSortKey(null), ''); assert.equal(versionSortKey('  '), '');
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /data-sort=\{versionSortKey\(r\.distroVersion\)\}/); assert.match(jsx, /data-sort=\{versionSortKey\(r\.version\)\}/);
  assert.match(jsx, /const t = data\?\.total \|\| \{\};/, 'total 이 빠져도 던지지 않는다');
});

test('R7 데모 vm.gos 도 같은 코어 — 정제해도 그대로(고정점) · 판정 갈래가 모두 나온다', async () => {
  const { generateSnapshot } = await import('../src/mock/generator.js');
  const snap = generateSnapshot();
  const seen = new Set();
  let n = 0;
  for (const v of snap.vms) {
    if (!v.gos) continue;
    n += 1;
    seen.add(v.gos.parse);
    assert.deepEqual(sanitizeVmGos(v.gos, Number.MAX_SAFE_INTEGER), v.gos, v.id);
  }
  assert.ok(n > 1000);
  for (const k of [null, 'ok', 'partial', 'empty', 'malformed']) assert.ok(seen.has(k), `데모에 parse ${k} 가 있다`);
});

/* ---------------------------- 점검 8회차(반증 재현) 회귀 ---------------------------- */


/* ---------------------------- 점검 9회차(반증 재현) 회귀 ---------------------------- */


test('R9 잘린 VM 이 사라지면 osCut 을 지운다 · 수집을 끄면 상태도 꺼짐으로', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  setStatus('vcK', { osAt: NOW, osCut: 250, osAsked: true });
  await refreshVmCfg(fakeClient(), 'vcK', [], { now: NOW + 1000, settings: SET });
  assert.equal(statusOf('vcK').osCut, 0, '읽을 VM 이 0 이면 남은 대수도 0');
  _resetVmCfgCache(); _resetVmCfgRetry();
  await refreshVmCfg(fakeClient(), 'vcL', ['vm-1'], { now: NOW, settings: SET });
  assert.ok(statusOf('vcL').osAt);
  await refreshVmCfg(fakeClient(), 'vcL', ['vm-1'], { now: NOW + 1000, settings: { ...SET, vmOsScan: false } });
  assert.equal(statusOf('vcL').osAt, null, '끄면 상태의 os 시각도 지운다');
  const t = statusText({ osAt: 5, osAsked: true }, { collectSource: 'direct' }, { collect: { osEnabled: false } });
  assert.equal(t.tone, 'amber'); assert.match(t.text, /^이 포탈의 실제 OS 수집 꺼짐 · 마지막 수집 /);
  assert.equal(statusText({ osAt: 5 }, { collectSource: 'site' }, { collect: { osEnabled: false } }).text, '엣지 수집(상태는 엣지에)', '엣지 행은 엣지 설정을 따른다');
});

test('R9 정렬 — 빈 값 표기(-, ?, n/a, 미상)는 판 사이에 섞이지 않고 맨 뒤', async () => {
  const { sortKeyOf, compareKeys } = await import('../../web/src/components/sortableText.js');
  for (const v of ['-', '?', 'n/a', '미상', '—']) assert.equal(versionSortKey(v), '', v);
  const sortBy = (vs, dir = 1) => [...vs].sort((x, y) => {
    const a = sortKeyOf(versionSortKey(x)); const b = sortKeyOf(versionSortKey(y));
    if (a.kind === 'empty' || b.kind === 'empty') return compareKeys(a, b);
    return dir * compareKeys(a, b);
  });
  assert.deepEqual(sortBy(['9', '-', '22.04', 'n/a', '8.4']).slice(-2).sort(), ['-', 'n/a']);
});

test('R9 옛 중앙이 저장한 인벤토리(vm.gos 옛 모양)도 기동 때 지금 모양으로', async () => {
  const { parseInventoryFile } = await import('../src/central/inventory.js');
  const text = JSON.stringify({ inventory: { vc1: { at: 1_000, agent: 'e1', data: { vms: [
    { id: 'vc1:vm-1', gos: { at: 900, asked: true, detailed: null, extra: null, raw: "prettyName='' distroName=''", vapp: null } },
    { id: 'vc1:vm-2', gos: { at: 900, asked: true, detailed: { prettyName: 'R' }, extra: null, raw: null, vapp: null } },
    { id: 'vc1:vm-3', gos: { junk: 1 } },
    { id: 'vc1:vm-4' },
  ] } } } });
  const vms = parseInventoryFile(text).vc1.data.vms;
  assert.equal(vms[0].gos.parse, 'legacy', '10회차: 옛 모양 원문은 판정 보류'); assert.ok(vms[0].gos.raw);
  assert.equal(vms[1].gos.parse, 'ok');
  assert.equal(vms[2].gos, null);
  assert.equal(Object.hasOwn(vms[3], 'gos'), false);
  const again = parseInventoryFile(JSON.stringify({ inventory: { vc1: { at: 1_000, data: { vms: [vms[0], vms[1]] } } } })).vc1.data.vms;
  assert.deepEqual(again.map((v) => v.gos), [vms[0].gos, vms[1].gos], '고정점 — 다시 읽어도 그대로');
});

/* ---------------------------- 점검 10회차(반증 재현) 회귀 ---------------------------- */

test('R10 재정제는 고정점 — 엣지 원본 시각(edgeAt)이 다시 읽어도 남는다', async () => {
  const now = 1_800_000_000_000;
  const first = sanitizeVmGos({ at: now + 3_600_000, asked: true, detailed: { prettyName: 'R' } }, now);
  assert.equal(first.edgeAt, now + 3_600_000);
  const again = sanitizeVmGos(JSON.parse(JSON.stringify(first)), now, { carryEdgeAt: true });
  assert.deepEqual(again, first, '재정제(이어받기)는 고정점');
  const { parseInventoryFile } = await import('../src/central/inventory.js');
  const text = JSON.stringify({ inventory: { vc1: { at: now, data: { vms: [{ id: 'vc1:vm-1', gos: first }] } } } });
  const once = parseInventoryFile(text).vc1.data.vms[0].gos;
  assert.deepEqual(once, first, '기동 · 재읽기 왕복');
  assert.deepEqual(parseInventoryFile(JSON.stringify({ inventory: { vc1: { at: now, data: { vms: [{ id: 'x', gos: once }] } } } })).vc1.data.vms[0].gos, first);
  // 지어낸 edgeAt 은 받지 않는다: at 보다 앞 · 10년 넘는 미래 · 글자
  const C = { carryEdgeAt: true };
  assert.equal(Object.hasOwn(sanitizeVmGos({ at: now - 10, asked: true, edgeAt: now - 20 }, now, C), 'edgeAt'), false);
  assert.equal(Object.hasOwn(sanitizeVmGos({ at: now - 10, asked: true, edgeAt: now + 20 * 365 * 86_400_000 }, now, C), 'edgeAt'), false);
  assert.equal(Object.hasOwn(sanitizeVmGos({ at: now - 10, asked: true, edgeAt: 'x' }, now, C), 'edgeAt'), false);
  assert.equal(sanitizeVmGos({ at: now - 10, asked: true, edgeAt: String(now + 5) }, now, C).edgeAt, now + 5, '숫자 글자는 수로');
});

test('R10 옛 엣지(3.54 ~ 3.58 — parse 칸 없음) 원문은 추측하지 않고 판정 보류(legacy) · 원문 유지 · 따로 센다', () => {
  // 6 ~ 9회차에 덧댄 추측 규칙이 매 회차 새 경계 사례를 만들었다(따옴표 안 · 키 이름 가운데 · 온전한 끝 토큰 · 옛 중앙의 끝 공백 다듬기) — 10회차 결정.
  const raws = ["prettyName='' distroName=''", 'zz', "prettyName='' extr", ("prettyName='' " + "k='v w' ".repeat(80)).slice(0, 512), ("prettyName='' " + "k='v w' ".repeat(80)).slice(0, 512).trim()];
  for (const raw of raws) {
    const g = sanitizeVmGos({ at: 1, asked: true, detailed: null, extra: null, raw, vapp: null }, 5);
    assert.equal(g.parse, 'legacy', JSON.stringify(raw.slice(0, 40))); assert.equal(g.raw, raw.trim().slice(0, 512).trim() || null);
    assert.deepEqual(sanitizeVmGos(g, 5), g, '고정점');
  }
  // 옛 엣지가 detailed 를 보낸 경우(ok)는 그대로 ok · 묻지 않았으면 판정 없음 · 원문 없는 legacy 는 보고 없음
  assert.equal(sanitizeVmGos({ at: 1, asked: true, detailed: { prettyName: 'R' }, raw: null }, 5).parse, 'ok');
  assert.equal(sanitizeVmGos({ at: 1, asked: false, raw: 'zz' }, 5).parse, null);
  assert.equal(sanitizeVmGos({ at: 1, asked: true, parse: 'legacy', raw: null }, 5).parse, null);
  // 수집기는 legacy 를 만들지 않는다
  for (const x of ["prettyName='' distroName=''", 'zz', "prettyName='R'"]) assert.notEqual(parseVmGosProps({ 'guest.guestDetailedData': x }, 1, { asked: true }).parse, 'legacy');
  // 점검: 사유 legacyEdge · total.legacyVms · 원문 목록(unparsed)에는 넣지 않는다(파서 결함이 아니다)
  const lg = sanitizeVmGos({ at: 1, asked: true, raw: 'zz' }, 5);
  const p = buildOsProbe([vm('a', 'v', { gos: lg })], [{ id: 'v' }], [], { now: 9 });
  assert.equal(p.noDetail.legacyEdge, 1); assert.equal(p.total.legacyVms, 1); assert.equal(p.total.unparsedVms, 0); assert.deepEqual(p.unparsed, []);
  assert.ok(REASON_TEXT.legacyEdge);
});

/* ---------------------------- 점검 11회차(반증 재현) 회귀 ---------------------------- */

test('R11 edgeAt — 첫 수신은 엣지가 보낸 edgeAt 을 받지 않는다 · 첫 판정과 재정제가 같은 상한(고정점)', async () => {
  const now = 1_800_000_000_000;
  const forged = sanitizeVmGos({ asked: true, at: now - 60_000, edgeAt: now + 5 * 365 * 86_400_000, parse: 'ok', detailed: { prettyName: 'X' } }, now);
  assert.equal(Object.hasOwn(forged, 'edgeAt'), false, '잘리지 않은 보고에 엣지가 지어낸 원본 시각을 붙이지 않는다');
  for (const atv of [now + 20 * 365 * 86_400_000, 1e300, '9999999999999999', now + 3_600_000]) {
    const first = sanitizeVmGos({ asked: true, at: atv, detailed: { prettyName: 'X' } }, now);
    const again = sanitizeVmGos(JSON.parse(JSON.stringify(first)), now, { carryEdgeAt: true });
    assert.deepEqual(again, first, `고정점 at=${atv}`);
  }
  assert.equal(Object.hasOwn(sanitizeVmGos({ asked: true, at: 1e300 }, now), 'edgeAt'), false, '비현실적인 값은 남기지 않는다');
  const src = fs.readFileSync(new URL('../src/central/inventory.js', import.meta.url), 'utf8');
  assert.match(src, /sanitizeVmGos\(v\.gos, at, \{ carryEdgeAt: true \}\)/, '이어받기는 재정제 경로에서만');
  const rc = fs.readFileSync(new URL('../src/routes/central.js', import.meta.url), 'utf8');
  assert.match(rc, /sanitizeVmGos\(o\.gos\)/, '수신 경로는 이어받지 않는다');
});


test('R11 쉬는 상태를 정상 톤으로 덮지 않는다 · 끄면 쉼도 초기화 · 열 이름', async () => {
  const t1 = statusText({ osAt: 5, osAsked: true, osBackoffVms: 250, osBackoffNextAt: 9 }, { collectSource: 'direct' }, {});
  assert.equal(t1.tone, 'amber'); assert.match(t1.text, /250대 시한 초과로 쉼/);
  const t2 = statusText({ osError: 'InvalidProperty', osErrorAt: 5, osBackoffUntil: 99 }, { collectSource: 'direct' }, {});
  assert.match(t2.text, /경로 오류로 쉼 — 다음 시도/);
  const p = buildOsProbe([], [{ id: 'v' }], [{ vcenterId: 'v', osAt: 1, osBackoffVms: 3, osBackoffNextAt: 7 }], { now: 2 });
  assert.equal(p.vcenters[0].status.osBackoffVms, 3); assert.equal(p.vcenters[0].status.osBackoffNextAt, 7);
  _resetVmCfgCache(); _resetVmCfgRetry();
  setStatus('vcQ', { osAt: 1, osBackoffUntil: NOW + 99_999, osError: 'InvalidProperty' });
  await refreshVmCfg(fakeClient(), 'vcQ', ['vm-1'], { now: NOW, settings: { ...SET, vmOsScan: false } });
  assert.equal(statusOf('vcQ').osBackoffUntil, 0, '끄면 경로 오류 쉼도 지운다 — 다시 켜면 바로 묻는다');
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /VM ·<br \/>템플릿<\/th>/);   // v3.63.1: 정렬 머리글은 줄 자리를 <br /> 로 정한다(화살표가 혼자 떨어지지 않게)
});

/* ---------------------------- 점검 12회차 — os 예산 재설계(cfg → dev → os · 같은 시한 규칙) ---------------------------- */

test('R12 dev 는 os 앞에서 돈다 — os 가 예산을 다 써도 dev 를 굶기지 않는다', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const order = [];
  const c = {
    sc: { apiVersion: '8.0.3.0' },
    async retrieveManyObjectProps(type, refs, paths) {
      const kind = paths.includes('config.vAppConfig.product') ? 'os' : paths.includes('config.hardware.device') ? 'dev' : 'cfg';
      order.push(kind);
      await new Promise((r) => setTimeout(r, kind === 'os' ? 300 : 5));
      return refs.map((ref) => ({ type, ref, props: kind === 'os' ? { 'guest.guestDetailedData': ROCKY } : {} }));
    },
  };
  const refs = Array.from({ length: 1000 }, (_, i) => `vm-${i}`);
  const r = await refreshVmCfg(c, 'vcD', refs, { now: NOW, budgetMs: 400, settings: { ...SET, vmCfgPerCycle: 250, vmDevPerCycle: 75, vmOsPerCycle: 1000 } });
  assert.ok(order.indexOf('dev') < order.indexOf('os'), `순서 ${order.join(',')}`);
  assert.ok(r.dev.fetched > 0);
  assert.ok(r.os.fetched > 0 && r.os.cut > 0, '남은 예산만큼 읽고 다음 주기로');
});

test('R12 매달리는 os 조각은 쉬고 나머지는 진전한다 · 느리지만 정상인 조각은 끝까지 읽힌다(수집이 멈추지 않는다)', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const refs = Array.from({ length: 400 }, (_, i) => `vm-${i}`);
  const hang = {
    sc: { apiVersion: '8.0.3.0' },
    async retrieveManyObjectProps(type, slice, paths) {
      if (paths.includes('config.vAppConfig.product') && slice.includes('vm-0')) { const e = new Error('request timed out'); e.name = 'TimeoutError'; throw e; }
      return slice.map((ref) => ({ type, ref, props: { 'guest.guestDetailedData': ROCKY } }));
    },
  };
  const S = { ...SET, vmCfgScan: false, vmOsPerCycle: 1000 };
  let readAll = false;
  for (let k = 0; k < 6 && !readAll; k++) {
    await refreshVmCfg(hang, 'vcH', refs, { now: NOW + k * 600_000, settings: S });
    readAll = refs.slice(250).every((r) => cacheGet('vcH', r)?.os);
  }
  assert.ok(readAll, '매달리는 첫 조각 뒤의 VM 도 읽힌다');
  assert.ok(vmCfgRetryOf('vcH', 'vm-0', 'os'), '매달리는 조각의 VM 은 쉰다');
  assert.equal(statusOf('vcH').osBackoffVms > 0, true);
  // 느리지만 정상: 조각 하나가 예산보다 오래 걸려도(요청 시한 안) 끝까지 읽는다
  _resetVmCfgCache(); _resetVmCfgRetry();
  const slow = { sc: { apiVersion: '8.0.3.0' }, async retrieveManyObjectProps(type, slice) { await new Promise((r) => setTimeout(r, 250)); return slice.map((ref) => ({ type, ref, props: { 'guest.guestDetailedData': ROCKY } })); } };
  const r = await refreshVmCfg(slow, 'vcS', refs.slice(0, 10), { now: NOW, budgetMs: 100, settings: S });
  assert.equal(r.os.fetched, 10, '시작한 조각은 예산을 넘겨도 끝까지(cfg · dev 와 같은 규칙)');
});

test('R12 쉼 수는 지금 쉬는 VM 만 · 끝난 쉼의 지난 시각은 싣지 않는다', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const once = { n: 0, sc: { apiVersion: '8.0.3.0' }, async retrieveManyObjectProps(type, slice, paths) {
    if (paths.includes('config.vAppConfig.product') && once.n++ === 0) { const e = new Error('request timed out'); e.name = 'TimeoutError'; throw e; }
    return slice.map((ref) => ({ type, ref, props: {} }));
  } };
  const S = { ...SET, vmCfgScan: false };
  await refreshVmCfg(once, 'vcR', ['vm-1'], { now: NOW, settings: S });
  await refreshVmCfg(once, 'vcR', ['vm-1'], { now: NOW + 1000, settings: S });
  assert.equal(statusOf('vcR').osBackoffVms, 1);
  await refreshVmCfg(once, 'vcR', ['vm-1'], { now: NOW + 365 * 86_400_000, settings: S });
  assert.equal(statusOf('vcR').osBackoffVms, 0, '쉼이 끝났으면 세지 않는다');
  const p = buildOsProbe([], [{ id: 'v' }], [{ vcenterId: 'v', osAt: 1, osBackoffVms: 1, osBackoffNextAt: 5 }], { now: 10 });
  assert.equal(p.vcenters[0].status.osBackoffNextAt, null, '지난 시각은 다음 시도로 싣지 않는다');
});

/* ---------------------------- 점검 13회차(반증 재현) 회귀 ---------------------------- */

test('R13 시한 실패 직후 쉬는 VM 수 · 다음 시도를 바로 싣는다(cfg · dev 와 같게)', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const refs = Array.from({ length: 10 }, (_, i) => `vm-${i}`);
  const c = { sc: { apiVersion: '8.0.3.0' }, async retrieveManyObjectProps(type, slice, paths, chunk, opts) {
    if (opts?.soapVersion) { const e = new Error('request timed out'); e.name = 'TimeoutError'; throw e; }
    return slice.map((ref) => ({ type, ref, props: {} }));
  } };
  await refreshVmCfg(c, 'vcB', refs, { now: NOW, settings: { ...SET, vmCfgScan: false } });
  const st = statusOf('vcB');
  assert.equal(st.osBackoffVms, 10, '첫 주기 실패 직후 바로');
  assert.ok(Number.isFinite(st.osBackoffNextAt) && st.osBackoffNextAt > NOW);
  const t = statusText(buildOsProbe([], [{ id: 'vcB' }], [{ vcenterId: 'vcB', ...st }], { now: NOW }).vcenters[0].status, { collectSource: 'direct' }, {});
  assert.match(t.text, /^오류 .*10대 시한 초과로 쉼/, '오류 글에도 쉬는 수가 보인다');
});

test('R13 extraDropped 상한은 더한 뒤에도 — 재정제 고정점', () => {
  for (const d of [9_995, 10_000, 10_012]) {
    const x = { asked: true, parse: 'ok', detailed: { prettyName: 'X' }, extraDropped: d, extra: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, 'v'])) };
    const a = sanitizeVmGos(x, 1);
    assert.ok(a.extraDropped <= 10_000, String(d));
    assert.deepEqual(sanitizeVmGos(JSON.parse(JSON.stringify(a)), 1, { carryEdgeAt: true }), a, `고정점 ${d}`);
  }
});

test('R13 화면 — 403 은 권한 안내(ErrorBox) · 규칙 문서 순서', () => {
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /err && err\.status === 403 && <ErrorBox error=\{err\} \/>/);
  assert.match(jsx, /setErr\(e \|\| new Error/);
  const doc = fs.readFileSync(new URL('../../docs/rules/vcenter.md', import.meta.url), 'utf8');
  assert.equal(/cfg 다음 · dev 앞 · 6시간/.test(doc), false);
});

/* ------------------------------ 점검 14회차 ------------------------------ */

test('R14 모르는 키 중복 — 받은 키의 둘째 값은 중복(partial · 원문)으로 · 버린 키는 한 번만 센다 · 빈 첫 값은 뒤 값으로', () => {
  const a = parseGuestDetailedData("prettyName='R' foo='a' foo='b'");
  assert.deepEqual(a.extra, { foo: 'a' });
  assert.equal(a.dups, 1);
  const long = 'k'.repeat(40);
  const b = parseGuestDetailedData(`prettyName='R' ${long}='1' ${long}='2' ${long}='3'`);
  assert.equal(b.extraDropped, 1, '같은 키를 버린 수는 한 번');
  assert.equal(b.dups, 2);
  const c = parseGuestDetailedData("prettyName='R' foo='' foo='b'");
  assert.deepEqual(c.extra, { foo: 'b' });
  const g = parseVmGosProps({ 'guest.guestDetailedData': "prettyName='R' foo='a' foo='b'" }, 5, { asked: true });
  assert.equal(g.parse, 'partial', '둘째 값이 흔적 없이 사라지지 않는다');
  assert.ok(g.raw);
});

test('R14 missingSet — 공용 파서는 있을 때만 missing 칸 · os 는 읽기 거부(unreadable)로 따로 센다', () => {
  const xml = '<returnval><obj type="VirtualMachine">vm-1</obj><propSet><name>config.vAppConfig.product</name><val xsi:type="ArrayOfVAppProductInfo"/></propSet>'
    + '<missingSet><path>guest.guestDetailedData</path><fault><fault xsi:type="NoPermission"><privilegeId>System.Read</privilegeId></fault><localizedMessage></localizedMessage></fault></missingSet></returnval>'
    + '<returnval><obj type="VirtualMachine">vm-2</obj><propSet><name>name</name><val>x</val></propSet></returnval>';
  const objs = parseObjectContent(xml);
  assert.deepEqual(objs[0].missing, [{ path: 'guest.guestDetailedData', fault: 'NoPermission' }]);
  assert.equal(Object.hasOwn(objs[1], 'missing'), false, '없으면 모양 그대로');
  const g = parseVmGosProps(objs[0].props, 7, { asked: true, missing: objs[0].missing });
  assert.equal(g.parse, 'unreadable');
  assert.equal(g.raw, null);
  assert.equal(noDetailReason({ gos: g, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', toolsVersion: 12352 }), 'unreadable', '보고 없음(other)과 섞지 않는다');
  assert.ok(NO_DETAIL_REASONS.includes('unreadable') && REASON_TEXT.unreadable);
  // 묻지 않은 판에서는 거부가 아니다 · 값이 왔으면 거부가 아니다.
  assert.equal(parseVmGosProps({}, 7, { asked: false, missing: objs[0].missing }).parse, null);
  assert.equal(parseVmGosProps({ 'guest.guestDetailedData': ROCKY }, 7, { asked: true, missing: objs[0].missing }).parse, 'ok');
  // 제품 정보 거부는 어플라이언스 아님과 다르다.
  const v = parseVmGosProps({}, 7, { asked: false, missing: [{ path: 'config.vAppConfig.product', fault: 'NoPermission' }] });
  assert.equal(v.vappUnreadable, true);
  assert.equal(Object.hasOwn(parseVmGosProps({}, 7, { asked: false }), 'vappUnreadable'), false);
  const p = buildOsProbe([{ id: 'vm-1', vcenterId: 'vc1', gos: v }], [{ id: 'vc1' }], [], { now: 8 });
  assert.equal(p.total.vappUnreadable, 1);
  // 엣지 정제: 고정점 · 불리언 true 만.
  assert.deepEqual(sanitizeVmGos(g, 10), g);
  assert.deepEqual(sanitizeVmGos(v, 10), v);
  assert.equal(Object.hasOwn(sanitizeVmGos({ ...v, vappUnreadable: 'true' }, 10), 'vappUnreadable'), false);
  assert.equal(sanitizeVmGos({ asked: true, parse: 'unreadable', raw: 'zz' }, 10).parse, 'malformed', '원문이 있으면 거부가 아니다');
});

test('R14 읽기 거부 VM 은 30분 뒤 다시 묻고 · 정상 VM 을 굶기지 않는다', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  let deny = true;
  const c = { sc: { apiVersion: '8.0.3.0' }, calls: [], async retrieveManyObjectProps(type, slice, paths, chunk, opts) {
    if (opts?.soapVersion) c.calls.push([...slice]);
    return slice.map((ref) => (opts?.soapVersion && deny && ref.startsWith('d')
      ? { type, ref, props: {}, missing: [{ path: 'guest.guestDetailedData', fault: 'NoPermission' }] }
      : { type, ref, props: opts?.soapVersion ? { 'guest.guestDetailedData': ROCKY } : {} }));
  } };
  const S = { ...SET, vmCfgScan: false, vmOsPerCycle: 2 };
  await refreshVmCfg(c, 'vcU', ['d1', 'd2'], { now: NOW, settings: S });
  assert.equal(cacheGet('vcU', 'd1').os.parse, 'unreadable');
  c.calls.length = 0;
  await refreshVmCfg(c, 'vcU', ['d1', 'd2'], { now: NOW + 10 * 60_000, settings: S });
  assert.equal(c.calls.length, 0, '30분 전에는 다시 묻지 않는다');
  // 새 정상 VM 둘(처음 읽음)이 함께 오면 정상 VM 이 먼저(상한 2).
  await refreshVmCfg(c, 'vcU', ['d1', 'd2', 'n1', 'n2'], { now: NOW + OS_UNREADABLE_RETRY_MS, settings: S });
  assert.deepEqual(c.calls.flat(), ['n1', 'n2'], '거부 VM 이 정상 VM 을 굶기지 않는다');
  c.calls.length = 0; deny = false;
  await refreshVmCfg(c, 'vcU', ['d1', 'd2', 'n1', 'n2'], { now: NOW + OS_UNREADABLE_RETRY_MS + 1, settings: S });
  assert.deepEqual(c.calls.flat(), ['d1', 'd2'], '6시간을 기다리지 않고 다시 묻는다');
  assert.equal(cacheGet('vcU', 'd1').os.parse, 'ok', '권한을 고치면 바로 읽힌다');
});

test('R14 상태 글 — 예산 건너뜀 · 일부만 읽음에도 쉬는 VM 수', () => {
  const rest = { osBackoffVms: 3, osBackoffNextAt: NOW + 60_000 };
  const skip = statusText({ osSkipReason: 'budget', osSkippedAt: NOW, ...rest }, { collectSource: 'direct' }, {});
  assert.match(skip.text, /건너뜀.*3대 시한 초과로 쉼/);
  const cut = statusText({ osAt: NOW, osCut: 5, ...rest }, { collectSource: 'direct' }, {});
  assert.match(cut.text, /일부만 읽음.*3대 시한 초과로 쉼/);
});

/* ------------------------------ 점검 15회차 ------------------------------ */

test('R15 읽기 거부 재요청 간격 — 수집기 · 응답 · 화면이 같은 함수(화면에 숫자를 박지 않는다)', async () => {
  assert.equal(osUnreadableRetryMs(600_000), 600_000);
  assert.equal(osUnreadableRetryMs(21_600_000), OS_UNREADABLE_RETRY_MS);
  assert.equal(osUnreadableRetryMs(undefined), null);
  assert.equal(/\d/.test(REASON_TEXT.unreadable), false, '사유 글자에 숫자 없음');
  // 주기 10분이면 10분 뒤 다시 묻는다(수집기).
  _resetVmCfgCache(); _resetVmCfgRetry();
  const asks = [];
  const c = { sc: { apiVersion: '8.0.3.0' }, async retrieveManyObjectProps(type, slice, paths, chunk, opts) {
    if (opts?.soapVersion) asks.push(...slice);
    return slice.map((ref) => ({ type, ref, props: {}, ...(opts?.soapVersion ? { missing: [{ path: 'guest.guestDetailedData', fault: 'NoPermission' }] } : {}) }));
  } };
  const S = { ...SET, vmCfgScan: false, vmOsRefreshMs: 600_000 };
  await refreshVmCfg(c, 'vcR', ['d1'], { now: NOW, settings: S });
  asks.length = 0;
  await refreshVmCfg(c, 'vcR', ['d1'], { now: NOW + 600_000, settings: S });
  assert.deepEqual(asks, ['d1']);
  // 응답 · 화면.
  const p = scopedOsProbe({ role: 'admin' }, { vms: [], vcenters: [] }, { statuses: [], now: NOW, settings: S });
  assert.equal(p.collect.unreadableRetryMs, 600_000);
  assert.match(reasonText('unreadable', p.collect), /10분이 지나면/);
  assert.equal(reasonText('unreadable', {}), REASON_TEXT.unreadable, '간격을 모르면 숫자 없이');
  assert.equal(reasonText('template', p.collect), REASON_TEXT.template);
});

test('R15 어플라이언스 OS 칸 — 보고 없는 VM 수를 밝힌다(부분 합)', () => {
  const vapp = { name: 'NSX Manager', vendor: 'VMware Inc.', version: '4.1' };
  const p = buildOsProbe([
    { id: 'a', vcenterId: 'vc1', gos: { ...rocky, vapp } },
    { id: 'b', vcenterId: 'vc1', gos: normalizeGos({ at: 1, asked: true, vapp }) },
    { id: 'c', vcenterId: 'vc1', gos: normalizeGos({ at: 1, asked: false, vapp }) },
  ], [{ id: 'vc1' }], [], { now: 2 });
  const r = p.appliances[0];
  assert.equal(r.count, 3);
  assert.equal(r.osMissing, 2);
  assert.match(applianceOsText(r), / · 보고 없음 2대$/);
  assert.equal(applianceOsText({ os: [], osMissing: 4 }), '보고 없음 4대');
  assert.equal(applianceOsText({ os: [{ value: 'X', count: 1 }], osMissing: 0 }), 'X (1대)');
});

/* ------------------------------ 점검 16회차 ------------------------------ */

test('R16 어플라이언스 보고 없음은 보고(detailed)가 없는 VM 만 — prettyName 없는 보고는 다른 칸으로 이름', () => {
  const vapp = { name: 'VCSA', vendor: 'VMware Inc.', version: '8.0' };
  const g1 = parseVmGosProps({ 'guest.guestDetailedData': "distroName='VMware Photon OS' distroVersion='4.0' familyName='Linux'", 'config.vAppConfig.product': '' }, 1, { asked: true });
  const g2 = normalizeGos({ at: 1, asked: true, parse: 'ok', detailed: { familyName: 'Linux' } });
  const vms = [
    { id: 'a', vcenterId: 'vc1', gos: { ...g1, vapp } }, { id: 'b', vcenterId: 'vc1', gos: { ...g2, vapp } },
    { id: 'c', vcenterId: 'vc1', gos: { ...rocky, vapp } }, { id: 'd', vcenterId: 'vc1', gos: normalizeGos({ at: 1, asked: true, vapp }) },
  ];
  const p = buildOsProbe(vms, [{ id: 'vc1' }], [], { now: 2 });
  const r = p.appliances[0];
  assert.equal(r.osMissing, 1, '보고가 없는 d 하나만');
  assert.equal(r.count - r.osMissing, p.total.detailed, '보고 있음 수가 total.detailed 와 맞는다');
  assert.deepEqual(r.os.map((x) => x.value).sort(), ['Linux', 'Rocky Linux 9.4 (Blue Onyx)', 'VMware Photon OS 4.0']);
  assert.equal(reportedOsName({}), '(이름 없는 보고)');
});

test('R17 보고 이름 — 판 숫자만으로 이름을 만들지 않는다(이름은 distroName, 없으면 familyName)', () => {
  assert.equal(reportedOsName({ familyName: 'Linux', distroVersion: '9.4' }), 'Linux 9.4');
  assert.equal(reportedOsName({ distroVersion: '9.4' }), '(이름 없는 보고)');
  assert.equal(reportedOsName({ distroName: 'Rocky Linux', familyName: 'Linux', distroVersion: '9.4' }), 'Rocky Linux 9.4');
  assert.equal(reportedOsName({ prettyName: 'P', distroName: 'D' }), 'P');
});

/* ------------------------------ 점검 19회차 ------------------------------ */

test('R19 남은 수는 상한(perCycle)으로 자르기 전 대상 기준 — 상한을 다 읽어도 남으면 일부만 읽음', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const refs = Array.from({ length: 30 }, (_, i) => `vm-${i}`);
  const c = fakeClient();
  await refreshVmCfg(c, 'vcL', refs, { now: NOW, settings: { ...SET, vmCfgScan: false, vmOsPerCycle: 10 } });
  const st = statusOf('vcL');
  assert.equal(st.osFetched, 10);
  assert.equal(st.osCut, 0, '이번 몫은 다 읽었다');
  assert.equal(st.osLeft, 20, '상한 밖 20대가 남았다');
  const p = buildOsProbe(refs.map((id) => ({ id, vcenterId: 'vcL', gos: cacheGet('vcL', id)?.os || null })), [{ id: 'vcL', collectSource: 'direct' }], [{ vcenterId: 'vcL', ...st }], { now: NOW });
  assert.equal(p.vcenters[0].status.osLeft, p.noDetail.notRead, '상태 글의 남은 수 = 아직 읽지 않음 사유 수');
  assert.match(statusText(p.vcenters[0].status, { collectSource: 'direct' }, {}).text, /일부만 읽음\(20대 남음/);
  // 다 읽으면 0.
  await refreshVmCfg(c, 'vcL', refs, { now: NOW + 1, settings: { ...SET, vmCfgScan: false, vmOsPerCycle: 100 } });
  assert.equal(statusOf('vcL').osLeft, 0);
});

test('R19 쉬는 VM 수는 조회 시각 기준 — 상태가 갱신되지 않아도 끝난 쉼은 세지 않는다', () => {
  const ends = [[NOW + 600_000, 250], [NOW + 1_200_000, 50]];
  const mk = (now) => buildOsProbe([], [{ id: 'v', collectSource: 'direct' }], [{ vcenterId: 'v', osAt: NOW, osBackoffVms: 300, osBackoffNextAt: NOW + 600_000, osBackoffEnds: ends }], { now }).vcenters[0].status;
  assert.deepEqual([mk(NOW).osBackoffVms, mk(NOW).osBackoffNextAt], [300, NOW + 600_000]);
  assert.deepEqual([mk(NOW + 700_000).osBackoffVms, mk(NOW + 700_000).osBackoffNextAt], [50, NOW + 1_200_000]);
  assert.deepEqual([mk(NOW + 3 * 3_600_000).osBackoffVms, mk(NOW + 3 * 3_600_000).osBackoffNextAt], [0, null]);
  // 옛 상태(끝 시각 기록 없음): 다음 시도가 지났으면 0.
  const old = buildOsProbe([], [{ id: 'v', collectSource: 'direct' }], [{ vcenterId: 'v', osAt: NOW, osBackoffVms: 9, osBackoffNextAt: NOW + 1 }], { now: NOW + 2 }).vcenters[0].status;
  assert.equal(old.osBackoffVms, 0);
});

test('R19 경로 오류 쉼 동안에도 끝난 시한 쉼은 화면에서 빠진다(실제 수집기 경로)', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const refs = Array.from({ length: 5 }, (_, i) => `vm-${i}`);
  let mode = 'timeout';
  const c = { sc: { apiVersion: '8.0.3.0' }, async retrieveManyObjectProps(type, slice, paths, chunk, opts) {
    if (opts?.soapVersion) { const e = new Error(mode === 'timeout' ? 'request timed out' : 'SOAP 500: InvalidProperty'); if (mode === 'timeout') e.name = 'TimeoutError'; else e.fault = 'InvalidProperty'; throw e; }
    return slice.map((ref) => ({ type, ref, props: {} }));
  } };
  const S = { ...SET, vmCfgScan: false };
  await refreshVmCfg(c, 'vcP', refs, { now: NOW, settings: S });
  const ends = statusOf('vcP').osBackoffEnds;
  assert.equal(ends.reduce((s, e) => s + e[1], 0), 5);
  const later = Math.max(...ends.map((e) => e[0])) + 1;
  const st = buildOsProbe([], [{ id: 'vcP', collectSource: 'direct' }], [{ vcenterId: 'vcP', ...statusOf('vcP') }], { now: later }).vcenters[0].status;
  assert.equal(st.osBackoffVms, 0);
  assert.doesNotMatch(statusText(st, { collectSource: 'direct' }, {}).text, /시한 초과로 쉼/);
});

test('R19 수집 꺼짐 문구 — 주기를 말하지 않고 · 이미 읽은 값이 지워짐을 밝힌다', () => {
  assert.doesNotMatch(collectPhrase({ osEnabled: false, refreshMs: 21_600_000 }), /6시간/);
  assert.match(collectPhrase({ osEnabled: true, refreshMs: 21_600_000 }), /^6시간 주기로 모읍니다/);
  assert.match(collectPhrase({}), /^주기적으로/);
  assert.match(OS_OFF_BANNER, /이미 읽은 값도 .*지워/);
  const src = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(src, /collectPhrase\(data\?\.collect, !!data\?\.demo\)/);
  assert.match(src, /\{OS_OFF_BANNER\}/);
  assert.match(src, /e\?\.status === 403\) setData\(null\)/, '19회차: 403 이면 직전 결과를 비운다');
});

test('R19 Tools 를 못 읽은 VM(REST 폴백)은 0 이 아니다 — 전부 못 읽은 행은 —, 일부면 못 읽음 수', () => {
  const rest = { powerState: 'POWERED_ON' };
  const soap = { powerState: 'POWERED_ON', toolsStatus: 'RUNNING', toolsVersion: 12352 };
  const p = buildOsProbe([
    { id: 'r1', vcenterId: 'vcR', ...rest }, { id: 'r2', vcenterId: 'vcR', ...rest },
    { id: 's1', vcenterId: 'vcS', ...soap }, { id: 's2', vcenterId: 'vcS', ...rest },
  ], [{ id: 'vcR', collectSource: 'rest' }, { id: 'vcS', collectSource: 'direct' }], [], { now: 1 });
  const R = p.vcenters.find((r) => r.id === 'vcR');
  const S = p.vcenters.find((r) => r.id === 'vcS');
  assert.deepEqual([R.toolsRunning, R.toolsKnown, R.tools112, R.toolsUnread], [null, null, null, 2]);
  assert.deepEqual([S.toolsRunning, S.tools112, S.toolsUnread], [1, 1, 1]);
  assert.equal(p.total.toolsUnread, 3);
  assert.equal(p.total.toolsRunning, 1, '함대는 일부만 못 읽음 — 수는 두고 못 읽음 수를 따로');
  assert.equal(toolsCell(R.toolsRunning, R.toolsUnread), '—');
  assert.equal(toolsCell(S.toolsRunning, S.toolsUnread), '1 (못 읽음 1)');
  assert.equal(toolsCell(0, 0), '0');
});

/* ------------------------------ 점검 20회차 ------------------------------ */

test('R20 수집 끄기는 os 상태 칸 전부를 지운다 — 성공 없이 예산 건너뜀만 있던 vCenter 도', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const c = fakeClient();
  await refreshVmCfg(c, 'vcO', ['vm-1', 'vm-2', 'vm-3'], { now: NOW, budgetMs: -1, settings: { ...SET, vmCfgScan: false } });
  const before = statusOf('vcO');
  assert.equal(before.osSkipReason, 'budget');
  assert.equal(before.osLeft, 3);
  await refreshVmCfg(c, 'vcO', ['vm-1', 'vm-2', 'vm-3'], { now: NOW + 1, settings: { ...SET, vmCfgScan: false, vmOsScan: false } });
  const after = statusOf('vcO');
  for (const [k, v] of Object.entries(OS_STATUS_RESET)) assert.deepEqual(after[k], v, k);
  // 수집기가 쓰는 os 상태 칸이 모두 초기화 목록에 있다(새 칸을 더하고 목록을 잊지 않게).
  const src = fs.readFileSync(new URL('../src/vmcfg/collect.js', import.meta.url), 'utf8');
  const used = new Set([...src.matchAll(/\b(os[A-Z][A-Za-z]+):/g)].map((m) => m[1]));
  for (const k of used) assert.ok(Object.hasOwn(OS_STATUS_RESET, k), `초기화 목록에 없는 os 상태 칸: ${k}`);
});

test('R20 진단 원문은 다듬지 않는다 — 다시 읽으면 같은 판정(BOM · NBSP)', () => {
  for (const lead of ['﻿', ' ']) {
    const s = `${lead}prettyName='Rocky Linux 9.4' distroName='Rocky'`;
    const g = parseVmGosProps({ 'guest.guestDetailedData': s }, 1, { asked: true });
    assert.equal(g.parse, 'partial');
    assert.equal(g.raw, s, '원문 그대로');
    assert.equal(parseVmGosProps({ 'guest.guestDetailedData': g.raw }, 1, { asked: true }).parse, g.parse, '다시 읽어도 같은 판정');
    assert.deepEqual(sanitizeVmGos(g, 10), g, '엣지 정제 고정점');
  }
  assert.equal(normalizeGos({ asked: true, raw: '   ' }).raw, null, '공백만이면 보고 없음(예전과 같다)');
});

test('R20 REST 폴백 행은 보고 칸에 넣지 않는다 — 사유 restFallback · 보고율 분모에서 뺀다', () => {
  const soapVm = (id) => ({ id, vcenterId: 'vcS', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', toolsVersion: 12352, gos: rocky });
  const p = buildOsProbe([
    { id: 'r1', vcenterId: 'vcR', powerState: 'POWERED_ON' }, { id: 'r2', vcenterId: 'vcR', powerState: 'POWERED_ON', gos: rocky },
    soapVm('s1'), soapVm('s2'),
    { id: 'e1', vcenterId: 'vcE', powerState: 'POWERED_ON' },
  ], [{ id: 'vcR', collectSource: 'rest' }, { id: 'vcS', collectSource: 'direct' }, { id: 'vcE', collectSource: 'site', collectMethod: 'rest' }], [], { now: 2 });
  const R = p.vcenters.find((r) => r.id === 'vcR');
  const E = p.vcenters.find((r) => r.id === 'vcE');
  for (const row of [R, E]) {
    assert.deepEqual([row.detailed, row.vapp, row.read, row.cfgRead], [null, null, null, null]);
    assert.equal(row.restVms, row.vms);
    assert.equal(pct(row.detailed, readableOf(row)), '—');
  }
  assert.equal(R.noDetail.restFallback, 2, 'REST 행에 낡은 gos 가 있어도 보고로 세지 않는다');
  assert.equal(p.total.restVms, 3);
  assert.equal(p.total.detailed, 2);
  assert.equal(pct(p.total.detailed, readableOf(p.total)), '100%', '함대 보고율 분모 = REST 폴백 제외');
  assert.ok(REASON_TEXT.restFallback);
});

/* ------------------------------ 점검 21회차 ------------------------------ */

test('R21 원문 앞 공백이 길어도 수집기 · 엣지 정제 · 재정제가 같은 판정(고정점)', () => {
  const cases = [];
  for (const n of [0, 10, 511, 512, 513, 600, 70_000]) for (const tail of ["junk distroName='Rocky'", 'garbage', "prettyName='R'", '﻿prettyName=\'R\'']) cases.push(' '.repeat(n) + tail);
  cases.push(' '.repeat(600) + "prettyName='R'", '\t\n'.repeat(400) + 'x');
  for (const s of cases) {
    const g = parseVmGosProps({ 'guest.guestDetailedData': s }, 1, { asked: true });
    const c1 = sanitizeVmGos(JSON.parse(JSON.stringify(g)), 10);
    const c2 = sanitizeVmGos(c1, 10, { carryEdgeAt: true });
    const label = JSON.stringify(s.slice(0, 20)) + ` len ${s.length}`;
    assert.equal(c1.parse, g.parse, label);
    assert.equal(c1.raw, g.raw, label);
    assert.deepEqual(c2, c1, label);
    if (g.raw) assert.ok(!/^[ \t\n\r]/.test(g.raw), `원문은 파서가 읽는 글자로 시작: ${label}`);
  }
  assert.equal(cleanRaw('   ', 512), null);
  assert.equal(cleanRaw('﻿a', 512), '﻿a', 'BOM 은 남긴다');
  assert.equal(cleanRaw(cleanRaw(' '.repeat(600) + 'x'.repeat(600), 512), 512), cleanRaw(' '.repeat(600) + 'x'.repeat(600), 512));
});

test('R21 Tools 를 못 읽은 VM 은 미실행이 아니다 — 사유 toolsUnknown', () => {
  const vm = { id: 's3', vcenterId: 'vcS', powerState: 'POWERED_ON', gos: { asked: true, parse: null, detailed: null } };
  assert.equal(noDetailReason(vm), 'toolsUnknown');
  assert.equal(noDetailReason({ ...vm, toolsStatus: 'NOT_RUNNING', toolsVersion: '' }), 'toolsNotRunning', 'SOAP 가 읽은 미실행은 그대로');
  const p = buildOsProbe([vm], [{ id: 'vcS', collectSource: 'direct' }], [], { now: 1 });
  assert.equal(p.noDetail.toolsNotRunning, 0);
  assert.equal(p.noDetail.toolsUnknown, 1);
  assert.match(REASON_TEXT.toolsUnknown, /못 읽음/);
});

test('R21 상단 시스템 VM 카드 분모도 REST 폴백 제외', () => {
  const src = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(src, /managedText\(t\.managed, t\.cfgRead, readableOf\(t\)\)/);
  assert.doesNotMatch(src, /managedText\([^)]*, all\)/);
  const t = { vms: 6, templates: 0, restVms: 2, managed: 1, cfgRead: 4 };
  assert.equal(managedText(t.managed, t.cfgRead, readableOf(t)), '1', '읽을 수 있는 VM 을 다 읽었으면 숫자만');
});

/* ------------------------------ 점검 22회차 ------------------------------ */

test('R22 판을 못 읽은 vCenter(수집기 자리표시 unknown)는 판 null — 화면 —', () => {
  const p = buildOsProbe([], [{ id: 'vcR', collectSource: 'rest', version: 'unknown', build: '' }, { id: 'vcS', version: ' 8.0.3 ', build: '24322831' }], [], { now: 1 });
  const R = p.vcenters.find((r) => r.id === 'vcR');
  const S = p.vcenters.find((r) => r.id === 'vcS');
  assert.deepEqual([R.version, R.build], [null, null]);
  assert.deepEqual([S.version, S.build], ['8.0.3', '24322831']);
  const src = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(src, /data-sort=\{versionSortKey\(r\.version\) \|\| '—'\}>\{r\.version \? <BreakText text=\{r\.version\} \/> : '—'\}/);   // v3.63.1: 판은 정한 자리에서만 줄바꿈(BreakText)
});

/* ------------------------------ 점검 23회차 ------------------------------ */

test('R23 수집이 꺼졌으면 읽기 거부 사유가 이 포탈의 재요청을 말하지 않는다', () => {
  const S = { ...SET, vmOsScan: false };
  const p = scopedOsProbe({ role: 'admin' }, { vms: [], vcenters: [] }, { statuses: [], now: NOW, settings: S });
  assert.equal(p.collect.unreadableRetryMs, null);
  const t = reasonText('unreadable', p.collect);
  assert.doesNotMatch(t, /\d/);
  assert.match(t, /이 포탈 수집은 꺼짐/);
  assert.match(reasonText('unreadable', { osEnabled: false, unreadableRetryMs: 1_800_000 }), /꺼짐/, '옛 응답(간격이 실려도) 꺼짐이 먼저');
});

/* ------------------------------ 점검 24회차 ------------------------------ */

test('R24 데모는 수집 꺼짐을 말하지 않는다(demo.md — 꺼짐을 말하는 화면은 데모를 먼저 본다)', () => {
  const off = { osEnabled: false, refreshMs: 21_600_000, unreadableRetryMs: null };
  assert.equal(showOsOffBanner({ demo: true, collect: off }), false);
  assert.equal(showOsOffBanner({ collect: off }), true);
  assert.equal(showOsOffBanner({ collect: { osEnabled: true } }), false);
  assert.match(collectPhrase(off, true), /데모 데이터는 수집 설정과 무관/);
  assert.doesNotMatch(collectPhrase(off, true), /모으지 않습니다/);
  for (const c of [off, { osEnabled: true, unreadableRetryMs: 1_800_000 }, {}]) assert.doesNotMatch(reasonText('unreadable', c, true), /다시 물음|꺼짐/, '26회차: 데모는 재요청 · 꺼짐을 말하지 않는다');
  const src = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(src, /\{showOsOffBanner\(data\) &&/);
  assert.match(src, /collectPhrase\(data\?\.collect, !!data\?\.demo\)\}\{' '\}/, '26회차: 다음 문장과 띄어 쓴다(JSX 줄바꿈 공백)');
  assert.match(src, /reasonText\(k, data\.collect, !!data\.demo\)/);
});

/* ------------------------------ 점검 25회차 ------------------------------ */

test('R25 보고를 하나도 받지 못한 행 · 함대는 보고 칸이 못 읽음(—) — 0 · 0% 가 아니다', () => {
  const edge = Array.from({ length: 3 }, (_, i) => ({ id: `e${i}`, vcenterId: 'vcE', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', toolsVersion: 12352, gos: sanitizeVmGos(undefined) }));
  const direct = [{ id: 'd0', vcenterId: 'vcD', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', toolsVersion: 12352, gos: rocky }, { id: 'd1', vcenterId: 'vcD', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', toolsVersion: 12352 }];
  const only = buildOsProbe(edge, [{ id: 'vcE', collectSource: 'site' }], [], { now: 1 });
  for (const o of [only.vcenters[0], only.total]) {
    assert.equal(o.read, 0);
    assert.deepEqual([o.detailed, o.detailedOff, o.vapp, o.asked], [null, null, null, null]);
    assert.equal(pct(o.detailed, readableOf(o)), '—');
    assert.equal(numText(o.detailed), '—');
  }
  assert.equal(only.noDetail.notRead, 3);
  const mixed = buildOsProbe([...edge, ...direct], [{ id: 'vcE', collectSource: 'site' }, { id: 'vcD', collectSource: 'direct' }], [], { now: 1 });
  const D = mixed.vcenters.find((r) => r.id === 'vcD');
  assert.equal(D.detailed, 1, '받은 행은 수 그대로');
  assert.equal(mixed.total.detailed, 1, '함대는 일부라도 받았으면 수 그대로');
  assert.equal(mixed.vcenters.find((r) => r.id === 'vcE').detailed, null);
});

/* ------------------------------ 점검 27회차 ------------------------------ */

test('R27 설정 OS 자리표시 unknown 은 못 읽음 — 빈 값과 같은 한 칸', () => {
  const p = buildOsProbe([
    { id: 'a', vcenterId: 'vc1', guestOS: 'unknown', gos: rocky }, { id: 'b', vcenterId: 'vc1', guestOS: '', gos: rocky },
    { id: 'c', vcenterId: 'vc1', guestOS: 'Rocky Linux (64-bit)', gos: rocky },
  ], [{ id: 'vc1' }], [], { now: 1 });
  assert.deepEqual(p.samples[0].configOs.map((x) => [x.value, x.count]).sort(), [['Rocky Linux (64-bit)', 1], ['—', 2]]);
});

test('R27 데모의 사유 글은 수집 꺼짐 · 엣지 미업그레이드를 원인으로 말하지 않는다', () => {
  for (const k of NO_DETAIL_REASONS) {
    if (k === 'poweredOff') continue;   // VM 전원 꺼짐(수집 꺼짐이 아니다)
    const t = reasonText(k, { osEnabled: false }, true);
    assert.doesNotMatch(t, /꺼짐|미업그레이드|다시 물음/, `${k}: ${t}`);
  }
  assert.match(reasonText('notRead', null, false), /꺼짐/, '운영은 그대로');
});

/* ------------------------------ 점검 29회차 ------------------------------ */

test('R29 시계가 뒤로 가도 예산 건너뜀을 일부만 읽음으로 가리지 않는다(실제 수집기)', async () => {
  _resetVmCfgCache(); _resetVmCfgRetry();
  const c = fakeClient();
  const S = { ...SET, vmCfgScan: false };
  await refreshVmCfg(c, 'vcK', ['vm-1', 'vm-2'], { now: NOW, settings: S });
  await refreshVmCfg(c, 'vcK', ['vm-1', 'vm-2', 'vm-3'], { now: NOW - 300_000, budgetMs: -1, settings: S });
  const st = buildOsProbe([], [{ id: 'vcK', collectSource: 'direct' }], [{ vcenterId: 'vcK', ...statusOf('vcK') }], { now: NOW }).vcenters[0].status;
  assert.match(statusText(st, { collectSource: 'direct' }, {}).text, /^이번 주기 건너뜀/);
});

test('R29 미래 시각 보고는 하루 안이 아니라 시각 미상', () => {
  const p = buildOsProbe([{ id: 'a', vcenterId: 'v', gos: { ...rocky, at: NOW + 3 * 86_400_000 } }], [{ id: 'v' }], [], { now: NOW });
  assert.deepEqual(p.detailedAge, { d1: 0, d7: 0, older: 0, unknown: 1 });
});

test('R29 인벤토리 없는 vCenter(접속 실패 · 비활성 · 첫 수집 전 · 점검 중)는 VM 0 이 아니다 — 수 칸 —, 상태 글이 먼저, 함대는 제외 수를 밝힌다', () => {
  const vcs = [
    { id: 'ok', collectSource: 'direct' },
    { id: 'u', status: 'unreachable' }, { id: 'd', status: 'disabled' }, { id: 'p', status: 'pending', collectSource: 'site' }, { id: 'm', status: 'maintenance' },
    { id: 's', status: 'unreachable', stale: true, collectSource: 'direct' }, { id: 's0', status: 'maintenance', stale: true },
  ];
  const vms = [{ id: 'v1', vcenterId: 'ok', gos: rocky, toolsStatus: 'RUNNING', toolsVersion: 12352 }, { id: 'v2', vcenterId: 's', gos: rocky, toolsStatus: 'RUNNING', toolsVersion: 12352 }];
  const statuses = ['ok', 'u', 's'].map((id) => ({ vcenterId: id, osAt: NOW, osAsked: true }));
  const p = buildOsProbe(vms, vcs, statuses, { now: NOW });
  const row = (id) => p.vcenters.find((r) => r.id === id);
  for (const id of ['u', 'd', 'p', 'm']) {
    assert.equal(row(id).noInventory, true, id);
    assert.equal(row(id).vms, null, id);
    assert.equal(row(id).detailed, null, id);
    assert.doesNotMatch(statusText(row(id).status, row(id), {}).text, /Tools 보고 요청/, `${id}: 낡은 정상 톤이 아니다`);
  }
  assert.match(statusText(row('u').status, row('u'), {}).text, /접속 실패 — 인벤토리 없음/);
  assert.equal(statusText(row('d').status, row('d'), {}).tone, 'muted');
  assert.equal(row('s').noInventory, false, '오래된 값이 남은 행은 수 그대로');
  assert.equal(row('s0').noInventory, false, '오래된 값이 VM 0 이어도 인벤토리는 있다(0 이 사실)');
  assert.equal(row('s0').vms, 0);
  assert.match(statusText(row('s').status, row('s'), {}).text, /^vCenter 접속 실패 — 마지막 정상 수집 값/);
  assert.equal(p.total.vcNoInventory, 4);
  const jsx = fs.readFileSync(new URL('../../web/src/views/tools/RealOsProbe.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /const total = r\.vms == null \? null :/, '행 합계가 null+null=0 이 되지 않게');
  assert.equal(p.total.vms, 2);
});

/* ------------------------------ 점검 30회차 ------------------------------ */

test('R30 오래된 값의 원인은 아는 만큼만 — 위임 push 지연 · 엣지 이월 · 점검 중 · 접속 실패', () => {
  const vcs = [
    { id: 'push', collectSource: 'site', status: 'connected', stale: true, receivedAt: NOW - 3_600_000 },
    { id: 'edge', collectSource: 'site', status: 'unreachable', stale: true, edgeStale: true },
    { id: 'mnt', status: 'maintenance', maintenance: true, stale: true },
    { id: 'unr', status: 'unreachable', stale: true },
    { id: 'eB', collectSource: 'site', status: 'unreachable', stale: true },   // 엣지가 '접속 실패 · VM 없음' 을 보낸 뒤 push 지연
  ];
  const vms = ['push', 'edge', 'mnt', 'unr'].map((id) => ({ id: `${id}-1`, vcenterId: id, gos: rocky, toolsStatus: 'RUNNING', toolsVersion: 12352 }));
  const p = buildOsProbe(vms, vcs, [], { now: NOW });
  const row = (id) => p.vcenters.find((r) => r.id === id);
  assert.equal(row('push').receivedAt, NOW - 3_600_000);
  assert.match(staleText(row('push')), /^담당 엣지 수신 지연 — 마지막 수신 \d\d-\d\d \d\d:\d\d 값$/);
  assert.doesNotMatch(statusText(row('push').status, row('push'), {}).text, /접속 실패/, 'push 지연은 vCenter 접속 실패가 아니다');
  assert.match(staleText(row('edge')), /^엣지가 보낸 마지막 정상 수집 값/);
  assert.match(staleText(row('mnt')), /^점검 중/);
  assert.match(staleText(row('unr')), /^vCenter 접속 실패/);
  assert.equal(staleText({ stale: true }), '오래된 값 — 마지막 정상 수집 값', '모르면 단정하지 않는다');
  // 이월 값이 없는 위임 push 지연 행(VM 0)은 인벤토리 없음.
  assert.equal(row('eB').noInventory, true);
  assert.equal(row('eB').vms, null);
  assert.match(statusText(row('eB').status, row('eB'), {}).text, /인벤토리 없음/);
});

test('R30 데모에서도 인벤토리 없는 행은 상태 글이 먼저 · 데모 OUTDATED 는 Tools 실행', () => {
  const r = buildOsProbe([], [{ id: 'u', status: 'unreachable' }], [], { now: 1 }).vcenters[0];
  assert.match(statusText(r.status, r, { demo: true }).text, /접속 실패 — 인벤토리 없음/);
  const p = buildOsProbe([{ id: 'a', vcenterId: 'v', powerState: 'POWERED_ON', toolsStatus: 'OUTDATED', toolsVersion: 11269, toolsVersionStatus: 'guestToolsNeedUpgrade', gos: normalizeGos({ at: 1, asked: true }) }], [{ id: 'v' }], [], { now: 2 });
  assert.equal(p.total.toolsRunning, 1);
  assert.equal(p.noDetail.toolsNotRunning, 0);
});

/* ------------------------------ 점검 31회차 ------------------------------ */

test('R31 점검 중 vCenter 는 오래됨과 상관없이 수집 멈춤 — 이어 읽기를 약속하지 않는다', () => {
  const vcs = [{ id: 'm', status: 'maintenance', maintenance: true, collectSource: 'direct' }, { id: 'sm', status: 'maintenance', collectSource: 'site' }];
  const vms = ['m', 'sm'].map((id) => ({ id: `${id}-1`, vcenterId: id, gos: rocky, toolsStatus: 'RUNNING', toolsVersion: 12352 }));
  const p = buildOsProbe(vms, vcs, [{ vcenterId: 'm', osAt: NOW, osAsked: true, osLeft: 40 }], { now: NOW });
  const m = p.vcenters.find((r) => r.id === 'm');
  const sm = p.vcenters.find((r) => r.id === 'sm');
  const t = statusText(m.status, m, {});
  assert.match(t.text, /^점검 중 — 수집 멈춤 · 마지막 실제 OS 수집 /);
  assert.doesNotMatch(t.text, /다음 주기|다음 시도|Tools 보고 요청/);
  assert.equal(t.tone, 'amber');
  assert.match(statusText(sm.status, sm, {}).text, /^점검 중\(엣지 보고\) — 엣지가 보낸 값/, '34 · 35회차: 위임 행은 수집 멈춤 · 출처를 단정하지 않는다');
});

test('R31 점검 중 · 정상 캐시 · VM 0 은 인벤토리 있음(호스트가 실림) — 0 이 사실', () => {
  const snap = { vcenters: [{ id: 'z', status: 'maintenance', maintenance: true }, { id: 'n', status: 'maintenance', maintenance: true }], vms: [], hosts: [{ id: 'h1', vcenterId: 'z' }] };
  const p = scopedOsProbe({ role: 'admin' }, snap, { statuses: [], now: NOW, settings: SET });
  const z = p.vcenters.find((r) => r.id === 'z');
  const n = p.vcenters.find((r) => r.id === 'n');
  assert.equal(z.noInventory, false);
  assert.equal(z.vms, 0);
  assert.equal(n.noInventory, true, '호스트도 VM 도 없으면 인벤토리 없음');
  assert.equal(p.total.vcNoInventory, 1);
});

/* ------------------------------ 점검 32회차 ------------------------------ */

test('R32 auto 폴백 데모 데이터(vc.mock)는 실측에서 뺀다 — 사유 mockFill · 보고 칸 · 표본 · 분모', async () => {
  const { generateSnapshot } = await import('../src/mock/generator.js');
  const snap = generateSnapshot();
  const mockId = snap.vcenters[0].id;
  snap.vcenters[0] = { ...snap.vcenters[0], mock: true };
  const before = scopedOsProbe({ role: 'admin' }, generateSnapshot(), { statuses: [], now: NOW, settings: SET, demo: false });
  const p = scopedOsProbe({ role: 'admin' }, snap, { statuses: [], now: NOW, settings: SET, demo: false });
  const row = p.vcenters.find((r) => r.id === mockId);
  assert.equal(row.mock, true);
  assert.equal(row.detailed, null, '전부 데모인 행은 보고 칸 —');
  assert.equal(row.cfgRead, null, '구성 칸도 —(데모 구성은 실측이 아니다)');
  assert.equal(row.noDetail.mockFill, row.mockVms);
  assert.ok(p.total.mockVms > 0);
  assert.ok(p.total.detailed < before.total.detailed, '함대 보고 수에서 빠진다');
  const sampleSum = p.samples.reduce((s, x) => s + x.count, 0) + (p.samplesOmitted ? 0 : 0);
  assert.ok(sampleSum <= p.total.detailed);
  assert.equal(readableOf(p.total), p.total.vms + p.total.templates - p.total.restVms);
  assert.equal(p.total.vms + p.total.templates + p.total.mockVms, before.total.vms + before.total.templates, '33회차: 데모 VM 은 함대 VM 수에 들어가지 않는다');
  for (const k of ['poweredOn', 'toolsRunning', 'toolsKnown', 'tools112']) assert.ok(p.total[k] < before.total[k], `33회차: 함대 ${k} 에서 데모가 빠진다`);
  for (const k of ['vms', 'poweredOn', 'toolsRunning', 'tools112', 'version']) assert.equal(row[k], null, `33회차: 데모 행 ${k} —`);
  assert.match(statusText(row.status, row, {}).text, /^auto 폴백 — .*실측 아님/);
  assert.ok(REASON_TEXT.mockFill);
});

test('R32 인증 정지 vCenter 는 이어 읽기를 약속하지 않는다 · 꺼짐 배너는 점검 · 정지 예외를 밝힌다', () => {
  const vcs = [{ id: 'a', status: 'unreachable', stale: true, authStopped: { reason: 'auth', at: 1 }, collectSource: 'direct' }];
  const p = buildOsProbe([{ id: 'v', vcenterId: 'a', gos: rocky, toolsStatus: 'RUNNING', toolsVersion: 12352 }], vcs, [{ vcenterId: 'a', osAt: NOW, osAsked: true, osLeft: 5, osBackoffVms: 2, osBackoffNextAt: NOW + 60_000, osBackoffEnds: [[NOW + 60_000, 2]] }], { now: NOW });
  const t = statusText(p.vcenters[0].status, p.vcenters[0], {});
  assert.match(t.text, /^인증 실패로 수집 정지/);
  assert.doesNotMatch(t.text, /다음 주기|다음 시도/);
  assert.doesNotMatch(OS_OFF_BANNER, /인증 정지/, '33회차: 도달할 수 없는 예외 문구는 뺀다');
});

/* ------------------------------ 점검 33회차 ------------------------------ */

test('R33 · R35 위임 vCenter 를 점검 중으로 돌려도 직접 수집 낡은 캐시를 싣지 않는다(33회차 이전 최소 항목) — 실제 store.refresh', () => {
  const src = fs.readFileSync(new URL('../src/store.js', import.meta.url), 'utf8');
  assert.match(src, /const c = vc\.collectMode === 'site' \? null : this\.vcCache\.get\(vc\.id\);/);
  assert.doesNotMatch(src, /\.\.\.\(vc\.maintenance \? \{ status: 'maintenance'/, '35회차: 위임 항목에 점검 상태를 덧씌우지 않는다');
  const r = spawnSync(process.execPath, ['--experimental-sqlite', new URL('./_fixtures/storeSiteMaint.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(out.normal, { hosts: 1, vms: 1, status: 'connected', cs: 'site', by: 'edgeA' });
  assert.deepEqual(out.maint, { hosts: 0, vms: 0, status: 'maintenance', cs: null, by: null, old: false }, '35회차: 낡은 직접 캐시(host-OLD) 없음 · 공용 소비처가 읽는 최소 항목(수집 경로 · 담당 엣지 없음)');
  assert.deepEqual(out.maintNoPush, { hosts: 0, status: 'maintenance', cs: null });
});

/* ------------------------------ 점검 34회차 ------------------------------ */

test('R34 인증 정지는 인벤토리 유무보다 먼저 · 위임 점검 중은 수집 멈춤을 단정하지 않는다', () => {
  const p = buildOsProbe([], [{ id: 'a', status: 'unreachable', authStopped: { reason: 'auth', at: 1 } }, { id: 's', status: 'maintenance', maintenance: true, collectSource: 'site', receivedAt: NOW }], [], { now: NOW });
  const a = p.vcenters.find((r) => r.id === 'a');
  assert.equal(a.noInventory, true);
  assert.match(statusText(a.status, a, {}).text, /^인증 실패로 수집 정지 — .* · 인벤토리 없음/);
  const sRow = { ...p.vcenters.find((r) => r.id === 's'), vms: 1, noInventory: false };
  assert.match(statusText(null, sRow, {}).text, /^점검 중\(엣지 보고\) — 엣지가 보낸 값/);
  assert.match(statusText(null, { ...sRow, collectMethod: 'rest' }, {}).text, /REST 폴백 — Tools 보고를 읽지 않음/, '35회차: 엣지 REST 폴백도 함께');
  assert.doesNotMatch(statusText(null, sRow, {}).text, /수집 멈춤/);
});

/* ------------------------------ 점검 35회차 ------------------------------ */

test('R35 점검 중 위임 vCenter 최소 항목 — 수집 경로는 등록부로 site · 이 포탈의 낡은 상태를 붙이지 않는다', () => {
  const p = buildOsProbe([], [{ id: 'w', status: 'maintenance', maintenance: true }], [{ vcenterId: 'w', osAt: NOW - 86_400_000, osError: '옛 오류', osErrorAt: NOW - 86_400_000 }], { now: NOW, collectModes: new Map([['w', 'site']]) });
  const w = p.vcenters[0];
  assert.equal(w.collectSource, 'site');
  assert.equal(w.noInventory, true);
  assert.equal(w.status, null, '낡은 직접 수집 상태 없음');
  assert.match(statusText(w.status, w, {}).text, /^점검 중 — 인벤토리 없음/);
  const q = buildOsProbe([], [{ id: 'w', status: 'maintenance', maintenance: true }], [{ vcenterId: 'w', osAt: 1 }], { now: NOW }).vcenters[0];
  assert.equal(q.status, null, '등록부를 못 줘도 인벤토리 없는 행에는 상태를 붙이지 않는다');
});

test('R35 라우트 본문은 등록부 수집 모드를 넘긴다(점검 중 위임 vCenter 최소 항목이 site 로)', async () => {
  const { config } = await import('../src/config.js');
  const path = await import('node:path');
  const file = path.join(config.configDir || process.env.CONFIG_DIR, 'vcenters.json');
  const had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  fs.writeFileSync(file, JSON.stringify({ vcenters: [{ id: 'w35', name: 'w35', host: 'https://127.0.0.1:1', username: 'u', password: 'p', collectMode: 'site', maintenance: true }] }));
  try {
    const p = scopedOsProbe({ role: 'admin' }, { vcenters: [{ id: 'w35', status: 'maintenance', maintenance: true }], vms: [], hosts: [] }, { statuses: [{ vcenterId: 'w35', osAt: 1 }], now: NOW, settings: SET });
    assert.equal(p.vcenters[0].collectSource, 'site');
  } finally {
    if (had == null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, had);
  }
});

test('R36 등록부 수집 모드는 점검 중 최소 항목에만 — 수집 모드를 막 바꾼 동안의 직접 수집 행은 그대로', () => {
  const modes = new Map([['d', 'site'], ['w', 'site']]);
  const p = buildOsProbe([{ id: 'v', vcenterId: 'd', gos: rocky, toolsStatus: 'RUNNING', toolsVersion: 12352 }],
    [{ id: 'd', status: 'connected' }, { id: 'w', status: 'maintenance', maintenance: true }],
    [{ vcenterId: 'd', osAt: NOW, osAsked: true }], { now: NOW, collectModes: modes, hostCounts: new Map([['d', 1]]) });
  const d = p.vcenters.find((r) => r.id === 'd');
  assert.equal(d.collectSource, 'direct');
  assert.ok(d.status && d.status.osAt === NOW, '이 포탈의 실제 수집 상태 유지');
  assert.equal(p.vcenters.find((r) => r.id === 'w').collectSource, 'site');
  const m = buildOsProbe([], [{ id: 'w', status: 'maintenance', maintenance: true }], [], { now: NOW, collectModes: modes, hostCounts: new Map([['w', 2]]) }).vcenters[0];
  assert.equal(m.collectSource, 'direct', '호스트가 실린 점검 중 행(직접 수집 캐시)은 등록부로 덮지 않는다');
});

test('R37 값 · 개수 표기 — 숫자로 끝나는 값과 개수가 붙어 판처럼 읽히지 않는다', () => {
  assert.equal(topText([{ value: 'Red Hat Enterprise Linux 9', count: 9 }, { value: '17763.6293', count: 1511 }]), 'Red Hat Enterprise Linux 9 (9대) · 17763.6293 (1,511대)');
});
