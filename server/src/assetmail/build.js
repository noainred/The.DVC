/**
 * assetmail/build.js — 법인(DataCenter) 하나의 엑셀 파일들을 만든다(인프라 자산 주간 메일).
 *
 * ── 단위 ────────────────────────────────────────────────────────────────────────────────────────────
 *  · 법인 = DataCenter(법인 묶음 · rules.corpsOf) — 그 안에 vCenter(서비스)가 여럿일 수 있다(루트 CLAUDE.md '법인 1 : 데이터센터 N · 서비스 N').
 *  · vCenter 마다 파일: 01 VM · 02 가상화 호스트 · 07 IP 대장(그 내보내기가 vCenter 단위다). vCenter 가 둘 이상이면 이름 뒤에 _<vCenter>.
 *  · 법인 기준 한 파일: 00 · 03 · 04 · 05 · 06 · 08 · 09 · 10 · 11 · 12 — 시트마다 'vCenter' 열(vCenter 가 둘 이상일 때)로 나눈다.
 *
 * ── 원칙 ────────────────────────────────────────────────────────────────────────────────────────────
 *  · **판정을 새로 하지 않는다** — 이미 있는 화면 · 내보내기의 함수를 부른다(코어는 하나).
 *      01 VM = vcenter/vmExport.buildVmExportTable + vmExportXlsx.renderVmExportWorkbook(‘VM 전체 정보 내보내기’ 와 같은 파일 · 항목 전부)
 *      02 호스트 = vcenter/hostExport.buildHostExport + hostExportXlsx.renderHostExportWorkbook(‘호스트 · 클러스터 엑셀’ — 호스트별 시트)
 *      04 GPU = gpu/allocTree.buildGpuAllocTree(vcenterIds) + allocTreeXlsx.renderGpuAllocWorkbook(‘GPU 할당율’ 엑셀)
 *      07 IP 대장 = ipam/ledger.buildSubnetSheetsAsync + ipam/excel.renderIpamWorkbook(IP관리 엑셀 — /24 대역마다 시트)
 *    나머지는 그 화면의 판정 함수 결과를 표로 옮긴다(assetmail/tableXlsx.js — 같은 팔레트).
 *  · **법인 밖 자료를 섞지 않는다**(반증 F2 — 재현): 07 은 그 vCenter 를 '조회 범위' 로 준다(allowed) — 범위 계정과 같은 규칙이라
 *    vCenter 귀속이 없는 스캔 발견 행 · 법인 지정 없는 수동 IP 는 들어가지 않는다(스캔 결과는 08 이 엣지 법인 기준으로 따로 담는다).
 *  · **못 읽은 값은 0 이 아니다** — 시트를 만들지 못하면 그 자리에 사유를 적고 파일 상태를 '일부 못 읽음', 파일 전체를 못 만들면 '못 읽음'.
 *    vCenter 상태는 판정 하나(`vcStateOf` — 공용 판정 두 개를 그대로 쓴다): 비활성 = 법인에서 뺀다(부분 합이 아니다 · 포탈 skipCategoryOf 와 같은 뜻) ·
 *    인벤토리 없음(vmtrack/diff.inventoryUnreadReason — 연결 실패 · 첫 수집 중) = '못 읽음'(VM 0 대로 내지 않는다 · 반증 F5) ·
 *    값은 있으나 지금 값이 아님(metrics/unreadVcenters.unreadVcenterReasons — 점검 중 · 수집 실패 이월 · 엣지 보고 끊김) = '오래된 값'(마지막 수신 시각을 적는다 · 반증 2회차 N7).
 *  · **등록부를 못 읽었으면 '없음' 이 아니다**(반증 2회차 N3) — 장비 시트는 그 등록부의 registryLoadError() 를 먼저 보고, 못 읽었으면 시트를 '못 읽음' 으로.
 *  · **관리자 판본만**: iDRAC 하드웨어(02 하드웨어 묶음 · 03 하드웨어 열 · 03 ‘물리 서버 전체’). 일반 판본은 **주소로 된 서버 이름도 가린다**(반증 F1 —
 *    스캔 등록 iDRAC 은 등록부 이름이 IP 다. 포탈 화면의 비관리자 판본과 같은 auth/addressMask 판정). 장비(스토리지 · 스위치 · PDU) 관리 주소와
 *    수집 오류 원문(주소가 들어 있다 — 반증 F3)은 어느 판본에도 싣지 않는다. 일반 판본은 **장비 이름이 그 장비 주소 · 주소 리터럴이면 라벨로**(반증 2회차 N4 —
 *    포탈 sanSwitch.js 와 같은 maskedNameLabel) · **호스트 · VM 의 NIC MAC 을 가린다**(N5 — 포탈 비관리자 판본 inventory/nicMacMask.js 와 같은 범위).
 *    실시간 보강 실패 사유(vCenter 주소가 들 수 있다)는 메일 · README 에 싣지 않는다(서버 로그에만). 비밀번호 · 계정 · 라이선스 키는 어떤 시트에도 없다.
 *  · 메일은 포탈 밖으로 나간다 — 예외 문구에서 서버 경로를 가린다(반증 F14 · noteText).
 *  · 무거운 일은 워커(엑셀 직렬화) · 양보판(IP 원장 · 스캔 목록)으로. 스캔 목록 · 함대 인벤토리는 회차에 한 번만 읽는다(반증 F6 — 회차 공유 기억).
 */
import { store } from '../store.js';
import { localStamp, DAY_OFFSET_MIN } from '../util/dayKey.js';
import { numOrNull } from '../util/numOrNull.js';
import { renderTableWorkbook, uniqueSheetNames, DASH } from './tableXlsx.js';
import { FILES, fileOf, EDITION_TEXT } from './rules.js';

const DAY = 86_400_000;
/** Veeam 판정 공급자가 읽는 요청 문맥 — 시스템 실행(전체 범위 · 관리자 판본). 범위는 법인 vCenter 로 여기서 이미 잘랐다. */
export const SYSTEM_REQ = Object.freeze({ user: Object.freeze({ username: 'system', role: 'admin' }), ip: '', query: Object.freeze({}) });
export const CHANGE_DAYS = 7;
export const STALE_BACKUP_DAYS = 7;
const UNREAD_TEXT = Object.freeze({ disabled: '비활성 vCenter(수집하지 않음)', maintenance: '점검 중인 vCenter', unreachable: '연결 실패', initial: '첫 수집 중', unknown: '상태를 모름' });
/** 값은 있으나 지금 값이 아닌 vCenter 의 사유(metrics/unreadVcenters 의 세 사유). */
export const STALE_TEXT = Object.freeze({ maintenance: '점검 중 — 점검 전 마지막 수집 값', unreachable: '수집 실패 — 마지막 정상 수집 값을 이어 씀', stale: '엣지 보고가 끊김 — 마지막으로 받은 값' });

