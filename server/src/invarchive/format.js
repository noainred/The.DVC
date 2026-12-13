/**
 * invarchive/format.js — 보관 파일 형식(gzip 줄 묶음). 한 줄 = JSON 하나:
 *   {"t":"meta", …} · {"t":"vcenter","v":{…}} · {"t":"hosts"|"vms"|"datastores"|"networks","items":[…최대 CHUNK개]} · (실시간 칸 파일) {"t":"live","items":[[ref, 값]…]}
 * 왜 줄 묶음인가: 큰 vCenter(VM 수천 대 · 구성 캐시 포함)를 JSON 하나로 만들고 읽으면 stringify · parse 한 번이 메인 이벤트 루프를 수십~수백 ms 막는다
 * (CLAUDE.md '매 주기 이벤트 루프 블로킹 금지'). 줄마다 나눠 만들고 읽으며 사이사이 양보하고, 압축 · 해제는 libuv 스레드 풀(zlib 비동기)에서 한다.
 * 지문(sha256)은 압축 파일 바이트에 대해 — 색인에 적고 읽을 때 대조한다(디스크 손상 · 손으로 고친 파일을 '보관본' 으로 내보내지 않게).
 */
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { yieldTurn } from '../util/timeSlice.js';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);
export const CHUNK = 250;
export const FORMAT_V = 1;
export const SLICE_KEYS = Object.freeze(['hosts', 'vms', 'datastores', 'networks']);
/** 압축을 푼 뒤 크기 상한 — 손상 · 악성 파일이 메모리를 다 쓰지 않게(가장 큰 vCenter 의 여러 배). */
export const MAX_RAW_BYTES = 512 * 1_048_576;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * 스냅샷 조각 → 압축 버퍼. 줄마다 양보한다.
 * @param {{ meta:object, vcenter:object, hosts:object[], vms:object[], datastores:object[], networks:object[] }} slice
 * @returns {Promise<{ buffer:Buffer, bytes:number, rawBytes:number, sha:string }>}
 */
export async function encodeSlice(slice, { maybeYield = yieldTurn } = {}) {
  const parts = [Buffer.from(`${JSON.stringify({ t: 'meta', v: FORMAT_V, ...(slice.meta || {}) })}\n`)];
  parts.push(Buffer.from(`${JSON.stringify({ t: 'vcenter', v: slice.vcenter || null })}\n`));
  for (const k of SLICE_KEYS) {
    const arr = Array.isArray(slice[k]) ? slice[k] : [];
    for (let i = 0; i < arr.length; i += CHUNK) {
      parts.push(Buffer.from(`${JSON.stringify({ t: k, items: arr.slice(i, i + CHUNK) })}\n`));
      await maybeYield();
    }
  }
  return pack(parts);
}

/**
 * 실시간 전용 칸(vcenter/vmExport.compactLive 값 — moref → { props, nics, disks, guest }) → 압축 버퍼.
 * @param {{ meta:object, details: Map<string, object> | Array<[string, object]> }} live
 */
export async function encodeLive(live, { maybeYield = yieldTurn } = {}) {
  const entries = live.details instanceof Map ? [...live.details] : (Array.isArray(live.details) ? live.details : []);
  const parts = [Buffer.from(`${JSON.stringify({ t: 'meta', v: FORMAT_V, ...(live.meta || {}) })}\n`)];
  for (let i = 0; i < entries.length; i += CHUNK) {
    parts.push(Buffer.from(`${JSON.stringify({ t: 'live', items: entries.slice(i, i + CHUNK) })}\n`));
    await maybeYield();
  }
  return pack(parts);
}

async function pack(parts) {
  const raw = Buffer.concat(parts);
  const buffer = await gzipAsync(raw);
  return { buffer, bytes: buffer.length, rawBytes: raw.length, sha: sha256(buffer) };
}

/**
 * 압축 버퍼 → 줄 객체들. 지문이 주어지면 먼저 대조한다(다르면 던진다 — code 'sha').
 * @returns {Promise<object[]>}
 */
