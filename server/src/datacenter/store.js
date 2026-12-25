/**
 * DataCenter(법인) 레지스트리 — vCenter의 '상위 개념'.
 *
 * 데이터 모델: 법인 = DataCenter, vCenter는 DataCenter에 속한다. 한 DataCenter는 0개 이상의
 * vCenter를 갖고, 그 안의 '물리 서버'는 iDRAC 스캔으로 수집한다(향후 독립 DB). 여기서는
 *   - DataCenter '종류'(목록)를 설정에서 사전 정의하고,
 *   - 각 vCenter를 어느 DataCenter에 둘지(assign) 저장한다.
 *
 * CONFIG_DIR/datacenters.json 에 보관: { datacenters: [{id,name,region,note}], assign: { vcenterId: datacenterId }, deleted, order,
 *   siteAssign: { vcenterId: rackSiteId }(결정 D4), deviceSiteAssign: { '<종류>:<장비 id>': rackSiteId }(결정 D4 2단계) }.
 * 무결성: 디스크 쓰기 성공 후에만 캐시 갱신, (mtime,size) 토큰으로 외부 변경 자동 무효화.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeJsonFileLoader } from '../util/jsonFileLoad.js';   // 결정(56~75 남긴 것) 73 ①
import { resolvePickedDc } from '../collector/datacenterMatch.js'; // v2.986(반증 D3): 법인 id 고르기 규칙 하나(순수 · 의존 없음)

const FILE = path.join(config.configDir, 'datacenters.json');
const norm = (s) => String(s || '').trim();
const idOf = (s) => norm(s).toLowerCase();

let cache = null;
let cacheTok = '';

function fileTok() {
  try { const st = fs.statSync(FILE); return `${st.mtimeMs}:${st.size}`; } catch { return ''; }
}

/*
 * 결정(56~75 남긴 것) 73 ①(73회차 남긴 것): 로드 catch 가 읽기 오류(EACCES · EIO · EMFILE)도 손상으로 보고 원본을 .corrupt 로 옮긴 뒤 빈 등록부로 돌았다 —
 *   다음 법인 추가 · 할당 · 수집 서버 백필(ensureDatacenter) 한 번이 한두 건만 든 파일을 썼다. 이제 공용 로더: 읽기 오류는 원본을 두고 캐시하지 않으며
 *   (30초 간격 재읽기) · 손상은 보존 + 서비스 점검 등재 · 오류 중 쓰기는 전부 거절(settings-unreadable — 라우트 409 · 백필은 조용히 건너뜀).
 */
// 24회차 R24S-2(재현 · 그 전부터): vCenter → 법인 할당은 **프로토타입 없는 사전**으로만 들고 내준다 — 보통 객체였을 때 엣지가 올린 vCenter id 가
//   'constructor' · '__proto__' · 'toString' 꼴이면 `assign[vc]` 가 Object 의 함수 · 객체를 돌려줘 '할당 있음' 으로 읽혔다(스캔 대역 법인을 건너뛰어 랙이
//   같은 대역의 서버를 '없음' 으로 단정). 소비처(50여 곳)의 `assign[vc]` 가 이 하나로 자기 키만 본다. 쓰기도 같은 사전으로(보통 객체에 '__proto__' 를 넣으면 조용히 버려진다).
const dict = (o) => { const d = Object.create(null); if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) d[k] = v; return d; };
const EMPTY = () => ({ datacenters: [], assign: dict(), deleted: [], order: [], siteAssign: dict(), deviceSiteAssign: dict() });
const _file = makeJsonFileLoader(() => FILE, { label: 'DataCenter(법인) 목록 · vCenter 할당(datacenters.json) — 확정하면 법인 목록 · 할당이 모두 비워집니다(수집 서버 법인은 다음 조회에서 다시 생김)', confirm: () => { atomicWriteFileSync(FILE, JSON.stringify(EMPTY(), null, 2)); cache = EMPTY(); cacheTok = fileTok(); _file.saved(); }, tag: 'datacenter' });
/** 등록부를 못 읽었으면 { reason, at, readError }, 아니면 null(GET /admin/datacenters 표지). */
export function datacentersLoadError() { loadRaw(); return _file.marker(); }
const refused = () => _file.refusal('DataCenter(법인) 목록 · 할당');

