/**
 * keyvault/importApply.js — 키볼트 계정 가져오기의 **적용**과 ‘한 대 먼저’(시안 Import ④⑤ · 설계 docs/design/key-vault/README.md §12). 판정은 importPlan.js 하나다.
 *
 *  · 적용은 파일을 다시 읽고 같은 판정을 한 뒤(미리보기와 다르면 거절) **한 틱**에 쓴다: 바탕마다 묶음 쓰기 한 번 → 마지막에 키볼트(대기 · 이력) 한 트랜잭션. 어느 것이든 실패하면 앞의 것을 거꾸로 되돌린다 — 전부 넣거나 전부 안 넣는다.
 *    ⚠ 쓰기와 되돌리기 사이에 await 를 넣지 말 것(그 사이의 다른 저장을 지운다 — util/fileUndo.js).
 *    되돌리지 못한 곳이 정말 있으면 그 이름을 적고 ‘한 건도 넣지 않았습니다’ 라고 말하지 않는다.
 *  · 수집을 깨우는 것(어댑터의 done)은 **마지막 저장까지 끝난 뒤** 같은 틱에 한다 — 앞에서 부르면 되돌린 값이 장비로 나간다(재현).
 *  · 여러 대상에 걸리는 행(구분 전체 · 묶음)은 **대기**(kv_hold)로 들어간다. 걸릴 대상이 하나도 없으면 바로 저장하고, 있으면(승인을 기다리는 서버도) 접속 시험(importTest.js)이 한 대에 붙어 본 뒤에만 저장한다(`releaseHold`).
 *  · 대상 한 개짜리 행도 **같은 계정이 여러 대상에 걸리면**(도메인 계정 · 같은 계정의 네트워크 장비 — importPlan 의 row.first) 계정마다 대기 하나로 묶어, 한 대에 로그인만 해 보고(targets.probeTarget) 통한 뒤에 모두 저장한다.
 *    저장하지 않은 값은 어느 수집기도 보내지 않는다 — 수집기마다 ‘한 대 먼저’ 를 끼워 넣지 않는다(그렇게 했다가 ‘지금 수집’ · 옛 주기의 성공 · 다시 저장이 저마다 그 표시를 비켜 갔다 — 재현 여섯 가지).
 *    **미리보기가 ‘한 대에서 확인한 뒤에’ 라고 한 것은 확인 없이 저장하지 않는다**(item.check): 그 뒤에 붙을 대상이 없어졌으면(꺼짐 · 엣지로 옮김 · 그 행만 다시 가져옴) 대기로 두고 까닭을 말한다 — 접속 시험을 누르면 엣지 서버 여러 대에 로그인 없이 저장됐다(재현). 베어메탈의 여러 대상 계정은 뺀다: 서버마다의 승인이 로그인한 뒤에만 된다.
 *    **비밀번호를 보낸 뒤 답을 받지 못했으면**(passwordSent) 다른 대상으로 넘어가지 않는다 — 거부였을 수 있어, 한 번 누를 때 같은 값이 세 대로 나갔다(재현). 보냈는지는 비밀이 나가는 자리가 적는다(util/sendGuard.js secretLog — iDRAC · CVP · SAN 도). 장비가 바쁘다고 답한 것(5xx · 429)도 맞는지를 말하지 않아 같다.
 *    저장과 대기 지우기는 한 덩어리다: 하나라도 못 하면 되돌린다. 기다리는 동안 바뀐 대상(이름 · 주소 · OS · 수집 주체 · 전용 계정)은 빼고 그 수를 말한다 — 물려받는 묶음 계정이 바뀐 것은 대상의 변화가 아니다.
 *    **못 읽은 것은 바뀐 것이 아니다**: 목록을 받지 못한 vCenter 의 VM 은 값과 함께 대기에 남긴다. 지금만 못 붙는 대상(reach later)뿐이면 확인 없이 저장하지 않고 기다린다 — 로그인 없이 저장하는 것은 이 포탈이 붙을 길이 없는 대상(never)뿐일 때다.
 *  · 묶음 · 구분 전체를 확인할 때는 **다른 대기가 전용 계정을 기다리는 대상**을 후보와 승인에서 뺀다 — 예외로 둔 대상이 묶음 계정을 거부해 묶음까지 거부로 굳었다(재현).
 *    로그인하는 사이 그 대기를 지웠거나 새로 가져왔으면 저장하지 않는다 — 저장 함수에 `still` 을 넘겨 쓰기 바로 앞에서 본다.
 *  · 베어메탈은 승인한 서버만 물려받는다. 가져오기는 ‘이 한 줄이 대상 N대에 걸립니다’ 를 체크하고 본인 OTP 를 낸 것이므로, 한 대가 성공하면 **그때 있던 서버**(item.servers)만 이어서 승인한다 — 뒤에 등록한 서버는 넣지 않는다.
 *  · 만료일 · 메모는 값의 지문이 필요해 저장이 끝난 뒤 적는다. 못 적으면 계정은 들어갔다고 하고 그 사실을 말한다.
 */
import crypto from 'node:crypto';
import * as A from './accounts.js';
import { asActor } from './own.js';
import * as O from './ops.js';
import * as K from './attemptKey.js';
import { accountById } from '../bmusage/onboard/keyStore.js';
import { createYielder } from '../util/timeSlice.js';
import { adapterOf, rowsOf, invalidate, parseRef, goneMetas, markOfTarget } from './view.js';
import { renew, markOf } from './seen.js';
import { saveGroupAccount, groupHolds, probeTarget } from './targets.js';
import { accountKey } from './adapters/bm.js';
import { SIG, RAW, IDENT, HOLD_GONE, SLIPPED, OTHERS_WAIT } from './adapters/common.js';
import { planImport, sigDiff, sharedInput, featOf, sharedOf, groupSigOf, SHAPE } from './importPlan.js';

const no = (code, reason, status = 409, extra = {}) => ({ ok: false, code, reason, status, ...extra });
const NAME = Object.freeze({ bm: '베어메탈', vm: 'VM', idrac: 'iDRAC', network: '네트워크 장비' }); const ORDER = Object.freeze(['bm', 'vm', 'idrac', 'network']);
export const REJECTED = new Set(['auth', 'auth-rejected']);
export const MAX_TARGETS = 5_000;
let _last = null;   // 가져와서 아직 시험하지 않은 대상(접속 시험이 고를 것 — 값 없음 · 메모리에만: 이력에는 건수만 남긴다)
const _refused = new Set();   // 거부됐는데 저장소에 적지 못한 대기 — 다시 보내지 않는다
const _proved = new Set();    // 한 대에서 확인하고 저장까지 했는데 대기를 못 지운 것 — 다시 들어오면 확인된 것으로 말한다
const _missed = new Map();    // 대기 id → 닿지 않은 대상들 — 다시 누르면 다른 대상부터(앞의 세 대가 꺼져 있으면 몇 번을 눌러도 그 셋만 두드렸다)
export const lastImport = () => _last; export const _resetImportForTest = () => { _last = null; _refused.clear(); _proved.clear(); _missed.clear(); };
export const isRefused = (h) => !!h.rejected || _refused.has(h.id);
/**
 * 시험할 목록에 더한다 — 앞서 가져와 아직 시험하지 않은 대상은 남긴다(법인마다 파일을 나눠 올리는 순서에서 앞 파일이 빠졌다). 같은 대상은 새것으로:
 *   **같은 객체를 고친다** — 도는 시험이 그 객체를 들고 있어, 지금부터 보내는 것이 새 값임을 알아야 한다(번호 importId 로 견줘 뺀다).
 * @returns {number} 상한을 넘어 뺀 앞의 대상 수
 */
