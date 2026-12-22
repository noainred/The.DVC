import './_isolateConfig.js';
/**
 * test/netPath388.test.js — v3.88 통신 경로 점검(net-path · 설계 docs/design/net-path · 사용자 2026-11-26 · 12-08 '구현해줘' 범위 '1차 + 법인 현황').
 *  ① 판정 코어(netpath/core.js — 순수): 대화 키 · 통신 상대 · 경로 포트 목록 · 포트 판정 · 경로 판정 · MAC → 서버 · 법인 현황 포트 · 포트 종류 · 법인 묶음
 *  ② 저장소: 흐름 대화 조회(rangeConvFor — 끝 정확 대조 · 와일드카드 주입 · 노드 거르기 · 상한) · 포트 기간 합 상한(portWindowSums limit) ·
 *     포트별 MAC(fdbByPorts — 상한 밖은 map 에 없음) · 게스트 스캔 여부(netScanSeen)
 *  ③ 라우트(가짜 라우터로 처리기를 실제로 부른다): 게이트(tools + 전체 범위) · 후보 · 앞 구간 · 통신 상대 · 법인 노드 거르기 · 비관리자 가림 · IPv6 · 404 · 400
 *  ④ 등록: 도구 키 · 카탈로그 · 메뉴 · 목록
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openRawDb } from './_rawDb.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { holdClockAwayFromDayEdge } from './_dayAnchor.js';

holdClockAwayFromDayEdge();   // 법인 현황(⑤)은 라우트의 '오늘 날 행' 을 읽는다 — 날이 바뀐 직후면 방금 심은 표본이 어제 행이다
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'netpath387-'));
process.env.CONFIG_DIR = tmp;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// 법인 · CVP 등록부(노드 → 법인) — 모듈이 처음 읽기 전에 둔다
fs.writeFileSync(path.join(tmp, 'datacenters.json'), JSON.stringify({ datacenters: [{ id: 'kr', name: 'KR 법인' }, { id: 'pl', name: 'PL 법인' }, { id: 'jp', name: 'JP 법인' }, { id: 'cn', name: 'CN 법인' }],
  assign: { vc1: 'kr', vc2: 'pl', vc3: 'jp', vc4: 'cn' }, deleted: [], order: [] }));
fs.writeFileSync(path.join(tmp, 'cvp-servers.json'), JSON.stringify({ servers: [
  { id: 'cvp-kr', name: 'KR CVP', host: 'cvp-kr.example', agent: 'edge-kr', datacenterId: 'kr' },
  { id: 'cvp-pl', name: 'PL CVP', host: 'cvp-pl.example', agent: 'edge-pl', datacenterId: 'pl' },
  // 노드 하나가 법인 둘을 맡는 경우(반증 R1) — JP · CN 을 edge-mix 가 함께 맡는다
  { id: 'cvp-jp', name: 'JP CVP', host: 'cvp-jp.example', agent: 'edge-mix', datacenterId: 'jp' },
  { id: 'cvp-cn', name: 'CN CVP', host: 'cvp-cn.example', agent: 'edge-mix', datacenterId: 'cn' },
] }));

const C = await import('../src/netpath/core.js');
const FS = await import('../src/cvp/flow/store.js');
const cdb = await import('../src/cvp/db.js');
const NI = await import('../src/security/netIssueStore.js');
const RT = await import('../src/routes/api/netPath.js');
const HG = await import('../src/cvp/heavyGate.js');
const { store } = await import('../src/store.js');
const { maskedIdToken } = await import('../src/auth/addressMask.js');

const H = 3_600_000;
const NOW = Math.floor(Date.now() / H) * H;   // 정시로 떨어뜨린 실제 시각(docs/rules/common.md)

/* ── ① 판정 코어 ───────────────────────────────────────────────────────────────────────────────── */

test('① 대화 키 풀기 — 프로토콜 · 서비스 없음은 null · 모양이 틀리면 null', () => {
  assert.deepEqual(C.parseConvKey('10.0.0.1>10.0.0.9|6|443'), { src: '10.0.0.1', dst: '10.0.0.9', proto: 6, svc: 443 });
  assert.deepEqual(C.parseConvKey('10.0.0.1>10.0.0.9||'), { src: '10.0.0.1', dst: '10.0.0.9', proto: null, svc: null });
  for (const bad of ['', null, '>10.0.0.9|6|1', '10.0.0.1>10.0.0.9', '10.0.0.1>10.0.0.9|6', 'abc']) assert.equal(C.parseConvKey(bad), null, String(bad));
});

test('① 통신 상대 — 보냄 · 받음을 가르고 노드별로 묶는다 · 자기끼리 · 무관한 행 제외 · 쪽 주소는 바이트가 큰 쪽 · 서비스 상위 3 · 상한', () => {
  const rows = [
    ['e1', '10.0.0.1>10.0.0.9|6|443', 100, 2],
    ['e1', '10.0.0.9>10.0.0.1|6|443', 40, 1],
    ['e1', '10.0.0.2>10.0.0.9|17|53', 500, 5],     // 같은 서버의 두 번째 주소 — 쪽 주소는 이쪽(바이트가 크다)
    ['e1', '10.0.0.9>10.0.0.2|6|22', 1, 1],
    ['e1', '10.0.0.9>10.0.0.2|6|80', 2, 1],
    ['e1', '10.0.0.9>10.0.0.2|6|8080', 3, 1],     // 서비스 4개 — 상위 3개만
    ['e2', '10.0.0.1>10.0.0.9|6|443', 7, 1],      // 다른 노드 — 다른 줄(법인끼리 같은 사설 주소)
    ['e1', '10.0.0.1>10.0.0.2|6|1', 999, 9],      // 자기끼리 — 상대가 아니다
    ['e1', '10.9.9.9>10.8.8.8|6|1', 999, 9],      // 무관
    ['e1', 'broken', 999, 9],
    'not-array',
  ];
  const p = C.partnersOf(['10.0.0.1', '10.0.0.2'], rows);
  assert.equal(p.total, 2);
  const a = p.rows.find((x) => x.agent === 'e1');
  assert.equal(a.ip, '10.0.0.9');
  assert.equal(a.outBytes, 600, '이 서버가 보낸 것(src 가 이 서버)');
  assert.equal(a.inBytes, 46, '받은 것(dst 가 이 서버)');
  assert.equal(a.bytes, 646);
  assert.equal(a.pkts, 11);
  assert.equal(a.via, '10.0.0.2', '바이트가 큰 쪽 주소로 경로를 찾는다');
  assert.deepEqual(a.svcs.map((s) => `${s.proto}/${s.svc}`), ['17/53', '6/443', '6/8080']);
  assert.equal(p.rows[0].agent, 'e1', '바이트 큰 순');
  const b = p.rows.find((x) => x.agent === 'e2');
  assert.equal(b.bytes, 7);
  const lim = C.partnersOf(['10.0.0.1', '10.0.0.2'], rows, { max: 1 });
  assert.equal(lim.rows.length, 1); assert.equal(lim.total, 2); assert.equal(lim.truncated, true);
  assert.equal(C.partnersOf(['10.0.0.1'], rows).truncated, false);
});

test('① 경로 포트 목록 — 끝 A → 갈래 → B 쪽 → 끝 B 순 · 중복 없음 · 채널이면 멤버 · 상한', () => {
  const internal = {
    ends: [{ dev: 'A', port: 'Et1' }, { dev: 'C', port: 'Et9' }],
    paths: [[{ dev: 'A', inPort: 'Et1', outPort: 'Po1' }, { dev: 'B', inPort: 'Po1', outPort: 'Et2' }], [{ dev: 'A', inPort: 'Et1', outPort: 'Et3' }]],
    bSide: [{ dev: 'C', inPort: 'Et4', outPort: null }],
  };
  const members = (dev, port) => (dev === 'A' && port === 'Po1' ? ['Et5', 'Et6'] : []);
  const r = C.hopPorts(internal, members);
  assert.deepEqual(r.ports.map((p) => `${p.dev}:${p.port}${p.lag ? `<${p.lag}` : ''}`), ['A:Et1', 'A:Po1', 'A:Et5<Po1', 'A:Et6<Po1', 'B:Po1', 'B:Et2', 'A:Et3', 'C:Et4', 'C:Et9']);
  assert.equal(r.truncated, false);
  const cut = C.hopPorts(internal, members, { max: 3 });
  assert.equal(cut.ports.length, 3); assert.equal(cut.truncated, true);
  assert.deepEqual(C.hopPorts(null).ports, []);
});

