#!/usr/bin/env node
/**
 * scripts/obsidian/session-hook.mjs — 클라우드 세션의 대화를 노션 데이터베이스에 올린다. `.claude/settings.json` 의 훅이 답변이 끝날 때마다 부른다. 쓰는 법은 docs/OBSIDIAN.md '세션 대화'.
 *
 * 왜 훅인가: 컨테이너는 세션이 끝나면 사라지고, 사용량 한도에 걸리면 Claude 는 마지막 기록을 남기지 못한다. 훅은 모델을 쓰지 않는다.
 *
 * 규약(되돌리지 말 것)
 *  · **세션을 막지 않는다** — 무엇이 잘못돼도 끝 코드는 0 이다. 대신 조용히 실패하지 않는다: 까닭을 기록 파일에 적고, 세션마다 한 번 Claude 에게 알린다(systemMessage).
 *  · 키는 여기 없다. 자리를 채우는 값을 보내면 환경의 네트워크 비밀(api.notion.com)이 프록시에서 바꿔 넣는다. 저장소가 공개라 키 · 계정 번호 · 이메일을 적지 않는다.
 *  · 한 세션은 쪽 여럿이다(PART 바이트 · 줄마다). 바뀐 쪽만 **통째로 다시 쓴다** — 이어 붙이면 답을 잃었을 때 글이 두 번 든다. 쓰기 전에 '쓰는 중' 이라고 적어, 반만 쓰인 채 멈춘 쪽을 다음 실행이 알아본다.
 *  · **쪽마다 든 말의 번호를 ‘자리’ 칸에 적고 그것으로만 판정한다**(시각 · 개수로 짐작하지 말 것 — 기록이 잘리거나 다른 기록이 끼면 말을 잃는다).
 *  · **잃을 수 있는 쪽은 덮지 않는다**: 사람이 고친 쪽 · 휴지통에 넣은 쪽 · 적힌 말이 지금 기록 파일에 다 들어 있지 않은 쪽(컨테이너가 바뀌어 앞이 사라졌을 때). 거기 없는 말만 새 쪽에 잇는다. 잃는 것과 겹치는 것 가운데 골라야 하면 겹친다.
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
import { plainText, readTranscript, talkMd } from './sessions.mjs';
import { outsideCode } from './text.mjs';

const FORM = 1;                     // 쪽을 그리는 모양의 판 — 올리면 다시 열린 세션의 쪽을 모두 다시 쓴다
const PART = 45_000; const LINES = 550;   // 한 쪽의 크기(바이트 · 줄). splitMd 의 한 조각(60,000 · 700)보다 작아야 한 번에 쓰인다
const PLACEHOLDER = 'replaced-by-the-environment-proxy';
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const kst = (iso) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString();
const line1 = (s) => (s.split('\n').find((l) => l.trim()) || '').trim();

/* ── 대화 → 쪽 ── */

