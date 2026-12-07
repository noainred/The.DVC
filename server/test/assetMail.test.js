/**
 * test/assetMail.test.js — 인프라 자산 주간 메일(법인별 압축 파일 · 엑셀 13개 · 담당자 두 묶음 · 관리자 판본).
 *
 * 사용자 요청(2026-12-07) · 결정 8가지(docs/design/infra-asset-mail/README.md 3-1):
 *   ① 설정 정규화(400 field · 빠진 칸 유지 · since 는 서버가 정한다 · 모르는 파일 · 허용 도메인)
 *   ② 담당자 정규화(주소 · 묶음 · 법인 · 판본 · 중복 · 지워진 vCenter 의 기존 담당자는 유지)
 *   ③ 받는 사람 계획(법인 × 판본 · 전체 법인 담당자 포함 · 관리자 판본이 이기면 일반에서 뺀다 · 꺼진 담당자 · 모르는 법인)
 *   ④ 압축 파일 묶기(00 은 모든 조각 · 상한 · 한 파일이 상한보다 크면 뺌) · 이름은 SMTP 첨부 화이트리스트에 맞다
 *   ⑤ 담당자 CSV 왕복 · 틀린 행은 행별 사유
 *   ⑥ IP 스캔 시트 나누기(스캔 대역 · 대역 밖 · 대장 대조) · 지난 발송 비교
 *   ⑦ 표 엑셀 렌더러(— · 수식 막기 · 시트 이름 정리 · 링크)
 *   ⑧ 실제 회차(가짜 SMTP) — 법인 × 판본 메일에 압축 파일 첨부 · 일반 판본은 관리자 전용 부분 뺌 · 요약 한 통 · 기록에 주소 없음
 *   ⑨ 실제 api 라우터 — 관리자 + 전체 범위 · 저장 400 · 상태에 주소 없음 · 내려받기 zip
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import zlib from 'node:zlib';
import express from 'express';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'assetmail-'));
Object.assign(process.env, { CONFIG_DIR: TMP, DATA_SOURCE: 'live', AUTH_ENABLED: 'false', ASSET_MAIL_XLSX_WORKER: '0' });
delete process.env.CENTRAL_URL;
delete process.env.CENTRAL_TOKEN;
const closers = [];
after(async () => { for (const c of closers.reverse()) { try { await c(); } catch { /* */ } } try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ } });

const writeJson = (n, v) => fs.writeFileSync(path.join(TMP, n), JSON.stringify(v, null, 2));
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const HOUR = 3_600_000;

const R = await import('../src/assetmail/rules.js');

/* ── ① 설정 ─────────────────────────────────────────────────────────── */
test('① 설정 정규화 — 형식 오류는 400(field) · 빠진 칸은 이전 값 · since 는 켜거나 요일·시각을 바꾼 시각 · 모르는 파일 · 00 은 끌 수 없음', () => {
  const d = R.settingsOf(null);
  assert.equal(d.enabled, false); assert.deepEqual(d.days, [1]); assert.equal(d.time, '08:00'); assert.equal(d.vmLive, true);
  assert.equal(Object.keys(d.files).length, 13, '파일 13개'); assert.ok(Object.values(d.files).every(Boolean), '기본은 전부 켬');
  assert.equal(R.normalizeSettings(null, null).field, 'settings');
  assert.equal(R.normalizeSettings({ enabled: true, days: [] }, null).field, 'days', '켰는데 요일이 없으면 거부');
  assert.equal(R.normalizeSettings({ time: '8:00' }, null).field, 'time');
  assert.equal(R.normalizeSettings({ files: { nope: true } }, null).field, 'files', '모르는 파일은 조용히 버리지 않는다');
  assert.equal(R.normalizeSettings({ files: { vm: 'no' } }, null).field, 'files.vm');
  assert.equal(R.normalizeSettings({ files: { readme: false } }, null).settings.files.readme, true, '00 목차는 끌 수 없다');
  assert.equal(R.normalizeSettings({ allowDomains: 'corp.local, bad domain!' }, null).field, 'allowDomains');
  const t0 = 1_800_000_000_000;
  const on = R.normalizeSettings({ enabled: true, days: [5, 1, 1, 9], time: '07:30', files: { power: false } }, null, t0).settings;
  assert.deepEqual(on.days, [1, 5]); assert.equal(on.since, t0); assert.equal(on.files.power, false);
  const same = R.normalizeSettings({ includeAdmin: true }, on, t0 + HOUR).settings;
  assert.equal(same.since, t0, '같은 일정이면 since 유지'); assert.equal(same.enabled, true, '빠진 칸이 끄지 않는다'); assert.equal(same.files.power, false);
  assert.equal(R.normalizeSettings({ time: '06:00' }, on, t0 + 2 * HOUR).settings.since, t0 + 2 * HOUR, '시각을 바꾸면 그 시각 — 오늘 지난 회차를 소급 발송하지 않는다');
  assert.equal(R.normalizeSettings({ enabled: false }, on, t0).settings.since, null);
});

