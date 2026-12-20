// 랙 실장도 — 2026-12-20 48회차(47회차 수정분 반증) 수정의 회귀.
//   R48L-1 엑셀 시트 이름을 31자로 자른 자리가 서로게이트 쌍 가운데면 탭에 '�' — 자르기는 `util/cutUnits.js` 하나(`layout.js` 는 다시 내보낸다 — 엑셀 워커는 layout 을 싣지 않는다) ·
//   R48L-2 전산실 조회의 투영 · 가림 루프에 양보가 없어 상한 전산실에서 4.2~4.8초 정지(32회차 추정 1.5초의 정정) — 장비 · 랙마다 조각 양보.
//   R48S-1 이름 정리(`layout.js cleanText`)가 보이지 않는 글자를 **공백**으로 저장해, 같은 글자를 **지우고** 보는 가림 판정과 어긋났다 —
//   등록부 이름 '10.20<U+200B>.30.71' 을 미리 채운 표시 이름이 '10.20 .30.71' 로 저장돼 조회 계정에 그대로 보였다(원문이면 가려진다).
//   이제 정리는 가림 판정과 같은 글자를 지우고 탭 · 줄바꿈류(White_Space 성질)만 공백으로 둔다 · 그 전에 저장된 '점 둘레 공백' 꼴은 가림 집계 altIp 가 센다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr48fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const L = await import(`${S}/rack/layout.js`);
const M = await import(`${S}/rack/material.js`);
const X = await import(`${S}/rack/roomXlsx.js`);
const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin'); const OP_A = U('op-a', 'operator', ['vc-a']); const OP_ALL = U('op', 'operator');
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
registry.importServers([
  { id: 's-z5', name: 'srv-z5', host: 'https://idrac-z5.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVZ0005', vcenterId: 'vc-a' },
  // 이름 칸에 보이지 않는 글자가 낀 주소를 붙여 넣은 등록(등록부는 앞뒤 공백만 다듬는다) — 미배치 목록 · 놓기 창의 기본 이름이 이 글이다
  { id: '10.20.30.71', name: '10.20\u200b.30.71', host: '10.20.30.71', username: 'root', password: 'x', serviceTag: 'SVZ0071', vcenterId: 'vc-a' },
]);
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const CTRL = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const WS = /\p{White_Space}/u;

test('R48S-1 ①: 정리가 지우는 글자 = 가림 판정이 지우는 글자(전 글자) — 공백 성질 글자 8개만 공백', () => {
  let n = 0; const spaced = [];
  for (let c = 0; c <= 0x10ffff; c++) {
    const ch = String.fromCodePoint(c);
    if (!CTRL.test(ch)) { if (c < 0x2000 || (c >= 0xfe00 && c <= 0xffff)) assert.ok(L.cleanText(`a${ch}b`, 20).length >= 2, c.toString(16)); continue; }
    n += 1;
    const got = L.cleanText(`a${ch}b`, 20);
    if (WS.test(ch)) { spaced.push(c); assert.ok(got === 'a b', `U+${c.toString(16)} → ${JSON.stringify(got)}`); }
    else assert.ok(got === 'ab', `U+${c.toString(16)} → ${JSON.stringify(got)}`);
    assert.ok(L.dropInvisible(`a${ch}b`) === 'ab', c.toString(16));
  }
  assert.deepEqual(spaced, [0x9, 0xa, 0xb, 0xc, 0xd, 0x85, 0x2028, 0x2029]);
  assert.ok(n > 4000, `대상 글자 ${n}개`);
});