/** 비밀과 이 계정의 이메일을 가린다. 올리는 글은 모두(본문 · 제목 · 브랜치) 여기를 거친다. */
export function hider(email = '') {
  const mail = email.includes('@') ? new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null;
  return (s) => redact(mail ? String(s).replace(mail, '[가림: 이메일]') : String(s)).text;
}
const flat = (s) => plainText(s).replace(/\s+/g, ' ').trim();
/** 늦은 답의 번호 — 훅이 받은 마지막 답은 기록 파일의 번호를 모른다. 앞말의 번호까지 넣어, '완료했습니다.' 처럼 글이 같은 답끼리 섞이지 않게 한다. */
const lateId = (prev, whole) => `L${sha(`${prev || ''}\0${whole}`).slice(0, 11)}`;   // whole = flat() 을 거친 글
/** 말 하나가 뒤의 말을 삼키지 않게 — 닫지 않은 코드 상자를 닫고, 주석 꼴의 글은 글자로 보이게 한다. */
function closed(md) {
  let open = ''; for (const l of md.split('\n')) { const m = /^\s{0,12}(?:(?:[-*+>]|\d{1,9}[.)])\s{1,8})?(`{3,}|~{3,})(.*)$/.exec(l); if (!m) continue; if (!open) { if (!(m[1][0] === '`' && m[2].includes('`'))) open = m[1]; } else if (m[1][0] === open[0] && m[1].length >= open.length && !m[2].trim()) open = ''; }
  return outsideCode(open ? `${md}\n${open}` : md, (s) => s.replace(/<!--/g, '\\<!--'));
}
/** 같은 말(일하는 중에 보낸 말)이 기록에 두 줄로 남으면 하나만 — 번호가 겹치면 쪽의 짝이 돌 때마다 바뀌어 쪽을 끝없이 새로 만든다. */
const once = (l) => { const m = new Map(); for (const t of l) { const x = m.get(t.id); if (!x) m.set(t.id, { ...t }); else if (t.was) x.was ??= t.was; } return [...m.values()]; };
/**
 * 올릴 말. keys = 이 말이 다른 번호로 먼저 올라갔다면 가졌을 [번호, 뒤로 합친 답의 수] — 늦은 답의 번호와, 일하는 중에 보낸 말의 옛 번호(was). 답 하나가 기록에는 여러 줄로 나뉠 수 있어 이어진 답 5개까지 합친 것도 든다.
 * 앞말은 바로 앞의 것만이 아니라 그 차례의 답들까지 본다 — 늦은 답을 올린 뒤에 그 앞의 진행 글이 기록에 들어오면(또는 그런 글을 담지 않던 옛 판이 올렸으면) 앞말이 달라진다.
 */
export const cleanTalks = (all, hide = hider()) => once(all).map((t, i, talks) => {
  const ids = (x) => (x?.was ? [x.id, x.was] : [x?.id]); const prev = ids(talks[i - 1]); for (let k = i - 1; prev.length < 20 && talks[k]?.who === 'Claude'; k -= 1) prev.push(...ids(talks[k - 1]));
  const keys = t.was ? [[t.was, 0]] : []; let sum = ''; for (let k = i; k < i + 5 && talks[k]?.who === 'Claude'; k += 1) { sum += `\n\n${talks[k].text}`; const whole = flat(sum); for (const id of prev) keys.push([lateId(id, whole), k - i]); }
  return { ...t, keys, text: closed(hide(t.text)) };
});

/** 말 → 쪽. 앞에서부터 채우므로 말이 뒤에 더해져도 앞쪽의 경계는 바뀌지 않는다. */
export function partsOf(talks, max = PART) {
  const parts = []; let cur = null;
  for (const t of talks) {
    const day = kst(t.at).slice(0, 10); const md = talkMd(t); const n = Buffer.byteLength(md) + 20; const k = md.split('\n').length + 4;
    if (!cur || cur.size + n > max || cur.lines + k > LINES) { cur = { talks: [], md: [], size: 0, lines: 0, day: '' }; parts.push(cur); }
    if (cur.day !== day) { cur.md.push(`## ${day}`); cur.day = day; }
    cur.talks.push(t); cur.md.push(md); cur.size += n; cur.lines += k;
  }
  return parts.map((p) => ({ md: redact(p.md.join('\n\n')).text, ids: p.talks.map((t) => t.id), said: p.talks.filter((t) => t.who === '사용자').length, start: p.talks[0].at, end: p.talks.at(-1).at }));
}

/* ── 노션 ── */

const text = (s) => ({ rich_text: (String(s || '').match(/[\s\S]{1,1900}/g) || []).slice(0, 100).map((x) => ({ text: { content: x } })) });
const plainOf = (p) => (p?.rich_text || []).map((t) => t.plain_text ?? t.text?.content ?? '').join('');
const date = (iso) => ({ date: { start: iso, time_zone: null } });
/** ids = 이 쪽에 든 말 · busy = 쓰는 중에 멈췄다(글이 다 들어 있다고 믿을 수 없다) */
const rowOf = (p) => { let at = {}; try { at = JSON.parse(plainOf(p.properties?.자리)); } catch { /* 사람이 지웠다 */ } return { id: p.id, by: p.last_edited_by?.id, no: Number(p.properties?.차례?.number) || 0, ids: String(at.ids || '').split(' ').filter(Boolean), busy: !!at.busy, sum: at.sum || '', label: p.properties?.계정?.select?.name || '' }; };

