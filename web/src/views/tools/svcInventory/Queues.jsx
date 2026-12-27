/**
 * 서비스 인벤토리 — 운영 큐(미지정 출처별 묶음 · 매핑 안 된 값 · 검토)와 소속 규칙(v2.887).
 * 묶음 단위로 연결하면 같은 출처의 서버가 앞으로도 자동으로 들어온다(폴더 규칙·스캔 라벨·별칭). 서비스는 사람이 만든다.
 * v3.101(메뉴 단순화 — docs/design/svc-inventory-simplify · A안): 세 탭(미지정 · 매핑 안 된 값 · 검토)을 '정리할 것' 한 보기(TodoView)로 합쳤다 —
 *   큐는 **한 번만** 읽어 절마다 나눠 준다(예전처럼 탭마다 따로 읽으면 한 화면에서 세 번 묻는다). 0건인 종류는 맨 아래 한 줄로 접는다.
 *   소속 규칙(RulesView)은 설정 화면(Settings.jsx)으로 옮겼고 전역 태그 카테고리는 설정의 따로 된 절이다.
 * v3.117(시안 충실 — A_Todo): 절 모양 · 문구를 시안대로(머리 줄 = 굵은 제목 + 건수 + 흐린 설명 · 표 = 출처 | 대수 | 예 | 연결할 서비스).
 *   순서는 시안의 '사람이 고를 것 → 정리하면 끝나는 것'(미지정 · 매핑 안 된 값 · 드리프트 · 태그 모호 · 규칙 겹침 → 불필요한 고정 · 법인 바뀜 · 없는 서비스 고정 · 유령 키 · 옛 키 고정).
 *   0건 묶음은 접힌 details 한 줄('0건인 묶음 N개 — …')이고 펼치면 뜻 한 줄과 '0건'. 맨 아래는 소속 규칙으로 가는 안내 카드.
 *   시안이 그린 세 절(미지정 · 드리프트 · 불필요한 고정) 밖의 카드는 시안 주석대로 예전 문구 · 버튼을 그대로 옮기고 모양만 같은 절로 맞췄다.
 */
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, postJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import Select from '../../../components/Select.jsx';
import { Loading, ErrorBox } from '../../../components/ui.jsx';
import { MoreMenu } from './parts.jsx';
import { GROUP_TITLE, groupActions, opErrorText, keyText, isMaskedKey, MASKED_KEY_TITLE, UNCHECKED_BY, uncheckedText, emptyKindsOf, EMPTY_KIND_MEANING, svcInvHashOf, memberSrcText, monthDayText } from '../svcInventoryText.js';

const svcLabel = (s) => `${s.path ? `${s.path}\\` : ''}${s.name}`;
const locale = (v) => { const n = Number(v); return Number.isFinite(n) ? n.toLocaleString() : '—'; };
/** 미지정 '예' 칸에 보이는 이름 수(시안 'sbx-01 · sbx-02 · sbx-07 …'). */
export const TODO_EXAMPLE_N = 3;

function useQueues(corp, reloadKey, nocorp = false) {
  const [q, setQ] = useState(null); const [err, setErr] = useState(null); const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current; setErr(null); setQ(null);
    // nocorp = 트리 '(법인 미지정)' — 법인 귀속 없는 항목만(6차 6: 빈 corp 는 '조건 없음' 이라 전 법인 큐가 나왔다)
    fetchJson('/tools/svc-inventory/queues', nocorp ? { nocorp: '1' } : corp ? { corp } : {}).then((r) => { if (my === seq.current) setQ(r); }).catch((e) => { if (my === seq.current) setErr(e); });
  }, [corp, reloadKey, nocorp]);
  return { q, err };
}

/** 정리할 것의 절 하나(시안 A_Todo — 머리 줄: 굵은 제목 · 건수(amber/red/기본) · 흐린 설명 · 끝에 단추). flat = 표 없이 머리 줄만(불필요한 고정). */
function QSec({ title, count, tone = '', desc, action, flat = false, children }) {
  return (
    <section className="svi-q" aria-label={title}>
      <div className={`svi-q-h${flat ? ' flat' : ''}`}>
        <b>{title}</b>
        {count != null ? <span className={`svi-q-n${tone ? ` ${tone}` : ''}`}>{count}</span> : null}
        {desc ? <span className="svi-q-d">{desc}</span> : null}
        {action || null}
      </div>
      {children}
    </section>
  );
}
const ReadOnly = () => <span className="svi-q-ex">조회 전용</span>;

/**
 * '정리할 것'(v3.101 · v3.117 시안 A_Todo) — 큐를 한 번 읽어 건수가 있는 묶음만 절로 펼치고, 0건 묶음은 맨 아래 접힌 한 줄로.
 * all = 전체 법인 보기 — 행마다 법인 이름을 아래 줄에(제안 7).
 */
export function TodoView({ corp, nocorp = false, reloadKey, servicesOf, svcName, writableOf, op, busy, onPinGroup, corpName, canFleet = false, docked = false }) {
  const { q, err } = useQueues(corp, reloadKey, nocorp);
  if (err) return <section className="svi-q" style={{ padding: 12 }}><ErrorBox error={err} /></section>;
  if (!q) return <section className="svi-q"><Loading /></section>;
  const empty = emptyKindsOf(q);
  // 서비스 판이 옆에 붙으면(docked — 1440 · 사이드바 펼침에서 절 폭 722px) 넓은 표의 최소 폭을 줄인다 — 760 이면 '연결' 단추가 가로 스크롤 뒤로 숨었다(v3.117 반증 7)
  const p = { q, svcName, writableOf, op, busy, corpName, all: !corp && !nocorp, tw: docked ? 680 : 760 };
  // 규칙 안내 카드의 예 — 미지정 묶음 중 첫 vCenter 폴더(시안 '예: /Sandbox 폴더 전체를 한 서비스로'). 없으면 예를 빼고 안내만.
  const ex = (q.unassigned || []).find((g) => g.kind === 'folder' && g.value && g.value !== '/');
  return (
    <div className="svi-qs">
      {(q.unassigned || []).length ? <UnassignedView {...p} servicesOf={servicesOf} onPinGroup={onPinGroup} /> : null}
      {(q.unmapped || []).length ? <UnmappedView {...p} servicesOf={servicesOf} /> : null}
      {(q.drift || []).length ? <DriftView {...p} /> : null}
      <TagAmbiguousCard {...p} />
      <RuleOverlapCard {...p} />
      <RedundantCard {...p} />
      {q.mismatch?.length ? <MismatchCard {...p} /> : null}
      {q.dangling?.length ? <DanglingCard {...p} /> : null}
      <GhostCard {...p} />
      <AliasPinsCard {...p} />
      {q.orphaned ? <div className="svi-q-note">등록 해제된 vCenter 의 고정 {locale(q.orphaned)}건 — 유령 정리로는 지울 수 없고, {canFleet ? <a href={svcInvHashOf('settings', 'maint')}>설정 › 유지 관리</a> : '설정 › 유지 관리'}의 ‘법인 항목 정리’ 로 지웁니다(전체 범위 관리자).</div> : null}
      {empty.length ? (
        <details className="svi-q-zero">
          <summary>0건인 묶음 {empty.length}개 — {empty.join(' · ')}</summary>
          <div>{empty.map((k) => <div key={k}>{k} — {EMPTY_KIND_MEANING[k] || ''} · 0건</div>)}</div>
        </details>
      ) : null}
      {nocorp ? null : (
        <div className="svi-q-rule">
          <span>규칙으로 한꺼번에 해결하는 편이 나으면{ex ? <> — 예: <span className="svi-q-mono">{ex.value}</span> 폴더 전체를 한 서비스로</> : null}</span>
          <a href={svcInvHashOf('settings', 'rules', corp || ex?.corp || '')}>설정 › 소속 규칙에서 폴더 규칙 만들기 →</a>
        </div>
      )}
    </div>
  );
}

/** 출처 칸 — vCenter 폴더는 경로를 고정폭 글꼴로(시안 'vCenter 폴더 /Sandbox'). 그 밖은 예전 묶음 제목 그대로. */
function groupTitle(g) {
  if (g.kind === 'folder' && g.value && g.value !== '/') return <>vCenter 폴더 <span className="svi-q-path">{g.value}</span></>;
  return (GROUP_TITLE[g.kind] || (() => g.kind))(g);
}
const groupTitleText = (g) => (g.kind === 'folder' && g.value && g.value !== '/' ? `vCenter 폴더 ${g.value}` : (GROUP_TITLE[g.kind] || (() => g.kind))(g));

