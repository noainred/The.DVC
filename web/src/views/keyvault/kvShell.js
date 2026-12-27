/**
 * keyvault/kvShell.js — 키볼트 껍데기(KeyVaultSettings.jsx)의 판정(순수): 열어 둔 폼과 고른 칸 · 주소에 적는 대상.
 *
 *  · 계정 추가 폼은 고른 칸(법인 · 구분)으로 시작한다. 칸을 옮기면 닫는다 — 남겨 두면 보고 있는 법인과 저장되는 법인이 다르다.
 *    고치기와 대상 하나의 전용 계정은 자리가 폼에 정해져 있어 그대로 둔다.
 *  · 주소의 대상은 지금 연 대상이다. 닫으면 주소에서도 뺀다(새로 고칠 때 닫은 것이 다시 열리지 않게).
 *  · 접속 시험(가져오기 ⑤)은 계정을 저장까지 한다 — 끝난 시험이 지금 보이는 숫자에 들어 있는지는 서버가 준 두 시각으로 견준다(jobNote). 브라우저 시계와는 견주지 않는다.
 */
import { kvHref } from './kvText.js';

/** 칸을 옮길 때 닫아야 할 폼인가. */
export function closesForm(form, prev, next) {
  if (!form || form.account || form.ref || !prev || !next) return false;
  return prev.corp !== next.corp || prev.kind !== next.kind;
}
/** 지금 고른 칸이 이 대상을 담고 있는가 — ‘전체’ 이거나 그 구분, 또는 그 바탕. */
export const coversTarget = (sel, t) => !!sel && !!t && sel.corp === t.corp && (sel.kind === '' || sel.kind === t.kind || sel.kind === t.base);
/** 연 대상에 맞춰 옮겨 갈 칸(이미 담고 있거나 대상을 못 읽었으면 null — 옮기지 않는다). */
export const cellForTarget = (sel, t) => (!t || typeof t.corp !== 'string' || !t.kind || coversTarget(sel, t) ? null : { corp: t.corp, kind: t.kind });

/** 계정 탭의 주소 — 연 대상이 있으면 그 대상까지. */
export const accountsHash = (ref) => (ref ? kvHref(ref) : '#/settings/key-vault/accounts');

export const NO_JOB = Object.freeze({ running: false, asked: '' });
/**
 * 접속 시험의 상태를 새로 읽었다 — 키볼트를 다시 읽어야 하는가. viewAt = 지금 보이는 키볼트를 서버가 만든 때, job = 가져오기 상태의 job(없으면 null).
 * 도는 것을 보고 있던 시험이 끝났으면 언제나, 끝난 뒤에 처음 보는 시험이면 읽은 때보다 뒤에 끝났을 때 읽는다. 같은 시험으로는 한 번만 읽는다(asked) — 서버 시계가 뒤로 가 읽은 때가 여전히 앞이어도 되풀이하지 않는다. 돌던 시험이 사라졌으면(포탈이 다시 시작함) 거기까지 저장된 것이 있을 수 있다.
 * @returns {{next:{running:boolean, asked:string}, reload:boolean}}
 */
export function jobNote(was, job, viewAt) {
  const running = !!job?.running; const mark = job && !running ? `${job.id}:${job.endedAt || ''}` : ''; const due = job ? !running && job.endedAt > 0 && (was.running || !(viewAt > job.endedAt)) && was.asked !== mark : was.running;
  return { next: { running, asked: due && mark ? mark : was.asked }, reload: due };
}
