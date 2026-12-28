#!/usr/bin/env node
/**
 * scripts/obsidian/session-hook.mjs — 클라우드 세션의 대화를 노션 데이터베이스에 올린다. `.claude/settings.json` 의 훅이 답변이 끝날 때마다 부른다. 쓰는 법은 docs/OBSIDIAN.md '세션 대화'.
 *
 * 왜 훅인가: 컨테이너는 세션이 끝나면 사라지고, 사용량 한도에 걸리면 Claude 는 마지막 기록을 남기지 못한다. 훅은 모델을 쓰지 않는다.
 *
 * 규약(되돌리지 말 것)
 *  · **세션을 막지 않는다** — 무엇이 잘못돼도 끝 코드는 0 이다. 대신 조용히 실패하지 않는다: 까닭을 기록 파일에 적고, 세션마다 한 번 Claude 에게 알린다(systemMessage).
 *  · 키는 여기 없다. 자리를 채우는 값을 보내면 환경의 네트워크 비밀(api.notion.com)이 프록시에서 바꿔 넣는다. 저장소가 공개라 키 · 계정 번호 · 이메일을 적지 않는다.
 *  · 한 세션은 쪽 여럿이다(PART 바이트마다). 바뀐 쪽만 **통째로 다시 쓴다** — 이어 붙이면 답을 잃었을 때 글이 두 번 든다.
 *  · **잃을 수 있는 쪽은 덮지 않는다**: 사람이 고친 쪽 · 휴지통에 넣은 쪽 · 지금 기록 파일에 그 쪽의 말이 다 들어 있지 않은 쪽(컨테이너가 바뀌어 앞이 사라졌을 때). 그 뒤의 말은 새 쪽에 잇는다.
 *  · 도구의 출력은 담지 않고 몇 번 썼는지만 적는다. 비밀은 글을 받자마자 가린다(redact.mjs).
 *
 * 사용: node session-hook.mjs --db <데이터 소스 id> [--file <대화 기록>] [--api http://127.0.0.1:포트]    훅의 입력(JSON)은 표준 입력으로 받는다.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMainModule } from '../../server/src/util/isMainModule.js';
import { arg } from './cli.mjs';
import { asText, splitMd, toNotion } from './notion-md.mjs';
import { connect } from './notion.mjs';
import { redact } from './redact.mjs';
import { readTranscript, talkMd } from './sessions.mjs';

const FORM = 1;                     // 쪽을 그리는 모양의 판 — 올리면 다시 열린 세션의 쪽을 모두 다시 쓴다
const PART = 60_000;                // 한 쪽의 크기(바이트). 답변마다 마지막 쪽을 통째로 쓰므로 크면 느리고, 작으면 쪽이 많다
const PLACEHOLDER = 'replaced-by-the-environment-proxy';
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const kst = (iso) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString();
const line1 = (s) => (s.split('\n').find((l) => l.trim()) || '').trim();

/* ── 대화 → 쪽 ── */

/** 비밀과 이 계정의 이메일을 가린 말. pos = 차례대로 커지는 시각(같은 시각 · 뒤바뀐 시각이 있어도 앞뒤가 정해지게). */
export function cleanTalks(talks, { email = '' } = {}) {
  const mail = email.includes('@') ? new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null; let prev = 0;
  return talks.map((t) => { prev = Math.max(prev + 1, Date.parse(t.at)); return { ...t, text: redact(mail ? t.text.replace(mail, '[가림: 이메일]') : t.text).text, pos: new Date(prev).toISOString() }; });
}

