/**
 * test/assetMail.test.js — 인프라 자산 주간 메일(법인별 압축 파일 · 엑셀 13개 · 담당자 두 묶음 · 관리자 판본).
 *
 * 사용자 요청(2026-12-07) · 결정 8가지(docs/design/infra-asset-mail/README.md 3-1) · 법인 = DataCenter(구현 중 사용자 결정 —
 * 법인마다 압축 파일 하나 · vCenter 마다 VM · 호스트 · IP 대장 파일 · 장비류는 법인 기준 한 번):
 *   ① 설정 정규화(400 field · 빠진 칸 유지 · since 는 서버가 정한다 · 모르는 파일 · 허용 도메인)
 *   ② 담당자 정규화(주소 · 묶음 · 법인 · 판본 · 중복 · 없어진 법인의 기존 담당자는 유지)
 *   ③ 받는 사람 계획(법인 × 판본 · 전체 법인 담당자 포함 · 관리자 판본이 이기면 일반에서 뺀다 · 꺼진 담당자 · 모르는 법인) · 법인 목록
 *   ④ 압축 파일 묶기(00 은 모든 조각 · 상한 · 한 파일이 상한보다 크면 뺌) · 이름은 SMTP 첨부 화이트리스트에 맞다
 *   ⑤ 담당자 CSV 실제 왕복(수식 가드를 되돌린다) · 틀린 행은 행별 사유
 *   ⑥ IP 스캔 시트 나누기(스캔 대역 · 대역 밖 · 대장 대조 · 시트 이름 유일 · 큰 입력) · 지난 발송 비교(vCenter 마다 · 못 읽은 vCenter)
 *   ⑦ 표 엑셀 렌더러(— · 수식 막기 · 시트 이름 정리 · 링크)
 *   ⑧ 실제 회차(가짜 SMTP) — 법인 × 판본 메일에 압축 파일 첨부 · vCenter 둘인 법인은 vCenter 마다 파일 · 일반 판본은 관리자 전용 부분 뺌 · 요약 한 통 · 기록에 주소 없음
 *   ⑨ 실제 api 라우터 — 관리자 + 전체 범위 · 저장 400 · 상태에 주소 없음 · 내려받기 zip
 *   ⑩ 반증 회귀(2026-12-07 반증 1인 재현 — F1 · F2 · F3 · F4): 일반 판본에 iDRAC 주소 이름 · 장비 오류 문구의 주소가 실리지 않는다 ·
 *      IP 대장 · 스캔에 다른 법인 · 귀속 없는 발견이 섞이지 않는다 · SMTP 인증 거부면 회차를 멈춘다(메일마다 로그인하지 않는다)
 *   ⑪ 반증 2회차 회귀(N1~N15 — 재현 스크립트를 옮김): 장비 이름 주소 · MAC 가림 · DataCenter 로만 지정된 베어메탈 · 오래된 값 · 비활성 vCenter ·
 *      설정 · 등록부를 못 읽음(조회 503 · 저장 409 · 회차 건너뜀 · 시트 '못 읽음') · 판 표지 · 한도 재시도 · 미룬 회차 · 이름 겹침 · README 뒤 묶기 · 재시작 기록 · 워커 조각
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
// 모듈이 처음 읽기 전에 둔다(등록부는 처음 읽을 때 기억한다). 법인 둘 — 서울은 vCenter 둘, 폴란드는 하나.
//   iDRAC 서버 이름이 주소(10.9.9.9) · 스토리지 장비 주소(10.44.0.9)는 일반 판본에 실리면 안 되는 값이다(반증 F1 · F3).
writeJson('datacenters.json', { datacenters: [{ id: 'dcA', name: 'corp-seoul' }, { id: 'dcB', name: 'corp-poland' }], assign: { vcA: 'dcA', vcA2: 'dcA', vcB: 'dcB' } });
writeJson('idrac.json', { servers: [{ id: '10.9.9.9', host: '10.9.9.9', name: '10.9.9.9', username: 'root', password: 'pw', vcenterId: 'vcA', datacenterId: 'dcA', serviceTag: 'BMTAG1', enabled: true },
  // DataCenter 로만 지정된 베어메탈(vCenter 귀속 없음 — 반증 2회차 N6)
  { id: 'bm2', host: '10.9.9.10', name: 'bm-dconly-01', username: 'root', password: 'pw', datacenterId: 'dcA', serviceTag: 'BMTAG2', enabled: true }] });
// 장비 이름이 관리 주소와 같은 장비(반증 2회차 N4) — 일반 판본에서 라벨로
writeJson('storage-devices.json', { version: 1, devices: [{ id: 'st1', type: 'unity', name: 'unity-a', host: '10.44.0.9', username: 'admin', password: 'pw', datacenterId: 'dcA', enabled: true },
  { id: 'st2', type: 'unity', name: '10.44.0.10', host: '10.44.0.10', username: 'admin', password: 'pw', datacenterId: 'dcA', enabled: true }] });
writeJson('sanswitch-devices.json', { version: 1, devices: [{ id: 'sw1', type: 'brocade', name: '10.55.0.7', host: '10.55.0.7', username: 'admin', password: 'pw', datacenterId: 'dcA', enabled: true }] });
writeJson('pdu-devices.json', { devices: [{ id: 'pdu1', name: '10.66.0.3', host: '10.66.0.3', username: 'admin', password: 'pw', datacenterId: 'dcA', enabled: true }] });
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
test('② 담당자 정규화 — 주소 · 묶음 · 법인 · 판본 · 중복 · 허용 도메인 · 없어진 법인의 기존 담당자는 유지', () => {
  const known = new Set(['dc:A', 'vc:vcB']);
  const ok = R.normalizeContacts([
    { scope: 'all', name: '전체', email: 'lead@corp.local', role: 'infra', edition: 'admin' },
    { scope: 'corp', corpId: 'dc:A', name: 'A 인프라', email: 'a@corp.local' },
  ], { knownCorpIds: known });
  assert.equal(ok.contacts.length, 2); assert.equal(ok.contacts[1].edition, 'normal', '판본 기본 = 일반'); assert.equal(ok.contacts[1].role, 'infra');
  assert.equal(ok.contacts[0].corpId, '', '전체 법인 담당자는 법인 칸이 비어 있다'); assert.equal(ok.contacts[1].corpId, 'dc:A');
  assert.ok(ok.contacts.every((c) => /^[a-z0-9]{6,24}$/.test(c.id)), 'id 를 서버가 정한다');
  for (const [list, field] of [
    [[{ scope: 'corp', corpId: 'dc:A', email: 'nope' }], 'contacts.0.email'],
    [[{ scope: 'x', email: 'a@corp.local' }], 'contacts.0.scope'],
    [[{ scope: 'corp', email: 'a@corp.local' }], 'contacts.0.corpId'],
    [[{ scope: 'corp', corpId: 'dc:Z', email: 'a@corp.local' }], 'contacts.0.corpId'],
    [[{ scope: 'corp', corpId: 'vcA', email: 'a@corp.local' }], 'contacts.0.corpId'],
    [[{ scope: 'all', email: 'a@corp.local', edition: 'root' }], 'contacts.0.edition'],
    [[{ scope: 'all', email: 'a@corp.local', role: 'boss' }], 'contacts.0.role'],
    [[{ scope: 'all', email: 'a@corp.local' }, { scope: 'all', email: 'A@corp.local' }], 'contacts.1.email'],
  ]) assert.equal(R.normalizeContacts(list, { knownCorpIds: known }).field, field, JSON.stringify(list));
  assert.equal(R.normalizeContacts([{ scope: 'all', email: 'x@other.com' }], { allowDomains: ['corp.local'] }).field, 'contacts.0.email', '허용 도메인 밖');
  assert.equal(R.normalizeContacts([{ scope: 'all', email: 'x@sub.corp.local' }], { allowDomains: ['corp.local'] }).contacts.length, 1, '하위 도메인 허용');
  // 없어진 법인(dc:gone)을 가리키던 기존 담당자는 다른 담당자를 저장할 때 막히지 않는다
  const prev = R.settingsOf({ contacts: [{ id: 'cgone001', scope: 'corp', corpId: 'dc:gone', email: 'g@corp.local' }] });
  const r = R.normalizeSettings({ contacts: [...prev.contacts, { scope: 'all', email: 'n@corp.local' }] }, prev, 1, { knownCorpIds: known });
  assert.equal(r.settings.contacts.length, 2, JSON.stringify(r));
  // 허용 도메인만 바꿔도 이미 있는 담당자가 맞는지 본다
  assert.equal(R.normalizeSettings({ allowDomains: ['other.com'] }, r.settings, 1).field, 'allowDomains');
});

/* ── ③ 받는 사람 계획 · 법인 목록 ───────────────────────────────────── */
test('③ 받는 사람 — 법인 × 판본 · 전체 법인 담당자 포함 · 관리자 판본이 이기면 일반에서 뺀다 · 꺼진 담당자 · 모르는 법인 · 통합 관리자 / 법인 목록', () => {
  const corps = [{ id: 'dc:A', name: 'A', vcIds: ['a1', 'a2'] }, { id: 'dc:B', name: 'B', vcIds: ['b1'] }, { id: 'vc:c1', name: 'C', vcIds: ['c1'] }, { id: 'dc:D', name: 'D(장비만)', vcIds: [] }];
  const s = R.settingsOf({ includeAdmin: true, contacts: [
    { id: 'c1aaaaaa', scope: 'all', email: 'lead@corp.local', edition: 'admin' },
    { id: 'c2aaaaaa', scope: 'all', email: 'svc@corp.local', edition: 'normal' },
    { id: 'c3aaaaaa', scope: 'corp', corpId: 'dc:A', email: 'a-infra@corp.local', edition: 'admin' },
    { id: 'c4aaaaaa', scope: 'corp', corpId: 'dc:A', email: 'a-svc@corp.local', edition: 'normal' },
    { id: 'c5aaaaaa', scope: 'corp', corpId: 'dc:A', email: 'LEAD@corp.local', edition: 'normal' },   // 전체(관리자)와 같은 사람
    { id: 'c6aaaaaa', scope: 'corp', corpId: 'dc:B', email: 'off@corp.local', enabled: false },
    { id: 'c7aaaaaa', scope: 'corp', corpId: 'dc:gone', email: 'gone@corp.local' },
  ] });
  const p = R.planDeliveries(s, corps, ['ops@corp.local', 'lead@corp.local']);
  const A = p.corps.find((c) => c.id === 'dc:A');
  assert.deepEqual(A.admin, ['a-infra@corp.local', 'lead@corp.local', 'ops@corp.local'], '법인 관리자 ∪ 전체 관리자 ∪ 통합 관리자 · 같은 주소 한 번');
  assert.deepEqual(A.normal, ['a-svc@corp.local', 'svc@corp.local'], '관리자 판본을 받는 주소(LEAD)는 일반 판본에서 뺀다');
  const B = p.corps.find((c) => c.id === 'dc:B');
  assert.deepEqual(B.normal, ['svc@corp.local'], '꺼진 법인 담당자는 빠지고 전체 법인 담당자만');
  assert.equal(p.corps.length, 3, '전체 법인 담당자가 있으면 vCenter 가 있는 법인 전부가 대상');
  assert.ok(!p.corps.some((c) => c.id === 'dc:D'), 'vCenter 없는 법인(장비만)은 전체 법인 담당자에게 보내지 않는다');
  const withD = R.planDeliveries(R.settingsOf({ contacts: [{ id: 'cdddddd1', scope: 'corp', corpId: 'dc:D', email: 'd@corp.local' }] }), corps, []);
  assert.deepEqual(withD.corps.map((c) => c.id), ['dc:D'], '장비만 있는 법인도 그 법인 담당자가 있으면 보낸다');
  assert.deepEqual(p.summaryTo, ['lead@corp.local', 'ops@corp.local', 'svc@corp.local'], '요약 = 전체 법인 담당자 ∪ 통합 관리자');
  assert.equal(p.unknownCorpContacts, 1); assert.equal(p.disabled, 1);
  assert.deepEqual(p.corpsWithoutOwn, ['dc:B', 'vc:c1']);
  assert.equal(R.plannedMailCount(p), 3 * 2 + 1, '법인 3 × 판본 2 + 요약 1');
  // 담당자가 없으면 아무 데도 안 보낸다
  assert.deepEqual(R.planDeliveries(R.settingsOf({}), corps, ['ops@corp.local']).corps, [], '통합 관리자는 고를 때만');
  // 법인 목록 — DataCenter 마다(vCenter 여럿) · 지정 없는 vCenter 는 혼자 한 법인(빠뜨리지 않는다) · 등록부에 없는 DataCenter 지정도 버리지 않는다
  const cs = R.corpsOf([{ id: 'a1', name: 'vc-a1' }, { id: 'a2', name: 'vc-a2' }, { id: 'x', name: 'vc-x' }, { id: 'y', name: 'vc-y' }],
    [{ id: 'A', name: 'Seoul' }, { id: 'E', name: 'Empty' }], { a1: 'A', a2: 'A', y: 'GONE' });
  assert.deepEqual(cs.map((c) => [c.id, c.name, c.vcIds.join(',')]), [['dc:GONE', 'GONE', 'y'], ['dc:A', 'Seoul', 'a1,a2'], ['vc:x', 'vc-x (DataCenter 지정 없음)', 'x'], ['dc:E', 'Empty', '']],
    'vCenter 있는 법인 먼저 · 이름 순');
  assert.ok(cs.every((c) => R.CORP_ID_RE.test(c.id)));
  assert.ok(!R.CORP_ID_RE.test('vcA') && !R.CORP_ID_RE.test('dc:') && !R.CORP_ID_RE.test('dc:a\nb'), '접두어 · 내용 · 제어 문자');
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
  // 법인을 주면 id 로 짓는다 — 한글 이름 법인이 전부 'corp' 가 되지 않게(2026-12-07 Chromium 실측 — 28통의 첨부 이름이 같았다)
  assert.equal(R.zipNameOf({ id: 'dc:dc-kr', name: '한국 법인' }, '20261207', { edition: 'admin' }), 'infra-assets_dc-kr_20261207_admin.zip');
  const kr = [{ id: 'vc:서울', name: '서울' }, { id: 'vc:부산', name: '부산' }, { id: 'dc:dc-kr', name: '한국 법인' }, { id: 'dc:dc-pl', name: '폴란드 법인' }, { id: `vc:${'v'.repeat(80)}`, name: 'long' }]
    .map((c) => R.zipNameOf(c, '20261207', { edition: 'admin', part: 12, parts: 12 }));
  assert.equal(new Set(kr).size, kr.length, `법인마다 다른 이름: ${kr.join(' ')}`);
  for (const z of kr) { assert.match(z, ATTACH_NAME_RE, z); assert.ok(z.length <= 100, z); }
  assert.match(kr[0], /^infra-assets_corp-[0-9a-f]{6}_20261207_admin_part12-of-12\.zip$/, '비 ASCII id 는 이름 조각 + id 해시');
});

