import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setCurrentUser } from '../../api.js';
import CredNotice from './CredNotice.jsx';
import { accountText, accessNotice, credGroup, credNotice, credOfRead, credSummary, hasNoCred, isInherited, moveDropsText, rowCred, savedNotice, sourceLabel, bmHref } from './credNotice.js';
import { isInherited as serverInherited } from '../../../../server/src/keyvault/kinds.js';

const REFS = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../server/src/bmusage/onboard/refs.js'), 'utf8');

describe('기능 화면의 계정 줄(시안 2판 ② — 칩 · 이유 · 키볼트 링크)', () => {
  it('계정 문제가 아니면 말하지 않는다', () => {
    expect(credNotice({})).toBe(null);
    expect(credNotice({ reason: '접속 시한 초과' })).toBe(null);
    for (const code of ['connect', 'timeout', 'hostkey', 'tls', 'disabled', 'edge-delegated']) expect(credOfRead({ ok: false, code, reason: 'x' })).toBe(null);
    expect(credOfRead(null)).toBe(null);
    expect(credOfRead({ ok: true, code: 'ok' })).toBe(null);
  });
  it('계정이 없으면 넣으러 · 멈췄거나 못 읽으면 보러 간다', () => {
    for (const code of ['not-configured', 'no-account']) expect(credNotice({ code, reason: '길고 다른 문구' })).toMatchObject({ chip: '계정 없음', tone: 'muted', link: '키볼트에서 넣기' });
    expect(credNotice({ stopped: true, reason: '인증 실패 3회' })).toMatchObject({ chip: '정지', tone: 'bad', why: '인증 실패 3회', link: '키볼트에서 보기' });
    expect(credNotice({ code: 'account-stopped' }).chip).toBe('정지');
    expect(credNotice({ code: 'vault-value-lost', reason: '풀지 못했습니다' })).toMatchObject({ chip: '접속 안 함', why: '풀지 못했습니다', link: '키볼트에서 보기' });
    expect(credNotice({ code: 'account-probe-unreached' })).toMatchObject({ chip: '이번엔 쉼', tone: 'warn' });
  });
  it('코드가 있으면 앞 주기의 정지 표지보다 먼저다(이번에는 못 읽어서 접속하지 않았다)', () => {
    expect(credNotice({ code: 'vault-unreadable', stopped: true }).chip).toBe('접속 안 함');
  });
  it('서버 정보 · 명령의 결과 — credCode 를 먼저 읽는다', () => {
    expect(credOfRead({ ok: false, code: 'cred', credCode: 'server-auth-stopped', reason: 'r' }).chip).toBe('정지');
    expect(credOfRead({ ok: false, code: 'not-configured', credCode: '' }).chip).toBe('계정 없음');
    expect(credOfRead({ ok: false, code: 'auth-rejected', reason: 'r' }).chip).toBe('정지');
    expect(credOfRead({ ok: false, ran: true, code: 'cred' })).toBe(null);
  });
  it('서버 창 — 새 서버는 저장이 먼저 · 무엇으로 붙는지 · 값은 없다', () => {
    expect(credSummary(undefined)).toMatchObject({ chip: '계정 없음', link: '' });
    expect(credSummary({ id: 'a', username: 'root' })).toMatchObject({ chip: '계정 없음', link: '키볼트에서 넣기' });
    expect(credSummary({ id: 'a', username: 'mon', hasPassword: true }).why).toContain('대상 전용 비밀번호(계정 mon)');
    expect(credSummary({ id: 'a', username: 'mon', hasPassword: true, keyRef: 'k' }).why).toContain('대상 전용 SSH 키(');
    expect(credSummary({ id: 'a', username: 'mon', hasPassword: true, keyRef: 'k', osAuth: 'password' }).why).toContain('대상 전용 비밀번호(');
    expect(credSummary({ id: 'a', credRef: 'c', hasPassword: true }).why).toContain('고른 공통 계정');
    expect(credSummary({ id: 'a', inherit: { addr: 'x' } }).why).toContain('물려받은 계정');
    expect(hasNoCred(undefined)).toBe(false);
  });
  it('주소 · 포트를 바꾸면 정해 둔 계정이 지워진다고 저장 전에 말한다', () => {
    const saved = { id: 's1', host: 'DB01.corp', port: 22, username: 'mon', hasPassword: true };
    expect(moveDropsText(saved, { host: ' db01.CORP ', port: '' })).toBe('');
    for (const ch of [{ host: '10.0.0.6' }, { port: 2222 }]) expect(moveDropsText(saved, { ...saved, ...ch })).toContain('지웁니다');
    for (const c of [{ keyRef: 'k' }, { credRef: 'c' }, { inherit: { addr: 'x' } }]) expect(moveDropsText({ id: 's1', host: 'a', ...c }, { host: 'b' })).toContain('지웁니다');
    expect(moveDropsText({ id: 's1', host: 'a' }, { host: 'b' })).toBe('');
    expect(moveDropsText(null, { host: 'b' })).toBe('');
  });
  it('링크는 그 대상을 바로 연다', () => {
    expect(bmHref('ab12')).toBe('#/settings/key-vault/accounts/bm%3Aab12');
    expect(bmHref('')).toBe('#/settings/key-vault');
  });
});

