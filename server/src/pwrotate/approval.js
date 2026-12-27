/**
 * pwrotate/approval.js — 2인 승인의 규칙(v3.141): 언제 필요한가 · 요청에 무엇을 적는가 · 화면에 무엇을 보이는가. 값은 다루지 않는다.
 *
 *  · 실행(누가 요청 · 승인하고 언제 시작하는가)은 `runner.startWave` · `approveWave` 가 한다. 여기는 판정과 꼴뿐이다.
 *  · 대상 행의 `approved`: **1** = 다른 사람의 승인을 받은 시작으로 단계에 넣음 · **0** = 2인 승인이 꺼져 있던 시작 · **2** = 승인 없이 넣음. 보낸 적이 있는(`sent_at`) 2 가 '승인 없이 바꾼 서버' 다.
 *    단계에 넣은 줄의 칸은 비지 않는다 — 비어 있으면 이 칸을 모르는 앞 판이 넣은 것이고, 저장소를 열 때마다 채운다(`db.js fillApproved` — 되돌렸다가 다시 올리는 설치에서 승인받아 바꾼 서버가 '승인 없이' 로 세졌다).
 */
import crypto from 'node:crypto';
import { LIMITS } from './settings.js';
import { splitOn } from './policy.js';
import { runChanging } from './inflight.js';

export const APPROVAL_TTL_MS = 30 * 60_000;
const DAY = 86_400_000;
const jparse = (s, d) => { try { return JSON.parse(s ?? 'null') ?? d; } catch { return d; } };
const lc = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/**
 * 승인 표지 — 승인자가 본 것(회차 · 단계 · 그때 바꿀 서버 · 방식 · **공통 계정 나누기**)에 묶는다. 그 사이 하나라도 달라지면 승인이 무효다.
 *   견주는 것은 **승인할 때 한 번**이다: 승인된 단계가 멈춘 뒤 이어 할 때는 다시 묻지 않는다(대상이 줄어 표지는 어차피 달라진다). 그때 나누기를 새로 켜면 승인자가 본 것과 달라지므로 승인 기록에 누가 · 언제 켰는지 남긴다(runner.js startWaveInner).
 *   나누기는 켰을 때만 한 칸을 더한다 — 이 칸이 없던 판이 만들어 둔 승인 요청이 업그레이드만으로 무효가 되지 않게.
 */
export function approvalDigest(op, wave, keys) {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify([op.id, op.campaign, wave, op.cfg.method, [...keys].sort(), ...(splitOn(op) ? ['split'] : [])]));
  return h.digest('hex').slice(0, 32);
}
/** 살펴봐야 하는 것들(`runner.ackNeed` 의 items)의 표지 — 화면이 '살펴봤다' 고 할 때 함께 보낸다. 없으면 빈 글자다. */
export const ackDigestOf = (items) => (items.length ? crypto.createHash('sha256').update(JSON.stringify(items)).digest('hex').slice(0, 32) : '');
/** 승인을 기다리는 요청이 살아 있는가(승인 전 · 시한 안). */
export const approvalPending = (ap, at = Date.now()) => !!ap && !ap.approvedBy && at - ap.requestedAt < APPROVAL_TTL_MS;

/** 이 시작에 들어가는 서버의 법인별 대수(많은 쪽부터) — 이름은 회차를 만들 때의 법인 이름. */
export function byCorpOf(rows) {
  const m = new Map();
  for (const t of rows) { const e = m.get(t.corp) || { corp: t.corp, name: jparse(t.ref, {}).corpName || t.corp || '법인 미지정', n: 0 }; e.n += 1; m.set(t.corp, e); }
  return [...m.values()].sort((a, b) => b.n - a.n);
}

