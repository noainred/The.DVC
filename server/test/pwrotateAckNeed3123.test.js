import './_isolateConfig.js';
/**
 * pwrotateAckNeed3123.test.js — v3.141: 단계를 시작하기 전에 '살펴봤다' 고 표시할 서버 수를 **화면(pwText.ackNeed)과 서버(runner 의 단계 시작)가 같은 수로** 세는가.
 * 화면이 다르게 세면 사람이 본 수와 서버가 되묻는 수가 어긋나고(표시했는데 409), 넓게 세면 이미 살펴본 서버를 단계마다 다시 묻는다. 가짜 통로만 쓴다(`_pwBox.js`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwackneed3123');
const { O, R, db, C, lin, put, reset, mk, precheck, plan } = B;
const T = await import('../../web/src/views/tools/pwrotate/pwText.js');
const { ATTENTION } = await import('../src/pwrotate/classify.js');

/** 화면이 받는 재료 그대로(회차 요약 · 서버별 목록)로 화면의 수를 낸다. */
const screen = async (id) => T.ackNeed(await O.opView(id), await O.listOpTargets(id), ATTENTION);
/** 서버가 되묻는 수 — 묻지 않으면 0(2인 승인 회차의 마지막 단계라 시작하지 않고 요청만 남는다 — 곧바로 거둔다). */
const server = async (id) => {
  try { const r = await R.startWave(id, { by: 'alice' }); assert.equal(r.needApproval, true); await R.cancelApproval(id); return { n: 0, unknown: 0, trip: '' }; } catch (e) {
    assert.deepEqual([e.status, e.needAck], [409, true], e.message); return { n: e.attention, unknown: e.unknown, trip: e.trip };
  }
};

test('살펴봤는지 물을 서버 수 — 화면과 서버가 어떤 섞임에서도 같다(결과 모름은 어느 단계든 · 그 밖은 마지막 단계만 · 점검에서 걸린 서버는 세지 않는다)', async () => {
  await reset({ waves: [100], twoPerson: true });
  const rows = Array.from({ length: 12 }, (_, i) => lin(`ack-${i}`)); for (const t of rows) put(t, { acc: { root: C[0] } });
  const o = await mk('ack', rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 1 }); await precheck(o.id); await plan(o.id);
  // 마지막 한 대는 늘 '시작할 수 있는 서버' 로 남긴다. 나머지의 상태 · 단계를 돌려 가며 놓는다(난수 대신 고정 순열 — 실패가 되풀이된다)
  const STATES = ['changed', 'sent', 'check', 'reverted', 'failed', 'mismatch', 'verify-pending', 'unreachable', 'excluded', 'skipped', 'pre-mismatch'];
  let asked = 0; let quiet = 0; let trips = 0; let onlyTrip = 0; let seed = 7;
  const next = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let round = 0; round < 60; round += 1) {
    const last = next(2);   // 마지막으로 시작한 단계(0 = 시험 · 1)
    const pool = round % 3 ? STATES : ['changed', 'unreachable', 'pre-mismatch', 'skipped'];   // 셋 중 하나는 물을 것이 없는 섞임
    rows.slice(0, -1).forEach((t) => {
      const s = pool[next(pool.length)];
      if (s === 'pre-mismatch') db.run("UPDATE op_targets SET state = 'pending', pre_state = 'mismatch', wave = -1 WHERE op_id = ? AND key = ?", o.id, t.key);
      else db.run("UPDATE op_targets SET state = ?, pre_state = 'pending', wave = ? WHERE op_id = ? AND key = ?", s, next(last + 1), o.id, t.key);
    });
    // 차단기가 멈춘 회차도 섞는다 — 확인할 서버가 0대여도 묻는다
    const cfg = { ...(await O.opRow(o.id)).cfg, trip: round % 4 === 3 ? { why: ['unreachable', 'rate'][round % 8 === 3 ? 0 : 1], at: 1 } : null };
    await O.setOp(o.id, { wave: last, phase: 'wave', status: 'idle', cfg });
    const [a, b] = [await screen(o.id), await server(o.id)]; assert.deepEqual(a, b, `섞임 ${round}`);
    if (b.trip) { trips += 1; if (!b.n) onlyTrip += 1; }
    if (b.n) asked += 1; else quiet += 1;
  }
  assert.ok(trips >= 10 && onlyTrip >= 3, `차단기 ${trips} · 차단기뿐 ${onlyTrip}`);
  assert.ok(asked >= 20 && quiet >= 10, `묻는 섞임 ${asked} · 묻지 않는 섞임 ${quiet}`);   // 두 쪽을 다 지났는가
});

