/**
 * 랙 실장도 › 가림 집계(조회 · 쓰기 전체 범위 관리자 · 읽기 전용) — 설계 docs/design/rack-mask-redesign ⑤.
 *   조회 계정에 가려져 보이는 글이 원장에 얼마나 있는지, 검사의 폭을 넓히면 얼마나 더 걸리는지를 센다(다음 단계의 폭을 수치로 정하려고).
 * 무거운 집계라 폴링하지 않는다 — 열 때 1회 + '다시 세기'. 진행 중 집계는 이 모듈의 흐름 하나가 쥔다(`rackView.js sharedRun` — 24회차 R24W-1:
 *   닫고 곧바로 다시 연 창이 앞 창의 집계를 이어 받는다 · 23회차 R23W-1 의 창마다 한 번에 하나를 대체). 판정은 `rackView.js censusRows` · 그리기는 `RackMaskCensusView`.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { fetchJson, postJson } from '../../api.js';
import { Loading, ErrorBox, Modal } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { CENSUS_FIELD_LABEL, censusRows, censusHitsText, SEEN_KIND_LABEL, seenKeyOf, forgetItemsOf, seenRowsOf, seenSummaryOf, seenAfterForget, seenCapText, forgetResultText, saturationText, seenLoadOutcome, forgetFlow, sharedRun, lockedButtonProps } from './rackView.js';

const btn = { height: 32, padding: '0 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel)', color: 'var(--text)', fontWeight: 600, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' };
const tile = { flex: '1 1 170px', minWidth: 0, background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px' };
const num = (v) => (v == null ? '—' : v.toLocaleString());
/** 수를 바로 앞 낱말에 붙이는 공백(줄바꿈 없음) — 55회차: 1440 에서 '… 구분자를 바꾼 IPv4' 뒤의 수만 다음 줄로 떨어졌다. */
const NB = '\u00a0';
const th = { textAlign: 'left' };
const thN = { textAlign: 'right' };
const tdN = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
const mono = { fontFamily: 'var(--mono)' };

function Tile({ k, n, s, warn }) {
  return (
    <div style={{ ...tile, borderColor: warn ? '#b45309' : 'var(--border)' }}>
      <div style={{ fontSize: 11, color: 'var(--text-dim)', fontWeight: 600 }}>{k}</div>
      <div style={{ fontSize: 20, fontWeight: 800, marginTop: 2, color: warn ? '#fcd34d' : 'var(--text)' }}>{n}</div>
      {s ? <div style={{ fontSize: 11, color: 'var(--text-dim)', overflowWrap: 'anywhere' }}>{s}</div> : null}
    </div>
  );
}

/** 집계 요청 — 시한은 길게 · 다시 보내지 않는다(24회차 R24W-1: 서버는 동시 1건 잠금을 쥔 채 끝까지 센다 — 20초 시한 뒤 다시 보내면 자기 집계와 겹쳐 409 였다). */
export const CENSUS_FETCH_OPTS = Object.freeze({ timeoutMs: 180_000, retries: 0 });
/** 진행 중 집계 하나(모듈에 하나 — 창 인스턴스와 무관). */
const census = sharedRun(() => fetchJson('/tools/rack/mask-census', {}, undefined, CENSUS_FETCH_OPTS));

