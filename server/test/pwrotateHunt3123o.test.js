import './_isolateConfig.js';
/**
 * pwrotateHunt3123o.test.js — v3.141: 반증이 찾은 승인 · 설정 · 회차 만들기 · 라우트 쪽 결함(C-3 · C-4 · C-9 · C-10 · C-13 · C-16 · D-6 · D-10 · E-5 · E-10 · E-13 · E-18 · E-22)과 저장 계정의 이름 대조(B-7) · 나눠 읽기(B-9).
 *   ① 승인 없이 바꾼 서버의 누계  ② 보호 설정  ③ 설정 저장 · 승인  ④ 회차 만들기  ⑤ 점검 결과의 로그인 계정  ⑥ 라우트  ⑦ 저장 계정 갱신
 * 가짜 통로만 쓴다(`_pwBox.js` · 데이터 소스 live).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true';
const B = await pwBox('pwhunt3123o', { source: 'live' });
const { O, R, X, E, L, St, db, C, lin, win, put, reset, mk, row, st, age, precheck, plan, wave, verify, op, edgeTurn } = B;
fs.writeFileSync(path.join(B.tmp, 'settings-owners.txt'), 'alice\nbob\n');
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: ['alice', 'bob'].map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' })) }));
const A = await import('../src/pwrotate/approval.js');
const Out = await import('../src/pwrotate/outcome.js');
const Cs = await import('../src/pwrotate/credsync.js');
const { REASONS } = await import('../src/pwrotate/classify.js');
const Reg = await import('../src/bmstor/registry.js');
const RT = await import('../src/routes/admin/pwrotate.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const SETTINGS = path.join(B.tmp, 'pwrotate-settings.json');
const code = (want, status = 409) => (e) => { assert.deepEqual([e.status, e.code], [status, want], e.message); return true; };
/** 서버 n대 — 법인은 꼬리표마다 다르다(승인 없이 바꾼 수는 법인마다 최근 7일을 합쳐 센다). */
const fleet = (tag, n, o = {}) => Array.from({ length: n }, (_, i) => lin(`o-${tag}-${i + 1}`, { corp: `c-${tag}`, corpName: `법인 ${tag}`, vcenterId: `c-${tag}`, ...o }));
/** 손으로 넣은 추가 대상 n대(번호가 `x:` 로 시작한다) */
const extra = (tag, n, o = {}) => Array.from({ length: n }, (_, i) => lin(`${tag}-${i + 1}`, { key: `x:${tag}-${i + 1}`, kind: 'bm-linux', channel: 'ssh', vcenterId: '', ...o }));
const up = (rows, o = {}) => { for (const t of rows) put(t, { acc: { root: C[0] }, ...o }); return rows; };
const ROOT = { linuxLogin: ['root'] };
/** 목록 `all` 가운데 `rows` 만 넣은 회차 — 점검 · 새 값까지 */
const slice = async (name, all, rows, o = {}) => { const r = await mk(name, all, { accounts: ROOT, scope: { keys: rows.map((t) => t.key) }, ...o }); await precheck(r.id); await plan(r.id); return r.id; };
const need = async (id, corps) => { const pv = await R.previewWave(id, corps ? { corps } : {}); return A.approvalNeed(db, pv.op, pv); };
const TWO = { twoPerson: true, waves: [5, 25, 100] };
/** 지금(UTC)에서 a ~ b 시간 뒤의 창 */
const hours = (a, b) => { const at = (h) => new Date(Date.now() + h * 3_600_000).toISOString().slice(11, 16); return { enabled: true, start: at(a), end: at(b), tz: 'UTC', tzByCorp: {} }; };
const setLive = (patch) => St.saveSettings({ ...St.loadSettings(), ...patch });
const settle = async (id) => { for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(R.isRunning(id), false); };

/* ═══ ① 승인 없이 바꾼 서버의 누계 ═══ */

test('① 바꾸는 중인 회차에 넣어 둔 서버도 승인 누계에 든다 — 아직 보내지 않았어도 센다(회차를 잇달아 시작해 상한을 넘기지 못한다) · 멈추면 다시 빠진다', async () => {
  await reset(TWO); const all = up(fleet('busy', 40, { exec: 'edge:o1' })); const ids = [];   // 상한 = 40대의 25% = 10대. 엣지가 가져가지 않으므로 줄에 서 있다(보낸 적 없음)
  for (let i = 0; i < 3; i += 1) { const o = await mk(`겹침 ${i}`, all, { accounts: ROOT, scope: { keys: all.slice(i * 8, i * 8 + 8).map((t) => t.key) } }); const p = await R.startPrecheck(o.id); await edgeTurn('o1'); await p.done; await plan(o.id); ids.push(o.id); }
  const runs = []; for (const id of ids.slice(0, 2)) { const r = await R.startWave(id, { by: 'alice' }); assert.equal(r.needApproval, undefined); runs.push(r); }
  assert.equal(db.get("SELECT COUNT(*) AS n FROM op_targets WHERE corp = 'c-busy' AND sent_at IS NOT NULL").n, 0);
  const ask = await need(ids[2]); assert.deepEqual([ask.need, ask.why, ask.share], [true, 'share', [{ corp: 'c-busy', name: '법인 busy', sent: 10, busy: 10, adding: 5, limit: 10, total: 40 }]]);
  assert.match(A.approvalWhyText(ask), /법인 busy: 이미 10대\(바꾸는 중 10대 포함\)에 이번 5대를 더하면 승인 없이 바꿀 수 있는 10대를 넘습니다\(대상 40대\)/);
  assert.equal((await R.startWave(ids[2], { by: 'alice' })).needApproval, true);
  // 앞의 둘을 멈추면(보내지 않은 채 돌아온다) 세지 않는다 — 이어 할 때 다시 따진다. 하나만 실제로 보내면 그것만 '바꾼 것' 이다
  R.stopOp(ids[1]); await edgeTurn('o1'); for (let i = 0; i < 100 && (R.isRunning(ids[0]) && R.isRunning(ids[1])); i += 1) { await edgeTurn('o1', null, { tries: 5 }).catch(() => {}); } await Promise.all(runs.map((r) => r.done));
  assert.deepEqual(ids.slice(0, 2).map((id) => db.get('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND sent_at IS NOT NULL', id).n), [5, 0]);
  assert.equal((await need(ids[2])).need, false);
  { const r = await need(ids[1]); assert.equal(r.need, false); }
  // 멈춘 단계를 둔 채 점검만 도는 회차의 남은 서버는 '바꾸는 중' 이 아니다(회차 상태 칸은 둘 다 running · wave 다)
  { const o = await op(ids[1]); assert.deepEqual([o.status, o.phase, o.wave], ['paused', 'wave', 0]); const p = await R.startPrecheck(ids[1], { all: true }); assert.deepEqual([(await op(ids[1])).status, (await op(ids[1])).phase], ['running', 'wave']); assert.equal((await need(ids[2])).need, false); await edgeTurn('o1'); await p.done; }
});