test('살펴봤는지 물을 서버 수 — 멈춘 단계를 이어 할 때도 같고, 표시하면 서버가 받는다', async () => {
  await reset({ waves: [100], twoPerson: true });
  const rows = ['r1', 'r2', 'r3'].map((x) => lin(`ackr-${x}`)); for (const t of rows) put(t, { acc: { root: C[0] } });
  const o = await mk('ackr', rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 3 }); await precheck(o.id); await plan(o.id);
  db.run("UPDATE op_targets SET wave = 0, pilot = 1 WHERE op_id = ?", o.id); db.run("UPDATE op_targets SET state = 'failed' WHERE op_id = ? AND key = ?", o.id, rows[0].key);
  await O.setOp(o.id, { wave: 0, phase: 'wave', status: 'paused', note: '차단기' });
  assert.deepEqual(await screen(o.id), { n: 1, unknown: 0, trip: '' }); assert.deepEqual(await server(o.id), { n: 1, unknown: 0, trip: '' });
  // 단계에 넣은 채 다시 점검해 걸린 서버(화면의 상태는 '후보 불일치')는 아직 아무것도 보내지 않은 대기다 — 둘 다 세지 않는다
  const pre = (v) => db.run('UPDATE op_targets SET pre_state = ? WHERE op_id = ? AND key = ?', v, o.id, rows[2].key);
  pre('mismatch'); assert.equal((await O.listOpTargets(o.id)).find((r) => r.key === rows[2].key).state, 'mismatch');
  assert.deepEqual(await screen(o.id), { n: 1, unknown: 0, trip: '' }); assert.deepEqual(await server(o.id), { n: 1, unknown: 0, trip: '' }); pre('pending');
  const r = await R.startWave(o.id, { by: 'alice', ackAttention: true }); await r.done; assert.equal(r.started, 2);
});

/* ══ v3.141 2차 — 같은 화면의 다른 수(단추의 잠금 · 표의 열)도 서버와 대조한다 ══ */

test('점검할 서버 수 — 화면이 세는 수(단추의 잠금)와 서버가 고르는 수가 어떤 섞임에서도 같고, 0대면 서버도 거절한다(E-9 — 만들 때 제외된 서버만 남아도 단추가 열렸다)', async () => {
  await reset();
  const rows = Array.from({ length: 8 }, (_, i) => lin(`chk-${i}`)); for (const t of rows) put(t, { acc: { root: C[0] } });
  const o = await mk('chk', rows, { accounts: { linuxLogin: ['root'] } });
  const AGAIN = [[null, null], ['mismatch', 1], ['unreachable', 1], ['excluded', 1]].map(([p, at]) => ['pending', p, at]);   // 서버가 다시 고르는 넷 — 점검 전 · 점검에서 걸림
  const DONE = [['pending', 'pending', 1], ['excluded', null, null], ['excluded', 'pending', 1], ...['mismatch', 'unreachable', 'failed', 'changed', 'sent', 'check', 'reverted', 'verify-pending', 'skipped'].map((s) => [s, 'pending', 1])];
  let zero = 0; let some = 0; let seed = 11; const next = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const ONE = AGAIN.map((a) => [a, ...Array(7).fill(['changed', 'pending', 1])]);   // 다시 고를 서버가 한 종류뿐일 때(까닭마다)
  for (let round = 0; round < 40; round += 1) {
    const pool = round % 3 ? [...AGAIN, ...DONE] : DONE;
    for (const [i, t] of rows.entries()) { const [s, p, at] = ONE[round]?.[i] || pool[next(pool.length)]; db.run('UPDATE op_targets SET state = ?, pre_state = ?, pre_at = ?, wave = -1 WHERE op_id = ? AND key = ?', s, p, at, o.id, t.key); }
    const view = await O.opView(o.id); const shown = T.precheckLeft(view, await O.listOpTargets(o.id)); const blind = T.precheckLeft(view, null);
    let started = 0; try { const r = await R.startPrecheck(o.id); started = r.started; await r.done; } catch (e) { assert.deepEqual([e.status, e.message], [400, '점검할 서버가 없습니다']); }
    assert.equal(shown, started, `섞임 ${round}`); assert.ok(blind === null || blind === started, `섞임 ${round} — 서버별 목록을 못 받았는데 ${blind}대라고 함(실제 ${started}대)`); if (started) some += 1; else zero += 1;
  }
  assert.ok(zero >= 10 && some >= 15, `0대 ${zero} · 있음 ${some}`);   // 두 쪽을 다 지났는가
});