const tsText = (t) => { const n = numOrNull(t); return n != null && n > 0 ? localStamp(n) : DASH; };
const gb = (v) => { const n = numOrNull(v); return n == null ? null : Math.round(n * 10) / 10; };
const tib = (bytes) => { const n = numOrNull(bytes); return n == null ? null : Math.round((n / 1024 ** 4) * 100) / 100; };
const pctTone = (p) => { const n = numOrNull(p); if (n == null) return null; const v = Math.round(n * 10) / 10; return { v, tone: n >= 90 ? 'bad' : n >= 80 ? 'warn' : undefined }; };
const sevTone = (s) => ({ v: s === 'crit' ? '위험' : s === 'warn' ? '경고' : s === 'info' ? '참고' : s || DASH, tone: s === 'crit' ? 'bad' : s === 'warn' ? 'warn' : undefined });
const codes = (fs) => (Array.isArray(fs) ? fs.map((f) => f?.code).filter(Boolean).join(', ') : '');
const powerText = (p) => ({ POWERED_ON: '켜짐', POWERED_OFF: '꺼짐', SUSPENDED: '일시 중지', poweredOn: '켜짐', poweredOff: '꺼짐', on: '켜짐', off: '꺼짐' }[p] || p || DASH);
/** 예외 문구 → 메일에 실어도 되는 글(서버 경로 · 줄바꿈 정리 · 200자). 메일은 포탈 밖으로 나간다(반증 F14). */
export function noteText(e) {
  return String(e?.message || e || '알 수 없는 오류').replace(/\s+/g, ' ')
    .replace(/(?:[A-Za-z]:)?(?:[\\/][^\\/\s:'"()]+){2,}[\\/]?/g, '(경로)').slice(0, 200);
}
const failState = (s) => (!s ? { v: '아직 수집 없음', tone: 'muted' } : s.ok === false ? { v: '수집 실패(사유는 포탈 화면)', tone: 'bad' } : { v: '정상', tone: 'ok' });
const vcFileName = (base, vc, multi) => (multi ? base.replace(/\.xlsx$/, `_${String(vc.name || vc.id).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)}.xlsx`) : base);

/* ── 법인 문맥 ─────────────────────────────────────────────────────────────── */

/**
 * 법인 하나의 입력.
 * @param {{id:string,name:string,dcId:string,vcIds:string[]}} corp rules.corpsOf 의 한 항목
 * @param {{ snap?:object, now?:number, settings?:object, shared?:{once:Function}, assign?:object }} [o] shared = 회차 공유 기억(스캔 목록 등)
 */
export async function corpContext(corp, { snap = store.get(), now = Date.now(), settings = {}, shared = null, assign = null } = {}) {
  let asg = assign;
  if (!asg) { try { asg = (await import('../datacenter/store.js')).getDatacenterAssign() || {}; } catch { asg = {}; } }
  const { inventoryUnreadReason } = await import('../vmtrack/diff.js');
  const { unreadVcenterReasons } = await import('../metrics/unreadVcenters.js');
  const inCorp = new Set(corp.vcIds || []);
  const all = (snap.vcenters || []).filter((v) => v && inCorp.has(String(v.id)));
  // 비활성 vCenter 는 법인에서 뺀다(파일 · KPI 에 넣지 않는다 — '부분 합' 이 아니다). README 에 이름만 밝힌다.
  const disabledVcs = all.filter((v) => v.status === 'disabled');
  const vcs = all.filter((v) => v.status !== 'disabled');
  const vcSet = new Set(vcs.map((v) => String(v.id)));
  const vms = (snap.vms || []).filter((v) => vcSet.has(v.vcenterId));
  const vmCount = new Map(); for (const v of vms) vmCount.set(v.vcenterId, (vmCount.get(v.vcenterId) || 0) + 1);
  const staleWhy = unreadVcenterReasons(snap);
  const unread = new Map(); const stale = new Map();
  for (const vc of vcs) {
    const st = vcStateOf(vc, vmCount.get(vc.id) || 0, { inventoryUnreadReason, staleWhy, initial: snap.initial === true });
    if (st.kind === 'unread') unread.set(vc.id, st.reason);
    else if (st.kind === 'stale') stale.set(vc.id, { reason: st.reason, since: st.since });
  }
  const memo = new Map();
  const once = (k, fn) => { if (!memo.has(k)) memo.set(k, Promise.resolve().then(fn)); return memo.get(k); };
  return {
    corp, snap, now, settings, assign: asg,
    corpId: corp.id, corpName: corp.name, dcId: corp.dcId || '', dcName: corp.dcId ? corp.name : '',
    vcs, multi: vcs.length > 1, unread, stale, disabledVcs,
    vms, hosts: (snap.hosts || []).filter((h) => vcSet.has(h.vcenterId)), datastores: (snap.datastores || []).filter((d) => vcSet.has(d.vcenterId)),
    vcName: new Map(vcs.map((v) => [v.id, v.name || v.id])),
    once, shared: shared || { once },
  };
}
/**
 * vCenter 하나의 상태(순수 — 판정을 새로 하지 않고 공용 판정 두 개를 잇는다).
 * @returns {{kind:'unread'|'stale'|'ok', reason?:string, since?:number|null}}
 */
export function vcStateOf(vc, vmCount, { inventoryUnreadReason, staleWhy = new Map(), initial = false }) {
  if (initial) return { kind: 'unread', reason: 'initial' };
  const r = inventoryUnreadReason(vc, vmCount);
  if (r) return { kind: 'unread', reason: r };
  const w = staleWhy.get(String(vc.id));
  if (w) return { kind: 'stale', reason: w, since: numOrNull(vc.staleSince) ?? numOrNull(vc.receivedAt) };
  return { kind: 'ok' };
}
/** 읽은 vCenter 만(못 읽은 vCenter 의 VM · 호스트를 '0' 으로 세지 않는다). 오래된 값의 vCenter 는 넣는다(값이 있다 — '오래된 값' 으로 밝힌다). */
const readVcs = (ctx) => ctx.vcs.filter((v) => !ctx.unread.has(v.id));
/** 비교 · 표식에서 뺄 vCenter — 못 읽음 ∪ 오래된 값(옛 값으로 '새로 생김 · 없어짐' 을 말하지 않는다). */
const notCurrentIds = (ctx) => new Set([...ctx.unread.keys(), ...(ctx.stale?.keys?.() || [])]);
const staleNote = (ctx) => (ctx.stale?.size ? `⚠ 오래된 값의 vCenter ${ctx.stale.size}곳(${[...ctx.stale].map(([id, s]) => `${ctx.vcName.get(id)}: ${STALE_TEXT[s.reason] || s.reason}${s.since ? ` · ${localStamp(s.since)}` : ''}`).join(' · ')})` : '');
/** 못 읽은 vCenter 만(부분 합 표지 — 'partial' 의 근거). 오래된 값은 staleNote 로 따로(값은 있다 — 'stale'). */
const unreadOnlyNote = (ctx) => (ctx.unread.size ? `⚠ 인벤토리를 못 읽은 vCenter ${ctx.unread.size}곳(${[...ctx.unread].map(([id, r]) => `${ctx.vcName.get(id)}: ${UNREAD_TEXT[r] || r}`).join(' · ')})은 이 시트에 없습니다 — 0 이 아닙니다` : '');
const unreadNote = (ctx) => [unreadOnlyNote(ctx), staleNote(ctx)].filter(Boolean).join(' · ');
/** 시트 앞에 붙는 vCenter 칸(법인에 vCenter 가 둘 이상일 때만). */
const vcCol = (ctx) => (ctx.multi ? ['vCenter'] : []);
const vcCell = (ctx, id) => (ctx.multi ? [ctx.vcName.get(id) || id] : []);
const NO_DC = '이 vCenter 가 DataCenter(법인)에 지정되지 않아 장비를 고를 수 없습니다 — 설정 › DataCenter 에서 지정하십시오.';

/* ── 공용: 표 파일 ─────────────────────────────────────────────────────────── */
/**
 * 시트 공급자 목록 → 표 파일. 공급자가 던지면 그 시트 자리에 사유를 적는다(파일 상태 partial). 전부 던지면 unread.
 * @param {Array<{name:string, run:()=>Promise<object>|object}>} parts run 결과: { title?, note?, head, rows, bands?, empty?, partial? } 또는 null(시트 없음)
 * @param {Array<[string,string,string]>} guide 읽는 법 행
 */
export async function tableFile(parts, guide, { signal = null } = {}) {
  const sheets = []; const failed = []; let rows = 0; let made = 0; let partial = false;
  for (const p of parts) {
    try {
      const r = await p.run();
      if (!r) continue;
      if (r.partial) partial = true;
      sheets.push({ name: p.name, ...r });
      if (Array.isArray(r.rows)) rows += r.rows.length;
      made++;
    } catch (e) {
      if (e?.code === 'aborted') throw e;
      failed.push(`${p.name}: ${noteText(e)}`);
      sheets.push({ name: p.name, title: p.name, note: `못 읽음 — ${noteText(e)}`, head: ['상태'], rows: [], empty: '이 시트의 자료를 읽지 못했습니다. 0 이나 지난주 값으로 채우지 않았습니다.' });
    }
  }
  if (!made) return { state: 'unread', note: failed.join(' · ') || '만들 시트가 없습니다.', rows: null };
  if (Array.isArray(guide) && guide.length) sheets.push({ name: '읽는 법', title: '읽는 법', head: ['시트', '포탈에서 같은 값을 보는 곳', '알아 둘 것'], rows: guide, freezeCols: 0 });
  const out = await renderTableWorkbook({ sheets }, { signal });
  return { state: failed.length || partial ? 'partial' : 'ok', buffer: out.buffer, rows, note: failed.join(' · ') };
}

/* ── 주소 가림(일반 판본) ───────────────────────────────────────────────────── */
/** 일반 판본의 주소 가림 — 포탈 비관리자 판본(routes/insights.js insightsMatcher)과 같은 규칙: 주소 리터럴 · iDRAC 등록 주소, ESXi 호스트 이름은 그대로. */
async function addressMask(ctx) {
  return ctx.shared.once('addrMask', async () => {
    const { addressMatcher, maskedAddressName } = await import('../auth/addressMask.js');
    let hosts = [];
    try { hosts = (await import('../idrac/registry.js')).loadRegistry().map((r) => r?.host).filter((h) => typeof h === 'string' && h); } catch { hosts = []; }
    const esxi = new Set((ctx.snap.hosts || []).map((h) => String(h?.name || '').toLowerCase()).filter(Boolean));
    const isAddr = addressMatcher(hosts);
    const match = (v) => isAddr(v) && !esxi.has(String(v).trim().toLowerCase());
    return (v) => (match(v) ? maskedAddressName(v) : v);
  });
}

/**
 * 등록부를 못 읽었으면 던진다(반증 2회차 N3 — 등록부는 읽기 오류에 빈 목록을 돌려준다: '장비 없음 · 정상' 으로 나가면 거짓).
 *   시트 공급자 안에서 부르면 tableFile 이 그 시트를 '못 읽음' 으로 적는다.
 */
async function needRegistry(modPath, what) {
  const m = await import(modPath);
  const e = typeof m.registryLoadError === 'function' ? m.registryLoadError() : null;
  if (e) throw Object.assign(new Error(`${what} 등록부를 읽지 못했습니다(${e.readError ? '읽기 오류' : '손상'}) — ‘없음’ 으로 채우지 않았습니다`), { code: 'registry-unreadable' });
  return m;
}
/**
 * 장비 이름 — 일반 판본은 이름이 그 장비의 주소(등록 host 의 변형)이거나 주소 리터럴이면 포탈 라벨로(반증 2회차 N4 —
 *   routes/api/sanSwitch.js '이름을 IP 로 등록한 장비' 와 같은 maskedNameLabel). 관리자 판본은 그대로.
 */
async function devNamer(ctx, edition) {
  if (edition === 'admin') return (d) => (d?.name ? String(d.name) : null);
  const { addressMatcher, extendMatcher, maskedNameLabel } = await import('../auth/addressMask.js');
  const base = await ctx.shared.once('addrMatcher0', () => addressMatcher([]));
  return (d) => {
    const n = d?.name == null ? '' : String(d.name);
    if (!n) return null;
    const m = d?.host ? extendMatcher(base, [String(d.host)]) : base;
    return m(n) ? maskedNameLabel(d) : n;
  };
}
const MAC_RE = /\b[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}\b/g;
/** 글 안의 MAC 을 가린다(VM 내보내기의 'NIC 상세' 칸 — 일반 판본 · 반증 2회차 N5). */
export const maskMacText = (v) => (typeof v === 'string' ? v.replace(MAC_RE, '(MAC 가림)') : v);

/* ── 01 VM (vCenter 마다) ──────────────────────────────────────────────────── */
/** 멈추면 기다리지 않는다 — 실시간 보강(SOAP)은 다른 화면과 공유하는 캐시 약속이라 끊지 않고 이 회차만 놓아 준다(RTT 800ms vCenter 에서 멈추기가 늦던 것). */
function untilAborted(p, signal) {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(Object.assign(new Error('멈춤'), { code: 'aborted' }));
  return new Promise((resolve, reject) => {
    const on = () => reject(Object.assign(new Error('멈춤'), { code: 'aborted' }));
    signal.addEventListener('abort', on, { once: true });
    p.then((v) => { signal.removeEventListener('abort', on); resolve(v); }, (e) => { signal.removeEventListener('abort', on); reject(e); });
  });
}
async function vmTable(ctx, vc, signal) {
  return ctx.once(`vmTable:${vc.id}`, async () => {
    const { buildVmExportTable } = await import('../vcenter/vmExport.js');
    const { CATALOG, CATALOG_KEYS } = await import('../vcenter/vmExportCatalog.js');
    const { veeamVmViews } = await import('../veeam/vmViewProvider.js');
    const { createYielder } = await import('../util/timeSlice.js');
    // v3.86 보관본(오프라인 포함 전체 내보내기): Veeam 묶음은 지금 값이라 넣지 않는다(보관 시점과 다르다 — 반증 M6)
    const sel = { keys: ctx.archived ? CATALOG.filter((it) => it.group !== 'veeam').map((it) => it.key) : [...CATALOG_KEYS], live: ctx.settings.vmLive !== false, disk: 'slots', tagCols: true, target: 'all', folder: '', tmpl: true, prefName: ctx.settings.prefName || '인프라 자산 메일(전체 항목)' };
    // v3.86 오프라인 포함 전체 내보내기(invarchive/export.js): 보관본이면 실시간 칸은 보관된 조회분(없으면 '수집 안 됨' — 지금 조회하지 않는다) · 기준 줄에 보관 시점
    if (ctx.archived) { sel.liveArchive = ctx.archived.live || { why: ctx.archived.liveWhy || '' }; sel.asOf = { at: ctx.archived.at, label: ctx.archived.label }; }
    else if (ctx.liveEdge) sel.liveArchive = ctx.liveEdge;   // 지금 값 · 엣지 위임 vCenter — 엣지가 올린 조회분(invarchive rules.currentLiveOf 'edge' · 5축 F7)
    // snap = 이 회차의 스냅샷(다른 파일과 같은 시점 — 회차 중 새 스냅샷으로 VM 수가 어긋나지 않게)
    const table = await untilAborted(buildVmExportTable(vc.id, { ...sel, snap: ctx.snap, maybeYield: createYielder(15), summary: true, now: ctx.now,
      veeamViews: ctx.archived ? null : (v, list) => veeamVmViews(v, list, SYSTEM_REQ, { now: ctx.now }) }), signal);
    return { table, sel };
  });
}
async function vmFile(ctx, vc, edition, { signal }) {
  const { GROUPS, tzName } = await import('../vcenter/vmExportCatalog.js');
  const { renderVmExportWorkbook } = await import('../vcenter/vmExportXlsx.js');
  const { table, sel } = await vmTable(ctx, vc, signal);
  if (signal?.aborted) throw Object.assign(new Error('멈춤'), { code: 'aborted' });
  // 일반 판본: NIC MAC 을 가린다(반증 2회차 N5 — 'MAC 목록' · 'NIC 상세' 칸 글 안의 MAC 마다 '(MAC 가림)' · '수집 안 됨' 은 그대로)
  let cells = table.cells;
  if (edition !== 'admin') {
    const macCols = new Set((table.cols || []).map((c, i) => (c.key === 'macs' || c.key === 'nics' ? i : -1)).filter((i) => i >= 0));
    if (macCols.size) cells = table.cells.map((row) => row.map((v, i) => (macCols.has(i) ? maskMacText(v) : v)));
  }
  let { head, cols } = table;
  // v3.86 오프라인 포함 전체 내보내기: 행마다 끝 열 '자료 시점'(시점 표시 세 군데 — 파일 이름 · 기준 줄 · 이 열 · 시안 ③)
  const asOfText = ctx.asOfText || '';
  if (asOfText) {
    head = [...head, '자료 시점'];
    cols = [...cols, { key: 'asOf', item: 'asOf', h: '자료 시점', group: 'asOf', src: 'archive', filled: cells.length }];
    cells = cells.map((row) => [...row, asOfText]);
  }
  const out = await renderVmExportWorkbook({
    head, cells, cols, meta: table.meta, rowFolder: table.rowFolder, rowPower: table.rowPower, summary: table.summary,
    cond: { target: '전체 VM', items: sel.keys.length, groupNames: { ...Object.fromEntries(GROUPS.map((g) => [g.id, g.name])), asOf: '자료 시점' }, offsetLabel: tzName(table.meta.offsetMin), prefName: sel.prefName },
  }, { signal });
  const live = table.meta.live;
  const liveBad = live && !['ok', 'off', 'unused', 'archived'].includes(live.state);
  // 실패 사유 원문은 싣지 않는다(vCenter 주소 · 호스트 이름이 들 수 있다 — 메일은 포탈 밖으로 나간다). 서버 로그에만.
  if (liveBad && live.state !== 'archived-none') console.warn(`[asset-mail] ${ctx.corpName} ${vc.name || vc.id} 실시간 보강: ${noteText(live.reason || live.state)}`);
  if (live?.state === 'archived-none') {
    return { state: 'partial', buffer: out.buffer, rows: table.meta.rows, note: '실시간 전용 칸(NIC MAC · UUID · 생성일 · 디스크 파일)은 이 보관본에 없습니다 — 그 칸은 ‘수집 안 됨’' };
  }
  return { state: liveBad ? 'partial' : ctx.stale?.has(vc.id) ? 'stale' : 'ok', buffer: out.buffer, rows: table.meta.rows,
    note: [liveBad ? `실시간 보강을 하지 못했습니다(${live.state === 'blocked' ? '조회하지 않는 상태' : '실패'} — 사유는 포탈 화면 · 서버 로그) — UUID · NIC · 생성일 칸은 ‘수집 안 됨’` : '',
      ctx.stale?.has(vc.id) ? staleOne(ctx, vc.id) : ''].filter(Boolean).join(' · ') };
}
const staleOne = (ctx, id) => { const s = ctx.stale.get(id); return `오래된 값 — ${STALE_TEXT[s.reason] || s.reason}${s.since ? `(${localStamp(s.since)})` : ''}`; };

/* ── 02 가상화 호스트 (vCenter 마다) ─────────────────────────────────────────── */
async function hostInputs(ctx, vc) {
  return ctx.once(`hostInputs:${vc.id}`, async () => {
    const { BOOT_DAYS, makeIdracFor, rebootsOf } = await import('../vcenter/hostExportInputs.js');
    const { rebootVerdictsByHost } = await import('../hostcfg/reboots.js');
    const { veeamVmViews } = await import('../veeam/vmViewProvider.js');
    const hosts = ctx.hosts.filter((h) => h.vcenterId === vc.id);
    let reboots = null; let rebootErr = '';
    try { reboots = await rebootsOf(vc, hosts); } catch (e) { reboots = rebootVerdictsByHost(hosts, [], { now: ctx.now, days: BOOT_DAYS }); rebootErr = noteText(e); }
    let idracFor = null;
    try {
      const { listRegistry } = await import('../idrac/registry.js');
      const { allRemoteServers } = await import('../collector/remoteInventory.js');
      idracFor = makeIdracFor({ registry: listRegistry(), remote: allRemoteServers() });
    } catch { idracFor = () => undefined; }
    let veeam = null;
    try { veeam = await veeamVmViews(vc, ctx.vms.filter((v) => v.vcenterId === vc.id), SYSTEM_REQ, { now: ctx.now }); } catch { veeam = null; }
    return { BOOT_DAYS, reboots, rebootErr, idracFor, veeam, hosts };
  });
}
async function hostFile(ctx, vc, edition, { signal }) {
  const { buildHostExport, HOST_EXPORT_PARTS, HOSTS_MAX } = await import('../vcenter/hostExport.js');
  const { renderHostExportWorkbook } = await import('../vcenter/hostExportXlsx.js');
  const { tzName } = await import('../vcenter/vmExportCatalog.js');
  const n = ctx.hosts.filter((h) => h.vcenterId === vc.id).length;
  if (!n) return { state: 'none', note: '이 vCenter 에 호스트가 없습니다.', rows: 0 };
  if (n > HOSTS_MAX) return { state: 'unread', note: `호스트가 ${n}대라 한 파일(최대 ${HOSTS_MAX}대)에 담지 않았습니다 — vCenter 화면의 ‘호스트 · 클러스터 엑셀’ 에서 클러스터를 나눠 받으십시오.`, rows: null };
  const admin = edition === 'admin';
  const parts = new Set(HOST_EXPORT_PARTS);
  if (!admin) parts.delete('hw');
  // v3.86 보관본: 그 시점의 값만 싣는다 — 최근 재부팅(이벤트 기록) · iDRAC 하드웨어 · Veeam 은 '지금 값' 이라 보관본 파일에 섞지 않는다(시점이 다른 값을 한 표에 두지 않음).
  const archived = !!ctx.archived;
  if (archived) for (const k of ['boot', 'hw', 'vmVeeam']) parts.delete(k);
  const inp = archived ? { reboots: null, rebootErr: '', idracFor: null, veeam: null, BOOT_DAYS: 0 } : await hostInputs(ctx, vc);
  // 일반 판본: 호스트 물리 NIC · VM vNIC MAC 을 가린다(반증 2회차 N5 — 포탈 비관리자 판본과 같은 inventory/nicMacMask.js)
  let hostsIn = ctx.snap.hosts; let vmsIn = ctx.snap.vms;
  if (!admin) {
    const { maskHostNicMacs, maskVmNicMacs } = await import('../inventory/nicMacMask.js');
    hostsIn = (ctx.snap.hosts || []).map((h) => (h?.vcenterId === vc.id ? maskHostNicMacs(h) : h));
    vmsIn = (ctx.snap.vms || []).map((v) => (v?.vcenterId === vc.id ? maskVmNicMacs(v) : v));
  }
  const payload = buildHostExport({ vc, hosts: hostsIn, vms: vmsIn, datastores: ctx.snap.datastores }, {
    clusters: null, parts, access: { hygiene: true, cluster: true, hw: admin },
    idracFor: admin ? inp.idracFor : null, reboots: inp.reboots, veeam: inp.veeam, offsetMin: DAY_OFFSET_MIN, bootDays: inp.BOOT_DAYS, now: ctx.now,
  });
  payload.meta.offsetLabel = tzName(DAY_OFFSET_MIN);
  if (!admin) payload.meta.omitted = { ...(payload.meta.omitted || {}), hw: '하드웨어(iDRAC) 정보는 관리자 판본에만 넣습니다(인프라 자산 메일 — 담당자의 판본).' };
  if (archived) {
    const why = '보관본에는 넣지 않습니다(지금 값이라 보관 시점과 다릅니다 — 포탈 화면에서 보세요).';
    payload.meta.omitted = { ...(payload.meta.omitted || {}), boot: `최근 재부팅 — ${why}`, ...(admin ? { hw: `하드웨어(iDRAC) — ${why}` } : {}), vmVeeam: `Veeam 백업 — ${why}` };
    payload.meta.asOf = ctx.asOfText || '';
    if (ctx.archived.at != null) payload.meta.at = ctx.archived.at;   // '기준' 줄 = 보관본을 읽은 시각(만든 시각이 아니다)
  }
  const out = await renderHostExportWorkbook(payload, { signal });
  return { state: inp.rebootErr ? 'partial' : ctx.stale?.has(vc.id) ? 'stale' : 'ok', buffer: out.buffer, rows: payload.hosts.length,
    note: [archived ? `보관본 — ${ctx.asOfText}` : '', inp.rebootErr ? `최근 재부팅을 읽지 못함(${inp.rebootErr})` : '', ctx.stale?.has(vc.id) ? staleOne(ctx, vc.id) : ''].filter(Boolean).join(' · ') };
}

/* ── 07 IP 대장 (vCenter 마다) ─────────────────────────────────────────────── */
async function ipLedgerFile(ctx, vc, { signal }) {
  const { buildSubnetSheetsAsync } = await import('../ipam/ledger.js');
  const { renderIpamWorkbook } = await import('../ipam/excel.js');
  const snap = ctx.snap;
  // 반증 F2: allowed = 이 vCenter — 범위 계정과 같은 규칙이라 귀속 없는 스캔 행 · 법인 지정 없는 수동 IP 가 들어가지 않는다.
  const sheets = await buildSubnetSheetsAsync(snap, { vcenterId: vc.id, allowed: new Set([vc.id]), cache: store.get() === snap, shouldCache: () => store.get() === snap });
  if (!sheets.length) return { state: 'none', note: '이 vCenter 의 IP 대역이 없습니다.', rows: 0 };
  const out = await renderIpamWorkbook(sheets, { signal, created: ctx.now });
  const rows = sheets.reduce((n, s) => n + (Array.isArray(s.rows) ? s.rows.filter((r) => r.status && r.status !== 'empty' && r.status !== 'network').length : 0), 0);
  return { state: ctx.stale?.has(vc.id) ? 'stale' : 'ok', buffer: out.buffer, rows, note: [`대역 ${sheets.length}개 · 대역마다 시트 1장`, ctx.stale?.has(vc.id) ? staleOne(ctx, vc.id) : ''].filter(Boolean).join(' · ') };
}
/** 이 법인 vCenter 의 IP 대장 주소(08 의 '대장' 대조) — 범위 판정은 07 과 같다. */
async function ledgerIps(ctx) {
  return ctx.once('ledgerIps', async () => {
    const { buildIpamRowsShared } = await import('../ipam/ledger.js');
    const set = new Set();
    for (const vc of readVcs(ctx)) {
      const snap = ctx.snap;
      const led = await buildIpamRowsShared(snap, vc.id, new Set([vc.id]), { shouldCache: () => store.get() === snap });
      for (const r of led?.rows || []) if (r.ownerType && r.ownerType !== 'scanned') set.add(r.ip);
    }
    return set;
  });
}

/* ── 03 물리 서버 (법인) ───────────────────────────────────────────────────── */
const HW_HEAD = ['BIOS', 'iDRAC 펌웨어', 'CPU 모델', 'CPU 소켓', 'CPU 코어', '메모리 GB', 'NIC 어댑터', 'NIC 최고 링크', 'GPU 모델', 'GPU 장수', '디스크 수', '전원공급장치', '하드웨어 상태', 'iDRAC 주소', '하드웨어 읽은 시각'];
/** iDRAC 인벤토리(redfish.js 모양 · 엣지 축약본 포함) → 하드웨어 15칸. 인벤토리가 없으면 '—'. */
export function hwCells(inv, host) {
  if (!inv || typeof inv !== 'object') return [...HW_HEAD.slice(0, 13).map(() => null), host || null, null];
  const nics = Array.isArray(inv.nics) ? inv.nics.filter((n) => n && n.model !== '(EthernetInterfaces)') : [];
  let maxMbps = null;
  for (const n of Array.isArray(inv.nics) ? inv.nics : []) for (const p of Array.isArray(n?.ports) ? n.ports : []) {
    const s = numOrNull(p?.speedMbps); const up = String(p?.link || p?.linkState || '').toLowerCase();
    if (s != null && s > 0 && (!up || up === 'up' || up === 'linkup')) maxMbps = Math.max(maxMbps ?? 0, s);
  }
  const gpus = Array.isArray(inv.gpus) ? inv.gpus : [];
  const gpuModels = [...new Set(gpus.map((g) => g?.model || g?.name).filter(Boolean))];
  const psus = Array.isArray(inv.psus) ? inv.psus : [];
  const psuCap = [...new Set(psus.map((p) => (numOrNull(p?.capacityWatts) ? `${p.capacityWatts}W` : p?.model)).filter(Boolean))];
  const health = String(inv.health?.overall || inv.system?.health || '');
  return [
    inv.system?.biosVersion || inv.bios?.version || null,
    inv.idrac?.firmwareVersion || null,
    inv.cpu?.model || null,
    numOrNull(inv.cpu?.count),
    numOrNull(inv.cpu?.cores),
    numOrNull(inv.memory?.totalGiB),
    nics.length ? nics.map((n) => `${n.model || n.name}${Array.isArray(n.ports) ? ` (${n.ports.length}포트)` : ''}`).join('; ') : null,
    maxMbps != null ? (maxMbps >= 1000 ? `${maxMbps / 1000} Gb` : `${maxMbps} Mb`) : null,
    gpuModels.length ? gpuModels.join('; ') : null,
    Array.isArray(inv.gpus) ? gpus.length : null,
    Array.isArray(inv.disks) ? inv.disks.length : null,
    psus.length ? `${psuCap.join('/') || 'PSU'} ×${psus.length}` : null,
    health ? { v: health, tone: /critical/i.test(health) ? 'bad' : /warning/i.test(health) ? 'warn' : /^ok$/i.test(health) ? 'ok' : undefined } : null,
    host || null,
    tsText(inv.collectedAt),
  ];
}
/** 서버(서버 분석 행)가 이 법인인가 — insights/analysisScope.serverInScope 와 같은 판정(DataCenter = 명시 법인 또는 vCenter 의 법인). */
export function serverInCorp(s, corp, assign = {}) {
  const effVc = String(s?.vcenterId || s?.mappedVcenterId || '').trim();
  if (corp.dcId) return String(s?.datacenterId || assign[effVc] || '') === corp.dcId;
  return effVc !== '' && (corp.vcIds || []).includes(effVc);
}
async function physData(ctx) {
  return ctx.once('phys', async () => {
    const { getFleetInventory } = await import('../insights/fleetInventory.js');
    const { attributeBareMetalFromSnap } = await import('../idrac/corpAttribution.js');
    const { analysisServersWithRemote, invForServer } = await import('../insights/analysisServers.js');
    const fleet = await ctx.shared.once('fleet', () => getFleetInventory(ctx.snap));
    const att = attributeBareMetalFromSnap(fleet?.bareMetal || [], ctx.snap);
    const vcSet = new Set(ctx.corp.vcIds || []);
    let all = []; let serversErr = '';
    try {
      await needRegistry('../idrac/registry.js', '서버 분석(iDRAC)');
      all = await ctx.shared.once('analysisServers', () => analysisServersWithRemote().map(({ password: _p, username: _u, ...s }) => s));
    } catch (e) { serversErr = noteText(e); all = []; }
    const servers = all.filter((s) => serverInCorp(s, ctx.corp, ctx.assign));
    // 반증 2회차 N6: 베어메탈의 법인도 서버 분석과 같은 판정(serverInCorp — 명시 DataCenter → vCenter 의 법인). 서버 분석에 없는 베어메탈만 vCenter 귀속으로.
    //   예전에는 vCenter 귀속만 봐서 DataCenter 로만 지정된 서버가 03 · KPI 에서 빠졌다('없음 · 0').
    const allById = new Map(all.map((s) => [String(s.id), s]));
    const allByTag = new Map(); for (const s of all) { const t = String(s.serviceTag || '').toLowerCase(); if (t && !allByTag.has(t)) allByTag.set(t, s); }
    const srvOf = (b) => allById.get(String(b?.serverId || '')) || allByTag.get(String(b?.serviceTag || '').toLowerCase()) || null;
    const bmAll = (Array.isArray(att?.bareMetal) ? att.bareMetal : []).filter(Boolean);
    // 반증 3회차 D2: 서버 행에 법인 근거(명시 DataCenter · vCenter)가 없으면 함대 귀속(b.vcenterId — 통합 서버 인벤토리의 수동 법인 지정 · 엣지 위임 서버)으로 내려간다.
    //   '지정 없음' 수도 같은 판정 하나(bmPlace)로 센다(예전에는 넣는 판정과 세는 판정이 달라 수동 지정 서버가 어디에도 없고 경고도 없었다).
    // 반증 4회차 E4: 순서 — 등록부의 명시 칸(datacenterId · vcenterId) → 함대 귀속(b.vcenterId — 통합 서버 인벤토리 수동 지정이 이긴다) → 서비스태그로 찾은 ESXi 의 vCenter(mappedVcenterId).
    //   mappedVcenterId 를 함대 귀속보다 앞에 두면 '베어메탈로 수동 분류 + 다른 법인 지정' 서버가 옛 호스트의 법인 파일에 들어갔다.
    const bmPlace = (b) => {
      const s = srvOf(b);
      const sDc = String(s?.datacenterId || '').trim(); const sVc = String(s?.vcenterId || '').trim();
      if (s && (sDc || sVc)) return { known: true, mine: serverInCorp(s, ctx.corp, ctx.assign) };
      const fv = String(b.vcenterId || '').trim();
      if (fv) return { known: true, mine: vcSet.has(fv) };
      const mv = String(s?.mappedVcenterId || '').trim();
      return mv ? { known: true, mine: serverInCorp(s, ctx.corp, ctx.assign) } : { known: false, mine: false };
    };
    const bm = bmAll.filter((b) => bmPlace(b).mine);
    // 어느 법인에도 속하지 않는 베어메탈 — 어느 법인 파일에도 없다는 사실을 숫자로 밝힌다(0 이 아니다)
    const homeless = bmAll.filter((b) => !bmPlace(b).known).length;
    const byId = new Map(servers.map((s) => [String(s.id), s]));
    const byTag = new Map(); for (const s of servers) { const t = String(s.serviceTag || '').toLowerCase(); if (t && !byTag.has(t)) byTag.set(t, s); }
    const invOf = (s) => { try { return s ? invForServer(s) : null; } catch { return null; } };
    return { bm, servers, serversErr, byId, byTag, invOf, homeless };
  });
}
async function physFile(ctx, edition, { signal }) {
  const admin = edition === 'admin';
  const P = await physData(ctx);
  const mask = admin ? (v) => v : await addressMask(ctx);
  const hostTags = new Set(ctx.hosts.map((h) => String(h.serviceTag || '').toLowerCase()).filter(Boolean));
  const bmKeys = new Set(P.bm.flatMap((b) => [String(b.serverId || ''), String(b.serviceTag || '').toLowerCase()]).filter(Boolean));
  const parts = [{
    name: '베어메탈',
    run: () => {
      const head = ['서버', '모델', '서비스태그', '법인(vCenter)', '법인 출처', '수집원', '전력 W', '분류 방식', '수집 엣지', ...(admin ? HW_HEAD : [])];
      const rows = P.bm.map((b) => {
        const s = P.byId.get(String(b.serverId || '')) || P.byTag.get(String(b.serviceTag || '').toLowerCase()) || null;
        return [mask(b.name), b.model, b.serviceTag, b.vcenter || ctx.vcName.get(b.vcenterId) || null, b.vcSource || null, b.source || null, numOrNull(b.watts), b.forced ? '수동 지정' : '자동',
          b.remoteAgent || null, ...(admin ? hwCells(P.invOf(s), s?.host) : [])];
      });
      return { title: `${ctx.corpName} — 베어메탈(가상화하지 않은 물리 서버)`, note: [`통합 서버 인벤토리의 분류 · 법인은 서버 분석과 같은 판정(명시 DataCenter → vCenter 의 법인) · 전력 W 는 iDRAC 실측${admin ? ' · 뒤쪽 하드웨어 열은 서버 분석(iDRAC) 값' : ' · 하드웨어(iDRAC) 열과 주소로 된 서버 이름은 관리자 판본에만'}`,
        P.homeless ? `⚠ 어느 법인에도 지정되지 않은 베어메탈 ${P.homeless}대는 어느 법인 파일에도 없습니다(특수 기능 › 통합 서버 인벤토리에서 법인을 지정)` : '',
        P.serversErr ? `⚠ 서버 분석 목록을 읽지 못해 법인 판정을 vCenter 귀속으로만 했습니다(${P.serversErr})` : ''].filter(Boolean).join(' · '), partial: !!P.serversErr,
        bands: [['기본', 7, 'FFDBE5F1', 'FF1E3A5F'], ['분류', 2, 'FFE0E7FF', 'FF3730A3'], ...(admin ? [['하드웨어(iDRAC)', 12, 'FFFEF3C7', 'FF92400E'], ['상태', 3, 'FFFEE2E2', 'FF991B1B']] : [])],
        head, rows, empty: '이 법인으로 분류된 베어메탈 서버가 없습니다.' };
    },
  }];
  if (admin) {
    parts.push({
      name: '물리 서버 전체',
      run: () => {
        if (P.serversErr) throw new Error(`서버 분석 목록을 읽지 못함(${P.serversErr})`);
        const head = ['구분', '서버', '모델', '서비스태그', 'vCenter', '수집 경로', ...HW_HEAD];
        const kindOf = (s) => {
          const tag = String(s.serviceTag || '').toLowerCase();
          if (bmKeys.has(String(s.id)) || (tag && bmKeys.has(tag))) return { v: '베어메탈', tone: 'bold' };
          if ((ctx.corp.vcIds || []).includes(s.mappedVcenterId) || (tag && hostTags.has(tag))) return { v: '가상화 호스트', tone: 'bold' };
          return { v: '미분류', tone: 'warn' };
        };
        const rows = P.servers.map((s) => {
          const inv = P.invOf(s);
          return [kindOf(s), s.name || s.host, inv?.system?.model || s.model || null, s.serviceTag || inv?.system?.serviceTag || null,
            ctx.vcName.get(s.vcenterId || s.mappedVcenterId) || null, s.remote ? '엣지 위임' : '중앙 직접', ...hwCells(inv, s.host)];
        });
        return { title: `${ctx.corpName} — 물리 서버 전체(iDRAC)`, note: '서버 분석에 등록된 이 법인의 서버 · 구분 = 통합 서버 인벤토리 분류(베어메탈) → ESXi 호스트와 서비스태그 일치(가상화 호스트) → 그 밖(미분류)',
          bands: [['기본', 6, 'FFDBE5F1', 'FF1E3A5F'], ['하드웨어(iDRAC)', 12, 'FFFEF3C7', 'FF92400E'], ['상태', 3, 'FFFEE2E2', 'FF991B1B']], head, rows,
          empty: '서버 분석에 등록된 이 법인의 서버가 없습니다.' };
      },
    });
  }
  const r = await tableFile(parts, [
    ['베어메탈', '특수 기능 › 통합 서버 인벤토리', '분류(자동 · 수동 지정)와 법인 귀속은 그 화면과 같은 판정입니다. 전력 W 가 ‘—’ 이면 읽지 못한 것입니다.'],
    ...(admin ? [['물리 서버 전체', '특수 기능 › 서버 분석', 'iDRAC 로 본 서버 전부 · 하드웨어 칸이 ‘—’ 이면 그 서버의 인벤토리를 아직 읽지 못한 것입니다.']]
      : [['(관리자 판본만)', '—', '하드웨어(iDRAC) 열 · ‘물리 서버 전체’ 시트 · 주소로 된 서버 이름은 관리자 판본에만 들어갑니다.']]),
  ], { signal });
  return { ...r, rows: P.bm.length + (admin ? P.servers.length : 0) };
}

/* ── 04 GPU (법인) ─────────────────────────────────────────────────────────── */
async function gpuFile(ctx) {
  const vcIds = readVcs(ctx).map((v) => v.id);
  if (!vcIds.length) return { state: ctx.vcs.length ? 'unread' : 'none', note: ctx.vcs.length ? unreadNote(ctx) : '이 법인에 vCenter 가 없습니다.', rows: null };
  const { buildGpuAllocTree } = await import('../gpu/allocTree.js');
  const { renderGpuAllocWorkbook } = await import('../gpu/allocTreeXlsx.js');
  const { tzName } = await import('../vcenter/vmExportCatalog.js');
  const tree = buildGpuAllocTree(ctx.snap, { vcenterIds: new Set(vcIds) });
  const gpus = numOrNull(tree?.totals?.gpus) ?? 0;
  if (!tree?.vcenters?.length || !gpus) return { state: 'none', note: 'GPU 가 있는 호스트가 없습니다.', rows: 0 };
  const buffer = await renderGpuAllocWorkbook(tree, { stamp: localStamp(ctx.now), tz: tzName(DAY_OFFSET_MIN), scopeText: ctx.corpName }, { depth: 'vm', sheets: ['tree', 'flat', 'info'] });
  return { state: ctx.unread.size ? 'partial' : 'ok', buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer), rows: gpus, note: unreadNote(ctx) };
}

/* ── 05 스토리지 (법인) ────────────────────────────────────────────────────── */
async function storageFile(ctx, edition, { signal }) {
  const devName = await devNamer(ctx, edition);
  const noDc = (name) => ({ title: name, note: NO_DC, head: ['상태'], rows: [], empty: NO_DC });
  const dss = ctx.datastores.filter((d) => !ctx.unread.has(d.vcenterId));
  const parts = [
    { name: '데이터스토어', run: () => ({
      title: `${ctx.corpName} — 데이터스토어`, note: ['vCenter 인벤토리 · 사용률 80% 이상 주황 · 90% 이상 빨강', unreadNote(ctx)].filter(Boolean).join(' · '), partial: ctx.unread.size > 0,
      head: [...vcCol(ctx), '데이터스토어', '유형', '저장 위치', '용량 GB', '사용 GB', '여유 GB', '사용률 %', 'VM 수', '미할당 약정 GB', '접근 가능', 'SSD'],
      rows: [...dss].sort((a, b) => String(a.vcenterId).localeCompare(String(b.vcenterId)) || String(a.name).localeCompare(String(b.name), 'en', { numeric: true })).map((d) => [
        ...vcCell(ctx, d.vcenterId), d.name, d.type || null, d.storageType || null, gb(d.capacityGB), gb(d.usedGB), gb(d.freeGB), pctTone(d.usagePct),
        numOrNull(d.dcfg?.vmCount), gb(d.dcfg?.uncommittedGB), d.accessible == null ? null : d.accessible ? '예' : { v: '아니오', tone: 'bad' }, d.ssd == null ? null : d.ssd ? '예' : '아니오']),
      empty: '이 법인 vCenter 에서 읽은 데이터스토어가 없습니다.' }) },
    { name: '데이터스토어 점검', run: async () => {
      const { analyzeDatastores } = await import('../dscfg/analyze.js');
      const r = analyzeDatastores(dss, { vcName: ctx.vcName });
      return { title: `${ctx.corpName} — 데이터스토어 점검(판정이 있는 것만)`, note: '특수 기능 › 데이터스토어·경로 점검과 같은 판정',
        head: [...vcCol(ctx), '데이터스토어', '유형', '용량 GB', '사용 GB', '미할당 약정 GB', 'VM 수', '가장 높은 심각도', '판정 코드'],
        rows: (r.rows || []).map((x) => [...vcCell(ctx, x.vcenterId), x.name, x.type, gb(x.capacityGB), gb(x.usedGB), gb(x.uncommittedGB), numOrNull(x.vmCount), sevTone(x.sev), codes(x.findings)]),
        empty: '판정이 붙은 데이터스토어가 없습니다.' };
    } },
    { name: '경로 점검', run: async () => {
      const { analyzePaths } = await import('../dscfg/analyze.js');
      const r = analyzePaths(ctx.hosts.filter((h) => !ctx.unread.has(h.vcenterId)), { vcName: ctx.vcName, onlyIssues: true });
      return { title: `${ctx.corpName} — 멀티패스 경로 점검(문제 있는 호스트만)`, note: `호스트 ${r.coverage?.hosts ?? '—'}대 중 경로를 읽은 호스트 ${r.coverage?.read ?? '—'}대`,
        head: [...vcCol(ctx), '호스트', '클러스터', '끊긴 경로', '단일 경로 장치', '경로 정책', '읽은 시각'],
        rows: (r.rows || []).map((x) => [...vcCell(ctx, x.vcenterId), x.name, x.cluster, { v: numOrNull(x.dead), tone: x.dead > 0 ? 'bad' : undefined }, { v: numOrNull(x.singlePath), tone: x.singlePath > 0 ? 'warn' : undefined },
          Object.entries(x.policies || {}).map(([k, n]) => `${k} ${n}`).join(', '), tsText(x.at)]),
        empty: '끊긴 경로 · 단일 경로가 있는 호스트가 없습니다.' };
    } },
    { name: '스토리지 장비', run: async () => {
      if (!ctx.dcId) return noDc('스토리지 장비');
      const { listDevices } = await needRegistry('../storage/registry.js', '스토리지 장비');
      const { latestMapByDevice } = await import('../storage/latestSnapshots.js');
      const { localSnapshots } = await import('../storage/store.js');
      const { edgeStorageSnapshots } = await import('../central/storageEdge.js');
      const latest = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]);
      const devs = listDevices().filter((d) => String(d.datacenterId || '') === ctx.dcId);
      return { title: `${ctx.corpName} — 스토리지 장비`, note: `DataCenter ${ctx.dcName} 의 장비 · 관리 주소와 수집 오류 원문은 싣지 않습니다`,
        head: ['장비', '종류', '켜짐', '버전', '시리얼', '전체 TiB', '사용 TiB', '사용률 %', '노드', '이상 노드', '미해결 경보', '마지막 수집', '수집 상태'],
        rows: devs.map((d) => { const s = latest.get(d.id) || null; return [devName(d), d.type, d.enabled === false ? '아니오' : '예', s?.version || null, s?.serial || null,
          tib(s?.capacity?.totalBytes), tib(s?.capacity?.usedBytes), pctTone(s?.capacity?.pct), numOrNull(s?.nodes?.count), numOrNull(s?.nodes?.unhealthy),
          numOrNull(s?.alerts?.unresolved), tsText(s?.collectedAt), failState(s)]; }),
        empty: '이 법인에 등록된 스토리지 장비가 없습니다.' };
    } },
    { name: '스토리지 주간 사용량', run: async () => {
      if (!ctx.dcId) return noDc('스토리지 주간 사용량');
      await needRegistry('../storage/registry.js', '스토리지 장비');
      const { loadUsageReport } = await import('../storage/usageData.js');
      const rep = await ctx.shared.once('usageReport', () => loadUsageReport({ gran: 'weekly', count: 12, admin: false, now: ctx.now }));
      if (!rep?.ok) throw new Error('스토리지 등록부를 읽지 못함');
      const periods = rep.periods || [];
      const rows = [];
      for (const d of (rep.devices || []).filter((x) => String(x.datacenterId || '') === ctx.dcId)) {
        periods.forEach((p, i) => { const c = d.cells?.[i]; rows.push([devName(d), d.type, p.label || p.key, tib(c?.totalBytes), tib(c?.usedBytes), pctTone(c?.pct), c ? (c.exact === false ? '이전 관측 사용(≈)' : '그 주 관측') : { v: '관측 없음', tone: 'muted' }]); });
      }
      return { title: `${ctx.corpName} — 스토리지 주간 사용량(최근 ${periods.length}주)`, note: '특수 기능 › 스토리지 사용량 보고서(주간)와 같은 값 · 관측이 없는 주는 ‘—’',
        head: ['장비', '종류', '주차', '전체 TiB', '사용 TiB', '사용률 %', '값'], rows, empty: '이력이 있는 장비가 없습니다.' };
    } },
  ];
  return tableFile(parts, [
    ['데이터스토어', 'vCenter 화면 › 데이터스토어 · 특수 기능 › vCenter별 스토리지', '용량 · 여유가 ‘—’ 이면 vCenter 가 값을 주지 않은 것입니다(0 이 아닙니다).'],
    ['데이터스토어 점검 · 경로 점검', '특수 기능 › 데이터스토어·경로 점검', '판정 코드는 그 화면의 코드와 같습니다.'],
    ['스토리지 장비 · 주간 사용량', '특수 기능 › 스토리지 모니터링 · 스토리지 사용량 보고서', '장비는 DataCenter(법인) 기준으로 고릅니다. 수집 실패 사유(장비 주소가 들어 있다)는 포탈 화면에서 보십시오. 스토리지 증가량(1일~1년)은 특수 기능 › 스토리지 증가량에서 보십시오.'],
  ], { signal });
}

