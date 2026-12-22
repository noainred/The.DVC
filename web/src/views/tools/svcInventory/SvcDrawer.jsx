/**
 * 서비스 판(v3.101 서비스 상세 드로어 → v3.117 시안 충실 — docs/design/svc-inventory-simplify B_Main 오른쪽 판 · B_Narrow 전체 화면 판).
 *   넓은 화면: 표 오른쪽에 붙는 420px 판(열면 트리를 접는다 — 사용자 결정 '열면 트리 접기'). 모달이 아니다(뒤의 표를 그대로 쓴다).
 *   좁은 화면: 화면 전체를 덮는 판 — ← 와 브라우저 뒤로 가기가 같은 동작. 판을 연 상태는 주소('…/svc/<id>')가 정본이고(v3.117 반증 2 재설계 — 본 화면
 *   panelUrlStep), 넓은 화면도 같은 규칙이다(뒤로 가기 = 판 닫기 · 새로고침 = 그 판).
 *   머리: 이름 · 등급 · ✕(좁은 화면은 ←) · '법인 › 폴더 · 전역 서비스 X 에 연결' · [편집][한 대씩 고정][구성원 CSV](좁은 화면은 CSV 없음).
 *   탭 셋: 개요(타일 3 · 호스트 · 부품 장애 · 백업 24h · 담당자 · 왜 이 서비스인가) · 구성원 · 속성(읽기 — '편집' 을 누르면 입력 · 맨 아래 '서비스 삭제…').
 *   조회 전용 계정은 편집 단추가 없다(제안 5). 저장하면 읽기 상태로 돌아간다(판은 열린 채).
 * ⚠ 판정은 서버가 한다 — 개요는 서비스 행(s.stat)에 이미 있는 값만 그린다 · 소속 근거의 규칙 목록은 법인 행에서 고르기만(rulesForService).
 * ⚠ 구성원은 탭을 열 때만 묻는다(MembersPanel — 늦게 온 이전 응답은 버린다 · 폴링 없음).
 * ⚠ 훅은 전부 조기 return 위(React #310 사고 규약).
 * ⚠ 속성 탭은 탭을 바꿔도 내리지 않는다(가린다) — 고치던 값이 말없이 사라지지 않게. 저장하지 않은 편집이 있으면 닫기(✕ · ← · Esc · 뒤로 가기 · 다른 서비스 열기 ·
 *   트리 고르기 · 보는 방식 바꾸기 · 이 도구 화면 안의 링크 — 머리 '설정' · 정리할 것 링크 · 판 안 '규칙은 설정' · '특수 기능')는 묻는다 —
 *   본 화면은 closeRef(= leaveOk)로 같은 확인을 탄다(모달이 아니라 포커스 가둠 대신 · 링크는 본 화면 뿌리의 클릭 가로채기 하나가 묻는다).
 * ⚠ 판이 다시 그려져도(넓은 ↔ 좁은 화면 전환 등 — 판의 부모가 바뀐다) 편집 초안은 남는다: 본 화면이 서비스별 초안(draft — 편집 상태 · 입력값)을
 *   보관하고 판은 그것으로 시작한다(v3.117 반증 1 — 예전에는 다시 그려지면 고치던 값이 말없이 사라지고 저장 뒤 읽기 상태가 다시 편집으로 열렸다).
 * ⚠ Esc 는 판 안에 포커스가 있거나 판 밖의 입력 · 메뉴가 Esc 를 쓰지 않을 때만 닫는다(판 밖 찾기 칸 · 새로고침 메뉴의 Esc 가 판까지 닫았다 — 반증 8).
 * ⚠ 열 때 포커스를 판으로 · 닫을 때 원래 자리로(VmDrawer 와 같은 규약 — 5축 2).
 * ⚠ 다른 도구로 떠나는 해시 이동(포탈 사이드바 · Ctrl+K)은 막지 못한다 — 포탈 라우터가 이동을 취소할 수 없다(그때 편집은 사라진다 · 알려진 한계).
 */
