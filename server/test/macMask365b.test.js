import './_isolateConfig.js';
/**
 * test/macMask365b.test.js — v3.65 반증 3차 T1(재현): 브랜치 판(2096c3b7b ~ c0102541f)이 만든 MAC 키 기록 표(mac_key_seen — 옛 구조)가 남은 DB 를
 *   다음 판으로 열면 장비 · 이벤트 저장이 'no column named agent' 로 실패해 CVP 수집이 멈췄다. 최종 구조는 기록 표를 쓰지 않고(색인 없이 모양으로 가린다 —
 *   cvp/keyMask.js 머리말) 열 때 그 표 · 표지를 지운다. 새 프로세스로 옛 표를 만든 DB 를 열어 ① 표 · 표지가 지워지고 ② 장비 · 이벤트 저장이 된다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { openRawDb } from './_rawDb.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macmask365b-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
const DB_MOD = new URL('../src/cvp/db.js', import.meta.url).href;
const run = (code) => execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { env: { ...process.env, CONFIG_DIR: tmp, DB_DIR: '' }, encoding: 'utf8', timeout: 60_000 });

test('브랜치 판의 옛 MAC 키 기록 표가 남은 DB — 열 때 지우고 장비 · 이벤트 저장이 된다(반증 3차 T1)', () => {
  run(`const db = await import('${DB_MOD}'); await db.saveDevices({ agent: '', cvpId: 'c1', devices: [{ key: 'JPE00000001', ts: Date.now(), hostname: 'leaf1', ports: [] }] }); console.log('ok');`);
  const file = path.join(tmp, 'cvp.db');
  // 2096c3b7b 판 구조(device_key PK) + 표지 — 그 판을 돌린 DB 처럼
  const c = openRawDb(file);
  c.exec("DROP TABLE IF EXISTS mac_key_seen; CREATE TABLE mac_key_seen (device_key TEXT PRIMARY KEY, first_ts INTEGER, last_ts INTEGER); INSERT INTO mac_key_seen VALUES ('001c73aabbcc', 1, 1);");
  c.exec("INSERT OR REPLACE INTO cvp_kv (k, v) VALUES ('mac_key_seen_v1', '1'), ('mac_key_seen_v2', '0')");
  c.close();
  const out = run(`
    const db = await import('${DB_MOD}');
    const r1 = await db.saveDevices({ agent: '', cvpId: 'c1', devices: [{ key: '001c73aabbcd', ts: Date.now(), hostname: '', ports: [] }, { key: 'JPE00000002', ts: Date.now(), hostname: 'leaf2', ports: [] }] });
    const r2 = await db.saveEvents('', 'c1', [{ key: 'e1', ts: Date.now() - 1000, severity: 'warning', title: 't', devices: ['001c73aabbcd'] }]);
    console.log(JSON.stringify({ devices: r1.devices, events: r2.saved }));`);
  const r = JSON.parse(out.trim().split('\n').pop());
  assert.equal(r.devices, 2, '시리얼 장비 · MAC 키 장비 모두 저장된다');
  assert.equal(r.events, 1);
  const d = new DatabaseSync(file);
  const t = d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mac_key_seen'").get();
  const marks = d.prepare("SELECT k FROM cvp_kv WHERE k LIKE 'mac_key_seen_%'").all();
  d.close();
  assert.equal(t, undefined, '옛 표는 지워진다');
  assert.deepEqual(marks, [], '표지도 지워진다');
});