describe('까닭의 코드 — 서버가 내는 것을 하나씩 가른다', () => {
  const PUT = '키볼트에서 넣기'; const OK = '키볼트에서 승인'; const SEE = '키볼트에서 보기';
  const none = ['계정 없음', 'muted', PUT]; const wait = ['승인 대기', 'warn', OK]; const out = ['이 기능 밖', 'muted', SEE]; const stop = ['정지', 'bad', SEE]; const rest = ['이번엔 쉼', 'warn', SEE]; const no = ['접속 안 함', 'bad', SEE];
  const TABLE = {
    'not-configured': none, 'no-account': none, 'inherit-pending': wait, 'kind-unapproved': wait, 'own-feature': out, 'account-feature': out, 'key-feature': out, 'kind-feature': out,
    'account-stopped': stop, 'corp-stopped': stop, 'account-corp-stopped': stop, 'account-refused-here': stop, 'account-probe-unreached': rest, 'account-login-unknown': rest, 'same-cred-rejected': rest, 'same-cred-unreached': rest, 'account-moved': rest,
    'key-missing': no, 'key-unreadable': no, 'key-retired': no, 'key-parse': no, 'key-tampered': no, 'key-folder': no, 'account-missing': no, 'account-kind': no, 'account-tampered': no, 'account-os': no, 'account-other-corp': no,
    'account-no-secret': no, 'account-secret-lost': no, 'split-missing': no, 'winrm-needs-password': no, 'store-unreadable': no, 'state-unreadable': no, 'account-state-unreadable': no, 'vault-unreadable': no, 'vault-value-lost': no,
    'kind-missing': no, 'kind-off': no, 'kind-mismatch': no, 'kind-auth': no, 'dc-unreadable': no, 'kv-unreadable': no, 'kv-account-lost': no, 'edge-no-key': no,
  };
  const body = /export const AUTH_ERROR = Object\.freeze\(\{\n([\s\S]*?)\n\}\);/.exec(REFS)[1];
  const codes = [...body.matchAll(/^ {2}'([a-z-]+)':/gm)].map((m) => m[1]);
  it('AUTH_ERROR 의 코드 전부가 이 표에 있고, 표대로 칩 · 색 · 링크가 나온다', () => {
    expect(codes.length).toBeGreaterThan(35);
    expect([...codes].sort()).toEqual(Object.keys(TABLE).sort());
    for (const code of codes) { const n = credNotice({ code }); expect([code, n.chip, n.tone, n.link]).toEqual([code, ...TABLE[code]]); }
  });
  it('서버가 문구를 주지 않아도(access) 코드마다 사실을 말한다 — 일반 문구로 떨어지지 않는다 · 백틱이 없다', () => {
    const plain = credNotice({ code: 'none-such' }).why;
    for (const code of [...codes, 'server-auth-stopped', 'auth-rejected']) { const { why } = credNotice({ code }); expect([code, why === plain, why.includes('`'), why.endsWith('.')]).toEqual([code, false, false, true]); }
  });
  it('모르는 코드는 ‘접속 안 함’ + 서버가 준 까닭', () => {
    expect(credNotice({ code: 'new-code', reason: '새 까닭입니다' })).toEqual({ chip: '접속 안 함', tone: 'bad', why: '새 까닭입니다', link: SEE });
    expect(credGroup('new-code')).toBe('broken'); expect(credGroup('')).toBe(''); expect(credNotice({ code: 'toString' }).chip).toBe('접속 안 함');
  });
  it('승인 대기 · 이 기능 밖을 ‘계정이 없습니다’ 라고 하지 않는다', () => {
    for (const code of ['inherit-pending', 'kind-unapproved', 'own-feature', 'account-feature', 'kind-feature']) expect(credNotice({ code, reason: '이 서버에 정한 계정이 없습니다' }).why).not.toContain('쓸 계정이 키볼트에 없습니다');
    expect(credNotice({ code: 'inherit-pending' }).why).toContain('아직 승인하지 않았습니다'); expect(credNotice({ code: 'own-feature' }).why).toContain('이 기능에 쓰지 않도록');
  });
  it('정지 · 기능 제한 — 그 계정이 있는 화면을 말한다(구분 전체 · 사용자 구분은 키볼트, 공통 계정은 서버 접속)', () => {
    const both = '설정 › 보안 › 서버 접속(키볼트의 구분 전체 계정이면 설정 › 보안 › 키볼트)에서 확인하세요.';
    for (const code of ['account-stopped', 'account-feature']) {
      for (const source of ['kind', 'base']) { const { why, link } = credNotice({ code, source, reason: both }); expect(why).toContain('설정 › 보안 › 키볼트에서'); expect(why).not.toContain('서버 접속'); expect(link).toBe(SEE); }
      for (const source of ['os', 'corp', 'own']) { const { why } = credNotice({ code, source, reason: both }); expect(why).toContain('설정 › 보안 › 서버 접속에서'); expect(why).not.toContain('키볼트'); }
      expect(credNotice({ code, reason: both }).why).toBe(both);   // 어디 계정인지 모르면 서버 문구 그대로
      expect(credNotice({ code }).why).not.toMatch(/서버 접속|키볼트/);
    }
  });
});

