/**
 * views/tlsApprove3112.test.jsx — v3.112(사용자 요청): 연결 테스트가 장비 인증서 거부로 실패하면 '이 인증서 지문을 등록하시겠습니까?'
 * 패널(TlsApprovePrompt)을 띄운다. 렌더(renderToStaticMarkup)로 실제 HTML 을 본다.
 *   · 지문은 응답의 전체 값 그대로(화면 폭에서 잘린 오류 문구를 파싱하지 않는다)
 *   · 등록 불가(엄격·거부·범위 계정)는 버튼 없이 이유만
 *   · 바뀐 지문은 경고 · 등록 본문은 승인 API 필드만(note 로 관리자 메모를 덮지 않는다)
 *   · 세 화면(vCenter 관리 · 연결 테스트 · 연결 안 되는 vCenter)에 배선돼 있다
 *   반증 1회차 반영: '예, 등록' 의 실제 동작(runTlsApprove — 컴포넌트가 쓰는 같은 함수)을 가짜 send 로 돌린다 · 바뀐 지문은 확인 체크 전 버튼 잠김 ·
 *     위임 수집 안내 · 재시험 결과에 등록 사실 보존 · 늦은 응답 버림 · 호스트를 고친 뒤 옛 제안 숨김.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import TlsApprovePrompt, { tlsOfferKey } from './TlsApprovePrompt.jsx';
import { tlsOfferView, tlsApproveBody, tlsApproveOkText, runTlsApprove } from './tlsApproveText.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const h = React.createElement;
const FP = '59:38:94:1A:AA:48:0C:89:3F:EB:DD:A8:47:92:7A:B8:1F:2E:6F:7D:1B:01:72:5A:E6:58:C3:F7:A6:A0:4E:11';
const offer = (o = {}) => ({ kind: 'tls', subsystem: 'vcenter', host: '10.10.0.160', port: 443, mode: 'verify', reason: 'unknown', chainError: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', fingerprint: FP, approvable: true, why: '', ...o });
const render = (o, props = {}) => renderToStaticMarkup(h(TlsApprovePrompt, { offer: o, device: 'vCenter', ...props }));

describe('TlsApprovePrompt — 등록하시겠습니까?', () => {
  it('등록 가능: 질문 · 대상 · 전체 지문 · 별도 경로 확인 안내 · 예/아니요', () => {
    const html = render(offer());
    expect(html).toContain('이 vCenter 인증서 지문을 장비 신뢰에 등록하시겠습니까?');
    expect(html).toContain('10.10.0.160:443');
    expect(html).toContain(FP); // 잘리지 않은 전체 지문
    expect(html).toContain('<b>이 포탈이 아닌 경로</b>');
    expect(html).toContain('예, 등록');
    expect(html).toContain('아니요');
    expect(html).not.toContain('**');
    expect(html).not.toContain('함께'); // 바뀐 지문 경고는 changed 일 때만
  });
  it('바뀐 지문: 중간자 가능성 경고 + 추가(함께) 신뢰 + 확인 체크 전에는 버튼 잠김(반증 6)', () => {
    const html = render(offer({ reason: 'changed' }));
    expect(html).toContain('이전에 기록된 인증서와 지문이 다릅니다');
    expect(html).toContain('<b>함께</b>');
    expect(html).toContain('예, 등록');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('이 포탈이 아닌 경로(장비 콘솔 · 인증서 관리 화면)에서 직접 확인했습니다');
    expect(html).toMatch(/<button type="button" class="login-btn"[^>]*disabled=""[^>]*>예, 등록<\/button>/);
    // 처음 보는 장비는 사용자 요청대로 한 번 묻는다(체크 없음 · 버튼 열림)
    const first = render(offer());
    expect(first).not.toContain('type="checkbox"');
    expect(first).not.toMatch(/<button type="button" class="login-btn"[^>]*disabled=""/);
    expect(tlsOfferView(offer({ reason: 'not-approved' })).needsCheck).toBe(false);
  });
  it('사이트 위임 vCenter: 이 포탈 접속에만 쓰인다는 안내(반증 7)', () => {
    const html = render(offer({ siteCollect: true }));
    expect(html).toContain('사이트 위임 수집입니다');
    expect(html).toContain('<b>이 포탈의 접속에만</b>');
    expect(render(offer())).not.toContain('사이트 위임');
  });
  it('등록 불가: 버튼 없이 이유만', () => {
    const html = render(offer({ approvable: false, why: '지문 등록(장비 신뢰 승인)은 전 법인에 공통이라 전체 범위(vCenter 제한 없는) 관리자만 할 수 있습니다.' }));
    expect(html).toContain('지문 등록 불가 — 지문 등록(장비 신뢰 승인)은');
    expect(html).not.toContain('예, 등록');
    expect(html).not.toContain('<button');
  });
  it('TLS 거부가 아니면 그리지 않는다', () => {
    expect(render(null)).toBe('');
    expect(render({ kind: 'ssh', host: 'x', port: 22 })).toBe('');
    expect(render(offer({ approvable: false, why: '' }))).toBe('');
  });
});

describe('tlsApproveText', () => {
  it('등록 본문 = 승인 API 필드만(confirmVerified true · note 없음)', () => {
    expect(tlsApproveBody(offer())).toEqual({ kind: 'tls', host: '10.10.0.160', port: 443, fp: FP, confirmVerified: true });
  });
  it('결과 문구는 서버 응답으로', () => {
    expect(tlsApproveOkText(offer(), { already: true })).toContain('이미 등록된 지문');
    expect(tlsApproveOkText(offer(), { trustedCount: 2 })).toContain('신뢰 지문 2개');
    expect(tlsApproveOkText(offer(), { trustedCount: 1 })).toBe('10.10.0.160:443 지문을 등록했습니다.');
  });
  it('사유 문구는 장비 신뢰 화면과 같은 표(peerTrustText)', () => {
    expect(tlsOfferView(offer()).reason).toContain('승인된 지문 없음');
  });
  it('key 는 대상·지문·사유가 바뀌면 바뀐다', () => {
    expect(tlsOfferKey(offer())).not.toBe(tlsOfferKey(offer({ reason: 'changed' })));
    expect(tlsOfferKey(offer())).not.toBe(tlsOfferKey(offer({ fingerprint: FP.replace('11', '12') })));
  });
});

describe('runTlsApprove — \'예, 등록\' 의 실제 동작(반증 1)', () => {
  const calls = [];
  const sendOf = (impl) => async (...args) => { calls.push(args); return impl(...args); };
  it('성공: 승인 API 를 본문 그대로 부르고 결과 문구를 돌려준다', async () => {
    calls.length = 0;
    const res = await runTlsApprove(offer(), sendOf(() => ({ ok: true, fp: FP, trustedCount: 1 })));
    expect(calls).toEqual([['/admin/security/peer-trust/approve', 'POST', { kind: 'tls', host: '10.10.0.160', port: 443, fp: FP, confirmVerified: true }]]);
    expect(res).toMatchObject({ ok: true, okText: '10.10.0.160:443 지문을 등록했습니다.' });
  });
  it('400 본문(ok:false)은 실패 — 재시험(onApproved)으로 넘어가지 않는다', async () => {
    const res = await runTlsApprove(offer(), sendOf(() => ({ ok: false, reason: '이 장비에는 승인 지문이 이미 4개입니다(상한)' })));
    expect(res).toEqual({ ok: false, err: '이 장비에는 승인 지문이 이미 4개입니다(상한)' });
    expect((await runTlsApprove(offer(), sendOf(() => null))).ok).toBe(false);
    expect((await runTlsApprove(offer(), sendOf(() => ({ reason: 'x' })))).ok).toBe(false);   // ok 가 true 가 아니면 성공이 아니다
  });
  it('던지면(403 · 503 · 네트워크) 그 문구로 실패', async () => {
    const res = await runTlsApprove(offer(), sendOf(() => { throw new Error('권한이 없습니다(403)'); }));
    expect(res).toEqual({ ok: false, err: '권한이 없습니다(403)' });
  });
  it('컴포넌트가 같은 함수를 쓰고, 실패면 onApproved 를 부르지 않는다', () => {
    const s = fs.readFileSync(path.resolve(HERE, './TlsApprovePrompt.jsx'), 'utf8');
    expect(s).toMatch(/const res = await runTlsApprove\(offer, sendJson\);\s*if \(!res\.ok\) \{ setErr\(res\.err\); setPhase\('ask'\); return; \}/);
    expect(s).toMatch(/onApproved\?\.\(res\.okText, res\.r\)/);
    expect(s).toMatch(/if \(v\.needsCheck && !checked\) return;/);
    expect(s).toMatch(/disabled=\{phase === 'busy' \|\| \(v\.needsCheck && !checked\)\}/);
    expect(s).toMatch(/onClick=\{\(\) => setPhase\('no'\)\}>아니요/);
  });
});

describe('배선 — 세 화면이 응답의 tlsPeer 로 패널을 띄운다', () => {
  const src = (p) => fs.readFileSync(path.resolve(HERE, p), 'utf8');
  it('vCenter 관리 수정 창: 실패 응답의 tlsPeer 를 담고, 등록 뒤 다시 테스트', () => {
    const s = src('./VCenterAdmin.jsx');
    expect(s).toMatch(/tlsPeer: r\.tlsPeer \|\| null/);
    expect(s).toMatch(/<TlsApprovePrompt key=\{tlsOfferKey\(msg\.tlsPeer\)\}/);
    expect(s).toMatch(/onApproved=\{\(okText\) => test\(okText \|\| '인증서 지문을 등록했습니다'\)\}/);   // 재반증 2: 서버 답('이미 등록된 지문' 등)으로 말한다
    expect(s).toMatch(/catch \(e\) \{ setMsg\(\{ ok: false, text: `\$\{pre\}\$\{e\.message\}` \}\); \}/);   // 재시험이 던져도 등록 사실을 남긴다
    expect(s).toMatch(/const pre = head \? `\$\{head\.endsWith\('\.'\) \? head\.slice\(0, -1\) : head\} → ` : '';/);
    expect(s).toMatch(/onClick=\{\(\) => test\(\)\}/); // 클릭 이벤트가 prefix 로 들어가지 않게
  });
  it('vCenter 관리 수정 창: 실패 뒤 호스트를 고치면 옛 제안을 숨긴다(반증 4)', () => {
    const s = src('./VCenterAdmin.jsx');
    expect(s).toMatch(/tlsPeer: r\.tlsPeer \|\| null, testedHost: form\.host \}/);
    expect(s).toMatch(/msg && !msg\.ok && msg\.tlsPeer && msg\.testedHost === form\.host && \(/);
  });
  it('vCenter 연결 테스트 도구 · 연결 안 되는 vCenter 창: key 로 새로 묻고, 등록 사실을 재시험 결과에 남긴다(반증 2)', () => {
    const conn = src('./VCenterConnTest.jsx');
    expect(conn).toMatch(/r\.tlsPeer && <TlsApprovePrompt key=\{tlsOfferKey\(r\.tlsPeer\)\}[^>]*onApproved=\{\(okText\) => testOne\(vc, okText\)\}/);
    expect(conn).toMatch(/\{ \.\.\.r, testing: false, tlsNote \}/);
    expect(conn).toMatch(/r && !r\.testing && r\.tlsNote && <div[^>]*>🔐 \{r\.tlsNote\}<\/div>/);
    const app = src('../App.jsx');
    expect(app).toMatch(/c\.tlsPeer && <TlsApprovePrompt key=\{tlsOfferKey\(c\.tlsPeer\)\}[^>]*onApproved=\{\(okText\) => runCheck\(v, okText\)\}/);
    expect(app).toMatch(/\{ \.\.\.r, testing: false, tlsNote \}/);
    expect(app).toMatch(/c && !c\.testing && c\.tlsNote && <div[^>]*>🔐 \{c\.tlsNote\}<\/div>/);
  });
  it('연결 테스트 도구: 늦게 온 이전 응답은 버린다(반증 8 — 행 재시험 · 전체 테스트 겹침)', () => {
    const conn = src('./VCenterConnTest.jsx');
    expect(conn).toMatch(/const n = nextSeq\(vc\.id\);/);
    expect(conn).toMatch(/if \(isLatest\(vc\.id, n\)\) setResults\(\(m\) => \(\{ \.\.\.m, \[vc\.id\]: \{ \.\.\.r,/);
    expect(conn).toMatch(/if \(isLatest\(vc\.id, n\)\) setResults\(\(m\) => \(\{ \.\.\.m, \[vc\.id\]: \{ ok: false,/);
    expect(conn).toMatch(/targets\.forEach\(\(v\) => \{ seqs\[v\.id\] = nextSeq\(v\.id\); \}\);/);
    expect(conn).toMatch(/if \(seqs\[x\.id\] != null && isLatest\(x\.id, seqs\[x\.id\]\)\) map\[x\.id\]/);
    // 재반증 3: 응답에 없는 행은 '테스트 중…' 에 멈추지 않고 '시험하지 않음' — 실패로 세지 않는다
    expect(conn).toMatch(/if \(!map\[v\.id\] && isLatest\(v\.id, seqs\[v\.id\]\)\) map\[v\.id\] = \{ testing: false, notTested: true \};/);
    expect(conn).toMatch(/results\[v\.id\] && !results\[v\.id\]\.testing && !results\[v\.id\]\.notTested\);/);
    expect(conn).toMatch(/r && !r\.testing && !r\.ok && !r\.notTested && \(/);
    expect(conn).toMatch(/\{r && !r\.testing && r\.notTested && <span/);   // 다시 시험하는 동안에는 '결과에 없음' 을 지운다
  });
});
