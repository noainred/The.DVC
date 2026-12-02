// views/tools/GuestOsActual.jsx — Guest OS 도구 '실제 설치 OS' VM 목록(실제 OS 4단계 · 시안 docs/design/real-os/VmList.dc.html · 컨펌 2026-12-01).
// 서버 /tools/guest-os/actual-vms(inventory/osActual.js buildOsActualVms) — 판정은 Summary 합계와 같은 함수(칩 수 = Summary 카드 수).
import React, { useState, useEffect } from 'react';
import { STable } from '../../components/STable.jsx';
import { useTool } from './shared.jsx';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import Select from '../../components/Select.jsx';
import { WRAP_CELL, WRAP_NUM, versionSortKey } from './realOsProbeText.js';
import { BreakText, NameText } from './realOsCells.jsx';
import { actualChips, statusBadge, natureText, osCellText, kernelText, observedText } from './guestOsActualText.js';

/** 표 최소 폭 — 칸 최소 폭 합(VM 150 · vCenter 90 · OS 130 · 커널 190 · 상태 130 · 설정값 170 · 성격 110). 넘으면 표 안 가로 스크롤. */
export const ACTUAL_VM_TABLE_MIN = 970;
const VIEW_LIMIT = 300;

export function GuestOsActual({ scope }) {
  const [chip, setChip] = useState('all');
  const [kind, setKind] = useState('');
  const [nature, setNature] = useState('all');
  const [qIn, setQIn] = useState('');   // 입력칸 값(글자마다) — 요청은 멈춘 뒤 300ms(v3.71 반증 E: 글자마다 요청 · 화면 전체가 로딩으로 내려가 입력칸이 사라졌다)
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [last, setLast] = useState(null);   // 마지막으로 받은 응답 — 조건을 바꿔 다시 부르는 동안에도 입력칸 · 표를 내리지 않는다
  useEffect(() => { const t = setTimeout(() => setQ(qIn), 300); return () => clearTimeout(t); }, [qIn]);
  const params = { ...(scope ? { vcenterId: scope } : {}), ...(chip !== 'all' ? { chip } : {}), ...(kind ? { kind } : {}), ...(nature !== 'all' ? { nature } : {}), ...(q.trim() ? { q: q.trim() } : {}) };
  const { loading, data: fresh, error } = useTool('/tools/guest-os/actual-vms', params);
  useEffect(() => { if (fresh) setLast(fresh); }, [fresh]);
  const data = fresh || last;
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox message={error} />;
  if (!data) return null;
  const chips = actualChips(data);
  const items = Array.isArray(data.items) ? data.items : [];
  return (
    <div>
      <div className="flex gap wrap" style={{ marginBottom: 8, alignItems: 'center' }}>
        {chips.map((c) => (
          <button key={c.key} type="button" aria-pressed={chip === c.key} className={chip === c.key ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '6px 11px', fontSize: 12 }} onClick={() => setChip(c.key)}>
            {c.label} {c.count.toLocaleString('en-US')}
          </button>
        ))}
      </div>
      <div className="flex gap wrap" style={{ marginBottom: 10, alignItems: 'center' }}>
        <Select sort={false} className="select" value={kind} onChange={(e) => setKind(e.target.value)} style={{ fontSize: 12 }} aria-label="실제 OS 종류">
          <option value="">종류 전체</option>
          {(data.kinds || []).map((k) => <option key={k.kind} value={k.kind}>{k.name} ({k.count.toLocaleString('en-US')})</option>)}
        </Select>
        <Select sort={false} className="select" value={nature} onChange={(e) => setNature(e.target.value)} style={{ fontSize: 12 }} aria-label="성격">
          <option value="all">성격 전체</option>
          <option value="general">일반 VM 만</option>
          <option value="special">어플라이언스 · 시스템 VM 만</option>
        </Select>
        <input className="input" style={{ maxWidth: 220 }} placeholder="VM 이름" value={qIn} onChange={(e) => setQIn(e.target.value)} aria-label="VM 이름" />
        <span className="muted" style={{ fontSize: 12 }}>{data.total.toLocaleString('en-US')} VM{data.omitted > 0 ? ` · 상한으로 ${data.omitted.toLocaleString('en-US')}대 생략` : ''} · 지원 기준 표 {data.asOf || '—'}{loading || qIn !== q ? ' · 불러오는 중…' : ''}</span>
      </div>
      {error && <div className="banner warn" style={{ marginBottom: 8 }}>목록을 다시 읽지 못했습니다: {String(error)} — 아래는 직전에 받은 목록입니다.</div>}
      {data.storeUnavailable && <div className="banner warn" style={{ marginBottom: 8 }}>실제 OS 저장소(os-inventory.db)를 지금 읽지 못해 꺼진 VM 등의 마지막 확인값을 쓰지 못했습니다 — 그동안 '확인 안 됨' 이 늘어 보입니다(저장소가 다시 열리면 돌아옵니다 — 계속되면 서비스 점검의 실제 OS 기록 행에서 원인을 확인하세요).</div>}
      <STable className="v3-table" minWidth={ACTUAL_VM_TABLE_MIN} limit={all ? 0 : VIEW_LIMIT}>
        <thead><tr>
          <th>VM</th><th>vCenter</th><th>실제 OS ·<br />버전</th><th>커널 /<br />빌드</th><th>지원 상태</th><th>vCenter<br />설정값</th><th>성격 ·<br />제품</th>
        </tr></thead>
        <tbody>
          {items.map((r) => {
            const b = statusBadge(r);
            return (
              <tr key={r.id} data-rowid={r.id}>
                <td style={{ ...WRAP_CELL, minWidth: 150 }}>
                  <span className={`dot ${r.powerState === 'POWERED_ON' ? 'green' : 'gray'}`} style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 8, marginRight: 6, background: r.powerState === 'POWERED_ON' ? 'var(--green)' : 'var(--muted)' }} />
                  <b><NameText text={r.name} /></b>{r.template && <span className="badge gray" style={{ marginLeft: 4 }}>템플릿</span>}
                </td>
                <td style={{ ...WRAP_CELL, minWidth: 90 }}><NameText text={r.vcenterName || r.vcenterId || '—'} /></td>
                <td style={{ ...WRAP_NUM, minWidth: 130 }} data-sort={r.os ? `${r.os} ${versionSortKey(r.version ?? '')}` : ''}>
                  {osCellText(r) ? <BreakText text={osCellText(r)} /> : <span className="muted">—</span>}
                  {observedText(r) && <div className="muted" style={{ fontSize: 11 }}>{observedText(r)}</div>}
                </td>
                <td className="mono" style={{ ...WRAP_NUM, minWidth: 190, fontSize: 12 }}>{kernelText(r) ? <BreakText text={kernelText(r)} mono /> : <span className="muted">—</span>}</td>
                <td style={{ ...WRAP_CELL, minWidth: 130 }} data-sort={b.sort}>
                  {b.badge ? <span className={`badge ${b.tone}`}>{b.text}</span> : <span className="muted">{b.text}</span>}
                  {b.sub && <div className="muted" style={{ fontSize: 11 }}>{b.sub}</div>}
                </td>
                <td style={{ ...WRAP_CELL, minWidth: 170, ...(r.configDiffers === true ? { color: 'var(--amber)', fontWeight: 600 } : {}) }}>
                  {r.configOs || <span className="muted">—</span>}{!r.os && r.configOs && <span className="muted" style={{ fontWeight: 400, marginLeft: 4, fontSize: 11 }}>참고</span>}
                </td>
                <td style={{ ...WRAP_CELL, minWidth: 110 }}>{natureText(r).badge ? <span className="badge gray" style={{ marginRight: 4 }}>{natureText(r).badge}</span> : null}<span className={natureText(r).badge ? 'muted' : ''} style={{ fontSize: 12 }}>{natureText(r).text}</span></td>
              </tr>
            );
          })}
          {!items.length && <tr><td colSpan={7} className="center muted" style={{ padding: 16 }}>조건에 맞는 VM 이 없습니다.</td></tr>}
        </tbody>
      </STable>
      {!all && items.length > VIEW_LIMIT && <button type="button" className="tab" style={{ marginTop: 6, fontSize: 12 }} onClick={() => setAll(true)}>모두 보기({items.length.toLocaleString('en-US')})</button>}
      <p className="muted" style={{ fontSize: 12, margin: '8px 0 0', lineHeight: 1.6, whiteSpace: 'normal' }}>
        설정값이 실제 OS 와 다른 종류면 노란색으로 표시합니다. 꺼진 VM 은 꺼지기 전에 Tools 가 남긴 마지막 보고와 그 시각을 보여 줍니다.
        Tools 보고로 확인되지 않은 VM 은 게스트 조회(실제 OS 스캔) 결과와 그 시각을 보여 줍니다.
        어플라이언스는 vCenter 의 제품 정보로 판정합니다. 확인 안 된 VM 의 설정값은 참고로만 보여 주고 종류로 세지 않습니다.
        지원 상태는 Summary 합계와 같은 판정입니다(칩의 수가 Summary 카드의 수와 같습니다).
      </p>
    </div>
  );
}