/* ── ⑤ CSV ─────────────────────────────────────────────────────────── */
test('⑤ 담당자 CSV — 실제 왕복(수식 가드를 되돌린다) · 법인은 이름이나 id · 틀린 행은 행별 사유', async () => {
  const { csvLine, parseCsvRows } = await import('../src/util/csv.js');
  const corps = [{ id: 'dc:A', name: 'corp-seoul' }, { id: 'vc:x', name: 'vc-x (DataCenter 지정 없음)' }];
  const contacts = [{ scope: 'all', corpId: '', name: '-야간 당직', email: 'lead@corp.local', role: 'svc', edition: 'admin', enabled: true },
    { scope: 'corp', corpId: 'dc:A', name: '+서울', email: 'a@corp.local', role: 'infra', edition: 'normal', enabled: false },
    { scope: 'corp', corpId: 'vc:x', name: 'X', email: 'x@corp.local', role: 'infra', edition: 'normal', enabled: true }];
  const rows = R.contactsCsvRows(contacts, (id) => corps.find((c) => c.id === id)?.name || id);
  assert.deepEqual(rows[0], [...R.CONTACT_CSV_HEAD]);
  // 내보내기(csvLine 이 수식 시작 글자에 작은따옴표를 붙인다) → 파일 → 읽기(반증 F8 — 가드가 남아 이름이 바뀌었다)
  const text = rows.map((r) => csvLine(r)).join('\r\n');
  assert.match(text, /'-야간 당직/, '내보낸 파일에는 가드가 붙는다');
  const back = R.contactsFromCsvRows(parseCsvRows(text), corps);
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.contacts.map((c) => [c.scope, c.corpId, c.name, c.email, c.role, c.edition, c.enabled]),
    [['all', '', '-야간 당직', 'lead@corp.local', 'svc', 'admin', true], ['corp', 'dc:A', '+서울', 'a@corp.local', 'infra', 'normal', false], ['corp', 'vc:x', 'X', 'x@corp.local', 'infra', 'normal', true]],
    '이름은 원래대로 · 법인은 이름으로 찾는다');
  assert.equal(R.contactsFromCsvRows([[...R.CONTACT_CSV_HEAD], ['법인', 'dc:A', '', 'q@corp.local', '', '', '']], corps).contacts[0].corpId, 'dc:A', '법인 id 로도 찾는다');
  const bad = R.contactsFromCsvRows([[...R.CONTACT_CSV_HEAD], ['법인', '없는법인', '', 'x@corp.local', '', '', ''], ['그룹', '', '', 'y@corp.local', '', '', ''], ['전체 법인', '', '', 'z@corp.local', '대장', '', '']], corps);
  assert.equal(bad.errors.length, 3); assert.match(bad.errors[0], /^2행/); assert.match(bad.errors[1], /^3행/); assert.match(bad.errors[2], /역할/);
  assert.match(R.contactsFromCsvRows([['이름', '메일']], corps).errors[0], /묶음/, '필수 머리글');
});

/* ── ⑥ IP 스캔 · 비교 ───────────────────────────────────────────────── */
test('⑥ IP 스캔 시트 — 엣지의 스캔 대역마다 · 대역 밖 · 대장 대조 · 시트 이름 유일 · 큰 입력 / 지난 발송 비교 · 경로 가림', async () => {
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
  const r = await B.scanSheetsOf(agents, results, { checkRange: checkRangeSpec, ipNum: ipToNum, ledgerIps: new Set(['10.0.1.5']), hist: (ip) => (ip === '10.0.1.5' ? { status: 'up' } : null) });
  assert.deepEqual(r.sheets.map((s) => [s.range, s.ips.map((x) => x.ip)]), [['10.0.1.0/24', ['10.0.1.4', '10.0.1.5']], ['10.0.2.10-20', ['10.0.2.15']], ['(대역 밖)', ['10.9.9.9']]],
    '대역마다 · IP 순 · 엣지 이름 대소문자 무시 · 다른 엣지 결과는 섞지 않는다 · 형식이 틀린 대역은 시트가 없다');
  const row5 = r.sheets[0].rows[1];
  assert.equal(row5[0], '10.0.1.5'); assert.equal(row5[8], '있음'); assert.deepEqual(r.sheets[0].rows[0][8], { v: '없음', tone: 'warn' });
  assert.deepEqual(r.summary[0].slice(0, 4), ['edge-pl', '10.0.1.0/24', 2, 1], '대역 목록 — 응답 2 · 대장에 없음 1');
  // 두 엣지가 같은 대역 · 둘 다 '(대역 밖)' 이 있으면 시트 이름이 엣지로 갈린다(반증 F13 — 링크 둘이 한 시트를 가리켰다)
  const two = await B.scanSheetsOf([{ name: 'e1', ranges: ['10.0.1.0/24'] }, { name: 'e2', ranges: ['10.0.1.0/24'] }],
    [{ ip: '10.0.1.1', agent: 'e1' }, { ip: '10.0.1.2', agent: 'e2' }, { ip: '9.9.9.9', agent: 'e1' }, { ip: '9.9.9.8', agent: 'e2' }], { checkRange: checkRangeSpec, ipNum: ipToNum });
  const names = two.sheets.map((x) => x.name);
  assert.equal(names.length, 4);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length, `시트 이름이 겹친다: ${names.join(', ')}`);
  assert.equal(two.summary.length, two.sheets.length);
  // 큰 입력 — 한 대역에 결과 13만 개여도 던지지 않는다(반증 F6 — Math.max(...배열) RangeError · 대역 × 결과 이중 반복)
  const big = Array.from({ length: 130_000 }, (_, i) => ({ ip: `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`, agent: 'e1', lastSeen: i }));
  const t0 = Date.now();
  let pauses = 0;
  const bigR = await B.scanSheetsOf([{ name: 'e1', ranges: ['10.0.0.0/14'] }], big, { checkRange: checkRangeSpec, ipNum: ipToNum, maybeYield: async () => { pauses++; } });
  assert.ok(pauses >= 120, `나누기 · 행 조립 중에 양보한다(반증 2회차 N13 — 13만 개 639ms 동기): ${pauses}번`);
  assert.equal(bigR.summary[0][2], 130_000);
  assert.ok(Date.now() - t0 < 10_000, `13만 개 ${Date.now() - t0}ms`);
  // 지난 발송 비교 — vCenter 마다
  assert.equal(B.diffMarks(null, { at: 2, vcs: {} }), null, '지난 기록 없음');
  const prev = { at: 1, vcs: { v1: { vms: { a: 'vm-a', b: 'vm-b' }, hosts: { h1: 'esx1' } }, v2: { vms: { z: 'vm-z' }, hosts: {} } } };
  const d = B.diffMarks(prev, { at: 2, vcs: { v1: { vms: { b: 'vm-b', c: 'vm-c' }, hosts: { h1: 'esx1' } }, v2: prev.vcs.v2 } }, new Set(['v2']));
  assert.deepEqual([d.vmAdded, d.vmRemoved, d.hostAdded, d.hostRemoved, d.since, d.skippedVcs], [['vm-c'], ['vm-a'], [], [], 1, ['v2']], '이번에 못 읽은 vCenter(v2)는 비교하지 않는다');
  assert.equal(B.diffMarks(prev, { at: 2, vcs: { v1: prev.vcs.v1, v2: prev.vcs.v2 } }, new Set(['v1', 'v2'])), null, '비교한 vCenter 가 없으면 null');
  const fresh = B.diffMarks(prev, { at: 2, vcs: { v1: prev.vcs.v1, v3: { vms: { n1: 'vm-n1', n2: 'vm-n2' }, hosts: { h9: 'esx9' } } } });
  assert.deepEqual([fresh.vmAdded, fresh.hostAdded], [[], []], "법인에 새로 들어온 vCenter(지난 기록 없음)의 VM · 호스트를 '새로 생김' 으로 세지 않는다");
  const moved = B.diffMarks(prev, { at: 2, vcs: { v1: prev.vcs.v1 } });
  assert.deepEqual([moved.vmRemoved, moved.skippedVcs], [[], ['v2']], "법인에서 빠진 vCenter 의 VM 을 '없어짐' 으로 세지 않는다");
  // 못 읽은 vCenter 의 표식은 지난 것을 이어 받는다(반증 F5 — 장애 주의 빈 표식이 다음 주 '전부 새 VM' 을 만들었다)
  const m = B.inventoryMarks({ now: 3, vcs: [{ id: 'v1' }, { id: 'v2' }], unread: new Map([['v2', 'error']]),
    vms: [{ id: 'q', name: 'vm-q', vcenterId: 'v1' }, { id: 't', name: 'tpl', vcenterId: 'v1', template: true }], hosts: [] }, prev);
  assert.deepEqual(m.vcs.v2, prev.vcs.v2, '못 읽은 vCenter — 지난 표식'); assert.deepEqual(m.vcs.v1.vms, { q: 'vm-q' }, '템플릿은 세지 않는다');
  assert.equal(B.inventoryMarks({ now: 3, vcs: [{ id: 'v3' }], unread: new Map([['v3', 'error']]), vms: [], hosts: [] }, prev).vcs.v3, undefined, '지난 것도 없으면 빈 표식을 만들지 않는다');
  // 메일 · README 에 실리는 예외 문구는 서버 경로를 가린다(반증 F14)
  assert.equal(B.noteText(new Error("ENOENT: no such file, open '/var/lib/vmware-portal/config/logs.db'")), "ENOENT: no such file, open '(경로)'");
  assert.equal(B.noteText('C:\\portal\\cfg\\a.json 없음'), '(경로) 없음');
  assert.equal(B.noteText('10.0.0.0/24 대역 · 1/2 완료'), '10.0.0.0/24 대역 · 1/2 완료', '대역 · 분수는 경로가 아니다');
  // 하드웨어 칸 — 인벤토리가 없으면 전부 '—'(0 이 아니다)
  const hw = B.hwCells(null, '10.1.1.1');
  assert.equal(hw.length, 15); assert.equal(hw[13], '10.1.1.1'); assert.ok(hw.slice(0, 13).every((x) => x == null));
  const hw2 = B.hwCells({ system: { biosVersion: '1.2' }, cpu: { model: 'Xeon', count: 2, cores: 64 }, memory: { totalGiB: 512 }, nics: [{ model: 'X710', ports: [{ speedMbps: 10000, link: 'Up' }, { speedMbps: 25000, link: 'Down' }] }], gpus: [], disks: [{}, {}], psus: [{ capacityWatts: 1400 }, { capacityWatts: 1400 }], health: { overall: 'Warning' } }, 'h');
  assert.deepEqual(hw2.slice(0, 12), ['1.2', null, 'Xeon', 2, 64, 512, 'X710 (2포트)', '10 Gb', null, 0, 2, '1400W ×2'], '연결된 포트만 최고 속도 · GPU 0장은 0(읽었으므로)');
  assert.deepEqual(hw2[12], { v: 'Warning', tone: 'warn' });
  // 서버의 법인 — 명시 DataCenter 가 vCenter 의 법인보다 먼저 · DataCenter 없는 법인은 vCenter 로
  const corpA = { id: 'dc:dcA', dcId: 'dcA', vcIds: ['vcA'] };
  assert.equal(B.serverInCorp({ vcenterId: 'vcA' }, corpA, { vcA: 'dcA' }), true);
  assert.equal(B.serverInCorp({ vcenterId: 'vcA', datacenterId: 'dcB' }, corpA, { vcA: 'dcA' }), false, '명시 DataCenter 가 이긴다');
  assert.equal(B.serverInCorp({ datacenterId: 'dcA' }, corpA, {}), true, 'vCenter 없는 장비도 DataCenter 로');
  assert.equal(B.serverInCorp({ vcenterId: 'vcX' }, { id: 'vc:vcX', dcId: '', vcIds: ['vcX'] }, {}), true);
  assert.equal(B.serverInCorp({}, { id: 'vc:vcX', dcId: '', vcIds: ['vcX'] }, {}), false, '귀속 없는 장비는 어느 법인에도 넣지 않는다');
});

