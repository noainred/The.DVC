// 68회차 R68W-1 · R68W-2(웹) — 비정규 IPv4 관리 주소는 링크를 만들지 않고 까닭을 말한다(서버 hostForm ⑧ 과 같은 판단) ·
//   온보딩 적용 결과는 버린 iDRAC 비밀번호 · 받지 않은 행을 말한다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { idracLinks, ipv4Noncanon, IPV4_NONCANON_NOTE, splitHost } from './bmFolders/hwText.js';
import { applyResultText } from './bmOnboardText.js';
import { canonIdracHost, NONCANON_IP_REASON } from '../../../../server/src/idrac/hostForm.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(here, p), 'utf8');

const NONCANON = ['192.168.001.010', '010.108.230.156', '0x0a.0.0.5', '0X0A.0.0.5', '10.1', '10.0.1', '4294967295', '0', '012.0.0.1', '10.0.0.0x5', '192.168.001.010:443', '0300.0250.0.1'];
const CANON = ['10.0.0.5', '10.0.0.5.', '192.168.1.10:8443', '255.255.255.255', '0.0.0.0', 'idrac-01.mgmt.example', 'IDRAC-01.example', '10.0.0.5.example', '[fe80::1]', '[2001:db8::5]:443', 'fe80::1', '1e3.example'];
// URL 이 숫자로 끝나는 이름을 IPv4 로 읽다가 실패하는 값('a10.0.0.5') — 예전에도 링크가 없었다(형식 밖 · 비정규 IPv4 아님)
const BAD = ['a10.0.0.5', '10.0.0.256', '1.2.3.4.5'];

describe('68회차 R68W-1 — 비정규 IPv4 관리 주소', () => {
  it('① 비정규 표기는 링크가 없다(웹 · ssh 모두) — 예전에는 다른 장비(192.168.1.8 등)로 붙는 링크를 만들었다', () => {
    for (const a of NONCANON) {
      expect(splitHost(a), a).not.toBeNull();
      expect(ipv4Noncanon(a), a).toBe(true);
      expect(idracLinks(a), a).toBeNull();
      expect(idracLinks(a, 'admin'), a).toBeNull();
    }
  });
  it('② 정규 표기 · 이름 · IPv6 는 예전처럼 링크가 있다(끝 점 하나 · 대문자 이름은 같은 주소)', () => {
    for (const a of CANON) {
      expect(ipv4Noncanon(a), a).toBe(false);
      const l = idracLinks(a);
      expect(l, a).not.toBeNull();
      expect(new URL(l.web).protocol).toBe('https:');
    }
    for (const a of BAD) { expect(ipv4Noncanon(a), a).toBe(false); expect(idracLinks(a), a).toBeNull(); }
    expect(idracLinks('10.0.0.5').web).toBe('https://10.0.0.5/');
    expect(idracLinks('10.0.0.5').cmd).toBe('ssh root@10.0.0.5');
  });
  it('③ 서버 hostForm ⑧ 과 같은 판단 — 같은 입력에서 웹 ipv4Noncanon ⇔ 서버 NONCANON_IP_REASON', () => {
    const extra = [];
    for (let i = 0; i < 400; i++) {   // 결정적 생성: 0 · 선행 0 · 16진 · 짧은 표기 · 끝 점
      const o = [i % 256, (i * 7) % 256, (i * 13) % 300, (i * 31) % 256];
      const f = i % 6;
      const parts = o.map((n, j) => (f === 0 && j === i % 4 ? `0${n}` : f === 1 && j === 0 ? `0x${n.toString(16)}` : String(n)));
      const s = f === 2 ? parts.slice(0, 2).join('.') : f === 3 ? `${parts.join('.')}.` : f === 4 ? String(i * 99991) : parts.join('.');
      extra.push(s);
    }
    let both = 0;
    for (const a of [...NONCANON, ...CANON, ...BAD, ...extra]) {
      const s = canonIdracHost(`https://${a}`);
      const server = s.issue === NONCANON_IP_REASON;
      if (s.issue && !server) continue;   // 서버가 다른 까닭으로 거절한 값(형식 · 포트 범위 등)은 대조 밖
      expect(ipv4Noncanon(a), a).toBe(server);
      if (server) both += 1;
    }
    expect(both).toBeGreaterThan(50);
  });
  it('④ 랙 장비 상세 · 서버 목록 주소 칸이 까닭을 말한다(배선)', () => {
    const rack = read('./RackTool.jsx');
    expect(rack).toMatch(/l\.mgmtHost && ipv4Noncanon\(l\.mgmtHost\) \? <span[^>]*>\{IPV4_NONCANON_NOTE\}<\/span>/);
    const conn = read('./bmFolders/IdracConnect.jsx');
    expect(conn).toMatch(/title=\{ipv4Noncanon\(addr\) \? IPV4_NONCANON_NOTE : '접속 주소 형식이 아닙니다'\}/);
    expect(IPV4_NONCANON_NOTE).not.toMatch(/`/);
  });
});

describe('68회차 R68W-2 — 온보딩 적용 결과', () => {
  it('① 버린 iDRAC 비밀번호 수를 말하고 주의 색이다', () => {
    const r = applyResultText({ ok: true, applied: { os: 0, idrac: 3, tags: 0, edge: 0, removed: 0, blocked: 0, idracCredDropped: 3 } });
    expect(r.tone).toBe('warn');
    expect(r.text).toMatch(/iDRAC 주소가 바뀐 3대는 저장된 iDRAC 비밀번호를 잇지 않았습니다/);
  });
  it('② 등록부가 받지 않은 행(idracSkipped)도 말한다 — 예전에는 응답에만 있었다', () => {
    const r = applyResultText({ ok: true, applied: { os: 1, idrac: 1, tags: 0, edge: 0, removed: 0, blocked: 0, idracSkipped: 2 } });
    expect(r.tone).toBe('warn');
    expect(r.text).toMatch(/iDRAC 등록부가 받지 않은 행 2/);
  });
  it('③ 평소 · 적용할 행 없음은 예전 문구 그대로', () => {
    const r = applyResultText({ ok: true, applied: { os: 1, idrac: 2, tags: 3, edge: 0, removed: 0, blocked: 0 } });
    expect(r).toEqual({ text: '적용했습니다 — OS 1 · iDRAC 2 · 엣지 배포 0 · 중앙에서 뺌 0 · 태그 3(직전 등록부 스냅샷: 설정 폴더 onboard-prev).', tone: 'ok' });
    expect(applyResultText({ ok: true, nothing: true, applied: { blocked: 2 } })).toEqual({ text: '적용할 행이 없습니다(쓸 수 없는 값과 겹쳐 막은 행 2).', tone: 'warn' });
    expect(applyResultText({ ok: true, nothing: true, applied: {} })).toEqual({ text: '적용할 행이 없습니다.', tone: 'ok' });
  });
  it('④ 화면이 이 함수를 쓴다(배선)', () => {
    const src = read('./BmOnboardPanel.jsx');
    expect(src).toMatch(/const done = applyResultText\(r, file\.name\);[^\n]*\n\s*setAp\(\{ busy: false, msg: done\.text, tone: done\.tone \}\);/);
  });
});