import React, { useEffect, useRef, useState } from 'react';
import Select from '../../../components/Select.jsx';
import { canCsv, downloadFile } from '../../../api.js';
import { MembersPanel } from './parts.jsx';
import {
  TIER_TEXT, SRC_LABEL, srcSummary, srcLine, heldText, rulesForService, svcInvHashOf, heldOfCorp, svcHostsOf, folderText, pctText, faultsView, backupLine, FAULT_REASON,
  svcCsvNameOf, opErrorText,
} from '../svcInventoryText.js';
import { numOrNull } from '../../../numOrNull.js';

const shortCorp = (n) => String(n || '').replace(/^vcenter-/, '');
const n0v = (x) => Math.max(0, numOrNull(x) ?? 0);   // 못 읽음 · 빈 값은 0 으로 보이지 않고 아예 빠진다(> 0 일 때만 적는다)
const DRAWER_TABS = Object.freeze([['overview', '개요'], ['members', '구성원'], ['attr', '속성']]);

export default function SvcDrawer({ s, d, tab, setTab, writable, op, busy, folderOptions, loadedAt, corpName, onClose, onDeleted, onPin, reloadKey, layered = false,
  narrow = false, editKey = 0, closeRef = null, onGlobal = null, onNote = null, draft = null }) {
  const corpRow = (d.corps || []).find((c) => c.vcenterId === s.corp) || null;
  const stale = (d.meta?.unreadCorps || []).includes(s.corp);
  const held = heldOfCorp(d.corps, s.corp);   // 표 행 · 카드와 같은 판정 코어(반증 2 결함 5)
  const st = s.stat;
  const global = (d.global?.globals || []).find((g) => g.id === s.globalId) || null;
  const rootRef = useRef(null);
  const backRef = useRef(null);
  const dirtyRef = useRef(false);   // 속성 탭에 저장하지 않은 편집이 있는가(AttrCard 가 알려 준다)
  // 편집 상태 — 본 화면이 보관한 초안이 있으면 그것으로(다시 그려진 판), 없으면 행 '편집'(editKey > 0)으로 열었는지로
  const [editing, setEditing] = useState(() => {
    if (draft && typeof draft.editing === 'boolean') return !!writable && draft.editing;
    if (draft) draft.editKey = editKey;   // 이 판이 처음 본 editKey — 다시 그려질 때 같은 값으로 편집을 다시 켜지 않게
    return !!writable && editKey > 0;
  });
  // 행 '편집' 을 다시 누르면(같은 서비스) 편집 상태로 — 본 화면이 editKey 를 올린다(제안 14). 다시 그려진 판은 이미 본 editKey 로 켜지 않는다(반증 1 추정 — 저장 뒤 읽기 상태 유지)
  useEffect(() => {
    if (editKey > 0 && writable && (!draft || draft.editKey !== editKey)) setEditing(true);
    if (draft) draft.editKey = editKey;
  }, [editKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (draft) draft.editing = editing; }, [editing, draft]);
  useEffect(() => { if (!writable) setEditing(false); }, [writable]);
  useEffect(() => {
    backRef.current = typeof document !== 'undefined' ? document.activeElement : null;
    try { rootRef.current?.focus({ preventScroll: true }); } catch { /* 시험 환경 */ }
    return () => { try { backRef.current?.focus?.({ preventScroll: true }); } catch { /* 사라진 요소 */ } };
  }, []);
  // 처리 중(busy — 모든 쓰기가 같이 쓴다)이면 '저장하지 않은' 이라고 단정하지 않는다(재반증 4c · 반증 3회차 4):
  //   저장을 눌러 보낸 경우와 다른 처리가 도는 중 고친 경우 둘 다 참이 되게 — 보낸 처리는 계속되고, 아직 보내지 않은 편집만 사라진다.
  const leaveOk = () => !dirtyRef.current || window.confirm(busy
    ? '처리 중인 작업이 있습니다 — 닫아도 그 처리는 계속되고 결과는 화면 위 알림에 보입니다. 아직 보내지 않은 속성 편집은 사라집니다. 닫을까요?'
    : '저장하지 않은 속성 편집이 있습니다. 닫으면 사라집니다. 닫을까요?');
  // 본 화면이 판 밖의 동작(뒤로 가기 · 다른 서비스 · 트리 · 보는 방식)으로 판을 바꾸기 전에 묻는 확인 — 판이 살아 있는 동안만
  useEffect(() => {
    if (!closeRef) return undefined;
    closeRef.current = () => leaveOk();
    return () => { if (closeRef.current) closeRef.current = null; };
  });
  const requestClose = () => { if (leaveOk()) onClose(s.id); };
  const closeNow = useRef(requestClose); closeNow.current = requestClose;
  // Esc — window 에서 듣되(판은 모달이 아니다) 판 밖의 입력 칸 · 그 자리에서 Esc 를 쓴 것(메뉴가 preventDefault)은 건드리지 않는다.
  //   위에 다른 창(한 대씩 고정 — layered)이 떠 있으면 그 창이 Esc 를 받는다. IME 조합 중의 Esc 는 조합 취소다.
  useEffect(() => {
    if (layered) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      const a = typeof document !== 'undefined' ? document.activeElement : null;
      const inPanel = !!(a && rootRef.current && rootRef.current.contains(a));
      if (!inPanel && a && typeof a.matches === 'function' && a.matches('input, textarea, select, [contenteditable="true"], [role="menu"] *, [role="listbox"] *')) return;
      e.preventDefault();
      closeNow.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layered]);
  const startEdit = () => { setEditing(true); setTab('attr'); };
  const csv = () => downloadFile(`/tools/svc-inventory.csv?service=${encodeURIComponent(s.id)}`, svcCsvNameOf(s.id)).catch((e) => onNote?.({ ok: false, text: opErrorText(e) }));
  const tier = s.tier ? <span className={`svi-tier t${s.tier}`} title={TIER_TEXT[s.tier] || ''}>등급 {s.tier}</span> : null;
  const where = `${shortCorp(corpName(s.corp))}${corpRow?.orphan ? '(등록 해제)' : ''} › ${folderText(s.path)}`;

  // 개요 값
  const cpu = numOrNull(st.usage?.cpu); const mem = numOrNull(st.usage?.mem);
  const miss = n0v(st.usage?.unread) + n0v(st.usage?.stale);
  const missTitle = miss ? `못 읽었거나 오래된 서버 ${miss}대는 평균에서 뺐습니다` : undefined;
  const hosts = svcHostsOf(st, held);   // 보류 법인은 호스트를 센 적이 없다 — 0 이 아니라 모름
  const fv = faultsView(st.faults, d.meta?.faults?.available);
  const faultText = stale ? '모름(엣지 보고가 오래됨)' : !fv ? `모름 — ${FAULT_REASON[d.meta?.faults?.reason] || '장애 수를 모릅니다'}` : `${fv.member.toLocaleString()}${fv.host ? ` · 영향 호스트 ${fv.host.toLocaleString()}(공유)` : ''}${fv.unknown ? ` · 모름 ${fv.unknown}` : ''}`;
  const membersN = n0v(st.n?.total);

  return (
    <aside ref={rootRef} className={`svi-panel${narrow ? ' narrow' : ''}`} aria-label={`서비스 상세 — ${s.name}`} tabIndex={-1}>
      <div className="svi-ph">
        <div className="svi-ph-t">
          {narrow ? <button type="button" className="svi-back" aria-label="목록으로" title="목록으로(뒤로 가기와 같음)" onClick={requestClose}>←</button> : null}
          <b title={s.name}>{s.name}</b>
          {tier}
          {narrow ? null : <button type="button" className="svi-x" aria-label="닫기" title="닫기(Esc)" onClick={requestClose}>✕</button>}
        </div>
        <div className="svi-ph-s">
          {where} · {global ? (narrow ? <>전역 {global.name}</> : <>전역 서비스 {onGlobal ? <a href={svcInvHashOf()} data-svi-nav="own" onClick={(e) => { e.preventDefault(); onGlobal(global.id); }}>{global.name}</a> : global.name} 에 연결</>) : '이 법인 전용(전역 연결 없음)'}
        </div>
        {writable || canCsv() ? (
          <div className="svi-ph-b">
            {writable ? <button type="button" className="primary" disabled={busy} aria-pressed={editing} onClick={startEdit}>편집</button> : null}
            {writable && onPin ? <button type="button" disabled={busy} onClick={() => onPin(s)}>한 대씩 고정</button> : null}
            {!narrow && canCsv() ? <button type="button" onClick={csv}>구성원 CSV</button> : null}
          </div>
        ) : null}
      </div>
      <div className="svi-ptabs" role="tablist" aria-label="서비스 상세 보기">
        {DRAWER_TABS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {k === 'members' ? `${l} ${membersN.toLocaleString()}` : l}
          </button>
        ))}
      </div>
      <div className="svi-pb">
        {tab === 'overview' ? (
          <>
            <div className="svi-tiles">
              <div className="svi-tile" title={held ? `이 법인은 ${heldText(held)}이라 VM 을 아직 모릅니다(0 이 아닙니다)` : undefined}><div className="l">VM · BM</div><div className="v">{held ? '—' : n0v(st.n?.vm).toLocaleString()} · {n0v(st.n?.bm).toLocaleString()}</div>{held ? <div className="l">{heldText(held)}</div> : null}</div>
              <div className="svi-tile" title={missTitle}><div className="l">{narrow ? 'CPU' : 'CPU(가중)'}</div><div className="v">{pctText(cpu)}{miss && cpu != null ? '?' : ''}</div></div>
              <div className="svi-tile" title={missTitle}><div className="l">메모리</div><div className="v">{pctText(mem)}{miss && mem != null ? '?' : ''}</div></div>
            </div>
            <div className="svi-kv">
              <span>호스트</span><span>{hosts == null ? '—' : `${hosts.toLocaleString()}대`}</span>
              <span>부품 장애</span><span className={fv && fv.member > 0 && !stale ? 'svi-red' : undefined}>{faultText}</span>
              <span>백업 24h</span><span>{backupLine(st.backup, d.meta?.backup, narrow)}</span>
              <span>담당자</span><span>{s.owner || '미지정'}</span>
              {narrow ? <><span>소속 근거</span><span>{srcLine(st.src) || '—'}{st.drift ? <> · <span className="svi-red">드리프트 {st.drift}</span></> : null}</span></> : null}
              {/* 시안이 그리지 않는 상태는 있을 때만 한 줄씩(값이 없는 이유를 단정하지 않게) */}
              {held ? <><span>수집</span><span title="0 이 아닙니다">{heldText(held)} — 구성원을 아직 모릅니다</span></> : null}
              {!narrow && st.drift ? <><span>드리프트</span><span className="svi-red">{st.drift}대 — 고정과 자동 판정이 다릅니다(정리할 것에서 고릅니다)</span></> : null}
              {st.unchecked ? <><span>확인 안 됨</span><span className="svi-amber">{st.unchecked}대 — 윗 순위 입력을 못 읽어 자동 판정을 확인하지 못함(원인은 ‘확인할 것’)</span></> : null}
              {s.note ? <><span>메모</span><span>{s.note}</span></> : null}
            </div>
            {narrow ? null : <WhySection s={s} corpRow={corpRow} />}
          </>
        ) : null}
        {tab === 'members' ? (
          <MembersPanel title={s.name} sub="구성원" query={{ service: s.id }} reloadKey={reloadKey} compact
            emptyText={held ? `이 법인은 ${heldText(held)}이라 구성원을 아직 모릅니다(없는 것이 아닙니다).` : undefined} />
        ) : null}
        <div hidden={tab !== 'attr'}>
          <AttrCard key={s.id} s={s} d={d} writable={writable} editing={editing} setEditing={setEditing} op={op} busy={busy} folderOptions={folderOptions} loadedAt={loadedAt}
            global={global} onDeleted={onDeleted} onDirty={(x) => { dirtyRef.current = x; }} draft={draft} />
        </div>
      </div>
    </aside>
  );
}

