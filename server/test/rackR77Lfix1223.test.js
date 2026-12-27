// 랙 실장도 77회차 L(원장 · 등록) 회귀 — 근거는 docs/rules/rack.md 77회차.
//   R77L-4(76회차 R76L-1 을 덜 고침): 파일로 등록한 서버를 뒤에 스캔이 호스트명으로 다시 등록하면(한 장비의 두 등록 · 이름이 다르다) 이름을 바꾸는 맞는 행이 등록 순서에 따라 거부되거나 OS 등록이 둘이 됐다.
//   커밋 전 점검이 처음 고친 판에서 찾은 것: 주소가 같다는 것만으로 두 등록을 한 장비로 묶어, 그 주소를 이어받은 **다른 서버**의 등록 · 비밀번호를 덮었다(주소 이동 · 포트만 다른 NAT · 앞 장비의 등록이 남은 자리).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77l', {}); const { S, KS, BM, IDR, up, addB, scan } = G; after(() => G.done());
await import(`${S}/bmusage/onboard/refs.js`);   // 운영에서는 서버가 뜰 때 걸린다 — 지운 등록의 사본 기록을 잊는 고리
const { makeRowIdentity, WEAK } = await import(`${S}/bmusage/onboard/rowIdentity.js`); const { spotOf, idracEndpointMoves } = await import(`${S}/idrac/hostForm.js`);
for (const [n, k] of [['ci', 'idrac'], ['co', 'os']]) KS.saveAccount({ name: n, kind: k, username: 'root', password: 'NEW' }, { by: 't' });
const wipe = () => { const a = IDR.loadRegistry().map((e) => e.id); if (a.length) IDR.removeServersBatch(a); const b = BM.listBmServersRaw().map((e) => e.id); if (b.length) BM.applyBmServerBatch([], { removeIds: b }); };
let seq = 0; const addI = (name, host, o) => { seq += 1; const r = IDR.addServer({ id: `${name}-${seq}`, name, host: `https://${host}`, username: 'root', vcenterId: 'vcC', ...o }); assert.equal(r.ok, true); };
const regs = () => [IDR.loadRegistry().map((e) => `${e.name}@${String(e.host).replace('https://10.', '')} ${e.serviceTag || '-'} ${e.password || '-'}`), BM.listBmServersRaw().map((e) => `${e.name}@${e.host.slice(3)}`)].map((l) => l.sort());
const row = async (line) => { const r = (await up([line])).rows[0]; return [r.action, r.code || '']; };

for (const [what, vc] of [['법인을 고른 스캔', 'vcC'], ['주기 스캔 — 법인 없이 등록한다', '']]) test(`R77L-4 이름이 다르게 두 번 등록된 한 장비(${what}) — 어느 쪽을 먼저 등록했든, 행이 무엇을 적었든 한 번만 등록했을 때와 같다`, { timeout: 60_000 }, async () => {
  const pairs = () => [IDR.loadRegistry().filter((e) => e.name !== 'srv1-host.kr').map((e) => `${e.name}@${String(e.host).replace('https://10.', '')}`), BM.listBmServersRaw().map((e) => `${e.name}@${e.host.slice(3)}`)].map((l) => l.sort().join());
  const make = (how) => {
    wipe(); const twice = () => scan('10.1.0.1', 'TAG1AA', vc, 'P1', 'srv1-host.kr'); if (how === '앞') twice(); IDR.addServer({ id: 'f1', name: 'srv1', host: 'https://10.1.0.1', username: 'root', password: 'P1', vcenterId: 'vcC', serviceTag: 'TAG1AA' }); if (how === '뒤') twice(); addB('srv1', '10.2.0.1');
    assert.equal(IDR.loadRegistry().length, how === '한 번' ? 1 : 2);
  };
  let n = 0;
  for (const name of ['srv1', 'renam']) for (const ih of ['', '10.1.0.1', '10.1.0.9']) for (const tag of ['', 'TAG1AA']) for (const oh of ['', '10.2.0.1', '10.2.0.9']) {
    if (!ih && !oh) continue; const line = `${name},KR-CENTRAL,${ih},${ih ? 'ci' : ''},${tag},${oh},,${oh ? 'co' : ''},,`; const got = {};
    for (const how of ['한 번', '앞', '뒤']) { make(how); const r = (await up([line])).rows[0]; got[how] = [r.action === 'unchanged' ? 'update' : r.action, r.code || '', ...pairs()]; }
    assert.deepEqual(got['뒤'], got['한 번'], `뒤에 스캔 — ${line}`); assert.deepEqual(got['앞'], got['한 번'], `먼저 스캔 — ${line}`); n += 1;
  }
  assert.equal(n, 32);
  // 재현한 두 행 — 이름만 바꾸는 행은 받아들이고, OS 주소도 바꾸는 행은 그 OS 등록을 고친다
  make('뒤'); assert.equal((await up(['renam,KR-CENTRAL,10.1.0.1,ci,TAG1AA,10.2.0.9,,co,,'])).rows[0].action, 'update'); assert.deepEqual(pairs(), ['renam@1.0.1', 'renam@2.0.9']);
});

