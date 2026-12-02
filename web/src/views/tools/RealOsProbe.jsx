// RealOsProbe.jsx — '실제 OS 수집 점검'(v3.54 · 실제 OS 1단계 실측). 실제 OS 확인 도구(GuestOsTools.jsx RealOs) 맨 위 카드.
// VMware Tools 가 스스로 보고한 실제 설치 OS(게스트 계정 불필요)가 법인별로 얼마나 채워지는지 · 어떤 글자로 오는지를 보여 주고,
// 응답 그대로 JSON 파일로 내려받게 한다(VM 이름 없음 — 종류 · 버전 · 개수). 무거운 집계가 아니어도 상시 폴링하지 않는다(마운트 1회 + 버튼).
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson } from '../../api.js';
import { STable } from '../../components/STable.jsx';
import { saveText } from '../../util/saveBlob.js';
import { Card } from './shared.jsx';
import { ErrorBox } from '../../components/ui.jsx';
import { OtherBreakdown, ClassifyResult } from './RealOsClassify.jsx';   // v3.62 실제 OS 2단계
import { reasonText, applianceOsText, readableOf, collectPhrase, OS_OFF_BANNER, showOsOffBanner, n, pct, at, statusText, topText, managedText, archText, versionSortKey, probeFileName, distroFamilyLines, distroFamilySortKey, archLines, WRAP_CELL, WRAP_HEAD, WRAP_NUM, BREAK_MAX_MONO, objRows } from './realOsProbeText.js';
import { BreakText, NameText, ToolsNum, ManagedNum } from './realOsCells.jsx';

const SAMPLE_VIEW = 50;   // 표본 표가 처음에 그리는 행 수 — 넘으면 제목이 밝히고 '모두 보기' 로 펼친다
// 표 최소 폭(v3.63.1) — 칸 최소 폭 합 이하로 둔다(좁은 화면에서 표 안 가로 스크롤 · 래퍼 짝은 STable 이 만든다). 예산은 아래 표 주석 · realOsTableFit.test.jsx.
export const VC_TABLE_MIN = 880;
export const SAMPLE_TABLE_MIN = 880;
export const APPLIANCE_TABLE_MIN = 640;

export function RealOsProbe({ scope }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [allSamples, setAllSamples] = useState(false);   // 점검 3회차: 표본 표가 50행에서 잘렸으면 밝히고 펼친다
  const gen = useRef(0);
  const load = () => {
    const g = ++gen.current;
    setBusy(true);
    const qs = scope ? `?${new URLSearchParams({ vcenterId: scope })}` : '';
    return fetchJson(`/admin/os-scan/probe${qs}`)
      .then((r) => { if (g !== gen.current) return; setData(r); setErr(null); })
      // 19회차: 권한이 없어졌으면(403) 직전 결과를 남기지 않는다 — 권한 안내 아래에 지금 값처럼 보이는 결과 · 내려받기가 남았다.
      .catch((e) => { if (g !== gen.current) return; if (e?.status === 403) setData(null); setErr(e || new Error('알 수 없는 오류')); })   // 13회차: 오류 객체째 — 403 을 권한 안내로
      .finally(() => { if (g === gen.current) setBusy(false); });
  };
  // 점검 1회차: 범위가 바뀌면 이전 범위의 오류 배너도 지운다(새 범위를 읽는 동안 남아 '읽는 중' 을 가렸다).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- load 는 scope 만 읽는다(범위가 바뀔 때 1회)
  useEffect(() => { setData(null); setErr(null); load(); }, [scope]);

  const save = () => { if (data) saveText(JSON.stringify(data, null, 2), probeFileName(), { type: 'application/json;charset=utf-8' }); };

  return (
    <div className="card" style={{ padding: 14, marginBottom: 14, minWidth: 0 }}>
      <div className="flex gap wrap" style={{ alignItems: 'center', marginBottom: 6 }}>
        <b style={{ fontSize: 14, marginRight: 'auto' }}>VMware Tools 보고 수집 점검 — 실제 설치 OS</b>
        <button className="logout-btn" style={{ flex: 'none', padding: '7px 14px' }} disabled={busy} onClick={load}>{busy ? '읽는 중…' : '다시 읽기'}</button>
        <button className="login-btn" style={{ flex: 'none', padding: '7px 14px' }} disabled={!data} onClick={save}>JSON 내려받기</button>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '0 0 10px', lineHeight: 1.6, whiteSpace: 'normal' }}>
        게스트 계정 없이 VMware Tools 가 스스로 보고한 실제 설치 OS(vCenter 8.0.2 이상 · Tools 11.2 이상)를 {collectPhrase(data?.collect, !!data?.demo)}{' '}
        이 카드는 그 값이 vCenter 별로 얼마나 채워지는지와 실제로 어떤 글자로 오는지를 보여 줍니다. 내려받은 파일에는 VM 이름이 없습니다 — vCenter 이름 · 판, 수집 상태와 오류 문구, OS 종류 · 버전 · 개수, 형식을 못 읽거나 일부만 읽은 보고 원문, 문서에 없는 키의 이름 · 개수와 예시 값, 확장 관리 키, 어플라이언스 제품 · 제조사 · 판, 원인 미상 분해(vCenter · ESXi 판 · Tools 판 · VM 하드웨어 판 · 설정된 OS 계열별 개수), 종류 · 버전 · 지원 상태 분류가 들어 있습니다(게스트가 보고한 글자는 그대로 실립니다).
      </p>
      {showOsOffBanner(data) && <div className="banner warn" style={{ marginBottom: 8 }}>{OS_OFF_BANNER}</div>}
      {data?.demo && <div className="banner" style={{ marginBottom: 8 }}>데모 데이터입니다 — 종류 · 버전 · 개수는 실제 현장 값이 아닙니다.</div>}
      {/* 13회차(web.md 규칙): 권한 거부(403)는 오류 배너가 아니라 ErrorBox 의 권한 안내로 */}
      {err && err.status === 403 && <ErrorBox error={err} />}
      {err && err.status !== 403 && <div className="banner warn" style={{ marginBottom: 8 }}>점검 결과를 읽지 못했습니다: {err.message || String(err)}{data ? ' — 아래는 직전에 받은 결과입니다.' : ''}</div>}
      {!data ? (!err && <div className="muted" style={{ fontSize: 12 }}>읽는 중…</div>) : <ProbeBody data={data} allSamples={allSamples} onToggleAll={() => setAllSamples((v) => !v)} />}
    </div>
  );
}