test('법인별 진행 표의 열 — 서버가 준 요약을 화면이 나눈 열(확인 필요 + 나머지)을 더하면 늘 전체다(E-8 — 후보 불일치가 두 열에 들었다) · 서버에 상태가 늘면 이 시험이 깨진다', async () => {
  const { STATES, summarize } = await import('../src/pwrotate/classify.js');
  const COLS = ['changed', 'pending', 'unreachable', 'mismatch', 'excluded', 'running', 'skipped', 'other'];   // PwRun 의 표가 그리는 열(그려진 칸은 pwRunText.test.js 가 본다)
  const cols = (s) => COLS.reduce((n, k) => n + s.by[k], T.attentionOf(s));
  for (const s of [...STATES, '모르는 상태']) assert.equal(cols(summarize([{ state: s }, { state: s }, { state: 'pending' }])), 3, s);
  // 회차 응답 그대로 — 점검에서 걸린 서버(보이는 상태는 불일치)도 한 열에만 든다
  await reset(); const rows = Array.from({ length: 9 }, (_, i) => lin(`col-${i}`, { corp: `vc${i % 2}`, corpName: `법인${i % 2}` })); for (const t of rows) put(t, { acc: { root: C[0] } });
  const o = await mk('col', rows, { accounts: { linuxLogin: ['root'] } }); await precheck(o.id);
  rows.forEach((t, i) => { const [s, p] = [['pending', 'mismatch'], ['mismatch', 'pending'], ['failed', 'pending'], ['sent', 'pending'], ['changed', 'pending'], ['pending', 'pending'], ['excluded', null], ['unreachable', 'pending'], ['check', 'pending']][i]; db.run('UPDATE op_targets SET state = ?, pre_state = ? WHERE op_id = ? AND key = ?', s, p, o.id, t.key); });
  const v = await O.opView(o.id); assert.equal(v.corps.length, 2); for (const c of v.corps) assert.equal(cols(c.summary), c.summary.total, c.corp);
  assert.deepEqual([T.attentionOf(v.summary), v.summary.by.mismatch, v.summary.attention], [3, 2, 5]);
});

