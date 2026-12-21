// 랙 실장도 — 2026-12-20 48회차 R48S-1(화면 몫): 미배치 서버를 놓을 때 채우는 기본 표시 이름(`defaultLabelOf`)은
//   폭 · 보이지 않는 글자를 접은 눈으로 주소 · 서비스 태그를 판정한다 — 등록부 이름 '10.20<U+200B>.30.71' · '１０.２０.３０.７１' 은 눈에 주소인데 그대로 채워졌다
//   (서버 정리가 그것을 '10.20 .30.71' 로 저장해 조회 계정에 보였다 — 서버 몫은 rackR48fix1220).
//   R48W-1 랙 종류 창: 지우기가 가는 동안 '추가' 단추가 '추가 중…' — 누른 단추만 '…중'(`typeButtonText`) ·
//   R48W-2 겹친 두 쓰기(판 되돌리기 + 전산실 쓰기)를 보는 시험이 없었다(`++seq` → `seq` 변이가 살아 R47W-1 을 되살렸다) ·
//   R48W-3 되돌리는 동안 법인을 바꾸면 앞 법인의 응답이 새 법인의 판 기록 창을 알림 없이 닫았다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import * as S from '../../../../server/src/rack/layout.js';
import { TypesModal } from './RackTool.jsx';
import { stripComments } from '../../../../server/test/_stripComments.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8');
const strip = (t) => stripComments(t);   // 공용 주석 제거(서버 test/_stripComments.js — 정규식 두 줄 판본의 함정)

const ADDR_NAMES = ['10.20\u200b.30.71', '10.20.30\u2060.71', '\ufeff10.20.30.71', '１０.２０.３０.７１', '10.20.30.71\u200b:443', '１０．２０．３０．７１',
  'fd00:\u200b:1', '[fd00::1]\u200d:443', ' 10.20\u00ad.30.71 ', '10.20.30\u3164.71', '10\ufe0f.20.30.71'];

describe('48회차 R48S-1: 놓기 창의 기본 표시 이름', () => {
  it('보이지 않는 글자 · 전각이 낀 주소는 채우지 않는다', () => {
    for (const name of ADDR_NAMES) expect(V.defaultLabelOf({ name, serviceTag: 'ZZ0001' }), JSON.stringify(name)).toBe('');
  });
  it('서버 정리와 같은 눈 — 채우지 않은 이름은 서버가 정리하면 주소 리터럴이다', () => {
    for (const name of ADDR_NAMES) {
      const c = S.cleanText(name, 96);
      expect(/^\d{1,3}(\.\d{1,3}){3}(:\d{1,5})?$/.test(c) || /^\[?[0-9a-f:.]+\]?(:\d{1,5})?$/i.test(c), `${JSON.stringify(name)} → ${JSON.stringify(c)}`).toBe(true);
    }
  });
  it('서비스 태그 그대로(폭 · 보이지 않는 글자 · 대소문자만 다른 것)도 채우지 않는다', () => {
    expect(V.defaultLabelOf({ name: 'ＡＢＣ１２３４', serviceTag: 'ABC1234' })).toBe('');
    expect(V.defaultLabelOf({ name: 'ABC\u200b1234', serviceTag: 'abc1234' })).toBe('');
    expect(V.defaultLabelOf({ name: 'abc1234', serviceTag: ' ABC1234 ' })).toBe('');
  });
  it('주소 · 태그가 아닌 이름은 원문 그대로 채운다(정리는 서버가)', () => {
    expect(V.defaultLabelOf({ name: 'kr-esx-01\u200b', serviceTag: 'X' })).toBe('kr-esx-01\u200b');
    expect(V.defaultLabelOf({ name: 'ad01.dc1' })).toBe('ad01.dc1');
    // 53회차: 태그 대조는 글자 · 숫자만 남긴 키로 — 서버 태그 가림(구분자를 건너 맞춘다 · `textMask.js projOf`)이 이 이름을 시리얼을 가리는 판본에서 '•••' 로 가린다(48회차 '구분자가 다르면 이름' 을 바꿈)
    expect(V.defaultLabelOf({ name: 'ABC-1234', serviceTag: 'ABC1234' })).toBe('');
    expect(V.defaultLabelOf({ name: 'ABC-12345', serviceTag: 'ABC1234' })).toBe('ABC-12345');
    expect(V.defaultLabelOf({ name: '10.20 .30.71' })).toBe('');   // 49회차 R49S-1: 공백을 뺀 눈으로 본다 — 띄어 적은 주소도 채우지 않는다(48회차에는 '알려진 한계' 로 채웠다)
  });
});

