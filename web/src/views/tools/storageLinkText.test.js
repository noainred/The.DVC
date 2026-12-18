/**
 * v3.90.0 — 스토리지 현황 · 관제 콘솔 연결 판정(storageLinkText.linkViewOf 하나) 회귀.
 * 사용자 신고(2026-12-15): "‘스토리지 현황’ 메뉴에서는 아이실론이 1일전에 끊겨도 ‘정상’ 이라고 나온다".
 */
import { describe, test, expect } from 'vitest';
import { linkViewOf, linkSubText, linkTitle, linkSummary, namesText, EDGE_QUIET_REASONS } from './storageLinkText.js';
import { faultJudgeOpts } from './storageFaultText.js';
import { storageRows } from '../../console/consoleData.js';
import { REASON_TEXT } from './svcStatusText.js';
import { sortValue } from './storageColumns.js';

// 기준 시각: 실제 시각에서 정시로 떨어뜨린 뒤 30분 뺀다(docs/rules/common.md — Date.now() 직접 · 고정 epoch 둘 다 깨진다).
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 30 * 60_000;
const MIN = 60_000; const DAY = 86_400_000;
const RESP = { poller: { intervalMs: 10 * MIN }, pollMsByAgent: { '': 10 * MIN, 'edge-pl': 10 * MIN }, edgeIntervals: { push: { ms: 5 * MIN } } };
const FJO = faultJudgeOpts(RESP, NOW);
const row = (o = {}) => ({ id: 'isi', name: 'PL-PSCALE-01', type: 'isilon', agent: 'edge-pl', enabled: true,
  snap: { ok: true, collectedAt: NOW - 3 * MIN, ...(o.snap || {}) }, link: o.link === undefined ? { state: 'ok', byEdge: true, by: 'edge-pl' } : o.link, ...(o.extra || {}) });

