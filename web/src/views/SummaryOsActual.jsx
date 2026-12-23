// views/SummaryOsActual.jsx — Summary 'OS 종류 · 버전별 vCPU · 메모리 · 디스크 합계' 의 실제 설치 OS 기준(실제 OS 4단계 · 시안 docs/design/real-os/Main.dc.html · Narrow.dc.html · 컨펌 2026-12-01).
// 서버 /summary/os-actual(inventory/osActual.js) 응답을 그린다. 판정은 서버 한 벌 — 여기는 글 · 배치만(summaryOsActualText.js).
import React, { useState } from 'react';
import { usePolling } from '../api.js';
import STable from '../components/STable.jsx';
import { useNarrowScreen } from '../components/useNarrowScreen.js';
import { allocCell } from './summaryAllocText.js';
import { lifeDateParts, configDiffText, versionSortKey, WRAP_CELL, WRAP_NUM } from './tools/realOsProbeText.js';
import { DateText } from './tools/realOsCells.jsx';
import { sourceSegments, sourceLine, supportCards, foldKinds, kindBadges, configRefText, versionSub, totalConfigDiff, KIND_SHOW, natureBanner, kindManualNote, supportNote } from './summaryOsActualText.js';
import { adminToolAllowed, toolAllowed } from '../api.js';
import { natureFileBanners, FIRST_COLLECTION_TEXT } from './tools/guestOsActualText.js';   // v3.80 지정 파일 배너 한 벌(네 화면 — 디버깅 1회차)
import { ErrorBox } from '../components/ui.jsx';

const n = (v) => (Number.isFinite(v) ? v.toLocaleString('en-US') : '—');
/** 실제 OS 표 최소 폭 — 칸 최소 폭 합(종류 220 · 수 4칸 · 지원 상태 220 · 설정값과 다름 90). 넘으면 표 안에서 가로 스크롤. */
export const OS_ACTUAL_TABLE_MIN = 900;
/** 펼침 단추 — 글자 단추(배경 없음). */
const TOGGLE_STYLE = { background: 'none', border: 0, padding: '0 4px', color: 'inherit', cursor: 'pointer', marginRight: 2 };
const TONE_COLOR = { red: 'var(--red)', amber: 'var(--amber)' };   // 경고 세 칸의 수 — 어플라이언스 칸의 수는 기본 색(시안 ③)

/** 자원 칸의 글(값 · 미상 표지) — 표 칸과 좁은 카드 줄이 같은 글을 쓴다. */
function allocOf(a, k) {
  const val = a ? (k === 'vcpu' ? a.vcpu : k === 'ram' ? a.ramGB : a.diskGB) : null;
  const unk = a ? (k === 'vcpu' ? a.vcpuUnknown : k === 'ram' ? a.ramUnknown : a.diskUnknown) : 0;
  return allocCell(val, unk, k === 'disk' ? 'disk' : k);
}
/**
 * 자원 칸 — **컴포넌트가 아니라 &lt;td&gt; 를 돌려주는 함수**다(v3.71 반증 E: STable 의 정렬 글 읽기(sortableText.cellText)는 행의 자식 중 &lt;td&gt; 만 칸으로 센다 —
 * 컴포넌트(&lt;AllocTd/&gt;)로 두면 칸 번호가 밀려 vCPU · 메모리 · 디스크 · 설정값과 다름 정렬이 엉뚱한 칸으로 정렬했다).
 */
function allocTd(a, k) {
  const cell = allocOf(a, k);
  return <td className="right tabular" data-sort={cell.sort} title={cell.title || undefined}>{cell.text}{cell.mark ? <span className="muted" style={{ fontSize: 11 }}> · {cell.mark}</span> : null}</td>;
}
const allocTds = (a) => [allocTd(a, 'vcpu'), allocTd(a, 'ram'), allocTd(a, 'disk')].map((el, i) => React.cloneElement(el, { key: `a${i}` }));

