/**
 * 서비스 인벤토리 설정(v3.101 — 시안 docs/design/svc-inventory-simplify · 사용자 컨펌 'A안 + 드로어').
 *   주소 '#/tools/svc-inventory/settings/<절>[/<법인>]'. 본 화면에서 매일 보지 않는 것을 옮겼다:
 *   소속 규칙(예전 '소속 규칙' 탭) · 전역 서비스(예전 서비스별 축 왼쪽의 '＋ 전역 서비스' · 법인 전용 서비스 연결 · 전역 상세의 수정/삭제) ·
 *   폴더(예전 툴바의 '＋ 폴더' · '이름 바꾸기' · '폴더 삭제…') · 태그 카테고리(예전 규칙 탭 안) · 유지 관리(예전 트리에서 고르던 '법인 항목 정리').
 * ⚠ 권한 판정은 서버가 한다(op 가 403 · 404 를 돌려준다). 화면은 서버가 준 표지(법인 writable · canFleet)로 단추를 열고 닫기만 한다 —
 *   표지 판정을 여기서 새로 만들지 않는다(svcInventory 라우트 fleetAdmin · writerOk).
 * ⚠ 저장소 초기화는 여기 두지 않는다 — 저장소를 읽지 못하면 이 화면도 그릴 수 없다(본 화면 오류 판의 단추가 그 자리 · SvcInventory.jsx).
 * ⚠ 훅은 전부 조기 return 위(React #310 사고 규약).
 */
