/**
 * 서비스 상세 드로어(v3.101 — 시안 docs/design/svc-inventory-simplify B안의 드로어를 A안에 · 사용자 컨펌 'A안 + 드로어').
 *   행 · 툴바의 '편집'(조회 전용 계정은 '상세')을 누르면 오른쪽에 연다 — 개요 · 구성원 · 속성 · 소속 근거.
 *   예전 '⚙ 설정' 속성 카드(AttrCard)는 **그대로** 속성 탭 몸통이다(저장하면 닫힘 · 재조회 실패면 닫지 않음 · 개명 별칭 확인 — 8차 보강 W1 · W3 · 5차 반증 R3).
 *   뼈대는 VM · 호스트 · 물리서버 드로어와 같은 .vmh-drawer(vms/vmHub.css — 폭 640 · 720px 아래는 화면 전체).
 * ⚠ 판정은 서버가 한다 — 개요는 서비스 행(s.stat)에 이미 있는 값만 그린다 · 소속 근거의 규칙 목록은 법인 행에서 고르기만(rulesForService).
 * ⚠ 구성원은 탭을 열 때만 묻는다(MembersPanel — 늦게 온 이전 응답은 버린다 · 폴링 없음).
 * ⚠ 훅은 전부 조기 return 위(React #310 사고 규약).
 * ⚠ 속성 탭은 탭을 바꿔도 내리지 않는다(가린다) — 고치던 값이 말없이 사라지지 않게. 저장하지 않은 편집이 있으면 닫기(✕ · Esc · 바깥 · 설정 링크)는 묻는다(반증 4 · 5축 3 · 8차 W4 와 같은 종류).
 * ⚠ 열 때 포커스를 드로어로 · 닫을 때 원래 자리로(VmDrawer 와 같은 규약 — 5축 2) · Tab 은 드로어 안에서 돈다(재반증 4b).
 * ⚠ 다른 도구로 떠나는 해시 이동(Ctrl+K · 뒤로 가기)은 막지 못한다 — 포탈 라우터가 이동을 취소할 수 없다(그때 편집은 사라진다 · 알려진 한계).
 */
import React, { useEffect, useRef, useState } from 'react';
import Select from '../../../components/Select.jsx';
import EscClose from '../../../components/EscClose.jsx';
import { TierBadge, UsagePair, MemberCount, FaultCell, BackupCell, MembersPanel } from './parts.jsx';
import { TIER_TEXT, SRC_LABEL, srcSummary, heldText, rulesForService, svcInvHashOf } from '../svcInventoryText.js';
import { numOrNull } from '../../../numOrNull.js';
import '../../vms/vmHub.css';

const btn = { padding: '6px 12px', flex: 'none' };
const shortCorp = (n) => String(n || '').replace(/^vcenter-/, '');
const n0v = (x) => Math.max(0, numOrNull(x) ?? 0);   // 못 읽음 · 빈 값은 0 으로 보이지 않고 아예 빠진다(> 0 일 때만 적는다)
const DRAWER_TABS = Object.freeze([['overview', '개요'], ['members', '구성원'], ['attr', '속성'], ['src', '소속 근거']]);

