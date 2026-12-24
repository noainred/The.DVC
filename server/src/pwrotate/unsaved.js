/**
 * pwrotate/unsaved.js — ‘장비의 비밀번호는 바뀌었는데 포탈(또는 법인 엣지)의 저장 계정에는 아직 적지 못한’ 서버를 가린다(값은 돌려주지 않는다).
 *
 *  · **목록을 따로 적어 두지 않는다** — 볼 때마다 원장(장비에서 확인한 값)과 포탈의 저장 계정(지금 값)을 견준다(`judge`). 대상 메모의 글자로 세던 판과 표(op_unsaved)에 적던 판은
 *    둘 다 사실과 어긋났다(일곱 · 여덟 번째 반증 — 모두 재현): 저장 도중 꺼지면 남지 않거나 남은 줄이 틀렸고, 다시 돌리면 덮였고, 닫힌 회차 · 앞 판에서 올라온 회차 · VM 에는 없었고,
 *    키볼트를 못 읽는 동안 확정한 서버를 ‘이제 없다’ 고 했다. 미리 적는 것은 하나 — 확정하는 순간 포탈에 있던 값의 지문(`ledger.seen`)이고, 원장에 확정하는 문장이 함께 적는다.
 *  · `seen` 은 세 가지를 가른다(ledger.js `seenFor`): 지문이 있음 = 아직 적지 못함 · 앞에 ‘=’(또는 빈 글자) = 적은 것을 확인함 · null = 모름(이 칸이 없던 판이 확정). ‘확인함’ 과 ‘모름’ 을 합치지 말 것 — 저장까지 끝난 뒤 옛 값으로 되돌린 서버를 ‘저장하지 못함’ 이라 했다(재현).
 *  · 덮어도 되는 값은 **바꾸기 전의 값**뿐이다(원장의 이전 값 · seen · 사전 점검에서 통한 값). 그 밖의 값은 사람이 넣은 것이라 덮지 않고 ‘직접 확인’ 으로 센다. ‘재검증할 때마다 모두 원장 값으로 맞춘다’ 를 다시 만들지 말 것 —
 *    주소를 다른 장비로 고친 서버의 비밀번호와 도는 사이 사람이 바꾼 값을 덮었다(재현).
 *  · **거부된 값(낡음 표지)은 다시 보내지도 저장하지도 않고, 여기서 세지도 않는다** — 장비의 지금 값을 원장이 모르므로 포탈의 값이 틀렸다고 말할 근거가 없다(장비 · 포탈을 함께 되돌린 서버가 ‘직접 확인’ 으로 영영 남았다 — 재현). 거부된 순간의 사실은 대상 메모에 적는다(runner.js).
 *    저장하지 못한 서버라고 재검증마다 로그인하던 판은 거부된 비밀번호를 주기마다 보내 계정을 잠갔다(재현).
 *  · **같은 서버인지 확실하지 않아 일부러 적지 않은 자리**(storeEntry.js unsureOf · bmcRel)는 ‘저장하지 못함’ 이 아니라 따로 센다(hold — 재검증이 손대지 않고 회차를 멈추지도 않는다). 바꾸기 전의 값이 남아 있는 동안만 말한다: 값이 원장과 같아지거나 사람이 다른 값을 넣거나
 *    ‘공통 비밀번호로 되돌리기’ 로 줄을 지우면 저절로 빠진다. 바꾼 순간의 메모로만 말하던 판은 재검증 한 번(기본 24시간 뒤 자동)에 까닭과 대수가 사라져, 그 서버의 수집만 까닭 없이 거부됐다(재현).
 *    확실하지 않은 자리의 저장을 확인한 **뒤에** 옛 값으로 돌아간 것도 여기다 — ‘돌아감’ 으로 세던 판은 사람이 고친 다른 서버의 비밀번호를 재검증이 도로 덮었다(재현). 백업을 되돌린 같은 서버일 수도 있어 말은 한다.
 *  · 법인 엣지의 등록부는 여기서 볼 수 없다 — 엣지의 회신으로만 적고 지운다(`op_targets.edge_unsaved`). 엣지도 **같은 규칙**으로 가린다: 재검증 묶음에 계정마다 덮어도 되는 값의 지문을 싣고(edgeMarks), 엣지는 그 값일 때만 저장하고 나머지는 다르다고 알린다.
 */