describe('계정이 오는 곳', () => {
  it('물려받음 판정은 서버와 같은 집합 하나 — 서버의 출처 전부에 글이 있다', () => {
    for (const s of ['own', 'kind', 'os', 'corp', 'base', 'none', '', undefined, 'xyz']) expect([s, isInherited(s)]).toEqual([s, serverInherited(s)]);
    expect(['own', 'kind', 'os', 'corp', 'base'].map((s) => sourceLabel(s).label)).toEqual(['따로 정함', '사용자 구분에서 물려받음', 'OS 종류에서 물려받음', '법인에서 물려받음', '구분 전체에서 물려받음']);
    expect([sourceLabel('none'), sourceLabel('')]).toEqual([null, null]); expect(sourceLabel('new-level')).toEqual({ label: '모름', tone: 'muted' });
  });
  it('웹에서 물려받음을 따로 세는 곳이 없다', () => {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
    for (const f of ['serverAccessText.js', 'SshAccessSettings.jsx', 'ServerAccessHier.jsx', 'sshAccessText.js', 'tools/serverInfoText.js', 'tools/serverCmdText.js', 'tools/ServerInfoTool.jsx', 'tools/ServerCmdTool.jsx', 'tools/BmStorageTool.jsx']) {
      expect([f, /source === '(?:os|corp)'/.test(fs.readFileSync(path.join(dir, f), 'utf8'))]).toEqual([f, false]);
    }
  });
  it('계정 이름 — 붙을 수 있으면 로그인 이름, 막혔으면 어느 계정인지만(막힌 판정의 who 는 서버 칸의 이름이다)', () => {
    expect(accountText({ code: '', source: 'base', who: 'mon', name: '베어메탈 Linux · mon' })).toBe('계정 mon');
    expect(accountText({ code: 'account-stopped', source: 'base', who: 'root', name: '베어메탈 Linux · plmon' })).toBe('계정 베어메탈 Linux · plmon');
    expect(accountText({ code: 'account-feature', source: 'base', who: 'root', name: '' })).toBe(''); expect(accountText({ code: '', source: 'base' })).toBe(''); expect(accountText(undefined)).toBe('');
  });
});