/* ── 06 네트워크 · 전원 장비 (법인) ─────────────────────────────────────────── */
async function networkFile(ctx, edition, { signal }) {
  if (!ctx.dcId) return { state: 'none', note: NO_DC, rows: 0 };
  const devName = await devNamer(ctx, edition);
  const parts = [
    { name: 'Arista 장비', run: async () => {
      const { listDeviceRows } = await import('../cvp/db.js');
      const { listServers } = await needRegistry('../cvp/registry.js', 'CVP 서버');
      const { corpResolver, rowOwnerOf } = await import('../cvp/overview.js');
      const { partsSummary, bgpSummary } = await import('../cvp/parse.js');
      const { listDatacenters } = await import('../datacenter/store.js');
      const all = await ctx.shared.once('cvpRows', async () => {
        const servers = listServers(); const own = rowOwnerOf(servers); const corp = corpResolver(servers, listDatacenters());
        const r = await listDeviceRows({});
        if (r?.unavailable) throw new Error('CVP DB 를 쓸 수 없음');
        return (r.rows || []).filter(own).map((d) => ({ ...d, corpId: String(corp(d.cvpId)?.corpId || '') }));
      });
      const rows = all.filter((d) => d.corpId === ctx.dcId).map((d) => {
        const ps = (() => { try { return partsSummary(d.partsList); } catch { return null; } })();
        const bg = (() => { try { return bgpSummary(d.bgpPeers); } catch { return null; } })();
        return [devName({ name: d.hostname, host: d.mgmtIp || d.ip || '', type: 'cvp', id: d.serial || d.deviceId || '' }), d.model, d.serial, d.eosVersion, d.streaming == null ? null : d.streaming ? '예' : { v: '아니오', tone: 'warn' },
          numOrNull(ps?.ok), numOrNull(ps?.warn), numOrNull(ps?.fault ?? ps?.bad), numOrNull(d.ports?.up), numOrNull(d.ports?.down), numOrNull(d.ports?.total),
          numOrNull(bg?.established), numOrNull(bg?.down), pctTone(d.cpuPct), pctTone(d.memPct), tsText(d.collectedAt)];
      });
      return { title: `${ctx.corpName} — Arista 장비(CVP)`, note: `DataCenter ${ctx.dcName} · 관리 주소는 싣지 않습니다`,
        head: ['호스트명', '모델', '시리얼', 'EOS', '스트리밍', '파트 정상', '파트 주의', '파트 장애', '포트 up', '포트 down', '포트 전체', 'BGP established', 'BGP down', 'CPU %', '메모리 %', '수집 시각'],
        rows, empty: '이 법인의 CVP 장비가 없습니다.' };
    } },
    { name: 'SAN 스위치', run: async () => {
      const { listDevices } = await needRegistry('../sanswitch/registry.js', 'SAN 스위치');
      const { localSnapshots } = await import('../sanswitch/store.js');
      const { edgeSanSwitchSnapshots } = await import('../central/sanSwitchEdge.js');
      const latest = new Map();
      for (const s of [...localSnapshots(), ...edgeSanSwitchSnapshots()]) { const p = latest.get(s.deviceId); if (!p || (s.collectedAt || 0) > (p.collectedAt || 0)) latest.set(s.deviceId, s); }
      const rows = listDevices().filter((d) => String(d.datacenterId || '') === ctx.dcId).map((d) => {
        const s = latest.get(d.id) || null;
        return [devName(d), d.type, d.enabled === false ? '아니오' : '예', s?.model || null, s?.fabricOs || null, s?.serial || null, s?.switchState || null,
          numOrNull(s?.ports?.total), numOrNull(s?.ports?.online), numOrNull(s?.ports?.offline), numOrNull(s?.ports?.faulty), numOrNull(s?.ports?.free), pctTone(s?.ports?.usedPct),
          s?.health?.status || null, tsText(s?.collectedAt), failState(s)];
      });
      return { title: `${ctx.corpName} — SAN 스위치`, note: `DataCenter ${ctx.dcName} · 관리 주소와 수집 오류 원문은 싣지 않습니다`,
        head: ['스위치', '종류', '켜짐', '모델', 'FOS', '시리얼', '상태', '포트 전체', '온라인', '오프라인', '장애', '빈 포트', '사용률 %', '헬스', '수집 시각', '수집 상태'],
        rows, empty: '이 법인에 등록된 SAN 스위치가 없습니다.' };
    } },
    { name: 'PDU', run: async () => {
      const { listDevices } = await needRegistry('../pdu/registry.js', 'PDU');
      const { localSnapshots } = await import('../pdu/poller.js');
      const { edgePduSnapshots } = await import('../central/pduEdge.js');
      const { summarize } = await import('../pdu/types.js');
      const latest = new Map();
      for (const s of [...localSnapshots(), ...edgePduSnapshots()]) { const p = latest.get(s.id); if (!p || (s.collectedAt || 0) > (p.collectedAt || 0)) latest.set(s.id, s); }
      const rows = listDevices().filter((d) => String(d.datacenterId || '') === ctx.dcId).map((d) => {
        const s = latest.get(d.id) || null;
        let m = null; try { m = s ? summarize(s) : null; } catch { m = null; }
        return [devName(d), d.enabled === false ? '아니오' : '예', numOrNull(m?.units), numOrNull(m?.powerW), numOrNull(m?.energyKwh), numOrNull(m?.tempMaxC), numOrNull(m?.humidityAvgPct),
          tsText(s?.collectedAt), failState(s)];
      });
      return { title: `${ctx.corpName} — PDU`, note: `DataCenter ${ctx.dcName} · 관리 주소와 수집 오류 원문은 싣지 않습니다`,
        head: ['PDU', '켜짐', '유닛', '전력 W', '누적 kWh', '최고 온도 ℃', '평균 습도 %', '수집 시각', '수집 상태'], rows, empty: '이 법인에 등록된 PDU 가 없습니다.' };
    } },
  ];
  return tableFile(parts, [
    ['Arista 장비', '특수 기능 › Arista CloudVision (CVP)', 'CVP 서버가 지정된 DataCenter 로 법인을 고릅니다.'],
    ['SAN 스위치', '특수 기능 › SAN 스위치 모니터링', '포트별 사용량 · 수집 실패 사유는 그 화면에서 보십시오.'],
    ['PDU', '특수 기능 › PDU 정보', '값이 ‘—’ 이면 아직 읽지 못한 것입니다.'],
  ], { signal });
}