/* ── ② 담당자 ───────────────────────────────────────────────────────── */
test('② 담당자 정규화 — 주소 · 묶음 · 법인 · 판본 · 중복 · 허용 도메인 · 지워진 vCenter 의 기존 담당자는 유지', () => {
  const known = new Set(['vcA', 'vcB']);
  const ok = R.normalizeContacts([
    { scope: 'all', name: '전체', email: 'lead@corp.local', role: 'infra', edition: 'admin' },
    { scope: 'corp', vcenterId: 'vcA', name: 'A 인프라', email: 'a@corp.local' },
  ], { knownCorpIds: known });
  assert.equal(ok.contacts.length, 2); assert.equal(ok.contacts[1].edition, 'normal', '판본 기본 = 일반'); assert.equal(ok.contacts[1].role, 'infra');
  assert.ok(ok.contacts.every((c) => /^[a-z0-9]{6,24}$/.test(c.id)), 'id 를 서버가 정한다');
  for (const [list, field] of [
    [[{ scope: 'corp', vcenterId: 'vcA', email: 'nope' }], 'contacts.0.email'],
    [[{ scope: 'x', email: 'a@corp.local' }], 'contacts.0.scope'],
    [[{ scope: 'corp', email: 'a@corp.local' }], 'contacts.0.vcenterId'],
    [[{ scope: 'corp', vcenterId: 'vcZ', email: 'a@corp.local' }], 'contacts.0.vcenterId'],
    [[{ scope: 'all', email: 'a@corp.local', edition: 'root' }], 'contacts.0.edition'],
    [[{ scope: 'all', email: 'a@corp.local', role: 'boss' }], 'contacts.0.role'],
    [[{ scope: 'all', email: 'a@corp.local' }, { scope: 'all', email: 'A@corp.local' }], 'contacts.1.email'],
  ]) assert.equal(R.normalizeContacts(list, { knownCorpIds: known }).field, field, JSON.stringify(list));
  assert.equal(R.normalizeContacts([{ scope: 'all', email: 'x@other.com' }], { allowDomains: ['corp.local'] }).field, 'contacts.0.email', '허용 도메인 밖');
  assert.equal(R.normalizeContacts([{ scope: 'all', email: 'x@sub.corp.local' }], { allowDomains: ['corp.local'] }).contacts.length, 1, '하위 도메인 허용');
  // 지워진 vCenter(vcGone)를 가리키던 기존 담당자는 다른 담당자를 저장할 때 막히지 않는다
  const prev = R.settingsOf({ contacts: [{ id: 'cgone001', scope: 'corp', vcenterId: 'vcGone', email: 'g@corp.local' }] });
  const r = R.normalizeSettings({ contacts: [...prev.contacts, { scope: 'all', email: 'n@corp.local' }] }, prev, 1, { knownCorpIds: known });
  assert.equal(r.settings.contacts.length, 2, JSON.stringify(r));
  // 허용 도메인만 바꿔도 이미 있는 담당자가 맞는지 본다
  assert.equal(R.normalizeSettings({ allowDomains: ['other.com'] }, r.settings, 1).field, 'allowDomains');
});

/* ── ③ 받는 사람 계획 ───────────────────────────────────────────────── */
test('③ 받는 사람 — 법인 × 판본 · 전체 법인 담당자 포함 · 관리자 판본이 이기면 일반에서 뺀다 · 꺼진 담당자 · 모르는 법인 · 통합 관리자', () => {
  const corps = [{ id: 'vcA', name: 'A' }, { id: 'vcB', name: 'B' }, { id: 'vcC', name: 'C' }];
  const s = R.settingsOf({ includeAdmin: true, contacts: [
    { id: 'c1aaaaaa', scope: 'all', email: 'lead@corp.local', edition: 'admin' },
    { id: 'c2aaaaaa', scope: 'all', email: 'svc@corp.local', edition: 'normal' },
    { id: 'c3aaaaaa', scope: 'corp', vcenterId: 'vcA', email: 'a-infra@corp.local', edition: 'admin' },
    { id: 'c4aaaaaa', scope: 'corp', vcenterId: 'vcA', email: 'a-svc@corp.local', edition: 'normal' },
    { id: 'c5aaaaaa', scope: 'corp', vcenterId: 'vcA', email: 'LEAD@corp.local', edition: 'normal' },   // 전체(관리자)와 같은 사람
    { id: 'c6aaaaaa', scope: 'corp', vcenterId: 'vcB', email: 'off@corp.local', enabled: false },
    { id: 'c7aaaaaa', scope: 'corp', vcenterId: 'vcGone', email: 'gone@corp.local' },
  ] });
  const p = R.planDeliveries(s, corps, ['ops@corp.local', 'lead@corp.local']);
  const A = p.corps.find((c) => c.id === 'vcA');
  assert.deepEqual(A.admin, ['a-infra@corp.local', 'lead@corp.local', 'ops@corp.local'], '법인 관리자 ∪ 전체 관리자 ∪ 통합 관리자 · 같은 주소 한 번');
  assert.deepEqual(A.normal, ['a-svc@corp.local', 'svc@corp.local'], '관리자 판본을 받는 주소(LEAD)는 일반 판본에서 뺀다');
  const B = p.corps.find((c) => c.id === 'vcB');
  assert.deepEqual(B.normal, ['svc@corp.local'], '꺼진 법인 담당자는 빠지고 전체 법인 담당자만');
  assert.equal(p.corps.length, 3, '전체 법인 담당자가 있으면 모든 법인이 대상');
  assert.deepEqual(p.summaryTo, ['lead@corp.local', 'ops@corp.local', 'svc@corp.local'], '요약 = 전체 법인 담당자 ∪ 통합 관리자');
  assert.equal(p.unknownCorpContacts, 1); assert.equal(p.disabled, 1);
  assert.deepEqual(p.corpsWithoutOwn, ['vcB', 'vcC']);
  assert.equal(R.plannedMailCount(p), 3 * 2 + 1, '법인 3 × 판본 2 + 요약 1');
  // 담당자가 없으면 아무 데도 안 보낸다
  assert.deepEqual(R.planDeliveries(R.settingsOf({}), corps, ['ops@corp.local']).corps, [], '통합 관리자는 고를 때만');
});

