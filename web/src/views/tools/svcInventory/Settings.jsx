/**
 * 서비스 인벤토리 설정(v3.101 신설 · v3.114 시안 충실 — docs/design/svc-inventory-simplify/Settings.dc.html · 사용자 컨펌 'A안 + 드로어').
 *   주소 '#/tools/svc-inventory/settings/<절>[/<법인>]'. 시안대로 **한 쪽에 5절**(소속 규칙 · 전역 서비스 · 폴더 · 태그 카테고리 · 유지 관리)을 모두 그리고,
 *   왼쪽 메뉴 · 옛 '/settings/<절>' 주소는 그 절로 스크롤한다(제안 12 — 사용자 컨펌 '제안대로 모두'). 두 절(소속 규칙 · 폴더)의 법인 고르기는 같은 값 하나를 쓰고 주소에 싣는다.
 * ⚠ 권한 판정은 서버가 한다(op 가 403 · 404 를 돌려준다). 화면은 서버가 준 표지(법인 writable · canFleet)로 단추를 열고 닫기만 한다 —
 *   표지 판정을 여기서 새로 만들지 않는다(svcInventory 라우트 fleetAdmin · writerOk). 못 쓰는 단추는 숨기지 않고 꺼 두고 까닭을 title 에 적는다(제안 6).
 * ⚠ 저장소 초기화는 여기서 켜지 않는다 — 저장소를 읽지 못하면 이 화면도 그릴 수 없다(본 화면 오류 판의 단추가 그 자리 · SvcInventory.jsx). 시안의 꺼진 '초기화…' 만 둔다.
 * ⚠ 훅은 전부 조기 return 위(React #310 사고 규약).
 */