/** 추가 대상(이 기능의 화면에서 손으로 넣은 서버)의 등록 번호인가. */
export const isExtraKey = (key) => String(key).startsWith('x:');
/** 사람이 등록한 줄인가 — 서버 등록부 · 추가 대상(종류 bm-*) · iDRAC 등록부. 그 밖(VM · ESXi)은 vCenter 에서 온 줄이라 법인이 곧 그 vCenter 다. */
export const isTyped = (kind) => /^(?:bm-|idrac$)/.test(String(kind));
const TYPED_SQL = "(kind LIKE 'bm-%' OR kind = 'idrac')";
/** 회차 줄의 `ref` 가 '적힌 법인의 VM 을 등록한 줄' 이라고 적어 둔 것(`ops.sameAddressCorps` 의 own — 그 법인의 VM 으로만 센다). */
const OWN_SQL = `COALESCE(instr(ref, '"own":1'), 0) > 0`;
/*
 * 사람이 등록한 서버를 세는 묶음 둘. 그 줄의 법인은 등록한 사람이 적은 글자이고, 그 서버가 정말 있는지도 등록만으로는 모른다(재현: 반증 C-4 · 2차 YC-5 — 없는 서버 120대를 등록해 분모를 부풀리거나,
 *   작은 법인의 서버를 큰 법인 이름으로 등록하거나, 법인 칸을 나눠 적으면 한 사람이 승인 없이 전부 바꿀 수 있었다). 그래서
 *  · 분모는 **점검에서 실제로 로그인된 서버**뿐이다(`typedTotals` — 물을 때마다 다시 센다) — 등록만으로는 늘지 않는다.
 *  · 적힌 법인마다 세고(`typedOf`), 법인을 바꿔 적어 피하지 못하게 전부를 합쳐서도 센다(`TYPED_ALL`).
 * 시안의 '5% · 25% 는 실행자 혼자' 를 지키려고 `ops.pickWave` 가 두 부분에 따로 비율을 맞춘다. 그래도 단계대로 돌린 평범한 회차가 마지막 단계 전에 여기 걸리는 때가 있다(3차 반증 ZC-4):
 *   시험을 기본(5대)보다 크게 잡았다 · 직접 등록한 서버가 적은데 잘게 나뉘어 있다(전부 합친 상한 — 예: 법인 셋에 10대씩을 회차 셋으로, 법인 28곳에 2대씩을 한 회차로).
 * 막지 못하는 것: 정말로 로그인되는 서버(또는 한 서버의 여러 주소)를 일부러 많이 등록해 분모를 늘리는 사람.
 */
const TYPED_ALL = 't:*';
const typedOf = (corp) => `t:=${corp}`;
const TYPED_NAME = '직접 등록한 서버 전체(서버 등록부 · 추가 대상 · iDRAC)';
/** 전부를 합친 묶음의 상한에 더 얹어 주는 몫(%p) — 법인마다 올림한 합까지 받되, 법인을 잘게 나눠 적어 그 합을 키워도 이만큼이 끝이다. */
const TYPED_SLACK = 15;
/** 같은 vCenter 인지 견줄 글자들 — 고유 번호 · 접속 주소(아는 것만). */
const vcIds = (uuid, addr) => [lc(uuid), lc(addr) ? `@${lc(addr)}` : ''].filter(Boolean);
/**
 * 사람이 등록한 서버(서버 등록부 · 추가 대상 — 종류가 bm-*)와 주소가 같은 목록 서버의 법인들 · `[법인, 이름, 그 vCenter 의 고유 번호 · 주소(vcIds)]`(`ref.same` — 회차를 만들 때 적는다 · `ops.sameAddressCorps`).
 *  없거나 꼴이 다르면 빈 목록.
 */
export function sameCorps(t, ref = null) {
  if (!String(t.kind).startsWith('bm-')) return [];
  const { same } = ref || jparse(t.ref, {});
  return (Array.isArray(same) ? same : []).filter((x) => Array.isArray(x) && typeof x[0] === 'string').map(([c, n, uuid, addr]) => [c, String(n || c || '법인 미지정'), vcIds(uuid, addr)]);
}
/**
 * 이 서버를 세는 묶음들(순수 · [묶음, 이름 또는 null, 셀 번호, 그 법인의 vCenter(`vcIds` · null = 그 줄의 ref 에 있다 — 필요할 때만 읽는다)]).
 *  · vCenter 에서 온 서버는 그 법인.
 *  · 사람이 등록한 서버는 위의 묶음 둘, 그리고 주소가 같은 목록 서버가 있으면 그 서버의 법인에도.
 *  · 다만 적힌 법인의 vCenter 가 아는 서버를 **등록한 줄**(`ref.own`)이면 그 법인으로만, 짝(VM 줄)의 번호로 센다: 같은 서버를 두 통로로 바꿔도 한 번이다.
 */
