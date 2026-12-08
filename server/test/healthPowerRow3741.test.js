/**
 * v3.74.1 — 서비스 점검 '전력 수집(iDRAC/OME)' 행은 **물리 출처(iDRAC · OME · 원격)끼리만 중복 제거한 현재 전력 대수**와
 *   **같은 스냅샷에 값보다 먼저 찍은 판정 증거**(health/powerEvidence.js — 이 기동에서 폴한 대상 · 전력을 보내던 수집기)로 판정한다.
 *   기존 결함(v3.74.0 반증): `rollups.powerReporting`(없는 칸)을 읽어 '측정 호스트' 가 늘 0 · ok/off 가 원격 수집기 '개수' 로만 갈렸다.
 *   첫 수정의 결함(반증 2회차 F1 — 재현): global.powerReporting 은 vCenter 추정 호스트를 먼저 넣은 수라 iDRAC/OME 0대여도 '정상 632'.
 *   2차의 결함(반증 3회차 R1 · R2 · R4 · E2 — 재현): 비활성 · 데모 수집기 · 폴러가 건너뛰는 항목 · IDRAC_ENABLED=false 를 출처로 세었다.
 *   3차의 결함(반증 4회차 F · B · A0 · A1 — 재현): 수집기 상태가 메모리뿐이라 재시작 뒤 처음부터 끊긴 엣지가 출처에서 사라지고('꺼짐' · '정상'),
 *     기대 출처를 요청 시점 · 값을 스냅샷 시점에 읽어 재시작 직후 잠깐 '주의'(OME 첫 폴 전 · 첫 pull 뒤 스냅샷 전). 증거를 스냅샷으로 옮겼다.
 *  ① 순수 판정(powerServiceRow) — 증거만 보고 로컬 · 원격 두 부분 · 못 읽은 부분은 '—' · 모름 · 문구 규약
 *  ② 증거 셈(capture → settle) — 실제 등록부 · 상태 · 재시작 전 기록 · 읽는 사이 끝난 pull
 *  ③ 실제 getServiceCheck(목 스냅샷) — F1 · 재시작 시나리오(F · A0) · 폴 전 확인 중(B) · 폴러 꺼짐 · 스냅샷만 본다(요청 시점 등록부를 읽지 않는다)
 *  ④ allMeasuredPower physicalOut — 반환 목록 불변 · 물리만 부른 결과와 같다 · remoteFresh 는 중복 제거 전 · 스냅샷에 싣지 않는다
 *  ⑤ 재시작 전 기록 파일(collector/powerSenders.js) · ⑥ 폴 주기 기록(idrac/pollCycle.js) · ⑦ 소스 스윕
 *  ⑧ 연결부 — 등록부 읽기 오류(마지막 — 다시 읽기 간격 30초)
 */
import './_isolateConfig.js';
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'healthPower3741-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DATA_DIR: DIR, IDRAC_DB_DIR: DIR, DATA_SOURCE: 'mock', AUTH_ENABLED: 'true', IPAM_WRITE_WORKER: '0' });
after(() => {
  try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ }
  process.once('exit', () => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 종료 중 */ } });
});
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const REG = path.join(DIR, 'idrac.json');
const COLS = path.join(DIR, 'collectors.json');
const SENDERS = path.join(DIR, 'collector-power-state.json');

const { store } = await import('../src/store.js');
const { config } = await import('../src/config.js');
const H = await import('../src/health/services.js');
const CS = await import('../src/collector/state.js');
const EVM = await import('../src/health/powerEvidence.js');
const PS = await import('../src/collector/powerSenders.js');
const PC = await import('../src/idrac/pollCycle.js');

beforeEach(() => { PC._resetIdracPollCycleForTest(); PS._resetPowerSendersForTest(); fs.rmSync(SENDERS, { force: true, recursive: true }); });

