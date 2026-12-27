import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { Pick } from './AccountForm.jsx'; import { splitOtherText } from '../sshAccessText.js';
import * as F from './accountForm.js'; import { ownPrefill } from './targetView.js';
import * as M from './MembersBar.jsx';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const NOW = Date.UTC(2026, 11, 22, 5, 0, 0);
const FEATURES = [{ id: 'bm-usage', label: '베어메탈 사용률' }, { id: 'bm-storage', label: '베어메탈 스토리지' }, { id: 'server-info', label: '서버 정보' }, { id: 'server-cmd', label: '서버 명령 실행', explicit: true }];
const kind = (key, x = {}) => ({ key, name: key, base: key, family: 'bm', os: 'linux', auths: ['password', 'ssh-key'], features: null, custom: false, hidden: false, usable: true, notYet: '', ...x });
const KINDS = [
  kind('bm-linux', { name: '베어메탈 Linux' }), kind('bm-windows', { name: '베어메탈 Windows', os: 'windows', auths: ['password', 'domain'] }),
  kind('vm-linux', { name: 'VM Linux', family: 'vm', auths: ['password'], usable: false, notYet: '‘VM Linux’ 은 아직 키볼트의 계정으로 붙지 않습니다' }),
  kind('network', { name: '네트워크 장비', family: 'network', os: '', auths: ['password', 'token'], usable: false, notYet: '‘네트워크 장비’ 은 아직' }),
  kind('k-db', { name: 'DB 서버', base: 'bm-linux', custom: true, auths: ['password'], features: ['bm-usage', 'server-info'] }),
];
const VIEW = { kinds: KINDS, corps: [{ id: 'kr', name: '한국' }, { id: '', name: '법인에 넣지 않은 대상' }], features: FEATURES };
const K = (key) => KINDS.find((k) => k.key === key);
const ctxOf = (f, x = {}) => ({ kind: K(f.kind), features: F.featureList({ kind: K(f.kind), base: K(K(f.kind)?.base), scope: f.scope, features: FEATURES }), now: NOW, ...x });
/** 지금 보이고 보내는 폼 — 화면이 하는 것과 같게(AccountForm.jsx). */
const nowOf = (f, view = VIEW, x = {}) => { const k = view.kinds.find((y) => y.key === f.kind) || null; const base = k && view.kinds.find((y) => y.key === k.base); return F.nowForm(f, { auths: F.authsFor({ kind: k, base, scope: f.scope }), list: F.featureList({ kind: k, base, scope: f.scope, features: view.features }), ...x }); };
const TARGET = { ref: 'bm:s1', name: 'kr-db-014', edge: '', canTest: true, expectAddr: 'a|22|root', auths: ['password', 'ssh-key'] };

describe('범위 — 아직 쓰지 않는 구분 전체는 끄고 까닭을 말한다', () => {
  it('베어메탈은 셋 다 · 법인에 넣지 않은 대상에는 구분 전체도 묶음도 걸 수 없다(서버 ops.js · targets.js 의 bad-corp)', () => {
    expect(F.scopeItems({ kind: K('bm-linux'), corp: 'kr' }).map((x) => x[2])).toEqual([false, false, false]);
    const no = F.scopeItems({ kind: K('bm-linux'), corp: '' });
    expect(no.map((x) => x[2])).toEqual([true, true, false]); expect(no[0][3]).toContain('법인에 넣지 않은'); expect(no[1][3]).toContain('묶음 계정'); expect(no[0][3]).not.toContain('vCenter');
  });
  it('VM 은 구분 전체만 · 네트워크는 묶음도 끈다(서버가 준 notYet 문구를 그대로)', () => {
    const vm = F.scopeItems({ kind: K('vm-linux'), corp: 'kr' }); expect(vm.map((x) => x[2])).toEqual([true, false, false]); expect(vm[0][3]).toBe(K('vm-linux').notYet);
    const nw = F.scopeItems({ kind: K('network'), corp: 'kr' }); expect(nw.map((x) => x[2])).toEqual([true, true, false]); expect(nw[1][3]).toContain('장비마다');
  });
  it('사용자 구분에는 묶음이 없다(묶음 계정은 기본 구분의 것) · 고치기는 지금 범위만 켠다', () => {
    expect(F.scopeItems({ kind: K('k-db'), corp: 'kr' }).map((x) => x[2])).toEqual([false, true, false]);
    expect(F.scopeItems({ kind: K('bm-linux'), corp: 'kr', edit: true, scope: 'group' }).map((x) => x[2])).toEqual([true, false, true]);
  });
  it('구분을 모르면 모두 끈다', () => { expect(F.scopeItems({ corp: 'kr' }).every((x) => x[2] && x[3])).toBe(true); expect(F.firstScope({ corp: 'kr' })).toBe(''); });
});

describe('인증 방식 · 기능 — 그 자리가 받는 것만', () => {
  it('구분 전체는 그 구분이 좁힌 것 · 묶음과 대상 전용은 바탕의 것 · 대상이 알려 준 것이 먼저', () => {
    expect(F.authsFor({ kind: K('k-db'), base: K('bm-linux'), scope: 'kind' })).toEqual(['password']);
    expect(F.authsFor({ kind: K('k-db'), base: K('bm-linux'), scope: 'target' })).toEqual(['password', 'ssh-key']);
    expect(F.authsFor({ kind: K('network'), base: K('network'), scope: 'target', target: { auths: ['password'] } })).toEqual(['password']);
    expect(F.authsFor({ kind: null, base: null })).toEqual([]);
  });
  it('단추는 네 개가 늘 보이고 받지 않는 것만 꺼진다', () => { const xs = F.authItems(['password']); expect(xs.map((x) => x[0])).toEqual(['password', 'ssh-key', 'domain', 'token']); expect(xs.map((x) => x[2])).toEqual([false, true, true, true]); });
  it('허용 기능은 베어메탈만 · 사용자 구분이 좁혔으면 그 안에서 · 직접 켜야 하는 것은 처음에 꺼 둔다', () => {
    expect(F.featureList({ kind: K('vm-linux'), scope: 'target', features: FEATURES })).toBeNull();
    const db = F.featureList({ kind: K('k-db'), base: K('bm-linux'), scope: 'kind', features: FEATURES }); expect(db.map((f) => f.id)).toEqual(['bm-usage', 'server-info']);
    expect(F.featureList({ kind: K('k-db'), base: K('bm-linux'), scope: 'target', features: FEATURES })).toHaveLength(4);
    expect(F.defaultFeatures(FEATURES, 'kind')).toEqual(['bm-usage', 'bm-storage', 'server-info']); expect(F.defaultFeatures(FEATURES, 'target')).toHaveLength(4);
  });
});

describe('처음 값', () => {
  it('빈 추가 — 고른 칸(sel)의 법인 · 구분에서 시작하고 비밀 칸은 비어 있다', () => {
    const f = F.initialForm({}, VIEW, { corp: 'kr', kind: 'bm-windows' });
    expect(f).toMatchObject({ corp: 'kr', kind: 'bm-windows', scope: 'kind', auth: 'password', edit: false, id: '', username: '', password: '', token: '', privateKey: '', passphrase: '', otp: '', verify: true });
    expect(f.features, '고르기 전에는 값을 들지 않는다').toBeNull(); expect(nowOf(f).features).toEqual(['bm-usage', 'bm-storage', 'server-info']);
    expect(F.initialForm({}, VIEW, { corp: 'kr', kind: 'vm-linux' }).scope).toBe('group'); expect(F.initialForm({}, VIEW, { corp: 'kr', kind: 'network' }).scope).toBe('target');
  });
  it('고치기 — 이름 · 인증 · 기능 · 메모 · 만료일을 채우고 비밀번호 칸은 비운다', () => {
    const a = { level: 'base', acct: 'kv_1', kind: 'bm-windows', who: 'CORP\\svc_inv', username: 'svc_inv', domain: 'CORP', auth: 'domain', features: ['bm-usage'], expires: Date.UTC(2027, 0, 31), note: '담당 김', updatedAt: 77 };
    const f = F.initialForm({ corp: 'kr', kind: 'bm-windows', scope: 'kind', account: a }, VIEW, null);
    expect(f).toMatchObject({ edit: true, id: 'kv_1', updatedAt: 77, auth: 'domain', username: 'svc_inv', domain: 'CORP', features: ['bm-usage'], expires: '2027-01-31', note: '담당 김', password: '' });
    expect(F.keepsSecret(f)).toBe(true); expect(F.formIssue(f, ctxOf(f))).toBe('');
    expect(F.keepsSecret({ ...f, username: 'other' })).toBe(false); expect(F.keepsSecret({ ...f, domain: 'OTHER' })).toBe(false); expect(F.keepsSecret({ ...f, auth: 'password' })).toBe(false);
    expect(F.keepsSecret({ ...f, username: 'corp\\SVC_INV', domain: '' })).toBe(true);
  });
  it('대상 전용의 도메인 계정은 붙어 온 이름을 나눠 채운다 · 기능 제한이 없으면 모두 켠다', () => {
    const f = F.initialForm({ kind: 'bm-windows', scope: 'target', ref: 'bm:s9', account: { level: 'target', who: 'CORP\\root', auth: 'domain', features: null } }, VIEW, null);
    expect(f).toMatchObject({ scope: 'target', ref: 'bm:s9', username: 'root', domain: 'CORP', id: '', edit: true }); expect(f.features).toHaveLength(4);
  });
  it('풀지 못한 계정의 허용 기능은 모른다 — 빈 채로 열고, 고르기 전에는 저장하지 않는다(빼고 보내면 서버가 기본 기능을 켠다)', () => {
    const f = F.initialForm({ corp: 'kr', kind: 'bm-linux', account: { level: 'base', acct: 'kv_2', bad: true, featuresUnknown: true, features: null, who: '', auth: 'password', updatedAt: 1 } }, VIEW, null);
    Object.assign(f, { username: 'svc', password: 'p', otp: '1' }); expect(F.formIssue(f, ctxOf(f))).toContain('허용 기능을 하나 이상');
    f.features = ['bm-usage']; expect(F.formIssue(f, ctxOf(f))).toBe(''); expect(F.buildSave(f, { features: FEATURES }).body.features).toEqual(['bm-usage']);
  });
  it('풀지 못한 계정 · 공통 계정을 가리키는 대상은 저장된 값을 이어 쓰지 않는다', () => {
    const bad = F.initialForm({ corp: 'kr', kind: 'bm-linux', account: { level: 'base', acct: 'kv_2', bad: true, who: '', auth: 'password', updatedAt: 1 } }, VIEW, null);
    bad.username = 'svc'; expect(F.keepsSecret(bad)).toBe(false); expect(F.formIssue(bad, ctxOf(bad))).toContain('풀지 못한 계정');
    const ref = F.initialForm({ kind: 'bm-linux', scope: 'target', ref: 'bm:s1', account: { level: 'target', who: 'svc', auth: 'password', features: null, sharedName: '공통' } }, VIEW, null);
    expect(F.keepsSecret(ref)).toBe(false); expect(F.formIssue(ref, ctxOf(ref, { target: TARGET }))).toBe('비밀번호를 넣으세요.');
  });
  it('구분이 하나도 없어도 던지지 않는다', () => { expect(F.initialForm({}, null, null)).toMatchObject({ kind: '', corp: '', scope: 'target', auth: '' }); });
});