/** 미지정 — 출처별 묶음(시안 A_Todo 첫 절 · q = 큐 응답 — TodoView 가 한 번 읽어 넘긴다). */
function UnassignedView({ q, servicesOf, writableOf, op, busy, onPinGroup, corpName, all, tw = 760 }) {
  const [pick, setPick] = useState({});
  const list = q.unassigned || [];
  const total = list.reduce((a, g) => a + (Number(g.n) || 0), 0);
  return (
    <QSec title="미지정 — 출처별 묶음" count={`${locale(total)}대 · ${locale(list.length)}묶음`} tone="amber" desc="묶음 단위로 서비스에 연결하면 같은 출처의 서버가 앞으로도 자동으로 들어옵니다">
      <STable className="svi-t" minWidth={tw}>
        <thead><tr><th>출처</th><th>대수</th><th>예</th><th className="svi-act" data-nosort>연결할 서비스</th></tr></thead>
        <tbody>{list.map((g) => {
          const a = groupActions(g);
          const can = !!g.corp && writableOf(g.corp);
          const svcs = g.corp ? servicesOf(g.corp) : [];
          const sel = pick[g.key] || '';
          const names = (g.names || []).slice(0, TODO_EXAMPLE_N).map((x) => x.name);
          const more = (g.names || []).length > TODO_EXAMPLE_N || Number(g.namesOmitted) > 0;
          const un = Object.entries(g.uncheckedBy || {});
          const sub = [all ? (g.corp ? corpName(g.corp) : '법인 미지정') : '', g.vm && g.bm ? `VM ${locale(g.vm)} · 베어메탈 ${locale(g.bm)}` : ''].filter(Boolean).join(' · ');
          return (
            <tr key={g.key}>
              <td data-sort={groupTitleText(g)} style={{ overflowWrap: 'anywhere' }}>{groupTitle(g)}
                {sub || un.length ? (
                  <div className="svi-sub">{sub}
                    {/* 반증 N7: 무엇을 확인하지 못했는지 원인별로(태그 · vCenter 폴더 경로 · 물리서버 폴더 · 스캔 대역) */}
                    {un.map(([by, n], i) => <span key={by} className="svi-amber" title={uncheckedText(by)}>{sub || i ? ' · ' : ''}{UNCHECKED_BY[by] || '입력'} 확인 안 됨 {locale(n)}</span>)}
                  </div>
                ) : null}
              </td>
              <td data-sort={g.n}>{locale(g.n)}</td>
              <td className="svi-q-ex">{names.join(' · ')}{more ? ' …' : ''}</td>
              <td className="svi-act">{a.none ? <span className="svi-q-ex">통합 서버 인벤토리에서 법인을 먼저 정합니다</span>
                : !can ? <ReadOnly />
                  : a.pinOnly ? <button type="button" className="svi-q-btn" disabled={busy} onClick={() => onPinGroup(g)}>한 대씩 고정</button>
                    : (
                      <div className="svi-q-acts">
                        <Select className="svi-q-sel" value={sel} onChange={(e) => setPick((p) => ({ ...p, [g.key]: e.target.value }))} aria-label="연결할 서비스">
                          <option value="">서비스 고르기</option>
                          {svcs.map((s) => <option key={s.id} value={s.id}>{svcLabel(s)}</option>)}
                        </Select>
                        <button type="button" className="svi-q-btn primary" disabled={busy || !sel} onClick={() => {
                          const s = svcs.find((x) => x.id === sel);
                          if (a.op === 'rule.add') op({ op: 'rule.add', corp: g.corp, prefix: g.value, serviceId: sel }, `폴더 규칙 ‘${g.value}’ → ‘${s?.name}’ 을 만들었습니다(${g.n}대 · 앞으로 이 폴더의 VM 은 자동 소속).`);
                          else if (a.op === 'alias.add') op({ op: 'alias.add', corp: g.corp, kind: a.aliasKind, value: g.value, serviceId: sel }, `${a.aliasKind === 'scan' ? '스캔 라벨' : '태그'} 별칭 ‘${g.value}’ → ‘${s?.name}’ 을 만들었습니다.`);
                          else if (a.op === 'scan.label') op({ op: 'scan.label', corp: g.corp, entryId: g.value, label: s?.name || '' }, `스캔 엔트리 라벨을 ‘${s?.name}’ 으로 정했습니다(다음 조회부터 이 엔트리의 서버가 자동 소속).`);
                        }}>{a.link}</button>
                      </div>
                    )}</td>
            </tr>
          );
        })}</tbody>
      </STable>
    </QSec>
  );
}

/** 매핑 안 된 값 — 규칙 값은 있는데 서비스가 없는 것(스캔 라벨·태그 값). 문구 · 단추는 예전 그대로(시안 주석). */
function UnmappedView({ q, servicesOf, writableOf, op, busy, corpName, tw = 760 }) {
  const [pick, setPick] = useState({});
  const list = q.unmapped || [];
  return (
    <QSec title="매핑 안 된 값" count={`${locale(list.length)}건`} desc="서비스는 자동으로 만들지 않습니다 — 만들거나 기존 서비스에 연결합니다">
      <STable className="svi-t" minWidth={tw}>
        <thead><tr><th>출처</th><th>값</th><th>법인</th><th>대수</th><th className="svi-act" data-nosort>조치</th></tr></thead>
        <tbody>{list.map((x) => {
          const k = `${x.corp}|${x.kind}|${x.value}`; const can = writableOf(x.corp); const svcs = servicesOf(x.corp);
          return (
            <tr key={k}>
              <td>{x.kind === 'scan' ? '스캔 엔트리 라벨' : '태그 값'}</td><td className="svi-q-mono"><b>{x.value}</b></td>
              <td>{corpName(x.corp)}</td><td data-sort={x.n}>{locale(x.n)}</td>
              <td className="svi-act">{can ? (
                <div className="svi-q-acts">
                  <button type="button" className="svi-q-btn" disabled={busy} onClick={() => op({ op: 'service.createLinked', corp: x.corp, kind: x.kind, value: x.value, name: x.value }, `서비스 ‘${x.value}’ 을 만들고 연결했습니다.`)}>서비스로 만들기</button>
                  <Select className="svi-q-sel" value={pick[k] || ''} onChange={(e) => setPick((p) => ({ ...p, [k]: e.target.value }))} aria-label="기존 서비스">
                    <option value="">기존 서비스에 연결…</option>
                    {svcs.map((s) => <option key={s.id} value={s.id}>{svcLabel(s)}</option>)}
                  </Select>
                  <button type="button" className="svi-q-btn primary" disabled={busy || !pick[k]} onClick={() => op({ op: 'alias.add', corp: x.corp, kind: x.kind, value: x.value, serviceId: pick[k] }, `별칭 ‘${x.value}’ 을 연결했습니다.`)}>연결</button>
                </div>) : <ReadOnly />}</td>
            </tr>
          );
        })}</tbody>
      </STable>
    </QSec>
  );
}

