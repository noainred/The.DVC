import './_isolateConfig.js';
// v3.111 작업 기록 설계 정렬 A14(결정 D12 '보관 3년' · 설계 '법인 관리자도 지우지 못함'): 작업 기록 파일(지금 · 달별 보관 · 중앙의 엣지 기록)을
//   백업 폴더(backups/audit/)에 압축 사본으로 둔다. 바뀐 파일만 복사 · 원본이 지워져도 사본은 남김 · 보관 기간이 지난 달만 사본 삭제 ·
//   사본 목록(manifest.json)에 sha256 · 설정 번들 · 복원에는 섞이지 않는다(복원하지 않는다 — 추가 전용 기록).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

let B; let config; let DIR;
before(async () => {
  ({ config } = await import('../src/config.js'));
  B = await import('../src/backup/service.js');
  DIR = B.AUDIT_COPY_DIR();
});

const gunzip = (f) => zlib.gunzipSync(fs.readFileSync(f)).toString('utf8');

test('A14 — 지금 · 보관 · 엣지 기록을 압축 사본으로 · 바뀐 것만 · 원본이 지워져도 남김 · 기간 밖 달만 지움', async () => {
  const cfg = config.configDir;
  const n = new Date(); const M0 = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1);
  const ym = (k) => { const d = new Date(M0); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 7); };
  fs.writeFileSync(path.join(cfg, 'audit.ndjson'), '{"a":1}\n');
  fs.mkdirSync(path.join(cfg, 'audit-archive'), { recursive: true });
  fs.writeFileSync(path.join(cfg, 'audit-archive', `audit-${ym(5)}.ndjson`), '{"b":1}\n');
  fs.writeFileSync(path.join(cfg, 'audit-archive', 'not-audit.txt'), 'x');
  const ek = 'a-0123456789abcdef';
  fs.mkdirSync(path.join(cfg, 'edge-audit', ek), { recursive: true });
  fs.writeFileSync(path.join(cfg, 'edge-audit', 'agents.json'), '{}');
  fs.writeFileSync(path.join(cfg, 'edge-audit', ek, `audit-${ym(1)}.ndjson`), '{"c":1}\n');
  const r1 = await B.mirrorAuditFiles();
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(r1.copied, 4);
  assert.equal(gunzip(path.join(DIR, 'current', 'audit.ndjson.gz')), '{"a":1}\n');
  assert.equal(gunzip(path.join(DIR, 'archive', `audit-${ym(5)}.ndjson.gz`)), '{"b":1}\n');
  assert.equal(gunzip(path.join(DIR, 'edge-audit', ek, `audit-${ym(1)}.ndjson.gz`)), '{"c":1}\n');
  assert.ok(!fs.existsSync(path.join(DIR, 'archive', 'not-audit.txt.gz')));
  const man = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
  assert.equal(man.files['current/audit.ndjson'].sha256, crypto.createHash('sha256').update('{"a":1}\n').digest('hex'));
  // 바뀐 것만
  const r2 = await B.mirrorAuditFiles();
  assert.deepEqual({ copied: r2.copied, unchanged: r2.unchanged }, { copied: 0, unchanged: 4 });
  fs.appendFileSync(path.join(cfg, 'audit.ndjson'), '{"a":2}\n');
  const r3 = await B.mirrorAuditFiles();
  assert.equal(r3.copied, 1);
  assert.equal(gunzip(path.join(DIR, 'current', 'audit.ndjson.gz')), '{"a":1}\n{"a":2}\n');
  // 원본이 지워져도 사본은 남는다(사본은 그 경우를 위한 것)
  fs.rmSync(path.join(cfg, 'audit-archive', `audit-${ym(5)}.ndjson`));
  await B.mirrorAuditFiles();
  assert.ok(fs.existsSync(path.join(DIR, 'archive', `audit-${ym(5)}.ndjson.gz`)), '원본이 지워져도 사본은 남는다');
  // 보관 기간(하한 3년)이 지난 달의 사본만 지운다 — 작은 기간을 넘겨도 하한
  fs.writeFileSync(path.join(cfg, 'audit-archive', `audit-${ym(40)}.ndjson`), '{"old":1}\n');
  assert.equal((await B.mirrorAuditFiles()).copied, 0, '기간(3년)이 지난 달은 복사하지 않는다');
  await B.mirrorAuditFiles({ retentionDays: 2000 });   // 기간을 늘려 둔 포탈이 만든 사본
  assert.ok(fs.existsSync(path.join(DIR, 'archive', `audit-${ym(40)}.ndjson.gz`)), '늘린 기간 안이면 복사된다');
  const r5 = await B.mirrorAuditFiles({ retentionDays: 30 });
  assert.equal(r5.removed, 1, '40달 전 사본만 지운다(30일을 넘겨도 하한 3년)');
  assert.ok(!fs.existsSync(path.join(DIR, 'archive', `audit-${ym(40)}.ndjson.gz`)));
  assert.ok(fs.existsSync(path.join(DIR, 'archive', `audit-${ym(5)}.ndjson.gz`)));
});

test('A14 — 정기 백업이 사본을 만들고 결과에 싣는다 · 설정 번들 · 백업 목록에는 섞이지 않는다', async () => {
  fs.writeFileSync(path.join(config.configDir, 'marker.json'), '{"m":1}');
  const r = await B.createBackup('manual');
  assert.ok(r && /^portal-backup-/.test(r.name), JSON.stringify(r));
  // 반증 v3.111-8: 사본은 백업 사슬 밖에서 돈다 — 결과에는 시작 여부만, 끝난 뒤 상태에 결과가 남는다.
  assert.ok(r.audit && r.audit.started === true, `결과의 작업 기록 사본 시작: ${JSON.stringify(r.audit)}`);
  await B._awaitAuditMirrorForTest();
  const ms = B.auditMirrorStatus();
  assert.ok(ms.last && ms.last.ok === true && ms.running === false, `사본 결과: ${JSON.stringify(ms)}`);
  assert.equal(B.startAuditMirror(), true);
  assert.equal(B.startAuditMirror(), false, '돌고 있으면 겹쳐 시작하지 않는다');
  await B._awaitAuditMirrorForTest();
  assert.ok(B.listBackups().every((b) => /^portal-backup-/.test(b.name)), '백업 목록은 번들만');
  const arch = B.readBackup(B.listBackups()[0].name);
  assert.ok(arch, '번들을 읽었다');
  const names = Object.keys(arch.central.files);
  assert.ok(names.includes('marker.json'), `번들은 예전처럼 설정 파일을 담는다: ${names.join(', ')}`);
  assert.ok(!names.some((k) => /audit/.test(k) && /ndjson|manifest/.test(k)), `번들에 작업 기록 사본이 섞였다: ${names.filter((k) => /audit/.test(k)).join(', ')}`);
});
