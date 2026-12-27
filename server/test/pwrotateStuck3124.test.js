import './_isolateConfig.js';
/**
 * pwrotateStuck3124.test.js — v3.141: 지금 보낼 수 없는 서버 몇 대가 같은 법인의 나머지를 막지 않는다(4차 반증).
 *   ① 단계 고르기(순수) — 허용 시간 밖인 서버는 뒤로 미룬다  ② 창이 함께 열리지 않는 서버  ③ 멈췄다 이어 하기  ④ 실행할 곳을 정하지 못한 서버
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

test('④ 등록이 어긋나 실행할 곳을 못 정한 서버만 뽑힌 시작은 그 법인의 그런 서버를 ‘닿지 못함’ 으로 빼 두고 그렇게 말한다 — 다시 시작하면 나머지로 이어 간다', async () => {
  await reset({ waves: [5, 25, 100] }); const zs = Array.from({ length: 17 }, (_, i) => bm(`u-s${i}`, 'u-s', `10.7.1.${i + 1}`)); const bad = [0, 1].map((i) => bm(`u-sx${i}`, 'u-s', `10.7.1.${i + 101}`)); const tail = bm('u-sx2', 'u-s', '10.7.1.103'); const [far] = [bm('u-t0', 'u-t', '10.7.2.1')];
  const rows = [...bad, ...zs, tail, far]; const id = await ready('못 정함', rows, rows, { pilotCount: 1 }); none([...bad, tail, far]); const state = (list) => list.map((t) => st(id, t).join());
  let r = await call(`post ${OPS}/wave`, { id }); assert.deepEqual([r.code, r.body.code], [409, 'no-exec']);
  assert.equal(r.body.reason, `이번에 들어가는 서버를 어디서 실행할지 정할 수 없어 시작하지 않았습니다 — ${REASONS['exec-moved']} — 그런 서버 3대를 ‘닿지 못함’ 으로 빼 두었습니다. 다시 시작하면 나머지 서버로 이어 갑니다`);
  assert.deepEqual([state([...bad, tail]), state([far, zs[0]])], [Array(3).fill('unreachable,exec-moved'), ['pending,', 'pending,']], '그 법인의 것만 — 뒤에 있는 것도 한 번에'); assert.equal(auditsOf(id).at(-1), '비밀번호 변경 단계 — 시작하지 않음 | 실행할 곳을 정하지 못한 서버 3대를 ‘닿지 못함’ 으로 뺌');
  r = await call(`post ${OPS}/wave`, { id }); assert.deepEqual([r.code, r.body.count], [200, 1]); await idle(id); assert.equal(changed(id, zs), 1);
  // 까닭을 고치고 '다시 대기로' 돌리면 그 서버들도 바뀐다
  none([]); assert.equal((await R.retryTargets(id, [...bad, tail].map((t) => t.key))).reset, 3); await press(id); assert.equal(changed(id, rows), rows.length);
});

test('④ 갈 수 있는 서버가 하나도 없는 법인(담당 엣지를 아직 확인하지 못함) · 사람이 고른 서버 · 승인받은 시작에서는 아무것도 빼지 않는다', async () => {
  await reset({ waves: [50, 100] }); const zs = Array.from({ length: 6 }, (_, i) => bm(`u-v${i}`, 'u-v', `10.7.3.${i + 1}`)); const id = await ready('모두 못 정함', zs, zs, { pilotCount: 2 }); const all = () => zs.map((t) => st(id, t)[0]); const still = Array(6).fill('pending');
  none(zs, 'exec-unverified'); await assert.rejects(R.startWave(id, { by: 'alice' }), (e) => { code('no-exec')(e); assert.equal(e.message, `이번에 들어가는 서버를 어디서 실행할지 정할 수 없어 시작하지 않았습니다 — ${REASONS['exec-unverified']}`); assert.equal('aside' in e, false); return true; }); assert.deepEqual(all(), still);
  none(zs.slice(0, 2)); await assert.rejects(R.startWave(id, { by: 'alice', keys: zs.slice(0, 2).map((t) => t.key) }), code('no-exec')); assert.deepEqual(all(), still, '고른 서버 대신 다른 서버를 바꾸지 않는다'); none([]); await R.closeOp(id);
  // 승인: 요청한 뒤 그 서버들의 담당이 어긋났다 — 승인받은 것과 다른 서버로 바꾸지 않고 요청도 그대로 둔다
  await reset({ waves: [50, 100], twoPerson: true }); const ys = Array.from({ length: 30 }, (_, i) => bm(`u-w${i}`, 'u-w', `10.7.4.${i + 1}`)); const id2 = await ready('승인', ys, ys, { pilotCount: 2 }); await wave(id2); setLive({ waves: [5, 100] });   // 승인 없이 닿는 비율을 조였다 — 50% 단계도 승인을 묻는다
  const a = await R.startWave(id2, { by: 'alice' }); assert.equal(a.needApproval, true); const asked = (await R.previewWave(id2)).rows;
  none(asked); await assert.rejects(R.approveWave(id2, { by: 'bob', digest: a.digest }), code('no-exec')); assert.deepEqual([ys.filter((t) => st(id2, t)[0] === 'pending').length, (await op(id2)).approvals?.digest], [28, a.digest]);
});
