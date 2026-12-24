// 키볼트 가져오기 — 파일 읽기(keyvault/importFile.js · 시안 Import ①② · 단계 3). 값 칸은 글자 그대로, 엑셀이 바꾼 칸은 종류로 가려낸다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { parseVaultFile, COLUMN_KEYS, COLUMNS } from '../src/keyvault/importFile.js';
import { MAX_ROWS, MAX_CELL, parseOnboardFile } from '../src/bmusage/onboard/importParse.js';
import { assertXlsxSizeOk } from '../src/svcmon/formats.js';
import { createRequire } from 'node:module';

const JSZip = createRequire(createRequire(import.meta.url).resolve('exceljs'))('jszip');

const csv = (s, name = 'a.csv') => parseVaultFile(Buffer.from(s, 'utf8'), { fileName: name });
async function xlsx(fill) { const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('계정'); fill(ws, wb); return parseVaultFile(Buffer.from(await wb.xlsx.writeBuffer()), { fileName: 'a.xlsx' }); }

test('시안의 CSV 예시 다섯 줄 — 열 14개를 읽고 빈 칸은 빈 글자로, 기능의 콤마는 따옴표 안에서 한 칸이다', async () => {
  const r = await csv(`${COLUMN_KEYS.join(',')}\r\n폴란드,vm-windows,all,,,password,svc_guest,,Pw#1,,,,,Windows VM 기본 계정\r\n폴란드,bm-linux,target,pl-app-203,,ssh-key,monitor,,,pl-collect-2026,,,"bm-usage, bm-storage",\r\n한국,network,target,kr-cvp-01,,token,,,,,tok-1,2027-03-01,,CVP 서버\r\n`);
  assert.equal(r.ok, true, r.reason); assert.deepEqual([r.format, r.encoding, r.columns.length, r.unknownColumns, r.rows.map((x) => x.line)], ['csv', 'utf-8', 14, [], [2, 3, 4]]);
  assert.deepEqual([r.rows[0].v.password, r.rows[1].v.features, r.rows[1].v.password, r.rows[2].v.token, r.rows[2].v.expires], ['Pw#1', 'bm-usage, bm-storage', '', 'tok-1', '2027-03-01']);
});

