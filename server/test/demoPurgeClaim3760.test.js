/**
 * v3.76.0 재반증 5차(구조 재설계) — '실제 엣지가 개별 토큰으로 인증한 시드 이름'(central/agentClaims.js · 토큰 파일 claimed 칸).
 *
 * 고정하는 것
 *  ① 실제 central 게이트: 이름 바인딩을 통과한 요청에서만 적는다(403 요청 · 토큰만 맞은 요청은 아니다) · 시드 이름이 아니면 적지 않는다 ·
 *     토큰을 회전 · 회수해도 남는다(데모 정리가 그 이름의 IP 스캔 자료를 지우지 않고 · 보고 끊김 알림도 데모로 빼지 않게).
 *  ② 옛 파일(claimed 칸 없음)은 그때의 증거(데모 표지 없음 ∧ 시드 이름 ∧ lastUsedAt)로 읽고, 다음 저장이 칸을 쓴다(한 번뿐).
 *  ③ 백업 복원 병합은 두 판의 합(어느 판에서든 인증했으면 사람 것이 섞였다).
 *  ④ 공용 토큰 요청은 적지 않는다(이름을 주장할 뿐 인증한 엣지가 아니다) · 저장 실패는 기억하지 않고 60초 뒤 다시 적는다.
 */
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-purge-claim-3760-'));
process.env.CONFIG_DIR = DIR;
process.env.DATA_SOURCE = 'live';
process.env.AUTH_SECRET = 'test-secret-claim-3760-xxxxxxxxxxxxxxxxxxxxxxxxx';
delete process.env.CENTRAL_TOKEN;

const express = (await import('express')).default;
const at = await import('../src/central/agentTokens.js');
const { claimedNamesOfFile } = await import('../src/central/agentClaims.js');
const { reconcileAgentTokensText } = await import('../src/backup/stagedRestore.js');
const { centralRouter } = await import('../src/routes/central.js');
const FILE = path.join(DIR, 'central-agent-tokens.json');