test('① 포트 판정 — 표본 없음 · 값 없음 · 드롭 · 오류 · 0 · 부분 · 상한(못 읽은 값은 0 이 아니다)', () => {
  assert.equal(C.portState(undefined).state, 'unread');
  assert.equal(C.portState({ samples: 0 }).state, 'unread');
  assert.equal(C.portState({ samples: '' }).state, 'unread', "Number('') 함정 — 빈 글자는 표본 0");
  assert.equal(C.portState({ samples: 5, dropN: 0, errN: 0, inDrop: null, outDrop: null, inErr: null, outErr: null }).state, 'novalue');
  const d = C.portState({ samples: 5, dropN: 5, errN: 5, inDrop: 3, outDrop: 0, inErr: 0, outErr: 0 });
  assert.equal(d.state, 'issue'); assert.equal(d.hasDrop, true); assert.equal(d.hasErr, false); assert.equal(d.drop, 3); assert.equal(d.err, 0); assert.equal(d.partial, false);
  const e = C.portState({ samples: 5, dropN: 5, errN: 5, inDrop: 0, outDrop: 0, inErr: 0, outErr: 2 });
  assert.equal(e.state, 'issue'); assert.equal(e.hasErr, true); assert.equal(e.hasDrop, false);
  const ok = C.portState({ samples: 5, dropN: 5, errN: 5, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 });
  assert.equal(ok.state, 'ok'); assert.equal(ok.partial, false); assert.equal(ok.truncated, undefined);
  const part = C.portState({ samples: 5, dropN: 2, errN: 5, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 });
  assert.equal(part.state, 'ok'); assert.equal(part.partial, true, '드롭 값이 일부 표본에만'); assert.equal(part.drop, 0); assert.equal(part.missing, undefined);
  // 반증 2회차 R2-1: **한 방향**(보냄 드롭)만 기간 내내 못 읽었으면 0(초록)이 아니다 — novalue + missing(그 칸). 예전 시험은 이 모양을 'ok' 로 고정해 결함을 굳혔다
  const outMiss = C.portState({ samples: 5, dropN: 5, errN: 5, inDrop: 0, outDrop: null, inErr: 0, outErr: 0 });
  assert.equal(outMiss.state, 'novalue'); assert.deepEqual(outMiss.missing, ['outDrop']); assert.equal(outMiss.drop, 0, '읽은 방향의 합(부분 합은 missing 으로 밝힌다)');
  assert.deepEqual(C.portState({ samples: 5, dropN: 5, errN: 5, inDrop: 0, outDrop: 0, inErr: 0, outErr: null }).missing, ['outErr'], '오류 한 방향도');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: outMiss }] }]).state, 'unread', '못 읽은 칸이 있는 포트뿐이면 모두 0 이 아니다');
  // 반증 R2-1 · 점검 A2: 드롭을 한 번도 못 읽고 오류만 0 이면 '드롭이 늘지 않았다' 가 아니다 — 값 없음(missing) · 경로 판정은 '일부만 확인'
  const onlyErr = C.portState({ samples: 4, dropN: 0, errN: 4, inDrop: null, outDrop: null, inErr: 0, outErr: 0 });
  assert.equal(onlyErr.state, 'novalue'); assert.deepEqual(onlyErr.missing, ['inDrop', 'outDrop']); assert.equal(onlyErr.drop, null, '드롭을 한 번도 못 읽었으면 null(0 이 아니다)'); assert.equal(onlyErr.partial, true);
  const onlyDrop = C.portState({ samples: 4, dropN: 4, errN: 0, inDrop: 0, outDrop: 0, inErr: null, outErr: null });
  assert.equal(onlyDrop.state, 'novalue'); assert.deepEqual(onlyDrop.missing, ['inErr', 'outErr']);
  const errUp = C.portState({ samples: 4, dropN: 0, errN: 4, inDrop: null, outDrop: null, inErr: 3, outErr: 0 });
  assert.equal(errUp.state, 'issue', '드롭을 못 읽어도 읽은 오류가 늘었으면 issue'); assert.deepEqual(errUp.missing, ['inDrop', 'outDrop'], '못 읽은 칸은 같이 싣는다');
  assert.equal(C.portState({ samples: 5, dropN: 0, errN: 0, inDrop: null, outDrop: null, inErr: null, outErr: null }).missing, undefined, '네 칸 모두 못 읽음 = 값 없음(칸 목록 없음)');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: onlyErr }, { port: 'y', st: ok }] }]).state, 'partial', '드롭 못 읽은 포트가 있으면 모두 0 이라 말하지 않는다');
  assert.equal(C.portState({ samples: 9, dropN: 9, errN: 9, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0, truncated: true }).truncated, true, '표본 상한 표지를 넘긴다');
  // 기간 앞부분 공백(가장 이른 표본이 창 시작보다 창의 10% 넘게 늦다) — 24시간 창 · 표본 6개가 마지막 1시간에만 있으면 '0' 이 기간 전체 말이 아니다
  const H24 = 24 * 3600_000; const since = 1_000_000_000_000; const zero = { samples: 6, dropN: 6, errN: 6, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 };
  const late = C.portState({ ...zero, oldestTs: since + 23 * 3600_000 }, { since, span: H24 });
  assert.equal(late.state, 'ok'); assert.equal(late.lateStart, true); assert.equal(late.oldestTs, since + 23 * 3600_000);
  assert.equal(C.portState({ ...zero, oldestTs: since + 0.1 * H24 }, { since, span: H24 }).lateStart, undefined, '경계(정확히 10%)는 늦지 않다');
  assert.equal(C.portState({ ...zero, oldestTs: since + 0.1 * H24 + 1 }, { since, span: H24 }).lateStart, true, '경계를 넘으면 늦다');
  assert.equal(C.portState({ ...zero, oldestTs: since + 5 * 60_000 }, { since, span: H24 }).lateStart, undefined, '처음부터 표본이 있으면 표지 없음');
  assert.equal(C.portState({ ...zero, oldestTs: since + 23 * 3600_000 }).lateStart, undefined, '창을 모르면 판정하지 않는다');
  assert.equal(C.portState({ ...zero, oldestTs: '' }, { since, span: H24 }).lateStart, undefined, "Number('') 함정 — 빈 글자는 모르는 값");
  // 점검 A5: 문턱 = max(창 × 10%, 수집 간격 × 1.5) — 1시간 창 · 10분 주기면 첫 표본이 창 시작 9분 뒤여도 '기간 일부' 가 아니다(창 10% = 6분)
  const H1 = 3600_000; const s10 = { samples: 6, dropN: 6, errN: 6, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0, oldestTs: since + 9 * 60_000, newestTs: since + 59 * 60_000 };
  assert.equal(C.portState(s10, { since, span: H1 }).lateStart, undefined, '평균 간격 10분 × 1.5 = 15분 문턱');
  assert.equal(C.portState({ ...s10, oldestTs: since + 16 * 60_000, newestTs: since + 56 * 60_000, samples: 5 }, { since, span: H1 }).lateStart, true, '간격 10분 · 첫 표본 16분 뒤 — 늦다');
  assert.equal(C.portState({ ...zero, samples: 1, oldestTs: since + 9 * 60_000 }, { since, span: H1, intervalMs: 10 * 60_000 }).lateStart, undefined, '표본 하나면 설정 주기로 문턱');
  assert.equal(C.portState({ ...zero, samples: 1, oldestTs: since + 9 * 60_000 }, { since, span: H1 }).lateStart, true, '주기를 모르면 창 10% 문턱');
  // 점검 A N5 · v3.88 재설계 A(점검 A R3-1): 덮은 시간을 모르는 옛 행의 간격 = 관측 간격(중앙값 → 평균)을 [설정 주기, 주기 × 3] 로 묶은 값.
  //   6시간 창 · 5분 주기 · 표본 3개가 띄엄띄엄(평균 간격 2시간 20분)이면 관측 간격만으로는 앞 공백 · 덮음 부족을 놓친다 — 주기 × 3(15분)으로 자른다
  const H6 = 6 * H1; const sp3 = { samples: 3, dropN: 3, errN: 3, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0, oldestTs: since + 50 * 60_000, newestTs: since + 5.5 * H1 };
  assert.equal(C.portState(sp3, { since, span: H6 }).lateStart, undefined, '주기를 모르는 옛 행(엣지 · span 기록 전) — 평균 간격 문턱 3.5시간 · 앞 50분 공백을 놓친다(타협 — 옛 행만)');
  const cfg = C.portState(sp3, { since, span: H6, intervalMs: 5 * 60_000 });
  assert.equal(cfg.lateStart, true, '간격 = min(관측, 주기 × 3) = 15분 · 문턱 36분 — 앞 50분 공백'); assert.equal(cfg.sparse, true, '옛 행 3개 × 15분 = 창의 13% — 덮음 부족');
  assert.equal(cfg.cover, 0.13); assert.equal(cfg.coverEstimated, true, '덮은 시간을 모르는 행 — 추정이라고 밝힌다');
  assert.equal(C.portState({ ...sp3, medStep: 5 * 60_000 }, { since, span: H6 }).sparse, true, '엣지 포트 — 표본 간격 중앙값으로');
  assert.equal(C.portState({ ...sp3, medStep: 5 * 60_000 }, { since, span: H6, intervalMs: 2 * H1 }).sparse, undefined, '설정 주기는 하한(중앙값이 더 작아도 — 실제 간격 ≥ 주기)');
  const full = { samples: 72, dropN: 72, errN: 72, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0, oldestTs: since + 60_000, newestTs: since + H6 - 60_000 };
  assert.equal(C.portState(full, { since, span: H6, intervalMs: 5 * 60_000 }).sparse, undefined, '창을 다 덮으면(72 × 5분 = 6시간) 표지 없음');
  // 경계는 덮은 시간(span_ms)으로 — 정확히 75% 는 부족이 아니고 그 아래는 부족(추정 아님)
  //   (마지막 표본을 창 끝에 둔다 — 꼬리 유예로 분모가 줄지 않게)
  const cov = (ms) => ({ ...full, newestTs: since + H6, covMs: { inDrop: ms, outDrop: ms, inErr: ms, outErr: ms }, estN: { inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 } });
  assert.equal(C.portState(cov(0.75 * H6), { since, span: H6, intervalMs: 5 * 60_000 }).sparse, undefined, '덮음 75% 경계는 부족이 아니다');
  const under = C.portState(cov(0.75 * H6 - 1), { since, span: H6, intervalMs: 5 * 60_000 });
  assert.equal(under.sparse, true, '경계 아래는 부족'); assert.equal(under.coverEstimated, undefined);
  // 옛 행이 고르게 빠짐: 10개가 6시간에 퍼짐(관측 40분) · 주기 5분 → 15분으로 잘라 10 × 15분 = 42% — 부족(관측 간격 그대로면 '다 덮음')
  assert.equal(C.portState({ ...full, samples: 10, dropN: 10, errN: 10 }, { since, span: H6, intervalMs: 5 * 60_000 }).sparse, true, '고르게 빠진 옛 행');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: cfg }] }]).thin, 1, '덮음 부족 0 은 기간 일부(thin)');
  // 점검 A N3: 표본이 없고 포트 표가 링크 내려감이면 down(못 읽음이 아니다) — 경로 판정은 따로 센다(정상 묶음이 '일부만 확인' 이 되지 않게)
  //   반증 3회차 N2 · 점검 A R3-2: down(판정 제외)은 묶음 멤버(member)만 — 본 포트 · 끝 포트가 내려가면 못 읽음 + linkDown(초록이 되지 않게)
  assert.deepEqual(C.portState(undefined, { oper: 'down', member: true }), { state: 'down', samples: 0, oper: 'down' });
  assert.equal(C.portState({ samples: 0 }, { oper: 'notPresent', member: true }).state, 'down');
  assert.deepEqual(C.portState(undefined, { oper: 'down' }), { state: 'unread', samples: 0, linkDown: true, oper: 'down' }, '멤버가 아니면 못 읽음 + 링크 내려감');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'Et3', st: C.portState(undefined, { oper: 'notconnect' }) }, { port: 'Et9', st: ok }] }]).state, 'linkdown', '서버 포트가 내려가 있으면 초록(모두 0)이 아니다 — 링크 내려간 포트(반증 4회차)');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'Et3', st: C.portState(undefined, { oper: 'notconnect' }) }] }]).linkDown, 1);
  for (const o of ['up', 'unknown', '', null, 5]) assert.equal(C.portState(undefined, { oper: o }).state, 'unread', `oper ${String(o)} — 모름은 못 읽음`);
  assert.equal(C.portState(ok, { oper: 'down' }).state, 'ok', '표본이 있으면 링크 상태로 덮지 않는다');
  const dv = C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: ok }, { port: 'y', st: { state: 'down', samples: 0 } }] }]);
  assert.equal(dv.state, 'ok'); assert.equal(dv.down, 1); assert.equal(dv.ports, 1, '내려간 포트는 판정 포트 수에 들지 않는다');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: ok }] }]).down, undefined);
});

