/** 통신 지도 문구 회귀 — ‘기록 없음’ 을 정상으로 칠하지 않는다 · 첫 조회는 입자 없음 · null 은 0 이 아니다. */
import { describe, it, expect } from 'vitest';
import {
  STATE_LABEL, STATE_COLOR, REASON_TEXT, RES_STATE_LABEL, RES_STATE_COLOR, bytesText, spanText, headerNote, oneWayNoRecordCount, claimedOnlyOkCount, activityOf, edgeSummary, resourceSummary, LEGEND_NOTES, pullAtRow,
  rejectNameNote, pushClaimedText, pushStateLabel, PUSH_LABEL, unknownMeta, unknownFillText, displayReasons,
} from './commMapText.js';
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from '../../test/_stripComments.js';

const NOW = 1_800_000_000_000;

describe('commMapText', () => {
  it('unknown·disabled 는 초록도 빨강도 아니다 · registered 는 정상색이 아니다', () => {
    expect(STATE_COLOR.unknown).not.toBe(STATE_COLOR.ok); expect(STATE_COLOR.unknown).not.toBe(STATE_COLOR.fail);
    expect(STATE_COLOR.disabled).not.toBe(STATE_COLOR.ok);
    expect(RES_STATE_COLOR.registered).not.toBe(RES_STATE_COLOR.ok);
    expect(RES_STATE_LABEL.registered).toMatch(/등록부/);
    expect(STATE_LABEL.unknown).toBe('확인 불가');
  });
  it('사유 문구는 제목+조치이고 백틱·3단 대시가 없다', () => {
    for (const [k, v] of Object.entries(REASON_TEXT)) {
      expect(v.title, k).toBeTruthy(); expect(v.fix, k).toBeTruthy();
      expect(`${v.title}${v.fix}`).not.toMatch(/`/);
      expect((`${v.title} ${v.fix}`.match(/ — /g) || []).length).toBeLessThanOrEqual(1);
    }
    for (const n of LEGEND_NOTES) expect(n).not.toMatch(/`/);
  });
  it('spanText — 기간은 ‘N초 전’ 이 아니라 ‘N초’ · null 은 —', () => {
    expect(spanText(15_000)).toBe('15초'); expect(spanText(300_000)).toBe('5분'); expect(spanText(90_000)).toBe('1.5분'); expect(spanText(3_600_000)).toBe('1시간');
    expect(spanText(null)).toBe('—'); expect(spanText('')).toBe('—'); expect(spanText(0)).toBe('0초');
    // v3.131.1: 단위는 반올림한 뒤의 값으로 가른다(‘60초’ · ‘60.0분’ · ‘24.0시간’ 이 나오지 않는다)
    expect(spanText(59_400)).toBe('59초'); expect(spanText(59_600)).toBe('1분'); expect(spanText(61_000)).toBe('1분'); expect(spanText(300_400)).toBe('5분');
    expect(spanText(3_570_000)).toBe('59.5분'); expect(spanText(3_599_000)).toBe('1시간'); expect(spanText(5_400_000)).toBe('1.5시간'); expect(spanText(86_399_000)).toBe('24시간');
  });
  it('bytesText — null/빈 값은 — 이지 0 B 가 아니다', () => {
    expect(bytesText(null)).toBe('—'); expect(bytesText('')).toBe('—'); expect(bytesText(0)).toBe('0 B');
    expect(bytesText(1536)).toBe('1.5 KB'); expect(bytesText(3 * 1024 ** 3)).toBe('3.00 GB');
  });
  it('headerNote — 0곳 / 전부 unknown / 장애 / 정상을 구분하고 미배정을 덧붙인다', () => {
    expect(headerNote({ counts: { edges: 0 } }).text).toMatch(/등록된 수집 서버.*없습니다/);
    const allUnknown = headerNote({ at: NOW, hub: { pullIntervalMs: 60_000 }, counts: { edges: 3, byState: { unknown: 3 } } }, NOW);
    expect(allUnknown.tone).toBe('amber'); expect(allUnknown.text).toMatch(/확인 불가/); expect(allUnknown.text).toMatch(/재시작/);
    expect(allUnknown.text).toBe('엣지 3곳 전부 ‘확인 불가’ 입니다 — 중앙이 재시작한 직후면 pull 기록은 한 주기(1분) 안에 채워지고 push 기록은 각 엣지의 다음 push 에 채워집니다. 그 뒤에도 비어 있으면 등록 URL·토큰을 보세요.');
    // 화면 확인에서 재현: pull 주기가 꺼져 있으면(0) ‘한 주기(0초) 안에 채워지고’ 라고 적혔다 — 채워지지 않는다. 못 읽은 주기(null · 글자)는 0 이 아니다(‘—’ 를 주기로 적지도 않는다).
    const off = headerNote({ at: NOW, hub: { pullIntervalMs: 0 }, counts: { edges: 3, byState: { unknown: 3 } } }, NOW).text;
    expect(off).toBe('엣지 3곳 전부 ‘확인 불가’ 입니다 — 중앙의 엣지 pull 주기가 꺼져 있어 주기 수집으로는 pull 기록이 채워지지 않습니다. 중앙이 재시작한 직후면 push 기록은 각 엣지의 다음 push 에 채워집니다. 그 뒤에도 비어 있으면 등록 URL·토큰을 보세요.');
    // 반증 6차 F3: ‘pull 기록은 채워지지 않습니다’ 는 수동 수집 한 번으로 깨진다(주기가 꺼져 있어도 수동 수집 · 등록 직후의 한 번은 기록을 남긴다) — ‘주기 수집으로는’ 이라고만 말한다
    expect(off).not.toMatch('pull 기록은 채워지지 않습니다');
    // 음수 주기는 서버 조립기와 같은 경계로 꺼짐이다(조립기는 0 이하를 꺼짐으로 본다 — 화면 안에서 꺼짐 판정이 둘로 갈리지 않게)
    expect(unknownFillText(-5)).toBe(unknownFillText(0));
    for (const hub of [undefined, {}, { pullIntervalMs: null }, { pullIntervalMs: '' }, { pullIntervalMs: 'x' }, { pullIntervalMs: NaN }]) {
      const t = headerNote({ at: NOW, hub, counts: { edges: 3, byState: { unknown: 3 } } }, NOW).text;
      expect(t).toBe('엣지 3곳 전부 ‘확인 불가’ 입니다 — 중앙이 재시작한 직후면 pull 기록은 다음 pull 주기에, push 기록은 각 엣지의 다음 push 에 채워집니다. 그 뒤에도 비어 있으면 등록 URL·토큰을 보세요.');
      expect(t).not.toMatch(/한 주기\(|0초|—\)/);
    }
    expect(unknownFillText(90_000)).toMatch('한 주기(1.5분) 안에');
    expect(unknownFillText('0')).toMatch('꺼져 있어');   // 서버가 글자로 준 0 도 꺼짐이다(num 이 수로 읽는다)
    const fail = headerNote({ at: NOW, counts: { edges: 3, byState: { ok: 1, fail: 2 }, unassigned: 2 } }, NOW);
    expect(fail.tone).toBe('red'); expect(fail.text).toMatch(/\*\*장애 2곳\*\*/); expect(fail.text).toMatch(/미배정|담당 엣지를 알 수 없는 자원 2개/);
    const ok = headerNote({ at: NOW - 5000, counts: { edges: 2, byState: { ok: 2 } } }, NOW);
    expect(ok.tone).toBe('green'); expect(ok.text).toMatch(/모두 pull·push 가 정상/);
    expect(ok.text.startsWith('엣지 2곳 모두 pull·push 가 정상입니다(')).toBe(true);
  });
  it('headerNote — ‘전부 · 모두’ 는 활성 엣지만 센다: 비활성은 정상에도 장애에도 넣지 않고 따로 적는다(반증 7차 G1)', () => {
    // 재현: 비활성 1 + 확인 불가 1 이 ‘엣지 2곳 전부 확인 불가’ 였다
    const u = headerNote({ at: NOW, hub: { pullIntervalMs: 60_000 }, counts: { edges: 2, byState: { disabled: 1, unknown: 1 } } }, NOW);
    expect(u.tone).toBe('amber');
    expect(u.text.startsWith('활성 엣지 1곳(비활성 1곳 제외) 전부 ‘확인 불가’ 입니다 — ')).toBe(true);
    expect(u.text).not.toMatch(/엣지 2곳 전부/);
    // 재현: 비활성 1 + 정상 2 가 ‘엣지 3곳 모두 정상’ 이었다
    const o = headerNote({ at: NOW - 5000, counts: { edges: 3, byState: { ok: 2, disabled: 1 } } }, NOW);
    expect(o.tone).toBe('green');
    expect(o.text.startsWith('활성 엣지 2곳(비활성 1곳 제외) 모두 pull·push 가 정상입니다(')).toBe(true);
    expect(o.text).not.toMatch(/엣지 3곳 모두/);
    // 재현: **전부 비활성** 이 초록 ‘모두 pull·push 가 정상’ 이었다 — 정상이라고 말하지 않고 색도 초록이 아니다
    const d = headerNote({ at: NOW - 5000, counts: { edges: 2, byState: { ok: 0, warn: 0, fail: 0, disabled: 2, unknown: 0 } } }, NOW);
    expect(d.tone).toBe('muted');
    expect(d.text.startsWith('엣지 2곳이 모두 비활성입니다 — ')).toBe(true);
    expect(d.text).not.toMatch(/정상입니다|확인 불가/);
    expect(d.text).not.toMatch(/`/);
    // 반증 8차(살아남은 변이): 문장 전체를 고정한다(‘판정 대상이 아닙니다’ 를 뒤집어도 통과했다) · 전부 비활성이어도 미배정 꼬리는 붙는다
    expect(d.text).toBe('엣지 2곳이 모두 비활성입니다 — 등록부에서 비활성으로 둔 엣지는 이 지도의 판정 대상이 아닙니다. 수집이 필요하면 설정 › 엣지·원격 › 수집 서버(원격)에서 활성으로 바꾸세요.');
    const dTail = headerNote({ at: NOW - 5000, counts: { edges: 2, unassigned: 3, byState: { disabled: 2 } } }, NOW);
    expect(dTail.tone).toBe('muted');
    expect(dTail.text.endsWith(' 담당 엣지를 알 수 없는 자원 3개는 그래프에 붙이지 않고 아래 목록에 두었습니다.')).toBe(true);
    // 비활성이 섞여도 활성이 하나라도 정상이면 초록이다(회색은 **전부** 비활성일 때만) · 주기가 꺼진 중앙에서도 범위 글자는 같다
    expect(headerNote({ at: NOW - 5000, counts: { edges: 2, byState: { ok: 1, disabled: 1 } } }, NOW).tone).toBe('green');
    expect(headerNote({ at: NOW, hub: { pullIntervalMs: 0 }, counts: { edges: 2, byState: { disabled: 1, unknown: 1 } } }, NOW).text.startsWith('활성 엣지 1곳(비활성 1곳 제외) 전부 ‘확인 불가’ 입니다 — 중앙의 엣지 pull 주기가 꺼져 있어')).toBe(true);
    // 한 방향 기록 없음 갈래도 같은 범위 글자를 쓴다(비활성 1 은 ‘제외’ 로)
    const edges = [{ id: 'a', state: 'ok', reasons: [] }, { id: 'b', state: 'ok', reasons: ['push-none'] }, { id: 'e', state: 'disabled', reasons: ['disabled'] }];
    const w = headerNote({ at: NOW - 5000, edges, counts: { edges: 3, byState: { ok: 2, disabled: 1 } } }, NOW);
    expect(w.text.startsWith('활성 엣지 2곳(비활성 1곳 제외) — 정상 1곳 · 한 방향 기록 없음 1곳입니다(')).toBe(true);
    // 장애 · 주의가 있으면 예전대로 전체 수 + 상태별 수(비활성도 목록에 적힌다)
    expect(headerNote({ at: NOW, counts: { edges: 3, byState: { ok: 1, fail: 1, disabled: 1 } } }, NOW).text.startsWith('엣지 3곳 중 **장애 1곳** · 비활성 1곳.')).toBe(true);
    expect(headerNote({ at: NOW, counts: { edges: 2, byState: { warn: 1, disabled: 1 } } }, NOW).text.startsWith('엣지 2곳 중 주의 1곳 · 비활성 1곳.')).toBe(true);
    // 비활성이 없으면 글자가 그대로다
    expect(headerNote({ at: NOW, hub: { pullIntervalMs: 60_000 }, counts: { edges: 3, byState: { unknown: 3 } } }, NOW).text.startsWith('엣지 3곳 전부 ‘확인 불가’ 입니다 — ')).toBe(true);
    // 1초 미만 주기는 ‘한 주기(0초)’ 라고 적지 않는다(닿지 않는 값의 방어 — 숫자 없이)
    for (const ms of [0.4, 1, 300, 999, 999.9]) { expect(unknownFillText(ms)).toBe(unknownFillText(null)); expect(unknownFillText(ms)).not.toMatch(/0초/); }
    expect(unknownFillText(1000)).toMatch('한 주기(1초) 안에');
  });
  it('결정(56~75) 63 ③ — 정상 중 한 방향 기록 없음(info)은 따로 센다 · 판정(색)은 그대로', () => {
    const edges = [
      { id: 'a', state: 'ok', reasons: [] },
      { id: 'b', state: 'ok', reasons: ['push-none'] },
      { id: 'c', state: 'ok', reasons: ['pull-none', 'mock'] },
      { id: 'd', state: 'ok', reasons: ['mock'] },
      { id: 'e', state: 'disabled', reasons: ['disabled', 'push-none'] },
    ];
    expect(oneWayNoRecordCount(edges)).toBe(2);
    expect(oneWayNoRecordCount(null)).toBe(0);
    const h = headerNote({ at: NOW - 5000, edges, counts: { edges: 5, byState: { ok: 4, disabled: 1 } } }, NOW);
    expect(h.tone).toBe('green');
    expect(h.text).toMatch(/정상 2곳 · 한 방향 기록 없음 2곳/);
    expect(h.text).not.toMatch(/모두 pull·push 가 정상/);
    expect(h.text).not.toMatch(/`/);
    // 한 방향 기록 없음이 없으면 예전 문구 그대로
    expect(headerNote({ at: NOW, edges: [{ id: 'a', state: 'ok', reasons: [] }], counts: { edges: 1, byState: { ok: 1 } } }, NOW).text).toMatch(/모두 pull·push 가 정상/);
  });
  it('activityOf — 첫 조회는 전부 false, pull.at 변화·pushes 증가만 true', () => {
    const cur = { edges: [{ id: 'a', pull: { at: 10 }, push: { pushes: 5 } }, { id: 'b', pull: { at: 10 }, push: { pushes: 5 } }] };
    expect(activityOf(null, cur)).toEqual({ a: { pull: false, push: false }, b: { pull: false, push: false } });
    const prev = { edges: [{ id: 'a', pull: { at: 9 }, push: { pushes: 4 } }, { id: 'b', pull: { at: 10 }, push: { pushes: 5 } }] };
    expect(activityOf(prev, cur)).toEqual({ a: { pull: true, push: true }, b: { pull: false, push: false } });
    // pull 기록이 처음 생긴 것도 관측이다 · pushes 가 줄면(재시작) 관측이 아니다
    expect(activityOf({ edges: [{ id: 'a', pull: { at: null }, push: { pushes: 9 } }] }, cur).a).toEqual({ pull: true, push: false });
  });
  it('edgeSummary / resourceSummary 는 값이 없으면 지어내지 않는다', () => {
    expect(edgeSummary({ state: 'unknown', pull: { state: 'none' }, push: { state: 'none' }, resourceCounts: { total: 0 } })).toBe('확인 불가 · pull 기록 없음 · push 기록 없음');
    expect(resourceSummary({ kind: 'storage', name: 'S1', state: 'registered', type: 'unity480' })).toBe('스토리지 S1 · 등록됨(등록부 기준) · unity480');
    const vc = resourceSummary({ kind: 'vcenter', name: 'V', state: 'ok', receivedAt: NOW - 60_000, hosts: 2, vms: null, agentMismatch: true, remoteAgent: 'GM1', collectedBy: 'hg' }, NOW);
    expect(vc).toMatch(/호스트 2 · VM —/); expect(vc).toMatch(/‘GM1’ 인데 실제 push 는 ‘hg’/);
  });
});

// v2.604 감사 WEB2604-03 — 성공한 적 없는 엣지에 '첫 실패 시각' 이라는 일어나지 않는 설명을 붙이지 않는다.
describe('pullAtRow', () => {
  const NOW = Date.parse('2026-01-05T03:45:00Z');
  it('성공한 적 없으면 성공한 pull 없음', () => {
    const r = pullAtRow({ state: 'fail', at: null, neverOk: true }, NOW);
    expect(r.label).toBe('마지막 정상 pull');
    expect(r.value).toBe('성공한 pull 없음');
    expect(r.note).toContain('한 번도 성공하지');
    expect(r.note).not.toContain('첫 실패 시각');
  });
  it('실패 중이지만 전에 성공했으면 그 시각', () => {
    const r = pullAtRow({ state: 'degraded', at: NOW - 120_000 }, NOW);
    expect(r.value).toMatch(/전$/);
    expect(r.value).not.toBe('성공한 pull 없음');
    expect(r.note).not.toContain('첫 실패 시각');
  });
  it('정상이면 마지막 pull · 부가 설명 없음', () => {
    const r = pullAtRow({ state: 'ok', at: NOW - 30_000 }, NOW);
    expect(r.label).toBe('마지막 pull'); expect(r.note).toBe('');
    expect(pullAtRow({ state: 'ok', at: 0 }, NOW).value).toBe('기록 없음');
  });
});

// v3.131.1(반증 2차 E1): 서버는 개별 토큰으로 확인된 근거가 있으면 그것만으로 판정한다 — 화면은 ① 이 거부의 이름이 확인된 것인지 ② 판정에서 뺀 미검증 기록을 밝힌다.
describe('push 근거 문구', () => {
  it('rejectNameNote — 확인된 거부와 미검증 거부를 다르게 적는다(예전에는 늘 미검증이라고만 적었다)', () => {
    expect(rejectNameNote(null)).toBe('');
    expect(rejectNameNote({ total: 1, unverified: false })).toMatch(/개별 토큰.*이름 확인됨/);
    expect(rejectNameNote({ total: 1, unverified: true })).toMatch(/검증되지 않은 값/);
    expect(rejectNameNote({ total: 1 })).toMatch(/검증되지 않은 값/); // 표지가 없는 구형 응답은 확인됐다고 적지 않는다
    expect(rejectNameNote({ total: 1, unverified: 'false' })).toMatch(/검증되지 않은 값/);
  });
  it('pushClaimedText — 뺀 거부 수 · 시각 · 뺀 수신을 밝히고, 없으면 빈 글', () => {
    expect(pushClaimedText(null, NOW)).toBe('');
    expect(pushClaimedText({ state: 'ok', claimed: null }, NOW)).toBe('');
    expect(pushClaimedText({ claimed: { rejects: 0, lastRejectAt: null, lastPushAt: null } }, NOW)).toBe('');
    const both = pushClaimedText({ claimed: { rejects: 3, lastRejectAt: NOW - 5 * 60_000, lastPushAt: NOW - 30_000 } }, NOW);
    expect(both).toMatch(/거부 3건\(마지막 5분 전\)/);
    expect(both).toMatch(/수신\(마지막 30초 전\)/);
    expect(both).toMatch(/판정에 넣지 않았습니다/);
    expect(both).toMatch(/개별 토큰으로 확인된 요청만/);
    // 누계 문장은 화면이 누계를 그릴 때만(확인된 push 가 있어 pushes > 0) — 없으면 누계는 '—' 이고 경로 표도 없다(반증 4차 H1: 그때도 '들어 있습니다' 로 끝났다)
    expect(both).not.toMatch(/수신 누계/);
    const shown = pushClaimedText({ state: 'ok', pushes: 12, claimed: { rejects: 3, lastRejectAt: NOW - 5 * 60_000, lastPushAt: NOW - 30_000 } }, NOW);
    expect(shown).toMatch(/수신 누계와 경로 표의 횟수는 이름 단위 합이라 그 수신이 섞여 있을 수 있습니다\.$/);
    expect(pushClaimedText({ state: 'ok', pushes: 12, claimed: { rejects: 2, lastRejectAt: NOW - 60_000, lastPushAt: null } }, NOW)).not.toMatch(/수신 누계/);
    for (const p of [0, null, undefined, '', 'x']) expect(pushClaimedText({ state: 'ok', pushes: p, claimed: { rejects: 0, lastPushAt: NOW - 30_000 } }, NOW), String(p)).not.toMatch(/수신 누계/);
    // 확인된 push 가 하나도 없는 엣지(state none) — 엣지 자신이 아직 공유 토큰으로 올리는 것일 수 있다는 것과 볼 곳을 적는다(원인을 단정하지 않는다)
    const none = pushClaimedText({ state: 'none', pushes: 0, verified: true, claimed: { rejects: 3, lastRejectAt: NOW - 5 * 60_000, lastPushAt: NOW - 30_000 } }, NOW);
    expect(none).toMatch(/거부 3건\(마지막 5분 전\)/); expect(none).toMatch(/판정에 넣지 않았습니다/);
    expect(none).toMatch(/확인된 push 는 아직 없습니다\./);
    expect(none).toMatch(/엣지 자신이 아직 공유 토큰으로 올리는 것일 수 있습니다/);
    expect(none).toMatch(/설정 › 엣지 토큰 맞추기에서 확인하세요\.$/);
    expect(none).not.toMatch(/수신 누계/); expect(none).not.toMatch(/`/);
    expect((none.match(/ — /g) || []).length).toBeLessThanOrEqual(1);
    // 시각을 모르면 시각을 지어내지 않는다 · 못 읽은 수는 0 건이라고 적지 않는다
    expect(pushClaimedText({ claimed: { rejects: 2, lastRejectAt: null, lastPushAt: null } }, NOW)).toMatch(/거부 2건은 판정에/);
    expect(pushClaimedText({ claimed: { rejects: '', lastRejectAt: NOW, lastPushAt: null } }, NOW)).toBe('');
    expect(pushClaimedText({ claimed: { rejects: null, lastPushAt: NOW - 60_000 } }, NOW)).toMatch(/^같은 이름을 쓴 공유 토큰 요청 수신\(마지막 1분 전\)은/);
    expect(both).not.toMatch(/`/);
  });
  it('displayReasons — pull 주기가 꺼져 있으면 ‘한 주기 안에 채워집니다’ 줄을 적지 않는다(두 지도가 같은 함수를 쓴다)', () => {
    // 재현: 사유 puller-off + pull-none 이 함께 오면 화면이 ‘주기가 0(꺼짐)’ 과 ‘방금 재시작했으면 한 주기 안에 채워집니다’ 를 나란히 적었다
    expect(REASON_TEXT['pull-none'].fix).toMatch('한 주기 안에 채워집니다');   // 전제: 그 문장은 주기가 켜져 있을 때만 맞다
    expect(displayReasons(['puller-off', 'pull-none', 'push-claimed-only'])).toEqual(['puller-off', 'push-claimed-only']);
    expect(displayReasons(['pull-none', 'push-none', 'puller-off'])).toEqual(['push-none', 'puller-off']);
    // 주기가 켜져 있으면(puller-off 없음) 그대로 — 순서도 그대로
    expect(displayReasons(['pull-none', 'push-none'])).toEqual(['pull-none', 'push-none']);
    expect(displayReasons(['puller-off', 'pull-fail'])).toEqual(['puller-off', 'pull-fail']);
    for (const v of [undefined, null, 'puller-off', {}, 3]) expect(displayReasons(v)).toEqual([]);
    const cm = fs.readFileSync(new URL('./CommMap.jsx', import.meta.url), 'utf8'); const df = fs.readFileSync(new URL('./DeviceFlow.jsx', import.meta.url), 'utf8');
    expect(cm).toMatch(/const reasons = displayReasons\(e\.reasons\)\.map\(/);
    expect(df).toMatch(/\{displayReasons\(selEdge\.reasons\)\.map\(/);
  });

  it('unknownMeta — ‘확인 불가’ 카드의 한 줄은 그 엣지들의 실제 사유를 따른다(반증 5차 R3: 뺀 요청만 있는 엣지에도 ‘기록 없음’ 이라 했다)', () => {
    const none = { state: 'unknown', reasons: ['puller-off', 'pull-none', 'push-none'] };
    const claimedOnly = { state: 'unknown', reasons: ['puller-off', 'pull-none', 'push-claimed-only'] };
    expect(unknownMeta([none, none])).toBe('기록 없음(재시작 직후 등)');
    expect(unknownMeta([claimedOnly])).toBe('확인된 수신 없음(판정에서 뺀 요청 있음)');
    expect(unknownMeta([claimedOnly, claimedOnly])).toBe('확인된 수신 없음(판정에서 뺀 요청 있음)');
    expect(unknownMeta([none, claimedOnly, none])).toBe('기록 없음 · 그중 1곳은 판정에서 뺀 요청 있음');
    // 반증 6차 F1: ‘뺀 요청**만** 있음’ 은 틀린 말이다 — 그 엣지에는 확인된 가져가기(GET)가 있다(그래서 ‘확인된 엣지’ 다). 어느 갈래도 ‘만’ 이라고 적지 않는다
    for (const list of [[claimedOnly], [none, claimedOnly], [claimedOnly, claimedOnly]]) expect(unknownMeta(list)).not.toMatch(/요청만|확인된 기록 없음/);
    // 위임 자원이 있는 엣지의 사유(‘-expected’)도 같은 상태다 — 조립기는 확인 불가 + 이 사유를 실제로 낸다(6차에서 살아남은 변이 X16: 이 사유를 빼도 시험이 통과했다)
    const claimedExpected = { state: 'unknown', reasons: ['puller-off', 'pull-none', 'push-claimed-only-expected'] };
    expect(unknownMeta([claimedExpected])).toBe('확인된 수신 없음(판정에서 뺀 요청 있음)');
    expect(unknownMeta([none, claimedExpected, claimedOnly])).toBe('기록 없음 · 그중 2곳은 판정에서 뺀 요청 있음');
    // 확인 불가가 아닌 엣지의 사유는 세지 않는다(정상 엣지의 push-claimed-only 는 카드의 대상이 아니다)
    expect(unknownMeta([none, { state: 'ok', reasons: ['push-claimed-only'] }, { state: 'warn', reasons: ['push-claimed-only-expected'] }])).toBe('기록 없음(재시작 직후 등)');
    for (const v of [undefined, null, [], {}, 'x', [null, undefined, {}]]) expect(unknownMeta(v)).toBe('기록 없음(재시작 직후 등)');
    expect(unknownMeta([{ state: 'unknown' }, { state: 'unknown', reasons: 'push-claimed-only' }])).toBe('기록 없음(재시작 직후 등)');
    // 화면이 이 함수를 쓴다(고정 글자가 아니다)
    const jsx = fs.readFileSync(new URL('./CommMap.jsx', import.meta.url), 'utf8');
    expect(jsx).toMatch(/label="확인 불가" value=\{by\.unknown \?\? 0\} meta=\{<span style=\{\{ wordBreak: 'keep-all' \}\}>\{unknownMeta\(data\.edges\)\}<\/span>\}/);
  });

  it('pushStateLabel — 확인된 push 는 없고 뺀 기록만 있으면 ‘기록 없음’ 이 아니다(서버 사유 push-claimed-only 와 같은 조건)', () => {
    const cl = { rejects: 1, lastRejectAt: NOW, lastPushAt: null };
    expect(pushStateLabel({ state: 'none', verified: true, claimed: cl })).toBe('확인된 수신 없음');
    expect(pushStateLabel({ state: 'none', verified: true, claimed: null })).toBe(PUSH_LABEL.none);
    expect(pushStateLabel({ state: 'none', verified: false, claimed: cl })).toBe(PUSH_LABEL.none);   // 확인된 적 없는 엣지는 뺀 기록이 없다(전부 판정에 쓴다)
    expect(pushStateLabel({ state: 'none', verified: 'true', claimed: cl })).toBe(PUSH_LABEL.none);
    expect(pushStateLabel({ state: 'none' })).toBe('기록 없음');
    for (const st of ['ok', 'stale', 'rejected']) expect(pushStateLabel({ state: st, verified: true, claimed: cl })).toBe(PUSH_LABEL[st]);
    expect(pushStateLabel(null)).toBe('—'); expect(pushStateLabel({ state: 'zz' })).toBe('—');
    // 한 줄 요약도 같은 글자를 쓴다
    expect(edgeSummary({ id: 'e', state: 'unknown', pull: { state: 'none' }, push: { state: 'none', verified: true, claimed: cl } }, NOW)).toMatch(/push 확인된 수신 없음/);
    // 두 사유는 문구가 따로 있고(위임 자원 유무), 조치 문구는 같다 · 볼 곳을 적는다
    expect(REASON_TEXT['push-claimed-only'].title).toMatch(/위임 자원도 없음/);
    expect(REASON_TEXT['push-claimed-only-expected'].title).toMatch(/^위임 자원이 있는데/);
    expect(REASON_TEXT['push-claimed-only'].fix).toBe(REASON_TEXT['push-claimed-only-expected'].fix);
    expect(REASON_TEXT['push-claimed-only'].fix).toMatch(/설정 › 엣지 토큰 맞추기/);
    for (const k of ['push-claimed-only', 'push-claimed-only-expected']) expect(REASON_TEXT[k].title).not.toMatch(/수신 기록이 없습니다/);
    // 반증 8차 G2(재현): ‘확인된 수신 없음’ 은 ‘한 방향 기록 없음’ 에 넣지 않고 따로 센다 — 그 방향에 요청은 왔고(뺐을 뿐) ‘이상이 아닙니다’ 라고 말할 수 없다.
    //   ‘정상 N곳’ 의 수는 확인되지 않은 요청으로 달라지지 않는다(4차의 불변식 — 글자가 ‘한 방향 기록 없음’ 에서 ‘확인된 수신 없음’ 으로 옮겨 갈 뿐).
    expect(oneWayNoRecordCount([{ id: 'a', state: 'ok', reasons: ['push-none'] }])).toBe(1);
    expect(oneWayNoRecordCount([{ id: 'a', state: 'ok', reasons: ['push-claimed-only'] }])).toBe(0);
    expect(claimedOnlyOkCount([{ id: 'a', state: 'ok', reasons: ['push-claimed-only'] }])).toBe(1);
    expect(claimedOnlyOkCount([{ id: 'a', state: 'ok', reasons: ['push-none'] }, { id: 'b', state: 'unknown', reasons: ['pull-none', 'push-claimed-only'] }])).toBe(0);
    expect(oneWayNoRecordCount([{ id: 'a', state: 'warn', reasons: ['push-claimed-only-expected'] }])).toBe(0);
    expect(claimedOnlyOkCount([{ id: 'a', state: 'warn', reasons: ['push-claimed-only-expected'] }])).toBe(0);
    expect(claimedOnlyOkCount(null)).toBe(0);
    // 반증 9차(살아남은 변이 — 조립기가 내지 않는 꼴의 방어): 위임 자원 사유(-expected)는 주의라 정상 쪽으로 세지 않는다 · 수가 어긋난 입력에서도 ‘정상’ 이 음수가 되지 않는다
    expect(claimedOnlyOkCount([{ id: 'a', state: 'ok', reasons: ['push-claimed-only-expected'] }])).toBe(0);
    const skew = headerNote({ at: Date.UTC(2026, 0, 1), edges: [{ id: 'a', state: 'ok', reasons: ['push-none'] }, { id: 'b', state: 'ok', reasons: ['push-claimed-only'] }], counts: { edges: 2, byState: { ok: 1 } } }, Date.UTC(2026, 0, 1));
    expect(skew.text).toMatch(/^엣지 2곳 — 정상 0곳 · 한 방향 기록 없음 1곳 · 확인된 수신 없음 1곳입니다/);
    const NOW8 = Date.UTC(2026, 0, 1, 0, 0, 0);
    const before = headerNote({ at: NOW8 - 5000, edges: [{ id: 'a', state: 'ok', reasons: ['push-none'] }, { id: 'b', state: 'ok', reasons: [] }], counts: { edges: 2, byState: { ok: 2 } } }, NOW8);
    const after = headerNote({ at: NOW8 - 5000, edges: [{ id: 'a', state: 'ok', reasons: ['push-claimed-only'] }, { id: 'b', state: 'ok', reasons: [] }], counts: { edges: 2, byState: { ok: 2 } } }, NOW8);
    expect(before.text).toBe('엣지 2곳 — 정상 1곳 · 한 방향 기록 없음 1곳입니다(한 방향 기록 없음은 이상이 아닙니다 — 노드를 누르면 어느 방향인지 나옵니다 · 마지막 조회 5초 전).');
    expect(after.text).toBe('엣지 2곳 — 정상 1곳 · 확인된 수신 없음 1곳입니다(확인된 수신 없음은 그 엣지의 토큰으로 확인된 push 가 없고 같은 이름의 공유 토큰 요청은 판정에 넣지 않았다는 뜻입니다 — 노드를 누르면 사유와 조치가 나옵니다 · 마지막 조회 5초 전).');
    expect(after.text).not.toMatch(/한 방향 기록 없음|이상이 아닙니다|모두 pull·push 가 정상/);
    expect(after.tone).toBe('green');   // 판정(색)은 서버 상태 그대로 — 이 엣지의 상태는 정상(info 사유)이다
    // 둘이 섞이면 둘 다 적고, 정상 수에서 둘 다 뺀다. 비활성이 있으면 범위 글자도 같이
    const both = headerNote({ at: NOW8 - 5000, edges: [{ id: 'a', state: 'ok', reasons: ['push-claimed-only'] }, { id: 'b', state: 'ok', reasons: ['pull-none'] }, { id: 'c', state: 'ok', reasons: [] }, { id: 'd', state: 'disabled', reasons: ['disabled'] }], counts: { edges: 4, byState: { ok: 3, disabled: 1 } } }, NOW8);
    expect(both.text).toBe('활성 엣지 3곳(비활성 1곳 제외) — 정상 1곳 · 한 방향 기록 없음 1곳 · 확인된 수신 없음 1곳입니다(한 방향 기록 없음은 이상이 아닙니다 · 확인된 수신 없음은 그 엣지의 토큰으로 확인된 push 가 없고 같은 이름의 공유 토큰 요청은 판정에 넣지 않았다는 뜻입니다 — 노드를 누르면 사유와 조치가 나옵니다 · 마지막 조회 5초 전).');
  });
  it('사유 push-claimed-only 를 읽는 웹 소스는 commMapText.js 의 정해진 자리뿐이다(반증 8차 G2 — 한 상태의 글자가 자리마다 달라지지 않게)', () => {
    // 5차(R2 · R3)에 상세 · 카드 · 3단 지도의 글자를 맞췄는데 머리말 집계 한 곳이 빠져 ‘한 방향 기록 없음 · 이상이 아닙니다’ 로 남았다(8차 G2).
    // 이 사유를 새로 읽는 자리가 생기면 여기서 걸린다 — 그 자리의 글자가 ‘확인된 수신 없음’ 과 맞는지 보고 수를 고칠 것.
    const dir = path.dirname(new URL(import.meta.url).pathname);
    const root = path.resolve(dir, '../..');
    const hits = {};
    const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, f.name);
      if (f.isDirectory()) { walk(full); continue; }
      if (!/\.(js|jsx)$/.test(f.name) || /\.test\.jsx?$/.test(f.name)) continue;
      const n = (stripComments(fs.readFileSync(full, 'utf8')).match(/push-claimed-only/g) || []).length;
      if (n) hits[path.relative(root, full)] = n;
    } };
    walk(root);
    // REASON_TEXT 두 열쇠 · unknownMeta(두 사유) · oneWayNoRecordCount(제외) · claimedOnlyOkCount(셈) = 6
    expect(hits).toEqual({ [path.join('views', 'tools', 'commMapText.js')]: 6 });
  });
  it('화면이 두 문구를 쓴다 — 고정 문구(늘 미검증)를 박아 두지 않는다', () => {
    const src = fs.readFileSync(new URL('./CommMap.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/rejectNameNote\(e\.push\.rejects\)/);
    expect(src).toMatch(/pushClaimedText\(e\.push, now\)/);
    expect(src).toMatch(/\{pushStateLabel\(e\.push\)\}<\/Badge>/);
    expect(src).not.toMatch(/PUSH_LABEL\[/);
    expect(src).not.toMatch(/>거부된 요청의 엣지 이름은 검증되지 않은 값입니다\.</);
    expect(REASON_TEXT['push-rejected'].fix).toMatch(/개별 토큰 엣지는 그 토큰으로 확인된 거부만/);
  });
});
