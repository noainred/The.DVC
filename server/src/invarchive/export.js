/**
 * invarchive/export.js — 오프라인 포함 전체 내보내기(압축 파일 하나). vCenter 마다 시점(지금 값 · 보관 세대 · VM 추적 축약 기록)을 골라
 * 같은 엑셀 모양으로 만든다. 설계 docs/design/offline-inventory-export/README.md 4-2(컨펌 2026-12-07 — 결정 D3 · D8).
 *
 * 빌더는 한 벌: VM · 가상화 호스트 · IP 대장은 인프라 자산 메일의 빌더(assetmail/build.js vmFile · hostFile · ipLedgerFile — 그 안이 다시
 *   vcenter/vmExport · hostExport · ipam/ledger 를 쓴다)를 그대로 부르고, **넣는 스냅샷만** 보관본으로 바꾼다(ctx.snap). 보관본이면 ctx.archived 가
 *   실시간 칸을 '보관된 조회분' 으로 바꾸고(지금 조회하지 않는다) 보관 시점과 다른 '지금 값'(재부팅 · iDRAC · Veeam)을 빼게 한다.
 * 시점 표시 세 군데(시안 ③): 파일 이름(…_보관본_YYYYMMDD-HHMM) · 기준 줄 · 행마다 '자료 시점' 열(VM · 데이터스토어 · 네트워크). 00_읽는법 에 vCenter 별 표.
 * 못 읽은 값 ≠ 0: 보관본에 없는 칸은 '수집 안 됨', 지금 값 · 보관본 · 축약 기록의 수는 한 합계로 더하지 않는다(00 에 따로).
 */
import { store } from '../store.js';
import { zipManyAsync } from '../util/zip.js';
import { localStamp, DAY_OFFSET_MIN } from '../util/dayKey.js';
import { samplingUnreadReasons } from '../metrics/sampler.js';   // 긴급중단으로 얼어 있는 스냅샷도 '지금 값 아님'(stopped) — 로그인하지 않는다(5축 S1)
import { inventoryUnreadReason } from '../vmtrack/diff.js';
import { vcCollectedAtOf } from '../publicapi/time.js';
import { KIND_TEXT, WHY_TEXT, INBOX_MAX_AGE_MS, vcStateOf, currentLiveOf, safeErrText } from './rules.js';
import { index, loadSlice, readInbox } from './store.js';

