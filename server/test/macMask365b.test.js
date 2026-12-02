import './_isolateConfig.js';
/**
 * test/macMask365b.test.js — v3.65 MAC 키 기록 표(mac_key_seen) 처음 채우기(반증 시험 공백 M9 · M10 · R4).
 *   v3.65 전 DB(기록 표 · 표지 없음)를 새 프로세스로 처음 열 때, 장비 목록에서 이미 지워진 장비의 MAC 키가 남은 표마다 거둬지는가 —
 *   ① 같이 열기 때(v1): device_latest · port_latest · cvp_fault_state · cvp_fault_event · l2_meta · cvp_snap_dev · dev_linkhist
 *   ② 열고 난 뒤 조각으로(v2): cvp_event.devices_json · ep_loc.device
 *   표마다 다른 MAC 을 넣어 **표 하나를 빼도** 실패하게 한다. 표본 표(port_sample · port_daily)는 훑지 않는다(남은 위험 — 문서).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macmask365b-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
const DB_MOD = new URL('../src/cvp/db.js', import.meta.url).href;
const run = (code) => execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { env: { ...process.env, CONFIG_DIR: tmp, DB_DIR: '' }, encoding: 'utf8', timeout: 60_000 });

const V1 = ['device_latest', 'port_latest', 'cvp_fault_state', 'cvp_fault_event', 'l2_meta', 'cvp_snap_dev', 'dev_linkhist'];
const keyOf = (i) => `001c73e0${String(i).padStart(4, '0')}`;

test('옛 DB 를 처음 열면 표마다 남은 MAC 키를 거둔다(v1 같이 · v2 조각) · 표지는 한 번', () => {
  // 1) 스키마를 만든다(새 프로세스 — 이 모듈의 열기 상태를 쓰지 않는다)
  run(`const db = await import('${DB_MOD}'); await db.saveDevices({ agent: '', cvpId: 'c1', devices: [{ key: 'JPE00000001', ts: Date.now(), hostname: 'leaf1', ports: [] }] }); console.log('ok');`);
  const file = path.join(tmp, 'cvp.db');
  assert.ok(fs.existsSync(file));
  // 2) v3.65 전 DB 처럼 — 기록 표 · 표지를 비우고, 표마다 다른 MAC 키를 넣는다(NOT NULL 칸은 빈 값으로 채운다)
  const c = new DatabaseSync(file);
  c.exec("DELETE FROM mac_key_seen; DELETE FROM cvp_kv WHERE k LIKE 'mac_key_seen_%'");
  const fill = (table, cols) => {
    const info = c.prepare(`PRAGMA table_info(${table})`).all();
    const names = []; const vals = [];
    for (const col of info) {
      if (col.name in cols) { names.push(col.name); vals.push(cols[col.name]); }
      else if (col.notnull && col.dflt_value == null) { names.push(col.name); vals.push(/INT/i.test(col.type) ? 1 : (/BLOB/i.test(col.type) ? Buffer.from('x') : 'x')); }
    }
    c.prepare(`INSERT INTO ${table} (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`).run(...vals);
  };
  V1.forEach((t, i) => fill(t, { agent: 'edge-b', cvp_id: 'c1', device_key: keyOf(i) }));   // 엣지 행 — 기록 표의 엣지(상한 몫)도 그 엣지여야 한다
  fill('cvp_event', { agent: '', cvp_id: 'c1', ev_key: 'e1', ts: 1, severity: 'warning', devices_json: JSON.stringify([keyOf(50), 'JPE9']), seen_at: 1 });
  fill('ep_loc', { agent: '', cvp_id: 'c1', mac: '0050569a0001', device: keyOf(51), port: 'Ethernet1', at: 1 });
  c.close();
  // 3) 새 프로세스로 처음 연다 — v2 는 다음 틱부터 조각으로 도니 표지가 설 때까지 기다린 뒤 색인 원천을 읽는다
  const out = run(`
    const db = await import('${DB_MOD}');
    await db.deviceKeyNames();
    const { DatabaseSync } = await import('node:sqlite');
    for (let i = 0; i < 100; i++) {
      const k = new DatabaseSync(${JSON.stringify(file)}).prepare("SELECT v FROM cvp_kv WHERE k='mac_key_seen_v2'").get();
      if (k) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    console.log(JSON.stringify((await db.deviceKeyNames()).rows.map((r) => r.key)));`);
  const keys = new Set(JSON.parse(out.trim().split('\n').pop()));
  V1.forEach((t, i) => assert.ok(keys.has(keyOf(i)), `${t} 에만 남은 키 ${keyOf(i)}`));
  assert.ok(keys.has(keyOf(50)), '이벤트 본문(devices_json)에만 남은 키');
  assert.ok(keys.has(keyOf(51)), '위치 결과(ep_loc.device)에만 남은 키');
  const d = new DatabaseSync(file);
  const marks = Object.fromEntries(d.prepare("SELECT k, v FROM cvp_kv WHERE k LIKE 'mac_key_seen_%'").all().map((r) => [r.k, r.v]));
  const seen = d.prepare('SELECT device_key FROM mac_key_seen').all().map((r) => r.device_key);
  const rows = d.prepare('SELECT agent, src, device_key AS k FROM mac_key_seen').all();
  d.close();
  assert.ok(marks.mac_key_seen_v1 && marks.mac_key_seen_v2, JSON.stringify(marks));
  assert.ok(!seen.includes('JPE00000001') && !seen.includes('JPE9'), 'MAC 모양 키만 기록');
  V1.forEach((t, i) => assert.deepEqual(rows.filter((r) => r.k === keyOf(i)).map((r) => [r.agent, r.src]), [['edge-b', 'dev']], `${t} 의 키는 그 엣지 · 장비 출처로`));
  assert.deepEqual(rows.filter((r) => r.k === keyOf(50)).map((r) => [r.agent, r.src]), [['', 'ref']], '이벤트 ID 는 장비 목록 밖 출처');
});
