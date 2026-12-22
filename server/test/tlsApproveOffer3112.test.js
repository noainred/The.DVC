/**
 * tlsApproveOffer3112.test.js — v3.112(사용자 요청): vCenter 연결 테스트가 '장비 인증서를 신뢰할 수 없어 연결을 끊었습니다' 로 실패하면
 * 화면이 '이 인증서 지문을 등록하시겠습니까?' 를 묻고, 예를 누르면 장비 신뢰에 등록(승인)한다.
 *
 * 고정하는 것
 *   ① testConnection 실패 응답에 구조화된 tlsPeer(대상·지문·사유·approvable)가 실린다 — 화면이 오류 문구를 파싱하지 않는다
 *      (스크린샷처럼 화면 폭에서 잘린 지문을 승인하면 안 된다). 그 지문 = 장비가 실제로 낸 지문(peerTrust 대기 지문)이다.
 *   ② 테스트는 아무것도 승인하지 않는다 — 승인 전 자격증명 미전송 · 다시 시험해도 여전히 거부.
 *   ③ 화면이 보내는 본문(web tlsApproveBody)이 승인 라우트의 검사(peerTarget·confirmVerified·지문 형식)를 통과하고,
 *      그 승인 뒤 같은 테스트가 성공한다(실제 자체서명 HTTPS 장비 — test/fixtures/rvI-tls).
 *   ④ 지문 등록으로 풀리지 않는 거부(엄격 모드·관리자 거부·지문 없음)는 approvable:false + 이유.
 *   ⑤ 승인 API(adminOnly + fleetOnly — POST 는 조회 ∧ 쓰기 전체)를 못 쓰는 계정은 응답의 제안을 approvable:false 로 바꾼다(누르면 403 날 버튼을 보이지 않게).
 *      판정은 승인 라우트 게이트와 같은 isFullReadWriteScope 하나 — 조회 범위 계정 · 쓰기 범위만 줄인 계정 둘 다.
 */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FX = path.join(HERE, 'fixtures', 'rvI-tls');
const pem = (n) => fs.readFileSync(path.join(FX, n));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tlsoffer3112-'));
process.env.CONFIG_DIR = TMP;
process.env.SSRF_ALLOW_LOOPBACK = 'true'; // 가짜 vCenter 가 127.0.0.1 이다
for (const k of ['TLS_PEER_POLICY', 'VC_TLS_REJECT_UNAUTHORIZED']) delete process.env[k];

let PT; let T; let REG; let ROUTE; let PEER_ROUTE; let WEB; let WEB_PEER;
before(async () => {
  PT = await import('../src/security/peerTrust.js');
  T = await import('../src/security/tlsTrust.js');
  REG = await import('../src/vcenter/registry.js');
  ROUTE = await import('../src/routes/admin/vcenters.js');
  PEER_ROUTE = await import('../src/routes/admin/peerTrust.js');
  WEB = await import('../../web/src/views/tlsApproveText.js');
  WEB_PEER = await import('../../web/src/views/peerTrustText.js');
  PT.setPeerPolicy('tls', 'enforce');
});
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ } });

/** 가짜 vCenter(자체서명) — /api/session 로그인·로그아웃에 답하고 받은 Authorization 을 기록한다. */
async function fakeVcenter() {
  const got = [];
  const srv = https.createServer({ key: pem('self-a.key'), cert: pem('self-a.crt') }, (req, res) => {
    req.resume();
    req.on('end', () => {
      got.push({ method: req.method, url: req.url, auth: req.headers.authorization || '' });
      res.setHeader('content-type', 'application/json');
      res.end(req.url === '/api/session' && req.method === 'POST' ? '"tok"' : '{}');
    });
  });
  srv.keepAliveTimeout = 1;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  PT.removePeer('tls', '127.0.0.1', port); // 운영체제가 앞 테스트의 포트를 다시 줄 수 있다 — '처음 보는 장비' 로 시작한다
  return {
    port, base: `https://127.0.0.1:${port}`, got,
    creds: () => got.filter((g) => g.auth),
    close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()); }),
  };
}
const pendingFp = (port) => PT.listPeers({ kind: 'tls' }).find((x) => x.host === '127.0.0.1' && x.port === port)?.pending?.fp || null;

