/**
 * SnapshotTool.jsx — 특수 기능 ‘스냅샷 있는 VM’(#/tools/snapshots) v3.26.0 · 시안 docs/design/snapshots(⑪).
 *
 * 1단계(v3.26.0): 법인 카드 · 나이 × 크기 그림 · 신호 · 빠른 보기 · 묶어 보기(법인 · 클러스터 · 나이) · 줄기 펼침 · 정리 요청 글 · 고르기 · CSV ·
 *   주소에 보기 · 고른 법인을 싣는다(‘오래된 스냅샷’ 카드의 ‘모두 보기’ 가 `#/tools/snapshots/old/<vCenter id>` 로 연다).
 * 2단계(v3.27.0): VM 별 스냅샷 이력 DB 로 — 추이(크기 · VM 수 · 기준 넘긴 VM 수 × 7 · 30 · 90일 — v3.133.0 에 시안대로 7 · 30 · 기록 시작부터) · 법인 카드 30일 그림 · 7일 변화 열과 신호 ·
 *   지난 7일 숫자 · 줄 펼침의 VM 이력 · ‘정리된 것’ 탭. 빠진 날(그 vCenter 를 못 읽은 날)은 선을 끊는다 — 0 으로 잇지 않는다.
 * 3단계(v3.28.0): 만든 계정(스냅샷 이벤트 31일 — 계정 이름은 관리자 판본만) · 묶어 보기 ‘만든 계정’ · 보류(관리자 — 기한 1~90일 · 사유 필수,
 *   판정은 서버 hygieneFindings 하나라 카드 · VM 구성 점검 · 알림에도 같이 빠진다).
 * v3.35.0(시안 docs/design/snapshot-holds ⑫~⑮): 표 위 탭 ‘보류 N’(HoldList.jsx — 범위 안 보류 전부 · 지금 상태 · 사라진 VM 의 보류 풀기 · 여러 건 풀기 · 연장) ·
 *   720px 이하에서 법인 카드 1열(이름 · 크기 줄이 말줄임으로 잘리지 않게 — snapshots.css).
 * 판정은 서버(snaphist/view.js — hygieneFindings) · 화면은 거르고 묶고 세기만(snapText.js). 보기 전용 — 지우기 · 되돌리기 단추는 두지 않는다.
 * 무거운 집계라 15초 폴링하지 않는다 — 들어올 때 한 번 + ‘다시 받기’(루트 CLAUDE.md 프론트 규칙). 늦게 온 이전 응답은 버린다.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, sendJsonStatus, canCsv, toolAllowed, hasRole } from '../../../api.js';
import { Loading, ErrorBox } from '../../../components/ui.jsx';
import Select from '../../../components/Select.jsx';
import { STable } from '../../../components/STable.jsx';
import { numOrNull } from '../../../numOrNull.js';
import { csvCell } from '../../../util/csv.js';
import { saveBlob } from '../../../util/saveBlob.js';
import { dayStamp } from '../../../dayStamp.js';
import { copyText } from '../../../util/copyText.js';
import { vcHash } from '../../vcd/vcdRoute.js';
import {
  BANDS, BAND_COLOR, BAND_FG, bandLabels, VIEWS, signalDefs, matchKey, sortItems, gbSum, groupItems, GROUPS, bandGradient, summaryOf, corpCards,
  logPos, gbText, daysText, dateText, requestText, CSV_HEAD, csvRow, parseSnapHash, buildSnapHash,
  changeMap, changeKey, clearedSince, TREND_PERIODS, GONE_FIXED_DAYS, trendDays, clearedByCorp, adviseShorter, seriesValues, lineGeom, goneRows, goneSummary, GROW_GB, corpFootText, unreadSumText, trendOf, excludedMarks, trendCaption, holdAction, sameHoldForm, holdNotesSet, holdNoteLines, holdBusyText, HOLD_BUSY_TEXT, HOLD_RESYNC_TEXT, holdResyncMark, holdResyncDone, holdResyncWaits, holdResyncMarkAll, holdDataWaits, holdStaleAfter, holdRefreshAfter, holdBlockText, HOLD_RECHECK_MS, holdChip, holdChipCls, holdWrite, holdFailNote,
} from './snapText.js';
import HoldList, { HoldNote } from './HoldList.jsx';
import './snapshots.css';

const KIND = (n) => (n.mem ? '메모리까지 담음' : n.quiesced ? '파일 시스템을 멈추고 찍음' : '디스크만');
const SKIP_TEXT = { template: '템플릿', exception: '예외', hold: '보류', 'no-settings': '설정 없음' };
// 153회차: partial = 이벤트 DB 가 31일을 다 덮지 못한 vCenter(백필 중 · 이벤트를 모으지 않음 · 적재 실패) — 못 찾은 VM 을 ‘기록 없음’ 이라 하지 않는다(truncated 도 같다)
const CREATOR_NOTE = { site: '위임 법인 — 이벤트가 법인 엣지에 있어 모름', 'no-db': '이벤트 DB 를 쓸 수 없어 모름', truncated: '이벤트가 많아 일부만 읽어 모름', partial: '이벤트를 31일치 다 모으지 못해 모름',
  'log-off': 'vCenter 이벤트 수집이 꺼져 있어 모름', 'severity-filter': '이벤트를 경고 이상만 저장해 모름', 'not-collected': '이 vCenter 의 이벤트를 모으지 않아 모름(비활성 · 점검중)' };
const CREATOR_SOME = new Set(['truncated', 'partial', 'log-off', 'severity-filter', 'not-collected']);   // 읽은 만큼은 맞다 — 찾은 계정은 보이고, 못 찾은 VM 은 모름

/** 작은 꺾은선 — 빠진 날은 선이 끊기고 빗금으로 보인다 · marks(일부 vCenter 를 빼고 더한 날 — 147회차)는 아래 띠. */
function Spark({ values, cls = '', label, color = '#3b82f6', marks = [] }) {
  const g = lineGeom(values, 100, 30);
  const n = values.length;
  return (
    <span className={`snp-spark ${cls}`} role="img" aria-label={label}>
      <svg viewBox="0 0 100 30" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true">
        {g.area && <path d={g.area} fill={color} opacity=".25" />}
        {g.d && <path d={g.d} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />}
      </svg>
      {n > 1 && g.gaps.map((i) => <span key={i} className="gap" style={{ left: `${(i / (n - 1)) * 100 - 50 / n}%`, width: `${100 / n}%` }} />)}
      {n > 1 && marks.map((i) => <span key={`x${i}`} className="ex" style={{ left: `${(i / (n - 1)) * 100 - 50 / n}%`, width: `${100 / n}%` }} />)}
    </span>
  );
}
const TREND_METRICS = [['gb', '크기'], ['vms', 'VM 수'], ['over', '기준 넘긴 VM 수']];

function exportCsv(rows) {
  const csv = [CSV_HEAD.map(csvCell).join(','), ...rows.map((r) => csvRow(r).map(csvCell).join(','))].join('\n');
  saveBlob(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), `snapshots-${dayStamp()}.csv`);
}