/* ── ④ 묶기 · 이름 ──────────────────────────────────────────────────── */
test('④ 압축 파일 묶기 — 00 은 모든 조각 · 순서 유지 · 상한 넘는 한 파일은 뺀다 · 이름은 SMTP 첨부 화이트리스트', () => {
  const f = (key, bytes) => ({ key, name: `${key}.xlsx`, bytes });
  const r = R.packParts([f('readme', 10), f('vm', 50), f('host', 60), f('gpu', 20), f('huge', 500), f('ipLedger', 30)], 100);
  assert.deepEqual(r.parts, [['readme', 'vm'], ['readme', 'host', 'gpu'], ['readme', 'ipLedger']]);
  assert.deepEqual(r.oversize, ['huge']);
  assert.deepEqual(R.packParts([f('readme', 10)], 100).parts, [['readme']], '다른 파일이 없어도 00 한 조각');
  const ATTACH_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;   // util/smtp.js 와 같은 규칙
  for (const n of ['vcenter-eu-central-01', '서울 법인', 'a/../b', '', 'x'.repeat(200)]) {
    const z = R.zipNameOf(n, '2026-12-07', { edition: 'admin', part: 2, parts: 3 });
    assert.match(z, ATTACH_NAME_RE, z);
    assert.match(z, /_20261207_admin_part2-of-3\.zip$/);
  }
  assert.equal(R.zipNameOf('vc-a', '20261207'), 'infra-assets_vc-a_20261207.zip');
});

/* ── ⑤ CSV ─────────────────────────────────────────────────────────── */
test('⑤ 담당자 CSV — 왕복 · 법인은 이름이나 id · 틀린 행은 행별 사유', () => {
  const corps = [{ id: 'vcA', name: 'vcenter-a' }];
  const contacts = [{ scope: 'all', vcenterId: '', name: '=위험', email: 'lead@corp.local', role: 'svc', edition: 'admin', enabled: true },
    { scope: 'corp', vcenterId: 'vcA', name: 'A', email: 'a@corp.local', role: 'infra', edition: 'normal', enabled: false }];
  const rows = R.contactsCsvRows(contacts, (id) => (id === 'vcA' ? 'vcenter-a' : id));
  assert.deepEqual(rows[0], [...R.CONTACT_CSV_HEAD]);
  const back = R.contactsFromCsvRows(rows, corps);
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.contacts.map((c) => [c.scope, c.vcenterId, c.email, c.role, c.edition, c.enabled]),
    [['all', '', 'lead@corp.local', 'svc', 'admin', true], ['corp', 'vcA', 'a@corp.local', 'infra', 'normal', false]]);
  const bad = R.contactsFromCsvRows([[...R.CONTACT_CSV_HEAD], ['법인', '없는법인', '', 'x@corp.local', '', '', ''], ['그룹', '', '', 'y@corp.local', '', '', ''], ['전체 법인', '', '', 'z@corp.local', '대장', '', '']], corps);
  assert.equal(bad.errors.length, 3); assert.match(bad.errors[0], /^2행/); assert.match(bad.errors[1], /^3행/); assert.match(bad.errors[2], /역할/);
  assert.match(R.contactsFromCsvRows([['이름', '메일']], corps).errors[0], /묶음/, '필수 머리글');
});