const PH = (o = {}) => ({ idrac: 0, ome: 0, remote: 0, ...o });
const LOC = (o = {}) => ({ idrac: 0, ome: 0, attempted: 0, cycleDone: true, stopped: false, ...o });
const REM = (o = {}) => ({ targets: 0, live: 0, stale: 0, failing: 0, waiting: 0, unrecorded: 0, pullOff: 0, pullOffStale: 0, ...o });
const EV = (o = {}) => ({ pollerOn: true, demo: false, local: LOC(), remote: REM(), ...o });
const snapOf = (physical, evidence = EV(), extra = {}) => ({ measuredPower: { servers: 632, physical, evidence, vcenterEstimated: 632, ...extra }, rollups: { global: { powerReporting: 632 } } });
const row = (snap, o = {}) => H.powerServiceRow({ snap, ...o });
const BAD_TEXT = /—\s*—|—\s*(대|개|곳)|undefined|null|NaN|Infinity|\[object|`/;
const VC = ' · vCenter 추정 632대(판정에 넣지 않음)';

test('① powerServiceRow — 증거만 보고 로컬 · 원격 두 부분으로 판정 · vCenter 추정은 근거가 아니다 · 못 읽은 부분은 모름', () => {
  const T = 1_700_000_000_000;
  let r = H.powerServiceRow({ snap: snapOf(PH({ idrac: 3, ome: 2, remote: 1 }), EV({ local: LOC({ idrac: 4, ome: 1, attempted: 5 }), remote: REM({ targets: 1, live: 1 }) })), now: T });
  assert.equal(r.status, 'ok'); assert.equal(r.at, T);
  assert.equal(r.detail, `물리 실측 6대(iDRAC 3 · OME 2 · 원격 1) · 폴 대상 iDRAC 4대 · OME 연결 1개 · 전력 원격 수집기 1곳${VC}`);

  // 반증 2회차 F1: 관제 콘솔 수(632 — 전부 vCenter 추정)가 있어도 물리 0 · 출처 없음이면 꺼짐
  r = row(snapOf(PH()));
  assert.equal(r.status, 'off', r.detail);
  assert.equal(r.detail, `물리 실측 0대(iDRAC 0 · OME 0 · 원격 0) · 전력 출처(폴 대상 iDRAC/OME · 전력을 보내는 원격 수집기)가 없습니다 · 폴 대상 iDRAC 0대 · OME 연결 0개 · 전력 원격 수집기 0곳${VC}`);

  // 로컬: 이 기동에서 폴한 대상이 있는데 값 0 → 주의 · 아직 폴 전(재시작 직후 · 새 등록) → 확인 중(반증 4회차 B) · 긴급중단 → 모름 · 폴러 꺼짐 → 출처 아님(R4)
  r = row(snapOf(PH(), EV({ local: LOC({ idrac: 5, attempted: 5 }) })));
  assert.equal(r.status, 'warn'); assert.match(r.detail, /이 기동에서 폴한 iDRAC · OME 5곳에서 전력 값이 하나도 없습니다 · 폴 대상 iDRAC 5대/);
  assert.equal(row(snapOf(PH(), EV({ local: LOC({ ome: 1, attempted: 1 }) }))).status, 'warn');
  r = row(snapOf(PH(), EV({ local: LOC({ ome: 1, attempted: 0, cycleDone: false }) })));
  assert.equal(r.status, 'unknown', `OME 첫 폴 전(캐시가 메모리뿐) — 주의가 아니다: ${r.detail}`);
  assert.match(r.detail, /기동\(또는 등록\) 뒤 iDRAC · OME 폴이 아직 끝나지 않아 확인 중입니다/);
  assert.equal(row(snapOf(PH(), EV({ local: LOC({ idrac: 1, attempted: 0, cycleDone: true }) }))).status, 'unknown', '주기는 돌았지만 새 대상은 아직 폴 전');
  r = row(snapOf(PH(), EV({ local: LOC({ idrac: 2, attempted: 2, stopped: true }) })));
  assert.equal(r.status, 'unknown'); assert.match(r.detail, /긴급중단이 풀린 뒤 iDRAC · OME 폴이 아직 끝나지 않아 확인 중입니다/, '마지막 주기가 중단으로 멈춘 기록 — 지금은 풀렸다(반증 5회차 결함 3)');
  // 지금 긴급중단 중 — 스냅샷이 얼어 있다(store.refresh 가 돌지 않는다): 중단 전 판정(주의 · 정상)을 그대로 보이지 않는다
  for (const ev of [EV({ local: LOC({ idrac: 2, attempted: 2 }) }), EV({ remote: REM({ live: 1 }) })]) {
    r = row(snapOf(PH({ remote: 2 }), ev), { stoppedNow: true });
    assert.equal(r.status, 'unknown');
    assert.equal(r.detail, `물리 실측 2대(iDRAC 0 · OME 0 · 원격 2) · 긴급중단 중 — 수집과 스냅샷 갱신이 멈춰 판정하지 않습니다(수는 중단 전 스냅샷)${VC}`);
  }
  // 긴급중단이 켜진 채 기동 — 첫 수집이 오지 않는 원인은 긴급중단이다(반증 6회차 B: '첫 수집 전' 이라고만 말했다) · 집계를 못 읽어도 같다
  assert.equal(row(snapOf(PH(), EV()), { stoppedNow: true, beforeFirst: true }).detail, '물리 실측 — · 긴급중단 중 — 수집과 스냅샷 갱신이 멈춰 판정하지 않습니다');
  assert.equal(row(undefined, { stoppedNow: true }).status, 'unknown');
  assert.match(row(undefined, { stoppedNow: true }).detail, /^물리 실측 — · 긴급중단 중 — /);
  r = row(snapOf(PH(), EV({ pollerOn: false, local: LOC({ idrac: 5, ome: 1, attempted: 6 }) })));
  assert.equal(r.status, 'off', r.detail); assert.match(r.detail, /iDRAC 폴러 꺼짐\(IDRAC_ENABLED=false\)/);
  assert.equal(row(snapOf(PH({ idrac: 2 }), EV({ pollerOn: false }))).status, 'ok', '폴러를 꺼도 아직 신선한 값은 값이다');

  // 원격: 보내던 수집기 실패(반증 F3 · 4회차 F) · 정상 pull 인데 신선한 값 0(오래됨) → 주의 · 아직 받지 못함 → 확인 중(A0) · 보내는 수집기 → 정상
  const loc4 = LOC({ idrac: 4, attempted: 4 });
  r = row(snapOf(PH({ idrac: 4, remote: 3 }), EV({ local: loc4, remote: REM({ targets: 2, live: 1, failing: 1 }) })));
  assert.equal(r.status, 'warn'); assert.match(r.detail, /전력을 보내던 원격 수집기 1곳이 실패 중입니다\(그곳 값은 갱신되지 않습니다\)/); assert.match(r.detail, /전력 원격 수집기 2곳\(실패 1\)/);
  r = row(snapOf(PH({ idrac: 4 }), EV({ local: loc4, remote: REM({ targets: 1, stale: 1 }) })));
  assert.equal(r.status, 'warn'); assert.match(r.detail, /원격 수집기 1곳이 전력 호스트를 보고했지만 신선한 전력 값이 없습니다\(오래된 표본\)/); assert.match(r.detail, /전력 원격 수집기 1곳\(오래됨 1\)/);
  r = row(snapOf(PH({ idrac: 4 }), EV({ local: loc4, remote: REM({ targets: 3, failing: 1, stale: 1, waiting: 1 }) })));
  assert.equal(r.status, 'warn');
  assert.match(r.detail, /실패 중입니다\(그곳 값은 갱신되지 않습니다\) · 원격 수집기 1곳이 전력 호스트를/, '같은 등급의 이유는 모두 싣는다');
  assert.doesNotMatch(r.detail, /확인 중입니다/, '주의 행에는 주의 이유만(확인 중 문장은 수집기 칸의 수로)');
  assert.match(r.detail, /전력 원격 수집기 2곳\(실패 1 · 오래됨 1\) · 확인 중 1곳/);
  r = row(snapOf(PH({ idrac: 4 }), EV({ local: loc4, remote: REM({ targets: 2, waiting: 2 }) })));
  assert.equal(r.status, 'unknown', '재시작 직후 — 로컬이 정상이어도 원격을 모르면 모름(A0 · 부분 합은 정상에 넣지 않는다)');
  assert.match(r.detail, /원격 수집기 2곳은 기동 뒤 아직 받지 못해 그곳 전력을 확인 중입니다 · .* · 전력 원격 수집기 0곳 · 확인 중 2곳/);
  assert.equal(row(snapOf(PH({ remote: 3 }), EV({ remote: REM({ targets: 1, live: 1 }) }))).status, 'ok');
  assert.equal(row(snapOf(PH({ remote: 3 }), EV({ remote: REM({ targets: 4 }) }))).status, 'off', '전력을 보내지 않는 수집기(SAN 전용)만 — 원격 출처 없음');
  // 부분은 정상에 넣지 않는다 — 원격 2곳 중 1곳 정상 · 1곳 확인 중이면 모름(반증 5회차 V25 — 정상이 확인 중보다 앞서면 안 된다)
  r = row(snapOf(PH({ idrac: 5, remote: 3 }), EV({ local: LOC({ idrac: 5, attempted: 5 }), remote: REM({ targets: 2, live: 1, waiting: 1 }) })));
  assert.equal(r.status, 'unknown', r.detail); assert.match(r.detail, / · 전력 원격 수집기 1곳 · 확인 중 1곳/);
  // 실패 중인데 보내는지 기록이 없다(업그레이드 첫 기동 · 새 등록 — 결함 4) → '확인 중' 이 아니라 판정 보류 · 확실한 주의는 앞선다
  r = row(snapOf(PH({ idrac: 4 }), EV({ local: loc4, remote: REM({ targets: 1, unrecorded: 1 }) })));
  assert.equal(r.status, 'unknown');
  assert.match(r.detail, /원격 수집기 1곳이 실패 중인데 전력을 보내는지 기록이 없어 판정을 보류합니다\(이 기동에서 받은 적이 없고 재시작 전 기록도 없음\) · .* · 전력 원격 수집기 0곳 · 판정 보류 1곳/);
  assert.doesNotMatch(r.detail, /업그레이드/, '기록이 없는 까닭(업그레이드 · 새 등록 · 기록 파일을 못 읽음)을 단정하지 않는다(반증 6회차 C)');
  assert.doesNotMatch(r.detail, /확인 중입니다/);
  assert.equal(row(snapOf(PH({ idrac: 4 }), EV({ local: loc4, remote: REM({ failing: 1, unrecorded: 1 }) }))).status, 'warn');
  // 주기 pull 꺼짐으로 받지 않는 곳(결함 2) → 출처가 아니다(로컬 폴러 꺼짐과 대칭) · 칸에 사실을 적는다
  r = row(snapOf(PH(), EV({ remote: REM({ targets: 2, pullOff: 2 }) })));
  assert.equal(r.status, 'off', r.detail); assert.match(r.detail, /전력 원격 수집기 0곳 · 주기 pull 꺼짐\(COLLECTOR_PULL_INTERVAL_MS=0\)으로 받지 않는 2곳/);
  assert.equal(row(snapOf(PH({ idrac: 3 }), EV({ local: LOC({ idrac: 3, attempted: 3 }), remote: REM({ pullOff: 1 }) }))).status, 'ok');
  // 반증 7회차 1: pull 꺼짐이면 죽은 엣지를 주의로 올리지 않는다(정상 운영에서도 값이 늘 오래된다) — 이 기동에 받던 값이 오래된 곳은 수로 적는다
  r = row(snapOf(PH(), EV({ remote: REM({ targets: 2, pullOff: 2, pullOffStale: 1 }) })));
  assert.equal(r.status, 'off'); assert.match(r.detail, /으로 받지 않는 2곳\(그 가운데 이 기동에 받던 값이 오래된 곳 1\)/);
  // 불변식(결함 1): 정상 근거가 있는데 물리 실측 0대 — 증거와 값이 어긋났다 → 판정 보류(거짓 정상 금지)
  r = row(snapOf(PH(), EV({ remote: REM({ targets: 1, live: 1 }) })));
  assert.equal(r.status, 'unknown'); assert.match(r.detail, /^물리 실측 0대\(iDRAC 0 · OME 0 · 원격 0\) · 정상 근거가 있는데 물리 실측 0대라 판정을 보류합니다 · /);
  // 한쪽 정상 · 다른 쪽 주의 → 주의(부분 장애를 정상으로 덮지 않는다) · 로컬 주의는 원격 확인 중보다 앞선다
  assert.equal(row(snapOf(PH({ remote: 2 }), EV({ local: LOC({ idrac: 3, attempted: 3 }), remote: REM({ live: 1 }) }))).status, 'warn');
  assert.equal(row(snapOf(PH(), EV({ local: LOC({ idrac: 3, attempted: 3 }), remote: REM({ waiting: 1 }) }))).status, 'warn');

  // 반증 3회차 R2: iDRAC 등록부를 못 읽음 → 로컬 수 '—'(값을 세는 쪽도 빈 목록을 받는다) · 로컬 모름
  r = row(snapOf(PH({ idrac: 0, remote: 0 }), EV({ local: null })));
  assert.equal(r.status, 'unknown');
  assert.match(r.detail, /^물리 실측 —\(iDRAC — · OME — · 원격 0\) · iDRAC 등록부를 읽지 못해 iDRAC · OME 를 모릅니다 · 폴 대상 iDRAC — · OME 연결 — · /, r.detail);
  // N6 — 순서를 정해 고정: 원격 정상이어도 로컬을 모르면 모름 · 원격의 확실한 주의는 로컬 모름보다 앞선다
  assert.equal(row(snapOf(PH({ remote: 2 }), EV({ local: null, remote: REM({ live: 1 }) }))).status, 'unknown');
  assert.equal(row(snapOf(PH({ remote: 2 }), EV({ local: null, remote: REM({ failing: 1 }) }))).status, 'warn');
  // 수집 서버 등록부를 못 읽음 → 원격 모름 · 로컬이 정상이어도 모름 · 로컬의 확실한 주의는 앞선다
  r = row(snapOf(PH({ idrac: 3 }), EV({ remote: null })));
  assert.equal(r.status, 'unknown'); assert.match(r.detail, /수집 서버 등록부를 읽지 못해 원격 수집기를 모릅니다 · .* · 전력 원격 수집기 —/, r.detail);
  assert.equal(row(snapOf(PH(), EV({ local: LOC({ idrac: 2, attempted: 2 }), remote: null }))).status, 'warn');

  // 증거가 없음(증거 수집이 던졌다 · 구 스냅샷) → 값은 보이되 판정하지 않는다(모름)
  for (const evidence of [null, undefined, 'x', 7]) {
    const snap = snapOf(PH({ idrac: 2 }));
    snap.measuredPower.evidence = evidence;   // snapOf 의 기본값(undefined → EV())을 피해 직접 넣는다
    r = row(snap);
    assert.equal(r.status, 'unknown', String(evidence));
    assert.equal(r.detail, `물리 실측 2대(iDRAC 2 · OME 0 · 원격 0) · 판정 증거(폴 대상 · 수집기 상태)를 모으지 못해 판정하지 않습니다${VC}`);
  }
  // 집계를 못 읽음(측정 전력 없음 · physical 없음 · 칸이 수가 아님) → 행 전체 모름 · '—' · 단위 없음
  for (const snap of [undefined, {}, { measuredPower: null }, { measuredPower: { servers: 632 } }, snapOf(null), snapOf(PH({ idrac: null })),
    snapOf(PH({ ome: '' })), snapOf(PH({ remote: [] })), snapOf('x')]) {
    r = row(snap);
    assert.equal(r.status, 'unknown', JSON.stringify(snap));
    assert.match(r.detail, /^물리 실측 — · 측정 전력 집계를 읽지 못했습니다/, r.detail);
  }
  // 첫 수집 전 → 스냅샷에 수가 있어도 모름
  r = row(snapOf(PH({ idrac: 9 }), EV({ remote: REM({ live: 4 }) })), { beforeFirst: true });
  assert.equal(r.status, 'unknown'); assert.equal(r.detail, '물리 실측 — · 첫 수집 전이라 아직 모릅니다');
  // 데모: 폴 대상 0대인데 값이 있다(합성 표본) — 모순처럼 읽히지 않게 출처를 밝힌다(반증 4회차 문구)
  assert.match(row(snapOf(PH({ idrac: 1200 }), EV({ demo: true }))).detail, /물리 실측 1200대.* · 데모 — 합성 표본\(장비 폴 없음\) · /);
  r = row(snapOf(PH(), EV({ demo: true })));   // 시드 전 — 값이 없다: '출처 없음' 과 '합성 표본' 이 한 줄에 겹치지 않는다(결함 7)
  assert.equal(r.status, 'off'); assert.doesNotMatch(r.detail, /합성 표본/); assert.match(r.detail, /폴 대상 iDRAC 0대 · OME 연결 0개/);
  // 증거 칸이 수가 아니어도 문구가 깨지지 않는다(못 읽은 칸은 0 — 판정에 '있음' 으로 넣지 않는다)
  assert.equal(row(snapOf(PH(), EV({ local: LOC({ idrac: '', attempted: null }), remote: REM({ failing: '', waiting: [] }) }))).status, 'off');

  // 문구 규약 — 조합 전부에서 줄표 겹침 · 값 없음에 단위 · 백틱 · undefined/null/NaN 없음 · 상태는 넷 중 하나
  const phs = [PH(), PH({ idrac: 1, remote: 2 }), null, 'x'];
  const locs = [LOC(), LOC({ idrac: 2, ome: 1, attempted: 3 }), LOC({ idrac: 2, cycleDone: false }), LOC({ ome: 1, stopped: true }), null];
  const rems = [REM(), REM({ live: 1 }), REM({ failing: 1, stale: 2 }), REM({ waiting: 3 }), REM({ live: 1, unrecorded: 1, pullOff: 2 }), null];
  let n = 0;
  for (const p of phs) for (const local of locs) for (const remote of rems) for (const pollerOn of [true, false]) for (const demo of [false, true]) for (const beforeFirst of [false, true]) for (const stoppedNow of [false, true]) {
    r = H.powerServiceRow({ snap: snapOf(p, EV({ local, remote, pollerOn, demo })), beforeFirst, stoppedNow });
    assert.ok(['ok', 'warn', 'unknown', 'off'].includes(r.status));
    assert.doesNotMatch(r.detail, BAD_TEXT, r.detail);
    if (r.status === 'ok') assert.ok(/^물리 실측 [1-9]\d*대/.test(r.detail), `정상이면 물리 값이 있다: ${r.detail}`);
    n++;
  }
  assert.equal(n, 1920);
});

test('② 증거 셈(capture → settle) — 폴러 · puller 와 같은 판정 · 재시작 전 기록 · 읽는 사이 끝난 pull 은 신선도를 묻지 않는다', () => {
  fs.writeFileSync(COLS, JSON.stringify({ collectors: [
    'c-live', 'c-stale', 'c-degr', 'c-fail', 'c-san', 'c-new', 'c-was', 'c-was-san', 'c-down', 'c-down2', 'c-down3',
  ].map((id, i) => ({ id, name: id, url: `https://10.3.0.${i + 1}:8443`, token: 'x', enabled: true })).concat([
    { id: 'c-off', name: 'off', url: 'https://10.3.1.1:8443', token: 'x', enabled: false },
    { id: 'c-demo', name: 'demo', url: 'https://x.demo.invalid', token: 'x', enabled: true },
    { id: 'c-nourl', name: 'nourl', token: 'x', enabled: true },
  ]) }));
  fs.writeFileSync(SENDERS, JSON.stringify({ v: 1, collectors: { 'c-was': { sends: true }, 'c-was-san': { sends: false }, 'c-down': { sends: true }, 'c-down3': { sends: false }, 'c-off': { sends: true } } }));
  PS._resetPowerSendersForTest();
  const st = {
    'c-live': { ok: true, hosts: 2 }, 'c-stale': { ok: true, hosts: 3 }, 'c-degr': { ok: true, degraded: true, hosts: 1 }, 'c-fail': { ok: false, hosts: 4 },
    'c-san': { ok: false, hosts: 0 }, 'c-down': { ok: false, at: null, neverOk: true }, 'c-down2': { ok: false, at: null, neverOk: true }, 'c-down3': { ok: false, at: null, neverOk: true },
    'c-off': { ok: false, hosts: 3 }, 'c-demo': { ok: false, hosts: 9 }, 'c-nourl': { ok: false, hosts: 9 }, 'c-gone': { ok: false, hosts: 4 },
  };
  for (const [id, s] of Object.entries(st)) CS.setCollectorStatus(id, s);
  fs.writeFileSync(REG, JSON.stringify({ servers: [
    { id: 'p1', name: 'nopw', host: '10.2.0.1', username: 'root' },
    { id: 'mock-1', name: 'mockleft', host: '10.2.0.2', username: 'root', password: 'pw' },
    { id: 'p3', name: 'disabled', host: '10.2.0.3', username: 'root', password: 'pw', enabled: false },
    { id: 'p4', name: 'target', host: '10.2.0.4', username: 'root', password: 'pw' },
    { id: 'o9', name: 'OME-T', host: '10.2.1.1', username: 'admin', password: 'pw', type: 'ome' },
  ] }));
  try {
    const fresh = new Map([['c-live', 2], ['c-degr', 1], ['c-off', 3], ['c-gone', 4]]);
    let ev = EVM.settlePowerEvidence(EVM.capturePowerEvidence(), fresh);
    assert.deepEqual(ev.remote, REM({ targets: 11, live: 2, stale: 1, failing: 2, waiting: 2, unrecorded: 1 }),
      'live=c-live·c-degr · stale=c-stale · failing=c-fail·c-down(재시작 전 기록) · waiting=c-new·c-was · unrecorded=c-down2(실패 · 기록 없음) · 비활성 · 데모 · URL 없음 · 등록부에 없음 · 안 보내는 곳 제외');
    assert.deepEqual(ev.local, { idrac: 1, ome: 1, attempted: 0, cycleDone: false, stopped: false }, '폴 대상은 p4 · o9 — 아직 폴 전');
    assert.equal(ev.pollerOn, true); assert.equal(ev.demo, true, '이 시험은 목 모드');
    assert.equal(JSON.stringify(ev).includes('c-'), false, '스냅샷에 싣는 모양에는 수집기 id 가 없다');

    // 같은 시점 규칙: 찍은 뒤(값을 읽는 사이) 새 pull 이 끝난 수집기는 신선도를 묻지 않는다(반증 4회차 A1 — 엇갈린 시각의 거짓 주의)
    const cap = EVM.capturePowerEvidence();
    CS.setCollectorStatus('c-stale', { ok: true, hosts: 3, at: Date.now() + 5 });
    ev = EVM.settlePowerEvidence(cap, fresh);
    assert.equal(ev.remote.stale, 0); assert.equal(ev.remote.live, 2); assert.equal(ev.remote.waiting, 3, '이번에는 판정하지 않는다(확인 중 — 정상으로 세지 않는다 · 반증 5회차 결함 1)');
    assert.equal(EVM.settlePowerEvidence(EVM.capturePowerEvidence(), fresh).remote.stale, 1, '그 다음 스냅샷은 다시 묻는다');
    assert.equal(EVM.settlePowerEvidence(EVM.capturePowerEvidence(), null).remote.stale, 3, '신선 수를 모르면 정상 pull 의 보내는 곳은 모두 오래됨');

    // 로컬 — 이 기동에서 폴한 대상만 기대 출처(폴 대상이 아닌 항목이 주기 결과에 있어도 세지 않는다)
    PC._resetIdracPollCycleForTest({ servers: 2, finishedAt: Date.now(), results: [{ id: 'p4' }, { id: 'o9' }, { id: 'p1' }] });
    assert.deepEqual(EVM.settlePowerEvidence(EVM.capturePowerEvidence(), fresh).local, { idrac: 1, ome: 1, attempted: 2, cycleDone: true, stopped: false });
    PC._resetIdracPollCycleForTest({ servers: 1, results: [{ id: 'p4' }] });
    assert.equal(EVM.capturePowerEvidence().local.attempted, 1);
    PC._resetIdracPollCycleForTest({ skipped: '긴급중단', results: [] });
    assert.equal(EVM.capturePowerEvidence().local.stopped, true);
    const was = config.idrac.enabled;
    config.idrac.enabled = false;
    try { assert.equal(EVM.capturePowerEvidence().pollerOn, false); } finally { config.idrac.enabled = was; }
    assert.equal(EVM.settlePowerEvidence(null, fresh), null);

    // 주기 pull 꺼짐(결함 2 · 6회차 A): 원격은 기대 출처가 아니다 — 신선한 값이 있는 곳만 정상, 나머지는 상태 꼴(실패 · 오래됨 · 받기 전)과 무관하게 출처 아님
    const wasPull = config.collector.pullIntervalMs;
    config.collector.pullIntervalMs = 0;
    try {
      ev = EVM.settlePowerEvidence(EVM.capturePowerEvidence(), fresh);
      assert.equal(ev.pullerOn, false);
      assert.deepEqual(ev.remote, REM({ targets: 11, live: 2, pullOff: 6, pullOffStale: 2 }),
        'live=c-live·c-degr(신선 값) · pullOff=c-stale·c-fail·c-new·c-was·c-down·c-down2(그 가운데 이 기동에 받던 곳 c-stale·c-fail) · 안 보내는 곳 제외');
    } finally { config.collector.pullIntervalMs = wasPull; }
  } finally {
    for (const id of Object.keys(st)) CS.clearCollectorStatus(id);
    fs.rmSync(COLS, { force: true }); fs.rmSync(REG, { force: true });
  }
});