/* ── ⑦ 표 렌더러 ────────────────────────────────────────────────────── */
async function readXlsx(buf) {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); return wb;
}
/** 엑셀 전체 글자(시트 · 줄마다 한 줄) — 유출 검사용. */
async function xlsxText(buf) {
  const wb = await readXlsx(buf);
  const out = [];
  const t = (v) => (v && typeof v === 'object' ? (v.text ?? v.richText?.map((x) => x.text).join('') ?? v.hyperlink ?? JSON.stringify(v)) : v);
  wb.eachSheet((ws) => ws.eachRow((row) => out.push(`${ws.name}: ${row.values.slice(1).map(t).join(' | ')}`)));
  return out.join('\n');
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
/** 가짜 SMTP — rejectAuth 면 AUTH 를 535 로 거부하고 시도 수를 센다. */
async function fakeSmtp({ rejectAuth = false } = {}) {
  const st = { mails: [], authTries: 0 };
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
      if (u.startsWith('EHLO')) sock.write(rejectAuth ? '250-fake\r\n250 AUTH PLAIN LOGIN\r\n' : '250-fake\r\n250 OK\r\n');
      else if (u.startsWith('AUTH')) { st.authTries++; sock.write('535 5.7.8 Authentication credentials invalid\r\n'); }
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
  const vcA = { id: 'vcA', name: 'vcenter-a' }; const vcA2 = { id: 'vcA2', name: 'vcenter-a2' }; const vcB = { id: 'vcB', name: 'vcenter-b' };
  const hosts = [
    { id: 'vcA:h1', name: 'esx-a1', vcenterId: 'vcA', cluster: 'CL1', connectionState: 'CONNECTED', version: '8.0.2', serviceTag: 'TAGA1', cpuCores: 32, memTotalMB: 262144,
      nics: [{ device: 'vmnic0', vendor: 'Intel', model: 'X710', speedMb: 10000, link: true, mac: 'aa:bb:cc:dd:ee:01' }] },
    { id: 'vcA2:h1', name: 'esx-a2', vcenterId: 'vcA2', cluster: 'CL2', connectionState: 'CONNECTED', version: '8.0.2', serviceTag: 'TAGA2' },
    { id: 'vcB:h1', name: 'esx-b1', vcenterId: 'vcB', cluster: 'CL1', connectionState: 'CONNECTED', version: '8.0.2', serviceTag: 'TAGB1' },
  ];
  const vms = [
    { id: 'vcA:vm-1', name: 'app-01', vcenterId: 'vcA', host: 'esx-a1', cluster: 'CL1', folder: 'vm/Prod', powerState: 'POWERED_ON', cpuCount: 4, memMB: 8192, storageGB: 100, ipAddress: '10.0.0.5', ipAddresses: ['10.0.0.5'], guestOS: 'Rocky 9', snapshotCount: 1, snapshotOldestTs: NOW - 40 * 86_400_000 },
    { id: 'vcA:vm-2', name: 'db-=01', vcenterId: 'vcA', host: 'esx-a1', cluster: 'CL1', folder: 'vm/Prod', powerState: 'POWERED_OFF', cpuCount: 2, memMB: 4096, ipAddress: '10.0.0.5' },
    { id: 'vcA2:vm-1', name: 'a2-01', vcenterId: 'vcA2', host: 'esx-a2', powerState: 'POWERED_ON', ipAddress: '10.0.8.8', ipAddresses: ['10.0.8.8'] },
    { id: 'vcB:vm-9', name: 'b-01', vcenterId: 'vcB', host: 'esx-b1', powerState: 'POWERED_ON', ipAddress: '172.16.5.5', ipAddresses: ['172.16.5.5'] },
  ];
  return { vcenters: [vcA, vcA2, vcB], hosts, vms, datastores: [{ id: 'vcA:ds1', vcenterId: 'vcA', name: 'ds1', type: 'VMFS', capacityGB: 1000, freeGB: 50, usedGB: 950, usagePct: 95 }] };
}

let smtp = null;
async function setup({ contacts, includeAdmin = false, files, mailCfg } = {}) {
  if (!smtp) smtp = await fakeSmtp();
  writeJson('mail.json', mailCfg || { enabled: true, smtp: { host: '127.0.0.1', port: smtp.port, startTls: false, user: '', password: '', from: 'portal@corp.local', timeoutMs: 5000 }, defaultTo: ['ops@corp.local'], kinds: {}, rateLimitPerHour: 0 });
  try { fs.rmSync(path.join(TMP, 'asset-mail-state.json')); } catch { /* 없음 */ }
  try { fs.rmSync(path.join(TMP, 'asset-mail-run-state.json'), { recursive: true }); } catch { /* 없음 — 막힌 회차 표지가 다음 시험으로 새지 않게 */ }
  writeJson('asset-mail.json', { enabled: false, contacts: contacts ?? [
    { id: 'c1aaaaaa', scope: 'corp', corpId: 'dc:dcA', name: 'A 관리', email: 'a-admin@corp.local', edition: 'admin' },
    { id: 'c2aaaaaa', scope: 'corp', corpId: 'dc:dcA', name: 'A 서비스', email: 'a-svc@corp.local', role: 'svc', edition: 'normal' },
    { id: 'c3aaaaaa', scope: 'all', name: '전체', email: 'lead@corp.local', edition: 'normal' },
  ], includeAdmin, ...(files ? { files } : {}) });
  const { store } = await import('../src/store.js');
  store.snapshot = { source: 'live', generatedAt: new Date(NOW).toISOString(), ...fixture() };
  const S = await import('../src/assetmail/service.js');
  const mailSettings = await import('../src/mail/settings.js');
  mailSettings.invalidate();   // 메일 설정 캐시를 버린다(파일을 바꿨다)
  S._resetForTest();
  smtp.st.mails.length = 0;
  return S;
}

test('⑧ 실제 회차 — 법인 × 판본 메일에 압축 파일 · vCenter 둘인 법인은 vCenter 마다 파일 · 일반 판본은 관리자 전용 부분 뺌 · 전 법인 요약 · 기록에 주소 없음', async () => {
  const S = await setup();
  const r = await S.runAssetMail({ slot: NOW, manual: true, by: 'tester', now: NOW });
  assert.equal(r.state, 'sent', JSON.stringify(r));
  const mails = smtp.st.mails;
  const toOf = (m) => m.rcpt.slice().sort().join(',');
  const corpA = mails.filter((m) => /corp-seoul/.test(m.subject));
  assert.equal(corpA.length, 2, `법인 서울은 판본 둘: ${mails.map((m) => m.subject).join(' | ')}`);
  const adminMail = corpA.find((m) => /관리자 판본/.test(m.subject)); const normalMail = corpA.find((m) => !/관리자 판본/.test(m.subject));
  assert.equal(toOf(adminMail), 'a-admin@corp.local');
  assert.equal(toOf(normalMail), 'a-svc@corp.local,lead@corp.local', '법인 일반 ∪ 전체 법인 일반');
  const corpB = mails.filter((m) => /corp-poland/.test(m.subject));
  assert.equal(corpB.length, 1); assert.equal(toOf(corpB[0]), 'lead@corp.local', '법인 담당자가 없는 법인도 전체 법인 담당자는 받는다');
  const sum = mails.filter((m) => /전 법인 요약/.test(m.subject));
  assert.equal(sum.length, 1); assert.equal(toOf(sum[0]), 'lead@corp.local'); assert.equal(attachmentsOf(sum[0].raw).length, 0, '요약은 첨부 없음');
  assert.equal(mails.length, 4);

  const [za] = attachmentsOf(adminMail.raw);
  assert.match(za.name, /^infra-assets_dcA_\d{8}_admin\.zip$/, '첨부 이름은 법인 id 로');
  const fa = unzip(za.buf);
  const keysA = [...fa.keys()];
  // vCenter 둘 — VM · 호스트 · IP 대장은 vCenter 마다 파일(이름 뒤에 vCenter) · 장비류는 법인 기준 한 번
  for (const n of ['00_README_요약.xlsx', '01_VM_vcenter-a.xlsx', '01_VM_vcenter-a2.xlsx', '02_가상화호스트_vcenter-a.xlsx', '02_가상화호스트_vcenter-a2.xlsx', '03_물리서버.xlsx']) assert.ok(fa.has(n), `${n} 없음: ${keysA.join(',')}`);
  assert.equal(keysA.filter((n) => n.startsWith('03_')).length, 1, '물리 서버는 법인 기준 한 파일');
  const [zn] = attachmentsOf(normalMail.raw);
  assert.match(zn.name, /^infra-assets_dcA_\d{8}\.zip$/);
  const fn = unzip(zn.buf);
  const rmA = await readXlsx(fa.get('00_README_요약.xlsx')); const rmN = await readXlsx(fn.get('00_README_요약.xlsx'));
  const cellsOf = (ws) => { const o = []; ws.eachRow((row) => o.push(row.values.slice(1).map((v) => (v && typeof v === 'object' ? v.text ?? '' : v)))); return o; };
  assert.match(String(cellsOf(rmA.getWorksheet('목차'))[0][0]), /관리자 판본/);
  assert.match(String(cellsOf(rmN.getWorksheet('목차'))[0][0]), /일반 판본/);
  assert.ok(cellsOf(rmN.getWorksheet('판본 안내')).some((row) => row[2] === '뺌 · 가림'), '일반 판본은 관리자 전용 부분을 빼거나 가렸다고 밝힌다');
  if (fn.has('03_물리서버.xlsx')) {
    const p = await readXlsx(fn.get('03_물리서버.xlsx'));
    assert.ok(!p.worksheets.some((w) => w.name === '물리 서버 전체'), '일반 판본에는 물리 서버 전체 시트가 없다');
    assert.ok(!cellsOf(p.getWorksheet('베어메탈')).some((row) => row.includes('iDRAC 주소')), '일반 판본 베어메탈에는 iDRAC 열이 없다');
  }
  const vmText = await xlsxText(fa.get('01_VM_vcenter-a.xlsx'));
  assert.match(vmText, /app-01/, 'VM 파일에 그 vCenter 의 VM');
  assert.ok(!/a2-01|b-01/.test(vmText), '다른 vCenter · 다른 법인 VM 은 없다');
  assert.match(await xlsxText(fa.get('01_VM_vcenter-a2.xlsx')), /a2-01/);
  const st = S.assetMailStatus();
  assert.equal(st.history[0].state, 'sent'); assert.equal(st.history[0].mails, 4); assert.equal(st.history[0].corps, 2);
  assert.ok(!JSON.stringify(st).includes('@'), '상태 · 기록에는 주소를 싣지 않는다(개수만)');
  // 다음 회차 비교 기준 — 법인마다 · vCenter 마다
  const saved = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail-state.json'), 'utf8'));
  assert.deepEqual(Object.keys(saved.marks).sort(), ['dc:dcA', 'dc:dcB']);
  assert.deepEqual(Object.keys(saved.marks['dc:dcA'].vcs).sort(), ['vcA', 'vcA2']);
  assert.equal(saved.marks['dc:dcA'].vcs.vcA.vms['vcA:vm-1'], 'app-01');
  assert.ok(saved.counts['dc:dcA'].admin['vm@vcA'] >= 2, JSON.stringify(saved.counts['dc:dcA']));
});

test('⑧-2 회차 — 받는 사람 없음은 건너뜀(기록) · 첫 수집 전 · 한 법인만 보내기는 요약 없음 · 겹치면 busy', async () => {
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
  const one = await S.runAssetMail({ slot: NOW, manual: true, corpId: 'dc:dcB', now: NOW });
  assert.equal(one.state, 'sent', JSON.stringify(one)); assert.equal(smtp.st.mails.length, 1, '법인 폴란드 한 통만 — 요약 없음');
  assert.match(smtp.st.mails[0].subject, /corp-poland/);
  const st = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail-state.json'), 'utf8'));
  assert.ok(!st.marks?.['dc:dcB'], '한 법인 수동 발송은 다음 회차 비교 기준을 옮기지 않는다');
  const p1 = S.runAssetMail({ slot: NOW, manual: true, now: NOW });
  const p2 = await S.runAssetMail({ slot: NOW, manual: true, now: NOW });
  assert.equal(p2.state, 'busy');
  const dlBusy = await S.buildCorpZip('dc:dcA', 'normal');
  assert.equal(dlBusy.status, 409, '회차 중에는 내려받기를 만들지 않는다(반증 F10)');
  await p1;
});

test('⑧-3 시간당 한도 — 자리가 날 때까지 기다리고, 시한을 넘기면 false · 수동은 예비분을 쓰지 않는다 · 멈추면 바로 false', async () => {
  const S = await setup();
  let calls = 0; let t = 0;
  const status = () => ({ rateLimitPerHour: 60, attemptsLastHour: calls++ < 2 ? 55 : 10 });
  S._setSleepForTest(async () => { t += 30_000; });
  assert.equal(await S.waitForMailSlot({ status, now: () => t, maxMs: 10 * 60_000 }), true, '자리가 나면 보낸다');
  assert.equal(calls, 3);
  assert.equal(await S.waitForMailSlot({ status: () => ({ rateLimitPerHour: 60, attemptsLastHour: 59 }), now: () => t, maxMs: 60_000 }), false, '시한을 넘기면 false(조용히 버리지 않고 호출부가 기록)');
  assert.equal(await S.waitForMailSlot({ manual: true, status: () => ({ rateLimitPerHour: 60, attemptsLastHour: 55 }), now: () => t }), true, '수동은 알림 예비분까지 쓴다');
  assert.equal(await S.waitForMailSlot({ status: () => ({ rateLimitPerHour: 0, attemptsLastHour: 999 }) }), true, '한도 0 = 제한 없음');
  const ac = new AbortController(); ac.abort();
  assert.equal(await S.waitForMailSlot({ signal: ac.signal, status: () => ({ rateLimitPerHour: 60, attemptsLastHour: 59 }), now: () => t }), false, '멈춘 회차는 기다리지 않는다');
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
  assert.equal(routes.length, 9, routes.map((l) => l.route.path).join(','));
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
  assert.deepEqual(g.body.corps.map((c) => [c.id, c.name, c.vcenters]), [['dc:dcB', 'corp-poland', 1], ['dc:dcA', 'corp-seoul', 2]]);
  assert.ok(!JSON.stringify(g.body.status).includes('@'), '상태에는 주소 없음');
  assert.equal(g.body.status.plan.mails, 2 + 1 + 1, '법인 서울 판본 둘 + 법인 폴란드 + 요약');
  assert.match(g.body.rev, /^[0-9a-f]{16}$/, '설정 판 표지');
  assert.equal((await call('PUT', '/tools/asset-mail', { settings: { enabled: true } })).status, 400, '판 표지 없는 저장은 거절(반증 2회차 N1)');
  const stale = await call('PUT', '/tools/asset-mail', { settings: { enabled: true }, rev: '0000000000000000' });
  assert.equal(stale.status, 409); assert.equal(stale.body.code, 'settings-changed', '연 뒤 바뀐 판 위에 저장하지 않는다');
  const bad = await call('PUT', '/tools/asset-mail', { rev: g.body.rev, settings: { contacts: [{ scope: 'corp', corpId: 'dc:nope', email: 'z@corp.local' }] } });
  assert.equal(bad.status, 400); assert.equal(bad.body.field, 'contacts.0.corpId');
  const ok = await call('PUT', '/tools/asset-mail', { rev: g.body.rev, settings: { enabled: true, days: [1], time: '07:00' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.settings.contacts.length, 3, '담당자를 보내지 않은 저장이 담당자를 지우지 않는다');
  assert.equal(ok.body.status.next.length, 3);
  assert.notEqual(ok.body.rev, g.body.rev, '저장하면 새 판 표지');
  assert.equal((await call('PUT', '/tools/asset-mail', { rev: g.body.rev, settings: { time: '06:00' } })).status, 409, '옛 판 표지로는 다시 저장하지 못한다');
  const dl = await call('POST', '/tools/asset-mail/download', { corpId: 'dc:dcA', edition: 'normal' });
  assert.equal(dl.status, 200, String(dl.body)); assert.match(dl.headers.get('content-disposition'), /infra-assets_dcA_\d{8}\.zip/);
  const dlFiles = unzip(dl.body);
  assert.ok(dlFiles.has('00_README_요약.xlsx') && dlFiles.has('01_VM_vcenter-a2.xlsx'), [...dlFiles.keys()].join(','));
  assert.equal((await call('POST', '/tools/asset-mail/download', { corpId: 'dc:dcA', edition: 'root' })).status, 400);
  assert.equal((await call('POST', '/tools/asset-mail/download', { corpId: 'nope', edition: 'admin' })).status, 404);
  const csv = await call('GET', '/tools/asset-mail/contacts.csv');
  assert.equal(csv.status, 200); assert.match(csv.body.toString('utf8'), /묶음,법인,이름,메일/);
  assert.match(csv.body.toString('utf8'), /corp-seoul/, '법인은 이름으로 내보낸다');
  const parsed = await call('POST', '/tools/asset-mail/contacts/parse', { text: csv.body.toString('utf8') });
  assert.equal(parsed.status, 200, JSON.stringify(parsed.body)); assert.equal(parsed.body.contacts.length, 3);
  assert.deepEqual(parsed.body.contacts.map((c) => c.corpId).sort(), ['', 'dc:dcA', 'dc:dcA']);
  const badCsv = await call('POST', '/tools/asset-mail/contacts/parse', { text: '묶음,메일\n그룹,a@corp.local\n' });
  assert.equal(badCsv.status, 400); assert.equal(badCsv.body.errors.length, 1);
  assert.equal((await call('POST', '/tools/asset-mail/send', { corpId: 'nope' })).status, 404);
});

/* ── ⑩ 반증 회귀 ────────────────────────────────────────────────────── */
test('⑩ 반증 회귀 — 일반 판본에 iDRAC 주소 · 장비 오류의 주소가 없다(F1 · F3) · 다른 법인 · 귀속 없는 스캔 발견이 섞이지 않는다(F2)', async () => {
  await setup();
  const { store } = await import('../src/store.js');
  const SS = await import('../src/ipam/scanStore.js');
  // 중앙 자체 스캐너(법인 둘을 직접 수집 → 귀속 판정 'multiple' — 어느 법인에도 넣지 않는다) · 법인 B 로 지정된 엣지
  SS.mergeScanResults([{ ip: '172.16.5.77', hostname: 'corpB-secret-db', openPorts: [1433], services: ['mssql'] }], NOW, '__local__');
  SS.saveScanSettings('edge-b', { datacenterId: 'dcB' });
  SS.mergeScanResults([{ ip: '172.16.9.9', hostname: 'corpB-edge-found', openPorts: [22] }], NOW, 'edge-b');
  (await import('../src/ipam/scanDatacenterSource.js')).invalidateScanDatacenters();   // 스캔 설정 저장 라우트가 하는 것과 같이(판정 기억 10초)
  const ST = await import('../src/storage/store.js');
  ST.putSnapshot({ deviceId: 'st1', ok: false, error: 'connect ETIMEDOUT 10.44.0.9:443', collectedAt: NOW - 60_000 });
  const { getDb } = await import('../src/idrac/db.js');
  (await getDb()).insert('10.9.9.9', 350, NOW - 60_000);

  const B = await import('../src/assetmail/build.js');
  const S = await import('../src/assetmail/service.js');
  const { corps, assign } = S.corpState(store.snapshot);
  const corpA = corps.find((c) => c.id === 'dc:dcA');
  const ctx = await B.corpContext(corpA, { snap: store.snapshot, now: NOW, settings: R.settingsOf({}), assign });
  const built = await B.buildCorpFiles(ctx, ['admin', 'normal']);
  const textByEd = {};
  for (const ed of ['admin', 'normal']) {
    textByEd[ed] = {};
    for (const f of built.editions[ed]) if (f.buffer) textByEd[ed][f.fileKey] = await xlsxText(f.buffer);
  }
  const all = (ed) => Object.entries(textByEd[ed]);
  // F1 — iDRAC 주소로 된 서버 이름은 관리자 판본에만(03 물리 서버 · 12 전력)
  const leakN = all('normal').filter(([, t]) => t.includes('10.9.9.9')).map(([k]) => k);
  assert.deepEqual(leakN, [], `일반 판본에 iDRAC 주소: ${leakN.join(',')}`);
  assert.ok(all('admin').some(([k, t]) => k === 'phys' && t.includes('10.9.9.9')), '관리자 판본 03 에는 그 서버가 있다(검사가 헛돌지 않게)');
  assert.ok(all('admin').some(([k, t]) => k === 'power' && t.includes('10.9.9.9')), '관리자 판본 12 에도 그 서버가 있다');
  // 일반 판본은 빼지 않고 이름만 가린다 — 서비스 태그로 같은 장비를 찾을 수 있다
  assert.match(textByEd.normal.phys, /\(이름 가림\) \| — \| BMTAG1/, '일반 판본 03 — 이름 가림 · 서비스 태그는 그대로');
  assert.match(textByEd.normal.power, /\(이름 가림\) \| 350/, '일반 판본 12 — 이름 가림 · 전력 값은 그대로');
  // F3 — 장비 수집 오류 문구(관리 주소가 든다)는 어느 판본에도 싣지 않는다
  for (const ed of ['admin', 'normal']) {
    const t = textByEd[ed].storage || '';
    assert.ok(t.includes('unity-a'), `${ed} 05 에 장비가 있다`);
    assert.ok(!t.includes('10.44.0.9'), `${ed} 05 에 장비 주소: ${t.split('\n').filter((l) => l.includes('10.44.0.9')).join(' / ')}`);
  }
  // F2 — 다른 법인 · 귀속 없는 스캔 발견은 이 법인의 07 IP 대장 · 08 IP 스캔에 없다
  for (const ed of ['admin', 'normal']) {
    for (const [k, t] of all(ed)) {
      for (const bad of ['172.16.5.77', 'corpB-secret-db', '172.16.9.9', 'corpB-edge-found', '172.16.5.5', 'b-01']) {
        assert.ok(!t.includes(bad), `${ed} ${k} 에 다른 법인 값 ${bad}`);
      }
    }
  }
  // 법인 B 쪽에는 그 엣지 발견이 있다(검사가 헛돌지 않게)
  const corpB = corps.find((c) => c.id === 'dc:dcB');
  const ctxB = await B.corpContext(corpB, { snap: store.snapshot, now: NOW, settings: R.settingsOf({ files: Object.fromEntries(R.FILE_KEYS.filter((k) => k !== 'readme' && k !== 'ipScan').map((k) => [k, false])) }), assign });
  const builtB = await B.buildCorpFiles(ctxB, ['normal']);
  const scanB = builtB.editions.normal.find((f) => f.key === 'ipScan');
  assert.equal(scanB.state, 'ok', JSON.stringify({ ...scanB, buffer: undefined }));
  assert.match(await xlsxText(scanB.buffer), /172\.16\.9\.9/);
  // KPI — 판본마다(반증 F7): 물리 서버 수는 관리자 판본에만
  assert.equal(built.kpis.normal.physical, null);
  assert.ok(built.kpis.admin.physical >= 1, JSON.stringify(built.kpis.admin));
});

test('⑩-2 반증 회귀 — 못 읽은 vCenter 는 0 이 아니다(F5) · 파일은 못 읽음 · KPI 는 부분 합 표시', async () => {
  await setup();
  const { store } = await import('../src/store.js');
  const snap = fixture();
  snap.vcenters[1] = { ...snap.vcenters[1], status: 'error', error: 'connect ETIMEDOUT' };   // vcA2 — 연결 실패
  snap.vms = snap.vms.filter((v) => v.vcenterId !== 'vcA2'); snap.hosts = snap.hosts.filter((h) => h.vcenterId !== 'vcA2');
  store.snapshot = { source: 'live', generatedAt: new Date(NOW).toISOString(), ...snap };
  const B = await import('../src/assetmail/build.js');
  const S = await import('../src/assetmail/service.js');
  const { corps, assign } = S.corpState(store.snapshot);
  const corpA = corps.find((c) => c.id === 'dc:dcA');
  const ctx = await B.corpContext(corpA, { snap: store.snapshot, now: NOW, settings: R.settingsOf({}), assign });
  const prevMarks = { at: NOW - 7 * 86_400_000, vcs: { vcA: { vms: { 'vcA:vm-1': 'app-01' }, hosts: {} }, vcA2: { vms: { 'vcA2:vm-1': 'a2-01' }, hosts: {} } } };
  const built = await B.buildCorpFiles(ctx, ['normal'], { prevMarks });
  const vmA2 = built.editions.normal.find((f) => f.fileKey === 'vm@vcA2');
  assert.equal(vmA2.state, 'unread', '못 읽은 vCenter 의 VM 파일은 못 읽음(0대 아님)');
  assert.equal(vmA2.buffer, undefined);
  assert.equal(built.kpis.normal.partial, true); assert.deepEqual(built.kpis.normal.unreadVcs, ['vcenter-a2']);
  assert.equal(built.kpis.normal.vms, 2, '읽은 vCenter 만 센다');
  assert.deepEqual(built.marks.vcs.vcA2, prevMarks.vcs.vcA2, '못 읽은 vCenter 의 표식은 지난 것을 이어 받는다');
  assert.deepEqual(built.changes.vmRemoved, [], "못 읽은 vCenter 의 VM 을 '없어짐' 으로 세지 않는다");
  assert.deepEqual(built.changes.vmAdded, ['db-=01']);
  assert.deepEqual(built.changes.skippedVcs, ['vcenter-a2']);
  const M = await import('../src/assetmail/mailHtml.js');
  const body = M.renderCorpMail({ corpName: 'corp-seoul', vcNames: ['vcenter-a', 'vcenter-a2'], edition: 'normal', at: NOW, dateLabel: 'x', part: 1, parts: 1, zipName: 'a.zip', zipBytes: 1,
    inZip: built.editions.normal.map((f) => f.fileKey), files: built.editions.normal, kpis: built.kpis.normal, changes: built.changes, schedule: { enabled: false } });
  assert.match(body.text, /vcenter-a2/, '메일 본문이 못 읽은 vCenter 를 밝힌다');
  assert.match(body.text, /≥\s*2|2\s*이상|≥2/, `부분 합은 '≥' 로: ${body.text.split('\n').slice(0, 12).join(' / ')}`);
});

test('⑩-3 반증 회귀 — SMTP 인증 거부면 회차를 멈춘다(F4 — 메일마다 로그인해 계정을 잠그지 않는다)', async () => {
  const bad = await fakeSmtp({ rejectAuth: true });
  const S = await setup({ mailCfg: { enabled: true, smtp: { host: '127.0.0.1', port: bad.port, startTls: false, user: 'u', password: 'p', from: 'portal@corp.local', timeoutMs: 5000 }, defaultTo: ['ops@corp.local'], kinds: {}, rateLimitPerHour: 0 },
    files: Object.fromEntries(R.FILE_KEYS.filter((k) => k !== 'readme').map((k) => [k, false])) });
  const r = await S.runAssetMail({ slot: NOW, manual: true, by: 'tester', now: NOW });
  assert.equal(bad.st.authTries, 1, `로그인 시도 ${bad.st.authTries}번 — 첫 거부에서 멈춘다`);
  assert.equal(r.state, 'failed'); assert.equal(r.code, 'auth-stopped');
  assert.equal(r.mails, 0);
});

/* ── ⑪ 반증 2회차 회귀 ──────────────────────────────────────────────── */
const ALL_OFF = Object.fromEntries(R.FILE_KEYS.filter((k) => k !== 'readme').map((k) => [k, false]));
const onlyFiles = (...keys) => ({ ...ALL_OFF, ...Object.fromEntries(keys.map((k) => [k, true])) });
async function builtFor(corpId, { editions = ['admin', 'normal'], settings = {}, snap = null, prevMarks = null } = {}) {
  const { store } = await import('../src/store.js');
  const B = await import('../src/assetmail/build.js');
  const S = await import('../src/assetmail/service.js');
  const sn = snap || store.snapshot;
  const { corps, assign } = S.corpState(sn);
  const corp = corps.find((c) => c.id === corpId);
  const ctx = await B.corpContext(corp, { snap: sn, now: NOW, settings: R.settingsOf(settings), assign });
  const built = await B.buildCorpFiles(ctx, editions, { prevMarks });
  const text = {};
  for (const ed of editions) { text[ed] = {}; for (const f of built.editions[ed]) if (f.buffer) text[ed][f.fileKey] = await xlsxText(f.buffer); }
  return { ctx, built, text };
}

test('⑪-1 N4 · N5 · N6 — 장비 이름이 주소면 일반 판본은 라벨 · 호스트 NIC MAC 가림 · DataCenter 로만 지정된 베어메탈도 그 법인', async () => {
  await setup();
  const { built, text } = await builtFor('dc:dcA', { settings: { vmLive: false } });
  const all = (ed) => Object.entries(text[ed]);
  for (const addr of ['10.44.0.10', '10.55.0.7', '10.66.0.3', 'aa:bb:cc:dd:ee:01']) {
    const hit = all('normal').filter(([, t]) => t.includes(addr)).map(([k]) => k);
    assert.deepEqual(hit, [], `일반 판본에 ${addr}: ${hit.join(',')}`);
    assert.ok(all('admin').some(([, t]) => t.includes(addr)), `관리자 판본에는 ${addr} 가 있다(검사가 헛돌지 않게)`);
  }
  assert.match(text.normal.storage, /\(이름 가림\)/, '스토리지 — 라벨'); assert.match(text.normal.storage, /unity-a/, '주소가 아닌 이름은 그대로');
  assert.match(text.normal.network, /sanswitch sw1 \(이름 가림\)|\(이름 가림\)/, 'SAN · PDU — 라벨');
  // N6: DataCenter 로만 지정된 서버가 03 베어메탈 · KPI 에
  for (const ed of ['admin', 'normal']) assert.match(text[ed].phys, /bm-dconly-01/, `${ed} 03 에 DataCenter 로만 지정된 베어메탈`);
  assert.equal(built.kpis.normal.bareMetal, 2, JSON.stringify(built.kpis.normal));
});

test('⑪-2 N7 · 비활성 — 오래된 값의 vCenter 는 파일 상태 \'오래된 값\' · KPI 에 밝힘 · 비교 표식 이어 받음 / 비활성 vCenter 는 법인에서 뺌', async () => {
  await setup();
  const B = await import('../src/assetmail/build.js');
  const { inventoryUnreadReason } = await import('../src/vmtrack/diff.js');
  const { unreadVcenterReasons } = await import('../src/metrics/unreadVcenters.js');
  const since = NOW - 5 * 86_400_000;
  const snap = fixture();
  snap.vcenters = [{ ...snap.vcenters[0], status: 'unreachable', stale: true, staleSince: since }, { ...snap.vcenters[1], status: 'disabled' }, snap.vcenters[2]];
  // 판정 코어(순수) — 공용 판정 둘을 잇는다
  const why = unreadVcenterReasons(snap);
  assert.deepEqual(B.vcStateOf(snap.vcenters[0], 2, { inventoryUnreadReason, staleWhy: why }), { kind: 'stale', reason: 'unreachable', since });
  assert.deepEqual(B.vcStateOf({ id: 'x', status: 'unreachable' }, 0, { inventoryUnreadReason, staleWhy: why }).kind, 'unread', '값이 없으면 못 읽음');
  assert.equal(B.vcStateOf({ id: 'y', status: 'connected' }, 0, { inventoryUnreadReason, staleWhy: why }).kind, 'ok');
  assert.equal(B.vcStateOf({ id: 'y', status: 'connected' }, 3, { inventoryUnreadReason, staleWhy: why, initial: true }).kind, 'unread', '첫 수집 전');
  const prevMarks = { at: NOW - 7 * 86_400_000, vcs: { vcA: { vms: { 'vcA:vm-old': 'old-01' }, hosts: {} } } };
  const { built, ctx } = await builtFor('dc:dcA', { snap: { source: 'live', ...snap }, settings: { vmLive: false, files: onlyFiles('vm', 'host', 'ipLedger') }, editions: ['normal'], prevMarks });
  assert.deepEqual(ctx.vcs.map((v) => v.id), ['vcA'], '비활성 vCenter(vcA2)는 법인에서 뺀다');
  const files = built.editions.normal;
  assert.ok(!files.some((f) => f.vcId === 'vcA2'), '비활성 vCenter 의 파일 없음');
  assert.equal(files.find((f) => f.fileKey === 'vm@vcA').state, 'stale'); assert.match(files.find((f) => f.fileKey === 'vm@vcA').note, /오래된 값/);
  const k = built.kpis.normal;
  assert.equal(k.partial, false, '오래된 값은 부분 합이 아니다'); assert.deepEqual(k.disabledVcs, ['vcenter-a2']);
  assert.deepEqual(k.staleVcs, [{ name: 'vcenter-a', reason: 'unreachable', since }]);
  assert.deepEqual(built.marks.vcs.vcA, prevMarks.vcs.vcA, '오래된 값의 vCenter 는 지난 표식을 이어 받는다');
  assert.equal(built.changes, null, '비교할 vCenter 가 없다(오래된 값은 비교하지 않는다)');
  const readme = await built.readme('normal', files);
  const rt = await xlsxText(readme.buffer);
  assert.match(rt, /vCenter vcenter-a \| 오래된 값/); assert.match(rt, /비활성\(뺌\)/);
  const M = await import('../src/assetmail/mailHtml.js');
  assert.deepEqual([...M.BAD_STATES].sort(), [...B.BAD_STATES].sort(), '못 읽은 자료 상태 — 두 벌 대조');
  const body = M.renderCorpMail({ corpName: 'corp-seoul', vcNames: ['vcenter-a'], edition: 'normal', at: NOW, dateLabel: 'x', part: 1, parts: 1, zipName: 'a.zip', zipBytes: 1, inZip: [], files, kpis: k, changes: null, schedule: { enabled: false } });
  assert.match(body.text, /오래된 값의 vCenter: vcenter-a/); assert.match(body.text, /비활성 vCenter\(vcenter-a2\)/);
});

test('⑪-3 N1 — 설정 파일을 못 읽는 동안 조회 503 · 저장 409 · 회차 건너뜀 · 원본 유지 · 판 표지가 다르면 서비스도 거절', async () => {
  const S = await setup();
  const f = path.join(TMP, 'asset-mail.json');
  const before = fs.readFileSync(f, 'utf8');
  const g0 = await call('GET', '/tools/asset-mail');
  assert.equal(S.saveAssetMailSettings({ enabled: true }, NOW, {}).code, 'settings-changed', '표지 없이 부르면 거절(서비스 함수 직접 — 재현 r11)');
  fs.renameSync(f, `${f}.away`); fs.mkdirSync(f);   // 읽기 오류(EISDIR)
  try {
    S._resetForTest();
    const g = await call('GET', '/tools/asset-mail');
    assert.equal(g.status, 503); assert.equal(g.body.code, 'settingsUnreadable'); assert.equal(g.body.settings, undefined, '기본값을 설정으로 내려보내지 않는다');
    const put = await call('PUT', '/tools/asset-mail', { rev: g0.body.rev, settings: { enabled: false } });
    assert.equal(put.status, 409); assert.equal(put.body.code, 'settings-unreadable');
    const r = await S.runAssetMail({ slot: NOW, manual: true, now: NOW });
    assert.equal(r.code, 'unreadable'); assert.equal(smtp.st.mails.length, 0);
    assert.ok(!fs.readdirSync(TMP).some((n) => n.startsWith('asset-mail.json.corrupt')), '읽기 오류는 손상본으로 옮기지 않는다');
  } finally { fs.rmdirSync(f); fs.renameSync(`${f}.away`, f); S._resetForTest(); }
  assert.equal(fs.readFileSync(f, 'utf8'), before, '원본 그대로');
  assert.equal((await call('GET', '/tools/asset-mail')).status, 200, '다시 읽히면 풀린다');
});

test('⑪-4 N2 · N3 — 법인 등록부를 못 읽으면 회차 건너뜀 · 내려받기 503 / 장비 등록부를 못 읽으면 그 시트는 \'못 읽음\'(자식 프로세스 — 새 설정 폴더)', async () => {
  const { execFileSync } = await import('node:child_process');
  const SRC = new URL('../src/', import.meta.url).pathname;
  const script = path.join(TMP, 'child-unreadable.mjs');
  fs.writeFileSync(script, `
import fs from 'node:fs'; import path from 'node:path';
const D = process.env.CONFIG_DIR; const SRC = ${JSON.stringify(SRC)}; const mode = process.argv[2];
const w = (n, v) => fs.writeFileSync(path.join(D, n), JSON.stringify(v));
if (mode === 'dc') fs.mkdirSync(path.join(D, 'datacenters.json')); else w('datacenters.json', { datacenters: [{ id: 'dcA', name: 'corp-seoul' }], assign: { vcA: 'dcA' } });
if (mode === 'dev') for (const n of ['storage-devices.json', 'sanswitch-devices.json', 'pdu-devices.json']) fs.mkdirSync(path.join(D, n));
w('mail.json', { enabled: false, smtp: { host: '' }, defaultTo: [], kinds: {} });
w('asset-mail.json', { contacts: [{ id: 'c1aaaaaa', scope: 'all', email: 'lead@corp.local' }], files: ${JSON.stringify(onlyFiles('storage', 'network', 'power'))} });
const { store } = await import(SRC + 'store.js');
store.snapshot = { source: 'live', generatedAt: new Date().toISOString(), vcenters: [{ id: 'vcA', name: 'vcenter-a', status: 'connected' }], hosts: [], vms: [{ id: 'vcA:vm-1', name: 'a', vcenterId: 'vcA' }], datastores: [] };
const S = await import(SRC + 'assetmail/service.js');
const out = {};
if (mode === 'dc') {
  out.run = await S.runAssetMail({ slot: Date.now(), manual: true });
  out.reg = S.assetMailStatus().registryError; out.plan = S.assetMailStatus().plan;
  out.zip = await S.buildCorpZip('dc:dcA', 'normal');
} else {
  const R = await import(SRC + 'assetmail/rules.js'); const B = await import(SRC + 'assetmail/build.js');
  const cs = S.corpState(); const corp = cs.corps.find((c) => c.id === 'dc:dcA');
  const ctx = await B.corpContext(corp, { snap: store.snapshot, settings: R.settingsOf(JSON.parse(fs.readFileSync(path.join(D, 'asset-mail.json'), 'utf8'))), assign: cs.assign });
  const built = await B.buildCorpFiles(ctx, ['normal']);
  out.files = built.editions.normal.map((f) => ({ k: f.key, s: f.state, n: f.note }));
}
console.log('@@' + JSON.stringify(out));
process.exit(0);
`);
  const runChild = (mode) => {
    const dir = fs.mkdtempSync(path.join(TMP, `child-${mode}-`));
    const out = execFileSync(process.execPath, ['--experimental-sqlite', script, mode], { env: { ...process.env, CONFIG_DIR: dir, ASSET_MAIL_XLSX_WORKER: '0' }, encoding: 'utf8', timeout: 120_000 });
    return JSON.parse(out.split('\n').find((l) => l.startsWith('@@')).slice(2));
  };
  const dc = runChild('dc');
  assert.equal(dc.run.state, 'skipped'); assert.equal(dc.run.code, 'registry', '법인 구조를 지어내 보내지 않는다(N2)');
  assert.ok(dc.reg, '상태에 등록부 오류 표지'); assert.equal(dc.plan, null, '계획을 지어내지 않는다');
  assert.equal(dc.zip.status, 503); assert.equal(dc.zip.code, 'registryUnreadable');
  const dev = runChild('dev');
  const st = Object.fromEntries(dev.files.map((f) => [f.k, f]));
  for (const k of ['storage', 'network', 'power']) {
    assert.notEqual(st[k].s, 'ok', `${k} — 등록부를 못 읽었는데 '정상'(N3): ${JSON.stringify(st[k])}`);
    assert.match(st[k].n, /등록부를 읽지 못했습니다/, k);
  }
});

test('⑪-5 N8 — 한도로 건너뛴 메일은 기다렸다 다시 보낸다 · 메일 꺼짐만 \'mail-off\' · 줄 선 자동 발송도 자리로 센다', async () => {
  const S = await setup();
  let t = 0; S._setSleepForTest(async () => { t += 30_000; });
  try {
    const seq = [{ ok: false, skipped: true, code: 'rate-limit', reason: '한도' }, { ok: true }]; let calls = 0;
    const r = await S.sendWithSlot({ subject: 'x' }, { manual: false, now: () => t, send: async () => seq[calls++], status: () => ({ rateLimitPerHour: 60, attemptsLastHour: 0, autoQueued: 0 }) });
    assert.equal(r.ok, true); assert.equal(calls, 2, '한도로 건너뛰면 다시 보낸다');
    let n = 0;
    const off = await S.sendWithSlot({}, { now: () => t, send: async () => { n++; return { ok: false, skipped: true, code: 'off', reason: '꺼짐' }; }, status: () => ({ rateLimitPerHour: 0 }) });
    assert.equal(off.code, 'off'); assert.equal(n, 1, '꺼짐은 다시 보내지 않는다');
    assert.equal(await S.waitForMailSlot({ status: () => ({ rateLimitPerHour: 12, attemptsLastHour: 1, autoQueued: 11 }), now: () => t, maxMs: 0 }), false, '줄 선 자동 발송(autoQueued)도 자리로 센다');
  } finally { S._setSleepForTest(null); }
  // 회차 — 메일이 꺼져 있으면 'mail-off' 로 멈춘다(한 통만 시도)
  writeJson('mail.json', { enabled: false, smtp: { host: '127.0.0.1', port: smtp.port, startTls: false, user: '', password: '', from: 'portal@corp.local' }, defaultTo: [], kinds: {}, rateLimitPerHour: 0 });
  (await import('../src/mail/settings.js')).invalidate();
  writeJson('asset-mail.json', { contacts: [{ id: 'c3aaaaaa', scope: 'all', email: 'lead@corp.local' }], files: ALL_OFF });
  S._resetForTest();
  const r = await S.runAssetMail({ slot: NOW, manual: true, now: NOW });
  assert.equal(r.code, 'mail-off'); assert.equal(smtp.st.mails.length, 0);
});

test('⑪-6 N9 — 다른 일이 도는 동안 온 예약 회차는 끝난 뒤 보낸다(30분이 지나도 \'놓침\' 이 아니다 · 바쁜 동안은 막힌 회차 표지만 남긴다)', async () => {
  const S = await setup();
  const { planDigestTick } = await import('../src/isidu/digestRules.js');
  const kst = new Date(Date.now() + 9 * 3600_000 + 3 * 60_000);
  const time = `${String(kst.getUTCHours()).padStart(2, '0')}:${String(kst.getUTCMinutes()).padStart(2, '0')}`;
  const sched = { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time, since: Date.now() };   // 방금 켰다(어제 회차는 기준 앞 — 놓친 회차가 없다)
  writeJson('asset-mail.json', { ...sched, files: ALL_OFF, contacts: [{ id: 'c3aaaaaa', scope: 'all', email: 'lead@corp.local' }] });
  S._resetForTest();
  const slot = planDigestTick({ digest: sched, state: {}, now: Date.now() + 4 * 60_000 }).slot;
  assert.ok(slot > S._bootAtForTest(), '전제: 기동 뒤의 회차');
  S._setBusyForTest(true);
  try {
    assert.equal((await S.assetMailTick(slot + 60_000)).action, 'busy');
    assert.equal((await S.assetMailTick(slot + 40 * 60_000)).action, 'busy', '30분이 지나도 놓침으로 적지 않는다');
    assert.equal(S.assetMailStatus().history.length, 0);
    assert.equal(S.assetMailStatus().lastSlot, null, '바쁜 동안 회차를 쓰지 않는다');
    assert.equal((S.assetMailStatus().blocked?.slot ?? null), slot, '바쁜 동안 본 회차를 막힌 회차로 남긴다');
    assert.equal(JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail-run-state.json'), 'utf8')).blocked.slot, slot, '진행 표지 파일에(재시작해도 사유를 안다)');
    assert.deepEqual(S.assetMailStatus(slot + 41 * 60_000).blocked, { slot, by: 'download', until: slot + S.LATE_BUSY_MAX_MS, outlook: 'wait' }, '화면 안내 — 막은 일 · 상한 · 끝나면 보냄(6회차 G2 · 8회차 전망)');
  } finally { S._setBusyForTest(false); }
  const t = await S.assetMailTick(slot + 41 * 60_000);
  assert.equal(t.action, 'send'); assert.equal(t.late, true); assert.equal(t.result.state, 'sent', JSON.stringify(t.result));
  const h = S.assetMailStatus().history;
  assert.ok(!h.some((x) => x.state === 'missed'), '놓침 기록 없음');
  assert.match(h[0].reason, /늦게 보냈습니다/);
  assert.equal(smtp.st.mails.length, 3, '법인 둘(서울 · 폴란드 — 전체 법인 담당자) + 요약');
  assert.equal((S.assetMailStatus().blocked?.slot ?? null), null, '보낸 회차의 표지는 지운다');
});

test('⑪-7 N10 · N11 — 같은 법인 vCenter 이름이 앞 40자에서 같아도 파일 이름은 유일 / 첨부에서 뺀 파일은 README 에도 \'크기 때문에 뺌\' · 지난 줄 수에서 뺀다', async () => {
  await setup();
  const B = await import('../src/assetmail/build.js');
  const S = await import('../src/assetmail/service.js');
  const long = 'vcsa.seoul-production-cluster.corp.example.com';
  const snap = { source: 'live', vcenters: [{ id: 'L1', name: `${long}-01` }, { id: 'L2', name: `${long}-02` }], hosts: [], vms: [{ id: 'L1:vm-1', name: 'l1', vcenterId: 'L1' }, { id: 'L2:vm-1', name: 'l2', vcenterId: 'L2' }], datastores: [] };
  const corp = { id: 'dc:dcL', name: 'corp-long', dcId: 'dcL', vcIds: ['L1', 'L2'] };
  const ctx = await B.corpContext(corp, { snap, now: NOW, settings: R.settingsOf({ vmLive: false, files: onlyFiles('vm') }), assign: { L1: 'dcL', L2: 'dcL' } });
  const built = await B.buildCorpFiles(ctx, ['normal']);
  const names = built.editions.normal.filter((f) => f.key === 'vm').map((f) => f.name);
  assert.equal(names.length, 2); assert.equal(new Set(names).size, 2, names.join(' · '));
  // N11 — 크기로 뺄 파일을 먼저 정하고 README 를 만든다
  const fake = (key, bytes) => ({ key, fileKey: key, name: `${key}.xlsx`, state: 'ok', rows: 5, buffer: Buffer.alloc(bytes, 1) });
  let seen = null;
  const pk = await S.packCorp({ id: 'dc:x', name: 'x' }, 'normal', [fake('vm', 400_000), fake('storage', 20_000)], { ymd: '20261207', limit: 300_000,
    readme: async (files) => { seen = files.map((f) => [f.key, f.state]); return { key: 'readme', fileKey: 'readme', name: '00_README_요약.xlsx', state: 'ok', buffer: Buffer.alloc(2000, 2) }; } });
  assert.deepEqual(seen, [['vm', 'oversize'], ['storage', 'ok']], 'README 는 뺀 파일을 알고 만든다');
  assert.deepEqual(pk.oversize, ['vm']); assert.deepEqual(pk.parts.map((p) => p.keys), [['readme', 'storage']]);
  assert.deepEqual(B.countsOf(pk.files), { storage: 5 }, '보내지 않은 파일의 줄 수는 지난 발송으로 남기지 않는다');
});

test('⑪-8 N12 — 회차 도중 재시작되면 다음 기동에 \'중단(재시작)\' 기록 · 마지막 발송 시각', async () => {
  const S = await setup();
  const at = NOW - 60_000;
  writeJson('asset-mail-state.json', { lastSlot: NOW - 120_000, history: [], marks: {}, counts: {} });
  // 진행 표지는 작은 별도 파일(반증 3회차 D8 — 메일마다 상태 파일 전체를 다시 쓰지 않는다)
  writeJson('asset-mail-run-state.json', { running: { slot: NOW - 120_000, kind: 'schedule', sent: 2, corps: 3, lastSentAt: at }, deferred: null });
  S._resetForTest();
  const st = S.assetMailStatus();
  assert.equal(st.history[0].state, 'aborted'); assert.equal(st.history[0].code, 'restart'); assert.equal(st.history[0].mails, 2);
  assert.equal(st.lastSentAt, at);
  assert.equal(JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail-run-state.json'), 'utf8')).running, null, '표지는 기록으로 바꾸고 지운다');
  assert.ok(!('running' in JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail-state.json'), 'utf8'))), '상태 파일에는 진행 표지를 싣지 않는다');
  S._resetForTest();
  assert.equal(S.assetMailStatus().history.filter((h) => h.code === 'restart').length, 1, '두 번 적지 않는다');
});

test('⑪-9 N13 — 워커로 보낼 때 줄 조각으로 나눈다 · 워커가 같은 엑셀을 만든다 / VM 칸의 MAC 가림', async () => {
  const B = await import('../src/assetmail/build.js');
  assert.equal(B.maskMacText('vmnic0(e1000) AA:bb:cc:dd:ee:0F @VM Network, vmnic1 aa-bb-cc-dd-ee-10 @x'), 'vmnic0(e1000) (MAC 가림) @VM Network, vmnic1 (MAC 가림) @x');
  assert.equal(B.maskMacText('수집 안 됨'), '수집 안 됨'); assert.equal(B.maskMacText(null), null);
  const T = await import('../src/assetmail/tableXlsx.js');
  const rows = Array.from({ length: 4500 }, (_, i) => [`r${i}`, i]);
  const msgs = [...T.specMessages({ sheets: [{ name: '큰 표', head: ['a', 'b'], rows }, { name: '작은 표', head: ['c'], rows: [['x']] }] })];
  assert.deepEqual(msgs.map((m) => (m.type === 'rows' ? `rows:${m.rows.length}` : m.type)), ['begin', 'sheet', `rows:${T.POST_ROWS}`, `rows:${T.POST_ROWS}`, 'rows:500', 'sheet', 'rows:1', 'build']);
  const prev = process.env.ASSET_MAIL_XLSX_WORKER;
  process.env.ASSET_MAIL_XLSX_WORKER = '1';
  try {
    const out = await T.renderTableWorkbook({ sheets: [{ name: '큰 표', head: ['a', 'b'], rows }] });
    assert.equal(out.mode, 'worker');
    const wb = await readXlsx(out.buffer);
    let n = 0; wb.getWorksheet('큰 표').eachRow(() => { n++; });
    assert.ok(n >= 4500, `줄 ${n}`);
    assert.equal(wb.getWorksheet('큰 표').getCell(`A${n}`).value, 'r4499', '마지막 줄까지');
  } finally { if (prev === undefined) delete process.env.ASSET_MAIL_XLSX_WORKER; else process.env.ASSET_MAIL_XLSX_WORKER = prev; }
});

test('⑪-10 라우트 — 담당자 CSV 읽기도 CSV 권한(data.csv) · 503 은 지속 표지(code) · 조회에 통합 관리자 주소 대신 도메인', async () => {
  await setup();
  const { api } = await import('../src/routes/api.js');
  const l = api.stack.find((x) => x.route && x.route.path === '/tools/asset-mail/contacts/parse');
  assert.ok(l.route.stack.some((x) => x.handle?.gate?.kind === 'perm' && x.handle.gate.arg.includes('data.csv')));
  const g = await call('GET', '/tools/asset-mail');
  assert.deepEqual(g.body.adminToDomains, ['corp.local']); assert.equal(g.body.adminTo, 1);
  assert.ok(!JSON.stringify(g.body.adminToDomains).includes('@'));
  const { persistent503Body } = await import('../src/util/persistent503.js');
  assert.ok(persistent503Body({ code: 'settingsUnreadable' }) && persistent503Body({ code: 'registryUnreadable' }), '503 표지가 지속 판정에 걸린다');
});

/* ── ⑫ 반증 3회차 회귀(D1~D10 — 재현 스크립트를 옮김) ─────────────────── */
async function dueSchedule(S) {
  const { planDigestTick } = await import('../src/isidu/digestRules.js');
  const kst = new Date(Date.now() + 9 * 3600_000 + 3 * 60_000);
  const time = `${String(kst.getUTCHours()).padStart(2, '0')}:${String(kst.getUTCMinutes()).padStart(2, '0')}`;
  const sched = { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time, since: Date.now() - 86_400_000 };
  writeJson('asset-mail.json', { ...sched, files: ALL_OFF, contacts: [{ id: 'c3aaaaaa', scope: 'all', email: 'lead@corp.local' }] });
  S._resetForTest();
  return { sched, slot: planDigestTick({ digest: sched, state: {}, now: Date.now() + 4 * 60_000 }).slot };
}

test('⑫-1 재설계(반증 4회차 E1 · E2 · E5 · 3회차 D1 · D3 · 5회차 F2) — 막힌 회차: 끄거나 바꾸면 안 보내고 기록 · 첫 수집 전 기다림 · 새 회차가 오면 놓침 · 회차 도중 재시작은 정확한 사유', async () => {
  let S = await setup();
  const { store } = await import('../src/store.js');
  // D1 · E5 · F2: 바쁜 사이 예약을 끄면(또는 요일 · 시각을 바꿔 since 가 옮겨지면) 끝난 뒤에도 보내지 않는다 — 그리고 조용히 버리지 않고 'schedule-changed' 로 적는다
  let { slot } = await dueSchedule(S);
  S._setBusyForTest(true);
  assert.equal((await S.assetMailTick(slot + 60_000)).action, 'busy');
  const cur = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail.json'), 'utf8'));
  writeJson('asset-mail.json', { ...cur, enabled: false, since: null });
  S._setBusyForTest(false);
  S._resetForTest();   // 설정 파일을 다시 읽는다(막힌 회차 표지는 진행 표지 파일에서 다시 읽힌다)
  const off = await S.assetMailTick(slot + 3 * 60_000);
  assert.equal(off.action, 'missed', JSON.stringify(off)); assert.equal(off.reason, 'schedule-changed');
  assert.equal(smtp.st.mails.length, 0, '끈 예약은 보내지 않는다');
  assert.equal(S.assetMailStatus().history[0].code, 'schedule-changed');
  assert.equal((S.assetMailStatus().blocked?.slot ?? null), null, '처리한 표지는 지운다');
  assert.equal((await S.assetMailTick(slot + 4 * 60_000)).action, 'none', '한 번만 적는다');
  // F2: '그 요일은 두고 다른 요일 하나 추가' — since 가 옮겨져 판정이 그 회차를 보지 않는다 → 같은 기록
  S = await setup();
  ({ slot } = await dueSchedule(S));
  S._setBusyForTest(true);
  await S.assetMailTick(slot + 60_000);
  const cur3 = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail.json'), 'utf8'));
  writeJson('asset-mail.json', { ...cur3, days: [0, 1, 2, 3, 4, 5, 6], time: cur3.time, since: slot + 20 * 60_000 });
  S._setBusyForTest(false); S._resetForTest();
  const add = await S.assetMailTick(slot + 41 * 60_000);
  assert.equal(add.reason, 'schedule-changed', JSON.stringify(add));
  assert.equal(S.assetMailStatus().lastSlot, slot, '그 회차를 처리한 것으로(다시 보지 않는다)');
  // E1: 늦은 회차라도 첫 수집 전이면 기다린다(회차를 쓰지 않는다) — 첫 수집이 끝나면 보낸다
  S = await setup();
  ({ slot } = await dueSchedule(S));
  S._setBusyForTest(true); await S.assetMailTick(slot + 60_000); S._setBusyForTest(false);
  const keep = store.snapshot;
  store.snapshot = { ...keep, initial: true };
  const w = await S.assetMailTick(slot + 36 * 60_000);
  assert.equal(w.action, 'wait-initial', JSON.stringify(w));
  assert.equal(S.assetMailStatus().lastSlot, null, '기다리는 동안 회차를 쓰지 않는다(잃지 않는다)');
  assert.equal((S.assetMailStatus().blocked?.slot ?? null), slot, '기다리는 동안 표지를 지우지 않는다');
  store.snapshot = keep;
  const go = await S.assetMailTick(slot + 37 * 60_000);
  assert.equal(go.action, 'send', JSON.stringify(go)); assert.equal(go.result.state, 'sent');
  // E2: 바쁜 사이 새 회차가 또 왔으면 앞 회차는 놓침('busy-late') — 몰아서 보내지 않고 두 번 보내지 않는다
  S = await setup();
  ({ slot } = await dueSchedule(S));
  const cur2 = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail.json'), 'utf8'));
  writeJson('asset-mail.json', { ...cur2, since: slot - 3 * 86_400_000 });
  S._resetForTest();
  S._setBusyForTest(true);
  for (const d of [2, 1, 0]) assert.equal((await S.assetMailTick(slot - d * 86_400_000 + 60_000)).action, 'busy');
  S._setBusyForTest(false);
  const t2 = await S.assetMailTick(slot + 61 * 60_000);
  assert.equal(t2.action, 'send', JSON.stringify(t2)); assert.equal(t2.slot, slot, '가장 최근 회차 하나만'); assert.equal(t2.late, true);
  assert.equal(smtp.st.mails.length, 3, '한 번만 보낸다(법인 둘 + 요약 — 오래된 회차를 따로 보내지 않는다)');
  const h2 = S.assetMailStatus().history;
  assert.deepEqual(h2.filter((x) => x.state === 'missed').map((x) => [x.code, x.slot]), [['busy-late', slot - 86_400_000], ['busy-late', slot - 2 * 86_400_000]], JSON.stringify(h2));
  assert.equal((await S.assetMailTick(slot + 62 * 60_000)).action, 'none', '다음 틱이 다시 보내지 않는다');
  // E2b: 앞의 회차를 바쁜 틱이 보지 못했으면(꺼져 있었다 등) 보통 놓침 — 세어서 한 줄로
  S = await setup();
  ({ slot } = await dueSchedule(S));
  writeJson('asset-mail.json', { ...cur2, since: slot - 3 * 86_400_000 });
  S._resetForTest();
  S._setBusyForTest(true); await S.assetMailTick(slot + 60_000); S._setBusyForTest(false);
  const t2b = await S.assetMailTick(slot + 61 * 60_000);
  assert.equal(t2b.action, 'send', JSON.stringify(t2b));
  assert.ok(S.assetMailStatus().history.some((x) => x.state === 'missed' && x.count === 2 && x.slot === null), '앞의 놓친 회차 둘은 한 줄로');
  // D3 · F4: 이전 프로세스가 바빠서(회차 · 내려받기) 막힌 회차를 남기고 끊겼다 — '포탈이 꺼져 있던 회차' 가 아니라 정확한 사유
  S = await setup();
  ({ slot } = await dueSchedule(S));
  const boot0 = S._bootAtForTest();
  writeJson('asset-mail-run-state.json', { running: null, blocked: { slot, at: slot + 60_000, boot: boot0 - 1, by: 'download' } });   // 내려받기 중이었다(진행 표지 없음)
  S._resetForTest();
  S._setBootAtForTest(slot + 45 * 60_000);   // 회차 뒤에 다시 켜졌다
  try {
    const t3 = await S.assetMailTick(slot + 50 * 60_000);
    assert.equal(t3.action, 'missed'); assert.equal(t3.reason, 'busy-restart', JSON.stringify(t3));
    assert.match(S.assetMailStatus().history[0].reason, /다른 회차 · 내려받기가 돌던 중 포탈이 재시작돼.*막은 일: 압축 파일 내려받기/);
    assert.equal(smtp.st.mails.length, 0);
  } finally { S._setBootAtForTest(boot0); }
});

test('⑫-2 D2 · D4 · D6 — 수동 법인 지정 베어메탈 · 전력 장비 이름(등록 host = FQDN) · 비활성 vCenter README 문구', async () => {
  const { execFileSync } = await import('node:child_process');
  const SRC = new URL('../src/', import.meta.url).pathname;
  const script = path.join(TMP, 'child-r3.mjs');
  fs.writeFileSync(script, `
import fs from 'node:fs'; import path from 'node:path';
const D = process.env.CONFIG_DIR; const SRC = ${JSON.stringify(SRC)};
const w = (n, v) => fs.writeFileSync(path.join(D, n), JSON.stringify(v));
w('datacenters.json', { datacenters: [{ id: 'dcA', name: 'corp-seoul' }], assign: { vcA: 'dcA', vcA2: 'dcA' } });
w('idrac.json', { servers: [{ id: 'bmx', host: '10.7.7.8', name: 'bm-assigned-01', username: 'root', password: 'pw', serviceTag: 'XTAG9', enabled: true }] });
w('fleet-assign.json', { assign: { xtag9: 'vcA' } });
w('storage-devices.json', { version: 1, devices: [{ id: 'st1', type: 'unity', name: 'stor01.mgmt.corp.local', host: 'stor01.mgmt.corp.local', username: 'a', password: 'p', datacenterId: 'dcA', enabled: true }] });
w('mail.json', { enabled: false, smtp: { host: '' }, defaultTo: [], kinds: {} });
const { store } = await import(SRC + 'store.js');
store.snapshot = { source: 'live', generatedAt: new Date().toISOString(), vcenters: [{ id: 'vcA', name: 'vcenter-a', status: 'connected' }, { id: 'vcA2', name: 'vcenter-a2', status: 'disabled' }],
  hosts: [{ id: 'vcA:h1', name: 'esx-a1', vcenterId: 'vcA', serviceTag: 'TAGA1', connectionState: 'CONNECTED' }], vms: [{ id: 'vcA:vm-1', name: 'a', vcenterId: 'vcA' }], datastores: [] };
const ST = await import(SRC + 'storage/store.js');
ST.putSnapshot({ deviceId: 'st1', ok: true, collectedAt: Date.now() - 60_000, capacity: { totalBytes: 1e13, usedBytes: 5e12, pct: 50 }, extra: { power: { watts: 777, at: Date.now() - 60_000, source: 'psu' } } });
const S = await import(SRC + 'assetmail/service.js'); const B = await import(SRC + 'assetmail/build.js'); const R = await import(SRC + 'assetmail/rules.js');
const cs = S.corpState(); const corp = cs.corps.find((c) => c.id === 'dc:dcA');
const ctx = await B.corpContext(corp, { snap: store.snapshot, settings: R.settingsOf({ vmLive: false, files: { vm: false, host: false, gpu: false, network: false, ipLedger: false, ipScan: false, backup: false, checks: false, changes: false } }), assign: cs.assign });
const built = await B.buildCorpFiles(ctx, ['normal']);
const { default: ExcelJS } = await import(SRC + '../node_modules/exceljs/excel.js');
const text = async (buf) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); const o = []; wb.eachSheet((ws) => ws.eachRow((r) => o.push(ws.name + ': ' + r.values.slice(1).map((v) => (v && typeof v === 'object' ? v.text ?? '' : v)).join(' | ')))); return o.join('\\n'); };
const out = { kpi: built.kpis.normal };
for (const f of built.editions.normal) if (f.buffer) out[f.key] = await text(f.buffer);
out.readme = await text((await built.readme('normal', built.editions.normal)).buffer);
console.log('@@' + JSON.stringify(out));
process.exit(0);
`);
  const dir = fs.mkdtempSync(path.join(TMP, 'child-r3-'));
  const raw = execFileSync(process.execPath, ['--experimental-sqlite', script], { env: { ...process.env, CONFIG_DIR: dir, ASSET_MAIL_XLSX_WORKER: '0' }, encoding: 'utf8', timeout: 120_000 });
  const o = JSON.parse(raw.split('\n').find((l) => l.startsWith('@@')).slice(2));
  assert.match(o.phys, /bm-assigned-01/, 'D2: 통합 서버 인벤토리 수동 지정(fleet-assign)으로만 귀속된 베어메탈도 그 법인');
  assert.equal(o.kpi.bareMetal, 1);
  assert.ok(!o.power.includes('stor01.mgmt.corp.local'), `D4: 12 전력도 등록 host 와 같은 이름을 가린다 — ${o.power.split('\n').filter((l) => /스토리지/.test(l)).join(' / ')}`);
  assert.match(o.power, /\(이름 가림\) \| 777/);
  assert.ok(!o.storage.includes('stor01.mgmt.corp.local'));
  assert.match(o.readme, /비활성\(뺌\).*물리 서버\(03\) · 장비 전력\(12\)은 실재하는 장비라 넣었습니다/, 'D6: README 가 무엇을 빼고 무엇을 넣었는지 밝힌다');
});

test('⑫-3 D5 · D7 · D8 — 오래된 값은 인벤토리 파일마다 같은 표시 · 요약 메일도 셈 / 상태 파일을 못 읽으면 지금 보내기 거절 / 진행 표지는 작은 파일', async () => {
  let S = await setup();
  const B = await import('../src/assetmail/build.js');
  const snap = fixture();
  snap.vcenters = [{ ...snap.vcenters[0], status: 'unreachable', stale: true, staleSince: NOW - 86_400_000 }, snap.vcenters[1], snap.vcenters[2]];
  const { built } = await builtFor('dc:dcA', { snap: { source: 'live', ...snap }, settings: { vmLive: false, files: onlyFiles('vm', 'storage', 'backup') }, editions: ['normal'] });
  const st = Object.fromEntries(built.editions.normal.map((f) => [f.fileKey, f.state]));
  assert.equal(st['vm@vcA'], 'stale'); assert.equal(st['vm@vcA2'], 'ok');
  assert.equal(st.storage, 'stale', '데이터스토어(vCenter 인벤토리)가 섞인 05 도 오래된 값');
  assert.notEqual(st.backup, 'partial', `09 는 오래된 값 때문에 '일부 못 읽음' 이 아니다: ${st.backup}`);
  assert.equal(B.MADE_STATES.includes('stale'), true);
  const M = await import('../src/assetmail/mailHtml.js');
  const sum = M.renderSummaryMail({ at: NOW, dateLabel: 'x', corps: [{ name: 'corp-seoul', vms: 2, hosts: 2, mails: 1, failed: 0, files: built.editions.normal.map((f) => ({ key: f.fileKey, state: f.state })) }], schedule: { enabled: false } });
  const made = built.editions.normal.filter((f) => ['ok', 'partial', 'stale'].includes(f.state)).length;
  const bad = built.editions.normal.filter((f) => M.BAD_STATES.includes(f.state)).length;
  assert.match(sum.text, new RegExp(`파일 ${made} · 못 읽었거나 뺀 자료 · 오래된 값 ${bad}`), sum.text);
  // D7: 상태 · 진행 표지 파일 읽기 오류 동안 지금 보내기는 시작하지 않는다(예전: 202 '시작' 뒤 아무것도 안 함)
  const rf = path.join(TMP, 'asset-mail-run-state.json');
  try { fs.rmSync(rf, { force: true }); } catch { /* */ }
  fs.mkdirSync(rf);
  try {
    S._resetForTest();
    const r = S.startAssetMailNow('tester');
    assert.equal(r.ok, false); assert.equal(r.state, 'state-unreadable');
    const viaRoute = await call('POST', '/tools/asset-mail/send', {});
    assert.equal(viaRoute.status, 409); assert.equal(viaRoute.body.code, 'state-unreadable');
  } finally { fs.rmdirSync(rf); S._resetForTest(); }
  // D8: 메일마다 쓰는 것은 진행 표지 파일(작다) — 상태 파일(지난 발송 표식)은 메일마다 다시 쓰지 않는다
  S = await setup();
  const stf = path.join(TMP, 'asset-mail-state.json');
  let stateWrites = 0; let runWrites = 0;
  const orig = fs.renameSync;
  fs.renameSync = function (a, b) { if (String(b) === stf) stateWrites++; if (String(b) === rf) runWrites++; return orig.apply(this, arguments); };
  try {
    writeJson('asset-mail.json', { contacts: [{ id: 'c3aaaaaa', scope: 'all', email: 'lead@corp.local' }, { id: 'c4aaaaaa', scope: 'all', email: 'boss@corp.local', edition: 'admin' }], files: ALL_OFF });
    S._resetForTest();
    const r = await S.runAssetMail({ slot: NOW, manual: true, now: NOW });
    assert.equal(r.mails, 5, JSON.stringify(r));   // 법인 둘 × 판본 둘 + 요약
  } finally { fs.renameSync = orig; }
  assert.ok(runWrites >= 5, `진행 표지는 메일마다: ${runWrites}`);
  assert.ok(stateWrites <= 4, `상태 파일은 법인마다 · 끝에만(메일마다 아님): ${stateWrites}`);
  assert.ok(fs.statSync(rf).size < 400, `진행 표지 파일은 작다: ${fs.statSync(rf).size}B`);
});

test('⑫-4 D10 · 추정 — 받는 사람 수는 서버 판정(통합 관리자 = 전체 법인 일반 담당자) · CSV 는 화면의 허용 도메인 · 워커는 순서가 어긋나면 오류 · 묶기는 실제 README 크기', async () => {
  const S = await setup();
  // D10: 통합 관리자(ops@)가 전체 법인 일반 담당자이기도 하면 일반 판본에서 빠진다 — 화면은 주소를 모르므로 서버가 센다
  const settings = { includeAdmin: true, contacts: [{ id: 'c1xxxxxx', scope: 'all', email: 'ops@corp.local', edition: 'normal' }] };
  const p = await call('POST', '/tools/asset-mail/plan', { settings });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  const RR = await import('../src/assetmail/rules.js');
  const srv = RR.planDeliveries(RR.settingsOf(settings), S.corpState().corps, ['ops@corp.local']);
  assert.deepEqual([p.body.corps, p.body.mails, p.body.summary], [srv.corps.length, RR.plannedMailCount(srv), 1]);
  assert.equal(p.body.mails, 2 + 1, '법인 둘 × 관리자 판본만(일반은 같은 사람이라 빠짐) + 요약');
  assert.ok(!JSON.stringify(p.body).includes('@'), '주소를 돌려주지 않는다');
  // 통합 관리자를 실제로 넣는다 — 법인 담당자만 있어도 통합 관리자(관리자 판본)는 모든 법인 + 요약을 받는다
  const p2 = await call('POST', '/tools/asset-mail/plan', { settings: { includeAdmin: true, contacts: [{ id: 'c2xxxxxx', scope: 'corp', corpId: 'dc:dcA', email: 'a@corp.local' }] } });
  assert.deepEqual([p2.body.corps, p2.body.mails, p2.body.summary], [2, 2 + 1 + 1, 1], '서울(관리자 + 일반) · 폴란드(관리자) · 요약');
  // CSV 읽기 — 화면이 보낸 허용 도메인으로 판정
  const csv = '묶음,메일\n전체 법인,x@other.com\n';
  assert.equal((await call('POST', '/tools/asset-mail/contacts/parse', { text: csv, allowDomains: ['corp.local'] })).status, 400, '화면 칸의 도메인 밖');
  assert.equal((await call('POST', '/tools/asset-mail/contacts/parse', { text: csv, allowDomains: [] })).status, 200);
  // 워커 순서 방어 — begin 없이 rows → build 는 빈 엑셀이 아니라 오류
  const { Worker } = await import('node:worker_threads');
  const w = new Worker(new URL('../src/assetmail/tableXlsxWorker.js', import.meta.url));
  const msg = await new Promise((resolve) => { w.on('message', (m) => { if (m.type === 'ready') { w.postMessage({ type: 'rows', rows: [['x']] }); w.postMessage({ type: 'build' }); } else resolve(m); }); });
  await w.terminate();
  assert.equal(msg.type, 'error'); assert.match(msg.message, /순서가 어긋났습니다/);
  // 묶기 — README 몫은 실제 크기: 상한 바로 아래 파일은 빼지 않는다
  const fake = (key, bytes) => ({ key, fileKey: key, name: `${key}.xlsx`, state: 'ok', rows: 1, buffer: Buffer.alloc(bytes, 1) });
  const pk = await S.packCorp({ id: 'dc:x', name: 'x' }, 'normal', [fake('vm', 290_000)], { ymd: '20261207', limit: 300_000,
    readme: async () => ({ key: 'readme', fileKey: 'readme', name: '00_README_요약.xlsx', state: 'ok', buffer: Buffer.alloc(5_000, 2) }) });
  assert.deepEqual(pk.oversize, [], '290KB + README 5KB < 300KB — 빼지 않는다(예전: 고정 여유 96KB 로 뺐다)');
});

/* ── ⑬ 반증 4회차 회귀(E3 · E4 · E6 · 추정) ───────────────────────────── */
test('⑬-1 E3 · E6 — 받는 사람 세기는 감사 기록에 쌓지 않고(읽기성 POST) · 쓰기 범위만 줄인 관리자도 쓴다', async () => {
  const { auditSkipped } = await import('../src/audit.js');
  assert.equal(auditSkipped('POST', '/tools/asset-mail/plan'), true, 'E3: 칸을 고칠 때마다 부르는 읽기 — 감사 기록을 밀어내지 않게');
  assert.equal(auditSkipped('POST', '/tools/asset-mail/send'), false, '보내기는 감사 대상');
  assert.equal(auditSkipped('PUT', '/tools/asset-mail'), false);
  const { api } = await import('../src/routes/api.js');
  const l = api.stack.find((x) => x.route && x.route.path === '/tools/asset-mail/plan');
  assert.ok(l.route.stack.some((x) => x.handle?.gate?.kind === 'fullScope' && x.handle.gate.readPost === true), 'E6: 읽기성 POST 는 조회 범위만');
  await setup();
  const writeNarrow = { username: 'w', role: 'admin', scope: { writeVcenters: ['vcA'] } };
  const r = await call('POST', '/tools/asset-mail/plan', { settings: { contacts: [] } }, writeNarrow);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await call('POST', '/tools/asset-mail/plan', { settings: {} }, { username: 'sc', role: 'admin', scope: { vcenters: ['vcA'] } })).status, 403, '조회 범위 계정은 그대로 403');
  assert.equal((await call('POST', '/tools/asset-mail/send', {}, writeNarrow)).status, 403, '보내기는 쓰기 전체 범위');
});

test('⑬-2 E4 — 베어메탈의 법인은 등록부 명시 칸 → 통합 서버 인벤토리 수동 지정 → 서비스태그로 찾은 ESXi 순(수동 지정이 옛 호스트 법인보다 먼저)', async () => {
  const { execFileSync } = await import('node:child_process');
  const SRC = new URL('../src/', import.meta.url).pathname;
  const script = path.join(TMP, 'child-r4.mjs');
  fs.writeFileSync(script, `
import fs from 'node:fs'; import path from 'node:path';
const D = process.env.CONFIG_DIR; const SRC = ${JSON.stringify(SRC)};
const w = (n, v) => fs.writeFileSync(path.join(D, n), JSON.stringify(v));
w('datacenters.json', { datacenters: [{ id: 'dcA', name: 'corp-seoul' }, { id: 'dcB', name: 'corp-poland' }], assign: { vcA: 'dcA', vcB: 'dcB' } });
w('idrac.json', { servers: [{ id: 'reuse', host: '10.7.7.9', name: 'ex-esx-a1-now-bm', username: 'root', password: 'pw', serviceTag: 'TAGA1', enabled: true }] });
w('fleet-assign.json', { assign: { taga1: 'vcB' } });
w('fleet-tags.json', { tags: { taga1: 'baremetal' } });
w('mail.json', { enabled: false, smtp: { host: '' }, defaultTo: [], kinds: {} });
const { store } = await import(SRC + 'store.js');
store.snapshot = { source: 'live', generatedAt: new Date().toISOString(), vcenters: [{ id: 'vcA', name: 'vcenter-a', status: 'connected' }, { id: 'vcB', name: 'vcenter-b', status: 'connected' }],
  hosts: [{ id: 'vcA:h1', name: 'esx-a1', vcenterId: 'vcA', serviceTag: 'TAGA1', connectionState: 'CONNECTED' }, { id: 'vcB:h1', name: 'esx-b1', vcenterId: 'vcB', serviceTag: 'TAGB1', connectionState: 'CONNECTED' }],
  vms: [{ id: 'vcA:vm-1', name: 'a', vcenterId: 'vcA' }, { id: 'vcB:vm-1', name: 'b', vcenterId: 'vcB' }], datastores: [] };
const S = await import(SRC + 'assetmail/service.js'); const B = await import(SRC + 'assetmail/build.js'); const R = await import(SRC + 'assetmail/rules.js');
const cs = S.corpState();
const out = {};
for (const id of ['dc:dcA', 'dc:dcB']) {
  const ctx = await B.corpContext(cs.corps.find((c) => c.id === id), { snap: store.snapshot, settings: R.settingsOf({ vmLive: false, files: Object.fromEntries(R.FILE_KEYS.filter((k) => !['readme', 'phys'].includes(k)).map((k) => [k, false])) }), assign: cs.assign });
  const built = await B.buildCorpFiles(ctx, ['normal']);
  out[id] = built.kpis.normal.bareMetal;
}
console.log('@@' + JSON.stringify(out));
process.exit(0);
`);
  const dir = fs.mkdtempSync(path.join(TMP, 'child-r4-'));
  const raw = execFileSync(process.execPath, ['--experimental-sqlite', script], { env: { ...process.env, CONFIG_DIR: dir, ASSET_MAIL_XLSX_WORKER: '0' }, encoding: 'utf8', timeout: 120_000 });
  const o = JSON.parse(raw.split('\n').find((l) => l.startsWith('@@')).slice(2));
  assert.deepEqual(o, { 'dc:dcA': 0, 'dc:dcB': 1 }, '수동으로 법인 B 에 지정한 베어메탈은 옛 호스트(vcA)의 법인 A 가 아니라 법인 B 에');
});

test('⑬-3 추정 — 회차 도중 재시작 기록은 진행 표지가 다시 읽혀도 한 번 · 놓침 사유 코드는 웹과 1:1(웹 시험)', async () => {
  const S = await setup();
  const run = { running: { slot: NOW - 120_000, kind: 'schedule', sent: 1, corps: 2, startedAt: NOW - 120_000 } };
  writeJson('asset-mail-run-state.json', run);
  S._resetForTest(); S.assetMailStatus();
  writeJson('asset-mail-run-state.json', run);   // 진행 표지 파일 쓰기만 실패한 것처럼 같은 표지가 다시 남았다
  S._resetForTest();
  assert.equal(S.assetMailStatus().history.filter((h) => h.code === 'restart').length, 1, '같은 회차(startedAt)는 한 번만');
});

/* ── ⑭ 반증 5회차 회귀(F1~F5 — 막힌 회차의 근거는 바쁜 동안 틱이 본 것 하나) ─────────────── */
test('⑭-1 blockedDecision(순수) — 같은 프로세스 · 12시간 안 = 보냄 · 재시작 = busy-restart · 12시간 넘음 · 다음 회차 = busy-late · 판정이 안 봄 = schedule-changed', async () => {
  const { blockedDecision, LATE_BUSY_MAX_MS } = await import('../src/assetmail/service.js');
  const H = 3600_000; const S0 = 1_800_000_000_000; const B = 1_700_000_000_000;
  const b = { slot: S0, at: S0 + 60_000, boot: B };
  const o = (now, extra = {}) => ({ lastSlot: null, now, bootAt: B, ...extra });
  assert.equal(blockedDecision(null, { action: 'none' }, o(S0)), null);
  assert.deepEqual(blockedDecision(b, { action: 'send', slot: S0 }, o(S0 + 10 * 60_000)), { act: 'send' }, '유예 안에 끝남');
  assert.deepEqual(blockedDecision(b, { action: 'missed', slot: S0, count: 1 }, o(S0 + 11 * H)), { act: 'send' }, '12시간 안');
  assert.equal(blockedDecision(b, { action: 'missed', slot: S0, count: 1 }, o(S0 + LATE_BUSY_MAX_MS + 1)).code, 'busy-late', 'F5 — 12시간 넘음은 late 가 아니다');
  assert.equal(blockedDecision(b, { action: 'missed', slot: S0, count: 1 }, o(S0 + H, { bootAt: B + 5 })).code, 'busy-restart', '막힌 채로 프로세스가 끝났다');
  const sup = blockedDecision(b, { action: 'send', slot: S0 + 24 * H }, o(S0 + 24 * H + 60_000));
  assert.deepEqual(sup, { act: 'missed', code: 'busy-late', recompute: true }, '다음 회차가 먼저 왔다');
  assert.equal(blockedDecision(b, { action: 'missed', slot: S0 + 72 * H, count: 3 }, o(S0 + 73 * H, { bootAt: B + 5 })).code, 'busy-restart', '재시작 뒤 다음 회차들이 지났다 — 막힌 회차만 busy-restart');
  assert.deepEqual(blockedDecision(b, { action: 'none' }, o(S0 + H)), { act: 'missed', code: 'schedule-changed', recompute: false }, 'F2');
  assert.deepEqual(blockedDecision(b, { action: 'none' }, o(S0 + H, { lastSlot: S0 })), { act: 'drop' }, '이미 처리한 회차');
  assert.equal(blockedDecision(b, { action: 'none' }, o(S0 - H)), null, '시계가 뒤로 갔다 — 그 회차 시각이 다시 올 때까지 둔다');
  assert.equal(blockedDecision(b, { action: 'rebase', lastSlot: S0 }, o(S0 + H)), null, '시계 역행 판정이 먼저');
});

test('⑭-2 F1 — 상태 파일 읽기 오류 중의 바쁜 일은 근거가 아니다(회복 뒤 \'늦게 확인\' 놓침 — 늦게 보내지 않는다) · F5 — 12시간 넘게 바빴으면 \'busy-late\'', async () => {
  let S = await setup();
  let { slot } = await dueSchedule(S);
  const RUN = path.join(TMP, 'asset-mail-run-state.json');
  fs.mkdirSync(RUN, { recursive: true });   // 진행 표지 파일을 못 읽는다(EISDIR)
  S._resetForTest();
  S._setBusyForTest(true);
  try {
    assert.equal((await S.assetMailTick(slot + 60_000)).action, 'state-unreadable');
  } finally { S._setBusyForTest(false); }
  fs.rmSync(RUN, { recursive: true });
  const { _setJsonFileLoadClockForTest } = await import('../src/util/jsonFileLoad.js');
  _setJsonFileLoadClockForTest(() => Date.now() + 60_000);   // 다시 읽기 간격(30초)을 지난 것으로 — 메모리(바쁜 구간 기억)는 지우지 않는다
  let t;
  try { t = await S.assetMailTick(slot + 60 * 60_000); } finally { _setJsonFileLoadClockForTest(null); }
  assert.equal(t.action, 'missed', JSON.stringify(t)); assert.equal(t.reason, 'late');
  assert.equal(smtp.st.mails.length, 0);
  // 바쁜 일이 회차 전에 끝났다(바쁜 틱이 그 회차를 보지 못했다) — 근거 없음 · 보통 판정(제때 보냄)
  S = await setup();
  ({ slot } = await dueSchedule(S));
  S._setBusyForTest(true); assert.equal((await S.assetMailTick(slot - 60_000)).action, 'busy'); S._setBusyForTest(false);
  assert.equal((S.assetMailStatus().blocked?.slot ?? null), null, '회차 전의 바쁜 틱은 아무것도 남기지 않는다');
  const ok = await S.assetMailTick(slot + 60_000);
  assert.equal(ok.action, 'send'); assert.equal(ok.late, undefined);
  // F5: 13시간 바빴다 — 사유는 'busy-late'(30분 넘게 늦게 확인 'late' 가 아니다)
  S = await setup();
  ({ slot } = await dueSchedule(S));
  S._setBusyForTest(true); await S.assetMailTick(slot + 60_000); S._setBusyForTest(false);
  const t5 = await S.assetMailTick(slot + 13 * 3600_000);
  assert.equal(t5.action, 'missed'); assert.equal(t5.reason, 'busy-late', JSON.stringify(t5));
  assert.match(S.assetMailStatus().history[0].reason, /12시간 넘게/);
  assert.equal(smtp.st.mails.length, 0);
});

test('⑭-3 F3 — 회차 도중 끊긴 뒤 오래 꺼져 있었으면 그 사이 회차는 \'down\'(진행 표지만으로 busy-restart 로 적지 않는다)', async () => {
  const S = await setup();
  const { slot } = await dueSchedule(S);
  const cur = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail.json'), 'utf8'));
  writeJson('asset-mail.json', { ...cur, since: slot - 4 * 86_400_000 });
  writeJson('asset-mail-run-state.json', { running: { slot: slot - 3 * 86_400_000 - 120_000, kind: 'manual', sent: 0, corps: 2, startedAt: slot - 3 * 86_400_000 - 120_000 }, blocked: null });
  S._resetForTest();
  const boot0 = S._bootAtForTest();
  S._setBootAtForTest(slot + 45 * 60_000);
  try {
    const t = await S.assetMailTick(slot + 50 * 60_000);
    assert.equal(t.action, 'missed'); assert.equal(t.reason, 'down', JSON.stringify(t));
    const h = S.assetMailStatus().history;
    assert.ok(h.some((x) => x.code === 'restart'), '끊긴 회차는 \'중단(재시작)\' 기록으로');
    assert.ok(!h.some((x) => x.code === 'busy-restart'));
  } finally { S._setBootAtForTest(boot0); }
  // 이전 프로세스가 막힌 회차(어제)를 남기고 끊겼고 오늘 회차도 꺼진 동안 지났다 — 어제는 busy-restart · 오늘은 보통 판정('down')으로 따로
  const S2 = await setup();
  const { slot: s2 } = await dueSchedule(S2);
  const cur2 = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail.json'), 'utf8'));
  writeJson('asset-mail.json', { ...cur2, since: s2 - 2 * 86_400_000 });
  writeJson('asset-mail-run-state.json', { running: null, blocked: { slot: s2 - 86_400_000, at: s2 - 86_400_000 + 60_000, boot: boot0 - 1 } });
  S2._resetForTest();
  S2._setBootAtForTest(s2 + 45 * 60_000);
  try {
    const t2 = await S2.assetMailTick(s2 + 50 * 60_000);
    assert.equal(t2.action, 'missed'); assert.equal(t2.reason, 'down', JSON.stringify(t2));
    const h2 = S2.assetMailStatus().history.filter((x) => x.state === 'missed').map((x) => [x.code, x.slot]);
    assert.deepEqual(h2, [['down', s2], ['busy-restart', s2 - 86_400_000]], JSON.stringify(h2));
  } finally { S2._setBootAtForTest(boot0); }
});

/* ── ⑮ 반증 6회차 회귀(G1 · R1~R3) ─────────────────────────────────── */
const kstHm = (ms) => { const d = new Date(ms + 9 * 3600_000); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
test('⑮-1 G1 — 이전 프로세스가 남긴 표지라도 이 프로세스가 바빠서 다시 막은 회차는 늦게 보낸다(\'재시작\' 으로 버리지 않는다)', async () => {
  const S = await setup();
  const { slot } = await dueSchedule(S);
  const boot0 = S._bootAtForTest();
  writeJson('asset-mail-run-state.json', { running: null, blocked: { slot, at: slot + 60_000, boot: boot0 - 1, by: 'run' } });
  S._resetForTest();
  S._setBootAtForTest(slot + 10 * 60_000);   // 유예 안에 다시 켜졌다
  try {
    S._setBusyForTest(true);
    assert.equal((await S.assetMailTick(slot + 15 * 60_000)).action, 'busy');
    assert.equal(JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail-run-state.json'), 'utf8')).blocked.boot, slot + 10 * 60_000, '표지를 이 프로세스로 고쳐 쓴다');
    S._setBusyForTest(false);
    const t = await S.assetMailTick(slot + 60 * 60_000);
    assert.equal(t.action, 'send', JSON.stringify(t)); assert.equal(t.late, true);
  } finally { S._setBootAtForTest(boot0); S._setBusyForTest(false); }
});

test('⑮-2 R2 — 바쁜 사이 시각을 뒤로 옮겨 저장하면 옛 회차는 \'schedule-changed\'(busy-late 가 아니다) · 새 시각 회차는 한 번 보낸다', async () => {
  const S = await setup();
  const { slot } = await dueSchedule(S);
  S._setBusyForTest(true);
  await S.assetMailTick(slot + 60_000);
  const cur = JSON.parse(fs.readFileSync(path.join(TMP, 'asset-mail.json'), 'utf8'));
  writeJson('asset-mail.json', { ...cur, time: kstHm(slot + 20 * 60_000), since: slot + 10 * 60_000 });
  S._resetForTest(); S._setBusyForTest(true);   // 설정을 다시 읽는다(바쁨은 그대로)
  assert.equal((await S.assetMailTick(slot + 21 * 60_000)).action, 'busy');
  S._setBusyForTest(false);
  const t = await S.assetMailTick(slot + 22 * 60_000);
  assert.equal(t.action, 'send', JSON.stringify(t)); assert.equal(t.slot, slot + 20 * 60_000);
  const missed = S.assetMailStatus().history.filter((x) => x.state === 'missed').map((x) => [x.code, x.slot]);
  assert.deepEqual(missed, [['schedule-changed', slot]], JSON.stringify(missed));
  assert.equal(smtp.st.mails.length, 3, '새 시각 회차 한 번');
});

test('⑮-3 R3 — 재시작 뒤 유예 안에 떴지만 첫 수집을 기다리다 넘긴 회차는 \'initial\'(busy-restart · down 이 아니다)', async () => {
  const { store } = await import('../src/store.js');
  for (const withBlocked of [true, false]) {
    const S = await setup();
    const { slot } = await dueSchedule(S);
    const boot0 = S._bootAtForTest();
    if (withBlocked) writeJson('asset-mail-run-state.json', { running: null, blocked: { slot, at: slot + 60_000, boot: boot0 - 1, by: 'download' } });
    S._resetForTest();
    S._setBootAtForTest(slot + 5 * 60_000);
    const keep = store.snapshot;
    store.snapshot = { ...keep, initial: true };
    try {
      if (withBlocked) assert.equal(S.assetMailStatus(slot + 6 * 60_000).blocked.outlook, 'initial', '9회차 K1 — 전망도 첫 수집 대기');
      assert.equal((await S.assetMailTick(slot + 6 * 60_000)).action, 'wait-initial');
      store.snapshot = keep;   // 첫 수집이 유예 뒤에 끝났다
      const v = S.assetMailStatus(slot + 40 * 60_000).blocked;
      if (withBlocked) assert.deepEqual([v.outlook, v.code], ['miss', 'initial'], `전망도 같은 사유: ${JSON.stringify(v)}`); else assert.equal(v, null);
      const t = await S.assetMailTick(slot + 40 * 60_000);
      assert.equal(t.action, 'missed', JSON.stringify(t)); assert.equal(t.reason, 'initial', `${withBlocked}: ${JSON.stringify(t)}`);
      assert.match(S.assetMailStatus().history[0].reason, /첫 수집이 끝나기를 기다리다/);
      assert.equal(smtp.st.mails.length, 0);
    } finally { store.snapshot = keep; S._setBootAtForTest(boot0); }
  }
});

test('⑮-4 H1 · H2 · J1~J4(8회차 재설계) — 막힌 회차 전망은 틱과 같은 판정(blockedOutlook): 바쁨 · 재시작 · 시계 · 엣지 조합이 실제 틱 결과와 같다', async () => {
  const { blockedOutlook, LATE_BUSY_MAX_MS } = await import('../src/assetmail/service.js');
  const H = 3600_000; const S0 = 1_800_000_000_000; const B = 1_700_000_000_000; const OLD = B - 5;
  const mine = { slot: S0, at: S0 + 60_000, boot: B, by: 'download' };
  const old = { ...mine, boot: OLD };
  const o = (now, extra = {}) => ({ busy: false, lastSlot: null, now, bootAt: B, ...extra });
  const send = { action: 'send', slot: S0 }; const late = { action: 'missed', slot: S0, count: 1 };
  assert.deepEqual(blockedOutlook(mine, late, o(S0 + H, { busy: true })), { outlook: 'wait' }, '바쁨 · 12시간 안 → 끝나면 보냄');
  assert.deepEqual(blockedOutlook(mine, late, o(S0 + LATE_BUSY_MAX_MS + 1, { busy: true })), { outlook: 'miss', code: 'busy-late' });
  assert.deepEqual(blockedOutlook(old, send, o(S0 + 10 * 60_000, { busy: true })), { outlook: 'wait' }, 'G1 — 유예 안 바쁜 틱은 표지를 이 프로세스로 고쳐 쓴다');
  assert.deepEqual(blockedOutlook(old, late, o(S0 + 50 * 60_000, { busy: true })), { outlook: 'miss', code: 'busy-restart' }, 'J2 — 유예가 지난 이전 프로세스 표지는 바빠도 놓침');
  assert.deepEqual(blockedOutlook(old, late, o(S0 + 50 * 60_000)), { outlook: 'miss', code: 'busy-restart' }, 'H2 — 재시작 직후 첫 틱 전');
  assert.deepEqual(blockedOutlook(old, send, o(S0 + 10 * 60_000)), { outlook: 'send' }, '재시작이 유예 안 — 곧 보냄');
  assert.deepEqual(blockedOutlook(old, send, o(S0 + 10 * 60_000, { initialPending: true })), { outlook: 'initial' }, '9회차 K1 — 첫 수집 전이면 틱은 기다린다');
  assert.deepEqual(blockedOutlook(old, { action: 'none' }, o(S0 - 2 * H)), { outlook: 'clock' }, 'J1 — 이전 프로세스 표지라도 시계가 회차 앞이면 clock');
  assert.deepEqual(blockedOutlook(mine, { action: 'none' }, o(S0 - 2 * H)), { outlook: 'clock' }, 'H1');
  assert.deepEqual(blockedOutlook(mine, late, o(S0 + 40 * 60_000)), { outlook: 'send' }, 'J3 — 바쁜 일이 끝나고 틱 전(곧 보냄 — 화면은 계속 읽는다)');
  assert.equal(blockedOutlook(old, late, o(S0 + H, { edge: true })), null, 'J4 — 엣지는 싣지 않는다');
  assert.equal(blockedOutlook(mine, { action: 'none' }, o(S0 + H, { lastSlot: S0 })), null, '이미 처리');
  assert.deepEqual(blockedOutlook(mine, { action: 'none' }, o(S0 + H, { since: S0 + 10 * 60_000 })), { outlook: 'miss', code: 'schedule-changed' });
  // 실제 서비스 — 전망이 틱 결과와 같다
  let S = await setup();
  let { slot } = await dueSchedule(S);
  S._setBusyForTest(true); await S.assetMailTick(slot + 60_000); S._setBusyForTest(false);
  assert.equal(S.assetMailStatus(slot - 2 * 3600_000).blocked.outlook, 'clock', '바쁘지 않은데 기다리는 중이라 하지 않는다');
  assert.equal(S.assetMailStatus(slot + 2 * 60_000).blocked.outlook, 'send');
  S = await setup();
  ({ slot } = await dueSchedule(S));
  const boot0 = S._bootAtForTest();
  writeJson('asset-mail-run-state.json', { running: null, blocked: { slot, at: slot + 60_000, boot: boot0 - 1, by: 'manual' } });
  S._resetForTest();
  S._setBusyForTest(true);
  try {
    const v = S.assetMailStatus(slot + 50 * 60_000).blocked;
    assert.deepEqual([v.outlook, v.code, v.by], ['miss', 'busy-restart', 'download'], `J2 — 막은 일은 지금 바쁜 일: ${JSON.stringify(v)}`);
    await S.assetMailTick(slot + 50 * 60_000);
  } finally { S._setBusyForTest(false); }
  const t = await S.assetMailTick(slot + 51 * 60_000);
  assert.equal(t.reason, 'busy-restart', '전망과 같은 결과');
  assert.equal(S.assetMailStatus(slot + 52 * 60_000).blocked, null);
  // 상태 파일을 못 읽는 동안은 싣지 않는다(믿을 수 없다 · 화면이 폴링하지 않게)
  S = await setup();
  ({ slot } = await dueSchedule(S));
  S._setBusyForTest(true); await S.assetMailTick(slot + 60_000); S._setBusyForTest(false);
  const RUN = path.join(TMP, 'asset-mail-run-state.json');
  fs.rmSync(RUN); fs.mkdirSync(RUN);
  const { _setJsonFileLoadClockForTest } = await import('../src/util/jsonFileLoad.js');
  try {
    S._resetForTest();
    const st = S.assetMailStatus(slot + 2 * 60_000);
    assert.ok(st.stateError); assert.equal(st.blocked, null);
  } finally { _setJsonFileLoadClockForTest(null); fs.rmSync(RUN, { recursive: true }); }
});

test('⑮-5 K2 — 설정 파일을 못 읽는 동안 막힌 회차 전망은 싣지 않는다(틱은 아무것도 하지 않는다) · 회복 뒤 틱이 정한다', async () => {
  const S = await setup();
  const { slot } = await dueSchedule(S);
  const boot0 = S._bootAtForTest();
  const CFG = path.join(TMP, 'asset-mail.json');
  const saved = fs.readFileSync(CFG, 'utf8');
  writeJson('asset-mail-run-state.json', { running: null, blocked: { slot, at: slot + 60_000, boot: boot0 - 1, by: 'download' } });
  fs.rmSync(CFG); fs.mkdirSync(CFG);   // 설정 파일 읽기 오류(EISDIR)
  const { _setJsonFileLoadClockForTest } = await import('../src/util/jsonFileLoad.js');
  S._resetForTest();
  S._setBootAtForTest(slot + 5 * 60_000);
  try {
    const st = S.assetMailStatus(slot + 10 * 60_000);
    assert.ok(st.loadError, '전제: 설정 파일 못 읽음');
    assert.equal(st.blocked, null, '틱이 판정하지 않는 동안 전망을 말하지 않는다(기본값으로 놓침이라 하지 않는다)');
    assert.equal((await S.assetMailTick(slot + 10 * 60_000)).action, 'unreadable');
    fs.rmSync(CFG, { recursive: true }); fs.writeFileSync(CFG, saved);
    _setJsonFileLoadClockForTest(() => Date.now() + 60_000);   // 다시 읽기 간격을 지난 것으로
    assert.equal(S.assetMailStatus(slot + 11 * 60_000).blocked.outlook, 'send', '회복 — 전망 = 틱');
    const t = await S.assetMailTick(slot + 11 * 60_000);
    assert.equal(t.action, 'send', JSON.stringify(t));
  } finally { _setJsonFileLoadClockForTest(null); S._setBootAtForTest(boot0); try { fs.rmSync(CFG, { recursive: true }); } catch { /* */ } fs.writeFileSync(CFG, saved); }
});
