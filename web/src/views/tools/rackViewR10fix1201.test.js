// 랙 실장도 10회차(9회차 수정분 반증) 화면 수정의 회귀 — R10U-1 포화 안내의 순서 · 할 일(담지 못한 수와 견줘) · R10U-3 살아남은 변이(X01 · X02 · X04 · X06 · X07 · X09) ·
//   R10L-1 겹친 시리얼 검색 · 상세 표시 · R10U-5 가림 재료 503 은 다시 요청하지 않는다.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as V from './rackView.js';
import { fetchJson } from '../../api.js';
import { persistent503Body } from '../../components/serviceDownText.js';
import { _resetPerfClient } from '../../perfClient.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const TOOL = strip(fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8'));
const CENSUS = strip(fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8'));
const seen = CENSUS.slice(CENSUS.indexOf('function SeenRecords('));
const sat = (short, sources) => V.saturationText({ short, sources }).text;

describe('10회차 R10U-1: 포화 안내 — 보내는 곳은 기여 순 · 할 일은 담지 못한 수와 견줘', () => {
  it('경우 D: 큰 두 곳이 같은 목록을 함께 보내고 작은 곳이 셋 — 큰 곳이 앞에 · 한 곳만 꺼서는 풀리지 않는다', () => {
    const t = sat({ h: 1006, t: 0 }, [{ source: 'collector:fb-dup', values: 2000, only: 0 }, { source: 'collector:fc-dup', values: 2000, only: 0 },
      { source: 'collector:s1', values: 3, only: 3 }, { source: 'collector:s2', values: 2, only: 2 }, { source: 'collector:s3', values: 1, only: 1 }]);
    expect(t).toContain('보내는 곳: 수집 서버 ‘fb-dup’ 2,000건(그곳만 0) · 수집 서버 ‘fc-dup’ 2,000건(그곳만 0) · 수집 서버 ‘s1’ 3건(그곳만 3).');
    expect(t).toContain('한 곳만 꺼서는 풀리지 않습니다');
    expect(t).not.toContain('‘s2’');
  });
  it('[X01] 섞인 경우(작은 곳 하나 + 함께 보내는 큰 두 곳)도 "함께 보냄" 안내', () => {
    const t = sat({ h: 1006, t: 0 }, [{ source: 'collector:fb', values: 2000, only: 0 }, { source: 'collector:fc', values: 2000, only: 0 }, { source: 'collector:fa-small', values: 6, only: 6 }]);
    expect(t).toContain('한 곳만 꺼서는 풀리지 않습니다');
  });
  it('그곳만 보내는 값이 담지 못한 수 이상인 곳은 앞 3곳 밖이어도 싣고 그곳을 가리킨다 · 중앙 등록부면 등록부를 고친다', () => {
    const H = (v, o) => ({ values: v, only: o, valuesBy: { h: v, t: 0 }, onlyBy: { h: o, t: 0 } });   // 주소만(11회차 W11-1 — 종류별 수)
    const t = sat({ h: 604, t: 0 }, [{ source: 'central', ...H(1200, 1200) }, { source: 'collector:mock-Edge-Seoul', ...H(4, 4) }]);
    expect(t).toContain('중앙 등록부에 잘못 들어간 주소 · 태그를 고치면 풀립니다(그곳만 보내는 값이 담지 못한 수 이상 — 주소 1,200건 ≥ 604건)');
    expect(t).not.toContain('수집 서버부터');
    const u = sat({ h: 50, t: 0 }, [{ source: 'collector:a', ...H(900, 0) }, { source: 'collector:b', ...H(900, 0) }, { source: 'collector:c', ...H(800, 0) }, { source: 'collector:d', ...H(70, 70) }]);
    expect(u).toContain('수집 서버 ‘d’ 주소 70건(그곳만 70)');
    expect(u).toContain('수집 서버 ‘d’ 하나만 고장을 고치거나 꺼도 풀립니다(그곳만 보내는 값이 담지 못한 수 이상 — 주소 70건 ≥ 50건)');
  });
  it('[X02] only 가 없는 응답(옛 서버)은 "함께 보냄" 으로 보지 않는다 · 많이 보내는 곳부터', () => {
    const t = sat({ h: 5, t: 0 }, [{ source: 'collector:x', values: 9 }, { source: 'collector:y', values: 3 }]);
    expect(t).not.toContain('함께 보냅니다');
    expect(t).toContain('보내는 값이 많은 곳부터 고장을 고치거나 끈 뒤');
    expect(t).toContain('수집 서버 ‘x’ 9건 · 수집 서버 ‘y’ 3건.');
  });
});

describe('10회차 R10U-3: 살아남은 변이를 잡는 배선 · 경계', () => {
  it('[X04] 랙 머리글 아래 줄은 줄바꿈(flexWrap) — 줄 · 용도가 운전 · PDU 와 한 줄에 눌리지 않는다', () => {
    const i = TOOL.indexOf('{rackRowRoleText(rack) ?');
    const box = TOOL.slice(TOOL.lastIndexOf('<div style={{', i), i);
    expect(box).toContain("flexWrap: 'wrap'");
  });
  it('[X09] 보낸 값은 지우기 요청이 **성공한 뒤에** 목록에서 뺀다 · [X06] 전체 수도 줄인다', () => {
    // 22회차: 흐름은 rackView.forgetFlow — `sent` 는 post 가 성공한 뒤에만 불린다(순서는 rackViewR22fix1205 가 동작으로 본다) · 목록 빼기는 `sent` 안에서
    const f = seen.slice(seen.indexOf('const forget = async'), seen.indexOf('const toggle ='));
    const sentBody = f.slice(f.indexOf('sent: (r) => {'), f.indexOf('fail: (e) =>'));
    expect(f.indexOf("post: (its) => postJson('/tools/rack/op'")).toBeGreaterThan(0);
    expect(sentBody).toContain('setList((l) =>');
    expect(f.indexOf('setList((l) =>')).toBeGreaterThan(f.indexOf('sent: (r) => {'));
    // 33회차: 목록 · 수 빼기는 순수 함수 seenAfterForget(주소 · 태그 + 원장 시리얼 — 동작은 rackViewR33fix1208)
    expect(sentBody).toContain('setList((l) => seenAfterForget(l, items));');
  });
  it('[X07] 메모리 몫이 0 · 0 이면 글에 싣지 않는다', () => {
    expect(V.seenCapText({ hosts: 1, tags: 1, max: 200000, overflowBy: { h: 0, t: 0 }, overMax: 50000 }).text).toBe('본 적 있는 주소 1 · 태그 1(종류마다 상한 200,000)');
  });
});

describe('10회차 R10L-1: 겹친 시리얼', () => {
  it('검색은 시리얼 비교 키로도 — 전각 · 보이지 않는 글자 · 구분자만 다른 옛 쌍둥이를 찾는다', () => {
    expect(V.matchPlace({ serial: 'ＦＷ０００１２３' }, 'FW000123')).toBe(true);
    expect(V.matchPlace({ serial: 'SRV\u200b0042' }, 'srv0042')).toBe(true);
    expect(V.matchPlace({ extraSerials: ['ＤＤＤ０００１'] }, 'ddd-0001')).toBe(true);
    expect(V.matchPlace({ serial: 'A-B-C' }, 'ab')).toBe(false);   // 비교 키는 3자 이상일 때만(짧은 글은 글자 그대로 찾기만)
    expect(V.matchPlace({ serial: 'XYZ00001', label: 'n' }, 'QQ00001')).toBe(false);
    expect(V.serialSearchKey('Ｆｗ:00\u00ad01 2')).toBe('fw00012');
  });
  it('상세 패널은 관리자 판본의 serialDupWith 를 상대 위치 목록으로 그린다(서버 칸 밖 — 모든 종류)', () => {
    const d = TOOL.slice(TOOL.indexOf('function Detail('), TOOL.indexOf('function Detail(') + 9000);
    // 11회차 W11-2: 목록 열쇠는 자리 번호 + 글(serialDupList) · 남은 수(serialDupMore) 안내
    expect(d).toContain('const dupList = serialDupList(p);');
    expect(d).toContain('{dupList.items.map((d) => <li key={d.key}>{d.text}</li>)}');
    expect(d).toContain('{dupList.more ? <div data-serial-dup-more=""');
    expect(d.indexOf('{dupList ? (')).toBeGreaterThan(d.lastIndexOf("{p.kind === 'server' ? ("));
  });
});

describe('10회차 R10U-5: 가림 재료 503 은 다시 요청하지 않는다(다른 503 은 그대로 재시도)', () => {
  const origFetch = globalThis.fetch;
  beforeEach(() => {
    _resetPerfClient();
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  });
  afterEach(() => { globalThis.fetch = origFetch; });
  // 11회차 T11-1: 가짜 응답(json() 을 몇 번이든 읽게 해 주는)은 본문을 두 번 읽는 회귀를 감췄다 — 실제 Response 로
  // 서버는 지속 503 에 머리(X-Portal-Retry: no)를 단다(server/src/util/persistent503.js — 13회차 W13-2 구조 재설계) — 시험 응답도 같은 규칙으로
  const resp503 = (body) => new Response(JSON.stringify(body), { status: 503, headers: { 'content-type': 'application/json', ...(persistent503Body(body) ? { 'X-Portal-Retry': 'no' } : {}) } });
  it('maskUnavailable 503 → 요청 1번 · 사유를 그대로 던진다', async () => {
    let n = 0;
    globalThis.fetch = async () => { n += 1; return resp503({ ok: false, code: 'maskUnavailable', reason: '가림 재료가 상한을 넘어 …' }); };
    await expect(fetchJson('/tools/rack')).rejects.toThrow(/가림 재료가 상한을 넘어/);
    expect(n).toBe(1);
  });
  it('표지 없는 503 → 일시 오류로 보고 다시 시도(기본 2번)', async () => {
    let n = 0;
    globalThis.fetch = async () => { n += 1; return resp503({ ok: false, reason: 'busy' }); };
    await expect(fetchJson('/tools/rack')).rejects.toThrow();
    expect(n).toBe(3);
  }, 10000);
});
