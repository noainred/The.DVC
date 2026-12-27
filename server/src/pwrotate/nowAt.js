/**
 * pwrotate/nowAt.js — 회차의 대상이 **지금 어디에 등록되어 있는가** 를 답하는 자리 하나(랙 74회차 R74M-1).
 *
 * 왜: 대상의 접속처(주소 · 포트 · 장비 번호)는 회차를 만들 때 굳힌다(`op_targets.ref`). 사전 점검 · 단계 실행은 그 뒤 며칠에 걸쳐 돈다 — 그 사이 장비를 바꾸거나 주소를 고치거나 등록을 지운
 *   서버의 **옛 접속처**로 비밀번호가 나갔다. 72 · 73회차는 다음 회차와 재검증만 막았다(보내는 길마다 따로 판정한 탓). 이제 보내는 길은 전부 `runner.runChunk` 하나이고, 거기서 묶음마다 여기에 묻는다.
 *  · 대상 목록(`targets.loadTargets`)을 다시 만들지 않는다 — 묶음마다 부르므로 번호로 찾기만 한다. 무엇을 접속처로 보는지는 `endpoint.js` 하나다.
 *  · 답: `{ ep, text?, spoke?, quiet? }` 지금 등록된 접속처(text = 장비 번호가 등록에 적힌 글뿐 — 장비가 답한 것이 아니다 · spoke = 회차가 물었을 때 장비가 스스로 말한 번호다 · quiet = 말하던 장비가 그 뒤로 말하지 않는다) · `{ why: 'gone' }` 지금 등록되어 있지 않다(그 주소를 지금 누가 쓰는지 모른다) · `{ why: 'unread' }` 그 vCenter 를 읽지 못해 모른다 · `{ why: 'split' }` 어느 장비인지 말이 갈린다(iDRAC — `deviceTag.js decideDevice`) · null 견줄 것이 없다.
 *    등록부 · 보관을 못 읽으면 던진다(503) — **못 읽은 것은 없는 것이 아니다**.
 *  · VM 은 vCenter 를 거친다(주소로 보내지 않는다) — 목록에 잠깐 없어도 견줄 것이 없을 뿐이다. 다시 지은 vCenter 의 같은 번호 다른 VM 은 고유 번호(instanceUuid)가 가린다.
 *  · 엣지로 옮기는 중이라 보관한 항목(`moveHold.js`)은 아직 포탈의 서버다.
 *  · ESXi 의 관리 주소는 못 읽을 때가 있다(그때 목록은 이름을 주소 자리에 쓴다) — 이름 ↔ 주소로 오락가락하는 것은 바뀐 것이 아니다.
 *  · iDRAC 의 장비 번호는 등록부가 아니라 장비가 스스로 답한 태그가 먼저다(`deviceNow.js` — 엣지가 맡은 것은 그 엣지가 읽은 것).
 *  · **어디에서 보내는가**(`exec`)도 여기서 답한다(75회차 R75S-3 — 재현: 담당 엣지를 바꾸거나 담당을 정할 수 없게 된 뒤에도 앞 엣지가 후보와 새 비밀번호를 계속 받았다). 규칙은 대상 목록과 하나다(`targets.js execAt`).
 */
import path from 'node:path';
import { jparse, pwDb } from './db.js';
import { endpointOf, endpointChange } from './endpoint.js';
import { execAt } from './targets.js';
import { deviceReader, saidOf } from './deviceNow.js';
import { lentNumber } from './ledger.js';
import { createYielder } from '../util/timeSlice.js';

const s = (v) => String(v ?? '').trim();
const unreadable = (what) => Object.assign(new Error(`${what} 읽지 못해 비밀번호를 보내지 않았습니다 — 잠시 뒤 다시 하세요`), { status: 503, expose: true, code: 'registry-unreadable' });
export const kindOfKey = (key) => String(key ?? '').split(':', 1)[0];