/** 드리프트 — 고정과 자동 판정이 다름(시안 A_Todo 둘째 절 · 구성원 아래 줄 'VM · 고정 12/15'). */
function DriftView({ q, svcName, writableOf, op, busy, corpName, all, tw = 760 }) {
  const n = q.driftN ?? q.drift.length;
  return (
    <QSec title="드리프트 — 고정과 자동 판정이 다름" count={`${locale(n)}건`} tone="red"
      desc={`어느 쪽도 조용히 이기지 않습니다 — 고릅니다${n > q.drift.length ? ` · 앞 ${locale(q.drift.length)}건만(처리하면 다음 건이 올라옵니다)` : ''}`}>
      <STable className="svi-t" minWidth={tw}>
        <thead><tr><th>구성원</th><th>고정한 서비스</th><th>자동 판정</th><th className="svi-act" data-nosort>고르기</th></tr></thead>
        <tbody>{q.drift.map((x) => {
          const md = monthDayText(x.pin?.at);
          const autoNone = !x.auto?.serviceId || x.auto?.src === 'none';
          return (
            <tr key={x.key}>
              <td data-sort={x.name} title={isMaskedKey(x.key) ? MASKED_KEY_TITLE : x.key}><b>{x.name}</b>
                <div className="svi-sub">{[all ? corpName(x.corp) : '', x.kind === 'vm' ? 'VM' : '베어메탈', md ? `고정 ${md}` : '고정'].filter(Boolean).join(' · ')}</div></td>
              <td title={x.pin?.by ? `고정한 사람: ${x.pin.by}` : undefined}>{svcName(x.pin?.serviceId)}</td>
              <td>{autoNone ? '미지정' : <>{svcName(x.auto.serviceId)} <span className="svi-q-ex">({memberSrcText({ src: x.auto.src, via: x.auto.via })})</span></>}
                {/* 바뀜 표지(제안 9 — 예전 문구 그대로) */}
                {x.changed?.legacy ? <div><span className="svi-amber svi-q-ex" title="업그레이드 전에 ‘고정 유지’ 한 항목입니다 — 그때의 자동 판정을 기록하지 않아 바뀌었는지 모릅니다. 한 번 다시 고르면 이후에는 같은 드리프트를 묻지 않습니다">다시 확인</span></div>
                  : x.changed ? <div><span className="svi-amber svi-q-ex" title={`‘고정 유지’ 를 누른 뒤 자동 판정이 바뀌었습니다(${x.changed.reviewedAuto ? svcName(x.changed.reviewedAuto) : '자동 판정 없음'} → ${svcName(x.auto.serviceId)}) — 다시 고릅니다`}>바뀜</span></div> : null}</td>
              <td className="svi-act">{writableOf(x.corp) ? (
                <div className="svi-q-acts">
                  <button type="button" className="svi-q-btn" disabled={busy} onClick={() => op({ op: 'pins.clear', corp: x.corp, keys: [x.key] }, '고정을 지웠습니다 — 자동 판정으로 돌아갑니다.')}>자동으로 되돌리기</button>
                  <button type="button" className="svi-q-btn" disabled={busy} onClick={() => op({ op: 'pins.review', corp: x.corp, keys: [x.key], expectAuto: { [x.key]: x.auto.serviceId ?? null } }, '고정을 유지합니다 — 자동 판정이 지금과 같으면 다시 묻지 않습니다(다른 서비스로 바뀌면 다시 묻습니다).')}>고정 유지</button>
                </div>) : <ReadOnly />}</td>
            </tr>
          );
        })}</tbody>
      </STable>
    </QSec>
  );
}

/** 유령 키(고정이 가리키는 서버가 없음 · 판정 보류 포함) — 법인별 유령 개수는 서버가 따로 준다(행은 앞 500건만 — 6차 8). */
function GhostCard({ q, writableOf, op, busy, corpName }) {
  const ghostsBy = new Map(Object.entries(q.ghostsByCorp || {}));
  if (!q.ghostsByCorp) for (const g of q.ghosts || []) ghostsBy.set(g.corp, (ghostsBy.get(g.corp) || 0) + 1);
  const ghostsN = q.ghostsN ?? (q.ghosts || []).length;
  const heldN = q.ghostsHeldN ?? (q.ghostsHeld || []).length;
  const shownN = (q.ghosts || []).length + (q.ghostsHeld || []).length;
  if (!ghostsN && !heldN) return null;
  return (
    <QSec title="유령 키(고정이 가리키는 서버가 없음)" count={`${locale(ghostsN)}건`}
      desc={heldN ? `판정 보류 ${locale(heldN)}건(아직 수집 전이거나 읽지 못한 법인·베어메탈 출처·VM 식별 키 — 유령으로 보지 않습니다)` : ''}>
      <STable className="svi-t" minWidth={680} limit={100}>
        <thead><tr><th>키</th><th>법인</th><th>고정된 서비스</th><th>고정한 사람 · 시각</th><th className="svi-act">상태</th></tr></thead>
        <tbody>
          {(q.ghosts || []).map((g) => <tr key={`${g.key}|${g.corp}`}><td className="svi-q-mono" style={{ fontSize: 12, wordBreak: 'break-all' }} title={isMaskedKey(g.key) ? MASKED_KEY_TITLE : undefined}>{keyText(g.key)}</td><td>{corpName(g.corp)}</td><td>{g.serviceName || '?'}</td><td>{g.by || '?'}{g.at ? ` · ${new Date(g.at).toLocaleDateString()}` : ''}</td><td className="svi-act"><span className="svi-amber">정리 대상</span></td></tr>)}
          {(q.ghostsHeld || []).map((g) => (
            <tr key={`${g.key}|${g.corp}`}>
              <td className="svi-q-mono" style={{ fontSize: 12, wordBreak: 'break-all', opacity: 0.7 }} title={isMaskedKey(g.key) ? MASKED_KEY_TITLE : undefined}>{keyText(g.key)}</td><td>{corpName(g.corp)}</td><td>{g.serviceName || '?'}</td><td>{g.by || '?'}{g.at ? ` · ${new Date(g.at).toLocaleDateString()}` : ''}</td>
              <td className="svi-act"><span className="svi-q-ex" title={HELD_TEXT[g.held] || ''}>판정 보류</span>
                <div className="svi-sub">{HELD_SHORT[g.held] || g.held}{g.heldSince ? ` · ${new Date(g.heldSince).toLocaleString()} 부터` : ''}</div>
                {/* 보류는 일괄 정리에서 빠진다 — 필요 없는 고정은 한 건씩 직접 지운다(6차 반증 F5: 예전에는 문구만 있고 버튼이 없었다) */}
                {writableOf(g.corp) ? <button type="button" className="svi-q-btn" style={{ marginTop: 4 }} disabled={busy} title="이 고정 한 건만 지웁니다(보류 사유와 무관하게 — 서버가 정말 없어진 것을 알 때)" onClick={() => op({ op: 'pins.clear', corp: g.corp, keys: [g.key], onlyIfUnused: true }, '보류 중이던 고정 한 건을 지웠습니다.')}>고정 지우기</button> : null}</td>
            </tr>))}
        </tbody>
      </STable>
      {ghostsN + heldN > shownN ? <div className="svi-foot">유령·보류 각각 앞 {Math.max((q.ghosts || []).length, (q.ghostsHeld || []).length)}건까지만 실었습니다(전체 유령 {locale(ghostsN)}건 · 보류 {locale(heldN)}건). 정리 버튼은 전체 개수 기준입니다.</div> : null}
      {heldN ? (
        <div className="svi-foot">
          ‘부터’ 시각은 보류가 실제로 시작된 때가 아니라 이 포탈이 보류 상태를 처음 확인한 때입니다(검토 화면을 연 시각 기준 · 재시작하면 다시 셉니다). 오래 보류돼 있으면 아래 원인을 먼저 고치십시오 — 원인이 풀리면 유령인지 아닌지 다시 판정합니다.
          {q.bmBlocked && q.bmBlockedSources?.length ? (
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{q.bmBlockedSources.slice(0, 8).map((u, i) => <li key={i}>{u.reason || SOURCE_TEXT[u.source] || u.source}</li>)}</ul>
          ) : null}
        </div>
      ) : null}
      {[...ghostsBy.keys()].some((c) => writableOf(c)) ? (
        <div className="svi-foot svi-q-acts">
          {[...ghostsBy.keys()].filter((c) => writableOf(c)).map((c) => (
            <GhostPrune key={c} corp={c} n={ghostsBy.get(c)} corpName={corpName} op={op} busy={busy} />
          ))}
        </div>
      ) : null}
    </QSec>
  );
}

/**
 * 고정한 뒤 법인이 바뀐 구성원(직접 키 · 옛 키 고정 — 6차 4). 판정은 그 고정을 쓰지 않는다. 고정이 있는 법인에 쓰기 권한이 있으면 한 건씩 지운다
 * (6차 반증 2회차 R2: 보이기만 하고 지울 길이 없었다). 범위 밖 법인의 고정이면 법인·서비스를 싣지 않는다(서버가 비움 — 버튼도 없다).
 */
