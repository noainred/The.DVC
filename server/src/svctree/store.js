/**
 * svctree/store.js — 서비스 트리에서 사람이 고친 것의 저장소(CONFIG_DIR/svc-tree.json 하나 · 비밀 없음). 설계: docs/design/svc-inventory-vcenter-tree/README.md.
 *
 *   { rev,
 *     vcs: { [vCenter id]: { edits: { [폴더 키]: { name?, parent?, hidden?, removed?, at, by } }, added: { 'n:<id>': { name, parent, hidden?, at, by } },
 *                            gears: { '<장비 열쇠>|<폴더 키>': { g: 'st'|'net', key, folder, name, addr?, at, by } },   // 직접 넣은 스토리지 · 네트워크 장비 — 한 장비가 여러 폴더에 들어갈 수 있다(결정 83). 열쇠의 꼴은 isGearKey
 *                            seen: { [vCenter 폴더 키]: { name, path, g? } } } },  // seen = 기록이 가리키는 vCenter 폴더의 그때 길(build.js 가 키를 못 찾으면 길로 찾는다) · g = 그 vCenter 의 고유 번호(adoptGuid)
 *     vms: { [VM 키]: { vc, folder, name, from, at, by } },                       // 포탈에서 옮긴 VM(없으면 vCenter 의 폴더를 따른다) · from = 그 VM 의 vCenter(지금 안 보여도 권한 · 범위를 가릴 수 있게)
 *     bms: { [물리 서버 키]: { vc, folder, name, addr?, from, at, by } } }              // 폴더에 넣은 물리 서버 — 한 서버는 한 폴더('Bare Metal Server' 폴더와는 따로 — 사용자 결정)
 *
 *     hands: { 'h:<16진>': { g, name, kind, model?, memo?, at, by } } }                // 등록 안 된 장비를 손으로 적은 내용(결정 91 ~ 97) — 넣어 둔 폴더가 하나도 없으면 함께 지운다(되돌리면 내용까지 돌아온다). 법인은 넣어 둔 폴더의 법인이다(따로 적지 않는다)
 *
 * vCenter 에는 아무것도 쓰지 않는다. 저장 모델은 bmfolders/store.js 와 같다: 메모리가 진실 · 200ms 디바운스 원자 쓰기 · rev 단조 증가 · 쓰기 응답 직전 flushStore() ·
 * 못 읽으면 빈 트리로 시작하지 않고 503(파일을 덮지 않는다) · 읽기 오류는 30초마다 다시 읽는다 · 초기화는 손상본을 .corrupt.<ts> 로 옮긴 뒤에만.
 * 되돌리기: 쓰기마다 '바꾸기 전/후' 를 메모리에 두고(재시작하면 없어진다) 그 쓰기가 닿은 것(vCenter · 장비)이 그 뒤로 바뀌지 않았을 때만 되돌린다(쓰기와 같은 규칙 하나 — thingsOf).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync, preserveCorrupt, corruptBackupPath, safeLoadText } from '../util/atomicWrite.js';
import { nowMs, READ_RETRY_MS, inRetryWindow } from '../util/jsonFileRead.js';
import { fileMissing } from '../util/fileMissing.js';
import { cleanText } from '../servicemap/store.js';
import { isMemberKey as isBmKey } from '../bmfolders/store.js';
import { FOLDER_REF_RE } from '../vcenter/vmFolders.js';
import { josa } from '../util/josa.js';

const FILE = () => path.join(config.configDir, 'svc-tree.json');
const NAME = 'svc-tree.json';
export const LIMITS = Object.freeze({
  name: 80, by: 64, vcId: 128, path: 4_096, vcs: 300, editsPerVc: 5_000, addedPerVc: 2_000, vms: 50_000, bms: 20_000,
  gearsPerVc: 5_000, hands: 5_000, gearName: 80, gearModel: 80, gearMemo: 200,
  batch: 500, searchRows: 50, tokens: 10, tokenLen: 64, devices: 2_000, changeRows: 500, undo: 200,
});

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const t = (v) => (typeof v === 'string' ? v.trim() : '');
const num = (v) => (Number.isFinite(v) ? v : 0);
const bad = new Set(['__proto__', 'constructor', 'prototype']);
export const newFolderKey = () => `n:${crypto.randomBytes(8).toString('hex')}`;
/** 폴더 키 — '' · f:<moref> · p:<길> · n:<16진 16자>. */
// eslint-disable-next-line no-control-regex
const PATH_KEY = /^p:[^\u0000-\u001f\u007f]{1,4096}$/;
export const isFolderKey = (k) => k === '' || (typeof k === 'string' && ((k.startsWith('f:') && FOLDER_REF_RE.test(k.slice(2))) || PATH_KEY.test(k) || /^n:[0-9a-f]{16}$/.test(k)));
const isVcFolder = (k) => isFolderKey(k) && k !== '' && !k.startsWith('n:');
/** VM 키 — 서비스 인벤토리 vmKeyOf 와 같은 두 꼴(iu:<vCenter>:<instanceUuid> · vm:<vCenter:moref>) + Hyper-V VM(hv:<등록 id>:<VMId> — v3.133 · forest.js hvDevice). */
// eslint-disable-next-line no-control-regex
export const isVmKey = (k) => typeof k === 'string' && k.length <= 200 && /^(?:iu|vm|hv):[^\u0000-\u001f\u007f]{1,190}$/.test(k);
export { isBmKey };

