// v3.18.0 접속 자동 준비 — 행 판정 · 결과 문구(순수). 서버 까닭 이름과의 1:1 은 server/test/focusMonPrep3180.test.js ⑦ 이 본다.
import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { prepRowState, prepResultText, loginText, loginOk, prepCredText, keyLinePreview, prepRestored, PREP_CODE_TEXT, UNPREP_KEEP_TEXT, UNPREP_KEEP_RESULT_ONLY, unprepKeepConditions } from './focusMonPrepText.js';

const row = (o = {}) => ({ id: 'fm-1', name: 'a', username: 'dvcmon', login: { kind: null }, cred: { state: 'ok', key: 'k1', acct: 'root' }, credInstall: { state: 'ok', key: 'k1' }, hostShared: false, job: null, ...o });

describe('prepRowState', () => {
  it('키 로그인이 되면 할 일 없음(고를 수 없음)', () => {
    for (const kind of ['ok', 'os-unverified']) { const s = prepRowState(row({ login: { kind } })); expect(s.settled).toBe(true); expect(s.can).toBe(false); }
  });
  it('거부 · 시험한 적 없음은 할 수 있음 — 같은 키가 ‘설치’ 도 켰으면 디스크 점검 함께', () => {
    for (const kind of ['auth', 'auth-stopped', null, 'unreachable']) { const s = prepRowState(row({ login: { kind } })); expect(s.can).toBe(true); expect(s.audit.can).toBe(true); }
  });
  it('못 하는 까닭 — 작업 중 · root · 호스트키 · 계정 상태 · 고르지 않음', () => {
    expect(prepRowState(row({ job: { state: 'queued' } })).why).toBe('이미 작업이 진행 중');
    expect(prepRowState(row({ username: 'root' })).why).toBe('수집 계정이 root');
    expect(prepRowState(row({ login: { kind: 'hostkey' } })).why).toBe('호스트키 승인 먼저');
    expect(prepRowState(row({ cred: { state: 'feature' } })).why).toBe('키에 ‘접속 준비’ 가 꺼짐');
    expect(prepRowState(row({ cred: { state: 'edge-unknown' } })).why).toBe('엣지가 아직 알려 오지 않음');
    const amb = row({ cred: { state: 'ambig', choices: [{ id: 'a1' }, { id: 'a2' }] } });
    expect(prepRowState(amb).why).toBe('공통 계정을 고르지 않음');
    expect(prepRowState(amb, 'a2').can).toBe(true);
    expect(prepRowState(amb, 'zz').can).toBe(false);
  });
  it('반증 D4 · D7 — 준비 계정 자신이면 못 함 · 공통 계정을 고르는 행은 함께 설치를 단정하지 않는다', () => {
    expect(prepRowState(row({ username: 'dvcadmin', cred: { state: 'ok', acct: 'dvcadmin', key: 'k1' } })).why).toBe('수집 계정이 준비 계정 자신');
    const amb = row({ cred: { state: 'ambig', choices: [{ id: 'a1' }] }, credInstall: { state: 'ambig' } });
    const a = prepRowState(amb, 'a1').audit; expect(a.can).toBe(true); expect(a.maybe).toBe(true); expect(a.why).toContain('노드가 판단');
    const b = prepRowState(row({ cred: { state: 'ok', key: 'k1', acct: 'root' }, credInstall: { state: 'ambig' } })).audit; expect(b.maybe).toBe(true);
  });
  it('디스크 점검 함께 — 같은 주소 다른 계정 · ‘설치’ 꺼짐 · 다른 키면 준비만', () => {
    expect(prepRowState(row({ hostShared: true })).audit).toEqual({ can: false, why: '같은 주소에 다른 수집 계정 — 손으로 설치' });
    expect(prepRowState(row({ credInstall: { state: 'feature' } })).audit.why).toBe('그 키에 ‘설치’ 가 꺼져 있음');
    expect(prepRowState(row({ credInstall: { state: 'noentry' } })).audit.why).toBe('설치 계정이 정해지지 않음');
    expect(prepRowState(row({ credInstall: { state: 'ok', key: 'k2' } })).audit.why).toBe('설치에 다른 키를 씀 — 디스크 점검 탭에서');
    expect(prepRowState(row({ cred: { state: 'feature' } })).audit.can).toBe(false);
  });
});

