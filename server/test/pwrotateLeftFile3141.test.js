import './_isolateConfig.js';
/**
 * pwrotateLeftFile3141.test.js — v3.141 7차 반증(7A F2): 올린 뒤 시작하기 전에 vCenter 와 끊기면 게스트에 비밀번호를 담은 임시 파일(portal-pwr-….in)이 남는다.
 *   예전에는 뒤의 점검 · 변경이 그 파일을 치우지도, 남았다고 말하지도 않았다. 지금은 그 VM 에서 다음에 도는 첫 명령이 먼저 지우고, 남아 있는 동안은 대상 메모가 말한다.
 * 가짜 vCenter(이 프로세스 안) 위에서 진짜 chGuest.js · guestops.js 를 돌리고, 게스트의 `/tmp` 는 임시 폴더다 — 스크립트의 앞부분(지우기 · 찾기)은 실제 sh 로, 명령은 가짜 서버(_pwLinuxBox)의 셸로 돈다. 실기 아님.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pwBox } from './_pwBox.js';
import { linuxBox, closeBoxes } from './_pwLinuxBox.js';

const B = await pwBox('pwleft3141');
const { R, X, db, C, lin, reset, mk, row, st, precheck, plan, wave, verify, edgeTurn } = B;
const { createGuestChannel, SWEEP_MIN } = await import('../src/pwrotate/chGuest.js');
const { sanitizeResults } = await import('../src/pwrotate/sanitize.js');
const { TARGET_MS } = await import('../src/pwrotate/budget.js');
const { OUT_BLOCKED_EXIT } = await import('../src/gpu/guestops.js');
const { winSweepScript } = await import('../src/pwrotate/windows.js');

const closing = [];
after(() => { for (const f of closing) f(); X._setChannelsForTest(null); closeBoxes(); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ═══ 가짜 vCenter — VM 마다 자기 /tmp 와 자기 계정이 있다 ═══ */

const soap = (type) => Object.assign(new Error(`SOAP 500: ${type}`), { fault: type });
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const cell = (x, t) => { const a = x.indexOf(`<${t}`); const b = x.indexOf('>', a) + 1; return a < 0 ? '' : unesc(x.slice(b, x.indexOf(`</${t}>`, b))); };
const vms = new Map(); const at = (g, p) => p.replace(/^\/tmp(?=\/|$)/, () => g.dir);
const srv = http.createServer((q, s) => { const u = new URL(q.url, 'http://x').searchParams; const g = vms.get(u.get('m')); const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => {
  if (q.method === 'PUT') { fs.writeFileSync(at(g, u.get('p')), Buffer.concat(b), { mode: 0o600 }); s.writeHead(200); return s.end(); }
  let t = ''; try { t = fs.readFileSync(at(g, u.get('p')), 'utf8'); } catch { s.writeHead(404); return s.end('no'); } s.writeHead(200); return s.end(t);
}); });
await new Promise((r) => { srv.listen(0, '127.0.0.1', r); }); closing.push(() => { srv.closeAllConnections?.(); srv.close(); }); const base = `http://127.0.0.1:${srv.address().port}`;
/** 게스트가 스크립트를 돈다 — 명령 앞의 줄은 실제 sh 로(`/tmp` 만 그 VM 의 폴더로), 명령은 가짜 서버의 셸로. */
async function run(g, args) {
  const p = at(g, /\bsh (\/tmp\/portal-pwr-[^\s;]+\.sh)/.exec(args)[1]); const text = fs.readFileSync(p, 'utf8'); const inP = at(g, /exec 3< '([^']+)'/.exec(text)[1]); const stdin = fs.readFileSync(inP, 'utf8');
  const [, head, cmd] = /^([\s\S]*?\n)\( ([\s\S]*)\n\) <&3 3<&-\n/.exec(text); g.heads.push(head); fs.writeFileSync(p, head.split('/tmp').join(g.dir));
  const h = spawnSync('sh', [p], { encoding: 'utf8', timeout: 20_000 }); assert.equal(h.stderr, ''); assert.equal(fs.existsSync(inP) || fs.existsSync(p), false, '값 파일과 스크립트는 첫 줄이 지운다');
  const r = await g.box.sh.exec(cmd, 0, { stdin }); const out = at(g, /1>(\S+\/cmd\.out)/.exec(args)[1]); fs.writeFileSync(out, h.stdout + r.stdout); fs.writeFileSync(out.replace(/out$/, 'err'), r.stderr); return r.code;
}
const client = { vc: { host: base }, sc: { guestOperationsManager: 'gom' }, signal: null, holdLogout() {},
  async retrieveObjectProps(type) { return type === 'VirtualMachine' ? [] : [{ props: { processManager: 'pm-1', fileManager: 'fm-1', authManager: 'am-1' } }]; },
  async callRaw(xml) {
    const op = /^<(\w+)/.exec(xml)[1]; const g = vms.get(cell(xml, 'vm')); const user = cell(xml, 'username');
    if (op === 'StartProgramInGuest') { g.starts += 1; if (g.starts === g.cutAt || (g.cutOn && fs.readFileSync(at(g, /\bsh (\/tmp\/[^\s;]+\.sh)/.exec(cell(xml, 'arguments'))[1]), 'utf8').includes(g.cutOn))) g.down = true; }
    if (g.down) throw soap('GuestOperationsUnavailable');
    if (op === 'InitiateFileTransferToGuest') { g.asks += 1; if (g.asks === g.refuseAt) throw soap('InvalidGuestLogin'); }
    if (op === g.refuse || g.box.value(user) !== cell(xml, 'password')) throw soap('InvalidGuestLogin');
    if (op === 'InitiateFileTransferToGuest') return `<returnval>${base}/f?m=${cell(xml, 'vm')}&amp;p=${encodeURIComponent(cell(xml, 'guestFilePath'))}</returnval>`;
    if (op === 'InitiateFileTransferFromGuest') { const p = cell(xml, 'guestFilePath'); return `<returnval><size>${fs.statSync(at(g, p)).size}</size><url>${base}/f?m=${cell(xml, 'vm')}&amp;p=${encodeURIComponent(p)}</url></returnval>`; }
    if (op === 'MakeDirectoryInGuest') fs.mkdirSync(at(g, cell(xml, 'directoryPath')), { recursive: true });
    if (op === 'DeleteFileInGuest') { try { fs.unlinkSync(at(g, cell(xml, 'filePath'))); } catch { throw soap('FileNotFound'); } }
    if (op === 'DeleteDirectoryInGuest') fs.rmSync(at(g, cell(xml, 'directoryPath')), { recursive: true, force: true });   /* 시나리오: 게스트가 출력 폴더를 지운다 */
    if (op === 'StartProgramInGuest' && g.notRun === 'lost') { g.down = true; return '<returnval>101</returnval>'; }
    if (op === 'StartProgramInGuest') { g.code = g.notRun === 'blocked' ? OUT_BLOCKED_EXIT : await run(g, cell(xml, 'arguments')); return '<returnval>101</returnval>'; }
    if (op === 'ListProcessesInGuest' && g.starts === g.cutAfter) g.down = true;
    if (op === 'ListProcessesInGuest') return `<returnval><endTime>x</endTime><exitCode>${g.code}</exitCode></returnval>`;
    return '<ok/>';
  } };
