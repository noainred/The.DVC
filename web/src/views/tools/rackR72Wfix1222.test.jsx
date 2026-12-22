// 랙 실장도 — 2026-12-22 72회차 W 축(화면) R72W-1~3 · R72W-5 의 화면 쪽 회귀. 서버 쪽은 server rackR72Wfix1222.
//   R72W-1(71회차가 만든 것): 공통 iDRAC 계정을 저장하면 엣지로 옮기는 중인 사본에도 '같은 CSV 를 다시 적용해야' 라고 했다 — 다시 적용해도 들어가지 않는다.
//   R72W-2: 키 폴더 충돌 목록에 등록 목록에 없는 서버(옮기는 중)가 그냥 '서버' 로 나왔다.
//   R72W-6: 이름 뒤에 조사를 박아 'edge02 을 뺍니다' 가 됐다 · R72M-2: 저장하지 않은 비밀 · 멈춘 단계가 내부 이름(password · keyRef · idrac-copies)으로 나왔다.
//   R72W-3: 되살리기를 두 서버에 잇달아 누르면 먼저 누른 서버의 잠금이 풀리고, 결과 문구가 어느 서버 것인지 말하지 않은 채 앞 결과를 덮었다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { accountSavedText, busyNames, applyFailText, edgeRemoveAsk, STEP_TEXT } from './bmOnboardText.js';
import { droppedSecretNote, keyLabel } from '../droppedSecretText.js';
import { conflictLabel } from '../sshAccessText.js';

const read = (f) => fs.readFileSync(path.join(import.meta.dirname, f), 'utf8');
const src = read('BmOnboardPanel.jsx');

describe('R72W-1 공통 iDRAC 계정 저장 결과', () => {
  it('옮기는 중인 사본은 따로 말한다 — 다시 적용하라고 하지 않는다', () => {
    const only = accountSavedText({ account: { name: 'idB' }, copiesMoving: 2 }); expect(only.tone).toBe('warn');
    expect(only.text).toBe('저장했습니다 — idB · 엣지로 옮기는 중인 iDRAC 2대의 보관 항목은 옛 비밀번호입니다 — 지금 다시 적용해도 바뀌지 않으니, 중앙으로 되살리면 그 뒤에 같은 CSV 를 다시 적용하세요');
    const all = accountSavedText({ account: { name: 'idB' }, copiesStale: 1, copiesMoving: 2, copiesOwn: 3 }).text; expect(all).toMatch(/iDRAC 1대에 이 계정과 다른.* · 엣지로 옮기는 중인 iDRAC 2대의.* · iDRAC 3대는 이 계정과 따로 바꾼/);
    for (const copiesMoving of [0, null, undefined, 'x', -1]) expect(accountSavedText({ account: { name: 'idB' }, copiesMoving })).toEqual({ tone: 'ok', text: '저장했습니다 — idB' });
  });
});

describe('R72W-2 키 폴더 충돌 목록', () => {
  it('옮기는 중인 서버를 그렇게 적는다 · 화면이 이 함수를 쓴다', () => {
    expect([{ kind: 'server', name: 'mv09', moving: true }, { kind: 'server', name: 'a1' }, { kind: 'account', name: 'lin' }, null].map(conflictLabel)).toEqual(['서버 mv09(엣지로 옮기는 중)', '서버 a1', '공통 계정 lin', '서버 ']);
    expect(read('../SshAccessSettings.jsx')).toMatch(/cf\.slice\(0, 8\)\.map\(\(x\) => conflictLabel\(x\)\)/);
  });
});