test('① 법인 관계 · 후보 좁히기 — 모름은 다름이 아니다 · 상대 끝은 다른 법인뿐이면 남긴다(반증 2회차 R2-2 · 점검 A N1)', () => {
  assert.equal(C.corpRel('kr', 'kr'), 'same'); assert.equal(C.corpRel('kr', 'pl'), 'other');
  for (const [w, h] of [['kr', ''], ['', 'kr'], ['kr', null], [undefined, 'pl'], ['', '']]) assert.equal(C.corpRel(w, h), 'unknown', `${w}/${h}`);
  const rel = (x) => C.corpRel('kr', x.c);
  const a = C.narrowByCorp([{ c: 'kr' }, { c: '' }, { c: 'pl' }], rel);
  assert.deepEqual(a.list.map((x) => x.c), ['kr', ''], '모름은 남긴다'); assert.deepEqual(a.dropped.map((x) => x.c), ['pl']); assert.deepEqual(a.kept, []);
  const only = [{ c: 'pl' }, { c: 'jp' }];
  assert.deepEqual(C.narrowByCorp(only, rel).list, [], '이 서버 쪽 끝(strict) — 다른 법인뿐이어도 뺀다');
  const loose = C.narrowByCorp(only, rel, { strict: false });
  assert.deepEqual(loose.list, only, '상대 끝 — 다른 법인뿐이면 남긴다(법인 사이 통신)'); assert.equal(loose.kept.length, 2); assert.deepEqual(loose.dropped, []);
  assert.deepEqual(C.narrowByCorp([{ c: 'kr' }, { c: 'pl' }], rel, { strict: false }).list.map((x) => x.c), ['kr'], '같은 법인 후보가 있으면 상대 끝도 다른 법인을 뺀다');
  assert.deepEqual(C.narrowByCorp([{ c: '' }, { c: 'pl' }], rel, { strict: false }).list.map((x) => x.c), [''], '모름 후보가 있어도');
  assert.deepEqual(C.narrowByCorp(only, null).list, only, '판정이 없으면 그대로(⑭)');
  assert.deepEqual(C.narrowByCorp(undefined, rel).list, []);
  // 틈 문턱 공용
  assert.equal(C.gapLimit(3600_000, 600_000), 900_000); assert.equal(C.gapLimit(3600_000, null), 360_000); assert.equal(C.gapLimit(null, 1), null); assert.equal(C.gapLimit('', 1), null);
});

test('① 경로 판정 — 드롭 · 오류 첫 홉 · 일부만 · 모두 0 · 값 없음', () => {
  const st = (state, drop = null, err = null) => ({ state, drop, err });
  const iss = C.pathVerdict([
    { hostname: 'leaf1', ports: [{ port: 'Et1', side: 'in', st: st('ok', 0, 0) }] },
    { hostname: 'spine1', ports: [{ port: 'Et2', side: 'in', st: st('unread') }, { port: 'Et3', side: 'out', st: st('issue', 5, 0) }] },
    { hostname: 'leaf2', ports: [{ port: 'Et4', side: 'in', st: st('issue', 1, 1) }] },
  ]);
  assert.equal(iss.state, 'issue'); assert.equal(iss.issue, 2); assert.equal(iss.unread, 1); assert.equal(iss.ok, 1); assert.equal(iss.ports, 4);
  assert.deepEqual(iss.first, { hop: 1, hostname: 'spine1', port: 'Et3', drop: 5, err: 0 }, '먼저 볼 곳 = 드롭 · 오류가 늘어난 첫 홉');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: st('ok') }, { port: 'y', st: st('novalue') }] }]).state, 'partial', '못 읽은 포트가 있으면 모두 0 이라 말하지 않는다');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: st('ok') }] }]).state, 'ok');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: st('unread') }, { port: 'y', st: st('novalue') }] }]).state, 'unread');
  assert.equal(C.pathVerdict([]).state, 'unread');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: { state: 'weird' } }] }]).ports, 0, '모르는 상태는 세지 않는다');
  const thin = C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: { state: 'ok', lateStart: true } }, { port: 'y', st: { state: 'ok', truncated: true } }, { port: 'z', st: { state: 'ok', partial: true } }, { port: 'w', st: { state: 'ok' } }] }]);
  assert.equal(thin.state, 'ok'); assert.equal(thin.thin, 3, '0 이지만 기간 · 표본 일부만 본 포트를 센다(화면이 \'모두 0\' 을 기간 전체 말로 쓰지 않게)');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'x', st: { state: 'issue', lateStart: true, drop: 1 } }] }]).thin, 0, '드롭이 보인 포트는 thin 으로 세지 않는다');
});

test('① MAC → 서버 — VM · 호스트 NIC · 표기 정규화 · 같은 서버 NIC 여럿은 한 줄 · 이름 모르는 MAC · 호스트 먼저 · 상한', () => {
  const snap = {
    vms: [{ id: 'vm-1', name: 'web01', vcenterId: 'vc1', host: 'esx01', dev: { nics: [{ mac: '00:50:56:AA:BB:01' }, { mac: '00-50-56-aa-bb-02' }] } },
      { id: 'vm-2', name: 'app01', vcenterId: 'vc1', host: 'esx01', dev: { nics: [{ mac: '0050.56aa.bb03' }, { mac: 'bad' }] } }, null],
    hosts: [{ id: 'h-1', name: 'esx01', vcenterId: 'vc1', nics: [{ mac: 'ec:f4:bb:00:00:01' }] }, null],
  };
  const idx = C.macIndexOf(snap);
  assert.equal(idx.size, 4);
  assert.deepEqual(idx.get('005056aabb01').map((x) => x.name), ['web01']);
  const so = C.serversOnPort(['005056aabb01', '00:50:56:aa:bb:02', '005056aabb03', 'ecf4bb000001', 'ffffffffff01', 'ffffffffff01', 'xx'], idx);
  assert.deepEqual(so.servers.map((s) => `${s.type}:${s.name}`), ['host:esx01', 'vm:app01', 'vm:web01'], '호스트 먼저 · 이름 순 · web01 의 NIC 둘은 한 줄');
  assert.equal(so.serversTotal, 3); assert.equal(so.unknownMacs, 1, '이름 모르는 MAC(중복은 한 번)'); assert.equal(so.macs, 5);
  const cut = C.serversOnPort(['005056aabb01', '005056aabb03', 'ecf4bb000001'], idx, { max: 1 });
  assert.equal(cut.servers.length, 1); assert.equal(cut.serversTotal, 3);
});

test('① 법인 현황 포트 — 담당 장비만 · 드롭 → 오류 순 · 둘 다 못 읽으면 고르지 않는다 · 0 만이면 고르지 않는다 · 상한', () => {
  const dk = (a, k) => `${a}\u0000cvp\u0000${k}`;
  const devInfo = new Map([[dk('e1', 'S1'), {}], [dk('e1', 'S2'), {}]]);
  const errMap = new Map([
    [`${dk('e1', 'S1')}\u0000Et1`, { inDrop: 5, outDrop: 0, inErr: 0, outErr: 0, days: 1 }],
    [`${dk('e1', 'S1')}\u0000Et2`, { inDrop: 0, outDrop: 0, inErr: 3, outErr: null, days: 1 }],
    [`${dk('e1', 'S2')}\u0000Et3`, { inDrop: 50, outDrop: null, inErr: null, outErr: null, days: 2 }],
    [`${dk('e1', 'S2')}\u0000Et4`, { inDrop: 0, outDrop: 0, inErr: 0, outErr: 0, days: 1 }],
    [`${dk('e1', 'S2')}\u0000Et5`, { inDrop: null, outDrop: null, inErr: null, outErr: null, days: 1 }],
    [`${dk('e9', 'S9')}\u0000Et1`, { inDrop: 999, outDrop: 0, inErr: 0, outErr: 0, days: 1 }],   // 담당 밖
    ['no-separator', { inDrop: 9 }],
  ]);
  const r = C.dropPortsOf(errMap, devInfo);
  assert.deepEqual(r.rows.map((x) => x.port), ['Et3', 'Et1', 'Et2']);
  assert.equal(r.rows[0].err, null, '오류를 못 읽었으면 null(0 이 아니다)');
  assert.equal(r.rows[0].outDrop, null);
  assert.equal(r.total, 3); assert.equal(r.truncated, false);
  const cut = C.dropPortsOf(errMap, devInfo, { max: 2 });
  assert.equal(cut.rows.length, 2); assert.equal(cut.truncated, true);
});

