/**
 * HoldList.jsx — 스냅샷 화면의 ‘보류’ 탭(v3.35.0 · 시안 docs/design/snapshot-holds ⑫ 1440 · ⑬ 400 · 사용자 '시안 권장안대로 구현해줘').
 *
 * 왜: 보류는 VM 줄에서만 걸고 풀 수 있어, VM 이 인벤토리에서 사라지면(지워짐 · 옮겨짐 · vCenter 등록 삭제) 기한(최대 90일)까지 풀 길이 없었다(153회차가 남긴 것).
 *   이 탭은 범위 안 보류 전부를 지금 상태와 함께 보여 주고, 관리자는 여기서 풀고(여러 건 한 번에) 스냅샷이 있는 VM 은 연장한다.
 * 정한 것(시안 권장안): 자리 = 표 위 탭 · 사라진 VM 의 보류 = 사람이 목록에서 푼다(자동으로 지우지 않는다) · 여러 건 풀기 = 넣는다.
 * 지금 상태는 서버(snaphist/view.js holdRows)가 정한다 — ‘확인 못 함’(그 vCenter 를 지금 못 읽음)을 ‘VM 없음’ 으로 단정하지 않는다.
 * 좁은 화면(720px 이하)은 표 대신 카드로 쌓는다(가로로 밀지 않음 · 여러 건 고르기는 넓은 화면에서만).
 */
import React, { useMemo, useState } from 'react';
import { sendJsonStatus } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import { useNarrowScreen } from '../../../components/useNarrowScreen.js';
import { numOrNull } from '../../../numOrNull.js';
import { HOLD_VIEWS, HOLD_STATE_CLS, holdMatch, holdSummary, holdStateText, holdLeftDays, holdSort, holdKeyOf, holdPlaceText, dateText, sameHoldForm, holdNoteLines, holdBusyText, HOLD_RESYNC_TEXT, holdResyncWaits, holdWrite, holdFailNote, holdRowBlock } from './snapText.js';

/**
 * 연장 창의 기본 기간(반증 r3350 D2): 창은 ‘오늘부터 N일’ 로 다시 건다 — 고정 30일이면 80일 남은 보류의 ‘연장’ 이 기간을 줄였다.
 *   남은 일수 이상인 가장 짧은 선택지(7 · 14 · 30 · 60 · 90)를 기본으로 둔다(남은 일수를 모르면 30).
 */
export function extendDays(h, now = Date.now()) {
  const left = holdLeftDays(h, now);
  if (left == null) return 30;
  return [7, 14, 30, 60, 90].find((d) => d >= left) ?? 90;
}

/** 보류 풀기 요청 → 안내 글. 여러 건 · 한 건 모두 이 한 경로(서버가 하나라도 걸리면 아무것도 풀지 않는다). 결과 판정은 snapText.holdWrite(상태 기반 — r3770j). */
export function releaseHoldKeys(keys, send = sendJsonStatus) {
  // v3.77.0(결정 1): 키마다 목록에서 본 판(at — 건 시각)을 함께 보낸다 — 그 사이 다른 관리자가 바꾼 보류가 있으면 서버가 409(아무것도 풀지 않음)
  //   성공 모양 = { ok:true, released: 정수 }(r3770k K1)
  return holdWrite(() => send('/tools/snapshots/holds/release', 'POST', { keys: keys.map((k) => ({ vcenterId: k.vcenterId, vmId: k.vmId, at: numOrNull(k.at) })) }), (d) => Number.isInteger(d.released))
    .then((r) => `${numOrNull(r.released) ?? keys.length}건의 보류를 풀었습니다 — 다음 판정부터 사내 기준으로 다시 봅니다.`);
}

function LeftBar({ h, now, daysMax, short = false }) {   // short = 표(끝나는 날 칸이 이미 노란색 — 칸 폭을 아낀다 · Chromium 1440 판독)
  const left = holdLeftDays(h, now);
  const soon = left != null && left <= 7;
  const pct = left == null ? 0 : Math.max(2, Math.min(100, Math.round((left / (daysMax || 90)) * 100)));
  return (
    <span className="snp-hleft" title={`남은 기간 — 막대 끝은 ${daysMax || 90}일`}>
      <span className="snp-track"><i style={{ width: `${pct}%`, background: soon ? '#fbbf24' : '#60a5fa' }} /></span>
      <b className={soon ? 'soon' : ''}>{left == null ? '—' : `${left}일${soon && !short ? ' · 곧 끝남' : ''}`}</b>
    </span>
  );
}

