/**
 * invarchive/store.js — 보관 파일 · 색인(디스크). CONFIG_DIR/inv-archive/ 아래:
 *   index.json(색인 — vCenter → 상태 · 세대 목록) · vc-<해시>/<세대 id>.jsonl.gz(조각) · <세대 id>.live.jsonl.gz(실시간 칸) ·
 *   inbox/vc-<해시>.live.jsonl.gz(엣지가 올린 실시간 칸 — 다음 일 세대가 싣는다).
 * 폴더는 설정 백업 · 엣지 설정 push 가 보지 않는다(둘 다 CONFIG_DIR 을 재귀하지 않는다 — backup/service.js collectConfigDir). 크기 때문이다.
 *
 * 지키는 것:
 *  · 쓰기는 임시 파일 → fsync → rename(util/atomicWrite.atomicWriteFileAsync — 스레드 풀). 도중에 꺼져도 앞 세대가 남는다.
 *  · 색인 저장도 스레드 풀(util/queuedWrite.writeFileDurable — 주기 경로에서 주 스레드 fsync 금지 · perf-db.md) · 바뀐 것이 없으면 쓰지 않는다 ·
 *    옛 파일을 지우는 경로(최근본 교체 · 보존 · 삭제)는 색인이 디스크에 닿은 **뒤에** 지운다(5축 P1).
 *  · 색인은 파일을 다 쓴 **뒤에** 고친다(색인에 있는 세대는 파일이 있다). 반대 경우(파일만 남음)는 기동 때 파일 머리로 편입한다(지우지 않는다).
 *    쓰다 실패하면 이번에 쓴 파일을 지운다(반증 2회차 2-5 — 실시간 칸 복사가 던지면 조각 파일만 남아 재시작 때 편입됐다).
 *  · 세대는 스스로 완결 — 실시간 칸이 없는 세대는 쓸 때 앞선 일 세대의 칸을 하드 링크(안 되면 복사)로 붙인다(linkLive). 그 칸이 없거나 못 붙이면 칸 없이 쓴다.
 *  · 지우기는 휴지통 표지(e.trash)를 거친다: 색인에서 빼며 표지를 남겨 저장 → 파일 삭제 → 표지 거둠. 그 사이 꺼져도 다음 기동이 표지를 보고 마저 지우고
 *    편입하지 않는다(반증 2회차 2-3 — 지운 세대가 재시작 뒤 되살아났다). 최근본이 둘이면 편입 때 가장 새 것만 둔다.
 *  · 색인을 **읽지 못하면(EACCES · EIO) 쓰지 않는다** — 빈 색인으로 덮으면 모든 세대를 잃는다(공용 읽기 판정 util/jsonFileRead.js).
 *    손상(형식 오류)이면 보존본으로 옮기고 파일 머리(meta 줄)로 색인을 다시 세운다.
 *  · vCenter id 는 폴더 이름에 쓰지 않는다(콜론 · 경로 문자) — sha256 앞 20자.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileAsync, sweepStaleAsyncTmp } from '../util/atomicWrite.js';
import { writeFileDurable } from '../util/queuedWrite.js';
import { makeJsonFileReader } from '../util/jsonFileLoad.js';
import { numOrNull } from '../util/numOrNull.js';
import { encodeSlice, encodeLive, decodeSlice, decodeLive, rewriteHead, FORMAT_V } from './format.js';
import { KINDS, GEN_ID_RE, genIdOf, genIdTime } from './rules.js';

export const ROOT = () => path.join(config.configDir, 'inv-archive');
const INDEX = () => path.join(ROOT(), 'index.json');
const INBOX = () => path.join(ROOT(), 'inbox');
export const dirOf = (vcId) => `vc-${createHash('sha256').update(String(vcId)).digest('hex').slice(0, 20)}`;
const genFile = (vcId, id) => path.join(ROOT(), dirOf(vcId), `${id}.jsonl.gz`);
const liveFile = (vcId, id) => path.join(ROOT(), dirOf(vcId), `${id}.live.jsonl.gz`);
const inboxFile = (vcId) => path.join(INBOX(), `${dirOf(vcId)}.live.jsonl.gz`);

const reader = makeJsonFileReader(INDEX, { tag: 'inv-archive' });
let _idx = null;        // { v, vcs: { [vcId]: { name, state, freshAt, downAt, removedAt, dailySlotDone, inbox, gens: [] } } }
let _idxErr = null;     // 읽기 오류(원본은 그대로) — 그동안 쓰지 않는다
let _swept = false;
let _savedBody = null;  // 마지막으로 디스크에 닿은 색인 본문 — 같으면 다시 쓰지 않는다(틱마다 fsync 하지 않게 · 5축 P1)
let _saveSeq = 0; let _savedSeq = 0;
let _rootReady = false;   // 보관 폴더를 만들었는가(색인 저장 전 한 번)   // 겹친 저장이 늦게 풀려 옛 본문을 '닿은 것' 으로 적지 않게(대기열은 마지막 본문만 쓴다)

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
/** 세대 항목 정리(색인에서 읽은 값 — 손으로 고친 색인이 경로 · 종류를 지어내지 못하게). */
function genOf(g) {
  if (!g || typeof g !== 'object' || !GEN_ID_RE.test(String(g.id || '')) || !KINDS.includes(g.kind)) return null;
  const n = (v) => numOrNull(v);
  const live = g.live && typeof g.live === 'object' && /^[0-9a-f]{64}$/.test(String(g.live.sha || ''))
    ? { at: n(g.live.at), vms: n(g.live.vms), bytes: n(g.live.bytes), sha: g.live.sha, src: g.live.src === 'edge' ? 'edge' : 'direct', ...(g.live.copied === true ? { copied: true } : {}) } : null;
  return {
    id: g.id, kind: g.kind, at: n(g.at), savedAt: n(g.savedAt), vms: n(g.vms), hosts: n(g.hosts), ds: n(g.ds), nets: n(g.nets),
    bytes: n(g.bytes), sha: /^[0-9a-f]{64}$/.test(String(g.sha || '')) ? g.sha : null, src: g.src === 'site' ? 'site' : 'direct',
    live, ...(typeof g.liveWhy === 'string' ? { liveWhy: g.liveWhy.slice(0, 32) } : {}),
    ...(g.drop && typeof g.drop === 'object' ? { drop: { vmsFrom: n(g.drop.vmsFrom), vmsTo: n(g.drop.vmsTo), hostsFrom: n(g.drop.hostsFrom), hostsTo: n(g.drop.hostsTo) } } : {}),
  };
}
function vcEntryOf(e) {
  const x = obj(e);
  const n = (v) => numOrNull(v);
  const inbox = x.inbox && typeof x.inbox === 'object' && /^[0-9a-f]{64}$/.test(String(x.inbox.sha || ''))
    ? { at: n(x.inbox.at), vms: n(x.inbox.vms), bytes: n(x.inbox.bytes), sha: x.inbox.sha, agent: String(x.inbox.agent || '').slice(0, 64) } : null;
  return {
    name: String(x.name || '').slice(0, 256), state: ['fresh', 'down', 'removed'].includes(x.state) ? x.state : null,
    freshAt: n(x.freshAt), downAt: n(x.downAt), removedAt: n(x.removedAt), dailySlotDone: n(x.dailySlotDone), inbox,
    ...(n(x.oldWriteAt) != null ? { oldWriteAt: n(x.oldWriteAt) } : {}),   // 끊김 갈래가 마지막으로 최근본을 쓴 시각(쓰기 하한 — 반증 5회차)
    ...(x.failDue === true ? { failDue: true } : {}),
    gens: (Array.isArray(x.gens) ? x.gens : []).map(genOf).filter(Boolean),
    trash: (Array.isArray(x.trash) ? x.trash : []).filter((id) => GEN_ID_RE.test(String(id))).slice(0, 1000),
  };
}