/** 폴더 이름 검사 — { value } | { error }(화면이 그대로 보인다). */
const NO_INK = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g;   // 보이지 않는 글자(너비 0 · 방향 표시) — 이것만으로 된 이름은 빈 이름이다
export function cleanFolderName(v) {
  if (typeof v !== 'string' || !v.slice(0, 4_096).replace(NO_INK, '').trim()) return { error: '폴더 이름을 적어 주세요.' };
  if (v.includes('/')) return { error: '폴더 이름에는 ‘/’ 를 쓸 수 없습니다.' };
  if (v.trim().length > LIMITS.name) return { error: `폴더 이름은 ${LIMITS.name}자까지 적을 수 있습니다.` };
  const r = cleanText(v.normalize('NFC'), LIMITS.name, { label: '폴더 이름' });   // 자모가 갈라진 꼴(NFD)은 합친다 — 눈에 같은 이름이 둘 생기지 않게
  return r.error ? { error: `${r.error}.` } : r;
}

// ───────── 직접 넣는 스토리지 · 네트워크 장비 ─────────
/** 적어 넣을 때 고르는 종류(결정 92) — 화면은 이 글을 그대로 쓴다. */
export const HAND_KINDS = Object.freeze({ st: Object.freeze(['블록', '파일', '백업', '그 밖']), net: Object.freeze(['L4 스위치', 'L2/L3 스위치', '방화벽', '라우터', '그 밖']) });
/** 스토리지(st) · 네트워크(net)인가 — 이름으로 곧바로 찾으면 'constructor' 같은 말이 통과한다. */
export const isGearSide = (g) => typeof g === 'string' && Object.hasOwn(HAND_KINDS, g);
export const newHandKey = () => `h:${crypto.randomBytes(8).toString('hex')}`;
const HAND_KEY = /^h:[0-9a-f]{16}$/;
export const isHandKey = (k) => typeof k === 'string' && HAND_KEY.test(k);
/** 장비 열쇠 — s:<스토리지 id> · w:<SAN 스위치 id> · a:<cvpId>/<장비 키> · h:<16진 16자>(손으로 적은 것). '|' 는 자리 표(gearSlot)의 가르는 글자라 받지 않는다. */
// eslint-disable-next-line no-control-regex
export const isGearKey = (k) => typeof k === 'string' && (HAND_KEY.test(k) || /^[swa]:[^\u0000-\u001f\u007f|]{1,300}$/.test(k));
/** 스토리지(st)인가 네트워크(net)인가 — 손으로 적은 것은 적힌 묶음(g)으로만 안다. */
const gearSide = (k, g) => (k.startsWith('h:') ? g : k.startsWith('s:') ? 'st' : 'net');
export const gearSlot = (key, folder) => `${key}|${folder}`;
/** 같은 장비인가의 기준(결정 95) — 대소문자 · 앞뒤 빈칸을 가르지 않는다. */
export const gearFold = (name) => String(name ?? '').normalize('NFC').trim().toLowerCase();
/** 적은 내용의 검사 — { value: { g, name, kind, model?, memo? } } | { error }(화면이 그대로 보인다). */
export function cleanHand(g, v) {
  if (!isGearSide(g) || !isObj(v)) return { error: '적은 내용을 알 수 없습니다. 화면을 새로 고쳐 다시 적어 주세요.' };
  const o = { g }; const words = [['name', '이름', LIMITS.gearName], ['model', '모델', LIMITS.gearModel], ['memo', '메모', LIMITS.gearMemo]];
  for (const [f, label, max] of words) {
    const raw = v[f]; const ink = typeof raw === 'string' ? raw.slice(0, 4_096).replace(NO_INK, '').trim() : ''; if (raw !== undefined && raw !== null && typeof raw !== 'string') return { error: `${label} 칸의 꼴이 맞지 않습니다.` };
    if (!ink) { if (f === 'name') return { error: '이름을 적어 주세요.' }; continue; }
    if (raw.trim().length > max) return { error: `${label}${josa(label, '은', '는')} ${max}자까지 적을 수 있습니다.` };
    const r = cleanText(raw.normalize('NFC'), max, { label }); if (r.error) return { error: `${r.error}.` }; o[f] = r.value;
  }
  if (!HAND_KINDS[g].includes(v.kind)) return { error: '종류를 골라 주세요.' };
  return { value: { ...o, kind: v.kind } };
}
function normHand(k, v) { if (!isHandKey(k) || !isObj(v)) return null; const r = cleanHand(v.g, v); return r.error ? null : { ...r.value, ...stamp(v) }; }
function normGear(k, v) {
  if (!isObj(v) || !isGearKey(v.key) || typeof v.folder !== 'string' || !isFolderKey(v.folder) || k !== gearSlot(v.key, v.folder) || !isGearSide(v.g) || gearSide(v.key, v.g) !== v.g) return null;
  return { g: v.g, key: v.key, folder: v.folder, name: t(v.name).slice(0, 128), ...(v.addr === true ? { addr: true } : {}), ...stamp(v) };
}

