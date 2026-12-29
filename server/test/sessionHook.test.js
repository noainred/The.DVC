// 클라우드 세션의 대화를 노션에 올리는 훅(scripts/obsidian/session-hook.mjs · docs/OBSIDIAN.md '세션 대화').
// 고정하는 것: 말을 잃지 않는다 · 두 번 쓰지 않는다 · 사람이 고친 쪽을 덮지 않는다 · 비밀과 이메일을 올리지 않는다 · 세션을 막지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connect } from '../../scripts/obsidian/notion.mjs';
import { readTranscript } from '../../scripts/obsidian/sessions.mjs';
import { cleanTalks, hintOf, hider, lockOn, mailOf, partsOf, planOf, pushSession, readTalks } from '../../scripts/obsidian/session-hook.mjs';
import { fakeNotion } from './_fakeNotion.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'); const DB = '0'.repeat(32); const HOOK = path.join(ROOT, 'scripts/obsidian/session-hook.mjs');
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dvc-hook-')); t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }); return d; };
const at = (m) => new Date(Date.UTC(2026, 11, 27, 1, m)).toISOString();
const say = (who, m, text, id = `${who}${m}`) => ({ id, who, at: at(m), text, tools: {} });
/** 물음 · 답 n 쌍. 말마다 번호가 있어 빠지거나 겹치면 드러난다. */
const chat = (n, from = 0, size = 0) => Array.from({ length: n * 2 }, (_, i) => { const k = from + i; return say(k % 2 ? 'Claude' : '사용자', k, `말${k}번 ${'가'.repeat(size)}`); });
const META = { session: 'session_A1234567', title: '제목', branch: 'claude/x', url: 'https://claude.ai/code/session_A1234567', account: 'aaaa1111' };
async function world(t, o) {
  const s = await fakeNotion({ rows: 100, ...o }); t.after(() => s.close()); const w = { s, state: {} };
  w.push = (talks, more = {}) => pushSession({ api: connect({ token: 'k'.repeat(30), base: s.base, gap: 0, timeout: 1000, retry: 10 }), db: DB, talks: cleanTalks(talks, hider()), meta: META, state: w.state, max: 1000, ...more });
  w.pages = (id = META.session) => [...s.pages.values()].filter((p) => !p.trash && p.props.세션.rich_text[0].text.content === id).sort((a, b) => a.props.차례.number - b.props.차례.number);
  w.text = (p) => p.md.map((x) => x.md).join('\n'); w.nums = () => w.pages().flatMap((p) => [...w.text(p).matchAll(/말(\d+)번/g)].map((m) => Number(m[1])));
  return w;
}
const upto = (n) => Array.from({ length: n }, (_, i) => i);

test('올리기 — 말이 늘면 마지막 쪽만 다시 쓰고, 같은 대화는 다시 쓰지 않는다', async (t) => {
  const w = await world(t); let r = await w.push(chat(8, 0, 60)); assert.ok(r.made >= 3); assert.deepEqual(w.nums(), upto(16)); const n = w.pages().length;
  assert.deepEqual(w.pages().map((p) => p.props.차례.number), upto(n).map((x) => x + 1)); const p = w.pages()[0].props;
  assert.equal(p.이름.title[0].text.content, '제목'); assert.equal(w.pages()[1].props.이름.title[0].text.content, '제목 (2)'); assert.equal(p.계정.select.name, '계정 1'); assert.equal(p.링크.url, META.url); assert.equal(p.시작.date.start, at(0)); assert.ok(p['사용자 말'].number >= 1);
  const calls = w.s.count(/PATCH/); r = await w.push(chat(8, 0, 60)); assert.deepEqual([r.made, r.wrote, r.same], [0, 0, n]); assert.equal(w.s.count(/PATCH/), calls);
  const first = w.s.pages.get(w.pages()[0].id).md; r = await w.push(chat(9, 0, 60)); assert.ok(r.wrote <= 2 && r.same >= n - 1, JSON.stringify(r)); assert.deepEqual(w.nums(), upto(18)); assert.equal(w.s.pages.get(w.pages()[0].id).md, first, '앞쪽은 건드리지 않는다');
});

test('올리기 — 컨테이너가 바뀌어 기억이 없어도 같은 쪽에 잇고, 앞이 사라진 기록으로 덮지 않는다', async (t) => {
  const w = await world(t); const all = chat(12, 0, 60); await w.push(all.slice(0, 12)); const n = w.pages().length;
  w.state = {}; await w.push(all.slice(0, 14)); assert.deepEqual(w.nums(), upto(14)); assert.ok(w.pages().length <= n + 1);
  // 새 컨테이너의 기록에는 뒤쪽 말만 있다 — 앞의 쪽은 그대로, 새 말은 뒤에.
  const missing = () => upto(24).filter((x) => !w.nums().includes(x)); w.state = {}; const r = await w.push(all.slice(9, 18)); assert.ok(r.frozen >= 1); assert.deepEqual(missing(), upto(24).slice(18)); assert.deepEqual(w.pages().map((p) => p.props.차례.number), upto(w.pages().length).map((x) => x + 1));
  await w.push(all.slice(9, 24)); assert.deepEqual(w.nums(), upto(24));
  // 끝이 빠진 옛 기록 · 가운데가 빠진 기록이 와도 줄이지 않고, 두 번 넣지도 않는다.
  w.state = {}; await w.push(all.slice(0, 6)); assert.deepEqual(w.nums(), upto(24)); w.state = {}; await w.push([...all.filter((x, i) => i % 5), ...chat(3, 24, 60)]); assert.deepEqual(w.nums(), upto(30));
});

test('올리기 — 같은 세션 번호로 다른 기록이 끼어들어도 어느 쪽의 말도 잃지 않는다', async (t) => {
  const w = await world(t); const all = chat(4); const other = [say('사용자', 3, '말106번', 'x1'), say('Claude', 3, '말107번', 'x2')];
  await w.push(all.slice(0, 3)); await w.push(other); await w.push(all); await w.push([...other, say('사용자', 30, '말108번', 'x3')]); assert.deepEqual(w.nums().sort((a, b) => a - b), [...upto(8), 106, 107, 108]);
});

test('올리기 — 사람이 고친 쪽은 덮지 않고 뒤에 잇는다 · 휴지통에 넣은 쪽은 되살리지 않는다', async (t) => {
  const w = await world(t); await w.push(chat(4)); const [p] = w.pages(); p.by = 'human'; p.md = [{ md: '사람이 고친 글' }];
  let r = await w.push(chat(6)); assert.deepEqual([r.made, r.frozen], [1, 1]); assert.equal(w.text(p), '사람이 고친 글'); assert.deepEqual(w.nums(), [8, 9, 10, 11]); r = await w.push(chat(7)); assert.equal(r.made, 0); assert.deepEqual(w.nums(), [8, 9, 10, 11, 12, 13]);
  w.pages()[1].trash = true; r = await w.push(chat(8)); assert.deepEqual(w.nums(), [14, 15]);
  // 살펴본 뒤 쓰기 직전에 고친 것도 지킨다.
  const w2 = await world(t); await w2.push(chat(2)); const [q] = w2.pages(); w2.s.fail = (c) => { if (c.method === 'GET' && c.url.startsWith('/v1/pages/')) q.by = 'human'; }; await assert.rejects(w2.push(chat(3)), (e) => e.stop === true); assert.ok(!w2.text(q).includes('말5번'));
});

