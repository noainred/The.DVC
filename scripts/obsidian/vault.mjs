#!/usr/bin/env node
/**
 * scripts/obsidian/vault.mjs — 저장소의 개발 내용을 옵시디언 볼트의 폴더 하나에 노트로 쓴다. 쓰는 법은 docs/OBSIDIAN.md.
 *
 * 사람의 글을 지키는 규칙(되돌리지 말 것)
 *  · 우리가 쓴 파일과 그 지문을 `.the-dvc-notes.json`(장부)에 적어 둔다. 디스크의 지문이 다르면 **사람이 고친 노트** 라 덮지도 지우지도 않는다.
 *  · 장부에 없는데 그 자리에 있는 파일도 사람의 것이다 — 덮지 않는다.
 *  · 장부가 깨졌으면 아무것도 쓰지 않고 멈춘다(빈 장부로 시작하면 모두 '사람의 것' 이 되거나, 반대로 남의 글을 덮는다).
 *  · 장부가 없는 폴더는 비어 있을 때만 받는다 — 엉뚱한 폴더를 노트 수천 개로 채우지 않게.
 *  · **쓰기 전에** 쓸 지문을 장부의 `pending` 에 먼저 적는다. 쓰다가 멈춰도(종료 · 디스크 가득) 다음 갱신이 우리가 쓴 것을 '사람이 고친 노트' 로 잘못 보지 않는다.
 *  · 판정한 뒤 실제로 쓰거나 지우기 **직전에** 디스크를 한 번 더 본다 — 갱신이 도는 동안 사람이 고친 노트를 잃지 않게.
 *  · 한 번에 지울 것이 50개와 5% 중 큰 쪽을 넘으면 지우지 않고 알린다(재료가 반쪽일 때 노트가 통째로 사라지지 않게). 정말 지우려면 --delete-ok.
 *
 * 사용: node vault.mjs --src <저장소> --data <커밋 · PR 폴더> --out <볼트 안의 폴더> [--shots <그림 폴더>] [--draft-shots <main 에 없는 시안의 그림 폴더>] [--dry] [--strict] [--delete-ok]
 *       node vault.mjs --init --out <폴더>      빈 폴더인지 확인하고 장부를 만든다(설치 때 한 번)
 *       node vault.mjs --src <저장소> --data <…> --write-evidence    해설 노트 근거 파일의 지문을 지금 값으로 적는다(글을 다시 확인한 뒤에만)
 * 끝 코드: 0 다 됨 · 3 노트는 썼지만 남긴 것이 있음(지우지 않고 둔 것 · 읽거나 쓰지 못한 파일) · 1 아무것도 쓰지 않음
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { build, DIRS } from './build.mjs';
import { disarm } from './text.mjs';
import { isMainModule } from '../../server/src/util/isMainModule.js';
import { arg, flag } from './cli.mjs';

export const LEDGER = '.the-dvc-notes.json';
// 다른 생성기(sessions.mjs · wip.mjs)가 같은 폴더 안에 자기 장부로 쓰는 목록 노트 — 있을 때만 시작 노트에서 잇는다.
const EXTRAS = [
  { at: DIRS.chat, name: 'DVC 세션 목록', about: 'Claude Code 세션 — 무엇을 요청했고 어떻게 끝났나' },
  { at: `${DIRS.wip}/맥북`, name: 'DVC 맥북 작업 목록', about: '맥북 작업 폴더에만 있는 변경' },
];
const sha = (b) => crypto.createHash('sha1').update(b).digest('hex');
const readIf = (p) => { try { return fs.readFileSync(p); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

export function loadLedger(out) {
  const raw = readIf(path.join(out, LEDGER));
  if (raw === null) {
    const left = fs.existsSync(out) ? fs.readdirSync(out).filter((n) => n !== '.DS_Store') : [];
    if (left.length) throw new Error(`대상 폴더에 장부(${LEDGER})가 없는데 파일이 있습니다: ${left.slice(0, 5).join(', ')} — 빈 폴더를 주세요`);
    return { files: {} };
  }
  const j = JSON.parse(raw.toString('utf8'));
  if (!j || typeof j.files !== 'object' || !j.files) throw new Error('장부의 모양이 다릅니다');
  return j;
}

export function saveLedger(out, j) {
  const p = path.join(out, LEDGER); const text = JSON.stringify(j); if (readIf(p)?.toString('utf8') === text) return;
  fs.writeFileSync(`${p}.tmp`, text); fs.renameSync(`${p}.tmp`, p);
}

const fold = (rel) => rel.normalize('NFC').toLowerCase();   // 맥의 파일 시스템은 대소문자 · 자모 분리를 가르지 않는다
const sameFile = (a, b) => { try { const x = fs.statSync(a); const y = fs.statSync(b); return x.ino === y.ino && x.dev === y.dev; } catch { return false; } };

/**
 * 한 번의 갱신. files = Map(상대 경로 → 글|Buffer). 디스크와 장부를 바꾸고 무엇을 했는지 돌려준다.
 * skip(rel) = 이번에 다루지 않는 노트(장부의 값을 그대로 둔다). 파일 하나를 못 읽거나 못 써도 나머지는 계속하고 failed 에 적는다.
 */
