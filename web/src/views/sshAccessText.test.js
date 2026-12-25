import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  shortFp, dateTime, ageDays, featuresText, legacyPickText, folderTree, keysInFolder, inboxInFolder, sortedCheck, suggestKeyName,
  LEVEL_TEXT, LEVEL_TONE, KEY_MODE_TEXT, ISSUE_TEXT, serverStatus, auditTime, doneTone, keyRestoredText,
} from './sshAccessText.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const view = {
  corps: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }],
  servers: [{ id: 's1', name: 'bm-a1', vcenterId: 'vcA' }, { id: 's2', name: 'bm-a2', vcenterId: 'vcA' }, { id: 's3', name: 'pl-1', vcenterId: 'vcB' }],
  keys: [
    { id: 'k1', name: 'kr-common', folderCorp: 'vcA', folderServer: '', features: ['bm-usage'] },
    { id: 'k2', name: 'a1-only', folderCorp: 'vcA', folderServer: 'bm-a1', features: [] },
    { id: 'k3', name: 'legacy', folderCorp: '', folderServer: '', features: null },
    { id: 'k4', name: 'gone-srv', folderCorp: 'vcB', folderServer: 'old-box', features: ['disk-audit'] },
  ],
  inbox: { items: [{ id: 'i1', corp: 'vcA', server: '', relPath: 'vcA/common/x' }, { id: 'i2', corp: 'vcA', server: 'bm-a1', relPath: 'vcA/servers/bm-a1/y' }] },
};

describe('SSH 공용 접속 — 표시 도우미', () => {
  it('지문 줄임 · 시각 · 나이 — 없으면 ‘—’ · null(0 으로 지어내지 않는다)', () => {
    expect(shortFp('SHA256:abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG')).toBe('SHA256:abcdefghijkl…DEFG');
    expect(shortFp('')).toBe('—');
    expect(dateTime(0)).toBe('—'); expect(dateTime(null)).toBe('—');
    expect(ageDays(null)).toBe(null);
    expect(ageDays(Date.now() - 3 * 86_400_000)).toBe(3);
  });
  it('허용 기능 — null 은 모든 기능(예전 방식) · [] 는 없음 · id 는 목록 이름으로', () => {
    expect(featuresText(null)).toBe('모든 기능(예전 방식)');
    // v3.30: 서버가 ‘직접 켜야’ 로 표시한 기능은 예전 방식에서 빠진다고 밝힌다(서버 명령 실행)
    const cat = [{ id: 'bm-usage', label: '베어메탈 사용률' }, { id: 'server-cmd', label: '서버 명령 실행', explicit: true }];
    expect(featuresText(null, cat)).toBe('모든 기능(예전 방식 — 서버 명령 실행 제외)');
    expect(legacyPickText(cat)).toBe('제한 없음(예전 방식 — 서버 명령 실행 제외)');
    expect(legacyPickText([])).toBe('제한 없음(예전 방식 — 모든 기능)');
    expect(featuresText([])).toBe('없음');
    expect(featuresText(['bm-usage', 'x'], [{ id: 'bm-usage', label: '베어메탈 사용률' }])).toBe('베어메탈 사용률 · x');
  });
  it('폴더 트리 — 법인마다 공통 · 서버별(등록 서버 + 키가 있는 폴더 — 서버가 지워져도 키가 숨지 않는다) · 미분류', () => {
    const tree = folderTree(view);
    const ids = tree.map((n) => n.id);
    expect(ids).toContain('server:vcA:bm-a1'); expect(ids).toContain('server:vcA:bm-a2');
    expect(ids).toContain('server:vcB:old-box');
    expect(tree.at(-1)).toMatchObject({ id: 'none', count: 1 });
    expect(tree.find((n) => n.id === 'corp:vcA').count).toBe(2);
    expect(keysInFolder(view, tree.find((n) => n.id === 'common:vcA')).map((k) => k.id)).toEqual(['k1']);
    expect(keysInFolder(view, tree.find((n) => n.id === 'server:vcA:bm-a1')).map((k) => k.id)).toEqual(['k2']);
    expect(keysInFolder(view, tree.find((n) => n.id === 'none')).map((k) => k.id)).toEqual(['k3']);
    expect(inboxInFolder(view, tree.find((n) => n.id === 'common:vcA')).map((x) => x.id)).toEqual(['i1']);
    expect(inboxInFolder(view, tree.find((n) => n.id === 'server:vcA:bm-a1')).map((x) => x.id)).toEqual(['i2']);
    expect(folderTree({}).map((n) => n.id)).toEqual(['none']);
  });
  it('키 점검 정렬 — 위험 → 확인 → 모름 → 정상 · 글자 · 톤(모름은 회색)', () => {
    expect(sortedCheck([{ level: 'ok' }, { level: 'bad' }, { level: 'unknown' }, { level: 'warn' }]).map((i) => i.level)).toEqual(['bad', 'warn', 'unknown', 'ok']);
    expect(LEVEL_TONE.unknown).toBe('muted'); expect(LEVEL_TEXT.bad).toBe('위험');
    expect(KEY_MODE_TEXT.pinned).toBe('이름 고정'); expect(ISSUE_TEXT['key-folder']).toBeTruthy();
  });
  it('받은 키 기본 이름 — 서버 이름 규칙 글자만', () => {
    expect(suggestKeyName({ corp: 'vcA', server: 'bm a1', file: 'id ed25519' })).toBe('vcA-bm-a1-id-ed25519');
    expect(suggestKeyName({})).toBe('common-key');
  });
});

