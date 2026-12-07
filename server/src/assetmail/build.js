/**
 * assetmail/build.js — 법인(vCenter) 하나의 엑셀 13개를 만든다(인프라 자산 주간 메일).
 *
 * ── 원칙 ────────────────────────────────────────────────────────────────────────────────────────────
 *  · **판정을 새로 하지 않는다** — 이미 있는 화면 · 내보내기의 함수를 부른다(코어는 하나).
 *      01 VM = vcenter/vmExport.buildVmExportTable + vmExportXlsx.renderVmExportWorkbook(‘VM 전체 정보 내보내기’ 와 같은 파일 · 항목 전부)
 *      02 호스트 = vcenter/hostExport.buildHostExport + hostExportXlsx.renderHostExportWorkbook(‘호스트 · 클러스터 엑셀’ — 호스트별 시트)
 *      04 GPU = gpu/allocTree.buildGpuAllocTree + allocTreeXlsx.renderGpuAllocWorkbook(‘GPU 할당율’ 엑셀 — 계층 표 · 평면 표 · 안내)
 *      07 IP 대장 = ipam/ledger.buildSubnetSheetsAsync + ipam/excel.renderIpamWorkbook(IP관리 엑셀 — /24 대역마다 시트)
 *    나머지(00 · 03 · 05 · 06 · 08 · 09 · 10 · 11 · 12)는 지금 내보내기가 없어 그 화면의 판정 함수(dscfg · vmhygiene · hostcfg · compliance ·
 *    vmlife · vmchanges · power/total …)의 결과를 표로 옮긴다(assetmail/tableXlsx.js — 같은 팔레트).
 *  · **못 읽은 값은 0 이 아니다** — 시트를 만들지 못하면 그 시트 자리에 사유를 적고 파일 상태를 '일부 못 읽음' 으로, 파일 전체를 못 만들면
 *    '못 읽음' 으로 남긴다(00 목차 · 메일 본문이 밝힌다). 빈 목록과 못 읽음을 섞지 않는다.
 *  · **관리자 판본만**: iDRAC 하드웨어(02 호스트 시트의 하드웨어 묶음 · 03 하드웨어 열 · 03 ‘물리 서버 전체’ 시트). 일반 판본은 그 부분을
 *    빼고 00 의 ‘판본 안내’ 에 뺀 것을 적는다. 관리 주소(장비 IP)는 iDRAC 주소만 싣고 그것도 관리자 판본에만 — 스토리지 · 스위치 · PDU 주소는
 *    어떤 판본에도 싣지 않는다(메일은 포탈 밖으로 나간다). 비밀번호 · 계정은 어떤 시트에도 없다(등록부의 비밀 필드는 읽지 않는다).
 *  · 장비(스토리지 · CVP · SAN · PDU)는 vCenter 가 아니라 DataCenter(법인) 에 속한다 — 이 vCenter 가 지정된 DataCenter(datacenter/store
 *    assign)로 고른다. 지정이 없으면 '이 vCenter 가 DataCenter 에 지정되지 않아 장비를 고를 수 없음' 으로 적는다(다른 법인 장비를 섞지 않는다).
 *  · 무거운 일은 워커(엑셀 직렬화) · 양보판(IP 원장)으로 — 예약 시각에 포탈이 멈추지 않게. 법인은 하나씩 차례로 만든다(서비스가 직렬화).
 */
import { store } from '../store.js';
import { localStamp, DAY_OFFSET_MIN } from '../util/dayKey.js';
import { numOrNull } from '../util/numOrNull.js';
import { renderTableWorkbook, DASH } from './tableXlsx.js';
import { FILES, fileOf, EDITION_TEXT } from './rules.js';

const DAY = 86_400_000;
/** Veeam 판정 공급자가 읽는 요청 문맥 — 시스템 실행(전체 범위 · 관리자 판본). 범위 검사는 법인 단위로 여기서 이미 했다. */
export const SYSTEM_REQ = Object.freeze({ user: Object.freeze({ username: 'system', role: 'admin' }), ip: '', query: Object.freeze({}) });
export const CHANGE_DAYS = 7;
export const STALE_BACKUP_DAYS = 7;

const tsText = (t) => { const n = numOrNull(t); return n != null && n > 0 ? localStamp(n) : DASH; };
const gb = (v) => { const n = numOrNull(v); return n == null ? null : Math.round(n * 10) / 10; };
const tib = (bytes) => { const n = numOrNull(bytes); return n == null ? null : Math.round((n / 1024 ** 4) * 100) / 100; };
const pctTone = (p) => { const n = numOrNull(p); if (n == null) return null; const v = Math.round(n * 10) / 10; return { v, tone: n >= 90 ? 'bad' : n >= 80 ? 'warn' : undefined }; };
const sevTone = (s) => ({ v: s === 'crit' ? '위험' : s === 'warn' ? '경고' : s === 'info' ? '참고' : s || DASH, tone: s === 'crit' ? 'bad' : s === 'warn' ? 'warn' : undefined });
const codes = (fs) => (Array.isArray(fs) ? fs.map((f) => f?.code).filter(Boolean).join(', ') : '');
const powerText = (p) => ({ POWERED_ON: '켜짐', POWERED_OFF: '꺼짐', SUSPENDED: '일시 중지', poweredOn: '켜짐', poweredOff: '꺼짐', on: '켜짐', off: '꺼짐' }[p] || p || DASH);
const errText = (e) => String(e?.message || e || '알 수 없는 오류').replace(/\s+/g, ' ').slice(0, 200);

/* ── 법인 문맥 ─────────────────────────────────────────────────────────────── */

/**
 * 법인 하나의 입력(스냅샷 조각 · DataCenter · 공유 조회 결과의 지연 기억).
 * @param {object} vc 스냅샷의 vCenter @param {object} [o]
 */
export async function corpContext(vc, { snap = store.get(), now = Date.now(), settings = {} } = {}) {
  const { getDatacenterAssign, listDatacenters } = await import('../datacenter/store.js');
  let assign = {}; let dcs = [];
  try { assign = getDatacenterAssign() || {}; } catch { assign = {}; }
  try { dcs = listDatacenters() || []; } catch { dcs = []; }
  const dcId = String(assign[vc.id] || '');
  const dcName = dcId ? (dcs.find((d) => String(d.id) === dcId)?.name || dcId) : '';
  const memo = new Map();
  const once = (k, fn) => { if (!memo.has(k)) memo.set(k, Promise.resolve().then(fn)); return memo.get(k); };
  return {
    vc, snap, now, settings, dcId, dcName, assign,
    corpName: vc.name || vc.id,
    vms: (snap.vms || []).filter((v) => v.vcenterId === vc.id),
    hosts: (snap.hosts || []).filter((h) => h.vcenterId === vc.id),
    datastores: (snap.datastores || []).filter((d) => d.vcenterId === vc.id),
    vcName: new Map([[vc.id, vc.name || vc.id]]),
    once,
  };
}

const NO_DC = '이 vCenter 가 DataCenter(법인)에 지정되지 않아 장비를 고를 수 없습니다 — 설정 › DataCenter 에서 지정하십시오.';

/* ── 공용: 표 파일 ─────────────────────────────────────────────────────────── */

/**
 * 시트 공급자 목록 → 표 파일. 공급자가 던지면 그 시트 자리에 사유를 적는다(파일 상태 partial). 전부 던지면 unread.
 * @param {Array<{name:string, run:()=>Promise<object>|object}>} parts run 결과: { title?, note?, head, rows, bands?, empty? } 또는 null(이 시트 없음)
 * @param {Array<[string,string,string]>} guide 읽는 법 행 [시트, 출처, 알아 둘 것]
 */
export async function tableFile(parts, guide, { signal = null, creator } = {}) {
  const sheets = []; const failed = []; let rows = 0; let made = 0; const notes = [];
  for (const p of parts) {
    try {
      const r = await p.run();
      if (!r) continue;
      if (r.skipNote) { notes.push(r.skipNote); }
      sheets.push({ name: p.name, ...r });
      if (Array.isArray(r.rows)) rows += r.rows.length;
      made++;
    } catch (e) {
      failed.push(`${p.name}: ${errText(e)}`);
      sheets.push({ name: p.name, title: p.name, note: `못 읽음 — ${errText(e)}`, head: ['상태'], rows: [], empty: '이 시트의 자료를 읽지 못했습니다. 0 이나 지난주 값으로 채우지 않았습니다.' });
    }
  }
  if (!made) return { state: 'unread', note: failed.join(' · ') || '만들 시트가 없습니다.', rows: null };
  if (Array.isArray(guide) && guide.length) sheets.push({ name: '읽는 법', title: '읽는 법', head: ['시트', '포탈에서 같은 값을 보는 곳', '알아 둘 것'], rows: guide, freezeCols: 0 });
  const out = await renderTableWorkbook({ sheets, creator }, { signal });
  return { state: failed.length ? 'partial' : 'ok', buffer: out.buffer, rows, note: [...failed, ...notes].join(' · ') };
}