describe('베어메탈 스토리지 — 표와 서버 창이 같은 상태를 말한다(서버의 access 가 먼저)', () => {
  const cfg = (access, x = {}) => ({ id: 's1', username: 'root', enabled: true, ...x, access: { code: '', source: 'none', who: '', name: '', ...access } });
  const both = (row, c) => [rowCred(row, c)?.chip || '', credSummary(c, row).chip];
  it('접속하지 않는 서버를 ‘있음 … 접속합니다’ 라고 하지 않는다', () => {
    const pw = { hasPassword: true }; const inh = { inherit: { addr: 'x' } };
    for (const [row, c, chip] of [
      [{}, cfg({ code: 'account-stopped', source: 'base', who: 'root' }, inh), '정지'], [{}, cfg({ code: 'inherit-pending' }, pw), '승인 대기'], [{}, cfg({ code: 'own-feature' }, pw), '이 기능 밖'],
      [{ authStopped: { attempts: 3 }, error: '인증 실패 3회', at: 5 }, cfg({ source: 'own', who: 'root' }, pw), '정지'], [{}, cfg({ code: 'vault-value-lost', source: 'own' }, pw), '접속 안 함'], [{}, cfg({ code: 'not-configured' }), '계정 없음'],
      [{ credCode: 'key-parse', error: '키를 풀지 못함', at: 5 }, cfg({ source: 'own' }, { keyRef: 'k' }), '접속 안 함'], [{ credCode: 'account-login-unknown', error: '쉼', at: 5 }, cfg({ source: 'base', who: 'mon' }, inh), '이번엔 쉼'],
    ]) { expect(both(row, c)).toEqual([chip, chip]); expect(credSummary(c, row).why).not.toContain('접속합니다'); }
  });
  it('붙을 수 있으면 무엇으로 붙는지 — 출처와 로그인 이름', () => {
    const say = (a, x) => { const r = credSummary(cfg(a, x), { ok: true, at: 5 }); expect([r.chip, r.tone, r.link]).toEqual(['있음', 'ok', '키볼트에서 보기']); return r.why; };
    expect(say({ source: 'base', who: 'mon' }, { inherit: { addr: 'x' } })).toContain('구분 전체 계정으로(계정 mon) 접속합니다'); expect(say({ source: 'kind', who: 'dbmon' })).toContain('사용자 구분의 계정으로(계정 dbmon)'); expect(say({ source: 'os', who: 'vn' })).toContain('OS 종류에 정한 공통 계정으로(계정 vn)');
    expect(say({ source: 'own', who: 'svc' }, { hasPassword: true })).toContain('대상 전용 비밀번호로(계정 svc)'); expect(say({ source: 'own', who: 'a' }, { credRef: 'c' })).toContain('고른 공통 계정으로(계정 a)');
    expect(say({ source: 'own', who: 'root' }, { hasPassword: true, agent: 'edge-pl' })).toContain('엣지 edge-pl 에서 대상 전용 비밀번호로(계정 root) 접속합니다');
    expect(say({ source: 'base', who: undefined }, { inherit: { addr: 'x' } })).toContain('구분 전체 계정으로 접속합니다');
  });
  it('판정이 없는 응답(옛 서버)은 ‘정해져 있음’ 까지만 — ‘접속합니다’ 라고 하지 않는다', () => {
    for (const x of [{ hasPassword: true }, { keyRef: 'k' }, { credRef: 'c' }, { inherit: { addr: 'x' } }]) { const r = credSummary({ id: 'a', username: 'mon', ...x }); expect([r.chip, r.tone]).toEqual(['정해져 있음', 'muted']); expect(r.why).not.toContain('접속'); }
    expect(rowCred({}, { id: 'a' }).chip).toBe('계정 없음'); expect(rowCred({ at: 5, error: '시한 초과' }, { id: 'a' })).toBe(null); expect(rowCred({ credCode: 'vault-unreadable', error: 'r' }, { id: 'a' }).why).toBe('r');
    const has = { id: 'a', username: 'mon', hasPassword: true }; const old = { credCode: 'not-configured', at: 5, error: 'r' };   // 계정을 넣었는데 지난 수집의 까닭이 남은 서버
    expect([rowCred(old, has).chip, credSummary(has, old).chip, rowCred(old, { id: 'a' }).chip, credSummary({ id: 'a' }, old).chip]).toEqual(['수집 대기', '정해져 있음', '계정 없음', '계정 없음']);
  });
  it('계정을 넣거나 승인한 뒤 — 지난 까닭을 지금 일처럼 말하지 않는다', () => {
    for (const credCode of ['not-configured', 'inherit-pending', 'account-stopped', 'vault-unreadable']) {
      const c = cfg({ source: 'base', who: 'mon' }, { inherit: { addr: 'x' } }); const n = rowCred({ credCode, error: '이 서버에 정한 계정이 없습니다', at: 5 }, c);
      expect([n.chip, n.link]).toEqual(['수집 대기', '']); expect(n.why).toContain('다음 수집에서'); expect(credSummary(c, { credCode, at: 5 }).chip).toBe('있음');
    }
    expect(rowCred({ credCode: 'not-configured', at: 5 }, cfg({ source: 'own' }, { hasPassword: true, enabled: false })).why).toContain('수집이 꺼져 있습니다');
    expect(rowCred({ ok: true, at: 5, credCode: '' }, cfg({ source: 'own' }, { hasPassword: true }))).toBe(null);
  });
  it('엣지가 수집하는 서버의 키 · 고른 계정은 작업에 싣지 않는다 — ‘접속합니다’ 가 아니다', () => {
    expect(credSummary(cfg({ code: 'edge-no-key', source: 'own' }, { agent: 'e1', keyRef: 'k' }))).toMatchObject({ chip: '접속 안 함', why: expect.stringContaining('엣지로 보내지 않으니') });
  });
  it('‘계정 없음’ 은 access 가 먼저 · 주소를 바꾸면 지워진다는 경고는 등록부 칸으로(붙지 못하는 계정도 지워진다)', () => {
    expect(hasNoCred(cfg({ code: 'not-configured' }, { hasPassword: true }))).toBe(true); expect(hasNoCred(cfg({ source: 'base' }))).toBe(false); expect(hasNoCred(cfg({ code: 'inherit-pending' }))).toBe(false); expect(hasNoCred({ id: 'a' })).toBe(true);
    const bad = cfg({ code: 'account-stopped', source: 'own' }, { host: 'a', credRef: 'c' }); expect(moveDropsText(bad, { host: 'b' })).toContain('지웁니다'); expect(moveDropsText(cfg({ code: 'inherit-pending' }, { host: 'a' }), { host: 'b' })).toBe('');
  });
  it('방금 저장한 서버 — 걸린 계정이 있으면 ‘넣기’ 가 아니라 ‘승인’', () => {
    expect(savedNotice({ name: 'n1' })).toEqual({ chip: '계정 없음', tone: 'warn', why: '‘n1’ 서버를 저장했습니다 — 아직 접속 계정이 없습니다. 계정을 넣어야 수집합니다.', link: '키볼트에서 넣기' });
    expect(savedNotice({ name: 'n1' }, { code: 'inherit-pending', source: 'none' })).toMatchObject({ chip: '승인 대기', link: '키볼트에서 승인' });
    expect(savedNotice({ name: 'n1', dropped: true }, { code: 'not-configured' }).why).toContain('정해 둔 계정을 지웠습니다'); expect(savedNotice({ name: 'n1', dropped: true }, { code: 'inherit-pending' }).why).toMatch(/지웠습니다\. .*승인해야/);
  });
});

