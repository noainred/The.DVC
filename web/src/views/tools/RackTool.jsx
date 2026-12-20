/**
 * 특수 기능 › 랙 실장도(도구 키 rack) — 설계 docs/design/rack-elevation/README.md(시안 ① 조회 · ② 끌어 놓기 편집).
 *   1차 범위(2026-11-20 사용자 선택 '원장+조회+편집'): 법인 › 데이터센터 › 전산실 › 랙 원장 · 전면/후면 실장도 · 겹쳐 보기(종류 · 상태) ·
 *   서버 서비스 태그 ↔ iDRAC 연결 정보 · 미배치 서버 · 관리자 끌어 놓기 편집 · 수동 장비 · 랙 종류 · 변경 이력 · 엑셀 내보내기.
 *   엑셀 가져오기 · PDU 측정값 · 데이터센터 요약 · 평면도 · 배치 계획은 다음 차수(시안에는 있다).
 * 판정(겹침 · 범위 · 권한)은 서버가 한다 — 화면은 끌어 놓는 동안 미리 보기만 하고, 놓으면 서버 응답(409 사유)을 그대로 보여 준다.
 * 폴링하지 않는다(열 때 1회 + 새로 고침 + 쓰기 뒤 재조회). 늦게 온 이전 응답은 버린다(요청 순번).
 */
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { fetchJson, postJson, downloadFile, canCsv, retryWaitMs } from '../../api.js';
import { Loading, ErrorBox, SearchBox, Modal } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { downloadFailText } from '../downloadFailText.js';
import { idracLinks } from './bmFolders/hwText.js';
import RackMaskCensus from './RackMaskCensus.jsx';
import { useFocusRescue, openerOf, restoreFocusAfterClose } from './rackFocus.js';
import {
  U_PX, KIND_LABEL, FACE_LABEL, colorOf, legendOf, fmtU, placesForFace, placementIssue, dropStartU, boxOf, wattText,
  roomSummary, matchPlace, ACTION_LABEL, partChips, chipColor, statusKeyOf,
  diffCountText, DIFF_OP_LABEL, DIFF_TYPE_LABEL, fieldsText, matchUnplaced, UNPLACED_PAGE, typeButtonText, changedFields, unplacedMode, linkNameText, rackRowRoleText, restoreMissingText, restoreConfirmText, serialDupList,
  viewAfterLoadFail, sameSpot, viewAfterMove, viewAfterWrite, editOpenBlocked, writeTracker, writesReducer, WRITES_IDLE, editButtonProps, dragMarks, dragReducer, DRAG_IDLE, samePreview, markDragData, ownsDrag, attachPointerNet, noteAfterXlsxStart, diffShowsList, restorePane, spotVisible, lostViewReason, modalWithRoom, conflictHint, nameTarget, xlsxRetrying, roomRequests, versionDetailRefresh, versionPickAction, versionRestoreRun, focusOnce, confirmFocusStep, lockedButtonProps, xlsxTarget, xlsxButtonText, xlsxFailNotice, emptyCorpText, demoNoticeOf, demoAcceptConfirmText, demoAcceptDoneText, demoFixable, DEMO_PLACE_NOTE, DEMO_PLACE_NOTE_RO,
  registryUnreadableText, UNPLACED_UNKNOWN_SUB, UNPLACED_UNKNOWN_TEXT, LINK_UNKNOWN_TEXT, staleReasonText, staleBannerText, roomEditState, editAvailable, emptyRoomText, placeInitOf,
  typesLocked, typesActions, pendingRun, latestLoader, typesListStale, typesReloadHold, restoreFailNotice, writeThrowOutcome, writeUnknownText, failReasonText, restoreFailNoticeText, versionsReloadDue, versionsListLoad,
} from './rackView.js';

const card = { background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 12, minWidth: 0 };
const btn = { height: 32, padding: '0 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel)', color: 'var(--text)', fontWeight: 600, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' };
const btnPri = { ...btn, background: 'var(--accent)', borderColor: 'var(--accent)', color: '#04101f' };
/** 잠긴 버튼의 모양(인라인 스타일에는 :disabled 가 없다 — 2회차 점검 화면 3: 잠긴 버튼이 평소와 똑같이 보였다). */
const off = (st, d) => (d ? { ...st, opacity: 0.5, cursor: 'not-allowed' } : st);
/** 저장 버튼 글자 — 이 창이 시작한 저장이면 '저장 중…', 다른 저장(끌어 놓기 등)을 기다리는 중이면 그렇게 말한다. */
const SLOW_SAVE_MS = 700;
const saveText = (busy, saving) => (saving ? '저장 중…' : busy ? '앞 저장을 기다리는 중…' : '저장');
const lab = { fontSize: 11, color: 'var(--text-dim)', fontWeight: 600 };
const sel = { height: 32, padding: '0 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel-deep)', color: 'var(--text)', minWidth: 0 };
const mono = { fontFamily: 'var(--mono)' };
/** 데모(mock) 때 자동으로 넣고 아직 사람이 이름 · 시리얼 · 모델 · 종류를 고치지 않은 장비의 표시(실서비스에서만 — 서버가 place.demo 를 싣는다 · 반증 2차 N1). */
const DEMO_TAG = { flex: '0 0 auto', fontSize: 8.5, fontWeight: 700, lineHeight: 1, padding: '1px 3px', borderRadius: 3, border: '1px solid #f59e0b', background: '#451a03', color: '#fde68a' };
const grp = { display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0, maxWidth: '100%' };   // 이름표 + 칸을 한 묶음으로(좁은 화면에서 서로 다른 줄로 갈라지지 않게)
const segBtn = (on) => ({ height: 30, padding: '0 12px', border: 0, background: on ? 'rgba(59,130,246,.22)' : 'transparent', color: on ? 'var(--text)' : '#aebbd0', fontWeight: 600, fontSize: 12, cursor: 'pointer' });
const seg = { display: 'inline-flex', border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden', background: 'var(--panel-deep)' };

export function Seg({ items, value, onChange, label, wrap = false }) {
  return (
    <div style={wrap ? { ...seg, flexWrap: 'wrap', maxWidth: '100%' } : seg} role="group" aria-label={label}>
      {/* 19회차 W19-4: 줄바꿈 묶음(전산실)의 긴 이름은 400px 에서 묶음 밖으로 잘려 나갔다(overflow:hidden) — 버튼을 줄 폭에서 줄이고 전체는 title 로.
          20회차 R20W-8: 줄이는 것은 이름(t)만 — 꼬리(tail · '(데모) · 랙 N')는 말줄임 밖에 둔다(터치 화면에는 title 이 없다). 꼬리의 앞 공백은 pre 로 지킨다(플렉스 항목 줄 머리 공백은 접힌다). */}
      {items.map(([k, t, tail = '']) => (
        <button key={k} type="button" title={wrap ? `${t}${tail}` : undefined} aria-pressed={value === k} onClick={() => onChange(k)}
          style={{ ...segBtn(value === k), whiteSpace: 'nowrap', ...(wrap ? { maxWidth: '100%', minWidth: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } : null) }}>
          {wrap ? <><span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{t}</span>{tail ? <span style={{ flex: '0 0 auto', whiteSpace: 'pre' }}>{tail}</span> : null}</> : `${t}${tail}`}
        </button>
      ))}
    </div>
  );
}

/** 데이터가 있는데 다시 불러오기만 실패했을 때의 한 줄 안내(화면 전체를 오류 상자로 바꾸지 않는다 — 점검 C22). */
export function StaleBanner({ what, error, onRetry, locked = false }) {
  const why = staleReasonText(error);   // 사유 자르기는 순수 함수에서(44회차 R44W-2 — 컴포넌트 안 자르기는 시험이 닿지 않았다)
  return (
    <div role="alert" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '8px 12px', borderRadius: 8, fontSize: 12, border: '1px solid var(--amber)', background: 'rgba(245,158,11,.12)' }}>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{staleBannerText(what, why, locked)}</span>
      <button type="button" style={{ ...btn, height: 26 }} onClick={onRetry}>다시 시도</button>
    </div>
  );
}

/**
 * 전산실 화면의 낡은 띠(56회차 R56W-1 — 그리는 조건 · 사유 · 잠금 · 다시 시도를 한 곳에서 시험한다): 다시 불러오지 못한 화면 자료(`staleErr`)가 있을 때만 ·
 * 잠금 문구는 `roomEditState` 의 판정(편집할 수 있는 사람이 낡은 화면을 볼 때만 — 55회차 R55W-1). 부르는 곳은 다시 시도에 그 전산실 다시 읽기를 준다.
 */
export function RoomStaleBanner({ view, onRetry }) {
  if (!view?.staleErr) return null;
  return <div style={{ padding: '6px 14px' }}><StaleBanner what="전산실을" error={view.staleErr} locked={roomEditState(view).staleLocked} onRetry={onRetry} /></div>;
}
/** 자료가 있는데 다시 읽기만 실패한 목록의 띠(판 목록 · 본문 목록 — 56회차 R56W-1) · 자료가 없는 첫 실패는 부르는 곳이 오류 상자로. 잠금 없음. */
export function ListStaleBanner({ what, data, error, onRetry }) {
  return error && data ? <StaleBanner what={what} error={error} onRetry={onRetry} /> : null;
}

function Tile({ k, n, s, color }) {
  return (
    <div style={{ ...card, borderRadius: 10, padding: '10px 12px' }}>
      <div style={{ fontSize: 11, color: 'var(--text-dim)', fontWeight: 600 }}>{k}</div>
      <div style={{ fontSize: 20, fontWeight: 800, marginTop: 2, color: color || 'var(--text)' }}>{n}</div>
      {s ? <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{s}</div> : null}
    </div>
  );
}

// 21회차 R21W-2(재현 — 변이가 살아남았다): 아래 셋은 예전엔 본문에 박혀 소스 글자 대조로만 시험됐다(`hidden` 을 붙이거나 '못 읽음' 을 '연결 안 됨' 에 합쳐도 통과).
//   떼어 내 렌더 시험(`rackViewR21fix1205.test.jsx` — renderToStaticMarkup)이 그린 결과를 본다. 본문은 이것들을 부르기만 한다.
/** 서버 목록 재료를 다 읽지 못했을 때의 안내 줄(19회차 S19-1 · 20회차 R20S-3 — 무엇을 못 읽었나 · 0 · '연결 안 됨' 으로 단정하지 않는 이유). */
export function RegistryGapNote({ view }) {
  if (!view?.registryUnreadable) return null;
  return <div role="status" data-registry-unreadable="" style={{ padding: '8px 12px', borderRadius: 8, fontSize: 12, border: '1px solid var(--amber)', background: 'rgba(245,158,11,.12)', minWidth: 0, overflowWrap: 'anywhere' }}>{registryUnreadableText(view)}</div>;
}
/** 전산실 머리 타일 줄 — `sum` = `roomSummary`. 상태를 못 읽은 서버('못 읽음')와 잇지 못한 서버('연결 안 됨')는 따로 센다(19회차 S19-1). */
export function RoomTiles({ sum }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10 }}>
      <Tile k="랙" n={sum.racks} s={sum.heightsText || '—'} />
      <Tile k="사용 U" n={sum.usedStale ? `— / ${sum.totalU}U` : `${sum.usedU} / ${sum.totalU}U`} s={sum.usedStale ? sum.staleNote : sum.usePct == null ? '—' : `${sum.usePct}% · 빈 자리 ${sum.freeU}U`} />
      <Tile k="배치된 장비" n={sum.devices} s={`서버 ${sum.servers} · 그 밖 ${sum.manual}`} />
      <Tile k="미배치 서버" n={sum.unplaced ?? '—'} s={sum.unplaced == null ? UNPLACED_UNKNOWN_SUB : 'iDRAC 등록 · 원장에 없음'} color={sum.unplaced ? '#fcd34d' : undefined} />
      <Tile k="서버 장애 · 경고" n={`${sum.crit} · ${sum.warn}`} s={`못 읽음 ${sum.unknown} · 연결 안 됨 ${sum.nolink}`} color={sum.crit ? '#fca5a5' : undefined} />
    </div>
  );
}
/** 실서비스 원장에 남은 데모(mock) 안내 줄 — `notice` = `demoNoticeOf` · 지금 법인을 고칠 수 있으면 '실제 자료로 받아들이기'(20회차 R20W-1 · 저장 중이면 잠금). */
export function DemoNoticeBar({ notice, busy, onAccept }) {
  if (!notice) return null;
  return (
    <div role="status" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '8px 12px', borderRadius: 8, fontSize: 12, border: '1px solid var(--amber)', background: 'rgba(245,158,11,.12)', minWidth: 0 }}>
      <span style={{ flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }}>{notice.text}</span>
      {notice.accept ? <button type="button" {...lockedButtonProps(busy, () => onAccept(notice.accept), { ...btn, height: 28 })}>실제 자료로 받아들이기</button> : null}
    </div>
  );
}

/**
 * 편집 띠(편집 중일 때) — 법인 쓰기 범위의 단추(데이터센터 · 전산실 만들기 · 데이터센터 이름)와 **보고 있는 전산실의 단추**(전산실 이름 · 랙 · 수동 장비).
 * 뒤의 셋은 그 전산실을 쓸 수 있을 때만(`canEdit` — 낡은 화면 잠김 · 쓰기 범위 밖이면 없다 · 11-26 `44b70f80` 부터). 41회차 R41W-2(시험 공백): 이 조건을 고정한 시험이 없어
 *   `view && canEdit` → `view` 변이가 살아남았다(잠긴 화면에 '+ 랙' 이 보임) — 띠를 떼어 정적 렌더로 시험한다(`rackViewR41fix1208.test.jsx`).
 */