/** 카드 본문 — 받은 점검 결과를 그리기만 한다(v3.63.1: 시험이 카드 전체를 데이터로 그려 보게 떼어 냈다 · 반증 3회차 — 표 하나만 그리면 다른 칸의 깨짐을 놓쳤다). */
export function ProbeBody({ data, allSamples, onToggleAll }) {
  const t = data?.total || {};   // 7회차 반박분(방어): total 이 빠진 응답이어도 렌더가 던지지 않게 — 칸은 '—' 로
  const all = Number.isFinite(t.vms) && Number.isFinite(t.templates) ? t.vms + t.templates : null;
  const reasons = data ? Object.entries(data.noDetail || {}).filter(([, c]) => c > 0) : [];
  const samples = objRows(data?.samples);   // 반증 4회차: 배열이 아닌 응답에 머리 문구가 글자 길이로 'N가지' 를 말했다
  const extraKeys = objRows(data?.extraKeys);
  const unparsed = Array.isArray(data?.unparsed) ? data.unparsed : [];   // 원문 글자 목록(객체가 아님) — 배열일 때만 센다(반증 5회차 B3)
  return (
    <>
      <div className="kpis" style={{ marginBottom: 10 }}>
        <Card label="VM · 템플릿" value={n(all)} meta={`켜짐 ${n(t.poweredOn)}${t.mockVms > 0 ? ` · auto 폴백 데모 ${n(t.mockVms)}대 제외` : ''}${t.vcNoInventory > 0 ? ` · 인벤토리 없는 vCenter ${n(t.vcNoInventory)}개 제외` : ''}`} />
        <Card label="Tools 보고 있음" value={n(t.detailed)} meta={`${pct(t.detailed, readableOf(t))} · 꺼진 VM ${n(t.detailedOff)}${t.restVms > 0 ? ` · REST 폴백 ${n(t.restVms)}대 제외` : ''}`} />
        <Card label="Tools 11.2 이상" value={n(t.tools112)} meta={`판을 아는 VM ${n(t.toolsKnown)}${t.toolsUnread > 0 ? ` · Tools 못 읽음 ${n(t.toolsUnread)}대` : ''}`} />
        <Card label="어플라이언스 제품 정보" value={n(t.vapp)} meta={`시스템 VM ${managedText(t.managed, t.cfgRead, readableOf(t))}${t.vappUnreadable > 0 ? ` · 제품 정보 읽기 거부 ${n(t.vappUnreadable)}대` : ''}`} />
      </div>
      {reasons.length > 0 && (
        <div className="flex gap wrap" style={{ marginBottom: 10, fontSize: 12, alignItems: 'center' }}>
          <span className="muted">보고 없음 사유</span>
          {reasons.map(([k, c]) => <span key={k} className="badge gray" title={k}>{reasonText(k, data.collect, !!data.demo)} {n(c)}</span>)}
        </div>
      )}

      <OtherBreakdown data={data} />

      <div style={{ fontSize: 12.5, fontWeight: 700, margin: '6px 0' }}>vCenter별 수집 현황</div>
      <VcenterCollectTable data={data} />

      <ClassifyResult data={data} />

      <div style={{ fontSize: 12.5, fontWeight: 700, margin: '6px 0' }}>
        Tools 가 보고한 OS 종류 · 버전(보고 그대로) <span className="muted" style={{ fontWeight: 500 }}>{n(samples.length)}가지{data.samplesOmitted ? ` · 상한으로 ${n(data.samplesOmitted)}가지 생략(파일에도 없음)` : ''}{!allSamples && samples.length > SAMPLE_VIEW ? ` · 위 ${SAMPLE_VIEW}가지만 표시` : ''}</span>
        {samples.length > SAMPLE_VIEW && (
          <button className="logout-btn" style={{ flex: 'none', padding: '3px 10px', marginLeft: 8, fontSize: 12 }} onClick={onToggleAll}>
            {allSamples ? `위 ${SAMPLE_VIEW}가지만` : '모두 보기'}
          </button>
        )}
      </div>
      <SampleTable samples={samples} all={allSamples} />

      <ApplianceTable data={data} />

      {data.detailedAge && t.detailed > 0 && (
        <div className="muted" style={{ fontSize: 12, marginBottom: 8, whiteSpace: 'normal' }}>
          보고를 읽은 시각(보고 있음 {n(t.detailed)}대): 하루 안 {n(data.detailedAge.d1)} · 1~7일 {n(data.detailedAge.d7)} · 7일 넘음 {n(data.detailedAge.older)}{data.detailedAge.unknown ? ` · 시각 미상 ${n(data.detailedAge.unknown)}` : ''}
        </div>
      )}
      {(extraKeys.length > 0 || unparsed.length > 0 || t.extraDropped > 0 || t.unparsedVms > 0 || t.partialVms > 0) && (
        <div className="muted" style={{ fontSize: 12, lineHeight: 1.6, whiteSpace: 'normal' }}>
          {extraKeys.length > 0 && <div>문서에 없는 키: {extraKeys.map((x) => `${x.key}(${n(x.count)})`).join(' · ')}{data.extraKeysOmitted ? ` · 상한으로 ${n(data.extraKeysOmitted)}가지 생략` : ''}</div>}
          {t.extraDropped > 0 && <div>상한 · 이름 형식으로 버린 모르는 키 {n(t.extraDropped)}개(파일에도 없음)</div>}
          {(unparsed.length > 0 || t.unparsedVms > 0 || t.partialVms > 0) && (
            <div>
              {[t.unparsedVms > 0 ? `형식을 읽지 못한 보고 ${n(t.unparsedVms)}건` : '', t.partialVms > 0 ? `일부만 읽은 보고 ${n(t.partialVms)}건` : ''].filter(Boolean).join(' · ')} — {data.unparsedOmitted
                ? `원문 ${n(unparsed.length)}가지는 내려받은 파일에 있고, 상한으로 ${n(data.unparsedOmitted)}가지는 파일에도 없습니다.`
                : '원문은 내려받은 파일에 있습니다.'}
            </div>
          )}
        </div>
      )}
      <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>기준 시각 {at(data.generatedAt)}{data.scoped ? ' · 조회 범위 안 vCenter 만' : ''}</div>
    </>
  );
}

