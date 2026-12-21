/**
 * idrac/hostForm.js — iDRAC 주소 꼴 하나(순수 — 파일 · 설정을 읽지 않고 util 하나만 쓴다 · 66회차 R66W-2 로 등록부에서 떼어 냈다).
 *   등록(`idrac/registry.js normalize`) · 연결 시험(`testServer`) · 비밀 승계 비교(`testHostKey`) · 랙 가림 재료(`rack/material.js hostFormsOf`) ·
 *   온보딩 분석의 iDRAC 주소 키(`bmusage/onboard/importAnalyze.js idracKeyOf` — 순수 모듈이라 등록부를 들일 수 없었다)가 모두 이 함수를 쓴다.
 *   66회차 R66W-2(W 재현 · 65회차 R65S-1 이 만든 어긋남): 온보딩 분석은 '스킴://' 만 떼는 자기 키를 써서 'https:\\x' · 'Https:/x' · 'https:///x' 를
 *   이미 등록된 'https://x' 와 다른 주소로 보았다 — 65회차부터 등록은 그 꼴들을 'https://x' 로 저장하므로 같은 host 항목이 둘 생겼다(파일 안 중복도 못 잡음).
 */
import { trimTrailingSlashes } from '../util/trimSlashes.js'; // 155회차: 끝 '/' 제거는 선형으로(정규식 /\/+$/ 는 O(n²))

/**
 * 65회차 R65S-1(S 관찰 · 메인 재현 — 이 등록부가 생긴 때부터): 등록 · 연결 시험이 받는 iDRAC 주소의 꼴은 이 함수 하나로 정한다.
 *   예전 판은 스킴을 `/^https?:\/\//` 로(대소문자 · 역빗금 구분) 보아, 엑셀이 첫 글자를 대문자로 바꾼 CSV 'Https://idrac-01.example' · 'HTTPS://…' · 'https:\\…' 를
 *   스킴 없는 값으로 읽고 'https://' 를 한 번 더 붙여 저장했다('https://HTTPS://idrac-01.example' — URL 이 읽는 이름은 'https'). 수집은 'https' 로 붙다 실패하고,
 *   랙 가림 재료는 그 'https' 를 주소로 삼아 운영자 화면에 의도한 FQDN 을 원문으로 보이고 낱말 'https' 를 가렸다. 'ssh://…' 처럼 다른 스킴도 같은 꼴로 저장됐다.
 * 규칙: 스킴은 대소문자 무시 · 스킴 뒤 빗금 · 역빗금 묶음과 경로의 역빗금은 URL 이 http · https 에서 읽는 대로 빗금 · 겹친 스킴(옛 판이 저장한 'https://HTTPS://x')은 **안쪽 스킴**(사람이 적은 것)으로 ·
 *   http · https 밖의 스킴은 `issue` · 스킴이 없으면 https · 끝 '/' 제거. `host` 는 issue 가 있어도 그 꼴로 돌려준다(랙 가림 재료가 옛 저장값에서 의도한 이름을 찾게 —
 *   접속에는 쓰지 않는다: 접속처는 관리자가 다시 저장할 때만 바뀐다(`util/secretCarry.js` — 저장 비밀번호를 새 접속처로 옮기지 않는다)).
 *   `nested` — 떼어 낸 스킴 수(2 이상이면 옛 판이 겹쳐 저장한 값). 외부 입력 정규식은 앵커 + 짧은 상한(스킴 32자) · 겹침은 8번까지 — 길이 상한은 부르는 쪽이 먼저 자른다(155회차).
 * 66회차 R66S-1(S 재현 · 65회차가 덜 고친 것 — 등록부가 생긴 때부터): 65회차 규칙은 스킴 글자 꼴(대소문자 · 빗금 · 역빗금)만 알아, URL 이 지우는 글자(탭 · 줄바꿈 — 'HT<탭>TPS://x')와
 *   IDNA 가 지우거나 접는 글자(ZWSP · SHY · 전각 'ｈｔｔｐｓ://x')가 낀 스킴을 스킴 없는 값으로 읽고 'https://' 를 붙여 저장했다(URL 이 읽는 이름 'https' — R65S-1 과 같은 증상).
 *   글자 목록을 늘리지 않고 **꼴로** 막는다: ① URL 처럼 탭 · 줄바꿈(U+0009 · 000A · 000D)을 먼저 지운다 ② 스킴을 떼고 남은 글의 권한부(첫 / \ ? # 앞 — URL 이 이름 · 포트로 읽는 곳)
 *   바로 뒤가 ':' + 빗금 · 역빗금이거나 빗금 · 역빗금 둘 이상이면 **스킴 흉내**(`SCHEME_LIKE` — 숨은 글자 · 전각 · 빠진 콜론 · 'ssh:/x') — `issue` 로 거절하고 그 앞부분을 떼어 겹침으로 센다
 *   (옛 판이 그렇게 저장한 값이면 `nested ≥ 2` 와 안쪽 이름을 돌려줘 랙 재료가 사람이 적은 이름을 찾는다). iDRAC 주소의 권한부 뒤에 빈 포트 + 경로나 빈 마디('//')가 오는 정당한 꼴은 없다.
 *   ③ '?' · '#' 는 거절 — 수집은 저장값 뒤에 Redfish 경로를 그대로 잇는다(`redfish.js` `${base}${path}` — 경로가 질의 · 조각으로 들어가 늘 실패) · 'ssh:?//x' 같은 꼴은 URL 이 'ssh' 를 이름으로 읽는다.
 *   ④ 결과 대조 — 그래도 URL 이 읽는 이름이 스킴 낱말(http · https)이면 스킴을 못 알아본 것이다('https' 만 · 'http://HTTPS') — 같은 사유로 거절한다(안쪽 이름은 모른다).
 *   ⑤ **두 읽기 대조** — 같은 입력을 뼈대(NFKC + 기본 무시 글자 `Default_Ignorable_Code_Point` 를 지운 꼴 — IDNA 가 이름에서 하는 일과 같은 방향)로도 읽어 URL 이름이 다르면 거절한다
 *      ('ssh/<ZWSP>/x' · 'ssh/／/x' 처럼 숨은 글자 · 전각 글자가 빗금 사이에 끼어 ②가 못 보는 꼴 — 메인 무작위 대조가 찾음). 글자 목록이 아니라 유니코드 속성 · 정규화로 —
 *      이름 안의 무시 글자('idrac<ZWSP>.example')는 두 읽기가 같아 받는다(URL 이 지우고 읽는다).
 *   ⑥ 안쪽 공백 글자(`White_Space` — 끝은 다듬고 탭 · 줄바꿈은 ①)는 거절 — URL 이름에는 들 수 없고 경로의 공백('ssh/ /x' — URL 이 'ssh' 를 읽는다)은 iDRAC 주소에 쓸 일이 없다.
 *   ⑦ 글자 · 숫자에 붙지 않은 결합 문자(빗금 · 콜론 · 처음 뒤의 `\p{M}` — 'ssh/<U+0301>/x' 는 사람에게 빗금 둘로 보인다)는 거절 — IDNA 도 낱말 첫 결합 문자를 받지 않는다(정당한 이름은 글자 뒤에만).
 */
