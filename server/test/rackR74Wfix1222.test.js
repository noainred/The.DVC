// 랙 실장도 — 2026-12-22 74회차 W 축(화면 · 시험)과 메인이 찾은 것 하나: 안내대로 하면 정말 풀리는가 · 저장하지 못한 서버를 바로 세는가.
//   R74W-1 · W-2(7b · 73회차가 이름만 고침): '설정 › iDRAC 서버 등록에서 켜세요 · 태그를 채우세요 · 법인을 지정하세요' 라고 했지만 그 화면에는 대역 스캔뿐이다(한 대 고치기는 v2.69.1 에 없앴다).
//      베어메탈 스토리지의 '법인' 칸은 SAN 비교용이라 채워도 판정이 달라지지 않는다. 되는 길은 CSV 등록 하나 → 문구를 그 길로 고치고, 그 길이 정말 되는지 여기서 본다.
//   R74W-6: 안내 문구가 말하는 설정 메뉴가 실제로 있는가(맡은 폴더 전부).   R74W-3: 이력의 말이 '다른 주소' 뿐이었다(장비가 바뀐 것도 있다).
//   R74M-4(메인 · v3.94 부터): 같은 iDRAC 이 두 번 등록되어 있으면(파일 등록 + 대역 스캔) 앞 등록으로 비밀번호를 바꾼 뒤 뒤 등록에 옛 비밀번호가 남아 수집이 그것으로 계속 로그인했다.
//   R74W-7: 시험 공백 — 저장하지 못한 서버(unsaved.js) · 공통 값의 근거(credsync.js) · 재검증의 못 읽음.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwRig } from './_pwRig.js';
import { stripComments } from './_stripComments.js';

const G = await pwRig('rackr74w');
const { S, tmp, KS, BM, IDR, HOLD, R, C, L, U, db, fleet, sent, targets, note, run, close, reverify, addI, addB, scan, osOf, idracOf, acct, hold, up } = G;
after(G.done);
const NEW = 'New#Single-Value-77'; const pwOf = (id) => KS.accountById(id).password;
const count = async (op) => Number(/저장하지 못한 서버 (\d+)대/.exec(await note(op))?.[1] || 0);
const mv = (key, host, o = {}) => { const e = osOf(key); const r = BM.saveBmServer({ ...e, host, password: e.password || '', bindApproved: true, ...o }); assert.equal(r.ok, true, JSON.stringify(r)); };
/** 도는 사이 주소가 바뀌어 새 비밀번호를 저장하지 못한 서버 하나. */
const missed = async (n, host) => { const a = addB(n, `${host}.1`); const op = await run(n, [a], { during: () => mv(a, `${host}.9`, { password: 'OLD-1' }) }); assert.equal(await count(op), 1, await note(op)); return { a, op }; };

/* ── R74W-1 · W-2 안내한 길이 정말 되는가 ── */
test('R74W-1 iDRAC 등록 — 꺼짐 · 계정 없음 · 태그 없음 · 법인 없음은 CSV 한 줄로 풀린다', async () => {
  acct('ci', 'idrac', 'root', 'P-ci'); const at = (id) => { const x = idracOf(`idrac:${id}`); return [x.enabled !== false, x.password, x.serviceTag || '', x.vcenterId]; };
  addI('off1', '10.61.1.1', { enabled: false }); await up('off1,vcC,https://10.61.1.1,,,,,,central'); assert.equal(at('off1')[0], false, '칸을 비우면 그대로'); await up('off1,vcC,https://10.61.1.1,,,,,,central,true'); assert.equal(at('off1')[0], true);
  addI('nc1', '10.61.1.2', { password: '' }); assert.equal(at('nc1')[1], ''); await up('nc1,vcC,https://10.61.1.2,ci,,,,,central'); assert.equal(at('nc1')[1], 'P-ci');
  addI('nt1', '10.61.1.3'); await up('nt1,vcC,https://10.61.1.3,,TAG33,,,,central'); assert.equal(at('nt1')[2], 'TAG33');
  addI('nv1', '10.61.1.4', { vcenterId: '' }); await up('nv1,vcC,https://10.61.1.4,,,,,,central'); assert.equal(at('nv1')[3], 'vcC');
});

