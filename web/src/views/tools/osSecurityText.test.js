/**
 * v3.78 OS 보안 점검 화면 글(osSecurityText.js) — 못 읽음 · 판정 부족은 0 점이 아니다 · 값이 없으면 '—' · 기한이 지나도 '계속 뺌'.
 */
import { describe, it, expect } from 'vitest';
import * as T from './osSecurityText.js';
import { PICK_REFS_TTL_MS as WATCH_TTL } from './osSecurityWatch.js';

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
    // 반증 R10: 본문 없는 실패의 Error 글은 api.js 의 '<경로> -> <상태>' — 경로를 보이지 않고 상태 코드만 괄호로
    expect(T.errorText({ ok: false, s: 500, j: null, e: new Error('/tools/os-security/targets -> 500') })).toBe('서버가 요청을 처리하지 못했습니다(HTTP 500) — 잠시 뒤 다시 읽기로 다시 해 보세요.');
    expect(T.errorText({ ok: false, s: 500, j: null, e: new Error('/tools/os-security/targets -> 500') })).not.toMatch(/->|\/tools/);
    expect(T.errorText({ ok: false, s: 503, j: { error: 'ossec-unavailable' }, e: new Error('x') })).toBe('보안 서비스가 응답하지 않습니다');
    expect(T.errorText({ status: 0, body: { message: 'Failed to fetch' } })).toBe('Failed to fetch');
    for (const x of [{ ok: false, s: undefined, j: null, e: {} }, {}, null, undefined]) expect(T.errorText(x)).not.toMatch(/object Object/);
    // 반증 10회차 W10-2: 실제 401 은 상태 없는 Error(api.js 의 글)로 닿는다 — '연결이 끊겼습니다' 가 아니라 세션이 바뀌었다고(화면이 남는 401 은 그때뿐)
    expect(T.errorText({ ok: false, s: undefined, j: null, e: new Error(T.API_401_MESSAGE) })).toBe(T.SESSION_CHANGED_TEXT);
    expect(T.errorText(new Error(T.API_401_MESSAGE))).toBe(T.SESSION_CHANGED_TEXT);
    expect(T.errorText({ ok: false, s: 500, j: null, e: new Error(T.API_401_MESSAGE) })).toMatch(/HTTP 500/, '상태가 있으면 그 상태의 글');
    expect(T.SESSION_CHANGED_TEXT).not.toMatch(/[`(]/);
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
    // 반증 R16: 보안 서비스 사유가 아닌 503(본문 없음 · 다른 error)은 '보안 서비스 응답 없음' 으로 단정하지 않는다
    expect(T.errorText({ status: 503, body: {} })).not.toMatch(/보안 서비스/);
    expect(T.errorText({ status: 503, body: {} })).toMatch(/HTTP 503/);
    expect(T.errorText({ ok: false, s: 503, j: { error: 'upstream' }, e: new Error('x') })).toMatch(/HTTP 503 · upstream/);
    expect(T.errorText({ ok: false, s: 503, j: { error: 'upstream' }, e: new Error('x') })).not.toMatch(/보안 서비스/);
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
  it('반증 2회차 — 생존 변이를 잡는 갈래(회차 꼬리 · 사유별 글 · 오류 글 · 건너뜀)', () => {
    // T11: 다른 회차가 돌고 있으면 그 수를 끝나지 않은 마지막 회차에 붙이지 않는다
    expect(T.lastRunTail({ id: 'r1', finished: null, done: 0, planned: 9 }, { id: 'r2', done: 3, planned: 7 })).toBe(' · 끝 기록 없음(중단됐거나 진행 중)');
    expect(T.lastRunTail({ id: 'r1', finished: null }, { id: null, done: 3, planned: 7 })).toMatch(/끝 기록 없음/);
    // T35: 끝 기록 없는 회차도 대상 수는 붙인다(계획한 수는 시작 때 안다)
    expect(T.headRun({ id: 'r1', started: 1, finished: null, planned: 12 }, null)).toEqual({ label: '마지막 회차 시작(끝 기록 없음)', run: { id: 'r1', started: 1, finished: null, planned: 12 }, tail: ' · 대상 12대' });
    // T18a · T18b · T18c · W20: 사유별 글 — 꺼짐 · Windows · 반쪽을 '설치' 로 부르지 않는다
    expect(T.missingTexts('windows').unknown).toBe('이 서버에서는 쓸 수 없음');
    expect(T.missingTexts('off').unknown).toBe('꺼져 있음');
    expect(T.missingTexts('off').head).toBe('꺼짐');
    expect(T.missingTexts('unit-env').kpi).toBe('설치가 반쪽');
    for (const r of ['off', 'windows', 'unit-env']) {
      const m = T.missingTexts(r);
      for (const v of Object.values(m)) expect(v).not.toMatch(/설치되지 않/);
      expect(m.head).not.toBe('설치');
    }
    // R9: 전체 현황 · 읽는 중 글도 사유마다
    expect(T.missingTexts('off').overview).toMatch(/꺼 두어/);
    expect(T.missingTexts('windows').overview).toMatch(/Windows/);
    expect(T.missingTexts('unit-env').overview).toMatch(/반쪽/);
    expect(T.missingTexts('no-unit').overview).toMatch(/설치되지 않아/);
    for (const r of ['off', 'windows', 'unit-env']) expect(T.missingTexts(r).overview).not.toMatch(/서비스가 없어|응답하지/);
    // T16 · T39: 사유 갈래
    expect(T.installWhyText({ why: 'port' })).toMatch(/포탈 포트를 읽지 못해/);
    expect(T.notInstalledAction('unit-env')).toMatch(/OSSEC_DIR/);
    expect(T.notInstalledAction('unit-env')).not.toBe(T.notInstalledAction('no-unit'));
    // T3a · T3b: 시한(408) · 상태 0(연결 끊김) 은 연결 문제
    expect(T.errorText({ ok: false, s: 408, j: null, e: new Error('x') })).toBe(T.NETWORK_ERROR_TEXT);
    expect(T.errorText({ ok: false, s: 0, j: null, e: new Error('x') })).toBe(T.NETWORK_ERROR_TEXT);
    // T34: 모르는 범위 밖 사유는 '설정에서 껐습니다' 가 아니라 인벤토리 글
    expect(T.goneText('zzz', '')).toMatch(/인벤토리에 없거나/);
    expect(T.goneText('zzz', '')).not.toMatch(/설정에서/);
    expect(T.goneText('inventory', '—')).not.toMatch(/\(확인/);
    // T38 · R15: 모르는 건너뜀 칸은 칸 이름 그대로가 아니라 '기타 N' 으로 합친다
    expect(T.skippedText({ system: 42, excluded: 3, zzzNewKey: 7, yyy: 2 })).toBe('시스템 VM(vCLS) 42 · 뺀 대상 3 · 기타 9');
    expect(T.skippedText({ zzzNewKey: 7 })).not.toMatch(/zzz/);
    expect(T.skippedText({ zzzNewKey: 0, off: 1 })).toBe('끈 vCenter 1');
    expect(T.skippedText({ toString: 5 })).toBe('기타 5', '원형의 이름도 모르는 칸');
  });
  it('반증 R8 · R9 · 새 응답 칸 — 판 다름 · 쓸 수 없는 사유 한 줄 · 점수 없음', () => {
    const vm = { error: 'ossec-unavailable', code: 'version-mismatch', message: '포탈과 보안 서비스의 판이 다릅니다 — 둘 다 다시 시작하세요' };
    expect(T.isVersionMismatch(vm)).toBe(true);
    expect(T.isVersionMismatch({ error: 'ossec-unavailable', code: 'timeout' })).toBe(false);
    expect(T.isVersionMismatch(null)).toBe(false);
    expect(T.isVersionMismatch({ code: 'version-mismatch' })).toBe(false, '보안 서비스 사유(error)가 아닌 본문의 code 는 보지 않는다(P16)');
    expect(T.downText(vm)).toBe('포탈과 보안 서비스의 판이 다릅니다 — 둘 다 다시 시작하세요.');
    expect(T.downText({ error: 'ossec-unavailable', code: 'version-mismatch' })).toBe(`${T.VERSION_MISMATCH_TEXT}.`);
    expect(T.downText({ error: 'ossec-unavailable', code: 'timeout', message: 'x' })).toBe('보안 서비스가 응답하지 않습니다.');
    expect(T.downText({ error: 'ossec-not-installed', reason: 'off' })).toBe(T.missingTexts('off').overview);
    expect(T.downText({ error: 'ossec-not-installed', reason: 'unit-env' })).toMatch(/반쪽/);
    expect(T.downText(null)).toBe('');
    for (const d of [vm, { error: 'ossec-not-installed', reason: 'windows' }, { error: 'ossec-unavailable' }]) expect(T.downText(d).includes('`')).toBe(false);
    // 새 칸 noScore — 0 보다 클 때만 · 없는 옛 응답이면 아무것도 더하지 않는다(0 으로 채우지 않는다)
    expect(T.noScoreText(3)).toBe(' · 판정할 항목 없음 3대(예외 · 해당 없음뿐)');
    for (const v of [0, undefined, null, '', 'x', -1]) expect(T.noScoreText(v)).toBe('');
  });
  it('반증 3회차 W3-8 · W3-9 — 건너뜀 글은 한 함수 · 대상 하나 요청의 409 는 그 대상의 사유 · /service 의 판 다름', () => {
    const sk = { off: 0, notSelected: 0, excluded: 0, excludedExpired: 0, notCollectable: 0, notRequested: 5630, delegated: 0, system: 2 };
    // 대상 하나 요청 · 후보에 없음 — '요청하지 않음 5630'(다른 VM 수)을 싣지 않고 사실 문구
    const t = T.noTargetsText({ error: 'no-targets', skipped: sk }, 1);
    expect(t).toBe('점검할 대상이 없습니다 — 요청한 대상이 지금 점검 후보에 없습니다(인벤토리에 없음 · 템플릿 · 직접 수집하지 않는 vCenter · 시스템 VM)');
    expect(t).not.toMatch(/5630|5,630|요청하지/);
    // 대상 하나 요청 · 그 대상이 끈 vCenter
    expect(T.noTargetsText({ skipped: { ...sk, off: 1 } }, 1)).toBe('점검할 대상이 없습니다 — 건너뜀: 끈 vCenter 1');
    expect(T.noTargetsText({ skipped: { ...sk, excluded: 1 } }, 2)).toBe('점검할 대상이 없습니다 — 건너뜀: 뺀 대상 1 · 점검 후보에 없음(인벤토리에 없음 · 템플릿 · 직접 수집하지 않는 vCenter · 시스템 VM) 1');
    expect(T.noTargetsText({ skipped: sk }, 3)).toMatch(/요청한 3대가 모두/);
    // 전 대상 점검의 409 — 화면 낱말 · 쉼표(202 와 같은 함수)
    expect(T.noTargetsText({ skipped: { off: 1200, notRequested: 0, excluded: 3 } }, null)).toBe('점검할 대상이 없습니다 — 건너뜀: 끈 vCenter 1,200 · 뺀 대상 3');
    expect(T.noTargetsText({ message: '서버 글' }, 1)).toBeNull();
    // 202 — 대상 하나면 다른 VM 수를 싣지 않음 · 전 대상이면 쉼표
    expect(T.runStartedText({ planned: 1, skipped: sk }, 1)).toBe('점검을 시작했습니다 — 대상 1대');
    expect(T.runStartedText({ planned: 4797, skipped: { notCollectable: 833, system: 2 } }, null)).toBe('점검을 시작했습니다 — 대상 4,797대 · 건너뜀: 꺼진 VM 833 · 시스템 VM(vCLS) 2');
    expect(T.runStartedText({ planned: null }, null)).toBe('점검을 시작했습니다 — 대상 —');
    expect(T.runSkipText({ excluded: 1 }, { requested: 2, planned: 1 })).toBe('뺀 대상 1');
    expect(T.runSkipText({ notRequested: 9 }, { requested: 1, planned: 1 })).toBe('');
    // /service 실패 본문의 판 다름
    expect(T.svcVersionMismatch({ up: false, error: 'ossec-unavailable', code: 'version-mismatch' })).toBe(true);
    expect(T.svcVersionMismatch({ up: true, error: 'ossec-unavailable', code: 'version-mismatch' })).toBe(false);
    expect(T.svcVersionMismatch({ up: false, error: 'ossec-unavailable', code: 'timeout' })).toBe(false);
    expect(T.svcVersionMismatch(null)).toBe(false);
    expect(T.RELOADING_TEXT.includes('`')).toBe(false);
  });
  it('반증 4회차 W4-5 — 같은 id 는 한 번 · 글자 planned · 서버의 새 사유 칸이면 후보에 없음으로 단정하지 않음', () => {
    expect(T.requestedCount(['a', 'a'])).toBe(1);
    expect(T.requestedCount(['a', 'b', '', null])).toBe(2);
    expect(T.requestedCount(null)).toBeNull();
    // 같은 id 두 번 · planned 1 → 후보에 없음 없음
    expect(T.runStartedText({ planned: 1, skipped: { notRequested: 9 } }, T.requestedCount(['a', 'a']))).toBe('점검을 시작했습니다 — 대상 1대');
    // 글자 planned — 대상 수와 '후보에 없음' 계산이 같은 읽기(1)를 쓴다 · 수가 아니면 둘 다 하지 않는다
    expect(T.runStartedText({ planned: '1', skipped: { notRequested: 9 } }, 1)).toBe('점검을 시작했습니다 — 대상 1대');
    expect(T.runStartedText({ planned: 'x', skipped: { notRequested: 9 } }, 1)).toBe('점검을 시작했습니다 — 대상 —');
    expect(T.runStartedText({ planned: 1.5, skipped: {} }, 2)).toBe('점검을 시작했습니다 — 대상 —');
    expect(T.runSkipText({ notRequested: 9 }, { requested: 1, planned: null })).toBe('');
    // 서버의 새 사유 칸 — 409 는 서버 글로(null) · 202 는 '기타 N' 으로 싣고 후보에 없음을 계산하지 않음
    expect(T.noTargetsText({ skipped: { notRequested: 9, zzzNew: 1 } }, 1)).toBeNull();
    expect(T.runSkipText({ zzzNew: 1, notRequested: 9 }, { requested: 2, planned: 0 })).toBe('기타 1');
    // 괄호에 템플릿(서버 buildCandidates 가 후보에서 뺌)
    expect(T.noTargetsText({ skipped: { notRequested: 9 } }, 1)).toMatch(/인벤토리에 없음 · 템플릿 · 직접 수집하지 않는 vCenter · 시스템 VM/);
  });
  it('반증 7 · 8회차 — 이미 끝난 회차를 가리킨 알림의 글(시작 · 409 잇는 꼴이 다름)', () => {
    expect(T.endedLine('점검을 시작했습니다', 'run')).toBe('점검을 시작했습니다 · 그 회차는 그 사이 끝났습니다');
    expect(T.endedLine('점검이 이미 돌고 있습니다', 'busy')).toBe('점검이 이미 돌고 있습니다 — 그 회차는 그 사이 끝났습니다');
    expect(T.endedLine('x', 'run').includes('`')).toBe(false);
  });
});

