/** 본 화면 · 고른 서비스 칸이 함께 쓰는 작은 조각(시안의 값 그대로). */
import React from 'react';
import { usageTone, isHot, pctText, int, ioParts, netParts, partTitle, sumNote, tint, BACKUP_TONE, BACKUP_LEGEND } from './svcTreeText.js';
import { BACKUP_MEMBER } from '../svcInventoryText.js';

/** 숫자 + 4px 막대 — 사용률(%) · 백업. */
export function Bar({ p, color }) { return <span className="svt-um" style={{ background: tint(color, .2) }}><span style={{ width: `${Math.max(0, Math.min(100, p))}%`, background: color }} /></span>; }
export const backupColor = (b) => (b.ok >= b.n ? '#22c55e' : '#f59e0b');
export function Num({ parts }) { return parts ? <>{parts[0]}<span className="u"> {parts[1]}</span></> : '—'; }

/** 백업 결과 한 글자(알약). */
export const Pill = ({ k }) => { const b = BACKUP_MEMBER[k]; const c = BACKUP_TONE[b?.badge] || BACKUP_TONE.gray; return <span className="svt-bk" style={{ background: c[0], color: c[1] }}>{b?.text || '모름'}</span>; };
/** '백업 칸에 나오는 글자' 카드(시안 화면 6 — '고른 서비스' 칸 아래). */
export function BackupLegend() {
  return (
    <div className="svt-bkl"><div><b>백업 칸에 나오는 글자</b><span>지금 서비스 인벤토리의 백업 분류를 그대로 씁니다</span></div>
      <div className="g">{BACKUP_LEGEND.map(([k, t]) => <span key={k}><Pill k={k} />{t ? <i>{t}</i> : null}</span>)}<span>해당 없음 — Bareos 를 쓰지 않는 법인</span></div></div>
  );
}

/** 추가 자료 한 칸(폴더 줄). */
export function ExtraCell({ def, x, w, busy }) {
  if (!x) return <span className="svt-c z" style={{ width: w }} title={busy ? '값을 받아 오는 중입니다' : '값을 받지 못했습니다'}>{busy ? '…' : '—'}</span>;
  const none = <span className="svt-c z" style={{ width: w }} title={x.uVm || x.uBm || x.u ? '값을 읽지 못했습니다' : undefined}>—</span>;
  if (def.kind === 'backup') {
    if (!(x.n > 0)) return none;
    return (
      <span className="svt-c2" style={{ width: w }} title={x.u ? `결과를 읽지 못한 VM ${int(x.u)}대 — 성공으로도 실패로도 세지 않습니다` : undefined}>
        <span className={x.ok >= x.n ? '' : 'svt-hot'}>{int(x.ok)} / {int(x.n)}{x.u ? <span className="u" style={{ fontWeight: 400, color: '#8b9bb4', fontSize: 11 }}> 모름 {int(x.u)}</span> : null}</span><Bar p={(x.ok / x.n) * 100} color={backupColor(x)} />
      </span>
    );
  }
  if (def.kind === 'count') {
    if (x.v === 0 && x.u > 0) return <span className="svt-c z" style={{ width: w }} title={`장애를 읽지 못한 장비 ${int(x.u)}대`}>모름</span>;
    return <span className={`svt-c s${x.v > 0 ? ' bad' : ' z'}`} style={{ width: w }} title={`물리 서버 ${int(x.bm)} · VM 이 올라간 호스트 ${int(x.host)}${x.u ? ` · 읽지 못한 장비 ${int(x.u)}대` : ''}`}>{int(x.v)}</span>;
  }
  if (x.v == null) return none;
  const miss = x.uVm + x.uBm; const title = partTitle(miss, '장비');
  if (def.kind === 'max') return <span className="svt-c2" style={{ width: w }} title={miss ? `값을 읽지 못한 장비 ${int(miss)}대는 뺐습니다` : undefined}><span className={isHot(x.v) ? 'svt-hot' : ''}>{pctText(x.v)}</span><Bar p={x.v} color={usageTone(x.v)} /></span>;
  return <span className="svt-c s" style={{ width: w }} title={title}><Num parts={def.k === 'io' ? ioParts(x.v) : netParts(x.v)} /></span>;
}

/** 추가 자료 타일 — 위 요약(전체)과 '고른 서비스' 칸이 같은 모양을 쓴다. top = 가장 높은 장비 이름(전체는 '가장 높은 장비'). */
export function ExtraTile({ def, x, top, busy }) {
  if (!x) return <div className="svt-sm x"><div className="l">{def.label}{def.kind === 'max' ? ' 최고' : ''}</div><div className="v"><span className="no">{busy ? '…' : '—'}</span></div><div className="d">{busy ? '값을 받아 오는 중' : '값을 받지 못했습니다'}</div></div>;
  const no = <span className="no">—</span>;
  if (def.kind === 'backup') {
    const has = x.n > 0;
    return (
      <div className="svt-sm x"><div className="l">{def.label}</div><div className="v">{has ? <>{int(x.ok)}<span>/ {int(x.n)}</span>{x.u ? <i>모름 {int(x.u)}</i> : null}</> : no}</div>
        {has ? <Bar p={(x.ok / x.n) * 100} color={backupColor(x)} /> : null}<div className="d">{has ? '24시간 안 성공 / VM' : '백업을 볼 VM 없음'}</div></div>
    );
  }
  if (def.kind === 'count') {
    const unk = x.v === 0 && x.u > 0;
    return <div className="svt-sm x"><div className="l">{def.label}</div><div className="v">{unk ? <span className="no">모름</span> : int(x.v)}</div><div className="d">{`물리 서버 ${int(x.bm)} · 호스트 ${int(x.host)}${x.u ? ` · 모름 ${int(x.u)}대` : ''}`}</div></div>;
  }
  if (def.kind === 'max') {
    if (def.k === 'gpu' && !(x.n > 0)) return <div className="svt-sm x"><div className="l">GPU</div><div className="v">{no}</div><div className="d">GPU 가 달린 장비 없음</div></div>;
    if (x.v == null) return <div className="svt-sm x"><div className="l">{def.label} 최고</div><div className="v">{no}</div><div className="d">값 없음</div></div>;
    return <div className="svt-sm x"><div className="l">{def.label} 최고</div><div className="v">{pctText(x.v)}</div><Bar p={x.v} color={usageTone(x.v)} /><div className="d" title={top || undefined}>{top || '가장 높은 장비'}</div></div>;
  }
  const p = def.k === 'io' ? ioParts(x.v) : netParts(x.v);
  return <div className="svt-sm x"><div className="l">{def.label}</div><div className="v">{p ? <>{p[0]}<span>{p[1]}</span></> : no}</div><div className="d">{sumNote(def, x)}</div></div>;
}