const stamp = (v) => ({ at: num(v.at), by: t(v.by).slice(0, LIMITS.by) });
function normEdit(k, v) {
  if (!isVcFolder(k) || !isObj(v)) return null;
  const o = {};
  if (typeof v.name === 'string') { const n = cleanFolderName(v.name); if (!n.error) o.name = n.value; }
  if (typeof v.parent === 'string' && isFolderKey(v.parent) && v.parent !== k) o.parent = v.parent;
  if (v.hidden === true) o.hidden = true;
  if (v.removed === true) o.removed = true;
  return Object.keys(o).length ? { ...o, ...stamp(v) } : null;
}
function normAdded(k, v) {
  if (!/^n:[0-9a-f]{16}$/.test(k) || !isObj(v)) return null;
  const n = cleanFolderName(v.name);
  if (n.error || typeof v.parent !== 'string' || !isFolderKey(v.parent) || v.parent === k) return null;
  return { name: n.value, parent: v.parent, ...(v.hidden === true ? { hidden: true } : {}), ...stamp(v) };
}
const isGuid = (g) => typeof g === 'string' && /^[\w-]{8,64}$/.test(g);
function normSeen(k, v) {
  if (!isVcFolder(k) || !isObj(v) || typeof v.path !== 'string' || !v.path.includes('|') || !PATH_KEY.test(`p:${v.path}`)) return null;   // 길 키가 될 수 있는 것만(adoptGuid 가 길을 키로 쓴다)
  return { name: t(v.name).slice(0, 160), path: v.path, ...(isGuid(v.g) ? { g: v.g } : {}) };
}
function normPlace(okKey, k, v, addr) {
  if (!okKey(k) || !isObj(v)) return null;
  const vc = t(v.vc);
  if (!vc || vc.length > LIMITS.vcId || bad.has(vc) || typeof v.folder !== 'string' || !isFolderKey(v.folder)) return null;
  const from = t(v.from); const okFrom = from && from.length <= LIMITS.vcId && !bad.has(from);
  return { vc, folder: v.folder, name: t(v.name).slice(0, 128), ...(addr && v.addr === true ? { addr: true } : {}), ...(okFrom ? { from } : {}), ...stamp(v) };
}
const NORM = { edits: normEdit, added: normAdded, gears: normGear, seen: normSeen };
const CAP = { edits: LIMITS.editsPerVc, added: LIMITS.addedPerVc, gears: LIMITS.gearsPerVc, seen: LIMITS.editsPerVc * 4 };
const normVm = (k, v) => normPlace(isVmKey, k, v, false);
const normBm = (k, v) => normPlace(isBmKey, k, v, true);
/** 장비 하나에 한 줄인 최상위 맵 — 나머지(NORM)는 vCenter 몫이다. */
const TOP = { vms: normVm, bms: normBm, hands: normHand };
const emptyRec = () => ({ edits: {}, added: {}, gears: {}, seen: {} });
const anyIn = (rec) => Object.keys(NORM).some((m) => Object.keys(rec[m]).length > 0);
export const emptyStore = () => ({ rev: 0, vcs: {}, vms: {}, bms: {}, hands: {} });

/** 기록은 남겼지만 그 안의 칸을 잃었는가(모르는 칸 · 잘린 글) — 우리가 쓴 파일은 다시 읽어도 그대로라 늘 거짓이다. */
const lossy = (v, e) => Object.keys(v).some((f) => e[f] !== v[f] && !(v[f] === false && e[f] === undefined));
function pickMap(raw, norm, cap, st) {
  const o = {}; let n = 0;
  if (isObj(raw)) for (const [k, v] of Object.entries(raw)) { const e = bad.has(k) || n >= cap ? null : norm(k, v); if (!e || lossy(v, e)) st.dropped += 1; if (!e) continue; o[k] = e; n += 1; } else if (raw !== undefined) st.dropped += 1;
  return o;
}
/** 아는 꼴만 남긴다. st.dropped = 버린 것의 수(모르는 칸 · 꼴이 틀린 기록 · 상한 초과) — 0 이 아니면 첫 저장 전에 원본을 옆에 남긴다(keepOriginal). */
export function normalizeStore(raw, st = { dropped: 0 }) {
  const o = emptyStore();
  if (!isObj(raw)) return o;
  for (const k of Object.keys(raw)) if (!Object.hasOwn(o, k)) st.dropped += 1;
  o.rev = num(raw.rev);
  if (raw.vcs !== undefined && !isObj(raw.vcs)) st.dropped += 1;
  if (isObj(raw.vcs)) for (const [i, [vc, r]] of Object.entries(raw.vcs).entries()) {
    if (i >= LIMITS.vcs || !t(vc) || vc.length > LIMITS.vcId || bad.has(vc) || !isObj(r)) { st.dropped += 1; continue; }
    const rec = emptyRec(); for (const m of Object.keys(NORM)) rec[m] = pickMap(r[m], NORM[m], CAP[m], st); for (const m of Object.keys(r)) if (!Object.hasOwn(NORM, m)) st.dropped += 1;
    if (anyIn(rec)) o.vcs[vc] = rec;
  }
  for (const m of Object.keys(TOP)) o[m] = pickMap(raw[m], TOP[m], LIMITS[m], st);
  return o;
}