test('②-2 증거 셈 — 상태는 capture 와 같은 키로 읽는다(손으로 적은 숫자 id) · 자기등록 표지만 있는 상태는 확인 중', () => {
  // 반증 5회차 결함 1(재현): loadCollectors 는 읽을 때 id 를 글자로 바꾸지 않는다 — 상태 맵 키가 수 7 인데 settle 이 '7' 로 읽어
  //   '읽는 사이 끝난 pull' 로 오인 · 정상으로 세어 '오래된 표본뿐인데 정상(물리 0대)' 이었다.
  fs.writeFileSync(COLS, JSON.stringify({ collectors: [{ id: 7, name: 'n7', url: 'https://10.5.0.7:8443', token: 'x', enabled: true },
    { id: 'c-reg', name: 'reg', url: 'https://10.5.0.8:8443', token: 'x', enabled: true }] }));
  CS.setCollectorStatus(7, { ok: true, hosts: 3 });
  // 반증 5회차 V30: 자기등록(routes/central.js)이 버전만 심은 상태 — 첫 pull 전(hosts 없음)은 확인 중이지 '오래됨' 이 아니다
  CS.setCollectorStatus('c-reg', { version: '3.74.0', registeredVersion: true });
  try {
    assert.equal(!!CS.getCollectorStatus(7) && !CS.getCollectorStatus('7'), true, '전제: 상태 맵 키는 원래 꼴(수)');
    let ev = EVM.settlePowerEvidence(EVM.capturePowerEvidence(), new Map());
    assert.deepEqual(ev.remote, REM({ targets: 2, stale: 1, waiting: 1 }), '숫자 id 는 오래됨(신선 값 없음) · 자기등록 표지는 확인 중');
    ev = EVM.settlePowerEvidence(EVM.capturePowerEvidence(), new Map([['7', 2]]));
    assert.deepEqual(ev.remote, REM({ targets: 2, live: 1, waiting: 1 }), '신선 수는 글자 키(service.js 가 String(collectorId) 로 센다)');
    assert.equal(JSON.stringify(ev).includes('"key"'), false, '스냅샷 모양에는 상태 키도 없다');
    const wasPull = config.collector.pullIntervalMs;
    config.collector.pullIntervalMs = 0;   // 주기 pull 꺼짐 — 자기등록 표지만 있는 곳도 '확인 중' 이 아니라 출처 아님(6회차 A)
    try { assert.deepEqual(EVM.settlePowerEvidence(EVM.capturePowerEvidence(), new Map([['7', 2]])).remote, REM({ targets: 2, live: 1, pullOff: 1 })); }
    finally { config.collector.pullIntervalMs = wasPull; }
  } finally { CS.clearCollectorStatus(7); CS.clearCollectorStatus('c-reg'); fs.rmSync(COLS, { force: true }); }
});