/* ── ⑥ IP 스캔 · 비교 ───────────────────────────────────────────────── */
test('⑥ IP 스캔 시트 — 엣지의 스캔 대역마다 · 대역 밖 · 대장 대조 / 지난 발송 비교', async () => {
  const B = await import('../src/assetmail/build.js');
  const { checkRangeSpec } = await import('../src/ipam/rangeSyntax.js');
  const { ipToNum } = await import('../src/util/ipv4.js');
  const agents = [{ name: 'edge-pl', ranges: ['10.0.1.0/24', '10.0.2.10-20', 'bad range'] }];
  const results = [
    { ip: '10.0.1.5', agent: 'edge-pl', openPorts: [22], services: ['ssh'] },
    { ip: '10.0.1.4', agent: 'EDGE-PL', openPorts: [], services: [] },
    { ip: '10.0.2.15', agent: 'edge-pl' },
    { ip: '10.9.9.9', agent: 'edge-pl' },
    { ip: '10.0.1.6', agent: 'other' },
  ];
  const r = B.scanSheetsOf(agents, results, { checkRange: checkRangeSpec, ipNum: ipToNum, ledgerIps: new Set(['10.0.1.5']), hist: { '10.0.1.5': { status: 'up' } } });
  assert.deepEqual(r.sheets.map((s) => [s.range, s.ips.map((x) => x.ip)]), [['10.0.1.0/24', ['10.0.1.4', '10.0.1.5']], ['10.0.2.10-20', ['10.0.2.15']], ['(대역 밖)', ['10.9.9.9']]],
    '대역마다 · IP 순 · 엣지 이름 대소문자 무시 · 다른 엣지 결과는 섞지 않는다 · 형식이 틀린 대역은 시트가 없다');
  const row5 = r.sheets[0].rows[1];
  assert.equal(row5[0], '10.0.1.5'); assert.equal(row5[8], '있음'); assert.deepEqual(r.sheets[0].rows[0][8], { v: '없음', tone: 'warn' });
  assert.deepEqual(r.summary[0].slice(0, 4), ['edge-pl', '10.0.1.0/24', 2, 1], '대역 목록 — 응답 2 · 대장에 없음 1');
  // 지난 발송 비교
  assert.equal(B.diffMarks(null, { at: 2, vms: {}, hosts: {} }), null, '지난 기록 없음');
  const d = B.diffMarks({ at: 1, vms: { a: 'vm-a', b: 'vm-b' }, hosts: { h1: 'esx1' } }, { at: 2, vms: { b: 'vm-b', c: 'vm-c' }, hosts: { h1: 'esx1' } });
  assert.deepEqual([d.vmAdded, d.vmRemoved, d.hostAdded, d.hostRemoved, d.since], [['vm-c'], ['vm-a'], [], [], 1]);
  assert.equal(B.diffMarks({ at: 1, vms: { a: 'vm-a' }, hosts: {} }, { at: 2, vms: {}, hosts: {} }), null, '이번에 이 vCenter 를 못 읽었으면(0대) 전부 없어졌다고 말하지 않는다');
  // 하드웨어 칸 — 인벤토리가 없으면 전부 '—'(0 이 아니다)
  const hw = B.hwCells(null, '10.1.1.1');
  assert.equal(hw.length, 15); assert.equal(hw[13], '10.1.1.1'); assert.ok(hw.slice(0, 13).every((x) => x == null));
  const hw2 = B.hwCells({ system: { biosVersion: '1.2' }, cpu: { model: 'Xeon', count: 2, cores: 64 }, memory: { totalGiB: 512 }, nics: [{ model: 'X710', ports: [{ speedMbps: 10000, link: 'Up' }, { speedMbps: 25000, link: 'Down' }] }], gpus: [], disks: [{}, {}], psus: [{ capacityWatts: 1400 }, { capacityWatts: 1400 }], health: { overall: 'Warning' } }, 'h');
  assert.deepEqual(hw2.slice(0, 12), ['1.2', null, 'Xeon', 2, 64, 512, 'X710 (2포트)', '10 Gb', null, 0, 2, '1400W ×2'], '연결된 포트만 최고 속도 · GPU 0장은 0(읽었으므로)');
  assert.deepEqual(hw2[12], { v: 'Warning', tone: 'warn' });
});

/* ── ⑦ 표 렌더러 ────────────────────────────────────────────────────── */
async function readXlsx(buf) {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); return wb;
}
test('⑦ 표 엑셀 — 못 읽은 값은 —(0 아님) · 수식 시작 글자 막기 · 시트 이름 정리 · 같은 파일 링크', async () => {
  const T = await import('../src/assetmail/tableXlsx.js');
  assert.deepEqual(T.uniqueSheetNames(['a/b', 'A_B', '[x]:y', 'z'.repeat(40)], ['읽는 법']), ['a_b', 'A_B~2', '_x__y', 'z'.repeat(31)]);
  const buf = await T.buildTableWorkbook({ sheets: [
    { name: '목록', title: '제목', note: '설명', head: ['이름', '값', '링크'], rows: [['=cmd|calc', null, { v: '가기', link: '대상/시트' }], ['+1', 0, ''], [{ v: '굵게', tone: 'bad' }, 12.5, -3]] },
    { name: '대상/시트', head: ['a'], rows: [] },
  ] });
  const wb = await readXlsx(buf);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['목록', '대상_시트']);
  const ws = wb.getWorksheet('목록');
  assert.equal(ws.getCell('A1').value, '제목'); assert.equal(ws.getCell('A2').value, '설명');
  assert.equal(ws.getCell('A4').value, "'=cmd|calc", '수식으로 시작하는 글자는 작은따옴표');
  assert.equal(ws.getCell('B4').value, '—', 'null 은 —');
  assert.equal(ws.getCell('B5').value, 0, '0 은 0(— 로 바꾸지 않는다)');
  assert.equal(ws.getCell('C5').value, '—', '빈 글자는 —');
  assert.equal(ws.getCell('C6').value, -3, '음수는 숫자 그대로');
  assert.equal(ws.getCell('C4').value.hyperlink, "#'대상_시트'!A1", '링크는 정리된 시트 이름으로');
  assert.equal(wb.getWorksheet('대상_시트').getCell('A2').value, '해당하는 항목이 없습니다.', '빈 시트는 빈 표가 아니라 한 줄 설명');
});