test('① 추가 대상은 법인 이름을 바꿔 적어도 합쳐 센다 — 없는 서버로 분모를 부풀리거나 큰 법인 이름으로 넣어 승인을 피하지 못한다', async () => {
  await reset(TWO); const big = fleet('big', 100); const ghosts = extra('ghost', 60, { corp: 'c-big', corpName: '법인 big' }); up([...big, ...ghosts]); const dead = fleet('dead', 9, { corp: 'c-big', channel: 'none', noChannel: 'no-channel' });
  // 분모: 목록에서 온, 통로가 있는 100대만(추가 대상 60대 · 통로 없는 9대는 빠진다)
  let o = await mk('추가 분모', [...big, ...ghosts, ...dead], { accounts: ROOT, scope: { keys: big.slice(0, 30).map((t) => t.key) } }); assert.deepEqual((await op(o.id)).cfg.corpTotals, { 'c-big': 100 });
  // 점검에서 로그인된 추가 대상은 9대 + 9대 — 앞 회차가 5대를 썼고, 다른 법인 이름으로 적은 5대를 더하면 전부 합친 상한(법인마다 5대까지이되 전체 18대의 40%)을 넘는다
  const five = await slice('추가 다섯', [...big, ...ghosts], ghosts.slice(0, 9)); assert.equal((await need(five)).need, false); await wave(five);
  const other = extra('ghostb', 9, { corp: 'c-other', corpName: '다른 법인' }); up(other); const more = await slice('추가 더', [...big, ...ghosts, ...other], other); const ask = await need(more);
  assert.deepEqual(ask.share, [{ corp: 't:*', name: '직접 등록한 서버 전체(서버 등록부 · 추가 대상 · iDRAC)', sent: 5, busy: 0, adding: 5, limit: 8, total: 18, typed: true }]); assert.match(A.approvalWhyText(ask), /직접 등록한 서버 전체\(서버 등록부 · 추가 대상 · iDRAC\): 이미 5대에 이번 5대를 더하면 승인 없이 바꿀 수 있는 8대를 넘습니다\(점검에서 로그인된 18대 기준\)\. 같은 작전/);
  // 앞 판의 회차(분모를 적어 두지 않음)도 추가 대상을 분모에 넣지 않는다
  o = await op(five); const { corpTotals: _drop, ...cfg } = o.cfg; db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify(cfg), five); assert.equal((await op(five)).cfg.corpTotals, undefined);
  const mixed = [...fleet('oldop', 6), ...extra('oldx', 30, { corp: 'c-oldop', corpName: '법인 oldop' })]; up(mixed); const old = await slice('옛 회차', mixed, mixed); { const x = await op(old); const { corpTotals: _t, ...c } = x.cfg; db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify(c), old); }
  const pv = await R.previewWave(old); const asked = A.approvalNeed(db, pv.op, { ...pv, isLast: false, rows: db.all("SELECT * FROM op_targets WHERE op_id = ? AND corp = 'c-oldop' AND key NOT LIKE 'x:%'", old) }); assert.deepEqual(asked.share.map((x) => [x.corp, x.adding, x.limit, x.total]), [['c-oldop', 6, 5, 6]]);
});

test('① 주소가 목록의 서버와 같은 추가 대상은 그 서버의 법인에도 센다 — 작은 법인의 서버를 큰 법인 이름의 추가 대상으로 넣어도 작은 법인의 상한에 걸린다', async () => {
  await reset(TWO); db.run('UPDATE op_targets SET sent_at = NULL');   // 앞 시험이 바꾼 추가 대상은 누계에서 뺀다(전부 합치는 묶음은 하나다)
  const small = fleet('small', 16); const big = fleet('large', 200); up([...small, ...big]);
  const cover = small.map((t, i) => ({ ...extra(`cover${i}`, 1, { corp: 'c-large', corpName: '법인 large' })[0], ip: i % 2 ? t.ip : ` ${t.ip} ` })); up(cover); const all = [...small, ...big, ...cover];
  const first = await slice('작은 법인', all, small.slice(0, 6), { pilotCount: 4 }); await wave(first);   // 상한 5(16대의 25% 는 4대지만 최소 5) — 4대를 썼다
  const o = await mk('큰 이름으로', all, { accounts: ROOT, scope: { keys: cover.slice(8, 14).map((t) => t.key) }, pilotCount: 3 }); assert.deepEqual(cover.slice(8, 14).map((t) => JSON.parse(row(o.id, t).ref).same), Array(6).fill([['c-small', '법인 small', '', '']]));
  await precheck(o.id); await plan(o.id); const ask = await need(o.id); assert.deepEqual(ask.share, [{ corp: 'c-small', name: '법인 small', sent: 4, busy: 0, adding: 3, limit: 5, total: 16 }]);
  const none = await mk('목록 서버', all, { accounts: ROOT, scope: { keys: [big[0].key] } }); assert.equal('same' in JSON.parse(row(none.id, big[0]).ref), false, '목록의 서버에는 적지 않는다');
  // 거꾸로도 — 추가 대상으로 먼저 바꾼 서버는, 뒤에 그 법인의 목록 서버를 바꾸는 회차의 누계에 든다
  const tiny = up(fleet('tiny', 16)); const shade = up(tiny.slice(0, 4).map((t, i) => ({ ...extra(`shade${i}`, 1, { corp: 'c-large', corpName: '법인 large' })[0], ip: t.ip }))); const both = [...tiny, ...big, ...shade]; db.run("DELETE FROM op_targets WHERE key LIKE 'x:%'");
  await wave(await slice('그늘 먼저', both, shade, { pilotCount: 3 })); const later = await need(await slice('목록 나중', both, tiny.slice(8, 12), { pilotCount: 3 })); assert.deepEqual(later.share, [{ corp: 'c-tiny', name: '법인 tiny', sent: 3, busy: 0, adding: 3, limit: 5, total: 16 }]);
});

/* ═══ ② 보호 설정은 더 엄격한 쪽 ═══ */

test('② 약해지는 것으로 치는 설정은 모두 이미 만든 회차를 풀지 못한다 — 새 값 기준만 만들 때 값(씨앗으로 다시 계산할 재료)', () => {
  const D = { ...St.DEFAULTS, twoPerson: true, waves: [5, 25, 100], perAccountTries: 2, perTargetTries: 3, tryWindowMin: 60, breaker: { consecutive: 3, sameReason: 5, minSample: 10, failPct: 30 }, window: { enabled: true, start: '22:00', end: '06:00', tz: 'Asia/Seoul', tzByCorp: {} }, revert: true, winMode: 'change', reverifyHours: 24 };
  // 약하게 바꾼 설정 하나씩 → [약화 코드, 바뀐 칸을 실행이 어떻게 보는가]
  const weak = { 'two-person-off': [{ twoPerson: false }, (g) => g.twoPerson, true], 'waves-ratio-up': [{ waves: [5, 60, 100] }, (g) => g.unapprovedPct, 25], 'tries-up': [{ perAccountTries: 3, perTargetTries: 5 }, (g) => [g.perAccountTries, g.perTargetTries], [2, 3]],
    'try-window-shorter': [{ tryWindowMin: 15 }, (g) => g.tryWindowMin, 60], 'breaker-looser': [{ breaker: { consecutive: 9, sameReason: 9, minSample: 50, failPct: 90 } }, (g) => g.breaker, D.breaker], 'window-off': [{ window: { ...D.window, enabled: false } }, (g) => g.windows, [D.window]],
    'window-moved': [{ window: { ...D.window, start: '08:00' } }, (g) => g.windows, [D.window, { ...D.window, start: '08:00' }]], 'revert-off': [{ revert: false }, (g) => g.revert, true], 'reverify-off': [{ reverifyHours: 0 }, (g) => g.reverifyHours, 24], 'win-reset': [{ winMode: 'reset' }, (g) => g.winMode, 'change'] };
  for (const [k, [patch, see, want]] of Object.entries(weak)) {
    const now = { ...D, ...patch }; assert.ok(St.weakenings(D, now).includes(k), k); assert.deepEqual(see(St.guardSettings(D, now)), want, `${k} — 만들 때가 강하다`); assert.deepEqual(see(St.guardSettings(now, D)), k === 'window-moved' ? [...want].reverse() : want, `${k} — 지금이 강하다`);
    assert.notDeepEqual(see(St.guardSettings(now, now)), want, `${k} — 둘 다 약하면 약하다`);
  }
  // 단계 수 · 비율은 만들 때 값이다(도중에 바꾸면 넣은 서버의 셈이 어긋난다) — 느슨하게 바꿔도 이미 만든 회차의 단계는 그대로다
  assert.ok(St.weakenings(D, { ...D, waves: [100] }).includes('waves-fewer')); assert.deepEqual(St.guardSettings(D, { ...D, waves: [100] }).waves, [5, 25, 100]);
  const loose = { ...D, complexity: { ...D.complexity, minLen: D.complexity.minLen - 1 } }; assert.deepEqual(St.weakenings(D, loose), ['complexity-weaker']); assert.equal(St.guardSettings(loose, D).complexity.minLen, loose.complexity.minLen, '새 값 기준은 만들 때 값');
  assert.deepEqual(Object.keys(St.WEAKEN_TEXT).sort(), [...Object.keys(weak), 'waves-fewer', 'complexity-weaker', 'base-lost'].sort(), '새 약화 코드는 이 시험에도 넣는다');
  // 재검증 — 0 은 '하지 않음'(가장 느슨하다) · 둘 다 켜졌으면 이른 쪽
  assert.deepEqual([[0, 0], [0, 48], [48, 0], [24, 72], [72, 24]].map(([b, l]) => St.guardSettings({ reverifyHours: b }, { reverifyHours: l }).reverifyHours), [0, 48, 48, 24, 24]);
});