describe('SSH 공용 접속 — 서버 상태 칸(접속을 막는 사유 먼저)', () => {
  const base = { keyMode: 'pinned', keyId: 'k1', keyFeatures: ['bm-usage'] };
  it('계정 없음 · 키 없음 · 사용 중지 · 바꿔치기 · 폴더 · 퇴역 · 비밀번호 · 수집 기능 미허용 · 정상', () => {
    expect(serverStatus({ ...base, accountMissing: true }).label).toBe('공통 계정 없음');
    expect(serverStatus({ ...base, keyMissing: true }).tone).toBe('bad');
    expect(serverStatus(base, { stop: true }).label).toBe('키 사용 중지');
    expect(serverStatus({ keyMode: 'password' }, { stop: true }).label).toBe('비밀번호');
    expect(serverStatus({ keyMode: 'password', vaultIssue: 'vault-unreadable' })).toMatchObject({ label: '비밀번호를 못 읽음', tone: 'bad' });
    expect(serverStatus(base, { tampered: ['k1'] }).tone).toBe('bad');
    expect(serverStatus({ ...base, placementIssue: 'key-folder' }).tone).toBe('bad');
    expect(serverStatus({ ...base, keyStatus: 'retired' }).label).toBe('퇴역 키');
    expect(serverStatus({ ...base, keyFeatures: ['disk-audit'] }).label).toBe('수집 기능 미허용');
    expect(serverStatus({ ...base, keyFeatures: [] }).tone).toBe('warn');
    expect(serverStatus({ ...base, keyFeatures: null })).toEqual({ label: '키', tone: 'ok' });
    expect(serverStatus(base)).toEqual({ label: '키', tone: 'ok' });
  });
  it('붙지 못하는 서버를 ‘비밀번호’ 라고만 하지 않는다 — 서버 판정(access)', () => {
    const pw = (code, x = {}) => serverStatus({ keyMode: 'password', source: 'base', access: { code, source: 'base', who: 'mon', name: '' }, ...x });
    expect(pw('account-stopped')).toMatchObject({ label: '정지', tone: 'bad' }); expect(pw('')).toEqual({ label: '비밀번호', tone: 'warn' }); expect(pw('account-feature').label).toBe('비밀번호'); expect(pw('account-stopped', { agent: 'e1' }).label).toBe('비밀번호');
    expect(serverStatus({ keyMode: 'none', source: 'none', access: { code: 'inherit-pending', source: 'none' } }).label).toBe('승인 대기'); expect(serverStatus({ keyMode: 'none', source: 'none', access: { code: 'not-configured', source: 'none' } }).label).toBe('인증 수단 없음');
  });
  it('감사 시각 — ISO(UTC) 를 ms 로 · 못 읽으면 0', () => {
    expect(auditTime('2026-11-14T08:27:00.000Z')).toBe(Date.UTC(2026, 10, 14, 8, 27));
    expect(auditTime('')).toBe(0);
  });
});

