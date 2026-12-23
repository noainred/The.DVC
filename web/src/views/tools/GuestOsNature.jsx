// views/tools/GuestOsNature.jsx — v3.80 실제 OS · VM 성격 수동 지정(설계 docs/design/real-os-nature · 시안 ① 지정 칸 · ② 지정 목록 · 사용자 컨펌 2026-12-06 '모두 제안대로').
//   판정은 서버(inventory/vmNature.js — Summary · VM 목록 · 점검 카드 한 벌). 여기는 고르고 · 보내고 · 결과를 읽기만 한다.
//   쓰기 결과는 writeOutcome.js 한 벌(스냅샷 보류와 같은 판정 — 상태가 먼저) · 판(rev)이 바뀌었으면 409 'nature-changed' 로 아무것도 바뀌지 않는다.
//   쓰기의 상태(진행 중 · 결과 알림 · 목록 판)는 natureWrites.js 한 벌 — 이 파일의 컴포넌트는 자기 상태로 들고 있지 않는다(보기를 오가면 사라진다).
import React, { useState, useEffect, useRef } from 'react';
import { STable } from '../../components/STable.jsx';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { sendJsonStatus, canCsv } from '../../api.js';   // CSV 단추는 데이터 내보내기 권한(data.csv)이 있을 때만(v2.643 스윕)
import { statusWrite } from '../../writeOutcome.js';
import { saveBlob } from '../../util/saveBlob.js';
import { dayStamp } from '../../dayStamp.js';
import { useNarrowScreen } from '../../components/useNarrowScreen.js';
import { useTool, Card } from './shared.jsx';
import { WRAP_CELL } from './realOsProbeText.js';
import { NameText, DateText } from './realOsCells.jsx';
import { statusBadge, osCellText } from './guestOsActualText.js';
import {
  NATURE_CODES, NATURE_REFRESH_CODES, previewText, natureNowText, nameGroups, natureEffectText, defaultNature, natureKpis, natureWhyText, natureCsv, NATURE_STATE_TEXT, NATURE_STATE_TONE, natureBody, natureListTargets, NATURE_TO, naturePreviewBody, reviewAfterText, natureFileBanners, NATURE_EDGE_TEXT, NATURE_EDGE_EMPTY, natureListBlind, NATURE_BLIND_EMPTY, NATURE_STORE_DOWN_TEXT, NATURE_PENDING_TEXT, natureSaveBlock,
} from './guestOsActualText.js';
import { useNatureWrites, beginNatureWrite, finishNatureWrite, refetchNatureLists } from './natureWrites.js';   // 진행 중 · 결과 알림 · 판 한 벌(보기 전환 · 다시 마운트에도 남는다)
import { hasVisibleText, typedLine } from '../../visibleText.js';   // 서버 util/visibleText.js 와 같은 판정(시험이 대조)

const n = (v) => (Number.isFinite(v) ? v.toLocaleString('en-US') : '—');
const NOWRAP = Object.freeze({ whiteSpace: 'nowrap' });   // 배지는 낱말 중간에서 끊지 않는다(1440 화면 확인 — '어플라이언\n스')
const okShape = (d) => d && typeof d === 'object' && Number.isFinite(d.changed);
/** 쓰기 결과 뒤 우리가 본 목록이 옛것일 수 있는가 — 서버가 받지 않은 거절(refused)만 아니다(r3770h H2 · I2 규칙을 따른다). */
const staleAfter = (e) => (e?.outcome || 'unknown') !== 'refused';
/** 받지 않은 거절이지만 목록의 표지(쓰기 범위 ro · 못 읽음 · 고유 ID)가 옛것일 수 있다 — 목록만 다시 받는다(반증 E B5 · 보류 holdRefreshAfter 와 같은 생각). */
const refreshAfter = (e) => e?.outcome === 'refused' && (e.status === 403 || e.status === 503 || ((e.status === 400 || e.status === 409) && NATURE_REFRESH_CODES.includes(e.body?.code)));
/** 목록을 다시 받는 결과(판이 바뀜 · 대상 없음 · 결과 모름)의 글 — 결과 모름만 원인을 덧붙인다(VM 목록 지정 칸 · 지정 목록 한 벌 — 디버깅 1회차: 지정 목록은 서버 원문만 보였다). */
const staleText = (e) => {
  const base = STALE_TEXT[e?.outcome] || STALE_TEXT.unknown;
  return e?.outcome === 'changed' || e?.outcome === 'gone' ? base : `${base}(${String(e?.message || e).slice(0, 160)})`;
};
/** 지정 목록 상태 정렬 열쇠 — 서버 기본 순서(다시 확인 · 정리 대상 · 확인 못 함 · 정상). 영문 키 순이면 '정상' 이 둘 사이에 끼었다(디버깅 1회차). */
const STATE_ORDER = Object.freeze({ review: 0, cleanup: 1, unknown: 2, ok: 3 });
const LIST_LIMIT = 300;   // VM 목록과 같은 상한 — 3천 건을 한 번에 그리면 첫 표시 · 정렬에서 화면이 멈췄다(디버깅 1회차)
const rowKeyOf = (r) => `${r?.vcenterId}\n${r?.id}`;
const TOUCH = Object.freeze({ minHeight: 44 });   // 누르는 곳 44px(설계 §4 ④ · 400px)
// 파란 단추 — 공통 .login-btn 의 margin-top 4px 를 지운다(옆 단추보다 2 ~ 4px 내려앉았다) · 글은 한 줄(시안 .btn nowrap — 400px 에서 '…지' ⏎ '정' 으로 갈렸다 · 디버깅 3회차)
const PRI = Object.freeze({ flex: 'none', padding: '7px 14px', marginTop: 0, whiteSpace: 'nowrap', ...TOUCH });
/** 칩(보기 · 상태 거르기) — 고른 칩만 .login-btn 이라 위 여백(4px) · 테두리(없음)가 달라 누를 때마다 2px 씩 줄고 밀렸다. 테두리 자리를 같게 둔다(바탕은 테두리까지). VM 목록 · Guest OS 도구와 함께 쓴다. */
export const CHIP = Object.freeze({ flex: 'none', padding: '6px 11px', fontSize: 12, marginTop: 0, border: '1px solid transparent', backgroundOrigin: 'border-box' });
const BOX = Object.freeze({ width: 18, height: 18, flex: 'none' });   // flex none — 옆 글이 길어도 단추가 눌려 작아지지 않는다(시안 input{flex:none})
const STALE_TEXT = Object.freeze({
  changed: '그 사이 다른 사람이 지정을 바꿨습니다 — 고른 것 모두 아무것도 바꾸지 않았고 목록을 다시 받았습니다. 바뀐 내용을 확인한 뒤 다시 하세요.',
  gone: '고른 것 가운데 찾을 수 없는 대상이 있습니다 — 고른 것 모두 아무것도 바꾸지 않았고 목록을 다시 받았습니다.',
  unknown: '결과를 확인하지 못했습니다 — 서버가 처리했을 수 있어 목록을 다시 받았습니다. 바뀐 내용을 확인하세요.',
});