import React, { useEffect, useRef, useState } from 'react';
import { postJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import Select from '../../../components/Select.jsx';
import { TierBadge } from './parts.jsx';
import { RulesView } from './Queues.jsx';
import { SETTINGS_SECTIONS, svcInvHashOf, folderTreeOf, opErrorText, partialText } from '../svcInventoryText.js';

const btn = { padding: '5px 10px', fontSize: 12, flex: 'none' };
const shortCorp = (n) => String(n || '').replace(/^vcenter-/, '');
const go = (h) => { try { window.location.hash = h; } catch { /* 주소를 못 바꿔도 화면은 그대로 */ } };

/** 절 머리 — 제목 · 바꿀 수 있는 사람 · 이 계정이 바꿀 수 있는가(서버 표지). */
function SecHead({ title, who, can, children }) {
  return (
    <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
      <b>{title}</b>
      <span className="muted" style={{ fontSize: 12 }}>바꿀 수 있는 사람: {who}{can === false ? ' — 이 계정은 조회만 합니다' : ''}</span>
      <span style={{ flex: 1 }} />
      {children}
    </div>
  );
}

/** 법인 고르기 — 고르면 주소에 싣는다(새로 고침 · 공유해도 같은 법인). */
function CorpPick({ corps, corp, section, corpName }) {
  return (
    <Select className="select" value={corp} onChange={(e) => go(svcInvHashOf('settings', section, e.target.value))} style={{ maxWidth: 260 }} aria-label="법인">
      {!corp ? <option value="">법인 선택…</option> : null}
      {corps.map((c) => <option key={c.vcenterId} value={c.vcenterId}>{shortCorp(corpName(c.vcenterId))}{c.orphan ? ' (등록 해제)' : c.writable ? '' : ' (조회 전용)'}</option>)}
    </Select>
  );
}

export default function SvcInvSettings({ d, route, op, busy, corpName, writableOf, servicesOf, children = null }) {
  const corps = d?.corps || [];
  const section = route.section || SETTINGS_SECTIONS[0][0];
  // 법인을 쓰는 절(규칙 · 폴더) — 주소의 법인이 보이는 범위에 없으면(지워짐 · 범위 밖) 쓰기 가능한 첫 법인 → 첫 법인
  const corpIn = corps.some((c) => c.vcenterId === route.corp) ? route.corp : '';
  const corp = corpIn || corps.find((c) => c.writable && !c.orphan)?.vcenterId || corps[0]?.vcenterId || '';
  const corpRow = corps.find((c) => c.vcenterId === corp) || null;
  const [label, who] = (SETTINGS_SECTIONS.find(([k]) => k === section) || SETTINGS_SECTIONS[0]).slice(1);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div className="card" style={{ padding: '10px 14px', borderLeft: '3px solid var(--accent-2)' }}>
        <div className="flex wrap gap" style={{ alignItems: 'center' }}>
          <span style={{ fontSize: 13, minWidth: 0 }}><a className="svcinv-a" href={svcInvHashOf('main')}>서비스 인벤토리</a> <span className="muted">›</span> <b>설정</b></span>
          <span style={{ flex: 1 }} />
          <a className="logout-btn" style={{ ...btn, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }} href={svcInvHashOf('main')}>← 목록으로</a>
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>한 번 정해 두면 매일 보지 않는 것을 모았습니다. 바꾼 내용은 감사 로그에 남고 다음 판정부터 반영됩니다.{d?.scoped ? ' 범위가 지정된 계정이라 자기 법인만 보입니다.' : ''}</div>
      </div>
      {children}{/* 작업 결과 · 재조회 실패 · 저장 대기 띠(본 화면과 같은 것 — SvcInventory.jsx banners) */}
      <div className="svcinv-set">
        <nav className="card svcinv-set-nav" aria-label="서비스 인벤토리 설정 항목">
          {SETTINGS_SECTIONS.map(([k, l, w]) => (
            <a key={k} href={svcInvHashOf('settings', k, k === 'rules' || k === 'folders' ? corpIn : '')} aria-current={section === k ? 'page' : undefined} className={`svcinv-set-item${section === k ? ' on' : ''}`}>
              <b>{l}</b><span>{w}</span>
            </a>
          ))}
        </nav>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          {section === 'rules' ? (
            <>
              <div className="card flex wrap gap" style={{ padding: '10px 14px', alignItems: 'center' }}>
                <b>{label}</b><span className="muted" style={{ fontSize: 12 }}>바꿀 수 있는 사람: {who}</span>
                <span style={{ flex: 1 }} />
                {corps.length ? <CorpPick corps={corps} corp={corp} section="rules" corpName={corpName} /> : null}
              </div>
              {!corps.length ? <div className="card muted" style={{ padding: 14 }}>보이는 법인이 없습니다.</div> : (
                <RulesView corp={corp} corpRow={corpRow} servicesOf={servicesOf} writable={!!corpRow?.writable && !corpRow?.orphan} op={op} busy={busy}
                  canFleet={!!d.canFleet} tagCategory={d.settings?.tagCategory} corpName={corpName} bmUnread={!!d.meta?.bmFoldersUnread} />
              )}
            </>
          ) : null}
          {section === 'globals' ? <GlobalsSection d={d} op={op} busy={busy} corpName={corpName} writableOf={writableOf} label={label} who={who} /> : null}
          {section === 'folders' ? <FoldersSection corps={corps} corp={corp} corpRow={corpRow} servicesOf={servicesOf} op={op} busy={busy} corpName={corpName} label={label} who={who} /> : null}
          {section === 'tags' ? <TagsSection d={d} corps={corps} op={op} busy={busy} corpName={corpName} label={label} who={who} /> : null}
          {section === 'maint' ? <MaintSection d={d} corps={corps} op={op} busy={busy} corpName={corpName} label={label} who={who} /> : null}
        </div>
      </div>
    </div>
  );
}

/**
 * 전역 서비스 — 목록 · 추가 · 수정 · 삭제(전체 범위 관리자 — 서버 FLEET_OPS 와 같은 게이트 · 화면은 d.canFleet) +
 * 법인 전용 서비스(전역 연결 없음)를 전역에 연결(그 법인 쓰기 범위 — 서버 service.update).
 */