/** 말 → 쪽. 앞에서부터 채우므로 말이 뒤에 더해져도 앞쪽의 경계는 바뀌지 않는다. */
export function partsOf(talks, max = PART) {
  const parts = []; let cur = null;
  for (const t of talks) {
    const day = kst(t.at).slice(0, 10); const md = talkMd(t); const n = Buffer.byteLength(md);
    if (!cur || (cur.size + n > max && cur.talks.length)) { cur = { talks: [], md: [], size: 0, day: '' }; parts.push(cur); }
    if (cur.day !== day) { cur.md.push(`## ${day}`); cur.day = day; }
    cur.talks.push(t); cur.md.push(md); cur.size += n;
  }
  return parts.map((p) => {
    const real = p.talks.filter((t) => !t.late);   // 기록 파일에 아직 없는 말은 세지 않는다 — 다음에 진짜로 바뀐다
    return { md: redact(p.md.join('\n\n')).text, from: p.talks[0].pos, to: real.at(-1)?.pos || '', n: real.length, said: p.talks.filter((t) => t.who === '사용자').length, start: p.talks[0].at, end: p.talks.at(-1).at };
  });
}

/* ── 노션 ── */

const text = (s) => ({ rich_text: s ? [{ text: { content: String(s).slice(0, 1900) } }] : [] });
const plainOf = (p) => (p?.rich_text || []).map((t) => t.plain_text ?? t.text?.content ?? '').join('');
const date = (iso) => ({ date: { start: iso, time_zone: null } });
const rowOf = (p) => { let at = {}; try { at = JSON.parse(plainOf(p.properties?.자리)); } catch { /* 사람이 지웠거나 만들다 만 줄 */ } return { id: p.id, by: p.last_edited_by?.id, no: Number(p.properties?.차례?.number) || 0, from: at.from || '', to: at.to || '', n: at.n || 0, sum: at.sum || '' }; };

/** 계정의 이름 — 같은 계정의 앞 줄을 따른다(노션에서 선택지의 이름을 바꾸면 그 이름으로 이어진다). 처음 보는 계정이면 '계정 N'. */
async function labelOf(query, account) {
  if (!account) return '';
  const find = async (filter) => (await query({ filter, page_size: 1 })).results[0]; const label = (p) => p?.properties?.계정?.select?.name || '';
  const mine = await find({ property: '계정 ID', rich_text: { equals: account } }); if (mine) return label(mine);
  const seen = []; let top = 0;
  for (let i = 0; i < 20; i += 1) {
    const p = await find({ and: [{ property: '계정 ID', rich_text: { is_not_empty: true } }, ...seen.map((x) => ({ property: '계정 ID', rich_text: { does_not_equal: x } }))] }); if (!p) break;
    seen.push(plainOf(p.properties?.['계정 ID'])); top = Math.max(top, Number(/^계정 (\d{1,3})$/.exec(label(p))?.[1]) || 0);
  }
  return `계정 ${Math.max(top, seen.length) + 1}`;
}

/**
 * 세션 하나를 올린다. 바뀐 쪽만 쓴다.
 * @param {object} o  api=connect() · db · talks=cleanTalks() · meta={ session, title, branch, url, account } · state(이 컨테이너의 기억 — 노션의 목록에 늦게 나오는 줄과 휴지통에 넣은 줄을 안다)
 */