/** 색인(메모리 — 읽은 뒤 이 프로세스가 진실). 읽기 오류면 null 과 오류를 남긴다. */
export function index() {
  if (_idx && !_idxErr) return _idx;
  const r = reader.read();
  if (r.kind === 'read-error') { _idxErr = { at: Date.now(), code: r.error?.code || 'EIO' }; return null; }
  _idxErr = null;
  if (r.kind === 'ok') {
    _idx = { v: 1, vcs: Object.create(null) };
    for (const [id, e] of Object.entries(obj(r.value.vcs))) _idx.vcs[id] = vcEntryOf(e);
  } else {
    // 없음(처음 · 누가 지움) · 손상(보존본으로 옮겨졌다) — 파일 머리로 다시 세운다(보관본을 잃지 않는다). 색인이 없다고 파일을 '고아' 로 지우지 않는다.
    _idx = { v: 1, vcs: Object.create(null), rebuild: true };
  }
  return _idx;
}
export const indexError = () => _idxErr;
/**
 * 색인을 디스크에 — 닿을 때까지 기다린다(주 스레드는 fsync 를 기다리지 않는다). 바뀐 것이 없으면 쓰지 않고 true.
 * @returns {Promise<boolean>} 저장했거나 이미 같으면 true · 읽기 오류 · 다시 세우기 전이면 false(쓰지 않음). 쓰기 실패는 던진다.
 */