export function EditBand({ corpWritable, corpId, siteId, siteName = '', view, canEdit, firstRackId = '', onOpen }) {
  const open = (m) => () => onOpen?.(m);
  return (
    <div data-focus-rescue="" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', border: '1px solid var(--accent)', background: 'rgba(59,130,246,.12)', borderRadius: 10, fontSize: 12 }}>
      <strong style={{ fontSize: 13 }}>배치 편집 중</strong>
      {/* 끌어 놓기 안내는 끌어 놓을 수 있을 때만(55회차 — 낡은 화면 · 쓰기 범위 밖 전산실에 '바로 저장됩니다' 가 보였다) */}
      {view && canEdit ? <span style={{ color: 'var(--text-dim)' }}>장비를 끌어 다른 자리 · 다른 랙에 놓으면 <strong style={{ color: 'var(--text)' }}>바로 저장</strong>됩니다(다른 사람이 먼저 바꿨으면 저장하지 않고 최신을 불러옵니다). 끌지 않고 옮기려면 장비를 눌러 ‘고치기’.</span> : null}
      <span style={{ flex: 1 }} />
      {corpWritable ? <button type="button" style={btn} onClick={open({ kind: 'site', corpId })}>+ 데이터센터</button> : null}
      {siteId && corpWritable ? <button type="button" style={btn} onClick={open({ kind: 'room', siteId, siteName })}>+ 전산실</button> : null}
      {siteId && corpWritable ? <button type="button" style={btn} onClick={open({ kind: 'site-edit', id: siteId, name: siteName })}>데이터센터 이름 · 삭제</button> : null}
      {view && canEdit ? <button type="button" style={btn} onClick={open({ kind: 'room-edit', id: view.room.id, name: view.room.name || '' })}>전산실 이름 · 삭제</button> : null}
      {view && canEdit ? <button type="button" style={btn} onClick={open({ kind: 'rack', init: {} })}>+ 랙</button> : null}
      {view && canEdit && firstRackId ? <button type="button" style={btn} onClick={open({ kind: 'place', init: { rackId: firstRackId, kind: 'other' } })}>+ 수동 장비</button> : null}
    </div>
  );
}

/** 랙 하나(정면도). 편집 모드면 끌어 놓기 대상. */
export function RackColumn({ rack, places, mode, face, q, selId, onPick, edit, drag, onDragOverRack, onDropRack, onDragLeaveRack, preview, totalsNote = '다시 불러오는 중…' }) {
  const H = rack.heightU;
  const shown = placesForFace(places, face);
  const us = useMemo(() => Array.from({ length: H }, (_, i) => H - i), [H]);
  const slotsRef = useRef(null);
  const yOf = (e) => { const r = slotsRef.current?.getBoundingClientRect(); return r ? e.clientY - r.top : 0; };
  const t = rack.totals || {};
  const { pv, dragId } = dragMarks(edit, drag, preview, rack.id);   // 편집 중일 때만(38회차 R38W-1)
  return (
    <div style={{ width: 236, flex: '0 0 auto', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, padding: '0 2px 4px', whiteSpace: 'nowrap', overflow: 'hidden' }}>
        {/* 이름은 줄이고(전체는 title) 사용 U 는 늘 보이게 — 조회 계정의 가린 이름('masked-… (이름 가림)')이 머리글을 넘쳐 사용 U · 용도를 밀어냈다(6회차 화면 D3).
            줄 · 용도는 머리글에 두지 않고 아래 줄에 따로(줄바꿈) — 7회차 U1 은 긴 용도가 짧은 이름을 밀어냈고, 그 수정(남는 폭만)은 9회차 F1: 가린 이름 · 긴 이름 랙에서
            줄 · 용도가 0px 로 사라졌다(조회 계정에게 줄 · 용도는 이 자리에만 나온다). */}
        <strong title={rack.name} style={{ ...mono, fontSize: 14, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', flex: '0 1 auto' }}>{rack.name}</strong>
        {rack.demo ? <span title="데모(mock) 때 넣은 랙" aria-label="데모 랙" style={{ ...DEMO_TAG, alignSelf: 'center' }}>데모</span> : null}
        <span style={{ fontSize: 11, color: 'var(--text-dim)', flexShrink: 0, marginLeft: 'auto' }}>{rack.totalsStale ? `— / ${H}U` : `${t.usedU ?? 0} / ${H}U${t.usePct != null ? ` · ${t.usePct}%` : ''}`}</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 8px', fontSize: 10.5, color: 'var(--text-dim)', padding: '0 2px 6px' }}>
        {rackRowRoleText(rack) ? <span data-rack-rowrole="" style={{ flex: '1 1 100%', minWidth: 0, fontSize: 11, overflowWrap: 'anywhere' }}>{rackRowRoleText(rack)}</span> : null}
        {/* 끌어 놓기를 화면에 먼저 반영한 랙은 합계가 옛 값이다 — 다시 불러올 때까지 숫자 대신 밝힌다(2회차 반증 C6) */}
        <span>{rack.totalsStale ? `합계 ${totalsNote}` : `운전 ${wattText(t.opW, t.opRead, t.devices)}`}</span>
        <span>세로 PDU A {rack.pduA} · B {rack.pduB}</span>
      </div>
      <div style={{ display: 'flex', gap: 4, border: `2px solid ${pv ? (pv.ok ? 'var(--green)' : 'var(--red)') : '#3a4866'}`, borderRadius: 6, background: 'var(--bg)', padding: 4 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }} aria-hidden="true">
          {Array.from({ length: rack.pduA }, (_, i) => <div key={i} title={`PDU A${i + 1}`} style={{ flex: 1, width: 6, borderRadius: 2, border: '1px solid #3a4866', background: 'var(--panel)' }} />)}
        </div>
        <div style={{ flex: '0 0 18px', display: 'flex', flexDirection: 'column' }} aria-hidden="true">
          {us.map((u) => <span key={u} style={{ height: U_PX, lineHeight: `${U_PX}px`, fontSize: 9, color: 'var(--text-dim)', textAlign: 'right', ...mono }}>{u}</span>)}
        </div>
        <div
          ref={slotsRef}
          style={{ position: 'relative', flex: 1, minWidth: 0, height: H * U_PX, background: `repeating-linear-gradient(to bottom,var(--panel-deep) 0 ${U_PX - 1}px,var(--border-soft) ${U_PX - 1}px ${U_PX}px)` }}
          // 지금 끌기의 형식 목록을 함께 넘긴다 — 이 화면이 시작한 끌기만 받는다(41회차 R41W-1 · `rackView.js ownsDrag`). 바깥 끌기도 막기는 예전처럼(놓아도 브라우저가 열지 않게)
          onDragOver={edit ? (e) => { e.preventDefault(); onDragOverRack(rack, yOf(e), e.dataTransfer?.types); } : undefined}
          onDrop={edit ? (e) => { e.preventDefault(); onDropRack(rack, yOf(e), e.dataTransfer?.types); } : undefined}
          onDragLeave={edit ? (e) => { if (!e.currentTarget.contains(e.relatedTarget)) onDragLeaveRack(rack); } : undefined}
        >
          {shown.map((p) => {
            const c = colorOf(p, mode);
            const b = boxOf(p);
            const m = matchPlace(p, q);
            const rearOfFull = face === 'rear' && p.face === 'full';
            const back = rearOfFull && mode !== 'status';   // 상태 보기에서는 뒷면이어도 상태 색을 그대로(장애가 회색에 묻히지 않게)
            const isSel = p.id === selId;
            const dragging = !!dragId && dragId === String(p.id);
            return (
              <button
                key={p.id}
                type="button"
                draggable={edit}
                onDragStart={edit ? (e) => drag.begin(e, { type: 'place', id: p.id, size: p.uSize, face: p.face }, p.id, { move: true }) : undefined}
                onDragEnd={() => drag.end()}   // 늘 — 끄는 도중 편집이 잠겨도 끝나면 비운다(38회차 R38W-1)
                onClick={() => onPick(p.id)}
                title={`${p.label || p.serial || '이름 없음'} — ${rack.name} ${fmtU(p)} · ${FACE_LABEL[p.face] || ''}${p.demo ? ' · 데모(mock) 때 넣은 장비' : ''}`}
                aria-label={`${p.label || p.serial || '이름 없음'}, ${rack.name} ${fmtU(p)}, ${rearOfFull ? `뒷면${back ? '' : `, ${c.val}`}` : c.val}${p.demo ? ', 데모' : ''}`}
                className="rk-place"
                style={{
                  position: 'absolute', left: 1, right: 1, bottom: b.bottom, height: b.height, boxSizing: 'border-box', borderRadius: 3,
                  display: 'flex', alignItems: 'center', gap: 6, padding: '0 6px', fontSize: 10, lineHeight: 1, textAlign: 'left', overflow: 'hidden', whiteSpace: 'nowrap',
                  cursor: edit ? 'grab' : 'pointer',
                  background: back ? 'var(--panel)' : c.bg, border: `1px ${rearOfFull && !back ? 'dashed' : 'solid'} ${back ? '#3a4866' : c.bd}`, color: back ? 'var(--text-dim)' : c.fg,
                  // 고른 장비 · 검색에 걸린 장비는 안쪽 그림자로 — outline 은 키보드 초점 표시 전용(styles.css .rk-place:focus-visible)이라 서로 가리지 않는다
                  boxShadow: isSel ? 'inset 0 0 0 2px #ffffff' : m ? 'inset 0 0 0 2px #fcd34d' : 'none',
                  opacity: dragging ? 0.35 : (m === false ? 0.35 : 1),
                }}
              >
                {p.demo ? <span aria-hidden="true" style={DEMO_TAG}>데모</span> : null}
                <span style={{ ...mono, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: 1 }}>{p.label || p.serial || '이름 없음'}</span>
                <span style={{ fontWeight: 700, flex: '0 0 auto' }}>{back ? '뒷면' : c.val}</span>
              </button>
            );
          })}
          {pv ? (
            <div aria-hidden="true" style={{
              position: 'absolute', left: 1, right: 1, bottom: (pv.uStart - 1) * U_PX, height: Math.max(1, Math.min(pv.uSize, H - pv.uStart + 1)) * U_PX - 1, boxSizing: 'border-box', borderRadius: 3, pointerEvents: 'none',
              border: `2px dashed ${pv.ok ? 'var(--green)' : 'var(--red)'}`, background: pv.ok ? 'rgba(34,197,94,.2)' : 'rgba(127,29,29,.94)', overflow: 'hidden', whiteSpace: 'nowrap',
              display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700, color: pv.ok ? '#bbf7d0' : '#ffffff',
            }}>{pv.ok ? (pv.sizeUnknown ? `U${pv.uStart} 부터(높이는 다음 창에서)` : `U${pv.uStart}${pv.uSize > 1 ? `–${pv.uStart + pv.uSize - 1}` : ''} 에 놓기`) : pv.reason}</div>
          ) : null}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }} aria-hidden="true">
          {Array.from({ length: rack.pduB }, (_, i) => <div key={i} title={`PDU B${i + 1}`} style={{ flex: 1, width: 6, borderRadius: 2, border: '1px solid #3a4866', background: 'var(--panel)' }} />)}
        </div>
      </div>
    </div>
  );
}