describe('칸 바꾸기', () => {
  const f0 = { ...F.initialForm({}, VIEW, { corp: 'kr', kind: 'bm-linux' }), ref: 'bm:s1', name: 'x', groupId: 'vc1', verifyServerId: 's1', ack: true };
  it('구분을 바꾸면 범위 · 인증 · 기능을 새로 정하고 고른 대상 · 묶음 · 먼저 확인할 대상을 비운다', () => {
    const g = F.changeForm({ ...f0, auth: 'ssh-key' }, { kind: 'vm-linux' }, VIEW);
    expect(g).toMatchObject({ scope: 'group', auth: 'password', groupId: '', ref: '', name: '', verifyServerId: '' });
    expect(nowOf(F.changeForm({ ...f0, features: ['server-cmd'] }, { kind: 'k-db' }, VIEW)).features).toEqual(['bm-usage', 'server-info']);
    expect(F.changeForm(f0, { corp: '' }, VIEW).scope).toBe('target');
  });
  it('비밀번호나 계정 이름을 바꾸면 ‘그대로 저장’ 확인이 풀린다 · 메모를 바꿔도 고른 것은 남는다', () => {
    expect(F.changeForm(f0, { password: 'p' }, VIEW).ack).toBe(false); expect(F.changeForm(f0, { username: 'u' }, VIEW).ack).toBe(false);
    expect(F.changeForm(f0, { note: 'n' }, VIEW)).toMatchObject({ ack: true, verifyServerId: 's1', ref: 'bm:s1', groupId: 'vc1' });
    expect(F.changeForm(f0, { groupId: 'vc2' }, VIEW)).toMatchObject({ groupId: 'vc2', verifyServerId: '' });
  });
});

describe('도메인 표기 — 서버와 같은 정리', () => {
  it('나누기가 서버 ops.js nameInput 의 정규식과 같은 답을 낸다', () => {
    const src = fs.readFileSync(path.join(REPO, 'server/src/keyvault/ops.js'), 'utf8');
    expect(src).toContain(String.raw`/^([^\\@]+)\\([^\\@]+)$/.exec(u)`); expect(src).toContain(String.raw`/^([^\\@]+)@([^\\@]+)$/.exec(u)`);
    const server = (u) => { const m = /^([^\\@]+)\\([^\\@]+)$/.exec(u); if (m) return { user: m[2], domain: m[1] }; const a = /^([^\\@]+)@([^\\@]+)$/.exec(u); return a ? { user: a[1], domain: a[2] } : { user: u, domain: '' }; };
    for (const u of ['svc', 'CORP\\svc', 'svc@corp.example', '\\svc', 'CORP\\', 'a\\b\\c', 'a@b@c', '@x', 'x@', 'a\\b@c', 'a@b\\c', '']) expect(F.splitLogin(u)).toEqual(server(u));
  });
  it('정리한 모양을 말하고, 다르면 말한다', () => {
    expect(F.domainText({ auth: 'domain', username: 'CORP\\svc', domain: '' })).toContain('‘CORP’ 의 계정 ‘svc’'); expect(F.domainText({ auth: 'domain', username: 'svc@a', domain: 'b' })).toContain('다릅니다');
    expect(F.domainText({ auth: 'domain', username: 'svc', domain: 'CORP' })).toBe(''); expect(F.domainText({ auth: 'password', username: 'CORP\\svc', domain: '' }, ['password', 'domain'])).toContain('도메인 계정'); expect(F.domainText({ auth: 'password', username: 'CORP\\svc', domain: '' }, ['password'])).toBe('');
  });
});

describe('새 키', () => {
  const PEM = `-----BEGIN OPENSSH PRIVATE KEY-----\n${'A'.repeat(120)}\n-----END OPENSSH PRIVATE KEY-----`;
  it('원문 상한이 서버와 같다 · 긴 글과 PuTTY 형식은 보내기 전에 막고 바꾸는 법을 말한다', () => {
    expect(fs.readFileSync(path.join(REPO, 'server/src/bmusage/onboard/keyParse.js'), 'utf8')).toContain('KEY_TEXT_MAX = 16 * 1024'); expect(F.KEY_TEXT_MAX).toBe(16384);
    expect(F.keyTextIssue('x'.repeat(16385))).toContain('16KB'); expect(F.keyTextIssue('PuTTY-User-Key-File-3: ssh-ed25519\n')).toContain('Export OpenSSH key'); expect(F.keyTextIssue(PEM)).toBe(''); expect(F.keyTextIssue('')).toBe('');
  });
  it('다 들어온 키만 읽어 본다', () => { expect(F.keyLooksWhole(PEM)).toBe(true); expect(F.keyLooksWhole(PEM.slice(0, 90))).toBe(false); expect(F.keyLooksWhole('')).toBe(false); });
  it('읽은 결과 — 종류 · 지문 · 키 암호 · 못 읽음은 까닭', () => {
    const ok = F.keyReadText({ ok: true, key: { algo: 'ed25519', bits: 256, fingerprint: `SHA256:${'Xq3'.repeat(14)}f`, encrypted: true } });
    expect(ok).toMatchObject({ tone: 'ok', chip: '읽음' }); expect(ok.text).toMatch(/^ed25519 · 지문 SHA256:.+ · 키 암호 필요/);
    expect(F.keyReadText({ ok: true, key: { algo: 'rsa', bits: 4096, fingerprint: '', encrypted: false } }).text).toBe('rsa 4096비트 · 지문 모름 · 키 암호 없음');
    expect(F.keyReadText({ ok: false, code: 'need-passphrase' }).chip).toBe('키 암호 필요'); expect(F.keyReadText({ ok: false, code: 'bad-passphrase' }).tone).toBe('bad'); expect(F.keyReadText({ ok: false, reason: '형식 오류' })).toMatchObject({ chip: '읽지 못함', text: '형식 오류' });
    expect(F.keyReadText(null).chip).toBe('읽어 보지 않음');
  });
  it('저장된 키 — 쓰는 중인 것만 · 서버별 폴더 키는 여러 대에 거는 계정에서 끈다 · 목록에 없는 지금 키도 보인다', () => {
    const keys = [{ id: 'a', name: 'b-key', algo: 'ed25519', status: 'active' }, { id: 'c', name: 'a-key', algo: 'rsa', status: 'active', folderServer: 'kr-1', hasPassphrase: true }, { id: 'd', name: 'old', status: 'retired' }];
    const xs = F.keyChoices(keys, { scope: 'kind' }); expect(xs.map((k) => [k.id, k.off])).toEqual([['c', true], ['a', false]]);
    expect(F.keyChoices(keys, { scope: 'target' }).every((k) => !k.off)).toBe(true);
    expect(F.keyChoices(keys, { keyRef: 'd', keyName: 'old' })[0]).toMatchObject({ id: 'd', off: false }); expect(F.keyChoices(null)).toEqual([]);
    expect(F.keyIdByName(keys, 'b-key')).toBe('a'); expect(F.keyIdByName(keys, 'old')).toBe(''); expect(F.keyIdByName([...keys, { id: 'z', name: 'b-key', status: 'active' }], 'b-key')).toBe('');
  });
});

describe('대상 고르기 · 한 대 먼저 확인', () => {
  it('한 대상의 두 줄은 하나로 · 이름 주소 계정으로 찾고 넘친 수를 준다', () => {
    const rows = [{ ref: 'bm:1', name: 'kr-1', addr: '192.0.2.1:22', who: 'root' }, { ref: 'bm:1', name: 'kr-1', addr: '192.0.2.1:22', who: 'svc_db' }, { ref: 'bm:2', name: 'kr-2', addr: '192.0.2.2:22', who: '' }];
    expect(F.targetChoices(rows).total).toBe(2); expect(F.targetChoices(rows, 'SVC_DB').items.map((x) => x.ref)).toEqual(['bm:1']); expect(F.targetChoices(rows, '', 1)).toMatchObject({ total: 2 }); expect(F.targetChoices(null)).toEqual({ items: [], total: 0 });
  });
  it('엣지가 수집하는 서버 · 관리 보드의 구분과 승인은 여기서 정하지 않는다 — VM · 네트워크 장비는 저장은 되고 먼저 붙어 볼 수만 없다', () => {
    expect(F.targetWhy({ ref: 'bm:1', edge: 'kr-edge-1' })).toContain('엣지 포탈'); expect(F.targetWhy({ ref: 'idrac:1', edge: 'kr-edge-1' })).toContain('kr-edge-1'); expect(F.targetWhy({ ref: 'vm:1', edge: 'kr-edge-1' })).toBe(''); expect(F.targetWhy({ ref: 'network:1', edge: 'kr-edge-1' })).toBe(''); expect(F.targetWhy(null)).toBe('');
    expect(F.verifyState({ scope: 'target', target: { edge: 'e', canTest: false }, verify: true })).toMatchObject({ on: false, locked: true }); expect(F.verifyState({ scope: 'target', target: { canTest: false, testWhy: 'VM 이 꺼져 있습니다' } }).why).toContain('VM 이 꺼져 있습니다 — 먼저 붙어');
  });
  it('여러 대에 걸리면 끌 수 없고 대상 한 개는 끌 수 있다', () => {
    expect(F.verifyState({ scope: 'kind', verify: false })).toMatchObject({ on: true, locked: true }); expect(F.verifyState({ scope: 'group', verify: false }).why).toContain('끌 수 없습니다');
    expect(F.verifyState({ scope: 'target', target: TARGET, verify: false })).toMatchObject({ on: false, locked: false }); expect(F.verifyState({ scope: 'target', target: TARGET })).toMatchObject({ on: true, locked: false, why: '' });
  });
});