/** 왜 이 서비스인가(소속 근거) — 구성원이 들어온 길(서버 집계 s.stat.src)마다 그 길의 규칙 값(법인 행에서 고름)과 대수. 시안 B_Main 판 아래 절. */
function WhySection({ s, corpRow }) {
  const list = srcSummary(s.stat?.src);
  const rules = rulesForService(corpRow, s.id);
  const valuesOf = (pred) => rules.filter(pred).map((r) => r.value);
  const KIND = {
    folder: { label: '폴더 규칙', vals: valuesOf((r) => r.kind === 'vCenter 폴더 접두') },
    bmfolder: { label: '물리서버 폴더', vals: valuesOf((r) => r.kind === '물리서버 폴더') },
    scan: { label: '스캔 라벨', vals: valuesOf((r) => r.kind === '스캔 라벨 별칭') },
    tag: { label: '태그', vals: valuesOf((r) => r.kind === '태그 별칭') },
    rule: { label: '이름 규칙', vals: valuesOf((r) => r.kind.startsWith('이름 ')) },
    pin: { label: '한 대씩 고정', vals: [] },
  };
  // 규칙 없이 이름으로 들어온 구성원(서버 집계 s.stat.byName — 스캔 라벨 · 태그 값 = 서비스 이름)
  const byName = s.stat?.byName || {};
  const rows = list.map((x) => {
    const k = KIND[x.k] || { label: SRC_LABEL[x.k] || x.k, vals: [] };
    const nameOnly = (x.k === 'scan' || x.k === 'tag') && !k.vals.length && n0v(byName[x.k]) ? ` ‘${s.name}’(이름이 같음)` : '';
    return { key: x.k, text: `${k.label}${k.vals.length ? ` ${k.vals.join(' · ')}` : nameOnly}`, mono: k.vals.length > 0, n: x.n };
  });
  // 이 서비스를 가리키지만 지금 들어온 구성원이 없는 규칙도 적는다(규칙이 있는데 0대 — 경로가 틀렸는지 보게)
  for (const [k, v] of Object.entries(KIND)) if (v.vals.length && !list.some((x) => x.k === k)) rows.push({ key: `${k}0`, text: `${v.label} ${v.vals.join(' · ')}`, mono: true, n: 0 });
  return (
    <div className="svi-why">
      <div className="svi-why-h">왜 이 서비스인가(소속 근거)</div>
      {!rows.length ? <div className="svi-sub">구성원이 없고 이 서비스를 가리키는 규칙도 없습니다 — 구성원은 고정, 또는 스캔 엔트리 라벨 · 태그 값이 서비스 이름과 같을 때 들어옵니다.</div> : rows.map((r) => (
        <div key={r.key} className="svi-why-r"><span className={r.mono ? 'mono' : undefined}>{r.text}</span><span>{r.n.toLocaleString()}대</span></div>
      ))}
      {/* 저장 안 한 편집 확인은 본 화면 뿌리의 링크 가로채기가 한다(이 링크 · 머리 '설정' · 정리할 것 링크가 같은 확인 — 두 번 묻지 않게) */}
      <a href={svcInvHashOf('settings', 'rules', s.corp)}>규칙은 설정 › 소속 규칙에서 →</a>
    </div>
  );
}