test('올리기 — 답을 잃어도 쪽이 둘이 되거나 글이 두 번 들지 않는다', async (t) => {
  for (const kind of ['late', 'cut', 'task']) {
    const w = await world(t); const hit = new Set(); w.s.fail = (c) => { const k = `${c.method} ${c.url.replace(/[0-9a-f-]{32,36}/, 'ID')} ${c.body.type || ''}${c.body.properties ? 'p' : ''}`; if (/query|users/.test(k) || (kind === 'task' && c.method === 'GET') || hit.has(k)) return undefined; hit.add(k); return kind; };
    await w.push(chat(6, 0, 60)); assert.deepEqual(w.nums(), upto(12), kind); assert.ok(hit.size >= 3, kind); const n = w.pages().length; await w.push(chat(6, 0, 60)); assert.equal(w.pages().length, n);
  }
  // 여러 조각으로 나뉜 쪽의 가운데 조각에서 답을 잃는다 — 그 쪽을 처음부터 다시 쓴다.
  const w = await world(t, { max: 1500 }); let n = 0; w.s.fail = (c) => (c.body.type === 'insert_content' && (n += 1) === 2 ? 'late' : undefined); await w.push(chat(6, 0, 200), { max: 1e6 }); assert.ok(n > 2); assert.equal(w.pages().length, 1); assert.deepEqual(w.nums(), upto(12));
  // 만든 줄이 목록에 아직 나오지 않는다 — 이 컨테이너의 기억으로 안다.
  const v = await world(t); await v.push(chat(2)); v.s.lag = new Set(v.s.pages.keys()); await v.push(chat(3)); v.s.lag = null; assert.equal(v.pages().length, 1); assert.deepEqual(v.nums(), upto(6));
});

test('올리기 — 쓰다가 멈춘 쪽은 다음에 다시 쓰고, 노션이 받지 않는 글은 원문 그대로 넣는다', async (t) => {
  const w = await world(t); let n = 0; w.s.fail = (c) => (/markdown/.test(c.url) && (n += 1) === 2 ? { status: 401, body: { object: 'error', status: 401, code: 'unauthorized', message: 'x' } } : undefined);
  await assert.rejects(w.push(chat(8, 0, 60)), (e) => e.status === 401); w.s.fail = () => undefined; w.state = {}; await w.push(chat(8, 0, 60)); assert.deepEqual(w.nums(), upto(16)); assert.equal(new Set(w.pages().map((p) => p.props.차례.number)).size, w.pages().length);
  const v = await world(t); await v.push([say('사용자', 0, '말0번'), say('Claude', 1, '받지않는글 말1번'), say('사용자', 2, '말2번')]); assert.deepEqual(v.nums(), upto(3));
});

test('올리기 — 쪽의 크기가 바뀌어 남은 쪽은 치우고, 줄이 많아도 끝까지 읽는다', async (t) => {
  const w = await world(t, { rows: 2 }); await w.push(chat(10, 0, 60)); assert.ok(w.pages().length > 4); await w.push(chat(10, 0, 60), { max: 1e6 }); assert.equal(w.pages().length, 1); assert.deepEqual(w.nums(), upto(20)); await w.push(chat(11, 0, 60), { max: 1e6 }); assert.equal(w.pages().length, 1);
  const v = await world(t, { rows: 2 }); await v.push(chat(10, 0, 60)); const n = v.pages().length; v.state = {}; await v.push(chat(10, 0, 60)); assert.equal(v.pages().length, n); assert.deepEqual(v.nums(), upto(20));
});

test('올리기 — 쪽을 줄여 쓰다 멈추면 옛 말까지 적어 두고, 치우려던 쪽을 사람이 고치면 치우지 않는다', async (t) => {
  const w = await world(t); const all = chat(8, 0, 60); await w.push(all, { max: 1e6 }); const head = w.pages()[0].id; w.s.fail = (c) => (/markdown/.test(c.url) && c.url.includes(head) ? { status: 401, body: { object: 'error', status: 401, code: 'unauthorized', message: 'x' } } : undefined);
  await assert.rejects(w.push(all)); const at0 = JSON.parse(w.pages()[0].props.자리.rich_text.map((x) => x.text.content).join('')); assert.equal(at0.busy, 1); assert.equal(at0.ids.split(' ').length, 16); w.s.fail = () => undefined; await w.push(all); assert.deepEqual(w.nums(), upto(16));
  const last = w.pages().at(-1); w.s.fail = (c) => { if (c.method === 'GET' && c.url.includes(last.id)) last.by = 'human'; }; await assert.rejects(w.push(all, { max: 1e6 }), (e) => e.stop === true); assert.ok(!last.trash);
});

test('계정 — 처음 보는 계정에 번호를 주고, 노션에서 바꾼 이름을 따른다', async (t) => {
  const w = await world(t); const go = (session, account) => w.push(chat(1), { meta: { ...META, session, account }, state: {} }); const name = (id) => w.pages(id)[0].props.계정?.select.name;
  await go('session_1', 'a'); await go('session_2', 'b'); await go('session_3', 'a'); assert.deepEqual(['session_1', 'session_2', 'session_3'].map(name), ['계정 1', '계정 2', '계정 1']);
  for (const p of w.s.pages.values()) if (p.props['계정 ID'].rich_text[0].text.content === 'b') p.props.계정 = { select: { name: '회사 계정' } };
  await go('session_4', 'b'); await go('session_5', 'c'); await go('session_6', ''); assert.deepEqual(['session_4', 'session_5', 'session_6'].map(name), ['회사 계정', '계정 3', undefined]);
});

test('계정 — 로그인한 이메일로 적고, 번호로 붙였던 쪽도 글은 다시 쓰지 않고 이름만 바꾼다', async (t) => {
  const w = await world(t); const l = chat(8, 0, 300); await w.push(l); const p = w.pages(); assert.ok(p.length > 2); const names = () => w.pages().map((x) => x.props.계정?.select.name); assert.deepEqual([...new Set(names())], ['계정 1']);
  p[1].by = 'human'; w.state.label = '계정 1'; const meta = { ...META, email: 'me@example.com' }; const n = w.s.calls.length; await w.push(l, { meta });
  assert.deepEqual(names(), p.map((_, i) => (i === 1 ? '계정 1' : 'me@example.com')), '사람이 고친 쪽은 두고 본다'); assert.ok(!w.s.calls.slice(n).some((c) => c.method === 'PATCH' && c.url.endsWith('/markdown'))); assert.deepEqual(w.nums(), upto(16));
  const m = w.s.calls.length; await w.push(l, { meta }); assert.ok(!w.s.calls.slice(m).some((c) => c.method === 'PATCH'), '바꾼 뒤에는 더 쓰지 않는다');
  // 새 쪽 · 다른 세션 · 처음 보는 계정도 이메일이다. 노션에서 사람이 붙인 이름은 이메일보다 앞선다.
  await w.push([...l, ...chat(4, 16, 300)], { meta }); assert.equal(names().at(-1), 'me@example.com'); const go = async (session, account, email) => { await w.push(chat(1), { meta: { ...META, session, account, email }, state: {} }); return w.pages(session)[0].props.계정?.select.name; };
  assert.deepEqual([await go('session_2', META.account, 'me@example.com'), await go('session_3', 'b', 'b@example.com'), await go('session_4', '', 'c@example.com')], ['me@example.com', 'b@example.com', 'c@example.com']);
  for (const x of w.pages('session_3')) x.props.계정 = { select: { name: '회사 계정' } }; assert.equal(await go('session_5', 'b', 'b@example.com'), '회사 계정');
  // 노션의 선택지에는 쉼표를 쓸 수 없고 100자까지다. 이메일의 꼴이 아니면 쓰지 않는다.
  assert.equal(mailOf(`me@${'a'.repeat(100)}.com`), ''); assert.deepEqual(['me@example.com', 'a,b@example.com', 'a b@example.com', '이름', '', undefined].map(mailOf), ['me@example.com', '', '', '', '', '']);
});