export default function SnapshotTool({ scope = '', initial = null, initialHist = null, initialCreators = null, initialHolds = null, initialTab = 'now' }) {   // initial* = 시험용(서버 렌더 — 효과가 돌지 않는다)
  const init = useMemo(() => parseSnapHash(typeof window === 'undefined' ? '' : window.location.hash), []);
  const [view, setView] = useState(init.view || 'all');
  const [vcPick, setVcPick] = useState(init.vcIds);
  const [corp, setCorp] = useState('');
  const [band, setBand] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(() => (init.view ? { key: 'days', dir: 'desc' } : { key: 'gb', dir: 'desc' }));
  const [group, setGroup] = useState('corp');
  const [closed, setClosed] = useState({});
  const [open, setOpen] = useState('');
  const [sel, setSel] = useState({});
  const [req, setReq] = useState('');
  const [msg, setMsg] = useState('');
  const [state, setState] = useState(() => (initial ? { loading: false, data: initial, at: null } : { loading: true }));
  const [hist, setHist] = useState(initialHist);       // 30일 고정(법인 카드 그림 · 정리된 것 · 지난 7일 · 상태) — 시안 ⑪
  const [tHist, setTHist] = useState(null);            // 추이 기간이 30일이 아닐 때만 따로 받는다(v3.133.0 — 추이 기간은 추이에만)
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState(initialTab);
  const [tm, setTm] = useState('gb');
  const [tp, setTp] = useState(30);
  const [vmHist, setVmHist] = useState({});
  const [creators, setCreators] = useState(initialCreators);
  const [holdForm, setHoldForm] = useState(null);   // { key, days, reason, busy, error }
  // v3.77.0 보류 저장 결과(구조 재설계 — snapText.holdNotesSet 설명): VM 키마다 { text, name } — 창이 아니라 화면이 갖는다(VM 줄 · 보류 탭이 함께 본다 · 탭을 옮겨도 남는다)
  const [holdNotes, setHoldNotes] = useState({});
  // 보류를 바꾸는 요청은 화면에 하나씩(runHold — snapText 설명 ②): 진행 중인 요청 { key, id, name, where, keys } · 탭을 옮겨도 남아 그동안 보류 단추를 모두 잠근다
  const [holdBusy, setHoldBusy] = useState(null);
  const holdRun = useRef({ id: 0, cur: 0, owner: null });   // 같은 틱 안의 두 번 누름도 막는다(상태는 다음 그리기에야 바뀐다)
  // r3770g G1 · r3770h H1 · H2: 보류 쓰기가 끝난 키는 그 판을 읽는 목록을 새로 받을 때까지 그 VM 의 보류 창 · 연장 · 풀기를 열지 않는다(snapText.holdResyncMark — 받기 번호로)
  const [resync, setResync] = useState({});
  const hgen = useRef(0);   // 보류 목록 받기 번호(스냅샷 목록은 seq)
  // r3770o O1: 마지막으로 화면에 넣은 보류 목록이 ‘못 읽음’ 이었는가 — 풀림은 어느 받기가 봤든 이 값의 전이(못 읽음 → 읽힘)로 안다
  const holdsUnread = useRef(false);
  const [holds, setHolds] = useState(initialHolds);   // v3.35.0 보류 목록(GET /tools/snapshots/holds — 가벼운 조회라 들어올 때 · 바꾼 뒤 한 번)
  const [hre, setHre] = useState(0);                 // r3770m M1: 보류 파일을 못 읽는 동안 보류 목록만 다시 확인하는 번호(스냅샷 목록 · 이력은 다시 받지 않는다)
  const seq = useRef(0);
  const hseq = useRef(0);
  const tseq = useRef(0);

  const params = useMemo(() => (scope ? { vcenterId: scope } : vcPick.length ? { vcenterIds: vcPick.map((id) => encodeURIComponent(id)).join(',') } : {}), [scope, vcPick]);
  const pkey = JSON.stringify(params);
  useEffect(() => {
    const my = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    fetchJson('/tools/snapshots', params)
      .then((d) => { if (my === seq.current) { setState({ loading: false, data: d, at: Date.now() }); setResync((s) => holdResyncDone(s, 'data', my)); } })
      .catch((e) => { if (my === seq.current) { setState((s) => ({ loading: false, data: s.data, error: e.message })); setResync((s) => holdResyncDone(s, 'data', my)); } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkey, tick]);
  // 이력은 들어올 때 · 다시 받기 · 범위를 바꿀 때만 — 하루 1번 쌓이는 값이라 폴링하지 않는다. 30일 고정(시안 ⑪ — 카드 그림 · 정리된 것은 추이 기간을 따르지 않는다)
  useEffect(() => {
    const my = ++hseq.current;
    fetchJson('/tools/snapshots/history', { ...params, days: GONE_FIXED_DAYS })
      .then((d) => { if (my === hseq.current) setHist(d); })
      .catch(() => { if (my === hseq.current) setHist({ ok: false }); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkey, tick]);
  // 추이 기간(7일 · 기록 시작부터)은 추이만 따로 받는다 — 30일이면 위 값을 그대로 쓴다. ‘기록 시작부터’ 는 기록 시작일을 안 뒤에(모르면 받지 않는다)
  const tDays = trendDays(tp, hist?.status);
  useEffect(() => {
    const my = ++tseq.current;
    if (tDays == null || tDays === GONE_FIXED_DAYS) { setTHist(null); return; }
    setTHist({ loading: true });
    fetchJson('/tools/snapshots/history', { ...params, days: tDays })
      .then((d) => { if (my === tseq.current) setTHist(d); })
      .catch((e) => { if (my === tseq.current) setTHist({ ok: false, error: e.message }); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkey, tick, tDays]);
  // 만든 계정 — 들어올 때 한 번(서버가 5분 담아 둔다). 실패해도 화면은 그대로(‘모름’).
  useEffect(() => {
    let live = true;
    fetchJson('/tools/snapshots/creators', params).then((d) => live && setCreators(d)).catch(() => live && setCreators({ ok: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkey, tick]);
  // v3.35.0 보류 목록 — 들어올 때 · 다시 받기 · 보류를 바꾼 뒤 한 번(늦게 온 이전 응답은 버린다). 실패하면 탭에 ‘—’.
  //   r3770m M1: 서버가 보류 파일을 못 읽었다고 하면(unreadable — 보류 단추 · 창이 잠긴다) 보류 목록만 HOLD_RECHECK_MS 뒤 다시 확인한다 — 서버는 파일을 다시 읽는데
  //   화면이 다시 받지 않아 잠금이 스스로 풀리지 않았다. 읽히면(또는 받기가 실패하면) 멈춘다 · 다른 받기가 먼저 돌면 정리 함수가 시계를 지운다.
  //   r3770n N1 · r3770o O1: 못 읽음 → 읽힘을 보면(다시 확인 · ‘다시 받기’ · 범위 바꿈 — 어느 받기든) VM 줄의 보류 표시 · 판(x.hold)은 못 읽던 때 받은 스냅샷 목록이다
  //   (못 읽는 채 서버가 다시 시작하면 보류가 모두 빠져 있다 · 같은 ‘다시 받기’ 의 스냅샷 목록도 풀림 전에 처리됐을 수 있다). 그 목록을 한 번 새로 받고(tick — 전이 한 번에 한 번)
  //   받을 때까지 VM 줄 보류를 잠근다(holdDataWaits — 지금 번호보다 뒤에 시작한 받기가 오면 풀린다). 전에는 ‘다시 확인으로 시작한 받기’ 표지로만 알아봐 다른 길이 빠졌다(O1).
  useEffect(() => {
    let live = true;
    let again = null;
    const my = ++hgen.current;
    const fin = () => setResync((s) => holdResyncDone(s, 'holds', my));
    fetchJson('/tools/snapshots/holds', params).then((d) => {
      if (!live) return;
      const was = holdsUnread.current; holdsUnread.current = !!d?.unreadable;   // 받기 실패(catch)는 모름 — 마지막 값을 그대로 둔다
      setHolds(d); fin();
      if (d?.unreadable) again = setTimeout(() => { if (live) setHre((n) => n + 1); }, HOLD_RECHECK_MS);
      else if (was) {
        setResync((s) => holdResyncMarkAll(s, seq.current));
        setTick((t) => t + 1);
      }
    }).catch((e) => { if (live) { setHolds({ ok: false, error: e.message }); fin(); } });
    return () => { live = false; clearTimeout(again); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkey, tick, hre]);
  // 줄 펼침의 VM 이력 — 펼칠 때 한 번(같은 VM 은 다시 받지 않는다)
  useEffect(() => {
    if (!open || vmHist[open]) return;
    const [vcenterId, vmId] = open.split('\n');
    setVmHist((m) => ({ ...m, [open]: { loading: true } }));
    fetchJson('/tools/snapshots/history/vm', { vcenterId, vmId, days: 30 })
      .then((d) => setVmHist((m) => ({ ...m, [open]: d })))
      .catch((e) => setVmHist((m) => ({ ...m, [open]: { error: e.message } })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // 보기 · 고른 법인을 주소에 싣는다(새로고침 · 북마크 · ‘이 보기 주소 복사’). 이력을 쌓지 않게 replaceState.
  useEffect(() => {
    if (!/^#\/tools\/snapshots(\/|$)/.test(window.location.hash)) return;
    const h = buildSnapHash(view, vcPick);
    if (window.location.hash !== h) window.history.replaceState(null, '', h);
  }, [view, vcPick]);

  const data = state.data;
  const th = data?.thresholds || {};
  const labels = useMemo(() => bandLabels(data?.thresholds || {}), [data]);
  const items = useMemo(() => data?.items || [], [data]);
  const ago7 = hist?.ago7 && (hist.ago7.okVcenters || []).length ? hist.ago7 : null;   // 7일 전 기록이 없으면 7일 변화를 말하지 않는다
  const change = useMemo(() => changeMap(items, ago7), [items, ago7]);
  const sigDefs = signalDefs(th).filter(([k]) => k !== 'grow' || ago7);
  const scoped = useMemo(() => (corp ? items.filter((x) => x.corpId === corp) : items), [items, corp]);
  const ql = q.trim().toLowerCase();
  const whoOf = useMemo(() => (x) => creators?.byVm?.[`${x.vcenterId}\n${x.id}`]?.user || null, [creators]);
  const shown = useMemo(() => sortItems(scoped
    .filter((x) => matchKey(x, view, change))
    .filter((x) => !band || x.band === band)
    // v3.133.0(시안 ⑪): 만든 계정으로도 찾는다 — 계정 이름은 관리자 판본에만 오므로(서버가 가린다) 그 밖에는 찾을 값이 없다
    .filter((x) => !ql || [x.name, x.corpName, x.vcName, x.cluster, x.host, x.oldestDesc, whoOf(x), ...(x.names || []), ...((x.tree || []).map((n) => n.name))]
      .some((s) => s && String(s).toLowerCase().includes(ql))), sort.key, sort.dir, change), [scoped, view, band, ql, sort, change, whoOf]);
  const sum = summaryOf(scoped);
  const cards = useMemo(() => corpCards(items, data?.corps), [items, data]);
  const groups = useMemo(() => groupItems(shown, group, labels, whoOf), [shown, group, labels, whoOf]);
  const selItems = items.filter((x) => sel[`${x.vcenterId}\n${x.id}`]);
  const allOn = shown.length > 0 && shown.every((x) => sel[`${x.vcenterId}\n${x.id}`]);

  if (state.loading && !data) return <Loading />;
  if (state.error && !data) return <ErrorBox message={state.error} />;

  const corpName = cards.find((c) => c.id === corp)?.name || '';
  const scopedVc = new Set(corp ? ((data?.corps || []).find((c) => c.id === corp)?.vcenters || []).map((v) => String(v.id)) : []);
  const pills = [];
  if (vcPick.length && !scope) pills.push({ k: 'vc', label: `고른 vCenter ${vcPick.length}곳`, clear: () => { setVcPick([]); setCorp(''); } });
  if (corp) pills.push({ k: 'corp', label: `법인 · ${corpName}`, clear: () => setCorp('') });
  if (view !== 'all') pills.push({ k: 'view', label: (VIEWS.find((v) => v[0] === view) || sigDefs.find((s) => s[0] === view) || [, view])[1], clear: () => setView('all') });
  if (band) pills.push({ k: 'band', label: `나이 · ${labels[band]}`, clear: () => setBand('') });
  if (ql) pills.push({ k: 'q', label: `찾기 · ${q.trim()}`, clear: () => setQ('') });

  const flash = (t) => { setMsg(t); setTimeout(() => setMsg(''), 2500); };
  const holdNote = (k, note) => setHoldNotes((s) => holdNotesSet(s, k, note));
  // 보류 쓰기 요청 하나 — 진행 중인 다른 요청이 있으면 보내지 않고 거절(단추는 이미 잠겨 있다) · 시작하면 그 키의 지난 결과를 지운다 · 끝나면(성공 · 실패 · 시한) 잠금을 푼다
  //   meta.name — 잠긴 이유 글에 쓰는 대상 이름(holdBusyText) · meta.owner — 요청을 낸 창(겹친 거절을 받은 창이 ‘제 요청이 도는 중’ 인지 가린다 —
  //   r3770e 는 키로 가려 같은 VM 의 다른 창(보류 탭 연장)이 도는 동안 VM 줄 창이 ‘저장 중’ 으로 남았다 — r3770f F4)
  // 보류 쓰기가 끝난 키 — 두 목록을 다시 받을 때까지 그 VM 의 보류 창 · 연장 · 풀기를 잠그고, 열려 있는 그 VM 의 창(옛 판)은 닫는다. 표시 뒤에 시작한 받기만 내린다(받기 번호)
  const markResync = (keys) => {
    const at = { data: seq.current, holds: hgen.current };
    setResync((s) => holdResyncMark(s, keys, at));
    setHoldForm((f) => (f && keys.includes(f.key) && !f.busy ? null : f));
  };
  const runHold = (key, task, meta = {}) => {
    const r = holdRun.current;
    if (r.cur) return Promise.reject(Object.assign(new Error(HOLD_BUSY_TEXT), { holdOutcome: 'busy', body: { code: 'hold-busy', owner: r.owner } }));
    const id = ++r.id; r.cur = id; r.owner = meta.owner ?? null;
    setHoldBusy({ key, id, name: meta.name || '', where: meta.where || '', keys: meta.keys || null, release: !!meta.release }); holdNote(key, null);
    // r3770h H2: 쓰기가 끝나면(성공 · 판이 바뀐 거절 · 답을 못 받음 — snapText.holdStaleAfter) 그 키의 판은 옛것이다 — 표시하고 두 목록을 다시 받는다.
    //   409 길에만 걸었더니(r3770g) 방금 성공한 보류를 다시 열 때 옛 판으로 보내 ‘다른 관리자가 바꿨습니다’ 를 봤다(훨씬 자주 지나는 길). 한 곳에서 건다.
    const touched = key === '*' ? (meta.keys || []) : [key];
    const stale = () => { markResync(touched); setTick((t) => t + 1); };
    return Promise.resolve().then(task)
      // r3770k K3: 받지 않은 거절이라도 목록 표지가 옛것일 수 있으면(503 못 읽음 · 403) 잠그지 않고 다시 받기만
      .then((v) => { stale(); return v; }, (e) => { if (holdStaleAfter(e)) stale(); else if (holdRefreshAfter(e)) setTick((t) => t + 1); throw e; })
      .finally(() => { if (r.cur === id) { r.cur = 0; r.owner = null; } setHoldBusy((b) => (b?.id === id ? null : b)); });
  };
  // VM 줄 보류 창의 저장 결과 — 실패는 늘 그 VM 의 결과로(창이 지금 보이든 말든). 판정은 snapText.holdFailNote 하나(상태 기반 — 재반증 r3770j):
  //   판이 옛것일 수 있으면(409 · 404 · 결과 모름) 창(옛 판)을 닫는다 — 열어 두면 다시 받은 뒤에도 옛 판으로 보내 409 를 ‘다른 관리자’ 탓으로 말했다(r3770i I3).
  //   서버 · 앞단이 받지 않았으면(400 · 403 · 413 · 429 …) 창을 열어 둔다(고쳐서 다시 — r3770j J1: 이것까지 닫아 입력을 버렸다).
  const holdFail = (k, x, e, o) => {
    const n = holdFailNote(e, o);
    holdNote(k, { text: n.text, name: x.name, where: x.vcName, ...(n.unsure ? { unsure: true } : {}), ...(n.release ? { release: true } : {}) });
    setHoldForm(sameHoldForm(k, n.stale ? null : (g) => ({ ...g, busy: false })));
    // 다시 받기 · 잠금은 runHold 가 건다(성공 · 409 · 404 · 결과 모름 — 한 곳)
  };
  // 성공 — 그 키의 지난 결과는 요청 시작에 이미 지웠다(runHold · 진행 중에는 다른 보류 요청이 없어 새 결과가 생기지 않는다)
  const holdDone = (k, m) => { setHoldForm(sameHoldForm(k, null)); flash(m); setTick((t) => t + 1); };
  const keyOf = (x) => `${x.vcenterId}\n${x.id}`;
  const toggleSel = (x) => setSel((s) => { const n = { ...s }; if (n[keyOf(x)]) delete n[keyOf(x)]; else n[keyOf(x)] = true; return n; });
  const sortBy = (key, first) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: first }));
  const head = (key, label, first, cls = '') => (
    <th className={`${cls}${sort.key === key ? ' on' : ''}`} onClick={() => sortBy(key, first)} title={`${label} 순으로 정렬`}
      aria-sort={sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      {label}{sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
    </th>
  );
  const cols = ago7 ? 9 : 8;
  const maxD = Math.max(1, ...shown.map((x) => numOrNull(x.days) ?? 0));
  const maxG = Math.max(1, ...shown.map((x) => numOrNull(x.snapGB) ?? 0));
  const w = (n, m) => (numOrNull(n) == null ? 0 : Math.max(2, Math.round((n / m) * 100)));
  const inShown = new Set(shown.map(keyOf));
  const plotted = scoped.filter((x) => numOrNull(x.days) != null && numOrNull(x.snapGB) != null);
  const offPlot = scoped.length - plotted.length;
  const status = hist?.status;
  const canHyg = toolAllowed('vm-hygiene');
  const isAdmin = hasRole('admin');
  const canWho = !!(creators?.ok && !creators.userMasked);   // 계정 이름을 받은 판본(관리자) — 묶어 보기 · 찾기의 ‘만든 계정’
  // r3770l L1c: 보류 파일을 못 읽었으면(보류 목록 받기가 알린 표지) VM 줄의 보류 단추 · 창도 잠근다 — 서버가 503 으로 거절하는 것을 누르게 두지 않는다
  const holdsBlock = holdBlockText({ unreadable: !!holds?.unreadable });
  const staleVc =new Set((data?.corps || []).flatMap((c) => (c.vcenters || []).filter((v) => v.stale).map((v) => v.id)));
  const cleared = clearedSince(corp ? items.filter((x) => x.corpId === corp) : items, ago7 && corp ? { ...ago7, rows: ago7.rows.filter((r) => scopedVc.has(String(r.vcenterId))) } : ago7, staleVc);
  const newN = scoped.filter((x) => change.get(changeKey(x))?.kind === 'new').length;
  const vcCorp = new Map((data?.corps || []).flatMap((c) => (c.vcenters || []).map((v) => [v.id, c.name])));
  const gRows = goneRows(hist?.gone, (id) => vcCorp.get(String(id)) || id, numOrNull(th.snapAgeDays))
    .filter((r) => !corp || (data?.corps || []).find((c) => c.id === corp)?.vcenters?.some((v) => v.id === r.vcenterId));
  const gSum = goneSummary(gRows);
  const trendHist = tDays === GONE_FIXED_DAYS ? hist : tHist?.ok ? tHist : null;   // 따로 받는 중이면 그리지 않는다(30일 값을 다른 기간 이름으로 보이지 않게)
  const trend = trendOf(trendHist, corp, tm);   // 그림 · 설명이 같은 줄(143회차)
  const tText = (v) => (v == null ? '—' : tm === 'gb' ? gbText(v) : `${Math.round(v).toLocaleString('en-US')}대`);
  const tCap = !trendHist ? [tDays == null ? '기록 시작일을 몰라 기간을 정하지 못했습니다' : tHist?.loading ? '추이를 받는 중…' : `추이를 받지 못했습니다${tHist?.error ? `(${tHist.error})` : ''}`, '']
    : trendCaption(trend, tDays, tText);
  const tLabel = (TREND_PERIODS.find(([k]) => k === tp) || [, `${tp}일`])[1];
  // 법인 카드의 ‘30일 정리 n건’(시안 ⑪ §4) — 정리된 것 탭과 같은 30일 목록 · 이력을 못 쓰면 말하지 않는다
  const vcCorpId = new Map((data?.corps || []).flatMap((c) => (c.vcenters || []).map((v) => [String(v.id), c.id])));
  const clearedCorp = status?.available ? clearedByCorp(hist?.gone, (id) => vcCorpId.get(id) ?? null, !!hist?.goneMore) : null;
  // 법인 카드 그림 — 값 · 뺀 날(아래 띠) 위치(147회차: REST 수집 vCenter 도 빼고 더한다 — 그날을 그림에 표시)
  const cardSpark = new Map(cards.filter((c) => hist?.byCorp?.[c.id]).map((c) => { const v = seriesValues(hist.byCorp[c.id], 'gb'); return [c.id, { values: v, marks: excludedMarks(hist.byCorp[c.id], v) }]; }));
  const cardMarked = [...cardSpark.values()].some((x) => x.marks.length);
  const holdShown = holds?.ok ? (holds.holds || []).filter((h) => !corp || h.corpId === corp) : [];   // 법인 카드를 고르면 그 법인의 보류만
  // 보류 결과 중 지금 화면 어디에도 안 보이는 것 — 보류 탭(목록을 받았을 때)은 목록 위에 전부 · ‘지금 있는 것’ 은 그려진 VM 줄(묶음을 접으면 빠진다)에 · 그 밖은 표 위 한 줄로
  const rowKeys = new Set(tab === 'now' ? groups.flatMap((g) => (group !== 'none' && closed[g.key] ? [] : g.items.map(keyOf))) : []);
  const offNotes = tab === 'hold' && holds?.ok ? [] : holdNoteLines(holdNotes).filter((n) => !rowKeys.has(n.key));

  return (
    <div className="snp">
      <div className="snp-top">
        <span className="snp-note">스냅샷이 있는 VM — 법인별로, 오래된 것 · 큰 것부터 봅니다. 이 화면은 보기 전용입니다(정리는 그 법인의 vCenter 에서).</span>
        <span className="rt">
          <span>받은 시각 {state.at ? new Date(state.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '—'}{state.loading ? ' · 받는 중…' : ''}</span>
          <button type="button" className="snp-btn" onClick={() => setTick((t) => t + 1)} disabled={state.loading}>다시 받기</button>
          <button type="button" className="snp-btn" onClick={() => copyText(window.location.href).then((ok) => flash(ok ? '이 보기의 주소를 복사했습니다.' : '복사하지 못했습니다 — 주소 표시줄에서 복사해 주세요.'))}>이 보기 주소 복사</button>
          {canCsv() && <button type="button" className="snp-btn" onClick={() => exportCsv(shown)} disabled={!shown.length}>CSV 내려받기({shown.length})</button>}
        </span>
      </div>
      {msg && <div className="snp-note">{msg}</div>}
      {state.error && <div className="snp-note warn">다시 받지 못했습니다 — 앞서 받은 값을 보여 줍니다({state.error}).</div>}

      <div className="snp-rules" aria-label="판정 기준과 알림">
        <div className="snp-rule"><span className="t">사내 기준</span>
          <span>{numOrNull(th.snapAgeDays) == null ? '기준 설정을 받지 못해 판정하지 않았습니다' : <>나이 <b>{th.snapAgeDays}일</b> · 한 VM 에 <b>{th.snapCount}개</b> · 크기 <b>{th.snapSizeGB} GB</b> · 예외 목록 <b>{th.exceptions}건</b> · 템플릿은 판정하지 않음</>}</span>
          {th.hygieneUnreadable && <span className="snp-note warn">설정 파일을 읽지 못해 기본값으로 판정 중입니다.</span>}
          {canHyg && <a href="#/tools/vm-hygiene">‘VM 구성 점검’ 설정에서 바꿉니다 →</a>}
        </div>
        <div className="snp-rule"><span className="t">VMware 권고(참고선)</span>
          {/* v3.133.0(시안 ⑪): 시안 문구로 — 출처 표기(KB 번호)는 원문을 대조하지 못해 화면에 싣지 않는다(docs/design/snapshots §3 · §7) */}
          <span>한 스냅샷은 <b>{th.adviseHours ?? 72}시간</b> 안에 · 줄기는 <b>2~{th.adviseChain ?? 3}개</b>(최대 32개) · 스냅샷은 백업이 아님</span>
          <span className="snp-note">{adviseShorter(th) ? '사내 기준보다 짧습니다 — ' : ''}판정이 아니라 참고로만 보입니다.</span>
        </div>
        <div className="snp-rule"><span className="t">알림</span>
          <span>{th.notify ? (th.notify.enabled ? <>매일 <b>{th.notify.hour}시</b> 기준을 넘긴 VM 목록을 알림 — <b>켜짐</b></> : <>알림 <b>꺼짐</b></>) : '알림 설정을 받지 못했습니다'}</span>
          <span className="snp-note">‘VM 구성 점검’ 의 알림 설정을 보여 주기만 합니다.</span>
        </div>
        <div className="snp-rule"><span className="t">스냅샷 이력 DB</span>
          {!hist ? <span>확인하는 중…</span>
            : !status ? <span>상태를 받지 못했습니다.</span>
              : !status.available ? <span>쓸 수 없습니다{status.error ? ` — ${status.error}` : ''}</span>
                : <span>하루 <b>1번</b>({status.recordHour}시 뒤) 기록 · 시작 <b>{status.started || '아직 없음'}</b> · 보관 <b>{status.retentionDays}일</b></span>}
          <span className="snp-note">{(hist?.gaps || []).length ? `빠진 날이 있는 vCenter ${hist.gaps.length}곳 — 그날은 선이 끊깁니다(0 으로 적지 않습니다). ` : ''}기록 시작 전의 과거는 채우지 않습니다.</span>
        </div>
      </div>

      <div className="snp-kpis" aria-label="요약">
        <div className="snp-kp"><span className="l">스냅샷이 있는 VM</span><span className="v">{sum.vms.toLocaleString('en-US')}</span>
          <span className="s">{corp ? `${corpName} 법인` : '전체 법인'} · 판정하지 않는 VM {sum.skip}대 포함{sum.stale ? ` · 값이 낡은 vCenter 의 ${sum.stale}대는 뺐습니다` : ''}{unreadSumText(cards, corp)}</span></div>
        <div className="snp-kp"><span className="l">사내 기준{numOrNull(th.snapAgeDays) != null ? `(${th.snapAgeDays}일)` : ''}을 넘긴 VM</span><span className="v" style={{ color: sum.over ? '#fbbf24' : '#86efac' }}>{sum.over.toLocaleString('en-US')}</span>
          <span className="s">72시간(권고) 넘김 {sum.h72}대{sum.ageUnknown ? ` · 생성일 못 읽음 ${sum.ageUnknown}대는 따로` : ''}</span></div>
        <div className="snp-kp"><span className="l">스냅샷 크기</span><span className="v" style={{ color: '#67e8f9' }}>{gbText(sum.gb)}</span>
          <span className="s">기준을 넘긴 VM 을 정리하면 약 {gbText(sum.overGb)}{sum.gbUnknown ? ` · 크기 못 읽음 ${sum.gbUnknown}대는 합에 없음` : ''}</span></div>
        <div className="snp-kp"><span className="l">스냅샷 수</span><span className="v">{sum.snaps.toLocaleString('en-US')}개</span>
          <span className="s">{sum.maxAge != null ? `가장 오래된 것 ${daysText(sum.maxAge)} 전` : '생성일을 읽은 스냅샷이 없습니다'}</span></div>
        <div className="snp-kp"><span className="l">지난 7일</span>
          {cleared && ago7 ? <><span className="v">+{newN} · −{cleared.n}</span>
            <span className="s">스냅샷이 새로 생긴 VM {newN}대 · 스냅샷을 다 지운 VM {cleared.n}대(약 {gbText(cleared.gb)} 회수{cleared.gbUnknown ? ` · 크기 모름 ${cleared.gbUnknown}대` : ''})</span></>
            : <><span className="v" style={{ color: 'var(--text-dim)' }}>—</span><span className="s">{status?.available ? `7일 전 기록이 없습니다(기록 시작 ${status.started || '전'}) — 7일이 쌓이면 보입니다` : '스냅샷 이력을 쓸 수 없습니다'}</span></>}
        </div>
      </div>

      <div className="snp-sec"><h3>법인별</h3><span className="hint">카드를 누르면 그 법인만 봅니다 · 막대 = 나이 구간{hist?.byCorp ? ` · 아래 그림 = 스냅샷 크기 ${GONE_FIXED_DAYS}일 추이(빗금 = 빠진 날${cardMarked ? ' · 아래 띠 = 일부 vCenter 를 빼고 더한 날' : ''})` : ''}</span></div>
      <div className="snp-cards" role="group" aria-label="법인별 요약">
        {cards.map((c) => (
          <button key={c.id} type="button" className={`snp-cc${corp === c.id ? ' on' : ''}`} aria-pressed={corp === c.id} onClick={() => { setCorp(corp === c.id ? '' : c.id); setOpen(''); }}
            title={c.blind ? `${c.name} — 이 법인의 vCenter 값을 지금 못 읽었습니다` : `${c.name} — 스냅샷이 있는 VM ${c.n}대(기준 넘김 ${c.over}대) · ${gbText(c.gb.gb)}${c.unread ? ` · 지금 값을 못 읽은 vCenter ${c.unread}곳` : ''} — 누르면 이 법인만 봅니다`}>
            <span className="cn"><span>{c.name}</span><em className={c.over ? '' : 'none'}>{c.over ? `넘김 ${c.over}` : c.blind ? '못 읽음' : '넘김 없음'}</em></span>
            <span className="tx a">{c.blind ? '—' : <>{c.n}대 · {gbText(c.gb.gb)}{c.over ? ` · 정리하면 ${gbText(c.overGb.gb)}` : ''}</>}</span>
            <span className="snp-gbar" style={{ background: bandGradient(c.items) }} aria-hidden="true" />
            {cardSpark.has(c.id) && <Spark values={cardSpark.get(c.id).values} marks={cardSpark.get(c.id).marks} label={`${c.name} 스냅샷 크기 ${GONE_FIXED_DAYS}일 추이`} />}
            <span className="tx f">{corpFootText(c, clearedCorp ? (clearedCorp.get(c.id) || { n: 0, more: !!hist?.goneMore }) : null).split(' · ').map((seg, j) => <React.Fragment key={j}>{j ? ' · ' : ''}<span className="seg">{seg}</span></React.Fragment>)}</span>
          </button>
        ))}
      </div>

      <div className="snp-two">
        <section className="snp-panel" aria-label="나이와 크기">
          <div className="snp-ph"><h3>어느 것부터 볼까</h3><span className="hint">가로 = 가장 오래된 스냅샷이 지난 일수 · 세로 = 그 VM 의 스냅샷 크기(둘 다 로그 눈금) · 점을 누르면 아래 표에서 펼쳐집니다</span></div>
          <div className="snp-plot" role="group" aria-label="지난 일수와 크기 그림">
            {[[1, '1일', 0, ''], [(th.adviseHours ?? 72) / 24, `${th.adviseHours ?? 72}시간(권고)`, 1, ' adv'], [numOrNull(th.snapAgeDays), `${th.snapAgeDays}일(사내)`, 1, ''], [30, '30일', 0, ''], [90, '90일', 0, ''], [365, '1년', 0, ''], [1000, '1,000일', 0, ' far']]
              .filter(([n]) => n != null).map(([n, label, hl, cls]) => (
                <React.Fragment key={`x${label}`}>
                  <span className={`snp-xg${hl ? ' th' : ''}`} style={{ left: `${logPos(n)}%` }} />
                  <span className={`snp-xt${hl ? ' th' : ''}${cls}`} style={{ left: `${logPos(n)}%` }}>{label}</span>
                </React.Fragment>
              ))}
            {[[1, '1 GB'], [10, '10 GB'], [100, '100 GB'], [1000, '1,000 GB']].map(([n, label]) => (
              <React.Fragment key={`y${label}`}>
                <span className="snp-yg" style={{ bottom: `${logPos(n)}%` }} />
                <span className={`snp-yt${n === numOrNull(th.snapSizeGB) ? ' th' : ''}`} style={{ bottom: `${logPos(n)}%` }}>{label}</span>
              </React.Fragment>
            ))}
            {numOrNull(th.snapAgeDays) != null && numOrNull(th.snapSizeGB) != null && (
              <div className="snp-zone" style={{ left: `${logPos(th.snapAgeDays)}%`, bottom: `${logPos(th.snapSizeGB)}%` }}><span>먼저 볼 것 — 기준을 넘겼고 큰 스냅샷</span></div>
            )}
            {plotted.map((x) => {
              const k = keyOf(x); const tip = `${x.name} · ${x.corpName} — ${daysText(x.days)} · ${gbText(x.snapGB)} · 스냅샷 ${x.snapshotCount}개${x.skip ? ` · ${SKIP_TEXT[x.skip]}(판정 안 함)` : ''}`;
              return (
                <button key={k} type="button" className={`snp-dot${x.judged === false ? ' ex' : ''}${open === k ? ' sel' : ''}${inShown.has(k) ? '' : ' dim'}`}
                  style={{ left: `${logPos(x.days)}%`, bottom: `${logPos(x.snapGB)}%`, background: x.judged === false ? 'transparent' : BAND_COLOR[x.band] }}
                  title={tip} aria-label={tip}
                  onClick={() => { if (!inShown.has(k)) { setView('all'); setBand(''); setQ(''); setClosed({}); } setOpen(open === k ? '' : k); }} />
              );
            })}
          </div>
          <div className="snp-lgd" role="group" aria-label="나이 구간(누르면 그 구간만)">
            {BANDS.map((b) => ({ b, n: scoped.filter((x) => x.band === b).length })).filter((o) => o.n || band === o.b).map(({ b, n }) => (
              <button key={b} type="button" className={`snp-lg${band === b ? ' on' : ''}`} aria-pressed={band === b} onClick={() => { setBand(band === b ? '' : b); setOpen(''); }}>
                <i style={{ background: BAND_COLOR[b] }} />{labels[b]} <b>{n}</b>
              </button>
            ))}
            {offPlot > 0 && <span>그림에 없는 VM {offPlot}대 — 생성일 또는 크기를 못 읽었습니다(표에는 있습니다)</span>}
          </div>
        </section>

        <section className="snp-panel" aria-label="추이와 신호">
          {status?.available && (
            <>
              <div className="snp-ph"><h3>추이</h3><span className="hint">{corp ? `${corpName} 법인` : '고른 범위'} · 스냅샷 이력에서 읽습니다{tp === 'all' && status?.started ? ` · 기록 시작 ${status.started}부터${tDays != null ? ` ${tDays.toLocaleString('en-US')}일` : ''}` : ''}</span></div>
              <div className="snp-flt">
                <span className="snp-seg" role="group" aria-label="무엇을 볼지">{TREND_METRICS.map(([k, label]) => <button key={k} type="button" className={tm === k ? 'on' : ''} aria-pressed={tm === k} onClick={() => setTm(k)}>{label}</button>)}</span>
                <span className="snp-seg" role="group" aria-label="기간">{TREND_PERIODS.map(([d, label]) => <button key={d} type="button" className={tp === d ? 'on' : ''} aria-pressed={tp === d} onClick={() => setTp(d)}>{label}</button>)}</span>
              </div>
              <Spark cls="w" values={trend.values} marks={trend.excludedIdx} label={`${TREND_METRICS.find((m) => m[0] === tm)[1]} ${tLabel}${tDays != null && typeof tp !== 'number' ? `(${tDays}일)` : ''} 추이`} />
              {/* 147회차(143 결정 D1): 뺀 사유는 그 날들에 실제로 있던 것만(점검중 · 비활성 · REST 수집 — snapText.excludedWhyText) · 뺀 날은 그림 아래 띠 */}
              {/* 149회차: 설명 두 줄은 snapText.trendCaption 하나(처음 · 마지막이 일부를 뺀 합이면 그 값에 · 합이 없는 날의 사유를 빠짐없이) */}
              <div className="snp-tcap"><span>{tCap[0]}</span><span>{tCap[1]}</span></div>
            </>
          )}
          <div className="snp-ph"><h3>신호</h3><span className="hint">누르면 그 신호가 있는 VM 만 봅니다</span></div>
          <div>
            {sigDefs.map(([k, label, hint, color]) => {
              const n = scoped.filter((x) => !x.stale && matchKey(x, k, change)).length;
              return (
                <button key={k} type="button" className={`snp-sg${view === k ? ' on' : ''}`} aria-pressed={view === k} onClick={() => { setView(view === k ? 'all' : k); setOpen(''); }}>
                  <span className="l">{label}<small>{hint}</small></span><span className="n" style={{ color: n ? color : '#64748b' }}>{n}</span>
                </button>
              );
            })}
          </div>
          <div className="snp-note">스냅샷은 없는데 델타 파일만 남은 VM(유령 스냅샷 후보) <b>{(data?.ghost ?? 0).toLocaleString('en-US')}대</b>{canHyg ? <> — <a href="#/tools/vm-hygiene">‘VM 구성 점검’ 에서 →</a></> : ''}</div>
        </section>
      </div>

      <section className="snp-panel" aria-label="스냅샷이 있는 VM">
        <div className="snp-ph"><h3>{tab === 'gone' ? '정리된 스냅샷' : tab === 'hold' ? '보류한 VM' : '스냅샷이 있는 VM'}</h3>
          <span className="hint">{tab === 'gone' ? '스냅샷 이력이 ‘어제는 있었는데 오늘은 없는 스냅샷’ 을 찾아 적은 목록입니다'
            : tab === 'hold' ? '보류한 VM 은 기한까지 정책 판정에서 뺍니다 — 여기서 한눈에 보고 풀 수 있습니다(VM 이 사라진 보류 포함)'
              : '제목을 누르면 정렬 · VM 이름을 누르면 스냅샷 줄기와 이력이 펼쳐집니다 · 왼쪽 칸으로 골라 정리 요청을 만듭니다'}</span>
          {(status?.available || holds) && (
            <span className="rt snp-seg snp-tabs" role="group" aria-label="지금 있는 것 · 정리된 것 · 보류">
              <button type="button" className={tab === 'now' ? 'on' : ''} aria-pressed={tab === 'now'} onClick={() => setTab('now')}>지금 있는 것 {scoped.length}</button>
              {status?.available && <button type="button" className={tab === 'gone' ? 'on' : ''} aria-pressed={tab === 'gone'} onClick={() => setTab('gone')}>정리된 것 · {GONE_FIXED_DAYS}일 {gRows.length}{hist?.goneMore ? '+' : ''}</button>}
              {holds && <button type="button" className={tab === 'hold' ? 'on' : ''} aria-pressed={tab === 'hold'} onClick={() => setTab('hold')}>보류 {holds.ok ? holdShown.length : '—'}</button>}
            </span>
          )}
        </div>
        {/* 표에 안 보이는 VM 의 보류 결과(찾기 · 빠른 보기 · 법인 고르기 · 묶음 접기 · 다른 탭 — r3770d D2) — 보류 탭은 목록 위에 따로 보인다 */}
        {offNotes.length > 0 && (
          <div className="snp-hnotes" role="group" aria-label="표에 보이지 않는 VM 의 보류 결과">
            {offNotes.map((n) => <HoldNote key={n.key} text={n.text} label={n.label} onClear={() => holdNote(n.key, null)} />)}
          </div>
        )}
        {tab === 'gone' ? <GoneList rows={gRows} sum={gSum} more={!!hist?.goneMore} ageDays={numOrNull(th.snapAgeDays)} tp={GONE_FIXED_DAYS} creators={creators} />
          : tab === 'hold' ? (holds?.ok
            ? <HoldList rows={holdShown} isAdmin={isAdmin} unreadable={!!holds.unreadable} daysMax={numOrNull(holds.daysMax) ?? 90} max={numOrNull(holds.max)} total={numOrNull(holds.total)}
              ExtendForm={HoldForm} notes={holdNotes} onNote={holdNote} busy={holdBusy} onRun={runHold} resync={resync} onChanged={(m) => { flash(m); setTick((t) => t + 1); }} />
            : <div className="snp-note warn">보류 목록을 받지 못했습니다{holds?.error ? `(${holds.error})` : ''} — ‘다시 받기’ 로 다시 시도해 주세요.</div>) : <>
        <div className="snp-flt">
          <span className="lb">빠른 보기</span>
          {VIEWS.map(([k, label]) => (
            <button key={k} type="button" className={`snp-chip${view === k ? ' on' : ''}`} aria-pressed={view === k} onClick={() => { setView(k); setOpen(''); }}>
              {label}<b>{scoped.filter((x) => matchKey(x, k, change)).length}</b>
            </button>
          ))}
          <input className="snp-find" type="search" aria-label={`VM · 법인 · 클러스터 · 호스트 · 스냅샷 이름${canWho ? ' · 만든 계정' : ''}으로 찾기`} placeholder={`VM · 법인 · 클러스터 · 스냅샷 이름${canWho ? ' · 만든 계정' : ''}`} value={q} onChange={(e) => { setQ(e.target.value); setOpen(''); }} />
        </div>
        <div className="snp-flt">
          <span className="lb">묶어 보기</span>
          <span className="snp-seg" role="group" aria-label="묶어 보기">
            {GROUPS.filter(([k]) => k !== 'who' || canWho).map(([k, label]) => (
              <button key={k} type="button" className={group === k ? 'on' : ''} aria-pressed={group === k} onClick={() => { setGroup(k); setClosed({}); if (req.startsWith('g:')) setReq(''); }}>{label}</button>
            ))}
          </span>
          {group === 'who' && creators?.ok && <span className="muted snp-note">{creatorExcludeNote(creators)}</span>}
          {pills.length > 0 && <span className="lb">지금 건 조건</span>}
          {pills.map((p) => <button key={p.k} type="button" className="snp-pill" onClick={p.clear} title="이 조건 풀기">{p.label} ✕</button>)}
        </div>
        {selItems.length > 0 && (
          <>
            <div className="snp-selbar" aria-live="polite">
              <span>고른 VM {selItems.length}대 · 스냅샷 {selItems.reduce((a, x) => a + (numOrNull(x.snapshotCount) ?? 0), 0)}개 · 정리하면 약 {gbText(gbSum(selItems).gb)}{gbSum(selItems).unknown ? `(크기 못 읽음 ${gbSum(selItems).unknown}대 제외)` : ''}</span>
              <button type="button" className="snp-btn sm" onClick={() => setReq(req === 'sel' ? '' : 'sel')}>{req === 'sel' ? '정리 요청 닫기' : '정리 요청 보기'}</button>
              {canCsv() && <button type="button" className="snp-btn sm" onClick={() => exportCsv(selItems)}>고른 것만 CSV</button>}
              <button type="button" className="snp-btn sm" onClick={() => { setSel({}); if (req === 'sel') setReq(''); }}>선택 풀기</button>
            </div>
            {req === 'sel' && <ReqBox text={requestText('고른 VM', selItems, th, { onlyOver: false, whoOf })} onCopied={flash} />}
          </>
        )}
        <STable className="snp-tbl" minWidth={1100}>
          <thead>
            <tr>
              <th className="nos"><button type="button" className={`snp-ck${allOn ? ' on' : ''}`} aria-pressed={allOn} aria-label="보이는 VM 모두 고르기"
                onClick={() => setSel((s) => { const n = { ...s }; for (const x of shown) { if (allOn) delete n[keyOf(x)]; else n[keyOf(x)] = true; } return n; })}>{allOn ? '✓' : ''}</button></th>
              {head('name', 'VM', 'asc')}
              {head('oldest', '가장 오래된 스냅샷', 'asc')}
              {head('days', '지난 일수', 'desc')}
              {head('count', '개수', 'desc', 'r')}
              {head('gb', '크기', 'desc')}
              {ago7 && head('chg', '7일 변화', 'desc')}
              {head('power', '전원', 'desc')}
              {head('sig', '신호', 'desc')}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const isClosed = !!closed[g.key];
              const rows = [];
              if (group !== 'none') {
                const o = g.items.filter((x) => x.sig?.age === true); const gs = gbSum(g.items); const reqOn = req === `g:${g.key}`;
                rows.push(
                  <tr key={`g:${g.key}`} className="grp"><td colSpan={cols}>
                    <button type="button" className="snp-gt" aria-expanded={!isClosed} onClick={() => setClosed((c) => ({ ...c, [g.key]: !isClosed }))}>
                      <i className="snp-cv">{isClosed ? '▸' : '▾'}</i><b>{g.label}</b>
                      <span>{g.items.length}대 · 기준 넘김 {o.length}대 · {gbText(gs.gb)}{o.length ? ` · 정리하면 약 ${gbText(gbSum(o).gb)}` : ''}</span>
                    </button>
                    <span className="snp-grow-bar" style={{ background: bandGradient(g.items) }} aria-hidden="true" />
                    {o.length > 0 && <button type="button" className="snp-btn sm" onClick={() => setReq(reqOn ? '' : `g:${g.key}`)}>{reqOn ? '정리 요청 닫기' : '정리 요청 보기'}</button>}
                  </td></tr>,
                );
                if (reqOn) rows.push(<tr key={`r:${g.key}`} className="foot"><td colSpan={cols}><ReqBox text={requestText(g.label, g.items, th, { whoOf })} onCopied={flash} /></td></tr>);
                if (isClosed) return rows;
              }
              for (const x of g.items) {
                const k = keyOf(x); const isOpen = open === k; const s = x.sig || {}; const chg = change.get(changeKey(x));
                const notes = [];
                if (numOrNull(x.days) == null) notes.push('생성일 못 읽음');
                if (numOrNull(x.snapGB) == null) notes.push('크기 못 읽음');
                if (x.stale) notes.push('값이 낡음');
                rows.push(
                  <tr key={k} className={`vm${isOpen ? ' open' : ''}`}>
                    <td><button type="button" className={`snp-ck${sel[k] ? ' on' : ''}`} aria-pressed={!!sel[k]} aria-label={`${x.name} 고르기`} onClick={() => toggleSel(x)}>{sel[k] ? '✓' : ''}</button></td>
                    <td data-sort={x.name}>
                      {/* 보류 결과 표시는 VM 이름 칸에(r3770e N7 — 맨 오른쪽 신호 칸은 표가 가로로 밀리는 폭(400 · 1280 상자)에서 화면 밖이었다) */}
                      <button type="button" className="snp-vm" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? '' : k)} title={`${x.name} — 누르면 스냅샷 ${x.snapshotCount}개가 펼쳐집니다`}>
                      <b><i className="snp-cv">{isOpen ? '▾' : '▸'}</i>{x.name}</b><span className="snp-sub">{group === 'corp' ? '' : `${x.corpName} · `}{x.cluster || '클러스터 없음'} · {x.host || '호스트 모름'}</span></button>
                      {/* r3770f F5: title 만으로는 터치 · 화면 읽기에 사유가 안 갔다 — 누르면 줄을 펼쳐(사유가 창 아래에 보인다) · 이름에 사유를 싣는다 */}
                      {/* r3770g G4: 펼친 줄은 사유가 창 아래에 보이므로 그리지 않는다 · 사유는 title(설명)로 한 번만 — 이름에 다시 실으면 화면 읽기가 두 번 읽었다 */}
                      {holdNotes[k] && !isOpen && <button type="button" className={`snp-tg ${holdChipCls(holdNotes[k])} snp-hfail`} title={holdNotes[k].text} aria-label={`${holdChip(holdNotes[k])}(누르면 줄을 펼쳐 사유를 봅니다)`}
                        onClick={() => setOpen(k)}>{holdChip(holdNotes[k])}</button>}</td>
                    <td><span className="snp-sub" style={{ color: 'var(--text)', fontSize: 12.5 }}>{x.oldestName || '—'}</span>
                      <span className="snp-sub">{numOrNull(x.oldestTs) != null ? `${dateText(x.oldestTs)} 만듦` : '생성일 못 읽음'}{x.oldestDesc ? ` · ${x.oldestDesc}` : ' · 설명 없음'}</span>
                      {/* 161회차(Chromium 판독): 이 줄은 접는다 — 한 줄 말줄임(.snp-sub)이면 153회차가 붙인 ‘ · 일부만 읽음’ 이 ‘ · 일…’ 로, 긴 사유(…모름(비활성 · 점검중))가 중간에서 잘렸다 */}
                      {creators?.ok && <span className="snp-sub wrap" title="이 VM 에 최근 31일 안에 스냅샷을 만든 계정(백업 도구 계정 제외) — 가장 오래된 스냅샷을 만든 계정이 아닐 수 있습니다">
                        {creatorText(creators, x)}</span>}</td>
                    <td><span className="snp-bar"><span className="snp-track"><i style={{ width: `${w(x.days, maxD)}%`, background: BAND_COLOR[x.band] }} /></span><b style={{ color: BAND_FG[x.band] }}>{daysText(x.days)}</b></span></td>
                    <td className="r snp-mono" style={{ color: s.count ? '#fdba74' : undefined }}>{x.snapshotCount}</td>
                    <td><span className="snp-bar"><span className="snp-track"><i style={{ width: `${w(x.snapGB, maxG)}%`, background: '#3b82f6' }} /></span><b>{gbText(x.snapGB)}</b></span></td>
                    {ago7 && <td className="snp-mono" title={chg ? (chg.kind === 'new' ? '지난 7일 안에 스냅샷이 생긴 VM' : chg.gb == null ? '크기를 못 읽어 변화를 셀 수 없습니다' : `지난 7일 사이 ${gbText(chg.gb)}`) : '7일 전 그 vCenter 의 기록이 없어 모릅니다'}
                      style={{ color: chg?.kind === 'grew' && chg.gb >= GROW_GB ? '#fca5a5' : chg?.kind === 'new' ? '#93c5fd' : undefined }}>
                      {!chg ? '—' : chg.kind === 'new' ? '새로' : chg.gb == null ? '—' : chg.kind === 'same' ? '그대로' : `${chg.gb > 0 ? '+' : '−'}${gbText(Math.abs(chg.gb))}`}</td>}
                    <td><em className={`snp-pw${x.powerState === 'POWERED_ON' ? ' on' : ''}`}>{x.powerState === 'POWERED_ON' ? '켜짐' : '꺼짐'}</em></td>
                    <td><span className="snp-tags">
                      {s.age && <em className="snp-tg a" title="사내 기준 나이를 넘김">나이</em>}
                      {s.h72 && !s.age && <em className="snp-tg h" title="사내 기준 안이지만 VMware 권고 시간을 넘김">72시간</em>}
                      {s.count && <em className="snp-tg n" title="한 VM 에 스냅샷이 기준보다 많음">개수</em>}
                      {s.size && <em className="snp-tg g" title="크기 기준을 넘김">크기</em>}
                      {s.ds && x.ds && <em className="snp-tg r" title={`데이터스토어 ${x.ds.name} 사용률이 높음`}>DS {x.ds.pct}%</em>}
                      {s.cons && <em className="snp-tg r" title="디스크 통합 필요">통합</em>}
                      {s.backup && <em className="snp-tg p" title="백업 도구가 남긴 임시 스냅샷">백업</em>}
                      {s.mem && <em className="snp-tg p" title="메모리까지 담은 스냅샷이 있음">메모리</em>}
                      {chg?.kind === 'grew' && chg.gb >= GROW_GB && <em className="snp-tg r" title={`지난 7일 사이 ${gbText(chg.gb)} 커짐(스냅샷 이력)`}>커짐</em>}
                      {x.skip && <em className="snp-tg x" title={x.hold ? `보류 — ${x.hold.reason}` : x.exceptedBy ? `예외 목록 ‘${x.exceptedBy}’` : undefined}>{SKIP_TEXT[x.skip]}{x.hold ? ` ~${dateText(x.hold.until).slice(5)}` : ''}</em>}
                      {notes.length > 0 && <span>{notes.join(' · ')}</span>}
                    </span></td>
                  </tr>,
                );
                if (isOpen) {
                  for (const [i, n] of (x.tree || []).entries()) {
                    rows.push(
                      <tr key={`${k}:n${i}`} className="node">
                        <td />
                        <td colSpan={2}><span className="snp-node" style={{ paddingLeft: Math.min(n.d, 6) * 16 }}><i className="br" /><b>{n.name || '(이름 없음)'}</b>
                          {n.current && <em className="snp-tg ok" style={{ marginLeft: 8 }}>지금 위치</em>}</span>
                          {n.desc && <span className="snp-sub" style={{ paddingLeft: Math.min(n.d, 6) * 16 + 18 }}>{n.desc}</span>}</td>
                        <td className="snp-mono">{n.ts ? daysText(Math.floor((Date.now() - n.ts) / 86_400_000)) : '—'}</td>
                        <td colSpan={2}>{n.ts ? `${dateText(n.ts)} 만듦` : '생성일 못 읽음'}</td>
                        <td colSpan={2}>{KIND(n)}</td>
                      </tr>,
                    );
                  }
                  const vh = vmHist[k];
                  rows.push(
                    <tr key={`${k}:h`} className="foot"><td /><td colSpan={cols - 1}><div className="snp-stick"><VmHistRow h={vh} /></div></td></tr>,
                  );
                  rows.push(
                    <tr key={`${k}:f`} className="foot"><td /><td colSpan={cols - 1}><span className="snp-foot">
                      {!x.tree && <span>스냅샷 줄기를 받지 못했습니다{x.names?.length ? ` — 이름: ${x.names.join(', ')}` : ''}.</span>}
                      {x.treeCut && <span>줄기가 길어 앞 {x.tree.length}개만 받았습니다(전체 {x.snapshotCount}개).</span>}
                      <span>{x.ds ? `데이터스토어 ${x.ds.name} — 사용 ${x.ds.pct}%${s.ds ? '(높음 — 스냅샷이 커지면 찹니다)' : ''}` : '데이터스토어 사용률을 받지 못했습니다'}</span>
                      {x.depth != null && <span>줄기 깊이 {x.depth}(권고 2~{th.adviseChain ?? 3})</span>}
                      <span className="snp-note">크기는 VM 한 대의 합계입니다 — 스냅샷 하나하나의 크기는 수집하지 않습니다.</span>
                      {x.vcenterId && x.id && <a href={vcHash(x.vcenterId, { type: 'vm', id: x.id })}>VM 상세 열기 →</a>}
                      {/* v3.77.0(결정 3): 쓰기 범위 밖 vCenter 의 VM 은 보류 단추 대신 사유(누르면 서버가 403 이던 것) — 판정 holdAction(snapText) */}
                      {holdAction(x, isAdmin) === 'locked' && <span className="snp-note">보류 — 쓰기 범위 밖이라 바꿀 수 없습니다</span>}
                      {(holdAction(x, isAdmin) === 'change' || holdAction(x, isAdmin) === 'new') && (
                        <button type="button" className="snp-btn sm" disabled={!!holdBusy || holdDataWaits(resync, k) || !!holdsBlock} title={holdsBlock || (holdDataWaits(resync, k) ? `${HOLD_RESYNC_TEXT} — 받은 뒤 다시 열어 주세요.` : holdBusy ? `${holdBusyText(holdBusy, k)} — 끝난 뒤 다시 눌러 주세요.` : undefined)} onClick={() => { holdNote(k, null); setHoldForm(holdForm?.key === k ? null : { key: k, vcenterId: x.vcenterId, vmId: x.id, days: x.hold ? 0 : 30, reason: '',
                          expect: { held: !!x.hold, at: x.hold ? numOrNull(x.hold.at) : null } }); }}>   {/* 결정 1: 연 때 본 판 */}
                          {x.hold ? '보류 바꾸기 · 풀기…' : '보류…'}</button>
                      )}
                      {/* 잠긴 이유를 보이는 글로(r3770e N6 — title 만으로는 안 보였다) · 제 창이 저장 중이면 창이 ‘저장 중…’ 을 말한다 · 글은 부모의 holdBusy 에서(r3770f F3) */}
                      {/* r3770l L1c: 보류 파일을 못 읽으면(holds.unreadable — 서버가 503 으로 거절) 이 탭에서도 단추를 잠그고 이유를 보인다(전에는 보류 탭만 읽었다) */}
                      {/*   창이 열려 있으면 창이 같은 이유를 말하므로 줄에서는 뺀다(같은 글이 위아래로 두 번 — r3770m 관찰) */}
                      {holdAction(x, isAdmin) && holdAction(x, isAdmin) !== 'locked' && (holdsBlock ? holdForm?.key !== k && <span className="snp-note warn">{holdsBlock}</span>
                        : holdDataWaits(resync, k) ? <span className="snp-note">{HOLD_RESYNC_TEXT} — 받으면 다시 열 수 있습니다</span>
                        : holdBusy && !(holdForm?.key === k && holdForm.busy) && <span className="snp-note">{holdBusyText(holdBusy, k)} — 끝나면 풀립니다</span>)}
                    </span>
                    {/* 보류 창 · 저장 결과(구조 재설계): 결과는 창이 아니라 그 VM 의 것(holdNotes) — 창 아래에, 창이 닫혀 있어도 보인다(위쪽 2.5초 안내는 표 아래 줄에서 안 보인다) */}
                    {holdForm?.key === k && <HoldForm form={holdForm} setForm={setHoldForm} held={!!x.hold} run={(key, task, meta) => runHold(key, task, { ...meta, name: x.name, where: x.vcName })}
                      locked={(!!holdBusy && !holdForm.busy) || holdDataWaits(resync, k)} lockText={holdDataWaits(resync, k) ? HOLD_RESYNC_TEXT : holdBusyText(holdBusy, k)}
                      blocked={holdBlockText({ unreadable: !!holds?.unreadable, outOfScope: holdAction(x, isAdmin) === 'locked', off: !holdAction(x, isAdmin) })} onDone={(m) => holdDone(k, m)}
                      onFail={(e, o) => holdFail(k, x, e, o)} onClose={() => holdNote(k, null)} />}
                    {holdNotes[k] && <HoldNote text={holdNotes[k].text} label={`${x.name} 안내 지우기`} className="snp-rownote" onClear={() => holdNote(k, null)} />}
                    </td></tr>,
                  );
                }
              }
              return rows;
            })}
          </tbody>
        </STable>
        {!shown.length && <div className="snp-empty">{items.length ? '이 조건에 맞는 VM 이 없습니다.' : '스냅샷이 있는 VM 이 없습니다.'}</div>}
        <div className="snp-sum"><span>{scoped.length}대 중 {shown.length}대 · 스냅샷 {shown.reduce((a, x) => a + (numOrNull(x.snapshotCount) ?? 0), 0)}개 · 크기 합 {gbText(gbSum(shown).gb)}{gbSum(shown).unknown ? ` · 크기 못 읽음 ${gbSum(shown).unknown}대는 합에 없음` : ''}</span></div>
        </>}
      </section>
    </div>
  );
}

function ReqBox({ text, onCopied }) {
  return (
    <div className="snp-req">
      <pre>{text}</pre>
      <span className="snp-flt"><button type="button" className="snp-btn sm" onClick={() => copyText(text).then((ok) => onCopied(ok ? '정리 요청 글을 복사했습니다.' : '복사하지 못했습니다 — 글을 끌어 선택해 복사해 주세요.'))}>복사</button>
        <span className="snp-note">그 법인 담당자에게 보낼 글입니다 — 포탈이 보내지는 않습니다.</span></span>
    </div>
  );
}

/** 줄 펼침 — 그 VM 의 30일 스냅샷 크기와 사건(생김 · 없어짐). 빠진 날은 선이 끊긴다. */
function VmHistRow({ h }) {
  if (!h || h.loading) return <span className="snp-note">스냅샷 이력을 받는 중…</span>;
  if (h.error) return <span className="snp-note warn">스냅샷 이력을 받지 못했습니다({h.error}).</span>;
  if (h.available === false) return <span className="snp-note">스냅샷 이력을 쓸 수 없습니다.</span>;
  const vals = (h.series || []).map((p) => numOrNull(p.gb));
  const known = vals.filter((v) => v != null);
  const ev = [];
  for (const it of h.items || []) {
    if (numOrNull(it.createTs) != null) ev.push([it.createTs, `${dateText(it.createTs)} ‘${it.name || '(이름 없음)'}’ 만듦`]);
    else ev.push([it.firstSeen, `${dateText(it.firstSeen)} ‘${it.name || '(이름 없음)'}’ 처음 봄`]);
    if (numOrNull(it.goneAt) != null) ev.push([it.goneAt, `${dateText(it.lastSeen)}~${dateText(it.goneAt)} 사이 ‘${it.name || '(이름 없음)'}’ ${it.reason === 'vm' ? 'VM 이 없어짐' : '없어짐'}`]);
  }
  ev.sort((a, b) => a[0] - b[0]);
  return (
    <span className="snp-hist">
      <span className="hl">이력 · 30일</span>
      <Spark cls="w" values={vals} label="이 VM 의 스냅샷 크기 30일" />
      <span>{known.length ? `크기 처음 ${gbText(known[0])} → 마지막 ${gbText(known[known.length - 1])}` : '이 기간에 기록된 크기가 없습니다'}</span>
      <span className="ev">{ev.length ? ev.slice(-12).map((e) => e[1]).join(' · ') : '기록된 사건이 없습니다(기록 시작 뒤의 것만 있습니다)'}</span>
    </span>
  );
}

/** ‘정리된 것’ 탭 — 없어진 스냅샷(기간 안). 스냅샷 하나하나의 크기는 수집하지 않아 회수 크기는 말하지 않는다. */
function GoneList({ rows, sum, more, ageDays, tp, creators }) {
  return (
    <>
      <div className="snp-note">‘없어진 날’ 은 없어진 것을 처음 본 날입니다 — 실제로 지운 때는 마지막으로 본 날과 그 사이입니다(하루 1번 기록). 스냅샷 하나하나의 크기는 수집하지 않아 회수한 크기는 적지 않습니다.</div>
      <STable className="snp-tbl" minWidth={980}>
        <thead><tr><th>VM</th><th>법인</th><th>스냅샷 · 만든 계정</th><th>만든 날</th><th>없어진 날</th><th className="r">있었던 기간</th><th>표시</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.vcenterId}\n${r.vmId}\n${r.name}\n${i}`}>
              <td><b>{r.vmName || r.vmId}</b></td>
              <td>{r.corpName}</td>
              <td data-sort={r.name || ''}>{r.name || '(이름 없음)'}
                {/* v3.133.0(시안 ⑪ ‘없어진 스냅샷 · 만든 계정’): 그 VM 에 최근 31일 안 스냅샷을 만든 계정(VM 단위 — 그 스냅샷을 만든 계정이 아닐 수 있다) */}
                {creators?.ok && <span className="snp-sub wrap" title="이 VM 에 최근 31일 안에 스냅샷을 만든 계정(백업 도구 계정 제외) — 이 스냅샷을 만든 계정이 아닐 수 있습니다">
                  {goneWhoText(creators, r)}</span>}</td>
              <td data-sort={numOrNull(r.createTs) ?? ''}>{numOrNull(r.createTs) != null ? dateText(r.createTs) : <span className="snp-note">모름(처음 본 날 {dateText(r.firstSeen)})</span>}</td>
              <td data-sort={r.goneAt}>{dateText(r.lastSeen)} ~ {dateText(r.goneAt)}</td>
              <td className="r snp-mono" data-sort={r.lived ?? ''}>{r.lived == null ? '—' : `${r.lived.toLocaleString('en-US')}일${r.fromCreate ? '' : ' 이상'}`}</td>
              <td><span className="snp-tags">
                {r.reason === 'vm' ? <em className="snp-tg x">VM 이 없어짐</em>
                  : r.inTime == null ? null : r.inTime ? <em className="snp-tg ok">기준 안에 정리</em> : <em className="snp-tg a">기준을 넘겨 정리</em>}
              </span></td>
            </tr>
          ))}
        </tbody>
      </STable>
      {!rows.length && <div className="snp-empty">지난 {tp}일에 없어진 스냅샷이 없습니다(기록 시작 뒤의 것만 셉니다).</div>}
      <div className="snp-sum"><span>
        {sum.n ? `정리 ${sum.n}개 · 평균 ${sum.avgLived ?? '—'}일 만에 정리${sum.inTimePct != null && ageDays != null ? ` · 기준(${ageDays}일) 안에 정리한 비율 ${sum.inTimePct}%` : ''}` : '정리 0개'}
        {sum.vm ? ` · VM 이 없어져 함께 사라진 스냅샷 ${sum.vm}개(정리 실적에 넣지 않음)` : ''}
        {more ? ' · 목록이 길어 앞부분만 보입니다' : ''}
      </span></div>
    </>
  );
}

/** 만든 계정 칸 글자 — 계정 이름은 관리자 판본만(그 밖에는 ‘숨김’), 위임 법인은 모름. */
/** ‘정리된 것’ 줄의 만든 계정 — VM 이 없어진 줄은 인벤토리에 그 VM 이 없어 이름으로 잇지 못한다(‘31일 안 기록 없음’ 으로 단정하지 않는다). */
export function goneWhoText(c, r) {
  if (r.reason === 'vm') return '만든 계정 — VM 이 없어져 모름';
  return creatorText(c, { vcenterId: r.vcenterId, id: r.vmId });
}

export function creatorText(c, x) {
  const st = c.vcenters?.[x.vcenterId];
  const some = CREATOR_SOME.has(st);
  if (st && CREATOR_NOTE[st] && !some) return `만든 계정 — ${CREATOR_NOTE[st]}`;
  const hit = c.byVm?.[`${x.vcenterId}\n${x.id}`];
  if (!hit) return some ? `만든 계정 — ${CREATOR_NOTE[st]}` : '만든 계정 — 31일 안 기록 없음';
  return `최근 만든 계정 ${hit.user || '(관리자만 볼 수 있습니다)'} · ${dateText(hit.ts)}${some ? ' · 일부만 읽음' : ''}`;
}

/**
 * 보류 저장 요청 → 성공 안내 글(156회차). 결과 판정은 snapText.holdWrite(상태 기반 — 재반증 r3770j 구조 재설계):
 *   156회차는 putJson 이 400 · 409 본문을 돌려줘 거절을 ‘N일 보류했습니다’ 라 했고(changeResult.requireChanged 로 막았다), r3770j J4 는 그 길이
 *   JSON 이 아닌 400 · 409(앞단)를 {} 로 받아 여전히 ‘성공’ 으로 읽는 것을 찾았다. 이제 상태를 버리지 않는 sendJsonStatus 로 보내고 2xx + { ok:true } 만 성공이다.
 */
export function saveHold(form, send = sendJsonStatus) {
  // v3.77.0(결정 1): 창을 열 때 본 보류의 판(expect — { held, at })을 함께 보낸다 — 그 사이 다른 관리자가 바꿨으면 서버가 409(사유를 결과 표에 보인다)
  //   성공 모양 = { ok:true, hold }(hold 는 풀기면 null — r3770k K1: 다른 라우트의 { ok:true } 를 성공으로 읽지 않게)
  return holdWrite(() => send('/tools/snapshots/holds', 'PUT', { vcenterId: form.vcenterId, vmId: form.vmId, days: Number(form.days), reason: form.reason, ...(form.expect ? { expect: form.expect } : {}) }), (d) => Object.hasOwn(d, 'hold'))
    .then(() => (Number(form.days) ? `${form.days}일 보류했습니다 — 그동안 이 VM 의 스냅샷은 판정하지 않습니다(카드 · VM 구성 점검 · 알림 포함).` : '보류를 풀었습니다.'));
}

/**
 * v3.30.4: ‘만든 계정’ 에서 뺀 백업 계정 안내. Veeam 계정은 언제나 빼고, 다른 백업 제품(Bareos · Rubrik · Commvault 등) 계정은
 * 관리자가 ‘VM 구성 점검’ 설정에 적은 것만 뺀다 — 포탈이 그 계정을 알 길이 없다. 숫자는 서버가 준 값(listed · excludeCount)만.
 */
export function creatorExcludeNote(c) {
  const n = Number.isFinite(c?.excludeCount) ? c.excludeCount : 0;
  const hit = Number.isFinite(c?.listed) ? c.listed : 0;
  if (!n) return 'Veeam 계정은 뺐습니다 · 다른 백업 제품 계정은 ‘VM 구성 점검’ 설정의 ‘만든 계정에서 뺄 백업 계정’ 에 적으면 뺍니다';
  return `Veeam 계정과 적어 둔 백업 계정 ${n}개를 뺐습니다(이벤트 ${hit.toLocaleString()}건)`;
}

/** 보류(관리자) — 기한 1~90일 · 사유 필수 · 0 일 = 풀기. 판정은 서버 hygieneFindings 하나라 카드 · VM 구성 점검 · 알림에도 같이 빠진다. */
export function HoldForm({ form, setForm, held, run, locked = false, lockText = '', blocked = '', onDone, onFail, onClose }) {
  const save = () => {
    // r3770g G6: 저장 중인 판의 저장은 다시 부르지 않는다(Enter 제출 등 단추 밖 입구가 생겨도) ·
    //   r3770l L1: 다시 받은 목록이 이 보류를 바꿀 수 없다고 하면(blocked — snapText.holdBlockText) 보내지 않는다(같은 거절 · 다시 받기를 되풀이했다)
    if (locked || blocked || form.busy) return;
    setForm({ ...form, busy: true, error: '' });
    // 반증 r3770: 판이 바뀌었으면(409 hold-changed) 부르는 쪽이 창을 닫고 다시 받는다 — 열어 둔 창은 연 때 본 판(expect)을 들고 있어 저장할 때마다 409 였다.
    //   실패 사유는 창이 아니라 부르는 쪽의 결과 표(VM 키마다 — snapText.holdNotesSet)로: 창은 안 보이거나 버려질 수 있다(r3770b · c — 구조 재설계).
    //   onFail 이 없으면 이 창이 아직 열려 있을 때만 창 안에.
    //   run(부르는 쪽의 runHold)이 있으면 화면에 하나씩 — 진행 중인 다른 보류 요청이 있으면 거절(onFail).
    (run ? run(form.key, () => saveHold(form), { owner: form, release: Number(form.days) === 0 }) : saveHold(form)).then(onDone).catch((e) => {
      // 겹친 요청(같은 틱 두 번 누름 — runHold 가 보내지 않음)은 결과가 아니다 — 앞 요청이 이 창을 마무리한다 · 저장 중 표시만 되돌린다(앞 요청이 다른 창 것이면 잠김으로 보인다)
      //   (r3770e N1: 진행 중인 요청이 이 창 것이면 건드리지 않는다 — 저장 중 표시를 되돌리면 첫 요청이 도는 동안 닫기 · 입력이 열렸다.
      //    ‘이 창 것’ = 같은 판의 창(form 객체 — 두 번 누름은 같은 판에서 나온다). 키로 가리면 같은 VM 의 다른 창이 도는 동안 이 창이 ‘저장 중’ 으로 남았다 — r3770f F4)
      if (e?.body?.code === 'hold-busy') { if (e.body.owner !== form) setForm(sameHoldForm(form.key, (g) => ({ ...g, busy: false }))); return; }
      // 결과 판정(다시 받기 · 창 닫기 · 글)은 부르는 쪽이 snapText.holdFailNote 로 — 0일(풀기)이면 ‘풀기’ 로 말한다(r3770j J2)
      if (onFail) onFail(e, { release: Number(form.days) === 0 });
      else setForm(sameHoldForm(form.key, { ...form, busy: false, error: e.message }));
    });
  };
  return (
    <div className="snp-hold" role="group" aria-label="스냅샷 보류">
      <label>기간 <Select sort={false} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} disabled={form.busy}>
        {held && <option value={0}>보류 풀기</option>}
        {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{d}일</option>)}
      </Select></label>
      {Number(form.days) > 0 && <label className="grow">사유 <input type="text" maxLength={200} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="예: DB 이관 끝날 때까지(11월 말)" disabled={form.busy} /></label>}
      <button type="button" className="snp-btn sm" onClick={save} disabled={form.busy || locked || !!blocked || (Number(form.days) > 0 && !form.reason.trim())}
        title={blocked && !form.busy ? blocked : locked ? `${lockText || '다른 보류 요청을 처리하는 중입니다'} — 끝난 뒤 다시 눌러 주세요.` : undefined}>{form.busy ? (Number(form.days) ? '저장 중…' : '푸는 중…') : Number(form.days) ? '보류' : '풀기'}</button>
      <button type="button" className="snp-btn sm" onClick={() => { setForm(null); onClose?.(); }} disabled={form.busy}>닫기</button>
      {/* r3770l L1: 잠긴 이유를 보이는 글로(title 만으로는 안 보인다 — r3770e N6) · 적던 사유는 그대로 둔다 */}
      {blocked && !form.busy ? <span className="snp-note warn" role="status">{blocked} — 적던 내용은 그대로 둡니다.</span>
        : <span className="snp-note">관리자만 · 기한이 지나면 자동으로 다시 판정합니다 · 감사 기록에 남습니다.</span>}
      {form.error && <span className="snp-note warn">저장하지 못했습니다 — {form.error}</span>}
    </div>
  );
}