/** 계정의 이름 — Claude 에 로그인한 이메일(사용자 결정 2026-12-29). 노션에서 사람이 다른 이름으로 바꿨으면 그 이름을 따른다. 이메일을 모르는 환경에서만 '계정 N'. */
const NTH = /^계정 (\d{1,3})$/; export const mailOf = (s) => (/^[^\s,@]{1,64}@[^\s,@]{1,190}$/.test(s || '') && s.length <= 100 ? s : '');
async function labelOf(query, account, email = '') {
  if (!account) return email;
  const label = (p) => p?.properties?.계정?.select?.name || '';
  // 새 줄 50개에서 가장 많은 이름을 따른다(같으면 이메일 · 새 줄). 선택지의 이름을 바꾸면 모든 줄이 바뀌지만 한 쪽에만 붙인 이름은 한 줄이다. 도구가 붙인 이름(번호 · 옛 이메일)은 이메일로 센다.
  const mine = (await query({ filter: { property: '계정 ID', rich_text: { equals: account } }, sorts: [{ timestamp: 'created_time', direction: 'descending' }], page_size: 50 })).results; const names = mine.map(label).filter(Boolean).map((x) => (email && (NTH.test(x) || mailOf(x)) ? email : x));
  const n = (x) => names.filter((y) => y === x).length + (x === email ? 0.5 : 0); const best = names.reduce((a, x) => (a && n(a) >= n(x) ? a : x), ''); if (email || mine.length) return best || email;
  const find = async (filter) => (await query({ filter, page_size: 1 })).results[0];
  const seen = []; let top = 0;
  for (let i = 0; i < 20; i += 1) {
    const p = await find({ and: [{ property: '계정 ID', rich_text: { is_not_empty: true } }, ...seen.map((x) => ({ property: '계정 ID', rich_text: { does_not_equal: x } }))] }); if (!p) break;
    seen.push(plainOf(p.properties?.['계정 ID'])); top = Math.max(top, Number(NTH.exec(label(p))?.[1]) || 0);
  }
  return `계정 ${Math.max(top, seen.length) + 1}`;
}