import { pwDb, jparse } from './db.js';
import * as L from './ledger.js';
import { storeView, syncStored } from './credsync.js';
import { CREDSYNC_REASONS, isHeldCode } from './sanitize.js';
import { sameIpOf } from './storeEntry.js';
import { fillOldRefs } from './oldRefs.js';
import { openStrict } from './vault.js';
import { splitOn } from './policy.js';
import { createYielder } from '../util/timeSlice.js';

/** 대상 메모의 머리말 — 앞 판이 메모에 적어 둔 같은 글은 화면에 싣지 않는다(지금 판정이 대신한다). */
export const UNSAVED_NOTE = '저장 계정 갱신 실패(';
const LABEL = Object.freeze({
  again: (w) => `${UNSAVED_NOTE}${w})`,
  back: (w) => `포탈의 비밀번호가 바꾸기 전의 값으로 돌아감(${w})`,
  noway: (w) => `${UNSAVED_NOTE}${w} — 로그인할 계정이 거부돼 재검증으로 확인할 수 없습니다. 원장의 값을 포탈에 직접 넣으세요)`,
  differs: (w) => `${UNSAVED_NOTE}${w} — 포탈의 값이 바꾼 값과 다릅니다. 확인하고 직접 고치세요)`,
  unread: (w) => `저장된 비밀번호를 읽지 못함(${w})`,
  hold: (w) => `주소는 같지만 같은 서버인지 알 수 없어 새 비밀번호를 적지 않은 등록 항목이 있음(${w} — 같은 서버면 새 비밀번호를 직접 넣고, 다른 서버면 그대로 두세요)`,
  // 공통 계정을 쓰는 서버의 줄 — 다른 서버인데 그대로 두라고 하던 판은 공통 비밀번호를 바꿔도 그 서버만 옛 값에 남았다(재현)
  holdLine: (w) => `주소는 같지만 같은 서버인지 알 수 없어 새 비밀번호를 적지 않은 등록 항목이 있음(${w} — 같은 서버면 새 비밀번호를 직접 넣고, 다른 서버면 ‘공통 비밀번호로 되돌리기’ 로 이 서버만의 비밀번호를 지우세요. 두면 공통 비밀번호를 바꿔도 따라가지 않습니다)`,
  holdEdge: (w) => `주소는 같지만 같은 서버인지 알 수 없어 새 비밀번호를 적지 않은 등록 항목이 있음(${w} — 같은 서버면 새 비밀번호를 직접 넣고, 다른 서버면 그대로 두세요. 공통 계정을 쓰는 다른 서버면 그 엣지에서 이 서버만의 비밀번호를 지우세요)`,
  holdWait: (w) => `같은 주소를 쓰는 다른 VM 이 있는지 아직 확인하지 못해 새 비밀번호를 적지 않은 등록 항목이 있음(${w} — VM 목록을 다시 받은 뒤 ‘재검증’ 을 누르면 다시 가립니다)`,
  edgeDiffers: (w) => `법인 엣지의 비밀번호가 바꾼 값과 다름(${w} — 사람이 넣은 값일 수 있어 덮지 않았습니다. 맞는 값을 엣지에 직접 넣고 ‘재검증’ 을 누르세요)`,
  edgeGuest: (w) => `법인 엣지의 비밀번호가 바꾼 값과 다름(${w} — 사람이 넣은 값일 수 있어 덮지 않았습니다. 맞는 값을 이 엣지에 내려보내는 게스트 계정 설정(없으면 엣지 자체 설정)에 넣고 ‘재검증’ 을 누르세요)`,
});
const HELD_NOTE = Object.freeze(Object.entries(CREDSYNC_REASONS).filter(([k]) => isHeldCode(k)).map(([, v]) => v.split('(')[0]));   // 바꾼 순간의 메모에 적힌 같은 까닭(괄호 안의 설명은 판마다 다르다)
const UNKNOWN = '?';   // seen — 확정할 때 포탈의 값을 못 읽었다
const PAGE = 400;

