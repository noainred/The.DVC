// v3.80 — 실제 OS · VM 성격 수동 지정(설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06 '모두 제안대로'): 화면 글 · 보내는 본문 · 쓰기 결과 판정.
//   미리 보기(바뀌는 경고 수)는 **서버 집계를 직접 불러 대조**한다 — 지정 전후 Summary 합계의 실제 변화와 같아야 한다(판정 코어 한 벌 · 웹은 세기만).
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../api.js', async (orig) => ({ ...(await orig()), fetchJson: () => new Promise(() => {}), sendJsonStatus: vi.fn() }));
const T = await import('./guestOsActualText.js');
const { writeOutcome, statusWrite } = await import('../../writeOutcome.js');
const { applianceDetail, natureBanner, supportNote, kindBadges, kindManualNote, foldKinds } = await import('../summaryOsActualText.js');
const { NaturePanel } = await import('./GuestOsNature.jsx');

const H = 3_600_000;
const NOW = Math.floor(Date.now() / H) * H;
const PROD = { name: 'Fancy Proxy', vendor: 'Acme', version: '3.1' };

describe('쓰기 결과 판정 — writeOutcome 한 벌(스냅샷 보류와 같은 규칙 · 코드 글자만 다르다)', () => {
  const O = (st, d, r) => writeOutcome(st, d, r, T.NATURE_CODES);
  it('상태가 먼저 · 판 코드 · 못 읽음 코드 · 넘겨진 응답', () => {
    expect(O(200, { ok: true, changed: 2 })).toBe('ok');
    expect(O(200, { ok: false })).toBe('refused');
    expect(O(200, null)).toBe('unknown');
    expect(O(409, { code: 'nature-changed' })).toBe('changed');
    expect(O(409, { code: 'hold-changed' })).toBe('refused', '다른 라우트의 판 코드는 판이 아니다');
    expect(O(409, { code: 'central-only' })).toBe('refused');
    expect(O(404, {})).toBe('gone');
    expect(O(400, { code: 'no-key' })).toBe('refused');
    expect(O(503, { code: 'natureUnreadable' })).toBe('refused');
    expect(O(503, { code: 'holdsUnreadable' })).toBe('unknown');
    expect(O(502, null)).toBe('unknown');
    expect(O(200, { ok: true }, true)).toBe('unknown');
  });
  it('statusWrite — 성공은 본문 · 실패는 outcome · 사람이 읽을 사유', async () => {
    const W = (r) => statusWrite(() => r, (d) => Number.isFinite(d.changed), T.NATURE_CODES).catch((e) => e);
    expect(await statusWrite(() => ({ status: 200, data: { ok: true, changed: 3 } }), (d) => Number.isFinite(d.changed), T.NATURE_CODES)).toEqual({ ok: true, changed: 3 });
    let e = await W({ status: 200, data: { ok: true } });
    expect([e.outcome, e.message]).toEqual(['unknown', '예상하지 못한 응답입니다(HTTP 200)']);
    e = await W({ status: 409, data: { ok: false, code: 'nature-changed', reason: '그 사이 다른 사람이 1대의 지정을 바꿨습니다' } });
    expect([e.outcome, e.message]).toEqual(['changed', '그 사이 다른 사람이 1대의 지정을 바꿨습니다']);
    e = await W({ status: 403, data: { error: 'forbidden' } });
    expect([e.outcome, e.message]).toEqual(['refused', '권한이 없습니다(HTTP 403 · forbidden)']);
    e = await W(Promise.reject(new Error('Failed to fetch')));
    expect([e.outcome, e.message]).toEqual(['unknown', '응답을 받지 못했습니다(Failed to fetch)']);
  });
});