describe('결과 · 로그인 문구', () => {
  it('prepResultText — 한 일 · 디스크 점검 · 경고 · 고칠 곳', () => {
    const t = prepResultText({ code: 'ok', created: true, added: true, from: true, audit: 'done', warn: ['home-perm'] });
    expect(t.tone).toBe('ok'); expect(t.label).toBe('준비됨 — 키 로그인 확인');
    expect(t.sub).toContain('계정 만듦'); expect(t.sub).toContain('공개키 넣음'); expect(t.sub).toContain('주소 제한'); expect(t.sub).toContain('이어서 설치함'); expect(t.sub).toContain('StrictModes');
    const s = prepResultText({ code: 'script', fail: 'sshd-allow' });
    expect(s.tone).toBe('bad'); expect(s.label).toBe('준비 파일이 멈춤 — sshd AllowUsers 에 이 계정이 없음'); expect(s.sub).toContain('포탈은 바꾸지 않았습니다');
    expect(prepResultText({ code: 'login', exists: true, have: true }).tone).toBe('warn');
    // 반증 D6 · D2 — 계정을 만든 뒤 멈췄으면 '바꾸지 않았다' 고 하지 않는다 · 넣지 않았으면 주소 제한이라 하지 않는다
    const c = prepResultText({ code: 'script', fail: 'no-runuser', created: true });
    expect(c.sub).toContain('계정은 생겼습니다'); expect(c.sub).not.toContain('포탈은 바꾸지 않았습니다');
    expect(prepResultText({ code: 'script', fail: 'acct-create', partial: true }).sub).toContain('홈을 만들지 못함');
    const d = prepResultText({ code: 'ok', exists: true, differs: true, from: false, fromAsked: true });
    expect(d.sub).toContain('다른 옵션'); expect(d.sub).toContain('주소 제한은 적용되지 않음'); expect(d.sub).not.toMatch(/(^| · )주소 제한( · |$)/);
    expect(prepResultText(null)).toBe(null);
  });
  it('loginText · loginOk · prepCredText · 미리 보기', () => {
    expect(loginText({ kind: null }).label).toBe('시험한 적 없음');
    expect(loginText({ kind: 'auth-stopped' }).tone).toBe('bad');
    expect(loginOk({ kind: 'os-unverified' })).toBe(true); expect(loginOk({ kind: 'auth' })).toBe(false);
    expect(prepCredText({ state: 'nope' }).label).toBe('모름 — 해석 오류');
    expect(keyLinePreview(true)).toContain('restrict,from='); expect(keyLinePreview(false).startsWith('restrict <')).toBe(true);
  });
});

