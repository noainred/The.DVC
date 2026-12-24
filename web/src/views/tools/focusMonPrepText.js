/**
 * focusMonPrepText.js — 대상 · 키 탭의 **접속 자동 준비**(v3.18.0 · 시안 ⑲ · docs/design/focus-mon/README.md §22) 문구 · 판정(순수 — 시험 고정).
 *  · 까닭 이름은 서버(audit/prep.js PREP_CODES · PREP_FAILS · AUDIT_SKIPS · installCred CRED_STATES)와 1:1(서버 시험이 대조).
 *  · 판정은 응답 `/tools/focus-mon/prep` 의 행 값만 쓴다 — 키 로그인(login) · 준비 계정(cred) · 설치 계정(credInstall) · 같은 주소(hostShared) · 진행 중 작업(job).
 */
import { TEST_TEXT } from './focusMonText.js';
import { numOrNull } from '../../numOrNull.js';

export const DASH = '—';

/** 준비에 쓸 계정 상태(서버 CRED_STATES + edge-unknown). */
export const PREP_CRED_TEXT = Object.freeze({
  ok: { tone: 'ok', label: '할 수 있음', hint: '' },
  feature: { tone: 'warn', label: '못 함 — 키에 ‘접속 준비’ 가 꺼짐', hint: '그 키의 ‘쓸 수 있는 기능’ 에서 ‘집중 모니터링 접속 준비(root)’ 를 켜면 됩니다(설정 › 보안 › 서버 접속(SSH · Windows) — 엣지 서버는 그 엣지 포탈에서).' },
  noentry: { tone: 'warn', label: '못 함 — 준비에 쓸 계정 없음', hint: 'SSH 공용 접속에 이 서버(같은 주소 · 포트)도, 이 법인의 공통 계정도 없습니다 — 엣지에서 root 로 쓰는 키를 그 엣지 포탈의 SSH 공용 접속에 한 번 등록하세요.' },
  ambig: { tone: 'warn', label: '고르면 됨 — 공통 계정이 여럿', hint: '‘접속 준비’ 를 켠 이 법인의 공통 계정이 둘 이상입니다 — 줄에서 계정을 고르세요.' },
  dup: { tone: 'warn', label: '못 함 — 같은 주소 서버가 둘', hint: 'SSH 공용 접속에 같은 주소 · 포트로 등록된 서버가 둘 이상이라 어느 자격인지 모릅니다.' },
  password: { tone: 'warn', label: '못 함 — 비밀번호 접속', hint: '찾은 SSH 공용 접속 자격이 비밀번호입니다 — 접속 준비는 키 계정만 씁니다.' },
  stopped: { tone: 'bad', label: '못 함 — 법인 키 사용 중지', hint: 'SSH 공용 접속에서 이 법인의 키 접속을 멈춰 두었습니다.' },
  folder: { tone: 'warn', label: '못 함 — 키 폴더 밖', hint: '찾은 키의 폴더(법인 · 서버)가 이 서버를 덮지 않습니다.' },
  'key-missing': { tone: 'warn', label: '못 함 — 키 · 계정 없음', hint: '참조한 키 · 공통 계정이 지워졌습니다.' },
  unreadable: { tone: 'bad', label: '모름 — 저장소를 못 읽음', hint: 'SSH 키 저장소 · 서버 등록부 · 키볼트 · 사용 중지 상태 파일을 읽지 못했습니다.' },
  'not-local': { tone: 'warn', label: '못 함 — 엣지가 모르는 주소', hint: '엣지는 법인 공통 계정(root 키)을 자기가 아는 서버에만 씁니다 — 그 엣지 vCenter 의 VM IP 이거나 그 엣지 SSH 공용 접속에 등록한 서버 주소여야 합니다. 물리 서버 · VMware Tools 가 IP 를 알리지 않는 VM 은 그 엣지 포탈의 SSH 공용 접속에 이 서버(같은 주소)를 등록하세요.' },
  'local-unknown': { tone: 'off', label: '모름 — 엣지가 인벤토리를 아직 다 읽지 못함', hint: '엣지가 막 다시 시작했거나 그 엣지의 vCenter 를 읽지 못하는 동안입니다 — 이 서버가 그 엣지가 아는 서버인지 아직 모릅니다. 잠시 뒤 다시 보세요(그동안 법인 공통 계정은 쓰지 않습니다).' },
  error: { tone: 'bad', label: '모름 — 해석 오류', hint: '' },
  'edge-unknown': { tone: 'off', label: '모름 — 엣지가 아직 알려 오지 않음', hint: '엣지 포탈이 이 판(3.18) 아래이거나 연결이 끊겼습니다(엣지는 1분마다 알려 옵니다). 옛 판이면 엣지를 올리세요.' },
});
export const prepCredText = (c) => PREP_CRED_TEXT[c?.state] || PREP_CRED_TEXT.error;