test('① 포트 종류 — 스위치 사이 · 가상화 호스트 · 가장자리 · 채널 멤버는 채널 종류를 따른다 · 이름 정규화', () => {
  const norm = (p) => String(p).toLowerCase().replace(/^ethernet/, 'et');
  const o = { uplinks: new Map([['D', new Set(['et1', 'po1'])]]), hostPorts: new Map([['D', new Set(['et7'])]]), lagOf: (d, p) => (p === 'Ethernet5' ? 'Po1' : null), norm };
  assert.equal(C.portKind('D', 'Ethernet1', o), 'uplink');
  assert.equal(C.portKind('D', 'Ethernet5', o), 'uplink', '채널 멤버 → 채널이 스위치 사이');
  assert.equal(C.portKind('D', 'Ethernet7', o), 'host');
  assert.equal(C.portKind('D', 'Ethernet9', o), 'edge');
  assert.equal(C.portKind('X', 'Ethernet1', o), 'edge');
});

test('① 법인 묶음 — 이름 순 · 미지정은 맨 뒤 · 합은 읽은 값만(못 읽은 포트는 따로 센다)', () => {
  const g = C.groupByCorp([
    { corpName: 'PL', drop: 5, err: null }, { corpName: '', drop: 1, err: 1 }, { corpName: 'KR', drop: 2, err: 3 }, { corpName: 'KR', drop: null, err: 4 },
  ]);
  assert.deepEqual(g.map((x) => x.corpName), ['KR', 'PL', '']);
  assert.deepEqual({ ...g[0], rows: g[0].rows.length }, { corpName: 'KR', ports: 2, drop: 2, err: 7, dropUnread: 1, errUnread: 0, dropHalf: 0, errHalf: 0, rows: 2 });
  assert.equal(g[1].errUnread, 1); assert.equal(g[1].err, 0);
  // 반증 2회차 R2-1 보조: 한 방향만 못 읽은 포트는 따로 센다(읽은 방향만 더했다 — 화면이 부분 합임을 밝힌다)
  const h = C.groupByCorp([{ corpName: 'KR', drop: 3, err: 0, inDrop: 3, outDrop: null, inErr: 0, outErr: null }, { corpName: 'KR', drop: 1, err: 0, inDrop: 1, outDrop: 0, inErr: 0, outErr: 0 }]);
  assert.equal(h[0].dropHalf, 1); assert.equal(h[0].errHalf, 1); assert.equal(h[0].errUnread, 0); assert.equal(h[0].drop, 4);
});

/* ── ② 저장소 ──────────────────────────────────────────────────────────────────────────────────── */

async function seedFlow(rows) {
  await FS.earliest(3600);   // 열기(표를 만든다)
  // 원시 연결은 대기(busy_timeout)를 먼저 건다 — WAL 워커의 쓰기 잠금과 겹치면 곧바로 'database is locked'(test/_rawDb.js · rawDbBusySweep)
  const db = openRawDb(FS.flowDbFile());
  const ins = db.prepare('INSERT OR REPLACE INTO flow_top (agent,res,ts,exporter,dim,k,bytes,pkts) VALUES (?,?,?,?,?,?,?,?)');
  const bk = db.prepare("INSERT OR IGNORE INTO flow_bucket (agent,res,ts,exporter) VALUES (?,?,?,'')");
  for (const r of rows) { ins.run(...r); try { bk.run(r[0], r[1], r[2]); } catch { /* 표 모양이 다르면 첫 기록 시각 시험만 빠진다 */ } }
  db.close();
}

test('② 흐름 대화 조회 — 끝이 정확히 그 주소 · 노드 거르기 · 장비 줄 · 다른 차원 · 범위 밖 제외 · 와일드카드 주입 거부 · 상한', async () => {
  const t = NOW - 2 * H;
  await seedFlow([
    ['e1', 3600, t, '', 'conv', '10.0.0.1>10.0.0.9|6|443', 100, 2],
    ['e1', 3600, t, '', 'conv', '10.0.0.9>10.0.0.1|6|443', 50, 1],
    ['e1', 3600, t, '', 'conv', '10.0.0.10>10.0.0.9|6|80', 70, 1],     // 10.0.0.1 로 시작하지만 다른 주소
    ['e1', 3600, t, '', 'conv', '10.0.0.9>10.0.0.11|6|80', 70, 1],
    ['e2', 3600, t, '', 'conv', '10.0.0.1>10.0.0.8|6|22', 30, 1],
    ['e1', 3600, t, 'sw1', 'conv', '10.0.0.1>10.0.0.9|6|443', 999, 9],  // 장비 줄 — 노드 줄만 본다
    ['e1', 3600, t, '', 'src', '10.0.0.1', 999, 9],
    ['e1', 3600, NOW - 40 * H, '', 'conv', '10.0.0.1>10.0.0.7|6|1', 999, 9],   // 범위 밖
    ['e1', 3600, t, '', 'conv', 'FD00::5>fd00::9|6|1', 999, 9],               // LIKE 는 대소문자를 가리지 않는다 — 글자 그대로만 받는다
  ]);
  assert.deepEqual((await FS.rangeConvFor({ res: 3600, from: NOW - 24 * H, to: NOW, ip: 'fd00::5' })).rows, [], '대문자 키는 이 주소가 아니다(partnersOf 와 같은 기준)');
  const r = await FS.rangeConvFor({ res: 3600, from: NOW - 24 * H, to: NOW, ip: '10.0.0.1' });
  assert.deepEqual(r.rows.map((x) => `${x[0]}|${x[1]}`).sort(), ['e1|10.0.0.1>10.0.0.9|6|443', 'e1|10.0.0.9>10.0.0.1|6|443', 'e2|10.0.0.1>10.0.0.8|6|22']);
  const only = await FS.rangeConvFor({ res: 3600, from: NOW - 24 * H, to: NOW, ip: '10.0.0.1', agents: new Set(['e2']) });
  assert.deepEqual(only.rows.map((x) => x[0]), ['e2']);
  assert.deepEqual((await FS.rangeConvFor({ res: 3600, from: NOW - 24 * H, to: NOW, ip: '10.0.0.%' })).rows, [], 'LIKE 와일드카드는 주소 모양이 아니다');
  assert.deepEqual((await FS.rangeConvFor({ res: 3600, from: NOW - 24 * H, to: NOW, ip: '10.0.0_1' })).rows, []);
  const cut = await FS.rangeConvFor({ res: 3600, from: NOW - 24 * H, to: NOW, ip: '10.0.0.1', max: 1 });
  assert.equal(cut.rows.length, 1); assert.equal(cut.truncated, true);
  let stops = 0;
  await FS.rangeConvFor({ res: 3600, from: NOW - 24 * H, to: NOW, ip: '10.0.0.1', stop: () => { stops += 1; } });
  assert.ok(stops >= 1, '조각마다 멈춤 확인(heavyGate)');
});

test('② 포트 기간 합 상한 — 닿으면 가장 최근 표본부터 · truncated · 기본 상한은 예전 그대로', async () => {
  if (!(await cdb.available())) return;
  const rows = [];
  for (let i = 1; i <= 30; i += 1) rows.push(['cvp-T', 'SNT', 'Ethernet1', NOW - i * 60_000, 1, 1, 1, 1, 0, 0, i, 0]);   // 드롭 = 몇 분 전인지
  await cdb.importSamples('edge-t', rows);
  const key = 'edge-t\u0000cvp-T\u0000SNT\u0000Ethernet1';
  const all = (await cdb.portWindowSums([{ agent: 'edge-t', cvpId: 'cvp-T', key: 'SNT', port: 'Ethernet1' }], { now: NOW, sinceMs: H })).get(key);
  assert.equal(all.samples, 30); assert.equal(all.inDrop, 465); assert.equal(all.truncated, undefined);
  const cut = (await cdb.portWindowSums([{ agent: 'edge-t', cvpId: 'cvp-T', key: 'SNT', port: 'Ethernet1' }], { now: NOW, sinceMs: H, limit: 10 })).get(key);
  assert.equal(cut.samples, 10); assert.equal(cut.truncated, true);
  assert.equal(cut.inDrop, 55, '가장 최근 10개(1~10분 전)의 합 — 아무 10개가 아니다');
  assert.equal(all.oldestTs, undefined, 'span 을 묻지 않으면 기존 모양 그대로');
  const sp = (await cdb.portWindowSums([{ agent: 'edge-t', cvpId: 'cvp-T', key: 'SNT', port: 'Ethernet1' }], { now: NOW, sinceMs: H, limit: 10, span: true })).get(key);
  assert.equal(sp.newestTs, NOW - 60_000); assert.equal(sp.oldestTs, NOW - 10 * 60_000, '상한에 닿으면 실제로 더한 표본의 가장 이른 시각(31번째 행이 아니다)');
});