const channel = (make = createGuestChannel) => make({ clientFor: async () => ({ c: client, dlHostsOf: () => [] }), pollMs: 1, runMs: 20_000 });
const use = (make) => X._setChannelsForTest(() => ({ guest: channel(make) }));
/** VM 하나 — 로그인 계정 admin(첫 후보) · root(둘째 후보) · sudo 는 로그인 비밀번호로 열린다. */
const boot = (t, conf = {}) => { const g = { dir: fs.mkdtempSync(path.join(B.tmp, 'vm-')), box: linuxBox({ pw: { admin: C[0], root: C[1] }, ...conf }), starts: 0, cutAt: 0, cutOn: '', down: false, refuse: '', asks: 0, refuseAt: 0, cutAfter: 0, heads: [], notRun: '', code: 0 }; vms.set(t.moref, g); return g; };
/** 게스트에 남은 값 파일 — 그 안에 든 것의 이름(그 서버가 지금 쓰는 값인지 · 바꾸려던 새 값인지). */
const left = (g) => fs.readdirSync(g.dir).filter((f) => f.endsWith('.in')).map((f) => { const v = fs.readFileSync(path.join(g.dir, f), 'utf8'); return [...['admin', 'root'].filter((a) => v.includes(g.box.value(a))).map((a) => `지금 ${a}`), ...(/^root:/m.test(v) ? ['새 root'] : [])].join(' + ') || `?${v.length}`; }).sort();
const memo = (id, t) => row(id, t).detail || '';
const SAYS = /비밀번호를 담은 임시 파일이 이 VM 에 남았을 수 있음\(\/tmp\/portal-pwr-….in — 올린 뒤 끊겨 지우지 못했습니다\. 이 VM 을 다음에 점검하거나 바꿀 때 먼저 지웁니다\)$/;
const ACC = { accounts: { linuxLogin: ['admin'], root: true, loginSelf: false, extra: [] } };
/** 명령 n 번째의 시작에서 끊는다. */
const cut = (g, n) => { g.starts = 0; g.cutAt = n; }; const back = (g) => { g.cutAt = 0; g.cutOn = ''; g.down = false; };
/** 점검을 한 번 통과시키고 명령 수를 센다. */
const ready = async (name, rows, extra = {}) => { const op = await mk(name, rows, { ...ACC, ...extra }); await precheck(op.id); return op; };

/* ═══ 이 노드에서 도는 회차 ═══ */