export default function SvcDrawer({ s, d, tab, setTab, writable, op, busy, folderOptions, loadedAt, corpName, onClose, onDeleted, onPin, reloadKey, layered = false }) {
  const corpRow = (d.corps || []).find((c) => c.vcenterId === s.corp) || null;
  const stale = (d.meta?.unreadCorps || []).includes(s.corp);
  const held = corpRow?.held || null;
  const st = s.stat;
  const global = (d.global?.globals || []).find((g) => g.id === s.globalId) || null;
  const rootRef = useRef(null);
  const backRef = useRef(null);
  const dirtyRef = useRef(false);   // 속성 탭에 저장하지 않은 편집이 있는가(AttrCard 가 알려 준다)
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
  const requestClose = () => { if (leaveOk()) onClose(s.id); };
  // 포커스 가둠(aria-modal) — Tab 이 드로어 밖(뒤의 표 · '편집')으로 나가 다른 서비스를 열면 편집이 확인 없이 사라졌다(재반증 4b).
  //   문서 단위로 듣는다: 포커스가 body 로 빠진 뒤(저장 중 disabled 된 버튼 · 닫힌 고정 창)에도 다음 Tab 을 드로어로 되돌린다(반증 3회차 3).
  //   위에 뜬 층은 건드리지 않는다 — 드로어가 연 고정 창(layered) · 그 밖의 대화상자(명령 팔레트 등 aria-modal)에 포커스가 있으면 그 창의 몫이다
  //   (반증 3회차 3: 고정 창이 떠 있는데 Tab 을 드로어 안에서만 돌려 고정 창 컨트롤에 키보드로 닿지 못했다).
  useEffect(() => {
    if (layered) return undefined;
    const onTrap = (e) => {
      const root = rootRef.current;
      if (e.key !== 'Tab' || !root) return;
      const at = document.activeElement;
      const other = at && at !== document.body && at.closest ? at.closest('[aria-modal="true"]') : null;
      if (other && other !== root) return;
      const f = [...root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => el.getClientRects().length > 0);   // 가린 탭(hidden) · 접힌 것은 건너뛴다
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0]; const last = f[f.length - 1]; const inside = root.contains(at);
      if (e.shiftKey && (at === first || at === root || !inside)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !inside)) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onTrap);
    return () => document.removeEventListener('keydown', onTrap);
  }, [layered]);
  return (
    <>
      <div className="vmh-drawer-overlay" onClick={requestClose} aria-hidden="true" />
      <aside ref={rootRef} className="vmh-drawer" role="dialog" aria-modal="true" aria-label={`서비스 상세 — ${s.name}`} tabIndex={-1}>
        <EscClose onClose={requestClose} />
        <div className="vmh-dh">
          <div className="ttl">
            <TierBadge tier={s.tier} />
            <h2 title={s.name}>{s.name}</h2>
            <button type="button" className="vmh-icon-btn" aria-label="닫기" title="닫기(Esc)" onClick={requestClose}>✕</button>
          </div>
          <div className="vmh-crumb">
            <span>{shortCorp(corpName(s.corp))}</span>{s.path ? s.path.split('\\').map((p, i) => <React.Fragment key={i}><span>›</span><span>{p}</span></React.Fragment>) : <><span>›</span><span>(루트)</span></>}
            <span className="pos">{s.owner ? `담당 ${s.owner}` : '담당자 미지정'}</span>
          </div>
        </div>
        <div className="vmh-acts">
          {writable && onPin ? <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => onPin(s)}>⊕ 한 대씩 고정</button> : null}
          <div className="tabs" style={{ marginLeft: 0 }} role="tablist" aria-label="서비스 상세 보기">
            {DRAWER_TABS.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)}>
                {k === 'members' ? `${l} ${st.n.total}` : l}
              </button>
            ))}
          </div>
        </div>
        <div className="vmh-db">
          {tab === 'overview' ? (
            <>
              <div className="vmh-dtiles">
                <div className="vmh-dtile"><span className="lb">구성원</span><MemberCount st={st} />{held ? <span className="s" title={`이 법인은 ${heldText(held)}이라 구성원을 모릅니다(0 이 아닙니다)`}>{heldText(held)}</span> : null}</div>
                <div className="vmh-dtile"><span className="lb">사용률(가중)</span><UsagePair cpu={st.usage.cpu} mem={st.usage.mem} missing={st.usage.unread + st.usage.stale} /></div>
                <div className="vmh-dtile"><span className="lb">부품 장애</span><FaultCell f={st.faults} meta={d.meta?.faults} stale={stale} /></div>
                <div className="vmh-dtile"><span className="lb">백업 24h</span><BackupCell b={st.backup} meta={d.meta?.backup} /></div>
              </div>
              {st.drift || st.unchecked ? (
                <div className="vmh-sigrows">
                  {st.drift ? <div className="vmh-sigrow"><span className="vmh-dot" style={{ background: 'var(--red)' }} /><div className="t"><b>드리프트 {st.drift}</b><span>고정과 자동 판정이 다른 구성원 — 본 화면 ‘정리할 것’ 에서 고릅니다.</span></div></div> : null}
                  {st.unchecked ? <div className="vmh-sigrow"><span className="vmh-dot" style={{ background: 'var(--amber)' }} /><div className="t"><b>확인 안 됨 {st.unchecked}</b><span>윗 순위 입력(태그 · 폴더 경로 · 물리서버 폴더 · 스캔 대역)을 못 읽어 자동 판정을 확인하지 못한 구성원 — 원인은 화면 위 ‘확인할 것’.</span></div></div> : null}
                </div>
              ) : null}
              <div className="vmh-kv">
                <div><span>법인</span><b title={corpName(s.corp)}>{shortCorp(corpName(s.corp))}{corpRow?.orphan ? ' (등록 해제)' : ''}</b></div>
                <div><span>폴더</span><b>{s.path ? s.path.split('\\').join(' › ') : '(루트)'}</b></div>
                <div><span>등급</span><b>{TIER_TEXT[s.tier] || '—'}</b></div>
                <div><span>담당자</span><b>{s.owner || '미지정'}</b></div>
                <div><span>전역 서비스</span><b>{global ? global.name : '연결 없음 — 이 법인 전용'}</b></div>
                <div><span>쓰기</span><b>{writable ? '이 계정이 바꿀 수 있음' : '조회 전용'}</b></div>
                {s.note ? <div className="full"><span>메모</span><b>{s.note}</b></div> : null}
              </div>
            </>
          ) : null}
          {tab === 'members' ? (
            <MembersPanel title={s.name} sub="구성원" query={{ service: s.id }} reloadKey={reloadKey} compact
              emptyText={held ? `이 법인은 ${heldText(held)}이라 구성원을 아직 모릅니다(없는 것이 아닙니다).` : undefined} />
          ) : null}
          <div hidden={tab !== 'attr'}>
            <AttrCard key={s.id} s={s} d={d} writable={writable} op={op} busy={busy} folderOptions={folderOptions} loadedAt={loadedAt}
              onClose={onClose} onDeleted={onDeleted} onDirty={(x) => { dirtyRef.current = x; }} />
          </div>
          {tab === 'src' ? <SrcTab s={s} corpRow={corpRow} writable={writable} leaveOk={leaveOk} /> : null}
        </div>
      </aside>
    </>
  );
}