function bucketsOf(t) {
  if (!isTyped(t.kind)) return [[t.corp, null, t.key, null]];
  const ref = jparse(t.ref, {}); const same = sameCorps(t, ref); const own = ref.own === 1 ? same.find(([c]) => c === t.corp) : null; const as = (id) => ([b, name, vcs = []]) => [b, name, id, vcs];
  if (own) return [as(ref.twin?.key || t.key)(own)];
  return [[typedOf(t.corp), `${ref.corpName || t.corp || '법인 미지정'} · 직접 등록한 서버`], [TYPED_ALL, TYPED_NAME], ...same].map(as(t.key));
}
/**
 * 사람이 등록한 서버의 분모(법인 → 대수) — 이 회차의 점검을 통과한 것 + 회차를 만들 때 목록에 있던 **다른** 등록 줄(`ops.typed` — 법인 → 번호들) 가운데 지금까지의 점검에서 로그인된 것. 물을 때마다 센다:
 *  만들 때의 수로 굳히면, 회차 여럿을 먼저 만들어 두고 점검까지 마친 뒤 차례로 시작할 때 둘째 회차부터 시험 단계에서 승인을 묻는다(3차 반증 ZC-4 재현 — 120대가 점검을 통과했는데 '로그인된 40대 기준').
 *  앞 판의 회차에는 그 칸이 없다(이 회차의 것만 센다 = 더 엄격). 그 법인의 VM 으로 세는 줄(`bucketsOf` 의 own)은 뺀다.
 */
function typedTotals(db, op) {
  const by = new Map(); const add = (r) => by.set(r.corp, (by.get(r.corp) || 0) + r.n);
  for (const r of db.all(`SELECT corp, COUNT(*) AS n FROM op_targets WHERE op_id = ? AND pre_state = 'pending' AND ${TYPED_SQL} AND NOT ${OWN_SQL} GROUP BY corp`, op.id)) add(r);
  for (const r of db.all("SELECT c.key AS corp, COUNT(*) AS n FROM ops o, json_each(o.typed) c, json_each(c.value) k WHERE o.id = ? AND EXISTS (SELECT 1 FROM survey s WHERE s.key = k.value AND s.login = 'ok') GROUP BY c.key", op.id)) add(r);
  return by;
}

/**
 * 이 시작에 다른 사람의 승인이 필요한가(읽기만). `pv` = `runner.previewWave` 의 결과.
 *  · `last`  — 남은 서버를 **전부** 넣는 시작. 멈춘 단계를 이어 하는 것은 시작할 때 이미 승인받았다.
 *  · `share` — 승인 없이 변경을 보낸 서버가 그 법인의 이 종류 서버 가운데 정한 비율(마지막 단계 앞의 누적 비율 · 적어도 시험 상한)을 **넘게 되는** 시작. 회차를 나눠 만들어도 합쳐 센다:
 *      같은 작전은 기간과 무관 · 다른 작전은 최근 `LIMITS.unapprovedDays` 일. 예전에는 회차마다 따로 따져, 40대를 회차 8개로 나누면 35대가 승인 없이 바뀌었다(재현 r15).
 *      **지금 도는 단계에 넣어 둔 서버도 센다** — 아직 보내지 않았어도 곧 보낸다(반증 C-3 재현: 회차 여섯을 잇달아 시작하면 앞 회차가 '보냄' 을 적기 전이라 상한 10대에 30대가 나갔다. 엣지 줄에 선 회차도 같다).
 *      멈춘 회차에 남은 서버는 세지 않는다(그 회차를 점검 · 검증하는 동안에도 — `runChanging`) — 이어 할 때 다시 따진다. 이미 승인 없이 보낸 서버에 다시 보내는 것은 새로 세지 않는다(실패한 서버를 다시 돌릴 때마다 승인을 묻지 않게).
 *      사람이 등록한 서버는 vCenter 에서 온 서버와 따로 센다 — 적힌 법인마다, 그리고 전부 합쳐서(`bucketsOf` · `typedTotals`).
 *      법인은 vCenter 번호다 — 지웠다 다시 등록하면 번호가 바뀌므로, 회차에 적힌 vCenter 의 고유 번호나 접속 주소가 같으면 같은 법인으로 센다(2차 YC-5 재현: 다시 등록할 때마다 누계가 처음부터였다 ·
 *        3차 ZC-5: 그 법인의 VM 을 서버 등록부에 넣은 줄로 바꾸면 여전히 처음부터였다 — 그 줄에도 vCenter 를 적는다).
 * @returns {{need:boolean, why:''|'last'|'share', share:{corp:string,name:string,sent:number,busy:number,adding:number,limit:number,total:number,typed?:true}[]}} sent = 이미 센 대수(busy = 그 가운데 도는 단계에 넣어 둔 것) · typed = 분모가 점검에서 로그인된 서버
 */