/* ── ⑧ 실제 회차(가짜 SMTP) ─────────────────────────────────────────── */
function attachmentsOf(raw) {
  const out = [];
  const re = /Content-Disposition: attachment; filename="([^"]+)"\r?\n\r?\n([\s\S]*?)(?:\r?\n--)/g;
  let m;
  while ((m = re.exec(raw))) out.push({ name: m[1], buf: Buffer.from(m[2].replace(/\s+/g, ''), 'base64') });
  return out;
}
/** 최소 zip 읽기(중앙 디렉터리 → 로컬 헤더 → inflate). */
function unzip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let i = 0; i < n; i++) {
    const comp = buf.readUInt32LE(p + 20); const nameLen = buf.readUInt16LE(p + 28); const extra = buf.readUInt16LE(p + 30); const cmt = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42); const flags = buf.readUInt16LE(p + 8);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString(flags & 0x800 ? 'utf8' : 'latin1');
    const lnl = buf.readUInt16LE(off + 26); const lex = buf.readUInt16LE(off + 28);
    files.set(name, zlib.inflateRawSync(buf.slice(off + 30 + lnl + lex, off + 30 + lnl + lex + comp)));
    p += 46 + nameLen + extra + cmt;
  }
  return files;
}
/** 제목 머리글 — 접힌 줄을 펴고(RFC 5322) 인코딩된 낱말 사이 공백은 버린다(RFC 2047 6.2). */
function subjectOf(raw) {
  const head = String(raw).split(/\n\n/)[0].replace(/\n[ \t]+/g, ' ');
  const m = /^Subject: (.*)$/mi.exec(head);
  if (!m) return '';
  return m[1].replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?B\?([^?]*)\?=/gi, (_x, b) => Buffer.from(b, 'base64').toString('utf8')).replace(/\s+/g, ' ');
}
async function fakeSmtp() {
  const st = { mails: [] };
  const srv = net.createServer((sock) => {
    let buf = ''; let inData = false; let cur = { rcpt: [], data: '' };
    sock.write('220 fake ESMTP\r\n');
    const handle = (line) => {
      if (inData) {
        if (line === '.') { inData = false; st.mails.push({ rcpt: cur.rcpt, raw: cur.data, subject: subjectOf(cur.data) }); cur = { rcpt: [], data: '' }; sock.write('250 2.0.0 queued\r\n'); }
        else cur.data += `${line.startsWith('..') ? line.slice(1) : line}\n`;
        return;
      }
      const u = line.toUpperCase();
      if (u.startsWith('EHLO')) sock.write('250-fake\r\n250 OK\r\n');
      else if (u.startsWith('RCPT TO')) { cur.rcpt.push(line.replace(/^RCPT TO:\s*<?/i, '').replace(/>.*$/, '')); sock.write('250 ok\r\n'); }
      else if (u === 'DATA') { inData = true; sock.write('354 go\r\n'); }
      else if (u === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
      else sock.write('250 ok\r\n');
    };
    sock.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); handle(l); } });
    sock.on('error', () => {});
  });
  const port = await listen(srv);
  closers.push(() => new Promise((r) => srv.close(() => r())));
  return { st, port };
}

