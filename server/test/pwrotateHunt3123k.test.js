// v3.123 — 비밀번호 일괄 변경 점검 7회차: 승인과 보호 설정. 조인 설정은 이미 만든 회차에도 곧바로 듣고, 승인은 승인한 사람이 본 그 요청에만 붙는다.
//   ① 보호 설정은 더 엄격한 쪽  ② 설정을 읽지 못하는 동안  ③ 회차를 나눠도 합쳐 세는 승인  ④ 앞 판의 회차를 한 번 채움  ⑤ 승인 · 취소의 규칙  ⑥ 변경 허용 시간  ⑦ 손대지 않은 서버의 '보냄' 표지  ⑧ 화면에서 본 단계
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openRawDb } from './_rawDb.js';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwhunt3123k');
const { O, R, X, E, St, db, C, lin, put, reset, mk, row, st, age, precheck, plan, wave, verify, op, edgeTurn } = B;
const A = await import('../src/pwrotate/approval.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const SETTINGS = path.join(B.tmp, 'pwrotate-settings.json');
const srv = (o = {}) => ({ acc: { root: C[0] }, ...o });
/** 서버 n대 — 법인은 꼬리표마다 다르다(승인 없이 바꾼 수는 법인마다 최근 7일을 합쳐 세므로, 같은 법인을 쓰면 앞 시험이 보낸 서버가 섞인다). */
const fleet = (tag, n, o = {}) => Array.from({ length: n }, (_, i) => lin(`k-${tag}-${i + 1}`, { corp: `c-${tag}`, corpName: `법인 ${tag}`, vcenterId: `c-${tag}`, ...o }));
const putAll = (rows, o = {}) => rows.map((t, i) => put(t, srv(typeof o === 'function' ? o(i) : o)));
const ready = async (name, rows, extra = {}) => { const o = await mk(name, rows, { accounts: { linuxLogin: ['root'] }, ...extra }); await precheck(o.id); await plan(o.id); return o.id; };
const states = (id) => db.all('SELECT state, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY state', id).reduce((o, r) => ({ ...o, [r.state]: r.n }), {});
const setLive = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const code = (want, status = 409) => (e) => { assert.deepEqual([e.status, e.code], [status, want], e.message); return true; };
/** 지금(UTC)에서 a ~ b 시간 뒤의 창 — 지금이 안이면 a < 0 < b. */
const win = (a, b) => { const at = (h) => new Date(Date.now() + h * 3_600_000).toISOString().slice(11, 16); return { enabled: true, start: at(a), end: at(b), tz: 'UTC', tzByCorp: {} }; };
const OPEN = () => win(-2, 2); const SHUT = () => win(3, 5); const OFF = { enabled: false, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: {} };
const real = Date.now;
/** 시계를 옮긴 채 돈다(밀리초를 더한다). */
const later = async (ms, fn) => { Date.now = () => real() + ms; try { return await fn(); } finally { Date.now = real; } };
/** 그 엣지의 줄에 선 묶음이 있는가. */
const queued = (agent) => E.pendingView().some((j) => j.agent === agent && j.status === 'queued');
/** 2인 승인 설정(배포 기본의 단계). */
const TWO = { twoPerson: true, waves: [5, 25, 100] };

/* ═══ ① 보호 설정은 더 엄격한 쪽 ═══ */

test('① 도는 동안 조인 설정은 다음 묶음부터 듣고, 느슨하게 바꾼 설정은 이미 만든 회차에 듣지 않는다', async () => {
  // 허용 시간 창을 도중에 닫으면 남은 서버는 이 단계에서 빠진다
  await reset({ batchSize: 1, concurrency: 1 }); let rows = fleet('close', 3); putAll(rows, (i) => ({ change: () => { if (i === 0) setLive({ window: SHUT() }); return 'ok'; } }));
  let id = await ready('close', rows); await wave(id);
  assert.deepEqual(states(id), { changed: 1, pending: 2 }); assert.deepEqual(rows.map((t) => row(id, t).wave), [0, -1, -1]); assert.match((await op(id)).note, /허용 시간 밖/);
  await assert.rejects(() => R.startWave(id, { by: 'alice' }), code('outside-window')); setLive({ window: OFF }); await wave(id); assert.deepEqual(states(id), { changed: 3 });
  // 만들 때 켜져 있던 창은 설정에서 꺼도 그 회차에 남는다 · 시도 상한 · 2인 승인도
  await reset({ ...TWO, perAccountTries: 2, perTargetTries: 2, tryWindowMin: 120, window: SHUT() }); rows = fleet('keep', 1); putAll(rows); id = await ready('keep', rows);
  setLive({ twoPerson: false, waves: [100], perAccountTries: 3, perTargetTries: 5, tryWindowMin: 30, window: OFF, breaker: { consecutive: 9, sameReason: 9, minSample: 50, failPct: 80 } });
  let v = (await O.opView(id)).settings; assert.deepEqual([v.twoPerson, v.perAccountTries, v.perTargetTries, v.tryWindowMin, v.waves, v.windows.length], [true, 2, 2, 120, [5, 25, 100], 1]);
  assert.deepEqual((await op(id)).cfg.settings.breaker, St.DEFAULTS.breaker); await assert.rejects(() => R.startWave(id, { by: 'alice' }), code('outside-window'));
  // 거꾸로 — 느슨할 때 만든 회차에 조인 값이 듣는다. 단계 비율은 만들 때 값이다
  await reset({ perAccountTries: 3, perTargetTries: 5, tryWindowMin: 30, batchSize: 7 }); rows = fleet('tight', 2); putAll(rows, { acc: { root: C[4] } }); id = (await mk('tight', rows, { accounts: { linuxLogin: ['root'] } })).id;
  setLive({ ...TWO, perAccountTries: 1, perTargetTries: 1, tryWindowMin: 90, batchSize: 2, breaker: { consecutive: 2, sameReason: 2, minSample: 5, failPct: 5 } }); v = (await O.opView(id)).settings;
  assert.deepEqual([v.twoPerson, v.perAccountTries, v.perTargetTries, v.tryWindowMin, v.waves, v.batchSize, v.windows], [true, 1, 1, 90, [100], 7, []]); assert.deepEqual((await op(id)).cfg.settings.breaker, { consecutive: 2, sameReason: 2, minSample: 5, failPct: 5 });
  await precheck(id); for (const t of rows) assert.deepEqual(B.servers.get(t.ip).log, ['guest:root/1'], '계정당 1번만 넣어 본다');
  // 원래 값은 그대로 저장돼 있다 — 조인 설정을 되돌리면 회차도 만들 때 값으로 돌아간다(회차에 덮어쓰지 않는다)
  setLive({ twoPerson: false, perAccountTries: 3, perTargetTries: 5, tryWindowMin: 30 }); v = (await O.opView(id)).settings; assert.deepEqual([v.twoPerson, v.perAccountTries, v.perTargetTries, v.tryWindowMin], [false, 3, 5, 30]);
});

test('① 도는 동안 조인 차단기 · 시도 상한도 다음 묶음부터 듣는다', async () => {
  await reset({ batchSize: 1, concurrency: 1, breaker: { consecutive: 20, sameReason: 50, minSample: 200, failPct: 90 } });
  const rows = fleet('brk', 8); putAll(rows, (i) => ({ change: () => { if (i === 1) setLive({ breaker: { consecutive: 3, sameReason: 5, minSample: 10, failPct: 30 } }); return 'policy'; } }));
  const id = await ready('brk', rows, { pilotCount: 200 }); await wave(id);
  assert.deepEqual(states(id), { failed: 3, pending: 5 }); assert.equal((await op(id)).cfg.trip.why, 'consecutive'); assert.equal((await op(id)).status, 'paused');
});

test('① 강한 쪽 고르기(순수) — 못 읽은 칸은 있는 쪽, 같은 창은 하나, 승인 없이 닿는 비율은 작은 쪽', () => {
  const base = { ...St.DEFAULTS, ...TWO }; const g = (l, b = base) => St.guardSettings(b, l);
  assert.equal(g({}).twoPerson, true); assert.equal(g(null).perAccountTries, base.perAccountTries); assert.equal(g({ perAccountTries: 1 }, {}).perAccountTries, 1); assert.equal(St.guardSettings(null, null).twoPerson, true, '모르면 켜진 것으로 본다');
  const w = OPEN(); assert.deepEqual(g({ ...base, window: w }, { ...base, window: { ...w } }).windows, [w]); assert.equal(g({ ...base, window: SHUT() }, { ...base, window: w }).windows.length, 2);
  assert.deepEqual(g({ ...base, waves: [5, 10, 100] }).unapprovedPct, 10); assert.equal(g({ ...base, waves: [5, 50, 100] }).unapprovedPct, 25); assert.equal(g({ ...base, waves: [100] }).unapprovedPct, 0); assert.deepEqual(g({ ...base, waves: [100] }).waves, [5, 25, 100]);
});

/* ═══ ② 설정을 읽지 못하는 동안 ═══ */

const corrupt = () => fs.writeFileSync(SETTINGS, '{ 깨진 설정');
const noFile = () => { for (const f of fs.readdirSync(B.tmp)) if (f.startsWith('pwrotate-settings.json')) { try { fs.rmSync(path.join(B.tmp, f), { recursive: true, force: true }); } catch { /* 다음 저장이 덮는다 */ } } };

test('② 설정 파일이 손상되거나 읽히지 않으면 회차 만들기 · 점검 · 변경 · 승인은 503 이고, 검증은 된다. 손상은 저장하면, 읽기 오류는 고치면 풀린다', async () => {
  for (const kind of ['corrupt', 'read-error']) {
    await reset({ ...TWO, window: OFF }); const tag = `bad-${kind}`; const rows = fleet(tag, 3); putAll(rows); const id = await ready(tag, rows, { pilotCount: 1 }); await wave(id);
    db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ? AND state = 'changed'", id); const w = await R.startWave(id, { by: 'alice', ackAttention: true }); assert.equal(w.needApproval, true);
    const [fresh] = fleet(`${tag}-new`, 1); putAll([fresh]);
    if (kind === 'corrupt') corrupt(); else { noFile(); fs.mkdirSync(SETTINGS); }
    const unread = code('settings-unreadable', 503);
    await assert.rejects(() => mk(`${tag}2`, [fresh]), unread); await assert.rejects(() => R.startPrecheck(id, { keys: [rows[1].key] }), unread); await assert.rejects(() => R.startWave(id, { by: 'alice', ackAttention: true }), unread);
    await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest }), unread); assert.equal((await op(id)).approvals.digest, w.digest, '승인 요청은 그대로 남는다');
    const e = St.settingsLoadError(); assert.equal(e.kind, kind); assert.match(e.reason, /회차 만들기 · 사전 점검 · 변경은 시작하지 않습니다\.$/); assert.equal(e.reason.includes(B.tmp), false);
    await verify(id); assert.deepEqual(states(id), { changed: 1, pending: 2 }, '검증은 막지 않는다');
    if (kind === 'corrupt') {
      St.loadSettings(); assert.equal(St.settingsLoadError().at, e.at, '언제부터인지는 다시 읽어도 바뀌지 않는다');
      setLive(TWO);
    } else { assert.throws(() => St.saveSettings(TWO), code('settings-unreadable', 503)); fs.rmdirSync(SETTINGS); St.loadSettings(); assert.equal(St.settingsLoadError(), null); setLive(TWO); }
    assert.equal(St.settingsLoadError(), null); const done = await R.approveWave(id, { by: 'bob', digest: w.digest }); await done.done; assert.deepEqual(states(id), { changed: 3 });
    assert.equal(rows.every((t) => B.servers.get(t.ip).changed.length === 1), true); noFile();
  }
  // 화면에서 저장하지 않고 파일을 제자리에 돌려놓아도 풀린다
  corrupt(); St.loadSettings(); assert.equal(St.settingsLoadError().kind, 'corrupt'); fs.writeFileSync(SETTINGS, JSON.stringify({ ...St.DEFAULTS, batchSize: 3 })); assert.equal(St.readableSettings().batchSize, 3); assert.equal(St.settingsLoadError(), null); noFile();
});