/** 지금의 등록을 묻는 창구 — 한 번 읽은 것은 `again()` 을 부를 때까지 **그때의** 답이다. @returns {Promise<{at:(t:object)=>({ep:object}|{why:string}|null), exec:(t:object)=>string, device:(entry:object)=>{tag:string, split:boolean, tags:string[]}, again:()=>void}>} */
export async function nowIndex(db0) {
  const db = db0 || await pwDb();
  const { isMockMode } = await import('../mock/demo/flags.js');
  const mock = isMockMode();   // 데모의 대상은 등록부에 없는 것이 많다(화면용으로 꾸민 것 · 접속하지 않는다) — 없다고 막지 않는다
  const [B, I, H, { store }, { targetsNow }, { config, loadVcenterConfig }, { fileMissing }] = await Promise.all([import('../bmstor/registry.js'), import('../idrac/registry.js'), import('../bmusage/onboard/moveHold.js'),
    import('../store.js'), import('../vmclone/opDispatch.js'), import('../config.js'), import('../util/fileMissing.js')]);
  const made = new Map();
  const once = (k, make) => { if (!made.has(k)) made.set(k, make()); return made.get(k); };
  const byId = (list) => { const m = new Map(); for (const x of list || []) if (x && x.id != null && !m.has(String(x.id))) m.set(String(x.id), x); return m; };
  const held = (side) => once(`held:${side}`, () => { const list = H.heldEntries(side); if (H.holdLoadError()) throw unreadable('엣지로 옮기는 중인 서버의 보관 파일을'); return byId(list); });
  const reg = { bm: () => once('bm', () => { const list = B.listBmServersShared(); if (B.registryLoadError()) throw unreadable('OS 계정 등록부(bm-storage.json)를'); return byId(list); }),
    idrac: () => once('idrac', () => { const list = I.loadRegistryShared(); if (I.registryLoadError()) throw unreadable('iDRAC 등록부(idrac.json)를'); return byId(list); }),
    x: () => once('x', () => byId(db.all('SELECT id, host, port, agent FROM extra_targets'))),
    vm: () => once('vm', () => byId(store.get()?.vms)), esxi: () => once('esxi', () => byId(store.get()?.hosts)) };
  const where = () => once('where', () => {   // vCenter 등록부를 모르면(손상 · 읽기 오류) 던진다 — 빈 목록으로 답하면 엣지가 맡은 법인의 서버가 '이 포탈이 맡은 것' 이 된다(targets.loadTargets 와 같은 판정)
    const now = targetsNow(); if (!mock && !now.vcenters.length && !loadVcenterConfig().file && !fileMissing(path.join(config.configDir, 'vcenters.json'))) throw unreadable('vCenter 등록부(vcenters.json)를');
    return now;
  });
  const unread = (vc) => {   // 그 vCenter 의 호스트 목록을 지금 모르는가
    const v = where().vcenters.find((x) => String(x.id) === vc);
    if (!v) return !!loadVcenterConfig().readError;   // 등록에서 뺀 vCenter 는 모르는 것이 아니다
    const st = (store.get()?.vcenters || []).find((x) => x && String(x.id) === vc);
    return !st || st.stale === true || st.status !== 'connected';
  };
  const find = (t) => {
    const kind = kindOfKey(t.key); const id = s(t.key).slice(kind.length + 1); if (!reg[kind]) return { kind, id, e: null };
    const e = reg[kind]().get(id); if (e || (kind !== 'bm' && kind !== 'idrac')) return { kind, id, e: e || null };
    return { kind, id, e: held(kind === 'bm' ? 'os' : 'idrac').get(id) || null };
  };
  /** 그 항목을 맡은 자리 — 법인이 없는 iDRAC · 물리 서버는 vCenter 등록부를 읽지 않는다. */
  const place = (kind, e) => execAt(kind, e, kind === 'bm' || kind === 'x' || !s(e.vcenterId) ? null : where().targets);
  const device = deviceReader({ list: () => once('idracs', () => I.loadRegistryShared()), held: () => once('helds', () => H.heldEntries('idrac')), heldClaim: H.heldClaim, place: (e) => place('idrac', e), said: saidOf(db) });
  return {
    again: () => made.clear(),
    /** 등록부(· 보관)의 iDRAC 항목이 지금 어느 장비인가. */
    device,
    at(t) {
      const { kind, e } = find(t); if (!reg[kind]) return null;
      const ref = jparse(t.ref, {});
      if (!e) return kind === 'vm' || mock ? null : kind === 'esxi' && unread(s(ref.vcenterId)) ? { why: 'unread' } : { why: 'gone' };
      if (kind === 'vm') return { ep: endpointOf(t.key, t.channel, { host: ref.host, uuid: e.instanceUuid }) };
      // 목록에 있어도 그 vCenter 를 지금 읽지 못하면 모른다(77회차 R77L-2 — 점검중 · 끊긴 vCenter 의 호스트는 마지막으로 본 대로 목록에 남아, 그 사이 다른 호스트가 쓰게 된 옛 관리 주소로 비밀번호가 갔다)
      if (kind === 'esxi' && !mock && unread(s(e.vcenterId) || s(ref.vcenterId))) return { why: 'unread' };
      if (kind === 'esxi') return { ep: endpointOf(t.key, t.channel, { host: !s(e.mgmtIp) || s(e.name) === s(ref.host) ? ref.host : e.mgmtIp, uuid: e.serviceTag }) };
      if (kind !== 'idrac') return { ep: endpointOf(t.key, t.channel, { host: e.host, port: e.port }) };
      const d = device(e); const ep = endpointOf(t.key, t.channel, { host: e.host, port: e.port, uuid: d.tag });
      return d.split ? splitAt(endpointOf(t.key, t.channel, ref), ep, d.tags) : { ep, ...(d.read ? {} : { text: true }), ...(d.spoke ? { spoke: true } : {}), ...(d.quiet ? { quiet: true } : {}) };
    },
    /** 지금 그 서버를 맡은 자리 — 'local' | 'edge:<이름>' | 'none' · 'conflict'(정할 수 없다 — 보내지 않는다) | ''(등록에 없어 물을 것이 없다). VM · 호스트는 vCenter 가 정하므로 목록에 잠깐 없어도 답한다. */
    exec(t) {
      const kind = kindOfKey(t.key);
      if (!mock && (kind === 'vm' || kind === 'esxi')) return place(kind, { vcenterId: s(jparse(t.ref, {}).vcenterId) || find(t).e?.vcenterId });
      const { e } = find(t); return e ? place(kind, e) : '';
    },
  };
}