/** 준비 결과 까닭(서버 PREP_CODES). */
export const PREP_CODE_TEXT = Object.freeze({
  ok: '준비됨 — 키 로그인 확인',
  login: '공개키는 넣었지만 키 로그인 실패',
  cred: '준비에 쓸 계정이 정해지지 않음',
  'bad-acct': '수집 계정 이름이 규칙에 맞지 않음',
  'acct-root': '수집 계정이 root — 넣지 않음',
  'acct-prep': '수집 계정이 준비 계정 자신 — 넣지 않음',
  'no-key': '이 노드의 집중 모니터링 키가 없음',
  'conn-unknown': '이 접속의 주소 · 포트를 알 수 없음(SSH_CONNECTION)',
  'key-stopped': '같은 키가 연달아 거부돼 잠시 쓰지 않음',
  auth: '준비 계정의 키 로그인 거부',
  hostkey: '호스트키 승인 필요',
  unreachable: '접속하지 못함',
  timeout: '시한 안에 끝나지 않음',
  'sudo-password': 'sudo 가 비밀번호를 물음',
  'sudo-tty': 'sudo 가 터미널(tty)을 요구함',
  upload: '준비 파일을 올리지 못함(SFTP)',
  script: '준비 파일이 멈춤',
  'script-other': '준비 파일이 끝까지 돌지 못함',
  busy: '엣지에서 같은 서버의 작업이 아직 끝나지 않음',
  'queue-full': '엣지 대기열이 가득 참',
  'not-mine': '엣지가 맡은 서버 목록에 없어 거절함',
  lost: '결과를 받지 못함',
});
/** v3.54.0 ⑥ 'lost' 의 까닭(서버 service.LOST_WHY). */
export const LOST_WHY_TEXT = Object.freeze({
  undelivered: '엣지가 작업을 받아 가지 않았습니다(엣지 연결 · 판을 확인)',
  'no-result': '시한 안에 결과가 오지 않았습니다 — 그 서버에서 실제로 돌았을 수 있습니다(늦게 오면 그때 반영)',
  restart: '포탈이 다시 시작돼 진행 중이던 작업의 결과를 받지 못했습니다',
});
/** 준비 파일이 멈춘 까닭(서버 PREP_FAILS) — 멈춘 경우 대상 서버에서 바뀐 것이 없다(계정 만들기 뒤 단계는 계정만 생긴다). */
export const PREP_FAIL_TEXT = Object.freeze({
  args: '수집 계정 이름이 규칙에 맞지 않음',
  'not-root': 'root 로 돌지 않음',
  'acct-root': '수집 계정이 root(uid 0)',
  'sshd-missing': 'sshd 를 찾지 못함',
  'sshd-unread': 'sshd 설정을 읽지 못함(sshd -T)',
  'sshd-pubkey': 'sshd 의 공개키 로그인이 꺼져 있음',
  'sshd-akfile': 'authorized_keys 위치가 기본이 아님',
  'sshd-allow': 'sshd AllowUsers 에 이 계정이 없음',
  'sshd-deny': 'sshd DenyUsers 가 이 계정을 막음',
  'sshd-groups': 'sshd AllowGroups · DenyGroups 가 있음(판단하지 않고 멈춤)',
  'sshd-authmethods': 'sshd AuthenticationMethods 가 공개키만으로는 로그인을 허용하지 않음',
  'acct-create': '수집 계정을 만들지 못함',
  'acct-shell': '수집 계정의 셸이 nologin · false',
  'acct-home': '수집 계정의 홈 디렉터리가 없거나 이상함',
  'acct-sudo': '수집 계정이 이미 sudo 로 root 와 같은 일을 할 수 있음(모든 명령 · 셸 · su · env · wheel · sudo 그룹) — 넣지 않음',
  'acct-sudo-unknown': '수집 계정의 sudo 권한을 확인하지 못함(sudo 가 터미널을 요구 등) — 넣지 않음',
  'key-symlink': '.ssh 또는 authorized_keys 가 심링크',
  'key-write': 'authorized_keys 에 쓰지 못함',
  'no-runuser': 'runuser 가 없음(그 계정 권한으로 쓸 수 없음)',
  other: '알 수 없는 까닭',
});
/** 고칠 곳(까닭별 한 줄). */
export const PREP_FIX_TEXT = Object.freeze({
  'sudo-password': '준비 계정에 비밀번호 없는 sudo(NOPASSWD)를 주거나 root 키를 등록하세요 — 또는 손으로 넣기.',
  'sudo-tty': 'sudoers 의 Defaults requiretty 를 그 계정에 풀거나 손으로 넣으세요.',
  auth: '그 서버의 준비 계정 authorized_keys 를 확인하세요 — 자동으로 다시 시도하지 않습니다.',
  'key-stopped': '같은 키가 연달아 거부됐습니다 — 키를 확인한 뒤 10분 뒤에 다시 누르세요.',
  hostkey: '설정 › 보안 › 장비 신뢰에서 그 서버의 호스트키를 승인하세요.',
  upload: '그 서버의 SSH 에 SFTP 가 꺼져 있을 수 있습니다 — 손으로 넣으세요.',
  'conn-unknown': '그 서버의 sshd 가 SSH_CONNECTION 을 주지 않습니다 — 손으로 넣으세요.',
  'acct-prep': '수집 계정을 일반 계정으로 등록을 고치세요 — root 로 갈 수 있는 계정에는 넣지 않습니다.',
  'no-key': '노드별 SSH 공개키 카드에서 키 상태를 확인하세요.',
  login: '홈 · .ssh 권한(StrictModes) · SELinux · PAM(만료 · access.conf)을 확인한 뒤 ‘다시 연결’ 을 누르세요.',
  'acct-root': '등록을 일반 계정으로 고치세요 — root 에는 넣지 않습니다.',
  'not-mine': '중앙 · 엣지의 서버 목록이 어긋났습니다(등록을 막 고쳤거나 엣지가 다시 시작) — 1분쯤 뒤 다시 누르세요.',
  lost: '‘다시 연결’ 로 키 로그인을 확인하세요 — 안 되면 다시 누르면 됩니다(같은 키 · 계정은 다시 넣지 않습니다).',
  script: '서버 담당자가 고칠 것(sshd 설정 · 계정) — 포탈은 바꾸지 않았습니다. 손으로 넣을 수도 있습니다.',
  scriptAfterAcct: '계정은 생겼습니다(그 뒤 단계에서 멈춤) — 까닭을 고친 뒤 다시 누르면 그 계정에 이어서 넣습니다.',
});
/** 디스크 점검을 함께 하지 않은 까닭(서버 AUDIT_SKIPS + 'skip'). */
export const AUDIT_SKIP_TEXT = Object.freeze({
  off: '고르지 않음', login: '키 로그인이 안 돼 건너뜀', cred: '설치 계정이 정해지지 않아 건너뜀', key: '그 키에 ‘설치’ 가 꺼져 있어 건너뜀', skip: '건너뜀', done: '이어서 설치함', unknown: '결과를 모름',
});
export const WARN_TEXT = Object.freeze({ 'home-perm': '홈 디렉터리를 그룹 · 다른 계정이 쓸 수 있음(StrictModes 가 거부할 수 있음)', passwd: '비밀번호 칸을 바꾸지 못함', chage: '만료 설정을 바꾸지 못함' });