const NOW = Date.now();
function fixture() {
  const vcA = { id: 'vcA', name: 'vcenter-a' }; const vcB = { id: 'vcB', name: 'vcenter-b' };
  const hosts = [{ id: 'vcA:h1', name: 'esx-a1', vcenterId: 'vcA', cluster: 'CL1', connectionState: 'CONNECTED', version: '8.0.2', serviceTag: 'TAGA1', cpuCores: 32, memTotalMB: 262144 }];
  const vms = [
    { id: 'vcA:vm-1', name: 'app-01', vcenterId: 'vcA', host: 'esx-a1', cluster: 'CL1', folder: 'vm/Prod', powerState: 'POWERED_ON', cpuCount: 4, memMB: 8192, storageGB: 100, ipAddress: '10.0.0.5', ipAddresses: ['10.0.0.5'], guestOS: 'Rocky 9', snapshotCount: 1, snapshotOldestTs: NOW - 40 * 86_400_000 },
    { id: 'vcA:vm-2', name: 'db-=01', vcenterId: 'vcA', host: 'esx-a1', cluster: 'CL1', folder: 'vm/Prod', powerState: 'POWERED_OFF', cpuCount: 2, memMB: 4096, ipAddress: '10.0.0.5' },
    { id: 'vcB:vm-9', name: 'b-01', vcenterId: 'vcB', powerState: 'POWERED_ON' },
  ];
  return { vcenters: [vcA, vcB], hosts, vms, datastores: [{ id: 'vcA:ds1', vcenterId: 'vcA', name: 'ds1', type: 'VMFS', capacityGB: 1000, freeGB: 50, usedGB: 950, usagePct: 95 }] };
}

let smtp = null;
async function setup({ contacts, includeAdmin = false } = {}) {
  if (!smtp) smtp = await fakeSmtp();
  writeJson('mail.json', { enabled: true, smtp: { host: '127.0.0.1', port: smtp.port, startTls: false, user: '', password: '', from: 'portal@corp.local', timeoutMs: 5000 }, defaultTo: ['ops@corp.local'], kinds: {}, rateLimitPerHour: 0 });
  writeJson('datacenters.json', { datacenters: [{ id: 'dcA', name: 'A 법인' }], assign: { vcA: 'dcA' } });
  try { fs.rmSync(path.join(TMP, 'asset-mail-state.json')); } catch { /* 없음 */ }
  writeJson('asset-mail.json', { enabled: false, contacts: contacts ?? [
    { id: 'c1aaaaaa', scope: 'corp', vcenterId: 'vcA', name: 'A 관리', email: 'a-admin@corp.local', edition: 'admin' },
    { id: 'c2aaaaaa', scope: 'corp', vcenterId: 'vcA', name: 'A 서비스', email: 'a-svc@corp.local', role: 'svc', edition: 'normal' },
    { id: 'c3aaaaaa', scope: 'all', name: '전체', email: 'lead@corp.local', edition: 'normal' },
  ], includeAdmin });
  const { store } = await import('../src/store.js');
  store.snapshot = { source: 'live', generatedAt: new Date(NOW).toISOString(), ...fixture() };
  const S = await import('../src/assetmail/service.js');
  const mailSettings = await import('../src/mail/settings.js');
  mailSettings._resetForTest?.();
  S._resetForTest();
  smtp.st.mails.length = 0;
  return S;
}

test('⑧ 실제 회차 — 법인 × 판본 메일에 압축 파일 · 일반 판본은 관리자 전용 부분 뺌 · 전 법인 요약 · 기록에 주소 없음', async () => {
  const S = await setup();
  const r = await S.runAssetMail({ slot: NOW, manual: true, by: 'tester', now: NOW });
  assert.equal(r.state, 'sent', JSON.stringify(r));
  const mails = smtp.st.mails;
  const toOf = (m) => m.rcpt.slice().sort().join(',');
  const corpA = mails.filter((m) => /vcenter-a/.test(m.subject));
  assert.equal(corpA.length, 2, `법인 A 는 판본 둘: ${mails.map((m) => m.subject).join(' | ')}`);
  const adminMail = corpA.find((m) => /관리자 판본/.test(m.subject)); const normalMail = corpA.find((m) => !/관리자 판본/.test(m.subject));
  assert.equal(toOf(adminMail), 'a-admin@corp.local');
  assert.equal(toOf(normalMail), 'a-svc@corp.local,lead@corp.local', '법인 일반 ∪ 전체 법인 일반');
  const corpB = mails.filter((m) => /vcenter-b/.test(m.subject));
  assert.equal(corpB.length, 1); assert.equal(toOf(corpB[0]), 'lead@corp.local', '법인 담당자가 없는 법인도 전체 법인 담당자는 받는다');
  const sum = mails.filter((m) => /전 법인 요약/.test(m.subject));
  assert.equal(sum.length, 1); assert.equal(toOf(sum[0]), 'lead@corp.local'); assert.equal(attachmentsOf(sum[0].raw).length, 0, '요약은 첨부 없음');

  const [za] = attachmentsOf(adminMail.raw);
  assert.match(za.name, /^infra-assets_vcenter-a_\d{8}_admin\.zip$/);
  const fa = unzip(za.buf);
  assert.ok(fa.has('00_README_요약.xlsx') && fa.has('01_VM.xlsx') && fa.has('02_가상화호스트.xlsx'), [...fa.keys()].join(','));
  const [zn] = attachmentsOf(normalMail.raw);
  assert.match(zn.name, /^infra-assets_vcenter-a_\d{8}\.zip$/);
  const fn = unzip(zn.buf);
  const rmA = await readXlsx(fa.get('00_README_요약.xlsx')); const rmN = await readXlsx(fn.get('00_README_요약.xlsx'));
  const cellsOf = (ws) => { const o = []; ws.eachRow((row) => o.push(row.values.slice(1).map((v) => (v && typeof v === 'object' ? v.text ?? '' : v)))); return o; };
  assert.match(String(cellsOf(rmA.getWorksheet('목차'))[0][0]), /관리자 판본/);
  assert.match(String(cellsOf(rmN.getWorksheet('목차'))[0][0]), /일반 판본/);
  assert.ok(cellsOf(rmN.getWorksheet('판본 안내')).some((r) => r[2] === '뺌'), '일반 판본은 관리자 전용 부분을 뺐다고 밝힌다');
  if (fn.has('03_물리서버.xlsx')) {
    const p = await readXlsx(fn.get('03_물리서버.xlsx'));
    assert.ok(!p.worksheets.some((w) => w.name === '물리 서버 전체'), '일반 판본에는 물리 서버 전체 시트가 없다');
    assert.ok(!cellsOf(p.getWorksheet('베어메탈')).some((r) => r.includes('iDRAC 주소')), '일반 판본 베어메탈에는 iDRAC 열이 없다');
  }
  const vmWb = await readXlsx(fa.get('01_VM.xlsx'));
  assert.ok(cellsOf(vmWb.getWorksheet('데이터')).some((r) => r.includes('app-01')), 'VM 파일에 그 법인 VM');
  assert.ok(!cellsOf(vmWb.getWorksheet('데이터')).some((r) => r.includes('b-01')), '다른 법인 VM 은 없다');
  const st = S.assetMailStatus();
  assert.equal(st.history[0].state, 'sent'); assert.equal(st.history[0].mails, 4);
  assert.ok(!JSON.stringify(st).includes('@'), '상태 · 기록에는 주소를 싣지 않는다(개수만)');
  // 다음 회차 비교 기준을 남겼다
  const saved = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail-state.json'), 'utf8'));
  assert.deepEqual(Object.keys(saved.marks).sort(), ['vcA', 'vcB']); assert.equal(saved.marks.vcA.vms['vcA:vm-1'], 'app-01');
});