/** 어느 장비인지 말이 갈리는 iDRAC(77회차) — 주소가 바뀐 것과 기록의 장비가 그 말들 가운데 없는 것은 분명하다. 나머지는 모른다. */
const splitAt = (was, ep, tags) => (endpointChange(was, ep) === 'addr' ? { ep } : { why: was.u && !tags.includes(was.u) ? 'device' : 'split' });

/** 시험용 — 꾸민 대상 목록(`{rows, unreadVc?}` — `targets.loadTargets` 와 같은 꼴)으로 같은 창구를 만든다. */
export function indexOfRows(list) {
  const here = new Map(list.rows.map((r) => [r.key, r]));
  return {
    again: () => {},
    at(t) {
      const r = here.get(t.key); const kind = kindOfKey(t.key); const unread = list.unreadVc?.has(s(r?.vcenterId) || s(jparse(t.ref, {}).vcenterId));
      if (!r || (kind === 'esxi' && unread)) return kind === 'vm' ? null : { why: unread ? 'unread' : 'gone' };
      const ep = endpointOf(t.key, r.channel ?? t.channel, { host: r.ip, port: r.port, uuid: r.uuid }); return r.split ? splitAt(endpointOf(t.key, t.channel, jparse(t.ref, {})), ep, r.split) : { ep, ...(r.text ? { text: true } : {}) };
    },
    exec: (t) => String(here.get(t.key)?.exec || ''),
  };
}

/**
 * 법인 엣지의 확인(77회차 R77S-2 · 6): 중앙은 엣지가 올린 것으로 판정하지만 그 목록은 몇 분에서 하루까지 늦다 — 비밀번호를 보내는 엣지가 접속 직전에 **자기가 아는 것**으로 한 번 더 본다. 판정은 중앙과 같은 함수다.
 * 중앙은 같은 장비라고 보고 보냈으므로, 여기서 다르면 **둘의 말이 엇갈린 것**이다('split' — 기다린다). 바뀐 장비라고 단정하지 않는다: 포탈의 등록만 고치고 엣지의 등록은 옛 태그인 서버를 빼 버리면 새 회차에서도 되풀이된다.
 * @returns {Promise<(host:string, dev:string) => {why:''|'split'|'edge-unread', tag:string}>} dev = 회차(없으면 중앙의 기록)가 아는 장비 번호('' = 모름) · why = 막을 까닭(자기 등록에 없는 주소는 모르는 것이라 막지 않는다 · 등록부를 못 읽으면 'edge-unread') ·
 *   tag = 이 엣지가 아는 번호(회차도 중앙도 모르면 이것으로 다른 장비에서 확인한 값을 뺀다 — 커밋 전 점검: 견줄 것이 없다고 앞 장비의 비밀번호를 그대로 보냈다)
 */