/** 키 로그인(지금) 표시. */
export function loginText(l) {
  const k = l?.kind || null;
  if (!k) return { tone: 'off', label: '시험한 적 없음', sub: '등록만 한 서버' };
  if (k === 'ok' || k === 'os-unverified') return { tone: 'ok', label: '연결됨', sub: TEST_TEXT[k] || '' };
  if (k === 'auth' || k === 'auth-stopped') return { tone: 'bad', label: '키 로그인 거부', sub: '그 계정에 이 노드의 공개키가 없는 것으로 보임' };
  if (k === 'hostkey') return { tone: 'warn', label: '호스트키 승인 필요', sub: '설정 › 보안 › 장비 신뢰' };
  return { tone: 'warn', label: TEST_TEXT[k] || k, sub: '' };
}
/** 연결됨(할 일 없음)인가. */
export const loginOk = (l) => l?.kind === 'ok' || l?.kind === 'os-unverified';

/** v3.54.0 ⑤ 같은 서버 근거(서버 sameMachine.BASIS). */
export const BASIS_TEXT = Object.freeze({ addr: '같은 주소', vm: '인벤토리의 같은 VM', hostname: '같은 호스트 이름', name: '이름이 그 서버의 호스트 이름과 같음' });
/** 같은 서버에 다른 수집 계정 — 근거가 주소뿐이면 예전 문구 그대로. */
export function sharedWhy(list) {
  const xs = Array.isArray(list) ? list : [];
  const bases = [...new Set(xs.map((x) => x?.basis).filter((b) => b && b !== 'addr'))];
  if (!bases.length) return '같은 주소에 다른 수집 계정 — 손으로 설치';
  const names = xs.map((x) => x?.name).filter(Boolean).slice(0, 2).join(' · ');
  return `같은 서버로 보임(${bases.map((b) => BASIS_TEXT[b] || b).join(' · ')}${names ? ` — ${names}` : ''})에 다른 수집 계정 — 손으로 설치`;
}

