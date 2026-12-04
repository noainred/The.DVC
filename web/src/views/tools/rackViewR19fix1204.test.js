// 랙 실장도 19회차(전체 디버깅 1회차) 화면 수정의 회귀 —
//   S19-1 iDRAC 등록부를 못 읽음: 이어지지 않은 서버는 '못 읽음'(연결 안 됨으로 단정하지 않는다) · 미배치 수는 '—'(0 으로 쓰지 않는다) · 안내 줄
//   W19-3 알림 줄 넘침(400px) · W19-4 전산실 묶음 버튼 잘림 · W19-5 엑셀 파일 이름은 서버가 · W19-6 IPv6 iDRAC 링크.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as V from './rackView.js';
import { idracLinks } from './bmFolders/hwText.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const TOOL = strip(fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8'));
const srv = (linkState, link = null) => ({ kind: 'server', linkState, link });

describe('19회차 S19-1: iDRAC 등록부를 못 읽었을 때', () => {
  it('statusKeyOf — linkState unknown 은 못 읽음(nolink 아님) · 그 밖은 예전 그대로', () => {
    expect(V.statusKeyOf(srv('unknown'))).toBe('unknown');
    expect(V.statusKeyOf(srv('not-found'))).toBe('nolink');
    expect(V.statusKeyOf(srv('no-serial'))).toBe('nolink');
    expect(V.statusKeyOf(srv('dup'))).toBe('nolink');
    expect(V.statusKeyOf(srv('linked', { health: 'crit' }))).toBe('crit');
    expect(V.statusKeyOf(srv('linked', { health: '?' }))).toBe('unknown');
    expect(V.statusKeyOf({ kind: 'switch', linkState: 'unknown' })).toBe('na');
  });
  it('roomSummary — 미배치 null 은 null(셀 수 없음) · 없으면 0 · 숫자는 그대로 · 못 읽음 서버는 unknown 으로 센다', () => {
    const base = { racks: [], places: [srv('unknown'), srv('not-found')] };
    const a = V.roomSummary({ ...base, unplacedTotal: null });
    expect(a.unplaced).toBe(null);
    expect(a.unknown).toBe(1);
    expect(a.nolink).toBe(1);
    expect(V.roomSummary({ ...base }).unplaced).toBe(0);
    expect(V.roomSummary({ ...base, unplacedTotal: 7 }).unplaced).toBe(7);
  });
  it('화면 배선 — 타일 · 미배치 머리는 null 이면 대시 · 상세 칸 unknown 줄 · 안내 줄', () => {
    expect(TOOL).toContain("n={sum.unplaced ?? '—'}");
    expect(TOOL).toContain("{view.unplacedTotal == null ? '—' : q.trim()");
    expect(TOOL).toMatch(/\{p\.linkState === 'unknown' \? <div[^>]*>\{LINK_UNKNOWN_TEXT\}/);   // 20회차: 글은 rackView.js 상수(재료 못 읽음 — iDRAC 등록부만이 아니다)
    // 21회차 R21W-2: 안내 줄은 `RegistryGapNote` · 타일은 `RoomTiles` 로 떼었다(그린 결과 — rackViewR21fix1205.test.jsx · `hidden` 을 붙여도 정규식이 통과했다)
    expect(TOOL).toContain('<RegistryGapNote view={view} />');
    expect(TOOL).toContain('<RoomTiles sum={sum} />');
  });
});

describe('19회차 W19-3 · W19-4: 400px 넘침', () => {
  it('알림 줄은 감싸고(flexWrap) 글은 아무 데서나 끊긴다(overflowWrap)', () => {
    expect(TOOL).toMatch(/role=\{note\.tone === 'err' \? 'alert' : 'status'\} style=\{\{ display: 'flex', flexWrap: 'wrap',/);
    expect(TOOL).toContain("<span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>{note.text}</span>");
  });
  it('줄바꿈 묶음(전산실) 버튼은 줄 폭에서 줄이고 전체 이름은 title', () => {
    // 20회차 R20W-8: 말줄임은 이름 칸(span)만 — 꼬리는 밖(렌더 시험은 rackViewR20fix1204.test.jsx)
    expect(TOOL).toContain("title={wrap ? `${t}${tail}` : undefined}");
    expect(TOOL).toContain("<span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{t}</span>");
    expect(TOOL).toMatch(/<Seg label="전산실" wrap /);
  });
});

describe('19회차 W19-5 · W19-6', () => {
  it('엑셀 — 화면이 파일 이름을 주지 않는다(서버 Content-Disposition 이 데이터센터 · 전산실 이름으로 정한다)', () => {
    expect(TOOL).toMatch(/xlsxRetrying\(downloadFile, `\/tools\/rack\/room\/\$\{encodeURIComponent\(view\.room\.id\)\}\/xlsx`, '', \{ waitMs: retryWaitMs \}\)/);
    expect(TOOL).not.toContain('rack-${view.room.name');
  });
  it('iDRAC 링크는 공용 idracLinks — IPv6 는 괄호 · 형식이 아니면 링크 없음', () => {
    expect(idracLinks('fd00::12')?.web).toBe('https://[fd00::12]/');
    expect(idracLinks('10.1.2.3')?.web).toBe('https://10.1.2.3/');
    expect(idracLinks('bad host/x')).toBe(null);
    expect(TOOL).toContain("{idracLinks(l.mgmtHost)?.web ? <a href={idracLinks(l.mgmtHost).web}");
    expect(TOOL).not.toContain('href={`https://${l.mgmtHost}`}');
  });
});