test('R48S-1 ②: 탭 · 줄바꿈류가 없는 글이면 정리한 글 = 가림 판정이 보는 글(무작위 대조) — 정리가 가림 판정을 바꾸지 않는다', () => {
  const alpha = ['1', '0', '2', '.', ':', 'a', 'F', '-', ' ', '\u200b', '\u2060', '\ufeff', '\u00ad', '\u034f', '\ufe0f', '\u3164', '\u202e', '\u0000', '\u007f', '\u0090', 'Ａ', '１', '．', '\u3000', '가', '\udb40\udc01'];
  let seed = 48;
  const rnd = (k) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % k; };
  for (let i = 0; i < 4000; i++) {
    let s = 'x'; const len = 1 + rnd(24);
    for (let j = 0; j < len; j++) s += alpha[rnd(alpha.length)];
    s += 'y';
    assert.ok(L.cleanText(s, 96) === L.foldWidth(L.dropInvisible(s)), JSON.stringify(s));
  }
});

test('R48S-1 ③: 보이지 않는 글자가 낀 주소 — 정리한 글도 가려진다(등록 IP · 등록 호스트 이름) · 원문과 같은 판정', () => {
  const ix = M.hostIndexOf(M.fleetMaterial([{ id: 'a', host: '10.20.30.71' }, { id: 'b', host: 'idrac-z5.mgmt.example' }]).hosts);
  const tm = RT._textMaskOfForTest({ admin: false, showSerial: true, ix });
  for (const raw of ['10.20\u200b.30.71', '10.20.30\u2060.71', '10\ufeff.20.30.71', '1\u00ad0.20.30.71', '10.20.30.7\ufe0f1', '10.20.30\u3164.71', 'bmc 10.20\u034f.30.71 rear',
    'idrac\u200b-z5.mgmt.example', 'see https://idrac-z5\u2060.mgmt.example/ui', 'IDRAC-Z5.MGMT\u200d.EXAMPLE']) {
    const stored = L.cleanText(raw, 96);
    for (const f of ['text', 'name']) {
      const out = tm[f](stored);
      assert.ok(!/30\.71|idrac-z5|mgmt\.example/i.test(out), `${f}(${JSON.stringify(stored)}) → ${JSON.stringify(out)}`);
      assert.equal(out, tm[f](raw), `${f}: 정리한 글과 원문의 판정이 같다 — ${JSON.stringify(raw)}`);
    }
  }
});

test('R48S-1 ⑦(결정 고정): 보이지 않는 글자로 **붙은** 꼴은 눈에 보이는 글(붙여 쓴 글)과 같은 판정 — IPv4 · FQDN 은 붙어도 가리고, 앞뒤가 글자인 IPv6 · MAC · 짧은 등록 주소 일부는 설계대로 가리지 않는다', () => {
  // 48회차 전에는 정리가 그 글자를 공백으로 바꿔 갈라 놓아 뒤쪽 셋도 가려졌다(우연한 분리) — 지금은 저장 글 = 눈에 보이는 글이고 가림은 그 글을 본다.
  //   글자에 붙은 IPv6 를 가리지 않는 것은 2회차 C3 가의 엄격 규칙('std::string' 등 과잉 가림 방지) · 짧은 등록 주소는 낱말 통째(C3 나)라는 기존 결정이다(rack.md 48회차 '남긴 것 · 타협').
  const ix = M.hostIndexOf(M.fleetMaterial([{ id: 'a', host: '10.20.30.71' }, { id: 'b', host: 'idrac-z5.mgmt.example' }, { id: 'c', host: 'bm9x' }]).hosts);
  const tm = RT._textMaskOfForTest({ admin: false, showSerial: true, ix });
  for (const [raw, typed, hidden] of [
    ['bmc\u200b10.20.30.71', 'bmc10.20.30.71', true], ['랙\u200b10.20.30.73\u200b예비', '랙10.20.30.73예비', true], ['kvm\u2060idrac-z5.mgmt.example', 'kvmidrac-z5.mgmt.example', true],
    ['x\u200bfe80::a17', 'xfe80::a17', false], ['mac\u200b0a:1b:2c:3d:4e:5f', 'mac0a:1b:2c:3d:4e:5f', false], ['ssh\u200bbm9x\u200bnow', 'sshbm9xnow', false],
  ]) {
    const stored = L.cleanText(raw, 96);
    assert.equal(stored, typed);
    assert.equal(tm.text(stored), tm.text(typed));
    assert.equal(tm.text(stored) !== stored, hidden, `${JSON.stringify(raw)} → ${tm.text(stored)}`);
  }
});