function loadRaw() {
  const t = fileTok();
  if (cache && t === cacheTok && !_file.recheckDue()) return cache;   // 결정 G2 반증 후속 ③: 오류 중에는 캐시를 믿지 않고 30초마다 다시 판정(보존본을 되돌리면 재시작 없이 풀린다)
  const r = _file.load();
  if (r.kind === 'read-error') { cache = null; return EMPTY(); }   // 73 ①: 캐시하지 않는다
  if (r.kind !== 'ok') { cache = EMPTY(); cacheTok = t; return cache; }
  {
    const p = r.value;
    cache = {
      datacenters: Array.isArray(p.datacenters) ? p.datacenters : [],
      assign: dict(p.assign),
      // 관리자가 명시적으로 삭제한 DataCenter id(tombstone). 수집서버 백필(ensureDatacenter)이
      // 삭제한 법인을 매 조회마다 되살리던 문제 방지 — 명시적 재등록(addDatacenter) 시 해제.
      deleted: Array.isArray(p.deleted) ? p.deleted : [],
      // 사용자가 지정한 표시 순서(id 배열). 모든 'DataCenter 선택' 콤보박스/목록에 적용.
      order: Array.isArray(p.order) ? p.order.map(String) : [],
      // 결정 D4(법인 · 데이터센터 단계 분리 — 2026-12-19): vCenter → 물리 데이터센터(랙 실장도 원장의 rack_site id). 법인(assign)과 별개 축이고
      //   **사이트의 법인이 그 vCenter 의 법인과 같을 때만** 유효하다(effectiveSiteOf — 법인을 바꾸면 이 칸은 지운다).
      siteAssign: dict(p.siteAssign),
      // 결정 D4 2단계(2026-12-19): 장비(스토리지 · SAN 스위치 · PDU) → 물리 데이터센터. 키는 '<종류>:<장비 id>'(deviceSiteKey).
      //   장비의 법인은 그 등록부의 datacenterId 다 — 사이트의 법인과 같을 때만 유효(effectiveDeviceSiteOf). 장비를 지우거나 법인을 바꾸면 '연결이 풀림'.
      deviceSiteAssign: dict(p.deviceSiteAssign),
    };
  }
  cacheTok = t;
  return cache;
}

function save(next) {
  const links = (c) => JSON.stringify([c.assign, c.datacenters.map((d) => d.id)]);
  const moved = !!cache && links(cache) !== links(next);
  atomicWriteFileSync(FILE, JSON.stringify(next, null, 2));
  cache = next;
  cacheTok = fileTok();
  if (moved) for (const fn of _onLinks) { try { fn(); } catch (e) { console.warn(`[datacenter] 법인 연결이 바뀐 것을 알리지 못했습니다(${String(e?.code || 'error').slice(0, 40)})`); } }
}
const _onLinks = new Set();
/** vCenter → 법인 연결이 바뀐(옮김 · 떼어 냄 · 법인 삭제) **저장이 끝난 뒤** 부를 것을 건다 — 승인할 때의 법인을 적어 두는 곳(OS 계정 등록부)이 되돌림으로 옛 승인을 살리지 않게. */
export function onCorpLinksChange(fn) { _onLinks.add(fn); return () => _onLinks.delete(fn); }