/* ═══ ③ 설정 저장 · 승인 ═══ */

test('③ 설정 파일이 손상된 뒤의 첫 저장은 화면에 채워진 기본값 그대로여도 다른 소유자의 승인을 받는다 — 단독 소유자면 까닭을 남기고 저장한다', async () => {
  await reset({ window: hours(-2, 2), perAccountTries: 1 }); fs.writeFileSync(SETTINGS, '{ 깨진 파일'); const shown = St.loadSettings(); assert.equal(St.settingsLoadError()?.kind, 'corrupt'); assert.equal(shown.window.enabled, false, '화면에는 기본값이 채워진다');
  const r = St.proposeSettings(shown, { by: 'alice', approvers: 1 }); assert.deepEqual([r.applied, r.needApproval], [false, true]); assert.deepEqual(St.pendingSettings().weak.map((w) => w.code || w), ['base-lost']); assert.equal(St.settingsLoadError()?.kind, 'corrupt', '아직 저장하지 않았다');
  // 승인하면 되살아난다(견줄 지금 값이 없다 — 승인자가 본 '후' 를 저장한다)
  const ok = St.approveSettings({ by: 'bob', digest: St.pendingSettings().digest }); assert.ok(ok); assert.equal(St.settingsLoadError(), null); assert.equal(St.loadSettings().perAccountTries, shown.perAccountTries);
  // 손상되지 않았으면 같은 저장에 승인을 묻지 않는다
  assert.equal(St.proposeSettings(St.loadSettings(), { by: 'alice', approvers: 1 }).applied, true);
  fs.writeFileSync(SETTINGS, '깨짐'); St.loadSettings(); { const x = St.proposeSettings(St.loadSettings(), { by: 'alice', approvers: 0 }); assert.deepEqual([x.applied, x.weak, x.soleOwner], [true, ['base-lost'], true]); }
});

test('③ 설정 파일을 잠깐 읽지 못하는 동안의 승인은 503 이고 요청은 남는다 — 다시 읽히면 그 요청을 승인할 수 있다', async () => {
  await reset({ tryWindowMin: 60 }); assert.equal(St.proposeSettings({ tryWindowMin: 30 }, { by: 'alice', approvers: 1 }).needApproval, true); const { digest } = St.pendingSettings();
  const keep = `${SETTINGS}.keep`; fs.renameSync(SETTINGS, keep); fs.mkdirSync(SETTINGS);   // 읽기 오류(폴더) — root 로 돌아도 권한과 무관하게 난다
  try { for (const requesterOk of [null, () => false]) { assert.throws(() => St.approveSettings({ by: 'bob', digest, requesterOk }), (e) => code('settings-unreadable', 503)(e) && /요청은 그대로 두었습니다/.test(e.message)); assert.equal(St.pendingSettings()?.digest, digest, '요청을 지우지 않는다'); } } finally { fs.rmdirSync(SETTINGS); fs.renameSync(keep, SETTINGS); }
  St.approveSettings({ by: 'bob', digest }); assert.equal(St.loadSettings().tryWindowMin, 30); assert.equal(St.pendingSettings(), null);
  // 요청 뒤에 파일이 손상됐으면 견줄 지금 값이 없다 — 승인자가 본 '바뀐 뒤의 값' 을 그대로 저장한다(무효로 돌리지 않는다)
  await reset({ tryWindowMin: 60, perAccountTries: 1 }); St.proposeSettings({ tryWindowMin: 30 }, { by: 'alice', approvers: 1 }); fs.writeFileSync(SETTINGS, '{ 깨짐'); St.approveSettings({ by: 'bob', digest: St.pendingSettings().digest }); assert.deepEqual([St.loadSettings().tryWindowMin, St.loadSettings().perAccountTries, St.settingsLoadError()], [30, 1, null]);
  // 정말로 달라졌으면 무효다
  St.proposeSettings({ tryWindowMin: 20 }, { by: 'alice', approvers: 1 }); const d2 = St.pendingSettings().digest; const raw = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); fs.writeFileSync(SETTINGS, JSON.stringify({ ...raw, batchSize: 3 }));
  assert.throws(() => St.approveSettings({ by: 'bob', digest: d2 }), code('approval-stale')); assert.equal(St.pendingSettings(), null);
});

test('③ 설정에 없는 칸은 거절한다 — 한 글자 틀린 칸이 ‘적용됨’ 으로 끝나지 않는다 · 법인별 시간대의 열쇠는 법인 번호라 막지 않는다', () => {
  for (const [bad, name] of [[{ perAccountTrys: 1 }, 'perAccountTrys'], [{ breaker: { failpct: 10 } }, 'breaker.failpct'], [{ window: { startAt: '01:00' } }, 'window.startAt'], [{ complexity: { min: 9 } }, 'complexity.min'], [JSON.parse('{"__proto__":{"a":1}}'), '__proto__'], [{ '': 1 }, '이름 없음']]) {
    const e = St.settingsFormatIssue(bad); assert.deepEqual([e?.status, e?.code], [400, 'bad-input'], JSON.stringify(bad)); assert.ok(e.message.startsWith(`설정에 없는 칸입니다(${name})`), e.message);
  }
  assert.equal(St.settingsFormatIssue({ ...St.DEFAULTS, window: { ...St.DEFAULTS.window, tzByCorp: { 'vc-any': 'Europe/Warsaw' } } }), null); assert.equal(St.settingsFormatIssue({}), null);
});

/* ═══ ④ 회차 만들기 ═══ */

