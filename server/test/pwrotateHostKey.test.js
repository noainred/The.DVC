// ‘같은 주소인가’ 의 정규화는 하나다(storeEntry.normHost — targets 가 가져다 쓴다) · iDRAC 등록부의 같은 장비 두 줄
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as K from './_pwSplitKit.js';

const { acct, add, byRef, rowsOf, ready, go, raw, box, poll, stopped, stateOf, SE, T, C, SHARED } = K;
// 앞 판이 저장한 0 채운 주소 — 새로 저장하는 것은 등록부가 거절하므로(v3.141), 등록부를 처음 읽기 전에 파일로 심는다
fs.writeFileSync(path.join(K.tmp, 'bm-storage.json'), JSON.stringify({ servers: [{ id: 'octal32', name: 's32', host: '010.8.0.031', port: 22, username: 'monitor', password: 'Octal#Else-1', mounts: ['/'], enabled: true, vcenterId: 'vcA' }] }));

test('주소 정규화 입력표 — 끝점 하나 · IPv6 대괄호 · 스킴 · 포트 · 대소문자만 걷는다. IPv4 앞자리 0 은 합치지 않는다(이름 풀이가 8진수로 읽어 다른 주소로 붙는다) · 목록과 저장이 같은 답을 낸다', () => {
  assert.equal(T.normHost, SE.normHost, '함수는 하나다');
  const table = [
    ['db21.corp', 'db21.corp'], ['DB21.corp.', 'db21.corp'], [' db21.CORP ', 'db21.corp'], ['10.8.0.21', '10.8.0.21'], ['010.8.0.021', '010.8.0.021'], ['10.8.0.021', '10.8.0.021'],
    ['[FE80::1]', 'fe80::1'], ['fe80::1', 'fe80::1'], ['10.8.0.21.', '10.8.0.21'], ['', ''], [null, ''], ['.', ''],
  ];
  for (const [v, want] of table) { assert.equal(SE.normHost(v), want, String(v)); assert.equal(SE.hostKey(v), want, `hostKey ${v}`); }
  const urls = [['https://DB21.corp.:8443/redfish', 'db21.corp', 8443], ['db21.corp.:22', 'db21.corp', 22], ['https://[FE80::1]:8443/', 'fe80::1', 8443], ['[fe80::1]:22', 'fe80::1', 22], ['https://[fe80::1]', 'fe80::1', 443], ['fe80::1', 'fe80::1', null], ['http://10.0.0.5/x', '10.0.0.5', 80], ['10.0.0.5:99999', '10.0.0.5', null], ['10.0.0.5:', '10.0.0.5', 443], ['[fe80::1', '[fe80::1', null], ['[fe80::1]x', '[fe80::1]x', null]];
  for (const [v, h, p] of urls) { assert.equal(SE.hostKey(v), h, v); const a = SE.idracAddr(v); assert.deepEqual(a && [a.addr, a.port], p && [h, p], `idracAddr ${v}`); }
  // iDRAC 의 주소 풀이는 목록 · 저장이 함께 쓰는 이 하나다 — 빈 포트와 풀어 쓴 IPv6 도 같은 장비다(예전에는 저장만 다른 장비로 봤다)
  const same = (a, b) => SE.sameAddr('idrac', { host: a }, { host: b }); assert.deepEqual([same('10.0.0.5:', 'https://10.0.0.5/'), same('https://[2001:DB8:0:0:0:0:0:1]', 'https://[2001:db8::1]:443'), same('10.0.0.5:8443', '10.0.0.5'), same('http://10.0.0.5', '10.0.0.5')], [true, true, false, false]);
  assert.ok(SE.hostKey(`${'a'.repeat(5000)}.`).length <= 300);
});

test('끝점만 다르게 두 번 등록된 서버 — 대상에서는 하나로 보고, 저장도 두 항목 모두에 적는다(예전에는 뒤의 항목이 옛 공통 비밀번호를 보내 계정이 멈췄다)', async () => {
  const acc = acct(); box.set('db21.corp', SHARED); const a = byRef(21, acc, { host: 'db21.corp' }); const b = byRef(22, acc, { host: 'db21.corp.', mounts: ['/data'] }); const c = byRef(23, acc);
  const op = await ready('끝점', rowsOf(['s21', 's22'])); assert.equal(stateOf(op, `bm:${b}`), 'excluded'); K.ctl.after = (t, p) => { for (const h of ['db21.corp', 'db21.corp.']) box.set(h, p.newValue); }; try { await go(op); } finally { K.ctl.after = null; }
  const now = box.get('db21.corp'); assert.notEqual(now, SHARED); assert.deepEqual([raw(a).split?.password, raw(b).split?.password], [now, now]); assert.deepEqual(await poll(a, b, c), ['전용 통과', '전용 통과', '공통 통과']); assert.equal(stopped(acc), false);
});

