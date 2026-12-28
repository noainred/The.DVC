#!/usr/bin/env node
/**
 * scripts/obsidian/sessions.mjs — Claude Code 세션을 노트로 만든다(볼트의 `15 Claude 세션` 폴더 하나만 쓴다 — 장부도 따로).
 *
 *  · 클라우드 세션(--cloud): 미리 받아 둔 JSON. 전체 대화가 아니라 **턴이 끝날 때의 보고**다 — 노트마다 그렇게 적는다.
 *  · 이 컴퓨터의 세션(--local ~/.claude/projects): 사용자의 말과 Claude 의 답을 그대로 담는다. 도구 출력은 담지 않고 몇 번 썼는지만 적는다.
 *  · 비밀로 보이는 값은 **글을 받자마자** 가린다(redact.mjs) — 세션 제목이 파일 이름이 되므로 본문만 가리면 이름에 남는다.
 *  · **결과는 볼트에만 쓴다. 저장소에 올리지 않는다.**
 *  · 재료에서 사라진 세션의 노트는 지우지 않고 목록에도 남긴다(장부의 `past`) — Claude Code 는 오래된 로컬 기록을 스스로 지우고, 클라우드 JSON 은 다시 받을 때 옛 세션이 빠질 수 있다.
 *
 * 사용: node sessions.mjs --out <볼트 안의 폴더>/15\ Claude\ 세션 --prs <prs.json> [--cloud <cloud-sessions.json>] [--local <projects 폴더>] [--match <정규식>] [--dry]
 *   로컬 세션은 작업 폴더 경로에 `dvc` 가 있거나 제목 · 사용자의 말에 `the dvc` 가 있으면 담는다(--match 로 바꾼다).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { redact } from './redact.mjs';
import { cell, escapeText, frontmatter, guardMarkdown, noteName } from './text.mjs';
import { loadLedger, report, syncFiles } from './vault.mjs';
import { isMainModule } from '../../server/src/util/isMainModule.js';
import { arg, flag } from './cli.mjs';

const PART_MAX = 200_000;
const kst = (iso) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString();
const day = (iso) => kst(iso).slice(0, 10); const okTime = (iso) => typeof iso === 'string' && Number.isFinite(Date.parse(iso)); const min = (iso) => kst(iso).slice(0, 16).replace('T', ' ');
const STATUS = { COMPLETED: '끝남', BLOCKED: '답 기다림', REVIEW_READY: '검토할 것 있음', WORKING: '진행 중', FAILED: '오류로 멈춤' };
/** 옮긴 글의 제목은 노트의 제목보다 아래로 내린다(목차가 섞이지 않게). */
const lower = (md, by) => { let fence = ''; return md.split('\n').map((l) => { const f = /^\s*(`{3,}|~{3,})/.exec(l); if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = ''; return l; } return fence ? l : l.replace(/^(#{1,6})(?=\s)/, (h) => '#'.repeat(Math.min(6, Math.max(4, h.length + by)))); }).join('\n'); };
const prName = (p) => noteName(`PR ${p.number} ${noteName(p.title, 55)}`, 90);

/** 기록 한 줄에서 사람이 읽을 글만. 시스템이 끼워 넣은 덩어리와 도구 결과는 뺀다. */
export function plainText(content) {
  const t = typeof content === 'string' ? content : (Array.isArray(content) ? content.filter((x) => x?.type === 'text').map((x) => x.text).join('\n\n') : '');
  return t.replace(/<(system-reminder|command-message|command-args|local-command-\w+|task-notification|agent-message)\b[^>]*>[\s\S]*?<\/\1[^>]*>/g, '').replace(/<command-name>([^<]*)<\/command-name>/g, '$1').replace(/<\/?pasted_content[^>]*>|<artifact-content-authored-by-others\/>/g, '').trim();
}

/**
 * Claude 의 글 가운데 'text' 가 아닌 꼴로 남는 것 — 화면에 보인 글만이다(속생각은 담지 않는다).
 *  · 일하는 도중에 쓴 긴 글은 화면에 짧게 줄여 보이고, 기록에는 그 줄인 글만 thinkingDisplay 'updates' 인 줄에 남는다.
 *  · 일하는 도중에 온 말에 바로 보낸 짧은 답은 훅이 붙인 글 안에 따옴표로 남는다.
 */
const shown = (o) => {
  if (o.type === 'assistant' && o.thinkingDisplay === 'updates' && Array.isArray(o.message?.content)) return o.message.content.filter((x) => x?.type === 'thinking' && x.thinking).map((x) => x.thinking.trim()).join('\n\n');
  if (o.type !== 'attachment' || o.attachment?.type !== 'hook_additional_context') return ''; const c = o.attachment.content;
  for (const x of Array.isArray(c) ? c : [c]) { const m = /^The user has read this reply of yours: "([\s\S]{1,20000})"$/.exec(typeof x === 'string' ? x.split('\nTreat the reply as said.')[0].trim() : ''); if (m) return m[1]; } return '';
};

/** 로컬 기록 파일 하나 → { id, title, cwd, branch, talks:[{id, at, who, text, tools}] }. 큰 파일(수십 MB)이라 한 줄씩 읽는다. merge=false 면 잇단 답을 합치지 않는다(말 하나가 나중에 길어지지 않는다). */
export async function readTranscript(file, { merge = true } = {}) {
  const r = { id: path.basename(file, '.jsonl'), title: '', cwd: '', branch: '', talks: [], bad: 0 }; let apart = false;   // apart = 사이에 알림이 끼었다 — 앞의 답에 이어 붙이지 않는다
  for await (const line of readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
    if (!line) continue;
    let o; try { o = JSON.parse(line); } catch { r.bad += 1; continue; }
    if (o.cwd && !r.cwd) r.cwd = o.cwd;
    if (o.gitBranch && o.gitBranch !== 'HEAD') r.branch = o.gitBranch;
    const title = o.customTitle || o.aiTitle || (o.type === 'summary' ? o.summary : ''); if (typeof title === 'string' && title && (!r.title || o.customTitle)) r.title = title;
    if (o.isSidechain) continue;
    // Claude 가 일하는 중에 보낸 말은 user 줄이 아니라 첨부(queued_command)로만 남는다. 같은 꼴로 오는 알림 · 하위 에이전트의 보고는 사용자의 말이 아니다.
    const queued = o.type === 'attachment' && o.attachment?.type === 'queued_command' ? o.attachment : null;
    if (queued ? queued.origin?.kind !== 'human' : o.isMeta) { apart = true; continue; }
    const seen = shown(o); if (!queued && !seen && o.type !== 'user' && o.type !== 'assistant') continue;
    if (!okTime(o.timestamp)) { r.bad += 1; continue; }
    const content = queued ? queued.prompt : o.message?.content; const pics = Array.isArray(content) && (queued || o.type === 'user') ? content.filter((x) => x?.type === 'image').length : 0;
    const text = [seen, plainText(content), pics ? `(그림 ${pics}장)` : ''].filter(Boolean).join('\n\n'); const last = r.talks[r.talks.length - 1];
    const tools = o.type === 'assistant' && Array.isArray(o.message?.content) ? o.message.content.filter((x) => x?.type === 'tool_use').map((x) => x.name) : [];
    if (tools.length && last) for (const t of tools) last.tools[t] = (last.tools[t] || 0) + 1;
    // 선택지로 물은 것의 답은 도구 결과 안에 있다 — 사용자의 결정이라 글로 옮긴다.
    const answers = o.type === 'user' && o.toolUseResult && typeof o.toolUseResult.answers === 'object' ? Object.entries(o.toolUseResult.answers || {}) : [];
    const idOf = (x) => crypto.createHash('sha1').update(String(x)).digest('hex').slice(0, 12); const id = idOf(queued?.source_uuid || o.uuid || line);
    const was = queued?.source_uuid ? { was: idOf(o.uuid || line) } : {};                 // 2026-12-28 앞의 판이 이 말에 준 번호 — 그 번호로 올라간 쪽을 남의 쪽으로 보면 같은 대화를 또 올린다
    if (answers.length) { r.talks.push({ id, at: o.timestamp, who: '사용자', text: answers.map(([q, a]) => `- 질문: ${q}\n  - 고른 답: ${Array.isArray(a) ? a.join(', ') : a}`).join('\n'), tools: {} }); continue; }
    if (!text) { if (o.type === 'user' && !Array.isArray(content)) apart = true; continue; }
    const who = o.isCompactSummary || /^This session is being continued from a previous conversation/.test(text) ? '앞 대화 요약' : o.type === 'assistant' || seen ? 'Claude' : '사용자';
    if (merge && last && last.who === who && who === 'Claude' && !apart && !Object.keys(last.tools).length) last.text += `\n\n${text}`; else r.talks.push({ id, ...was, at: o.timestamp, who, text, tools: {} });
    apart = false;
  }
  return r;
}

const quote = (s) => s.split('\n').map((l) => `> ${l}`).join('\n');
const toolLine = (t) => { const e = Object.entries(t).sort((a, b) => b[1] - a[1]); return e.length ? `\n\n*도구: ${e.slice(0, 8).map(([k, n]) => `${k.replace(/^mcp__/, '').replace(/_/g, '\\_')} ${n}번`).join(' · ')}${e.length > 8 ? ' …' : ''}*` : ''; };
export const talkMd = (t) => (t.who === 'Claude' ? `### ${min(t.at).slice(11)} Claude\n\n${guardMarkdown(lower(t.text, 2))}` : `### ${min(t.at).slice(11)} ${t.who}\n\n> [!${t.who === '사용자' ? 'quote' : 'abstract'}]${t.who === '사용자' ? '' : '-'} ${t.who}\n${quote(guardMarkdown(lower(t.text, 2)))}`) + toolLine(t.tools);

/** past = 앞선 갱신에서 만든 세션 { 세션 id: { kind, at, row, files } } — 이번 재료에 없는 세션은 이 값으로 목록에 남긴다. */
export function buildSessions({ cloud: cloud0 = [], local: local0 = [], prs = [], past = {} }) {
  const notes = new Map(); const used = new Set(); let hidden = 0;
  const safe = (s) => { const r = redact(s); hidden += r.hidden; return r.text; };
  const cloud = cloud0.filter((s) => okTime(s.created)).map((s) => ({ ...s, updated: okTime(s.updated) ? s.updated : s.created, title: safe(s.title || '제목 없음'), needs: safe(s.needs || ''), reports: (s.reports || []).filter((r) => okTime(r.at)).map((r) => ({ ...r, text: safe(r.text || '') })) }));
  const local = local0.map((s) => ({ ...s, title: safe(s.title), talks: s.talks.map((t) => ({ ...t, text: safe(t.text) })) }));
  const add = (folder, name, fm, text) => { const r = redact(text); hidden += r.hidden; notes.set(`${folder}/${name}.md`, `${frontmatter(fm)}${r.text.replace(/\n{4,}/g, '\n\n\n').trimEnd()}\n`); };
  const uniq = (name, id) => { let n = noteName(name, 80); if (used.has(n.toLowerCase())) n = noteName(`${n} ${id.slice(-6)}`, 90); used.add(n.toLowerCase()); return n; };
  const prOf = new Map();
  for (const p of prs) for (const m of new Set([...(p.body || '').matchAll(/claude\.ai\/code\/(session_\w+)/g)].map((x) => x[1]))) { if (!prOf.has(m)) prOf.set(m, []); prOf.get(m).push(p); }
  const prList = (id) => (prOf.get(id) || []).sort((a, b) => a.number - b.number);
  const prMd = (l) => l.map((p) => `- ${day(p.mergedAt || p.createdAt)} [[${prName(p)}|#${p.number}]] ${escapeText(p.title)}${p.state === 'merged' ? '' : p.state === 'open' ? ' (열림)' : ' (닫힘)'}`).join('\n');

  const row = {}; const has = new Set([...cloud.map((s) => s.id), ...local.filter((s) => s.talks.length).map((s) => s.id)]);
  for (const [id, v] of Object.entries(past)) if (!has.has(id)) { row[id] = v; for (const f of v.files) used.add(path.posix.basename(f, '.md').toLowerCase()); }
  for (const s of [...cloud].sort((a, b) => a.created.localeCompare(b.created))) {
    const url = `https://claude.ai/code/${s.id}`; const st = STATUS[s.status] || s.status || '모름';
    if (s.kind !== 'DVC') { row[s.id] = { kind: '그 밖', at: s.created, files: [], row: `- ${day(s.created)} [${escapeText(s.title)}](${url})` }; continue; }
    const ps = prList(s.id); const name = uniq(`세션 ${day(s.created)} ${s.title}`, s.id);
    const whole = s.more ? '이 노트에는 **턴이 끝날 때의 보고** 가운데 최근 것만 있습니다. 전체 대화는 위 링크에서 보세요.' : '이 노트에는 **턴이 끝날 때의 보고** 가 모두 있습니다. 오간 말 전체는 위 링크에서 보세요.';
    add('클라우드', name, { tags: ['the-dvc', '세션', '세션/클라우드'], 만든날: day(s.created), 마지막: min(s.updated), 상태: st, 보고: s.reports.length, PR: ps.length },
      `# ${escapeText(s.title)}\n\n- [Claude 에서 이 세션 열기](${url})\n- 시작 ${min(s.created)} · 마지막 ${min(s.updated)} · 상태 ${st}${s.needs ? `\n- 받아 온 때 남아 있던 조치: ${escapeText(s.needs)}` : ''}\n\n> [!info] 담은 범위\n> ${whole}\n\n${ps.length ? `## 이 세션이 만든 PR ${ps.length}건\n\n${prMd(ps)}\n\n` : ''}## 보고 ${s.reports.length}건\n\n${s.reports.map((r) => `### ${min(r.at)}${r.err ? ' (오류로 끝남)' : ''}\n\n${guardMarkdown(lower(r.text || '(글 없이 끝난 턴)', 2))}`).join('\n\n---\n\n')}`);
    row[s.id] = { kind: '클라우드', at: s.created, files: [`클라우드/${name}.md`], row: `| ${day(s.created)} | [[${name}]] | ${st} | ${s.reports.length} | ${ps.length || ''} |` };
  }
  const lost = [...prOf.keys()].filter((id) => !row[id]).map((id) => ({ id, ps: prList(id) })).sort((a, b) => a.ps[0].number - b.ps[0].number);

  for (const s of [...local].sort((a, b) => (a.talks[0]?.at || '').localeCompare(b.talks[0]?.at || ''))) {
    if (!s.talks.length) continue;
    const title = s.title || s.talks.find((t) => t.who === '사용자')?.text.split('\n')[0].slice(0, 60) || s.id;
    const days = new Map(); for (const t of s.talks) { const d = day(t.at); if (!days.has(d)) days.set(d, []); days.get(d).push(t); }
    const parts = [];
    for (const [d, talks] of days) { let cur = []; let n = 0; for (const t of talks) { const md = talkMd(t); if (n + md.length > PART_MAX && cur.length) { parts.push({ d, cur }); cur = []; n = 0; } cur.push(md); n += md.length; } parts.push({ d, cur }); }
    const names = parts.map((p, i) => uniq(`맥북 세션 ${p.d} ${title}${parts.filter((x) => x.d === p.d).length > 1 ? ` ${parts.slice(0, i + 1).filter((x) => x.d === p.d).length}` : ''}`, `${s.id}${i}`));
    parts.forEach((p, i) => add('맥북', names[i], { tags: ['the-dvc', '세션', '세션/맥북'], 날짜: p.d, 작업폴더: s.cwd }, `# ${escapeText(title)} (${p.d})\n\n맥북에서 한 세션의 대화입니다. 도구의 출력은 빼고 몇 번 썼는지만 적었습니다.${names.length > 1 ? `\n\n${i ? `앞: [[${names[i - 1]}]]` : ''}${i && names[i + 1] ? ' · ' : ''}${names[i + 1] ? `뒤: [[${names[i + 1]}]]` : ''}` : ''}\n\n${p.cur.join('\n\n')}`));
    row[s.id] = { kind: '맥북', at: s.talks[0].at, files: names.map((n) => `맥북/${n}.md`), row: `| ${day(s.talks[0].at)} | ${cell(names.map((n, i) => `[[${n}|${i ? parts[i].d.slice(5) : n}]]`).join(' · '))} | ${s.talks.filter((t) => t.who === '사용자').length} |` };
  }
  const rowsOf = (k) => Object.values(row).filter((v) => v.kind === k).sort((a, b) => b.at.localeCompare(a.at)).map((v) => v.row); const localRows = rowsOf('맥북'); const rows = rowsOf('클라우드'); const others = rowsOf('그 밖');
  add('.', 'DVC 세션 목록', { tags: ['the-dvc', '목록', '세션'] }, `# DVC 세션 목록\n\nthe DVC 를 만들며 연 Claude Code 세션입니다. 비밀로 보이는 값은 \`[가림]\` 으로 바꿔 담았습니다.\n\n${localRows.length ? `## 맥북 세션 ${localRows.length}개 — 대화 전체\n\n| 시작 | 세션 | 사용자 말 |\n|---|---|---:|\n${localRows.join('\n')}\n\n` : ''}${rows.length ? `## 클라우드 세션 ${rows.length}개 — 턴마다의 보고\n\n| 만든 날 | 세션 | 상태 | 보고 | PR |\n|---|---|---|---:|---:|\n${rows.join('\n')}\n\n` : ''}${lost.length ? `## 목록에는 없고 PR 본문에만 남은 세션 ${lost.length}개\n\n재료를 모은 Claude 계정의 목록에 없는 세션입니다. 다른 Claude 계정에서 열었거나 지운 세션입니다.\n\n${lost.map((x) => `- [${x.id}](https://claude.ai/code/${x.id}) — ${x.ps.map((p) => `[[${prName(p)}|#${p.number}]]`).join(' · ')}`).join('\n')}\n\n` : ''}${others.length ? `## 다른 작업을 한 세션 ${others.length}개 — 제목만\n\n${others.join('\n')}` : ''}`);
  const out = new Map([...notes].map(([k, v]) => [k.replace(/^\.\//, ''), v]));
  return { notes: out, hidden, past: row, stats: { cloud: rows.length, local: localRows.length, others: others.length, lost: lost.length } };
}

async function main() {
  if (!arg('out')) throw new Error('--out 을 주세요');
  const out = path.resolve(arg('out')); const dry = flag('dry');
  const ledger = loadLedger(out);
  const cloudFile = arg('cloud'); const cloud = cloudFile && fs.existsSync(cloudFile) ? JSON.parse(fs.readFileSync(cloudFile, 'utf8')) : [];
  const local = []; const root = arg('local') ? path.resolve(arg('local')) : ''; const re = new RegExp(arg('match') || 'dvc', 'i'); const said = arg('match') ? re : /the[ ._-]?dvc/i;
  if (root) for (const d of fs.readdirSync(root, { withFileTypes: true })) if (d.isDirectory()) for (const f of fs.readdirSync(path.join(root, d.name))) if (f.endsWith('.jsonl')) { const t = await readTranscript(path.join(root, d.name, f)); if (re.test(t.cwd || d.name) || said.test(t.title) || t.talks.some((x) => x.who === '사용자' && said.test(x.text))) local.push(t); }
  const prs = arg('prs') ? JSON.parse(fs.readFileSync(arg('prs'), 'utf8')).prs : [];
  const b = buildSessions({ cloud, local, prs, past: ledger.past || {} });
  if (!dry) fs.mkdirSync(out, { recursive: true });
  // 재료에서 사라진 세션의 노트는 지울 대상에서 뺀다(장부에는 그대로 남긴다).
  const gone = new Set(Object.values(b.past).flatMap((v) => v.files).filter((f) => !b.notes.has(f) && ledger.files[f]));
  const r = syncFiles(out, { ...ledger, past: b.past }, b.notes, { dry, deleteOk: flag('delete-ok'), skip: (f) => gone.has(f) });
  console.log(`[sessions] 새로 ${r.created.length} · 고침 ${r.updated.length} · 지움 ${r.removed.length} · 그대로 ${r.same}${report('sessions', r)} · 가린 값 ${b.hidden} · ${JSON.stringify(b.stats)}`);
}

if (isMainModule(import.meta)) main().catch((e) => { console.error(`[sessions] ${e.message}`); if (process.env.DEBUG) console.error(e.stack); process.exit(1); });