/* v3.63.1 표 폭 — 이 카드의 표는 1440 폭(표 자리 1111px · 스크롤 막대 15px 포함)에서도 끝 열이 가로 스크롤 뒤로 숨었다('vCenter별 수집 현황' 28px ·
   '보고 그대로' 166px). 전역 css 가 td · th 를 nowrap 으로 두어 글자 · 머리글 길이가 그대로 표 폭이 됐기 때문이다.
   규약(realOsProbeText.js WRAP_CELL · WRAP_HEAD): 글자 칸은 줄을 바꾸고 최소 폭을 칸마다 정한다 · 긴 머리글은 두 줄(정렬 머리글은 <br /> 로 줄 자리를 정해 화살표가 마지막 줄에 붙게 · 정렬 없는 머리글은 WRAP_HEAD) ·
   수 칸만 한 줄(다섯 자리로 예산).
   표 최소 폭 = 칸 최소 폭 합이라 긴 값이 표를 넓히지 못한다. 예산: 1280 폭 · 사이드바 펼침 · 스크롤 막대 보임(표 자리 951px)에 들어간다
   (Chromium 실측 — 시험 realOsTableFit.test.jsx 가 칸 규약 · 최소 폭 합을 고정한다). 칸을 더하거나 최소 폭을 키우면 예산을 다시 잰다. */