/** 지금 기록의 말과 노션의 쪽을 견준다 → 덮지 않을 쪽(frozen) · 다시 써도 되는 쪽(open) · 써야 할 쪽(parts). */
export function planOf(talks, rows, ours, max = PART) {
  const at = new Map(); talks.forEach((t, i) => (t.keys || []).forEach(([k, n]) => { if (!at.has(k)) at.set(k, Array.from({ length: n + 1 }, (_, m) => i + m)); })); talks.forEach((t, i) => at.set(t.id, [i]));
  const whole = (x) => x.ids.length > 0 && x.ids.every((id) => at.has(id));
  const frozen = rows.filter((x) => x.gone || !ours(x) || !whole(x)); const open = rows.filter((x) => !frozen.includes(x));
  // 덮지 않을 쪽에 이미 있는 말. 쓰다가 멈춘 쪽은 무엇이 들었는지 모르므로 세지 않는다(겹치더라도 잃지 않게).
  const there = new Map(frozen.filter((x) => !x.busy).flatMap((x) => x.ids.flatMap((id) => (at.get(id) || []).map((i) => [i, x]))));
  // 덮지 않을 쪽의 앞과 뒤는 한 쪽에 섞지 않는다. 그 쪽의 말들 사이에 낀 말은 뒤에 모은다 — 낄 때마다 끊으면 말 하나짜리 쪽이 쏟아진다.
  const runs = [[]]; let now = null; talks.forEach((t, i) => { const x = there.get(i); if (!x) runs.at(-1).push(t); else if (x !== now) { runs.push([]); now = x; } });
  // 담긴 말의 차례대로 짝짓는다 — 말이 가운데에 끼어들어 경계가 밀려도 쪽의 차례가 대화의 차례와 같고, 쪽끼리 서로의 말을 기다리는 고리가 생기지 않는다.
  const parts = runs.flatMap((l) => partsOf(l, max)); const head = (x) => x.ids.reduce((m, id) => Math.min(m, ...at.get(id)), Infinity); const line = open.map((x) => [head(x), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x); parts.forEach((p, i) => { p.row = line[i]; });
  return { frozen, parts, at, spare: line.slice(parts.length) };                   // spare = 그 말을 다른 쪽이 모두 담는다
}

/**
 * 세션 하나를 올린다. 바뀐 쪽만 쓴다.
 * @param {object} o  api=connect() · db · talks=cleanTalks() · meta={ session, title, branch, url, account, email } · state(이 컨테이너의 기억 — 노션의 목록에 늦게 나오는 줄과 휴지통에 넣은 줄을 안다) · done(대화를 다 올렸다 — 이름은 그 뒤에 바꾼다)
 */
export async function pushSession({ api, db, talks, meta, state = {}, save = () => {}, max = PART, done = () => {} }) {
  const { call } = api; const r = { made: 0, wrote: 0, same: 0, frozen: 0, unnamed: 0 };
  if (!talks.length) { done(r); return r; }
  const query = (body) => call('POST', `/v1/data_sources/${db}/query`, { page_size: 100, ...body }, true);
  // 키가 바뀌었을 수 있다 — 매번 묻는다. 앞의 연결이 쓴 쪽도 우리 것이다.
  const who = await call('GET', '/v1/users/me'); if (who.type !== 'bot') throw new Error('노션 연결(통합)의 키가 아닙니다'); const bots = state.bots = [...new Set([...(state.bots || []), who.id])];
  const load = async () => {
    const found = new Map();
    for (let at; ;) { const j = await query({ filter: { property: '세션', rich_text: { equals: meta.session } }, ...(at ? { start_cursor: at } : {}) }); for (const p of j.results) if (!p.in_trash) found.set(p.id, rowOf(p)); if (!j.has_more) break; at = j.next_cursor; }
    // 방금 만든 줄은 목록에 늦게 나올 수 있고, 휴지통에 넣은 줄은 나오지 않는다.
    for (const k of state.rows || []) if (!found.has(k.id)) { let p = null; try { p = await call('GET', `/v1/pages/${k.id}`); } catch (e) { if (e.status !== 404) throw e; } found.set(k.id, p && !p.in_trash ? rowOf(p) : { ...k, ids: k.ids || [], gone: true }); }
    return [...found.values()].sort((a, b) => a.no - b.no);
  };
  const rows = await load(); const remember = () => { state.rows = rows.map(({ id, no, ids, busy }) => ({ id, no, ids, busy })); save(); }; remember();
  const { frozen, parts, at, spare } = planOf(talks, rows, (x) => bots.includes(x.by), max); r.frozen = frozen.length;

  // 다시 쓸 쪽들이 가진 번호를 대화의 차례대로 나눠 준다. 덮지 않을 쪽의 번호는 두므로, 그 쪽이 끼면 어긋날 수 있다('시작' 칸은 늘 맞다).
  let top = 0; const mine = parts.filter((p) => p.row); const nos = mine.map((p) => p.row.no).sort((a, b) => a - b); mine.forEach((p, i) => { p.no = top = Math.max(top + 1, nos[i]); });
  const named = (no) => ({ 이름: { title: [{ text: { content: `${meta.title.slice(0, 200)}${no > 1 ? ` (${no})` : ''}` } }] }, 차례: { number: no } });
  const place = (o) => ({ 자리: text(JSON.stringify(o)) });
  const props = (p) => ({ 시작: date(p.start), 마지막: date(p.end), '사용자 말': { number: p.said }, 브랜치: text(meta.branch) });
  // 쪽을 만들 때마다 묻는다 — 기억해 두면, 올리는 사이에 노션에서 바꾼 이름을 뒤의 쪽들이 옛 이름으로 되살린다. 이메일을 모르면 이 세션의 앞쪽을 따른다(목록이 늦어도 번호가 갈리지 않게).
  const labelled = async () => { const name = (!meta.email && rows.find((x) => x.label)?.label) || await labelOf(query, meta.account, meta.email); return name ? { 계정: { select: { name } } } : {}; };
  const create = async (p, no) => {
    const label = await labelled();
    const body = { parent: { type: 'data_source_id', data_source_id: db }, properties: { ...named(no), 세션: text(meta.session), 링크: { url: meta.url || null }, '계정 ID': text(meta.account), ...label, ...props(p), ...place({ ids: p.ids.join(' '), busy: 1 }) } };
    for (let n = 0; ; n += 1) {
      try { return rowOf(await call('POST', '/v1/pages', body)); } catch (e) {
        if (!e.lost || n >= 3) throw e; await sleep(api.retry);                             // 답만 잃었을 수 있다 — 만들어졌는지 보고 다시 만든다
        const had = (await load()).find((x) => x.no === no && !rows.some((y) => y.id === x.id)); if (had) return had;
      }
    }
  };
  /** 쓰기 직전에 다시 본다 — 그사이 사람이 고쳤거나 지웠으면 쓰지 않는다. */
  const guard = async (id) => { const p = await call('GET', `/v1/pages/${id}`); if (p.in_trash || !bots.includes(p.last_edited_by?.id)) throw Object.assign(new Error('그사이 노션에서 고친 쪽입니다 — 다음 답변 때 새 쪽으로 잇습니다'), { stop: true }); };
  /** 글을 바꾸기 전에 '쓰는 중' 과 들어갈 말을 먼저 적는다 — 멈추면 다음 실행이 이 쪽을 믿지 않고, 말이 다 없으면 덮지도 않는다. */
  const busy = async (row, ids) => { if (row.busy && ids.every((id) => row.ids.includes(id))) return; const all = [...new Set([...row.ids, ...ids])]; await call('PATCH', `/v1/pages/${row.id}`, { properties: place({ ids: all.join(' '), busy: 1 }) }, true); Object.assign(row, { ids: all, busy: true, sum: '' }); remember(); };
  const send = async (row, ids, md, over, last = false) => {
    try { await call('PATCH', `/v1/pages/${row.id}/markdown`, { markdown_version: 'v2', ...(over ? { type: 'replace_content', replace_content: { new_str: md } } : { type: 'insert_content', insert_content: { content: md, position: { type: 'end' } } }) }); } catch (e) {
      if (![400, 413].includes(e.status) || last) throw e;                                  // 크기나 모양을 받지 않았다 — 반으로 나누고, 더 못 나누면 코드 상자에 원문 그대로
      const half = splitMd(md, { bytes: Math.max(1500, Math.ceil(Buffer.byteLength(md) / 2)), lines: Math.max(12, Math.ceil(md.split('\n').length / 2)) });
      if (half.length < 2 || half.some((x) => x.length >= md.length)) { await send(row, ids, asText(md), over, true); return; }
      for (let i = 0; i < half.length; i += 1) await send(row, ids, half[i], over && i === 0);
    }
  };

  // 말을 받는 쪽을 먼저, 내주는 쪽을 나중에 쓴다 — 사이에 멈춰도 그 말이 어느 쪽에든 남는다.
  // 같은 말인지는 번호의 글자가 아니라 말의 자리(at)로 본다 — 쪽에는 늦은 답의 번호로, 지금 기록에는 제 번호로 적혀 있을 수 있다.
  const left = [...parts]; const has = (p, i) => p.ids.includes(talks[i].id); const waits = (p) => p.row?.ids.some((id) => (at.get(id) || []).some((i) => !has(p, i) && left.some((q) => q !== p && has(q, i))));
  while (left.length) {
    const free = left.findIndex((x) => !waits(x)); const [p] = left.splice(Math.max(0, free), 1); let no = 0;
    if (free < 0) { no = p.no; spare.push(p.row); p.row = undefined; }                  // 서로 주고받는 고리 — 어느 쪽을 먼저 덮어도 말이 빈다. 새 쪽에 쓰고 헌 쪽은 끝에 치운다
    const segs = toNotion(p.md, { title: '', page: () => '', file: () => '' }).segs.map((s) => s.md ?? '').join('\n\n'); const sum = sha(`${FORM}\0${segs}`); let { row } = p;
    if (row && row.sum === sum && row.ids.join() === p.ids.join()) {
      if (row.no !== p.no) { await guard(row.id); await call('PATCH', `/v1/pages/${row.id}`, { properties: named(p.no) }, true); row.no = p.no; remember(); }
      r.same += 1; continue;
    }
    if (!row) { row = await create(p, no || Math.max(top, ...rows.map((x) => x.no)) + 1); rows.push(row); r.made += 1; remember(); }
    const list = splitMd(segs);
    for (let n = 0; ; n += 1) {
      try {
        await guard(row.id); await busy(row, p.ids); for (let k = 0; k < list.length; k += 1) await send(row, p.ids, list[k], k === 0);
        await call('PATCH', `/v1/pages/${row.id}`, { properties: { ...props(p), ...(p.no && p.no !== row.no ? named(p.no) : {}), ...place({ ids: p.ids.join(' '), sum }) } }, true); break;
      } catch (e) { if (!e.lost || n >= 3) throw e; await sleep(api.retry * 2 ** n); }       // 어디까지 들어갔는지 모른다 — 이 쪽을 처음부터 다시 쓴다
    }
    Object.assign(row, { ids: p.ids, busy: false, sum, no: p.no || row.no }); r.wrote += 1; remember();
  }
  for (const x of spare) { await guard(x.id); rows.splice(rows.indexOf(x), 1); remember(); await call('PATCH', `/v1/pages/${x.id}`, { in_trash: true }, true); }   // 기억에서 먼저 뺀다 — 거꾸로면 우리가 치운 쪽을 다음에 '사람이 휴지통에 넣은 쪽' 으로 본다
  // 번호로 붙였던 이름을 이메일로 바꾼다. 글을 다 올린 뒤에 하고, 안 되면 적어만 두고 다음 답변 때 다시 한다 — 이름 때문에 말이 막히면 안 된다. 사람이 고친 쪽은 두고 본다.
  // 시작하는 쪽을 답변마다 하나씩 옮긴다 — 늘 안 되는 쪽이나 시한에 걸리는 쪽이 나머지를 막지 않게.
  done(r); let properties; const old = meta.email ? rows.filter((x) => !x.gone && bots.includes(x.by) && NTH.test(x.label)) : []; const from = (state.turn || 0) % (old.length || 1); if (old.length) { state.turn = from + 1; save(); }
  for (const x of [...old.slice(from), ...old.slice(0, from)].slice(0, 20)) {
    if (r.unnamed > 2) break;
    try { properties ??= await labelled(); await guard(x.id); await call('PATCH', `/v1/pages/${x.id}`, { properties }, true); } catch (e) { r.unnamed += 1; r.why = e.message; }
  }
  return r;
}

/* ── 훅 ── */

/**
 * 기록 파일은 늦게 쓰인다(공식 문서). 마지막 답이 들어올 때까지 잠깐 기다리고, 그래도 없으면 훅이 받은 글로 채운다.
 * since = 훅이 불린 때. 글이 같아도 그 뒤에 다른 말이 (훅이 불리기 전에) 있었으면 앞 차례의 답이다.
 */
export async function readTalks(file, last = '', { wait = 15_000, since = Date.now() } = {}) {
  const whole = flat(last);
  for (const end = Date.now() + wait; ;) {
    const t = await readTranscript(file, { merge: false }); const l = t.talks;
    const hit = (x, i) => x.who === 'Claude' && !!flat(x.text) && whole.endsWith(flat(x.text)) && !l.slice(i + 1).some((y) => Date.parse(y.at) < since - 2000);   // 끝이 같으면 들어온 것이다(답 하나가 여러 줄로 나뉜다)
    if (!whole || l.some((x, i) => i >= l.length - 12 && hit(x, i))) return t;
    if (Date.now() > end) { l.push({ id: lateId(l.at(-1)?.id, whole), at: new Date(since).toISOString(), who: 'Claude', text: plainText(last), tools: {} }); return t; }
    await sleep(500);
  }
}

const readPid = (f) => { try { return Number(fs.readFileSync(f, 'utf8')) || 0; } catch { return 0; } };
const alive = (f, ms) => { try { return Date.now() - fs.statSync(f).mtimeMs < ms && (!readPid(f) || process.kill(readPid(f), 0)); } catch { return false; } };
/** 한 세션에 하나만 돈다. 겹치면 앞의 것이 끝나기를 기다린다 — 그 뒤에 읽는 기록에는 새 말까지 들어 있다. */
export async function lockOn(file, wait) {
  const grab = (f) => { try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; return false; } }; const broom = `${file}.clean`;
  for (const end = Date.now() + wait; ;) {
    if (grab(file)) return true;
    // 죽은 잠금은 빗자루를 쥔 하나만 치운다 — 저마다 지우면 남이 방금 새로 쥔 잠금까지 지운다.
    if (!alive(file, 15 * 60_000)) { if (grab(broom)) { try { if (!alive(file, 15 * 60_000)) fs.rmSync(file, { force: true }); } finally { fs.rmSync(broom, { force: true }); } continue; } if (!alive(broom, 10_000)) fs.rmSync(broom, { force: true }); }
    if (Date.now() > end) return false; await sleep(300);
  }
}

