// 가짜 노션 — obsidianNotion.test.js 가 쓴다. 이 도구가 부르는 길만 흉내 낸다(규격은 공식 패키지 @notionhq/client 5.35.2 의 형 정의).
import http from 'node:http';
import crypto from 'node:crypto';

/** @param {object} o  bot=이 연결의 id · max=마크다운 한 번의 상한(글자) · fail(req) → { status, body, headers }|'cut'|'late'|undefined — 고장을 넣는 자리 */
export async function fakeNotion({ bot = 'bot-1', max = Infinity, cap = Infinity, rows = 0, fail = () => undefined } = {}) {
  const s = { bot, max, cap, rows, fail, tasks: new Map(), pages: new Map(), uploads: new Map(), calls: [], tokens: new Set() }; let seq = 0;
  const id = () => { seq += 1; return crypto.createHash('md5').update(String(seq)).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-'); };
  const view = (p) => ({ object: 'page', id: p.id, in_trash: p.trash, url: `https://www.notion.so/Title-${p.id.replace(/-/g, '')}`, last_edited_by: { object: 'user', id: p.by }, parent: p.parent, properties: Object.fromEntries(Object.entries(p.props).map(([k, v]) => [k, v.rich_text ? { type: 'rich_text', rich_text: v.rich_text.map((t) => ({ plain_text: t.text.content })) } : v])) });
  const pathOf = (p) => (p.props.경로?.rich_text || []).map((t) => t.text.content).join('');
  const bad = (status, code, message) => ({ status, body: { object: 'error', status, code, message } });
  const route = (m, url, body, raw) => {
    const u = new URL(url, 'http://x'); const seg = u.pathname.split('/').slice(2); const page = s.pages.get(seg[1]);
    if (m === 'GET' && u.pathname === '/v1/users/me') return { object: 'user', type: s.kind || 'bot', id: s.bot, bot: { workspace_limits: { max_file_upload_size_in_bytes: s.fileCap || 5 * 1024 * 1024 } } };
    if (seg[0] === 'async_tasks') { const t = s.tasks.get(seg[1]); if (!t) return bad(404, 'object_not_found', '없는 작업'); t.left -= 1; return t.left > 0 ? { object: 'async_task', id: seg[1], status: 'running', poll_after_seconds: 0 } : { object: 'async_task', id: seg[1], status: 'succeeded', result: t.result }; }
    if (seg[0] === 'data_sources' && s.rows) {                                                        // sessionHook.test.js — 칸 이름으로 거른다. lag 에 든 줄은 아직 목록에 나오지 않는다
      const val = (p, k) => (p.props[k]?.rich_text || []).map((t) => t.text.content).join(''); const hit = (p, f) => !f || (f.and ? f.and.every((x) => hit(p, x)) : f.rich_text.is_not_empty ? !!val(p, f.property) : 'equals' in f.rich_text ? val(p, f.property) === f.rich_text.equals : val(p, f.property) !== f.rich_text.does_not_equal);
      const all = [...s.pages.values()].filter((p) => !p.trash && !s.lag?.has(p.id) && p.parent.data_source_id === seg[1] && hit(p, body.filter)); if (body.sorts?.[0]?.timestamp === 'created_time' && body.sorts[0].direction === 'descending') all.reverse(); const from = Number(body.start_cursor) || 0; const n = Math.min(body.page_size || 100, s.rows);
      return { object: 'list', results: all.slice(from, from + n).map(view), has_more: from + n < all.length, next_cursor: from + n < all.length ? String(from + n) : null };
    }
    if (seg[0] === 'data_sources') { const all = [...s.pages.values()].filter((p) => !p.trash && (!body.filter || (body.filter.rich_text ? pathOf(p) === body.filter.rich_text.equals : body.filter.select.is_empty ? !p.props.폴더?.select : p.props.폴더?.select?.name === body.filter.select.equals)) && p.parent.data_source_id === seg[1]); if (all.length > s.cap) return { object: 'list', results: all.slice(0, 100).map(view), has_more: false, next_cursor: null, request_status: { type: 'incomplete', incomplete_reason: 'query_result_limit_reached' } }; const at = Number(body.start_cursor || 0); return { object: 'list', results: all.slice(at, at + 100).map(view), has_more: all.length > at + 100, next_cursor: all.length > at + 100 ? String(at + 100) : null }; }
    if (m === 'POST' && u.pathname === '/v1/pages') { const p = { id: id(), props: body.properties, md: [], by: s.bot, trash: false, parent: { type: 'data_source_id', data_source_id: body.parent.data_source_id, database_id: 'd' } }; s.pages.set(p.id, p); return view(p); }
    if (seg[0] === 'file_uploads' && !seg[1]) { const f = { id: id(), name: body.filename, type: body.content_type, body: null }; s.uploads.set(f.id, f); return { object: 'file_upload', id: f.id, status: 'pending' }; }
    if (seg[0] === 'file_uploads') { if (s.noFile?.(s.uploads.get(seg[1]))) return bad(400, 'validation_error', '받지 않는 파일'); s.uploads.get(seg[1]).body = raw; return { object: 'file_upload', id: seg[1], status: 'uploaded' }; }
    if (!page) return bad(404, 'object_not_found', '없는 페이지');
    if (seg[0] === 'blocks') { const ids = body.children.map((b) => b[b.type].file_upload?.id).filter(Boolean); if (ids.some((x) => !s.uploads.get(x)?.body)) return bad(400, 'validation_error', '없는 파일'); if (s.noBlock && body.children.some(s.noBlock)) return bad(400, 'validation_error', '받지 않는 블록'); page.md.push(...body.children.map((b) => ({ block: b }))); page.by = s.bot; return { object: 'list', results: [] }; }
    if (seg[2] === 'markdown' && m === 'GET') return { object: 'page_markdown', id: page.id, markdown: page.md.map((x) => x.md ?? (x.block.type === 'image' ? '![](notion-file-block://x)' : x.block.type === 'file' ? '<file source="notion-file-block://x">이름</file>' : x.block[x.block.type].rich_text.map((t) => (t.text.link ? `[${t.text.content}](${t.text.link.url})` : t.text.content)).join(''))).join('\n\n'), truncated: false, unknown_block_ids: [] };
    if (seg[2] === 'markdown') { const md = body.replace_content?.new_str ?? body.insert_content.content; if (body.markdown_version !== 'v2') return bad(400, 'validation_error', 'v2 가 아님'); if (md.length > s.max || /받지않는글(?!`)/.test(md) && !md.startsWith('```')) return bad(400, 'validation_error', '너무 큼'); if (body.type === 'replace_content') page.md = []; page.md.push({ md }); page.by = s.bot; return { object: 'page_markdown', id: page.id, markdown: md, truncated: false, unknown_block_ids: [] }; }
    if (m === 'GET') return view(page);
    if (body.properties) Object.assign(page.props, body.properties); if (body.erase_content) page.md = []; if ('in_trash' in body) page.trash = body.in_trash; page.by = s.bot; return view(page);
  };
  const srv = http.createServer((req, res) => {
    const parts = []; req.on('data', (d) => parts.push(d)); req.on('end', () => {
      const raw = Buffer.concat(parts); let body = {}; try { body = raw.length ? JSON.parse(raw.toString('utf8')) : {}; } catch { /* 파일 */ }
      const call = { method: req.method, url: req.url, body }; s.calls.push(call); s.tokens.add(req.headers.authorization); const f = s.fail(call);
      if (f === 'cut') return req.socket.destroy();                                                    // 아무 일도 하지 않고 끊는다
      const a = f && !['late', 'task'].includes(f) ? f : route(req.method, req.url, body, raw); if (f === 'task') { const t = id(); s.tasks.set(t, { left: 3, result: a }); res.writeHead(202, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ object: 'async_task', id: t, status: 'queued', poll_after_seconds: 0 })); } if (f === 'late') return req.socket.destroy();   // 일은 했는데 답만 잃는다
      const st = a.status && a.body ? a.status : 200; res.writeHead(st, { 'content-type': 'application/json', ...(a.headers || {}) }); return res.end(JSON.stringify(a.body && a.status ? a.body : a));
    });
  });
  await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); });
  s.base = `http://127.0.0.1:${srv.address().port}`; s.close = () => { srv.closeAllConnections(); srv.close(); };
  s.byPath = (k) => [...s.pages.values()].filter((p) => !p.trash && pathOf(p) === k); s.text = (k) => s.byPath(k)[0]?.md.map((x) => x.md ?? `{${x.block.type}}`).join('\n') ?? null;
  s.count = (re) => s.calls.filter((c) => re.test(`${c.method} ${c.url}`)).length;
  return s;
}