export function syncFiles(out, ledger, files, { dry = false, skip = () => false, deleteOk = false } = {}) {
  const r = { created: [], updated: [], same: 0, kept: [], removed: [], held: [], failed: [] };
  const old = ledger.files; const pend = ledger.pending || {}; const next = {}; const wait = {}; const jobs = []; const drop = [];
  const byFold = new Map(Object.keys(old).map((k) => [fold(k), k])); const want = new Set([...files.keys()].map(fold));
  // 이번에 판정하지 않은 파일 — 장부의 지문과 '쓰다가 멈춘 것' 을 둘 다 다음 갱신으로 넘긴다.
  const keep = (rel) => { if (old[rel]) next[rel] = old[rel]; if (pend[rel]) wait[rel] = pend[rel]; };
  const fail = (rel, e) => { r.failed.push(`${rel} — ${e.code || e.message}`); keep(rel); };
  // 앞선 갱신이 쓰다가 멈췄으면 남은 임시 파일을 치운다(우리가 만든 이름만).
  if (!dry) for (const rel of Object.keys(pend)) fs.rmSync(path.join(out, `${rel}.tmp-dvc`), { force: true });

  for (const [rel, body] of files) {
    if (skip(rel)) continue;
    const b = Buffer.isBuffer(body) ? body : Buffer.from(disarm(body)); const h = sha(b);
    let disk; try { disk = readIf(path.join(out, rel)); } catch (e) { fail(rel, e); continue; }
    if (disk === null) { jobs.push({ rel, b, h, list: r.created }); continue; }
    const d = sha(disk); const was = old[rel] ?? old[byFold.get(fold(rel))];
    if (d === h) { r.same += 1; next[rel] = h; continue; }
    if (d === was || d === pend[rel]) { jobs.push({ rel, b, h, was: d, list: r.updated }); continue; }
    r.kept.push(rel); if (was) next[rel] = was;                 // 사람이 고쳤다 — 장부의 지문을 그대로 두어 앞으로도 '고친 노트' 로 알아본다
  }
  for (const rel of new Set([...Object.keys(old), ...Object.keys(pend)])) {
    if (files.has(rel) && !skip(rel)) continue;
    if (skip(rel)) { keep(rel); continue; }
    let disk; try { disk = readIf(path.join(out, rel)); } catch (e) { fail(rel, e); continue; }
    if (disk === null) continue;
    const d = sha(disk); if (d === old[rel] || d === pend[rel]) drop.push({ rel, h: d }); else { r.kept.push(rel); if (old[rel]) next[rel] = old[rel]; }
  }
  const real = drop.filter((x) => !want.has(fold(x.rel)));
  if (!deleteOk && real.length > Math.max(50, Math.ceil(Object.keys(old).length * 0.05))) { for (const x of real) { r.held.push(x.rel); next[x.rel] = x.h; } drop.splice(0, drop.length, ...drop.filter((x) => want.has(fold(x.rel)))); }

  // 지금 디스크에 있는 우리 글의 지문도 함께 적는다 — 앞서 멈춘 갱신이 쓴 것은 `pending` 에만 있어, 여기서 덮으면 두 번째로 멈췄을 때 잃는다.
  if (!dry && (jobs.length || drop.length)) saveLedger(out, { ...ledger, files: { ...old, ...Object.fromEntries([...jobs.filter((j) => j.was).map((j) => [j.rel, j.was]), ...drop.map((x) => [x.rel, x.h])]) }, pending: { ...pend, ...Object.fromEntries(jobs.map((j) => [j.rel, j.h])) } });
  const root = fs.existsSync(out) ? fs.realpathSync.native(out) : out; const okDir = new Map();
  // 볼트 안의 폴더가 바깥을 가리키는 링크면 따라가 쓰지 않는다.
  const inside = (dir) => { if (!okDir.has(dir)) { let p = dir; while (!fs.existsSync(p)) p = path.dirname(p); const q = fs.realpathSync.native(p); okDir.set(dir, q === root || q.startsWith(root + path.sep)); } return okDir.get(dir); };
  const touched = (p, was) => { const now = readIf(p); return now !== null && sha(now) !== was; };
  for (const j of jobs) {
    if (!dry) {
      const p = path.join(out, j.rel); const t = `${p}.tmp-dvc`;
      try {
        if (!inside(path.dirname(p))) throw new Error('폴더 밖을 가리키는 링크라 쓰지 않음');
        fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(t, j.b);
        if (touched(p, j.was)) { fs.rmSync(t, { force: true }); r.kept.push(j.rel); if (j.was) next[j.rel] = j.was; continue; }
        fs.renameSync(t, p);
      } catch (e) { r.failed.push(`${j.rel} — ${e.code || e.message}`); if (j.was) next[j.rel] = j.was; try { fs.rmSync(t, { force: true }); } catch { /* 폴더째 쓸 수 없는 때 */ } continue; }
    }
    j.list.push(j.rel); next[j.rel] = j.h;
  }
  for (const { rel, h } of drop) {
    const p = path.join(out, rel);
    // 이름의 대소문자만 바뀐 노트 — 맥에서는 방금 쓴 그 파일이다. 지우면 노트가 사라진다.
    if (want.has(fold(rel)) && [...files.keys()].some((k) => fold(k) === fold(rel) && sameFile(path.join(out, k), p))) continue;
    if (!dry) {
      try {
        if (!inside(path.dirname(p))) throw new Error('폴더 밖을 가리키는 링크라 지우지 않음');
        if (touched(p, h)) { r.kept.push(rel); next[rel] = h; continue; }
        fs.rmSync(p, { force: true });
      } catch (e) { r.failed.push(`${rel} — ${e.code || e.message}`); next[rel] = h; continue; }
      try { fs.rmdirSync(path.dirname(p)); } catch { /* 비지 않은 폴더는 둔다 */ }
    }
    r.removed.push(rel);
  }
  const saved = { ...ledger, files: next }; delete saved.pending; if (Object.keys(wait).length) saved.pending = wait;
  if (!dry) saveLedger(out, saved);
  return { ...r, ledger: saved };
}

