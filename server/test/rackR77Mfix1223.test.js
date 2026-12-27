// 랙 실장도 77회차 — 행 맞추기를 다시 짠 판(rowIdentity 규칙 8 ~ 10)의 회귀. 세 번째 커밋 전 점검이 고친 판에서 찾은 것과 그 이웃:
//   앞 서버가 떠난 주소를 이어받은 새 서버의 행이 앞 서버의 OS 등록 · 비밀번호를 덮음 · 미귀속 스캔의 이름을 빌려 다른 법인의 OS 등록을 가져감 · 한 행이 분석 전체를 던지게 함 · 포트만 다른 iDRAC(NAT)을 같은 서버로 봄.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77m', { edge: 'edge-a' }); const { S, KS, BM, IDR, ED, up, look, addI, addB, scan } = G; after(() => G.done());
await import(`${S}/bmusage/onboard/refs.js`); const EA = await import(`${S}/bmusage/onboard/edgeApply.js`); const { makeRowIdentity } = await import(`${S}/bmusage/onboard/rowIdentity.js`); const { spotOf } = await import(`${S}/idrac/hostForm.js`);
for (const [n, k] of [['ci', 'idrac'], ['co', 'os']]) KS.saveAccount({ name: n, kind: k, username: 'root', password: 'NEW' }, { by: 't' });
const wipe = () => { const a = IDR.loadRegistry().map((e) => e.id); if (a.length) IDR.removeServersBatch(a); const b = BM.listBmServersRaw().map((e) => e.id); if (b.length) BM.applyBmServerBatch([], { removeIds: b }); };
const idr = () => IDR.loadRegistry().map((e) => `${e.name}@${String(e.host).replace('https://', '')} ${e.serviceTag || '-'} ${e.password || '-'}`).sort(); const osr = () => BM.listBmServersRaw().map((e) => `${e.name}@${e.host} ${e.credRef ? '공통' : e.password || '-'}`).sort();
const said = (r) => r.rows.map((x) => [x.action, x.code || ''].filter(Boolean).join()); const codes = (x) => x.warnings.map((w) => w.code); const kr = (name, ih, tag = '', oh = '', ic = 'ci') => `${name},KR-CENTRAL,${ih},${ih ? ic : ''},${tag},${oh},,${oh ? 'co' : ''},central,`;
/** 등록 순서 · 행 순서를 바꿔 가며 같은 답인지 본다. */
const both = async (make, f) => { for (const order of [0, 1]) { wipe(); const l = make(); for (const g of order ? [...l].reverse() : l) g(); await f(order); } };

test('주소를 옮긴 서버와 그 자리에 들어온 새 서버를 한 파일에 — 행의 순서 · 태그를 적었는가와 상관없이 앞 서버의 등록 · OS 비밀번호가 새 서버의 것으로 덮이지 않는다', { timeout: 60_000 }, async () => {
  for (const tag of ['TAGNEW1', '']) for (const flip of [0, 1]) await both(() => [() => addI('b-server', '10.9.0.5', { password: 'B-Idrac' }), () => scan('10.9.0.5', 'TAGNEW1', 'vcC', 'OLD-1')], async (order) => {
    addB('b-server', '10.8.0.2', { password: 'B-Os' }); const lines = [`b-server,KR-CENTRAL,10.9.0.6,,,10.8.0.2,,,central,`, kr('new-app', '10.9.0.5', tag, '10.8.0.77')]; if (flip) lines.reverse();
    for (let i = 0; i < 2; i += 1) await up(lines); const why = `태그 ${tag || '없음'} · 행 뒤집기 ${flip} · 등록 순서 ${order}`; assert.deepEqual(idr(), ['b-server@10.9.0.6 - -', 'new-app@10.9.0.5 TAGNEW1 NEW'], `${why} — 주소가 바뀐 서버는 저장된 비밀번호를 잇지 않는다`); assert.deepEqual(osr(), ['b-server@10.8.0.2 B-Os', 'new-app@10.8.0.77 공통'], why);
  });
});