import React, { useEffect, useRef, useState } from 'react';
import { postJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import Select from '../../../components/Select.jsx';
import { RulesView } from './Queues.jsx';
import { SETTINGS_SECTIONS, svcInvHashOf, folderTreeOf, opErrorText } from '../svcInventoryText.js';

const shortCorp = (n) => String(n || '').replace(/^vcenter-/, '');
const go = (h) => { try { window.location.hash = h; } catch { /* 주소를 못 바꿔도 화면은 그대로 */ } };
const secId = (k) => `svi-set-${k}`;
const scrollToSec = (k) => { try { document.getElementById(secId(k))?.scrollIntoView({ block: 'start' }); } catch { /* 스크롤 못 해도 화면은 그대로 */ } };
const FLEET_ONLY = '전체 범위 관리자만 바꿉니다';

/** 법인 고르기(시안: 절 머리의 '법인' 이름표 + 고르기) — 두 절이 같은 값을 쓴다. */
function CorpSel({ corps, corp, corpName, onPick }) {
  return (
    <label className="svi-ss-corp">법인
      <Select className="svi-ss-sel" value={corp} onChange={(e) => onPick(e.target.value)} aria-label="법인">
        {!corp ? <option value="">법인 선택…</option> : null}
        {corps.map((c) => <option key={c.vcenterId} value={c.vcenterId}>{shortCorp(corpName(c.vcenterId))}{c.orphan ? ' (등록 해제)' : c.writable ? '' : ' (조회 전용)'}</option>)}
      </Select>
    </label>
  );
}

export default function SvcInvSettings({ d, route, op, busy, corpName, writableOf, servicesOf, onBack = null, title = '서비스 인벤토리', children = null }) {
  const corps = d?.corps || [];
  const section = route.section || SETTINGS_SECTIONS[0][0];
  // 고른 법인 — 주소에 법인이 있으면 그것(소속 규칙 · 폴더 주소), 다른 절 주소(법인을 싣지 않음)로 옮겨 가도 고른 값은 잃지 않는다
  const [pick, setPick] = useState(route.corp || '');
  useEffect(() => { if (route.corp) setPick(route.corp); }, [route.corp]);
  const corpIn = corps.some((c) => c.vcenterId === pick) ? pick : '';
  // 주소의 법인이 보이는 범위에 없으면(지워짐 · 범위 밖) 쓰기 가능한 첫 법인 → 첫 법인
  const corp = corpIn || corps.find((c) => c.writable && !c.orphan)?.vcenterId || corps[0]?.vcenterId || '';
  const corpRow = corps.find((c) => c.vcenterId === corp) || null;
  // 절이 바뀌면(메뉴 · 옛 절 주소) 그 절로 스크롤한다. 첫 절(소속 규칙)로 처음 열 때는 맨 위 그대로 · 법인 고르기로 주소가 바뀐 것은 스크롤하지 않는다.
  const firstRef = useRef(true);
  const quietRef = useRef(false);
  useEffect(() => {
    const first = firstRef.current; firstRef.current = false;
    if (quietRef.current) { quietRef.current = false; return; }
    if (first && section === SETTINGS_SECTIONS[0][0]) return;
    scrollToSec(section);
  }, [section]);
  const pickCorp = (sec) => (v) => {
    setPick(v);
    const h = svcInvHashOf('settings', sec, v);
    if (h === window.location.hash) return;
    if (sec !== section) quietRef.current = true;   // 다른 절 주소로 바뀌어도 보던 자리 그대로
    go(h);
  };
  const corpSel = (sec) => (corps.length ? <CorpSel corps={corps} corp={corp} corpName={corpName} onPick={pickCorp(sec)} /> : null);
  const main = svcInvHashOf('main');
  return (
    <div className="svi-col">
      <div className="svi-crumb">
        {onBack ? <button type="button" className="svi-crumb-a" onClick={onBack}>특수 기능</button> : <span>특수 기능</span>}
        <span aria-hidden="true">›</span><a href={main} style={{ textDecoration: 'none' }}>{title}</a>
        <span aria-hidden="true">›</span><span>설정</span>
      </div>
      <div className="svi-h1row">
        <h1>{title} 설정</h1>
        <span className="svi-h1sub" style={{ flexBasis: 360 }}>한 번 정해 두면 매일 보지 않는 것을 모았습니다. 바꾼 내용은 감사 로그에 남고, 다음 판정부터 반영됩니다.</span>
        <a className="svi-btn" href={main}>← 목록으로</a>
      </div>
      {children}{/* 작업 결과 · 재조회 실패 · 저장 대기 띠(본 화면과 같은 것 — SvcInventory.jsx banners) */}
      <div className="svi-set">
        <nav className="svi-set-nav" aria-label="설정 항목">
          {SETTINGS_SECTIONS.map(([k, l, w]) => {
            const href = svcInvHashOf('settings', k, k === 'rules' || k === 'folders' ? corpIn : '');
            return (
              // 이미 그 주소면 hashchange 가 오지 않는다 — 그 절로 바로 스크롤
              <a key={k} href={href} className={section === k ? 'on' : undefined} aria-current={section === k ? 'location' : undefined}
                onClick={(e) => { if (window.location.hash === href) { e.preventDefault(); scrollToSec(k); } }}>
                {l}<div>{w}</div>
              </a>
            );
          })}
        </nav>
        <div className="svi-set-body">
          <section id={secId('rules')} className="svi-ss" aria-label="소속 규칙">
            <RulesView corp={corp} corpRow={corpRow} corpSel={corpSel('rules')} servicesOf={servicesOf} writable={!!corpRow?.writable && !corpRow?.orphan} op={op} busy={busy}
              bmUnread={!!d.meta?.bmFoldersUnread} />
          </section>
          <GlobalsSection d={d} op={op} busy={busy} corpName={corpName} writableOf={writableOf} />
          <FoldersSection corp={corp} corpRow={corpRow} corpSel={corpSel('folders')} servicesOf={servicesOf} op={op} busy={busy} corpName={corpName} />
          <TagsSection d={d} op={op} busy={busy} />
          <MaintSection d={d} corps={corps} op={op} busy={busy} corpName={corpName} />
        </div>
      </div>
    </div>
  );
}

/**
 * 전역 서비스 — 목록 · 추가 · 수정 · 삭제(전체 범위 관리자 — 서버 FLEET_OPS 와 같은 게이트 · 화면은 d.canFleet) +
 * 전역 연결이 없는 법인 서비스를 전역에 연결(서버 service.update — 이 절은 전체 범위 관리자 절이라 화면은 d.canFleet **그리고** 그 법인 쓰기 범위일 때만 연다.
 * 법인 쓰기 범위 계정은 본 화면 서비스 판의 '편집' › 전역 서비스로 연결한다).
 */
function GlobalsSection({ d, op, busy, corpName, writableOf }) {
  const [adding, setAdding] = useState(false);
  const [ng, setNg] = useState({ name: '', tier: '2', owner: '' });
  const [linkPick, setLinkPick] = useState({});
  const globals = d.global?.globals || [];
  const unlinked = d.global?.unlinked || [];
  const fleet = !!d.canFleet;
  const reset = () => { setAdding(false); setNg({ name: '', tier: '2', owner: '' }); };
  return (
    <section id={secId('globals')} className="svi-ss" aria-label="전역 서비스">
      <div className="svi-ss-h">
        <b>전역 서비스</b><span className="svi-ss-d">{globals.length.toLocaleString()}개 · 법인 서비스를 이름으로 묶어 서비스별(전 법인) 매트릭스의 행이 됩니다</span>
        <span className="svi-ss-sp" />
        <button type="button" className="svi-ss-add" disabled={!fleet || adding} title={fleet ? undefined : FLEET_ONLY} onClick={() => setAdding(true)}>＋ 전역 서비스</button>
      </div>
      {fleet && adding ? (
        <div className="svi-sform" style={{ borderTop: 0, borderBottom: '1px solid var(--border-soft)' }}>
          <input className="svi-sin" autoFocus value={ng.name} onChange={(e) => setNg({ ...ng, name: e.target.value })} placeholder="새 전역 서비스(예: DB)" aria-label="새 전역 서비스 이름" style={{ flex: '1 1 160px', maxWidth: 260 }} />
          <Select className="svi-ss-sel" sort={false} value={ng.tier} onChange={(e) => setNg({ ...ng, tier: e.target.value })} aria-label="등급"><option value="1">등급 1</option><option value="2">등급 2</option><option value="3">등급 3</option></Select>
          <input className="svi-sin" value={ng.owner} onChange={(e) => setNg({ ...ng, owner: e.target.value })} placeholder="전역 담당" aria-label="전역 담당" style={{ flex: '1 1 140px', maxWidth: 220 }} />
          <button type="button" className="svi-sb primary" disabled={busy || !ng.name.trim()} onClick={async () => { const r = await op({ op: 'global.add', name: ng.name, tier: Number(ng.tier), owner: ng.owner }, `전역 서비스 ‘${ng.name}’ 을 만들었습니다.`); if (r) reset(); }}>추가</button>
          <button type="button" className="svi-sb" onClick={reset}>취소</button>
        </div>
      ) : null}
      {!globals.length ? <div className="svi-empty">전역 서비스가 아직 없습니다. {fleet ? '‘＋ 전역 서비스’ 로 만들고, 아래에서 법인 서비스를 연결하십시오.' : '전체 범위 관리자가 만듭니다.'}</div> : (
        <STable className="svi-t" minWidth={680}>
          <thead><tr><th>이름</th><th>등급</th><th>전역 담당</th><th>연결된 법인</th>{fleet ? <th data-nosort>동작</th> : null}</tr></thead>
          <tbody>{globals.map((g) => (
            <tr key={g.id}>
              <td data-sort={g.name} style={{ overflowWrap: 'anywhere', maxWidth: 280 }} title={g.note || undefined}><b>{g.name}</b></td>
              <td data-sort={g.tier ?? ''}>{g.tier ?? <span className="svi-dim">—</span>}</td>
              <td data-sort={g.owner || ''} style={{ overflowWrap: 'anywhere' }}>{g.owner || <span className="svi-dim">—</span>}</td>
              <td data-sort={g.corps.length}>{g.corps.length.toLocaleString()}</td>
              {fleet ? <td><GlobalEdit g={g} op={op} busy={busy} /></td> : null}
            </tr>
          ))}</tbody>
        </STable>
      )}
      <div className="svi-ulh">
        <b>전역 연결이 없는 법인 서비스</b><span className="svi-ss-d" style={{ flex: '1 1 260px' }}>법인 하나에만 있는 서비스 — 이름이 같아도 사람이 연결합니다</span>
      </div>
      {!unlinked.length ? <div className="svi-ul svi-dim">없습니다.</div> : (
        <div className="svi-ul">
          {unlinked.slice(0, 200).map((u) => {
            // 등록 해제된 vCenter 의 서비스는 서버가 쓰기를 막는다(본 화면 '＋ 서비스' 와 같은 판정) — 연결 단추를 열지 않는다(v3.114 5축 2-1)
            const orphan = !!(d.corps || []).find((c) => c.vcenterId === u.corp)?.orphan;
            const can = fleet && writableOf(u.corp) && !orphan;
            const k = u.id; const v = linkPick[k] ?? (u.suggest || '');
            return (
              <span key={k} className="svi-ul-i">
                <span><b>{u.name}</b> <span className="svi-dim">· {shortCorp(corpName(u.corp))} · {Number(u.n || 0).toLocaleString()}대</span></span>
                {can && globals.length ? (
                  <>
                    <Select className="svi-ul-sel" value={v} onChange={(e) => setLinkPick((p) => ({ ...p, [k]: e.target.value }))} aria-label={`‘${u.name}’ 을 연결할 전역 서비스`}>
                      <option value="">전역 서비스 고르기</option>{globals.map((g) => <option key={g.id} value={g.id}>{g.name}{u.suggest === g.id ? ' (같은 이름)' : ''}</option>)}
                    </Select>
                    <button type="button" className="svi-sb" disabled={busy || !v} onClick={() => op({ op: 'service.update', corp: u.corp, id: u.id, globalId: v }, `‘${u.name}’(${corpName(u.corp)}) 을 전역 ‘${globals.find((g) => g.id === v)?.name}’ 에 연결했습니다.`)}>연결</button>
                  </>
                ) : <span className="svi-dim" style={{ fontSize: 12 }} title={!fleet ? `${FLEET_ONLY} — 법인 쓰기 범위 계정은 본 화면 서비스의 ‘편집’ › 전역 서비스로 연결합니다` : orphan ? '이 vCenter 는 등록이 해제돼 바꿀 수 없습니다(유지 관리에서 정리)' : undefined}>{orphan ? '등록 해제' : !can ? '조회 전용' : '전역 서비스가 없습니다'}</span>}
              </span>
            );
          })}
          {unlinked.length > 200 ? <span className="svi-dim" style={{ fontSize: 12, flexBasis: '100%' }}>… 외 {(unlinked.length - 200).toLocaleString()}개(본 화면에서 서비스의 ‘편집’ › 전역 서비스로도 연결합니다)</span> : null}
        </div>
      )}
    </section>
  );
}

/**
 * 전역 서비스 수정·삭제(예약 1-a — v3.101 에 전역 상세에서 옮김) — 전체 범위 관리자만.
 * 삭제는 연결된 법인 서비스 수를 먼저 보이고 확인한다 — 법인 서비스·구성원·규칙은 그대로 남고 전역 연결만 풀린다(global.remove).
 */
function GlobalEdit({ g, op, busy }) {
  const [mode, setMode] = useState('');   // '' | 'edit' | 'remove'
  const [v, setV] = useState({ name: g.name, tier: String(g.tier), owner: g.owner || '', note: g.note || '' });
  if (mode === 'edit') {
    return (
      <div className="svi-sacts">
        <input className="svi-sin" autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="전역 서비스명" aria-label="전역 서비스명" style={{ flex: '1 1 140px', maxWidth: 200 }} />
        <Select className="svi-ss-sel" sort={false} value={v.tier} onChange={(e) => setV({ ...v, tier: e.target.value })} aria-label="등급"><option value="1">등급 1</option><option value="2">등급 2</option><option value="3">등급 3</option></Select>
        <input className="svi-sin" value={v.owner} onChange={(e) => setV({ ...v, owner: e.target.value })} placeholder="전역 담당" aria-label="전역 담당" style={{ flex: '1 1 120px', maxWidth: 180 }} />
        <input className="svi-sin" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="메모" aria-label="메모" style={{ flex: '1 1 140px', maxWidth: 220 }} />
        <button type="button" className="svi-sb primary" disabled={busy || !v.name.trim()} onClick={async () => { const r = await op({ op: 'global.update', id: g.id, name: v.name, tier: Number(v.tier), owner: v.owner, note: v.note }, `전역 서비스 ‘${v.name}’ 을(를) 저장했습니다.`); if (r) setMode(''); }}>저장</button>
        <button type="button" className="svi-sb" onClick={() => { setMode(''); setV({ name: g.name, tier: String(g.tier), owner: g.owner || '', note: g.note || '' }); }}>취소</button>
      </div>
    );
  }
  if (mode === 'remove') {
    const n = g.services?.length || 0;
    return (
      <div className="svi-sacts" style={{ padding: '6px 8px', border: '1px solid var(--svi-amber)', borderRadius: 6 }}>
        <span style={{ fontSize: 12, flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}>전역 서비스 <b>{g.name}</b> 을(를) 지웁니다 — 연결된 법인 서비스 <b>{n}</b>개는 그대로 남고 전역 연결만 풀립니다(구성원·규칙·고정은 바뀌지 않습니다).</span>
        <button type="button" className="svi-sb red" disabled={busy} onClick={async () => { const r = await op({ op: 'global.remove', id: g.id }, `전역 서비스 ‘${g.name}’ 을(를) 지웠습니다(법인 서비스 ${n}개는 연결만 풀림).`); if (r) setMode(''); }}>지우기</button>
        <button type="button" className="svi-sb" onClick={() => setMode('')}>취소</button>
      </div>
    );
  }
  return (
    <div className="svi-sacts">
      <button type="button" className="svi-sb" disabled={busy} onClick={() => setMode('edit')}>수정</button>
      <button type="button" className="svi-sb" disabled={busy} onClick={() => setMode('remove')}>삭제…</button>
    </div>
  );
}

/**
 * 폴더 — 화면용 묶음(판정 · 고정에는 영향이 없다). 만들기 · 이름 바꾸기(같은 위치 · 아래 경로도 함께) · 걷어 내기(서비스가 있으면 한 단계 걷어 내고 위로 올림).
 * 서버 연산은 예전 툴바와 같다(folder.add · folder.rename · folder.remove + expect — 그 사이 바뀌면 409).
 * 행은 시안대로 전체 경로('업무 › 개발') + 서비스 수 · 단계마다 20px 들여쓰기.
 */
function FoldersSection({ corp, corpRow, corpSel, servicesOf, op, busy, corpName }) {
  const [form, setForm] = useState(null);   // { kind: 'add' | 'rename' | 'remove', path?, v? }
  useEffect(() => { setForm(null); }, [corp]);
  const writable = !!corpRow?.writable && !corpRow?.orphan;
  const why = !corpRow ? '보이는 법인이 없습니다' : corpRow.orphan ? '이 vCenter 는 등록이 해제돼 바꿀 수 없습니다(유지 관리에서 정리)' : !corpRow.writable ? '이 법인은 조회 전용입니다' : '';
  const svcs = corp ? servicesOf(corp) : [];
  const rows = [];
  if (corpRow) {
    const walk = (node) => { for (const ch of node.children) { rows.push(ch); walk(ch); } };
    walk(folderTreeOf(corpRow, svcs));
  }
  const svcN = (p) => svcs.filter((x) => x.path === p || String(x.path || '').startsWith(`${p}\\`)).length;
  const parentOf = (p) => (p.includes('\\') ? p.slice(0, p.lastIndexOf('\\')) : '');
  const pathText = (p) => String(p).split('\\').join(' › ');
  return (
    <section id={secId('folders')} className="svi-ss" aria-label="폴더">
      <div className="svi-ss-h">
        <b>폴더</b>
        {corpSel}
        <span className="svi-ss-d" style={{ flex: '1 1 260px' }}>화면용 묶음입니다 — 판정 · 고정에는 영향이 없습니다(구분자 \ · 최대 10단계)</span>
        <button type="button" className="svi-ss-add" disabled={!writable || busy} title={why || undefined} onClick={() => setForm(form?.kind === 'add' ? null : { kind: 'add', v: '' })}>＋ 폴더</button>
      </div>
      {form?.kind === 'add' && writable ? (
        <div className="svi-sform" style={{ borderTop: 0, borderBottom: '1px solid var(--border-soft)' }}>
          <input className="svi-sin" autoFocus value={form.v} onChange={(e) => setForm({ ...form, v: e.target.value })} placeholder="업무\개발" aria-label="새 폴더 경로" style={{ flex: '1 1 200px', maxWidth: 260 }} />
          <button type="button" className="svi-sb primary" disabled={busy || !String(form.v || '').trim()} onClick={async () => { const r = await op({ op: 'folder.add', corp, path: form.v }, `폴더 ‘${form.v}’ 을 만들었습니다.`); if (r) setForm(null); }}>만들기</button>
          <button type="button" className="svi-sb" onClick={() => setForm(null)}>취소</button>
        </div>
      ) : null}
      {!corpRow ? <div className="svi-empty">보이는 법인이 없습니다.</div> : !rows.length ? <div className="svi-empty">{shortCorp(corpName(corp))} 에 폴더가 없습니다 — 서비스는 법인 루트에 있습니다.</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {rows.map((ch) => {
            const n = svcN(ch.path);
            const on = form && form.path === ch.path;
            return (
              <div key={ch.path} style={{ borderBottom: '1px solid var(--border-soft)' }}>
                <div className="svi-srow" style={{ borderBottom: 0, paddingLeft: 16 + ch.depth * 20 }}>
                  <span className="l">{pathText(ch.path)} <span className="svi-dim">· 서비스 {n.toLocaleString()}</span></span>
                  {writable ? (
                    <>
                      <button type="button" className="svi-sb" disabled={busy} onClick={() => setForm(on && form.kind === 'rename' ? null : { kind: 'rename', path: ch.path, v: ch.name })}>이름 바꾸기</button>
                      <button type="button" className="svi-sb" disabled={busy} onClick={() => setForm(on && form.kind === 'remove' ? null : { kind: 'remove', path: ch.path })}>걷어 내기…</button>
                    </>
                  ) : null}
                </div>
                {on && form.kind === 'rename' && writable ? (
                  <div className="svi-sform">
                    <span className="svi-dim" style={{ fontSize: 12 }}>‘{pathText(ch.path)}’ 새 이름(같은 위치 · 아래 하위 폴더·서비스 {n}개 경로도 함께)</span>
                    <input className="svi-sin" autoFocus value={form.v || ''} onChange={(e) => setForm({ ...form, v: e.target.value })} placeholder="새 폴더 이름" aria-label="새 폴더 이름" style={{ flex: '1 1 160px', maxWidth: 220 }} />
                    <button type="button" className="svi-sb primary" disabled={busy || !String(form.v || '').trim()} onClick={async () => { const r = await op({ op: 'folder.rename', corp, path: ch.path, name: form.v }, `폴더 이름을 ‘${form.v}’ 로 바꿨습니다.`); if (r) setForm(null); }}>저장</button>
                    <button type="button" className="svi-sb" onClick={() => setForm(null)}>취소</button>
                  </div>
                ) : null}
                {on && form.kind === 'remove' && writable ? (
                  <div className="svi-sform warn">
                    <span className="l">{n
                      ? <>폴더 ‘{pathText(ch.path)}’ 아래에 서비스 <b>{n}</b>개가 있습니다 — 이 폴더 한 단계만 걷어 내고 그 아래(하위 폴더·서비스)를 ‘{parentOf(ch.path) ? pathText(parentOf(ch.path)) : '(루트)'}’ 로 올립니다. 서비스·구성원·규칙·고정은 그대로입니다.</>
                      : <>빈 폴더 ‘{pathText(ch.path)}’ 을(를) 지웁니다(아래 빈 하위 폴더 포함).</>}</span>
                    <button type="button" className="svi-sb red" disabled={busy} onClick={async () => { const r = await op({ op: 'folder.remove', corp, path: ch.path, expect: n, ...(n ? { moveUp: true } : {}) }, n ? `폴더 ‘${ch.path}’ 을 걷어 내고 서비스 ${n}개를 한 단계 위로 올렸습니다.` : `폴더 ‘${ch.path}’ 을 지웠습니다.`); if (r) setForm(null); }}>{n ? '걷어 내기' : '지우기'}</button>
                    <button type="button" className="svi-sb" onClick={() => setForm(null)}>취소</button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** 전역 태그 카테고리(전체 범위 관리자 — 서버 settings.tagCategory) · 법인별 사용 여부는 소속 규칙 절 머리에서 법인마다 켠다(제안 1). */
function TagsSection({ d, op, busy }) {
  const cur = d.settings?.tagCategory || '';
  const [v, setV] = useState(cur);
  useEffect(() => { setV(cur); }, [cur]);
  const fleet = !!d.canFleet;
  return (
    <section id={secId('tags')} className="svi-ss svi-stag" aria-label="태그 카테고리">
      <b style={{ flex: '0 0 auto' }}>태그 카테고리</b>
      <span className="svi-ss-d" style={{ flex: '1 1 300px' }}>vSphere 태그로 소속을 정할 때 읽을 카테고리(판정 4단계) — 비우면 태그를 쓰지 않습니다</span>
      <label title={fleet ? undefined : FLEET_ONLY}><span className="svi-sr">태그 카테고리</span>
        <input className="svi-sin" value={v} disabled={!fleet} onChange={(e) => setV(e.target.value)} placeholder="(쓰지 않음)" style={{ width: 200, maxWidth: '100%' }} />
      </label>
      <button type="button" className="svi-ss-add primary" style={{ fontWeight: 400 }} disabled={!fleet || busy || v === cur} title={fleet ? undefined : FLEET_ONLY} onClick={() => op({ op: 'settings.tagCategory', value: v }, `태그 카테고리를 ‘${v || '(없음)'}’ 로 정했습니다.`)}>저장</button>
    </section>
  );
}

/** 유지 관리 — 등록 해제된 vCenter 의 법인 항목 정리(전체 범위 관리자 — 서버 fleetAdmin) · 저장소 초기화(시안대로 꺼진 단추 — 켜지는 자리는 본 화면 오류 판). */
function MaintSection({ d, corps, op, busy, corpName }) {
  const [open, setOpen] = useState(false);
  const orphans = corps.filter((c) => c.orphan);
  const fleet = !!d.canFleet;
  useEffect(() => { if (!orphans.length) setOpen(false); }, [orphans.length]);
  const purgeWhy = !orphans.length ? '정리할 법인이 없습니다' : !fleet ? '정리는 전체 범위 관리자가 합니다' : '';
  return (
    <section id={secId('maint')} className="svi-ss" aria-label="유지 관리">
      <div className="svi-ss-h"><b>유지 관리</b></div>
      <div className="svi-srow wide">
        <span className="l">등록 해제된 vCenter 의 법인 항목(서비스 · 규칙 · 고정) 정리 <span className="svi-dim">— 지금 {orphans.length.toLocaleString()}곳</span></span>
        <button type="button" className="svi-sb" disabled={!!purgeWhy || busy} title={purgeWhy || '등록 해제된 법인은 쓰기가 모두 막히고 여기서만 지웁니다 — 먼저 지울 개수를 보여 줍니다'} aria-expanded={open} onClick={() => setOpen(!open)}>법인 항목 정리…</button>
      </div>
      {open && fleet ? orphans.map((c) => (
        <div key={c.vcenterId} className="svi-sform warn" style={{ borderTop: 0, borderBottom: '1px solid var(--border-soft)' }}>
          <b style={{ flex: 'none' }}>{shortCorp(corpName(c.vcenterId))}</b>
          <OrphanBar corp={c.vcenterId} corpName={corpName} busy={busy} op={op} onCancel={() => setOpen(false)} />
        </div>
      )) : null}
      <div className="svi-srow wide">
        <span className="l">저장소 초기화(손상본은 보존) <span className="svi-dim">— 저장소를 읽지 못할 때만 켜집니다 · {d.meta?.storeUnsaved ? '파일은 읽었지만 아직 저장하지 못한 변경이 있습니다(위 붉은 띠)' : '지금 정상'}</span></span>
        <button type="button" className="svi-sb" disabled title="저장소 파일을 읽지 못하면 서비스 인벤토리를 열 때 이 화면 대신 오류 화면이 뜨고, 초기화 단추는 그 화면에서 켜집니다(전체 범위 관리자)">초기화…</button>
      </div>
    </section>
  );
}

/**
 * 등록 해제된 vCenter 의 법인 항목 정리(5차 반증 R2) — 법인 쓰기는 전부 막히고(서버 404), 전체 범위 관리자만 지운다.
 * 열리면 먼저 지울 개수를 받아(dry) 보여 주고, '지우기' 로 지운다(개수가 그 사이 바뀌면 서버가 409).
 */
function OrphanBar({ corp, corpName, busy, op, onCancel }) {
  const [plan, setPlan] = useState(null);
  const [err, setErr] = useState('');
  const cur = useRef(corp);
  useEffect(() => {
    cur.current = corp; setPlan(null); setErr('');
    const asked = corp;   // 늦게 온 응답은 버린다 — 응답 전에 법인이 바뀌면 그 법인 줄에 이 개수를 띄우지 않는다(5차 1차 반증 7)
    postJson('/tools/svc-inventory/op', { op: 'corp.purge', corp: asked, dry: true })
      .then((r) => { if (cur.current !== asked) return; if (r?.ok) setPlan(r.result); else setErr(r?.reason || '개수를 읽지 못했습니다.'); })
      .catch((e) => { if (cur.current === asked) setErr(opErrorText(e)); });
  }, [corp]);
  const c = plan?.counts;
  return (
    <>
      <span className="l">{err ? <span className="svi-red">{err}</span> : !plan ? <span className="svi-dim">지울 개수를 읽는 중…</span> : (
        <>서비스 {c.services} · 폴더 {c.folders} · 폴더 규칙 {c.folderRules} · 별칭 {c.aliases} · 이름 규칙 {c.nameRules}{c.bmFolderRules != null ? ` · 물리서버 폴더 규칙 ${c.bmFolderRules}` : ''} · 고정 {c.pins} 를 지웁니다. 되돌릴 수 없습니다(서비스·규칙은 설정 변경 백업에 남고, 고정은 남지 않을 수 있습니다).</>
      )}</span>
      <button type="button" className="svi-sb red" disabled={busy || !plan || plan.corp !== corp} onClick={async () => { const r = await op({ op: 'corp.purge', corp, expect: plan.counts }, `${corpName(corp)} 의 법인 항목을 정리했습니다.`); if (r) setPlan(null); }}>지우기</button>
      <button type="button" className="svi-sb" onClick={onCancel}>취소</button>
    </>
  );
}
