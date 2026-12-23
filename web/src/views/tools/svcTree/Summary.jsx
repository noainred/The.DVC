/** 위 요약(시안 화면 1 · 2 · 6 · C1 ~ C4) — 법인 고르기 · 큰 숫자 · 막대(전체면 법인별, 한 법인이면 vCenter 별) · 합계 셋 · (켰을 때만) 추가 자료 전체. */
import React, { useCallback, useEffect, useState } from 'react';
import { int, gbParts, memParts, vcSegments, excludedText, partTitle, clock } from './svcTreeText.js';
import { corpSegments } from './svcTreeCorp.js';
import { CorpButton, CorpList } from './CorpPicker.jsx';
import { ExtraTile } from './parts.jsx';

const Tot = ({ label, parts, u }) => <div className="svt-st" title={partTitle(u)}><div className="l">{label}</div><div className="v">{parts ? <>{parts[0]}{parts[1] ? <span> {parts[1]}</span> : null}</> : '—'}</div></div>;

/** lay = 지금 범위(svcTreeCorp.js corpLayout) — 한 법인을 골랐으면 그 법인의 vCenter 와 합계만. onPick(법인 | null). */
export function Summary({ data, lay, total, view, off, extras, narrow, busy, onPick }) {
  const [open, setOpen] = useState(false); const close = useCallback(() => setOpen(false), []); const pick = (g) => { setOpen(false); onPick(g); };
  useEffect(() => { if (!lay.grouped) setOpen(false); }, [lay.grouped]);   // 묶음이 사라지면(목록을 잠깐 못 읽음) 닫는다 — 돌아왔을 때 저절로 열리지 않게
  const bm = view === 'bm'; const what = bm ? '물리 서버' : 'VM'; const ex = excludedText(lay.vcs); const n = lay.vcs.filter((v) => v.state === 'ok').length; const none = n === 0;   // 읽은 곳이 하나도 없으면 0 이 아니라 '—'
  const seg = lay.tree ? corpSegments(lay.tree, view, off) : vcSegments({ vcs: lay.vcs }, view, off); const num = (v) => (none ? '—' : int(v)); const top = lay.grouped || !!lay.only;
  const aria = `${lay.tree ? '법인별' : 'vCenter 별'} ${what} 수 — ${seg.segs.map((s) => `${s.name} ${int(s.n)}대(${s.text || '0%'})`).join(' · ')}`; const rest = seg.segs.filter((s) => !seg.legend.includes(s)).map((s) => `${s.name} ${int(s.n)}`).join(' · ');
  return (
    <section className="svt-sum" aria-label="들어간 자원">
      <div className={`svt-sumg${bm ? ' two' : ''}${lay.grouped ? ' cp' : ''}`}>
        <div>
          <div className={`svt-suml${top ? ' cp' : ''}`}>{top ? <CorpButton lay={lay} open={open} onOpen={setOpen} onPick={pick} /> : null}<span>들어간 자원 · vCenter {int(n)}곳</span>
            {ex ? <span className="warn">{ex} — 합계에서 빠졌습니다</span> : null}
            {lay.unread ? <span className="warn">법인 묶음을 읽지 못해 vCenter 로만 보입니다</span> : null}
            {data.meta?.bmUnread ? <span className="warn">물리 서버 목록을 일부 읽지 못했습니다 — 물리 서버 수가 실제보다 적을 수 있습니다</span> : null}
            {data.meta?.unsaved ? <span className="warn">마지막 변경을 파일에 저장하지 못했습니다</span> : null}</div>
          <div className="svt-big">{bm ? <><b>{num(total.bm)}</b><span>물리 서버</span></> : <><b>{num(total.vm)}</b><span>VM</span>{view === 'all' ? <><em>{num(total.bm)}</em><span>물리 서버</span></> : null}</>}</div>
        </div>
        <div style={{ minWidth: 0 }}>
          {seg.total > 0 && !none ? <>
            <div className="svt-bar" role="img" aria-label={aria}>{seg.segs.filter((s) => s.n > 0).map((s) => <span key={s.id || s.vc} className={s.p < 6 ? 'nt' : s.p < 10 ? 'sm' : ''} title={`${s.name} — ${what} ${int(s.n)}대(${s.text})`} style={{ flex: `${s.n} 1 0`, background: s.color }}>{s.p < 6 ? '' : s.text}</span>)}</div>
            <div className="svt-leg">{seg.legend.map((s) => <span key={s.id || s.vc} className="lg"><i style={{ background: s.color }} aria-hidden="true" /><span className="nm" title={s.name}>{s.name}</span><em>{bm ? '물리' : 'VM'} {int(s.n)}</em></span>)}
              {seg.more ? <span title={rest}><em>외 {int(seg.more)}곳{seg.tail ? ` · ${seg.tail}` : ''}</em></span> : null}</div>
          </> : null}
        </div>
        {bm ? null : <div className="svt-sts"><Tot label="vCPU" parts={none || total.vcpu == null ? null : [int(total.vcpu)]} u={total.vcpuU} /><Tot label="메모리" parts={none ? null : memParts(total.mem)} u={total.memU} /><Tot label="디스크" parts={none ? null : gbParts(total.disk)} u={total.diskU} /></div>}
      </div>
      {extras.length && !narrow ? (
        <div className="svt-xsum">
          <div>추가 자료 · {lay.cur ? lay.cur.label : '전체'}{data.at ? <span>{clock(data.at)} 에 수집한 값</span> : null}</div>
          <div className={`svt-sms${extras.length > 6 ? ' n7' : ''}`}>{extras.map((d) => <ExtraTile key={d.k} def={d} x={none ? null : total.x[d.k]} busy={busy} />)}</div>
        </div>
      ) : null}
      {open && lay.grouped ? <CorpList data={data} lay={lay} view={view} off={off} narrow={narrow} onPick={pick} onClose={close} /> : null}
    </section>
  );
}
