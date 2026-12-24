/**
 * focusMonAuditInstallText.js — 디스크 점검 프로그램 **자동 설치 · 설치 디렉터리**의 글 · 판정(v3.17.0 · 사용자 "디스크 점검하는 프로그램을 자동으로 설치하는 기능 추가" ·
 * "설치 디렉터리를 사전에 사용자가 지정하는 기능 추가" · 시안 ⑱ · docs/design/focus-mon/README.md §21).
 *
 *  · 디렉터리 판정 `dirIssue` 는 서버 `focusmon/audit/bundle.js dirIssue` 와 **같은 규칙**(서버 시험이 같은 입력으로 대조한다) — 입력하는 동안 바로 알려 주려는 것이고,
 *    저장 · 설치 때 서버가 다시 판정한다(화면 판정을 믿지 않는다).
 *  · 설치 계정 상태 · 결과 까닭 글은 서버 상태 이름(CRED_STATES · INSTALL_CODES · INSTALL_FAILS)과 1:1(서버 시험 대조).
 */
import { whenText } from './focusMonAuditText.js';

export const DASH = '—';
export const DIR_MAX = 120;
export const DIR_DEPTH_MIN = 2;
export const DIR_DEPTH_MAX = 8;
export const DIR_DENY = Object.freeze(['/tmp', '/var/tmp', '/dev', '/proc', '/sys', '/run', '/home', '/root', '/boot', '/mnt', '/media',
  '/etc', '/var/spool', '/var/log', '/var/cache', '/var/lib', '/var/run', '/bin', '/sbin', '/lib', '/lib64', '/usr/bin', '/usr/sbin', '/usr/lib', '/usr/lib64', '/usr/libexec', '/usr/share', '/usr/include', '/usr/src', '/lost+found']);
export const DIR_ISSUE_TEXT = Object.freeze({
  'not-string': '디렉터리는 글자여야 합니다.',
  'too-long': `${DIR_MAX}자를 넘습니다.`,
  'not-absolute': '절대 경로(/ 로 시작)만 됩니다.',
  'bad-char': '쓸 수 있는 글자는 영문 · 숫자 · . _ - / 입니다(공백 · 따옴표 · $ · ; · 한글은 안 됩니다).',
  'trailing-slash': '끝의 / 는 빼 주세요.',
  'empty-segment': '/ 가 겹쳤습니다.',
  'dot-segment': '. 과 .. 은 쓸 수 없습니다.',
  'dash-segment': '이름이 - 로 시작할 수 없습니다.',
  'too-shallow': '최상위 바로 아래 한 칸(/opt 같은 곳)에는 둘 수 없습니다 — 전용 폴더를 한 칸 더 두세요.',
  'too-deep': `${DIR_DEPTH_MAX}칸까지입니다.`,
  denied: '다른 계정이 쓸 수 있거나 재부팅 · 마운트에 따라 바뀌는 곳(/tmp · /home · /run 등) · 시스템 설정 · 패키지 트리(/etc · /usr/bin · /usr/lib 등) 아래에는 둘 수 없습니다.',
});
/** 서버와 같은 판정(순수). '' = 기본 경로(문제 없음). */
export function dirIssue(dir) {
  if (dir === '' || dir == null) return null;
  if (typeof dir !== 'string') return 'not-string';
  if (dir.length > DIR_MAX) return 'too-long';
  if (dir[0] !== '/') return 'not-absolute';
  if (!/^[A-Za-z0-9._/-]+$/.test(dir)) return 'bad-char';
  if (dir.length > 1 && dir.endsWith('/')) return 'trailing-slash';
  const parts = dir.split('/').slice(1);
  if (parts.some((x) => x === '')) return 'empty-segment';
  if (parts.some((x) => x === '.' || x === '..')) return 'dot-segment';
  if (parts.some((x) => x[0] === '-')) return 'dash-segment';
  if (parts.length < DIR_DEPTH_MIN) return 'too-shallow';
  if (parts.length > DIR_DEPTH_MAX) return 'too-deep';
  if (DIR_DENY.some((d) => dir === d || dir.startsWith(`${d}/`))) return 'denied';
  return null;
}
/** 디렉터리 → 두 파일 경로(화면 미리 보기 — 서버 pathsFor 와 같은 꼴). 규칙 밖이면 null. */
export function pathsPreview(dir, defaults) {
  if (!dir) return defaults ? { program: defaults.program, wrapper: defaults.wrapper } : null;
  if (dirIssue(dir)) return null;
  return { program: `${dir}/rhel_disk_audit.py`, wrapper: `${dir}/dvc-disk-audit` };
}
export const dirLabel = (dir) => (dir == null ? DASH : dir === '' ? '기본 경로(/usr/local/…)' : dir);

