// v3.17.0 디스크 점검 프로그램 자동 설치 · 설치 디렉터리 — 화면 판정(순수) · 소스 규칙(시안 ⑱ · 사용자 "자동으로 설치하는 기능 추가" · "설치 디렉터리를 사전에 사용자가 지정").
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { dirIssue, pathsPreview, dirLabel, installRowState, installAtText, skipReason, installResultText, credText, CRED_TEXT, uninstallTargetText, UNINSTALL_BASIS_TEXT } from './focusMonAuditInstallText.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

describe('설치 디렉터리', () => {
  it('판정 · 미리 보기', () => {
    expect(dirIssue('')).toBe(null); expect(dirIssue('/opt/dvc/disk-audit')).toBe(null);
    expect(dirIssue('/opt')).toBe('too-shallow'); expect(dirIssue('/tmp/dvc')).toBe('denied'); expect(dirIssue('/opt/dvc; rm -rf /')).toBe('bad-char');
    expect(dirIssue('/opt/../etc')).toBe('dot-segment'); expect(dirIssue('opt/x')).toBe('not-absolute'); expect(dirIssue('/opt/x/')).toBe('trailing-slash');
    expect(pathsPreview('/opt/dvc/disk-audit')).toEqual({ program: '/opt/dvc/disk-audit/rhel_disk_audit.py', wrapper: '/opt/dvc/disk-audit/dvc-disk-audit' });
    expect(pathsPreview('/tmp/x')).toBe(null);
    expect(pathsPreview('', { program: '/usr/local/libexec/dvc/rhel_disk_audit.py', wrapper: '/usr/local/sbin/dvc-disk-audit' }).wrapper).toBe('/usr/local/sbin/dvc-disk-audit');
    expect(dirLabel(null)).toBe('—'); expect(dirLabel('')).toMatch(/기본 경로/);
  });
});

