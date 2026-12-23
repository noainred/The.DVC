// RealOsClassify.jsx — 실제 OS 2단계(v3.62) 점검 카드 두 장: ① 원인 미상 분해 ② 판정 코어 분류 결과(종류 · 버전 · 지원 상태 · 설정값과 다름 · 분류하지 못한 이름).
// 데이터는 '실제 OS 수집 점검' 응답(서버 inventory/osProbe.js schema 17)의 otherBreakdown · classify 이고 새 요청을 하지 않는다.
//   서버가 보고를 하나도 받지 못했으면 두 칸을 null 로 준다(못 읽음 — 0 이 아니다) — 그때는 카드를 그리지 않는다(위 KPI 가 '—' 로 말한다).
// 설계 docs/design/real-os/README.md §9(시안 ③ NoReport · ① Main 의 지원 상태 열). Summary 합계표 교체는 4단계다.
import React, { useState } from 'react';
import { STable } from '../../components/STable.jsx';
import { Card } from './shared.jsx';
import { natureFileBanners, PROBE_STORE_DOWN_TEXT } from './guestOsActualText.js';   // v3.80 지정 파일 배너 한 벌(네 화면 — 디버깅 1회차)
import {
  n, versionSortKey, topText, lifeBadges, lifeDateParts, lifeSortKey, configDiffText, DIM_TEXT, dimValueText, missRateText, gradeText, sumOrNull, GRADE_NOTE,
  WRAP_CELL, WRAP_HEAD, WRAP_NUM, objRows,
} from './realOsProbeText.js';
import { BreakText, DateText, NameText } from './realOsCells.jsx';

const DIM_ORDER = ['vcenter', 'esxi', 'tools', 'hw', 'configFamily'];
const DIM_VIEW = 10;
// 표 최소 폭(v3.63.1) — 칸 최소 폭 합 이하(규약 · 예산은 realOsProbeText.js WRAP_CELL 주석 · RealOsProbe.jsx 표 주석 · realOsTableFit.test.jsx).
export const CLASSIFY_TABLE_MIN = 880;
// 원인 미상 분해 격자 — 칸 하나의 최소 자리 = DIM_TRACK_MIN − DIM_CELL_INSET(안쪽 여백 10 × 2 + 테두리 1 × 2). 반증 3회차: 시험이 실측 상수(342)를 박아 실제 최소(318)를 놓쳤다 — 여기 값에서 계산한다.
export const DIM_TRACK_MIN = 340;
export const DIM_CELL_INSET = 22;
export const UNCLASSIFIED_TABLE_MIN = 640;

/** 분해 칸 하나 — 상한(10행)은 정렬 뒤에 자르고, 숨은 수를 말하고 펼칠 수 있다(5축 점검 D-7). */
function DimTable({ dim, items, omitted, vcNames }) {
  const [all, setAll] = useState(false);
  const shownCut = all ? 0 : Math.max(0, items.length - DIM_VIEW);
  return (
    <div style={{ minWidth: 0, border: '1px solid var(--border, #243049)', borderRadius: 10, padding: `8px ${(DIM_CELL_INSET - 2) / 2}px` }}>
      <div className="flex gap wrap" style={{ alignItems: 'center', marginBottom: 4, minHeight: 24 }}>
        <b style={{ fontSize: 12, marginRight: 'auto' }}>{DIM_TEXT[dim]}</b>
        {items.length > DIM_VIEW && (
          <button className="logout-btn" style={{ flex: 'none', padding: '2px 8px', fontSize: 11.5 }} onClick={() => setAll((v) => !v)}>{all ? `위 ${DIM_VIEW}가지만` : '모두 보기'}</button>
        )}
      </div>
      <STable className="v3-table" limit={all ? 0 : DIM_VIEW} minWidth={280}>
        <thead><tr><th>값</th><th className="right" title="원인 미상(보고 없음) VM 수">없음</th><th className="right" title="같은 조건에서 보고가 온 VM 수">있음</th><th className="right" title="없음 ÷ (없음 + 있음)">없음<br />비율</th></tr></thead>
        <tbody>
          {items.map((e, i) => (
            <tr key={`${dim}-${e.value ?? ''}-${i}`}>
              <td style={{ ...WRAP_CELL, minWidth: 80 }} className={e.value == null ? 'muted' : ''} data-sort={e.value == null ? '—' : undefined}><NameText text={dimValueText(dim, e.value, vcNames)} /></td>
              <td className="right tabular" data-sort={e.missing}><b>{n(e.missing)}</b></td>
              <td className="right tabular" data-sort={e.reported}>{n(e.reported)}</td>
              <td className="right tabular" data-sort={e.missing + e.reported > 0 ? e.missing / (e.missing + e.reported) : '—'}>{missRateText(e)}</td>
            </tr>
          ))}
        </tbody>
      </STable>
      {(shownCut > 0 || omitted > 0) && (
        <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
          {[shownCut > 0 ? `외 ${n(shownCut)}가지` : '', omitted > 0 ? `상한으로 응답에 없는 ${n(omitted)}가지` : ''].filter(Boolean).join(' · ')}
        </div>
      )}
    </div>
  );
}

