// 옵시디언 노트 도구(scripts/obsidian/ · docs/OBSIDIAN.md) — 맥북에서 날마다 저절로 돌며 사용자의 볼트에 쓴다.
// 여기서 고정하는 것은 '사람의 글을 덮거나 지우지 않는다' · '비밀을 옮기지 않는다' · '원문을 잃지 않는다' 셋이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cell, cleanRaw, disarm, escapeText, fixTables, guardMarkdown, noteName, parseFrontmatter, splitDoc } from '../../scripts/obsidian/text.mjs';
import { LEDGER, loadLedger, report, saveLedger, syncFiles } from '../../scripts/obsidian/vault.mjs';
import { configNames, isSecretFile, redact } from '../../scripts/obsidian/redact.mjs';
import { buildSessions, plainText, readTranscript } from '../../scripts/obsidian/sessions.mjs';
import { readRepo, buildWip } from '../../scripts/obsidian/wip.mjs';
import { widthOf } from '../../scripts/obsidian/shots.mjs';
import { findDrafts, topicOf } from '../../scripts/obsidian/drafts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dvc-notes-')); t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }); return d; };
const put = (d, rel, s) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), s); };
const sha1 = (x) => crypto.createHash('sha1').update(x).digest('hex');
const get = (d, rel) => fs.readFileSync(path.join(d, rel), 'utf8');

test('갱신 — 사람이 고친 노트 · 직접 만든 노트는 덮지도 지우지도 않는다', (t) => {
  const d = tmp(t); const v1 = new Map([['가/하나.md', '1'], ['가/둘.md', '2'], ['가/셋.md', '3']]);
  let led = syncFiles(d, loadLedger(d), v1).ledger;
  assert.equal(get(d, '가/하나.md'), '1');
  put(d, '가/하나.md', '1 내가 고침'); put(d, '가/내 메모.md', '내 글'); put(d, '가/셋.md', '3 내가 고침');
  // 하나 = 고친 노트의 새 판 · 둘 = 새 판 · 셋 = 없어진 노트인데 사람이 고침 · 내 메모 = 같은 이름의 노트가 새로 생김
  const r = syncFiles(d, led, new Map([['가/하나.md', '1b'], ['가/둘.md', '2b'], ['가/내 메모.md', '생성물']]));
  assert.equal(get(d, '가/하나.md'), '1 내가 고침'); assert.equal(get(d, '가/둘.md'), '2b'); assert.equal(get(d, '가/셋.md'), '3 내가 고침'); assert.equal(get(d, '가/내 메모.md'), '내 글');
  assert.deepEqual(r.kept.sort(), ['가/내 메모.md', '가/셋.md', '가/하나.md'].sort()); assert.deepEqual(r.updated, ['가/둘.md']); assert.deepEqual(r.removed, []);
  led = r.ledger; assert.deepEqual(loadLedger(d), led, '장부는 갱신이 스스로 적는다');
  const r2 = syncFiles(d, led, new Map([['가/하나.md', '1c'], ['가/둘.md', '2b']]));
  assert.equal(get(d, '가/하나.md'), '1 내가 고침', '다음 갱신에서도 고친 노트로 알아본다'); assert.equal(get(d, '가/내 메모.md'), '내 글'); assert.equal(r2.same, 1);
});

test('갱신 — 손대지 않은 노트만 없어진다 · 다른 확장자(그림)도 같은 규칙', (t) => {
  const d = tmp(t); const r1 = syncFiles(d, { files: {} }, new Map([['a/x.md', 'x'], ['a/y.webp', Buffer.from([1, 2])]]));
  const r = syncFiles(d, r1.ledger, new Map());
  assert.deepEqual(r.removed.sort(), ['a/x.md', 'a/y.webp']); assert.equal(fs.existsSync(path.join(d, 'a')), false);
});

test('갱신 — 쓰다가 멈춰도 다음 갱신이 우리가 쓴 노트를 사람의 글로 잘못 보지 않는다', (t) => {
  // 첫 갱신이 중간에 죽음: 장부에 '쓸 것' 만 있고 파일은 일부만 있다.
  const d = tmp(t); const v1 = new Map([['a.md', '1'], ['b.md', '2']]); const v2 = new Map([['a.md', '1b'], ['b.md', '2b']]);
  const die = (led, files) => { const w = fs.renameSync; let n = 0; fs.renameSync = (x, y) => { if (!String(y).endsWith(LEDGER)) { n += 1; if (n === 2) { fs.renameSync = w; throw Object.assign(new Error('죽음'), { fatal: true }); } } return w(x, y); }; try { return syncFiles(d, led, files); } finally { fs.renameSync = w; } };
  const crash = (led, files) => { const before = JSON.parse(JSON.stringify(led)); die(led, files); saveLedger(d, { ...before, pending: Object.fromEntries([...files].map(([k, v]) => [k, sha1(v)])) }); };
  crash(loadLedger(d), v1); assert.equal(fs.existsSync(path.join(d, 'b.md')), false);
  let r = syncFiles(d, loadLedger(d), v1); assert.deepEqual([r.kept, r.created, r.same], [[], ['b.md'], 1]); assert.equal('pending' in loadLedger(d), false);
  // 둘째 갱신이 중간에 죽음: a 는 새 판, b 는 옛 판. 셋째 판으로 갱신하면 둘 다 고쳐져야 한다.
  crash(loadLedger(d), v2); assert.equal(get(d, 'a.md'), '1b'); assert.equal(get(d, 'b.md'), '2');
  r = syncFiles(d, loadLedger(d), new Map([['a.md', '1c'], ['b.md', '2c']])); assert.deepEqual([r.kept, r.updated.sort()], [[], ['a.md', 'b.md']]); assert.equal(get(d, 'a.md'), '1c');
});

test('갱신 — 쓰기 전에 장부를 먼저 적는다 · 파일 하나를 못 써도 나머지와 장부는 남는다', (t) => {
  const d = tmp(t); fs.mkdirSync(path.join(d, 'x.md')); const seen = []; const w = fs.writeFileSync;
  fs.writeFileSync = (p, ...a) => { seen.push(path.basename(String(p))); return w(p, ...a); };
  let r; try { r = syncFiles(d, { files: { 'x.md': sha1('옛') } }, new Map([['x.md', '1'], ['y.md', '2']])); } finally { fs.writeFileSync = w; }
  assert.equal(seen[0], `${LEDGER}.tmp`); assert.equal(r.failed.length, 1); assert.match(r.failed[0], /x\.md — EISDIR/); assert.deepEqual(r.created, ['y.md']); assert.equal(loadLedger(d).files['x.md'], sha1('옛'));
});