export async function saveIndex() {
  // 다시 세우기 전(파일 머리로 아직 편입하지 않음)에는 저장하지 않는다 — 일부만 든 색인이 디스크에 남으면 다음 기동이 그것을 진실로 읽는다(반증 H2).
  if (_idxErr || !_idx || _idx.rebuild) return false;
  // 폴더를 먼저 — 본문을 만든 뒤에는 기다리지 않고 바로 대기열에 넣는다(대기열은 마지막 본문을 쓴다: 본문을 만든 뒤 await 하면 더 옛 본문이 뒤에 들어가
  //   디스크 색인이 되돌아갔다 — 반증 3회차 N6).
  if (!_rootReady) { await fs.promises.mkdir(ROOT(), { recursive: true, mode: 0o700 }); _rootReady = true; }
  if (_idxErr || !_idx || _idx.rebuild) return false;
  const { rebuild: _r, ...body } = _idx;
  const text = JSON.stringify(body);
  if (text === _savedBody) return true;
  const seq = ++_saveSeq;
  try { await writeFileDurable(INDEX(), text, { mode: 0o600, tag: 'inv-archive' }); }
  catch (err) { if (err?.code === 'ENOENT') _rootReady = false; throw err; }   // 보관 폴더를 누가 지웠다 — 다음 저장이 다시 만든다(반증 4회차 추정)
  if (seq > _savedSeq) { _savedSeq = seq; _savedBody = text; }
  reader.reset();
  return true;
}
/** 쓰기 전에 — 색인을 읽고, 다시 세우기 · 기동 정리가 남았으면 먼저 한다. 읽기 오류면 null. 모든 쓰기 경로(틱 · 일 세대 · 엣지 수신 · 삭제)가 부른다. */
export async function ensureIndex() {
  if (!index()) return null;
  if (!_swept || _idx.rebuild) await sweepOnce();
  return index();
}
export function vcEntry(vcId, name = '') {
  const idx = index();
  if (!idx) return null;
  if (!idx.vcs[vcId]) idx.vcs[vcId] = vcEntryOf({ name });
  if (name) idx.vcs[vcId].name = String(name).slice(0, 256);
  return idx.vcs[vcId];
}

async function writeBuf(file, buf) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await atomicWriteFileAsync(file, buf, { mode: 0o600 });
}

/**
 * 세대 하나를 쓴다(조각 + 있으면 실시간 칸) → 색인에 더한다. 최근본(latest)은 vCenter 마다 하나 — 앞의 최근본을 지운다.
 * @param {{ vcId:string, name:string, kind:string, at:number|null, src:'direct'|'site', slice:object, live?:{ at:number|null, details:Map, src:'direct'|'edge' }|null,
 *           liveWhy?:string, drop?:object|null, now?:number }} o
 * @returns {Promise<object>} 색인 항목
 */
