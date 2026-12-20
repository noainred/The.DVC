// 랙 실장도 — 2026-12-20 50회차(49회차 수정분 반증) 수정의 회귀.
//   R50L-1 49회차에 넓힌 집계 식(띄운 IP)이 IP 앞뒤에 공백을 두고 붙은 숫자를 마디로 삼켜('U5 10.20 .30.71' → 마디 510) 값 검사에서 떨어지면
//          더 짧은 나눔을 보지 않아 글 전체를 세지 않았다(49회차 `0c1d1fbd` 의 회귀) — 판정을 `rack/altIp.js` 로 다시 짜고 여기서 느린 전수 판정과 대조한다 ·
//   R50S-1 빈 글리프(U+1D159 악보 빈 머리 · U+16FE4 키탄 채움 · U+2800 점자 빈칸)가 정리 · 가림 · 집계 · 이름 비교를 지나갔다(11-26 부터) — 이제 정리가 공백으로 저장하고
//          그 전에 저장된 글은 같은 눈(`layout.js seenText`)으로 본다 · R50S-2 빈 글리프로 띄운 서비스 태그를 조회 계정 가림 · 집계가 놓쳤다 ·
//   R50S-3 점 닮은 글자('。' · '․' · '·' …)로 적은 IPv4 를 집계가 세지 않았다(문서는 '구분자를 바꾼 IP 는 집계가 센다') ·
//   R50W-2 되돌리기 대조 번호를 서버가 미리 보기와 같은 시점에 싣는다(`restoreBase` — 관리자 판본만). 화면 쪽(R50W-1 · R50W-2 배선 · 미리 채우기)은 웹 시험(rackViewR50fix1220).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr50fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const L = await import(`${S}/rack/layout.js`);
const A = await import(`${S}/rack/altIp.js`);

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
  { id: 's-q5', name: 'srv-q5', host: 'https://idrac-q5.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVQ0005', vcenterId: 'vc-a' },
  // 등록부 태그에 빈 글리프가 든 꼴(사람이 붙여 넣은 값) — 색인 키도 빈 글리프를 구분자로 본다(R50S-2)
  { id: 's-w7', name: 'srv-w7', host: 'https://idrac-w7.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVW\u28000007', vcenterId: 'vc-a' },
  { id: 's-x8', name: 'srv-x8', host: 'https://idrac-x8.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVX\u{1D159}0008', vcenterId: 'vc-a' },   // 서로게이트 쌍(두 코드 단위)
]);
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });

// ── 셈 기준(altIp.js 머리말)을 그대로 옮긴 느린 판정 — 모든 구간 [i, j) 를 훑는다 ──
// 53회차 R53S-2: 손 목록(`DOT_LIKE`)이 규칙 `altSep`(ASCII 숫자 · 영문자 · 공백이 아닌 한 글자 — 점 포함)으로 바뀌었다 — 느린 판정은 구간을 모두 훑는 구조를 그대로 두고 구분자 판정만 그 규칙으로
//   (규칙 자체는 `rackR53fix1220` 이 전 BMP 로 정의와 대조한다).
const DOTSET = { has: (ch) => A.altSep(ch) };
const isD = (ch) => ch >= '0' && ch <= '9';
function slowQuad(c) {
  for (let i = 0; i < c.length; i += 1) {
    if (!isD(c[i]) || (i > 0 && isD(c[i - 1]))) continue;
    for (let j = i + 1; j <= c.length; j += 1) {
      const sub = c.slice(i, j);
      if (![...sub].every((ch) => isD(ch) || ch === ' ' || DOTSET.has(ch)) || / {9,}/.test(sub)) break;   // 더 긴 구간도 같은 이유로 떨어진다
      if (!isD(c[j - 1]) || (j < c.length && isD(c[j]))) continue;
      if (![...sub].some((ch) => ch === ' ' || (DOTSET.has(ch) && ch !== '.'))) continue;
      const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec([...sub].filter((ch) => ch !== ' ').map((ch) => (DOTSET.has(ch) ? '.' : ch)).join(''));
      if (m && m.slice(1).every((x) => Number(x) <= 255)) return true;
    }
  }
  return false;
}
let seed = 0x50a1;
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const pick = (xs) => xs[rnd(xs.length)];