export async function edgeDeviceGuard() {
  const I = await import('../idrac/registry.js'); const reader = deviceReader({ list: I.loadRegistryShared, place: () => 'local' });
  return (host, dev) => {
    if (I.registryLoadError()) return { why: 'edge-unread', tag: '' };
    const d = reader({ host }); const at = (x) => endpointOf('idrac:', 'idrac', { host, ...x });
    return { why: d.split || endpointChange(at({ uuid: dev }), at({ uuid: d.tag })) === 'device' ? 'split' : '', tag: d.tag };
  };
}

/** 맡은 자리를 정할 수 없는가(담당 엣지가 어긋남 · 그 vCenter 가 등록에 없음). */
export const nowhere = (x) => x === 'none' || x === 'conflict';
/** 이 대상이 지금 등록된 곳과 무엇이 다른가 — '' 그대로(또는 견줄 것이 없다) | 'addr' | 'device' | 'split'(어느 장비인지 말이 갈린다) | 'gone' | 'unread' | 'where'(맡은 자리를 정할 수 없다). */
export const whyNot = (idx, t) => { const at = idx.at(t); return (at && (at.why || endpointChange(endpointOf(t.key, t.channel, jparse(t.ref, {})), at.ep))) || (nowhere(idx.exec(t)) ? 'where' : ''); };

/* ── 장비 번호를 모른 채 적힌 기록 채우기(74회차 R74S-1) ─────────────────────
 * v3.121 까지의 기록 · 태그 없이 등록한 iDRAC 에서 만든 기록에는 장비 번호가 없다. 한쪽을 모르면 주소만 견주므로(그 기록으로 일하던 것이 멈추지 않게), 채워 두지 않으면 **그 뒤 장비를 바꿔도 알아보지 못한다**.
 * 그래서 번호를 알게 되는 대로 한 번 적어 둔다 — 같은 주소일 때만, 비어 있을 때만, **장비가 답한 번호만**(`knownEp` — 등록에 적힌 글은 앞 장비의 것일 수 있다: 그것으로 채우면 맞는 값이 앞 장비의 것으로 굳는다). 채우는 순간의 판정은 전과 같고(주소가 같으면 보냈다) 그 뒤의 교체만 새로 알아본다. */
const UNKNOWN = new Set(['sent', 'check', 'verify-pending']);   // 새 값을 보내고 결과를 모르는 대상
const NO_ID = `(key LIKE 'vm:%' OR key LIKE 'esxi:%' OR key LIKE 'idrac:%')`;
/** 결과를 모르는 대상의 기록에는 장비 번호가 없는데 원장은 그 주소에서 확인한 번호를 안다 — 지금 장비가 그것이 아니면 새 값을 받은 장비가 아니다(77회차 R77W-1). 지금 번호를 채우지 않는다(채우면 다음 검증이 같은 장비로 읽는다 — 검증 쪽은 `runner.whyNow`). */
const swappedSince = (db, t, ep) => { const u = ep?.u ? lentNumber(db, t) : ''; return !!u && endpointChange({ ...endpointOf(t.key, t.channel, jparse(t.ref, {})), u }, ep) === 'device'; };
/**
 * 이 대상의 기록에 장비 번호가 없을 때, 지금 기록(등록 · 수집)이 말하는 번호 — 장비가 물어도 말하지 않으면 이것과 다른 장비에서 확인한 값은 보내지 않는다(`engine.askDevice` 의 recDev). 대상 기록에 채우지는 않는다(글일 수 있다).
 * 재현(77회차): 말이 갈릴 때 만든 회차에는 번호가 없다 — 갈림이 풀려 등록이 새 장비를 가리켜도 그 회차의 점검이 앞 장비의 원장 값을 새 장비에 넣었다.
 */
