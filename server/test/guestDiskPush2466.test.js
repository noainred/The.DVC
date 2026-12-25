// 게스트 디스크 회수 리포트 재개발(v2.466) — 엣지 push 수신 sanitize + 커버리지 DB 조회 회귀 고정.
//
// 근본 원인(재개발 배경): 중앙은 collectMode='site' vCenter 에 직접 SOAP 를 못 걸어 guest.disk 를
// 라이브 조회할 수 없다 → site vCenter 는 게스트 디스크 데이터가 아예 없었다. 해결: 엣지가 로컬
// vCenter 의 guest.disk 를 수집해 /api/central/guest-disk 로 push 하고 중앙이 커밋한다.
// 여기서는 (1) 엣지를 맹신하지 않는 sanitize, (2) 커버리지(수집 유무·신선도) 조회를 고정한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { sanitizeGuestDiskVms } from '../src/guestdisk/analyze.js';

test('sanitizeGuestDiskVms — 식별불가 행 제거·숫자 강제·파티션 상한', () => {
  const raw = [
    { vmId: 'vc:vm-1', vmName: 'W1', allocGB: 100, usedGB: 20, partCount: 1, parts: [{ path: 'C:\\', capGB: 100, usedGB: 20 }] },
    { vmName: 'no-id' },                                   // vmId 없음 → 버린다(DB PK)
    { vmId: 'vc:vm-2', allocGB: -5, usedGB: 'x', parts: [{ path: 'D:\\', capGB: -1, usedGB: NaN }, { /* 잡음 */ }, null] },
  ];
  const out = sanitizeGuestDiskVms(raw);
  assert.equal(out.length, 2, 'vmId 없는 행은 제외');
  assert.equal(out[0].vmName, 'W1');
  assert.equal(out[0].parts[0].capGB, 100);
  // 결정(56~75 남긴 것) 68 P1 — 기대값 갱신: 음수·비유한·글자 값은 예전에 0 으로 강제했다('0 GB VM · 비어 있는 파티션' 으로 적재 · 추이에 남았다).
  //   이제 null(못 읽음)이다 — VM 합계 null 은 commitCollection 이 적재하지 않고 skippedVms 로 세고, 값을 못 읽은 파티션은 '값 모름' 으로 센다.
  //   vmName 없으면 vmId 로 폴백(그대로).
  assert.equal(out[1].allocGB, null);
  assert.equal(out[1].usedGB, null);
  assert.equal(out[1].vmName, 'vc:vm-2');
  assert.equal(out[1].parts.length, 0, '용량 −1 · 사용 NaN 인 D: 는 0 으로 저장하지 않는다');
  assert.equal(out[1].partsUnknown, 1);
  assert.deepEqual(out[1].unknownPaths, ['D:\\']);
  // partCount 미지정이면 실제(저장한) 파티션 수로 채운다(null/잡음 · 값 모름 파티션은 걸러진 뒤 카운트).
  assert.equal(out[1].partCount, 0);
});

test('sanitizeGuestDiskVms — VM/파티션 상한으로 폭주 방지', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ vmId: `vm-${i}`, parts: Array.from({ length: 5 }, (_, j) => ({ path: `p${j}`, capGB: 1, usedGB: 1 })) }));
  const out = sanitizeGuestDiskVms(many, { maxVms: 3, maxParts: 2 });
  assert.equal(out.length, 3, 'maxVms 상한');
  assert.equal(out[0].parts.length, 2, 'maxParts 상한');
  assert.equal(out[0].partCount, 2, 'partCount 는 저장된 parts 수(상한 반영)');
});

test('sanitizeGuestDiskVms — partCount 는 엣지 신고값이 아닌 저장 파티션 수', () => {
  // 엣지가 partCount=4096 을 보내도 실제 저장 parts(상한 128 이내)만 반영해야 관측/표시가 일치.
  const raw = [{ vmId: 'vm-x', partCount: 4096, parts: [{ path: 'C:\\', capGB: 50, usedGB: 10 }, { path: 'D:\\', capGB: 20, usedGB: 5 }] }];
  const out = sanitizeGuestDiskVms(raw);
  assert.equal(out[0].partCount, 2, '신고 partCount(4096) 가 아니라 실제 parts.length(2)');
});

test('coverageByVcenter — vCenter별 데이터 유무·VM수·최신ts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-cov-'));
  process.env.GUESTDISK_DB_PATH = path.join(dir, 'guest-disk.db');
  const db = await import(`../src/guestdisk/db.js?t=${Date.now()}`);
  const gdb = await db.getDb();
  if (!gdb) { console.warn('node:sqlite 없음 — 커버리지 테스트 skip'); return; }

  const vmsA = sanitizeGuestDiskVms([
    { vmId: 'A:vm-1', vmName: 'a1', allocGB: 100, usedGB: 20, parts: [{ path: 'C:\\', capGB: 100, usedGB: 20 }] },
    { vmId: 'A:vm-2', vmName: 'a2', allocGB: 50, usedGB: 40, parts: [{ path: 'C:\\', capGB: 50, usedGB: 40 }] },
  ]);
  await db.commitCollection('A', 'VC A', vmsA, { ts: 5000, changeThresholdGB: 1 });
  await db.commitCollection('B', 'VC B', sanitizeGuestDiskVms([{ vmId: 'B:vm-1', vmName: 'b1', allocGB: 10, usedGB: 3, parts: [{ path: '/', capGB: 10, usedGB: 3 }] }]), { ts: 9000, changeThresholdGB: 1 });

  const cov = await db.coverageByVcenter(['A', 'B']);
  assert.equal(cov.get('A').vmCount, 2);
  assert.equal(cov.get('A').lastTs, 5000);
  assert.equal(cov.get('B').vmCount, 1);
  assert.equal(cov.get('B').lastTs, 9000);

  // scope 준수: 빈 배열이면 빈 결과(범위 밖 데이터 미노출), 선택 밖 vCenter 는 포함 안 함.
  assert.equal((await db.coverageByVcenter([])).size, 0);
  const only = await db.coverageByVcenter(['A']);
  assert.equal(only.size, 1);
  assert.ok(!only.has('B'));

  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});

