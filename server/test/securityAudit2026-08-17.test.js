import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// v3.18.8: 이 파일이 만든 임시 폴더는 시험이 끝나면 지운다(지우지 않아 전량 실행마다 /tmp 에 쌓였다 — tmpCleanup3188 이 고정).
//   exit 에서 한 번 더 지운다 — 모듈의 종료 flush(util/exitFlush.js)가 뒤늦게 다시 만든 폴더(수 MB 실측)까지.
const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다(늦게 flush 되는 기록기와의 경합 — exit 에서 한 번 더) */ } } };
test.after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

// v2.322 전체 소스 보안 감사 — 확정 12건 조치 회귀 방지(순수 판정·소스 계약 검사).
const TMP = tmpDir('secaudit-2026-test-');
process.env.CONFIG_DIR = TMP;

const SRC = new URL('../src/', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, SRC), 'utf8');

/* ── [HIGH] /tools/vmware-config scope — buildVmwareConfigExport allowed 필터 ── */
test('vmwareExport: allowed(Set) 로 사이트·NSX 매니저를 교집합 필터(무귀속 매니저 숨김)', async () => {
  const mod = await import('../src/backup/vmwareExport.js');
  // store/nsxStore 를 직접 못 바꾸므로 소스 계약을 검사(핵심: allowed 파라미터가 vcs·mgrs 필터에 쓰임).
  const s = read('backup/vmwareExport.js');
  assert.match(s, /allowed = null/); // 시그니처에 allowed 옵션
  assert.match(s, /!allowed \|\| allowed\.has\(v\.id\)/); // 사이트 필터
  assert.match(s, /allowed && \(m\.vcenterId && allowed\.has\(m\.vcenterId\)\)|!allowed \|\| \(m\.vcenterId && allowed\.has/); // NSX 귀속 필터(무귀속 숨김)
  assert.equal(typeof mod.buildVmwareConfigExport, 'function');
});

test('checksLogs: vmware-config·network-check 라우트가 scopedVcenterIds 를 적용', () => {
  const s = read('routes/api/checksLogs.js');
  // vmware-config: allowed 계산 + 범위 밖 vcenterId 404 + export 에 allowed 전달
  assert.match(s, /const allowed = scopedVcenterIds\(req\.user, store\.get\(\)\)/);
  assert.match(s, /buildVmwareConfigExport\(\{ vcenterId: reqVc, allowed \}\)/);
  assert.match(s, /reqVc && allowed && !allowed\.has\(reqVc\)\) return res\.status\(404\)/);
  // network-check: scope 전달
  assert.match(s, /getNetworkCheck\(scopedVcenterIds\(req\.user, store\.get\(\)\)\)/);
});

/* ── [MEDIUM] ip-ping scope + GET requirePerm ── */
test('hardwareGpu: ip-ping POST/GET 에 inUserScope 404 + GET requirePerm', () => {
  const s = read('routes/api/hardwareGpu.js');
  assert.match(s, /api\.get\('\/tools\/ip-ping', requirePerm\('tools'\)/);
  const seg = s.slice(s.indexOf("api.post('/tools/ip-ping'"), s.indexOf("api.get('/tools/gpu/vms'"));
  assert.equal((seg.match(/inUserScope\(req\.user, store\.get\(\), vcenterId\)/g) || []).length, 2, 'POST·GET 양쪽 inUserScope');
});

/* ── [MEDIUM] AD 라우트 requireEnrolled ── */
test('auth: adminOnly 에 requireEnrolled 포함(부트스트랩 세션 AD 설정 변경 차단)', () => {
  const s = read('routes/auth.js');
  assert.match(s, /const adminOnly = \[authMiddleware, requireEnrolled, requireRole\('admin'\)\]/);
  assert.match(s, /import \{[^}]*requireEnrolled[^}]*\} from '\.\.\/auth\/auth\.js'/);
});