describe('서버 줄 판단', () => {
  const ok = { state: 'ok' };
  it('옛 디렉터리 · 준비됨 · 할 일', () => {
    const r = { ready: { state: 'ready', dir: '' } };
    expect(installRowState(r, ok, '').settled).toBe(true); expect(installRowState(r, ok, '').can).toBe(false);
    const o = installRowState(r, ok, '/opt/dvc/disk-audit');
    expect(o.old).toBe(true); expect(o.can).toBe(true); expect(o.act).toBe('새 디렉터리로 옮김');
    expect(installRowState({ ready: { state: 'notinstalled', dir: null } }, ok, '').act).toBe('새로 설치');
    expect(installRowState({ ready: { state: 'version', dir: '' } }, ok, '').act).toBe('판본 맞춤');
    expect(installRowState(r, { state: 'feature' }, '/opt/dvc/disk-audit').can).toBe(false);
    expect(installRowState({ ...r, job: { mode: 'run' } }, ok, '/opt/dvc/disk-audit').can).toBe(false, '작업 중이면 닫는다');
    expect(installRowState(r, ok, null).can).toBe(false, '설정을 못 읽으면 설치하지 않는다');
  });
  it('반증 3차 uninstall3-4 — 반쯤 지운 서버(설치 안 됨 + 위치 있음)는 옛 디렉터리 · 그대로 동작이 아니라 남은 파일 위치', () => {
    const half = installRowState({ ready: { state: 'notinstalled', dir: '/opt/dvc/disk-audit' } }, ok, '/opt/dvc/other');
    expect(half.old).toBe(false); expect(half.left).toBe('/opt/dvc/disk-audit'); expect(half.act).toBe('새로 설치'); expect(half.can).toBe(true);
    const ht = installAtText(half);
    expect(ht.title).toMatch(/남은 파일 위치: \/opt\/dvc\/disk-audit\(/); expect(ht.title).toMatch(/제거하거나 다시 설치하면/); expect(ht.title).not.toMatch(/그대로 동작/);
    expect(ht.path).toBe('남은 파일: /opt/dvc/disk-audit');
    // 같은 곳이어도 '설치 안 됨' 이면 남은 파일 위치(설치됨으로 보이지 않게)
    expect(installRowState({ ready: { state: 'notinstalled', dir: '' } }, ok, '').left).toBe('');
    // 설치 안 됨이 아닌 옛 디렉터리는 예전 그대로(그대로 동작)
    const o = installRowState({ ready: { state: 'ready', dir: '' } }, ok, '/opt/dvc/disk-audit');
    expect(o.old).toBe(true); expect(o.left).toBe(null); expect(installAtText(o).title).toMatch(/그대로 동작합니다/);
    expect(installAtText(installRowState({ ready: { state: 'notinstalled', dir: null } }, ok, '')).path).toBe('설치된 곳 모름');
  });
  it('반증 3차 uninstall3-3 — 제거 확인 창의 지울 곳은 서버가 행에 실은 값 그대로(근거와 함께)', () => {
    expect(Object.keys(UNINSTALL_BASIS_TEXT).sort()).toEqual(['here', 'last', 'settings']);
    const at = new Date(2026, 10, 27, 13, 40).getTime();
    expect(uninstallTargetText({ dir: '/opt/dvc/disk-audit', basis: 'here' }, '/opt/dvc/disk-audit').text).toBe('설치된 곳: /opt/dvc/disk-audit');
    expect(uninstallTargetText({ dir: '/opt/dvc/disk-audit', basis: 'here' }, '/opt/dvc/other').text).toBe('설치된 곳: /opt/dvc/disk-audit(지금 설정 /opt/dvc/other 와 다름)');
    expect(uninstallTargetText({ dir: '/opt/dvc/disk-audit', basis: 'last', at, from: 'install' }, '/opt/dvc/other', at).text).toBe('마지막으로 본 곳: /opt/dvc/disk-audit(지금 설정 /opt/dvc/other 와 다름) · 11-27 13:40 설치 결과에서 봄');
    expect(uninstallTargetText({ dir: '', basis: 'last', at, from: 'ready' }, '/opt/dvc/other', at).text).toMatch(/^마지막으로 본 곳: 기본 경로.*준비 확인에서 봄$/);
    expect(uninstallTargetText({ dir: '/opt/dvc/other', basis: 'settings' }, '/opt/dvc/other').text).toBe('모름 — 설정의 /opt/dvc/other 로 봅니다');
    const none = uninstallTargetText({ dir: null, basis: null }, null);
    expect(none.ok).toBe(false); expect(none.text).toMatch(/제거하지 않습니다/);
    expect(uninstallTargetText(undefined, '').ok).toBe(false); expect(uninstallTargetText(undefined, '').text).not.toMatch(/설정도 읽지 못해/, '응답에 값이 없을 때 까닭을 단정하지 않는다');
    expect(uninstallTargetText({ dir: '/opt/x/y', basis: 'evil' }, '').ok).toBe(false);
  });
  it('건너뛰는 까닭 · 고르기', () => {
    const amb = { state: 'ambig', choices: [{ id: 'a1' }, { id: 'a2' }] };
    const r = { ready: { state: 'notinstalled', dir: null } };
    expect(skipReason(r, amb, '', null)).toMatch(/고르지 않음/); expect(skipReason(r, amb, '', 'a2')).toBe(null); expect(skipReason(r, amb, '', 'zz')).toMatch(/고르지 않음/);
    expect(skipReason({ ready: { state: 'ready', dir: '' } }, { state: 'ok' }, '', null)).toMatch(/이미/);
    expect(skipReason(r, { state: 'noentry' }, '', null)).toMatch(/설치 계정 없음/);
    expect(skipReason(r, { state: 'ok' }, null, null)).toMatch(/설정을 읽지 못함/);
  });
  it('결과 글', () => {
    expect(installResultText(null)).toBe(null);
    expect(installResultText({ code: 'ok', oldRm: 2 }).label).toMatch(/설치함/);
    // 반증 3차 uninstall3-5: 남긴 옛 파일은 판본이 다른 것만이 아니다(심링크 · 지우지 못함) — 까닭을 단정하지 않는다
    expect(installResultText({ code: 'ok', oldKeep: 1 }).sub).toMatch(/옛 파일 1개는 둠\(판본이 다름 · 심링크 · 지우지 못함/);
    expect(installResultText({ code: 'ok', oldKeep: 1 }).sub).not.toMatch(/판본이 달라 둠/);
    expect(installResultText({ code: 'script', fail: 'dir-noexec' }).label).toMatch(/noexec/);
    expect(installResultText({ code: 'sudo-password' }).sub).toMatch(/NOPASSWD/);
    expect(installResultText({ code: 'cred', cred: 'feature' }).label).toMatch(/키에/);
    expect(credText({ state: 'nope' })).toBe(CRED_TEXT.error);
  });
});

describe('화면 소스 규칙', () => {
  it('표는 STable · 고르기는 Select · OTP 와 함께 · 백틱 없는 문구', () => {
    const src = read('./FocusMonAuditInstall.jsx');
    expect(src).toMatch(/<STable/); expect(src).not.toMatch(/<table/); expect(src).not.toMatch(/<select/);
    expect(src).toMatch(/putJson\('\/tools\/focus-mon\/audit\/install-dir', \{ dir: want, otp \}\)/);
    expect(src).toMatch(/postJson\('\/tools\/focus-mon\/audit\/install', \{ ids: todo\.map\(\(x\) => x\.id\), accounts, otp \}\)/);
    const text = src.replace(/`[^`]*`/g, '').replace(/className="[^"]*"/g, '');
    expect(/>[^<]*`[^<]*</.test(text)).toBe(false);
    expect(src).not.toMatch(/uppercase/);
    // 반증 3차 uninstall3-3: 확인 창은 행의 unTarget 으로 그리고(ready.dir 로 '모름 — 설정' 을 만들지 않는다) · 시작 메시지에 서버가 겨눈 디렉터리
    expect(src).toMatch(/uninstallTargetText\(unRow\.unTarget, dir, now\)/);
    expect(src).not.toMatch(/모름 — 설정의 \$\{dirLabel\(dir\)\} 로 봅니다/);
    expect(src).toMatch(/제거를 시작했습니다\(디렉터리 \$\{/);
  });
});