export default function RackMaskCensus({ onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  // 24회차 R24W-1: 창을 열면 진행 중 집계를 이어 받고(없으면 하나 보낸다) · 닫으면 구독만 끊는다(결과를 쓰지 않는다 · '한 번 더' 는 볼 창이 있을 때만).
  useEffect(() => {
    const off = census.subscribe((ev) => {
      if ('busy' in ev) setBusy(ev.busy);
      if ('data' in ev) { setData(ev.data); setErr(null); }
      if ('error' in ev) setErr(ev.error);
    });
    census.join();
    return off;
  }, []);
  const load = useCallback(() => { census.refresh(); }, []);
  return (
    <Modal title="가림 집계 — 조회 계정에 보이는 글" onClose={onClose} width={1040}>
      <RackMaskCensusView data={data} err={err} busy={busy} onReload={load} />
    </Modal>
  );
}

/**
 * 가림 집계 본문(그리기만 — 24회차 R24W-2: 상태 갈래를 렌더 시험하려고 뗐다). 갈래: 불러오는 중(값 · 오류 없음) · 오류만 · 수치 · 오류 + 옛 수치(다시 세기 실패 — 옛 '센 때' 와 함께).
 * '센 때' 는 받은 값의 시각(`data.at`)이다 — 바쁨 중에도 숨기지 않는다.
 */
export function RackMaskCensusView({ data, err, busy, onReload }) {
  const c = data ? censusRows(data) : null;
  const corpName = new Map((data?.corps || []).map((x) => [x.id, x.name]));
  return (
    <div data-focus-rescue="" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.6 }}>
          원장의 글(표시 이름 · 모델 · 랙 · 전산실 · 데이터센터 이름) 가운데 조회 계정에 <strong>가려져 보이는</strong> 글을 셉니다. 원장은 바꾸지 않습니다.
          {data?.at ? ` 센 때 ${new Date(data.at).toLocaleString()} · 법인 ${(data.corps || []).length}곳.` : ''}
        </span>
        <button type="button" {...lockedButtonProps(busy, onReload, { ...btn, minWidth: 96 })}>{busy ? '세는 중…' : '다시 세기'}</button>
      </div>
      {err ? <ErrorBox error={err} /> : null}
      {!data && !err ? <Loading label="가림 집계" /> : null}
      {c ? (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <Tile k="서로 다른 글" n={num(c.sum.total)} s="법인 · 칸 · 글이 같은 것은 한 번" />
            <Tile k="지금 가려져 보이는 글" n={num(c.hidden)} warn={!!c.hidden} s={`주소${NB}${num(c.sum.addr)} · 태그 · 시리얼${NB}${num(c.sum.tag)}(범위 계정에만)`} />
            <Tile k="폭을 넓히면 더 걸릴 글" n={num(c.wider)} s={`등록 주소의 첫 마디${NB}${num(c.sum.firstLabel)} · 구분자를 바꾼 IPv4${NB}${num(c.sum.altIp)}`} />
            <Tile k="메모가 있는 장비" n={num(c.notes)} s="메모는 조회 계정에 싣지 않습니다" />
          </div>
          <div style={{ overflowX: 'auto' }}>
            <STable minWidth={760} style={{ width: '100%', fontSize: 12 }}>
              <thead><tr>
                <th style={th}>칸</th><th style={thN}>글 수</th><th style={thN}>주소</th><th style={thN}>태그 · 시리얼</th>
                <th style={thN}>넓히면: 등록 주소의 첫 마디</th><th style={thN}>넓히면: 구분자를 바꾼 IPv4</th>
              </tr></thead>
              <tbody>{c.rows.map((r) => (
                <tr key={r.field}>
                  <td>{r.label}</td>
                  {['total', 'addr', 'tag', 'firstLabel', 'altIp'].map((k) => <td key={k} style={tdN} data-sort={r[k] == null ? '' : r[k]}>{num(r[k])}</td>)}
                </tr>
              ))}</tbody>
            </STable>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.6 }}>
            ‘주소’ 는 조회 계정 모두에게, ‘태그 · 시리얼’ 은 범위 계정에게만 가려져 보입니다. ‘넓히면’ 두 칸의 글은 <strong>지금은 그대로 보입니다</strong> —
            등록 주소의 첫 마디(예: 등록 주소가 ‘idrac-a1.mgmt.example’ 일 때 ‘idrac-a1’)나 구분자를 바꿔 적은 IPv4 를 식별 정보로 볼지 정하는 데 쓰는 수입니다.
            주소가 가려진 글도 가려지지 않은 나머지를 다시 보므로 한 글이 여러 칸에 들 수 있습니다. 띄우거나 구분자를 바꿔 적은 IPv6 는 세지 않습니다.
          </div>
          <strong style={{ fontSize: 13 }}>걸린 글 {num((data.samples || []).length)}건{data.sampleOmitted ? ` (${num(data.sampleOmitted)}건 더 있음 — 앞의 것만 보입니다)` : ''}</strong>
          {(data.samples || []).length ? (
            <div style={{ overflowX: 'auto', maxHeight: 360, overflowY: 'auto', border: '1px solid var(--border-soft)', borderRadius: 8 }}>
              <STable minWidth={860} style={{ width: '100%', fontSize: 12 }}>
                <thead><tr><th style={th}>법인</th><th style={th}>칸</th><th style={th}>위치</th><th style={th}>글</th><th style={th}>걸린 종류</th></tr></thead>
                <tbody>{data.samples.map((x, i) => (
                  <tr key={`${x.corpId}-${x.field}-${i}`}>
                    <td>{corpName.get(x.corpId) || x.corpId}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{CENSUS_FIELD_LABEL[x.field] || x.field}</td>
                    {/* 표 칸은 전역 규칙으로 줄을 바꾸지 않는다(styles.css tbody td) — 긴 글은 이 칸에서만 줄바꿈해 '걸린 종류' 가 밀려나지 않게(6회차 화면 D4) */}
                    <td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 160 }}>{x.where || '—'}</td>
                    <td style={{ ...mono, whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 200 }}>{x.text}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{censusHitsText(x.hits)}</td>
                  </tr>
                ))}</tbody>
              </STable>
            </div>
          ) : <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>걸린 글이 없습니다.</div>}
          <SeenRecords material={data.material} />
        </>
      ) : null}
    </div>
  );
}