export async function pushSession({ api, db, talks, meta, state = {}, save = () => {}, max = PART }) {
  const { call } = api; const r = { made: 0, wrote: 0, same: 0, frozen: 0 };
  if (!talks.length) return r;
  const query = (body) => call('POST', `/v1/data_sources/${db}/query`, { page_size: 100, ...body }, true);
  if (!state.bot) { const who = await call('GET', '/v1/users/me'); if (who.type !== 'bot') throw new Error('노션 연결(통합)의 키가 아닙니다'); state.bot = who.id; }
  const load = async () => {
    const found = new Map();
    for (let at; ;) { const j = await query({ filter: { property: '세션', rich_text: { equals: meta.session } }, ...(at ? { start_cursor: at } : {}) }); for (const p of j.results) if (!p.in_trash) found.set(p.id, rowOf(p)); if (!j.has_more) break; at = j.next_cursor; }
    // 방금 만든 줄은 목록에 늦게 나올 수 있고, 휴지통에 넣은 줄은 나오지 않는다.
    for (const k of state.rows || []) if (!found.has(k.id)) { let p = null; try { p = await call('GET', `/v1/pages/${k.id}`); } catch (e) { if (e.status !== 404) throw e; } found.set(k.id, p && !p.in_trash ? rowOf(p) : { ...k, gone: true }); }
    return [...found.values()].sort((a, b) => a.no - b.no || a.from.localeCompare(b.from));
  };
  const rows = await load(); const remember = () => { state.rows = rows.map(({ id, no, from, to, n }) => ({ id, no, from, to, n })); save(); }; remember();

  // 덮으면 잃는 쪽 — 여기까지는 그대로 두고, 그 뒤의 말부터 새로 나눈다.
  let keep = -1; rows.forEach((x, i) => { if (x.gone || x.by !== state.bot || talks.filter((t) => !t.late && t.pos >= x.from && t.pos <= x.to).length < x.n) keep = i; });
  const frozen = rows.slice(0, keep + 1); const open = rows.slice(keep + 1); const cut = frozen.reduce((m, x) => (x.to > m ? x.to : m), ''); r.frozen = frozen.length;
  const parts = partsOf(talks.filter((t) => t.pos > cut), max); const base = frozen.reduce((m, x) => Math.max(m, x.no), 0);

  const props = (p, no, sum) => ({ 시작: date(p.start), 마지막: date(p.end), 차례: { number: no }, '사용자 말': { number: p.said }, 브랜치: text(meta.branch), 자리: text(JSON.stringify({ from: p.from, to: p.to, n: p.n, sum })) });
  const create = async (p, no) => {
    const label = state.label ??= await labelOf(query, meta.account);
    const body = { parent: { type: 'data_source_id', data_source_id: db }, properties: { 이름: { title: [{ text: { content: `${meta.title.slice(0, 200)}${no > 1 ? ` (${no})` : ''}` } }] }, 세션: text(meta.session), 링크: { url: meta.url || null }, '계정 ID': text(meta.account), ...(label ? { 계정: { select: { name: label } } } : {}), ...props({ ...p, to: '', n: 0 }, no, '') } };
    for (let n = 0; ; n += 1) {
      try { return rowOf(await call('POST', '/v1/pages', body)); } catch (e) {
        if (!e.lost || n >= 3) throw e; await sleep(api.retry);                             // 답만 잃었을 수 있다 — 만들어졌는지 보고 다시 만든다
        const had = (await load()).find((x) => x.no === no && !rows.some((y) => y.id === x.id)); if (had) return had;
      }
    }
  };
  const send = async (id, md, over, last = false) => {
    try { await call('PATCH', `/v1/pages/${id}/markdown`, { markdown_version: 'v2', ...(over ? { type: 'replace_content', replace_content: { new_str: md } } : { type: 'insert_content', insert_content: { content: md, position: { type: 'end' } } }) }); } catch (e) {
      if (![400, 413].includes(e.status) || last) throw e;                                  // 크기나 모양을 받지 않았다 — 반으로 나누고, 더 못 나누면 코드 상자에 원문 그대로
      const half = splitMd(md, { bytes: Math.max(1500, Math.ceil(Buffer.byteLength(md) / 2)), lines: Math.max(12, Math.ceil(md.split('\n').length / 2)) });
      if (half.length < 2 || half.some((x) => x.length >= md.length)) { await send(id, asText(md), over, true); return; }
      for (let i = 0; i < half.length; i += 1) await send(id, half[i], over && i === 0);
    }
  };
  /** 쓰기 직전에 다시 본다 — 그사이 사람이 고쳤거나 지웠으면 쓰지 않는다. */
  const guard = async (id) => { const p = await call('GET', `/v1/pages/${id}`); if (p.in_trash || p.last_edited_by?.id !== state.bot) throw Object.assign(new Error('그사이 노션에서 고친 쪽입니다 — 다음 답변 때 새 쪽으로 잇습니다'), { stop: true }); };

  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i]; const no = base + i + 1; const segs = toNotion(p.md, { title: '', page: () => '', file: () => '' }).segs.map((s) => s.md ?? '').join('\n\n'); const sum = sha(`${FORM}\0${segs}`);
    let row = open[i]; if (row && row.sum === sum) { r.same += 1; continue; }
    if (!row) { row = await create(p, no); open[i] = row; rows.push(row); r.made += 1; remember(); }
    for (let n = 0; ; n += 1) {
      try {
        await guard(row.id); const list = splitMd(segs); for (let k = 0; k < list.length; k += 1) await send(row.id, list[k], k === 0);
        await call('PATCH', `/v1/pages/${row.id}`, { properties: props(p, no, sum) }, true); break;
      } catch (e) { if (!e.lost || n >= 3) throw e; await sleep(api.retry * 2 ** n); }       // 어디까지 들어갔는지 모른다 — 이 쪽을 처음부터 다시 쓴다
    }
    Object.assign(row, { no, from: p.from, to: p.to, n: p.n, sum, by: state.bot }); r.wrote += 1; remember();
  }
  // 쪽을 나누는 크기가 바뀌어 남은 쪽 — 그 말은 위에서 모두 썼다.
  for (const x of open.slice(parts.length)) { await guard(x.id); await call('PATCH', `/v1/pages/${x.id}`, { in_trash: true }, true); rows.splice(rows.indexOf(x), 1); remember(); }
  return r;
}