// text — 시안 ① Main(넓은 화면) · short — 시안 ④ Narrow(400px)
const RADIO = [
  { key: 'appliance', title: '어플라이언스', text: '제조사가 제품 업데이트로 OS 를 올리는 VM. 지원 상태 경고에서 빠지고 ‘제조사 관리’ 로 표시합니다.', short: '지원 상태 경고에서 빠지고 ‘제조사 관리’ 로 표시' },
  { key: 'general', title: '일반 VM', text: '제품 정보 때문에 어플라이언스로 판정됐지만 운영자가 OS 를 직접 올리는 VM. 지원 상태 경고에 다시 넣습니다.', short: '지원 상태 경고에 다시 넣음' },
  { key: 'auto', title: '자동 판정으로 되돌리기', text: '수동 지정을 지우고 vCenter 제품 정보에 따른 판정으로 돌아갑니다.', short: '수동 지정을 지움' },
];
/** 시안 ④(400px)의 짧은 글을 쓰는 폭. */
export const NATURE_NARROW = '(max-width: 480px)';

/**
 * 실패한 쓰기를 끝낸다(natureWrites) — 목록을 다시 받는 결과(판이 바뀜 · 대상 없음 · 결과 모름)는 판을 올려 두 목록이 함께 다시 받고,
 *   받지 않은 거절(400 · 403 · 503 …)은 사유를 싣는다(목록 표지가 옛것일 수 있는 거절만 판을 올린다 — 쓰기 범위 · 못 읽음 · 고유 ID · VM id 재사용 · OS 가 바뀜).
 * @returns {boolean} 목록이 옛것일 수 있는 결과인가(부르는 쪽이 고른 것을 비운다)
 */
function finishFailure(tk, e, refusedSuffix = '') {
  if (staleAfter(e)) { finishNatureWrite(tk, { ok: false, text: staleText(e) }); return true; }
  const raw = String(e?.message || e);
  // 서버 사유가 이미 '아무것도 바꾸지(바뀌지) 않았습니다' 라 하면 같은 말을 덧붙이지 않는다
  finishNatureWrite(tk, { ok: false, refused: true, text: `${raw}${refusedSuffix && !/아무것도 바(꾸|뀌)지 않았/.test(raw) ? refusedSuffix : ''}` }, { bump: refreshAfter(e) });
  return false;
}

let lastNotice = { id: 0, view: '' };   // 마지막으로 화면에 데려온 알림 — 보기를 오갈 때 이미 본 알림으로 화면이 튀지 않게
/**
 * 쓰기 결과 알림 — **누른 단추 바로 아래**에 그린다(지정 칸의 단추 줄 · VM 목록의 단추 줄 · 지정 목록의 단추 줄). 디버깅 3회차: 목록 맨 위에만 그려 400px 에서 저장 거절이
 *   화면 밖(위)에 있었고, 지정 칸에서 누른 사람은 아무 일도 없는 것으로 보았다. 처음 보는 알림과 같은 보기 안에서 자리를 옮긴 알림(지정 칸이 닫힘)은 화면 안으로 데려온다(이미 보이면 움직이지 않는다).
 * @param {{ notice:{id:number, ok:boolean, text:string}|null, view:string, style?:object }} p  view — 보기 이름(VM 목록 · 지정 목록 · 범위)
 */