test('계정 — 이름을 못 바꿔도 말은 다 올라가고, 그사이 사람이 고친 쪽 · 사람이 붙인 이름은 두고 본다', async (t) => {
  const meta = { ...META, email: 'me@example.com' }; const l = chat(8, 0, 300); const more = [...l, ...chat(4, 16, 300)]; const naming = (c) => c.method === 'PATCH' && c.body.properties?.계정; const no = { status: 400, body: { object: 'error', status: 400, code: 'validation_error', message: 'x' } };
  const w = await world(t); await w.push(l); const names = () => w.pages().map((x) => x.props.계정?.select.name); const old = w.pages().length;
  w.s.fail = (c) => (naming(c) ? no : undefined); const a = await w.push(more, { meta }); assert.deepEqual(w.nums(), upto(24)); assert.equal(a.unnamed, 3, '셋이 안 되면 그만 묻는다'); assert.equal(a.why.length > 0, true); assert.equal(names().filter((x) => x === '계정 1').length, old);
  // 이름을 정하는 동안 사람이 고친 쪽 — 쓰기 직전에 다시 보고 두고 본다. 휴지통에 넣은 쪽도 같다.
  const [p1, p2, p3] = w.pages().slice(1); p3.props.계정 = { select: { name: '보관' } }; let hit = 0; w.s.fail = (c) => { if (c.body.filter?.property === '계정 ID') { hit += 1; p1.by = 'human'; p2.trash = true; } };
  const b = await w.push(more, { meta }); assert.equal(hit, 1); assert.equal(b.unnamed, 2); assert.deepEqual([p1.by, p1.props.계정.select.name, p2.props.계정.select.name, p3.props.계정.select.name], ['human', '계정 1', '계정 1', '보관']); assert.deepEqual(names().filter((x) => x !== 'me@example.com'), ['계정 1', '보관']);
  assert.equal((await w.push(more, { meta })).unnamed, 0, '사람이 고친 쪽을 답변마다 다시 건드리지 않는다');
});

test('계정 — 이름은 대화를 다 올린 뒤에 한 번에 20쪽까지 바꾸고, 늘 안 되는 쪽이 나머지를 막지 않는다', async (t) => {
  const meta = { ...META, email: 'me@example.com' }; const w = await world(t); const l = chat(13, 0, 400); await w.push(l); const p = w.pages(); assert.equal(p.length, 26); const left = () => w.pages().filter((x) => x.props.계정.select.name === '계정 1').length;
  const naming = (c) => c.method === 'PATCH' && !!c.body.properties?.계정; const bad = new Set(p.slice(0, 3).map((x) => x.id)); let kept; const was = []; w.s.fail = (c) => (naming(c) && was.push(kept) && bad.has(c.url.split('/').pop()) ? { status: 400, body: { object: 'error', status: 400, code: 'validation_error', message: 'x' } } : undefined);
  const more = [...l, ...chat(1, 26, 400)]; let at; const from = w.s.calls.length; assert.equal((await w.push(more, { meta, done: () => { at = w.s.calls.length; }, save: () => { kept = w.state.turn; } })).unnamed, 3); assert.deepEqual(was, [1, 1, 1], '시작할 쪽을 쓰기 전에 적는다 — 시한에 걸려도 다음에는 다른 쪽부터'); assert.equal(left(), p.length); const calls = w.s.calls.slice(from); assert.ok(calls.slice(0, at - from).every((c) => !naming(c)) && calls.slice(at - from).every((c) => !/markdown/.test(c.url)), '글이 먼저다');
  await w.push(more, { meta }); assert.equal(left(), p.length - 18, '앞의 둘은 안 되고, 스무 쪽까지만'); const r = await w.push(more, { meta }); assert.deepEqual([left(), r.unnamed], [3, 3]); let none = 0; await w.push([], { meta, done: () => { none += 1; } }); assert.equal(none, 1);
});

test('계정 — 옛 번호 · 옛 이메일 · 빈 칸 · 한 쪽에만 붙인 이름에 걸리지 않고, 선택지의 이름을 바꾼 것은 따른다', async (t) => {
  const make = async (had, email = 'me@example.com') => { const w = await world(t); for (const [i, name] of had.entries()) { await w.push(chat(1), { meta: { ...META, session: `session_o${i}` }, state: {} }); w.pages(`session_o${i}`)[0].props.계정 = { select: name ? { name } : null }; } await w.push(chat(1), { meta: { ...META, session: 'session_new', email }, state: {} }); return w.pages('session_new')[0].props.계정.select.name; };
  const E = 'me@example.com'; assert.deepEqual(await Promise.all([['계정 1', '회사 계정', '회사 계정'], ['회사 계정', '회사 계정', '계정 1'], ['옛 이름', '회사 계정'], ['계정 1', '계정 1', '보관'], ['old@example.com', 'old@example.com', '보관'], ['계정 1', 'old@example.com'], [''], ['', '계정 1'], [E, '보관'], ['보관', E, '계정 1'], ['회사 계정', '회사 계정', E], ['보관', E, E]].map((x) => make(x))), ['회사 계정', '회사 계정', '회사 계정', E, E, E, E, E, E, E, '회사 계정', E]);
  // 올리는 사이에 노션에서 이름을 바꿨다 — 뒤의 쪽도 그 이름이고, 이메일이 되살아나지 않는다.
  const w = await world(t); let n = 0; w.s.fail = (c) => { if (c.method === 'POST' && c.url === '/v1/pages' && (n += 1) === 4) for (const p of w.s.pages.values()) p.props.계정 = { select: { name: '회사 계정' } }; }; await w.push(chat(4, 0, 400), { meta: { ...META, email: E } }); assert.deepEqual(w.pages().map((x) => x.props.계정.select.name), ['회사 계정', '회사 계정', '회사 계정', E, '회사 계정', '회사 계정', '회사 계정', '회사 계정']);
  // 이메일을 모르는 환경도 한 쪽에만 붙인 이름을 따르지 않는다.
  assert.deepEqual(await Promise.all([['계정 1', '계정 1', '보관'], ['계정 1', '회사 계정', '회사 계정'], ['회사 계정']].map((x) => make(x, ''))), ['계정 1', '회사 계정', '회사 계정']);
  // 그 환경에서 목록이 늦고 그사이 새 계정이 끼어들어도 한 세션의 번호가 갈리지 않는다.
  const v = await world(t); await v.push(chat(1)); v.s.lag = new Set(v.s.pages.keys()); await v.push(chat(1), { meta: { ...META, session: 'session_b', account: 'bbbb2222' }, state: {} }); await v.push(chat(4, 0, 400)); assert.ok(v.pages().length > 2); assert.deepEqual([...new Set(v.pages().map((x) => x.props.계정.select.name))], ['계정 1']);
});