test('① ② ③ 실제 자체서명 vCenter: 테스트 → 제안(지문=장비 지문) → 화면 본문으로 승인 → 다시 테스트 성공', async () => {
  const dev = await fakeVcenter();
  try {
    const body = { host: dev.base, username: 'svc', password: 'SECRET-PW' };
    const r1 = await REG.testConnection(body);
    assert.equal(r1.ok, false);
    assert.match(r1.reason, /장비 인증서를 신뢰할 수 없어 연결을 끊었습니다/);
    assert.equal(dev.creds().length, 0, '승인 전에 자격증명이 도착했다');
    const offer = r1.tlsPeer;
    assert.ok(offer, `tlsPeer 가 없다: ${JSON.stringify(r1)}`);
    assert.equal(offer.kind, 'tls');
    assert.equal(offer.host, '127.0.0.1');
    assert.equal(offer.port, dev.port);
    assert.equal(offer.reason, 'unknown');
    assert.equal(offer.approvable, true, offer.why);
    assert.equal(offer.fingerprint, pendingFp(dev.port), '제안 지문이 장비가 낸 지문(대기 지문)과 다르다');
    assert.match(offer.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/, '지문이 잘리거나 형식이 다르다');
    // 비밀은 싣지 않는다
    assert.doesNotMatch(JSON.stringify(offer), /SECRET-PW|svc/);

    assert.equal(offer.siteCollect, undefined, '중앙 직접 수집에는 위임 표지를 달지 않는다');

    // ② 테스트는 승인하지 않는다 — 다시 시험해도 거부. 사이트 위임 vCenter 면 '이 포탈 접속에만' 표지(반증 7)
    const r2 = await REG.testConnection({ ...body, collectMode: 'site' });
    assert.equal(r2.ok, false);
    assert.equal(r2.tlsPeer?.siteCollect, true);
    assert.equal(dev.creds().length, 0);

    // ③ 화면 본문 → 승인 라우트 검사 → 승인
    const reqBody = WEB.tlsApproveBody(offer);
    assert.equal(reqBody.confirmVerified, true);
    const t = PEER_ROUTE.peerTarget(reqBody);
    assert.equal(t.error, undefined, t.error);
    assert.ok(PT.normalizeFingerprint('tls', reqBody.fp), '화면 본문의 지문이 승인 라우트 형식 검사를 통과하지 못한다');
    const ap = PT.approvePeer(t.kind, t.host, t.port, reqBody.fp, { by: 'test' });
    assert.equal(ap.ok, true);
    assert.equal(ap.matchedPresented, true);

    const r3 = await REG.testConnection(body);
    assert.equal(r3.ok, true, `승인 뒤에도 실패: ${r3.reason}`);
    assert.equal(r3.tlsPeer, undefined);
    assert.ok(dev.creds().length >= 1, '승인 뒤 로그인 요청이 닿지 않았다');
  } finally { await dev.close(); }
});

const peerErr = (tlsPeer) => {
  const inner = new T.TlsPeerError('vCenter x:443 장비 인증서를 신뢰할 수 없어 연결을 끊었습니다', tlsPeer);
  return new TypeError('fetch failed', { cause: inner }); // undici 가 감싸는 모양
};
const FP = 'AB:'.repeat(31) + 'CD';

