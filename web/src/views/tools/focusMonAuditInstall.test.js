// v3.17.0 디스크 점검 프로그램 자동 설치 · 설치 디렉터리 — 화면 판정(순수) · 소스 규칙(시안 ⑱ · 사용자 "자동으로 설치하는 기능 추가" · "설치 디렉터리를 사전에 사용자가 지정").
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { dirIssue, pathsPreview, dirLabel, installRowState, installAtText, skipReason, installResultText, credText, CRED_TEXT, uninstallTargetText, UNINSTALL_BASIS_TEXT, uninstallRowState, uninstallTargetDrift, oldKeepWhyText, uninstallResultText, movesText, PLACE_HOW_TEXT, KEPT_TEXT, KEPT_MAYBE_TEXT, KEPT_WAIT_TEXT } from './focusMonAuditInstallText.js';
import { unprepResultText } from './focusMonPrepText.js';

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
    const half = installRowState({ ready: { state: 'notinstalled', dir: '/opt/dvc/disk-audit', dirBy: 'ready' } }, ok, '/opt/dvc/other');
    expect(half.old).toBe(false); expect(half.left).toBe('/opt/dvc/disk-audit'); expect(half.act).toBe('새로 설치'); expect(half.can).toBe(true);
    const ht = installAtText(half);
    expect(ht.title).toMatch(/남은 파일 위치: \/opt\/dvc\/disk-audit\(/); expect(ht.title).toMatch(/제거하거나 다시 설치하면/); expect(ht.title).not.toMatch(/그대로 동작/);
    expect(ht.path).toBe('남은 파일: /opt/dvc/disk-audit');
    // 같은 곳이어도 '설치 안 됨' 이면 남은 파일 위치(설치됨으로 보이지 않게)
    expect(installRowState({ ready: { state: 'notinstalled', dir: '', dirBy: 'ready' } }, ok, '').left).toBe('');
    // 설치 안 됨이 아닌 옛 디렉터리는 예전 그대로(그대로 동작)
    const o = installRowState({ ready: { state: 'ready', dir: '' } }, ok, '/opt/dvc/disk-audit');
    expect(o.old).toBe(true); expect(o.left).toBe(null); expect(installAtText(o).title).toMatch(/그대로 동작합니다/);
    expect(installAtText(installRowState({ ready: { state: 'notinstalled', dir: null } }, ok, '')).path).toBe('설치된 곳 모름');
  });
  it('반증 4차 uninstall4-1 — 설치 결과로만 안 위치(설치 뒤 확인 못 함) + 설치 전의 설치 안 됨은 남은 파일이 아니다 · 근거 없는 옛 기록은 단정하지 않는다', () => {
    // 재현: 설치 안 됨을 본 서버에 설치 → 설치함 · 확인 못 함(check · 준비 줄 없음) → 위치는 설치 결과(dirBy install) · state 는 앞 확인의 notinstalled
    const chk = installRowState({ ready: { state: 'notinstalled', dir: '/opt/dvc/disk-audit', dirBy: 'install' } }, ok, '/opt/dvc/disk-audit');
    expect(chk.left).toBe(null, '수정 전: left 로 보고 남은 파일이라 단정했다'); expect(chk.old).toBe(false); expect(chk.moves).toBe(false);
    expect(chk.state).toBe(null, '설치 전 상태는 판단에 쓰지 않는다'); expect(chk.act).toBe('다시 설치'); expect(chk.can).toBe(true);
    const ct = installAtText(chk);
    expect(ct.path).toBe('/opt/dvc/disk-audit'); expect(ct.title).not.toMatch(/하나만|남은 파일/); expect(ct.title).toMatch(/설치 결과로 안 위치 — 설치 뒤 준비 확인을 하지 못했습니다/);
    // 설정이 그 뒤 바뀌었으면 옛 디렉터리로 옮기는 줄(설치 결과로 안 곳이라 동작한다고 말하지 않는다)
    const chk2 = installRowState({ ready: { state: 'notinstalled', dir: '/opt/dvc/disk-audit', dirBy: 'install' } }, ok, '/opt/dvc/other');
    expect([chk2.old, chk2.moves, chk2.act]).toEqual([true, true, '새 디렉터리로 옮김']);
    expect(installAtText(chk2).title).toMatch(/^지금 설정과 다른 디렉터리 — 설치 결과로 안 위치/); expect(installAtText(chk2).title).not.toMatch(/그대로 동작/);
    // 설치 결과로 안 위치의 준비됨(설치 전 다른 곳에서 본 것)은 '이미 준비됨' 으로 닫지 않는다
    expect(installRowState({ ready: { state: 'ready', dir: '', dirBy: 'install' } }, ok, '').settled).toBe(false);
    expect(installRowState({ ready: { state: 'ready', dir: '', dirBy: 'ready' } }, ok, '').settled).toBe(true);
    // 근거 칸이 없는 옛 기록(v3.80.x 까지 — 설치 안 됨 + 위치는 설치 결과 경로로만 생겼다): 남은 파일이라 단정하지 않는다
    const legacy = installRowState({ ready: { state: 'notinstalled', dir: '/opt/dvc/disk-audit' } }, ok, '/opt/dvc/other');
    expect([legacy.left, legacy.old, legacy.moves]).toEqual([null, false, true]);
    expect(installAtText(legacy).title).toMatch(/같은 확인에서 본 것인지 모릅니다/); expect(installAtText(legacy).title).not.toMatch(/하나만/);
    // 제거 단추 안내도 설치 전의 '설치 안 됨' 을 쓰지 않는다
    expect(uninstallRowState({ ready: { state: 'notinstalled', dir: '/opt/dvc/disk-audit', dirBy: 'install' } }, ok).gone).toBe(false);
    expect(uninstallRowState({ ready: { state: 'notinstalled', dir: null } }, ok).gone).toBe(true);
  });
  it('반증 4차 uninstall4-3 — 그대로 동작합니다는 그 위치에서 준비됨을 본 줄만 · 다른 준비 안 됨 · 확인한 적 없음은 동작한다고 말하지 않는다', () => {
    for (const st of ['nosudo', 'version', 'owner', 'unreadable', 'nopy', 'pyold', 'bad-output']) {
      const o = installRowState({ ready: { state: st, dir: '/opt/dvc/disk-audit', dirBy: 'ready' } }, ok, '/opt/dvc/other');
      expect(o.old).toBe(true);
      const tt = installAtText(o).title;
      expect(tt).not.toMatch(/그대로 동작/, `수정 전: ${st} 에도 그대로 동작합니다`); expect(tt).toMatch(/준비 안 됨이라 포탈이 점검을 돌리지 않습니다/); expect(tt).toMatch(/새 디렉터리로 옮깁니다/);
    }
    const never = installRowState({ ready: { state: null, dir: '/opt/dvc/disk-audit' } }, ok, '/opt/dvc/other');
    expect(installAtText(never).title).toMatch(/준비 상태를 확인한 적 없음/); expect(installAtText(never).title).not.toMatch(/그대로 동작/);
    expect(installAtText(installRowState({ ready: { state: 'ready', dir: '/opt/dvc/disk-audit', dirBy: 'ready' } }, ok, '/opt/dvc/other')).title).toBe('지금 설정과 다른 디렉터리 — 그대로 동작합니다(다시 설치하면 옮깁니다)');
    expect(installAtText(installRowState({ ready: { state: 'nosudo', dir: '/opt/dvc/other', dirBy: 'ready' } }, ok, '/opt/dvc/other')).title).toBe('', '지금 디렉터리의 준비 안 됨은 상태 칸이 말한다');
  });
  it('반증 3차 uninstall3-3 — 제거 확인 창의 지울 곳은 서버가 행에 실은 값 그대로(근거와 함께)', () => {
    expect(Object.keys(UNINSTALL_BASIS_TEXT).sort()).toEqual(['here', 'last', 'settings', 'stop']);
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
  it('통합 반증 2차 · 3차 — 설치하다 멈춘 곳(근거마다 따로 — 단정하지 않는다) · 다른 곳(조건을 붙여) · 모름 ↔ 위치 바뀜 · 결과를 못 받은 까닭 · 까닭 모름', () => {
    const at = new Date(2026, 11, 5, 8, 40).getTime();
    const TAIL = ' — 남은 것이 있으면 포탈이 놓은 그대로인 것만 지웁니다(없으면 ‘원래 없음’ 으로 끝납니다)';
    const st = uninstallTargetText({ dir: '/opt/dvc/a', basis: 'stop', at, how: 'files', from: null, others: [] }, '/opt/dvc/b', at);
    expect(st.ok).toBe(true);
    expect(st.text).toBe(`설치하다 멈춘 곳: /opt/dvc/a(지금 설정 /opt/dvc/b 와 다름) · 12-05 08:40 설치가 파일을 놓다 멈춤${TAIL}`);
    expect(st.text).not.toMatch(/설치 결과에서 봄/, '수정 전(new 5): 실패한 설치를 \'설치 결과에서 봄\' 이라 단정했다');
    expect(st.text).not.toMatch(/포탈 파일이 남았을 수 있습니다/, '통합 반증 3차 new 7: 디렉터리만 만든 곳 · 결과 없는 곳에도 같은 단정을 붙였다');
    // 근거마다 글(new 7) — 디렉터리만 · 끊김 · 결과 없음 · 모르는 근거는 까닭 모름
    for (const [how, re] of [['dir', /설치가 디렉터리를 만들다 멈춤\(파일은 놓기 전/], ['cut', /설치 도중 연결이 끊기거나 시한에 걸림/], ['lost', /설치 결과를 받지 못함/], ['seen', /설치하다 멈춤\(까닭 모름\)/], [undefined, /설치하다 멈춤\(까닭 모름\)/], ['zz', /설치하다 멈춤\(까닭 모름\)/]]) {
      expect(uninstallTargetText({ dir: '/opt/dvc/a', basis: 'stop', at, how }, '/opt/dvc/a', at).text).toMatch(re);
    }
    expect(uninstallTargetText({ dir: '/opt/dvc/a', basis: 'stop', at, how: 'lost' }, '/opt/dvc/a', at).text).toBe(`설치하다 멈춘 곳: /opt/dvc/a · 12-05 08:40 설치 결과를 받지 못함${TAIL}`);
    // 다른 곳 — 조건을 붙인다(이 제거가 이곳을 비울 때만 다음 제거가 남은 곳을 본다 · new 6 · 12) · 목록에 없는 준비 상태의 위치 · 셋을 넘으면 '외 N곳'
    const COND = ' — 이 제거가 이곳을 비우면(두 파일 없음 · 지우지 못한 것 없음) 다음 제거가 남은 곳을 봅니다';
    expect(uninstallTargetText({ dir: '/opt/dvc/b', basis: 'here', how: 'seen', from: 'install', others: [{ dir: '/opt/dvc/a', how: 'files' }] }, '/opt/dvc/b').text)
      .toBe(`설치된 곳: /opt/dvc/b · 다른 곳에도 남았을 수 있습니다: /opt/dvc/a(설치가 파일을 놓다 멈춤)${COND}`);
    const many = uninstallTargetText({ dir: '/opt/dvc/b', basis: 'stop', at, how: 'cut', others: [{ dir: '/opt/dvc/a', how: 'lost' }, { dir: '/opt/dvc/c', how: null }, { dir: '/opt/dvc/d', how: 'seen' }, { dir: '/opt/dvc/e', how: 'dir' }, { dir: 7 }] }, '/opt/dvc/b', at).text;
    expect(many).toMatch(/다른 곳에도 남았을 수 있습니다: \/opt\/dvc\/a\(설치 결과를 받지 못함\) · \/opt\/dvc\/c\(준비 상태의 위치\) · \/opt\/dvc\/d\(포탈 파일을 본 곳\) 외 1곳 — 이 제거가 이곳을 비우면/);
    expect(many).not.toMatch(/끝난 뒤 다시 제거하면 그곳을 봅니다/, '수정 전(new 6): 조건 없이 단정했다');
    expect(uninstallTargetText({ dir: '/opt/dvc/b', basis: 'here', others: [] }, '/opt/dvc/b').text).toBe('설치된 곳: /opt/dvc/b');
    // 근거 낱말 ↔ 글 1:1(서버 places.PLACE_HOW 와의 대조는 서버 시험 ⑨-2c)
    expect(Object.keys(PLACE_HOW_TEXT)).toEqual(['seen', 'files', 'dir', 'cut', 'lost']);
    // 연 때 모름 → 다시 읽어 위치가 생김도 바뀜(integ-1 잔여 — 예전엔 비교하지 않아 '제거하지 않습니다' 글이 남은 채 잠겼다)
    expect(uninstallTargetDrift({ dir: null, basis: null }, { dir: '/opt/dvc/a', basis: 'settings' })).toMatch(/지금은 \/opt\/dvc\/a/);
    expect(uninstallTargetDrift({ dir: null, basis: null }, { dir: null, basis: null })).toBe(null);
    expect(uninstallTargetDrift(undefined, { dir: '/opt/dvc/a' })).toBe(null);
    // 결과를 못 받은 까닭 — 제거는 '설치의' 라 하지 않는다 · 되돌리기도 까닭을 보인다(new 1)
    const ul = uninstallResultText({ code: 'lost', why: 'restart' });
    expect(ul.sub).toMatch(/포탈이 다시 시작돼 진행 중이던 작업의 결과를 받지 못했습니다/); expect(ul.sub).not.toMatch(/설치의 결과/);
    expect(unprepResultText({ code: 'lost', why: 'restart' }).sub).toMatch(/포탈이 다시 시작돼 진행 중이던 작업의 결과를 받지 못했습니다/);
    expect(unprepResultText({ code: 'lost', why: 'undelivered' }).sub).toMatch(/엣지가 작업을 받아 가지 않았습니다/);
    // 까닭 수(new 6) — 객체가 왔는데 아는 까닭이 모두 0 이면 '까닭 모름' · 옛 노드(null)는 묶음 글
    expect(oldKeepWhyText({ changed: 0, link: 0, rmfail: 0 }, 2)).toBe('까닭 모름 2개');
    expect(oldKeepWhyText(null, 2)).toBe('판본이 다름 · 심링크 · 지우지 못함 가운데');
    expect(oldKeepWhyText({ changed: 0, link: 0, rmfail: 1 }, 2)).toBe('지우지 못함 1개 · 까닭 모름 1개');
    expect(oldKeepWhyText({ changed: 3, link: 0, rmfail: 0 }, 2)).toBe('판본이 다름 · 심링크 · 지우지 못함 가운데', '합이 총수보다 크면 단정하지 않는다');
  });
  it('통합 반증 3차 new 8 — 옛 위치 정리 안내는 서버 행의 oldDirs 를 그대로(의심 곳만 다른 서버도 알린다) · 옛 응답(칸 없음)은 위치 비교', () => {
    const ok = { state: 'ok' };
    const r = { ready: { state: 'ready', dir: '/opt/dvc/b', dirBy: 'ready' }, oldDirs: ['/opt/dvc/a'] };
    const s = installRowState(r, ok, '/opt/dvc/b');
    expect(s.moves).toBe(true, '수정 전: 지금 위치 = 설정이면 의심 곳 a 를 정리하는데도 말이 없었다');
    expect(movesText(r)).toBe('옛 위치 /opt/dvc/a 의 파일은 포탈 판본과 같을 때만 지웁니다');
    expect(movesText({ oldDirs: ['', '/opt/dvc/a', 3] })).toBe(`옛 위치 ${dirLabel('')} · /opt/dvc/a 의 파일은 포탈 판본과 같을 때만 지웁니다`);
    expect(installRowState({ ...r, oldDirs: [] }, ok, '/opt/dvc/b').moves).toBe(false);
    expect(installRowState(r, ok, null).moves).toBe(false, '설정을 못 읽으면 설치하지 않는다');
    expect(movesText({})).toBe('옛 파일은 포탈 판본과 같을 때만 지웁니다');
    // 옛 응답(oldDirs 칸 없음) — 예전처럼 지금 위치 ≠ 설정
    expect(installRowState({ ready: { state: 'ready', dir: '/opt/dvc/a', dirBy: 'ready' } }, ok, '/opt/dvc/b').moves).toBe(true);
    expect(installRowState({ ready: { state: 'ready', dir: '/opt/dvc/b', dirBy: 'ready' } }, ok, '/opt/dvc/b').moves).toBe(false);
  });
  it('통합 반증 4차 N8 — 지금 디렉터리에 준비됐어도 정리할 옛 위치(의심 곳 포함)가 있으면 다시 설치를 연다(할 일: 옛 위치 정리) · 없으면 닫는다', () => {
    const ok = { state: 'ok' };
    const r = { ready: { state: 'ready', dir: '/opt/dvc/b', dirBy: 'ready' }, oldDirs: ['/opt/dvc/a'] };
    const s = installRowState(r, ok, '/opt/dvc/b');
    // 수정 전: settled true(막힘) — 의심 곳 a 를 정리할 길이 동작 중인 설치를 먼저 지우는 제거뿐이었다
    expect([s.settled, s.can, s.act]).toEqual([false, true, '옛 위치 정리(다시 설치)']);
    expect(skipReason(r, ok, '/opt/dvc/b', null)).toBe(null);
    const none = installRowState({ ...r, oldDirs: [] }, ok, '/opt/dvc/b');
    expect([none.settled, none.can, none.act]).toEqual([true, false, '다시 설치']);
    expect(skipReason({ ...r, oldDirs: [] }, ok, '/opt/dvc/b', null)).toMatch(/이미/);
    // 다른 '준비 안 됨' 은 그 할 일 그대로(옛 위치가 있어도) · 작업 중이면 닫는다
    expect(installRowState({ ...r, ready: { ...r.ready, state: 'nosudo' } }, ok, '/opt/dvc/b').act).toBe('sudoers 한 줄 다시');
    expect(installRowState({ ...r, job: { mode: 'install' } }, ok, '/opt/dvc/b').can).toBe(false);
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
    expect(src).toMatch(/uninstallTargetText\(unPick\.target, dir, now\)/);   // 통합 반증 integ-1: 창을 연 때 본 값
    expect(src).not.toMatch(/모름 — 설정의 \$\{dirLabel\(dir\)\} 로 봅니다/);
    expect(src).toMatch(/제거를 시작했습니다\(디렉터리 \$\{/);
  });
});

describe('통합 반증 5차 — 남김 표지 · 디렉터리 근거 글', () => {
  const at = new Date(2026, 10, 27, 13, 40).getTime();
  it('W3 디렉터리를 만들다 멈춤 — 지정 디렉터리는 설치 표지가 남는다(빈 폴더만이라 단정하지 않는다)', () => {
    expect(PLACE_HOW_TEXT.dir).toBe('설치가 디렉터리를 만들다 멈춤(파일은 놓기 전 — 빈 폴더(지정 디렉터리면 설치 표지 파일 하나)만 남았을 수 있음)');
  });
  it('new-1 남김 표지 — 겨눈 곳 · 다른 곳 모두 글로 알린다(표지는 참일 때만)', () => {
    const t = { dir: '/opt/dvc/a', basis: 'stop', at, how: 'files', from: null, kept: true, others: [{ dir: '/opt/dvc/c', how: 'files', kept: true }, { dir: '/opt/dvc/d', how: 'cut' }] };
    const r = uninstallTargetText(t, '/opt/dvc/b', at);
    expect(r.ok).toBe(true);
    expect(r.text).toContain(` · ${KEPT_TEXT}`);
    expect(r.text).toContain('/opt/dvc/c(설치가 파일을 놓다 멈춤 · 포탈 판과 다른 파일 남김)');
    expect(r.text).toContain('/opt/dvc/d(설치 도중 연결이 끊기거나 시한에 걸림(어디까지 했는지 모름))');
    const plain = uninstallTargetText({ ...t, kept: 'yes', others: [{ dir: '/opt/dvc/c', how: 'files', kept: 1 }] }, '/opt/dvc/b', at);
    expect(plain.text).not.toContain(KEPT_TEXT);
    expect(plain.text).not.toContain('포탈 판과 다른 파일 남김');
  });
});

describe('통합 반증 6차 — 남김 표지: 다시 보기 단추 · 남겼을 수 있음 · 설치된 곳이 표지 곳', () => {
  const ok = { state: 'ok', acct: 'ops' };
  const B = '/opt/dvc/b'; const A = '/opt/dvc/a'; const C = '/opt/dvc/c';
  const ready = (o = {}) => ({ id: 'fm-x', ready: { state: 'ready', dir: B, dirBy: 'ready' }, job: null, oldDirs: [], cleanDirs: [], keptDirs: [], ...o });
  it('new6-2 준비됨 + 다시 설치가 닿는 표지 곳 → 그 행에만 다시 보기(can · 모두 고르기에는 없음) · 직접 고르면 건너뛰지 않음', () => {
    const r = ready({ cleanDirs: [A], keptDirs: [{ dir: A, kept: true }] });
    const s = installRowState(r, ok, B);
    expect([s.settled, s.can, s.recheck, s.canRecheck, s.moves, s.cleans, s.act]).toEqual([true, false, true, true, false, true, '남김 곳 다시 보기(다시 설치)']);
    expect(skipReason(r, ok, B, null)).toBe(null);
    expect(skipReason(r, { state: 'none' }, B, null)).not.toBe(null);
    expect(skipReason({ ...r, job: { runId: 'x' } }, ok, B, null)).toBe('이미 작업이 진행 중');
    expect(installRowState({ ...r, job: { runId: 'x' } }, ok, B).canRecheck).toBe(false);
    expect(installRowState(r, ok, null).canRecheck).toBe(false);
    // 표지 곳이 정리 대상에 닿지 않으면(상한 밖 · 옛 응답) 다시 보기도 없다 — 이미 준비됨
    const far = ready({ cleanDirs: ['/opt/dvc/x'], keptDirs: [{ dir: A, kept: true }] });
    expect(installRowState(far, ok, B).recheck).toBe(false);
    expect(skipReason(far, ok, B, null)).toBe('이미 지금 디렉터리에 준비됨');
    const oldResp = { id: 'fm-x', ready: { state: 'ready', dir: B, dirBy: 'ready' }, job: null, oldDirs: [], keptDirs: [{ dir: A, kept: true }] };
    expect(installRowState(oldResp, ok, B).recheck).toBe(false);
    // 표지 없음 · 모르는 표지 값 → 다시 보기 없음
    expect(installRowState(ready({ cleanDirs: [A] }), ok, B).recheck).toBe(false);
    expect(installRowState(ready({ cleanDirs: [A], keptDirs: [{ dir: A, kept: 'yes' }] }), ok, B).kept).toEqual([]);
  });
  it('new6-2 확인 창 할 일 — 정리 대상(cleanDirs)을 그대로 · 표지 곳은 따로 말한다 · 옛 응답은 oldDirs', () => {
    const r = ready({ oldDirs: [C], cleanDirs: [C, A], keptDirs: [{ dir: A, kept: true }] });
    const t = movesText(r);
    expect(t).toContain('/opt/dvc/a(남김 표지)');
    expect(t).toContain('남김 표지 곳은 다시 보고, 남긴 것이 없으면 표지를 지웁니다');
    expect(movesText({ oldDirs: [C] })).toBe('옛 위치 /opt/dvc/c 의 파일은 포탈 판본과 같을 때만 지웁니다');
    expect(movesText({ oldDirs: [C], cleanDirs: [C] })).not.toContain('남김');
  });
  it('new6-3 남겼을 수 있음 — 확인 창 · 위치 글', () => {
    const t = uninstallTargetText({ dir: A, basis: 'stop', at: 1, how: 'files', others: [{ dir: C, how: 'files', kept: 'maybe' }], kept: 'maybe' }, B, 2);
    expect(t.text).toContain(KEPT_MAYBE_TEXT);
    expect(t.text).not.toContain(KEPT_TEXT);
    expect(t.text).toContain('포탈 판과 다른 파일 남겼을 수 있음');
    const s = installRowState(ready({ cleanDirs: [A], keptDirs: [{ dir: A, kept: 'maybe' }] }), ok, B);
    expect(installAtText(s).title).toContain('옛 위치 정리 때 포탈 판과 다른 파일을 남겼을 수 있는 곳: /opt/dvc/a — 남겼으면 손으로 정리');
    expect(installAtText(s).title).toContain('‘남김 곳 다시 보기’');
    // 섞이면 '남긴 곳' 머리말 + 남겼을 수 있음 곳에만 꼬리표
    const mix = installRowState(ready({ cleanDirs: [A, C], keptDirs: [{ dir: A, kept: 'maybe' }, { dir: C, kept: true }] }), ok, B);
    expect(installAtText(mix).title).toContain('남긴 곳: /opt/dvc/a(남겼을 수 있음) · /opt/dvc/c — 손으로 정리');
    expect(movesText(ready({ cleanDirs: [A, C], keptDirs: [{ dir: A, kept: 'maybe' }, { dir: C, kept: true }] }))).toContain('옛 위치 /opt/dvc/a(남겼을 수 있음) · /opt/dvc/c(남김 표지) 의 파일은');
  });
  it('new6-4 설치된 곳 자체가 표지 곳 — 위치 글이 손으로 정리를 말한다 · 다른 표지 곳은 다음 다시 설치가 본다', () => {
    const r = { id: 'fm-x', ready: { state: 'version', dir: A, dirBy: 'ready' }, job: null, oldDirs: [], cleanDirs: [A, C], keptDirs: [{ dir: A, kept: true }, { dir: C, kept: true }] };
    const s = installRowState(r, ok, B);
    expect([s.old, s.atKept, s.can, s.act]).toEqual([true, true, true, '새 디렉터리로 옮김']);
    const at = installAtText(s);
    expect(at.path).toBe(A);
    expect(at.title).toContain('이 위치에는 옛 위치 정리 때 포탈 판과 다른 파일을 남겼습니다');
    expect(at.title).toContain('옛 위치 정리 때 포탈 판과 다른 파일을 남긴 곳: /opt/dvc/c — 손으로 정리 · 다음 다시 설치가 다시 보고');
    expect(at.title).not.toContain('남긴 곳: /opt/dvc/a');
    expect(installAtText(installRowState({ ...r, keptDirs: [] }, ok, B)).title).not.toContain('포탈 판과 다른 파일');
  });
  it('7차 new7-2 — 다시 봄은 이번 다시 설치가 닿는 표지 곳만 · 나머지는 뒤 차례 · 표지 없는 옛 위치가 먼저면 표지 곳은 그 뒤', () => {
    const D = '/opt/dvc/d'; const E = '/opt/dvc/e';
    // 표지 곳 넷 · 이번에 닿는 셋(cleanDirs — 서버가 가장 오래 다시 보지 않은 곳부터 고름)
    const four = ready({ cleanDirs: [E, D, C], keptWait: [{ dir: A, why: 'cap' }], keptDirs: [{ dir: A, kept: true }, { dir: C, kept: true }, { dir: D, kept: true }, { dir: E, kept: 'maybe' }] });
    const s = installRowState(four, ok, B);
    expect([s.recheck, s.reach]).toEqual([true, [C, D, E]]);
    const t = installAtText(s).title;
    expect(t).toContain('‘남김 곳 다시 보기’ 를 누르면 다시 보고, 남긴 것이 없으면 표지를 지웁니다 — 이번에는 /opt/dvc/c · /opt/dvc/d · /opt/dvc/e · 나머지는 뒤 차례(한 번에 정리하는 곳 수를 넘음 — 가장 오래 다시 보지 않은 곳부터)');
    expect(movesText(four)).toContain('남김 표지 곳 /opt/dvc/a 는 이번에 다시 보지 않습니다(한 번에 정리하는 곳 수를 넘음 — 가장 오래 다시 보지 않은 곳부터)');
    // 표지 없는 옛 위치가 있으면 그것만 정리 — 표지 곳은 그 뒤(수정 전 글: '다음 다시 설치가 다시 보고' — 닿지 않는 곳에 거짓)
    const mixed = { id: 'fm-x', ready: { state: 'ready', dir: B, dirBy: 'ready' }, job: null, oldDirs: [D], cleanDirs: [D], keptWait: [{ dir: A, why: 'old-first' }], keptDirs: [{ dir: A, kept: true }] };
    const m = installRowState(mixed, ok, B);
    expect([m.moves, m.recheck, m.cleans, m.reach, m.act, m.wait]).toEqual([true, false, true, [], '옛 위치 정리(다시 설치)', [{ dir: A, why: 'old-first' }]]);
    const mt = installAtText(m).title;
    expect(mt).toContain('다음 다시 설치는 이 표지 곳들을 다시 보지 않습니다(표지 없는 옛 위치를 먼저 정리) — 표지 없는 옛 위치를 다 정리한 뒤부터 차례대로 다시 봅니다');   // 10차 new10-1: 몇 번째인지 단정하지 않는다
    expect(mt).not.toContain('다음 다시 설치가 다시 보고');
    expect(movesText(mixed)).toBe('옛 위치 /opt/dvc/d 의 파일은 포탈 판본과 같을 때만 지웁니다 — 남김 표지 곳 /opt/dvc/a 는 이번에 다시 보지 않습니다(표지 없는 옛 위치를 먼저 정리)');
    // 다 닿으면 차례 글 없음 · 옛 응답(cleanDirs 없음)은 예전 글 · 설치된 곳 자체의 표지는 '이번에 보지 않음' 으로 세지 않는다
    const all = installRowState(ready({ cleanDirs: [A, C], keptDirs: [{ dir: A, kept: true }, { dir: C, kept: true }] }), ok, B);
    expect(installAtText(all).title).not.toContain('뒤 차례');
    const legacy = installRowState({ id: 'fm-x', ready: { state: 'version', dir: B, dirBy: 'ready' }, job: null, oldDirs: [D], keptDirs: [{ dir: A, kept: true }] }, ok, B);
    expect([legacy.reach, legacy.wait]).toEqual([null, null]);
    expect(installAtText(legacy).title).toContain('다음 다시 설치가 다시 보고');
    expect(movesText({ ready: { dir: A }, oldDirs: [D], cleanDirs: [D], keptDirs: [{ dir: A, kept: true }] })).toBe('옛 위치 /opt/dvc/d 의 파일은 포탈 판본과 같을 때만 지웁니다');
    // 8차 new8-2 · 9차 new9-2: 지금 설치 디렉터리가 표지 곳(A)이면 서버 계획이 기다림에서 뺀다(설치가 그곳에 놓으며 표지를 지운다) — 화면은 keptWait 그대로 · 까닭도 서버 값
    const toKept = { id: 'fm-x', ready: { state: 'ready', dir: B, dirBy: 'ready' }, job: null, oldDirs: [B], cleanDirs: [B], keptWait: [{ dir: C, why: 'old-first' }], keptDirs: [{ dir: A, kept: true }, { dir: C, kept: true }] };
    expect(movesText(toKept)).toBe('옛 위치 /opt/dvc/b 의 파일은 포탈 판본과 같을 때만 지웁니다 — 남김 표지 곳 /opt/dvc/c 는 이번에 다시 보지 않습니다(표지 없는 옛 위치를 먼저 정리)');
    const tk = installRowState(toKept, ok, A);
    expect([tk.old, tk.reach]).toEqual([true, [A]]);
    expect(installAtText(tk).title).toContain('— 이번에는 /opt/dvc/a · 나머지는 뒤 차례(표지 없는 옛 위치를 먼저 정리)');   // 수정 전(8차): '가장 오래 다시 보지 않은 곳부터' — 서버 까닭과 달랐다
    // 9차 new9-2 ①②: 떠나는 표지 곳 A + 다른 표지 곳 C — 서버가 둘 다 정리(cleanDirs [A, C] · 기다림 없음) → '이번에 보지 않음' · '표지 없는 옛 위치만' 을 말하지 않는다
    const x2 = { id: 'fm-x', ready: { state: 'version', dir: A, dirBy: 'ready' }, job: null, oldDirs: [A], cleanDirs: [A, C], keptWait: [], keptDirs: [{ dir: A, kept: true }, { dir: C, kept: true }] };
    expect(movesText(x2)).not.toContain('다시 보지 않습니다');
    const x2t = installAtText(installRowState(x2, ok, B)).title;
    expect(x2t).toContain('다음 다시 설치가 다시 보고');
    expect(x2t).not.toContain('뒤 차례');
    // 모르는 까닭 · 객체 아닌 값은 버린다 · 정리 대상에 든 곳은 기다림으로 말하지 않는다(서버 값이 어긋나도)
    expect(installRowState(ready({ cleanDirs: [C], keptWait: [{ dir: A, why: 'later' }, 3, null, { dir: 5, why: 'cap' }] }), ok, B).wait).toEqual([]);
    expect(movesText(ready({ cleanDirs: [C], keptWait: [{ dir: C, why: 'cap' }], keptDirs: [{ dir: C, kept: true }] }))).not.toContain('다시 보지 않습니다');
    // 위치 글도 서버 값이 어긋나면(설치된 곳 A 를 기다림으로) 말하지 않는다 — 기다림은 '다른' 표지 곳만(변이 W3)
    const odd = { id: 'fm-x', ready: { state: 'ready', dir: A, dirBy: 'ready' }, job: null, oldDirs: [], cleanDirs: [C], keptWait: [{ dir: A, why: 'cap' }], keptDirs: [{ dir: A, kept: true }, { dir: C, kept: true }] };
    expect(installAtText(installRowState(odd, ok, B)).title).not.toContain('뒤 차례');
    expect(Object.keys(KEPT_WAIT_TEXT).sort()).toEqual(['cap', 'old-first']);
    // 10차 new10-3: 같은 까닭의 기다림 둘 — 까닭 글은 한 번(서버는 곳마다 싣는다)
    const two = ready({ cleanDirs: [C], keptWait: [{ dir: A, why: 'cap' }, { dir: D, why: 'cap' }], keptDirs: [{ dir: A, kept: true }, { dir: C, kept: true }, { dir: D, kept: true }] });
    expect(movesText(two).split(KEPT_WAIT_TEXT.cap).length).toBe(2);
    expect(movesText(two)).toContain('남김 표지 곳 /opt/dvc/a · /opt/dvc/d 는 이번에 다시 보지 않습니다');
    // 10차 suspect10-2: 두 글이 같은 거르기 — 정리 대상에 든 곳(Y6) · 표지 곳 목록 밖(Y6b)은 어느 글도 기다림으로 말하지 않는다
    const y6 = ready({ cleanDirs: [C], keptWait: [{ dir: C, why: 'cap' }], keptDirs: [{ dir: C, kept: true }] });
    expect(installRowState(y6, ok, B).wait).toEqual([]);
    expect(installAtText(installRowState(y6, ok, B)).title).not.toContain('뒤 차례');
    const y6b = ready({ cleanDirs: [C], keptWait: [{ dir: E, why: 'cap' }], keptDirs: [{ dir: C, kept: true }] });
    expect(movesText(y6b)).not.toContain('다시 보지 않습니다');
    expect(installRowState(y6b, ok, B).wait).toEqual([]);
    // 10차 변이 T2: 상한 까닭만 기다리는데 이번 정리에 표지 곳이 없는 어긋난 응답(서버 계획으로는 닿지 않음) — 몇 번째 다시 설치인지 단정하지 않는 '차례가 오면' 글
    const capOnly = ready({ oldDirs: [D], cleanDirs: [D], keptWait: [{ dir: A, why: 'cap' }], keptDirs: [{ dir: A, kept: true }] });
    expect(installAtText(installRowState(capOnly, ok, B)).title).toContain('다음 다시 설치는 이 표지 곳들을 다시 보지 않습니다(한 번에 정리하는 곳 수를 넘음 — 가장 오래 다시 보지 않은 곳부터) — 차례가 오면 다시 설치가 다시 봅니다');
    // 11차 변이(반증자 T4): 까닭이 섞인 어긋난 응답 — 모두 'old-first' 일 때만 '다 정리한 뒤부터' 를 말한다(서버 계획은 한 계획에 까닭이 하나)
    const mixedWhy = ready({ oldDirs: [D], cleanDirs: [D], keptWait: [{ dir: A, why: 'old-first' }, { dir: C, why: 'cap' }], keptDirs: [{ dir: A, kept: true }, { dir: C, kept: true }] });
    expect(installAtText(installRowState(mixedWhy, ok, B)).title).toContain('— 차례가 오면 다시 설치가 다시 봅니다');
    // 옛 응답(cleanDirs 없음 — 작업이 무엇을 정리할지 모른다)은 '이번에 다시 보지 않음' 을 단정하지 않는다(변이 U10)
    expect(movesText({ ready: { dir: B }, oldDirs: [D], keptDirs: [{ dir: A, kept: true }] })).toBe('옛 위치 /opt/dvc/d 의 파일은 포탈 판본과 같을 때만 지웁니다');
    // 남겼을 수 있음 글은 옛 엣지만 말하지 않고 '다음 다시 설치' 를 단정하지 않는다(d7-1)
    expect(KEPT_MAYBE_TEXT).toContain('남긴 수와 곳이 어긋남');
    expect(KEPT_MAYBE_TEXT).not.toContain('다음 다시 설치가');
  });
  it('화면 — 다시 보기 단추 · 남김 곳 표지 · 모두 고르기는 can 만(소스 규칙)', () => {
    const jsx = read('./FocusMonAuditInstall.jsx');
    expect(jsx).toContain("disabled={!(s.can || s.canRecheck) || busy}");
    expect(jsx).toContain("{s.recheck ? '남김 곳 다시 보기'");
    expect(jsx).toContain('setPicked(rows.filter((r) => info.get(r.id)?.can).map((r) => r.id))');
    expect(jsx).toContain('{s.kept.length ? <span className="fm-badge warn">남김 곳 {s.kept.length}</span> : null}');
    expect(jsx).toContain('{s.cleans ? <small>{movesText(r)}</small> : null}');
  });
  it('확인 창 표의 하는 일 설명 글은 줄바꿈 — 전역 tbody td 가 nowrap 이라 한 줄로 칸을 넘어 잘렸다(Chromium 1440 실측)', () => {
    expect(read('./focusMon.css')).toMatch(/\.fm-wrap \.fm-confirm \.fm-st small \{[^}]*white-space: normal;/);
  });
  it('한글은 낱말 가운데서 꺾지 않는다 — 틀 하나에 두고 하위가 물려받는다(web.md ⑤ — 확인 창 스크린샷의 남김 표/지 · 않습/니다)', () => {
    const css = read('./focusMon.css');
    expect(css).toMatch(/\n\.fm-wrap \{[^}]*word-break: keep-all;[^}]*\}/);
    // 하위 규칙이 한글 줄바꿈을 다시 낱말 가운데로 되돌리지 않는다(경로 칸 .fm-path 의 normal 은 영문만 — 한글이 없다)
    expect(css.match(/word-break:\s*(?:break-all|normal)/g) || []).toEqual(['word-break: normal']);
    expect(css).toMatch(/\.fm-wrap \.fm-path \{ word-break: normal;/);
  });
});