// ───────── 메모리 상태 ─────────
const fresh = () => ({ data: null, err: null, isRead: false, readAt: 0, mtime: null, timer: null, dirty: false, recov: 0, saveErr: null, dropped: 0, undo: new Map(), epoch: '', seq: 0, ver: new Map(), guid: new Map() });
const S = fresh();
/** 저장소를 통째로 새로 들였다(시작 · 회복 · 초기화) — 화면이 들고 있던 판 번호 · 되돌리기는 모두 옛것이 된다. */
function adopt(data) { S.data = deepFreeze(data); S.epoch = crypto.randomBytes(4).toString('hex'); S.seq = 0; S.ver = new Map(); S.undo.clear(); }
const mtimeOf = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return null; } };
function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; }
function readJson(file) {
  let txt;
  try { txt = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e?.code === 'ENOENT') return { missing: true };
    return { error: `읽기 실패(${String(e?.code || e?.message || e).slice(0, 60)})`, readError: true };
  }
  try { const v = JSON.parse(txt); return isObj(v) ? { value: v } : { error: '형식 오류(객체가 아님)' }; } catch (e) { return { error: `형식 오류(${safeLoadText(e, 120)})` }; }
}
function ensureLoaded() {
  if (S.data && !(S.err && (mtimeOf(FILE()) !== S.mtime || (S.isRead && !inRetryWindow(nowMs(), S.readAt + READ_RETRY_MS, READ_RETRY_MS))))) return;
  const r = readJson(FILE());
  S.mtime = mtimeOf(FILE());
  if (r.error) {
    if (S.err !== r.error) console.error(`[svctree] ${NAME} 을 읽지 못했습니다 — ${r.error}. 빈 트리로 시작하지 않고 쓰기를 막습니다(${r.readError ? '읽기 오류 — 원본은 그대로 두고 30초마다 다시 읽습니다' : '손상 — 백업에서 복원하거나 관리자가 초기화'}).`);
    S.err = r.error; S.isRead = !!r.readError; S.readAt = nowMs(); adopt(emptyStore());
  } else {
    if (S.err) S.recov += 1; const st = { dropped: 0 }; S.err = null; S.isRead = false; adopt(normalizeStore(r.missing ? null : r.value, st)); S.dropped = st.dropped;
    if (st.dropped) console.warn(`[svctree] ${NAME} 에서 알 수 없는 꼴의 기록 ${st.dropped}개를 읽지 않았습니다(다른 판이 쓴 파일일 수 있습니다) — 다음 저장 전에 원본을 옆에 남깁니다.`);
  }
}
/** 버린 기록이 있는 파일을 덮어쓰기 전에 원본을 .corrupt.<ts> 로 베껴 둔다 — 못 베끼면 던진다(저장하지 않는다). */
function keepOriginal() {
  if (!S.dropped) return;
  const bak = corruptBackupPath(FILE()); try { fs.copyFileSync(FILE(), bak, fs.constants.COPYFILE_EXCL); } catch (e) { if (e?.code !== 'ENOENT') throw e; S.dropped = 0; return; }
  S.dropped = 0; console.warn(`[svctree] ${NAME} 원본을 ${path.basename(bak)} 로 남겼습니다.`);
}
/** 못 읽음 — { main, readError?, readFiles? }(util/storeUnreadReason.js 가 문구로 바꾼다) · 정상이면 null. */
export function storeLoadError() { ensureLoaded(); return S.err ? { main: S.err, ...(S.isRead ? { readError: true, readFiles: [NAME] } : {}) } : null; }
export function storeSaveError() { return S.saveErr; }
function flush() {
  if (S.timer) { clearTimeout(S.timer); S.timer = null; }
  if (!S.dirty || S.err) return true;
  try { keepOriginal(); atomicWriteFileSync(FILE(), JSON.stringify(S.data)); S.dirty = false; S.mtime = mtimeOf(FILE()); S.saveErr = null; return true; }
  catch (e) {
    S.saveErr = String(e?.code || e?.message || e).slice(0, 80);
    console.error(`[svctree] ${NAME} 저장 실패:`, e?.message);
    S.timer = setTimeout(flush, 5000); S.timer.unref?.();   // 메모리의 변경은 남아 있다 — 다음 쓰기를 기다리지 않고 다시 쓴다
    return false;
  }
}
/** 쓰기 응답 직전에 부른다 — 저장 실패를 성공으로 감추지 않는다. */
export const flushStore = () => flush();
function schedule() { if (S.timer) return; S.timer = setTimeout(flush, 200); S.timer.unref?.(); }
export function storeRev() { ensureLoaded(); return `${S.data.rev}${S.recov ? `r${S.recov}` : ''}`; }
/**
 * 화면에 주는 판 번호 — 화면은 쓸 때 자기가 받은 것을 돌려보내고(rev), 그 쓰기가 **건드리는 것**이 그 뒤로 바뀌었으면 거절한다(다른 사람이 바꾼 것을 덮지 않는다). 되돌리기도 같은 규칙이다.
 *   건드리는 것(thingsOf) = 모양이 달라지는 vCenter + 자리가 바뀌는 장비. 쓰기마다 그것들의 판을 올리고(bump) 쓰기 · 되돌리기는 그것들의 판만 본다 — 올리는 집합과 보는 집합이 **같은 하나**다.
 *   동작마다 시각 · 자리 · 건수를 따로 견주거나 두 집합을 따로 두지 않는다 — 빠뜨린 것이 곧 구멍이거나 상관없는 409 다(2026-12-22 점검에서 둘 다 나왔다).
 *   번호(seq)는 저장소의 rev 와 따로 센다 — 수집을 따라 길만 고쳐 적은 것(followVcenter)은 화면의 모양을 바꾸지 않는다.
 */