test('갱신 — 도는 동안 사람이 고친 노트는 덮지도 지우지도 않는다', (t) => {
  const d = tmp(t); const led = syncFiles(d, loadLedger(d), new Map([['a.md', '1'], ['b.md', '2'], ['c.md', '3']])).ledger;
  // 판정이 끝나고 장부를 적은 바로 뒤에 사람이 저장한다: a 는 고침 · b 는 지울 노트를 고침 · 새.md 는 같은 이름으로 새로 만듦 · c 는 지움.
  const w = fs.renameSync; let once = false; fs.renameSync = (x, y) => { w(x, y); if (!once && String(y).endsWith(LEDGER)) { once = true; put(d, 'a.md', '내가 고침'); put(d, 'b.md', '내가 고침'); put(d, '새.md', '내 글'); fs.unlinkSync(path.join(d, 'c.md')); } };
  let r; try { r = syncFiles(d, led, new Map([['a.md', '1b'], ['c.md', '3b'], ['새.md', '생성물']])); } finally { fs.renameSync = w; }
  assert.deepEqual(r.kept.sort(), ['a.md', 'b.md', '새.md']); assert.deepEqual([r.updated, r.created, r.removed, r.failed], [['c.md'], [], [], []]); assert.deepEqual(['a.md', 'b.md', '새.md', 'c.md'].map((f) => get(d, f)), ['내가 고침', '내가 고침', '내 글', '3b']);
  assert.ok(!fs.readdirSync(d).some((f) => f.endsWith('.tmp-dvc'))); assert.equal(syncFiles(d, r.ledger, new Map([['a.md', '1c'], ['c.md', '3b'], ['새.md', 'x']])).kept.length, 3, '다음 갱신에서도 고친 노트다');
  // 원래 글로 되돌리면 갱신이 이어진다.
  put(d, 'a.md', '1'); assert.deepEqual(syncFiles(d, loadLedger(d), new Map([['a.md', '1d'], ['c.md', '3b']])).updated, ['a.md']);
});

test('갱신 — 멈춤과 실패가 겹쳐도 우리가 쓴 노트를 잃지 않는다', (t) => {
  const one = (s) => new Map([['a.md', s]]);
  const at = (name, when, fn, act) => { const w = fs[name]; fs[name] = (...a) => { if (when(...a)) fn(); return w(...a); }; try { return act(); } finally { fs[name] = w; } };
  // a.md 를 제자리에 놓으려는 순간 죽는다 — 그 뒤로는 아무것도(장부도) 쓰지 못한다.
  const stop = (d, files) => { const ren = fs.renameSync; const wr = fs.writeFileSync; let dead = false; fs.renameSync = (x, y) => { if (dead || !String(y).endsWith(LEDGER)) { dead = true; throw new Error('죽음'); } return ren(x, y); }; fs.writeFileSync = (...a) => { if (dead) throw new Error('이미 죽음'); return wr(...a); }; try { assert.throws(() => syncFiles(d, loadLedger(d), files), /이미 죽음/); } finally { fs.renameSync = ren; fs.writeFileSync = wr; } };
  // 첫 갱신이 a 를 쓰고 장부를 마무리하기 전에 죽었다(디스크 = 첫 판, 장부에는 pending 만).
  const first = (d) => { put(d, 'a.md', '1'); saveLedger(d, { files: {}, pending: { 'a.md': sha1('1') } }); };
  let d = tmp(t); first(d); stop(d, one('2')); assert.equal(get(d, 'a.md'), '1'); assert.deepEqual(syncFiles(d, loadLedger(d), one('3')).updated, ['a.md'], '두 번 잇따라 멈춤');
  d = tmp(t); first(d); let r = at('writeFileSync', (p) => String(p).endsWith('.tmp-dvc'), () => { throw Object.assign(new Error('x'), { code: 'ENOSPC' }); }, () => syncFiles(d, loadLedger(d), one('2'))); assert.match(r.failed[0], /ENOSPC/); assert.deepEqual(syncFiles(d, loadLedger(d), one('3')).updated, ['a.md'], '멈춘 뒤 쓰기 실패');
  d = tmp(t); first(d); r = at('readFileSync', (p) => String(p).endsWith('a.md'), () => { throw Object.assign(new Error('x'), { code: 'EIO' }); }, () => syncFiles(d, loadLedger(d), one('2'))); assert.match(r.failed[0], /EIO/); assert.deepEqual(syncFiles(d, loadLedger(d), one('3')).updated, ['a.md'], '멈춘 뒤 읽기 실패');
  d = tmp(t); first(d); r = syncFiles(d, loadLedger(d), new Map(), { skip: (f) => f === 'a.md' }); assert.deepEqual(syncFiles(d, loadLedger(d), one('3')).updated, ['a.md'], '이번에 다루지 않은 노트');
  d = tmp(t); first(d); assert.deepEqual(syncFiles(d, loadLedger(d), new Map()).removed, ['a.md'], '첫 갱신이 멈춘 뒤 재료에서 사라짐');
  // 있던 노트를 못 쓴 때: 옛 글과 지문이 남아 다음 갱신이 이어진다. 지우지 못한 때도 같다.
  d = tmp(t); syncFiles(d, loadLedger(d), one('1')); r = at('writeFileSync', (p) => String(p).endsWith('.tmp-dvc'), () => { throw Object.assign(new Error('x'), { code: 'ENOSPC' }); }, () => syncFiles(d, loadLedger(d), one('2'))); assert.deepEqual([r.failed.length, r.updated.length, get(d, 'a.md'), loadLedger(d).files['a.md']], [1, 0, '1', sha1('1')]);
  r = at('rmSync', (p) => String(p).endsWith('a.md'), () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); }, () => syncFiles(d, loadLedger(d), new Map())); assert.deepEqual([r.failed.length, r.removed.length, loadLedger(d).files['a.md']], [1, 0, sha1('1')]);
});

test('갱신 — 다루지 않는 노트의 지문은 남고, --dry 는 아무것도 바꾸지 않는다', (t) => {
  const d = tmp(t); const led = syncFiles(d, loadLedger(d), new Map([['a.md', '1'], ['b.md', '2'], ['c.md', '3']])).ledger;
  let r = syncFiles(d, led, new Map([['a.md', '1b'], ['c.md', '3']]), { dry: true }); assert.deepEqual([r.updated, r.removed], [['a.md'], ['b.md']]); assert.deepEqual([get(d, 'a.md'), get(d, 'b.md')], ['1', '2']); assert.deepEqual(loadLedger(d), led);
  r = syncFiles(d, led, new Map([['a.md', '1'], ['c.md', '3']]), { skip: (f) => f === 'b.md' }); assert.deepEqual([r.removed, r.ledger.files['b.md'], get(d, 'b.md')], [[], sha1('2'), '2']);
});

test('갱신 — 남긴 것 · 못 쓴 것이 있으면 끝 코드 3', () => {
  const was = process.exitCode; const code = (r) => { process.exitCode = 0; const s = report('시험', { kept: [], held: [], failed: [], ...r }); const c = process.exitCode; process.exitCode = was; return [c, s]; };
  assert.deepEqual(code({}), [0, '']); assert.deepEqual(code({ kept: ['a'] }), [0, ' · 직접 고친 노트라 둠 1']); assert.equal(code({ held: ['a'] })[0], 3); assert.equal(code({ failed: ['a'] })[0], 3);
});