/** 저장된 표시 순서로 정렬(순서에 없는 것은 원래 순서 유지하며 뒤로). */
function applyOrder(list, order) {
  if (!order || !order.length) return list;
  const rank = new Map(order.map((id, i) => [id, i]));
  return list
    .map((x, i) => [x, i])
    .sort((a, b) => {
      const ra = rank.has(a[0].id) ? rank.get(a[0].id) : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b[0].id) ? rank.get(b[0].id) : Number.MAX_SAFE_INTEGER;
      return ra - rb || a[1] - b[1];
    })
    .map(([x]) => x);
}

/** DataCenter 목록(설정에서 정의한 종류) — 저장된 표시 순서 적용. */
export function listDatacenters() {
  const cur = loadRaw();
  return applyOrder(cur.datacenters.map((d) => ({ ...d })), cur.order);
}

/**
 * 도구 화면의 법인 선택 목록 — **id · 이름만**(표시 순서 그대로). 못 읽으면 빈 목록(예전 호출부의 try/catch 와 같다).
 *   보안 잔여 11-27 G7 반증 6회차 정정: 도구 조회 다섯(스토리지 · 증가량 · 사용량 · SAN 스위치 · PDU)이 법인 항목을 통째로(메모 포함)실어 operator · 데모 계정이
 *   관리자 화면에만 있는 메모(메일 · 주소)를 받았다 — 화면은 그 목록에서 id · name 만 쓴다. 메모 · 지역은 관리자 법인 화면(GET /api/admin/datacenters)에만.
 */
export function datacenterChoices() {
  try { return listDatacenters().map((d) => ({ id: d.id, name: d.name })); } catch { return []; }
}

/**
 * 보안 잔여 11-27 G7 — 관리자 법인 조회(/api/admin/datacenters · datacenter-order)의 **데모 계정 판본**(순수 — 라우트가 인벤토리 지역을 넘긴다).
 *   ① 허용 목록(id · name · region · note) — 등록부 파일에 손으로 넣은 다른 칸을 싣지 않는다(반증 7회차 S-3 — 예전 판은 `{ ...d, note: '' }`).
 *   ② 메모(note)는 비운다 — 관리자가 적는 자유 글자(메일 · 주소 · 반증 6회차 재현). 데모 법인을 가를 표지가 없어 데모 법인의 메모도 빈다.
 *   ③ 지역(region)도 관리자가 적는 글자(64자)라 **knownRegions(인벤토리 vCenter 지역 값 — operator 도 /vcenters 로 받는 값)에 있는 것만** 싣는다.
 *      데모 법인은 vCenter 지역을 그대로 쓰므로 데모 화면의 지역 표시는 남는다.
 * 뺀 수는 demoOnly · demoMasked.{notes, regions}(0 은 싣지 않음).
 * @param {object[]} list listDatacenters() · @param {Set<string>} knownRegions
 */
export function datacenterDemoView(list, knownRegions) {
  const known = knownRegions instanceof Set ? knownRegions : new Set();
  let notes = 0; let regions = 0;
  const datacenters = (Array.isArray(list) ? list : []).map((d) => {
    const raw = d?.region;
    const region = typeof raw === 'string' ? raw : '';
    // 재반증 7회차 nit(N-D): 손으로 고친 등록부의 비문자열 지역(수 · 객체)도 비운 것이므로 센다(빈 값 · 없음은 세지 않는다)
    const keepRegion = typeof raw === 'string' ? (!region || known.has(region)) : (raw === undefined || raw === null || raw === '');
    if (d?.note) notes += 1;
    if (!keepRegion) regions += 1;
    return { id: d?.id, name: d?.name, region: keepRegion ? region : '', note: '' };
  });
  const demoMasked = Object.fromEntries(Object.entries({ notes, regions }).filter(([, n]) => n > 0));
  return { datacenters, ...(Object.keys(demoMasked).length ? { demoOnly: true, demoMasked } : {}) };
}

/** 사용자가 지정한 표시 순서(id 배열). */
export function getDatacenterOrder() { return [...loadRaw().order]; }