export function viewToken() { ensureLoaded(); return `${S.epoch}-${S.seq}`; }
const vcThing = (vc) => `vc|${vc}`;
function bump(things) { if (!things.size) return; S.seq += 1; for (const x of things) S.ver.set(x, S.seq); }
const anyAfter = (things, n) => { for (const x of things) if ((S.ver.get(x) ?? 0) > n) return true; return false; };
/** 화면의 번호 뒤로 그중 하나라도 바뀌었는가(모르는 번호면 바뀐 것으로 본다). */
function staleFor(token, things) {
  const i = typeof token === 'string' ? token.indexOf('-') : -1; const n = i > 0 ? Number(token.slice(i + 1)) : NaN;
  return !(Number.isInteger(n) && token.slice(0, i) === S.epoch && !anyAfter(things, n));
}
export function changedSince(token, vc) { ensureLoaded(); return staleFor(token, [vcThing(vc)]); }
/** 바뀐 줄(길 기록 seen 은 뺀 것) → 건드린 것. 직접 넣은 스토리지 · 네트워크(gears)는 여러 폴더에 있을 수 있어 그 vCenter 만 · 손으로 적은 것(hands)은 내용이 함께 살고 지므로 그 장비 자신도 — 내용을 고치면 그것이 보이는 vCenter 전부(homes). 장비는 그 장비 자신과, 바뀌기 전 · 후에 놓인 vCenter. VM 이 다른 vCenter 로 가면 원래 vCenter(from)도 —
 *  기록이 없는 VM 은 거기에 보이고, 새로 놓인 곳을 볼 수 없는 계정에게도 거기에 보인다(forest.js seesRec). 물리 서버는 기록이 없으면 어디에도 보이지 않는다. */
function thingsOf(diff, homes = () => []) {
  const o = new Set();
  for (const [m, vc, k, was, now] of diff) {
    if (m === 'edits' || m === 'added') { o.add(vcThing(vc)); continue; }
    if (m === 'gears') { o.add(vcThing(vc)); const g = (now || was).key; if (isHandKey(g)) o.add(`hands|${g}`); continue; }
    if (m === 'hands') { o.add(`hands|${k}`); for (const id of homes(k)) o.add(vcThing(id)); continue; }
    o.add(`${m}|${k}`); const home = m === 'vms' ? now?.from || was?.from : '';
    for (const id of [was?.vc, now?.vc, was?.vc !== now?.vc ? home : '']) if (id) o.add(vcThing(id));
  }
  return o;
}
/** 읽기 전용(동결). 고치려면 mutate(). */
export function peekStore() { ensureLoaded(); return S.data; }

/** 어느 기록도 가리키지 않는 seen 은 버린다(쌓이지 않게). */
function pruneSeen(rec, vc, vms, bms) {
  const used = new Set();
  for (const [k, e] of Object.entries(rec.edits)) { used.add(k); if (e.parent) used.add(e.parent); }
  for (const a of Object.values(rec.added)) used.add(a.parent);
  for (const p of Object.values(rec.gears)) used.add(p.folder);
  for (const m of [vms, bms]) for (const p of Object.values(m)) if (p.vc === vc) used.add(p.folder);
  for (const k of Object.keys(rec.seen)) if (!used.has(k)) delete rec.seen[k];
}
/** 손으로 적은 장비 → 놓인 vCenter 들. 물을 때 한 번만 훑는다 — 장비마다 다시 훑으면(handHomes) 수천 대를 한꺼번에 지우거나 되살릴 때 (장비 × 줄) 로 늘어 이벤트 루프가 수 초 멈춘다. */
export function homesIn(...sides) {
  let by = null;
  return (key) => {
    if (!by) { by = new Map(); for (const vcs of sides) for (const [vc, rec] of Object.entries(vcs)) for (const p of Object.values(rec.gears)) if (isHandKey(p.key)) { const o = by.get(p.key); if (o) o.add(vc); else by.set(p.key, new Set([vc])); } }
    return by.get(key) || [];
  };
}
/** 손으로 적은 장비가 놓인 vCenter — vcs = 저장소의 vcs 꼴. */
export function handHomes(vcs, key) { const o = []; for (const [vc, rec] of Object.entries(vcs)) if (Object.values(rec.gears).some((p) => p.key === key)) o.push(vc); return o; }
/**
 * 쓰기 한 번 — fn(d) 이 { error } 를 돌려주면 아무것도 바뀌지 않는다. d.rec(vc) 는 그 vCenter 몫의 고칠 수 있는 사본, d.vms · d.bms · d.hands 는 얕은 사본이다
 * (안의 항목은 동결된 지금 값 — 고치지 말고 새 객체로 바꿔 넣는다). 바뀐 칸만 다시 검사하고, 바꾸기 전/후를 되돌리기 표에 둔다.
 * @param {(d)=>({error}|null)} [o.check] 다 고친 초안의 마지막 검사(되돌리기 — 겹친 이름 · 고리) · o.keep(diff) 되돌릴 때 쓰려고 이 쓰기 **전**의 모양에서 적어 둘 것(부른 쪽이 주고 undoTarget 으로 되받는다) ·
 *   o.seen 화면이 본 판 번호(viewToken) — 건드리는 것이 그 뒤로 바뀌었으면 409(주지 않으면 견주지 않는다 — 포탈 스스로 하는 쓰기)
 *   돌려주는 prev = 이 쓰기 **바로 앞**의 판 번호 — 화면이 들고 있던 것과 같으면 그 사이 아무도 쓰지 않았다. 요청이 도착했을 때의 번호를 쓰면 안 된다(기다리는 동안 끼어든 남의 쓰기까지 본 것이 된다).
 * @returns {{ok:true, prev:string, changed:number, undo:string|null, diff:Array, result?:any} | {ok:false, status:number, code?:string, error:string}}
 */