test('앞자리 0 이 있는 IPv4 는 다른 서버로 둔다 — 까닭(bad-address)과 함께 대상에서 빼고(프로그램마다 다른 주소로 읽는 표기다), 다른 항목의 새 비밀번호를 적지도 않는다', async () => {
  box.set('010.8.0.031', 'Octal#Else-1'); const a = add(31, { username: 'monitor', password: SHARED }); const b = 'octal32'; assert.equal(raw(b).host, '010.8.0.031');
  const rows = rowsOf(['s31', 's32']).sort((x, y) => x.name.localeCompare(y.name)); assert.deepEqual(rows.map((r) => r.noChannel), ['', 'bad-address']); const op = await ready('앞자리 0', rows.filter((r) => r.name === 's31')); await go(op); assert.equal(raw(a).password, box.get('10.8.0.31')); assert.equal(raw(b).password, 'Octal#Else-1');
});

/* ── iDRAC — 같은 장비가 두 줄(이름을 붙여 등록한 줄 + 예전 스캔이 만든 줄) ── */
const I = await import('../src/idrac/registry.js');
const put = (rows) => { const r = I.importServers(rows.map((x) => ({ username: 'root', password: SHARED, ...x, name: x.name || x.id })), 'replace'); assert.equal(r.ok, true, JSON.stringify(r)); };
const idrac = () => Object.fromEntries(I.loadRegistry().map((s) => [s.id, [s.password, s.pwBy || '']]));
const sync = (id, host, value, over = {}) => C.syncStored({ key: `idrac:${id}`, host, channel: 'idrac', family: 'device', vcenterId: 'vcA' }, 'root', value, { opId: 'op1', ...over });

test('iDRAC — 같은 주소 · 포트 · 계정의 줄을 모두 새 값으로 갱신하고 표지를 붙인다 · 포트 · 계정 · 서비스 태그 · 법인이 다르면 다른 장비다', async () => {
  put([{ id: 'SVR-1', host: 'https://10.9.0.1', serviceTag: 'TAG0001', vcenterId: 'vcA' }, { id: '10.9.0.1', host: '10.9.0.1:443', serviceTag: 'tag0001' }, { id: 'blank', host: '10.9.0.1' }, { id: 'nat', host: 'https://10.9.0.1:8443' }, { id: 'user', host: '10.9.0.1', username: 'ops' }, { id: 'other', host: '10.9.0.1', serviceTag: 'TAG0009' }, { id: 'corp', host: '10.9.0.1', vcenterId: 'vcB' }, { id: 'far', host: '10.9.0.2' }]);
  const r = await sync('SVR-1', 'https://10.9.0.1', 'Rnd#1'); assert.deepEqual([r.updated, r.failed, r.skipped.map((x) => x.code)], [['idrac', 'idrac', 'idrac'], [], ['same-bmc-unsure']], '한 망의 같은 주소인데 태그 · 법인이 다른 줄은 덮지 않고 말한다');
  assert.deepEqual(idrac(), { 'SVR-1': ['Rnd#1', 'rotate'], '10.9.0.1': ['Rnd#1', 'rotate'], blank: ['Rnd#1', 'rotate'], nat: [SHARED, ''], user: [SHARED, ''], other: [SHARED, ''], corp: [SHARED, ''], far: [SHARED, ''] });
  const s = await sync('SVR-1', 'https://10.9.0.1', 'Rnd#1'); assert.deepEqual([s.updated, s.same], [[], ['idrac', 'idrac', 'idrac']], '이미 같으면 쓰지 않는다');
  // 평문(http://)으로 적힌 줄 — 새 비밀번호를 적으면 다음 수집이 평문으로 보낸다
  put([{ id: 'SVR-1', host: '10.9.0.1' }, { id: 'plain', host: 'http://10.9.0.1' }]); assert.deepEqual((await sync('SVR-1', '10.9.0.1', 'Rnd#1')).updated, ['idrac']); assert.deepEqual(idrac(), { 'SVR-1': ['Rnd#1', 'rotate'], plain: [SHARED, ''] });
  // 표지를 모르던 판이 바꾼 줄 — 값은 같고 표지만 없다
  put([{ id: 'SVR-1', host: '10.9.0.1', password: 'Rnd#1' }, { id: 'two', host: '10.9.0.1', password: 'Rnd#1' }]); assert.deepEqual(idrac(), { 'SVR-1': ['Rnd#1', ''], two: ['Rnd#1', ''] }); await sync('SVR-1', '10.9.0.1', 'Rnd#1'); assert.deepEqual(idrac(), { 'SVR-1': ['Rnd#1', 'rotate'], two: ['Rnd#1', 'rotate'] });
});