test('③ getServiceCheck(목 스냅샷) — F1 · 재시작 시나리오(F · A0) · 폴 전 확인 중(B) · 폴러 꺼짐 · 스냅샷만 본다', async () => {
  const pr = () => H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
  const refresh = () => store.refresh({ force: true });
  await refresh();
  const s = store.get();
  const g = s?.rollups?.global;
  assert.ok(Number.isInteger(g?.powerReporting) && g.powerReporting > 0, `전제: 관제 콘솔 수가 0 보다 크다(아니면 F1 대조가 빈 검사) — ${g?.powerReporting}`);
  assert.deepEqual(s.measuredPower?.physical, PH(), '전제: 목 모드에는 iDRAC · OME · 원격 값이 없다(목 전력은 전부 vCenter 추정)');
  assert.equal(s.measuredPower.vcenterEstimated, g.powerReporting, '목 전력 보고 서버는 전부 vCenter 추정');
  let r = pr();
  assert.ok(r, 'power 행이 있다');
  assert.equal(r.status, 'off', `반증 2회차 F1 — vCenter 추정 ${g.powerReporting}대로 '정상' 이 되면 안 된다: ${r.detail}`);
  assert.match(r.detail, new RegExp(`폴 대상 iDRAC 0대 · OME 연결 0개 · 전력 원격 수집기 0곳 · vCenter 추정 ${g.powerReporting}대\\(판정에 넣지 않음\\)$`), '목 전력은 전부 vCenter 추정 — 물리 값이 없으니 합성 표본 문구도 없다(결함 7)');

  const col = (enabled = true) => fs.writeFileSync(COLS, JSON.stringify({ collectors: [{ id: 't3741-on', name: 'on', url: 'https://10.1.0.1:8443', token: 'x', enabled }] }));
  try {
    // 스냅샷만 본다 — 등록부 · 상태를 바꿔도 다음 스냅샷 전에는 행이 그대로다(값과 증거가 같은 시점)
    col(); CS.setCollectorStatus('t3741-on', { ok: true, hosts: 2 });
    assert.equal(pr().status, 'off', '요청 시점 등록부를 읽지 않는다');
    await refresh();
    r = pr();
    assert.equal(r.status, 'warn', `정상 pull 이 전력 호스트 2를 받았는데 그 값이 없다(오래됨): ${r.detail}`);
    assert.match(r.detail, /원격 수집기 1곳이 전력 호스트를 보고했지만 신선한 전력 값이 없습니다/); assert.match(r.detail, /전력 원격 수집기 1곳\(오래됨 1\) · /);
    col(false); await refresh();
    assert.equal(pr().status, 'off', '비활성 수집기의 남은 상태는 출처가 아니다(R1)');

    // 재시작 시나리오(반증 4회차 F · A0): 메모리 상태가 비었다 — 재시작 전 기록이 '보냄' 이면 확인 중 → 처음부터 실패면 주의
    col(); CS.clearCollectorStatus('t3741-on');
    fs.writeFileSync(SENDERS, JSON.stringify({ v: 1, collectors: { 't3741-on': { sends: true, at: 1 } } })); PS._resetPowerSendersForTest();
    await refresh(); r = pr();
    assert.equal(r.status, 'unknown', `재시작 뒤 첫 pull 전 — 꺼짐이 아니다: ${r.detail}`);
    assert.match(r.detail, /원격 수집기 1곳은 기동 뒤 아직 받지 못해 그곳 전력을 확인 중입니다/);
    CS.setCollectorStatus('t3741-on', { ok: false, at: null, neverOk: true, error: 'ECONNREFUSED', fails: 1 });
    await refresh(); r = pr();
    assert.equal(r.status, 'warn', `재시작 뒤 처음부터 끊긴 '보내던' 엣지 — 꺼짐 · 정상이 아니다(F): ${r.detail}`);
    assert.match(r.detail, /전력을 보내던 원격 수집기 1곳이 실패 중입니다/);
    // 기록이 '안 보냄'(SAN 전용) 이면 재시작 앞뒤가 같다 — 출처가 아니다 · 기록이 없으면 모름
    fs.writeFileSync(SENDERS, JSON.stringify({ v: 1, collectors: { 't3741-on': { sends: false } } })); PS._resetPowerSendersForTest();
    await refresh(); assert.equal(pr().status, 'off');
    fs.rmSync(SENDERS, { force: true }); PS._resetPowerSendersForTest();
    await refresh(); assert.equal(pr().status, 'unknown', '보내는지 모르는 끊긴 엣지 — 모름(0 으로 판정하지 않는다)');
  } finally { CS.clearCollectorStatus('t3741-on'); fs.rmSync(COLS, { force: true }); }

  // 로컬: 폴 대상만 · 이 기동에서 폴하기 전에는 확인 중(B) · 폴한 뒤 값 0 이면 주의 · 폴러 꺼짐이면 출처가 아니다(R4)
  fs.writeFileSync(REG, JSON.stringify({ servers: [
    { id: 'p1', name: 'nopw', host: '10.2.0.1', username: 'root' },
    { id: 'mock-1', name: 'mockleft', host: '10.2.0.2', username: 'root', password: 'pw' },
    { id: 'p3', name: 'disabled', host: '10.2.0.3', username: 'root', password: 'pw', enabled: false },
  ] }));
  try {
    await refresh(); assert.equal(pr().status, 'off', '폴러가 건너뛰는 항목만 있으면 출처가 없다');
    fs.writeFileSync(REG, JSON.stringify({ servers: [
      { id: 'p1', name: 'nopw', host: '10.2.0.1', username: 'root' },
      { id: 'o9', name: 'OME-T', host: '10.2.1.1', username: 'admin', password: 'pw', type: 'ome' },
    ] }));
    await refresh(); r = pr();
    assert.equal(r.status, 'unknown', `OME 만 있는 중앙 · 첫 폴 전 — 주의가 아니다(B): ${r.detail}`);
    assert.match(r.detail, /폴 대상 iDRAC 0대 · OME 연결 1개/);
    PC._resetIdracPollCycleForTest({ servers: 1, finishedAt: Date.now(), results: [{ id: 'o9', type: 'ome', devices: 0 }] });
    await refresh(); r = pr();
    assert.equal(r.status, 'warn', r.detail); assert.match(r.detail, /이 기동에서 폴한 iDRAC · OME 1곳에서 전력 값이 하나도 없습니다/);
    const was = config.idrac.enabled;
    config.idrac.enabled = false;
    try {
      await refresh(); r = pr();
      assert.equal(r.status, 'off', r.detail); assert.match(r.detail, /iDRAC 폴러 꺼짐/);
    } finally { config.idrac.enabled = was; }
  } finally { fs.rmSync(REG, { force: true }); }

  // 첫 수집 전 표지가 전달된다 — 스냅샷에 수(물리 0)가 있어도 '꺼짐' 이 아니라 '첫 수집 전' 모름
  //   (목 모드는 병합 표지가 서서 publishSkeleton 이 거절한다 — store 주석이 말하는 '테스트의 직접 대입' 으로 initial 골격을 만든다)
  await refresh();
  const prev = store.snapshot;
  store.snapshot = { ...prev, initial: true };
  try {
    assert.equal(store.beforeFirstCollection(), true);
    r = pr();
    assert.equal(r.status, 'unknown', r.detail); assert.equal(r.detail, '물리 실측 — · 첫 수집 전이라 아직 모릅니다');
  } finally { store.snapshot = prev; }
  assert.equal(pr().status, 'off');
});