function Badges({ list }) {
  if (!list.length) return <span className="muted">—</span>;
  return list.map((b) => {
    const badge = <span key={b.key} className={`badge ${b.tone}`} style={{ marginRight: 4, marginBottom: 2, display: 'inline-block' }}>{b.text} {n(b.count)}</span>;
    // 배지와 덧붙은 말('· 수동 2')은 한 덩어리 — 그 사이에서 줄이 갈리면 어느 배지의 수인지 몰랐다(시안 ③ 은 한 줄 · 디버깅 3회차)
    return b.note ? <span key={b.key} style={{ display: 'inline-block', whiteSpace: 'nowrap', marginRight: 6 }}>{badge}<span className="muted" style={{ fontSize: 11.5 }}>{b.note}</span></span> : badge;
  });
}
/** 종류 · 버전 행의 지원 상태 — 배지 + 일반 VM 으로 지정한 수(시안 real-os-nature ③ 종류 표). */
function KindStatus({ o }) {
  const note = kindManualNote(o);
  return <><Badges list={kindBadges(o)} />{note ? <div className="muted" style={{ fontSize: 11.5 }}>{note}</div> : null}</>;
}
/** 수동 지정 배너(시안 real-os-nature ③ — 지원 상태 4칸 아래). */
function NatureBanner({ data }) {
  const b = natureBanner(data);
  if (!b) return null;
  return (
    <div style={{ fontSize: 12, lineHeight: 1.7, padding: '10px 12px', border: '1px solid rgba(59,130,246,.55)', borderRadius: 8, background: 'rgba(59,130,246,.08)', margin: '0 0 12px', whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' }}>
      <span className="badge blue" style={{ whiteSpace: 'nowrap' }}>수동 지정 {n(b.total)}</span>{' '}
      {b.lead}{b.extra ? `${b.lead ? ' ' : ''}${b.extra}` : ''}{' '}
      {b.review > 0 ? <><span className="badge amber" style={{ whiteSpace: 'nowrap' }} title={b.reviewTitle}>다시 확인 {n(b.review)}</span>{' '}</> : null}
      {toolAllowed('guestos') ? <a href="#/tools/guestos/manual" style={{ color: 'var(--accent)', textDecoration: 'underline', whiteSpace: 'nowrap' }}>지정 목록 보기</a> : null}
    </div>
  );
}

/** 확인 출처 막대 + 범례. */
function SourceBar({ data }) {
  const segs = sourceSegments(data);
  const total = segs.reduce((a, s) => a + s.count, 0);
  return (
    <div className="card" style={{ padding: '10px 12px', margin: '0 0 10px' }}>
      <div style={{ fontSize: 12.5, marginBottom: 6, display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
        <span style={{ minWidth: 0 }}><b>확인 출처</b> <span className="muted">{sourceLine(data)}</span></span>
        {/* 22:05 Chromium 판독: 기본 링크색(짙은 파랑)이 어두운 카드에서 거의 보이지 않았다 — 테마 강조색 */}
        {/* v3.71(반증 D): 실제 OS 확인(게스트)은 관리자 전용 도구 — 다른 계정에는 링크를 보이지 않는다(누르면 '접근 권한 없음' 으로 떨어졌다) */}
        {adminToolAllowed('real-os') && <a href="#/tools/real-os" style={{ fontSize: 12, color: 'var(--accent)', textDecoration: 'underline', whiteSpace: 'nowrap' }}>확인 안 된 사유 보기</a>}
      </div>
      {data.storeUnavailable && <div style={{ fontSize: 12, color: 'var(--amber)', margin: '0 0 6px', whiteSpace: 'normal' }}>실제 OS 저장소(os-inventory.db)를 지금 읽지 못해 꺼진 VM 등의 마지막 확인값을 쓰지 못했습니다 — 그동안 '확인 안 됨' 이 늘어 보입니다(저장소가 다시 열리면 돌아옵니다 — 계속되면 서비스 점검의 실제 OS 기록 행에서 원인을 확인하세요).</div>}
      {total > 0 && (
        <div style={{ display: 'flex', gap: 2, height: 12, borderRadius: 6, overflow: 'hidden', background: 'var(--bg)' }} role="img" aria-label="확인 출처 비율">
          {segs.map((s) => <div key={s.key} title={`${s.label} ${n(s.count)}`} style={{ flex: `${s.count} 0 0`, background: s.color, minWidth: 2 }} />)}
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12, marginTop: 6 }}>
        {segs.map((s) => (
          <span key={s.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: s.color, display: 'inline-block', flex: '0 0 auto' }} />
            <span style={{ whiteSpace: 'normal' }}>{s.label} <b className="tabular">{n(s.count)}</b></span>
          </span>
        ))}
      </div>
    </div>
  );
}

function SupportCards({ data }) {
  return (
    <>
      {/* v3.80 VM 성격 지정 파일을 못 읽음 · 손상 — 어플라이언스 · 경고 수에 수동 지정이 빠졌을 수 있다(조용히 세지 않는다 — 5축 M1 · 반증 E A3) */}
      {natureFileBanners(data).map((t) => <div key={t} className="banner warn" style={{ margin: '2px 0 6px', fontSize: 12, whiteSpace: 'normal' }}>{t}</div>)}
      <div style={{ fontSize: 12.5, margin: '2px 0 6px' }}><b>지원 상태</b> <span className="muted">{supportNote(data)}</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 10, marginBottom: 12 }}>
        {supportCards(data).map((c) => (
          <div key={c.key} className="card" style={{ padding: '10px 12px', minWidth: 0, ...(c.key === 'appliance' && c.manual > 0 ? { borderColor: 'rgba(59,130,246,.55)' } : {}) }}>
            <div className="muted" style={{ fontSize: 11.5 }} title={c.hint}>{c.title}</div>
            <div className="tabular" style={{ fontSize: 22, fontWeight: 800, color: c.count > 0 ? TONE_COLOR[c.tone] : undefined }}>{n(c.count)}</div>
            <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.5, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
              {/* 시안 ③ — '자동 판정 424 · 수동 지정 12' 의 수동 지정은 지정 목록으로 가는 링크 */}
              {c.key === 'appliance' && c.manual > 0 && toolAllowed('guestos')
                ? <>{c.detail.slice(0, c.detail.lastIndexOf('수동 지정'))}<a href="#/tools/guestos/manual" style={{ color: 'var(--accent)', textDecoration: 'underline' }}>{c.detail.slice(c.detail.lastIndexOf('수동 지정'))}</a></>
                : c.detail}
            </div>
          </div>
        ))}
      </div>
      <NatureBanner data={data} />
    </>
  );
}

/** 넓은 화면 — 종류 → 버전 펼침 표(STable 은 종류 묶음(종류 행 + 버전 행)을 종류 행으로 정렬한다). */
function KindTable({ data, open, toggle }) {
  const { shown, others } = foldKinds(data.classify);
  const un = data.unconfirmed || {};
  return (
    <STable className="v3-table" minWidth={OS_ACTUAL_TABLE_MIN}>
      <thead><tr>
        <th>OS 종류 / 버전</th><th className="right">VM</th><th className="right">vCPU</th><th className="right">메모리(GB)</th><th className="right">디스크(GB)</th>
        <th data-nosort>지원 상태</th><th className="right">설정값과<br />다름</th>
      </tr></thead>
      <tbody>
        {shown.map((k) => {
          const isOpen = !!open[k.kind];
          return (
            <React.Fragment key={k.kind}>
              <tr>
                <td style={{ ...WRAP_CELL, minWidth: 200 }} data-sort={k.name}>
                  <button type="button" onClick={() => toggle(k.kind)} aria-expanded={isOpen} aria-label={`${k.name} 버전 ${isOpen ? '접기' : '펼치기'}`} style={TOGGLE_STYLE}>{isOpen ? '▾' : '▸'}</button>
                  <b>{k.name}</b>{!isOpen && (k.versions || []).length > 0 && <span className="muted" style={{ fontSize: 12, marginLeft: 6 }}>{n(k.versions.length)} 버전 — {k.versions.map((v) => v.version ?? '버전 모름').slice(0, 3).join(' · ')}</span>}
                </td>
                <td className="right tabular" data-sort={k.count}>{n(k.count)}</td>
                {allocTds(k.alloc)}
                <td style={{ ...WRAP_CELL, minWidth: 200 }}><KindStatus o={k} /></td>
                <td className="right tabular" style={{ ...WRAP_NUM, minWidth: 80 }} data-sort={k.configDiff ?? ''}>{configDiffText(k)}</td>
              </tr>
              {isOpen && (k.versions || []).map((v) => (
                <tr key={`${k.kind}|${v.version ?? ''}`} style={{ background: 'var(--bg)' }}>
                  <td style={{ ...WRAP_CELL, paddingLeft: 36 }} data-sort={versionSortKey(v.version ?? '')}>
                    {v.version ?? <span className="muted">버전 모름</span>}{versionSub(v) && <span className="muted" style={{ fontSize: 11.5, marginLeft: 6 }}>{versionSub(v)}</span>}
                  </td>
                  <td className="right tabular">{n(v.count)}</td>
                  {allocTds(v.alloc)}
                  <td style={{ ...WRAP_CELL, fontSize: 12 }}>
                    <KindStatus o={v} />
                    {lifeDateParts(v).length > 0 && <div className="muted" style={{ fontSize: 11.5 }}>{lifeDateParts(v).map((p, i) => <React.Fragment key={i}>{i > 0 ? ' · ' : ''}<DateText text={p} /></React.Fragment>)}</div>}
                  </td>
                  <td className="right tabular" style={WRAP_NUM}>{configDiffText(v)}</td>
                </tr>
              ))}
            </React.Fragment>
          );
        })}
        {others && (
          <React.Fragment key="__others">
            <tr data-pin>
              <td style={WRAP_CELL}>
                <button type="button" onClick={() => toggle('__others')} aria-expanded={!!open.__others} aria-label={`그 밖의 종류 ${open.__others ? '접기' : '펼치기'}`} style={TOGGLE_STYLE}>{open.__others ? '▾' : '▸'}</button>
                <b>그 밖의 종류</b> <span className="muted" style={{ fontSize: 12 }}>{n(others.kinds)}가지 — 펼치면 보고된 이름 그대로</span>
              </td>
              <td className="right tabular">{n(others.count)}</td>
              {allocTds(others.alloc)}
              {/* v3.71(반증 A · C): 접힌 종류의 지원 상태 · 설정값과 다름도 합으로(합계 행 = 보이는 칸의 합) */}
              <td style={{ ...WRAP_CELL, minWidth: 200 }}><KindStatus o={others} /></td>
              <td className="right tabular" style={{ ...WRAP_NUM, minWidth: 80 }}>{configDiffText(others)}</td>
            </tr>
            {open.__others && others.items.map((it, i) => (
              <tr key={`o${i}`} data-pin style={{ background: 'var(--bg)' }}>
                <td style={{ ...WRAP_CELL, paddingLeft: 36 }}>{it.name}{it.version ? ` ${it.version}` : ''}{it.unclassified && <span className="muted" style={{ fontSize: 11.5, marginLeft: 6 }}>분류 규칙에 없음</span>}{it.omitted && <span className="muted" style={{ fontSize: 11.5, marginLeft: 6 }}>이름 목록은 싣지 않음 — 수 · 자원은 합에 들어 있음</span>}</td>
                <td className="right tabular">{n(it.count)}</td>
                {allocTds(it.alloc)}
                <td className="muted">—</td><td className="right muted">—</td>
              </tr>
            ))}
          </React.Fragment>
        )}
        {un.vms > 0 && (
          <tr data-pin style={{ background: 'rgba(245,158,11,.06)' }}>
            <td style={WRAP_CELL}><b>확인 안 됨</b> <span className="muted" style={{ fontSize: 12 }}>{configRefText(un)}</span></td>
            <td className="right tabular">{n(un.vms)}</td>
            {allocTds(un.alloc)}
            <td className="muted">판정 안 함</td><td className="right muted">—</td>
          </tr>
        )}
        <tr data-pin style={{ borderTop: '2px solid var(--accent)', fontWeight: 700 }}>
          <td><b>합계</b></td>
          <td className="right tabular">{n(data.vms)}</td>
          {allocTds(data.alloc)}
          <td /><td className="right tabular">{n(totalConfigDiff(data.classify))}</td>
        </tr>
      </tbody>
    </STable>
  );
}

/**
 * 좁은 카드의 자원 줄 — 표 칸과 같은 글 + 미상 표지(v3.71 반증 A: 카드 줄에서 '미상 N' 이 사라졌다).
 * 항목(이름 · 수 · 단위)마다 줄바꿈하지 않는 묶음 — 줄은 항목 사이에서만 바뀐다(반증 2회차 · 메인 판독: '1,189,632' 와 'GB', '디스' 와 '크' 가 갈렸다).
 */
function allocParts(a) {
  const part = (label, k, unit) => { const c = allocOf(a, k); return `${label} ${c.text}${c.text !== '—' && unit ? ` ${unit}` : ''}${c.mark ? `(${c.mark})` : ''}`; };
  return [part('vCPU', 'vcpu', ''), part('메모리', 'ram', 'GB'), part('디스크', 'disk', 'GB')];
}
function AllocLine({ a }) {
  return (
    <div className="muted" style={{ fontSize: 11.5 }}>
      {allocParts(a).map((t, i) => <React.Fragment key={t}>{i > 0 ? ' · ' : ''}<span style={{ whiteSpace: 'nowrap' }}>{t}</span></React.Fragment>)}
    </div>
  );
}

/** 좁은 화면(시안 ④ Narrow) — 표 대신 종류 카드(버전은 카드 안 줄). */
function KindCards({ data }) {
  const { shown, others } = foldKinds(data.classify);
  const un = data.unconfirmed || {};
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {shown.map((k) => (
        <div key={k.kind} className="card" style={{ padding: '10px 12px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{k.name}</b><b className="tabular">{n(k.count)}</b></div>
          <AllocLine a={k.alloc} />
          <div style={{ margin: '4px 0' }}><KindStatus o={k} /></div>
          {(k.versions || []).map((v) => (
            <div key={v.version ?? ''} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, borderTop: '1px solid var(--border)', padding: '4px 0' }}>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{v.version ?? '버전 모름'} <span className="muted">{lifeBadgeShort(v)}</span></span>
              <span className="tabular">{n(v.count)}</span>
            </div>
          ))}
        </div>
      ))}
      {others && (
        <div className="card" style={{ padding: '10px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>그 밖의 종류 <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>{n(others.kinds)}가지</span></b><b className="tabular">{n(others.count)}</b></div>
          <AllocLine a={others.alloc} />
          {kindBadges(others).length > 0 && <div style={{ margin: '4px 0' }}><KindStatus o={others} /></div>}
          <div className="muted" style={{ fontSize: 11.5, overflowWrap: 'anywhere' }}>{others.items.slice(0, 6).map((it) => `${it.name}${it.version ? ` ${it.version}` : ''} — ${n(it.count)}대`).join(' · ')}{others.items.length > 6 ? ` 외 ${n(others.items.length - 6)}가지` : ''}</div>
        </div>
      )}
      {un.vms > 0 && (
        <div className="card" style={{ padding: '10px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>확인 안 됨</b><b className="tabular">{n(un.vms)}</b></div>
          <AllocLine a={un.alloc} />
          <div className="muted" style={{ fontSize: 11.5, overflowWrap: 'anywhere' }}>{configRefText(un)}</div>
        </div>
      )}
      <div className="card" style={{ padding: '10px 12px' }}>
        <div style={{ fontWeight: 700, display: 'flex', justifyContent: 'space-between' }}><span>합계</span><span className="tabular">{n(data.vms)} VM</span></div>
        <AllocLine a={data.alloc} />
      </div>
    </div>
  );
}

/** 좁은 카드의 버전 줄 — 지원 상태 배지를 글로(가장 많은 것 하나). */
function lifeBadgeShort(v) {
  const b = kindBadges(v);
  return b.length ? `${b[0].text}${b.length > 1 ? ` 외 ${b.length - 1}` : ''}` : '';
}

/**
 * @param {{ params: object }} props params = Summary 의 질의(범위 · 법인 · 전원 · 종류)
 */
export default function SummaryOsActual({ params, nature }) {
  const [open, setOpen] = useState({});
  const narrow = useNarrowScreen('(max-width: 720px)');
  const q = { ...params, ...(nature && nature !== 'all' ? { nature } : {}) };
  const { data, error, loading } = usePolling('/summary/os-actual', q, 60_000);
  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  // v3.71(5축 L9): 받은 합계가 있으면 일시 폴링 오류로 갈아치우지 않는다(Summary 본체와 같은 규칙) — 오류는 위에 한 줄로
  if (error && !data) return <ErrorBox message={`실제 설치 OS 합계를 불러오지 못했습니다 — ${String(error.message || error)}`} />;
  if (!data) return <div className="muted" style={{ padding: 12 }}>{loading ? '불러오는 중…' : '데이터 없음'}</div>;
  // 첫 수집 전(재시작 직후) — 0 은 대수가 아니다: 수 대신 까닭을 말한다(디버깅 4회차). 이 카드는 스스로 다시 받는다(60초)
  if (data.initial && !data.vms) return <div className="banner" role="note" style={{ whiteSpace: 'normal' }}>{FIRST_COLLECTION_TEXT}</div>;
  const { shown, others } = foldKinds(data.classify);
  return (
    <div>
      {error && <div className="banner warn" style={{ marginBottom: 8 }}>합계를 다시 읽지 못했습니다({String(error.message || error)}) — 아래는 직전에 받은 합계입니다.</div>}
      <div className="muted" style={{ fontSize: 12, margin: '0 0 8px' }}>
        {n(shown.length)} 종류{others ? ` + 그 밖 ${n(others.kinds)}가지` : ''} · {n(data.vms)} VM{data.mockSkipped > 0 ? ` · 데모로 채운 vCenter 의 VM ${n(data.mockSkipped)}대 제외` : ''}
      </div>
      <SourceBar data={data} />
      <SupportCards data={data} />
      {narrow ? <KindCards data={data} /> : <KindTable data={data} open={open} toggle={toggle} />}
      <p className="muted" style={{ fontSize: 12, margin: '8px 0 0', lineHeight: 1.6, whiteSpace: 'normal' }}>
        {narrow ? '종류 카드마다 버전이 함께 보입니다. ' : '종류 이름 앞의 ▸ 를 누르면 그 종류의 버전이 펼쳐집니다. '}지원 상태는 포탈에 함께 실린 기준 표로 판정하고, 기준 표는 릴리스 때 갱신합니다(인터넷 조회 없음).
        확인 안 된 VM 은 설정값으로 종류를 채워 넣지 않고 따로 세고, 설정값은 참고로만 보여 줍니다. ‘설정값과 다름’ 은 게스트 안에서 확인한 OS 와 vCenter 에 설정된 게스트 OS 유형이 다른 VM 수입니다.
        {KIND_SHOW ? ` VM 이 많은 ${KIND_SHOW}종류를 따로 보이고 나머지는 ‘그 밖의 종류’ 로 접습니다.` : ''}
      </p>
    </div>
  );
}

/** 시험용 — 데이터 모양으로 표 · 카드 조각을 그린다(usePolling 없이). */
export const __KindTableForTest = KindTable;
export const __KindCardsForTest = KindCards;
export const __SupportCardsForTest = SupportCards;