let roomId; let rev; let rackId;
test('R48S-1 ④: 관리자가 놓은 표시 이름 · 모델(보이지 않는 글자가 낀 주소)이 조회 계정 응답 · 판 글에 원문으로 남지 않는다', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  roomId = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  const k = await op({ op: 'rack.add', roomId, rev: 0, rack: { name: 'A1', heightU: 42 } }); rackId = k.body.id; rev = k.body.rev;
  const rows = [
    { label: '10.20\u200b.30.71', model: 'R740 10.20\u2060.31.72', serial: 'SVZ0071', kind: 'server' },   // 놓기 창이 등록부 이름을 그대로 채운 꼴(48회차 전 화면)
    { label: 'kvm idrac\u200b-z5.mgmt.example', model: 'M', kind: 'other' },
    { label: 'sw 10.20.31\ufeff.73 rear', kind: 'other' },
  ];
  for (const [i, x] of rows.entries()) {
    const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: i + 1, uSize: 1, ...x } });
    assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev;
  }
  const adm = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: roomId } })).body;
  assert.deepEqual(adm.places.map((p) => p.label).sort(), ['10.20.30.71', 'kvm idrac-z5.mgmt.example', 'sw 10.20.31.73 rear'], '관리자 판본 — 보이지 않는 글자만 지워 저장(공백으로 바꾸지 않는다)');
  assert.equal(adm.places.find((p) => p.label === '10.20.30.71').model, 'R740 10.20.31.72');
  for (const user of [OP_ALL, OP_A]) {
    const room = JSON.stringify((await call('GET /tools/rack/room/:id', { user, params: { id: roomId } })).body);
    const list = (await call('GET /tools/rack/versions', { user, query: { corp: 'kr' } })).body;
    const details = [];
    for (const v of list.versions) details.push((await call('GET /tools/rack/versions/:vid', { user, params: { vid: String(v.id) }, query: { corp: 'kr' } })).body);
    for (const [where, text] of [['전산실', room], ['판 목록', JSON.stringify(list)], ['판 글 · 차이', JSON.stringify(details)]]) {
      for (const sec of ['30.71', '31.72', '31.73', 'idrac-z5', 'idrac -z5', 'mgmt.example', '10.20 .']) assert.ok(!text.toLowerCase().includes(sec), `${user.username} · ${where}: ‘${sec}’ 가 남았다`);
    }
  }
});

test('R48S-1 ⑤: 탭 · 줄바꿈류는 공백(눈에도 띄어 보인다 — 지우면 낱말이 붙는다) · 그 꼴과 48회차 전에 저장된 꼴은 가림 집계 altIp 가 센다', async () => {
  assert.equal(L.cleanText('Rack\tA', 20), 'Rack A');
  assert.equal(L.cleanText('Rack\u2028A\u200bB', 20), 'Rack AB');
  let p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 10, uSize: 1, kind: 'other', label: 'pdu 10.20\t.31.74' } }); rev = p.body.rev;
  p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 11, uSize: 1, kind: 'other', label: 'kvm 10 . 20 . 31 . 76' } }); rev = p.body.rev;
  p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 12, uSize: 1, kind: 'other', label: 'fw 1.2.3 12U' } }); rev = p.body.rev;   // 판 꼴 + 높이 — 넷이 아니면 세지 않는다
  const sc = (await call('GET /tools/rack/room/:id', { user: OP_A, params: { id: roomId } })).body.places.map((x) => x.label);
  assert.ok(sc.includes('pdu 10.20 .31.74'), `띄어 적은 주소는 지금 가림이 잡지 않는다(알려진 한계 — 이 시험이 그 사실을 고정한다): ${JSON.stringify(sc)}`);
  const c = (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
  const alt = c.samples.filter((x) => x.hits.includes('altIp')).map((x) => x.text).sort();
  assert.deepEqual(alt, ['kvm 10 . 20 . 31 . 76', 'pdu 10.20 .31.74']);
  assert.equal(c.fields.label.altIp, 2);
  assert.equal(c.fields.label.addr, 3, '보이지 않는 글자를 지워 저장한 표시 이름 셋 — 지금 가림이 잡는 글');
  assert.equal(c.fields.model.addr, 1, '모델 칸도');
});