test('② 도는 동안 설정이 깨지면 다음 묶음 앞에서 멈추고, 줄 선 엣지 묶음은 내주지 않는다 — 보내지 않은 서버는 대기로 남아 이어 할 수 있다', async () => {
  await reset({ batchSize: 1, concurrency: 1 }); let rows = fleet('mid', 3); putAll(rows, (i) => ({ change: () => { if (i === 0) corrupt(); return 'ok'; } })); let id = await ready('mid', rows); await wave(id);
  let o = await op(id); assert.equal(o.status, 'paused'); assert.match(o.note, /설정 파일을 읽지 못해 멈췄습니다/); assert.deepEqual(states(id), { changed: 1, pending: 2 });
  setLive({ twoPerson: false }); await wave(id); assert.deepEqual(states(id), { changed: 3 }); noFile();
  // 엣지 — 줄에 선 뒤 깨졌다
  await reset({ batchSize: 2 }); rows = fleet('mide', 2, { exec: 'edge:edge-a' }); putAll(rows); id = (await mk('mide', rows, { accounts: { linuxLogin: ['root'] } })).id;
  let run = await R.startPrecheck(id); await edgeTurn('edge-a'); await run.done; await plan(id); run = await R.startWave(id, { by: 'alice' });
  for (let i = 0; i < 400 && !queued('edge-a'); i += 1) await new Promise((r) => { setTimeout(r, 5); });
  corrupt(); assert.deepEqual(E.takeEdgeJobs('edge-a', { startAck: true, tls: true, enc: true }), []); await run.done; o = await op(id);
  assert.equal(o.status, 'paused'); assert.deepEqual(states(id), { pending: 2 }); assert.match(o.note, /설정 파일을 읽지 못해/); assert.deepEqual(rows.map((t) => row(id, t).sent_at), [null, null]);
  setLive({ twoPerson: false }); run = await R.startWave(id, { by: 'alice' }); await edgeTurn('edge-a'); await run.done; assert.deepEqual(states(id), { changed: 2 }); noFile();
});