/** 설치 계정 상태(서버 CRED_STATES + 화면 전용 'edge-unknown'). */
export const CRED_TEXT = Object.freeze({
  ok: { tone: 'ok', label: '설치할 수 있음', hint: '' },
  feature: { tone: 'warn', label: '못 함 — 키에 ‘설치’ 가 꺼짐', hint: '그 키의 ‘쓸 수 있는 기능’ 에서 ‘디스크 점검 프로그램 설치(root)’ 를 켜면 됩니다(설정 › 보안 › 서버 접속(SSH · Windows) — 엣지 서버는 그 엣지 포탈에서).' },
  noentry: { tone: 'warn', label: '못 함 — 설치 계정 없음', hint: 'SSH 공용 접속에 이 서버(같은 주소 · 포트)도, 이 법인의 공통 계정도 없습니다.' },
  ambig: { tone: 'warn', label: '고르면 됨 — 공통 계정이 여럿', hint: '‘설치’ 를 켠 이 법인의 공통 계정이 둘 이상입니다 — 줄에서 계정을 고르세요.' },
  dup: { tone: 'warn', label: '못 함 — 같은 주소 서버가 둘', hint: 'SSH 공용 접속에 같은 주소 · 포트로 등록된 서버가 둘 이상이라 어느 자격인지 모릅니다.' },
  password: { tone: 'warn', label: '못 함 — 비밀번호 접속', hint: '찾은 SSH 공용 접속 자격이 비밀번호입니다 — 자동 설치는 키 계정만 씁니다.' },
  stopped: { tone: 'bad', label: '못 함 — 법인 키 사용 중지', hint: 'SSH 공용 접속에서 이 법인의 키 접속을 멈춰 두었습니다.' },
  folder: { tone: 'warn', label: '못 함 — 키 폴더 밖', hint: '찾은 키의 폴더(법인 · 서버)가 이 서버를 덮지 않습니다.' },
  'key-missing': { tone: 'warn', label: '못 함 — 키 · 계정 없음', hint: '참조한 키 · 공통 계정이 지워졌습니다.' },
  unreadable: { tone: 'bad', label: '모름 — 저장소를 못 읽음', hint: 'SSH 키 저장소 · 서버 등록부 · 키볼트 · 사용 중지 상태 파일을 읽지 못했습니다.' },
  'not-local': { tone: 'warn', label: '못 함 — 엣지가 모르는 주소', hint: '엣지는 법인 공통 계정(root 키)을 자기가 아는 서버에만 씁니다 — 그 엣지 vCenter 의 VM IP 이거나 그 엣지 SSH 공용 접속에 등록한 서버 주소여야 합니다. 물리 서버는 그 엣지 포탈의 SSH 공용 접속에 이 서버(같은 주소)를 등록하세요.' },
  'local-unknown': { tone: 'off', label: '모름 — 엣지가 인벤토리를 아직 다 읽지 못함', hint: '엣지가 막 다시 시작했거나 그 엣지의 vCenter 를 읽지 못하는 동안입니다 — 이 서버가 그 엣지가 아는 서버인지 아직 모릅니다. 잠시 뒤 다시 보세요(그동안 법인 공통 계정은 쓰지 않습니다).' },
  error: { tone: 'bad', label: '모름 — 해석 오류', hint: '' },
  'edge-unknown': { tone: 'off', label: '모름 — 엣지가 아직 알려 오지 않음', hint: '엣지 포탈이 옛 판이거나 연결이 끊겼습니다(엣지는 1분마다 알려 옵니다). 옛 판이면 엣지를 올리세요.' },
});
export const credText = (c) => CRED_TEXT[c?.state] || CRED_TEXT.error;
export const SRC_TEXT = Object.freeze({ server: 'SSH 공용 접속 서버 항목(주소 일치)', corp: '법인 공통 계정(‘설치’ 를 켠 키)' });

/** 설치 결과 까닭(서버 INSTALL_CODES). */
export const INSTALL_CODE_TEXT = Object.freeze({
  ok: '설치함 — 준비됨',
  check: '설치함 — 준비 확인은 못 함',
  'not-ready': '설치함 — 준비 안 됨',
  cred: '설치 계정이 정해지지 않음',
  'bad-dir': '설치 디렉터리가 규칙에 맞지 않음',
  'bad-acct': '수집 계정 이름이 규칙에 맞지 않음',
  version: '포탈 판이 다름(중앙 · 엣지의 프로그램 판본이 다름)',
  'key-stopped': '같은 키가 연달아 거부돼 잠시 쓰지 않음',
  auth: '설치 계정의 키 로그인 거부',
  hostkey: '호스트키 승인 필요',
  unreachable: '접속하지 못함',
  timeout: '시한 안에 끝나지 않음',
  'sudo-password': 'sudo 가 비밀번호를 물음',
  'sudo-tty': 'sudo 가 터미널(tty)을 요구함',
  upload: '설치 파일을 올리지 못함(SFTP)',
  script: '설치 파일이 멈춤',
  'script-other': '설치 파일이 끝까지 돌지 못함',
  'not-mine': '엣지가 맡은 서버 목록에 없어 거절함',
  lost: '결과를 받지 못함',
});
/** v3.54.0 ⑥ 'lost' 의 까닭(서버 service.LOST_WHY — 접속 준비 문구와 같다). */
export const INSTALL_LOST_TEXT = Object.freeze({
  undelivered: '엣지가 작업을 받아 가지 않았습니다(엣지 연결 · 판을 확인)',
  'no-result': '시한 안에 결과가 오지 않았습니다 — 그 서버에서 실제로 돌았을 수 있습니다(늦게 오면 그때 반영)',
  restart: '포탈이 다시 시작돼 진행 중이던 작업의 결과를 받지 못했습니다',   // 제거도 이 글을 쓴다(통합 반증 2차 new 1 — '설치의' 라 했다)
});
/** 설치 파일이 멈춘 까닭(서버 bundle.INSTALL_FAILS). */
export const INSTALL_FAIL_TEXT = Object.freeze({
  args: '수집 계정 이름이 규칙에 맞지 않음', 'not-root': 'root 로 돌지 않음', 'no-acct': '수집 계정이 그 서버에 없음',
  'dir-symlink': '디렉터리 경로에 심링크가 있음', 'dir-notdir': '경로에 디렉터리가 아닌 것이 있음', 'dir-owner': '디렉터리가 root 소유가 아님',
  'dir-writable': '디렉터리를 그룹 · 다른 계정이 쓸 수 있음', 'dir-traverse': '위쪽 폴더를 수집 계정이 지나갈 수 없음(다른 계정 실행 권한 없음)', 'dir-netfs': '네트워크 파일시스템', 'dir-noexec': '실행 금지(noexec) 마운트',
  'no-includedir': '/etc/sudoers 가 sudoers.d 를 읽지 않음', damaged: '설치 파일 손상', visudo: 'sudoers 검사(visudo) 실패', install: '파일을 놓지 못함', other: '알 수 없는 까닭',
});
/** 고칠 곳(까닭 → 안내). */
export const INSTALL_FIX_TEXT = Object.freeze({
  'sudo-password': '설치 계정에 비밀번호 없는 sudo(NOPASSWD)를 주거나 ‘설치 파일 받기’ 로 손으로 설치하세요.',
  'sudo-tty': 'sudoers 의 Defaults requiretty 를 그 계정에 풀거나 손으로 설치하세요.',
  auth: '그 서버의 설치 계정 authorized_keys 를 확인하세요 — 자동으로 다시 시도하지 않습니다.',
  'key-stopped': '같은 키가 연달아 거부됐습니다 — 키를 확인한 뒤 10분 뒤에 다시 누르세요.',
  hostkey: '설정 › 보안 › 장비 신뢰에서 그 서버의 호스트키를 승인하세요.',
  upload: '그 서버의 SSH 에 SFTP 가 꺼져 있을 수 있습니다 — 손으로 설치하세요.',
  version: '중앙 · 엣지 포탈 판이 같아진 뒤 다시 누르세요.',
  check: '수집 계정의 키 로그인을 확인한 뒤 ‘준비 상태 다시 확인’ 을 누르세요(대상 · 키 탭의 ‘다시 연결’).',
  timeout: '설치 파일이 그 서버에서 늦게 끝났을 수 있습니다 — ‘준비 상태 다시 확인’ 으로 실제 상태를 본 뒤 다시 누르세요.',
  'host-busy': '같은 주소의 다른 서버 항목을 설치하는 중입니다 — 그 설치가 끝난 뒤 다시 누르세요.',
  'host-shared': '같은 주소에 다른 수집 계정 항목이 있어 sudoers 를 서로 덮습니다 — 손으로 설치하세요.',
  'not-ready': '파일은 놓았지만 수집 계정으로 확인한 결과가 준비됨이 아닙니다 — ‘지금 상태’ 칸의 까닭을 보고 고친 뒤 다시 설치하세요.',
  'not-mine': '중앙 · 엣지의 서버 목록이 어긋났습니다(등록을 막 고쳤거나 엣지가 다시 시작) — 1분쯤 뒤 다시 누르세요.',
  lost: '‘준비 상태 다시 확인’ 으로 실제 상태를 본 뒤 필요하면 다시 설치하세요.',
});
/**
 * 옛 위치 정리에서 남긴 까닭(서버 OLD_KEEP_WHY 와 1:1 — 시험 대조). 까닭을 보내지 않은 옛 노드 · 옛 기록(null)은 묶음 글(단정하지 않는다).
 *  통합 반증 2차 new 6: 서버는 객체가 오면 0 이어도 수를 준다 — 아는 까닭이 하나도 없으면(더 새 노드의 모르는 까닭뿐) '까닭 모름 N개'(셋 가운데라 단정하지 않는다).
 */