function MismatchCard({ q, svcName, writableOf, op, busy, corpName }) {
  const rows = q.mismatch || [];
  const members = new Set(rows.map((x) => x.key)).size;
  const total = q.mismatchN ?? rows.length;   // 8차 보강 C6: 서버는 앞 500건만 싣고 전체 수를 따로 준다
  return (
    <QSec title="고정한 뒤 법인이 바뀐 구성원" count={`${locale(members)}대${total > rows.length ? `(앞 ${locale(rows.length)}건 기준)` : ''}`}
      desc={`다른 법인 고정 ${locale(total)}건 — 그 고정은 잠든 채 남고(귀속이 돌아오면 다시 쓰입니다) 지금 법인에서는 쓰지 않습니다. 지금 법인은 따로 고정할 수 있습니다(필요 없으면 그 법인이 지웁니다)`}>
      <STable className="svi-t" minWidth={560} limit={50}>
        <thead><tr><th>구성원 · 지금 법인</th><th>고정이 있는 법인 · 서비스</th><th className="svi-act" data-nosort>조치</th></tr></thead>
        <tbody>{rows.map((x) => (
          <tr key={`${x.key}|${x.aliasKey || ''}|${x.pinCorp || ''}|${x.corp || ''}`}>
            <td data-sort={x.name}><b>{x.name}</b><div className="svi-sub">{corpName(x.corp)}{x.aliasKey ? ' · 옛 키 고정' : ''}</div></td>
            <td>{x.pinCorpHidden ? <span className="svi-q-ex" title="이 계정의 조회 범위 밖 법인입니다">범위 밖 법인</span> : <>{corpName(x.pinCorp)}<div className="svi-sub">{svcName(x.serviceId)}</div></>}</td>
            <td className="svi-act">{!x.pinCorpHidden && x.pinCorp && writableOf(x.pinCorp)
              ? <button type="button" className="svi-q-btn" disabled={busy} title="그 법인에 남은 이 고정만 지웁니다(구성원의 지금 소속은 바뀌지 않습니다)" onClick={() => op({ op: 'pins.clear', corp: x.pinCorp, keys: [x.aliasKey || x.key], onlyIfUnused: true }, `${x.name}: ${corpName(x.pinCorp)} 에 남은 고정을 지웠습니다.`)}>고정 지우기</button>
              : <span className="svi-q-ex">{x.pinCorpHidden ? '—' : '조회 전용'}</span>}</td>
          </tr>
        ))}</tbody>
      </STable>
    </QSec>
  );
}

/**
 * 없는 서비스를 가리키는 고정(7차 반증 5) — 서비스를 지우는 동안 끼어든 고정 지정 등. 판정은 이미 자동으로 돌아가 있으므로 지워도 소속은 바뀌지 않는다
 * (서버가 onlyIfUnused 로 한 번 더 막는다).
 */
function DanglingCard({ q, writableOf, op, busy, corpName }) {
  const rows = q.dangling || [];
  return (
    <QSec title="없는 서비스를 가리키는 고정" count={`${locale(rows.length)}건`} desc="그 서비스가 지워져 고정이 쓰이지 않습니다(자동 판정을 씁니다). 필요 없으면 지웁니다">
      <STable className="svi-t" minWidth={480} limit={50}>
        <thead><tr><th>구성원 · 법인</th><th>가리키던 서비스 id</th><th className="svi-act" data-nosort>조치</th></tr></thead>
        <tbody>{rows.map((x) => (
          <tr key={`${x.key}|${x.aliasKey || ''}|${x.pinCorp || ''}|${x.corp || ''}`}>
            <td data-sort={x.name}><b>{x.name}</b><div className="svi-sub">{corpName(x.corp)}{x.aliasKey ? ' · 옛 키 고정' : ''}</div></td>
            <td className="svi-q-mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>{x.serviceId || '—'}</td>
            <td className="svi-act">{writableOf(x.corp) ? <button type="button" className="svi-q-btn" disabled={busy} onClick={() => op({ op: 'pins.clear', corp: x.corp, keys: [x.aliasKey || x.key], onlyIfUnused: true }, `${x.name}: 없는 서비스를 가리키던 고정을 지웠습니다.`)}>고정 지우기</button> : <ReadOnly />}</td>
          </tr>
        ))}</tbody>
      </STable>
    </QSec>
  );
}

const HELD_SHORT = { 'corp-unread': '법인 vCenter 를 지금 못 읽음', 'bm-source-unread': '베어메탈 출처를 못 읽음', 'bm-collector-listed': '수집 서버가 보고 중 — 분류 목록에서만 빠짐', 'uuid-unread': 'VM 식별 키(instanceUuid)를 못 읽음',
  'snapshot-initial': '포탈 기동 직후 — 첫 수집 전', 'corp-pending': '법인 vCenter 첫 수집 대기', 'corp-disabled': '법인 vCenter 수집 꺼짐', 'corp-no-vms': '법인 VM 이 한 대도 없음',
  'uuid-partial': '일부 VM 의 식별 키(instanceUuid)를 못 읽음', 'hyperv-unread': 'Hyper-V 를 지금 못 읽음' };
const HELD_TEXT = {
  'hyperv-unread': '이 VM 이 속한 Hyper-V 등록을 지금 읽지 못했습니다(수집 실패 · 일부 호스트만 읽음 · 낡은 값 · 수집 끔) — VM 이 정말 없어졌는지 모릅니다. 온전히 읽히면 판정합니다',
  'snapshot-initial': '포탈이 막 기동해 아직 어느 vCenter 도 수집하지 않았습니다 — 첫 수집이 끝나면 판정합니다',
  'corp-pending': '이 법인 vCenter 를 아직 한 번도 수집하지 않았습니다(기동 직후·사이트 에이전트 수집 대기) — 수집되면 판정합니다',
  'corp-disabled': '이 법인 vCenter 수집이 꺼져 있어 이 키의 서버가 정말 없는지 모릅니다 — 수집을 켜면 판정합니다(필요 없는 고정이면 행의 ‘고정 지우기’ 로 한 건씩 지웁니다)',
  'uuid-partial': '이 법인에서 instanceUuid 를 못 읽은 VM 이 있습니다(접근 불가 VM 등) — 이 고정이 그 VM 의 것일 수 있어 지우지 않습니다. 다시 읽히면 판정합니다(필요 없는 고정이면 한 건씩 지웁니다)',
  'corp-no-vms': '이 법인에서 VM 을 한 대도 받지 못했습니다 — VM 이 정말 모두 없어졌는지, 아직 못 받았는지 구분할 수 없어 VM 고정을 지우지 않습니다',
  'corp-unread': '그 법인 vCenter 를 지금 읽지 못해 이 키의 VM 이 정말 없는지 모릅니다 — 다시 읽히면 판정합니다',
  'bm-source-unread': 'iDRAC 등록부·OME·수집 서버·엣지 중 읽지 못한 출처가 있어 이 베어메탈이 정말 없는지 모릅니다 — 어느 출처에 있는지 알 수 없어 법인을 가리지 않고 보류합니다',
  'uuid-unread': '이 법인 vCenter 에서 VM 의 instanceUuid 를 하나도 읽지 못했습니다(REST 폴백 수집 등) — 이 키의 VM 이 정말 없는지 모릅니다. 다시 읽히면 판정합니다',
  'bm-collector-listed': '수집 서버가 지금도 이 서버를 보고하지만 전력을 못 읽었거나 보고가 오래돼 서버 목록(분류)에서 빠졌습니다 — 없어진 것이 아니라 일괄 정리하지 않습니다. 수집 서버가 마지막으로 성공한 뒤 보류 시한(설정값)이 지나면 이 보류도 끝납니다(필요 없는 고정이면 행의 ‘고정 지우기’ 로 한 건씩 지웁니다)',
};
const SOURCE_TEXT = { 'idrac-registry': 'iDRAC 등록부를 읽지 못함', ome: 'OME 장비 목록을 아직 받지 못함', 'collector-registry': '수집 서버 등록부를 읽지 못함', collector: '수집 서버 목록을 아직 받지 못함', edge: '엣지 보고를 받지 못함', snapshot: '인벤토리 스냅샷 없음', 'fleet-keys': '베어메탈 출처 목록을 만들지 못함' };