/* ═══ ③ 회차를 나눠도 합쳐 세는 승인 ═══ */

/** 그 서버들만 고른 회차 하나를 새 값까지 — 대상 목록은 전부를 준다(범위로 거르기 전의 수가 분모다). */
const slice = (name, all, picked, extra = {}) => ready(name, all, { scope: { keys: picked.map((t) => t.key) }, ...extra });

test('③ 회차를 잘게 나눠도 승인 없이 바꾼 서버를 합쳐 센다 — 정한 비율을 넘기는 시작은 시험 단계라도 승인을 묻고, 까닭을 법인 이름과 대수로 말한다', async () => {
  await reset(TWO); const all = fleet('split', 40); putAll(all); const cut = (i, n = 5) => all.slice(i * 5, i * 5 + n);
  for (const [i, name] of [[0, 'split-A'], [1, 'split-A']]) { const id = await slice(name, all, cut(i, 5).concat(all[39]), { pilotCount: 5 }); const w = await wave(id); assert.equal(w.started, 5, `${name} ${i}`); await R.closeOp(id); }
  // 세 번째 — 다른 작전 이름이어도 최근 7일이면 합친다: 이미 10 + 이번 5 > 10(40대의 25%)
  const id = await slice('split-B', all, cut(2).concat(all[39]), { pilotCount: 5 });
  const w = await R.startWave(id, { by: 'alice' }); assert.deepEqual([w.needApproval, w.wave, w.count, w.why], [true, 0, 5, 'share']);
  assert.equal(w.whyText, '승인 없이 바꾼 서버가 정한 비율을 넘습니다 — 법인 split: 이미 10대에 이번 5대를 더하면 승인 없이 바꿀 수 있는 10대를 넘습니다(대상 40대). 같은 작전의 회차와 최근 7일의 다른 작전을 합쳐 셉니다.');
  const v = await O.opView(id); assert.deepEqual([v.approval.wave, v.approval.count, v.approval.why, v.approval.whyText, v.approval.byCorp], [0, 5, 'share', w.whyText, [{ corp: 'c-split', name: '법인 split', n: 5 }]]); assert.equal(v.wave, -1, '아직 시작하지 않았다'); assert.deepEqual(states(id), { pending: 6 });
  const go = await R.approveWave(id, { by: 'bob', digest: w.digest }); await go.done; assert.equal(go.started, 5); assert.equal(db.get('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND approved = 1', id).n, 5);
  // 승인받은 서버는 세지 않는다 — 누계는 그대로 10 이라, 다음 5대도 다시 묻는다(승인 한 번이 뒤의 시작까지 열지 않는다)
  await R.closeOp(id); const id2 = await slice('split-A', all, cut(3).concat(all[39]), { pilotCount: 5 }); assert.deepEqual((await R.startWave(id2, { by: 'alice' })).whyText, w.whyText); await R.closeOp(id2);
  // 2인 승인을 끈 설정으로 만든 회차는 묻지 않고, 그 서버는 '승인 없이 바꾼 서버' 로 세지 않는다(꺼 둔 동안의 일이다)
  setLive({ twoPerson: false }); const id3 = await slice('split-C', all, cut(4).concat(all[39]), { pilotCount: 5 }); await wave(id3); assert.equal(db.get('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND approved = 0', id3).n, 5); await R.closeOp(id3);
  setLive({ twoPerson: true }); const id4 = await slice('split-A', all, cut(5, 1), {}); const n4 = A.approvalNeed(db, await op(id4), { rows: db.all('SELECT * FROM op_targets WHERE op_id = ?', id4), isLast: false, resume: false }); assert.deepEqual(n4.share.map((s) => [s.sent, s.adding, s.limit, s.total]), [[10, 1, 10, 40]]);
});

test('③ 다른 작전은 최근 7일만, 같은 작전은 기간과 무관하게 센다 · 이미 보낸 서버를 다시 돌리는 것은 새로 세지 않는다 · 종류가 다른 회차는 섞지 않는다', async () => {
  await reset(TWO); const all = fleet('week', 40); putAll(all, (i) => (i === 0 ? { change: 'policy' } : {}));
  const a = await slice('week-A', all, all.slice(0, 11), { pilotCount: 5 }); await wave(a); assert.deepEqual(states(a), { changed: 4, failed: 1, pending: 6 });
  const need = async (id, rows) => A.approvalNeed(db, await op(id), { rows: rows.map((t) => row(id, t)), isLast: false, resume: false }).share.map((s) => [s.sent, s.adding]);
  // 이미 승인 없이 보낸 5대에 다시 보내는 것은 더하지 않는다(실패한 서버를 다시 돌릴 때마다 승인을 묻지 않게) — 40대의 25% = 10대까지
  assert.deepEqual(await need(a, all.slice(0, 10)), []); assert.deepEqual(await need(a, all.slice(0, 11)), [[5, 6]]); assert.deepEqual(await need(a, all.slice(0, 5)), []);
  const b = await slice('week-B', all, all.slice(20, 31), { pilotCount: 5 }); assert.deepEqual(await need(b, all.slice(20, 26)), [[5, 6]]); assert.deepEqual(await need(b, all.slice(20, 25)), []);
  const DAY = 86_400_000; const back = (ms) => { db.run('UPDATE op_targets SET sent_at = sent_at - ? WHERE op_id = ?', ms, a); db.run('UPDATE ops SET updated_at = updated_at - ? WHERE id = ?', ms, a); };
  back(6 * DAY); assert.deepEqual(await need(b, all.slice(20, 26)), [[5, 6]]); back(2 * DAY); assert.deepEqual(await need(b, all.slice(20, 26)), [], '8일 전의 다른 작전');
  // 회차는 최근에 건드렸어도(닫기 · 재검증) 보낸 지 오래된 서버는 세지 않는다
  db.run('UPDATE ops SET updated_at = ? WHERE id = ?', Date.now(), a); assert.deepEqual(await need(b, all.slice(20, 26)), []);
  db.run("UPDATE ops SET campaign = 'week-B' WHERE id = ?", a); assert.deepEqual(await need(b, all.slice(20, 26)), [[5, 6]], '같은 작전은 기간과 무관'); db.run("UPDATE ops SET updated_at = 1 WHERE id = ?", a); assert.deepEqual(await need(b, all.slice(20, 26)), [[5, 6]]);
  db.run("UPDATE ops SET kind = 'esxi' WHERE id = ?", a); assert.deepEqual(await need(b, all.slice(20, 26)), []); db.run("UPDATE ops SET kind = 'os' WHERE id = ?", a);
});