test('① 끊긴 점검이 남긴 값 파일 — 메모가 말하고, 닿지 않는 동안은 그대로이고, 다음 점검이 지운 뒤 거둔다', async () => {
  await reset(); use(); const t = lin('l1'); const g = boot(t); const op = await ready('left-1', [t]); const n = g.starts;
  assert.ok(n >= 2, `점검의 명령 ${n}번`); assert.deepEqual([row(op.id, t).pre_state, left(g), memo(op.id, t)], ['pending', [], ''], '끊기지 않은 점검은 남기지 않고 말하지도 않는다'); assert.deepEqual(g.heads.map((h) => h.includes('find /tmp/ ')), g.heads.map((_h, i) => i === 0), '치우는 줄은 첫 명령에만 붙는다');
  cut(g, n); await precheck(op.id, { all: true }); assert.deepEqual(left(g), ['지금 admin'], '전제 — sudo 를 여는 값이 올라간 채 끊겼다'); assert.match(memo(op.id, t), SAYS);
  await precheck(op.id, { all: true }); assert.deepEqual([row(op.id, t).pre_state, left(g)], ['unreachable', ['지금 admin']]); assert.match(memo(op.id, t), SAYS, '닿지 못한 점검은 치웠는지 모른다 — 메모를 둔다');
  back(g); await precheck(op.id, { all: true }); assert.deepEqual([row(op.id, t).pre_state, left(g), memo(op.id, t)], ['pending', [], ''], '첫 명령이 지웠다');
});

test('② 점검이 남긴 root 의 지금 값은 변경의 첫 명령도 지운다 · 변경이 남긴 새 값은 메모가 말하고, 검증이 지운 뒤 거둔다', async () => {
  await reset(); use(); const t = lin('l2'); const g = boot(t); const first = await ready('left-2', [t]); await plan(first.id); await wave(first.id); assert.deepEqual([st(first.id, t), left(g)], [['changed', ''], []]); await R.closeOp(first.id);
  // 다음 작전 — 원장이 root 의 지금 값을 안다: 점검의 마지막 명령(해시 대조)에 그 값이 올라간다. 거기서 끊겨도 점검은 통과다
  g.starts = 0; const op = await ready('left-2b', [t]); cut(g, g.starts); await precheck(op.id, { all: true }); back(g);
  assert.deepEqual([row(op.id, t).pre_state, left(g)], ['pending', ['지금 admin + 지금 root']], '전제 — 통과한 점검이 root 의 지금 값을 남겼다'); assert.match(memo(op.id, t), SAYS);
  assert.equal((await plan(op.id)).ok, true); const seen = []; const real = g.box.sh.exec; g.box.sh.exec = (c, ms, o) => { seen.push(left(g)); return real(c, ms, o); };
  g.cutOn = 'chpasswd'; await wave(op.id); assert.deepEqual(seen[0], [], '변경의 첫 명령이 돌 때는 앞서 남은 것이 이미 없다');
  assert.deepEqual([st(op.id, t)[0], left(g)], ['sent', ['지금 admin + 새 root']], '전제 — 새 root 값이 올라간 채 끊겼다'); assert.match(memo(op.id, t), SAYS);
  back(g); await verify(op.id); assert.deepEqual([left(g), SAYS.test(memo(op.id, t))], [[], false], `검증이 지웠다: ${memo(op.id, t)}`);
});

test('③ 올리지 않은 것은 남았다고 하지 않는다 — 올리기를 묻는 호출이 거부됐거나 시작도 하기 전에 끊겼다', async () => {
  await reset(); use(); const [a, b] = [lin('l3a'), lin('l3b')]; const ga = boot(a); const gb = boot(b); const op = await ready('left-3', [a, b]);
  ga.refuse = 'InitiateFileTransferToGuest'; gb.down = true; await precheck(op.id, { all: true });
  assert.deepEqual([left(ga), left(gb)], [[], []]); for (const t of [a, b]) assert.doesNotMatch(memo(op.id, t), /임시 파일/, t.key);
});

test('③ 값 파일을 올린 **뒤에** 거부되면 남았다고 한다(스크립트를 올리는 호출의 거부 — 그 값으로는 지우지도 못한다) · 스크립트가 돌았으면 그 뒤 끊겨도 남지 않았다 · 넣을 값이 없는 명령의 빈 파일은 말하지 않는다', async () => {
  await reset(); use(); const [a, b, c] = ['l3c', 'l3d', 'l3e'].map((id) => lin(id)); const [ga, gb, gc] = [a, b, c].map((x) => boot(x)); const op = await ready('left-3b', [a, b, c]); const n = ga.starts;
  ga.asks = 0; ga.refuseAt = 2 * n; gb.starts = 0; gb.cutAfter = n; cut(gc, 1); await precheck(op.id, { all: true });
  assert.deepEqual([left(ga), left(gb), left(gc)], [['지금 admin'], [], ['?0']], '전제 — 값 파일만 올라갔다 · 돈 스크립트가 지웠다 · 빈 파일이 남았다'); assert.match(memo(op.id, a), SAYS); for (const x of [b, c]) assert.doesNotMatch(memo(op.id, x), /임시 파일/, x.key);
  ga.refuseAt = 0; for (const g of [gb, gc]) { g.cutAfter = 0; back(g); } await precheck(op.id, { all: true }); assert.deepEqual([left(ga), left(gb), memo(op.id, a), memo(op.id, c)], [[], [], '', ''], '다시 닿으면 치운다 — 빈 파일은 나이가 차면 지운다');
});

