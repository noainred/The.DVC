/**
 * invarchive/store.js — 보관 파일 · 색인(디스크). CONFIG_DIR/inv-archive/ 아래:
 *   index.json(색인 — vCenter → 상태 · 세대 목록) · vc-<해시>/<세대 id>.jsonl.gz(조각) · <세대 id>.live.jsonl.gz(실시간 칸) ·
 *   inbox/vc-<해시>.live.jsonl.gz(엣지가 올린 실시간 칸 — 다음 일 세대가 싣는다).
 * 폴더는 설정 백업 · 엣지 설정 push 가 보지 않는다(둘 다 CONFIG_DIR 을 재귀하지 않는다 — backup/service.js collectConfigDir). 크기 때문이다.
 *
 * 지키는 것:
 *  · 쓰기는 임시 파일 → fsync → rename(util/atomicWrite.atomicWriteFileAsync — 스레드 풀). 도중에 꺼져도 앞 세대가 남는다.
 *  · 색인은 파일을 다 쓴 **뒤에** 고친다(색인에 있는 세대는 파일이 있다). 반대 경우(파일만 남음)는 기동 때 고아로 치운다.
 *  · 색인을 **읽지 못하면(EACCES · EIO) 쓰지 않는다** — 빈 색인으로 덮으면 모든 세대를 잃는다(공용 읽기 판정 util/jsonFileRead.js).
 *    손상(형식 오류)이면 보존본으로 옮기고 파일 머리(meta 줄)로 색인을 다시 세운다.
 *  · vCenter id 는 폴더 이름에 쓰지 않는다(콜론 · 경로 문자) — sha256 앞 20자.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync, atomicWriteFileAsync, sweepStaleAsyncTmp } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileLoad.js';
import { numOrNull } from '../util/numOrNull.js';
import { encodeSlice, encodeLive, decodeSlice, decodeLive, FORMAT_V } from './format.js';
import { KINDS, GEN_ID_RE, genIdOf } from './rules.js';

export const ROOT = () => path.join(config.configDir, 'inv-archive');
const INDEX = () => path.join(ROOT(), 'index.json');
const INBOX = () => path.join(ROOT(), 'inbox');
export const dirOf = (vcId) => `vc-${createHash('sha256').update(String(vcId)).digest('hex').slice(0, 20)}`;
const genFile = (vcId, id) => path.join(ROOT(), dirOf(vcId), `${id}.jsonl.gz`);
const liveFile = (vcId, id) => path.join(ROOT(), dirOf(vcId), `${id}.live.jsonl.gz`);
const inboxFile = (vcId) => path.join(INBOX(), `${dirOf(vcId)}.live.jsonl.gz`);

const reader = makeJsonFileReader(INDEX, { tag: 'inv-archive' });
let _idx = null;        // { v, vcs: { [vcId]: { name, state, freshAt, downAt, removedAt, lastDailySlot, inbox, gens: [] } } }
let _idxErr = null;     // 읽기 오류(원본은 그대로) — 그동안 쓰지 않는다
let _swept = false;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
/** 세대 항목 정리(색인에서 읽은 값 — 손으로 고친 색인이 경로 · 종류를 지어내지 못하게). */
function genOf(g) {
  if (!g || typeof g !== 'object' || !GEN_ID_RE.test(String(g.id || '')) || !KINDS.includes(g.kind)) return null;
  const n = (v) => numOrNull(v);
  const live = g.live && typeof g.live === 'object' && /^[0-9a-f]{64}$/.test(String(g.live.sha || ''))
    ? { at: n(g.live.at), vms: n(g.live.vms), bytes: n(g.live.bytes), sha: g.live.sha, src: g.live.src === 'edge' ? 'edge' : 'direct' } : null;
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
    freshAt: n(x.freshAt), downAt: n(x.downAt), removedAt: n(x.removedAt), lastDailySlot: n(x.lastDailySlot), inbox,
    gens: (Array.isArray(x.gens) ? x.gens : []).map(genOf).filter(Boolean),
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
export function saveIndex() {
  if (_idxErr || !_idx) return false;
  const { rebuild: _r, ...body } = _idx;
  atomicWriteFileSync(INDEX(), JSON.stringify(body), { mode: 0o600 });
  reader.reset();
  return true;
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
export async function writeGen(o) {
  const now = o.now ?? Date.now();
  const e = vcEntry(o.vcId, o.name);
  if (!e) throw Object.assign(new Error('보관 색인을 읽지 못해 쓰지 않았습니다'), { code: 'index-unreadable' });
  const id = genIdOf(o.kind, now, randomBytes(3).toString('hex'));
  const counts = { vms: o.slice.vms?.length ?? 0, hosts: o.slice.hosts?.length ?? 0, ds: o.slice.datastores?.length ?? 0, nets: o.slice.networks?.length ?? 0 };
  const enc = await encodeSlice({ ...o.slice, meta: { vcId: o.vcId, name: o.name, kind: o.kind, at: o.at, savedAt: now, src: o.src, ...counts } });
  await writeBuf(genFile(o.vcId, id), enc.buffer);
  let live = null;
  if (o.live && o.live.details) {
    const le = await encodeLive({ meta: { vcId: o.vcId, at: o.live.at, vms: o.live.details.size ?? 0, src: o.live.src }, details: o.live.details });
    await writeBuf(liveFile(o.vcId, id), le.buffer);
    live = { at: o.live.at, vms: o.live.details.size ?? 0, bytes: le.bytes, sha: le.sha, src: o.live.src === 'edge' ? 'edge' : 'direct' };
  }
  const g = genOf({ id, kind: o.kind, at: o.at, savedAt: now, ...counts, bytes: enc.bytes + (live?.bytes || 0), sha: enc.sha, src: o.src, live,
    ...(o.liveWhy ? { liveWhy: o.liveWhy } : {}), ...(o.drop ? { drop: o.drop } : {}) });
  const olds = o.kind === 'latest' ? e.gens.filter((x) => x.kind === 'latest') : [];
  e.gens.push(g);
  e.gens = e.gens.filter((x) => !olds.includes(x));
  saveIndex();
  for (const x of olds) await unlinkGen(o.vcId, x.id);
  return g;
}

/**
 * 있는 세대를 다른 종류로 굳힌다(파일 복사 — 장애 직전 · 급변 직전이 최근본을 이어받을 때). 원본의 시각 · 수 · 실시간 칸을 그대로 둔다.
 */
export async function copyGen(vcId, from, kind, { now = Date.now(), drop = null } = {}) {
  const e = vcEntry(vcId);
  if (!e) throw Object.assign(new Error('보관 색인을 읽지 못해 쓰지 않았습니다'), { code: 'index-unreadable' });
  const id = genIdOf(kind, now, randomBytes(3).toString('hex'));
  await fs.promises.mkdir(path.join(ROOT(), dirOf(vcId)), { recursive: true, mode: 0o700 });
  await fs.promises.copyFile(genFile(vcId, from.id), genFile(vcId, id));
  if (from.live) await fs.promises.copyFile(liveFile(vcId, from.id), liveFile(vcId, id));
  const g = genOf({ ...from, id, kind, savedAt: now, ...(drop ? { drop } : {}) });
  e.gens.push(g);
  saveIndex();
  return g;
}

async function unlinkGen(vcId, id) {
  for (const f of [genFile(vcId, id), liveFile(vcId, id)]) { try { await fs.promises.unlink(f); } catch (err) { if (err?.code !== 'ENOENT') throw err; } }
}
/** 세대 지우기(보존 · 사람의 삭제). 색인에서 먼저 빼고 파일을 지운다(파일만 남으면 고아 — 기동 때 치운다). */
export async function deleteGen(vcId, id) {
  const e = index()?.vcs[vcId];
  if (!e) return false;
  const before = e.gens.length;
  e.gens = e.gens.filter((g) => g.id !== id);
  if (e.gens.length === before) return false;
  saveIndex();
  await unlinkGen(vcId, id);
  return true;
}

/**
 * 세대 읽기 — 조각과 (있으면) 실시간 칸. 지문을 대조한다.
 * @returns {Promise<{ gen:object, slice:object, live:{ meta:object, details:Map }|null, liveErr?:string }>}
 */
export async function readGen(vcId, id) {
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

/**
 * 실시간 칸이 없는 세대(최근본 · 장애 직전 · 급변 직전)에 붙일 조회분 — 그 세대보다 앞선(또는 같은) 가장 새 일 세대의 실시간 칸(시안 ③ '12-04 00:10 조회분').
 * 그 뒤에 생긴 VM 은 칸이 비어 '수집 안 됨' 이 된다(vmExport 가 VM 마다 응답 유무로 판정). 없으면 null.
 * @returns {Promise<{ meta:object, details:Map, fromGen:string } | null>}
 */
export async function readNearestDailyLive(vcId, gen) {
  const e = index()?.vcs[vcId];
  if (!e || !gen) return null;
  const cut = gen.savedAt ?? Infinity;
  const d = e.gens.filter((x) => x.kind === 'daily' && x.live && (x.savedAt ?? Infinity) <= cut).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0];
  if (!d) return null;
  const live = await decodeLive(await fs.promises.readFile(liveFile(vcId, d.id)), { sha: d.live.sha });
  return { ...live, fromGen: d.id };
}

/** 엣지가 올린 실시간 칸 — 받은 시각(중앙)과 함께 보관(최신 한 벌). 다음 일 세대가 싣는다. */
export async function writeInbox(vcId, name, details, { at, agent }) {
  const e = vcEntry(vcId, name);
  if (!e) throw Object.assign(new Error('보관 색인을 읽지 못해 받지 않았습니다'), { code: 'index-unreadable' });
  const le = await encodeLive({ meta: { vcId, at, vms: details.size, src: 'edge', agent }, details });
  await writeBuf(inboxFile(vcId), le.buffer);
  e.inbox = { at, vms: details.size, bytes: le.bytes, sha: le.sha, agent: String(agent || '').slice(0, 64) };
  saveIndex();
  return e.inbox;
}
export async function readInbox(vcId) {
  const e = index()?.vcs[vcId];
  if (!e?.inbox) return null;
  return decodeLive(await fs.promises.readFile(inboxFile(vcId)), { sha: e.inbox.sha });
}

/**
 * 기동 때 한 번 — 쓰다 끊긴 임시 파일 · 색인에 없는 고아 파일을 치우고, 색인이 손상돼 비었으면 파일 머리로 다시 세운다.
 * 읽기 오류 중에는 아무것도 지우지 않는다(색인을 모른다).
 * @returns {Promise<{ swept:number, orphans:number, rebuilt:number }>}
 */
export async function sweepOnce() {
  if (_swept) return { swept: 0, orphans: 0, rebuilt: 0 };
  const idx = index();
  if (!idx) return { swept: 0, orphans: 0, rebuilt: 0 };
  _swept = true;
  let swept = 0; let orphans = 0; let rebuilt = 0;
  let dirs = [];
  try { dirs = (await fs.promises.readdir(ROOT(), { withFileTypes: true })).filter((d) => d.isDirectory() && /^vc-[0-9a-f]{20}$/.test(d.name)); } catch { return { swept, orphans, rebuilt }; }
  const byDir = new Map(Object.keys(idx.vcs).map((id) => [dirOf(id), id]));
  for (const d of dirs) {
    const dir = path.join(ROOT(), d.name);
    let names = [];
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (const n of names) if (n.includes('.atmp-')) { swept += sweepStaleAsyncTmp(path.join(dir, n.replace(/^\.(.+)\.atmp-.*$/, '$1'))); }
    const vcId = byDir.get(d.name);
    const known = new Set((vcId ? idx.vcs[vcId].gens : []).map((g) => g.id));
    for (const n of names) {
      const m = /^((?:latest|daily|fail|drop)-\d{8}-\d{6}-[a-z0-9]{1,6})\.jsonl\.gz$/.exec(n);
      if (!m || known.has(m[1])) continue;
      if (idx.rebuild) {
        // 손상 복구: 파일 머리(meta 줄)만 읽어 색인을 다시 세운다(실시간 칸 파일은 머리로 수만 안다).
        try {
          const buf = await fs.promises.readFile(path.join(dir, n));
          const meta = await headOf(buf);
          if (!meta?.vcId || dirOf(meta.vcId) !== d.name) continue;
          const e = vcEntry(String(meta.vcId), meta.name || '');
          let live = null;
          try {
            const lb = await fs.promises.readFile(path.join(dir, `${m[1]}.live.jsonl.gz`));
            const lm = await headOf(lb);
            live = { at: numOrNull(lm?.at), vms: numOrNull(lm?.vms), bytes: lb.length, sha: createHash('sha256').update(lb).digest('hex'), src: lm?.src === 'edge' ? 'edge' : 'direct' };
          } catch { live = null; }
          const g = genOf({ id: m[1], kind: meta.kind, at: meta.at, savedAt: meta.savedAt, vms: meta.vms, hosts: meta.hosts, ds: meta.ds, nets: meta.nets,
            bytes: buf.length + (live?.bytes || 0), sha: createHash('sha256').update(buf).digest('hex'), src: meta.src, live });
          if (g) { e.gens.push(g); rebuilt += 1; }
        } catch { /* 읽지 못한 파일은 두고 넘어간다(지우지 않는다) */ }
        continue;
      }
      // 색인에 없는 파일 — 색인을 쓰기 전에 끊긴 세대. 하루가 지난 것만 지운다(방금 쓴 것과 경합하지 않게).
      try {
        const st = await fs.promises.stat(path.join(dir, n));
        if (Date.now() - st.mtimeMs > 86_400_000) {
          for (const f of [n, `${m[1]}.live.jsonl.gz`]) await fs.promises.unlink(path.join(dir, f)).catch(() => {});
          orphans += 1;
        }
      } catch { /* */ }
    }
  }
  if (idx.rebuild) {
    // 같은 vCenter 의 최근본이 둘 이상이면 가장 새 것만 최근본으로 둔다.
    for (const e of Object.values(idx.vcs)) {
      const latest = e.gens.filter((g) => g.kind === 'latest').sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
      for (const g of latest.slice(1)) g.kind = 'daily';
    }
    delete idx.rebuild;
    saveIndex();
  }
  return { swept, orphans, rebuilt };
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
  for (const [vcId, e] of Object.entries(idx.vcs)) for (const g of e.gens) out.push({ vcId, id: g.id, kind: g.kind, savedAt: g.savedAt, bytes: g.bytes });
  return out;
}

export function _resetStoreForTest() { _idx = null; _idxErr = null; _swept = false; reader.reset(); }