/** vCenter별 수집 현황 — 보고율의 분모 · 수집 상태 */
export function VcenterCollectTable({ data }) {
  return (
    <STable className="v3-table" minWidth={VC_TABLE_MIN} style={{ marginBottom: 12 }}>
      <thead><tr>
        <th>vCenter</th><th>판</th><th className="right" title="VM + 템플릿 — 보고율의 분모">VM ·<br />템플릿</th><th className="right">켜짐</th><th className="right">Tools<br />실행</th>
        <th className="right">Tools<br />11.2+</th><th className="right">보고<br />있음</th><th className="right">보고율</th><th className="right">제품<br />정보</th><th className="right">시스템<br />VM</th><th>수집 상태</th>
      </tr></thead>
      <tbody>
        {objRows(data?.vcenters).map((r) => {
          const total = r.vms == null ? null : r.vms + (r.templates || 0);   // 29회차: 인벤토리 없는 행은 null(—)
          const s = statusText(r.status, r, data);
          return (
            <tr key={r.id}>
              <td style={{ ...WRAP_CELL, minWidth: 100 }}><b><NameText text={r.name || r.id} /></b></td>
              <td className="muted tabular" style={{ ...WRAP_NUM, minWidth: 64 }} data-sort={versionSortKey(r.version) || '—'}>{r.version ? <BreakText text={r.version} /> : '—'}</td>
              <td className="right tabular" data-sort={total ?? '—'}>{n(total)}</td>
              <td className="right tabular" data-sort={r.poweredOn ?? '—'}>{n(r.poweredOn)}</td>
              <td className="right tabular" style={{ ...WRAP_NUM, minWidth: 70 }} data-sort={r.toolsRunning ?? '—'}><ToolsNum v={r.toolsRunning} unread={r.toolsUnread} /></td>
              <td className="right tabular" style={{ ...WRAP_NUM, minWidth: 70 }} data-sort={r.tools112 ?? '—'}><ToolsNum v={r.tools112} unread={r.toolsUnread} /></td>
              <td className="right tabular" data-sort={r.detailed ?? '—'}><b>{n(r.detailed)}</b></td>
              <td className="right tabular" data-sort={r.detailed != null && readableOf(r) ? r.detailed / readableOf(r) : '—'}>{pct(r.detailed, readableOf(r))}</td>
              <td className="right tabular" data-sort={r.vapp ?? '—'}>{n(r.vapp)}</td>
              <td className="right tabular" style={{ ...WRAP_NUM, minWidth: 110 }} data-sort={r.cfgRead ? r.managed : '—'}><ManagedNum managed={r.managed} cfgRead={r.cfgRead} total={readableOf(r)} /></td>
              <td style={{ ...WRAP_CELL, minWidth: 100, fontSize: 12, color: s.tone === 'amber' ? 'var(--amber)' : undefined }} className={s.tone === 'muted' ? 'muted' : ''}>{s.text}</td>
            </tr>
          );
        })}
      </tbody>
    </STable>
  );
}