const HTTP_SCHEME = /^(https?):[/\\]+/i;                       // URL 이 http · https 에서 읽는 꼴 — 스킴 뒤 빗금 · 역빗금 묶음
const OTHER_SCHEME = /^([A-Za-z][A-Za-z0-9+.-]{0,31}):[/\\]{2}/;   // 그 밖의 스킴('ssh://' · 'ftp:\\')
const SCHEME_LIKE = /^[^/\\?#]*(?::[/\\]+|[/\\]{2,})(?=[^/\\])/;   // 66회차: 스킴 흉내 — 권한부 바로 뒤 ':' + 빗금 · 빗금 둘, 그 뒤에 글이 있을 때(끝 빗금은 아래에서 지운다 · 앵커 · 선형)
const URL_TAB_NL = /[\t\n\r]/g;                                  // WHATWG URL 이 입력 어디서나 지우는 글자 — 수집(`new URL`)이 읽는 대로
export const QUERY_REASON = 'iDRAC 주소에는 ‘?’ · ‘#’ 를 넣을 수 없습니다 — 수집이 주소 뒤에 Redfish 경로를 붙여 읽습니다.';
export const SCHEME_LIKE_REASON = 'iDRAC 주소 앞부분에 스킴을 흉내 낸 글이 겹쳐 있습니다(보이지 않는 글자 · 전각 글자 · 빠진 콜론 · 빗금 둘 등) — ‘https://주소’ 꼴로 다시 넣어 주세요.';
export const SPACE_REASON = 'iDRAC 주소 안에 공백 글자가 있습니다 — 지우고 다시 넣어 주세요.';
const WHITE_SPACE = /\p{White_Space}/u;
export const ORPHAN_MARK_REASON = 'iDRAC 주소에 글자에 붙지 않은 결합 문자(악센트 등)가 있습니다 — 지우고 다시 넣어 주세요.';
const ORPHAN_MARK = /(?:^|[^\p{L}\p{N}\p{M}])\p{M}/u;
export const READ_DIFF_REASON = 'iDRAC 주소가 보이지 않는 글자 · 전각 글자 때문에 다른 주소로 읽힙니다 — 그 글자를 지우고 ‘https://주소’ 꼴로 다시 넣어 주세요.';
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;
const urlNameOf = (host) => { try { return new URL(host).hostname; } catch { return null; } };   // 형식 오류(null)는 부르는 쪽(등록 · 연결 시험)이 따로 거절한다
const urlOriginOf = (h) => { try { const u = new URL(h); return `${u.protocol}//${u.host}`; } catch { return null; } };   // 수집(`redfish.js` — new URL)이 실제로 붙는 곳

/**
 * 66회차 R66W-3(W 추정 · 메인 A/B 재현 · 65회차가 만든 어긋남): 저장된 주소(옛 판이 저장한 값일 수 있다)를 지금 꼴(canonIdracHost)로 읽으면 **접속처가 바뀌는가**.
 *   참 = 옛 판이 겹쳐 저장한 값('https://HTTPS://x' — 수집은 'https' 로 붙는다 · 지금 꼴 x 는 다른 접속처) · 원문을 URL 로 못 읽는 값.
 *   거짓 = 겉모양만 다른 값(경로 역빗금 'https://x\\redfish' — URL 이 빗금으로 읽는다)과 지금 꼴로 저장된 값.
 *   65회차는 새 값만 지금 꼴로 바꾸고 저장값은 원문으로 비교해, 겉모양만 다른 옛 항목도 '접속처가 바뀜' 으로 판정했다(연결 시험의 거짓 문구 · 무관한 갱신의 비밀 버림 · 온보딩의 본인 OTP).
 */
export function savedHostMoves(saved) {
  const raw = String(saved ?? '').trim().slice(0, 2048);
  return urlOriginOf(raw) !== urlOriginOf(canonIdracHost(raw).host);
}
/**
 * 비밀 승계 · 결속 비교에 쓰는 **저장값 쪽 키**(새 값 쪽은 canonIdracHost(새 값).host): 접속처가 그대로면 지금 꼴(겉모양 차이는 이동이 아니다),
 *   바뀌면 원문 그대로(지금 꼴의 새 값과 늘 달라 '이동' — 65회차 원칙: 옛 판이 깨진 꼴로 저장한 항목의 접속처는 관리자가 다시 저장할 때만 바뀌고 저장 비밀은 따라가지 않는다).
 *   등록 저장(`registry.js normalize`) · 연결 시험(`testServer`) · 온보딩 결속(`importAnalyze.js bindNameDecision`)이 이 함수 하나를 쓴다.
 */
export function savedCarryKey(saved) {
  return savedHostMoves(saved) ? String(saved ?? '') : canonIdracHost(String(saved ?? '').trim().slice(0, 2048)).host;
}

export function canonIdracHost(raw) {
  const c = canonIdracCore(raw);
  if (c.issue) return c;
  const name = urlNameOf(c.host);
  if (name === 'http' || name === 'https') return { ...c, issue: SCHEME_LIKE_REASON };   // ④
  const plain = String(raw ?? '').trim().replace(URL_TAB_NL, '');
  if (WHITE_SPACE.test(plain)) return { ...c, issue: SPACE_REASON };   // ⑥
  if (ORPHAN_MARK.test(plain)) return { ...c, issue: ORPHAN_MARK_REASON };   // ⑦
  const bone = plain.normalize('NFKC').replace(DEFAULT_IGNORABLE, '');
  if (name !== null && bone !== plain) {   // ⑤ 뼈대가 다를 때만(거의 모든 값은 ASCII — 한 번 비교)
    const k = canonIdracCore(bone);
    if (k.issue || urlNameOf(k.host) !== name) return { ...c, issue: READ_DIFF_REASON };
  }
  return c;
}
function canonIdracCore(raw) {
  let s = String(raw ?? '').trim().replace(URL_TAB_NL, '');
  let scheme = 'https';
  let issue = null;
  let nested = 0;
  for (let i = 0; i < 8; i++) {
    const m = HTTP_SCHEME.exec(s) || OTHER_SCHEME.exec(s);
    if (m) {
      const sc = m[1].toLowerCase();
      if (sc !== 'http' && sc !== 'https') issue = issue || `iDRAC 주소는 http · https 주소만 넣을 수 있습니다(받은 스킴 ‘${sc}’).`;
      scheme = sc; s = s.slice(m[0].length); nested++;
      continue;
    }
    const d = SCHEME_LIKE.exec(s);   // 알아보는 스킴이 아닌데 스킴 꼴(66회차) — 거절하고 떼어 안쪽 이름을 본다
    if (!d) break;
    issue = issue || SCHEME_LIKE_REASON;
    s = s.slice(d[0].length); nested++;
  }
  if (HTTP_SCHEME.test(s) || OTHER_SCHEME.test(s) || SCHEME_LIKE.test(s)) issue = issue || 'iDRAC 주소의 스킴이 너무 여러 번 겹쳤습니다.';
  if (s.includes('\\')) s = s.replaceAll('\\', '/');   // 경로의 역빗금 — URL 이 http · https 에서 빗금으로 읽는다
  if (!issue && (s.includes('?') || s.includes('#'))) issue = QUERY_REASON;
  return { host: trimTrailingSlashes(`${scheme}://${s}`), issue, nested };
}