export const OLD_KEEP_WHY_TEXT = Object.freeze({ changed: '판본이 다름', link: '심링크', rmfail: '지우지 못함' });
export function oldKeepWhyText(w, total = null) {
  const ks = Object.keys(OLD_KEEP_WHY_TEXT).filter((k) => w && typeof w === 'object' && Number.isInteger(w[k]) && w[k] > 0);
  const sum = ks.reduce((a, k) => a + w[k], 0);
  // 통합 반증 integ-4: 합이 맞지 않으면(더 새 노드의 모르는 까닭) 나머지를 '까닭 모름' 으로 · 합이 더 크면(어긋난 값) 단정하지 않는다
  const given = !!w && typeof w === 'object' && Object.keys(OLD_KEEP_WHY_TEXT).every((k) => Number.isInteger(w[k]));
  if (!given || (Number.isInteger(total) && sum > total)) return '판본이 다름 · 심링크 · 지우지 못함 가운데';
  if (!ks.length) return Number.isInteger(total) && total > 0 ? `까닭 모름 ${total}개` : '까닭 모름';
  const rest = Number.isInteger(total) && total > sum ? [`까닭 모름 ${total - sum}개`] : [];
  return [...ks.map((k) => `${OLD_KEEP_WHY_TEXT[k]} ${w[k]}개`), ...rest].join(' · ');
}
export function installResultText(li) {
  if (!li) return null;
  const base = INSTALL_CODE_TEXT[li.code] || li.code;
  const why = li.code === 'script' && li.fail ? ` — ${INSTALL_FAIL_TEXT[li.fail] || li.fail}` : li.code === 'cred' && li.cred ? ` — ${credText({ state: li.cred }).label.replace(/^(못 함|모름|고르면 됨) — /, '')}` : '';
  const extra = [li.code === 'lost' ? [INSTALL_LOST_TEXT[li.why] || INSTALL_LOST_TEXT['no-result'], li.node ? `맡은 노드 ${li.node}` : ''].filter(Boolean).join(' · ') : '',
    li.nopy ? 'python3 없음(설치는 됨)' : '', li.oldRm ? `옛 파일 ${li.oldRm}개 지움` : '', li.oldKeep ? `옛 파일 ${li.oldKeep}개는 둠(${oldKeepWhyText(li.oldKeepWhy, li.oldKeep)} — 설치는 계속함)` : ''].filter(Boolean).join(' · ');
  return { tone: li.code === 'ok' ? 'ok' : li.code === 'check' || li.code === 'not-ready' || li.code === 'lost' ? 'warn' : 'bad', label: `${base}${why}`, sub: [extra, INSTALL_FIX_TEXT[li.code] || ''].filter(Boolean).join(' · ') };
}

/** 설치 단계 막대(서버 INSTALL_STEPS 0 ~ 7). */
export const STEP_LABELS = Object.freeze(['설치 계정', '접속', '권한 확인', '디렉터리 검사', '파일 설치', 'sudoers', '옛 파일 정리', '준비 확인']);

/**
 * 반증 4차 uninstall4-1: 행의 준비 상태를 설치 · 제거 판단에 쓸 꼴로(판정 코어 하나 — installRowState · uninstallRowState 가 같이 쓴다).
 *  위치(ready.dir)를 설치 결과로만 안 줄(dirBy 'install' — 설치는 됐는데 준비 줄이 없었다)은 상태 칸이 **설치 전** 확인이라 state 를 판단에 쓰지 않는다(null).
 *  by: 'ready'(준비 확인이 그 위치에서 state 를 같이 봄) · 'install' · null(위치 없음 또는 이 칸이 생기기 전 기록 — 묶어 말하지 않는다).
 */