describe('되돌리기 뒤 다시 준비(반증 3차 unprep3-4 · 4차 unprep4-2)', () => {
  // 원래 준비의 연결 시험 'ok'(at 1000)가 메모리에 남아 있고, 되돌리기(접수 2000)가 키를 거둔 뒤 — 입력은 서버 모양(audit/service.js 가 이어 적는 goneAt · keyAt)
  const undone = { code: 'ok', removed: 1, at: 2000, goneAt: 2000 };
  const base = (o = {}) => row({ login: { kind: 'ok', at: 1000 }, lastUnprep: undone, ...o });
  it('되돌린 직후 — 다시 준비할 수 있다', () => {
    const s = prepRowState(base()); expect(s.settled).toBe(false); expect(s.can).toBe(true);
  });
  it('되돌림 → 실패한 준비(코드마다 — 서버가 keyAt 을 잇는다) → 여전히 다시 준비할 수 있다(수정 전: 낡은 연결됨으로 잠김)', () => {
    const failed = Object.keys(PREP_CODE_TEXT).filter((c) => c !== 'ok' && c !== 'login');
    for (const k of ['unreachable', 'sudo-password', 'lost', 'busy', 'queue-full', 'not-mine']) expect(failed).toContain(k);
    for (const code of failed) {
      // 서버 lastPrep 모양(ingestResult · markLost) — 실패면 keyAt 은 앞 값(여기서는 없음)
      const s = prepRowState(base({ lastPrep: { at: 3000, code, created: false, exists: false, added: false, have: false, differs: false, keyAt: null } }));
      expect({ code, settled: s.settled, can: s.can }).toEqual({ code, settled: false, can: true });
    }
    // 되돌림보다 앞선 준비의 keyAt 을 이은 실패 준비 — 여전히 다시 준비
    expect(prepRowState(base({ lastPrep: { at: 3000, code: 'unreachable', keyAt: 500 } })).can).toBe(true);
    // 수집 상태가 '연결됨' 이어도(열린 세션) 같다
    expect(prepRowState(base({ login: { kind: 'ok', at: 2500 }, lastPrep: { at: 3000, code: 'lost', keyAt: null } })).can).toBe(true);
  });
  it('되돌림 → 키를 넣었거나 확인한 준비(keyAt > goneAt) → undone 꺼짐 · 키 로그인 근거대로', () => {
    const s = prepRowState(base({ lastPrep: { at: 3000, code: 'ok', added: true, keyAt: 3000 } }));
    expect(s.settled).toBe(true); expect(s.can).toBe(false);
    // 그 뒤 실패한 준비가 덮어도(서버가 keyAt 을 잇는다) 준비됨
    expect(prepRowState(base({ lastPrep: { at: 4000, code: 'unreachable', keyAt: 3000 } })).settled).toBe(true);
    // 넣었지만 키 로그인 실패(login) — 되돌림 표지는 꺼지고 키 로그인 칸(실패)이 판정한다
    expect(prepRestored({ at: 3000, code: 'login', added: true, keyAt: 3000 }, undone)).toBe(true);
    expect(prepRowState(base({ login: { kind: 'auth', at: 3000 }, lastPrep: { at: 3000, code: 'login', added: true, keyAt: 3000 } })).can).toBe(true);
    // 되돌림보다 앞선 · 같은 시각 · 없는 · 읽지 못한 keyAt 은 세지 않는다(null 은 0 이 아니다)
    for (const keyAt of [1500, 2000, null, undefined, '', 'x']) expect(prepRestored({ at: 3000, code: 'ok', added: true, keyAt }, undone)).toBe(false);
    expect(prepRestored(null, undone)).toBe(false);
    // 화면은 준비 결과의 까닭 · 표지로 다시 판정하지 않는다(판정 코어는 서버 하나 — keyAt 이 없으면 'ok · added' 여도 세지 않는다)
    expect(prepRestored({ at: 3000, code: 'ok', added: true }, undone)).toBe(false);
  });
  it('반증 4차 unprep4-2(재현) — 두 번째 되돌리기(이미 없음 · absent) · 실패 · lost 되돌리기가 다시 잠그지 않는다(서버가 goneAt 을 잇는다)', () => {
    // r4 입력: 첫 되돌리기 {partial, removed 1, keep busy} → 두 번째 {partial, removed 0, absent, keep X} — 서버는 두 번째의 접수 시각을 goneAt 으로 적는다
    for (const keep of ['home-files', 'sshd-match', 'audit-sudoers', 'busy']) {
      const s = prepRowState(row({ login: { kind: 'ok', at: 1000 }, lastUnprep: { at: 4000, code: 'partial', removed: 0, absent: true, deleted: false, keep, goneAt: 4000 } }));
      expect({ keep, settled: s.settled, can: s.can }).toEqual({ keep, settled: false, can: true });
    }
    // 실패 · lost 되돌리기 — removed 0 이지만 앞서 확인한 goneAt 을 이었다
    for (const code of ['unreachable', 'lost', 'timeout', 'sudo-password']) {
      expect(prepRowState(row({ login: { kind: 'ok', at: 1000 }, lastUnprep: { at: 5000, code, removed: 0, absent: false, goneAt: 2000 } })).can).toBe(true);
    }
    // 키가 없다고 확인한 적이 없으면(goneAt 없음 — 계정 못 찾음만 · 실패만) 되돌림이 아니다
    for (const goneAt of [null, undefined, '']) expect(prepRowState(row({ login: { kind: 'ok', at: 1000 }, lastUnprep: { at: 5000, code: 'ok', noacct: true, removed: 0, goneAt } })).settled).toBe(true);
  });
});

