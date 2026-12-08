// 랙 실장도 — 2026-12-04 19회차(전체 디버깅 1회차 — 반증 3축) 확정분 수정의 회귀.
//   S19-1 법인 목록 · iDRAC 등록부를 못 읽으면: 목록 · 판 · 전산실 · 엑셀 · 쓰기는 503(빈 목록 · '연결 안 됨' · 미배치 0 으로 단정하지 않는다) ·
//         등록부만 못 읽으면 전산실은 보이되 이어지지 않은 서버는 linkState 'unknown' · 미배치 수 null · 가림 기록 관리(mask-seen · mask.forget)는 503.
//   S19-2 조회 계정 글 가림의 시리얼 재료는 **원장 전 법인**(rack_serial_seen 전부) — 다른 법인 장비의 시리얼을 이 법인 이름 · 이력 · 판에 적으면 그대로 보였다.
//         (가림 '표기' 판정이 아니라 재료의 범위 수정이라 rackMaskMatrix1126 표 대신 여기서 응답 4경로를 본다.)
//   S19-3 판 번호는 법인별 순번 · 되돌리기 · 데모 넣기의 전산실 rev 는 그 전산실의 바닥값 + 1 — 전역 번호 · 전역 최댓값으로 다른 법인의 변경 수가 보였다.
//   S19-4 보이지 않는 글자뿐인 랙 종류 id 는 '종류 없음'(높이 필수 400) — 예전엔 500.
//   L19-1 · L19-2 · W19-1 데모 표시는 서명(넣을 때의 내용)과 같을 때만 · 데이터센터 · 전산실 · 랙 · 랙 종류에도 · 되돌려 같은 내용이면 다시 데모 · 엑셀에도 '(데모)'.
//   L19-3 rack_log(corp_id) 색인.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr19fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const TM = await import(`${S}/rack/textMask.js`);
const JR = await import(`${S}/util/jsonFileRead.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
const { isMockMode } = await import(`${S}/mock/demo/flags.js`);
after(() => R._closeForTest());
const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader(k, v) { this.headers[k] = v; }, set() { return this; }, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin');
const OP_A = U('op-a', 'operator', ['vc-a']);   // kr 만 · 시리얼을 가리는 판본
const VCS = ['a', 'b'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [] }; };
bumpSnap();
setDataSource('live');
for (const [c, v] of [['kr', 'a'], ['us', 'b']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
registry.importServers([{ id: 's-a', name: 'srv-a', host: 'https://idrac-a1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVA0001', vcenterId: 'vc-a' }]);
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const roomOf = (user, id) => call('GET /tools/rack/room/:id', { user, params: { id } });
const W = {};
const revOf = async (room) => (await R.getRoom(room)).room.rev;

test('준비 — kr(서버 2 · 그 밖 1) · us(그 밖 1 — 시리얼 USX0SER77Q)', async () => {
  assert.equal(isMockMode(), false, '전제: 실서비스(데모 표시는 실서비스에서만 실린다)');
  for (const c of ['kr', 'us']) {
    const site = (await okOp({ op: 'site.add', corpId: c, name: `S-${c}` })).id;
    const room = (await okOp({ op: 'room.add', siteId: site, name: `R-${c}` })).id;
    const k = await okOp({ op: 'rack.add', roomId: room, rev: 0, rack: { name: `A-${c}`, heightU: 42 } });
    W[c] = { site, room, rack: k.id, rev: k.rev, u: 0 };
  }
  const put = async (c, place) => { const w = W[c]; w.u += 1; const p = await okOp({ op: 'place.add', rackId: w.rack, rev: w.rev, place: { face: 'full', uStart: w.u, uSize: 1, ...place } }); w.rev = p.rev; return p.id; };
  W.kr.linked = await put('kr', { kind: 'server', label: 'web-1', serial: 'SVA0001' });
  W.kr.lost = await put('kr', { kind: 'server', label: 'web-2', serial: 'NOTREG001Q' });
  W.us.box = await put('us', { kind: 'other', label: 'us-box', serial: 'USX0SER77Q' });
  // 다른 법인(us) 장비의 시리얼을 kr 의 이름에 적는다(옮겨 온 장비 메모 따위)
  W.kr.moved = await put('kr', { kind: 'other', label: 'moved from USX0SER77Q' });
  bumpSnap();
});

// ── S19-4 ──
test('S19-4: 보이지 않는 글자뿐인 랙 종류 id — 높이가 없으면 400(500 아님) · 높이가 있으면 종류 없는 랙', async () => {
  const w = W.kr;
  const bad = await op({ op: 'rack.add', roomId: w.room, rev: await revOf(w.room), rack: { name: 'Z1', typeId: '​' } });
  assert.equal(bad.statusCode, 400, JSON.stringify(bad.body));
  const ok = await op({ op: 'rack.add', roomId: w.room, rev: await revOf(w.room), rack: { name: 'Z2', typeId: '​⁠', heightU: 40 } });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  const rk = (await R.getRoom(w.room)).racks.find((x) => x.name === 'Z2');
  assert.equal(rk.typeId, ''); assert.equal(rk.heightU, 40);
  // 입력 판정 자체(원장의 막음과 따로 — 변이 검증: 입력 판정만 되돌리면 원장 막음이 대신 400 을 내 라우트 시험이 못 가렸다)
  const L = await import(`${S}/rack/layout.js`);
  assert.ok(L.cleanRackInput({ name: 'Z', typeId: '\u200b' }).error, '보이지 않는 글자뿐인 종류 = 종류 없음 → 높이 필수');
  assert.equal(L.cleanRackInput({ name: 'Z', typeId: '\u200b', heightU: 40 }).value?.typeId, '');
  // 원장 함수의 마지막 문(라우트를 거치지 않는 길): 종류도 정수 높이도 없으면 400(NaN · null 높이로 넣지 않는다)
  await assert.rejects(R.addRack({ roomId: w.room, rev: await revOf(w.room), user: 'a', input: { name: 'Z3', typeId: '', heightU: null } }), (e) => e.status === 400);
  await assert.rejects(R.updateRack({ roomId: w.room, rev: await revOf(w.room), user: 'a', id: rk.id, input: { heightU: 40.5 } }), (e) => e.status === 400);
  await okOp({ op: 'rack.remove', id: rk.id, rev: await revOf(w.room) });
});

// ── L19-3 ──
test('L19-3: rack_log(corp_id) 색인이 있다(데모 정리 · 넣기 확인이 법인마다 표를 훑지 않게)', async () => {
  const db = await R.openRackDb();
  assert.ok(db.prepare('PRAGMA index_list(rack_log)').all().some((x) => x.name === 'ix_rack_log_corp'));
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT 1 AS x FROM rack_log WHERE corp_id = 'kr' LIMIT 1").all().map((r) => r.detail).join(' | ');
  assert.match(plan, /ix_rack_log_corp/, plan);
});

// ── S19-2 ──
test('S19-2: 다른 법인 원장의 시리얼을 적은 이름 — 범위 계정의 전산실(이름 · 이력) · 판 목록 · 판 글 · 판 차이 어디에도 원문이 없다(관리자는 그대로)', async () => {
  assert.ok(!registry.loadRegistry().some((s) => String(s.serviceTag).includes('USX0SER77Q')), '전제: 등록부 태그가 아니다(원장 시리얼 기록으로만 가려진다)');
  assert.ok((await R.corpSerials('us')).some((k) => k.includes('usx0ser77q')), '전제: us 원장의 시리얼 기록');
  assert.ok(!(await R.corpSerials('kr')).some((k) => k.includes('usx0ser77q')), '전제: kr 시리얼 기록에는 없다(예전 재료 — 그래서 보였다)');
  const v = await roomOf(OP_A, W.kr.room);
  assert.equal(v.statusCode, 200, JSON.stringify(v.body));
  const label = v.body.places.find((p) => p.id === W.kr.moved).label;
  assert.ok(!label.includes('USX0SER77Q') && label.startsWith('moved from'), label);
  assert.ok(!JSON.stringify(v.body.logs).includes('USX0SER77Q'), '이력 줄');
  const vs = await call('GET /tools/rack/versions', { user: OP_A, query: { corp: 'kr' } });
  assert.equal(vs.statusCode, 200, JSON.stringify(vs.body));
  assert.ok(!JSON.stringify(vs.body).includes('USX0SER77Q'), '판 목록 글');
  const d = await call('GET /tools/rack/versions/:vid', { user: OP_A, params: { vid: String(vs.body.versions[0].id) }, query: { corp: 'kr' } });
  assert.equal(d.statusCode, 200, JSON.stringify(d.body));
  assert.ok(!JSON.stringify(d.body).includes('USX0SER77Q'), '판 글 · 판 차이 이름');
  // 대조: 관리자 판본은 표시 이름을 그대로 보인다(가림은 조회 계정 판본에만)
  const a = await roomOf(ADMIN, W.kr.room);
  assert.equal(a.body.places.find((p) => p.id === W.kr.moved).label, 'moved from USX0SER77Q');
});

test('S19-2: 합친 색인(mergeTagIndexes) = 시리얼을 다 모아 만든 색인(tagIndexOf) — 가림 결과가 같다', async () => {
  const a = ['QX7K13Z9AA', 'ABCD1234', 'RR5ZK'];
  const b = ['USX0SER77Q', 'ABCD1234', '자산9234'];
  const merged = await TM.mergeTagIndexes([TM.tagIndexOf(a), TM.tagIndexOf(b)]);
  const whole = TM.tagIndexOf([...a, ...b]);
  for (const t of ['see QX7K13Z9AA here', 'usx0ser77q / ABCD1234', 'RR5ZK 예비 자산9234', 'none', 'x USX0-SER77Q y']) {
    assert.equal(TM.stripTags(t, merged), TM.stripTags(t, whole), t);
  }
  assert.equal(await TM.mergeTagIndexes([]).then((x) => TM.stripTags('QX7K13Z9AA', x)), 'QX7K13Z9AA', '빈 목록은 아무것도 가리지 않는다');
});

// ── S19-1 ──
const CF = (n) => path.join(tmp, n);
/** 그 파일을 읽기 오류로(디렉터리 = EISDIR — 손상이 아니라 '못 읽음' · 원본을 옮기지 않는다) 두고 fn — 끝나면 되돌리고 시험 시계를 다시 읽기 간격 너머로 보낸다. */
async function unreadable(name, fn, errOf) {
  let clock = Date.now();
  JR._setJsonFileLoadClockForTest(() => clock);
  const keep = fs.readFileSync(CF(name));
  fs.rmSync(CF(name), { force: true }); fs.mkdirSync(CF(name));
  try { await fn(); } finally {
    fs.rmSync(CF(name), { recursive: true, force: true }); fs.writeFileSync(CF(name), keep);
    clock += JR.READ_RETRY_MS + 1000;
    try { errOf(); } finally { JR._setJsonFileLoadClockForTest(); }
  }
}

test('S19-1: 법인 목록(datacenters.json)을 못 읽으면 목록 · 판 · 판 글 · 전산실 · 엑셀 · 쓰기가 503 settingsUnreadable(빈 목록이 아니다) · 랙 종류는 막지 않는다', async () => {
  const vid = String((await R.listVersions('kr'))[0].id);
  await unreadable('datacenters.json', async () => {
    assert.ok(dc.datacentersLoadError(), '전제: 법인 목록을 못 읽는다');
    for (const [key, a] of [
      ['GET /tools/rack', {}], ['GET /tools/rack/versions', { query: { corp: 'kr' } }], ['GET /tools/rack/versions/:vid', { params: { vid }, query: { corp: 'kr' } }],
      ['GET /tools/rack/room/:id', { params: { id: W.kr.room } }], ['GET /tools/rack/room/:id/xlsx', { params: { id: W.kr.room } }],
    ]) {
      for (const user of key.endsWith('/xlsx') ? [ADMIN] : [ADMIN, OP_A]) {   // 엑셀은 data.csv(관리자 전용) 권한
        const r = await call(key, { user, ...a });
        assert.equal(r.statusCode, 503, `${key} ${user.username}: ${JSON.stringify(r.body)}`);
        assert.equal(r.body?.code, 'settingsUnreadable', key);
        assert.ok(!Array.isArray(r.body?.corps) && !Array.isArray(r.body?.places), '본문에 원장 자료를 싣지 않는다');
      }
    }
    const w = await op({ op: 'room.rename', id: W.kr.room, name: 'R-kr-x' });
    assert.equal(w.statusCode, 503, JSON.stringify(w.body));
    assert.equal(w.body?.code, 'settingsUnreadable');
    assert.equal((await R.getRoom(W.kr.room)).room.name, 'R-kr', '쓰지 않았다');
    const t = await op({ op: 'type.add', name: 'T19-45U', heightU: 45 });
    assert.equal(t.statusCode, 200, `랙 종류(전 법인 공용 · 법인 목록과 무관)는 막지 않는다: ${JSON.stringify(t.body)}`);
    await okOp({ op: 'type.remove', id: t.body.id });
  }, () => dc.datacentersLoadError());
  assert.equal(dc.datacentersLoadError() || null, null, '되돌린 파일을 곧바로 읽는다(파일 시각으로 캐시를 가른다)');
  assert.equal((await call('GET /tools/rack', { user: OP_A })).statusCode, 200);
});

test('S19-1: iDRAC 등록부(idrac.json)를 못 읽으면 전산실은 보이되 — 서버 연결은 unknown(연결 안 됨으로 단정 않음) · 미배치 null · 표지 · 가림 기록 관리 503', async () => {
  const before = await roomOf(ADMIN, W.kr.room);
  assert.equal(before.body.places.find((p) => p.id === W.kr.linked).linkState, 'linked', '전제: 등록부 서버와 이어져 있다');
  assert.equal(before.body.places.find((p) => p.id === W.kr.lost).linkState, 'not-found', '전제: 등록부에 없는 태그');
  assert.equal(typeof before.body.unplacedTotal, 'number');
  assert.ok(!('registryUnreadable' in before.body));
  await unreadable('idrac.json', async () => {
    bumpSnap();
    assert.ok(registry.registryLoadError(), '전제: 등록부를 못 읽는다');
    for (const user of [ADMIN, OP_A]) {
      const r = await roomOf(user, W.kr.room);
      assert.equal(r.statusCode, 200, `${user.username}: ${JSON.stringify(r.body)}`);
      const st = (id) => r.body.places.find((p) => p.id === id).linkState;
      assert.equal(st(W.kr.linked), 'unknown', `${user.username}: 등록부를 못 읽어 찾지 못한 서버는 판정 불가`);
      assert.equal(st(W.kr.lost), 'unknown', `${user.username}: 'not-found' 로 단정하지 않는다`);
      assert.equal(r.body.places.find((p) => p.id === W.kr.moved).linkState, 'n/a', '서버가 아닌 장비는 그대로');
      assert.equal(r.body.unplacedTotal, null, '미배치 수를 0 으로 쓰지 않는다');
      assert.equal(r.body.serversNoTag, null);
      assert.deepEqual(r.body.unplaced, []);
      assert.equal(r.body.registryUnreadable, true);
    }
    const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
    assert.equal(seen.statusCode, 503, JSON.stringify(seen.body));
    assert.equal(seen.body?.code, 'registryUnreadable');
    const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'idrac-a1.mgmt.example' }] });
    assert.equal(f.statusCode, 503, JSON.stringify(f.body));
    assert.equal(f.body?.code, 'registryUnreadable', '지금 등록부 값인지 가를 수 없으면 지우지 않는다');
  }, () => registry.registryLoadError());
  bumpSnap();
  const back = await roomOf(ADMIN, W.kr.room);
  assert.equal(back.statusCode, 200);
  assert.equal(back.body.places.find((p) => p.id === W.kr.linked).linkState, 'linked', '되돌린 등록부로 다시 잇는다');
  assert.ok(!('registryUnreadable' in back.body));
});

// ── S19-3 ──
test('S19-3: 판 번호는 법인별 순번 — 다른 법인의 변경이 끼어도 이 법인 번호는 1씩 · 되돌리기 응답 · 이력 글 · 감사도 같은 번호', async () => {
  const l0 = await R.listVersions('kr');
  const ids = l0.map((v) => v.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => b - a), '최신 먼저');
  for (let i = 1; i < ids.length; i += 1) assert.equal(ids[i - 1] - ids[i], 1, `kr 판 번호가 이어진다: ${ids}`);
  for (let i = 0; i < 4; i += 1) await okOp({ op: 'room.rename', id: W.us.room, name: `R-us-${i}` });   // 다른 법인 변경 4번
  await okOp({ op: 'room.rename', id: W.kr.room, name: 'R-kr-2' });
  const l1 = await R.listVersions('kr');
  assert.equal(l1[0].id, l0[0].id + 1, '다른 법인 변경 수만큼 뛰지 않는다');
  const latest = l1[0].id; const target = l1[1].id;
  const r = await okOp({ op: 'version.restore', corpId: 'kr', versionId: target, expectLatestId: latest });
  assert.equal(r.restoredFrom, target); assert.equal(r.latestId, latest + 1);
  assert.equal((await R.getRoom(W.kr.room)).room.name, 'R-kr', '되돌렸다');
  const db = await R.openRackDb();
  assert.ok(db.prepare("SELECT 1 AS x FROM rack_log WHERE corp_id = 'kr' AND detail = ?").get(`판 #${target} 상태로 되돌림`), '이력 글의 번호 = 화면의 판 번호');   // 30회차 R30W-3 — 조사
  // 낡은 최신 번호 · 다른 법인의 판 번호는 거절
  const stale = await op({ op: 'version.restore', corpId: 'kr', versionId: target, expectLatestId: latest });
  assert.equal(stale.statusCode, 409); assert.equal(stale.body.code, 'versionConflict'); assert.equal(stale.body.latestId, latest + 1);
  const usTop = (await R.listVersions('us'))[0].id;
  const miss = await op({ op: 'version.restore', corpId: 'kr', versionId: usTop + 1000, expectLatestId: latest + 1 });
  assert.equal(miss.statusCode, 404, JSON.stringify(miss.body));
});