test('볼트 — 실제로 돌려 본다: 두 번째는 그대로 · 갱신 기록 노트를 고치면 알린다 · 실패는 끝 코드로', { timeout: 180_000 }, (t) => {
  const d = tmp(t); const at = '2026-12-01T09:00:00+09:00'; const h = (c) => c.repeat(40);
  put(d, 'data/commits.txt', `\x1e${h('a')}\x1f\x1f${at}\x1f첫 커밋 <% tp.x %>\x1f`); put(d, 'data/files.txt', `\x1e${h('a')}\n\nM\tserver/src/index.js\n`); put(d, 'data/branches.txt', ''); put(d, 'data/branch-commits.txt', '');
  put(d, 'data/prs.json', JSON.stringify({ at, prs: [{ number: 1, title: '첫 PR `$= dv.x`', body: '본문', state: 'merged', createdAt: at, mergedAt: at, closedAt: at, author: 'OWNER', head: 'x', sha: h('a') }] }));
  put(d, 'data/tools.json', execFileSync(process.execPath, [path.join(ROOT, 'scripts/obsidian/tools-json.mjs'), '--src', ROOT], { encoding: 'utf8' }));
  const draft = (f) => ({ path: `docs/design/새 시안/${f}`, topic: '새 시안', branch: 'x', oid: '1' }); put(d, 'data/drafts/list.json', JSON.stringify([draft('A.dc.html'), draft('README.md'), draft('a.css'), { ...draft('b.png'), branch: 'y' }]));
  put(d, 'data/drafts/docs/design/새 시안/A.dc.html', '<b>초안</b>'); put(d, 'data/drafts/docs/design/새 시안/README.md', '# 새 시안 제목\n\n[그림](A.dc.html) [코드](../../../server/src/index.js)\n\n![판](b.png) [판 주소](b.png) https://claude.ai/artifact/Abc123xyz'); put(d, 'data/drafts/docs/design/새 시안/b.png', 'png'); put(d, 'data/drafts/docs/design/새 시안/a.css', 'b{}');
  put(d, 'data/cloud-designs.json', JSON.stringify({ at: '2026-12-01', list: [{ title: '시안 | 하나', url: 'https://claude.ai/artifact/Abc123xyz', date: '2026-11-30', type: '디자인' }, { title: '적힌 곳 없음', url: 'https://claude.ai/artifact/Zzz999zzz', date: '2026-11-29', type: '문서' }] }));
  const out = path.join(d, 'out'); const run = (src = ROOT) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/obsidian/vault.mjs'), '--src', src, '--data', path.join(d, 'data'), '--out', out], { encoding: 'utf8' });
  let r = run(); assert.equal(r.status, 0, r.stderr); const led = loadLedger(out); const up = Object.keys(led.files).find((f) => /DVC 갱신 기록\.md$/.test(f)); assert.ok(up && Object.keys(led.files).length > 500);
  const all = Object.keys(led.files).filter((f) => f.endsWith('.md')).map((f) => get(out, f)).join('\n'); assert.ok(!all.includes('<%') && !all.includes('`$='), '플러그인이 실행하는 꼴은 제목으로도 들어가지 않는다');
  // 시안의 원본 HTML 과 실행기 · 아직 main 에 없는 시안 · claude.ai 시안의 주소
  const kv = Object.keys(led.files).filter((f) => f.startsWith('첨부/시안 원본/key-vault/')); assert.ok(kv.some((f) => f.endsWith('/Main.dc.html')) && kv.some((f) => f.endsWith('/support.js')), '원본이 두 번 눌러 열리게 실행기를 함께 둔다'); assert.match(all, /\[\[첨부\/시안 원본\/key-vault\/Main\.dc\.html\|시안 HTML\]\]/);
  const dr = get(out, '16 반영 전 작업/시안 초안/초안 새 시안.md'); assert.match(dr, /제목: "새 시안 제목"[\s\S]*아직 main 에 들어가지 않은 시안[\s\S]*blob\/x\/docs\/design\/%EC[^)]*A\.dc\.html\)[\s\S]*\[\[첨부\/시안 초안\/새 시안\/A\.dc\.html\|시안 HTML\]\][\s\S]*\[\[첨부\/시안 초안\/새 시안\/a\.css/); assert.match(dr, /blob\/main\/server\/src\/index\.js|\[\[모듈/); assert.equal(get(out, '첨부/시안 초안/새 시안/A.dc.html'), '<b>초안</b>');
  assert.match(all, /\[시안 \\\| 하나\]\(https:\/\/claude\.ai\/artifact\/Abc123xyz\) \| 디자인 \| \[\[초안 새 시안\]\] \|/, '아직 합쳐지지 않은 시안에 적힌 주소도 잇는다'); assert.match(all, /적힌 곳 없음\]\([^)]*\) \| 문서 \| {1,2}\|/); assert.match(dr, /!\[\[첨부\/시안 초안\/새 시안\/b\.png\]\]/); assert.match(dr, /blob\/y\/docs\/design\/[^)]*b\.png/, '파일마다 제 브랜치로 잇는다'); assert.doesNotMatch(all, /tree\/main\/docs\/%5C/); assert.match(all, /!\[\[docs-diagrams-system-map\.svg\]\]/, '누르면 커지는 그림도 그림으로 옮긴다');
  r = run(); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /새로 0 · 고침 0 · 지움 0/);
  // 갱신 기록 노트를 사람이 고침 → 덮지 않고, 처음 한 번은 끝 코드로 · 그 뒤에는 기록으로만 알린다.
  put(out, up, `${get(out, up)}\n내 메모\n`); const some = Object.keys(led.files).find((f) => f.endsWith('.md') && f !== up);
  fs.unlinkSync(path.join(out, some)); r = run(); assert.equal(r.status, 3); assert.match(r.stderr, /DVC 갱신 기록.*직접 고치셔서/); assert.match(get(out, up), /내 메모/); assert.ok(fs.existsSync(path.join(out, some)));
  fs.unlinkSync(path.join(out, some)); r = run(); assert.equal(r.status, 0); assert.match(r.stderr, /직접 고치셔서/);
  fs.unlinkSync(path.join(out, up)); r = run(); assert.equal(r.status, 0); assert.doesNotMatch(r.stderr, /직접 고치셔서/); assert.match(get(out, up), /노트가 바뀐 갱신/);
  // 저장소를 못 읽으면 실패로 끝나고 노트 · 장부는 그대로다.
  const before = fs.readFileSync(path.join(out, LEDGER), 'utf8'); r = run(path.join(d, '없음')); assert.notEqual(r.status, 0); assert.equal(fs.readFileSync(path.join(out, LEDGER), 'utf8'), before);
});

test('갱신 — 한 번에 많이 없어지면 지우지 않고 알린다(재료가 반쪽일 때)', (t) => {
  const d = tmp(t); const all = new Map(Array.from({ length: 120 }, (_, i) => [`n/${i}.md`, `${i}`])); const led = syncFiles(d, loadLedger(d), all).ledger;
  const half = new Map([...all].slice(0, 60)); const r = syncFiles(d, led, half); assert.equal(r.held.length, 60); assert.equal(r.removed.length, 0); assert.equal(fs.readdirSync(path.join(d, 'n')).length, 120);
  const back = syncFiles(d, r.ledger, all); assert.deepEqual([back.same, back.kept.length], [120, 0], '재료가 돌아오면 그대로 이어진다');
  const twice = syncFiles(d, syncFiles(d, back.ledger, half).ledger, half); assert.equal(twice.held.length, 60); assert.deepEqual([syncFiles(d, twice.ledger, new Map([...all].map(([k, v]) => [k, `${v}새`]))).updated.length, syncFiles(d, loadLedger(d), all).updated.length], [120, 120], '이틀 잇따라 보류한 뒤 새 내용으로 돌아와도 이어진다');
  assert.equal(syncFiles(d, loadLedger(d), new Map([...all].slice(0, 75))).removed.length, 45, '50개까지는 지운다');
  assert.equal(syncFiles(d, loadLedger(d), new Map([...all].slice(0, 5)), { deleteOk: true }).removed.length, 70);
});