test('③ 치우는 줄이 돌았는지 모르면 치웠다고 하지 않는다 — 시작만 되고 답을 받지 못했다 · 출력 자리가 막혀 스크립트가 돌지 않았다', async () => {
  for (const how of ['lost', 'blocked']) {
    await reset(); use((o) => createGuestChannel({ ...o, runMs: 60 })); const t = lin(`l3${how}`); const g = boot(t); const op = await ready(`left-3-${how}`, [t]); cut(g, g.starts); await precheck(op.id, { all: true }); back(g); assert.deepEqual(left(g), ['지금 admin'], '전제');
    g.notRun = how; await precheck(op.id, { all: true }); assert.equal(left(g).includes('지금 admin'), true, `전제 — 치우는 줄은 돌지 않았다: ${how}`); assert.match(memo(op.id, t), SAYS, how);
    g.notRun = ''; back(g); await precheck(op.id, { all: true }); assert.deepEqual([row(op.id, t).pre_state, left(g).filter((x) => x !== '?0'), memo(op.id, t)], ['pending', [], ''], how);
  }
});

test('④ 포탈을 다시 켠 뒤(표가 비었다) — 5분보다 오래된 것은 이름으로 찾아 지우고, 새것은 지우지 않고 말한다 · 남이 만든 링크는 세지도 따라가지도 않는다', async () => {
  await reset(); use(); const t = lin('l4'); const g = boot(t); const op = await ready('left-4', [t]); cut(g, g.starts); await precheck(op.id, { all: true }); back(g); assert.deepEqual(left(g), ['지금 admin']);
  const again = (await import('../src/pwrotate/chGuest.js?restart=1')).createGuestChannel; use(again);
  g.down = true; await precheck(op.id, { all: true }); assert.equal(row(op.id, t).pre_state, 'unreachable', '전제'); assert.match(memo(op.id, t), SAYS, '닿지 못했다 — 치웠는지 모르니 앞의 메모를 둔다'); g.down = false;
  await precheck(op.id, { all: true }); assert.deepEqual(left(g), ['지금 admin'], '방금 올린 것일 수 있다 — 지우지 않는다'); assert.match(memo(op.id, t), SAYS);
  const f = path.join(g.dir, fs.readdirSync(g.dir).find((x) => x.endsWith('.in'))); const old = Date.now() / 1000 - (SWEEP_MIN + 2) * 60; fs.utimesSync(f, old, old);
  const mine = path.join(g.dir, 'mine.txt'); fs.writeFileSync(mine, 'x'); fs.utimesSync(mine, old, old); fs.symlinkSync(mine, path.join(g.dir, 'portal-pwr-00000000.in')); fs.writeFileSync(path.join(g.dir, 'other.in'), 'x'); fs.utimesSync(path.join(g.dir, 'other.in'), old, old);
  await precheck(op.id, { all: true }); assert.deepEqual([fs.readdirSync(g.dir).filter((x) => /\.(?:in|txt)$/.test(x)).sort(), memo(op.id, t)], [['mine.txt', 'other.in', 'portal-pwr-00000000.in'], ''], '이름이 맞는 오래된 보통 파일만 지운다');
});

test('④ 다시 켠 뒤 다른 계정이 남긴 파일이 보이면 치웠다고 하지 않는다 — 있던 메모를 두고, 없던 메모는 만들지 않는다(8차 재현)', async (ctx) => {
  await reset(); use(); const t = lin('l4c'); const g = boot(t); const op = await ready('left-4c', [t]); const last = g.starts; cut(g, last); await precheck(op.id, { all: true }); back(g); assert.deepEqual(left(g), ['지금 admin'], '전제'); assert.match(memo(op.id, t), SAYS);
  const again = (await import('../src/pwrotate/chGuest.js?restart=2')).createGuestChannel; use(again);
  // 셸이 한 말을 읽는 쪽 — 우리 것이 아닌 파일이 있다는 줄(PWR other)은 ‘모름’ 이다
  for (const [said, want] of [['', false], ['PWR other\n', undefined], ['PWR left\n', true], ['PWR other\nPWR left\n', true]]) {
    const v = lin('l4s'); const ch = again({ clientFor: async () => ({ c: client, dlHostsOf: () => [] }), _api: { validateGuestCreds: async () => {}, guestManagerRefs: async () => null, startGuestScript: async () => ({ pid: 1, outFile: 'o', errFile: 'e', uploaded: [], outDir: '', made: true }),
      guestProcessState: async () => ({ ended: true, exitCode: 0 }), readGuestText: async (_c, _m, _k, p) => ({ text: p === 'o' ? said : '' }), deleteGuestFiles: async () => {} } });
    const { session } = await ch.open(v, 'admin', 'x', {}); await session.probe(['admin']); assert.equal(ch.fileLeft(v), want, JSON.stringify(said));
  }
  if (process.getuid?.() !== 0) { ctx.diagnostic('파일의 주인을 바꾸려면 root 여야 한다 — 셸 쪽은 root 로 도는 자리에서만 본다'); return; }
  const f = path.join(g.dir, fs.readdirSync(g.dir).find((x) => x.endsWith('.in'))); const old = Date.now() / 1000 - (SWEEP_MIN - 2) * 60; fs.utimesSync(f, old, old); fs.chownSync(f, 1, 1);   // 다른 계정이 방금 남긴 것(그 계정의 것이라 지울 수도 없다)
  await precheck(op.id, { all: true }); assert.deepEqual([row(op.id, t).pre_state, left(g)], ['pending', ['지금 admin']]); assert.match(memo(op.id, t), SAYS, '파일이 그대로인데 메모를 거뒀다');
  db.run('UPDATE op_targets SET detail = NULL WHERE op_id = ? AND key = ?', op.id, t.key); await precheck(op.id, { all: true }); assert.equal(memo(op.id, t), '', '우리가 남긴 것인지 모르는 파일로 새로 말하지는 않는다');
  // 이 프로세스가 아는 우리 파일은 지웠고 남의 파일만 남았다 — 우리 것은 그때 잊는다(잊지 않으면 남의 파일이 있는 동안 ‘남았다’ 고 새로 말한다). 남의 것까지 없어지면 치운 것이다
  cut(g, last); await precheck(op.id, { all: true }); back(g); assert.equal(left(g).length, 2, '전제: 우리 것 하나 + 남의 것 하나'); assert.match(memo(op.id, t), SAYS);
  await precheck(op.id, { all: true }); assert.deepEqual(fs.readdirSync(g.dir).filter((x) => x.endsWith('.in')), [path.basename(f)], '우리 것은 지웠다'); assert.match(memo(op.id, t), SAYS, '남의 파일이 있는 동안은 모른다 — 있던 메모를 둔다');
  db.run('UPDATE op_targets SET detail = NULL WHERE op_id = ? AND key = ?', op.id, t.key); await precheck(op.id, { all: true }); assert.equal(memo(op.id, t), '', '지운 우리 파일을 남았다고 한다');
  cut(g, last); await precheck(op.id, { all: true }); back(g); assert.match(memo(op.id, t), SAYS); fs.unlinkSync(f); await precheck(op.id, { all: true }); assert.deepEqual([left(g), memo(op.id, t)], [[], ''], '둘 다 없어지면 거둔다');
});