/** 대상 행 → 접속 정보(값 없음). host · port = 로그인한 곳(등록부 항목의 주소가 그 사이 바뀌었는지 견준다). */
export const lightRow = (t) => { const ref = jparse(t.ref, {}); return { key: t.key, vcenterId: ref.vcenterId, family: ref.family, host: ref.host, port: ref.port, channel: t.channel, exec: t.exec, sshPort: ref.sshPort, sameIp: sameIpOf(t.key, ref) }; };

/** 한 실행이 나눠 쓰는 저장처 사본(split = 공통 계정 서버를 나누는 회차 — 아직 공통 비밀번호로 붙는 서버는 새 값이 **아무 데도 없는** 서버다) — 서버 한 대마다 등록부 · 게스트 설정을 통째로 다시 읽지 않는다(재현 — VM 전용 항목 8,000개에서 한 대에 0.1~0.2초씩 멈췄다). 오래돼도 저장은 안전하다: 쓰기 직전에 지금 값을 다시 본다(syncStored `over`). */
const VIEW_MS = 2_000;
export function sharedView(split = false) { let v = null; let until = 0; return () => { if (Date.now() >= until) { v = storeView({ split }); until = Date.now() + VIEW_MS; } return v; }; }
/** 지금 포탈의 저장 계정에 있는 값의 지문 — 원장에 확정할 때 함께 적는다. 저장할 것이 없는 서버면 '' · 못 읽었으면 ‘?’. 같은 서버인지 확실하지 않은 등록 항목(loose)은 바꾸기 전의 값(`was`)일 때만 센다 · 일부러 적지 않는 자리(hold)는 세지 않는다. */
export async function seenBefore(row, account, view = storeView(), was = null) {
  const ps = (await view(row, account)).filter((p) => p.state !== 'moved' && !p.hold && (!p.loose || (p.state === 'value' && p.value === was)));
  return [...new Set(await Promise.all(ps.map((p) => (p.state === 'value' ? L.fingerprint(p.value) : UNKNOWN))))].join(',');
}

/** 포탈에 바꾸기 전의 값이 있을 때 — 원장의 값을 못 열면(암호화 키가 바뀜) 재검증도 저장할 수 없다. */
const redo = (r) => (r.cur == null ? 'differs' : L.seenStored(r.seen) ? 'back' : 'again');
/** 이 계정이 지나온 값인가(원장의 이전 값 · 그 앞의 값) — 두 회차보다 앞의 백업을 되돌린 경우까지. 원장의 이전 값은 한 세대뿐이라 옛 비밀번호가 남았는데도 아무 말이 없었다(재현). */
const wasOurs = async (value, r) => (r.prev != null && value === r.prev) || (await L.pastFps(r.key, r.account)).has(await L.fingerprint(value));
/** 저장 자리 하나의 판정 — '' 할 일 없음 · again 다시 저장하면 된다 · back 저장했는데 바꾸기 전의 값으로 돌아갔다 · differs 사람이 넣은 값이거나 알 수 없는 값 · unread 못 읽음 · hold 같은 서버인지 몰라 적지 않은 자리에 바꾸기 전의 값이 있다. */
async function judge(p, r) {
  const value = p.state === 'value' ? p.value : p.shared ? p.common : undefined;   // 줄이 없는 서버의 지금 값은 공통 비밀번호다
  if (p.state === 'moved' || r.stale || (p.loose && value == null)) return '';
  const open = r.seen != null && !L.seenStored(r.seen);   // 아직 적지 못함
  // 같은 서버인지 확실하지 않은 자리(머리말) — 일부러 적지 않았거나(hold) 저장을 확인한 뒤의 것이면 말하기만 한다. 포트 · 복제본으로 갈린 자리에 줄이 없으면(shared) 사람이 공통 비밀번호로 되돌린 것이다: 다른 서버라는 답이다(법인만 모르는 자리는 같은 서버일 때 공통 계정 전체가 멈추므로 말한다)
  if (p.hold || (p.loose && !open)) return !(p.shared && (p.hold || p.port)) && value !== r.cur && await wasOurs(value, r) ? 'hold' : '';
  if (p.port && value !== r.prev) return '';   // SSH 포트로 갈라진 자리는 ‘적으려다 못 적은 바꾸기 전의 값’ 일 때만 우리 일이다
  if (value == null || (p.shared && open && !p.loose && value !== r.cur)) return open && !p.maybe ? redo(r) : p.empty ? '' : 'unread';
  if (value === r.cur) return '';
  if (await wasOurs(value, r)) return redo(r);
  if (p.loose) return '';   // 주소만 같은 다른 서버의 비밀번호다(법인이 적혀 있지 않은 등록 항목) — 이 서버의 값이 아니다
  if (r.seen == null) return '';   // 이 칸이 없던 판이 확정했다 — 지나온 값이 아니면 사람이 새로 넣은 값으로 본다
  const before = r.seen.replace(/^=/, '').split(','); const combo = jparse(r.combo, null); if (combo?.a === r.account && combo.fp) before.push(combo.fp); const fp = await L.fingerprint(value);   // 확정할 때 못 읽었으면(‘?’) 사전 점검에서 통했던 값으로 가린다
  return before.includes(fp) ? redo(r) : open ? 'differs' : '';   // 저장을 확인한 뒤에 바뀐 값 = 사람이 새로 넣은 값이다
}

