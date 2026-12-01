// RealOsClassify.jsx — 실제 OS 2단계(v3.62) 점검 카드 두 장: ① 원인 미상 분해 ② 판정 코어 분류 결과(종류 · 버전 · 지원 상태 · 설정값과 다름 · 분류하지 못한 이름).
// 데이터는 '실제 OS 수집 점검' 응답(서버 inventory/osProbe.js schema 17)의 otherBreakdown · classify 이고 새 요청을 하지 않는다.
// 설계 docs/design/real-os/README.md §9(시안 ③ NoReport · ① Main 의 지원 상태 열). Summary 합계표 교체는 4단계다.
import React from 'react';
import { STable } from '../../components/STable.jsx';
import { Card } from './shared.jsx';
import { n, pct, versionSortKey, topText, lifeBadges, lifeDateText, configDiffText, DIM_TEXT, dimValueText, missRateText, gradeText } from './realOsProbeText.js';

const DIM_ORDER = ['vcenter', 'esxi', 'tools', 'hw', 'configFamily'];
const DIM_VIEW = 10;

/** ① 원인 미상 분해 — 켜져 있고 Tools 11.2 이상이 실행 중인 VM 안에서 보고 있음과 원인 미상을 같은 칸으로 나란히. */
export function OtherBreakdown({ data }) {
  const ob = data?.otherBreakdown;
  const pop = ob?.population;
  if (!pop || !(pop.missing > 0)) return null;
  const vcNames = new Map((data.vcenters || []).map((r) => [r.id, r.name || r.id]));
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, margin: '6px 0' }}>
        원인 미상 분해 <span className="muted" style={{ fontWeight: 500 }}>켜져 있고 Tools 11.2 이상이 실행 중인 VM {n(pop.missing + pop.reported)}대 중 보고 없음 {n(pop.missing)}대 · 보고 있음 {n(pop.reported)}대</span>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 8px', lineHeight: 1.6, whiteSpace: 'normal' }}>
        같은 조건에서 보고가 오지 않는 VM(없음)과 오는 VM(있음)을 칸별로 나란히 셉니다. 한 칸(특정 ESXi 판 · Tools 판 · vCenter)에 보고 없음이 몰리고 보고 있음이 거의 없으면 그것이 원인 후보입니다 — 원인을 단정하지는 않습니다.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 10 }}>
        {DIM_ORDER.map((dim) => {
          const items = Array.isArray(ob[dim]) ? ob[dim] : [];
          const omitted = Number.isFinite(ob[`${dim}Omitted`]) ? ob[`${dim}Omitted`] : 0;
          const hidden = Math.max(0, items.length - DIM_VIEW) + omitted;
          return (
            <div key={dim} style={{ minWidth: 0, border: '1px solid var(--border, #243049)', borderRadius: 10, padding: '8px 10px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>{DIM_TEXT[dim]}</div>
              <STable className="v3-table" limit={DIM_VIEW} minWidth={300}>
                  <thead><tr><th>값</th><th className="right" title="보고 없음(원인 미상) VM 수">없음</th><th className="right" title="같은 조건에서 보고가 온 VM 수">있음</th><th className="right" title="없음 ÷ (없음 + 있음)">없음 비율</th></tr></thead>
                  <tbody>
                    {items.map((e, i) => (
                      <tr key={`${dim}-${e.value ?? ''}-${i}`}>
                        <td style={{ whiteSpace: 'normal', overflowWrap: 'break-word', minWidth: 100 }} className={e.value == null ? 'muted' : ''} data-sort={e.value == null ? '—' : undefined}>{dimValueText(dim, e.value, vcNames)}</td>
                        <td className="right tabular" data-sort={e.missing}><b>{n(e.missing)}</b></td>
                        <td className="right tabular" data-sort={e.reported}>{n(e.reported)}</td>
                        <td className="right tabular" data-sort={e.missing + e.reported > 0 ? e.missing / (e.missing + e.reported) : '—'}>{missRateText(e)}</td>
                      </tr>
                    ))}
                  </tbody>
              </STable>
              {hidden > 0 && <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>외 {n(hidden)}가지(보고 없음이 적은 값)</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** ② 판정 코어 분류 결과. */
export function ClassifyResult({ data }) {
  const c = data?.classify;
  if (!c || !Array.isArray(c.kinds)) return null;
  const s = c.summary || {};
  const rows = [];
  for (const k of c.kinds) for (const v of k.versions || []) rows.push({ k, v });
  const general = Number.isFinite(s.vms) ? s.vms - (s.appliance || 0) - (s.unclassified || 0) : null;
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, margin: '6px 0' }}>
        실제 OS 분류 — 종류 · 버전 · 지원 상태 <span className="muted" style={{ fontWeight: 500 }}>보고 있는 VM {n(s.vms)}대 · {n(c.kinds.length)}종류{c.kindsOmitted ? ` · 상한으로 ${n(c.kindsOmitted)}종류 생략` : ''} · 지원 기준 표 {c.asOf || '—'}</span>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 8px', lineHeight: 1.6, whiteSpace: 'normal' }}>
        Tools 보고를 종류 · 버전으로 묶었습니다(같은 OS 가 빌드 · 표기 차이로 갈리지 않게). 지원 상태는 포탈에 함께 실린 기준 표로 판정하고, 기준 표에 없는 버전은 ‘기준 없음’ 으로 둡니다.
        최신 마이너는 기준 표와 이 화면에 보이는 가장 높은 마이너 중 큰 값입니다.
        어플라이언스(제품 정보가 있는 VM)는 제조사 업데이트로만 OS 가 올라가므로 지원 상태 경고 수에 넣지 않고 따로 셉니다. ‘설정값과 다름’ 은 vCenter 에 설정된 게스트 OS 유형이 실제 OS 와 종류 또는 주 버전이 다른 VM 수입니다.
      </p>
      <div className="kpis" style={{ marginBottom: 10 }}>
        <Card label="지원 종료" value={n(s.ended)} accent={s.ended > 0 ? 'var(--red)' : undefined} meta={`일반 VM ${n(general)}대 기준`} />
        <Card label="표준 지원 종료 · 유료 연장 별도" value={n(s.standardEnded)} accent={s.standardEnded > 0 ? 'var(--amber)' : undefined} meta="ESM · ESU · LTSS 가입 여부는 알 수 없음" />
        <Card label="최신 마이너 아님" value={n(s.notLatestMinor)} accent={s.notLatestMinor > 0 ? 'var(--amber)' : undefined} meta={`연장 지원 커널 ${n(s.extendedKernel)} · 마이너 모름 ${n(s.minorUnknown)}`} />
        <Card label="기준 없음 · 분류하지 못함" value={n((s.unknown || 0) + (s.unclassified || 0))} meta={`기준 없음 ${n(s.unknown)} · 분류하지 못한 이름 ${n(s.unclassified)}`} />
        <Card label="어플라이언스 — 제조사 관리" value={n(s.appliance)} meta="지원 상태 경고에서 따로 셈" />
      </div>
      <STable className="v3-table" minWidth={1040}>
        <thead><tr>
          <th>종류</th><th>버전</th><th className="right">VM</th><th className="right">켜짐</th><th className="right">어플라이언스</th>
          <th data-nosort>지원 상태(일반 VM)</th><th>기한</th><th className="right">설정값과 다름</th><th data-nosort>세부(상위)</th>
        </tr></thead>
        <tbody>
          {rows.map(({ k, v }) => (
            <tr key={`${k.kind}-${v.version ?? ''}`}>
              <td><b>{k.name}</b></td>
              <td className="tabular" data-sort={versionSortKey(v.version ?? '')}>{v.version ?? <span className="muted">버전 모름</span>}</td>
              <td className="right tabular" data-sort={v.count}>{n(v.count)}</td>
              <td className="right tabular" data-sort={v.poweredOn}>{n(v.poweredOn)}</td>
              <td className="right tabular" data-sort={v.appliance}>{v.appliance ? n(v.appliance) : <span className="muted">0</span>}</td>
              <td style={{ whiteSpace: 'normal', minWidth: 150 }}>
                {lifeBadges(v.status).map((b) => <span key={b.key} className={`badge ${b.tone}`} style={{ marginRight: 4, marginBottom: 2, display: 'inline-block' }}>{b.text} {n(b.count)}</span>)}
                {!lifeBadges(v.status).length && <span className="muted">—</span>}
              </td>
              <td style={{ whiteSpace: 'normal', minWidth: 150, fontSize: 12 }} data-sort={v.end || '—'}>
                {lifeDateText(v)}
                {v.note && <div className="muted" style={{ fontSize: 11.5 }}>{v.note}</div>}
                {v.endMixed && <div className="muted" style={{ fontSize: 11.5 }}>에디션에 따라 끝이 다릅니다(위는 첫 VM 기준)</div>}
                {gradeText(v.grade) && <div className="muted" style={{ fontSize: 11 }} title="이 날짜는 제조사 원문을 직접 열지 못해, 제조사 데이터 · 집계 출처 두 곳 이상이 맞는 값으로 넣었습니다(docs/design/real-os/lifecycle-sources.md).">{gradeText(v.grade)}</div>}
              </td>
              <td className="right tabular" data-sort={v.configDiff ?? '—'}>{configDiffText(v)}</td>
              <td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', fontSize: 11.5, minWidth: 140 }} className="muted">
                {topText(v.points, 3, v.pointsOmitted)}
                {(v.editions || []).length > 0 && <div>에디션 {topText(v.editions, 2, v.editionsOmitted)}</div>}
                {v.els > 0 && <div>연장 지원 커널 {n(v.els)}대</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </STable>
      {(c.unclassified || []).length > 0 && (
        <>
          <div style={{ fontSize: 12.5, fontWeight: 700, margin: '10px 0 6px' }}>
            분류하지 못한 이름 <span className="muted" style={{ fontWeight: 500 }}>{n(s.unclassified)}대 · {n(c.unclassified.length)}가지{c.unclassifiedOmitted ? ` · 상한으로 ${n(c.unclassifiedOmitted)}가지 생략` : ''} — 판정 규칙이 모르는 배포판입니다. 이 목록을 알려 주시면 규칙에 더합니다.</span>
          </div>
          <STable className="v3-table" minWidth={640}>
            <thead><tr><th>배포판(보고된 이름 그대로)</th><th>버전</th><th>보고된 전체 이름</th><th className="right">VM</th><th className="right">켜짐</th></tr></thead>
            <tbody>
              {c.unclassified.map((u, i) => (
                <tr key={`${u.name}-${u.version ?? ''}-${i}`}>
                  <td><b>{u.name}</b></td>
                  <td className="tabular" data-sort={versionSortKey(u.version ?? '')}>{u.version ?? '—'}</td>
                  <td style={{ whiteSpace: 'normal' }} className="muted">{u.reported}</td>
                  <td className="right tabular" data-sort={u.count}>{n(u.count)}</td>
                  <td className="right tabular" data-sort={u.poweredOn}>{n(u.poweredOn)}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        </>
      )}
      {s.vms > 0 && <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>일반 VM 중 지원 중 {n(s.supported)}대({pct(s.supported, general)})</div>}
    </div>
  );
}