test('대화 읽기 — 일하는 중에 보낸 말을 담고, 알림 · 하위 에이전트의 보고는 담지 않는다', async (t) => {
  const f = path.join(tmp(t), 's.jsonl'); const q = (m, prompt, kind) => ({ type: 'attachment', timestamp: at(m), attachment: { type: 'queued_command', prompt, origin: { kind } } });
  fs.writeFileSync(f, [
    { type: 'user', timestamp: at(0), gitBranch: 'claude/x', message: { content: [{ type: 'text', text: '시작' }, { type: 'image' }] } }, { type: 'assistant', timestamp: at(1), message: { content: [{ type: 'text', text: '답 하나' }] } },
    q(2, '중간에 보낸 말', 'human'), q(3, '<task-notification>알림</task-notification>', 'task-notification'), q(3, '에이전트의 보고', 'peer'), { type: 'assistant', timestamp: at(4), message: { content: [{ type: 'text', text: '답 둘' }] } },
    { type: 'assistant', timestamp: at(5), message: { content: [{ type: 'text', text: '이어진 답' }] } }, { type: 'user', timestamp: at(6), message: { content: '<task-notification>끝</task-notification>' } }, { type: 'assistant', timestamp: at(7), message: { content: [{ type: 'text', text: '알림 뒤의 답' }] } },
    { type: 'attachment', timestamp: at(8), attachment: { type: 'task_reminder', prompt: '도구' } }, q(9, [{ type: 'image' }], 'human'),
  ].map((x) => JSON.stringify(x)).join('\n'));
  const g = path.join(path.dirname(f), 'g.jsonl'); fs.writeFileSync(g, [{ ...q(1, '같은 말', 'human'), uuid: 'a' }, { type: 'user', uuid: 'b', timestamp: at(2), message: { content: '같은 말' } }].map((x, i) => JSON.stringify(i ? x : { ...x, attachment: { ...x.attachment, source_uuid: 'b' } })).join('\n')); const two = (await readTranscript(g)).talks; assert.equal(two[0].id, two[1].id, '중간에 보낸 말의 번호는 서버 기록의 번호와 같다');
  const s = await readTranscript(f); assert.equal(s.branch, 'claude/x'); assert.deepEqual(s.talks.map((x) => [x.who, x.text]), [['사용자', '시작\n\n(그림 1장)'], ['Claude', '답 하나'], ['사용자', '중간에 보낸 말'], ['Claude', '답 둘\n\n이어진 답'], ['Claude', '알림 뒤의 답'], ['사용자', '(그림 1장)']]);
});

test('마지막 답이 기록 파일에 늦게 들어와도 올리고, 다음에 진짜로 바꾼다', async (t) => {
  let n = 0; const row = (type, m, text) => `${JSON.stringify({ uuid: `00000000-0000-${String(n += 1).padStart(4, '0')}`, type, timestamp: at(m), message: { content: [{ type: 'text', text }] } })}\n`;
  const start = async () => { const f = path.join(tmp(t), 's.jsonl'); fs.writeFileSync(f, row('user', 0, '말0번')); const w = await world(t); return { f, w, go: async (x) => w.push((await readTalks(f, x, { wait: 50 })).talks), add: (...x) => fs.appendFileSync(f, row(...x)) }; };
  const a = await start(); await a.go('\n말1번 끝\n둘째 줄'); assert.deepEqual(a.w.nums(), [0, 1]); a.add('assistant', 1, '말1번 끝\n둘째 줄'); a.add('user', 2, '말2번'); await a.go(''); assert.deepEqual(a.w.nums(), [0, 1, 2]); assert.equal(a.w.pages().length, 1);
  setTimeout(() => a.add('assistant', 3, '말3번'), 100); const s = await readTalks(a.f, '말3번', { wait: 5000 }); assert.equal(s.talks.length, 4); assert.ok(!s.talks.at(-1).id.startsWith('L'));
  // 끝내 기록에 들어오지 않은 답을 잃지 않는다. 같은 답으로 두 번 불러도 한 번만 든다.
  const b = await start(); await b.go('말1번'); await b.go('말1번'); assert.deepEqual(b.w.nums(), [0, 1]); b.add('user', 5, '말2번'); await b.go(''); assert.deepEqual(b.w.nums(), [0, 1, 2]);
  // 사람이 고친 쪽에 든 답은 진짜가 들어와도 새 쪽에 또 넣지 않는다.
  const c = await start(); await c.go('말1번'); c.w.pages()[0].by = 'human'; c.add('assistant', 1, '말1번'); c.add('user', 2, '말2번'); await c.go(''); assert.deepEqual(c.w.nums(), [0, 1, 2]);
  // 늦은 답을 올린 뒤에 그 앞의 진행 글이 기록에 들어와도 같은 답으로 안다.
  const k = await start(); await k.go('말1번 끝'); k.add('assistant', 1, '말101번'); k.add('assistant', 2, '말102번'); k.add('assistant', 3, '말1번 끝'); k.add('user', 4, '말2번'); await k.go(''); assert.deepEqual(k.w.nums(), [0, 101, 102, 1, 2]); assert.equal(k.w.pages().length, 1);
  // 꼬리표가 든 답 · 여러 줄로 나뉜 답도 알아본다(기다리지 않고, 두 번 넣지 않는다).
  const d = await start(); d.add('assistant', 1, '<command-name>/x</command-name> 말1번'); assert.equal((await readTalks(d.f, '<command-name>/x</command-name> 말1번', { wait: 0 })).talks.length, 2); d.add('assistant', 2, '말2번'); assert.equal((await readTalks(d.f, '앞 조각\n\n말2번', { wait: 0 })).talks.length, 3);
  // 앞의 답과 글이 같으면 옛 답을 새 답으로 잘못 보지 않는다 — 다만 훅이 늦게 돌아 다음 물음이 먼저 들어온 것이면 기다리지 않는다.
  const e = await start(); e.add('assistant', 1, '완료했습니다.'); e.add('user', 2, '말2번'); assert.equal((await readTalks(e.f, '완료했습니다.', { wait: 0 })).talks.length, 4); assert.equal((await readTalks(e.f, '완료했습니다.', { wait: 0, since: Date.parse(at(1)) + 500 })).talks.length, 3);
  // 늦은 답이 기록에서 여러 줄로 나뉘어 들어와도 한 번만 든다. 글이 같은 옛 답 때문에 새 답을 잃지도 않는다.
  const g = await start(); await g.go('말1번\n\n말2번'); g.add('assistant', 1, '말1번'); g.add('assistant', 1, '말2번'); g.add('user', 3, '말3번'); await g.go(''); assert.deepEqual(g.w.nums(), [0, 1, 2, 3]);
  const h = await start(); h.add('assistant', 1, '말1번'); h.add('user', 2, '말2번'); await h.go('말1번'); assert.deepEqual(h.w.nums(), [0, 1, 2, 1]); h.w.state = {}; await h.go(''); assert.deepEqual(h.w.nums(), [0, 1, 2, 1], '기록에 아직 없는 답을 옛 답으로 여겨 지우지 않는다');
  const m = await start(); await m.go('말1번'); m.add('user', 2, '말2번'); m.add('assistant', 3, '말1번'); await m.go(''); assert.deepEqual(m.w.nums(), [0, 1, 2, 1], '다른 차례의 같은 답으로 여기지 않는다');
});