function remember(own, meta) {
  const was = _last?.targets || []; const by = new Map(was.map((x) => [x.ref, x])); const fresh = [];
  for (const r of own) { const ref = r.item.x.ref; const x = by.get(ref) || {}; by.delete(ref); fresh.push(Object.assign(x, { ref, name: r.name, who: r.who, corpName: r.corpName, kindName: r.kindName, family: r.item.family, importId: meta.importId, at: meta.at, key: K.attemptKey(r.item.input), sig: '', counted: false })); }
  const all = [...was.filter((x) => by.has(x.ref)), ...fresh]; _last = { ...meta, targets: all.slice(-MAX_TARGETS) }; return all.length - _last.targets.length;
}

const bulkOf = (family) => (family === 'bm' ? O.bulkOwn() : adapterOf(family).bulk({ dryRun: false }));
/** 한 대상의 줄들 → 지금의 형편. 나눠 쓰는 서버(줄이 둘)는 전용 줄이 그 대상의 것이다. 계정을 못 읽었으면 전용이 있는 것으로 본다 — 덮지 않게(importPlan.targetIndex 와 같은 규칙). features — 전용 계정이 지금 쓰는 기능(null 이면 전부). */
const factOf = (xs) => { const own = xs.find((r) => r.level === 'target'); const x = own || xs[0]; const unread = !own && xs.some((r) => r.state === 'unknown'); return { ref: x.ref, edge: x.edge || '', reach: x.reach || (x.canTest === false ? 'never' : 'now'), ident: x[IDENT] || '', own: !!own || (unread && !x.level), sig: own?.[SIG] || '', features: Array.isArray(own?.features) && own.features.length ? [...own.features] : null, raw: x[RAW] || '', unread: unread || x.state === 'unknown', why: x.why || '', expectAddr: x.expectAddr, expectKey: x.expectKey || '', lastOkAt: Math.max(...xs.map((r) => Number(r.lastOkAt) || 0)) }; };
const factsOf = async (refs) => { const { rows, unread } = await rowsOf(refs); return { now: new Map([...rows].map(([ref, xs]) => [ref, factOf(xs)])), unread }; };
const infoOf = (r) => ({ scope: r.item.scope, corp: r.item.corp, corpName: r.corpName, kind: r.item.kind, kindName: r.kindName, base: r.item.base, family: r.item.family, groupId: r.item.g?.groupId || '', group: r.item.g?.group || '', who: r.who, auth: r.auth, line: r.line, n: r.n });

/**
 * @param {{buf:Buffer, fileName?:string, options?:object, ack?:number[], planSig:string, by?:string, dryRun?:boolean, now?:number}} o
 * @returns {Promise<{ok:true, importId, saved:number, held:number, direct:number, waitingApprove:number, counts, kinds, note?:string}|{ok:false,code,reason,status,line?:number}>}
 */