test('② 포트별 MAC — 포트마다 · 중복 MAC 한 번 · 상한 밖 포트는 map 에 없다(빈 목록과 섞지 않는다)', async () => {
  if (!(await cdb.available())) return;
  await cdb.saveL2('edge-f', 'cvp-F', [{ key: 'SNF', ts: NOW, fdb: [['005056aabb01', 10, 'Ethernet1'], ['005056aabb01', 20, 'Ethernet1'], ['005056aabb02', 10, 'Port-Channel1'], ['ecf4bb000001', 10, 'Ethernet2']] }]);
  const ask = ['Ethernet1', 'Port-Channel1', 'Ethernet9'].map((port) => ({ agent: 'edge-f', cvpId: 'cvp-F', key: 'SNF', port }));
  const r = await cdb.fdbByPorts(ask);
  const k = (p) => `edge-f\u0000cvp-F\u0000SNF\u0000${p}`;
  assert.deepEqual(r.map.get(k('Ethernet1')).macs, ['005056aabb01']);
  assert.deepEqual(r.map.get(k('Port-Channel1')).macs, ['005056aabb02']);
  assert.deepEqual(r.map.get(k('Ethernet9')).macs, [], '읽었는데 배운 MAC 이 없으면 빈 목록');
  assert.equal(r.skipped, undefined);
  const cap = await cdb.fdbByPorts(ask, { maxPorts: 2 });
  assert.equal(cap.skipped, 1);
  assert.equal(cap.map.has(k('Ethernet9')), false, '상한 밖은 map 에 없다 — 호출자가 못 읽음으로 가른다');
  const per = await cdb.fdbByPorts([ask[0]], { perPort: 0 });
  assert.equal(per.map.get(k('Ethernet1')).truncated, true);
});

test('② 게스트 스캔 여부 — 스캔한 인터페이스 수 · 마지막 시각 · 이름 앞부분만 같은 VM 은 다르다 · 없으면 null', () => {
  NI.recordNetScan({ vcenterId: 'vc1', vm: 'web01', os: 'linux' }, [{ iface: 'eth0', rxDrop: 1 }, { iface: 'eth1' }]);
  NI.recordNetScan({ vcenterId: 'vc1', vm: 'web01', os: 'linux' }, [{ iface: 'eth0', rxDrop: 9, rxErr: 2 }, { iface: 'eth1' }]);
  NI.recordNetScan({ vcenterId: 'vc1', vm: 'web011', os: 'linux' }, [{ iface: 'eth0' }]);
  const s = NI.netScanSeen('vc1', 'web01');
  assert.equal(s.ifaces, 2, 'web011 은 세지 않는다');
  assert.ok(s.lastTs > 0);
  assert.equal(NI.netScanSeen('vc1', 'nobody'), null);
  assert.equal(NI.netScanSeen('vc2', 'web01'), null);
});

/* ── ③ 라우트 ──────────────────────────────────────────────────────────────────────────────────── */

const routes = new Map();
RT.registerNetPath({ get: (p, ...h) => routes.set(p, h) });
const ADMIN = { username: 'adm', role: 'admin' };
const VIEWER = { username: 'vw', role: 'viewer' };

function fakeRes() {
  const r = new EventEmitter();
  r.statusCode = 200; r.writableEnded = false; r.headers = {};
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; r.writableEnded = true; r.emit('done'); return r; };
  r.set = (k, v) => { r.headers[k] = v; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
}
/** 미들웨어 사슬 + 처리기를 실제로 돈다(next 를 부르면 다음으로). */
async function call(p, user, query = {}) {
  const chain = routes.get(p);
  assert.ok(chain, `라우트 ${p}`);
  const req = { user, query, params: {}, method: 'GET', path: p, headers: {}, get: () => '' };
  const res = fakeRes();
  for (const h of chain) {
    let nexted = false;
    await h(req, res, (e) => { if (e) throw e; nexted = true; });
    if (!nexted) break;
  }
  if (!res.writableEnded) await new Promise((ok) => { res.once('done', ok); setTimeout(ok, 5000).unref?.(); });
  return { status: res.statusCode, body: res.body };
}
async function handler(p, user, query = {}) {
  HG._resetHeavyGate();
  const chain = routes.get(p);
  const res = fakeRes();
  await chain[chain.length - 1]({ user, query, params: {}, method: 'GET' }, res);
  if (!res.writableEnded) await new Promise((ok) => { res.once('done', ok); setTimeout(ok, 5000).unref?.(); });
  return { status: res.statusCode, body: res.body };
}