/** ① 원인 미상 분해 — vCenter 가 물어봤고 켜져 있으며 Tools 11.2 이상이 실행 중인 VM 안에서 보고 있음과 원인 미상을 같은 칸으로 나란히. */
export function OtherBreakdown({ data }) {
  const ob = data?.otherBreakdown;
  const pop = ob?.population;
  if (!pop || !(pop.missing > 0)) return null;
  const vcNames = new Map(objRows(data.vcenters).map((r) => [r.id, r.name || r.id]));
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, margin: '6px 0' }}>
        원인 미상 분해 <span className="muted" style={{ fontWeight: 500 }}>원인 미상 {n(pop.missing)}대 · 같은 조건에서 보고 있음 {n(pop.reported)}대</span>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 8px', lineHeight: 1.6, whiteSpace: 'normal' }}>
        vCenter 가 Tools 보고를 물어본 VM(vCenter 8.0.2 이상) 중 켜져 있고 Tools 11.2 이상이 실행 중인 VM 만 셉니다. ‘없음’ 은 보고 없음 사유가 ‘Tools 정상인데 보고 없음’ 인 VM 이고,
        읽기 거부 · 값 빔 · 형식 못 읽음 · 옛 엣지처럼 원인을 아는 사유는 위 ‘보고 없음 사유’ 에만 있습니다. 한 칸(특정 ESXi 판 · Tools 판 · vCenter)에 없음이 몰리고 있음이 거의 없으면 그것이 원인 후보입니다 — 원인을 단정하지는 않습니다.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${DIM_TRACK_MIN}px), 1fr))`, gap: 10, alignItems: 'start' }}>
        {DIM_ORDER.map((dim) => (
          <DimTable key={dim} dim={dim} items={objRows(ob[dim])} omitted={Number.isFinite(ob[`${dim}Omitted`]) ? ob[`${dim}Omitted`] : 0} vcNames={vcNames} />
        ))}
      </div>
    </div>
  );
}

/** ② 판정 코어 분류 결과. */
export function ClassifyResult({ data }) {
  const c = data?.classify;
  if (!c || !Array.isArray(c.kinds) || !c.summary) return null;
  const s = c.summary;
  // v3.80 수동 지정 수(점검 JSON 판 18 — 이름 · 사유 · 지정자는 싣지 않는다). 옛 서버 · 못 읽은 행은 null — 칸을 그리지 않는다
  const nm = data?.natureManual && typeof data.natureManual === 'object' ? data.natureManual : null;
  if (!(s.vms > 0)) {
    return <div className="muted" style={{ fontSize: 12, margin: '6px 0 12px' }}>실제 OS 분류 — Tools 보고가 있는 VM 이 없어 분류할 것이 없습니다.</div>;
  }
  const rows = [];
  const kinds = objRows(c.kinds);
  for (const k of kinds) for (const v of objRows(k.versions)) rows.push({ k, v });
  const cut = kinds.filter((k) => k.versionsOmitted > 0);
  const held = sumOrNull(s.minorUnknown, s.editionUnknown, s.prerelease, s.unknown);
  const unclassified = objRows(c.unclassified);
  const unListed = unclassified.reduce((a, u) => a + (Number.isFinite(u.count) ? u.count : 0), 0);
  const anyIndirect = rows.some(({ v }) => v.grade === 'indirect');
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, margin: '6px 0' }}>
        실제 OS 분류 — 종류 · 버전 · 지원 상태 <span className="muted" style={{ fontWeight: 500 }}>보고 있는 VM {n(s.vms)}대 · {n(kinds.length)}종류{c.kindsOmitted ? ` · 상한으로 ${n(c.kindsOmitted)}종류 생략` : ''} · 지원 기준 표 {c.asOf || '—'}</span>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 8px', lineHeight: 1.6, whiteSpace: 'normal' }}>
        Tools 보고를 종류 · 버전으로 묶었습니다(같은 OS 가 빌드 · 표기 차이로 갈리지 않게). 지원 상태는 포탈에 함께 실린 기준 표로 판정하고, 기준 표에 없는 버전은 ‘기준 없음’ 으로 판정을 보류합니다.
        최신 마이너는 기준 표 값이고, 이 화면의 정식판 일반 VM 이 더 높은 마이너를 보고하면(표보다 2 이하로 앞선 것만) 그 값입니다.
        어플라이언스(제품 정보가 있는 VM · 관리자가 어플라이언스로 지정한 VM — 일반 VM 으로 지정한 VM 은 빼고)는 제조사 업데이트로만 OS 가 올라가므로 지원 상태 수에 넣지 않고 따로 셉니다. ‘설정값과 다름’ 은 vCenter 에 설정된 게스트 OS 유형이 실제 OS 와 종류 또는 버전이 다른 VM 수입니다.
      </p>
      {[...natureFileBanners(data), ...(data?.storeUnavailable ? [PROBE_STORE_DOWN_TEXT] : [])].map((t) => <div key={t} className="banner warn" style={{ marginBottom: 8, fontSize: 12, whiteSpace: 'normal' }}>{t}</div>)}
      <div className="kpis" style={{ marginBottom: 10 }}>
        <Card label="지원 종료" value={n(s.ended)} accent={s.ended > 0 ? 'var(--red)' : undefined} meta="기준 표로 판정한 일반 VM" />
        <Card label="표준 지원 종료 · 유료 연장 별도" value={n(s.standardEnded)} accent={s.standardEnded > 0 ? 'var(--amber)' : undefined} meta="ESM · ESU · LTSS · ELS 등 가입 여부는 알 수 없음" />
        <Card label="최신 마이너 아님" value={n(s.notLatestMinor)} accent={s.notLatestMinor > 0 ? 'var(--amber)' : undefined} meta="최신 마이너로 올려야 업데이트" />
        <Card label="연장 지원 커널" value={n(s.extendedKernel)} meta="끝났거나 뒤처졌지만 TuxCare 등 연장 커널" />
        <Card label="판정 보류" value={n(held)} meta={`기준 없음 ${n(s.unknown)} · 마이너 모름 ${n(s.minorUnknown)} · 에디션 모름 ${n(s.editionUnknown)} · 시험판 ${n(s.prerelease)}`} />
        <Card label="지원 중" value={n(s.supported)} meta="일반 VM" />
        <Card label="어플라이언스 — 제조사 관리" value={n(s.appliance)} edge={nm && nm.appliance > 0 ? 'rgba(59,130,246,.55)' : undefined} meta={nm && nm.appliance > 0 ? `지원 상태 수에서 따로 셈 · 제품 정보로 판정 ${n(Math.max(0, s.appliance - nm.appliance))} · 수동 지정 ${n(nm.appliance)}` : '지원 상태 수에서 따로 셈(분류하지 못한 것 포함)'} />
        {nm && nm.general > 0 && <Card label="일반 VM 으로 수동 지정" value={n(nm.general)} meta="제품 정보가 있지만 지원 상태 수에 넣음" />}
        <Card label="분류하지 못함" value={n(s.unclassified)} meta={`일반 VM — 아래 목록은 어플라이언스 포함 ${n(unListed)}대${c.unclassifiedOmitted ? '(상한 안)' : ''}`} />
      </div>
      {/* 시안 real-os-nature ③ — 점검 JSON 에 무엇이 실리는가(판 번호 natureRev · 점검 JSON 판 19) */}
      {nm && (nm.appliance > 0 || nm.general > 0 || data?.natureRev != null) && (
        <div className="muted" style={{ fontSize: 12, margin: '0 0 10px', whiteSpace: 'normal' }}>점검 JSON 에는 수동 지정 수(어플라이언스로 · 일반 VM 으로)와 판 번호만 싣습니다 — VM 이름 · 사유 · 지정자는 싣지 않습니다.</div>
      )}
      <STable className="v3-table" minWidth={CLASSIFY_TABLE_MIN}>
        <thead><tr>
          <th>종류</th><th>버전</th><th className="right">VM</th><th className="right">켜짐</th><th className="right">어플라이언스</th>
          <th data-nosort style={WRAP_HEAD}>지원 상태(일반 VM)</th><th>기한</th><th className="right">설정값과<br />다름</th><th data-nosort style={WRAP_HEAD}>세부(상위)</th>
        </tr></thead>
        <tbody>
          {rows.map(({ k, v }) => {
            const badges = lifeBadges(v.status);
            return (
              <tr key={`${k.kind}-${v.version ?? ''}`}>
                <td style={{ ...WRAP_CELL, minWidth: 110 }}><b>{k.name}</b></td>
                <td className="tabular" style={{ ...WRAP_NUM, minWidth: 76 }} data-sort={versionSortKey(v.version ?? '')}>{v.version != null ? <BreakText text={v.version} /> : <span className="muted">버전 모름</span>}</td>
                <td className="right tabular" data-sort={v.count}>{n(v.count)}</td>
                <td className="right tabular" data-sort={v.poweredOn}>{n(v.poweredOn)}</td>
                <td className="right tabular" data-sort={v.appliance}>{v.appliance ? n(v.appliance) : <span className="muted">0</span>}</td>
                <td style={{ ...WRAP_CELL, minWidth: 130 }}>
                  {badges.map((b) => <span key={b.key} className={`badge ${b.tone}`} style={{ marginRight: 4, marginBottom: 2, display: 'inline-block' }}>{b.text} {n(b.count)}</span>)}
                  {!badges.length && <span className="muted">— 전부 어플라이언스</span>}
                </td>
                <td style={{ ...WRAP_CELL, minWidth: 150, fontSize: 12 }} data-sort={lifeSortKey(v)}>
                  {/* v3.63.1: 조각 통째 nowrap 이던 것을 날짜만 nowrap 으로(DateText) — 'Legacy 애드온(유료) 2039-05-31' 한 조각(약 190px)이 칸 최소 폭을 정해 표가 넘쳤다. 아래 설명 줄의 날짜도 같다(반증 2회차: '2027-12-' ⏎ '31'). */}
                  {lifeDateParts(v).map((p, i) => <React.Fragment key={i}>{i > 0 ? ' · ' : ''}<DateText text={p} /></React.Fragment>)}
                  {!lifeDateParts(v).length && '—'}
                  {objRows(v.notes).map((x, i) => (
                    <div key={i} className="muted" style={{ fontSize: 11.5 }}>{objRows(v.notes).length > 1 || x.count !== sumOrNull(...Object.values(v.status || {})) ? `${n(x.count)}대 — ` : ''}<DateText text={x.note} /></div>
                  ))}
                  {v.notesOmitted > 0 && <div className="muted" style={{ fontSize: 11 }}>설명 {n(v.notesOmitted)}가지 더(상한)</div>}
                  {gradeText(v.grade) && <div className="muted" style={{ fontSize: 11 }}>{gradeText(v.grade)}</div>}
                </td>
                <td className="right tabular" style={{ ...WRAP_NUM, minWidth: 70 }} data-sort={v.configDiff ?? '—'}>{configDiffText(v)}</td>
                <td style={{ ...WRAP_CELL, fontSize: 11.5, minWidth: 110 }} className="muted">
                  {topText(v.points, 3, v.pointsOmitted)}
                  {(v.editions || []).length > 0 && <div>에디션 {topText(v.editions, 2, v.editionsOmitted)}</div>}
                  {v.els > 0 && <div>연장 지원 커널 {n(v.els)}대</div>}
                  {v.old > 0 && <div>읽은 지 7일 넘은 보고 {n(v.old)}대</div>}
                  {v.ageUnknown > 0 && <div>읽은 시각 모름 {n(v.ageUnknown)}대</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </STable>
      {cut.length > 0 && <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>버전 행 상한으로 생략(VM 이 적은 버전 · 같으면 새 버전부터): {cut.map((k) => `${k.name} ${n(k.versionsOmitted)}개`).join(' · ')}</div>}
      {(anyIndirect || s.old > 0 || s.ageUnknown > 0) && (
        <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
          {[anyIndirect ? GRADE_NOTE : '', s.old > 0 || s.ageUnknown > 0 ? `읽은 지 7일이 넘은 보고 ${n(s.old)}대 · 읽은 시각을 모르는 보고 ${n(s.ageUnknown)}대도 판정에 들어 있습니다.` : ''].filter(Boolean).join(' ')}
        </div>
      )}
      {unclassified.length > 0 && (
        <>
          <div style={{ fontSize: 12.5, fontWeight: 700, margin: '10px 0 6px' }}>
            분류하지 못한 이름 <span className="muted" style={{ fontWeight: 500 }}>{n(unclassified.length)}가지{c.unclassifiedOmitted ? ` · 상한으로 ${n(c.unclassifiedOmitted)}가지 생략` : ''} — 판정 규칙이 모르는 OS 입니다. 이 목록을 알려 주시면 규칙에 더합니다.</span>
          </div>
          <STable className="v3-table" minWidth={UNCLASSIFIED_TABLE_MIN}>
            <thead><tr><th>보고된 이름</th><th>버전 ·<br />빌드</th><th data-nosort style={WRAP_HEAD}>보고된 전체 이름(상위)</th><th className="right">VM</th><th className="right">켜짐</th><th className="right">어플라이언스</th></tr></thead>
            <tbody>
              {unclassified.map((u, i) => (
                <tr key={`${u.name}-${u.version ?? ''}-${i}`}>
                  <td style={{ ...WRAP_CELL, minWidth: 150 }}><b>{u.name}</b></td>
                  <td className="tabular" style={{ ...WRAP_NUM, minWidth: 76 }} data-sort={versionSortKey(u.version ?? '')}>{u.version != null && u.version !== '' ? <BreakText text={u.version} /> : '—'}</td>
                  <td style={{ ...WRAP_CELL, minWidth: 180 }} className="muted">{topText(u.reported, 3, u.reportedOmitted)}</td>
                  <td className="right tabular" data-sort={u.count}>{n(u.count)}</td>
                  <td className="right tabular" data-sort={u.poweredOn}>{n(u.poweredOn)}</td>
                  <td className="right tabular" data-sort={u.appliance ?? '—'}>{n(u.appliance)}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        </>
      )}
    </div>
  );
}