function GlobalsSection({ d, op, busy, corpName, writableOf, label, who }) {
  const [adding, setAdding] = useState(false);
  const [ng, setNg] = useState({ name: '', tier: '2', owner: '' });
  const [linkPick, setLinkPick] = useState({});
  const globals = d.global?.globals || [];
  const unlinked = d.global?.unlinked || [];
  return (
    <>
      <div className="card" style={{ minWidth: 0 }}>
        <SecHead title={`${label} ${globals.length}개`} who={who} can={!!d.canFleet}>
          {d.canFleet && !adding ? <button type="button" className="logout-btn" style={btn} onClick={() => setAdding(true)}>＋ 전역 서비스</button> : null}
        </SecHead>
        {d.canFleet && adding ? (
          <div className="flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center', background: 'var(--panel-2)' }}>
            <input className="input" autoFocus value={ng.name} onChange={(e) => setNg({ ...ng, name: e.target.value })} placeholder="새 전역 서비스(예: DB)" aria-label="새 전역 서비스 이름" style={{ minWidth: 0, flex: '1 1 160px', maxWidth: 260 }} />
            <Select className="select" sort={false} value={ng.tier} onChange={(e) => setNg({ ...ng, tier: e.target.value })} style={{ maxWidth: 90 }} aria-label="등급"><option value="1">등급 1</option><option value="2">등급 2</option><option value="3">등급 3</option></Select>
            <input className="input" value={ng.owner} onChange={(e) => setNg({ ...ng, owner: e.target.value })} placeholder="전역 담당자" aria-label="전역 담당자" style={{ minWidth: 0, flex: '1 1 140px', maxWidth: 220 }} />
            <button type="button" className="login-btn" style={btn} disabled={busy || !ng.name.trim()} onClick={async () => { const r = await op({ op: 'global.add', name: ng.name, tier: Number(ng.tier), owner: ng.owner }, `전역 서비스 ‘${ng.name}’ 을 만들었습니다.`); if (r) { setNg({ name: '', tier: '2', owner: '' }); setAdding(false); } }}>추가</button>
            <button type="button" className="logout-btn" style={btn} onClick={() => { setAdding(false); setNg({ name: '', tier: '2', owner: '' }); }}>취소</button>
          </div>
        ) : null}
        {!globals.length ? <div className="muted" style={{ padding: 14, fontSize: 13 }}>전역 서비스가 아직 없습니다. {d.canFleet ? '‘＋ 전역 서비스’ 로 만들고, 아래에서 법인 서비스를 연결하십시오.' : '전체 범위 관리자가 만듭니다.'}</div> : (
          <STable className="table svcinv-t" minWidth={620}>
            <thead><tr><th>전역 서비스</th><th>등급</th><th>법인</th><th>구성원</th>{d.canFleet ? <th data-nosort>수정 · 삭제</th> : null}</tr></thead>
            <tbody>{globals.map((g) => (
              <tr key={g.id}>
                <td data-sort={g.name} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 280 }}><b>{g.name}</b><div className="svcinv-sub">{g.owner ? `담당 ${g.owner}` : '전역 담당자 미지정'}{g.note ? ` · ${g.note}` : ''}</div></td>
                <td data-sort={g.tier}><TierBadge tier={g.tier} /></td>
                <td data-sort={g.corps.length}>{g.corps.length}</td>
                <td data-sort={g.stat?.n?.total ?? ''} title={partialText(g.partial) ? `${partialText(g.partial)} — 합계가 지금 값이 아니거나 빠진 법인이 있습니다` : undefined}>{g.stat?.n?.total ?? '—'}{partialText(g.partial) ? <span className="muted">+?</span> : null}</td>
                {d.canFleet ? <td style={{ whiteSpace: 'normal' }}><GlobalEdit g={g} op={op} busy={busy} /></td> : null}
              </tr>
            ))}</tbody>
          </STable>
        )}
      </div>
      <div className="card" style={{ minWidth: 0 }}>
        <SecHead title={`법인 전용 서비스 ${unlinked.length}개`} who="그 법인 쓰기 범위">
          {unlinked.some((u) => u.suggest) ? <span className="muted" style={{ fontSize: 12 }}>이름이 같은 전역이 있으면 제안합니다</span> : null}
        </SecHead>
        {!unlinked.length ? <div className="muted" style={{ padding: 14, fontSize: 13 }}>전역 연결이 없는 법인 서비스가 없습니다.</div> : (
          <>
            {unlinked.slice(0, 200).map((u) => {
              const can = writableOf(u.corp);
              const k = u.id; const v = linkPick[k] ?? (u.suggest || '');
              return (
                <div key={k} className="flex wrap gap" style={{ padding: '6px 14px', alignItems: 'center', fontSize: 12, borderBottom: '1px solid var(--border-soft)' }}>
                  <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}><b>{u.name}</b> <span className="muted">· {shortCorp(corpName(u.corp))} · {u.n}대</span></span>
                  {can && globals.length ? (
                    <>
                      <Select className="select" value={v} onChange={(e) => setLinkPick((p) => ({ ...p, [k]: e.target.value }))} style={{ maxWidth: 180, padding: '3px 6px', fontSize: 12 }} aria-label={`‘${u.name}’ 을 연결할 전역 서비스`}>
                        <option value="">전역에 연결…</option>{globals.map((g) => <option key={g.id} value={g.id}>{g.name}{u.suggest === g.id ? ' (제안)' : ''}</option>)}
                      </Select>
                      <button type="button" className="logout-btn" style={btn} disabled={busy || !v} onClick={() => op({ op: 'service.update', corp: u.corp, id: u.id, globalId: v }, `‘${u.name}’(${corpName(u.corp)}) 을 전역 ‘${globals.find((g) => g.id === v)?.name}’ 에 연결했습니다.`)}>연결</button>
                    </>
                  ) : <span className="muted">{!can ? '조회 전용' : '전역 서비스가 없습니다'}</span>}
                </div>
              );
            })}
            {unlinked.length > 200 ? <div className="muted" style={{ padding: '6px 14px 10px', fontSize: 12 }}>… 외 {unlinked.length - 200}개(본 화면에서 서비스의 ‘편집’ › 속성 › 전역 서비스로도 연결합니다)</div> : null}
          </>
        )}
      </div>
    </>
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
      <div className="flex wrap gap" style={{ alignItems: 'center', minWidth: 0 }}>
        <input className="input" autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="전역 서비스명" aria-label="전역 서비스명" style={{ minWidth: 0, flex: '1 1 140px', maxWidth: 200 }} />
        <Select className="select" sort={false} value={v.tier} onChange={(e) => setV({ ...v, tier: e.target.value })} style={{ maxWidth: 90 }} aria-label="등급"><option value="1">등급 1</option><option value="2">등급 2</option><option value="3">등급 3</option></Select>
        <input className="input" value={v.owner} onChange={(e) => setV({ ...v, owner: e.target.value })} placeholder="전역 담당자" aria-label="전역 담당자" style={{ minWidth: 0, flex: '1 1 120px', maxWidth: 180 }} />
        <input className="input" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="메모" aria-label="메모" style={{ minWidth: 0, flex: '1 1 140px', maxWidth: 220 }} />
        <button type="button" className="login-btn" style={btn} disabled={busy || !v.name.trim()} onClick={async () => { const r = await op({ op: 'global.update', id: g.id, name: v.name, tier: Number(v.tier), owner: v.owner, note: v.note }, `전역 서비스 ‘${v.name}’ 을(를) 저장했습니다.`); if (r) setMode(''); }}>저장</button>
        <button type="button" className="logout-btn" style={btn} onClick={() => { setMode(''); setV({ name: g.name, tier: String(g.tier), owner: g.owner || '', note: g.note || '' }); }}>취소</button>
      </div>
    );
  }
  if (mode === 'remove') {
    const n = g.services?.length || 0;
    return (
      <div className="flex wrap gap" style={{ alignItems: 'center', minWidth: 0, padding: '6px 8px', border: '1px solid var(--amber)', borderRadius: 6 }}>
        <span style={{ fontSize: 12, flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}>전역 서비스 <b>{g.name}</b> 을(를) 지웁니다 — 연결된 법인 서비스 <b>{n}</b>개는 그대로 남고 전역 연결만 풀립니다(구성원·규칙·고정은 바뀌지 않습니다).</span>
        <button type="button" className="login-btn" style={btn} disabled={busy} onClick={async () => { const r = await op({ op: 'global.remove', id: g.id }, `전역 서비스 ‘${g.name}’ 을(를) 지웠습니다(법인 서비스 ${n}개는 연결만 풀림).`); if (r) setMode(''); }}>지우기</button>
        <button type="button" className="logout-btn" style={btn} onClick={() => setMode('')}>취소</button>
      </div>
    );
  }
  return (
    <span className="flex wrap gap">
      <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setMode('edit')}>수정</button>
      <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setMode('remove')}>삭제…</button>
    </span>
  );
}