describe('저장 전에 보이는 말 — 모르는 수를 0 으로 말하지 않는다', () => {
  it('구분 전체', () => {
    expect(F.effectText({ scope: 'kind', effect: { uses: 1360, pending: 2 } })).toMatchObject({ head: '이 저장은 대상 1,360대에 걸립니다.' }); expect(F.effectText({ scope: 'kind', effect: { uses: 360, pending: 2 } }).text).toContain('승인 대기 2대');
    // 이 서버만의 비밀번호를 쓰는 서버는 이 저장의 값을 쓰지 않는다 — 함께 세지 않고 따로 말한다
    const sp = F.effectText({ scope: 'kind', effect: { uses: 6, splitN: 2 } }); expect(sp.head).toBe('이 저장은 대상 4대에 걸립니다.'); expect(sp.text).toContain('이 서버만의 비밀번호를 쓰는 2대는 그대로입니다.'); const all = F.effectText({ scope: 'group', effect: { uses: 2, splitN: 2 } }); expect([all.head, /2대는 그대로/.test(all.text)]).toEqual(['지금 이 계정을 바로 쓰게 되는 대상은 없습니다.', true]);
    expect(F.savedText({ ok: true, effect: { uses: 6, splitN: 2 } }, { who: 'svc', where: 'x' })).toContain('대상 4대에 쓰입니다. 이 서버만의 비밀번호를 쓰는 2대는 그대로입니다.'); expect(F.savedText({ ok: true, effect: { uses: 2, splitN: 2 } }, { who: 'svc', where: 'x' })).not.toContain('대에 쓰입니다');
    expect(F.effectText({ scope: 'kind', effect: { uses: 0, pending: 0 } }).head).toContain('없습니다'); expect(F.effectText({ scope: 'kind', effect: { uses: null } }).head).toContain('모릅니다');
    expect(F.effectText({ scope: 'kind', error: '못 읽음' })).toEqual({ head: '몇 대에 걸리는지 모릅니다.', text: '못 읽음' }); expect(F.effectText({ scope: 'kind', loading: true }).head).toContain('세는 중');
  });
  it('묶음 · 대상 한 개', () => {
    expect(F.effectText({ scope: 'group' }).head).toContain('묶음을 고르면'); expect(F.effectText({ scope: 'group', group: { targets: 28 } }).head).toContain('28대'); expect(F.effectText({ scope: 'group', group: { targets: null } }).head).toContain('모릅니다');
    expect(F.effectText({ scope: 'target', target: TARGET, verify: { on: false } }).text).toContain('먼저 붙어 보지 않고'); expect(F.effectText({ scope: 'target', target: TARGET }).head).toContain('1대(kr-db-014)');
  });
});

describe('보낼 수 없는 까닭', () => {
  const f = { ...F.initialForm({}, VIEW, { corp: 'kr', kind: 'bm-linux' }), username: 'svc', password: 'p' };
  it('차례로 말한다', () => {
    expect(F.formIssue(f, ctxOf(f))).toBe(''); expect(F.formIssue({ ...f, username: ' ' }, ctxOf(f))).toContain('계정 이름'); expect(F.formIssue({ ...f, password: '' }, ctxOf(f))).toBe('비밀번호를 넣으세요.');
    expect(F.formIssue(f, ctxOf(f, { existing: 'kv_9' }))).toContain('이미 계정이 있습니다'); expect(F.formIssue(f, ctxOf(f, { writeIssue: '평문 방식' }))).toBe('평문 방식'); expect(F.formIssue({ ...f, features: [] }, ctxOf(f))).toContain('허용 기능');
    expect(F.formIssue({ ...f, scope: 'group' }, ctxOf(f))).toContain('묶음'); expect(F.formIssue({ ...f, scope: 'target' }, ctxOf(f))).toContain('대상'); expect(F.formIssue({ ...f, scope: 'target', ref: 'idrac:1' }, ctxOf(f, { target: { ...TARGET, ref: 'idrac:1', edge: 'e' } }))).toContain('엣지');
    expect(F.formIssue(f, { kind: null })).toContain('구분');
  });
  it('SSH 키 · 도메인 · 토큰', () => {
    const k = { ...f, auth: 'ssh-key', password: '' }; expect(F.formIssue(k, ctxOf(k))).toContain('저장된 키'); expect(F.formIssue({ ...k, keyRef: 'a' }, ctxOf(k))).toBe('');
    expect(F.formIssue({ ...k, keyMode: 'new' }, ctxOf(k))).toContain('개인 키'); expect(F.formIssue({ ...k, keyMode: 'new', privateKey: 'PuTTY-User-Key-File-2: x' }, ctxOf(k))).toContain('PuTTY'); expect(F.formIssue({ ...k, keyMode: 'new', privateKey: '-----BEGIN' }, ctxOf(k))).toContain('키 이름');
    const d = { ...f, kind: 'bm-windows', auth: 'domain' }; expect(F.formIssue(d, ctxOf(d))).toContain('도메인을 입력'); expect(F.formIssue({ ...d, username: 'A\\b', domain: 'C' }, ctxOf(d))).toContain('다릅니다'); expect(F.formIssue({ ...d, username: 'A\\b' }, ctxOf(d))).toBe('');
    const t = { ...f, kind: 'network', scope: 'target', ref: 'network:c1', auth: 'token', username: '', password: '' }; expect(F.formIssue(t, ctxOf(t, { target: { ref: 'network:c1', name: 'cvp', auths: ['token'] } }))).toBe('토큰을 넣으세요.');
  });
  it('만료일 — 그날까지는 유효하고 지나면 저장하지 않는다', () => {
    expect(F.isExpired('2026-12-21', NOW)).toBe(true); expect(F.isExpired('2026-12-22', NOW)).toBe(false); expect(F.isExpired('', NOW)).toBe(false);
    expect(F.formIssue({ ...f, expires: '2026-12-01' }, ctxOf(f))).toContain('만료일');
  });
});

describe('보낼 본문', () => {
  const f = nowOf({ ...F.initialForm({}, VIEW, { corp: 'kr', kind: 'bm-linux' }), username: ' svc ', password: ' p w ', note: ' 메모 ', otp: ' 123456 ' });
  it('구분 전체 — 비밀번호는 다듬지 않는다 · 비어 있는 칸은 싣지 않는다', () => {
    const r = F.buildSave(f, { features: FEATURES }); expect(r).toMatchObject({ method: 'POST', path: '/settings/key-vault/accounts' });
    expect(r.body).toEqual({ corp: 'kr', kind: 'bm-linux', otp: '123456', auth: 'password', username: 'svc', password: ' p w ', features: ['bm-usage', 'bm-storage', 'server-info'], expires: null, note: '메모' });
    const e = F.buildSave({ ...f, id: 'kv_1', updatedAt: 5, password: '', verifyServerId: 's1', expires: '2027-01-01', ack: true }, { features: FEATURES }).body;
    expect(e).toMatchObject({ id: 'kv_1', updatedAt: 5, verifyServerId: 's1', expires: '2027-01-01' }); expect('password' in e).toBe(false); expect('ackPassword' in e).toBe(false);
    expect(F.buildSave({ ...f, ack: true }, { features: FEATURES }).body.ackPassword).toBe(true);
  });
  it('묶음 — 메모 · 만료일도 싣는다(빈 칸은 지움) · 베어메탈이 아니면 기능은 싣지 않는다', () => {
    const b = F.buildSave({ ...f, kind: 'vm-linux', scope: 'group', groupId: 'vc1' }, { features: null }); expect(b.path).toBe('/settings/key-vault/groups/account');
    expect(b.body).toEqual({ corp: 'kr', kind: 'vm-linux', groupId: 'vc1', acct: '', otp: '123456', auth: 'password', username: 'svc', password: ' p w ', expires: null, note: '메모' });
    expect(F.buildSave({ ...f, scope: 'target', ref: 'net:cvp.a', auth: 'token', token: 'T', expires: '2027-03-01' }, { target: TARGET }).body).toMatchObject({ expires: '2027-03-01', note: '메모', token: 'T' });
  });
  it('대상 전용 — 화면이 본 주소와 함께 · 먼저 확인은 끌 수 있고, 붙어 볼 수 없는 대상은 끈 채로 보낸다', () => {
    const r = F.buildSave({ ...f, scope: 'target', ref: 'bm:s1' }, { target: TARGET, features: FEATURES }); expect(r).toMatchObject({ method: 'PUT', path: '/settings/key-vault/target', body: { ref: 'bm:s1', expectAddr: 'a|22|root', verify: true } }); expect('corp' in r.body).toBe(false);
    expect(F.buildSave({ ...f, scope: 'target', ref: 'bm:s1', verify: false }, { target: TARGET }).body.verify).toBe(false); expect(F.buildSave({ ...f, scope: 'target', ref: 'vm:1' }, { target: { ...TARGET, canTest: false } }).body.verify).toBe(false);
  });
  it('SSH 키 · 도메인 · 토큰 — 고르지 않은 쪽의 비밀은 싣지 않는다', () => {
    const k = { ...f, auth: 'ssh-key', keyRef: 'a', privateKey: 'PK', passphrase: 'PP', newKeyName: ' n ' };
    const saved = F.buildSave(k, { features: FEATURES }).body; expect(saved.keyRef).toBe('a'); expect(JSON.stringify(saved)).not.toMatch(/PK|PP| p w /);
    const fresh = F.buildSave({ ...k, keyMode: 'new' }, { features: FEATURES }).body; expect(fresh.newKey).toEqual({ name: 'n', privateKey: 'PK', passphrase: 'PP' }); expect('keyRef' in fresh).toBe(false);
    expect(F.buildSave({ ...f, auth: 'domain', username: 'svc@corp.example', domain: '' }).body).toMatchObject({ username: 'svc', domain: 'corp.example' });
    const t = F.buildSave({ ...f, auth: 'token', token: ' T ', scope: 'target', ref: 'network:1' }, { target: TARGET }).body; expect(t.token).toBe('T'); expect('username' in t || 'password' in t).toBe(false);
  });
  it('비밀 칸 비우기 — 비밀번호 · 토큰 · 개인 키 · 키 암호와 ‘그대로 저장’ 확인', () => {
    const c = F.clearSecrets({ ...f, token: 't', privateKey: 'k', passphrase: 'p', ack: true }); expect(c).toMatchObject({ password: '', token: '', privateKey: '', passphrase: '', ack: false, username: ' svc ', note: ' 메모 ' });
  });
});