/** 이 회차가 **마지막으로** 확정한 (서버, 계정) — 뒤에 다른 회차가 다시 바꾼 것은 그 회차의 일이다. */
const MINE = `SELECT DISTINCT h.key, h.account, l.cur, l.prev, l.seen, t.ref, t.channel, t.exec, t.combo, t.edge_unsaved, EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = h.key AND st.account = h.account) AS stale,
    (t.login_account <> h.account AND EXISTS (SELECT 1 FROM ledger_stale sl WHERE sl.key = h.key AND sl.account = t.login_account)) AS noway
  FROM ledger_hist h JOIN op_targets t ON t.op_id = h.op_id AND t.key = h.key JOIN ledger l ON l.key = h.key AND l.account = h.account
  WHERE h.op_id = ? AND h.key >= ? AND h.key <= ? AND h.event = 'verified'
    AND NOT EXISTS (SELECT 1 FROM ledger_hist n WHERE n.key = h.key AND n.account = h.account AND n.event = 'verified' AND n.id > h.id AND n.op_id IS NOT h.op_id)`;
const openOr = (v) => { const o = v ? openStrict(v) : null; return o?.ok ? o.value : null; };
const mineOf = (db, opId, from, to) => db.all(MINE, opId, from, to).map((r) => ({ ...r, cur: openOr(r.cur), prev: openOr(r.prev), mark: r.seen, seen: L.seenFor(r.seen, opId), stale: r.stale === 1 }));   // mark = 적힌 그대로

/**
 * 이 회차의 저장하지 못한 서버. 포탈의 등록부는 한 번만 읽고 시간 기준으로 양보한다.
 * @param {{id:string, cfg:object}} op opRow @param {{settle?:boolean}} [o] settle = 포탈에 적힌 것을 확인한 계정에 그 표지를 적는다(실행이 끝날 때 · 닫을 때)
 * @returns {Promise<Map<string, {again:Set<string>, edge:Set<string>, look:Set<string>, kinds:Set<string>, where:Set<string>, held?:boolean, wait?:boolean, notes:string[]}>>} 대상 번호 → again/edge = 재검증이 로그인을 확인하고 다시 저장할 계정 · look = 엣지의 값이 다르거나 읽히지 않아 재검증으로 **다시 물어야** 지금 상태를 아는 계정 · kinds = again·edge·back·hand·unread·hold(화면이 세는 갈래) · held · wait = hold 의 두 까닭(같은 서버인지 알 수 없다 · 겹치는지 아직 확인하지 못했다)
 */