/**
 * 폴더 — 화면용 묶음(판정 · 고정에는 영향이 없다). 만들기 · 이름 바꾸기(같은 위치 · 아래 경로도 함께) · 삭제(서비스가 있으면 한 단계 걷어 내고 위로 올림).
 * 서버 연산은 예전 툴바와 같다(folder.add · folder.rename · folder.remove + expect — 그 사이 바뀌면 409).
 */
function FoldersSection({ corps, corp, corpRow, servicesOf, op, busy, corpName, label, who }) {
  const [form, setForm] = useState(null);   // { kind: 'add' | 'rename' | 'remove', path?, v? }
  useEffect(() => { setForm(null); }, [corp]);
  const writable = !!corpRow?.writable && !corpRow?.orphan;
  const svcs = corp ? servicesOf(corp) : [];
  const rows = [];
  if (corpRow) {
    const walk = (node) => { for (const ch of node.children) { rows.push(ch); walk(ch); } };
    walk(folderTreeOf(corpRow, svcs));
  }
  const svcN = (p) => svcs.filter((x) => x.path === p || String(x.path || '').startsWith(`${p}\\`)).length;
  const parentOf = (p) => (p.includes('\\') ? p.slice(0, p.lastIndexOf('\\')) : '');
  return (
    <div className="card" style={{ minWidth: 0 }}>
      <SecHead title={label} who={who} can={corpRow ? writable : undefined}>
        {corps.length ? <CorpPick corps={corps} corp={corp} section="folders" corpName={corpName} /> : null}
        {writable ? <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setForm(form?.kind === 'add' ? null : { kind: 'add', v: '' })}>＋ 폴더</button> : null}
      </SecHead>
      <div className="muted" style={{ padding: '8px 14px 0', fontSize: 12 }}>폴더는 화면용 묶음입니다 — 판정 · 고정에는 영향이 없습니다. 경로 구분자 \ · 최대 10단계.{corpRow?.orphan ? ' 이 vCenter 는 등록이 해제돼 바꿀 수 없습니다(유지 관리에서 정리).' : ''}</div>
      {form?.kind === 'add' && writable ? (
        <div className="flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center' }}>
          <input className="input" autoFocus value={form.v} onChange={(e) => setForm({ ...form, v: e.target.value })} placeholder="업무\개발" aria-label="새 폴더 경로" style={{ maxWidth: 260 }} />
          <button type="button" className="login-btn" style={btn} disabled={busy || !String(form.v || '').trim()} onClick={async () => { const r = await op({ op: 'folder.add', corp, path: form.v }, `폴더 ‘${form.v}’ 을 만들었습니다.`); if (r) setForm(null); }}>만들기</button>
          <button type="button" className="logout-btn" style={btn} onClick={() => setForm(null)}>취소</button>
        </div>
      ) : null}
      {!corpRow ? <div className="muted" style={{ padding: 14 }}>보이는 법인이 없습니다.</div> : !rows.length ? <div className="muted" style={{ padding: 14 }}>{shortCorp(corpName(corp))} 에 폴더가 없습니다 — 서비스는 법인 루트에 있습니다.</div> : (
        <div style={{ padding: '6px 0' }}>
          {rows.map((ch) => {
            const n = svcN(ch.path);
            const on = form && form.path === ch.path;
            return (
              <div key={ch.path} style={{ borderBottom: '1px solid var(--border-soft)' }}>
                <div className="flex wrap gap" style={{ padding: '6px 14px', alignItems: 'center', fontSize: 13 }}>
                  <span style={{ paddingLeft: ch.depth * 14, flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}>📁 <b>{ch.name}</b> <span className="muted" style={{ fontSize: 12 }}>· 서비스 {n} · 구성원 {ch.n}</span></span>
                  {writable ? (
                    <span className="flex wrap gap">
                      <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setForm(on && form.kind === 'rename' ? null : { kind: 'rename', path: ch.path, v: ch.name })}>이름 바꾸기</button>
                      <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setForm(on && form.kind === 'remove' ? null : { kind: 'remove', path: ch.path })}>삭제…</button>
                    </span>
                  ) : null}
                </div>
                {on && form.kind === 'rename' && writable ? (
                  <div className="flex wrap gap" style={{ padding: '6px 14px 8px', background: 'var(--panel-2)', alignItems: 'center' }}>
                    <span className="muted" style={{ fontSize: 12 }}>‘{ch.path}’ 새 이름(같은 위치 · 아래 하위 폴더·서비스 {n}개 경로도 함께)</span>
                    <input className="input" autoFocus value={form.v || ''} onChange={(e) => setForm({ ...form, v: e.target.value })} placeholder="새 폴더 이름" aria-label="새 폴더 이름" style={{ maxWidth: 220 }} />
                    <button type="button" className="login-btn" style={btn} disabled={busy || !String(form.v || '').trim()} onClick={async () => { const r = await op({ op: 'folder.rename', corp, path: ch.path, name: form.v }, `폴더 이름을 ‘${form.v}’ 로 바꿨습니다.`); if (r) setForm(null); }}>저장</button>
                    <button type="button" className="logout-btn" style={btn} onClick={() => setForm(null)}>취소</button>
                  </div>
                ) : null}
                {on && form.kind === 'remove' && writable ? (
                  <div className="flex wrap gap" style={{ padding: '6px 14px 8px', background: 'var(--panel-2)', alignItems: 'center', borderLeft: '3px solid var(--amber)' }}>
                    <span style={{ fontSize: 12, flex: '1 1 260px', minWidth: 0 }}>{n
                      ? <>폴더 ‘{ch.path}’ 아래에 서비스 <b>{n}</b>개가 있습니다 — 이 폴더 한 단계만 걷어 내고 그 아래(하위 폴더·서비스)를 ‘{parentOf(ch.path) || '(루트)'}’ 로 올립니다. 서비스·구성원·규칙·고정은 그대로입니다.</>
                      : <>빈 폴더 ‘{ch.path}’ 을(를) 지웁니다(아래 빈 하위 폴더 포함).</>}</span>
                    <button type="button" className="login-btn" style={btn} disabled={busy} onClick={async () => { const r = await op({ op: 'folder.remove', corp, path: ch.path, expect: n, ...(n ? { moveUp: true } : {}) }, n ? `폴더 ‘${ch.path}’ 을 걷어 내고 서비스 ${n}개를 한 단계 위로 올렸습니다.` : `폴더 ‘${ch.path}’ 을 지웠습니다.`); if (r) setForm(null); }}>{n ? '걷어 내기' : '지우기'}</button>
                    <button type="button" className="logout-btn" style={btn} onClick={() => setForm(null)}>취소</button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** 전역 태그 카테고리(전체 범위 관리자 — 서버 settings.tagCategory) · 법인별 사용 여부는 소속 규칙 절에서 법인마다 켠다. */
function TagsSection({ d, corps, op, busy, corpName, label, who }) {
  const cur = d.settings?.tagCategory || '';
  const [v, setV] = useState(cur);
  useEffect(() => { setV(cur); }, [cur]);
  const on = corps.filter((c) => c.tagEnabled);
  return (
    <div className="card" style={{ minWidth: 0 }}>
      <SecHead title={label} who={who} can={!!d.canFleet} />
      <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
        <div className="muted" style={{ fontSize: 12 }}>vSphere 태그로 소속을 정할 때 쓰는 카테고리입니다(판정 순서 4번째 · 선택). 비우면 태그 규칙을 끕니다. 법인마다 ‘이 법인에서 태그 규칙 사용’ 을 켜야 그 법인에 쓰입니다.</div>
        {d.canFleet ? (
          <div className="flex wrap gap" style={{ alignItems: 'center' }}>
            <input className="input" value={v} onChange={(e) => setV(e.target.value)} placeholder="예: Service (비우면 태그 규칙 끔)" aria-label="전역 태그 카테고리" style={{ maxWidth: 240 }} />
            <button type="button" className="login-btn" style={btn} disabled={busy || v === cur} onClick={() => op({ op: 'settings.tagCategory', value: v }, `태그 카테고리를 ‘${v || '(없음)'}’ 로 정했습니다.`)}>저장</button>
          </div>
        ) : <div>전역 태그 카테고리: <b>{cur || '(정하지 않음)'}</b></div>}
        <div className="muted" style={{ fontSize: 12 }}>태그 규칙을 켠 법인 {on.length}곳{on.length ? `: ${on.slice(0, 12).map((c) => shortCorp(corpName(c.vcenterId))).join(', ')}${on.length > 12 ? ` 외 ${on.length - 12}곳` : ''}` : ''} — <a className="svcinv-a" href={svcInvHashOf('settings', 'rules')}>소속 규칙</a>에서 법인마다 켭니다.</div>
      </div>
    </div>
  );
}

/** 유지 관리 — 등록 해제된 vCenter 의 법인 항목 정리(전체 범위 관리자 — 서버 fleetAdmin) · 저장소 초기화 안내. */
function MaintSection({ d, corps, op, busy, corpName, label, who }) {
  const orphans = corps.filter((c) => c.orphan);
  return (
    <div className="card" style={{ minWidth: 0 }}>
      <SecHead title={label} who={who} can={!!d.canFleet} />
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border-soft)' }}>
        <b style={{ fontSize: 13 }}>등록 해제된 vCenter 의 법인 항목(서비스 · 규칙 · 고정) 정리</b>
        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>지금 {orphans.length}곳{orphans.length ? '' : ' — 정리할 것이 없습니다'}. 등록 해제된 법인은 쓰기가 모두 막히고 여기서만 지웁니다.</div>
        {orphans.map((c) => (
          <div key={c.vcenterId} style={{ marginTop: 8 }}>
            <div style={{ fontSize: 13 }}><b>{shortCorp(corpName(c.vcenterId))}</b></div>
            <OrphanBar corp={c.vcenterId} corpName={corpName} canFleet={!!d.canFleet} busy={busy} op={op} />
          </div>
        ))}
      </div>
      <div style={{ padding: '10px 14px' }}>
        <b style={{ fontSize: 13 }}>저장소 초기화</b>
        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{d.meta?.storeUnsaved ? '파일은 읽었지만 아직 저장하지 못한 변경이 있습니다(위 붉은 띠). ' : '지금 정상입니다. '}저장소 파일을 읽지 못하면 서비스 인벤토리를 열 때 이 화면 대신 오류 화면이 뜨고, 초기화 단추는 그 화면에 있습니다(전체 범위 관리자).</div>
      </div>
    </div>
  );
}

/**
 * 등록 해제된 vCenter 의 법인 행(5차 반증 R2 — v3.101 에 본 화면 툴바에서 옮김) — 법인 쓰기는 전부 막히고(서버 404), 전체 범위 관리자만 '법인 항목 정리' 로 지운다.
 * 먼저 지울 개수를 받아(dry) 보여 주고, 두 번째 누름으로 지운다.
 */
function OrphanBar({ corp, corpName, canFleet, busy, op }) {
  const [plan, setPlan] = useState(null);
  const [err, setErr] = useState('');
  const cur = useRef(corp);
  useEffect(() => { cur.current = corp; setPlan(null); setErr(''); }, [corp]);
  const c = plan?.counts;
  return (
    <span className="flex wrap gap" style={{ alignItems: 'center', fontSize: 12, minWidth: 0 }}>
      <span className="muted">이 vCenter 는 등록이 해제됐습니다 — 서비스·규칙·고정만 남아 있어 바꿀 수 없습니다.</span>
      {!canFleet ? <span className="muted">정리는 전체 범위 관리자가 합니다.</span> : !plan ? (
        <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={async () => {
          setErr('');
          const asked = corp;   // 늦게 온 응답은 버린다 — 응답 전에 다른 법인을 고르면 그 법인 화면에 이 개수를 띄우지 않는다(5차 1차 반증 7)
          try { const r = await postJson('/tools/svc-inventory/op', { op: 'corp.purge', corp: asked, dry: true }); if (cur.current !== asked) return; if (r?.ok) setPlan(r.result); else setErr(r?.reason || '개수를 읽지 못했습니다.'); }
          catch (e) { if (cur.current === asked) setErr(opErrorText(e)); }
        }}>법인 항목 정리…</button>
      ) : (
        <>
          <span>서비스 {c.services} · 폴더 {c.folders} · 폴더 규칙 {c.folderRules} · 별칭 {c.aliases} · 이름 규칙 {c.nameRules}{c.bmFolderRules != null ? ` · 물리서버 폴더 규칙 ${c.bmFolderRules}` : ''} · 고정 {c.pins} 를 지웁니다. 되돌릴 수 없습니다(서비스·규칙은 설정 변경 백업에 남고, 고정은 남지 않을 수 있습니다).</span>
          <button type="button" className="logout-btn" style={{ ...btn, color: 'var(--red)' }} disabled={busy || plan.corp !== corp} onClick={async () => { const r = await op({ op: 'corp.purge', corp, expect: plan.counts }, `${corpName(corp)} 의 법인 항목을 정리했습니다.`); if (r) setPlan(null); }}>지우기</button>
          <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setPlan(null)}>취소</button>
        </>
      )}
      {err ? <span style={{ color: 'var(--red)' }}>{err}</span> : null}
    </span>
  );
}