/** 못 올린 까닭 → 사용자가 할 일. 키가 저장되지 않은 환경에서는 401 이 아니라 연결부터 막힌다(lost). */
export const hintOf = (e) => ([401, 403].includes(e.status) ? '이 환경에 노션 키(네트워크 비밀 api.notion.com)가 없거나 맞지 않습니다. ' : e.status === 404 ? '노션의 세션 대화 데이터베이스에 연결이 추가돼 있는지 확인해야 합니다. ' : e.lost && !e.status ? '이 환경에 노션 키(네트워크 비밀 api.notion.com)가 저장돼 있지 않으면 연결부터 막힙니다. ' : '');

async function main() {
  // 맥북의 세션은 맥북의 도구가 볼트째 올린다(docs/OBSIDIAN.md). 여기서는 컨테이너와 함께 사라지는 것만 맡는다.
  if (process.env.CLAUDE_CODE_REMOTE !== 'true') return;
  const since = Date.now();
  const db = arg('db'); if (!/^[0-9a-f-]{32,36}$/i.test(db)) throw new Error('--db 를 주세요');
  const base = arg('api') || undefined; if (base && !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('--api 는 시험용 127.0.0.1 만 됩니다');
  let hook = {}; try { hook = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { /* 손으로 돌렸다 */ }
  const file = arg('file') || hook.transcript_path || ''; const session = (process.env.CLAUDE_CODE_REMOTE_SESSION_ID || hook.session_id || path.basename(file, '.jsonl')).replace(/^cse_/, 'session_'); if (!/^[\w-]{8,100}$/.test(session)) throw new Error('세션 번호의 꼴이 다릅니다');
  const ending = hook.hook_event_name === 'SessionEnd'; const dir = path.join(os.homedir(), '.claude', 'the-dvc-session-log'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = path.join(dir, `${session}.json`); const lock = `${at}.lock`; const logFile = path.join(dir, 'log.txt'); const hide = hider(process.env.CLAUDE_CODE_USER_EMAIL);   // 노션의 오류 문구가 받은 값을 되풀이할 수 있다 — 기록 · 알림도 가린다
  const log = (s) => { try { if (fs.existsSync(logFile) && fs.statSync(logFile).size > 500_000) fs.renameSync(logFile, `${logFile}.old`); fs.appendFileSync(logFile, `${kst(new Date().toISOString()).slice(0, 19).replace('T', ' ')} ${hook.hook_event_name || '손으로'} ${hide(s)}\n`); } catch { /* 기록을 못 남겨도 세션은 막지 않는다 */ } };
  if (!fs.existsSync(file)) { log(`대화 기록 파일이 없습니다: ${file || '(훅이 주지 않음)'}`); return; }
  let mine = false; const free = () => { if (mine) fs.rmSync(lock, { force: true }); mine = false; };
  let state = { db }; const save = () => { fs.writeFileSync(`${at}.tmp`, JSON.stringify(state)); fs.renameSync(`${at}.tmp`, at); };
  const failed = (e) => {
    log(`못 올림 — ${e.message}`); state.fails = (state.fails || 0) + 1; const key = [401, 403].includes(e.status);
    // 세션이 끝날 때의 알림은 아무도 읽지 못한다 — 다음에 열릴 때를 위해 남겨 둔다.
    if (!ending && !state.told && (key || e.status === 404 || state.fails >= 3)) {
      state.told = true;
      fs.writeSync(1, JSON.stringify({ systemMessage: `이 세션의 대화가 노션에 올라가지 않고 있습니다(${hide(e.message).slice(0, 200)}). ${hintOf(e)}사용자에게 다음 답변에서 한 번만 알려 주세요(docs/OBSIDIAN.md '세션 대화').` }));
    }
    try { save(); } catch { /* 디스크가 찼다 */ }
  };
  // 세션이 끝날 때는 훅의 시한(60초) 안에 스스로 멈춘다. 다 못 써도 다음에 열릴 때 이 쪽을 다시 쓴다.
  let up = false; setTimeout(() => { if (mine && up) log('계정 이름을 바꾸다 시간이 다 되었습니다 — 대화는 다 올렸습니다'); else if (mine) failed(new Error('시간이 다 되어 멈췄습니다')); free(); process.exit(0); }, ending ? 55_000 : 10 * 60_000).unref();
  mine = await lockOn(lock, ending ? 45_000 : 5 * 60_000); if (!mine) { log('앞의 올리기가 아직 돕니다 — 다음 답변 때 함께 올립니다'); return; }
  try { const j = JSON.parse(fs.readFileSync(at, 'utf8')); if (j.db === db) state = j; } catch { /* 처음이거나 깨졌다 — 노션의 목록으로 다시 찾는다 */ }
  try {
    // StopFailure 의 마지막 글은 답이 아니라 오류의 이름이다.
    const t = await readTalks(file, hook.hook_event_name === 'Stop' ? String(hook.last_assistant_message || '') : '', { since });
    const talks = cleanTalks(t.talks, hide); const first = t.talks.find((x) => x.who === '사용자'); const id = process.env.CLAUDE_CODE_ACCOUNT_UUID;
    const meta = { session, title: hide(t.title || (first && line1(first.text)) || session).slice(0, 60), branch: hide(t.branch), url: session.startsWith('session_') ? `https://claude.ai/code/${session}` : '', account: id ? sha(id).slice(0, 8) : '', email: mailOf(process.env.CLAUDE_CODE_USER_EMAIL) };
    const done = (r) => { up = true; state.fails = 0; state.told = false; save(); log(`말 ${talks.length} · 새 쪽 ${r.made} · 쓴 쪽 ${r.wrote} · 그대로 ${r.same}${r.frozen ? ` · 덮지 않은 쪽 ${r.frozen}` : ''}`); };
    const r = await pushSession({ api: connect({ token: PLACEHOLDER, base, timeout: 60_000, hide }), db, talks, meta, state, save, done }); if (r.unnamed) { save(); log(`계정 이름을 못 바꾼 쪽 ${r.unnamed} — ${r.why}`); }
  } catch (e) { failed(e);
  } finally { free(); }
}

if (isMainModule(import.meta)) main().catch((e) => { console.error(`[session-hook] ${e.message}`); }).finally(() => { process.exitCode = 0; });