/** 사람이 알아야 할 것 — 있으면 끝 코드 3. */
export function report(tag, r) {
  if (r.held.length) console.error(`[${tag}] 한 번에 없어질 노트가 ${r.held.length}개라 지우지 않았습니다(재료가 반쪽일 수 있습니다). 정말 없앨 것이면 run.sh --delete-ok 로 한 번 돌리세요 — 예: ${r.held.slice(0, 5).join(' · ')}`);
  for (const f of r.failed.slice(0, 20)) console.error(`[${tag}] 읽거나 쓰지 못한 파일 — ${f}`);
  if (r.failed.length > 20) console.error(`[${tag}] … 모두 ${r.failed.length}개`);
  if (r.held.length || r.failed.length) process.exitCode = 3;
  return `${r.kept.length ? ` · 직접 고친 노트라 둠 ${r.kept.length}` : ''}${r.held.length ? ` · 지우지 않고 둠 ${r.held.length}` : ''}${r.failed.length ? ` · 못 쓴 것 ${r.failed.length}` : ''}`;
}

const walk = (dir, rel = '') => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`])) : []);

/** 지금 도는 도구와 받아 둔 저장소의 도구가 다른가 — 맥북은 설치 때 복사한 도구로 돈다(docs/OBSIDIAN.md). */
function toolsBehind(src) {
  const here = import.meta.dirname; const there = path.join(src, 'scripts/obsidian'); if (here === there || !fs.existsSync(there)) return false;
  return fs.readdirSync(there).some((f) => /\.(mjs|sh)$/.test(f) && !readIf(path.join(here, f))?.equals(fs.readFileSync(path.join(there, f))));
}

async function main() {
  const out = arg('out') ? path.resolve(arg('out')) : '';
  if (flag('init')) { if (!out) throw new Error('--out 을 주세요'); const led = loadLedger(out); fs.mkdirSync(out, { recursive: true }); saveLedger(out, led); return; }
  const src = path.resolve(arg('src') || '.'); const data = path.resolve(arg('data')); const evFile = path.join(src, 'docs/obsidian/evidence.json');
  const evidence = readIf(evFile) ? JSON.parse(readIf(evFile)) : {};
  const pics = (k) => { const dir = arg(k) ? path.resolve(arg(k)) : ''; return { dir, set: new Set(dir ? walk(dir).filter((f) => f.endsWith('.webp')) : []) }; }; const shot = pics('shots'); const draft = pics('draft-shots');
  const extras = EXTRAS.filter((x) => out && fs.existsSync(path.join(out, x.at, `${x.name}.md`)));
  const b = await build({ src, data, shots: shot.set, draftShots: draft.set, evidence, extras, strict: flag('strict') || flag('write-evidence') });
  if (flag('write-evidence')) { fs.writeFileSync(evFile, `${JSON.stringify(b.evidence, Object.keys(b.evidence).sort().concat(Object.values(b.evidence).flatMap((x) => Object.keys(x))), 1)}\n`); console.log(`[obsidian] 근거 지문을 적었습니다(해설 노트 ${Object.keys(b.evidence).length}개)`); return; }
  if (!out) throw new Error('--out 을 주세요');
  const dry = flag('dry'); const ledger = loadLedger(out); if (!dry) fs.mkdirSync(out, { recursive: true });
  const files = new Map();
  for (const [rel, n] of b.notes) if (n.id !== 'update') files.set(rel, n.text);
  for (const a of b.assets) files.set(a.to, fs.readFileSync(path.resolve(src, a.from)));
  for (const [at, k] of [[DIRS.shots, shot], [DIRS.draft, draft]]) for (const s of k.set) files.set(`${at}/${s}`, fs.readFileSync(path.join(k.dir, s)));
  // 갱신 기록 노트는 바뀐 것을 센 뒤에 따로 쓴다 — 여기서 빼 두지 않으면 '없어진 노트' 로 보고 날마다 지웠다 다시 만든다.
  const [upRel, up] = [...b.notes].find(([, n]) => n.id === 'update');
  const r = syncFiles(out, { ...ledger, version: b.stats.version }, files, { dry, deleteOk: flag('delete-ok'), skip: (rel) => rel === upRel });
  const when = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
  const line = `${when} · v${b.stats.version} · 새로 ${r.created.length} · 고침 ${r.updated.length} · 지움 ${r.removed.length} · 그대로 ${r.same}`;
  const moved = r.created.length + r.updated.length + r.removed.length > 0; const behind = toolsBehind(src);
  const history = [...(moved || !ledger.history?.length ? [line] : []), ...(ledger.history || [])].slice(0, 200);
  const title = (p) => path.posix.basename(p, '.md'); const links = (l) => `${l.slice(0, 300).map((k) => (k.endsWith('.md') ? `[[${title(k)}]]` : `\`${k}\``)).join(' · ')}${l.length > 300 ? ` · 외 ${l.length - 300}개` : ''}`;
  const marks = [r.kept.length ? `> [!note] 직접 고쳐서 갱신을 멈춘 노트 ${r.kept.length}개\n> ${links(r.kept)}` : '',
    r.held.length ? `> [!warning] 한 번에 너무 많이 없어져 지우지 않은 노트 ${r.held.length}개\n> 재료를 덜 받았을 수 있어 그대로 두었습니다.\n> ${links(r.held)}` : '',
    behind ? '> [!tip] 노트 도구의 새 판이 저장소에 있습니다\n> 맥북은 설치할 때의 도구로 돕니다. 새 도구를 쓰려면 저장소의 `docs/OBSIDIAN.md` 에 적힌 `--update` 를 한 번 실행하세요.' : ''].filter(Boolean);
  const seen = JSON.stringify([r.kept, r.held, behind]);
  if (moved || !fs.existsSync(path.join(out, upRel)) || ledger.marks !== sha(seen)) {
    const text = `${up.text.trimEnd()}\n\n${marks.map((m) => `${m}\n\n`).join('')}노트가 바뀐 갱신만 최근 200번까지 적습니다(시각은 한국 시각). 세션 · 작업 폴더 노트의 수는 여기 말고 \`update.log\` 에 있습니다.\n\n${history.map((h) => `- ${h}`).join('\n')}\n\n## 이번에 바뀐 노트\n\n${moved ? [...r.created.slice(0, 200).map((x) => ['새로', x]), ...r.updated.slice(0, 200).map((x) => ['고침', x])].filter(([, x]) => x.endsWith('.md')).map(([a, x]) => `- ${a} [[${title(x)}]]`).join('\n') + (r.created.length > 200 || r.updated.length > 200 ? '\n- (종류마다 200개까지만 적습니다)' : '') : '없습니다.'}\n`;
    const u = syncFiles(out, { ...r.ledger, history, marks: sha(seen) }, new Map([[upRel, text]]), { dry, skip: (rel) => rel !== upRel }); r.failed.push(...u.failed);
    // 멈춘 노트를 알려 주는 자리가 이 노트다 — 이것이 멈추면 다른 데서 알려야 한다(알림은 처음 한 번만, 기록에는 날마다).
    if (u.kept.length) { console.error(`[obsidian] '${title(upRel)}' 노트를 직접 고치셔서 더 적지 않습니다. 그 노트를 지우면 다음 갱신이 새로 만듭니다`); if (!ledger.stuck) process.exitCode = 3; }
    if (!dry) saveLedger(out, { ...u.ledger, stuck: u.kept.length > 0 });
  }
  console.log(`[obsidian] ${line}${report('obsidian', r)}`);
  if (behind) console.log('[obsidian] 노트 도구의 새 판이 저장소에 있습니다 — 쓰려면 install-mac.sh --update');
  for (const p of b.problems.slice(0, 40)) console.error(`[obsidian] 살펴볼 것 — ${p}`);
  console.log(`[obsidian] ${JSON.stringify(b.stats)}`);
}

if (isMainModule(import.meta)) {
  main().catch((e) => {
    console.error(`[obsidian] ${e.message}`); let old = false; try { old = toolsBehind(path.resolve(arg('src') || '.')); } catch { /* 저장소를 못 읽는 때 */ }
    if (old) console.error('[obsidian] 저장소의 노트 도구가 이 컴퓨터의 것보다 새 판입니다 — 저장소의 구조가 바뀐 탓이면 install-mac.sh --update 로 풀립니다');
    for (const p of e.problems || []) console.error(`  - ${p}`); if (process.env.DEBUG) console.error(e.stack); process.exit(1); });
}
