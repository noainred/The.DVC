/** 위 요약(시안 화면 1 · 2 · 6) — 큰 숫자 · vCenter 별 막대 · 합계 셋 · (켰을 때만) 추가 자료 전체. */
import React from 'react';
import { int, gbParts, memParts, vcSegments, excludedText, partTitle, clock } from './svcTreeText.js';
import { ExtraTile } from './parts.jsx';

const Tot = ({ label, parts, u }) => <div className="svt-st" title={partTitle(u)}><div className="l">{label}</div><div className="v">{parts ? <>{parts[0]}{parts[1] ? <span> {parts[1]}</span> : null}</> : '—'}</div></div>;

export function Summary({ data, total, view, off, extras, narrow, busy }) {
  const bm = view === 'bm'; const seg = vcSegments(data, view, off); const what = bm ? '물리 서버' : 'VM'; const n = seg.okN; const ex = excludedText(data.vcs);
  const aria = `vCenter 별 ${what} 수 — ${seg.segs.map((s) => `${s.name} ${int(s.n)}대(${Math.round(s.p)}%)`).join(' · ')}`;
  return (
    <section className="svt-sum" aria-label="들어간 자원">
      <div className={`svt-sumg${bm ? ' two' : ''}`}>
        <div>
          <div className="svt-suml"><span>들어간 자원 · vCenter {int(n)}곳</span>
            {ex ? <span className="warn">{ex} — 합계에서 빠졌습니다</span> : null}
            {data.meta?.bmUnread ? <span className="warn">물리 서버 목록을 일부 읽지 못했습니다 — 물리 서버 수가 실제보다 적을 수 있습니다</span> : null}
            {data.meta?.unsaved ? <span className="warn">마지막 변경을 파일에 저장하지 못했습니다</span> : null}</div>
          <div className="svt-big">{bm ? <><b>{int(total.bm)}</b><span>물리 서버</span></> : <><b>{int(total.vm)}</b><span>VM</span>{view === 'all' ? <><em>{int(total.bm)}</em><span>물리 서버</span></> : null}</>}</div>
        </div>
        <div style={{ minWidth: 0 }}>
          {seg.total > 0 ? <>
            <div className="svt-bar" role="img" aria-label={aria}>{seg.segs.filter((s) => s.n > 0).map((s) => <span key={s.vc} className={s.p < 6 ? 'nt' : ''} title={`${s.name} — ${what} ${int(s.n)}대(${Math.round(s.p)}%)`} style={{ flex: `${s.n} 1 0`, background: s.color }}>{s.p < 6 ? '' : `${Math.round(s.p)}%`}</span>)}</div>
            <div className="svt-leg">{seg.legend.map((s) => <span key={s.vc}><i style={{ background: s.color }} aria-hidden="true" />{s.name}<em>{bm ? '물리' : 'VM'} {int(s.n)}</em></span>)}
              {seg.more ? <span title={seg.segs.filter((s) => !seg.legend.includes(s)).map((s) => `${s.name} ${int(s.n)}`).join(' · ')}><em>외 {int(seg.more)}곳</em></span> : null}</div>
          </> : null}
        </div>
        {bm ? null : <div className="svt-sts"><Tot label="vCPU" parts={total.vcpu == null ? null : [int(total.vcpu)]} u={total.vcpuU} /><Tot label="메모리" parts={memParts(total.mem)} u={total.memU} /><Tot label="디스크" parts={gbParts(total.disk)} u={total.diskU} /></div>}
      </div>
      {extras.length && !narrow ? (
        <div className="svt-xsum">
          <div>추가 자료 · 전체{data.at ? <span>{clock(data.at)} 에 수집한 값</span> : null}</div>
          <div className={`svt-sms${extras.length > 6 ? ' n7' : ''}`}>{extras.map((d) => <ExtraTile key={d.k} def={d} x={total.x[d.k]} busy={busy} />)}</div>
        </div>
      ) : null}
    </section>
  );
}
