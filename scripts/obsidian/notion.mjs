#!/usr/bin/env node
/**
 * scripts/obsidian/notion.mjs — 볼트의 노트를 노션 데이터베이스 하나에 올린다(노트 한 장 = 페이지 한 장). 바뀐 것만 고친다. 쓰는 법은 docs/OBSIDIAN.md '노션'.
 *
 * 규약(되돌리지 말 것)
 *  · **노션에서 사람이 고친 페이지는 덮지도 지우지도 않는다** — 마지막으로 고친 이가 이 연결(봇)이 아니면 손대지 않고 '노션 올리기 기록' 페이지에 이름을 적는다.
 *    쓸 때마다(처음 넣을 때 · 다시 보낼 때 · 나눠 보내는 조각마다) 직전에 한 번 더 본다. 다시 갱신을 받으려면 그 페이지를 휴지통에 넣는다 — 없는 페이지는 다음 실행이 새로 만든다(옵시디언 노트와 같은 규칙).
 *  · 만지는 것은 받은 데이터베이스의 페이지뿐이다. 다른 곳으로 옮긴 페이지는 그대로 두고 새로 만든다. 볼트에서도 장부에 있는 노트(도구가 만든 것)만 올린다 — 폴더에 직접 넣은 글은 올리지 않는다.
 *  · 토큰은 표준 입력으로만 받는다(인자 · 환경변수 · 파일 · 기록에 남지 않게). 주소는 노션이거나, 시험용 127.0.0.1 이다.
 *  · 한 번에 지울 것이 50개와 5% 중 큰 쪽을 넘으면 지우지 않는다(볼트가 반쪽일 때). 지운 것은 노션의 휴지통에 있다.
 *  · 한 번에 하나만 돈다(run.sh 의 잠금) — 둘이 겹치면 같은 노트가 둘이 된다.
 *  · 어디서 멈춰도 다음 실행이 이어 한다. 장부(--book)를 잃어도 노션의 '경로' 칸으로 짝을 다시 찾는다(같은 노트를 두 번 만들지 않는다).
 *
 * 차례: 노션의 목록 읽기 → 없는 페이지를 빈 채로 만들기(그래야 서로의 주소를 안다) → 내용 넣기 → 없어진 노트를 휴지통으로 → 기록 페이지.
 *
 * 사용: <토큰을 내는 명령> | node notion.mjs --out <볼트의 폴더> --db <데이터 소스 id> --book <장부 파일> [--minutes 170] [--check 60] [--delete-ok] [--api http://127.0.0.1:포트]
 * 끝 코드: 0 다 됨 · 3 올렸지만 못 올린 것 · 지우지 않고 둔 것이 있음 · 4 시간이 다 되어 남김(다음에 이어서) · 2 키가 없거나 맞지 않음 · 1 그 밖
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isMainModule } from '../../server/src/util/isMainModule.js';
import { arg, flag } from './cli.mjs';
import { asText, plain, splitMd, toNotion } from './notion-md.mjs';
import { redact } from './redact.mjs';
import { parseFrontmatter } from './text.mjs';
import { LEDGER } from './vault.mjs';

const FORM = 1;                                             // 노션에 넣는 모양의 판 — 올리면 모든 페이지를 다시 쓴다
const GAP = 340; const JOBS = 4; const LOG_TITLE = '노션 올리기 기록'; const LOG = '(노션 올리기 기록)';
const LEDGERS = ['', '15 Claude 세션', '16 반영 전 작업/맥북'];   // 볼트에서 장부를 따로 쓰는 폴더(vault · sessions · wip)
const MAX_FILE = 20 * 1024 * 1024; const HIDE = /^(?:15 Claude 세션|16 반영 전 작업\/맥북)\//;      // 대화 · 작업 폴더에서 온 글 — 올리기 직전에 비밀을 한 번 더 가린다
const sha = (...b) => { const h = crypto.createHash('sha1'); for (const x of b) h.update(x).update('\0'); return h.digest('hex'); };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const kst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
const fold = (s) => s.normalize('NFC').toLowerCase();

/* ── 노션과 말하기 ── */

