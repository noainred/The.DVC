// 랙 실장도 데모(mock) 원장 — 실서비스에 남은 데모 자료 안내(2026-12-03 반증 D5 · 2026-12-04 19회차 W19-2 · W19-7 — 서버 server/test/demoRack1203.test.js ⑪).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { demoLeftText, DEMO_PLACE_NOTE, DEMO_PLACE_NOTE_RO } from './rackView.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const CORPS = [{ id: 'kr', name: '한국', writable: true }, { id: 'pl', name: '폴란드', writable: true }, { id: 'us', name: '미국', writable: false }];
const RO = CORPS.map((c) => ({ ...c, writable: false }));

describe('demoLeftText — 남은 데모 자료 안내', () => {
  it('없으면 빈 글(안내 줄을 그리지 않는다) · 전부 0 · 형식이 틀린 항목은 무시', () => {
    expect(demoLeftText(undefined, CORPS, 'kr')).toBe('');
    expect(demoLeftText([], CORPS, 'kr')).toBe('');
    expect(demoLeftText([{ corpId: 'kr', places: 0, racks: 0, rooms: 0, sites: 0 }, null, { places: 3 }], CORPS, 'kr')).toBe('');
  });
  it('지금 법인이 있으면 앞에 · 다른 법인은 이름 · 묶음별 개수로', () => {
    const t = demoLeftText([{ corpId: 'pl', places: 4 }, { corpId: 'kr', places: 12, racks: 2, rooms: 1, sites: 0 }], CORPS, 'kr');
    expect(t.startsWith('이 법인(한국) 원장에 데모(mock) 때 넣은 자료가 남아 있습니다: 장비 12대 · 랙 2개 · 전산실 1곳.')).toBe(true);
    expect(t).toContain('다른 법인에도 남아 있습니다: 폴란드(장비 4대).');
    expect(t).toContain('화면에서 ‘데모’ 표시가 붙은 것입니다');
    expect(t).toContain('장비는 이름 · 시리얼 · 모델 · 종류 · 추가 시리얼, 랙 · 전산실 · 데이터센터는 이름');
  });
  it('19회차 L19-1: 장비가 0 이어도 랙 · 전산실 · 데이터센터만 남았으면 안내한다(예전엔 장비 대수만 봐 사라졌다)', () => {
    const t = demoLeftText([{ corpId: 'kr', places: 0, racks: 1, rooms: 0, sites: 1 }], CORPS, 'kr');
    expect(t).toContain('랙 1개 · 데이터센터 1곳');
    expect(t).not.toContain('장비 0');
  });
  it('지금 법인에는 없으면 남은 법인 목록만 · 6곳부터는 줄여 쓴다 · 목록에 없는 법인은 id', () => {
    const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => ({ corpId: id, places: i + 1 }));
    const t = demoLeftText(list, CORPS, 'kr');
    expect(t.startsWith('데모(mock) 때 넣은 자료가 남은 법인: a(장비 1대) · b(장비 2대) · c(장비 3대) · d(장비 4대) · e(장비 5대) 외 2곳.')).toBe(true);
    expect(t).not.toContain('이 법인(');
  });
  it('19회차 W19-7 · 20회차 R20W-6: 고칠 수 없는 계정에는 고치는 방법 대신 관리자에게 요청하라고 말한다(법인마다 그 법인 권한으로)', () => {
    const ro = demoLeftText([{ corpId: 'kr', places: 3 }], RO, 'kr');
    expect(ro).toContain('이 계정은 이 법인 원장을 고칠 수 없습니다');
    expect(ro).not.toContain('지우고');
    // 지금 법인(미국)이 읽기 전용이어도 고칠 수 있는 다른 법인(한국)은 그 법인을 고르라고 말한다(19회차 판은 '고칠 수 없습니다' 로만 끝났다 — R20W-6)
    const usRo = demoLeftText([{ corpId: 'us', places: 3 }, { corpId: 'kr', places: 1 }], CORPS, 'us');
    expect(usRo).toContain('이 계정은 이 법인 원장을 고칠 수 없습니다');
    expect(usRo).toContain('한국 은(는) 그 법인을 고른 뒤 정리하거나 받아들이세요.');
    const rw = demoLeftText([{ corpId: 'kr', places: 3 }], CORPS, 'kr');
    expect(rw).toContain('쓰지 않는 것은 지우고');
    expect(rw).toContain('‘실제 자료로 받아들이기’');
    expect(rw).not.toContain('고칠 수 없습니다');
    expect(DEMO_PLACE_NOTE_RO).toContain('관리자에게 요청하세요');
    for (const imp of ['고치세요', '빼세요', '지우세요', '받아들이기']) expect(DEMO_PLACE_NOTE_RO).not.toContain(imp);
  });
  it('문구 규칙: 백틱 · 별표 없음(이 안내는 BoldText 로 그리지 않는다)', () => {
    for (const t of [demoLeftText([{ corpId: 'kr', places: 1 }], CORPS, 'kr'), demoLeftText([{ corpId: 'kr', places: 1 }], RO, 'kr'), DEMO_PLACE_NOTE, DEMO_PLACE_NOTE_RO]) {
      expect(t).not.toContain('`');
      expect(t).not.toContain('**');
    }
    // 상세 칸 안내는 서버가 데모로 보는 조건(db.js demoSigOf — 이름 · 시리얼 · 모델 · 종류 · 추가 시리얼)과 남기는 조건(자리 · 높이 · 면 · 메모 · 전력 · 무게)을 그대로 말한다
    //   표시는 영구다 — 넣은 값으로 되돌리거나 판을 되돌리면 다시 붙는다(20회차 R20W-10)
    expect(DEMO_PLACE_NOTE).toContain('이름 · 시리얼 · 모델 · 종류 · 추가 시리얼(있으면)을'); expect(DEMO_PLACE_NOTE).not.toContain('(·');
    expect(DEMO_PLACE_NOTE).toContain('자리 · 높이 · 면 · 메모 · 전력 · 무게만 바꾸면 남고');
    expect(DEMO_PLACE_NOTE).toContain('판을 되돌리면 다시 붙습니다');
    expect(DEMO_PLACE_NOTE).toContain('‘실제 자료로 받아들이기’');
  });
  it('화면 배선: 목록 응답의 demoLeft 를 지금 법인과 함께 넘겨 안내 줄로 그린다', () => {
    const tool = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
    expect(tool).toMatch(/const demoNotice = demoNoticeOf\(tree\.demoLeft, corps, corpId\);/);
    // 21회차 R21W-2: 안내 줄은 `DemoNoticeBar` 로 떼었다 — 그린 결과는 rackViewR21fix1205.test.jsx 가 본다
    expect(tool).toContain('<DemoNoticeBar notice={demoNotice} busy={busy} onAccept={acceptDemo} />');
  });
  it('화면 배선: 장비 버튼 배지 · 읽기 이름 · 상세 칸 안내(권한별) · 랙 · 데이터센터 · 전산실 표시(랙 종류는 없음)', () => {
    const tool = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
    expect(tool).toMatch(/\{p\.demo \? <span aria-hidden="true" style=\{DEMO_TAG\}>데모<\/span> : null\}/);
    const aria = tool.split('\n').find((l) => l.includes("aria-label={`${p.label || p.serial || '이름 없음'}, ${rack.name}"));
    expect(aria).toBeTruthy();
    expect(aria.trim().endsWith("${p.demo ? ', 데모' : ''}`}")).toBe(true);
    expect(tool).toMatch(/\{p\.demo \? <div role="note"[^>]*>\{canFix \? DEMO_PLACE_NOTE : DEMO_PLACE_NOTE_RO\}<\/div> : null\}/);
    expect(tool).toMatch(/<Detail p=\{selected\} rack=\{selRack\} edit=\{editing\} canFix=\{demoFixable\(corps, view\.corp\?\.id \?\? corpId\)\}/);   // 39회차 R39W-2: editing = edit && canEdit
    expect(tool).toMatch(/\{rack\.demo \? <span title="데모\(mock\) 때 넣은 랙"/);
    expect(tool).toMatch(/\{s\.name\}\{s\.demo \? ' \(데모\)' : ''\}<\/option>/);
    expect(tool).toContain("rooms.map((r) => [r.id, r.name, `${r.demo ? ' (데모)' : ''} · 랙 ${r.racks}`])");
    // 20회차 R20W-7: 랙 종류에는 '(데모)' 를 싣지 않는다(이름을 고칠 길이 없어 풀 수 없는 표시였다 — 서버도 types[].demo 를 싣지 않는다)
    expect(tool).not.toContain('t.demo');
  });
});