export const CHANGED = Object.freeze({ status: 409, code: 'changed', error: '화면을 연 뒤로 서비스 트리가 바뀌었습니다. 지금 모양을 보고 다시 해 주세요.' });
export function mutate(fn, { by = '', check = null, keep = null, seen = null } = {}) {
  ensureLoaded();
  if (S.err) return { ok: false, status: 503, code: 'registryUnreadable', error: `${NAME} 을 읽지 못해 쓰기를 막았습니다 — ${S.err}` };
  const prev = S.data; const from = viewToken(); const touched = new Map();
  const d = {
    vms: { ...prev.vms }, bms: { ...prev.bms }, hands: { ...prev.hands },
    rec: (vc) => { if (!touched.has(vc)) { const r = prev.vcs[vc] || emptyRec(); touched.set(vc, Object.fromEntries(Object.keys(NORM).map((m) => [m, { ...r[m] }]))); } return touched.get(vc); },
    touched: () => [...touched.keys()],
  };
  let r = fn(d) || {}; if (!r.error && check) { const c = check(d, prev); if (c?.error) r = c; }
  if (r.error) return { ok: false, status: r.status || 400, ...(r.code ? { code: r.code } : {}), error: r.error };
  const diff = [];
  const settle = (before, next, norm, tag) => {
    for (const k of new Set([...Object.keys(before), ...Object.keys(next)])) {
      if (before[k] === next[k]) continue;
      const o = next[k] === undefined ? null : norm(k, next[k]);
      if (o) next[k] = deepFreeze(o); else delete next[k];
      if (before[k] !== next[k]) diff.push([...tag, k, before[k], next[k]]);
    }
  };
  // 넣어 둔 폴더가 하나도 없는 '적은 내용' 은 함께 없어진다(결정 97) — 되돌리기 표에는 남아 내용까지 돌아온다
  if (Object.keys(d.hands).length) { const kept = new Set(); for (const vc of new Set([...Object.keys(prev.vcs), ...touched.keys()])) for (const p of Object.values((touched.get(vc) || prev.vcs[vc]).gears)) if (isHandKey(p.key)) kept.add(p.key); for (const k of Object.keys(d.hands)) if (!kept.has(k)) delete d.hands[k]; }
  for (const m of Object.keys(TOP)) settle(prev[m], d[m], TOP[m], [m, '']);
  if (Object.keys(d.vms).length > LIMITS.vms) return { ok: false, status: 400, error: `옮긴 VM 은 최대 ${LIMITS.vms}대까지 저장합니다.` };
  if (Object.keys(d.bms).length > LIMITS.bms) return { ok: false, status: 400, error: `폴더에 넣은 물리 서버는 최대 ${LIMITS.bms}대까지 저장합니다.` };
  if (Object.keys(d.hands).length > LIMITS.hands) return { ok: false, status: 400, error: `직접 적은 장비는 최대 ${LIMITS.hands}대까지 저장합니다.` };
  const vcs = { ...prev.vcs };
  for (const [vc, rec] of touched) {
    pruneSeen(rec, vc, d.vms, d.bms);
    const b = prev.vcs[vc] || emptyRec();
    for (const m of Object.keys(NORM)) settle(b[m], rec[m], NORM[m], [m, vc]);
    if (Object.keys(rec.added).length > LIMITS.addedPerVc) return { ok: false, status: 400, error: `포탈에서 만든 폴더는 vCenter 마다 최대 ${LIMITS.addedPerVc}개입니다.` };
    if (Object.keys(rec.edits).length > LIMITS.editsPerVc) return { ok: false, status: 400, error: `고친 폴더는 vCenter 마다 최대 ${LIMITS.editsPerVc}개입니다.` };
    if (Object.keys(rec.gears).length > LIMITS.gearsPerVc) return { ok: false, status: 400, error: `직접 넣은 스토리지 · 네트워크 장비는 vCenter 마다 최대 ${LIMITS.gearsPerVc}줄입니다.` };
    if (anyIn(rec)) vcs[vc] = deepFreeze(rec); else delete vcs[vc];
  }
  if (!diff.length) return { ok: true, prev: from, changed: 0, undo: null, diff: [], result: r.result };
  const real = diff.filter((x) => x[0] !== 'seen');
  const things = thingsOf(real, homesIn(prev.vcs, vcs)); if (seen != null && staleFor(seen, things)) return { ok: false, ...CHANGED };
  const extra = keep ? keep(real) : null;
  S.data = Object.freeze({ rev: prev.rev + 1, vcs: Object.freeze(vcs), vms: Object.freeze(d.vms), bms: Object.freeze(d.bms), hands: Object.freeze(d.hands) });
  bump(things); S.dirty = true; schedule();
  const token = crypto.randomBytes(12).toString('hex');
  S.undo.set(token, { ...extra, diff, by, vcs: [...touched.keys()], things, seq: S.seq });
  while (S.undo.size > LIMITS.undo) S.undo.delete(S.undo.keys().next().value);
  return { ok: true, prev: from, changed: real.length, undo: token, diff: real, result: r.result };
}
/**
 * 되돌리기 표의 한 건이 건드리는 것(권한 · 같은 법인 판정용 — 라우트가 본다) — 없으면 null. **실제로 바뀐 줄에서** 뽑는다(동작이 늘어도 빠지지 않게).
 *   vcs = 바뀌는 vCenter · places = 다른 vCenter 로 옮겨지거나 새로 놓이거나 빠지는 장비 { kind, key, rec, back(되돌리면 놓일 vCenter · 빠지면 '') }.
 *   직접 넣은 스토리지 · 네트워크(gears · hands)는 넣지 않는다 — 그 vCenter 의 쓰기 권한(vcs)으로 충분하다. 되돌린 결과는 그 쓰기를 하지 않은 것과 같다.
 *   stale = 그 뒤로 바뀌어 어차피 되돌릴 수 없다(장비를 따지기 전에 이것부터 답한다 — 까닭이 갈리면 볼 수 없는 장비가 있다는 것이 드러난다).
 *   같은 vCenter 안에서 폴더만 바뀌는 장비는 넣지 않는다 — 폴더를 없앨 때 딸려 움직인, 그 계정이 볼 수 없는 장비일 수 있고 그 vCenter 의 쓰기 권한으로 충분하다.
 */