/* ── 01 VM ─────────────────────────────────────────────────────────────────── */
async function vmFile(ctx, _edition, { signal } = {}) {
  const { buildVmExportTable } = await import('../vcenter/vmExport.js');
  const { CATALOG_KEYS, GROUPS, tzName } = await import('../vcenter/vmExportCatalog.js');
  const { renderVmExportWorkbook, liveResultText } = await import('../vcenter/vmExportXlsx.js');
  const { veeamVmViews } = await import('../veeam/vmViewProvider.js');
  const { createYielder } = await import('../util/timeSlice.js');
  const sel = { keys: [...CATALOG_KEYS], live: ctx.settings.vmLive !== false, disk: 'slots', tagCols: true, target: 'all', folder: '', tmpl: true, prefName: '인프라 자산 메일(전체 항목)' };
  const table = await buildVmExportTable(ctx.vc.id, { ...sel, maybeYield: createYielder(15), summary: true, now: ctx.now,
    veeamViews: (vc, vms) => veeamVmViews(vc, vms, SYSTEM_REQ, { now: ctx.now }) });
  if (signal?.aborted) throw Object.assign(new Error('멈춤'), { code: 'aborted' });
  const out = await renderVmExportWorkbook({
    head: table.head, cells: table.cells, cols: table.cols, meta: table.meta, rowFolder: table.rowFolder, rowPower: table.rowPower, summary: table.summary,
    cond: { target: '전체 VM', items: sel.keys.length, groupNames: Object.fromEntries(GROUPS.map((g) => [g.id, g.name])), offsetLabel: tzName(table.meta.offsetMin), prefName: sel.prefName },
  }, { signal });
  const live = liveResultText(table.meta.live);
  const liveBad = table.meta.live && !['ok', 'off', 'unused'].includes(table.meta.live.state);
  return { state: liveBad ? 'partial' : 'ok', buffer: out.buffer, rows: table.meta.rows,
    note: liveBad ? `실시간 보강 ${live || '실패'} — UUID · NIC · 생성일 칸은 ‘수집 안 됨’` : '' };
}

/* ── 02 가상화 호스트 ───────────────────────────────────────────────────────── */
async function hostInputs(ctx) {
  return ctx.once('hostInputs', async () => {
    const { BOOT_DAYS, makeIdracFor, rebootsOf } = await import('../vcenter/hostExportInputs.js');
    const { veeamVmViews } = await import('../veeam/vmViewProvider.js');
    let reboots = null; let rebootErr = '';
    try { reboots = await rebootsOf(ctx.vc, ctx.hosts); } catch (e) { reboots = new Map(); rebootErr = errText(e); }
    let idracFor = null;
    try {
      const { listRegistry } = await import('../idrac/registry.js');
      const { allRemoteServers } = await import('../collector/remoteInventory.js');
      idracFor = makeIdracFor({ registry: listRegistry(), remote: allRemoteServers() });
    } catch { idracFor = () => undefined; }
    let veeam = null;
    try { veeam = await veeamVmViews(ctx.vc, ctx.vms, SYSTEM_REQ, { now: ctx.now }); } catch { veeam = null; }
    return { BOOT_DAYS, reboots, rebootErr, idracFor, veeam };
  });
}
async function hostFile(ctx, edition, { signal } = {}) {
  const { buildHostExport, HOST_EXPORT_PARTS, HOSTS_MAX } = await import('../vcenter/hostExport.js');
  const { renderHostExportWorkbook } = await import('../vcenter/hostExportXlsx.js');
  const { tzName } = await import('../vcenter/vmExportCatalog.js');
  if (!ctx.hosts.length) return { state: 'none', note: '이 vCenter 에 호스트가 없습니다(또는 아직 읽지 못했습니다).', rows: 0 };
  if (ctx.hosts.length > HOSTS_MAX) return { state: 'unread', note: `호스트가 ${ctx.hosts.length}대라 한 파일(최대 ${HOSTS_MAX}대)에 담지 않았습니다 — vCenter 화면의 ‘호스트 · 클러스터 엑셀’ 에서 클러스터를 나눠 받으십시오.`, rows: null };
  const inp = await hostInputs(ctx);
  const admin = edition === 'admin';
  const parts = new Set(HOST_EXPORT_PARTS);
  if (!admin) parts.delete('hw');
  const payload = buildHostExport({ vc: ctx.vc, hosts: ctx.snap.hosts, vms: ctx.snap.vms, datastores: ctx.snap.datastores }, {
    clusters: null, parts, access: { hygiene: true, cluster: true, hw: admin },
    idracFor: admin ? inp.idracFor : null, reboots: inp.reboots, veeam: inp.veeam, offsetMin: DAY_OFFSET_MIN, bootDays: inp.BOOT_DAYS, now: ctx.now,
  });
  payload.meta.offsetLabel = tzName(DAY_OFFSET_MIN);
  if (!admin) payload.meta.omitted = { ...(payload.meta.omitted || {}), hw: '하드웨어(iDRAC) 정보는 관리자 판본에만 넣습니다(인프라 자산 메일 — 담당자의 판본).' };
  const out = await renderHostExportWorkbook(payload, { signal });
  return { state: inp.rebootErr ? 'partial' : 'ok', buffer: out.buffer, rows: payload.hosts.length, note: inp.rebootErr ? `최근 재부팅을 읽지 못함(${inp.rebootErr})` : '' };
}

