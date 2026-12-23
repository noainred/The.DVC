/**
 * svctree/links.js — 서비스 트리의 **스토리지 · 네트워크 이음 계산**(순수 · 설계 docs/design/svc-inventory-vcenter-tree/README.md 14 · 15절).
 *
 * 무엇을 하나: 호스트 · 물리 서버 하나하나가 어느 장비에 이어졌는지(이음 표)를 만들고, 고른 대상(폴더 · vCenter · 법인 · 서비스)의 장비 줄 · 수를 그 표에서 뽑는다.
 *   자료를 읽는 일(등록부 · 스냅샷 · CVP DB · 권한 · 기억)은 routes/api/svcTreeLinks.js 가 한다. 여기에는 DB · 파일 · 시계가 없다.
 *
 * 판정은 있던 것 하나씩만 쓴다(복제 금지): 스토리지 · SAN 스위치 = sanswitch/attribution.js attributeHost · 포트 설명 = cvp/hostMatch.js matchUplinks.
 *
 * 장비 열쇠: `s:<스토리지 id>` · `w:<SAN 스위치 id>` · `a:<cvpId>/<장비 키>` · `x:<귀속 id>`(등록 안 된 어레이 — 스위치가 벤더 시리얼로 알려 준 것) · `h:<16진>`(손으로 적은 것).
 *
 * 규칙:
 *  · 스토리지: 한 호스트의 HBA 포트가 **그 스토리지 하나에만** 닿을 때만(confirmedPorts 만) 확정. 하나라도 후보가 여럿인 포트가 있으면 추정. 조닝만 된 것은 이어진 것이 아니다.
 *    대상 하나로 모을 때는 이어진 호스트가 **모두** 확정일 때만 확정이다.
 *  · 네트워크: 직접 맞춘 포트(확정) > HBA WWN 로그인(확정) > 포트 설명에 서버 이름(후보). 한 장비가 둘 다 가지면 확정.
 *  · 못 읽음 · 권한 없음 · 0 을 가른다: 까닭이 있으면 issue, 이음을 알 수 없는 호스트는 unk, 그 밖만 0.
 */
import { attributeHost } from '../sanswitch/attribution.js';
import { hostMatchTerms, matchUplinks, macsInDesc } from '../cvp/hostMatch.js';
import { isWholeAddress, maskedAddressName, maskedIdToken } from '../auth/addressMask.js';
import { maskKeyString } from '../cvp/keyMask.js';
import { hasMac } from '../util/macShape.js';
import { numOrNull } from '../util/numOrNull.js';
import { unreadVcenterReasons } from '../metrics/unreadVcenters.js';

const t = (v) => (v == null ? '' : String(v).trim());
const lc = (v) => t(v).toLowerCase();

export const KIND_SAN = 'SAN 스위치';
export const KIND_ARISTA = 'Arista 스위치';
export const KIND_ARISTA_LAYER = Object.freeze({ leaf: 'Arista 리프 스위치', spine: 'Arista 스파인 스위치' });

export const storageKeyOf = (id) => `s:${id}`;
export const sanKeyOf = (id) => `w:${id}`;
export const cvpKeyOf = (cvpId, key) => `a:${cvpId}/${key}`;
/** 열쇠가 스토리지 쪽인가 네트워크 쪽인가. 손으로 적은 것(h:)은 적힌 g 로만 안다 — 모르면 ''. */
export const sideOf = (key) => { const k = t(key).slice(0, 2); return k === 's:' || k === 'x:' ? 'st' : k === 'w:' || k === 'a:' ? 'net' : ''; };