export function readyOfRow(r) {
  const at = typeof r?.ready?.dir === 'string' ? r.ready.dir : null;
  const by = at !== null && (r.ready.dirBy === 'ready' || r.ready.dirBy === 'install') ? r.ready.dirBy : null;
  const state = by === 'install' ? null : (typeof r?.ready?.state === 'string' && r.ready.state ? r.ready.state : null);
  return { at, by, state };
}
/**
 * 서버 한 줄의 설치 판단(순수) — 설치된 곳 · 옛 디렉터리 · 남은 파일 위치 · 할 일 · 설치할 수 있나.
 *  묶음 C 반증 3차 uninstall3-4: '옛 디렉터리' 표지는 준비 상태가 '설치 안 됨' 이 아닐 때만 — 두 파일 가운데 하나만 남은 서버는
 *  동작하지 않으므로 old 가 아니라 left(남은 파일 위치 — 제거하거나 다시 설치하면 포탈 판본과 같은 파일은 정리)로 따로 보인다.
 *  반증 4차 uninstall4-1: left 는 준비 확인이 그 위치에서 파일을 본 줄(by 'ready')만 — 설치 결과로 안 위치 + 설치 전의 '설치 안 됨' 은 남은 파일이 아니다.
 *  moves: 다시 설치하면 옛 위치를 정리하나 — 서버가 행에 실은 oldDirs(places.oldDirsOf — 화면을 여는 옛 위치 · 의심 곳 포함 · 남김 표지 곳 빼고)가 있으면 그 값 그대로(통합 반증 3차 new 8),
 *    없으면(옛 응답) 지금 위치가 있고 설정과 다름.
 *  통합 반증 6차: kept = 남김 표지 곳(행 keptDirs) · cleans = 다시 설치가 실제로 정리할 곳이 있나(행 cleanDirs — 접수와 같은 함수 · 7차: 표지 없는 옛 위치가 없을 때만 표지 곳) ·
 *    reach = 이번 다시 설치가 닿는 표지 곳(cleanDirs 안 · 또는 지금 설치 디렉터리 — 설치가 그곳에 놓으며 표지를 지운다 · 8차 new8-2 · null = 옛 응답) ·
 *    wait = 이번에 닿지 않는 표지 곳과 까닭(행 keptWait — 서버 places.cleanPlanOf 가 정리 대상과 함께 정한 값 그대로 · 9차 new9-2: 화면이 다시 짜 맞추다 까닭이 어긋났다 ·
 *      7차 new7-2: 표지 없는 옛 위치가 먼저 · 한 작업의 상한 · null = 옛 응답) ·
 *    recheck = 준비됐고(settled) 다시 설치가 닿는 표지 곳이 있음 — 그 행에만 '남김 곳 다시 보기' 단추(canRecheck)를 연다. can · '모두 고르기' 에는 넣지 않는다
 *    (손으로 정리하지 않았으면 또 남겨 같은 상태 — 일괄 설치가 늘 다시 고르는 고리를 만들지 않게) · atKept = 설치된 곳 자체가 표지 곳(new6-4).
 * @param {object} r  서버 행(ready.dir · ready.dirBy · ready.state · job)  @param {object} cred  설치 계정 상태  @param {string|null} dir  지금 설치 디렉터리(null = 설정을 못 읽음)
 */
export function installRowState(r, cred, dir) {
  const { at, by, state } = readyOfRow(r);
  const notInst = state === 'notinstalled';
  const old = !notInst && at !== null && dir !== null && at !== dir;
  const left = notInst && at !== null && by === 'ready' ? at : null;
  const moves = Array.isArray(r?.oldDirs) ? dir !== null && r.oldDirs.length > 0 : at !== null && dir !== null && at !== dir;
  // 통합 반증 4차 N8: 지금 디렉터리에 준비됐어도 정리할 옛 위치(의심 곳 포함)가 있으면 다시 설치를 연다 — 그 곳들을 지울 다른 길은 동작 중인 설치를 먼저 지우는 제거뿐이다
  const settled = !old && at !== null && state === 'ready' && !moves;
  const credOk = cred?.state === 'ok' || cred?.state === 'ambig';
  const can = credOk && dir !== null && !r?.job && !settled;
  const kept = keptOfRow(r);
  const cl = Array.isArray(r?.cleanDirs) ? r.cleanDirs.filter((d) => typeof d === 'string') : null;
  const cleans = cl ? dir !== null && cl.length > 0 : moves;
  const recheck = settled && !!cl && kept.some((k) => cl.includes(k.dir));
  const canRecheck = credOk && dir !== null && !r?.job && recheck;
  const atKept = at !== null ? kept.find((k) => k.dir === at)?.kept ?? null : null;
  const reach = cl ? kept.filter((k) => cl.includes(k.dir) || (dir !== null && k.dir === dir)).map((k) => k.dir) : null;
  const wait = keptWaitOfRow(r);
  const act = at === null ? '새로 설치' : old ? '새 디렉터리로 옮김' : notInst ? '새로 설치' : state === 'version' ? '판본 맞춤' : state === 'nosudo' ? 'sudoers 한 줄 다시' : state === 'ready' && moves ? '옛 위치 정리(다시 설치)' : recheck ? '남김 곳 다시 보기(다시 설치)' : '다시 설치';
  return { at, by, state, old, left, moves, settled, can, act, needPick: cred?.state === 'ambig', kept, cleans, recheck, canRecheck, atKept, reach, wait };
}
/** 행의 남김 표지 곳(서버 places.keptDirsOf — {dir, kept: true | 'maybe'} · 모르는 값은 버린다). */
function keptOfRow(r) {
  return (Array.isArray(r?.keptDirs) ? r.keptDirs : []).filter((k) => k && typeof k.dir === 'string' && (k.kept === true || k.kept === 'maybe')).slice(0, 6);
}
/**
 * 행의 기다리는 표지 곳(서버 places.cleanPlanOf 의 wait — {dir, why}). 칸이 없으면(옛 응답) null — '이번에 다시 보지 않음' 을 단정하지 않는다.
 *  두 글(확인 창 movesText · 위치 글 installAtText)이 이 한 번의 거르기를 쓴다(10차 suspect10-2 — 둘이 다르게 걸러 같은 행에서 다른 말을 했다):
 *  모르는 까닭 · 표지 곳 목록(keptDirs) 밖 · 이번 정리 대상(cleanDirs) 안 · 설치된 곳(ready.dir)은 뺀다(서버 계획은 늘 그렇게 싣는다 — 어긋난 값에 거짓을 말하지 않게).
 */