describe('서버 정보 · 명령의 지난 결과 — 지금 판정(access)과 함께', () => {
  const old = { ok: false, code: 'not-configured', credCode: 'not-configured', reason: 'r' };
  it('이미 풀린 까닭은 지난 일이라고 말하고 링크를 달지 않는다', () => {
    expect(credOfRead(old, { code: '', source: 'base', who: 'mon' })).toMatchObject({ chip: '계정 없음', link: '' }); expect(credOfRead(old, { code: '', source: 'base' }).why).toContain('지금은 계정이 정해져 있습니다');
    expect(credOfRead(old, { code: 'not-configured', source: 'none' }).link).toBe('키볼트에서 넣기'); expect(credOfRead(old).link).toBe('키볼트에서 넣기');
  });
  it('access 가 모르는 까닭(로그인 거부 · 키 풀기)은 그대로 살아 있다', () => {
    const can = { code: '', source: 'own', who: 'root' };
    expect(credOfRead({ ok: false, code: 'cred', credCode: 'server-auth-stopped', reason: 'r' }, can)).toMatchObject({ chip: '정지', why: 'r', link: '키볼트에서 보기' }); expect(credOfRead({ ok: false, code: 'auth-rejected', reason: 'r' }, can).link).toBe('키볼트에서 보기');
    expect(credOfRead({ ok: false, code: 'cred', credCode: 'key-parse', reason: 'r' }, can).link).toBe('키볼트에서 보기'); expect(credOfRead({ ok: false, code: 'cred', credCode: 'account-stopped', reason: 'r' }, can).link).toBe('');
  });
  it('막힌 계정이 구분 전체 계정이면 키볼트를 가리킨다 — 출처는 access, 없으면 결과의 auth', () => {
    const r = { ok: false, code: 'cred', credCode: 'account-feature', reason: '설정 › 보안 › 서버 접속에서' };
    expect(credOfRead(r, { code: 'account-feature', source: 'base' }).why).toContain('설정 › 보안 › 키볼트에서'); expect(credOfRead({ ...r, auth: { source: 'kind' } }).why).toContain('설정 › 보안 › 키볼트에서');
    expect(accessNotice({ code: '', source: 'own' })).toBe(null); expect(accessNotice(undefined)).toBe(null);
  });
});