test('갱신 — 대소문자만 바뀐 이름 · 폴더 밖을 가리키는 링크', (t) => {
  const d = tmp(t); const led = syncFiles(d, loadLedger(d), new Map([['API 표.md', '1']])).ledger;
  // 맥의 파일 시스템처럼: 새 이름으로 열어도 같은 파일이다.
  fs.linkSync(path.join(d, 'API 표.md'), path.join(d, 'api 표.md')); const w = fs.renameSync; fs.renameSync = (a, b) => { if (String(b).endsWith('api 표.md')) { fs.writeFileSync(path.join(d, 'API 표.md'), fs.readFileSync(a)); fs.unlinkSync(a); return; } w(a, b); };
  let r; try { r = syncFiles(d, led, new Map([['api 표.md', '2']])); } finally { fs.renameSync = w; }
  assert.deepEqual([r.updated, r.removed, r.kept], [['api 표.md'], [], []]); assert.equal(get(d, 'api 표.md'), '2');
  const far = tmp(t); fs.symlinkSync(far, path.join(d, '밖')); r = syncFiles(d, loadLedger(d), new Map([['api 표.md', '2'], ['밖/새.md', 'x']])); assert.equal(r.failed.length, 1); assert.deepEqual(fs.readdirSync(far), []);
  // 노트가 든 폴더를 바깥으로 옮기고 링크로 이어 둔 때 — 그 안의 노트를 지우지 않는다.
  const e = tmp(t); const l2 = syncFiles(e, loadLedger(e), new Map([['가/x.md', '1']])).ledger; fs.renameSync(path.join(e, '가'), path.join(far, '가')); fs.symlinkSync(path.join(far, '가'), path.join(e, '가'));
  r = syncFiles(e, l2, new Map()); assert.deepEqual([r.removed, r.failed.length, get(far, '가/x.md')], [[], 1, '1']);
});

test('장부 — 깨졌거나, 장부 없이 파일이 있으면 아무것도 하지 않고 멈춘다', (t) => {
  const d = tmp(t); assert.deepEqual(loadLedger(d), { files: {} });
  put(d, '내 글.md', 'x'); assert.throws(() => loadLedger(d), /빈 폴더/);
  fs.unlinkSync(path.join(d, '내 글.md'));
  put(d, LEDGER, '{"files":{"a"'); assert.throws(() => loadLedger(d));
  put(d, LEDGER, '[]'); assert.throws(() => loadLedger(d), /모양/);
  saveLedger(d, { files: { a: '1' } }); assert.equal(loadLedger(d).files.a, '1');
});

test('글 처리 — 옵시디언에서 뜻이 바뀌는 글자를 막고 코드 안은 그대로 둔다', () => {
  assert.equal(guardMarkdown('값은 $5 와 `$x` · [[a]] · %%숨김%% · #태그'), '값은 \\$5 와 `$x` · \\[\\[a]] · \\%\\%숨김\\%\\% · \\#태그');
  assert.equal(guardMarkdown('```\n[[a]] $x #b\n```'), '```\n[[a]] $x #b\n```');
  assert.equal(guardMarkdown('<법인> 과 <table> 대신'), '\\<법인> 과 \\<table> 대신');
  assert.equal(guardMarkdown('<details>펼침</details><br>'), '<details>펼침</details><br>');
  assert.equal(guardMarkdown('## 제목\n\n제목\n===='), '## 제목\n\n제목\n====');
  assert.equal(escapeText('**강조** a_b [x] `c_d`'), '**강조** a\\_b \\[x\\] `c_d`');
  assert.equal(cell('a|b\nc'), 'a\\|b c');
});

