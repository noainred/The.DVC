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
import { cleanTalks, partsOf, pushSession, readTalks } from '../../scripts/obsidian/session-hook.mjs';
import { fakeNotion } from './_fakeNotion.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'); const DB = '0'.repeat(32); const HOOK = path.join(ROOT, 'scripts/obsidian/session-hook.mjs');
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dvc-hook-')); t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }); return d; };
const at = (m) => new Date(Date.UTC(2026, 11, 27, 1, m)).toISOString();
const say = (who, m, text) => ({ who, at: at(m), text, tools: {} });
/** 물음 · 답 n 쌍. 말마다 번호가 있어 빠지거나 겹치면 드러난다. */
const chat = (n, from = 0, size = 0) => Array.from({ length: n * 2 }, (_, i) => { const k = from + i; return say(k % 2 ? 'Claude' : '사용자', k, `말${k}번 ${'가'.repeat(size)}`); });
const META = { session: 'session_A1234567', title: '제목', branch: 'claude/x', url: 'https://claude.ai/code/session_A1234567', account: 'aaaa1111' };
async function world(t, o) {
  const s = await fakeNotion({ rows: 100, ...o }); t.after(() => s.close()); const w = { s, state: {} };
  w.push = (talks, more = {}) => pushSession({ api: connect({ token: 'k'.repeat(30), base: s.base, gap: 0, timeout: 2000, retry: 10 }), db: DB, talks: cleanTalks(talks), meta: META, state: w.state, max: 1000, ...more });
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
  w.state = {}; const r = await w.push(all.slice(9, 18)); assert.ok(r.frozen >= 1); assert.deepEqual(w.nums(), upto(18)); assert.deepEqual(w.pages().map((p) => p.props.차례.number), upto(w.pages().length).map((x) => x + 1));
  await w.push(all.slice(9, 24)); assert.deepEqual(w.nums(), upto(24));
  // 옛 기록(끝이 빠진 것)이 돌아와도 줄이지 않는다.
  w.state = {}; await w.push(all.slice(0, 6)); assert.deepEqual(w.nums(), upto(24));
  // 가운데가 빠진 기록
  w.state = {}; const last = w.pages().at(-1); const pos = JSON.parse(last.props.자리.rich_text[0].text.content); await w.push([...all.slice(0, 22).filter((x, i) => i % 5), ...chat(3, 24, 60)].filter((x) => x.at !== pos.from)); assert.deepEqual(w.nums(), upto(30));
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
});

test('계정 — 처음 보는 계정에 번호를 주고, 노션에서 바꾼 이름을 따른다', async (t) => {
  const w = await world(t); const go = (session, account) => w.push(chat(1), { meta: { ...META, session, account }, state: {} }); const name = (id) => w.pages(id)[0].props.계정?.select.name;
  await go('session_1', 'a'); await go('session_2', 'b'); await go('session_3', 'a'); assert.deepEqual(['session_1', 'session_2', 'session_3'].map(name), ['계정 1', '계정 2', '계정 1']);
  for (const p of w.s.pages.values()) if (p.props['계정 ID'].rich_text[0].text.content === 'b') p.props.계정 = { select: { name: '회사 계정' } };
  await go('session_4', 'b'); await go('session_5', 'c'); await go('session_6', ''); assert.deepEqual(['session_4', 'session_5', 'session_6'].map(name), ['회사 계정', '계정 3', undefined]);
});