test('④ /tmp 가 링크인 VM — 앞서 남은 것을 이름으로 찾아 지운다(8차 재현: 링크 안을 보지 않아 끝없이 남았다)', async () => {
  await reset(); use(); const t = lin('l4d'); const g = boot(t); const real = g.dir; g.dir = `${real}-link`; fs.symlinkSync(real, g.dir);
  const op = await ready('left-4d', [t]); cut(g, g.starts); await precheck(op.id, { all: true }); back(g); assert.deepEqual(left(g), ['지금 admin'], '전제'); use((await import('../src/pwrotate/chGuest.js?restart=3')).createGuestChannel);
  const f = path.join(g.dir, fs.readdirSync(g.dir).find((x) => x.endsWith('.in'))); const old = Date.now() / 1000 - (SWEEP_MIN + 2) * 60; fs.utimesSync(f, old, old);
  await precheck(op.id, { all: true }); assert.deepEqual([row(op.id, t).pre_state, left(g), memo(op.id, t)], ['pending', [], '']);
});

test('④ 같은 꼴 이름이 아무리 많아도 지우는 명령은 묶어서 돈다 — 파일마다 하나씩 띄우던 판은 수만 개에서 명령 시한(45초)을 다 써 그 VM 의 점검 · 변경이 되지 않았다(8차 재현)', async () => {
  await reset(); use(); const t = lin('l4f'); const g = boot(t); await ready('left-4f', [t]); const line = g.heads[0].split('\n').find((x) => x.includes('find /tmp/ ')); assert.match(line, /^PATH="\/usr\/bin:\/bin:\$PATH" find /, '괄호로 시작하는 줄은 명령으로 읽힌다 · 로그인 셸의 PATH 에 find 가 없는 서버');
  const dir = fs.mkdtempSync(path.join(B.tmp, 'many-')); const bin = fs.mkdtempSync(path.join(B.tmp, 'bin-')); fs.writeFileSync(path.join(bin, 'rm'), `#!/bin/sh\necho "$#" >> '${bin}/log'\nPATH=/usr/bin:/bin exec rm "$@"\n`, { mode: 0o755 });
  const old = Date.now() / 1000 - (SWEEP_MIN + 2) * 60; for (let i = 0; i < 300; i += 1) { const f = path.join(dir, `portal-pwr-m${i}.in`); fs.writeFileSync(f, 'x'); fs.utimesSync(f, old, old); } fs.writeFileSync(path.join(dir, 'portal-pwr-new.in'), 'x');
  const r = spawnSync('sh', ['-c', line.split('/tmp').join(dir).replace('PATH="', `PATH="${bin}:`)], { encoding: 'utf8', timeout: 20_000 }); assert.deepEqual([r.stdout, r.stderr, fs.readdirSync(dir), fs.readFileSync(path.join(bin, 'log'), 'utf8')], ['', '', ['portal-pwr-new.in'], '301\n'], '300개를 rm 한 번으로');
});