/** 유령 정리 — 먼저 개수를 묻고(dry) 확인한 개수만 지운다(5차 R11: 예전에는 미리보기 없이 즉시 삭제 · expect 가 다르면 서버 409). */
function GhostPrune({ corp, n, corpName, op, busy }) {
  const [ask, setAsk] = useState(null);   // { keys } | null
  const [err, setErr] = useState('');
  const cur = useRef(0);
  if (ask) {
    return (
      <span className="svi-q-acts" style={{ padding: '4px 8px', border: '1px solid var(--svi-amber)', borderRadius: 6 }}>
        <span style={{ fontSize: 12 }}>{corpName(corp)} 유령 고정 <b>{ask.keys.length}</b>건을 지웁니다(판정 보류는 남깁니다){ask.held ? ` · 보류 ${ask.held}건 제외` : ''}{ask.total > ask.keys.length ? ` · 전체 ${ask.total}건 중 앞 ${ask.keys.length}건 — 지운 뒤 다시 누르면 다음 묶음` : ''}.</span>
        {/* 미리 본 키를 그대로 보낸다 — 서버는 그 키 ∩ 지금 유령만 지운다(3차 반증 3: 개수만 보내면 확인창에 없던 키가 끼어 지워졌다) */}
        <button type="button" className="svi-q-btn primary" disabled={busy || !ask.keys.length} onClick={async () => { const r = await op({ op: 'ghosts.prune', corp, keys: ask.keys }, `${corpName(corp)} 의 유령 고정을 정리했습니다(미리 본 ${ask.keys.length}건 중 지금도 유령인 것만).`); if (r) setAsk(null); }}>지우기</button>
        <button type="button" className="svi-q-btn" onClick={() => setAsk(null)}>취소</button>
      </span>
    );
  }
  return (
    <span className="svi-q-acts">
      <button type="button" className="svi-q-btn" disabled={busy} onClick={async () => {
        const my = ++cur.current; setErr('');
        try {
          const r = await postJson('/tools/svc-inventory/op', { op: 'ghosts.prune', corp, dry: true });
          if (my !== cur.current) return;
          if (!r || r.ok === false) throw new Error(r?.reason || '개수를 확인하지 못했습니다.');
          setAsk({ keys: r.result?.keys || [], held: r.result?.held || 0, total: r.result?.total || 0 });
        } catch (e) { if (my === cur.current) setErr(opErrorText(e)); }
      }}>{corpName(corp)} 유령 {n}건 정리…</button>
      {err ? <span style={{ color: 'var(--red)', fontSize: 12 }}>{err}</span> : null}
    </span>
  );
}

/**
 * 태그가 둘 이상의 서비스에 걸린 구성원(5차 M5·R14) — 서버는 정렬 첫 값으로 정했지만 조용히 이기지 않게 여기에 올린다.
 * '이대로 고정' 은 지금 판정을 사람이 확인한 것으로 남긴다(고정하면 이 목록에서 빠진다). 다른 서비스면 '한 대씩 고정' 으로.
 */
function TagAmbiguousCard({ q, svcName, writableOf, op, busy, corpName }) {
  const items = q.tagAmbiguous?.items || [];
  const n = q.tagAmbiguous?.n || 0;
  if (!n) return null;
  return (
    <QSec title="태그가 둘 이상의 서비스에 걸림" count={`${locale(n)}대`} desc="태그 값 정렬 첫 값으로 정했습니다 — 맞으면 ‘이대로 고정’, 아니면 ‘한 대씩 고정’ 으로 고릅니다">
      <STable className="svi-t" minWidth={640}>
        <thead><tr><th>구성원 · 법인</th><th>지금 판정</th><th>태그 값</th><th className="svi-act" data-nosort>조치</th></tr></thead>
        <tbody>{items.map((x) => (
          <tr key={x.key}>
            <td data-sort={x.name}><b>{x.name}</b><div className="svi-sub">{corpName(x.corp)}</div></td>
            <td>{svcName(x.serviceId)}</td>
            <td style={{ fontSize: 12 }}>{(x.tags || []).join(', ')}</td>
            <td className="svi-act">{writableOf(x.corp) ? <button type="button" className="svi-q-btn" disabled={busy} onClick={() => op({ op: 'pins.set', corp: x.corp, keys: [x.key], serviceId: x.serviceId }, `${x.name} 을(를) ‘${svcName(x.serviceId)}’ 에 고정했습니다.`)}>이대로 고정</button> : <ReadOnly />}</td>
          </tr>
        ))}</tbody>
      </STable>
      {n > items.length ? <div className="svi-foot">앞 {locale(items.length)}대만 보입니다(전체 {locale(n)}대).</div> : null}
    </QSec>
  );
}

/**
 * 옛 키로 저장된 고정(5차 R15) — 서버 키가 한 단계 올라(VM: moref → instanceUuid · 베어메탈: fleetId → 서비스태그) 고정이 옛 키에 남아 있다.
 * 판정은 이미 그 고정을 쓰므로 소속은 그대로다. '새 키로 옮기기' 는 법인마다 한 번에(사람이 누른다 — 읽기 경로는 쓰지 않는다).
 */
function AliasPinsCard({ q, svcName, writableOf, op, busy, corpName }) {
  const items = q.aliasPins?.items || [];
  const n = q.aliasPins?.n || 0;
  if (!n) return null;
  // '새 키로 옮기기' 는 옮길 것이 있는 법인만(서버 movable — 충돌만 남은 법인에는 할 일이 없다). 옛 서버 응답이면 전체 법인.
  const corps = q.aliasPins?.movable || q.aliasPins?.corps || [...new Set(items.map((x) => x.corp))];   // 200건에서 잘리기 전 전체 법인(4차 반증 8)
  const conflicts = items.filter((x) => x.state === 'conflict').length;
  return (
    <QSec title="옛 키로 저장된 고정" count={`${locale(n)}건`}
      desc={<>서버 식별 키가 한 단계 올라(VM: moref → instanceUuid · 베어메탈: fleetId → 서비스태그) 고정이 옛 키에 남아 있습니다 — 옛 키만 있으면 소속은 그대로이고 옮기면 정리됩니다.
        새 키에도 고정이 있으면 판정은 새 키를 씁니다{conflicts ? <> — <b className="svi-amber">서비스가 다른 {conflicts}건</b>은 어느 쪽을 남길지 고르십시오(‘새 키로 옮기기’ 는 이 행을 건너뜁니다)</> : ''}.</>}>
      <STable className="svi-t" minWidth={640} limit={50}>
        <thead><tr><th>구성원 · 법인</th><th>판정에 쓰는 고정</th><th>옛 키</th><th className="svi-act" data-nosort>조치</th></tr></thead>
        <tbody>{items.map((x) => (
          <tr key={`${x.key}|${x.aliasKey}`}>
            <td data-sort={x.name}><b>{x.name}</b><div className="svi-sub">{corpName(x.corp)} · {x.kind === 'vm' ? 'VM' : '베어메탈'}</div></td>
            <td>{svcName(x.serviceId)}
              {x.state === 'conflict' ? <div className="svi-sub"><span className="svi-amber" title="새 키 고정과 옛 키 고정의 서비스가 다릅니다 — 판정은 새 키를 쓰고 있습니다">충돌 — 옛 키: {svcName(x.aliasServiceId)}</span></div>
                : x.state === 'dup' ? <div className="svi-sub"><span title="새 키에도 같은 서비스로 고정돼 있습니다 — 옛 키는 지워도 소속이 바뀌지 않습니다">중복(같은 서비스)</span></div>
                  : <div className="svi-sub">옛 키 고정을 쓰는 중</div>}</td>
            <td className="svi-q-mono" style={{ fontSize: 12, wordBreak: 'break-all' }} title={isMaskedKey(x.aliasKey) ? MASKED_KEY_TITLE : undefined}>{keyText(x.aliasKey)}</td>
            <td className="svi-act">{!writableOf(x.corp) ? <ReadOnly /> : x.state === 'conflict' ? (
              <div className="svi-q-acts">
                <button type="button" className="svi-q-btn" disabled={busy} title="새 키 고정을 남기고 옛 키 고정을 지웁니다(소속은 지금과 같습니다)" onClick={() => op({ op: 'pins.rekey', corp: x.corp, keys: [x.key], keepNew: true }, `${x.name}: 새 키 고정(‘${svcName(x.serviceId)}’)을 남기고 옛 키 고정을 지웠습니다.`)}>지금 것 유지</button>
                <button type="button" className="svi-q-btn" disabled={busy} title="옛 키의 서비스로 새 키를 고정합니다(옛 키는 정리됩니다)" onClick={() => op({ op: 'pins.set', corp: x.corp, keys: [x.key], serviceId: x.aliasServiceId }, `${x.name} 을(를) 옛 키의 서비스 ‘${svcName(x.aliasServiceId)}’ 로 고정했습니다.`)}>옛 키 서비스로</button>
              </div>
            ) : x.state === 'dup' ? (
              <button type="button" className="svi-q-btn" disabled={busy} onClick={() => op({ op: 'pins.rekey', corp: x.corp, keys: [x.key] }, `${x.name}: 중복된 옛 키 고정을 지웠습니다(소속은 그대로).`)}>옛 키 지우기</button>
            ) : <span className="svi-q-ex">아래 법인 단위로</span>}</td>
          </tr>
        ))}</tbody>
      </STable>
      {corps.some((c) => writableOf(c)) ? (
        <div className="svi-foot svi-q-acts">
          {corps.filter((c) => writableOf(c)).map((c) => (
            <button key={c} type="button" className="svi-q-btn" disabled={busy} onClick={() => op({ op: 'pins.rekey', corp: c }, `${corpName(c)} 의 옛 키 고정을 새 키로 옮겼습니다(소속은 그대로).`)}>{corpName(c)} 새 키로 옮기기</button>
          ))}
        </div>
      ) : null}
    </QSec>
  );
}