// ───────── 밖으로 나가는 id · 되받기 ─────────
/** 비관리자에게 그대로 보일 수 없는 열쇠인가 — 장비 키가 시스템 MAC 이거나(cvp/keyMask.js 규칙) 통째로 주소이거나(일련번호 · MAC 이 없는 장비는 hostname 이 키다), 어레이 이름이 통째로 주소. */
const hiddenKey = (key) => { const s = t(key); return hasMac(s) || (s.startsWith('x:') && isWholeAddress(s.slice(2).replace(/^key:/, ''))) || (s.startsWith('a:') && isWholeAddress(s.slice(s.indexOf('/') + 1))); };
/** 응답에 싣는 장비 id. 관리자 판본은 열쇠 그대로, 비관리자 판본은 MAC · 주소가 든 열쇠만 불투명 토큰(앞 두 글자는 남긴다 — 종류는 비밀이 아니다). */
export function gearPub(key, admin) {
  const s = t(key);
  if (admin || !s || !hiddenKey(s)) return s;
  return `${s.slice(0, 2)}${maskedIdToken(s)}`;
}
/**
 * 되받은 id → 열쇠. candidates = **이 계정이 볼 수 있는** 장비 열쇠(items 의 열쇠 · 그 폴더에 넣어 둔 열쇠)뿐이다 — 그 밖은 ''.
 * 비관리자가 가려야 할 열쇠의 원문을 보내면 받지 않는다(맞으면 되고 틀리면 안 되는 것이 곧 MAC 맞혀 보기가 된다).
 */
export function gearResolver(admin, candidates) {
  const by = new Map();
  for (const k of candidates || []) { const s = t(k); if (s) by.set(gearPub(s, admin), s); }
  return (v) => (typeof v === 'string' ? by.get(v.trim()) || '' : '');
}
/** 저장소에 적힌 이름 · 어레이 이름을 이 계정에 보일 글자로 — 비관리자에게 통째로 주소인 이름 · MAC 을 보이지 않는다. addr = 넣을 때 접속 주소와 같던 이름(호스트 이름 꼴이라 글자로는 알 수 없다). */
export function gearName(name, admin, addr = false) {
  const s = t(name);
  if (admin || !s) return s;
  return addr || isWholeAddress(s) ? maskedAddressName(s) : maskKeyString(s, 'text');
}

/**
 * 손으로 적은 장비(h:)의 이름 — 가려야 하는 이름의 표는 **이름이 아니라 열쇠**(무작위 값)로 만든다.
 *   이름으로 만들면 주소를 하나씩 적어 넣어 보고 돌아온 표를 다른 화면의 가린 표와 견줘 원래 주소를 맞힐 수 있다(이름 칸은 쓰기 계정이 마음대로 적는 칸이다).
 */
export function handName(key, name, admin) { const s = t(name); const shown = gearName(s, admin); return shown === s ? s : maskedAddressName(t(key)); }

// ───────── 이음 표 만들기 ─────────
/** 포트 설명에서 찾을 단서가 되는 호스트(이름이 통째로 주소인 것은 cvp/hostMatch.js hostMatchTerms 가 주소 전체로 찾는다). */
export const hostSubject = (h) => ({ name: t(h?.name), aliases: [], nics: Array.isArray(h?.nics) ? h.nics : [] });
/** 물리 서버의 단서 — 이름 · 서비스 태그 · OS 접속 주소(routes/api/bmUsage.js bmPortsView 와 같은 셋). */
export const bmSubject = (m, osHost = '') => ({ name: t(m?.name), aliases: [t(m?.serviceTag), t(osHost)].filter(Boolean), nics: [] });

const SEP = /[^a-z0-9]+/;   // cvp/hostMatch.js 의 낱말 나누기와 같다(다르면 후보가 빠진다 — 시험이 전수 대조와 견준다)
const DESC_MAX = 1024;      // cvp/hostMatch.js tokensOf 와 같은 상한
/**
 * 이름 · MAC → 서버 색인. 포트마다 모든 서버의 이름을 대보면 (서버 4,000 × 포트 5만) 2억 번이라, 설명의 **잇달은 낱말**이 어떤 이름과 똑같은지로 후보를 먼저 좁힌다.
 * 후보를 맞다고 하는 것은 matchUplinks 하나다(앞뒤에 붙은 글자 규칙 등).
 * @param {Array<{ subject:{name,aliases,nics} }>} list
 */