const app = express();
app.use(express.json());
app.use('/api/central', centralRouter);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
after(() => { srv.close(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const base = `http://127.0.0.1:${srv.address().port}/api/central`;
const get = async (p, token) => { const r = await fetch(base + p, { headers: { 'X-Central-Token': token } }); await r.text(); return r.status; };
const fileClaimed = () => JSON.parse(fs.readFileSync(FILE, 'utf8')).claimed;

test('① 실제 central 게이트 — 바인딩을 통과한 요청에서만 적는다 · 시드 이름만 · 회전 · 회수에도 남는다', async () => {
  const fra = at.issueAgentToken('mock-Edge-Frankfurt');
  const other = at.issueAgentToken('edge-plain');
  assert.equal(fra.ok && other.ok, true);
  assert.deepEqual(fileClaimed(), [], '발급만으로는 적지 않는다');
  // 다른 이름으로 요청(잘못 넣은 토큰) — 403 · 사용 시각은 찍혀도 적지 않는다
  assert.equal(await get('/assignment?agent=edge-plain', fra.token), 403);
  assert.ok(at.listAgentTokens().find((t) => t.agent === 'mock-Edge-Frankfurt').lastUsedAt > 0, '토큰은 맞았다(사용 시각)');
  assert.ok(!at.humanClaimedAgentNames().has('mock-edge-frankfurt'), '403 요청은 인증한 이름이 아니다');
  assert.deepEqual(fileClaimed(), []);
  // 틀린 토큰 — 아무것도 적지 않는다
  assert.notEqual(await get('/assignment?agent=mock-Edge-Frankfurt', 'x'.repeat(43)), 200);
  assert.deepEqual(fileClaimed(), []);
  // 바인딩 통과 — 적는다(라우트 응답과 무관 · 미들웨어가 통과시킨 요청)
  const st = await get('/assignment?agent=mock-Edge-Frankfurt', fra.token);
  assert.notEqual(st, 403, `바인딩 통과 ${st}`);
  assert.ok(at.humanClaimedAgentNames().has('mock-edge-frankfurt'));
  assert.deepEqual(fileClaimed(), ['mock-edge-frankfurt']);
  // 시드 이름이 아니면 적지 않는다
  assert.notEqual(await get('/assignment?agent=edge-plain', other.token), 403);
  assert.deepEqual(fileClaimed(), ['mock-edge-frankfurt']);
  // 회전 · 회수에도 남는다(파일 · 메모리 · 다시 읽기)
  assert.equal(at.issueAgentToken('mock-Edge-Frankfurt').ok, true);
  assert.deepEqual(fileClaimed(), ['mock-edge-frankfurt'], '회전');
  assert.equal(at.revokeAgentToken('mock-Edge-Frankfurt').ok, true);
  assert.deepEqual(fileClaimed(), ['mock-edge-frankfurt'], '회수');
  at._resetAgentTokenCache();
  assert.ok(at.humanClaimedAgentNames().has('mock-edge-frankfurt'), '다시 읽어도 남는다');
  const pred = at.unclaimedSeededEdgePredicate();
  assert.equal(pred('mock-Edge-Frankfurt'), false, '정리 대상이 아니다');
  assert.equal(pred('mock-Edge-Seoul'), true, '다른 시드 이름은 정리 대상');
  assert.equal(pred('edge-plain'), false, '시드 이름이 아니면 정리 대상이 아니다');
});

test('② 옛 파일(claimed 칸 없음) — 그때의 증거로 한 번 읽고 다음 저장이 칸을 쓴다 · 칸이 있으면 칸만 본다', () => {
  const legacy = { tokens: [
    { agent: 'mock-Edge-Virginia', hash: 'a'.repeat(64), createdAt: 1, lastUsedAt: 5, note: '' },                // 사람 토큰 · 사용 시각 — 인증한 이름
    { agent: 'mock-Edge-Shanghai', hash: 'b'.repeat(64), createdAt: 1, lastUsedAt: null, note: '' },             // 발급만
    { agent: 'mock-Edge-Seoul', hash: 'c'.repeat(64), createdAt: 1, lastUsedAt: 9, note: '', demo: true },       // 데모 항목(데모 틱의 사용 시각)
    { agent: 'edge-real', hash: 'd'.repeat(64), createdAt: 1, lastUsedAt: 9, note: '' },                         // 시드 이름이 아님
  ] };
  const seeded = (n) => /^mock-edge-(seoul|singapore|frankfurt|virginia|shanghai)$/i.test(String(n).trim());
  assert.deepEqual([...claimedNamesOfFile(legacy, seeded)], ['mock-edge-virginia']);
  assert.deepEqual([...claimedNamesOfFile(legacy)].sort(), ['edge-real', 'mock-edge-virginia'], '판정을 넘기지 않으면 거르지 않는다(데모 항목 · 사용 시각 없음은 뺀다)');
  assert.deepEqual([...claimedNamesOfFile({ ...legacy, claimed: [] }, seeded)], [], '칸이 있으면 사용 시각을 보지 않는다(바인딩 전에 찍힌다)');
  assert.deepEqual([...claimedNamesOfFile({ tokens: [], claimed: ['MOCK-Edge-Seoul ', 'edge-real', 3, null, '  ', 'mock-Edge-Shanghai'] }, seeded)].sort(), ['mock-edge-seoul', 'mock-edge-shanghai'], '칸의 값도 시드 이름 · 글자만(소문자)');
  assert.equal(claimedNamesOfFile({ claimed: ['mock-Edge-Seoul'] }, () => { throw new Error('x'); }).size, 0, '판정이 던지면 넣지 않는다');
  for (const bad of [null, [], 'x', 3, { tokens: 'x' }]) assert.equal(claimedNamesOfFile(bad).size, 0);
  fs.writeFileSync(FILE, JSON.stringify(legacy));
  at._resetAgentTokenCache();
  assert.deepEqual([...at.humanClaimedAgentNames()], ['mock-edge-virginia'], '옛 파일의 증거');
  assert.equal(at.issueAgentToken('edge-new').ok, true);   // 아무 저장
  assert.deepEqual(fileClaimed(), ['mock-edge-virginia'], '다음 저장이 칸을 쓴다');
  // 그 뒤 바인딩 전 사용 시각(예: 403 요청)이 찍혀도 칸이 있으니 늘지 않는다
  const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  j.tokens.find((t) => t.agent === 'mock-Edge-Shanghai').lastUsedAt = 99;
  fs.writeFileSync(FILE, JSON.stringify(j));
  at._resetAgentTokenCache();
  assert.deepEqual([...at.humanClaimedAgentNames()], ['mock-edge-virginia']);
  // 손상 파일이면 모른다(null — 정리는 스캔 단계를 건너뛴다)
  fs.writeFileSync(FILE, '{ 깨짐');
  at._resetAgentTokenCache();
  assert.equal(at.humanClaimedAgentNames(), null);
  assert.equal(at.noteAgentClaim('mock-Edge-Seoul'), false, '손상 중에는 적지 않는다');
  for (const n of fs.readdirSync(DIR)) if (n.startsWith('central-agent-tokens.json')) fs.rmSync(path.join(DIR, n), { force: true });
  at._resetAgentTokenCache();
});

test('③ 백업 복원 병합 — 인증한 이름은 두 판의 합(옛 판은 그 판의 증거)', () => {
  const tok = (agent, extra = {}) => ({ agent, hash: 'e'.repeat(64), createdAt: 1, lastUsedAt: null, note: '', ...extra });
  const backup = JSON.stringify({ tokens: [tok('mock-Edge-Seoul')], claimed: ['mock-edge-seoul'] });
  const current = JSON.stringify({ tokens: [tok('mock-Edge-Frankfurt')], claimed: ['mock-edge-frankfurt'] });
  assert.deepEqual(JSON.parse(reconcileAgentTokensText(backup, current).text).claimed, ['mock-edge-frankfurt', 'mock-edge-seoul']);
  const legacyBackup = JSON.stringify({ tokens: [tok('mock-Edge-Virginia', { lastUsedAt: 7 })] });
  assert.deepEqual(JSON.parse(reconcileAgentTokensText(legacyBackup, current).text).claimed, ['mock-edge-frankfurt', 'mock-edge-virginia'], '옛 판 백업의 증거');
  assert.deepEqual(JSON.parse(reconcileAgentTokensText(backup, '').text).claimed, ['mock-edge-seoul'], '지금 파일 없음(재해 복구)');
  // 병합은 시드 이름을 거르지 않는다(config 를 싣지 않는 leaf) — 읽을 때 토큰 모듈이 거른다
  const mixed = reconcileAgentTokensText(JSON.stringify({ tokens: [tok('edge-real', { lastUsedAt: 3 })] }), current).text;
  assert.deepEqual(JSON.parse(mixed).claimed, ['edge-real', 'mock-edge-frankfurt']);
  fs.writeFileSync(FILE, mixed);
  at._resetAgentTokenCache();
  assert.deepEqual([...at.humanClaimedAgentNames()], ['mock-edge-frankfurt'], '읽을 때 시드 이름만');
  for (const n of fs.readdirSync(DIR)) if (n.startsWith('central-agent-tokens.json')) fs.rmSync(path.join(DIR, n), { force: true });
  at._resetAgentTokenCache();
  // 토큰 병합 규칙은 그대로(지금 항목 우선 · 백업에만 있는 것 되살림)
  const r = reconcileAgentTokensText(backup, current);
  assert.deepEqual(JSON.parse(r.text).tokens.map((t) => t.agent), ['mock-Edge-Frankfurt', 'mock-Edge-Seoul']);
  assert.deepEqual(r.revived, ['mock-Edge-Seoul']);
});

test('④ 공용 토큰 요청은 적지 않는다 · 저장 실패는 기억하지 않고(메모리 · 파일 모두) 60초 뒤에 다시 적는다', async () => {
  fs.writeFileSync(FILE, JSON.stringify({ tokens: [], claimed: [] }));
  at._resetAgentTokenCache();
  const { config } = await import('../src/config.js');
  const prev = config.central.token;
  config.central.token = `shared-claim-3760-${'y'.repeat(32)}`;
  try {
    const st = await get('/assignment?agent=mock-Edge-Seoul', config.central.token);
    assert.ok(st !== 401 && st !== 403 && st !== 404, `공용 토큰은 받아들였다 ${st}`);
    assert.ok(!at.humanClaimedAgentNames().has('mock-edge-seoul'), '공용 토큰이 주장한 시드 이름은 인증한 이름이 아니다');
    assert.deepEqual(fileClaimed(), []);
  } finally { config.central.token = prev; }
  // 저장 실패(원자적 쓰기의 rename) — 이름을 기억하지 않는다 · 60초 안에는 다시 쓰지 않는다 · 그 뒤 다시 적는다
  const t0 = 1_800_000_000_000;
  const ren = mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('디스크 가득'), { code: 'ENOSPC' }); });
  try {
    assert.equal(at.noteAgentClaim('mock-Edge-Shanghai', t0), false, '저장 실패');
    assert.ok(!at.humanClaimedAgentNames().has('mock-edge-shanghai'), '실패한 기록은 메모리에도 없다');
  } finally { ren.mock.restore(); }
  assert.deepEqual(fileClaimed(), []);
  assert.equal(at.noteAgentClaim('mock-Edge-Shanghai', t0 + 1_000), false, '60초 안에는 다시 쓰지 않는다(요청마다 파일 쓰기 폭주 방지)');
  assert.deepEqual(fileClaimed(), []);
  assert.equal(at.noteAgentClaim('mock-Edge-Shanghai', t0 + 61_000), true, '60초 뒤 다시 적는다');
  assert.deepEqual(fileClaimed(), ['mock-edge-shanghai']);
  assert.equal(at.noteAgentClaim('mock-Edge-Shanghai', t0 + 200_000), false, '이미 적은 이름은 다시 쓰지 않는다');
  for (const n of fs.readdirSync(DIR)) if (n.startsWith('central-agent-tokens.json')) fs.rmSync(path.join(DIR, n), { force: true });
  at._resetAgentTokenCache();
});