test('③ 정한 수는 법인마다 — 작은 법인은 5대까지, 앞 판이 만든 회차(전체 수 기록 없음)는 그 회차의 대상 수로 본다', async () => {
  await reset({ twoPerson: true, waves: [100] }); const big = fleet('big', 100); const small = fleet('small', 6); const all = [...big, ...small]; putAll(all);
  const id = (await mk('corps', all, { accounts: { linuxLogin: ['root'] }, pilotCount: 11 })).id; const need = async (rows, patch = (o) => o) => A.approvalNeed(db, patch(await op(id)), { rows: rows.map((t) => row(id, t)), isLast: false, resume: false }).share.map((s) => [s.corp, s.name, s.adding, s.limit, s.total]);
  assert.deepEqual(await need([...big.slice(0, 10), ...small.slice(0, 5)]), []);   // 단계가 하나뿐이어도 10% 까지 · 적어도 5대
  assert.deepEqual(await need([...big.slice(0, 11), ...small]), [['c-big', '법인 big', 11, 10, 100], ['c-small', '법인 small', 6, 5, 6]]);
  const old = (o) => { const { corpTotals: _t, ...cfg } = o.cfg; return { ...o, cfg }; }; assert.deepEqual(await need(big.slice(0, 11), old), [['c-big', '법인 big', 11, 10, 100]]);
  assert.equal(A.approvalWhyText({ why: 'share', share: Array.from({ length: 5 }, (_, i) => ({ name: `법인${i}`, sent: 1234, adding: 1, limit: 2, total: 3 })) }).includes('법인2: 이미 1,234대에') , true); assert.match(A.approvalWhyText({ why: 'share', share: Array.from({ length: 5 }, (_, i) => ({ name: `법인${i}`, sent: 1, adding: 1, limit: 2, total: 3 })) }), / · 2곳 더\. 같은 작전/);
  assert.deepEqual([A.approvalWhyText({ why: 'last' }), A.approvalWhyText({ why: '' }), A.approvalWhyText(null)], ['남은 서버를 모두 바꾸는 시작입니다.', '', '']);
  assert.equal('corpTotals' in (await O.opView(id)).cfg, false, '화면으로 보내지 않는다');
});

test('③ 승인 판정의 경계 — 정한 수는 올림이고 딱 맞으면 넘지 않은 것이다 · 빈 단계 · 이미 승인받은 서버 · 새로 더하는 서버가 없는 시작은 묻지 않는다', async () => {
  await reset(TWO); const rows = fleet('edge', 41); putAll(rows); const [off] = fleet('edge-off', 1, { corp: 'c-edge', channel: 'none', noChannel: 'powered-off' });
  const id = (await mk('edge', [...rows, off], { accounts: { linuxLogin: ['root'] }, pilotCount: 1 })).id; const o = await op(id); assert.deepEqual(o.cfg.corpTotals, { 'c-edge': 41 }, '바꿀 통로가 없는 서버는 전체에 넣지 않는다');
  const pick = (n, patch = {}) => rows.slice(0, n).map((t) => ({ ...row(id, t), ...patch })); const need = (list, pv = {}) => A.approvalNeed(db, o, { rows: list, isLast: false, resume: false, ...pv });
  assert.equal(need(pick(11)).need, false, '41대의 25% = 10.25 → 11대까지'); assert.deepEqual(need(pick(12)).share.map((x) => [x.sent, x.adding, x.limit, x.total]), [[0, 12, 11, 41]]);
  assert.equal(need([], { isLast: true }).need, false); assert.equal(need(pick(1), { isLast: true }).why, 'last'); assert.equal(need(pick(12, { approved: 1 })).need, false); assert.equal(need(pick(12, { approved: 0 })).need, true, '2인 승인이 꺼져 있던 시작에 들어갔던 서버를 켠 뒤 다시 넣는 것은 센다');
  // 이미 정한 수를 넘겨 보낸 뒤(비율을 나중에 조인 회차)에도 그 서버들에 다시 보내는 것은 묻지 않는다 — 한 대라도 더하면 묻는다
  for (const t of rows.slice(0, 20)) db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', Date.now(), id, t.key);
  assert.equal(need(pick(20)).need, false); assert.deepEqual(need(pick(21)).share.map((x) => [x.sent, x.adding]), [[20, 1]]);
});

test('③ 대상이 많아도(2만 대 · 회차 40개) 승인 판정이 서버 수만큼 저장소를 읽지 않는다(한 번 + 많아야 회차마다 한 번)', async () => {
  await reset(TWO); const rows = fleet('perf', 5, { seat: { host: '', vcUuid: 'vc-uuid-perf', vcAddr: 'https://10.1.0.9', vmUuid: '', spot: '' } }).map((t) => ({ ...t, reg: t.key })); const id = (await mk('perf', rows)).id; const base = await op(id);   // vCenter 를 알면 앞 회차마다 그 법인의 한 줄을 읽어 견준다
  db.tx(() => {
    for (let o = 0; o < 40; o += 1) {
      db.run("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, created_at, updated_at) VALUES (?, ?, 'os', 'fleet', 'done', 'wave', 0, '{}', ?, ?)", `perf-${o}`, o % 2 ? 'perf' : `perf-other-${o}`, Date.now(), Date.now());
      for (let i = 0; i < 500; i += 1) db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, state, wave, sent_at) VALUES (?, ?, ?, 'c-perf', 'local', 'vm-linux', 'guest', 'x', 'changed', 0, ?)", `perf-${o}`, `vm:vc1:perf-${o}-${i}`, i, Date.now());
    }
  });
  const list = rows.map((t) => row(id, t)); let reads = 0; const { all, get } = db;   // 절대 시간으로 재지 않는다 — 다른 일로 바쁜 컴퓨터에서만 실패한다
  db.all = (...a) => { reads += 1; return all(...a); }; db.get = (...a) => { reads += 1; return get(...a); };
  let r; try { r = A.approvalNeed(db, base, { rows: list, isLast: false, resume: false }); } finally { Object.assign(db, { all, get }); }
  assert.equal(r.share[0].sent, 20_000); assert.ok(reads > 40 && reads <= 1 + 40 + 5, `저장소를 ${reads}번 읽음`);
  for (let o = 0; o < 40; o += 1) { db.run('DELETE FROM op_targets WHERE op_id = ?', `perf-${o}`); db.run('DELETE FROM ops WHERE id = ?', `perf-${o}`); }
});

/* ═══ ④ 앞 판의 회차 ═══ */