export const EXPORT_FILES = Object.freeze(['vm', 'host', 'ds', 'net', 'ipLedger']);
export const DEFAULT_FILES = Object.freeze(['vm', 'host', 'ds', 'net']);
export const ITEMS_MAX = 64;
const FILE_TEXT = Object.freeze({ vm: '01_VM', host: '02_가상화호스트', ds: '03_데이터스토어', net: '04_네트워크', ipLedger: '05_IP대장' });
const LIVE_WHY_TEXT = Object.freeze({
  off: '보관 설정에서 실시간 칸 보관을 껐습니다', 'edge-none': `담당 엣지가 실시간 칸을 올리지 않았습니다(${Math.round(INBOX_MAX_AGE_MS / 3_600_000)}시간 안)`, 'edge-unreadable': '엣지가 올린 실시간 칸 파일을 읽지 못했습니다',
  blocked: '그 시각에 로그인하지 않는 상태였습니다(점검중 · 인증 정지 · 위임 등)', failed: '그 시각 실시간 조회가 실패했습니다', demo: '데모 모드', noConfig: '접속 정보 없음',
});
const STATE_TEXT = Object.freeze({ fresh: '정상', old: '지금 값 아님(마지막 값 서빙 중)', none: '값 없음', removed: '등록 해제됨' });
const stamp = (t) => (typeof t === 'number' && Number.isFinite(t) && t > 0 ? localStamp(t, DAY_OFFSET_MIN) : '시각 모름');
const fileStampOf = (t) => (typeof t === 'number' && Number.isFinite(t) && t > 0 ? localStamp(t, DAY_OFFSET_MIN).replace(/[^0-9]/g, '').replace(/^(\d{8})(\d{4}).*$/, '$1-$2') : 'unknown');
/** 압축 안 파일 이름 조각 — 경로 문자 · 공백을 바꾸고 40자. */
const safePart = (s) => String(s || '').replace(/[\\/:*?"<>|\s\u0000-\u001f]+/g, '_').replace(/^[.]+/, '').slice(0, 40) || 'vcenter';

/**
 * 고른 시점 하나를 정한다(라우트 · 화면 공용 검사). source: 'current' | 'roster' | 'gen:<세대 id>'.
 * @returns {{ ok:true, kind:'current'|'roster'|'gen', genId?:string } | { ok:false, error:string }}
 */
export function parseSource(src) {
  if (src === 'current' || src === 'roster') return { ok: true, kind: src };
  const m = /^gen:([a-z0-9-]{1,48})$/.exec(String(src || ''));
  return m ? { ok: true, kind: 'gen', genId: m[1] } : { ok: false, error: '시점(source)은 current · roster · gen:<세대 id> 중 하나여야 합니다.' };
}

/**
 * 스냅샷 하나를 법인 문맥처럼 — 자산 메일 빌더가 받는 모양(corpContext)으로 감싼다.
 * 지금 값: 실시간 보강은 그 vCenter 가 정상일 때만(반증 M8 — 끊긴 · 장악됐을 수 있는 vCenter 에 로그인하지 않는다).
 * 보관본: '지금' 을 보관 시각으로(가동 일수 · 스냅샷 경과 같은 '지금 기준' 계산이 내보낸 날로 흐르지 않게 — 반증 M6).
 */
async function ctxOf(vcId, name, snap, now, archived, { live = true, liveEdge = null } = {}) {
  const { corpContext } = await import('../assetmail/build.js');
  const at = archived ? (archived.at ?? now) : now;
  const ctx = await corpContext({ id: `vc:${vcId}`, name, vcIds: [vcId] }, { snap, now: at, settings: { vmLive: archived || liveEdge ? true : live, prefName: '오프라인 포함 전체 내보내기(전체 항목)' }, assign: {} });
  if (archived) { ctx.archived = archived; ctx.asOfText = archived.text; ctx.stale = new Map(); ctx.unread = new Map(); }
  else if (liveEdge) ctx.liveEdge = liveEdge;   // 지금 값 · 엣지 위임 vCenter — 엣지가 올린 조회분(로그인하지 않는다)
  return ctx;
}

/** 보관 세대 → 자산 메일 빌더가 받는 스냅샷. 보관된 vCenter 항목의 상태는 그 시점(정상)이다 — 지금 상태로 덮지 않는다. */
function snapOfSlice(slice, source) {
  const vc = { ...(slice.vcenter || {}), status: 'connected', stale: false, maintenance: false };
  delete vc.staleSince;
  return { generatedAt: new Date(slice.meta?.at || slice.meta?.savedAt || Date.now()).toISOString(), source,
    vcenters: [vc], hosts: slice.hosts, vms: slice.vms, datastores: slice.datastores, networks: slice.networks, alarms: [] };
}

/** 데이터스토어 표(관리자 판본만 원격 호스트 — NFS 서버 주소일 수 있다). */
function dsSheet(list, asOf, admin) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const head = ['데이터스토어', '종류', '저장소 종류', ...(admin ? ['원격 호스트'] : []), '용량 GB', '사용 GB', '여유 GB', '사용률 %', '접근 가능', 'SSD', 'VM 수', '유지보수', '미할당 GB', '마운트 호스트', '자료 시점'];
  const rows = list.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).map((d) => [
    d.name, d.type, d.storageType, ...(admin ? [d.remoteHost] : []), num(d.capacityGB), num(d.usedGB), num(d.freeGB), num(d.usagePct),
    typeof d.accessible === 'boolean' ? d.accessible : null, typeof d.ssd === 'boolean' ? d.ssd : null, num(d.dcfg?.vmCount), d.dcfg?.maintenance, num(d.dcfg?.uncommittedGB),
    num(d.dcfg?.mounts?.total), asOf,
  ]);
  return { name: '데이터스토어', head, rows, empty: '데이터스토어 없음' };
}
function netSheet(list, asOf) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const head = ['네트워크(포트 그룹)', '종류', 'VLAN', '호스트 수', 'VM 수', '자료 시점'];
  const rows = list.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).map((n) => [n.name, n.type, n.vlanId ?? null, num(n.hostCount), num(n.vmCount), asOf]);
  return { name: '네트워크', head, rows, empty: '네트워크 없음' };
}