/** 소속 근거 — 구성원이 어떤 규칙으로 들어왔는가(서버 집계 s.stat.src) + 이 서비스를 가리키는 이 법인 규칙(법인 행에서 고름). */
function SrcTab({ s, corpRow, writable, leaveOk }) {
  const list = srcSummary(s.stat?.src);
  const rules = rulesForService(corpRow, s.id);
  // 규칙 없이 이름으로 들어온 구성원(서버 집계 s.stat.byName — 스캔 라벨 · 태그 값 = 서비스 이름). 예전 문구는 '고정으로만' 이라 사실과 달랐다(5축 4).
  const byName = s.stat?.byName || {};
  const byNameText = [n0v(byName.scan) ? `스캔 라벨 ${n0v(byName.scan)}대` : '', n0v(byName.tag) ? `태그 값 ${n0v(byName.tag)}대` : ''].filter(Boolean).join(' · ');
  return (
    <>
      <div className="vmh-sec">
        <div className="sh"><h3>구성원이 들어온 길</h3><span className="muted">앞 순서가 이깁니다(고정 → 폴더 → 스캔 → 태그 → 이름 규칙)</span></div>
        {!list.length ? <div className="muted" style={{ fontSize: 12.5 }}>구성원이 없습니다.</div> : (
          <div className="vmh-kv">{list.map((x) => <div key={x.k}><span>{SRC_LABEL[x.k]}</span><b>{x.n}대</b></div>)}</div>
        )}
      </div>
      <div className="vmh-sec">
        <div className="sh"><h3>이 서비스를 가리키는 규칙 {rules.length}개</h3><a className="svcinv-a" href={svcInvHashOf('settings', 'rules', s.corp)} onClick={(e) => { if (!leaveOk()) e.preventDefault(); }}>{writable ? '설정 › 소속 규칙에서 바꾸기' : '설정 › 소속 규칙'}</a></div>
        {byNameText ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>이름이 같아 들어온 구성원(규칙 없이) — {byNameText}</div> : null}
        {!rules.length ? <div className="muted" style={{ fontSize: 12.5 }}>이 서비스를 가리키는 규칙이 없습니다 — 구성원은 고정, 또는 스캔 엔트리 라벨 · 태그 값이 서비스 이름과 같을 때 들어옵니다.</div> : (
          <div className="vmh-kv">{rules.map((r, i) => <div key={`${r.kind}|${r.value}|${i}`} className="full"><span>{r.kind}</span><b style={{ fontFamily: 'var(--mono)' }}>{r.value}</b></div>)}</div>
        )}
      </div>
    </>
  );
}