/* ── 08 IP 스캔 (법인 — 스캔한 엣지가 속한 DataCenter) ──────────────────────── */
const lowerBound = (arr, x) => { let lo = 0; let hi = arr.length; while (lo < hi) { const m = (lo + hi) >>> 1; if (arr[m] < x) lo = m + 1; else hi = m; } return lo; };
/**
 * 스캔 결과를 엣지 · 대역으로 나눈다(순수 — 테스트가 부른다). agents: [{name, ranges[]}] · results: scanResultList 모양.
 * 대역마다 결과를 다 훑지 않는다(반증 F6 — 10만 개 × 400 대역 8.5초 동기) — 엣지별로 IP 숫자 순으로 한 번 정렬하고 대역은 이진 탐색.
 * 시트 이름은 겹치지 않게 미리 정한다(반증 F13 — 같은 대역 · '(대역 밖)' 이 두 엣지에 있으면 링크가 한 시트를 가리켰다).
 * @returns {{ sheets: Array<{agent, range, name, ips, rows}>, summary: any[][] }}
 */
export async function scanSheetsOf(agents, results, { checkRange, ipNum, ledgerIps = new Set(), hist = () => null, maybeYield = null } = {}) {
  const histOf = typeof hist === 'function' ? hist : (ip) => hist[ip] || null;
  const pause = typeof maybeYield === 'function' ? maybeYield : async () => {};
  const byAgent = new Map();
  for (let i = 0; i < results.length; i++) {
    const r = results[i]; const k = String(r.agent || '').toLowerCase(); if (!byAgent.has(k)) byAgent.set(k, []); byAgent.get(k).push(r);
    if ((i & 4095) === 4095) await pause();
  }
  const out = [];
  for (const a of agents) {
    const src = byAgent.get(String(a.name || '').toLowerCase()) || [];
    const list = [];
    for (let i = 0; i < src.length; i++) { const n = ipNum(src[i].ip); if (n != null) list.push({ x: src[i], n }); if ((i & 4095) === 4095) await pause(); }
    list.sort((p, q) => p.n - q.n);
    await pause();
    const nums = list.map((e) => e.n);
    const ranges = (Array.isArray(a.ranges) ? a.ranges : []).map((spec) => ({ spec: String(spec), r: checkRange(spec) })).filter((x) => x.r?.ok);
    const used = new Uint8Array(list.length);
    for (const { spec, r } of ranges) {
      const from = lowerBound(nums, r.lo); const to = lowerBound(nums, r.hi + 1);
      const ips = [];
      for (let i = from; i < to; i++) { ips.push(list[i].x); used[i] = 1; }
      out.push({ agent: a.name, range: spec, ips });
    }
    const rest = []; for (let i = 0; i < list.length; i++) if (!used[i]) rest.push(list[i].x);
    if (rest.length) out.push({ agent: a.name, range: '(대역 밖)', ips: rest });
  }
  const agentText = (g) => (g === '__local__' ? '중앙' : g);
  const dupRange = new Map(); for (const s of out) dupRange.set(s.range, (dupRange.get(s.range) || 0) + 1);
  const names = uniqueSheetNames(out.map((s) => (dupRange.get(s.range) > 1 ? `${agentText(s.agent)}_${s.range}` : s.range).replace(/\//g, '_')), ['대역 목록', '읽는 법']);
  const summary = [];
  for (let i = 0; i < out.length; i++) {
    const s = out[i];
    s.name = names[i];
    let last = 0; let notIn = 0;
    s.rows = new Array(s.ips.length);
    for (let j = 0; j < s.ips.length; j++) {
      const x = s.ips[j];
      const h = histOf(x.ip) || {};
      const inLedger = ledgerIps.has(x.ip);
      if (!inLedger) notIn++;
      const ls = numOrNull(x.lastSeen) || 0; if (ls > last) last = ls;
      s.rows[j] = [x.ip, x.hostname || null, h.status ? { v: h.status, tone: h.status === 'up' ? 'ok' : 'muted' } : null, (x.openPorts || []).join(' ') || null, (x.services || []).join(' ') || null,
        tsText(h.firstSeen), tsText(x.lastSeen || h.lastSeen), agentText(x.agent), inLedger ? '있음' : { v: '없음', tone: 'warn' }];
      if ((j & 2047) === 2047) await pause();
    }
    summary.push([agentText(s.agent), s.range, s.ips.length, notIn, last ? tsText(last) : null]);
    await pause();
  }
  return { sheets: out, summary };
}
async function ipScanFile(ctx, { signal }) {
  if (!ctx.dcId) return { state: 'none', note: NO_DC, rows: 0 };
  const { listScanAgents, scanResultListAsync, ipHistoryEntry } = await import('../ipam/scanStore.js');
  const { currentScanDatacenters } = await import('../ipam/scanDatacenterSource.js');
  const { checkRangeSpec } = await import('../ipam/rangeSyntax.js');
  const { ipToNum } = await import('../util/ipv4.js');
  const { createYielder } = await import('../util/timeSlice.js');
  const { scanSettingsLoadError } = await import('../ipam/scanStore.js');
  const sErr = scanSettingsLoadError();
  if (sErr) return { state: 'unread', rows: null, note: `IP 스캔 설정을 읽지 못했습니다(${sErr.readError ? '읽기 오류' : '손상'}) — 스캔 엣지를 ‘없음’ 으로 채우지 않았습니다` };
  const dcm = currentScanDatacenters(ctx.snap.vcenters || []);
  const inErr = Object.keys(dcm.inputs?.errors || {});
  if (inErr.length) return { state: 'unread', rows: null, note: `스캔 엣지의 법인 판정 입력(${inErr.join(' · ')})을 읽지 못했습니다 — 스캔 엣지를 ‘없음’ 으로 채우지 않았습니다` };
  const dcMap = dcm.map;
  const names = new Map(listScanAgents().map((a) => [String(a.name || '').toLowerCase(), a]));
  for (const k of dcMap.keys()) if (!names.has(k)) names.set(k, { name: k, ranges: [] });
  const agents = [...names.entries()].filter(([k]) => String(dcMap.get(k)?.datacenterId || '') === ctx.dcId).map(([, a]) => a);
  if (!agents.length) return { state: 'none', note: `DataCenter ${ctx.dcName} 에 속한 스캔 엣지가 없습니다.`, rows: 0 };
  const keys = new Set(agents.map((a) => String(a.name || '').toLowerCase()));
  // 스캔 목록은 회차에 한 번 · 양보판으로(반증 F6 — 동기 Object.values 20만 개 150ms × 법인 28곳)
  const all = await ctx.shared.once('scanList', async () => (await scanResultListAsync(createYielder(10))) || []);
  const results = all.filter((r) => keys.has(String(r.agent || '').toLowerCase()));
  const ledger = await ledgerIps(ctx);
  const { sheets, summary } = await scanSheetsOf(agents, results, { checkRange: (s) => checkRangeSpec(s), ipNum: ipToNum, ledgerIps: ledger, hist: (ip) => ipHistoryEntry(ip), maybeYield: createYielder(10) });
  // '대장' 대조는 읽은 vCenter 의 대장만 본다 — 못 읽은 vCenter 의 주소는 '없음' 으로 보일 수 있다(그 사실을 밝히고 '일부' 로)
  const ledgerPartial = ctx.unread.size > 0;
  const head = ['IP', '호스트명', '상태', '열린 포트', '서비스', '처음 관측', '마지막 관측', '수집 엣지', '대장'];
  const tableSheets = [
    { name: '대역 목록', title: `${ctx.corpName} — IP 스캔 대역 목록`, note: `DataCenter ${ctx.dcName} 에 속한 스캔 엣지 ${agents.length}곳 · 대역 이름을 누르면 그 시트로 갑니다`,
      head: ['엣지', '대역', '응답 IP', '대장에 없는 IP', '마지막 관측'],
      rows: summary.map((r, i) => [r[0], { v: r[1], link: sheets[i].name }, r[2], { v: r[3], tone: r[3] > 0 ? 'warn' : undefined }, r[4]]) },
    ...sheets.map((s) => ({ name: s.name, title: `${s.agent === '__local__' ? '중앙' : s.agent} · ${s.range}`, note: '상태 up = 최근 스캔에 응답 · down = 한동안 응답 없음 · 대장 ‘없음’ = 스캔에는 보이는데 IP 대장에 없는 주소',
      bands: [['스캔(지금의 스캔 보고 CSV 8열)', 8, 'FFDBE5F1', 'FF1E3A5F'], ['대조', 1, 'FFFEF3C7', 'FF92400E']], head, rows: s.rows, empty: '이 대역에서 응답한 IP 가 없습니다.' })),
    { name: '읽는 법', title: '읽는 법', head: ['시트', '포탈에서 같은 값을 보는 곳', '알아 둘 것'], freezeCols: 0, rows: [
      ['대역 목록 · 대역별 시트', 'IP관리 › 스캔', '스캔한 엣지가 속한 DataCenter(법인) 기준으로 고릅니다(엣지의 법인은 스캔 설정의 지정 → 자동 판정 순).'],
      ['대장', 'IP관리 › IP 대장', '‘있음’ = 그 IP 가 이 법인 vCenter 의 IP 대장(VM · 호스트 · 수동 등록)에 있습니다. 스캔 발견만 있는 주소는 ‘없음’ 입니다.'],
    ] },
  ];
  const out = await renderTableWorkbook({ sheets: tableSheets }, { signal });
  return { state: ledgerPartial ? 'partial' : 'ok', buffer: out.buffer, rows: results.length,
    note: [`스캔 대역 ${sheets.length}개`, ledgerPartial ? `⚠ ‘대장’ 대조는 읽은 vCenter 의 IP 대장만 봤습니다 — 못 읽은 vCenter(${[...ctx.unread.keys()].map((id) => ctx.vcName.get(id)).join(' · ')})의 주소는 ‘없음’ 으로 보일 수 있습니다` : ''].filter(Boolean).join(' · ') };
}

/* ── 09 백업 (법인) ────────────────────────────────────────────────────────── */
const VSTATE = Object.freeze({ ok: '정상', run: '실행 중', wait: '대기' });
async function backupFile(ctx, { signal }) {
  const { veeamVmViews } = await import('../veeam/vmViewProvider.js');
  const verdict = (vw) => {
    if (!vw || vw.v === undefined) return { text: { v: '모름', tone: 'muted' }, stale: null };
    if (vw.v === null) return { text: { v: '없음', tone: 'warn' }, stale: true };
    const lb = numOrNull(vw.v.lb);
    const old = lb == null || ctx.now - lb > STALE_BACKUP_DAYS * DAY;
    return { text: old ? { v: `${STALE_BACKUP_DAYS}일 넘음`, tone: 'warn' } : { v: VSTATE[vw.v.state] || '있음', tone: 'ok' }, stale: old };
  };
  const rows = []; const stale = []; let unknown = 0; const unreadVc = []; const linked = [];
  for (const vc of readVcs(ctx)) {
    const vms = ctx.vms.filter((v) => v.vcenterId === vc.id);
    const views = await veeamVmViews(vc, vms, SYSTEM_REQ, { now: ctx.now });
    if (!views) { unreadVc.push(vc.name || vc.id); continue; }
    linked.push(views.linked !== false);
    for (const vm of vms.filter((v) => !v.template).sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true }))) {
      const vw = views.byId?.get(vm.id) || null;
      const vd = verdict(vw);
      if (vd.stale == null) unknown++;
      const row = [...vcCell(ctx, vc.id), vm.name, String(vm.folder || '').split('/').filter((x) => x && x !== 'vm').join('/') || null, powerText(vm.powerState), vm.guestOS || null, gb(vm.storageGB),
        vd.text, tsText(vw?.v?.lb), vw?.v?.lastResult || null, Array.isArray(vw?.v?.jobs) ? vw.v.jobs.map((j) => (typeof j === 'string' ? j : j?.name)).filter(Boolean).join('; ') || null : null,
        numOrNull(vw?.v?.rp), tsText(vw?.s?.ev?.ts)];
      rows.push(row);
      if (vd.stale) stale.push(row);
    }
  }
  if (!ctx.vcs.length) return { state: 'none', note: '이 법인에 vCenter 가 없습니다.', rows: 0 };
  if (!rows.length && (unreadVc.length || ctx.unread.size)) return { state: 'unread', note: ['Veeam 판정을 읽지 못했습니다', unreadVc.join(' · '), unreadNote(ctx)].filter(Boolean).join(' — '), rows: null };
  const head = [...vcCol(ctx), 'VM', '폴더', '전원', 'Guest OS', '용량 GB', 'Veeam 백업', '마지막 백업', '마지막 결과', '잡', '복원 지점', '최근 백업 스냅샷'];
  const partNote = [unreadVc.length ? `Veeam 판정을 읽지 못한 vCenter: ${unreadVc.join(' · ')}` : '', unreadOnlyNote(ctx)].filter(Boolean).join(' · ');
  const r = await tableFile([
    { name: 'VM 백업 상태', run: () => ({ title: `${ctx.corpName} — VM 백업 상태(Veeam)`, note: [`Veeam 연동 ${linked.length && linked.every(Boolean) ? '됨' : linked.some(Boolean) ? '일부' : '안 됨(스냅샷 이벤트만)'} · ‘모름’ = 판정할 근거가 없음`, partNote].filter(Boolean).join(' · '),
      partial: !!partNote, head, rows, empty: 'VM 이 없습니다.' }) },
    { name: '백업 안 된 VM', run: () => ({ title: `${ctx.corpName} — 백업 안 된 VM`, note: `Veeam 백업이 없거나 마지막 백업이 ${STALE_BACKUP_DAYS}일을 넘은 VM · 판정 근거가 없는 VM ${unknown}대는 넣지 않았습니다(0 이 아니라 모름)`,
      head, rows: stale, empty: '해당하는 VM 이 없습니다.' }) },
  ], [
    ['VM 백업 상태', 'Backup 현황 › Detail', 'VM 목록 내보내기와 같은 판정(Veeam 연동 대조 · vCenter 스냅샷 이벤트)입니다.'],
    ['백업 안 된 VM', 'Backup 현황 › Summary', `이 파일의 기준은 ‘Veeam 백업 없음 또는 ${STALE_BACKUP_DAYS}일 넘음’ 입니다. Summary 화면의 조건과 다를 수 있습니다. Bareos 백업은 Backup 현황 › Bareos 법인별에서 보십시오(이 파일에 넣지 않았습니다).`],
  ], { signal });
  return { ...r, rows: rows.length, note: [r.note, partNote].filter(Boolean).join(' · ') };
}