export async function unsavedOf(op, { settle = false } = {}) {
  const out = new Map(); if (op?.cfg?.settings?.credSync === false) return out;
  await fillOldRefs(op.id); const db = await pwDb(); const view = storeView({ split: splitOn(op) }); const pause = createYielder(); let last = '';
  for (;;) {
    const keys = db.all('SELECT key FROM op_targets WHERE op_id = ? AND key > ? ORDER BY key LIMIT ?', op.id, last, PAGE); if (!keys.length) return out;
    last = keys.at(-1).key; const stored = [];
    for (const r of mineOf(db, op.id, keys[0].key, last)) {
      await pause();
      const light = lightRow(r); const blind = light.sameIp === '?';   // 겹치는지 아직 모른다(oldRefs.js) — ‘같은 서버인지 알 수 없다’ 가 아니라 기다리면 풀리는 일이다
      const mark = (kind, where, code = kind, again = !['hand', 'unread', 'hold'].includes(kind)) => { let e = out.get(r.key); if (!e) { e = { again: new Set(), edge: new Set(), look: new Set(), kinds: new Set(), where: new Set(), notes: [] }; out.set(r.key, e); } if (again) e[kind === 'edge' ? 'edge' : 'again'].add(r.account); e.kinds.add(kind); if (kind !== 'hold') e.where.add(where); else e[code === 'holdWait' ? 'wait' : 'held'] = true; const n = LABEL[code](where); if (!e.notes.includes(n)) e.notes.push(n); };
      const places = await view(light, r.account);
      // 이 계정은 로그인할 계정으로 들어가야 확인되는데 그 값이 거부됐다 — ‘재검증을 누르면 다시 저장합니다’ 라고 하면 눌러도 아무 일이 없다(재현). 직접 넣으라고 하되, 그 로그인이 되살아나면 재검증이 저장하게 둔다
      const noway = r.noway === 1 && (light.family === 'linux' || r.channel === 'winrm');
      for (const p of places) { const j = await judge(p, r); if (!j) continue; if (noway && (j === 'again' || j === 'back')) mark('hand', p.where, 'noway', true); else mark(j === 'differs' ? 'hand' : j, p.where, j !== 'hold' ? j : blind ? 'holdWait' : p.line ? 'holdLine' : j); }
      if (settle && !L.seenStored(r.seen) && places.every((p) => p.state === 'moved' || p.hold || (p.loose && (p.value ?? p.common) !== r.prev) || (p.value != null && p.value === r.cur && !p.queued))) stored.push(r);
      const code = toldOf(r.edge_unsaved, r.account); const where = `법인 엣지 ${String(r.exec || '').slice(5)}`;
      if (code && !r.stale) {
        if (code === 'differs') mark('hand', where, r.key.startsWith('vm:') ? 'edgeGuest' : 'edgeDiffers'); else if (code === 'unreadable') mark('unread', where); else if (isHeldCode(code)) mark('hold', where, blind ? 'holdWait' : r.key.startsWith('idrac:') ? 'hold' : 'holdEdge'); else mark('edge', `${where} — ${CREDSYNC_REASONS[code] || CREDSYNC_REASONS.internal}`, 'again');
        // 엣지의 등록부는 여기서 볼 수 없다 — 다시 묻지 않으면, 안내대로 엣지의 값을 고치고 ‘재검증’ 을 눌러도 일부 계정만 바뀐 서버(변경됨이 아닌)는 표시가 남았다(재현). 덮어도 되는 값의 지문이 함께 가므로 사람이 넣은 값은 덮지 않는다
        if (!notWritten(code)) out.get(r.key).look.add(r.account);
      }
    }
    await L.markStored(op.id, stored);
  }
}