/**
 * 서비스 속성(제안 13) — 평소에는 읽기(이름 · 등급 · 담당자 · 메모 · 폴더 · 전역 서비스). 머리의 '편집' 을 누르면 입력으로 바뀌고 맨 아래에 '서비스 삭제…'.
 * 저장 동작은 예전 그대로(개명 별칭 확인 — 5차 반증 R3 · 재조회 실패 경고 — 8차 W1 · 늦게 끝난 저장이 다른 판을 건드리지 않음 — W3). 저장되면 읽기 상태로 돌아간다.
 */
function AttrCard({ s, d, writable, editing, setEditing, op, busy, folderOptions, global, onDeleted, loadedAt = 0, onDirty = null, draft = null }) {
  const init = () => ({ tier: String(s.tier), owner: s.owner || '', note: s.note || '', path: s.path || '', globalId: s.globalId || '', name: s.name });
  // 입력값 · 기준값은 본 화면이 보관한 초안에서 시작한다(판이 다시 그려져도 고치던 값이 남게 — 반증 1)
  const [v, setV] = useState(() => (editing && draft?.v) || init());
  const [base, setBase] = useState(() => (editing && draft?.base) || v);   // 마지막으로 저장한(또는 연) 값 — 이것과 다르면 '저장하지 않은 편집'
  useEffect(() => { if (draft) { draft.v = v; draft.base = base; } }, [v, base, draft]);
  const dirty = !!writable && !!editing && ['tier', 'owner', 'note', 'path', 'globalId', 'name'].some((k) => v[k] !== base[k]);
  useEffect(() => { onDirty?.(dirty); }, [dirty]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirty?.(false), []);       // eslint-disable-line react-hooks/exhaustive-deps
  // 읽기 상태로 들어갈 때는 지금 서비스 값으로 맞춘다(저장 뒤 재조회 · 다른 사람의 변경)
  useEffect(() => { if (!editing) { const x = init(); setV(x); setBase(x); } }, [editing, s]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [ask, setAsk] = useState(null);   // 개명 확인(5차 반증 R3) — { kinds, n }
  const [staleWarn, setStaleWarn] = useState(false);   // 반증 6: 저장은 됐지만 화면을 다시 읽지 못함 — 판 안에서도 알린다(맨 위 문구는 스크롤 밖일 수 있다)
  useEffect(() => { setStaleWarn(false); }, [loadedAt]);   // 반증 2회차 1: 그 뒤 화면을 다시 읽었으면 경고를 내린다(사실과 다른 말을 남기지 않게)
  const globals = d.global?.globals || [];
  const byName = s.stat?.byName || {};
  const renamed = v.name.trim() && v.name.trim().toLowerCase() !== s.name.toLowerCase();
  const save = (keepAlias) => {
    setAsk(null);
    const kept = (keepAlias || []).map((k) => (k === 'scan' ? '스캔 라벨' : '태그 값')).join('·');
    return op({ op: 'service.update', corp: s.corp, id: s.id, name: v.name, tier: Number(v.tier), owner: v.owner, note: v.note, path: v.path, globalId: v.globalId, ...(keepAlias ? { keepAlias } : {}) },
      `‘${v.name}’ 속성을 저장했습니다${kept ? ` — 옛 이름 ‘${s.name}’ 을(를) ${kept} 별칭으로 남겼습니다` : ''}.`)
      .then((r) => { setStaleWarn(!!r?.reloadFailed); if (r) setBase(v); if (r && !r.reloadFailed) setEditing(false); return r; });   // 저장되면 읽기 상태로 · 다시 읽기에 실패하면 옛 값 화면으로 돌아가지 않는다(8차 보강 W1)
  };
  const onSave = () => {
    const kinds = ['scan', 'tag'].filter((k) => byName[k] > 0);
    if (renamed && kinds.length) { setAsk({ kinds, n: kinds.reduce((a, k) => a + byName[k], 0) }); return; }
    save(null);
  };
  const cancel = () => { if (dirty && !window.confirm('저장하지 않은 속성 편집을 버릴까요?')) return; setAsk(null); setEditing(false); };
  if (!editing) {
    return (
      <div className="svi-attr">
        <div className="svi-kv">
          <span>이름</span><span>{s.name}</span>
          <span>등급</span><span>{TIER_TEXT[s.tier] || '—'}</span>
          <span>담당자</span><span>{s.owner || '미지정'}</span>
          <span>메모</span><span>{s.note || '—'}</span>
          <span>폴더</span><span>{folderText(s.path)}</span>
          <span>전역 서비스</span><span>{global ? global.name : '연결 없음 — 이 법인 전용'}</span>
        </div>
        {staleWarn ? <div style={{ padding: '6px 10px', borderLeft: '3px solid var(--amber)', fontSize: 12 }}>⚠ 저장했지만 화면을 다시 읽지 못했습니다 — 목록 · 다른 화면의 값은 저장 전 것입니다. 새로고침한 뒤 확인하십시오.</div> : null}
        <div className="svi-sub">{writable ? '바꾸려면 위의 ‘편집’ 을 누릅니다(법인 쓰기 범위 · 감사 로그).' : '조회 전용입니다(이 법인의 쓰기 범위 밖).'}</div>
      </div>
    );
  }
  return (
    <div className="svi-attr">
      <div className="svi-attr-f">
        <span>이름</span><input className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} aria-label="서비스 이름" />
        <span>등급</span><Select className="select" sort={false} value={v.tier} onChange={(e) => setV({ ...v, tier: e.target.value })} aria-label="등급">{[1, 2, 3].map((n) => <option key={n} value={String(n)}>{TIER_TEXT[n]}</option>)}</Select>
        <span>담당자</span><input className="input" value={v.owner} onChange={(e) => setV({ ...v, owner: e.target.value })} placeholder="메일 또는 채널" aria-label="담당자" />
        <span>메모</span><input className="input" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="예: 2026-12 DB 서버 교체 예정" aria-label="메모" />
        <span>폴더</span><Select className="select" value={v.path} onChange={(e) => setV({ ...v, path: e.target.value })} aria-label="폴더"><option value="">(루트)</option>{folderOptions.map((p) => <option key={p} value={p}>{p}</option>)}</Select>
        <span>전역 서비스</span><Select className="select" value={v.globalId} onChange={(e) => setV({ ...v, globalId: e.target.value })} aria-label="전역 서비스"><option value="">(연결 없음 — 이 법인 전용)</option>{globals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
      </div>
      {ask ? (
        <div style={{ padding: '10px 12px', border: '1px solid var(--amber)', borderRadius: 8, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
          <div>이름을 <b>‘{v.name.trim()}’</b> 로 바꿉니다. {ask.kinds.map((k) => `${k === 'scan' ? '스캔 라벨' : '태그 값'} ‘${s.name}’ 로 ${byName[k]}대`).join(' · ')}가 이 서비스 이름으로 소속돼 있습니다. 옛 이름을 별칭으로 남기면 그대로 유지됩니다.</div>
          <div className="svi-ph-b">
            <button type="button" className="primary" disabled={busy} onClick={() => save(ask.kinds)}>별칭 남기고 저장</button>
            <button type="button" disabled={busy} onClick={() => save(null)}>별칭 없이 저장({ask.n}대가 미지정으로)</button>
            <button type="button" disabled={busy} onClick={() => setAsk(null)}>취소</button>
          </div>
        </div>
      ) : null}
      {staleWarn ? <div style={{ padding: '6px 10px', borderLeft: '3px solid var(--amber)', fontSize: 12 }}>⚠ 저장했지만 화면을 다시 읽지 못했습니다 — 목록 · 다른 화면의 값은 저장 전 것입니다. 새로고침한 뒤 확인하십시오.</div> : null}
      <div className="svi-ph-b">
        <button type="button" className="primary" disabled={busy || !v.name.trim() || !!ask} onClick={onSave}>저장</button>
        <button type="button" disabled={busy} onClick={cancel}>취소</button>
      </div>
      <div className="svi-attr-del">
        <button type="button" disabled={busy} onClick={async () => {
          if (!window.confirm(`서비스 ‘${s.name}’ 을 지웁니다. 이 서비스를 가리키는 폴더 규칙·별칭·이름 규칙·고정도 함께 지워지고, 구성원 ${s.stat.n.total}대는 미지정(또는 다른 규칙)으로 돌아갑니다. 계속할까요?`)) return;
          const r = await op({ op: 'service.remove', corp: s.corp, id: s.id }, `서비스 ‘${s.name}’ 을 지웠습니다.`); if (r) onDeleted?.(s.id, s.corp);
        }}>서비스 삭제…</button>
      </div>
    </div>
  );
}