export function nameIndex(list) {
  const names = new Map(); const first = new Map(); const macs = new Map();
  const put = (m, k, x) => { const l = m.get(k); if (!l) m.set(k, [x]); else if (l[l.length - 1] !== x) l.push(x); };
  for (const x of list || []) {
    const terms = hostMatchTerms(x.subject);
    for (const n of terms.names) {
      const p = n.split(SEP).filter(Boolean); if (!p.length) continue;
      put(names, p.join(' '), x);
      let lens = first.get(p[0]); if (!lens) first.set(p[0], lens = new Set()); lens.add(p.length);
    }
    for (const m of terms.macs) put(macs, m, x);
  }
  return { names, first, macs };
}
/** 포트 하나의 설명이 가리킬 수 있는 서버들(후보 — 아직 맞은 것이 아니다). */
export function portCandidates(ix, desc) {
  const s = t(desc); if (!s) return [];
  const out = new Set();
  const tk = s.toLowerCase().slice(0, DESC_MAX).split(SEP).filter(Boolean);
  for (let i = 0; i < tk.length; i++) {
    const lens = ix.first.get(tk[i]); if (!lens) continue;
    for (const n of lens) { if (i + n > tk.length) continue; const l = ix.names.get(n === 1 ? tk[i] : tk.slice(i, i + n).join(' ')); if (l) for (const x of l) out.add(x); }
  }
  if (ix.macs.size) for (const m of macsInDesc(s)) { const l = ix.macs.get(m); if (l) for (const x of l) out.add(x); }
  return [...out];
}
/**
 * 포트 설명 → 서버의 네트워크 이음(후보). 서버마다 x.desc(장비 열쇠 집합)에 더한다.
 * @param okOf (서버, 포트) → 그 서버가 이 CVP 의 포트를 볼 수 있는가(법인 규칙 — 호출자가 정한다)
 */
export function* descSteps(ix, ports, okOf) {
  let n = 0;
  for (const p of ports || []) {
    if ((++n & 63) === 0) yield;
    if (!p?.desc) continue;
    const key = cvpKeyOf(p.cvpId, p.key);
    for (const x of portCandidates(ix, p.desc)) {
      if (x.desc.has(key) || !okOf(x, p)) continue;
      if (matchUplinks([p], x.subject).uplinks.length) x.desc.add(key);
    }
  }
}

const FC_TYPE = /fibre|fcoe/i;
/**
 * 호스트 하나의 스토리지 · SAN 스위치 이음.
 * state: 'ok'(스토리지를 찾음) · 'none'(보았는데 이어진 스토리지가 없음 — 조닝만 · zone 에 타깃 없음) · 'nofc'(HBA 를 읽었는데 FC 가 없음) ·
 *   'unk'(알 수 없음 — HBA 를 못 읽음 · 어느 스위치에서도 안 보임 · 스위치가 조닝을 주지 않음 · 타깃이 무엇인지 모름).
 *   ⚠ 'nofc' 는 **SAN 으로** 이어진 것이 없다는 뜻이다 — iSCSI · NFS 로 쓰는 스토리지는 이 자료로 알 수 없다(tally 가 noFc 로 따로 세고, 찾은 것이 0 이면 '없음' 이 아니라 모름이다).
 * @returns {{ st: Array<[string, boolean]>, sw: string[], names: Array<[string,string]>, state: string, login: boolean }}
 */
