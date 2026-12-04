/**
 * v3.78 OS 보안 점검 화면 글(osSecurityText.js) — 못 읽음 · 판정 부족은 0 점이 아니다 · 값이 없으면 '—' · 기한이 지나도 '계속 뺌'.
 */
import { describe, it, expect } from 'vitest';
import * as T from './osSecurityText.js';

const NOW = Date.UTC(2026, 11, 4, 3, 30);

describe('osSecurityText', () => {
  it('점수 칸 — 숫자 · 못 읽음 · 판정 부족 · 겹침 · 빈 값', () => {
    expect(T.scoreText({ state: 'ok', scoreState: 'ok', score: 71 })).toBe('71');
    expect(T.scoreText({ state: 'ok', scoreState: 'ok', score: 0 })).toBe('0');
    expect(T.scoreText({ state: 'ok', scoreState: 'insufficient', score: null })).toBe('판정 부족');
    expect(T.scoreText({ state: 'ok', scoreState: 'noadmin', score: null })).toBe('관리자 아님', '관리자 아닌 계정으로 읽은 대상은 점수를 내지 않는다(반증 1)');
    expect(T.scoreText({ state: 'unread', reason: 'x' })).toBe('못 읽음');
    expect(T.scoreText({ state: 'busy' })).toBe('겹침');
    expect(T.scoreText({ state: 'ok', scoreState: 'none', score: null })).toBe('—');
    expect(T.scoreText({ state: 'ok', scoreState: 'ok', score: '' })).toBe('—', '빈 글자는 0 이 아니다');
    expect(T.scoreText(null)).toBe('—');
    expect(T.scoreSort({ state: 'unread' })).toBe('', '못 읽음은 정렬에서 뒤로');
    expect(T.scoreSort({ state: 'ok', scoreState: 'ok', score: 7 })).toBe('007');
    expect(T.scoreTone({ state: 'ok', scoreState: 'ok', score: 59 })).toBe('bad');
    expect(T.scoreTone({ state: 'unread' })).toBe('muted', '못 읽음은 빨강이 아니다');
  });
  it('변화 · 건너뜀 · 주기 · 기한', () => {
    expect(T.deltaText(44, 41)).toBe('+3');
    expect(T.deltaText(41, 41)).toBe('변화 없음');
    expect(T.deltaText(null, 41)).toBe('—');
    expect(T.avgDeltaText(-1.5)).toBe('-1.5점');
    expect(T.avgDeltaText(null)).toBe('—');
    expect(T.skippedText({ delegated: 3, off: 0, excludedExpired: 2 })).toBe('엣지 위임 vCenter(2차) 3 · 뺀 대상(날짜 지남) 2');
    expect(T.skippedText(null)).toBe('');
    expect(T.scheduleText({ enabled: false })).toMatch(/꺼짐/);
    expect(T.scheduleText({ enabled: true, schedule: { weekday: 2, hour: 2 } }, 540)).toBe('매주 화요일 02시(한국 시각)');
    expect(T.scheduleText({ enabled: true, schedule: { weekday: 2, hour: 2 } }, 0)).toBe('매주 화요일 02시(포탈 시각 UTC+0)', 'PORTAL_TZ_OFFSET_MIN 을 바꾼 현장');
    expect(T.untilState(NOW - 1, NOW)).toEqual({ text: '날짜 지남 — 계속 뺌', tone: 'warn', expired: true });
    expect(T.untilState(NOW + 3 * 86_400_000, NOW).text).toBe('3일 남음');
    expect(T.untilState(null, NOW).text).toBe('—');
    expect(T.untilFromDays('30', NOW)).toBe(NOW + 30 * 86_400_000);
    for (const bad of ['0', '366', '1.5', '', 'x', '-3']) expect(T.untilFromDays(bad, NOW)).toBeNull();
  });
  it('보조 표기 · 오류 글', () => {
    expect(T.bytesText(null)).toBe('—');
    expect(T.bytesText(1_900_000_000)).toBe('1.77GB');
    expect(T.uptimeText(3 * 86_400_000 + 4 * 3_600_000)).toBe('3일 4시간');
    expect(T.uptimeText(undefined)).toBe('—');
    expect(T.errorText({ status: 503, body: { error: 'ossec-unavailable', message: '보안 서비스가 응답하지 않습니다' } })).toBe('보안 서비스가 응답하지 않습니다');
    expect(T.errorText({ status: 403, body: { reason: '관리자만' } })).toBe('관리자만');
    expect(T.errorText({ status: 409, body: {} })).toMatch(/겹쳤습니다/);
    expect(T.unreadReasonsText([{ reason: '게스트 계정 없음', n: 611 }])).toBe('게스트 계정 없음 611');
    expect(T.withUnit(4797, '대')).toBe('4,797대');
    expect(T.withUnit(0, '대')).toBe('0대');
    for (const miss of [null, undefined, '', 'x']) expect(T.withUnit(miss, '대')).toBe('—', '값이 없으면 단위를 붙이지 않는다');
  });
  it('회차 수 — 범위 계정(수 없음)이면 붙이지 않는다', () => {
    expect(T.runCountText({ done: 5, planned: 4926 })).toBe(' · 5 / 4,926대');
    expect(T.runCountText({ done: undefined, planned: undefined })).toBe('');
    expect(T.runCountText(null)).toBe('');
    expect(T.runCountText({ done: null, planned: 10 })).toBe(' · — / 10대');
  });
  it('5축 점검 화면 글 — 예외 기한 · 비율 · 통과 ÷ 판정 · 이력 점수 상태 · 기한 상한', () => {
    expect(T.exceptionUntilText(NOW - 1, NOW)).toBe('기한 지남 — 원래 결과로 돌아감');
    expect(T.exceptionUntilText(NOW + 2 * 86_400_000, NOW)).toBe('2일 남음');
    expect(T.ratioText(2 / 3)).toBe('3분의 2');
    expect(T.ratioText(0.5)).toBe('50%');
    expect(T.ratioText(undefined)).toBe('기준');
    expect(T.judgedText({ pass: null, fail: null })).toBe('—', '못 읽은 대상에 통과 — ÷ 판정 0 을 쓰지 않는다');
    expect(T.judgedText({ pass: 7, fail: 3 })).toBe('통과 7 ÷ 판정 10');
    expect(T.historyScoreText({ state: 'ok', score: null, scoreState: 'none' })).toBe('판정 없음');
    expect(T.historyScoreText({ state: 'ok', score: null, scoreState: 'insufficient' })).toBe('판정 부족');
    expect(T.historyScoreText({ state: 'ok', score: 0, scoreState: 'ok' })).toBe('0');
    expect(T.historyScoreText({ state: 'unread' })).toBe('못 읽음');
    expect(T.untilFromDays('400', NOW, 500)).toBe(NOW + 400 * 86_400_000);
    expect(T.untilFromDays('400', NOW)).toBeNull();
  });
  it('누가 띄우나 · 응답 없을 때 안내 — 길마다', () => {
    expect(T.supervisorText({ mode: 'systemd' })).toMatch(/systemd 단위/);
    expect(T.supervisorText({ mode: 'child' })).toMatch(/자식 프로세스.*격리 없음/);
    expect(T.supervisorText({ mode: 'child', external: true })).toMatch(/이미 돌던/);
    expect(T.supervisorText(null)).toBe('—');
    expect(T.supervisorHint({ mode: 'systemd' })).toMatch(/systemctl status vmware-portal-sec/);
    expect(T.supervisorHint({ mode: 'child', starts: 4, lastExit: { code: 1, signal: null } })).toMatch(/띄운 횟수 4.*코드 1/);
    expect(T.supervisorHint({ mode: 'child', starts: 1, lastExit: null })).not.toMatch(/코드/);
    expect(T.supervisorHint(undefined)).toMatch(/\[ossec\]/);
    for (const m of ['systemd', 'child', 'off', 'not-installed']) { expect(T.supervisorHint({ mode: m }).includes('`')).toBe(false); expect(T.supervisorText({ mode: m }).includes('`')).toBe(false); }
    // 격리 단위 하나(2026-12-04 사용자 결정) — 자식은 데모 · 개발 전용 · 단위가 없으면 '설치 필요'(응답 없음과 다르다)
    expect(T.supervisorText({ mode: 'child' })).toMatch(/데모 · 개발용/);
    expect(T.supervisorText({ mode: 'not-installed', reason: 'no-unit' })).toMatch(/설치 필요/);
    expect(T.supervisorHint({ mode: 'not-installed', reason: 'no-unit' })).toMatch(/install\.sh 를 root 로/);
    expect(T.supervisorHint({ mode: 'not-installed', reason: 'windows' })).toMatch(/Windows .*Linux 포탈/);
    expect(T.supervisorHint({ mode: 'not-installed', reason: 'unit-env' })).toMatch(/OSSEC_DIR 이 없거나 절대 경로가 아님/);
    for (const r of ['no-unit', 'windows', 'unit-env', 'off', undefined]) expect(T.notInstalledText(r).includes('`')).toBe(false);
    expect(T.isNotInstalled({ error: 'ossec-not-installed' })).toBe(true);
    expect(T.isNotInstalled({ error: 'ossec-unavailable' })).toBe(false);
    expect(T.isNotInstalled(null)).toBe(false);
    expect(T.errorText({ status: 503, body: { error: 'ossec-not-installed', reason: 'windows' } })).toMatch(/Windows/);
    expect(T.errorText({ status: 503, body: { error: 'ossec-not-installed', message: '서버 문구' } })).toBe('서버 문구');
    // 굵은 줄 · 할 일은 사유마다 — 꺼짐 · Windows 를 '설치되지 않았습니다' 로 부르지 않고(5축 D4 · 반증 3-8), 두 줄이 같은 말을 되풀이하지 않는다(Chromium 판독)
    expect(T.notInstalledTitle('off')).toMatch(/꺼 두었습니다/);
    expect(T.notInstalledTitle('windows')).toMatch(/Windows 서버/);
    expect(T.notInstalledTitle('unit-env')).toMatch(/반쪽/);
    expect(T.notInstalledTitle('no-unit')).toMatch(/설치되지 않았습니다/);
    for (const r of ['off', 'windows', 'unit-env', 'no-unit', undefined]) {
      const t = T.notInstalledTitle(r); const a = T.notInstalledAction(r);
      expect(t.includes('`') || a.includes('`')).toBe(false);
      expect(a.includes('설치되지 않았습니다')).toBe(false);
      expect(t.endsWith('.') && a.endsWith('.')).toBe(true);
    }
    expect(T.notInstalledTitle('off')).not.toMatch(/설치되지 않았습니다/);
    expect(T.supervisorText({ mode: 'not-installed', reason: 'windows' })).toMatch(/쓸 수 없음/);
  });
  it('점검 수정 — 오류 글 · 정렬 값 · 기한 입력 · 회차 글 · 사유별 글', () => {
    // W6: readJson 이 감싼 { ok, s, j, e } — 본문 없이 실패(시한 · 연결 끊김)면 '[object Object]' 가 아니다
    expect(T.errorText({ ok: false, s: undefined, j: null, e: new Error('x') })).toBe(T.NETWORK_ERROR_TEXT);
    expect(T.errorText({ ok: false, s: 502, j: null, e: new Error('HTTP 502') })).toBe(T.NETWORK_ERROR_TEXT);
    expect(T.errorText({ ok: false, s: 504, j: {}, e: new Error('x') })).toBe(T.NETWORK_ERROR_TEXT);
    expect(T.errorText({ ok: false, s: 500, j: { message: '보안 서비스 처리 중 오류' }, e: new Error('x') })).toBe('보안 서비스 처리 중 오류');
    expect(T.errorText({ ok: false, s: 500, j: null, e: new Error('서버 오류 글') })).toBe('서버 오류 글');
    expect(T.errorText({ ok: false, s: 503, j: { error: 'ossec-unavailable' }, e: new Error('x') })).toBe('보안 서비스가 응답하지 않습니다');
    expect(T.errorText({ status: 0, body: { message: 'Failed to fetch' } })).toBe('Failed to fetch');
    for (const x of [{ ok: false, s: undefined, j: null, e: {} }, {}, null, undefined]) expect(T.errorText(x)).not.toMatch(/object Object/);
    // W15: 지난 대비 정렬 — 0 은 0 자리 · 값이 없으면 '' (뒤로)
    expect(T.deltaSort(41, 41)).toBe('0');
    expect(T.deltaSort(38, 41)).toBe('-3');
    expect(T.deltaSort(46, 41)).toBe('5');
    expect(T.deltaSort(null, 41)).toBe('');
    expect(T.deltaSort(41, '')).toBe('', '빈 글자는 0 이 아니다');
    // W12: 10진 정수 글자만
    for (const bad of ['1e2', '0x10', '1_0', '+5', '５', ' ', '3.0']) expect(T.untilFromDays(bad, NOW)).toBeNull();
    expect(T.untilFromDays(' 30 ', NOW)).toBe(NOW + 30 * 86_400_000);
    expect(T.untilFromDays('365', NOW, 365)).toBe(NOW + 365 * 86_400_000);
    // W18: 끝나지 않은 회차의 한 수는 0 이 아니다 — 같은 회차가 돌고 있으면 띠의 값, 아니면 수 없이
    expect(T.lastRunTail({ id: 'r1', finished: null, done: 0, planned: 4927 }, { id: 'r1', done: 191, planned: 4927 })).toBe(' · 191 / 4,927대 · 진행 중');
    expect(T.lastRunTail({ id: 'r1', finished: null, done: 0, planned: 4927 }, null)).not.toMatch(/\b0 \//);
    expect(T.lastRunTail({ id: 'r1', finished: null, done: 0, planned: 4927 }, null)).toMatch(/끝 기록 없음/);
    expect(T.lastRunTail({ id: 'r0', finished: 5, done: 4927, planned: 4927 }, { id: 'r1', done: 1, planned: 3 })).toBe(' · 4,927 / 4,927대');
    expect(T.lastRunTail(null, null)).toBe('');
    // W9 · W19: 머리줄 — 도는 중이면 지금 회차 · 끝난 회차는 '마지막 회차' + 대상 수
    const now1 = { id: 'r2', started: 200, trigger: 'manual' };
    expect(T.headRun({ id: 'r1', started: 100, finished: 150, planned: 1 }, now1)).toEqual({ label: '지금 도는 회차 시작', run: now1, tail: '' });
    expect(T.headRun({ id: 'r1', started: 100, finished: 150, planned: 1 }, null)).toMatchObject({ label: '마지막 회차', tail: ' · 대상 1대' });
    expect(T.headRun({ id: 'r1', started: 100, finished: 150 }, null).tail).toBe('', '범위 계정은 대상 수를 받지 않는다');
    expect(T.headRun({ id: 'r1', started: 100, finished: null, planned: 5 }, null).label).toMatch(/끝 기록 없음/);
    expect(T.headRun(null, null)).toBeNull();
    for (const l of [T.headRun({ finished: 1 }, null).label, T.headRun({ finished: null }, null).label]) expect(l).not.toMatch(/마지막 점검/);
    // W20: 반쪽 단위는 '설치되지 않음' · '설치 필요 — 격리 단위가 없습니다' 가 아니다 · 건너뜀 system · 범위 밖 두 경우
    expect(T.supervisorText({ mode: 'not-installed', reason: 'unit-env' })).toMatch(/반쪽/);
    expect(T.supervisorText({ mode: 'not-installed', reason: 'unit-env' })).not.toMatch(/격리 단위가 없습니다/);
    expect(T.missingTexts('unit-env').unknown).not.toBe('설치되지 않음');
    expect(T.missingTexts('unit-env').kpi).not.toBe('설치 필요');
    expect(T.missingTexts('off').kpi).toBe('꺼짐');
    expect(T.missingTexts('windows').kpi).toBe('쓸 수 없음');
    expect(T.missingTexts('no-unit')).toMatchObject({ kpi: '설치 필요', unknown: '설치되지 않음' });
    for (const r of ['off', 'windows', 'unit-env', 'no-unit']) for (const v of Object.values(T.missingTexts(r))) expect(v.includes('`')).toBe(false);
    expect(T.skippedText({ system: 3 })).toBe('시스템 VM(vCLS) 3');
    expect(T.skippedText({ system: 0, off: 2 })).toBe('끈 vCenter 2', '0 은 싣지 않는다');
    expect(T.GONE_TEXT).toMatch(/점검 설정에서 끈 vCenter/);
    expect(T.GONE_TEXT).toMatch(/고른 대상만 방식에서 고르지 않은/);
  });
  it('추가(다른 묶음 연동) X1 · X3 · X4 — 범위 밖 사유 · 지금 점검 새 응답 · 설치 사유', () => {
    // X1: 사유마다 · 설정이 정한 것은 시각이 없다 — '—' · 빈 괄호를 보이지 않는다
    expect(T.goneText('inventory', '2026. 12. 4. 오후 11:00:00')).toBe('지금 점검 범위 밖입니다 — 인벤토리에 없거나(지움 · 이동) 이 포탈이 직접 점검하지 않는 vCenter 입니다(확인 2026. 12. 4. 오후 11:00:00)');
    expect(T.goneText('inventory', '')).toBe('지금 점검 범위 밖입니다 — 인벤토리에 없거나(지움 · 이동) 이 포탈이 직접 점검하지 않는 vCenter 입니다');
    expect(T.goneText('inventory', '—')).not.toMatch(/확인|—\)/);
    expect(T.goneText(null, '시각')).toBe(T.goneText('inventory', '시각'), '옛 응답(사유 없음)은 inventory 와 같은 글');
    expect(T.goneText(undefined, '')).toBe(T.goneText('inventory', ''));
    expect(T.goneText('off', '시각')).toBe('지금 점검 범위 밖입니다 — 설정에서 이 vCenter 의 점검을 껐습니다(설정 탭에서 다시 켜면 돌아옵니다)');
    expect(T.goneText('notSelected', null)).toBe('지금 점검 범위 밖입니다 — 설정이 ‘고른 대상만’ 인데 이 대상을 고르지 않았습니다');
    expect(T.goneShort('off')).toBe('범위 밖(끈 vCenter)');
    expect(T.goneShort('notSelected')).toBe('범위 밖(고르지 않음)');
    expect(T.goneShort(null)).toBe('범위 밖');
    for (const r of ['inventory', 'off', 'notSelected', null]) expect(T.goneText(r, 'x').includes('`')).toBe(false);
    // X3: 지금 점검의 새 응답 — 상태 코드가 아니라 error 칸으로
    expect(T.errorText({ status: 503, body: { error: 'creds-unreadable', message: '계정 저장소를 읽지 못했습니다' } })).toBe('계정 저장소를 읽지 못했습니다');
    expect(T.errorText({ status: 503, body: { error: 'registry-unreadable' } })).not.toMatch(/보안 서비스가 응답하지/);
    expect(T.errorText({ status: 503, body: { error: 'registry-unreadable' } })).toMatch(/registry-unreadable/);
    expect(T.errorText({ status: 503, body: {} })).toBe('보안 서비스가 응답하지 않습니다');
    expect(T.errorText({ status: 409, body: { error: 'no-targets', message: '점검할 대상이 없습니다 — 건너뜀: 뺀 대상 1', skipped: { excluded: 1 } } })).toBe('점검할 대상이 없습니다 — 건너뜀: 뺀 대상 1');
    expect(T.errorText({ status: 409, body: { error: 'busy', message: '점검이 이미 돌고 있습니다' } })).toBe('점검이 이미 돌고 있습니다');
    // X4: 설치 명령을 만들지 않은 이유 — 새 사유 두 가지 · 모르는 사유도 빈 글 · undefined 없음
    expect(T.installWhyText({ why: 'prefix' })).toMatch(/^설치 경로가 install\.sh 가 받는 경로\(영문 · 숫자 · \. _ - \/ 만 · 시스템 폴더 밖\)가 아니어서 명령을 만들지 않았습니다/);
    expect(T.installWhyText({ why: 'sec-user' })).toBe('포탈이 보안 서비스 계정(vmportal-sec)으로 돌고 있어 명령을 만들지 않았습니다 — 보안 서비스는 포탈과 다른 계정으로만 돕니다(포탈을 다른 --user 로 설치).');
    expect(T.installWhyText({ why: 'user', user: 'Bad User' })).toMatch(/Bad User/);
    expect(T.installWhyText({ why: 'config-dir', configDir: '/opt/x' })).toMatch(/지금 \/opt\/x/);
    for (const w of ['zzz', undefined, null, 'layout', 'port', 'prefix', 'sec-user', 'user', 'config-dir']) {
      const t = T.installWhyText({ why: w });
      expect(t.length > 10 && !/undefined|null|`/.test(t)).toBe(true);
    }
    expect(T.installWhyText(undefined)).toMatch(/install\.sh 로 설치한 배치/);
  });
  it('결과 어휘가 서버와 같다', () => {
    expect(Object.keys(T.RESULT_TEXT).sort()).toEqual(['exception', 'fail', 'na', 'pass', 'unread']);
    for (const v of Object.values({ ...T.RESULT_TEXT, ...T.STATE_TEXT, ...T.MODE_TEXT, ...T.SKIP_TEXT })) expect(v.includes('`')).toBe(false);
  });
});