describe('성격 칸 · 고르기 · 보내는 본문', () => {
  it('수동 지정 표지 · 지정자 · 자동 판정 글', () => {
    expect(T.natureText({ nature: 'appliance', manual: 'appliance', product: { name: '보안 장비', manual: true }, manualBy: 'kim', manualAt: new Date(2026, 11, 4, 9).getTime() }))
      .toEqual({ badge: '어플라이언스', text: '보안 장비', manual: true, sub: 'kim · 2026-12-04', subParts: ['kim', '2026-12-04'] });
    expect(T.natureText({ nature: 'appliance', manual: 'appliance', product: null, manualAt: new Date(2026, 11, 4, 9).getTime() }))
      .toEqual({ badge: '어플라이언스', text: '제품 이름 없음', manual: true, sub: '2026-12-04', subParts: ['2026-12-04'] }, '관리자 판본이 아니면 지정자 없이 날짜만');
    expect(T.natureText({ nature: 'general', manual: 'general', auto: 'appliance', autoProduct: PROD, manualBy: 'kim', manualAt: new Date(2026, 11, 4, 9).getTime() }))
      .toEqual({ badge: null, text: '일반 VM', manual: true, sub: '자동 판정은 어플라이언스(Fancy Proxy 3.1) · kim · 2026-12-04', subParts: ['자동 판정은 어플라이언스(Fancy Proxy 3.1)', 'kim', '2026-12-04'] });
    expect(T.natureText({ nature: 'system', manual: 'general', auto: 'appliance', manualAt: null }).badge).toBe('시스템 VM');
    // 제품 정보를 읽지 못한 VM — 일반 VM 으로 세고 있을 뿐이다(디버깅 3회차 · 서버 productUnread)
    expect(T.natureText({ nature: 'general', productUnread: true })).toEqual({ badge: null, text: '일반 VM', manual: false, sub: '제품 정보 확인 못 함', subParts: ['제품 정보 확인 못 함'] });
    expect(T.natureText({ nature: 'general' }).sub).toBe(null);
  });
  it('고를 수 없는 이유 — 고유 ID 없음 · 쓰기 범위 밖(서버가 같은 이유로 전부 거절)', () => {
    expect(T.pickBlock({ noKey: true, ro: true })).toBe('VM 고유 ID 를 읽지 못해 지정할 수 없음');
    expect(T.pickBlock({ ro: true })).toBe('쓰기 범위 밖');
    expect(T.pickBlock({ dupKey: true, ro: true })).toBe('같은 vCenter 에 고유 ID 가 겹친 VM 이 있어 지정할 수 없음', '서버 400 dup-key 와 같은 이유(5축 2회차 N4)');
    expect(T.pickBlock({})).toBe('');
    // 고유 ID 까지가 줄의 열쇠 — VM id 는 vCenter 가 다시 쓴다(디버깅 4회차: 같은 id 를 받은 다른 VM 이 고른 것으로 남아 사유가 그 VM 에 저장됐다)
    expect([T.rowKey({ vcenterId: 'vc-1', id: 'vc-1:a', uuid: 'u1' }), T.rowKey({ vcenterId: 'vc-1', id: 'vc-1:a' })]).toEqual(['vc-1\nvc-1:a\nu1', 'vc-1\nvc-1:a\n']);
    // 체크박스 이름(시안 ① aria-label) — 고를 수 없는 줄은 '선택' 이라 읽지 않는다
    expect(['', 'ro', 'noKey', 'dupKey'].map((k) => T.pickLabel({ name: 'a', ...(k ? { [k]: true } : {}) }))).toEqual(['a 선택', 'a — 쓰기 범위 밖', 'a — VM 고유 ID 를 읽지 못함', 'a — 고유 ID 가 겹친 VM 이 있음']);
    // 적어 둔 지정이 지금 쓰이지 않음 — 지정이 사라진 것처럼 보이지 않게(디버깅 3회차)
    expect(T.unusedManualText({ noKey: true, manualUnused: 'appliance' })).toBe('어플라이언스 지정이 있지만 지금은 판정에 쓰지 않음');
    expect(T.unusedManualText({ noKey: true })).toBe('');
  });
  it('본문 — 판 전제는 그 줄의 지정 판(없으면 null) · 제품 이름은 어플라이언스만 · 되돌리기는 사유를 보내지 않는다', () => {
    const rows = [{ vcenterId: 'vc-1', id: 'a', uuid: 'ua', manual: 'general', manualRev: 1700 }, { vcenterId: 'vc-2', id: 'b' }, { vcenterId: 'vc-1', id: 'c', manual: 'appliance', manualRev: null }];
    expect(T.natureBody(rows, 'appliance', ' 장비 ', '사유')).toEqual({ nature: 'appliance', product: ' 장비 ', reason: '사유',
      targets: [{ vcenterId: 'vc-1', vmId: 'a', uuid: 'ua', expectRev: 1700 }, { vcenterId: 'vc-2', vmId: 'b', expectRev: null }, { vcenterId: 'vc-1', vmId: 'c', expectRev: null }] });   // uuid — 화면이 본 VM(반증 E B2)
    expect(T.natureBody(rows, 'general', '장비', '사유').product).toBe('');
    expect(T.natureBody(rows, 'auto', '장비', '사유')).toMatchObject({ product: '', reason: '' });
    expect(T.natureListTargets([{ vcenterId: 'vc-1', uuid: 'u', rev: 9, vmName: 'x' }])).toEqual([{ vcenterId: 'vc-1', uuid: 'u', expectRev: 9 }]);
    // 화면이 보이는 OS 를 싣는다(서버 409 nature-os-changed — 오래 열어 둔 목록) · 종류를 모르거나 확실하지 않으면 싣지 않는다(디버깅 3회차)
    const os = (x) => T.natureBody([{ vcenterId: 'vc-1', id: 'a', ...x }], 'general', '', '사유').targets[0].expectOs;
    expect([os({ kind: 'centos', version: '7' }), os({ kind: 'photon', version: null }), os({ kind: null, version: '3' }), os({ kind: 'centos', version: '7', uncertain: true })]).toEqual(['centos|7|', 'photon||', undefined, undefined]);
    expect(T.natureListTargets([{ vcenterId: 'v', uuid: 'u', rev: 1, vm: { kind: 'rocky', version: '9.4' } }, { vcenterId: 'v', uuid: 'w', rev: 1, vm: null }]).map((t) => t.expectOs)).toEqual(['rocky|9.4|', undefined]);
    expect(T.defaultNature([{ nature: 'appliance' }, { nature: 'appliance' }])).toBe('general');
    expect(T.defaultNature([{ nature: 'appliance' }, { nature: 'general' }])).toBe('appliance');
  });
  it('칩 — 수동 지정 수는 지정 수(natureTotal — VM 이 사라진 지정도) · 있으면 늘 보인다(반증 E A4)', () => {
    const m = (d) => T.actualChips(d).find((c) => c.key === 'manual');
    expect(m({ counts: { all: 3, manual: 0 }, natureTotal: 2 })).toEqual({ key: 'manual', label: '수동 지정', count: 2 });
    expect(m({ counts: { all: 3, manual: 2 } }).count).toBe(2, '옛 서버(natureTotal 없음)');
    expect(m({ counts: { all: 3, manual: 0 }, natureTotal: 0 })).toBeUndefined();
    expect(m({ counts: { all: 3, manual: 0 }, natureTotal: 0, chip: 'manual' })).toBeDefined();
    // 기동 뒤 한 번도 못 읽음 — 지정 수를 모른다: '—'(null) · 칩은 보인다(지정 목록에서 이유를 본다 · 3회차 화면 확인)
    expect(m({ counts: { all: 3, manual: 0 }, natureUnreadable: true, natureNeverRead: true })).toEqual({ key: 'manual', label: '수동 지정', count: null });
  });
  it('지정 목록 — 처음부터 못 읽음이면 수를 모른다(0 이 아니다) · 빈 목록 글은 없음이 아니라 못 읽음', () => {
    expect(T.natureListBlind({ unreadable: true, neverRead: true })).toBe(true);
    expect(T.natureListBlind({ unreadable: true })).toBe(false, '읽은 적이 있으면 마지막 목록');
    expect(T.natureListBlind({ neverRead: true })).toBe(false);
    expect(T.NATURE_BLIND_EMPTY).toMatch(/읽지 못해 지정을 보여 줄 수 없습니다/);
  });
});