export function sanLinksOf(host, fabrics, storageOf) {
  const none = (state) => ({ st: [], sw: [], names: [], state, login: false });
  const list = Array.isArray(host?.hbas) ? host.hbas : [];
  if (!list.length) return none('unk');   // SOAP 은 로컬 어댑터까지 준다 — 비었으면 ‘없음’ 이 아니라 못 읽은 것이다(REST 폴백에는 칸 자체가 없다)
  const fc = list.filter((h) => h && (t(h.wwn) || FC_TYPE.test(String(h.type || ''))));
  if (!fc.length) return none('nofc');
  const r = attributeHost(host, fabrics, { storageOf });
  const sw = [...new Set(r.hbas.filter((x) => x.status === 'logged-in' && x.switch?.deviceId).map((x) => sanKeyOf(x.switch.deviceId)))];
  const st = []; const names = []; let dim = false;   // dim = 이어진 타깃이 있는데 무엇인지 모름
  for (const s of r.storages) {
    const weak = s.estimatedPorts.length + s.measuredPorts.length + s.unsplitPorts.length;
    if (!s.confirmedPorts.length && !weak) continue;   // 조닝만
    if (s.registered) st.push([storageKeyOf(s.registered.id), !weak]);
    else if (s.kind === 'array') { const k = `x:${s.id}`; st.push([k, !weak]); names.push([k, s.name]); }
    else dim = true;
  }
  if (st.length) return { st, sw, names, state: 'ok', login: sw.length > 0 };
  const byId = new Map(fabrics.map((f) => [f.deviceId, f]));
  const blind = r.hbas.some((x) => x.status === 'logged-in' && !(byId.get(x.switch?.deviceId)?.zoneCount > 0));   // 로그인한 스위치의 조닝을 못 봤다
  const seen = sw.length > 0 || r.hbas.some((x) => x.status === 'zoned-only');
  return { st, sw, names, state: !seen || dim || blind ? 'unk' : 'none', login: sw.length > 0 };
}
/**
 * 호스트 전체의 SAN 이음. subs = [{ host, san:null, corp }] — x.san 을 채우고 등록 안 된 어레이의 이름을 names(Map)에 모은다.
 * @param ctxOf (법인 id) → { fabrics, storageOf } | null(아무것도 볼 수 없음)
 */
export function* sanSteps(subs, ctxOf, names) {
  for (const x of subs) {
    yield;
    const c = ctxOf(x.corp);
    x.san = c ? sanLinksOf(x.host, c.fabrics, c.storageOf) : { st: [], sw: [], names: [], state: 'unk', login: false };
    for (const [k, n] of x.san.names) if (!names.has(k)) names.set(k, n);
  }
}

// ───────── 표에서 뽑기 ─────────
const EMPTY = Object.freeze([]);
/** 까닭 묶음 — [글] → { reason } | null (하나면 글, 여럿이면 배열). */
export const issueOf = (list) => { const l = [...new Set((list || []).filter(Boolean))]; return l.length ? { reason: l.length === 1 ? l[0] : l } : null; };
/**
 * 이 계정에게 자동 이음을 계산해 줄 수 없는 까닭 — 표(읽지 못함 · 권한)와 목록(권한 · 등록부)의 까닭을 합친다.
 * 스토리지 이음은 SAN 스위치의 자료로 계산하므로 두 도구 중 하나라도 막히면 알 수 없다.
 */
export function linkIssues(table, catalog) {
  const a = table?.issues || {}; const b = catalog?.issues || {};
  const st = [a.st, b.st, a.san, b.san]; const san = [a.san, b.san]; const cvp = [a.cvp, b.cvp];
  return { st: issueOf(st), net: issueOf([...san, ...cvp, a.port]), noSt: st.some(Boolean), noSan: san.some(Boolean), noCvp: cvp.some(Boolean) };
}
/**
 * 대상 하나의 이음 합계. 줄 · 수 · 근거가 모두 이것 하나에서 나온다(따로 세지 않는다).
 * catalog 를 주면 거기 없는 장비(권한 · 범위 · 지워진 등록)는 **줄에도 수에도 넣지 않는다**(등록 안 된 어레이 x: 는 목록에 없는 것이 정상이라 남긴다).
 * st: Map<열쇠, { hosts, weak }> · net: Map<열쇠, { hosts, bms, port, wwn }>
 */
