// 랙 실장도 — 2026-12-20 49회차(48회차 수정분 반증) 수정의 회귀.
//   R49S-1 공백 갈래(Zs — NBSP · U+1680 · U+2000~200A · U+202F · U+205F)는 정리(`layout.js cleanText`)의 공백 집합 밖이라 그대로 저장됐다 —
//   등록부 이름 '10.20<U+200A>.30.71'(헤어 공백 — 눈에 IP 와 같다)이 놓기 창 표시 이름으로 채워져 조회 계정에 보였고, 가림 집계(ASCII 공백만 셈)도 세지 않았다.
//   이제 정리는 White_Space 전부를 ASCII 공백 한 칸으로 저장하고, 집계는 그 전에 저장된 꼴(공백 갈래 · 점자 빈칸 U+2800)도 접어 센다. 화면 미리 채우기는 웹 시험(rackViewR49fix1220).
//   R49L-1 법인 이름을 투영(한 시점 확인 뒤)에서 읽어, 그 사이 손상된 법인 목록이 빈 목록으로 읽히면 법인 id 가 이름으로 200 · 엑셀 머리 칸에 나갔다(48회차 `7302ab38` 부터) ·
//   R49L-2 이름에 XML 금지 글자(U+FFFE · U+FFFF)가 있으면 엑셀이 200 으로 열리지 않는 파일을 줬다(11-20 부터) ·
//   R49L-3 옛 정리가 만든 띄운 IP 꼴(숫자 사이 · 여러 칸)을 가림 집계가 세지 않았다(48회차 집계 갈래의 덜 덮음).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr49fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const L = await import(`${S}/rack/layout.js`);
const JR = await import(`${S}/util/jsonFileRead.js`);
const X = await import(`${S}/rack/roomXlsx.js`);
const ExcelJS = (await import('exceljs')).default;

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
registry.importServers([{ id: 's-z9', name: 'srv-z9', host: 'https://idrac-z9.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVZ0009', vcenterId: 'vc-a' }]);
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const WS = /\p{White_Space}/u;
const CTRL = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const ZS = ['\u00a0', '\u1680', '\u2000', '\u2001', '\u2002', '\u2003', '\u2004', '\u2005', '\u2006', '\u2007', '\u2008', '\u2009', '\u200a', '\u202f', '\u205f', '\u3000'];

test('R49S-1 ①: 정리는 공백 성질(White_Space) 글자 전부를 ASCII 공백 한 칸으로 — 보이지 않는 글자는 지우고 그 밖의 글자는 (폭 접기 · 52회차 NFC · 결합 문자 말고) 그대로(전 글자)', () => {
  const spaced = [];
  // 50회차 R50S-1 — 빈 글리프도 공백으로 저장 · 51회차 재설계 — 글자 허용 목록 밖 글자 전부(`layout.js unshownCp` — 독립 표 대조는 rackR51fix1220)
  // 52회차: 결합 문자(\p{M})는 공백이 아니다 — NFC 로 앞 글자와 합치거나(à) 지운다 · 그 밖의 글자는 정준 동치(NFC)로 바꾼 **뒤** 허용 목록을 본다
  //   (호환 한자 U+F9C4 → U+9F8D · 아스트랄 호환 한자 U+2F800 → U+4E3D '丽' 는 보이는 한자 · U+FA6C → 아스트랄 한자는 공백)
  const oracle = (x) => [...L.foldWidth(x).normalize('NFC').replace(/\p{M}/gu, '').normalize('NFC')].map((u) => (L.unshownCp(u.codePointAt(0)) ? ' ' : u)).join('');
  for (let c = 0; c <= 0x10ffff; c++) {
    const ch = String.fromCodePoint(c);
    const got = L.cleanText(`a${ch}b`, 20);
    if (WS.test(ch)) { spaced.push(c); assert.ok(got === 'a b', `U+${c.toString(16)} → ${JSON.stringify(got)}`); }
    else if (CTRL.test(ch)) assert.ok(got === 'ab', `U+${c.toString(16)} → ${JSON.stringify(got)}`);
    else {
      const want = oracle(`a${ch}b`);
      assert.ok(got === want, `U+${c.toString(16)} → ${JSON.stringify(got)} (기대 ${JSON.stringify(want)})`);
      if (want === 'a b') spaced.push(c);
    }
  }
  assert.equal(L.cleanText('a\u{2F800}b', 20), 'a\u4e3db', '아스트랄 호환 한자는 NFC 로 BMP 한자(52회차)');
  assert.equal(L.cleanText('a\uFA6Cb', 20), 'a b', 'NFC 가 아스트랄 한자로 보내는 호환 한자는 공백(52회차 규칙 ④)');
  assert.equal(L.cleanText('a\u0300b', 20), '\u00e0b', '결합 문자는 앞 글자와 합친다(52회차)');
  assert.equal(L.cleanText('1\u0300b', 20), '1b', '합칠 글자가 없으면 지운다(공백이 아니다 — 눈에는 앞 글자만 보인다)');
  assert.equal(spaced.filter((c) => WS.test(String.fromCodePoint(c))).length, 25, 'White_Space 25자(탭 · 줄바꿈류 8 + 공백 갈래 17)');
  for (const c of [0x2800, 0x1d159, 0xfffc, 0x16910, 0x13441, 0x1f600]) assert.ok(spaced.includes(c), `빈 글리프 · 허용 목록 밖 U+${c.toString(16)}`);
  assert.ok(!spaced.includes(0x16fe4), 'U+16FE4 는 결합 문자(Mn) — 지운다(52회차)');
  for (const z of ZS) assert.equal(L.cleanText(`10.20${z}.30.71`, 64), '10.20 .30.71', `U+${z.codePointAt(0).toString(16)}`);
  assert.equal(L.cleanText('10.20\u2800.30.71', 64), '10.20 .30.71', '점자 빈칸(So)도 공백으로 저장(50회차 R50S-1 — 49회차는 글자로 두었다)');
});