/* ── 10 만료 · 점검 (법인) ─────────────────────────────────────────────────── */
async function checksFile(ctx, { signal }) {
  const vcs = readVcs(ctx);
  if (!vcs.length) return { state: ctx.vcs.length ? 'unread' : 'none', note: ctx.vcs.length ? unreadNote(ctx) : '이 법인에 vCenter 가 없습니다.', rows: null };
  const vms = ctx.vms.filter((v) => !ctx.unread.has(v.vcenterId));
  const hosts = ctx.hosts.filter((h) => !ctx.unread.has(h.vcenterId));
  const parts = [
    { name: '라이선스 만료', run: async () => {
      const { vcListItems, vcListUnread } = await import('../corelicense/analyze.js');
      const { licenseExpiryStatus, licenseFamilyOf } = await import('../util/licenseExpiry.js');
      const ST = { expired: { v: '만료', tone: 'bad' }, expiring: { v: '임박(90일)', tone: 'warn' }, ok: { v: '정상', tone: 'ok' }, perpetual: '영구' };
      const rows = []; const unread = [];
      for (const vc of ctx.vcs) {
        const u = vcListUnread(vc, 'licenses');
        const items = vcListItems(vc, 'licenses');
        if (u && u.why !== 'disabled' && !items.length) { unread.push(`${vc.name || vc.id}(${u.why})`); continue; }
        for (const l of items) {
          const ts = l.expires ? (Date.parse(l.expires) || null) : null; const st = licenseExpiryStatus(ts);
          rows.push([...vcCell(ctx, vc.id), l.name || l.edition || '(이름 없음)', licenseFamilyOf(`${l.name} ${l.edition} ${l.product}`), l.edition || null, l.product || null, numOrNull(l.total), numOrNull(l.used), ts ? localStamp(ts).slice(0, 10) : '없음(영구)', ST[st.status] || st.status, numOrNull(st.daysLeft)]);
        }
      }
      if (!rows.length && unread.length) throw new Error(`라이선스를 읽지 못함 — ${unread.join(' · ')}`);
      return { title: `${ctx.corpName} — 라이선스 만료`, note: ['vCenter LicenseManager 의 키 · 키 값은 싣지 않습니다', unread.length ? `⚠ 읽지 못한 vCenter: ${unread.join(' · ')}` : ''].filter(Boolean).join(' · '),
        partial: unread.length > 0, head: [...vcCol(ctx), '라이선스', '제품군', '에디션', '제품', '수량', '사용', '만료일', '상태', '남은 일수'], rows, empty: '라이선스가 없습니다.' };
    } },
    { name: '인증서 만료', run: async () => {
      const { certStatus } = await import('../security/certMonitor.js');
      const st = certStatus();
      const ids = new Set(ctx.vcs.map((v) => v.id));
      const rows = (st?.items || []).filter((c) => c.kind === 'vcenter' && ids.has(c.id)).map((c) => [...vcCell(ctx, c.id), c.name, c.cn || null, c.issuer || null, c.validTo ? localStamp(Date.parse(c.validTo)).slice(0, 10) : null,
        { v: numOrNull(c.daysLeft), tone: numOrNull(c.daysLeft) != null && c.daysLeft < 30 ? 'bad' : numOrNull(c.daysLeft) != null && c.daysLeft < 90 ? 'warn' : undefined }, c.selfSigned ? '자체 서명' : '아니오', c.status || null, c.error ? '점검 실패(사유는 포탈 화면)' : null]);
      return { title: `${ctx.corpName} — 인증서 만료(vCenter)`, note: `인증서 만료 감시의 마지막 점검 ${tsText(st?.at)}`, head: [...vcCol(ctx), '대상', 'CN', '발급자', '만료일', '남은 일수', '자체 서명', '상태', '오류'], rows, empty: '이 법인 vCenter 의 인증서 점검 결과가 없습니다.' };
    } },
    { name: '스냅샷', run: () => {
      const rows = vms.filter((v) => numOrNull(v.snapshotCount) > 0).map((v) => { const old = numOrNull(v.snapshotOldestTs); const age = old ? Math.floor((ctx.now - old) / DAY) : null;
        return [...vcCell(ctx, v.vcenterId), v.name, v.host || null, v.cluster || null, powerText(v.powerState), numOrNull(v.snapshotCount), gb(v.snapshotSizeGB), tsText(old), { v: age, tone: age != null && age >= 30 ? 'warn' : undefined },
          Array.isArray(v.snapshotNames) ? v.snapshotNames.slice(0, 10).join('; ') : null]; }).sort((a, b) => (numOrNull(b.at(-2)?.v) ?? -1) - (numOrNull(a.at(-2)?.v) ?? -1));
      return { title: `${ctx.corpName} — 스냅샷 있는 VM`, note: ['30일 넘은 스냅샷은 주황', unreadNote(ctx)].filter(Boolean).join(' · '), partial: ctx.unread.size > 0,
        head: [...vcCol(ctx), 'VM', '호스트', '클러스터', '전원', '스냅샷 수', '크기 GB', '가장 오래된 것', '경과 일수', '이름'], rows, empty: '스냅샷이 있는 VM 이 없습니다.' };
    } },
    { name: 'VM 구성 점검', run: async () => {
      const { analyzeVmHygiene } = await import('../vmhygiene/analyze.js');
      const { loadVmHygieneSettings } = await import('../vmhygiene/settings.js');
      const r = analyzeVmHygiene(vms, loadVmHygieneSettings(), { vcName: ctx.vcName, now: ctx.now });
      const list = Array.isArray(r.allRows) ? r.allRows : r.rows || [];
      return { title: `${ctx.corpName} — VM 구성 점검(판정이 있는 VM)`, note: `구성 캐시를 읽은 VM ${r.coverage?.cfg ?? '—'}대 · 읽지 못한 VM ${r.coverage?.notCollected ?? '—'}대`,
        head: [...vcCol(ctx), 'VM', '호스트', '클러스터', '전원', '가장 높은 심각도', '판정 코드', '예외'], rows: list.map((x) => [...vcCell(ctx, x.vcenterId), x.name, x.host || null, x.cluster || null, powerText(x.powerState), sevTone(x.worst), codes(x.findings), x.excepted ? '예' : '아니오']),
        empty: '판정이 있는 VM 이 없습니다.' };
    } },
    { name: '호스트 구성 점검', run: async () => {
      const { analyzeHostCfg } = await import('../hostcfg/analyze.js');
      const r = analyzeHostCfg(hosts, { vcName: ctx.vcName });
      return { title: `${ctx.corpName} — ESXi 호스트 구성 · 보안 점검`, note: `호스트 ${r.coverage?.hosts ?? hosts.length}대`, head: [...vcCol(ctx), '호스트', '클러스터', '버전', '빌드', '가장 높은 심각도', '판정 코드', '읽은 시각'],
        rows: (r.rows || []).map((x) => [...vcCell(ctx, x.vcenterId), x.name, x.cluster || null, x.version || null, x.build || null, sevTone(x.sev), codes(x.findings), tsText(x.at)]), empty: '판정이 있는 호스트가 없습니다.' };
    } },
    { name: '버전 · EOL', run: async () => {
      const { computeCompliance, esxiSupportStatus } = await import('../reports/compliance.js');
      const c = computeCompliance({ vms, hosts }, { now: ctx.now });
      const vcOfVm = new Map(vms.map((v) => [v.id, v.vcenterId]));
      const ESXI = { eol: { v: '지원 종료', tone: 'bad' }, ending: { v: '6개월 안 종료', tone: 'warn' }, supported: { v: '지원', tone: 'ok' }, unknown: '모름' };
      const rows = [
        ...hosts.map((h) => { const s = esxiSupportStatus(h.version, ctx.now); return [...vcCell(ctx, h.vcenterId), 'ESXi 호스트', h.name, `ESXi ${h.version || '?'}${h.build ? ` · ${h.build}` : ''}`, ESXI[s.status] || s.status, s.eol || null]; }),
        ...(c.tools?.needUpgrade || []).map((v) => [...vcCell(ctx, v.vcenterId || vcOfVm.get(v.id)), 'VMware Tools', v.name, v.toolsVersion || null, { v: '업그레이드 필요', tone: 'warn' }, v.status]),
        ...(c.hwVersion?.old || []).map((v) => [...vcCell(ctx, v.vcenterId || vcOfVm.get(v.id)), 'VM 하드웨어 버전', v.name, v.hwVersion || null, { v: '구버전', tone: 'warn' }, null]),
      ];
      return { title: `${ctx.corpName} — 버전 · 지원 종료`, note: `Tools 업그레이드 필요 ${c.summary?.toolsNeedUpgrade ?? '—'}대 · 구버전 HW ${c.summary?.oldHwVms ?? '—'}대 · 목록은 각 500개까지`,
        head: [...vcCol(ctx), '구분', '대상', '버전', '판정', '종료일 · 상태'], rows, empty: '해당 항목이 없습니다.' };
    } },
    { name: '중복 IP', run: () => {
      const byIp = new Map();
      for (const v of vms) for (const ip of [...new Set([...(Array.isArray(v.ipAddresses) ? v.ipAddresses : []), v.ipAddress].filter(Boolean))]) { if (!byIp.has(ip)) byIp.set(ip, []); byIp.get(ip).push(v); }
      const rows = [...byIp.entries()].filter(([, l]) => l.length > 1).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
        .map(([ip, l]) => [ip, l.length, l.map((v) => `${v.name}(${powerText(v.powerState)}${ctx.multi ? ` · ${ctx.vcName.get(v.vcenterId)}` : ''})`).join('; ')]);
      return { title: `${ctx.corpName} — 중복 IP(이 법인 안)`, note: 'VMware Tools 가 보고한 IP 기준 · 다른 법인과의 중복은 특수 기능 › 중복 IP 찾기', head: ['IP', 'VM 수', 'VM'], rows, empty: '중복 IP 가 없습니다.' };
    } },
  ];
  return tableFile(parts, [
    ['라이선스 만료', '특수 기능 › 라이선스 만료일 확인', 'NSX · Horizon 라이선스는 법인 단위가 아니라 넣지 않았습니다.'],
    ['인증서 만료', '특수 기능 › 인증서 만료 감시', '이 법인 vCenter 의 인증서만 넣었습니다(NSX 는 법인 단위가 아닙니다). 점검 실패 사유는 포탈 화면에서 보십시오.'],
    ['스냅샷', '특수 기능 › 스냅샷 나이 감시', '경과 일수 = 가장 오래된 스냅샷부터 지금까지.'],
    ['VM 구성 점검 · 호스트 구성 점검', '특수 기능 › VM 구성 점검 · ESXi 호스트 구성 점검', '판정 코드는 그 화면의 코드와 같습니다.'],
    ['버전 · EOL', '특수 기능 › 버전/패치 준수', 'ESXi 지원 종료일은 그 화면의 표와 같습니다. 6개월 안에 끝나면 주황.'],
    ['중복 IP', '특수 기능 › 중복 IP 찾기', '이 법인 안의 중복만입니다.'],
  ], { signal });
}