/* ── 03 물리 서버 ──────────────────────────────────────────────────────────── */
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
async function physData(ctx) {
  return ctx.once('phys', async () => {
    const { getFleetInventory } = await import('../insights/fleetInventory.js');
    const { attributeBareMetalFromSnap } = await import('../idrac/corpAttribution.js');
    const { analysisServersWithRemote, invForServer } = await import('../insights/analysisServers.js');
    const fleet = await getFleetInventory(ctx.snap);
    const att = attributeBareMetalFromSnap(fleet?.bareMetal || [], ctx.snap);
    const bm = (Array.isArray(att?.bareMetal) ? att.bareMetal : []).filter((b) => b && b.vcenterId === ctx.vc.id);
    let servers = []; let serversErr = '';
    try {
      servers = analysisServersWithRemote().map(({ password: _p, ...s }) => s)
        .filter((s) => (s.vcenterId || s.mappedVcenterId) === ctx.vc.id || (ctx.dcId && String(s.datacenterId || '') === ctx.dcId && !(s.vcenterId || s.mappedVcenterId)));
    } catch (e) { serversErr = errText(e); }
    const byId = new Map(servers.map((s) => [String(s.id), s]));
    const byTag = new Map(); for (const s of servers) { const t = String(s.serviceTag || '').toLowerCase(); if (t && !byTag.has(t)) byTag.set(t, s); }
    const invOf = (s) => { try { return s ? invForServer(s) : null; } catch { return null; } };
    return { bm, servers, serversErr, byId, byTag, invOf };
  });
}
async function physFile(ctx, edition, { signal } = {}) {
  const admin = edition === 'admin';
  const P = await physData(ctx);
  const hostTags = new Set(ctx.hosts.map((h) => String(h.serviceTag || '').toLowerCase()).filter(Boolean));
  const bmKeys = new Set(P.bm.flatMap((b) => [String(b.serverId || ''), String(b.serviceTag || '').toLowerCase()]).filter(Boolean));
  const parts = [{
    name: '베어메탈',
    run: () => {
      const head = ['서버', '모델', '서비스태그', '법인(vCenter)', '법인 출처', '수집원', '전력 W', '분류 방식', '수집 엣지', ...(admin ? HW_HEAD : [])];
      const rows = P.bm.map((b) => {
        const s = P.byId.get(String(b.serverId || '')) || P.byTag.get(String(b.serviceTag || '').toLowerCase()) || null;
        return [b.name, b.model, b.serviceTag, b.vcenter || ctx.corpName, b.vcSource || null, b.source || null, numOrNull(b.watts), b.forced ? '수동 지정' : '자동',
          b.remoteAgent || null, ...(admin ? hwCells(P.invOf(s), s?.host) : [])];
      });
      return { title: `${ctx.corpName} — 베어메탈(가상화하지 않은 물리 서버)`, note: `통합 서버 인벤토리의 분류 · 전력 W 는 iDRAC 실측${admin ? ' · 뒤쪽 하드웨어 열은 서버 분석(iDRAC) 값' : ' · 하드웨어(iDRAC) 열은 관리자 판본에만'}`,
        bands: [['기본', 7, 'FFDBE5F1', 'FF1E3A5F'], ['분류', 2, 'FFE0E7FF', 'FF3730A3'], ...(admin ? [['하드웨어(iDRAC)', 12, 'FFFEF3C7', 'FF92400E'], ['상태', 3, 'FFFEE2E2', 'FF991B1B']] : [])],
        head, rows, empty: '이 법인으로 분류된 베어메탈 서버가 없습니다.' };
    },
  }];
  if (admin) {
    parts.push({
      name: '물리 서버 전체',
      run: () => {
        if (P.serversErr) throw new Error(`서버 분석 목록을 읽지 못함(${P.serversErr})`);
        const head = ['구분', '서버', '모델', '서비스태그', '법인(DataCenter)', '수집 경로', ...HW_HEAD];
        const kindOf = (s) => {
          const tag = String(s.serviceTag || '').toLowerCase();
          if (bmKeys.has(String(s.id)) || (tag && bmKeys.has(tag))) return { v: '베어메탈', tone: 'bold' };
          if (s.mappedVcenterId === ctx.vc.id || (tag && hostTags.has(tag))) return { v: '가상화 호스트', tone: 'bold' };
          return { v: '미분류', tone: 'warn' };
        };
        const rows = P.servers.map((s) => {
          const inv = P.invOf(s);
          return [kindOf(s), s.name || s.host, inv?.system?.model || s.model || null, s.serviceTag || inv?.system?.serviceTag || null,
            ctx.dcName || s.datacenterId || null, s.remote ? `엣지 위임(${s.collectorId || '엣지'})` : '중앙 직접', ...hwCells(inv, s.host)];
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
      : [['(관리자 판본만)', '—', '하드웨어(iDRAC) 열과 ‘물리 서버 전체’ 시트는 관리자 판본에만 들어갑니다.']]),
  ], { signal });
  return { ...r, rows: P.bm.length + (admin ? P.servers.length : 0) };
}

/* ── 04 GPU ────────────────────────────────────────────────────────────────── */
async function gpuFile(ctx) {  // (ctx, edition, o) — 판본 · signal 을 쓰지 않는다
  const { buildGpuAllocTree } = await import('../gpu/allocTree.js');
  const { renderGpuAllocWorkbook } = await import('../gpu/allocTreeXlsx.js');
  const { tzName } = await import('../vcenter/vmExportCatalog.js');
  const tree = buildGpuAllocTree(ctx.snap, { vcenterId: ctx.vc.id });
  const gpus = numOrNull(tree?.totals?.gpus) ?? 0;
  if (!tree?.vcenters?.length || !gpus) return { state: 'none', note: 'GPU 가 있는 호스트가 없습니다.', rows: 0 };
  const buffer = await renderGpuAllocWorkbook(tree, { stamp: localStamp(ctx.now), tz: tzName(DAY_OFFSET_MIN), scopeText: ctx.corpName }, { depth: 'vm', sheets: ['tree', 'flat', 'info'] });
  return { state: 'ok', buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer), rows: gpus };
}

/* ── 05 스토리지 ───────────────────────────────────────────────────────────── */
async function storageFile(ctx, _edition, { signal } = {}) {
  const parts = [
    { name: '데이터스토어', run: () => ({
      title: `${ctx.corpName} — 데이터스토어`, note: 'vCenter 인벤토리 · 사용률 80% 이상 주황 · 90% 이상 빨강',
      head: ['데이터스토어', '유형', '저장 위치', '용량 GB', '사용 GB', '여유 GB', '사용률 %', 'VM 수', '미할당 약정 GB', '접근 가능', 'SSD'],
      rows: [...ctx.datastores].sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true })).map((d) => [
        d.name, d.type || null, d.storageType || null, gb(d.capacityGB), gb(d.usedGB), gb(d.freeGB), pctTone(d.usagePct),
        numOrNull(d.dcfg?.vmCount), gb(d.dcfg?.uncommittedGB), d.accessible == null ? null : d.accessible ? '예' : { v: '아니오', tone: 'bad' }, d.ssd == null ? null : d.ssd ? '예' : '아니오']),
      empty: '이 vCenter 에서 읽은 데이터스토어가 없습니다.' }) },
    { name: '데이터스토어 점검', run: async () => {
      const { analyzeDatastores } = await import('../dscfg/analyze.js');
      const r = analyzeDatastores(ctx.datastores, { vcName: ctx.vcName });
      return { title: `${ctx.corpName} — 데이터스토어 점검(판정이 있는 것만)`, note: '특수 기능 › 데이터스토어·경로 점검과 같은 판정',
        head: ['데이터스토어', '유형', '용량 GB', '사용 GB', '미할당 약정 GB', 'VM 수', '가장 높은 심각도', '판정 코드'],
        rows: (r.rows || []).map((x) => [x.name, x.type, gb(x.capacityGB), gb(x.usedGB), gb(x.uncommittedGB), numOrNull(x.vmCount), sevTone(x.sev), codes(x.findings)]),
        empty: '판정이 붙은 데이터스토어가 없습니다.' };
    } },
    { name: '경로 점검', run: async () => {
      const { analyzePaths } = await import('../dscfg/analyze.js');
      const r = analyzePaths(ctx.hosts, { vcName: ctx.vcName, onlyIssues: true });
      return { title: `${ctx.corpName} — 멀티패스 경로 점검(문제 있는 호스트만)`, note: `호스트 ${r.coverage?.hosts ?? '—'}대 중 경로를 읽은 호스트 ${r.coverage?.read ?? '—'}대`,
        head: ['호스트', '클러스터', '끊긴 경로', '단일 경로 장치', '경로 정책', '읽은 시각'],
        rows: (r.rows || []).map((x) => [x.name, x.cluster, { v: numOrNull(x.dead), tone: x.dead > 0 ? 'bad' : undefined }, { v: numOrNull(x.singlePath), tone: x.singlePath > 0 ? 'warn' : undefined },
          Object.entries(x.policies || {}).map(([k, n]) => `${k} ${n}`).join(', '), tsText(x.at)]),
        empty: '끊긴 경로 · 단일 경로가 있는 호스트가 없습니다.' };
    } },
    { name: '스토리지 장비', run: async () => {
      if (!ctx.dcId) return { title: '스토리지 장비', note: NO_DC, head: ['상태'], rows: [], empty: NO_DC };
      const { listDevices } = await import('../storage/registry.js');
      const { latestMapByDevice } = await import('../storage/latestSnapshots.js');
      const { localSnapshots } = await import('../storage/store.js');
      const { edgeStorageSnapshots } = await import('../central/storageEdge.js');
      const latest = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]);
      const devs = listDevices().filter((d) => String(d.datacenterId || '') === ctx.dcId);
      return { title: `${ctx.corpName} — 스토리지 장비`, note: `DataCenter ${ctx.dcName} 의 장비 · 관리 주소는 싣지 않습니다`,
        head: ['장비', '종류', '켜짐', '버전', '시리얼', '전체 TiB', '사용 TiB', '사용률 %', '노드', '이상 노드', '미해결 경보', '마지막 수집', '수집 상태'],
        rows: devs.map((d) => { const s = latest.get(d.id) || null; return [d.name, d.type, d.enabled === false ? '아니오' : '예', s?.version || null, s?.serial || null,
          tib(s?.capacity?.totalBytes), tib(s?.capacity?.usedBytes), pctTone(s?.capacity?.pct), numOrNull(s?.nodes?.count), numOrNull(s?.nodes?.unhealthy),
          numOrNull(s?.alerts?.unresolved), tsText(s?.collectedAt), !s ? { v: '아직 수집 없음', tone: 'muted' } : s.ok === false ? { v: `실패: ${String(s.error || '').slice(0, 80)}`, tone: 'bad' } : { v: '정상', tone: 'ok' }]; }),
        empty: '이 법인에 등록된 스토리지 장비가 없습니다.' };
    } },
    { name: '스토리지 주간 사용량', run: async () => {
      if (!ctx.dcId) return { title: '스토리지 주간 사용량', note: NO_DC, head: ['상태'], rows: [], empty: NO_DC };
      const { loadUsageReport } = await import('../storage/usageData.js');
      const rep = await loadUsageReport({ gran: 'weekly', count: 12, admin: false, now: ctx.now });
      if (!rep?.ok) throw new Error('스토리지 등록부를 읽지 못함');
      const periods = rep.periods || [];
      const rows = [];
      for (const d of (rep.devices || []).filter((x) => String(x.datacenterId || '') === ctx.dcId)) {
        periods.forEach((p, i) => { const c = d.cells?.[i]; rows.push([d.name, d.type, p.label || p.key, tib(c?.totalBytes), tib(c?.usedBytes), pctTone(c?.pct), c ? (c.exact === false ? '이전 관측 사용(≈)' : '그 주 관측') : { v: '관측 없음', tone: 'muted' }]); });
      }
      return { title: `${ctx.corpName} — 스토리지 주간 사용량(최근 ${periods.length}주)`, note: '특수 기능 › 스토리지 사용량 보고서(주간)와 같은 값 · 관측이 없는 주는 ‘—’',
        head: ['장비', '종류', '주차', '전체 TiB', '사용 TiB', '사용률 %', '값'], rows, empty: '이력이 있는 장비가 없습니다.' };
    } },
  ];
  return tableFile(parts, [
    ['데이터스토어', 'vCenter 화면 › 데이터스토어 · 특수 기능 › vCenter별 스토리지', '용량 · 여유가 ‘—’ 이면 vCenter 가 값을 주지 않은 것입니다(0 이 아닙니다).'],
    ['데이터스토어 점검 · 경로 점검', '특수 기능 › 데이터스토어·경로 점검', '판정 코드는 그 화면의 코드와 같습니다.'],
    ['스토리지 장비 · 주간 사용량', '특수 기능 › 스토리지 모니터링 · 스토리지 사용량 보고서', '장비는 DataCenter(법인) 기준으로 고릅니다. 스토리지 증가량(1일~1년)은 이 파일에 넣지 않았습니다 — 특수 기능 › 스토리지 증가량에서 보십시오.'],
  ], { signal });
}