export async function storeSlice(o) {
  const now = o.now ?? Date.now();
  if (!(await ensureIndex())) throw Object.assign(new Error('보관 색인을 읽지 못해 쓰지 않았습니다'), { code: 'index-unreadable' });
  const e = vcEntry(o.vcId, o.name);
  if (!e) throw Object.assign(new Error('보관 색인을 읽지 못해 쓰지 않았습니다'), { code: 'index-unreadable' });
  const id = genIdOf(o.kind, now, randomBytes(3).toString('hex'));
  const counts = { vms: o.slice.vms?.length ?? 0, hosts: o.slice.hosts?.length ?? 0, ds: o.slice.datastores?.length ?? 0, nets: o.slice.networks?.length ?? 0 };
  let g;
  try {
    // liveCopied — 실시간 칸을 앞선 일 세대에서 붙이는 세대(머리에 적어 색인을 다시 세워도 표지가 남게 — 반증 3회차 N7)
    const liveCopied = !(o.live && o.live.details) && !!o.liveFrom?.live;
    const enc = await encodeSlice({ ...o.slice, meta: { vcId: o.vcId, name: o.name, kind: o.kind, at: o.at, savedAt: now, src: o.src, ...counts, ...(liveCopied ? { liveCopied: true } : {}) } });
    await writeBuf(genFile(o.vcId, id), enc.buffer);
    let live = null;
    if (o.live && o.live.details) {
      const le = await encodeLive({ meta: { vcId: o.vcId, at: o.live.at, vms: o.live.details.size ?? 0, src: o.live.src }, details: o.live.details });
      await writeBuf(liveFile(o.vcId, id), le.buffer);
      live = { at: o.live.at, vms: o.live.details.size ?? 0, bytes: le.bytes, sha: le.sha, src: o.live.src === 'edge' ? 'edge' : 'direct' };
    } else live = await linkLive(o.vcId, o.liveFrom, id);
    g = genOf({ id, kind: o.kind, at: o.at, savedAt: now, ...counts, bytes: enc.bytes + (live?.bytes || 0), sha: enc.sha, src: o.src, live,
      ...(o.liveWhy ? { liveWhy: o.liveWhy } : {}), ...(o.drop ? { drop: o.drop } : {}) });
  } catch (err) { await unlinkGen(o.vcId, id).catch(() => {}); throw err; }   // 쓰다 끊긴 이번 파일은 남기지 않는다(반증 2회차 2-5)
  const olds = o.kind === 'latest' ? e.gens.filter((x) => x.kind === 'latest') : [];
  e.gens.push(g);
  e.gens = e.gens.filter((x) => !olds.includes(x));
  for (const x of olds) e.trash.push(x.id);
  await saveIndex();   // 색인(옛 최근본은 휴지통 표지)이 디스크에 닿은 뒤에 옛 최근본을 지운다
  await emptyTrash(o.vcId, e);
  return g;
}

/**
 * 다른 세대(일 세대 · 원본 세대)의 실시간 칸 파일을 새 세대에 붙인다 — 하드 링크(디스크 한 벌), 안 되면 복사. 세대가 스스로 완결되게(그 일 세대가 보존으로
 * 지워져도 남는다 · 반증 H1 · 2회차 2-2). 원본 칸 파일이 없거나 붙이지 못하면 칸 없이(null) — 던지지 않는다(반증 2회차 2-5). 붙인 칸은 copied 표지.
 */
async function linkLive(vcId, src, id) {
  if (!src?.live) return null;
  const from = liveFile(vcId, src.id); const to = liveFile(vcId, id);
  try { await fs.promises.link(from, to); }
  catch (err) {
    if (err?.code === 'ENOENT') { console.warn(`[inv-archive] 실시간 칸 파일이 없어 붙이지 못했습니다(세대 ${src.id}) — 칸 없이 씁니다`); return null; }
    try { await fs.promises.copyFile(from, to); }
    catch (e2) { await fs.promises.unlink(to).catch(() => {}); console.warn(`[inv-archive] 실시간 칸을 붙이지 못했습니다(${e2?.code || 'EIO'}) — 칸 없이 씁니다`); return null; }
  }
  return { ...src.live, copied: true };
}
/**
 * 휴지통 표지의 파일을 지우고 표지를 거둔다(지운 것만). 지우기 전에 **이 표지들이 디스크의 색인에 있게** 저장한다(바뀐 것이 없으면 쓰지 않는다) —
 * 다른 작업이 방금 넣고 아직 저장하지 않은 표지의 파일을 먼저 지우지 않게(저장이 비동기라 겹친다). 표지를 거둔 색인은 다음 저장 때 디스크에 간다.
 */
async function emptyTrash(vcId, e) {
  if (!e?.trash?.length) return 0;
  const ids = e.trash.slice();
  if (!(await saveIndex())) return 0;
  const done = [];
  for (const id of ids) { try { await unlinkGen(vcId, id); done.push(id); } catch (err) { console.warn(`[inv-archive] 지울 세대 파일을 지우지 못했습니다(${err?.code || 'EIO'}) — 다음에 다시`); } }
  if (done.length) e.trash = e.trash.filter((x) => !done.includes(x));
  return done.length;
}
/**
 * 있는 세대를 다른 종류로 굳힌다(장애 직전 · 급변 직전이 최근본을 이어받을 때). 원본의 데이터 시각 · 수는 그대로, 머리 줄의 종류 · 보관 시각은 새 세대 것으로
 * 다시 쓴다(파일이 스스로 말하게 — 반증 M4). 실시간 칸: 원본에 있으면 그것, 없으면 liveFrom(그 데이터 시각 이전의 가장 새 일 세대)을 복사한다.
 */