test('허용 시간이 열리고 닫히는 분 — 서버의 판정이 바뀌는 분을 화면이 빠뜨리지 않는다(E-10 — 화면은 바뀔 수 있는 분에만 미리보기를 다시 계산한다)', async () => {
  const { windowOpen } = await import('../src/pwrotate/settings.js'); const MIN = 60_000; const DAY = Date.UTC(2026, 11, 22);
  const ZONES = ['Asia/Seoul', 'America/New_York', 'Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Eucla', 'America/St_Johns', 'Pacific/Chatham'];   // 정시 · 30분 · 45분 시차
  const win = (start, end, tz) => ({ enabled: true, start, end, tz, tzByCorp: { far: 'Asia/Kathmandu' } });
  let flips = 0;
  for (const tz of ZONES) for (const wins of [[['22:00', '05:00']], [['06:20', '07:45']], [['23:07', '00:01']], [['22:00', '05:00'], ['21:10', '23:59']]]) {
    const windows = wins.map(([a, b]) => win(a, b, tz)); const set = { windows };
    // 이 PC 의 시계가 서버보다 0 · 40초 · 2분 빠를 때 화면이 다시 묻는 때(서버 시각으로)
    for (const ahead of [0, 40_000, 120_000]) {
      const asks = new Set(); for (let t = DAY - 5 * MIN + 7_000; t < DAY + 1445 * MIN;) { t += T.windowWait(windows, t); asks.add(Math.floor((t - ahead) / MIN)); }
      assert.ok(asks.size <= 1450 / 2, `${tz} ${JSON.stringify(wins)} — ${asks.size}번`);   // 분마다 묻지 않는다
      for (const corp of ['vc1', 'far']) for (let t = DAY; t < DAY + 1440 * MIN; t += MIN) {
        if (windowOpen(set, corp, t) === windowOpen(set, corp, t - MIN)) continue;
        flips += 1; assert.ok(asks.has(t / MIN), `${tz} ${corp} ${JSON.stringify(wins)} ${new Date(t).toISOString()} · 빠름 ${ahead}`);
      }
    }
  }
  assert.ok(flips >= 200, String(flips));
  // 전제 — 지금 쓰는 시간대의 시차는 모두 15분 단위다(아니면 위 계산이 그 법인의 경계를 비켜 간다)
  for (const tz of Intl.supportedValuesOf('timeZone')) { const m = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, minute: '2-digit', hourCycle: 'h23' }).format(new Date(DAY))); assert.equal(m % 15, 0, tz); }
});

/* ══ 서버가 주는 칸의 이름 — 화면은 모르는 칸을 말하지 않으므로, 이름이 어긋나면 오류 없이 말만 사라진다. 라우트의 답을 화면의 함수에 그대로 넣는다 ══ */
const NEW_COLS = { skip: typeof R.outsideOf === 'function' ? false : '허용 시간 밖 · 다른 회차가 잡은 서버의 칸이 아직 없는 서버다 — 합친 뒤에는 이 줄에 걸리지 않는다' };
const OP = '/pwrotate/ops/:id';
/** 문(관리자 · 소유자 · OTP) 뒤의 핸들러만 부른다 — { http, …본문 }(본문의 `code` 는 사유 코드다). */
const route = async (key, id, { body = {}, query = {} } = {}) => {
  const chains = new Map(); const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h.at(-1));
  (await import('../src/routes/admin/pwrotate.js')).registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') });
  const [m, p] = key.split(' '); const res = { http: 200, body: null, status(c) { this.http = c; return this; }, set() { return this; }, json(b) { this.body = b; return this; } };
  await chains.get(key)({ method: m.toUpperCase(), route: { path: p }, params: { id }, body, query, user: { username: 'alice' }, ip: '127.0.0.1' }, res); return { ...res.body, http: res.http };
};
const idle = async (id) => { for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(R.isRunning(id), false); };
const made = async (name, rows, extra = {}) => { for (const t of rows) put(t, { acc: { root: C[0] } }); const o = await mk(name, rows, { accounts: { linuxLogin: ['root'] }, ...extra }); await precheck(o.id); await plan(o.id); return o.id; };
/** 지금(UTC) ±2시간의 창 — 도쿄 시각으로 읽는 법인만 밖이다. */
const tokyoShut = () => { const at = (h) => new Date(Date.now() + h * 3_600_000).toISOString().slice(11, 16); return { enabled: true, start: at(-2), end: at(2), tz: 'UTC', tzByCorp: { 'tyo,1': 'Asia/Tokyo' } }; };