describe('SSH 공용 접속 화면 — 규약', () => {
  const src = fs.readFileSync(path.join(HERE, 'SshAccessSettings.jsx'), 'utf8');
  it('표는 STable · 원시 table 없음 · 백틱 강조 · 대문자 변환 없음', () => {
    expect(src).not.toMatch(/<table[\s>]/);
    expect((src.match(/<STable /g) || []).length).toBeGreaterThanOrEqual(6);
    expect(src).not.toMatch(/textTransform|text-transform/);
    const css = fs.readFileSync(path.join(HERE, 'sshAccess.css'), 'utf8');
    expect(css).not.toMatch(/text-transform\s*:\s*uppercase/);
    for (const m of src.matchAll(/BoldText text=\{'([^']*)'\}/g)) expect(m[1]).not.toMatch(/`/);
  });
  it('쓰기 응답은 전부 must() — postJson 409 · putJson/delJson 400 · 409 를 성공으로 그리지 않는다', () => {
    const calls = [...src.matchAll(/await (postJson|putJson|delJson)\(/g)].length;
    const wrapped = [...src.matchAll(/must\(await (postJson|putJson|delJson)\(/g)].length;
    expect(calls).toBe(wrapped);
    expect([...src.matchAll(/run\(\(\) => (postJson|putJson|delJson)\(/g)].length).toBeGreaterThan(0);
    expect(src).toMatch(/const r = must\(await fn\(\)\)/);
  });
  it('기능 고르기는 렌더 밖 컴포넌트 · 예전 키는 ‘제한 없음’ 을 보존 · 0개는 저장 단추를 막는다', () => {
    // v3.24: 두 화면(SshAccessSettings · ServerAccessHier)이 함께 쓰려고 sshAccessParts.jsx 로 옮겼다 — 여전히 모듈 최상위(렌더 밖) 컴포넌트다.
    const parts = fs.readFileSync(path.join(HERE, 'sshAccessParts.jsx'), 'utf8');
    expect(parts).toMatch(/^export function FeaturePicker\(/m);
    expect(src).toMatch(/import \{[^}]*FeaturePicker[^}]*\} from '\.\/sshAccessParts\.jsx'/);
    expect(src).not.toMatch(/^\s+(?:const|function) FeaturePicker\b/m);
    expect(src).toMatch(/features: k\.features == null \? null : \[\.\.\.k\.features\]/);
    expect(src).toMatch(/allowAll=\{edit\.key\.features == null\}/);
    expect((src.match(/!featuresChosen\(/g) || []).length).toBeGreaterThanOrEqual(6);
  });
  it('비밀은 보내기만 — 응답에서 개인키 · passphrase 를 그리지 않는다 · 1회 비밀번호는 보낸 뒤 비운다', () => {
    expect(src).not.toMatch(/resp\.privateKey|k\.privateKey|it\.privateKey|c\.privateKey/);
    expect(src).toMatch(/setOnce\(''\)/);
  });
  it('설정 메뉴에 등록 — 보안 묶음 · 키 ssh-access', () => {
    const st = fs.readFileSync(path.join(HERE, 'Settings.jsx'), 'utf8');
    // v3.24(서버 접속 D7 — 사용자 결정 ‘기본값’): 이름만 ‘서버 접속(SSH · Windows)’ 으로 — 설정 키 ssh-access · 묶음은 그대로.
    expect(st).toMatch(/\{ k: 'ssh-access', label: '서버 접속\(SSH · Windows\)', C: SshAccessSettings, group: 'security'/);
  });
  it('풀지 못하던 키를 다시 등록하면 — 새로 만든 것이 아니라 되살린 것이고, 입력한 이름 · 폴더는 쓰지 않았다고 말한다(두 등록 화면 모두)', () => {
    expect(keyRestoredText({ name: 'k-old' })).toMatch(/‘k-old’ 으로 이미 있어.*개인키만 다시 채웠습니다.*전에 정한 그대로/); expect(keyRestoredText(null)).toMatch(/이름 없음/);
    expect([doneTone(keyRestoredText({ name: 'k', status: 'active' })), doneTone(keyRestoredText({ name: 'k', status: 'retired' })), doneTone('등록했습니다')]).toEqual(['ok', 'warn', 'ok']);
    expect(keyRestoredText({ name: 'k-old', status: 'active' })).not.toMatch(/퇴역/); expect(keyRestoredText({ name: 'k-old', status: 'retired' })).toMatch(/전에 정한 그대로입니다\. ⚠ 이 키는 퇴역한 키라 접속에 쓰지 않습니다/);
    for (const f of ['SshAccessSettings.jsx', 'tools/BmOnboardPanel.jsx']) { const src = fs.readFileSync(path.join(HERE, f), 'utf8'); expect(src).toMatch(/restored \? keyRestoredText\(/); expect(src).toMatch(/doneTone\(text\)/); }   // 할 일(⚠)이 있는 결과를 초록으로 두지 않는다
  });
  it('공통 계정 표 — 기본 키가 있는 계정도 비밀번호를 풀지 못하면 그렇게 보인다(‘저장하지 않음’ 이 아니다)', () => {
    expect(fs.readFileSync(path.join(HERE, 'ServerAccessHier.jsx'), 'utf8')).toMatch(/\{a\.passwordLost && <div[^>]*>비밀번호를 풀지 못함<\/div>\}\s*\{!a\.passwordLost && \(a\.hasPassword/);
  });
});