test('commitCollection — 빈 수집은 이전 latest 를 지우지 않는다(blip 방어)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-empty-'));
  process.env.GUESTDISK_DB_PATH = path.join(dir, 'guest-disk.db');
  const db = await import(`../src/guestdisk/db.js?t=${Date.now()}-e`);
  const gdb = await db.getDb();
  if (!gdb) { console.warn('node:sqlite 없음 — 빈수집 방어 테스트 skip'); return; }

  const vc = 'vc-e';
  await db.commitCollection(vc, 'VC E', [{ vmId: 'vc-e:vm-1', vmName: 'W1', allocGB: 100, usedGB: 20, partCount: 1, parts: [{ path: 'C:\\', capGB: 100, usedGB: 20 }] }], { ts: 1000, changeThresholdGB: 1 });
  assert.equal((await db.listLatest([vc])).length, 1, '수집 후 latest 1행');

  // 빈 수집(콜드스타트/Tools 미보고 blip) — DELETE 를 건너뛰어 이전 latest 유지.
  const r = await db.commitCollection(vc, 'VC E', [], { ts: 2000, changeThresholdGB: 1 });
  assert.equal(r.skippedEmpty, true, '빈 수집은 skippedEmpty');
  assert.equal((await db.listLatest([vc])).length, 1, '빈 수집이 latest 를 지우지 않는다');

  // 실제로 VM 이 줄어든(비지 않은) 수집은 사라진 VM 을 정상 제거한다.
  await db.commitCollection(vc, 'VC E', [{ vmId: 'vc-e:vm-2', vmName: 'W2', allocGB: 50, usedGB: 10, partCount: 1, parts: [{ path: 'C:\\', capGB: 50, usedGB: 10 }] }], { ts: 3000, changeThresholdGB: 1 });
  const latest = await db.listLatest([vc]);
  assert.equal(latest.length, 1);
  assert.equal(latest[0].vmId, 'vc-e:vm-2', '비지 않은 수집은 vm_latest 를 정상 교체');

  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});

test('reclaimReport — 사용률 필터 미설정(null)이 목록을 비우지 않는다(v2.467 회귀)', async () => {
  // ★ 회귀: v2.461~2.466 은 maxRatioPct 미설정을 null 로 넘겼는데 Number(null)===0 이라
  //   '사용률 0% 이하' 필터가 조용히 돌아 사용량>0 VM 을 전부 제거했다(716대 수집돼도 0대).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-ratio-'));
  process.env.GUESTDISK_DB_PATH = path.join(dir, 'guest-disk.db');
  const db = await import(`../src/guestdisk/db.js?t=${Date.now()}-r`);
  const svc = await import(`../src/guestdisk/service.js?t=${Date.now()}-r`);
  const gdb = await db.getDb();
  if (!gdb) { console.warn('node:sqlite 없음 — reclaimReport 필터 테스트 skip'); return; }

  const vc = 'vc-r';
  // 사용량>0 인 정상 VM 3대(ratioPct 25/80/40) — 미설정 필터에서 전부 나와야 한다.
  await db.commitCollection(vc, 'VC R', [
    { vmId: 'vc-r:1', vmName: 'A', allocGB: 100, usedGB: 25, partCount: 1, parts: [{ path: 'C:\\', capGB: 100, usedGB: 25 }] },
    { vmId: 'vc-r:2', vmName: 'B', allocGB: 100, usedGB: 80, partCount: 1, parts: [{ path: 'C:\\', capGB: 100, usedGB: 80 }] },
    { vmId: 'vc-r:3', vmName: 'C', allocGB: 100, usedGB: 40, partCount: 1, parts: [{ path: 'C:\\', capGB: 100, usedGB: 40 }] },
  ], { ts: 1000, changeThresholdGB: 1 });

  // 미설정(null) — 필터가 돌면 안 된다. 3대 모두 나와야 한다.
  const rNull = await svc.reclaimReport({ allowed: null, minReclaimGB: 0, maxRatioPct: null, vcenterId: vc });
  assert.equal(rNull.vmCount, 3, '사용률 미설정이면 사용량>0 VM 도 전부 나온다(버그였다면 0)');
  assert.equal(rNull.collectedCount, 3, '수집 카운트는 필터와 무관');

  // 명시적 50% 이하 — 25·40 두 대만.
  const r50 = await svc.reclaimReport({ allowed: null, minReclaimGB: 0, maxRatioPct: 50, vcenterId: vc });
  assert.equal(r50.vmCount, 2, '사용률 50% 이하는 25·40 두 대');

  // 명시적 0% 이하 — 정상 VM 은 0대(의도된 필터, 버그 아님).
  const r0 = await svc.reclaimReport({ allowed: null, minReclaimGB: 0, maxRatioPct: 0, vcenterId: vc });
  assert.equal(r0.vmCount, 0, '명시적 0% 이하는 사용량>0 VM 을 정상 제외');

  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});
