// v3.118 3차 점검 수정(그룹 S — 라우트 · 화면)의 회귀 시험.
//   F1 응답이 선택을 되돌리지 않는다 · F2 선택 · 결과 문구의 주인은 도구(탭을 다녀와도 남는다) · F3 닫힌 회차의 재검증 단추 · F5 다시 판정 단추는 실제 갱신될 수 있는 종류에만 ·
//   F6 감사 상세 — 바뀐 칸 목록에 자리를 먼저 · D1 '지금 값과 같아 거절' 표 · 요약 줄(시안 ⑫) · D2 OTP 칸 최소 폭.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwfix118s3-'));
process.env.CONFIG_DIR = tmp;
process.env.AUTH_ENABLED = 'true';
delete process.env.DATA_SOURCE;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const WEBTOOLS = path.join(HERE, '..', '..', 'web', 'src', 'views', 'tools');
const DESIGN = path.join(HERE, '..', '..', 'docs', 'design', 'admin-password-rotation', 'Twin.dc.html');
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const O = await import('../src/pwrotate/ops.js');
const St = await import('../src/pwrotate/settings.js');
const P = await import('../src/pwrotate/policy.js');
const RT = await import('../src/routes/admin/pwrotate.js');
const D = await import('../src/pwrotate/db.js');
const TX = await import('../../web/src/views/tools/pwrotate/pwText.js');

const src = (...p) => stripComments(fs.readFileSync(path.join(SRC, ...p), 'utf8'));
const web = (...p) => stripComments(fs.readFileSync(path.join(WEBTOOLS, ...p), 'utf8'));
const rowsOf = (keys, corp = 'vc1') => keys.map((key, i) => ({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `srv-${i}`, hostName: `srv-${i}`, ip: `10.8.3.${i + 1}`, port: 22, corp, corpName: corp, vcenterId: corp, datacenterId: '', exec: 'local', ad: 'unknown', adDc: null, laps: null, source: 'test' }));
const OP_BODY = { campaign: '시험 작전', kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts: { linuxLogin: ['root'] }, pilotCount: 5 };
const mkOp = (name, rows, extra = {}) => O.createOp({ ...OP_BODY, campaign: name, ...extra }, { by: 'alice', _targets: { rows } });

/* ══ F1 · F2 — 선택 · 결과 문구 ══ */