test('가리기 — 비밀과 이메일은 올라가지 않는다 · 말 하나가 뒤의 말을 삼키지 않는다', () => {
  const hide = hider('me.x+1@example.com'); const c = cleanTalks([say('사용자', 5, 'password: Vm!ware2026 · Me.X+1@Example.com'), say('Claude', 6, '```\n닫지 않은 상자'), say('사용자', 7, '주석 <!-- 보여야 하는 글 --> 끝'), say('Claude', 8, '`<!-- 코드 -->`')], hide); const [p] = partsOf(c);
  assert.ok(!/ware2026|example/i.test(p.md)); assert.match(p.md, /\[가림: 이메일\\?\]/); assert.equal(p.md.match(/^## /gm).length, 1); assert.equal(p.md.match(/^```/gm).length, 2, '상자를 닫는다'); assert.match(p.md, /\\<!-- 보여야 하는 글/); assert.match(p.md, /`<!-- 코드 -->`/);
  assert.equal(hide('me.x+1@example.com/fix'), '[가림: 이메일]/fix'); assert.equal(hider('')('a@b.c'), 'a@b.c');
});

test('판정 — 쓰다가 멈춘 쪽은 믿지 않는다', () => {
  const l = cleanTalks(chat(3)); const ids = l.map((x) => x.id); const row = (o) => ({ id: 'p', no: 1, ids: [], busy: false, ...o }); const plan = (talks, r) => planOf(talks, [row(r)], () => !r.human);
  let r = plan(l, { ids: ids.slice(0, 4), busy: true }); assert.deepEqual([r.frozen.length, r.parts.length, r.parts[0].row.id], [0, 1, 'p'], '말이 다 있으면 다시 쓴다');
  r = plan(l.slice(2), { ids: ids.slice(0, 4), busy: true }); assert.deepEqual([r.frozen.length, r.parts.flatMap((p) => p.ids).length], [1, 4], '무엇이 들었는지 모르니 겹치더라도 다시 올린다');
  r = plan(l.slice(2), { ids: ids.slice(0, 4) }); assert.deepEqual(r.parts.flatMap((p) => p.ids), ids.slice(4));
  r = plan(l, { ids: ids.slice(2, 4), human: true }); assert.deepEqual(r.parts.map((p) => p.ids), [ids.slice(0, 2), ids.slice(4)], '덮지 않을 쪽의 앞뒤 말을 한 쪽에 섞지 않는다');
  const same = cleanTalks([say('Claude', 1, '완료했습니다.'), say('사용자', 2, '말'), say('Claude', 3, '완료했습니다.')]); r = plan(same, { ids: [same[1].id, same[2].keys[0][0]], human: true }); assert.deepEqual(r.parts.flatMap((p) => p.ids), [same[0].id], '글이 같은 답은 앞말로 가린다');
  r = plan(same.slice(0, 2), { ids: [same[0].keys[0][0]] }); assert.equal(r.parts[0].row?.id, 'p', '늦은 답으로 시작한 쪽도 이어 쓴다'); r = plan(l, { ids: [] }); assert.deepEqual([r.frozen.length, r.spare.length], [1, 0], '무엇이 들었는지 적히지 않은 쪽은 덮지도 치우지도 않는다');
});

const stop = (test) => (c) => (test(c) ? { status: 401, body: { object: 'error', status: 401, code: 'unauthorized', message: 'x' } } : undefined); const every = (w, n) => assert.deepEqual([...new Set(w.nums())].sort((a, b) => a - b), upto(n));

test('올리기 — 어디서 멈춰도 이미 올린 말이 사라지지 않는다', async (t) => {
  // 남은 쪽을 치우고 기억에 적기 전에 멈춘다 — 우리가 치운 쪽을 사람이 버린 것으로 보지 않는다.
  const a = await world(t); await a.push(chat(8, 0, 60)); assert.ok(a.pages().length > 1); let saved = null; a.s.fail = (c) => { if (c.body.in_trash) saved = structuredClone(a.state); }; await a.push(chat(8, 0, 60), { max: 1e6 }); assert.ok(saved); a.state = saved; await a.push(chat(8, 0, 60)); every(a, 16);
  // 두 번 이어 멈춘다 — 이미 '쓰는 중' 인 쪽에도 새로 들어갈 말을 적는다.
  const b = await world(t); const all = chat(5); await b.push(all.slice(0, 4)); b.s.fail = stop((c) => /markdown/.test(c.url)); await assert.rejects(b.push(all.slice(0, 6))); let wrote = false; b.s.fail = stop((c) => { if (/markdown/.test(c.url)) wrote = true; return wrote && !/markdown/.test(c.url) && c.method === 'PATCH'; }); await assert.rejects(b.push(all)); b.s.fail = () => undefined; b.state = {}; await b.push(all.slice(0, 6)); every(b, 10);
  // 앞쪽이 줄어 말이 다음 쪽으로 넘어갈 때는 받는 쪽부터 쓴다.
  const c = await world(t); await c.push(all, { max: 1e6 }); c.s.fail = stop((x) => x.method === 'POST' && x.url === '/v1/pages'); await assert.rejects(c.push(all, { max: 200 })); every(c, 10);
  c.s.fail = () => undefined; await c.push(all, { max: 200 }); every(c, 10); assert.ok(c.pages().length > 2); await c.push(all, { max: 1e6 }); assert.equal(c.pages().length, 1); every(c, 10);
  // 기억이 옛 꼴이어도 멈추지 않는다.
  c.state = { rows: [{ id: 'f'.repeat(32), no: 9 }] }; await c.push(all, { max: 1e6 }); every(c, 10);
});

test('올리기 — 말이 가운데에 끼어들어도(진행 글을 담지 않던 옛 판이 올린 대화) 쪽의 차례가 대화의 차례이고, 낱개 쪽이 쏟아지지 않는다', async (t) => {
  const old = chat(12, 0, 60); const all = old.flatMap((x, i) => [x, say('Claude', i, `말${100 + i}번 진행`, `p${i}`)]); const want = upto(24).flatMap((i) => [i, 100 + i]); const sorted = (l) => [...l].sort((a, b) => a - b); const size = (p) => JSON.parse(p.props.자리.rich_text.map((x) => x.text.content).join('')).ids.split(' ').length;
  const a = await world(t); await a.push(old); const ids = a.pages().map((p) => p.id); await a.push(all); assert.deepEqual(a.nums(), want); assert.deepEqual(a.pages().slice(0, ids.length).map((p) => p.id), ids, '있던 쪽을 버리지 않는다'); const r = await a.push(all); assert.deepEqual([r.made, r.wrote], [0, 0]);
  // 사람이 고쳤거나 버린 쪽에 끼어든 말은 그 뒤에 모은다.
  for (const f of [(p) => { p.by = 'human'; }, (p) => { p.trash = true; }]) { const b = await world(t); await b.push(old); const [p] = b.pages(); const had = [...b.text(p).matchAll(/말(\d+)번/g)].map((m) => Number(m[1])); f(p); await b.push(all); const rest = b.pages().filter((x) => x.id !== p.id); assert.deepEqual(rest.flatMap((x) => [...b.text(x).matchAll(/말(\d+)번/g)].map((m) => Number(m[1]))), want.filter((x) => !had.includes(x))); assert.ok(rest.every((x) => size(x) > 1), rest.map(size).join()); }
  // 끼어들어 경계가 밀리는 도중에 어디서 멈춰도 올라가 있던 말은 남고, 다음에 이어진다.
  for (let k = 1, done = false; !done; k += 1) { const c = await world(t); await c.push(old); let n = 0; c.s.fail = stop((x) => x.method !== 'GET' && !/query/.test(x.url) && (n += 1) >= k); done = await c.push(all).then(() => true, () => false); assert.deepEqual(upto(24).filter((x) => !c.nums().includes(x)), [], `${k}번째에서 멈춤`); c.s.fail = () => undefined; c.state = {}; await c.push(all); assert.deepEqual(sorted(new Set(c.nums())), sorted(want)); assert.ok(k < 200); }
  // 쪽의 번호가 대화의 차례와 달라도 쪽끼리 말을 맞바꾸지 않는다(맞바꾸다 멈추면 잃는다).
  const l = cleanTalks(chat(6)); const row = (id, no, from, to) => ({ id, no, busy: false, ids: l.slice(from, to).map((x) => x.id) }); const p = planOf(l, [row('가', 1, 0, 4), row('나', 2, 8, 12), row('다', 3, 4, 8)], () => true, 200); assert.deepEqual(p.parts.slice(0, 3).map((x) => x.row.id), ['가', '다', '나']);
});

test('올리기 — 번호가 다른 같은 말도, 쪽끼리 말을 주고받을 때도, 어디서 멈추든 올라가 있던 말은 남는다', async (t) => {
  const g = '가'.repeat(60); const c = chat(2, 0, 60); const late = [say('사용자', 0, '말0번'), say('Claude', 1, '말1번'), say('Claude', 5, '말5번 끝')]; late[2].id = cleanTalks(late)[2].keys[0][0];
  // ① 늦은 답의 번호로 올라간 말이, 그 앞에 진행 글이 끼어들어 제 번호로 다음 쪽에 간다 ② 빠진 기록으로 돌아 두 쪽이 서로의 말을 가져야 한다
  const cases = [[[late], [late[0], late[1], ...[2, 3, 4].map((k) => say('Claude', k, `말${k}번 ${g}${g}`)), say('Claude', 5, '말5번 끝'), say('사용자', 6, '말6번')], 900], [[[c[0], c[2]], [c[1], c[3]]], c, 600]];
  for (const [before, all, max] of cases) for (let k = 1, done = false; !done; k += 1) {
    const w = await world(t); for (const l of before) await w.push(l, { max }); const had = w.nums(); let n = 0; w.s.fail = stop((x) => x.method !== 'GET' && !/query/.test(x.url) && (n += 1) >= k);
    done = await w.push(all, { max }).then(() => true, () => false); assert.deepEqual(had.filter((x) => !w.nums().includes(x)), [], `${k}번째에서 멈춤`); w.s.fail = () => undefined; w.state = {}; await w.push(all, { max }); assert.deepEqual(w.nums(), upto(all.length), `${k}번째에서 멈춘 뒤 이어짐`); const r = await w.push(all, { max }); assert.deepEqual([r.made, r.wrote], [0, 0]); assert.ok(k < 100);
  }
});

test('올리기 — 일하는 중에 보낸 말을 옛 번호로 올린 쪽도 우리 쪽으로 알아, 같은 대화를 또 올리지 않는다', async (t) => {
  const f = path.join(tmp(t), 's.jsonl'); fs.writeFileSync(f, [line('user', 0, '말0번'), line('assistant', 1, '말1번'), JSON.stringify({ type: 'attachment', uuid: 'a2', timestamp: at(2), attachment: { type: 'queued_command', prompt: '말2번', origin: { kind: 'human' }, source_uuid: 'b2' } }), line('assistant', 3, '말3번')].join('\n'));
  const { talks } = await readTranscript(f, { merge: false }); assert.match(talks[2].was || '', /^[0-9a-f]{12}$/); assert.notEqual(talks[2].was, talks[2].id); const old = talks.map((x) => (x.was ? { ...x, id: x.was, was: undefined } : x));
  // 그 말 바로 뒤의 답이 늦은 답으로 올라갔으면 앞말도 옛 번호다
  const v = await world(t); const late = { ...old[3], id: cleanTalks(old)[3].keys[0][0] }; await v.push([...old.slice(0, 3), late]); await v.push([...talks, say('사용자', 4, '말4번')]); assert.deepEqual([v.nums(), v.pages().length], [upto(5), 1]);
  // 같은 말이 첨부와 user 줄로 다 남아도 한 번만 담고, 되풀이해도 쪽을 새로 만들지 않는다
  const g = '가'.repeat(100); const x = say('사용자', 0, `말0번 ${g}`, 'x'); const twice = [{ ...x, was: 'y' }, say('Claude', 1, `말1번 ${g}`), x]; const u = await world(t); for (let i = 0; i < 3; i += 1) { const z = await u.push(twice, { max: 500 }); assert.deepEqual([u.nums(), i ? z.made + z.wrote : 0], [[0, 1], 0]); } assert.equal([...u.s.pages.values()].filter((q) => q.trash).length, 0);
  const e = await world(t); await e.push([{ ...x, id: 'y' }, twice[1]]); await e.push([x, twice[1], twice[0]]); assert.deepEqual([e.nums(), e.pages().length], [[0, 1], 1], '뒤의 줄에만 있는 옛 번호도 안다');
  const w = await world(t); await w.push(old); await w.push(talks); assert.deepEqual([w.nums(), w.pages().length], [upto(4), 1]); const r = await w.push(talks); assert.deepEqual([r.made, r.wrote, r.frozen], [0, 0, 0]);
});

test('올리기 — 쪽의 번호가 대화의 차례와 어긋나 있으면, 글은 다시 쓰지 않고 번호와 이름만 바로잡는다', async (t) => {
  const w = await world(t); const l = chat(8, 0, 60); await w.push(l); const p = w.pages(); assert.ok(p.length >= 3); const no = (q, n) => { q.props.차례 = { number: n }; q.props.이름 = { title: [{ text: { content: `제목 (${n})` } }] }; }; no(p[0], 3); no(p[2], 1); assert.notDeepEqual(w.nums(), upto(16));
  const r = await w.push(l); assert.deepEqual([r.made, r.wrote, w.nums(), w.pages().map((q) => q.id)], [0, 0, upto(16), p.map((q) => q.id)]); assert.deepEqual(w.pages().slice(0, 3).map((q) => q.props.이름.title[0].text.content), ['제목', '제목 (2)', '제목 (3)']);
  // 고치기 직전에 사람이 고쳤으면 멈춘다
  no(p[0], 3); no(p[2], 1); w.s.fail = (c) => { if (c.method === 'GET' && c.url.endsWith(p[0].id)) p[0].by = 'human'; }; await assert.rejects(w.push(l), (e) => e.stop === true); assert.equal(p[0].props.차례.number, 3); w.s.fail = () => undefined; p[0].by = p[1].by;
  // 사람이 고친 쪽은 번호도 건드리지 않는다
  no(p[0], 3); no(p[2], 1); p[2].by = 'human'; await w.push(l); assert.equal(p[2].props.차례.number, 1); assert.equal(p[2].by, 'human');
});

test('올리기 — 글은 넣고 칸을 적지 못한 채 멈춰도, 그 글을 줄이지 않는다', async (t) => {
  const w = await world(t); const all = chat(4); await w.push(all.slice(0, 6)); let wrote = false; w.s.fail = (c) => { if (/markdown/.test(c.url)) { wrote = true; return undefined; } return wrote && c.method === 'PATCH' ? { status: 401, body: { object: 'error', status: 401, code: 'unauthorized', message: 'x' } } : undefined; };
  await assert.rejects(w.push(all), (e) => e.status === 401); assert.deepEqual(w.nums(), upto(8)); w.s.fail = () => undefined; w.state = {}; await w.push(all.slice(0, 6)); assert.deepEqual([...new Set(w.nums())].sort((a, b) => a - b), upto(8)); await w.push(all); assert.deepEqual([...new Set(w.nums())].sort((a, b) => a - b), upto(8));
});

test('잠금 — 죽은 잠금을 여럿이 한꺼번에 치워도 하나씩만 든다', async (t) => {
  const f = path.join(tmp(t), 'a.lock'); fs.writeFileSync(f, '999999999'); let inside = 0; let most = 0;
  const all = await Promise.all(Array.from({ length: 8 }, async () => { const ok = await lockOn(f, 10_000); inside += 1; most = Math.max(most, inside); await new Promise((r) => { setTimeout(r, 5); }); inside -= 1; fs.rmSync(f, { force: true }); return ok; })); assert.ok(all.every(Boolean)); assert.equal(most, 1);
  fs.writeFileSync(f, String(process.pid)); assert.equal(await lockOn(f, 0), false, '살아 있는 잠금은 치우지 않는다');
});

/** 훅을 진짜로 띄운다. HOME 을 따로 주어 이 컴퓨터의 기억과 섞이지 않게. */
const hook = (home, input, args = [], env = {}) => new Promise((ok) => {
  const p = spawn(process.execPath, [HOOK, '--db', DB, ...args], { env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_A1234567', CLAUDE_CODE_ACCOUNT_UUID: '11111111-2222-3333-4444-555555555555', CLAUDE_CODE_USER_EMAIL: 'me@example.com', ...env } });
  let out = ''; let err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('close', (code) => ok({ code, out, err })); p.stdin.end(JSON.stringify(input));
});
/** 이메일은 '계정' 칸에만 적는다(사용자 결정 2026-12-29) — 그 칸을 뺀 나머지. */
const bare = (l) => JSON.stringify(l, (k, v) => (k === '계정' ? undefined : v));
const line = (type, m, text) => JSON.stringify({ type, timestamp: at(m), message: { content: [{ type: 'text', text }] } });

test('훅 — 진짜로 띄워 올리고, 겹쳐 불러도 쪽이 하나다', async (t) => {
  const d = tmp(t); const s = await fakeNotion({ rows: 100 }); t.after(() => s.close()); const f = path.join(d, 's.jsonl'); fs.writeFileSync(f, [line('user', 0, '말0번 me@example.com'), line('assistant', 1, '말1번')].join('\n')); const input = { hook_event_name: 'Stop', transcript_path: f, last_assistant_message: '말1번' };
  const rs = await Promise.all([1, 2, 3].map(() => hook(d, input, ['--api', s.base]))); for (const r of rs) assert.deepEqual(r, { code: 0, out: '', err: '' });
  assert.equal(s.pages.size, 1); const [p] = s.pages.values(); assert.equal(p.props.세션.rich_text[0].text.content, 'session_A1234567'); assert.equal(p.props.계정.select.name, 'me@example.com'); const all = bare([...s.pages.values()]); assert.ok(!all.includes('me@example.com') && !all.includes('11111111-2222')); assert.deepEqual([...s.tokens], ['Bearer replaced-by-the-environment-proxy']);
  assert.ok(!fs.readdirSync(path.join(d, '.claude/the-dvc-session-log')).some((x) => x.endsWith('.lock')));
});

test('훅 — 키가 없으면 세션마다 한 번만 알리고, 무엇이 잘못돼도 세션을 막지 않는다', async (t) => {
  const d = tmp(t); const s = await fakeNotion({ rows: 100, fail: () => ({ status: 401, body: { object: 'error', status: 401, code: 'unauthorized', message: 'API token is invalid.' } }) }); t.after(() => s.close()); const f = path.join(d, 's.jsonl'); fs.writeFileSync(f, line('user', 0, '말'));
  const input = { hook_event_name: 'Stop', transcript_path: f }; assert.equal((await hook(d, { ...input, hook_event_name: 'SessionEnd' }, ['--api', s.base])).out, '', '끝날 때의 알림은 아무도 읽지 못한다'); const a = await hook(d, input, ['--api', s.base]); assert.equal(a.code, 0); assert.match(JSON.parse(a.out).systemMessage, /api\.notion\.com/); const b = await hook(d, input, ['--api', s.base]); assert.deepEqual([b.code, b.out], [0, '']);
  assert.match(fs.readFileSync(path.join(d, '.claude/the-dvc-session-log/log.txt'), 'utf8'), /못 올림/);
  const n = s.calls.length; assert.deepEqual(await hook(d, input, ['--api', s.base], { CLAUDE_CODE_REMOTE: '' }), { code: 0, out: '', err: '' }, '맥북에서는 아무것도 하지 않는다'); assert.equal(s.calls.length, n);
  assert.equal((await hook(d, { hook_event_name: 'Stop' }, ['--api', s.base])).code, 0); assert.match(fs.readFileSync(path.join(d, '.claude/the-dvc-session-log/log.txt'), 'utf8'), /파일이 없습니다/); assert.equal((await hook(d, input, ['--api', 'https://evil.example'])).code, 0); assert.equal(s.calls.length, n);
});

test('훅 — 키를 다른 연결의 것으로 바꿔도 이어지고, 제목 · 브랜치에서도 이메일을 가린다', async (t) => {
  const d = tmp(t); const s = await fakeNotion({ rows: 100 }); t.after(() => s.close()); const f = path.join(d, 's.jsonl'); const put = (n) => fs.writeFileSync(f, [JSON.stringify({ type: 'ai-title', aiTitle: 'me@example.com 정리' }), ...upto(n).map((k) => JSON.stringify({ ...JSON.parse(line(k % 2 ? 'assistant' : 'user', k, `말${k}번`)), uuid: `u${k}`, gitBranch: 'me@example.com/fix' }))].join('\n')); const go = () => hook(d, { hook_event_name: 'Stop', transcript_path: f }, ['--api', s.base]);
  put(2); await go(); s.bot = 'bot-2'; put(4); await go(); put(6); await go(); const l = [...s.pages.values()].filter((p) => !p.trash); assert.equal(l.length, 1); assert.match(l[0].md.map((x) => x.md).join('\n'), /말5번/); assert.ok(!bare(l).includes('me@example.com')); assert.match(l[0].props.이름.title[0].text.content, /가림/); assert.match(l[0].props.브랜치.rich_text[0].text.content, /fix/);
});

test('훅 — 노션의 오류 문구가 받은 값을 되풀이해도 이메일이 기록 · 알림 · 기억에 남지 않고, 이름을 못 바꾼 것은 기록에 적는다', async (t) => {
  const d = tmp(t); let naming = false; let then = () => {}; const dir = path.join(d, '.claude/the-dvc-session-log'); const book = () => fs.readdirSync(dir).filter((x) => !x.endsWith('.lock')).map((x) => fs.readFileSync(path.join(dir, x), 'utf8')).join('\n'); const s = await fakeNotion({ rows: 100, fail: (c) => (c.body.properties?.계정 && (c.method === 'POST' || naming) && !(naming && c.method === 'POST') ? { status: 400, body: { object: 'error', status: 400, code: 'validation_error', message: `받지 않는 값: ${c.body.properties.계정.select.name} ${'가'.repeat(170)} ${c.body.properties.계정.select.name}` } } : (then(c), undefined)) }); t.after(() => s.close());
  const f = path.join(d, 's.jsonl'); fs.writeFileSync(f, line('user', 0, '말0번')); const go = () => hook(d, { hook_event_name: 'Stop', transcript_path: f }, ['--api', s.base]); const outs = []; for (let i = 0; i < 3; i += 1) outs.push((await go()).out); assert.match(outs[2], /받지 않는 값: \[가림: 이메일\]/);
  naming = true; await go(); assert.equal(s.pages.size, 1); for (const p of s.pages.values()) p.props.계정 = { select: { name: '계정 1' } }; fs.appendFileSync(f, `\n${line('assistant', 1, '말1번')}`); assert.equal((await go()).out, ''); assert.match([...s.pages.values()][0].md.map((x) => x.md).join('\n'), /말1번/);
  await hook(d, { hook_event_name: 'Stop', transcript_path: path.join(d, 'me@example.com.jsonl') }, ['--api', s.base]); const all = book(); assert.match(all, /파일이 없습니다: .*가림: 이메일/); assert.match(all, /못 올림 — .*가림: 이메일/); assert.match(all, /계정 이름을 못 바꾼 쪽 1 — .*가림: 이메일/); assert.ok(!(all + outs.join()).includes('me@'), '200자에서 잘린 이메일도 남지 않는다');
  // 이름을 바꾸다 시한에 걸려도 '못 올림' 이 아니다 — 이름을 묻기 전에 다 올렸다고 적어 둔다.
  naming = false; let seen = ''; then = (c) => { if (c.method === 'PATCH' && c.body.properties?.계정) seen = book(); }; fs.appendFileSync(f, `\n${line('user', 2, '말2번')}`); await go(); assert.match(seen, /말 3 · 새 쪽 0 · 쓴 쪽 1/); assert.match(seen, /"fails":0/); assert.equal([...s.pages.values()][0].props.계정.select.name, 'me@example.com');
});

test('훅 — 까닭을 모르는 실패는 세 번째에 알리고, 오류로 끝난 답은 대화로 올리지 않으며, 다른 데이터베이스의 기억은 쓰지 않는다', async (t) => {
  const d = tmp(t); let broken = true; const s = await fakeNotion({ rows: 100, fail: () => (broken ? { status: 400, body: { object: 'error', status: 400, code: 'validation_error', message: 'x' } } : undefined) }); t.after(() => s.close()); const f = path.join(d, 's.jsonl'); fs.writeFileSync(f, line('user', 0, '말0번')); const go = (name) => hook(d, { hook_event_name: name, transcript_path: f, last_assistant_message: name === 'StopFailure' ? 'API Error: 한도' : '' }, ['--api', s.base]);
  assert.deepEqual([(await go('Stop')).out, (await go('Stop')).out], ['', '']); assert.match((await go('Stop')).out, /systemMessage/); broken = false;
  assert.deepEqual([{ lost: true }, { status: 503, lost: true }, { status: 400 }].map((e) => /api\.notion\.com/.test(hintOf(e))), [true, false, false], '키가 없는 환경은 연결부터 막힌다 — 그때도 키를 말한다');
  const at0 = path.join(d, '.claude/the-dvc-session-log/session_A1234567.json'); await go('StopFailure'); assert.equal(s.pages.size, 1); assert.ok(!JSON.stringify([...s.pages.values()]).includes('API Error'));
  const old = JSON.parse(fs.readFileSync(at0, 'utf8')); fs.writeFileSync(at0, JSON.stringify({ ...old, db: '1'.repeat(32) })); s.pages.clear(); await go('Stop'); assert.equal(s.pages.size, 1);
});

test('설정 — 훅 셋이 같은 도구를 부르고, 클라우드 밖에서는 곧바로 끝난다', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude/settings.json'), 'utf8')); assert.deepEqual(Object.keys(hooks), ['Stop', 'StopFailure', 'SessionEnd']); const all = Object.values(hooks).flat().flatMap((x) => x.hooks); assert.equal(new Set(all.map((x) => x.command)).size, 1);
  assert.match(all[0].command, /^\[ "\$CLAUDE_CODE_REMOTE" = true \] \|\| exit 0; exec env NODE_USE_ENV_PROXY=1 node --no-warnings "\$CLAUDE_PROJECT_DIR\/scripts\/obsidian\/session-hook\.mjs" --db [0-9a-f-]{36}$/); assert.ok(hooks.Stop[0].hooks[0].async && hooks.StopFailure[0].hooks[0].async, '답변을 기다리게 하지 않는다'); assert.equal(hooks.SessionEnd[0].hooks[0].timeout, 60);
});

test('읽기 — 화면에 줄여 보인 진행 글과 바로 보낸 짧은 답은 담고, 속생각은 담지 않는다', async (t) => {
  const f = path.join(tmp(t), 's.jsonl'); const row = (type, m, content, more = {}) => ({ type, timestamp: at(m), message: { role: type, content }, ...more }); const extra = (m, content) => ({ type: 'attachment', timestamp: at(m), attachment: { type: 'hook_additional_context', content } });
  fs.writeFileSync(f, [
    row('user', 0, '해줘'), row('assistant', 1, [{ type: 'thinking', thinking: '속생각' }]), row('assistant', 2, [{ type: 'thinking', thinking: '줄인 진행 글' }, { type: 'redacted', thinking: '가린 생각' }], { thinkingDisplay: 'updates' }), row('assistant', 3, [{ type: 'tool_use', name: 'Bash', input: {} }]),
    extra(4, ['The user has read this reply of yours: "네, 봤습니다"\nTreat the reply as said. 되풀이하지 말 것']), extra(5, ['다른 훅이 붙인 글']), { type: 'attachment', timestamp: at(5), attachment: { type: 'file', content: 'The user has read this reply of yours: "파일의 글"' } }, row('assistant', 6, [{ type: 'text', text: '끝' }]),
  ].map((x) => JSON.stringify(x)).join('\n'));
  const { talks } = await readTranscript(f); assert.deepEqual(talks.map((x) => [x.who, x.text]), [['사용자', '해줘'], ['Claude', '줄인 진행 글'], ['Claude', '네, 봤습니다\n\n끝']]); assert.deepEqual(talks[1].tools, { Bash: 1 });
});