/** 보류 결과 한 줄(VM 줄 · 보류 탭 목록 위 · 표 위) — 그 VM 의 창을 다시 열거나 저장이 되면 스스로 지워지고, ‘지우기’ 로 직접 지울 수도 있다(VM 이 표에서 빠져 창을 다시 열 길이 없을 때). */
export function HoldNote({ text, label = '', className = '', onClear }) {
  return (
    <div className={`snp-hwarn snp-hnote ${className}`.trim()} role="status">
      <span>{text}</span>
      {onClear && <button type="button" className="snp-btn sm" onClick={onClear} aria-label={label || '이 안내 지우기'}>지우기</button>}
    </div>
  );
}

/**
 * @param {object} p
 * @param {object[]} p.rows      서버 holdRows(이미 고른 법인 카드로 거른 것)
 * @param {boolean} p.isAdmin    풀기 · 연장 · 고르기 · 건 사람 칸
 * @param {boolean} p.unreadable 보류 파일을 읽지 못함 — 풀기 · 연장을 잠근다
 * @param {Function} p.ExtendForm 연장 창(SnapshotTool 의 HoldForm — 같은 저장 경로 saveHold)
 * @param {object} p.notes      보류 결과(스냅샷 화면 — VM 키마다 · 풀기는 ‘*’) · p.onNote(키, 결과|null)
 * @param {object} p.busy       진행 중인 보류 요청 { key, id, name, where, keys }(스냅샷 화면 — 화면에 하나씩) · p.onRun(키, 할 일, { name, where, keys, owner }) → Promise
 * @param {object} p.resync     보류 쓰기가 끝나 목록을 다시 받는 중인 키 { [키]: { data, holds } }(스냅샷 화면의 runHold 가 건다 — r3770g G1 · r3770h H2)
 */