describe('48회차 R48W-1: 랙 종류 창 — 누른 단추만 …중', () => {
  it('typeButtonText: 추가를 보냈을 때만 추가 중 · 지우는 그 줄만 지우는 중 · 다른 단추는 기다림 · 그대로', () => {
    const t = V.typeButtonText;
    // 49회차 R49W-1 · R49W-2: '누른 단추' 는 동작 하나(요청 + 다시 읽기)가 끝날 때까지 — saving 인자는 없어졌다
    expect(t('add', { busy: true, acting: { kind: 'add' } })).toBe('추가 중…');
    expect(t('add', { busy: true, acting: { kind: 'remove', id: 't1' } })).toBe('앞 저장을 기다리는 중…');   // R48W-1 재현 꼴
    expect(t('add', { busy: true, acting: null })).toBe('앞 저장을 기다리는 중…');                     // 다른 창 · 다른 화면의 저장
    expect(t('add', { busy: false, acting: { kind: 'add' } })).toBe('추가 중…');                     // 49회차: 요청 뒤 목록을 다시 읽는 동안도 그 동작이다(48회차 판은 '추가')
    expect(t('add', { busy: false, acting: { kind: 'remove', id: 't1' } })).toBe('앞 저장을 기다리는 중…');   // 49회차: 지운 뒤 다시 읽는 동안
    expect(t('add', { busy: false, acting: null })).toBe('추가');
    expect(t('remove', { busy: true, acting: { kind: 'remove', id: 't1' }, id: 't1' })).toBe('지우는 중…');
    expect(t('remove', { busy: false, acting: { kind: 'remove', id: 't1' }, id: 't1' })).toBe('지우는 중…');
    expect(t('remove', { busy: true, acting: { kind: 'remove', id: 't1' }, id: 't2' })).toBe('지우기');
    expect(t('remove', { busy: true, acting: { kind: 'add' }, id: 't1' })).toBe('지우기');
    expect(t('remove', { busy: false, acting: null, id: 't1' })).toBe('지우기');
  });
  it('그린 창: 다른 저장이 가는 중이면 누른 단추를 모르니 추가 중이라고 쓰지 않는다 · 잠금은 그대로', () => {
    const noop = () => {};
    const html = renderToStaticMarkup(h(TypesModal, { types: [{ id: 't1', name: 'n', heightU: 42 }], onClose: noop, onAdd: noop, onRemove: noop, busy: true, error: '' }));
    expect(html).not.toContain('추가 중…');
    expect(html).toContain('앞 저장을 기다리는 중…');
    expect(html).toMatch(/aria-disabled="true"[^>]*>지우기</);
  });
  it('배선: 두 단추는 act 로 누른 단추를 기억하고 글은 typeButtonText · 몸통은 rackView.js typesActions · 글을 직접 쓰지 않는다', () => {
    const body = strip(src.slice(src.indexOf('export function TypesModal('), src.indexOf('function VersionsModal(')));
    expect(body).toMatch(/const \[acting, setActing\] = useState\(null\);/);
    expect(body).toMatch(/const locked = typesLocked\(busy \|\| staleLocked, acting\);/);   // 53회차 R53W-1: 쓰기 뒤 목록을 못 그렸으면 잠금
    expect(body).toMatch(/const \{ act, add: addAs \} = typesActions\(\{ setActing, setName \}\);/);
    expect(body).toMatch(/const add = \(\) => addAs\(name, \(sent\) => onAdd\(sent, h\)\);/);
    expect(body).toMatch(/lockedButtonProps\(locked, \(\) => act\(\{ kind: 'remove', id: t\.id \}, \(\) => onRemove\(t\.id\)\), btn\)\}>\{typeButtonText\('remove', \{ busy, acting, id: t\.id \}\)\}/);
    expect(body).toMatch(/lockedButtonProps\(locked \|\| !name\.trim\(\), add, btnPri\)\}>\{typeButtonText\('add', \{ busy, acting \}\)\}/);
    expect(body).not.toMatch(/추가 중…|'지우는 중…'|>지우기<|setActing\(null\)|setName\(''\)/);
    expect(body).not.toMatch(/\bsaving\b/);
  });
});