/* ── 11 주간 변경 (법인) ───────────────────────────────────────────────────── */
async function changesFile(ctx, { signal }) {
  if (!ctx.vcs.length) return { state: 'none', note: '이 법인에 vCenter 가 없습니다.', rows: 0 };
  const since = ctx.now - CHANGE_DAYS * DAY;
  const { getLogsDb } = await import('../logs/db.js');
  const { LIFE_TYPES, parseDetail } = await import('../vmchanges/eventDetail.js');
  const { eventNotCollectedMap } = await import('../logs/coverage.js');
  const db = await getLogsDb();
  const ids = ctx.vcs.map((v) => v.id);
  let nc = new Map(); try { nc = eventNotCollectedMap(); } catch { nc = new Map(); }
  const off = ids.filter((id) => nc.get(id));
  const note = `최근 ${CHANGE_DAYS}일 · vCenter 이벤트 기준${off.length ? ` · ⚠ 이벤트를 지금 수집하지 않는 vCenter: ${off.map((id) => ctx.vcName.get(id)).join(' · ')} — 그 vCenter 의 빈 목록은 ‘변경 없음’ 이 아닙니다` : ''}`;
  const READ = 20_000;
  return tableFile([
    { name: 'VM 생성 · 삭제', run: async () => {
      const rows = await db.opsEventsAsync({ vcenterIds: ids, since, types: [...LIFE_TYPES] }, READ + 1);
      const KIND = { VmCreatedEvent: '생성', VmClonedEvent: '복제', VmDeployedEvent: '템플릿 배포', VmRegisteredEvent: '등록', VmRemovedEvent: '삭제', VmRenamedEvent: '이름 변경' };
      return { title: `${ctx.corpName} — VM 생성 · 삭제`, note: rows.length > READ ? `${note} · ⚠ ${READ}건까지만 읽었습니다` : note, partial: off.length > 0 || rows.length > READ,
        head: ['시각', ...vcCol(ctx), 'VM', '종류', '사용자', '호스트', '데이터스토어', '원본', '이전 이름', '새 이름', '메시지'],
        rows: rows.slice(0, READ).map((r) => { const d = parseDetail(r.detail) || {}; return [tsText(r.ts), ...vcCell(ctx, r.vcenterId), r.entity, KIND[r.type] || r.type, r.user || null, d.host || null, d.ds || null, d.source || null, d.oldName || null, d.newName || null, String(r.message || '').slice(0, 300) || null]; }),
        empty: '이 기간에 생성 · 삭제 이벤트가 없습니다.' };
    } },
    { name: 'VM 이동 · 구성 변경', run: async () => {
      const rows = await db.trackedEventsAsync({ vcenterIds: ids, since }, READ + 1);
      return { title: `${ctx.corpName} — VM 이동 · 구성 변경`, note: rows.length > READ ? `${note} · ⚠ ${READ}건까지만 읽었습니다` : note, partial: off.length > 0 || rows.length > READ,
        head: ['시각', ...vcCol(ctx), '대상', '이벤트', '사용자', '메시지'],
        rows: rows.slice(0, READ).map((r) => [tsText(r.ts), ...vcCell(ctx, r.vcenterId), r.entity, r.type, r.user || null, String(r.message || '').slice(0, 300) || null]),
        empty: '이 기간에 이동 · 구성 변경 이벤트가 없습니다.' };
    } },
  ], [
    ['VM 생성 · 삭제', '특수 기능 › VM 생성·삭제 이력', '생성 · 복제 · 배포 · 등록 · 삭제 · 이름 변경 이벤트입니다.'],
    ['VM 이동 · 구성 변경', '특수 기능 › VM 이동·구성 변경 이력', 'vMotion · 사양 변경 · 권한 변경 등 추적 이벤트 원문입니다.'],
  ], { signal });
}