test('④ allMeasuredPower physicalOut — 반환 목록 불변 · 물리만 부른 결과와 같다 · remoteFresh 는 중복 제거 전 · 스냅샷에는 수만', async () => {
  const svc = await import('../src/idrac/service.js');
  const { getDb } = await import('../src/idrac/db.js');
  const ome = await import('../src/idrac/omeCache.js');
  await store.refresh({ force: true });
  const mockHost = store.get().hosts.find((h) => Number(h.powerWatts) > 0 && h.connectionState === 'CONNECTED');
  assert.ok(mockHost, '전제: vCenter 추정 전력을 가진 목 호스트');
  const now = Date.now();
  const cred = { username: 'root', password: 'pw' };
  fs.writeFileSync(REG, JSON.stringify({ servers: [
    { id: 's1', name: 'esx01', host: '10.9.0.1', hostNames: ['esx01'], ...cred },          // 아래 직접 호출의 vCenter 호스트와 같은 박스 — vcenterFirst 목록에서 빠진다
    { id: 's2', name: 'bm01', host: '10.9.0.2', hostNames: ['bm01'], ...cred },            // 베어메탈
    { id: 's3', name: 'old01', host: '10.9.0.3', enabled: false, ...cred },                // 비활성
    { id: 's4', name: 'nos01', host: '10.9.0.4', ...cred },                                // 표본 없음
    { id: 's5', name: mockHost.name, host: '10.9.0.5', hostNames: [mockHost.name], ...cred }, // 목 호스트와 같은 박스 — 스토어 목록에서 빠진다(N29)
    { id: 's6', name: 'alias-x', host: '10.9.0.6', ...cred },                              // 표시 이름만 원격 호스트와 같다 — dedup 키가 아니다(N33)
    { id: 'o1', name: 'OME-A', host: '10.9.1.1', type: 'ome', ...cred },
    { id: 'o2', name: 'OME-B', host: '10.9.1.2', type: 'ome', enabled: false, ...cred },
  ] }));
  const db = await getDb();
  for (const id of ['s1', 's2', 's3', 's5', 's6']) db.insert(id, 300, now - 60_000);
  ome.setOmeDevices('o1', [{ serviceTag: 'TAG1', name: 'ome-srv1', watts: 400 }, { serviceTag: 'TAG2', name: 'bm01', watts: 410 }]); // bm01 = s2(물리끼리 dedup)
  ome.setOmeDevices('o2', [{ serviceTag: 'TAG3', name: 'off-srv', watts: 300 }]);
  CS.setRemoteHost('esx02', { watts: 250, ts: now - 30_000, collectorId: 'c3741', serverId: 7, serverName: 'esx02' });
  CS.setRemoteHost('ome-srv1', { watts: 5, ts: now - 30_000, collectorId: 'c3741', serverId: 8, serverName: 'ome-srv1' }); // OME 와 같은 박스
  CS.setRemoteHost('alias-x', { watts: 7, ts: now - 30_000, collectorId: 'c3741', serverId: 9, serverName: 'alias-x' });
  CS.setRemoteHost('old-r', { watts: 9, ts: now - 3 * 3_600_000, collectorId: 'c3741', serverId: 10, serverName: 'old-r' }); // 신선도 밖 — 어디에도 세지 않는다
  try {
    const hosts = [{ name: 'esx01', powerWatts: 300, vcenterId: 'vc1' }, { name: 'esx02', powerWatts: 280, vcenterId: 'vc1' }];
    const key = (list) => list.map((m) => ({ ...m, ts: m.source === 'vcenter' ? null : m.ts }));
    const phys = {};
    const withOut = await svc.allMeasuredPower({ hosts, vcenterFirst: true, physicalOut: phys });
    const plain = await svc.allMeasuredPower({ hosts, vcenterFirst: true });
    assert.deepEqual(key(withOut), key(plain), '반환 목록은 physicalOut 과 무관하게 같다');
    const { remoteFresh, ...counts } = phys;
    assert.deepEqual(counts, { idrac: 4, ome: 1, remote: 2 });
    assert.deepEqual([...remoteFresh], [['c3741', 3]], '수집기별 신선 수는 물리 중복 제거 전(OME 와 같은 박스 ome-srv1 도 그 엣지가 보낸 값이다) · 오래된 old-r 제외');

    const only = await svc.allMeasuredPower({ hosts: [] });
    const bySrc = (list) => list.reduce((a, m) => ({ ...a, [m.source]: (a[m.source] || 0) + 1 }), {});
    assert.deepEqual(bySrc(only), counts, '물리만 부른 결과와 같다(별칭이 겹치는 원격 alias-x 는 다른 서버)');
    assert.deepEqual(bySrc(plain), { vcenter: 2, idrac: 3, ome: 1, remote: 1 }, 'vcenterFirst 목록의 source 로 세면 물리가 줄어든다(별도 추적기를 두는 이유)');
    const physB = {};
    await svc.allMeasuredPower({ hosts, physicalOut: physB });
    assert.deepEqual(physB, phys, '우선순위(vcenterFirst)와 무관하다');

    // 스토어 덧씌우기: s5 는 목 호스트에 가려 목록(servers)에서는 빠지지만 물리 수에는 든다(N29 — 목록의 출처별 개수로 세면 3)
    await store.refresh({ force: true });
    const mp = store.get().measuredPower;
    assert.deepEqual(mp.physical, { idrac: 4, ome: 1, remote: 2 }, '스냅샷에는 수만(수집기별 Map 은 싣지 않는다)');
    assert.equal(mp.servers, mp.vcenterEstimated + 6, '목록에는 s1 · s2 · s6 · TAG1 · esx02 · alias-x 여섯 — s5 는 목 호스트에 가렸다(빈 검사 아님)');
    assert.deepEqual(mp.evidence.local, { idrac: 5, ome: 1, attempted: 0, cycleDone: false, stopped: false });
    assert.deepEqual(mp.evidence.remote, REM(), 'c3741 은 등록부에 없다 — pull 대상이 아니다');
    const r = H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
    assert.equal(r.status, 'ok', r.detail);
    assert.match(r.detail, /^물리 실측 7대\(iDRAC 4 · OME 1 · 원격 2\) · 폴 대상 iDRAC 5대 · OME 연결 1개 · 전력 원격 수집기 0곳 · /);

    // 등록된 수집기가 신선한 값을 보냄 → live — 수집기별 신선 수(remoteFresh)가 스토어의 셈까지 전달된다(끊기면 오래됨으로 거짓 주의)
    fs.writeFileSync(COLS, JSON.stringify({ collectors: [{ id: 'c3741', name: 'c', url: 'https://10.4.0.1:8443', token: 'x', enabled: true }] }));
    CS.setCollectorStatus('c3741', { ok: true, hosts: 4 });
    try {
      await store.refresh({ force: true });
      assert.deepEqual(store.get().measuredPower.evidence.remote, REM({ targets: 1, live: 1 }));
      const r3 = H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
      assert.equal(r3.status, 'ok', r3.detail); assert.match(r3.detail, / · 전력 원격 수집기 1곳 · vCenter 추정/);
    } finally { CS.clearCollectorStatus('c3741'); fs.rmSync(COLS, { force: true }); }

    // 증거 수집이 던져도(수집 서버 등록부의 null 원소 — 등록부 정리가 던진다) 전력 집계는 계속되고 그 부분만 모름
    fs.writeFileSync(COLS, JSON.stringify({ collectors: [null] }));
    try {
      await store.refresh({ force: true });
      const mp2 = store.get().measuredPower;
      assert.ok(Number.isFinite(mp2?.totalWatts) && mp2.physical?.idrac === 4, 'Overview 전력 집계는 그대로');
      const r2 = H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
      assert.equal(r2.status, 'unknown', r2.detail); assert.match(r2.detail, /수집 서버 등록부를 읽지 못해 원격 수집기를 모릅니다/);
    } finally { fs.rmSync(COLS, { force: true }); }
  } finally {
    CS.clearCollectorHosts('c3741');
    ome.setOmeDevices('o1', []); ome.setOmeDevices('o2', []);
    fs.rmSync(REG, { force: true });
  }
});