let roomId; let rev; let rackId;
test('R49S-1 ②: 공백 갈래로 띄운 IP — 새로 쓴 글은 ASCII 공백으로 저장돼 조회 계정에도 띄어 보이고(알려진 한계: 띄어 적은 주소는 가리지 않는다) · 그 전에 저장된 꼴(공백 갈래 · 점자 빈칸)도 가림 집계 altIp 가 센다', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  roomId = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  const k = await op({ op: 'rack.add', roomId, rev: 0, rack: { name: 'A1', heightU: 42 } }); rackId = k.body.id; rev = k.body.rev;
  const NEW = ['bmc 10.20\u00a0.32.71', 'bmc 10.20\u200a.32.72', 'bmc 10.20\u202f.32.73'];
  const OLD = ['old 10.20\u2009.33.71', 'old 10.20\u2800.33.72', 'old 10\u205f.20.33.73'];
  const ids = [];
  for (const [i, label] of [...NEW, ...OLD.map((_, j) => `old-${j}`)].entries()) {
    const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + i, uSize: 1, kind: 'other', label } });
    assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev; ids.push(p.body.id);
  }
  // 49회차 전에 저장된 꼴 — 정리를 거치지 않은 글을 원장에 직접(그때의 정리는 공백 갈래를 그대로 두었다)
  const db = await R.openRackDb();
  OLD.forEach((t, j) => db.prepare('UPDATE rack_place SET label = ? WHERE id = ?').run(t, ids[NEW.length + j]));
  await R._resyncForTest();
  const adm = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: roomId } })).body.places.map((x) => x.label);
  for (const t of ['bmc 10.20 .32.71', 'bmc 10.20 .32.72', 'bmc 10.20 .32.73']) assert.ok(adm.includes(t), `ASCII 공백으로 저장: ${JSON.stringify(adm)}`);
  for (const t of OLD) assert.ok(adm.includes(t), `옛 꼴은 원장 그대로: ${JSON.stringify(adm)}`);
  for (const user of [OP_A, OP_ALL]) {
    const got = (await call('GET /tools/rack/room/:id', { user, params: { id: roomId } })).body.places.map((x) => x.label);
    assert.ok(got.includes('bmc 10.20 .32.72'), `${user.username}: 헤어 공백 꼴이 눈에 띄는 공백으로 보인다(IP 와 같아 보이지 않는다): ${JSON.stringify(got)}`);
    assert.ok(!got.some((x) => /[\u00a0\u200a\u202f]/.test(x)), `${user.username}: 새로 쓴 글에 공백 갈래가 남지 않는다`);
  }
  const c = (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
  const alt = c.samples.filter((x) => x.hits.includes('altIp')).map((x) => x.text).sort();
  assert.deepEqual(alt, ['bmc 10.20 .32.71', 'bmc 10.20 .32.72', 'bmc 10.20 .32.73', ...OLD].sort());
  assert.equal(c.fields.label.altIp, 6);
  assert.equal(c.fields.label.addr, 0);
});