describe('미리 보기 글 — 서버가 VM 마다 견줘 센 out · in 그대로(판정은 서버 한 벌 · 5축 M2 · 디버깅 3회차)', () => {
  it('줄어듦 · 늘어남 · 둘 다 · 그대로 · 어플라이언스 변화', () => {
    const app = (b, a) => ({ before: { appliance: b }, after: { appliance: a } });
    const Z = { ended: 0, standardEnded: 0, notLatestMinor: 0 };
    // 시안 ① Main 의 문장 그대로(사용자 결정 2026-12-23 '시안대로')
    const say = (d, nature) => { const t = T.previewText(d, nature); return `${t.pre} ${t.lead}${t.tail ? ` — ${t.tail}` : ''}.${t.summary ? ` ${t.summary}` : ''}`; };
    expect(say({ ...app(436, 439), out: { ...Z, ended: 2, notLatestMinor: 1 }, in: Z }))
      .toBe('지정하면 지원 상태 경고에서 3대가 빠집니다 — 지원 종료 2 · 최신 마이너 아님 1. Summary 의 어플라이언스 수는 436 → 439 가 됩니다.');
    // 함대 효과 — 고른 2대가 일반 VM 이 되면 다른 VM 3대가 최신 마이너 아님(5축 재현 · 반증 E A5). 조사는 수에 맞춘다(디버깅 3회차: '0 가 됩니다')
    expect(say({ ...app(2, 0), out: Z, in: { ...Z, notLatestMinor: 3 } }, 'general'))
      .toBe('지정하면 지원 상태 경고에 3대가 들어갑니다 — 최신 마이너 아님 3. Summary 의 어플라이언스 수는 2 → 0 이 됩니다.');
    expect(say({ ...app(1, 1), out: { ...Z, ended: 1 }, in: { ...Z, notLatestMinor: 1 } })).toBe('지정하면 지원 상태 경고에서 1대가 빠지고 1대가 들어갑니다 — 빠짐 지원 종료 1 / 들어감 최신 마이너 아님 1.');
    // 같은 칸에서 3대가 빠지고 3대가 들어감 — 칸의 수는 그대로지만 '그대로' 가 아니다(디버깅 3회차: 칸의 차이로 세어 '그대로입니다' 라 했다)
    expect(say({ ...app(1, 1), out: { ...Z, ended: 3 }, in: { ...Z, ended: 3 } })).toBe('지정하면 지원 상태 경고에서 3대가 빠지고 3대가 들어갑니다 — 빠짐 지원 종료 3 / 들어감 지원 종료 3.');
    expect(say({ ...app(1, 1), out: Z, in: Z })).toBe('지정해도 지원 상태 경고 수는 그대로입니다.');
    expect(say({ ...app(1, 1), out: Z, in: Z }, 'auto')).toBe('되돌려도 지원 상태 경고 수는 그대로입니다.');
    expect(say({ ...app(436, 435), out: Z, in: { ...Z, ended: 1 } }, 'auto')).toBe('되돌리면 지원 상태 경고에 1대가 들어갑니다 — 지원 종료 1. Summary 의 어플라이언스 수는 436 → 435 가 됩니다.');
    expect(T.previewText({})).toEqual({ pre: '', lead: '', tail: '', summary: '' });
    expect(T.previewText(app(1, 2)).lead).toBe('', 'out · in 이 없으면 짐작해 말하지 않는다');
  });
  it('지금 판정 · 이름 묶음(시안 ① — a · b (AZ) · c (OC2) — 지금 판정: 일반 VM(제품 정보 없음))', () => {
    const g = (name, vc, x = {}) => ({ name, vcenterName: vc, nature: 'general', ...x });
    const rows = [g('sec-proxy-01', 'AZ'), g('sec-proxy-02', 'AZ'), g('nac-mgr-01', 'OC2')];
    expect(T.nameGroups(rows).map((x) => `${x.names.join(' · ')} (${x.vc})`).join(' · ')).toBe('sec-proxy-01 · sec-proxy-02 (AZ) · nac-mgr-01 (OC2)');
    expect(T.natureNowText(rows)).toBe('일반 VM(제품 정보 없음)');
    expect(T.natureNowText([...rows, g('log-gw', 'AZ', { nature: 'appliance', manual: 'appliance' })])).toBe('일반 VM(제품 정보 없음) 3 · 어플라이언스(수동 지정) 1');
    expect(T.natureNowText([g('x', 'A', { nature: 'appliance' })])).toBe('어플라이언스(제품 정보)');
    expect(T.natureNowText([g('x', 'A', { nature: 'system', manual: 'general' })])).toBe('시스템 VM');
    expect(T.natureNowText([g('x', 'A', { productUnread: true })])).toBe('일반 VM(제품 정보 확인 못 함)', '읽지 못한 것은 없음이 아니다(디버깅 3회차)');
    expect(T.natureNowText([g('x', 'A', { productUnread: true, manual: 'general' })])).toBe('일반 VM(수동 지정)');
  });
  it('지정 목록 셋째 줄(시안 ②) — 판정을 바꾼 지정만 · 경고에서 뺌 · 경고에 포함', () => {
    const r = (nature, auto, vm) => T.natureEffectText({ nature, auto, vm });
    expect(r('appliance', 'general', { os: 'CentOS', status: 'vendor', generalStatus: 'ended' })).toBe('지원 종료를 경고에서 뺌');
    expect(r('appliance', 'general', { os: 'Rocky', status: 'vendor', generalStatus: 'notLatestMinor' })).toBe('최신 마이너 아님을 경고에서 뺌');
    expect(r('appliance', 'general', { os: 'Rocky', status: 'vendor', generalStatus: 'supported' })).toBe('', '경고 상태가 아니었다');
    expect(r('appliance', 'appliance', { os: 'Ubuntu', status: 'vendor', generalStatus: 'standardEnded' })).toBe('', '자동 판정과 같음 — 지정이 뺀 것이 아니다');
    expect(r('general', 'appliance', { os: 'Ubuntu', status: 'standardEnded' })).toBe('경고에 포함');
    expect(r('general', 'appliance', { os: 'Ubuntu', status: 'supported' })).toBe('');
    expect(r('appliance', null, null)).toBe('');
    expect(r('appliance', 'general', { os: null, generalStatus: null })).toBe('', 'OS 미확인');
  });
  it('미리 보기 요청 본문 — 대상만(판 전제 · 사유는 저장 때)', () => {
    expect(T.naturePreviewBody([{ vcenterId: 'vc-1', id: 'a', uuid: 'u', manualRev: 3 }], 'general')).toEqual({ nature: 'general', targets: [{ vcenterId: 'vc-1', vmId: 'a' }] });
  });
});