export function undoTarget(token) {
  const u = typeof token === 'string' ? S.undo.get(token) : null; if (!u) return null;
  const vcs = new Set(u.vcs); const places = [];
  for (const [m, , key, was, now] of u.diff) {
    if (m !== 'vms' && m !== 'bms') continue;
    for (const p of [was, now]) if (p) vcs.add(p.vc);
    if (was?.vc !== now?.vc) places.push({ kind: m === 'vms' ? 'vm' : 'bm', key, rec: was || now, back: was?.vc || '' });
  }
  return { by: u.by, vcs: [...vcs], places, clash: u.clash, off: u.off, stale: anyAfter(u.things, u.seq) };
}
/** 그 사이 바뀌어 되돌릴 수 없다 — 무엇이 바뀌었는지 가르지 않는다: 그것이 이 계정이 볼 수 없는 장비일 수 있다. */
export const UNDO_CHANGED = Object.freeze({ status: 409, code: 'undo-changed', error: '되돌릴 수 없습니다 — 그 뒤로 서비스 트리가 바뀌었습니다. 지금 모양을 보고 필요한 것만 다시 바꿔 주세요.' });
/**
 * 바로 앞의 쓰기를 무른다 — 그 쓰기가 닿은 것이 그 뒤로 바뀌었으면 거절한다(쓰기와 같은 규칙 하나 — 되돌릴 자리마다 따로 견주면, 그 사이 안에 들어온 장비나 없어진 폴더처럼 빠뜨린 것이 곧 구멍이다).
 *   그래서 되돌린 결과는 그 쓰기 앞의 모양 그대로다. 그 사이 vCenter 쪽이 바뀐 것만 check 가 본다(겹친 이름 · 고리).
 */
export function undo(token, { by = '', check = null } = {}) {
  const u = typeof token === 'string' ? S.undo.get(token) : null;
  if (!u) return { ok: false, status: 409, code: 'undo-gone', error: '되돌릴 수 없습니다 — 이미 되돌렸거나, 그 뒤로 바꾼 것이 많거나, 포탈이 다시 시작됐습니다. 지금 모양을 보고 필요한 것만 다시 바꿔 주세요.' };
  if (anyAfter(u.things, u.seq)) return { ok: false, ...UNDO_CHANGED };
  const r = mutate((d) => {
    for (const [m, vc, k, before] of u.diff) {
      const o = TOP[m] ? d[m] : d.rec(vc)[m];
      // 길(seen)은 빠진 것만 채운다 — 남아 있으면 그쪽이 지금 것이다(followVcenter). 그 쓰기가 적은 길은 지우지 않아도 된다: d.rec 으로 연 vCenter 는 아무도 안 쓰는 길을 pruneSeen 이 버린다
      if (m === 'seen') { if (before !== undefined && !o[k]) o[k] = before; } else if (before === undefined) delete o[k]; else o[k] = before;
    }
    return {};
  }, { by, check });
  if (r.ok) { S.undo.delete(token); if (r.undo) S.undo.delete(r.undo); }   // 되돌린 것을 다시 되돌리는 단추는 없다
  return r.ok ? { ...r, undo: null } : r;
}
/** 마지막으로 받은 그 vCenter 의 고유 번호(다시 시작한 뒤 아직 받지 못했으면 기록에 달린 것) — 한두 번 빠진 수집 동안에 적는 기록도 이것을 달아 둔다(없이 적으면 새로 깐 뒤 옛 ref 를 그대로 믿는다). */
export const lastGuidOf = (vc) => S.guid.get(vc) || Object.values(S.data?.vcs[vc]?.seen || {}).find((s) => s.g)?.g || '';
/**
 * 폴더 목록(ref)을 받은 vCenter 를 따라간다 — 적어 둔 폴더의 이름 · 길을 **지금 것으로** 맞춘다. 수집마다 부르고(follow.js — 화면을 연 사람이 없어도), 바뀐 것이 없으면 아무것도 쓰지 않는다.
 *   ① 이름 · 자리가 바뀐 폴더: 적어 둔 길을 새로 적는다(그 폴더가 나중에 없어지면 이 길로 가장 가까운 위 폴더를 찾는다 — 옛 길이면 엉뚱한 곳이다)
 *   ② 길로 적은 기록(p: — 구버전 엣지의 수집) · 새로 깐 vCenter(고유 번호가 바뀌면 옛 ref 는 다른 폴더다): 길로 찾은 지금 폴더의 ref 로 옮겨 적는다. 못 찾으면 길로 남긴다
 *   ③ vCenter 가 포탈과 같아진 것(이름 · 자리)은 기록을 지운다 — 남겨 두면 '바꾼 곳' 에 보이지 않다가 vCenter 가 다시 바뀔 때 되살아난다
 * base = build.js baseOf() 의 결과. 돌려주는 값: 썼는가.
 */