/** 요청 하나씩 간격을 두고 보낸다. 429 · 529 는 노션이 말한 만큼 모두 쉰다. 두 번 보내도 결과가 같은 요청(읽기 · same)만 스스로 다시 보내고, 답을 잃은 나머지 쓰기는 err.lost 로 알린다(두 번 만들거나 두 번 붙이지 않게). */
export function connect({ token, base = 'https://api.notion.com', gap = GAP, timeout = 120_000, retry = 1500, hide = String }) {   // hide = 오류 문구에서 가릴 것(자르기 전에 — 잘린 뒤에는 찾지 못한다)
  let next = 0; let hold = 0; const stat = { calls: 0, waits: 0 };
  const turn = async () => { for (;;) { const now = Date.now(); const at = Math.max(next, hold); if (at <= now) { next = now + gap; return; } await sleep(at - now); } };
  const send = async (method, url, body, same = method === 'GET') => {
    for (let n = 0; ; n += 1) {
      await turn(); stat.calls += 1; const form = body instanceof FormData; let r; let text;
      try {
        r = await fetch(base + url, { method, redirect: 'error', headers: { authorization: `Bearer ${token}`, 'notion-version': '2026-03-11', ...(body && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? body : body && JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
        text = await r.text();
      } catch (e) {
        if (same === true && n < 4) { await sleep(retry * 2 ** n); continue; }
        throw Object.assign(new Error(`노션에 닿지 못했습니다(${e.cause?.code || e.name})`), { lost: true });
      }
      let j = null; try { j = JSON.parse(text); } catch { /* 본문이 JSON 이 아니다 */ }
      if (r.ok) return j;
      if ((r.status === 429 || r.status === 529) && n < 10) { stat.waits += 1; const s = Number(r.headers.get('retry-after')); hold = Math.max(hold, Date.now() + Math.min(900, Number.isFinite(s) && s > 0 ? s : 2 ** Math.min(n, 6)) * 1000); if (same === 'guard') throw Object.assign(new Error('노션이 쉬라고 했습니다'), { wait: true, status: r.status }); continue; }
      if ((r.status >= 500 || r.status === 409) && same === true && n < 4) { await sleep(retry * 2 ** n); continue; }
      throw Object.assign(new Error(`노션 응답 ${r.status} ${j?.code || ''} ${hide(j?.message || '').slice(0, 200)}`.trim()), { status: r.status, lost: r.status >= 500 || r.status === 409 });
    }
  };
  /** 노션이 '뒤에서 하겠다' 고 답하면(async_task) 끝날 때까지 본다. */
  const call = async (...a) => {
    let t = await send(...a); if (t?.object !== 'async_task') return t;
    for (const end = Date.now() + 300_000; Date.now() < end;) {
      if (t.status === 'succeeded') return t.result; if (t.status === 'failed') throw Object.assign(new Error(`노션이 마치지 못했습니다: ${t.error?.code || ''} ${hide(t.error?.message || '').slice(0, 200)}`), { status: t.error?.status });
      await sleep(Math.min(10_000, Math.max(retry, (Number(t.poll_after_seconds) || 1) * 1000))); t = await send('GET', `/v1/async_tasks/${t.id}`);
    }
    throw Object.assign(new Error('노션의 처리가 끝나지 않습니다'), { lost: true });
  };
  return { call, stat, retry };
}

/* ── 볼트 읽기 ── */

/** 도구가 만든 파일만 — 장부에 적힌 것. */
export function readVault(out) {
  const files = new Set();
  for (const at of LEDGERS) {
    const p = path.join(out, at, LEDGER); if (!fs.existsSync(p)) { if (!at) throw new Error(`노트 폴더가 아닙니다(장부 없음): ${out}`); continue; }
    for (const f of Object.keys(JSON.parse(fs.readFileSync(p, 'utf8')).files)) { const rel = at ? `${at}/${f}` : f; if (fs.existsSync(path.join(out, rel))) files.add(rel); }
  }
  const all = [...files].sort((a, b) => a.includes('/') - b.includes('/') || a.localeCompare(b)); const byName = new Map(); const byFile = new Map();
  for (const f of all) if (f.endsWith('.md')) byName.set(fold(path.posix.basename(f, '.md')), f); else { byFile.set(fold(f), f); if (!byFile.has(fold(path.posix.basename(f)))) byFile.set(fold(path.posix.basename(f)), f); }
  return { notes: all.filter((f) => f.endsWith('.md')), byName, byFile };
}

const DAY = /^\d{4}-\d{2}-\d{2}/;
/** 데이터베이스의 칸. */
export function columns(rel, fm) {
  const parts = rel.split('/'); const title = parts.pop().replace(/\.md$/, ''); const text = (s) => ({ rich_text: s ? [{ text: { content: String(s).slice(0, 1900) } }] : [] });
  const day = [fm.날짜, fm.반영한날, fm.연날, fm.만든날].find((d) => DAY.test(d || '')); const no = fm.번호 ? `PR ${fm.번호}` : parts[0]?.startsWith('12 ') && fm.버전 ? `v${fm.버전}` : '';
  return { 이름: { title: [{ text: { content: title.slice(0, 1900) } }] }, 폴더: { select: { name: parts[0] || '00 목록' } }, 묶음: text(parts.slice(1).join(' › ')), 날짜: { date: day ? { start: day.slice(0, 10) } : null }, 번호: text(no), 경로: text(rel) };
}

const TYPES = { html: 'text/html', json: 'application/json', txt: 'text/plain', csv: 'text/csv', pdf: 'application/pdf', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml' };
/** 올릴 파일의 이름 · 내용. 시안 HTML 은 옆 파일(실행기 · 모양)을 안에 넣어 그 파일 하나로 열리게 한다. 노션이 받지 않는 종류는 `.txt` 를 붙인다. */
export function attachment(out, rel) {
  const p = path.join(out, rel); let body = fs.readFileSync(p); let name = path.posix.basename(rel); let type = TYPES[name.split('.').pop().toLowerCase()];
  if (/\.html$/i.test(name)) {
    const near = (f) => { const q = path.join(path.dirname(p), f); return /^[\w.-]+$/.test(f) && fs.existsSync(q) ? fs.readFileSync(q, 'utf8') : null; };
    body = Buffer.from(body.toString('utf8')
      .replace(/<script\b([^>]{0,300}?)\ssrc="\.\/([^"]{1,200})"([^>]{0,300})><\/script>/gi, (m, a, f, b) => { const s = near(f); return s === null ? m : `<script${a}${b}>${s.replace(/<\/(script)/gi, '<\\/$1')}</script>`; })
      .replace(/<link\b[^>]{0,300}?\shref="\.\/([^"]{1,200}\.css)"[^>]{0,300}>/gi, (m, f) => { const s = near(f); return s === null ? m : `<style>${s}</style>`; }));
  }
  if (!type) { name = `${name}.txt`; type = TYPES.txt; }
  return { name, type, body };
}

/* ── 올리기 ── */

/**
 * @param {object} o  api=connect() · out · db · book(장부 — 바뀌는 대로 고쳐 쓴다) · save() · until(이 시각을 넘기면 새 일을 시작하지 않는다)
 */
export async function push({ api, out, db, book, save = () => {}, until = Infinity, deleteOk = false, say = () => {} }) {
  const { call } = api; const r = { made: 0, filled: 0, same: 0, kept: [], trashed: 0, held: [], failed: [], raw: [], notes: [], files: 0, left: 0 };
  if (book.db !== db || !book.pages) Object.assign(book, { db, pages: {}, files: {}, bots: [], history: book.history || [] });
  const pages = book.pages; const vault = readVault(out); const { byName, byFile } = vault; const live = new Set(vault.notes);
  // 스무 번 잇달아 안 되면 그 페이지의 탓이 아니다 — 멈춘다.
  const pool = async (list, fn) => { let i = 0; let stop = null; let row = 0; const one = async () => { while (i < list.length && !stop) { if (Date.now() > until) return; const x = list[i]; i += 1; try { await fn(x); row = 0; } catch (e) { row += 1; if (e.status === 401 || row >= 20) { stop = e; return; } r.failed.push(`${x} — ${e.message}`); } } }; await Promise.all(Array.from({ length: JOBS }, one)); if (stop) throw stop; return list.length - i; };

  // 값을 먼저 받고 더한다 — 한 줄로 쓰면 기다리는 동안 fn 이 센 것이 사라진다.
  const run = async (list, fn) => { const rest = await pool(list, fn); r.left += rest; };

  /* 1. 노션에 있는 것 */
  const who = await call('GET', '/v1/users/me'); if (who.type !== 'bot') throw new Error('노션 연결(통합)의 키가 아닙니다 — 사람의 키로는 사람이 고친 페이지를 가려낼 수 없습니다');
  book.bots = [...new Set([...(book.bots || []), who.id])];                               // 연결을 새로 만들어도 앞의 연결이 쓴 페이지는 우리 것이다
  const cap = Math.min(MAX_FILE, who.bot?.workspace_limits?.max_file_upload_size_in_bytes || MAX_FILE);
  const mine = (p) => book.bots.includes(p.last_edited_by?.id); const bareId = (x) => String(x || '').replace(/-/g, '').toLowerCase(); const here = (p) => bareId(p.parent?.data_source_id) === bareId(db);
  const pathOf = (p) => (p.properties?.경로?.rich_text || []).map((t) => t.plain_text ?? t.text?.content ?? '').join('');
  const query = async (body) => call('POST', `/v1/data_sources/${db}/query`, { page_size: 100, ...body }, true).catch((e) => { if (e.status === 404) throw new Error('노션의 데이터베이스를 찾지 못했습니다 — 허브 페이지에 연결을 추가했는지 확인하세요'); throw e; });
  const seen = new Map(); const rows = new Map(); const twice = [];
  const scan = async (filter) => { for (let at; ;) { const j = await query({ ...(filter ? { filter } : {}), ...(at ? { start_cursor: at } : {}) }); for (const p of j.results) if (pathOf(p) && !p.in_trash) seen.set(p.id, p); if (j.request_status?.type === 'incomplete') return false; if (!j.has_more) return true; at = j.next_cursor; } };
  if (!await scan()) {                                                                      // 한 번에 내주는 줄 수를 넘겼다 — 폴더마다 나눠 읽는다
    const kinds = [...new Set([LOG, ...live, ...Object.keys(pages)].map((k) => columns(k, {}).폴더.select.name))]; for (const f of [...kinds.map((name) => ({ property: '폴더', select: { equals: name } })), { property: '폴더', select: { is_empty: true } }]) if (!await scan(f).catch((e) => { if (e.status === 400) return true; throw e; })) throw new Error('노션의 목록을 끝까지 읽지 못했습니다');   // 400 = 노션에 아직 없는 폴더 이름
  }
  // 경로가 같은 페이지가 여럿이면 장부의 것 → 우리가 마지막으로 쓴 것 순으로 하나를 고른다(사람이 복제한 것은 남의 페이지다).
  const rank = (p) => (pages[pathOf(p)]?.id === p.id ? 2 : 0) + (mine(p) ? 1 : 0);
  for (const p of seen.values()) { const rel = pathOf(p); const a = rows.get(rel); if (!a) rows.set(rel, p); else { const [keep, drop] = rank(p) > rank(a) ? [p, a] : [a, p]; rows.set(rel, keep); twice.push(drop); } }
  say(`노트 ${live.size} · 노션에 있는 페이지 ${rows.size}`);
  // 앞서 만들다 답을 잃어 둘이 된 페이지 — 우리가 만든 그대로인 것만 치운다.
  for (const p of twice) if (mine(p)) try { await call('PATCH', `/v1/pages/${p.id}`, { in_trash: true }, true); } catch (e) { if (e.status === 401) throw e; r.failed.push(`${pathOf(p)}(겹친 페이지) — ${e.message}`); }

  const lost = Object.keys(pages).filter((k) => live.has(k) && !rows.has(k));
  if (lost.length > Math.max(50, Math.ceil(Object.keys(pages).length * 0.05))) throw new Error(`노션에서 페이지 ${lost.length}개가 보이지 않습니다. 데이터베이스를 옮기거나 비웠는지 확인하세요. 처음부터 다시 올리려면 장부 파일을 지우세요`);
  // 목록에 늦게 나오는 것인지, 사람이 지웠거나 다른 곳으로 옮긴 것인지.
  for (const k of lost) { let p = null; try { p = await call('GET', `/v1/pages/${pages[k].id}`); } catch (e) { if (e.status !== 404) throw e; } if (p && !p.in_trash && here(p)) rows.set(k, p); else delete pages[k]; }
  for (const [k, p] of rows) if (pages[k]?.id !== p.id) pages[k] = { id: p.id };          // 장부에 없던 짝(장부를 잃었거나 휴지통에서 되살린 것) — 내용은 다시 쓴다

  /* 2. 빈 페이지 */
  const load = (rel) => { const t = fs.readFileSync(path.join(out, rel), 'utf8'); return HIDE.test(rel) ? redact(t).text : t; };
  const head = new Map(); for (const rel of live) try { head.set(rel, columns(rel, parseFrontmatter(load(rel)).fm)); } catch (e) { r.failed.push(`${rel} — 읽지 못했습니다(${e.code || e.message})`); }
  const notes = [...head.keys()];
  const urls = new Map(); const learn = (rel, p) => { const m = /^(https:\/\/[^/]+\/(?:p\/)?)(?:[^/?#]*-)?([0-9a-f]{32})(?:[?#]|$)/.exec(p.url || ''); urls.set(rel, m ? m[1] + m[2] : `https://www.notion.so/${bareId(p.id)}`); };
  for (const [k, p] of rows) learn(k, p);
  const fresh = new Set(); const create = async (rel, properties) => {
    for (let n = 0; ; n += 1) {
      try { return await call('POST', '/v1/pages', { parent: { type: 'data_source_id', data_source_id: db }, properties }); } catch (e) {
        if (!e.lost || n >= 3) throw e; await sleep(api.retry);                             // 답만 잃었을 수 있다 — 만들어졌는지 보고 다시 만든다
        const had = (await query({ filter: { property: '경로', rich_text: { equals: rel } } })).results.find((p) => pathOf(p) === rel); if (had) return had;
      }
    }
  };
  let tick = Date.now(); const beat = (what, n, all) => { if (Date.now() - tick > 60_000) { tick = Date.now(); save(); say(`${what} ${n}/${all}`); } };
  const need = notes.filter((k) => !rows.has(k));
  await run(need, async (rel) => { const p = await create(rel, head.get(rel)); pages[rel] = { id: p.id, props: sha(JSON.stringify(head.get(rel))) }; learn(rel, p); fresh.add(rel); r.made += 1; beat('빈 페이지', r.made, need.length); });
  save();

  /* 3. 내용 */
  book.refused ||= {}; const refused = book.refused;                                       // 올라가기는 하는데 페이지에 붙지 않는 파일 — 파일이 바뀌거나 한 달이 지날 때까지 다시 해 보지 않는다
  const upload = async (rel, again) => {
    const a = attachment(out, rel); const key = sha(a.name, a.body); const no = refused[key]; if (no && Date.now() - no.at < 30 * 86_400_000) throw Object.assign(new Error(no.why), { status: 400 });
    if (!again && book.files[key]) return { id: book.files[key], name: a.name };
    if (a.body.length > cap) throw Object.assign(new Error(`파일이 노션의 상한(${Math.floor(cap / 1048576)}MB)보다 큽니다`), { status: 413 });
    for (let n = 0; ; n += 1) {
      try {
        const u = await call('POST', '/v1/file_uploads', { mode: 'single_part', filename: a.name, content_type: a.type }); const form = new FormData(); form.append('file', new Blob([a.body], { type: a.type }), a.name);
        await call('POST', `/v1/file_uploads/${u.id}/send`, form); book.files[key] = u.id; r.files += 1; return { id: u.id, name: a.name };
      } catch (e) { if (!e.lost || n >= 3) throw e; await sleep(api.retry); }               // 붙이지 않은 업로드는 노션이 한 시간 뒤 버린다
    }
  };
  /** 쓰기 직전에 — 그사이 사람이 고쳤거나, 지웠거나, 다른 곳으로 옮겼으면 쓰지 않는다. */
  const guard = async (rel) => { const p = await call('GET', `/v1/pages/${pages[rel].id}`); const stop = p.in_trash || !here(p) ? 'gone' : mine(p) ? '' : 'kept'; if (stop) throw Object.assign(new Error(stop), { stop }); };
  /** 확인하고 쓰는 요청. 노션이 쉬라고 하면 쉰 뒤에 다시 확인하고 쓴다(그사이 사람이 고쳤을 수 있다). */
  const put = async (rel, url, body) => { for (let n = 0; ; n += 1) try { return await call('PATCH', url, body, 'guard'); } catch (e) { if (!e.wait || n >= 10) throw e; await guard(rel); } };
  const sendMd = async (rel, md, over, last = false) => {
    try { await put(rel, `/v1/pages/${pages[rel].id}/markdown`, { markdown_version: 'v2', ...(over ? { type: 'replace_content', replace_content: { new_str: md } } : { type: 'insert_content', insert_content: { content: md, position: { type: 'end' } } }) }); } catch (e) {
      if (![400, 413].includes(e.status) || last) throw e;                                  // 크기나 모양을 받지 않았다 — 반으로 나누고, 더 못 나누면 코드 상자에 원문 그대로
      const half = splitMd(md, { bytes: Math.max(1500, Math.ceil(Buffer.byteLength(md) / 2)), lines: Math.max(12, Math.ceil(md.split('\n').length / 2)) });
      if (half.length < 2 || half.some((x) => x.length >= md.length)) {   // 줄지 않는 조각이 있으면 끝없이 되풀이된다
        r.raw.push(rel); await sendMd(rel, asText(md), over, true); return; }
      for (let i = 0; i < half.length; i += 1) { if (i) await guard(rel); await sendMd(rel, half[i], over && i === 0); }
    }
  };
  const gone = (f) => ({ type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: `(올리지 못한 파일: ${path.posix.basename(f)})` } }] } });
  /** 블록 묶음. miss = 못 올린 첨부(이름 → 까닭) · redo = 이번에 새로 올린 첨부(앞서 올린 파일이 노션에서 사라졌을 때 한 번만 다시 올린다). */
  const sendBlocks = async (rel, list, miss, redo = null) => {
    const children = await Promise.all(list.map(async (b) => {
      if (!b.rel) return b; let u; try { u = await upload(b.rel, redo && !redo.has(b.rel)); redo?.add(b.rel); } catch (e) { if (![400, 403, 413].includes(e.status)) throw e; miss.set(b.rel, e.message); return gone(b.rel); }
      return b.kind === 'image' ? { type: 'image', image: { type: 'file_upload', file_upload: { id: u.id } } } : { type: 'file', file: { type: 'file_upload', file_upload: { id: u.id }, name: u.name } };
    }));
    try { await put(rel, `/v1/blocks/${pages[rel].id}/children`, { children }); } catch (e) {
      if (![400, 404].includes(e.status)) throw e;
      if (!redo && list.some((b) => b.rel)) { await sendBlocks(rel, list, miss, new Set()); return; }
      if (e.status === 404) throw e;
      if (list.length > 1) { const h = list.length >> 1; await sendBlocks(rel, list.slice(0, h), miss, redo || new Set()); await sendBlocks(rel, list.slice(h), miss, redo || new Set()); return; }
      const [b] = list; if (b.rel) { miss.set(b.rel, e.message); } else r.raw.push(rel);        // 이 블록 하나를 받지 않는다 — 나머지는 넣고 이것만 글로 남긴다
      await put(rel, `/v1/blocks/${pages[rel].id}/children`, { children: [b.rel ? gone(b.rel) : { type: 'code', code: { language: 'plain text', rich_text: [{ type: 'text', text: { content: b[b.type].rich_text.map((x) => x.text.content).join('').slice(0, 1900) } }] } }] });
      if (b.rel) { const a = attachment(out, b.rel); refused[sha(a.name, a.body)] = { at: Date.now(), why: e.message }; }   // 대신 넣는 글은 들어갔다 = 이 파일만의 까닭이다. 페이지 전체를 거절한 날이면 여기 오지 않는다
    }
  };
  /** 페이지 하나를 쓴다. 답을 잃으면 어디까지 들어갔는지 모른다 — 처음부터 다시 쓴다. */
  const write = async (rel, segs, sum, props = '', again = false) => {
    const at = pages[rel];
    for (let n = 0; ; n += 1) {
      try {
        await guard(rel);
        if (props && at.props !== props) { await put(rel, `/v1/pages/${at.id}`, { properties: head.get(rel) }); at.props = props; }
        if (at.sum === sum && !again) return;
        const over = n > 0 || !fresh.has(rel); const miss = new Map(); if (at.sum) { delete at.sum; save(); }   // 쓰다 멈추면 다음에 다시 쓰게, 먼저 지운다
        if (over && !segs[0]?.md) await put(rel, `/v1/pages/${at.id}`, { erase_content: true });
        for (let i = 0; i < segs.length; i += 1) { if (i) await guard(rel); if (segs[i].md) await sendMd(rel, segs[i].md, over && i === 0); else await sendBlocks(rel, segs[i].blocks, miss); }
        at.sum = sum; if (miss.size) at.miss = [...miss.keys()]; else delete at.miss;
        for (const [f, why] of miss) r.failed.push(`${f} — ${why}`); return;
      } catch (e) { if (!e.lost || n >= 3) throw e; await sleep(api.retry * 2 ** n); }
    }
  };
  const work = async (rel) => {
    const at = pages[rel]; const t = toNotion(load(rel), { title: path.posix.basename(rel, '.md'), page: (n) => urls.get(byName.get(fold(path.posix.basename(n)))) || '', file: (n) => byFile.get(fold(n)) || byFile.get(fold(path.posix.basename(n))) || '' });
    const props = sha(JSON.stringify(head.get(rel))); const sum = sha(String(FORM), JSON.stringify(t.segs), ...t.uses.map((f) => { const a = attachment(out, f); return sha(a.name, a.body); }));
    let again = false; if (at.sum === sum && at.props === props) {
      // 앞서 못 올린 첨부가 있으면 이제 되는지 파일만 먼저 올려 본다. 여전히 안 되면 페이지는 그대로 두고 날마다 알린다.
      for (const f of at.miss || []) try { await upload(f); again = true; } catch (e) { if (![400, 403, 413].includes(e.status)) throw e; r.failed.push(`${f} — ${e.message}`); }
      if (!again) { r.same += 1; return; }
    }
    try { await write(rel, t.segs.flatMap((s) => (s.md ? splitMd(s.md).map((md) => ({ md })) : [s])), sum, props, again); } catch (e) { if (e.stop === 'kept') { r.kept.push(rel); return; } if (e.stop === 'gone') { delete pages[rel]; r.left += 1; return; } throw e; }
    r.filled += 1; beat('내용', r.filled + r.same, notes.length);
  };
  await run(notes.filter((k) => pages[k]?.id), work);
  save();

  /* 4. 볼트에서 없어진 노트 */
  const drop = [...rows.keys()].filter((k) => k !== LOG && !live.has(k)); for (const k of Object.keys(pages)) if (k !== LOG && !live.has(k) && !rows.has(k)) delete pages[k];
  if (!deleteOk && drop.length > Math.max(50, Math.ceil(rows.size * 0.05))) r.held = drop;
  else await run(drop, async (k) => { try { await guard(k); await put(k, `/v1/pages/${pages[k].id}`, { in_trash: true }); r.trashed += 1; } catch (e) { if (e.stop === 'kept') { r.kept.push(k); return; } if (!e.stop) throw e; } delete pages[k]; });

  /* 5. 기록 페이지 — 바뀐 것이 있을 때만. */
  const line = `${kst()} · 새로 ${r.made} · 넣거나 고침 ${r.filled} · 그대로 ${r.same} · 휴지통 ${r.trashed}${r.left ? ` · 다음으로 미룸 ${r.left}` : ''}${r.failed.length ? ` · 못 올림 ${r.failed.length}` : ''}`;
  const marks = sha(JSON.stringify([[...r.kept].sort(), r.held.length, r.failed.map((f) => f.split(' — ')[0]).sort()]));
  if (r.made + r.filled + r.trashed || book.marks !== marks || !rows.has(LOG)) {
    book.history = [line, ...(book.history || [])].slice(0, 100); const list = (l) => l.slice(0, 200).map((k) => `- ${asPlain(k)}`).join('\n') + (l.length > 200 ? `\n- 외 ${l.length - 200}개` : '');
    const md = ['옵시디언의 노트를 맥북이 하루 한 번 이 데이터베이스에 올립니다. 시각은 한국 시각이고, 바뀐 것이 있는 날만 적습니다.',
      r.kept.length ? `## 노션에서 고쳐서 갱신을 멈춘 페이지 ${r.kept.length}개\n\n고친 글을 지키려고 덮지 않았습니다. 다시 갱신을 받으려면 그 페이지를 휴지통에 넣으세요. 다음 갱신이 새로 만듭니다.\n\n${list(r.kept)}` : '',
      r.held.length ? `## 한 번에 너무 많이 없어져 지우지 않은 페이지 ${r.held.length}개\n\n${list(r.held)}` : '', r.failed.length ? `## 올리지 못한 것 ${r.failed.length}개\n\n${list(r.failed)}` : '',
      r.raw.length ? `## 모양을 옮기지 못해 원문 그대로 넣은 페이지\n\n${list([...new Set(r.raw)])}` : '', `## 올린 기록\n\n${book.history.map((h) => `- ${asPlain(h)}`).join('\n')}`].filter(Boolean).join('\n\n');
    try {
      if (!rows.has(LOG)) { const properties = columns(LOG, {}); properties.이름 = { title: [{ text: { content: LOG_TITLE } }] }; pages[LOG] = { id: (await create(LOG, properties)).id }; fresh.add(LOG); }
      await write(LOG, splitMd(md).map((x) => ({ md: x })), sha(md)); book.marks = marks;
    } catch (e) { if (e.stop) r.notes.push(`‘${LOG_TITLE}’ 페이지를 직접 고치셔서 덮지 않았습니다. 다시 받으려면 그 페이지를 휴지통에 넣으세요`); else r.failed.push(`${LOG_TITLE} — ${e.message}`); }
  }
  save(); return { ...r, line, stat: api.stat };
}
const asPlain = (s) => String(s).replace(/([\\`*_~[\]<>$|])/g, '\\$1');

/* ── 견주기 ── */
/** 링크 · 첨부를 뺀 글자 수를 노트와 노션에서 견준다(링크의 글은 노션이 페이지 이름으로 바꿔 보인다). */
const auto = (md) => md.replace(/\[((?:[^[\]\\\n]|\\.){1,300})\]\((?:https?:\/\/|mailto:)([^()\s]{1,300})\)/g, (m, a, b) => { let to = b; try { to = decodeURIComponent(b); } catch { /* 적힌 그대로 견준다 */ } return plain(a) === plain(to) ? a : m; });   // 노션이 글자를 보고 스스로 건 링크(`example.com` · `localhost`)의 글은 원문의 글이다
const bare = (md) => plain(auto(md).replace(/<mention\b[^>]{0,500}?(?:\/>|>[^<]{0,2000}<\/mention>)/g, '').replace(/<(?:file|image|pdf|embed)\b[^>]{0,2000}>[^<\n]{0,500}(?:<\/(?:file|image|pdf|embed)>)?/g, '').replace(/!?\[(?:[^[\]\\\n]|\\.){0,1000}\]\([^()\s]{1,2000}\)/g, '').replace(/https?:\/\/[^\s<>)\]]+/g, '').replace(/^\s*`{3,}.*$/gm, '').replace(/^[ >]*\d{1,9}[.)] /gm, ''));   // 번호 목록의 번호는 노션이 새로 매긴다
export async function check({ api, out, book, count }) {
  const { notes, byName, byFile } = readVault(out); const list = notes.filter((k) => book.pages[k]?.sum).map((k) => [sha(k, kst()), k]).sort().slice(0, count).map((x) => x[1]); const bad = []; let skip = 0;
  for (const rel of list) {
    const p = await api.call('GET', `/v1/pages/${book.pages[rel].id}`); if (p.in_trash || !book.bots?.includes(p.last_edited_by?.id)) { skip += 1; continue; }   // 사람이 고친 페이지는 다른 것이 맞다
    const text = HIDE.test(rel) ? redact(fs.readFileSync(path.join(out, rel), 'utf8')).text : fs.readFileSync(path.join(out, rel), 'utf8');
    const t = toNotion(text, { title: path.posix.basename(rel, '.md'), page: (n) => (byName.has(fold(path.posix.basename(n))) ? 'https://x/' : ''), file: (n) => byFile.get(fold(n)) || '' });
    const want = bare(t.segs.map((s) => s.md ?? s.blocks.filter((b) => !b.rel).map((b) => b[b.type].rich_text.map((x) => (x.text.link ? `[${x.text.content}](${x.text.link.url})` : x.text.content)).join('')).join('\n')).join('\n'));
    const j = await api.call('GET', `/v1/pages/${book.pages[rel].id}/markdown?markdown_version=v2`); const got = bare(j.markdown); const files = t.segs.flatMap((s) => s.blocks || []).filter((b) => b.rel).length; const seen = (j.markdown.match(/<(?:file|image|pdf|embed)\b|!\[/g) || []).length;
    if (j.truncated ? got.length > want.length : got !== want && Math.abs(got.length - want.length) > Math.max(3, want.length * 0.002)) bad.push(`${rel} — 글자 ${want.length} → ${got.length}`); else if (!j.truncated && seen < files) bad.push(`${rel} — 첨부 ${files} → ${seen}`);
  }
  return { count: list.length - skip, bad };
}

async function main() {
  const out = path.resolve(arg('out')); const file = path.resolve(arg('book')); const db = arg('db'); if (!arg('out') || !arg('book') || !/^[0-9a-f-]{32,36}$/i.test(db)) throw new Error('--out · --book · --db 를 주세요');
  const base = arg('api') || undefined; if (base && !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('--api 는 시험용 127.0.0.1 만 됩니다');
  const token = fs.readFileSync(0, 'utf8').trim(); if (!/^[\w-]{20,200}$/.test(token)) { console.error('[notion] 노션 연결 키가 없습니다 — docs/OBSIDIAN.md 의 노션 절대로 키를 넣어 주세요'); process.exitCode = 2; return; }
  let book = {}; try { book = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`장부를 읽지 못했습니다(${e.message}) — 지우면 노션의 '경로' 칸으로 다시 짝을 찾습니다`); }
  // 한 번에 하나만. run.sh 도 막지만, 그 껍데기만 죽고 이 프로그램은 살아 있을 때가 있다 — 둘이 겹치면 같은 노트가 둘이 되고 글이 두 번 든다.
  const lock = `${file}.lock`; for (let n = 0; ; n += 1) try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch (e) {
    if (e.code !== 'EEXIST' || n > 2) throw e; let on = false; try { on = Date.now() - fs.statSync(lock).mtimeMs < 4 * 3_600_000 && process.kill(Number(fs.readFileSync(lock, 'utf8')) || 2 ** 30, 0); } catch { /* 그 프로그램은 없다 */ }
    if (on) { console.error('[notion] 앞의 올리기가 아직 돌고 있습니다'); process.exitCode = 6; return; } fs.rmSync(lock, { force: true });
  }
  process.once('exit', () => fs.rmSync(lock, { force: true }));
  const save = () => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(book)); fs.renameSync(`${file}.tmp`, file); };
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(s, () => { save(); process.exit(143); });
  const api = connect({ token, base, ...(arg('gap') && base ? { gap: Number(arg('gap')) } : {}) });
  try {
    const r = await push({ api, out, db, book, save, until: Date.now() + (Number(arg('minutes')) || 170) * 60_000, deleteOk: flag('delete-ok'), say: (s) => console.log(`[notion] ${kst().slice(11)} ${s}`) });
    console.log(`[notion] ${r.line} · 파일 ${r.files} · 요청 ${r.stat.calls} · 쉼 ${r.stat.waits}${r.kept.length ? ` · 노션에서 고친 페이지라 둠 ${r.kept.length}` : ''}${r.held.length ? ` · 지우지 않고 둠 ${r.held.length}` : ''}${r.raw.length ? ` · 원문 그대로 ${new Set(r.raw).size}` : ''}`);
    for (const n of r.notes) console.error(`[notion] ${n}`);
    for (const f of r.failed.slice(0, 20)) console.error(`[notion] 못 올림 — ${f}`); if (r.failed.length > 20) console.error(`[notion] … 모두 ${r.failed.length}개`);
    if (Number(arg('check'))) { const c = await check({ api, out, book, count: Number(arg('check')) }); console.log(`[notion] 견줌 ${c.count}장 · 어긋남 ${c.bad.length}`); for (const b of c.bad) console.error(`  - ${b}`); if (c.bad.length) process.exitCode = 3; }
    if (r.failed.length || r.held.length) process.exitCode = 3; if (r.left) process.exitCode = 4;
  } catch (e) { save(); if (e.status === 401) { console.error('[notion] 노션이 키를 받지 않았습니다 — 키가 바뀌었거나 연결을 지웠는지 확인하세요'); process.exitCode = 2; return; } throw e; }
}

if (isMainModule(import.meta)) main().catch((e) => { console.error(`[notion] ${e.message}`); process.exitCode = 1; });