export default function HoldList({ rows, isAdmin, unreadable = false, daysMax = 90, max = null, total = null, now = Date.now(), onChanged, ExtendForm, notes = null, onNote = () => {},
  busy = null, onRun = (key, task) => Promise.resolve().then(task), resync = null }) {
  const narrow = useNarrowScreen('(max-width: 720px)');
  const [view, setView] = useState('all');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState({});
  const [ask, setAsk] = useState(null);      // { keys, label }
  // v3.77.0 구조 재설계(snapText 설명): 결과(연장 · 풀기의 거절)는 스냅샷 화면이 VM 키마다 갖고(notes · onNote — 풀기는 키 ‘*’), 진행 중인 요청도 화면이 갖는다
  //   (busy · onRun — 화면에 하나씩). 이 목록은 탭을 옮기면 언마운트되므로 지역 상태(옛 busy · err)에 두면 결과 · 잠금이 사라졌다(반증 r3770d D1 · D9).
  const locked = !!busy;                     // 어느 보류 요청이든 진행 중 — 연장 · 풀기 단추를 잠근다(응답이 다른 확인 줄 · 창에 붙지 않게 — D8 · D3)
  const relBusy = busy?.key === '*';
  const lockTitle = locked ? `${holdBusyText(busy)} — 끝난 뒤 다시 눌러 주세요.` : undefined;
  const [ext, setExt] = useState(null);      // 연장 창 { key, vcenterId, vmId, days, reason }
  const sum = holdSummary(rows, now);
  const ql = q.trim().toLowerCase();
  const shown = useMemo(() => holdSort(rows).filter((h) => holdMatch(h, view, now))
    .filter((h) => !ql || [h.vmName, h.heldName, h.corpName, h.vcName, h.reason, h.cluster].some((s) => s && String(s).toLowerCase().includes(ql))), [rows, view, ql, now]);
  const canWrite = isAdmin && !unreadable;
  // 줄 하나로 지금 할 수 있는 것 — 줄 단추 · 고르기 · 연장 창 · 풀기 확인 줄이 모두 이것 하나로(snapText.holdRowBlock — 재반증 r3770m M2 · M3: 따로 보면 다시 받은 줄과 어긋났다).
  //   반증 r3350: 쓰기 범위 밖 보류(서버 holdRows writable:false)는 풀기 · 고르기를 잠근다 — 섞어 고르면 서버가 전부 거절(403)한다.
  const blk = (h) => holdRowBlock(h, { admin: isAdmin, unreadable });
  const rowWrite = (h) => canWrite && !blk(h).release;
  const selKeys = (rows || []).filter((h) => rowWrite(h) && sel[holdKeyOf(h)]);
  const pickable = shown.filter(rowWrite);
  const allOn = pickable.length > 0 && pickable.every((h) => sel[holdKeyOf(h)]);
  const showBy = isAdmin && (rows || []).some((h) => h.by);

  // 풀기 확인 줄을 열기만 해서는 결과를 지우지 않는다(취소할 수 있다 — D7) — 지우는 것은 요청 시작(runHold) · 성공
  const askRelease = (hs, label) => { if (locked || hs.some(stale)) return; setExt(null); setAsk({ keys: hs, label }); };
  // 연장 창의 저장 결과 — 실패는 늘 그 VM 의 결과로(목록 위 · 이름 · vCenter). 판정은 snapText.holdFailNote 하나(상태 기반 — r3770j):
  //   판이 옛것일 수 있으면(409 · 404 · 결과 모름) 창(옛 판)을 닫고 다시 받는다 — r3770i I2: 결과를 모를 때 열어 두면 줄은 잠겨도 창의 ‘보류’ 가 옛 at 으로 다시 보냈다.
  //   서버 · 앞단이 받지 않았으면(400 · 403 · 413 · 429 …) 창을 열어 둔다(고쳐서 다시 — r3770j J1).
  const extFail = (key, h, e, o) => {
    const n = holdFailNote(e, o);
    onNote(key, { text: n.text, name: h.vmName, where: h.vcName, ...(n.unsure ? { unsure: true } : {}), ...(n.release ? { release: true } : {}) });
    setExt(sameHoldForm(key, n.stale ? null : (g) => ({ ...g, busy: false })));
    // 다시 받기는 runHold 가 한다(쓰기가 끝나면 한 곳 — r3770h) — 여기서 또 부르면 같은 일을 두 번 적는다(변이 V15 가 살아남은 이유)
  };
  // r3770g G1 · r3770h H2: 쓰기가 끝난 줄은 보류 목록을 다시 받을 때까지 연장 · 풀기를 잠근다(옛 판 at 으로 다시 보내 409 가 났다)
  const stale = (h) => holdResyncWaits(resync, holdKeyOf(h), 'holds');
  const anyStale = (rows || []).some(stale);   // r3770h H6: 목록에 있는 줄이 잠길 때만(새 보류의 409 등 목록에 없는 키는 잠글 줄이 없다)
  const staleTitle = `${HOLD_RESYNC_TEXT} — 받은 뒤 다시 눌러 주세요.`;
  // r3770m M3: 풀기 확인 줄도 같은 판정 — 열어 둔 사이 다시 받은 줄(‘다시 받기’ · 못 읽음 다시 확인)이 못 읽음 · 쓰기 범위 밖이면 잠그고 이유를 보인다.
  //   목록에서 사라진 줄은 열 때 본 줄로 판정한다(판이 바뀐 것은 서버가 409 로 막는다).
  const askBlock = (() => {
    if (!ask) return '';
    for (const k of ask.keys) {
      const why = blk((rows || []).find((h) => holdKeyOf(h) === holdKeyOf(k)) || k).release;
      if (why) return ask.keys.length > 1 ? `고른 보류 중 ‘${k.vmName}’ — ${why}` : why;
    }
    return '';
  })();
  // 풀기 — 결과는 늘 화면의 결과 표 ‘*’ 로(탭을 옮겨도 남는다), 확인 줄은 어느 결과든 닫는다(다시 풀려면 다시 누른다).
  //   v3.77.0(결정 1): 판이 바뀐 보류가 있으면(409 hold-changed) 고른 것도 비우고 목록을 다시 받는다 — 옛 목록 그대로 다시 누르지 않게. 그 밖의 거절은 고른 것을 남긴다(다시 시도).
  const doRelease = () => {
    if (!ask || locked || askBlock) return;
    const keys = ask.keys;
    onRun('*', () => releaseHoldKeys(keys), keys.length === 1 ? { name: keys[0].vmName, where: keys[0].vcName, keys: keys.map(holdKeyOf) } : { name: `고른 보류 ${keys.length}건`, keys: keys.map(holdKeyOf) })
      .then((m) => { for (const h of keys) onNote(holdKeyOf(h), null); setAsk(null); setSel({}); onChanged?.(m); })
      .catch((e) => {
        const code = e?.body?.code || '';
        if (code === 'hold-busy') return;                // 겹친 누름 — 보내지 않았다 · 앞 요청이 이 확인 줄을 마무리한다
        setAsk(null);
        // r3770e N2: 확인 줄(대상 글)을 닫으므로 결과에 대상을 싣는다 — 한 건이면 VM · vCenter, 여러 건이면 건수
        const who = keys.length === 1 ? { name: keys[0].vmName, where: keys[0].vcName } : { name: `고른 보류 ${keys.length}건` };
        const n = holdFailNote(e, { release: true });
        onNote('*', { text: n.text, ...who });   // ‘*’ 는 글 줄로만 보인다(holdNoteLines) — 표시 칩이 없어 unsure · release 칸을 싣지 않는다
        if (n.stale) setSel({});   // 판이 옛것일 수 있으면(409 · 404 · 결과 모름 — r3770i · r3770j J3) 고른 것도 비운다 · 다시 받기는 runHold 가 한다
      });
  };
  const releaseLabel = (h) => (h.state === 'gone' ? `‘${h.vmName}’ 은 VM 이 없어 보류만 지웁니다.` : `‘${h.vmName}’ 의 보류를 풉니다 — 다음 판정부터 사내 기준으로 다시 봅니다.`);
  const actions = (h) => canWrite && (!rowWrite(h) ? <span className="snp-note">쓰기 범위 밖</span> :
    <span className="snp-hact">
      {!blk(h).extend && ExtendForm && (
        <button type="button" className="snp-btn sm" disabled={locked || stale(h)} title={stale(h) ? staleTitle : lockTitle} onClick={() => { if (locked || stale(h)) return; setAsk(null); onNote(holdKeyOf(h), null); setExt(ext?.key === holdKeyOf(h) ? null : { key: holdKeyOf(h), vcenterId: h.vcenterId, vmId: h.vmId, days: extendDays(h, now), reason: h.reason || '', expect: { held: true, at: numOrNull(h.at) } }); }}>연장…</button>
      )}
      <button type="button" className="snp-btn sm" disabled={locked || stale(h)} title={stale(h) ? staleTitle : lockTitle} onClick={() => askRelease([h], releaseLabel(h))}>풀기</button>
    </span>
  );
  const extRow = ext && (rows || []).find((h) => holdKeyOf(h) === ext.key);

  return (
    <div className="snp-holds">
      {/* 보류 결과(스냅샷 화면의 notes) — 지금 연장 창이 열린 VM 의 것은 그 창 아래에(한 곳에만) */}
      {holdNoteLines(notes).filter((n) => !(extRow && n.key === ext.key)).map((n) => (
        <HoldNote key={n.key} text={n.text} label={n.label} onClear={() => onNote(n.key, null)} />
      ))}
      {/* 잠긴 이유를 보이는 글로(r3770e N6) — 글은 부모의 busy 에서(r3770f F1 · F2: 확인 줄 · 연장 창은 탭을 오가면 버려진다 — 그때도 무엇이 도는지 말한다).
          그 확인 줄 · 연장 창이 지금 보이며 진행 중이면 그 자리가 ‘푸는 중…’ · ‘저장 중…’ 을 말하므로 겹쳐 쓰지 않는다 */}
      {locked && !(relBusy && ask) && !(ext?.busy && ext.key === busy.key) && <div className="snp-note" role="status">{holdBusyText(busy)} — 끝날 때까지 연장 · 풀기를 잠급니다.</div>}
      {anyStale && <div className="snp-note" role="status">{HOLD_RESYNC_TEXT} — 받을 때까지 그 보류의 연장 · 풀기를 잠급니다.</div>}
      {unreadable && <div className="snp-note warn">보류 목록 파일을 읽지 못했습니다 — 마지막으로 읽은 목록을 보여 줍니다(원본은 그대로). 그동안 풀기 · 연장은 잠급니다 — 서버가 다시 읽으면 저절로 풀립니다.</div>}
      <div className="snp-hkpis" aria-label="보류 요약">
        <div className="snp-kp"><span className="l">보류 중</span><span className="v">{sum.n.toLocaleString('en-US')}</span>
          <span className="s">법인 {sum.corps}곳{max ? ` · 상한 ${max.toLocaleString('en-US')}건${total != null ? `(전체 ${total.toLocaleString('en-US')}건)` : ''}` : ''}</span></div>
        <div className="snp-kp"><span className="l">7일 안에 끝남</span><span className="v" style={{ color: sum.soon ? '#fbbf24' : undefined }}>{sum.soon}</span>
          <span className="s">끝나면 다시 판정에 들어옵니다</span></div>
        <div className="snp-kp"><span className="l">대상이 사라진 보류</span><span className="v" style={{ color: sum.gone ? '#fca5a5' : undefined }}>{sum.gone}</span>
          <span className="s">VM 이 인벤토리에 없음</span></div>
        <div className="snp-kp"><span className="l">스냅샷이 없는 VM 의 보류</span><span className="v" style={{ color: sum.none ? '#fcd34d' : undefined }}>{sum.none}</span>
          <span className="s">이미 정리됨 — 보류만 남음{sum.unknown ? ` · 확인 못 함 ${sum.unknown}건은 따로` : ''}</span></div>
      </div>
      <div className="snp-flt">
        <span className="lb">빠른 보기</span>
        {HOLD_VIEWS.filter(([k]) => k !== 'unknown' || sum.unknown).map(([k, label]) => (
          <button key={k} type="button" className={`snp-chip${view === k ? ' on' : ''}`} aria-pressed={view === k} onClick={() => setView(k)}>
            {label}<b>{(rows || []).filter((h) => holdMatch(h, k, now)).length}</b>
          </button>
        ))}
        <input className="snp-find" type="search" aria-label="보류 찾기 — VM · 법인 · 사유" placeholder="VM · 법인 · 사유" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {sum.gone > 0 && (
        <div className="snp-hwarn">대상이 사라진 보류 <b>{sum.gone}건</b> — VM 이 인벤토리에 없습니다(지워졌거나 다른 vCenter 로 옮겨짐 · vCenter 등록 삭제). 기한이 지나면 스스로 빠지지만 그때까지 상한에 들어갑니다.
          {canWrite ? ' 아래에서 바로 풀 수 있습니다.' : isAdmin ? '' : ' 관리자가 풀 수 있습니다.'}</div>
      )}
      {canWrite && !narrow && selKeys.length > 0 && (
        <div className="snp-selbar" aria-live="polite">
          <span>고른 보류 {selKeys.length}건</span>
          <button type="button" className="snp-btn sm" disabled={locked || selKeys.some(stale)} title={selKeys.some(stale) ? staleTitle : lockTitle} onClick={() => askRelease(selKeys, `고른 보류 ${selKeys.length}건을 풉니다 — 다음 판정부터 사내 기준으로 다시 봅니다.`)}>고른 것 풀기</button>
          <button type="button" className="snp-btn sm" onClick={() => setSel({})}>선택 풀기</button>
        </div>
      )}
      {ask && (
        <div className="snp-hask" role="alertdialog" aria-label="보류 풀기 확인">
          <span>{ask.label}</span>
          <button type="button" className="snp-btn sm" onClick={doRelease} disabled={locked || !!askBlock} title={relBusy ? undefined : askBlock || lockTitle}>{relBusy ? '푸는 중…' : '풀기'}</button>
          <button type="button" className="snp-btn sm" onClick={() => setAsk(null)} disabled={relBusy}>닫기</button>
          {askBlock && !relBusy && <span className="snp-note warn" role="status">{askBlock}</span>}
        </div>
      )}
      {/* 연장 창은 표 밖(위)에 — 표 줄 사이에 끼우면 제목 정렬(STable — tbody 의 줄을 다시 배열)이 짝을 잃는다 */}
      {extRow && ExtendForm && (
        <div className="snp-hext" aria-label={`${extRow.vmName} 보류 연장`}>
          {/* r3770l L3: 0일(보류 풀기)을 고르면 제목도 풀기로 */}
          <span><b>{extRow.vmName}</b> {Number(ext.days) === 0 ? '보류 풀기 — 다음 판정부터 사내 기준으로 다시 봅니다' : '연장 — 오늘부터 고른 기간 · 사유는 그대로 채워 둡니다'}</span>
          {/* r3770l L1 · r3770m M2: 다시 받은 줄이 ‘못 읽음’ · ‘쓰기 범위 밖’ · 연장하지 않는 상태(스냅샷 없음 · VM 없음)면 줄 단추와 함께 이 창도 잠근다(닫지 않는다 — 적던 사유) · 판정 holdRowBlock 하나
              r3770n N2: 0일(보류 풀기)을 고른 창은 풀기 판정으로(줄의 ‘풀기’ 와 같다 — 연장 판정이면 ‘풀기는 됩니다’ 인데 잠겼다) */}
          <ExtendForm form={ext} setForm={setExt} held run={(key, task, meta) => onRun(key, task, { ...meta, name: extRow.vmName, where: extRow.vcName })} locked={locked && !ext.busy} lockText={holdBusyText(busy, ext.key)}
            blocked={Number(ext.days) === 0 ? blk(extRow).release : blk(extRow).extend} onDone={(m) => { setExt(sameHoldForm(ext.key, null)); onChanged?.(m); }}
            onFail={(e, o) => extFail(ext.key, extRow, e, o)} onClose={() => onNote(ext.key, null)} />
          {notes?.[ext.key] && <HoldNote text={notes[ext.key].text} label={`${extRow.vmName} 안내 지우기`} onClear={() => onNote(ext.key, null)} />}
        </div>
      )}
      {narrow ? (
        <div className="snp-hcards">
          {shown.map((h) => (
            <div key={holdKeyOf(h)} className={`snp-hcard${h.state === 'gone' ? ' gone' : ''}`}>
              <div className="hd"><span className="nm"><b>{h.vmName}</b><span className="snp-note">{holdPlaceText(h, false)}</span></span>
                <em className={`snp-tg ${HOLD_STATE_CLS[h.state] || 'x'}`}>{holdStateText(h)}</em></div>
              <div className="rs">{h.reason || '—'}</div>
              <div className="ft"><LeftBar h={h} now={now} daysMax={daysMax} /><span className="snp-mono">{dateText(h.until)}</span></div>
              {showBy && h.by && <div className="snp-note">건 사람 {h.by} · {dateText(h.at)}</div>}
              {actions(h)}
            </div>
          ))}
        </div>
      ) : (
        <STable className="snp-tbl" minWidth={1100}>
          <thead>
            <tr>
              {canWrite && <th className="nos"><button type="button" className={`snp-ck${allOn ? ' on' : ''}`} aria-pressed={allOn} aria-label="보이는 보류 모두 고르기"
                onClick={() => setSel((s) => { const n = { ...s }; for (const h of pickable) { if (allOn) delete n[holdKeyOf(h)]; else n[holdKeyOf(h)] = true; } return n; })}>{allOn ? '✓' : ''}</button></th>}
              <th>VM</th><th>지금 상태</th><th>사유</th>{showBy && <th>건 사람</th>}<th>건 날</th><th>끝나는 날</th><th>남은 기간</th>{canWrite && <th className="nos r" data-nosort>동작</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((h) => {
              const k = holdKeyOf(h);
              const left = holdLeftDays(h, now);
              return (
                  <tr key={k} className={`vm${sel[k] ? ' open' : ''}`}>
                    {canWrite && <td>{rowWrite(h) && <button type="button" className={`snp-ck${sel[k] ? ' on' : ''}`} aria-pressed={!!sel[k]} aria-label={`${h.vmName} 고르기`}
                      onClick={() => setSel((s) => { const n = { ...s }; if (n[k]) delete n[k]; else n[k] = true; return n; })}>{sel[k] ? '✓' : ''}</button>}</td>}
                    <td data-sort={h.vmName}><b className="snp-hvm">{h.vmName}</b>
                      <span className="snp-sub" title={holdPlaceText(h, true)}>{holdPlaceText(h, true)}</span></td>
                    <td data-sort={h.state}><em className={`snp-tg ${HOLD_STATE_CLS[h.state] || 'x'}`}>{holdStateText(h)}</em></td>
                    <td className="snp-hrs">{h.reason || '—'}</td>
                    {showBy && <td className="snp-mono">{h.by || '—'}</td>}
                    <td className="snp-mono" data-sort={numOrNull(h.at) ?? ''}>{dateText(h.at)}</td>
                    <td className="snp-mono" data-sort={numOrNull(h.until) ?? ''} style={{ color: left != null && left <= 7 ? '#fbbf24' : undefined }}>{dateText(h.until)}</td>
                    <td data-sort={left ?? ''}><LeftBar h={h} now={now} daysMax={daysMax} short /></td>
                    {canWrite && <td className="r">{actions(h)}</td>}
                  </tr>
              );
            })}
          </tbody>
        </STable>
      )}
      {!shown.length && <div className="snp-empty">{(rows || []).length ? '이 조건에 맞는 보류가 없습니다.' : '보류한 VM 이 없습니다.'}</div>}
      <div className="snp-note">보류는 기한이 있는 예외입니다(1 ~ {daysMax}일 · 사유 필수){isAdmin ? ' · 풀기 · 연장은 관리자만 할 수 있고 감사 기록에 남습니다' : ' · 풀기 · 연장은 관리자만 할 수 있습니다'} · 연장하면 건 사람 · 건 날이 연장한 사람 · 오늘로 바뀝니다.</div>
    </div>
  );
}