test('③ 라우트 4개 — 모두 tools 권한 + 전체 범위 게이트(처리기 앞 미들웨어 2개) · 범위 계정은 막힌다', async () => {
  for (const p of ['/tools/net-path/find', '/tools/net-path/server', '/tools/net-path/path', '/tools/net-path/fleet']) {
    assert.equal(routes.get(p)?.length, 3, `${p} — toolsPerm · fullScopeOnly · 처리기`);
    const r = await call(p, { username: 'scoped', role: 'admin', scope: { vcenters: ['vc1'] } }, { q: 'web', ref: 'vm:vm-1', peer: 'x' });
    assert.equal(r.status, 403, `${p} — 범위 계정은 403`);
  }
  const src = fs.readFileSync(path.join(ROOT, 'server/src/routes/api/netPath.js'), 'utf8');
  assert.equal((src.match(/api\.get\('\/tools\/net-path\/[a-z]+', \.\.\.view,/g) || []).length, 4, '네 라우트 모두 view 게이트');
});

function seedSnap() {
  store.snapshot = {
    ...(store.snapshot || {}),
    vcenters: [{ id: 'vc1', name: 'VC-KR' }],
    vms: [
      { id: 'vm-1', name: 'web01', vcenterId: 'vc1', host: 'esx01', ipAddress: '10.0.0.1', ipAddresses: ['10.0.0.1', '10.0.0.2'], dev: { nics: [{ mac: '00:50:56:aa:bb:01' }] } },
      { id: 'vm-6', name: 'v6only', vcenterId: 'vc1', host: 'esx01', ipAddresses: ['fd00::1'] },
      { id: 'vm-9', name: 'db09', vcenterId: 'vc1', host: 'esx01', ipAddresses: ['10.0.0.9'] },
    ],
    hosts: [{ id: 'h-1', name: 'esx01', vcenterId: 'vc1', mgmtIp: '10.0.1.1', nics: [{ mac: 'ec:f4:bb:00:00:01' }] }],
  };
}

test('③ 후보 찾기 — VM · 호스트 · 법인 이름 · 관리자만 IP · 400', async () => {
  seedSnap();
  const a = await handler('/tools/net-path/find', ADMIN, { q: 'web' });
  assert.equal(a.status, 200);
  const w = a.body.rows.find((x) => x.ref === 'vm:vm-1');
  assert.ok(w, 'VM 후보');
  assert.equal(w.corpName, 'KR 법인'); assert.equal(w.vcenterName, 'VC-KR'); assert.equal(w.host, 'esx01');
  assert.deepEqual(w.ips, ['10.0.0.1', '10.0.0.2']);
  const v = await handler('/tools/net-path/find', VIEWER, { q: 'web' });
  const wv = v.body.rows.find((x) => x.ref === 'vm:vm-1');
  assert.equal(wv.ips, null, '비관리자 판본에는 주소가 없다'); assert.equal(wv.ipCount, 2); assert.equal(v.body.addressHidden, true);
  assert.ok(!JSON.stringify(v.body).includes('10.0.0.'), '비관리자 응답 어디에도 주소가 없다');
  assert.equal((await handler('/tools/net-path/find', ADMIN, {})).status, 400);
});

test('③ 서버 한 대 — 앞 구간(게스트 NIC · 호스트) · 통신 상대(이 서버 법인 노드만) · 이름으로 이은 상대 · 비관리자 가림 · 토큰', async () => {
  seedSnap();
  const t = NOW - 3 * H;
  await seedFlow([
    ['edge-kr', 3600, t, '', 'conv', '10.0.0.1>10.0.0.9|6|5432', 9000, 9],     // 상대 db09(이름으로 잇는다)
    ['edge-kr', 3600, t, '', 'conv', '10.0.0.2>10.0.0.77|6|443', 300, 3],      // 이름 모르는 상대
    ['edge-pl', 3600, t, '', 'conv', '10.0.0.1>10.0.0.66|6|443', 500, 5],      // 다른 법인 노드 — 같은 사설 주소의 다른 서버(섞이면 안 된다)
  ]);
  const a = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-1', range: '24h' });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.subject.name, 'web01'); assert.equal(a.body.subject.corpName, 'KR 법인');
  assert.equal(a.body.front.host.id, 'h-1', 'VM 이 올라간 호스트(vmnic 버튼)');
  assert.equal(a.body.front.guest.scanned, true);
  assert.equal(a.body.front.guest.scanIfaces, 2);
  assert.ok(a.body.front.guest.ifaces.some((x) => x.iface === 'eth0' && x.drop === 8 && x.err === 2), '게스트 스캔 이슈(드롭 8 · 오류 2)');
  const f = a.body.flow;
  assert.equal(f.corpUnmatched, false, '이 서버 법인(KR)을 맡은 노드를 찾았다');
  assert.equal(f.nodes, 1);
  assert.deepEqual(f.partners.map((p) => p.name || p.ip).sort(), ['10.0.0.77', 'db09'], 'PL 노드의 10.0.0.66 은 섞이지 않는다');
  const db = f.partners.find((p) => p.name === 'db09');
  assert.equal(db.kind, 'vm'); assert.equal(db.outBytes, 9000); assert.equal(db.v4, true);
  assert.equal(db.ref, maskedIdToken('edge-kr\u000110.0.0.9'), '상대 고르기 값은 불투명 토큰');
  assert.equal(f.topPerBucket.node > 0, true);
  const v = await handler('/tools/net-path/server', VIEWER, { ref: 'vm:vm-1', range: '24h' });
  assert.equal(v.status, 200);
  const s = JSON.stringify(v.body);
  for (const ip of ['10.0.0.1', '10.0.0.2', '10.0.0.9', '10.0.0.77']) assert.ok(!s.includes(ip), `비관리자 응답에 ${ip} 없음`);
  const u = v.body.flow.partners.find((p) => !p.name);
  assert.equal(u.ip, '(주소 가림)'); assert.equal(u.via, null);
  assert.equal(v.body.flow.partners.find((p) => p.name === 'db09').ip, null, '이름으로 이은 상대는 이름만');
  assert.equal(v.body.subject.ips, null);
  assert.equal((await handler('/tools/net-path/server', ADMIN, { ref: 'vm:nope' })).status, 404);
  assert.equal((await handler('/tools/net-path/server', ADMIN, {})).status, 400);
  const h = await handler('/tools/net-path/server', ADMIN, { ref: 'host:h-1', range: '1h' });
  assert.equal(h.status, 200); assert.equal(h.body.front.guest, undefined); assert.equal(h.body.front.host.name, 'esx01');
  const noip = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-9x' });
  assert.equal(noip.status, 404);
});

test('③ 경로 — 상대 토큰이 범위에 없으면 404 · 원문 주소로는 고를 수 없다 · IPv6 상대는 경로 없음 · 400', async () => {
  seedSnap();
  await seedFlow([['edge-kr', 3600, NOW - 2 * H, '', 'conv', 'fd00::1>fd00::9|6|443', 10, 1]]);
  assert.equal((await handler('/tools/net-path/path', ADMIN, { ref: 'vm:vm-1' })).status, 400);
  assert.equal((await handler('/tools/net-path/path', ADMIN, { ref: 'vm:vm-1', peer: 'masked-000000000000', range: '24h' })).status, 404);
  assert.equal((await handler('/tools/net-path/path', ADMIN, { ref: 'vm:vm-1', peer: 'edge-kr\u000110.0.0.9', range: '24h' })).status, 404, '원문은 받지 않는다(토큰만)');
  const r = await handler('/tools/net-path/path', VIEWER, { ref: 'vm:vm-6', peer: maskedIdToken('edge-kr\u0001fd00::9'), range: '24h' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.noPath, 'ipv6');
  assert.ok(!JSON.stringify(r.body).includes('fd00::'), '비관리자 응답에 주소 없음');
});

test('③ 법인 현황 — CVP 장비가 없으면 빈 묶음(오류가 아니다) · 기간 값 검사', async () => {
  const r = await handler('/tools/net-path/fleet', ADMIN, { days: '7' });
  if (r.status === 503) return;   // CVP DB 를 못 여는 환경
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.days, 7); assert.deepEqual(r.body.corps, []); assert.equal(r.body.total, 0);
  assert.equal((await handler('/tools/net-path/fleet', ADMIN, { days: '9999' })).body?.days, 1, '모르는 기간은 오늘');
});

test('③ 경로 라우트 소스 — 끝 이름 덮어쓰기 · 비관리자 끝 주소는 있었다는 사실만 · 포트 상한 산수 · 보관일 · 창 · 끝 법인', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server/src/routes/api/netPath.js'), 'utf8');
  assert.match(src, /a: \{ \.\.\.r\.body\.a, label: subject\.name \|\| \(admin \? x\.via : MASKED\), ip: endIp\(r\.body\.a\.ip\) \}/);
  assert.match(src, /b: \{ \.\.\.r\.body\.b, label: pv\.name \|\| \(admin \? x\.ip : MASKED\), ip: endIp\(r\.body\.b\.ip\) \}/);
  assert.match(src, /const endIp = \(v\) => \(admin \? v : \(v \? MASKED : null\)\);/, '비관리자 — 주소 대신 가림 글자(끝 카드 설명이 빠지지 않게 · 점검 B U5)');
  assert.match(src, /const limit = Math\.ceil\(sinceMs \/ CVP_LIMITS\.intervalMs\.min\) \+ 60;/, '포트당 표본 상한 = 창 ÷ 최소 수집 주기');
  assert.match(src, /const step = limit > 2000 \? 1 : 2;/, '상한이 크면 포트 하나씩 읽고 양보(점검 P1)');
  // 기간 앞부분 공백 판정 — 표본 범위(span)를 묻고 창(시작 · 길이 · 수집 주기)을 포트 판정에 넘긴다(홉 포트 · 채널 묶음 둘 다)
  assert.match(src, /portWindowSums\(part, \{ sinceMs, limit, span: true, now: winNow \}\)/);
  // 간격은 이 노드 포트만 설정 주기(엣지 포트는 표본 간격 중앙값) · 링크 상태를 함께(점검 A N5 · N3)
  assert.match(src, /intervalMs: dev\.split\('\\u0000'\)\[0\] === cdb\.LOCAL_AGENT \? intervalMs : null,/);
  // 링크 상태는 창 안에 적힌 포트 행만(엣지 행은 전량 갱신 주기만큼 넓힌다 — 점검 A R3-2) · down 제외는 묶음 멤버만(반증 3회차 N2)
  assert.match(src, /return o && o\.ts != null && o\.ts >= winNow - operFreshMs\(intervalMs, o\.edge\) \? o\.oper : null;/, "링크 상태는 '지금' 기준 신선도(반증 4회차 · 점검 A4-3)");
  assert.match(src, /phys\.some\(\(m\) => \{ const o = operAt\(dev, m\); return o === 'up' \|\| \(o == null && hasSamples\(dev, m\)\); \}\)/, '살아 있는 묶음 = 지금 올라온 멤버(또는 링크 상태 모름 + 표본) — 반증 4회차 D3');
  assert.match(src, /endCorps: \[f\.corp \? \{ corp: f\.corp, strict: true \} : null, bCorp \? \{ corp: bCorp, strict: false \} : null\]/, '끝마다 법인 — A 엄격 · B 느슨(반증 R2-2 · 2회차 R2-2a)');
  assert.match(src, /partnersFor\(subject, range, hx, \{ withFirst: false, max: Infinity \}\)/, '경로는 상위 50 밖 상대도 · 첫 기록 시각은 읽지 않는다');
  assert.equal((src.match(/portState\(sums\.get\(`[^`]*`\), winOf\(dev, port, memberAlive\(dev, port\)\)\)/g) || []).length, 1, '포트 판정은 한 곳 · 멤버 판정은 살아 있는 묶음(반증 4회차 D3)');
  assert.match(src, /const stOf = \(dev, port\) => \(port \? one\(dev, realName\(dev, port\)\) : null\);/);
  assert.match(src, /st: one\(dev, mb\)/, '채널 멤버도 같은 판정');
  assert.match(src, /const physRead = all\.some\(\(x\) => !x\.channel && \(numOrNull\(x\.st\?\.samples\) \?\? 0\) > 0\);/, '읽은 물리 포트 = 표본이 있는 포트(멤버 down 은 읽음이 아니다 — 반증 4회차 D3)');
  // 7일 창 · 1분 주기 → 상한이 표본 수보다 크다(합이 잘리지 않는다) · DB 상한 안
  const lim = Math.ceil((7 * 24 * H) / 60_000) + 60;
  assert.ok(lim > 7 * 24 * 60 && lim <= cdb.PORT_WINDOW_LIMIT_MAX);
});

/* ── ④ 등록 ────────────────────────────────────────────────────────────────────────────────────── */

test('④ 도구 키 · 카탈로그 · 메뉴 · 목록 — net-path(관리자 전용 아님 — 게이트는 tools + 전체 범위)', async () => {
  const TA = await import('../src/auth/toolAccess.js');
  assert.equal(TA.toolKeyForPath('/net-path/find'), 'net-path');
  assert.equal(TA.toolKeyForPath('/net-path/fleet'), 'net-path');
  const cat = fs.readFileSync(path.join(ROOT, 'server/src/toolcats/catalog.js'), 'utf8');
  assert.match(cat, /'san-switch', 'cvp', 'net-path',/, '네트워크 묶음');
  const list = fs.readFileSync(path.join(ROOT, 'web/src/views/specialToolsList.js'), 'utf8');
  const line = list.split('\n').find((l) => l.includes("k: 'net-path'"));
  assert.ok(line && !/adminOnly/.test(line), '목록에 있고 adminOnly 아님(실제 게이트와 같다)');
  assert.match(fs.readFileSync(path.join(ROOT, 'web/src/views/topMenu.js'), 'utf8'), /\{ id: 'netpath', label: '통신 경로 점검', tool: 'net-path' \}/);
  assert.match(fs.readFileSync(path.join(ROOT, 'web/src/views/SpecialTools.jsx'), 'utf8'), /\{tool === 'net-path' && <NetPathTool \/>\}/);
});

test('③ 원천 기능 권한 — CVP 거부면 통신 상대 · 경로 · 법인 현황 없음(403) · 베어메탈 거부면 후보 · 고르기 없음 · 게스트 NIC 는 관리자만 · 합류 열쇠에 판정 비트', async () => {
  seedSnap();
  const P = await import('../src/auth/permissions.js');
  assert.equal(P.setUserTools('nocvp', { mode: 'deny', tools: ['cvp'], by: 't' }).ok, true);
  assert.equal(P.setUserTools('nobm', { mode: 'deny', tools: ['bm-usage'], by: 't' }).ok, true);
  const NOCVP = { username: 'nocvp', role: 'operator' };
  const NOBM = { username: 'nobm', role: 'operator' };
  const s = await handler('/tools/net-path/server', NOCVP, { ref: 'vm:vm-1', range: '24h' });
  assert.equal(s.status, 200, '앞 구간은 보인다(호스트 vmnic 은 그 라우트가 따로 게이트)');
  assert.equal(s.body.flow.cvpDenied, true); assert.equal(s.body.flow.partners, undefined, 'CVP 거부 — 통신 상대 없음');
  assert.equal(s.body.front.guest.adminOnly, true, '게스트 NIC 이슈는 관리자 전용 원천');
  assert.equal(s.body.front.guest.ifaces, undefined);
  assert.equal((await handler('/tools/net-path/path', NOCVP, { ref: 'vm:vm-1', peer: maskedIdToken('edge-kr\u000110.0.0.9'), range: '24h' })).status, 403);
  assert.equal((await handler('/tools/net-path/fleet', NOCVP, { days: '1' })).status, 403);
  const f = await handler('/tools/net-path/find', NOBM, { q: 'web' });
  assert.equal(f.body.bmDenied, true);
  assert.equal((await handler('/tools/net-path/server', NOBM, { ref: 'bm:edge\u0001k\u0001vc1' })).status, 404, '베어메탈 권한 없이 고르기 값으로도 못 연다');
  const RTm = await import('../src/routes/api/netPath.js');
  assert.deepEqual(RTm.sourceAccess({ user: NOCVP }), { cvp: false, bm: true, guest: false, cvpReason: RTm.sourceAccess({ user: NOCVP }).cvpReason });
  assert.equal(RTm.sourceAccess({ user: ADMIN }).guest, true);
  const src = fs.readFileSync(path.join(ROOT, 'server/src/routes/api/netPath.js'), 'utf8');
  assert.equal((src.match(/heavyKey\('netpath-[a-z]+', admin, accessBits\(acc\),/g) || []).length, 4, '네 합류 열쇠 모두 판정 비트');
});

test('③ 베어메탈 — 후보(엣지 보관분 이름 · OS 주소) · 토큰 고르기 · 권한 없으면 후보에도 고르기에도 없다', async () => {
  seedSnap();
  const BP = await import('../src/central/bmUsageEdgePull.js');
  BP.putEdgeBmUsage('edge-kr', { ok: true, snap: { targets: [{ key: 'bmkey-1', name: 'bmsrv01', vcenterId: 'vc1', osHostName: '10.0.0.50' }] } });
  const a = await handler('/tools/net-path/find', ADMIN, { q: 'bmsrv' });
  const row = a.body.rows.find((x) => x.type === 'bm');
  assert.ok(row, JSON.stringify(a.body));
  assert.match(row.ref, /^masked-[0-9a-f]{12}$/, '베어메탈 고르기 값은 토큰(키가 주소일 수 있다)');
  assert.deepEqual(row.ips, ['10.0.0.50']);
  const byIp = await handler('/tools/net-path/find', ADMIN, { q: '10.0.0.50' });
  assert.ok(byIp.body.rows.some((x) => x.type === 'bm'), 'OS 주소로도 찾는다');
  const sv = await handler('/tools/net-path/server', ADMIN, { ref: row.ref, range: '1h' });
  assert.equal(sv.status, 200, JSON.stringify(sv.body));
  assert.equal(sv.body.subject.type, 'bm'); assert.equal(sv.body.subject.name, 'bmsrv01');
  assert.ok(sv.body.front.bm, '베어메탈 NIC 구간');
  assert.equal(sv.body.front.guest, undefined); assert.equal(sv.body.front.host, undefined);
  const NOBM = { username: 'nobm', role: 'operator' };
  assert.equal((await handler('/tools/net-path/find', NOBM, { q: 'bmsrv' })).body.rows.some((x) => x.type === 'bm'), false);
  assert.equal((await handler('/tools/net-path/server', NOBM, { ref: row.ref, range: '1h' })).status, 404, '토큰을 알아도 권한이 없으면 열지 못한다');
});

/* ── ⑤ 점검 반영(v3.88 반증 · 점검 A · 점검 B) — 실제 자료로 라우트를 돈다 ────────────────────────────────────────────── */

const OP = { username: 'op1', role: 'operator' };
const noMac = (o, mac = '001c73aabbcc') => !JSON.stringify(o).toLowerCase().replace(/[:.-]/g, '').includes(mac);

test('⑤ 베어메탈 — 주소 이름 · 키는 비관리자에게 가린다 · 주소 모양 이름 · OS 주소로는 찾지 않는다 · 원문 고르기 값은 받지 않는다(S1 · S2 · R3)', async () => {
  seedSnap();
  const BP = await import('../src/central/bmUsageEdgePull.js');
  BP.putEdgeBmUsage('edge-kr', { ok: true, snap: { targets: [
    { key: '10.20.30.40', name: '10.20.30.40', vcenterId: 'vc1', osHostName: '10.0.0.51' },   // iDRAC 을 IP 로 등록 — 이름 · 키가 곧 주소
    { key: '10.20.30.41', name: '', vcenterId: 'vc1', osHostName: '' },                       // 이름 없음 — 키로 대신하지 않는다
    { key: 'bmkey-1', name: 'bmsrv01', vcenterId: 'vc1', osHostName: '10.0.0.50' },
  ] } });
  // 관리자 — 이름 · OS 주소로 찾는다
  const a = await handler('/tools/net-path/find', ADMIN, { q: '10.20' });
  const ar = a.body.rows.find((x) => x.type === 'bm' && x.name === '10.20.30.40');
  assert.ok(ar, JSON.stringify(a.body));
  assert.ok((await handler('/tools/net-path/find', ADMIN, { q: '10.0.0.51' })).body.rows.some((x) => x.type === 'bm'), '관리자는 OS 주소로 찾는다');
  // 비관리자 — 주소 모양 이름 · OS 주소로 찾지 않는다(원천이 가리는 값)
  const o = await handler('/tools/net-path/find', OP, { q: '10.20' });
  assert.equal(o.status, 200, JSON.stringify(o.body));
  assert.equal(o.body.rows.some((x) => x.type === 'bm'), false, '주소 모양 이름 조각으로 찾지 않는다');
  assert.equal((await handler('/tools/net-path/find', OP, { q: '10.0.0.51' })).body.rows.some((x) => x.type === 'bm'), false, 'OS 주소로 찾지 않는다');
  assert.ok((await handler('/tools/net-path/find', OP, { q: 'bmsrv' })).body.rows.some((x) => x.type === 'bm' && x.name === 'bmsrv01'), '주소가 아닌 이름은 찾는다');
  // 토큰으로 열면 이름이 가려진다 · 응답 어디에도 그 주소가 없다
  const sv = await handler('/tools/net-path/server', OP, { ref: ar.ref, range: '1h' });
  assert.equal(sv.status, 200, JSON.stringify(sv.body));
  assert.match(sv.body.subject.name, /^masked-[0-9a-f]{12} \(이름 가림\)$/);
  assert.ok(!JSON.stringify(sv.body).includes('10.20.30.40'), '비관리자 응답에 iDRAC 주소 없음');
  assert.equal((await handler('/tools/net-path/server', ADMIN, { ref: ar.ref, range: '1h' })).body.subject.name, '10.20.30.40', '관리자는 원문');
  // 이름 없는 대상 — 키(주소)로 대신하지 않는다
  const A2 = await handler('/tools/net-path/find', ADMIN, { q: '10.20.30.41' });
  assert.equal(A2.body.rows.some((x) => x.type === 'bm'), false, '이름이 비면 이름 일치 없음 · OS 주소도 비었다');
  const { maskedIdToken: tok } = await import('../src/auth/addressMask.js');
  const nameless = await handler('/tools/net-path/server', OP, { ref: tok('bm:edge-kr\u000110.20.30.41\u0001vc1'), range: '1h' });
  assert.equal(nameless.status, 200, JSON.stringify(nameless.body));
  assert.equal(nameless.body.subject.name, '(이름 없는 장비)');
  assert.ok(!JSON.stringify(nameless.body).includes('10.20.30.41'));
  // 원문 고르기 값은 관리자 · 비관리자 모두 404(주소를 넣어 보고 있는지 알아내지 못하게)
  for (const u of [ADMIN, OP]) {
    assert.equal((await handler('/tools/net-path/server', u, { ref: 'bm:edge-kr\u000110.20.30.40\u0001vc1', range: '1h' })).status, 404, `${u.role} — 원문 ref`);
    assert.equal((await handler('/tools/net-path/server', u, { ref: 'bm:edge-kr\u000110.20.30.99\u0001vc1', range: '1h' })).status, 404);
  }
});

test('⑤ 흐름 노드가 법인 둘을 맡으면 섞임을 밝힌다 · 같은 주소가 다른 법인 인벤토리에 있으면 그 법인 이름(R1) · 첫 기록 시각은 늦게 시작한 노드 기준', async () => {
  store.snapshot = { ...(store.snapshot || {}), vcenters: [{ id: 'vc3', name: 'VC-JP' }, { id: 'vc4', name: 'VC-CN' }],
    vms: [{ id: 'vm-j', name: 'jpweb', vcenterId: 'vc3', host: 'esxj', ipAddresses: ['10.5.0.1'] }, { id: 'vm-c', name: 'cnweb', vcenterId: 'vc4', host: 'esxc', ipAddresses: ['10.5.0.1'] },
      { id: 'vm-k', name: 'jponly', vcenterId: 'vc3', host: 'esxj', ipAddresses: ['10.5.0.7'] }], hosts: [] };
  await seedFlow([['edge-mix', 3600, NOW - 2 * H, '', 'conv', '10.5.0.1>10.5.0.9|6|443', 100, 1], ['edge-mix', 3600, NOW - 2 * H, '', 'conv', '10.5.0.7>10.5.0.9|6|443', 50, 1]]);
  const r = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-j', range: '24h' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.flow.corpUnmatched, false);
  assert.equal(r.body.flow.corpShared, true, '노드(edge-mix)가 JP · CN 둘을 맡는다 — 노드 기록으로는 법인을 가를 수 없다');
  assert.deepEqual(r.body.flow.ipCollision, ['CN 법인'], '같은 주소 10.5.0.1 이 CN vCenter 에도 있다');
  const k = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-k', range: '24h' });
  assert.equal(k.body.flow.corpShared, true);
  assert.equal(k.body.flow.ipCollision, undefined, '겹치는 주소가 없으면 법인 이름을 싣지 않는다');
  // 법인 하나만 맡은 노드는 섞임 표시가 없다
  seedSnap();
  const kr = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-1', range: '24h' });
  assert.equal(kr.body.flow.corpShared, undefined);
});

test('⑤ 게스트 NIC — 첫 스캔뿐이면 비교 없음(compared:false) · 이 기간 스캔이 없으면 noScanInWindow · 이슈가 있으면 스캔한 것', async () => {
  store.snapshot = { ...(store.snapshot || {}), vcenters: [{ id: 'vc1', name: 'VC-KR' }], vms: [{ id: 'vm-s', name: 'solo', vcenterId: 'vc1', host: 'esx01', ipAddresses: [] }], hosts: [] };
  NI.recordNetScan({ vcenterId: 'vc1', vm: 'solo', os: 'linux' }, [{ iface: 'eth0', rxDrop: 987654 }]);
  const r = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-s', range: '1h' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const g = r.body.front.guest;
  assert.equal(g.scanned, true); assert.equal(g.compared, false, '첫 스캔은 직전 값이 없어 이슈를 낼 수 없다 — 이슈 없음이 아니다');
  assert.deepEqual(g.ifaces, []);
  NI.recordNetScan({ vcenterId: 'vc1', vm: 'solo', os: 'linux' }, [{ iface: 'eth0', rxDrop: 987654 }]);
  assert.equal((await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-s', range: '1h' })).body.front.guest.compared, true, '두 번째 스캔부터 비교');
  const seen = NI.netScanSeen('vc1', 'solo');
  assert.ok(seen.prevTs > 0 && seen.prevTs <= seen.lastTs);
  // 이 기간에 스캔이 없다 — 다른 VM 을 30시간 전에 두 번 스캔(비교한 스캔 · 이슈 없음) → 1시간 창에는 스캔이 없다.
  //   (처음 판은 상태 파일을 고치는 조건부 단정이라 저장이 디바운스(3초)돼 파일이 없으면 단정을 건너뛰었다 — 변이 검증에서 살아남음. 시각을 옮겨 스캔한다)
  store.snapshot = { ...store.snapshot, vms: [...store.snapshot.vms, { id: 'vm-o', name: 'olds', vcenterId: 'vc1', host: 'esx01', ipAddresses: [] }] };
  const realNow = Date.now;
  try {
    Date.now = () => realNow() - 30 * H;
    NI.recordNetScan({ vcenterId: 'vc1', vm: 'olds', os: 'linux' }, [{ iface: 'eth0', rxDrop: 5 }]);
    Date.now = () => realNow() - 29 * H;
    NI.recordNetScan({ vcenterId: 'vc1', vm: 'olds', os: 'linux' }, [{ iface: 'eth0', rxDrop: 5 }]);
  } finally { Date.now = realNow; }
  const old = (await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-o', range: '1h' })).body.front.guest;
  assert.equal(old.scanned, true); assert.equal(old.compared, true);
  assert.ok(old.lastScanTs < realNow() - 2 * H, '마지막 스캔이 창 앞');
  assert.equal(old.noScanInWindow, true, '마지막 스캔이 창 앞 — 이 기간은 모름(이슈 없음이 아니다)');
  // 같은 VM 을 7일 창으로 보면 그 스캔이 창 안이라 noScanInWindow 가 아니다
  assert.equal((await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-o', range: '7d' })).body.front.guest.noScanInWindow, undefined);
});

test('⑤ 법인 현황 — 업링크 채널은 업링크 · MAC 표 상태(읽음 · 상한 넘음 · 못 읽음) · 같은 법인 서버만 · 행 id · 비관리자 MAC 가림(R5 · A3 · H2 · S3 · U1)', async () => {
  if (!(await cdb.available())) return;
  const T = Date.now();
  { const { dayIndex } = await import('../src/util/dayKey.js'); assert.equal(dayIndex(T - 120_000), dayIndex(T), '표본(2분 전까지)이 조회하는 날(오늘 날 행) 안에 있다 — 파일 맨 위 holdClockAwayFromDayEdge'); }
  const pt = (name, extra = {}) => ({ name, oper: 'up', admin: 'up', inBps: 1, outBps: 1, inErr: 0, outErr: 0, inDrop: 0, outDrop: 0, ...extra });
  for (const [i, dd] of [[0, 5], [1, 9]]) {
    const ts = T - 120_000 + i * 60_000;
    await cdb.saveDevices({ agent: 'edge-kr', cvpId: 'cvp-kr', samples: true, devices: [
      { key: 'SNL1', ts, hostname: 'leaf-001c73aabbcc', ports: [pt('Ethernet3', { inDrop: dd }), pt('Ethernet5', { inDrop: dd }), pt('Ethernet49', { lag: 'Port-Channel1' }), pt('Port-Channel1', { inDrop: dd * 10 })] },
      { key: 'SNL2', ts, hostname: 'leaf2', ports: [pt('Ethernet1', { outDrop: dd })] },
      { key: 'SNS1', ts, hostname: 'spine1', ports: [pt('Ethernet1')] },
    ] });
  }
  await cdb.saveL2('edge-kr', 'cvp-kr', [
    { key: 'SNL1', ts: T, fdb: [['005056aabb01', 10, 'Ethernet3'], ['005056cc0001', 10, 'Ethernet3'], ['00aabbccdd01', 10, 'Ethernet3']],
      fdbMeta: { portsOverCap: [{ port: 'Ethernet5', macs: 900 }] }, lldp: [{ port: 'Ethernet49', idx: '1', sysName: 'spine1', portId: 'Ethernet1' }] },
    { key: 'SNS1', ts: T, fdb: [], lldp: [{ port: 'Ethernet1', idx: '1', sysName: 'leaf-001c73aabbcc', portId: 'Ethernet49' }] },
  ]);
  store.snapshot = { ...(store.snapshot || {}), vcenters: [{ id: 'vc1', name: 'VC-KR' }, { id: 'vc2', name: 'VC-PL' }],
    vms: [{ id: 'vm-1', name: 'web01', vcenterId: 'vc1', host: 'esx01', ipAddresses: ['10.0.0.1'], dev: { nics: [{ mac: '00:50:56:aa:bb:01' }] } },
      { id: 'vm-p', name: 'plvm', vcenterId: 'vc2', host: 'esxp', ipAddresses: ['10.0.0.1'], dev: { nics: [{ mac: '00:50:56:cc:00:01' }] } }], hosts: [] };
  const r = await handler('/tools/net-path/fleet', ADMIN, { days: '1' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const rows = r.body.corps.flatMap((c) => c.rows);
  const row = (h, p) => rows.find((x) => x.hostname === h && x.port === p);
  const pc = row('leaf-001c73aabbcc', 'Port-Channel1');
  assert.ok(pc, JSON.stringify(rows.map((x) => `${x.hostname} ${x.port}`)));
  assert.equal(pc.kind, 'uplink', '멤버 Ethernet49 의 LLDP 이웃이 스위치 — 채널도 업링크(liftChannels)');
  assert.equal(pc.servers, undefined, '업링크에는 서버를 늘어놓지 않는다');
  const e3 = row('leaf-001c73aabbcc', 'Ethernet3');
  assert.equal(e3.kind, 'edge'); assert.equal(e3.macState, 'ok');
  assert.deepEqual(e3.servers.map((x) => x.name), ['web01'], 'PL vCenter VM 은 KR 스위치 포트에 붙이지 않는다');
  assert.equal(e3.otherMacs, 1, '다른 법인 서버의 MAC 은 따로 센다'); assert.equal(e3.unknownMacs, 1);
  assert.equal(e3.servers[0].ref, 'vm:vm-1');
  const e5 = row('leaf-001c73aabbcc', 'Ethernet5');
  assert.equal(e5.macState, 'over', '포트당 상한을 넘어 수집이 뺀 포트 — 배운 MAC 없음이 아니다'); assert.equal(e5.overMacs, 900); assert.equal(e5.servers, undefined);
  const l2 = row('leaf2', 'Ethernet1');
  assert.equal(l2.kind, 'unknown'); assert.equal(l2.macState, 'never', 'MAC 표를 읽은 적이 없는 장비');
  assert.equal(new Set(rows.map((x) => x.rid)).size, rows.length, '행 id 는 겹치지 않는다');
  assert.ok(rows.every((x) => x.cvpName === 'KR CVP'));
  // 비관리자 — 장비 이름에 든 MAC 을 가린다(CVP 공통 가림과 같은 판정) · 고르기 값은 그대로
  const v = await handler('/tools/net-path/fleet', OP, { days: '1' });
  assert.equal(v.status, 200);
  assert.ok(noMac(v.body), '비관리자 응답에 MAC 원문 없음');
  const vrows = v.body.corps.flatMap((c) => c.rows);
  assert.ok(vrows.some((x) => x.hostname === 'leaf-(MAC 가림)'), JSON.stringify(vrows.map((x) => x.hostname)));
  assert.equal(vrows.find((x) => x.port === 'Ethernet3' && x.servers)?.servers[0].ref, 'vm:vm-1', '고르기 값은 가림에서 뺀다');
});

test('⑤ 가림 마무리 — 고르기 토큰(MAC 모양 16진)은 그대로 · 그 밖의 MAC 모양 글자는 가린다', async () => {
  const t = maskedIdToken('edge-kr\u000110.0.0.9');
  const b = await RT.maskNetPathBody({ rows: [{ ref: t, name: 'leaf-001c73aabbcc', note: '00:1c:73:aa:bb:cc' }], ref: t, peer: { ref: t, name: 'x' } });
  assert.equal(b.rows[0].ref, t); assert.equal(b.ref, t); assert.equal(b.peer.ref, t);
  assert.equal(b.rows[0].name, 'leaf-(MAC 가림)'); assert.ok(noMac(b));
  // 라우트 넷 모두 비관리자 판본을 이 마무리로 감싼다(공통 처리 /tools/cvp 밖 — 점검 B S3)
  const src = fs.readFileSync(path.join(ROOT, 'server/src/routes/api/netPath.js'), 'utf8');
  assert.equal((src.match(/heavyJson\(req, res, heavyKey\('netpath-[a-z]+'[^\n]*, finishing\(admin, async \(hx\) => \{/g) || []).length, 4);
});