test('R50L-1: 띄운 · 점 닮은 IPv4 판정 = 셈 기준의 전수 판정(무작위 3만 + 꼴 생성 3만) — 시작 자리마다 모든 나눔', () => {
  const ALPHA = ['0', '1', '2', '5', '9', '0', '3', '.', '.', ' ', ' ', 'a', 'U', '\u3002', '\u00b7', '\u2024', '-'];
  const SEPS = ['.', ' .', '. ', ' . ', '  .', '\u3002', ' \u3002', '\u00b7', '\u2024', '\uff61', '..', ' ', `.${' '.repeat(8)}`, `.${' '.repeat(9)}`];
  const PRE = ['', 'U5 ', 'node 3 ', '#7 ', 'rack 9  ', 'x', '1', '12 ', '300 ', '7.', 'ip '];
  const SUF = ['', ' 4', ' 2U', '4', '.5', ' ', 'x', ' 9 ', '0', ' 25'];
  const octet = () => { const s = String(rnd(5) === 0 ? 256 + rnd(50) : rnd(256)); return rnd(4) === 0 && s.length > 1 ? `${s[0]}${' '.repeat(1 + rnd(2))}${s.slice(1)}` : s; };
  let pos = 0; let neg = 0;
  for (let n = 0; n < 60000; n += 1) {
    const c = n < 30000
      ? Array.from({ length: 1 + rnd(24) }, () => pick(ALPHA)).join('')
      : `${pick(PRE)}${octet()}${pick(SEPS)}${octet()}${pick(SEPS)}${octet()}${pick(SEPS)}${octet()}${pick(SUF)}`;
    const want = slowQuad(c);
    assert.equal(A.spacedQuadLike(c), want, JSON.stringify(c));
    assert.equal(A.altIpLike(c), A.ALT_IP.test(c) || want, JSON.stringify(c));
    if (want) pos += 1; else neg += 1;
  }
  assert.ok(pos > 5000 && neg > 5000, `양쪽 다 충분히 — 센 것 ${pos} · 안 센 것 ${neg}`);
  // 49회차 판이 놓친 꼴(48회차 판은 셌다) · 점 닮은 글자 꼴 · 세지 않을 꼴
  for (const t of ['U5 10.20 .30.71', 'node 3 10.20 .30.71', '10.20 .30.71 2U', '10.20 .30.71 4', 'rack 9  10.20 .30.71', '#7 10.20 .30.71', 'bmc 2 10.20 .30.71', 'ip 10.2 0.30.72',
    '10\u300220\u300230\u300271', '10\u202420\u202430\u202471', '10\u00b720\u00b730\u00b771', '10\uff6120\uff6130\uff6171']) assert.ok(A.altIpLike(t), t);
  for (const t of ['10.20.30.71', 'U5 10.20.30.71', 'fw 1.2.3 12U', '10.20.30.256 .1', 'v 1.2 3.4 5', '300 .20.30.1', 'web\u00b701', '1\u30022\u30023', 'rack 10 20 30', `1${' '.repeat(9)}0.20.30.71`]) assert.ok(!A.altIpLike(t), t);
});

test('R50L-1: 판정은 선형 — 300자(집계 상한) 최악 꼴도 30자의 10배 근처(비율)', () => {
  const worst = ['1 1 1 1 1 1 1 1 1 1 ', '1.1.1.1.1.1.1.1.1.', '1 .1 .1 .1 .', '12 3.4 5 6.7 8 9.', `1${' '.repeat(8)}.`].map((u) => u.repeat(Math.ceil(300 / u.length)).slice(0, 300));
  const time = (s, reps) => { const t0 = performance.now(); for (let r = 0; r < reps; r += 1) A.altIpLike(s); return performance.now() - t0; };
  for (const w of worst) {
    time(w, 50); time(w.slice(0, 30), 500);   // 데우기
    const big = time(w, 400); const small = time(w.slice(0, 30), 4000);   // 같은 글자 수
    assert.ok(big < Math.max(small * 4, 40), `${JSON.stringify(w.slice(0, 12))}…: 300자 ${big.toFixed(1)}ms · 30자×10 ${small.toFixed(1)}ms`);
  }
});