/** 표시 순서 저장. 등록된 id만 유지(정리), 중복 제거. */
export function saveDatacenterOrder(ids) {
  const cur = loadRaw();
  { const no = refused(); if (no) return no; }   // 73 ①
  const valid = new Set(cur.datacenters.map((d) => d.id));
  const order = Array.isArray(ids)
    ? [...new Set(ids.map((x) => String(x).trim()).filter((id) => valid.has(id)))]
    : [];
  try { save({ ...cur, order }); } catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  return { ok: true, order };
}

/** vCenter → DataCenter 할당 맵 사본. */
export function getDatacenterAssign() {
  return dict(loadRaw().assign);
}

/** vCenterId의 소속 DataCenter id(없으면 ''). */
export function datacenterOfVcenter(vcenterId) {
  return loadRaw().assign[norm(vcenterId)] || '';
}

/**
 * 물리 서버가 속한 법인 — vCenter 를 정했고 그 vCenter 가 법인에 들어 있으면 그 법인, 아니면 서버 등록의 ‘법인’ 칸(`datacenterId` — 지금 목록에 있는 것만). 없으면 ''.
 *   키볼트의 구분 전체 계정(법인 × 구분)이 어느 서버에 걸리는가를 이 함수 하나로 정한다(접속 판정 · 화면 · 승인). vCenter 가 먼저인 까닭: 묶음(vCenter)이 법인 아래에 있다 — 둘이 다르면 묶음과 법인이 어긋난다.
 *   목록을 못 읽으면 '' 이므로 부르는 쪽이 `datacentersLoadError()` 로 ‘모름’ 과 가른다.
 */
export function datacenterOfServer(server) {
  const cur = loadRaw();
  return cur.assign[norm(server?.vcenterId)] || (norm(server?.datacenterId) ? resolvePickedDc(norm(server.datacenterId), cur.datacenters) || '' : '');
}

export function addDatacenter(body = {}) {
  const id = idOf(body.id);
  const name = norm(body.name);
  if (!id) return { ok: false, reason: 'id가 필요합니다.' };
  if (!/^[a-z0-9._-]{1,64}$/.test(id)) return { ok: false, reason: 'id는 영문/숫자/.-_ 1~64자만 가능합니다.' };
  if (!name) return { ok: false, reason: 'name(표시 이름)이 필요합니다.' };
  const cur = loadRaw();
  { const no = refused(); if (no) return no; }   // 73 ①
  if (cur.datacenters.some((d) => d.id === id)) return { ok: false, reason: `이미 존재하는 DataCenter: ${id}` };
  const entry = { id, name: name.slice(0, 128), region: norm(body.region).slice(0, 64), note: norm(body.note).slice(0, 256) };
  // 명시적 추가는 tombstone 해제(관리자가 다시 원함).
  try { save({ ...cur, datacenters: [...cur.datacenters, entry], deleted: (cur.deleted || []).filter((x) => x !== id) }); }
  catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  return { ok: true, datacenter: entry };
}

/** DataCenter가 없으면 생성(있으면 no-op). 수집 서버 등록/에이전트 배포 시 그 법인을 자동 등록해
 *  '스캔 대역 추가' 등 DataCenter 목록에 바로 뜨게 한다. id는 정규화(소문자), name 없으면 id 사용. */
export function ensureDatacenter(body = {}) {
  const id = idOf(body.id);
  if (!id || !/^[a-z0-9._-]{1,64}$/.test(id)) return { ok: false, reason: 'invalid id' };
  const cur = loadRaw();
  { const no = refused(); if (no) return no; }   // 73 ①: 수집 서버 백필도 읽지 못한 등록부 위에 쓰지 않는다
  if (cur.datacenters.some((d) => d.id === id)) return { ok: true, existed: true, datacenter: { id } };
  // 관리자가 삭제한 법인은 자동 재생성하지 않는다(백필로 부활 방지). 다시 원하면 명시적 등록.
  if ((cur.deleted || []).includes(id)) return { ok: true, skipped: 'deleted', datacenter: { id } };
  return addDatacenter({ id, name: norm(body.name) || id, region: body.region, note: body.note });
}