test('⑧-2 회차 — 받는 사람 없음은 건너뜀(기록) · 한 법인만 보내기는 요약 없음 · 겹치면 busy', async () => {
  let S = await setup({ contacts: [] });
  const none = await S.runAssetMail({ slot: NOW, manual: true, now: NOW });
  assert.equal(none.state, 'skipped'); assert.equal(none.code, 'no-recipients'); assert.equal(smtp.st.mails.length, 0);
  // 첫 수집 전(기동 직후 골격) — 빈 목록을 '자산 0' 으로 보내지 않는다
  S = await setup();
  const { store } = await import('../src/store.js');
  const keep = store.snapshot;
  store.snapshot = { ...keep, initial: true };
  const init = await S.runAssetMail({ slot: NOW, manual: true, now: NOW });
  assert.equal(init.state, 'skipped'); assert.equal(init.code, 'initial'); assert.equal(smtp.st.mails.length, 0);
  store.snapshot = keep;
  S = await setup();
  const one = await S.runAssetMail({ slot: NOW, manual: true, vcenterId: 'vcB', now: NOW });
  assert.equal(one.state, 'sent'); assert.equal(smtp.st.mails.length, 1, '법인 B 한 통만 — 요약 없음');
  const st = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail-state.json'), 'utf8'));
  assert.ok(!st.marks?.vcB, '한 법인 수동 발송은 다음 회차 비교 기준을 옮기지 않는다');
  const p1 = S.runAssetMail({ slot: NOW, manual: true, now: NOW });
  const p2 = await S.runAssetMail({ slot: NOW, manual: true, now: NOW });
  assert.equal(p2.state, 'busy');
  await p1;
});

test('⑧-3 시간당 한도 — 자리가 날 때까지 기다리고, 시한을 넘기면 false · 수동은 예비분을 쓰지 않는다', async () => {
  const S = await setup();
  let calls = 0; let t = 0;
  const status = () => ({ rateLimitPerHour: 60, attemptsLastHour: calls++ < 2 ? 55 : 10 });
  S._setSleepForTest(async () => { t += 30_000; });
  assert.equal(await S.waitForMailSlot({ status, now: () => t, maxMs: 10 * 60_000 }), true, '자리가 나면 보낸다');
  assert.equal(calls, 3);
  assert.equal(await S.waitForMailSlot({ status: () => ({ rateLimitPerHour: 60, attemptsLastHour: 59 }), now: () => t, maxMs: 60_000 }), false, '시한을 넘기면 false(조용히 버리지 않고 호출부가 기록)');
  assert.equal(await S.waitForMailSlot({ manual: true, status: () => ({ rateLimitPerHour: 60, attemptsLastHour: 55 }), now: () => t }), true, '수동은 알림 예비분까지 쓴다');
  assert.equal(await S.waitForMailSlot({ status: () => ({ rateLimitPerHour: 0, attemptsLastHour: 999 }) }), true, '한도 0 = 제한 없음');
  S._setSleepForTest(null);
});