export function NatureNotice({ notice, view, style }) {
  const ref = useRef(null);
  const id = notice ? notice.id : 0;
  useEffect(() => {
    if (!id) return;
    const bring = lastNotice.id !== id || lastNotice.view === view;
    lastNotice = { id, view };
    if (bring) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [id, view]);
  if (!notice) return null;
  // 위 · 아래 여백 — 고정된 머리줄 · 상태바에 가리지 않게(App 이 잰 실제 높이)
  return (
    <div ref={ref} className={`banner ${notice.ok ? '' : 'warn'}`} role={notice.ok ? 'status' : 'alert'}
      style={{ marginBottom: 8, whiteSpace: 'normal', overflowWrap: 'anywhere', scrollMarginTop: 'calc(var(--topbar-h, 56px) + 8px)', scrollMarginBottom: 'calc(var(--statusbar-h, 34px) + 8px)', ...style }}>{notice.text}</div>
  );
}

/** '목록 다시 받기' — 이 화면들은 스스로 다시 받지 않는다(폴링 없음). 고른 줄 · 지정 칸에 적은 글은 그대로 남는다. */
export function NatureReload({ busy }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}>
      <button type="button" className="btn" style={TOUCH} disabled={busy} onClick={refetchNatureLists}>{busy ? '다시 받는 중…' : '목록 다시 받기'}</button>
      <span className="muted" style={{ fontSize: 12, whiteSpace: 'normal', minWidth: 0 }}>이 목록은 저절로 다시 받지 않습니다 — 위 알림이 풀렸는지 보려면 누르세요.</span>
    </div>
  );
}
/**
 * 목록 위 경고 묶음(파일 · 저장소 · 조회 오류) — 하나라도 있으면 '목록 다시 받기' 를 함께 둔다(디버깅 3회차: 배너는 '서버가 다시 읽으면 풀립니다' 라 하는데 화면이 다시 묻지 않아 저장이 잠긴 채였다).
 * @param {{ texts:string[], busy:boolean }} p
 */