test('④ 지문 등록으로 풀리지 않는 거부는 approvable:false + 이유', () => {
  assert.equal(T.tlsApprovalOffer(null), null);
  assert.equal(T.tlsApprovalOffer(new Error('ECONNREFUSED')), null);

  const base = { subsystem: 'vcenter', host: 'vc.corp', port: 443, mode: 'verify', chainError: 'DEPTH_ZERO_SELF_SIGNED_CERT', fingerprint: FP };
  for (const reason of ['unknown', 'not-approved', 'changed']) {
    const o = T.tlsApprovalOffer(peerErr({ ...base, reason }));
    assert.equal(o.approvable, true, `${reason}: ${o.why}`);
    assert.equal(o.fingerprint, FP);
  }
  const strict = T.tlsApprovalOffer(peerErr({ ...base, mode: 'strict', reason: 'chain' }));
  assert.equal(strict.approvable, false);
  assert.match(strict.why, /엄격 모드/);
  // 재반증 1: 엄격 모드라도 인증서 없음 · 판정 오류에 'CA 를 등록하세요' 를 붙이지 않는다(CA 로 풀리지 않는다)
  for (const [reason, re] of [['no-cert', /인증서를 내지 않아/], ['bad-fingerprint', /지문을 읽지 못해/], ['internal', /판정하는 중 오류/]]) {
    const o = T.tlsApprovalOffer(peerErr({ ...base, fingerprint: null, mode: 'strict', reason }));
    assert.equal(o.approvable, false);
    assert.match(o.why, re, reason);
    assert.doesNotMatch(o.why, /사설 CA/, `${reason}: CA 로 풀리지 않는 거부에 CA 안내`);
  }
  const rej = T.tlsApprovalOffer(peerErr({ ...base, reason: 'rejected' }));
  assert.equal(rej.approvable, false);
  assert.match(rej.why, /거부한 지문/);
  const nofp = T.tlsApprovalOffer(peerErr({ ...base, fingerprint: null, reason: 'no-cert' }));
  assert.equal(nofp.approvable, false);
  assert.match(nofp.why, /인증서를 내지 않아/);
  // 반증 3: 판정 중 오류(internal — 지문 없음)를 '장비가 지문을 내지 않았다' 로 말하지 않는다
  const internal = T.tlsApprovalOffer(peerErr({ ...base, fingerprint: null, reason: 'internal' }));
  assert.equal(internal.approvable, false);
  assert.doesNotMatch(internal.why, /장비가 낸|장비가 인증서를/);
  assert.match(internal.why, /판정하는 중 오류/);
  // 허용 사유인데 지문 · 포트가 없으면 등록할 값이 없다(반증 1 — 포트 null 시험)
  const unknownNoFp = T.tlsApprovalOffer(peerErr({ ...base, fingerprint: null, reason: 'unknown' }));
  assert.equal(unknownNoFp.approvable, false);
  assert.match(unknownNoFp.why, /지문이 없어/);
  for (const port of [null, undefined, 'abc', 0]) {
    const o = T.tlsApprovalOffer(peerErr({ ...base, port, reason: 'unknown' }));
    assert.equal(o.approvable, false, `port=${port}`);
    assert.match(o.why, /호스트·포트/);
  }
  const resumed = T.tlsApprovalOffer(peerErr({ ...base, fingerprint: null, reason: 'resumed-unknown' }));
  assert.equal(resumed.approvable, false);
  // 지문이 실려 있어도 '등록으로 풀리는' 사유(unknown · not-approved · changed)가 아니면 열지 않는다 — 허용 목록이지 차단 목록이 아니다
  for (const reason of ['resumed-unknown', 'verdict-unavailable', 'internal', 'bad-fingerprint', 'chain', '']) {
    const o = T.tlsApprovalOffer(peerErr({ ...base, reason }));
    assert.equal(o.approvable, false, `${reason || '(빈 사유)'}: 열리면 안 된다`);
    assert.match(o.why, /풀리지 않습니다/);
  }
  const badHost = T.tlsApprovalOffer(peerErr({ ...base, host: '', reason: 'unknown' }));
  assert.equal(badHost.approvable, false);

  // 반증 5: 같은 '거부에서 바로 승인' 판정이 웹(설정 › 장비 신뢰 '최근 거부' — rejectApprovable)에도 있다. 이 제안이 여는 것 ⊆ 그 화면이 여는 것
  //   (그 화면은 확인 대화상자를 거쳐 rejected 도 승인한다 — 빠른 등록은 더 좁다). 같은 입력 격자로 대조한다.
  const reasons = ['unknown', 'not-approved', 'changed', 'rejected', 'no-cert', 'bad-fingerprint', 'resumed-unknown', 'internal', 'verdict-unavailable', 'chain', ''];
  let opened = 0;
  for (const reason of reasons) for (const mode of ['verify', 'strict', 'pin', '']) for (const fingerprint of [FP, null]) for (const host of ['vc.corp', '']) for (const port of [443, null]) {
    const raw = { ...base, reason, mode, fingerprint, host, port };
    const o = T.tlsApprovalOffer(peerErr(raw));
    const w = WEB_PEER.rejectApprovable(raw);
    if (o.approvable) {
      opened++;
      assert.equal(w.ok, true, `빠른 등록은 열리는데 설정 화면은 막는다: ${JSON.stringify(raw)} — ${w.why}`);
    }
    if (!w.ok) assert.equal(o.approvable, false, JSON.stringify(raw));
  }
  // 열리는 조합 = 허용 사유 3 × 엄격이 아닌 모드 3(verify · pin · 빈 값) × 지문 · 호스트 · 포트가 모두 있는 1 — 격자가 헛돌지 않았다는 확인
  assert.equal(opened, 9);
});