/**
 * 반증 3차 unprep3-4 · 4차 unprep4-2: 되돌린(u) 뒤에 키를 다시 넣었거나 확인한 준비(p)가 있었나 — **서버가 이어 적은 두 시각만** 견준다(판정 코어는 서버
 *   audit/service.js unprepGoneAt · prepKeyAt 하나 — 무엇을 '넣음 · 확인' · '없음 확인' 으로 세는지는 그쪽 주석).
 *   lastPrep.keyAt(키를 넣었거나 확인한 준비의 접수 시각) > lastUnprep.goneAt(키가 없음을 확인한 되돌리기의 접수 시각)일 때만 참.
 *   두 칸은 실패 · lost 결과가 덮어도 앞 값을 잇는다 — 마지막 결과 한 건만 보면 실패한 준비 · 두 번째 되돌리기 한 번으로 판정이 바뀌었다.
 */
export function prepRestored(p, u) {
  const k = numOrNull(p?.keyAt); const g = numOrNull(u?.goneAt);
  return k !== null && g !== null && k > g;
}

/**
 * 한 행의 자동 준비 판정.
 * @returns {{settled:boolean, can:boolean, why:string|null, audit:{can:boolean, why:string|null}}}
 */
export function prepRowState(r, pick = null) {
  // 묶음 C 반증 unprep-6 · 2차 unprep2-2: 되돌리기(키를 거둠 · 계정을 지움)가 성공했으면 **그 뒤 새 준비가 있기 전까지** 다시 준비할 수 있다 —
  //   로그인 근거 시각과 견주면 엣지 상태 시각이 동기화마다 앞으로 옮겨져(10분 넘으면 지금 − 10분) 되돌린 뒤 다시 잠겼다.
  // 반증 3차 unprep3-4(재현): '새 준비' 는 **키를 다시 넣었거나 확인한 준비**만 센다(prepRestored) — 실패한 준비(접속 못 함 · sudo 비밀번호 · lost · busy 등)도
  //   lastPrep 에 남아 그 뒤 낡은 '연결됨'(열린 수집 세션 · 원래 준비의 연결 시험)으로 다시 잠겼다.
  // 반증 4차 unprep4-2(재현): 마지막 되돌리기 한 건의 '거둔 수' 로 보면 두 번째 되돌리기(이미 없음 — absent) · 실패 · lost 한 번으로 다시 잠겼다 —
  //   서버가 이어 적는 '키가 없음을 확인한 시각'(goneAt — 거둠 · 원래 없음 · 계정 지움)으로 본다.
  const u = r?.lastUnprep;
  const undone = numOrNull(u?.goneAt) !== null && !prepRestored(r?.lastPrep, u);
  const settled = loginOk(r?.login) && !undone;
  const c = r?.cred || { state: 'error' };
  let why = null;
  if (settled) why = null;
  else if (r?.job) why = '이미 작업이 진행 중';
  else if (String(r?.username || '') === 'root') why = '수집 계정이 root';
  else if (c.state === 'ok' && c.acct && c.acct === String(r?.username || '')) why = '수집 계정이 준비 계정 자신';
  else if (r?.login?.kind === 'hostkey') why = '호스트키 승인 먼저';
  else if (c.state === 'ambig') why = pick && (c.choices || []).some((x) => x.id === pick) ? null : '공통 계정을 고르지 않음';
  else if (c.state !== 'ok') why = prepCredText(c).label.replace(/^(못 함|모름|고르면 됨) — /, '');
  const can = !settled && !why;
  // 디스크 점검 함께 — 같은 키가 ‘설치’ 도 켰을 때(이름으로 견줌 — 노드가 키 id 로 다시 본다) · 같은 주소에 다른 수집 계정이 없을 때
  const ci = r?.credInstall || { state: 'error' };
  let awhy = null;
  if (!can) awhy = null;
  else if (r?.hostShared) awhy = sharedWhy(r.hostSharedWith);
  // 반증 D7: 공통 계정을 고르는 행은 노드가 고른 계정으로 설치 계정을 다시 푼다 — 화면은 단정하지 않는다(maybe)
  else if (c.state === 'ambig' || ci.state === 'ambig') return { settled, can, why, audit: { can: true, maybe: true, why: '고른 계정의 키가 ‘설치’ 도 켰을 때만(노드가 판단)' } };
  else if (ci.state === 'feature') awhy = '그 키에 ‘설치’ 가 꺼져 있음';
  else if (ci.state !== 'ok') awhy = '설치 계정이 정해지지 않음';
  else if (c.state === 'ok' && ci.key && c.key && ci.key !== c.key) awhy = '설치에 다른 키를 씀 — 디스크 점검 탭에서';
  return { settled, can, why, audit: { can: can && !awhy, why: awhy } };
}