export const recordedDev = (idx, t) => (endpointOf(t.key, t.channel, jparse(t.ref, {})).u ? '' : idx.at(t)?.ep?.u || '');
/** `idx.at` 의 답에서 채워 넣을 접속처 — 장비 번호가 등록에 적힌 글뿐이면 없다. */
export const knownEp = (at) => (at?.ep && !at.text ? at.ep : null);
/** 원장의 '현재 값을 확인한 접속처' 에(이 대상의 것만) 지금 장비 번호를 채운다. */
export function learnLedger(db, key, ep, rows = db.all('SELECT account, cur_ep FROM ledger WHERE key = ? AND cur IS NOT NULL', key)) {
  if (!ep?.u) return;
  for (const r of rows) {
    const at = jparse(r.cur_ep, null); if (!at || at.u || endpointChange(at, ep) !== '') continue;
    db.run('UPDATE ledger SET cur_ep = ? WHERE key = ? AND account = ? AND cur_ep = ?', JSON.stringify({ ...at, u: ep.u }), key, r.account, r.cur_ep);
  }
}
/** 주기 정리 — 원장 전체와 열린 회차의 대상에서 비어 있는 장비 번호를 채운다(값 · 상태는 건드리지 않는다). 등록부를 못 읽은 종류는 다음에. busy = 돌고 있는 회차인가.
 *  닫은 회차도 **새 값을 보내고 결과를 모르는** 대상은 채운다(77회차 R77W-1 — 닫은 뒤에도 검증할 수 있는데, 번호가 빈 기록은 그 사이 바뀐 장비에 그 새 값을 보냈다). 그 밖의 닫힌 기록은 고치지 않는다. */
export async function learnDevices(db, idx, { busy = () => false } = {}) {
  const pause = createYielder(); const at = (t) => { try { return knownEp(idx.at(t)); } catch { return null; } };
  const by = new Map();
  for (const r of db.all(`SELECT key, account, cur_ep FROM ledger WHERE cur IS NOT NULL AND ${NO_ID} AND cur_ep LIKE '%"u":""%'`)) { if (!by.has(r.key)) by.set(r.key, []); by.get(r.key).push(r); }
  for (const [key, rows] of by) { const ep = jparse(rows[0].cur_ep, {}); learnLedger(db, key, at({ key, channel: ep.c, ref: JSON.stringify({ host: ep.h, port: ep.p }) }), rows); await pause(); }
  const live = new Set(db.all("SELECT DISTINCT plan_op FROM ledger WHERE plan IS NOT NULL AND phase IN ('sent','check')").map((r) => r.plan_op));   // 닫은 회차마다 대상 전체를 훑지 않는다
  for (const o of db.all("SELECT id, status FROM ops WHERE status != 'running'")) {
    const closed = o.status === 'done' || o.status === 'cancelled'; if (closed && !live.has(o.id)) continue;
    const some = closed ? ` AND state IN (${[...UNKNOWN].map((x) => `'${x}'`).join(',')})` : '';
    await pause();
    for (let last = ''; !busy(o.id);) {
      const rows = db.all(`SELECT key, channel, ref, state, login_account, combo FROM op_targets WHERE op_id = ? AND key > ?${some} AND ${NO_ID} AND (ref LIKE '%"uuid":""%' OR ref NOT LIKE '%"uuid":%') ORDER BY key LIMIT 500`, o.id, last); if (!rows.length) break;
      for (const t of rows) { const ep = at(t); if (!UNKNOWN.has(t.state) || !swappedSince(db, t, ep)) learnTarget(db, o.id, t, ep); }
      last = rows.at(-1).key; await pause();
    }
  }
}
/** 회차의 대상 기록에 지금 장비 번호를 채운다(비어 있고 같은 주소일 때만). 채운 기록은 t.ref 에도. save = false 면 기억만(닫힌 회차의 기록은 고치지 않는다). */
export function learnTarget(db, opId, t, ep, { save = true } = {}) {
  const ref = jparse(t.ref, null); if (!ep?.u || !ref || s(ref.uuid) || endpointChange(endpointOf(t.key, t.channel, ref), ep) !== '') return;
  const next = JSON.stringify({ ...ref, uuid: ep.u });
  if (save) db.run('UPDATE op_targets SET ref = ? WHERE op_id = ? AND key = ? AND ref = ?', next, opId, t.key, t.ref);
  t.ref = next;
}