test('허용 시간 밖 · 법인 질의 — 서버의 답을 화면이 그대로 읽는다(E-10 · E-5): 법인 미지정과 쉼표 든 번호를 고르면 그 둘만, 밖인 대수는 미리보기와 시작의 답에 같은 수로', NEW_COLS, async () => {
  await reset({ window: tokyoShut() });
  const id = await made('cols', [lin('cols-1', { corp: '', corpName: '' }), lin('cols-2', { corp: 'tyo,1', corpName: '도쿄' }), lin('cols-3', { corp: 'vc9', corpName: '부산' })]);
  const pick = ['', 'tyo,1']; const see = (corps) => route(`get ${OP}/wave-preview`, id, { query: corps ? { corps: JSON.stringify(corps) } : {} });   // 화면이 보내는 꼴(PwRun corpsKey — 보내는 글자는 pwRunText.test.js 가 본다)
  assert.equal((await see()).count, 3); const pv = await see(pick); assert.deepEqual([pv.count, pv.byCorp], [2, { '': 1, 'tyo,1': 1 }]);
  assert.deepEqual(T.outsideView(pv.outside), { text: '1대는 허용 시간 밖이라 이번에 넣지 않습니다(도쿄 1대) — 대기로 남습니다.', lock: '' });
  const shut = T.outsideView((await see(['tyo,1'])).outside); assert.match(shut.lock, /모두 변경 허용 시간 밖입니다\(도쿄 1대\)/); assert.equal((await route(`post ${OP}/wave`, id, { body: { corps: ['tyo,1'] } })).http, 409);
  assert.deepEqual(T.outsideView((await see(['', 'vc9'])).outside), { text: '', lock: '' });
  const w = await route(`post ${OP}/wave`, id, { body: { corps: pick, seen: { wave: pv.wave, count: pv.count } } }); assert.deepEqual([w.http, w.count, T.outsideDone(w)], [200, 1, ' 허용 시간 밖 1대는 넣지 않았습니다.']); await idle(id);
  assert.deepEqual((await O.listOpTargets(id)).map((r) => r.state), ['changed', 'pending', 'pending']);
});

test('뒤처진 법인이 모두 허용 시간 밖이면 건너뛰고 앞선 법인으로 간다 — 멈춘 단계가 그렇게 막혔으면 다른 법인을 골라 먼저 이을 수 있다는 서버의 거절 문구와 화면이 단추를 잠근 까닭이 같은 수를 말하고, 그 법인을 고르면 열린다(E-10)', NEW_COLS, async () => {
  await reset({ waves: [50, 100], window: tokyoShut() });
  const id = await made('ahead', [...[1, 2, 3, 4].map((i) => lin(`ahead-s${i}`, { corp: 'sel', corpName: '서울' })), ...[1, 2].map((i) => lin(`ahead-t${i}`, { corp: 'tyo,1', corpName: '도쿄' }))], { pilotCount: 2 });
  await route(`post ${OP}/wave`, id, { body: { corps: ['sel'] } }); await idle(id);   // 서울만 시험 2대 — 다음은 서울이 전체, 도쿄가 첫 비율 단계
  let pv = await route(`get ${OP}/wave-preview`, id); assert.deepEqual([pv.wave, pv.count, pv.outside, pv.none, pv.behind], [2, 2, null, false, 0]); assert.equal(T.passedText(pv.passed, pv.none), '법인 1곳은 지금 보낼 수 있는 서버가 없어 이번에 건너뜁니다 — 도쿄 2대(허용 시간 밖). 다음 시작에서 다시 봅니다.'); assert.deepEqual(T.heldView(pv), { text: '', held: '', lock: '' });
  // 도쿄가 단계에 든 채 멈춰 있다
  db.run("UPDATE op_targets SET wave = 1 WHERE op_id = ? AND corp = 'tyo,1' AND state = 'pending'", id); db.run("UPDATE ops SET status = 'paused', wave = 1 WHERE id = ?", id); const MORE = /지금 보낼 수 있는 서버가 있는 다른 법인 1곳은 .*골라 먼저 이어 갈 수 있습니다/;
  pv = await route(`get ${OP}/wave-preview`, id); assert.deepEqual([pv.resume, pv.count, pv.outside.all, pv.others, pv.passed], [true, 2, true, 1, []]); const no = await route(`post ${OP}/wave`, id); assert.deepEqual([no.http, no.code], [409, 'outside-window']); assert.match(no.reason, MORE); assert.match(T.heldView(pv).lock, MORE);
  const seoul = await route(`get ${OP}/wave-preview`, id, { query: { corps: JSON.stringify(['sel']) } }); assert.deepEqual([seoul.count, seoul.outside, T.heldView(seoul).lock], [2, null, '']);
  // 서울까지 다 바뀌면 남은 것은 도쿄뿐이다 — 누르기 전에 잠그고, 시작도 거절한다
  await route(`post ${OP}/wave`, id, { body: { corps: ['sel'] } }); await idle(id); pv = await route(`get ${OP}/wave-preview`, id); assert.deepEqual([pv.count > 0, pv.none, pv.others], [true, true, 0]); assert.match(T.heldView(pv).lock, /^이번에 넣을 서버가 모두 변경 허용 시간 밖입니다\(도쿄 \d대\) — 허용 시간이 되면 시작하세요\.$/); assert.equal((await route(`post ${OP}/wave`, id)).http, 409);
});