/* ── 06 네트워크 · 전원 장비 ───────────────────────────────────────────────── */
async function networkFile(ctx, _edition, { signal } = {}) {
  if (!ctx.dcId) return { state: 'none', note: NO_DC, rows: 0 };
  const noDc = (name) => ({ title: name, note: NO_DC, head: ['상태'], rows: [], empty: NO_DC });
  const parts = [
    { name: 'Arista 장비', run: async () => {
      if (!ctx.dcId) return noDc('Arista 장비');
      const { listDeviceRows } = await import('../cvp/db.js');
      const { listServers } = await import('../cvp/registry.js');
      const { corpResolver, rowOwnerOf } = await import('../cvp/overview.js');
      const { partsSummary, bgpSummary } = await import('../cvp/parse.js');
      const { listDatacenters } = await import('../datacenter/store.js');
      const servers = listServers();
      const own = rowOwnerOf(servers); const corp = corpResolver(servers, listDatacenters());
      const r = await listDeviceRows({});
      if (r?.unavailable) throw new Error('CVP DB 를 쓸 수 없음');
      const rows = (r.rows || []).filter(own).filter((d) => String(corp(d.cvpId)?.corpId || '') === ctx.dcId).map((d) => {
        const ps = (() => { try { return partsSummary(d.partsList); } catch { return null; } })();
        const bg = (() => { try { return bgpSummary(d.bgpPeers); } catch { return null; } })();
        return [d.hostname, d.model, d.serial, d.eosVersion, d.streaming == null ? null : d.streaming ? '예' : { v: '아니오', tone: 'warn' },
          numOrNull(ps?.ok), numOrNull(ps?.warn), numOrNull(ps?.fault ?? ps?.bad), numOrNull(d.ports?.up), numOrNull(d.ports?.down), numOrNull(d.ports?.total),
          numOrNull(bg?.established), numOrNull(bg?.down), pctTone(d.cpuPct), pctTone(d.memPct), tsText(d.collectedAt)];
      });
      return { title: `${ctx.corpName} — Arista 장비(CVP)`, note: `DataCenter ${ctx.dcName} · 관리 주소는 싣지 않습니다`,
        head: ['호스트명', '모델', '시리얼', 'EOS', '스트리밍', '파트 정상', '파트 주의', '파트 장애', '포트 up', '포트 down', '포트 전체', 'BGP established', 'BGP down', 'CPU %', '메모리 %', '수집 시각'],
        rows, empty: '이 법인의 CVP 장비가 없습니다.' };
    } },
    { name: 'SAN 스위치', run: async () => {
      if (!ctx.dcId) return noDc('SAN 스위치');
      const { listDevices } = await import('../sanswitch/registry.js');
      const { localSnapshots } = await import('../sanswitch/store.js');
      const { edgeSanSwitchSnapshots } = await import('../central/sanSwitchEdge.js');
      const latest = new Map();
      for (const s of [...localSnapshots(), ...edgeSanSwitchSnapshots()]) { const p = latest.get(s.deviceId); if (!p || (s.collectedAt || 0) > (p.collectedAt || 0)) latest.set(s.deviceId, s); }
      const rows = listDevices().filter((d) => String(d.datacenterId || '') === ctx.dcId).map((d) => {
        const s = latest.get(d.id) || null;
        return [d.name, d.type, d.enabled === false ? '아니오' : '예', s?.model || null, s?.fabricOs || null, s?.serial || null, s?.switchState || null,
          numOrNull(s?.ports?.total), numOrNull(s?.ports?.online), numOrNull(s?.ports?.offline), numOrNull(s?.ports?.faulty), numOrNull(s?.ports?.free), pctTone(s?.ports?.usedPct),
          s?.health?.status || null, tsText(s?.collectedAt), !s ? { v: '아직 수집 없음', tone: 'muted' } : s.ok === false ? { v: `실패: ${String(s.error || '').slice(0, 80)}`, tone: 'bad' } : { v: '정상', tone: 'ok' }];
      });
      return { title: `${ctx.corpName} — SAN 스위치`, note: `DataCenter ${ctx.dcName} · 관리 주소는 싣지 않습니다`,
        head: ['스위치', '종류', '켜짐', '모델', 'FOS', '시리얼', '상태', '포트 전체', '온라인', '오프라인', '장애', '빈 포트', '사용률 %', '헬스', '수집 시각', '수집 상태'],
        rows, empty: '이 법인에 등록된 SAN 스위치가 없습니다.' };
    } },
    { name: 'PDU', run: async () => {
      if (!ctx.dcId) return noDc('PDU');
      const { listDevices } = await import('../pdu/registry.js');
      const { localSnapshots } = await import('../pdu/poller.js');
      const { edgePduSnapshots } = await import('../central/pduEdge.js');
      const { summarize } = await import('../pdu/types.js');
      const latest = new Map();
      for (const s of [...localSnapshots(), ...edgePduSnapshots()]) { const p = latest.get(s.id); if (!p || (s.collectedAt || 0) > (p.collectedAt || 0)) latest.set(s.id, s); }
      const rows = listDevices().filter((d) => String(d.datacenterId || '') === ctx.dcId).map((d) => {
        const s = latest.get(d.id) || null;
        let m = null; try { m = s ? summarize(s) : null; } catch { m = null; }
        return [d.name, d.enabled === false ? '아니오' : '예', numOrNull(m?.units), numOrNull(m?.powerW), numOrNull(m?.energyKwh), numOrNull(m?.tempMaxC), numOrNull(m?.humidityAvgPct),
          tsText(s?.collectedAt), !s ? { v: '아직 수집 없음', tone: 'muted' } : s.ok === false ? { v: `실패: ${String(s.error || '').slice(0, 80)}`, tone: 'bad' } : { v: '정상', tone: 'ok' }];
      });
      return { title: `${ctx.corpName} — PDU`, note: `DataCenter ${ctx.dcName} · 관리 주소는 싣지 않습니다`,
        head: ['PDU', '켜짐', '유닛', '전력 W', '누적 kWh', '최고 온도 ℃', '평균 습도 %', '수집 시각', '수집 상태'], rows, empty: '이 법인에 등록된 PDU 가 없습니다.' };
    } },
  ];
  return tableFile(parts, [
    ['Arista 장비', '특수 기능 › Arista CloudVision (CVP)', 'CVP 서버가 지정된 DataCenter 로 법인을 고릅니다.'],
    ['SAN 스위치', '특수 기능 › SAN 스위치 모니터링', '포트별 사용량은 그 화면의 포트 사용 CSV 에서 보십시오.'],
    ['PDU', '특수 기능 › PDU 정보', '값이 ‘—’ 이면 아직 읽지 못한 것입니다.'],
  ], { signal });
}

/* ── 07 IP 대장 ────────────────────────────────────────────────────────────── */
async function ledgerRows(ctx) {
  return ctx.once('ledger', async () => {
    const { buildIpamRowsShared } = await import('../ipam/ledger.js');
    const snap = ctx.snap;
    return buildIpamRowsShared(snap, ctx.vc.id, null, { shouldCache: () => store.get() === snap });
  });
}
async function ipLedgerFile(ctx, _edition, { signal } = {}) {
  const { buildSubnetSheetsAsync } = await import('../ipam/ledger.js');
  const { renderIpamWorkbook } = await import('../ipam/excel.js');
  const snap = ctx.snap;
  const ledger = await ledgerRows(ctx);
  const sheets = await buildSubnetSheetsAsync(snap, { vcenterId: ctx.vc.id, allowed: null, ledger, cache: store.get() === snap, shouldCache: () => store.get() === snap });
  if (!sheets.length) return { state: 'none', note: '이 vCenter 의 IP 대역이 없습니다.', rows: 0 };
  const out = await renderIpamWorkbook(sheets, { signal, created: ctx.now });
  const rows = sheets.reduce((n, s) => n + (Array.isArray(s.rows) ? s.rows.filter((r) => r.status && r.status !== 'empty' && r.status !== 'network').length : 0), 0);
  return { state: 'ok', buffer: out.buffer, rows, note: `대역 ${sheets.length}개 · 대역마다 시트 1장` };
}