/** 마지막 준비 결과 표시. */
export function prepResultText(lp) {
  if (!lp) return null;
  const base = PREP_CODE_TEXT[lp.code] || lp.code;
  const why = lp.code === 'script' && lp.fail ? ` — ${PREP_FAIL_TEXT[lp.fail] || lp.fail}` : '';
  // 반증 L1: 결과를 받지 못한(lost) 작업은 한 일을 모른다 — '주소 제한은 적용되지 않음' 처럼 단정하지 않는다
  const did = lp.code === 'lost' ? '' : [lp.created ? '계정 만듦' : lp.partial ? '계정은 생겼지만 홈을 만들지 못함' : lp.exists ? '계정은 있었음' : '',
    lp.added ? '공개키 넣음' : lp.have ? '같은 키가 이미 있음' : lp.differs ? '같은 키가 다른 옵션(주소 제한 등)으로 이미 있어 그대로 둠 — 바꾸려면 그 줄을 손으로 고치세요' : '',
    lp.from ? '주소 제한' : lp.fromAsked && !lp.added ? '주소 제한은 적용되지 않음(새 줄을 넣지 않았음)' : ''].filter(Boolean).join(' · ');
  const audit = lp.audit && lp.audit !== 'off' ? `디스크 점검: ${AUDIT_SKIP_TEXT[lp.audit] || lp.audit}` : '';
  const warn = (lp.warn || []).map((w) => WARN_TEXT[w] || w).join(' · ');
  const tone = lp.code === 'ok' ? 'ok' : lp.code === 'login' || lp.code === 'lost' ? 'warn' : 'bad';
  const fix = lp.code === 'script' ? ((lp.created || lp.partial) ? PREP_FIX_TEXT.scriptAfterAcct : PREP_FIX_TEXT.script) : PREP_FIX_TEXT[lp.code] || '';
  // v3.54.0 ⑥: 결과를 받지 못한 작업 — 까닭(엣지가 받아 가지 않음 · 결과 없음 · 재시작)과 맡은 노드
  const lost = lp.code === 'lost' ? [LOST_WHY_TEXT[lp.why] || LOST_WHY_TEXT['no-result'], lp.node ? `맡은 노드 ${lp.node}` : ''].filter(Boolean).join(' · ') : '';
  return { tone, label: `${base}${why}`, sub: [lost, did, audit, warn, fix].filter(Boolean).join(' · ') };
}

