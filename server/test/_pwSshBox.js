/**
 * test/_pwSshBox.js — 비밀번호 일괄 변경 시험의 **가짜 SSH 서버가 받은 명령을 실제로 돌리는** 자리: 명령 글을 정규식으로 알아보고 답을 지어내지 않는다. `_pwLinuxBox.js`(이 컴퓨터의 `/bin/sh` + 가짜 su · sudo · chpasswd)가
 * 돌린 답을 그대로 돌려준다 — 명령의 꼴이 바뀌어도 시험이 따라 바뀌지 않는다. 인증(로그인)은 부르는 시험의 ssh2 서버가 맡는다.
 *
 * 계정표(`users` — Map: 계정 → { pw, … })가 그 서버의 상태다. 명령마다 표에서 서버 한 대를 만들어 돌리고, chpasswd 가 바꾼 값을 표에 되적는다 — 시험이 표를 바깥에서 고쳐도 다음 명령부터 그대로 보인다.
 *  · 표의 칸: pw = 지금 비밀번호('' = 빈 비밀번호 — shadow 의 칸도 비어 해시를 대조할 수 없다) · sudo = 이 계정의 비밀번호를 묻는 sudo 를 쓸 수 있다 ·
 *    noHash = 이 서버에는 해시를 대조할 도구가 없다(변경 명령이 '칸이 바뀌었나' 를 보는 것은 된다) · noShadow = 해시를 아예 볼 수 없다(비밀번호를 /etc/shadow 말고 다른 곳에 두는 서버 — 둘 다 unknown 이다)
 *  · su 가 묻는가 · sudo 가 묻지 않는가는 부르는 쪽이 정한다(`lax` · `nopasswd`).
 * 계정은 `_pwLinuxBox.js` 가 아는 셋(root · admin · svc)이다.
 */
import { linuxBox, closeBoxes } from './_pwLinuxBox.js';
export { linuxBox, closeBoxes };

/** 명령의 갈래(시험이 무엇이 나갔는지 센다). 차례가 중요하다 — 점검에도 `PWR ask=` 가, 변경에도 `PWR hash=` 가 있다. */
export function kindOf(cmd) {
  if (/PWR end/.test(cmd)) return 'probe';
  if (/\bchpasswd\b/.test(cmd)) return 'change';
  if (/PWR hash=/.test(cmd)) return 'hash';
  if (/PWR ask=/.test(cmd)) return 'sudo';
  return / su "\$1" -c "\$2"/.test(cmd) ? 'su' : 'other';
}
/** 비밀번호를 확인하는 su 의 상대 계정 — 그 밖의 명령에서 su 는 root 로 올라가는 길뿐이다. */
const suTarget = (cmd) => (kindOf(cmd) === 'su' ? /' pwr '([A-Za-z0-9._-]{1,32})' /.exec(cmd)?.[1] : '') || 'root';

const ACCOUNTS = ['root', 'admin', 'svc'];
const LOGIN_AS = { root: 'PWU=0; export PWU; ', svc: 'PWU=1001; export PWU; ' };
/** 빈 비밀번호 계정의 shadow 칸은 정말로 비어 있다. */
const EMPTY = 'sed "s/:=:/::/" "$HOME/etc/shadow" > "$HOME/etc/shadow.e" && mv "$HOME/etc/shadow.e" "$HOME/etc/shadow"';

/**
 * @param {Map<string, object>} users 계정표
 * @param {{lax?:(account:string)=>boolean, nopasswd?:(who:string)=>boolean, onRun?:(who:string, kind:string)=>void, onChange?:(account:string)=>void}} [o]
 *   lax = 그 계정으로 하는 su 가 비밀번호를 묻지 않는다 · nopasswd = 그 로그인 계정의 sudo 가 묻지 않는다 · onRun = 명령 하나를 받았다(`kindOf`) · onChange = 그 계정의 비밀번호가 바뀌었다(답을 돌려주기 전)
 * @returns {{run:(who:string, cmd:string, stdin?:string)=>Promise<{code:number, stdout:string, stderr:string}>, onExec:(who:()=>string)=>Function}} onExec = ssh2 세션의 'exec' 처리기를 만든다
 */
export function sshBox(users, { lax = () => false, nopasswd = () => false, onRun, onChange } = {}) {
  const run = async (who, cmd, stdin = '') => {
    onRun?.(who, kindOf(cmd));
    const has = ACCOUNTS.filter((a) => users.has(a)); const blind = [...users.values()].some((u) => u.noShadow);
    const box = linuxBox({ pw: Object.fromEntries(has.map((a) => [a, users.get(a).pw])), su: lax(suTarget(cmd)) ? 'trust' : 'ask', sudo: nopasswd(who) ? 'nopasswd' : users.get(who)?.sudo ? 'admin' : 'none', noHash: blind || [...users.values()].some((u) => u.noHash), loginRc: `${LOGIN_AS[who] || ''}${EMPTY}` });
    const r = await box.sh.exec(cmd, 0, { stdin });
    for (const a of has) { const v = box.value(a); if (v !== users.get(a).pw) { users.get(a).pw = v; onChange?.(a); } }
    return blind ? { ...r, stdout: r.stdout.replace(/^PWR hash=(changed|same)$/m, 'PWR hash=unknown') } : r;
  };
  const onExec = (who) => (accept, _reject, info) => {
    const cmd = String(info.command); const st = accept(); let input = '';
    const go = async () => { const r = await run(who(), cmd, input); st.write(r.stdout); st.stderr.write(r.stderr); st.exit(r.code ?? 1); st.end(); };
    if (kindOf(cmd) === 'probe') { go(); return; }          // 점검은 표준 입력이 없다 — 끝을 기다리지 않는다
    st.on('data', (d) => { input += d; }); st.on('end', go);
  };
  return { run, onExec };
}