test('R50S-1 · R50S-3: 집계의 공백 집합 = 정리의 공백 집합(접는 눈 뒤) — 전 글자로 IP 사이에 끼워 본다', () => {
  // 51회차 재설계: 빈 글리프 3자 목록 → 글자 허용 목록 밖 글자 전부(`layout.js unshownCp`)
  const CTRL50 = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
  const MARK = /\p{M}/u;
  // 52회차: 눈 = 정리(옛 글도 오늘 저장할 글과 같은 글로 본다) — 결합 문자는 지우고(점만 쓴 IPv4 로 지금 가림이 잡는다) · 탭 · 줄바꿈류는 공백(띄운 IP — 집계가 센다) ·
  //   NFC 로 바꾼 **뒤** 허용 목록(아스트랄 호환 한자 U+2F800 → '丽' 는 글자)
  const nfcBlank = (ch) => [...ch.normalize('NFC')].every((u) => L.unshownCp(u.codePointAt(0)) && !MARK.test(u));
  const WS = /\p{White_Space}/u;
  let spaced = 0; let marks = 0;
  for (let cp = 0; cp <= 0x10ffff; cp += 1) {
    const ch = String.fromCodePoint(cp);
    const raw = `10.20${ch}.30.71`;
    const eye = L.seenText(raw);
    const stored = L.cleanText(raw, 64);
    assert.equal(eye, stored, `옛 글의 눈 = 오늘 저장할 글 — U+${cp.toString(16)}`);
    const sp = /^10\.20 +\.30\.71$/.test(stored);
    assert.equal(A.altIpLike(eye), sp, `U+${cp.toString(16)} → ${JSON.stringify(eye)}`);
    assert.equal(A.altIpLike(raw), sp, `접기 전 글도 — U+${cp.toString(16)}`);   // 판정 함수 스스로 접는다(부르는 쪽 눈에 기대지 않는다)
    if (sp) spaced += 1;
    if (MARK.test(ch) && !CTRL50.test(ch)) { marks += 1; assert.equal(stored, '10.20.30.71', `결합 문자는 지운다 — U+${cp.toString(16)}`); }
    // 정리가 공백으로 저장하는 글자(White_Space ∪ NFC 뒤에도 허용 목록 밖)는 집계 눈에서 공백이다(띄운 IP)
    if (WS.test(ch) || (!CTRL50.test(ch) && !MARK.test(ch) && nfcBlank(ch))) assert.ok(sp, `U+${cp.toString(16)} → ${JSON.stringify(stored)}`);
  }
  assert.ok(marks > 2000, `결합 문자 — ${marks}`);
  assert.ok(spaced > 1000, `공백 갈래 17 + 허용 목록 밖 글자(51회차) — ${spaced}`);
});

let rid; let rackId; let rev;
const placeAll = async (labels) => {
  const ids = [];
  for (const label of labels) {
    const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + ids.length + 20 * placeAll.n, uSize: 1, kind: 'other', label: `t${ids.length}` } });
    assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev; ids.push(p.body.id);
  }
  placeAll.n += 1;
  const db = await R.openRackDb();
  labels.forEach((t, i) => db.prepare('UPDATE rack_place SET label = ? WHERE id = ?').run(t, ids[i]));   // 그 전에 저장된 꼴 — 정리를 거치지 않은 글을 원장에 직접
  await R._resyncForTest();
  return ids;
};
placeAll.n = 0;

