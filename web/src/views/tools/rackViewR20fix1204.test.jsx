// 랙 실장도 20회차(전체 디버깅 2회차) 화면 수정의 회귀 — 함수 시험 + 컴포넌트 렌더(배선을 소스 글자가 아니라 그린 결과로 — R20W-4 변이 M9 · M10 이 소스 대조를 통과했다).
//   R20W-1 실제 자료로 받아들이기 · R20W-3 상세 칸 권한 = 법인 쓰기 권한 · R20W-6 법인마다 문장 · R20W-8 전산실 꼬리는 말줄임 밖 · R20W-9 미배치 셀 수 없음 ·
//   R20W-10 상세 칸 문구 · R20S-3 재료 못 읽음 이유(registryGaps) · 판 기록 창은 법인마다 새로(key).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import { Seg, Detail } from './RackTool.jsx';

const h = React.createElement;
const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const TOOL = strip(fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8'));
const CORPS = [{ id: 'kr', name: '한국', writable: true }, { id: 'pl', name: '폴란드', writable: true }, { id: 'us', name: '미국', writable: false }];
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

describe('R20W-1 · R20W-6: 남은 데모 안내 — 법인마다 그 법인 권한으로 · 받아들이기 단추는 지금 법인이 쓰기 가능할 때만', () => {
  it('지금 법인이 남은 법인이고 쓰기 가능 → 받아들이기 대상 = 지금 법인', () => {
    const n = V.demoNoticeOf([{ corpId: 'kr', racks: 2 }], CORPS, 'kr');
    expect(n.accept).toEqual({ corpId: 'kr', name: '한국' });
    expect(n.text).toContain('‘실제 자료로 받아들이기’ 로 그 법인의 표시를 한 번에 지웁니다(원장 내용은 바뀌지 않습니다)');
    expect(n.text).not.toContain('고칠 수 없습니다');
  });
  it('지금 법인이 읽기 전용 → 단추 없음 · 이 법인은 요청 · 고칠 수 있는 다른 법인은 그 법인을 고르라고', () => {
    const n = V.demoNoticeOf([{ corpId: 'us', places: 1 }, { corpId: 'pl', places: 2 }], CORPS, 'us');
    expect(n.accept).toBe(null);
    expect(n.text).toContain('이 계정은 이 법인 원장을 고칠 수 없습니다');
    expect(n.text).toContain('폴란드 은(는) 그 법인을 고른 뒤 정리하거나 받아들이세요.');
  });
  it('지금 법인에 없으면 단추 없음 · ‘이 법인’ 이라 하지 않는다(R20W-6 재현 — 19회차 판은 남은 곳이 다른 법인인데 ‘이 법인’ 이라 했다)', () => {
    const n = V.demoNoticeOf([{ corpId: 'pl', places: 1 }, { corpId: 'us', places: 2 }], CORPS, 'kr');
    expect(n.accept).toBe(null);
    expect(n.text).not.toContain('이 법인');
    expect(n.text).toContain('폴란드 은(는) 그 법인을 고른 뒤 정리하거나 받아들이세요.');
    expect(n.text).toContain('미국 은(는) 이 계정이 고칠 수 없습니다 — 그 법인 원장을 고칠 수 있는 관리자에게 요청하세요.');
    expect(n.text).toContain('쓰지 않는 것은 지우고');   // 고칠 수 있는 법인이 하나라도 있으면 방법을 말한다(R20W-4 변이 M2 · M3)
    const allRo = V.demoNoticeOf([{ corpId: 'us', places: 2 }], CORPS, 'kr');
    expect(allRo.text).not.toContain('쓰지 않는 것은 지우고');   // 아무 데도 못 고치면 방법을 말하지 않는다
    expect(allRo.text).not.toContain('받아들이기');
    expect(allRo.text).toContain('미국 은(는) 이 계정이 고칠 수 없습니다');
  });
  it('이름은 5곳까지 · 그 뒤는 ‘외 N곳’ · 없으면 null · demoLeftText 는 글만', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id, name: id.toUpperCase(), writable: true }));
    const n = V.demoNoticeOf(many.map((c) => ({ corpId: c.id, places: 1 })), many, 'zz');
    expect(n.text).toContain('A · B · C · D · E 외 2곳 은(는) 그 법인을 고른 뒤');
    expect(V.demoNoticeOf([], CORPS, 'kr')).toBe(null);
    expect(V.demoLeftText([{ corpId: 'kr', places: 1 }], CORPS, 'kr')).toBe(V.demoNoticeOf([{ corpId: 'kr', places: 1 }], CORPS, 'kr').text);
    expect(V.demoLeftText(null, CORPS, 'kr')).toBe('');
  });
  it('확인 글은 법인 이름 · 원장 내용이 바뀌지 않음 · 정리 대상에서 빠짐 · 되돌릴 수 없음을 말한다', () => {
    const t = V.demoAcceptConfirmText('한국');
    expect(t).toContain('‘한국’ 원장의');   // 31회차 R31W-4: 이름 뒤에 '법인' 을 덧붙이지 않는다(‘Ashburn 법인’ 법인 — rackViewR31fix1208)
    expect(t).toContain('원장 내용(이름 · 시리얼 · 배치)은 바뀌지 않고');
    expect(t).toContain('실서비스 정리 대상에서도 빠집니다');
    expect(t).toContain('되돌릴 수 없습니다');
  });
  it('배선: 단추는 지금 법인 accept 일 때만 · 확인 뒤 demo.accept · 끝나면 목록 · 전산실을 다시', () => {
    // 21회차 R21W-2: 단추는 `DemoNoticeBar` 가 그린다(그린 결과 · 누르면 넘기는 대상 — rackViewR21fix1205.test.jsx)
    expect(TOOL).toContain('<DemoNoticeBar notice={demoNotice} busy={busy} onAccept={acceptDemo} />');
    expect(TOOL).toContain('if (!window.confirm(demoAcceptConfirmText(a.name))) return;');
    // 21회차 R21W-2(WM1 이 살아남았다): 옵션 전체 — 알림 대상 법인(corpId)이 빠지면 요청 중 다른 법인으로 옮겨도 그 화면에 성공 알림이 떴다
    //   63회차 R63W-1: 쓰기는 write 하나(rackView.js writeThenReload) — 끝나면 다시 읽기는 연산 표(받아들이기 = 전산실 + 목록)
    expect(TOOL).toContain("await write({ op: 'demo.accept', corpId: a.corpId }, { okText: demoAcceptDoneText(a.name), closeModal: false });");   // 대상 법인은 보낼 연산에서(64회차 R64W-2 writeTargetOpts)
    expect(V.RELOAD_AFTER_OP['demo.accept']).toBe('room');
  });
});