export function tally({ table, catalog = null, devs }) {
  const is = linkIssues(table, catalog); const items = catalog?.items || null;
  const hosts = new Set(); const bms = new Set(); let noHost = 0;
  for (const x of devs || []) { const d = x?.d; if (!d) continue; if (d.kind === 'bm') bms.add(d.key); else if (d.hostKey) hosts.add(d.hostKey); else noHost += 1; }   // 올라간 호스트를 모르는 VM(REST 폴백 · 호스트를 볼 수 없는 계정) — 말없이 빼면 '이어진 것이 없음' 이 된다
  const st = new Map(); const net = new Map(); let unkSt = 0; let unkNet = 0; let unkBm = 0; let noFc = 0;
  const has = (k) => !items || items.has(k);
  const netRow = (k) => { let r = net.get(k); if (!r) net.set(k, r = { hosts: 0, bms: 0, port: false, wwn: false }); return r; };
  for (const hk of hosts) {
    const h = table?.hosts?.get(hk) || null; let nearSt = false; let nearNet = false;
    if (!is.noSt) {
      for (const [k, sure] of h?.st || EMPTY) {
        if (!k.startsWith('x:') && !has(k)) continue;
        const r = st.get(k) || { hosts: 0, weak: false }; r.hosts += 1; if (!sure) r.weak = true; st.set(k, r); nearSt = true;
      }
      if (!nearSt && h?.state === 'nofc') noFc += 1; else if (!nearSt && h?.state !== 'none') unkSt += 1;   // 'ok' 인데 줄이 없으면 목록에 없는 장비뿐이다 — 있다고도 없다고도 하지 않는다
    }
    if (!is.noSan) for (const k of h?.sw || EMPTY) if (has(k)) { const r = netRow(k); r.hosts += 1; r.wwn = true; nearNet = true; }
    if (!is.noCvp) for (const k of h?.ar || EMPTY) if (has(k)) { netRow(k).hosts += 1; nearNet = true; }
    if (!nearNet) unkNet += 1;
  }
  for (const key of bms) {
    const b = table?.bms?.get(key) || null; let near = false;
    if (!is.noCvp) {
      const port = b?.port || EMPTY; const desc = b?.desc || EMPTY;
      for (const k of port) if (has(k)) { const r = netRow(k); r.bms += 1; r.port = true; near = true; }
      for (const k of desc) if (!port.includes(k) && has(k)) { netRow(k).bms += 1; near = true; }
    }
    if (!near) unkBm += 1;
  }
  return { is, st, net, unkSt, unkNet, unkBm, noFc, noHost, bms: bms.size, hosts: hosts.size };
}
const stHow = (r) => (r.weak ? { how: 'guess', why: 'many' } : { how: 'sure', why: 'one' });
const netHow = (r) => (r.port ? { how: 'sure', why: 'port' } : r.wwn ? { how: 'sure', why: 'wwn' } : { how: 'guess', why: 'desc' });

