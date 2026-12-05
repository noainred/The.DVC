import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// v3.18.8: 이 파일이 만든 임시 폴더는 시험이 끝나면 지운다(지우지 않아 전량 실행마다 /tmp 에 쌓였다 — tmpCleanup3188 이 고정).
//   exit 에서 한 번 더 지운다 — 모듈의 종료 flush(util/exitFlush.js)가 뒤늦게 다시 만든 폴더(수 MB 실측)까지.
const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다(늦게 flush 되는 기록기와의 경합 — exit 에서 한 번 더) */ } } };
after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

process.env.CONFIG_DIR = tmpDir('osinv-');
const { guestKindName } = await import('../src/inventory/osIdentity.js');
const { computeMismatch } = await import('../src/inventory/osStore.js');

test('계열(판정 코어 guestKindName — v3.73 옛 classifyOs 를 합침): 배포판 종류 이름', () => {
  const k = (os, osVersion = '', osId = '') => guestKindName({ os, osVersion, osId });
  assert.equal(k('Rocky Linux 9.4', '9.4'), 'Rocky Linux');
  assert.equal(k('CentOS Linux 7 (Core)', '7'), 'CentOS');
  assert.equal(k('Red Hat Enterprise Linux 8.6', '8.6'), 'Red Hat Enterprise Linux');
  assert.equal(k('Ubuntu 22.04.3 LTS', '22.04'), 'Ubuntu');
  assert.equal(k('Microsoft Windows Server 2019', '10.0.17763', 'windows'), 'Windows Server');
  assert.equal(k('Oracle Linux Server 8.8', '8.8'), 'Oracle Linux');
  assert.equal(k(''), '', '못 읽은 결과는 빈 칸');
});

test('computeMismatch: 계열 다르면 불일치(ESXi=CentOS, 실제=Rocky)', () => {
  assert.equal(computeMismatch('CentOS 7 (64-bit)', { os: 'Rocky Linux 9.4', family: 'Rocky', osVersion: '9.4' }), true);
});

test('computeMismatch: 메이저 버전 다르면 불일치(CentOS7→CentOS8)', () => {
  assert.equal(computeMismatch('CentOS 7 (64-bit)', { os: 'CentOS Linux 8', family: 'CentOS', osVersion: '8' }), true);
});

test('computeMismatch: 같은 계열·버전이면 일치', () => {
  assert.equal(computeMismatch('CentOS 7 (64-bit)', { os: 'CentOS Linux 7 (Core)', family: 'CentOS', osVersion: '7' }), false);
});

test('computeMismatch: 탐지값 없으면 불일치 아님', () => {
  assert.equal(computeMismatch('CentOS 7 (64-bit)', null), false);
});