export function updateDatacenter(id, body = {}) {
  const cur = loadRaw();
  { const no = refused(); if (no) return no; }   // 73 ①
  const idx = cur.datacenters.findIndex((d) => d.id === id);
  if (idx === -1) return { ok: false, reason: `없는 DataCenter: ${id}` };
  const e = { ...cur.datacenters[idx] };
  if (body.name != null) e.name = norm(body.name).slice(0, 128);
  if (body.region != null) e.region = norm(body.region).slice(0, 64);
  if (body.note != null) e.note = norm(body.note).slice(0, 256);
  if (!e.name) return { ok: false, reason: 'name(표시 이름)이 필요합니다.' };
  try { save({ ...cur, datacenters: cur.datacenters.map((d, i) => (i === idx ? e : d)) }); }
  catch (err) { return { ok: false, reason: `저장 실패: ${err.message}` }; }
  return { ok: true, datacenter: e };
}

export function removeDatacenter(id) {
  const cur = loadRaw();
  { const no = refused(); if (no) return no; }   // 73 ①
  if (!cur.datacenters.some((d) => d.id === id)) return { ok: false, reason: `없는 DataCenter: ${id}` };
  // 이 DataCenter에 할당돼 있던 vCenter 매핑도 함께 정리(유령 매핑 방지).
  const assign = dict();
  for (const [vc, dc] of Object.entries(cur.assign)) if (dc !== id) assign[vc] = dc;
  // tombstone 기록 — 수집서버 백필(ensureDatacenter)이 삭제한 법인을 매 조회마다 되살리던
  // 문제 방지(예: WA-IRS 수집서버가 계속 존재해 삭제 직후 재생성되던 것).
  const deleted = Array.from(new Set([...(cur.deleted || []), idOf(id)]));
  const order = (cur.order || []).filter((x) => x !== id); // 삭제된 id는 순서에서도 제거
  const siteAssign = dict();
  for (const [vc, site] of Object.entries(cur.siteAssign || {})) if (assign[vc]) siteAssign[vc] = site;   // D4: 법인이 빠진 vCenter 의 데이터센터 연결도 함께 정리
  try { save({ datacenters: cur.datacenters.filter((d) => d.id !== id), assign, deleted, order, siteAssign, deviceSiteAssign: dict(cur.deviceSiteAssign) }); }
  catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  return { ok: true };
}

/** vCenter를 DataCenter에 할당/해제. datacenterId 빈값이면 해제. */
export function setVcenterDatacenter(vcenterId, datacenterId) {
  const vc = norm(vcenterId);
  if (!vc) return { ok: false, reason: 'vcenterId가 필요합니다.' };
  const dc = idOf(datacenterId);
  const cur = loadRaw();
  { const no = refused(); if (no) return no; }   // 73 ①
  if (dc && !cur.datacenters.some((d) => d.id === dc)) return { ok: false, reason: `없는 DataCenter: ${dc}` };
  const assign = dict(cur.assign);
  const siteAssign = dict(cur.siteAssign);
  if ((assign[vc] || '') !== dc) delete siteAssign[vc];   // D4: 법인이 바뀌면 옛 법인의 데이터센터 연결은 무효 — 지운다
  if (!dc) delete assign[vc]; else assign[vc] = dc;
  try { save({ ...cur, assign, siteAssign }); }
  catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  return { ok: true, vcenterId: vc, datacenterId: dc };
}