test('④ 앞 판이 단계에 넣은 서버의 승인 표지를 열 때마다 채운다 — 2인 승인을 꺼 둔 회차 0 · 마지막 단계와 승인받은 단계 1 · 그 밖은 2(승인 없이) · 이미 적힌 표지는 그대로', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123k-old-'));
  try {
    for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
    const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'pwrotate', 'db.js');
    const open = () => { const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `const { pwDb } = await import(${JSON.stringify(SRC)}); const db = await pwDb(); console.log(JSON.stringify(db.all('SELECT op_id, key, approved FROM op_targets ORDER BY op_id, key'))); process.exit(0);`], { env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'live' }, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').at(-1)); };
    open();   // 지금 판의 표를 만든다 → 칸을 떼어 앞 판의 모양으로
    const f = path.join(dir, 'pwrotate.db'); const c = openRawDb(f); c.exec('DROP INDEX idx_opt_unmarked'); c.exec('ALTER TABLE op_targets DROP COLUMN approved');
    const addOp = (id, set, approvals = null) => c.prepare("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, approvals, created_at, updated_at) VALUES (?, 'x', 'os', 'fleet', 'done', 'wave', 0, ?, ?, 1, 1)").run(id, typeof set === 'string' ? set : JSON.stringify({ settings: set }), approvals && JSON.stringify(approvals));
    const addT = (op_, ...waves) => waves.forEach((w, i) => c.prepare("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, state, wave, sent_at) VALUES (?, ?, 0, 'vc1', 'local', 'vm-linux', 'guest', 'x', 'changed', ?, 5)").run(op_, `k${i}`, w));
    addOp('a-off', { twoPerson: false, waves: [5, 100] }); addT('a-off', -1, 0, 1, 2);
    addOp('b-on', { twoPerson: true, waves: [5, 25, 100] }); addT('b-on', -1, 0, 1, 2, 3);
    addOp('c-early', { waves: [5, 25, 100] }, { wave: 1, approvedAt: 7, approvedBy: 'bob' }); addT('c-early', 0, 1, 2);
    addOp('d-asked', { waves: [5, 25, 100] }, { wave: 1, requestedBy: 'alice' }); addT('d-asked', 0, 1);
    addOp('e-broken', '{ 깨짐'); addT('e-broken', 0, 3);
    c.close();
    const of = (rows, id) => rows.filter((r) => r.op_id === id).map((r) => r.approved);
    let rows = open(); assert.deepEqual([of(rows, 'a-off'), of(rows, 'b-on'), of(rows, 'c-early'), of(rows, 'd-asked'), of(rows, 'e-broken')], [[null, 0, 0, 0], [null, 2, 2, 2, 1], [2, 1, 2], [2, 2], [2, 2]]);
    // 앞 판으로 되돌린 동안 넣은 줄은 비어 있다 — 다시 올려 열 때 채운다. 새 판이 적은 표지는 덮지 않는다(재현: 칸을 더할 때 한 번만 채우던 판은 승인받아 바꾼 서버를 승인 없이 바꾼 것으로 셌다)
    { const d = openRawDb(f); d.exec("UPDATE op_targets SET approved = CASE key WHEN 'k4' THEN 2 WHEN 'k1' THEN 0 END WHERE op_id = 'b-on'"); d.close(); } rows = open(); assert.deepEqual(of(rows, 'b-on'), [null, 0, 2, 2, 2]);
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } }
});

test('⑤ 승인 표지 · 시한 · 화면 꼴(순수) — 단계 · 대상 · 방식 · 작전 · 회차가 다르면 표지가 다르다 · 앞 판이 적은 요청의 없는 칸은 모름이다', () => {
  const o = { id: 'pw-1', campaign: 'c', cfg: { method: 'random' } }; const d = A.approvalDigest(o, 1, ['a', 'b']); assert.equal(A.approvalDigest(o, 1, ['b', 'a']), d, '순서는 상관없다');
  for (const x of [[o, 2, ['a', 'b']], [o, 1, ['a', 'c']], [o, 1, ['a']], [{ ...o, id: 'pw-2' }, 1, ['a', 'b']], [{ ...o, campaign: 'd' }, 1, ['a', 'b']], [{ ...o, cfg: { method: 'single' } }, 1, ['a', 'b']]]) assert.notEqual(A.approvalDigest(...x), d);
  const at = 1_000_000; const p = { wave: 2, requestedBy: 'alice', requestedAt: at }; const T = A.APPROVAL_TTL_MS;
  assert.deepEqual([A.approvalPending(p, at + T - 1), A.approvalPending(p, at + T), A.approvalPending({ ...p, approvedBy: 'bob' }, at), A.approvalPending(null)], [true, false, false, false]);
  const v = A.approvalOf({ approvals: p }); assert.deepEqual([v.wave, v.count, v.attention, v.byCorp, v.ackAttention, v.why, v.whyText, v.digest, v.expiresAt, v.expired, v.approvedBy, v.approvedAt], [2, null, null, [], false, '', '', '', at + T, true, '', null]);
  assert.equal(A.approvalOf({ approvals: { ...p, approvedBy: 'bob', approvedAt: at + 5 } }).expired, false, '승인된 기록은 만료되지 않는다'); assert.equal(A.approvalOf({ approvals: null }), null);
  assert.deepEqual(A.byCorpOf([{ corp: 'a', ref: '{}' }, { corp: 'b', ref: '{"corpName":"비"}' }, { corp: 'b', ref: '{}' }, { corp: '', ref: null }]), [{ corp: 'b', name: '비', n: 2 }, { corp: 'a', name: 'a', n: 1 }, { corp: '', name: '법인 미지정', n: 1 }]);
});

/* ═══ ⑤ 승인 · 취소 ═══ */

/** 시험 1대를 마치고 전체 단계의 승인을 요청한 회차(단계는 하나뿐 — 시험 다음이 곧 전체다). */
const LAST = { twoPerson: true, waves: [100] };
const asked = async (tag, n = 6, extra = {}) => { await reset(LAST); const rows = fleet(tag, n); putAll(rows); const id = await ready(tag, rows, { pilotCount: 1, ...extra }); await wave(id); const w = await R.startWave(id, { by: 'alice' }); assert.equal(w.needApproval, true, tag); return { id, rows, w }; };

test('⑤ 승인은 화면에서 본 그 요청에만 — 표지가 다르면 거절하고 요청은 남긴다 · 같은 사람은 403 · 대기 요청이 없으면 409', async () => {
  const { id, w } = await asked('dig'); const ask = async () => (await op(id)).approvals;
  for (const digest of [undefined, '', 'x', w.digest.slice(1), [w.digest], { length: 32 }]) await assert.rejects(() => R.approveWave(id, { by: 'bob', digest }), code('approval-changed')); assert.equal((await ask()).digest, w.digest, '낡은 것은 화면이다 — 요청은 남는다');
  for (const by of ['alice', 'ALICE', '']) await assert.rejects(() => R.approveWave(id, { by, digest: w.digest }), code('same-person', 403));
  const go = await R.approveWave(id, { by: 'bob', digest: w.digest }); assert.equal(go.requestedBy, 'alice'); await assert.rejects(() => R.approveWave(id, { by: 'carol', digest: w.digest }), (e) => e.status === 409); await go.done;
  assert.deepEqual(states(id), { changed: 6 }); const v = (await O.opView(id)).approval; assert.deepEqual([v.approvedBy, v.expired], ['bob', false]); await assert.rejects(() => R.approveWave(id, { by: 'carol', digest: w.digest }), code('no-pending')); await assert.rejects(() => R.cancelApproval(id), code('no-pending'));
  await R.closeOp(id); assert.equal((await op(id)).approvals, null); await assert.rejects(() => R.approveWave(id, { by: 'carol', digest: w.digest }), (e) => e.status === 409);
});

