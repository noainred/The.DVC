/**
 * scripts/obsidian/limit.mjs — 명령 하나를 시한 안에서 돌린다. 넘기면 그 명령과 자식 프로세스를 모두 끝내고 끝 코드 124.
 * 맥에는 `timeout` 이 없다. 끝나지 않는 실행이 하나 있으면 launchd 는 다음 날의 실행을 시작하지 않는다 — 알림 없이 갱신이 멈춘다.
 *
 * 사용: node limit.mjs <초> <명령> [인자 …]
 */
import { execFileSync, spawn } from 'node:child_process';

const [sec, cmd, ...rest] = process.argv.slice(2);
const child = spawn(cmd, rest, { stdio: 'inherit' });
/** 자식 · 손자 … 의 번호(맥 · 리눅스 공통의 ps 로). */
function family(root) {
  const kids = new Map();
  for (const l of execFileSync('/bin/ps', ['-ax', '-o', 'pid=', '-o', 'ppid='], { encoding: 'utf8' }).split('\n')) { const [p, pp] = l.trim().split(/\s+/).map(Number); if (p) kids.set(pp, [...(kids.get(pp) || []), p]); }
  const out = []; const go = (p) => { out.push(p); for (const k of kids.get(p) || []) go(k); }; go(root); return out;
}
const stop = (sig) => { let l = [child.pid]; try { l = family(child.pid); } catch { /* ps 가 없으면 그 명령만 */ } for (const p of l.reverse()) { try { process.kill(p, sig); } catch { /* 이미 끝남 */ } } return l; };
const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
let late = false;
const timer = setTimeout(() => {
  late = true; console.log(`[limit] ${sec}초를 넘겨 멈춥니다: ${cmd} ${rest.join(' ')}`);
  // 직계 자식이 먼저 끝나도 손자가 남을 수 있다 — 모두 끝났는지 보고, 5초를 넘긴 것은 강제로 끝낸 뒤에 나간다.
  const l = stop('SIGTERM'); const end = Date.now() + 5000;
  setInterval(() => { const left = l.filter(alive); if (left.length && Date.now() < end) return; for (const p of left) { try { process.kill(p, 'SIGKILL'); } catch { /* 이미 끝남 */ } } process.exit(124); }, 100);
}, Number(sec) * 1000);
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { stop('SIGTERM'); });
child.on('error', (e) => { console.error(`[limit] ${cmd}: ${e.message}`); process.exit(127); });
child.on('exit', (code, sig) => { if (late) return; clearTimeout(timer); process.exit(sig ? 143 : code ?? 1); });