/** 화면 · 응답에 싣는 요약(서버 수와 고정 문구 — 계정 이름 · 값 없음). */
export function unsavedSummary(map) {
  const c = { again: 0, edge: 0, back: 0, hand: 0, unread: 0, hold: 0 }; for (const e of map.values()) for (const k of e.kinds) c[k] += 1;
  const redo = [...map.values()].filter((e) => e.kinds.has('again') || e.kinds.has('edge')).length; const held = [...map.values()].filter((e) => e.held).length; const wait = [...map.values()].filter((e) => e.wait).length;
  const lines = [
    redo ? `바뀐 비밀번호를 포탈에 저장하지 못한 서버 ${redo}대 — 저장하지 못한 까닭을 고친 뒤 ‘재검증’ 을 누르면 로그인을 확인하고 다시 저장합니다(그때까지 수집 로그인이 거부될 수 있습니다).` : '',
    c.hand ? `저장된 비밀번호를 직접 확인할 서버 ${c.hand}대 — 포탈(또는 법인 엣지)에 저장된 값이 바꾼 값과 다릅니다. 덮어쓰지 않으니 맞는 값을 직접 넣으세요(법인 엣지의 서버는 넣은 뒤 ‘재검증’ 을 눌러야 확인됩니다).` : '',
    c.back ? `포탈의 비밀번호가 바꾸기 전의 값으로 돌아간 서버 ${c.back}대 — 백업을 되돌렸거나 옛 값을 다시 넣은 경우입니다. ‘재검증’ 을 누르면 바꾼 값으로 로그인되는지 확인하고, 되면 그 값을 다시 저장합니다(장비의 비밀번호도 되돌렸으면 거부되고 포탈의 값은 그대로 둡니다).` : '',
    c.unread ? `포탈(또는 법인 엣지)에 저장된 비밀번호를 읽지 못해 확인하지 못한 서버 ${c.unread}대(법인 엣지의 서버는 읽히게 고친 뒤 ‘재검증’ 을 눌러야 확인됩니다).` : '',
    held ? `주소는 같지만 같은 서버인지 알 수 없어 새 비밀번호를 적지 않은 등록 항목이 있는 서버 ${held}대 — SSH 포트가 다르거나, 같은 주소를 쓰는 VM 이 둘 이상이거나, 법인 · 서비스 태그로 가릴 수 없습니다. 같은 서버면 새 비밀번호를 직접 넣으세요(넣지 않으면 그 항목의 수집이 거부됩니다). 다른 서버면 그대로 두면 됩니다 — 공통 계정을 쓰는 서버면 ‘공통 비밀번호로 되돌리기’ 로 이 서버만의 비밀번호를 지우세요(두면 공통 비밀번호를 바꿔도 따라가지 않습니다). 법인 엣지의 서버는 고친 뒤 ‘재검증’ 을 눌러야 이 표시가 사라집니다.` : '',
    wait ? `같은 주소를 쓰는 다른 VM 이 있는지 아직 확인하지 못해 새 비밀번호를 적지 않은 등록 항목이 있는 서버 ${wait}대 — vCenter 의 VM 목록을 다시 받은 뒤 ‘재검증’ 을 누르면 다시 가려, 겹치지 않으면 새 비밀번호를 적습니다(그때까지 그 항목의 수집이 거부될 수 있습니다).` : '',
  ].filter(Boolean);
  return { ...c, lines, text: lines.join(' '), left: [...map.values()].filter((e) => e.kinds.has('again') || e.kinds.has('edge') || e.kinds.has('hand')).length };
}

/* 화면은 회차를 몇 초마다 다시 읽는다 — 견주는 데 걸린 시간의 20배(최소 5초) 동안 같은 답을 쓴다. 실행이 끝나거나 닫으면 잊는다. */
const _seen = new Map(); const KEEP_MS = 5_000;
export function unsavedView(op) {
  const m = _seen.get(op.id); const t = Date.now(); if (m && (!m.done || (t >= m.done && t < m.until))) return m.p;
  const e = { done: 0, until: 0, p: null }; if (_seen.size > 50) _seen.clear();
  e.p = unsavedOf(op).then((map) => { e.done = Date.now(); e.until = e.done + Math.max(KEEP_MS, (e.done - t) * 20); return map; }, (err) => { if (_seen.get(op.id) === e) _seen.delete(op.id); throw err; });
  _seen.set(op.id, e); return e.p;
}
export const forgetView = (opId) => { _seen.delete(opId); };