test('⑤ 재시작 전 기록(collector-power-state.json) — 바뀔 때만 · 못 읽은 기록은 모름 · 못 읽는 동안 덮지 않는다 · 상태 파일', async () => {
  assert.equal(PS.powerSenderOf('a'), null, '파일 없음 → 모름');
  PS.notePowerSender('a', 3); PS.notePowerSender('b', 0);
  for (const bad of [NaN, '', null, undefined, [], -1, 'x']) PS.notePowerSender('c', bad);
  PS.notePowerSender('', 2); PS.notePowerSender(null, 2);
  assert.equal(PS.powerSenderOf('a'), true); assert.equal(PS.powerSenderOf('b'), false); assert.equal(PS.powerSenderOf('c'), null, "못 읽은 hosts('' · null 등)를 '안 보냄' 으로 적지 않는다");
  PS._flushPowerSendersForTest();
  const saved = JSON.parse(fs.readFileSync(SENDERS, 'utf8'));
  assert.deepEqual(Object.keys(saved.collectors).sort(), ['a', 'b']); assert.equal(saved.v, 1);
  assert.equal(saved.collectors.a.sends, true); assert.ok(Number.isFinite(saved.collectors.a.at));
  const atA = saved.collectors.a.at;
  PS._resetPowerSendersForTest();
  assert.equal(PS.powerSenderOf('a'), true, '재시작(메모리 비움) 뒤에도 안다');
  PS.notePowerSender('a', 9); PS._flushPowerSendersForTest();
  assert.equal(JSON.parse(fs.readFileSync(SENDERS, 'utf8')).collectors.a.at, atA, '값(보냄)이 같으면 다시 적지 않는다(대수 변화로 쓰기가 잦아지지 않게)');
  PS.notePowerSender('a', 0);
  assert.equal(PS.powerSenderOf('a'), false);
  assert.equal(PS.prunePowerSenders(new Set(['a'])), 1); assert.equal(PS.powerSenderOf('b'), null, '삭제된 수집 서버의 기록은 지운다');
  assert.equal(PS.prunePowerSenders(['a']), 0, 'Set 이 아니면(등록부를 못 읽은 빈 목록 등) 지우지 않는다');

  // 손상(parse 실패 · 객체 아님) → 캐시라 새로 시작(모름) · 다음 기록이 다시 채운다
  PS._resetPowerSendersForTest();   // 걸린 쓰기(prune)를 먼저 내린다 — 아래 손상 파일을 덮지 않게
  fs.writeFileSync(SENDERS, '{ broken'); PS._resetPowerSendersForTest();
  assert.equal(PS.powerSenderOf('a'), null);
  PS.notePowerSender('a', 1); PS._flushPowerSendersForTest();
  assert.equal(JSON.parse(fs.readFileSync(SENDERS, 'utf8')).collectors.a.sends, true);
  fs.writeFileSync(SENDERS, JSON.stringify({ v: 1, collectors: { a: { sends: 'yes' }, b: null, c: { sends: true }, d: 5 } })); PS._resetPowerSendersForTest();
  assert.deepEqual(['a', 'b', 'c', 'd'].map(PS.powerSenderOf), [null, null, true, null], '모양이 틀린 항목은 모름');
  fs.writeFileSync(SENDERS, '[1,2]'); PS._resetPowerSendersForTest();
  assert.equal(PS.powerSenderOf('c'), null);

  // 읽기 오류(파일 자리에 폴더) → 모름 · 쓰지 않는다(원본 위에 덮지 않게) · 던지지 않는다
  fs.rmSync(SENDERS, { force: true }); fs.mkdirSync(SENDERS); PS._resetPowerSendersForTest();
  assert.equal(PS.powerSenderOf('a'), null);
  PS.notePowerSender('a', 1); PS._flushPowerSendersForTest();
  assert.ok(fs.statSync(SENDERS).isDirectory(), '못 읽는 동안은 쓰지 않는다');
  assert.equal(PS.prunePowerSenders(new Set()), 0);
  fs.rmSync(SENDERS, { recursive: true, force: true });

  // 상태 파일 — 백업 '변경 감시' · 엣지 설정 push 가 설정으로 보지 않는다
  const { isRuntimeStateFile } = await import('../src/backup/service.js');
  assert.equal(isRuntimeStateFile(PS.POWER_SENDERS_FILE), true);
  assert.equal(PS.POWER_SENDERS_FILE, 'collector-power-state.json');
});