export function Detail({ p, rack, onEdit, edit, canFix, locked = false }) {
  if (!p) return <div style={{ padding: '12px 14px', fontSize: 12, color: 'var(--text-dim)' }}>랙에서 장비를 누르면 여기에 정보가 나옵니다.</div>;
  const l = p.link;
  const dl = { display: 'grid', gridTemplateColumns: '84px minmax(0,1fr)', gap: '6px 10px', fontSize: 12, margin: 0 };
  const dt = { color: 'var(--text-dim)' };
  const dd = { margin: 0, minWidth: 0, overflowWrap: 'anywhere' };
  const st = statusKeyOf(p);
  const dupList = serialDupList(p);
  return (
    <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 10, fontWeight: 700, border: '1px solid var(--border)', borderRadius: 5, padding: '1px 6px', color: '#c3cee0' }}>{KIND_LABEL[p.kind] || '기타'}</span>
        <strong style={{ ...mono, fontSize: 14, overflowWrap: 'anywhere' }}>{p.label || p.serial || '이름 없음'}</strong>
        {p.demo ? <span style={{ ...DEMO_TAG, fontSize: 10, padding: '1px 6px' }}>데모</span> : null}
        {edit ? <button type="button" {...editButtonProps(locked, onEdit, { ...btn, marginLeft: 'auto' })}>고치기</button> : null}
      </div>
      {p.demo ? <div role="note" style={{ fontSize: 12, color: '#fde68a', overflowWrap: 'anywhere' }}>{canFix ? DEMO_PLACE_NOTE : DEMO_PLACE_NOTE_RO}</div> : null}
      <dl style={dl}>
        <dt style={dt}>위치</dt><dd style={{ ...dd, ...mono }}>{rack?.name} · {fmtU(p)} ({p.uSize}U) · {FACE_LABEL[p.face]}</dd>
        <dt style={dt}>모델</dt><dd style={dd}>{p.model || '—'}</dd>
        <dt style={dt}>{p.kind === 'server' ? '서비스 태그' : '시리얼'}</dt>
        <dd style={{ ...dd, ...mono }}>{p.serialHidden ? '— (범위 계정에는 보이지 않습니다)' : [p.serial, ...(p.extraSerials || [])].filter(Boolean).join(' / ') || '—'}</dd>
        <dt style={dt}>계획 전력</dt><dd style={dd}>운전 {wattText(p.opW)} · 정격 {wattText(p.ratedW)}</dd>
        <dt style={dt}>무게</dt><dd style={dd}>{p.weightKg == null ? '—' : `${p.weightKg} kg`}</dd>
        {p.note ? <><dt style={dt}>관리 메모</dt><dd style={dd}>{p.note}</dd></> : null}
      </dl>
      {p.kind === 'server' ? (
        <div style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <strong>iDRAC 정보</strong>
            {l?.collectedAt ? <span style={{ fontSize: 11, color: 'var(--text-dim)', marginLeft: 'auto' }}>{new Date(l.collectedAt).toLocaleString()} 수집{l.remote ? ' · 엣지' : ''}</span> : null}
          </div>
          {p.linkState === 'no-serial' ? <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>서비스 태그가 비어 있어 iDRAC 등록 서버와 잇지 못했습니다 — 고치기에서 서비스 태그를 넣으세요.</div> : null}
          {p.linkState === 'unknown' ? <div style={{ fontSize: 12, color: '#fde68a' }}>{LINK_UNKNOWN_TEXT}</div> : null}
          {p.linkState === 'not-found' ? <div style={{ fontSize: 12, color: '#fde68a' }}>이 서비스 태그의 서버를 iDRAC 등록 서버(이 계정이 볼 수 있는 범위)에서 찾지 못했습니다.</div> : null}
          {p.linkState === 'dup' ? <div style={{ fontSize: 12, color: '#fde68a' }}>같은 서비스 태그가 이 법인 원장의 다른 서버에도 적혀 있어 어느 쪽이 맞는지 알 수 없습니다 — 잇지 않았습니다. 관리자가 한 곳만 남기세요(전각 · 보이지 않는 글자만 다른 옛 값일 수 있습니다).</div> : null}
          {l ? (
            <>
              <dl style={dl}>
                {linkNameText(l) != null ? <><dt style={dt}>호스트 이름</dt><dd style={{ ...dd, ...mono }}>{linkNameText(l)}</dd></> : null}
                <dt style={dt}>모델</dt><dd style={dd}>{l.model || '—'}</dd>
                <dt style={dt}>상태</dt><dd style={dd}>{{ ok: '정상', warn: '경고', crit: '장애' }[st] || '못 읽음'}</dd>
                <dt style={dt}>전원</dt><dd style={dd}>{l.powerState === 'On' ? '켜짐' : l.powerState === 'Off' ? '꺼짐' : (l.powerState || '—')}</dd>
                <dt style={dt}>CPU · 메모리</dt>
                <dd style={dd}>{l.hw?.cpu ? `${l.hw.cpu.sockets ?? '?'} × ${l.hw.cpu.model || 'CPU'}` : '—'}{l.hw?.mem?.gib != null ? ` · ${l.hw.mem.gib} GB` : ''}</dd>
                <dt style={dt}>펌웨어</dt><dd style={dd}>{l.hw?.fw ? `iDRAC ${l.hw.fw}` : '—'}</dd>
                {l.mgmtHost !== undefined ? <><dt style={dt}>관리 주소</dt><dd style={{ ...dd, ...mono }}>{l.mgmtHost || '—'}</dd></> : null}
              </dl>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {partChips(l.parts).map((c) => { const k = chipColor(c.state); return <span key={c.k} style={{ display: 'inline-flex', alignItems: 'center', height: 22, padding: '0 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: k[0], border: `1px solid ${k[1]}`, color: k[2] }}>{c.text}</span>; })}
                {!l.parts ? <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>부품 정보를 아직 수집하지 않았습니다.</span> : null}
              </div>
              {/* 19회차 W19-6: 주소는 공용 idracLinks 로 — IPv6 는 괄호로 감싸고, 형식이 아니면 링크를 만들지 않는다(괄호 없는 IPv6 를 그대로 붙인 주소는 열리지 않았다) */}
              {idracLinks(l.mgmtHost)?.web ? <a href={idracLinks(l.mgmtHost).web} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, color: '#93c5fd' }}>iDRAC 웹 콘솔 열기 ↗</a> : null}
            </>
          ) : null}
        </div>
      ) : null}
      {/* 10회차 R10L-1: 겹친 시리얼은 양쪽 장비 모두에(종류 · 주/추가 무관) 상대 위치와 함께 — 관리자 판본에만 실린다(serialDupWith · 남은 수 serialDupMore — 11회차 S11-5 · W11-2) */}
      {dupList ? (
        <div data-serial-dup="" style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 10, fontSize: 12, color: '#fde68a', overflowWrap: 'anywhere', minWidth: 0 }}>
          같은 시리얼이 다른 장비에도 적혀 있습니다 — 한 곳만 남기세요(전각 · 보이지 않는 글자만 다른 옛 값일 수 있습니다 · 검색 칸에 시리얼을 넣으면 같은 전산실의 상대가 함께 걸립니다):
          {dupList.items.length ? <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{dupList.items.map((d) => <li key={d.key}>{d.text}</li>)}</ul> : null}
          {dupList.more ? <div data-serial-dup-more="" style={{ marginTop: 4 }}>{dupList.more}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

const EMPTY_PLACE = { face: 'full', uStart: '', uSize: '', kind: 'server', label: '', model: '', serial: '', extraSerials: '', note: '', opW: '', ratedW: '', weightKg: '' };

export function PlaceModal({ init, racks, onClose, onSave, onRemove, busy, saving, error }) {
  const [f0] = useState(() => ({ ...EMPTY_PLACE, ...init, extraSerials: Array.isArray(init.extraSerials) ? init.extraSerials.join(' / ') : (init.extraSerials || '') }));
  const [f, setF] = useState(f0);   // f0 = 창을 연 때의 값 — 고치기는 달라진 칸만 보낸다(onSave 가 대조)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const row = { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: '1 1 140px' };
  const inp = { ...sel, width: '100%', boxSizing: 'border-box' };
  return (
    <Modal title={init.id ? '장비 고치기' : '장비 놓기'} onClose={onClose} width={620}>
      <div data-focus-rescue="" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {init.serialHidden ? <div style={{ fontSize: 12, color: '#fde68a' }}>이 계정에는 시리얼이 보이지 않아 고칠 수 없습니다.</div> : null}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <label style={row}><span style={lab}>랙</span>
            <Select style={inp} value={f.rackId} onChange={set('rackId')}>{racks.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.heightU}U)</option>)}</Select></label>
          <label style={row}><span style={lab}>시작 U(아래가 1)</span><input style={inp} inputMode="numeric" value={f.uStart} onChange={set('uStart')} autoFocus={init.uStart === '' || init.uStart == null} /></label>
          <label style={row}><span style={lab}>높이(U)</span><input style={inp} inputMode="numeric" value={f.uSize} onChange={set('uSize')} placeholder="입력 필수" autoFocus={!(init.uStart === '' || init.uStart == null) && (init.uSize === '' || init.uSize == null)} /></label>
          <label style={row}><span style={lab}>면</span>
            <Select sort={false} style={inp} value={f.face} onChange={set('face')}>{Object.entries(FACE_LABEL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</Select></label>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <label style={row}><span style={lab}>종류</span>
            <Select sort={false} style={inp} value={f.kind} onChange={set('kind')}>{Object.entries(KIND_LABEL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</Select></label>
          <label style={{ ...row, flex: '2 1 220px' }}><span style={lab}>표시 이름</span><input style={inp} value={f.label} onChange={set('label')} placeholder="예: 가상화서버 #16" autoFocus={!!init.id} /></label>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <label style={row}><span style={lab}>모델</span><input style={inp} value={f.model} onChange={set('model')} placeholder="예: PowerEdge R740" /></label>
          <label style={row}><span style={lab}>{f.kind === 'server' ? '서비스 태그(iDRAC 연결 기준)' : '시리얼'}</span><input style={{ ...inp, ...mono }} value={f.serial} onChange={set('serial')} disabled={!!init.serialHidden} /></label>
        </div>
        <label style={{ ...row, flex: 'none' }}><span style={lab}>추가 시리얼(섀시 안 노드 등 — ‘/’ 또는 쉼표로 구분)</span><input style={{ ...inp, ...mono }} value={f.extraSerials} onChange={set('extraSerials')} disabled={!!init.serialHidden} /></label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <label style={row}><span style={lab}>운전 전력(W)</span><input style={inp} inputMode="decimal" value={f.opW ?? ''} onChange={set('opW')} /></label>
          <label style={row}><span style={lab}>정격 전력(W)</span><input style={inp} inputMode="decimal" value={f.ratedW ?? ''} onChange={set('ratedW')} /></label>
          <label style={row}><span style={lab}>무게(kg)</span><input style={inp} inputMode="decimal" value={f.weightKg ?? ''} onChange={set('weightKg')} /></label>
        </div>
        <label style={{ ...row, flex: 'none' }}><span style={lab}>메모(관리자에게만 보입니다 — 주소 · 접속 방법은 여기에)</span><input style={inp} value={f.note} onChange={set('note')} /></label>
        {error ? <div role="alert" style={{ fontSize: 12, color: '#fecaca', border: '1px solid var(--red)', background: 'rgba(239,68,68,.12)', borderRadius: 8, padding: '8px 10px' }}>{error}</div> : null}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {init.id ? <button type="button" {...lockedButtonProps(busy, onRemove, { ...btn, color: '#fecaca' })}>장비 빼기</button> : null}
          <span style={{ flex: 1 }} />
          <button type="button" style={btn} onClick={onClose}>취소</button>
          <button type="button" {...lockedButtonProps(busy, () => onSave(f, f0), btnPri)}>{saveText(busy, saving)}</button>
        </div>
      </div>
    </Modal>
  );
}

export function RackModal({ init, types, onClose, onSave, onRemove, busy, saving, error }) {
  const [f0] = useState(() => ({ name: '', row: '', role: '', typeId: '', heightU: 42, pduA: 2, pduB: 2, ...init }));
  const [f, setF] = useState(f0);   // f0 = 창을 연 때의 값 — 고치기는 달라진 칸만 보낸다
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const row = { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: '1 1 140px' };
  const inp = { ...sel, width: '100%', boxSizing: 'border-box' };
  return (
    <Modal title={init.id ? '랙 고치기' : '랙 추가'} onClose={onClose} width={560}>
      <div data-focus-rescue="" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <label style={row}><span style={lab}>랙 이름</span><input style={inp} value={f.name} onChange={set('name')} placeholder="예: A4" autoFocus /></label>
          <label style={row}><span style={lab}>줄</span><input style={inp} value={f.row} onChange={set('row')} placeholder="예: A" /></label>
          <label style={row}><span style={lab}>용도</span><input style={inp} value={f.role} onChange={set('role')} placeholder="예: DVC SERVER(ESX2)" /></label>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <label style={row}><span style={lab}>랙 종류</span>
            <Select style={inp} value={f.typeId} onChange={set('typeId')}>
              <option value="">직접 높이 입력</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.heightU}U</option>)}
            </Select></label>
          <label style={row}><span style={lab}>높이(U)</span><input style={inp} inputMode="numeric" value={f.typeId ? (types.find((t) => t.id === f.typeId)?.heightU ?? '') : f.heightU} disabled={!!f.typeId} onChange={set('heightU')} /></label>
          <label style={row}><span style={lab}>세로 PDU A 계통</span><input style={inp} inputMode="numeric" value={f.pduA} onChange={set('pduA')} /></label>
          <label style={row}><span style={lab}>세로 PDU B 계통</span><input style={inp} inputMode="numeric" value={f.pduB} onChange={set('pduB')} /></label>
        </div>
        {error ? <div role="alert" style={{ fontSize: 12, color: '#fecaca', border: '1px solid var(--red)', background: 'rgba(239,68,68,.12)', borderRadius: 8, padding: '8px 10px' }}>{error}</div> : null}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {init.id ? <button type="button" {...lockedButtonProps(busy, onRemove, { ...btn, color: '#fecaca' })}>랙 지우기(빈 랙만)</button> : null}
          <span style={{ flex: 1 }} />
          <button type="button" style={btn} onClick={onClose}>취소</button>
          <button type="button" {...lockedButtonProps(busy, () => onSave(f, f0), btnPri)}>{saveText(busy, saving)}</button>
        </div>
      </div>
    </Modal>
  );
}

export function NameModal({ title, init = '', extra = null, onClose, onSave, onRemove, removeLabel, busy, saving, error }) {
  const [v, setV] = useState(init);
  return (
    <Modal title={title} onClose={onClose} width={440}>
      <div data-focus-rescue="" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span style={lab}>이름</span>
          <input style={{ ...sel, width: '100%', boxSizing: 'border-box' }} value={v} onChange={(e) => setV(e.target.value)} autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent?.isComposing && !busy && v.trim()) onSave(v); }} /></label>
        {extra}
        {error ? <div role="alert" style={{ fontSize: 12, color: '#fecaca' }}>{error}</div> : null}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {onRemove ? <button type="button" {...lockedButtonProps(busy, onRemove, { ...btn, color: '#fecaca' })}>{removeLabel}</button> : null}
          <span style={{ flex: 1 }} />
          <button type="button" style={btn} onClick={onClose}>취소</button>
          <button type="button" {...lockedButtonProps(busy || !v.trim(), () => onSave(v), btnPri)}>{saveText(busy, saving)}</button>
        </div>
      </div>
    </Modal>
  );
}

export function TypesModal({ types, onClose, onAdd, onRemove, busy, error, stale = null, staleLocked = false, onRetry }) {
  const [name, setName] = useState(''); const [h, setH] = useState('42');
  // 48회차 R48W-1: 이 창이 누른 단추 — 가는 동안 그 단추만 '…중'(`rackView.js typeButtonText`) · 끝나면(취소 · 실패 포함) 지운다.
  // 49회차 R49W-1 · R49W-2: '가는 동안' 은 동작 하나 전부(요청 + 목록 다시 읽기 — onAdd · onRemove 가 다시 읽기까지 기다린다)이고 그동안 창의 단추는 모두 잠근다(`typesLocked`) ·
  //   끝은 그 동작의 표식만 지운다(`clearActing`) · 이름 칸은 보낸 이름 그대로일 때만 비운다(`nameAfterAdd`).
  const [acting, setActing] = useState(null);
  const locked = typesLocked(busy || staleLocked, acting);   // 53회차: 내 쓰기 뒤 목록을 아직 못 그렸으면 잠근다(문구는 '…기다리는 중' 이 아니다 — 띠가 사유를 말한다)
  const { act, add: addAs } = typesActions({ setActing, setName });   // 몸통은 rackView.js(행동 시험)
  const add = () => addAs(name, (sent) => onAdd(sent, h));
  // 31회차 R31W-1 → 32회차 R32W-3: 지운 줄의 단추가 사라져 초점이 빠지면 이름 칸으로 — 예전엔 지운 뒤 **조건 없이** 이름 칸으로 옮겨 그 사이 사용자가 옮긴 초점을 빼앗았다.
  //   이제 공용 규칙(rackFocus.js — 초점이 body 로 빠졌을 때만)이 맡고, 이 창은 복구 자리 값으로 이름 칸 id 를 준다.
  // 31회차 R31W-2(그 전부터): 표를 감싸지 않아 400px 에서 '지우기' 가 창 밖으로 잘리고(본문은 overflowX hidden — 밀어 볼 수도 없다), 1440 에서도 긴 이름(64자)이
  //   '높이' 열과 '지우기' 를 밀어냈다 — 표는 가로 스크롤로 감싸고(wrap) 이름은 줄을 바꾸며(전역 td 가 nowrap 이라 normal 을 함께 — Chromium 실측) 높이 · 단추 칸은 한 줄로.
  return (
    <Modal title="랙 종류(전 법인 공용)" onClose={onClose} width={520}>
      <div data-focus-rescue="rk-type-name" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        {/* 53회차 R53W-1: 목록 다시 읽기 실패는 창 안에서 알린다(본문의 띠는 창의 덮개 아래라 읽을 수 없었다) — 내 쓰기 뒤 목록을 아직 못 받았으면 잠금(staleLocked) */}
        {stale ? <StaleBanner what="목록을" error={stale} locked={staleLocked} onRetry={onRetry} /> : null}
        <STable wrap style={{ width: '100%', fontSize: 12 }}>
          <thead><tr><th style={{ textAlign: 'left' }}>이름</th><th style={{ textAlign: 'right' }}>높이</th><th data-nosort="1" /></tr></thead>
          <tbody>{types.map((t) => (
            <tr key={t.id}><td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{t.name}</td><td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} data-sort={t.heightU}>{t.heightU}U</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><button type="button" {...lockedButtonProps(locked, () => act({ kind: 'remove', id: t.id }, () => onRemove(t.id)), btn)}>{typeButtonText('remove', { busy, acting, id: t.id })}</button></td></tr>
          ))}</tbody>
        </STable>
        {!types.length ? <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>아직 랙 종류가 없습니다. 랙을 추가할 때 높이를 직접 넣어도 됩니다.</div> : null}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '2 1 160px' }}><span style={lab}>이름</span><input id="rk-type-name" style={sel} value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 스토리지 랙 40U" autoFocus /></label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 80px' }}><span style={lab}>높이(U)</span><input style={sel} inputMode="numeric" value={h} onChange={(e) => setH(e.target.value)} /></label>
          <button type="button" {...lockedButtonProps(locked || !name.trim(), add, btnPri)}>{typeButtonText('add', { busy, acting })}</button>
        </div>
        {error ? <div role="alert" style={{ fontSize: 12, color: '#fecaca' }}>{error}</div> : null}
      </div>
    </Modal>
  );
}

