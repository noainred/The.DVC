// v3.118 2차 점검 수정(그룹 Q — 라우트 · 표시 · 화면 · 데모)의 회귀 시험.
//   Q1(R1) 닫은 뒤 선택이 다른 회차로 넘어가지 않는다 · Q2(R2) 긴 작전 이름은 자르지 않고 400 · Q3(R3) 머리줄의 대상 수 · Q4(R4) 저장처가 있는 종류에서만 다시 판정 ·
//   Q5(R5) 닫힌 회차 상자의 안내 · Q6(R6) 결과 줄의 낱말 · Q7(R7) 감사 상세의 표지가 앞 · Q8(R8) 데모 짝 alias · Q9(R9) 통로 칸 줄바꿈 · Q10 시안 ⑩⑪ 잔여.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwfix118q2-'));
process.env.CONFIG_DIR = tmp;
process.env.AUTH_ENABLED = 'true';
delete process.env.DATA_SOURCE;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const WEB = path.join(HERE, '..', '..', 'web', 'src', 'views', 'tools', 'pwrotate');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const { generateSecret } = await import('../src/auth/totp.js');
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify({ users: [{ username: 'alice', role: 'admin', totpEnabled: true, totpSecret: generateSecret() }] }));

const O = await import('../src/pwrotate/ops.js');
const St = await import('../src/pwrotate/settings.js');
const RT = await import('../src/routes/admin/pwrotate.js');
const DM = await import('../src/mock/demo/pwrotate.js');
const D = await import('../src/pwrotate/db.js');
const TX = await import('../../web/src/views/tools/pwrotate/pwText.js');