/* ── ⑨ 실제 api 라우터 ──────────────────────────────────────────────── */
async function call(method, url, body, user = { username: 'root', role: 'admin', scope: {} }) {
  const { api } = await import('../src/routes/api.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api', api);
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(500).json({ error: String(err?.message || err) }));
  const srv = http.createServer(app); const port = await listen(srv);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, headers: res.headers, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  } finally { srv.closeAllConnections?.(); srv.close(); }
}

test('⑨ 라우터 — 관리자 + 전체 범위 · 저장 400(field) · 상태에 주소 없음 · 내려받기 zip · CSV 읽기', async () => {
  await setup();
  const scoped = { username: 'sc', role: 'admin', scope: { vcenters: ['vcA'] } };
  for (const [m, u] of [['GET', '/tools/asset-mail'], ['PUT', '/tools/asset-mail'], ['POST', '/tools/asset-mail/send'], ['POST', '/tools/asset-mail/download'], ['GET', '/tools/asset-mail/contacts.csv']]) {
    const r = await call(m, u, m === 'GET' ? undefined : {}, scoped);
    assert.equal(r.status, 403, `${m} ${u} 는 전체 범위만`);
  }
  // 역할 게이트 — 테스트는 인증을 끈 상태라(익명 admin) 요청으로는 볼 수 없다. 라우터 스택에서 게이트 이름을 확인한다.
  const { api } = await import('../src/routes/api.js');
  const routes = api.stack.filter((l) => l.route && String(l.route.path).startsWith('/tools/asset-mail'));
  assert.equal(routes.length, 8, routes.map((l) => l.route.path).join(','));
  for (const l of routes) {
    const names = l.route.stack.map((x) => x.handle?.name || '');
    const tags = l.route.stack.map((x) => x.handle?.gate?.kind || '');
    const m = Object.keys(l.route.methods)[0].toUpperCase();
    assert.ok(names.includes('roleGate'), `${m} ${l.route.path} — 관리자 게이트`);
    assert.ok(tags.includes('fullScope'), `${m} ${l.route.path} — 전체 범위 게이트`);
    const writes = ['PUT /tools/asset-mail', 'POST /tools/asset-mail/send', 'POST /tools/asset-mail/stop'];
    if (writes.includes(`${m} ${l.route.path}`)) assert.ok(tags.includes('settingsOwner'), `${m} ${l.route.path} — 설정 소유자 게이트`);
  }
  const g = await call('GET', '/tools/asset-mail');
  assert.equal(g.status, 200);
  assert.equal(g.body.files.length, 13); assert.equal(g.body.settings.contacts.length, 3);
  assert.deepEqual(g.body.corps.map((c) => c.id), ['vcA', 'vcB']);
  assert.ok(!JSON.stringify(g.body.status).includes('@'), '상태에는 주소 없음');
  assert.equal(g.body.status.plan.mails, 2 + 1 + 1, '법인 A 판본 둘 + 법인 B + 요약');
  const bad = await call('PUT', '/tools/asset-mail', { settings: { contacts: [{ scope: 'corp', vcenterId: 'vcZ', email: 'z@corp.local' }] } });
  assert.equal(bad.status, 400); assert.equal(bad.body.field, 'contacts.0.vcenterId');
  const ok = await call('PUT', '/tools/asset-mail', { settings: { enabled: true, days: [1], time: '07:00' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.settings.contacts.length, 3, '담당자를 보내지 않은 저장이 담당자를 지우지 않는다');
  assert.equal(ok.body.status.next.length, 3);
  const dl = await call('POST', '/tools/asset-mail/download', { vcenterId: 'vcA', edition: 'normal' });
  assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /infra-assets_vcenter-a_\d{8}\.zip/);
  assert.ok(unzip(dl.body).has('00_README_요약.xlsx'));
  assert.equal((await call('POST', '/tools/asset-mail/download', { vcenterId: 'vcA', edition: 'root' })).status, 400);
  assert.equal((await call('POST', '/tools/asset-mail/download', { vcenterId: 'nope', edition: 'admin' })).status, 404);
  const csv = await call('GET', '/tools/asset-mail/contacts.csv');
  assert.equal(csv.status, 200); assert.match(csv.body.toString('utf8'), /묶음,법인,이름,메일/);
  const parsed = await call('POST', '/tools/asset-mail/contacts/parse', { text: csv.body.toString('utf8') });
  assert.equal(parsed.status, 200, JSON.stringify(parsed.body)); assert.equal(parsed.body.contacts.length, 3);
  const badCsv = await call('POST', '/tools/asset-mail/contacts/parse', { text: '묶음,메일\n그룹,a@corp.local\n' });
  assert.equal(badCsv.status, 400); assert.equal(badCsv.body.errors.length, 1);
  assert.equal((await call('POST', '/tools/asset-mail/send', { vcenterId: 'nope' })).status, 404);
});