test('주소가 같다는 것만으로는 한 장비가 아니다 — 그 주소를 이어받은 다른 서버의 등록 · 비밀번호를 덮지 않는다(커밋 전 점검)', { timeout: 60_000 }, async () => {
  const both = async (make, line, want) => { for (const order of [0, 1]) { wipe(); const l = make(); for (const f of order ? [...l].reverse() : l) f(); const a = await row(line); assert.deepEqual([a, ...regs()], want, `${line} · 등록 순서 ${order}`); } };
  // ① a 가 다른 주소로 옮겨 갔고, 앞 주소에는 화면에서 추가한 다른 서버 c 가 있다(태그를 적지 않았다)
  const moved = () => [() => addI('a', '10.1.0.2', { serviceTag: 'TAGZZ00', password: 'A' }), () => addI('c', '10.1.0.2', { password: 'C' }), () => addB('c', '10.2.0.3', { password: 'CO' })];
  await both(moved, 'a,KR-CENTRAL,https://10.1.0.9,ci,TAGZZ00,10.2.0.2,,co,,', [['new', ''], ['a@1.0.9 TAGZZ00 NEW', 'c@1.0.2 - C'], ['a@2.0.2', 'c@2.0.3']]);
  await both(moved, 'a-new,KR-CENTRAL,https://10.1.0.9,ci,TAGZZ00,,,,,', [['update', ''], ['a-new@1.0.9 TAGZZ00 NEW', 'c@1.0.2 - C'], ['c@2.0.3']]);
  // ② 한 주소(중계 · NAT)에 포트만 다른 두 장비
  const nat = () => [() => addI('a', '10.1.0.2:8443', { serviceTag: 'TAGZZ00', password: 'A' }), () => addI('b', '10.1.0.2:9443', { password: 'B' }), () => addB('b', '10.2.0.3', { password: 'BO' })];
  await both(nat, 'a-new,KR-CENTRAL,https://10.1.0.2:8443,ci,TAGZZ00,,,,,', [['update', ''], ['a-new@1.0.2:8443 TAGZZ00 NEW', 'b@1.0.2:9443 - B'], ['b@2.0.3']]);
  await both(nat, 'b-new,KR-CENTRAL,https://10.1.0.2:9443,ci,TAGZZ11,,,,,', [['update', ''], ['a@1.0.2:8443 TAGZZ00 A', 'b-new@1.0.2:9443 TAGZZ11 NEW'], ['b@2.0.3']]);
  // ③ 앞 장비(b)의 등록이 남은 자리에 들어온 새 서버(d — 태그를 아직 모른다)의 태그 · OS 를 적는 행. 이름을 함께 바꾸는 행도 같다
  const prev = () => [() => addI('b', '10.1.0.2', { serviceTag: 'TAGZZ11', password: 'B' }), () => addI('d', '10.1.0.2', { password: 'D' }), () => addB('b', '10.2.0.3', { password: 'BO' })];
  await both(prev, 'd,KR-CENTRAL,https://10.1.0.2,ci,TAGZZ00,10.2.0.4,,co,,', [['new', ''], ['b@1.0.2 TAGZZ11 B', 'd@1.0.2 TAGZZ00 NEW'], ['b@2.0.3', 'd@2.0.4']]);
  const filled = () => [() => addI('b', '10.1.0.2', { serviceTag: 'TAGZZ11', password: 'B' }), () => addI('a', '10.1.0.2', { password: 'A' }), () => addB('a', '10.2.0.3', { password: 'AO' })];
  await both(filled, 'd,KR-CENTRAL,https://10.1.0.2,ci,TAGZZ00,10.2.0.3,,co,,', [['update', ''], ['b@1.0.2 TAGZZ11 B', 'd@1.0.2 TAGZZ00 NEW'], ['d@2.0.3']]);
});