describe('화면이 본 표지 — 폼을 채운 그 응답의 것을 되돌려 보낸다', () => {
  const own = (o = {}) => ({ ref: 'bm:s1', name: 'kr-1', corp: 'kr', kind: 'bm-linux', expectAddr: 'a|22|svc-old', rev: 'r1', lines: [{ level: 'target', who: 'svc-old', auth: 'password', features: null, acct: 'own:s1' }], ...o });
  it('대상 — 그 사이 다시 읽은 대상의 표지로 바꿔 보내지 않는다(저장 · 지우기) · 다르면 폼이 먼저 말한다', () => {
    const g = F.initialForm({ ...ownPrefill(own()), k: 1 }, VIEW, null); expect(g).toMatchObject({ edit: true, username: 'svc-old', expectAddr: 'a|22|svc-old', rev: 'r1' }); const now = own({ expectAddr: 'a|22|svc-new', rev: 'r2' });
    for (const target of [now, null]) { expect(F.buildSave(g, { target }).body).toMatchObject({ expectAddr: 'a|22|svc-old', rev: 'r1' }); expect(F.deletePath(g, { target, otp: '1' })).toBe('/settings/key-vault/target?ref=bm%3As1&expectAddr=a%7C22%7Csvc-old&rev=r1&otp=1'); }
    expect(F.turnedText(g, now)).toContain('그 사이 바뀌었습니다'); expect(F.turnedText(g, own({ rev: 'r2' }))).not.toBe(''); expect(F.turnedText(g, own({ expectAddr: 'b|22|svc-old' }))).not.toBe(''); for (const x of [own(), null, own({ rev: '' })]) expect(F.turnedText(g, x)).toBe('');
    expect(F.turnedText({ ...g, scope: 'group' }, now)).toBe(''); expect(F.turnedText(F.initialForm({ ...ownPrefill(now), k: 2 }, VIEW, null), now)).toBe('');
  });
  it('새로 넣는 폼은 방금 읽은 대상의 것 · 묶음은 목록 줄의 회차 · 회차가 없으면 싣지 않는다', () => {
    const add = F.initialForm(ownPrefill(own({ lines: [] })), VIEW, null); expect(add).toMatchObject({ edit: false, expectAddr: null, rev: '' }); expect(F.buildSave(add, { target: own({ rev: 'r9' }) }).body).toMatchObject({ expectAddr: 'a|22|svc-old', rev: 'r9' }); expect('rev' in F.buildSave(add, { target: TARGET }).body).toBe(false); expect(F.turnedText(add, own({ rev: 'r9' }))).toBe('');
    const g = F.initialForm({ corp: 'kr', kind: 'bm-linux', scope: 'group', groupId: 'vc1', account: { level: 'group', acct: 'g1', who: 'svc', auth: 'password', rev: 'q1' } }, VIEW, null); expect(F.buildSave(g).body).toMatchObject({ acct: 'g1', rev: 'q1' }); expect(F.deletePath(g, { otp: '1' })).toContain('acct=g1&rev=q1&'); expect(F.buildSave({ ...g, scope: 'kind' }).body.rev).toBe(undefined);
  });
});

describe('지우기 주소', () => {
  it('자리마다 다른 길 · 확인은 묻고 난 뒤에만 · 비밀은 없다', () => {
    const f = { ...F.initialForm({}, VIEW, { corp: 'kr', kind: 'bm-linux' }), id: 'kv_1', updatedAt: 5, password: 'SECRET' };
    expect(F.deletePath(f, { otp: '1' })).toBe('/settings/key-vault/accounts/kv_1?updatedAt=5&otp=1');
    expect(F.deletePath(f, { otp: '1', verifyServerId: 's 1', confirmLosing: true })).toBe('/settings/key-vault/accounts/kv_1?updatedAt=5&verifyServerId=s+1&confirmLosing=1&otp=1');
    expect(F.deletePath({ ...f, scope: 'group', groupId: 'vc1', acct: 'vm-shared:vc1' }, { otp: '1' })).toContain('groupId=vc1&acct=vm-shared%3Avc1&');
    expect(F.deletePath({ ...f, scope: 'group', groupId: 'vc1' }, { otp: '1' })).toBe('/settings/key-vault/groups/account?corp=kr&kind=bm-linux&groupId=vc1&otp=1');
    expect(F.deletePath({ ...f, scope: 'target', ref: 'bm:s1' }, { target: TARGET, otp: '1' })).toBe('/settings/key-vault/target?ref=bm%3As1&expectAddr=a%7C22%7Croot&otp=1');
  });
});

describe('거절을 이어 가기', () => {
  const err = (body, status) => Object.assign(new Error(body?.reason || 'x'), { body, status });
  it('한 번 더 보내면 끝나는 답에서만 비밀을 남긴다', () => {
    expect(F.rejectStep(err({ code: 'need-verify', reason: 'r', candidates: [{ id: 's1', name: 'a' }] }))).toMatchObject({ step: 'pick', keep: true, candidates: [{ id: 's1' }] });
    expect(F.rejectStep(err({ code: 'confirm-password', reason: 'r', warnings: ['공백'] }))).toMatchObject({ step: 'ack', keep: true, warnings: ['공백'] });
    expect(F.rejectStep(err({ code: 'confirm-losing', reason: 'r', effect: { losing: 3 } }))).toMatchObject({ step: 'losing', effect: { losing: 3 } }); expect(F.rejectStep(err({ needOtp: true, reason: 'OTP' }, 403))).toMatchObject({ step: 'otp', keep: true });
    expect(F.rejectStep(err({ code: 'moved', reason: 'r' }))).toMatchObject({ step: 'reload', keep: false }); expect(F.rejectStep(err({ code: 'exists', reason: 'r' }))).toMatchObject({ step: 'exists', keep: false }); expect(F.rejectStep(err({ code: 'bad-corp', reason: 'r' }))).toMatchObject({ step: 'fail', text: 'r', keep: false });
  });
  it('이 계정으로 옮기면 이 서버만의 비밀번호가 쓰이지 않게 되는 서버 — 거절에 실려 온 그대로 고르기 칸 위에 말하고(서버 접속 화면과 같은 문구), 그 후보에는 표시를 단다 · 막지 않는다', () => {
    const splitOther = { n: 2, names: ['db-1', 'db-2'] }; const st = F.rejectStep(err({ code: 'need-verify', reason: 'r', candidates: [{ id: 's1', name: 'a' }, { id: 's2', name: 'db-1', splitOther: true }], splitOther })); expect(st.splitOther).toEqual(splitOther); expect(st.keep).toBe(true);
    const all = (n, out = []) => { if (Array.isArray(n)) n.forEach((x) => all(x, out)); else if (React.isValidElement(n)) { out.push(n); all(n.props.children, out); } return out; }; const got = [];
    const draw = (o) => all(Pick({ candidates: st.candidates, value: '', onChange: (v) => got.push(v), ...o })); const notes = (els) => els.filter((e) => e.props['data-kv-split-other'] !== undefined).map((e) => e.props.children); const names = (els) => els.filter((e) => e.type === 'option').map((e) => [e.props.value, e.props.children]);
    const els = draw({ other: st.splitOther }); expect(notes(els)).toEqual([splitOtherText(splitOther)]); expect(notes(els)[0]).toMatch(/2대는 .*\(db-1 · db-2\)/); expect(notes(els)[0]).not.toContain('`'); expect(names(els)).toEqual([['', '먼저 확인할 대상을 고르세요'], ['s1', 'a'], ['s2', 'db-1 — 이 서버만의 비밀번호 있음']]);
    els.find((e) => e.props['aria-label'] === '먼저 확인할 대상').props.onChange({ target: { value: 's2' } }); expect(got).toEqual(['s2']);
    const none = F.rejectStep(err({ code: 'need-verify', reason: 'r', candidates: [{ id: 's1', name: 'a' }] })); expect(none.splitOther).toBe(null); const uses = ['AccountForm.jsx', 'MembersBar.jsx'].flatMap((f) => fs.readFileSync(path.join(REPO, 'web/src/views/keyvault', f), 'utf8').match(/<Pick [^>]*/g) || []); expect(uses).toHaveLength(3); expect(uses.filter((x) => !/ other=\{\S*splitOther\}/.test(x))).toEqual([]); expect(notes(draw({ other: none.splitOther }))).toEqual([]); expect(notes(draw({ other: { n: 0, names: [] } }))).toEqual([]);
  });
  it('후보가 없는 need-verify 는 고르기로 가지 않는다 · 확인 실패는 새 OTP 를 말한다 · 응답이 없으면 결과를 단정하지 않는다', () => {
    expect(F.rejectStep(err({ code: 'need-verify', reason: 'r', candidates: [] })).step).toBe('fail'); expect(F.rejectStep(err({ code: 'verify-failed', reason: 'r' })).text).toContain('새 코드');
    expect(F.rejectStep(new Error('시한'))).toMatchObject({ step: 'fail', keep: false, text: expect.stringContaining('다시 읽어 확인') });
  });
});