test('R48S-1 ⑥: 시리얼 칸 — 보이지 않는 글자가 낀 IP 도 정리한 뒤 주소로 거절(48회차 전에는 공백이 들어가 \'10.1 .2.3\' 으로 저장됐다) · 보통 시리얼은 그대로', () => {
  const ADDR = /주소\(IP · URL\)/;
  for (const bad of ['10.1\u200b.2.3', '１０.１\u2060.２.３', '10.1.2\ufeff.3']) {
    const r = L.cleanPlaceInput({ serial: bad }, { partial: true });
    assert.ok(r.error && ADDR.test(r.error), JSON.stringify([bad, r]));
    // 추가 시리얼(문자열)은 공백으로 낱말을 나눈다 — BOM(U+FEFF)은 JS 정규식의 공백(\s)이라 거기서 나뉘어 '10.1.2' · '.3' 두 시리얼이 된다(주소 아님 · 그 전부터의 낱말 규칙).
    if (/\s/.test(bad)) { assert.deepEqual(L.cleanPlaceInput({ extraSerials: `SN2 ${bad}` }, { partial: true }).value.extraSerials, ['SN2', '10.1.2', '.3']); continue; }
    const e = L.cleanPlaceInput({ serial: 'SN1', extraSerials: `SN2 ${bad}` }, { partial: true });
    assert.ok(e.error && ADDR.test(e.error), JSON.stringify([bad, e]));
  }
  const ok = L.cleanPlaceInput({ serial: 'SN\u200bABC', extraSerials: 'X\u200b1 Y2' }, { partial: true }).value;
  assert.equal(ok.error, undefined);
  assert.equal(ok.serial, 'SNABC');
  assert.deepEqual(ok.extraSerials, ['X1', 'Y2']);
});

test('R48L-1: 엑셀 시트 이름은 서로게이트 쌍 가운데서 자르지 않는다(시트 하나 · 여럿) — 실제 파일의 탭 이름', async () => {
  const U = await import(`${S}/util/cutUnits.js`);
  assert.equal(L.cutUnits, U.cutUnits, '판정 코어는 하나 — layout 은 util 의 것을 다시 내보낸다');
  assert.equal(L.cutUnits('ab😀', 3), 'ab');
  assert.equal(X.sheetNameOf(`${'a'.repeat(29)} 😀`), 'a'.repeat(29), '반쪽을 뺀 뒤 끝 공백도 다듬는다(첫 자르기부터 cutUnits)'); assert.equal(L.cutUnits('ab😀', 4), 'ab😀'); assert.equal(L.cutUnits('ab😀', 2), 'ab'); assert.equal(L.cutUnits(null, 3), '');
  const lone = (x) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(x);
  const ExcelJS = (await import('exceljs')).default;
  const racks = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `R${i}`, heightU: 4, pduA: 0, pduB: 0, totals: { usePct: 0, usedU: 0, devices: 0 } }));
  for (const [name, n, want] of [
    ['가'.repeat(30) + '😀나', 1, ['가'.repeat(30)]],
    ['가'.repeat(24) + '😀xyz', 30, [`${'가'.repeat(24)}😀 1-12`, `${'가'.repeat(24)} 13-24`, `${'가'.repeat(24)} 25-30`]],
  ]) {
    const view = { corp: { name: 'c' }, site: { name: 's' }, room: { name }, racks: racks(n), places: [] };
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await RT.buildRoomXlsx(view));
    const got = wb.worksheets.map((w) => w.name).filter((x) => x !== '요약' && !/^요약/.test(x));
    for (const w of want) assert.ok(got.includes(w), `${JSON.stringify(got)} 에 ${JSON.stringify(w)}`);
    assert.ok(!got.some((x) => lone(x) || x.includes('\ufffd')), JSON.stringify(got));
  }
  // 무작위: 어떤 자르기 자리에서도 반쪽이 남지 않는다
  for (let k = 20; k <= 40; k += 1) {
    const nm = `${'a'.repeat(k)}😀😀😀`;
    for (const x of [X.sheetNameOf(nm), ...X.sheetNamesOf(nm, 40)]) assert.ok(!lone(x) && x.length <= 31, `${k}: ${JSON.stringify(x)}`);
  }
});

