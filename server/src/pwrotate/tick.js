/**
 * pwrotate/tick.js — 변경 뒤 재검증(안정성 9번) 시각 확인. 중앙에서만 · 10분마다 · 이 기능을 한 번도 쓰지 않은 설치본(DB 파일 없음)에서는 아무것도 하지 않는다.
 * 데모(mock) 모드에서는 데모 저장소의 회차만 본다 — 실제 회차의 재검증 예약은 실제 데이터 소스로 돌아온 뒤에 돈다(demoMode.js).
 * 틱 한 번은 회차 목록 한 문장(재검증 시각이 된 회차 — 오래된 것부터 상한까지)만 읽는다 — 재검증 시각이 된 회차가 있을 때만 접속이 나간다(한 번에 한 회차).
 */
import { fileMissing } from '../util/fileMissing.js';
import { config } from '../config.js';
import { pwDbFile } from './db.js';
import { demoNow, inMode } from './demoMode.js';

const TICK_MS = 10 * 60_000;
let timer = null;
let running = false;

export const pwRotateTickOnce = () => inMode(demoNow(), tickOnce);
async function tickOnce() {
  if (running) return;
  if (fileMissing(pwDbFile())) return;   // 원장 DB 가 없으면(이 기능을 쓴 적 없음) 아무것도 하지 않는다 — DB 를 만들지 않는다
  running = true;
  try { const { learnUnits } = await import('./targets.js'); await learnUnits(); }   // 재검증보다 먼저 — 그 주소에 다른 장비가 들어온 것을 알아보려면 바꾼 장비의 서비스 태그가 적혀 있어야 한다
  catch (e) { console.warn(`[pwrotate] iDRAC 서비스 태그 적기 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); }
  try { const { tick } = await import('./runner.js'); await tick(); }
  catch (e) { console.warn(`[pwrotate] 재검증 확인 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); }
  try { const { noteTargetsDaily } = await import('./policyView.js'); await noteTargetsDaily(); }   // 하루 한 번 — 새로 보인 서버의 날짜(정책 준수 현황)
  catch (e) { console.warn(`[pwrotate] 대상 목록 기록 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); }
  finally { running = false; }
}

export function startPwRotateTick() {
  if (config.agent?.centralUrl) return;   // 법인 엣지는 회차를 갖지 않는다
  if (timer) return;
  timer = setInterval(() => { pwRotateTickOnce().catch(() => {}); }, TICK_MS);
  timer.unref?.();
}