test('값 칸은 글자 그대로 — 앞뒤 공백 · 수식 글자 · 작은따옴표를 자르거나 떼지 않는다. 다른 칸은 공백을 자르고 내보낼 때 붙인 따옴표를 뗀다', async () => {
  const vals = [' lead', 'trail ', '=1+1', "'=1+1", '+7', '@at', '-x', '"q"', 'a,b', 'l1\nl2', '\ttab', '00123'];
  const q = (v) => `"${v.replace(/"/g, '""')}"`; const r = await csv(`법인,구분,계정,비밀번호,토큰\n${vals.map((v) => ` 한국 ,bm-linux,'-ops,${q(v)},${q(v)}`).join('\n')}\n`);
  assert.equal(r.ok, true, r.reason); assert.deepEqual(r.rows.map((x) => x.v.password), vals); assert.deepEqual(r.rows.map((x) => x.v.token), vals); assert.deepEqual([r.rows[0].v.corp, r.rows[0].v.username], ['한국', '-ops']);
});

test('머리글 — 영문 · 한글 · 대소문자 · 별표를 같은 열로 본다. 두 번이면 거부, 모르는 열은 알리고, 필수 열이 없으면 구분자 안내를 붙인다', async () => {
  for (const [k, ko] of COLUMNS) { const r = await csv(`corp,kind,${k === 'corp' || k === 'kind' ? 'note' : ko}\nA,B,C\n`); assert.equal(r.ok, true, ko); if (k !== 'corp' && k !== 'kind') assert.equal(r.rows[0].v[k], 'C', ko); }
  assert.equal((await csv('Corp *,KIND,User Name\nA,B,C')).rows[0].v.username, 'C'); assert.equal((await csv('corp,kind,password,비밀번호\nA,B,1,2')).code, 'dup-header');
  const u = await csv('corp,kind,owner\nA,B,C'); assert.deepEqual(u.unknownColumns, ['owner']); assert.equal((await csv('corp,username\nA,B')).code, 'missing-header'); assert.match((await csv('corp kind password\nA B C')).reason, /열이 하나로 읽혔습니다/);
  assert.equal((await csv('# 설명\n\n corp , kind \n# 또 설명\nA,B\n')).rows[0].line, 5, '설명 줄과 빈 줄을 건너뛰어도 파일의 행 번호다');
});

test('따옴표로 감싸지 않은 쉼표 — 칸이 머리글보다 많은 행을 표시한다(잘린 비밀번호를 넣지 않는다). 넘친 칸이 비어 있어도 표시한다 — 쉼표로 끝나는 비밀번호와 가려낼 수 없다', async () => {
  const r = await csv('corp,kind,username,password\nA,B,u,p@ss,w0rd\nA,B,u,pass,,\n'); assert.deepEqual(r.rows.map((x) => x.flags.extra || false), [true, true]);
});

test('엑셀 칸의 종류 — 숫자 · 날짜 · 참/거짓 · 수식 · 오류를 글자와 가른다. 리치 텍스트와 링크는 글자다', async () => {
  const r = await xlsx((ws) => { ws.addRow(['corp', 'kind', 'username', 'password', 'expires']); const vs = ['00123', 123, new Date(Date.UTC(2026, 11, 16)), true, { formula: 'A1', result: 'x' }, { formula: 'NA()' }, { error: '#N/A' }, { richText: [{ text: 'ri' }, { text: 'ch ' }] }, { text: 'a@b.c', hyperlink: 'mailto:a@b.c' }, null];
    for (const v of vs) ws.addRow(['한국', 'idrac', 'root', v, new Date(Date.UTC(2027, 2, 1))]); });
  assert.equal(r.ok, true, r.reason); assert.deepEqual(r.rows.map((x) => x.k.password || ''), ['', 'number', 'date', 'bool', 'formula', 'formula-error', 'error', '', '', '']); assert.deepEqual([0, 7, 8, 9].map((i) => r.rows[i].v.password), ['00123', 'rich ', 'a@b.c', '']); assert.deepEqual([r.rows[0].v.expires, r.rows[0].line], ['2027-03-01', 2]);
});

test('병합 셀 · 상한 · 형식 — 병합이 걸친 행은 표시하고(법인 · 구분 한 열의 세로 병합만 받는다), 머리글이 병합이면 파일을 거부한다. 긴 칸 · 많은 행 · .xls · 모르는 인코딩도 거른다', async () => {
  const m = await xlsx((ws) => { ws.addRow(['corp', 'kind', 'username']); ws.addRow(['A', 'B', 'u']); ws.addRow(['A', 'B', 'u']); ws.addRow(['A', 'B', 'u']); ws.mergeCells('C2:C3'); ws.mergeCells('A2:A4'); }); assert.deepEqual(m.rows.map((x) => !!x.flags.merged), [true, true, false]);
  assert.equal((await xlsx((ws) => { ws.addRow(['corp', 'kind', 'x']); ws.addRow(['A', 'B', 'u']); ws.mergeCells('A1:B1'); })).code, 'merged-header');
  const long = await csv(`corp,kind,password\nA,B,${'x'.repeat(MAX_CELL + 1)}\nA,B,${'x'.repeat(MAX_CELL)}`); assert.deepEqual([long.rows[0].flags.tooLong, long.rows[0].v.password, long.rows[1].v.password.length], [['password'], undefined, MAX_CELL]);
  assert.equal((await csv(`corp,kind\n${'A,B\n'.repeat(MAX_ROWS)}`)).rows.length, MAX_ROWS); assert.equal((await csv(`corp,kind\n${'A,B\n'.repeat(MAX_ROWS + 1)}`)).code, 'too-many-rows');
  assert.equal((await csv('corp,kind\nA,B', 'a.xls')).code, 'xls'); assert.equal((await parseVaultFile(Buffer.alloc(0))).code, 'empty'); assert.equal((await csv('corp,kind\n')).code, 'no-rows'); assert.equal((await parseVaultFile(Buffer.alloc(4 * 1024 * 1024 + 1, 65))).code, 'too-large');
  const kr = await parseVaultFile(Buffer.from([0xb9, 0xfd, 0xc0, 0xce, 0x2c, 0x6b, 0x69, 0x6e, 0x64, 0x0a, 0x41, 0x2c, 0x42])); assert.deepEqual([kr.ok, kr.encoding, kr.rows?.[0].v.corp], [true, 'euc-kr', 'A']);
  assert.equal((await csv('corp\tkind\tpassword\nA\tB\tx,y')).rows[0].v.password, 'x,y', '탭 구분');
});

test('칸 수 — 머리글보다 짧은 줄이 있으면 shape 로 묻는다. Excel 이 16행 묶음마다 끝의 빈 열을 생략한 것으로 볼 수 있을 때만 묻지 않는다(RD-2 · RDV-3)', async () => {
  const head = 'corp,kind,target,username,password,note'; const full = (note = '') => `A,B,s,mon,Pw#1,${note}`; const cut = 'A,B,s,mon,Pw#1'; const n = (k, x) => Array.from({ length: k }, () => x); const shape = async (...xs) => (await csv([head, ...xs].join('\n'))).shape;
  assert.equal(await shape(full(), full('메모')), null); assert.deepEqual(await shape(cut), { width: 6, short: 1, lines: [2] }, '한 줄뿐이어도'); assert.deepEqual(await shape(...n(9, cut)), { width: 6, short: 9, lines: [2, 3, 4, 5, 6] }, '모든 줄이 똑같이 짧아도 — 번호는 앞의 다섯');
  // 1~16번째 줄은 머리글과 한 묶음이라 Excel 이라면 짧을 수 없다. 묻지 않는 것은 17번째 줄에서 시작한 묶음뿐이다
  assert.equal(await shape(...n(15, full()), ...n(8, cut)), null, '17~24번째 줄 — 파일 끝에서 끝난 묶음'); assert.equal(await shape(...n(15, full()), ...n(16, cut), ...n(3, full())), null, '17~32번째 줄 — 다음 묶음은 다시 머리글 너비'); assert.deepEqual((await shape(...n(14, full()), ...n(9, cut)))?.lines, [16, 17, 18, 19, 20], '묶음의 경계가 아니다');
  assert.equal((await shape(...n(15, full()), ...n(10, cut), ...n(6, full())))?.short, 10, '묶음 안에서 칸 수가 갈린다'); assert.equal((await shape(...n(15, full()), ...n(8, 'A,B,s,mon,')))?.short, 8, '생략했다면서 끝 칸이 비어 있다');
  assert.deepEqual((await shape(...n(7, full()), ...n(8, cut)))?.short, 8, '9~16번째 줄 — 머리글과 한 묶음이다'); assert.equal((await shape(...n(15, full()), ...n(3, 'A,B,s,Pw#1,DB'), full('DB 팀')))?.short, 3, '짧은 줄과 끝까지 채운 줄이 한 묶음에 있다'); assert.equal((await shape(...n(15, 'A,B,s,mon,,'), ...n(3, 'A,B,s,Pw#1,')))?.short, 3, '생략하지 않은 빈 칸이 남아 있다');
  // 그 밖의 우연 — Excel 이 만든 파일이어도 한 번 묻는 쪽으로 둔다(잘못 저장하는 것보다 낫다)
  assert.equal((await shape(...n(15, full()), 'A,B,s,Pw#1,DB'))?.short, 1, '한 줄뿐인 묶음은 칸을 빠뜨린 줄과 가려낼 수 없다'); assert.equal((await shape(full('DB 팀'), ...n(14, full()), ...n(3, 'A,B,s,Pw#1,DB')))?.short, 3, '생략한 열을 다른 줄이 쓰고 있다'); assert.equal((await shape(...n(15, full()), ...n(16, cut), ...n(3, 'A,B,s,mon')))?.short, 19, '묶음마다 길이가 다르다');
  // 줄 번호는 파일의 줄이다 — 설명 줄 · 빈 줄이 있어도. 머리글이 뒤에 있으면 그 묶음까지는 묻는다
  const raw = async (s) => (await csv(s)).shape; assert.equal(await raw(['# 설명', '', head, ...n(6, full()), '', ...n(6, full()), ...n(4, cut)].join('\n')), null, '3번째 줄이 머리글 — 17번째 줄부터 짧다'); assert.equal((await raw(['# 설명', head, ...n(15, full()), ...n(4, cut)].join('\n')))?.short, 4); assert.equal((await raw([...n(16, '# 설명'), head, ...n(5, cut)].join('\n')))?.short, 5, '머리글이 둘째 묶음에 있다');
  const over = await csv([head, 'A,B,s,mon,Pw,1,메모', full()].join('\n')); assert.deepEqual([over.shape, over.rows.map((r) => !!r.flags.extra)], [null, [true, false]], '넘친 줄은 그 행이 거절한다'); assert.equal((await xlsx((ws) => { ws.addRow(head.split(',')); ws.addRow(['A', 'B', 's']); })).shape, null, '엑셀은 빈 칸을 적지 않는다');
});

/** 통합 문서의 첫 탭에 차트 시트를 끼운다 — exceljs 는 차트 시트를 쓰지 못한다. */
async function chartFirst(buf, { at = 0, state = '' } = {}) {
  const z = await JSZip.loadAsync(buf); const edit = async (f, fn) => z.file(f, fn(await z.file(f).async('string'))); const NS = 'http://schemas.openxmlformats.org';
  z.file('xl/chartsheets/sheet1.xml', `<?xml version="1.0"?><chartsheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"/></sheetViews></chartsheet>`); await edit('[Content_Types].xml', (s) => s.replace('</Types>', '<Override PartName="/xl/chartsheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml"/></Types>'));
  await edit('xl/_rels/workbook.xml.rels', (s) => s.replace('</Relationships>', `<Relationship Id="rId99" Type="${NS}/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/></Relationships>`)); const tab = `<sheet name="차트" sheetId="99" ${state ? `state="${state}" ` : ''}r:id="rId99"/>`;
  await edit('xl/workbook.xml', (s) => { const xs = s.split('<sheet '); xs[at] += tab; return xs.join('<sheet '); }); return z.generateAsync({ type: 'nodebuffer' });
}
test('첫 탭이 차트 시트여도 그다음 표를 읽는다 — 키볼트와 서버 등록 가져오기 모두(RD-1)', async () => {
  const book = async (head, row) => { const wb = new ExcelJS.Workbook(); for (const [name, x] of [['계정', row], ['목록', row.map(() => '다른 시트')]]) { const ws = wb.addWorksheet(name); ws.addRow(head); ws.addRow(x); } return Buffer.from(await wb.xlsx.writeBuffer()); };
  const src = await book(['corp', 'kind', 'password'], ['A', 'B', 'Pw#1']); for (const o of [{ at: 0 }, { at: 1 }, { at: 0, state: 'hidden' }]) { const r = await parseVaultFile(await chartFirst(src, o), { fileName: 'a.xlsx' }); assert.deepEqual([r.ok, r.sheet, r.rows?.map((x) => x.v.password)], [true, { name: '계정', others: 1, hidden: 0 }, ['Pw#1']], `${JSON.stringify(o)} ${r.reason || ''}`); }
  const hid = new ExcelJS.Workbook(); for (const [name, pw, state] of [['옛값', 'Old#1', 'hidden'], ['계정', 'Pw#1', 'visible']]) { const ws = hid.addWorksheet(name, { state }); ws.addRow(['corp', 'kind', 'password']); ws.addRow(['A', 'B', pw]); } const h = await parseVaultFile(Buffer.from(await hid.xlsx.writeBuffer()), { fileName: 'a.xlsx' }); assert.deepEqual([h.ok, h.sheet?.name, h.rows?.map((x) => x.v.password)], [true, '계정', ['Pw#1']], '숨긴 첫 시트는 건너뛴다');
  const z = await JSZip.loadAsync(src); z.remove('xl/worksheets/sheet1.xml'); const gone = await parseVaultFile(await z.generateAsync({ type: 'nodebuffer' }), { fileName: 'a.xlsx' }); assert.deepEqual([gone.ok, gone.sheet?.name], [true, '목록'], '목록에만 있고 파일에 없는 시트는 고르지 않는다');
  const on = await parseOnboardFile(await chartFirst(await book(['corp', 'name', 'host'], ['폴란드', 'srv-1', '10.0.0.1'])), { fileName: 'a.xlsx' }); assert.deepEqual([on.ok, on.rows?.map((r) => r.cells.name)], [true, ['srv-1']], on.reason);
});

test('글자가 너무 많은 엑셀은 한국어로 거절하고, 긴 칸 하나는 그 행만 거른다 — 작은 파일이 수억 자로 풀려도 메모리를 다 쓰거나 영어 오류를 내지 않는다(RD-4)', async () => {
  const long = '가'.repeat(MAX_CELL); const book = async (cols, pad = 0) => { const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('계정'); ws.addRow(['corp', 'kind', ...Array.from({ length: cols }, (_, i) => `x${i}`)]); for (let i = 0; i < 2500; i += 1) ws.addRow(['A', 'B', ...Array.from({ length: cols }, () => long)]); const p = wb.addWorksheet('목록'); for (let i = 0; i < pad; i += 1) p.addRow(Array.from({ length: 20 }, (_, c) => `값-${i}-${c}`)); return Buffer.from(await wb.xlsx.writeBuffer()); };
  const WHY = '엑셀의 글자가 모두 20,000,000자를 넘습니다 — 필요한 열만 남기거나 파일을 나눠 올리세요.'; const INLINE = 1024 * 1024;
  for (const [what, inline, buf] of [['바로 읽는 크기', true, await book(8)], ['작업자가 읽는 크기', false, await book(8, 1500)]]) { assert.equal(assertXlsxSizeOk(buf).inflated <= INLINE, inline, what); for (const read of [parseVaultFile, parseOnboardFile]) { const r = await read(buf, { fileName: 'a.xlsx' }); assert.deepEqual([r.ok, r.code, r.reason], [false, 'too-much-text', WHY], `${what} ${read.name}`); } }
  // 상한 안의 큰 파일(1,792만 자) — 작업자가 읽은 결과를 받는 동안에도 메인이 멈추지 않는다
  const big = await book(7, 1500); let ok; let max = Infinity;
  for (let i = 0; i < 3 && max >= 100; i += 1) { let m = 0; let last = performance.now(); const t = setInterval(() => { const n = performance.now(); m = Math.max(m, n - last); last = n; }, 5); ok = await parseVaultFile(big, { fileName: 'a.xlsx' }); clearInterval(t); max = Math.min(max, m); }   // 바쁜 기계에서는 남이 CPU 를 쓰는 동안이 섞인다 — 세 번 가운데 가장 짧은 것
  assert.deepEqual([ok.ok, ok.rows?.length, ok.rows?.[2499].line, ok.unknownColumns?.length], [true, 2500, 2501, 7], ok.reason); assert.ok(max < 100, `메인이 ${Math.round(max)}ms 멈췄다`);
  // 글자 수는 자른 뒤의 것으로 센다 — 긴 칸이 든 행은 그 행만 거르면 된다
  const wide = new ExcelJS.Workbook(); const wsW = wide.addWorksheet('계정'); wsW.addRow(['corp', 'kind', 'note']); for (let i = 0; i < 700; i += 1) wsW.addRow(['A', 'B', i < 690 ? '가'.repeat(30_000) : 'ok']); const w = await parseVaultFile(Buffer.from(await wide.xlsx.writeBuffer()), { fileName: 'a.xlsx' }); assert.deepEqual([w.ok, w.rows?.filter((r) => r.flags.tooLong).length, w.rows?.[699].v.note], [true, 690, 'ok'], w.reason);
  // 긴 칸은 자른 뒤에도 ‘넘쳤다’ 로 보인다 — 잘린 값을 넣지 않는다
  const one = await xlsx((ws) => { ws.addRow(['corp', 'kind', 'password']); ws.addRow(['A', 'B', 'x'.repeat(30_000)]); ws.addRow(['A', 'B', 'x'.repeat(MAX_CELL)]); }); assert.deepEqual([one.rows[0].flags.tooLong, one.rows[0].v.password, one.rows[1].v.password.length], [['password'], undefined, MAX_CELL]);
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('a'); ws.addRow(['corp', 'name', 'host', 'note']); ws.addRow(['폴란드', 'srv-1', '10.0.0.1', 'x'.repeat(30_000)]); const on = await parseOnboardFile(Buffer.from(await wb.xlsx.writeBuffer()), { fileName: 'a.xlsx' }); assert.deepEqual(on.rows[0].flags.tooLong, ['note']);
});