/** 직접 넣은 것 가운데 이 계정에 알릴 것(범위 밖에 있는 것이 확실한 장비는 줄도 수도 알리지 않는다). */
const gearsFor = (gears, catalog, side) => {
  const seen = new Set(); const out = [];
  for (const g of gears || []) {
    const key = t(g?.key); if (!key || seen.has(key) || catalog?.out?.has?.(key)) continue;
    if ((sideOf(key) || t(g.hand?.g) || t(g.g)) !== side) continue;
    seen.add(key); out.push(g);
  }
  return out;
};
const RANK = { sure: 0, guess: 1, hand: 2 };
const cmp = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' }).compare;
/** 순서 — 근거(확정 → 추정/후보 → 직접 넣음) · 이어진 서버 많은 순 · **보이는** 이름 · 보이는 id. 가린 원문의 순서가 드러나지 않게 원문으로는 견주지 않는다. */
const byRank = (a, b) => RANK[a.how] - RANK[b.how] || ((b.hosts || 0) + (b.bms || 0)) - ((a.hosts || 0) + (a.bms || 0)) || cmp(a.n, b.n) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function sideRows({ side, auto, howOf, table, catalog, gears, admin }) {
  const rows = []; const put = gearsFor(gears, catalog, side); const byKey = new Map(put.map((g) => [t(g.key), g]));
  const cols = (it) => (side === 'st' ? { model: it?.model || '' } : { kind: it?.kind || '' });
  for (const [key, r] of auto) {
    const it = catalog?.items?.get(key) || null; const g = byKey.get(key); byKey.delete(key);
    rows.push({ id: gearPub(key, admin), n: it ? it.name : gearName(table?.names?.get(key) || key.slice(2), admin), ...cols(it), hosts: r.hosts, ...(side === 'net' ? { bms: r.bms } : {}), ...howOf(r),
      ...(g ? { put: true } : {}), ...(it?.link ? { link: it.link } : {}) });
  }
  for (const [key, g] of byKey) {
    const base = { id: gearPub(key, admin), hosts: null, ...(side === 'net' ? { bms: null } : {}), how: 'hand', why: null };
    if (g.hand) {
      const h = g.hand; const memo = t(h.memo);
      const model = t(h.model); const kind = t(h.kind);
      rows.push({ ...base, n: handName(key, h.name || g.name, admin), ...(side === 'st' ? { model, ...(kind ? { kind } : {}) } : { kind, ...(model ? { model } : {}) }), hand: true, ...(memo ? { memo } : {}) }); continue;
    }
    const it = catalog?.items?.get(key);
    if (it) { rows.push({ ...base, n: it.name, ...cols(it), ...(it.link ? { link: it.link } : {}) }); continue; }
    const src = key.startsWith('s:') ? 'st' : key.startsWith('w:') ? 'san' : 'cvp';
    rows.push({ ...base, n: gearName(g.name, admin, g.addr === true) || '(이름 없는 장비)', ...cols(null), gone: key.startsWith('h:') || catalog?.sure?.[src] === true ? 'sure' : 'maybe' });   // 손으로 적은 것의 내용은 이 저장소에만 있다 — 없으면 없는 것이다
  }
  rows.sort(byRank);
  const of = (h) => rows.reduce((a, r) => a + (r.how === h ? 1 : 0), 0);
  return { n: rows.length, sure: of('sure'), guess: of('guess'), hand: of('hand'), rows };
}

// 데이터스토어 색인 — 스냅샷 하나에 한 번(같은 스냅샷을 여러 대상이 본다)
const _ds = new WeakMap();
function dsIndex(snap) {
  if (!snap || typeof snap !== 'object') return new Map();
  let m = _ds.get(snap); if (m) return m;
  m = new Map();
  for (const d of Array.isArray(snap.datastores) ? snap.datastores : []) { const k = `${t(d?.vcenterId)}|${t(d?.name)}`; const l = m.get(k); if (l) l.push(d); else m.set(k, [d]); }
  _ds.set(snap, m); return m;
}
/**
 * 이 대상의 VM 이 쓰는 데이터스토어. 디스크 구성을 못 읽은 VM(d.ds 가 배열이 아님)은 noCfg 로 따로 센다.
 * 수집이 멈춘 vCenter(점검중 · 수집 실패 · 엣지 보고 끊김 — 공용 판정 unreadVcenterReasons)의 사용률 · 접근 불가 표시는 지금 값이 아니라 비운다(용량은 마지막으로 읽은 구성값으로 둔다).
 * 이름은 데이터센터마다 겹칠 수 있다(vSphere 는 데이터센터 안에서만 이름이 하나다) — 같은 vCenter 에 같은 이름이 둘 이상이면 어느 것인지 몰라 용량 · 사용률을 비운다.
 */