test('대화 읽기 — 일하는 중에 보낸 말을 담고, 알림 · 하위 에이전트의 보고는 담지 않는다', async (t) => {
  const f = path.join(tmp(t), 's.jsonl'); const q = (m, prompt, kind) => ({ type: 'attachment', timestamp: at(m), attachment: { type: 'queued_command', prompt, origin: { kind } } });
  fs.writeFileSync(f, [
    { type: 'user', timestamp: at(0), gitBranch: 'claude/x', message: { content: [{ type: 'text', text: '시작' }, { type: 'image' }] } }, { type: 'assistant', timestamp: at(1), message: { content: [{ type: 'text', text: '답 하나' }] } },
    q(2, '중간에 보낸 말', 'human'), q(3, '<task-notification>알림</task-notification>', 'task-notification'), q(3, '에이전트의 보고', 'peer'), { type: 'assistant', timestamp: at(4), message: { content: [{ type: 'text', text: '답 둘' }] } },
    { type: 'assistant', timestamp: at(5), message: { content: [{ type: 'text', text: '이어진 답' }] } }, { type: 'user', timestamp: at(6), message: { content: '<task-notification>끝</task-notification>' } }, { type: 'assistant', timestamp: at(7), message: { content: [{ type: 'text', text: '알림 뒤의 답' }] } },
    { type: 'attachment', timestamp: at(8), attachment: { type: 'task_reminder', prompt: '도구' } }, q(9, [{ type: 'image' }], 'human'),
  ].map((x) => JSON.stringify(x)).join('\n'));
  const s = await readTranscript(f); assert.equal(s.branch, 'claude/x'); assert.deepEqual(s.talks.map((x) => [x.who, x.text]), [['사용자', '시작\n\n(그림 1장)'], ['Claude', '답 하나'], ['사용자', '중간에 보낸 말'], ['Claude', '답 둘\n\n이어진 답'], ['Claude', '알림 뒤의 답'], ['사용자', '(그림 1장)']]);
});

test('마지막 답이 기록 파일에 늦게 들어와도 올리고, 다음에 진짜로 바꾼다', async (t) => {
  const f = path.join(tmp(t), 's.jsonl'); const row = (type, m, text) => `${JSON.stringify({ type, timestamp: at(m), message: { content: [{ type: 'text', text }] } })}\n`; fs.writeFileSync(f, row('user', 0, '말0번')); const w = await world(t); const go = async (x) => w.push((await readTalks(f, x, 50)).talks);
  await go('\n말1번 끝\n둘째 줄'); assert.deepEqual(w.nums(), [0, 1]); fs.appendFileSync(f, row('assistant', 1, '말1번 끝\n둘째 줄')); fs.appendFileSync(f, row('user', 2, '말2번')); await go(''); assert.deepEqual(w.nums(), [0, 1, 2]); assert.equal(w.pages().length, 1);
  setTimeout(() => fs.appendFileSync(f, row('assistant', 3, '말3번')), 100); const s = await readTalks(f, '말3번', 5000); assert.ok(!s.talks.some((x) => x.late)); assert.equal(s.talks.length, 4);
});