/* ── 12 전력 (법인 — 판본별: 일반 판본은 주소로 된 서버 이름을 가린다 · 반증 F1) ─────────── */
async function powerData(ctx) {
  return ctx.shared.once('powerTotal', async () => {
    const { allMeasuredPower } = await import('../idrac/service.js');
    const { buildPowerTotal } = await import('../power/total.js');
    const { listDatacenters } = await import('../datacenter/store.js');
    const errors = [];
    let servers = []; let network = []; let storage = [];
    try { await needRegistry('../idrac/registry.js', '서버 분석(iDRAC)'); servers = await allMeasuredPower({ hosts: ctx.snap.hosts || [] }); } catch (e) { errors.push(`서버: ${noteText(e)}`); }
    try {
      const { listDeviceRows } = await import('../cvp/db.js');
      const { listServers } = await needRegistry('../cvp/registry.js', 'CVP 서버');
      const { corpResolver, rowOwnerOf } = await import('../cvp/overview.js');
      const sv = listServers(); const own = rowOwnerOf(sv); const corp = corpResolver(sv, listDatacenters());
      const r = await listDeviceRows({});
      network = (r.rows || []).filter(own).map((d) => ({ ...d, corp: corp(d.cvpId) }));
    } catch (e) { errors.push(`네트워크: ${noteText(e)}`); }
    try {
      const { listDevices } = await needRegistry('../storage/registry.js', '스토리지 장비');
      const { latestMapByDevice } = await import('../storage/latestSnapshots.js');
      const { localSnapshots } = await import('../storage/store.js');
      const { edgeStorageSnapshots } = await import('../central/storageEdge.js');
      const byId = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]);
      storage = listDevices().map((d) => ({ ...d, snap: byId.get(d.id) || null }));
    } catch (e) { errors.push(`스토리지: ${noteText(e)}`); }
    const dcName = new Map(listDatacenters().map((d) => [String(d.id), d.name || String(d.id)]));
    return { t: buildPowerTotal({ servers, network, storage, dcOfVc: (v) => String(ctx.assign[v] || ''), dcName, now: ctx.now, itemMax: 100_000 }), errors };
  });
}
async function powerFile(ctx, edition, { signal }) {
  if (!ctx.dcId) return { state: 'none', note: NO_DC, rows: 0 };
  const { t, errors } = await powerData(ctx);
  const mask = edition === 'admin' ? (v) => v : await addressMask(ctx);
  const devName = await devNamer(ctx, edition);
  // 반증 3회차 D4: 전력 항목(power/total.js)에는 host 가 없다 — 등록부의 host 를 id 로 붙여 05 · 06 과 같은 판정으로 가린다.
  let stoHost = new Map();
  try { stoHost = new Map((await import('../storage/registry.js')).listDevices().map((d) => [String(d.id), d.host || ''])); } catch { stoHost = new Map(); }
  const mine = (x) => String(x?.corpId || '') === ctx.dcId;
  const corpRow = (t.byCorp || []).find(mine) || null;
  const items = [
    ...(t.servers?.items || []).filter(mine).map((x) => ['서버', mask(x.name), numOrNull(x.watts), x.source || null, tsText(x.ts)]),
    ...(t.network?.items || []).filter(mine).map((x) => ['네트워크', devName({ name: x.name, host: x.host || '', type: 'cvp', id: x.id || '' }), numOrNull(x.watts), x.basis || x.model || null, tsText(x.ts)]),
    ...(t.storage?.items || []).filter(mine).map((x) => ['스토리지', devName({ name: x.name, host: x.host || stoHost.get(String(x.id)) || '', type: x.type || '', id: x.id || '' }), numOrNull(x.watts), x.type || null, tsText(x.ts)]),
  ];
  const r = await tableFile([
    { name: '전력 합계', run: () => ({ title: `${ctx.corpName} — 소비 전력 합계`, note: `${errors.length ? `⚠ 일부 못 읽음(${errors.join(' · ')}) — 합계는 읽은 것만` : '읽은 장비의 실측 합'} · vCenter 추정 전력은 합계에 넣지 않습니다(전체 소비 전력 화면과 같은 규칙)`,
      partial: errors.length > 0, head: ['구분', 'W'], rows: corpRow ? [['서버', numOrNull(corpRow.servers)], ['네트워크', numOrNull(corpRow.network)], ['스토리지', numOrNull(corpRow.storage)], [{ v: '합계', tone: 'bold' }, { v: numOrNull(corpRow.total), tone: 'bold' }]] : [],
      empty: '이 법인에서 전력을 읽은 장비가 없습니다.' }) },
    { name: '장비별 전력', run: () => ({ title: `${ctx.corpName} — 장비별 소비 전력`, note: `값이 없는 장비는 목록에 없습니다(0 W 로 채우지 않습니다)${edition === 'admin' ? '' : ' · 주소로 된 서버 이름은 관리자 판본에만'}`, head: ['구분', '장비', 'W', '근거', '읽은 시각'], rows: items, empty: '전력을 읽은 장비가 없습니다.' }) },
  ], [['전력 합계 · 장비별 전력', '특수 기능 › 전체 소비 전력', '서버는 iDRAC 실측, 네트워크는 CVP PSU 입력 전력, 스토리지는 Unity 전원공급장치 값입니다.']], { signal });
  return { ...r, note: [r.note, errors.join(' · ')].filter(Boolean).join(' · '), rows: items.length };
}

/* ── 00 README ─────────────────────────────────────────────────────────────── */
/**
 * 목차 · 지난주와 달라진 것 · 못 읽은 자료 · 판본 안내 · 읽는 법.
 * @param {object} ctx @param {'admin'|'normal'} edition @param {Array<{key,fileKey,name,state,rows,note}>} files 다른 파일 @param {object|null} changes @param {object|null} prevCounts 그 판본의 지난 줄 수(fileKey → 수)
 */