/**
 * 압축 파일 만들기. 던지지 않는다(파일 하나 실패는 그 파일만 — 00 에 적는다). 라우트가 범위 · 권한 · 시점 검사를 끝낸 뒤 부른다.
 * @param {{ items: Array<{ vcenterId:string, source:string }>, files?:string[], edition?:'admin'|'normal', now?:number, signal?:AbortSignal }} o
 * @returns {Promise<{ buffer:Buffer, entries:Array<{name:string, bytes:number}>, rows:object[] }>}
 */
export async function buildOfflineZip({ items, files = DEFAULT_FILES, edition = 'normal', now = Date.now(), signal = null }) {
  const { vmFile, hostFile, ipLedgerFile } = await import('../assetmail/build.js');
  const { renderTableWorkbook } = await import('../assetmail/tableXlsx.js');
  const want = new Set((files || []).filter((f) => EXPORT_FILES.includes(f)));
  const admin = edition === 'admin';
  const snapNow = store.get();
  const why = samplingUnreadReasons(snapNow);
  const vmCountNow = new Map(); for (const v of snapNow.vms || []) vmCountNow.set(v.vcenterId, (vmCountNow.get(v.vcenterId) || 0) + 1);
  const entries = []; const rows = []; const used = new Set();
  const uniq = (n) => { let out = n; let i = 2; while (used.has(out.toLowerCase())) out = n.replace(/\.xlsx$/, `_${i++}.xlsx`); used.add(out.toLowerCase()); return out; };
  const stop = () => { if (signal?.aborted) throw Object.assign(new Error('멈춤'), { code: 'aborted' }); };

  for (const it of items) {
    stop();
    const vcId = String(it.vcenterId);
    const src = parseSource(it.source);
    const vcNow = (snapNow.vcenters || []).find((v) => String(v?.id) === vcId) || null;
    const e = index()?.vcs[vcId] || null;
    const name = vcNow?.name || e?.name || vcId;
    const stNow = vcNow ? vcStateOf(vcNow, vmCountNow.get(vcId) || 0, { unreadWhy: (x) => why.get(String(x.id)) || null, unreadReason: inventoryUnreadReason, collectedAt: (x) => vcCollectedAtOf(x, snapNow) }) : { state: 'removed', at: null };
    const row = { vcId, name, kind: src.kind, fresh: false, nowState: STATE_TEXT[stNow.state] || stNow.state, at: null, label: '', vms: null, hosts: null, live: '', note: [], files: [] };
    rows.push(row);
    try {
      if (src.kind === 'roster') {
        // 결정 D8: 보관본 없는 vCenter — VM 추적 기록(vm-track.db)의 축약 9열만(호스트 · 데이터스토어 · 네트워크 파일 없음)
        const { loadRoster, rosterAsOf } = await import('../vmtrack/db.js');
        const roster = await loadRoster(vcId);
        const at = await rosterAsOf(vcId);
        row.at = at; row.label = 'VM 추적 기록(축약)'; row.vms = roster.size; row.live = '수집 안 됨';
        row.note.push('9개 열만 · 호스트 · 데이터스토어 · 네트워크 파일 없음 · 반영 시각은 추적 기록이 그 vCenter 를 마지막으로 반영한 슬롯');
        const asOf = `추적 기록 ${stamp(at)} 반영`;
        const list = [...roster.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
        const head = ['VM', '클러스터', '호스트', '데이터스토어', '전원', 'vCPU', '메모리 MB', '디스크 GB', '게스트 OS', '자료 시점'];
        const r = await renderTableWorkbook({ created: now, sheets: [{ name: 'VM(축약)', title: `${name} — VM 추적 기록(축약 9열)`, note: `⚠ 보관본이 없는 vCenter 입니다 — ${asOf} · 지금 값이 아닙니다`, head,
          rows: list.map((v) => [v.name, v.cluster, v.host, v.datastore, v.power_state, v.cpu ?? null, v.mem_mb ?? null, v.storage_gb ?? null, v.guest_os, asOf]), empty: '추적 기록에 VM 이 없습니다' }] }, { signal });
        const fn = uniq(`${FILE_TEXT.vm}_${safePart(name)}_추적기록_${fileStampOf(at)}.xlsx`);
        entries.push({ name: fn, data: r.buffer || r }); row.files.push(fn);
        continue;
      }
      let snap; let archived = null; let cl = null; let liveEdge = null;
      if (src.kind === 'gen') {
        const got = await loadSlice(vcId, src.genId);
        const g = got.gen;
        // 세대는 스스로 완결 — 실시간 칸은 그 세대가 지닌 것뿐이다(일 세대는 그때 조회분 · 다른 세대는 굳힐 때 붙인 앞선 일 세대 조회분 — copied).
        //   읽을 때 다른 세대를 빌리지 않는다(반증 2회차 2-2 — 보존이 빌려 쓰던 칸을 지웠다).
        const label = `${KIND_TEXT[g.kind] || g.kind}`;
        const text = `${label} 보관본 · ${stamp(g.at)} 에 읽은 값 · 지금 값 아님`;
        const liveWhy = got.liveErr ? (got.liveErr === 'sha' ? '실시간 칸 파일의 지문이 색인과 달라 쓰지 않았습니다' : '실시간 칸 파일을 읽지 못했습니다')
          : (LIVE_WHY_TEXT[g.liveWhy] || (g.kind !== 'daily' ? '이 세대를 굳힐 때 그 데이터 시각 이전에 보관한 일 세대 조회분이 없었습니다' : ''));
        archived = { at: g.at, kind: g.kind, label, text, live: got.live ? { details: got.live.details, at: got.live.meta?.at ?? g.live?.at ?? null } : null, liveWhy };
        snap = snapOfSlice(got.slice, snapNow.source);
        row.at = g.at; row.label = `보관본 · ${label}`; row.vms = got.slice.vms.length; row.hosts = got.slice.hosts.length;
        row.live = got.live ? `${stamp(archived.live.at)} 조회분 · ${got.live.details.size}대${g.live?.copied ? '(앞선 일 세대 조회분 — 그 뒤 생긴 VM 은 수집 안 됨)' : ''}` : `수집 안 됨${liveWhy ? `(${liveWhy})` : ''}`;
        if (g.kind === 'drop' && g.drop) row.note.push(`급변 직전 — VM ${g.drop.vmsFrom ?? '?'} → ${g.drop.vmsTo ?? '?'} · 호스트 ${g.drop.hostsFrom ?? '?'} → ${g.drop.hostsTo ?? '?'}`);
      } else {
        if (!vcNow) throw Object.assign(new Error('지금 등록돼 있지 않은 vCenter 라 지금 값이 없습니다 — 보관 세대를 고르세요.'), { code: 'no-current' });
        if (vcNow.status === 'disabled') throw Object.assign(new Error('비활성 vCenter 라 지금 값이 없습니다 — 보관 세대를 고르세요.'), { code: 'no-current' });
        snap = snapNow;
        row.fresh = stNow.state === 'fresh';
        row.at = stNow.at; row.label = row.fresh ? '지금 값' : '지금 서빙 중인 마지막 값';
        // 값이 없는 vCenter(값 없음)는 0 이 아니라 모름(반증 L3)
        row.vms = stNow.state === 'none' ? null : (vmCountNow.get(vcId) || 0);
        row.hosts = stNow.state === 'none' ? null : (snapNow.hosts || []).filter((h) => h.vcenterId === vcId).length;
        cl = currentLiveOf(vcNow, stNow, e, now);
        row.live = cl.mode === 'query' ? '내려받을 때 조회'
          : cl.mode === 'edge' ? `엣지가 올린 조회분 · ${stamp(cl.at)}(그 뒤 생긴 VM 은 수집 안 됨)`
            : cl.mode === 'edge-none' ? `수집 안 됨(엣지 위임 vCenter — 중앙은 로그인하지 않습니다 · ${LIVE_WHY_TEXT['edge-none']})`
              : '조회하지 않음 — 수집 안 됨(정상이 아닌 vCenter 에는 로그인하지 않습니다)';
        if (cl.mode === 'edge') {
          try { const ib = await readInbox(vcId); liveEdge = ib ? { details: ib.details, at: cl.at, src: 'edge' } : null; } catch { liveEdge = null; }
          if (!liveEdge) row.live = '수집 안 됨(엣지가 올린 실시간 칸 파일을 읽지 못했습니다)';
        }
        if (!row.fresh) row.note.push(`지금 값이 아닙니다(${WHY_TEXT[stNow.why] || stNow.why || '읽지 못함'}) — 보관 세대를 고르면 그 시점이 분명합니다`);
      }
      const ctx = await ctxOf(vcId, name, snap, now, archived, { live: !archived && cl?.mode === 'query', liveEdge });
      const vc = ctx.vcs.find((v) => String(v.id) === vcId) || { id: vcId, name };
      // 자료 시점 칸(반증 L4 — 지금 서빙 중인 마지막 값을 '지금 값' 이라 적지 않는다)
      const asOfCell = archived ? `${stamp(archived.at)} 보관` : row.fresh ? `지금 값 ${stamp(row.at)}${liveEdge ? ` · 실시간 칸은 ${stamp(liveEdge.at)} 엣지 조회분` : ''}` : `마지막 값 ${stamp(row.at)} · 지금 값 아님`;
      const tail = archived ? `_보관본_${fileStampOf(archived.at)}` : '';
      const put = (key, r) => {
        if (!r?.buffer) { row.note.push(`${FILE_TEXT[key]} — ${r?.note || '만들지 못함'}`); return; }
        const fn = uniq(`${FILE_TEXT[key]}_${safePart(name)}${tail}.xlsx`);
        entries.push({ name: fn, data: r.buffer }); row.files.push(fn);
        if (r.state === 'partial' && r.note) row.note.push(`${FILE_TEXT[key]} — ${r.note}`);
      };
      if (want.has('vm')) { stop(); const keep = ctx.asOfText; ctx.asOfText = archived ? archived.text : asOfCell; put('vm', await vmFile(ctx, vc, edition, { signal })); ctx.asOfText = keep; }
      if (want.has('host')) { stop(); put('host', await hostFile(ctx, vc, edition, { signal })); }
      if (want.has('ds')) {
        stop();
        const list = (snap.datastores || []).filter((d) => d.vcenterId === vcId);
        put('ds', { buffer: (await renderTableWorkbook({ created: now, sheets: [{ ...dsSheet(list, asOfCell, admin), title: `${name} — 데이터스토어`, note: archived ? `⚠ ${archived.text}` : row.fresh ? `기준 ${stamp(row.at)}` : `⚠ ${asOfCell}` }] }, { signal })).buffer });
      }
      if (want.has('net')) {
        stop();
        const list = (snap.networks || []).filter((n) => n.vcenterId === vcId);
        put('net', { buffer: (await renderTableWorkbook({ created: now, sheets: [{ ...netSheet(list, asOfCell), title: `${name} — 네트워크`, note: archived ? `⚠ ${archived.text}` : row.fresh ? `기준 ${stamp(row.at)}` : `⚠ ${asOfCell}` }] }, { signal })).buffer });
      }
      if (want.has('ipLedger')) {
        stop();
        const r = await ipLedgerFile(ctx, vc, { signal });
        put('ipLedger', r);
        if (archived && r?.buffer) row.note.push('05 IP 대장 — 대역 정의는 지금 값, VM 주소는 보관본 시점');
      }
    } catch (err) {
      if (err?.code === 'aborted') throw err;
      row.note.push(`만들지 못함 — ${err?.code === 'sha' ? '보관 파일의 지문이 색인과 다릅니다(손상 또는 바뀐 파일)' : err?.code === 'not-found' || err?.code === 'ENOENT' ? '그 세대 파일이 없습니다(그사이 지워졌습니다)' : safeErrText(err).slice(0, 200)}`);
    }
  }
  stop();
  // 00 읽는법 — vCenter 별 자료 시점 표 + 자료 종류별 줄. 수를 더하는 것은 '지금 값(정상)' 뿐이다 — 보관본 · 추적 기록 · 지금 값 아님은 vCenter 마다 시점이
  //   달라 한 수로 더하지 않는다(반증 L3). 모르는 수(null)는 더하지 않고 '—'.
  const sum = (k, pick) => { const xs = rows.filter(pick).map((r) => r[k]).filter((v) => typeof v === 'number'); return xs.length ? xs.reduce((n, v) => n + v, 0) : null; };
  const kinds = [['지금 값(정상)', (r) => r.kind === 'current' && r.fresh, true], ['지금 서빙 중인 마지막 값', (r) => r.kind === 'current' && !r.fresh, false],
    ['보관본', (r) => r.kind === 'gen', false], ['추적 기록(축약)', (r) => r.kind === 'roster', false]];
  const readme = await renderTableWorkbook({ created: now, sheets: [
    { name: '자료 시점', title: '오프라인 포함 전체 내보내기 — vCenter 별 자료 시점', note: `만든 시각 ${stamp(now)} · 판본 ${admin ? '관리자' : '일반'} · 보관본은 지금 값이 아닙니다(파일 이름 · 시트 기준 줄 · 자료 시점 열에 그 시각)`,
      head: ['vCenter', '자료', '시점(포탈 시각)', '지금 상태', 'VM', '호스트', '실시간 전용 칸(MAC · UUID · 생성일)', '파일', '참고'],
      rows: [
        ...rows.map((r) => [r.name, r.label || '—', r.at != null ? stamp(r.at) : '—', r.nowState, r.vms, r.hosts, r.live, r.files.join(' · ') || '—', r.note.join(' · ')]),
        ...kinds.filter(([, p]) => rows.some(p)).map(([k, p, add]) => (add
          ? [`합계 — ${k}`, `${rows.filter(p).length}곳`, '—', '—', sum('vms', p), sum('hosts', p), '—', '—', '같은 시각대의 지금 값만 더했습니다']
          : [`${k}`, `${rows.filter(p).length}곳`, '—', '—', '—', '—', '—', '—', 'vCenter 마다 시점이 달라 수를 더하지 않습니다 — 위 줄을 보세요'])),
      ] },
    { name: '읽는 법', head: ['항목', '설명'], rows: [
      ['보관본', '포탈이 디스크에 굳혀 둔 그 시점의 vCenter 값입니다(최근본 · 일 세대 · 장애 직전 · 급변 직전). 지금 값이 아닙니다.'],
      ['장애 직전', '수집이 정상에서 끊김으로 바뀌는 순간의 마지막 정상 값입니다.'],
      ['급변 직전', '접속은 됐지만 VM · 호스트 수가 크게 줄었을 때, 줄기 전의 값입니다(삭제 · 암호화 사고 대비).'],
      ['실시간 전용 칸', 'NIC MAC · UUID · 생성일 · 디스크 파일은 일 세대에서 하루 한 번 조회해 보관합니다. 보관되지 않은 칸은 0 이나 빈칸이 아니라 ‘수집 안 됨’ 입니다.'],
      ['보관본의 호스트 파일', '최근 재부팅 · 하드웨어(iDRAC) · Veeam 은 지금 값이라 넣지 않았습니다(보관 시점과 다릅니다).'],
      ['추적 기록(축약)', '보관본이 없는 vCenter 는 VM 추적 기록의 9개 열만 있습니다(호스트 · 데이터스토어 · 네트워크 파일 없음).'],
      ['판본', admin ? '관리자 판본 — 가림 없음.' : '일반 판본 — NIC MAC · 하드웨어(iDRAC) · 데이터스토어 원격 호스트를 가렸습니다(VM · ESXi 호스트 이름은 그대로 — 인프라 자산 메일 일반 판본과 같은 규칙).'],
      ['보관본의 VM 파일', 'Veeam 백업 열과 게스트 디스크 수집 DB 값은 넣지 않았습니다(지금 값이라 보관 시점과 다릅니다). 가동 일수 · 스냅샷 경과 같은 계산은 보관 시각 기준입니다.'],
      ['05 IP 대장(보관본)', '대역 정의 · 원장은 지금 값, VM 주소는 그 보관본의 값입니다 — 파일 안에는 시점 표시가 없으니 파일 이름의 보관 시각으로 구분하세요.'],
    ] },
  ] }, { signal });
  const buffer = await zipManyAsync([{ name: '00_읽는법.xlsx', data: readme.buffer || readme }, ...entries]);
  return { buffer, entries: [{ name: '00_읽는법.xlsx' }, ...entries.map((x) => ({ name: x.name, bytes: x.data?.length ?? null }))], rows };
}