test('④ 같은 요청 표지 — 열려 있고 내용이 같은 회차만 돌려준다. 닫혔거나 내용이 다르면 거절하고, 표지의 근거(후보가 든 글의 지문)는 응답에 싣지 않는다', async () => {
  await reset(); const rows = up(fleet('req', 3)); const body = { accounts: ROOT, requestId: 'request-mark-0001', candidates: [C[0], C[1]] };
  const a = await mk('표지', rows, body); const again = await mk('표지', rows, body); assert.deepEqual(again, { ...a, reused: true }); assert.equal(db.get("SELECT COUNT(*) AS n FROM ops WHERE req = 'request-mark-0001'").n, 1);
  for (const o of [{ candidates: [C[0]] }, { candidates: [C[1], C[0]] }, { title: '다른 제목' }, { method: 'derive' }, { method: 'single' }, { accounts: { linuxLogin: ['root'], loginSelf: false } }, { scope: { keys: [rows[0].key] } }, { pilotCount: 2 }]) await assert.rejects(() => mk('표지', rows, { ...body, ...o }), (e) => { assert.deepEqual([e.status, e.code], [409, 'request-used'], JSON.stringify(o)); assert.match(e.message, /^앞서 이 요청으로 만든 회차와 내용이 다릅니다 — 회차를 만들지 않았습니다/); return true; });
  await assert.rejects(() => mk('다른 작전', rows, body), code('request-used'));
  assert.equal(JSON.stringify(await O.opView(a.id)).includes((await op(a.id)).cfg.reqFp), false); assert.equal((await op(a.id)).cfg.reqFp.length, 22);
  { const one = { ...body, requestId: 'request-mark-0009', method: 'single', singleScope: 'corp' }; const s1 = await mk('표지 단일', [rows[0]], one); assert.equal((await mk('표지 단일', [rows[0]], one)).id, s1.id); await assert.rejects(() => mk('표지 단일', [rows[0]], { ...one, singleScope: 'kind' }), code('request-used')); await R.closeOp(s1.id, { cancel: true }); }
  // 다른 사람의 같은 표지는 서로 모른다
  const other = await O.createOp({ campaign: '표지', kind: 'os', method: 'random', pilotCount: 5, ...body }, { by: 'bob', _targets: { rows } }); assert.equal(other.reused, undefined); assert.notEqual(other.id, a.id); await R.closeOp(other.id, { cancel: true });
  for (const cancel of [true]) { await R.closeOp(a.id, { cancel }); await assert.rejects(() => mk('표지', rows, body), (e) => { assert.deepEqual([e.status, e.code], [409, 'request-used']); assert.match(e.message, /^앞서 이 요청으로 만든 회차가 이미 닫혔거나 취소됐습니다/); return true; }); }
  { const b = await mk('표지 닫힘', rows, { ...body, requestId: 'request-mark-0002' }); await precheck(b.id); await R.closeOp(b.id); await assert.rejects(() => mk('표지 닫힘', rows, { ...body, requestId: 'request-mark-0002' }), code('request-used')); }
  // 앞 판이 만든 열린 회차(근거를 적어 두지 않음)는 예전처럼 돌려준다
  { const b = await mk('표지 옛', rows, { ...body, requestId: 'request-mark-0003' }); db.run("UPDATE ops SET cfg = json_remove(cfg, '$.reqFp') WHERE id = ?", b.id); assert.equal((await mk('표지 옛', rows, { ...body, requestId: 'request-mark-0003', candidates: [C[2]] })).reused, true); await R.closeOp(b.id, { cancel: true }); }
});

test('④ 모르는 칸은 거절한다 — 계정 칸의 한 글자 차이로 다른 계정까지 바꾸는 회차가 되지 않는다', async () => {
  await reset(); const rows = up(fleet('odd', 1));
  for (const [o, name] of [[{ pilotcount: 3 }, 'pilotcount'], [{ accounts: { loginself: false } }, 'accounts.loginself'], [{ accounts: { linuxlogin: ['root'] } }, 'accounts.linuxlogin'], [{ accounts: { ...ROOT, winlogin: [] } }, 'accounts.winlogin']]) await assert.rejects(() => mk('모르는 칸', rows, o), (e) => { assert.deepEqual([e.status, e.code], [400, 'bad-input']); assert.ok(e.message.startsWith(`모르는 칸이 있습니다(${name})`), e.message); return true; });
  assert.equal(db.get("SELECT COUNT(*) AS n FROM ops WHERE campaign = '모르는 칸'").n, 0); assert.ok((await mk('아는 칸', rows, { title: '제목', accounts: { linuxLogin: ['root'], winLogin: ['Administrator'], root: true, loginSelf: true, extra: [], device: '' }, otp: '123456' })).id);
});

test('④ 폴더로 좁힌 회차 — 위치를 모르는 VM 이 몇 대 빠졌는지 답한다(나머지 조건이 맞는 것만 · 직접 고른 회차와 폴더를 고르지 않은 회차는 0)', async () => {
  await reset(); const vm = (n, folderPath, o = {}) => lin(`o-fold-${n}`, { corp: 'c-fold', corpName: '폴더 법인', vcenterId: 'c-fold', folderPath, ...o }); const rows = up([vm(1, 'DC/web'), vm(2, 'DC/web/a'), vm(3, 'DC/db'), vm(4, null), vm(5, undefined), vm(6, null, { corp: 'c-fold2', vcenterId: 'c-fold2' })]);
  const at = (o) => mk('폴더', rows, { accounts: ROOT, scope: o }).catch((e) => e); const web = { folder: { vcenterId: 'c-fold', path: 'DC/web' } };
  { const r = await at(web); assert.deepEqual([r.targets, r.folderUnknown], [2, 2], r.message); await R.closeOp(r.id, { cancel: true }); }
  for (const [more, t] of [[{}, rows[0]], [web, rows[0]], [web, rows[3]]]) { const r = await at({ ...more, keys: [t.key] }); assert.deepEqual([r.targets, r.folderUnknown], [1, 0]); await R.closeOp(r.id, { cancel: true }); } { const r = await at({}); assert.deepEqual([r.targets, r.folderUnknown], [6, 0]); await R.closeOp(r.id, { cancel: true }); }
  { const e = await at({ folder: { vcenterId: 'c-fold', path: 'DC/none' } }); assert.equal(e.status, 400); assert.equal(e.message, '고른 범위에 대상이 없습니다 — 폴더 위치를 모르는 VM 이 2대 있습니다(이 폴더에 있는지 알 수 없어 넣지 않습니다)'); }
});

test('④ 회차의 대상 목록은 나눠 읽어도 회차의 차례 그대로 전부 나온다 — 1,000줄을 넘는 회차 · 상한', async () => {
  await reset(); const rows = fleet('many', 2300).map((t, i) => ({ ...t, key: `vm:c-many:${String((i * 7919) % 2300).padStart(5, '0')}` })); const { id } = await mk('많은 대상', rows, { accounts: ROOT });
  const list = await O.listOpTargets(id); assert.deepEqual(list.map((t) => t.key), rows.map((t) => t.key)); assert.deepEqual((await O.listOpTargets(id, { limit: 3 })).map((t) => t.key), rows.slice(0, 3).map((t) => t.key));
  await assert.rejects(O.listOpTargets('op-none'), (e) => e.status === 404); await R.closeOp(id, { cancel: true });
});

/* ═══ ⑤ 점검 결과의 로그인 계정 ═══ */

test('⑤ 보내지 않은 계정으로 로그인됐다는 점검은 통째로 읽지 못한 것이다 — 그 이름으로 새 값을 만들지 않고 로그인 계정으로 적지 않는다', async () => {
  await reset(); const [t, u] = up(fleet('forged', 2, { exec: 'edge:o2' })); const { id } = await mk('지어낸 계정', [t, u], { accounts: { linuxLogin: ['root', 'admin'], root: true, loginSelf: true } });
  const run = await R.startPrecheck(id); await edgeTurn('o2', async (job, targets) => ({ ok: true, results: (await X.runBatch({ mode: job.kind, targets }, { concurrency: 1 })).map((r) => (r.key === t.key ? { ...r, survey: { ...r.survey, account: 'svc-backup', accounts: ['root', 'svc-backup'] }, login: r.login && { ...r.login, account: 'svc-backup' } } : r)) })); await run.done;
  assert.deepEqual([row(id, t).pre_state, row(id, t).pre_reason, row(id, u).pre_state], ['unreachable', 'precheck-conflict', 'pending']); assert.equal(row(id, t).login_account || '', ''); assert.equal(db.get("SELECT COUNT(*) AS n FROM survey WHERE key = ? AND (login = 'ok' OR account != '')", t.key).n, 0);
  const p = await plan(id); assert.deepEqual([p.servers, db.get("SELECT COUNT(*) AS n FROM ledger WHERE account = 'svc-backup'").n], [1, 0]); assert.match(REASONS['precheck-conflict'], /보내지 않은 계정으로 로그인됐다고 답함/);
  // 판정 자체 — Windows 는 대소문자를 가리지 않고, 보낸 조합이 없는 통로(ESXi)는 견주지 않는다
  const pre = (input, account) => Out.settlePrecheck(input, { key: 'k', state: 'pending', survey: { account, accounts: [account] }, attempts: [] });
  assert.equal(pre({ family: 'windows', tries: [{ account: 'Administrator' }] }, 'administrator').state, 'pending'); assert.equal(pre({ family: 'linux', tries: [{ account: 'Admin' }] }, 'admin').reason, 'precheck-conflict'); assert.equal(pre({ family: 'device', tries: [] }, 'root').state, 'pending');
});