function keptWaitOfRow(r) {
  if (!Array.isArray(r?.keptWait)) return null;
  const kept = keptOfRow(r).map((k) => k.dir);
  const cl = Array.isArray(r?.cleanDirs) ? r.cleanDirs : [];
  return r.keptWait.filter((w) => w && typeof w.dir === 'string' && Object.hasOwn(KEPT_WAIT_TEXT, w.why) && kept.includes(w.dir) && !cl.includes(w.dir) && w.dir !== r?.ready?.dir).slice(0, 6);
}
/** 기다리는 까닭 글 — 같은 까닭끼리 한 번씩(서버는 한 계획에 한 까닭을 싣는다). */
const waitWhyText = (ws) => [...new Set(ws.map((w) => w.why))].map((w) => KEPT_WAIT_TEXT[w]).join(' · ');
const keptLabel = (k) => `${dirLabel(k.dir)}${k.kept === 'maybe' ? '(남겼을 수 있음)' : ''}`;
/**
 * 다시 설치가 정리할 옛 위치 안내(확인 창의 할 일 칸 — 통합 반증 3차 new 8: 서버 값을 그대로 · 옛 응답은 묶음 글).
 *  6차 new6-2: 접수가 실제로 정리할 곳은 cleanDirs — 있으면 그 값, 없으면(옛 응답) oldDirs. 표지 곳은 '다시 봄' 으로 따로 말한다.
 *  7차 new7-1 · 7-2: 이번에 닿지 않는 표지 곳은 '이번에는 다시 보지 않음' 으로 말한다(표지 없는 옛 위치가 먼저 · 한 작업의 상한).
 *  9차 new9-2: 그 곳과 까닭은 서버가 실은 keptWait 그대로(정리 대상과 같은 함수 — 설치 디렉터리인 표지 곳은 서버가 뺀다 · 옛 응답은 말하지 않음).
 */
export function movesText(r) {
  const src = Array.isArray(r?.cleanDirs) ? r.cleanDirs : r?.oldDirs;
  const ds = Array.isArray(src) ? src.filter((d) => typeof d === 'string') : [];
  const kept = new Map(keptOfRow(r).map((k) => [k.dir, k.kept]));
  const again = ds.some((d) => kept.has(d)) ? ' — 남김 표지 곳은 다시 보고, 남긴 것이 없으면 표지를 지웁니다(남겼으면 다시 표지)' : '';
  const wait = ds.length ? keptWaitOfRow(r) || [] : [];
  const later = wait.length ? ` — 남김 표지 곳 ${wait.map((w) => dirLabel(w.dir)).join(' · ')} 는 이번에 다시 보지 않습니다(${waitWhyText(wait)})` : '';
  const label = (d) => (kept.get(d) === true ? `${dirLabel(d)}(남김 표지)` : kept.get(d) === 'maybe' ? `${dirLabel(d)}(남겼을 수 있음)` : dirLabel(d));
  return ds.length ? `옛 위치 ${ds.map(label).join(' · ')} 의 파일은 포탈 판본과 같을 때만 지웁니다${again}${later}` : '옛 파일은 포탈 판본과 같을 때만 지웁니다';
}
/**
 * 칸 아래 줄 · title(서버 줄 설치 판단 글 — 화면 한 곳에서 쓴다).
 *  반증 4차 uninstall4-3: '그대로 동작합니다' 는 준비 확인이 그 위치에서 준비됨을 본 줄만 — 다른 '준비 안 됨'(nosudo · version · owner · nopy …)은 동작하지 않는다.
 *  반증 4차 uninstall4-1: 근거가 없으면 까닭을 단정하지 않는다(설치 결과로만 안 위치 · 이 칸이 생기기 전 기록).
 */