/* ── 08 IP 스캔 ────────────────────────────────────────────────────────────── */
/** 스캔 결과를 법인 엣지 · 대역으로 나눈다(순수 — 테스트가 부른다). agents: [{name, ranges[]}] · results: scanResultList 모양. */
export function scanSheetsOf(agents, results, { checkRange, ipNum, ledgerIps = new Set(), hist = {} } = {}) {
  const out = []; const summary = [];
  const byAgent = new Map();
  for (const r of results) { const k = String(r.agent || '').toLowerCase(); if (!byAgent.has(k)) byAgent.set(k, []); byAgent.get(k).push(r); }
  for (const a of agents) {
    const list = byAgent.get(String(a.name || '').toLowerCase()) || [];
    const ranges = (Array.isArray(a.ranges) ? a.ranges : []).map((spec) => ({ spec: String(spec), r: checkRange(spec) })).filter((x) => x.r?.ok);
    const used = new Set();
    for (const { spec, r } of ranges) {
      const ips = list.filter((x) => { const n = ipNum(x.ip); return n != null && n >= r.lo && n <= r.hi; });
      ips.forEach((x) => used.add(x.ip));
      out.push({ agent: a.name, range: spec, ips });
    }
    const rest = list.filter((x) => !used.has(x.ip));
    if (rest.length) out.push({ agent: a.name, range: '(대역 밖)', ips: rest });
  }
  for (const s of out) {
    s.rows = s.ips.sort((x, y) => (ipNum(x.ip) ?? 0) - (ipNum(y.ip) ?? 0)).map((x) => {
      const h = hist[x.ip] || {};
      const inLedger = ledgerIps.has(x.ip);
      return [x.ip, x.hostname || null, h.status ? { v: h.status, tone: h.status === 'up' ? 'ok' : 'muted' } : null, (x.openPorts || []).join(' ') || null, (x.services || []).join(' ') || null,
        tsText(h.firstSeen), tsText(x.lastSeen || h.lastSeen), x.agent === '__local__' ? '중앙' : x.agent, inLedger ? '있음' : { v: '없음', tone: 'warn' }];
    });
    summary.push([s.agent === '__local__' ? '중앙' : s.agent, s.range, s.ips.length, s.ips.filter((x) => !ledgerIps.has(x.ip)).length,
      tsText(Math.max(0, ...s.ips.map((x) => numOrNull(x.lastSeen) || 0)) || null)]);
  }
  return { sheets: out, summary };
}
async function ipScanFile(ctx, _edition, { signal } = {}) {
  if (!ctx.dcId) return { state: 'none', note: NO_DC, rows: 0 };
  const { listScanAgents, scanResultList, getIpHistoryMap } = await import('../ipam/scanStore.js');
  const { currentScanDatacenters } = await import('../ipam/scanDatacenterSource.js');
  const { checkRangeSpec } = await import('../ipam/rangeSyntax.js');
  const { ipToNum } = await import('../util/ipv4.js');
  const dcMap = currentScanDatacenters(ctx.snap.vcenters || []).map;
  const agentsAll = listScanAgents();
  const names = new Map(agentsAll.map((a) => [String(a.name || '').toLowerCase(), a]));
  for (const k of dcMap.keys()) if (!names.has(k)) names.set(k, { name: k, ranges: [] });
  const agents = [...names.entries()].filter(([k]) => String(dcMap.get(k)?.datacenterId || '') === ctx.dcId).map(([, a]) => a);
  if (!agents.length) return { state: 'none', note: `DataCenter ${ctx.dcName} 에 속한 스캔 엣지가 없습니다.`, rows: 0 };
  const keys = new Set(agents.map((a) => String(a.name || '').toLowerCase()));
  const results = scanResultList().filter((r) => keys.has(String(r.agent || '').toLowerCase()));
  const led = await ledgerRows(ctx);
  const ledgerIps = new Set((led?.rows || []).filter((r) => r.ownerType && r.ownerType !== 'scanned').map((r) => r.ip));
  const hist = getIpHistoryMap() || {};
  const { sheets, summary } = scanSheetsOf(agents, results, { checkRange: (s) => checkRangeSpec(s), ipNum: ipToNum, ledgerIps, hist });
  const head = ['IP', '호스트명', '상태', '열린 포트', '서비스', '처음 관측', '마지막 관측', '수집 엣지', '대장'];
  const tableSheets = [
    { name: '대역 목록', title: `${ctx.corpName} — IP 스캔 대역 목록`, note: `DataCenter ${ctx.dcName} 에 속한 스캔 엣지 ${agents.length}곳 · 대역 이름을 누르면 그 시트로 갑니다`,
      head: ['엣지', '대역', '응답 IP', '대장에 없는 IP', '마지막 관측'],
      rows: summary.map((r, i) => [r[0], { v: r[1], link: sheetNameOf(sheets[i]) }, r[2], { v: r[3], tone: r[3] > 0 ? 'warn' : undefined }, r[4]]) },
    ...sheets.map((s) => ({ name: sheetNameOf(s), title: `${s.agent === '__local__' ? '중앙' : s.agent} · ${s.range}`, note: '상태 up = 최근 스캔에 응답 · down = 한동안 응답 없음 · 대장 ‘없음’ = 스캔에는 보이는데 IP 대장에 없는 주소',
      bands: [['스캔(지금의 스캔 보고 CSV 8열)', 8, 'FFDBE5F1', 'FF1E3A5F'], ['대조', 1, 'FFFEF3C7', 'FF92400E']], head, rows: s.rows, empty: '이 대역에서 응답한 IP 가 없습니다.' })),
    { name: '읽는 법', title: '읽는 법', head: ['시트', '포탈에서 같은 값을 보는 곳', '알아 둘 것'], freezeCols: 0, rows: [
      ['대역 목록 · 대역별 시트', 'IP관리 › 스캔', '스캔한 엣지가 속한 DataCenter(법인) 기준으로 고릅니다(엣지의 법인은 스캔 설정의 지정 → 자동 판정 순).'],
      ['대장', 'IP관리 › IP 대장', '‘있음’ = 그 IP 가 IP 대장(VM · 호스트 · 수동 등록)에 있습니다. 스캔 발견만 있는 주소는 ‘없음’ 입니다.'],
    ] },
  ];
  const out = await renderTableWorkbook({ sheets: tableSheets }, { signal });
  return { state: 'ok', buffer: out.buffer, rows: results.length, note: `스캔 대역 ${sheets.length}개` };
}
const sheetNameOf = (s) => `${String(s.range).replace(/\//g, '_')}${s.agent && s.agent !== '__local__' ? '' : ''}`.slice(0, 31);

/* ── 09 백업 ───────────────────────────────────────────────────────────────── */
const VSTATE = Object.freeze({ ok: '정상', run: '실행 중', wait: '대기' });
async function backupFile(ctx, _edition, { signal } = {}) {
  const { veeamVmViews } = await import('../veeam/vmViewProvider.js');
  const views = await veeamVmViews(ctx.vc, ctx.vms, SYSTEM_REQ, { now: ctx.now });
  if (!views) return { state: 'unread', note: 'Veeam 판정을 읽지 못했습니다(Veeam 연동 · 스냅샷 이벤트).', rows: null };
  const vms = ctx.vms.filter((v) => !v.template).sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true }));
  const verdict = (vw) => {
    if (!vw || vw.v === undefined) return { text: { v: '모름', tone: 'muted' }, stale: null };
    if (vw.v === null) return { text: { v: '없음', tone: 'warn' }, stale: true };
    const lb = numOrNull(vw.v.lb);
    const old = lb == null || ctx.now - lb > STALE_BACKUP_DAYS * DAY;
    return { text: old ? { v: `${STALE_BACKUP_DAYS}일 넘음`, tone: 'warn' } : { v: VSTATE[vw.v.state] || '있음', tone: 'ok' }, stale: old };
  };
  const rows = []; const stale = []; let unknown = 0;
  for (const vm of vms) {
    const vw = views.byId?.get(vm.id) || null;
    const vd = verdict(vw);
    if (vd.stale == null) unknown++;
    const row = [vm.name, String(vm.folder || '').split('/').filter((x) => x && x !== 'vm').join('/') || null, powerText(vm.powerState), vm.guestOS || null, gb(vm.storageGB),
      vd.text, tsText(vw?.v?.lb), vw?.v?.lastResult || null, Array.isArray(vw?.v?.jobs) ? vw.v.jobs.map((j) => (typeof j === 'string' ? j : j?.name)).filter(Boolean).join('; ') || null : null,
      numOrNull(vw?.v?.rp), tsText(vw?.s?.ev?.ts)];
    rows.push(row);
    if (vd.stale) stale.push(row);
  }
  return tableFile([
    { name: 'VM 백업 상태', run: () => ({ title: `${ctx.corpName} — VM 백업 상태(Veeam)`, note: `Veeam 연동 ${views.linked === false ? '안 됨(스냅샷 이벤트만)' : '됨'} · 최근 ${views.snapDays ?? '—'}일 스냅샷 이벤트 · ‘모름’ = 판정할 근거가 없음`,
      head: ['VM', '폴더', '전원', 'Guest OS', '용량 GB', 'Veeam 백업', '마지막 백업', '마지막 결과', '잡', '복원 지점', '최근 백업 스냅샷'], rows, empty: 'VM 이 없습니다.' }) },
    { name: '백업 안 된 VM', run: () => ({ title: `${ctx.corpName} — 백업 안 된 VM`, note: `Veeam 백업이 없거나 마지막 백업이 ${STALE_BACKUP_DAYS}일을 넘은 VM · 판정 근거가 없는 VM ${unknown}대는 넣지 않았습니다(0 이 아니라 모름)`,
      head: ['VM', '폴더', '전원', 'Guest OS', '용량 GB', 'Veeam 백업', '마지막 백업', '마지막 결과', '잡', '복원 지점', '최근 백업 스냅샷'], rows: stale, empty: '해당하는 VM 이 없습니다.' }) },
  ], [
    ['VM 백업 상태', 'Backup 현황 › Detail', 'VM 목록 내보내기와 같은 판정(Veeam 연동 대조 · vCenter 스냅샷 이벤트)입니다.'],
    ['백업 안 된 VM', 'Backup 현황 › Summary', `이 파일의 기준은 ‘Veeam 백업 없음 또는 ${STALE_BACKUP_DAYS}일 넘음’ 입니다. Summary 화면의 조건과 다를 수 있습니다. Bareos 백업은 Backup 현황 › Bareos 법인별에서 보십시오(이 파일에 넣지 않았습니다).`],
  ], { signal }).then((r) => ({ ...r, rows: rows.length }));
}