describe('지정 칸(정적 그림) · 지정 목록 글 · Summary 칸', () => {
  it('사유가 비면 저장 단추가 잠긴다 · 상한 넘음 · 못 읽음(미리 보기는 서버 — 그림에서는 아직 없음)', () => {
    const rows = [{ vcenterId: 'vc-1', id: 'a', name: 'sec-proxy-01', nature: 'general', os: 'CentOS', status: 'ended' }];
    const h = renderToStaticMarkup(React.createElement(NaturePanel, { rows, limits: { batchMax: 500, reasonMax: 200, productMax: 100 }, blocked: '', resync: false, onDone() {}, onCancel() {} }));
    expect(h).toMatch(/선택한 VM 1대의 성격 지정/);
    expect(h).toMatch(/min-height:44px/, '누르는 곳 44px(설계 §4)');
    expect(h).toMatch(/<button[^>]*aria-disabled="true"[^>]*>1대를 어플라이언스로 지정<\/button>/);
    expect(h).toMatch(/maxLength="200"/);
    const over = renderToStaticMarkup(React.createElement(NaturePanel, { rows: [rows[0], { ...rows[0], id: 'b' }], limits: { batchMax: 1 }, blocked: T.natureSaveBlock({ natureUnreadable: true }), resync: false, onDone() {}, onCancel() {} }));
    expect(over).toMatch(/한 번에 1대까지 바꿀 수 있습니다/);
    expect(over).toMatch(/지정 파일을 읽지 못해 지금은 저장할 수 없습니다 — 고친 뒤 위의 ‘목록 다시 받기’ 를 누르면 풀립니다/);
  });
  it('저장이 막힌 이유 — 서버가 모든 저장을 거절하는 상태면 단추를 잠글 글(디버깅 3회차: 배너는 막았다 하는데 단추가 열려 있었다) · 네 화면 칸 이름', () => {
    const vm = (d) => T.natureSaveBlock(d); const li = (d) => T.natureSaveBlock(d, { list: true });
    expect([vm({}), li({}), vm({ natureAltered: 3 }), vm({ natureCorrupt: true })]).toEqual(['', '', '', ''], '바꿔 읽음 · 옆에 보존된 손상은 막지 않는다');
    expect([vm({ natureUnreadable: true }), li({ unreadable: true })]).toEqual(['지정 파일을 읽지 못해 지금은 저장할 수 없습니다', '지정 파일을 읽지 못해 지금은 저장할 수 없습니다']);
    expect([vm({ natureCorruptInPlace: true }), li({ corruptInPlace: true })]).toEqual(Array(2).fill('손상된 지정 파일이 그 자리에 있어 지금은 저장할 수 없습니다'));
    for (const k of ['OverLimit', 'Dropped']) {
      expect(vm({ [`nature${k}`]: 1 })).toBe('지정 파일에 고칠 항목이 있어 지금은 저장할 수 없습니다');
      expect(li({ [`${k[0].toLowerCase()}${k.slice(1)}`]: 1 })).toBe('지정 파일에 고칠 항목이 있어 지금은 저장할 수 없습니다');
      expect(vm({ [`nature${k}`]: 0 })).toBe('');
    }
    expect([vm({ natureIssueElsewhere: true }), li({ issueElsewhere: true })].every(Boolean)).toBe(true, '범위 밖 항목이어도 서버는 모든 저장을 거절한다');
    expect(vm({ unreadable: true })).toBe('', '목록 칸 이름은 목록 판정에만');
  });
  it('상태 글 · 수 · CSV(수식 가드 — 공용 util/csv.js)', () => {
    const rows = [
      { vcenterId: 'vc-1', uuid: 'u1', vmName: '=cmd|x', nature: 'appliance', state: 'review', why: ['osChanged', 'old'], osChange: { kind: 'after', from: 'CentOS 7', to: 'Rocky Linux 9.4', at: new Date(2026, 9, 2, 9).getTime(), prevAt: null }, reviewedAt: null, at: NOW, present: true },
      { vcenterId: 'vc-1', uuid: 'u2', vmName: 'old-fw', nature: 'general', state: 'cleanup', why: ['missing'], lastSeenAt: new Date(2026, 9, 30, 9).getTime(), at: NOW, present: false },
      { vcenterId: 'vc-1', uuid: 'u3', vmName: 'x', nature: 'appliance', state: 'unknown', why: ['unread'], present: null, osChangeUnread: true, at: NOW },
    ];
    expect(T.natureWhyText(rows[0], 365)).toEqual(['지정한 뒤 OS 가 바뀜 — CentOS 7 → Rocky Linux 9.4 (2026-10-02)', '지정한 지 1년이 넘음']);
    expect(T.natureWhyText({ ...rows[0], why: ['old'], reviewedAt: 1 }, 180)).toEqual(['마지막으로 확인한 지 180일이 넘음'], '기한은 서버 값(화면에 박지 않는다)');
    // 모르는 이유가 사유에 있으면 'vCenter 를 다 읽지 못해' 를 덧붙이지 않는다 — 그 이유가 아니다(3회차 정정: 2회차 시험이 틀린 글을 고정했다)
    expect(T.natureWhyText({ why: ['uuidUnread'], present: null }, 365)).toEqual(['이번 수집에서 VM 고유 ID 를 읽지 못해 같은 VM 인지 모름 — 그동안 이 지정을 판정에 쓰지 않음']);
    expect(T.natureWhyText({ why: ['dupKey'], present: null }, 365)).toEqual(['같은 vCenter 에 고유 ID 가 겹친 VM 이 있어 이 지정을 판정에 쓰지 않음']);
    expect(T.natureWhyText({ why: ['old', 'dupKey'], present: null, at: 1 }, 365)).toEqual(['지정한 지 1년이 넘음', '같은 vCenter 에 고유 ID 가 겹친 VM 이 있어 이 지정을 판정에 쓰지 않음']);
    expect(T.natureWhyText(rows[1])).toEqual(['VM 이 인벤토리에 없음 — 마지막으로 본 날 2026-10-30']);
    // OS 가 바뀌었는지 모름 — 저장소를 못 읽음 · 지금 OS 를 모름을 가른다(디버깅 3회차: 저장소가 멀쩡한데 '저장소를 읽지 못해' 라 했다)
    expect(T.natureWhyText(rows[2], 365)).toEqual(['vCenter 를 다 읽지 못해 VM 이 있는지 모름', '지금 OS 를 확인하지 못해 지정한 뒤 OS 가 바뀌었는지 모름']);
    expect(T.natureWhyText(rows[2], 365, { storeDown: true })[1]).toBe('OS 저장소를 읽지 못해 지정한 뒤 OS 가 바뀌었는지 확인하지 못함');
    // 4회차 — 지정 목록의 이름은 마지막으로 본 이름이다. 그 이름을 모르는 줄(기록 전에 지워진 VM)만 지정할 때의 이름이라고 밝힌다(날짜와 따로 · 함께)
    const gone = (x) => T.natureWhyText({ why: ['missing'], present: false, ...x }, 365);
    expect([gone({}), gone({ nameAtMark: true }), gone({ lastSeenAt: rows[1].lastSeenAt, nameAtMark: true }), gone({ lastSeenAt: null, nameAtMark: false })]).toEqual([
      ['VM 이 인벤토리에 없음'], ['VM 이 인벤토리에 없음 — 이름은 지정할 때의 것'], ['VM 이 인벤토리에 없음 — 마지막으로 본 날 2026-10-30 · 이름은 지정할 때의 것'], ['VM 이 인벤토리에 없음']]);
    // 4회차 — 지금 OS 는 아는데 견줄 수 없는 이름이면 '지금 OS 를 확인하지 못해' 라 하지 않는다(OS 칸에 이름이 보인다) · 저장소를 못 읽으면 까닭은 저장소다
    const apart = { why: [], osChangeUnread: true, osChangeApart: true };
    expect([T.natureWhyText(apart, 365), T.natureWhyText(apart, 365, { storeDown: true })]).toEqual([
      ['포탈이 종류를 모르는 OS 라 지정할 때 본 이름과 견줄 수 없음 — 지정한 뒤 OS 가 바뀌었는지 모름'], ['OS 저장소를 읽지 못해 지정한 뒤 OS 가 바뀌었는지 확인하지 못함']]);
    expect(T.natureWhyText({ why: [], present: null }, 365)).toEqual([], '까닭은 서버가 준 것만 — present 로 짐작해 덧붙이지 않는다');
    // 언제 바뀌었는지 아는 만큼만(서버 osChange.kind — 디버깅 3회차: 지정 직전에 올린 OS 도 '지정한 뒤' 라 단정했다)
    const at = (m, d) => new Date(2026, m - 1, d, 9).getTime();
    const ch = (kind, x = {}, r = {}) => T.natureWhyText({ why: ['osChanged'], osChange: { kind, from: 'CentOS 7', to: 'Rocky Linux 9.4', at: at(10, 2), prevAt: null, ...x }, reviewedAt: null, ...r }, 365)[0];
    expect(ch('around', { prevAt: at(9, 28) })).toBe('지정 무렵 OS 가 바뀜 — CentOS 7 → Rocky Linux 9.4 (확인 사이 2026-09-28 ~ 2026-10-02)');
    expect(ch('around')).toBe('지정 무렵 OS 가 바뀜 — CentOS 7 → Rocky Linux 9.4 (2026-10-02)');
    expect(ch('around', { prevAt: at(10, 2) })).toBe('지정 무렵 OS 가 바뀜 — CentOS 7 → Rocky Linux 9.4 (2026-10-02)', '같은 날이면 하나만');
    expect(ch('differs', { at: null })).toBe('지정할 때 본 OS 와 다름 — CentOS 7 → Rocky Linux 9.4');
    const re = { reviewedAt: at(8, 1) };   // 다시 확인한 지정은 그 확인 때와 견준 것이다
    expect([ch('after', {}, re), ch('around', {}, re), ch('differs', { at: null }, re)]).toEqual(['마지막으로 확인한 뒤 OS 가 바뀜 — CentOS 7 → Rocky Linux 9.4 (2026-10-02)',
      '마지막으로 확인한 무렵 OS 가 바뀜 — CentOS 7 → Rocky Linux 9.4 (2026-10-02)', '마지막으로 확인할 때 본 OS 와 다름 — CentOS 7 → Rocky Linux 9.4']);
    expect(['mockVc', 'restNoKey', 'productUnread', 'vcRemoved', 'sameAsAuto'].map((w) => T.natureWhyText({ why: [w] }, 365))).toEqual([['vCenter 에 접속하지 못해 데모 데이터가 보이는 중 — VM 이 있는지 모름'],
      ['vCenter 를 REST 로 읽고 있어 VM 고유 ID 를 모름 — 그동안 이 지정을 판정에 쓰지 않음'], ['제품 정보를 읽지 못해 자동 판정을 모름'], ['vCenter 가 등록에서 빠짐'], ['자동 판정과 같아짐 — 지워도 판정이 같습니다']]);
    expect(T.natureWhyText({ why: ['constructor'] }, 365)).toEqual([], '모르는 까닭은 그리지 않는다');
    // 시안 ② — 지정한 성격 두 칸은 성격별 전체(합 = 전체)
    expect(T.natureKpis(rows)).toEqual({ appliance: 2, general: 1, review: 1, osChanged: 1, old: 1, cleanup: 1, sameAsAuto: 0, missing: 1 });
    const csv = T.natureCsv(rows);
    expect(csv.startsWith('﻿vm,vcenter,uuid,')).toBe(true);
    expect(csv).toMatch(/\r\n'=cmd\|x,vc-1,u1,/);
    expect(T.natureCsv(rows, 365, { storeDown: true })).toMatch(/OS 저장소를 읽지 못해/);
    expect(T.natureCsv(rows, 365)).not.toMatch(/OS 저장소를 읽지 못해/);
  });
  it('지정 파일 배너 글 — 처음부터 못 읽었는지는 서버가 안다(5축 2회차 N6) · 손상 글 한 벌', () => {
    expect(T.natureUnreadText({ natureUnreadable: true, natureNeverRead: true })).toMatch(/포탈이 시작한 뒤 한 번도 읽지 못했습니다 — 수동 지정이 빠진 판정입니다/);
    const last = T.natureUnreadText({ natureUnreadable: true });
    expect(last).toMatch(/마지막으로 읽은 지정으로 판정합니다/);
    expect(last).not.toMatch(/한 번도/);
    expect(T.natureListUnreadText({ unreadable: true, neverRead: true })).toMatch(/한 번도 읽지 못해 지정이 하나도 보이지 않습니다/);
    expect(T.natureListUnreadText({ unreadable: true })).toMatch(/마지막으로 읽은 지정을 보여 줍니다/);
    // 손상 — 서버가 준 가장 새 보존 파일의 이름 · 날짜(지울 파일을 알게 · 반증 E 3회차 R-3) · 없으면 무늬
    const at = new Date(2026, 11, 5, 10).getTime();
    expect(T.natureCorruptText({ natureCorrupt: true, natureCorruptFile: { name: 'vm-nature-manual.json.corrupt.1764900000000', at } })).toMatch(/보존된 파일\(vm-nature-manual\.json\.corrupt\.1764900000000 · 2026-12-05\)/);
    expect(T.natureCorruptText({ corrupt: true, corruptFile: { name: 'x.corrupt.1', at } })).toMatch(/\(x\.corrupt\.1 · 2026-12-05\)/);
    expect(T.natureCorruptText({ natureCorrupt: true })).toMatch(/\(vm-nature-manual\.json\.corrupt\.\*\)/);
    expect(T.natureCorruptText({ natureCorrupt: true, natureCorruptFile: { name: 'x.corrupt.7', at: null } })).toMatch(/보존된 파일\(x\.corrupt\.7\)이/, '보존 때 시계가 틀림 — 날짜 없이 이름만(반증 E 6회차 U-3)');
    // 디버깅 1회차: 보존 파일이 남아 있는 동안 표지가 켜져 있다 — 새로 저장해도 풀리지 않으므로 그렇게 말하지 않는다
    // 디버깅 2회차: 되살리는 길(보존 파일을 고쳐 원래 이름으로)을 말한다 — '다시 지정' 만 알리면 사유 · 지정자 · 날짜를 잃는다
    expect(T.natureCorruptText({ natureCorrupt: true })).toMatch(/보존 파일을 고쳐 원래 이름\(vm-nature-manual\.json\)으로 되돌리면 지정이 돌아오고, 필요 없으면 지우면 이 알림이 사라집니다\.$/);
    expect(T.natureCorruptText({ natureCorrupt: true })).not.toMatch(/새로 저장하면|지정 목록은 비어 있습니다/);
    // 디버깅 3회차: 옮기지 못함 — 옆에 있던 옛 보존 파일 이름을 말하지 않고, 저장이 막혔다고 한다 · 그 뒤 새 지정이 있으면 '되돌리면 돌아온다' 가 아니라 '덮인다'
    for (const d of [{ natureCorrupt: true, natureCorruptInPlace: true, natureCorruptFile: { name: 'x.corrupt.1', at } }, { corrupt: true, corruptInPlace: true }]) {
      expect(T.natureCorruptText(d)).toMatch(/그 자리에 있습니다 — 손상 전의 수동 지정이 판정에서 빠졌고, 손상된 원본이 덮이지 않게 저장을 막았습니다/);
      expect(T.natureCorruptText(d)).not.toMatch(/x\.corrupt|보존된 파일\(/);
    }
    for (const d of [{ natureCorrupt: true, natureCorruptNow: 3 }, { corrupt: true, corruptNow: 3 }]) {
      expect(T.natureCorruptText(d)).toMatch(/새로 한 지정 3건이 있어, 보존 파일을 그대로 되돌리면 그 지정이 덮입니다/);
      expect(T.natureCorruptText(d)).not.toMatch(/되돌리면 지정이 돌아오고/);
    }
    expect(T.natureCorruptText({ natureCorrupt: true, natureCorruptNow: 0 })).toMatch(/되돌리면 지정이 돌아오고/);
    // 항목 문제(상한 넘침 · 읽을 수 없거나 겹친 항목) — 네 화면 한 벌(반증 E 4회차 S-4 · S-5)
    expect(T.natureFileIssueText({ natureOverLimit: 2, natureDropped: 1 })).toEqual([
      'VM 성격 지정 파일에 상한보다 많은 지정이 있어 앞의 것만 판정에 쓰고 저장을 막았습니다(넘친 2건이 지워지지 않게) — 파일을 줄이세요.',
      'VM 성격 지정 파일에 읽을 수 없거나 같은 VM 을 두 번 적은 항목 1건이 있어 판정에서 빼고 저장을 막았습니다(그 항목이 지워지지 않게) — 파일을 고치세요.',
    ]);
    expect(T.natureFileIssueText({ overLimit: 3 })).toHaveLength(1);
    expect(T.natureFileIssueText({ dropped: 4 })[0]).toMatch(/항목 4건/);
    expect(T.natureFileIssueText({ natureOverLimit: '', natureDropped: null })).toEqual([], '못 읽은 값은 0 도 수도 아니다 — 그리지 않는다');
    expect(T.natureFileIssueText({ natureAltered: 2 })).toEqual(['VM 성격 지정 파일의 항목 2건을 규칙에 맞게 고쳐 읽었습니다(긴 글 · 제어 문자 · 글자가 아닌 값 · 지정보다 앞선 확인 시각 · 모르는 칸) — 다음 저장 때 파일도 그렇게 바뀝니다.']);
    expect(T.natureFileIssueText({ altered: 1 })).toHaveLength(1);
  });
  it('Summary 배너(시안 ③) — 서버가 지정마다 하나씩 센 칸(effect)만 말한다 · 수가 모두 맞는다', () => {
    const d = (e, x = {}) => ({ natureReview: { total: Object.values(e).reduce((a, v) => a + v, 0), review: 0, afterDays: 365, effect: e, ...x } });
    const B = (e, x) => natureBanner(d(e, x));
    // 시안 문장 그대로 — 지정이 모두 경고 수를 바꿨을 때
    let b = B({ outWarn: 12, inWarn: 5 }, { review: 2 });
    expect([b.total, b.lead, b.extra, b.review]).toEqual([17, '어플라이언스로 지정 12대는 위 경고 수에서 뺐고, 일반 VM 으로 지정 5대는 경고 수에 넣었습니다.', '', 2]);
    expect(b.reviewTitle).toBe('지정 목록의 ‘다시 확인’ 과 같은 수 — 지정하거나 확인한 뒤 OS 가 바뀌었거나 1년이 넘은 지정');
    expect(B({ outWarn: 3 }).lead).toBe('어플라이언스로 지정 3대는 위 경고 수에서 뺐습니다.');
    expect(B({ inWarn: 1 }).lead).toBe('일반 VM 으로 지정 1대는 경고 수에 넣었습니다.');
    // 경고에 있던 적 없는 VM 은 '뺐다' 고 하지 않는다(디버깅 3회차)
    expect(B({ outWarn: 9, outOther: 3, inWarn: 3, inOther: 2 }).lead).toBe('어플라이언스로 지정 12대 가운데 9대는 위 경고 수에서 뺐고, 일반 VM 으로 지정 5대 가운데 3대는 경고 수에 넣었습니다.');
    expect(B({ outOther: 4 }).lead).toBe('어플라이언스로 지정 4대는 위 경고 수를 바꾸지 않았습니다.');
    expect(B({ inOther: 4 }).lead).toBe('일반 VM 으로 지정 4대는 위 경고 수를 바꾸지 않았습니다.');
    expect(B({ outOther: 4, inOther: 1 }).lead).toBe('어플라이언스로 지정 4대 · 일반 VM 으로 지정 1대는 위 경고 수를 바꾸지 않았습니다.');
    expect(B({ outWarn: 2, inOther: 1 }).lead).toBe('어플라이언스로 지정 2대는 위 경고 수에서 뺐고, 일반 VM 으로 지정 1대는 경고 수를 바꾸지 않았습니다.');
    expect(B({ outOther: 2, inWarn: 1 }).lead).toBe('어플라이언스로 지정 2대는 위 경고 수를 바꾸지 않았고, 일반 VM 으로 지정 1대는 경고 수에 넣었습니다.');
    // 나머지 — 해당하는 까닭만 수와 함께(사용자 승인 2026-12-23 의 '차이 한 줄') · 적용하지 못한 지정 · 고른 조건 밖은 '영향 없음' 이라 하지 않는다
    expect(B({ outWarn: 1, same: 2, unconfirmed: 1, productUnread: 1, gone: 3 }).extra).toBe('그 밖 7건은 판정에 영향 없음(자동 판정과 같음 2 · OS 미확인 1 · 제품 정보 확인 못 함 1 · VM 없음 3).');
    expect(B({ outWarn: 1, noKey: 2, dupKey: 1, unread: 1, mock: 1 }).extra).toBe('5건은 지금 적용하지 못함(VM 고유 ID 를 읽지 못함 2 · 고유 ID 가 겹침 1 · vCenter 를 다 읽지 못함 1 · 데모 데이터로 보이는 vCenter 1).');
    expect(B({ outWarn: 1, filtered: 4 }).extra).toBe('4건은 고른 조건 밖.');
    b = B({ same: 1, noKey: 1, filtered: 1 });
    expect([b.lead, b.extra]).toEqual(['', '1건은 판정에 영향 없음(자동 판정과 같음 1). 1건은 지금 적용하지 못함(VM 고유 ID 를 읽지 못함 1). 1건은 고른 조건 밖.']);
    expect(B({ outWarn: 0 })).toBe(null, '지정 없음 — 그리지 않는다');
    expect(natureBanner({ natureReview: { total: '', review: '' } })).toBe(null, '못 읽은 값은 0 이 아니다');
    expect(natureBanner({})).toBe(null, '옛 서버');
    expect(natureBanner({ natureReview: { total: 4, old: 1 } })).toBe(null, '칸(effect)이 없는 옛 서버 — 짐작해 말하지 않는다');
  });
  it('Summary 지원 상태 줄(시안 ③) — 수동 지정을 반영한 수 · 법인 엣지와 지정 파일을 한 번도 못 읽은 동안은 그렇게 말하지 않는다(디버깅 3회차)', () => {
    expect(supportNote({ asOf: '2026-12-01' })).toBe('확인된 VM 가운데 어플라이언스를 뺀 VM 기준(시스템 VM · 템플릿 포함) · 수동 지정을 반영한 수 · 어플라이언스는 따로 셉니다 · 지원 기준 표 2026-12-01');
    for (const x of [{ natureEdge: true }, { natureNeverRead: true }]) expect(supportNote(x)).toBe('확인된 VM 가운데 어플라이언스를 뺀 VM 기준(시스템 VM · 템플릿 포함) · 어플라이언스는 따로 셉니다 · 지원 기준 표 —');
  });
  it('Summary 어플라이언스 칸(시안 ③) — 자동 판정 424 · 수동 지정 12', () => {
    expect(applianceDetail({ appliance: 436, manual: { appliance: 12, general: 5 } })).toBe('자동 판정 424 · 수동 지정 12');
    expect(applianceDetail({ appliance: 3, manual: { appliance: 0, general: 0 } })).toBe('제품 업데이트로 올라가는 VM — OS 지원 상태를 경고로 세지 않음');
    expect(applianceDetail({ appliance: 3 })).toBe('제품 업데이트로 올라가는 VM — OS 지원 상태를 경고로 세지 않음', '옛 서버');
  });
  it('Summary 종류 행(시안 ③) — 어플라이언스 배지 뒤 수동 N · 일반 VM 으로 지정한 수 · 접힌 종류도 합으로', () => {
    expect(kindBadges({ appliance: 3, status: {}, manual: { appliance: 2, general: 0 } }).at(-1)).toMatchObject({ key: 'appliance', count: 3, note: '· 수동 2' });
    expect(kindBadges({ appliance: 3, status: {} }).at(-1).note).toBe(undefined);
    // 사용자가 고른 글 그대로('N 은') — 조사는 수를 읽는 소리로(1 일 → 은 · 2 이 → 는 · 10 십 → 은)
    expect([1, 2, 5, 10, 1200].map((general) => kindManualNote({ manual: { appliance: 0, general } }))).toEqual(['1 은', '2 는', '5 는', '10 은', '1,200 은'].map((x) => `일반 VM 으로 지정 ${x} 지원 상태 수에 포함`));
    expect(kindManualNote({})).toBe('');
    expect(kindBadges({ status: { standardEnded: 114 } })[0].text).toBe('표준 지원 종료', '시안 ③ 의 배지 — 긴 글은 점검 카드만');
    const k = (name, count, manual) => ({ kind: name, name, count, appliance: 1, status: {}, versions: [], ...(manual ? { manual } : {}) });
    const f = foldKinds({ kinds: [k('a', 9), k('b', 2, { appliance: 1, general: 2 }), k('c', 1, { appliance: 1, general: 0 })], unclassified: [{ name: 'u', count: 1, appliance: 1, manual: { appliance: 1, general: 0 } }] }, 1);
    expect(f.others.manual).toEqual({ appliance: 3, general: 2 });
  });
});

describe('Summary · 점검 카드 그리기(시안 ③ · 디버깅 3회차)', () => {
  const D = (x = {}) => ({ asOf: '2026-12-01', support: { ended: 4, standardEnded: 0, notLatestMinor: 1, appliance: 436, manual: { appliance: 12, general: 5 }, top: {} },
    natureReview: { total: 17, review: 2, afterDays: 365, effect: { outWarn: 12, inWarn: 5 } }, ...x });
  it('Summary — 배너의 수 · 다시 확인 배지 · 어플라이언스 칸 테두리 · 지원 상태 줄', async () => {
    const { __SupportCardsForTest: SupportCards } = await import('../SummaryOsActual.jsx');
    const h = renderToStaticMarkup(React.createElement(SupportCards, { data: D() }));
    expect(h).toMatch(/수동 지정 17<\/span> 어플라이언스로 지정 12대는 위 경고 수에서 뺐고, 일반 VM 으로 지정 5대는 경고 수에 넣었습니다\. <span class="badge amber"[^>]*title="지정 목록의 ‘다시 확인’ 과 같은 수[^"]*"[^>]*>다시 확인 2<\/span>/);
    expect(h).toContain('border-color:rgba(59,130,246,.55)');
    expect(h).toContain('· 수동 지정을 반영한 수 ·');
    // 시안 ③ 의 칸 — 흐린 제목(색 네모 없음) · 어플라이언스 수는 기본 색 · 유료 연장 설명은 마우스를 올리면(디버깅 4회차)
    expect(h).toMatch(/<div class="muted" style="font-size:11\.5px" title="유료 연장[^"]*">표준 지원 종료<\/div>/);
    expect(h).toMatch(/<div class="muted" style="font-size:11\.5px">어플라이언스 — 제조사 관리<\/div><div class="tabular" style="font-size:22px;font-weight:800">436<\/div>/);
    expect(h).toMatch(/style="font-size:22px;font-weight:800;color:var\(--red\)">4<\/div>/);
    const none = renderToStaticMarkup(React.createElement(SupportCards, { data: D({ natureEdge: true, natureReview: { total: 0, review: 0, afterDays: 365, effect: {} }, support: { ...D().support, manual: { appliance: 0, general: 0 } } }) }));
    expect(none).not.toMatch(/수동 지정|rgba\(59,130,246,\.55\)/);
  });
  it('종류 표 — 어플라이언스 배지와 ‘· 수동 N’ 은 한 덩어리(그 사이에서 줄이 갈리지 않는다)', async () => {
    const { __KindTableForTest: KindTable } = await import('../SummaryOsActual.jsx');
    const kind = { kind: 'centos', name: 'CentOS', count: 9, appliance: 3, status: { ended: 6 }, manual: { appliance: 2, general: 1 }, versions: [], alloc: null, configDiff: 0 };
    const h = renderToStaticMarkup(React.createElement(KindTable, { data: { classify: { kinds: [kind] }, unconfirmed: {}, support: {} }, open: {}, toggle() {} }));
    expect(h).toMatch(/<span style="display:inline-block;white-space:nowrap;margin-right:6px"><span class="badge gray"[^>]*>어플라이언스 3<\/span><span class="muted" style="font-size:11\.5px">· 수동 2<\/span><\/span>/);
    expect(h).toContain('일반 VM 으로 지정 1 은 지원 상태 수에 포함');
  });
  it('점검 카드 — 어플라이언스로 지정한 VM 이 있으면 어플라이언스 칸에 파란 테두리(시안 ③) · 없으면 그대로', async () => {
    const { ClassifyResult } = await import('./RealOsClassify.jsx');
    const s = { vms: 10, ended: 1, standardEnded: 0, notLatestMinor: 0, extendedKernel: 0, unknown: 0, minorUnknown: 0, editionUnknown: 0, prerelease: 0, supported: 5, appliance: 4, unclassified: 0 };
    const draw = (m) => renderToStaticMarkup(React.createElement(ClassifyResult, { data: { classify: { kinds: [], summary: s, unclassified: [], asOf: '2026-12-01' }, natureManual: m, natureRev: 3 } }));
    const h = draw({ appliance: 1, general: 0 });
    expect(h).toMatch(/border-color:rgba\(59,130,246,\.55\)"[^>]*><div class="label">어플라이언스 — 제조사 관리/);
    expect(draw({ appliance: 0, general: 2 })).not.toContain('rgba(59,130,246,.55)');
    expect(draw(null)).not.toContain('rgba(59,130,246,.55)');
  });
  it('점검 카드 — OS 저장소를 못 읽는 동안(서버 storeUnavailable) 어플라이언스 수가 줄어 보일 수 있다고 말한다 · 멀쩡하면 말하지 않는다(4회차)', async () => {
    const { ClassifyResult } = await import('./RealOsClassify.jsx');
    const s = { vms: 10, ended: 1, standardEnded: 0, notLatestMinor: 0, extendedKernel: 0, unknown: 0, minorUnknown: 0, editionUnknown: 0, prerelease: 0, supported: 5, appliance: 4, unclassified: 0 };
    const draw = (x) => renderToStaticMarkup(React.createElement(ClassifyResult, { data: { classify: { kinds: [], summary: s, unclassified: [], asOf: '2026-12-01' }, natureManual: null, ...x } }));
    expect(draw({ storeUnavailable: true })).toContain(`<div class="banner warn" style="margin-bottom:8px;font-size:12px;white-space:normal">${T.PROBE_STORE_DOWN_TEXT}</div>`);
    expect(T.PROBE_STORE_DOWN_TEXT).toMatch(/os-inventory\.db/); expect(T.PROBE_STORE_DOWN_TEXT).not.toMatch(/`|\*\*/);
    expect([draw({}), draw({ storeUnavailable: false })].map((h) => h.includes('os-inventory.db'))).toEqual([false, false]);
  });
});