export function approvalNeed(db, op, pv, at = Date.now()) {
  const set = op.cfg.settings;
  if (set.twoPerson === false || !pv.rows.length) return { need: false, why: '', share: [] };
  if (pv.isLast && !pv.resume) return { need: true, why: 'last', share: [] };
  const from = at - LIMITS.unapprovedDays * DAY;
  const add = new Map(); const byVc = new Map();   // 묶음 → { name, ids(이번에 넣는 서버), had(이미 센 서버), busy, vc(그 법인의 vCenter 를 적었는가) } · vCenter 의 고유 번호 · 주소 → 그 법인의 묶음들(같은 vCenter 를 두 번 등록했으면 둘)
  const vcOf = (text) => { const r = jparse(text, {}); return vcIds(r.vcUuid, r.vcAddr); };
  for (const t of pv.rows) if (t.approved !== 1) for (const [b, name, id, vcs] of bucketsOf(t)) {
    let e = add.get(b); if (!e) add.set(b, e = { name: name || jparse(t.ref, {}).corpName || t.corp || '법인 미지정', ids: new Set(), had: new Set(), busy: 0, vc: false });
    if (!e.vc) { const ids = vcs || vcOf(t.ref); e.vc = !vcs || ids.length > 0; for (const v of ids) byVc.set(v, [...(byVc.get(v) || []), e]); }   // 한 회차에서 한 법인의 vCenter 는 하나다 — VM 줄은 하나만 읽는다
    e.ids.add(id);
  }
  if (!add.size) return { need: false, why: '', share: [] };
  const seen = new Map();   // 회차 · 법인 → 그 회차에 적힌 vCenter 의 고유 번호 · 주소(법인마다 한 줄만 읽는다)
  const pastVc = (r) => { const k = `${r.op}\n${r.corp}`; if (!seen.has(k)) seen.set(k, vcOf(db.get('SELECT ref FROM op_targets WHERE op_id = ? AND key = ?', r.op, r.key)?.ref)); return seen.get(k); };
  const count = (e, id, sent) => { if (!e || e.had.has(id)) return; e.had.add(id); if (!sent) e.busy += 1; };
  for (const r of db.all(`SELECT o.id AS op, t.corp AS corp, t.key AS key, t.kind AS kind, CASE WHEN t.kind LIKE 'bm-%' THEN t.ref END AS ref, t.sent_at IS NOT NULL AND (o.campaign = ? OR t.sent_at >= ?) AS sent FROM ops o CROSS JOIN op_targets t ON t.op_id = o.id
      WHERE o.kind = ? AND (o.campaign = ? OR o.updated_at >= ?) AND COALESCE(t.approved, 2) = 2
        AND ((t.sent_at IS NOT NULL AND (o.campaign = ? OR t.sent_at >= ?)) OR (o.status = 'running' AND o.phase = 'wave' AND t.wave >= 0 AND t.state IN ('pending','running')))
      ORDER BY sent DESC`, op.campaign, from, op.kind, op.campaign, from, op.campaign, from)) if (r.sent || runChanging(r.op)) {
    for (const [b, , id, vcs] of bucketsOf(r)) {   // VM 줄의 ref 는 읽지 않았다 — 그 법인의 vCenter 는 회차마다 한 줄에서 읽는다
      count(add.get(b), id, r.sent);
      if (byVc.size) for (const v of vcs || pastVc(r)) for (const e of byVc.get(v) || []) count(e, id, r.sent);
    }
  }
  const pct = Math.max(LIMITS.pilotSharePct, set.unapprovedPct); const part = (n, p = pct) => Math.ceil((n * p) / 100);
  const typed = add.has(TYPED_ALL) ? typedTotals(db, op) : new Map(); const counts = [...typed.values()]; const sum = (list) => list.reduce((n, v) => n + v, 0);
  /** 묶음의 [분모, 비율로 센 상한]. */
  const roomOf = (b) => {
    // 전부 합친 상한 = 법인마다의 상한(적어도 시험 대수 · 있는 만큼)을 더한 것 — 회차 하나가 법인마다 받는 몫보다 작으면, 4대 · 40대인 두 법인을 한 회차로 바꾸는 25% 단계가 걸린다(3차 반증 ZC-4)
    if (b === TYPED_ALL) return [sum(counts), Math.min(sum(counts.map((n) => Math.min(n, Math.max(LIMITS.pilotFloor, part(n))))), part(sum(counts), pct + TYPED_SLACK))];
    // 분모 = 회차를 만들 때 본 그 법인의 이 종류 대상 가운데 vCenter 에서 온 것 전체(범위로 거르기 전). 앞 판이 만든 회차에는 없다 — 그 회차의 대상 수로 본다(더 작다 = 더 엄격)
    const all = op.cfg.corpTotals; const n = b.startsWith(typedOf('')) ? typed.get(b.slice(typedOf('').length)) || 0 : !all ? db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND corp = ? AND kind NOT LIKE 'bm-%'", op.id, b).n
      : Object.hasOwn(all, b) ? Number(all[b]) || 0 : 0;   // 제 칸만 — 법인 이름이 객체의 기본 속성 이름(constructor …)일 수 있다
    return [n, part(n)];
  };
  const share = [];
  for (const [corp, { name, ids, had, busy }] of add) {
    let adding = 0; for (const id of ids) if (!had.has(id)) adding += 1;
    if (!adding) continue;
    const [total, room] = roomOf(corp); const limit = Math.max(LIMITS.pilotFloor, room);
    if (!(had.size + adding <= limit) && !(corp === TYPED_ALL && share.some((s) => s.typed))) share.push({ corp, name, sent: had.size, busy, adding, limit, total, ...(corp.startsWith('t:') ? { typed: true } : {}) });   // 법인으로 이미 말했으면 전체 묶음은 되풀이하지 않는다
  }
  return { need: share.length > 0, why: share.length ? 'share' : '', share };
}
/** 승인이 필요한 까닭 한 줄(고정 문구 · 법인 이름과 대수만). */
export function approvalWhyText(need) {
  if (need?.why === 'last') return '남은 서버를 모두 바꾸는 시작입니다.';
  if (need?.why !== 'share') return '';
  const n = (v) => Number(v).toLocaleString();
  const rows = Array.isArray(need.share) ? need.share : [];
  const list = rows.slice(0, 3).map((c) => `${c.name}: 이미 ${n(c.sent)}대${c.busy ? `(바꾸는 중 ${n(c.busy)}대 포함)` : ''}에 이번 ${n(c.adding)}대를 더하면 승인 없이 바꿀 수 있는 ${n(c.limit)}대를 넘습니다${c.total == null ? '' : c.typed ? `(점검에서 로그인된 ${n(c.total)}대 기준)` : `(대상 ${n(c.total)}대)`}`).join(' · ');
  return `승인 없이 바꾼 서버가 정한 비율을 넘습니다 — ${list}${rows.length > 3 ? ` · ${rows.length - 3}곳 더` : ''}. 같은 작전의 회차와 최근 ${LIMITS.unapprovedDays}일의 다른 작전을 합쳐 셉니다.`;
}