test('R50L-1 · R50S-1 · R50S-3: 가림 집계(라우트)가 49회차 판이 놓친 꼴 · 점 닮은 IP · 빈 글리프로 띄운 옛 글을 센다', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  rid = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'A1', heightU: 48 } }); rackId = k.body.id; rev = k.body.rev;
  const COUNT = ['U5 10.20 .30.71', 'node 3 10.20 .30.72', '10.20 .30.73 2U', '10.20 .30.74 4', 'rack 9  10.20 .30.75', '#7 10.20 .30.76',
    '10\u300220\u300230\u300277', 'mgmt 10\u202420\u202430\u202478', '10\u00b720\u00b730\u00b779', 'old 10.20\u{1D159}.30.80', 'old 10.20\u{13441}.30.81'];
  const NOT = ['web\u00b701', '1\u30022\u30023', 'rack 10 20 30'];
  // 52회차: U+16FE4(결합 문자 Mn)는 공백이 아니라 지운다 — 점만 쓴 IPv4 가 되어 집계가 아니라 지금 가림이 잡는다
  const MASKED = ['old 10.20\u{16FE4}.30.82', 'old 10.2\u03070.30.83'];
  const ids = await placeAll([...COUNT, ...NOT, ...MASKED]);
  const c = (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
  const alt = new Set(c.samples.filter((x) => x.hits.includes('altIp')).map((x) => x.text));
  for (const t of COUNT) assert.ok(alt.has(t), `${t}: ${JSON.stringify([...alt])}`);
  for (const t of [...NOT, ...MASKED]) assert.ok(!alt.has(t), `${t} 는 세지 않는다`);
  const seen = (await call('GET /tools/rack/room/:id', { user: OP_A, params: { id: rid } })).body;
  for (const [i, t] of MASKED.entries()) {
    const lbl = seen.places.find((x) => x.id === ids[COUNT.length + NOT.length + i]).label;
    assert.ok(!/30\.8[23]/.test(lbl), `${JSON.stringify(t)} → ${JSON.stringify(lbl)} (가려야 한다)`);
  }
});

test('R50S-1: 빈 글리프는 공백으로 저장 · 그 전에 저장된 꼴도 이름 쌍둥이(같은 이름)로 본다', async () => {
  const a = await op({ op: 'rack.add', roomId: rid, rev, rack: { name: 'R\u{1D159}01', heightU: 42 } }); assert.equal(a.statusCode, 200); rev = a.body.rev;
  const view = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: rid } })).body;
  assert.equal(view.racks.find((x) => x.id === a.body.id).name, 'R 01', '공백으로 저장');
  assert.equal((await op({ op: 'rack.add', roomId: rid, rev, rack: { name: 'R 01', heightU: 42 } })).statusCode, 409);
  const lbl = await op({ op: 'place.add', rackId, rev, place: { face: 'rear', uStart: 47, uSize: 1, kind: 'other', label: '10.20\u{1D159}.30.90' } });
  assert.equal(lbl.statusCode, 200); rev = lbl.body.rev;
  const v2 = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: rid } })).body;
  assert.equal(v2.places.find((x) => x.id === lbl.body.id).label, '10.20 .30.90', '등록부 이름에서 온 꼴도 저장은 ASCII 공백(조회 계정에 띄어 보인다)');
  // 그 전에 저장된 꼴 — 원장에 직접 넣은 랙 이름(U+2800 · U+1D159)과 새로 적는 공백 이름은 같은 이름
  // 두 칸 꼴('N<U+2800><U+2800>01')은 다시 정리해도 두 칸이라(`canonName`) 눈(`visName` — 공백 무더기를 한 칸으로)만 같은 이름으로 본다(L 관찰 — 'R 01' 옆에 200 이었다)
  for (const [i, old] of ['Q\u280001', 'P\u{1D159}01', 'N\u2800\u280001', 'M\u{1D159}\u{16FE4}01'].entries()) {
    const k2 = await op({ op: 'rack.add', roomId: rid, rev, rack: { name: `tmp${i}`, heightU: 42 } }); assert.equal(k2.statusCode, 200); rev = k2.body.rev;
    const db = await R.openRackDb();
    db.prepare('UPDATE rack_rack SET name = ? WHERE id = ?').run(old, k2.body.id);
    await R._resyncForTest();
    const twin = await op({ op: 'rack.add', roomId: rid, rev, rack: { name: `${old[0]} 01`, heightU: 42 } });
    assert.equal(twin.statusCode, 409, `${JSON.stringify(old)} 과 '${old[0]} 01' 은 같은 이름: ${JSON.stringify(twin.body)}`);
  }
});