test('⑤ 그 사이 다시 만들어진 다른 요청은 앞 화면으로 승인되지 않는다(재현 r23)', async () => {
  await reset(LAST); const a = fleet('swap-a', 6); const b = fleet('swap-b', 6); putAll([...a, ...b]); const id = await ready('swap', [...a, ...b], { pilotCount: 2 }); await wave(id);
  const one = await R.startWave(id, { by: 'alice', corps: ['c-swap-a'] }); await R.cancelApproval(id); const two = await R.startWave(id, { by: 'alice', corps: ['c-swap-b'] }); assert.equal(one.needApproval && two.needApproval, true); assert.notEqual(one.digest, two.digest);
  await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: one.digest }), code('approval-changed')); assert.deepEqual((await op(id)).approvals.corps, ['c-swap-b']);
  const go = await R.approveWave(id, { by: 'bob', digest: two.digest }); await go.done; assert.deepEqual(db.all("SELECT DISTINCT corp FROM op_targets WHERE op_id = ? AND wave > 0", id).map((r) => r.corp), ['c-swap-b'], '본 법인만 바뀐다');
});

test('⑤ 시한 30분 · 요청한 사람의 자격 · 요청 뒤 달라진 대상 — 그때마다 지우고 까닭을 말한다', async () => {
  let { id, w, rows } = await asked('ttl'); const gone = async () => assert.equal((await op(id)).approvals, null);
  await later(A.APPROVAL_TTL_MS - 5_000, async () => { assert.equal((await O.opView(id)).approval.expired, false); assert.equal((await O.listOps()).find((o) => o.id === id).approvalPending, true); });
  await later(A.APPROVAL_TTL_MS, async () => {
    assert.deepEqual([(await O.opView(id)).approval.expired, (await O.listOps()).find((o) => o.id === id).approvalPending], [true, false]);
    await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest }), code('approval-expired')); await gone();
  });
  w = await R.startWave(id, { by: 'alice' }); await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest, requesterOk: (n) => { assert.equal(n, 'alice'); return false; } }), code('requester-lost')); await gone();
  // 자격을 확인하지 못하면(던짐) 승인하지도 지우지도 않는다
  w = await R.startWave(id, { by: 'alice' }); await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest, requesterOk: () => { throw new Error('목록을 읽지 못함'); } }), /읽지 못함/); assert.equal((await op(id)).approvals.digest, w.digest);
  // 요청 뒤 대상이 달라졌다 — 한 대가 빠졌다
  db.run("UPDATE op_targets SET state = 'excluded' WHERE op_id = ? AND key = ?", id, rows[5].key); await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest, requesterOk: () => true }), code('approval-changed')); await gone(); assert.equal(rows.slice(1).every((t) => !B.servers.get(t.ip).changed), true);
});

test('⑤ 요청 뒤 확인이 필요한 서버가 늘면 그 승인은 무효다 — 줄거나 같으면 그대로 된다', async () => {
  // 6대 가운데 시험 3대(하나는 실패)까지 — 마지막 단계는 확인을 묻는다
  await reset(LAST); const rows = fleet('more', 6); putAll(rows, (i) => (i === 0 ? { change: 'policy' } : {})); const id = await ready('more', rows, { pilotCount: 3 }); await wave(id);
  await assert.rejects(() => R.startWave(id, { by: 'alice' }), (e) => e.needAck === true && e.attention === 1); const set = (s, k) => db.run('UPDATE op_targets SET state = ? WHERE op_id = ? AND key = ?', s, id, k); const ask = () => R.startWave(id, { by: 'alice', ackAttention: true });
  let w = await ask(); assert.deepEqual([(await O.opView(id)).approval.attention, (await O.opView(id)).approval.ackAttention], [1, true]); set('check', rows[1].key);
  await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest }), code('approval-changed')); assert.equal((await op(id)).approvals, null);
  // 수는 같아도 '바뀌었는지 모르는' 서버로 바뀌었으면 무효
  w = await ask(); set('sent', rows[1].key); await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest }), code('approval-changed'));
  // 그 사이 차단기가 다시 멈췄으면(다른 까닭) 무효 · 같은 까닭이면 이미 본 것이다
  const trip = async (t) => { const o = await op(id); await O.setOp(id, { cfg: { ...o.cfg, settings: o.baseSettings, trip: t } }); };
  w = await ask(); await trip({ why: 'rate', at: 1 }); await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest }), code('approval-changed'));
  w = await ask(); set('changed', rows[1].key); const go = await R.approveWave(id, { by: 'bob', digest: w.digest }); await go.done; assert.deepEqual(states(id), { changed: 5, failed: 1 });
});

test('⑤ 다른 사람의 요청이 기다리는 동안에는 시작하지 않는다 · 본인은 다시 요청할 수 있다 · 시험 단계의 요청은 고른 서버를 기억한다', async () => {
  const { id, w } = await asked('other'); await assert.rejects(() => R.startWave(id, { by: 'bob' }), code('approval-pending')); assert.equal((await op(id)).approvals.digest, w.digest);
  const again = await R.startWave(id, { by: 'Alice' }); assert.equal(again.digest, w.digest); assert.equal((await op(id)).approvals.requestedBy, 'Alice');
  await later(A.APPROVAL_TTL_MS, async () => { const x = await R.startWave(id, { by: 'bob' }); assert.equal(x.needApproval, true); assert.equal((await op(id)).approvals.requestedBy, 'bob', '시한이 지난 요청은 막지 않는다'); });
  // 시험 단계(전체가 시험 대수 이하) — 고른 두 대만 요청했으면 승인도 그 두 대다
  await reset(TWO); const rows = fleet('pick', 12); putAll(rows); const op2 = await ready('pick', rows, { pilotCount: 2 }); const keys = [rows[7].key, rows[9].key];
  db.run("UPDATE op_targets SET sent_at = ?, approved = NULL WHERE op_id = ? AND key IN (?, ?, ?, ?)", Date.now(), op2, rows[0].key, rows[1].key, rows[2].key, rows[3].key);   // 승인 없이 이미 네 대를 보냈다
  const p = await R.startWave(op2, { by: 'alice', keys }); assert.deepEqual([p.needApproval, p.why, p.count, p.wave], [true, 'share', 2, 0]); assert.deepEqual((await op(op2)).approvals.keys, keys);
  const go = await R.approveWave(op2, { by: 'bob', digest: p.digest }); await go.done; assert.deepEqual(rows.filter((t) => B.servers.get(t.ip).changed).map((t) => t.key), keys);
});