// ── 판정만(순수) — 주소 글은 그대로 열쇠로 쓴다(포트만 뗀다)
const key = (h) => String(h).replace(/^https:\/\//, '').replace(/:\d+$/, ''); const I = (name, serviceTag = '', host = 'x', vcenterId = 'c') => ({ id: `${name}|${host}|${serviceTag}|${vcenterId}`, name, serviceTag, host, vcenterId }); const O = (name, host = 'o1', vcenterId = 'c') => ({ id: `o${name}`, name, host, vcenterId });
const who = (idr, osr, q, more = {}) => { const { ih = '', ...r } = q; return makeRowIdentity({ idr, osr, idracKeyOf: key, hostKeyOf: key, ...more }).of({ name: 'renam', vc: 'c', tag: '', oh: '', ...r, ik: key(ih), spot: spotOf(ih) }); };
const said = (w) => [w.exIdr ? `${w.exIdr.name}@${w.exIdr.host}` : '', w.exOs?.name || '', [...w.box, ...w.others].map((x) => x.e.name).join(), w.many].join('/');

test('접속처의 열쇠(spotOf) — 표기만 다른 것은 같고 스킴 · 포트가 다르면 다르다 · 둘씩 견주는 판정(idracEndpointMoves)과 같은 답이다', () => {
  assert.equal(new Set(['10.0.0.1', 'https://10.0.0.1', 'https://10.0.0.1:443', 'HTTPS://10.0.0.1/', 'https://u:p@10.0.0.1:0443']).size, 5); assert.equal(new Set(['10.0.0.1', 'https://10.0.0.1', 'https://10.0.0.1:443', 'HTTPS://10.0.0.1/', 'https://u:p@10.0.0.1:0443'].map(spotOf)).size, 1);
  assert.equal(new Set(['https://10.0.0.1', 'http://10.0.0.1', 'https://10.0.0.1:8443', 'https://10.0.0.2', 'https://idrac-a.corp'].map(spotOf)).size, 5); assert.equal(spotOf('HTTPS://IDRAC-A.corp'), spotOf('idrac-a.corp')); assert.equal(spotOf(''), ''); assert.equal(spotOf(null), '');
  const saved = ['https://10.0.0.1', 'https://10.0.0.1:443', 'http://10.0.0.1:80', 'http://10.0.0.1', 'https://10.0.0.1/', 'https://[::1]:443', 'https://IDRAC-A.corp', 'https://10.0.0.1:8443', 'https://10.0.0.1:8443/']; for (const a of saved) for (const b of saved) assert.equal(spotOf(a) === spotOf(b), !idracEndpointMoves(a, b), `${a} · ${b}`);
  assert.equal(typeof spotOf(`https://${'가'.repeat(1500)}`), 'string');   // 이름이 너무 긴 옛 저장값 — 읽지 않고 꼴 그대로
});

test('R77L-4 파일의 등록에 태그가 없을 때 — 스캔이 읽은 등록과 한 장비인지 모른다: 이 행과 맞는 등록만 고치고, 다른 이름의 OS 등록은 이 행의 주소와 맞을 때만 잇는다', () => {
  const F = I('srv1'); const T = I('host', 'TAGAAA1'); const os = [O('srv1')];
  for (const idr of [[F, T], [T, F]]) {
    assert.equal(said(who(idr, os, { ih: 'x', oh: 'o2' })), 'srv1@x/srv1//'); assert.equal(said(who(idr, os, { tag: 'TAGAAA1', ih: 'x', oh: 'o2' })), 'host@x///', '태그가 이 행의 것인 등록을 고친다 — 앞 이름의 OS 등록은 그 자리에 있던 앞 서버의 것일 수 있어 두고 새로 등록한다(세 번째 커밋 전 점검: 앞 서버의 OS 비밀번호를 덮었다)'); assert.equal(said(who(idr, os, { tag: 'TAGAAA1', ih: 'x', oh: 'o1' })), 'srv1@x/srv1//', 'OS 주소까지 맞는 쪽 — 한 번만 등록했을 때와 같다'); assert.equal(said(who(idr, os, { name: 'host', ih: 'x', oh: 'o2' })), 'host@x///', '이름이 이 행과 같은 등록을 고친다 — 다른 이름의 OS 등록은 이 행의 주소와 맞을 때만 잇는다'); assert.equal(said(who(idr, os, { name: 'host', ih: 'x', oh: 'o1' })), 'host@x/srv1//');
    // 다른 접속처로 옮기는 행 · 접속처를 적지 않은 행 — 앞 주소의 태그 없는 등록이 같은 장비인지 알 수 없다(그 자리를 이어받은 다른 서버일 수 있다)
    assert.equal(said(who(idr, os, { tag: 'TAGAAA1', ih: 'y', oh: 'o2' })), 'host@x///'); assert.equal(said(who(idr, os, { tag: 'TAGAAA1', oh: 'o1' })), 'host@x//srv1/', '묻는다 — 지금 iDRAC 주소를 함께 적으면 잇는다');
  }
  // 그 자리에 태그가 다른 등록 · 이 행의 것과 다른 태그가 있으면 묶지 않는다. 다른 법인의 같은 사설 주소 · 미귀속을 사이에 둔 두 법인도
  assert.equal(who([F, T, I('other', 'TAGBBB2')], os, { tag: 'TAGAAA1', ih: 'x', oh: 'o2' }).exOs, null); assert.equal(who([I('srv1', 'TAGBBB2'), T], os, { ih: 'x', oh: 'o2' }).exOs, null); assert.equal(said(who([I('srv1', '', 'x', 'd'), T], [O('srv1', 'o1', 'd')], { ih: 'x', oh: 'o2' })), 'host@x///');
  assert.equal(said(who([I('p', '', 'x', ''), I('q', '', 'x', 'd'), I('r', '', 'x', 'c')], [O('q', 'o1', 'd')], { ih: 'x', oh: 'o2' })), 'r@x///');
  assert.equal(said(who([F, T], os, { ih: 'x', oh: 'o2' }, { isEdge: true })), 'srv1@x/srv1//');
});

test('한 장비의 두 등록 — 이름까지 같으면 태그를 나눠 쓴다 · 여럿 가운데 고르는 순서 · 포트까지 같은 것이 먼저', () => {
  const A = I('a', 'TAGAAA1'); const A0 = { ...I('a'), id: 'a0' };
  for (const idr of [[A, A0], [A0, A]]) {
    assert.equal(said(who(idr, [], { name: 'a', ih: 'y' })), 'a@x///', '이름이 같은 둘은 하나다 — 가려내지 못했다고 하지 않는다'); const w = who(idr, [], { name: 'b', tag: 'TAGBBB2', ih: 'x' }); assert.equal(w.exIdr, null); assert.equal(w.box.length, 1, '태그가 빈 쪽을 빌미로 다른 장비의 등록을 고치지 않는다');
    assert.equal(who(idr, [], { name: 'a', tag: 'TAGBBB2', ih: 'y' }).many, 'idrac', '태그가 다르면 어느 쪽인지 정하지 않는다(76회차와 같다)');
  }
  assert.equal(who([A], [], { name: 'a', tag: 'TAGBBB2', ih: 'y' }).sIdr, WEAK, '이름만 이어받은 새 장비는 가장 약한 근거다');
  assert.equal(said(who([I('n1'), I('n2')], [], { name: 'n3', tag: 'TAGBBB2', ih: 'y' })), '///'); assert.equal(who([I('n1'), I('n1', '', 'z')], [], { name: 'n1', ih: 'y' }).many, 'idrac', '이름이 같아도 접속처가 다르면 하나로 치지 않는다');
  // 고르는 순서: 이름 › OS 주소까지 맞는 것 › 태그 › OS 등록과 짝 › 나중 것
  const P = I('p'); const Q = I('q'); const R = I('r', 'TAGAAA1');
  for (const idr of [[P, Q, R], [R, Q, P], [Q, R, P]]) {
    assert.equal(who(idr, [O('p', 'o1'), O('q', 'o2')], { name: 'q', ih: 'x', oh: 'o1' }).exIdr, Q); assert.equal(who(idr, [O('p', 'o1'), O('q', 'o2')], { ih: 'x', oh: 'o1' }).exIdr, P); assert.equal(who(idr, [O('p', 'o1')], { ih: 'x', tag: 'TAGAAA1' }).exIdr, R); assert.equal(who(idr, [O('p', 'o1')], { ih: 'x' }).exIdr, P);
  }
  assert.equal(who([P, Q], [], { ih: 'x' }).exIdr, Q);
  // 포트까지 같은 등록 › 주소만 같은 등록. 같은 태그가 여럿이면 이 행의 접속처에 있는 것
  const N1 = I('n1', '', 'x:8443'); const N2 = I('n2', '', 'x:9443'); for (const idr of [[N1, N2], [N2, N1]]) { assert.equal(who(idr, [], { ih: 'x:8443' }).exIdr, N1); assert.equal(who(idr, [], { ih: 'x:9443' }).exIdr, N2); }
  const old = I('s', 'TAGAAA1', 'z'); const now = I('s', 'TAGAAA1', 'x'); for (const idr of [[old, now], [now, old]]) { const w = who(idr, [], { name: 's', tag: 'TAGAAA1', ih: 'x' }); assert.equal(w.exIdr, now); assert.equal(w.others.length, 0); }
  // 짝(iDRAC)이 없는 OS 등록만 있는 서버를 다른 법인으로 옮기는 행(처음 고친 판은 여기서 던졌다 — 무작위 시험이 잡았다)
  const o = O('srv1'); const mv = who([], [o], { name: 'srv1', vc: 'd', tag: 'TAGAAA1', oh: 'o1' }); assert.equal(mv.exOs === o && mv.exIdr === null, true);
});

/* ── 두 번째 커밋 전 점검(짝짓기 축) — 두 등록을 한 장비로 보는 규칙이 **앞 판이 맞게 답하던 행**을 틀리게 했다 ── */
const both = async (make, lines, want, why) => { for (const order of [0, 1]) { wipe(); const l = make(); for (const f of order ? [...l].reverse() : l) f(); const said = []; for (const x of lines) said.push((await row(x)).filter(Boolean).join()); assert.deepEqual([said, ...regs()], want, `${why} · 등록 순서 ${order}`); } };

test('미귀속 등록(주기 스캔)을 다리로 다른 법인의 서버를 고치지 않는다 — 같은 사설 주소의 다른 법인 서버(재현: 등록 · 비밀번호 · OS 주소를 덮었다)', { timeout: 60_000 }, async () => {
  const far = () => [() => scan('10.9.0.5', 'TAGKR01', '', 'P1', 'kr-host'), () => addI('de01', '10.9.0.5', { password: 'DE', vcenterId: 'vcD' }), () => addB('de01', '10.8.0.5', { vcenterId: 'vcD' })];
  const kept = 'de01@9.0.5 - DE'; const os = 'de01@8.0.5';
  await both(far, ['kr01,KR-CENTRAL,10.9.0.5,ci,,,,,,'], [['update'], [kept, 'kr01@9.0.5 TAGKR01 NEW'], [os]], 'iDRAC 만 적은 행');
  await both(far, ['kr01,KR-CENTRAL,10.9.0.5,ci,,10.8.0.77,,co,,'], [['new'], [kept, 'kr01@9.0.5 TAGKR01 NEW'], [os, 'kr01@8.0.77']], 'OS 도 적은 행');
  await both(far, ['kr01,KR-CENTRAL,10.9.0.5,ci,TAGKR01,10.8.0.77,,co,,'], [['new'], [kept, 'kr01@9.0.5 TAGKR01 NEW'], [os, 'kr01@8.0.77']], '태그까지 적은 행');
});

test('태그가 가리키는 등록과 이름이 같은 태그 없는 등록이 옛 주소에 남아도 — 주소와 이름을 바꾸는 행은 태그가 가리키는 등록을 고친다(재현: 태그 없는 쪽을 고쳐 같은 태그의 등록이 둘이 됐다)', { timeout: 60_000 }, async () => {
  const two = () => [() => addI('db01', '10.1.0.4', { serviceTag: 'TAG2002', password: 'T' }), () => addI('db01', '10.1.0.4', { password: 'P' }), () => addB('db01', '10.2.0.4')];
  await both(two, ['web01,KR-CENTRAL,10.1.0.3,ci,TAG2002,10.2.0.4,,co,,', 'app01,KR-CENTRAL,10.1.0.9,ci,TAG2002,10.2.0.4,,co,,'], [['update', 'update'], ['app01@1.0.9 TAG2002 NEW', 'db01@1.0.4 - P'], ['app01@2.0.4']], '이름도 바꾼다');
  await both(two, ['db01,KR-CENTRAL,10.1.0.3,ci,TAG2002,10.2.0.4,,co,,'], [['update'], ['db01@1.0.3 TAG2002 NEW', 'db01@1.0.4 - P'], ['db01@2.0.4']], '주소만 옮긴다');
});

test('그 주소를 이어받은 새 서버의 행 — 앞 서버의 OS 등록을 가져가지 않고, 태그가 다른 장비가 그 주소에 있으면 태그 없는 등록이 함께 있어도 거부한다', { timeout: 60_000 }, async () => {
  const took = () => [() => addI('db01', '10.1.0.2', { password: 'D' }), () => scan('10.1.0.2', 'TAGNEW1', 'vcC', 'P1', 'h-new'), () => addB('db01', '10.2.0.2'), () => addB('web09', '10.2.0.9')];
  await both(took, ['web09,KR-CENTRAL,10.1.0.2,ci,TAGNEW1,10.2.0.9,,co,,'], [['update'], ['db01@1.0.2 - D', 'web09@1.0.2 TAGNEW1 NEW'], ['db01@2.0.2', 'web09@2.0.9']], '이 서버의 OS 등록이 따로 있다');
  const was = () => [() => addI('old01', '10.1.0.3', { password: 'O' }), () => scan('10.1.0.3', 'TAGOLD1', 'vcC', 'P1', 'old-host'), () => addB('old01', '10.2.0.3')];
  await both(was, ['new01,KR-CENTRAL,10.1.0.3,ci,TAGNEW1,10.2.0.9,,co,,'], [['reject,existing-conflict'], ['old-host@1.0.3 TAGOLD1 P1', 'old01@1.0.3 - O'], ['old01@2.0.3']], '등록 순서에 따라 앞 서버의 등록을 덮었다');
});

test('한 주소에 포트만 다른 장비들(NAT) — 새 포트의 행은 새 서버다 · 다른 포트의 태그 없는 등록을 고치지 않는다 · 포트를 옮긴 같은 이름은 그 등록이다', { timeout: 60_000 }, async () => {
  const at = '203.0.113.7'; const nat = () => [() => addI('app01', `${at}:9443`, { password: 'A' }), () => addI('db02', `${at}:8443`, { serviceTag: 'TAGDB02', password: 'D' })]; const A = `app01@https://${at}:9443 - A`; const D = `db02@https://${at}:8443 TAGDB02 D`;
  await both(nat, [`web03,KR-CENTRAL,https://${at}:7443,ci,TAGWEB3,,,,,`], [['new'], [A, D, `web03@https://${at}:7443 TAGWEB3 NEW`], []], '새 포트');
  await both(nat, [`db02,KR-CENTRAL,https://${at}:7443,ci,TAGDB02,,,,,`], [['update'], [A, `db02@https://${at}:7443 TAGDB02 NEW`], []], '포트를 옮긴 서버');
  await both(nat, [`web03,KR-CENTRAL,https://${at}:7443,ci,,,,,,`], [['new'], [A, D, `web03@https://${at}:7443 - NEW`], []], '태그를 적지 않은 행도 같다 — 포트가 둘 이상 등록된 주소다');
  await both(() => nat().slice(0, 1), [`web03,KR-CENTRAL,https://${at}:7443,ci,,,,,,`], [['new'], [A, `web03@https://${at}:7443 - NEW`], []], '하나뿐이어도 다른 포트는 다른 장비다 — 이름도 태그도 맞지 않으면 새 서버다(앞 판은 포트와 이름을 바꾸는 행으로 보고 덮었다)');
});

test('주소 칸에 스킴을 겹쳐 적어도(https://https://…) 저장되는 접속처로 견준다', { timeout: 60_000 }, async () => {
  const two = () => [() => addI('a', '10.1.0.2:8443', { password: 'A' }), () => addI('b', '10.1.0.2:9443', { password: 'B' })];
  for (const [ih, name] of [['https://https://10.1.0.2:8443', 'a-new'], ['https://10.1.0.2:8443', 'a-new']]) await both(two, [`${name},KR-CENTRAL,${ih},ci,,,,,,`], [['update'], ['a-new@1.0.2:8443 - NEW', 'b@1.0.2:9443 - B'], []], ih);
});

test('짝짓기의 나머지 갈래(순수) — 법인을 옮기는 두 번 등록된 서버 · 미귀속 iDRAC 의 짝이 다른 법인에 있을 때 · 포트를 옮긴 자리에 스캔이 먼저 등록했을 때', () => {
  const orders = (l, f) => { for (const x of [l, [...l].reverse()]) f(x); };
  // 법인을 옮기는 행: 파일 등록(법인 d) + 미귀속 스캔 — 파일 등록을 고친다. 이름이 같아도 태그가 다르거나, 그 이름이 이 파일에 그 법인 것으로 따로 있으면 다른 서버다
  const F = I('srv1', '', 'x', 'd'); const Sc = I('h', 'TAGAAA1', 'x', ''); const mv = [O('srv1', 'o1', 'd')];
  orders([F, Sc], (idr) => { assert.equal(who(idr, mv, { name: 'srv1', ih: 'x', oh: 'o1' }).exIdr, F); assert.equal(who(idr, mv, { name: 'srv1', ih: 'x', oh: 'o2' }, { inFile: (n, vc) => n === 'srv1' && vc === 'd' }).exIdr, Sc); });
  orders([I('srv1', 'TAGBBB2', 'x', 'd'), Sc], (idr) => { const w = who(idr, [], { name: 'srv1', tag: 'TAGAAA1', ih: 'x' }); assert.equal(w.exIdr, Sc); });
  // 미귀속 iDRAC 의 이름이 다른 법인의 OS 등록 이름과 같다 — 이름은 법인 안에서만 뜻이 있다: 그 등록을 가져가지도 묻지도 않고, 스캔이 없을 때처럼 새로 등록한다(규칙 10)
  const U = I('s9', '', 'x', ''); const w = who([U], [O('s9', 'o1', 'd')], { ih: 'x', oh: 'o2' }); assert.equal(w.exIdr, U); assert.equal(w.exOs, null); assert.deepEqual([w.others, w.box, w.many], [[], [], '']);
  const c9 = who([U], [O('s9', 'o1', 'c')], { ih: 'x', oh: 'o2' }); assert.deepEqual([c9.exIdr, c9.exOs, c9.unsure?.name], [U, null, 's9'], '이 행의 법인 것이어도 스캔의 호스트명만으로는 잇지 않는다(말만 한다)'); assert.equal(who([U], [O('s9', 'o1', 'c')], { ih: 'x', oh: 'o1' }).exOs?.name, 's9', 'OS 주소가 맞으면 이름을 바꾸는 행이다');
  // 포트를 옮긴 서버: 새 포트에 스캔이 이름 없이 먼저 등록해 두었다 — 이름까지 같은 등록이 이 서버다. 태그가 어긋나면 다른 장비다
  const P = I('s1', '', 'x:7443'); const N = I('x:9443', 'TAGAAA1', 'x:9443', ''); orders([P, N], (idr) => { const a = who(idr, [], { name: 's1', ih: 'x:9443' }); assert.equal(a.exIdr, P); assert.equal(a.others.length, 0); assert.ok(who(idr, [], { name: 's1', tag: 'TAGBBB2', ih: 'x:9443' }).box.length + who(idr, [], { name: 's1', tag: 'TAGBBB2', ih: 'x:9443' }).others.length > 0); });
});