test('앞 서버가 떠난 주소의 새 서버만 올린 행 — 태그를 적으면 스캔이 읽어 둔 등록을 고치고 앞 서버의 등록 · OS 비밀번호는 그대로 둔다(스캔이 미귀속이면 앞 서버의 등록을 먼저 지우라고 말한다) · 태그를 적지 않으면 앞 서버의 이름을 바꾸는 행으로 보고 그렇게 말한다', { timeout: 60_000 }, async () => {
  for (const vc of ['vcC', '']) for (const tag of ['TAGNEW1', '']) for (const hn of ['', 'h-new']) await both(() => [() => addI('b-server', '10.9.0.5', { password: 'B-Idrac' }), () => scan('10.9.0.5', 'TAGNEW1', vc, 'OLD-1', hn)], async (order) => {
    addB('b-server', '10.8.0.2', { password: 'B-Os' }); const r = await up([kr('new-app', '10.9.0.5', tag, '10.8.0.77')]); const why = `${vc || '미귀속'} · 태그 ${tag || '없음'} · 이름 ${hn || '없음'} · 순서 ${order}`; const x = r.rows[0];
    if (tag && !vc) { assert.equal(x.action, 'reject', why); assert.match(x.reason, /옮겨 갈 법인에 같은 iDRAC 주소의 서버 ‘b-server’ 이\(가\) 이미 있습니다 — 같은 서버이거나 그 자리에 더 없는 서버면 그 등록을 먼저 지우고/, why); assert.deepEqual(osr(), ['b-server@10.8.0.2 B-Os'], why); assert.ok(idr().includes('b-server@10.9.0.5 - B-Idrac'), why); return; }
    assert.notEqual(x.action, 'reject', why);
    if (tag) { assert.deepEqual(osr(), ['b-server@10.8.0.2 B-Os', 'new-app@10.8.0.77 공통'], why); assert.deepEqual(idr(), ['b-server@10.9.0.5 - B-Idrac', 'new-app@10.9.0.5 TAGNEW1 NEW'], why); }
    else { assert.ok(codes(x).includes('renames'), why); assert.match(x.warnings.find((w) => w.code === 'renames').text, /이미 등록된 서버의 이름을 바꿉니다.*‘b-server’/, `${why} — 등록 순서와 상관없이 같은 서버를 말한다`); assert.equal(osr().length, 1, why); }
  });
});

test('미귀속 스캔의 이름(장비가 말한 호스트명)이 다른 법인의 OS 등록과 같아도 — 분석이 던지지 않고, 그 법인의 등록을 가져가지 않으며, 이름이 같다고 말한다', { timeout: 60_000 }, async () => {
  wipe(); scan('10.9.1.5', 'TAGKR01', '', 'OLD-1', 'web01'); addB('web01', '10.8.1.5', { vcenterId: 'vcD', password: 'De-Os' });
  const r = await up([kr('app-other', '10.9.1.99', 'TAGKR99'), kr('kr-app01', '10.9.1.5', 'TAGKR01', '10.8.1.77')]); assert.ok(r.rows.every((x) => x.action !== 'reject')); assert.deepEqual(osr(), ['kr-app01@10.8.1.77 공통', 'web01@10.8.1.5 De-Os']); assert.deepEqual(idr(), ['app-other@10.9.1.99 TAGKR99 NEW', 'kr-app01@10.9.1.5 TAGKR01 NEW']);
  // 두 법인에 이름까지 같은 서버 — KR 것을 올려도 DE 의 iDRAC · OS 는 그대로다
  await both(() => [() => addI('de-web01', '10.20.0.5', { name: 'web01', vcenterId: 'vcD', password: 'De-Idrac', serviceTag: 'TAGDE01' }), () => scan('10.9.1.5', 'TAGKR01', '', 'OLD-1', 'web01')], async () => {
    addB('web01', '10.21.0.5', { vcenterId: 'vcD', password: 'De-Os' }); const x = (await up([kr('web01', '10.9.1.5', 'TAGKR01', '10.8.1.77')])).rows[0]; assert.notEqual(x.action, 'reject'); assert.ok(codes(x).includes('name-other-corp')); assert.deepEqual(idr(), ['web01@10.20.0.5 TAGDE01 De-Idrac', 'web01@10.9.1.5 TAGKR01 NEW']); assert.deepEqual(osr(), ['web01@10.21.0.5 De-Os', 'web01@10.8.1.77 공통']);
  });
});

