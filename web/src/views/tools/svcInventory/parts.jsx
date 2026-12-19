/**
 * 서비스 인벤토리 화면 부품(v2.887) — 칸 표시·구성원/영향 호스트 패널. 판정은 서버가 하고 여기는 그리기만 한다.
 */
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import { Loading, ErrorBox } from '../../../components/ui.jsx';
import { SRC_LABEL, SRC_SHORT, SRC_BADGE, REASON_TEXT, pctText, numText, faultsView, backupView, BACKUP_KINDS, BACKUP_MEMBER, BACKUP_UNKNOWN_TITLE, backupUnknownTitle, srcSummary, FAULT_REASON, UNCHECKED_BY, uncheckedText } from '../svcInventoryText.js';

export function UsageBar({ v, w = 56 }) {
  if (v == null) return <span className="muted">—</span>;
  const tone = v >= 90 ? 'var(--red)' : v >= 75 ? 'var(--amber)' : 'var(--accent)';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }} data-sort={v}>
      <span style={{ display: 'inline-block', width: w, height: 7, borderRadius: 4, background: 'var(--panel-2)', overflow: 'hidden' }}>
        <span style={{ display: 'block', height: '100%', width: `${Math.max(0, Math.min(100, v))}%`, background: tone }} />
      </span>
      {pctText(v)}
    </span>
  );
}

/** 사용률 한 칸 — CPU·메모리 두 줄(+못 읽음·오래됨). 열을 줄이려고 합쳤다(1440px 실측 — 따로 두면 뒤쪽 열이 가로 스크롤 뒤로 숨는다). */
export function UsagePair({ cpu, mem, missing = 0 }) {
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2, fontSize: 12 }}>
      <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><span className="muted" style={{ width: 26 }}>CPU</span><UsageBar v={cpu} w={36} /></span>
      <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><span className="muted" style={{ width: 26 }}>MEM</span><UsageBar v={mem} w={36} /></span>
      {missing ? <span className="badge amber" style={{ alignSelf: 'flex-start' }} title="사용률을 못 읽었거나 오래된 서버 — 합산에서 뺐습니다">못 읽음 {missing}</span> : null}
    </span>
  );
}
/** 구성원 수 한 칸 — 'VM 21 · BM 1' + '호스트 20 · 켜짐 19/22'. */
export function MemberCount({ st }) {
  const known = (st.power?.on || 0) + (st.power?.off || 0);
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2, whiteSpace: 'nowrap' }}>
      <span><b>VM {st.n.vm}</b><span className="muted"> · </span><b>BM {st.n.bm}</b></span>
      <span className="muted" style={{ fontSize: 11 }} title={`호스트 = 구성원 VM 이 올라간 ESXi 호스트 수(파생) · 켜짐 = 켜짐/전원을 아는 구성원${st.power?.unknown ? ` · 전원 모름 ${st.power.unknown}` : ''}`}>호스트 {st.hosts} · 켜짐 {st.power?.on || 0}/{known}{st.power?.unknown ? '*' : ''}</span>
    </span>
  );
}

export function TierBadge({ tier }) {
  const cls = tier === 1 ? 'red' : tier === 3 ? 'gray' : 'amber';
  return <span className={`badge ${cls}`} title={`등급 ${tier}`} style={{ minWidth: 18, justifyContent: 'center' }}>{tier}</span>;
}

/** 부품 장애 칸 — 구성원 장애 + (영향 호스트 장애, 공유). 기능 꺼짐·못 읽음이면 '—'. */
export function FaultCell({ f, meta, stale }) {
  const v = faultsView(f, meta?.available);
  if (stale) return <span className="muted" title="엣지 보고가 오래되어 장애 수를 모릅니다">—</span>;
  if (!v) return <span className="muted" title={FAULT_REASON[meta?.reason] || '장애 수를 모릅니다'}>—</span>;
  return (
    <span style={{ whiteSpace: 'nowrap' }} title={`구성원 장애 ${v.member} · 영향 호스트 장애 ${v.host}(다른 서비스와 공유)${v.unknown ? ` · 모름 ${v.unknown}` : ''}`}>
      {v.member ? <span className="badge red">{v.member}</span> : <span className="muted">0</span>}
      {v.host ? <span className="muted" style={{ marginLeft: 4, fontSize: 11 }}>+{v.host}h</span> : null}
    </span>
  );
}