/* ── 훅 ── */

/** 기록 파일은 늦게 쓰인다(공식 문서). 마지막 답이 들어올 때까지 잠깐 기다리고, 그래도 없으면 훅이 받은 글로 채운다. */
export async function readTalks(file, last = '', wait = 15_000) {
  const want = line1(last).slice(0, 200);
  for (const end = Date.now() + wait; ;) {
    const t = await readTranscript(file); const tail = t.talks.slice(-3); if (!want || tail.some((x) => x.who === 'Claude' && x.text.includes(want))) return t;
    if (Date.now() > end) { t.talks.push({ at: new Date(Math.max(Date.now(), Date.parse(t.talks.at(-1)?.at || 0) + 1)).toISOString(), who: 'Claude', text: last.trim(), tools: {}, late: true }); return t; }
    await sleep(500);
  }
}

/** 한 세션에 하나만 돈다. 겹치면 앞의 것이 끝나기를 기다린다 — 그 뒤에 읽는 기록에는 새 말까지 들어 있다. */
async function lockOn(file, wait) {
  for (const end = Date.now() + wait; ;) {
    try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    let on = false; try { on = process.kill(Number(fs.readFileSync(file, 'utf8')) || 2 ** 30, 0) && Date.now() - fs.statSync(file).mtimeMs < 15 * 60_000; } catch { /* 그 프로그램은 없다 */ }
    if (!on) { fs.rmSync(file, { force: true }); continue; }
    if (Date.now() > end) return false; await sleep(300);
  }
}