describe('48회차 R48W-3: 되돌리기 응답은 그 법인을 보고 있을 때만 판 기록 창을 닫고 알린다', () => {
  it('배선: 닫기 · 알림 모두 spotVisible(법인) 아래', () => {
    // 63회차 R63W-1: 부모 몸통은 rackView.js restoredParentRun(행동은 rackViewR63fix1221) — 창 객체 · 지금 법인은 배선(restoreIo)이 넘긴다
    const tool = strip(src);
    expect(tool).toContain('onRestored={(text, forCorp, from, changed) => restoredParentRun({ text, forCorp, from, changed }, restoreIo(modal))}');   // 57회차 R57W-1 — 되돌린 창의 표지(from)도 받는다
    expect(tool).toContain('closeIfOpen: () => { if (modalRef.current === shown) setModal(null); },');
    expect(tool).toContain('corpNow: () => corpIdRef.current,');
    const view = strip(fs.readFileSync(path.join(here, 'rackView.js'), 'utf8'));
    const body = view.slice(view.indexOf('export async function restoredParentRun('), view.indexOf('export async function restoreFailedParentRun('));
    expect(body).toMatch(/if \(spotVisible\(\{ corp: forCorp \}, \{ corp: io\.corpNow\(\) \}\)\) \{ io\.closeIfOpen\(\); io\.say\('ok', text\); \}/);
    expect(body.match(/io\.closeIfOpen\(\)/g)?.length).toBe(1);   // 법인 판정 밖에서 닫지 않는다
    expect(body.match(/io\.say\(/g)?.length).toBe(1);
  });
  it('spotVisible: 다른 법인이면 거짓 · 같은 법인이면 참', () => {
    expect(V.spotVisible({ corp: 'ashburn' }, { corp: 'atlanta' })).toBe(false);
    expect(V.spotVisible({ corp: 'ashburn' }, { corp: 'ashburn' })).toBe(true);
  });
});

describe('48회차 R48W-2: 겹친 두 쓰기 — 판 되돌리기(법인) + 같은 법인 전산실 쓰기', () => {
  const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const mk = () => {
    let st = V.WRITES_IDLE; const ids = [];
    const t = V.writeTracker((b) => b.__p, (a) => { st = V.writesReducer(st, a); if (a.type === 'begin') ids.push(a.id); });
    return { t, st: () => st, ids };
  };
  const view = (readAt) => ({ room: { id: 'r1' }, corp: { id: 'seoul' }, rev: 5, readAt, racks: [], places: [] });
  const OUTCOMES = {
    success: (g) => g.open({ ok: true, rev: 6 }),
    reject: (g) => g.open({ ok: false, reason: '시작 U 는 1 이상의 정수입니다.' }),
    unchanged: (g) => g.open({ ok: true, unchanged: true }),
    throws: (g) => g.fail(new Error('Failed to fetch')),            // 결과 모름(끊김) — 59회차 R59W-2: 바꿨을 수 있음으로 센다
    rejected: (g) => g.fail(Object.assign(new Error('권한이 없습니다.'), { status: 403, body: { ok: false, reason: '권한이 없습니다.' } })),   // 서버 거절(postJson 이 던진 4xx) — 세지 않는다
  };
  for (const order of ['room-first', 'restore-first']) {
    for (const [name, finish] of Object.entries(OUTCOMES)) {
      for (const applied of [false, true]) {
        it(`${order} · 전산실 쓰기 ${name}${applied ? ' · applied(끌어 놓기)' : ''}: 다른 쓰기가 가는 동안 잠김 · 늦게 끝난 쓰기도 순번을 남긴다 · id 가 서로 다르다`, async () => {
          const w = mk(); const v0 = view(w.t.now());
          const restore = gate(); const roomW = gate();
          const pr = w.t.track({ corp: 'seoul' }, (post) => post({ op: 'version.restore', corpId: 'seoul', __p: restore.p }));
          const pw = w.t.track({ room: 'r1' }, (post) => post({ op: 'place.add', __p: roomW.p }, { applied })).catch(() => 'thrown');
          await tick();
          expect(w.ids.length).toBe(2);
          expect(new Set(w.ids).size).toBe(2);                    // 겹친 두 쓰기는 다른 id(`++seq`)
          expect(w.st().inflight.map((x) => x.id).sort()).toEqual([...w.ids].sort());
          expect(V.editOpenBlocked(v0, w.st())).toBe(true);
          if (order === 'room-first') {
            finish(roomW); await pw; await tick();
            expect(w.st().inflight.length).toBe(1);               // 되돌리기는 아직 가는 중
            expect(V.editOpenBlocked(v0, w.st())).toBe(true);
            restore.open({ ok: true, restoredFrom: 2, latestId: 4 }); await pr; await tick();
          } else {
            restore.open({ ok: true, restoredFrom: 2, latestId: 4 }); await pr; await tick();
            expect(w.st().inflight.length).toBe(1);               // 전산실 쓰기는 아직 가는 중
            expect(V.editOpenBlocked(v0, w.st())).toBe(true);
            expect(V.editOpenBlocked(view(w.t.now()), w.st())).toBe(true);   // 되돌리기 뒤에 읽어도 전산실 쓰기가 가는 중이면 잠김
            finish(roomW); await pw; await tick();
          }
          expect(w.st().inflight).toEqual([]);
          expect(w.st().done['corp:seoul']).toBeGreaterThan(v0.readAt);   // 되돌리기(바뀜)는 어느 순서로 끝나도 남는다
          const roomChanged = (name === 'success' && !applied) || name === 'throws';   // 59회차: 결과를 모르는 throw 는 applied 여도 남긴다(화면 반영은 응답 뒤)
          expect(w.st().done['room:r1'] !== undefined).toBe(roomChanged);
          expect(V.editOpenBlocked(v0, w.st())).toBe(true);        // 옛 자료로는 열지 않는다(되돌리기가 값을 바꿨다)
          expect(V.editOpenBlocked(view(w.t.now()), w.st())).toBe(false);   // 둘 다 끝난 뒤 보낸 조회로 풀린다
        });
      }
    }
  }
  it('versionRestoreRun 을 지난 되돌리기 + 거절된 전산실 쓰기(W 재현 순서): 되돌리는 동안 · 응답 뒤 다시 불러오기 전 내내 잠김', async () => {
    const w = mk(); const v0 = view(w.t.now());
    const reply = gate(); const roomW = gate();
    const io = {
      post: (body) => w.t.track({ corp: body?.corpId }, (post) => post({ ...body, __p: reply.p })),
      reload: async () => ({ versions: [] }), setBusy: () => {}, setMsg: () => {}, setConfirm: () => {}, refreshDetail: () => {}, clearPick: () => {},
      onRestored: () => {}, onFailed: () => {},
    };
    const seen = [];
    const run = V.versionRestoreRun({ corpId: 'seoul', versionId: 2, latestId: 3 }, io);
    await tick(); seen.push(V.editOpenBlocked(v0, w.st()));
    const pw = w.t.track({ room: 'r1' }, (post) => post({ op: 'place.add', __p: roomW.p }));
    roomW.open({ ok: false, reason: '시작 U 는 1 이상의 정수입니다.' }); await pw; await tick();
    seen.push(V.editOpenBlocked(v0, w.st()));
    reply.open({ ok: true, restoredFrom: 2, latestId: 4 }); await run; await tick();
    seen.push(V.editOpenBlocked(v0, w.st()));
    seen.push(V.editOpenBlocked(view(w.t.now()), w.st()));
    expect(seen).toEqual([true, true, true, false]);   // W 변이 판(`seq`)은 [true, false, false, false]
  });
});