export async function applyImport({ buf, fileName = '', options = {}, ack = [], planSig = '', by = '', dryRun = false, now = Date.now() } = {}) {
  const wi = A.kvWriteIssue({ secret: true, now }); if (wi) return wi; replayHolds();   // 아래의 저장이 앞의 대기를 지우기 전에
  const p = await planImport({ buf, fileName, options, ack, now }); if (!p.ok) return p;
  const d = sigDiff(planSig, p.planSig); if (d) return no('moved', d === 'file' ? '미리보기와 다른 파일이거나 그 사이 포탈이 다시 시작했습니다 — 미리보기부터 다시 하세요. 저장하지 않았습니다.' : '미리보기 뒤에 대상이나 계정이 바뀌어 판정이 달라졌습니다 — 미리보기를 다시 읽고 확인하세요. 저장하지 않았습니다.');
  if (p.shape && !p.options.shapeOk) return no('shape', `${SHAPE}. 저장하지 않았습니다.`, 400);
  const go = p.rows.filter((r) => r.verdict === 'new' && r.item); if (!go.length) return no('nothing', '넣을 행이 없습니다 — ‘새로 넣음’ 이 0건입니다.', 400);
  const shared = go.filter((r) => r.item.scope !== 'target'); const sure = go.filter((r) => r.item.scope === 'target' && !r.first); const split = await splitFirst(go);
  if (split.some((x) => x.moved)) return no('moved', '판정하는 사이 대상의 주소나 계정이 바뀌었습니다 — 미리보기를 다시 읽고 확인하세요. 저장하지 않았습니다.');
  const wait = split.filter((x) => x.wait); const blind = split.filter((x) => !x.wait).flatMap((x) => x.rows); const own = [...sure, ...blind];
  const full = overOf(shared, wait, [...own, ...wait.flatMap((x) => x.rows)], now); if (full) return no('too-many', A.HOLDS_FULL(full.need, full.room));
  if (dryRun) return { ok: true, dry: true, n: go.length };
  const packs = wait.map(packOf);
  const kinds = [...p.kinds.map((k) => { const xs = p.rows.filter((r) => (r.kind || '') === k.key); const c = (v) => xs.filter((r) => r.verdict === v).length; return { key: k.key, name: k.name, added: c('new'), same: c('same'), skipped: c('skip') + c('confirm') }; })];
  const waits = shared.length + wait.reduce((a, x) => a + x.rows.length, 0); const w = commit({ own, shared, packs, record: { file: fileName, total: p.rows.length, kinds, counts: { ...p.counts, held: waits } }, by, now }); if (!w.ok) return w;
  invalidate(); K.noteFresh(go.map((r) => K.attemptKey(r.item.input)), { now }); const over = remember(own, { importId: w.id, at: now, by });
  const { sig, far } = await afterSave(w.id, own); const nFar = farOf(own, far);
  const notes = []; const m = await keepMetas(own, by, sig).catch((e) => ({ ok: false, reason: `(${String(e?.code || e?.name || 'Error').slice(0, 40)})` })); if (!m.ok) notes.push(metaNote(m));
  if (w.lost) notes.push(LOST_INHERIT(w.lost));
  if (over) notes.push(`접속 시험 목록은 ${MAX_TARGETS.toLocaleString()}건까지라 앞서 가져온 ${over.toLocaleString()}건은 목록에서 뺐습니다 — 계정 화면에서 하나씩 시험하세요.`);
  let direct = blind.length; let waitingApprove = 0; let atOnce = 0; let stuck = 0; const pause = createYielder();
  for (const id of w.holds.slice(0, shared.length)) {   // 묶음 · 구분 전체만 — 걸릴 대상이 하나도 없으면 로그인할 것이 없어 바로 저장한다. 대상을 묶은 대기는 위에서 이미 갈랐다
    const r = await releaseHold(id, { by, login: false }).catch((e) => { console.warn(`[키볼트] 가져온 계정을 저장하지 못했습니다(대기로 남음): ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); return { ok: false }; }); if (r.saved) { direct += 1; atOnce += 1; if (r.waiting || r.kind === 'hold-approve') waitingApprove += 1; if (r.kind === 'hold-write') stuck += 1; } await pause();
  }
  if (stuck) notes.push(`${stuck.toLocaleString()}건은 계정을 저장했지만 대기를 정리하지 못해 ‘접속 시험을 기다리는 계정’ 에 남아 있습니다 — 가져오기 화면의 ⑤ 접속 시험을 돌리면 이어서 정리합니다.`);
  if (nFar.edge) notes.push(`${nFar.edge.toLocaleString()}건은 엣지가 수집하는 대상이라 접속 시험에서 빠집니다 — 그 엣지의 다음 수집이 확인합니다.`);
  if (nFar.off) notes.push(`${nFar.off.toLocaleString()}건은 꺼져 있거나 이 포탈이 직접 붙을 수 없는 대상이라 접속 시험에서 빠집니다.`);
  if (nFar.later) notes.push(`${nFar.later.toLocaleString()}건은 지금 vCenter 에 닿지 않아 접속 시험에서 보내지 않습니다 — 닿으면 시험할 수 있습니다.`);
  if (atOnce) { const x = A.noteImportHeld(w.id, waits - atOnce); if (!x.ok) console.warn(`[키볼트] 가져오기 이력의 대기 수를 고치지 못했습니다(바로 저장한 ${atOnce}건까지 세어 있음): ${x.code}`); }
  invalidate(); return { ok: true, importId: w.id, saved: sure.length, held: waits - atOnce, direct, waitingApprove, ...(w.lost ? { inheritLost: w.lost } : {}), counts: p.counts, kinds, ...(notes.length ? { note: notes.join(' ') } : {}) };
}

/**
 * 저장한 뒤의 줄에서: 방금 넣은 값의 지문(만료일이 어느 값의 것인지 · 접속 시험 목록의 값이 그 뒤에 바뀌었는지)과, 지금 붙을 수 없는 대상(ref → edge · off · later).
 *   이 포탈이 붙을 길이 없는 것(edge · off)만 접속 시험 목록에서 뺀다 — 지금만 못 붙는 것(later)은 남겨 닿은 뒤에 시험한다(뺐더니 vCenter 가 돌아와도 시험할 수가 0 이었다 — 재현).
 */
async function afterSave(importId, own) {
  const sig = new Map(); const far = new Map(); const refs = own.map((r) => r.item.x.ref); const mine = new Set(refs); if (!own.length) return { sig, far };
  try { for (const x of (await factsOf(refs)).now.values()) { if (x.sig) sig.set(x.ref, x.sig); if (x.reach !== 'now') far.set(x.ref, x.reach === 'later' ? 'later' : x.edge ? 'edge' : 'off'); } } catch (e) { console.warn(`[키볼트] 가져온 뒤 대상을 다시 읽지 못했습니다(접속 시험 목록에는 그대로 둡니다): ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); }
  const out = (x) => x.importId === importId && mine.has(x.ref); for (const x of _last.targets) if (out(x)) x.sig = sig.get(x.ref) || '';
  _last.targets = _last.targets.filter((x) => !out(x) || !far.has(x.ref) || far.get(x.ref) === 'later'); return { sig, far };
}
/** 접속 시험에서 빠지는 대상의 수 — 엣지가 수집하는 것 · 꺼져 있거나 붙을 수 없는 것 · 지금만 못 붙는 것. */
const farOf = (xs, m) => { const c = { edge: 0, off: 0, later: 0 }; for (const r of xs) { const v = m.get(r.item.x.ref); if (v) c[v] += 1; } return c; };

/**
 * ‘한 대 먼저’ 로 넣을 대상 한 개짜리 행(row.first)을 계정마다 하나로 묶고, 기다려야 하는지를 **지금의 대상**으로 정한다. 바탕 · 법인이 달라도 같은 계정(이름 + 도메인 + 비밀번호)이면 하나다.
 *   wait — 붙어 볼 수 있는 대상이 지금이든 나중이든 하나라도 있으면 기다린다. 모두 붙을 길이 없으면 바로 저장하되, 미리보기가 ‘확인 뒤 저장’ 이라고 한 묶음(first 'check')은 그 사이 형편이 바뀐 것이라 기다린다(닫힌 쪽).
 * @returns {Promise<{rows:object[], now:Map, wait:boolean, moved:boolean}[]>}
 */
export async function splitFirst(go) {
  const rows = go.filter((r) => r.first && r.item.scope === 'target'); if (!rows.length) return []; const { now } = await factsOf(rows.map((r) => r.item.x.ref)); const m = new Map();
  for (const r of rows) { const k = K.attemptKey(r.item.input); const id = K.packKey(k); const x = m.get(id); if (x) x.push(r); else m.set(id, [r]); }
  return [...m.values()].map((xs) => { const fs = xs.map((r) => now.get(r.item.x.ref)); return { rows: xs, now, wait: fs.some((f) => !f || f.reach !== 'never') || xs.some((r) => r.first === 'check'), moved: fs.some((f, i) => !f || f.expectAddr !== xs[i].item.x.expectAddr) }; });
}
/** 대기 자리가 모자라는가 — 모자라면 {need, room}. 갈아 끼우는 자리는 비는 자리로 센다(accounts.holdRoom 하나). */
function overOf(shared, wait, rows, now) { const need = shared.length + wait.length; if (!need) return null; const room = A.holdRoom({ places: shared.map((r) => r.item.place), refs: rows.map((r) => r.item.x.ref), now }); return need > room ? { need, room } : null; }
/** 미리보기가 싣는 상한 — 이 파일(확인하면 넣을 행까지)을 그대로 적용하면 대기 자리가 모자라는가. asks — ‘확인 필요’ 를 체크해 넣을 때만 모자란다. null 이면 넉넉하다. */
export async function holdLimit(p, { now = Date.now() } = {}) {
  const go = p.rows.filter((r) => r.item && (r.verdict === 'new' || r.verdict === 'confirm')); const shared = go.filter((r) => r.item.scope !== 'target'); const wait = (await splitFirst(go)).filter((x) => x.wait);
  const sure = Number(p.holdsNeeded) || 0; const need = Math.max(shared.length + wait.length, sure); if (!need) return null; const room = A.holdRoom({ places: shared.map((r) => r.item.place), refs: go.filter((r) => r.item.scope === 'target').map((r) => r.item.x.ref), now }); return need > room ? { code: 'too-many', need, room, ...(sure > room ? {} : { asks: true }) } : null;
}
/** 같은 계정의 행들 → 대기 하나. 비밀번호는 묶음에 한 번만 둔다. refs 와 names 는 나란하다 — 뒤의 가져오기가 대상을 빼면 이름도 고쳐 적는다(accounts.putImport). */
function packOf({ rows: xs, now }) {
  const place = `m:${crypto.randomBytes(8).toString('hex')}`; const names = (f, many) => { const s = new Set(xs.map(f)); return s.size === 1 ? [...s][0] : many(s.size); }; const r = xs[0];
  return { place, info: { scope: 'many', corp: '', corpName: names((x) => x.corpName, (k) => `법인 ${k}곳`), kind: '', kindName: names((x) => x.kindName, (k) => `구분 ${k}개`), base: '', family: '', groupId: '', group: '', who: r.who, auth: r.auth, line: r.line, first: r.name, refs: xs.map((x) => x.item.x.ref), names: xs.map((x) => String(x.name || '').slice(0, 128)) },
    item: { place, scope: 'many', phase: 'save', check: xs.some((x) => x.first === 'check'), password: r.item.input.password, rows: xs.map(({ item: it, name, who, corpName, kindName }) => { const { password: _p, ...input } = it.input; const f = now.get(it.x.ref); return { ref: it.x.ref, family: it.family, place: it.place, ident: f.ident, sig: f.sig, raw: f.raw, own: f.own, input, keep: it.keep === true, feat: it.keep || it.family !== 'bm' ? null : featOf(f.features), expires: it.expires || null, note: it.note || '', name, who, corpName, kindName }; }) } };
}

/** 대상 한 개짜리 행들을 바탕마다 묶음 쓰기 한 번으로 저장한다. ⚠ 동기 — await 를 넣지 말 것. xs — {family, ref, expectAddr, input, name, line?}[] · by — 이력에 적을 사람. @returns {{ok:true, back:()=>string[], done:()=>void, lost:number}|{ok:false, …, back}} back — 거꾸로 되돌리고 되돌리지 못한 저장처의 이름을 준다 · done — 그 대상들의 회차를 새로 내고(열려 있던 화면이 이 값을 덮지 않게 — seen.js) 수집을 깨운다(마지막 저장까지 끝난 뒤에) · lost — 물려받던 계정의 승인이 풀린 서버 수 */
function writeOwn(xs, by) {
  const undos = []; const dones = []; let lost = 0;
  const back = () => { const left = []; for (const [name, f] of [...undos].reverse()) { let r; try { r = f(); } catch { r = { ok: false }; } if (r && r.ok === false) for (const x of r.left?.length ? r.left : [name]) left.push(x); } invalidate(); return left; };
  const done = () => { for (const x of xs) renew(A.targetPlace(x.ref)); for (const [f, name] of dones) { try { f(); } catch (e) { console.warn(`[키볼트] 가져오기 — ${name} 의 수집을 깨우지 못했습니다(저장은 끝났습니다): ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); } } };
  for (const family of ORDER) {
    const ys = xs.filter((x) => x.family === family); if (!ys.length) continue; let w;
    try { const b = bulkOf(family); w = b.ok ? asActor(by, () => b.commit(ys.map((x) => ({ id: parseRef(x.ref).id, expectAddr: x.expectAddr, input: x.input })))) : b; } catch (e) { console.warn(`[키볼트] 가져오기 — ${NAME[family]} 저장 실패: ${String(e?.code || e?.name || 'Error').slice(0, 60)}`); w = { ok: false, code: 'save-failed', reason: '저장하지 못했습니다(서버 기록 확인).', status: 503 }; }
    if (!w.ok) { const row = w.id ? ys.find((x) => parseRef(x.ref).id === String(w.id)) : null; return failed(w, { row, name: NAME[family], back }); } undos.push([NAME[family], w.undo]); if (w.done) dones.push([w.done, NAME[family]]); lost += w.lost || 0;
  }
  return { ok: true, back, done, lost };
}
/** 저장 실패 → 앞서 쓴 것을 되돌린 뒤의 답. 되돌리지 못한 곳이 있으면 그 이름을 적고 ‘넣지 않았습니다’ 라고 말하지 않는다. */
function failed(r, { row = null, name = '', back }) {
  const left = [...new Set([...(r.left || []), ...back()])];
  const end = left.length ? `되돌리지 못한 곳이 있습니다: ${left.join(' · ')} — 그곳에는 이번에 가져온 값이 들어가 있을 수 있습니다. 키볼트 계정 화면에서 확인하세요.` : '한 건도 넣지 않았습니다.';
  return no(r.code || 'save-failed', `${row ? `${row.line ? `${row.line}행(${row.name})` : row.name} — ` : name ? `${name} — ` : ''}${r.reason || '저장하지 못했습니다.'} ${end}`, r.status || 503, { ...(row?.line ? { line: row.line } : {}), ...(left.length ? { left } : {}) });
}

/** ⚠ 동기 — 이 안에 await 를 넣지 말 것. */
function commit({ own, shared, packs, record, by, now }) {
  const s = A.readySig(); if (!s.ok) return s; const w = writeOwn(own.map((r) => ({ family: r.item.family, ref: r.item.x.ref, expectAddr: r.item.x.expectAddr, input: r.item.input, name: r.name, line: r.line })), by); if (!w.ok) return w;
  let k; try { k = A.putImport({ holds: [...shared.map((r) => ({ place: r.item.place, info: infoOf(r), item: { ...itemOf(r.item), sig: groupSig(r.item), check: r.item.family !== 'bm' && r.wait === 'check' } })), ...packs], refs: [...own.map((r) => r.item.x.ref), ...packs.flatMap((x) => x.info.refs)], record }, { by, now }); } catch (e) { k = { ok: false, code: 'keyvault-write-failed', reason: `키볼트 저장소에 쓰지 못했습니다(${String(e?.code || e?.name || 'Error').slice(0, 40)}).`, status: 503 }; }
  if (!k.ok) return failed(k, { back: w.back }); w.done(); return { ...k, lost: w.lost };   // 여기부터는 되돌리지 않는다
}
const itemOf = ({ place, scope, corp, kind, base, family, input, expires, note, seen, servers, g }) => ({ place, scope, corp, kind, base, family, input, expires, note, seen: seen || null, servers: servers || [], groupId: g?.groupId || '', phase: 'save' });
/** 묶음에 지금 걸린 값의 지문 — 대기하는 동안 다른 사람이 바꿨으면 덮지 않는다(VM 묶음의 계정 표지는 값이 바뀌어도 같다). */
const groupNow = (it) => (adapterOf(it.family).groups({ corp: it.corp, base: it.base }) || []).find((x) => x.groupId === (it.g?.groupId || it.groupId)) || null;
const groupSig = (it) => (it.scope === 'group' ? groupSigOf(groupNow(it), it.family) : '');

/** 대상 전용 계정의 만료일 · 메모 — 방금 저장한 값의 지문과 함께 한 트랜잭션. 메모 칸이 비었으면 있던 메모를 지우지 않는다. 없어진 대상의 자리를 치우려면 전 대상을 읽어야 해, 자리가 모자랄 때만 한다. */
async function keepMetas(own, by, sig) {
  const xs = own.filter((r) => r.item.expires || r.item.note); if (!xs.length) return { ok: true };
  const put = (live) => A.putMetas(xs.map((r) => ({ place: r.item.place, expires: r.item.expires, note: r.item.note || A.metaOf(r.item.place, '')?.note || '', sig: r.item.expires ? sig.get(r.item.x.ref) || '' : '' })), { by, live });
  const w = put(null); return w.ok || w.code !== 'too-many' ? w : put(await goneMetas());
}
const metaNote = (m) => `계정은 저장했지만 만료일 · 메모는 적지 못했습니다 — ${String(m.reason || '').replace(' 저장하지 않았습니다.', '')}`;   // 뒤의 말은 만료일의 것인데 계정까지 저장되지 않은 것으로 읽혔다

/** 물려받던 서버에 모든 기능의 전용 계정을 넣었다 — 뒤에 전용 계정을 지우면 저절로 물려받지 않는다. */
const LOST_INHERIT = (n) => `물려받던 계정의 승인이 풀린 서버가 ${n.toLocaleString()}대 있습니다 — 그 전용 계정을 지우면 다시 승인해야 물려받은 계정으로 접속합니다.`;

/* ── 대기 → 저장(한 대 먼저) ─────────────────────────────────── */

/**
 * maySend — 비밀을 보내기 바로 앞에서 묻는 것(util/sendGuard.js): 이 대기가 그대로이고, 저장할 자리의 값도 그대로이고(아니면 보내 봐야 저장하지 못한다), 붙어 보는 대상(verify)의 주소 · 계정이 그대로이며 다른 대기의 것이 되지 않았는가.
 *   대기만 보던 판은 연결하는 사이 화면에서 그 자리의 계정을 바꾸거나 그 대상에 전용 계정을 가져와도 옛 값을 보냈다(재현 — 그 거부로 대기가 굳었다).
 */
const save = async (it, o) => {
  const { still = () => null, verify = '', others = () => null } = o; const ref = verify && it.family === 'bm' ? `bm:${verify}` : verify; const at = ref ? markOfTarget(ref) : '';
  const maySend = () => !still() && sameValue(it) && (!ref || (markOfTarget(ref) === at && !others()?.has(ref))); const r = await put(it, { ...o, still, maySend, skip: others() });
  return !r.withheld || still() ? r : sameValue(it) ? { ...SLIPPED } : no('moved', '');
};
const put = (it, { by, verify = '', dryRun = false, tryPending = true, still, maySend, skip }) => {
  if (it.scope === 'all') return O.saveKindAccount({ input: sharedInput(it), verifyServerId: verify, by, dryRun, tryPending, still, maySend, skip });
  const note = it.note || A.metaOf(it.place, '')?.note || ''; const input = { ...it.input, ...(it.expires || it.note ? { expires: it.expires ? new Date(it.expires).toISOString().slice(0, 10) : null, note } : {}) };
  return saveGroupAccount({ corp: it.corp, kind: it.base, groupId: it.groupId, acct: it.seen?.acct || '', input, verifyServerId: verify, by, dryRun, tryPending, still, maySend, skip, wait: true });
};
/** 다른 대기가 전용 계정을 기다리는 대상 — 거부되거나 닿지 않아 남아 있는 대기의 것도(지우기 전에는 그 대상은 예외다). */
const othersOf = (id) => { const out = new Set(); for (const h of A.listHolds() || []) if (h.id !== id && h.scope === 'many') for (const ref of A.holdRefs(h.id)) out.add(ref); return out; };
/** 가져온 뒤 그 자리가 바뀌었는데 지금 값이 이 대기의 값 그대로다 — 저장까지 마치고 대기를 못 고쳤던 것이다(값은 서버 안에서만 견준다). 승인 단계가 한 대에 다시 붙어 보므로 다른 사람이 같은 값을 넣은 경우에도 해가 없다. @returns {{id:string}|null} */
function savedBefore(it) {
  // 기능도 이 대기의 것이어야 한다 — 자격만 견주던 판은, 비밀번호가 같은 행을 기다리는 동안 사람이 기능을 고치면 저장하지 않고 ‘저장했습니다’ 라고 말했다(재현)
  if (it.family === 'bm' && it.input.features && sharedOf((it.scope === 'group' ? groupNow(it) : A.acctFor(it.corp, it.kind))?.features) !== sharedOf(it.input.features)) return null;
  if (it.scope === 'group') return groupSig(it) === (it.sig || '') ? null : groupHolds({ corp: it.corp, kind: it.base, groupId: it.groupId, input: it.input });
  const x = O.kindHolds(sharedInput(it)); return x && !(x.id === it.seen?.id && Number(x.updatedAt) === Number(it.seen?.updatedAt)) ? x : null;
}
/** 접속 시험이 세는 열쇠(attemptKey) — 저장된 뒤(승인만 남음)에는 그 계정의 지금 값으로. 대기를 열지 못하면 null. */
export function holdTry(id) {
  const h = A.openHold(id); if (!h.ok) return null; const it = h.item; if (it.scope === 'many') return K.attemptKey({ ...it.rows[0].input, password: it.password }); if (it.phase !== 'approve') return K.attemptKey(it.input); return accountKey(it.scope === 'all' ? A.acctById(it.accountId) : accountById(it.accountId));
}
/** 다시 시작한 뒤 처음 한 번 — 남은 대기로 거부의 기억을 되짚는다(attemptKey.replay). 대기를 지우거나 새 값을 적기 전에 부른다. */
export const replayHolds = () => K.replay(() => A.listHolds()?.map((h) => ({ key: holdTry(h.id), at: h.createdAt, missAt: isRefused(h) ? h.triedAt || h.createdAt : 0 })) || null);
/** 그 자리의 값이 가져올 때 그대로인가. */
const sameValue = (it) => { if (it.scope === 'group') return groupSig(it) === (it.sig || ''); const a = A.acctFor(it.corp, it.kind); return !a?.unreadable && (a?.id || '') === (it.seen?.id || '') && Number(a?.updatedAt || 0) === Number(it.seen?.updatedAt || 0); };
/** 저장하려는 자리가 그 사이 바뀌었다 — 저장 함수의 말(‘화면을 다시 읽으세요’)은 화면을 보는 사람에게 하는 것이라, 대기에는 무엇을 하면 되는지로 적는다. 값이 바뀌었으면 덮지 않는다. */
const turned = (it, r) => (r?.code !== 'moved' && r?.code !== 'exists' ? r : { ...r, reason: sameValue(it) ? '확인하는 사이 이 자리의 만료일 · 메모나 붙어 본 대상이 바뀌어 저장하지 않았습니다 — 접속 시험을 다시 누르면 이어서 합니다.' : `기다리는 동안 이 ${it.scope === 'group' ? '묶음의' : '구분 전체'} 계정이 바뀌었습니다${it.scope !== 'group' ? '(허용 기능이나 메모만 고쳤어도 같습니다)' : it.family === 'bm' ? '(허용 기능만 고쳤어도 같습니다)' : ''} — 덮지 않았습니다. 이 대기를 지우고, 필요하면 다시 가져오세요.` });
/** 승인만 남은 대기의 형편 — 지금 이 계정을 쓰는 서버 수와 승인할 서버 수. rows — view 의 줄. 셀 수 없으면 null. */
export function holdUse(id, { rows, errors }) {
  const h = A.openHold(id); if (!h.ok || h.item.phase !== 'approve' || errors.bm) return { using: null, left: null };
  return { using: new Set(rows.filter((r) => r.acct === h.item.accountId && r.state !== 'pending').map((r) => r.ref)).size, left: pendingIn(rows, h.item, h.item.accountId, othersOf(id)).todo.length };
}
/** 한 대가 닿지 않으면(거부가 아니라 연결 실패) 다른 후보로 — 이만큼까지. 거부되면 다른 대상에 보내지 않는다. */
const TRIES = 3;
/** 여기서 붙을 수 없는 것(그 사이 꺼짐 · 위임)은 시도로 세지 않고 다음으로 — 다만 살펴보는 것도 이만큼까지(수천 대가 한꺼번에 끊긴 때에 하나씩 끝까지 돌지 않게). */
const LOOKS = 50;
/** 앞서 닿지 않은 대상은 뒤로 — 다시 누르면 아직 해 보지 않은 대상부터. */
const fresh = (id, xs, of) => { const m = _missed.get(id); return m ? [...xs.filter((x) => !m.has(String(of(x)))), ...xs.filter((x) => m.has(String(of(x))))] : xs; };
const miss = (id, x) => { const m = _missed.get(id) || new Set(); m.delete(String(x)); m.add(String(x)); _missed.set(id, m); if (_missed.size > 1000) _missed.delete(_missed.keys().next().value); };
/** 지금은 확인할 수 없어 기다리는 것 — 거부도 실패도 아니다. */
const WAITS = new Set(['need-verify', 'not-now', 'only-others', 'busy']);
/** 후보를 고른 뒤 그 대상만 바뀌었다 — 보내기 직전에 멈춤 · 이제 이 계정의 대상이 아님 · 남은 것이 모두 다른 대기의 것. */
const SKIPS = new Set([SLIPPED.code, 'need-verify', 'only-others']);
/** 확인한 뒤에 넣기로 한 계정인데 붙어 볼 대상이 없어졌다 — 확인 없이 넣는 것은 사람이 다시 정한다. */
const NO_NEAR = () => no('no-near', '가져온 뒤에 이 포탈이 붙어 볼 수 있는 대상이 없어졌습니다(꺼졌거나 엣지가 수집하거나 다시 가져온 대상입니다) — 확인하지 못해 저장하지 않았습니다. 그대로 넣으려면 이 대기를 지우고 남은 대상의 행만 다시 가져오세요.');
/** 비밀번호를 보낸 뒤 답을 받지 못했다 — 거부였을 수 있어 이번에는 다른 대상에 보내지 않는다. */
const unsure = (r) => r?.verified?.passwordSent === true || r?.passwordSent === true;
const UNSURE = '비밀번호를 보낸 뒤 맞는지 답을 받지 못했습니다 — 거부였을 수 있어 다른 대상에는 보내지 않았습니다. 다시 누르면 다른 한 대에 보냅니다.';
const NO_LOGIN = '저장했습니다 — 지금 붙어 볼 대상이 없어 이 계정이 맞는지는 확인하지 못했습니다.';
/** 기다리는 동안 이미 같은 값이 됐다(savedBefore) — 붙어 볼 대상이 있어도 로그인 없이 끝난다. ‘대상이 없어’ 라고 하면 틀린 까닭이다(재현). */
const SAME = '같은 값이 이미 저장돼 있어 그대로 두었습니다 — 이번에는 로그인해 보지 않았습니다.';
/** 그 길로 끝나면 파일의 만료일 · 메모는 들어가지 않는다 — 다른 사람이 정한 것을 덮지 않되, 사람이 파일에 적은 것을 말없이 버리지도 않는다(재현). 이미 같은 값이면 '' */
const unmeta = (it, id) => {
  const cur = it.scope === 'all' ? A.acctById(id) : A.metaOf(it.place, groupNow(it)?.[SIG] || ''); const day = (x) => (x ? new Date(x).toISOString().slice(0, 10) : ''); const ends = !!it.expires && day(it.expires) !== day(cur?.expires); const memo = !!it.note && it.note !== (cur?.note || '');
  return ends || memo ? `파일의 ${ends && memo ? '만료일 · 메모는' : ends ? '만료일은' : '메모는'} 넣지 않았습니다 — 그 계정을 열어 적으세요.` : '';
};

/**
 * 대기 하나를 쓰이게 한다. login — false 면 로그인이 필요 없는 것만(걸릴 대상이 하나도 없는 계정).
 * @returns {Promise<{ok:boolean, saved?:boolean, verified?:boolean, approved?:number, server?:string, kind?:string, code?:string, reason?:string, waiting?:boolean}>}
 *   saved — 계정이 저장됐다 · verified — **실제로 한 대에 로그인해 확인했다**(ok 인데 거짓이면 확인하지 못한 채 끝난 것이고 까닭이 reason 에 있다) · waiting — 접속 시험을 기다린다
 */
export async function releaseHold(id, { by = '', login = true } = {}) {
  if (_refused.has(id) || A.listHolds()?.find((x) => x.id === id)?.rejected) return no('rejected', '거부된 계정은 다시 보내지 않습니다 — 이 대기를 지우고 파일을 고쳐 다시 가져오세요.');
  await O.readyBusy(); const h = A.openHold(id); if (!h.ok) return h; let it = h.item; let server = ''; let saved = it.phase === 'approve'; let verified = _proved.has(id); const still = () => A.hasHold(id); const gone = () => (still() ? null : { ...HOLD_GONE }); const others = () => othersOf(id); let note = '';   // others — 물을 때마다 새로 센다: 앞의 대상에 붙어 보는 사이 다른 대상에 전용 계정을 가져왔을 수 있다(재현)
  /** 끝내지 못했다 — 대기에 까닭을 적는다. 거부를 못 적으면 메모리에 둔다(다시 누르면 같은 비밀번호를 또 보냈다 — 재현). */
  const stay = (r, on = '') => {
    const kind = (r.verified?.ok ? '' : r.verified?.kind) || r.kind || r.code || ''; const rejected = REJECTED.has(kind);
    if (!still()) return { ok: false, saved, verified, refused: rejected, code: HOLD_GONE.code, kind: 'hold-gone', reason: saved ? '확인하는 사이 이 대기를 지웠거나 새로 가져왔습니다 — 계정은 저장돼 있고 남은 서버는 승인하지 않았습니다.' : HOLD_GONE.reason, server: on };
    const reason = String(unsure(r) && !saved ? `${on ? `${on} — ` : ''}${UNSURE}` : r.reason || r.kind || '저장하지 못했습니다.').slice(0, 300); const n = A.noteHold(id, { on, why: reason, rejected }); if (rejected && !n.ok) _refused.add(id);
    return { ok: false, saved, verified, code: r.code || '', kind, reason, server: on, ...(unsure(r) ? { passwordSent: true } : {}), ...(note ? { note } : {}) };
  };
  if (it.scope === 'many') return releaseMany(id, it, { by, login, stay, still });
  /** 할 일이 끝났다 — 대기를 지운다. 못 지우면 숨기지 않는다(다시 누르면 savedBefore 가 알아본다). */
  const finish = (r = {}) => {
    const d = A.dropHolds([id], { by, event: 'hold-applied' }); if (d.ok) { _proved.delete(id); return { ok: true, saved: true, verified, server, ...r, ...(note ? { note } : {}), ...(verified ? {} : { reason: r.reason || NO_LOGIN }) }; }
    if (verified) _proved.add(id); return { ok: false, saved: true, verified, server, ...r, code: d.code || 'hold-write', kind: 'hold-write', reason: `계정은 저장했습니다${r.approved ? `(서버 ${r.approved}대 승인)` : ''} — 대기 정리만 못 했습니다(${String(d.reason || '저장소 오류').slice(0, 160)}). 다시 시험하면 이어서 끝냅니다.`, ...(note ? { note } : {}) };
  };
  if (it.phase === 'save') {
    let accountId = ''; const mine = savedBefore(it);
    if (mine) { saved = true; accountId = mine.id; note = unmeta(it, mine.id); }
    else {
      if (it.scope === 'group' && !sameValue(it)) return stay(turned(it, no('moved', '')));
      const dry = await save(it, { by, dryRun: true, others }); let r = null;
      if (dry.ok && it.check) return login ? stay(NO_NEAR()) : { ok: false, waiting: true };
      if (dry.ok) r = await save(it, { by, still: gone, others });
      else if (!login && WAITS.has(dry.code)) return { ok: false, waiting: true };
      else if (dry.code !== 'need-verify') return stay(turned(it, dry));
      else {
        // 승인을 기다리는 서버에는 가져올 때 있던 것 가운데 주소 · 법인 · 구분이 그대로인 것에만 보낸다(그 뒤에 등록했거나 주소를 바꾼 곳으로 비밀번호가 나가지 않게)
        const xs = dry.pendingOnly ? await sameServers(it, dry.candidates) : dry.candidates || [];
        if (dry.pendingOnly && !xs.length) r = dry.others ? no('only-others', OTHERS_WAIT) : await save(it, { by, tryPending: false, still: gone, others }); let tried = 0;
        for (const c of fresh(id, xs, (x) => x.id).slice(0, LOOKS)) {
          if (tried >= TRIES) break; const x = dry.pendingOnly && !(await sameServers(it, [c])).length ? SLIPPED : await save(it, { by, verify: c.id, still: gone, others }); if (SKIPS.has(x.code)) { r = r || { ...SLIPPED }; continue; }   // 그 사이 이 대상이 바뀌었다 — 보내지 않았으니 시도로 세지 않고 다음으로
          r = x; tried += 1; server = c.name; if (r.ok || r.code !== 'verify-failed' || REJECTED.has(r.verified?.kind)) break; miss(id, c.id); if (unsure(r)) break;
        }
      }
      if (!r?.ok) return stay(turned(it, r) || no('no-candidate', '먼저 붙어 볼 수 있는 대상이 없습니다.'), server);
      saved = true; verified = !!r.verified; server = r.verified?.server || ''; accountId = r.account?.id || ''; if (r.metaFailed || r.failedStores) note = String(r.note || '').slice(0, 300);
    }
    const { todo, left } = it.family === 'bm' ? await pendingOf(it, accountId, others()) : { todo: [], left: 0 }; if (left) note = [note, LEFT(left)].filter(Boolean).join(' '); if (!todo.length) return finish(mine ? { reason: SAME } : {});
    // 계정은 저장됐고 남은 것은 승인뿐이다 — 대기에서 비밀을 버린다
    it = { place: it.place, scope: it.scope, corp: it.corp, kind: it.kind, base: it.base, family: 'bm', servers: it.servers, accountId, phase: 'approve' }; const k = A.rewriteHold(id, it, { by });
    if (!k.ok) { if (!still()) return stay({}, server); if (verified) _proved.add(id); return { ok: false, saved: true, verified, server, code: k.code || 'hold-write', kind: 'hold-approve', reason: `계정은 저장했습니다 — 대기를 고쳐 적지 못해 서버 ${todo.length}대의 승인은 하지 않았습니다(${String(k.reason || '저장소 오류').slice(0, 160)}). 다시 시험하면 승인부터 이어집니다.` }; }
    if (!login) return { ok: true, saved: true, waiting: true };
  }
  if (!login) return { ok: false, saved: true, waiting: true };
  if (!(it.scope === 'all' ? A.acctById(it.accountId) : accountById(it.accountId))) return finish({ reason: '그 사이 이 계정이 지워져 승인할 것이 없습니다 — 대기를 지웠습니다.' });
  const { todo, left } = await pendingOf(it, it.accountId, others()); if (left && !note.includes(LEFT(left))) note = [note, LEFT(left)].filter(Boolean).join(' '); if (!todo.length) return finish({ reason: '승인할 서버가 없습니다(그 사이 승인됐거나 주소 · 법인 · 구분이 바뀌었습니다) — 대기를 지웠고, 이 계정이 맞는지는 확인하지 못했습니다.' });
  const args = { ids: todo.map((x) => x[0]), expectAddrs: Object.fromEntries(todo.map((x) => [x[0], x[1]])), expectKeys: Object.fromEntries(todo.map((x) => [x[0], x[2]])), by, still: () => (!still() ? { ...HOLD_GONE, reason: '확인하는 사이 이 승인이 취소됐습니다 — 아무것도 승인하지 않았습니다.' } : taken() ? { ...SLIPPED, withheld: false, reason: '확인하는 사이 승인할 서버에 전용 계정을 새로 가져왔습니다. 다시 시험하면 그 서버를 빼고 이어서 합니다.' } : null) }; let r = null;
  const taken = () => { const o = others(); return todo.some((x) => o.has(`bm:${x[0]}`)); };   // 전용 계정을 기다리게 된 서버까지 승인하면 그 서버에 이 계정이 나간다
  const valueOf = () => { const a = it.scope === 'all' ? A.acctById(it.accountId) : accountById(it.accountId); return a ? markOf(a.auth, a.username, a.domain, a.password, a.keyRef) : ''; }; const value = valueOf();
  for (const x of fresh(id, todo, (y) => y[0]).slice(0, TRIES)) {
    const ref = `bm:${x[0]}`; const at = markOfTarget(ref); r = await O.approveServers({ ...args, verifyServerId: x[0], maySend: () => still() && valueOf() === value && markOfTarget(ref) === at && !others().has(ref) }); if (r.withheld) { r = { ...SLIPPED }; break; }
    server = r.verified?.server || x[3]; if (r.ok || r.code !== 'verify-failed' || REJECTED.has(r.verified?.kind)) break; miss(id, x[0]); if (unsure(r)) break;
  }
  if (!r.ok) return stay({ ...r, ...(unsure(r) ? { verified: { kind: r.verified?.kind }, passwordSent: true } : {}), reason: `계정은 저장했지만 서버 ${todo.length}대의 승인은 하지 않았습니다 — ${unsure(r) ? UNSURE : r.reason}` }, server);
  verified = verified || !!r.verified; return finish({ approved: todo.length });
}

/* ── 같은 계정을 여러 대상에 넣는 대기 ────────────────────────── */

const ELSEWHERE = new Set(['edge-delegated', 'cannot-verify']);
/**
 * 아직 이 대기의 것인 행(뒤의 가져오기가 빼지 않은 것)을 지금의 대상과 견준다 — {live: [행, 지금][], moved: 행[], unread: [행, 까닭][]}.
 *   live — 가져올 때 그 대상 그대로다. 전용 계정을 바꾸는 행이면 값의 지문까지 같아야 한다(기다리는 동안 사람이 넣은 계정을 덮지 않게). iDRAC 은 항목의 값(raw)이 같으면 대역 쪽이 바뀌어 단계만 달라진 것이다.
 *   moved — 없어졌거나 다른 것이 됐거나 그 사이 전용 계정이 바뀌었다. 파일이 기능을 정한 행(feat)은 그 사이 사람이 기능을 고친 것도 든다(사람이 끈 ‘서버 명령 실행’ 이 말없이 되살아났다 — 재현. 파일이 정한 것과 똑같이 고쳤으면 되돌릴 것이 없으니 저장한다 · 정하지 않은 행은 고친 기능 그대로 저장한다 — keep). unread — 저장처나 그 vCenter 의 목록을 못 읽어 모른다: 바뀐 것으로 읽지 않는다.
 */
async function liveRows(id, it) {
  const has = A.holdRefs(id); const rows = it.rows.filter((r) => has.has(r.ref)); const { now, unread } = await factsOf(rows.map((r) => r.ref)); const out = { live: [], moved: [], unread: [] };
  for (const r of rows) {
    const x = now.get(r.ref); if (x && x.ident === r.ident && (typeof r.feat !== 'string' || [r.feat, featOf(r.input.features)].includes(featOf(x.features))) && ((x.own === r.own && x.sig === r.sig) || (!!r.raw && x.raw === r.raw))) out.live.push([r, x]);
    else if (x ? x.unread : unread.has(r.ref)) out.unread.push([r, (x ? x.why : unread.get(r.ref)) || '대상을 읽지 못했습니다']); else out.moved.push(r);
  }
  return out;
}
const GONE = '기다리는 동안 대상의 주소나 계정(허용 기능 포함)이 모두 바뀌었습니다 — 저장하지 않았습니다. 이 대기를 지우고, 필요하면 다시 가져오세요.';
const LEFT = (n) => `전용 계정을 기다리는 서버 ${n}대는 승인하지 않았습니다.`;
const whyOf = (unread) => { const s = new Set(unread.map(([, why]) => why)); const w = String([...s][0] || ''); const one = w.endsWith('.') ? w.slice(0, -1) : w; return s.size > 1 ? `${one}(그 밖에 ${s.size - 1}곳 더)` : one; };
/**
 * 한 대에 로그인만 해 보고, 통하면 남은 대상 모두에 저장한다. 이 포탈이 붙을 길이 있는 대상이 하나도 없을 때만 로그인 없이 저장한다. 못 읽은 대상은 값과 함께 대기에 남긴다.
 * @returns releaseHold 와 같고, rows — 저장한 대상 수 · proved — 먼저 붙어 본 대상도 그 안에 있다(로그인하는 사이 새로 가져왔으면 빠진다) · proofKept — 그 대상이 대기에 남긴 것(kept) 안에 있다(로그인하는 사이 vCenter 가 끊겼다) · moved — 바뀌어 뺀 수 · kept — 못 읽어 대기에 남긴 수(keptWhy) · far — 저장했지만 여기서 시험할 수 없는 수 · next — 이어서 시험할 대상(접속 시험 목록의 그 객체)
 */
async function releaseMany(id, it, { by, login, stay, still }) {
  if (!login) return { ok: false, waiting: true };   // 바로 저장할 것은 적용할 때 이미 갈랐다(splitFirst)
  // keep — 기능을 정하지 않은 행은 지금 그 전용 계정이 쓰는 기능 그대로 저장한다(기다리는 동안 사람이 줄인 기능을 되돌렸다 — 재현)
  const inputOf = (r, x) => ({ ...r.input, password: it.password, ...(r.keep ? { features: x.features } : {}) }); let s = await liveRows(id, it); let proof = null; let server = '';
  const halt = (r, on = server) => ({ ...stay(r, on), verified: !!proof });   // 저장은 못 했어도 로그인이 통한 것은 통한 것이다
  const none = () => (s.live.length ? null : s.unread.length ? no('unreadable', `${whyOf(s.unread)} — ${proof ? '확인은 됐지만 ' : ''}저장하지 않았습니다. 읽힌 뒤 다시 시험하세요.`) : no('moved', GONE)); let bad = none(); if (bad) return halt(bad);
  const near = s.live.filter(([, x]) => x.reach === 'now');
  if (!near.length && (s.unread.length || s.live.some(([, x]) => x.reach === 'later'))) return halt(no('not-now', `${s.live.some(([, x]) => x.reach === 'later') ? '지금 vCenter 에 닿지 않아 확인할 대상이 없습니다' : whyOf(s.unread)} — 닿으면 다시 시험하세요. 그때까지 이 계정은 쓰이지 않습니다.`));
  if (!near.length && it.check) return halt(NO_NEAR());
  if (near.length) {
    let last = null; let tried = 0; let looked = 0;   // 최근에 닿은 대상부터 — 같은 계정이면 어느 대상이 확인해도 같다
    for (const [r] of fresh(id, near.sort((a, b) => b[1].lastOkAt - a[1].lastOkAt), ([x]) => x.ref)) {
      if (tried >= TRIES || looked >= LOOKS) break; looked += 1; let v = null;
      for (let i = 0; i < 2; i += 1) {   // 보내기 직전에 멈췄으면 한 번 더 본다 — 이 대기가 바꿀 것과 무관한 칸만 바뀐 대상이면 그대로 붙어 볼 수 있다
        const at = markOfTarget(r.ref); const x = (await liveRows(id, { rows: [r] })).live[0]?.[1]; v = null; if (!still() || !x || !A.holdRefs(id).has(r.ref)) break;   // 앞의 대상을 두드리는 사이 이 대상을 새로 가져왔거나 바꿨다 — 옛 값을 보내지 않는다
        v = await probeTarget({ ref: r.ref, expectAddr: x.expectAddr, input: inputOf(r, x), by, maySend: () => A.holdRefs(id).has(r.ref) && markOfTarget(r.ref) === at }); if (!v.withheld) break;   // withheld — 연결하는 사이 이 대상을 새로 가져왔거나 바꿨다: 옛 값을 보내지 않고 끊었다
      }
      if (!still()) break; if (!v || v.withheld) continue;   // 보내지 않은 것은 시도로 세지 않는다
      if (v.ok || v.verified?.ok) { proof = { seen: v.seen, ref: r.ref }; server = r.name; break; }   // 로그인은 통했는데 그 사이 그 대상이 바뀐 것도 계정의 확인이다(그 대상에는 아래에서 넣지 않는다)
      const kind = v.verified?.kind || v.kind || v.code || ''; last = [v, r.name]; if (REJECTED.has(kind)) return stay(v, r.name); if (ELSEWHERE.has(kind)) continue; tried += 1; miss(id, r.ref); if (unsure(v)) break;
    }
    if (!proof && !last) { s = await liveRows(id, it); bad = none(); return halt(bad || { ...SLIPPED }); }   // 붙어 볼 대상이 모두 그 사이 바뀌었다 — 그 까닭을 말한다
    if (!proof) return halt(...last);
    s = await liveRows(id, it); bad = none(); if (bad) return halt(bad);
  }
  // 여기부터 저장이 끝날 때까지 await 를 넣지 말 것
  if (!still()) return halt({}); const has = A.holdRefs(id); const n = has.size; const live = s.live.filter(([r]) => has.has(r.ref)); if (!live.length) return halt(no('moved', GONE)); const kept = s.unread.filter(([r]) => has.has(r.ref)); const keptWhy = kept.length ? whyOf(kept) : '';
  const rows = live.map(([r]) => r); const gone = n - rows.length - kept.length; const w = writeOwn(live.map(([r, x]) => ({ family: r.family, ref: r.ref, expectAddr: x.expectAddr, input: inputOf(r, x), name: r.name })), by); if (!w.ok) return halt(w);
  const d = kept.length ? A.keepHold(id, kept.map(([r]) => r.ref), { by, on: server, moved: gone, why: `${keptWhy} — 읽힌 뒤 다시 시험하면 이어서 저장합니다.` }) : A.dropHolds([id], { by, event: 'hold-applied', saved: rows.length, moved: gone }); if (!d.ok) return halt(failed(d, { back: w.back }));
  if (!kept.length) _missed.delete(id); w.done(); const proved = !!proof && rows.some((r) => r.ref === proof.ref); if (proved) { try { proof.seen?.(); } catch { /* 확인 시각은 다음 수집이 적는다 */ } } invalidate();   // 저장한 행에 없으면 적지 않는다 — 그 대상에는 지금 다른 값이 있다
  _refused.delete(id); const own = live.map(([r, x]) => ({ name: r.name, who: r.who, corpName: r.corpName, kindName: r.kindName, item: { x: { ref: r.ref }, place: r.place, family: r.family, input: inputOf(r, x), expires: r.expires, note: r.note } })); const at = Date.now(); const batch = `${id}.${at}`;
  remember(own, { importId: batch, at, by }); const { sig, far } = await afterSave(batch, own); const m = await keepMetas(own, by, sig).catch((e) => ({ ok: false, reason: `(${String(e?.code || e?.name || 'Error').slice(0, 40)})` }));
  if (proved) _last.targets = _last.targets.filter((x) => !(x.importId === batch && x.ref === proof.ref));
  const reason = [proof ? '' : NO_LOGIN, gone > 0 ? `기다리는 동안 주소나 계정(허용 기능 포함)이 바뀐 대상 ${gone}대에는 넣지 않았습니다.` : ''].filter(Boolean).join(' ');
  return { ok: true, saved: true, verified: !!proof, server, rows: rows.length, proved, proofKept: !!proof && kept.some(([r]) => r.ref === proof.ref), moved: gone, kept: kept.length, keptWhy, far: farOf(own.filter((r) => !proved || r.item.x.ref !== proof.ref), far), next: _last.targets.filter((x) => x.importId === batch && far.get(x.ref) !== 'later'), ...(reason ? { reason } : {}), ...(w.lost ? { inheritLost: w.lost } : {}), ...(w.lost || !m.ok ? { note: [w.lost ? LOST_INHERIT(w.lost) : '', m.ok ? '' : metaNote(m)].filter(Boolean).join(' ') } : {}) };
}

const bmRows = async (it) => [...(await rowsOf((it.servers || []).map((x) => `bm:${x[0]}`))).rows.values()].flat();
/** 가져올 때 있던 서버 가운데 지금도 주소 · 법인 · 구분이 같은 후보만. 승인의 열쇠(expectKey — 주소 · 포트 · OS · vCenter · 구분)로만 견준다: 접속처 글(expectAddr)에는 그 서버의 전용 계정 이름이 들어, 같은 파일이 일부 기능에만 쓰는 전용 계정을 넣으면 달라진다. */
async function sameServers(it, xs) { const was = new Map((it.servers || []).map((x) => [String(x[0]), x])); const now = new Map((await bmRows(it)).map((r) => [r.ref, r])); return (xs || []).filter((c) => { const w = was.get(String(c.id)); const r = now.get(`bm:${c.id}`); return w && r && w[1] === r.expectKey; }); }
/** 이 계정을 물려받을 서버 가운데 승인을 기다리는 것 — 적용할 때 있던 서버만, 그때와 주소 · 법인 · 구분이 같은 것만. left — 다른 대기가 전용 계정을 기다려 뺀 수. */
async function pendingOf(it, accountId, skip) { return accountId ? pendingIn(await bmRows(it), it, accountId, skip) : { todo: [], left: 0 }; }
function pendingIn(rows, it, accountId, skip = null) {
  const was = new Map((it.servers || []).map((x) => [String(x[0]), x])); const todo = []; let left = 0;
  for (const r of rows) { if (r.state !== 'pending' || r.acct !== accountId) continue; const w = was.get(parseRef(r.ref)?.id || ''); if (!w || w[1] !== r.expectKey) continue; if (skip?.has(r.ref)) left += 1; else todo.push([w[0], r.expectAddr, r.expectKey, r.name]); }
  return { todo, left };
}