test('⑥ 폴 주기 기록(idrac/pollCycle.js) — 끝난 정규 주기만 · 결과의 서버 id · 긴급중단', () => {
  assert.equal(PC.lastIdracPollCycle(), null, '이 기동에서 아직 끝난 주기가 없다');
  PC.noteIdracPollCycle({ servers: 2, finishedAt: 5, results: [{ id: 1 }, { id: 'a' }, null, { name: 'x' }] });
  let c = PC.lastIdracPollCycle();
  assert.deepEqual([...c.ids].sort(), ['1', 'a']); assert.equal(c.servers, 2); assert.equal(c.at, 5); assert.equal(c.stopped, false);
  PC.noteIdracPollCycle({ at: 7, ok: 0, failed: 0, skipped: '긴급중단', results: [] });
  c = PC.lastIdracPollCycle(); assert.equal(c.stopped, true); assert.equal(c.servers, 0); assert.equal(c.at, 7);
  PC.noteIdracPollCycle({ at: 9, ok: 3, mock: true, results: [] });
  assert.equal(PC.lastIdracPollCycle().mock, true);
  PC.noteIdracPollCycle(null); PC.noteIdracPollCycle('x');
  assert.equal(PC.lastIdracPollCycle().at, 9, '이상한 입력은 무시');
});