test('S19-3: 판을 다 지워도 번호가 되돌아가지 않는다(rack_meta vseq) · 업그레이드 전 판은 seq = id(옛 이력 글 번호와 이어진다)', async () => {
  const db = await R.openRackDb();
  const top = (await R.listVersions('kr'))[0].id;
  db.prepare("DELETE FROM rack_version WHERE corp_id = 'kr'").run();
  await okOp({ op: 'room.rename', id: W.kr.room, name: 'R-kr-3' });
  const l = await R.listVersions('kr');
  assert.ok(l.length >= 1 && l.every((v) => v.id > top), `지운 뒤 새 판 번호 ${l.map((v) => v.id)} > ${top}`);
  await okOp({ op: 'room.rename', id: W.kr.room, name: 'R-kr' });
  // 업그레이드 흉내 — seq 가 없던 판
  db.prepare("UPDATE rack_version SET seq = NULL WHERE corp_id = 'us'").run();
  R._closeForTest();
  const db2 = await R.openRackDb();
  const rows = db2.prepare("SELECT id, seq FROM rack_version WHERE corp_id = 'us'").all();
  assert.ok(rows.length && rows.every((x) => x.seq === x.id), JSON.stringify(rows));
  const before = (await R.listVersions('us'))[0].id;
  await okOp({ op: 'room.rename', id: W.us.room, name: 'R-us' });
  assert.equal((await R.listVersions('us'))[0].id, before + 1, '그 다음 판은 이어서');
});