test('가리기 — 비밀과 이메일은 올라가지 않는다 · 시각이 같거나 뒤바뀌어도 차례가 정해진다', () => {
  const c = cleanTalks([say('사용자', 5, 'password: Vm!ware2026 · Me.X+1@Example.com'), say('Claude', 3, '답'), say('Claude', 3, '답')], { email: 'me.x+1@example.com' }); const md = partsOf(c)[0].md;
  assert.ok(!/ware2026|example/i.test(md)); assert.match(md, /\[가림: 이메일\\?\]/); assert.ok(c[0].pos < c[1].pos && c[1].pos < c[2].pos); assert.equal(partsOf(c)[0].md.match(/^## /gm).length, 1);
});

/** 훅을 진짜로 띄운다. HOME 을 따로 주어 이 컴퓨터의 기억과 섞이지 않게. */
const hook = (home, input, args = [], env = {}) => new Promise((ok) => {
  const p = spawn(process.execPath, [HOOK, '--db', DB, ...args], { env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_A1234567', CLAUDE_CODE_ACCOUNT_UUID: '11111111-2222-3333-4444-555555555555', CLAUDE_CODE_USER_EMAIL: 'me@example.com', ...env } });
  let out = ''; let err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('close', (code) => ok({ code, out, err })); p.stdin.end(JSON.stringify(input));
});
const line = (type, m, text) => JSON.stringify({ type, timestamp: at(m), message: { content: [{ type: 'text', text }] } });

test('훅 — 진짜로 띄워 올리고, 겹쳐 불러도 쪽이 하나다', async (t) => {
  const d = tmp(t); const s = await fakeNotion({ rows: 100 }); t.after(() => s.close()); const f = path.join(d, 's.jsonl'); fs.writeFileSync(f, [line('user', 0, '말0번 me@example.com'), line('assistant', 1, '말1번')].join('\n')); const input = { hook_event_name: 'Stop', transcript_path: f, last_assistant_message: '말1번' };
  const rs = await Promise.all([1, 2, 3].map(() => hook(d, input, ['--api', s.base]))); for (const r of rs) assert.deepEqual(r, { code: 0, out: '', err: '' });
  assert.equal(s.pages.size, 1); const [p] = s.pages.values(); assert.equal(p.props.세션.rich_text[0].text.content, 'session_A1234567'); const all = JSON.stringify([...s.pages.values()]); assert.ok(!all.includes('me@example.com') && !all.includes('11111111-2222')); assert.deepEqual([...s.tokens], ['Bearer replaced-by-the-environment-proxy']);
  assert.ok(!fs.readdirSync(path.join(d, '.claude/the-dvc-session-log')).some((x) => x.endsWith('.lock')));
});

test('훅 — 키가 없으면 세션마다 한 번만 알리고, 무엇이 잘못돼도 세션을 막지 않는다', async (t) => {
  const d = tmp(t); const s = await fakeNotion({ rows: 100, fail: () => ({ status: 401, body: { object: 'error', status: 401, code: 'unauthorized', message: 'API token is invalid.' } }) }); t.after(() => s.close()); const f = path.join(d, 's.jsonl'); fs.writeFileSync(f, line('user', 0, '말'));
  const input = { hook_event_name: 'SessionEnd', transcript_path: f }; const a = await hook(d, input, ['--api', s.base]); assert.equal(a.code, 0); assert.match(JSON.parse(a.out).systemMessage, /api\.notion\.com/); const b = await hook(d, input, ['--api', s.base]); assert.deepEqual([b.code, b.out], [0, '']);
  assert.match(fs.readFileSync(path.join(d, '.claude/the-dvc-session-log/log.txt'), 'utf8'), /못 올림/);
  const n = s.calls.length; assert.deepEqual(await hook(d, input, ['--api', s.base], { CLAUDE_CODE_REMOTE: '' }), { code: 0, out: '', err: '' }, '맥북에서는 아무것도 하지 않는다'); assert.equal(s.calls.length, n);
  assert.equal((await hook(d, { hook_event_name: 'Stop' }, ['--api', s.base])).code, 0); assert.equal((await hook(d, input, ['--api', 'https://evil.example'])).code, 0); assert.equal(s.calls.length, n);
});

test('설정 — 훅 셋이 같은 도구를 부르고, 클라우드 밖에서는 곧바로 끝난다', () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude/settings.json'), 'utf8')); assert.deepEqual(Object.keys(hooks), ['Stop', 'StopFailure', 'SessionEnd']); const all = Object.values(hooks).flat().flatMap((x) => x.hooks); assert.equal(new Set(all.map((x) => x.command)).size, 1);
  assert.match(all[0].command, /^\[ "\$CLAUDE_CODE_REMOTE" = true \] \|\| exit 0; exec env NODE_USE_ENV_PROXY=1 node --no-warnings "\$CLAUDE_PROJECT_DIR\/scripts\/obsidian\/session-hook\.mjs" --db [0-9a-f-]{36}$/); assert.ok(hooks.Stop[0].hooks[0].async && hooks.StopFailure[0].hooks[0].async, '답변을 기다리게 하지 않는다'); assert.equal(hooks.SessionEnd[0].hooks[0].timeout, 60);
});