export function BackupCell({ b, meta }) {
  const v = backupView(b, meta);
  if (!v) return <span className="muted" title="Bareos 백업을 쓰지 않습니다">해당 없음</span>;
  if (v.unknown === true) return <span className="muted" title="Bareos 원장을 읽지 못했습니다">모름</span>;
  const any = BACKUP_KINDS.some((k) => v[k]);
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap', maxWidth: 220 }}>{/* 8차 보강 D1: 분류가 늘어 한 줄이면 열이 넓어진다 — 줄을 바꾼다 */}
      {v.ok ? <span className="badge green" title={BACKUP_MEMBER.ok.title}>{v.ok}</span> : null}
      {v.fail ? <span className="badge red" title={BACKUP_MEMBER.fail.title}>{v.fail}</span> : null}
      {['never', 'off', 'cancel', 'none'].map((k) => (v[k] ? <span key={k} className={`badge ${BACKUP_MEMBER[k].badge}`} title={BACKUP_MEMBER[k].title}>{BACKUP_MEMBER[k].text} {v[k]}</span> : null))}
      {v.unknown ? <span className="muted" title={backupUnknownTitle(meta)}>모름 {v.unknown}</span> : null}
      {!any ? (v.na ? <span className="muted" title="이 법인은 Bareos 를 쓰지 않습니다(Director 매핑 없음)">해당 없음</span> : <span className="muted">—</span>) : null}
    </span>
  );
}

export function SrcCell({ src }) {
  const list = srcSummary(src);
  if (!list.length) return <span className="muted">—</span>;
  return (
    // 항목('폴더 23')만 줄바꿈을 막고 항목 사이는 줄바꿈된다 — 표 칸은 전역 `tbody td { white-space: nowrap }` 이라 여기서 normal 로 연다.
    //   출처가 셋 이상이면 칸 전체 nowrap 이 1440px '전체 법인' 표를 넘쳤다(6차 10 — 실측 27px · 구분자는 nowrap 밖에 둬야 줄바꿈 자리가 생긴다)
    <span style={{ fontSize: 12, whiteSpace: 'normal' }}>
      {list.map((x, i) => <React.Fragment key={x.k}>{i ? <span className="muted"> · </span> : null}<span title={SRC_LABEL[x.k]} style={{ whiteSpace: 'nowrap' }}>{x.label} <b>{x.n}</b></span></React.Fragment>)}
    </span>
  );
}

function memberSrc(m) {
  const multi = Array.isArray(m.tagValues) && m.tagValues.length > 1;
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
      <span className={`badge ${SRC_BADGE[m.src] || 'gray'}`} title={`${SRC_LABEL[m.src] || m.src}${m.via ? ` — ${m.via}` : ''}${m.reason ? ` — ${REASON_TEXT[m.reason] || m.reason}` : ''}`}>
        {SRC_SHORT[m.src] || '미지정'}{m.drift ? ' · 드리프트' : ''}{m.unchecked ? ' · 확인 안 됨' : ''}
      </span>
      {/* 반증 N7: 무엇을 확인하지 못했는지 · 고정한 구성원도 자동 판정을 확인하지 못했으면 알린다 */}
      {m.unchecked || m.autoUnchecked ? <span className="badge gray" title={uncheckedText(m.uncheckedBy)}>{m.autoUnchecked ? '자동 판정 ' : ''}{UNCHECKED_BY[m.uncheckedBy] || '입력'} 확인 안 됨</span> : null}
      {/* 태그 여럿(5차 M5·R14) — 서비스에 걸리는 값으로 정했다. 둘 이상의 서비스에 걸리면 '모호'(검토 탭 · 고정으로 정한다) */}
      {Array.isArray(m.ruleOverlap) && m.ruleOverlap.length ? <span className="badge amber" title={`다른 서비스로 가는 이름 규칙도 걸립니다: ${m.ruleOverlap.join(', ')} — 적용 순서(접두·접미 > 포함 · 긴 값)로 정했습니다. 맞지 않으면 고정하십시오`}>규칙 겹침</span> : null}
      {multi ? <span className={`badge ${m.tagAmbiguous ? 'amber' : 'gray'}`} title={`태그 ${m.tagValues.length}개: ${m.tagValues.join(', ')}${m.tagAmbiguous ? ' — 둘 이상의 서비스에 걸립니다(정렬 첫 값으로 정함 · 고정으로 정하십시오)' : ' — 서비스에 걸리는 값으로 정했습니다'}`}>{m.tagAmbiguous ? '태그 모호' : `태그 ${m.tagValues.length}`}</span> : null}
    </span>
  );
}
function powerDot(p) {
  if (p === true) return <span style={{ color: 'var(--green)' }} title="켜짐">●</span>;
  if (p === false) return <span className="muted" title="꺼짐">○</span>;
  return <span className="muted" title="전원 상태를 모릅니다(엣지 보고 서버 등)">◌</span>;
}
const backupMember = (b) => {
  if (b === undefined) return <span className="muted" title="이 법인은 Bareos 를 쓰지 않습니다(Director 매핑 없음)">해당 없음</span>;
  const x = typeof b === 'string' && Object.hasOwn(BACKUP_MEMBER, b) ? BACKUP_MEMBER[b] : null;   // 모르는 값 · null 은 모름(잡 없음으로 그리지 않는다)
  return x ? <span className={`badge ${x.badge}`} title={x.title}>{x.text}</span> : <span className="muted" title={BACKUP_UNKNOWN_TITLE}>모름</span>;
};