test('S19-3: 되돌리기의 전산실 rev = 그 전산실의 바닥값 + 1 — 다른 법인 전산실 rev 와 무관 · 지웠다 되살린 전산실은 옛 rev 를 받지 않는다 · 업그레이드 전 지운 전산실은 옛 전역 바닥값', async () => {
  for (let i = 0; i < 25; i += 1) await okOp({ op: 'place.update', id: W.us.box, rev: await revOf(W.us.room), place: { note: `n${i}` } });   // us 전산실 rev 를 크게
  const usRev = await revOf(W.us.room);
  const krRev = await revOf(W.kr.room);
  assert.ok(usRev > krRev + 10, `전제: us rev ${usRev} ≫ kr rev ${krRev}`);
  // 전산실 하나 더 — 랙 하나 놓고 판을 남긴 뒤 지운다
  const m2 = (await okOp({ op: 'room.add', siteId: W.kr.site, name: 'R2-kr' })).id;
  const k = await okOp({ op: 'rack.add', roomId: m2, rev: 0, rack: { name: 'B1', heightU: 42 } });
  const withM2 = (await R.listVersions('kr'))[0].id;
  const kr0 = await revOf(W.kr.room);
  await okOp({ op: 'rack.remove', id: k.id, rev: k.rev });
  const m2Last = await revOf(m2);
  await okOp({ op: 'room.remove', id: m2 });
  const latest = (await R.listVersions('kr'))[0].id;
  await okOp({ op: 'version.restore', corpId: 'kr', versionId: withM2, expectLatestId: latest });
  assert.equal(await revOf(W.kr.room), kr0 + 1, '있던 전산실 = 지금 rev + 1(전역 최댓값 + 1 이 아니다)');
  assert.ok(await revOf(W.kr.room) < usRev, '다른 법인 전산실 rev 가 보이지 않는다');
  assert.equal(await revOf(m2), m2Last + 1, '지웠다 되살린 전산실 = 지울 때의 rev + 1(옛 rev 를 다시 받지 않는다)');
  // 업그레이드 전에 지운 전산실(바닥값 행이 없다) — 옛 전역 바닥값(rack_meta.revFloor) + 1
  const l = await R.listVersions('kr');   // l[0] = 되살린 판(전산실 m2 · 랙 B1 이 있다)
  await okOp({ op: 'rack.remove', id: k.id, rev: await revOf(m2) });
  await okOp({ op: 'room.remove', id: m2 });
  const db = await R.openRackDb();
  db.prepare('DELETE FROM rack_room_floor WHERE id = ?').run(m2);
  db.prepare("INSERT INTO rack_meta (k, v) VALUES ('revFloor', 500) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run();
  await okOp({ op: 'version.restore', corpId: 'kr', versionId: l[0].id, expectLatestId: (await R.listVersions('kr'))[0].id });
  assert.equal(await revOf(m2), 501);
  db.prepare("DELETE FROM rack_meta WHERE k = 'revFloor'").run();
});

// ── 데모 표시(L19-1 · L19-2 · W19-1) ──
async function markDemo(kinds) {
  const db = await R.openRackDb();
  const ver = db.prepare("SELECT id FROM rack_version WHERE corp_id = 'kr' ORDER BY id DESC LIMIT 1").get().id;
  const ins = db.prepare('INSERT OR REPLACE INTO rack_demo (kind, id, ver, sig) VALUES (?, ?, ?, ?)');
  for (const [kind, table, id] of kinds) ins.run(kind, id, ver, R.demoSigOf(kind, db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id)));
}