test('⑤ 범위 계정 — 제안을 approvable:false 로(승인 API 는 조회 ∧ 쓰기 전체 범위 전용)', () => {
  const r = { ok: false, reason: 'x', tlsPeer: { kind: 'tls', host: 'vc', port: 443, fingerprint: FP, reason: 'unknown', approvable: true, why: '' } };
  const full = { username: 'adm', role: 'admin' };
  const readScoped = { username: 'adm-a', role: 'admin', scope: { vcenters: ['vc-a'] } };
  const writeScoped = { username: 'adm-w', role: 'admin', scope: { writeVcenters: ['vc-a'] } };   // 조회 무제한 + 쓰기만 줄인 계정(v2.733 함정)
  for (const u of [readScoped, writeScoped]) {
    const scoped = ROUTE.scopeTlsOffer(r, u);
    assert.equal(scoped.tlsPeer.approvable, false, `${u.username}: 승인 API 가 403 인 계정에 '예, 등록' 을 열면 안 된다`);
    assert.match(scoped.tlsPeer.why, /전체 범위/);
    assert.equal(scoped.tlsPeer.fingerprint, FP, '지문 · 대상은 그대로 보여 준다(장비 신뢰 화면에서 대조할 수 있게)');
  }
  assert.equal(r.tlsPeer.approvable, true, '원본 객체를 바꾸면 안 된다');
  assert.equal(ROUTE.scopeTlsOffer(r, full), r, '전체 범위는 그대로');
  assert.equal(ROUTE.scopeTlsOffer(r, null).tlsPeer.approvable, true, '사용자 없음은 범위 제한 없음으로 읽힌다(라우트는 adminOnly 뒤라 이 경우가 없다) — 판정 코어와 같은 답');
  const ok = { ok: true, ms: 5 };
  assert.equal(ROUTE.scopeTlsOffer(ok, readScoped), ok);
  const na = { ok: false, tlsPeer: { ...r.tlsPeer, approvable: false, why: '엄격' } };
  assert.equal(ROUTE.scopeTlsOffer(na, readScoped), na, '이미 불가면 이유를 덮어쓰지 않는다');
  // 라우트 배선: 범위 분기 · 전체 분기 · 전체 테스트 셋 다 요청자(req.user)로 거친다
  const src = fs.readFileSync(path.join(HERE, '../src/routes/admin/vcenters.js'), 'utf8');
  assert.match(src, /scopeTlsOffer\(await testConnection\(req\.body \|\| \{\}, \{ pinSavedHost: true \}\), req\.user\)/);
  assert.match(src, /res\.json\(scopeTlsOffer\(await testConnection\(req\.body \|\| \{\}\), req\.user\)\)/);
  assert.match(src, /scopeTlsOffer\(await testConnection\(\{ id: vc\.id \}\)[\s\S]{0,80}req\.user\)/);
  // 판정 코어는 승인 라우트 게이트와 같은 함수(isFullReadWriteScope) — 조회 범위만 보는 사본으로 바꾸지 않는다
  const body = src.slice(src.indexOf('export function scopeTlsOffer'), src.indexOf('export function scopeTlsOffer') + 600);
  assert.match(body, /isFullReadWriteScope\(user, store\.get\(\)\)/);
});