test('다른 회차가 잡은 서버 — 검증의 셋(ready · waiting · moving)과 ‘다시 대기로’ 의 수(reset · held)를 화면이 그대로 읽는다(C-14)', NEW_COLS, async () => {
  await reset(); const rows = ['hold-1', 'hold-2', 'hold-3'].map((x) => lin(x)); const id = await made('hold', rows); await route(`post ${OP}/wave`, id); await idle(id);
  const set = (t, state) => db.run('UPDATE op_targets SET state = ? WHERE op_id = ? AND key = ?', state, id, t.key); set(rows[0], 'excluded'); set(rows[1], 'unreachable'); set(rows[2], 'check');
  const two = await mk('hold2', [rows[0]], { accounts: { linuxLogin: ['root'] } }); db.run("UPDATE ledger SET plan = cur, plan_op = ?, phase = 'sent' WHERE key = ?", two.id, rows[2].key);
  assert.deepEqual(T.verifyLeft((await route(`get ${OP}`, id)).op), { ready: 0, waiting: 0, moving: 1 }); const v = await route(`post ${OP}/verify`, id); assert.deepEqual([v.http, v.moving], [400, 1]);
  const r = await route(`post ${OP}/retry`, id, { body: { keys: [rows[0].key, rows[1].key] } }); assert.deepEqual([r.http, r.reset, r.held, r.skipped], [200, 1, 1, 0]);   // 화면(PwRun doRetry)이 이 이름들로 말한다
});

const DEMO_EDGE = { skip: /\bdemo\b/.test(String(B.E.takeEdgeJobs)) ? false : '엣지가 데모인지 받지 않는 서버다 — 합친 뒤에는 이 줄에 걸리지 않는다' };
test('법인 엣지의 사정 — 엣지가 인출 때 알린 것(데모 · 평문 주소 · 평문 저장)을 화면이 그대로 읽는다 · 알리지 않는 옛 엣지는 말하지 않는다', DEMO_EDGE, async () => {
  await reset(); const claim = (agent, o) => B.E.takeEdgeJobs(agent, { startAck: true, ...o });
  claim('warsaw', { tls: false, enc: false, demo: true }); claim('seoul', { tls: true, enc: true, demo: false }); claim('old', {});
  const { edges } = await route('get /pwrotate/status'); assert.equal(edges.length, 3);
  assert.deepEqual(T.edgeNotices(edges).map((x) => [x.k, x.stop, /^법인 엣지 warsaw — /.test(x.text)]), [['demo', true, true], ['tls', true, true], ['enc', false, true]]);
  // 운영자가 예외로 둔 평문 엣지 — 서버는 내주고, 화면도 그렇게 말한다
  process.env.PWROTATE_HTTP_ALLOW = 'Warsaw'; try { assert.deepEqual(T.edgeNotices((await route('get /pwrotate/status')).edges).map((x) => [x.k, x.stop]), [['demo', true], ['tls-allowed', false], ['enc', false]]); } finally { delete process.env.PWROTATE_HTTP_ALLOW; }
});
