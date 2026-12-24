// 키볼트 단계 3 결함 수정 — 가져오기의 판정(util/csv.js 의 엄격한 따옴표 · importParse.js · importFile.js · importPlan.js · importTemplate.js). 시험마다 이름에 결함 번호를 적었다(설계 docs/design/key-vault/README.md §12).
//   규칙: 어느 대상인지 · 무슨 값인지 모르면 넣지 않는다 · 까닭은 고칠 수 있게 말한다 · 칸이 밀렸을 수 있는 행의 글자는 되돌리지 않는다.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';

process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL; const at = (f) => path.join(process.env.CONFIG_DIR, f);
const JSZip = createRequire(createRequire(import.meta.url).resolve('exceljs'))('jszip');
(await import('../src/security/secretVault.js')).saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const CSV = await import('../src/util/csv.js'); const IP = await import('../src/bmusage/onboard/importParse.js'); const { parseVaultFile } = await import('../src/keyvault/importFile.js');
const PLAN = await import('../src/keyvault/importPlan.js'); const TPL = await import('../src/keyvault/importTemplate.js'); const OPS = await import('../src/keyvault/ops.js'); const A = await import('../src/keyvault/accounts.js'); const APPLY = await import('../src/keyvault/importApply.js'); const { attemptKey } = await import('../src/keyvault/attemptKey.js'); const { invalidate } = await import('../src/keyvault/view.js');
(await import('../src/keyvault/adapters/idrac.js'))._setPokeForTest(() => {});
const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const ST = await import('../src/sshaccess/state.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const REG = await import('../src/idrac/registry.js'); const CVP = await import('../src/cvp/registry.js'); const SAN = await import('../src/sanswitch/registry.js'); const G = await import('../src/gpu/settings.js'); const DC = await import('../src/datacenter/store.js'); const { store } = await import('../src/store.js');

DC.addDatacenter({ id: 'dca', name: '폴란드' }); DC.addDatacenter({ id: 'dcb', name: '한국' }); DC.addDatacenter({ id: 'dcc', name: 'dcb' });   // 이름이 다른 법인의 키와 같은 법인
const VCS = ['vcA', 'vcB', 'vcK', 'vcX', 'vcY']; for (const [v, d] of [['vcA', 'dca'], ['vcB', 'dca'], ['vcK', 'dcb']]) DC.setVcenterDatacenter(v, d);   // vcX · vcY 는 법인에 넣지 않았다
fs.writeFileSync(at('vcenters.json'), JSON.stringify({ vcenters: VCS.map((id) => ({ id, name: `vCenter ${id.slice(2)}`, host: 'http://127.0.0.1:9', username: 'a', password: 'b', enabled: true })) }));
const vm = (vc, name, ip) => ({ id: `${vc}:vm-${name}`, vcenterId: vc, name, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux 9 (64-bit)', ipAddress: ip });
const setVms = (vms, status = {}) => { store.snapshot = { ...store.get(), source: 'live', vcenters: VCS.map((id) => ({ id, name: `vCenter ${id.slice(2)}`, status: status[id] || 'connected' })), vms }; };
const VMS = [vm('vcA', 'pl-web-07', '10.9.1.7'), vm('vcB', 'pl-web-07', '10.9.1.8'), vm('vcA', 'pl-one', '10.9.1.9')]; setVms(VMS); G.saveGpuGuestSettings({ enabled: true, vcenters: { vcA: { enabled: true }, vcB: { enabled: true } } });
const raw = (name) => BM.listBmServersRaw().find((s) => s.name === name);
const mk = (name, host, over = {}) => { const r = BM.saveBmServer({ name, host, port: 22, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const approve = (name, dc) => { const s = raw(name); const r = BM.setBmServersInherit([{ id: s.id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: BM.inheritKeyOf(s), dc }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); };
const own = async (name, over = {}) => { const s = raw(name); const r = await OPS.saveServerOwn({ serverId: s.id, expectAddr: addrKey(s.host, s.port, s.username), input: { auth: 'password', username: 'mon', password: 'Own#1', ackPassword: true, ...over }, verify: false, by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); };
const HEAD = 'corp,kind,scope,target,group,auth,username,domain,password,key,token,expires,features,note'; const csv = (...lines) => Buffer.from([HEAD, ...lines].join('\n'));
const plan = (buf, options = {}, ack = [], fileName = 'a.csv') => PLAN.planImport({ buf, fileName, options, ack }); const say = (p) => p.rows.map((r) => `${r.line}:${r.verdict}:${r.code}`); const pub = (p) => JSON.stringify({ ...p, rows: p.rows?.map(PLAN.publicRow) });
const book = async (fill, more) => { const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('계정'); fill(ws, wb); more?.(wb); return Buffer.from(await wb.xlsx.writeBuffer()); }; const xplan = async (fill, options = {}) => plan(await book((ws, wb) => { ws.addRow(HEAD.split(',')); fill(ws, wb); }), options, [], 'a.xlsx');
const bmRow = (name, pw = 'A#1', over = {}) => { const c = { corp: '폴란드', kind: 'bm-linux', scope: 'target', target: name, group: '', auth: 'password', username: 'mon', domain: '', password: pw, key: '', token: '', expires: '', features: '', note: '', ...over }; return HEAD.split(',').map((k) => c[k]); };
const line = (...a) => bmRow(...a).join(',');
mk('pl-1', '10.1.0.1'); mk('pl-2', '10.1.0.2'); mk('pl-3', '10.1.0.3'); mk('pl-22', '10.4.0.9'); mk('pl-2222', '10.4.0.9', { port: 2222 }); mk('10.5.0.2', '10.5.0.1'); mk('pl-shadow', '10.5.0.2'); mk('kr-1', '10.6.0.1', { vcenterId: 'vcK' }); mk('no-corp', '10.6.0.9', { vcenterId: 'vcX' });
for (const [id, name, host] of [['h1', 'pl-bmc-1', 'http://10.70.0.1'], ['h2', 'pl-bmc-2', '10.70.0.2']]) { const r = REG.addServer({ id, name, host, username: 'root', password: 'Bmc#Old1', datacenterId: 'dca' }); assert.equal(r.ok, true, r.reason); }
CVP.saveServer({ name: 'pl-cvp', host: '10.91.0.1', authMode: 'token', token: 'tok-old', agent: '', verifyTls: true, enabled: false, datacenterId: 'dca' });

test('P1 큰따옴표가 어긋난 CSV 는 통째로 거절한다 — 뒤의 행을 삼켜 다른 서버의 비밀번호가 들어가지 않게(PLAN-1 · SEC-1 · V-2 · SECV-4)', async () => {
  const next = line('pl-2', 'Sec#Two'); const bad = { '비밀번호가 따옴표로 시작': [line('pl-1', '"Ab#1'), next], '두 행 다 따옴표로 시작(둘째에서 닫힌다)': [line('pl-1', '"Ab#1'), line('pl-2', '"Sec#Two'), line('pl-3', 'Sec#Three')], '닫힌 뒤에 글자': [line('pl-1', '"ab"cd#1'), next], '빈 따옴표 뒤에 글자': [line('pl-1', '""quoted#1'), next], '메모가 따옴표로 시작': [line('pl-1', 'Ok#1', { note: '"DB 서버' }), next], '대상이 따옴표로 시작': [line('"pl-1', 'Ok#1'), next], '마지막 행': [next, line('pl-1', '"Ab#1')] };
  for (const [name, rows] of Object.entries(bad)) {
    const p = await plan(csv(...rows)); assert.deepEqual([p.ok, p.code, p.status], [false, 'open-quote', 400], name); const n = name === '마지막 행' ? 3 : 2;
    assert.equal(p.reason, `${n}행의 큰따옴표가 닫히지 않았습니다 — 큰따옴표로 시작하는 값은 값 전체를 큰따옴표로 감싸고, 값 안의 큰따옴표는 두 번 적어 주세요. 한 행도 읽지 않았습니다.`, name); assert.doesNotMatch(JSON.stringify(p), /Sec#|Ab#1|Ok#1/, name);
  }
  const ok = await plan(csv(line('pl-1', '"""Ab""#1"'), line('pl-2', 'a"b'), line('pl-3', '"x,y"', { note: '"DB, ""주"""' }))); assert.deepEqual(ok.rows.map((r) => r.item?.input.password), ['"Ab"#1', 'a"b', 'x,y'], '바르게 감싼 것과 가운데 든 따옴표는 그대로 받는다'); assert.equal(ok.rows[2].item.note, 'DB, "주"');
  const big = await plan(csv(line('pl-1', `"Ab#1`), ...Array.from({ length: 200 }, (_, i) => line(`x-${i}`, 'Sec#Two')))); assert.equal(big.code, 'open-quote', '칸 길이 상한에 먼저 걸려도 따옴표 이야기를 한다'); assert.match(big.reason, /^2행의 한 칸이 8,192자를 넘습니다 — 큰따옴표가 닫히지 않아/); assert.doesNotMatch(big.reason, /Sec#/);
});

test('P2 엄격한 읽기는 이 가져오기만 — 다른 가져오기의 결과는 그대로이고, 나눠 읽어도 한 번에 읽은 것과 같다(PLAN-1 · PLAN-17)', async () => {
  assert.deepEqual(CSV.parseCsvRows('a,b\n"ab"cd,x\n"open,1\n2'), [['a', 'b'], ['abcd', 'x'], ['open,1\n2']]); assert.throws(() => CSV.parseCsvRows('a\n"x', { strict: true }), (e) => e.code === 'open-quote' && e.line === 2);
  assert.throws(() => CSV.parseCsvRows('a\n\n\nb\n', { maxRows: 3 }), /CSV 행이 최대 3행을 넘습니다\./); assert.deepEqual(CSV.parseCsvRows('a\n\n\nb\n', { maxRows: 2, maxLines: 9 }), [['a'], ['b']]); assert.throws(() => CSV.parseCsvRows('\n'.repeat(12), { maxRows: 2, maxLines: 9 }), (e) => e.code === 'too-many-lines');
  const unit = '한,"b ""q"" \r\n,",c\r\n,,\r\n"","끝"\r\n';   // 조각의 경계가 따옴표 두 개 · CRLF · 빈 칸의 한가운데에 놓이도록 한 글자씩 민다
  for (let pad = 0; pad < unit.length; pad += 1) { const s = `${'x'.repeat(pad)}\n${unit.repeat(1400)}`; assert.ok(s.length > 32_768); for (const o of [{ keepBlank: true, strict: true }, {}]) assert.deepEqual(await CSV.parseCsvRowsAsync(s, o), CSV.parseCsvRows(s, o), `민 글자 ${pad}`); }
  const on = await IP.parseOnboardFile(Buffer.from('corp,name,host\n폴란드,"srv"-1,10.0.0.1\n폴란드,"srv\n2",10.0.0.2\n')); assert.equal(on.ok, true, on.reason); assert.deepEqual(on.rows.map((r) => r.cells.name), ['srv-1', 'srv\n2'], '서버 등록 가져오기는 예전처럼 읽는다');
});

test('P3 큰 파일 · 같은 자리 5,000행에서도 이벤트 루프에 차례를 준다(PLAN-17)', async () => {
  const ticks = async (f) => { let n = 0; let on = true; const t = () => { n += 1; if (on) setImmediate(t); }; setImmediate(t); const r = await f(); on = false; return { n, r }; };
  const big = csv(...Array.from({ length: 5000 }, (_, i) => line(`없는서버-${i}`, `A#${i}`, { note: '메'.repeat(230) }))); assert.ok(big.length > 3_000_000 && big.length < 4 * 1024 * 1024, String(big.length));
  const read = await ticks(() => IP.readTable(big, { keepBlank: true })); assert.equal(read.r.ok, true, read.r.reason); assert.ok(read.n >= 2, `읽는 동안 ${read.n}번`);
  const same = await ticks(() => plan(csv(...Array.from({ length: 5000 }, () => line('pl-1'))))); assert.deepEqual([same.r.counts.new, same.r.counts.skip], [0, 5000]); assert.ok(same.n >= 3, `판정하는 동안 ${same.n}번`);
  assert.equal(same.r.rows[0].reason, '같은 자리를 적은 행이 또 있습니다(3, 4, 5, 6, 7행 등) — 한 줄만 남겨 주세요'); assert.equal(same.r.rows[4999].reason, '같은 자리를 적은 행이 또 있습니다(2, 3, 4, 5, 6행 등) — 한 줄만 남겨 주세요');
});

test('P4 어느 칸이든 줄바꿈 · 탭 · 제어 글자가 들면 그 행을 건너뛰고 내용을 되돌리지 않는다(PLAN-1 · V-2 · SECV-4)', async () => {
  const p = await plan(csv(line('pl-1', '"Ab#1\nSec#Two"'), line('pl-2', '"Ab#1\t"'), line('pl-3', 'Ok#1', { note: '"담당 김\n폴란드,bm-linux,Sec#Two"' }), line('"pl-1\nSec#Two"', 'Ok#1'), line('pl-1', 'Ok#1', { username: '"mon\nSec#Two"' }), line('pl-22', 'Ok#1\u0085')));
  assert.deepEqual(say(p), ['2:skip:control-char', '3:skip:control-char', '4:skip:control-char', '5:skip:control-char', '6:skip:control-char', '7:skip:control-char']); assert.doesNotMatch(pub(p), /Sec#Two|Ab#1/);
  assert.equal(p.rows[0].reason, '비밀번호 칸에 줄바꿈이나 제어 글자(탭 포함)가 들어 있습니다 — 큰따옴표로 시작하는 값을 감싸지 않으면 다음 행까지 한 칸으로 읽힙니다. 지우고 다시 올려 주세요'); assert.match(p.rows[2].reason, /^메모 칸에 /);
  const x = await xplan((ws) => { ws.addRow(bmRow('pl-1', 'Ab#1\nSec#Two')); ws.addRow(bmRow('pl-2', 'Ok#2')); }); assert.deepEqual(say(x), ['2:skip:control-char', '3:new:']); assert.doesNotMatch(x.rows[0].reason, /큰따옴표/);
  const pem = await plan(csv(line('pl-1', '', { auth: 'ssh-key', key: '"-----BEGIN OPENSSH PRIVATE KEY-----\nSec#Two"' }))); assert.equal(pem.rows[0].code, 'key-body', '키 본문이면 키 이야기를 한다'); assert.doesNotMatch(pub(pem), /Sec#Two|BEGIN/);
});

test('P5 넘친 칸은 비어 있어도, 이름 없는 열은 값이 있으면 그 행을 넣지 않는다 — 쉼표에서 잘린 비밀번호(SEC-5 · PLAN-9)', async () => {
  const p = await plan(csv(`${line('pl-1', 'Ok#1')},`, line('pl-2', 'P@ss,w0rd'), line('pl-3', 'Ok#3'))); assert.deepEqual(say(p), ['2:skip:extra-cells', '3:skip:extra-cells', '4:new:']); assert.doesNotMatch(pub(p), /w0rd|P@ss/);
  const short = Buffer.from('corp,kind,target,username,note,password\n폴란드,bm-linux,pl-1,mon,메모,Sec#A,\n'); assert.deepEqual(say(await plan(short)), ['2:skip:extra-cells'], '쉼표로 끝나는 비밀번호(Sec#A,)와 가려낼 수 없다');
  const blankHead = Buffer.from('corp,kind,target,username,password,,note\n폴란드,bm-linux,pl-1,mon,P@ss,w0rd,메모\n폴란드,bm-linux,pl-2,mon,Ok#2,,메모\n'); const b = await plan(blankHead); assert.deepEqual(say(b), ['2:skip:unnamed-cells', '3:new:']); assert.match(b.rows[0].reason, /^이름 없는 열에 값이 있습니다/); assert.doesNotMatch(pub(b), /w0rd/);
  const x = await xplan((ws) => { ws.addRow([...bmRow('pl-1', 'P@ss'), 'w0rd']); ws.addRow([...bmRow('pl-2', 'Ok#2'), '', '']); }); assert.deepEqual(say(x), ['2:skip:unnamed-cells', '3:new:'], '엑셀은 값이 있을 때만'); assert.doesNotMatch(pub(x), /w0rd/);
});

test('P6 병합 셀 — 법인 · 구분 한 열의 세로 병합만 받고, 다른 열이 걸치면 그 행을 넣지 않는다(PLAN-6 · SECV-3)', async () => {
  const fill = (merge) => (ws) => { for (const n of ['pl-1', 'pl-2', 'pl-3']) ws.addRow(bmRow(n, `Sec#${n}`)); ws.mergeCells(merge); }; const code = (p) => p.rows.map((r) => r.code);
  assert.deepEqual(code(await xplan(fill('A2:A4'))), ['', '', '']); assert.deepEqual(code(await xplan(fill('B2:B4'))), ['', '', '']);
  for (const [m, want] of [['I2:I3', ['merged', 'merged', '']], ['D2:D3', ['merged', 'merged', '']], ['G3:G4', ['', 'merged', 'merged']], ['I2:N2', ['merged', '', '']], ['A2:B3', ['merged', 'merged', '']]]) assert.deepEqual(code(await xplan(fill(m))), want, m);
  const p = await xplan(fill('I2:N2')); assert.equal(p.rows[0].reason, '병합된 셀에 걸친 행입니다 — 병합을 풀고 칸마다 값을 적어 주세요(법인 · 구분 칸의 세로 병합만 받습니다)'); assert.doesNotMatch(pub(p), /Sec#/);
});

test('P7 오류 칸 · 결과 없는 수식은 빈 칸이 아니다 — 범위 · 도메인 · 만료일 · 기능이 넓어지지 않는다. 결과가 있는 수식은 그 종류로 본다(PLAN-5)', async () => {
  const f = (o) => bmRow(o.target ?? 'pl-1', o.password ?? 'A#1', o); const na = { formula: 'VLOOKUP(1,A1:B2,2,0)', result: { error: '#N/A' } }; const none = { formula: 'X()' };
  const z = await JSZip.loadAsync(await book((ws) => { ws.addRow(HEAD.split(',')); for (const o of [{ scope: '', target: na }, { auth: '', domain: none }, { expires: na }, { features: { error: '#REF!' } }, { username: { formula: 'A1', result: 7 } }, { target: 'pl-3', password: { text: 'x', hyperlink: 'http://x' } }, { target: { formula: 'A1', result: 'pl-1' }, note: { formula: 'A1', result: 3 } }, { target: 'pl-2', password: { formula: 'A1', result: { error: '#N/A' } } }]) ws.addRow(f(o)); }));
  const sheet = 'xl/worksheets/sheet1.xml'; const xml = await z.file(sheet).async('string'); const num = xml.replace(/<c r="I7"[^>]*><v>[^<]*<\/v><\/c>/, '<c r="I7"><v>12345</v></c>'); assert.notEqual(num, xml, '숫자 칸에 링크를 건 모양으로 고친다'); z.file(sheet, num); const p = await plan(await z.generateAsync({ type: 'nodebuffer' }), { shared: true }, [], 'a.xlsx');
  assert.deepEqual(say(p), ['2:skip:cell-error', '3:skip:cell-error', '4:skip:cell-error', '5:skip:cell-error', '6:skip:cell-type', '7:skip:cell-type', '8:new:', '9:skip:cell-error'], JSON.stringify(p.rows.map((r) => r.reason)));
  assert.equal(p.rows[0].reason, '대상 칸이 오류 값입니다(수식의 결과가 오류이거나 없음) — 값을 텍스트로 적어 주세요'); assert.equal(p.rows[3].reason, '허용 기능 칸이 오류 값입니다 — 값을 텍스트로 적어 주세요'); assert.deepEqual([p.rows[5].value.state, p.rows[7].value.state], ['number', 'formula-error']); assert.equal(p.rows[0].scope, 'target', '못 읽은 대상 칸이 구분 전체가 되지 않는다');
});

test('P8 대상 찾기 — 적은 포트가 다르면 그 서버가 아니다. 이름과 주소가 다른 대상을 가리키면 넣지 않는다. http:// 와 끝의 / 는 없는 셈 친다(PLAN-2 · PLAN-3 · V-5 · PLAN-14②)', async () => {
  const p = await plan(csv(line('10.1.0.1:2222'), line('10.1.0.2:22'), line('10.4.0.9'), line('10.4.0.9:2222'), line('10.5.0.2'), line('10.5.0.2:22'), line('https://10.1.0.3/')));
  assert.deepEqual(say(p), ['2:skip:port-mismatch', '3:new:', '4:skip:many-targets', '5:new:', '6:skip:many-targets', '7:new:', '8:new:'], JSON.stringify(p.rows.map((r) => r.reason)));
  assert.deepEqual([p.rows[1], p.rows[3], p.rows[5], p.rows[6]].map((r) => [r.name, r.addr]), [['pl-2', '10.1.0.2:22'], ['pl-2222', '10.4.0.9:2222'], ['pl-shadow', '10.5.0.2:22'], ['pl-3', '10.1.0.3:22']]);
  assert.equal(p.rows[0].reason, '그 주소는 있지만 포트가 다릅니다(등록된 포트 22) — 포트를 고치거나 그 서버를 먼저 등록해 주세요'); assert.equal(p.rows[2].reason, '주소가 같은 대상이 2대 있습니다 — 주소:포트 로 적어 주세요'); assert.equal(p.rows[4].reason, '적은 글자가 한 대상의 이름이면서 다른 대상의 주소입니다 — 주소:포트 로 적어 주세요');
  const other = await plan(csv(line('10.4.0.9:3333'))); assert.match(other.rows[0].reason, /\(등록된 포트 22 · 2222\)/);
  mk('10.1.0.3:22', '10.5.0.9'); const typed = await plan(csv(line('10.1.0.3:22'), line('https://10.1.0.3:22'))); assert.deepEqual(typed.rows.map((r) => [r.verdict, r.name]), [['skip', '10.1.0.3:22'], ['new', 'pl-3']]); assert.match(typed.rows[0].reason, /— 주소 앞에 https:\/\/ 를 붙이거나 다른 이름으로 적어 주세요$/, '이미 포트까지 적은 사람에게 주소:포트 로 적으라고 하지 않는다');
  const id = (target) => line(target, 'B#1', { kind: 'idrac', username: 'root' }); const h = await plan(csv(id('10.70.0.1'), id('https://10.70.0.2/')), { overwrite: true }); assert.deepEqual(h.rows.map((r) => [r.verdict, r.name]), [['new', 'pl-bmc-1'], ['new', 'pl-bmc-2']]);
});

test('P9 아직 목록을 받지 못한 vCenter 가 있으면 ‘등록되지 않았다’ 고 단정하지 않고, 이름만 적은 VM 행은 묻는다(V-4)', async () => {
  const v = (target, over) => line(target, 'V#1', { kind: 'vm-linux', username: 'ops', ...over }); const f = csv(v('pl-web-07'), v('pl-gone'), v('pl-one'), v('pl-one', { group: 'vCenter A', target: '10.9.1.9' }));
  const before = await plan(csv(v('pl-web-07'), v('pl-gone'), v('pl-one'))); assert.deepEqual(say(before), ['2:skip:many-targets', '3:skip:target-missing', '4:new:']);
  try {
    setVms(VMS.filter((x) => x.vcenterId !== 'vcB'), { vcB: 'unreachable' }); const p = await plan(f); assert.deepEqual(say(p).slice(0, 2), ['2:confirm:', '3:skip:target-gap'], JSON.stringify(p.rows.map((r) => r.reason)));
    assert.match(p.rows[0].reason, /vCenter ‘vCenter B’ 의 VM 목록을 아직 받지 못했습니다 — 거기에도 이름이 같은 VM 이 있는지 모릅니다\. 맞으면 체크해서 넣기/); assert.match(p.rows[1].reason, /받은 뒤 다시 올려 주세요/); assert.doesNotMatch(p.rows[1].reason, /등록되지 않은 대상입니다/);
    const g = await plan(csv(v('pl-one', { group: 'vCenter A' }))); assert.deepEqual(say(g), ['2:new:'], 'group 칸을 적었으면 묻지 않는다'); const ack = await plan(f, {}, [2]); assert.equal(ack.rows[0].verdict, 'new');
    const bm = await plan(csv(line('pl-none'))); assert.equal(bm.rows[0].code, 'target-missing', '다른 구분의 빈 곳은 말하지 않는다');
  } finally { setVms(VMS); }
});

test('P10 양식을 그대로 채워 올리면 같은 대상을 찾는다 — 이름이 다른 대상의 이름 · 주소와 같아도(PLAN-3 의 양식 쪽)', async () => {
  mk('twin', '10.8.0.1'); mk('TWIN', '10.8.0.2'); mk('10.8.0.4', '10.8.0.3'); mk('ten-four', '10.8.0.4'); mk('10.8.0.2:22', '10.8.0.5'); invalidate();
  const kind = async (k) => { const t = await TPL.blankTargets({ corp: 'dca', kind: k }); assert.equal(t.ok, true, t.reason); return t.rows; }; const col = (n) => HEAD.split(',').indexOf(n);
  const rows = [...await kind('bm-linux'), ...await kind('vm-linux')]; assert.equal(rows.length, BM.listBmServersRaw().filter((x) => ['vcA', 'vcB'].includes(x.vcenterId)).length + 3, String(rows.length)); const text = new Map(rows.map((r) => [r[col('target')], r]));
  const has = (...xs) => assert.deepEqual(xs.filter((x) => !text.has(x)), [], [...text.keys()].join(' ')); has('pl-1', 'ten-four'); has('10.8.0.1:22', '10.8.0.3:22'); assert.ok(!text.has('10.8.0.4') && !text.has('twin'), '이름이 다른 서버의 이름 · 주소와 같으면 이름을 적지 않는다'); has('https://10.8.0.2:22');   // 주소:포트마저 다른 서버의 이름이면 앞에 https:// 를 붙인다
  const filled = rows.map((r, i) => r.map((v, c) => (c === col('auth') ? 'password' : c === col('username') ? 'mon' : c === col('password') ? `T#${i}` : v)).join(',')); const p = await plan(csv(...filled)); assert.deepEqual(p.rows.filter((r) => r.verdict !== 'new').map((r) => [r.name, r.reason]), []); assert.equal(new Set(p.rows.map((r) => r.item.x.ref)).size, rows.length, '행마다 다른 대상이다');
  const names = new Set(p.rows.map((r) => `${r.name}|${r.addr}`)); for (const s of BM.listBmServersRaw().filter((x) => x.vcenterId === 'vcA')) assert.ok(names.has(`${s.name}|${s.host}:${s.port}`), s.name);
});

test('P11 판정 지문 — 미리보기 뒤에 그 대상의 주소 · 값 · 구분 전체 계정이 바뀌면 다른 판정이다. 상관없는 대상과 수집이 적는 값은 아니다(PLAN-4 · AP-9)', async () => {
  mk('sg-1', '10.11.0.1'); mk('sg-2', '10.11.0.2'); await own('sg-1'); await own('sg-2'); const f = csv(line('sg-1', 'File#1')); const o = { overwrite: true }; const sig = async (buf = f, opt = o, ack = []) => { const p = await plan(buf, opt, ack); assert.equal(p.rows[0].item !== undefined, true, p.rows[0].reason); return p.planSig; };
  const s0 = await sig(); assert.equal(PLAN.sigDiff(s0, await sig()), '', '아무것도 안 바뀌면 같다'); assert.equal(PLAN.sigDiff(s0, await sig(f, { overwrite: true, shared: true })), 'plan', '고른 것이 다르면 다시 읽게 한다'); await own('sg-2', { password: 'Other#2' }); assert.equal(PLAN.sigDiff(s0, await sig()), '', '상관없는 대상의 변경'); await own('sg-1', { password: 'New#Now' }); const s1 = await sig(); assert.equal(PLAN.sigDiff(s0, s1), 'plan', '누가 그 계정의 비밀번호를 고쳤다');
  const s = raw('sg-1'); assert.equal(BM.saveBmServer({ id: s.id, name: s.name, host: '10.11.0.77', port: s.port, username: s.username, mounts: s.mounts, enabled: true, vcenterId: s.vcenterId, os: s.os, agent: '' }).ok, true); const moved = await sig(csv(line('sg-1', 'File#1', { target: 'sg-1' }))); assert.equal(PLAN.sigDiff(s1, moved), 'plan', '주소가 바뀌었다');
  mk('sg-3', '10.11.0.3'); const n = csv(line('sg-3', 'File#1')); const n0 = await sig(n, {}); const t = raw('sg-3'); assert.equal(BM.saveBmServer({ id: t.id, name: t.name, host: '10.11.0.33', port: t.port, username: t.username, mounts: t.mounts, enabled: true, vcenterId: t.vcenterId, os: t.os, agent: '' }).ok, true); assert.equal(PLAN.sigDiff(n0, await sig(n, {})), 'plan', '계정이 없던 서버도 주소가 바뀌면 다른 서버일 수 있다');
  const all = csv('한국,bm-linux,all,,,password,k,,K#File,,,,,'); const os = { overwrite: true, shared: true }; const mkAll = (over) => OPS.saveKindAccount({ input: { corp: 'dcb', kind: 'bm-linux', auth: 'password', username: 'k', password: 'K#0', note: '담당 김', features: ['bm-usage'], ...over }, by: 'own' }); const first = await mkAll(); const cur = () => { const c = A.acctFor('dcb', 'bm-linux'); return { id: c.id, updatedAt: c.updatedAt }; }; assert.equal(first.ok, true, first.reason);
  const k0 = await sig(all, os); assert.equal(PLAN.sigDiff(k0, await sig(all, os, [2])), '', '체크해도 같은 지문이다'); await new Promise((r) => setTimeout(r, 3)); const again = await mkAll({ ...cur(), password: 'K#Now' }); assert.equal(again.ok, true, again.reason); assert.equal(PLAN.sigDiff(k0, await sig(all, os)), 'plan', '구분 전체 계정이 바뀌었다');
});

test('P12 묶음 행 — 다른 묶음 · 법인도 쓰는 공통 계정이면 묻고, 한 파일의 두 묶음이 같은 계정이면 둘 다 넣지 않는다(PLAN-7 · V-1)', async () => {
  mk('gb-1', '10.12.0.1', { vcenterId: 'vcB' }); approve('gb-1', 'dca'); approve('kr-1', 'dcb'); const a = KS.saveAccount({ name: 'smon', kind: 'os', corp: '', username: 'smon', os: 'linux', password: 'Share#1', features: ['bm-usage'] }, { by: 'own' }); assert.equal(a.ok, true, a.reason); const bind = (vc) => { const r = ST.setAssign(vc, 'linux', { account: a.account.id }, { by: 'own' }); assert.equal(r.ok, true, r.reason); };
  const g = (group, pw, corp = '폴란드') => line('', pw, { corp, scope: 'group', group, username: 'smon' }); const o = { overwrite: true, shared: true }; bind('vcB'); const alone = await plan(csv(g('vCenter B', 'New#B')), o); assert.deepEqual(alone.rows[0].asks, ['many'], alone.rows[0].reason); assert.equal(alone.rows[0].replaces, true);
  bind('vcK'); const p = await plan(csv(g('vCenter B', 'New#B')), o); assert.deepEqual(p.rows[0].asks, ['many', 'shared-elsewhere'], p.rows[0].reason); assert.match(p.rows[0].reason, /이 계정은 다른 묶음 1곳.*그쪽도 바뀝니다\. 먼저 붙어 보는 것은 모두 합쳐 한 대뿐입니다 — 맞으면 체크해서 넣기/); assert.equal(PLAN.sigDiff(alone.planSig, p.planSig), 'plan', '미리보기 뒤에 다른 묶음이 그 계정을 쓰기 시작했으면 다시 본다');
  const two = await plan(csv(g('vCenter B', 'New#B'), g('vCenter K', 'New#K', '한국')), o); assert.deepEqual(say(two), ['2:skip:shared-acct', '3:skip:shared-acct']); assert.equal(two.rows[0].reason, '두 묶음이 같은 공통 계정을 씁니다(3행) — 서버 접속에서 계정을 나눈 뒤 다시 올려 주세요');
  assert.deepEqual(say(await plan(csv(g('vCenter B', 'New#B'), g('vCenter K', 'New#K', '한국')), { shared: true })), ['2:same:exists', '3:same:exists'], '덮어쓰지 않으면 둘 다 그대로다');
  G.saveGpuGuestSettings({ enabled: true, vcenters: { vcA: { enabled: true, vms: { 'vcA:vm-pl-one': { username: 'x', password: 'V#Own' } } }, vcB: { enabled: true } } }); const v = await plan(csv(line('', 'G#1', { kind: 'vm-linux', scope: 'group', group: 'vCenter A', username: 'ops' })), { shared: true }); assert.deepEqual(v.rows[0].asks, ['many'], v.rows[0].reason); assert.match(v.rows[0].reason, /전용 계정이 있는 1대는 그대로/, 'VM 묶음의 안내는 묻지 않고 싣는다');
});

test('P13 허용 기능 — 파일의 칸 → 고른 기본값 → 지금 값. 네 개를 다 고르면 네 개다(PLAN-8 · AV-5 · W-06)', async () => {
  mk('ft-1', '10.13.0.1'); mk('ft-2', '10.13.0.2'); approve('ft-1', 'dca'); await own('ft-1', { features: ['bm-usage'] }); await own('ft-2'); const all = OPS.BM_FEATURES.map((f) => f.id); const of = async (features, options) => { const p = await plan(csv(line('ft-1', 'N#1', { features }), line('ft-2', 'N#2')), { overwrite: true, ...options }); assert.equal(p.rows[0].verdict, 'new', p.rows[0].reason); return p.rows.map((r) => r.item.input.features ?? null); };
  assert.deepEqual(await of(''), [['bm-usage'], null], '나눠 둔 기능은 잇고, 나누지 않은 것은 예전처럼'); assert.deepEqual(await of('', { features: ['server-info'] }), [['server-info'], ['server-info']]); assert.deepEqual((await of('bm-storage', { features: ['server-info'] }))[0], ['bm-storage']);
  assert.deepEqual(PLAN.parseOptions({ features: all }).features, all); assert.deepEqual([PLAN.parseOptions({ features: [] }).features, PLAN.parseOptions({}).features, PLAN.parseOptions({ features: ['없는것'] }).features], [null, null, null]); assert.deepEqual((await of('', { features: all }))[1], all);
  const kind = await plan(csv('폴란드,bm-windows,all,,,password,k,,K#1,,,,,'), { shared: true, features: all }); assert.deepEqual(kind.rows[0].item.input.features, all, '구분 전체 행에서 ‘서버 명령 실행’ 이 말없이 빠지지 않는다');
});

test('P14 지금 있는 계정의 값을 바꾸는 행은 그렇게 말한다 — 수는 ‘새로 넣음’ 과 ‘확인 필요’ 를 나눠 센다(W-02)', async () => {
  mk('rp-1', '10.14.0.1'); mk('rp-2', '10.14.0.2'); await own('rp-1', { password: 'Same#1' }); await own('rp-2'); const f = csv(line('rp-1', 'Same#1'), line('rp-2', '"New#2 "'), line('pl-1', 'A#1')); const p = await plan(f, { overwrite: true });
  assert.deepEqual(p.rows.map((r) => [r.verdict, !!PLAN.publicRow(r).replaces, r.reason]), [['new', true, '지금 있는 계정의 값을 바꿉니다'], ['confirm', true, '비밀번호 끝에 공백이 있습니다 — 맞으면 체크해서 넣기 · 지금 있는 계정의 값을 바꿉니다'], ['new', false, '']]); assert.deepEqual([p.replaces, p.replacesAsk], [1, 1]);
  const acked = await plan(f, { overwrite: true }, [3]); assert.deepEqual([acked.replaces, acked.replacesAsk], [2, 0]); const off = await plan(f); assert.deepEqual([off.replaces, off.replacesAsk, say(off)[0]], [0, 0, '2:same:exists']); assert.ok(!('replaces' in PLAN.publicRow(off.rows[0])));
});

test('P15 칸이 밀렸을 수 있는 행의 글자는 응답에 없다 — 대상 · 계정 · 묶음 · 법인 · 구분 · 사유 어디에도(V-3)', async () => {
  const S = 'Sec#Shift'; const p = await plan(csv(`폴란드,bm-linux,target,pl-1,password,mon,${S}`, line(S, '', { username: 'mon' }), line('pl-1', 'x', { auth: S }), line('pl-1', 'x', { scope: S }), line('pl-1', 'x', { features: `"bm-usage, ${S}"` }), `${line('pl-1', 'x', { username: S })},`, `${S},bm-linux,target,pl-1,,,,,,,,,,`, `폴란드,${S},target,pl-1,,,,,,,,,,`, line('pl-1', 'enc$1$x', { username: S }), `폴란드,bm-linux,target,pl-1,${S},,,,,,,,,`));
  assert.doesNotMatch(pub(p), /Sec#Shift/, JSON.stringify(p.rows.map((r) => [r.line, r.reason]))); assert.deepEqual([p.rows[0].who, p.rows[1].name, p.rows[0].name], ['(표시하지 않음)', '(표시하지 않음)', 'pl-1'], '등록부에 있는 이름은 보인다'); assert.equal(p.rows[4].reason, '2번째 기능 이름을 알 수 없습니다 — 기능이나 기능 묶음의 이름을 적어 주세요'); assert.ok(p.rows.every((r) => r.verdict === 'skip'));
  const plain = await plan(csv(line('pl-1', 'A#1', { corp: '독일' }), line('pl-1', 'A#1', { kind: 'storage' }), line('pl-1', 'A#1', { kind: 'bm-windows' }))); assert.deepEqual([plain.rows[0].reason, plain.rows[0].who], ['법인 ‘독일’ 이 목록에 없습니다', 'mon'], '멀쩡한 행에서는 무엇을 고칠지 그대로 말한다'); assert.match(plain.rows[1].reason, /^구분 ‘storage’ 가 목록에 없습니다/); const g = (await plan(csv(line('', 'x', { scope: 'group', group: '없는묶음' })))).rows[0]; assert.deepEqual([g.code, g.group, g.reason.includes('없는묶음')], ['bad-group', '없는묶음', false]);
});

test('P16 값의 겉모습 — 앞에 공백을 붙인 암호문 · 가림 글자는 넣지 않고, 토큰의 공백은 떼고 말하며, 지수 표기 · 보이지 않는 글자는 묻는다(SEC-4 · PLAN-13 · PLAN-15 · V-8)', async () => {
  const t = (token) => line('pl-cvp', '', { kind: 'network', auth: 'token', username: '', token }); const one = async (r, o = { overwrite: true }) => (await plan(csv(r), o)).rows[0];
  assert.equal((await one(t(' enc$1$abc'))).code, 'sealed-input'); assert.equal((await one(line('pl-1', '\u00a0enc$1$abc'))).code, 'sealed-input'); assert.equal((await one(line('pl-1', '********'))).code, 'masked-value'); assert.equal((await one(line('pl-1', ' ******** '))).code, 'masked-value'); assert.equal((await one(t('********'))).code, 'masked-value'); assert.equal((await one(line('pl-1', '*****'))).verdict, 'new'); assert.equal((await one(line('pl-1', '   '))).code, 'no-value');
  const sp = await one(t(' Tok#1 ')); assert.deepEqual([sp.verdict, sp.item.input.token, sp.reason], ['new', 'Tok#1', '지금 있는 계정의 값을 바꿉니다 · 토큰의 앞뒤 공백은 떼고 넣습니다']); assert.deepEqual(PLAN.publicRow(sp).value, { state: 'given', spaces: true });
  const e = await one(line('pl-1', '4.11E+15')); assert.deepEqual([e.verdict, e.asks], ['confirm', ['exponent']]); assert.match(e.reason, /^비밀번호가 지수 표기 꼴입니다/); assert.doesNotMatch(e.reason, /4\.11/); for (const v of ['4.11', 'E+15', '4.11E+15x', 'a4E+15']) assert.equal((await one(line('pl-1', v))).verdict, 'new', v); assert.deepEqual((await one(t('1E+20'))).asks, ['exponent']);
  const x = await xplan((ws) => { ws.addRow(bmRow('pl-1', '4.11E+15')); }); assert.equal(x.rows[0].verdict, 'new', '엑셀의 글자 칸이면 사람이 적은 그대로다'); const z = await one(line('pl-1', 'Ab#1\u200b', { username: 'mo\u200bn' })); assert.deepEqual([z.verdict, z.asks], ['confirm', ['invisible']]); assert.match(z.reason, /^계정 · 비밀번호 칸에 눈에 보이지 않는 글자/);
});

test('P17 구분 전체 행의 메모 칸이 비면 있던 메모를 잇는다 — 저장 함수에 메모를 싣지 않는다(PLAN-16 · AV-4)', async () => {
  const w = await OPS.saveKindAccount({ input: { corp: 'dcb', kind: 'bm-windows', auth: 'password', username: 'k', password: 'K#1', note: '담당 김', features: ['bm-usage'] }, by: 'own' }); assert.equal(w.ok, true, w.reason); const f = (note) => csv(`한국,bm-windows,all,,,password,k,,K#2,,,,,${note}`); const o = { overwrite: true, shared: true };
  const p = await plan(f(''), o); assert.ok(!('note' in PLAN.sharedInput(p.rows[0].item))); assert.equal(PLAN.sharedInput((await plan(f('새 메모'), o)).rows[0].item).note, '새 메모'); const r = await OPS.saveKindAccount({ input: PLAN.sharedInput(p.rows[0].item), by: 'own' }); assert.equal(r.ok, true, r.reason); assert.equal(A.acctFor('dcb', 'bm-windows').note, '담당 김');
});

test('P18 머리글 아래의 # 행은 읽지 않았다고 말하고, # 로 시작하는 번호 열은 머리글로 본다(PLAN-10)', async () => {
  const p = await plan(Buffer.from('# 설명\npassword,corp,kind,target,username\n#Pw#1,폴란드,bm-linux,pl-1,mon\nA#2,폴란드,bm-linux,pl-2,mon\n# 끝\n')); assert.deepEqual([p.commented, say(p)], [{ n: 2, lines: [3, 5] }, ['4:new:']]); assert.doesNotMatch(pub(p), /Pw#1/); const many = await plan(csv(...Array.from({ length: 30 }, () => '# x'), line('pl-1'))); assert.deepEqual([many.commented.n, many.commented.lines.length], [30, 20]);
  for (const h of ['#', '#번호', '# No.']) { const x = await plan(Buffer.from(`${h},corp,kind,target,username,password\n1,폴란드,bm-linux,pl-1,mon,A#1\n`)); assert.equal(x.ok, true, `${h} ${x.reason}`); assert.deepEqual([say(x), x.commented.n], [['2:new:'], 0], h); } assert.equal((await plan(Buffer.from('# corp, kind 를 적으세요\ncorp,kind,target,username,password\n폴란드,bm-linux,pl-1,mon,A#1\n'))).rows.length, 1);
  assert.deepEqual((await plan(csv(line('pl-1')))).commented, { n: 0, lines: [] }); assert.match((await plan(csv('# 하나', '# 둘'))).reason, /# 로 시작해 읽지 않은 행 2개/);
});

test('P19 멀쩡한 파일을 틀린 까닭으로 거절하지 않는다 — ssh- 로 시작하는 키 이름 · 빈 줄 · 세미콜론 · 법인의 키 · 법인 없는 대상(PLAN-14)', async () => {
  const pem = crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; for (const name of ['ssh-prod', 'ecdsa-key']) assert.equal(KS.addKey({ name, privateKey: pem }, { by: 'own' }).ok || name === 'ecdsa-key', true); const k = (key) => line('pl-1', '', { auth: 'ssh-key', key });
  const keys = await plan(csv(k('ssh-prod'), k('ssh-rsa AAAAB3NzaSecret mon@x'), k('ssh-none'))); assert.equal(keys.rows[0].value.key, 'ssh-prod'); assert.deepEqual(keys.rows.slice(1).map((r) => r.code), ['key-body', 'key-missing']); assert.doesNotMatch(pub(keys), /AAAAB3|ssh-none/);
  const blanks = await plan(Buffer.from([HEAD, line('pl-1'), ...Array(6000).fill(','.repeat(13)), line('pl-2')].join('\r\n'))); assert.equal(blanks.ok, true, blanks.reason); assert.deepEqual(say(blanks), ['2:new:', '6003:new:']); assert.match((await plan(Buffer.from(`${HEAD}\n${'\n'.repeat(100_001)}`))).reason, /빈 줄까지 100,000줄을 넘습니다/); assert.equal((await plan(csv(...Array.from({ length: 5001 }, (_, i) => line(`n${i}`))))).reason, '데이터 행이 5,000행을 넘습니다 — 파일을 나눠 올리세요.');
  const semi = await plan(Buffer.from('corp;kind;target;username;password\n폴란드;bm-linux;pl-1;mon;A#1\n')); assert.equal(semi.code, 'missing-header'); assert.match(semi.reason, /세미콜론\(;\)으로 나눈 파일은 읽지 않습니다/);
  const no = await plan(csv(line('no-corp', 'A#1', { corp: '법인에 넣지 않은 대상' }), line('no-corp'), line('no-corp', 'A#1', { corp: '' }), line('pl-1', 'A#1', { corp: '' }))); assert.deepEqual(no.rows.map((r) => r.code), ['no-corp-target', 'no-corp-target', 'no-corp-target', 'no-corp']); for (const r of no.rows.slice(0, 3)) assert.equal(r.reason, '법인에 넣지 않은 대상은 가져오기로 받지 않습니다 — 법인을 먼저 정해 주세요');
});

test('P20 인코딩 — 다른 인코딩을 한글로 읽지 않고, 서명이 있어도 깨진 글자를 바꿔 넣지 않는다. 안내는 CSV UTF-8 이다(PLAN-11 · V-6 · V-7)', async () => {
  const B = (...xs) => Buffer.concat(xs.map((x) => (typeof x === 'string' ? Buffer.from(x, 'latin1') : Buffer.from(x)))); const head = 'corp,kind,target,username,password\n'; const SAY = '글자 인코딩을 알 수 없습니다 — Excel 에서 ‘CSV UTF-8(쉼표로 분리)’ 로 저장해 주세요.';
  const bad = { 'cp1250 의 €': B(head, 'dca,bm-linux,pl-1,mon,Ab', [0x80], '1\n'), 'cp1250 의 ś': B(head, 'dca,bm-linux,pl-1,mon,Ab', [0x9c], '1\n'), 'CP949 확장 글자 똠': B(head, 'dca,bm-linux,', [0x8c, 0x63], ',mon,A#1\n'), 'CP949 확장 글자 뷁': B(head, 'dca,bm-linux,', [0x94, 0xee], ',mon,A#1\n'), 'UTF-8 서명 뒤의 깨진 글자': B([0xef, 0xbb, 0xbf], head, 'dca,bm-linux,pl-1,mon,Ab', [0xb1], '1\n'), 'UTF-16 의 홀수 바이트': B([0xff, 0xfe], Buffer.from(head, 'utf16le'), [0x41]) };
  for (const [name, buf] of Object.entries(bad)) { const p = await plan(buf); assert.deepEqual([p.ok, p.code, p.reason], [false, 'encoding', SAY], name); }
  const enc = async (buf) => { const p = await plan(buf); return [p.encoding, p.rows?.[0].verdict]; }; const text = `${HEAD}\n${line('pl-1')}\n`; assert.deepEqual(await enc(Buffer.from(`\ufeff${text}`)), ['utf-8-bom', 'new']); const le = Buffer.from(`\ufeff${text}`, 'utf16le'); assert.deepEqual(await enc(le), ['utf-16le', 'new']); assert.deepEqual(await enc(Buffer.from(le).swap16()), ['utf-16be', 'new']); assert.deepEqual(await enc(B(head, [0xc6, 0xfa, 0xb6, 0xf5, 0xb5, 0xe5], ',bm-linux,pl-1,mon,A#1\n')), ['euc-kr', 'new'], '한글 EUC-KR 은 그대로 받는다');
  const pl = await plan(B(head, 'dca,bm-linux,pl-1,mon,Za', [0xbf, 0xf3], '#12\ndca,bm-linux,pl-2,mon,Ok#1\n')); assert.deepEqual(pl.rows.map((r) => [r.verdict, r.asks]), [['confirm', ['encoding']], ['new', []]], '우연히 한글로 풀리는 다른 인코딩(cp1250 의 żó)은 묻는다'); assert.match(pl.rows[0].reason, /^이 파일을 한국어 인코딩\(EUC-KR\)으로 읽었는데 비밀번호에 영문 밖의 글자가 있습니다/); assert.equal((await plan(csv(line('pl-1', '한글#1')))).rows[0].verdict, 'new', 'UTF-8 이면 묻지 않는다');
});

test('P21 엑셀은 숨기지 않은 첫 시트를 읽고, 무엇을 읽지 않았는지 말한다. 모두 숨겼으면 거절한다(PLAN-12)', async () => {
  const wb = async (states) => { const w = new ExcelJS.Workbook(); for (const [i, state] of states.entries()) { const ws = w.addWorksheet(`시트${i + 1}`, { state }); ws.addRow(HEAD.split(',')); ws.addRow(bmRow('pl-1', `Pw#${i + 1}`)); } return Buffer.from(await w.xlsx.writeBuffer()); };
  const p = await plan(await wb(['hidden', 'veryHidden', 'visible', 'visible']), {}, [], 'a.xlsx'); assert.equal(p.rows[0].item.input.password, 'Pw#3'); assert.deepEqual(p.sheet, { name: '시트3', others: 3, hidden: 0 }); assert.equal((await plan(csv(line('pl-1')))).sheet, null);
  const z = await JSZip.loadAsync(await wb(['visible', 'visible'])); const f = 'xl/workbook.xml'; const xml = await z.file(f).async('string'); z.file(f, xml.replace(/ state="visible"/g, '').replace(/<sheet /g, '<sheet state="hidden" ')); const all = await plan(await z.generateAsync({ type: 'nodebuffer' }), {}, [], 'a.xlsx'); assert.deepEqual([all.ok, all.reason], [false, 'XLSX 의 시트가 모두 숨겨져 있습니다 — 읽을 시트의 숨기기를 취소하고 다시 저장하세요.']);
  const h = await xplan((ws) => { ws.addRow(bmRow('pl-1')); ws.addRow(bmRow('pl-2')).hidden = true; }); assert.deepEqual([h.rows.length, h.sheet], [2, { name: '계정', others: 0, hidden: 1 }], '숨긴 행도 읽고 몇 행인지 말한다');
});

test('P22 구분 전체 행의 대수 — 같은 파일의 전용 계정을 따로 말하고, 0대면 확인 없이 바로 저장한다고 말한다(V-03 · W-15②)', async () => {
  DC.addDatacenter({ id: 'dcd', name: '독일' }); DC.addDatacenter({ id: 'dce', name: '체코' }); DC.setVcenterDatacenter('vcX', 'dcd'); mk('de-1', '10.15.0.1', { vcenterId: 'vcX' }); mk('de-2', '10.15.0.2', { vcenterId: 'vcX' }); const all = (corp) => line('', 'K#1', { corp, scope: 'all', username: 'k' }); const de = (n, over) => line(n, 'D#1', { corp: '독일', ...over });
  try {
    const p = await plan(csv(all('독일'), de('de-1'), de('de-2', { features: '없는기능' }), de('no-corp'), de('no-corp')), { shared: true }); assert.equal(p.rows[0].n, 3); assert.equal(p.rows[0].reason, '이 한 줄이 대상 3대에 걸립니다(같은 파일의 전용 계정 1대 포함) — 맞으면 체크해서 넣기. 적용 뒤 한 대 먼저 확인합니다', '건너뛴 전용 행(모르는 기능 · 같은 자리 두 줄)은 세지 않는다'); await own('de-1'); const had = await plan(csv(all('독일'), de('de-1')), { shared: true, overwrite: true }); assert.deepEqual([had.rows[0].n, /전용 계정/.test(had.rows[0].reason), had.rows[1].verdict], [2, false, 'new'], '이미 전용 계정이 있는 대상은 처음부터 이 수에 없다');
    assert.match((await plan(csv(all('독일')), { shared: true })).rows[0].reason, /^이 한 줄이 대상 2대에 걸립니다 — /); const zero = (await plan(csv(all('체코')), { shared: true })).rows[0]; assert.deepEqual([zero.verdict, zero.n, zero.reason], ['confirm', 0, '지금 걸리는 대상은 없습니다 — 맞으면 체크해서 넣기. 확인할 대상이 없어 바로 저장합니다']);
  } finally { DC.setVcenterDatacenter('vcX', ''); }
});

test('P23 법인 칸 — 어떤 법인의 키이면서 다른 법인의 이름이면 묻고, 대소문자만 다르면 넣지 않는다. 포탈이 채운 양식은 언제나 고른 법인으로 돌아온다(PLAN2-1 · PLAN2-2 · PLAN2V-2)', async () => {
  const at0 = async (corp, name = 'kr-1') => { const r = (await plan(csv(line(name, 'A#1', { corp })))).rows[0]; return [r.corp, r.verdict, (r.asks || []).join() || r.code]; };
  assert.deepEqual(await at0('dcb'), ['dcb', 'confirm', 'corp-name'], '글자 그대로 키이지만 dcc 의 이름이기도 하다'); assert.match((await plan(csv(line('kr-1', 'A#1', { corp: 'dcb' })))).rows[0].reason, /다른 법인의 이름이기도 합니다\(이 행은 키로 읽어 ‘한국’ 로 봅니다\)/);
  assert.deepEqual(await at0('DCB'), ['', 'skip', 'many-corps'], '대소문자만 다른 키와 이름은 같은 무게다 — 어느 법인인지 모른다'); assert.deepEqual(await at0('한국'), ['dcb', 'new', '']); assert.deepEqual(await at0(' DCA ', 'pl-1'), ['dca', 'new', ''], '겹치지 않으면 대소문자가 달라도 키다');
  const add = (id, name, vc) => { DC.addDatacenter({ id, name }); DC.setVcenterDatacenter(vc, id); }; const col = (n) => HEAD.split(',').indexOf(n);
  // 같은 이름의 서버가 두 법인에 있다 — 양식의 법인 칸이 다른 법인으로 읽히면 비밀번호가 엉뚱한 서버에 들어간다
  add('kr', '한국 본사', 'vcX'); add('dc-korea', 'KR', 'vcY'); add('dup1', '같은 이름', 'vcA'); DC.addDatacenter({ id: 'dup2', name: '같은 이름' }); DC.addDatacenter({ id: 'sharp', name: '#3 공장' }); mk('web-1', '10.20.0.1', { vcenterId: 'vcX' }); mk('web-1', '10.20.0.2', { vcenterId: 'vcY' }); invalidate();
  try {
    const round = async (corp) => { const t = await TPL.blankTargets({ corp, kind: 'bm-linux' }); assert.equal(t.ok, true, t.reason); const p = await plan(csv(...t.rows.map((r) => r.map((v, c) => ({ [col('auth')]: 'password', [col('username')]: 'mon', [col('password')]: 'T#1' }[c] ?? v)).join(',')))); return [t.rows[0][col('corp')], [...new Set(p.rows.map((r) => r.corp))], [...new Set(p.rows.map((r) => r.verdict))], p.rows.filter((r) => r.name === 'web-1').map((r) => r.addr)]; };
    assert.deepEqual(await round('dc-korea'), ['dc-korea', ['dc-korea'], ['new'], ['10.20.0.2:22']], '이름 KR 은 키 kr 과 겹쳐 키를 적는다'); assert.deepEqual(await round('kr'), ['한국 본사', ['kr'], ['new'], ['10.20.0.1:22']]); assert.deepEqual((await round('dup1')).slice(0, 3), ['dup1', ['dup1'], ['new']], '이름이 같은 법인이 둘이면 키를 적는다');
    DC.setVcenterDatacenter('vcA', 'sharp'); invalidate(); assert.deepEqual((await round('sharp')).slice(0, 3), ['sharp', ['sharp'], ['new']], '# 로 시작하는 이름은 설명 줄로 읽힌다'); assert.equal((await plan(csv(line('pl-1', 'A#1', { corp: '같은 이름' })))).rows[0].code, 'many-corps');
  } finally { for (const [v, d] of [['vcA', 'dca'], ['vcY', ''], ['vcX', '']]) DC.setVcenterDatacenter(v, d); for (const s of BM.listBmServersRaw().filter((x) => x.name === 'web-1')) BM.removeBmServer(s.id); invalidate(); }
});

test('P24 머리글보다 칸이 적은 줄이 있는 CSV 는 파일에 한 번 묻는다 — 답하기 전에는 어느 행도 들어가지 않고, 계정 칸 · 등록부에 없는 글자를 되돌리지 않는다(RD-2 · RDV-3 · PLAN2V-1)', async () => {
  const head = 'corp,kind,target,username,password,note'; const file = (...xs) => Buffer.from([head, ...xs].join('\n')); const bad = (i) => `폴란드,bm-linux,pl-${i},Secret#${i},DB 서버`; const good = '폴란드,bm-linux,pl-3,mon,Ok#3,DB 서버';
  // 한 줄뿐이거나 밀린 줄이 더 많아도(‘가장 흔한 칸 수’ 가 틀린 쪽이어도) 묻는다
  for (const [name, xs, short] of [['한 줄', [bad(1)], [2]], ['둘 밀림 · 하나 맞음', [bad(1), bad(2), good], [2, 3]], ['모두 밀림', [1, 2, 3, 22, 2222].map(bad), [2, 3, 4, 5, 6]]]) {
    const buf = file(...xs); const p = await plan(buf); assert.deepEqual(p.shape, { width: 6, short: short.length, lines: short }, name); assert.deepEqual([...new Set(p.rows.map((r) => `${r.verdict}:${r.code}:${r.asks}`))], ['confirm:shape:shape'], name); assert.deepEqual([p.counts.new, p.counts.confirm, p.counts.first, p.counts.memo], [0, xs.length, 0, xs.includes(good) ? 1 : 0], name);
    assert.doesNotMatch(pub(p), /Secret#|Ok#3|mon/, `${name} — 계정 칸을 되돌리지 않는다`); assert.match(p.rows[0].reason, /^머리글보다 칸이 적은 줄이 있는 파일입니다 — /);
    const acked = await plan(buf, {}, p.rows.map((r) => r.line)); assert.deepEqual([acked.counts.new, acked.planSig], [0, p.planSig], `${name} — 행의 체크로는 풀리지 않는다`); const r = await APPLY.applyImport({ buf, fileName: 'a.csv', options: {}, ack: p.rows.map((x) => x.line), planSig: p.planSig, by: 'o', dryRun: true }); assert.deepEqual([r.ok, r.code], [false, 'shape'], name); assert.match(r.reason, /먼저 답해 주세요.* 저장하지 않았습니다\.$/);
    const ok = await plan(buf, { shapeOk: true }); assert.deepEqual([ok.counts.new, ok.shape, ok.options.shapeOk, ok.planSig], [xs.length, p.shape, true, p.planSig], `${name} — 답하면 원래 판정으로. 물음은 남고, 앞의 지문 그대로 적용할 수 있다`);
    assert.equal((await plan(buf, { shapeOk: 'yes' })).counts.new, 0, '참이 아니면 답이 아니다'); assert.equal((await APPLY.applyImport({ buf, fileName: 'a.csv', options: { shapeOk: true }, planSig: p.planSig, by: 'o', dryRun: true })).n, xs.length);
  }
  // 묻는 동안에는 건너뛴 행 · 모르는 글자도 가린다. 그대로 · 건너뜀 판정은 바뀌지 않고, 답해도 저마다의 물음은 남는다
  await own('pl-22'); const mix = file('폴란드,bm-linux,pl-1,mon,Sec#1', '모르는법인,bm-linux,pl-2,mon,Sec#2', '폴란드,bm-linux,모르는서버,mon,Sec#3', '폴란드,bm-linux,pl-22,mon,Sec#4', '폴란드,bm-linux,pl-3,mon,"Sec#5 "', '폴란드,모르는구분,pl-2,mon,Sec#6'); const m = await plan(mix); assert.deepEqual(say(m), ['2:confirm:shape', '3:skip:bad-corp', '4:skip:target-missing', '5:same:exists', '6:confirm:shape', '7:skip:kind-missing']); assert.doesNotMatch(pub(m), /모르는|Sec#|mon/);
  const after = await plan(mix, { shapeOk: true }); assert.deepEqual([after.rows.map((r) => r.verdict), after.rows[4].asks, after.planSig], [['new', 'skip', 'skip', 'same', 'confirm', 'skip'], ['spaces'], m.planSig]); assert.match(pub(after), /모르는법인/);
  // 물음이 없는 파일
  const plain = await plan(file(good)); assert.deepEqual([plain.shape, plain.rows[0].verdict, plain.counts.memo], [null, 'new', 1]); assert.deepEqual((({ memo, skip }) => [memo, skip])((await plan(file(good, '폴란드,bm-linux,없는서버,mon,A#1,메모', '폴란드,bm-linux,pl-22,mon,A#1,메모'))).counts), [1, 1], '건너뛰거나 그대로 두는 행의 메모는 세지 않는다'); const x = await xplan((ws) => { ws.addRow(bmRow('pl-1')); ws.addRow(bmRow('pl-2').slice(0, 9)); }); assert.deepEqual([x.shape, x.rows[1].verdict], [null, 'new'], '엑셀은 빈 끝 칸을 적지 않는 것이 보통이다');
  assert.notEqual((await plan(file(good, '폴란드,bm-linux,pl-1,mon,A#1,'))).planSig.split('.')[1], (await plan(file(good, '폴란드,bm-linux,pl-1,mon,A#1'))).planSig.split('.')[1], '물음이 있었는지는 판정 지문에 들어간다');
});

test('P25 없는 날짜(2027-06-31)는 다음 달로 넘기지 않고 건너뛴다(PLAN2V-4)', async () => {
  const p = await plan(csv(...['2031-06-31', '2031-02-29', '2032-02-29', '2031-13-01', '2031-06-30'].map((expires, i) => line(['pl-1', 'pl-2', 'pl-3', 'pl-22', 'pl-2222'][i], 'A#1', { expires })))); assert.deepEqual(p.rows.map((r) => r.verdict), ['skip', 'skip', 'new', 'skip', 'new'], JSON.stringify(say(p))); assert.equal(p.rows[0].item, undefined);
});

test('P26 큰 엑셀은 작업자 스레드에서 읽는다 — 읽은 결과와 거절하는 말이 바로 읽은 것과 같고, 그동안 이벤트 루프가 돈다(PLAN2-4)', async () => {
  const pad = (ws, wb, rows) => { const x = wb.addWorksheet('목록'); for (let i = 0; i < rows; i += 1) x.addRow(Array.from({ length: 25 }, (_, c) => `값-${i}-${c}`)); }; const row = bmRow('pl-1', 'Pw#1', { expires: '2031-02-03' }); const small = await xplan((ws) => { ws.addRow(row); ws.addRow(bmRow('pl-2', 12345)); });
  const buf = await book((ws, wb) => { ws.addRow(HEAD.split(',')); ws.addRow(row); ws.addRow(bmRow('pl-2', 12345)); pad(ws, wb, 4000); }); let max = 0; let last = performance.now(); const t = setInterval(() => { const n = performance.now(); max = Math.max(max, n - last); last = n; }, 5); const big = await plan(buf, {}, [], 'a.xlsx'); clearInterval(t);
  assert.deepEqual([big.ok, say(big), big.rows[0].item.input.password, big.rows[0].item.expires, big.rows[1].value.state], [true, say(small), 'Pw#1', small.rows[0].item.expires, 'number'], big.reason); assert.equal(big.sheet.others, 1); assert.ok(max < 150, `메인이 ${Math.round(max)}ms 멈췄다`);
  const over = await xplan((ws) => { for (let i = 0; i < 5100; i += 1) ws.addRow(bmRow(`n${i}`)); }); assert.deepEqual([over.ok, over.code, over.reason], [false, 'too-many-rows', '데이터 행이 5,000행을 넘습니다 — 파일을 나눠 올리세요.'], '작업자가 낸 오류의 code 를 잃지 않는다');
  const src = fs.readFileSync(new URL('../src/bmusage/onboard/importParse.js', import.meta.url), 'utf8'); assert.match(src, /timeoutMs: READ_MS/); assert.match(src, /INLINE_MAX\) return xlsxTable/, '작은 파일은 작업자를 띄우지 않는다');
});

test('P27 한 대에서 확인된 뒤에 저장할 행 — 도메인 계정은 한 줄이어도, 네트워크 장비는 같은 계정 · 같은 비밀번호가 둘 이상일 때. 판정 지문에도 들어간다(APPLY2-1 · 3)', async () => {
  SAN.saveDevice({ name: 'sw-1', host: '10.93.0.1', type: 'brocade', collectMethod: 'ssh', username: 'x', password: 'y', enabled: false, datacenterId: 'dca' }); SAN.saveDevice({ name: 'sw-2', host: '10.93.0.2', type: 'brocade', collectMethod: 'ssh', username: 'x', password: 'y', enabled: false, datacenterId: 'dca' }); const net = (n, pw, over) => line(n, pw, { kind: 'network', username: 'svc_net', ...over }); const first = async (...xs) => { const p = await plan(csv(...xs), { overwrite: true }); return [p.rows.map((r) => !!r.first), p.planSig, p]; };
  try {
    const [two, sig2, p2] = await first(net('sw-1', 'N#1'), net('sw-2', 'N#1')); assert.deepEqual(two, [true, true], JSON.stringify(say(p2))); assert.match(p2.rows[0].reason, /같은 계정을 쓰는 장비 2대 — 접속 시험이 한 대에서 확인한 뒤에 쓰입니다/); assert.deepEqual([PLAN.publicRow(p2.rows[0]).first, p2.counts.first, p2.counts.direct, p2.holdsNeeded], ['check', 2, 0, 1]);
    assert.deepEqual((await first(net('sw-1', 'N#1'), net('sw-2', 'N#2')))[0], [false, false], '비밀번호가 다르면 다른 계정이다'); assert.deepEqual((await first(net('sw-1', 'N#1')))[0], [false]); assert.notEqual((await first(net('sw-1', 'N#1'), net('없는장비', 'N#1')))[1], sig2);
    mk('w-1', '10.21.0.1', { os: 'windows', username: 'Administrator' }); const win = (over) => line('w-1', 'D#1', { kind: 'bm-windows', ...over }); assert.deepEqual((await first(win({ auth: 'domain', username: 'svc', domain: 'CORP' })))[0], [true]); assert.deepEqual((await first(win({ username: 'Administrator' })))[0], [false], '로컬 계정은 바로 저장한다'); assert.deepEqual((await first(line('pl-1'), line('pl-2')))[0], [false, false], '서버의 로컬 계정은 이름이 같아도 서버마다 다른 계정이다');
  } finally { for (const d of SAN.listDevices()) SAN.deleteDevice(d.id); }
});

test('P28 같은 이름의 VM 둘 다 주소를 모르면, 할 수 없는 일(주소 적기)을 시키지 않고 화면에서 넣으라고 한다(PLAN2-5)', async () => {
  setVms([...VMS, { ...vm('vcA', 'pl-off', ''), id: 'vcA:vm-off1' }, { ...vm('vcA', 'pl-off', ''), id: 'vcA:vm-off2' }]); try { const r = (await plan(csv(line('pl-off', 'A#1', { kind: 'vm-linux', group: 'vCenter A' })))).rows[0]; assert.equal(r.code, 'many-targets'); assert.match(r.reason, /주소를 모르는 것이 있어 파일로는 가려낼 수 없습니다 — 키볼트 계정 화면에서/); } finally { setVms(VMS); }
});

const dirVm = (name, ip, on = true) => ({ ...vm('vcA', name, ip), powerState: on ? 'POWERED_ON' : 'POWERED_OFF' });   // AD 에 넣은 Linux — VM 의 도메인 계정은 user@realm 꼴만 받는다
test('P29 판정 지문의 first — 이 포탈이 붙을 대상이 하나라도 있는가가 바뀌면 지문이 달라지고, 그 밖의 켜짐 · 꺼짐은 지문을 바꾸지 않는다(변이 P20 · RD-3)', async () => {
  const vms = (...on) => setVms([...VMS, ...on.map((x, i) => dirVm(`wv-${i + 1}`, `10.9.5.${i + 1}`, x))]); const buf = csv(...['wv-1', 'wv-2'].map((n) => line(n, 'Dom#1', { kind: 'vm-linux', username: 'svc@corp.example' }))); const see = async (...on) => { vms(...on); return plan(buf); };
  try {
    const both = await see(true, true); assert.deepEqual([say(both), both.rows.map((r) => r.first), both.counts.first, both.counts.direct, both.holdsNeeded], [['2:new:', '3:new:'], ['check', 'check'], 2, 0, 1]); assert.match(both.rows[0].reason, /도메인 계정 — 접속 시험이 한 대에서 확인한 뒤에 쓰입니다/);
    const one = await see(false, true); assert.deepEqual([one.rows.map((r) => r.first), PLAN.sigDiff(both.planSig, one.planSig)], [['check', 'check'], ''], 'VM 하나가 꺼졌다고 적용을 거절하지 않는다 — 다른 한 대가 확인한다');
    const none = await see(false, false); assert.deepEqual([none.rows.map((r) => r.first), none.counts.first, none.counts.direct, none.holdsNeeded], [['direct', 'direct'], 0, 2, 0], '바로 저장하는 묶음은 기다릴 자리를 쓰지 않는다'); assert.match(none.rows[0].reason, /도메인 계정 — 이 포탈이 붙을 수 있는 대상이 없어 확인하지 않고 바로 저장합니다 — 꺼져 있거나 꺼 둔 대상이라, 틀린 값이면 다시 켰을 때의 수집이 2대에 보냅니다/); assert.doesNotMatch(none.rows[0].reason, /접속 시험이 한 대에서/);
    // 지문에 들어가는 다른 것은 모두 같다 — first 가 빠지면 ‘확인한 뒤 저장’ 을 보고 누른 것이 확인 없이 저장된다
    const rest = (p) => p.rows.map((r) => [r.line, r.verdict, r.code, r.asks, r.n, r.item.place, r.item.x.expectAddr, r.item.x.expectKey, r.sig, r.item.input.features || null]); assert.deepEqual(rest(none), rest(both)); assert.equal(PLAN.sigDiff(both.planSig, none.planSig), 'plan');
    vms(false, false); const r = await APPLY.applyImport({ buf, fileName: 'a.csv', options: {}, planSig: both.planSig, by: 'o' }); assert.deepEqual([r.ok, r.code], [false, 'moved']);
  } finally { setVms(VMS); }
});

test('P30 엣지가 수집하는 장비뿐이면 ‘확인 없이 바로 저장’ 이라고 적용하기 전에 말하고, 그 수가 적용 결과와 맞는다(RD-3 · WEB3-1)', async () => {
  const cvp = (n, agent) => CVP.saveServer({ name: `e-${n}`, host: `10.94.0.${n}`, authMode: 'password', username: 'netadm', password: 'Good#old', agent, verifyTls: true, enabled: true, datacenterId: 'dca' }); for (const n of [1, 2, 3]) cvp(n, 'edge-1'); cvp(4, ''); const net = (n, pw = 'New#1', over = {}) => line(`e-${n}`, pw, { kind: 'network', username: 'netadm', ...over }); const o = { overwrite: true };
  try {
    const edge = await plan(csv(net(1), net(2), net(3)), o); assert.deepEqual([edge.rows.map((r) => PLAN.publicRow(r).first), edge.counts.first, edge.counts.direct], [['direct', 'direct', 'direct'], 0, 3]); assert.match(edge.rows[0].reason, /같은 계정을 쓰는 장비 3대 — 이 포탈이 붙을 수 있는 대상이 없어 확인하지 않고 바로 저장합니다 — 틀린 값이면 엣지의 다음 수집이 3대에 보냅니다$/);
    const mixed = await plan(csv(net(1), net(2), net(4)), o); assert.deepEqual([mixed.rows.map((r) => r.first), mixed.counts.first], [['check', 'check', 'check'], 3], '직접 붙는 장비가 하나라도 있으면 그 한 대가 확인한다');
    const two = await plan(csv(net(1), net(2), net(3, 'New#2'), net(4, 'New#2')), o); assert.deepEqual([two.rows.map((r) => r.first), two.counts.first, two.counts.direct, two.holdsNeeded], [['direct', 'direct', 'check', 'check'], 2, 2, 1], '비밀번호가 다르면 다른 묶음이다');
    // 체크하지 않은 ‘확인 필요’ 행도 묶음에 센다 — 미리보기와 적용의 판정이 같게
    const ack = await plan(csv(net(1), net(4, '"New#1 "'), net(2, '"New#1 "')), o); assert.deepEqual([ack.rows.map((r) => [r.verdict, r.first || '']), ack.counts.first, ack.holdsNeeded], [[['new', ''], ['confirm', 'check'], ['confirm', 'check']], 0, 0]);
    const off = await plan(csv(net(1, 'New#1', { username: 'net@corp.example' }), line('wx-1', 'New#1', { kind: 'vm-linux', username: 'net@corp.example' })), o); assert.equal(off.rows[1].code, 'target-missing'); assert.match(off.rows[0].reason, /도메인 계정 — .*엣지의 다음 수집이 1대에 보냅니다$/);
    setVms([...VMS, dirVm('wx-1', '10.9.6.1', false)]); const both = await plan(csv(net(1, 'New#1', { username: 'net@corp.example' }), line('wx-1', 'New#1', { kind: 'vm-linux', username: 'net@corp.example' })), o); assert.deepEqual(both.rows.map((r) => r.first), ['direct', 'direct']); assert.match(both.rows[1].reason, /틀린 값이면 엣지의 다음 수집이 1대에, 다시 켰을 때의 수집이 1대에 보냅니다$/);
    const buf = csv(net(1), net(2), net(3)); const r = await APPLY.applyImport({ buf, fileName: 'a.csv', options: o, planSig: edge.planSig, by: 'o' }); assert.deepEqual([r.ok, r.saved, r.held, r.direct], [true, 0, edge.counts.first, edge.counts.direct], r.reason);
  } finally { setVms(VMS); for (const s of CVP.listServers()) if (s.name.startsWith('e-')) CVP.deleteServer(s.id); }
});

test('P31 한 대 먼저의 갈래 — 지금만 못 붙는 대상(later)은 기다리면 붙으므로 확인으로 세고, 이름이 같아도 도메인이 다르면 따로 묶는다(약속 ① · ②)', () => {
  const row = (reach, over = {}, x = {}) => ({ reason: '', item: { scope: 'target', family: 'idrac', x: { reach, edge: '', ...x }, input: { auth: 'password', username: 'svc@corp.example', password: 'D#1', ...over } } }); const go = (...rows) => { PLAN.markFirst(rows); return rows.map((r) => r.first || ''); };
  assert.deepEqual(go(row('later'), row('never')), ['check', 'check']); assert.deepEqual(go(row('now'), row('never')), ['check', 'check']); assert.deepEqual(go(row('never'), row('never')), ['direct', 'direct']); assert.deepEqual(go(row('never'), row('now', { password: 'D#2' })), ['direct', 'check']);
  assert.deepEqual(go(row('never', { username: 'root' })), [''], '서버의 자기 계정은 묶지 않는다'); assert.deepEqual(go(row('now', { auth: 'token' })), ['']); const same = (a, b) => { const [x, y] = [a, b].map((username) => row('now', { username })); PLAN.markFirst([x, y]); return x.pack === y.pack; }; assert.deepEqual([same('svc@corp.example', 'CORP\\svc'), same('svc@us.example', 'svc@pl.example')], [true, false], '도메인 첫 마디가 같아야 한 묶음이다');
});

test('P31b 대상 하나로 모으기 — 닿음 · 못 붙는 까닭 · OS 를 그대로 넘기고, 닿음을 말하지 않는 줄은 canTest 로 갈음한다. 어느 계정을 쓰는지 못 읽었으면 전용이 있는 것으로 본다', () => {
  const take = (...rs) => { const m = new Map(); for (const r of rs) PLAN.takeRow(m, { ref: 'bm|s1', name: 'a', addr: '10.0.0.1:22', expectAddr: 'e', corp: 'dca', base: 'bm-linux', kind: 'bm-linux', state: 'ok', level: 'kind', ...r }); return m.get('bm|s1'); }; const pick = (x) => [x.reach, x.testWhy, x.os];
  assert.deepEqual(pick(take({ reach: 'later', canTest: false, testWhy: 'vCenter 불통', os: 'linux' })), ['later', 'vCenter 불통', 'linux']); assert.deepEqual([pick(take({})), pick(take({ canTest: false }))], [['now', '', ''], ['never', '', '']]);
  assert.equal(take({ expectAddr: '' }), undefined); assert.deepEqual([take({ state: 'unknown', level: '' }), take({ state: 'none', level: '' }), take({ state: 'none', level: '' }, { level: 'target' })].map((x) => x.own), [true, false, true], '어느 계정을 쓰는지 못 읽었으면 전용 계정이 있는 것으로 본다 — 말없이 덮지 않는다');
});
test('P32 구분 전체 · 묶음 행도 ‘한 대 먼저’ 와 ‘바로 저장’ 을 가려 말한다 — 적용 뒤의 대기 수와 맞고, 저장된 비밀번호와 같은지는 드러내지 않는다(WEB3-1)', async () => {
  DC.addDatacenter({ id: 'dcs', name: '스페인' }); DC.setVcenterDatacenter('vcY', 'dcs'); G.saveGpuGuestSettings({ enabled: true, vcenters: { vcA: { enabled: true }, vcB: { enabled: true }, vcY: { enabled: true } } }); const xv = (n, on) => ({ ...vm('vcY', `xs-${n}`, `10.9.7.${n}`), powerState: on ? 'POWERED_ON' : 'POWERED_OFF' }); const s = (over) => line('', 'Shared#1', { corp: '스페인', username: 'svc', ...over }); const grp = s({ kind: 'vm-linux', scope: 'group', group: 'vCenter Y' }); const all = s({ scope: 'all' }); const o = { shared: true, overwrite: true };
  const see = async (buf, ack) => { const p = await plan(buf, o, ack); return [p.rows.map((r) => PLAN.publicRow(r).first || ''), p.counts.first, p.counts.direct, p.holdsNeeded, p]; };
  try {
    setVms([...VMS, xv(1, true), xv(2, false)]); const on = await see(csv(grp)); assert.deepEqual(on.slice(0, 4), [['check'], 0, 0, 0], '체크하지 않은 행은 수에 넣지 않는다'); assert.match(on[4].rows[0].reason, /^이 한 줄이 대상 2대에 걸립니다 — 맞으면 체크해서 넣기\. 적용 뒤 한 대 먼저 확인합니다/); assert.deepEqual((await see(csv(grp), [2])).slice(0, 4), [['check'], 1, 0, 1]);
    setVms([...VMS, xv(1, false), xv(2, false)]); const off = await see(csv(grp), [2]); assert.deepEqual(off.slice(0, 4), [['direct'], 0, 1, 1]); assert.match(off[4].rows[0].reason, /^이 한 줄이 대상 2대에 걸립니다 — 맞으면 체크해서 넣기\. 지금 붙어 볼 수 있는 대상이 없어 확인하지 않고 바로 저장합니다/); assert.equal(PLAN.sigDiff(on[4].planSig, off[4].planSig), 'plan', '묶음 행도 어느 쪽인지가 지문에 든다');
    const go = async (buf, p) => { const r = await APPLY.applyImport({ buf, fileName: 'a.csv', options: o, ack: [2, 3], planSig: p.planSig, by: 'o' }); assert.equal(r.ok, true, r.reason); assert.deepEqual([r.held, r.direct], [p.counts.first, p.counts.direct]); for (const h of A.listHolds()) A.dropHolds([h.id], { by: 'o' }); invalidate(); return r; }; await go(csv(grp), off[4]);
    // 걸리는 대상이 없는 구분 전체 — 바로 저장 / 승인을 기다리는 서버가 있으면 그 한 대가 확인한다
    const none = await see(csv(all), [2]); assert.deepEqual(none.slice(0, 4), [['direct'], 0, 1, 1]); mk('es-1', '10.22.0.1', { vcenterId: 'vcY' }); invalidate(); const wait = await see(csv(all), [2]); assert.deepEqual([wait[0], wait[4].rows[0].n], [['check'], 1], '승인 대기 서버에 먼저 붙어 본다'); assert.match(wait[4].rows[0].reason, /적용 뒤 한 대 먼저 확인합니다/); assert.equal((await go(csv(all), wait[4])).held, 1); const team = await see(csv(s({ scope: 'group', group: 'vCenter Y' })), [2]); assert.deepEqual([team[0], team[4].rows[0].verdict, team[4].rows[0].n], [['check'], 'new', 1], '베어메탈 묶음도 — 바로 쓸 서버가 없고 승인 대기만 있다'); assert.equal((await go(csv(s({ scope: 'group', group: 'vCenter Y' })), team[4])).held, 1);
    // 같은 비밀번호를 다시 올려도 답이 같다
    setVms([...VMS, xv(1, true)]); const same = await see(csv(grp), [2]); const other = await see(csv(grp.replace('Shared#1', 'Shared#9')), [2]); assert.equal(same[4].rows[0].replaces, true); assert.deepEqual([same.slice(0, 4), same[4].rows[0].reason], [other.slice(0, 4), other[4].rows[0].reason]);
  } finally { DC.setVcenterDatacenter('vcY', ''); setVms(VMS); invalidate(); }
});

test('P32b 묶음 저장의 답 — ‘지금만 못 붙는다’ · ‘다른 대기가 기다리는 대상뿐이다’ 도 확인한 뒤에 저장하는 것이다. 그 밖의 거절은 그대로 건너뛴다', () => {
  const vm1 = { family: 'vm', scope: 'group' }; const no = (code) => ({ ok: false, code, reason: 'x', effect: { uses: 2 } }); for (const code of ['need-verify', 'not-now', 'only-others']) { const r = PLAN.settle(no(code), vm1); assert.deepEqual([r.ok, r.direct, r.n], [true, false, 2], code); }
  assert.equal(PLAN.settle(no('bad-group'), vm1).ok, false); assert.deepEqual([PLAN.settle({ ok: true, effect: { uses: 0 } }, vm1).direct, PLAN.settle({ ok: true, effect: { uses: null } }, vm1).n], [true, null]);
});
test('P32c vCenter 가 잠깐 끊긴 동안에는 ‘확인 없이 바로 저장’ 이라고 하지 않는다 — 묶음 행도 도메인 계정 행도(약속 ①)', async () => {
  const grp = csv(line('', 'Shared#1', { kind: 'vm-linux', scope: 'group', group: 'vCenter A', username: 'svc' })); const dom = csv(line('pl-one', 'Dom#1', { kind: 'vm-linux', username: 'svc@corp.example' })); const see = async (buf) => { const p = await plan(buf, { shared: true, overwrite: true }, [2]); return [p.rows[0].verdict, PLAN.publicRow(p.rows[0]).first]; };
  try {
    assert.deepEqual([await see(grp), await see(dom)], [['new', 'check'], ['new', 'check']]); setVms(VMS, { vcA: 'unreachable' }); invalidate(); assert.equal((await PLAN.targetIndex()).list.find((y) => y.name === 'pl-one')?.reach, 'later');
    assert.deepEqual([await see(grp), await see(dom)], [['new', 'check'], ['new', 'check']]);
  } finally { setVms(VMS); invalidate(); }
});
test('P33 필요한 대기 수 — 묶음 하나가 대기 하나이고 구분 전체 · 묶음 행은 저마다 하나다. 바로 저장하는 것(자기 계정 · 붙을 대상이 없는 묶음)은 세지 않는다(RDV-2 · 약속 ⑤)', async () => {
  for (const n of [1, 2]) mk(`hw-${n}`, `10.23.0.${n}`, { os: 'windows', username: 'Administrator' }); const win = (n, pw, over) => line(`hw-${n}`, pw, { kind: 'bm-windows', auth: 'domain', username: 'svc', domain: 'CORP', ...over }); const p = await plan(csv(win(1, 'D#1'), win(2, 'D#1'), line('pl-1'), line('pl-2'), line('', 'S#1', { corp: '한국', scope: 'all' })), { shared: true, overwrite: true }, [6]); assert.deepEqual([p.rows.map((r) => r.verdict), p.holdsNeeded], [['new', 'new', 'new', 'new', 'new'], 2], JSON.stringify(say(p)));
  assert.equal((await plan(csv(win(1, 'D#1'), win(2, 'D#2')))).holdsNeeded, 2, '비밀번호가 다르면 대기도 둘이다'); assert.equal((await plan(csv(line('pl-1')))).holdsNeeded, 0); assert.equal((await plan(Buffer.from('corp,kind,target,username,domain,password,note\n폴란드,bm-windows,hw-1,svc,CORP,D#1'))).holdsNeeded, 1, '칸 수를 묻는 동안에도 필요한 자리를 말한다');
});

test('P34 작은따옴표로 시작하는 이름 — 양식이 적은 글을 가져오기가 읽은 뒤에도 같은 법인 · 같은 서버 · 같은 vCenter 다. CSV 와 Excel 모두(RD-5)', async () => {
  DC.addDatacenter({ id: 'f1', name: "'=Alpha" }); DC.addDatacenter({ id: 'f2', name: '=Alpha' }); DC.setVcenterDatacenter('vcX', 'f1'); DC.setVcenterDatacenter('vcY', 'f2'); mk('app-01', '10.24.0.1', { vcenterId: 'vcX' }); mk('app-01', '10.24.0.2', { vcenterId: 'vcY' }); mk("'-db", '10.25.0.1', { vcenterId: 'vcX' }); mk('-db', '10.25.0.2', { vcenterId: 'vcX' }); invalidate(); const cols = HEAD.split(',');
  const round = async (corp, kind, pick) => { const t = await TPL.blankTargets({ corp, kind }); assert.equal(t.ok, true, t.reason); const rows = t.rows.filter(pick).map((r) => r.map((v, i) => ({ auth: 'password', username: 'mon', password: 'T#1' }[cols[i]] ?? v))); assert.ok(rows.length); const out = []; for (const [buf, name] of [[Buffer.from(TPL.templateCsv(rows)), 'a.csv'], [await TPL.templateXlsx(rows), 'a.xlsx']]) out.push((await plan(buf, {}, [], name)).rows.map((r) => `${r.corp}/${r.addr || ''}/${r.verdict}`)); assert.deepEqual(out[0], out[1]); return out[0]; };
  try {
    assert.deepEqual(await round('f1', 'bm-linux', (r) => r[3] === 'app-01'), ['f1/10.24.0.1:22/new']); assert.deepEqual(await round('f2', 'bm-linux', (r) => r[3] === 'app-01'), ['f2/10.24.0.2:22/new']); assert.deepEqual(await round('f1', 'bm-linux', (r) => /db$|^10\.25/.test(r[3])), ['f1/10.25.0.1:22/new', 'f1/10.25.0.2:22/new']);
    // vCenter 이름 — 이름이 같은 VM 이 두 곳에 있을 때 묶음 칸이 다른 vCenter 로 읽히지 않게
    fs.writeFileSync(at('vcenters.json'), fs.readFileSync(at('vcenters.json'), 'utf8').replace('"vCenter A"', '"\'-VC"').replace('"vCenter B"', '"-VC"')); store.snapshot = { ...store.get(), vcenters: store.get().vcenters.map((v) => ({ ...v, name: { vcA: "'-VC", vcB: '-VC' }[v.id] || v.name })) }; invalidate();
    const got = await round('dca', 'vm-linux', (r) => r[3] === 'pl-web-07' || /^10\.9\.1\.[78]$/.test(r[3])); assert.deepEqual(got.sort(), ['dca/10.9.1.7/new', 'dca/10.9.1.8/new']);
  } finally { fs.writeFileSync(at('vcenters.json'), fs.readFileSync(at('vcenters.json'), 'utf8').replace('"\'-VC"', '"vCenter A"').replace('"-VC"', '"vCenter B"')); setVms(VMS); for (const s of BM.listBmServersRaw().filter((x) => /^(app-01|'?-db)$/.test(x.name))) BM.removeBmServer(s.id); DC.setVcenterDatacenter('vcX', ''); DC.setVcenterDatacenter('vcY', ''); invalidate(); }
});