/* ── 10 만료 · 점검 ────────────────────────────────────────────────────────── */
async function checksFile(ctx, _edition, { signal } = {}) {
  const parts = [
    { name: '라이선스 만료', run: async () => {
      const { vcListItems, vcListUnread } = await import('../corelicense/analyze.js');
      const { licenseExpiryStatus, licenseFamilyOf } = await import('../util/licenseExpiry.js');
      const u = vcListUnread(ctx.vc, 'licenses');
      if (u && u.why !== 'disabled' && !vcListItems(ctx.vc, 'licenses').length) throw new Error(`라이선스를 읽지 못함(${u.why})`);
      const ST = { expired: { v: '만료', tone: 'bad' }, expiring: { v: '임박(90일)', tone: 'warn' }, ok: { v: '정상', tone: 'ok' }, perpetual: '영구' };
      const rows = vcListItems(ctx.vc, 'licenses').map((l) => { const ts = l.expires ? (Date.parse(l.expires) || null) : null; const st = licenseExpiryStatus(ts);
        return [l.name || l.edition || '(이름 없음)', licenseFamilyOf(`${l.name} ${l.edition} ${l.product}`), l.edition || null, l.product || null, numOrNull(l.total), numOrNull(l.used), ts ? localStamp(ts).slice(0, 10) : '없음(영구)', ST[st.status] || st.status, numOrNull(st.daysLeft)]; });
      return { title: `${ctx.corpName} — 라이선스 만료`, note: 'vCenter LicenseManager 의 키 · 키 값은 싣지 않습니다', head: ['라이선스', '제품군', '에디션', '제품', '수량', '사용', '만료일', '상태', '남은 일수'], rows, empty: '라이선스가 없습니다.' };
    } },
    { name: '인증서 만료', run: async () => {
      const { certStatus } = await import('../security/certMonitor.js');
      const st = certStatus();
      const rows = (st?.items || []).filter((c) => c.kind === 'vcenter' && c.id === ctx.vc.id).map((c) => [c.name, c.cn || null, c.issuer || null, c.validTo ? localStamp(Date.parse(c.validTo)).slice(0, 10) : null,
        { v: numOrNull(c.daysLeft), tone: numOrNull(c.daysLeft) != null && c.daysLeft < 30 ? 'bad' : numOrNull(c.daysLeft) != null && c.daysLeft < 90 ? 'warn' : undefined }, c.selfSigned ? '자체 서명' : '아니오', c.status || null, c.error ? String(c.error).slice(0, 120) : null]);
      return { title: `${ctx.corpName} — 인증서 만료(vCenter)`, note: `인증서 만료 감시의 마지막 점검 ${tsText(st?.at)}`, head: ['대상', 'CN', '발급자', '만료일', '남은 일수', '자체 서명', '상태', '오류'], rows, empty: '이 vCenter 의 인증서 점검 결과가 없습니다.' };
    } },
    { name: '스냅샷', run: () => {
      const rows = ctx.vms.filter((v) => numOrNull(v.snapshotCount) > 0).map((v) => { const old = numOrNull(v.snapshotOldestTs); const age = old ? Math.floor((ctx.now - old) / DAY) : null;
        return [v.name, v.host || null, v.cluster || null, powerText(v.powerState), numOrNull(v.snapshotCount), gb(v.snapshotSizeGB), tsText(old), { v: age, tone: age != null && age >= 30 ? 'warn' : undefined },
          Array.isArray(v.snapshotNames) ? v.snapshotNames.slice(0, 10).join('; ') : null]; }).sort((a, b) => (numOrNull(b[7]?.v) ?? -1) - (numOrNull(a[7]?.v) ?? -1));
      return { title: `${ctx.corpName} — 스냅샷 있는 VM`, note: '30일 넘은 스냅샷은 주황', head: ['VM', '호스트', '클러스터', '전원', '스냅샷 수', '크기 GB', '가장 오래된 것', '경과 일수', '이름'], rows, empty: '스냅샷이 있는 VM 이 없습니다.' };
    } },
    { name: 'VM 구성 점검', run: async () => {
      const { analyzeVmHygiene } = await import('../vmhygiene/analyze.js');
      const { loadVmHygieneSettings } = await import('../vmhygiene/settings.js');
      const r = analyzeVmHygiene(ctx.vms, loadVmHygieneSettings(), { vcName: ctx.vcName, now: ctx.now });
      const list = Array.isArray(r.allRows) ? r.allRows : r.rows || [];
      return { title: `${ctx.corpName} — VM 구성 점검(판정이 있는 VM)`, note: `구성 캐시를 읽은 VM ${r.coverage?.cfg ?? '—'}대 · 읽지 못한 VM ${r.coverage?.notCollected ?? '—'}대`,
        head: ['VM', '호스트', '클러스터', '전원', '가장 높은 심각도', '판정 코드', '예외'], rows: list.map((x) => [x.name, x.host || null, x.cluster || null, powerText(x.powerState), sevTone(x.worst), codes(x.findings), x.excepted ? '예' : '아니오']),
        empty: '판정이 있는 VM 이 없습니다.' };
    } },
    { name: '호스트 구성 점검', run: async () => {
      const { analyzeHostCfg } = await import('../hostcfg/analyze.js');
      const r = analyzeHostCfg(ctx.hosts, { vcName: ctx.vcName });
      return { title: `${ctx.corpName} — ESXi 호스트 구성 · 보안 점검`, note: `호스트 ${r.coverage?.hosts ?? ctx.hosts.length}대`, head: ['호스트', '클러스터', '버전', '빌드', '가장 높은 심각도', '판정 코드', '읽은 시각'],
        rows: (r.rows || []).map((x) => [x.name, x.cluster || null, x.version || null, x.build || null, sevTone(x.sev), codes(x.findings), tsText(x.at)]), empty: '판정이 있는 호스트가 없습니다.' };
    } },
    { name: '버전 · EOL', run: async () => {
      const { computeCompliance, esxiSupportStatus } = await import('../reports/compliance.js');
      const c = computeCompliance({ vms: ctx.vms, hosts: ctx.hosts }, { now: ctx.now });
      const ESXI = { eol: { v: '지원 종료', tone: 'bad' }, ending: { v: '6개월 안 종료', tone: 'warn' }, supported: { v: '지원', tone: 'ok' }, unknown: '모름' };
      const rows = [
        ...ctx.hosts.map((h) => { const s = esxiSupportStatus(h.version, ctx.now); return ['ESXi 호스트', h.name, `ESXi ${h.version || '?'}${h.build ? ` · ${h.build}` : ''}`, ESXI[s.status] || s.status, s.eol || null]; }),
        ...(c.tools?.needUpgrade || []).map((v) => ['VMware Tools', v.name, v.toolsVersion || null, { v: '업그레이드 필요', tone: 'warn' }, v.status]),
        ...(c.hwVersion?.old || []).map((v) => ['VM 하드웨어 버전', v.name, v.hwVersion || null, { v: '구버전', tone: 'warn' }, null]),
      ];
      return { title: `${ctx.corpName} — 버전 · 지원 종료`, note: `Tools 업그레이드 필요 ${c.summary?.toolsNeedUpgrade ?? '—'}대 · 구버전 HW ${c.summary?.oldHwVms ?? '—'}대 · 목록은 각 500개까지`,
        head: ['구분', '대상', '버전', '판정', '종료일 · 상태'], rows, empty: '해당 항목이 없습니다.' };
    } },
    { name: '중복 IP', run: () => {
      const byIp = new Map();
      for (const v of ctx.vms) for (const ip of [...new Set([...(Array.isArray(v.ipAddresses) ? v.ipAddresses : []), v.ipAddress].filter(Boolean))]) { if (!byIp.has(ip)) byIp.set(ip, []); byIp.get(ip).push(v); }
      const rows = [...byIp.entries()].filter(([, l]) => l.length > 1).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
        .map(([ip, l]) => [ip, l.length, l.map((v) => `${v.name}(${powerText(v.powerState)})`).join('; ')]);
      return { title: `${ctx.corpName} — 중복 IP(이 vCenter 안)`, note: 'VMware Tools 가 보고한 IP 기준 · 다른 vCenter 와의 중복은 특수 기능 › 중복 IP 찾기', head: ['IP', 'VM 수', 'VM'], rows, empty: '중복 IP 가 없습니다.' };
    } },
  ];
  return tableFile(parts, [
    ['라이선스 만료', '특수 기능 › 라이선스 만료일 확인', 'NSX · Horizon 라이선스는 법인 단위가 아니라 넣지 않았습니다.'],
    ['인증서 만료', '특수 기능 › 인증서 만료 감시', '이 vCenter 의 인증서만 넣었습니다(NSX 는 법인 단위가 아닙니다).'],
    ['스냅샷', '특수 기능 › 스냅샷 나이 감시', '경과 일수 = 가장 오래된 스냅샷부터 지금까지.'],
    ['VM 구성 점검 · 호스트 구성 점검', '특수 기능 › VM 구성 점검 · ESXi 호스트 구성 점검', '판정 코드는 그 화면의 코드와 같습니다.'],
    ['버전 · EOL', '특수 기능 › 버전/패치 준수', 'ESXi 지원 종료일은 그 화면의 표와 같습니다. 6개월 안에 끝나면 주황.'],
    ['중복 IP', '특수 기능 › 중복 IP 찾기', '이 vCenter 안의 중복만입니다.'],
  ], { signal });
}