describe('CredNotice — 키볼트를 볼 수 있는 사람에게만 링크', () => {
  afterEach(() => setCurrentUser(null));
  const html = (p) => renderToStaticMarkup(<CredNotice notice={credNotice({ code: 'not-configured' })} href={bmHref('a')} {...p} />);
  it('설정 소유자는 링크 · 다른 관리자는 누가 하는지', () => {
    setCurrentUser({ username: 'own', role: 'admin', settingsOwnerTier: true });
    expect(html()).toContain('href="#/settings/key-vault/accounts/bm%3Aa"');
    setCurrentUser({ username: 'adm', role: 'admin', settingsOwnerTier: false });
    expect(html()).not.toContain('href=');
    expect(html()).toContain('설정 소유자가 키볼트에서 넣습니다');
    expect(html({ notice: credNotice({ code: 'inherit-pending' }) })).toContain('설정 소유자가 키볼트에서 승인합니다');
    expect(html({ notice: credNotice({ code: 'account-stopped' }) })).toContain('설정 소유자가 키볼트에서 봅니다');
  });
  it('표의 칸에서는 이유를 접어 마우스를 올리면 보인다', () => {
    setCurrentUser({ username: 'own', role: 'admin', settingsOwnerTier: true });
    expect(html({ compact: true })).toContain('title="이 서버에 쓸 계정이 키볼트에 없습니다."');
    expect(html({ compact: true })).not.toContain('kv-cred-why');
    expect(renderToStaticMarkup(<CredNotice notice={null} href="#" />)).toBe('');
  });
});