/** 여러 vCenter 할당을 한 번에(설정 페이지 일괄 저장용). entries: [[vcenterId, datacenterId], ...]. */
export function setVcenterDatacenterMany(entries = []) {
  const cur = loadRaw();
  { const no = refused(); if (no) return no; }   // 73 ①
  const valid = new Set(cur.datacenters.map((d) => d.id));
  const assign = dict(cur.assign);
  const siteAssign = dict(cur.siteAssign);
  let changed = 0;
  // v2.632 AX3-08: 원소 모양을 검사한다 — 비반복 객체를 `for (const [a, b] of …)` 로 구조분해하면 TypeError 로 500 이었다.
  //   [vcenterId, datacenterId] 배열과 {vcenterId, datacenterId} 객체를 받고, 그 밖의 모양·없는 DataCenter 는
  //   건너뛰되 개수를 밝힌다(malformed·unknownDatacenter — 조용한 제외 금지).
  let malformed = 0; let unknownDatacenter = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    let rawVc; let rawDc;
    if (Array.isArray(e) && e.length === 2) [rawVc, rawDc] = e;
    else if (e && typeof e === 'object' && !Array.isArray(e) && 'vcenterId' in e) { rawVc = e.vcenterId; rawDc = e.datacenterId; }
    else { malformed += 1; continue; }
    if ((typeof rawVc !== 'string' && typeof rawVc !== 'number') || (rawDc != null && typeof rawDc !== 'string' && typeof rawDc !== 'number')) { malformed += 1; continue; }
    const vc = norm(rawVc); if (!vc) { malformed += 1; continue; }
    // v2.986(반증 D3): 법인 id 는 실제 id 로(정확 일치 → 대소문자 무시 — collector/datacenterMatch.js resolvePickedDc 하나). 예전 idOf(소문자) 비교는
    //   손으로 고친 대문자 id 법인에 할당할 수 없어 '바뀐 것 없음(unknownDatacenter)' 이었다.
    const rawS = norm(rawDc);
    const dc = rawS ? (valid.has(rawS) ? rawS : resolvePickedDc(rawS, cur.datacenters)) : '';
    if (rawS && !dc) { unknownDatacenter += 1; continue; }
    if (!dc) { if (vc in assign) { delete assign[vc]; delete siteAssign[vc]; changed += 1; } }
    else if (assign[vc] !== dc) { assign[vc] = dc; delete siteAssign[vc]; changed += 1; }   // D4: 법인이 바뀌면 데이터센터 연결을 지운다
  }
  const extra = { ...(malformed ? { malformed } : {}), ...(unknownDatacenter ? { unknownDatacenter } : {}) };
  if (!changed) return { ok: true, changed: 0, ...extra };
  try { save({ ...cur, assign, siteAssign }); }
  catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  return { ok: true, changed, ...extra };
}

/**
 * 결정 D4: vCenter 의 물리 데이터센터(랙 실장도 원장 rack_site) — 판정은 이 함수 하나(순수).
 *   저장된 사이트가 있고, 그 사이트가 아직 있고(siteCorp 에 있음), 사이트의 법인이 vCenter 의 법인과 같을 때만 그 id. 아니면 ''.
 * @param {string} vcenterId
 * @param {Record<string,string>} assign vCenter → 법인
 * @param {Record<string,string>} siteAssign vCenter → 사이트
 * @param {Map<string,string>} siteCorp 사이트 → 법인(랙 원장)
 */
export function effectiveSiteOf(vcenterId, assign, siteAssign, siteCorp) {
  const vc = norm(vcenterId);
  const site = siteAssign && Object.prototype.hasOwnProperty.call(siteAssign, vc) ? String(siteAssign[vc] || '') : '';
  if (!site || !(siteCorp instanceof Map) || !siteCorp.has(site)) return '';
  const corp = assign && Object.prototype.hasOwnProperty.call(assign, vc) ? String(assign[vc] || '') : '';
  return corp && sameCorp(siteCorp.get(site), corp) ? site : '';
}
/** 법인 id 비교 — 손으로 고친 대문자 id · 옛 소문자 할당이 섞여도 같은 법인(반증 6 · resolvePickedDc 와 같은 '대소문자 무시' 기준). */
export function sameCorp(a, b) { return !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase(); }