test('R49S-1 ③: 이름 쌍둥이 · 시리얼 키는 바뀌지 않는다 — 공백 갈래는 이미 비교 눈(visName · normKey)에서 공백이었다', async () => {
  const a = await op({ op: 'rack.add', roomId, rev, rack: { name: 'R 01', heightU: 42 } }); assert.equal(a.statusCode, 200); rev = a.body.rev;
  const b = await op({ op: 'rack.add', roomId, rev, rack: { name: 'R\u200a01', heightU: 42 } });
  assert.equal(b.statusCode, 409, `헤어 공백 이름은 'R 01' 과 같은 이름: ${JSON.stringify(b.body)}`);
  const c = await op({ op: 'rack.add', roomId, rev, rack: { name: 'R01', heightU: 42 } });
  assert.equal(c.statusCode, 200, '붙여 쓴 이름은 다른 이름(10회차 R10L-2 그대로)'); rev = c.body.rev;
  assert.equal(L.serialKeyOf('SN\u00a0123'), L.serialKeyOf(L.cleanText('SN\u00a0123', 64)));
  assert.equal(L.serialKeyOf('SN\u200a123'), 'sn123');
});

test('R49L-1: 투영 도중 법인 목록이 손상돼도 법인 이름은 읽은 시점의 값 — id 를 이름으로 내보내지 않는다(응답 · 엑셀)', async () => {
  const CF = path.join(tmp, 'datacenters.json');
  const keep = fs.readFileSync(CF);
  let clock = Date.now();
  JR._setJsonFileLoadClockForTest(() => clock);
  const breakList = () => { fs.rmSync(CF, { force: true }); fs.mkdirSync(CF); clock += JR.READ_RETRY_MS + 1000; };
  const heal = () => { fs.rmSync(CF, { recursive: true, force: true }); fs.writeFileSync(CF, keep); clock += JR.READ_RETRY_MS + 1000; dc.datacentersLoadError(); };
  try {
    for (const user of [ADMIN, OP_A, OP_ALL]) {
      RT._setBeforeProjectForTest(async () => { breakList(); });
      const r = await call('GET /tools/rack/room/:id', { user, params: { id: roomId } });
      RT._setBeforeProjectForTest(null);
      assert.equal(r.statusCode, 200, `${user.username}: ${JSON.stringify(r.body).slice(0, 200)}`);
      assert.equal(r.body.corp.name, 'KR', `${user.username}: 읽은 시점의 법인 이름`);
      heal();
    }
    RT._setBeforeProjectForTest(async () => { breakList(); });
    const x = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: roomId } });
    RT._setBeforeProjectForTest(null);
    assert.equal(x.statusCode, 200);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.raw);
    assert.match(String(wb.worksheets[0].getCell(1, 1).value), /^KR › S › R — /);
    heal();
    // 다음 조회부터는 못 읽음 그대로 503(R20S-2 — 읽기 단계의 확인)
    breakList();
    assert.equal((await call('GET /tools/rack/room/:id', { user: OP_A, params: { id: roomId } })).body.code, 'settingsUnreadable');
  } finally { RT._setBeforeProjectForTest(null); heal(); JR._setJsonFileLoadClockForTest(); }
});

test('R49L-2: XML 금지 글자(U+FFFE · U+FFFF · 짝 없는 서로게이트)가 든 이름도 엑셀은 열리는 파일 — 시트 이름 · 칸 · 머리 칸', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S\uffff2' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: s, name: 'R\ufffe-1' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'K\uffff1', heightU: 42, role: 'r\ufffe' } }); assert.equal(k.statusCode, 200);
  const p = await op({ op: 'place.add', rackId: k.body.id, rev: k.body.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'server', label: 'web\uffff01', model: 'M\ufffe', serial: 'SN\uffff1' } });
  assert.equal(p.statusCode, 200, JSON.stringify(p.body));
  const q = await op({ op: 'place.add', rackId: k.body.id, rev: p.body.rev, place: { face: 'rear', uStart: 3, uSize: 1, kind: 'other', label: 'rear\ufffe' } });
  assert.equal(q.statusCode, 200);
  // 51회차: 새 입력의 U+FFFE · U+FFFF(미할당 Cn)는 글자 허용 목록 밖이라 저장 전에 공백이 된다(`layout.js cleanText` — 지우면 낱말이 붙는다)
  let v = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: rid } })).body;
  assert.equal(v.room.name, 'R -1');
  assert.deepEqual(v.places.map((x) => [x.label, x.model, x.serial]).sort(), [['rear', '', ''], ['web 01', 'M', 'SN 1']]);
  // 엑셀이 지키는 것은 51회차 전에 저장된 옛 행 — 원장에 직접 되살린다(짝 없는 서로게이트는 SQLite 가 U+FFFD 로 저장해 여기서 만들 수 없다 — 아래 xmlSafe 로 본다)
  const db = await R.openRackDb();
  db.prepare('UPDATE rack_site SET name = ? WHERE id = ?').run('S\uffff2', s);
  db.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('R\ufffe-1', rid);
  db.prepare('UPDATE rack_rack SET name = ?, role = ? WHERE id = ?').run('K\uffff1', 'r\ufffe', k.body.id);
  db.prepare('UPDATE rack_place SET label = ?, model = ?, serial = ? WHERE id = ?').run('web\uffff01', 'M\ufffe', 'SN\uffff1', p.body.id);
  // 정리가 생기기 전에 저장된 제어 글자도
  db.prepare('UPDATE rack_place SET label = ? WHERE id = ?').run('lone\u0007x\u000b', q.body.id);
  await R._resyncForTest();
  const x = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: rid } });
  assert.equal(x.statusCode, 200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.raw);
  const ws = wb.worksheets[0];
  assert.equal(ws.name, 'R-1');
  assert.match(String(ws.getCell(1, 1).value), /^KR › S2 › R-1 — /);
  const texts = []; ws.eachRow((row) => row.eachCell((c) => texts.push(String(c.value ?? ''))));
  const all = texts.join('|');
  for (const t of ['K1 r', 'web01', 'M / SN1', 'lonex']) assert.ok(all.includes(t), `${t}: ${all.slice(0, 300)}`);
  assert.ok(!/[\ufffe\uffff]/.test(all) && !/\p{Cs}/u.test(all));
  // 거르기는 엑셀로 나가는 글만 — 원장 · 응답은 그대로(화면에는 보이는 네모)
  v = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: rid } })).body;
  assert.equal(v.room.name, 'R\ufffe-1');
  assert.equal(X.xmlSafe('a\ufffeb\u0007c\td\ne\r'), 'abc\td\ne\r');
  assert.equal(X.xmlSafe('\u{1F600}\ud83d'), '\u{1F600}');
});