test('L19-1: 데모 표시 — 데이터센터 · 전산실 · 랙 · 장비 · 랙 종류(실서비스 목록 · 전산실 · 남은 개수) · 범위 밖 법인 것은 싣지 않는다', async () => {
  const t = await okOp({ op: 'type.add', name: 'DEMO-42U', heightU: 42 });
  W.type = t.id;
  await markDemo([['site', 'rack_site', W.kr.site], ['room', 'rack_room', W.kr.room], ['rack', 'rack_rack', W.kr.rack], ['place', 'rack_place', W.kr.linked], ['type', 'rack_type', W.type]]);
  const tr = await call('GET /tools/rack', { user: OP_A });
  assert.equal(tr.statusCode, 200);
  assert.deepEqual(tr.body.demoLeft, [{ corpId: 'kr', places: 1, racks: 1, rooms: 1, sites: 1 }]);
  assert.equal(tr.body.sites.find((s) => s.id === W.kr.site).demo, true);
  assert.equal(tr.body.rooms.find((s) => s.id === W.kr.room).demo, true);
  assert.equal(tr.body.types.find((s) => s.id === W.type).demo, undefined, '20회차 R20W-7: 랙 종류에는 싣지 않는다(이름을 고칠 길이 없어 풀 수 없는 표시였다)');
  const v = await roomOf(OP_A, W.kr.room);
  assert.equal(v.body.site.demo, true); assert.equal(v.body.room.demo, true);
  assert.equal(v.body.racks.find((k) => k.id === W.kr.rack).demo, true);
  assert.deepEqual(v.body.places.filter((p) => p.demo).map((p) => p.id), [W.kr.linked]);
  // us 만 보는 계정 — kr 의 표시 · 개수를 싣지 않는다
  const OP_B = U('op-b', 'operator', ['vc-b']);
  const tb = await call('GET /tools/rack', { user: OP_B });
  assert.deepEqual(tb.body.demoLeft, []);
  assert.ok(!tb.body.sites.some((s) => s.demo) && !tb.body.rooms.some((s) => s.demo));
});