test('엣지의 적용도 같다 — 이름이 다른 법인의 OS 등록과 같은 스캔 등록이 있어도 배포 전체가 실패하지 않는다', { timeout: 60_000 }, async () => {
  wipe(); scan('10.20.0.5', 'TAGKR01', '', 'OLD-1', 'web01'); addB('web01', '10.21.0.5', { password: 'De-Os', vcenterId: 'vcD' }); const base = { corp: 'vcE', idracCred: 'ci', osCred: 'co', osPort: 22, enabled: true, bindOk: true, mounts: ['/'] };
  const r = await EA.applyEdgeDeployment([{ ...base, name: 'app-other', idracHost: '10.20.0.77', serviceTag: 'TAGKR77', osHost: '10.22.0.77' }, { ...base, name: 'kr-app01', idracHost: '10.20.0.5', serviceTag: 'TAGKR01', osHost: '10.22.0.5' }], { sig: 's1', corps: [{ id: 'vcE', name: 'KR-EDGE' }, { id: 'vcD', name: 'DE' }], myCorps: ['vcE', 'vcD'], pending: [], currentTargets: async () => ({ targets: [], skipped: [] }) });
  assert.equal(r.ok, true); assert.ok(idr().some((x) => x.startsWith('app-other@10.20.0.77'))); assert.deepEqual(r.rejects.map((x) => [x.name, x.code]), [['kr-app01', 'existing-not-deployed']], '포탈이 배포하지 않은 엣지의 등록은 고치지 않는다(F8) — 그 행만 거부한다'); assert.ok(osr().includes('web01@10.21.0.5 De-Os')); assert.ok(idr().includes('web01@10.20.0.5 TAGKR01 OLD-1'));
});

test('포트만 다른 iDRAC(NAT) — 한 파일의 두 행 · 엣지에 배포된 서버의 옆 포트 · 옮겨 갈 법인의 옆 포트는 겹침이 아니다 · 같은 포트는 겹침이다', { timeout: 60_000 }, async () => {
  wipe(); const at = (n, p) => `https://10.9.2.${n}:${p}`; assert.deepEqual(said(await look([kr('nat1', at(1, 8443), 'TAGN001'), kr('nat2', at(1, 9443), 'TAGN002')])), ['new', 'new']); assert.deepEqual(said(await look([kr('nat1', at(1, 8443), 'TAGN001'), kr('nat2', at(1, 8443), 'TAGN002')])), ['new', 'reject,dup-idrac']);
  assert.deepEqual(said(await look([kr('nat1', '10.9.2.1', 'TAGN001'), kr('nat2', at(1, 443), 'TAGN002')])), ['new', 'reject,dup-idrac'], '기본 포트를 적은 것은 적지 않은 것과 같다');
  const edge = (n, p, tag) => `${n},KR-EDGE,${at(2, p)},ci,${tag},,,,edge,`; await up([edge('edge1', 8443, 'TAGN011')]); assert.deepEqual(said(await look([edge('edge2', 9443, 'TAGN012')])), ['new']); assert.equal((await look([edge('edge2', 8443, 'TAGN012')])).rows[0].action, 'reject'); ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'edge1' }] }, { by: 't' });
  addI('mover', '10.9.2.3:8443', { vcenterId: 'vcD', serviceTag: 'TAGN021' }); addI('stay', '10.9.2.3:9443', { serviceTag: 'TAGN022' }); const x = (await look([kr('mover', at(3, 8443), 'TAGN021')])).rows[0]; assert.equal(x.action, 'update'); assert.equal(x.plan.idrac.id, 'mover');
});