export async function readmeFile(ctx, edition, files, changes, prevCounts, { signal } = {}) {
  const { STATE_TEXT } = await import('./mailHtml.js');
  const toneOf = (st) => (st === 'ok' ? 'ok' : st === 'partial' || st === 'oversize' || st === 'stale' ? 'warn' : st === 'unread' ? 'bad' : 'muted');
  const toc = files.map((f) => [f.name, fileOf(f.key)?.label || '', { v: STATE_TEXT[f.state] || f.state, tone: toneOf(f.state) }, numOrNull(f.rows), numOrNull(prevCounts?.[f.fileKey || f.key]), fileOf(f.key)?.src || null, f.note || null]);
  const chRows = changes ? [
    ['새 VM', changes.vmAdded.length, changes.vmAdded.slice(0, 200).join('; ') || null],
    ['없어진 VM', changes.vmRemoved.length, changes.vmRemoved.slice(0, 200).join('; ') || null],
    ['새 호스트', changes.hostAdded.length, changes.hostAdded.join('; ') || null],
    ['없어진 호스트', changes.hostRemoved.length, changes.hostRemoved.join('; ') || null],
  ] : [];
  const bad = [
    ...files.filter((f) => BAD_STATES.includes(f.state)).map((f) => [f.name, { v: STATE_TEXT[f.state], tone: toneOf(f.state) }, f.note || null]),
    ...[...(ctx.stale || new Map())].map(([id, st]) => [`vCenter ${ctx.vcName.get(id) || id}`, { v: STATE_TEXT.stale, tone: 'warn' }, `${STALE_TEXT[st.reason] || st.reason}${st.since ? ` · ${localStamp(st.since)}` : ''} — 이 vCenter 의 값은 그때의 값입니다`]),
    ...(ctx.disabledVcs || []).map((v) => [`vCenter ${v.name || v.id}`, { v: '비활성(뺌)', tone: 'muted' }, '비활성 vCenter 라 그 vCenter 의 VM · 가상화 호스트 · IP 대장 · 데이터스토어 · GPU · 백업 · 점검 · 변경은 넣지 않았습니다(부분 합이 아닙니다). 그 vCenter 에 귀속된 물리 서버(03) · 장비 전력(12)은 실재하는 장비라 넣었습니다.']),
  ];
  const adminOnly = FILES.filter((f) => f.adminParts).map((f) => [f.name, f.adminParts, edition === 'admin' ? { v: '넣음', tone: 'ok' } : { v: '뺌 · 가림', tone: 'muted' }]);
  const vcLine = ctx.vcs.length ? `vCenter ${ctx.vcs.map((v) => v.name || v.id).join(' · ')}` : 'vCenter 없음';
  const sheets = [
    { name: '목차', title: `${ctx.corpName} — 인프라 자산 목록(${EDITION_TEXT[edition]})`, note: `기준 ${localStamp(ctx.now)} (포탈 시각) · ${vcLine}${ctx.dcName ? ` · DataCenter ${ctx.dcName}` : ''}`,
      head: ['파일', '내용', '상태', '줄 수', '지난 발송 줄 수', '출처(포탈 메뉴)', '비고'], rows: toc, freezeCols: 1 },
    { name: '지난주와 달라진 것', title: '지난 발송과 달라진 것', note: changes ? `지난 발송 ${localStamp(changes.since)} 와 비교${changes.skippedVcs?.length ? ` · 비교하지 않은 vCenter(이번에 못 읽음 · 법인에서 빠짐): ${changes.skippedVcs.join(' · ')}` : ''}` : '지난 발송 기록이 없어 다음 회차부터 적습니다.',
      head: ['구분', '수', '이름'], rows: chRows, empty: '비교할 지난 발송 기록이 없습니다.' },
    { name: '못 읽은 자료', title: '못 읽었거나 뺀 자료 · 오래된 값', note: '0 으로 채우거나 지난주 값을 대신 넣지 않았습니다. ‘오래된 값’ 은 그 vCenter 의 마지막 수신 값입니다.', head: ['파일 · vCenter', '상태', '사유'], rows: bad, empty: '못 읽은 자료가 없습니다.' },
    { name: '판본 안내', title: `이 파일은 ${EDITION_TEXT[edition]}입니다`, note: '하드웨어(iDRAC) 정보와 주소로 된 서버 이름은 판본이 ‘관리자’ 인 담당자에게만 보냅니다.', head: ['파일', '관리자 판본에만 들어가는 것', '이 파일'], rows: adminOnly },
    { name: '읽는 법', title: '읽는 법', head: ['표기', '뜻'], freezeCols: 0, rows: [
      ['—', '값을 읽지 못했거나 값이 없습니다. 0 이 아닙니다.'],
      ['수집 안 됨', '그 값을 아직 모으지 않았습니다(VM 파일). 0 이나 ‘없음’ 이 아닙니다.'],
      ['≥ 숫자', '일부 값을 못 읽은 부분 합입니다.'],
      ['_<vCenter> 가 붙은 파일', '법인에 vCenter 가 둘 이상이면 VM · 가상화 호스트 · IP 대장은 vCenter 마다 한 파일입니다. 나머지 파일은 시트에 vCenter 열이 있습니다.'],
      ['시각', '포탈 시각(기본 한국 시각)입니다.'],
      ['각 파일의 ‘읽는 법’ 시트', '포탈에서 같은 값을 보는 메뉴와 판정 기준이 적혀 있습니다.'],
    ] },
  ];
  const out = await renderTableWorkbook({ sheets }, { signal });
  return { key: 'readme', fileKey: 'readme', name: fileOf('readme').name, state: 'ok', buffer: out.buffer, rows: null };
}

/* ── 지난 발송과 비교 ──────────────────────────────────────────────────────── */
/** 이번 목록(vCenter 마다 id → 이름) — 다음 회차 비교용. 못 읽은 vCenter 는 지난 표식을 그대로 이어 받는다(반증 F5 — 장애 주의 빈 표식이 다음 주 '전부 새 VM' 을 만들었다). */
export function inventoryMarks(ctx, prev = null) {
  const pick = (list) => Object.fromEntries(list.filter((x) => x && x.id && !x.template).map((x) => [String(x.id), String(x.name || x.id).slice(0, 120)]));
  const vcs = {};
  for (const vc of ctx.vcs) {
    if (ctx.unread.has(vc.id) || ctx.stale?.has(vc.id)) { if (prev?.vcs?.[vc.id]) vcs[vc.id] = prev.vcs[vc.id]; continue; }
    vcs[vc.id] = { vms: pick(ctx.vms.filter((v) => v.vcenterId === vc.id)), hosts: pick(ctx.hosts.filter((h) => h.vcenterId === vc.id)) };
  }
  return { at: ctx.now, vcs };
}
/** 지난 표식과 이번 표식 비교(순수). 지난 것이 없으면 null. 이번에 못 읽은 vCenter · 지난 기록이 없는 vCenter 는 비교하지 않는다. */
export function diffMarks(prev, cur, unread = new Set()) {
  if (!prev || typeof prev !== 'object' || !prev.vcs || !cur?.vcs) return null;
  const out = { since: prev.at, vmAdded: [], vmRemoved: [], hostAdded: [], hostRemoved: [], skippedVcs: [] };
  let compared = 0;
  for (const [vcId, c] of Object.entries(cur.vcs)) {
    const p = prev.vcs[vcId];
    if (!p || unread.has(vcId)) { if (unread.has(vcId)) out.skippedVcs.push(vcId); continue; }
    compared++;
    for (const [k, list] of [['vm', 'vms'], ['host', 'hosts']]) {
      const a = p[list] || {}; const b = c[list] || {};
      for (const id of Object.keys(b)) if (!(id in a)) out[`${k}Added`].push(b[id]);
      for (const id of Object.keys(a)) if (!(id in b)) out[`${k}Removed`].push(a[id]);
    }
  }
  for (const vcId of Object.keys(prev.vcs)) if (!(vcId in cur.vcs) && !unread.has(vcId)) out.skippedVcs.push(vcId);   // 법인에서 빠진 vCenter — '전부 없어짐' 으로 세지 않는다
  if (!compared) return null;
  for (const k of ['vmAdded', 'vmRemoved', 'hostAdded', 'hostRemoved']) out[k].sort();
  return out;
}

/* ── 법인 하나: 파일 전부 ─────────────────────────────────────────────────── */
/** 파일 빌더 — perVc: vCenter 마다 · edition: 판본마다(일반 판본은 관리자 전용 부분을 빼거나 가린다). */
const BUILDERS = Object.freeze({
  vm: { fn: (ctx, vc, e, o) => vmFile(ctx, vc, e, o), perVc: true, edition: true },
  host: { fn: (ctx, vc, e, o) => hostFile(ctx, vc, e, o), perVc: true, edition: true },
  phys: { fn: (ctx, _vc, e, o) => physFile(ctx, e, o), edition: true },
  gpu: { fn: (ctx) => gpuFile(ctx), inv: true },
  storage: { fn: (ctx, _vc, e, o) => storageFile(ctx, e, o), edition: true, inv: true },
  network: { fn: (ctx, _vc, e, o) => networkFile(ctx, e, o), edition: true },
  ipLedger: { fn: (ctx, vc, _e, o) => ipLedgerFile(ctx, vc, o), perVc: true },
  ipScan: { fn: (ctx, _vc, _e, o) => ipScanFile(ctx, o) },
  backup: { fn: (ctx, _vc, _e, o) => backupFile(ctx, o), inv: true },
  checks: { fn: (ctx, _vc, _e, o) => checksFile(ctx, o), inv: true },
  changes: { fn: (ctx, _vc, _e, o) => changesFile(ctx, o) },
  power: { fn: (ctx, _vc, e, o) => powerFile(ctx, e, o), edition: true },
});
export const BUILDER_KEYS = Object.freeze(Object.keys(BUILDERS));

/**
 * 법인 하나의 파일(판본별). 파일 하나가 던져도 다른 파일은 만든다(그 파일은 '못 읽음').
 * @param {object} ctx corpContext 결과 @param {Array<'admin'|'normal'>} editions
 * @param {{ signal?:AbortSignal, prevMarks?:object|null, prevCounts?:Record<string,object>|null, onStep?:(key)=>void }} [o] prevCounts = 판본 → (fileKey → 줄 수)
 * @returns {Promise<{ editions: Record<string, object[]>, kpis: Record<string, object>, marks:object, changes:object|null, counts: Record<string, object> }>}
 */
export async function buildCorpFiles(ctx, editions, { signal = null, prevMarks = null, prevCounts = null, onStep = null } = {}) {
  const on = ctx.settings.files || {};
  // 반증 2회차 N10: vCenter 이름 앞 40자가 같으면 압축 파일 안 이름이 겹쳐 회차 전체가 던졌다 — 겹치면 꼬리(_2 · _3)를 붙인다.
  const usedNames = new Set();
  const uniqName = (n) => { let out = n; let i = 2; while (usedNames.has(out.toLowerCase())) out = n.replace(/\.xlsx$/, `_${i++}.xlsx`); usedNames.add(out.toLowerCase()); return out; };
  const perEd = Object.fromEntries(editions.map((e) => [e, []]));
  const aborted = () => { if (signal?.aborted) throw Object.assign(new Error('멈춤'), { code: 'aborted' }); };
  const run = async (key, vc, edition) => {
    onStep?.(key);
    try { return await BUILDERS[key].fn(ctx, vc, edition, { signal }); } catch (e) {
      if (e?.code === 'aborted' || signal?.aborted) throw e;
      console.warn(`[asset-mail] ${ctx.corpName} ${key}${vc ? `(${vc.name || vc.id})` : ''} 실패: ${noteText(e)}`);
      return { state: 'unread', rows: null, note: noteText(e) };
    }
  };
  for (const key of BUILDER_KEYS) {
    aborted();
    const meta = fileOf(key); const b = BUILDERS[key];
    const targets = b.perVc ? (ctx.vcs.length ? ctx.vcs : [null]) : [null];
    for (const vc of targets) {
      const name = uniqName(vc ? vcFileName(meta.name, vc, ctx.multi) : meta.name);
      const fileKey = vc ? `${key}@${vc.id}` : key;
      const base = { key, fileKey, name, vcId: vc?.id || null };
      let shared = null;
      for (const e of editions) {
        let r;
        if (on[key] === false) r = { state: 'off', rows: null, note: '' };
        else if (b.perVc && !vc) r = { state: 'none', rows: 0, note: '이 법인에 vCenter 가 없습니다.' };
        else if (vc && ctx.unread.has(vc.id)) r = { state: 'unread', rows: null, note: `인벤토리를 못 읽은 vCenter — ${UNREAD_TEXT[ctx.unread.get(vc.id)] || ctx.unread.get(vc.id)}(0 이 아닙니다)` };
        else if (b.edition) r = await run(key, vc, e);
        else r = shared || (shared = await run(key, vc, editions[0]));
        // 반증 3회차 D5: vCenter 인벤토리로 만든 법인 파일에 오래된 값의 vCenter 가 섞였으면 파일 상태도 '오래된 값'(01 · 02 · 07 과 같은 표시 — '일부 못 읽음' 이 아니다)
        if (b.inv && r.state === 'ok' && ctx.stale?.size) r = { ...r, state: 'stale', note: [r.note, staleNote(ctx)].filter(Boolean).join(' · ') };
        perEd[e].push({ ...base, ...r });
      }
    }
  }
  const marks = inventoryMarks(ctx, prevMarks);
  const changes = diffMarks(prevMarks, marks, notCurrentIds(ctx));
  if (changes) changes.skippedVcs = changes.skippedVcs.map((id) => ctx.vcName.get(id) || id);
  const out = {}; const kpis = {};
  const phys = await physData(ctx).catch(() => null);
  const readSet = new Set(readVcs(ctx).map((v) => v.id));
  for (const e of editions) {
    const files = perEd[e];
    out[e] = files;
    // KPI — 그 판본의 파일로 센다(반증 F7). 만들지 못한 · 해당 없는 자료는 '—'.
    const sumMade = (k) => { const fs = files.filter((f) => f.key === k && MADE_STATES.includes(f.state)); return fs.length ? fs.reduce((n, f) => n + (numOrNull(f.rows) || 0), 0) : null; };
    kpis[e] = {
      vms: readSet.size ? ctx.vms.filter((v) => readSet.has(v.vcenterId)).length : null,
      hosts: readSet.size ? ctx.hosts.filter((h) => readSet.has(h.vcenterId)).length : null,
      bareMetal: phys && !phys.serversErr ? phys.bm.length : null,
      physical: e === 'admin' && phys && !phys.serversErr ? phys.servers.length : null,
      scanUp: sumMade('ipScan'), ledger: sumMade('ipLedger'),
      partial: ctx.unread.size > 0, unreadVcs: [...ctx.unread.keys()].map((id) => ctx.vcName.get(id) || id),
      staleVcs: [...(ctx.stale || new Map())].map(([id, st]) => ({ name: ctx.vcName.get(id) || id, reason: st.reason, since: st.since ?? null })),
      disabledVcs: (ctx.disabledVcs || []).map((v) => v.name || v.id),
    };
  }
  // README 는 압축 묶기 뒤에(첨부에서 뺀 파일의 상태가 들어가게 — 반증 2회차 N11). 내려받기는 뺀 파일이 없으니 그대로 부른다.
  const readme = (edition, files) => readmeFile(ctx, edition, files, changes, prevCounts?.[edition] || null, { signal });
  return { editions: out, kpis, marks, changes, readme };
}
/** 만든(첨부에 들어가는) 파일의 상태 — 오래된 값도 만든 파일이다. */
export const MADE_STATES = Object.freeze(['ok', 'partial', 'stale']);
/** 00 README · 메일 본문의 '못 읽었거나 뺀 자료' 에 드는 상태. */
export const BAD_STATES = Object.freeze(['unread', 'partial', 'oversize', 'stale']);
/** 다음 회차 '지난 발송 줄 수' — 실제로 보낸(첨부에 든) 파일만(뺀 파일의 줄 수를 지난 발송으로 남기지 않는다 · 반증 2회차 N11). */
export const countsOf = (files) => Object.fromEntries((files || []).filter((f) => f.key !== 'readme' && MADE_STATES.includes(f.state)).map((f) => [f.fileKey || f.key, numOrNull(f.rows)]));

/** v3.86 오프라인 포함 전체 내보내기(invarchive/export.js)가 같은 빌더를 쓴다 — 엑셀 모양 · 판정 · 가림을 복제하지 않는다(빌더 한 벌). */
export { vmFile, hostFile, ipLedgerFile };