/**
 * 이름 규칙 둘 이상(다른 서비스)이 걸린 구성원(3차 반증 1) — 결과가 적용 순서에 달렸다. v2.894 에서 순서를 '등록 순' 에서 '접두·접미 > 포함 · 긴 값' 으로
 * 바꿨으므로 업그레이드 뒤 소속이 옮겨 간 구성원은 여기에 모두 있다. '이대로 고정' 은 지금 판정을 사람이 확인한 것으로 남긴다.
 */
/** 겹친 규칙 글자 — 'scan:DB' → '스캔 라벨 DB' · 'name:prefix:db' → '이름 규칙 prefix:db' · 그 밖(이름 규칙끼리 'prefix:db')은 그대로. */
const overlapText = (s) => (String(s).startsWith('scan:') ? `스캔 라벨 ${String(s).slice(5)}` : String(s).startsWith('name:') ? `이름 규칙 ${String(s).slice(5)}` : String(s));
function RuleOverlapCard({ q, svcName, writableOf, op, busy, corpName }) {
  const items = q.ruleOverlap?.items || [];
  const n = q.ruleOverlap?.n || 0;
  if (!n) return null;
  return (
    <QSec title="규칙이 겹침" count={`${locale(n)}대`} desc="다른 서비스로 가는 규칙도 걸립니다 — 이름 규칙끼리는 적용 순서(접두·접미 > 포함 · 긴 값), 물리서버 폴더 규칙은 스캔 라벨 · 이름 규칙보다 먼저입니다. 맞으면 ‘이대로 고정’, 아니면 규칙을 고치거나 ‘한 대씩 고정’">
      <STable className="svi-t" minWidth={640}>
        <thead><tr><th>구성원 · 법인</th><th>지금 판정(이긴 규칙)</th><th>함께 걸린 규칙</th><th className="svi-act" data-nosort>조치</th></tr></thead>
        <tbody>{items.map((x) => (
          <tr key={x.key}>
            <td data-sort={x.name}><b>{x.name}</b><div className="svi-sub">{corpName(x.corp)} · {x.kind === 'vm' ? 'VM' : '베어메탈'}</div></td>
            <td>{svcName(x.serviceId)}<div className="svi-sub svi-q-mono">{x.src === 'bmfolder' ? `물리서버 폴더 ${String(x.via || '').split('\\').join(' › ')}` : x.via}</div></td>
            <td className="svi-q-mono" style={{ fontSize: 12 }}>{(x.others || []).map(overlapText).join(', ')}</td>
            <td className="svi-act">{writableOf(x.corp) ? <button type="button" className="svi-q-btn" disabled={busy} onClick={() => op({ op: 'pins.set', corp: x.corp, keys: [x.key], serviceId: x.serviceId }, `${x.name} 을(를) ‘${svcName(x.serviceId)}’ 에 고정했습니다.`)}>이대로 고정</button> : <ReadOnly />}</td>
          </tr>
        ))}</tbody>
      </STable>
      {n > items.length ? <div className="svi-foot">앞 {locale(items.length)}대만 보입니다(전체 {locale(n)}대).</div> : null}
    </QSec>
  );
}

/**
 * 불필요한 고정(고정 = 자동 판정 — 시안 A_Todo 셋째 절: 표 없이 머리 줄 하나 '지워도 소속이 바뀌지 않습니다 · web-ap-0006 → 웹 포털' + [N건 지우기]).
 * 법인마다 한 번에 지운다(사람이 누른다 — 자동 정리는 하지 않는다). 키는 서버가 고른 법인 것만 싣는다(R9). 법인이 여럿이면 단추에 법인 이름을 붙인다.
 */
function RedundantCard({ q, svcName, writableOf, op, busy, corpName }) {
  const items = q.redundant?.items || [];
  const n = q.redundant?.n || 0;
  if (!n) return null;
  const byCorp = new Map();
  for (const x of items) { if (!byCorp.has(x.corp)) byCorp.set(x.corp, []); byCorp.get(x.corp).push(x); }
  const ex = `${items.slice(0, TODO_EXAMPLE_N).map((x) => `${x.name} → ${svcName(x.serviceId)}`).join(' · ')}${n > TODO_EXAMPLE_N ? ` 외 ${locale(n - Math.min(TODO_EXAMPLE_N, items.length))}건` : ''}`;
  const mine = [...byCorp.entries()].filter(([c]) => writableOf(c));
  const multi = byCorp.size > 1;
  return (
    <QSec flat title="불필요한 고정 — 고정과 자동 판정이 같음" count={`${locale(n)}건`} desc={`지워도 소속이 바뀌지 않습니다${ex ? ` · ${ex}` : ''}`}
      action={mine.length ? mine.map(([c, list]) => (
        <button key={c} type="button" className="svi-q-btn" disabled={busy}
          onClick={() => op({ op: 'pins.clear', corp: c, keys: list.map((x) => x.key), onlyIfRedundant: true }, `${corpName(c)} 의 불필요한 고정을 지웠습니다 — 자동 판정 그대로 소속됩니다(그 사이 자동 판정이 바뀐 고정은 남깁니다).`)}>
          {multi ? `${corpName(c)} ` : ''}{locale(list.length)}건 지우기
        </button>
      )) : <ReadOnly />} />
  );
}

/**
 * v2.987 물리서버 폴더 규칙 추가 — 폴더 · 서비스를 고르면 **먼저 미리보기**(그 폴더 베어메탈이 지금 어느 서비스에 있는지 · 고정 여부)를 보이고 사람이 확인해 만든다.
 * 늦게 온 미리보기 응답은 버린다(그 사이 다른 폴더를 골랐으면). v3.117: 설정 › 소속 규칙의 '＋ 규칙 ▾' 아래 입력 줄(시안 Settings).
 */