test('R74W-2 OS 등록을 하나로 못 정함 · 다른 법인 — CSV 의 corp 로 풀린다. 베어메탈 스토리지의 법인 칸(datacenterId)으로는 풀리지 않는다', async () => {
  const T = await import(`${S}/bmusage/targets.js`); const pick = (name, vc, strict = true) => { const p = T.pickOsEntry(T.indexOsHosts(BM.listBmServersRaw()), { name, vc, strict }); return [p.entry?.host || '', p.reason]; };
  acct('co', 'os', 'mon', 'P-co'); const a = addB('amb1', '10.61.2.1', { vcenterId: '' }); addB('amb1', '10.61.2.2', { vcenterId: '' }); assert.deepEqual(pick('amb1', 'vcC'), ['', 'os-ambiguous']);
  mv(a, '10.61.2.1', { datacenterId: 'dc-kr' }); assert.deepEqual(pick('amb1', 'vcC'), ['', 'os-ambiguous'], 'SAN 비교용 칸이다');
  await up('amb1,vcC,,,,10.61.2.1,,co,central'); assert.equal(pick('amb1', 'vcC')[0], '10.61.2.1');
  addB('fo1', '10.61.2.5', { vcenterId: 'vcD' }); assert.deepEqual(pick('fo1', 'vcC'), ['', 'os-foreign']); await up('fo1,vcC,,,,10.61.2.5,,co,central'); assert.equal(pick('fo1', 'vcC')[0], '10.61.2.5');
});