test('R50S-2: 빈 글리프로 띄운 서비스 태그 — 범위 계정 가림 · 집계 태그가 ASCII 공백 꼴과 같다(등록부 태그에 든 빈 글리프도)', async () => {
  const LBL = ['bmc SVQ 0005', 'old SVQ\u28000005', 'old SVQ\u{1D159}0005', 'old SVQ\u{16FE4}0005', 'bmc SVW0007', 'bmc SVW 0007', 'bmc SVX0008', 'bmc SVX 0008'];
  const ids = await placeAll(LBL);
  const db = await R.openRackDb();
  LBL.forEach((t, i) => db.prepare('UPDATE rack_place SET model = ? WHERE id = ?').run(t, ids[i]));   // 모델 칸(가림의 text 길 — 표시 이름은 name 길)
  await R._resyncForTest();
  const got = async (user) => { const b = (await call('GET /tools/rack/room/:id', { user, params: { id: rid } })).body; return ids.map((id) => b.places.find((x) => x.id === id)); };
  for (const [i, p] of (await got(OP_A)).entries()) {
    for (const t of [p.label, p.model]) {
      assert.ok(!/SV[QWX]|0005|0007|0008/.test(t), `op-a: ${JSON.stringify(LBL[i])} → ${JSON.stringify(t)}`);
      assert.match(t, /•••/);
    }
  }
  // 전체 범위 계정은 시리얼을 본다 — 빈 글리프는 공백으로 보인다(같은 눈 — 표시 이름 · 모델 둘 다)
  // 52회차: U+16FE4 는 결합 문자(Mn)라 공백이 아니라 지운다('old SVQ0005')
  const FOLD = ['bmc SVQ 0005', 'old SVQ 0005', 'old SVQ 0005', 'old SVQ0005', 'bmc SVW0007', 'bmc SVW 0007', 'bmc SVX0008', 'bmc SVX 0008'];
  const all = await got(OP_ALL);
  assert.deepEqual(all.map((p) => p.label), FOLD);
  assert.deepEqual(all.map((p) => p.model), FOLD);
  const c = (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
  // 집계는 같은 눈으로 본 글을 한 번만 센다(같은 법인 · 같은 칸) — 빈 글리프 꼴 셋은 'old SVQ 0005' 하나로
  for (const t of LBL) assert.ok(c.samples.some((x) => L.seenText(x.text) === L.seenText(t) && x.hits.includes('tag')), `집계 태그: ${t}`);
});

test('R50W-2: 판 상세의 restoreBase = 미리 보기를 계산한 원장의 최신 판(관리자 판본만) — 옛 값으로 되돌리면 409 · 다시 읽으면 새 값', async () => {
  const list = async () => (await call('GET /tools/rack/versions', { user: ADMIN, query: { corp: 'kr' } })).body;
  const detail = async (user, vid) => (await call('GET /tools/rack/versions/:vid', { user, params: { vid: String(vid) }, query: { corp: 'kr' } })).body;
  const l1 = await list();
  const target = l1.versions[2].id;
  const d1 = await detail(ADMIN, target);
  assert.equal(d1.restoreBase, l1.latestId);
  for (const user of [OP_ALL, OP_A]) { const d = await detail(user, target); assert.ok(d.ok && !('restoreBase' in d), `${user.username}: 관리자 판본에만`); }
  assert.equal((await op({ op: 'site.add', corpId: 'kr', name: 'S-next' })).statusCode, 200);
  const l2 = await list();
  assert.equal(l2.latestId, l1.latestId + 1);
  // 화면이 목록만 다시 읽고 옛 미리 보기로 누른 꼴 — 서버 대조가 막는다
  const stale = await op({ op: 'version.restore', corpId: 'kr', versionId: target, expectLatestId: d1.restoreBase });
  assert.equal(stale.statusCode, 409); assert.equal(stale.body.code, 'versionConflict');
  const d2 = await detail(ADMIN, target);
  assert.equal(d2.restoreBase, l2.latestId, '캐시가 아니라 지금 원장의 값(캐시 키에 최신 판 번호)');
  const ok = await op({ op: 'version.restore', corpId: 'kr', versionId: target, expectLatestId: d2.restoreBase });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
});