export function dsRows({ devs, snap }) {
  const by = new Map(); let vms = 0; let noCfg = 0; const vcs = new Set();
  for (const x of devs || []) {
    const d = x?.d; if (!d || d.kind === 'bm') continue;
    vms += 1; if (!Array.isArray(d.ds)) { noCfg += 1; continue; }
    for (const n of new Set(d.ds.map(t).filter(Boolean))) { const k = `${d.vc}|${n}`; const r = by.get(k); if (r) r.vms += 1; else { by.set(k, { vc: d.vc, n, vms: 1 }); vcs.add(d.vc); } }
  }
  const old = unreadVcenterReasons(snap); const ix = dsIndex(snap); const vcName = new Map((Array.isArray(snap?.vcenters) ? snap.vcenters : []).map((v) => [t(v?.id), t(v?.name) || t(v?.id)]));
  const rows = [...by].map(([k, r]) => {
    const l = ix.get(k) || EMPTY; const one = l.length === 1 ? l[0] : null; const cap = one ? numOrNull(one.capacityGB) : null; const now = !old.has(r.vc); const pct = one && now ? numOrNull(one.usagePct) : null;
    return { id: one ? t(one.id) || k : k, n: r.n, type: one ? t(one.type) : [...new Set(l.map((d) => t(d.type)))].join(' · '), vms: r.vms, cap: cap != null && cap > 0 ? cap : null, pct,
      ...(vcs.size > 1 ? { at: vcName.get(r.vc) || r.vc } : {}), ...(one && now && one.accessible === false ? { down: true } : {}) };
  });
  rows.sort((a, b) => b.vms - a.vms || cmp(a.n, b.n) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { n: rows.length, rows, vms, noCfg };
}

/**
 * 한 대상의 스토리지 · 데이터스토어 · 네트워크 줄(계약 4절).
 * @param {{ table, catalog, devs, gears, snap, admin:boolean, dsIssue?:string|null }} o
 */
export function linksView({ table, catalog, devs, gears = [], snap, admin = false, dsIssue = null }) {
  const x = tally({ table, catalog, devs });
  const st = sideRows({ side: 'st', auto: x.st, howOf: stHow, table, catalog, gears, admin });
  const net = sideRows({ side: 'net', auto: x.net, howOf: netHow, table, catalog, gears, admin });
  return {
    st: { ...st, ...(x.is.st ? { issue: x.is.st } : { ...(x.unkSt ? { unk: x.unkSt } : {}), ...(x.noFc ? { noFc: x.noFc } : {}), ...(x.noHost ? { noHost: x.noHost } : {}), ...(x.bms ? { unkBm: x.bms } : {}) }) },
    ds: dsIssue ? { n: null, rows: [], vms: null, noCfg: null, issue: { reason: dsIssue } } : dsRows({ devs, snap }),
    net: { ...net, ...(x.is.net ? { issue: x.is.net } : {}), ...(x.is.noSan && x.is.noCvp ? {} : { ...(x.unkNet ? { unk: x.unkNet } : {}), ...(x.noHost ? { noHost: x.noHost } : {}), ...(!x.is.noCvp && x.unkBm ? { unkBm: x.unkBm } : {}) }) },
  };
}
/** 같은 판정의 수만 — linksView 의 st.n · net.n 과 늘 같다(시험이 견준다). unkSt · unkNet = 이음을 알 수 없는 호스트 · 물리 서버 · VM 의 수(linksView 의 unk + noFc + noHost + unkBm) — 이것이 있으면 0 은 '없음' 이 아니라 모름이다. */
export function countsView({ table, catalog, devs, gears = [] }) {
  const x = tally({ table, catalog, devs });
  const plus = (auto, side) => auto.size + gearsFor(gears, catalog, side).reduce((a, g) => a + (auto.has(t(g.key)) ? 0 : 1), 0);
  return { st: plus(x.st, 'st'), net: plus(x.net, 'net'), unkSt: x.is.st ? 0 : x.unkSt + x.noFc + x.noHost + x.bms, unkNet: x.is.noSan && x.is.noCvp ? 0 : x.unkNet + x.noHost + (x.is.noCvp ? 0 : x.unkBm) };
}
/** 장비 → 이 대상에 이어진 근거(넣기 창의 ‘이 폴더에 이어진 근거’). 열쇠는 가리기 전 열쇠다 — 밖으로 내보낼 때 gearPub 을 거친다. */
export function basisView({ table, catalog = null, devs }) {
  const x = tally({ table, catalog, devs }); const out = new Map();
  for (const [k, r] of x.st) out.set(k, stHow(r));
  for (const [k, r] of x.net) out.set(k, netHow(r));
  return out;
}