/**
 * 판 기록(법인별 최근 30개) — 판을 고르면 '이 판에서 바뀐 것' 과 '되돌리면 바뀌는 것' 을 보여 주고, 권한이 있으면 그 판으로 되돌린다.
 * 되돌리기는 확인을 한 번 더 받는다(원장을 통째로 바꾼다). 판 목록은 열 때 1회 + 되돌린 뒤 다시 읽는다(폴링 없음).
 */
function VersionsModal({ corpId, corpName, isAdmin, postOp, onClose, onRestored, onFailed, reloadSignal }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState(null);
  const [selVid, setSelVid] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailErr, setDetailErr] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [detailTick, setDetailTick] = useState(0);   // 되돌리기 충돌 뒤 고른 판의 차이를 새 원장 기준으로 다시 읽는다(점검 C14)
  // 27회차 R27L-1: 판을 바꿔 누르거나 창을 닫으면 앞 판 상세 요청을 끊는다(서버는 떠난 요청의 계산을 시작하지 않는다) — 끊기 · 늦은 응답 버리기는 요청표 하나(rackView.js)
  const detailReq = useRef(null);
  if (!detailReq.current) detailReq.current = roomRequests();
  useEffect(() => () => { detailReq.current?.cancel(); }, []);
  // 49회차 R49W-3 ②: 읽기가 겹치면(열 때 + 되돌리기 신호) 늦게 온 앞 응답은 그리지 않는다 — 순번표만(끊지 않는다 · rackView.js versionsListLoad)
  const listReq = useRef(null);
  if (!listReq.current) listReq.current = roomRequests(() => null);
  const load = useCallback(() => versionsListLoad(listReq.current, () => fetchJson('/tools/rack/versions', { corp: corpId }), { setList, setErr }), [corpId]);
  useEffect(() => { load(); }, [load]);
  // 49회차 R49W-3: 이 창이 살아 있는가(되돌리기 실패 사유를 창 안에 적을 수 있는가 — 법인이 바뀌면 key 로 새 창이 된다) · 되돌리기가 끝났다는 부모 신호면 목록을 다시 읽는다.
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const seenSignal = useRef(reloadSignal?.n || 0);
  // 57회차 R57W-1: 이 창의 표지 — 이 창이 되돌린 결과의 신호에는 다시 읽지 않는다(되돌리기 몸통이 이미 읽는다 · rackView.js versionsReloadDue)
  const self = useRef(null);
  if (!self.current) self.current = {};
  useEffect(() => {
    const due = versionsReloadDue(reloadSignal, seenSignal.current, corpId, self.current);
    seenSignal.current = reloadSignal?.n || 0;
    if (due) load();
  }, [reloadSignal, corpId, load]);
  useEffect(() => {
    versionDetailRefresh(detailReq.current, selVid, {
      load: (signal) => fetchJson(`/tools/rack/versions/${selVid}`, { corp: corpId }, signal),
      setDetail, setDetailErr, setConfirm,
    });
  }, [selVid, corpId, detailTick]);
  useEffect(() => { setMsg(''); }, [selVid]);
  // 29회차 R29W-4(그 전부터 — 400px 실측: 충돌 뒤 미리 보기가 '읽는 중' 으로 줄며 창이 맨 위로 튀고, 맨 아래 사유 글은 화면 밖(위 954 > 높이 900)이었다):
  //   사유 글은 오른쪽 칸 맨 위에 두고(아래 미리 보기가 다시 그려져도 밀리지 않게) 바뀌면 보이는 곳으로 당긴다.
  //   30회차 R30W-2: 사유 글에 초점도 준다(눌렀던 '되돌리기 확인' 단추가 사라져 초점이 창 밖 문서로 빠지지 않게 · 보조기기가 사유를 읽는다) — 스크롤은 위 당기기 하나로.
  const msgRef = useRef(null);
  useEffect(() => { if (!msg) return; const el = msgRef.current; el?.focus?.({ preventScroll: true }); el?.scrollIntoView?.({ block: 'nearest' }); }, [msg]);
  // 30회차 R30W-2: 창을 열 때 첫 판 단추에 **한 번만** 초점(autoFocus 는 목록을 다시 받아 맨 위에 새 판이 생길 때마다 다시 초점을 잡아 목록을 맨 위로 튀게 했다)
  const firstVerRef = useRef(null);
  const firstFocused = useRef(false);
  useEffect(() => { focusOnce(firstFocused, firstVerRef.current); }, [list]);
  // 확인 단계를 열면 '취소' · 취소로 닫으면 '이 판으로 되돌리기' 에 초점(누른 단추가 사라져 초점이 창 밖으로 빠지지 않게 — rackView.js confirmFocusStep)
  const cancelRef = useRef(null);
  const restoreBtnRef = useRef(null);
  const backToRestore = useRef(false);
  useEffect(() => {
    const t = confirmFocusStep(confirm, backToRestore);
    (t === 'cancel' ? cancelRef : t === 'restore' ? restoreBtnRef : null)?.current?.focus?.();
  }, [confirm]);
  const retryDetail = () => setDetailTick((x) => x + 1);   // 27회차 R27W-2: 같은 판 다시 읽기(고른 값이 같으면 고르기로는 요청이 나가지 않는다)
  const pickVersion = (vid) => {
    const a = versionPickAction(vid, selVid, !!detailErr, busy);   // 30회차 R30W-1 — 되돌리는 동안 판을 바꾸지 않는다
    if (a === 'select') setSelVid(vid); else if (a === 'retry') retryDetail();
  };
  // 29회차 R29W-1: 되돌리기 몸통은 rackView.js versionRestoreRun 하나 — 창은 setter 만 넘긴다(충돌 뒤 미리 보기 다시 읽기(점검 C14)를 시험이 행동으로 본다)
  // 50회차 R50W-2: 대조 번호는 **미리 보기를 계산한 원장의 최신 판**(`detail.restoreBase` — 서버가 같은 시점에 읽어 싣는다). 목록의 latestId 를 보내면
  //   되돌리기 신호로 목록만 다시 읽은 뒤 옛 미리 보기로 누른 되돌리기가 대조를 통과했다(49회차 R49W-3 ② 고침의 회귀). 없으면 null — 서버가 409 로 미리 보기를 다시 읽게 한다.
  const restore = async () => {
    await versionRestoreRun({ corpId, versionId: selVid, latestId: Number.isInteger(detail?.restoreBase) ? detail.restoreBase : null, types: typeof detail?.restoreTypes === 'string' ? detail.restoreTypes : undefined }, {
      post: postOp, reload: load,   // 보내기는 부모의 쓰기 추적표로(47회차 R47W-1 — 되돌리는 동안 · 뒤 다시 불러오기 전 고치기 창 잠금)
      setBusy, setMsg, setConfirm, refreshDetail: retryDetail, clearPick: () => setSelVid(null),
      onRestored: (text, c) => onRestored(text, c, self.current), onFailed: (why, c, unknown) => onFailed?.(why, c, alive.current, self.current, unknown),
    });
  };
  const versions = list?.versions || [];
  const sel = versions.find((v) => v.id === selVid);
  // '되돌리면 바뀌는 것' 칸 — 지금 원장 판이면 같은 판 문구 한 줄 · 바뀐 것이 있으면 그 차이(42회차 R42W-2 · `rackView.js restorePane`)
  const pane = restorePane({ latest: !!sel && selVid === list?.latestId, restore: detail?.restore || null, isAdmin });
  const itemList = (d) => (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border-soft)', borderRadius: 8 }}>
      {d.items.map((it, i) => (
        <li key={`${it.type}-${it.id}-${it.op}-${i}`} style={{ padding: '5px 10px', borderBottom: '1px solid var(--border-soft)', fontSize: 12, display: 'flex', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
          <span style={{ color: it.op === 'remove' ? '#fca5a5' : it.op === 'add' ? '#bbf7d0' : '#fde68a', fontWeight: 700, flex: '0 0 auto' }}>{DIFF_TYPE_LABEL[it.type]} {DIFF_OP_LABEL[it.op]}</span>
          <span style={{ ...mono, overflowWrap: 'anywhere' }}>{it.name}</span>
          {it.where ? <span style={{ color: 'var(--text-dim)', overflowWrap: 'anywhere' }}>{it.where}</span> : null}
          {it.fields ? <span style={{ color: 'var(--text-dim)' }}>{fieldsText(it.fields)}</span> : null}
        </li>
      ))}
      {d.omitted ? <li style={{ padding: '6px 10px', fontSize: 11, color: 'var(--text-dim)' }}>외 {d.omitted}건은 줄였습니다.</li> : null}
    </ul>
  );
  return (
    <Modal title={`판 기록 — ${corpName}`} onClose={onClose} width={980}>
      <div data-focus-rescue="" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
          변경이 저장될 때마다 이 법인의 랙 실장도 전체(데이터센터 · 전산실 · 랙 · 장비 배치)를 한 판으로 남깁니다. 법인마다 {list?.keep != null ? `최근 ${list.keep}개만` : '정해진 개수의 최근 판만'} 남고 더 오래된 판은 지워집니다.
        </span>
        <ListStaleBanner what="판 목록을" data={list} error={err} onRetry={load} />
        {err && !list ? <ErrorBox error={err} /> : !list ? <Loading label="판 기록" /> : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, flex: '1 1 300px', minWidth: 0, maxHeight: 460, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 10 }}>
              {versions.map((v, i) => (
                <li key={v.id}>
                  <button type="button" ref={i === 0 ? firstVerRef : undefined} onClick={() => pickVersion(v.id)} aria-pressed={v.id === selVid} disabled={busy}
                    style={{ width: '100%', textAlign: 'left', padding: '8px 12px', border: 0, borderBottom: '1px solid var(--border-soft)', cursor: busy ? 'not-allowed' : 'pointer', opacity: busy && v.id !== selVid ? 0.55 : 1, background: v.id === selVid ? 'rgba(59,130,246,.16)' : 'transparent', color: 'var(--text)', display: 'flex', flexDirection: 'column', gap: 2, minHeight: 44 }}>
                    <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11, color: 'var(--text-dim)' }}>
                      <span style={mono}>#{v.id}</span><span style={mono}>{new Date(v.ts).toLocaleString()}</span>
                      {i === 0 ? <span style={{ color: '#93c5fd', fontWeight: 700 }}>지금 원장</span> : null}
                      {v.user ? <span>{v.user}</span> : null}
                    </span>
                    <span style={{ fontSize: 12, fontWeight: 600 }}>{ACTION_LABEL[v.action] || v.action}</span>
                    <span style={{ fontSize: 11.5, color: 'var(--text-dim)', overflowWrap: 'anywhere' }}>{v.detail}</span>
                    <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>랙 {v.counts?.racks ?? '—'} · 장비 {v.counts?.places ?? '—'}</span>
                  </button>
                </li>
              ))}
              {!versions.length ? <li style={{ padding: 12, fontSize: 12, color: 'var(--text-dim)' }}>아직 저장된 판이 없습니다.</li> : null}
            </ul>
            <div data-focus-rescue="" style={{ flex: '2 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {msg ? <div ref={msgRef} role="alert" tabIndex={-1} style={{ fontSize: 12, color: '#fecaca', border: '1px solid var(--red)', background: 'rgba(239,68,68,.12)', borderRadius: 8, padding: '8px 10px', overflowWrap: 'anywhere' }}>{msg}</div> : null}
              {selVid == null && versions.length ? <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>목록에서 판을 고르면 무엇이 바뀌었는지 보여 줍니다.</span> : null}
              {detailErr ? (
                <div role="alert" style={{ fontSize: 12, color: '#fecaca', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{detailErr}</span>
                  <button type="button" style={btn} onClick={retryDetail}>다시 시도</button>
                </div>
              ) : null}
              {selVid != null && !detail && !detailErr ? <Loading label="판" /> : null}
              {detail && !detail.readable ? <div role="alert" style={{ fontSize: 12, color: '#fecaca' }}>이 판을 읽지 못했습니다(손상) — 보거나 되돌릴 수 없습니다.</div> : null}
              {detail?.readable ? (
                <>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <strong style={{ fontSize: 13 }}>이 판에서 바뀐 것 <span style={{ fontWeight: 400, color: 'var(--text-dim)', fontSize: 12 }}>(바로 앞 판 → 판 #{detail.version.id})</span></strong>
                    {detail.changes ? <><span style={{ fontSize: 12 }}>{diffCountText(detail.changes.counts)}</span>{diffShowsList(detail.changes) ? itemList(detail.changes) : null}</> : <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{detail.prevUnreadable ? '바로 앞 판을 읽지 못해(손상) 비교할 수 없습니다.' : '앞 판이 남아 있지 않아 비교할 수 없습니다(가장 오래된 판).'}</span>}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <strong style={{ fontSize: 13 }}>되돌리면 바뀌는 것 <span style={{ fontWeight: 400, color: 'var(--text-dim)', fontSize: 12 }}>(지금 원장 → 판 #{detail.version.id})</span></strong>
                    {pane.kind === 'diff' ? <><span style={{ fontSize: 12 }}>{diffCountText(detail.restore.counts)}</span>{diffShowsList(detail.restore) ? itemList(detail.restore) : null}</> : <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{pane.text}</span>}
                  </div>
                  {list.canRestore && sel && selVid !== list.latestId ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '10px 12px', border: `1px solid ${confirm ? 'var(--red)' : 'var(--border)'}`, borderRadius: 10, background: confirm ? 'rgba(239,68,68,.10)' : 'transparent' }}>
                      {!confirm ? (
                        <button type="button" ref={restoreBtnRef} style={btnPri} onClick={() => setConfirm(true)}>이 판으로 되돌리기</button>
                      ) : (
                        <>
                          <span style={{ fontSize: 12, flex: '1 1 260px' }}>{restoreConfirmText(corpName, selVid, !!detail.restore)}</span>
                          <button type="button" ref={cancelRef} style={off(btn, busy)} disabled={busy} onClick={() => { backToRestore.current = true; setConfirm(false); }}>취소</button>
                          <button type="button" {...lockedButtonProps(busy, restore, { ...btnPri, background: 'var(--red)', borderColor: 'var(--red)', color: '#ffffff' })}>{busy ? '되돌리는 중…' : '되돌리기 확인'}</button>
                        </>
                      )}
                    </div>
                  ) : null}
                  {!list.canRestore ? <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>되돌리기는 관리자(이 법인 쓰기 범위)만 할 수 있습니다.</span> : null}
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function RackTool() {
  const [tree, setTree] = useState(null);
  const [treeErr, setTreeErr] = useState(null);
  const [corpId, setCorpId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [roomId, setRoomId] = useState('');
  const [viewRaw, setView] = useState(null);
  const [viewErr, setViewErr] = useState(null);
  const [loadingRoom, setLoadingRoom] = useState(false);
  const [mode, setMode] = useState('kind');
  const [face, setFace] = useState('front');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(false);
  const [selId, setSelId] = useState('');
  const [modal, setModalRaw] = useState(null);   // { kind, ... }
  const modalRef = useRef(null);
  modalRef.current = modal;
  // 창을 연 자리로 초점을 되돌린다(창 안 첫 칸으로 옮긴 초점이 닫은 뒤 문서 맨 앞으로 떨어지지 않게 — 2회차 점검 화면 6).
  //   32회차 R32W-2: 연 단추가 그 저장으로 사라졌으면(장비 빼기 · 랙 지우기 · 미배치 놓기) 연 때 적어 둔 그 단추의 복구 자리로(rackFocus.js).
  //   R32W-1 · 4: 누른 단추가 그 결과로 사라져 초점이 body 로 빠지면 가까운 복구 자리(`data-focus-rescue`)로 — 랙 화면 뿌리에 거는 규칙 하나.
  const [rescueRef, rescueRoot] = useFocusRescue();
  const lastFocus = useRef(null);
  const [modalErr, setModalErr] = useState('');
  // 창을 여는 길은 이것 하나다(`setModalRaw` 는 여기서만) — 열 때 앞 창의 저장 실패 사유를 비운다(56회차 R56W-4: 입구마다 사유 비우기를 따로 적어
  //   다섯 입구의 비우기가 시험에 닿지 않았다 — `closeModal` 은 사유를 남기므로 비우지 않는 입구로 연 새 창에 앞 창의 409 사유가 떴다).
  const setModal = useCallback((m) => {
    if (m) setModalErr('');
    if (m && !modalRef.current && typeof document !== 'undefined') lastFocus.current = openerOf(document, rescueRoot.current);
    // 장비 · 랙 창은 **연 때의 전산실**을 담아 둔다 — 늦게 온 응답이 선택을 바꾼 뒤 그 창으로 다른 전산실에 쓰지 않게(3회차 점검 화면 1 · savePlace 등의 wrongRoom).
    setModalRaw(modalWithRoom(m, roomIdRef.current));
  }, [rescueRoot]);   // rescueRoot 는 바뀌지 않는 ref
  useEffect(() => {
    if (modal) return;
    const saved = lastFocus.current; lastFocus.current = null;
    if (saved) restoreFocusAfterClose(saved, document);
  }, [modal]);
  const [busy, setBusy] = useState(false);
  const [busyModal, setBusyModal] = useState(null);   // 지금 가고 있는 저장을 시작한 창(끌어 놓기면 null)
  // 판 되돌리기가 끝났다는 신호 — 창이 닫혔다 다시 열려도(새 창) 그 법인의 판 목록을 다시 읽게 한다(49회차 R49W-3).
  const [verSignal, setVerSignal] = useState({ corp: null, n: 0 });
  // 50회차 R50W-1: 랙 종류 동작(요청 + 목록 다시 읽기)이 가는 수 — 창이 아니라 여기서 센다(동작 중 닫았다 다시 연 창도 끝날 때까지 잠긴다 · rackView.js pendingRun).
  const [typesPending, setTypesPending] = useState(0);
  const [typesNeed, setTypesNeed] = useState(0);   // 53회차: 랙 종류 쓰기 뒤 다시 읽기의 번호(그보다 앞 읽기의 목록이면 창을 잠근다)
  const [treeSeq, setTreeSeq] = useState(0); const treeSeqRef = useRef(0);   // 화면 목록을 그린 읽기의 번호(latestLoader 가 넘긴다)
  const typesRun = useMemo(() => pendingRun(setTypesPending), []);
  // 쓰기 추적표 — 이 화면에서 원장으로 가는 쓰기는 모두 이것을 지난다(run · 판 되돌리기 — rackView.js writeTracker · 47회차 R47W-1 구조 재설계).
  //   두 고치기 창의 잠금은 이 표와 화면 자료의 읽은 순번(readAt)으로 한 번 판정한다(`editOpenBlocked` — 45회차 `valsPending` · 46회차 `busyRoom` 을 대신한다).
  const [writes, dispatchWrites] = useReducer(writesReducer, WRITES_IDLE);
  const wt = useRef(null);
  if (!wt.current) wt.current = writeTracker((body) => postJson('/tools/rack/op', body), dispatchWrites);
  // '저장 중' 한 줄은 저장이 SLOW_SAVE_MS 넘게 걸릴 때만 보인다 — 바로 끝나는 저장(끌어 놓기)마다 줄이 생겼다 사라져 랙 그림이 한 번 내려갔다 올라왔다(4회차 점검 화면 제안 1 · 실측 29px).
  //   줄 조건에는 busy 도 함께 본다 — slowSave 는 effect 에서야 꺼지므로, 저장이 끝나 창이 닫히는 렌더에 줄이 잠깐 비쳤다(5회차 점검 화면 1 · 재현).
  const [slowSave, setSlowSave] = useState(false);
  useEffect(() => {
    if (!busy) { setSlowSave(false); return undefined; }
    const t = setTimeout(() => setSlowSave(true), SLOW_SAVE_MS);
    return () => clearTimeout(t);
  }, [busy]);
  // 저장 중에도 창은 닫을 수 있다 — 응답이 오지 않으면 갇히기 때문(2회차 점검 화면 3). 늦게 온 응답은 '그 저장을 시작한 창' 일 때만 창을 닫고 오류를 싣는다(run 의 sameModal).
  const closeModal = useCallback(() => { setModal(null); }, [setModal]);
  const corpIdRef = useRef('');
  corpIdRef.current = corpId;
  const siteIdRef = useRef('');
  siteIdRef.current = siteId;
  const lastRoomErr = useRef(null);   // 가장 최근 전산실 조회 실패(충돌 뒤 문구가 ‘없어짐’ 과 ‘일시 실패’ 를 가른다)
  const [note, setNote] = useState(null);     // { tone, text }
  // 끌기 상태(끄는 것 · 미리 보기)의 전이는 rackView.js dragReducer 하나(39회차 R39W-1)
  const [dnd, dispatchDrag] = useReducer(dragReducer, DRAG_IDLE);
  const dragInfo = dnd.info;
  const preview = dnd.preview;
  // 전산실 조회의 순번 · 앞 요청 끊기(17회차 K17-1 — 재현: 쓰기 뒤 다시 불러오기마다 새 요청을 보내고 앞 응답은 버리는데, 서버는 그 앞 요청도 끝까지 다시 읽어
  //   병적 원장의 이어 끌어 놓기에서 마지막 화면이 약 4배 늦었다 · 서버는 끊긴 요청을 다시 읽지 않는다 — 웹만 끊어서는 효과가 없었다). 판정은 rackView.js roomRequests 하나(18회차 T18-2).
  const roomReq = useRef(null);
  if (!roomReq.current) roomReq.current = roomRequests();
  useEffect(() => () => { roomReq.current?.cancel(); }, []);
  const roomIdRef = useRef('');
  roomIdRef.current = roomId;
  const viewRawRef = useRef(null);
  viewRawRef.current = viewRaw;
  // 화면 · 쓰기에 쓰는 전산실 응답은 **지금 고른 전산실의 것만**(늦게 온 다른 전산실 응답 · 법인을 바꾼 뒤 남은 응답으로 보이지 않는 원장에 쓰지 않게 — 점검 C1).
  const view = viewRaw && viewRaw.room?.id === roomId ? viewRaw : null;
  // 두 고치기 창(랙 · 장비)의 잠금 — 이 전산실 · 법인으로 가는 쓰기가 가는 동안 · 화면 자료를 읽으려고 보낸 뒤 끝난 쓰기가 값을 바꿨으면 다시 불러올 때까지(`editOpenBlocked` — 47회차)
  const editLock = editOpenBlocked(view, writes);

  // 늦게 온 이전 응답은 버리고 가장 새 읽기를 기다린다(51회차 R51W-2 — 랙 종류 동작 잠금이 그 쓰기를 담은 목록이 올 때까지 · rackView.js latestLoader).
  const loadTree = useMemo(() => latestLoader(() => fetchJson('/tools/rack'), { ok: (t, my) => { treeSeqRef.current = my; setTreeSeq(my); setTree(t); setTreeErr(null); }, fail: (e) => setTreeErr(e) }), []);
  // 53회차 R53W-1: 랙 종류 동작 뒤 다시 읽기가 실패하면 창의 목록은 쓰기 전 것일 수 있다 — 그 읽기 번호(typesNeed) 이상을 그릴 때까지 창을 잠그고 창 안에 실패 띠를 둔다(rackView.js typesListStale).
  const reloadAfterTypes = useMemo(() => typesReloadHold(loadTree, () => treeSeqRef.current, setTypesNeed), [loadTree]);

  const loadRoom = useCallback(async (id) => {
    const rq = roomReq.current;
    const t = rq.begin();   // 앞 요청을 끊고 순번을 올린다 — 빈 전산실로 바꿀 때도(점검 C1 · 17회차 K17-1)
    const my = t.my;
    if (!id) { setView(null); setViewErr(null); setLoadingRoom(false); return null; }
    setLoadingRoom(true);
    setViewErr(null);   // ‘낡음’(= 편집 잠금)은 화면 자료에 붙어 있어(staleErr) 여기서 지워지지 않는다 — 이 오류는 보여 줄 화면이 없을 때만 쓴다
    const readAt = wt.current.now();   // 이 조회를 보내는 때의 쓰기 순번 — 이보다 뒤에 끝난 쓰기가 값을 바꿨으면 이 자료로는 고치기 창을 열지 않는다(47회차)
    try {
      const v = await fetchJson(`/tools/rack/room/${encodeURIComponent(id)}`, {}, t.signal);
      if (!rq.latest(t) || id !== roomIdRef.current) return null;   // 늦게 온 이전 응답 · 다른 전산실 응답은 버린다
      setView({ ...v, loadSeq: my, readAt }); setViewErr(null); lastRoomErr.current = null;
      return v;
    } catch (e) {
      if (rq.aborted(t)) return null;   // 끊은 앞 요청(뒤 요청이 화면을 맡는다) — 실패로 그리지 않는다
      // 2회차 반증 B-3: ‘다시 불러오지 못한 화면’ 표시를 오류 상태 하나(viewErr)에 두면, 다른 전산실을 눌렀다 곧바로 돌아올 때 그 표시만 지워지고 낡은 화면이 잠금 없이 그려졌다.
      //   표시를 **그 전산실의 화면 자료**에 붙인다 — 그 전산실을 다시 불러오는 데 성공해 자료가 통째로 바뀔 때만 사라진다(이 실패보다 나중에 받은 자료는 건드리지 않는다).
      //   1회차 점검 정확성 2: 일시 실패(5xx · 네트워크)에 직전 화면까지 지우지 않는다 — 없어진 전산실(404) · 권한 없음(403)일 때만 비운다.
      setView((v) => viewAfterLoadFail(v, id, my, e));
      if (rq.latest(t) && id === roomIdRef.current) { setViewErr(e); lastRoomErr.current = e; }
      return null;
    } finally { if (rq.latest(t)) setLoadingRoom(false); }
  }, []);

  useEffect(() => { loadTree(); }, [loadTree]);

  // 고른 법인 · 데이터센터 · 전산실이 목록에서 사라졌으면 첫 항목으로(목록이 바뀔 때만).
  const sites = useMemo(() => (tree?.sites || []).filter((s) => s.corpId === corpId), [tree, corpId]);
  const rooms = useMemo(() => (tree?.rooms || []).filter((r) => r.siteId === siteId), [tree, siteId]);
  useEffect(() => {
    if (!tree) return;
    const corps = tree.corps || [];
    if (!corps.some((c) => c.id === corpId)) setCorpId(corps.find((c) => (tree.sites || []).some((s) => s.corpId === c.id))?.id || corps[0]?.id || '');
  }, [tree, corpId]);
  useEffect(() => { if (tree && !sites.some((s) => s.id === siteId)) setSiteId(sites[0]?.id || ''); }, [tree, sites, siteId]);
  useEffect(() => { if (tree && !rooms.some((r) => r.id === roomId)) setRoomId(rooms[0]?.id || ''); }, [tree, rooms, roomId]);
  // 전산실을 바꾸면 고른 장비 · 미리 보기를 지우고 다시 불러온다(알림 줄은 사용자가 직접 고를 때만 지운다 — 선택 칸의 onChange).
  useEffect(() => { setSelId(''); dispatchDrag({ type: 'room' }); loadRoom(roomId); }, [roomId, loadRoom]);

  const corp = (tree?.corps || []).find((c) => c.id === corpId);
  const { canEdit } = roomEditState(view);   // 다시 불러오지 못한(낡은) 화면에서는 편집을 잠근다 — ‘다시 시도’ 로 최신을 받은 뒤에
  const corpWritable = !!corp?.writable;
  useEffect(() => { if (!editAvailable(canEdit, corpWritable)) setEdit(false); }, [canEdit, corpWritable]);

  const placesByRack = useMemo(() => {
    const m = new Map();
    for (const p of view?.places || []) { if (!m.has(p.rackId)) m.set(p.rackId, []); m.get(p.rackId).push(p); }
    return m;
  }, [view]);
  const selected = (view?.places || []).find((p) => p.id === selId) || null;
  const selRack = selected ? (view?.racks || []).find((r) => r.id === selected.rackId) : null;
  const sum = useMemo(() => roomSummary(view), [view]);
  // 개선 3: 미배치 서버는 검색어로 거르고(랙 강조와 같은 검색 칸), 한 번에 UNPLACED_PAGE 대씩 그린다(예전엔 앞 50대만 끌 수 있었다).
  const [exporting, setExporting] = useState(null);   // 내보내는 대상 { roomId, name } | null
  const [unplacedShow, setUnplacedShow] = useState(UNPLACED_PAGE);
  const unplacedHit = useMemo(() => (view?.unplaced || []).filter((u) => matchUnplaced(u, q)), [view, q]);
  useEffect(() => { setUnplacedShow(UNPLACED_PAGE); }, [q, roomId]);

  const say = (tone, text, tag = null) => setNote({ tone, text, ...(tag || {}) });   // tag = 알림의 대상 표식(엑셀 실패 `xlsxRoom` — 42회차 R42W-1)

  /** 지금 보고 있는 자리(법인 · 데이터센터 · 전산실 · 열린 창) — 늦게 온 응답이 ‘그 쓰기를 시작한 자리’ 인지 대조하는 데 쓴다. */
  const whereNow = () => ({ corp: corpIdRef.current, site: siteIdRef.current, room: roomIdRef.current, modal: modalRef.current });
  /** 그 뒤로 사용자가 자리를 옮기거나 다른 창을 열지 않았는가(쓰기 뒤 선택을 새 항목으로 옮겨도 되는가). */
  const unmoved = (at) => sameSpot(at, whereNow());

  /**
   * 쓰기 연산 하나 — 409(충돌 · 겹침)는 사유를 그대로 보여 주고, 판이 바뀌었으면 최신을 다시 불러온다.
   * `roomId` · `siteId` · `corpId` = 이 쓰기의 대상 자리. 응답이 왔을 때 그 자리를 보고 있지 않으면 알림을 띄우지 않는다
   * (저장 중에도 창을 닫을 수 있어, 닫고 다른 법인 · 전산실로 간 화면에 ‘추가했습니다’ 가 떴다 — 2회차 반증 C5 · 3회차 점검 화면 2).
   */
  //   쓰기 추적표(`wt.current.track`)가 몸통 전체를 감싼다 — 충돌 뒤 다시 불러오기까지 그 전산실의 쓰기는 '가는 중' 이다(47회차 R47W-2) · 보내기는 추적표의 post 로만.
  //   59회차 R59W-3(W 재현 · 그 전부터): 요청이 던지고 결과를 모르면(`writeThrowOutcome` — 끊김 · 시한 · 502 · 504) 그렇게 적고 전산실 · 트리를 다시 읽는다 —
  //   예전엔 실패로 단정해 다시 읽지 않아, 서버가 커밋한 뒤 응답만 잃으면 화면은 옛 값이고 다시 저장하면 자기 저장 때문에 '다른 사람이 먼저 바꿨습니다' 가 떴다.
  //   다시 읽기는 쓰기가 **끝난 뒤**(추적표가 '바꿨을 수 있음' 을 남긴 뒤 — R59W-2)에 보낸다: 몸통 안에서 보내면 그 조회의 순번이 끝난 순번보다 작아 고치기 창이 잠긴 채 남는다.
  const run = useCallback(async (body, { okText = '저장했습니다.', closeModal = true, roomId: writeRoom = '', siteId: writeSite = '', corpId: writeCorp = '', applied = false } = {}) => {
    let unknown = false;
    const out = await wt.current.track({ room: writeRoom }, async (post) => {
      // 1회차 점검 성능 축: 응답이 늦는 동안 전산실을 바꾸거나 다른 창을 열 수 있다 — 이 쓰기를 시작한 전산실 · 창일 때만 rev 반영 · 창 닫기 · 알림을 한다.
      const modalAtStart = modalRef.current;
      const sameModal = () => modalRef.current === modalAtStart;
      const sameRoom = () => spotVisible({ room: writeRoom, site: writeSite, corp: writeCorp }, { room: roomIdRef.current, site: siteIdRef.current, corp: corpIdRef.current });
      setBusy(true); setBusyModal(modalAtStart); setModalErr('');
      try {
        const r = await post(body, { applied });
        if (r?.ok === false) {
          const why = r.reason || '저장하지 못했습니다.';
          if (r.code === 'revConflict') {
            const fresh = await loadRoom(roomIdRef.current);
            // 창을 닫지 않는다(입력 유지 — 점검 C20). 최신 배치를 못 불러왔으면 그렇게 말한다(불러온 것처럼 '다시 저장하면 반영' 이라 하지 않는다 — 2회차 점검 화면 5).
            //   전산실이 없어졌거나 권한이 없어졌으면(404 · 403) 다시 저장해도 되지 않는다 — 처음부터 닫고 새로 고치라고 말한다.
            const hint = conflictHint(fresh, lastRoomErr.current);
            if (sameModal()) setModalErr(hint === 'fresh' ? `${why} 고친 칸은 그대로 두었습니다 — 다시 저장하면 고친 칸만 반영합니다.` : hint === 'gone' ? `${why} 그런데 이 전산실을 더 불러올 수 없습니다 — 창을 닫고 새로 고친 뒤 다시 하세요.` : `${why} 그런데 최신 배치를 불러오지 못했습니다 — 잠시 뒤 다시 저장하세요(고친 칸은 그대로 두었습니다).`);
            if (sameRoom()) say('warn', why);
            return null;
          }
          if (sameModal()) setModalErr(why);
          if (sameRoom()) say('err', why);
          return null;
        }
        // 이 화면의 rev 로 쓴 변경이 성공했으면 새 rev 를 바로 반영한다(점검 C19 · `viewAfterWrite`) · 값이 옛것인 동안의 잠금은 쓰기 추적표가 맡는다(47회차).
        if (writeRoom) setView((v) => viewAfterWrite(v, writeRoom, body?.rev, r?.rev));
        if (closeModal && sameModal()) setModal(null);
        if (sameRoom()) say('ok', r?.unchanged ? '바뀐 것이 없어 저장하지 않았습니다.' : okText);
        return r;
      } catch (e) {
        const why = failReasonText(e, '저장하지 못했습니다.');
        unknown = writeThrowOutcome(e) === 'unknown';
        const text = unknown ? writeUnknownText(why) : why;
        if (sameModal()) setModalErr(text);
        if (sameRoom()) say('err', text);
        return null;
      } finally { setBusy(false); setBusyModal(null); }
    });
    if (unknown) await Promise.all([loadRoom(roomIdRef.current), loadTree()]);
    return out;
  }, [loadRoom, loadTree, setModal]);

  // 쓰기 뒤 다시 불러올 전산실은 **그때 고른 전산실**(쓰는 동안 전산실을 바꿨으면 옛 전산실로 화면이 돌아가지 않게 — 점검 C2).
  const afterRoomWrite = async (r) => { if (r) await Promise.all([loadRoom(roomIdRef.current), loadTree()]); return r; };

  // ── 끌어 놓기 ──
  const drag = useMemo(() => ({
    start: (d) => dispatchDrag({ type: 'start', info: d }),
    end: () => dispatchDrag({ type: 'end' }),
    // 끌기 시작(41회차 R41W-1): 이 끌기의 표식을 싣고(`markDragData` — 랙은 그 표식이 든 끌기만 받는다) · 끝 신호는 그 단추에도 직접 건다 —
    //   끄는 도중 단추가 화면에서 빠지면(저장 뒤 다른 랙으로 다시 그림 · 다시 불러오기) 문서 밖 노드의 dragend 는 React 뿌리까지 오지 않는다(노드에 단 처리기는 받는다 — Chromium 실측).
    begin: (e, d, plain, o) => {
      const token = markDragData(e.dataTransfer, plain, o);
      const el = e.currentTarget;
      if (el && typeof el.addEventListener === 'function') el.addEventListener('dragend', () => dispatchDrag({ type: 'end' }), { once: true });
      dispatchDrag({ type: 'start', info: { ...d, token } });
    },
  }), []);
  // 편집이 잠기면(낡은 화면 · 권한 회수 · 편집 끝내기) 끌기 상태를 비운다 — 다시 열려도 옛 끌기 · 미리 보기가 되살아나지 않게(38회차 R38W-1)
  const editing = edit && canEdit;
  useEffect(() => { if (!editing) drag.end(); }, [editing, drag]);
  // 끝 신호를 끝내 받지 못한 끌기(단추가 빠진 노드에도 dragend 를 주지 않는 브라우저)는 다음 포인터 움직임에서 비운다 — 끄는 동안에는 오지 않는다(`pointerEndsDrag` · 41회차 R41W-1)
  useEffect(() => (dragInfo ? attachPointerNet(window, drag.end) : undefined), [dragInfo, drag]);   // 끄는 동안만 · 끝나면 뗀다(42회차 R42W-3)
  const candOf = (rack, y) => {
    if (!dragInfo) return null;
    const size = dragInfo.size || 1;
    const uStart = dropStartU(y, rack.heightU, size);
    const sizeUnknown = dragInfo.type === 'server';   // 미배치 서버는 높이를 모른다 — 가리킨 U 를 시작 U 로 창에 채우고 겹침은 높이를 넣은 뒤 서버가 판정한다
    if (uStart == null) return { rackId: rack.id, uStart: 1, uSize: size, ok: false, reason: '랙보다 큼', sizeUnknown };
    const issue = placementIssue(rack, placesByRack.get(rack.id) || [], { face: dragInfo.face || 'full', uStart, uSize: size }, dragInfo.type === 'place' ? dragInfo.id : '');
    return { rackId: rack.id, uStart, uSize: size, ok: !issue, reason: issue?.code === 'overlap' ? '다른 장비와 겹침' : issue ? '놓을 수 없는 자리' : '', sizeUnknown };
  };
  const onDragOverRack = (rack, y, types) => {
    // 이 화면이 시작한 끌기가 아니면(바깥 끌기 · 끝 신호를 놓쳐 남은 끄는 것) 미리 보기를 그리지 않고 남은 것은 비운다(41회차 R41W-1)
    if (!ownsDrag(dragInfo, types)) { if (dragInfo || preview) drag.end(); return; }
    const c = candOf(rack, y);
    if (c && !samePreview(preview, c)) dispatchDrag({ type: 'over', cand: c });   // 같은 자리면 보내지 않는다(dragover 마다 다시 그리지 않게)
  };
  const onDragLeaveRack = (rack) => { dispatchDrag({ type: 'leave', rackId: rack.id }); };
  const onDropRack = async (rack, y, types) => {
    // 놓인 것이 이 화면이 시작한 그 끌기일 때만 쓴다 — 남은 끄는 것으로 바깥 끌기(링크 · 글 · 파일)를 판정해 장비를 옮기지 않게(41회차 R41W-1 — W 재현: 'A01 U37 자리로 옮겼습니다')
    const mine = ownsDrag(dragInfo, types);
    const c = mine ? candOf(rack, y) : null;
    const d = mine ? dragInfo : null;
    drag.end();
    if (!c || !d) return;
    if (busy) { say('warn', '앞 변경을 저장하는 중입니다 — 끝난 뒤 다시 놓으세요.'); return; }
    if (!c.ok) { say('err', `${rack.name} U${c.uStart} 자리에는 놓을 수 없습니다(${c.reason}).`); return; }
    if (d.type === 'place') {
      if (!view) return;
      // 랙 id 는 항상 보낸다 — 쓰기 직후 재조회가 오기 전의 화면은 장비 위치가 옛 값이라, 화면의 위치로 '같은 랙' · '제자리' 를 판단하면 서버가 다른 랙 안에서 옮긴다
      //   (2회차 점검 정확성 2 · 재현). 제자리면 서버가 unchanged 로 답한다.
      const writeRoom = view.room.id;
      const r = await run({ op: 'place.update', id: d.id, rackId: rack.id, rev: view.rev, place: { uStart: c.uStart } },
        { okText: `${rack.name} U${c.uStart} 자리로 옮겼습니다.`, closeModal: false, roomId: writeRoom, applied: true });
      // 내 옮기기를 화면에 바로 반영한다(재조회가 끝날 때까지 낡은 위치 + 새 rev 로 남지 않게).
      //   랙을 건너 옮겼으면 두 랙의 머리 합계(사용 U · 전력 · 대수)는 옛 값이다 — 다시 불러올 때까지 숫자 대신 ‘다시 불러오는 중’ 으로(2회차 반증 C6).
      if (r && !r.unchanged) setView((v) => viewAfterMove(v, writeRoom, d.id, rack.id, c.uStart));
      afterRoomWrite(r);
    } else if (d.type === 'server') {
      // 미배치 서버 — 높이를 모르므로 1U 로 가정하지 않고 입력 창을 연다(위치는 놓은 자리로 채운다).
      setModal({ kind: 'place', init: placeInitOf(d, rack.id, c.uStart) });
    }
  };

  // 장비 · 랙 창의 저장 전 확인: 화면 자료가 있고, 그 창을 연 전산실을 지금도 보고 있는가(아니면 다른 전산실의 rev · 랙으로 쓰게 된다 — 3회차 점검 화면 1).
  const ROOM_CHANGED_TEXT = '이 창을 연 뒤 보고 있는 전산실이 바뀌었습니다 — 창을 닫고 다시 여세요.';
  // 전산실이 바뀐 창은 저장을 누르기 전에도 알린다(그 창의 '랙' 칸에는 지금 보고 있는 다른 전산실의 랙이 보인다 — 4회차 점검 화면 제안 3).
  const roomChangedText = lostViewReason(view, modal) === 'roomChanged' ? ROOM_CHANGED_TEXT : '';
  // 저장을 눌러 남은 '전산실이 바뀌었습니다' 문구는, 원래 전산실로 돌아와 더는 해당하지 않으면 보이지 않는다(그때는 저장도 된다 — 5회차 점검 화면 관찰).
  const shownModalErr = modalErr === ROOM_CHANGED_TEXT ? '' : modalErr;
  const lostView = () => {
    const why = lostViewReason(view, modal);
    if (why === 'noView') setModalErr('전산실을 다시 불러오지 못했습니다 — 창을 닫고 새로 고친 뒤 다시 하세요.');
    else if (why === 'roomChanged') setModalErr(ROOM_CHANGED_TEXT);
    return !!why;
  };
  const nothingChanged = () => { setModal(null); say('ok', '바뀐 것이 없어 저장하지 않았습니다.'); };
  const savePlace = async (f, f0) => {
    if (lostView()) return;
    const keys = ['face', 'uStart', 'uSize', 'kind', 'label', 'model', 'note', 'opW', 'ratedW', 'weightKg', ...(modal.init.serialHidden ? [] : ['serial', 'extraSerials'])];
    let r;
    if (modal.init.id) {
      // 1회차 점검 성능 축(MEDIUM · 재현): 창을 연 때의 값을 전부 보내면, 그 사이 바뀐 값(내 직전 옮기기 · 다른 관리자의 변경)을 옛 값으로 조용히 되돌린다 — 달라진 칸만 보낸다.
      const place = changedFields(f0, f, keys);
      const moved = String(f.rackId ?? '') !== String(f0?.rackId ?? '');
      if (!Object.keys(place).length && !moved) { nothingChanged(); return; }
      r = await run({ op: 'place.update', id: modal.init.id, ...(moved ? { rackId: f.rackId } : {}), rev: view.rev, place }, { roomId: view.room.id });
    } else {
      const place = Object.fromEntries(keys.map((k) => [k, f[k]]));
      r = await run({ op: 'place.add', rackId: f.rackId, rev: view.rev, place }, { okText: '장비를 놓았습니다.', roomId: view.room.id });
    }
    if (r?.id) setSelId(r.id);
    afterRoomWrite(r);
  };

  // 20회차 R20W-1: 법인의 데모(mock) 표시를 지운다(원장 내용은 그대로 · 서버 `demo.accept`) — 확인 뒤 · 끝나면 목록 · 전산실을 다시 불러 표시를 걷는다.
  const acceptDemo = async (a) => {
    if (!a || busy) return;
    if (!window.confirm(demoAcceptConfirmText(a.name))) return;
    const r = await run({ op: 'demo.accept', corpId: a.corpId }, { okText: demoAcceptDoneText(a.name), closeModal: false, corpId: a.corpId });
    if (r) await Promise.all([loadTree(), loadRoom(roomIdRef.current)]);
  };

  const exportXlsx = async () => {
    const job = xlsxTarget(view);   // 이름을 target 으로 두지 말 것 — 5회차 J20 시험이 추가 창 대상(const target =)을 두 곳으로 센다
    if (exporting || !job) return;
    setExporting(job);   // 내보내기는 서버에서 동시 1건 — 끝날 때까지 이 버튼만 잠근다 · 대상(누른 때의 데이터센터 › 전산실)을 잡아 둔다(28회차 R28W-1)
    setNote((n) => noteAfterXlsxStart(n, job));   // 그 전산실의 앞 실패 알림은 누를 때 걷는다(42회차 R42W-1 — 받은 뒤에도 '파일은 저장하지 않았습니다' 가 남았다)
    // 19회차 W19-5: 파일 이름은 서버가 정한다(Content-Disposition — 데이터센터 · 전산실 이름 · 위험 글자 치환). 화면이 이름을 주면 그것이 이겨 데이터센터가 빠지고 치환도 없었다.
    try { await xlsxRetrying(downloadFile, `/tools/rack/room/${encodeURIComponent(job.roomId)}/xlsx`, '', { waitMs: retryWaitMs }); }
    catch (e) { say('err', xlsxFailNotice(job, downloadFailText(e)), { xlsxRoom: job.roomId }); }
    finally { setExporting(null); }
  };

  if (treeErr && !tree) return <ErrorBox error={treeErr} />;
  if (!tree) return <Loading label="랙 실장도" />;

  const corps = tree.corps || [];
  const types = tree.types || [];
  const racks = view?.racks || [];
  const legend = legendOf(mode);
  const demoNotice = demoNoticeOf(tree.demoLeft, corps, corpId);

  return (
    <div ref={rescueRef} data-focus-rescue="" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <span style={grp}>
          <label style={lab} htmlFor="rk-corp">법인</label>
          <Select id="rk-corp" style={sel} value={corpId} onChange={(e) => { setNote(null); setCorpId(e.target.value); }}>
            {!corps.length ? <option value="">볼 수 있는 법인이 없습니다</option> : null}
            {corps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </span>
        <span style={grp}>
          <label style={lab} htmlFor="rk-site">데이터센터</label>
          <Select id="rk-site" style={sel} value={siteId} onChange={(e) => { setNote(null); setSiteId(e.target.value); }}>
            {!sites.length ? <option value="">등록된 데이터센터 없음</option> : null}
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}{s.demo ? ' (데모)' : ''}</option>)}
          </Select>
        </span>
        <span style={{ ...grp, flexWrap: 'wrap' }}>
          <span style={lab}>전산실</span>
          {rooms.length ? <Seg label="전산실" wrap items={rooms.map((r) => [r.id, r.name, `${r.demo ? ' (데모)' : ''} · 랙 ${r.racks}`])} value={roomId} onChange={(id) => { setNote(null); setRoomId(id); }} /> : <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>없음</span>}
        </span>
        <span style={grp}>
          <span style={lab}>겹쳐 보기</span>
          <Seg label="겹쳐 보기" items={[['kind', '종류'], ['status', '상태']]} value={mode} onChange={setMode} />
        </span>
        <Seg label="면" items={[['front', '전면'], ['rear', '후면']]} value={face} onChange={setFace} />
        <SearchBox value={q} onChange={setQ} placeholder="이름 · 모델 · 시리얼 · 호스트 이름 찾기" style={{ flex: '1 1 240px', minWidth: 200 }} />
        {/* 다시 불러오는 중 표시는 이 버튼의 글자로(폭 고정) — 랙 카드 안에 줄로 두면 끌어 놓을 때마다 랙 그림이 27px 내려갔다 올라왔다(5회차 점검 화면 2 · 실측) */}
        <button type="button" style={{ ...btn, minWidth: 112 }} aria-busy={loadingRoom && !!view} onClick={() => { loadTree(); loadRoom(roomId); }}>{loadingRoom && view ? '불러오는 중…' : '새로 고침'}</button>
        {view && canCsv() ? <button type="button" {...lockedButtonProps(!!exporting, exportXlsx, btn)} title={exporting ? `‘${exporting.name}’ 내보내는 중` : undefined}>{xlsxButtonText(exporting, view.room?.id)}</button> : null}
        {corpId ? <button type="button" style={btn} onClick={() => setModal({ kind: 'versions' })}>판 기록</button> : null}
        {tree.canEditTypes ? <button type="button" style={btn} onClick={() => setModal({ kind: 'types' })}>랙 종류</button> : null}
        {tree.canEditTypes ? <button type="button" style={btn} onClick={() => setModal({ kind: 'census' })}>가림 집계</button> : null}
        {editAvailable(canEdit, corpWritable) ? <button type="button" style={edit ? btn : btnPri} aria-pressed={edit} onClick={() => setEdit((x) => !x)}>{edit ? '편집 끝내기' : '배치 편집'}</button> : null}
      </div>

      {edit ? <EditBand corpWritable={corpWritable} corpId={corpId} siteId={siteId} siteName={sites.find((x) => x.id === siteId)?.name || ''} view={view} canEdit={canEdit} firstRackId={racks[0]?.id || ''}
        onOpen={setModal} /> : null}

      {/* 33회차 R33W-1: 배너 · 알림 · 본문을 감싼 복구 자리 — 배너의 단추(다시 시도 · 받아들이기 · 알림 닫기)가 그 결과로 사라지면 여기로 옮긴다.
          예전엔 가장 가까운 자리가 뿌리라 다음 Tab 이 화면 처음('법인' 고르기)으로 가고 화면이 맨 위로 굴렀다(뿌리로는 본문에서 옮기지 않는다 — `rackFocus.js`).
          이 칸 다음 Tab 은 본문의 첫 단추(랙 판)로 이어진다 · 뿌리와 같은 세로 묶음 · 같은 간격이라 모양은 바뀌지 않는다. */}
      <div data-focus-rescue="" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <ListStaleBanner what="목록을" data={tree} error={treeErr} onRetry={() => { loadTree(); loadRoom(roomIdRef.current); }} />
      {/* 실서비스 원장에 남은 데모(mock) 장비(반증 D5 — 사람 손이 닿아 자동 정리에서 남긴 법인) */}
      {/*   20회차 R20W-1: 데모 값과 실제 값이 같으면 고쳐서 표시를 풀 길이 없다 — 지금 법인을 고칠 수 있으면 '실제 자료로 받아들이기'(법인 표시를 한 번에 지운다 · 확인 · 감사) */}
      <DemoNoticeBar notice={demoNotice} busy={busy} onAccept={acceptDemo} />
      {/* 저장 중 창을 닫았거나 끌어 놓은 직후 — 저장이 아직 가고 있음을 밝힌다(응답이 늦으면 다른 저장이 막히는 이유가 화면에 없었다 — 3회차 점검 화면 제안 1) */}
      {busy && slowSave && !modal ? <div role="status" style={{ fontSize: 12, color: 'var(--text-dim)', padding: '0 2px' }}>변경을 저장하는 중입니다… 끝날 때까지 다른 저장은 기다립니다.</div> : null}
      {note ? (
        <div role={note.tone === 'err' ? 'alert' : 'status'} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '8px 12px', borderRadius: 8, fontSize: 12, minWidth: 0,
          border: `1px solid ${note.tone === 'ok' ? 'var(--green)' : note.tone === 'warn' ? 'var(--amber)' : 'var(--red)'}`,
          background: note.tone === 'ok' ? 'rgba(34,197,94,.10)' : note.tone === 'warn' ? 'rgba(245,158,11,.12)' : 'rgba(239,68,68,.12)' }}>
          <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>{note.text}</span>
          <button type="button" style={{ ...btn, height: 26 }} onClick={() => setNote(null)}>닫기</button>
        </div>
      ) : null}

      {!corps.length ? (
        <div style={{ ...card, padding: 18, fontSize: 13, color: 'var(--text-dim)' }}>이 계정이 볼 수 있는 법인이 없습니다(법인에 할당된 vCenter 가 범위 안에 있어야 합니다).</div>
      ) : !sites.length || !rooms.length ? (
        <div style={{ ...card, padding: 18, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
          <strong>{!sites.length ? emptyCorpText(corp?.name) : '이 데이터센터에 전산실이 없습니다.'}</strong>
          <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{corpWritable ? (edit ? '아래 버튼으로 추가하세요.' : '‘배치 편집’ 을 켜고 데이터센터 · 전산실 · 랙을 추가하세요.') : '관리자가 데이터센터 · 전산실 · 랙을 등록하면 여기에 실장도가 나옵니다.'}</span>
          {corpWritable ? <button type="button" style={btnPri} onClick={() => { setEdit(true); setModal(!sites.length ? { kind: 'site', corpId } : { kind: 'room', siteId, siteName: sites.find((x) => x.id === siteId)?.name || '' }); }}>{!sites.length ? '데이터센터 추가' : '전산실 추가'}</button> : null}
        </div>
      ) : viewErr && !view ? <ErrorBox error={viewErr} /> : !view ? <Loading label="전산실" /> : (
        <>
          {/* 19회차 S19-1: iDRAC 등록부를 못 읽으면 서버는 '못 읽음' · 미배치는 '—' — 0 · '연결 안 됨' 으로 단정하지 않는다(값이 없는 이유를 밝힌다) */}
          {/*   20회차 R20S-3: iDRAC 등록부만이 아니다 — 서버가 다 읽지 못한 재료를 `registryGaps` 로 싣는다(수집 서버 목록 · 엣지 서버 목록 · 스캔 대역 · 법인 할당 · vCenter 첫 수집) */}
          <RegistryGapNote view={view} />
          <RoomTiles sum={sum} />

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start' }}>
            <div data-focus-rescue="" style={{ ...card, flex: '999 1 560px' }}>
              <RoomStaleBanner view={view} onRetry={() => loadRoom(roomIdRef.current)} />
              {!racks.length ? (
                <div style={{ padding: 18, fontSize: 13, color: 'var(--text-dim)' }}>{emptyRoomText(view)}</div>
              ) : (
                <div style={{ display: 'flex', gap: 14, overflowX: 'auto', padding: 12, alignItems: 'flex-end' }}>
                  {racks.map((r) => (
                    <div key={r.id} style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '0 0 auto' }}>
                      <RackColumn rack={r} places={placesByRack.get(r.id) || []} mode={mode} face={face} q={q} selId={selId} onPick={setSelId}
                        edit={editing} drag={{ ...drag, ...(dragInfo || {}) }} onDragOverRack={onDragOverRack} onDropRack={onDropRack} onDragLeaveRack={onDragLeaveRack} preview={preview} totalsNote={sum.staleNote} />
                      {editing ? <button type="button" aria-label={`랙 ${r.name} 고치기`} {...editButtonProps(editLock, () => setModal({ kind: 'rack', init: r }), { ...btn, height: 26, alignSelf: 'flex-start' })}>랙 고치기</button> : null}
                    </div>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, padding: '8px 14px', borderTop: '1px solid var(--border-soft)', fontSize: 11.5, color: '#aebbd0' }}>
                {legend.map((l) => <span key={l.k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 18, height: 12, borderRadius: 3, background: l.bg, border: `1px solid ${l.bd}` }} />{l.label}</span>)}
                {face === 'rear' ? <span>{mode === 'status' ? '후면 보기 — 점선 테두리 = 앞에서 꽂은 전체 깊이 장비의 뒷면(색은 상태)' : '후면 보기 — 회색 = 앞에서 꽂은 전체 깊이 장비의 뒷면'}</span> : null}
                <span>랙 옆 세로 띠 = 세로 PDU(A · B 계통 수 — 전력 측정값은 표시하지 않습니다)</span>
              </div>
            </div>

            <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div data-focus-rescue="" style={card}>
                <Detail p={selected} rack={selRack} edit={editing} canFix={demoFixable(corps, view.corp?.id ?? corpId)} locked={editLock} onEdit={() => setModal({ kind: 'place', init: { ...selected } })} />
              </div>
              <div data-focus-rescue="" style={card}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px' }}>
                  <strong>미배치 서버</strong><span style={{ color: 'var(--text-dim)' }}>{view.unplacedTotal == null ? '—' : q.trim() && unplacedMode(view) === 'list' ? `${unplacedHit.length} / ${view.unplacedTotal}` : view.unplacedTotal}</span>
                  <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-dim)' }}>{unplacedMode(view) === 'unknown' ? UNPLACED_UNKNOWN_SUB : editing ? '랙으로 끌어 놓기' : 'iDRAC 등록 · 원장에 없음'}</span>
                </div>
                {unplacedMode(view) === 'unknown' ? <div role="status" style={{ padding: '8px 14px', fontSize: 12, color: '#fde68a', borderTop: '1px solid var(--border-soft)' }}>{UNPLACED_UNKNOWN_TEXT}</div> : unplacedMode(view) === 'list' ? (<>
                <div style={{ maxHeight: 360, overflowY: 'auto' }}>
                {unplacedHit.slice(0, unplacedShow).map((u) => (
                  <div key={u.serverId}
                    draggable={editing}
                    onDragStart={editing ? (e) => drag.begin(e, { type: 'server', size: 1, face: 'full', ...u }, u.serverId) : undefined}
                    onDragEnd={() => drag.end()}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderTop: '1px solid var(--border-soft)', minHeight: 44, boxSizing: 'border-box', cursor: editing ? 'grab' : 'default' }}>
                    <span style={{ fontSize: 10, fontWeight: 700, border: '1px solid var(--border)', borderRadius: 5, padding: '1px 6px', color: '#c3cee0' }}>서버</span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ ...mono, fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.name || u.hostname || u.serverId}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{[u.model, u.serviceTag].filter(Boolean).join(' · ') || '—'}</div>
                    </div>
                    {editing && racks.length ? <button type="button" style={{ ...btn, height: 26 }} aria-label={`${u.name || u.hostname || '서버'} 놓기`} onClick={() => setModal({ kind: 'place', init: placeInitOf(u, racks[0].id) })}>놓기</button> : null}
                  </div>
                ))}
                </div>
                {q.trim() && !unplacedHit.length && (view.unplaced || []).length ? <div style={{ padding: '8px 14px', fontSize: 12, color: 'var(--text-dim)', borderTop: '1px solid var(--border-soft)' }}>검색어와 맞는 미배치 서버가 없습니다.</div> : null}
                {unplacedHit.length > unplacedShow ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '8px 14px', fontSize: 11, color: 'var(--text-dim)', borderTop: '1px solid var(--border-soft)' }}>
                    <span style={{ flex: 1, minWidth: 0 }}>{unplacedShow}대를 보여 줍니다({unplacedHit.length - unplacedShow}대 더 있음) — 검색 칸에 이름 · 모델 · 서비스 태그를 넣어 좁힐 수 있습니다.</span>
                    <button type="button" style={{ ...btn, height: 26 }} onClick={() => setUnplacedShow((n) => n + UNPLACED_PAGE)}>더 보기</button>
                  </div>
                ) : null}
                {view.unplacedTotal > (view.unplaced || []).length ? <div style={{ padding: '8px 14px', fontSize: 11, color: 'var(--text-dim)', borderTop: '1px solid var(--border-soft)' }}>서버가 많아 앞 {(view.unplaced || []).length}대만 받았습니다(전체 {view.unplacedTotal}대) — 검색은 받은 목록 안에서만 됩니다.</div> : null}
                </>) : <div style={{ padding: '8px 14px', fontSize: 12, color: 'var(--text-dim)', borderTop: '1px solid var(--border-soft)' }}>미배치 서버의 목록(등록부 이름 · 서비스 태그)은 관리자에게만 보입니다 — 이 계정에는 대수만 보입니다.</div>}
                {view.serversNoTag ? <div style={{ padding: '8px 14px', fontSize: 11, color: 'var(--text-dim)', borderTop: '1px solid var(--border-soft)' }}>서비스 태그를 못 읽었거나 태그가 공통 기본값(여러 서버가 같은 값)인 서버 {view.serversNoTag}대는 태그로 이을 수 없어 미배치에서 뺐습니다.</div> : null}
              </div>
              <div style={card}>
                <div style={{ padding: '10px 14px', display: 'flex', gap: 8, alignItems: 'center' }}><strong>변경 이력</strong><span style={{ fontSize: 11, color: 'var(--text-dim)' }}>최근 {view.logs.length}건</span></div>
                {view.logs.length ? (
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 300, overflowY: 'auto', borderTop: '1px solid var(--border-soft)' }}>
                    {view.logs.map((l, i) => (
                      <li key={`${l.ts}-${i}`} style={{ padding: '7px 14px', borderBottom: '1px solid var(--border-soft)', fontSize: 12, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <span style={{ display: 'flex', flexWrap: 'wrap', gap: '0 8px', color: 'var(--text-dim)', fontSize: 11 }}>
                          <span style={mono}>{new Date(l.ts).toLocaleString()}</span>
                          <span style={{ color: 'var(--text)', fontWeight: 600 }}>{ACTION_LABEL[l.action] || l.action}</span>
                          {l.user ? <span>{l.user}</span> : null}
                        </span>
                        <span style={{ overflowWrap: 'anywhere' }}>{l.detail}</span>
                      </li>
                    ))}
                  </ul>
                ) : <div style={{ padding: '0 14px 12px', fontSize: 12, color: 'var(--text-dim)' }}>아직 변경이 없습니다.</div>}
              </div>
            </div>
          </div>
        </>
      )}
      </div>

      {modal?.kind === 'place' ? (
        <PlaceModal init={modal.init} racks={racks} busy={busy} saving={busy && busyModal === modal} error={roomChangedText || shownModalErr} onClose={closeModal} onSave={savePlace}
          onRemove={async () => {
            if (lostView()) return;
            if (!window.confirm(`‘${modal.init.label || modal.init.serial || '이름 없음'}’ 을(를) 랙에서 뺄까요? 판 기록에서 되돌릴 수 있습니다.`)) return;
            const r = await run({ op: 'place.remove', id: modal.init.id, rev: view.rev }, { okText: '장비를 뺐습니다.', roomId: view.room.id }); if (r) setSelId(''); afterRoomWrite(r);
          }} />
      ) : null}
      {modal?.kind === 'rack' ? (
        <RackModal init={modal.init} types={types} busy={busy} saving={busy && busyModal === modal} error={roomChangedText || shownModalErr} onClose={closeModal}
          onSave={async (f, f0) => {
            if (lostView()) return;
            let r;
            if (modal.init.id) {   // 고치기는 달라진 칸만(장비 고치기와 같은 이유)
              const rack = changedFields(f0, f, ['name', 'row', 'role', 'pduA', 'pduB']);
              if (String(f.typeId || '') !== String(f0?.typeId || '')) { rack.typeId = f.typeId; if (!f.typeId) rack.heightU = f.heightU; }
              else if (!f.typeId && String(f.heightU ?? '').trim() !== String(f0?.heightU ?? '').trim()) rack.heightU = f.heightU;
              if (!Object.keys(rack).length) { nothingChanged(); return; }
              r = await run({ op: 'rack.update', id: modal.init.id, rev: view.rev, rack }, { roomId: view.room.id });
            } else {
              const rack = { name: f.name, row: f.row, role: f.role, pduA: f.pduA, pduB: f.pduB, typeId: f.typeId, ...(f.typeId ? {} : { heightU: f.heightU }) };
              r = await run({ op: 'rack.add', roomId: view.room.id, rev: view.rev, rack }, { okText: '랙을 추가했습니다.', roomId: view.room.id });
            }
            afterRoomWrite(r);
          }}
          onRemove={async () => {
            if (lostView()) return;
            if (!window.confirm(`랙 ‘${modal.init.name || ''}’ 을(를) 지울까요? 판 기록에서 되돌릴 수 있습니다.`)) return;
            afterRoomWrite(await run({ op: 'rack.remove', id: modal.init.id, rev: view.rev }, { okText: '랙을 지웠습니다.', roomId: view.room.id }));
          }} />
      ) : null}
      {/* 이름 창은 **연 때의 대상**(modal.id · siteId · corpId)에 쓴다 — 늦게 온 추가 응답이 선택을 바꾼 뒤 저장 · 지우기가 새 항목으로 나갔다(3회차 점검 화면 1 · 재현).
          쓰기 뒤 선택을 새 항목으로 옮기는 것은 사용자가 그 사이 자리를 옮기거나 다른 창을 열지 않았을 때만(unmoved). */}
      {modal?.kind === 'site' ? (
        <NameModal title={`데이터센터 추가 — ${(corps.find((c) => c.id === modal.corpId) || corp)?.name || ''}`} busy={busy} saving={busy && busyModal === modal} error={modalErr} onClose={closeModal}
          onSave={async (name) => {
            const at = whereNow(); const target = nameTarget(modal, at).corpId;
            const r = await run({ op: 'site.add', corpId: target, name }, { okText: '데이터센터를 추가했습니다.', corpId: target });
            if (r) { await loadTree(); if (unmoved(at)) setSiteId(r.id); }
          }} />
      ) : null}
      {modal?.kind === 'site-edit' ? (
        <NameModal title={`데이터센터 이름 · 삭제 — ${modal.name || ''}`} init={modal.name || ''} busy={busy} saving={busy && busyModal === modal} error={modalErr} onClose={closeModal}
          onSave={async (name) => { const { id } = nameTarget(modal); if (await run({ op: 'site.rename', id, name }, { siteId: id })) await loadTree(); }}
          onRemove={async () => { const { id } = nameTarget(modal); if (!window.confirm(`데이터센터 ‘${modal.name || ''}’ 을(를) 지울까요? 판 기록에서 되돌릴 수 있습니다.`)) return; if (await run({ op: 'site.remove', id }, { okText: '데이터센터를 지웠습니다.', siteId: id })) await loadTree(); }} removeLabel="데이터센터 지우기(전산실이 없을 때만)" />
      ) : null}
      {modal?.kind === 'room' ? (
        <NameModal title={`전산실 추가${modal.siteName ? ` — ${modal.siteName}` : ''}`} busy={busy} saving={busy && busyModal === modal} error={modalErr} onClose={closeModal}
          onSave={async (name) => {
            const at = whereNow(); const target = nameTarget(modal, at).siteId;
            const r = await run({ op: 'room.add', siteId: target, name }, { okText: '전산실을 추가했습니다.', siteId: target });
            if (r) { await loadTree(); if (unmoved(at)) setRoomId(r.id); }
          }} />
      ) : null}
      {modal?.kind === 'room-edit' ? (
        <NameModal title={`전산실 이름 · 삭제 — ${modal.name || ''}`} init={modal.name || ''} busy={busy} saving={busy && busyModal === modal} error={modalErr} onClose={closeModal}
          onSave={async (name) => { const { id } = nameTarget(modal); if (await run({ op: 'room.rename', id, name }, { roomId: id })) await Promise.all([loadTree(), loadRoom(roomIdRef.current)]); }}
          onRemove={async () => { const { id } = nameTarget(modal); if (!window.confirm(`전산실 ‘${modal.name || ''}’ 을(를) 지울까요? 판 기록에서 되돌릴 수 있습니다.`)) return; if (await run({ op: 'room.remove', id }, { okText: '전산실을 지웠습니다.', roomId: id })) await loadTree(); }} removeLabel="전산실 지우기(랙이 없을 때만)" />
      ) : null}
      {modal?.kind === 'versions' ? (
        // 20회차: 판 번호는 법인별 순번(19회차 S19-3)이라 창이 열린 채 법인이 바뀌면 고른 번호가 다른 법인의 같은 번호 판을 가리킨다 — 법인마다 창 상태를 새로(key)
        <VersionsModal key={corpId} corpId={corpId} corpName={corp?.name || corpId} isAdmin={!!tree.isAdmin} onClose={closeModal} reloadSignal={verSignal}
          postOp={(body) => wt.current.track({ corp: body?.corpId }, (post) => post(body))}
          onRestored={async (text, forCorp, from) => {
            setVerSignal((v) => ({ corp: forCorp, n: v.n + 1, from }));   // 49회차 R49W-3 ②: 그 사이 다시 연 판 기록 창도 목록을 다시 읽게(되돌린 창 자신은 빼고 — 57회차 R57W-1)
            // 되돌리는 동안 창을 닫았거나 법인을 바꿨을 수 있다 — 그 법인을 보고 있고 그 창이 아직 열려 있을 때만 닫고 알린다.
            //   48회차 R48W-3(W 재현 — 11-26 부터): 법인을 바꿔도 창 객체는 같아(내용만 key 로 새로) 앞 법인의 되돌리기 응답이 새 법인의 판 기록 창을 알림 없이 닫았다.
            const here = spotVisible({ corp: forCorp }, { corp: corpIdRef.current });
            if (here && modalRef.current === modal) setModal(null);
            if (here) say('ok', text);
            await Promise.all([loadTree(), loadRoom(roomIdRef.current)]);
          }}
          onFailed={async (text, forCorp, alive, from, unknown) => {
            // 되돌리기를 시작한 창이 살아 있으면 창 안 문구로 충분하다 — 그 창이 사라졌을 때만(그리고 그 법인을 보고 있을 때만) 알림 줄에 올린다.
            //   49회차 R49W-3(재현 · 12-04 부터): 예전 판정은 창 객체(modal)였는데 법인을 A → B → A 로 오가면 창 객체는 같고 창 안 상태만 새로(key) 만들어져 사유가 사라졌다.
            setVerSignal((v) => ({ corp: forCorp, n: v.n + 1, from }));
            if (restoreFailNotice(alive, forCorp, corpIdRef.current)) say('err', restoreFailNoticeText(text, unknown));
            // 58회차(W 관찰 · 그 전부터): 결과를 모르는 실패(요청이 던짐 — 서버는 되돌렸을 수 있다)는 본문도 성공 갈래처럼 다시 읽는다(되돌린 원장이 옛 화면 뒤에 숨지 않게)
            if (unknown) await Promise.all([loadTree(), loadRoom(roomIdRef.current)]);
          }} />
      ) : null}
      {modal?.kind === 'census' ? <RackMaskCensus onClose={() => setModal(null)} /> : null}
      {modal?.kind === 'types' ? (
        <TypesModal types={types} busy={busy || typesPending > 0} error={modalErr} onClose={closeModal}
          stale={treeErr} staleLocked={typesListStale(typesNeed, treeSeq)} onRetry={() => { loadTree(); }}
          onAdd={(name, heightU) => typesRun(async () => { const r = await run({ op: 'type.add', name, heightU }, { okText: '랙 종류를 추가했습니다.', closeModal: false }); if (r) await reloadAfterTypes(); return !!r; })}
          onRemove={(id) => { if (!window.confirm(`랙 종류 ‘${types.find((t) => t.id === id)?.name || ''}’ 을(를) 지울까요?`)) return false; return typesRun(async () => { const r = await run({ op: 'type.remove', id }, { okText: '랙 종류를 지웠습니다.', closeModal: false }); if (r) await reloadAfterTypes(); return !!r; }); }} />
      ) : null}
    </div>
  );
}
