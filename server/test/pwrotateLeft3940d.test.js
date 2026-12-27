// v3.94 — 그룹 사이 연결의 회귀 시험: 회차 만들기의 디렉터리 계정 거절 · 새 값 기준 낮추기 = 약화 · 버린 예정 값 열람 라우트 · 엣지 등록부 갱신 켬 표지.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwleft-d-'));
process.env.CONFIG_DIR = tmp;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const O = await import('../src/pwrotate/ops.js');
const St = await import('../src/pwrotate/settings.js');

const row = { key: 'x:d0', kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: 'd-0000', hostName: 'd-0000', ip: '10.0.0.10', port: 22, vcenterId: 'vc', corp: 'vc', corpName: 'vc', exec: 'local', ad: 'unknown' };
const mk = (accounts) => O.createOp({ campaign: '연결 시험', kind: 'os', method: 'random', candidates: ['Old#Pass1'], accounts, pilotCount: 1 }, { by: 'alice', _targets: { rows: [row] } });

test('회차 만들기 — 디렉터리(도메인) 계정 꼴은 말없이 거르지 않고 거절한다(로그인 · Windows · 함께 바꿀 계정 모두)', async () => {
  for (const accounts of [{ linuxLogin: ['root', 'CORP\\svc'] }, { linuxLogin: ['root'], winLogin: ['admin@corp.local'] }, { linuxLogin: ['root'], extra: ['CORP\\ops'] }]) {
    await assert.rejects(mk(accounts), (e) => e.status === 400 && /디렉터리/.test(e.message), JSON.stringify(accounts));
  }
  const ok = await mk({ linuxLogin: ['root'], extra: ['localadmin'] });
  assert.ok(ok.id);
});

test('설정 — 새 값 기준(최소 길이 · 문자 종류)을 낮추는 것도 약화다, 올리는 것은 아니다', () => {
  const base = St.normalizeSettings({});
  const w = (patch) => St.weakenings(base, St.normalizeSettings({ complexity: patch }, base));
  assert.deepEqual(w({ minLen: base.complexity.minLen - 2 }), ['complexity-weaker']);
  assert.deepEqual(w({ special: false }), ['complexity-weaker']);
  assert.deepEqual(w({ minLen: base.complexity.minLen + 4 }), []);
  assert.ok(St.WEAKEN_TEXT['complexity-weaker']);
});

test('소스 — 열람 라우트가 버린 예정 값을 같은 게이트로 열고, 러너가 엣지 묶음에 등록부 갱신 표지를 싣는다', () => {
  const route = stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/pwrotate.js'), 'utf8'));
  const i = route.indexOf("adminRouter.post('/pwrotate/ledger/reveal', ...gateOtp");
  assert.ok(i > 0, '열람은 OTP 게이트');
  const body = route.slice(i, i + 1400);
  assert.match(body, /'dropped'/); assert.match(body, /L\.revealDropped\(key, account, \{ by: who\(req\), histId \}\)/); assert.match(body, /audit\(req/); assert.match(body, /no-store/);
  const runner = stripComments(fs.readFileSync(path.join(SRC, 'pwrotate/runner.js'), 'utf8'));
  assert.match(runner, /enqueueEdgeJob\(agent, mode, \{ targets: pub, credSync: set\.credSync !== false \}/);
  assert.match(runner, /const cs = r\.result\.credsync; run\.edgeSums\.set\(agent, addCredSync\(run\.edgeSums\.get\(agent\), cs\)\)/);
});