test('⑤ 취소는 검증이 도는 동안에도 되고, 하지 않은 취소를 했다고 하지 않는다 · 멈춘 단계를 이어 할 때 승인은 유지된다', async () => {
  const { id, w, rows } = await asked('cancel'); let hold; const gate = new Promise((r) => { hold = r; }); const real1 = X._setChannelsForTest; db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ? AND key = ?", id, rows[0].key);
  X._setChannelsForTest(() => { const g = B.chan('guest'); return { guest: { ...g, async validate(...a) { await gate; return g.validate(...a); }, async open(...a) { await gate; return g.open(...a); } }, ssh: B.chan('ssh') }; }); assert.equal(typeof real1, 'function');
  const v = await R.startVerify(id); assert.equal(R.isRunning(id), true); await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest }), (e) => e.status === 409);
  assert.deepEqual(await R.cancelApproval(id), { ok: true, requestedBy: 'alice' }); await assert.rejects(() => R.cancelApproval(id), code('no-pending')); hold(); await v.done; assert.deepEqual(states(id), { changed: 1, pending: 5 }); assert.equal((await op(id)).approvals, null);
  // 승인받은 단계가 멈췄다 — 이어 할 때 다시 묻지 않고, 화면의 승인 기록도 남는다
  await reset({ ...LAST, batchSize: 1, concurrency: 1 }); const rs = fleet('resume', 6); putAll(rs, (i) => ({ change: () => { if (i === 2) R.stopOp(id2); return 'ok'; } })); const id2 = await ready('resume', rs, { pilotCount: 1 }); await wave(id2);
  const p = await R.startWave(id2, { by: 'alice' }); await (await R.approveWave(id2, { by: 'bob', digest: p.digest })).done; let o = await op(id2); assert.equal(o.status, 'paused'); assert.deepEqual(states(id2), { changed: 3, pending: 3 }); assert.equal(o.approvals.approvedBy, 'bob');
  const pv = await R.previewWave(id2); assert.equal(pv.resume, true); assert.deepEqual(A.approvalNeed(db, pv.op, pv), { need: false, why: '', share: [] }); const go = await R.startWave(id2, { by: 'alice' }); assert.equal(go.needApproval, undefined); await go.done; o = await op(id2);
  assert.deepEqual(states(id2), { changed: 6 }); assert.equal(o.approvals.approvedBy, 'bob'); assert.deepEqual(rs.map((t) => row(id2, t).approved), [2, 1, 1, 1, 1, 1], '시험 단계는 승인 없이 넣었다(2)');
});

test('⑤ 승인이 필요 없는 시작은 지난 승인 기록을 남기지 않는다 · 다시 대기로 돌린 승인 서버는 승인된 채다', async () => {
  await reset({ ...TWO, waves: [5, 50, 100] }); const rows = fleet('keepap', 12); putAll(rows, (i) => (i === 1 ? { change: 'policy' } : {})); const id = await ready('keepap', rows, { pilotCount: 2 }); await wave(id); assert.equal(row(id, rows[1]).state, 'failed');
  await O.setOp(id, { approvals: { wave: 0, requestedBy: 'alice', approvedBy: 'bob', requestedAt: 1, approvedAt: 2 } }); db.run('UPDATE op_targets SET approved = 1 WHERE op_id = ? AND wave = 0', id); await R.retryTargets(id, [rows[1].key]); assert.deepEqual([row(id, rows[1]).wave, row(id, rows[1]).approved], [-1, 1], '보낸 적이 있다');
  const w = await R.startWave(id, { by: 'alice', ackAttention: true }); assert.equal(w.needApproval, undefined); await w.done; assert.equal((await op(id)).approvals, null);
  // 한 번도 보내지 않은 서버는 단계에서 빠질 때 표지도 지운다
  db.run('UPDATE op_targets SET approved = 1, wave = 1, sent_at = NULL, state = \'unreachable\' WHERE op_id = ? AND key = ?', id, rows[11].key); await R.retryTargets(id, [rows[11].key]); assert.equal(row(id, rows[11]).approved, null);
});

/* ═══ ⑥ 변경 허용 시간 ═══ */

test('⑥ 한 대도 나갈 수 없으면 확인 · 승인을 묻기 전에 거절하고, 승인한 뒤 창이 닫혔으면 승인 요청을 되돌려 둔다', async () => {
  await reset({ ...LAST, window: OPEN() }); const rows = fleet('win', 6); putAll(rows, (i) => (i === 0 ? { change: 'policy' } : {})); const id = await ready('win', rows, { pilotCount: 2 }); await wave(id); const w = await R.startWave(id, { by: 'alice', ackAttention: true }); assert.equal(w.needApproval, true);
  await later(4 * 3_600_000, async () => { await assert.rejects(() => R.startWave(id, { by: 'alice' }), code('outside-window')); });
  setLive({ window: SHUT() }); await assert.rejects(() => R.approveWave(id, { by: 'bob', digest: w.digest }), (e) => e.code === 'outside-window' && /함께 열리는 때가 없습니다/.test(e.message)); const ap = (await op(id)).approvals; assert.deepEqual([ap.digest, ap.approvedBy], [w.digest, undefined], '다시 승인할 수 있다'); assert.equal(rows.slice(2).every((t) => !B.servers.get(t.ip).changed), true);
  setLive({ window: OPEN() }); const go = await R.approveWave(id, { by: 'bob', digest: w.digest }); await go.done; assert.deepEqual(states(id), { changed: 5, failed: 1 });
});

test('⑥ 일부 법인만 창 밖이면 나머지는 나가고, 밖인 서버는 단계에서 빠져 다음에 다시 들어간다', async () => {
  const w = OPEN(); const shutTz = 'Asia/Tokyo';   // 창은 UTC 기준 ±2시간 — 도쿄 시각(+9시간)으로 읽으면 밖이다
  await reset({ window: { ...w, tzByCorp: { 'c-mix-b': shutTz } } }); const a = fleet('mix-a', 2); const b = fleet('mix-b', 2); putAll([...a, ...b]); const id = await ready('mix', [...a, ...b]); const r = await wave(id); assert.deepEqual([r.started, r.outside], [2, 2], '실제로 보낸 대수와 시간 밖이라 빠진 대수를 나눠 답한다(반증 E-10 — 두 대만 바꾸고 ‘4대를 시작했습니다’ 라고 했다)');
  assert.deepEqual([...a, ...b].map((t) => [row(id, t).state, row(id, t).wave]), [['changed', 0], ['changed', 0], ['pending', -1], ['pending', -1]]); assert.match((await op(id)).note, /허용 시간 밖 2대는 넣지 않았습니다/);
  await assert.rejects(() => R.startWave(id, { by: 'alice' }), code('outside-window')); assert.equal(St.windowOpen({ windows: [w] }, 'vc1'), true); assert.equal(St.windowOpen({ windows: [w, SHUT()] }, 'vc1'), false); assert.equal(St.windowOpen({ windows: [] }, 'vc1'), true);
});