export function followVcenter(vc, base) {
  ensureLoaded(); if (S.err || base.mode !== 'list') return false; const g = isGuid(base.guid) ? { g: base.guid } : {};
  if (g.g) {   // 새로 깐 vCenter — 같은 ref 가 다른 폴더를 가리킨다. 기록이 하나도 없어도 그 vCenter 의 판을 올린다: 열려 있던 화면의 쓰기와 그 앞의 되돌리기가 옛 ref 로 들어오지 않게
    const was = S.guid.get(vc); S.guid.set(vc, g.g); if (was && was !== g.g) { bump(new Set([vcThing(vc)])); S.data = Object.freeze({ ...S.data, rev: S.data.rev + 1 }); }   // rev 도 — 옛 번호를 담은 응답 캐시가 남지 않게
  }
  const rec = S.data.vcs[vc]; if (!rec) return false;
  if (!g.g && Object.values(rec.seen).some((s) => s.g)) return false;   // 번호를 달아 둔 기록인데 이번 수집에 번호가 없다 — 같은 vCenter 인지 모르는 채로 길을 고쳐 적지 않는다(새로 깐 것이면 남의 폴더의 길로 굳는다). 번호가 오는 다음 수집에 따라간다
  const to = new Map(); const seen = {}; let changed = false;
  for (const [k, s] of Object.entries(rec.seen)) {
    const alien = k.startsWith('p:') || (!!g.g && !!s.g && s.g !== g.g); let nk = k;
    if (alien) { nk = base.find(s.path) ?? `p:${s.path}`; if (nk !== k) to.set(k, nk); }
    const n = base.nodes.get(nk); const want = n ? { name: n.vcName, path: n.path, ...g } : alien ? { name: s.name, path: s.path } : s;
    const v = want === s ? s : normSeen(nk, want) || s;   // 저장되는 꼴로 다듬은 뒤 견준다 — 앞뒤 빈칸 · 긴 이름이 수집마다 '바뀐 것' 이 되지 않게
    if (nk !== k || v.name !== s.name || v.path !== s.path || v.g !== s.g) changed = true; seen[nk] = v;
  }
  const re = (k) => to.get(k) ?? k; const edits = {}; let cut = false;
  for (const [k, e] of Object.entries(rec.edits)) {
    const nk = re(k); const ne = e.parent !== undefined && to.has(e.parent) ? { ...e, parent: re(e.parent) } : e; const cur = edits[nk];
    edits[nk] = !cur ? ne : cur.at > ne.at ? { ...ne, ...cur } : { ...cur, ...ne };   // 같은 폴더의 기록이 둘이면 나중 것이 이긴다(overlayOf 와 같다)
  }
  for (const [k, e] of Object.entries(edits)) {
    const n = base.nodes.get(k); if (!n) continue; const { name, parent, ...o } = e; const sameName = name !== undefined && name === n.vcName; const sameUp = parent !== undefined && parent === n.vcParent; if (!sameName && !sameUp) continue;
    cut = true; const v = { ...o, ...(name === undefined || sameName ? {} : { name }), ...(parent === undefined || sameUp ? {} : { parent }) }; if (Object.keys(v).some((x) => x !== 'at' && x !== 'by')) edits[k] = v; else delete edits[k];
  }
  if (!changed && !to.size && !cut) return false;
  const r = mutate((d) => {
    const x = d.rec(vc); x.edits = edits; x.seen = seen;
    for (const [k, a] of Object.entries(x.added)) if (to.has(a.parent)) x.added[k] = { ...a, parent: re(a.parent) };
    // 새 표에 모은다 — 제자리에서 고치면 ref 가 밀리거나 서로 바뀐 폴더에서 앞줄의 새 자리가 아직 옮기지 않은 뒷줄의 옛 자리와 겹쳐 한쪽이 말없이 사라진다
    const gears = {}; for (const p of Object.values(x.gears)) { const v = to.has(p.folder) ? { ...p, folder: re(p.folder) } : p; const nk = gearSlot(v.key, v.folder); if (!gears[nk] || gears[nk].at < v.at) gears[nk] = v; } x.gears = gears;
    if (to.size) for (const m of [d.vms, d.bms]) for (const [k, p] of Object.entries(m)) if (p.vc === vc && to.has(p.folder)) m[k] = { ...p, folder: re(p.folder) };
    return {};
  }, { by: 'system' });
  if (r.undo) S.undo.delete(r.undo);
  if (r.ok && to.size) console.warn(`[svctree] vCenter ${vc} 의 폴더 기록 ${to.size}개를 지금 목록의 폴더로 다시 이었습니다(길로 적은 기록이거나 vCenter 를 새로 깔았습니다).`);
  return r.ok;
}

/** 손상 상태에서 빈 저장소로(손상본은 .corrupt.<ts> 로 보존) — 전체 범위 관리자만(라우트 게이트). */
export function resetCorrupt() {
  ensureLoaded();
  if (S.isRead) return { ok: false, moved: [], readError: true };
  if (!S.err) return { ok: true, moved: [] };
  const b = preserveCorrupt(FILE(), S.err);
  if (!b && !fileMissing(FILE())) return { ok: false, moved: [], notMoved: [NAME] };
  S.err = null; adopt(emptyStore()); S.dirty = true; S.recov += 1;
  return { ok: flush(), moved: b ? [path.basename(b)] : [] };
}
export function _resetForTest() {
  if (S.timer) clearTimeout(S.timer);
  Object.assign(S, fresh());
}