test('L19-2: 표시는 서명과 같을 때만 — 이름을 고치면 데모 아님 · 되돌려 같은 이름이면 다시 데모 · 판 되돌리기로 돌아와도 다시 데모(표시를 지우지 않는다)', async () => {
  const flag = async () => { const v = await roomOf(OP_A, W.kr.room); return { rack: v.body.racks.find((k) => k.id === W.kr.rack).demo === true, place: v.body.places.find((p) => p.id === W.kr.linked)?.demo === true }; };
  await okOp({ op: 'rack.update', id: W.kr.rack, rev: await revOf(W.kr.room), rack: { name: 'A-kr-real' } });
  assert.equal((await flag()).rack, false, '이름을 고친 랙은 사람 것');
  await okOp({ op: 'rack.update', id: W.kr.rack, rev: await revOf(W.kr.room), rack: { name: 'A-kr' } });
  assert.equal((await flag()).rack, true, '넣은 이름으로 되돌리면 다시 데모');
  const before = (await R.listVersions('kr'))[0].id;
  await okOp({ op: 'place.update', id: W.kr.linked, rev: await revOf(W.kr.room), place: { label: 'web-1-real' } });
  assert.equal((await flag()).place, false, '이름을 고친 장비는 사람 것');
  await okOp({ op: 'version.restore', corpId: 'kr', versionId: before, expectLatestId: (await R.listVersions('kr'))[0].id });
  assert.equal((await flag()).place, true, '판으로 넣은 내용이 돌아오면 다시 데모(예전엔 고칠 때 표시를 지워 돌아오지 않았다)');
  // 추가 시리얼도 서명에 든다(화면 안내와 같은 기준)
  await okOp({ op: 'place.update', id: W.kr.linked, rev: await revOf(W.kr.room), place: { extraSerials: ['EXTRA19Q1'] } });
  assert.equal((await flag()).place, false, '추가 시리얼을 고쳐도 사람 것');
  await okOp({ op: 'place.update', id: W.kr.linked, rev: await revOf(W.kr.room), place: { extraSerials: [] } });
  assert.equal((await flag()).place, true);
  // 메모만 고치면 그대로 데모
  await okOp({ op: 'place.update', id: W.kr.linked, rev: await revOf(W.kr.room), place: { note: '메모만' } });
  assert.equal((await flag()).place, true);
});