/**
 * 가림 재료 기록 관리 — 기록 크기 · 지금 등록부에 없는 기록(지울 후보) · 고른 값 지우기(감사 로그가 남는다).
 * 잘못 들어간 값(등록부 host 칸의 오타 · 모델 번호를 태그로 적은 것)은 등록부를 고쳐도 기록에 남아 이름을 계속 가린다 — 여기서 지운다(6회차 반증 R1).
 * 지운 값은 다시 가리지 않는다(그 값이 든 이름이 조회 계정에 원문으로 보인다) — 확인을 받는다. 목록은 누를 때 한 번(폴링 없음) · 늦게 온 응답은 버린다.
 */
function SeenRecords({ material }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  const [msg, setMsg] = useState('');
  const seq = useRef(0);
  const alive = useRef(true);   // 22회차 R22W-3: 창이 닫힌 뒤 늦게 온 지우기 응답이 다시 읽기 · 집계 다시 세기를 보내지 않게
  const cap = seenCapText(material);
  const sat = saturationText(material);
  const apply = (o) => { setList(o.list); setErr(o.err); setSel(o.sel); };
  // keepMsg = 지운 뒤 다시 읽을 때 결과 문구를 지우지 않는다(7회차 화면 U2 · 시험 F1: 문구를 쓴 바로 뒤 load 가 같은 틱에 '' 로 덮어 한 번도 보이지 않았다).
  //   21회차 R21W-3: 성공 · 실패 모두 `seenLoadOutcome` 으로 — 다시 읽기가 실패하면 옛 지울 후보 · 고른 것 · '고른 N건 지우기' 를 남기지 않는다(오류 상자와 옛 목록이 함께 보였다).
  const load = useCallback(async ({ keepMsg = false } = {}) => {
    const my = ++seq.current;
    const put = (o) => { setList(o.list); setErr(o.err); setSel(o.sel); };
    setBusy(true); if (!keepMsg) setMsg('');
    try { const r = await fetchJson('/tools/rack/mask-seen'); if (my === seq.current) put(seenLoadOutcome(r, null)); }
    catch (e) { if (my === seq.current) put(seenLoadOutcome(null, e)); }
    finally { if (my === seq.current) setBusy(false); }
  }, []);
  useEffect(() => { alive.current = true; return () => { alive.current = false; seq.current += 1; }; }, []);
  const rows = seenRowsOf(list);   // 33회차 R33S-1: 주소 · 태그 + 원장 시리얼
  const items = forgetItemsOf(rows, sel);
  const forget = async () => {
    if (!items.length) return;
    if (!window.confirm(`고른 ${items.length}건을 가림 재료 기록에서 지울까요? 그 값이 든 이름은 조회 계정에 다시 원문으로 보입니다(감사 로그에 남습니다).`)) return;
    // 9회차 F2: 앞 지우기의 결과 문구를 먼저 지운다(실패해도 '1건을 지웠습니다.' 가 오류 상자 아래 남아 두 번째 지우기가 된 것처럼 읽혔다).
    setBusy(true); setErr(null); setMsg('');
    // 22회차 R22W-1 · R22W-3: 흐름은 `forgetFlow` 하나 — 실패면 다시 읽기 실패와 같게 옛 후보 · 고른 것을 버리고, 창이 닫혔으면 아무것도 더 보내지 않는다.
    await forgetFlow({
      items,
      post: (its) => postJson('/tools/rack/op', { op: 'mask.forget', items: its }),
      alive: () => alive.current,
      sent: (r) => {
        setMsg(forgetResultText(r));
        // 보낸 값은 목록에서 먼저 뺀다 — 다시 읽기가 실패해도 지운 행이 골라진 채 남아 같은 값을 또 지우게 되지 않게(9회차 F2 · 원장 시리얼 포함 — 33회차)
        setList((l) => seenAfterForget(l, items));
        setSel(new Set());
      },
      fail: (e) => { apply(seenLoadOutcome(null, e)); setBusy(false); },
      reload: () => load({ keepMsg: true }),
      // 25회차 R25W-1: 지운 뒤 집계는 모듈의 흐름에 직접 — 지우기가 끝나면 창이 닫혔어도 진행 중 집계를 낡았다고 표시하고(다시 연 창이 지우기 전 값에서 멈추지 않게),
      //   다시 세기는 그 표 뒤에 새로 시작한 집계가 없을 때만(이미 돌고 있으면 또 세지 않는다)
      stale: census.stale,
      changed: census.since,
    });
  };
  const toggle = (k) => setSel((s0) => { const s1 = new Set(s0); if (s1.has(k)) s1.delete(k); else s1.add(k); return s1; });
  return <SeenRecordsView cap={cap} sat={sat} busy={busy} err={err} msg={msg} list={list} sel={sel} items={items}
    onLoad={() => load()} onPickAll={() => setSel(new Set(rows.map(seenKeyOf)))} onForget={forget} onToggle={toggle} />;
}