describe('R20W-3 · R20W-10: 상세 칸 데모 안내 — 법인 쓰기 권한 하나로 · 그린 결과', () => {
  const p = { id: 'p1', kind: 'other', label: 'PP-1', face: 'full', uStart: 3, uSize: 1, demo: true };
  const rack = { id: 'k1', name: 'A01', heightU: 42 };
  it('demoFixable — 그 법인의 writable(없는 법인 · 빈 목록은 false)', () => {
    expect(V.demoFixable(CORPS, 'kr')).toBe(true);
    expect(V.demoFixable(CORPS, 'us')).toBe(false);
    expect(V.demoFixable(CORPS, 'zz')).toBe(false);
    expect(V.demoFixable(null, 'kr')).toBe(false);
  });
  it('canFix 면 고치는 법(DEMO_PLACE_NOTE) · 아니면 요청 글(DEMO_PLACE_NOTE_RO) — 컴포넌트가 실제로 그 글을 그린다(R20W-4 M9: canFix 무시가 소스 대조를 통과했다)', () => {
    const rw = text(renderToStaticMarkup(h(Detail, { p, rack, edit: false, canFix: true, onEdit: () => {} })));
    const ro = text(renderToStaticMarkup(h(Detail, { p, rack, edit: false, canFix: false, onEdit: () => {} })));
    expect(rw).toContain(V.DEMO_PLACE_NOTE);
    expect(rw).not.toContain(V.DEMO_PLACE_NOTE_RO);
    expect(ro).toContain(V.DEMO_PLACE_NOTE_RO);
    expect(ro).not.toContain(V.DEMO_PLACE_NOTE);
    const plain = text(renderToStaticMarkup(h(Detail, { p: { ...p, demo: false }, rack, edit: false, canFix: true, onEdit: () => {} })));
    expect(plain).not.toContain('데모(mock)');
  });
  it('배선: 상세 칸 canFix = 그 전산실 법인의 쓰기 권한(낡은 화면에서 꺼지는 canEdit 이 아니다)', () => {
    expect(TOOL).toContain('canFix={demoFixable(corps, view.corp?.id ?? corpId)}');
    expect(TOOL).not.toContain('canFix={canEdit}');
  });
  it('연결 여부를 가를 수 없음(unknown) 줄은 재료 글 상수', () => {
    const html = text(renderToStaticMarkup(h(Detail, { p: { ...p, kind: 'server', demo: false, linkState: 'unknown', serial: 'ABC1234' }, rack, edit: false, canFix: false, onEdit: () => {} })));
    expect(html).toContain(V.LINK_UNKNOWN_TEXT);
  });
});