export async function copySlice(vcId, from, kind, { now = Date.now(), drop = null, liveFrom = null } = {}) {
  if (!(await ensureIndex())) throw Object.assign(new Error('보관 색인을 읽지 못해 쓰지 않았습니다'), { code: 'index-unreadable' });
  const e = vcEntry(vcId);
  const id = genIdOf(kind, now, randomBytes(3).toString('hex'));
  let g;
  try {
    const liveCopied = from.live ? from.live.copied === true : !!liveFrom?.live;
    const re = await rewriteHead(await fs.promises.readFile(genFile(vcId, from.id)), { kind, savedAt: now, liveCopied, ...(drop ? { drop } : {}) }, { sha: from.sha });
    await writeBuf(genFile(vcId, id), re.buffer);
    const live = from.live ? await linkLive(vcId, from, id) : await linkLive(vcId, liveFrom, id);
    // 원본이 스스로 지닌 칸(일 세대의 조회분)을 붙였으면 '붙인 칸' 이 아니라 원본 그대로의 칸이다 — copied 표지는 원본의 것을 따른다
    const own = from.live && live ? { ...live, copied: from.live.copied === true } : live;
    g = genOf({ ...from, id, kind, savedAt: now, sha: re.sha, bytes: re.bytes + (own?.bytes || 0), live: own, ...(drop ? { drop } : {}) });
  } catch (err) { await unlinkGen(vcId, id).catch(() => {}); throw err; }
  e.gens.push(g);
  await saveIndex();
  return g;
}
/** 데이터 시각(at) 이하에서 실시간 칸이 있는 가장 새 일 세대(없으면 null) — 장애 직전 · 급변 직전 · 최근본이 쓸 조회분(반증 M3 — 보관 시각이 아니라 데이터 시각으로 자른다). */
export function nearestDailyWithLive(vcId, at) {
  const e = index()?.vcs[vcId];
  if (!e) return null;
  const cut = at ?? Infinity;
  return e.gens.filter((x) => x.kind === 'daily' && x.live && (x.at ?? x.savedAt ?? Infinity) <= cut).sort((a, b) => (b.at ?? b.savedAt ?? 0) - (a.at ?? a.savedAt ?? 0))[0] || null;
}

async function unlinkGen(vcId, id) {
  for (const f of [genFile(vcId, id), liveFile(vcId, id)]) { try { await fs.promises.unlink(f); } catch (err) { if (err?.code !== 'ENOENT') throw err; } }
}
/**
 * 세대 여럿 지우기(보존 · 사람의 삭제) — 색인에서 먼저 빼고 **한 번** 저장한 뒤(디스크에 닿은 뒤) 파일을 지운다(5축 P1 — 지울 때마다 저장하지 않는다).
 *   색인이 저장되지 못하면(읽기 오류 · 다시 세우기 전) 파일을 지우지 않는다. 파일만 남으면 다음 기동이 편입한다(지운 세대가 되살아날 뿐 — 잃지 않는다).
 * @param {Array<{vcId:string, id:string}>} list
 * @returns {Promise<number>} 지운 세대 수
 */
export async function removeSlices(list) {
  if (!(await ensureIndex())) return 0;
  const idx = index();
  const gone = []; const touched = new Set();
  for (const { vcId, id } of list || []) {
    const e = idx?.vcs[vcId];
    if (!e) continue;
    const before = e.gens.length;
    e.gens = e.gens.filter((g) => g.id !== id);
    if (e.gens.length !== before) { gone.push({ vcId, id }); e.trash.push(id); touched.add(vcId); }
  }
  if (!gone.length) return 0;
  if (!(await saveIndex())) return 0;   // 휴지통 표지가 디스크에 닿은 뒤에 지운다 — 그 사이 꺼져도 되살아나지 않는다(반증 2회차 2-3)
  for (const vcId of touched) await emptyTrash(vcId, idx.vcs[vcId]);
  return gone.length;
}
export async function removeSlice(vcId, id) { return (await removeSlices([{ vcId, id }])) === 1; }

