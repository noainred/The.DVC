// IpamSubnets.jsx — 대역 탭(v3.4.0 재설계 묶음 가 · 시안 docs/design/ipam-redesign ② Subnets.dc.html).
// 예전 '서브넷 대장' 은 /24 칩을 전부(수백 개) 늘어놓고 같은 목록의 드롭다운을 또 그렸다 — 찾을 수 있는 목록 하나로 바꾼다.
// 맵 칸 종류는 ipamHomeText.mapCellKind 하나(표의 행 색과 같은 뜻).
// v3.113(시안 충실도 점검 — docs/design/AUDIT-design-fidelity-2026-12-19.md §3 #1): v3.4.0 이 시안의 목록 칩 · 줄 아래 글 · 대역 머리 숫자 5칸 ·
//   '대역 정책' 단추 · 보기 전환 · VM/물리 서버 색 · 고른 주소 패널 · 빈 주소 줄(예약하기) · 대장 미리 보기를 빼고 구현했고 기록도 없었다 — 시안대로 채운다.
//   판정은 새로 만들지 않는다: 칸 종류 · 빈 주소 · 숫자는 ipamHomeText(mapCellKind 하나), 목록의 정책 · 문제 수는 서버 subnetsFromRows(시트와 같은 판정 — 시험 ipamSubnetsFidelity3113).
import React, { useMemo, useState } from 'react';
import { putJson } from '../../api.js';
import {
  MAP_KINDS, filterSubnets, freeLasts, kindLabel, mapCellKind, mapCounts, occOf, pctText, previewRows,
  SUBNET_CHIPS, subnetChipCounts, subnetChipMatch, subnetMetaText,
} from './ipamHomeText.js';
import { Meter } from './IpamHome.jsx';
import { DiscoveryBadge, MgmtBadge } from './ipamShared.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';

const SORTS = [['used', '사용률 높은 순'], ['base', '대역 순']];

