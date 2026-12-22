// 랙 실장도 — 2026-12-22 69회차(68회차 수정분 반증) W 축 수정의 회귀(웹 쪽 — 서버는 server/test/rackR69W1fix1221 · rackR69W2fix1221).
//   R69W-3: iDRAC 상세 창의 접속 링크 두 곳이 비정규 IPv4 를 그대로 https:// 로 만들어 다른 장비로 보냈다. R69W-2 · R69W-1: 적용 결과 · 보관 목록 문구.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { idracHostView } from '../idrac/idracHostView.js';
import { idracLinks, IPV4_NONCANON_NOTE } from './bmFolders/hwText.js';
import { applyResultText, edgeReceivedText, edgeSyncText, heldStateText } from './bmOnboardText.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (p) => fs.readFileSync(path.join(HERE, p), 'utf8');

describe('69회차 R69W-3 — iDRAC 상세 창의 접속 주소', () => {
  it('① 비정규 IPv4 는 글자만 · 까닭 — 스킴 · 포트 · 경로 · 사용자 정보가 붙어도 · 전각 숫자도', () => {
    for (const h of ['192.168.001.010', 'https://192.168.001.010', 'http://010.0.0.5:8443', '0x0a000005', '10.5', '167772165', '10.0.0.05',
      'https://010.0.0.5/restgui/start.html', 'https://root@010.0.0.5', '010.0.0.5\\x', '１０.0.0.5', '10。0。0。5']) {
      const v = idracHostView(h);
      expect(v.web, h).toBe(''); expect(v.note, h).toBe(IPV4_NONCANON_NOTE); expect(v.text, h).not.toBe('');
    }
  });
  it('② 정규 주소 · 이름 · IPv6 는 예전 링크 그대로(스킴 · 끝 빗금만 뗀다)', () => {
    for (const [h, web] of [['10.0.0.5', 'https://10.0.0.5'], ['https://10.0.0.5/', 'https://10.0.0.5'], ['http://10.0.0.5:8443//', 'https://10.0.0.5:8443'], ['idrac-1.mgmt.example', 'https://idrac-1.mgmt.example'],
      ['https://IDRAC_1.mgmt', 'https://IDRAC_1.mgmt'], ['[fd00::5]:443', 'https://[fd00::5]:443'], ['10.0.0.5.', 'https://10.0.0.5.'], ['10.0.0.5/restgui', 'https://10.0.0.5/restgui'], ['root@10.0.0.5', 'https://root@10.0.0.5']]) {
      expect(idracHostView(h), h).toEqual({ text: web.slice(8), web, note: '' });
    }
  });
  it('③ 주소 없음 · URL 로 읽히지 않는 글자는 링크를 만들지 않는다', () => {
    for (const h of [null, undefined, '', 'https://', '/']) expect(idracHostView(h)).toEqual({ text: '', web: '', note: '' });
    for (const h of ['a b', 'host:99999', '[zz]']) expect(idracHostView(h).web, h).toBe('');
  });
  it('④ 같은 저장값에 랙 · 서버 폴더가 링크를 만들지 않으면(비정규) 이 창도 만들지 않는다', () => {
    let x = 20261222; const rnd = () => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return x / 4294967296; };
    const oct = () => ['0', '1', '10', '010', '08', '255', '0x1f', '001'][Math.floor(rnd() * 8)];
    let bad = 0;
    for (let i = 0; i < 3000; i += 1) {
      const h = Array.from({ length: 1 + Math.floor(rnd() * 4) }, oct).join('.') + (rnd() < 0.3 ? ':443' : '');
      const v = idracHostView(h);
      if (v.note) { bad += 1; expect(idracLinks(h), h).toBe(null); } else if (idracLinks(h)) expect(v.web, h).toBe(`https://${h}`);
    }
    expect(bad).toBeGreaterThan(500);
  });
  it('⑤ 배선 — 창의 두 자리가 이 함수만 쓴다(글자를 이어 붙인 https:// 가 남지 않는다)', () => {
    const s = src('../idrac/IdracDetailModal.jsx'); const c = src('../idrac/IdracAddr.jsx');   // 70회차 R70W-9: 그려 보는 시험을 위해 조각으로 나눴다(rackR70Wfix1222)
    for (const n of ['Badge', 'Cell', 'Note']) expect(s).toMatch(new RegExp(`<IdracAddr${n} host=\\{vh\\?\\.idracHost\\} />`));
    expect(s.match(/vh\?\.idracHost/g)).toHaveLength(3);   // 주소를 따로 읽는 자리가 없다
    for (const x of [s, c]) expect(x).not.toMatch(/`https:\/\/\$\{/);
    expect(c.match(/= idracHostView\(host\)/g)).toHaveLength(3); expect(c.match(/href=\{web\}/g)).toHaveLength(2);
  });
});

describe('69회차 R69W-1 · R69W-2 — 온보딩 적용 결과 · 보관 목록', () => {
  const base = { ok: true, applied: { os: 3, idrac: 1, tags: 0, edge: 0, removed: 0, blocked: 0 } };
  const withA = (a) => ({ ...base, applied: { ...base.applied, ...a } });
  it('① 버린 OS 인증 수를 말하고 주의 색이다 · iDRAC 것과 함께 · 없으면 예전 문구', () => {
    const r = applyResultText(withA({ osCredDropped: 2 }));
    expect(r.tone).toBe('warn'); expect(r.text).toMatch(/OS 접속처\(주소 · 포트 · 계정\)가 바뀐 2대/);
    const b = applyResultText(withA({ osCredDropped: 2, idracCredDropped: 1 }));
    expect(b.text).toMatch(/1대는 저장된 iDRAC 비밀번호/); expect(b.text).toMatch(/바뀐 2대는 저장된 비밀번호/);
    const n = applyResultText(base); expect(n.tone).toBe('ok'); expect(n.text).not.toMatch(/주의|보관/);
  });
  it('② 옮긴 중앙 등록은 보관 중이라고 말한다(지웠다고 하지 않는다) — 정상 동작이라 주의 색은 아니다', () => {
    const r = applyResultText(withA({ edge: 4, removed: 6, held: 4 }));
    expect(r.tone).toBe('ok'); expect(r.text).toMatch(/엣지로 옮긴 4대의 중앙 등록은 보관 중입니다/);
  });
  it('③ 보관 상태 — 배포에서 뺐으면 되살리기 단추 · 거부가 있으면 그 수 · 모르는 수는 0 으로 말하지 않는다', () => {
    const A = (o) => [{ agent: 'Edge-A', inSync: true, ...o }];
    expect(heldStateText({ agent: 'edge-a', onRow: false }, [])).toMatchObject({ canRestore: true, tone: 'warn' });
    const bad = heldStateText({ agent: 'edge-a', onRow: true }, A({ applied: { rejected: 2 } }));
    expect(bad).toMatchObject({ canRestore: false, tone: 'bad' }); expect(bad.text).toMatch(/2행을 거부/);
    for (const o of [{ applied: { rejected: null } }, { applied: null }, { inSync: false, applied: { rejected: 2 } }]) expect(heldStateText({ agent: 'edge-a', onRow: true }, A(o)).tone).toBe('muted');
    expect(heldStateText({ agent: 'edge-a' }, [])).toMatchObject({ canRestore: true });
  });
  it('④ 배선 — 화면이 보관 목록 · 되살리기 라우트 · 못 읽음 안내를 그린다', () => {
    const s = src('BmOnboardPanel.jsx');
    expect(s).toMatch(/heldStateText\(h, agents\)/); expect(s).toMatch(/restoreHeldFlow\(name, \{ ask: \(q\) => window\.confirm\(q\), post: \(n\) => postJson\('\/tools\/bm-usage\/onboard\/held\/restore', \{ name: n \}\) \}\)/); expect(s).toMatch(/<HeldList held=\{held\} agents=\{agents\} onRestore=\{restore\} busy=\{busy\} \/>/); expect(s).toMatch(/window\.confirm\(edgeRemoveAsk\(agent, name, held\)\)/); expect(s).toMatch(/st\.resp\?\.heldUnreadable/);
    // 그리드 자식이라 min-width 가 없으면 640px 표가 400px 화면을 298px 넘치게 한다(Chromium 실측)
    expect(s).toMatch(/className="bmob-held"/); expect(src('bmOnboard.css')).toMatch(/\.bmob-held\s*\{\s*min-width:\s*0;/);
  });
  it('⑥ 엣지 포탈은 받은 결과 · 거부한 행을 말한다(중앙이 그리로 안내한다) · 못 읽음 · 모름은 0 이 아니고 · 받은 적이 없으면 그리지 않는다', () => {
    expect(edgeReceivedText(null)).toBe(null); expect(edgeReceivedText({ at: null, applied: null, rejected: null, removed: null, rejects: [] })).toBe(null);
    expect(edgeReceivedText({ unread: true, at: null })).toMatchObject({ tone: 'bad' }); expect(edgeReceivedText({ unread: true }).text).toMatch(/모릅니다/);
    expect(edgeReceivedText({ at: 1, applied: 3, rejected: 2, removed: 0 })).toEqual({ tone: 'bad', text: '적용 3 · 거부 2 · 지움 0' });
    expect(edgeReceivedText({ at: 1, applied: 3, rejected: 0, removed: 0 }).tone).toBe('ok');
    expect(edgeReceivedText({ at: 1, applied: null, rejected: null, removed: null })).toEqual({ tone: 'warn', text: '적용 — · 거부 — · 지움 —' });
    const s = src('BmOnboardPanel.jsx'); expect(s).toMatch(/if \(st\.resp\?\.edge\) return <EdgeReceived r=\{st\.resp\.received\} \/>/); expect(s).toMatch(/edgeReceivedText\(r\)/);
  });
  it('⑤ 엣지가 거부한 행이 있으면 초록 ‘반영됨’ 으로만 말하지 않는다 · 수를 모르면 예전 문구 · 아직 반영 전이면 앞 판의 거부 수를 쓰지 않는다', () => {
    const now = Date.UTC(2026, 11, 22);
    const bad = edgeSyncText({ pulledAt: now, inSync: true, applied: { ok: 3, rejected: 2 } }, now);
    expect(bad.tone).toBe('bad'); expect(bad.text).toMatch(/2행은 엣지가 거부/);
    for (const applied of [undefined, null, { rejected: null }, { rejected: 0 }]) expect(edgeSyncText({ pulledAt: now, inSync: true, applied }, now)).toEqual({ tone: 'ok', text: '반영됨' });
    expect(edgeSyncText({ pulledAt: now, inSync: false, applied: { rejected: 2 } }, now).tone).toBe('warn');
  });
});