describe('R72W-3 되살리기를 잇달아 누를 때', () => {
  it('이름마다 잠근다 — 하나가 끝나도 다른 하나는 잠긴 채 · 앞 집합을 고치지 않는다', () => {
    const a = busyNames(new Set(), 's1', true); const b = busyNames(a, 's2', true); expect([...b]).toEqual(['s1', 's2']); expect([...a]).toEqual(['s1']);
    expect([...busyNames(b, 's1', false)]).toEqual(['s2']); expect([...busyNames(b, 'none', false)]).toEqual(['s1', 's2']); expect([...busyNames(b, 's1', true)]).toEqual(['s1', 's2']);
    expect(src).toMatch(/if \(!busy\.size\) setMsg\(''\);\s*setBusy\(/);   // 앞 되살리기가 도는 동안 누르면 앞 결과를 지우지 않는다
    expect(src).toMatch(/if \(m\) \{ setMsg\(\(p\) => \(p \? `\$\{p\} · \$\{m\}` : m\)\); load\(\); \}/);   // 결과를 잇고 목록을 다시 읽는다
  });
});

describe('R72W-5 시험 공백', () => {
  it('끊긴 적용 — 부분 적용이면 어디까지인지 말한다', () => {
    expect(applyFailText('a.csv', { message: '실패', body: { partial: true, step: 'idrac-copies' } })).toMatch(/^적용하지 못했습니다\(a\.csv\) — .* · 부분 적용\(멈춘 곳: 공통 iDRAC 계정의 사용처 기록\) — 스냅샷으로 되돌릴 수 있습니다$/);
    expect(applyFailText('a.csv', { message: '실패' })).not.toMatch(/부분 적용/); expect(src).toMatch(/msg: applyFailText\(file\.name, e\), tone: 'bad'/);
  });
  it('늦게 온 앞 분석의 결과 · 오류는 버린다', () => {
    const fn = src.slice(src.indexOf('const g = '), src.indexOf('applying.current = true')); expect(fn).toMatch(/await fl\.arrayBuffer\(\)[^]*if \(g !== gen\.current\) return;\s*setFile\(f\);\s*const r = await postJson\([^\n]*\n\s*if \(g !== gen\.current\) return;/); expect(fn).toMatch(/catch \(e\) \{ if \(g === gen\.current\) setAn/);
  });
});

describe('R72W-6 · R72M-2 화면 말', () => {
  const server = (f) => fs.readFileSync(path.join(import.meta.dirname, '../../../../server/src', f), 'utf8');
  it('이름 뒤에 조사를 붙이지 않는다', () => {
    expect(edgeRemoveAsk('edge-a', 'edge02')).toMatch(/^edge-a 배포 목록에서 서버를 뺍니다\(edge02\) — /);
    const files = [src, read('bmOnboardText.js'), read('../SshAccessSettings.jsx'), server('sshaccess/service.js'), server('bmusage/onboard/keyStore.js'), server('pwrotate/edgeOps.js')];
    for (const f of files) expect(f.match(/\$\{[^{}]*(?:name|host|file|agent)\}[’'”]? (?:을|를|이|가|은|는|와|과|으로|로) /g)).toBeNull();
  });
  it('저장하지 않은 비밀은 화면 이름으로 — 서버가 보내는 칸마다 이름이 있다', () => {
    expect(accountSavedText({ account: { name: 'co' }, droppedSecrets: ['keyRef', 'password'] })).toEqual({ tone: 'warn', text: '저장했습니다 — co (법인 · 계정명이 바뀌어 잇지 않았습니다: SSH 키 지정 · 비밀번호 — 다시 입력하세요)' });
    expect(droppedSecretNote({ droppedSecrets: ['keyRef', 'credRef', 'opPassword'] })).toMatch(/저장된 SSH 키 지정·공통 계정 지정·변경용 비밀번호을\(를\) 폐기했습니다/);
    const all = ['bmstor/registry.js', 'bmusage/onboard/keyStore.js', 'storage/registry.js', 'idrac/scanRanges.js', 'cvp/registry.js', 'agent/deployRegistry.js'].map(server).join('\n');
    const keys = new Set([...all.matchAll(/(?:droppedSecrets|dropped)\.push\('(\w+)'\)/g)].map((m) => m[1])); for (const m of all.matchAll(/for \(const f of \[('keyRef', 'credRef')\]\)|SECRET_KEYS = \[([^\]]+)\]/g)) for (const k of (m[1] || m[2]).matchAll(/'(\w+)'/g)) keys.add(k[1]);
    expect([...keys].sort()).toEqual(['centralToken', 'collectorToken', 'credRef', 'iloPassword', 'keyRef', 'opPassword', 'password', 'privateKey', 'token']); for (const k of keys) expect(keyLabel(k)).toMatch(/[가-힣]/);
  });
  it('멈춘 단계도 화면 이름으로 — 서버의 fail 이 보내는 값 전부', () => {
    const steps = [...new Set([...server('bmusage/onboard/onboardRun.js').matchAll(/fail\('([\w-]+)'/g)].map((m) => m[1]))].sort(); expect(steps.length).toBeGreaterThan(5); expect(Object.keys(STEP_TEXT).sort()).toEqual(steps);
    expect(applyFailText('a.csv', { body: { reason: 'x', partial: true, step: 'os' } })).toBe('적용하지 못했습니다(a.csv) — x · 부분 적용(멈춘 곳: OS 등록) — 스냅샷으로 되돌릴 수 있습니다'); expect(applyFailText('a.csv', { body: { reason: 'x', partial: true } })).toMatch(/멈춘 곳: 모름/);
  });
});