test('R49L-3: 옛 정리가 만든 띄운 IP 꼴(숫자 사이 · 여러 칸)도 가림 집계 altIp 가 센다 · 판 꼴이 아닌 것은 세지 않는다', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S3' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: s, name: 'R3' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'K3', heightU: 42 } }); let rv = k.body.rev;
  // 옛 정리(45ec32c1 — 보이지 않는 글자 하나마다 공백 하나 · 합치지 않음)가 만든 꼴과, 세지 않아야 할 꼴
  // 54회차 결정(타협): 판 꼴 + 높이('fw 1.2.3 12U') · 띄운 판 번호('v 1.2 3.4 5')도 띄운 IPv4 와 모양이 같아 센다(rackR50fix1220)
  const OLD = ['10.2 0.30.72', '10.20.3 0.73', '10.20  .30.74', '10 .20.30.7 9', '10.20 . 30.78', 'fw 1.2.3 12U', 'v 1.2 3.4 5'];
  const ADDR = 'x 1 0.20.30.79 y';   // 점만 쓴 IPv4('0.20.30.79')가 들어 지금 가림이 센다(addr)
  const NOT = ['10.20.30.256 .1', '300 .20.30.1', 'rack 10 20 30'];
  const ids = [];
  for (const [i] of [...OLD, ...NOT, ADDR].entries()) {
    const p = await op({ op: 'place.add', rackId: k.body.id, rev: rv, place: { face: 'full', uStart: 1 + i, uSize: 1, kind: 'other', label: `t${i}` } });
    assert.equal(p.statusCode, 200); rv = p.body.rev; ids.push(p.body.id);
  }
  const db = await R.openRackDb();
  [...OLD, ...NOT, ADDR].forEach((t, i) => db.prepare('UPDATE rack_place SET label = ? WHERE id = ?').run(t, ids[i]));
  await R._resyncForTest();
  const c = (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
  const alt = new Set(c.samples.filter((x) => x.hits.includes('altIp')).map((x) => x.text));
  for (const t of OLD) assert.ok(alt.has(t), `${t}: ${JSON.stringify([...alt])}`);
  for (const t of NOT) assert.ok(!alt.has(t), `${t} 는 세지 않는다`);
  assert.ok(c.samples.some((x) => x.text === ADDR && x.hits.includes('addr')), '점만 쓴 IPv4 가 든 글은 addr');
  // 띄운 칸이 아주 길어도 선형(반복 상한) — 300자 글 하나가 오래 붙잡지 않는다
  const long = `1${' '.repeat(140)}.${' '.repeat(140)}2`;
  db.prepare('UPDATE rack_place SET label = ? WHERE id = ?').run(long.slice(0, 290), ids[0]);
  await R._resyncForTest();
  const t0 = performance.now();
  assert.equal((await call('GET /tools/rack/mask-census', { user: ADMIN })).statusCode, 200);
  assert.ok(performance.now() - t0 < 2000);
});