/** 구성원 표 + 영향 호스트 표. query 가 바뀌면 다시 읽는다(늦게 온 이전 응답은 버린다). */
/** 법인 열의 짧은 이름(법인 표와 같은 규칙 — 'vcenter-' 접두를 뗀다 · 전체 이름은 title). */
const shortCorpName = (n) => String(n || '').replace(/^vcenter-/, '');   // 칸이 좁으면 줄을 바꾼다(전역 tbody td nowrap 을 이 칸만 푼다 — 1440 에서 표 안 가로 스크롤이 생겼다)
/** corpName 을 주면 법인 열을 보인다(전 법인 보기 — 여러 법인이 한 표에 섞일 때).
 *  compact(v3.101 서비스 상세 드로어 — 폭 640): vCPU·메모리 · 호스트 · IP · 소속 근거 열을 빼고 호스트 · 소속 근거는 이름 아래 줄로, 호스트 표는 CPU · 메모리 막대를 뺀다
 *  (표 안 가로 스크롤 방지 — 1440 실측: 소속 근거 열이 있으면 부품 장애 · 백업 열이 드로어 밖으로 밀렸다). */
export function MembersPanel({ title, sub, query, reloadKey = 0, selectable = false, selected, onSelect, corpName = null, showReason = false, emptyText = '구성원이 없습니다.', compact = false }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const seq = useRef(0);
  const qs = JSON.stringify(query || {});
  useEffect(() => {
    if (!query) { setD(null); return; }
    const my = ++seq.current;
    setErr(null); setD(null);
    fetchJson('/tools/svc-inventory/members', query).then((r) => { if (my === seq.current) setD(r); }).catch((e) => { if (my === seq.current) setErr(e); });
  }, [qs, reloadKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!query) return null;
  const ms = d?.members || [];
  const hosts = d?.hosts || [];
  return (
    <>
      <div className="card" style={{ minWidth: 0 }}>
        <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
          <b style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{title}</b><span className="muted" style={{ fontSize: 12 }}>{sub}{d ? ` · ${ms.length}대${d.omitted ? ` (상한으로 ${d.omitted}대 생략)` : ''}` : ''}</span>
        </div>
        {err ? <div style={{ padding: 12 }}><ErrorBox error={err} /></div> : !d ? <Loading /> : !ms.length ? <div className="muted" style={{ padding: 16 }}>{emptyText}</div> : (
          <STable className="table svcinv-t" minWidth={compact ? 440 : (selectable ? 820 : 780) + (corpName ? 80 : 0) + (showReason ? 60 : 0)}>{/* 8차 보강 W12: 이유 칸은 줄을 바꾼다 — +180 이면 1440 에서 '호스트 · IP' 열이 표 안 스크롤 뒤로 숨었다(실측 97px) */}
            <thead><tr>
              {selectable ? <th data-nosort /> : null}
              <th>이름</th>{corpName ? <th>법인</th> : null}{compact ? null : <th>소속 근거</th>}{showReason ? <th title="왜 서비스에 들어가지 않았는가 — 미지정 묶음 제목과 같은 문구">이유</th> : null}<th>사용률</th>{compact ? null : <th title="VM 은 vCPU·할당 메모리, 베어메탈은 코어·설치 메모리">vCPU·메모리</th>}<th>부품 장애</th><th>백업</th>{compact ? null : <th>호스트 · IP</th>}
            </tr></thead>
            <tbody>{ms.map((m) => (
              <tr key={m.key}>
                {selectable ? <td><input type="checkbox" checked={!!selected?.has(m.key)} onChange={(e) => onSelect?.(m.key, e.target.checked)} aria-label={`${m.name} 선택`} /></td> : null}
                <td data-sort={m.name} title={`키 ${m.key}`}>
                  <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}>{powerDot(m.powered)}<span className={`badge ${m.kind === 'vm' ? 'blue' : 'amber'}`}>{m.kind === 'vm' ? 'VM' : 'BM'}</span><b>{m.name}</b></span>
                  <div className="svcinv-sub">{m.kind === 'vm' ? (m.folderPath == null ? '위치 모름' : m.folderPath) : (m.serviceTag ? `서비스태그 ${m.serviceTag}` : (m.source || ''))}</div>
                  {compact && m.kind === 'vm' && (m.host || m.ip) ? <div className="svcinv-sub" style={{ fontFamily: 'var(--mono)' }}>{[m.host, m.ip].filter(Boolean).join(' · ')}</div> : null}
                  {compact ? <div style={{ marginTop: 2 }}>{memberSrc(m)}</div> : null}
                </td>
                {corpName ? <td data-sort={corpName(m.corp)} title={corpName(m.corp)} style={{ fontSize: 12, whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 64 }}>{shortCorpName(corpName(m.corp))}</td> : null}
                {compact ? null : <td data-sort={m.src}>{memberSrc(m)}</td>}
                {showReason ? <td data-sort={m.reason || ''} style={{ whiteSpace: 'normal', minWidth: 130, fontSize: 12 }}>{m.reason ? (REASON_TEXT[m.reason] || m.reason) : <span className="muted">—</span>}{m.unchecked && m.uncheckedBy ? <div className="muted">{uncheckedText(m.uncheckedBy)}</div> : null}</td> : null}
                <td data-sort={m.usage?.cpu ?? ''}><UsagePair cpu={m.usage?.cpu ?? null} mem={m.usage?.mem ?? null} /></td>
                {compact ? null : <td data-sort={m.cores ?? ''} style={{ whiteSpace: 'nowrap' }}>{numText(m.cores)}<span className="muted"> · {m.memGB == null ? '—' : `${Math.round(m.memGB)}GB`}</span></td>}
                <td data-sort={m.faults ?? ''}>{m.faults == null ? <span className="muted">{m.kind === 'vm' ? '' : '—'}</span> : m.faults ? <span className="badge red">{m.faults}</span> : <span className="muted">0</span>}</td>
                <td data-sort={m.backup || ''}>{backupMember(m.backup)}</td>
                {compact ? null : <td style={{ fontFamily: 'var(--mono)', fontSize: 12, whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 110 }}>{m.kind === 'vm' ? <>{m.host || '—'}<div className="svcinv-sub">{m.ip || ''}</div></> : '—'}</td>}
              </tr>
            ))}</tbody>
          </STable>
        )}
      </div>
      {d && hosts.length ? (
        <div className="card" style={{ minWidth: 0 }}>
          <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
            <b>영향 호스트(파생)</b><span className="muted" style={{ fontSize: 12 }}>{hosts.length}대 · 이 VM 들이 올라간 ESXi 호스트와 그 호스트가 함께 떠받치는 서비스</span>
          </div>
          <STable className="table svcinv-t" minWidth={compact ? 460 : 680 + (corpName ? 80 : 0)}>
            <thead><tr><th>호스트</th>{corpName ? <th>법인</th> : null}<th>이 목록 VM</th>{compact ? null : <><th>CPU</th><th>메모리</th></>}<th>부품 장애</th><th>함께 떠받치는 서비스</th></tr></thead>
            <tbody>{hosts.map((h) => (
              <tr key={`${h.corp}|${h.name}`}>
                <td data-sort={h.name}><b>{h.name}</b><div className="muted" style={{ fontSize: 11, fontFamily: 'var(--mono)' }}>{h.serviceTag || ''}</div></td>
                {corpName ? <td data-sort={corpName(h.corp)} title={corpName(h.corp)} style={{ fontSize: 12, whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 64 }}>{shortCorpName(corpName(h.corp))}</td> : null}
                <td data-sort={h.vmHere}>{h.vmHere}</td>
                {compact ? null : <><td><UsageBar v={h.usage?.cpuPct ?? null} /></td><td><UsageBar v={h.usage?.memPct ?? null} /></td></>}
                <td data-sort={h.faults ?? ''}>{h.faults == null ? <span className="muted">—</span> : h.faults ? <span className="badge red">{h.faults} → 영향 서비스 {1 + (h.others?.length || 0)}</span> : <span className="muted">0</span>}</td>
                <td className="muted" style={{ whiteSpace: 'normal' }}>{h.others?.length ? h.others.join(' · ') : '없음(전용)'}{h.unassignedOn ? ` · 미지정 VM ${h.unassignedOn}` : ''}</td>
              </tr>
            ))}</tbody>
          </STable>
        </div>
      ) : null}
    </>
  );
}