/** 승인 요청을 화면 꼴로(v3.141 C2) — 승인할 사람이 **무엇을** 승인하는지: 대수 · 법인별 · 요청한 범위(corps — 승인 상자가 그 범위 그대로의 다음 단계를 다시 읽는다) · 확인 필요 · 까닭 · 시한 · 표지(digest — 승인 · 취소가 함께 보낸다. 승인이 끝나면 싣지 않는다) · 승인 뒤 이어 하면서 나누기를 켠 사람과 시각(splitOn*). 앞 판이 적은 요청에 없는 칸은 null(0 으로 지어내지 않는다). */
export function approvalOf(op) {
  const a = op.approvals;
  if (!a) return null;
  const count = (v) => (Number.isInteger(v) ? v : null);
  return {
    wave: a.wave, count: count(a.count), corps: Array.isArray(a.corps) ? a.corps : [], byCorp: Array.isArray(a.byCorp) ? a.byCorp : [], attention: count(a.attention), ackAttention: a.ackAttention === true, why: a.why || '', whyText: approvalWhyText(a),
    requestedBy: a.requestedBy || '', requestedAt: a.requestedAt ?? null, expiresAt: a.requestedAt + APPROVAL_TTL_MS, expired: !a.approvedBy && !approvalPending(a), ...(a.approvedBy ? {} : { digest: a.digest || '' }),
    approvedBy: a.approvedBy || '', approvedAt: a.approvedAt ?? null, splitOnBy: a.splitOnBy || '', splitOnAt: a.splitOnAt ?? null,
  };
}