function BmRuleAdd({ corp, folders, svcs, nameOf, op, busy, onDone }) {
  const [v, setV] = useState({ prefix: '', svc: '' });
  const [pv, setPv] = useState(null);
  const [pvErr, setPvErr] = useState('');
  const asked = useRef('');
  useEffect(() => {
    setPv(null); setPvErr('');
    if (!v.prefix) return;
    const k = `${corp}|${v.prefix}`; asked.current = k;
    postJson('/tools/svc-inventory/op', { op: 'bmrule.add', corp, prefix: v.prefix, dry: true })
      .then((r) => { if (asked.current === k) { if (r?.ok) setPv(r.result); else setPvErr(r?.reason || '미리보기를 받지 못했습니다.'); } })
      .catch((e) => { if (asked.current === k) setPvErr(opErrorText(e)); });
  }, [corp, v.prefix]);
  const moving = pv ? pv.from.filter((x) => !x.pinned && x.serviceId !== v.svc).reduce((s, x) => s + x.n, 0) : 0;
  return (
    <div className="svi-sform">
      <span className="svi-dim" style={{ fontSize: 12 }}>물리서버 폴더 규칙</span>
      <Select className="svi-ss-sel" value={v.prefix} onChange={(e) => setV({ ...v, prefix: e.target.value })} aria-label="물리서버 폴더"><option value="">폴더 선택…</option>{folders.map((p) => <option key={p} value={p}>{String(p).split('\\').join(' › ')}</option>)}</Select>
      <Select className="svi-ss-sel" value={v.svc} onChange={(e) => setV({ ...v, svc: e.target.value })} style={{ maxWidth: 220 }} aria-label="서비스"><option value="">서비스 선택…</option>{svcs.map((s) => <option key={s.id} value={s.id}>{svcLabel(s)}</option>)}</Select>
      <button type="button" className="svi-sb primary" disabled={busy || !v.prefix || !v.svc || !pv} onClick={async () => { const r = await op({ op: 'bmrule.add', corp, prefix: v.prefix, serviceId: v.svc, expect: { members: pv.members, kept: pv.kept } }, `물리서버 폴더 규칙 ‘${String(v.prefix).split('\\').join(' › ')}’ 을 만들었습니다.`); if (r) onDone(); }}>추가</button>
      <button type="button" className="svi-sb" onClick={onDone}>취소</button>
      {pvErr ? <div className="svi-red" style={{ fontSize: 12, flexBasis: '100%' }}>{pvErr}</div> : null}
      {pv ? (
        <div className="svi-dim" style={{ fontSize: 12, flexBasis: '100%' }}>
          이 폴더(하위 포함) 베어메탈 <b>{pv.members}</b>대{pv.from.length ? ` — 지금: ${pv.from.map((x) => `${x.serviceId ? nameOf(x.serviceId) : '(미지정)'}${x.pinned ? '(고정)' : ''} ${x.n}`).join(' · ')}` : ''}{pv.kept ? ` · 하위 폴더 규칙이 잡고 있어 그대로 ${pv.kept}` : ''}.
          {v.svc && moving ? <> 만들면 <b>{moving}</b>대가 ‘{nameOf(v.svc)}’ 로 옮겨 갑니다(고정한 서버는 그대로 · 고정과 달라지면 드리프트).</> : null}
        </div>
      ) : v.prefix && !pvErr ? <div className="svi-dim" style={{ fontSize: 12, flexBasis: '100%' }}>미리보기를 받는 중…</div> : null}
    </div>
  );
}

/** 판정 순서 칩(시안 Settings — 앞이 이깁니다) · '각 단계 자세히' 를 누르면 단계마다 설명(예전 '소속 판정 순서' 카드의 글). */
const ORDER_CHIPS = ['1 고정(한 대씩)', '2 vCenter 폴더(VM) · 물리서버 폴더(베어메탈)', '3 스캔 엔트리 라벨', '4 태그(선택)', '5 이름 규칙(선택)'];
const ORDER_DETAIL = [
  ['1 고정(한 대씩)', '한 대씩 추가한 지정. 자동 판정과 다르면 드리프트로 ‘정리할 것’ 에 오릅니다.'],
  ['2 vCenter 폴더(VM)', '정확한 vSphere 위치(‘/ERP/prod’ 꼴)의 ‘/’ 경계 접두 · 가장 긴 접두가 이깁니다 · 대소문자를 구분합니다(vSphere 폴더 이름이 구분하므로 ‘/ERP’ 와 ‘/erp’ 는 다른 폴더). 매 수집 주기로 반영됩니다.'],
  ['2 물리서버 폴더(베어메탈)', '특수 기능 › Bare Metal Server 의 폴더 경로(하위 폴더 포함 · 가장 긴 경로가 이깁니다). VM 의 vCenter 폴더 규칙과 같은 자리이고 스캔 라벨 · 이름 규칙보다 먼저입니다 — 다른 서비스로 가는 스캔 라벨 · 이름 규칙도 걸리면 ‘정리할 것’(규칙 겹침)에 오릅니다.'],
  ['3 스캔 엔트리 라벨', 'iDRAC 스캔 엔트리의 서비스 라벨 = 서비스명 또는 별칭(베어메탈).'],
  ['4 태그(선택)', '전역 카테고리(아래 ‘태그 카테고리’)를 정하고 법인이 켰을 때만. 태그가 여럿이면 서비스(이름·별칭)에 걸리는 값을 고르고, 둘 이상의 서비스에 걸리면 ‘정리할 것’ 에 올립니다. 태그를 못 읽은 VM 은 ‘확인 안 됨’ 입니다.'],
  ['5 이름 규칙(선택)', '접두·접미·포함 3종(정규식 아님). 적용 순서는 등록 순이 아닙니다 — 접두·접미가 포함보다 먼저, 같은 종류면 긴 값 먼저, 그다음 등록 순. 대소문자는 구분하지 않습니다.'],
  ['어디에도 없으면', '(미지정) — 서비스는 자동으로 만들지 않습니다. ‘정리할 것’ 에서 출처별 묶음으로 연결합니다.'],
];
const NAME_MATCH = { prefix: '접두', suffix: '접미', contains: '포함' };

/**
 * 소속 규칙(설정 화면의 첫 절 — 시안 Settings '소속 규칙'): 머리(법인 고르기 · 이 법인 태그 사용 · '＋ 규칙 ▾') · 판정 순서 칩 · 규칙 표(종류 | 값 | 대상 서비스 | 동작) · 추가 입력 줄.
 * 행 순서는 판정 순서를 따른다(vCenter 폴더 → 물리서버 폴더 → 스캔 · 태그 별칭 → 이름 규칙). 조회 전용 법인이면 동작 열을 두지 않는다.
 */