async function main() {
  // 맥북의 세션은 맥북의 도구가 볼트째 올린다(docs/OBSIDIAN.md). 여기서는 컨테이너와 함께 사라지는 것만 맡는다.
  if (process.env.CLAUDE_CODE_REMOTE !== 'true') return;
  const db = arg('db'); if (!/^[0-9a-f-]{32,36}$/i.test(db)) throw new Error('--db 를 주세요');
  const base = arg('api') || undefined; if (base && !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('--api 는 시험용 127.0.0.1 만 됩니다');
  let hook = {}; try { hook = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { /* 손으로 돌렸다 */ }
  const file = arg('file') || hook.transcript_path; if (!file || !fs.existsSync(file)) return;
  const session = (process.env.CLAUDE_CODE_REMOTE_SESSION_ID || hook.session_id || path.basename(file, '.jsonl')).replace(/^cse_/, 'session_'); if (!/^[\w-]{8,100}$/.test(session)) throw new Error('세션 번호의 꼴이 다릅니다');
  const ending = hook.hook_event_name === 'SessionEnd'; const dir = path.join(os.homedir(), '.claude', 'the-dvc-session-log'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = path.join(dir, `${session}.json`); const lock = `${at}.lock`; const logFile = path.join(dir, 'log.txt');
  const log = (s) => { try { if (fs.existsSync(logFile) && fs.statSync(logFile).size > 500_000) fs.renameSync(logFile, `${logFile}.old`); fs.appendFileSync(logFile, `${kst(new Date().toISOString()).slice(0, 19).replace('T', ' ')} ${hook.hook_event_name || '손으로'} ${s}\n`); } catch { /* 기록을 못 남겨도 세션은 막지 않는다 */ } };
  let mine = false; const free = () => { if (mine) fs.rmSync(lock, { force: true }); mine = false; };
  // 세션이 끝날 때는 훅의 시한(60초) 안에 스스로 멈춘다. 다 못 써도 다음에 열릴 때 이 쪽을 다시 쓴다.
  setTimeout(() => { log('시간이 다 되어 멈춤'); free(); process.exit(0); }, ending ? 55_000 : 10 * 60_000).unref();
  mine = await lockOn(lock, ending ? 45_000 : 5 * 60_000); if (!mine) { log('앞의 올리기가 아직 돕니다 — 다음 답변 때 함께 올립니다'); return; }
  let state = {}; try { state = JSON.parse(fs.readFileSync(at, 'utf8')); } catch { /* 처음이거나 깨졌다 — 노션의 목록으로 다시 찾는다 */ }
  if (state.db !== db) state = { db }; const save = () => { fs.writeFileSync(`${at}.tmp`, JSON.stringify(state)); fs.renameSync(`${at}.tmp`, at); };
  try {
    // StopFailure 의 마지막 글은 답이 아니라 오류의 이름이다.
    const t = await readTalks(file, hook.hook_event_name === 'Stop' ? String(hook.last_assistant_message || '') : ''); const talks = cleanTalks(t.talks, { email: process.env.CLAUDE_CODE_USER_EMAIL || '' });
    const first = talks.find((x) => x.who === '사용자'); const title = redact(t.title).text || (first && line1(first.text).slice(0, 60)) || session; const id = process.env.CLAUDE_CODE_ACCOUNT_UUID;
    const meta = { session, title, branch: t.branch, url: session.startsWith('session_') ? `https://claude.ai/code/${session}` : '', account: id ? sha(id).slice(0, 8) : '' };
    const r = await pushSession({ api: connect({ token: PLACEHOLDER, base, timeout: 60_000 }), db, talks, meta, state, save });
    state.fails = 0; save(); log(`말 ${talks.length} · 새 쪽 ${r.made} · 쓴 쪽 ${r.wrote} · 그대로 ${r.same}${r.frozen ? ` · 덮지 않은 쪽 ${r.frozen}` : ''}`);
  } catch (e) {
    log(`못 올림 — ${e.message}`); if (e.stop) return;
    state.fails = (state.fails || 0) + 1; const key = [401, 403].includes(e.status);
    if (!state.told && (key || e.status === 404 || state.fails >= 3)) {
      state.told = true;
      process.stdout.write(JSON.stringify({ systemMessage: `이 세션의 대화가 노션에 올라가지 않고 있습니다(${e.message.slice(0, 200)}). ${key ? '이 환경에 노션 키(네트워크 비밀 api.notion.com)가 없거나 맞지 않습니다. ' : e.status === 404 ? '노션의 세션 대화 데이터베이스에 연결이 추가돼 있는지 확인해야 합니다. ' : ''}사용자에게 다음 답변에서 한 번만 알려 주세요(docs/OBSIDIAN.md '세션 대화').` }));
    }
    try { save(); } catch { /* 디스크가 찼다 */ }
  } finally { free(); }
}

if (isMainModule(import.meta)) main().catch((e) => { console.error(`[session-hook] ${e.message}`); }).finally(() => { process.exitCode = 0; });