test('한 접속처에 태그가 서로 다른 등록이 둘 이상이면 — 태그 없는 행은 어느 서버인지 묻고 두 등록의 이름을 말한다 · 아직 누구의 것도 아닌 스캔이 하나면 그것을 고친다', { timeout: 60_000 }, async () => {
  await both(() => [() => addI('srv-a', '10.9.3.1', { serviceTag: 'TAGAAA1', password: 'A' }), () => addI('srv-b', '10.9.3.1', { serviceTag: 'TAGBBB2', password: 'B' })], async () => {
    const x = (await up([kr('srv-c', '10.9.3.1')])).rows[0]; assert.deepEqual([x.action, x.code], ['reject', 'existing-conflict']); assert.match(x.reason, /서비스 태그가 서로 다른 서버가 둘 이상 등록되어 있어 어느 서버인지 모릅니다/); assert.ok(x.reason.includes('srv-a') && x.reason.includes('srv-b')); assert.match(x.reason, /service_tag 를 적거나/);
    const y = (await look([kr('srv-c', '10.9.3.1', 'TAGBBB2')])).rows[0]; assert.deepEqual([y.action, y.plan.idrac.id], ['update', 'srv-b']); assert.equal((await look([kr('srv-a', '10.9.3.1')])).rows[0].plan.idrac.id, 'srv-a', '이름이 같으면 그 등록이다');
  });
  await both(() => [() => addI('srv-a', '10.9.3.2', { serviceTag: 'TAGAAA3', password: 'A' }), () => scan('10.9.3.2', 'TAGNEW3', 'vcC', 'OLD-1')], async () => { assert.deepEqual(said(await up([kr('srv-c', '10.9.3.2')])), ['update']); assert.deepEqual(idr(), ['srv-a@10.9.3.2 TAGAAA3 A', 'srv-c@10.9.3.2 TAGNEW3 NEW']); });
});

test('이름까지 같게 두 번 등록된 서버(규칙 9) — 접속처를 옮기는 행을 받고 한쪽만 고친다 · 접속처가 다르거나 태그가 다르면 어느 쪽인지 묻는다', { timeout: 60_000 }, async () => {
  const dup = (id2, h2, tag2 = '') => () => [() => addI('dup1', '10.9.4.1', { password: 'P1' }), () => addI(id2, h2, { name: 'dup1', password: 'P2', serviceTag: tag2 })];
  await both(dup('dup1-2', '10.9.4.1', 'TAGDUP1'), async () => { assert.deepEqual(said(await up([kr('dup1', '10.9.4.9')])), ['update']); assert.equal(idr().filter((x) => x.includes('10.9.4.9')).length, 1); assert.equal(idr().filter((x) => x.includes('10.9.4.1 ')).length, 1); });
  await both(dup('dup1-2', '10.9.4.2'), async () => { const x = (await look([kr('dup1', '10.9.4.9')])).rows[0]; assert.equal(x.action, 'reject'); assert.match(x.reason, /같은 이름의 iDRAC 등록이 둘 이상이라 어느 서버인지 모릅니다 — 지금 주소나 service_tag 를 적거나/); });
});

test('이름이 같은 옛 등록이 둘이고 이 접속처에는 다른 이름의 서버가 있다 — 그 서버의 등록을 고치지 않고 묻는다 · 그 자리에 이름 없는 스캔뿐이면 그것을 고친다', { timeout: 60_000 }, async () => {
  const olds = [() => addI('two1', '10.9.5.1', { password: 'P1' }), () => addI('two1-2', '10.9.5.2', { name: 'two1', password: 'P2' })];
  await both(() => [...olds, () => addI('other', '10.9.5.9', { password: 'C' })], async () => { assert.equal((await up([kr('two1', '10.9.5.9')])).rows[0].action, 'reject'); assert.ok(idr().includes('other@10.9.5.9 - C')); });
  await both(() => [...olds, () => scan('10.9.5.9', 'TAGTWO1', 'vcC', 'OLD-1')], async () => { assert.deepEqual(said(await up([kr('two1', '10.9.5.9')])), ['update']); assert.ok(idr().includes('two1@10.9.5.9 TAGTWO1 NEW')); assert.equal(idr().length, 3); });
});