export function RulesView({ corp, corpRow, corpSel = null, servicesOf, writable, op, busy, bmUnread = false }) {
  const [f, setF] = useState({ prefix: '', svc: '', match: 'prefix', nv: '', nsvc: '' });
  // 추가 입력 줄은 '＋ 규칙 ▾' 에서 고른 것만 연다 · 행의 '대상 바꾸기' 는 한 행씩(예약 1-d — 지우고 다시 넣는 사이에 소속이 비지 않게 한 연산)
  const [adding, setAdding] = useState('');            // '' | 'folder' | 'bm' | 'name'
  const [edit, setEdit] = useState(null);              // { k, svc } | null
  const [more, setMore] = useState(false);             // 각 단계 자세히
  useEffect(() => { setAdding(''); setEdit(null); }, [corp]);
  const svcs = corp ? servicesOf(corp) : [];
  const nameOf = (id) => svcs.find((s) => s.id === id)?.name || '?';
  const closeAdd = () => { setAdding(''); setF((x) => ({ ...x, prefix: '', svc: '', nv: '', nsvc: '', match: 'prefix' })); };
  const why = !corpRow ? '' : corpRow.orphan ? '이 vCenter 는 등록이 해제돼 바꿀 수 없습니다(유지 관리에서 정리)' : !corpRow.writable ? '이 법인은 조회 전용입니다' : '';
  const noSvc = svcs.length ? '' : '먼저 이 법인에 서비스를 만드십시오';
  const bmWhy = corpRow?.bmFoldersDenied ? '물리서버 폴더(Bare Metal Server) 도구 권한이 없습니다' : bmUnread ? '물리서버 폴더 저장소를 읽지 못해 이 법인의 폴더 목록을 모릅니다(특수 기능 › Bare Metal Server)' : !(corpRow?.bmFolders || []).length ? '이 법인에 물리서버 폴더가 없습니다(특수 기능 › Bare Metal Server)' : noSvc;
  const addItems = [
    { key: 'folder', label: 'vCenter 폴더 규칙', disabled: !!noSvc, title: noSvc || undefined, onClick: () => { closeAdd(); setAdding('folder'); } },
    { key: 'bm', label: '물리서버 폴더 규칙', disabled: !!bmWhy, title: bmWhy || undefined, onClick: () => { closeAdd(); setAdding('bm'); } },
    { key: 'name', label: '이름 규칙', disabled: !!noSvc, title: noSvc || undefined, onClick: () => { closeAdd(); setAdding('name'); } },
  ];
  /** 규칙 한 행의 '대상 서비스' 칸과 동작 칸. body = 그 규칙을 가리키는 연산 인자(update 는 serviceId 만 더한다). */
  const ruleCells = (k, serviceId, body, label, lock = '') => (edit?.k === k ? (
    <>
      <td><Select className="svi-ss-sel" value={edit.svc} onChange={(e) => setEdit({ ...edit, svc: e.target.value })} style={{ maxWidth: 220 }} aria-label="새 대상 서비스">{svcs.map((s) => <option key={s.id} value={s.id}>{svcLabel(s)}</option>)}</Select></td>
      <td><div className="svi-sacts">
        <button type="button" className="svi-sb primary" disabled={busy || !edit.svc || edit.svc === serviceId} onClick={async () => { const r = await op({ ...body, op: body.op.replace('.remove', '.update'), serviceId: edit.svc }, `${label} 의 대상을 ‘${nameOf(edit.svc)}’ 로 바꿨습니다.`); if (r) setEdit(null); }}>저장</button>
        <button type="button" className="svi-sb" onClick={() => setEdit(null)}>취소</button>
      </div></td>
    </>
  ) : (
    <>
      <td data-sort={nameOf(serviceId)} style={{ overflowWrap: 'anywhere' }}><b>{nameOf(serviceId)}</b></td>
      {writable ? <td><div className="svi-sacts">
        <button type="button" className="svi-sb" disabled={busy || svcs.length < 2 || !!lock} title={lock || (svcs.length < 2 ? '이 법인에 다른 서비스가 없습니다' : '이 규칙이 가리키는 서비스를 바꿉니다(규칙 값은 그대로)')} onClick={() => setEdit({ k, svc: serviceId })}>대상 바꾸기</button>
        <button type="button" className="svi-sb" disabled={busy} onClick={() => op(body, `${label} 을(를) 지웠습니다.`)}>지우기</button>
      </div></td> : null}
    </>
  ));
  const mono = { fontFamily: 'var(--mono)', overflowWrap: 'anywhere' };
  const rows = corpRow ? [
    ...(corpRow.folderRules || []).map((r) => <tr key={`f${r.prefix}`}><td>vCenter 폴더</td><td style={mono}>{r.prefix}</td>{ruleCells(`f${r.prefix}`, r.serviceId, { op: 'rule.remove', corp, prefix: r.prefix }, `폴더 규칙 ‘${r.prefix}’`)}</tr>),
    ...(corpRow.bmFolderRules || []).map((r) => <tr key={`b${r.prefix}`}><td>물리서버 폴더</td><td style={mono}>{String(r.prefix).split('\\').join(' › ')}</td>{ruleCells(`b${r.prefix}`, r.serviceId, { op: 'bmrule.remove', corp, prefix: r.prefix }, `물리서버 폴더 규칙 ‘${String(r.prefix).split('\\').join(' › ')}’`, corpRow.bmFoldersDenied ? '물리서버 폴더(Bare Metal Server) 도구 권한이 없어 대상을 바꿀 수 없습니다(지우기는 됩니다)' : '')}</tr>),
    ...(corpRow.aliases || []).map((a) => <tr key={`a${a.kind}${a.value}`}><td>{a.kind === 'scan' ? '스캔 라벨 별칭' : '태그 별칭'}</td><td style={mono}>{a.value}</td>{ruleCells(`a${a.kind}${a.value}`, a.serviceId, { op: 'alias.remove', corp, kind: a.kind, value: a.value }, `별칭 ‘${a.value}’`)}</tr>),
    ...(corpRow.nameRules || []).map((r) => <tr key={`n${r.match}${r.value}`}><td data-sort={`이름 ${r.order || 0}`} title={r.order ? `이름 규칙 적용 순서 ${r.order}번째 — 접두·접미가 포함보다 먼저, 같은 종류면 긴 값 먼저, 그다음 등록 순` : undefined}>이름({NAME_MATCH[r.match] || r.match})</td><td style={mono}>{r.value}</td>{ruleCells(`n${r.match}${r.value}`, r.serviceId, { op: 'namerule.remove', corp, match: r.match, value: r.value }, `이름 규칙 ‘${r.value}’`)}</tr>),
  ] : [];
  return (
    <>
      <div className="svi-ss-h">
        <b>소속 규칙</b>
        {corpSel}
        {corp && writable ? (
          <label className="svi-ss-chk">
            <input type="checkbox" checked={!!corpRow?.tagEnabled} disabled={busy} onChange={(e) => op({ op: 'tag.enable', corp, enabled: e.target.checked }, `태그 규칙을 ${e.target.checked ? '켰' : '껐'}습니다.`)} /> 이 법인에서 태그 규칙 사용
          </label>) : null}
        <span className="svi-ss-sp" />
        {!corp ? null : writable ? <MoreMenu label="＋ 규칙 ▾" items={addItems} className="svi-ss-add primary" />
          : <button type="button" className="svi-ss-add primary" disabled title={why}>＋ 규칙 ▾</button>}
      </div>
      <div className="svi-order">
        <div className="svi-order-l">판정 순서 — 앞이 이깁니다 · 서비스는 자동으로 만들지 않습니다 · <button type="button" className="svi-exp-a" aria-expanded={more} onClick={() => setMore(!more)}>각 단계 자세히</button></div>
        <ol>
          {ORDER_CHIPS.map((t) => <li key={t}>{t}</li>)}
          <li className="un">어디에도 없으면 (미지정)</li>
        </ol>
        {more ? <ul className="svi-order-x">{ORDER_DETAIL.map(([h, p]) => <li key={h}><b>{h}</b> — {p}</li>)}</ul> : null}
      </div>
      {!corp ? <div className="svi-empty">보이는 법인이 없습니다.</div> : !rows.length ? (
        <div className="svi-empty">이 법인에 규칙이 없습니다{writable ? ' — ‘＋ 규칙’ 으로 만듭니다' : ''}.</div>
      ) : (
        <STable className="svi-t" minWidth={680}>
          <thead><tr><th>종류</th><th>값</th><th>대상 서비스</th>{writable ? <th data-nosort>동작</th> : null}</tr></thead>
          <tbody>{rows}</tbody>
        </STable>
      )}
      {writable && adding === 'folder' ? (
        <div className="svi-sform">
          <span className="svi-dim" style={{ fontSize: 12 }}>vCenter 폴더 규칙</span>
          <input className="svi-sin" autoFocus value={f.prefix} onChange={(e) => setF({ ...f, prefix: e.target.value })} placeholder="/ERP" style={{ flex: '1 1 140px', maxWidth: 200 }} aria-label="vCenter 폴더 접두" />
          <Select className="svi-ss-sel" value={f.svc} onChange={(e) => setF({ ...f, svc: e.target.value })} style={{ maxWidth: 220 }} aria-label="서비스"><option value="">서비스 선택…</option>{svcs.map((s) => <option key={s.id} value={s.id}>{svcLabel(s)}</option>)}</Select>
          <button type="button" className="svi-sb primary" disabled={busy || !f.prefix || !f.svc} onClick={async () => { const r = await op({ op: 'rule.add', corp, prefix: f.prefix, serviceId: f.svc }, `폴더 규칙 ‘${f.prefix}’ 을 만들었습니다.`); if (r) closeAdd(); }}>추가</button>
          <button type="button" className="svi-sb" onClick={closeAdd}>취소</button>
        </div>
      ) : null}
      {writable && adding === 'bm' ? <BmRuleAdd corp={corp} folders={corpRow?.bmFolders || []} svcs={svcs} nameOf={nameOf} op={op} busy={busy} onDone={closeAdd} /> : null}
      {writable && adding === 'name' ? (
        <div className="svi-sform">
          <span className="svi-dim" style={{ fontSize: 12 }}>이름 규칙</span>
          <Select className="svi-ss-sel" sort={false} value={f.match} onChange={(e) => setF({ ...f, match: e.target.value })} aria-label="방식"><option value="prefix">접두</option><option value="suffix">접미</option><option value="contains">포함</option></Select>
          <input className="svi-sin" autoFocus value={f.nv} onChange={(e) => setF({ ...f, nv: e.target.value })} placeholder="erp-" style={{ flex: '1 1 120px', maxWidth: 160 }} aria-label="이름 규칙 값" />
          <Select className="svi-ss-sel" value={f.nsvc} onChange={(e) => setF({ ...f, nsvc: e.target.value })} style={{ maxWidth: 220 }} aria-label="서비스"><option value="">서비스 선택…</option>{svcs.map((s) => <option key={s.id} value={s.id}>{svcLabel(s)}</option>)}</Select>
          <button type="button" className="svi-sb primary" disabled={busy || !f.nv || !f.nsvc} onClick={async () => { const r = await op({ op: 'namerule.add', corp, match: f.match, value: f.nv, serviceId: f.nsvc }, '이름 규칙을 만들었습니다.'); if (r) closeAdd(); }}>추가</button>
          <button type="button" className="svi-sb" onClick={closeAdd}>취소</button>
        </div>
      ) : null}
    </>
  );
}