test('iDRAC — 나머지 줄도 저장 자리로 본다(재검증이 되돌아간 줄을 알아보고 고친다) · 사람이 그 사이 넣은 값은 덮지 않는다 · 번호의 줄이 다른 장비로 옮겨졌어도 로그인한 장비의 줄은 갱신한다', async () => {
  put([{ id: 'SVR-1', host: '10.9.0.1', password: 'Rnd#1' }, { id: 'two', host: '10.9.0.1' }]); const row = { key: 'idrac:SVR-1', host: '10.9.0.1', channel: 'idrac', family: 'device', vcenterId: 'vcA' };
  assert.deepEqual((await C.storeView()(row, 'root')).map((p) => [p.where, p.state, p.value]), [['idrac', 'value', 'Rnd#1'], ['idrac', 'value', SHARED]]);
  const r = await sync('SVR-1', '10.9.0.1', 'Rnd#1', { over: new Set([SHARED]) }); assert.deepEqual([r.updated, r.same], [['idrac'], ['idrac']]); put([{ id: 'SVR-1', host: '10.9.0.1' }, { id: 'two', host: '10.9.0.1', password: 'Human#1' }]); const h = await sync('SVR-1', '10.9.0.1', 'Rnd#2', { over: new Set([SHARED]) }); assert.deepEqual([h.updated, h.skipped.map((x) => x.code)], [['idrac'], ['changed-meanwhile']]); assert.deepEqual(idrac(), { 'SVR-1': ['Rnd#2', 'rotate'], two: ['Human#1', ''] });
  put([{ id: 'SVR-1', host: '10.9.0.77' }, { id: 'two', host: '10.9.0.1' }]); const m = await sync('SVR-1', '10.9.0.1', 'Rnd#3'); assert.deepEqual([m.updated, m.skipped.map((x) => x.code)], [['idrac'], ['address-changed']]); assert.deepEqual(idrac(), { 'SVR-1': [SHARED, ''], two: ['Rnd#3', 'rotate'] });
});

test('법인 엣지의 iDRAC — 같은 장비의 줄이 여럿이면 모두 갱신한다 · 서비스 태그가 서로 다르면 어느 장비인지 몰라 고르지 않는다(예전 그대로)', async () => {
  put([{ id: 'e1', host: '10.9.0.5', serviceTag: 'EDGTAG1' }, { id: 'e2', host: 'https://10.9.0.5/' }]); let r = await sync('central-id', '10.9.0.5', 'Rnd#5', { match: 'host' }); assert.deepEqual(r.updated, ['idrac', 'idrac']); assert.deepEqual(idrac(), { e1: ['Rnd#5', 'rotate'], e2: ['Rnd#5', 'rotate'] });
  put([{ id: 'e1', host: '10.9.0.5', serviceTag: 'EDGTAG1' }, { id: 'e2', host: '10.9.0.5', serviceTag: 'EDGTAG2' }]); r = await sync('central-id', '10.9.0.5', 'Rnd#6', { match: 'host' }); assert.deepEqual([r.updated, r.skipped.map((x) => x.code)], [[], ['same-bmc-unsure']]); assert.deepEqual(idrac(), { e1: [SHARED, ''], e2: [SHARED, ''] });
  r = await sync('central-id', '10.9.0.6', 'Rnd#6', { match: 'host' }); assert.deepEqual(r.skipped.map((x) => x.code), ['not-found']); put([{ id: 'e1', host: '10.9.0.5', username: 'ops' }]); r = await sync('central-id', '10.9.0.5', 'Rnd#6', { match: 'host' }); assert.deepEqual(r.skipped.map((x) => x.code), ['other-account']);
});