test('⑥ 함께 열리는 때가 있는가(순수) — 겹치는 창 · 겹치지 않는 창 · 자정을 넘는 창 · 시간대가 다른 창', () => {
  const z = (start, end, tz = 'UTC') => ({ enabled: true, start, end, tz, tzByCorp: {} }); const never = (...windows) => St.windowNever({ windows }, 'vc1');
  assert.equal(never(z('22:00', '06:00')), false); assert.equal(never(z('22:00', '06:00'), z('05:59', '08:00')), false, '한 분만 겹쳐도 열린다'); assert.equal(never(z('22:00', '06:00'), z('06:00', '22:00')), true); assert.equal(never(), false);
  assert.equal(never(z('09:00', '10:00', 'Asia/Seoul'), z('00:00', '01:00')), false); assert.equal(never(z('09:00', '10:00', 'Asia/Seoul'), z('09:00', '10:00')), true); assert.equal(never(z('xx', '10:00')), true, '못 읽는 창은 열리지 않는다'); assert.equal(never(z('10:00', '10:00')), true);
});

test('⑥ 줄 선 엣지 묶음은 인출하는 순간의 창으로 다시 본다 — 그 사이 조인 창도 듣고, 검증 묶음은 막지 않는다', async () => {
  await reset(); const rows = fleet('late', 2, { exec: 'edge:edge-a' }); putAll(rows); const id = (await mk('late', rows, { accounts: { linuxLogin: ['root'] } })).id; let run = await R.startPrecheck(id); await edgeTurn('edge-a'); await run.done; await plan(id);
  const wait = async () => { for (let i = 0; i < 400 && !queued('edge-a'); i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(queued('edge-a'), true); };
  run = await R.startWave(id, { by: 'alice' }); await wait(); setLive({ window: SHUT() }); assert.deepEqual(E.takeEdgeJobs('edge-a', { startAck: true, tls: true, enc: true }), []); await run.done; assert.deepEqual(states(id), { pending: 2 }); assert.match((await op(id)).note, /변경 허용 시간이 지났습니다/); assert.deepEqual(rows.map((t) => row(id, t).sent_at), [null, null], '보내지 않았다');
  setLive({ window: OFF }); run = await R.startWave(id, { by: 'alice' }); await edgeTurn('edge-a', null, { lose: true }); await run.done; assert.deepEqual(states(id), { sent: 2 }); setLive({ window: SHUT() }); age(B.HOUR);
  run = await R.startVerify(id); await edgeTurn('edge-a'); await run.done; assert.deepEqual(states(id), { changed: 2 });
  // 사전 점검도 아무것도 바꾸지 않는다 — 창 밖에서도 나간다
  const more = fleet('late2', 1, { exec: 'edge:edge-a' }); putAll(more); const id2 = (await mk('late2', more, { accounts: { linuxLogin: ['root'] } })).id; run = await R.startPrecheck(id2); await edgeTurn('edge-a'); await run.done; assert.equal(row(id2, more[0]).pre_state, 'pending');
});

/* ═══ ⑦ 손대지 않은 서버의 '보냄' 표지 ═══ */

test('⑦ 보내지 않은 것이 확실한 서버는 ‘보냄’ 이 아니다 — 승인 없이 바꾼 수에 들지 않고, 앞서 보낸 적이 있으면 그 시각이 남는다', async () => {
  await reset(TWO); const rows = fleet('mark', 8); putAll(rows); const id = await ready('mark', rows, { pilotCount: 5 }); B.servers.get(rows[0].ip).down = true; B.servers.get(rows[1].ip).change = 'policy';
  await wave(id); assert.deepEqual([st(id, rows[0])[0], row(id, rows[0]).sent_at], ['unreachable', null]); assert.equal(st(id, rows[1])[0], 'failed'); assert.ok(row(id, rows[1]).sent_at > 0, '명령을 보냈다'); assert.ok(row(id, rows[2]).sent_at > 0);
  const cnt = A.approvalNeed(db, await op(id), { rows: rows.slice(5).map((t) => row(id, t)), isLast: false, resume: false }).share[0]; assert.deepEqual([cnt.sent, cnt.adding], [4, 3]);
  // 앞서 보낸 적이 있는 서버가 다음에는 닿지 않았다
  const at = row(id, rows[1]).sent_at; await R.retryTargets(id, [rows[1].key]); await plan(id); B.servers.get(rows[1].ip).down = true; db.run("UPDATE op_targets SET state = 'excluded' WHERE op_id = ? AND key IN (?, ?, ?)", id, rows[5].key, rows[6].key, rows[7].key);
  const w = await R.startWave(id, { by: 'alice', ackAttention: true }); await (w.needApproval ? await R.approveWave(id, { by: 'bob', digest: w.digest }) : w).done; assert.deepEqual([st(id, rows[1])[0], row(id, rows[1]).sent_at], ['unreachable', at]);
  // 엣지로 나간 묶음은 시작하는 순간 전 대상에 보낸 시각을 적는다 — 변경 명령까지 가지 않았다는 답이 오면 되돌린다
  await reset(); const far = fleet('marke', 2, { exec: 'edge:edge-a' }); putAll(far); const id2 = (await mk('marke', far, { accounts: { linuxLogin: ['root'] } })).id; let run = await R.startPrecheck(id2); await edgeTurn('edge-a'); await run.done; await plan(id2);
  B.servers.get(far[0].ip).down = true; run = await R.startWave(id2, { by: 'alice' }); await edgeTurn('edge-a'); await run.done; assert.deepEqual(far.map((t) => st(id2, t)[0]), ['unreachable', 'changed']); assert.deepEqual(far.map((t) => row(id2, t).sent_at > 0), [false, true]);
});

/* ═══ ⑧ 화면에서 본 단계 ═══ */

test('⑧ 화면에서 본 단계 · 대수와 다르면 시작하지 않는다 — 줄었으면 그대로 간다', async () => {
  await reset({ waves: [50, 100] }); const rows = fleet('seen', 8); putAll(rows); const id = await ready('seen', rows, { pilotCount: 2 }); const pv = await R.previewWave(id); const seen = { wave: pv.wave, count: pv.rows.length }; assert.deepEqual(seen, { wave: 0, count: 2 });
  await wave(id, { seen }); assert.deepEqual(states(id), { changed: 2, pending: 6 });
  await assert.rejects(() => R.startWave(id, { by: 'bob', seen }), code('preview-changed'));   // 다른 사람이 시험을 끝냈다 — '시험 2대' 를 보고 누른 시작이 다음 단계가 되지 않는다
  await assert.rejects(() => R.startWave(id, { by: 'bob', seen: { wave: 1, count: 1 } }), code('preview-changed')); assert.deepEqual(states(id), { changed: 2, pending: 6 });
  await wave(id); const p2 = await R.previewWave(id); assert.equal(p2.isLast, true); db.run("UPDATE op_targets SET state = 'excluded' WHERE op_id = ? AND key = ?", id, p2.rows[0].key);
  const w = await wave(id, { seen: { wave: p2.wave, count: p2.rows.length } }); assert.equal(w.started, p2.rows.length - 1, '본 것보다 적으면 그대로 간다'); assert.equal(states(id).pending, undefined);
});