const chains = new Map();
{
  const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h);
  RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') });
}
const mkRes = (done) => ({ code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; done?.(); return this; }, send(b) { this.body = b; done?.(); return this; } });
const reqOf = (key, { body = {}, params = {}, query = {}, user = 'alice' } = {}) => { const [m, p] = key.split(' '); return { method: m.toUpperCase(), route: { path: p }, body, params, query, user: { username: user }, ip: '127.0.0.1' }; };
async function call(key, o = {}) { const res = mkRes(); await chains.get(key).at(-1)(reqOf(key, o), res); return res; }
function otpGate(key, o = {}) {
  return new Promise((resolve) => {
    const h = chains.get(key);
    const res = mkRes(() => resolve({ res, next: false }));
    h.at(-2)(reqOf(key, o), res, () => resolve({ res, next: true }));
  });
}
const auditLines = () => { try { return fs.readFileSync(path.join(tmp, 'audit.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const src = (...p) => stripComments(fs.readFileSync(path.join(SRC, ...p), 'utf8'));
const web = (f) => stripComments(fs.readFileSync(path.join(WEB, f), 'utf8'));
const rowsOf = (keys, corp = 'vc1') => keys.map((key, i) => ({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `srv-${i}`, hostName: `srv-${i}`, ip: `10.8.0.${i + 1}`, port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec: 'local', ad: 'unknown', adDc: null, laps: null, source: 'test', account: '' }));
const OP_BODY = { campaign: '시험 작전', kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5 };
const mkOp = (name, rows, extra = {}) => O.createOp({ ...OP_BODY, campaign: name, ...extra }, { by: 'alice', _targets: { rows } });

/* ══ Q1 (R1) — 닫은 뒤 선택이 넘어가지 않는다 ══ */

test('Q1 보일 회차 — 고른(고정된) 회차가 먼저 · 없을 때만 기본 선택(닫히지 않은 첫 회차)', () => {
  const ops = [{ id: 'a', status: 'idle' }, { id: 'b', status: 'idle' }, { id: 'c', status: 'done' }];
  assert.equal(TX.pickOp('', ops), 'a');
  // 기본 선택으로 보던 a 를 닫으면 — 고정이 없을 때 기본 선택은 b 로 넘어간다(이것이 R1 의 원인) · 고정했으면 a 그대로
  const after = [{ id: 'a', status: 'done' }, { id: 'b', status: 'idle' }, { id: 'c', status: 'done' }];
  assert.equal(TX.pickOp('', after), 'b');
  assert.equal(TX.pickOp('a', after), 'a');
  assert.equal(TX.pickOp('a', [{ id: 'a', status: 'cancelled' }, { id: 'b', status: 'paused' }]), 'a');
  assert.equal(TX.pickOp('', [{ id: 'x', status: 'done' }, { id: 'y', status: 'cancelled' }]), 'x', '열린 회차가 없으면 목록의 첫 회차');
  assert.equal(TX.pickOp('', []), ''); assert.equal(TX.pickOp('', null), '');
  // 4차 I1: 목록에 없는 선택은 기본 선택으로 떨어진다(없는 회차를 계속 조회하지 않는다) — 회귀는 pwrotateTwinMemo3118
  assert.equal(TX.pickOp('gone', []), ''); assert.equal(TX.pickOp('gone', after), 'b');
});

test('Q1 화면 배선 — 확인 창을 여는 순간 그 회차를 고정하고, 결과 문구는 부모가 회차 id 별로 갖는다', () => {
  const run = web('PwRun.jsx');
  const parent = run.slice(run.indexOf('export default function PwRun('), run.indexOf('function TargetMemo('));
  const panel = run.slice(run.indexOf('function OpPanel('));
  assert.match(parent, /const cur = pickOp\(sel, ops, fresh \|\| openOp\);/);
  // v3.118 3차 F2: 선택 · 결과 문구의 주인은 도구(PwRotateTool) — 부모가 주지 않을 때만 이 안의 상태(회귀는 pwrotateFix3118s3)
  assert.match(parent, /const \[notes, setNotes\] = setNotesIn \? \[notesIn \|\| \{\}, setNotesIn\] : ownNotes;/);
  assert.match(parent, /const pin = \(id\) => setSel\(id\);/);
  // v3.118 3차 F1: 응답 때는 선택을 바꾸지 않는다(창을 열 때의 고정으로 충분 — 요청 중 다른 회차를 고른 사람을 끌고 가지 않는다)
  assert.match(parent, /const setNote = \(id, note\) => setNotes\(\(p\) => \(\{ \.\.\.p, \[id\]: note \}\)\);/);
  assert.match(parent, /<OpPanel key=\{cur\} id=\{cur\} status=\{status\} closeNote=\{notes\[cur\] \|\| null\} onPin=\{pin\} onNote=\{setNote\} reread=\{reread\} \/>/);   // reread = 동작 뒤 위 목록을 한 번 다시 읽는 길(v3.141 2차 E-21)
  // 상자는 결과 문구를 자기 state 로 갖지 않는다(새로 만들어지면 사라진다) — 부모로 올린다
  assert.equal(/useState\([^)]*\);\s*\/\/[^\n]*closeNote|\[closeNote, setCloseNote\] = useState/.test(run), false);
  assert.match(panel, /const setCloseNote = \(note\) => onNote\?\.\(id, note\);/);
  assert.match(panel, /const openConfirm = \(c\) => \{ act\.setMsg\(null\); onPin\?\.\(id\); setConfirm\(c\); \};/);
  // 닫기 · 취소 · 다시 판정 · 미변경 정리 — 확인 창은 전부 openConfirm 으로만 연다(고정을 건너뛰는 길이 없다)
  assert.equal(/setConfirm\(\{/.test(panel), false);
  assert.ok((panel.match(/openConfirm\(\{ type: '/g) || []).length >= 4);
});

/* ══ Q2 (R2) — 긴 작전 이름 ══ */

test('Q2 다시 판정 — 상한을 넘는 작전 이름은 자르지 않고 400(OTP 를 쓰기 전)', async () => {
  const key = 'post /pwrotate/campaigns/rejudge';
  const ok80 = '가'.repeat(RT.CAMPAIGN_MAX);
  assert.deepEqual(RT.PRE_OTP[key](reqOf(key, { body: { campaign: ok80 } })), { campaign: ok80 });
  const long = `${ok80}나`;
  assert.throws(() => RT.PRE_OTP[key](reqOf(key, { body: { campaign: long } })), (e) => e.status === 400 && /너무 깁니다/.test(e.message) && !e.message.includes('가가'));
  // 게이트(OTP 앞)에서 400 — 핸들러로 넘어가지 않는다
  const g = await otpGate(key, { body: { campaign: long, otp: '000000' } });
  assert.equal(g.next, false); assert.equal(g.res.code, 400);
  // 핸들러를 직접 불러도 같은 답(잘린 이름의 작전을 판정하지 않는다) — 80자 이름의 작전이 있어도
  await mkOp(ok80, rowsOf(['q2:a']));
  const before = auditLines().length;
  const h = await call(key, { body: { campaign: long } });
  assert.equal(h.code, 400);
  assert.equal(auditLines().slice(before).some((l) => /다시 판정/.test(l.action)), false, '판정하지 않았으니 판정 감사도 없다');
  // 상한은 회차를 만들 때의 상한과 같다
  assert.match(src('pwrotate', 'ops.js'), new RegExp(`\\{1,${RT.CAMPAIGN_MAX - 1}\\}\\$/\\.test\\(campaign\\)`));
  assert.equal(/need\(body\(req\)\.campaign, 80/.test(src('routes', 'admin', 'pwrotate.js')), false);
});

/* ══ Q3 (R3) — 확인 창 머리줄 ══ */

test("Q3 닫기 · 취소 확인 창 — '· 대상 N대' 는 수를 읽었을 때만(없으면 단위도 없다)", () => {
  const run = web('PwRun.jsx');
  const fn = run.slice(run.indexOf('function CloseConfirm('), run.indexOf('function ResolveConfirm('));
  assert.match(fn, /const total = pv && n\(pv\.total\) !== '—' \? n\(pv\.total\) : '';/);
  assert.match(fn, /<\/b>\{total \? ` · 대상 \$\{total\}대` : ''\}\{cancel \? ' · 아직 변경을 시작하지 않음' : ''\}<\/div>/);
  assert.equal(/대상 \{n\(/.test(fn), false);
});

/* ══ Q4 (R4) · Q5 (R5) — 다시 판정 단추 · 안내 ══ */

test('Q4 회차 보기 — sharedStore 는 저장처가 있는 종류(os · idrac)에서만 참 · 판정 쪽과 같은 종류', async () => {
  assert.deepEqual([...O.SHARED_STORE_KINDS].sort(), ['idrac', 'os']);
  for (const k of O.SHARED_STORE_KINDS) assert.ok(O.OP_KINDS.includes(k));
  // 판정 쪽(credsync.rejudgeShared)이 보는 종류와 같다 — 소스 대조(그 파일은 이 그룹이 고치지 않는다)
  const cs = src('pwrotate', 'credsync.js');
  const fn = cs.slice(cs.indexOf('export async function rejudgeShared('));
  for (const k of O.OP_KINDS) assert.equal(new RegExp(`kind (!==|===) '${k}'`).test(fn) || new RegExp(`byKind\\.(has|get)\\('${k}'\\)`).test(fn), O.SHARED_STORE_KINDS.includes(k), k);
  const os1 = await mkOp('q4-os', rowsOf(['q4:a']));
  assert.equal((await O.opView(os1.id)).sharedStore, true);
  const s = src('pwrotate', 'ops.js');
  assert.match(s, /kind: op\.kind, sharedStore: SHARED_STORE_KINDS\.includes\(op\.kind\),/);
});

test('Q4 · Q5 화면 — 다시 판정 단추는 sharedStore 일 때만 · 안내는 실제 조건(작전 단위 · 닫는 회차가 직접 검증)', () => {
  const run = web('PwRun.jsx');
  const at = run.indexOf('<div data-pw-closed=""');
  const box = run.slice(at, run.indexOf('{op.corps.length > 1 ?', at));
  // v3.118 3차 F5: 단추는 저장처가 있고(sharedStore) 다시 판정으로 실제 갱신될 수 있는 종류(sharedRejudge)일 때만 — 그 밖은 사실대로 한 줄
  const yes = box.slice(box.indexOf('{op.sharedStore && op.sharedRejudge ? ('), box.indexOf(') : op.sharedStore ? <Note>'));
  const no = box.slice(box.indexOf(') : op.sharedStore ? <Note>'));
  assert.ok(yes.length > 100);
  assert.match(yes, /공통 계정 다시 판정…/);
  assert.equal(/다시 판정…|openConfirm/.test(no), false, '저장처가 없는 종류에는 단추가 없다');
  assert.match(no, /포탈에 저장된 공통 계정이 없어 다시 판정할 것이 없습니다/);
  assert.equal((run.match(/type: 'rejudge' \}\)/g) || []).length, 1);
  // R5: '그 회차만 보고 판정' 은 사실이 아니다(닫을 때도 작전 단위로 센다)
  assert.equal(/그 회차만 보고/.test(run), false);
  assert.match(yes, /같은 작전의 회차 전체<\/b>를 놓고 판정합니다/);
  assert.match(yes, /닫는 회차가 직접 검증한 서버가 하나는 있는 계정만 봅니다/);
  assert.match(yes, /다시 판정은 ‘닫는 회차가 직접 검증’ 조건 없이 작전 전체를 봅니다/);
  // 화면은 종류 이름을 박지 않는다(서버가 준 칸만)
  assert.equal(/op\.kind === '(esxi|idrac|os)'/.test(box), false);
});

/* ══ Q6 (R6) — 결과 줄의 낱말 ══ */

test("Q6 다시 판정 결과 — 화면 · 감사의 합계 낱말은 '갱신 · 건너뜀 · 실패' 하나(다른 이름으로 같은 수를 또 세지 않는다)", () => {
  const run = web('PwRun.jsx');
  const doIt = run.slice(run.indexOf('const doRejudge = async'), run.indexOf('const doResolve = async'));
  assert.match(doIt, /갱신 \$\{count\(x\.updated\)\} · 건너뜀 \$\{count\(x\.skipped\)\} · 실패 \$\{count\(x\.failed\)\}/);
  assert.equal(/낡음/.test(run), false, "화면이 직접 쓰는 글에 '낡음' 없음(같은 수의 다른 이름 — 원장의 표지는 화면 낱말 '재검증 거부')");
  assert.match(src('routes', 'admin', 'pwrotate.js'), /`갱신 \$\{r\.updated\} · 건너뜀 \$\{r\.skipped\} · 실패 \$\{r\.failed\}/);
});

/* ══ Q7 (R7) — 감사 상세의 표지가 앞 ══ */

test('Q7 감사 상세 — 단독 소유자 표지가 앞(300자 절단에 표지가 남는다 · 3차 F6: 약화 사유는 바뀐 칸 목록 뒤의 남는 자리)', () => {
  const a = St.normalizeSettings({});
  const b = St.normalizeSettings({ ...a, batchSize: a.batchSize - 1, concurrency: a.concurrency === 4 ? 3 : 4, revert: !a.revert, credSync: !a.credSync, twoPerson: !a.twoPerson, tryWindowMin: a.tryWindowMin + 5, perAccountTries: a.perAccountTries === 1 ? 2 : 1 });
  const head = '2인 승인 켬→끔 · 시도 상한 계정 2/서버 5 · 단계 1/10/50/100';
  // 약화 사유가 여럿이면 표지가 길다 — 예전 순서(칸 목록 · 표지)는 표지의 끝(사유)이 300자 밖으로 밀렸다
  const codes = ['two-person-off', 'tries-up', 'window-moved', 'revert-off'];
  const mark = ` · 단독 소유자 — 승인 없이 적용(${codes.map((c) => St.WEAKEN_TEXT[c]).join(' · ')})`;
  const d = RT.settingsAuditDetail(head, St.changedKeysText, a, b, mark);
  const cut = d.slice(0, 300);   // audit() 가 자르는 길이
  assert.ok(cut.startsWith(`${head} · 단독 소유자 — 승인 없이 적용(`));
  assert.ok(cut.includes(mark), '표지 전체가 300자 안');
  assert.ok(cut.indexOf('바뀐 칸') > cut.indexOf(mark), '바뀐 칸은 표지 뒤');
  assert.ok(d.length <= 300, String(d.length));
  // 앞 줄 + 표지가 300자에 가까울 때(칸 목록이 들어갈 자리가 모자람) — 잘리는 것은 맨 뒤의 칸 목록이지 표지가 아니다(예전 순서는 표지의 끝이 잘렸다)
  const tight = ` · 단독 소유자 — 승인 없이 적용(${'가'.repeat(290 - head.length - 22)})`;
  assert.equal(head.length + tight.length, 290);
  assert.ok(RT.settingsAuditDetail(head, St.changedKeysText, a, b, tight).slice(0, 300).includes(tight), '표지 전체가 남는다');
  // 표지가 아주 길어도 표지의 머리(단독 소유자)는 맨 앞 줄 바로 뒤에 남는다
  const huge = ` · 단독 소유자 — 승인 없이 적용(${Object.values(St.WEAKEN_TEXT).join(' · ')})`;
  const d2 = RT.settingsAuditDetail(head, St.changedKeysText, a, b, huge).slice(0, 300);
  assert.ok(d2.startsWith(`${head} · 단독 소유자 — 승인 없이 적용(`));
  // 표지가 없으면 예전처럼 앞 줄 · 바뀐 칸
  assert.ok(RT.settingsAuditDetail(head, St.changedKeysText, a, b).startsWith(`${head} · 바뀐 칸 `));
  // 승인 요청 · 승인 감사도 같은 함수(약화 사유는 따로 넘긴다 — 3차 F6)
  const r = src('routes', 'admin', 'pwrotate.js');
  assert.match(r, /settingsAuditDetail\('아무것도 적용하지 않음', S\.changedKeysText, before, r\.pending\.settings, joined, r\.pending\.weak\.map/);   // joined = 앞 요청과 합친 칸 이름(v3.141 YE-4 · 없으면 빈 글자)
  assert.match(r, /settingsAuditDetail\(`요청 \$\{String\(r\.requestedBy\)\.slice\(0, 64\)\}[^)]*`, S\.changedKeysText, before, r\.settings, '', r\.weak\.map/);
  assert.equal(/S\.changedKeysText\(/.test(r), false, '라우트가 칸 목록을 직접 이어 붙이지 않는다');
});

test('Q7 핸들러 — 단독 소유자의 약화 저장 감사: 표지가 바뀐 칸보다 앞에 온다', async () => {
  const cur = St.loadSettings();
  const res = await call('put /pwrotate/settings', { body: { settings: { twoPerson: !cur.twoPerson ? cur.twoPerson : false, revert: false, perAccountTries: cur.perAccountTries + 1, batchSize: cur.batchSize - 1 } } });   // 묶음 크기 기본값은 상한(10)이다 — 범위 밖 값은 400(v3.141)
  assert.equal(res.code, 200); assert.equal(res.body.applied, true); assert.equal(res.body.soleOwner, true);
  const line = auditLines().at(-1);
  assert.match(line.action, /단독 소유자/);
  const i = line.detail.indexOf('단독 소유자 — 승인 없이 적용'); const j = line.detail.indexOf('바뀐 칸');
  assert.ok(i > 0 && j > i, line.detail);
  assert.ok(line.detail.length <= 300);
});

/* ══ Q8 (R8) — 데모 짝 alias ══ */

test('Q8 데모 — 대상 목록을 읽기 전에도(재시작 직후) 짝 대상은 그 VM 과 같은 서버로 군다', async () => {
  const vm = (i, o = {}) => ({ id: `vc1:vm-${i}`, vcenterId: 'vc1', name: `web-${i}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux 9 (64-bit)', ipAddress: `10.9.0.${i}`, ...o });
  const vms = []; for (let i = 1; i < 60; i++) vms.push(vm(i));
  const exec = new Map([['vc1', { where: 'local' }]]);
  // 어느 VM 이 짝인지 먼저 알아 둔 뒤, '재시작' 처럼 메모리를 비운다
  const x = DM.demoTwinExtras(vms, exec)[0];
  assert.ok(x);
  const vmT = { key: `vm:${vms.find((v) => v.ipAddress === x.host).id}`, family: 'linux' };
  const twinT = { key: `x:${x.id}`, family: 'linux' };
  DM._resetDemoPwRotateForTest();
  let loads = 0;
  DM._setDemoTargetsLoaderForTest(async (kind) => { loads += 1; assert.equal(kind, 'os'); await new Promise((r) => setImmediate(r)); DM.demoTwinExtras(vms, exec); });   // 실제 읽기처럼 한 박자 뒤에 끝난다
  try {
    const ch = DM.createDemoChannels();
    // VM 통로로 root 값을 바꾼다
    const a = await ch.guest.open(vmT, 'root', 'Old#Pass1');
    assert.equal(a.login, 'ok');
    assert.deepEqual(await a.session.change({ account: 'root', newValue: 'New#Value9' }), { ok: true });
    assert.equal(loads, 0, '짝 key 가 아니면 대상 목록을 읽지 않는다');
    // 대상 탭을 연 적이 없어도, 등록 서버 통로의 검증(validate)이 같은 서버의 값을 본다(alias 가 없으면 'unknown' 이었다)
    assert.equal(await ch.ssh.validate(twinT, 'root', 'New#Value9'), 'ok');
    assert.equal(await ch.ssh.validate(twinT, 'root', 'Old#Pass1'), 'reject');
    assert.equal(loads, 1, 'alias 가 생긴 뒤에는 다시 읽지 않는다');
    // 다시 '재시작' — 이번에는 접속(open)이 먼저, 그것도 둘이 겹쳐서: 옛 값은 거부 · 새 값은 통과 · 읽기는 한 번
    DM._resetDemoPwRotateForTest();
    const a2 = await ch.guest.open(vmT, 'root', 'Old#Pass1');
    await a2.session.change({ account: 'root', newValue: 'New#Value9' });
    const [b, c] = await Promise.all([ch.ssh.open(twinT, 'root', 'Old#Pass1'), ch.ssh.open(twinT, 'root', 'New#Value9')]);
    assert.equal(b.login, 'reject'); assert.equal(c.login, 'ok');
    assert.equal(loads, 2, '겹친 접속은 한 번의 읽기를 함께 기다린다');
    // 대상 목록을 읽지 못하면 던지지 않고 예전처럼(key 마다 따로) 군다
    DM._resetDemoPwRotateForTest();
    DM._setDemoTargetsLoaderForTest(async () => { throw new Error('목록 없음'); });
    const d = await ch.ssh.open(twinT, 'root', 'x');
    assert.ok(['ok', 'reject', 'unreachable'].includes(d.login));
  } finally { DM._setDemoTargetsLoaderForTest(null); DM._resetDemoPwRotateForTest(); }
  // 이 파일은 대상 모듈을 읽지 않는다(정적 · 동적 둘 다 0 — 읽으면 targets ↔ 이 파일 순환: arch2579). 읽는 함수는 exec.js 가 mock 일 때 넘겨 준다
  const m = fs.readFileSync(path.join(SRC, 'mock', 'demo', 'pwrotate.js'), 'utf8');
  assert.equal(/^import [^\n]*pwrotate\/targets\.js/m.test(m), false);
  assert.equal(/pwrotate\/targets\.js/.test(stripComments(m)), false);
  assert.match(stripComments(fs.readFileSync(path.join(SRC, 'pwrotate', 'exec.js'), 'utf8')), /createDemoChannels\(\{ loadTargets: async \(kind\) => \(await import\('\.\/targets\.js'\)\)\.loadTargets\(kind\) \}\)/);
});

/* ══ Q9 (R9) · Q10 — 화면 소스 ══ */

test("Q9 대상 탭 — '통로' 칸의 긴 글은 줄을 바꾼다(다음 칸으로 넘치지 않는다)", () => {
  const t = web('PwTargets.jsx');
  assert.match(t, /<td data-pw-channel="" style=\{\{ minWidth: 160, maxWidth: 190, whiteSpace: 'normal', overflowWrap: 'anywhere' \}\}>\{r\.channel === 'none'/);
});

test('Q10 시안 ⑩ — 법인별 시간대 아래 안내는 테두리 상자', () => {
  const s = web('PwSettings.jsx');
  assert.match(s, /<NoteBox>추가 · 수정 · 삭제는 아래 ‘설정 저장’ 을 눌러야 적용됩니다\. 서버가 모르는 시간대 이름이면 저장을 거절하고, 이 확인은 OTP 를 쓰기 전에 합니다\.<\/NoteBox>/);
  assert.equal(/<Note>추가 · 수정 · 삭제는/.test(s), false);
  // 상자 색은 시안의 `.n`(배경 --bg-soft = #111726 · 글 #aab8cf)
  const c = web('pwCommon.jsx');
  const nb = c.slice(c.indexOf('export function NoteBox('), c.indexOf('const KV_TONE'));
  assert.match(nb, /background: 'var\(--bg-soft\)'/); assert.match(nb, /: '#aab8cf'/);
  assert.match(fs.readFileSync(path.join(WEB, '..', '..', '..', 'styles.css'), 'utf8'), /--bg-soft: #111726;/);
});

test("Q10 시안 ⑪ — 미변경 정리 창: '체크하기 전에는…' 은 단추 줄 아래 · 체크 상자는 어두운 주황 상자", () => {
  const run = web('PwRun.jsx');
  const fn = run.slice(run.indexOf('function ResolveConfirm('), run.indexOf('function RejudgeConfirm('));
  assert.match(fn, /<ConfirmModal title="미변경으로 정리 — 확인"[^>]*below="체크하기 전에는 실행 버튼이 열리지 않습니다\."/);
  assert.equal((fn.match(/체크하기 전에는/g) || []).length, 1, '본문(단추 줄 위)에는 두지 않는다');
  assert.match(fn, /<label data-pw-resolve-check="" style=\{\{[^}]*border: '1px solid #78350f', background: '#2a1e08'/);
  assert.match(fn, /<span style=\{\{ color: '#fde68a'[^}]*\}\}><b>서버에서 직접 확인했습니다<\/b><br \/>예전 비밀번호로 로그인되는 것을 봤습니다\.<\/span>/);
  assert.match(fn, /ready=\{checked\}/);
  assert.match(fn, /<div data-pw-resolve="" style=\{\{[^}]*background: 'var\(--bg-soft\)'/, '서버 상자 배경도 시안(#111726)');
  // 공용 확인 창: below 는 단추 줄(돌아가기 · 실행) **뒤**에 그린다
  const c = web('pwCommon.jsx');
  const m = c.slice(c.indexOf('export function ConfirmModal('), c.indexOf('export const TWIN_HELP'));
  assert.ok(m.indexOf('{below ?') > m.indexOf('{confirmLabel}</button>'), '단추 줄 아래');
  assert.match(m, /\{below \? <div className="muted" data-pw-confirm-below=""[^>]*textAlign: 'right'/);
});

test('Q 화면 금지 — 백틱 문구 · 별표 강조 · uppercase · 날 select/table · 직접 fetch · window.confirm · setInterval 없음(이 그룹이 고친 파일)', () => {
  for (const f of ['PwRun.jsx', 'PwSettings.jsx', 'PwTargets.jsx', 'pwCommon.jsx']) {
    const s = web(f);
    assert.equal(/<select|<table|window\.confirm|\bfetch\(|setInterval\(|textTransform: 'uppercase'|role === 'admin'/.test(s), false, f);
    for (const m of s.matchAll(/>([^<>{}]*)</g)) assert.equal(/`|\*\*/.test(m[1]), false, `${f}: ${m[1].slice(0, 40)}`);
  }
});

/* ══ 그룹 P 뒤의 배선 — 데모 확인 수단 · 낡음 표지 · 닫을 때 남는 낡음 수 · 다시 판정 문구 ══ */

test('배선 4 다시 판정 — 거절 · 건너뜀 사유는 서버 문구 그대로(웹에 코드별 문구를 두 벌로 두지 않는다) · 안내는 사실대로', async () => {
  const CS = await import('../src/pwrotate/credsync.js');
  for (const code of ['no-store', 'running', 'op-open', 'busy', 'disabled']) assert.ok(typeof CS.REJUDGE_CODES[code] === 'string' && CS.REJUDGE_CODES[code].length > 5, code);
  // 라우트: 거절이면 판정 쪽의 고정 문구(note)가 reason 으로 — 화면의 useAct 가 그 reason 을 그대로 보인다
  const r = src('routes', 'admin', 'pwrotate.js');
  assert.match(r, /\{ \.\.\.r, reason: r\.note \|\|/);
  const v = RT.rejudgeView({ ok: false, code: 'no-store', note: CS.REJUDGE_CODES['no-store'] });
  assert.equal(v.code, 'no-store'); assert.equal(v.note, CS.REJUDGE_CODES['no-store']);
  const ok = RT.rejudgeView({ ok: true, updated: 0, skipped: 2, failed: 0, reasons: { 'unchecked-store': 2 }, note: '가 나' });
  assert.deepEqual(ok.reasons, { 'unchecked-store': 2 });
  // 화면에는 그 코드 · 문구가 없다(서버가 준 note / reason 만 쓴다)
  for (const f of ['PwRun.jsx', 'pwText.js', 'pwCommon.jsx']) { const s = web(f); for (const code of ['no-store', 'unchecked-store', 'op-open']) assert.equal(s.includes(code), false, `${f}: ${code}`); for (const text of Object.values(CS.REJUDGE_CODES)) assert.equal(s.includes(text), false, f); }
  const runJsx = web('PwRun.jsx');
  assert.match(runJsx, /\$\{x\.note \? `\. \$\{x\.note\}` : ` — 갱신 [^`]+`\}`;\s*const r = await act\.run\('rejudge'/);   // 문장이 저장처마다의 수를 말하면 합계를 또 적지 않는다(v3.141 H-1)
  assert.match(runJsx, /setCloseNote\(\{ ok: !\(Number\(r\.failed\) > 0 \|\| r\.reasons\?\.\['registry-unreadable'\] > 0\), text: text\(r\) \}\)/);   // 못 읽어 확인하지 못했으면 초록이 아니다
  assert.match(web('pwCommon.jsx'), /setMsg\(\{ ok: false, text: r\.reason \|\| '처리하지 못했습니다' \}\)/);
  // 닫힌 회차 상자 · 확인 창의 안내: 다시 판정이 갱신하는 것은 로그인 확인이 되는 저장 계정(OS 공통 계정)뿐
  assert.equal((runJsx.match(/다시 판정은 로그인 확인이 되는 저장 계정\(OS 공통 계정\)만 갱신합니다/g) || []).length, 2);
});