test('포트를 옮긴 자리를 스캔이 먼저 등록했다(NAT) — 이름이 같은 등록을 고치고, 스캔이 만든 등록은 남았다고 말한다 · 태그가 어긋나거나 IP 가 다르면 겹침으로 묻는다', { timeout: 60_000 }, async () => {
  const at = '10.9.6.1'; const row = [kr('mv1', `https://${at}:9443`)]; const oldAt = (tag) => () => addI('mv1', `${at}:8443`, { password: 'P', serviceTag: tag }); const sc = (vcenterId = 'vcC') => () => addI('SCANTAG', `${at}:9443`, { name: at, serviceTag: 'SCANTAG', password: 'S', vcenterId });
  await both(() => [oldAt(''), sc()], async () => { const x = (await up(row)).rows[0]; assert.equal(x.action, 'update'); assert.ok(codes(x).includes('scan-left')); assert.ok(!codes(x).includes('addr-other-corp')); assert.match(x.warnings.find((w) => w.code === 'scan-left').text, /스캔이 만든 등록은 그대로 남습니다/); assert.deepEqual(idr(), [`${at}@${at}:9443 SCANTAG S`, `mv1@${at}:9443 - NEW`]); });
  await both(() => [oldAt(''), sc('')], async () => { const x = (await look(row)).rows[0]; assert.equal(x.action, 'update'); assert.ok(codes(x).includes('scan-left')); assert.ok(!codes(x).includes('addr-other-corp'), '남긴 스캔을 다른 법인의 서버라고 하지 않는다'); });
  await both(() => [oldAt(''), sc()], async () => { const x = (await look([kr('mv1', `https://${at}:9443`, 'SCANTAG')])).rows[0]; assert.deepEqual([x.action, x.plan?.idrac?.id], ['update', 'mv1'], '행의 태그가 그 스캔의 것이어도 이름이 맞는 등록을 고친다'); assert.ok(codes(x).includes('scan-left')); });
  await both(() => [oldAt('TAGOLD6'), sc()], async () => { assert.equal((await look(row)).rows[0].action, 'reject'); });
  await both(() => [() => addI('mv1', '10.9.6.2:8443', { password: 'P' }), sc()], async () => { assert.equal((await look(row)).rows[0].action, 'reject'); });
  await both(() => [oldAt(''), () => addI('다른서버', `${at}:9443`, { password: 'Z' })], async () => { const x = (await look(row)).rows[0]; assert.equal(x.action, 'reject', '스캔이 아니라 이름이 있는 다른 서버의 자리다'); assert.match(x.reason, /다른서버/); });
});

/* ── 커밋 전 네 번째 점검 ── */
test('엣지로 옮기는 서버의 이름을 이미 쓰는 배포 — 주소가 같고 포트만 다르면(NAT) 다른 서버다: 그 배포 · 보관을 덮지 않는다 · 다른 법인의 이름만 같은 서버로도 보지 않는다', { timeout: 60_000 }, async () => {
  wipe(); addI('one', '10.9.12.2:8443', { name: 'app1', password: 'ONE', vcenterId: 'vcE' }); assert.deepEqual(said(await up(['app1,KR-EDGE,https://10.9.12.2:8443,ci,,,,,edge,'])), ['update']); assert.deepEqual(G.HOLD.heldEntries('idrac').map((e) => e.password), ['ONE']); assert.deepEqual(said(await look(['app1,KR-EDGE,https://10.9.12.2:8443,ci,,,,,edge,'])), ['unchanged'], '같은 접속처면 같은 서버다');
  addI('two', '10.9.12.2:9443', { name: 'app1', password: 'TWO', vcenterId: 'vcE' }); const x = (await up(['app1,KR-EDGE,https://10.9.12.2:9443,ci,,,,,edge,'])).rows[0]; assert.deepEqual([x.action, x.code], ['reject', 'edge-name-taken']); const dep = () => ED.allEdgeRows().filter((r) => r.name === 'app1').map((r) => r.idracHost);
  assert.deepEqual([dep(), G.HOLD.heldEntries('idrac').map((e) => e.password), idr()], [['https://10.9.12.2:8443'], ['ONE'], ['app1@10.9.12.2:9443 - TWO']], '앞 서버의 배포 · 보관이 뒤 서버의 것으로 덮였다');
  const y = (await up(['app1,DE,https://10.9.12.2:9444,ci,,,,,central,'])).rows[0]; assert.equal(y.action, 'new'); assert.ok(codes(y).includes('name-other-corp')); assert.deepEqual(dep(), ['https://10.9.12.2:8443']);
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'app1' }] }, { by: 't' }); G.HOLD.restoreHeld('app1', { ED, BM, IDR }); wipe();
});