/** vCenter → 데이터센터(사이트) 저장값 사본(유효성은 effectiveSiteOf 로 따로 본다). */
export function getVcenterSiteAssign() {
  return dict(loadRaw().siteAssign);
}

/**
 * vCenter → 데이터센터(사이트) 일괄 저장. entries: {vcenterId, siteId}(빈 siteId = 해제).
 *   사이트는 **있는 것**이고 **그 vCenter 의 법인 사이트**여야 한다 — 아니면 건너뛰고 개수를 밝힌다(조용한 제외 금지).
 * @param {Array<{vcenterId:string, siteId:string}>} entries
 * @param {Map<string,string>} siteCorp 사이트 → 법인(랙 원장에서 읽어 부르는 쪽이 넘긴다)
 */
export function setVcenterSiteMany(entries = [], siteCorp = new Map()) {
  const cur = loadRaw();
  { const no = refused(); if (no) return no; }
  const siteAssign = dict(cur.siteAssign);
  let changed = 0; let malformed = 0; let unknownSite = 0; let noCorp = 0; let corpMismatch = 0;
  const applied = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.vcenterId !== 'string' || (e.siteId != null && typeof e.siteId !== 'string')) { malformed += 1; continue; }
    const vc = norm(e.vcenterId); const site = norm(e.siteId);
    if (!vc || vc.length > 256 || site.length > 64) { malformed += 1; continue; }
    if (!site) { if (vc in siteAssign) { delete siteAssign[vc]; changed += 1; applied.push([vc, '']); } continue; }
    if (!siteCorp.has(site)) { unknownSite += 1; continue; }
    const corp = cur.assign[vc] || '';
    if (!corp) { noCorp += 1; continue; }
    if (!sameCorp(siteCorp.get(site), corp)) { corpMismatch += 1; continue; }
    if (siteAssign[vc] !== site) { siteAssign[vc] = site; changed += 1; applied.push([vc, site]); }
  }
  const extra = { ...(malformed ? { malformed } : {}), ...(unknownSite ? { unknownSite } : {}), ...(noCorp ? { noCorp } : {}), ...(corpMismatch ? { corpMismatch } : {}) };
  if (!changed) return { ok: true, changed: 0, ...extra };
  try { save({ ...cur, siteAssign }); }
  catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  return { ok: true, changed, applied, ...extra };
}

/** v3.127 idracrange = iDRAC 스캔 대역(결정 I3 — 대역마다 중앙이 정한다). 결정 D4 2단계: 장비 → 데이터센터 연결의 종류(등록부에 법인 칸 datacenterId 가 있는 물리 장비). 키 · 화면이 함께 쓴다. */
export const DEVICE_SITE_KINDS = Object.freeze(['storage', 'sanswitch', 'pdu', 'idracrange']);
/** 저장 키 '<종류>:<id>' — 종류가 틀리거나 id 가 비면 ''. */
export function deviceSiteKey(kind, id) {
  const k = String(kind ?? ''); const i = norm(id);
  return DEVICE_SITE_KINDS.includes(k) && i && i.length <= 120 ? `${k}:${i}` : '';
}
/**
 * 장비의 물리 데이터센터 — 판정은 이 함수 하나(순수 · effectiveSiteOf 와 같은 규칙).
 *   저장된 사이트가 있고, 아직 있고, 사이트의 법인이 장비의 법인(등록부 datacenterId)과 같을 때만 그 id.
 * @param {string} key deviceSiteKey
 * @param {string} deviceCorp 장비의 법인(등록부 datacenterId)
 * @param {Record<string,string>} deviceSiteAssign 저장값
 * @param {Map<string,string>} siteCorp 사이트 → 법인
 */