/* ── 11 주간 변경 ──────────────────────────────────────────────────────────── */
async function changesFile(ctx, _edition, { signal } = {}) {
  const since = ctx.now - CHANGE_DAYS * DAY;
  const { getLogsDb } = await import('../logs/db.js');
  const { LIFE_TYPES, parseDetail } = await import('../vmchanges/eventDetail.js');
  const { eventNotCollectedMap } = await import('../logs/coverage.js');
  const db = await getLogsDb();
  const why = (() => { try { return eventNotCollectedMap().get(ctx.vc.id) || null; } catch { return null; } })();
  const note = `최근 ${CHANGE_DAYS}일 · vCenter 이벤트 기준${why ? ` · ⚠ 이 vCenter 의 이벤트를 지금 수집하지 않습니다(${typeof why === 'string' ? why : why?.reason || '사유 미상'}) — 빈 목록은 ‘변경 없음’ 이 아닙니다` : ''}`;
  const READ = 20_000;
  return tableFile([
    { name: 'VM 생성 · 삭제', run: async () => {
      const rows = await db.opsEventsAsync({ vcenterIds: [ctx.vc.id], since, types: [...LIFE_TYPES] }, READ + 1);
      const KIND = { VmCreatedEvent: '생성', VmClonedEvent: '복제', VmDeployedEvent: '템플릿 배포', VmRegisteredEvent: '등록', VmRemovedEvent: '삭제', VmRenamedEvent: '이름 변경' };
      return { title: `${ctx.corpName} — VM 생성 · 삭제`, note: rows.length > READ ? `${note} · ⚠ ${READ}건까지만 읽었습니다` : note,
        head: ['시각', 'VM', '종류', '사용자', '호스트', '데이터스토어', '원본', '이전 이름', '새 이름', '메시지'],
        rows: rows.slice(0, READ).map((r) => { const d = parseDetail(r.detail) || {}; return [tsText(r.ts), r.entity, KIND[r.type] || r.type, r.user || null, d.host || null, d.ds || null, d.source || null, d.oldName || null, d.newName || null, String(r.message || '').slice(0, 300) || null]; }),
        empty: '이 기간에 생성 · 삭제 이벤트가 없습니다.' };
    } },
    { name: 'VM 이동 · 구성 변경', run: async () => {
      const rows = await db.trackedEventsAsync({ vcenterIds: [ctx.vc.id], since }, READ + 1);
      return { title: `${ctx.corpName} — VM 이동 · 구성 변경`, note: rows.length > READ ? `${note} · ⚠ ${READ}건까지만 읽었습니다` : note,
        head: ['시각', '대상', '이벤트', '사용자', '메시지'],
        rows: rows.slice(0, READ).map((r) => [tsText(r.ts), r.entity, r.type, r.user || null, String(r.message || '').slice(0, 300) || null]),
        empty: '이 기간에 이동 · 구성 변경 이벤트가 없습니다.' };
    } },
  ], [
    ['VM 생성 · 삭제', '특수 기능 › VM 생성·삭제 이력', '생성 · 복제 · 배포 · 등록 · 삭제 · 이름 변경 이벤트입니다.'],
    ['VM 이동 · 구성 변경', '특수 기능 › VM 이동·구성 변경 이력', 'vMotion · 사양 변경 · 권한 변경 등 추적 이벤트 원문입니다.'],
  ], { signal });
}

/* ── 12 전력 ───────────────────────────────────────────────────────────────── */
async function powerFile(ctx, _edition, { signal } = {}) {
  if (!ctx.dcId) return { state: 'none', note: NO_DC, rows: 0 };
  const { allMeasuredPower } = await import('../idrac/service.js');
  const { buildPowerTotal } = await import('../power/total.js');
  const { listDatacenters } = await import('../datacenter/store.js');
  const errors = [];
  let servers = []; let network = []; let storage = [];
  try { servers = await allMeasuredPower({ hosts: ctx.snap.hosts || [] }); } catch (e) { errors.push(`서버: ${errText(e)}`); }
  try {
    const { listDeviceRows } = await import('../cvp/db.js');
    const { listServers } = await import('../cvp/registry.js');
    const { corpResolver, rowOwnerOf } = await import('../cvp/overview.js');
    const sv = listServers(); const own = rowOwnerOf(sv); const corp = corpResolver(sv, listDatacenters());
    const r = await listDeviceRows({});
    network = (r.rows || []).filter(own).map((d) => ({ ...d, corp: corp(d.cvpId) }));
  } catch (e) { errors.push(`네트워크: ${errText(e)}`); }
  try {
    const { listDevices } = await import('../storage/registry.js');
    const { latestMapByDevice } = await import('../storage/latestSnapshots.js');
    const { localSnapshots } = await import('../storage/store.js');
    const { edgeStorageSnapshots } = await import('../central/storageEdge.js');
    const byId = latestMapByDevice([localSnapshots(), edgeStorageSnapshots()]);
    storage = listDevices().map((d) => ({ ...d, snap: byId.get(d.id) || null }));
  } catch (e) { errors.push(`스토리지: ${errText(e)}`); }
  const dcName = new Map(listDatacenters().map((d) => [String(d.id), d.name || String(d.id)]));
  const t = buildPowerTotal({ servers, network, storage, dcOfVc: (v) => String(ctx.assign[v] || ''), dcName, now: ctx.now, itemMax: 100_000 });
  const mine = (x) => String(x?.corpId || '') === ctx.dcId;
  const corpRow = (t.byCorp || []).find(mine) || null;
  const items = [
    ...(t.servers?.items || []).filter(mine).map((x) => ['서버', x.name, numOrNull(x.watts), x.source || null, tsText(x.ts)]),
    ...(t.network?.items || []).filter(mine).map((x) => ['네트워크', x.name, numOrNull(x.watts), x.basis || x.model || null, tsText(x.ts)]),
    ...(t.storage?.items || []).filter(mine).map((x) => ['스토리지', x.name, numOrNull(x.watts), x.type || null, tsText(x.ts)]),
  ];
  return tableFile([
    { name: '전력 합계', run: () => ({ title: `${ctx.corpName} — 소비 전력 합계`, note: `${errors.length ? `⚠ 일부 못 읽음(${errors.join(' · ')}) — 합계는 읽은 것만` : '읽은 장비의 실측 합'} · vCenter 추정 전력은 합계에 넣지 않습니다(전체 소비 전력 화면과 같은 규칙)`,
      head: ['구분', 'W'], rows: corpRow ? [['서버', numOrNull(corpRow.servers)], ['네트워크', numOrNull(corpRow.network)], ['스토리지', numOrNull(corpRow.storage)], [{ v: '합계', tone: 'bold' }, { v: numOrNull(corpRow.total), tone: 'bold' }]] : [],
      empty: '이 법인에서 전력을 읽은 장비가 없습니다.' }) },
    { name: '장비별 전력', run: () => ({ title: `${ctx.corpName} — 장비별 소비 전력`, note: '값이 없는 장비는 목록에 없습니다(0 W 로 채우지 않습니다)', head: ['구분', '장비', 'W', '근거', '읽은 시각'], rows: items, empty: '전력을 읽은 장비가 없습니다.' }) },
  ], [['전력 합계 · 장비별 전력', '특수 기능 › 전체 소비 전력', '서버는 iDRAC 실측, 네트워크는 CVP PSU 입력 전력, 스토리지는 Unity 전원공급장치 값입니다.']], { signal })
    .then((r) => ({ ...r, state: errors.length && r.state === 'ok' ? 'partial' : r.state, note: [r.note, errors.join(' · ')].filter(Boolean).join(' · '), rows: items.length }));
}

/* ── 00 README ─────────────────────────────────────────────────────────────── */
/**
 * 목차 · 지난주와 달라진 것 · 못 읽은 자료 · 판본 안내 · 읽는 법.
 * @param {object} ctx @param {'admin'|'normal'} edition @param {Array<{key,name,state,rows,note}>} files 다른 파일(00 제외) @param {object|null} changes
 */