test('F1 응답이 왔을 때 선택을 바꾸지 않는다 — 결과 문구만 회차 id 별로 적는다(고정은 확인 창을 열 때 한 번)', () => {
  const run = web('pwrotate', 'PwRun.jsx');
  const parent = run.slice(run.indexOf('export default function PwRun('), run.indexOf('function TargetMemo('));
  const setNote = parent.slice(parent.indexOf('const setNote ='), parent.indexOf('\n', parent.indexOf('const setNote =')));
  assert.ok(setNote.length > 20);
  assert.equal(/setSel\(/.test(setNote), false, '응답 처리(setNote)가 선택을 건드리지 않는다');
  assert.match(setNote, /setNotes\(\(p\) => \(\{ \.\.\.p, \[id\]: note \}\)\)/);
  assert.match(parent, /const pin = \(id\) => setSel\(id\);/);
  // 응답 뒤에 부르는 것은 setCloseNote(→ onNote)뿐 — 응답 처리에서 onPin 을 다시 부르지 않는다
  const panel = run.slice(run.indexOf('function OpPanel('));
  assert.equal((panel.match(/onPin\?\.\(/g) || []).length, 1, 'onPin 은 확인 창을 여는 곳 하나');
  assert.match(panel, /const openConfirm = \(c\) => \{ act\.setMsg\(null\); onPin\?\.\(id\); setConfirm\(c\); \};/);
});

test('F2 고른 회차 · 결과 문구의 주인은 도구(PwRotateTool) — 탭을 바꿔도 남고, 새 회차를 만든 뒤 여는 길(openOp)은 그대로', () => {
  const tool = web('PwRotateTool.jsx');
  // v3.141 F-29: 처음 값은 주소에 실린 회차(`#/tools/pwrotate/run/<id>`) — 새로고침해도 보던 회차가 남는다. 동작은 web/…/pwRunText.test.js 가 실제로 돌려 본다
  assert.match(tool, /const \[runSel, setRunSel\] = useState\(\(\) => hashOp\(window\.location\.hash\)\);/);
  assert.match(tool, /const \[runNotes, setRunNotes\] = useState\(\{\}\);/);
  // 훅은 조기 return 위(탭과 무관하게 살아 있는 자리)
  assert.ok(tool.indexOf('const [runSel, setRunSel]') < tool.indexOf('if (loading && !status)'));
  assert.match(tool, /<PwRun \{\.\.\.common\} openOp=\{openOp\} onOpened=\{\(\) => setOpenOp\(''\)\} sel=\{runSel\} setSel=\{setRunSel\} notes=\{runNotes\} setNotes=\{setRunNotes\} \/>/);
  // v3.141: 만든 직후의 결과 한 줄(note)도 여기서 받아 그 회차 상자 위에 남기고, 응답이 늦게 와 이미 다른 탭이면 화면을 바꾸지 않는다(F-2 와 같은 부류)
  assert.match(tool, /onCreated=\{onCreated\}/);
  const made = tool.slice(tool.indexOf('const onCreated = (id, note) => {'), tool.indexOf('const common ='));
  //   2차 E-6: '이미 다른 탭' 만이 아니라 '누른 그 폼이 아님'(다른 폼을 새로 열었다)이면 바꾸지 않는다 — 폼 번호를 견준 뒤에만 범위를 거두고 그 회차를 연다
  assert.match(made, /if \(form\.current\.no !== mine\) \{[\s\S]*?\n {6}return;\n {4}\}\s*setPreset\(null\); setOpenOp\(id\); go\('run'\);/);
  assert.equal((made.match(/go\('run'\)/g) || []).length, 1, '회차를 여는 길은 폼을 견준 뒤의 하나뿐');
  const run = web('pwrotate', 'PwRun.jsx');
  const parent = run.slice(run.indexOf('export default function PwRun('), run.indexOf('function TargetMemo('));
  assert.match(parent, /const \[sel, setSel\] = setSelIn \? \[selIn \|\| '', setSelIn\] : own;/);
  assert.match(parent, /const \[notes, setNotes\] = setNotesIn \? \[notesIn \|\| \{\}, setNotesIn\] : ownNotes;/);
  assert.match(parent, /useEffect\(\(\) => \{ if \(openOp\) \{ setFresh\(openOp\); setSel\(openOp\); onOpened\?\.\(\); \} \}, \[openOp\]\);/);
  // 진행 탭이 선택 · 문구를 자기 state 하나로만 갖던 꼴로 돌아가지 않는다
  assert.equal(/const \[sel, setSel\] = useState\(/.test(parent), false);
  assert.equal(/const \[notes, setNotes\] = useState\(/.test(parent), false);
});

/* ══ F3 — 닫힌 회차의 재검증 ══ */

test('F3 닫힌 회차 상자에 재검증 단추 — 열린 회차의 단추와 같은 것(한 벌) · 같은 요청 · OTP 칸 · 취소한 회차에는 없다', () => {
  const run = web('pwrotate', 'PwRun.jsx');
  // 단추는 한 번만 정의한다(문구 · 요청이 두 벌로 갈리지 않는다)
  assert.equal((run.match(/>변경된 서버 재검증</g) || []).length, 1);
  // v3.141 F-18: 잠그는 까닭은 lock 하나가 정한다(도는 중 · 재검증이 볼 서버 0대 · OTP 6자리 전 — 까닭은 title)
  assert.match(run, /const reverifyBtn = <button type="button" className="btn" data-pw-reverify="" \{\.\.\.lock\(runLock, !recheckLeft\(op\) && '[^']+'\)\} onClick=\{\(\) => post\('verify', 'verify', \{ re: true \},/);
  assert.equal((run.match(/\{reverifyBtn\}/g) || []).length, 2, '열린 회차의 ⑥ 상자 + 닫힌 회차 상자');
  const at = run.indexOf('<div data-pw-closed=""');
  const box = run.slice(at, run.indexOf('{op.corps.length > 1 ?', at));
  const re = box.slice(box.indexOf("{op.status === 'done' ? ("), box.indexOf('{op.sharedStore && op.sharedRejudge ? ('));
  assert.match(re, /\{reverifyBtn\}/);
  assert.match(re, /<OtpField value=\{otp\} onChange=\{setOtp\} authEnabled=\{status\.authEnabled\}/, '본인 OTP 칸(열린 회차와 같은 컴포넌트)');
  assert.match(re, /\{stopBtn\}/, '닫힌 회차의 재검증도 멈출 수 있다');
  assert.match(re, /<ActMsg msg=\{act\.msg\} \/>/);
  // 닫기 · 다시 판정의 결과는 고정 문구(closeNote)로만 — 동작 문구를 비워 닫힌 상자에 같은 글이 두 번 보이지 않게
  assert.equal((run.match(/setConfirm\(null\); act\.setMsg\(null\); \}/g) || []).length, 2);
  // post() 는 본문에 OTP 를 싣는다(같은 규칙)
  assert.match(run, /const body = \(extra = \{\}\) => \(\{ otp, \.\.\.extra \}\);/);
});

test('F3 서버 — 재검증 라우트는 본인 OTP 이고, 러너는 닫힌 회차의 재검증을 받는다(닫힌 상태는 그대로 둔다)', () => {
  const r = src('routes', 'admin', 'pwrotate.js');
  assert.match(r, /adminRouter\.post\('\/pwrotate\/ops\/:id\/verify', \.\.\.gateOtp,/);
  const runner = src('pwrotate', 'runner.js');
  const sv = runner.slice(runner.indexOf('async function startVerifyInner('), runner.indexOf('export const retryTargets = '));
  assert.ok(sv.length > 200);
  assert.equal(/ensureIdle\(/.test(sv), false, '닫힌 회차를 거절하는 ensureIdle 을 쓰지 않는다');
  assert.match(sv, /const closed = op\.status === 'done' \|\| op\.status === 'cancelled';/);
  assert.match(sv, /startTx\(db, \(\) => \{ if \(!closed\) setOpSync\(db, op\.id, \{ status: 'running' \}\);/);   // v3.141: 시작 상태와 담당 맞추기를 한 트랜잭션으로
  // 4차 L2: 닫힌 회차의 상태는 **쓰지 않는다**(예전에는 대기/멈춤으로 썼다가 되돌렸다) — background 가 closed 표지를 받아 회차 행을 건드리지 않는다
  assert.equal(/if \(closed\) await setOp\(/.test(sv), false);
  assert.match(sv, /\{ status: op\.status, note: op\.note \|\| '', closed \}\);/);
  //   v3.141: 끝을 쓰는 곳은 하나다(`endState` → `writeEnd`) — 닫힌 회차의 끝은 빈 값이고, 상태 쓰기는 상태가 있을 때만 · 닫히지 않은 회차에만 간다
  const end = runner.slice(runner.indexOf('function endState('), runner.indexOf('async function ensureIdle('));
  assert.match(end, /if \(prev\?\.closed\) return \{\};/);
  assert.match(runner, /if \(end\.status\) db\.run\("UPDATE ops SET status = \?, note = \?, updated_at = \? WHERE id = \? AND status NOT IN \('done','cancelled'\)"/);
});

/* ══ F5 — 다시 판정 단추 ══ */

test('F5 다시 판정으로 실제 갱신될 수 있는 종류 — credsync 의 판정과 대조(로그인 확인 없이 쓰는 저장처는 다시 판정이 전부 건너뛴다)', () => {
  const cs = src('pwrotate', 'credsync.js');
  assert.match(cs, /const blindOk = !!ownOp;/, '다시 판정(닫는 회차 없음)은 blindOk 가 거짓');
  const osAt = cs.indexOf("if (op.kind === 'os') {");
  const idAt = cs.indexOf("} else if (op.kind === 'idrac') {");
  assert.ok(osAt > 0 && idAt > osAt);
  const idEnd = cs.indexOf('\nexport ', idAt);
  const osBlock = cs.slice(osAt, idAt); const idBlock = cs.slice(idAt, idEnd);
  // 판정 갈래는 이 둘뿐 — 저장처가 있는 종류 = SHARED_STORE_KINDS
  const kinds = [...cs.slice(osAt - 5, idEnd).matchAll(/op\.kind === '([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(kinds)].sort(), [...O.SHARED_STORE_KINDS].sort());
  // 종류마다: blindOk 에 묶이지 않은 쓰기(갱신 수를 올리는 줄)가 하나라도 있으면 다시 판정으로 갱신될 수 있다
  const free = (block) => {
    const ups = [...block.matchAll(/\.updated \+= 1/g)].length;
    const gated = [...block.matchAll(/if \(!blindOk\) \{ skipBlind\(/g)].length;
    return { ups, gated };
  };
  const osInline = osBlock.slice(0, osBlock.indexOf('await syncGuestShared('));
  assert.deepEqual(free(osInline), { ups: 1, gated: 0 }, 'OS 공통 계정은 로그인 확인(saveAccountChecked) 뒤 쓰고 blindOk 에 묶이지 않는다');
  assert.match(osInline, /saveAccountChecked/);
  const id = free(idBlock);
  assert.ok(id.ups >= 2 && id.ups === id.gated, `iDRAC 저장처의 쓰기는 전부 blindOk 뒤(${JSON.stringify(id)})`);
  const want = [];
  if (free(osInline).ups > free(osInline).gated) want.push('os');
  if (id.ups > id.gated) want.push('idrac');
  assert.deepEqual([...O.REJUDGE_KINDS], want);
  assert.ok(O.REJUDGE_KINDS.every((k) => O.SHARED_STORE_KINDS.includes(k)), '갱신될 수 있는 종류는 저장처가 있는 종류 안');
  assert.ok(Object.isFrozen(O.REJUDGE_KINDS));
});

test('F5 opView — sharedRejudge 를 종류와 방식에서 내려 준다(iDRAC · ESXi 는 단일 비밀번호여도 거짓) · 화면은 그 칸으로만 단추를 열고 종류 이름을 박지 않는다', async () => {
  const os1 = await mkOp('S3 F5 os', rowsOf(['bm:f5a']), { method: 'single', singleScope: 'all' });   // v3.141(5H-10): 서버마다 다른 값을 쓴 회차는 다시 판정해도 갱신되지 않는다 — pwrotateWords3141.test.js
  const v = await O.opView(os1.id);
  assert.equal(v.sharedStore, true); assert.equal(v.sharedRejudge, true);
  const db = await D.pwDb();
  for (const [kind, store] of [['idrac', true], ['esxi', false]]) {
    db.run('UPDATE ops SET kind = ? WHERE id = ?', kind, os1.id);
    const w = await O.opView(os1.id);
    assert.equal(w.sharedStore, store, kind); assert.equal(w.sharedRejudge, false, kind);
  }
  db.run("UPDATE ops SET kind = 'os' WHERE id = ?", os1.id);
  const run = web('pwrotate', 'PwRun.jsx');
  const at = run.indexOf('<div data-pw-closed=""');
  const box = run.slice(at, run.indexOf('{op.corps.length > 1 ?', at));
  const yes = box.slice(box.indexOf('{op.sharedStore && op.sharedRejudge ? ('), box.indexOf(') : op.sharedStore ? <Note>'));
  const rest = box.slice(box.indexOf(') : op.sharedStore ? <Note>'));
  assert.match(yes, /공통 계정 다시 판정…/);
  assert.equal(/다시 판정…|openConfirm/.test(rest), false, '갱신되지 않는 종류 · 저장처가 없는 종류에는 단추가 없다');
  assert.match(rest, /이 종류의 공통 계정은 회차를 닫을 때만 갱신합니다 — 닫은 뒤의 다시 판정으로는 갱신되지 않습니다\./);
  assert.match(rest, /포탈에 저장된 공통 계정이 없어 다시 판정할 것이 없습니다/);
  assert.equal(/op\.kind === '|kind === 'idrac'|kind === 'esxi'/.test(box), false, '닫힌 회차 상자에 종류 이름을 박지 않는다');
  assert.equal(/`/.test(rest.replace(/\{[^{}]*\}/g, '')), false);
});

/* ══ F6 — 감사 상세 ══ */

const manyChange = () => {
  const a = St.normalizeSettings({});
  const b = St.normalizeSettings({ ...a, batchSize: a.batchSize - 1, concurrency: a.concurrency === 4 ? 3 : 4, revert: !a.revert, credSync: !a.credSync, twoPerson: !a.twoPerson, tryWindowMin: a.tryWindowMin + 5, perAccountTries: a.perAccountTries === 1 ? 2 : 1 });
  return { a, b };
};

test('F6 감사 상세 — 약화 사유가 많아도 바뀐 칸 목록이 먼저 자리를 잡는다(사유는 남는 자리 + 외 N건) · 표지 머리는 잘리지 않는다 · 300자 안', () => {
  const { a, b } = manyChange();
  const keysFull = St.changedKeysText(a, b, 300);
  assert.match(keysFull, /^바뀐 칸 \d+개: /); assert.equal(/외 \d+개/.test(keysFull), false, '이 시험의 칸 목록은 300자면 다 들어간다');
  const all = Object.values(St.WEAKEN_TEXT);
  assert.ok(all.join(' · ').length > 300, '사유 전부는 300자를 넘는다(재현 조건)');
  // ① 승인 요청 꼴(표지 머리 없음 · 사유 전부)
  const d1 = RT.settingsAuditDetail('아무것도 적용하지 않음', St.changedKeysText, a, b, '', all);
  assert.ok(d1.length <= RT.AUDIT_DETAIL_MAX, String(d1.length));
  assert.ok(d1.startsWith(`아무것도 적용하지 않음 · ${keysFull}`), '바뀐 칸 목록이 통째로 들어간다(예전에는 사유가 자리를 다 써서 잘렸다)');
  assert.match(d1, / · 약화: /); assert.ok(d1.includes(all[0]));
  const m = /외 (\d+)건$/.exec(d1);
  assert.ok(m, '넘친 사유는 외 N건');
  const shown = d1.slice(d1.indexOf(' · 약화: ') + 7).replace(/ 외 \d+건$/, '');
  let n = 0; for (const t of all) if (shown.includes(t)) n += 1;
  assert.equal(n + Number(m[1]), all.length, '보인 수 + 외 N건 = 전체');
  // ② 단독 소유자 저장 꼴(앞 줄 + 표지 머리 + 칸 목록 + 사유)
  const head = '2인 승인 켬→끔 · 시도 상한 계정 2/서버 5 · 단계 1/10/50/100';
  const sole = ' · 단독 소유자 — 승인 없이 적용';
  const d2 = RT.settingsAuditDetail(head, St.changedKeysText, a, b, sole, all);
  assert.ok(d2.length <= 300, String(d2.length));
  assert.ok(d2.startsWith(`${head}${sole} · ${keysFull}`), '앞 줄 · 표지 머리 · 칸 목록 순서');
  // ③ 사유가 적으면 전부(외 N건 없음)
  const few = [St.WEAKEN_TEXT['two-person-off'], St.WEAKEN_TEXT['revert-off']];
  const d3 = RT.settingsAuditDetail(head, St.changedKeysText, a, b, sole, few);
  assert.ok(d3.endsWith(` · 약화: ${few.join(' · ')}`)); assert.ok(d3.length <= 300);
  // ④ 사유가 하나도 들어갈 자리가 없으면 '약화 사유 N건' — 그 자리만큼만 칸 목록이 양보한다
  const long = '가'.repeat(200);
  const d4 = RT.settingsAuditDetail(long, St.changedKeysText, a, b, sole, all);
  assert.ok(d4.length <= 300, String(d4.length));
  assert.ok(d4.startsWith(`${long}${sole} · 바뀐 칸 `));
  assert.ok(d4.endsWith(` · 약화 사유 ${all.length}건`), d4.slice(-40));
  // ⑤ 사유가 없으면 예전 꼴
  assert.equal(RT.settingsAuditDetail(head, St.changedKeysText, a, b), `${head} · ${St.changedKeysText(a, b, 300 - head.length - 3)}`);
  assert.equal(RT.settingsAuditDetail(head, St.changedKeysText, a, b, sole, []), `${head}${sole} · ${St.changedKeysText(a, b, 300 - head.length - sole.length - 3)}`);
  // 값은 없다(칸 이름 · 고정 문구뿐)
  assert.equal(/\d{2}:\d{2}/.test(d1.replace(head, '')), false);
});

test('F6 라우트 — 저장 · 승인 요청 · 승인 감사가 같은 함수로, 약화 사유는 목록으로 따로 넘긴다(표지 글에 이어 붙이지 않는다)', () => {
  const r = src('routes', 'admin', 'pwrotate.js');
  assert.match(r, /settingsAuditDetail\('아무것도 적용하지 않음', S\.changedKeysText, before, r\.pending\.settings, joined, r\.pending\.weak\.map\(\(w\) => w\.text\)\)/);   // joined = 앞 요청과 합친 칸 이름(v3.141 YE-4 · 없으면 빈 글자)
  assert.match(r, /const sole = r\.soleOwner \? ' · 단독 소유자 — 승인 없이 적용' : '';/);
  assert.match(r, /settingsAuditDetail\(head, S\.changedKeysText, before, next, sole, r\.soleOwner \? r\.weak\.map\(\(c\) => S\.WEAKEN_TEXT\[c\] \|\| c\) : \[\]\)/);
  assert.match(r, /S\.changedKeysText, before, r\.settings, '', r\.weak\.map\(\(c\) => S\.WEAKEN_TEXT\[c\] \|\| c\)\)/);
  assert.equal((r.match(/settingsAuditDetail\(/g) || []).length, 4, '정의 1 + 호출 3');
  assert.equal(/\.join\(' · '\)\}`\)\);?\s*$/m.test(r.split('\n').filter((l) => /settingsAuditDetail\(/.test(l)).join('\n')), false, '호출부가 사유를 글로 이어 붙이지 않는다');
});

/* ══ D1 — 지금 값과 같아 거절 ══ */

const SAME = P.ISSUE_TEXT['same-as-current'];
const sameFail = (n, extra = {}) => ({ ok: false, errors: [], failures: Array.from({ length: n }, (_, i) => ({ key: `bm:s${Math.floor(i / 2)}`, name: `srv-${Math.floor(i / 2)}`, account: i % 2 ? 'admin' : 'root', corp: 'vc1', issues: [SAME] })), failureCount: n, uncompared: 0, ...extra });

test('D1 planFailView — 지금 값과 같아 거절이면 sameValue(수 · 표지)를 붙인다 · 값 · 지문은 없다 · 그 밖의 거절은 예전 꼴', () => {
  assert.ok(SAME && SAME.length > 10);
  // 서버 3대 × 계정 2 = 6칸
  const v = RT.planFailView({ ...sameFail(6), noCurrentServers: 12 }, SAME);
  assert.deepEqual(v.sameValue, { values: 6, servers: 3, noCurrentServers: 12 });
  assert.equal(v.reason, RT.PLAN_SAME_REASON); assert.equal(v.ok, false); assert.equal(v.failures.length, 6);
  assert.deepEqual(Object.keys(v).sort(), ['errors', 'failureCount', 'failures', 'noCurrentServers', 'ok', 'reason', 'sameValue', 'uncompared']);
  // 수를 못 읽었으면 null(0 이 아니다)
  assert.equal(RT.planFailView(sameFail(2), SAME).sameValue.noCurrentServers, null);
  assert.equal(RT.planFailView({ ...sameFail(2), noCurrentServers: '' }, SAME).sameValue.noCurrentServers, null);
  assert.equal(RT.planFailView({ ...sameFail(2), noCurrentServers: -1 }, SAME).sameValue.noCurrentServers, null);
  assert.equal(RT.planFailView({ ...sameFail(2), noCurrentServers: 0 }, SAME).sameValue.noCurrentServers, 0);
  // 목록이 잘렸으면(200칸 상한) 서버 수를 목록에서 지어내지 않는다 — 러너가 주면 그 수
  const cut = sameFail(200, { failureCount: 950 });
  assert.deepEqual(RT.planFailView({ ...cut, noCurrentServers: 1 }, SAME).sameValue, { values: 950, servers: null, noCurrentServers: 1 });
  assert.equal(RT.planFailView({ ...cut, sameServers: 475 }, SAME).sameValue.servers, 475);
  // 기준 미달(정책 실패) · 오류 문구가 있는 거절 · 사유가 섞인 거절은 sameValue 없이 예전 꼴
  const weak = { ok: false, errors: [], failures: [{ key: 'bm:a', name: 'a', account: 'root', corp: 'vc1', issues: [P.ISSUE_TEXT['too-short'] || '짧음'] }], failureCount: 1 };
  const w = RT.planFailView({ ...weak, noCurrentServers: 3 }, SAME);
  assert.equal(Object.hasOwn(w, 'sameValue'), false);
  assert.equal(w.reason, '새 값이 기준에 못 미치는 서버가 1대 있어 하나도 기록하지 않았습니다');
  const err = RT.planFailView({ ok: false, errors: ['회차 비밀 문구가 없습니다'], failures: [], failureCount: 0 }, SAME);
  assert.equal(err.reason, '회차 비밀 문구가 없습니다'); assert.equal(Object.hasOwn(err, 'sameValue'), false);
  const mixed = sameFail(2); mixed.failures[1].issues = [SAME, '다른 사유'];
  assert.equal(Object.hasOwn(RT.planFailView(mixed, SAME), 'sameValue'), false);
  assert.equal(Object.hasOwn(RT.planFailView(sameFail(2), ''), 'sameValue'), false, '사유 문구를 못 읽었으면 같은 값 거절로 넘겨짚지 않는다');
  // 성공 응답은 그대로
  const ok = { ok: true, servers: 1, values: 1 };
  assert.equal(RT.planFailView(ok, SAME), ok);
});

test('D1 현재 값이 없는 서버 수 — 판정(sameAsCurrent)과 같은 읽기에서 센다: 이 회차가 바꿀 계정 기준(4차 L1 — 따로 세는 문장을 두지 않는다)', async () => {
  const L = await import('../src/pwrotate/ledger.js');
  const op = await mkOp('S3 D1 수', rowsOf(['bm:d1a', 'bm:d1b', 'bm:d1c', 'bm:d1d']));
  const db = await D.pwDb();
  const now = Date.now();
  const led = (key, account, { cur = null, phase = 'verified' } = {}) => db.run('INSERT INTO ledger (key, account, cur, plan, plan_op, phase, updated_at) VALUES (?,?,?,?,?,?,?)', key, account, cur, null, null, phase, now);
  led('bm:d1a', 'root', { cur: 'sealed-x' });            // 바꿀 계정의 현재 값 있음(열지 못하는 값이어도 '있다') → 세지 않는다
  led('bm:d1b', 'root', { cur: null, phase: 'none' });   // 행은 있지만 현재 값 없음 → 센다
  led('bm:d1c', 'admin', { cur: 'sealed-y' });           // **다른 계정**의 값만 있다 → 바꿀 계정(root) 기준으로는 견줄 것이 없다 → 센다(4차 L1 재현: 예전 집계는 세지 않았다)
  // d: 원장 행 자체가 없음 → 센다
  const items = ['bm:d1a', 'bm:d1b', 'bm:d1c', 'bm:d1d'].map((key) => ({ key, account: 'root', value: 'New#Value-2026-zz' }));
  const cmp = await L.sameAsCurrent(op.id, items);
  assert.equal(cmp.noCurrentServers, 3);
  // 한 서버의 여러 계정 가운데 하나라도 현재 값이 있으면 '현재 값이 없는 서버' 가 아니다
  const two = await L.sameAsCurrent(op.id, [...items, { key: 'bm:d1c', account: 'admin', value: 'New#Value-2026-zz' }]);
  assert.equal(two.noCurrentServers, 2);
  assert.equal((await L.sameAsCurrent(op.id, [])).noCurrentServers, 0);
  // 소스: 따로 세는 함수가 없다 · 러너가 거절 응답에 그 수를 싣는다
  const ops = stripComments(src('pwrotate', 'ops.js'));
  assert.equal(/planCompareTally/.test(ops), false);
  const runner = src('pwrotate', 'runner.js');
  assert.match(runner, /noCurrentServers: cmp\.noCurrentServers/);
});
test('D1 라우트 — 거절 응답은 planFailView 로 · 요약 수는 러너가 준 것 · 감사에 값이 없다', () => {
  const r = src('routes', 'admin', 'pwrotate.js');
  const h = r.slice(r.indexOf("adminRouter.post('/pwrotate/ops/:id/plan'"), r.indexOf("adminRouter.get('/pwrotate/ops/:id/wave-preview'"));
  assert.match(h, /const out = r\.ok \? r : planFailView\(r, \(await import\('\.\.\/\.\.\/pwrotate\/policy\.js'\)\)\.ISSUE_TEXT\['same-as-current'\]\);/);
  assert.equal(/planCompareTally|tally/.test(h), false, '4차 L1: 라우트가 수를 따로 세지 않는다(러너의 판정과 같은 읽기)');
  assert.match(h, /res\.status\(r\.ok \? 200 : 400\)\.json\(out\);/);
  assert.match(h, /'비밀번호 변경 새 값 만들기 거절\(지금 값과 같음\)'/);
  assert.match(h, /`지금 값과 같음 \$\{out\.sameValue\.values\}건 · 아무것도 기록하지 않음`/);
  assert.equal(/failures\b[^\n]*audit\(|audit\([^\n]*f\.name|audit\([^\n]*f\.account/.test(h), false);
});

test('D1 화면 — 시안 ⑫ 의 문구 그대로: 주황 상자 · 표(서버 · 계정 · 이유 — STable) · 요약 줄 · 일반 기준 미달은 예전 표시', () => {
  const design = fs.readFileSync(DESIGN, 'utf8');
  const sec = design.slice(design.indexOf('④ 새 값 만들기 — 지금 값과 같으면 거절'), design.indexOf('같은 서버로 보는 기준'));
  assert.ok(sec.length > 300);
  const run = web('pwrotate', 'PwRun.jsx');
  const box = run.slice(run.indexOf('function PlanSameBox('), run.indexOf('export default function PwRun('));
  assert.ok(box.length > 300);
  // 시안의 문구가 구현에도 글자 그대로 있다
  for (const t of ['새 값이 지금 값과 같은 서버가 있습니다 — 이 회차의 새 값을 기록하지 않았습니다.', '패턴의 비밀 문구(또는 단일 값)를 바꾼 뒤 다시 만드세요.', '(원장에 현재 값이 없음 — 처음 바꾸는 서버). 값 자체는 화면 · 로그 어디에도 싣지 않습니다.', '새 값 만들기 — 지금 값과 같으면 거절']) {
    assert.ok(sec.includes(t), `시안: ${t}`); assert.ok(box.includes(t), `구현: ${t}`);
  }
  assert.ok(sec.includes(`<td>${TX.PLAN_SAME_ROW}</td>`), '표의 이유 칸 문구');
  assert.match(box, /<td>\{PLAN_SAME_ROW\}<\/td>/);
  assert.ok(sec.includes('같은 서버 3대 · 비교하지 못한 서버 12대'));
  assert.match(box, /`같은 서버 \$\{servers\}대`/); assert.match(box, /· 비교하지 못한 서버 \{noCur != null \? `\$\{noCur\}대` : '—'\}/);
  // 시안의 색(주황 상자 .n.na) · 표 최소 폭 · 열 너비
  assert.match(design, /\.na\{border-color:#78350f;background:#2a1e08;color:#fde68a\}/);
  assert.match(box, /border: '1px solid #78350f', background: '#2a1e08', color: '#fde68a'/);
  assert.ok(sec.includes('<table class="t" style="min-width: 620px">'));
  assert.match(box, /<STable minWidth=\{620\} limit=\{PLAN_SAME_LIMIT\}>/);
  assert.match(box, /<th style=\{\{ width: '34%' \}\}>서버<\/th><th data-nosort="" style=\{\{ width: '18%' \}\}>계정<\/th><th data-nosort="">이유<\/th>/);
  assert.equal(/<table/.test(box), false);
  // 판정은 서버가 준 sameValue — 사유 문구를 파싱하지 않는다
  assert.match(run, /\{idle && !pending && planFail\?\.sameValue \? <PlanSameBox fail=\{planFail\} \/> : null\}/);
  assert.match(run, /\{planFail && !planFail\.sameValue \? \(/, '일반 기준 미달은 ③ 상자 안의 예전 표시');
  assert.equal(/includes\('같|\.test\(f\.issues|issues\[0\] ===/.test(run), false);
  // 값이 없으면 단위를 붙이지 않는다 · 화면 금지 문구
  assert.match(box, /const num = \(v\) => \(Number\.isInteger\(v\) && v >= 0 \? v\.toLocaleString\(\) : null\);/);
  assert.equal(/\*\*|textTransform/.test(box), false);
});

/* ══ D2 — OTP 칸 ══ */

test('D2 OTP 칸 — 전역 .input 의 min-width 를 이기게 minWidth: 0 (확인 창 · OtpField 두 곳)', () => {
  const css = fs.readFileSync(path.join(HERE, '..', '..', 'web', 'src', 'styles.css'), 'utf8');
  assert.match(css, /\.input\s*\{[^}]*min-width:\s*220px/, '전역 규칙이 그대로다(바뀌면 이 시험의 전제를 다시 볼 것)');
  const c = web('pwrotate', 'pwCommon.jsx');
  const otpField = c.slice(c.indexOf('export function OtpField('), c.indexOf('export function useAct('));
  assert.match(otpField, /style=\{\{ width: 120, minWidth: 0 \}\}/);
  const modal = c.slice(c.indexOf('export function ConfirmModal('), c.indexOf('export const TWIN_HELP'));
  assert.match(modal, /aria-label="OTP"[^\n]*style=\{\{ width: 110, minWidth: 0, fontFamily:/);
  // 이 파일의 OTP 입력은 이 둘뿐(새로 만들면 여기에도)
  assert.equal((c.match(/autoComplete="one-time-code"/g) || []).length, 2);
});