/** 대상 메모 = 저장하지 못한 것(맨 앞) + 적어 둔 메모. 앞 판이 적어 둔 실패 글 · 적지 않은 자리(hold)를 바꾼 순간에 적은 글과, 지금 저장되지 않은 자리의 ‘갱신’ 글(모아 쓰다 실패한 게스트 설정)은 뺀다 — 지금 판정이 대신한다. */
export const withNotes = (detail, e) => [...(e?.notes || []), ...String(detail || '').split(' · ').filter((x) => x && !x.startsWith(UNSAVED_NOTE) && !(e?.kinds?.has('hold') && HELD_NOTE.some((h) => x.includes(h))) && !(/^(?:저장 계정 갱신|엣지 배포 사본 갱신 예약)\(/.test(x) && e?.where.has(x.slice(x.indexOf('(') + 1, -1))))].join(' · ');

/** 재검증에서 **로그인이 통한** 계정만 다시 저장한다 — 포탈의 값이 바꾸기 전의 값일 때만. @returns {Promise<string[]>} 대상 메모에 붙일 조각 */
export async function saveAgain(op, t, okAccounts, view = null) {
  const notes = []; const split = splitOn(op); view ||= storeView({ split });
  for (const r of mineOf(await pwDb(), op.id, t.key, t.key)) {
    if (!okAccounts.has(r.account) || r.cur == null) continue;
    const row = lightRow(t); const over = new Set(); const hold = new Set();   // hold = 같은 서버인지 확실하지 않고 다시 적을 자리도 아닌 항목
    for (const p of await view(row, r.account)) if (['again', 'back'].includes(await judge(p, { ...r, stale: false }))) over.add(p.value ?? ''); else if (p.loose && p.sid) hold.add(p.sid);   // 방금 로그인이 통했다 — 낡음 표지는 이 뒤에 지워진다
    if (!over.size) continue;
    const s = await syncStored(row, r.account, r.cur, { opId: op.id, over, split, ...(hold.size ? { hold } : {}) });
    for (const u of new Set(s.updated)) notes.push(`저장 계정 갱신(${u})`);
    if (!s.failed.length && !s.skipped.length && !s.updated.some((u) => u.startsWith('gpu-guest'))) await L.markStored(op.id, [r]);   // 건너뜀 = 그 사이 사람이 바꿨다(적은 것이 아니다)
  }
  return notes;
}

/** `op_targets.edge_unsaved` 의 한 계정 — 까닭 코드. 없으면 ''. */
const toldOf = (raw, account) => { const v = jparse(raw, null)?.[account]; return typeof v === 'string' ? v : ''; };
/** 적지 못한 채인가 — differs · unreadable · 같은 서버인지 몰라 적지 않은 것은 엣지가 적으려 한 것이 아니다. */
const notWritten = (code) => !!code && code !== 'differs' && code !== 'unreadable' && !isHeldCode(code);
/**
 * 법인 엣지 묶음에 싣는 지문 — key = 엣지가 자기 값의 지문을 낼 열쇠 · over = 재검증에서 (대상 → 계정 → 덮어도 되는 값의 지문들). 덮어도 되는 값 = 이 계정이 지나온 값(엣지가 알려 온 ‘바꾸기 직전에 있던 값’ 을 포함한다 — noteEdge).
 *   '' 는 비었거나 읽지 못한 값이다 — 적지 못했다고 알려 온 계정에만 준다(그 밖의 못 읽은 값은 지우지 않고 알린다). 지문 열쇠를 못 열면 덮어도 되는 값이 없다(다르면 알리기만 한다).
 */
export async function edgeMarks(list) {
  let key = ''; try { key = await L.edgeKey(); } catch { /* 지문 열쇠를 못 여는 설치 */ } if (!list) return { key, over: null };
  const over = new Map();
  for (const x of list) {
    const by = {}; over.set(x.key, by);
    for (const a of x.accounts) by[a] = [...(key ? await L.pastFps(x.key, a) : []), ...(notWritten(toldOf(x.told, a)) ? [''] : [])];
  }
  return { key, over };
}

/**
 * 첫 검증 묶음에 싣는 바꾸기 전 값들의 지문(대상 → 계정 → [바로 앞의 값, 그 앞의 값들 …] — 바로 앞의 값을 모르면 첫 칸이 비어 있다). 변경 묶음과 달리 엣지는 바꾸기 전의 값을 모른다 — 싣지 않던 판은 바꾼 직후 연결이 끊긴 서버를 ‘검증’ 으로 확정하면, 엣지가
 *   같은 서버인지 확실하지 않은 등록 항목에 새 값을 적지도 말하지도 않았다(중앙에서 도는 서버는 적었다 — 재현). 바로 앞의 값 = 사전 점검에서 통한 값(회차의 후보에서 찾는다 · root 는 su 로 통한 값), 없으면 원장의 현재 값(아직 확정하기 전이라 그것이 바꾸기 전의 값이다).
 * @param {string} key 엣지와 함께 쓰는 지문 열쇠(edgeMarks) @param {Array<{key:string, combo:string, accounts:string[]}>} list @param {Array<{fp:string, value:string}>} cands
 */
export async function firstMarks(key, list, cands) {
  const out = new Map();
  for (const x of list) {
    const by = {}; out.set(x.key, by); const combo = jparse(x.combo, null);
    for (const a of x.accounts) {
      const c = await L.currentValue(x.key, a); const cur = c.ok ? L.edgeMark(key, c.value) : ''; const hit = [combo?.a === a ? combo.fp : '', a === 'root' ? combo?.rfp : ''].map((fp) => fp && cands.find((y) => y.fp === fp)?.value).find(Boolean);
      by[a] = [...new Set([hit ? L.edgeMark(key, hit) : cur, cur, ...await L.pastFps(x.key, a)])].filter((v, i) => i === 0 || v);
    }
  }
  return out;
}

/**
 * 법인 엣지의 회신을 적는다 — 엣지가 저장을 시도한 계정(이 묶음에서 확인된 계정)만 바꾼다. 묶음에 없던 서버 · 계정은 받지 않는다.
 * 엣지가 알려 온 ‘바꾸기 직전에 있던 값’ 의 지문은 원장의 지나온 값에 보탠다 — 회차 칸에 적던 판은 저장이 끝나거나 ‘다름’ 이 되면 지워져, 이전 값을 모르는 계정은 그 뒤 되돌아간 옛 값을 알아보지 못했다(재현).
 * @param {Map<string, Set<string>>} sent 이 묶음에 실어 보낸 (서버 → 계정) @param {object[]} results 엣지의 결과 @param {Array<{key:string, account:string, code:string, at?:string}>} unsaved 정제한 회신(at = 적지 못했을 때 있던 값의 지문)
 * @param {Array<{key:string, account:string, at:string}>} [was] 저장하면서 밀어낸 값의 지문
 */
export async function noteEdge(opId, sent, results, unsaved, was = []) {
  const db = await pwDb(); const byKey = new Map((Array.isArray(results) ? results : []).filter((r) => typeof r?.key === 'string').map((r) => [r.key, r])); let bad = 0;
  db.tx(() => {
    for (const x of [...was, ...unsaved]) if (x.at && sent.get(x.key)?.has(x.account)) L.addPast(db, x.key, x.account, x.at);
    for (const [key, accounts] of sent) {
      const done = (Array.isArray(byKey.get(key)?.accounts) ? byKey.get(key).accounts : []).filter((a) => a?.state === 'changed' && accounts.has(a.account)).map((a) => a.account);
      const miss = unsaved.filter((u) => u.key === key && accounts.has(u.account)); if (!done.length && !miss.length) continue;
      const cur = { ...jparse(db.get('SELECT edge_unsaved FROM op_targets WHERE op_id = ? AND key = ?', opId, key)?.edge_unsaved, {}) };
      const had = JSON.stringify(cur); for (const a of done) delete cur[a];
      for (const u of miss) {
        bad += 1; const before = toldOf(had, u.account);
        cur[u.account] = u.code === 'unreadable' && notWritten(before) ? before : u.code;   // 아직 못 적은 채로 읽지도 못했다 — ‘적지 못함’ 을 지우면 빈 값 · 못 읽은 값에 다시 적을 수 없다
      }
      db.run('UPDATE op_targets SET edge_unsaved = ? WHERE op_id = ? AND key = ?', Object.keys(cur).length ? JSON.stringify(cur) : '', opId, key);
    }
  });
  return bad;
}