test('R74W-6 안내 문구가 말하는 설정 메뉴는 실제로 있는 이름이다(맡은 폴더 전부)', () => {
  const root = path.resolve(import.meta.dirname, '../..'); const read = (f) => fs.readFileSync(path.join(root, f), 'utf8'); const files = [];
  const walk = (d, ok) => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) { if (ok(e.name) || ok === all) walk(p, all); } else if (ok(e.name) && /\.jsx?$/.test(e.name) && !/\.test\.jsx?$/.test(e.name)) files.push(p); } }; const all = () => true;
  for (const d of ['server/src/bmusage', 'server/src/rack', 'server/src/pwrotate', 'server/src/isidu']) walk(d, all);
  walk('web/src/views/tools', (n) => /^(bm|rack|pw|isidu|isilon|storageauth)/i.test(n)); files.push('server/src/routes/admin/pwrotate.js', 'server/src/routes/api/bmOnboard.js', 'server/src/routes/api/rack.js'); assert.ok(files.length > 150, String(files.length));
  const short = (n) => n.split(/\(| · /)[0].trim(); const set = read('web/src/views/Settings.jsx');
  const menu = [...set.matchAll(/^ {2}\{ k: '[^']*', label: '([^']*)'/gm), ...set.matchAll(/^ {2}\w+: \{ label: '([^']*)'/gm)].map((m) => short(m[1])); assert.ok(menu.length > 50);
  const panels = ['BmOnboardPanel', 'BmKeyOverlaps', 'BmMaintPanel', 'BmPerfRulesPanel'].flatMap((f) => [...read(`web/src/views/tools/${f}.jsx`).matchAll(/<h4[^>]*>([^<{]+)<\/h4>/g)].map((m) => short(m[1]))); assert.ok(panels.includes('CSV'), String(panels));   // 베어메탈 사용률 › 설정 안의 구역
  const portal = ['서비스 점검', '긴급중단'];   // 포탈 전체가 줄여 부르는 이름(이 시험의 대상이 아니다)
  const bad = []; let seen = 0;
  for (const f of files) for (const l of stripComments(read(f)).split('\n')) for (const m of l.matchAll(/설정(?:’|<\/b>)? ?› ?([^\n]{2,40})/g)) {
    seen += 1; const x = m[1]; const own = l.slice(Math.max(0, m.index - 12), m.index).includes('베어메탈 사용률 › ') || /^web\/src\/views\/tools\/[bB]m[^/]*$/.test(f);   // 그 도구의 설정이라고 말했거나 그 도구의 화면 안
    if (![...menu, ...portal, ...(own ? panels : [])].some((n) => x.startsWith(n) || x.startsWith(`‘${n}`))) bad.push(`${f}: 설정 › ${x}`);
  }
  assert.ok(seen > 30, String(seen)); assert.deepEqual(bad, []);
  // 한 대 고치기가 없는 화면을 고치는 곳으로 안내하지 않는다 — 그 화면이 다시 고칠 수 있게 되면 이 시험을 함께 고친다
  assert.doesNotMatch(stripComments(read('web/src/views/IdracAdmin.jsx')), /service_?tag['"]?\s*[:=].*onChange|idrac\/servers\/\$\{/i);
  for (const f of files) assert.doesNotMatch(stripComments(read(f)), /iDRAC (서버 )?(설정|화면|등록)에서 (비밀번호를|계정을 |서비스 ?태그를|켜|등록을 켜|각 서버의|고치)/, f);
  assert.match(read('web/src/views/tools/pwrotate/pwText.js'), /'cur-moved': '다른 주소 · 장비에서/);   // R74W-3
});

/* ── R74M-4 같은 장비의 두 등록 ── */
test('R74M-4 같은 iDRAC 이 두 번 등록되어 있으면 새 비밀번호를 두 등록에 함께 저장한다 — 다른 장비 · 다른 계정 · 다른 법인 엣지의 같은 주소는 건드리지 않는다', async () => {
  const h = '10.62.0.1'; const a = addI('DUPA1', h, { serviceTag: 'DUPA1' }); const b = scan(h, 'DUPA1', 'vcC'); const other = scan('10.62.0.2', 'DUPB1', 'vcC'); const far = addI('DUPFAR', h, { vcenterId: 'vcE', serviceTag: 'DUPFAR' }); const op1 = IDR.addServer({ id: 'DUPOP', name: 'DUPOP', host: `https://${h}`, username: 'operator', password: 'OP-1', vcenterId: 'vcC' }); assert.equal(op1.ok, true);
  assert.equal(IDR.addServer({ id: 'DUPOME', name: 'DUPOME', type: 'ome', host: `https://${h}`, username: 'root', password: 'OME-1', vcenterId: 'vcC' }).ok, true); const INV = await import(`${S}/idrac/invCache.js`); INV.setInventory(h, { system: { serviceTag: 'DUPA1' }, collectedAt: Date.now() });
  const op = await run('dup-i', [a]); assert.equal((await targets(op)).get(a).state, 'changed'); assert.equal(idracOf('idrac:DUPOME').password, 'OME-1', 'OME 연결은 서버가 아니다'); assert.equal(INV.inventoryStale(h, 1e12), false, '포탈이 스스로 바꾼 비밀번호 — 인벤토리를 다시 읽을 까닭이 없다'); const now = fleet.get(h).root; assert.notEqual(now, 'OLD-1');
  assert.deepEqual([a, b, other, far].map((k) => idracOf(k).password === now), [true, true, false, false]); assert.equal(idracOf('idrac:DUPOP').password, 'OP-1'); assert.equal(await count(op), 0, await note(op)); assert.match((await targets(op)).get(a).detail, /같은 주소의 다른 등록\(‘DUPFAR’\)은 서비스 태그가 엇갈려 저장하지 않았습니다/); await close(op);
});

test('R74M-4 OS 등록도 — 포트가 다르면(NAT) 다른 서버다 · 주소가 바뀌어 저장하지 못한 것은 그대로 말한다', async () => {
  const h = '10.62.1.1'; const a = addB('dupo', h); const b = addB('dupo-2', h); const c = addB('dupo-nat', h, { port: 2222 }); const w = addB('dupo-win', h, { os: 'windows' }); const m = addB('dupo-mon', h, { username: 'mon', password: 'M-1' }); fleet.set(h, { root: 'OLD-1' });
  const op = await run('dup-o', [a]); const now = fleet.get(h).root; assert.notEqual(now, 'OLD-1'); assert.deepEqual([a, b, c, w].map((k) => osOf(k).password === now), [true, true, false, false], '포트가 다르거나 Windows(다른 통로)면 다른 등록이다'); assert.equal(osOf(m).password, 'M-1', '다른 계정으로 쓰는 등록'); await close(op);
  const { a: x, op: op2 } = await missed('dupm', '10.62.2'); assert.match((await targets(op2)).get(x).detail, /저장 계정 갱신 안 함\(OS 계정\(서버 등록\)/); await close(op2);
});

test('R74M-4 둘째 등록에 저장하지 못하면 그렇다고 말한다 · 도는 중에 맡은 자리를 모르게 되면 같은 법인 · 같은 장비 번호의 둘째 등록만 고친다(번호를 모르는 다른 법인의 같은 주소는 다른 장비일 수 있다)', async () => {
  const h = '10.62.3.1'; const a = addI('DUPF1', h, { serviceTag: 'DUPF1' }); const b = scan(h, 'DUPF1', 'vcC'); const F = path.join(tmp, 'idrac.json'); const j = JSON.parse(fs.readFileSync(F, 'utf8')); const list = Array.isArray(j) ? j : j.servers; list.find((x) => x.id === h).name = ''; fs.writeFileSync(F, JSON.stringify(j));
  const op = await run('dup-f', [a]); assert.equal(idracOf(a).password, fleet.get(h).root); assert.notEqual(idracOf(b).password, fleet.get(h).root); assert.match((await targets(op)).get(a).detail || '', /저장 계정 갱신 안 함\(iDRAC 계정 — 같은 장비의 다른 등록\(‘https:\/\/10\.62\.3\.1’\)에는 저장하지 못했습니다/, '이름이 없으면 주소'); assert.equal(await count(op), 0); await close(op);
  const h1 = '10.62.3.3'; const o1 = addB('dupf-os', h1); assert.equal(BM.restoreServersRaw([{ ...osOf(o1), id: 'dupf-bad', name: 'dupf · 둘째', mounts: [], vcenterId: 'vcD' }]).ok, true); assert.match(BM.bmServerInputIssue(osOf('bm:dupf-bad')), /마운트/);
  const op1 = await run('dup-fo', [o1]); assert.equal(osOf(o1).password, fleet.get(h1).root); assert.equal(osOf('bm:dupf-bad').password, 'OLD-1'); assert.match((await targets(op1)).get(o1).detail || '', /저장 계정 갱신 안 함\(OS 계정\(서버 등록\) — 같은 장비의 다른 등록\(‘dupf 둘째’\)에는 저장하지 못했습니다/, '번호가 아니라 이름 · 이름 안의 가름표는 메모의 칸을 가르지 않는다'); await close(op1);
  const h2 = '10.62.3.2'; const c = addI('DUPG1', h2, { serviceTag: 'DUPG1' }); const d = scan(h2, 'DUPG1', 'vcC'); const d2 = addI('DUPG2', h2, { serviceTag: 'DUPG1', vcenterId: 'vcD' }); const d3 = addI('DUPG3', h2, { serviceTag: '', vcenterId: 'vcD' }); const V = path.join(tmp, 'vcenters.json'); const keep = fs.readFileSync(V, 'utf8');
  try { const op2 = await run('dup-g', [c], { during: () => { const v = JSON.parse(keep); v.vcenters.find((x) => x.id === 'vcC').collectMode = 'site'; fs.writeFileSync(V, JSON.stringify(v)); } }); assert.equal(idracOf(c).password, fleet.get(h2).root); assert.equal(idracOf(d).password, fleet.get(h2).root); assert.equal(idracOf(d2).password, fleet.get(h2).root); assert.equal(idracOf(d3).password, 'OLD-1'); await close(op2); } finally { fs.writeFileSync(V, keep); }
});

/* ── R74W-7 시험 공백 ── */
test('저장하지 못한 서버 — 비밀번호를 비우며 옮긴 항목 · 엣지로 옮기는 중인 항목도 아직 저장하지 못한 채다', async () => {
  const a = addB('u8', '10.63.8.1'); const op = await run('u8', [a], { during: () => mv(a, '10.63.8.9', { password: '' }) }); assert.equal(osOf(a).password || '', ''); assert.equal(await count(op), 1); await close(op); assert.equal(await count(op), 1);
  const u4 = await missed('u4', '10.63.4'); hold('u4', { os: u4.a }); await close(u4.op); assert.equal(await count(u4.op), 1);
});

test('저장하지 못한 서버 — 처음부터 저장 비밀번호가 없던 항목은 세지 않는다 · 게스트 계정은 여기서 풀지 않는다', async () => {
  const a = addB('u1', '10.63.1.1', { password: '' }); const op = await run('u1', [a]); assert.equal((await targets(op)).get(a).state, 'changed'); assert.equal(await count(op), 0, await note(op)); await close(op);
  const b = addB('u7', '10.63.7.1'); const op7 = await run('u7', [b]); db.run('UPDATE op_targets SET unsaved = ? WHERE op_id = ?', '[["root",[["gpu-guest",""]]]]', op7); assert.match(await U.unsavedCount(db, op7), / 1대/);
});

test('저장하지 못한 서버 — 원장의 값을 풀지 못하면 풀린 것이 아니다', async () => {
  const { a, op } = await missed('u12', '10.63.12'); const r = db.get("SELECT cur FROM ledger WHERE key = ? AND account = 'root'", a); db.run("UPDATE ledger SET cur = ? WHERE key = ? AND account = 'root'", `${r.cur.slice(0, -6)}AAAAAA`, a); assert.match(await U.unsavedCount(db, op), / 1대/);
});

test('공통 iDRAC 계정 — 거부된 로그인은 이 회차가 그 값을 확인한 근거가 아니다', async () => {
  const id = acct('z2', 'idrac', 'root', 'OLD-1'); const a = addI('Z2A', '10.64.0.1'); KS.noteAccountCopies(id, ['Z2A']); await close(await run('z2', [a], { value: NEW })); assert.equal(pwOf(id), NEW, '확인한 값은 갱신한다');
  assert.equal(KS.saveAccount({ id, name: 'z2', kind: 'idrac', username: 'root', password: 'HAND-1' }, { by: 't' }).ok, true);
  const op = await G.mk('z2', [a], { method: 'single', singleScope: 'all' }); db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?, ?, 'root', ?, 'reject', ?)", Date.now(), a, await L.fingerprint(NEW), op.id); const s = await close(op.id); assert.deepEqual([s.idracAccounts.updated, pwOf(id)], [0, 'HAND-1']);
});

test('공통 iDRAC 계정 — 주소와 장비가 함께 바뀐 사본은 확인한 것으로 치지 않는다 · 공통 OS 계정의 확인 서버는 등록부에 있는 것에서 고른다', async () => {
  const id = acct('z6', 'idrac', 'root', 'OLD-1'); const a = addI('Z6A', '10.64.6.1', { serviceTag: 'Z6TAGA' }); const b = addI('Z6B', '10.64.6.2', { serviceTag: 'Z6TAGB' }); KS.noteAccountCopies(id, ['Z6A', 'Z6B']); await close(await run('z6', [a], { value: NEW })); const op = await run('z6', [b], { value: NEW });
  IDR.updateServer('Z6B', { host: 'https://10.64.6.92', serviceTag: 'Z6OTHER', password: NEW }); assert.equal((await close(op)).idracAccounts.updated, 0); assert.equal(pwOf(id), 'OLD-1');
  const oid = acct('z10', 'os', 'root', 'OLD-1'); const x = addB('z10a', '10.64.10.1', { password: '', credRef: oid }); const y = addB('z10b', '10.64.10.2', { password: '', credRef: oid }); const o2 = await run('z10', [x, y], { value: NEW }); await R.closeOp(o2, {}); hold('z10b', { os: y }); const seen = [];
  await C.rejudgeShared('z10', { by: 't', _deps: { saveAccountChecked: async (q) => { seen.push(q.verifyServerId); return { ok: false, code: 'x' }; } } }); assert.deepEqual(seen, [x.slice(3)]);
});

// 마지막(파일을 깨뜨린다)
test('보관 파일을 못 읽으면 — 저장하지 못한 서버가 풀린 것이 아니고, 재검증은 비밀번호를 보내지 않고 말한다', async () => {
  const { a, op } = await missed('u2', '10.63.2'); hold('u2', { os: a }); await close(op); assert.equal(await count(op), 1);
  const f = path.join(tmp, HOLD.HOLD_FILE_NAME); const was = fs.readFileSync(f); fs.writeFileSync(f, '{깨짐'); HOLD._resetMoveHoldForTest(); assert.ok(HOLD.holdLoadError()); const n = sent.length;
  assert.match(String((await reverify(op)).err), /읽지 못/); assert.equal(sent.length, n); assert.match(await U.unsavedCount(db, op), / 1대/); fs.writeFileSync(f, was); HOLD._resetMoveHoldForTest();
});