describe('R20W-8: 전산실 묶음 — 말줄임은 이름만 · 꼬리(‘(데모) · 랙 N’)는 밖에', () => {
  const long = '아주긴전산실이름'.repeat(8);
  const html = renderToStaticMarkup(h(Seg, { label: '전산실', wrap: true, value: 'r1', onChange: () => {}, items: [['r1', long, ' (데모) · 랙 3'], ['r2', '짧은 방', ' · 랙 1']] }));
  it('이름 칸(span)에만 말줄임 · 꼬리는 따로 span(줄지 않음 · 앞 공백 지킴) · title 은 전체', () => {
    expect(html).toMatch(new RegExp(`<span style="min-width:0;overflow:hidden;text-overflow:ellipsis">${long}</span><span style="flex:0 0 auto;white-space:pre"> \\(데모\\) · 랙 3</span>`));
    expect(html).toContain(`title="${long} (데모) · 랙 3"`);
    expect(html).not.toMatch(/<button[^>]*text-overflow:ellipsis/);   // 버튼 통째 말줄임이 아니다(꼬리가 가려졌다)
  });
  it('묶음은 줄바꿈(flex-wrap) · 버튼은 줄 폭에서 줄어든다(R20W-4 M10 — 묶음 flexWrap 을 지워도 소스 대조가 통과했다)', () => {
    expect(html).toMatch(/<div style="[^"]*flex-wrap:wrap;max-width:100%" role="group" aria-label="전산실">/);
    expect(html).toMatch(/<button type="button" title="[^"]*" aria-pressed="true" style="[^"]*max-width:100%;min-width:0;display:inline-flex/);
  });
  it('wrap 이 아닌 묶음은 예전처럼 글 하나(꼬리를 붙여)', () => {
    const plain = renderToStaticMarkup(h(Seg, { label: '면', value: 'a', onChange: () => {}, items: [['a', '전면'], ['b', '후', '면']] }));
    expect(text(plain)).toBe('전면후면');
    expect(plain).not.toContain('title=');
  });
});

describe('R20S-3 · R20W-9: 서버 목록 재료를 다 읽지 못함', () => {
  it('이유는 서버가 싣는 registryGaps — 없으면(옛 서버) iDRAC 등록부', () => {
    expect(V.registryGapsText({ registryGaps: ['수집 서버(엣지)가 보고한 서버 목록(포탈이 켜진 뒤 아직 받지 못함)', 'iDRAC 스캔 대역'] }))
      .toBe('수집 서버(엣지)가 보고한 서버 목록(포탈이 켜진 뒤 아직 받지 못함) · iDRAC 스캔 대역');
    expect(V.registryGapsText({})).toBe('iDRAC 등록부');
    expect(V.registryGapsText({ registryGaps: [null, '', 3] })).toBe('iDRAC 등록부');
    const t = V.registryUnreadableText({ registryGaps: ['vCenter 첫 수집(아직 끝나지 않음)'] });
    expect(t.startsWith('서버 목록 재료(vCenter 첫 수집(아직 끝나지 않음))를 다 읽지 못해')).toBe(true);
    expect(t).toContain('원장(랙 · 장비 배치)은 그대로입니다');
  });
  it('unplacedMode — 미배치 수가 null 이면 unknown(조회 계정의 ‘대수만’ · 관리자의 빈 목록 대신) · 표식 없는 옛 응답은 예전대로', () => {
    expect(V.unplacedMode({ unplacedTotal: null, unplacedListed: false })).toBe('unknown');
    expect(V.unplacedMode({ unplacedTotal: null, unplacedListed: true, unplaced: [] })).toBe('unknown');
    expect(V.unplacedMode({ unplacedTotal: 0, unplacedListed: false })).toBe('count');
    expect(V.unplacedMode({ unplaced: [] })).toBe('list');
  });
  it('배선: 미배치 칸 unknown 이면 안내 한 줄 · 머리 오른쪽도 ‘끌어 놓기’ 대신 못 읽음 · 타일 부제 상수', () => {
    expect(TOOL).toContain("{unplacedMode(view) === 'unknown' ? <div role=\"status\" style={{ padding: '8px 14px', fontSize: 12, color: '#fde68a', borderTop: '1px solid var(--border-soft)' }}>{UNPLACED_UNKNOWN_TEXT}</div> : unplacedMode(view) === 'list' ? (<>");
    expect(TOOL).toContain("{unplacedMode(view) === 'unknown' ? UNPLACED_UNKNOWN_SUB : editing ? '랙으로 끌어 놓기' : 'iDRAC 등록 · 원장에 없음'}");   // 39회차 R39W-2: 편집 판정은 editing 한 값
    expect(TOOL).toContain("s={sum.unplaced == null ? UNPLACED_UNKNOWN_SUB : 'iDRAC 등록 · 원장에 없음'}");
  });
});

describe('판 기록 창 — 판 번호가 법인별 순번이라 법인이 바뀌면 창 상태를 새로', () => {
  it('VersionsModal 에 key={corpId}(고른 번호가 다른 법인의 같은 번호 판을 가리키지 않게)', () => {
    expect(TOOL).toContain('<VersionsModal key={corpId} corpId={corpId}');
  });
});

describe('안내 줄 문장 순서', () => {
  it('이 법인은 못 고치고 다른 법인은 고칠 수 있으면 — 못 고친다는 말이 고치는 방법보다 앞(방법이 이 법인 몫으로 읽히지 않게)', () => {
    const corps = [{ id: 'kr', name: 'KR', writable: false }, { id: 'us', name: 'US', writable: true }];
    const t = V.demoNoticeOf([{ corpId: 'kr', places: 1 }, { corpId: 'us', places: 1 }], corps, 'kr').text;
    const ro = t.indexOf('이 계정은 이 법인 원장을 고칠 수 없습니다'); const how = t.indexOf('쓰지 않는 것은 지우고'); const other = t.indexOf('US 은(는) 그 법인을 고른 뒤');
    expect(ro).toBeGreaterThan(-1); expect(how).toBeGreaterThan(ro); expect(other).toBeGreaterThan(how);
  });
});

describe('문구 규칙 — 백틱 · 별표 없음', () => {
  it('새 글 전부', () => {
    const all = [V.DEMO_PLACE_NOTE, V.DEMO_PLACE_NOTE_RO, V.demoAcceptConfirmText('X'), V.registryUnreadableText({}), V.UNPLACED_UNKNOWN_SUB, V.UNPLACED_UNKNOWN_TEXT, V.LINK_UNKNOWN_TEXT,
      V.demoNoticeOf([{ corpId: 'kr', places: 1 }, { corpId: 'us', places: 1 }], CORPS, 'pl').text];
    for (const t of all) { expect(t).not.toContain('`'); expect(t).not.toContain('**'); }
  });
});