test('R48L-3: 시트 이름의 처음 · 끝에 작은따옴표가 남지 않는다(자른 끝이 따옴표 + 공백) — 실제 파일이 만들어지고 탭 이름이 맞다', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const racks = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `R${i}`, heightU: 4, pduA: 0, pduB: 0, totals: { usePct: 0, usedU: 0, devices: 0 } }));
  // L 재현: '가'×29 + "' x" → 31자에서 "' " 로 끝나 따옴표를 뺀 뒤 공백만 다듬어 "가…가'" — exceljs 가 던져 500(시트 하나 · 랙 1 · 12)
  for (const [name, n, want] of [
    [`${'가'.repeat(29)}' x`, 1, ['가'.repeat(29)]], [`${'가'.repeat(29)}' x`, 12, ['가'.repeat(29)]],
    [` ' '${'나'.repeat(5)} ' `, 1, ['나'.repeat(5)]], ["''' '", 1, ['전산실']],
  ]) {
    const view = { corp: { name: 'c' }, site: { name: 's' }, room: { name }, racks: racks(n), places: [] };
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await RT.buildRoomXlsx(view));
    const got = wb.worksheets.map((w) => w.name);
    for (const w of want) assert.ok(got.includes(w), `${JSON.stringify(name)}: ${JSON.stringify(got)} 에 ${JSON.stringify(w)}`);
  }
  // 무작위(따옴표 · 공백 · 글자 섞음 · 길이 20~70): 엑셀이 받는 이름 — 처음 · 끝이 따옴표 · 공백이 아니고 31자 안 · 비지 않음
  let seed = 48; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  const AL = ["'", ' ', '가', 'x', '😀', '\u3000'];
  for (let t = 0; t < 3000; t += 1) {
    const nm = Array.from({ length: 20 + rnd(51) }, () => AL[rnd(AL.length)]).join('');
    for (const x of [X.sheetNameOf(nm), ...X.sheetNamesOf(nm, 30)]) {
      assert.ok(x && x.length <= 31 && !/^['\s]|['\s]$/u.test(x), `${JSON.stringify(nm)} → ${JSON.stringify(x)}`);
    }
  }
  assert.equal(X.trimSheetEdges(" ' a ' b ' "), "a ' b");
});