export function effectiveDeviceSiteOf(key, deviceCorp, deviceSiteAssign, siteCorp) {
  const site = key && deviceSiteAssign && Object.prototype.hasOwnProperty.call(deviceSiteAssign, key) ? String(deviceSiteAssign[key] || '') : '';
  if (!site || !(siteCorp instanceof Map) || !siteCorp.has(site)) return '';
  return deviceCorp && sameCorp(siteCorp.get(site), deviceCorp) ? site : '';
}
/** 장비 → 데이터센터 저장값 사본. */
export function getDeviceSiteAssign() { return dict(loadRaw().deviceSiteAssign); }

/**
 * 장비 → 데이터센터 일괄 저장. entries: {kind, id, siteId}(빈 siteId = 해제).
 *   장비는 **등록부에 있는 것**(deviceCorp 에 키가 있음), 사이트는 **있는 것**이고 **장비 법인의 사이트**여야 한다 — 아니면 건너뛰고 센다.
 *   저장할 때 등록부에 없는 장비의 옛 연결은 지운다(지운 장비가 남지 않게 — deviceCorp 를 다 받았을 때만: complete=true).
 * @param {Array<{kind:string,id:string,siteId:string}>} entries
 * @param {{ deviceCorp:Map<string,string>, siteCorp:Map<string,string>, complete?:boolean }} ctx deviceCorp 키 = deviceSiteKey
 */
export function setDeviceSiteMany(entries = [], { deviceCorp = new Map(), siteCorp = new Map(), complete = false } = {}) {
  const cur = loadRaw();
  { const no = refused(); if (no) return no; }
  const map = dict(cur.deviceSiteAssign);
  let changed = 0; let malformed = 0; let unknownDevice = 0; let unknownSite = 0; let noCorp = 0; let corpMismatch = 0; let pruned = 0;
  const applied = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.kind !== 'string' || typeof e.id !== 'string' || (e.siteId != null && typeof e.siteId !== 'string')) { malformed += 1; continue; }
    const key = deviceSiteKey(e.kind, e.id); const site = norm(e.siteId);
    if (!key || site.length > 64) { malformed += 1; continue; }
    if (!site) { if (key in map) { delete map[key]; changed += 1; applied.push([key, '']); } continue; }
    if (!deviceCorp.has(key)) { unknownDevice += 1; continue; }
    if (!siteCorp.has(site)) { unknownSite += 1; continue; }
    const corp = String(deviceCorp.get(key) || '');
    if (!corp) { noCorp += 1; continue; }
    if (!sameCorp(siteCorp.get(site), corp)) { corpMismatch += 1; continue; }
    if (map[key] !== site) { map[key] = site; changed += 1; applied.push([key, site]); }
  }
  const prunedKeys = [];   // 반증(D4 2단계) 4: 정리도 전후 값으로 감사에 남긴다 — [키, 옛 사이트]
  if (complete) for (const k of Object.keys(map)) if (!deviceCorp.has(k)) { prunedKeys.push([k, map[k]]); delete map[k]; pruned += 1; }
  const extra = { ...(malformed ? { malformed } : {}), ...(unknownDevice ? { unknownDevice } : {}), ...(unknownSite ? { unknownSite } : {}), ...(noCorp ? { noCorp } : {}), ...(corpMismatch ? { corpMismatch } : {}), ...(pruned ? { pruned } : {}) };
  if (!changed && !pruned) return { ok: true, changed: 0, ...extra };
  try { save({ ...cur, deviceSiteAssign: map }); }
  catch (e) { return { ok: false, reason: `저장 실패: ${e.message}` }; }
  return { ok: true, changed, applied, ...(prunedKeys.length ? { prunedKeys } : {}), ...extra };
}

/** 테스트/관리용 초기화. */
export function resetDatacenters() {
  cache = null; cacheTok = ''; _file.resetRetry();
  try { if (fs.existsSync(FILE)) fs.unlinkSync(FILE); } catch { /* */ }
}