describe('묶음 계정 — 화면이 본 계정을 함께 보낸다(남이 그 사이 바꾼 것을 덮지 않는다)', () => {
  const acc = { level: 'group', groupId: 'vc1', acct: 'vm-shared:vc1', who: 'svc_guest', auth: 'password' };
  it('고치기는 연 계정의 열쇠를, 새로 넣기는 빈 값을 보낸다', () => {
    const e = F.initialForm({ corp: 'kr', kind: 'vm-linux', scope: 'group', groupId: 'vc1', account: acc }, VIEW); expect(e).toMatchObject({ edit: true, acct: 'vm-shared:vc1', id: '', groupId: 'vc1' });
    expect(F.buildSave(e).body.acct).toBe('vm-shared:vc1'); expect(F.buildSave({ ...F.initialForm({ corp: 'kr', kind: 'vm-linux', scope: 'group', groupId: 'vc1' }, VIEW) }).body.acct).toBe('');
  });
  it('이미 계정이 있는 묶음에 새로 넣는 저장은 막고 고치기로 보낸다', () => {
    const n = { ...F.initialForm({ corp: 'kr', kind: 'vm-linux', scope: 'group', groupId: 'vc1' }, VIEW), username: 'a', password: 'b' }; const kind = VIEW.kinds.find((k) => k.key === 'vm-linux');
    expect(F.formIssue(n, { kind, existing: 'vc1' })).toContain('이미 계정이 있습니다'); expect(F.formIssue(n, { kind })).toBe(''); expect(F.formIssue({ ...n, edit: true }, { kind, existing: 'vc1' })).toBe('');
  });
  it('바뀐 것이 없는 저장 · 셀 수 없는 지우기는 그대로 말한다', () => {
    expect(F.savedText({ ok: true, unchanged: true, unverified: true })).toBe('바뀐 것이 없어 저장된 값을 그대로 두었습니다.');
    expect(F.deletedText({ ok: true, effect: { losing: null } }, { scope: 'group', who: 'a' })).toContain('알 수 없습니다'); expect(F.deletedText({ ok: true, effect: { losing: 0 } }, { scope: 'group', who: 'a' })).not.toContain('알 수 없습니다');
  });
});

describe('저장 · 지운 뒤의 말', () => {
  it('확인한 대상 · 걸린 대수 · 확인하지 못한 까닭', () => {
    expect(F.savedText({ ok: true, effect: { uses: 360, pending: 1 }, verified: { server: 'kr-1', ok: true } }, { who: 'svc', where: '한국 › 베어메탈 Linux' })).toBe('저장했습니다 — svc · 한국 › 베어메탈 Linux. kr-1 에 먼저 붙어 확인했습니다. 대상 360대에 쓰입니다. 승인 대기 1대는 승인한 뒤부터 씁니다.');
    expect(F.savedText({ ok: true, unverified: true, note: '모두 엣지가 수집' })).toBe('저장했습니다. 먼저 붙어 확인하지 않았습니다(미확인). 모두 엣지가 수집'); expect(F.savedTone({ ok: true })).toBe('ok'); expect(F.savedTone({ ok: true, failedStores: ['엣지 e1'] })).toBe('warn'); expect(F.savedText({ ok: true, effect: { uses: null } })).not.toContain('null');
  });
  it('비밀 칸을 비운 저장 · 풀린 승인 — 새 비밀번호가 저장된 것처럼 말하지 않는다', () => {
    const r = { ok: true, secretKept: true, verified: { server: 'kr-1', ok: true } }; expect(F.savedText(r, { who: 'svc' })).toBe('저장했습니다 — svc. 비밀번호는 저장된 값 그대로입니다. kr-1 에 먼저 붙어 확인했습니다.'); expect(F.savedText(r, { auth: 'token' })).toContain('토큰은 저장된 값 그대로입니다.'); expect(F.savedText({ ok: true })).not.toContain('그대로');
    expect(F.savedText({ ok: true, effect: { inheritLost: 1 } })).toContain('물려받던 계정의 승인은 풀렸습니다 — 이 전용 계정을 지우면 다시 승인해야'); expect(F.savedText({ ok: true, effect: { uses: 1 } })).not.toContain('승인은 풀렸');
  });
  it('전용 계정을 지우기 전 · 지운 뒤 — 승인을 기다리는 계정이 있으면 ‘계정 없음’ 이 아니다', () => {
    expect(F.deletedText({ effect: { after: 'pending', who: 'svc_mon' } }, { scope: 'target', who: 'own' })).toBe('지웠습니다 — own. 물려받을 계정(svc_mon)은 아직 승인하지 않아, 승인할 때까지 이 대상에 접속하지 않습니다.');
    expect(F.goneText({ after: 'pending', who: 'svc_mon' }, true)).toBe('지우면 물려받을 계정(svc_mon)은 아직 승인하지 않아, 승인할 때까지 이 대상에 접속하지 않습니다.'); expect(F.goneText({ after: 'pending' })).toMatch(/^물려받을 계정은 아직/); expect(F.goneText({ after: 'none' }, true)).toBe('지우면 이 대상에는 쓸 계정이 없어 접속하지 않습니다.');
    expect(F.goneText({ after: 'inherited' }, true)).toBe('지우면 이 대상은 물려받은 계정을 씁니다.'); expect(F.goneText({ after: 'edge' })).toContain('엣지가 정한 계정'); expect(F.goneText({ after: 'unknown' }, true)).toBe('지우면 물려받을 계정을 지금 읽지 못해, 이 대상이 무엇으로 접속하게 될지 모릅니다.'); expect(F.deletedText({ effect: { after: 'unknown' } }, { scope: 'target' })).toBe('지웠습니다. 물려받을 계정을 지금 읽지 못해, 이 대상이 이제 무엇으로 접속하게 될지 모릅니다.'); for (const x of [null, undefined, { after: 'group' }]) expect(F.goneText(x, true)).toBe(''); expect(F.deletedText({ effect: { after: 'pending' } }, { scope: 'kind' })).toBe('지웠습니다.');
  });
  it('지우기', () => {
    expect(F.deletedText({ effect: { after: 'inherited' } }, { scope: 'target', who: 'root' })).toBe('지웠습니다 — root. 이 대상은 이제 물려받은 계정을 씁니다.'); expect(F.deletedText({ effect: { after: 'none' } }, { scope: 'target' })).toContain('접속하지 않습니다');
    expect(F.deletedText({ effect: { moving: 2, losing: 3 }, verified: { server: 'a', ok: true } }, { scope: 'kind' })).toContain('3대는 쓸 계정이 없어');
  });
  it('시안의 인증 방식 표 — 네 줄 · 백틱 없음', () => { expect(F.AUTH_GUIDE.map((x) => x.name)).toEqual(['비밀번호', 'SSH 키', '도메인 계정', 'API 토큰']); expect(JSON.stringify(F.AUTH_GUIDE)).not.toContain('`'); });
});

/* ── 단계 2 점검(2026-12-23)이 찾은 것 ─────────────────────────────── */

const GONE = { ...VIEW, corps: [{ id: 'zz', name: '지운 법인(zz)', gone: true }, { id: 'kr', name: '한국' }, { id: 'us', name: '미국 동부' }] };
const typed = { username: 'us-svc', password: 'Us#Only1', token: 'T', privateKey: 'PK', passphrase: 'PP', otp: '123456', note: '메모', domain: 'CORP', keyRef: 'k1', newKeyName: 'n', expires: '2027-01-01', ack: true, verify: false };