export function installAtText(s) {
  const b = atBase(s);
  if (!s) return b;
  // 통합 반증 6차 new6-4 · new6-2: 남김 표지 — 설치된 곳 자체가 표지 곳이면 그 글 · 다른 표지 곳은 목록과 푸는 길(다시 보기 · 다음 다시 설치)
  const ks = Array.isArray(s.kept) ? s.kept : [];
  const here = s.atKept === true || s.atKept === 'maybe' ? `이 위치에는 옛 위치 정리 때 포탈 판과 다른 파일을 ${s.atKept === true ? '남겼습니다' : '남겼을 수 있습니다'} — 포탈은 포탈 판 그대로인 것만 지우니 나머지는 손으로 정리` : '';
  const rest = ks.filter((k) => k.dir !== s.at);
  // 7차 new7-2: '다시 봄' 은 이번 다시 설치가 닿는 표지 곳(reach)만 — 나머지는 다음 차례로 말한다(reach null = 옛 응답: 예전 글)
  //   9차 new9-2: 다음 차례인 곳과 까닭은 서버 keptWait(s.wait — installRowState 가 한 번 거름) 그대로 — 화면이 까닭을 짐작하지 않는다.
  //   10차 new10-1: 몇 번째 다시 설치가 볼지는 단정하지 않는다(표지 없는 옛 위치가 상한보다 많으면 한 번으로 다 정리하지 못한다)
  //   11차 new11-1: 표지 곳이 상한보다 많으면 옛 위치를 다 정리한 다음 다시 설치도 일부만 본다 — '그 뒤부터 차례대로'
  const reach = Array.isArray(s.reach) ? s.reach : null;
  const near = reach ? rest.filter((k) => reach.includes(k.dir)) : rest;
  const ws = Array.isArray(s.wait) ? s.wait : [];
  const why = waitWhyText(ws);
  const turn = ws.length && near.length ? ` — 이번에는 ${near.map((k) => dirLabel(k.dir)).join(' · ')} · 나머지는 뒤 차례(${why})` : '';
  const after = ws.every((w) => w.why === 'old-first') ? '표지 없는 옛 위치를 다 정리한 뒤부터 차례대로 다시 봅니다' : '차례가 오면 다시 설치가 다시 봅니다';
  const how = s.recheck ? `정리한 뒤 ‘남김 곳 다시 보기’ 를 누르면 다시 보고, 남긴 것이 없으면 표지를 지웁니다${turn}`
    : s.cleans && near.length ? `다음 다시 설치가 다시 보고, 남긴 것이 없으면 표지를 지웁니다${turn}`
      : s.cleans && ws.length ? `다음 다시 설치는 이 표지 곳들을 다시 보지 않습니다(${why}) — ${after}` : '';
  const allMaybe = rest.length > 0 && rest.every((k) => k.kept === 'maybe');   // 모두 '남겼을 수 있음' 이면 단정하지 않는 머리말
  const others = rest.length ? `옛 위치 정리 때 포탈 판과 다른 파일을 ${allMaybe ? `남겼을 수 있는 곳: ${rest.map((k) => dirLabel(k.dir)).join(' · ')} — 남겼으면 손으로 정리` : `남긴 곳: ${rest.map(keptLabel).join(' · ')} — 손으로 정리`}${how ? ` · ${how}` : ''}` : '';
  const extra = [here, others].filter(Boolean);
  return extra.length ? { path: b.path, title: [b.title, ...extra].filter(Boolean).join(' · ') } : b;
}
function atBase(s) {
  if (!s) return { path: '설치된 곳 모름', title: '' };
  if (s.left !== null && s.left !== undefined) return { path: `남은 파일: ${dirLabel(s.left)}`, title: `남은 파일 위치: ${dirLabel(s.left)}(두 파일 가운데 하나만 있어 동작하지 않습니다 — 제거하거나 다시 설치하면 포탈 판본과 같은 파일은 정리합니다)` };
  if (s.at === null || s.at === undefined) return { path: '설치된 곳 모름', title: '' };
  const pre = s.old ? '지금 설정과 다른 디렉터리 — ' : '';
  const move = s.old ? '(다시 설치하면 새 디렉터리로 옮깁니다)' : '';
  if (s.by === 'install') return { path: dirLabel(s.at), title: `${pre}설치 결과로 안 위치 — 설치 뒤 준비 확인을 하지 못했습니다(지금 상태 칸은 설치 전에 본 것 · ‘준비 상태 다시 확인’ 을 누르세요)${move}` };
  if (s.state === 'notinstalled') return { path: dirLabel(s.at), title: '이 위치와 지금 상태 칸(설치 안 됨)을 같은 확인에서 본 것인지 모릅니다(이 판 전에 남은 기록) — ‘준비 상태 다시 확인’ 을 누르세요' };
  if (!s.old) return { path: dirLabel(s.at), title: '' };
  if (s.state === 'ready') return { path: dirLabel(s.at), title: '지금 설정과 다른 디렉터리 — 그대로 동작합니다(다시 설치하면 옮깁니다)' };
  if (s.state === null || s.state === undefined) return { path: dirLabel(s.at), title: `${pre}준비 상태를 확인한 적 없음${move}` };
  return { path: dirLabel(s.at), title: `${pre}준비 안 됨이라 포탈이 점검을 돌리지 않습니다(까닭은 지금 상태 칸)${move}` };
}
/** 확인 창에서 건너뛰는 까닭. */
export function skipReason(r, cred, dir, pick) {
  if (dir === null) return '설치 디렉터리 설정을 읽지 못함';
  const s = installRowState(r, cred, dir);
  if (r?.job) return '이미 작업이 진행 중';
  if (s.settled && !s.recheck) return '이미 지금 디렉터리에 준비됨';   // 6차: 남김 곳 다시 보기는 그 행을 직접 고른 것만(모두 고르기는 can 만)
  if (cred?.state === 'ambig' && !(pick && cred.choices?.some((c) => c.id === pick))) return '공통 계정을 고르지 않음';
  if (!s.can && !s.canRecheck) return credText(cred).label.replace(/^(못 함|모름) — /, '');
  return null;
}