test('W19-1: 엑셀 — 데모 랙 · 장비 · 전산실에 (데모)(엑셀은 data.csv — 관리자 전용)', async () => {
  const ExcelJS = (await import('exceljs')).default;
  for (const user of [ADMIN]) {
    const x = await call('GET /tools/rack/room/:id/xlsx', { user, params: { id: W.kr.room } });
    assert.equal(x.statusCode, 200, JSON.stringify(x.body));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.raw);
    const cells = [];
    wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((c) => cells.push(String(c.value ?? '')))));
    const all = cells.join('\n');
    assert.ok(cells.some((c) => c.includes('A-kr') && c.includes('(데모)')), `${user.username}: 랙 제목 (데모)`);
    assert.ok(cells.some((c) => c.includes('web-1') && c.includes('(데모)')), `${user.username}: 장비 칸 (데모)`);
    assert.ok(!cells.some((c) => c.includes('moved from') && c.includes('(데모)')), '데모가 아닌 장비에는 붙이지 않는다');
    assert.ok(/R-kr.*\(데모\)|\(데모\).*R-kr/.test(all), `${user.username}: 전산실 제목 (데모)`);
  }
});

test('L19-2 업그레이드(20회차 R20L-4 로 바꿈): 서명 없는 옛 표시 — 넣은 판의 내용으로 데이터센터 · 전산실 · 랙 · 장비를 표시 · 판 뒤에 이름을 고친 전산실은 표시는 있되 지금 데모 아님', async () => {
  const db = await R.openRackDb();
  db.prepare('DELETE FROM rack_demo').run();
  const ver = db.prepare("SELECT id FROM rack_version WHERE corp_id = 'kr' ORDER BY id DESC LIMIT 1").get().id;
  db.prepare("INSERT INTO rack_demo (kind, id, ver, sig) VALUES ('place', ?, ?, NULL), ('type', ?, ?, NULL)").run(W.kr.linked, ver, W.type, ver);
  await okOp({ op: 'room.rename', id: W.kr.room, name: 'R-kr-renamed' });   // 판 뒤에 사람이 이름을 고친 전산실 — 표시를 더하지 않는다
  R._closeForTest();
  const db2 = await R.openRackDb();
  const rows = Object.fromEntries(db2.prepare('SELECT kind, id, sig FROM rack_demo').all().map((r) => [`${r.kind}:${r.id}`, r.sig]));
  assert.ok(rows[`place:${W.kr.linked}`], '장비 서명');
  assert.equal(rows[`type:${W.type}`], '', '랙 종류 표시는 서명을 쓰지 않는다(화면에 싣지 않는다 — 정리 판정용)');
  assert.ok(rows[`site:${W.kr.site}`], '데이터센터(넣은 판 내용)');
  assert.ok(rows[`rack:${W.kr.rack}`], '랙(넣은 판 내용)');
  assert.ok(rows[`room:${W.kr.room}`], '전산실도 넣은 판 내용으로 표시(판을 되돌리면 다시 데모 — R20L-4)');
  assert.equal((await roomOf(OP_A, W.kr.room)).body.room.demo, undefined, '판 뒤에 이름을 고친 전산실은 지금 데모가 아니다');
  assert.ok(Object.values(rows).every((s) => typeof s === 'string'), '서명 없는 표시가 남지 않는다');
  await okOp({ op: 'room.rename', id: W.kr.room, name: 'R-kr' });
  assert.equal((await roomOf(OP_A, W.kr.room)).body.room.demo, true, '넣은 이름으로 되돌리면 데모');
});

// 19회차의 'type-kept'(쓰는 랙이 남은 데모 랙 종류를 계속 '(데모)' 로) 는 20회차 R20W-7 · R20L-3 에서 걷었다 — 회귀는 rackR20fix1204.test.js 'R20W-7'.