test('태그가 이 행의 서버를 가리키는데 그 주소에는 다른 서버가 있다 — 이름이 같은 등록이 몇이든 겹침으로 묻고, 그 다른 서버의 등록을 고치지 않는다', { timeout: 60_000 }, async () => {
  for (const n of [0, 1, 2]) for (const os of ['', '10.8.13.7']) await both(() => [() => addI('old', '10.9.13.8', { serviceTag: 'TAGT008', password: 'OLD' }), ...Array.from({ length: n }, (_, i) => () => addI(`db-${i}`, `10.9.13.${i + 1}`, { name: 'db01', password: `TW${i}` })), () => addI('web07', '10.9.13.7', { password: 'WEB' })], async () => {
    addB('web07', '10.8.13.7', { password: 'WEB-OS' }); const was = idr(); const x = (await up([kr('db01', '10.9.13.7', 'TAGT008', os)])).rows[0]; assert.deepEqual([x.action, x.code], ['reject', 'existing-conflict'], `이름이 같은 등록 ${n}개`); assert.ok(x.reason.includes('web07')); assert.deepEqual(idr(), was); assert.deepEqual(osr(), ['web07@10.8.13.7 WEB-OS']);
  });
});

test('주기 스캔이 파일로 등록한 서버를 같은 이름으로 다시 등록했다 — 이름 · 태그를 고치는 행은 이 법인의 등록을 고친다(먼저 등록한 것이 무엇이든 · 적어 둔 태그가 옛것이어도) · 스캔의 것은 그대로 둔다', { timeout: 60_000 }, async () => {
  const at = '10.9.14.1'; const mine = (tag) => () => addI('f1', at, { name: 'srv1', serviceTag: tag, password: 'P1' }); const sc = (hn) => () => scan(at, 'TAG1AA', '', 'S1', hn);
  for (const hn of ['srv1', 'srv1.corp']) {
    for (const had of ['', 'TAGOLD1']) for (const row of [kr('srv1', at, 'TAG1AA', '10.8.14.1'), kr('srv1', at, 'TAG1AA'), kr('srv1', at, '', '10.8.14.1')]) await both(() => [mine(had), sc(hn)], async () => { addB('srv1', '10.8.14.1'); assert.deepEqual(said(await up([row])), ['update'], `${hn} ${row}`); assert.equal(IDR.loadRegistry().find((e) => e.id === 'f1').password, 'NEW'); assert.equal(IDR.loadRegistry().find((e) => !e.vcenterId).password, 'S1', '스캔의 등록을 고쳤다'); });
    for (const tag of ['TAG1AA', '']) await both(() => [mine('TAG1AA'), sc(hn)], async () => { addB('srv1', '10.8.14.1'); const x = (await up([kr('renam', at, tag, '10.8.14.1')])).rows[0]; assert.equal(x.action, 'update', `${hn} ${tag || '태그 없음'} ${x.reason}`); assert.equal(IDR.loadRegistry().find((e) => e.id === 'f1').name, 'renam'); assert.deepEqual(osr(), ['renam@10.8.14.1 공통']); });
  }
});

test('엣지로 옮기는 행 — 이 접속처의 다른 등록(스캔이 만든 것)이 중앙에 남는다고 말한다 · 포트가 다르거나 다른 법인의 것은 말하지 않는다', { timeout: 60_000 }, async () => {
  const at = '10.9.15.1'; const row = ['srv1,KR-EDGE,https://10.9.15.1:9443,ci,TAGLF1,,,,edge,']; const f = (port) => () => addI('f1', `${at}:${port}`, { name: 'srv1', serviceTag: 'TAGLF1', vcenterId: 'vcE' }); const s = (port, vcenterId = '') => () => addI('sc1', `${at}:${port}`, { name: at, serviceTag: 'TAGLF1', vcenterId });
  for (const from of [9443, 8443]) await both(() => [f(from), s(9443)], async () => { const x = (await look(row)).rows[0]; assert.equal(x.action, 'update'); const w = x.warnings.find((q) => q.code === 'scan-left-edge'); assert.match(w?.text || '', /다른 등록이 중앙에 남습니다.*중앙과 엣지가 같은 iDRAC 을 함께 엽니다.*‘10\.9\.15\.1’$/); assert.ok(!codes(x).includes('scan-left')); if (from === 9443) assert.ok(!codes((await look(row, { fullScope: false, ownerTier: false, canView: (v) => v === 'vcE' })).rows[0]).includes('scan-left-edge'), '볼 수 없는 등록의 이름을 말하지 않는다'); });
  await both(() => [f(9443), s(7443)], async () => { assert.ok(!codes((await look(row)).rows[0]).includes('scan-left-edge'), '포트가 다른 장비다'); }); await both(() => [f(9443), s(9443, 'vcD')], async () => { assert.ok(!codes((await look(row)).rows[0]).includes('scan-left-edge'), '다른 법인의 같은 사설 주소'); });
  await both(() => [() => addI('f2', at, { name: 'srv2', serviceTag: 'TAGLF2' }), () => scan(at, 'TAGLF2', '', 'S1')], async () => { const x = (await look([kr('srv2', at, 'TAGLF2')])).rows[0]; assert.equal(x.action, 'update'); assert.ok(!codes(x).includes('scan-left-edge'), '중앙에 두는 행이다'); }); await both(() => [f(9443)], async () => { assert.ok(!codes((await look(row)).rows[0]).includes('scan-left-edge')); });
  wipe();
});