describe('되돌리기 확인 창의 계정 두는 경우(반증 3차 unprep3-8 · 3-7)', () => {
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  it('목록은 UNPREP_KEEP_TEXT 에서 — 서버 UNPREP_KEEPS 와 1:1(결과만인 userdel 제외)', () => {
    const src = read('../../../../server/src/focusmon/audit/unprep.js');
    const m = /export const UNPREP_KEEPS = Object\.freeze\(\[([^\]]*)\]\)/.exec(src);
    expect(m).toBeTruthy();
    const server = [...m[1].matchAll(/'([a-z-]+)'/g)].map((x) => x[1]);
    expect(Object.keys(UNPREP_KEEP_TEXT).sort()).toEqual([...server].sort());
    const keys = unprepKeepConditions().map((x) => x.key);
    expect([...keys, ...UNPREP_KEEP_RESULT_ONLY].sort()).toEqual([...server].sort());
    expect(keys).not.toContain('userdel');
    for (const k of ['sshd-match', 'sshd-unknown', 'other-auth', 'home-unreadable', 'crontab', 'busy']) expect(keys).toContain(k);
    expect(unprepKeepConditions().every((x) => x.text === UNPREP_KEEP_TEXT[x.key])).toBe(true);
    // 반증 4차 unprep4-1: 낯선 키워드 줄(따옴표 · 맨 앞 =)로 모름이 된 경우도 까닭 글이 말한다
    expect(UNPREP_KEEP_TEXT['sshd-unknown']).toMatch(/따옴표 등 낯선 줄 꼴/);
  });
  it('확인 창이 목록을 손으로 적지 않는다 · 수집 중이면 할 일을 알린다', () => {
    const jsx = read('./FocusMonPrep.jsx');
    expect(jsx).toMatch(/unprepKeepConditions\(\)\.map\(/);
    // 조건 목록은 ‘계정도 지우기’ 를 골랐을 때만 편다(400px 창 길이) — 고르지 않으면 한 줄 안내
    expect(jsx).toMatch(/\{undoAcct \? \(<>[\s\S]{0,900}unprepKeepConditions\(\)\.map\([\s\S]{0,600}<\/>\) : <span className="fm-dim">고르지 않으면 계정은 그대로 두고 키 줄만 거둡니다/);
    expect(jsx).not.toMatch(/예약 작업\(crontab\) 없음 · 그 계정의 프로세스 없음/);
    expect(jsx).toMatch(/수집 중이면 그 서버의 수집을 끝낸 뒤 다시 되돌리세요/);
    expect(UNPREP_KEEP_TEXT.busy).toMatch(/수집 중이면 그 서버의 수집을 끝낸 뒤 다시 되돌리세요/);
  });
  it('서버 거절 문구가 가리키는 선택 이름이 창의 항목 이름과 같다(전량 검증 화면 확인 — 창은 ‘계정 지우기’ · 서버는 ‘계정도 지우기’ 였다)', () => {
    const jsx = read('./FocusMonPrep.jsx');
    const svc = read('../../../../server/src/focusmon/audit/service.js');
    const named = [...svc.matchAll(/'(계정[^']{0,12}지우기)' 를 끄세요/g)].map((x) => x[1]);
    expect(named.length).toBeGreaterThan(0);
    for (const n of named) expect(jsx).toContain(`<dt>${n}</dt>`);
  });
});