/* ── 제거(v3.83.0 묶음 C ⑨ — 사용자 "모두 넣어서 구현해줘" · '기존 화면 틀로 바로 구현') ─────────────────────────────── */
/** 제거 결과 까닭(서버 uninstall.UNINSTALL_CODES 와 1:1 — 시험 대조). */
export const UNINSTALL_CODE_TEXT = Object.freeze({
  ok: '지움 — 설치 안 됨 확인',
  partial: '일부만 지움 — 손댄 것은 둠',
  check: '지움 — 확인은 못 함',
  cred: '설치 계정이 정해지지 않음',
  'bad-dir': '설치 디렉터리가 규칙에 맞지 않음',
  version: '포탈 판이 다름(중앙 · 엣지의 프로그램 판본이 다름)',
  'key-stopped': '같은 키가 연달아 거부돼 잠시 쓰지 않음',
  auth: '설치 계정의 키 로그인 거부',
  hostkey: '호스트키 승인 필요',
  unreachable: '접속하지 못함',
  timeout: '시한 안에 끝나지 않음',
  'sudo-password': 'sudo 가 비밀번호를 물음',
  'sudo-tty': 'sudo 가 터미널(tty)을 요구함',
  upload: '제거 파일을 올리지 못함(SFTP)',
  script: '제거 파일이 멈춤',
  'script-other': '제거 파일이 끝까지 돌지 못함',
  'not-mine': '엣지가 맡은 서버 목록에 없어 거절함',
  lost: '결과를 받지 못함',
  busy: '엣지에서 같은 서버의 작업이 아직 끝나지 않음',
  'queue-full': '엣지 대기열이 가득 참',
});
/** 제거에서 고칠 곳(설치와 다른 것만 — 나머지는 INSTALL_FIX_TEXT). */
export const UNINSTALL_FIX_TEXT = Object.freeze({
  partial: '남긴 것은 관리자가 확인한 뒤 손으로 지우세요 — 포탈은 손댄 파일 · 사람이 더한 sudoers 줄을 지우지 않습니다.',
  check: '수집 계정의 키 로그인을 확인한 뒤 ‘준비 상태 다시 확인’ 을 누르세요.',
  'sudo-password': '설치 계정에 비밀번호 없는 sudo(NOPASSWD)를 주거나 그 서버에서 root 로 손으로 지우세요(설치 파일 머리의 rm 한 줄).',
  'sudo-tty': 'sudoers 의 Defaults requiretty 를 그 계정에 풀거나 손으로 지우세요.',
  upload: '그 서버의 SSH 에 SFTP 가 꺼져 있을 수 있습니다 — 손으로 지우세요.',
  timeout: '제거 파일이 그 서버에서 늦게 끝났을 수 있습니다 — ‘준비 상태 다시 확인’ 으로 실제 상태를 본 뒤 다시 누르세요.',
  'host-shared': '같은 주소에 다른 수집 계정 항목이 있어 sudoers 하나를 함께 씁니다 — 손으로 지우세요.',
  lost: '‘준비 상태 다시 확인’ 으로 실제 상태를 본 뒤 필요하면 다시 누르세요.',
});
/** 지운 것 · 남긴 것의 이름(서버 UNINSTALL_ROLES). */
export const UNINSTALL_ROLE_TEXT = Object.freeze({ sudoers: 'sudoers 한 줄', wrapper: '실행 파일', program: '점검 프로그램' });
/** 남긴 까닭(서버 UNINSTALL_KEEPS). */
export const UNINSTALL_KEEP_TEXT = Object.freeze({ changed: '포탈이 놓은 것과 달라(손댐) 둠', link: '심링크라 둠', notfile: '일반 파일이 아니라 둠', rmfail: '지우지 못함' });
/** 지정 디렉터리를 둔 까닭(서버 UNINSTALL_KEEPDIR — 시험 대조). */
export const UNINSTALL_KEEPDIR_TEXT = Object.freeze({ nomark: '설치가 만든 폴더가 아니라(미리 있던 폴더 · v3.83.0 전 설치) 둠', notempty: '다른 파일이 있어 둠', link: '심링크라 둠' });
export function uninstallResultText(lu) {
  if (!lu) return null;
  const base = UNINSTALL_CODE_TEXT[lu.code] || lu.code;
  const roles = (o) => Object.keys(o || {}).filter((k) => UNINSTALL_ROLE_TEXT[k]).map((k) => UNINSTALL_ROLE_TEXT[k]);
  const kept = Object.entries(lu.kept || {}).filter(([k]) => UNINSTALL_ROLE_TEXT[k]).map(([k, v]) => `${UNINSTALL_ROLE_TEXT[k]}: ${UNINSTALL_KEEP_TEXT[v] || v}`);
  const extra = [lu.code === 'lost' ? (INSTALL_LOST_TEXT[lu.why] || INSTALL_LOST_TEXT['no-result']) : '',
    roles(lu.removed).length ? `지움: ${roles(lu.removed).join(' · ')}` : '', roles(lu.absent).length ? `원래 없음: ${roles(lu.absent).join(' · ')}` : '', kept.join(' · '),
    lu.keepdir ? `디렉터리: ${UNINSTALL_KEEPDIR_TEXT[lu.keepdir] || '둠'}` : lu.rmdir ? '디렉터리도 지움' : ''].filter(Boolean).join(' · ');
  return { tone: lu.code === 'ok' ? 'ok' : ['partial', 'check', 'lost'].includes(lu.code) ? 'warn' : 'bad', label: base, sub: [extra, UNINSTALL_FIX_TEXT[lu.code] || INSTALL_FIX_TEXT[lu.code] || ''].filter(Boolean).join(' · ') };
}
/** 제거가 겨눌 디렉터리의 근거(서버 service.UNINSTALL_BASIS 와 1:1 — 시험 대조). */
export const UNINSTALL_BASIS_TEXT = Object.freeze({ here: '설치된 곳', last: '마지막으로 본 곳', stop: '설치하다 멈춘 곳', settings: '모름 — 설정의' });
const FROM_TEXT = Object.freeze({ install: '설치 결과', ready: '준비 확인' });
/** 포탈 파일이 있을 수 있는 곳의 근거(서버 places.PLACE_HOW 와 1:1 — 시험 대조 · 통합 반증 3차 new 7: 손댄 정도마다 따로 — 단정하지 않는다). */
export const PLACE_HOW_TEXT = Object.freeze({
  seen: '포탈 파일을 본 곳',
  files: '설치가 파일을 놓다 멈춤',
  dir: '설치가 디렉터리를 만들다 멈춤(파일은 놓기 전 — 빈 폴더(지정 디렉터리면 설치 표지 파일 하나)만 남았을 수 있음)',
  cut: '설치 도중 연결이 끊기거나 시한에 걸림(어디까지 했는지 모름)',
  lost: '설치 결과를 받지 못함',
});
/**
 * 남김 표지(통합 반증 5차 new-1 — 서버 places kept): 다시 설치의 옛 위치 정리가 그곳에 포탈 판과 다른 파일을 남겼다(판본이 다름 · 심링크 · 지우지 못함).
 *  제거 · 다시 설치도 포탈 판 그대로인 것만 지운다 — 손으로 정리할 곳. 6차 new6-2: 다음 다시 설치(또는 '남김 곳 다시 보기')가 그곳을 다시 보고 남긴 것이 없으면 표지를 지운다
 *  (화면의 '옛 위치 정리(다시 설치)' 를 다시 열지는 않는다 — 고리 없음). 6차 new6-3: 노드가 어느 곳인지 알리지 않은 결과(옛 엣지 · 어긋난 결과)는 'maybe'.
 */
export const KEPT_TEXT = '옛 위치 정리 때 포탈 판과 다른 파일을 남긴 곳(판본이 다름 · 심링크 · 지우지 못함) — 제거도 포탈 판 그대로인 것만 지우니 그 파일은 손으로 정리';
/** 기다리는 표지 곳의 까닭(서버 places.KEPT_WAIT 와 1:1 — 서버 시험이 대조). */
export const KEPT_WAIT_TEXT = Object.freeze({
  'old-first': '표지 없는 옛 위치를 먼저 정리',
  cap: '한 번에 정리하는 곳 수를 넘음 — 가장 오래 다시 보지 않은 곳부터',
});
export const KEPT_MAYBE_TEXT = '옛 위치 정리 때 포탈 판과 다른 파일을 남겼을 수 있는 곳(결과가 어느 곳에 남겼는지 가르지 못함 — 옛 엣지 · 남긴 수와 곳이 어긋남) — 다시 설치가 이곳을 정리할 차례가 되면 다시 봅니다';
const keptTextOf = (v) => (v === true ? KEPT_TEXT : v === 'maybe' ? KEPT_MAYBE_TEXT : '');
/**
 * 제거 확인 창을 연 뒤 다시 읽은 지울 곳이 달라졌나(통합 반증 integ-1) — 같으면 null · 연 때 값이 없으면(옛 응답) 비교하지 않는다.
 *  통합 반증 2차: '모름' ↔ 위치도 바뀜이다(예전엔 연 때 모름이면 비교하지 않아 '제거하지 않습니다' 글이 남은 채 단추만 잠겼다).
 *  통합 반증 3차 docs 7: 지울 디렉터리(dir)만 견준다 — 근거(basis · how)나 다른 곳(others)만 바뀐 것은 이 제거가 지우는 곳이 같아 막지 않는다(서버 'moved' 도 dir 만 본다).
 */