/* ── 판정만(순수) ── */
const key = (h) => String(h).replace(/^https?:\/\//, '').replace(/:\d+$/, ''); const I = (name, serviceTag = '', host = 'x', vcenterId = 'c') => ({ id: `${name}|${host}|${serviceTag}|${vcenterId}`, name, serviceTag, host, vcenterId }); const O = (name, host = 'o1', vcenterId = 'c') => ({ id: `o${name}${host}`, name, host, vcenterId });
const who = (idrs, osrs, { ih = '', ...r }, more = {}) => makeRowIdentity({ idr: idrs, osr: osrs, idracKeyOf: key, hostKeyOf: key, ...more }).of({ name: 'n', vc: 'c', tag: '', oh: '', ...r, ik: key(ih), spot: spotOf(ih) }); const orders = (l, f) => { for (const x of [l, [...l].reverse()]) f(x); };

test('태그가 이 행의 것인 등록이 여럿 — 이름이 같은 것 가운데 이 접속처의 것 › 이름이 같은 것 › OS 주소가 맞는 것 › 이 접속처의 것 · 접속처가 모두 다르면 고르지 않는다', () => {
  const T = 'TAGAAA1'; const a = I('n', T, 'y'); const b = I('n', T, 'x'); orders([a, b], (l) => { assert.equal(who(l, [], { tag: T, ih: 'x' }).exIdr, b); }); const p = I('p', T, 'y'); const q = I('q', T, 'z');
  orders([p, q], (l) => { assert.equal(who(l, [], { tag: T, ih: 'x' }).exIdr, null); const z = who(l, [], { tag: T, ih: 'z' }); assert.deepEqual([z.exIdr, z.sIdr], [q, 3], '태그까지 맞은 것이다'); assert.equal(who(l, [O('p', 'o1')], { tag: T, ih: 'z', oh: 'o1' }).exIdr, p); assert.equal(who([...l, I('n', T, 'w')], [O('p', 'o1')], { tag: T, ih: 'z', oh: 'o1' }).exIdr.name, 'n'); });
  const u = I('u', T, 'y'); orders([p, u], (l) => assert.ok([p, u].includes(who(l, [], { tag: T, ih: 'x' }).exIdr), '모두 한 접속처의 것이면 한 장비를 두 번 등록한 것이다'));
  for (const h of ['x', 'y']) { const [free, mine] = [I('n', T, h, ''), I('n', T, h)]; orders([free, mine], (l) => assert.equal(who(l, [], { tag: T, ih: 'x' }).exIdr, mine, '이름까지 같으면 이 법인의 것')); }
  const [pf, qm] = [I('p', T, 'y', ''), I('q', T, 'z')]; orders([pf, qm], (l) => assert.equal(who(l, [O('p', 'o1'), O('q', 'o1')], { tag: T, ih: 'x', oh: 'o1' }).exIdr, qm, 'OS 주소까지 같으면 이 법인의 것'));
  const bareN = I('n'); const tagN = I('n', T); orders([bareN, tagN], (l) => assert.equal(who(l, [], { tag: T, ih: 'x' }).exIdr, tagN, '이름 · 접속처가 같으면 태그까지 같은 쪽을 고친다'));
});

test('한 접속처의 두 등록에서 고르는 순서 — 이 법인의 것 › OS 등록과 짝인 것 › 이름을 붙인 것 › 나중 것 · 스캔이 읽은 호스트명만으로는 OS 등록을 잇지 않는다', () => {
  const mine = I('p'); const free = I('q', '', 'x', ''); orders([mine, free], (l) => assert.equal(who(l, [O('q')], { ih: 'x' }).exIdr, mine)); const r = I('r'); orders([mine, r], (l) => assert.equal(who(l, [O('p')], { ih: 'x' }).exIdr, mine)); const bare = I('x'); orders([bare, mine], (l) => assert.equal(who(l, [], { ih: 'x' }).exIdr, mine)); assert.equal(who([mine, r], [], { ih: 'x' }).exIdr, r);
  const far = who([free], [O('q', 'o1', 'd')], { ih: 'x', oh: 'o2' }); assert.deepEqual([far.exIdr, far.exOs, far.osPrev], [free, null, null]); const near = who([free], [O('q', 'o1')], { ih: 'x', oh: 'o2' }); assert.deepEqual([near.exIdr, near.exOs, near.osPrev, near.unsure?.name], [free, null, null, 'q'], '이 법인의 것이어도 — 그대로 두고 말한다'); assert.equal(who([free], [O('q', 'o1')], { ih: 'x', oh: 'o1' }).exOs?.name, 'q', '지금 등록된 OS 주소를 적으면 그 등록이다');
});

test('한 접속처에 태그가 다른 등록이 섞여 있다 — 스캔도 태그가 갈리거나 OS 등록과 짝이면 주인 없는 것이 아니라 묻는다 · 볼 수 없는 등록은 이름을 말하지 않는다', () => {
  const A = I('x', 'TAGAAA1'); const B = I('x', 'TAGBBB2'); const S1 = I('s', 'TAGCCC3'); const names = (r) => r.box.map((b) => b.e.name).sort().join();
  orders([A, B], (l) => { const r = who(l, [], { ih: 'x' }); assert.deepEqual([r.exIdr, names(r)], [null, 'x,x'], '스캔 둘의 태그가 다르다'); });
  orders([A, S1], (l) => { assert.equal(who(l, [], { ih: 'x' }).exIdr, A, '주인 없는 스캔 하나'); const r = who(l, [O('x')], { ih: 'x' }); assert.deepEqual([r.exIdr, names(r)], [null, 's,x'], 'OS 등록과 짝인 스캔'); });
  const h = I('숨음', 'TAGDDD4', 'x', ''); const id = makeRowIdentity({ idr: [h, S1], osr: [], idracKeyOf: key, hostKeyOf: key, hiddenEntry: (e) => e === h }); assert.equal(names(id.of({ name: 'n', vc: S1.vcenterId, tag: '', ik: 'x', spot: spotOf('x') })), 's');
});

test('OS 주소의 등록이 앞 장비의 것이다 — 그 이름의 iDRAC 이 이 접속처에 남아 있어도 태그가 이 행과 다르면 앞 서버의 OS 등록을 가져오지 않는다', () => {
  const T = 'TAGTTT1'; const old = I('a', 'TAGAAA1'); const now = I('s', T); const osr = [O('a', 'o1')]; orders([old, now], (l) => { const r = who(l, osr, { tag: T, ih: 'x', oh: 'o1' }); assert.deepEqual([r.exIdr, r.exOs, r.box.map((b) => b.part)], [now, null, ['os']]); });
  orders([I('a'), now], (l) => assert.equal(who(l, osr, { tag: T, ih: 'x', oh: 'o1' }).exOs, osr[0], '태그가 어긋나지 않으면 두 번 등록한 이 장비다'));
});

test('접속처의 색인 — 기본 포트는 적지 않은 것과 같고, 다른 포트의 등록은 주지 않는다 · 읽을 수 없는 주소도 던지지 않는다', () => {
  const l = [I('a', '', 'https://10.0.0.1'), I('b', '', 'https://10.0.0.1:443'), I('c', '', 'https://10.0.0.1:8443'), I('d', '', 'http://10.0.0.1:80')]; const id = makeRowIdentity({ idr: l, osr: [], idracKeyOf: key, hostKeyOf: key }); const at = (h) => id.idracAt(key(h), spotOf(h)).map((e) => e.name).join('');
  assert.deepEqual([at('10.0.0.1'), at('https://10.0.0.1:443'), at('https://10.0.0.1:8443'), at('https://10.0.0.1:9443'), at('10.0.0.2')], ['abd', 'abd', 'c', '', '']); assert.doesNotThrow(() => who([I('z', '', 'https://[bad'), I('y', '', '')], [], { ih: 'https://[bad' }));
});