export async function readmeFile(ctx, edition, files, changes, prevCounts, { signal } = {}) {
  const { STATE_TEXT } = await import('./mailHtml.js');
  const toneOf = (st) => (st === 'ok' ? 'ok' : st === 'partial' || st === 'oversize' ? 'warn' : st === 'unread' ? 'bad' : 'muted');
  const toc = files.map((f) => [f.name, fileOf(f.key)?.label || '', { v: STATE_TEXT[f.state] || f.state, tone: toneOf(f.state) }, numOrNull(f.rows), numOrNull(prevCounts?.[f.key]), fileOf(f.key)?.src || null, f.note || null]);
  const chRows = changes ? [
    ['새 VM', changes.vmAdded.length, changes.vmAdded.slice(0, 200).join('; ') || null],
    ['없어진 VM', changes.vmRemoved.length, changes.vmRemoved.slice(0, 200).join('; ') || null],
    ['새 호스트', changes.hostAdded.length, changes.hostAdded.join('; ') || null],
    ['없어진 호스트', changes.hostRemoved.length, changes.hostRemoved.join('; ') || null],
  ] : [];
  const bad = files.filter((f) => ['unread', 'partial', 'oversize'].includes(f.state)).map((f) => [f.name, { v: STATE_TEXT[f.state], tone: toneOf(f.state) }, f.note || null]);
  const adminOnly = FILES.filter((f) => f.adminParts).map((f) => [f.name, f.adminParts, edition === 'admin' ? { v: '넣음', tone: 'ok' } : { v: '뺌', tone: 'muted' }]);
  const sheets = [
    { name: '목차', title: `${ctx.corpName} — 인프라 자산 목록(${EDITION_TEXT[edition]})`, note: `기준 ${localStamp(ctx.now)} (포탈 시각) · vCenter ${ctx.vc.name || ctx.vc.id}${ctx.dcName ? ` · DataCenter ${ctx.dcName}` : ''}`,
      head: ['파일', '내용', '상태', '줄 수', '지난 발송 줄 수', '출처(포탈 메뉴)', '비고'], rows: toc, freezeCols: 1 },
    { name: '지난주와 달라진 것', title: '지난 발송과 달라진 것', note: changes ? `지난 발송 ${localStamp(changes.since)} 와 비교` : '지난 발송 기록이 없어 다음 회차부터 적습니다.',
      head: ['구분', '수', '이름'], rows: chRows, empty: '비교할 지난 발송 기록이 없습니다.' },
    { name: '못 읽은 자료', title: '못 읽었거나 뺀 자료', note: '0 으로 채우거나 지난주 값을 대신 넣지 않았습니다.', head: ['파일', '상태', '사유'], rows: bad, empty: '못 읽은 자료가 없습니다.' },
    { name: '판본 안내', title: `이 파일은 ${EDITION_TEXT[edition]}입니다`, note: '하드웨어(iDRAC) 정보는 판본이 ‘관리자’ 인 담당자에게만 보냅니다.', head: ['파일', '관리자 판본에만 들어가는 것', '이 파일'], rows: adminOnly },
    { name: '읽는 법', title: '읽는 법', head: ['표기', '뜻'], freezeCols: 0, rows: [
      ['—', '값을 읽지 못했거나 값이 없습니다. 0 이 아닙니다.'],
      ['수집 안 됨', '그 값을 아직 모으지 않았습니다(VM 파일). 0 이나 ‘없음’ 이 아닙니다.'],
      ['≥ 숫자', '일부 값을 못 읽은 부분 합입니다.'],
      ['시각', '포탈 시각(기본 한국 시각)입니다.'],
      ['각 파일의 ‘읽는 법’ 시트', '포탈에서 같은 값을 보는 메뉴와 판정 기준이 적혀 있습니다.'],
    ] },
  ];
  const out = await renderTableWorkbook({ sheets }, { signal });
  return { key: 'readme', name: fileOf('readme').name, state: 'ok', buffer: out.buffer, rows: null };
}

/* ── 지난 발송과 비교 ──────────────────────────────────────────────────────── */
/** 이번 목록(id → 이름) — 다음 회차 비교용으로 상태 파일에 남긴다. */
export function inventoryMarks(ctx) {
  const pick = (list) => Object.fromEntries(list.filter((x) => x && x.id && !x.template).map((x) => [String(x.id), String(x.name || x.id).slice(0, 120)]));
  return { at: ctx.now, vms: pick(ctx.vms), hosts: pick(ctx.hosts) };
}
/** 지난 표식과 이번 표식 비교(순수). 지난 것이 없으면 null. 이번 스냅샷에서 이 vCenter 를 못 읽었으면(VM 0 · 호스트 0) 비교하지 않는다. */
export function diffMarks(prev, cur) {
  if (!prev || typeof prev !== 'object' || !prev.vms || !cur) return null;
  if (!Object.keys(cur.vms || {}).length && !Object.keys(cur.hosts || {}).length) return null;
  const diff = (a = {}, b = {}) => ({ added: Object.keys(b).filter((k) => !(k in a)).map((k) => b[k]).sort(), removed: Object.keys(a).filter((k) => !(k in b)).map((k) => a[k]).sort() });
  const v = diff(prev.vms, cur.vms); const h = diff(prev.hosts, cur.hosts);
  return { since: prev.at, vmAdded: v.added, vmRemoved: v.removed, hostAdded: h.added, hostRemoved: h.removed };
}

/* ── 법인 하나: 파일 전부 ─────────────────────────────────────────────────── */
const BUILDERS = Object.freeze({
  vm: { fn: vmFile }, host: { fn: hostFile, edition: true }, phys: { fn: physFile, edition: true }, gpu: { fn: gpuFile },
  storage: { fn: storageFile }, network: { fn: networkFile }, ipLedger: { fn: ipLedgerFile }, ipScan: { fn: ipScanFile },
  backup: { fn: backupFile }, checks: { fn: checksFile }, changes: { fn: changesFile }, power: { fn: powerFile },
});
export const BUILDER_KEYS = Object.freeze(Object.keys(BUILDERS));

/**
 * 법인 하나의 파일(판본별). 파일 하나가 던져도 다른 파일은 만든다(그 파일은 '못 읽음').
 * @param {object} ctx corpContext 결과 @param {Array<'admin'|'normal'>} editions
 * @param {{ signal?:AbortSignal, prevMarks?:object|null, prevCounts?:object|null, onStep?:(key)=>void }} [o]
 * @returns {Promise<{ editions: Record<string, Array<{key,name,state,buffer?,rows,note}>>, kpis:object, marks:object, changes:object|null, counts:object }>}
 */
export async function buildCorpFiles(ctx, editions, { signal = null, prevMarks = null, prevCounts = null, onStep = null } = {}) {
  const on = ctx.settings.files || {};
  const shared = new Map();
  const perEd = Object.fromEntries(editions.map((e) => [e, new Map()]));
  for (const key of BUILDER_KEYS) {
    if (signal?.aborted) throw Object.assign(new Error('멈춤'), { code: 'aborted' });
    const meta = fileOf(key);
    if (on[key] === false) { const off = { key, name: meta.name, state: 'off', rows: null, note: '' }; for (const e of editions) perEd[e].set(key, off); continue; }
    const b = BUILDERS[key];
    const run = async (edition) => {
      onStep?.(key);
      try {
        const r = await b.fn(ctx, edition, { signal });
        return { key, name: meta.name, ...r, ...(r.buffer ? {} : { buffer: undefined }) };
      } catch (e) {
        if (e?.code === 'aborted' || signal?.aborted) throw e;
        console.warn(`[asset-mail] ${ctx.corpName} ${meta.name} 실패: ${errText(e)}`);
        return { key, name: meta.name, state: 'unread', rows: null, note: errText(e) };
      }
    };
    if (b.edition) { for (const e of editions) perEd[e].set(key, await run(e)); }
    else { const r = await (shared.get(key) || run(editions[0])); shared.set(key, r); for (const e of editions) perEd[e].set(key, r); }
  }
  const marks = inventoryMarks(ctx);
  const changes = diffMarks(prevMarks, marks);
  const out = {};
  for (const e of editions) {
    const files = BUILDER_KEYS.map((k) => perEd[e].get(k));
    const readme = await readmeFile(ctx, e, files, changes, prevCounts, { signal });
    out[e] = [readme, ...files];
  }
  const anyEd = out[editions[0]] || [];
  const rowsOf = (k) => anyEd.find((f) => f.key === k)?.rows ?? null;
  // 본문 KPI — 파일을 만들지 못했거나 해당 없는 자료는 '—'(0 이 아니다 — 스캔 엣지가 없는 법인의 'IP 스캔 응답 0' 은 틀린 말이다).
  const madeRows = (k) => { const f = anyEd.find((x) => x.key === k); return f && (f.state === 'ok' || f.state === 'partial') ? f.rows ?? null : null; };
  const phys = await physData(ctx).catch(() => null);
  const kpis = {
    vms: ctx.vms.length, hosts: ctx.hosts.length, bareMetal: phys ? phys.bm.length : null,   // VM = 01_VM 파일과 같은 대상(템플릿 포함)
    physical: phys && !phys.serversErr ? phys.servers.length : null, scanUp: madeRows('ipScan'), ledger: madeRows('ipLedger'),
  };
  const counts = Object.fromEntries(BUILDER_KEYS.map((k) => [k, numOrNull(rowsOf(k))]));
  return { editions: out, kpis, marks, changes, counts };
}