/** 왼쪽 대역 목록 — 찾기 · 칩(전체 · 80% 이상 · 용도 없음 · 정책 있음) · 정렬 · 고른 대역 표시. 한 번에 그리는 줄은 limit(정렬 뒤 자른다). */
export function SubnetList({ subnets, base, onPick, err, limit = 300, initialChip = 'all', corp = null, onClearCorp = null }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('used');
  const [chip, setChip] = useState(initialChip);
  // v3.135(시안 ① 현황 '법인별' — 행을 누르면 그 법인의 대역으로): 법인 vCenter 가 하나라도 쓰는 대역만(대역 목록의 vcIds — 서버 subnetsFromRows)
  const inCorp = useMemo(() => {
    if (!corp || !Array.isArray(subnets)) return subnets;
    // 법인별 표의 '대역' 칸과 같은 집합 — 그 법인 주소가 있는 /24(ipamHomeCorp.corpRows bases · 스캔만 있는 대역 포함). 옛 호출(bases 없음)은 vcIds 로.
    if (Array.isArray(corp.bases)) { const bs = new Set(corp.bases); return subnets.filter((s) => bs.has(s.base)); }
    const ids = new Set((corp.vcenterIds || []).map(String));
    return subnets.filter((s) => (s.vcIds || []).some((id) => ids.has(String(id))));
  }, [subnets, corp]);
  const chipCounts = useMemo(() => subnetChipCounts(inCorp), [inCorp]);
  const list = useMemo(() => {
    const f = filterSubnets(inCorp, q).filter((s) => subnetChipMatch(chip, s))
      .map((s, i) => ({ ...s, i, occ: occOf(s), pct: (occOf(s) / 254) * 100 })); // v3.5.0: 점유 = 대장 + 예약 + DHCP
    if (sort === 'used') f.sort((a, b) => (b.pct - a.pct) || (a.i - b.i));
    return f;
  }, [inCorp, q, sort, chip]);
  const shown = list.slice(0, limit);
  return (
    <section className="card ipam-netlist" aria-label="대역 목록">
      <div className="ipam-netlist-top">
        <input className="input" type="search" aria-label="대역 · 용도 · vCenter 찾기" placeholder="대역 · 용도 · vCenter 찾기 — 10.20.30" value={q} onChange={(e) => setQ(e.target.value)} />
        {corp && (
          <div className="flex gap" style={{ alignItems: 'center', fontSize: 12, flexWrap: 'wrap' }}>
            <span className="ipam-fchip on" style={{ cursor: 'default' }}>법인 {corp.name} · vCenter {(corp.vcenterIds || []).length}</span>
            {onClearCorp && <button type="button" className="ipam-link" onClick={onClearCorp}>법인 거르기 풀기</button>}
          </div>
        )}
        <div className="ipam-chips" role="group" aria-label="대역 거르기">
          {SUBNET_CHIPS.map(([k, l]) => (
            <button key={k} type="button" className={`ipam-fchip${chip === k ? ' on' : ''}`} aria-pressed={chip === k} onClick={() => setChip(k)}>
              {l} <span className="mono">{(chipCounts[k] ?? 0).toLocaleString()}</span>
            </button>
          ))}
        </div>
        <div className="flex gap" style={{ alignItems: 'center', fontSize: 12, flexWrap: 'wrap' }}>
          <label className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>정렬
            <Select className="select" sort={false} value={sort} onChange={(e) => setSort(e.target.value)} style={{ padding: '3px 6px', fontSize: 12 }}>
              {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </label>
          <span className="muted" style={{ marginLeft: 'auto' }}>{(inCorp || []).length.toLocaleString()}개 중 {list.length.toLocaleString()}개{list.length > shown.length ? ` · 앞 ${shown.length}개` : ''}</span>
        </div>
      </div>
      {err && <div className="banner warn" style={{ margin: '0 10px 8px' }}>대역 목록을 읽지 못했습니다(0개라는 뜻이 아닙니다){(subnets || []).length ? ' — 아래는 직전에 받은 목록입니다' : ''}: {err}</div>}
      <div className="ipam-netlist-rows">
        {shown.length === 0 && <div className="muted" style={{ padding: 12, fontSize: 12 }}>{q || chip !== 'all' ? '조건에 맞는 대역이 없습니다.' : '대역이 없습니다.'}</div>}
        {shown.map((s) => (
          <button key={s.base} type="button" className={`ipam-net${s.base === base ? ' on' : ''}`} aria-current={s.base === base ? 'true' : undefined} onClick={() => onPick(s.base)}>
            {s.purpose ? <span className="ipam-net-pur">{s.purpose}</span> : <span className="ipam-net-pur none">용도 없음 — 넣기</span>}
            <span className="mono muted" style={{ fontSize: 11.5 }}>{s.occ}/254</span>
            <span className="mono" style={{ gridColumn: '1 / 3', fontSize: 12 }}>{s.subnet}</span>
            <span style={{ gridColumn: '1 / 3' }}><Meter pct={s.pct} /></span>
            <span className="muted" style={{ gridColumn: '1 / 3', fontSize: 11.5, overflowWrap: 'anywhere' }}>{subnetMetaText(s, s.pct)}</span>
          </button>
        ))}
        {list.length > shown.length && <div className="muted" style={{ padding: '8px 12px', fontSize: 12 }}>나머지 {(list.length - shown.length).toLocaleString()}개는 찾기 · 칩으로 좁히면 보입니다.</div>}
      </div>
    </section>
  );
}

/** 대역 머리 숫자 칸 하나 — 값이 없으면 '—'(0 으로 꾸미지 않는다). */
function St({ n, l, tone }) {
  return <div className="ipam-st"><b className={tone ? `ipam-st-${tone}` : undefined}>{n == null ? '—' : n.toLocaleString()}</b><span>{l}</span></div>;
}

/**
 * 대역 머리 카드(시안 ②): 큰 용도 · 대역 · vCenter · 숫자 5칸(사용 중 · 예약 · DHCP · 빈 주소 · 문제) · '대역 정책' · '엑셀' · 용도 편집.
 * 숫자는 시트 행의 칸 종류(mapCounts) — 맵 범례와 같은 수다(머리와 맵이 다른 수를 보이지 않게).
 */
export function SubnetHead({ sheet, base, note, counts, onPolicies, onExport, editor }) {
  const names = Array.isArray(note?.vcNames) ? note.vcNames : [];
  const extra = Math.max(0, (note?.vcCount || 0) - names.length);
  return (
    <div className="card ipam-range-card">
      <div className="ipam-range-id">
        <span className={note?.purpose ? 'ipam-range-pur' : 'ipam-range-pur none'}>{note?.purpose || '용도 없음'}</span>
        <span>
          <span className="mono" style={{ fontSize: 14, fontWeight: 600 }}>{sheet?.subnet || `${base}.0/24`}</span>{' '}
          <span className="muted" style={{ fontSize: 12 }}>{names.length ? `${names.join(' · ')}${extra ? ` 외 ${extra}` : ''}` : '이 범위에 주소를 둔 vCenter 없음'}</span>
        </span>
      </div>
      <St n={counts?.used} l="사용 중" />
      <St n={counts?.rsv} l="예약" />
      <St n={counts?.dhcp} l="DHCP" />
      <St n={counts?.free} l="빈 주소" tone="ok" />
      <St n={counts?.bad} l="문제" tone="crit" />
      <div className="ipam-range-btns">
        {onPolicies && <button type="button" className="logout-btn" style={{ padding: '6px 12px' }} onClick={onPolicies} title="이 대역을 덮는 예약 · DHCP · 숨김 정책을 보고 고친다">대역 정책{(sheet?.policies || []).length ? ` ${sheet.policies.length}` : ''}</button>}
        {onExport && <button type="button" className="logout-btn" style={{ padding: '6px 12px' }} onClick={onExport}>엑셀</button>}
      </div>
      {note?.desc ? <div className="muted ipam-range-desc">{note.desc}</div> : null}
      {editor ? <div className="ipam-range-edit">{editor}</div> : null}
    </div>
  );
}

/** 보기 전환(시안 ②: 주소 맵 · 대장(표) · 시간대별 — 시간대별은 예전 '네트워크 맵'(대역의 OS별 · 시간대별 사용/미사용) 화면을 고른 대역으로 연다). */
export function SubnetViewSeg({ mode, onMode }) {
  return (
    <span className="ipam-seg" role="group" aria-label="대역 보기">
      {[['map', '주소 맵'], ['table', '대장(표)'], ['time', '시간대별']].map(([k, l]) => (
        <button key={k} type="button" className={mode === k ? 'on' : ''} aria-pressed={mode === k} onClick={() => onMode(k)}>{l}</button>
      ))}
    </span>
  );
}

/** 맵 범례 — 시안 순서. 시안에 없는 칸(수동 등록 · 해제 이력)은 그 대역에 있을 때만. */
export function SubnetMapLegend({ counts }) {
  return (
    <div className="ipam-map-lg">
      {MAP_KINDS.filter(([k, , opt]) => !opt || (counts?.[k] || 0) > 0).map(([k, l]) => (
        <span key={k}><i className={`ipam-mc ${k}`} />{l} <b>{(counts?.[k] || 0).toLocaleString()}</b></span>
      ))}
    </div>
  );
}

/** 주소 맵 — 칸 하나가 주소 하나(.0 ~ .255). 칸을 누르면 그 주소를 고른다(오른쪽 패널 · 아래 미리 보기가 따라간다). */
export function SubnetMap({ rows, base, sel, onPick }) {
  if (!(rows || []).length) return null;
  return (
    <div className="ipam-map" role="group" aria-label={`${base}.0/24 주소 맵 — 칸 하나가 주소 하나`}>
      {rows.map((r) => {
        const kind = mapCellKind(r);
        const tip = `${r.ip} · ${kindLabel(kind)}${r.hostname ? ` · ${r.hostname}` : ''}`;
        return (
          <button key={r.ip} type="button" className={`ipam-mc ${kind}${sel === r.ip ? ' sel' : ''}`} title={tip} aria-label={tip}
            aria-pressed={sel === r.ip} disabled={kind === 'nw'} onClick={() => onPick(r)}>{r.last}</button>
        );
      })}
    </div>
  );
}

const STATE_TAG = { vm: ['사용 중', 'blue'], bm: ['사용 중', 'blue'], man: ['수동 등록', 'blue'], scan: ['스캔으로만 확인', 'teal'], bad: ['중복', 'red'], rsv: ['예약', 'amber'], dhcp: ['DHCP', 'gray'], rel: ['해제(이력)', 'amber'], free: ['빈 주소', 'gray'], nw: ['네트워크 주소', 'gray'] };
function StateTag({ r }) {
  const k = mapCellKind(r);
  const [l, c] = STATE_TAG[k] || [k, 'gray'];
  return <span className={`badge ${c}`}>{r.status === 'multihomed' ? '복수IP' : l}</span>;
}
const ownerKind = (r) => ({ vm: 'VM', host: '물리 서버', manual: '수동 등록', scanned: '스캔' }[r?.ownerType] || '');

/**
 * 고른 주소 패널(시안 ②): 주소 · 상태 · 자원 · 같은 주소(중복) · 확인 · 관리 · 용도 · 요청자 · 할당자 · 메모 · '상세 열기' · '관리 · 메모 편집' · 이 대역의 정책.
 * 값이 없는 칸은 '—'(0 이나 빈 글로 꾸미지 않는다). 편집 단추는 관리 권한일 때만.
 */
export function SubnetAddrPanel({ row, policies, mgmtLabel, onOpen, onEditMgmt, onEditMemo }) {
  if (!row) {
    return <aside className="card ipam-addr" aria-label="고른 주소"><span className="muted" style={{ fontSize: 12.5 }}>맵에서 주소를 누르면 여기에 그 주소의 자원 · 관리 정보가 보입니다.</span></aside>;
  }
  const names = String(row.hostname || '').split(' / ').filter(Boolean);
  const dash = <span className="muted">—</span>;
  return (
    <aside className="card ipam-addr" aria-label={`고른 주소 ${row.ip}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span className="mono" style={{ fontSize: 16, fontWeight: 700 }}>{row.ip}</span><StateTag r={row} />
      </div>
      <dl className="ipam-kv">
        <dt>자원</dt><dd>{names[0] ? <><b>{names[0]}</b> <span className="muted">{[ownerKind(row), row.power === 'On' ? '켜짐' : row.power === 'Off' ? '꺼짐' : ''].filter(Boolean).join(' · ')}</span></> : dash}</dd>
        {names.length > 1 && <><dt>같은 주소</dt><dd>{names.slice(1).map((n) => <b key={n} style={{ display: 'block' }}>{n}</b>)}</dd></>}
        <dt>확인</dt><dd>{row.discovery ? <DiscoveryBadge d={row.discovery} /> : dash}</dd>
        <dt>관리</dt><dd>{row.mgmtStatus ? <MgmtBadge s={row.mgmtStatus} /> : dash}{row.appliedBy === 'range-policy' ? <span className="muted" style={{ fontSize: 11 }}> 정책 {row.rangePolicySpec}</span> : null}</dd>
        <dt>용도</dt><dd>{row.ipPurpose || dash}</dd>
        <dt>요청자</dt><dd>{row.requester || dash}</dd>
        <dt>할당자</dt><dd>{row.assigner || dash}</dd>
        <dt>메모</dt><dd>{row.memo || dash}{(row.tags || []).map((t) => <span key={t} className="badge blue" style={{ marginLeft: 4, fontSize: 10 }}>{t}</span>)}</dd>
      </dl>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {row.status !== 'network' && <button type="button" className="login-btn" style={{ flex: 'none', padding: '6px 12px', fontSize: 12 }} onClick={() => onOpen(row)}>상세 열기</button>}
        {onEditMgmt && <button type="button" className="logout-btn" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => onEditMgmt(row)} title="관리상태 · 용도 · 요청자 · 할당자">{mgmtLabel || '관리 편집'}</button>}
        {onEditMemo && <button type="button" className="logout-btn" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => onEditMemo(row)}>메모 편집</button>}
      </div>
      <div className="ipam-addr-pol">
        <span style={{ fontSize: 12, fontWeight: 700 }}>이 대역의 정책</span>
        {(policies || []).length === 0
          ? <span className="muted" style={{ fontSize: 12 }}>이 대역을 덮는 정책이 없습니다.</span>
          : policies.map((p) => (
            <span key={p.id} style={{ fontSize: 12 }}><span className="mono">{p.spec}</span> <MgmtBadge s={p.status} />{p.label ? <span className="muted"> {p.label}</span> : null}</span>
          ))}
      </div>
    </aside>
  );
}

/** 빈 주소 줄(시안 ②): 빈 주소 끝 조각 칩 · '.N 예약하기'(고른 주소가 빈 주소면 그것, 아니면 첫 빈 주소). 칩이 많으면 앞 60개 + '외 N'. */
export function FreeAddrCard({ rows, target, onPick, onReserve, cap = 60 }) {
  const frees = useMemo(() => freeLasts(rows), [rows]);
  return (
    <div className="card ipam-free" aria-label="빈 주소">
      <h3 className="ipam-h3">빈 주소 {frees.length.toLocaleString()}개</h3>
      <span className="muted" style={{ fontSize: 12 }}>스캔에도 응답이 없고 예약 · 정책에도 없는 주소(해제 이력이 있는 주소는 빼고 셉니다)</span>
      <span style={{ flexBasis: '100%', height: 0 }} />
      {frees.slice(0, cap).map((n) => (
        <button key={n} type="button" className={`badge gray mono ipam-free-chip${target?.last === n ? ' on' : ''}`} onClick={() => onPick(n)} aria-pressed={target?.last === n}>.{n}</button>
      ))}
      {frees.length > cap && <span className="muted" style={{ fontSize: 12 }}>외 {(frees.length - cap).toLocaleString()}개</span>}
      {frees.length === 0 && <span className="muted" style={{ fontSize: 12 }}>이 대역에는 빈 주소가 없습니다.</span>}
      {onReserve && target && <button type="button" className="login-btn" style={{ flex: 'none', marginLeft: 'auto', padding: '6px 12px', fontSize: 12 }} onClick={() => onReserve(target)} title="관리상태 편집 창을 '예약' 으로 채워 엽니다 — 저장해야 바뀝니다">.{target.last} 예약하기</button>}
    </div>
  );
}

/** 대장 미리 보기(시안 ②): 고른 주소 앞뒤 몇 행 · '대장(표)으로 보기'. */
export function LedgerPreview({ rows, sel, onPick, onTable }) {
  const list = useMemo(() => previewRows(rows, sel), [rows, sel]);
  if (!list.length) return null;
  return (
    <div className="card" style={{ overflow: 'hidden' }} aria-label="대장 미리 보기">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', flexWrap: 'wrap' }}>
        <h3 className="ipam-h3">대장</h3><span className="muted" style={{ fontSize: 12 }}>맵에서 고른 주소 앞뒤 · 254행 전체는 대장(표) 보기</span>
        <button type="button" className="logout-btn" style={{ marginLeft: 'auto', padding: '5px 11px', fontSize: 12 }} onClick={onTable}>대장(표)으로 보기</button>
      </div>
      <div className="table-wrap">
        <STable minWidth={720} wrap={false}>
          <thead><tr><th>주소</th><th>상태</th><th>호스트명 · 자원</th><th>용도</th><th>요청자</th><th>할당자</th><th>관리</th><th>메모</th></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.ip} className={r.ip === sel ? 'ipam-row-sel' : undefined} style={mapCellKind(r) === 'bad' ? { background: 'rgba(239,68,68,.08)' } : undefined}>
                <td data-sort={r.last}><button type="button" className="cell-link mono" onClick={() => onPick(r)}>.{r.last}</button></td>
                <td><StateTag r={r} /></td>
                <td>{r.hostname ? <><b>{r.hostname}</b> <span className="muted">{ownerKind(r)}</span></> : <span className="muted">—</span>}</td>
                <td>{r.ipPurpose || <span className="muted">—</span>}</td>
                <td>{r.requester || <span className="muted">—</span>}</td>
                <td>{r.assigner || <span className="muted">—</span>}</td>
                <td>{r.mgmtStatus ? <MgmtBadge s={r.mgmtStatus} /> : <span className="muted">—</span>}</td>
                <td>{r.memo || <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </STable>
      </div>
    </div>
  );
}

/** 맵 · 패널이 쓰는 칸 숫자 — 머리 숫자와 범례가 같은 계산을 쓴다. */
export function useSheetCounts(rows) {
  return useMemo(() => mapCounts(rows), [rows]);
}

/**
 * v3.5.0(재설계 묶음 나 — 시안 ② 대역 용도): 고른 대역의 용도 · 설명 편집. 운영자 이상 + 전체 범위만 저장된다(서버 PUT /tools/ipam/subnet-note —
 * 범위 계정은 403 을 받고 그 사유를 그대로 보인다). 400(길이 초과 등)은 putJson 이 본문으로 돌려준다.
 */
export function SubnetPurposeEdit({ base, note, onSaved }) {
  const [purpose, setPurpose] = useState(note?.purpose || '');
  const [desc, setDesc] = useState(note?.desc || '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  // 대역을 바꾸면 그 대역의 값으로(이전 대역의 입력을 새 대역에 남기지 않는다).
  React.useEffect(() => { setPurpose(note?.purpose || ''); setDesc(note?.desc || ''); setMsg(null); }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = purpose !== (note?.purpose || '') || desc !== (note?.desc || '');
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await putJson('/tools/ipam/subnet-note', { base, purpose, desc });
      if (r?.ok) { setMsg({ ok: true, text: '저장했습니다.' }); onSaved?.(base, r.note || { purpose: '', desc: '' }); }
      else setMsg({ ok: false, text: r?.error || '저장하지 못했습니다.' });
    } catch (e) { setMsg({ ok: false, text: e?.message || '저장하지 못했습니다.' }); }
    setBusy(false);
  };
  return (
    <div className="ipam-purpose-edit" role="group" aria-label={`${base}.0/24 대역 용도`}>
      <label style={{ flex: '1 1 160px', maxWidth: 240 }}>대역 용도<input className="input" value={purpose} maxLength={80} onChange={(e) => setPurpose(e.target.value)} placeholder="예: 웹 서비스망" style={{ fontWeight: 700 }} /></label>
      <label style={{ flex: '3 1 240px' }}>설명<input className="input" value={desc} maxLength={500} onChange={(e) => setDesc(e.target.value)} placeholder="이 대역을 무엇에 쓰는지 · 할당 규칙" /></label>
      <button type="button" className="login-btn" style={{ flex: 'none', padding: '7px 14px' }} disabled={busy || !dirty} onClick={save}>{busy ? '저장 중…' : '저장'}</button>
      {note?.noteBy || note?.noteAt ? <span className="muted" style={{ fontSize: 11.5, paddingBottom: 8 }}>마지막 수정 {note.noteBy || '—'}{note.noteAt ? ` · ${String(note.noteAt).slice(0, 10)}` : ''}</span> : null}
      {msg && <span style={{ fontSize: 12, paddingBottom: 8, color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.text}</span>}
    </div>
  );
}
