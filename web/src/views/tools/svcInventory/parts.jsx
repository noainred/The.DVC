/**
 * 서비스 인벤토리 화면 부품(v2.887) — 칸 표시·구성원/영향 호스트 패널. 판정은 서버가 하고 여기는 그리기만 한다.
 */
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import { Loading, ErrorBox } from '../../../components/ui.jsx';
import { SRC_LABEL, SRC_SHORT, SRC_BADGE, REASON_TEXT, pctText, numText, backupView, BACKUP_KINDS, BACKUP_MEMBER, BACKUP_UNKNOWN_TITLE, backupUnknownTitle, UNCHECKED_BY, uncheckedText } from '../svcInventoryText.js';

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
 *  compact(서비스 판 — v3.117 판 폭 420 · 안쪽 약 348px 에 맞춰 최소 폭 330 · 440 이면 사용률 · 장애 · 백업 열이 가로 스크롤 뒤로 숨었다(반증 7)): vCPU·메모리 · 호스트 · IP · 소속 근거 열을 빼고 호스트 · 소속 근거는 이름 아래 줄로, 호스트 표는 CPU · 메모리 막대를 뺀다
 *  (표 안 가로 스크롤 방지 — 1440 실측: 소속 근거 열이 있으면 부품 장애 · 백업 열이 드로어 밖으로 밀렸다). */
// 판(compact) 안 이름 칸은 줄을 바꾼다 — 전역 `tbody td { white-space: nowrap }` 와 이름 아래 줄(경로 · 호스트 · IP)의 nowrap 이 칸을 252px 로 넓혀
//   판 안쪽(약 348px)에서 사용률 · 장애 · 백업 열이 가로 스크롤 뒤로 숨었다(v3.117 반증 7 — 실측 503px).
const WRAP_CELL = Object.freeze({ whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 96 });
const WRAP_SUB = Object.freeze({ whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 'none' });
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
      <div className={compact ? 'svi-mp' : 'card'} style={{ minWidth: 0 }}>
        <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
          <b style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{title}</b><span className="muted" style={{ fontSize: 12 }}>{sub}{d ? ` · ${ms.length}대${d.omitted ? ` (상한으로 ${d.omitted}대 생략)` : ''}` : ''}</span>
        </div>
        {err ? <div style={{ padding: 12 }}><ErrorBox error={err} /></div> : !d ? <Loading /> : !ms.length ? <div className="muted" style={{ padding: 16 }}>{emptyText}</div> : (
          <STable className="table svcinv-t" minWidth={compact ? 330 : (selectable ? 820 : 780) + (corpName ? 80 : 0) + (showReason ? 60 : 0)}>{/* 8차 보강 W12: 이유 칸은 줄을 바꾼다 — +180 이면 1440 에서 '호스트 · IP' 열이 표 안 스크롤 뒤로 숨었다(실측 97px) */}
            <thead><tr>
              {selectable ? <th data-nosort /> : null}
              <th>이름</th>{corpName ? <th>법인</th> : null}{compact ? null : <th>소속 근거</th>}{showReason ? <th title="왜 서비스에 들어가지 않았는가 — 미지정 묶음 제목과 같은 문구">이유</th> : null}<th>사용률</th>{compact ? null : <th title="VM 은 vCPU·할당 메모리, 베어메탈은 코어·설치 메모리">vCPU·메모리</th>}<th>부품 장애</th><th>백업</th>{compact ? null : <th>호스트 · IP</th>}
            </tr></thead>
            <tbody>{ms.map((m) => (
              <tr key={m.key}>
                {selectable ? <td><input type="checkbox" checked={!!selected?.has(m.key)} onChange={(e) => onSelect?.(m.key, e.target.checked)} aria-label={`${m.name} 선택`} /></td> : null}
                <td data-sort={m.name} title={`키 ${m.key}`} style={compact ? WRAP_CELL : undefined}>
                  <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', whiteSpace: compact ? 'normal' : 'nowrap', flexWrap: compact ? 'wrap' : undefined }}>{powerDot(m.powered)}<span className={`badge ${m.kind === 'vm' ? 'blue' : 'amber'}`}>{m.platform === 'hyperv' ? 'Hyper-V' : m.kind === 'vm' ? 'VM' : 'BM'}</span><b>{m.name}</b></span>
                  <div className="svcinv-sub" style={compact ? WRAP_SUB : undefined}>{m.platform === 'hyperv' ? 'Hyper-V VM(폴더 없음)' : m.kind === 'vm' ? (m.folderPath == null ? '위치 모름' : m.folderPath) : (m.serviceTag ? `서비스태그 ${m.serviceTag}` : (m.source || ''))}</div>
                  {compact && m.kind === 'vm' && (m.host || m.ip) ? <div className="svcinv-sub" style={{ ...WRAP_SUB, fontFamily: 'var(--mono)' }}>{[m.host, m.ip].filter(Boolean).join(' · ')}</div> : null}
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
        <div className={compact ? 'svi-mp' : 'card'} style={{ minWidth: 0 }}>
          <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
            <b>영향 호스트(파생)</b><span className="muted" style={{ fontSize: 12 }}>{hosts.length}대 · 이 VM 들이 올라간 가상화 호스트(ESXi · Hyper-V)와 그 호스트가 함께 떠받치는 서비스</span>
          </div>
          <STable className="table svcinv-t" minWidth={compact ? 330 : 680 + (corpName ? 80 : 0)}>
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

/** 펼침 메뉴 — 머리글의 '새로고침 ▾'(제안 3 — 새로고침 · 입력 다시 읽기 · 입력 읽은 시각). 바깥을 누르거나 Esc 면 닫힌다(FocusMonTool 의 펼침과 같은 방식). 설정 › 소속 규칙의 '＋ 규칙 ▾' 도 같은 것(v3.117 — SvcInventory.jsx 에서 옮김).
 */
export function MoreMenu({ label, items, className = 'svi-btn' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);   // 펼침 칸의 왼쪽 위치 — 단추가 줄바꿈으로 왼쪽에 오면 오른쪽 맞춤이 화면 밖으로 나간다(400px)
  const ref = useRef(null);
  const btnRef = useRef(null);
  const toggle = () => {
    if (open) { setOpen(false); return; }
    let p = null;
    try {
      const r = ref.current.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth || 0;
      const w = Math.max(200, Math.min(320, vw - 24));
      p = { left: Math.round(Math.min(Math.max(r.right - w, 12), vw - 12 - w) - r.left), right: 'auto', width: w };
    } catch { p = null; }
    setPos(p); setOpen(true);
  };
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    // Esc 는 이 메뉴가 먹는다(preventDefault) — 열린 서비스 판(window 에서 듣는다)이 같은 Esc 로 함께 닫히지 않게(v3.117 반증 8)
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); try { btnRef.current?.focus(); } catch { /* 사라진 단추 */ } } };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  if (!items.length) return null;
  return (
    <div className="svcinv-more" ref={ref}>
      <button ref={btnRef} type="button" className={className} aria-expanded={open} onClick={toggle}>{label}</button>
      {open ? (
        <div className="svcinv-more-pop" role="group" aria-label={label} style={pos || undefined}>
          {items.map((it) => (it.info ? <div key={it.key} className="svcinv-more-item" style={{ cursor: 'default' }}><span>{it.info}</span></div> : (
            <button key={it.key} type="button" className="svcinv-more-item" disabled={!!it.disabled} title={it.title} onClick={() => { setOpen(false); it.onClick(); }}>
              <b>{it.label}</b>{it.sub ? <span>{it.sub}</span> : null}
            </button>
          )))}
        </div>
      ) : null}
    </div>
  );
}