/* ── [LOW] idrac host-power serviceTag scope ── */
test('vmMetrics: 범위 계정은 요청 serviceTag 무시하고 스냅샷 host.serviceTag 로만 폴백', () => {
  const s = read('routes/api/vmMetrics.js');
  assert.match(s, /const scoped = !!scopedVcenterIds\(req\.user, snap\)/);
  assert.match(s, /scoped \? \(host\?\.serviceTag/);
});

/* ── [MEDIUM] gpu/settings.js 원자적 쓰기 + preserveCorrupt ── */
test('gpu/settings: atomicWriteFileSync 사용 + 로드 catch preserveCorrupt', () => {
  const s = read('gpu/settings.js');
  assert.match(s, /import \{ atomicWriteFileSync, preserveCorrupt(?:, \w+)* \} from '\.\.\/util\/atomicWrite\.js'/);   // v3.123: 쓰기 가능 여부(fileWriteProblem)도 같은 모듈에서 가져온다
  assert.match(s, /atomicWriteFileSync\(FILE,/);
  assert.match(s, /catch \(e\) \{ (?:_loadErr\.corrupt\(e\); )?preserveCorrupt\(FILE, e\.message\); return \{\}; \}/);   // 36회차 F4: 손상 기억(_loadErr) 뒤 보존
  assert.doesNotMatch(s, /fs\.writeFileSync\(FILE/, 'writeFileSync 직접 쓰기 잔존 금지');
});

/* ── [LOW] 자격증명 스토어 6종 preserveCorrupt ── */
test('자격증명 스토어 6종: 로드 catch 에 preserveCorrupt(FILE) 존재', () => {
  for (const f of ['horizon/horizon.js', 'agent/deployRegistry.js']) {
    const s = read(f);
    assert.match(s, /preserveCorrupt/, `${f}: preserveCorrupt import/호출`);
    assert.match(s, /import \{ atomicWriteFileSync, preserveCorrupt \}/, `${f}: import`);
  }
  // 결정(78 남긴 것 ①): idrac/registry 는 공용 등록부 읽기(util/registryCore.js makeLoadError.read — 손상이면 preserveCorrupt(사유 포함), 읽기 오류는 원본 유지)로 옮겼다.
  //   손상 → 보존본 · 읽기 오류 → 원본 유지 · 저장 거절은 decideRegistry3189 가 실제 파일로 고정한다.
  {
    const s = read('idrac/registry.js');
    assert.match(s, /import \{ atomicWriteFileSync(?:, \w+)* \} from '\.\.\/util\/atomicWrite\.js'/, 'idrac/registry.js: 원자적 쓰기');
    assert.match(s, /loadErr\.read\(FILE, parseServers\)/, 'idrac/registry.js: 공용 등록부 읽기(손상 보존)');
  }
  // 95회차 F1: gpu/physicalRegistry 도 공용 등록부 읽기(makeLoadError.read — 손상이면 preserveCorrupt, 읽기 오류는 원본 유지 · 쓰기 409)로 옮겼다(gpuAudit95 가 실제 파일로 고정).
  {
    const s = read('gpu/physicalRegistry.js');
    assert.match(s, /import \{ atomicWriteFileSync \} from '\.\.\/util\/atomicWrite\.js'/, 'gpu/physicalRegistry.js: 원자적 쓰기');
    assert.match(s, /loadErr\.read\(FILE, parsePhysical\)/, 'gpu/physicalRegistry.js: 공용 등록부 읽기(손상 보존)');
  }
  // 93회차 F3: idrac/scanRanges 도 공용 등록부 읽기(makeLoadError.read — 손상이면 preserveCorrupt, 읽기 오류는 원본 유지)로 옮겼다(idracPartAudit93 F3 가 실제 파일로 고정).
  {
    const s = read('idrac/scanRanges.js');
    assert.match(s, /import \{ atomicWriteFileSync \} from '\.\.\/util\/atomicWrite\.js'/, 'idrac/scanRanges.js: 원자적 쓰기');
    assert.match(s, /loadErr\.read\(FILE, parseRanges\)/, 'idrac/scanRanges.js: 공용 등록부 읽기(손상 보존)');
  }
  // 76회차 F5: proxy/registry 는 공용 읽기(util/jsonFileLoad makeJsonFileReader — 손상이면 preserveCorrupt, 읽기 오류는 원본 유지)로 옮겼다.
  //   손상 → 보존본 · 읽기 오류 → 원본 유지는 proxyAudit76 이 실제 파일로 고정한다.
  {
    const s = read('proxy/registry.js');
    assert.match(s, /import \{ atomicWriteFileSync \} from '\.\.\/util\/atomicWrite\.js'/, 'proxy/registry.js: 원자적 쓰기');
    assert.match(s, /import \{ makeJsonFileReader \} from '\.\.\/util\/jsonFileLoad\.js'/, 'proxy/registry.js: 공용 읽기(손상 보존)');
    assert.match(s, /makeJsonFileReader\(\(\) => FILE,/, 'proxy/registry.js: 그 파일을 공용 읽기로');
  }
});

/* ── [LOW] secretVault 정책 손상 시 평문 다운그레이드 금지 ── */
test('secretVault: 정책 파일 손상 시 직전 유효 정책 유지(plain 무음 폴백 금지)', () => {
  const s = read('security/secretVault.js');
  assert.match(s, /_lastGoodPolicy/);
  // S-07(2026-10-09): 직전 유효 정책은 '복구값' 표지와 함께 돌려준다(두 번째 load·재시작까지 — 동작은 secretsPolicyS07.test.js 가 실제 저장으로 고정).
  assert.match(s, /return \{ \.\.\._lastGoodPolicy, recovered: [^}]*'last-good', problem \}/);
  assert.match(s, /평문으로 내려가지 않도록 직전 유효 정책/);
});

/* ── [MEDIUM] WS FD 누수 catch-all + [LOW] 매핑 소유/scope 재검사 ── */
test('index: 미일치 upgrade catch-all 로 소켓 파기(FD 누수 차단)', () => {
  const s = read('index.js');
  assert.match(s, /server\.on\('upgrade', \(req, socket\) =>/);
  assert.match(s, /socket\.destroy\(\)/);
});
test('sshGateway: mappingAccessIssue 소유·scope 재검사 + handleConnection(user) 전달', () => {
  const s = read('proxy/sshGateway.js');
  assert.match(s, /export function mappingAccessIssue\(user, m\)/);
  assert.match(s, /m\.owner !== user\.username/);       // 소유자 없는 매핑도 admin 전용
  // v2.770(점검 R5-E5-1): 대상 문자열만이 아니라 (vcenterId, targetHost) 쌍 + 매핑의 중계로 재검사한다(판정은 targetHostScope.js).
  assert.match(s, /mappingTargetScopeIssue\(store\.get\(\)/); // scope 재검사
  assert.match(s, /handleConnection\(ws, user(?:, \{ ip \})?\)/);   // v3.111 A9: 작업 기록용 접속 IP 를 함께 넘긴다
  const g = read('proxy/guacdTunnel.js');
  assert.match(g, /mappingAccessIssue\(user, m\)/);
});

/* ── [LOW·보류] svcmon 비-HTTP SSRF 재검증 — 타임아웃 없는 DNS 재조회가 폴러를 지연시켜
   되돌림. http/soap 의 실행시점 재검증은 유지되어야 한다(회귀 방지). ── */
test('svcmon/checker: http/soap 실행시점 SSRF 재검증 유지 + 비-HTTP 는 접속 lookup 으로 검증(26회차 F10)', () => {
  const s = read('svcmon/checker.js');
  assert.match(s, /const reason = await ssrfBlockReasonResolved\(test\.url\)/, 'http/soap 재검증 유지');
  assert.doesNotMatch(s, /SSRF_RECHECK_TYPES/, '비-HTTP 재검증(타임아웃 없는 DNS)은 되돌림');
  // 26회차 F10: v2.322 의 '보류' 사유(시한 없는 DNS)는 v2.537 ssrfLookup(3초 시한)으로 해소 — 접속부마다 lookup 을 붙인다(추가 조회 없음)
  assert.doesNotMatch(s, /보류\(v2\.322 보안 감사 LOW/, '보류 주석은 정정됐다');
  const conns = s.match(/(?:net|tls)\.connect\(\{[^}]*\}\)/g) || [];
  assert.ok(conns.length >= 5, `접속부 ${conns.length}`);
  for (const c of conns) assert.match(c, /lookup: checkLookup\(/, c);   // 28회차 N-5: 점검 시한에 맞춘 검증 lookup(ssrfLookup 공장)
  const udp = s.match(/dgram\.createSocket\([^)]*\)/g) || [];
  assert.ok(udp.length >= 2);
  for (const c of udp) assert.match(c, /lookup: dgramLookupFor\(/, `dgram 은 bind 주소(0.0.0.0)도 lookup 으로 풀어 ssrfLookup 을 그대로 쓰면 UDP 점검이 전부 실패한다: ${c}`);
});