test('⑦ 소스 스윕 — 행은 스냅샷만 본다 · 증거는 값보다 먼저 · 대상 판정은 하나 · pull 성공이 기록을 남긴다', () => {
  const read = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
  const src = read('health/services.js');
  const a = src.indexOf('export function powerServiceRow');
  const body = src.slice(a, src.indexOf('\nexport function ', a + 10));
  assert.ok(a > 0 && body.length > 800, 'powerServiceRow 를 찾았다');
  assert.doesNotMatch(body, /powerReporting|\.servers\b|rollups/, '관제 콘솔 수로 판정하지 않는다');
  assert.match(body, /\.physical\b/); assert.match(body, /\.evidence\b/);
  assert.doesNotMatch(body, /loadRegistry|loadCollectors|getCollectorStatus|registryLoadError|powerSenderOf|lastIdracPollCycle|config\./, '요청 시점의 등록부 · 상태를 읽지 않는다(값과 같은 시점 — 4회차 A1 · B)');
  assert.doesNotMatch(src, /isIdracPollTarget|isPullTarget|powerRowInputs/, '판정 입력은 스냅샷 증거 하나');
  assert.doesNotMatch(src, /\br\s*\.\s*powerReporting\b/, '옛 꼴(r = rollups || {} → r.powerReporting)');

  const st = read('store.js');
  const o = st.indexOf('export async function overlayIdracPower');
  const ob = st.slice(o, st.indexOf('\nfunction ', o) > 0 ? st.indexOf('\nfunction ', o) : o + 8000);
  const [ic, im, is] = [ob.indexOf('capturePowerEvidence('), ob.indexOf('allMeasuredPower('), ob.indexOf('settlePowerEvidence(')];
  assert.ok(ic > 0 && im > ic && is > im, `증거는 값을 읽기 전에 찍고 뒤에 셈한다(같은 시점 규칙) — ${ic} < ${im} < ${is}`);
  assert.match(ob, /evidence = capturePowerEvidence\(\); \} catch/, '증거 수집이 던져도 전력 집계는 계속된다');

  const ev = read('health/powerEvidence.js');
  for (const f of ['isIdracPollTarget(', 'isPullTarget(', 'powerSenderOf(', 'lastIdracPollCycle(', 'idracRegistryLoadError(', 'collectorRegistryLoadError(']) assert.ok(ev.includes(f), f);
  // 폴러 · puller 는 같은 판정 함수를 쓴다(복제 금지 — 증거와 어긋나면 R1 · R4 가 되살아난다)
  assert.doesNotMatch(read('idrac/poller.js'), /s\.username\s*&&\s*s\.password/, 'iDRAC 폴 대상 판정을 인라인으로 다시 쓰지 않는다');
  const pull = read('collector/puller.js');
  assert.doesNotMatch(pull, /enabled\s*!==\s*false\s*&&\s*\w+\.url\s*&&/, 'pull 대상 판정을 인라인으로 다시 쓰지 않는다');
  assert.doesNotMatch(pull, /export function isPullTarget/, '정의는 collector/pullTarget.js 하나');
  assert.ok((pull.match(/isPullTarget\(/g) || []).length >= 2, '주기 pull + 즉시 당김');
  // pull 성공 두 경로가 '전력을 보내는가' 를 남긴다(재시작 뒤 판정 — 4회차 F) · 정리는 등록부를 읽었을 때만
  assert.equal((pull.match(/setCollectorStatus\(c\.id, withUpgradeKept\(c\.id, statusFromPull\(r\)\)\);\s*if \(!r\.skipped\) notePowerSender\(c\.id, r\.hosts\);/g) || []).length, 2);
  const els = pull.indexOf('pullerStats.registryUnreadableAt = null;');
  assert.ok(els > 0 && pull.indexOf('prunePowerSenders(', els) > els && pull.indexOf('prunePowerSenders(', els) < pull.indexOf('await poolRun(', els), '정리는 등록부를 읽은 갈래에서만');
  assert.equal((pull.match(/prunePowerSenders\(/g) || []).length, 1, '정리 호출은 하나');
  assert.match(pull.slice(els), /^pullerStats\.registryUnreadableAt = null;\s*try \{\s*const ids = new Set\(loadCollectors\(\)\.map\(\(c\) => c\.id\)\);\s*clearStaleRemote\(ids\);\s*prunePowerSenders\(new Set\(\[\.\.\.ids\]\.map\(String\)\)\);/,
    '정리는 잔류 정리와 같은 갈래 · 같은 목록(등록부를 읽었을 때만 — 오류 갈래 밖으로 옮기면 못 읽은 빈 목록으로 기록을 지운다)');
  // 폴러: 끝난 정규 주기만 기록(이벤트 읽기 갈래는 기록하지 않는다)
  const pl = read('idrac/poller.js');
  const reg = pl.indexOf("withJob('idrac.poll', ");
  assert.ok(reg > 0 && pl.indexOf('noteIdracPollCycle(lastRun)', reg) > reg && pl.indexOf('noteIdracPollCycle(lastRun)', reg) < pl.indexOf('} finally {', reg), '정규 주기가 끝난 뒤 기록');
  assert.equal((pl.match(/noteIdracPollCycle\(/g) || []).length, 1, '이벤트 읽기(idrac.poll.event)는 기록하지 않는다');
});

test('⑧ 연결부 — 등록부를 못 읽으면(읽기 오류 — 폴더) 그 부분은 모름 · 수는 —', async () => {
  // ⚠ 마지막에 둔다 — 등록부 읽기 오류 뒤에는 다시 읽기 간격(30초) 동안 디스크를 보지 않아 뒤 시험이 빈 등록부를 받는다.
  const pr = () => H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
  await store.refresh({ force: true });
  assert.equal(pr().status, 'off', '전제: 등록부가 없으면 꺼짐');
  fs.mkdirSync(REG);
  try {
    await store.refresh({ force: true });
    const r = pr();
    assert.equal(r.status, 'unknown', r.detail);
    assert.match(r.detail, /^물리 실측 —\(iDRAC — · OME — · 원격 0\) · iDRAC 등록부를 읽지 못해 iDRAC · OME 를 모릅니다 · 폴 대상 iDRAC — · OME 연결 — · /, r.detail);
  } finally { fs.rmSync(REG, { recursive: true, force: true }); }
  fs.mkdirSync(COLS);
  try {
    await store.refresh({ force: true });
    const r = pr();
    assert.equal(r.status, 'unknown', r.detail); assert.match(r.detail, /수집 서버 등록부를 읽지 못해 원격 수집기를 모릅니다 · .*전력 원격 수집기 —/);
  } finally { fs.rmSync(COLS, { recursive: true, force: true }); }
});