test('R48L-2: 전산실 조회는 읽기(한 시점) 뒤에 투영 — 투영 중의 쓰기는 다시 읽기 · 503 을 부르지 않고 응답은 읽은 시점 그대로 · 투영은 원장을 다시 읽지 않는다', async () => {
  // 동작: 읽기가 끝나고 투영을 시작하기 바로 앞(그 틈 = 투영의 양보 사이와 같은 자리)에 같은 법인 쓰기를 끼운다 —
  //   첫 고침(투영 안에서 양보 · 한 시점 구간 안)이면 이 쓰기로 처음부터 다시 읽었다(L 재측정: 쓰기 5초 간격에서 범위 계정 조회 5/5 503).
  for (const user of [OP_A, OP_ALL, ADMIN]) {
    let reads = 0; let wrote = 0;
    RT._setAfterViewerForTest(async () => { reads += 1; });
    let r;
    try {
      const before = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: roomId } })).body;
      const beforeLabels = before.places.map((x) => x.label).sort();
      RT._setBeforeProjectForTest(async () => {
        RT._setBeforeProjectForTest(null);   // 한 번만(안에서 부르는 관리자 조회는 끼우지 않는다)
        const t = before.places.find((x) => x.label === 'sw 10.20.31.73 rear' || x.label.startsWith('sw-r48l2-'));
        const w = await op({ op: 'place.update', id: t.id, rev: before.rev, place: { label: `sw-r48l2-${user.username}` } });
        assert.equal(w.statusCode, 200, JSON.stringify(w.body)); wrote += 1; rev = w.body.rev;
      });
      reads = 0;
      r = await call('GET /tools/rack/room/:id', { user, params: { id: roomId } });
      assert.equal(r.statusCode, 200, `${user.username}: ${JSON.stringify(r.body)}`);
      assert.equal(wrote, 1, '투영 앞에서 쓰기가 실제로 들었다');
      assert.equal(reads, 1, `${user.username}: 다시 읽지 않았다(투영은 한 시점 구간 밖)`);
      assert.equal(r.body.rev, before.rev, `${user.username}: 응답은 읽은 시점(쓰기 전 rev)`);
      if (user === ADMIN) assert.deepEqual(r.body.places.map((x) => x.label).sort(), beforeLabels, '관리자 판본 — 쓰기 전 이름 그대로(한 시점)');
      const after = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: roomId } })).body;
      assert.ok(after.rev > before.rev && after.places.some((x) => x.label === `sw-r48l2-${user.username}`), '다음 조회는 쓰기 뒤');
    } finally { RT._setBeforeProjectForTest(null); RT._setAfterViewerForTest(null); }
  }
  // 구조: 투영 함수는 원장 · 등록부 · 데모 표시를 읽지 않는다(읽은 자료만) · 장비 · 랙 루프는 조각 양보 · 한 덩어리 map 없음
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const fnBody = (name) => { const i = src.indexOf(`async function ${name}(`); return src.slice(i, src.indexOf('\n}\n', i)); };
  const proj = fnBody('roomProjectOf');
  assert.ok(proj.length > 1000);
  assert.ok(!/\bR\.|forCorp|readDemoMarks|corpServers\(|viewerOf|stableRead|listDatacenters|getDatacenterAssign|datacentersLoadError|corpListUnreadable|store\.get\(|fleetSourceGaps/.test(proj), '투영은 원장 · 재료 · 설정을 다시 읽지 않는다(49회차 R49L-1 — 법인 이름도 읽기 단계에서)');
  assert.ok(!/data\.places\.map\(/.test(proj) && !/data\.racks\.map\(/.test(proj), '한 덩어리 map 이 없다');
  const placesLoop = proj.slice(proj.indexOf('for (const p of data.places) {\n'), proj.indexOf('const placesByRack'));
  assert.ok(/projectPlace\(p, mask\)/.test(placesLoop) && /places\.push\(out\);\s*await pp\(\);/.test(placesLoop), placesLoop.slice(0, 200));
  assert.ok(/for \(const r of data\.racks\) \{ racks\.push\(\{ \.\.\.projectRack\(r, mask\)[^\n]*await pp\(\); \}/.test(proj));
  assert.ok(/const pp = createYielder\(15\);/.test(proj));
  const rv = fnBody('roomView');
  assert.ok(/const got = await stableRead\(req, \(v\) => roomReadOf\(req, roomId, corpId, v\), \[corpId\]\);/.test(rv) && /roomProjectOf\(got, corpId, acc\)/.test(rv), rv);
  assert.ok(/readDemoMarks\(roomId, data\)/.test(fnBody('roomReadOf')), '데모 표시는 읽기 단계(한 시점 안)');
});
