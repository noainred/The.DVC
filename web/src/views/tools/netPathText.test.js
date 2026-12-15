/**
 * netPathText.test.js — 통신 경로 점검(net-path · v3.88) 화면 문구 · 표시 회귀.
 * 고정하는 것: 못 읽은 값은 '—'(0 이 아니다) · 표본 없음/값 없음/부분/상한을 0 과 섞지 않음 · 경로 판정 문구 · 권한 없음 안내 ·
 * 법인 합의 부분 합 표시 · 문구에 백틱 없음(BoldText 는 **강조** 만 해석) · 대문자 변환 없음.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from './netPathText.js';
import { devPickLabel } from './cvpIntfText.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));

describe('포트 판정 글자', () => {
  it('표본 없음 · 값 없음은 회색이고 0 이 아니다', () => {
    expect(T.portStateText(null)).toBe(null);
    expect(T.portStateText({ state: 'unread', samples: 0 }).label).toBe('표본 없음');
    expect(T.portStateText({ state: 'unread', samples: 0 }).title).toMatch(/0 이 아닙니다/);
    expect(T.portStateText({ state: 'novalue', samples: 4 }).label).toBe('값 없음');
  });
  it('칸별 값 없음(missing) — 읽은 칸이 0 이어도 0 이라 하지 않는다(반증 2회차 R2-1)', () => {
    const dim = T.portStateText({ state: 'unread', samples: 0 }).tone;
    const d = T.portStateText({ state: 'novalue', missing: ['inDrop', 'outDrop'], samples: 4, dropN: 0, errN: 4 });
    expect(d.label).toBe('드롭 값 없음');
    expect(d.title).toMatch(/드롭 값은 한 번도 없습니다/);
    expect(d.title).toMatch(/그 칸이 0 이라는 뜻이 아닙니다/);
    expect(d.tone).toBe(dim);
    expect(T.portStateText({ state: 'novalue', missing: ['inErr', 'outErr'], samples: 4 }).label).toBe('오류 값 없음');
    // 한 방향만 못 읽음 — 칸 이름 그대로(드롭 · 오류 단위로 뭉치지 않는다)
    const one = T.portStateText({ state: 'novalue', missing: ['outDrop'], samples: 4, outDrop: null, inDrop: 0 });
    expect(one.label).toBe('보냄 드롭 값 없음');
    expect(one.tone).toBe(dim);
    expect(T.portStateText({ state: 'novalue', missing: ['inDrop', 'outErr', 'zzz'], samples: 4 }).label).toBe('받음 드롭 · 보냄 오류 값 없음');
    // 늘었으면 issue — 못 읽은 칸은 제목에 밝힌다
    const hit = T.portStateText({ state: 'issue', hasDrop: true, hasErr: false, missing: ['outErr'], samples: 4 });
    expect(hit.label).toBe('드롭');
    expect(hit.title).toMatch(/보냄 오류 값은 한 번도 없습니다/);
    expect(T.missingText(null)).toBe('');
    expect(T.missingText(['nope'])).toBe('');
  });
  it('링크 내려감(down) — 표본 없음과 가르고 판정하지 않는다(점검 A N3) · 묶음 멤버가 아니면 못 읽음 + 링크 내려감(반증 3회차 N2)', () => {
    const d = T.portStateText({ state: 'down', samples: 0, oper: 'notPresent' });
    expect(d.label).toBe('멤버 링크 내려감');
    const ld = T.portStateText({ state: 'unread', samples: 0, linkDown: true, oper: 'notconnect' });
    expect(ld.label).toBe('링크 내려감');
    expect(ld.title).toMatch(/notconnect/);
    expect(ld.title).toMatch(/지금 통신하지 않습니다/);
    expect(ld.tone).not.toBe(T.portStateText({ state: 'unread', samples: 0 }).tone);
    // 반증 4회차: 지금 링크가 내려간 포트가 있으면 판정 상태 linkdown(초록 · '일부만 확인' 보다 앞선다) — 문장은 따로(점검 B4-7)
    const ldv = T.verdictText({ state: 'linkdown', ok: 1, novalue: 0, unread: 1, issue: 0, ports: 2, linkDown: 1, down: 1 });
    expect(ldv.label).toBe('링크 내려간 포트');
    expect(ldv.tone).toBe(T.verdictText({ state: 'partial', ok: 1, novalue: 0, unread: 1, issue: 0, ports: 2 }).tone);
    expect(ldv.text).toMatch(/^지금 링크가 내려간 포트 1개 — 그 포트로는 지금 통신하지 않습니다/);
    expect(ldv.text).toMatch(/링크가 내려간 묶음 멤버 1개는 판정하지 않았습니다/);
    expect(ldv.text).not.toMatch(/그중/);
    expect(d.title).toMatch(/notPresent/);
    expect(d.title).toMatch(/판정하지 않습니다/);
    expect(d.tone).toBe(T.portStateText({ state: 'unread', samples: 0 }).tone);
  });
  it('덮음 부족(sparse) — 0(기간 일부) · 덮은 비율을 제목에(점검 A N5)', () => {
    const sp = T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10, sparse: true, cover: 0.42 });
    expect(sp.label).toBe('0(기간 일부)');
    expect(sp.title).toMatch(/약 42%만 덮습니다/);
    expect(sp.tone).not.toBe(T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10 }).tone);
    expect(T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10, sparse: true }).title).toMatch(/기간의 일부만 덮습니다/);
    // 표본 일부가 기간 일부보다 앞선다(더 좁은 말)
    expect(T.portStateText({ state: 'ok', samples: 10, dropN: 3, errN: 10, partial: true, sparse: true, cover: 0.5 }).label).toBe('0(표본 일부)');
    expect(T.portStateText({ state: 'issue', hasDrop: true, hasErr: false, samples: 3, sparse: true, cover: 0.3 }).title).toMatch(/약 30%/);
    // v3.88 재설계 A: 덮음은 실제 덮은 시간 — 정확하면 '수집이 빠진 구간', 간격 기록 전 표본이 섞이면 '추정' 이라고 밝힌다
    expect(sp.title).toMatch(/표본이 없는 구간이 있음 — 수집 실패 · 링크 내려감 등/);   // 원인을 단정하지 않는다(반증 4회차 D5)
    expect(sp.title).not.toMatch(/수집이 빠진/);
    // 끝 공백(lateEnd) · 표본이 있는데 지금 내려간 포트(linkDown) · 살아 있는 묶음 멤버가 지금 내려감(downNow)
    expect(T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10, lateEnd: true }).label).toBe('0(기간 일부)');
    expect(T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10, lateEnd: true }).title).toMatch(/기간 끝부분\(마지막 표본 뒤\)에 표본이 없습니다/);
    const ld = T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10, linkDown: true, oper: 'notconnect' });
    expect(ld.label).toBe('0(링크 내려감)');
    expect(ld.tone).not.toBe(T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10 }).tone);
    expect(ld.title).toMatch(/지금 링크가 내려가 있다고 합니다\(notconnect\) — 이 포트로는 지금 통신하지 않습니다/);
    expect(T.portStateText({ state: 'issue', hasDrop: true, hasErr: false, samples: 3, linkDown: true }).title).toMatch(/지금 통신하지 않습니다/);
    expect(T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10, downNow: true }).title).toMatch(/묶음 멤버의 링크가 지금 내려가 있습니다/);
    expect(T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10, downNow: true }).label).toBe('0');
    expect(sp.title).not.toMatch(/추정/);
    const est = T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10, sparse: true, cover: 0.42, coverEstimated: true });
    expect(est.title).toMatch(/간격을 기록하기 전 표본이 섞여 추정/);
    expect(est.label).toBe('0(기간 일부)');
  });
  it('드롭 · 오류 — 오류가 있으면 빨강, 드롭만이면 주황', () => {
    const both = T.portStateText({ state: 'issue', hasDrop: true, hasErr: true, samples: 3 });
    expect(both.label).toBe('드롭 · 오류');
    expect(T.portStateText({ state: 'issue', hasDrop: true, hasErr: false, samples: 3 }).label).toBe('드롭');
    expect(T.portStateText({ state: 'issue', hasDrop: false, hasErr: true, samples: 3 }).label).toBe('오류');
    expect(T.portStateText({ state: 'issue', hasDrop: true, hasErr: false, samples: 3 }).tone).not.toBe(both.tone);
  });
  it('0 — 모든 표본이면 녹색 0, 일부 표본 · 상한이면 0(표본 일부)', () => {
    const ok = T.portStateText({ state: 'ok', samples: 5, dropN: 5, errN: 5 });
    expect(ok.label).toBe('0');
    const part = T.portStateText({ state: 'ok', samples: 5, dropN: 2, errN: 5, partial: true });
    expect(part.label).toBe('0(표본 일부)');
    expect(part.title).toMatch(/드롭 2 · 오류 5 \/ 전체 5/);
    const cut = T.portStateText({ state: 'ok', samples: 5, dropN: 5, errN: 5, truncated: true });
    expect(cut.label).toBe('0(표본 일부)');
    expect(cut.title).toMatch(/가장 최근 표본까지만/);
    expect(part.tone).not.toBe(ok.tone);
    const late = T.portStateText({ state: 'ok', samples: 6, dropN: 6, errN: 6, lateStart: true });
    expect(late.label).toBe('0(기간 일부)');
    expect(late.title).toMatch(/기간 앞부분에 표본이 없습니다/);
    expect(late.tone).toBe(part.tone);
    expect(T.portStateText({ state: 'ok', samples: 6, dropN: 2, errN: 6, partial: true, lateStart: true }).label).toBe('0(표본 일부)');
  });
  it('받음 / 보냄 — 둘 다 못 읽으면 —, 하나만 읽으면 그 칸만 —', () => {
    expect(T.pairText(null, undefined)).toBe('—');
    expect(T.pairText('', null)).toBe('—');
    expect(T.pairText(0, null)).toBe('0 / —');
    expect(T.pairText(1234, 5)).toBe('1,234 / 5');
  });
});

describe('경로 판정 글자', () => {
  it('드롭 · 오류 — 먼저 볼 곳(홉 번호는 1부터) · 못 읽은 포트 수', () => {
    const v = T.verdictText({ state: 'issue', issue: 2, ok: 1, novalue: 1, unread: 1, ports: 5, first: { hop: 1, hostname: 'spine1', port: 'Et3', drop: 5, err: 0 } });
    expect(v.label).toBe('드롭 · 오류 포트 2개');
    expect(v.text).toMatch(/홉 2 spine1 Et3\(드롭 5 · 오류 0\)/);
    expect(v.text).toMatch(/값을 못 읽은 포트 2개/);
  });
  it('일부만 — 0 으로 보지 않는다고 밝힌다 · 모두 0 · 값 없음', () => {
    expect(T.verdictText({ state: 'partial', ok: 2, novalue: 1, unread: 0, issue: 0 }).text).toMatch(/0 으로 보지 않습니다/);
    expect(T.verdictText({ state: 'ok', ok: 4, novalue: 0, unread: 0, issue: 0 }).label).toBe('경로 위 포트 모두 0');
    const thin = T.verdictText({ state: 'ok', ok: 4, novalue: 0, unread: 0, issue: 0, thin: 2 });
    expect(thin.label).toBe('읽은 범위에서 모두 0');
    expect(thin.text).toMatch(/그중 2개는 기간 · 표본 일부만/);
    expect(thin.tone).not.toBe(T.verdictText({ state: 'ok', ok: 4, novalue: 0, unread: 0, issue: 0 }).tone);
    expect(T.verdictText({ state: 'partial', ok: 2, novalue: 1, unread: 0, issue: 0, thin: 1 }).text).toMatch(/그중 1개는/);
    expect(T.verdictText({ state: 'unread', ports: 3, ok: 0, novalue: 0, unread: 3, issue: 0 }).text).toMatch(/3개의 값을 읽지 못했습니다/);
    expect(T.verdictText({ state: 'unread', ports: 0, ok: 0, novalue: 0, unread: 0, issue: 0 }).text).toMatch(/찾지 못했습니다/);
    expect(T.verdictText(null).label).toBe('—');
  });
  it('링크가 내려간 포트는 따로 밝힌다 — 모두 내려갔으면 그 사실만(점검 A N3)', () => {
    const ok = T.verdictText({ state: 'ok', ok: 3, novalue: 0, unread: 0, issue: 0, ports: 3, down: 1 });
    expect(ok.label).toBe('경로 위 포트 모두 0');
    expect(ok.text).toMatch(/링크가 내려간 묶음 멤버 1개는 판정하지 않았습니다/);
    expect(T.verdictText({ state: 'issue', issue: 1, ok: 0, novalue: 0, unread: 0, ports: 1, down: 2, first: { hop: 0, hostname: 'l1', port: 'Et1', drop: 1, err: 0 } }).text).toMatch(/링크가 내려간 묶음 멤버 2개/);
    expect(T.verdictText({ state: 'issue', issue: 1, ok: 0, novalue: 0, unread: 1, ports: 2, linkDown: 1, first: { hop: 0, hostname: 'l1', port: 'Et1', drop: 1, err: 0 } }).text).toMatch(/지금 링크가 내려간 포트 1개/);
    const all = T.verdictText({ state: 'unread', ok: 0, novalue: 0, unread: 0, issue: 0, ports: 0, down: 2 });
    expect(all.text).toMatch(/묶음 멤버 2개는 모두 링크가 내려가 있습니다/);
    expect(all.text).not.toMatch(/찾지 못했습니다/);
  });
  it('경로 안내 — 보관일 · 표본 상한', () => {
    expect(T.pathNotes({})).toEqual([]);
    expect(T.pathNotes({ retentionClipped: { keepDays: 3 }, samplesTruncated: 2 })).toEqual([
      '포트 원시 표본은 3일만 보관합니다 — 그보다 앞은 더하지 못했습니다(기간 전체 합이 아닙니다).',
      '포트 2개는 표본 상한에 닿아 가장 최근 표본까지만 더했습니다.',
    ]);
  });
});

describe('흐름 · 앞 구간 · 법인 현황', () => {
  it('흐름 안내 — 권한 없음 · 주소 없음 · 상위 대화만 · 법인 노드 못 가름 · 꺼짐 · 상한', () => {
    expect(T.flowNotes(null)).toEqual([]);
    expect(T.flowNotes({ cvpDenied: true, reason: '차단' })[0]).toMatch(/CVP 기능 권한.*차단/);
    expect(T.flowNotes({ noIp: true })[0]).toMatch(/IP 를 몰라/);
    const n = T.flowNotes({ topPerBucket: { node: 50, centralFine: 20 }, corpUnmatched: true, enabled: false, rowsTruncated: true, partnersTruncated: true, partnersTotal: 80 });
    expect(n[0]).toMatch(/상위 50/); expect(n[0]).toMatch(/상위 20/);
    expect(n.some((x) => /모든 노드/.test(x))).toBe(true);
    expect(n.some((x) => /꺼져 있습니다/.test(x))).toBe(true);
    expect(n.some((x) => /80곳 중/.test(x))).toBe(true);
    expect(T.flowNotes({ topPerBucket: {} })[0]).toMatch(/상위 —/);
  });
  it('흐름 안내 — 법인을 같이 맡은 노드 · 다른 법인 같은 주소 · 기록 시작을 모르는 노드(반증 R1 · 점검 B L5)', () => {
    const n = T.flowNotes({ topPerBucket: {}, corpShared: true, ipCollision: ['JP 법인', 'CN 법인'], firstUnknownNodes: 2 });
    expect(n.some((x) => /다른 법인도 함께 맡습니다/.test(x))).toBe(true);
    expect(n.some((x) => /다른 법인\(JP 법인, CN 법인\)/.test(x))).toBe(true);
    expect(n.some((x) => /노드 2곳은 기록이 언제부터/.test(x))).toBe(true);
    // corpUnmatched 이면 '모든 노드' 문구 하나만(같은 말 두 번 금지)
    const m = T.flowNotes({ topPerBucket: {}, corpUnmatched: true, corpShared: true });
    expect(m.filter((x) => /섞일 수 있습니다/.test(x)).length).toBe(1);
    expect(T.flowNotes({ topPerBucket: {}, ipCollision: [] }).length).toBe(1);
  });
  it('흐름 안내 — 법인 미지정 CVP 를 같이 맡은 노드 · 법인 미지정 vCenter 와 같은 주소(반증 2회차 R1 · R1b)', () => {
    const u = T.flowNotes({ topPerBucket: {}, corpSharedUnassigned: true });
    expect(u.some((x) => /법인이 지정되지 않은 CVP 도 함께 맡습니다/.test(x))).toBe(true);
    const both = T.flowNotes({ topPerBucket: {}, corpShared: true, corpSharedUnassigned: true });
    expect(both.filter((x) => /섞일 수 있습니다/.test(x)).length).toBe(1);
    expect(both.some((x) => /다른 법인과 법인이 지정되지 않은 CVP 도/.test(x))).toBe(true);
    // corpUnmatched 가 이기면 '모든 노드' 하나만
    expect(T.flowNotes({ topPerBucket: {}, corpUnmatched: true, corpSharedUnassigned: true }).filter((x) => /섞일 수 있습니다/.test(x)).length).toBe(1);
    const c1 = T.flowNotes({ topPerBucket: {}, ipCollision: [''] });
    expect(c1.some((x) => /같은 주소가 법인이 지정되지 않은 vCenter의 인벤토리에도/.test(x))).toBe(true);
    const c2 = T.flowNotes({ topPerBucket: {}, ipCollision: ['JP', '', 'JP'] });
    expect(c2.some((x) => /다른 법인\(JP\) · 법인이 지정되지 않은 vCenter의/.test(x))).toBe(true);
    expect(T.flowNotes({ topPerBucket: {}, ipCollision: [null, 3] }).length).toBe(1);
  });
  it('게스트 NIC — 관리자 전용 · 스캔 안 함(0 이 아님) · 이슈 없음 · 이슈 있음', () => {
    expect(T.guestText(null)).toBe(null);
    expect(T.guestText({ adminOnly: true }).text).toMatch(/관리자에게만/);
    expect(T.guestText({ scanned: false }).text).toMatch(/0 이 아닙니다/);
    const ok = T.guestText({ scanned: true, scanIfaces: 2, compared: true, ifaces: [] });
    expect(ok.text).toMatch(/늘지 않았습니다/); expect(ok.tone).toBe(T.guestText({ scanned: true, compared: true, ifaces: [] }).tone);
    const hit = T.guestText({ scanned: true, scanIfaces: 2, compared: true, ifaces: [{ drop: 3, err: null }, { drop: '', err: 2 }] });
    expect(hit.text).toMatch(/패킷 5개/);   // 합은 패킷 수(기록 수와 단위가 다르다 — 점검 B L8)
    expect(hit.tone).not.toBe(ok.tone);
  });
  const hitTone = T.guestText({ scanned: true, compared: true, ifaces: [{ drop: 1, err: 0 }] }).tone;
  it('게스트 NIC — 기간 안 스캔 없음 · 첫 스캔뿐 · 비교 여부 모름은 초록이 아니다(반증 R2-3 · 점검 B H3)', () => {
    const green = T.guestText({ scanned: true, scanIfaces: 2, compared: true, ifaces: [] }).tone;
    const none = T.guestText({ scanned: true, scanIfaces: 2, compared: true, noScanInWindow: true, ifaces: [] });
    expect(none.text).toMatch(/이 기간에는 게스트 스캔이 없었습니다/); expect(none.tone).not.toBe(green);
    const first = T.guestText({ scanned: true, scanIfaces: 2, compared: false, ifaces: [] });
    expect(first.text).toMatch(/첫 게스트 스캔뿐/); expect(first.tone).not.toBe(green);
    const legacy = T.guestText({ scanned: true, scanIfaces: 2, compared: null, ifaces: [] });
    expect(legacy.text).toMatch(/비교했는지는 모릅니다/); expect(legacy.tone).not.toBe(green);
    // 이슈가 있으면 스캔 상태와 상관없이 빨강 — 상태 파일을 못 읽었으면 그 사실을 붙인다(점검 A8)
    const unread = T.guestText({ scanned: true, compared: true, stateUnread: true, ifaces: [{ drop: 1, err: 0 }] });
    expect(unread.text).toMatch(/패킷 1개/); expect(unread.text).toMatch(/상태 파일을 읽지 못해/);
    // 이슈 기록이 있으면 비교 여부(compared)와 상관없이 빨강 — 이슈는 비교한 스캔만 남긴다
    for (const compared of [null, false, undefined]) expect(T.guestText({ scanned: true, compared, ifaces: [{ drop: 2, err: 0 }] }).tone).toBe(hitTone);
  });
  it('게스트 NIC — 일부 NIC 만 비교 · 마지막 스캔 뒤 공백은 초록이 아니다(반증 2회차 R2-3 · 점검 B N3)', () => {
    const green = T.guestText({ scanned: true, scanIfaces: 2, compared: true, ifaces: [] }).tone;
    const part = T.guestText({ scanned: true, scanIfaces: 3, compared: false, comparedIfaces: 1, ifaces: [] });
    expect(part.text).toMatch(/3개 중 1개만 직전 스캔과 비교했습니다/);
    expect(part.tone).not.toBe(green);
    expect(part.tone).not.toBe(T.guestText({ scanned: true, compared: false, ifaces: [] }).tone);   // 첫 스캔뿐(회색)과 다르다 — 비교한 NIC 은 있다
    const gap = T.guestText({ scanned: true, scanIfaces: 2, compared: true, scanTailGap: true, ifaces: [] });
    expect(gap.text).toMatch(/마지막 스캔까지는/);
    expect(gap.text).toMatch(/그 구간은 모릅니다/);
    expect(gap.tone).not.toBe(green);
    // 이슈가 있으면 빨강이되 일부 비교 · 공백을 함께 밝힌다
    const hit = T.guestText({ scanned: true, scanIfaces: 3, compared: false, comparedIfaces: 2, scanTailGap: true, ifaces: [{ drop: 4, err: 0 }] });
    expect(hit.tone).toBe(hitTone);
    expect(hit.text).toMatch(/3개 중 2개만/); expect(hit.text).toMatch(/그 구간은 모릅니다/);
    // comparedIfaces 0 은 첫 스캔뿐과 같다
    expect(T.guestText({ scanned: true, compared: false, comparedIfaces: 0, ifaces: [] }).text).toMatch(/첫 게스트 스캔뿐/);
  });
  it('베어메탈 — 코드 색 · 못 읽은 사유', () => {
    expect(T.codeText('bad').label).toBe('나쁨');
    expect(T.codeText(undefined).label).toBe('못 읽음');
    expect(T.bmReasonText({ read: true })).toBe('');
    expect(T.bmReasonText({ read: false, reason: 'no-perm' })).toMatch(/권한이 없어/);
    expect(T.bmReasonText({ read: false, reason: 'edge-none' })).toMatch(/엣지/);
    expect(T.bmReasonText({ read: false, reason: '???' })).toMatch(/읽지 못했습니다/);
  });
  it('포트 종류 · 서버 꼬리 · 법인 합(부분 합 밝힘)', () => {
    expect(T.kindText('uplink').label).toBe('스위치 사이');
    expect(T.kindText('unknown').label).toBe('LLDP 못 읽음');
    expect(T.kindText('zzz').label).toBe('가장자리');
    expect(T.kindText('transit').label).toBe('지나는 곳');
    expect(T.serversTail({ servers: [{}], serversTotal: 1, corpUnknownServers: 1 })).toBe('법인 미지정 vCenter 서버 1대(같은 법인인지 모름)');
    expect(T.serversTail({ servers: [{}, {}], serversTotal: 5, unknownMacs: 3, macsTruncated: true })).toBe('외 3대 · 이름 모르는 MAC 3개 · MAC 상한에 닿음');
    expect(T.serversTail({ servers: [], serversTotal: null })).toBe('');
    expect(T.serversTail({ servers: [{}], serversTotal: 1, unknownMacs: 0, otherMacs: 2, corpUnfiltered: true })).toBe('다른 법인 서버와만 맞은 MAC 2개(붙이지 않음) · 스위치의 법인을 몰라 모든 법인 서버와 맞춤');
    expect(T.corpSumText({ ports: 3, drop: 10, err: 0, dropUnread: 0, errUnread: 2 })).toBe('포트 3개 · 드롭 10 · 오류 0(값 없는 포트 2개 제외)');
    expect(T.corpSumText({ ports: 3, drop: 10, err: 0, clipped: true })).toMatch(/상한 안 줄만의 합$/);
    // 한 방향만 읽은 포트 — 읽은 방향만 더했다고 밝힌다(반증 2회차 R2-1)
    expect(T.corpSumText({ ports: 3, drop: 10, err: 0, dropUnread: 1, dropHalf: 2, errHalf: 1 })).toBe('포트 3개 · 드롭 10(값 없는 포트 1개 제외 · 한 방향만 읽은 포트 2개 포함) · 오류 0(한 방향만 읽은 포트 1개 포함)');
    expect(T.typeText('bm')).toBe('베어메탈');
    expect(T.typeText('')).toBe('—');
  });
});

describe('MAC 표 상태 · 다른 법인 후보', () => {
  it('못 읽은 MAC 표를 배운 MAC 없음으로 말하지 않는다(반증 R5-2 · R5-3 · 점검 B H2)', () => {
    expect(T.macStateText({ macState: 'ok', macs: 3, servers: [{}] })).toBe(null);
    expect(T.macStateText({ macState: 'skipped' }).text).toMatch(/조회 상한 밖/);
    expect(T.macStateText({ macState: 'never' }).text).toMatch(/배운 MAC 이 없다는 뜻이 아닙니다/);
    expect(T.macStateText({ macState: 'over', overMacs: 900 }).text).toMatch(/900개로 상한보다/);
    expect(T.macStateText({ macState: 'over', overMacs: null }).text).toMatch(/포트당 상한보다 많아/);
    const okFlag = T.macStateText({ macState: 'ok', macs: 2, macsDevTruncated: true });
    expect(okFlag.text).toMatch(/장비 상한에서 잘렸습니다/);
    expect(T.macStateText({})).toBe(null);
    expect(T.macStateText({ kind: 'uplink' })).toBe(null);
  });
  it('읽기를 시도했지만 실패 — 앞선 값이 없으니 앞서 읽은 값이라 하지 않는다(점검 A N4)', () => {
    const t = T.macStateText({ macState: 'never', macsFailing: true }).text;
    expect(t).toMatch(/읽으려 했지만 실패했습니다/);
    expect(t).not.toMatch(/앞서 읽은 값/);
    expect(T.macStateText({ macState: 'ok', macs: 2, macsFailing: true }).text).toMatch(/앞서 읽은 값입니다/);
  });
  it('배운 MAC 없음 — 한 함수가 정한다 · 장비 표 잘림 · 묶음 일부만이면 읽은 표에는 없음(점검 A N2 · N4 · B N1)', () => {
    const none = T.macStateText({ macState: 'ok', macs: 0, servers: [] });
    expect(none.text).toBe('배운 MAC 없음');
    const cut = T.macStateText({ macState: 'ok', macs: 0, servers: [], macsDevTruncated: true });
    expect(cut.text).toMatch(/^읽은 MAC 표에는 이 포트의 MAC 이 없습니다\(장비 상한에서 잘려/);
    expect(cut.text).not.toMatch(/배운 MAC 없음/);
    expect(cut.tone).not.toBe(none.tone);
    const part = T.macStateText({ macState: 'ok', macs: 0, servers: [], macPartial: [{ port: 'Po10', state: 'never' }] });
    expect(part.text).toMatch(/^읽은 MAC 표에는/);
    expect(part.text).toMatch(/Po10 의 MAC 표는 아직 읽지 못했습니다/);
    expect(T.macStateText({ macState: 'ok', macs: 1, servers: [{}], macPartial: [{ port: 'Po10', state: 'skipped' }] }).text).toMatch(/조회 상한 밖이라 읽지 못했습니다/);
    // macs 를 모르면 서버 · 이름 모르는 · 다른 법인 MAC 수로 판단
    expect(T.macStateText({ macState: 'ok', servers: [], unknownMacs: 2 })).toBe(null);
  });
  it('오래된 MAC 표 · 지나는 곳(반증 2회차 R5a · R5c)', () => {
    const now = 1_000_000_000_000;
    const st = T.macStateText({ macState: 'ok', macs: 2, servers: [{}], macStale: true, macAt: now - 3 * 3_600_000 }, now);
    expect(st.text).toMatch(/MAC 표를 3시간 전 읽은 뒤로 새로 읽지 못했습니다/);
    expect(st.text).toMatch(/옮겨 간 서버는 다를 수 있습니다/);
    const over = T.macStateText({ macState: 'over', overMacs: 10, macStale: true, macAt: now - 3_600_000 }, now);
    expect(over.text).toMatch(/1시간 전 읽은 뒤로/);
    const tr = T.macStateText({ macState: 'ok', kind: 'transit', macs: 70 });
    expect(tr.text).toMatch(/MAC 70개를 배웠습니다/);
    expect(tr.text).toMatch(/늘어놓지 않습니다/);
  });
  it('서버 칸 정렬 값 — 다 아는 줄만 수, 그 밖은 \'\'', () => {
    expect(T.serversSortValue({ macState: 'ok', kind: 'edge', serversTotal: 4 })).toBe(4);
    expect(T.serversSortValue({ macState: 'ok', kind: 'edge', serversTotal: 0 })).toBe(0);
    for (const r of [{ kind: 'uplink' }, { macState: 'ok', kind: 'transit', serversTotal: 3 }, { macState: 'never' }, { macState: 'ok', serversTotal: 2, macStale: true },
      { macState: 'ok', serversTotal: 2, macPartial: [{ port: 'Po1' }] }, { macState: 'ok', serversTotal: null }, null]) expect(T.serversSortValue(r)).toBe('');
  });
  it('끝 후보의 다른 법인 — 뺀 것과 남긴 것 · 위치와 서버를 따로 센다(반증 2회차 R2-2a · 점검 B N4) · 지금 경로 안내', () => {
    expect(T.otherCorpNotes({})).toEqual([]);
    const oc = (pk, pd, sk, sd, extra = {}) => ({ places: { kept: pk, dropped: pd }, servers: { kept: sk, dropped: sd }, corpsKept: ['PL'], corpsDropped: ['PL'], ...extra });
    // 점검 B4-6: 남긴 · 뺀 법인 이름을 따로 — 줄마다 그 쪽 이름만
    const split = T.otherCorpNotes({ b: { otherCorp: { places: { kept: 1, dropped: 1 }, servers: { kept: 0, dropped: 0 }, corpsKept: ['PL 법인'], corpsDropped: ['JP 법인'] } } });
    expect(split).toHaveLength(2);
    expect(split[0]).toMatch(/다른 법인\(PL 법인\) 스위치입니다/);
    expect(split[0]).not.toMatch(/JP/);
    expect(split[1]).toMatch(/다른 법인\(JP 법인\)의 후보/);
    expect(split[1]).not.toMatch(/PL/);
    expect(T.otherCorpNotes({ a: { otherCorp: 2 }, b: { otherCorp: oc(0, 0, 0, 0) } })).toEqual([]);
    expect(T.otherCorpNotes({ b: { otherCorp: { places: 1, servers: 0, corps: ['PL'], kept: true } } })).toEqual([]);   // 예전 모양(수)은 읽지 않는다
    // 뺐다
    const drop = T.otherCorpNotes({ b: { otherCorp: oc(0, 2, 0, 1) } });
    expect(drop).toEqual(['B 주소로 찾은 후보 중 다른 법인(PL)의 후보(스위치 위치 2곳 · 서버 1대)를 뺐습니다 — 같은 사설 주소를 쓰는 다른 법인 서버이거나, 법인 지정이 어긋났을 수 있습니다.']);
    // 다른 법인뿐이라 남겼다
    expect(T.otherCorpNotes({ b: { otherCorp: oc(1, 0, 1, 0, { onlyOther: true }) } })[0]).toMatch(/^B 주소는 다른 법인\(PL\) 쪽에서만 찾았습니다\(스위치 위치 1곳 · 서버 1대\)/);
    // 이 법인 서버인데 위치가 다른 법인 스위치(옮겨진 서버) — '쪽에서만' 이라 말하지 않는다
    const moved = T.otherCorpNotes({ b: { otherCorp: oc(1, 0, 0, 0) } });
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatch(/^B 서버의 스위치 위치가 다른 법인\(PL\) 스위치입니다\(1곳\)/);
    expect(moved[0]).not.toMatch(/쪽에서만/);
    // 섞임(점검 B3-2): 남긴 것과 뺀 것이 함께 — 두 줄
    expect(T.otherCorpNotes({ a: { otherCorp: oc(1, 1, 0, 1) } })).toHaveLength(2);
    expect(T.otherCorpNotes({ a: { otherCorp: { ...oc(0, 0, 0, 3), corpsKept: [], corpsDropped: [] } } })[0]).toMatch(/^A 주소로 찾은 후보 중 다른 법인의 후보\(서버 3대\)/);
    expect(T.PATH_NOW_NOTE).toMatch(/지금/);
  });
});

describe('문구 규약', () => {
  it('BoldText 로 그리는 문구에 백틱이 없다 · 화면 파일에 대문자 변환이 없다', () => {
    for (const s of [T.NP_NOTE, T.PORT_COUNTER_NOTE, T.FLEET_NOTE, T.PATH_NOW_NOTE]) expect(s.includes('`')).toBe(false);
    // flowNotes 는 BoldText 로 그린다 — 법인 이름 · 수가 섞인 줄에도 백틱이 없다
    for (const s of T.flowNotes({ topPerBucket: {}, corpShared: true, corpSharedUnassigned: true, ipCollision: ['A', ''], firstUnknownNodes: 1 })) expect(s.includes('`')).toBe(false);
    const ui = fs.readFileSync(path.join(DIR, 'NetPathTool.jsx'), 'utf8');
    expect(/uppercase/i.test(ui)).toBe(false);
    expect(/<table[\s>]/.test(ui)).toBe(false);   // 표는 STable(제목 클릭 정렬)
  });
  it('화면 — 법인 현황 줄 key 는 서버 줄 id · 모르는 서버 수는 정렬 값 \'\' · 서버 · 기간이 바뀌면 경로 요청도 취소(점검 B U1 · U2 · U4 · A A10)', () => {
    const ui = fs.readFileSync(path.join(DIR, 'NetPathTool.jsx'), 'utf8');
    expect(ui).toMatch(/key=\{r\.rid \?\?/);
    expect(ui.includes('serversTotal ?? -1')).toBe(false);
    expect(ui.includes('macsUnread')).toBe(false);          // 서버는 macState 로 보낸다(옛 필드 이름 금지)
    expect(ui.includes('portsUnread')).toBe(false);         // 서버가 싣지 않는 필드(죽은 문구)
    const eff = ui.slice(ui.indexOf("fetchHeavy('/tools/net-path/server'") - 600, ui.indexOf("fetchHeavy('/tools/net-path/server'"));
    expect(eff).toMatch(/\+\+seqP\.current; acP\.current\?\.abort\(\)/);
    expect(ui).toMatch(/useEffect\(\(\) => \(\) => \{ \+\+seqP\.current; acP\.current\?\.abort\(\); \}, \[\]\)/);
    expect(ui).toMatch(/r\.endHops/);
  });
});

describe('v3.88 반증 3회차 · 점검 B 3회차 반영', () => {
  const NOW = 1_800_000_000_000;
  it('B3-1 · N5 — 엣지가 보낸 오래된 MAC 표는 "중앙이 받은 표" 로 말한다', () => {
    const base = { macState: 'ok', kind: 'edge', servers: [{ name: 'a' }], serversTotal: 1, macStale: true, macAt: NOW - 3 * 3_600_000 };
    expect(T.macStateText(base, NOW).text).toMatch(/MAC 표를 3시간 전 읽은 뒤로 새로 읽지 못했습니다/);
    const edge = T.macStateText({ ...base, macViaEdge: true }, NOW).text;
    expect(edge).toMatch(/엣지가 3시간 전 읽은 MAC 표 뒤로 중앙에 새 표가 오지 않았습니다/);   // 그 시각은 엣지가 읽은 시각(점검 B4-8)
    expect(edge).not.toMatch(/읽지 못했습니다/);
  });
  it('B3-4 — 묶음이 상한을 넘었으면 묶음 이름으로 · 서버를 붙이지 않은 줄에는 "읽은 표만으로 붙였습니다" 가 없다', () => {
    const over = T.macStateText({ macState: 'over', port: 'Ethernet7', overPort: 'Port-Channel2', overMacs: 900, macPartial: [{ port: 'Ethernet7', state: 'skipped' }] }, NOW).text;
    expect(over).toMatch(/^묶음 Port-Channel2 에서 배운 MAC 이 900개로 상한보다 많아 수집이 그 묶음을 뺐습니다/);
    expect(over).not.toMatch(/이 포트에서/);
    expect(over).not.toMatch(/붙였습니다/);
    expect(T.macStateText({ macState: 'over', port: 'Ethernet7', overPort: 'Ethernet7', overMacs: 900 }, NOW).text).toMatch(/^이 포트에서 배운 MAC 이 900개로 상한보다 많아 수집이 이 포트를 뺐습니다/);
    expect(T.macStateText({ macState: 'ok', kind: 'transit', macs: 80, macPartial: [{ port: 'Po9', state: 'never' }] }, NOW).text).not.toMatch(/붙였습니다/);
    expect(T.macStateText({ macState: 'ok', kind: 'edge', servers: [{ name: 'a' }], macs: 1, macPartial: [{ port: 'Po9', state: 'never' }] }, NOW).text).toMatch(/\(읽은 표만으로 붙였습니다\)/);
  });
  it('점검 B4-8 — 법인 현황 안내가 한 호스트 예외를 말한다', () => {
    expect(T.FLEET_NOTE).toMatch(/한 ESXi 호스트의 VM 과 그 호스트 NIC 이면 가상화 호스트 포트/);
  });
  it('B3-5 — 장비 표 잘림 · 포트 MAC 상한 · 최근 수집 실패 줄은 정렬 값을 수로 주지 않는다', () => {
    const ok = { macState: 'ok', kind: 'edge', serversTotal: 3 };
    expect(T.serversSortValue(ok)).toBe(3);
    for (const f of ['macsDevTruncated', 'macsTruncated', 'macsFailing']) expect(T.serversSortValue({ ...ok, [f]: true })).toBe('');
    expect(T.serversSortValue({ ...ok, kind: 'host', hostByInventory: true })).toBe(3);
  });
  it('B3-3 — 스캔 주기 안이어도 마지막 스캔 뒤 구간이 길면 "그 뒤는 모릅니다" · 길이 글자', () => {
    const g = { scanned: true, scanIfaces: 2, compared: true, lastScanTs: Date.now() - 20 * 3_600_000, scanTailMs: 20 * 3_600_000, ifaces: [] };
    const t = T.guestText(g);
    expect(t.tone).toBe(T.guestText({ ...g, scanTailMs: undefined }).tone);
    expect(t.text).toMatch(/마지막 스캔\(20시간 전\)까지는 드롭 · 오류가 늘지 않았습니다/);
    expect(t.text).toMatch(/그 뒤 20시간은 아직 스캔하지 않아 모릅니다/);
    expect(T.guestText({ ...g, scanTailMs: undefined }).text).toMatch(/이 기간 드롭 · 오류가 늘지 않았습니다/);
    expect([T.durText(40 * 60_000), T.durText(20 * 3_600_000), T.durText(3 * 86_400_000), T.durText(null), T.durText(-1)]).toEqual(['40분', '20시간', '3일', '—', '—']);
    // 점검 B4-8: 일부만 비교한 분기에도 꼬리 문구
    const part = T.guestText({ ...g, compared: false, comparedIfaces: 1, scanIfaces: 2 });
    expect(part.text).toMatch(/2개 중 1개만 직전 스캔과 비교했습니다/);
    expect(part.text).toMatch(/뒤 20시간은 아직 스캔하지 않아 모릅니다/);
  });
});

describe('v3.88 반증 5회차 · 점검 B5 반영', () => {
  it('B5-4 — linkdown 판정 문장: 읽은 포트 0개 빈 문장 없음 · 못 읽은 포트에 "링크 내려감 포함" 을 붙이지 않음 · 기간 일부 꼬리', () => {
    const only = T.verdictText({ state: 'linkdown', ok: 0, novalue: 0, unread: 1, issue: 0, ports: 1, linkDown: 1 });
    expect(only.text).not.toMatch(/포트 0개/);
    expect(only.text).not.toMatch(/링크 내려감 포함/);
    const mix = T.verdictText({ state: 'linkdown', ok: 2, thin: 1, novalue: 0, unread: 1, issue: 0, ports: 4, linkDown: 1 });
    expect(mix.text).toMatch(/드롭 · 오류가 늘지 않은 포트 2개\(그중 1개는 기간 · 표본 일부만 봄\)/);
    expect(mix.text).toMatch(/값을 못 읽은 포트 1개는 판정하지 않았습니다/);
    // 값 없음 + 지금 링크 내려감 — 칸 글자에도
    const nv = T.portStateText({ state: 'novalue', samples: 5, dropN: 0, errN: 0, missing: ['outDrop'], linkDown: true, oper: 'notconnect' });
    expect(nv.label).toMatch(/링크 내려감/);
    expect(nv.title).toMatch(/notconnect/);
  });
  it('E6 — 덮음 부족이 아니어도 추정 몫이 있으면 제목에 밝힌다', () => {
    const t = T.portStateText({ state: 'ok', samples: 10, dropN: 10, errN: 10, coverEstimated: true });
    expect(t.label).toBe('0');
    expect(t.title).toMatch(/앞뒤 표본 간격으로 추정했습니다/);
  });
  it('B5-2 · E2 — 뺀 위치가 이 서버 자신의 것(own) · L2 확장(ext) 이면 "다른 법인 서버를 뺐다" 와 따로', () => {
    const own = T.otherCorpNotes({ a: { otherCorp: { places: { kept: 0, dropped: 1, droppedOwn: 1 }, servers: { kept: 0, dropped: 0 }, corpsKept: [], corpsDropped: ['PL'] } } });
    expect(own).toHaveLength(1);
    expect(own[0]).toMatch(/^A 서버의 MAC 이 다른 법인\(PL\) 스위치에서 보였지만/);
    expect(own[0]).not.toMatch(/같은 사설 주소를 쓰는 다른 법인 서버/);
    const ext = T.otherCorpNotes({ b: { otherCorp: { onlyOther: true, places: { kept: 1, dropped: 1, droppedExt: 1 }, servers: { kept: 1, dropped: 0 }, corpsKept: ['PL'], corpsDropped: [], corpsExt: ['KR'] } } });
    expect(ext).toHaveLength(2);
    expect(ext[1]).toMatch(/이쪽 법인 스위치\(1곳 — KR\)도 배웠지만 서버가 있는 법인 스위치 위치를 썼습니다/);
    // 반증 7회차 G6: 집이 법인 미지정 CVP 스위치면 '서버가 있는 법인 스위치' 라고 단정하지 않는다
    const extU = T.otherCorpNotes({ b: { otherCorp: { onlyOther: true, extHomeUnknown: true, places: { kept: 1, dropped: 1, droppedExt: 1 }, servers: { kept: 1, dropped: 0 }, corpsKept: ['PL'], corpsDropped: [], corpsExt: ['KR'] } } });
    expect(extU[1]).toMatch(/법인이 지정되지 않은 CVP 스위치 위치\(서버 법인 쪽일 수 있습니다\)를 썼습니다/);
    expect(extU[1]).not.toMatch(/서버가 있는 법인 스위치/);
  });
  it('B5-5 · E7 — 가린 이름 장비 고르기 글자 · 경로 표 상태 줄 key', () => {
    expect(devPickLabel({ hostname: '(주소 가림)', model: 'DCS-7050', serial: 'JPE1' })).toBe('(주소 가림) · DCS-7050 · JPE1');
    expect(devPickLabel({ hostname: 'leaf-a', model: 'DCS-7050', serial: 'JPE1' })).toBe('leaf-a');
    expect(devPickLabel({ hostname: '', key: '(이름 없는 장비)', model: 'X' })).toBe('(이름 없는 장비) · X');
    const ui = fs.readFileSync(path.join(DIR, 'CvpPath.jsx'), 'utf8');
    expect(ui).toMatch(/<tr key=\{`\$\{x\.cvpId\}\|\$\{x\.hostname\}\|\$\{i\}`\}>/);
    const flow = fs.readFileSync(path.join(DIR, 'CvpFlow.jsx'), 'utf8');
    expect(flow).toMatch(/\{devPickLabel\(d\)\}<\/option>/);
  });
});

describe('v3.88 재설계 — 끝 위치 후보 · 끝 이름 모호 · 못 읽음 이중 셈', () => {
  // 반증 7회차 재구성: 판정 state 는 경로 포트로만 · 후보는 altEnds(끝마다 요약) + altWarn 표지 · 자세한 것은 끝마다 한 표(altVerdictText)
  const aw = (o = {}) => ({ end: 'a', n: 2, onPath: 0, issue: 0, down: 1, live: 1, unread: 0, thin: 0, pickDown: false, state: 'altwarn', ...o });
  it('altWarn — 초록을 주황으로 올리고 원래 판정 문장은 그대로 둔다(G2)', () => {
    const ok = { state: 'ok', ok: 3, novalue: 0, unread: 0, issue: 0, ports: 3 };
    const v = T.verdictText({ ...ok, altWarn: true, altEnds: [aw()] });
    expect(v.label).toBe('경로 위 포트 모두 0 · 끝 위치 후보 주의');
    expect(v.tone).not.toBe(T.verdictText(ok).tone);
    expect(v.text).toMatch(/^읽은 포트 3개에서 드롭 · 오류가 늘지 않았습니다\. A 끝과 같은 MAC 이 보이는 다른 위치 2곳 중 1곳은 지금 링크가 내려가 있습니다\(아래 'A 끝 위치 후보' 표/);
    // 원래 판정의 꼬리 · 라벨이 사라지지 않는다(예전: '포트 값 없음' 이 '읽은 포트 0개에서는' 빈 문장 · '일부만' 라벨이 사라짐)
    const nov = T.verdictText({ state: 'unread', ok: 0, novalue: 0, unread: 0, issue: 0, ports: 0, altWarn: true, altEnds: [aw()] });
    expect(nov.text).toMatch(/^경로 위 포트를 찾지 못했습니다\./);
    expect(nov.text).not.toMatch(/읽은 포트 0개/);
    expect(nov.label).toBe('포트 값 없음 · 끝 위치 후보 주의');
    const part = T.verdictText({ state: 'partial', ok: 1, novalue: 0, unread: 1, issue: 0, ports: 2, thin: 1, altWarn: true, altEnds: [aw()] });
    expect(part.label).toBe('일부만 확인 · 끝 위치 후보 주의');
    expect(part.text).toMatch(/그중 1개는 기간 · 표본 일부만 봤습니다/);
    // 빨강은 그대로 빨강(꼬리만)
    const iss = T.verdictText({ state: 'issue', issue: 1, ok: 0, novalue: 0, unread: 0, ports: 1, altWarn: true, altEnds: [aw({ down: 0, issue: 1 })], first: { hop: 0, hostname: 'x', port: 'E1', drop: 1, err: 0 } });
    expect(iss.label).toBe('드롭 · 오류 포트 1개');
    expect(iss.text).toMatch(/1곳에서 드롭 · 오류가 늘었습니다/);
    expect(iss.text).toMatch(/^먼저 볼 곳: 홉 1 x E1\(드롭 1 · 오류 0\) · A 끝과 같은 MAC/, '빨강 문장과 후보 꼬리 사이 구분(반증 8회차 H3)');
    // 문장이 마침표로 끝나면(묶음 멤버 꼬리 등) ' ·' 를 덧대지 않는다('…돕니다). · A 끝과' 꼴 — 화면 측정)
    const iss2 = T.verdictText({ state: 'issue', issue: 1, ok: 0, novalue: 0, unread: 0, ports: 2, down: 1, altWarn: true, altEnds: [aw()], first: { hop: 0, hostname: 'x', port: 'E1', drop: 1, err: 0 } });
    expect(iss2.text).toMatch(/돕니다\)\. A 끝과 같은 MAC/);
    expect(iss2.text).not.toMatch(/\. ·/);
  });
  it('G1 — 기점이 내려가고 짝이 살아 있으면 판정 문장이 짝을 말한다(altlive)', () => {
    const v = T.verdictText({ state: 'linkdown', ok: 0, novalue: 0, unread: 1, issue: 0, ports: 1, linkDown: 1, linkDownUnread: 1, altEnds: [aw({ state: 'altlive', down: 0, live: 1, pickDown: true })] });
    expect(v.label).toBe('링크 내려간 포트');
    expect(v.text).toMatch(/A 끝 포트는 지금 링크가 내려가 있지만 같은 MAC 이 보이는 다른 위치 1곳은 링크가 살아 있습니다 — 이중화 한쪽만 내려갔거나 서버를 옮겼을 수 있습니다/);
    // 후보가 멀쩡하고 기점도 멀쩡하면 꼬리 없음
    expect(T.verdictText({ state: 'ok', ok: 1, novalue: 0, unread: 0, issue: 0, ports: 1, altEnds: [aw({ state: 'ok', down: 0 })] }).text).toBe('읽은 포트 1개에서 드롭 · 오류가 늘지 않았습니다.');
  });
  it('후보 표 판정 글자 — 끝마다 한 번 · 경로 위 포트와 같은 후보(G5) · 못 읽음은 0 이 아니다', () => {
    expect(T.altVerdictText(aw())).toMatchObject({ label: '끝 위치 후보 주의' });
    expect(T.altVerdictText(aw()).text).toMatch(/^후보 2곳 중 1곳은 지금 링크가 내려가 있습니다\. 이중화\(MLAG\) 짝/);
    const live = T.altVerdictText(aw({ state: 'altlive', down: 0, live: 1, pickDown: true }));
    expect(live.label).toBe('기점 내려감 · 후보 살아 있음');
    expect(live.text).toMatch(/^A 끝 포트\(경로 기점\)는 지금 링크가 내려가 있습니다 — 링크가 살아 있는 후보 1곳으로 통신하고 있을 수 있습니다\./);
    expect(T.altVerdictText(aw({ end: 'b', state: 'none', n: 0, onPath: 1, down: 0, live: 0 }))).toMatchObject({ label: '경로 위 포트와 같음' });
    expect(T.altVerdictText(aw({ state: 'unread', down: 0, live: 0, unread: 2 })).text).toMatch(/0 이 아닙니다/);
    expect(T.altVerdictText(aw({ state: 'partial', down: 0, live: 1, unread: 1 })).text).toMatch(/^읽은 후보 1곳은 0 — 값을 못 읽은 후보 1곳은 판정하지 않았습니다/);
    expect(T.altVerdictText(aw({ state: 'thin', down: 0, live: 2, thin: 1 })).label).toBe('읽은 범위에서 후보 0');
    expect(T.altVerdictText(aw({ state: 'ok', down: 0, live: 2 })).label).toBe('후보 모두 0');
    expect(T.altVerdictText(aw({ onPath: 1 })).text).toMatch(/경로 위 포트와 같은 후보 1곳은 경로 판정이 이미 셉니다/);
    expect(T.altVerdictText(null)).toMatchObject({ label: '—' });
    expect(T.altRoleText({ role: 'alt-b', onPath: true }).label).toBe('B 끝 후보 · 경로 위 포트와 같음');
    expect(T.altRoleText({ role: 'alt-a' }).label).toBe('A 끝 후보');
    expect(T.altRoleText({ role: 'edge-a' })).toBe(null);
  });
  it('반증 6회차 F8 — 내려간 채널을 못 읽은 포트로 또 세지 않는다', () => {
    const v = T.verdictText({ state: 'linkdown', ok: 0, novalue: 0, unread: 1, issue: 0, ports: 1, linkDown: 1, linkDownUnread: 1 });
    expect(v.text).not.toMatch(/값을 못 읽은 포트/);
  });
  it('반증 6회차 F2 — 끝 MAC 주인이 여럿이면 밝힌다', () => {
    expect(T.endNotes({ b: { subjectAmbiguous: 2 } })).toEqual(['B 끝 MAC 을 쓰는 서버가 인벤토리에 2대 있습니다(복제 VM 등) — 이름은 그중 하나입니다(위치와 법인이 맞는 쪽).']);
    expect(T.endNotes({ a: {}, b: { subjectAmbiguous: 1 } })).toEqual([]);
    // 반증 7회차 G6: 위치와 법인이 같은 주인으로 붙였어도 다른 법인에 같은 MAC 주인이 있으면 밝힌다
    expect(T.endNotes({ b: { subjectOthers: 1 } })).toEqual(['B 끝 MAC 을 쓰는 서버가 다른 법인 인벤토리에도 1대 있습니다(복제 VM 등) — 이름은 스위치 위치와 법인이 같은 서버입니다.']);
    expect(T.endNotes({ b: { subjectOthers: 0 } })).toEqual([]);
  });
});