/** Tools 가 보고한 OS 종류 · 버전(보고 그대로) — 게스트가 보낸 글자를 바꾸지 않고 묶은 표본 */
export function SampleTable({ samples, all }) {
  const rows = objRows(samples);
  return (
    <STable className="v3-table" minWidth={SAMPLE_TABLE_MIN} limit={all ? 0 : SAMPLE_VIEW} style={{ marginBottom: 12 }}>
      <thead><tr>
        <th>보고된 이름</th><th>배포판 ·<br />계열</th><th>버전</th><th>아키텍처</th><th className="right">VM</th><th className="right">켜짐</th><th className="right">vCenter</th>
        <th data-nosort style={WRAP_HEAD}>vCenter 설정값(상위)</th><th data-nosort style={WRAP_HEAD}>커널 · 빌드(상위)</th>
      </tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.prettyName}-${r.distroVersion}-${r.architecture}-${r.bitness}-${i}`}>
            <td style={{ ...WRAP_CELL, minWidth: 140 }}><b>{r.prettyName || '—'}</b>{r.appliance ? <span className="badge gray" style={{ marginLeft: 6 }} title="OVF 제품 정보가 있는 VM">어플라이언스 {n(r.appliance)}</span> : null}{r.managed ? <span className="badge gray" style={{ marginLeft: 6 }} title="vSphere 확장이 관리하는 VM(복제본 · vCLS 등)">확장 관리 {n(r.managed)}</span> : null}</td>
            <td style={{ ...WRAP_CELL, minWidth: 110 }} data-sort={distroFamilySortKey(r)}>{distroFamilyLines(r).map((t, k) => k === 0 ? <div key={k}>{t}</div> : <div key={k} className="muted" style={{ fontSize: 11.5 }}>{t}</div>)}</td>
            <td className="tabular" style={{ ...WRAP_NUM, minWidth: 86 }} data-sort={versionSortKey(r.distroVersion)}>{r.distroVersion ? <BreakText text={r.distroVersion} /> : '—'}</td>
            <td className="muted" style={{ ...WRAP_CELL, minWidth: 72 }} data-sort={archText(r)}>{archLines(r).map((t, k) => <div key={k}>{t}</div>)}</td>
            <td className="right tabular" data-sort={r.count}>{n(r.count)}</td>
            <td className="right tabular" data-sort={r.poweredOn}>{n(r.poweredOn)}</td>
            <td className="right tabular" data-sort={r.vcenters}>{n(r.vcenters)}</td>
            <td style={{ ...WRAP_CELL, fontSize: 12, minWidth: 130 }} className="muted">{topText(r.configOs, 3, r.configOsOmitted)}</td>
            <td style={{ ...WRAP_NUM, fontSize: 11.5, minWidth: 120, fontFamily: 'monospace' }} className="muted tabular"><BreakText text={topText(r.kernels, 2, r.kernelsOmitted)} max={BREAK_MAX_MONO} mono />{(r.buildNumber || []).length ? <div>빌드 <BreakText text={topText(r.buildNumber, 2, r.buildNumberOmitted)} max={BREAK_MAX_MONO} mono /></div> : null}</td>
          </tr>
        ))}
      </tbody>
    </STable>
  );
}

/** 어플라이언스 제품 정보(OVF 배포) */
export function ApplianceTable({ data }) {
  const list = objRows(data?.appliances);
  if (!list.length) return null;
  return (
    <>
      <div style={{ fontSize: 12.5, fontWeight: 700, margin: '6px 0' }}>
        어플라이언스 제품 정보(OVF 배포) <span className="muted" style={{ fontWeight: 500 }}>{n(list.length)}가지{data.appliancesOmitted ? ` · 상한으로 ${n(data.appliancesOmitted)}가지 생략(파일에도 없음)` : ''}</span>
      </div>
      <STable className="v3-table" minWidth={APPLIANCE_TABLE_MIN} style={{ marginBottom: 12 }}>
        <thead><tr><th>제품</th><th>제조사</th><th>판</th><th className="right">VM</th><th data-nosort style={WRAP_HEAD}>Tools 보고 OS</th></tr></thead>
        <tbody>
          {list.map((r, i) => (
            <tr key={`${r.name}-${r.version}-${i}`}>
              <td style={{ ...WRAP_CELL, minWidth: 160 }}><b>{r.name || '—'}</b></td>
              <td style={{ ...WRAP_CELL, minWidth: 110 }}>{r.vendor || '—'}</td>
              <td className="tabular" style={{ ...WRAP_NUM, minWidth: 70 }} data-sort={versionSortKey(r.version)}>{r.version ? <BreakText text={r.version} /> : '—'}</td>
              <td className="right tabular" data-sort={r.count}>{n(r.count)}</td>
              <td className="muted" style={{ ...WRAP_CELL, fontSize: 12, minWidth: 200 }}>{applianceOsText(r)}</td>
            </tr>
          ))}
        </tbody>
      </STable>
    </>
  );
}