/**
 * 세대 읽기 — 조각과 (있으면) 실시간 칸. 지문을 대조한다.
 * @returns {Promise<{ gen:object, slice:object, live:{ meta:object, details:Map }|null, liveErr?:string }>}
 */
export async function loadSlice(vcId, id) {
  const e = index()?.vcs[vcId];
  const g = e?.gens.find((x) => x.id === id);
  if (!g) throw Object.assign(new Error('그 세대가 없습니다'), { code: 'not-found' });
  const buf = await fs.promises.readFile(genFile(vcId, id));
  const slice = await decodeSlice(buf, { sha: g.sha });
  let live = null; let liveErr = '';
  if (g.live) {
    try { live = await decodeLive(await fs.promises.readFile(liveFile(vcId, id)), { sha: g.live.sha }); }
    catch (err) { live = null; liveErr = err?.code === 'sha' ? 'sha' : 'unreadable'; }
  }
  return { gen: g, slice, live, ...(liveErr ? { liveErr } : {}) };
}

/** 엣지가 올린 실시간 칸 — 받은 시각(중앙)과 함께 보관(최신 한 벌). 다음 일 세대가 싣는다. */
export async function writeInbox(vcId, name, details, { at, agent }) {
  if (!(await ensureIndex())) throw Object.assign(new Error('보관 색인을 읽지 못해 받지 않았습니다'), { code: 'index-unreadable' });
  // 이름은 색인에 이름이 없을 때만(엣지가 보낸 이름이 등록 해제 뒤 화면 · 파일 이름을 정하지 않게 — 5축 S5 · 라우트는 중앙 스냅샷 이름을 준다)
  const e = vcEntry(vcId);
  if (!e) throw Object.assign(new Error('보관 색인을 읽지 못해 받지 않았습니다'), { code: 'index-unreadable' });
  if (!e.name && name) e.name = String(name).slice(0, 256);
  const le = await encodeLive({ meta: { vcId, at, vms: details.size, src: 'edge', agent }, details });
  await writeBuf(inboxFile(vcId), le.buffer);
  e.inbox = { at, vms: details.size, bytes: le.bytes, sha: le.sha, agent: String(agent || '').slice(0, 64) };
  await saveIndex();
  return e.inbox;
}
export async function readInbox(vcId) {
  const e = index()?.vcs[vcId];
  if (!e?.inbox) return null;
  return decodeLive(await fs.promises.readFile(inboxFile(vcId)), { sha: e.inbox.sha });
}

/**
 * 기동 때 한 번(또는 색인을 다시 세워야 할 때) — 쓰다 끊긴 임시 파일을 치우고, **색인에 없는 세대 파일은 파일 머리로 색인에 편입한다**(지우지 않는다 —
 * 반증 H2: '고아' 로 지우던 경로가 일부만 든 색인과 만나 보관본 전체를 지웠다). 손상 · 없는 색인도 같은 길로 다시 선다.
 * 종류는 세대 id 의 접두(파일 이름이 진실 — 복사한 세대의 옛 머리도 바로잡힌다), 보관 시각은 머리의 savedAt → 없으면 id 의 시각.
 * 한 번에 하나만 돈다(동시에 부른 쪽은 같은 약속을 기다린다 — 다시 세우는 도중의 쓰기가 반쪽 색인을 저장하지 않게). 읽기 오류 중에는 아무것도 하지 않는다.
 * @returns {Promise<{ swept:number, adopted:number }>}
 */
