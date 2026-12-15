/**
 * routes/api/cvpKeyMask.js — /tools/cvp 라우트 공통 MAC 가림 미들웨어(v3.65 · 판정은 cvp/keyMask.js 하나).
 *  - 관리자(isAdminDetailUser — isAdminReq)는 지나간다.
 *  - 비관리자: ① 요청 질의 · 본문의 **키 칸**(key · deviceKey …) 토큰 → 원래 장비 키(목록에서 받은 토큰으로 상세 · 포트 구성도 · 계열을 연다) ·
 *    MAC 모양 원문 → 모르는 토큰('없는 장비' 와 같은 답 — 원문으로 장비 여부를 맞춰 보지 못하게). 키 칸이 아닌 칸(q · a · b · id …)은 손대지 않는다 —
 *    반증 R1(재현): 모든 칸을 되돌리면 위치 찾기 q=<토큰> 이 원래 키(MAC)로 바뀌어 입력 되돌림(query.value)으로 원문이 돌아왔다.
 *    ② res.json 을 감싸 응답의 MAC 모양 글자를 가린다(색인 없이 모양으로 — cvp/keyMask.js 머리말 · 큰 배열은 시간 기준 양보).
 *  - res.send(CSV 등)는 감싸지 않는다 — 비관리자가 받는 CVP 비JSON 응답은 devices.csv 하나이고(그것도 data.csv 권한 — 관리자 전용) 스스로 같은 maskKeyString 을 쓴다.
 *    설정 백업 내려받기 · 찾기 CSV · 서버 목록 CSV 는 관리자 전용.
 */
import { isAdminReq } from '../../auth/addressMask.js';
import { maskDeviceKeysAsync, requestKeyValue, KEY_PROPS } from '../../cvp/keyMask.js';

// 키 칸만 — 웹이 토큰을 싣는 칸은 key · deviceKey 뿐이다(CvpTool · CvpInterfaces · CvpPortMap · CvpFlow — 반증 2차 확인 · 시험 macMask365 ⑦ ⑨)
const resolveAll = (o) => {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return;
  for (const k of Object.keys(o)) {
    if (!KEY_PROPS.has(k)) continue;
    const v = o[k];
    if (typeof v === 'string') { const r = requestKeyValue(v); if (r !== v) o[k] = r; }
    else if (Array.isArray(v)) o[k] = v.map((x) => (typeof x === 'string' ? requestKeyValue(x) : x));
  }
};
const SKIP_TOP = new Set(['query']);   // 위치 찾기의 입력 되돌림 — 사용자가 넣은 글자는 그대로(가리면 그 자체가 단서)

// 반증 5차 V1: 비관리자 요청 글자의 '\0' 을 지운다 — 응답의 '\0' 합성 식별자(마디 토큰)는 서버가 만든 것만 남게(사용자가 '%00' 으로 넣은 글자가 입력 되돌림에서
//   토큰이 되면 장비 키 토큰과 같아져 '이 MAC 이 장비 키인가' 를 맞춰 본다). 정상 입력에 '\0' 은 없다.
const NUL = /\u0000/g;
const stripNul = (o, depth = 0) => {
  if (!o || typeof o !== 'object' || depth > 4) return;
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (typeof v === 'string') { if (v.includes('\u0000')) o[k] = v.replace(NUL, ''); }
    else if (v && typeof v === 'object') stripNul(v, depth + 1);
  }
};

export function cvpKeyMaskMiddleware(req, res, next) {
  if (isAdminReq(req)) return next();
  stripNul(req.query);
  stripNul(req.body);
  resolveAll(req.query);
  resolveAll(req.body);
  const json = res.json.bind(res);
  // 비동기로 가리는 동안 라우트가 res.json 을 또 부르면(예외 경로) 첫 응답이 이긴다 — 두 번 보내 '이미 보냄' 오류가 나지 않게.
  //   반증 R5: 부른 순간의 상태 코드를 기억해 보낼 때 다시 세운다(사이에 오류 처리기가 500 으로 바꿔도 첫 응답의 상태).
  let pending = false;
  res.json = (body) => {
    if (pending) return res;
    pending = true;
    const code = res.statusCode;
    maskDeviceKeysAsync(body, { skipTop: SKIP_TOP }).then(
      (b) => { if (!res.headersSent) { res.status(code); json(b); } },
      () => { if (!res.headersSent) { res.status(500); json({ ok: false, reason: '응답의 MAC 을 가리지 못했습니다.' }); } },
    );
    return res;
  };
  return next();
}