async function unpackLines(buffer, { sha = null, maybeYield = yieldTurn } = {}) {
  if (!Buffer.isBuffer(buffer)) throw Object.assign(new Error('보관 파일이 버퍼가 아닙니다'), { code: 'format' });
  if (sha && sha256(buffer) !== sha) throw Object.assign(new Error('보관 파일의 지문이 색인과 다릅니다(손상 또는 바뀐 파일)'), { code: 'sha' });
  const raw = await gunzipAsync(buffer, { maxOutputLength: MAX_RAW_BYTES });
  const out = [];
  let start = 0;
  while (start < raw.length) {
    let end = raw.indexOf(10, start);
    if (end < 0) end = raw.length;
    if (end > start) {
      let o;
      try { o = JSON.parse(raw.toString('utf8', start, end)); } catch { throw Object.assign(new Error('보관 파일의 줄을 읽지 못했습니다(형식 오류)'), { code: 'format' }); }
      if (!o || typeof o !== 'object' || Array.isArray(o)) throw Object.assign(new Error('보관 파일의 줄이 객체가 아닙니다'), { code: 'format' });
      out.push(o);
      await maybeYield();
    }
    start = end + 1;
  }
  return out;
}

/**
 * 머리 줄(meta)만 고쳐 다시 압축한다(세대를 다른 종류로 굳힐 때 — 파일이 스스로 자기 종류 · 보관 시각을 말하게: 색인을 다시 세워도 장애 직전이
 * 최근본으로 되돌아가지 않는다 · 반증 M4). 지문이 주어지면 먼저 대조한다. 나머지 줄은 바이트 그대로.
 * @returns {Promise<{ buffer:Buffer, bytes:number, rawBytes:number, sha:string }>}
 */
export async function rewriteHead(buffer, patch, { sha = null } = {}) {
  if (sha && sha256(buffer) !== sha) throw Object.assign(new Error('보관 파일의 지문이 색인과 다릅니다(손상 또는 바뀐 파일)'), { code: 'sha' });
  const raw = await gunzipAsync(buffer, { maxOutputLength: MAX_RAW_BYTES });
  const end = raw.indexOf(10);
  let meta;
  try { meta = JSON.parse(raw.toString('utf8', 0, end < 0 ? raw.length : end)); } catch { throw Object.assign(new Error('보관 파일 머리를 읽지 못했습니다'), { code: 'format' }); }
  if (!meta || meta.t !== 'meta') throw Object.assign(new Error('보관 파일 머리(meta)가 없습니다'), { code: 'format' });
  const head = Buffer.from(`${JSON.stringify({ ...meta, ...patch, t: 'meta', v: meta.v })}\n`);
  return pack([head, end < 0 ? Buffer.alloc(0) : raw.subarray(end + 1)]);
}

/** 압축 버퍼 → 조각({ meta, vcenter, hosts, vms, datastores, networks }). 줄 종류를 모르면 버린다(앞으로 늘어날 줄 호환). */
export async function decodeSlice(buffer, o = {}) {
  const lines = await unpackLines(buffer, o);
  const meta = lines[0]?.t === 'meta' ? lines[0] : null;
  if (!meta) throw Object.assign(new Error('보관 파일 머리(meta)가 없습니다'), { code: 'format' });
  const slice = { meta, vcenter: null, hosts: [], vms: [], datastores: [], networks: [] };
  for (const l of lines) {
    if (l.t === 'vcenter') slice.vcenter = l.v && typeof l.v === 'object' ? l.v : null;
    else if (SLICE_KEYS.includes(l.t) && Array.isArray(l.items)) for (const it of l.items) if (it && typeof it === 'object') slice[l.t].push(it);
  }
  return slice;
}

/** 압축 버퍼 → 실시간 칸({ meta, details: Map }). */
export async function decodeLive(buffer, o = {}) {
  const lines = await unpackLines(buffer, o);
  const meta = lines[0]?.t === 'meta' ? lines[0] : null;
  if (!meta) throw Object.assign(new Error('실시간 칸 파일 머리(meta)가 없습니다'), { code: 'format' });
  const details = new Map();
  for (const l of lines) {
    if (l.t !== 'live' || !Array.isArray(l.items)) continue;
    for (const e of l.items) if (Array.isArray(e) && typeof e[0] === 'string' && e[1] && typeof e[1] === 'object') details.set(e[0], e[1]);
  }
  return { meta, details };
}