let _sweepP = null;
export function sweepOnce() {
  if (_swept && !_idx?.rebuild) return Promise.resolve({ swept: 0, adopted: 0 });
  if (!_sweepP) _sweepP = doSweep().finally(() => { _sweepP = null; });
  return _sweepP;
}
async function doSweep() {
  const idx = index();
  if (!idx) return { swept: 0, adopted: 0 };
  let swept = 0; let adopted = 0;
  let dirs = [];
  try { dirs = (await fs.promises.readdir(ROOT(), { withFileTypes: true })).filter((d) => d.isDirectory() && /^vc-[0-9a-f]{20}$/.test(d.name)); }
  catch (err) { if (err?.code !== 'ENOENT') return { swept, adopted }; dirs = []; }   // 폴더 없음 = 처음(편입할 것 없음) · 그 밖의 읽기 오류는 다음에 다시
  for (const d of dirs) {
    const dir = path.join(ROOT(), d.name);
    let names = [];
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (const n of names) if (n.includes('.atmp-')) { swept += sweepStaleAsyncTmp(path.join(dir, n.replace(/^\.(.+)\.atmp-.*$/, '$1'))); }
    const known = new Set();
    for (const e of Object.values(idx.vcs)) { for (const g of e.gens) known.add(g.id); for (const t of e.trash || []) known.add(t); }   // 휴지통 표지는 편입하지 않는다(2-3)
    for (const n of names) {
      const m = /^((latest|daily|fail|drop)-\d{8}-\d{6}-[a-z0-9]{1,6})\.jsonl\.gz$/.exec(n);
      if (!m || known.has(m[1])) continue;
      try {
        const buf = await fs.promises.readFile(path.join(dir, n));
        const meta = await headOf(buf);
        if (!meta?.vcId || dirOf(meta.vcId) !== d.name) continue;
        const e = vcEntry(String(meta.vcId), meta.name || '');
        let live = null;
        try {
          const lb = await fs.promises.readFile(path.join(dir, `${m[1]}.live.jsonl.gz`));
          const lm = await headOf(lb);
          live = { at: numOrNull(lm?.at), vms: numOrNull(lm?.vms), bytes: lb.length, sha: createHash('sha256').update(lb).digest('hex'), src: lm?.src === 'edge' ? 'edge' : 'direct', ...(meta.liveCopied === true ? { copied: true } : {}) };
        } catch { live = null; }
        const g = genOf({ id: m[1], kind: m[2], at: meta.at, savedAt: numOrNull(meta.savedAt) ?? genIdTime(m[1]), vms: meta.vms, hosts: meta.hosts, ds: meta.ds, nets: meta.nets,
          bytes: buf.length + (live?.bytes || 0), sha: createHash('sha256').update(buf).digest('hex'), src: meta.src, live, ...(meta.drop ? { drop: meta.drop } : {}) });
        if (g) { e.gens.push(g); adopted += 1; }
      } catch { /* 읽지 못한 파일은 두고 넘어간다(지우지 않는다 — 다음 기동에 다시 본다) */ }
    }
  }
  // 최근본은 vCenter 마다 하나 — 교체 도중 꺼져 둘이 편입됐으면 가장 새 것만 둔다(2-3). 휴지통 표지는 마저 지운다.
  let trashed = 0;
  for (const e of Object.values(idx.vcs)) {
    const lat = e.gens.filter((g) => g.kind === 'latest').sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    for (const g of lat.slice(1)) { e.gens = e.gens.filter((x) => x !== g); e.trash.push(g.id); trashed += 1; }
  }
  delete idx.rebuild;
  _swept = true;
  if (adopted || trashed || dirs.length) await saveIndex();
  for (const [vcId, e] of Object.entries(idx.vcs)) if (e.trash?.length) await emptyTrash(vcId, e);
  return { swept, adopted };
}
/** 압축 파일의 첫 줄(meta)만 — 손상 복구용(전체를 풀되 첫 줄만 파싱). */
async function headOf(buf) {
  const raw = await new Promise((res, rej) => zlib.gunzip(buf, { maxOutputLength: 512 * 1_048_576 }, (e, r) => (e ? rej(e) : res(r))));
  const end = raw.indexOf(10);
  const o = JSON.parse(raw.toString('utf8', 0, end < 0 ? raw.length : end));
  return o?.t === 'meta' && o.v === FORMAT_V ? o : null;
}

/** 모든 세대(보존 계획 입력) — { vcId, id, kind, savedAt, bytes }. */
export function allGens() {
  const idx = index();
  if (!idx) return [];
  const out = [];
  for (const [vcId, e] of Object.entries(idx.vcs)) for (const g of e.gens) out.push({ vcId, id: g.id, kind: g.kind, at: g.at, savedAt: g.savedAt, bytes: g.bytes, live: !!g.live });
  return out;
}

export function _resetStoreForTest() { _idx = null; _idxErr = null; _swept = false; _sweepP = null; _savedBody = null; _saveSeq = 0; _savedSeq = 0; _rootReady = false; reader.reset(); }