test('글 처리 — 플러그인이 실행하는 꼴과 열기만 해도 바깥에 닿는 그림을 막는다', () => {
  assert.equal(guardMarkdown('```dataviewjs\nx\n```'), '```text\nx\n```'); assert.equal(guardMarkdown('> ~~~ templater\n> x\n> ~~~'), '> ~~~ text\n> x\n> ~~~');
  for (const s of ['<%* x %>', '`<% x %>`', '```js\n<% x %>\n```']) assert.ok(!guardMarkdown(s).includes('<%'), s);
  assert.ok(!guardMarkdown('`$= x`').includes('`$=')); assert.equal(guardMarkdown('![그림](https://a/b.png)'), '[그림](https://a/b.png)'); assert.equal(guardMarkdown('![그림](a/b.png)'), '![그림](a/b.png)');
  assert.ok(guardMarkdown('<img src="https://a/b.png">').startsWith('\\<img')); assert.ok(!guardMarkdown('[x](obsidian://a)').includes('(obsidian:'));
  assert.equal(guardMarkdown('```mermaid\nflowchart LR\n```'), '```mermaid\nflowchart LR\n```');
  for (const x of ['1. ```dataviewjs', '+ ```dataviewjs', '- 1. ~~~dataview', '```{dataviewjs}', '``` { dataviewjs }']) assert.ok(!/dataview/.test(guardMarkdown(`${x}\nx\n\`\`\``)), x);
  assert.ok(guardMarkdown('![그림][a] · ![a]').startsWith('[그림][a] · [a]'));
  assert.ok(!guardMarkdown('<div style="background:url(https://a/b.png)">x</div>').includes('https://a')); assert.ok(!guardMarkdown("<div style='background:url(//a/b)'>x</div>").includes('//a'));
  for (const s of ['<% tp.x %>', '`$= dv.x`', '`= this.x`']) assert.ok(!/<%|`\$?=/.test(disarm(s)), s);
});

// 시간의 한도는 기계마다 다르다 — 크기를 8배로 늘려 비율로 본다(선형이면 8배, 제곱이면 64배). 큰 쪽이 50ms 안에 끝나면 잴 것도 없다. 규칙: docs/rules/common.md '시간 비율'.
const linear = (name, f, unit, n) => { const small = unit.repeat(n / 8); const big = unit.repeat(n); const ms = (s) => { const t = performance.now(); f(s); return performance.now() - t; }; let a = Infinity; let b = Infinity; for (let i = 0; i < 5; i += 1) { a = Math.min(a, ms(small)); b = Math.min(b, ms(big)); if (b < 50) return; } assert.ok(b < a * 24, `${name} ${JSON.stringify(unit)} ${a.toFixed(1)}ms → ${b.toFixed(0)}ms`); };

test('글 처리 — 빈칸 · 빈 줄 · 기호가 아주 길어도 금방 끝난다', () => {
  const fns = { guardMarkdown, escapeText, cell, noteName, fixTables: (s) => fixTables(cleanRaw(s)) };
  for (const [u, n] of [[' ', 200_000], ['\u2003', 64_000], ['style="', 20_000], ['![', 30_000], ['![a][', 20_000], ['- ', 50_000], ['\n', 60_000], [' \n', 60_000], ['=', 100_000], ['| - ', 20_000], ['`a ', 10_000], ['<a ', 20_000], ['[[', 20_000], ['\\', 60_000], [`a${' '.repeat(1000)}`, 200]]) for (const [k, f] of Object.entries(fns)) linear(k, f, u, n);
});

test('표 — 코드 속 세로줄 때문에 칸이 늘어난 줄만 고친다', () => {
  const head = '| 가 | 나 |\n|---|---|\n';
  assert.equal(fixTables(`${head}| \`a|b\` | 1 |`), `${head}| \`a\\|b\` | 1 |`);
  assert.equal(fixTables(`${head}| N||d | 1 |`), `${head}| N\\|\\|d | 1 |`);
  assert.equal(fixTables(`${head}| <a|b>/c | 1 |`), `${head}| <a\\|b>/c | 1 |`);
  assert.equal(fixTables(`${head}|a|1|2|`), `${head}|a|1|2|`, '고쳐도 칸 수가 맞지 않으면 원문 그대로');
  assert.equal(fixTables(`${head}| a | 1 |`), `${head}| a | 1 |`);
  assert.equal(fixTables('`a|b` 는 표가 아니다'), '`a|b` 는 표가 아니다');
});

test('노트 이름 — 링크 · 파일 이름에 못 쓰는 글자를 뺀다', () => {
  assert.equal(noteName('v3.1 a/b: [c] #d "e"?'), 'v3.1 a-b- c d e');
  assert.equal(noteName('../../etc/passwd').includes('/'), false); assert.equal(noteName('..'), '이름 없음'); assert.equal(noteName('가'.repeat(200), 90).length, 90);
});

test('큰 문서 나누기 — 조각을 이으면 원문이다(이 저장소에서 가장 큰 문서로)', () => {
  for (const f of ['docs/rules/audits.md', 'docs/rules/web.md', 'docs/API.md']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8'); const { head, parts } = splitDoc(src);
    assert.equal([head, ...parts.map((p) => p.text)].filter((x, i) => i || x).join('\n'), src, f); assert.ok(parts.every((p) => p.title), f);
  }
});

test('비밀 — 꼴이 정해진 값과 이름 붙은 값을 가리고, 설명 글은 남긴다', () => {
  const ghp = `ghp_${'a1B2'.repeat(9)}`; const cases = [
    [`토큰 ${ghp} 끝`, ghp], ['password: Vm!ware2026', 'Vm!ware2026'], ['비밀번호는 Abcd1234! 입니다', 'Abcd1234!'], ['https://admin:pa55w0rd@10.0.0.1/x', 'pa55w0rd'],
    ['Authorization: Bearer abcdefghij0123456789xyz', 'abcdefghij0123456789xyz'], [`-----BEGIN RSA PRIVATE KEY-----\n> MIIabc\n> def\n> -----END RSA PRIVATE KEY-----`, 'MIIabc'],
    [`x ${['AKIA', 'ABCDEFGH12345678'].join('')} y`, 'ABCDEFGH12345678'], ['API_KEY="q9w8e7r6t5"', 'q9w8e7r6t5'],
    ['PROXY_SSH_PASS=abcd1234', 'abcd1234'], ['pw: qwer1234', 'qwer1234'], ['비번: qwer1234', 'qwer1234'], ['임시 비밀번호 **`Ab3dEf`**', 'Ab3dEf'], ['| 비밀번호 | Qwer!234 |', 'Qwer!234'], ['비밀번호를 Qwer!234 로', 'Qwer!234'], ['비밀번호: 19283746', '19283746'],
    ['curl -u admin:Qwer1234 https://x', 'Qwer1234'], ['sshpass -p Qwer1234 ssh', 'Qwer1234'], ['--password Qwer1234', 'Qwer1234'], ['redis://:p4ssw0rd@10.0.0.1', 'p4ssw0rd'], ['bearer abcdefghij0123456789', 'abcdefghij0123456789'],
    ['aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCY', 'wJalrXUtnFEMI'], ['{\\"password\\":\\"Qwer!234\\"}', 'Qwer!234'], ['password: vcPass2026', 'vcPass2026'], ['password: Abc(123)!', 'Abc(123)'], ['token: abc123.def456', 'abc123.def456'], ['DB_PASSWORD=hunter', 'hunter'],
    ['비밀번호: Abcd,5678xY', '5678xY'], ['비밀번호: Ab12;cd|34xY 끝', '34xY'], ['비밀번호: $Abc123!', 'Abc123'], ['password="Ab cd 1234!"', 'cd 1234'], ['{\\"password\\": \\"Ab cd 1234!\\"}', 'cd 1234'], ['비밀번호:\nAbcd1234!\n다음', 'Abcd1234'], ['## 토큰\n\nabc123def456', 'abc123def456'],
    ['password is hunter22x', 'hunter22x'], ['암호는 Qwer1234! 입니다', 'Qwer1234'], ['pw abcd1234', 'abcd1234'], ['토큰은 abcdef0123456789 입니다', 'abcdef0123456789'], ['mysql -uroot -pS3cret db', 'S3cret'], ['APP_KEY: q9w8e7r6t5', 'q9w8e7r6t5'], ['run --token abcdefgh', 'abcdefgh'], ['run --password hunterxx', 'hunterxx'],
  ];
  cases.push([`노션 키는 ntn_${'a1B2'.repeat(11)} 입니다`, `ntn_${'a1B2'.repeat(11)}`], [`secret_${'x9Y8'.repeat(11)}`, `secret_${'x9Y8'.repeat(11)}`]); assert.equal(redact('[[PR 1 SSH 비밀번호|#1242]] 글').text, '[[PR 1 SSH 비밀번호|#1242]] 글', '노트 링크의 번호는 비밀번호가 아니다'); assert.equal(redact('[[세션 비밀번호|12-03]] 글').text, '[[세션 비밀번호|12-03]] 글'); assert.doesNotMatch(redact('비밀번호|#1242]]abcD!9').text, /abcD/);
  for (const [s, v] of cases) { const r = redact(s); assert.ok(!r.text.includes(v), s); assert.ok(r.hidden >= 1, s); assert.match(r.text, /\[가림/); }
  for (const s of ['password: string', 'token = process.env.TOKEN', '비밀번호는 화면에서 넣습니다', 'token: loadToken(file)', 'COLLECTOR_TOKEN 을 설정', 'secret: config.secret.value', '비밀번호 8자 이상', '암호는 AES-256-GCM 으로', '비밀번호는 SSH 로 바꾼다', '# pass 781', 'pass: 13/13', '토큰: 120k', '토큰: 306,483', 'CENTRAL_TOKEN=$TOKEN', 'accessKey: opts.accessKey', '비밀번호 변경 v3.140.0', '비밀번호: <비밀번호>', 'password: <your-pass1>', '토큰은 v2.827.0부터', '토큰은 120k(추정)', '토큰은 agent/tokens.js:45 에', '토큰\n\nv3.140.0', 'PASS=$PASS;', 'pw=$(openssl rand)', 'token: {{TOKEN}}']) assert.deepEqual(redact(s), { text: s, hidden: 0 });
  for (const [u, n] of [['a1', 400_000], ['a1,', 200_000], ['토큰은 ', 50_000], ['a b', 100_000], ['mysql ', 50_000], ['pw\n\n', 60_000], ['_', 200_000], ['https://a', 30_000]]) { linear('redact', (x) => redact(x), u, n); linear('redact 값', (x) => redact(`password: "${x}`), u, n); }
  for (const p of ['.env', 'a/.env.local', 'server/config/tls.key', 'x/id_ed25519', '.claude/settings.local.json', 'gcp-credentials.json', 'prod.env', '새 .env', 'auth-secret', 'secrets-key', 'initial-admin-password.txt', '_netrc', '.pgpass', 'kubeconfig', 'x.crt', 'q"uote.key', 'server/config/idrac.json', '.env.sh', 'config/아무이름.json', 'vcenters.json.bak', 'prod.env.bak', 'server.key.bak', 'tls.key~', 'id_rsa_work', 'a.tfvars', 'b.conf', 'c.sql', 'shadow', '접속정보.md', '비밀번호.md', 'passwords.md']) assert.ok(isSecretFile(p), p);
  const known = configNames(fs.readFileSync(path.join(ROOT, 'docs/CONFIG-FILES.md'), 'utf8')); for (const p of ['backup/vcenters.json', 'x/users.json', 'api-keys.json', '사본/collectors.json', 'ssh-keys.json', '사본/ipam-scan-history.json']) assert.ok(isSecretFile(p, known), p);
  for (const p of ['server/src/keyvault/index.js', 'docs/ENV.md', 'web/src/tokens.css', 'server/src/backup/service.js', 'package.json', 'web/public/special-tools.json', 'docs/design/a/Main.dc.html', 'docs/PASSWORD-ROTATION.md', 'x.js.bak']) assert.ok(!isSecretFile(p, known), p);
});

test('세션 — 시스템이 끼워 넣은 글은 빼고, 사용자의 말 · 고른 답은 남긴다', async (t) => {
  assert.equal(plainText('안녕<system-reminder>비밀 지시</system-reminder>하세요'), '안녕하세요');
  assert.equal(plainText([{ type: 'text', text: '글' }, { type: 'tool_result', content: '출력' }]), '글');
  const d = tmp(t); const at = (m) => `2026-12-27T01:${String(m).padStart(2, '0')}:00.000Z`;
  put(d, 's1.jsonl', [
    { type: 'user', timestamp: at(1), cwd: '/x/The.DVC', message: { content: '해줘. password: Vm!ware2026' } }, { type: 'user', isMeta: true, timestamp: at(1), message: { content: '끼운 글' } },
    { type: 'assistant', timestamp: at(2), message: { content: [{ type: 'text', text: '# 제목\n하겠습니다' }, { type: 'tool_use', name: 'Bash' }] } },
    { type: 'user', timestamp: at(3), toolUseResult: { answers: { '범위는?': '전체' } }, message: { content: [{ type: 'tool_result', content: 'x' }] } }, { type: 'assistant', isSidechain: true, timestamp: at(4), message: { content: '하위' } },
  ].map((x) => JSON.stringify(x)).concat('{깨진 줄').join('\n'));
  const s = await readTranscript(path.join(d, 's1.jsonl')); assert.equal(s.bad, 1); assert.deepEqual(s.talks.map((x) => x.who), ['사용자', 'Claude', '사용자']);
  const b = buildSessions({ local: [s] }); const note = [...b.notes].find(([k]) => k.startsWith('맥북/'))[1];
  assert.ok(!note.includes('Vm!ware2026')); assert.match(note, /\[가림\]/); assert.match(note, /고른 답: 전체/); assert.ok(!note.includes('끼운 글') && !note.includes('하위')); assert.match(note, /도구: Bash 1번/);
  // 로컬 기록이 지워진 다음 갱신 — 노트 파일은 main() 이 지울 대상에서 빼고, 목록에는 그대로 남는다.
  const later = buildSessions({ local: [], past: b.past }); assert.deepEqual(later.past, b.past); assert.match(later.notes.get('DVC 세션 목록.md'), /맥북 세션 1개/);
});

test('세션 — 제목(노트 이름)에 든 비밀도 가리고, 시각이 깨진 줄은 건너뛴다', async (t) => {
  const d = tmp(t); const at = '2026-12-27T01:00:00.000Z'; const ghp = `ghp_${'a1B2'.repeat(9)}`;
  put(d, 's1.jsonl', [{ type: 'user', timestamp: '깨진 시각', message: { content: '버릴 줄' } }, { type: 'user', timestamp: at, cwd: '/x/dvc', message: { content: `vCenter password: Vm!ware2026 로 접속 ${ghp}` } }].map((x) => JSON.stringify(x)).join('\n'));
  const s = await readTranscript(path.join(d, 's1.jsonl')); assert.deepEqual([s.bad, s.talks.length], [1, 1]);
  const c = { id: 'session_B', title: `API_KEY: q9w8e7r6t5 확인`, created: at, updated: '', status: 'BLOCKED', needs: '비밀번호: Qwer!234 확인', kind: 'DVC', more: false, reports: [{ at: '깨짐', text: 'x' }, { at, text: '끝' }] };
  const b = buildSessions({ local: [s], cloud: [c, { ...c, id: 'session_C', kind: '다른 일' }] }); const all = JSON.stringify([[...b.notes], b.past]);
  // 이름이 따로 있는 로컬 세션 · 사라진 세션과 제목이 같은 새 세션 · 말이 하나도 없는 기록
  const named = buildSessions({ local: [{ id: 'l1', title: 'password: Vm!ware2026', cwd: '/x', bad: 0, talks: [{ who: '사용자', at, text: '물음', tools: {} }] }, { id: 'l2', title: '빈 기록', cwd: '/x', bad: 0, talks: [] }] }); assert.ok(!JSON.stringify([...named.notes]).includes('Vm!ware2026')); assert.equal(named.stats.local, 1); assert.deepEqual(Object.keys(named.past), ['l1']);
  const gone = buildSessions({ cloud: [{ ...c, id: 'session_OLD', title: '같은 제목' }] }).past; const again = buildSessions({ cloud: [{ ...c, id: 'session_NEW', title: '같은 제목' }], past: gone }); assert.notEqual(again.past.session_NEW.files[0].toLowerCase(), gone.session_OLD.files[0].toLowerCase()); assert.equal(again.stats.cloud, 2);
  for (const v of ['Vm!ware2026', ghp, 'a1B2a1B2', 'q9w8e7r6t5', 'Qwer!234']) assert.ok(!all.includes(v), v); assert.ok(b.hidden >= 4);
});

test('세션 — 재료에서 사라진 세션도 노트와 목록에 남는다(실제 실행)', (t) => {
  const d = tmp(t); const out = path.join(d, 'out'); const run = (...a) => execFileSync(process.execPath, [path.join(ROOT, 'scripts/obsidian/sessions.mjs'), '--out', out, ...a], { encoding: 'utf8', stdio: 'pipe' });
  put(d, 'p/-x-dvc/s1.jsonl', JSON.stringify({ type: 'user', timestamp: '2026-12-27T01:00:00.000Z', cwd: '/x/the.dvc', message: { content: '물음' } })); put(d, 'p/-x-other/s2.jsonl', JSON.stringify({ type: 'user', timestamp: '2026-12-27T01:00:00.000Z', cwd: '/x/other', message: { content: '다른 일' } }));
  put(d, 'c.json', JSON.stringify([{ id: 'session_A', title: '가', created: '2026-12-01T00:00:00Z', updated: '2026-12-01T00:00:00Z', status: 'COMPLETED', needs: '', kind: 'DVC', more: false, reports: [{ at: '2026-12-01T00:00:00Z', text: '끝', err: false }] }]));
  run('--local', path.join(d, 'p'), '--cloud', path.join(d, 'c.json')); const mac = fs.readdirSync(path.join(out, '맥북')); assert.equal(mac.length, 1, '작업 폴더 이름이 맞는 세션만');
  fs.unlinkSync(path.join(d, 'p/-x-dvc/s1.jsonl')); run('--local', path.join(d, 'p'), '--cloud', path.join(d, 'c.json')); run('--local', path.join(d, 'p'), '--cloud', path.join(d, 'c.json'));
  assert.deepEqual(fs.readdirSync(path.join(out, '맥북')), mac);
  run('--local', path.join(d, 'p')); run('--local', path.join(d, 'p')); assert.equal(fs.readdirSync(path.join(out, '클라우드')).length, 1); assert.match(get(out, 'DVC 세션 목록.md'), /맥북 세션 1개[\s\S]*클라우드 세션 1개/);
  put(d, 'p/-x-other/s3.jsonl', JSON.stringify({ type: 'user', timestamp: '2026-12-27T01:00:00.000Z', cwd: '/x/notes', message: { content: 'the DVC 문서를 옵시디언에' } })); run('--local', path.join(d, 'p')); assert.equal(fs.readdirSync(path.join(out, '맥북')).length, 2, '폴더 이름이 달라도 the DVC 를 말한 세션은 담는다');
});

test('반영 전 작업 — 비밀 파일은 이름만, 고친 파일은 달라진 줄을 담는다', (t) => {
  const d = tmp(t); const git = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); put(d, 'a.js', 'const a = 1;\n'); git('add', '.'); git('commit', '-qm', '처음');
  // main 만 원격에 있다고 표시하고, 그 뒤의 커밋 · 보관 · 고친 것 · 새 파일을 하나씩 만든다 — 넷 모두에 비밀 파일을 섞는다.
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  put(d, 'b.js', '올리지 않은 커밋\n'); put(d, 'cfg/tls.key', '비밀열쇠1\n'); git('add', '.'); git('commit', '-qm', '둘째');
  put(d, 'a.js', '보관한 글\n'); put(d, 'cfg/tls.key', '비밀열쇠2\n'); git('stash', '-q');
  put(d, 'a.js', 'const a = 2;\n'); put(d, 'cfg/tls.key', '비밀열쇠3\n'); put(d, '.env', 'DB_HOST=비밀서버\n'); put(d, '새 글.md', '# 새 글\n본문'); put(d, 'c.txt', 'password: Vm!ware2026\n'); put(d, `ghp_${'a1B2'.repeat(9)}.md`, 'x'); git('add', `ghp_${'a1B2'.repeat(9)}.md`);
  const text = [...buildWip([readRepo(d)]).notes.values()].join('\n');
  for (const s of ['const a = 2;', '올리지 않은 커밋', '보관한 글', '# 새 글', '.env', 'cfg/tls.key', '[가림]']) assert.ok(text.includes(s), s);
  for (const s of ['비밀서버', '비밀열쇠', 'Vm!ware2026', 'a1B2a1B2']) assert.ok(!text.includes(s), s);
  assert.equal(git('status', '--porcelain').split('\n').filter(Boolean).length, 6, '작업 폴더를 바꾸지 않는다');
  // 따옴표가 든 비밀 파일 · 보관(-u)한 새 파일 · 큰 파일
  put(d, 'q"uote.key', '비밀열쇠4'); put(d, 'docs/CONFIG-FILES.md', '| `vcenters.json` |'); put(d, '사본/vcenters.json', '{"p":"비밀열쇠5"}'); git('stash', '-qu'); put(d, 'big.txt', 'x'.repeat(2_100_000)); put(d, 'q"uote.key', '비밀열쇠4');
  const t2 = [...buildWip([readRepo(d)]).notes.values()].join('\n'); assert.ok(!/비밀열쇠|비밀서버/.test(t2)); assert.ok(t2.includes('# 새 글'), '보관한 새 파일'); assert.match(t2, /big\.txt` \| 2,100,000 \| 커서/);
});

test('반영 전 작업 — 이름이 같은 폴더 둘은 노트도 둘이다', () => {
  const r = (dir) => ({ name: 'The.DVC', dir, branch: 'main', head: { hash: 'a', at: '2026-12-27', subject: 's' }, edited: [' M a'], files: [], diff: dir, commits: [], stash: [] });
  const { notes } = buildWip([r('/가/The.DVC'), r('/나/The.DVC')]); assert.equal(notes.size, 3); const all = [...notes.values()].join('\n'); assert.ok(all.includes('/가/The.DVC') && all.includes('/나/The.DVC'));
});

test('시한 — 넘기면 손자 프로세스까지 끝낸다', { skip: process.platform === 'win32' }, () => {
  const mark = `dvc-limit-${process.pid}-${Date.now()}`; const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/obsidian/limit.mjs'), '1', 'bash', '-c', `bash -c 'sleep 30; echo ${mark}' & wait`], { encoding: 'utf8' });
  assert.equal(r.status, 124); assert.ok(Date.now() - t0 < 15_000); assert.ok(!execFileSync('ps', ['-axo', 'args='], { encoding: 'utf8' }).split('\n').some((l) => l.includes(mark)));
  assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'scripts/obsidian/limit.mjs'), '20', 'bash', '-c', 'exit 4']).status, 4);
  const LIMIT = path.join(ROOT, 'scripts/obsidian/limit.mjs'); const left = (m) => execFileSync('ps', ['-axo', 'args='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(m) && !l.includes('limit.mjs')).length;
  // 끝내라는 신호를 듣지 않는 손자 — 직계 자식이 먼저 끝나도 남기지 않는다.
  const deaf = `${mark}-deaf`; assert.equal(spawnSync(process.execPath, [LIMIT, '1', 'bash', '-c', `bash -c 'trap "" TERM; while :; do sleep 1; done; echo ${deaf}' & wait`]).status, 124); assert.equal(left(deaf), 0);
  assert.equal(spawnSync(process.execPath, [LIMIT, '20', 'bash', '-c', 'kill -TERM $$']).status, 143, '신호로 죽은 명령');
  // 바깥에서 멈추라고 하면 손자까지 함께 끝난다(예약을 뗄 때 launchd 가 보내는 신호).
  const out = `${mark}-out`; const t1 = Date.now(); const s = spawnSync('bash', ['-c', `"$0" "$1" 60 bash -c "bash -c 'sleep 40; echo ${out}' & wait" & p=$!; sleep 1.5; kill -TERM $p; wait $p; echo "끝 $?"`, process.execPath, LIMIT], { encoding: 'utf8' }); assert.match(s.stdout, /끝 143/); assert.equal(left(out), 0); assert.ok(Date.now() - t1 < 20_000, '손자가 스스로 끝날 때까지 기다린 것이 아니다');
});

test('시안 초안 — 머지되지 않은 브랜치가 새로 만든 시안만, 가장 새로운 브랜치의 것으로 꺼낸다', async (t) => {
  const d = tmp(t); const src = path.join(d, 'src'); const repo = path.join(d, 'repo'); fs.mkdirSync(src); const git = (...a) => execFileSync('git', ['-C', src, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
  const commit = (m) => { git('add', '-A'); git('commit', '-q', '-m', m); };
  git('init', '-q', '-b', 'main'); put(src, 'docs/design/baremetal/support.js', '실행기'); put(src, 'docs/design/가/README.md', '1'); commit('a');
  git('checkout', '-q', '-b', 'old'); put(src, 'docs/design/나/A.dc.html', '옛 것'); put(src, 'docs/design/가/README.md', '고침'); put(src, 'docs/design/다/B.dc.html', 'B'); commit('b');
  git('checkout', '-q', '-b', 'new', 'main'); put(src, 'docs/design/나/A.dc.html', '새 것'); put(src, 'docs/design/홀로.md', '문서'); put(src, 'server/x.js', '코드'); fs.symlinkSync('/etc/passwd', path.join(src, 'docs/design/link.md')); commit('c');
  git('checkout', '-q', 'main'); put(src, 'docs/design/다/B.dc.html', 'B'); commit('d'); execFileSync('git', ['clone', '-q', src, repo]);
  const l = await findDrafts(repo, ['new', 'old', '없는 브랜치']); assert.deepEqual(l.map((x) => [x.path, x.branch]), [['docs/design/나/A.dc.html', 'new'], ['docs/design/홀로.md', 'new']]); assert.equal(topicOf('docs/design/홀로.md'), '홀로');
  put(d, 'b.txt', 'new\x1fx\nold\x1fy\n'); const run = () => execFileSync(process.execPath, [path.join(ROOT, 'scripts/obsidian/drafts.mjs'), '--repo', repo, '--branches', path.join(d, 'b.txt'), '--out', path.join(d, 'o')], { encoding: 'utf8' });
  assert.match(run(), /파일 2개.*새로 꺼냄 2 · 없어짐 0/); assert.equal(get(d, 'o/docs/design/나/A.dc.html'), '새 것'); assert.match(run(), /새로 꺼냄 0/); put(d, 'b.txt', 'old\x1fy\n'); assert.match(run(), /파일 1개.*새로 꺼냄 1 · 없어짐 1/); assert.equal(get(d, 'o/docs/design/나/A.dc.html'), '옛 것'); assert.ok(!fs.existsSync(path.join(d, 'o/docs/design/홀로.md')));
  // main 에 들어왔다가 지운 시안은 '아직 안 들어온 것' 이 아니다 · 파일이던 이름이 폴더가 되어도 꺼낸다 · 자리를 주지 않으면 아무 데도 쓰지 않는다.
  put(src, 'docs/design/다/B.dc.html', 'main 에서 고침'); commit('d2'); git('rm', '-q', 'docs/design/다/B.dc.html'); commit('e'); git('checkout', '-q', '-b', 'dir', 'main'); put(src, 'docs/design/홀로.md/C.md', 'C'); commit('f'); git('checkout', '-q', 'new'); execFileSync('git', ['-C', repo, 'fetch', '-q']);
  put(d, 'b.txt', 'new\x1fx\nold\x1fy\n'); run(); assert.ok(!fs.existsSync(path.join(d, 'o/docs/design/다/B.dc.html'))); assert.ok(fs.statSync(path.join(d, 'o/docs/design/홀로.md')).isFile()); put(d, 'b.txt', 'dir\x1fz\n'); assert.match(run(), /새로 꺼냄 1/); assert.equal(get(d, 'o/docs/design/홀로.md/C.md'), 'C'); put(d, 'b.txt', 'new\x1fx\n'); run(); assert.equal(get(d, 'o/docs/design/홀로.md'), '문서');
  // 지운 자리에 새 내용으로 다시 낸 것은 새 시안이다 · 받다가 끊기면 앞서 꺼낸 것과 목록이 그대로다 · 너무 커진 파일은 옛 사본도 치운다.
  git('checkout', '-q', '-b', 'again', 'main'); put(src, 'docs/design/다/B.dc.html', '새로 다시'); put(src, 'docs/design/큰.md', '작음'); commit('g'); git('checkout', '-q', 'new'); execFileSync('git', ['-C', repo, 'fetch', '-q']); put(d, 'b.txt', 'again\x1fx\n'); run(); assert.equal(get(d, 'o/docs/design/다/B.dc.html'), '새로 다시');
  git('checkout', '-q', 'again'); put(src, 'docs/design/큰.md', 'x'.repeat(5_000_001)); commit('h'); git('checkout', '-q', 'new'); execFileSync('git', ['-C', repo, 'fetch', '-q']); const list = () => JSON.parse(get(d, 'o/list.json')).map((x) => x.path); const oid = execFileSync('git', ['-C', repo, 'rev-parse', 'origin/again:docs/design/큰.md'], { encoding: 'utf8' }).trim();
  const obj = path.join(repo, '.git/objects', oid.slice(0, 2), oid.slice(2)); const packed = !fs.existsSync(obj); if (packed) { const packs = path.join(repo, '.git/objects/pack'); for (const f of fs.readdirSync(packs)) if (f.endsWith('.pack')) { fs.renameSync(path.join(packs, f), path.join(d, 'p.pack')); execFileSync('git', ['-C', repo, 'unpack-objects', '-q'], { input: fs.readFileSync(path.join(d, 'p.pack')) }); } }
  fs.renameSync(obj, `${obj}.off`); put(d, 'b.txt', 'again\x1fx\n'); const cut = spawnSync(process.execPath, [path.join(ROOT, 'scripts/obsidian/drafts.mjs'), '--repo', repo, '--branches', path.join(d, 'b.txt'), '--out', path.join(d, 'o')], { encoding: 'utf8' }); assert.notEqual(cut.status, 0); for (const f of list()) assert.ok(fs.existsSync(path.join(d, 'o', f)), f); assert.ok(list().includes('docs/design/큰.md')); fs.renameSync(`${obj}.off`, obj);
  run(); assert.deepEqual(list(), ['docs/design/다/B.dc.html']); assert.ok(!fs.existsSync(path.join(d, 'o/docs/design/큰.md')) && !fs.existsSync(path.join(d, 'o/.new')));
  const no = spawnSync(process.execPath, [path.join(ROOT, 'scripts/obsidian/drafts.mjs'), '--repo', repo, '--branches', path.join(d, 'b.txt')], { encoding: 'utf8', cwd: d }); assert.notEqual(no.status, 0); assert.match(no.stderr, /--out/); assert.ok(!fs.existsSync(path.join(d, 'docs')));
});

test('시안 폭 — 파일이 정한 미리보기 폭을 먼저 쓴다', () => {
  assert.equal(widthOf('Main.dc.html', '"$preview":{"width":1280}'), 1280); assert.equal(widthOf('Narrow.dc.html', ''), 400); assert.equal(widthOf('Main.dc.html', ''), 1440);
});

test('해설 노트 — 근거로 적은 소스가 있고 확인한 지문이 적혀 있다', () => {
  const dir = path.join(ROOT, 'docs/obsidian'); const ev = JSON.parse(fs.readFileSync(path.join(dir, 'evidence.json'), 'utf8'));
  const files = fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.md')); assert.ok(files.length >= 30);
  for (const f of files) { const { fm } = parseFrontmatter(fs.readFileSync(path.join(dir, f), 'utf8')); assert.ok(Array.isArray(fm.근거) && fm.근거.length, `${f}: 근거가 없습니다`); const own = ev[`docs/obsidian/${f.split(path.sep).join('/').normalize('NFC')}`] || {}; for (const e of fm.근거) { assert.ok(fs.existsSync(path.join(ROOT, e)), `${f}: 근거 파일이 없습니다 — ${e}`); assert.ok(own[e], `${f}: ${e} 의 지문이 없습니다(--write-evidence)`); } }
});
