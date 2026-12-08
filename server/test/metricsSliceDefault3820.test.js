import './_isolateConfig.js';
/**
 * v3.84 WAL 반증 2 R1(변이 B3 생존 — 지표 DB 시험 40개 전부 통과): metrics/db.js insertManyAsync 의 기본 조각 시간(sliceMs = 15)을 1e9 로 바꿔도
 *   녹색이었다 — 이 기본값 하나로 v3.80 샘플러 조각 적재(한 트랜잭션 200~364ms 멈춤)와 v3.84 백필 조각(주 스레드 host-temp 체크포인트)이 함께 되돌아간다.
 *   기본 옵션으로 5만 행을 넣으면 여러 조각으로 나뉘어야 한다(조각 수는 기계 속도에 따라 다르다 — 1 이 아니기만 본다) · 원본 · 롤업 행은 그대로.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

test('R1 insertManyAsync 기본 옵션은 조각 트랜잭션 — 5만 행이 한 COMMIT 이 아니다 · 결과는 다 들어간다', async (t) => {
  const { getMetricsDb } = await import('../src/metrics/db.js');
  const db = await getMetricsDb();
  if (db.kind !== 'sqlite') return t.skip('node:sqlite 없음(NDJSON 폴백)');
  const HOUR = 3_600_000;
  const ts = Math.floor((Date.now() - 3 * HOUR) / HOUR) * HOUR;
  const N = 50_000;
  const rows = Array.from({ length: N }, (_, i) => ({ metric: 'temp_host', k: `r1-${i}`, v: i % 97 }));
  const r = await db.insertManyAsync(rows, ts);
  assert.ok(r.chunks > 1, `기본 조각 시간으로 여러 조각(${r.chunks}) — 1 이면 한 트랜잭션(되돌아감)`);
  const last = db.history('temp_host', `r1-${N - 1}`, ts - 1, 60_000, 10);
  assert.equal(last.length, 1, '마지막 행도 들어갔다');
});