/* ═══ ⑥ 라우트 ═══ */

const chains = new Map(); { const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
/** `step` 번째 처리기(-1 = 핸들러 · -2 = 본인 OTP 게이트) */
const call = async (key, { id = '', body = {}, query = {}, user = 'alice', step = -1 } = {}) => {
  const [m, p] = key.split(' '); let passed = false; let out = null;
  await new Promise((resolve, reject) => { const res = { code: 200, status(c) { this.code = c; return this; }, set() { return this; }, json(b) { this.body = b; resolve(); return this; } }; out = res; Promise.resolve(chains.get(key).at(step)({ method: m.toUpperCase(), route: { path: p }, body, params: { id }, query, user: { username: user }, ip: '127.0.0.1' }, res, () => { passed = true; resolve(); })).catch(reject); });
  return { code: out.code, body: out.body, passed };
};
const audits = () => fs.readdirSync(B.tmp).filter((n) => /^audit/.test(n)).map((n) => fs.readFileSync(path.join(B.tmp, n), 'utf8')).join('\n').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
const audited = async (fn) => { const n = audits().length; const r = await fn(); return [r, audits().slice(n).map((a) => [a.user, a.action, a.target, a.detail])]; };
const OPS = '/pwrotate/ops/:id';

test('⑥ 법인 목록 — 미리 보기 주소는 JSON 배열 글자다(쉼표가 든 번호 · 법인 미지정) · 옛 쉼표 표기도 받는다 · 빈 목록과 틀린 형식은 전 법인으로 읽지 않고 거절한다', async () => {
  const q = RT.corpsQuery; assert.deepEqual([q(undefined), q(null), q('')], [null, null, null]); assert.deepEqual([q('["a,b",""]'), q('["vc1"]'), q('vc1,vc2'), q('vc1')], [['a,b', ''], ['vc1'], ['vc1', 'vc2'], ['vc1']]);
  for (const bad of ['[', '[]', '[1]', '[null]', '["a",{}]', ',', JSON.stringify(Array(201).fill('a'))]) assert.throws(() => q(bad), (e) => e.status === 400, bad);
  assert.throws(() => RT.strs([]), (e) => e.status === 400 && /비었습니다/.test(e.message)); assert.throws(() => RT.strs(['a', '']), (e) => e.status === 400); assert.deepEqual([RT.strs(['a', ''], 5, 'x', { blank: true }), RT.strs(undefined)], [['a', ''], null]);
  await reset(); const rows = up([...fleet('q1', 2, { corp: 'c,q1' }), ...fleet('q2', 3, { corp: '' })]); const { id } = await mk('법인 고르기', rows, { accounts: ROOT }); await precheck(id); await plan(id); const see = async (corps) => (await call(`get ${OPS}/wave-preview`, { id, query: { corps } })).body.count;
  assert.deepEqual([await see('["c,q1"]'), await see('[""]'), await see('["c,q1",""]'), await see(undefined)], [2, 3, 5, 5]); assert.equal((await call(`get ${OPS}/wave-preview`, { id, query: { corps: '[' } })).code, 400);
  // 시작도 같은 목록을 받는다 — 법인 미지정만 · 빈 목록은 OTP 를 쓰기 전에 거절
  for (const [k, body] of [['wave', { corps: [] }], ['wave', { keys: [] }], ['precheck', { keys: [] }], ['verify', { keys: [] }], ['retry', { keys: [] }], ['retry', {}]]) { const r = await call(`post ${OPS}/${k}`, { id, body: { ...body, otp: '000000' }, step: -2 }); assert.deepEqual([r.code, r.passed, r.body.otpFailed], [400, false, undefined], `${k} ${JSON.stringify(body)}`); }
  const r = await call(`post ${OPS}/wave`, { id, body: { corps: [''] } }); assert.deepEqual([r.code, r.body.count, r.body.outside], [200, 3, 0]); await settle(id); assert.deepEqual(rows.map((t) => st(id, t)[0]), ['pending', 'pending', 'changed', 'changed', 'changed']);
});

test('⑥ 허용 시간 밖인 서버 — 미리 보기가 몇 대인지 먼저 말하고, 시작 답과 감사는 실제로 시작한 수를 적는다(승인으로 시작해도 같다)', async () => {
  await reset({ window: { ...hours(-2, 2), tzByCorp: { 'c-shut': 'Asia/Kolkata' } } }); const rows = up([...fleet('open', 2), ...fleet('shut', 3)]);
  // 인도는 UTC+5:30 — 지금 그 법인의 시각은 창 밖이다
  let id = await slice('창 섞임', rows, rows); const pv = (await call(`get ${OPS}/wave-preview`, { id })).body; assert.deepEqual([pv.count, pv.outside], [5, { n: 3, all: false, never: false, corps: [{ corp: 'c-shut', name: '법인 shut', n: 3 }] }]);
  let [r, log] = await audited(() => call(`post ${OPS}/wave`, { id, body: { seen: { wave: pv.wave, count: pv.count } } })); assert.deepEqual([r.code, r.body], [200, { ok: true, needApproval: false, wave: pv.wave, count: 2, outside: 3, stuck: 0 }]); assert.equal(log[0][3], `단계 ${pv.wave} · 2대 · 허용 시간 밖이라 보내지 않음 3대`); await settle(id); assert.deepEqual(rows.map((t) => st(id, t)[0]), ['changed', 'changed', 'pending', 'pending', 'pending']);
  // 전부 밖이면 시작하지 않는다 · 창이 없으면 미리 보기에 칸이 비어 있다
  { const x = (await call(`get ${OPS}/wave-preview`, { id })).body; assert.deepEqual([x.count, x.outside.all], [3, true]); } await assert.rejects(() => R.startWave(id, { by: 'alice' }), code('outside-window')); setLive({ window: { ...St.loadSettings().window, enabled: false } });
  await reset({ ...TWO, waves: [100] }); const two = up([...fleet('open2', 2), ...fleet('shut2', 2)]); id = await slice('승인 창', two, two); assert.equal((await call(`get ${OPS}/wave-preview`, { id })).body.outside, null); setLive({ window: { ...hours(-2, 2), tzByCorp: { 'c-shut2': 'Asia/Kolkata' } } });
  assert.equal((await call(`post ${OPS}/wave`, { id })).body.needApproval, true); const { digest } = (await O.opView(id)).approval; [r, log] = await audited(() => call(`post ${OPS}/approve`, { id, user: 'bob', body: { digest } })); assert.deepEqual([r.code, r.body.count, r.body.outside], [200, 2, 2], JSON.stringify(r.body)); assert.match(log[0][3], /2대 · 허용 시간 밖이라 보내지 않음 2대 · 요청 alice/); await settle(id);
});

test('⑥ 폴더로 좁힌 회차 만들기 — 위치를 몰라 넣지 못한 VM 의 수가 답과 감사에 함께 남는다', async () => {
  await reset(); const { store } = await import('../src/store.js'); const had = store.snapshot; const vm = (n, folderPath) => ({ id: `vc-fd:vm-${n}`, vcenterId: 'vc-fd', name: `fd-${n}`, ipAddress: `10.87.0.${n}`, powerState: 'POWERED_ON', guestOS: 'Rocky Linux 9 (64-bit)', toolsStatus: 'RUNNING', template: false, folderPath });
  fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-fd', name: '폴더 법인', host: 'https://10.1.0.9', collectMode: 'direct' }] }));
  try {
    store.snapshot = { ...had, initial: false, vcenters: [{ id: 'vc-fd', status: 'connected' }], hosts: [], vms: [vm(1, '/web'), vm(2, '/web/a'), vm(3, '/db'), vm(4, null)], generatedAt: '2026-12-23T00:00:00.000Z' };
    const [r, log] = await audited(() => call('post /pwrotate/ops', { body: { campaign: '폴더 감사', kind: 'os', method: 'random', candidates: [C[0]], scope: { folder: { vcenterId: 'vc-fd', path: '/web' } } } }));
    assert.deepEqual([r.code, r.body.targets, r.body.folderUnknown], [200, 2, 1], JSON.stringify(r.body)); assert.equal(log[0][3], '대상 2대(바꿀 수 있는 2대) · 후보 1개 · 방식 무작위 · 폴더 위치를 모르는 VM 1대는 넣지 않음 · 작전 폴더 감사');
  } finally { store.snapshot = had; fs.rmSync(path.join(B.tmp, 'vcenters.json')); }   // 시나리오: 뒤의 시험은 등록부 없이 돈다
});

test('⑥ 재검증의 답 — 다른 회차가 바꾸는 중이라 이번에 보지 않은 서버의 수를 따로 답한다(전부면 거절하며 같은 수를 싣는다)', async () => {
  await reset(); const rows = up(fleet('mv', 3)); const a = await slice('앞 작전', rows, rows); await wave(a); assert.deepEqual(rows.map((t) => st(a, t)[0]), ['changed', 'changed', 'changed']); await R.closeOp(a);
  const two = rows.slice(0, 2); const b = await slice('뒤 작전', rows, two); for (const t of two) { const sv = B.servers.get(t.ip); sv.change = () => { sv.down = true; return 'lost'; }; } await wave(b); assert.deepEqual(two.map((t) => st(b, t)[0]), ['sent', 'sent']);
  let r = await call(`post ${OPS}/verify`, { id: a, body: { re: true } }); assert.deepEqual([r.code, r.body], [200, { ok: true, started: 1, stuck: 0, waiting: 0, moving: 2 }]); await settle(a);
  r = await call(`post ${OPS}/verify`, { id: a, body: { re: true, keys: two.map((t) => t.key) } }); assert.deepEqual([r.code, r.body.moving, r.body.waiting, r.body.reason], [400, 2, undefined, '서버 2대는 다른 회차가 바꾸는 중입니다 — 그 회차가 끝난 뒤 다시 하세요']);
});

test('⑥ 버린 값의 목록은 말없이 잘리지 않는다 — 200건까지 싣고 전체 수를 함께 답한다 · 다 실었으면 수를 붙이지 않는다', async () => {
  await reset(); const [t] = up(fleet('hist', 1)); const { sealAlways } = await import('../src/pwrotate/vault.js'); const v = (x) => { const r = sealAlways(x); return r.value ?? r; };
  const add = (n) => db.tx(() => { for (let i = 0; i < n; i += 1) db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, value) VALUES (?,?,'root','op-x','closed',?)", Date.now(), t.key, v(`Dropped#${i}`)); });
  add(200); let r = await call('get /pwrotate/ledger/history', { query: { key: t.key, account: 'root' } }); assert.deepEqual([r.body.dropped.length, 'droppedTotal' in r.body], [200, false], JSON.stringify(r.body).slice(0, 200)); add(5); r = await call('get /pwrotate/ledger/history', { query: { key: t.key, account: 'root' } }); assert.deepEqual([r.body.dropped.length, r.body.droppedTotal], [200, 205]); assert.equal(JSON.stringify(r.body).includes('Dropped#'), false);
});

test('⑥ 새 값 만들기의 거절 — 넣은 값 자체의 문제는 ‘기준 미달 0건’ 이 아니라 그 까닭으로 감사에 남는다 · 바꿀 칸이 없는 설정 저장은 OTP 를 쓰기 전에 거절한다', async () => {
  await reset(); const rows = up(fleet('typed', 2)); const tried = async (name, o, body) => { const { id } = await mk(name, rows, { accounts: ROOT, ...o }); await precheck(id); const [r, log] = await audited(() => call(`post ${OPS}/plan`, { id, body })); assert.equal(r.code, 400, JSON.stringify(r.body)); await R.closeOp(id); return log.map((l) => [l[1], l[3]]); };
  const typed = [['비밀번호 변경 새 값 만들기 거절(넣은 값의 문제)', '비밀 문구 · 씨앗 · 단일 비밀번호가 조건에 맞지 않음 · 아무것도 기록하지 않음']];
  assert.deepEqual(await tried('짧은 씨앗', { method: 'derive' }, { seed: 'short' }), typed); assert.deepEqual(await tried('문구 없음', { method: 'compose', rule: { tokens: [{ type: 'secret' }, { type: 'fixed', text: '-Aa9' }, { type: 'ip', n: 3 }] } }, {}), typed);
  assert.deepEqual(await tried('짧은 값', { method: 'single', singleScope: 'all' }, { single: { scope: 'all', values: { '*': 'short' } } }), [['비밀번호 변경 새 값 만들기 실패(기준 미달)', '기준 미달 2건']], '서버마다의 기준 미달은 전과 같다');
  const save = [...chains.keys()].find((k) => /^(put|post) \/pwrotate\/settings$/.test(k)); const x = await call(save, { body: { settings: {}, otp: '000000' }, step: -2 }); assert.deepEqual([x.code, x.passed, x.body.reason], [400, false, '바꿀 칸이 없습니다 — 저장하지 않았습니다']);
});

test('⑥ 요청 취소는 화면에서 본 그 요청만 — 설정 · 단계 승인 모두 그 사이 바뀐 요청은 남기고, 하지 않은 취소를 했다고 적지 않는다', async () => {
  await reset({ tryWindowMin: 60 }); const CUT = 'post /pwrotate/settings/approval-cancel'; const ask = (n) => { assert.equal(St.proposeSettings({ tryWindowMin: n }, { by: 'alice', approvers: 1 }).needApproval, true); return St.pendingSettings().digest; };
  const first = ask(30); let [r, log] = await audited(() => call(CUT, { user: 'bob', body: { digest: first } })); assert.deepEqual([r.code, r.body, log[0].slice(1)], [200, { ok: true, cancelled: true }, ['비밀번호 일괄 변경 설정 약화 — 승인 요청 취소', 'pwrotate', '']]);
  const second = ask(20); assert.notEqual(second, first); [r, log] = await audited(() => call(CUT, { user: 'bob', body: { digest: first } })); assert.deepEqual([r.code, r.body, log[0][3]], [200, { ok: true, cancelled: false, changed: true }, '화면에서 본 요청이 아님 — 취소하지 않음']); assert.equal(St.pendingSettings().digest, second);
  [r, log] = await audited(() => call(CUT, { user: 'bob' })); assert.deepEqual([r.body, St.pendingSettings()], [{ ok: true, cancelled: true }, null], '표지가 없으면 지금 요청'); [r, log] = await audited(() => call(CUT, { user: 'bob', body: { digest: second } })); assert.deepEqual([r.body, log[0][3]], [{ ok: true, cancelled: false }, '대기 중인 요청 없음']);
  // 단계 승인 — 거절은 409 이고 감사 줄이 없다
  await reset({ twoPerson: true }); const rows = up(fleet('cut', 2)); const id = await slice('취소 라우트', rows, rows); const send = async () => { assert.equal((await call(`post ${OPS}/wave`, { id })).body.needApproval, true); return (await O.opView(id)).approval.digest; };
  const a = await send(); assert.equal((await call(`post ${OPS}/approval-cancel`, { id, user: 'bob', body: { digest: a } })).code, 200); db.run("UPDATE op_targets SET state = 'skipped' WHERE op_id = ? AND key = ?", id, rows[0].key); const b = await send(); assert.notEqual(a, b);
  [r, log] = await audited(() => call(`post ${OPS}/approval-cancel`, { id, user: 'bob', body: { digest: a } })); assert.deepEqual([r.code, r.body.code, log], [409, 'approval-changed', []]); assert.equal((await O.opView(id)).approval.digest, b); assert.equal((await call(`post ${OPS}/approval-cancel`, { id, user: 'bob', body: { digest: 7 } })).code, 400);
  [r, log] = await audited(() => call(`post ${OPS}/approval-cancel`, { id, user: 'bob', body: { digest: b } })); assert.deepEqual([r.code, log.map((l) => l.slice(1))], [200, [['비밀번호 변경 승인 요청 취소', id, '요청 alice']]]); assert.equal((await O.opView(id)).approval, null);
});

test('⑥ 새 값을 만들 서버를 모두 다른 회차가 잡고 있다 — 감사에 뺀 수가 남고, 만들지 않은 값의 길이는 적지 않는다', async () => {
  await reset(); const rows = up(fleet('hold', 2)); const one = await slice('잡은 회차', rows, rows); const set = (v) => { for (const t of rows) db.run('UPDATE op_targets SET state = ? WHERE op_id = ? AND key = ?', v, one, t.key); };
  set('excluded'); const { id } = await mk('잡힌 회차', rows, { accounts: ROOT }); await precheck(id); set('pending'); const [r, log] = await audited(() => call(`post ${OPS}/plan`, { id })); assert.deepEqual([r.code, r.body.servers, r.body.excluded, log[0].slice(1)], [200, 0, 2, ['비밀번호 변경 새 값 만들기(원장 선기록)', id, '서버 0대 · 값 0개 · 다른 회차가 잡고 있어 뺀 서버 2대']]);
});

/* ═══ ⑦ 저장 계정 갱신 ═══ */

const OLD = 'Old#Stored-1'; const NEW = 'New#Verified-1';
/** 등록부 · 설정을 끼운 회차 끝의 공통 계정 판정 — 쓴 것을 `saved` 에 모은다 */
const sharedDeps = (o, saved) => ({ bmstor: { registryLoadError: () => null, listBmServersRaw: () => o.bm || [] }, refs: { accountSides: (sv) => [{ shared: false, unread: false, ef: sv?.acc ? { accountId: sv.acc, source: 'os' } : { source: 'none' } }] },
  keyStore: { keyStoreLoadError: () => null, accountFamily: () => 'linux', accountById: (id) => o.accounts?.[id] || null, listAccountsRaw: () => o.idracAccounts || [], saveAccount: (p) => { saved.push(['idrac', p.id]); return { ok: true }; } }, saveAccountChecked: async (a) => { saved.push(['account', a.input.id]); return { ok: true }; },
  scanRanges: { scanRangesLoadError: () => null, listScanRanges: () => Object.values(o.ranges || {}), getScanRangeRaw: (id) => (o.ranges?.[id] ? { ...o.ranges[id] } : null), saveScanRanges: (b) => { saved.push(['range', b.id]); return { ok: true }; } },
  idrac: { registryLoadError: () => null, loadRegistry: () => structuredClone(o.idracs || []), isHpeEntry: () => false, makeScanReplaceScope: ({ scanRangeId }) => (s) => s.scanRangeId === scanRangeId },
  guestScans: { guestScansReadError: () => null, guestScansUndecryptable: () => 0, guestScanCredJobs: () => o.scans || [], setGuestScanPassword: (id) => { saved.push(['scan', id]); return { ok: true }; } }, isSystemVm: () => false,
  gpu: { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => ({ vcenters: structuredClone(o.guest || {}) }), saveGpuGuestSettings: (g) => { saved.push(['guest', JSON.stringify(g)]); } }, agentGpu: { gpuGuestConfigLoadError: () => null, listAssignedGpuGuestAgents: () => [], getAssignedGpuGuest: () => null, setAssignedGpuGuest: () => {} }, store: { get: () => ({ vcenters: o.vcenters || [], vms: o.vms || [] }) } });
/** 원장에 '이 회차가 검증한 값' 으로 적는다 */
const verified = async (opId, campaign, list) => { await L.planValues(opId, campaign, list.map(([key, account, value]) => ({ key, account, value, name: key, ip: '', corp: 'c', kind: 'vm-linux' })), { by: 'alice' }); for (const [key, account] of list) { await L.markSent(opId, key, account); assert.equal((await L.commitVerified(opId, campaign, key, account, {})).ok, true); } };
const idr2 = (id) => B.idr(id, 'Admin');
const single = (name, rows, o = {}) => mk(name, rows, { method: 'single', singleScope: 'all', accounts: ROOT, ...o });

test('⑦ Linux · iDRAC 에서 이름의 대소문자가 다르면 다른 계정이다 — 저장된 비밀번호를 덮지 않고, 비슷한 이름이면 메모를 남긴다 · Windows 는 같은 계정이다', async () => {
  await reset(); const I = await import('../src/idrac/registry.js'); const save = (name, osName, username) => { const r = Reg.saveBmServer({ name, host: `10.88.0.${save.n += 1}`, os: osName, port: osName === 'windows' ? 5986 : 22, username, password: OLD, mounts: ['/'] }); assert.equal(r.ok, true, r.reason); return r.server?.id || r.id; }; save.n = 10;
  const lx = save('o-lx', 'linux', 'admin'); const wn = save('o-wn', 'windows', 'administrator'); const pw = (id) => Reg.listBmServersRaw().find((s) => s.id === id).password; const bm = (id, family) => ({ key: `bm:${id}`, host: Reg.listBmServersRaw().find((s) => s.id === id).host, ...(family ? { family } : {}) }); const go = async (row, account) => (await Cs.syncStoredMany([{ row, account, value: NEW }]))[0];
  for (const fam of ['linux', '']) { const r = await go(bm(lx, fam), 'Admin'); assert.deepEqual([r.updated, r.skipped.map((x) => x.code), pw(lx)], [[], ['other-account'], OLD], fam || '종류 없음 — 등록부의 OS 로'); }
  assert.deepEqual([(await go(bm(lx, 'linux'), 'root')).skipped, pw(lx)], [[], OLD], '전혀 다른 이름은 예전처럼 조용하다'); assert.deepEqual([(await go(bm(wn), 'Administrator')).updated, pw(wn)], [['bmstor'], NEW], 'Windows — 등록부의 OS 로도 가린다'); assert.deepEqual([(await go(bm(lx, 'linux'), 'admin')).updated, pw(lx)], [['bmstor'], NEW]);
  // iDRAC 은 글자 그대로다
  const added = I.addServer({ id: 'o-idrac', name: 'o-idrac', host: 'https://10.88.0.60', username: 'root', password: OLD }); assert.ok(added.ok !== false, JSON.stringify(added)); const d = I.loadRegistry().find((x) => x.name === 'o-idrac'); const now = () => I.loadRegistry().find((x) => x.id === d.id).password;
  { const r = await go({ key: `idrac:${d.id}`, host: d.host, family: 'device' }, 'ROOT'); assert.deepEqual([r.updated, r.skipped.map((x) => x.code), now()], [[], ['other-account'], OLD]); } assert.deepEqual([(await go({ key: `idrac:${d.id}`, host: d.host, family: 'device' }, 'root')).updated, now()], [['idrac'], NEW]);
  // 쓰는 곳 표시(대상 상세)도 같은 판정
  assert.deepEqual([await Cs.storedUses({ key: `bm:${lx}`, family: 'linux' }, 'Admin'), await Cs.storedUses({ key: `bm:${lx}`, family: 'linux' }, 'admin'), await Cs.storedUses({ key: `bm:${wn}`, family: 'windows' }, 'ADMINISTRATOR'), await Cs.storedUses({ key: `idrac:${d.id}` }, 'Root')], [[], [{ where: 'bmstor', source: 'server' }], [{ where: 'bmstor', source: 'server' }], []]);
});

test('⑦ 여럿이 함께 쓰는 저장 계정 — 이름의 대소문자만 다른 계정이 검증됐다고 공통 비밀번호를 덮지 않는다(공통 계정 · 스캔 대역 · iDRAC 공통 · VM 공용 · 게스트 조사)', async () => {
  await reset({ credSync: true }); const rows = [lin('o-sh-1', { key: 'bm:sh1', kind: 'bm-linux', channel: 'ssh' }), lin('o-sh-2', { key: 'bm:sh2', kind: 'bm-linux', channel: 'ssh' }), lin('o-vsh-1', { key: 'vm:vcS:vm-1', corp: 'vcS', vcenterId: 'vcS' }), win('o-vsh-2', { key: 'vm:vcS:vm-2', corp: 'vcS', vcenterId: 'vcS' })];
  const { id } = await single('공통 이름', rows); await verified(id, '공통 이름', [['bm:sh1', 'Admin', NEW], ['bm:sh2', 'Admin', NEW], ['vm:vcS:vm-1', 'Admin', NEW], ['vm:vcS:vm-2', 'administrator', NEW]]);
  const fleetOf = (username) => ({ bm: [{ id: 'sh1', os: 'linux', acc: 'a1' }, { id: 'sh2', os: 'linux', acc: 'a1' }], accounts: { a1: { id: 'a1', kind: 'os', username, password: OLD } }, vcenters: [{ id: 'vcS', status: 'ok' }], vms: [{ id: 'vcS:vm-1', vcenterId: 'vcS', name: 'a', guestOS: 'Rocky Linux 9 (64-bit)' }, { id: 'vcS:vm-2', vcenterId: 'vcS', name: 'b', guestOS: 'Microsoft Windows Server 2022 (64-bit)' }],
    guest: { vcS: { enabled: true, username, password: OLD, winUsername: 'Administrator', winPassword: OLD } }, scans: [{ id: 'j1', vcenterId: 'vcS', os: 'linux', guestUser: username }] });
  let saved = []; let r = await Cs.syncSharedForOp(id, { _deps: sharedDeps(fleetOf('admin'), saved) }); assert.deepEqual([r.ran, r.errors, r.accounts, r.guestScans, saved.filter(([k]) => k !== 'guest')], [true, [], { updated: 0, stale: 0, failed: 0 }, { updated: 0, stale: 0, failed: 0 }, []]);
  { const g = JSON.parse(saved.find(([k]) => k === 'guest')[1]).vcenters.vcS; assert.deepEqual([g.password, g.winPassword], [undefined, NEW], '바꾸는 칸만 보낸다 — Windows 공용 계정은 대소문자를 가리지 않는다'); }
  saved = []; r = await Cs.syncSharedForOp(id, { _deps: sharedDeps(fleetOf('Admin'), saved) }); assert.deepEqual([r.accounts.updated, r.guestScans.updated, saved.filter(([k]) => k !== 'guest').map(([k]) => k).sort()], [1, 1, ['account', 'scan']]);
  // iDRAC — 대역 계정 · 공통 계정
  const dev = [idr2('d1'), idr2('d2')]; const o = await O.createOp({ campaign: '공통 장비', kind: 'idrac', method: 'single', singleScope: 'all', candidates: [C[0]], accounts: { device: 'Admin' }, pilotCount: 5 }, { by: 'alice', _targets: { rows: dev } }); await verified(o.id, '공통 장비', [['idrac:d1', 'Admin', NEW], ['idrac:d2', 'Admin', NEW]]);
  const idracs = (username) => ({ idracs: ['d1', 'd2'].map((x) => ({ id: x, username: 'Admin', type: 'idrac', scanRangeId: 'r1' })), ranges: { r1: { id: 'r1', datacenterId: 'dc1', ranges: ['10.0.0.0/24'], username, password: OLD } }, idracAccounts: [{ id: 'ia1', kind: 'idrac', username, password: OLD, copies: ['d1', 'd2'] }] });
  saved = []; r = await Cs.syncSharedForOp(o.id, { _deps: sharedDeps(idracs('admin'), saved) }); assert.deepEqual([r.scanRanges.updated, r.idracAccounts.updated, saved], [0, 0, []]);
  saved = []; r = await Cs.syncSharedForOp(o.id, { _deps: sharedDeps(idracs('Admin'), saved) }); assert.deepEqual([r.scanRanges.updated, r.idracAccounts.updated, saved.map(([k]) => k).sort()], [1, 1, ['idrac', 'range']]);
});

test('⑦ 원장을 조각으로 나눠 읽어도 판정은 같다 — 2천 줄이 넘는 작전에서 마지막 한 대까지 전부 검증됐을 때만 공통 계정을 바꾼다', async () => {
  await reset({ credSync: true }); const N = 4100; const keys = Array.from({ length: N }, (_, i) => `bm:o-many-${String(i).padStart(5, '0')}`); const { id } = await single('많은 원장', [lin('o-many-seed', { key: keys[0], kind: 'bm-linux', channel: 'ssh' })]);
  await verified(id, '많은 원장', [[keys[0], 'root', NEW]]); const seed = db.get('SELECT * FROM ledger WHERE key = ?', keys[0]); const hist = db.get("SELECT * FROM ledger_hist WHERE key = ? AND event = 'verified'", keys[0]); const cols = Object.keys(seed); const hcols = Object.keys(hist).filter((c) => c !== 'id');
  // 다른 작전의 줄을 사이에 섞는다 — 조각의 경계가 이 작전의 줄 수와 어긋나게
  db.tx(() => { for (let i = 1; i < N; i += 1) { for (const [key, campaign] of [[keys[i], seed.campaign], [`bm:o-else-${i}`, '남의 작전']]) db.run(`INSERT INTO ledger (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => (c === 'key' ? key : c === 'campaign' ? campaign : seed[c]))); db.run(`INSERT INTO ledger_hist (${hcols.join(',')}) VALUES (${hcols.map(() => '?').join(',')})`, ...hcols.map((c) => (c === 'key' ? keys[i] : hist[c]))); } });
  const o = { bm: keys.map((k) => ({ id: k.slice(3), os: 'linux', acc: 'a1' })), accounts: { a1: { id: 'a1', kind: 'os', username: 'root', password: OLD } } }; const run = async (more = {}) => { const saved = []; const r = await Cs.syncSharedForOp(id, { _deps: sharedDeps({ ...o, ...more }, saved) }); return [r.errors, r.accounts, saved.length]; };
  assert.deepEqual(await run(), [[], { updated: 1, stale: 0, failed: 0 }, 1]);
  // 한 대라도 빠지면 바꾸지 않는다 — 앞 · 조각 경계 · 끝
  for (const i of [1, 999, 1000, 1001, 2050, N - 1]) { db.run("UPDATE ledger SET phase = 'check' WHERE key = ?", keys[i]); assert.deepEqual(await run(), [[], { updated: 0, stale: 1, failed: 0 }, 0], `${i}번째`); db.run("UPDATE ledger SET phase = 'verified' WHERE key = ?", keys[i]); }
  // 남의 작전에서 검증된 서버는 세지 않는다
  assert.deepEqual(await run({ bm: [...o.bm, { id: 'o-else-7', os: 'linux', acc: 'a1' }] }), [[], { updated: 0, stale: 1, failed: 0 }, 0]);
  db.run("DELETE FROM ledger WHERE key LIKE 'bm:o-else-%' OR key LIKE 'bm:o-many-%'"); db.run("DELETE FROM ledger_hist WHERE key LIKE 'bm:o-many-%'");
});
