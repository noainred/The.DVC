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
  it('링크 내려감(down) — 표본 없음과 가르고 판정하지 않는다(점검 A N3)', () => {
    const d = T.portStateText({ state: 'down', samples: 0, oper: 'notPresent' });
    expect(d.label).toBe('링크 내려감');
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
    expect(ok.text).toMatch(/링크가 내려간 포트 1개는 판정하지 않았습니다/);
    expect(T.verdictText({ state: 'issue', issue: 1, ok: 0, novalue: 0, unread: 0, ports: 1, down: 2, first: { hop: 0, hostname: 'l1', port: 'Et1', drop: 1, err: 0 } }).text).toMatch(/링크가 내려간 포트 2개/);
    const all = T.verdictText({ state: 'unread', ok: 0, novalue: 0, unread: 0, issue: 0, ports: 0, down: 2 });
    expect(all.text).toMatch(/2개는 모두 링크가 내려가 있습니다/);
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
    expect(T.otherCorpNotes({ a: { otherCorp: 2 }, b: { otherCorp: { places: 0, servers: 0, corps: [] } } })).toEqual([]);
    const drop = T.otherCorpNotes({ b: { otherCorp: { places: 2, servers: 1, corps: ['JP'], kept: false } } });
    expect(drop).toEqual(['B 주소로 찾은 후보 중 다른 법인(JP)의 후보(스위치 위치 2곳 · 서버 1대)를 뺐습니다 — 같은 사설 주소를 쓰는 다른 법인 서버이거나, 법인 지정이 어긋났을 수 있습니다.']);
    const kept = T.otherCorpNotes({ b: { otherCorp: { places: 1, servers: 0, corps: ['PL'], kept: true } } });
    expect(kept[0]).toMatch(/^B 주소는 다른 법인\(PL\) 쪽에서만 찾았습니다\(스위치 위치 1곳\)/);
    expect(kept[0]).toMatch(/법인 사이 통신이거나/);
    expect(T.otherCorpNotes({ a: { otherCorp: { places: 0, servers: 3, corps: [] } } })[0]).toMatch(/^A 주소로 찾은 후보 중 다른 법인의 후보\(서버 3대\)/);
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
