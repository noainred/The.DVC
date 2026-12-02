/**
 * routes/api/cvpKeyMask.js — /tools/cvp 라우트 공통 장비 키 가림 미들웨어(v3.65 · 판정은 cvp/keyMask.js 하나).
 *  - 관리자(isAdminDetailUser — isAdminReq)는 지나간다.
 *  - 비관리자: ① 요청 질의 · 본문의 토큰 값(masked-…)을 원래 장비 키로 되돌린다(목록에서 받은 토큰으로 상세 · 포트 구성도 · 계열을 연다).
 *    키 칸에 MAC 키 **원문**을 넣으면 모르는 토큰으로 바꿔 '없는 장비' 와 똑같이 답한다(원문으로 장비 여부를 맞춰 보지 못하게).
 *    ② res.json 을 감싸 응답의 MAC 모양 장비 키를 가린다. MAC 모양 키가 없으면(대부분) 아무것도 하지 않는다.
 *  - res.send(CSV 등)는 감싸지 않는다 — CSV 를 내는 CVP 라우트는 스스로 같은 maskKeyString 을 쓴다(devices.csv — 비관리자가 받는 유일한 CVP 비JSON 응답.
 *    설정 백업 내려받기 · 찾기 CSV · 서버 목록 CSV 는 관리자 전용).
 */
import { isAdminReq } from '../../auth/addressMask.js';
import { macKeyIndex, maskDeviceKeysAsync, resolveKeyToken, requestKeyValue, keyIndexFresh, KEY_PROPS } from '../../cvp/keyMask.js';

// 키 칸(key · deviceKey …)은 토큰 → 원래 키, MAC 키 원문 → 모르는 토큰(requestKeyValue). 그 밖의 칸은 토큰만 되돌린다(cvpId · q 등은 그대로).
const resolveAll = (o, idx) => {
  if (!o || typeof o !== 'object') return;
  for (const [k, v] of Object.entries(o)) {
    const one = (x) => (typeof x !== 'string' ? x : KEY_PROPS.has(k) ? requestKeyValue(x, idx) : resolveKeyToken(x, idx));
    if (typeof v === 'string') { const r = one(v); if (r !== v) o[k] = r; }
    else if (Array.isArray(v)) o[k] = v.map(one);
  }
};
const SKIP_TOP = new Set(['query']);   // 위치 찾기의 입력 되돌림 — keyMask.maskDeviceKeys 머리말

export async function cvpKeyMaskMiddleware(req, res, next) {
  if (isAdminReq(req)) return next();
  let idx;
  try { idx = await macKeyIndex(); } catch { return res.status(503).json({ ok: false, reason: '장비 키 가림 색인을 만들지 못했습니다 — 잠시 뒤 다시 시도하세요.' }); }
  if (!idx) return next();
  if (idx.size) {
    resolveAll(req.query, idx);
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) resolveAll(req.body, idx);
  }
  const json = res.json.bind(res);
  // 보내는 순간 세대를 다시 본다 — 라우트가 DB 를 읽는 사이 MAC 키 장비가 새로 쓰였으면(지금은 MAC 키가 0 개였어도) 색인을 다시 만들고 가린다.
  //   가릴 키가 있으면 큰 배열에서 시간 기준으로 양보하며 가린다(maskDeviceKeysAsync — 3만 행 실측 최대 정지 약 20ms).
  //   비동기로 보내는 동안 라우트가 res.json 을 또 부르면(예외 경로의 500) 첫 응답이 이긴다 — 두 번 보내 '이미 보냄' 오류가 나지 않게.
  let pending = false;
  const fail = () => { if (!res.headersSent) { res.status(503); json({ ok: false, reason: '장비 키 가림 색인을 만들지 못했습니다 — 잠시 뒤 다시 시도하세요.' }); } };
  res.json = (body) => {
    if (pending) return res;
    if (keyIndexFresh(idx) && !idx.size) return json(body);
    pending = true;
    (keyIndexFresh(idx) ? Promise.resolve(idx) : macKeyIndex())
      .then((i) => maskDeviceKeysAsync(body, i, { skipTop: SKIP_TOP }))
      .then((b) => { if (!res.headersSent) json(b); }, fail);
    return res;
  };
  return next();
}