export function NatureAlerts({ texts, busy }) {
  if (!texts.length) return null;
  return <>{texts.map((t) => <div key={t} className="banner warn" style={{ marginBottom: 8, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{t}</div>)}<NatureReload busy={busy} /></>;
}
/** 조회 오류 배너 글(VM 목록 · 지정 목록 한 벌). */
export const reloadErrorText = (error) => `목록을 다시 읽지 못했습니다: ${String(error)} — 아래는 직전에 받은 목록입니다.`;

/**
 * 시안 ① — 고른 VM 의 성격 지정 칸(목록 위에 펼친다 · 고른 줄을 가리지 않는다).
 * @param {{ rows:object[], limits:{batchMax:number, reasonMax:number, productMax:number}|null, blocked:string, resync:boolean, view:string,
 *   onDone:()=>void, onCancel:()=>void }} p
 *   blocked — 지정 파일의 상태 때문에 저장할 수 없는 이유('' = 저장할 수 있음 · natureSaveBlock) · resync — 쓰기 뒤 목록을 다시 받는 중(옛 판으로 다시 보내지 않게 저장 단추를 잠근다) ·
 *   view — NatureNotice 의 보기 이름 · focusTick — 오를 때마다 고른 성격으로 초점을 옮긴다(칸을 연 채 '성격 지정' 을 다시 누름)
 *   진행 중 · 결과 글은 이 칸의 상태가 아니라 natureWrites 한 벌이다: 칸이 닫히거나 보기가 바뀌어도 남는다(디버깅 2 · 3회차)
 */
export function NaturePanel({ rows, limits, blocked, resync, view, focusTick = 0, onDone, onCancel }) {
  const [nature, setNature] = useState(() => defaultNature(rows));
  const [product, setProduct] = useState('');
  const [reason, setReason] = useState('');
  const [pv, setPv] = useState({ state: 'idle', lead: '', tail: '' });
  const nw = useNatureWrites();
  const busy = !!nw.pending;
  const alive = useRef(false);   // 저장이 끝났을 때 이 칸이 아직 화면에 있는가 — 내려간 칸이 그 사이 새로 고른 줄을 지우지 않게(디버깅 3회차)
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const radio = useRef(null);   // 고른 성격의 단추
  useEffect(() => { if (focusTick) radio.current?.focus?.(); }, [focusTick]);
  const narrow = useNarrowScreen(NATURE_NARROW);
  const count = rows.length;
  const over = !!(limits && Number.isFinite(limits.batchMax) && count > limits.batchMax);
  // 판(manualRev)도 열쇠에 — 409 · 403 뒤 목록을 다시 받아 지정이 바뀌면 미리 보기도 다시 계산한다(5축 2회차 N5)
  const rowsKey = rows.map((r) => `${r.vcenterId}\n${r.id}\n${r.manualRev ?? ''}`).join('|');
  // 미리 보기는 서버가 계산한다(지정 전후 Summary 지원 상태 칸 — 다른 VM 의 판정 변화까지 · 5축 M2). 고른 줄 · 성격이 바뀌면 잠시 뒤 한 번 · 늦게 온 옛 응답은 버린다
  useEffect(() => {
    // 상한을 넘으면 부르지 않는다 — 서버가 같은 이유로 400 을 내고 같은 안내가 두 번 보였다(디버깅 2026-12-08 · 5,991대 '모두 선택')
    if (!count || over) { setPv({ state: 'idle', lead: '', tail: '' }); return undefined; }
    let live = true;
    setPv((x) => ({ ...x, state: 'loading' }));
    const t = setTimeout(() => {
      sendJsonStatus('/tools/guest-os/nature/preview', 'POST', naturePreviewBody(rows, nature)).then((r) => {
        if (!live) return;
        if (r?.status === 200 && r.data?.ok) { const tx = previewText(r.data, nature); setPv({ state: 'ok', ...tx }); }
        else setPv({ state: 'err', lead: '', tail: String(r?.data?.reason || `HTTP ${r?.status || '—'}`), canSave: !(r?.status >= 400 && r?.status < 500) });
      }, (e) => { if (live) setPv({ state: 'err', lead: '', tail: String(e?.message || e), canSave: true }); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsKey, nature, count, over]);
  const needReason = nature !== 'auto';
  const cur = { appliance: rows.filter((r) => r.nature === 'appliance').length, manual: rows.filter((r) => r.manual).length };
  // 사유 · 제품 이름은 보이는 글자가 있어야 한다(서버 400 과 같은 판정 — 0폭 문자 · 결합 문자만으로 된 사유를 받지 않는다 · 디버깅 1회차). 제어 문자는 적을 때 걷어 낸다(typedLine)
  const reasonBad = needReason && !hasVisibleText(reason);
  const productBad = nature === 'appliance' && !!product.trim() && !hasVisibleText(product);
  const noManual = nature === 'auto' && !cur.manual;
  const lock = busy || resync || !!blocked || over || !count || reasonBad || productBad || noManual;
  const submit = async () => {
    const tk = beginNatureWrite('set');   // 지난 결과 알림을 비우고 두 화면의 쓰기 단추를 잠근다
    if (!tk) return;   // 앞의 쓰기가 끝나지 않았다 — 두 번 보내지 않는다
    let d;
    try {
      d = await statusWrite(() => sendJsonStatus('/tools/guest-os/nature', 'PUT', natureBody(rows, nature, product, reason)), okShape, NATURE_CODES);
    } catch (e) {
      finishFailure(tk, e);   // 결과 모름은 원인(HTTP · 연결)을 덧붙이고, 받지 않은 거절은 서버 사유 그대로(단추 바로 아래 알림 — 칸에서 고칠 것은 그대로 보인다)
      return;
    }
    finishNatureWrite(tk, { ok: true, text: nature === 'auto' ? `${n(d.changed)}대의 수동 지정을 지웠습니다(자동 판정으로).` : `${n(d.changed)}대를 ${NATURE_TO[nature]} 지정했습니다.` });
    if (alive.current && onDone) onDone();
  };
  return (
    <div style={{ border: '1px solid rgba(59,130,246,.55)', background: '#101a30', borderRadius: 10, padding: narrow ? 12 : 16, margin: '0 0 10px', display: 'flex', flexDirection: 'column', gap: narrow ? 12 : 14, minWidth: 0 }}>
      <div style={{ display: 'flex', minWidth: 0, ...(narrow ? { flexDirection: 'column', gap: 4 } : { flexWrap: 'wrap', alignItems: 'baseline', gap: '6px 12px' }) }}>
        <b style={{ fontSize: 14 }}>선택한 VM {n(count)}대의 성격 지정</b>
        {/* 이름은 하나씩 <bdi> 로 가둔다 — 닫히지 않은 RTL 제어 문자(U+202E)가 든 VM 이름이 뒤의 수 글을 뒤집어 그렸다(디버깅 1회차) */}
        <span className="muted" style={{ fontSize: 12, overflowWrap: 'anywhere', minWidth: 0 }}>
          {nameGroups(rows).map((g, i) => (
            <React.Fragment key={i}>{i ? ' · ' : ''}{g.names.map((x, k) => <React.Fragment key={k}>{k ? ' · ' : ''}<bdi>{x}</bdi></React.Fragment>)}{g.vc ? <> (<bdi>{g.vc}</bdi>)</> : null}</React.Fragment>
          ))}{count > 4 ? ` 외 ${n(count - 4)}대` : ''}
          {/* 시안 ① — '— 지금 판정: 일반 VM(제품 정보 없음)'. 이름과 따로 가둬 방향 제어 문자가 이 글을 뒤집지 않는다 */}
          <bdi> — 지금 판정: {natureNowText(rows)}</bdi>
        </span>
      </div>
      <div role="radiogroup" aria-label="성격" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: narrow ? 12 : 10 }}>
        {RADIO.map((o) => (
          <label key={o.key} style={{ display: 'flex', gap: 10, padding: 12, borderRadius: 8, cursor: 'pointer', minWidth: 0,
            border: `1px solid ${nature === o.key ? 'var(--accent)' : 'var(--border)'}`, background: nature === o.key ? 'rgba(59,130,246,.12)' : 'var(--panel-deep)' }}>
            <input ref={nature === o.key ? radio : undefined} type="radio" name="vm-nature" value={o.key} checked={nature === o.key} onChange={() => setNature(o.key)} disabled={busy} style={{ marginTop: 2, ...BOX }} />
            <span style={{ display: 'flex', flexDirection: 'column', gap: narrow ? 3 : 4, minWidth: 0 }}><b>{o.title}</b><span className="muted" style={{ fontSize: 11.5, lineHeight: 1.55, whiteSpace: 'normal' }}>{narrow ? o.short : o.text}</span></span>
          </label>
        ))}
      </div>
      {/* 줄바꿈 묶음(400px 에서 한 줄씩) — 격자 'span 2' 가 좁은 화면에서 0px 숨은 열을 만들어 두 칸 폭이 어긋났다(디버깅 1회차) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, flex: '1 1 240px' }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>제품 이름 <span className="muted" style={{ fontWeight: 400 }}>(선택)</span></span>
          <input className="input" style={TOUCH} value={product} maxLength={limits?.productMax || undefined} disabled={busy || nature !== 'appliance'} onChange={(e) => setProduct(typedLine(e.target.value))} aria-label="제품 이름" />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, flex: '2 1 480px' }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>사유 {needReason ? <span style={{ color: 'var(--amber)', fontWeight: 400 }}>{narrow ? '(필수)' : '(필수 — 감사 기록에 남습니다)'}</span> : <span className="muted" style={{ fontWeight: 400 }}>(되돌리기는 지웠던 지정의 사유가 감사 기록에 남습니다)</span>}</span>
          <input className="input" style={TOUCH} value={reason} maxLength={limits?.reasonMax || undefined} disabled={busy || !needReason} onChange={(e) => setReason(typedLine(e.target.value))} aria-label="사유" />
        </label>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: narrow ? 12 : '10px 16px' }}>
        {/* 한글 낱말은 음절 사이에서 끊지 않는다(디버깅 2회차 — '어플라이언' ⏎ '스') */}
        <span style={{ fontSize: 12.5, lineHeight: 1.6, whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere', minWidth: 0, flex: '1 1 320px' }}>
          {pv.state === 'loading' ? <span className="muted">바뀌는 지원 상태 수를 계산하는 중…</span> : null}
          {pv.state === 'ok' && pv.lead ? <>{pv.pre} <b>{pv.lead}</b>{pv.tail ? ` — ${pv.tail}` : ''}.{!narrow && pv.summary ? ` ${pv.summary}` : ''}</> : null}
          {pv.state === 'err' ? <span className="muted">바뀌는 수를 계산하지 못했습니다({pv.tail}){pv.canSave ? ' — 저장은 할 수 있습니다' : ''}</span> : null}
          {over ? <span style={{ color: 'var(--amber)' }}>{pv.state === 'idle' ? '' : ' · '}한 번에 {n(limits.batchMax)}대까지 바꿀 수 있습니다</span> : null}
          {blocked ? <span style={{ color: 'var(--amber)' }}> · {blocked} — 고친 뒤 위의 ‘목록 다시 받기’ 를 누르면 풀립니다</span> : null}
          {resync ? <span className="muted"> · 최신 목록을 다시 받는 중입니다</span> : null}
          {busy && nw.pending.kind !== 'set' ? <span className="muted"> · {NATURE_PENDING_TEXT[nw.pending.kind]}</span> : null}
          {noManual ? <span style={{ color: 'var(--amber)' }}> · 고른 VM 에 수동 지정이 없어 되돌릴 것이 없습니다</span> : null}
          {nature === 'auto' && cur.manual > 0 && cur.manual < count ? <span className="muted"> · 수동 지정이 없는 {n(count - cur.manual)}대는 그대로입니다</span> : null}
          {needReason && reason && reasonBad ? <span style={{ color: 'var(--amber)' }}> · 사유에 보이는 글자를 적어 주세요(빈칸 · 보이지 않는 글자만으로는 안 됩니다)</span> : null}
          {productBad ? <span style={{ color: 'var(--amber)' }}> · 제품 이름에 보이는 글자가 없습니다 — 비우거나 이름을 적어 주세요</span> : null}
        </span>
        {/* 시안 ④ — 400px 에서는 단추 둘이 한 줄을 채운다(취소 1 : 지정 2) */}
        <span style={narrow ? { display: 'flex', flexWrap: 'wrap', gap: 8, flex: '1 1 100%' } : { display: 'inline-flex', flexWrap: 'wrap', gap: 8, marginLeft: 'auto' }}>
          <button type="button" className="btn" style={{ ...TOUCH, ...(narrow ? { flex: '1 1 100px', justifyContent: 'center' } : {}) }} onClick={onCancel} disabled={busy}>취소</button>
          <button type="button" className="login-btn" style={{ ...PRI, ...(narrow ? { flex: '2 1 180px', fontSize: 13 } : {}) }} disabled={lock} onClick={submit}>
            {nw.pending?.kind === 'set' ? '저장하는 중…' : nature === 'auto' ? `${n(cur.manual)}대 되돌리기` : `${n(count)}대를 ${NATURE_TO[nature]} 지정`}
          </button>
        </span>
      </div>
      <NatureNotice notice={nw.notice} view={view} style={{ marginBottom: 0 }} />
    </div>
  );
}

const pickable = (r, canWrite) => canWrite && r.writable;
const DAY = Object.freeze({ whiteSpace: 'nowrap' });   // 날짜 하나는 끊지 않는다 — 날짜 사이 · 낱말 사이에서만 줄을 바꾼다
/** 시안 ② — 수동 지정 목록(‘수동 지정’ 칩). 지정 · 지금의 자동 판정 · 사유 · 지정자 · 상태(정상 · 다시 확인 · 정리 대상 · 확인 못 함). */
export function NatureList({ scope }) {
  const [filter, setFilter] = useState('all');
  const [sel, setSel] = useState(() => new Set());
  const [confirm, setConfirm] = useState(false);
  const [last, setLast] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [visible, setVisible] = useState(null);   // 표가 지금 그린 줄(정렬 · 상한 뒤 — STable onOrder) — '보이는 지정 모두 선택'(시안)
  // 쓰기 판(natureWrites)을 조회 열쇠에 — VM 목록 · 이 목록 어디서 쓰든 함께 다시 받는다(디버깅 2회차: 저장 중 칩을 옮기면 새 지정 없이 남았다)
  const nw = useNatureWrites();
  const { loading, data: fresh, error } = useTool('/tools/guest-os/nature', nw.version ? { v: nw.version } : {});
  useEffect(() => { if (fresh) setLast(fresh); }, [fresh]);
  useEffect(() => { setSel(new Set()); setConfirm(false); }, [scope, filter]);
  const data = fresh || last;
  // 이 판의 목록을 아직 받지 못함(쓰기 뒤 다시 받는 중) — 고르기 · 단추를 잠근다(옛 판으로 다시 보내 본인 첫 요청 때문에 '다른 사람이 바꿨습니다' 가 났다 · 디버깅 2회차).
  //   다시 받기가 실패하면 풀린다(옛 판으로 보내도 서버가 409 로 막는다 — VM 목록과 같은 규칙)
  const resync = !fresh && !error && !!last;
  const all = (Array.isArray(data?.rows) ? data.rows : []).filter((r) => !scope || String(r.vcenterId) === String(scope));
  const rows = filter === 'all' ? all : all.filter((r) => r.state === filter);
  const canWrite = !!data?.canDesignate && !data.unreadable;
  const keyOf = (r) => `${r.vcenterId}\n${r.uuid}`;
  const chosen = rows.filter((r) => sel.has(keyOf(r)) && pickable(r, canWrite));
  // 되돌리기 확인 줄 — 고른 것이 하나라도 있을 때만. 목록을 다시 받아 고른 지정이 없어지면(다른 사람이 되돌림 · 쓰기 범위가 바뀜) 닫는다(디버깅 3회차: '고른 0건을 …' 으로 남았다)
  const asking = confirm && chosen.length > 0;
  useEffect(() => { if (confirm && !asking) setConfirm(false); }, [confirm, asking]);
  if (loading && !data) return <Loading />;
  if (error && !data) return <><ErrorBox message={error} /><NatureReload busy={loading} /></>;
  if (!data) return null;
  const blind = natureListBlind(data);   // 기동 뒤 한 번도 못 읽음 — 수를 모른다('—')
  const k0 = natureKpis(all);
  const k = blind ? Object.fromEntries(Object.keys(k0).map((x) => [x, null])) : k0;
  // '보이는 지정 모두 선택'(시안) — 표가 그린 줄만(300줄 상한 밖의 줄을 고르지 않는다 · 디버깅 2회차: 그리지 않은 줄까지 골랐다)
  const shown = visible ? new Set(visible) : null;
  const allPick = rows.filter((r) => pickable(r, canWrite) && (!shown || shown.has(keyOf(r))));
  const batchMax = Number.isFinite(data.batchMax) && data.batchMax > 0 ? data.batchMax : null;
  const over = batchMax != null && chosen.length > batchMax;   // 한 번에 바꿀 수 있는 수 — 서버 400 을 받기 전에 잠근다(VM 목록 지정 칸과 같은 판정)
  const toggle = (r) => setSel((s) => { const x = new Set(s); if (x.has(keyOf(r))) x.delete(keyOf(r)); else x.add(keyOf(r)); return x; });
  const pending = nw.pending;   // 두 화면의 쓰기 가운데 끝나지 않은 것 — 어디서 눌렀든 잠근다(디버깅 3회차)
  const blocked = natureSaveBlock(data, { list: true });
  const lockPick = !!pending || resync;
  const lockWrite = lockPick || over || !!blocked || !chosen.length;
  const run = async (kind) => {
    const tk = beginNatureWrite(kind);
    if (!tk) return;   // 앞의 쓰기가 끝나지 않았다 — 두 번 보내지 않는다
    const targets = natureListTargets(chosen);
    let d;
    try {
      d = kind === 'revert'
        ? await statusWrite(() => sendJsonStatus('/tools/guest-os/nature', 'PUT', { nature: 'auto', targets }), okShape, NATURE_CODES)
        : await statusWrite(() => sendJsonStatus('/tools/guest-os/nature/review', 'POST', { targets }), okShape, NATURE_CODES);
    } catch (e) {
      // 결과가 무엇이든 확인 줄을 닫는다 — 실패한 뒤 남아 있으면 다시 묻는 것처럼 보였다(디버깅 3회차). 고른 것은 목록이 옛것일 때만 비운다
      if (finishFailure(tk, e, ' — 고른 것 모두 바꾸지 않았습니다.')) setSel(new Set());
      setConfirm(false);
      return;
    }
    finishNatureWrite(tk, { ok: true, text: kind === 'revert' ? `${n(d.changed)}대의 수동 지정을 지웠습니다(자동 판정으로).` : `${n(d.changed)}대의 확인 날짜를 새로 적었습니다.` });
    setSel(new Set()); setConfirm(false);
  };
  // 진행 중이면 까닭을 말한다 — 이 화면의 단추가 스스로 말하고 있으면(적는 중 · 되돌리는 중) 되풀이하지 않는다
  const waiting = pending && !(pending.kind === 'review' || (pending.kind === 'revert' && asking)) ? NATURE_PENDING_TEXT[pending.kind] || '' : '';
  const chips = [['all', '전체', blind ? null : all.length], ['review', '다시 확인', k.review], ['cleanup', '정리 대상', k.cleanup], ['unknown', '확인 못 함', all.filter((r) => r.state === 'unknown').length]]
    .filter(([key, , c]) => key === 'all' || c > 0 || key === filter);
  return (
    <div>
      {data.central === false && <div className="banner" role="note" style={{ marginBottom: 8, whiteSpace: 'normal' }}>{NATURE_EDGE_TEXT}</div>}
      {/* 경고는 숫자 칸 위에 — 400px 에서 '—' 칸 넷이 이유보다 먼저 보였다(반증 E 3회차 R-4) */}
      <NatureAlerts texts={[...natureFileBanners(data, { list: true }), ...(data.storeUnavailable ? [NATURE_STORE_DOWN_TEXT] : []), ...(error ? [reloadErrorText(error)] : [])]} busy={resync} />
      <div className="kpis" style={{ marginBottom: 10 }}>
        <Card label="어플라이언스로 지정" value={n(k.appliance)} meta="지원 상태 경고에서 뺀 VM" />
        <Card label="일반 VM 으로 지정" value={n(k.general)} meta="지원 상태 경고에 다시 넣은 VM" />
        {/* 저장소를 못 읽는 동안 'OS 가 바뀜' 수는 모른다('—' — 0 이 아니다 · 디버깅 2회차) */}
        <Card label="다시 확인" value={n(k.review)} accent={k.review > 0 ? 'var(--amber)' : undefined} edge={k.review > 0 ? 'rgba(245,158,11,.6)' : undefined} meta={`지정한 뒤 OS 가 바뀜 ${data.storeUnavailable ? '—' : n(k.osChanged)} · ${reviewAfterText(data.reviewAfterDays)} 넘음 ${n(k.old)}`} />
        <Card label="정리 대상" value={n(k.cleanup)} meta={`자동 판정과 같아짐 ${n(k.sameAsAuto)} · VM 없음 ${n(k.missing)}`} />
      </div>
      <div className="flex gap wrap" style={{ marginBottom: 8, alignItems: 'center' }}>
        {chips.map(([key, label, c]) => (
          <button key={key} type="button" aria-pressed={filter === key} className={filter === key ? 'login-btn' : 'tab'} style={CHIP} onClick={() => setFilter(key)}>{label} {n(c)}</button>
        ))}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {canWrite && <b style={{ fontSize: 12.5 }}>{n(chosen.length)}건 선택</b>}
          {canWrite && over && <span style={{ fontSize: 12, color: 'var(--amber)' }}>한 번에 {n(batchMax)}건까지 바꿀 수 있습니다</span>}
          {canWrite && blocked && <span style={{ fontSize: 12, color: 'var(--amber)' }}>{blocked}</span>}
          {canWrite && waiting && <span className="muted" style={{ fontSize: 12 }}>{waiting}</span>}
          {canWrite && resync && <span className="muted" style={{ fontSize: 12 }}>최신 목록을 다시 받는 중입니다</span>}
          {canWrite && <button type="button" className="btn" style={TOUCH} disabled={lockWrite} onClick={() => setConfirm(true)}>고른 것 자동 판정으로 되돌리기</button>}
          {canWrite && <button type="button" className="btn" style={TOUCH} disabled={lockWrite} onClick={() => run('review')}>{pending?.kind === 'review' ? '적는 중…' : '고른 것 다시 확인함'}</button>}
          {canCsv() && <button type="button" className="btn" disabled={!rows.length} style={TOUCH} onClick={() => saveBlob(new Blob([natureCsv(rows, data.reviewAfterDays, { storeDown: !!data.storeUnavailable })], { type: 'text/csv;charset=utf-8' }), `vm-nature-manual-${dayStamp()}.csv`)}>CSV</button>}
        </span>
      </div>
      {asking && (
        <div className="banner warn" style={{ marginBottom: 8, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, whiteSpace: 'normal' }}>
          <span style={{ flex: '1 1 260px', minWidth: 0 }}>고른 {n(chosen.length)}건의 수동 지정을 지우고 자동 판정으로 되돌립니다 — 지원 상태 경고 수가 바뀔 수 있습니다.</span>
          <button type="button" className="btn" style={TOUCH} disabled={!!pending} onClick={() => setConfirm(false)}>취소</button>
          <button type="button" className="login-btn" style={PRI} disabled={lockWrite} onClick={() => run('revert')}>{pending?.kind === 'revert' ? '되돌리는 중…' : `${n(chosen.length)}건 되돌리기`}</button>
        </div>
      )}
      <NatureNotice notice={nw.notice} view={`list|${scope || ''}`} />
      <STable className="v3-table" minWidth={980} limit={showAll ? 0 : LIST_LIMIT} onOrder={setVisible}>
        <thead><tr>
          {canWrite && <th data-nosort style={{ width: 34 }}><input type="checkbox" style={BOX} aria-label="보이는 지정 모두 선택" checked={!!allPick.length && allPick.every((r) => sel.has(keyOf(r)))} disabled={!allPick.length || lockPick}
            onChange={(e) => setSel(e.target.checked ? new Set(allPick.map(keyOf)) : new Set())} /></th>}
          <th>VM</th><th>vCenter</th><th>실제 OS ·<br />지원 상태</th><th>지정한<br />성격</th><th>자동 판정<br />(지금)</th>{data.detail && <th>사유</th>}<th>{data.detail ? <>지정자 ·<br />날짜</> : '지정한 날짜'}</th><th>상태</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => {
            const b = r.vm ? statusBadge(r.vm, { short: true }) : null;
            const why = natureWhyText(r, data.reviewAfterDays, { storeDown: !!data.storeUnavailable });
            const can = pickable(r, canWrite);
            // 줄이 스스로 말하는 까닭 — 판정에 붙은 지정인데 제품 정보를 읽지 못해 자동 판정을 모름('—' 만 두면 VM 이 없는 줄과 같아 보인다 · 디버깅 3회차)
            const productUnread = Array.isArray(r.why) && r.why.includes('productUnread');
            return (
              <tr key={keyOf(r)} data-rowid={keyOf(r)}>
                {canWrite && <td><input type="checkbox" style={BOX} checked={sel.has(keyOf(r)) && can} disabled={!can || lockPick} onChange={() => toggle(r)} aria-label={can ? `${r.vmName || r.uuid} 선택` : `${r.vmName || r.uuid} — 쓰기 범위 밖`} /></td>}
                <td style={{ ...WRAP_CELL, minWidth: 140 }}><b><NameText text={r.vmName || '—'} /></b></td>
                <td style={{ ...WRAP_CELL, minWidth: 110 }}><NameText text={r.vcenterName || r.vcenterId} />{!r.writable && canWrite ? <div className="muted" style={{ fontSize: 11 }}>쓰기 범위 밖</div> : null}</td>
                <td style={{ ...WRAP_CELL, minWidth: 140 }} data-sort={r.vm?.os ? `${r.vm.os} ${r.vm.version ?? ''}` : ''}>
                  {r.vm && osCellText(r.vm) ? osCellText(r.vm) : <span className="muted">—</span>}
                  {b && <div style={{ marginTop: 3 }}>{b.badge ? <span className={`badge ${b.tone}`} style={NOWRAP}>{b.text}</span> : <span className="muted" style={{ fontSize: 11.5 }}>{b.text}</span>}</div>}
                  {natureEffectText(r) ? <div className="muted" style={{ fontSize: 11.5 }}>{natureEffectText(r)}</div> : null}
                </td>
                <td style={{ ...WRAP_CELL, minWidth: 110 }} data-sort={r.nature}>{r.nature === 'appliance' ? <span className="badge purple" style={NOWRAP}>어플라이언스</span> : <b style={NOWRAP}>일반 VM</b>}{r.product ? <div className="muted" style={{ fontSize: 11.5 }}><bdi>{r.product}</bdi></div> : null}</td>
                <td style={{ ...WRAP_CELL, minWidth: 110 }} data-sort={r.auto || ''}>{r.auto ? (r.auto === 'appliance' ? <span className="badge purple" style={NOWRAP}>어플라이언스</span> : <span className="muted" style={NOWRAP}>일반 VM</span>) : <span className="muted">—</span>}
                  {r.auto === 'appliance' && r.autoProduct ? <div className="muted" style={{ fontSize: 11.5 }}><bdi>{[r.autoProduct.vendor, r.autoProduct.name, r.autoProduct.version].filter(Boolean).join(' ')}</bdi>{r.productNew ? ' — 제품 정보가 생김' : ''}</div> : null}
                  {r.auto === 'general' ? <div className="muted" style={{ fontSize: 11.5 }}>제품 정보 없음</div> : null}
                  {productUnread ? <div className="muted" style={{ fontSize: 11.5 }}>제품 정보 확인 못 함</div> : null}</td>
                {data.detail && <td style={{ ...WRAP_CELL, minWidth: 160 }}>{r.reason ? <bdi>{r.reason}</bdi> : <span className="muted">—</span>}</td>}
                {/* 지정자 이름은 칸 안에서 줄을 바꾼다(64자 ID 하나로 표가 밀려 '상태' 칸이 화면 밖으로 나갔다 · 디버깅 2회차) · 날짜는 하나씩만 한 줄(지정일 · 확인 날짜를 한 줄로 묶으면 표가 넘쳤다 · 3회차) */}
                <td style={{ ...WRAP_CELL, minWidth: 110 }} data-sort={r.at}>{data.detail ? (r.by ? <bdi>{r.by}</bdi> : '—') : ''}<div className="muted" style={{ fontSize: 11.5 }}><span style={DAY}>{Number.isFinite(r.at) ? dayStamp(r.at) : '—'}</span>{Number.isFinite(r.reviewedAt) ? <> · <span style={DAY}>확인 {dayStamp(r.reviewedAt)}</span></> : null}</div></td>
                <td style={{ ...WRAP_CELL, minWidth: 170 }} data-sort={STATE_ORDER[r.state] ?? 9}>
                  {r.state === 'ok' ? <span className="muted">{NATURE_STATE_TEXT.ok}</span> : <span className={`badge ${NATURE_STATE_TONE[r.state] || 'gray'}`} style={NOWRAP}>{NATURE_STATE_TEXT[r.state] || r.state}</span>}
                  {why.map((w) => <div key={w} className="muted" style={{ fontSize: 11.5, marginTop: 2 }}><DateText text={w} /></div>)}
                </td>
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={7 + (canWrite ? 1 : 0) + (data.detail ? 1 : 0)} className="center muted" style={{ padding: 16 }}>{blind ? NATURE_BLIND_EMPTY : all.length ? '이 조건에 맞는 지정이 없습니다.' : data.central === false ? NATURE_EDGE_EMPTY : data.canDesignate ? '수동 지정이 없습니다 — VM 목록에서 줄을 골라 ‘선택한 VM 성격 지정’ 으로 지정합니다.' : '수동 지정이 없습니다.'}</td></tr>}
        </tbody>
      </STable>
      {!showAll && rows.length > LIST_LIMIT && <button type="button" className="btn" style={{ marginTop: 6, ...TOUCH }} onClick={() => setShowAll(true)}>모두 보기({n(rows.length)})</button>}
      <p className="muted" style={{ fontSize: 12, margin: '8px 0 0', lineHeight: 1.6, whiteSpace: 'normal' }}>
        수동 지정에는 기한이 없습니다 — 대신 지정이 낡았을 수 있는 경우를 ‘다시 확인’ 으로 알립니다(지정한 뒤 OS 종류 · 주 버전이 바뀜 · 지정한 지 {reviewAfterText(data.reviewAfterDays)}이 넘음).
        {/* 고르기 · 단추가 없는 계정에는 그 단추로 하라고 말하지 않는다(디버깅 1회차) */}
        {canWrite ? ' 확인했으면 ‘고른 것 다시 확인함’ 으로 날짜를 새로 적고, 틀렸으면 되돌립니다.' : ''} ‘정리 대상’ 은 지워도 판정이 달라지지 않는 지정입니다 — 자동으로 지우지 않습니다(vCenter 를 잠시 읽지 못한 것일 수 있습니다).
        지정 · 되돌리기 · 다시 확인은 모두 감사 기록에 남습니다.
      </p>
    </div>
  );
}