/** 서비스 속성 — 등급 · 담당자 · 메모 · 폴더 이동 · 전역 연결 · 삭제(예전 '⚙ 설정' 카드 — v3.101 에 드로어 속성 탭으로 옮김 · 동작 그대로). */
function AttrCard({ s, d, writable, op, busy, folderOptions, onClose, onDeleted, loadedAt = 0, onDirty = null }) {
  const [v, setV] = useState({ tier: String(s.tier), owner: s.owner || '', note: s.note || '', path: s.path || '', globalId: s.globalId || '', name: s.name });
  const [base, setBase] = useState(v);   // 마지막으로 저장한(또는 연) 값 — 이것과 다르면 '저장하지 않은 편집'
  const dirty = !!writable && ['tier', 'owner', 'note', 'path', 'globalId', 'name'].some((k) => v[k] !== base[k]);
  useEffect(() => { onDirty?.(dirty); }, [dirty]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirty?.(false), []);       // eslint-disable-line react-hooks/exhaustive-deps
  const [ask, setAsk] = useState(null);   // 개명 확인(5차 반증 R3) — { kinds, n }
  const [staleWarn, setStaleWarn] = useState(false);   // 반증 6: 저장은 됐지만 화면을 다시 읽지 못함 — 카드 안에서도 알린다(맨 위 문구는 스크롤 밖일 수 있다)
  useEffect(() => { setStaleWarn(false); }, [loadedAt]);   // 반증 2회차 1: 그 뒤 화면을 다시 읽었으면 경고를 내린다(사실과 다른 말을 남기지 않게)
  const globals = d.global?.globals || [];
  const byName = s.stat?.byName || {};
  const renamed = v.name.trim() && v.name.trim().toLowerCase() !== s.name.toLowerCase();
  const save = (keepAlias) => {
    setAsk(null);
    const kept = (keepAlias || []).map((k) => (k === 'scan' ? '스캔 라벨' : '태그 값')).join('·');
    return op({ op: 'service.update', corp: s.corp, id: s.id, name: v.name, tier: Number(v.tier), owner: v.owner, note: v.note, path: v.path, globalId: v.globalId, ...(keepAlias ? { keepAlias } : {}) },
      `‘${v.name}’ 속성을 저장했습니다${kept ? ` — 옛 이름 ‘${s.name}’ 을(를) ${kept} 별칭으로 남겼습니다` : ''}.`)
      .then((r) => { setStaleWarn(!!r?.reloadFailed); if (r) setBase(v); if (r && !r.reloadFailed) onClose?.(s.id); return r; });   // 저장되면 닫는다(평소에는 숨김 — 2026-12-02 사용자) · 다시 읽기에 실패하면 옛 값 화면으로 닫지 않는다(8차 보강 W1) · 늦게 끝나면 그 사이 연 다른 카드는 닫지 않는다(W3)
  };
  const onSave = () => {
    const kinds = ['scan', 'tag'].filter((k) => byName[k] > 0);
    if (renamed && kinds.length) { setAsk({ kinds, n: kinds.reduce((a, k) => a + byName[k], 0) }); return; }
    save(null);
  };
  return (
    <div className="vmh-sec">
      <div className="sh"><h3>서비스 속성</h3><span className="muted">{writable ? '법인 관리자가 바꿉니다 · 감사 로그' : '조회 전용'}</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '6px 10px', alignItems: 'center', fontSize: 13 }}>
        <span className="muted">이름</span><input className="input" value={v.name} disabled={!writable} onChange={(e) => setV({ ...v, name: e.target.value })} aria-label="서비스 이름" style={{ maxWidth: 260 }} />
        <span className="muted">등급</span><Select className="select" sort={false} value={v.tier} disabled={!writable} onChange={(e) => setV({ ...v, tier: e.target.value })} style={{ maxWidth: 360 }} aria-label="등급">{[1, 2, 3].map((n) => <option key={n} value={String(n)}>{TIER_TEXT[n]}</option>)}</Select>
        <span className="muted">담당자</span><input className="input" value={v.owner} disabled={!writable} onChange={(e) => setV({ ...v, owner: e.target.value })} placeholder="메일 또는 채널 — 후속: 서비스별 알림 라우팅" aria-label="담당자" style={{ maxWidth: 360 }} />
        <span className="muted">메모</span><input className="input" value={v.note} disabled={!writable} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="예: 2026-12 DB 서버 교체 예정" aria-label="메모" style={{ maxWidth: 420 }} />
        <span className="muted">폴더</span><Select className="select" value={v.path} disabled={!writable} onChange={(e) => setV({ ...v, path: e.target.value })} style={{ maxWidth: 260 }} aria-label="폴더"><option value="">(루트)</option>{folderOptions.map((p) => <option key={p} value={p}>{p}</option>)}</Select>
        <span className="muted">전역 서비스</span><Select className="select" value={v.globalId} disabled={!writable} onChange={(e) => setV({ ...v, globalId: e.target.value })} style={{ maxWidth: 260 }} aria-label="전역 서비스"><option value="">(연결 없음 — 이 법인 전용)</option>{globals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
      </div>
      {ask ? (
        <div style={{ padding: '10px 12px', border: '1px solid var(--amber)', borderRadius: 8, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
          <div>이름을 <b>‘{v.name.trim()}’</b> 로 바꿉니다. {ask.kinds.map((k) => `${k === 'scan' ? '스캔 라벨' : '태그 값'} ‘${s.name}’ 로 ${byName[k]}대`).join(' · ')}가 이 서비스 이름으로 소속돼 있습니다. 옛 이름을 별칭으로 남기면 그대로 유지됩니다.</div>
          <div className="flex wrap gap" style={{ alignItems: 'center' }}>
            <button type="button" className="login-btn" style={btn} disabled={busy} onClick={() => save(ask.kinds)}>별칭 남기고 저장</button>
            <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => save(null)}>별칭 없이 저장({ask.n}대가 미지정으로)</button>
            <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setAsk(null)}>취소</button>
          </div>
        </div>
      ) : null}
      {staleWarn ? <div style={{ padding: '6px 10px', borderLeft: '3px solid var(--amber)', fontSize: 12 }}>⚠ 저장했지만 화면을 다시 읽지 못했습니다 — 목록 · 다른 화면의 값은 저장 전 것입니다. 새로고침한 뒤 확인하십시오.</div> : null}
      {writable ? (
        <div className="flex wrap gap">
          <button type="button" className="login-btn" style={btn} disabled={busy || !v.name.trim() || !!ask} onClick={onSave}>저장</button>
          <button type="button" className="logout-btn" style={{ ...btn, color: 'var(--red)' }} disabled={busy} onClick={async () => {
            if (!window.confirm(`서비스 ‘${s.name}’ 을 지웁니다. 이 서비스를 가리키는 폴더 규칙·별칭·이름 규칙·고정도 함께 지워지고, 구성원 ${s.stat.n.total}대는 미지정(또는 다른 규칙)으로 돌아갑니다. 계속할까요?`)) return;
            const r = await op({ op: 'service.remove', corp: s.corp, id: s.id }, `서비스 ‘${s.name}’ 을 지웠습니다.`); if (r) onDeleted?.(s.id, s.corp);
          }}>서비스 삭제</button>
        </div>
      ) : null}
    </div>
  );
}