describe('linkViewOf — 판정', () => {
  test('★ 사용자 신고: 하루 전 성공 · 엣지 보고 끊김(못 잼 edge-silent) → 끊김(엣지)', () => {
    const r = row({ snap: { collectedAt: NOW - DAY, staleMs: DAY }, link: { state: 'unknown', reason: 'edge-silent', byEdge: true, by: 'edge-pl' } });
    const lv = linkViewOf(r, FJO);
    expect(lv.kind).toBe('cut'); expect(lv.why).toBe('edge'); expect(lv.since).toBe(NOW - DAY);
  });
  test('★ 서비스 상태 끊김이면 수집이 최근이어도 끊김(장비) — 끊긴 뒤로 수집 성공이 없으면 연결이 끊긴 것이 사실', () => {
    const lv = linkViewOf(row({ link: { state: 'down', since: NOW - 2 * MIN, byEdge: true } }), FJO);   // 수집 3분 전 · 끊김 2분 전
    expect(lv).toMatchObject({ kind: 'cut', why: 'device', since: NOW - 2 * MIN });
    const old = linkViewOf(row({ snap: { collectedAt: NOW - 10 * 3_600_000 }, link: { state: 'down', since: NOW - 9 * 3_600_000 } }), FJO);
    expect(old).toMatchObject({ kind: 'cut', why: 'device' });
  });
  test('수집 실패(ok:false) + 연결 끊김 → 끊김(원인이 연결)', () => {
    expect(linkViewOf(row({ snap: { ok: false }, link: { state: 'down', since: NOW } }), FJO).kind).toBe('cut');
  });
  test('연결 정상 + 수집 최근 → up · 연결 정상 + 수집 낡음 → 수집 멈춤(끊김이라 부르지 않는다)', () => {
    expect(linkViewOf(row(), FJO).kind).toBe('up');
    const lv = linkViewOf(row({ snap: { collectedAt: NOW - DAY } }), FJO);
    expect(lv.kind).toBe('stalled'); expect(lv.why).toBe('');
  });
  test('못 잼만으로는 끊김이 아니다 — 수집 결과가 최근이면 none(옛 엣지 · 측정 DB 못 읽음일 수 있다)', () => {
    expect(linkViewOf(row({ link: { state: 'unknown', reason: 'edge-silent', byEdge: true } }), FJO).kind).toBe('none');
    expect(linkViewOf(row({ snap: { collectedAt: NOW - DAY }, link: { state: 'unknown', reason: 'db-unavailable', byEdge: true } }), FJO))
      .toMatchObject({ kind: 'cut', why: 'stale' });   // 엣지 사유가 아닌 못 잼 + 낡음 → 연결 판정 없이 '새 값 없음'
  });
  test('중앙이 재는 장비의 못 잼(no-data)은 엣지 끊김이 아니다', () => {
    const lv = linkViewOf(row({ extra: { agent: '' }, snap: { collectedAt: NOW - DAY }, link: { state: 'unknown', reason: 'no-data', byEdge: false } }), faultJudgeOpts(RESP, NOW));
    expect(lv.why).not.toBe('edge');
  });
  test('연결 판정이 없을 때(엣지 노드 · 꺼짐) — 수집 낡음 + 마지막 성공 → 끊김(새 값 없음) · 최근이면 none', () => {
    expect(linkViewOf(row({ link: null, snap: { collectedAt: NOW - DAY } }), FJO)).toMatchObject({ kind: 'cut', why: 'stale' });
    expect(linkViewOf(row({ link: null }), FJO).kind).toBe('none');
    expect(linkViewOf(row({ link: { state: 'off', reason: 'measure-off' }, snap: { collectedAt: NOW - DAY } }), FJO).why).toBe('stale');
  });
  test('비활성 · 수집 전 → none', () => {
    expect(linkViewOf(row({ extra: { enabled: false }, link: { state: 'down' } }), FJO).kind).toBe('none');
    expect(linkViewOf({ id: 'x', enabled: true, snap: null, link: { state: 'down' } }, FJO).kind).toBe('none');
  });
  test('주기를 모르면 낡음을 판정하지 않는다(지어내지 않는다) — 연결 판정만 쓴다', () => {
    const lv = linkViewOf(row({ link: null, snap: { collectedAt: NOW - DAY } }), faultJudgeOpts({}, NOW));
    expect(lv.kind).toBe('none');
  });
  test('EDGE_QUIET_REASONS 는 서버 사유 표에 있는 코드이고, 엣지 자체가 조용한 것뿐이다(5축 점검 #6)', () => {
    for (const k of EDGE_QUIET_REASONS) expect(Object.hasOwn(REASON_TEXT, k)).toBe(true);
    expect(EDGE_QUIET_REASONS).toEqual(['edge-silent']);
    for (const reason of ['edge-missing', 'edge-waiting', 'edge-old-version']) {
      const lv = linkViewOf(row({ snap: { collectedAt: NOW - DAY }, link: { state: 'unknown', reason, byEdge: true } }), FJO);
      expect(lv.why).not.toBe('edge');   // 엣지가 끊긴 것이 아니다 — 수집 시각으로만(새 값 없음)
      expect(lv.kind).toBe('cut'); expect(lv.why).toBe('stale');
    }
  });
  test('인증 실패 등 수집 실패 중인 장비는 결과가 낡아도 수집 멈춤이 아니다 — 상태 열의 실패가 맞는 안내(5축 점검 #3)', () => {
    const lv = linkViewOf(row({ snap: { ok: false, collectedAt: NOW - DAY, extra: { authStopped: { since: 1 } } } }), FJO);
    expect(lv.kind).toBe('none');
  });
  test('끊김 판정 뒤에 수집이 성공했으면 끊김이 아니다 — 재는 포트와 수집 포트가 다른 현장의 영구 거짓 끊김(5축 #5 · 반증 D3)', () => {
    expect(linkViewOf(row({ snap: { collectedAt: NOW - 2 * MIN }, link: { state: 'down', since: NOW - 5 * MIN } }), FJO).kind).toBe('none');
    expect(linkViewOf(row({ snap: { collectedAt: NOW - 6 * MIN }, link: { state: 'down', since: NOW - 5 * MIN } }), FJO).kind).toBe('cut');
  });
  test('상태 열 정렬 — 끊김 · 수집 멈춤은 실패 쪽(정상 사이에 섞이지 않는다 — 5축 점검 #7)', () => {
    const r = row();
    expect(sortValue('status', { ...r, _lv: { kind: 'cut' } })).toBe('0');
    expect(sortValue('status', { ...r, _lv: { kind: 'stalled' } })).toBe('0.5');
    expect(sortValue('status', { ...r, _lv: { kind: 'up' } })).toBe('3');
  });
});