describe('법인 · 구분이 바뀌면 새로 시작한다 — 앞 법인의 비밀이 다른 법인에 저장되지 않는다', () => {
  it('여는 쪽이 준 수(k)가 바뀌면 같은 자리라도 새 폼이다', () => {
    expect(F.formKey({ k: 1 })).not.toBe(F.formKey({ k: 2 })); expect(F.formKey({ k: 1, corp: 'kr' })).not.toBe(F.formKey({ k: 1, corp: 'us' })); expect(F.formKey({ k: 1, corp: 'kr', kind: 'a' })).toBe(F.formKey({ k: 1, corp: 'kr', kind: 'a' }));
    expect(F.formKey({ account: { acct: 'a', updatedAt: 1 } })).not.toBe(F.formKey({ account: { acct: 'a', updatedAt: 2 } })); expect(F.formKey()).toBe(F.formKey({}));
  });
  it('폼 안에서 법인이나 구분을 바꾸면 넣던 것을 모두 비우고 비웠다고 말한다', () => {
    const f0 = { ...F.initialForm({}, GONE, { corp: 'kr', kind: 'bm-linux' }), ...typed };
    for (const patch of [{ corp: 'us' }, { kind: 'bm-windows' }]) {
      const x = F.changeForm(f0, patch, GONE); expect(x).toMatchObject({ ...patch, username: '', password: '', token: '', privateKey: '', passphrase: '', otp: '', note: '', domain: '', keyRef: '', newKeyName: '', expires: '', ack: false, verify: true, wiped: true });
      expect(JSON.stringify(F.buildSave(x, { features: FEATURES }).body)).not.toMatch(/Us#Only1|us-svc|123456/); expect(F.changeForm(x, { username: 'a' }, GONE).wiped).toBe(false);
    }
    expect(F.changeForm(F.initialForm({}, GONE, { corp: 'kr', kind: 'bm-linux' }), { corp: 'us' }, GONE).wiped).toBe(false);   // 빈 폼을 바꾼 것은 말할 것이 없다
    expect(F.changeForm(f0, { corp: 'kr' }, GONE).password).toBe('Us#Only1'); expect(F.changeForm(f0, { scope: 'group' }, GONE)).toMatchObject({ password: 'Us#Only1', scope: 'group' });
  });
  it('저장이 가는 자리를 말하고, 화면이 고른 칸과 다르면 다르다고 말한다', () => {
    const names = { corpName: (c) => ({ kr: '한국', us: '미국 동부' })[c] || c, kindName: (k) => K(k)?.name || k }; const f = F.initialForm({}, GONE, { corp: 'kr', kind: 'bm-linux' });
    expect(F.elsewhereText({ corp: 'us', kind: 'bm-linux' }, f, names)).toBe('지금 고른 칸은 미국 동부 › 베어메탈 Linux 인데, 이 저장은 한국 › 베어메탈 Linux 에 갑니다.'); expect(F.elsewhereText({ corp: 'kr', kind: 'k-db' }, f, names)).toContain('DB 서버');
    for (const sel of [null, { corp: 'kr', kind: 'bm-linux' }, { corp: 'kr', kind: '' }]) expect(F.elsewhereText(sel, f, names)).toBe(''); expect(F.elsewhereText({ corp: 'us', kind: '' }, { ...f, scope: 'target', ref: 'bm:1' }, names)).toBe('');
    expect(F.whereText('kind', { corp: '한국', kind: '베어메탈 Linux' })).toBe('한국 › 베어메탈 Linux'); expect(F.whereText('group', { corp: '한국', kind: 'VM Linux', group: 'vCenter A' })).toBe('한국 › VM Linux · 묶음 vCenter A'); expect(F.whereText('target', { corp: '한국', kind: 'VM Linux' })).toContain('고르지 않음');
  });
  it('대상을 읽었으면 법인 · 구분은 서버가 준 것이다', () => {
    const f = { corp: '', kind: 'bm-linux' }; expect(F.seatOf(f, { corp: 'kr', kind: 'k-db' })).toEqual({ corp: 'kr', kind: 'k-db' }); expect(F.seatOf({ corp: 'kr', kind: 'bm-linux' }, { corp: '', kind: 'k-x' }, () => false)).toEqual({ corp: '', kind: 'bm-linux' }); expect(F.seatOf(f, null)).toEqual(f);
  });
});

describe('늦게 온 답 — 폼을 떠났으면 폼을 건드리지 않고 위 알림으로 말한다', () => {
  const run = async (send, live) => {
    const log = []; await F.settle(send, { live: () => live, what: { act: '저장', who: 'svc_mon', where: '한국 › 베어메탈 Linux' }, text: () => '저장했습니다.', tone: () => 'ok', ok: () => log.push(['ok']), away: () => log.push(['away']), no: (s) => log.push(['no', s.step]), say: (t, tone) => log.push(['say', tone, t]), reload: () => log.push(['reload']) }); return log;
  };
  const err = (body) => async () => { throw Object.assign(new Error(body.reason), { body }); };
  it('화면이 그대로면 폼이 움직인다', async () => {
    expect(await run(async () => ({ ok: true }), true)).toEqual([['say', 'ok', '저장했습니다.'], ['ok'], ['reload']]); expect(await run(err({ code: 'bad-auth', reason: 'r' }), true)).toEqual([['no', 'fail']]);
  });
  it('확인 로그인이 거부되면 폼은 두고 화면만 다시 읽는다 — 서버의 정지 기록이 바뀌었다(있을 때 · 떠난 뒤)', async () => {
    expect(await run(err({ code: 'verify-failed', reason: 'r' }), true)).toEqual([['no', 'fail'], ['reload']]); const xs = await run(err({ code: 'verify-failed', reason: 'r' }), false); expect(xs.map((x) => x[0])).toEqual(['say', 'reload']);
  });
  it('떠난 뒤의 성공은 폼을 닫지 않고(ok 를 부르지 않는다) 어느 저장인지 말한다', async () => {
    expect(await run(async () => ({ ok: true }), false)).toEqual([['say', 'ok', '앞서 보낸 저장(svc_mon · 한국 › 베어메탈 Linux) — 저장했습니다.'], ['away'], ['reload']]);
  });
  it('떠난 뒤의 실패는 반드시 보인다 — 어느 저장인지 · 까닭 · 되물은 것은 아직 바뀐 것이 없다', async () => {
    const [a] = await run(err({ code: 'verify-failed', reason: 'kr-1 에서 로그인하지 못해 저장하지 않았습니다.' }), false); expect(a.slice(0, 2)).toEqual(['say', 'bad']); expect(a[2]).toMatch(/^앞서 보낸 저장\(svc_mon · 한국 › 베어메탈 Linux\) — kr-1 에서 로그인하지 못해/);
    for (const [body, word] of [[{ code: 'need-verify', reason: 'r', candidates: [{ id: 'a', name: 'a' }] }, '한 대를 골라야'], [{ code: 'confirm-password', reason: 'r' }, '비밀번호 경고'], [{ code: 'confirm-losing', reason: 'r' }, '쓸 계정이 없어지는'], [{ needOtp: true, reason: 'OTP 가 맞지 않습니다.' }, 'OTP 가 맞지 않습니다.']]) {
      const xs = await run(err(body), false); expect(xs).toHaveLength(1); expect(xs[0][1]).toBe('bad'); expect(xs[0][2]).toContain(word); expect(xs[0][2]).toContain('아직 바뀐 것은 없습니다');
    }
    const lost = await run(async () => { throw new Error('시한'); }, false); expect(lost[0][2]).toContain('답을 받지 못했습니다'); expect(lost[0][2]).not.toContain('저장하지 않았습니다'); expect(lost[1]).toEqual(['reload']);
  });
  it('여러 대 — 떠난 뒤 끝난 접속 시험도 어느 대상인지 말한다 · 하나도 보내지 않았으면 말하지 않는다', () => {
    const one = (ref, kind, why = '') => ({ ref, name: ref, why, result: { connected: kind === 'ok', kind } });
    expect(M.namesText([{ ref: 'a', name: 'kr-1' }, { ref: 'a', name: 'kr-1' }, { ref: 'b', name: 'kr-2' }])).toBe('kr-1 외 1대'); expect(M.namesText([{ ref: 'a', name: 'kr-1' }])).toBe('kr-1'); expect(M.namesText([])).toBe('');
    const t = M.leftTestText([one('kr-1', 'auth-rejected'), one('kr-2', 'skipped')]); expect(t).toContain('앞서 보낸 접속 시험(kr-1 외 1대)'); expect(t).toContain('실패 1'); expect(t).toContain('남은 것은 보내지 않았습니다');
    expect(M.leftTestText([one('kr-1', 'ok'), one('kr-2', 'skipped', '승인 대기입니다')])).not.toContain('남은 것은'); expect(M.leftTestText([one('kr-1', 'skipped')])).toBe('');
  });
});

describe('그 사이 바뀐 계정 · 저장 실패 — 폼 안에서 말한다', () => {
  it('다시 열기 전에는 저장하지 않는다 · 무엇을 비웠는지 이름만 말한다', () => {
    const f = { ...F.initialForm({}, VIEW, { corp: 'kr', kind: 'bm-linux' }), username: 'svc', password: 'SECRET' }; expect(F.formIssue(f, ctxOf(f, { stale: true }))).toContain('다시 연 뒤');
    expect(F.emptiedText(f)).toBe('넣은 비밀번호 칸은 비웠습니다 — 다시 저장하려면 새로 넣으세요.'); expect(F.emptiedText({ ...f, password: '' })).toBe(''); expect(F.emptiedText({ ...f, auth: 'token', token: 'T' })).toContain('토큰');
    const k = { ...f, auth: 'ssh-key', keyMode: 'new', privateKey: 'PK', passphrase: 'PP' }; expect(F.emptiedText(k)).toContain('개인 키 · 키 암호'); expect(F.emptiedText({ ...k, keyMode: 'saved' })).toBe(''); expect(`${F.emptiedText(f)}${F.emptiedText(k)}`).not.toMatch(/SECRET|PK|PP/);
  });
  it('지금 값으로 다시 열면 사라지는 것 — 고친 칸의 이름만. 고친 것이 없으면 말하지 않는다', () => {
    const first = F.initialForm({ scope: 'target', ref: 'bm:s1', kind: 'bm-linux', corp: 'kr', expectAddr: 'a', account: { level: 'target', who: 'svc', auth: 'password', features: ['bm-storage', 'bm-usage'], note: '앞 메모' } }, VIEW, null);
    expect(F.dropsText(first, first)).toBe(''); expect(F.dropsText({ ...first, features: [...first.features].reverse(), verify: false, otp: '123456', verifyServerId: 's9' }, first)).toBe('');
    expect(F.dropsText({ ...first, password: 'SECRET', expires: '2027-05-01', note: '적던 메모' }, first)).toBe('다시 열면 이 폼에서 고친 것(비밀번호 · 만료일 · 메모)은 지워집니다.'); expect(F.dropsText({ ...first, username: 'x', auth: 'ssh-key', privateKey: 'PK', features: ['bm-usage'] }, first)).toBe('다시 열면 이 폼에서 고친 것(인증 방식 · 계정 · 개인 키 · 허용 기능)은 지워집니다.');
  });
  it('지금 줄 찾기 — 구분 전체는 그 자리의 것 · 묶음은 같은 열쇠가 먼저 · 없으면 지워진 것', () => {
    const xs = [{ level: 'target', n: 3 }, { level: 'base', acct: 'kv_2', kind: 'bm-linux' }, { level: 'group', groupId: 'vc1', acct: 'g1' }, { level: 'group', groupId: 'vc1', acct: 'g2' }];
    expect(F.accountNow(xs, { scope: 'kind', kind: 'bm-linux', id: 'kv_1' }).acct).toBe('kv_2'); expect(F.accountNow(xs, { scope: 'group', groupId: 'vc1', acct: 'g2' }).acct).toBe('g2'); expect(F.accountNow(xs, { scope: 'group', groupId: 'vc1', acct: 'g9' }).acct).toBe('g1');
    // 같은 계정이 OS 단계와 법인 단계('')에 다 걸려 있으면 연 줄의 단계를 준다 — 계정만 보면 언제나 앞 줄이라, 다시 열어도 다른 줄이 열렸다
    const two = [{ level: 'group', groupId: 'vc1', acct: 'g1', os: 'linux', rev: 'L' }, { level: 'group', groupId: 'vc1', acct: 'g1', os: '', rev: 'C' }]; for (const a of two) { const f = F.initialForm({ scope: 'group', groupId: 'vc1', kind: 'bm-linux', corp: 'kr', account: a }, VIEW); expect([f.groupOs, f.rev, F.accountNow(two, f).rev]).toEqual([a.os, a.rev, a.rev]); }
    expect(F.accountNow(two, { scope: 'group', groupId: 'vc1', acct: 'g1', groupOs: 'windows' }).rev).toBe('L'); expect(F.accountNow([two[0]], { scope: 'group', groupId: 'vc1', acct: 'g1', groupOs: '' }).rev).toBe('L');
    expect(F.accountNow(xs, { scope: 'group', groupId: 'vc2', acct: 'g1' })).toBeNull(); expect(F.accountNow(xs, { scope: 'kind', kind: 'k-db', id: 'kv_1' })).toBeNull(); expect(F.accountNow(null, { scope: 'kind' })).toBeNull();
  });
});

describe('엣지가 수집하는 서버 — 대상 전용 비밀번호는 여기서 넣고 지운다', () => {
  const edge = { ...TARGET, edge: 'kr-edge-1', canTest: false }; delete edge.auths;
  const f = { ...F.initialForm({ scope: 'target', ref: 'bm:s1', kind: 'bm-linux', corp: 'kr' }, VIEW), username: 'root', password: 'p' };
  it('비밀번호만 받는다(서버 saveServerOwn 과 같은 목록) · 키는 끄고 까닭을 말한다', () => {
    const a = F.authsFor({ kind: K('bm-linux'), base: K('bm-linux'), scope: 'target', target: edge }); expect(a).toEqual(['password']); const key = F.authItems(a, edge)[1]; expect(key[2]).toBe(true); expect(key[3]).toContain('그 엣지 포탈에 등록');
    expect(F.authsFor({ kind: K('bm-windows'), base: K('bm-windows'), scope: 'target', target: { ...edge, os: 'windows' } })).toEqual(['password', 'domain']); expect(F.authsFor({ kind: K('bm-linux'), base: K('bm-linux'), scope: 'kind', target: edge })).toEqual(['password', 'ssh-key']);
    expect(fs.readFileSync(path.join(REPO, 'server/src/keyvault/ops.js'), 'utf8')).toContain("os === 'windows' ? ['password', 'domain'] : edge ? ['password'] : ['password', 'ssh-key']");
  });
  it('저장을 막지 않고, 먼저 확인은 끈 채 잠그고, 확인하지 않는다고 말한다', () => {
    expect(F.ownWhy(edge)).toBe(''); expect(F.formIssue(f, ctxOf(f, { target: edge }))).toBe('');
    const v = F.verifyState({ scope: 'target', target: { ...edge, canTest: true }, verify: true }); expect(v).toMatchObject({ on: false, locked: true }); expect(v.why).toContain('직접 붙지 않습니다'); expect(F.buildSave(f, { target: edge }).body).toMatchObject({ ref: 'bm:s1', verify: false, auth: 'password' });
    expect(F.edgeNote(edge)).toContain('kr-edge-1'); expect(F.edgeNote(edge)).toContain('다음 수집'); expect(F.edgeNote(TARGET)).toBe(''); expect(F.savedText({ ok: true, effect: {} }, { who: 'root', edge: 'kr-edge-1' })).toContain('엣지 kr-edge-1 의 다음 수집에 실립니다');
  });
  it('엣지가 스스로 등록한 관리 보드는 여전히 막는다(이 포탈에 넣을 자리가 없다) · 구분과 승인은 엣지에서', () => {
    const b = { ref: 'idrac:edge:kr-edge-1:1', name: 'b', edge: 'kr-edge-1' }; expect(F.ownWhy(b)).toContain('엣지 포탈'); expect(F.targetWhy(b)).toContain('엣지 포탈'); expect(F.targetWhy(edge)).toContain('구분과 승인은'); expect(F.ownWhy({ ref: 'vm:1', edge: 'e' })).toBe('');
  });
});

describe('법인 목록 · 저장소를 읽지 못함 · 지운 법인', () => {
  const kind0 = K('bm-linux'); const save = (view, x = {}) => { const f = { ...F.initialForm({}, view, { corp: x.corp ?? 'kr', kind: 'bm-linux' }), username: 'a', password: 'b', ...x }; return F.formIssue(f, ctxOf(f, { place: F.placeOf(view, f.corp), target: x.ref ? TARGET : null })); };
  it('법인 목록을 못 읽었으면 ‘법인에 넣으세요’ 가 아니라 못 읽었다고 말한다', () => {
    const p = F.placeOf({ ...VIEW, corpsUnreadable: true }, ''); for (const id of ['kind', 'group', 'target']) { const w = F.scopeWhy(id, { kind: kind0, ...p }); expect(w).toContain('법인 목록을 읽지 못해'); expect(w).not.toContain('넣으세요'); }
    expect(F.scopeWhy('target', { kind: K('network'), ...p })).toBe('');   // 베어메탈만 서버가 대상 전용도 거절한다
  });
  it('지운 법인 — 새로 걸 수 없고, 고치기도 막고, 스스로 고르지 않는다 · 남은 계정은 지울 수 있다고 말한다', () => {
    expect(F.initialForm({}, GONE, null).corp).toBe('kr'); expect(F.placeOf(GONE, 'zz').gone).toBe('지운 법인(zz)');
    expect(save(GONE, { corp: 'zz', scope: 'kind' })).toContain('지울 수 있습니다'); expect(save(GONE, { corp: 'zz', scope: 'group', groupId: 'g' })).toContain('법인 목록에 없습니다'); expect(save(GONE, { corp: 'zz', scope: 'kind', edit: true, id: 'kv_1' })).toContain('법인 목록에 없습니다'); expect(save(GONE, { scope: 'kind' })).toBe('');
  });
  it('구분 전체 계정의 저장소를 못 읽으면 구분 전체만 막고 까닭을 말한다(추가 · 고치기)', () => {
    const v = { ...VIEW, acctsUnreadable: { code: 'read-failed', reason: '키볼트 저장소(keyvault.db)를 읽지 못했습니다.' } }; const w = save(v, { scope: 'kind' }); expect(w).toContain('keyvault.db'); expect(w).not.toContain('. —'); expect(save(v, { scope: 'kind', edit: true, id: 'kv_1' })).toBe(w); expect(save(v, { scope: 'group', groupId: 'g' })).toBe('');
    expect(F.initialForm({}, v, { corp: 'kr', kind: 'bm-linux' }).scope).toBe('group');
  });
});

describe('확인 로그인의 횟수 · 이름의 대소문자 — 서버와 같은 말', () => {
  it('횟수는 한 자리에서만 말한다 — 서버는 모든 바탕에서 한 번만 보낸다', () => {
    for (const family of ['bm', 'idrac', 'network']) for (const f of [{ scope: 'kind', effect: { uses: 3 } }, { scope: 'target', target: { name: 'a', sub: 'OME' } }]) { const x = F.effectText({ ...f, family }).text; expect(x).toContain(F.LOGIN_NOTE); expect(x).not.toContain('두세 번'); }
  });
  it('저장된 비밀번호를 이어 쓰는 판정 — Windows 만 대소문자를 가리지 않는다(서버 ops.js sameUser)', () => {
    expect(fs.readFileSync(path.join(REPO, 'server/src/keyvault/ops.js'), 'utf8')).toContain("sameUser = (a, b, os = '') => (os === 'windows' ? lc(a) === lc(b) : t(a) === t(b))");
    const open = (k) => F.initialForm({ corp: 'kr', kind: k, account: { level: 'base', acct: 'kv_1', kind: k, who: 'svc', username: 'svc', auth: 'password', updatedAt: 1 } }, VIEW); expect(F.keepsSecret({ ...open('bm-linux'), username: 'SVC' })).toBe(false); expect(F.keepsSecret({ ...open('bm-linux'), username: ' svc ' })).toBe(true); expect(F.keepsSecret({ ...open('bm-windows'), username: 'SVC' })).toBe(true);
  });
});

describe('다른 탭에 다녀온 폼 — 고른 것은 되살리고 적은 것은 이름만', () => {
  const edit = F.initialForm({ corp: 'kr', kind: 'bm-linux', account: { level: 'base', acct: 'kv_1', kind: 'bm-linux', who: 'svc', username: 'svc', auth: 'password', features: ['bm-usage'], updatedAt: 1 } }, VIEW);
  it('고치기 폼은 자리를 바꿀 수 없다 — 저장된 값으로 다시 열고, 고른 것(허용 기능)도 지워졌다고 말한다', () => {
    const f = { ...edit, features: ['server-info'], note: 'm' }; const left = F.leaving('k', f, edit); expect(left).toEqual({ key: 'k', names: '허용 기능 · 메모', picks: null }); const r = F.returned(left, 'k', edit); expect(r.f).toBe(edit); expect(r.text).toContain('(허용 기능 · 메모)은 지워졌습니다');
  });
  it('새로 넣는 폼 — 대상 · 묶음 · 인증 방식 · 고른 키는 되살리고, 적은 글은 어디에도 남기지 않는다', () => {
    const f0 = F.initialForm({}, VIEW, { corp: 'kr', kind: 'bm-linux' }); const f = { ...F.changeForm(f0, { scope: 'target' }, VIEW), ref: 'bm:s1', name: 'kr-1', auth: 'ssh-key', keyMode: 'new', newKeyName: 'Zz#Name', privateKey: 'Zz#Key', passphrase: 'Zz#Pass', username: 'Zz#User', note: 'Zz#Note', expires: '2027-01-01', otp: '123456' };
    const left = F.leaving('k', f, f0); expect(JSON.stringify(left)).not.toMatch(/Zz#|2027|123456/); expect(left.names).toBe('계정 · 개인 키 · 키 암호 · 키 이름 · 만료일 · 메모');
    const r = F.returned(left, 'k', f0); expect([r.f.scope, r.f.ref, r.f.name, r.f.auth, r.f.keyMode, r.f.privateKey, r.f.username, r.f.otp]).toEqual(['target', 'bm:s1', 'kr-1', 'ssh-key', 'new', '', '', '']); expect(F.returned(left, 'other', f0)).toEqual({ f: f0, names: '', text: '' }); expect(F.leaving('k', f, f0, true).names).toBe('');
  });
  it('허용 기능은 사람이 바꾼 때만 값이다 — 그 사이 구분이 넓어지면, 열어 둔 폼도 다녀온 폼도 새 기능이 켜진 채다(화면과 보내는 것이 같다)', () => {
    const feats = [{ id: 'bm-usage', key: 'bm-usage', label: '사용률' }, { id: 'bm-storage', key: 'bm-storage', label: '스토리지' }, { id: 'server-cmd', key: 'server-cmd', label: '명령', explicit: true }]; const view = (only) => ({ ...VIEW, features: feats, kinds: VIEW.kinds.map((k) => (k.key === 'bm-linux' ? { ...k, features: only } : k)) });
    const was = view(['bm-usage', 'server-cmd']); const wide = view(null); const f0 = F.initialForm({}, was, { corp: 'kr', kind: 'bm-linux' }); const pick = (f, xs) => F.changeForm(f, { features: xs }, was); const back = (f) => F.returned(F.leaving('k', f, f0), 'k', F.initialForm({}, wide, { corp: 'kr', kind: 'bm-linux' })).f;
    for (const [what, f, before, after] of [['손대지 않음', f0, ['bm-usage'], ['bm-usage', 'bm-storage']], ['껐다 켠 것은 고른 것 — 처음 값과 같아도 나중에 넓어지지 않는다', pick(pick(f0, []), ['bm-usage']), ['bm-usage'], ['bm-usage']], ['골랐다', pick(f0, ['bm-usage', 'server-cmd']), ['bm-usage', 'server-cmd'], ['bm-usage', 'server-cmd']], ['모두 껐다', pick(f0, []), [], []],
      ['범위를 바꾸면 처음 값부터', F.changeForm(F.changeForm(pick(f0, ['server-cmd']), { scope: 'target' }, was), { scope: 'kind' }, was), ['bm-usage'], ['bm-usage', 'bm-storage']]]) {
      expect(nowOf(f, was).features, what).toEqual(before); expect(nowOf(f, wide).features, `${what} · 열어 둔 채`).toEqual(after); expect(nowOf(back(f), wide).features, `${what} · 다녀옴`).toEqual(after); expect(nowOf(back(back(f)), wide).features, `${what} · 두 번`).toEqual(after); expect(F.buildSave(nowOf(back(f), wide), { features: feats }).body.features).toEqual(after);
    }
    const edit1 = { ...edit, features: ['bm-usage'] }; expect(nowOf(edit1, wide).features, '고치기는 저장된 것').toEqual(['bm-usage']); expect(nowOf({ ...edit, features: null }, wide).features, '정하지 않은 옛 계정은 그대로').toBeNull();
    const vm = F.initialForm({}, VIEW, { corp: 'kr', kind: 'vm-linux' }); expect([nowOf(vm).features, 'features' in F.buildSave(nowOf(vm), { features: null }).body]).toEqual([null, false]);
  });
  it('자리는 떠날 때 그대로다 — 그 사이 없어진 법인 · 구분 · 묶음은 다른 것으로 바꾸지 않고 저장을 막고 말한다(열어 둔 폼과 같은 판정)', () => {
    const view = { ...VIEW, corps: [{ id: 'pl', name: '폴란드' }, { id: 'kr', name: '한국' }] }; const f0 = F.initialForm({}, view, { corp: 'pl', kind: 'bm-linux' }); const f = { ...F.changeForm(f0, { corp: 'kr' }, view), username: 'svc' }; const back = (x) => F.returned(F.leaving('k', x, f0), 'k', f0);
    const why = (x, v2, o = {}) => F.formIssue(nowOf({ ...x, username: 'a', password: 'b' }, v2, o), { kind: v2.kinds.find((k) => k.key === x.kind) || null, features: FEATURES, place: F.placeOf(v2, x.corp), now: NOW }); const NO = '이 법인은 지금 법인 목록에 없습니다';
    expect(back(f).f).toMatchObject({ corp: 'kr', kind: 'bm-linux', scope: 'kind', username: '' }); expect(why(back(f).f, view)).toBe('');
    for (const [corps, x, want] of [[view.corps.slice(0, 1), {}, NO], [[view.corps[0], { id: 'kr', name: '지운 법인(kr)', gone: true }], {}, '‘지운 법인(kr)’ 은 법인 목록에 없습니다'], [[], {}, ''], [[view.corps[0]], { corpsUnreadable: true }, '법인 목록을 읽지 못해'], [view.corps.slice(0, 1), { kinds: view.kinds.slice(1) }, '구분을 고르세요.']]) {
      const v2 = { ...view, ...x, corps }; for (const y of [f, back(f).f, { ...f, scope: 'group', groupId: 'vc1' }]) { expect(y.corp).toBe('kr'); if (want) expect(why(y, v2)).toContain(want); else expect(why(y, v2)).toBe(''); }
    }
    expect([{}, { corpsUnreadable: true }].map((x) => F.placeOf({ ...view, ...x, corps: [view.corps[0]] }, 'kr').missing), '목록을 읽지 못했으면 없어졌다고 하지 않는다(화면의 이름도 이것을 본다)').toEqual([true, false]);
    const t = { ...F.changeForm(f, { scope: 'target' }, view), ref: 'bm:s1', name: 'kr-1' }; expect(back(t).f).toMatchObject({ corp: 'kr', scope: 'target', ref: 'bm:s1', name: 'kr-1' }); expect([F.heldWhy('target', { kind: K('bm-linux'), ...F.placeOf({ ...view, corps: view.corps.slice(0, 1) }, 'kr') }), F.placeOf(view, '').missing], '대상 한 개는 법인을 보내지 않는다 — 막을 까닭이 없다').toEqual(['', false]);
    const g = { ...f, scope: 'group', groupId: 'vc1' }; expect(nowOf(g, view, { groups: [{ groupId: 'vc2' }] }).groupId, '없어진 묶음은 고르지 않은 것').toBe(''); expect(why(g, view, { groups: [] })).toBe('묶음을 고르세요.'); for (const groups of [null, undefined, [{ groupId: 'vc1' }]]) expect(nowOf(g, view, { groups }).groupId, '못 읽었으면 없어졌다고 하지 않는다').toBe('vc1'); expect(nowOf({ ...g, edit: true }, view, { groups: [] }).groupId).toBe('vc1');
  });
  it('자리를 잃은 폼에서 칸을 고쳐도 고르지 않은 것은 그대로다 — 범위는 그 구분이 받지 않을 때만 옮기고, 없어진 구분 자리에 첫 구분을 넣지 않는다', () => {
    const view = { ...VIEW, corps: [{ id: 'pl', name: '폴란드' }, { id: 'kr', name: '한국' }] }; const f = F.initialForm({}, view, { corp: 'kr', kind: 'bm-linux' }); const at = (x) => [x.corp, x.kind, x.scope];
    for (const bad of [{ corps: view.corps.slice(0, 1) }, { corps: [view.corps[0], { id: 'kr', name: '지운 법인', gone: true }] }, { corpsUnreadable: true }, { acctsUnreadable: { reason: '못 읽음' } }]) {
      const v2 = { ...view, ...bad }; for (const scope of ['kind', 'group', 'target']) { const x = F.changeForm({ ...f, scope }, { kind: 'bm-windows' }, v2); expect(at(x), JSON.stringify(bad)).toEqual(['kr', 'bm-windows', scope]); expect(at(F.changeForm(x, { corp: 'pl' }, v2))).toEqual(['pl', 'bm-windows', scope]); }
    }
    expect(at(F.changeForm({ ...f, scope: 'group' }, { kind: 'k-db' }, view)), '사용자 구분에는 묶음이 없다').toEqual(['kr', 'k-db', 'kind']); expect(at(F.changeForm(f, { corp: '' }, view))).toEqual(['', 'bm-linux', 'target']);
    for (const [bad, want] of [[{}, 'group'], [{ corps: view.corps.slice(0, 1) }, 'group'], [{ corpsUnreadable: true }, 'target']]) expect(at(F.changeForm(f, { kind: 'vm-linux' }, { ...view, ...bad })), `옮길 때는 지금 저장할 수 있는 범위로 ${JSON.stringify(bad)}`).toEqual(['kr', 'vm-linux', want]);
    expect(at(F.changeForm({ ...f, scope: 'group' }, { kind: 'k-db' }, { ...view, corpsUnreadable: true })), '저장할 수 있는 범위가 없으면 그 구분이 받는 범위').toEqual(['kr', 'k-db', 'kind']);
    const v3 = { ...view, kinds: view.kinds.slice(1) }; const x = F.changeForm(f, { corp: 'pl' }, v3); expect(at(x), '없어진 구분은 그대로 — 사람이 고른다').toEqual(['pl', 'bm-linux', 'kind']); expect(F.formIssue(nowOf(x, v3), { kind: null })).toBe('구분을 고르세요.'); const y = F.changeForm(x, { kind: 'bm-windows' }, v3); expect([...at(y), y.auth]).toEqual(['pl', 'bm-windows', 'kind', 'password']);
  });
  it('저장이 막힌 까닭은 할 수 있는 일로 — 고치는 폼에는 법인을 고르라고 하지 않고, 대상을 못 읽었으면 읽는 중이라 하지 않고, 새 폼은 묶음 목록을 읽은 뒤에 연다', () => {
    const place = F.placeOf({ ...VIEW, corps: [{ id: 'pl', name: '폴란드' }] }, 'kr'); const f = { ...F.initialForm({}, VIEW, { corp: 'kr', kind: 'bm-linux' }), scope: 'group', groupId: 'vc1', username: 'a', password: 'b', features: ['bm-usage'] }; const why = (x, o = {}) => F.formIssue({ ...f, ...x }, { kind: K('bm-linux'), features: FEATURES, ...o });
    expect(why({ edit: true }, { place })).toBe('이 법인은 지금 법인 목록에 없습니다 — 저장할 수 없습니다. 이 폼을 닫으세요.'); expect(why({}, { place })).toContain('다른 법인을 고르거나');
    expect([why({}, { groups: { read: false, err: false } }), why({}, { groups: { read: false, err: true } }), why({}, { groups: { read: true, err: false } }), why({ edit: true }, { groups: { read: false, err: true } })]).toEqual(['묶음을 읽는 중입니다.', '묶음을 읽지 못했습니다 — 지금 그 묶음이 있는지 모릅니다.', '', '']);
    const t = { scope: 'target', ref: 'bm:s1' }; expect([why(t), why(t, { targetErr: '대상을 찾지 못했습니다' }), why(t, { target: TARGET })]).toEqual(['대상을 읽는 중입니다.', '대상을 찾지 못했습니다', '']);
    expect(F.dropsText({ ...edit, features: [] }, { ...edit, features: null }), '‘제한 없음’ 을 푼 것도 고친 것이다').toContain('허용 기능');
  });
  it('돌아와 보인 안내는 칸을 건드리기 전에는 한 번 더 다녀와도 남는다', () => {
    const f0 = F.initialForm({}, VIEW, { corp: 'kr', kind: 'bm-linux' }); const r = F.returned(F.leaving('k', { ...f0, username: 'svc' }, f0), 'k', f0); expect([r.names, r.text]).toEqual(['계정', '다른 탭에 다녀오는 사이 이 폼에 적던 것(계정)은 지워졌습니다 — 다시 넣으세요.']);
    expect(F.returned(F.leaving('k', r.f, r.f, false, r.names), 'k', f0).text).toBe(r.text); expect(F.returned(F.leaving('k', r.f, r.f, false, ''), 'k', f0).text, '칸을 건드렸으면 읽은 것이다').toBe(''); expect(F.leaving('k', f0, f0, true, '계정').names, '저장을 보냈다').toBe('');
  });
});