/**
 * 가림 재료 기록 절(그리기만 — 22회차 R22W-4: 오류 상자가 목록 유무와 무관하게 그려지는지를 렌더 시험으로 본다).
 * 오류 사유에는 끊을 자리 없는 수집 서버 이름(16진 48자 · '_' 로만 이은 이름)이 실린다 — 좁은 화면에서도 줄을 바꾼다(R22W-2 — 400px 에서 잘렸다 · 9회차 F6 과 같은 꼴).
 */
export function SeenRecordsView({ cap, sat, busy, err, msg, list, sel, items, onLoad, onPickAll, onForget, onToggle }) {
  const rows = seenRowsOf(list);
  const sum = list ? seenSummaryOf(list) : null;
  return (
    <div data-focus-rescue="" style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border-soft)', paddingTop: 10, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <strong style={{ fontSize: 13 }}>가림 재료 기록</strong>
        {/* 기본 폭을 준다 — 좁은 화면에서 글이 단추 옆 몇십 px 칸에 세로로 늘어서지 않고, 모자라면 단추가 다음 줄로 간다(7회차 화면 U4) */}
        <span style={{ flex: '1 1 220px', minWidth: 0, fontSize: 12, color: cap?.warn ? '#fcd34d' : 'var(--text-dim)' }}>{cap ? cap.text : '—'}{cap?.warn ? ' — 상한에 가깝습니다. 지금 등록부에 없는 기록을 정리하세요.' : ''}</span>
        {/* 단추 글은 바뀌지 않는다(바쁠 때 글을 바꾸면 폭이 줄었다 — 7회차 화면 U5) · 진행은 아래 상태 줄이 알린다 */}
        <button type="button" aria-busy={busy} {...lockedButtonProps(busy, onLoad, btn)}>지금 쓰이지 않는 기록 보기</button>
      </div>
      {/* 끊을 자리 없는 수집 서버 id(16진 48자 · '_' 로만 이은 이름)도 좁은 화면에서 줄을 바꾼다(9회차 F6 — 400px 에서 넘쳐 잘렸다) */}
      {sat ? <div role="alert" style={{ fontSize: 12, color: 'var(--red)', lineHeight: 1.6, overflowWrap: 'anywhere' }}>{sat.text}</div> : null}
      <div style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.6 }}>
        한 번 본 관리 주소 · 서비스 태그는 서버가 등록부에서 사라져도, 장비 시리얼 칸에 한 번 들어간 값(원장 시리얼)은 장비를 고치거나 빼도 기록에 남아 모든 법인 조회 계정의 이름을 계속 가립니다. 잘못 들어간 값만 골라 지우세요. 원장 시리얼은 비교에 쓰는 꼴(소문자 · 반각)로 보입니다.
      </div>
      {err ? <div data-seen-error="" style={{ overflowWrap: 'anywhere', minWidth: 0 }}><ErrorBox error={err} /></div> : null}
      {msg ? <div role="status" style={{ fontSize: 12 }}>{msg}</div> : null}
      {busy && !list ? <div role="status" style={{ fontSize: 12, color: 'var(--text-dim)' }}>불러오는 중…</div> : null}
      {list ? (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span style={{ flex: '1 1 220px', minWidth: 0, fontSize: 12 }}>{sum.text}</span>
            <button type="button" style={{ ...btn, opacity: busy || !rows.length ? 0.5 : 1 }} disabled={busy || !rows.length} onClick={onPickAll}>보이는 것 모두 고르기</button>
            <button type="button" {...lockedButtonProps(busy || !items.length, onForget, { ...btn, borderColor: items.length ? 'var(--red)' : 'var(--border)' })}>고른 {items.length.toLocaleString()}건 지우기</button>
          </div>
          {sum.serialNote ? <div data-seen-serial-note="" style={{ fontSize: 12, color: '#fcd34d', lineHeight: 1.6, overflowWrap: 'anywhere', minWidth: 0 }}>{sum.serialNote}</div> : null}
          {rows.length ? (
            <div style={{ overflowX: 'auto', maxHeight: 320, overflowY: 'auto', border: '1px solid var(--border-soft)', borderRadius: 8 }}>
              <STable minWidth={680} style={{ width: '100%', fontSize: 12 }}>
                <thead><tr><th data-nosort="1" style={{ width: 36 }} /><th style={th}>종류</th><th style={th}>값</th><th style={th}>들어간 법인</th><th style={th}>처음 본 때</th></tr></thead>
                <tbody>{rows.map((x) => {
                  const k = seenKeyOf(x);
                  return (
                    <tr key={k}>
                      <td><input type="checkbox" aria-label={`${SEEN_KIND_LABEL[x.kind] || x.kind} ${x.key} 고르기`} checked={sel.has(k)} onChange={() => onToggle(k)} /></td>
                      <td style={{ whiteSpace: 'nowrap' }}>{SEEN_KIND_LABEL[x.kind] || x.kind}</td>
                      <td style={{ ...mono, whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 220 }}>{x.key}</td>
                      {/* 원장 시리얼만 법인이 있다(시리얼 칸에 그 값이 들어간 법인 — 가림은 전 법인 조회 계정에 걸린다) · 주소 · 태그 기록은 법인 구분이 없다 */}
                      <td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 100 }}>{Array.isArray(x.corps) && x.corps.length ? x.corps.join(' · ') : '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }} data-sort={x.firstSeen || ''}>{x.firstSeen ? new Date(x.firstSeen).toLocaleString() : '—'}{x.pending ? ' · 파일에 쓰는 중' : ''}</td>
                    </tr>
                  );
                })}</tbody>
              </STable>
            </div>
          ) : <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>{sum.serialNote ? '주소 · 태그 기록에는 지울 후보가 없습니다 — 기록이 모두 지금 등록부에 있습니다.' : '지울 후보가 없습니다 — 기록이 모두 지금 등록부 · 원장에 있습니다.'}</div>}
        </>
      ) : null}
    </div>
  );
}
