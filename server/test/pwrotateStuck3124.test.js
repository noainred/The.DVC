import './_isolateConfig.js';
/**
 * pwrotateStuck3124.test.js — v3.141: 지금 보낼 수 없는 서버 몇 대가 같은 법인의 나머지를 막지 않는다(4차 반증).
 *   ① 단계 고르기(순수) — 허용 시간 밖인 서버 · 보낼 수 없는 서버는 뒤로 미룬다  ② 창이 함께 열리지 않는 서버  ③ 멈췄다 이어 하기  ④ 실행할 곳을 정하지 못한 서버(6차 반증에서 규칙을 하나로 — `runner.previewWave`)  ⑤ 승인을 기다리는 동안 닫힌 허용 시간(판이 낮은 법인 엣지는 `pwrotateRunner3124`)
 * 가짜 통로만 쓴다(`_pwBox.js` · 데이터 소스 live). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true';
const B = await pwBox('pwstuck3124', { source: 'live' });
const { O, R, X, St, db, C, lin, put, reset, mk, st, row, precheck, plan, wave, op } = B;
fs.writeFileSync(path.join(B.tmp, 'settings-owners.txt'), 'alice\nbob\n');
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: ['alice', 'bob'].map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' })) }));
const { REASONS } = await import('../src/pwrotate/classify.js');
const RT = await import('../src/routes/admin/pwrotate.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const chains = new Map();
{ const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
/** 핸들러만 부른다 — { code, body }. */
async function call(key, { id = '', body = {}, query = {}, user = 'alice' } = {}) {
  const [m, p] = key.split(' ');
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, set() { return this; }, json(b) { this.body = b; return this; } };
  await chains.get(key).at(-1)({ method: m.toUpperCase(), route: { path: p }, body, params: { id }, query, user: { username: user }, ip: '127.0.0.1' }, res); return res;
}
const OPS = '/pwrotate/ops/:id';
const auditsOf = (target) => fs.readdirSync(B.tmp).filter((n) => /^audit/.test(n)).flatMap((n) => fs.readFileSync(path.join(B.tmp, n), 'utf8').split('\n')).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } }).filter((a) => a.target === target).map((a) => `${a.action} | ${a.detail}`);
const idle = async (id) => { for (let i = 0; i < 600 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(R.isRunning(id), false); };

const NY = 'America/New_York'; const KR = 'Asia/Seoul'; const real = Date.now;
const hhmm = (tz, off) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(real() + off * 3_600_000));
/** 뉴욕 시각으로는 지금 열려 있고 서울 시각으로는 닫혀 있는 창 — 두 곳이 함께 열리는 때는 없다. */
const nyOnly = (tzByCorp) => ({ enabled: true, start: hhmm(NY, -1), end: hhmm(NY, 1), tz: NY, tzByCorp });
const shutAll = () => ({ enabled: true, start: hhmm(NY, 3), end: hhmm(NY, 5), tz: NY, tzByCorp: {} });
const setLive = (o) => St.saveSettings({ ...St.loadSettings(), ...o });
const ROOT = { accounts: { linuxLogin: ['root'] } };
const bm = (id, corp, ip, o = {}) => { const t = { noChannel: '', port: 22, vcenterId: corp, corp, corpName: `법인 ${corp}`, exec: 'local', ad: 'unknown', twin: null, key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', name: id, hostName: id, ip, ...o }; if (!B.servers.has(ip)) put(t, { acc: { root: C[0] }, log: [] }); return t; };
const fleet = (corp, n) => Array.from({ length: n }, (_, i) => { const t = lin(`${corp}-${i}`, { corp, corpName: `법인 ${corp}`, vcenterId: corp }); put(t, { acc: { root: C[0] }, log: [] }); return t; });
/** 점검과 새 값까지 끝낸 회차 — 목록 전체(all) 가운데 rows 만 넣는다. */
const ready = async (name, all, rows, extra = {}) => { const o = await mk(name, all, { ...ROOT, scope: { keys: rows.map((t) => t.key) }, ...extra }); await precheck(o.id); await plan(o.id); return o.id; };
const changed = (id, list) => list.filter((t) => st(id, t)[0] === 'changed').length;
const srv = (t) => B.servers.get(t.ip);
const code = (want) => (e) => { assert.deepEqual([e.status, e.code], [409, want], e.message); return true; };
/** 더 시작할 것이 없거나 거절될 때까지 누른다 → [시작마다 보낸 대수, 마지막 오류]. */
async function press(id, max = 12) { const sent = []; for (let i = 0; i < max; i += 1) { try { sent.push((await wave(id)).started); } catch (e) { return [sent, e]; } } return [sent, null]; }

/* ═══ ① 단계 고르기 ═══ */

test('① 허용 시간 밖인 서버는 시험 · 비율 단계에서 뒤로 미룬다 — 보낼 수 있는 서버가 모자랄 때만 남는 자리에 들고, 마지막 단계에는 모두 든다(순수)', () => {
  const mk1 = (corp, kind, n) => Array.from({ length: n }, (_, i) => ({ key: `${corp}-${kind}-${i}`, corp, kind, wave: -1, state: 'pending', pre_state: 'pending' }));
  const rows = [...mk1('A', 'bm-linux', 4), ...mk1('A', 'vm-linux', 16), ...mk1('B', 'vm-linux', 8)]; const shut = new Set(['A-bm-linux-0', 'A-bm-linux-1', 'B-vm-linux-0']);
  const pick = (o, list = rows) => O.pickWave(list, { waves: [5, 25, 100], ...O.stageTally(rows), ...o }).map((t) => t.key);
  // 시험 — 법인 · 종류를 돌아가며, 보낼 수 있는 것부터
  assert.deepEqual(pick({ wave: 0, pilotCount: 4, shut }), ['A-bm-linux-2', 'A-vm-linux-0', 'B-vm-linux-1', 'A-bm-linux-3']);
  assert.deepEqual(pick({ wave: 0, pilotCount: 4 }), ['A-bm-linux-0', 'A-vm-linux-0', 'B-vm-linux-0', 'A-bm-linux-1'], '창이 없으면 전과 같다');
  assert.deepEqual(pick({ wave: 0, pilotCount: 4, shut: new Set() }), pick({ wave: 0, pilotCount: 4 }));
  assert.deepEqual(pick({ wave: 0, pilotCount: 3, shut }, rows.slice(0, 3)), ['A-bm-linux-2', 'A-bm-linux-0', 'A-bm-linux-1'], '모자라면 남는 자리에 든다(시작이 몇 대가 창 밖인지 말한다)');
  // 비율 — 법인마다 5% · 25%
  assert.deepEqual(pick({ wave: 1, shut }), ['A-bm-linux-2', 'B-vm-linux-1']);
  assert.deepEqual(pick({ wave: 2, shut }), ['A-bm-linux-2', 'A-vm-linux-0', 'A-vm-linux-1', 'A-vm-linux-2', 'A-vm-linux-3', 'B-vm-linux-1', 'B-vm-linux-2']);
  // 한 부분(등록한 서버)이 모두 창 밖이면 그 몫을 다른 부분으로 채운다 · 한 법인이 통째로 창 밖이면 그대로 든다
  const phys = new Set(rows.filter((t) => t.kind === 'bm-linux').map((t) => t.key)); assert.deepEqual(pick({ wave: 2, shut: phys, corps: new Set(['A']) }), ['A-vm-linux-0', 'A-vm-linux-1', 'A-vm-linux-2', 'A-vm-linux-3', 'A-vm-linux-4']);
  const all = new Set(rows.filter((t) => t.corp === 'B').map((t) => t.key)); assert.deepEqual(pick({ wave: 2, shut: all, corps: new Set(['B']) }), ['B-vm-linux-0', 'B-vm-linux-1']);
  // 보낼 수 없는 서버(stuck)는 허용 시간 밖인 서버보다도 뒤다 — 둘 다인 서버도 맨 뒤
  const stuck = new Map([['A-bm-linux-2', 'exec-none'], ['A-bm-linux-0', 'exec-none']]); assert.deepEqual(pick({ wave: 0, pilotCount: 3, shut, stuck }, rows.slice(0, 4)), ['A-bm-linux-3', 'A-bm-linux-1', 'A-bm-linux-0']); assert.deepEqual(pick({ wave: 0, pilotCount: 4, shut, stuck }, rows.slice(0, 4)), ['A-bm-linux-3', 'A-bm-linux-1', 'A-bm-linux-0', 'A-bm-linux-2']);
  assert.deepEqual(pick({ wave: 1, stuck: new Map(rows.slice(0, 19).map((t) => [t.key, 'x'])) }), ['A-vm-linux-15', 'B-vm-linux-0'], '한 대만 보낼 수 있어도 그 한 대부터'); assert.deepEqual(pick({ wave: 1, stuck: new Map() }), pick({ wave: 1 }));
  // 마지막 단계는 남은 서버 전부 · 사람이 고른 서버는 고른 대로
  assert.equal(pick({ wave: 3, shut }).length, rows.length); assert.deepEqual(pick({ wave: 0, pilotCount: 4, keys: new Set(['A-bm-linux-0', 'B-vm-linux-3']), shut }), ['A-bm-linux-0', 'B-vm-linux-3']);
});

/* ═══ ② 창이 함께 열리지 않는 서버 ═══ */

test('② 허용 시간이 함께 열리지 않는 서버 두 대가 목록 앞에 있어도 같은 법인의 나머지 18대는 끝까지 바뀐다 — 두 대는 마지막에 까닭과 함께 남는다', async () => {
  for (const front of [true, false]) {
    const [A, Z] = [`u-a${+front}`, `u-z${+front}`]; await reset({ window: nyOnly({ [A]: KR }), waves: [5, 25, 100] });
    const vms = fleet(A, 2); const zs = fleet(Z, 18); const regs = vms.map((t, i) => bm(`u${+front}-${i}`, Z, t.ip)); const mine = front ? [...regs, ...zs] : [...zs, ...regs];
    const id = await ready(`창 ${front}`, [...vms, ...mine], mine, { pilotCount: 1 }); const [sent, e] = await press(id);
    assert.deepEqual([sent, changed(id, zs)], [[1, 4, 13], 18], `앞에 있음 = ${front}`); assert.equal(e.code, 'outside-window'); assert.match(e.message, /함께 열리는 때가 없습니다/);
    assert.deepEqual(regs.map((t) => [...st(id, t), row(id, t).wave, row(id, t).sent_at, (srv(t).changed || []).length]), Array(2).fill(['pending', '', -1, null, 0]));
    // 창을 고치면(그 법인도 지금 열림) 새 회차에서 바뀐다 — 앞 회차는 만들 때의 창도 지킨다
    setLive({ window: nyOnly({}) }); await R.closeOp(id); const id2 = await ready(`창 ${front} 다시`, [...vms, ...mine], regs, { pilotCount: 1 }); await press(id2); assert.equal(changed(id2, regs), 2);
  }
});

test('② 마지막 단계의 미리보기는 남은 서버를 모두 세고, 그 가운데 몇 대가 왜 창 밖인지 말한다 — 창 밖인 서버가 남아 있어도 앞 단계는 ‘남은 서버를 모두 바꾸는 시작’ 이 아니다', async () => {
  const [A, Z] = ['u-pa', 'u-pz']; await reset({ window: nyOnly({ [A]: KR }), waves: [50, 100] }); const vms = fleet(A, 2); const zs = fleet(Z, 6); const regs = vms.map((t, i) => bm(`u-p${i}`, Z, t.ip));
  const id = await ready('미리보기', [...vms, ...regs, ...zs], [...regs, ...zs], { pilotCount: 1 }); const look = async () => { const b = (await call(`get ${OPS}/wave-preview`, { id })).body; return [b.wave, b.count, b.isLast, b.outside && [b.outside.n, b.outside.never]]; };
  assert.deepEqual(await look(), [0, 1, false, null]); await wave(id); assert.deepEqual(await look(), [1, 3, false, null]); await wave(id); assert.deepEqual(await look(), [2, 4, true, [2, true]]); const w = await wave(id); assert.deepEqual([w.started, w.outside, changed(id, zs)], [2, 2, 6]);
});

/* ═══ ③ 멈췄다 이어 하기 ═══ */

test('③ 멈춘 단계에 허용 시간이 함께 열리지 않는 서버만 남았으면 그것을 대기로 돌리고 나머지로 간다 — 법인 전체가 밤이면 멈춘 단계를 그대로 두고 기다린다', async () => {
  const [A, Z, Y] = ['u-ra', 'u-rz', 'u-ry']; await reset({ window: nyOnly({ [A]: KR }), waves: [100] }); const vms = fleet(A, 2); const zs = fleet(Z, 4); const ys = fleet(Y, 2); const regs = vms.map((t, i) => bm(`u-r${i}`, Z, t.ip));
  const id = await ready('이어 하기', [...vms, ...regs, ...zs, ...ys], [...regs, ...zs, ...ys]);
  const park = (list, w = 0) => { for (const t of list) db.run("UPDATE op_targets SET wave = ?, pilot = 1, approved = 2 WHERE op_id = ? AND key = ?", w, id, t.key); db.run("UPDATE ops SET status = 'paused', phase = 'wave', wave = ? WHERE id = ?", w, id); };
  const look = async (o = {}) => { const p = await R.previewWave(id, o); return [p.resume, p.rows.length, p.released.length]; };
  // 두 대와 갈 수 있는 한 대가 함께 멈춰 있으면 그대로 이어 한다(창 밖 두 대는 실행이 뺀다)
  park([...regs, zs[0]]); assert.deepEqual(await look(), [true, 3, 0]);
  // 창 밖 두 대만 남았다 — 대기로 돌리고 다음 단계로
  db.run("UPDATE op_targets SET wave = -1 WHERE op_id = ? AND key = ?", id, zs[0].key); let p = await R.previewWave(id); assert.deepEqual([p.resume, p.released.sort(), p.rows.length > 0, p.rows.some((t) => regs.some((r) => r.key === t.key)) && p.wave === 0], [false, regs.map((t) => t.key).sort(), true, false]);
  // 다른 법인만 고른 시작은 전과 같다 · 그 법인에 갈 수 있는 서버가 없으면(모두 넣었으면) 멈춘 단계를 그대로 둔다
  assert.deepEqual(await look({ corps: [Y] }), [false, 2, 2]);
  for (const t of zs) db.run("UPDATE op_targets SET state = 'excluded' WHERE op_id = ? AND key = ?", id, t.key); assert.deepEqual(await look(), [true, 2, 0]); await assert.rejects(R.startWave(id, { by: 'alice' }), code('outside-window')); for (const t of zs) db.run("UPDATE op_targets SET state = 'pending' WHERE op_id = ? AND key = ?", id, t.key);
  // 모두 밤이다 — 멈춘 단계가 다음 단계로 바뀌어 보이지 않는다
  setLive({ window: shutAll() }); assert.deepEqual(await look(), [true, 2, 0]); setLive({ window: nyOnly({ [A]: KR }) });
  const w = await wave(id); assert.equal(w.started > 0, true); const [, e] = await press(id); assert.equal(e.code, 'outside-window'); assert.deepEqual([changed(id, [...zs, ...ys]), changed(id, regs)], [6, 0]);
});

/* ═══ ④ 실행할 곳을 정하지 못한 서버 ═══ */

const none = (list, reason = 'exec-moved') => R._setExecNowForTest(async () => (t) => (list.some((x) => x.key === t.key) ? { reason } : null));
const NO = (why, more = '') => `이번에 들어가는 서버를 모두 지금 보낼 수 없어 시작하지 않았습니다: ${REASONS[why]}${more}`;
const OTHERS = '. 지금 보낼 수 있는 서버가 있는 다른 법인 1곳은 법인을 골라 먼저 이어 갈 수 있습니다';
const state = (id, list) => list.map((t) => st(id, t).join());
/** 이 회차가 저장소에 적은 것 전부(고친 시각만 뺀다) — 거절된 시작은 아무것도 바꾸지 않는다. */
const stored = (id) => JSON.stringify([db.all('SELECT * FROM ops WHERE id = ?', id).map((r) => ({ ...r, updated_at: 0 })), db.all('SELECT * FROM op_targets WHERE op_id = ? ORDER BY seq', id)]);
const refuse = async (id, p, check) => { const was = stored(id); await assert.rejects(p(), check); assert.equal(stored(id), was, '거절된 시작은 아무것도 적지 않는다'); };
const said = (text, want = 'no-exec') => (e) => { code(want)(e); assert.equal(e.message, text); return true; };
const park = (id, list, w) => { for (const t of list) db.run('UPDATE op_targets SET wave = ?, pilot = 1, approved = 2 WHERE op_id = ? AND key = ?', w, id, t.key); db.run("UPDATE ops SET status = 'paused', phase = 'wave', wave = ? WHERE id = ?", w, id); };
const alone = (id) => { setLive({ twoPerson: false }); db.run("UPDATE ops SET cfg = json_set(cfg, '$.settings.twoPerson', json('false')) WHERE id = ?", id); };

test('④ 보낼 곳을 못 정한 서버가 목록 앞에 있어도 나머지는 끝까지 간다 — 못 보낸 서버는 대기로 남아 까닭이 보이고, 까닭이 풀리면 다시 고르지 않아도 다음 시작에 들어간다', async () => {
  await reset({ waves: [5, 25, 100] }); const zs = fleet('u-s', 17); const bad = [101, 102, 103].map((i) => bm(`u-sx${i}`, 'u-s', `10.7.1.${i}`)); const far = bm('u-t0', 'u-t', '10.7.2.1'); const rows = [bad[0], bad[1], ...zs, bad[2], far];
  const id = await ready('못 정함', rows, rows, { pilotCount: 1 }); none([...bad, far]); const go = async () => { const b = (await call(`get ${OPS}/wave-preview`, { id })).body; const r = await call(`post ${OPS}/wave`, { id, body: { seen: { wave: b.wave, count: b.count } } }); await idle(id); return [b, r]; };
  let [b, r] = await go(); assert.deepEqual([b.wave, b.count, b.stuck, b.none, b.passed, r.code, r.body.count, r.body.stuck], [0, 1, null, false, [], 200, 1, 0]);
  // 셋째 법인처럼 보낼 수 있는 서버가 한 대도 없는 법인은 건너뛰고, 그렇게 말한다 — 단계는 법인마다라 그 법인의 순서는 그대로다
  [b, r] = await go(); assert.deepEqual([b.wave, b.count, b.stuck, b.passed, r.body.count], [2, 4, null, [{ corp: 'u-t', name: '법인 u-t', n: 1, stuck: 1 }], 4]);
  [b, r] = await go(); assert.deepEqual([b.wave, b.count, b.stuck.n, b.stuck.all, b.stuck.corps, b.stuck.text, b.none, r.body.count, r.body.stuck], [3, 15, 3, false, [{ corp: 'u-s', name: '법인 u-s', n: 3 }], REASONS['exec-moved'], false, 12, 3]);
  assert.deepEqual([changed(id, zs), state(id, [...bad, far]), bad.map((t) => [row(id, t).wave, row(id, t).pilot, row(id, t).done_at, row(id, t).sent_at])], [17, [...Array(3).fill('pending,exec-moved'), 'pending,'], Array(3).fill([-1, 0, null, null])]);
  assert.match((await op(id)).note, /실행할 곳을 정할 수 없는 서버 3대에는 보내지 않았습니다\(담당 엣지가 바뀜\) — 대기로 남으며, 까닭이 풀리면 다음 시작에 들어갑니다/); assert.equal((await op(id)).status, 'idle'); assert.equal(auditsOf(id).at(-1), '비밀번호 변경 단계 시작 | 단계 3 · 12대 · 실행할 곳을 정하지 못해 보내지 않음 3대');
  // 남은 것이 모두 그렇다 — 거절하고, 다른 법인도 같다는 것을 미리보기가 말한다
  b = (await call(`get ${OPS}/wave-preview`, { id })).body; assert.deepEqual([b.none, b.count, b.stuck.all, b.passed, b.others], [true, 1, true, [{ corp: 'u-s', name: '법인 u-s', n: 3, stuck: 3 }], 0]); await refuse(id, () => R.startWave(id, { by: 'alice' }), said(NO('exec-moved')));
  // 까닭이 풀리면 '다시 대기로' 없이 이어 간다 · 사유도 지워진다
  let mid = null; const real = srv(bad[0]).change; srv(bad[0]).change = () => { mid ??= [row(id, bad[0]).state, row(id, bad[0]).reason]; return 'ok'; };
  none([]); await press(id); srv(bad[0]).change = real; assert.deepEqual([changed(id, rows), state(id, bad)], [rows.length, Array(3).fill('changed,')]); assert.equal(mid?.[1], '', `보내는 동안 앞의 까닭이 남아 있지 않다(${mid})`);
});

test('④ 지금 보낼 수 있는 서버가 하나도 없거나(중앙이 막 켜져 담당을 아직 모름) 사람이 고른 서버를 보낼 수 없으면 까닭을 말하고 거절한다 — 아무것도 적지 않아, 담당이 확인되면 그대로 이어 간다', async () => {
  await reset({ waves: [50, 100] }); const zs = fleet('u-v', 6); const id = await ready('모두 못 정함', zs, zs, { pilotCount: 2 });
  none(zs, 'exec-unverified'); await refuse(id, () => R.startWave(id, { by: 'alice' }), said(NO('exec-unverified')));
  none(zs.slice(0, 2)); await refuse(id, () => R.startWave(id, { by: 'alice', keys: zs.slice(0, 2).map((t) => t.key) }), said(NO('exec-moved')));   // 고른 서버 대신 다른 서버를 바꾸지 않는다
  assert.deepEqual((await R.previewWave(id, { keys: zs.slice(0, 2).map((t) => t.key) })).passed, [], '고른 서버면 법인을 건너뛰지도 않는다');
  // 고른 서버 가운데 일부만 못 보낸다 — 나머지는 간다
  const w = await wave(id, { keys: [zs[0], zs[3]].map((t) => t.key) }); assert.deepEqual([w.started, w.stuck, state(id, [zs[0], zs[3]])], [1, 1, ['pending,exec-moved', 'changed,']]);
  // 까닭이 여럿이면 많은 것부터 — 그 글에는 할 일까지, 나머지는 대수만
  R._setExecNowForTest(async () => (t) => ({ reason: t.key === zs[1].key ? 'exec-none' : 'exec-moved' })); await refuse(id, () => R.startWave(id, { by: 'alice' }), said(NO('exec-moved', `. 그 밖에 ${REASONS['exec-none'].split(' — ')[0]} 1대`)));
  // 등록부를 읽지 못해 담당을 물을 수 없으면 미리보기는 '보낼 수 없음' 이라고 하지 않는다 — 시작이 그 까닭으로 거절한다
  const broken = () => R._setExecNowForTest(async () => { throw new Error('등록부를 읽지 못함'); }); broken(); const pv = await R.previewWave(id); assert.deepEqual([pv.stuck.size, pv.where, pv.rows.length > 0], [0, null, true]); await refuse(id, () => R.startWave(id, { by: 'alice' }), (e) => { assert.notEqual(e.code, 'no-exec'); return true; });
  { let n = 0; R._setExecNowForTest(async () => { n += 1; if (n === 1) throw new Error('등록부를 읽지 못함'); return () => ({ reason: 'exec-moved' }); }); await refuse(id, () => R.startWave(id, { by: 'alice' }), said(NO('exec-moved'))); assert.equal(n, 2, '전제 — 고를 때는 묻지 못했고 시작하기 직전에 물었다'); }
  none([]); await press(id); assert.equal(changed(id, zs), 6);
});

test('④ 승인은 요청한 그 서버들에 듣는다 — 요청 뒤 담당이 어긋나도 다른 서버로 바뀌지 않는다: 모두 못 보내면 요청을 둔 채 까닭을 말하고(확인되면 그대로 승인된다), 일부면 그 서버만 빠진다', async () => {
  await reset({ waves: [50, 100], twoPerson: true }); const ys = fleet('u-w', 30); const id = await ready('승인', ys, ys, { pilotCount: 2 }); await wave(id); setLive({ waves: [5, 100] });   // 승인 없이 닿는 비율을 조였다 — 50% 단계도 승인을 묻는다
  const ask = async () => { const a = await R.startWave(id, { by: 'alice' }); assert.equal(a.needApproval, true); return a; }; let a = await ask(); const asked = (await R.previewWave(id)).rows; assert.equal(asked.length, 13, '전제 — 비율 단계');
  none(ys, 'exec-unverified'); await refuse(id, () => R.approveWave(id, { by: 'bob', digest: a.digest }), said(NO('exec-unverified'))); const gap = async () => (await call(`get ${OPS}/wave-preview`, { id, user: 'bob' })).body; let b = await gap(); assert.deepEqual([b.approvalGap, b.none, b.stuck.n], ['', true, 13]);
  // 요청한 서버 가운데 하나만 못 보내게 됐다 — 새로 고르면 다른 서버가 그 자리에 들어오지만(비율 단계는 보낼 수 있는 서버부터), 승인은 요청한 서버에만 듣는다: 하나만 빠지고 다른 서버는 손대지 않는다
  none([asked[0]]); assert.equal((await R.previewWave(id)).rows.some((t) => t.key === asked[0].key), false, '전제 — 새로 고르면 다르다'); b = await gap(); assert.deepEqual([b.approvalGap, b.count, b.stuck.n, b.none], ['', 13, 1, false]);
  const mine = new Set(asked.map((t) => t.key)); await (await R.approveWave(id, { by: 'bob', digest: a.digest })).done; assert.deepEqual([changed(id, ys), changed(id, ys.filter((t) => mine.has(t.key))), state(id, [asked[0]])], [14, 12, ['pending,exec-moved']]);
  // 못 보내는 서버를 뒤로 미뤄 고른 요청 — 그 서버가 풀린 뒤에 승인해도 요청할 때 고른 서버들이다(풀린 서버가 끼어들지 않는다)
  db.run("UPDATE ops SET cfg = json_set(cfg, '$.settings.waves', json('[80,100]')) WHERE id = ?", id); a = await ask(); const kept = (await op(id)).approvals; assert.deepEqual([a.count, kept.resume, kept.spans.length > 0, kept.spans.length % 2], [10, false, true, 0]); const was = (await gap()).rows; none([]);
  assert.equal((await R.previewWave(id)).rows.some((t) => t.key === asked[0].key), true, '전제 — 새로 고르면 풀린 서버부터'); assert.equal((await gap()).approvalGap, ''); assert.equal(await R.approvalGapOf(await R.previewWave(id)), '', '새로 고른 미리보기를 주어도 요청의 것으로 다시 가린다'); await (await R.approveWave(id, { by: 'bob', digest: a.digest })).done; assert.deepEqual([changed(id, ys), state(id, [asked[0]])], [24, ['pending,exec-moved']]); assert.equal(was, undefined); none([asked[0]]);
  // 전체 단계는 남은 서버 전부라 달라지지 않는다 — 그 서버만 빼고 간다
  a = await ask(); assert.equal(a.count, 6); b = await gap(); assert.deepEqual([b.approvalGap, b.count, b.stuck.n, b.none], ['', 6, 1, false]); const r = await call(`post ${OPS}/approve`, { id, user: 'bob', body: { digest: a.digest } }); assert.deepEqual([r.code, r.body.count, r.body.stuck], [200, 5, 1]); await idle(id); assert.deepEqual([changed(id, ys), state(id, [asked[0]])], [29, ['pending,exec-moved']]);
  assert.match(auditsOf(id).filter((x) => /승인/.test(x)).at(-1), /5대 · 실행할 곳을 정하지 못해 보내지 않음 1대/); none([]); await R.closeOp(id);
});

test('④ 승인 요청은 요청한 때의 단계 그대로다 — 건너뛰었던 법인이 그 사이 보낼 수 있게 돼도, 멈췄던 서버를 대기로 돌리고 낸 요청이어도 다른 단계로 바뀌지 않는다', async () => {
  await reset({ waves: [50, 100], twoPerson: true }); const xs = fleet('q-x', 4); const ys = fleet('q-y', 6); const all = [...xs, ...ys]; const id = await ready('요청 단계', all, all, { pilotCount: 2 }); for (let i = 0; i < 2; i += 1) await wave(id, { corps: ['q-y'] }); assert.deepEqual([changed(id, xs), changed(id, ys)], [0, 3], '전제 — 한 법인만 앞서 갔다');
  none(xs, 'exec-unverified'); let a = await R.startWave(id, { by: 'alice' }); assert.deepEqual([a.needApproval, a.wave, a.count], [true, 2, 3], '앞선 법인의 전체 단계'); none([]); const now = await R.previewWave(id); assert.deepEqual([now.wave, now.rows.length], [1, 2], '전제 — 새로 고르면 뒤처진 법인의 단계다');
  const b = (await call(`get ${OPS}/wave-preview`, { id, user: 'bob' })).body; assert.deepEqual([b.wave, b.count, b.approvalGap], [2, 3, '']); await (await R.approveWave(id, { by: 'bob', digest: a.digest })).done; assert.deepEqual([changed(id, xs), changed(id, ys)], [0, 6]);
  // 멈춘 단계의 서버를 보낼 수 없어 같은 법인의 나머지로 넘어간 요청 — 그 나머지도 막히면 요청을 둔 채 거절한다(멈춘 단계로 되돌아가 다른 요청이 되지 않는다)
  await wave(id, { corps: ['q-x'] }); assert.equal(changed(id, xs), 2); const rest = xs.filter((t) => st(id, t)[0] === 'pending'); park(id, [rest[0]], 1); none([rest[0]]); a = await R.startWave(id, { by: 'alice' }); assert.deepEqual([a.needApproval, a.wave, a.count], [true, 2, 1]);
  none(rest, 'exec-unverified'); await refuse(id, () => R.approveWave(id, { by: 'bob', digest: a.digest }), said(NO('exec-unverified'))); none([]); await (await R.approveWave(id, { by: 'bob', digest: a.digest })).done; assert.deepEqual([changed(id, all), state(id, rest)], [9, ['pending,', 'changed,']]); await R.closeOp(id);
});

test('④ 멈춘 단계를 이어 하며 낸 승인 요청(승인 없이 보낸 누계 때문)도 그 단계의 그 서버들이다 — 앞 판이 적은 요청(이어 하기인지 적혀 있지 않다)도 같다', async () => {
  for (const old of [false, true]) { await reset({ waves: [50, 100], twoPerson: true }); const ys = fleet(`q-r${+old}`, 30); const id = await ready('이어 하기', ys, ys, { pilotCount: 2 }); await wave(id); const left = ys.filter((t) => st(id, t)[0] === 'pending'); const mine = left.slice(4, 17); park(id, mine, 1); setLive({ waves: [5, 100] });
    const a = await R.startWave(id, { by: 'alice' }); assert.deepEqual([a.needApproval, a.wave, a.count], [true, 1, 13]); const ap = (await op(id)).approvals; assert.equal(ap.resume, true); if (old) { const { resume: _r, ...rest } = ap; await O.setOp(id, { approvals: rest }); }
    none(mine); { const x = (await call(`get ${OPS}/wave-preview`, { id, user: 'bob' })).body; assert.deepEqual([x.resume, x.wave, x.count, x.stuck.n, x.none, x.approvalGap], [true, 1, 13, 13, true, ''], '요청한 서버가 모두 막혔다 — 같은 법인의 다른 서버로 바뀌지 않는다'); await refuse(id, () => R.approveWave(id, { by: 'bob', digest: a.digest }), said(NO('exec-moved'))); }
    none([mine[0], ...left.slice(17)]); const b = (await call(`get ${OPS}/wave-preview`, { id, user: 'bob' })).body; assert.deepEqual([b.resume, b.wave, b.count, b.stuck.n, b.approvalGap, b.others], [true, 1, 13, 1, '', 0]);
    await (await R.approveWave(id, { by: 'bob', digest: a.digest })).done; assert.deepEqual([changed(id, mine), changed(id, ys), state(id, [mine[0]]), row(id, mine[0]).wave], [12, 14, ['pending,exec-moved'], -1], `앞 판 ${old}`); none([]); await R.closeOp(id);
  }
});

test('④ 허용 시간 밖인 서버를 뒤로 미뤄 고른 승인 요청 — 그 사이 창이 열려도 요청할 때 고른 그 서버들이다', async () => {
  const [A, Z] = ['s-kr', 's-ny']; await reset({ waves: [50, 100], twoPerson: true }); const vms = fleet(A, 2); const regs = vms.map((t, i) => bm(`s-r${i}`, Z, t.ip)); const zs = fleet(Z, 20); const mine = [...regs, ...zs]; const id = await ready('미룬 요청', [...vms, ...mine], mine, { pilotCount: 2 });
  setLive({ window: nyOnly({ [A]: KR }) }); await wave(id); assert.deepEqual([changed(id, regs), changed(id, zs)], [0, 2], '전제 — 목록 앞의 두 대는 창 밖이라 뒤로 미뤘다'); setLive({ waves: [5, 100] });
  const a = await R.startWave(id, { by: 'alice' }); const ap = (await op(id)).approvals; assert.deepEqual([a.needApproval, a.wave, a.count, Array.isArray(ap.spans)], [true, 1, 9, true]); setLive({ window: { enabled: false } }); assert.equal((await R.previewWave(id)).rows.some((t) => t.key === regs[0].key), true, '전제 — 새로 고르면 앞의 두 대부터');
  assert.equal((await call(`get ${OPS}/wave-preview`, { id, user: 'bob' })).body.approvalGap, ''); await (await R.approveWave(id, { by: 'bob', digest: a.digest })).done; assert.deepEqual([changed(id, regs), changed(id, zs)], [0, 11]); await R.closeOp(id);
});

test('④ 감사 — 보내지 않은 까닭마다 따로 적는다: 허용 시간 밖 · 실행할 곳을 정하지 못함 · 법인 엣지의 판이 낮음', async () => {
  const [A, Z] = ['a-kr', 'a-ny']; await reset({ waves: [100], credSync: true }); const zs = fleet(Z, 5); const night = fleet(A, 1); const all = [...zs, ...night]; const id = await ready('감사', all, all, { pilotCount: 6, splitShared: true });
  for (const t of zs.slice(3)) db.run("UPDATE op_targets SET exec = 'edge:e-old' WHERE op_id = ? AND key = ?", id, t.key); B.E.takeEdgeJobs('e-old', { startAck: true, tls: true, enc: true, demo: null, split: false }); none([zs[2]]); setLive({ window: nyOnly({ [A]: KR }) });
  const b = (await call(`get ${OPS}/wave-preview`, { id })).body; assert.deepEqual([b.count, b.stuck.n, b.outside.n], [6, 3, 1]); const r = await call(`post ${OPS}/wave`, { id, body: { seen: { wave: b.wave, count: b.count } } }); await idle(id); assert.deepEqual([r.code, r.body.count, r.body.stuck, r.body.outside], [200, 2, 3, 1]);
  assert.equal(auditsOf(id).at(-1), '비밀번호 변경 단계 시작 | 단계 0 · 2대 · 허용 시간 밖이라 보내지 않음 1대 · 실행할 곳을 정하지 못해 보내지 않음 1대 · 법인 엣지의 판이 낮아 보내지 않음 2대'); assert.deepEqual(state(id, zs), ['changed,', 'changed,', 'pending,exec-moved', 'pending,edge-old', 'pending,edge-old']); none([]); await R.closeOp(id);
});

test('④ 시작 한 번에 등록부는 한 번만 읽는다 — 보낼 서버를 고를 때 물은 답으로 실행할 곳까지 정한다(고른 뒤에 달리 읽혀 다른 서버가 되지 않게)', async () => {
  await reset(); const all = fleet('A', 6); const id = await ready('한 번만 읽기', all, all, { pilotCount: 3 }); const real = Date.now; const at = real(); let read = 0; R._setExecNowForTest(async () => { read += 1; return () => null; }); Date.now = () => at;   // 답은 1초 동안 쓴다 — 느린 기계에서도 같은 답이 나오게 시계를 세운다
  try { const w = await R.startWave(id, { by: 'alice', ackAttention: true }); assert.equal(read, 1); Date.now = real; await w.done; } finally { Date.now = real; R._setExecNowForTest(async () => () => null); } assert.equal(changed(id, all), 3);
});

test('④ 보낼 곳이 있는 서버는 모두 허용 시간 밖이고 나머지는 보낼 수 없으면 두 까닭을 함께 말하며 시작하지 않는다 — 확인 · 승인을 받고 0대가 시작되지 않는다', async () => {
  const [A, B1] = ['h-a', 'h-b']; await reset({ waves: [50, 100], twoPerson: true }); const xs = fleet(A, 8); const ys = fleet(B1, 8); const all = [...xs, ...ys];
  const id = await ready('겹침', all, all, { pilotCount: 2 }); await wave(id); await wave(id); assert.deepEqual([xs, ys].map((l) => changed(id, l)), [4, 4], '전제 — 전체 단계가 남았다');
  const both = (n, m, why, tail = '') => said(`지금 보낼 수 있는 서버가 없어 시작하지 않았습니다. ${n}대는 변경 허용 시간 밖이고, ${m}대는 보낼 수 없습니다: ${REASONS[why]}${tail}`);
  const shut = () => setLive({ window: nyOnly({ [B1]: KR }) }); const open = () => setLive({ window: { enabled: false } }); const asked = await R.startWave(id, { by: 'alice' }); assert.equal(asked.needApproval, true);
  // 요청한 뒤 한 법인의 창이 닫히고 다른 법인의 담당을 모르게 됐다 — 승인은 거절되고 요청은 그대로 남는다. 승인하기 전에 화면이 알 수 있다
  shut(); none(xs, 'exec-unverified'); const b = (await call(`get ${OPS}/wave-preview`, { id, user: 'bob' })).body; assert.deepEqual([b.none, b.outside.n, b.outside.all, b.stuck.n, b.stuck.all, b.approvalGap], [true, 4, true, 4, false, '']); await refuse(id, () => R.approveWave(id, { by: 'bob', digest: asked.digest }), both(4, 4, 'exec-unverified'));
  // 요청하기 전이면 승인을 묻지 않는다
  await R.cancelApproval(id); await refuse(id, () => R.startWave(id, { by: 'alice' }), both(4, 4, 'exec-unverified'));
  // 멈춘 단계에 못 보내는 두 대와 창 밖 한 대만 남았고 그 법인에 갈 수 있는 서버가 있다 — 멈췄던 것을 대기로 돌리고 갈 수 있는 서버로 간다(예전에는 빼 두고 다시 누르라고 했다)
  const rest = xs.filter((t) => st(id, t)[0] === 'pending'); const night = ys.filter((t) => st(id, t)[0] === 'pending'); none(rest.slice(0, 2)); park(id, [rest[0], rest[1], night[0]], 2); alone(id); const w = await wave(id); assert.deepEqual([w.started, w.outside, w.stuck], [2, 3, 0], '대기로 돌린 셋은 이번에 다시 고르지 않는다');
  assert.deepEqual([state(id, rest), state(id, night)], [['pending,', 'pending,', 'changed,', 'changed,'], Array(4).fill('pending,')]); const w2 = await R.previewWave(id); assert.deepEqual([w2.rows.length, w2.stuck.size], [6, 2]);
  // 창이 열리고 까닭이 풀리면 끝까지 간다
  open(); none([]); await press(id); assert.equal(changed(id, all), 16); await R.closeOp(id);
});

test('④ 두 까닭이 겹친 거절 — 사람이 고른 서버면 그대로 말하고, 허용 시간이 함께 열리는 때가 없는 서버면 기다리면 된다고 하지 않는다', async () => {
  const [A, Z] = ['h-k', 'h-z']; const text = (n, never, m) => `지금 보낼 수 있는 서버가 없어 시작하지 않았습니다. ${n}대는 ${never ? '허용 시간이 함께 열리는 때가 없고' : '변경 허용 시간 밖이고'}, ${m}대는 보낼 수 없습니다: ${REASONS['exec-moved']}`;
  await reset({ window: nyOnly({ [A]: KR }) }); const [xs, zs] = [fleet(A, 4), fleet(Z, 4)]; const all = [...xs, ...zs]; const id = await ready('고른 서버', all, all, { pilotCount: 4 }); const keys = [...xs, ...zs].filter((_, i) => i % 4 < 2).map((t) => t.key); none(zs.slice(0, 2));
  await refuse(id, () => R.startWave(id, { by: 'alice', keys }), said(text(2, false, 2))); await refuse(id, () => R.startWave(id, { by: 'alice', keys: xs.slice(0, 2).map((t) => t.key) }), code('outside-window')); await R.closeOp(id);
  // 같은 주소의 VM 이 다른 법인에 있어 두 창이 함께 열리지 않는 서버
  const vms = fleet('h-ka', 2); await reset({ window: nyOnly({ 'h-ka': KR }) }); const regs = vms.map((t, i) => bm(`h-r${i}`, 'h-kz', t.ip)); const lone = bm('h-r9', 'h-kz', '10.7.9.9'); const id2 = await ready('함께 안 열림', [...vms, ...regs, lone], [...regs, lone], { pilotCount: 3 }); none([lone]);
  await refuse(id2, () => R.startWave(id2, { by: 'alice' }), said(text(2, true, 1))); none([]); await R.closeOp(id2);
});

test('④ 한 법인 전체를 보낼 수 없으면 앞선 법인이 저절로 이어 간다 — 다만 멈춘 단계가 그렇게 막혔으면 풀지 않고, 다른 법인을 골라 먼저 이어 갈 수 있다고 말한다(그 말대로 고르면 간다 · 막힌 법인을 고른 사람에게도 · 승인하는 사람에게는 말하지 않는다)', async () => {
  await reset({ waves: [50, 100], twoPerson: true }); const xs = fleet('g-x', 6); const ys = fleet('g-y', 6); const all = [...xs, ...ys]; const id = await ready('한 법인', all, all, { pilotCount: 2 }); const left = () => [xs, ys].map((l) => l.filter((t) => st(id, t)[0] === 'pending').length);
  await wave(id, { corps: ['g-y'] }); assert.deepEqual(left(), [6, 4]); none(xs, 'exec-unverified'); const w = await wave(id); assert.deepEqual([w.wave, w.started, w.stuck, left(), state(id, xs)], [1, 1, 3, [6, 3], [...Array(3).fill('pending,exec-unverified'), ...Array(3).fill('pending,')]], '같은 단계면 함께 들고, 못 보낸 서버는 까닭과 함께 대기로 남는다'); const on = await R.previewWave(id); assert.deepEqual([on.wave, on.rows.length, on.stuck.size, on.passed], [2, 3, 0, [{ corp: 'g-x', name: '법인 g-x', n: 6, stuck: 6 }]], '골라 주지 않아도 앞선 법인의 다음 단계로 간다'); await refuse(id, () => R.startWave(id, { by: 'alice', corps: ['g-x'] }), said(NO('exec-unverified')));
  // 멈춘 단계(승인받은 단계일 수 있다)가 막혔다
  park(id, xs.slice(0, 2), 1); const pv = await R.previewWave(id); assert.deepEqual([pv.resume, pv.rows.length, pv.others, pv.passed], [true, 2, 1, []]); for (const corps of [undefined, ['g-x'], ['g-x', 'g-y']]) await refuse(id, () => R.startWave(id, { by: 'alice', corps }), said(NO('exec-unverified', OTHERS)));
  alone(id); assert.equal((await wave(id, { corps: ['g-y'] })).started, 3); assert.deepEqual(left(), [6, 0], '골라 시작하면 그 법인은 끝까지 간다'); none([]); await press(id); assert.deepEqual(left(), [0, 0]); await R.closeOp(id);
});

test('④ 멈춘 단계의 일부만 보낼 수 없으면 나머지로 이어 하고, 그 서버는 단계에서 빠져 대기로 남는다', async () => {
  await reset({ waves: [100] }); const zs = fleet('v-z', 4); const id = await ready('일부', zs, zs, { pilotCount: 4 }); park(id, zs.slice(0, 3), 0); none([zs[1]]); const w = await wave(id); assert.deepEqual([w.wave, w.started, w.stuck, state(id, zs)], [0, 2, 1, ['changed,', 'pending,exec-moved', 'changed,', 'pending,']]); assert.equal((await op(id)).status, 'idle'); assert.equal(row(id, zs[1]).wave, -1);
  none([]); await press(id); assert.equal(changed(id, zs), 4); await R.closeOp(id);
});

test('④ 남이 올린 승인 요청이 기다리는 동안의 거절된 시작은 그 요청의 서버를 건드리지 않는다', async () => {
  await reset({ waves: [50, 100], twoPerson: true }); const xs = fleet('w-x', 4); const id = await ready('남의 요청', xs, xs, { pilotCount: 2 }); await wave(id); const a = await R.startWave(id, { by: 'alice' }); assert.deepEqual([a.needApproval, a.count], [true, 2]); const left = xs.filter((t) => st(id, t)[0] === 'pending');
  none([left[0]]); await refuse(id, () => R.startWave(id, { by: 'bob' }), code('approval-pending')); none(left); await refuse(id, () => R.startWave(id, { by: 'bob' }), code('no-exec')); none([]); await (await R.approveWave(id, { by: 'bob', digest: a.digest })).done; assert.equal(changed(id, xs), 4); await R.closeOp(id);
});

/* ═══ ⑤ 승인을 기다리는 동안 닫힌 허용 시간 ═══ */

test('⑤ 승인을 기다리는 동안 허용 시간이 닫혔다 — 요청의 시한 안에 다시 열리지 않으면 그것을 알려(`late`), 기다렸다 승인하라고 하지 않는다', async () => {
  await reset({ waves: [100], twoPerson: true }); const A = 'u-la'; const Z = 'u-lz'; const all = [...fleet(A, 3), ...fleet(Z, 2)]; const id = await ready('시한', all, all, { pilotCount: 2 }); await wave(id);
  const look = async () => { const o = (await call(`get ${OPS}/wave-preview`, { id, user: 'bob' })).body.outside; return o && [o.n, o.all, o.never, o.late]; }; const min = (m) => hhmm(NY, m / 60);
  /** 지금은 닫혀 있고 m 분 뒤에 열리는 창 */
  const opens = (m, o = {}) => setLive({ window: { enabled: true, start: min(m), end: min(m + 180), tz: NY, tzByCorp: {}, ...o } }); const asked = async (ago) => { const { approvals } = await op(id); await O.setOp(id, { approvals: { ...approvals, requestedAt: real() - ago * 60_000 } }); };
  opens(120); assert.deepEqual(await look(), [3, true, false, undefined], '요청이 없으면 시한도 없다'); setLive({ window: { enabled: false } });
  assert.equal((await R.startWave(id, { by: 'alice' })).needApproval, true, '전제'); assert.equal(await look(), null, '열려 있다');
  opens(10); assert.deepEqual(await look(), [3, true, false, undefined], '시한(30분) 안에 열린다'); opens(120); assert.deepEqual(await look(), [3, true, false, true]);
  await asked(25); opens(10); assert.deepEqual(await look(), [3, true, false, true], '남은 5분 안에는 열리지 않는다'); opens(2); assert.deepEqual(await look(), [3, true, false, undefined]);
  await asked(31); opens(120); assert.deepEqual(await look(), [3, true, false, undefined], '시한이 지난 요청 — 화면이 그 사실을 따로 말한다');
  // 법인마다 시간대가 다르다 — 한 곳이라도 시한 안에 열리면 그때 승인하면 된다(나머지는 대기로 남는다) · 열리는 때가 없는 설정은 그 말만 한다
  await asked(0); const both = { [A]: NY, [Z]: KR }; opens(10, { tzByCorp: both }); assert.deepEqual(await look(), [3, true, false, undefined]); opens(120, { tzByCorp: both }); assert.deepEqual(await look(), [3, true, false, true]);
  db.run("UPDATE ops SET cfg = json_set(cfg, '$.settings.window', json(?)) WHERE id = ?", JSON.stringify({ enabled: true, start: min(400), end: min(460), tz: NY, tzByCorp: {} }), id); assert.deepEqual(await look(), [3, true, true, undefined], '두 창이 함께 열리는 때가 없다'); await R.closeOp(id);
});