/** 단계 막대(서버 PREP_STEPS 0 ~ 7). */
export const PREP_STEP_LABELS = Object.freeze(['준비 계정', '접속', '권한', 'sshd 확인', '수집 계정', '공개키', '키 로그인 확인', '디스크 점검']);

/** 넣을 한 줄의 모양(화면 미리 보기 — 실제 줄은 노드가 자기 공개키로 만든다). */
export function keyLinePreview(from) {
  return `${from ? 'restrict,from="<대상 서버가 본 그 노드의 주소>"' : 'restrict'} <그 노드의 집중 모니터링 공개키> dvc-focusmon@<노드>`;
}

/* ── 되돌리기(v3.83.0 묶음 C ⑨ — '만든 계정 지우기 / 키 거두기' · 사용자 "모두 넣어서 구현해줘") ───────────────────────────── */
/** 결과 까닭(서버 unprep.UNPREP_CODES 와 1:1 — 시험 대조). */
export const UNPREP_CODE_TEXT = Object.freeze({
  ok: '되돌림', partial: '키는 거둠 — 계정은 둠', cred: '준비 계정이 정해지지 않음', 'bad-acct': '수집 계정 이름이 규칙에 맞지 않음', 'acct-root': '수집 계정이 root',
  'acct-prep': '수집 계정이 준비 계정 자신', 'no-key': '이 노드 키를 모름', 'key-stopped': '같은 키가 연달아 거부돼 잠시 쓰지 않음', auth: '준비 계정의 키 로그인 거부', hostkey: '호스트키 승인 필요',
  unreachable: '접속하지 못함', timeout: '시한 안에 끝나지 않음', 'sudo-password': 'sudo 가 비밀번호를 물음', 'sudo-tty': 'sudo 가 터미널(tty)을 요구함', upload: '되돌리기 파일을 올리지 못함(SFTP)',
  script: '되돌리기 파일이 멈춤', 'script-other': '되돌리기 파일이 끝까지 돌지 못함', 'not-mine': '엣지가 맡은 서버 목록에 없어 거절함', lost: '결과를 받지 못함',
  busy: '엣지에서 같은 서버의 작업이 아직 끝나지 않음', 'queue-full': '엣지 대기열이 가득 참',
});
/** 계정을 둔 까닭(서버 UNPREP_KEEPS 와 1:1). */
export const UNPREP_KEEP_TEXT = Object.freeze({
  unmarked: '포탈이 만든 표지가 없는 계정(사람이 만들었거나 v3.83.0 전에 만듦)', 'other-keys': '다른 키가 남아 있음(홈 · 홈 밖 키 파일)',
  // 반증 3차 unprep3-7: 수집 중이면 수집기가 그 계정으로 세션을 열어 두어 늘 여기서 둔다 — 할 일을 함께 알린다
  busy: '그 계정의 프로세스가 돌고 있음 — 수집 중이면 그 서버의 수집을 끝낸 뒤 다시 되돌리세요',
  'audit-sudoers': '디스크 점검 sudoers 에 그 계정이 있음 — 디스크 점검을 먼저 제거하세요', 'home-files': '홈에 다른 파일이 있음(대화형 기록 파일 포함)', userdel: '계정을 지우지 못함',
  'ssh-files': '.ssh 에 다른 파일이 있음(개인키 · authorized_keys2 · config 등)', password: '비밀번호가 걸린 계정(사람이 쓰는 계정)', crontab: '예약 작업(crontab · /etc/cron.d · at)이 있는 계정',
  'other-auth': '홈 밖의 키 · 인증서 경로(AuthorizedKeysCommand · 인증서 CA)를 sshd 가 쓰는 계정', 'home-unreadable': '홈을 읽지 못해 남은 것이 있는지 모름(NFS 등)',
  // 반증 4차 unprep4-1: 따옴표 · 맨 앞 = 같은 낯선 키워드 줄도 여기(sshd 는 받아들이지만 포탈은 흉내 내지 않는다)
  'sshd-unknown': 'sshd 설정을 읽지 못해(설정 · Include 파일 · 따옴표 등 낯선 줄 꼴 · 이 접속의 주소 · 포트 · 모르는 % 토큰) 다른 키가 있는지 모름',
  // 반증 3차 unprep3-2: 다른 출발지(사람 · 배스천)에만 맞는 Match 블록의 키 소스는 이 노드의 접속으로 본 sshd 설정에 보이지 않는다
  'sshd-match': 'sshd 설정의 Match 블록 안에 키 소스(AuthorizedKeysFile · AuthorizedKeysCommand · 인증서 CA 등)가 있음 — 다른 접속 경로로 그 계정에 키가 있을 수 있음',
});
/** 지우기를 해 본 뒤의 결과(확인 창의 '두는 경우' 목록에 넣지 않는다 — 조건이 아니다). */
export const UNPREP_KEEP_RESULT_ONLY = Object.freeze(['userdel']);
/** 반증 3차 unprep3-8: 되돌리기 확인 창의 '계정을 두는 경우' 목록 — UNPREP_KEEP_TEXT 에서 만든다(손으로 적은 목록이 서버 UNPREP_KEEPS 와 어긋났다 · 시험 대조). */
export function unprepKeepConditions() {
  return Object.entries(UNPREP_KEEP_TEXT).filter(([k]) => !UNPREP_KEEP_RESULT_ONLY.includes(k)).map(([key, text]) => ({ key, text }));
}
/** 되돌리기 파일이 멈춘 까닭(서버 UNPREP_FAILS 와 1:1 · 시험 대조). */
export const UNPREP_FAIL_TEXT = Object.freeze({
  args: '계정 이름이 규칙에 맞지 않음', 'not-root': 'root 로 돌지 않음', 'acct-root': 'uid 0 계정', 'no-runuser': 'runuser 가 없음', 'acct-home': '홈 디렉터리가 없거나 이상함(심링크 · 폴더 아님 · 규칙 밖 글자 · 들어갈 수 없음)',
  'key-symlink': '.ssh 또는 authorized_keys 가 심링크', 'key-write': 'authorized_keys 를 안전하게 바꾸지 못함(원본 그대로)', 'acct-lookup': '계정 정보를 읽지 못함(이름 서비스) — 없다고 단정하지 않음',
});
export function unprepResultText(u) {
  if (!u) return null;
  const parts = [u.code === 'lost' ? (LOST_WHY_TEXT[u.why] || LOST_WHY_TEXT['no-result']) : '',   // 통합 반증 2차 new 1: 결과를 못 받은 까닭(재시작 · 시한 · 배달 안 됨)을 보인다
    u.fail ? `멈춤 — ${UNPREP_FAIL_TEXT[u.fail] || '알 수 없는 까닭'}` : '', u.noacct ? '그 계정이 서버에 없음' : u.removed ? `키 줄 ${u.removed}개 거둠` : u.absent ? '이 노드 키가 원래 없음' : '',
    u.keys != null && !u.noacct ? `남은 키 ${u.keys}줄` : '', u.asked ? (u.deleted ? '계정 지움' : u.keep ? `계정 둠 — ${UNPREP_KEEP_TEXT[u.keep] || u.keep}` : '') : ''].filter(Boolean).join(' · ');
  // 반증 unprep-5: 계정이 없어 아무것도 하지 않은 것을 '되돌림' 이라 하지 않는다
  // 반증 2차 unprep2-1: 계정을 찾지 못한 것은 '없음' 과 '이름 서비스 장애' 를 가를 수 없다 — 성공이라 하지 않는다(키가 남았을 수 있다)
  if (u.code === 'ok' && u.noacct) return { tone: 'warn', label: '계정을 찾지 못함 — 키를 거두지 못했을 수 있음', sub: '계정이 없거나 이름 서비스(LDAP · SSSD)가 응답하지 않습니다 — 서버에서 확인하세요.' };
  return { tone: u.code === 'ok' ? 'ok' : u.code === 'partial' || u.code === 'lost' ? 'warn' : 'bad', label: UNPREP_CODE_TEXT[u.code] || u.code, sub: [parts, u.homeLeft ? '홈 폴더는 남았을 수 있음(userdel 이 다 지우지 못함)' : ''].filter(Boolean).join(' · ') };
}
/** 되돌리기 할 수 있나(순수) — 준비 계정이 정해짐 · 진행 중 작업 없음 · root 아님. */
export function unprepRowState(r) {
  const c = r?.cred || {};
  const credOk = c.state === 'ok' || c.state === 'ambig';
  return { can: credOk && !r?.job && r?.username !== 'root', needPick: c.state === 'ambig' };
}