describe('반증 10회차 화면(W2) — 정지 대상 다시 시도 · 판정 기준 시각 · 지난 예외 정리 · 진단 · 멈춘 회차', () => {
  const fmt = (t) => `T${t}`;
  it('정지 대상도 다시 시도 — 고른 동안만 글 · 계정을 고친 뒤 · 잠금 위험 · 백틱 없음', () => {
    expect(T.retryStoppedText(false)).toBe('');
    const on = T.retryStoppedText(true);
    expect(on).toMatch(/맨 뒤에 시도/);
    expect(on).toMatch(/계정을 고친 뒤/);
    expect(on).toMatch(/잠길 수/);
    expect(on.includes('`')).toBe(false);
  });
  it('지원 종료 판정 기준 시각 — 값이 없으면 지어내지 않음 · 점검 시각과 같으면 줄 없음', () => {
    expect(T.lifeBasisText(null, fmt)).toBe('');
    expect(T.lifeBasisText(0, fmt)).toBe('');
    expect(T.lifeBasisText(1_800_000_000_000, fmt)).toMatch(/T1800000000000/);
    expect(T.itemBasisText(undefined, 5, fmt)).toBe(null);
    expect(T.itemBasisText(5, 5, fmt)).toBe(null);
    expect(T.itemBasisText(9, 5, fmt)).toMatch(/^T9 기준 — .*점검 T5 때의 값/);
    expect(T.itemBasisText(9, null, fmt)).toMatch(/점검 — 때의 값/);
  });
  it('지난 예외 정리 — 0 · 없음이면 빈 글 · 보관 일수는 서버 값(없으면 숫자를 박지 않음)', () => {
    expect(T.prunedText(0, 30)).toBe('');
    expect(T.prunedText(undefined, 30)).toBe('');
    expect(T.prunedText(3, 30)).toBe(' · 기한이 지난 지 30일이 넘은 예외 3건을 지웠습니다(감사 로그에 지운 수)');
    expect(T.prunedText(3, undefined)).not.toMatch(/\d+일/);
    expect(T.expiredKeepText(45)).toMatch(/45일이 넘은/);
    expect(T.expiredKeepText(null)).not.toMatch(/\d+일/);
  });
  it('서비스 진단 — 관리자 판본에만 있는 칸 · 둘 다 없으면 null · 끊음 · 시한 · 오류가 있으면 warn', () => {
    expect(T.svcDiagText(null, fmt)).toBe(null);
    expect(T.svcDiagText({ uptimeMs: 1 }, fmt)).toBe(null);
    const calm = T.svcDiagText({ conn: { max: 96, open: 2, peakOpen: 40, waited: 0, peakWaiting: 0, refused: 0, waitTimeouts: 0, readFails: 0 }, errors: { count: 0, lastAt: null } }, fmt);
    expect(calm.tone).toBe('muted');
    expect(calm.text).toMatch(/연결 2 \/ 상한 96\(가장 많을 때 40\)/);
    expect(calm.text).not.toMatch(/마지막/);
    const hot = T.svcDiagText({ conn: { max: 96, open: 96, peakOpen: 96, waited: 12, peakWaiting: 5, refused: 1, waitTimeouts: 0, readFails: 0 }, errors: { count: 2, lastAt: 7, lastWhere: 'query', lastCode: 'SQLITE_BUSY' } }, fmt);
    expect(hot.tone).toBe('warn');
    expect(hot.text).toMatch(/넘쳐 끊음 1회/);
    expect(hot.text).toMatch(/뜻밖의 오류 2건\(마지막 T7 · query · SQLITE_BUSY/);
    expect(T.svcDiagText({ errors: { count: 1, lastAt: null } }, fmt).tone).toBe('warn');
    expect(T.svcDiagText({ conn: { max: 'x' } }, fmt).text).toMatch(/상한 —/);
  });
  it('멈춘 회차(cut) — 끝 기록이 있어도 밝힌다 · 끝까지 돈 회차 · 옛 응답(cut 없음)은 그대로', () => {
    expect(T.lastRunTail({ id: 'r', finished: 5, done: 3, planned: 9, cut: true }, null)).toBe(' · 3 / 9대 · 끝까지 돌지 못하고 멈춘 회차');
    expect(T.lastRunTail({ id: 'r', finished: 5, done: 9, planned: 9, cut: false }, null)).toBe(' · 9 / 9대');
    expect(T.lastRunTail({ id: 'r', finished: 5, done: 9, planned: 9 }, null)).toBe(' · 9 / 9대');
  });
});

describe('설치 안내 — 반증 10회차 I(단위가 못 보는 경로 · 공유 위 폴더)', () => {
  it('prefix-hidden — 명령 대신 사유 · 공유 위 폴더 — 멈춤 · 우회 인자를 사실대로 · 백틱 없음', () => {
    const t = T.installWhyText({ why: 'prefix-hidden', prefix: '/home/u/vp' });
    expect(t).toMatch(/\/home\/u\/vp/);
    expect(t).toMatch(/ProtectHome/);
    const s = T.sharedParentText('/data/vp');
    expect(s).toMatch(/^\/data\/vp 를/);
    expect(s).toMatch(/--allow-shared-parent/);
    expect(s).toMatch(/아무것도 바꾸지 않고 멈추/);
    expect(T.sharedParentText(null)).toMatch(/^설치 폴더를 찾아가는/);
    expect((t + s).includes('`')).toBe(false);
  });
});

describe('반증 11회차 화면 글(W11-1 · W11-3 · W11-4 · W11-6 · W11-7)', () => {
  const fmt = (t) => `T${t}`;
  // 반증 12회차 W12-1: 푸는 때가 '서버가 이 선택을 실은 회차를 시작하면' 으로 바뀌었다(예전 기대값 '시작되면 이 선택은 풀립니다' 는 202 만 보던 11회차 판의 글)
  it('W11-1 · W12-1 정지 대상 글 — 다음 전체 점검 한 번만 · 서버가 이 선택을 실은 회차를 시작하면 풀린다 · 결과를 모르면 그 사실(예전: \'이번 전체 점검\' — 상태는 남았다)', () => {
    const on = T.retryStoppedText(true);
    expect(on).toMatch(/다음 전체 ‘지금 점검’ 한 번만/);
    expect(on).toMatch(/서버가 이 선택을 실은 회차를 시작하면 풀립니다/);
    expect(on).not.toMatch(/이번 전체 점검|응답을 받지 못해/);
    expect(on.includes('`')).toBe(false);
    const wait = T.retryStoppedText(true, true);
    expect(wait).toMatch(/앞서 보낸 지금 점검의 응답을 받지 못해 이 선택이 실렸는지 아직 모릅니다 — 서버가 그 회차를 보이면 풀립니다\. 계정을 고친 뒤/);
    expect(wait).toMatch(/계정을 고친 뒤/);
    expect(wait.includes('`')).toBe(false);
    expect(T.retryStoppedText(false, true)).toBe('');
    // 시한까지 증거가 없어 기다림을 내림(메인 결정 2026-12-13 — P4) — 읽힌 응답이 그 회차를 보이지 않음 · 하나도 읽지 못함 · 시간 숫자 없음
    const unseen = T.retryStoppedText(true, false, 'unseen');
    expect(unseen).toMatch(/앞서 보낸 지금 점검은 이 선택을 실은 회차가 서버에 보이지 않아 회차를 시작하지 않은 것으로 보입니다\(확인 못 함\) — 선택은 그대로 두었습니다\./);
    const unread = T.retryStoppedText(true, false, 'unread');
    expect(unread).toMatch(/앞서 보낸 지금 점검이 이 선택을 실은 회차를 시작했는지 진행 상태를 읽지 못해 확인하지 못했습니다 — 선택은 그대로 두었습니다/);
    expect(unread).not.toMatch(/보입니다/);
    for (const t of [unseen, unread, wait]) { expect(t).not.toMatch(/\d+\s*(초|분|시간)/); expect(t.includes('`')).toBe(false); }
    expect(T.retryStoppedText(true, false, true)).toBe(T.retryStoppedText(true));   // 갈래가 아닌 값은 글이 없다
    expect(T.retryStoppedText(true, true, 'unseen')).toBe(wait);                    // 기다리는 중이 먼저
  });
  it('W12-2 결과를 모르는 쓰기의 글 — 넘긴 응답 · 알아볼 수 없는 2xx 는 \'모릅니다 — 다시 읽기로 확인\' · 성공 글 없음 · 그 밖은 읽기와 같은 errorText', () => {
    expect(T.writeUnknownText(200, true, '저장됐는지')).toBe('요청이 다른 주소로 넘겨져(HTTP 200) 저장됐는지 모릅니다 — 다시 읽기로 지금 값을 확인하세요.');
    expect(T.writeUnknownText(200, false, '점검을 시작했는지')).toBe('응답을 알아볼 수 없어(HTTP 200) 점검을 시작했는지 모릅니다 — 다시 읽기로 지금 값을 확인하세요.');
    expect(T.writeUnknownText(0, false, '저장됐는지')).toBe('응답이 늦거나 연결이 끊겨 저장됐는지 모릅니다 — 다시 읽기로 지금 값을 확인하세요.');
    expect(T.writeUnknownText(undefined, false, 'x')).toMatch(/^응답이 늦거나 연결이 끊겨 x 모릅니다/);
    expect(T.writeUnknownText(0, true, 'x')).toMatch(/^요청이 다른 주소로 넘겨져\(HTTP 0\)/);
    expect(T.writeFailText({ status: 200, data: { ok: true, config: { rev: 2 } }, redirected: true }, 'unknown', '저장됐는지')).toMatch(/^요청이 다른 주소로 넘겨져\(HTTP 200\) 저장됐는지 모릅니다/);
    expect(T.writeFailText({ status: 200, data: null }, 'unknown', '저장됐는지')).toMatch(/^응답을 알아볼 수 없어\(HTTP 200\)/);
    // 넘긴 곳의 답이 2xx 가 아니어도(303 → 같은 주소의 GET 이 404 — 지금 점검) 그 쓰기의 답이 아니다 — 서버 글(errorText)이 아니라 결과 모름
    expect(T.writeFailText({ status: 404, data: { ok: false, error: 'not-found' }, redirected: true }, 'unknown', '점검을 시작했는지')).toBe('요청이 다른 주소로 넘겨져(HTTP 404) 점검을 시작했는지 모릅니다 — 다시 읽기로 지금 값을 확인하세요.');
    // 답이 없으면 '다시 해 보세요'(읽기의 연결 실패 글)가 아니라 모른다는 글 — 서버에 닿았으면 두 번 쓴다 · 앞단 408 · 502 · 504 도 같은 까닭 ·
    // 그 밖의 5xx 는 처리 도중 오류(서버 글을 곁들임 — 됐는지 모른다) · 401 은 세션이 바뀐 글 · 거절은 서버 글
    expect(T.writeFailText({ status: 0, data: null }, 'unknown', '점검을 시작했는지')).toBe('응답이 늦거나 연결이 끊겨 점검을 시작했는지 모릅니다 — 다시 읽기로 지금 값을 확인하세요.');
    for (const st of [0, 408, 502, 504]) expect(T.writeFailText({ status: st, data: null }, 'unknown', 'x'), String(st)).toMatch(/^응답이 늦거나 연결이 끊겨 x 모릅니다/);
    expect(T.writeFailText({ status: 0, data: null }, 'unknown', 'x')).not.toMatch(/다시 해 보세요|Failed to fetch/);
    expect(T.writeFailText({ status: 503, data: { error: 'ossec-unavailable', message: '보안 서비스가 응답하지 않습니다' } }, 'unknown', '저장됐는지')).toBe('처리 도중 오류가 나(HTTP 503 · 보안 서비스가 응답하지 않습니다) 저장됐는지 모릅니다 — 다시 읽기로 지금 값을 확인하세요.');
    expect(T.writeFailText({ status: 500, data: { ok: false, error: 'error', message: '보안 서비스 처리 중 오류' } }, 'unknown', '점검을 시작했는지')).toBe('처리 도중 오류가 나(HTTP 500 · 보안 서비스 처리 중 오류) 점검을 시작했는지 모릅니다 — 다시 읽기로 지금 값을 확인하세요.');
    expect(T.writeFailText({ status: 503, data: null }, 'unknown', 'x')).toBe('처리 도중 오류가 나(HTTP 503) x 모릅니다 — 다시 읽기로 지금 값을 확인하세요.');
    expect(T.writeUnknownText(500, false, 'x', 'ㄱ'.repeat(200)).length).toBeLessThan(160);
    // 받지 않은 쓰기(설치 필요 503 — settingsOutcome 'refused')는 읽기와 같은 글
    expect(T.writeFailText({ status: 503, data: { error: 'ossec-not-installed', reason: 'no-unit' } }, 'refused', 'x')).toBe(T.errorText({ status: 503, body: { error: 'ossec-not-installed', reason: 'no-unit' } }));
    expect(T.writeFailText({ status: 401, data: { message: '세션이 만료되었습니다.' } }, 'refused', 'x')).toBe(T.SESSION_CHANGED_TEXT);
    expect(T.writeFailText({ status: 409, data: { ok: false, message: '다른 사람이 먼저 설정을 바꿨습니다' } }, 'refused', 'x')).toBe('다른 사람이 먼저 설정을 바꿨습니다');
    expect(T.writeFailText({ status: 200, data: { ok: false, message: '받지 않았습니다' } }, 'refused', 'x')).toBe('받지 않았습니다');
    for (const t of [T.writeUnknownText(303, true, '저장됐는지'), T.writeFailText({ status: 200, data: null }, 'unknown', '저장됐는지')]) { expect(t).not.toMatch(/저장했습니다|등록했습니다/); expect(t.includes('`')).toBe(false); }
  });
  it('W11-3 다시 판정 주기는 서버 값(limits.lifeRejudgeHours) — 없거나 이상하면 숫자를 쓰지 않는다', () => {
    expect(T.rejudgeEveryText(24)).toBe('24시간마다');
    expect(T.rejudgeEveryText(6)).toBe('6시간마다');
    for (const x of [undefined, null, 0, -24, 1.5, '24', NaN]) expect(T.rejudgeEveryText(x), String(x)).toBe('주기적으로');
    expect(T.lifeBasisText(9, fmt, 12)).toBe(' · 마지막으로 다시 판정한 시각 T9(12시간마다 그때 시각으로 다시 판정)');
    expect(T.lifeBasisText(9, fmt)).toBe(' · 마지막으로 다시 판정한 시각 T9(주기적으로 그때 시각으로 다시 판정)');
    expect(T.itemBasisText(9, 5, fmt, 48)).toBe('T9 기준 — 지원 종료일은 48시간마다 그때 시각으로 다시 판정합니다(읽은 판은 점검 T5 때의 값)');
    expect(T.itemBasisText(9, 5, fmt)).not.toMatch(/\d+시간|하루/);
    for (const s of [T.lifeBasisText(9, fmt), T.itemBasisText(9, 5, fmt)]) expect(s).not.toMatch(/하루 한 번/);
  });
  it('W11-4 401 — 읽기(상태 없는 Error)와 쓰기(status 401)가 한 판정 · 쓰기의 본문 글보다 먼저', () => {
    expect(T.isSessionChanged(401, null)).toBe(true);
    expect(T.isSessionChanged(undefined, new Error(T.API_401_MESSAGE))).toBe(true);
    expect(T.isSessionChanged(undefined, new Error('x'))).toBe(false);
    expect(T.isSessionChanged(403, new Error(T.API_401_MESSAGE))).toBe(false);
    expect(T.errorText({ status: 401, body: { message: '세션이 만료되었습니다.' } })).toBe(T.SESSION_CHANGED_TEXT);
    expect(T.errorText({ status: 401, body: null })).toBe(T.SESSION_CHANGED_TEXT);
    // 다시 읽기 · 저장 · 지금 점검 어디서 봐도 맞는 말(버튼 이름을 박지 않음)
    expect(T.SESSION_CHANGED_TEXT).not.toMatch(/다시 읽기로|로그인하세요/);
  });
  it('W11-6 진단 경고 색 — 넘쳐 끊음 · 기다림 시한 · 요청 읽기 시한 · 뜻밖의 오류가 **하나씩만** 있어도 warn', () => {
    const conn = { max: 96, open: 1, peakOpen: 1, waited: 0, peakWaiting: 0, refused: 0, waitTimeouts: 0, readFails: 0 };
    expect(T.svcDiagText({ conn }, fmt).tone).toBe('muted');
    for (const k of ['refused', 'waitTimeouts', 'readFails']) expect(T.svcDiagText({ conn: { ...conn, [k]: 1 } }, fmt).tone, k).toBe('warn');
    expect(T.svcDiagText({ conn, errors: { count: 1 } }, fmt).tone).toBe('warn');
    expect(T.svcDiagText({ conn, errors: { count: 0 } }, fmt).tone).toBe('muted');
  });
  it('W11-6 진단 글 — 어디서 · 코드 글은 40자에서 자른다 · 음수는 값이 아니다(—) · 마지막 오류 시각 0 은 괄호째 없음', () => {
    const long = 'w'.repeat(60); const code = 'C'.repeat(55);
    const t = T.svcDiagText({ errors: { count: 3, lastAt: 7, lastWhere: long, lastCode: code } }, fmt).text;
    expect(t).toContain(`· ${'w'.repeat(40)} · ${'C'.repeat(40)} — 서비스 로그`);
    expect(t).not.toContain('w'.repeat(41));
    expect(t).not.toContain('C'.repeat(41));
    const neg = T.svcDiagText({ conn: { max: -1, open: -2, peakOpen: 3, waited: -5, peakWaiting: 0, refused: 0, waitTimeouts: 0, readFails: 0 } }, fmt).text;
    expect(neg).toMatch(/연결 — \/ 상한 —\(가장 많을 때 3\)/);
    // 값이 아니면 단위도 없다('—회' 가 아니라 '—')
    expect(neg).toMatch(/상한에 걸려 기다림 —\(한 번에 가장 많이 0\)/);
    expect(neg).not.toMatch(/—[회건]/);
    expect(neg).not.toMatch(/-\d/);
    expect(T.svcDiagText({ errors: { count: 'x' } }, fmt)).toEqual({ tone: 'muted', text: '서비스가 켜진 뒤 — 뜻밖의 오류 —' });
    expect(T.svcDiagText({ conn: { ...{ max: 9 }, refused: '3' } }, fmt).tone).toBe('muted');
    expect(T.svcDiagText({ errors: { count: 1, lastAt: 0, lastWhere: 'q', lastCode: 'E' } }, fmt).text).toBe('서비스가 켜진 뒤 — 뜻밖의 오류 1건');
    expect(T.svcDiagText({ errors: { count: 1, lastAt: 7, lastWhere: 'q', lastCode: 'E' } }, fmt).text).toBe('서비스가 켜진 뒤 — 뜻밖의 오류 1건(마지막 T7 · q · E — 서비스 로그 [ossec])');
  });
  it('W11-6 · W11-7 멈춘 회차 — cut 은 true 만(참스러운 값은 아님) · 머리줄 이름에도 · 대상 수 대신 한 수 / 대상 수', () => {
    for (const cut of [1, 'true', 'yes', {}]) {
      expect(T.lastRunTail({ id: 'r', finished: 5, done: 3, planned: 9, cut }, null), String(cut)).toBe(' · 3 / 9대');
      expect(T.headRun({ id: 'r', finished: 5, done: 3, planned: 9, cut }, null).label, String(cut)).toBe('마지막 회차');
    }
    const h = T.headRun({ id: 'r', started: 1, finished: 5, done: 1200, planned: 4917, cut: true }, null);
    expect(h.label).toBe('마지막 회차(끝까지 돌지 못하고 멈춤)');
    expect(h.tail).toBe(' · 1,200 / 4,917대');
    // 범위 계정(대상 수를 받지 않음)도 이름으로 멈춤을 본다
    expect(T.headRun({ id: 'r', started: 1, finished: 5, cut: true }, null)).toMatchObject({ label: '마지막 회차(끝까지 돌지 못하고 멈춤)', tail: '' });
    // 끝 기록 없는 회차는 cut 이 있어도 그 글(멈춤 이름은 끝 기록이 있을 때)
    expect(T.headRun({ id: 'r', started: 1, finished: null, planned: 9, cut: true }, null).label).toBe('마지막 회차 시작(끝 기록 없음)');
    // 도는 중이면 지금 회차
    expect(T.headRun({ id: 'r', finished: 5, cut: true }, { id: 'n' }).label).toBe('지금 도는 회차 시작');
  });
});

describe('반증 11회차 S11-1 의 화면 몫 — 견준 지난 판정 시각 · 끊긴 회차 · 같은 슬롯 한 번 더(칸이 없는 응답은 지금처럼)', () => {
  const fmt = (t) => `T${t}`;
  it('지난 점검 — 견준 판정의 시각(prevAt)을 괄호로 · 없으면 예전 글 · 점수가 없으면 빈 글(0 은 점수)', () => {
    expect(T.prevScoreText(100, 7, fmt)).toBe(' · 지난 점검 100(T7)');
    expect(T.prevScoreText(100, null, fmt)).toBe(' · 지난 점검 100');
    expect(T.prevScoreText(100, undefined, fmt)).toBe(' · 지난 점검 100');
    expect(T.prevScoreText(100, 0, fmt)).toBe(' · 지난 점검 100');
    expect(T.prevScoreText(100, '7', fmt)).toBe(' · 지난 점검 100');
    expect(T.prevScoreText(0, 7, fmt)).toBe(' · 지난 점검 0(T7)');
    for (const x of [null, undefined, '', 'x']) expect(T.prevScoreText(x, 7, fmt), String(x)).toBe('');
  });
  it('이력 한 칸 — 끊긴 회차 · 지난 점검으로 견준 줄을 밝힌다(true 만 — 참스러운 값 · 칸 없음은 표지 없음)', () => {
    const h = { at: 5, state: 'ok', scoreState: 'ok', score: 83 };
    expect(T.historyEntryText(h, fmt)).toBe('T5 83');
    expect(T.historyEntryText({ ...h, cut: true }, fmt)).toBe('T5 83(끊긴 회차)');
    expect(T.historyEntryText({ ...h, basis: true }, fmt)).toBe('T5 83(지난 점검으로 견줌)');
    expect(T.historyEntryText({ ...h, cut: true, basis: true }, fmt)).toBe('T5 83(끊긴 회차 · 지난 점검으로 견줌)');
    for (const v of [1, 'true', {}, false, null]) expect(T.historyEntryText({ ...h, cut: v, basis: v }, fmt), String(v)).toBe('T5 83');
    expect(T.historyEntryText({ at: 5, state: 'unread', cut: true }, fmt)).toBe('T5 못 읽음(끊긴 회차)');
    expect(T.historyEntryText(null, fmt)).toBe('—');
    expect((T.historyEntryText({ ...h, cut: true, basis: true }, fmt)).includes('`')).toBe(false);
    // 반증 12회차(S12-1 — S 가 넘김): 지금 결과가 못 읽음 · 겹침이면 그 줄은 견준 판정이 아니라 알려진 지난 판정(가장 새 판정 — 끊긴 회차일 수 있다)
    expect(T.historyEntryText({ ...h, cut: true, basis: true }, fmt, false)).toBe('T5 83(끊긴 회차 · 알려진 지난 판정)');
    expect(T.historyEntryText({ ...h, basis: true }, fmt, false)).toBe('T5 83(알려진 지난 판정)');
    expect(T.historyEntryText({ ...h, cut: true }, fmt, false)).toBe('T5 83(끊긴 회차)');
    expect(T.historyEntryText({ ...h, cut: true, basis: true }, fmt, true)).toBe('T5 83(끊긴 회차 · 지난 점검으로 견줌)');
  });
  it('같은 슬롯 한 번 더(resumeOf) — 마지막 회차 줄 꼬리 · 칸이 없거나 빈 값이면 없음', () => {
    expect(T.resumeText({ id: 'r7', resumeOf: 'r6' })).toMatch(/^ · 끊긴 앞 회차를 같은 슬롯에서 다시 돈 회차\(지난 점검 대비는 끊긴 회차를 건너뛰고 그 앞 판정과 견줌\)$/);
    for (const v of [undefined, null, '', 6, true]) expect(T.resumeText({ id: 'r7', resumeOf: v }), String(v)).toBe('');
    expect(T.resumeText(null)).toBe('');
    // 반증 12회차 판독: 그 회차가 지금 도는 회차(진행 띠와 같은 값)이면 '다시 도는' — 끝났거나 다른 회차가 돌면 '다시 돈'(lastRunTail 의 '진행 중' 과 같은 판정)
    expect(T.resumeText({ id: 'r7', resumeOf: 'r6', finished: null }, { id: 'r7', done: 12 })).toMatch(/^ · 끊긴 앞 회차를 같은 슬롯에서 다시 도는 회차\(/);
    expect(T.resumeText({ id: 'r7', resumeOf: 'r6', finished: 5 }, { id: 'r7' })).toMatch(/다시 돈 회차/);
    expect(T.resumeText({ id: 'r7', resumeOf: 'r6' }, { id: 'r8' })).toMatch(/다시 돈 회차/);
    expect(T.resumeText({ id: 'r7', resumeOf: 'r6' }, { id: null })).toMatch(/다시 돈 회차/);
    // lastRunTail 과 같은 판정 — '진행 중' 이면 '다시 도는'
    const lr = { id: 'r7', resumeOf: 'r6', planned: 100 };
    expect(T.lastRunTail(lr, { id: 'r7', planned: 100, done: 12 })).toMatch(/진행 중$/);
  });
});


describe('반증 13회차 화면 글 — W13-3 모름 알림 확인 · W13-4 주기 설정 견줌 · 사용자 결정 3 회차 표지', () => {
  const fmt = (t) => `@${t}`;
  it('결정 3 — 정지 대상도 시도 표지는 서버 값 true 만(false · 칸 없음 · 참스러운 값은 지금처럼) · 띠 · 지금 회차 머리가 같은 말', () => {
    expect(T.RETRY_MARK).toBe('정지 대상도 시도');
    expect(T.retryTail(true)).toBe(' · 정지 대상도 시도');
    for (const v of [false, undefined, null, 1, 'true']) expect(T.retryTail(v), String(v)).toBe('');
    const run = { id: 'r5', trigger: 'manual', started: 7, planned: 100, done: 3 };
    const on = T.runStateText({ kind: 'run', id: 'r5', run: { ...run, retryStopped: true }, src: 'svc', at: 9, stale: false, failing: false, denied: false }, fmt);
    expect(on.band).toBe('점검 중 · 수동 · 정지 대상도 시도 · 시작 @7 · 3 / 100대');
    expect(on.head).toBe('지금 도는 회차 시작 @7 · 수동 · 정지 대상도 시도');
    const off = T.runStateText({ kind: 'run', id: 'r5', run: { ...run, retryStopped: false }, src: 'svc', at: 9, stale: false, failing: false, denied: false }, fmt);
    expect([off.band, off.head]).toEqual(['점검 중 · 수동 · 시작 @7 · 3 / 100대', '지금 도는 회차 시작 @7 · 수동']);
    const none = T.runStateText({ kind: 'run', id: 'r5', run, src: 'svc', at: 9, stale: false, failing: false, denied: false }, fmt);
    expect(none.band).toBe(off.band);
  });
  it('W13-3 — 결과를 모르던 점검 요청(전체 · 대상 하나)을 서버가 시작한 것을 확인한 글 · 선택을 푼 사건이면 그 사실을 · 백틱 없음', () => {
    expect(T.runSeenText(true)).toBe('응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다 — 정지 대상도 다시 시도를 실은 회차라 선택을 풀었습니다.');
    expect(T.runSeenText(false)).toBe('응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다.');
    expect(T.runSeenText(true)).not.toMatch(/`|모릅니다/);
    // 반증 14회차 W14-3 — held 요청이면 그 사실을 보낸 때의 일로 끝에 남긴다(released 와 함께여도)
    expect(T.runSeenText(false, true)).toBe('응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다. 이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(보낸 때에는 앞서 보낸 지금 점검이 그 선택을 실었는지 몰랐습니다).');
    expect(T.runSeenText(true, true)).toBe('응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다 — 정지 대상도 다시 시도를 실은 회차라 선택을 풀었습니다. 이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(보낸 때에는 앞서 보낸 지금 점검이 그 선택을 실었는지 몰랐습니다).');
    expect(T.runSeenText(false, true)).not.toMatch(/`|아직 모름/);
  });
  it('W14-1 사용자 결정(16회차) — 기억의 시간 상한이 지나 선택을 내린 글은 결정의 글 그대로 · \'하루\' 는 그 상한(24시간)의 말이다(상한을 바꾸면 이 시험이 먼저 깨진다)', () => {
    expect(T.PICK_AGED_TEXT).toBe('하루가 지나 선택을 내렸습니다 — 필요하면 다시 고르세요');
    expect(WATCH_TTL).toBe(24 * 3_600_000);
    expect(T.PICK_AGED_TEXT).not.toMatch(/`|\d/);
  });
  it('W16-1(반증 16회차) — 내린 뒤 그 선택을 실은 내 회차가 보였으면 내린 글 · 확인 글이 그 사실과 \'다시 실으면 한 번 더\' 를 말한다(내림은 결정 그대로 · 다시 고르기를 권하지 않음)', () => {
    expect(T.pickAgedText(true)).toBe('하루가 지나 선택을 내렸습니다 — 서버가 이 선택을 실은 회차를 보였습니다(앞서 보낸 지금 점검이 정지 대상도 시도하는 회차를 시작했습니다). 다시 고르면 다음 전체 ‘지금 점검’ 이 정지 대상을 한 번 더 시도합니다 — 계정을 고친 뒤에 고르세요');
    expect(T.pickAgedText(true).startsWith('하루가 지나 선택을 내렸습니다 — ')).toBe(true);   // 결정의 머리 그대로
    expect(T.pickAgedText(true)).not.toMatch(/필요하면 다시 고르세요|이미 시도했습니다|`|\d/);
    // 참이 아니면(칸 없음 · 참스러운 값) 결정의 글 그대로
    for (const v of [false, undefined, null, 1, 'true']) expect(T.pickAgedText(v), String(v)).toBe(T.PICK_AGED_TEXT);
    // 확인 글 — 풀지 않은 사건(carried)이면 그 회차가 선택을 실었다는 사실 · 풀었으면 풂 글이 먼저 · held 꼬리는 그대로
    expect(T.runSeenText(false, false, true)).toBe('응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다 — 정지 대상도 다시 시도를 실은 회차입니다(그 회차가 정지 대상도 시도합니다 — 다시 실으면 한 번 더 시도합니다).');
    expect(T.runSeenText(true, false, true)).toBe(T.runSeenText(true));
    expect(T.runSeenText(false, false, false)).toBe(T.runSeenText(false));
    expect(T.runSeenText(false, false, true)).not.toMatch(/`|\d|이미 시도했습니다|모릅니다/);
  });
  it('메인 결정 ② — 결과를 모르는 선택 POST 가 있는 동안(held) 선택 글의 머리는 \'싣지 않습니다\' · 결과 글 끝 · 그 밖은 예전 글 그대로', () => {
    const held = T.retryStoppedText(true, true, false, true);
    expect(held.startsWith('정지 대상도 다시 시도 — 고른 상태이지만, 앞서 이 선택을 실어 보낸 지금 점검의 결과를 확인할 때까지 누르는 전체 ‘지금 점검’ 에는 싣지 않습니다(')).toBe(true);
    expect(held).toMatch(/선택을 풀었다가 다시 고르세요\)\. 앞서 보낸 지금 점검의 응답을 받지 못해 이 선택이 실렸는지 아직 모릅니다/);
    expect(held).not.toMatch(/한 번만 게스트 계정 거부로 멈춘 VM 도 맨 뒤에 시도합니다|`/);
    expect(T.retryStoppedText(true, false, 'unseen', true)).toMatch(/에는 싣지 않습니다.*시작하지 않은 것으로 보입니다\(확인 못 함\)/);
    expect(T.retryStoppedText(true, false, false, false)).toMatch(/^정지 대상도 다시 시도 — 누르는 다음 전체 ‘지금 점검’ 한 번만/);
    expect(T.retryStoppedText(false, true, 'unread', true)).toBe('');
    expect(T.heldLine('점검을 시작했습니다 — 대상 1대')).toBe('점검을 시작했습니다 — 대상 1대 · 이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(앞서 보낸 지금 점검이 그 선택을 실었는지 아직 모름)');
    expect(T.heldLine('… 모릅니다 — 다시 읽기로 지금 값을 확인하세요.')).toBe('… 모릅니다 — 다시 읽기로 지금 값을 확인하세요. 이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(앞서 보낸 지금 점검이 그 선택을 실었는지 아직 모름).');
  });
  it('W13-4 — 주기 설정 저장값 한 줄(머리에 없는 동시에 점검 · 대상 하나 시한까지) · 값이 없으면 단위 없이 — · 같음 · 다름 글(다르면 저장되지 않았다고 단정하지 않음)', () => {
    const cfg = { enabled: true, schedule: { weekday: 2, hour: 3 }, concurrency: 4, targetTimeoutSec: 120 };
    expect(T.schedValueText(cfg, 540)).toBe('자동 점검 켜짐 · 화요일 03시(한국 시각) · 동시에 점검 4 · 대상 하나 시한 120초');
    expect(T.schedValueText({ ...cfg, enabled: false }, 540)).toBe('자동 점검 꺼짐 · 화요일 03시(한국 시각) · 동시에 점검 4 · 대상 하나 시한 120초');
    expect(T.schedValueText({ schedule: { weekday: 9, hour: 25 } }, 0)).toBe('자동 점검 — · — —(포탈 시각 UTC+0) · 동시에 점검 — · 대상 하나 시한 —');
    expect(T.schedValueText(null, 540)).toBe('자동 점검 — · — —(한국 시각) · 동시에 점검 — · 대상 하나 시한 —');
    expect(T.schedSettledText('same')).toBe('다시 읽은 서버 값이 보낸 주기 점검 설정과 같습니다 — 저장돼 있습니다.');
    expect(T.schedSettledText('same', { later: true })).toBe('다시 읽은 서버 값이 보낸 주기 점검 설정과 같습니다 — 저장돼 있습니다. 그 뒤에 고친 칸은 아직 저장하지 않았습니다.');
    const diff = T.schedSettledText('differs', { cfg, offsetMin: 540 });
    expect(diff).toBe('다시 읽은 서버 값이 보낸 주기 점검 설정과 다릅니다 — 지금 서버 값: 자동 점검 켜짐 · 화요일 03시(한국 시각) · 동시에 점검 4 · 대상 하나 시한 120초. 칸은 고친 값 그대로입니다(저장하지 않은 바꿈).');
    expect(diff).not.toMatch(/저장되지 않았|`/);
  });
});