describe('문구 · 집계', () => {
  test('둘째 줄 — 경과 · 이유', () => {
    const lv = { kind: 'cut', why: 'edge', since: NOW - DAY - 2 * 3_600_000 };
    expect(linkSubText(lv, NOW)).toMatch(/^끊김 .+째 · 엣지 보고 끊김$/);
    expect(linkSubText({ kind: 'stalled', since: NOW - 9 * 3_600_000 }, NOW)).toMatch(/^수집 멈춤 .+째 · 포트는 응답$/);
    expect(linkSubText({ kind: 'up' }, NOW)).toBe('');
  });
  test('설명 — 주기 · 횟수는 응답 값(숫자를 박지 않는다)', () => {
    const lv = linkViewOf(row({ link: { state: 'down', since: NOW, byEdge: true, by: 'edge-de', failKind: 'timeout' } }), FJO);
    const s = linkTitle(lv, { intervalMs: 60_000, failThreshold: 3 }, row(), NOW);
    expect(s).toContain('3회'); expect(s).toContain('타임아웃'); expect(s).toContain('엣지 edge-de');
    expect(linkTitle(lv, { intervalMs: 120_000, failThreshold: 5 }, row(), NOW)).toContain('5회');
  });
  test('집계 — 엣지 끊김은 엣지로 묶고, 끊김 · 수집 멈춤을 나눠 센다', () => {
    const rows = [
      row({ snap: { collectedAt: NOW - DAY }, link: { state: 'unknown', reason: 'edge-silent', byEdge: true, by: 'edge-pl' } }),
      { ...row({ snap: { collectedAt: NOW - DAY }, link: { state: 'unknown', reason: 'edge-silent', byEdge: true, by: 'edge-pl' } }), id: 'b', name: 'PL-PSTORE-01' },
      { ...row({ link: { state: 'down', since: NOW } }), id: 'c', name: 'DE-PSCALE-01' },
      { ...row({ snap: { collectedAt: NOW - DAY } }), id: 'd', name: 'US-1' },
      { ...row(), id: 'e', name: 'KR-1' },
    ];
    const s = linkSummary(rows, FJO);
    expect(s.cut).toBe(3); expect(s.stalled).toBe(1);
    expect(s.byEdge.get('edge-pl')).toEqual(['PL-PSCALE-01', 'PL-PSTORE-01']);
    expect(s.device).toEqual(['DE-PSCALE-01']); expect(s.stalledNames).toEqual(['US-1']);
    expect(namesText(['a', 'b', 'c', 'd', 'e', 'f'], 4)).toBe('a · b · c · d 외 2대');
  });
  test('관제 콘솔 storageRows 도 같은 판정을 싣는다(세 번째 인자 = 응답)', () => {
    const devices = [row({ snap: { collectedAt: NOW - DAY, staleMs: DAY }, link: { state: 'unknown', reason: 'edge-silent', byEdge: true } })];
    // storageRows 는 내부에서 지금 시각을 쓴다 — 하루 전 값은 어느 기준으로도 낡았다
    expect(storageRows(devices, [], RESP)[0].link).toBe('cut');
    expect(storageRows(devices, [])[0].link).toBe('none');   // 응답이 없으면 판정하지 않는다(옛 호출부 그대로)
  });
});