test('⑤ 지울 수 없는 것은 남았다고 계속 말한다(다른 계정이 남겼거나 지우기가 거부됨)', async () => {
  await reset(); use(); const t = lin('l5'); const g = boot(t); const op = await ready('left-5', [t]); cut(g, g.starts); await precheck(op.id, { all: true }); back(g);
  const f = path.join(g.dir, fs.readdirSync(g.dir).find((x) => x.endsWith('.in'))); fs.unlinkSync(f); fs.mkdirSync(f); fs.writeFileSync(path.join(f, 'x'), 'x'); if (process.getuid?.() === 0) fs.chownSync(f, 1, 1);   // `rm -f` 가 지우지 못하는 것 — 주인까지 다르면 올린 것을 기억하는 줄만 안다
  for (let i = 0; i < 2; i += 1) { await precheck(op.id, { all: true }); assert.equal(row(op.id, t).pre_state, 'pending', '점검의 판정은 그대로다'); assert.match(memo(op.id, t), SAYS); }
  fs.unlinkSync(path.join(f, 'x')); fs.rmdirSync(f); await precheck(op.id, { all: true }); assert.equal(memo(op.id, t), '');
});

test('⑥ 메모는 다른 메모와 함께 선다 — 칸(300자)이 모자라면 앞의 것을 줄이고, 거둘 때는 이것만 거둔다', async () => {
  await reset(); use(); const t = lin('l6'); const g = boot(t); const op = await ready('left-6', [t]); const n = g.starts; const note = `저장 계정 갱신 안 함(${'가'.repeat(270)})`;
  db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', note, op.id, t.key); cut(g, n); await precheck(op.id, { all: true });
  assert.ok(memo(op.id, t).length <= 300, String(memo(op.id, t).length)); assert.match(memo(op.id, t), SAYS); assert.match(memo(op.id, t), /^저장 계정 갱신 안 함\(가+ · 비밀번호를/);
  db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', `저장 계정 갱신 실패 · ${memo(op.id, t).split(' · ').at(-1)}`, op.id, t.key); back(g); await precheck(op.id, { all: true }); assert.equal(memo(op.id, t), '저장 계정 갱신 실패');
});

const LEFT = R.leftMemo('vm-linux'); const setMemo = (id, t, text) => db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', text, id, t.key);
test('⑥ 다음 회차가 그 파일을 치웠으면 같은 서버의 앞 회차 메모에서도 거둔다 — 닫은 회차에는 다시 실행이 없어, 없는 파일이 영영 남았다고 했다(8차 재현) · 치웠는지 모르거나 남아 있으면 그대로다 · 다른 서버와 다른 메모는 건드리지 않는다', async () => {
  await reset(); use(); const [t, u] = [lin('l6a'), lin('l6b')]; const gs = [boot(t), boot(u)]; const [g] = gs; const one = await ready('left-6a', [t, u]); for (const x of gs) cut(x, x.starts); await precheck(one.id, { all: true }); for (const x of gs) back(x);
  for (const x of [t, u]) assert.match(memo(one.id, x), SAYS, '전제'); setMemo(one.id, t, `저장 계정 갱신(bmstor) · ${memo(one.id, t)}`); await R.closeOp(one.id);
  const two = await mk('left-6b', [t], ACC); g.down = true; await precheck(two.id); assert.equal(row(two.id, t).pre_state, 'unreachable', '전제'); assert.match(memo(one.id, t), SAYS, '닿지 못했다 — 모른다'); back(g);
  const f = path.join(g.dir, fs.readdirSync(g.dir).find((x) => x.endsWith('.in'))); fs.unlinkSync(f); fs.mkdirSync(f); fs.writeFileSync(path.join(f, 'x'), 'x'); await precheck(two.id, { all: true }); assert.match(memo(two.id, t), SAYS, '지우지 못했다'); assert.match(memo(one.id, t), SAYS, '남아 있다 — 앞 회차의 말도 맞다');
  fs.unlinkSync(path.join(f, 'x')); fs.rmdirSync(f); await precheck(two.id, { all: true }); assert.deepEqual([memo(two.id, t), memo(one.id, t)], ['', '저장 계정 갱신(bmstor)'], '치웠다 — 이것만 거둔다'); assert.match(memo(one.id, u), SAYS, '다른 서버의 것은 아직이다');
});

test('⑥ 그 VM 에 들어가지 않고 메모를 새로 쓰는 자리도 ‘남음’ 을 지우지 않는다 — 다른 회차가 잡은 서버 · 다시 대기로 돌림 · 다른 통로가 먼저 바꾼 서버(8차 재현)', async () => {
  await reset(); use(); const t = lin('l6c'); boot(t); const mine = await ready('left-6c', [t]); const hold = (v) => db.run('UPDATE op_targets SET state = ? WHERE op_id = ? AND key = ?', v, mine.id, t.key);   // 두 회차가 같은 서버를 잡은 앞 판의 자료
  const LONG = '다'.repeat(60); hold('excluded'); const other = await ready(LONG, [t]); hold('pending'); setMemo(mine.id, t, LEFT); assert.equal((await plan(other.id)).values, 1); assert.equal((await plan(mine.id)).excluded, 1); assert.deepEqual([st(mine.id, t), memo(mine.id, t)], [['excluded', 'in-other-op'], `${B.O.plannedMemo(LONG)} · ${LEFT}`]);
  await R.retryTargets(mine.id, [t.key]).catch(() => {}); let m = memo(mine.id, t); assert.match(m, /^다시 대기로 돌리지 못함/); assert.match(m, SAYS, '이름이 길어 칸이 모자라면 앞의 것을 줄인다'); assert.equal(m.length, 300);
  await R.closeOp(other.id); await R.retryTargets(mine.id, [t.key]); assert.deepEqual([st(mine.id, t), memo(mine.id, t)], [['pending', ''], LEFT], '다른 회차의 사정만 거둔다');
  // 같은 서버의 두 줄 — 등록 줄(SSH)이 먼저 바꾸면 VM 줄에는 들어가지 않는다. 남은 것이 없던 서버에는 만들지 않는다
  await reset(); const boxes = new Map(); const pair = (id) => { const v = lin(id); const bm = { ...v, key: `bm:${id}`, reg: `bm:${id}`, kind: 'bm-linux', channel: 'ssh', port: 22, twin: { key: v.key, name: id, hostName: '' } }; delete bm.moref; v.twin = { key: bm.key, name: id, hostName: '' }; boxes.set(v.ip, boot(v).box.ch); return [bm, v]; };
  const [[bm, v], [bm2, v2]] = [pair('l6e'), pair('l6g')]; X._setChannelsForTest(() => ({ ssh: { ...boxes.get(v.ip), open: (x, ...a) => boxes.get(x.host).open(x, ...a) }, guest: channel() }));
  const both = await ready('left-6e', [bm, v, bm2, v2]); setMemo(both.id, v, LEFT); assert.equal((await plan(both.id)).ok, true); await wave(both.id); assert.deepEqual([bm, v, bm2, v2].map((x) => st(both.id, x)[0]), ['changed', 'skipped', 'changed', 'skipped'], '전제');
  assert.deepEqual([memo(both.id, v), memo(both.id, v2)], [`${R.twinDoneMemo('l6e')} · ${LEFT}`, R.twinDoneMemo('l6g')]); for (const x of [bm, bm2]) assert.doesNotMatch(memo(both.id, x), /임시 파일/);
});

test('⑥ 칸(300자)에서 잘려 머리만 남은 것도 그 메모다 — 알아보지 못하면 치운 뒤에도 찌꺼기로 남는다 · 비슷하게 시작하는 다른 메모는 건드리지 않는다', async () => {
  await reset(); use(); const t = lin('l6f'); const g = boot(t); const op = await ready('left-6f', [t]); const run = () => precheck(op.id, { all: true }); const A = `저장 계정 갱신 안 함(${'가'.repeat(120)})`;
  for (const n of [7, 12, 28, 60]) { setMemo(op.id, t, `${A} · ${LEFT.slice(0, n)}`); await run(); assert.equal(memo(op.id, t), A, `${n}자`); }
  for (const n of [7, 60]) { setMemo(op.id, t, `${A} · ${LEFT.slice(0, n)}`); g.down = true; await run(); back(g); assert.equal(memo(op.id, t), `${A} · ${LEFT}`, `모르면 온전히 다시 적는다(${n}자)`); }
  for (const x of ['비밀번호를 ', '']) { setMemo(op.id, t, `${A} · ${x}`); g.down = true; await run(); back(g); assert.equal(memo(op.id, t), [A, x].filter(Boolean).join(' · '), '이것으로는 남았다고 하지 않는다'); }
});

/* ═══ 법인 엣지 · 정제 · Windows ═══ */

test('⑦ 엣지가 돈 서버도 같다 — 엣지는 참 · 거짓만 알리고 글은 중앙이 만든다', async () => {
  await reset(); use(); const t = lin('l7', { exec: 'edge:e1' }); const g = boot(t);
  const op = await mk('left-7', [t], ACC); const go = async () => { const r = await R.startPrecheck(op.id, { all: true }); const x = await edgeTurn('e1'); await r.done; return x.result.results[0]; };
  await go(); cut(g, g.starts); assert.equal((await go()).fileLeft, true); assert.deepEqual(left(g), ['지금 admin']); assert.match(memo(op.id, t), SAYS);
  back(g); assert.equal((await go()).fileLeft, false); assert.deepEqual([left(g), memo(op.id, t)], [[], '']);
  // 게스트 통로가 아닌 대상에는 적지 않는다 — 엣지가 그렇게 알렸어도(그 통로는 게스트에 파일을 올리지 않는다)
  const s = { ...lin('l7s', { exec: 'edge:e1' }), key: 'bm:l7s', reg: 'bm:l7s', kind: 'bm-linux', channel: 'ssh', port: 22 }; delete s.moref; B.put(s, { acc: { admin: C[0], root: C[1] }, sudo: 'ok', log: [] }); const o2 = await mk('left-7s', [s], ACC); X._setChannelsForTest(() => ({ ssh: B.chan('ssh') }));
  const r2 = await R.startPrecheck(o2.id); await edgeTurn('e1', async (_job, targets) => { const x = await X.runBatch({ mode: 'precheck', targets }, { concurrency: 1 }); return { ok: true, results: x.map((y) => ({ ...y, fileLeft: true })) }; }); await r2.done; assert.deepEqual([row(o2.id, s).pre_state, memo(o2.id, s)], ['pending', '']); use();
  for (const [mode, base2] of [['precheck', { state: 'pending' }], ['change', { state: 'changed' }], ['verify', { state: 'changed' }]]) for (const [v, want] of [[true, true], [false, false], ['true', undefined], [1, undefined], [undefined, undefined]]) {
    assert.equal(sanitizeResults(mode, [{ key: 'k', ...base2, fileLeft: v }], ['k']).get('k').fileLeft, want, `${mode} ${v}`);
  }
});

test('⑧ Windows — 점검 뒤에 지우는 줄이 붙고, 그 줄이 끝까지 돌았을 때만 치웠다고 한다 · 우리가 만든 이름만 넣는다', async () => {
  const P = 'C:\\Windows\\Temp\\portal-pwr-0123456789abcdef.in'; const s = winSweepScript([P, "C:\\Windows\\Temp\\portal-pwr-x'; evil.in", 'C:\\Users\\a.in'], 5);
  assert.equal(s.includes(`Remove-Item -LiteralPath '${P}' -Force; if (Test-Path -LiteralPath '${P}') { "PWR left" }`), true); assert.doesNotMatch(s, /evil|Users/); assert.match(s, /AddMinutes\(-5\)/); assert.equal(s.match(/portal-pwr-\*\.in' \| Where-Object \{ -not \$_\.PSIsContainer \}/g)?.length, 2, '폴더는 지우지도 세지도 않는다 — Remove-Item 이 확인을 물으려다 멈춰, 함께 있던 오래된 값 파일도 남고 그 VM 은 늘 ‘모름’ 이었다');
  for (const [tail, want] of [['PWR swept\r\n', false], ['PWR left\r\nPWR swept\r\n', true], ['PWR left\r\n', true], ['', undefined]]) {
    const up = []; const api = { guestManagerRefs: async () => null, validateGuestCreds: async () => {}, deleteGuestFiles: async () => {}, guestProcessState: async () => ({ ended: true, exitCode: 0 }), readGuestText: async (_c, _m, _k, p) => ({ text: p === 'o' ? `PWR user=admin\r\nPWR session=local\r\nPWR admin=1\r\nPWR end\r\n${tail}` : '', empty: true }),
      startGuestScript: async (_c, _m, _k, _s, o) => { for (const f of o.files) up.push(f.content); return { pid: 1, outFile: 'o', errFile: 'e', uploaded: [], outDir: null, made: false }; } };
    const ch = createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: api, pollMs: 1 }); const t = { key: 'vm:w', family: 'windows', kind: 'vm-windows', moref: `vm-w${tail.length}`, vcenterId: 'vc1' };
    const { session } = await ch.open(t, 'admin', 'x', {}); assert.equal(ch.fileLeft(t), undefined, '아직 아무 명령도 돌지 않았다'); const r = await session.probe(['admin']);
    assert.deepEqual([r.user, r.isAdmin, ch.fileLeft(t)], ['admin', true, want], JSON.stringify(tail)); assert.match(up[0], /"PWR end"\r\ntry \{[\s\S]*Get-ChildItem -Path 'C:\\Windows\\Temp\\portal-pwr-\*\.in'/);
  }
});

test('⑧ Windows 의 변경 — 값 파일은 PowerShell 이 떠야 지워지므로, 명령이 끝난 것이 아니라 우리의 지우기가 답한다(지웠다 · 이미 없었다 → 남지 않음 · 답이 없다 → 남았을 수 있음)', async () => {
  for (const [how, want] of [['ok', false], ['gone', false], ['cut', true]]) {
    const c = { callRaw: async (xml) => { assert.match(xml, /^<DeleteFileInGuest /); if (how === 'gone') throw soap('FileNotFound'); if (how === 'cut') throw new Error('socket hang up'); return '<ok/>'; } };
    const api = { guestManagerRefs: async () => null, validateGuestCreds: async () => {}, guestProcessState: async () => ({ ended: true, exitCode: 0 }), readGuestText: async (_c, _m, _k, p) => ({ text: p === 'o' ? 'PWR change=ok\r\nPWR end\r\n' : '', empty: true }),
      startGuestScript: async (_c, _m, _k, _s, o) => ({ pid: 1, outFile: 'o', errFile: 'e', uploaded: o.files.map((f) => f.path), outDir: null, made: false }), deleteGuestFiles: async (cc, _m, _k, paths) => { for (const p of paths) await cc.callRaw(`<DeleteFileInGuest xmlns="urn:vim25"><filePath>${p}</filePath></DeleteFileInGuest>`).catch(() => {}); } };
    const ch = createGuestChannel({ clientFor: async () => ({ c, dlHostsOf: () => [] }), _api: api, pollMs: 1 }); const t = { key: 'vm:wc', family: 'windows', kind: 'vm-windows', moref: `vm-wc-${how}`, vcenterId: 'vc1' };
    const { session } = await ch.open(t, 'admin', 'x', {}); await session.change({ account: 'svc', newValue: 'New-Value-01!', oldValue: 'Old-Value-01!' }); await session.close(); assert.equal(ch.fileLeft(t) === true, want, how);
  }
});

test('⑨ 이름과 나이로 찾는 것은 어느 대상의 시한보다도 오래된 것뿐이다 — 지금 도는 명령의 값 파일을 지우지 않는다', () => {
  assert.ok(SWEEP_MIN * 60_000 > Math.max(...Object.values(TARGET_MS)), `${SWEEP_MIN}분 · ${JSON.stringify(TARGET_MS)}`);
});