export function uninstallTargetDrift(seen, cur) {
  if (!seen || typeof seen !== 'object') return null;
  const a = typeof seen.dir === 'string' ? seen.dir : null; const b = typeof cur?.dir === 'string' ? cur.dir : null;
  if (a === b) return null;
  return `창을 연 뒤 지울 곳이 바뀌었습니다(지금은 ${b === null ? '모름' : dirLabel(b)}) — 취소하고 다시 여세요.`;
}
/**
 * 묶음 C 반증 3차 uninstall3-3: 확인 창의 '지울 곳' 글 — 서버가 행에 실은 unTarget(service.uninstallTargetOf — 접수와 같은 함수) **그대로**.
 *  화면이 순서를 다시 고르지 않는다(예전엔 ready.dir 만 보고 '모름 — 설정' 이라 보였는데 서버는 마지막 설치 위치를 겨눴다).
 *  통합 반증 3차(위치 목록): 'stop'(의심 곳 — how 로 손댄 정도를 따로 말한다 · 단정하지 않는다) · others(겨눈 곳 말고 포탈 파일이 있을 수 있는 곳 —
 *    '이 제거가 이곳을 비우면 다음 제거가 남은 곳을 본다' 로 조건을 붙인다: 서버는 두 파일 없음 · 지우지 못한 것 없음으로 끝난 제거만 그 곳을 지운다 ·
 *    목록에 없는 준비 상태의 위치(how null)는 다른 곳의 제거가 지우지 않아 목록이 빈 뒤 다음 제거가 본다 — 통합 반증 4차 N6).
 * @param {{dir:string|null, basis:string|null, at?:number|null, how?:string|null, from?:string|null, others?:{dir:string, how:string|null}[]}|null} t  @param {string|null} settingsDir  지금 설정(null = 못 읽음)
 */
export function uninstallTargetText(t, settingsDir, now = Date.now()) {
  const dir = typeof t?.dir === 'string' ? t.dir : null;
  if (t && t.dir === null && t.basis === null) return { ok: false, text: '모름 — 이 서버의 설치 위치를 모르고 설치 디렉터리 설정도 읽지 못해 제거하지 않습니다' };
  if (dir === null || !UNINSTALL_BASIS_TEXT[t?.basis]) return { ok: false, text: '모름 — 응답에 제거할 위치가 없습니다(화면을 다시 읽어 보세요)' };
  if (t.basis === 'settings') return { ok: true, text: `모름 — 설정의 ${dirLabel(dir)} 로 봅니다` };
  const differs = typeof settingsDir === 'string' && settingsDir !== dir ? `(지금 설정 ${dirLabel(settingsDir)} 와 다름)` : '';
  const seen = t.basis === 'last' && t.at ? ` · ${whenText(t.at, now)} ${FROM_TEXT[t.from] || '확인'}에서 봄` : '';
  const stop = t.basis === 'stop' ? ` · ${t.at ? `${whenText(t.at, now)} ` : ''}${PLACE_HOW_TEXT[t.how] && t.how !== 'seen' ? PLACE_HOW_TEXT[t.how] : '설치하다 멈춤(까닭 모름)'} — 남은 것이 있으면 포탈이 놓은 그대로인 것만 지웁니다(없으면 ‘원래 없음’ 으로 끝납니다)` : '';
  const os = (Array.isArray(t.others) ? t.others : []).filter((x) => x && typeof x.dir === 'string');
  const otherText = os.slice(0, 3).map((x) => `${dirLabel(x.dir)}(${x.how === null || x.how === undefined ? '준비 상태의 위치' : PLACE_HOW_TEXT[x.how] || '까닭 모름'}${x.kept === true ? ' · 포탈 판과 다른 파일 남김' : x.kept === 'maybe' ? ' · 포탈 판과 다른 파일 남겼을 수 있음' : ''})`).join(' · ');
  const others = os.length ? ` · 다른 곳에도 남았을 수 있습니다: ${otherText}${os.length > 3 ? ` 외 ${os.length - 3}곳` : ''} — 이 제거가 이곳을 비우면(두 파일 없음 · 지우지 못한 것 없음) 다음 제거가 남은 곳을 봅니다` : '';
  const kept = keptTextOf(t.kept) ? ` · ${keptTextOf(t.kept)}` : '';
  return { ok: true, text: `${UNINSTALL_BASIS_TEXT[t.basis]}: ${dirLabel(dir)}${differs}${seen}${stop}${kept}${others}` };
}
/** 더 최근 결과(설치 · 제거 중) — 표의 '마지막 설치 · 제거' 칸. */
export function lastActionOf(r) {
  const a = r?.lastInstall || null; const b = r?.lastUninstall || null;
  if (!a && !b) return null;
  if (!b || (a && (a.at || 0) > (b.at || 0))) return { kind: 'install', at: a.at, acct: a.acct || '', text: installResultText(a) };
  return { kind: 'uninstall', at: b.at, acct: b.acct || '', text: uninstallResultText(b) };
}
/**
 * 서버 한 줄의 제거 판단(순수) — 설치된 것으로 보일 때(준비 상태가 '설치 안 됨' 이 아님 또는 설치된 곳을 앎) · 계정이 정해짐 · 진행 중 작업 없음.
 *  준비 상태를 모르면(한 번도 확인 안 함) 제거를 막지 않는다 — 노드가 파일을 보고 판단한다(없으면 '원래 없음').
 */
export function uninstallRowState(r, cred) {
  const credOk = cred?.state === 'ok' || cred?.state === 'ambig';
  // 묶음 C 반증 uninstall-6(재현): '설치 안 됨' 판정은 두 파일 가운데 **하나만** 없어도 나온다 — 남은 실행 파일 · sudoers 규칙을 지울 길이 막혔다.
  //   그래서 잠그지 않는다(노드가 파일 · 규칙을 보고 '원래 없음' 을 알린다) · gone 은 안내 글에만 쓴다.
  // 반증 4차 uninstall4-1: 설치 결과로만 안 위치(설치 뒤 확인 못 함)의 '설치 안 됨' 은 설치 전 확인이라 안내에 쓰지 않는다(readyOfRow)
  const gone = readyOfRow(r).state === 'notinstalled';
  return { can: credOk && !r?.job, gone, needPick: cred?.state === 'ambig' };
}
