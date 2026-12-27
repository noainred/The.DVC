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
 * 67회차 R67S-1(S 재현 · 66회차 ② 가 만든 것): ② 는 권한부가 무엇이든 떼어 겹침으로 셌다 — 옛 판 · 엣지가 저장한 'https://idrac-p1.example//redfish' ·
 *   'https://10.77.2.2:/console' · 'https://HTTPS://idrac-kr71.mgmt.example//console' 에서 경로 첫 마디('redfish' · 'console')를 안쪽 이름으로 읽어, 랙 재료가 공개 낱말을 가리고
 *   사람이 적은 이름(idrac-kr71…)을 잃어 원문으로 내보냈다 · 연결 시험은 수집과 같은 이름인데 '옛 판이 겹쳐 저장한 꼴' 이라는 거짓 문구를 냈다.
 *   이제 **떼는 것은 앞부분이 스킴 낱말 꼴일 때만**(`SCHEME_WORD` — 뼈대가 글자뿐(+ '+') · 끝 콜론 하나 · 비어도 된다): 점 · 숫자 · 포트 · '@' · 괄호가 든 앞부분(이름 · IP · 포트 ·
 *   userinfo — URL 이 접속처로 읽는 권한부)은 떼지 않고 `EMPTY_PART_REASON` 으로 거절만 한다(새 입력은 여전히 받지 않는다 — 수집이 그 뒤에 Redfish 경로를 붙여 읽지 못한다).
 *   글자뿐인 한 마디 이름('idrac//redfish')은 스킴과 꼴이 같아 뗀다 — 대신 랙 재료는 떼는 단계마다 나온 꼴을 모두 더한다(`idracHostStages` — 더하기만 · 40회차 불변식).
 * 67회차 R67S-2(S 재현 · 66회차 ⑤ 가 만든 것): 뼈대가 ZWNJ · ZWJ(U+200C · U+200D)까지 지워, URL(UTS46 · 문맥 규칙)이 이름에 남기는 정당한 국제화 이름
 *   ('idrac.می<ZWNJ>خواهم.example' · 'idrac.क्<ZWJ>ष.example')을 '다른 주소로 읽힌다' 로 거절했다. 이제 **글자 · 결합 문자 바로 뒤의 ZWNJ · ZWJ 는 뼈대에 남긴다**
 *   (`BONE_DROP` — 지워서 구조(빗금 · 콜론 · 점)가 붙는 것은 앞 글자가 구조 글자일 때뿐이다 · 문맥이 틀린 이름은 URL 이 읽지 못해 형식 검사가 거절한다).
 *   구조 글자 뒤의 것은 예전처럼 지운다('ssh/<ZWNJ>/x' — 사람에게 'ssh//x' 로 보인다).
 * 67회차 R67S-3(S 재현 · 범위 경계 · v2.611 이 일괄 추가만 고친 것): ⑧ URL 이 IPv4 로 읽는 이름은 **적은 글자가 그 정규형과 같을 때만** 받는다 — 선행 0('010.010.010.010' — URL 은
 *   8진 8.8.8.8) · 16진 · 짧은 표기 · 숫자 하나는 사람이 적은 것과 다른 주소로 접속한다(v2.589 '접속 대상은 비정규 거부' · `iprange.js` 와 같은 판단 — 추측하지 않고 거절 · 끝 점 하나는 같은 주소라 받는다).
 * 67회차 R67L-1(L 재현 · 66회차 ④ ⑤ · R66W-3 이 만든 것 · 낮음): 키 · 재료와 저장값 쪽 비교가 등록부 **전 항목** 마다 판정 함수(URL 읽기 · 정규화 두 읽기)와 URL 읽기 서너 번을 돌렸다 —
 *   URL 읽기는 긴 비 ASCII 이름에서 길이 제곱(IDNA 퓨니코드 — 2KB 한자 3.6ms)이라 그런 주소 5천 개에서 온보딩 분석 하나가 이벤트 루프를 약 20초 막았다(65 판 1~1.5초).
 *   이제 ① 키 · 재료 · 연결 시험의 새 값 키는 `canonIdracForm`(판정 없는 꼴 — host · nested 는 `canonIdracHost` 와 같다) ② 저장값 비교는 같은 글 · 같은 접속처 글이면 URL 을 읽지 않는다(`hostMovesOf`)
 *   ③ ⑨ 이름 부분이 DNS 최대(253자)보다 길면 URL 을 읽기 전에 거절(`NAME_LONG_REASON`) ④ 스킴 낱말 판정은 숨은 글자를 뺀 앞부분이 `WORD_VIS_MAX` 보다 길면 정규화하지 않는다(판정은 같다).
 * 68회차 R68S-1(S 재현 · 등록부가 생긴 때부터 — 65 · 66 · 67회차가 덜 고친 갈래): 스킴 없는 주소가 빗금 하나로 시작하면('/ssh://x' · '\\ssh:/x' · '/x//redfish' ·
 *   '/' + 긴 이름 · '/10.0.0.5') 규칙 고리가 아무것도 보지 못하고 'https:///…' 로 저장했다 — URL 은 '//' 뒤 빗금을 건너뛰어 'ssh' 에 붙고, 저장값을 다시 읽으면 다른 꼴 ·
 *   ⑨ · ⑧ 이 빈 이름을 보아 긴 이름을 받고 IP 는 거짓 사유로 거절했다. 이제 빗금 하나로 시작하면 **`EMPTY_NAME_REASON` 으로 거절**하고 꼴은 URL 이 읽는 대로(빗금을 뗀 꼴 —
 *   옛 저장값 'https:///x' 의 꼴과 같다 · 키 · 재료가 같은 주소로 본다). 스킴을 떼고 남은 글이 빈 주소('https://' · '/' · '//' — 끝 빗금을 지워 'https:' 로 저장됐다 ·
 *   68회차 메인 재현)도 같은 사유로 거절한다. 접속처 글(`hostTextOf`)은 http · https 에서 '//' 뒤 빗금 · 역빗금을 URL 처럼 건너뛴다(옛 저장값 'https:///x' 의 이름).
 * 68회차 R68S-2(S 재현 · 67회차 R67S-1 이 만든 것): `idracHostStages` 가 다음 단계가 '<낱말>://' 스킴 떼기인 중간 꼴('https://ssh://x' — URL 이름이 스킴 낱말 'ssh')도 더해
 *   랙 재료가 공개 낱말을 가렸다. 이제 중간 꼴은 **다음 단계가 스킴 흉내 떼기**('idrac//' · 'idrac:/' — 사람이 적은 한 마디 이름일 수 있다)이거나 '://' 앞이 이름 꼴
 *   (점 · 숫자 · 하이픈 — 'idrac-01.example://')일 때만 더한다. '://' 앞 글자뿐 낱말은 스킴으로 본다(65 판과 같다 — rack.md 68회차 '타협한 것').
 * 69회차 구조 재설계(R69L-1 — L 재현 · 66회차 ④ ⑤ 가 만든 것 · 67 · 68회차가 덜 고친 갈래 · 사용자 결정 '구조 재설계'): 판정 하나가 URL 을 세 번 읽었다
 *   (④ 이름 · ⑤ 뼈대 이름 · 등록부 SSRF — 이름 한자 · userinfo 전각 확장이면 IDNA · 퍼센트 부호가 읽을 때마다 들어 5천 행 온보딩 적용이 5~6초 멈췄다).
 *   이제 **URL 은 판정마다 한 번**(`urlNameHead` — 권한부까지)만 읽고 ④ · ⑧ · 등록부 SSRF(`util/ssrfBlock.js hostnameBlockReason`)가 그 이름(`name`)을 쓴다.
 *   ⑤ 는 URL 을 다시 읽지 않고 **글자로** 대조한다 — 뼈대를 같은 규칙(`canonIdracCore`)으로 읽은 접속처 글(`hostTextOf` — 이름 · 포트)이 원래 접속처 글의 뼈대와 같아야 한다
 *   (숨은 글자 · 전각 글자가 구조(빗금 · 콜론 · '@')를 만들거나 지우면 두 글이 갈린다 — 같은 구조면 IDNA 가 이름에서 같은 일을 한다 · 판정 근거는 rack.md 69회차).
 */
const HTTP_SCHEME = /^(https?):[/\\]+/i;                       // URL 이 http · https 에서 읽는 꼴 — 스킴 뒤 빗금 · 역빗금 묶음
const OTHER_SCHEME = /^([A-Za-z][A-Za-z0-9+.-]{0,31}):[/\\]{2}/;   // 그 밖의 스킴('ssh://' · 'ftp:\\')
const SCHEME_LIKE = /^([^/\\?#]*)(?::[/\\]+|[/\\]{2,})(?=[^/\\])/;   // 66회차: 스킴 흉내 — 권한부 바로 뒤 ':' + 빗금 · 빗금 둘, 그 뒤에 글이 있을 때(끝 빗금은 아래에서 지운다 · 앵커 · 선형)
const SCHEME_WORD = /^(?:\p{L}[\p{L}\p{M}+]{0,31})?:?$/u;          // 67회차 R67S-1: 떼어도 되는 앞부분(뼈대) — 스킴 낱말 꼴(글자뿐 · 끝 콜론 하나 · 비어도). 점 · 숫자 · 포트 · '@' 는 권한부다
export const EMPTY_PART_REASON = 'iDRAC 주소의 이름 뒤에 빈 포트(‘:/’)나 빈 경로 마디(‘//’)가 있습니다 — 수집이 그 뒤에 Redfish 경로를 붙여 읽지 못합니다. ‘https://주소’ 꼴로 다시 넣어 주세요.';
// 68회차 R68S-1: 이름이 비었거나 빗금 하나로 시작(스킴 없는 '/x' — 'https:///x' 로 저장돼 다시 읽으면 다른 꼴 · 'https://' · '/' — 'https:' 로 저장됐다)
export const EMPTY_NAME_REASON = 'iDRAC 주소의 이름이 비었거나 빗금(‘/’ · ‘\\’)으로 시작합니다 — ‘https://주소’ 꼴로 넣어 주세요.';
const LEAD_ONE_SLASH = /^[/\\](?![/\\])/;                            // 빗금 하나(둘 이상은 스킴 흉내 — SCHEME_LIKE)
const SCHEME_LETTERS = /^[A-Za-z][A-Za-z+]*$/;                         // 68회차 R68S-2: '://' 앞 낱말이 글자뿐이면 스킴(점 · 숫자 · 하이픈이 있으면 이름 꼴)
export const NONCANON_IP_REASON = 'iDRAC 주소의 IP 가 정규 표기가 아닙니다(선행 0 은 8진수 · 0x 는 16진수로 읽혀 적은 것과 다른 주소로 접속할 수 있습니다) — ‘10.0.0.5’ 꼴로 적어 주세요.';
const IPV4_NAME = /^\d{1,3}(?:\.\d{1,3}){3}$/;
// 67회차 R67L-1: 이름 부분 글자 수 상한 — DNS 이름 최대 길이(ASCII 꼴 253자). 적은 이름이 이보다 길면 ASCII 꼴은 더 길다(퓨니코드는 글자마다 1자 이상) —
//   예외는 URL 이 지우거나 합치는 글자(무른 하이픈 · 분해형 한글)로만 253자를 넘긴 이름뿐이고 그런 값도 거절한다(입력 글자 수 상한 — rack.md 67회차 '타협한 것').
const NAME_MAX = 253;
// 67회차 R67L-1: 스킴 낱말 판정(SCHEME_WORD — 33 코드 포인트 이하)이 참일 수 있는 앞부분의 숨은 글자를 뺀 UTF-16 길이 상한 — 이보다 길면 정규화(NFKC — 결합 문자 2천 자에 1.2ms)를 하지 않는다.
//   NFKC 는 숨은 글자가 아닌 글자를 없애지 않고(전 글자 실측 0) 합성은 최대 4 코드 포인트를 1로 합친다(NFC 안정 글자의 NFD 길이 최대 4 — U+1F82) → 33 × 4 × 2(서로게이트) = 264.
//   두 근거는 `rackR67Lfix1221.test.js` 가 전 글자로 다시 잰다(ICU 가 바뀌어도 상한이 판정을 바꾸지 않는다).
const WORD_VIS_MAX = 264;
export const NAME_LONG_REASON = 'iDRAC 주소의 이름이 너무 깁니다(DNS 이름은 최대 253자) — 주소를 확인해 주세요.';
const URL_TAB_NL = /[\t\n\r]/g;                                  // WHATWG URL 이 입력 어디서나 지우는 글자 — 수집(`new URL`)이 읽는 대로
export const QUERY_REASON = 'iDRAC 주소에는 ‘?’ · ‘#’ 를 넣을 수 없습니다 — 수집이 주소 뒤에 Redfish 경로를 붙여 읽습니다.';
export const SCHEME_LIKE_REASON = 'iDRAC 주소 앞부분에 스킴을 흉내 낸 글이 겹쳐 있습니다(보이지 않는 글자 · 전각 글자 · 빠진 콜론 · 빗금 둘 등) — ‘https://주소’ 꼴로 다시 넣어 주세요.';
export const SPACE_REASON = 'iDRAC 주소 안에 공백 글자가 있습니다 — 지우고 다시 넣어 주세요.';
const WHITE_SPACE = /\p{White_Space}/u;
export const ORPHAN_MARK_REASON = 'iDRAC 주소에 글자에 붙지 않은 결합 문자(악센트 등)가 있습니다 — 지우고 다시 넣어 주세요.';
const ORPHAN_MARK = /(?:^|[^\p{L}\p{N}\p{M}])\p{M}/u;
// 68회차 R68L-1(L 재현 · 66회차 ⑤ 가 만든 것 · 낮음): ⑤ 의 NFKC 는 결합 등급이 섞인 결합 문자 연속을 정렬하느라 연속 길이의 제곱이 든다(2,000자 경로 2ms — 온보딩 5천 행 적용 5~7초 정지).
//   정규화 **앞에서** 결합 문자가 `MARK_RUN_MAX`(랙 문구 정리 `rack/layout.js` 와 같은 30 — UAX #15 흐름 안전 형식) 자보다 길게 이어지면 거절한다(정당한 주소의 글자가 아니다 · 연속의 시작에서만 맞춘다 — 선형).
export const MARK_RUN_MAX = 30;
// 68회차 R68L-1: 판정(⑥ ⑦ ⑤ — 유니코드 속성 정규식 · NFKC)은 입력 전체를 훑는다 — 글자마다 드는 비용이 ASCII 의 수십 배라(전각 확장 U+FDFA 는 NFKC 로 18배) 2,048자(등록부 상한)
//   경로 꼴 하나에 0.2~0.4ms · 5천 행 온보딩에 수 초가 들었다. 판정하는 글의 길이에 상한을 둔다 — 정당한 주소는 'https://' + 이름(DNS 최대 253) + ':' + 포트(5)로 267자를 넘지 않는다
//   (경로는 수집이 그 뒤에 Redfish 경로를 붙여 쓸 데가 없다). 상한을 넘으면 비싼 판정 전에 거절한다(꼴 · 재료 · 키는 `canonIdracForm` — 길이와 무관).
//   넣은 글과 **저장하는 꼴**(스킴 없는 값에 'https://' 가 붙는다) 둘 다 잰다 — 저장값을 다시 판정해도 받아야 이름 · 사용 여부만 고치는 갱신 · 병합이 잠기지 않는다(160회차 R2 의 불변식 · 68회차 메인 정정).
export const HOST_JUDGE_MAX = 300;
export const HOST_LONG_REASON = `iDRAC 주소가 너무 깁니다(넣은 글 · ‘https://’ 를 붙여 저장하는 꼴 모두 최대 ${HOST_JUDGE_MAX}자 — 이름은 253자) — ‘https://주소’ 꼴(포트는 ‘:포트’)로 넣어 주세요.`;
export const MARK_RUN_REASON = 'iDRAC 주소에 결합 문자(악센트 등)가 너무 길게 이어집니다 — 지우고 다시 넣어 주세요.';
const MARK_RUN_LONG = new RegExp(`(?=\\p{M})(?<!\\p{M})\\p{M}{${MARK_RUN_MAX + 1}}`, 'u');
export const READ_DIFF_REASON = 'iDRAC 주소가 보이지 않는 글자 · 전각 글자 때문에 다른 주소로 읽힙니다 — 그 글자를 지우고 ‘https://주소’ 꼴로 다시 넣어 주세요.';
const DEFAULT_IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;
// 67회차 R67S-2: ⑤ 뼈대에서 지우는 글자 — 기본 무시 글자 전부, 단 글자 · 결합 문자 바로 뒤의 ZWNJ · ZWJ 는 남긴다(URL 이 문맥 규칙(비라마 뒤 · 아랍 잇기)으로 이름에 남기는 자리 —
//   지우면 빗금 · 콜론 · 점이 붙는 것은 앞이 구조 글자일 때뿐이라 구조를 숨기지 못한다 · 'क्<ZWJ>.example' 처럼 마디 끝 비라마 뒤도 URL 이 받는다 — 67회차 메인 변이 S11)
const BONE_DROP = /(?<![\p{L}\p{M}])[\u200C\u200D]|(?![\u200C\u200D])\p{Default_Ignorable_Code_Point}/gu;
// 69회차: 뼈대가 지우는 ZWNJ · ZWJ — URL 이 이름을 읽었다면 그 글자를 **이름에 남긴다**(다른 무시 글자는 URL 도 지운다) → 눈과 이름이 다르다. 글자 대조(⑤)가 이것 하나만 따로 본다
//   (첫 판은 빠뜨려 '비라마 + ZWJ + ZWNJ' 이름을 받았다 — 옛 판과 무작위 60만 개 대조에서 108개가 갈려 찾았다).
const LOOSE_JOINER = /(?<![\p{L}\p{M}])[\u200C\u200D]/u;
const urlNameOf = (host) => { try { return new URL(host).hostname; } catch { return null; } };   // 형식 오류(null)는 부르는 쪽(등록 · 연결 시험)이 따로 거절한다
/**
 * 68회차 R68L-1: URL 이 읽는 이름을 **권한부 끝 글자까지만** 잘라 읽는다 — URL 은 경로의 비 ASCII 글을 퍼센트 부호로 바꾸느라 긴 경로(NFKC 로 18배 늘어난 뼈대 —
 *   U+FDFA 2,000자 경로 0.5ms)에서 비쌌다. http · https 의 이름은 권한부(스킴 뒤 빗금 · 역빗금을 건너뛴 곳부터 첫 / \\ ? # 앞 — `hostTextOf` 와 같은 자리)만으로 정해진다
 *   (끝 글자를 함께 넣는다 — 잘린 끝이 공백이면 URL 이 다듬어 다르게 읽을 수 있다). 그 밖의 값은 통째로 읽는다.
 */
function urlNameHead(h) {
  const sp = authoritySpan(h);
  return urlNameOf(sp.special && sp.end < h.length ? h.slice(0, sp.end + 1) : h);
}
export { urlNameHead as _urlNameHeadForTest };   // 시험 전용(68회차 — URL 통째 읽기와 같은 이름인지 대조)
const urlOriginOf = (h) => { try { const u = new URL(h); return `${u.protocol}//${u.host}`; } catch { return null; } };   // 수집(`redfish.js` — new URL)이 실제로 붙는 곳

/**
 * 66회차 R66W-3(W 추정 · 메인 A/B 재현 · 65회차가 만든 어긋남): 저장된 주소(옛 판이 저장한 값일 수 있다)를 지금 꼴(canonIdracHost)로 읽으면 **접속처가 바뀌는가**.
 *   참 = 옛 판이 겹쳐 저장한 값('https://HTTPS://x' — 수집은 'https' 로 붙는다 · 지금 꼴 x 는 다른 접속처) · 원문을 URL 로 못 읽는 값.
 *   거짓 = 겉모양만 다른 값(경로 역빗금 'https://x\\redfish' — URL 이 빗금으로 읽는다)과 지금 꼴로 저장된 값.
 *   65회차는 새 값만 지금 꼴로 바꾸고 저장값은 원문으로 비교해, 겉모양만 다른 옛 항목도 '접속처가 바뀜' 으로 판정했다(연결 시험의 거짓 문구 · 무관한 갱신의 비밀 버림 · 온보딩의 본인 OTP).
 */
export function savedHostMoves(saved) {
  const raw = String(saved ?? '').trim().slice(0, 2048);
  return hostMovesOf(raw, canonIdracCore(raw).host);
}
/**
 * 67회차 R67L-1(L 재현 · 66회차가 만든 것): 저장값 쪽 비교는 등록부 · 병합 행마다 돈다 — URL 읽기(IDNA · 퓨니코드는 긴 비 ASCII 이름에서 길이 제곱 — 2KB 한자 3.6ms)를
 *   원문 · 꼴에 한 번씩 하면 무거운 옛 값 5천 개 위 병합이 88초였다. 같은 글이거나 스킴 + 권한부 글이 같으면 URL 도 같은 접속처로 읽는다(읽지 않는다) ·
 *   이름이 DNS 최대보다 길면 읽지 않고 '이동'(비밀을 따라 보내지 않는 쪽 — 그런 값은 등록 판정 ⑨ 가 거절한다).
 */
function hostMovesOf(raw, form) {
  if (form === raw) return false;
  const a = authorityOf(raw);
  if (a !== null && a === authorityOf(form)) return false;
  if (nameTooLong(raw) || nameTooLong(form)) return true;
  return urlOriginOf(raw) !== urlOriginOf(form);
}
/**
 * 2026-12-22 R71M-2: 새 주소가 저장된 항목과 **다른 접속처**인가(스킴 · 이름 · 포트 — 수집이 실제로 붙는 곳). 표기만 다른 값(':443' · 대소문자)은 거짓.
 *   온보딩 주소 키(`hostKeyOf`)는 포트 · 스킴을 떼어 같은 서버를 찾는 용도라, 공통 비밀번호를 새 접속처에 저장하는 행이 '묶음 아님' 이었다.
 */
export function idracEndpointMoves(saved, next) { return hostMovesOf(String(saved ?? '').trim().slice(0, 2048), canonIdracCore(String(next ?? '').trim().slice(0, 2048)).host); }
/**
 * 비밀 승계 · 결속 비교에 쓰는 **저장값 쪽 키**(새 값 쪽은 canonIdracHost(새 값).host): 접속처가 그대로면 지금 꼴(겉모양 차이는 이동이 아니다),
 *   바뀌면 원문 그대로(지금 꼴의 새 값과 늘 달라 '이동' — 65회차 원칙: 옛 판이 깨진 꼴로 저장한 항목의 접속처는 관리자가 다시 저장할 때만 바뀌고 저장 비밀은 따라가지 않는다).
 *   등록 저장(`registry.js normalize`) · 연결 시험(`testServer`) · 온보딩 결속(`importAnalyze.js bindNameDecision`)이 이 함수 하나를 쓴다.
 */
export function savedCarryKey(saved) {
  const raw = String(saved ?? '').trim().slice(0, 2048);
  const form = canonIdracCore(raw).host;
  return hostMovesOf(raw, form) ? String(saved ?? '') : form;
}
/**
 * 접속처의 열쇠(77회차) — 수집이 실제로 붙는 곳(스킴 · 이름 · 포트)을 한 글로. 같은 접속처면 같은 글이라 색인에 쓴다(둘씩 견주는 판정은 `idracEndpointMoves`). 포트까지 가른다 — NAT 로 포트만 다른 iDRAC 은 다른 장비다.
 *   저장값은 원문이 붙는 곳, 스킴 없는 글은 저장되는 꼴이 붙는 곳. 읽지 못하는 값 · 이름이 너무 긴 값(URL 읽기가 비싸다)은 꼴 그대로. 목록 전체에 되풀이해 묻는 자리라 기억해 둔다.
 */
const _spots = new Map();
export function spotOf(raw) {
  const s = String(raw ?? '').trim().slice(0, 2048); const hit = _spots.get(s); if (hit !== undefined) return hit;
  const at = (h) => { const o = nameTooLong(h) ? null : urlOriginOf(h); return o && /^https?:/.test(o) ? o : null; };
  const form = canonIdracCore(s).host; const out = s ? at(s) || at(form) || form.toLowerCase() : '';
  if (_spots.size >= 20_000) _spots.clear(); _spots.set(s, out);
  return out;
}
/**
 * 꼴만(67회차 R67L-1) — `canonIdracHost` 와 같은 host · nested 를 판정(URL · 정규화 두 읽기 · 공백 · 결합 문자 · IPv4 · 길이) 없이 돌려준다.
 *   키 · 재료(온보딩 분석 색인 · 랙 가림 재료 · 연결 시험의 새 값 키)는 판정이 필요 없다 — 등록부 전 항목에 비싼 읽기를 돌리지 않는다(`canonIdracHost(x).host === canonIdracForm(x).host`).
 */
export function canonIdracForm(raw) { return canonIdracCore(raw); }

/** 등록 · 연결 시험의 판정 — `{ host, issue, nested }`(모양은 65회차부터 그대로). URL 이 읽은 이름까지 받으려면 `judgeIdracHost`(69회차). */
export function canonIdracHost(raw) {
  const { name, ...r } = judgeIdracHost(raw);
  void name;
  return r;
}
/**
 * 69회차 구조 재설계: 판정 + URL 이 읽은 이름(`name` — 판정이 URL 을 읽기 전에 거절하면 없다 · 못 읽으면 null). 등록부는 이 이름으로 SSRF 를 본다(URL 을 다시 읽지 않는다).
 */
export function judgeIdracHost(raw) {
  const c = canonIdracCore(raw);
  if (c.issue) return c;
  if (nameTooLong(c.host)) return { ...c, issue: NAME_LONG_REASON };   // ⑨(67회차 R67L-1) — URL 읽기(IDNA) 전에
  const plain = String(raw ?? '').trim().replace(URL_TAB_NL, '');
  // ⑩(68회차 R68L-1) — 아래 판정은 글 길이에 비례한다. 저장하는 꼴(c.host — 스킴 없는 값은 'https://' 가 붙는다)도 같은 상한이어야
  //   저장값을 다시 판정할 때(이름 · 사용 여부만 고치는 갱신 · 병합) 같은 사유로 잠기지 않는다(68회차 메인 정정 — 첫 판은 넣은 글만 재서 스킴 없는 293~300자를 받고 301~308자로 저장한 뒤 모든 갱신을 거절했다 · 160회차 R2 와 같은 갈래)
  if (plain.length > HOST_JUDGE_MAX || c.host.length > HOST_JUDGE_MAX) return { ...c, issue: HOST_LONG_REASON };
  // 69회차 구조: URL 읽기는 이 한 번뿐(권한부까지 — 68회차 R68L-1) — ④ · ⑧ · 등록부 SSRF 가 이 이름을 쓴다(null = URL 이 못 읽는 값 — 등록부가 형식 오류로 거절한다)
  const name = urlNameHead(c.host);
  if (name === 'http' || name === 'https') return { ...c, name, issue: SCHEME_LIKE_REASON };   // ④
  if (WHITE_SPACE.test(plain)) return { ...c, name, issue: SPACE_REASON };   // ⑥
  if (ORPHAN_MARK.test(plain)) return { ...c, name, issue: ORPHAN_MARK_REASON };   // ⑦
  if (MARK_RUN_LONG.test(plain)) return { ...c, name, issue: MARK_RUN_REASON };   // ⑦ 다음(68회차 R68L-1) — 아래 NFKC 가 연속 길이의 제곱이 들지 않게
  const bone = plain.normalize('NFKC').replace(BONE_DROP, '');
  if (name !== null && bone !== plain) {   // ⑤ 뼈대가 다를 때만(거의 모든 값은 ASCII — 한 번 비교) · 69회차: URL 을 다시 읽지 않고 접속처 글로 대조
    const k = canonIdracCore(bone);
    const h = hostTextOf(c.host).normalize('NFKC');
    if (k.issue || LOOSE_JOINER.test(h) || hostTextOf(k.host) !== h.replace(BONE_DROP, '')) return { ...c, name, issue: READ_DIFF_REASON };
  }
  if (name !== null && IPV4_NAME.test(name) && typedHostOf(c.host) !== name) return { ...c, name, issue: NONCANON_IP_REASON };   // ⑧(67회차 R67S-3)
  return { ...c, name };
}
/** 적은 글자의 이름 부분(⑧ 대조용) — 스킴 뒤 첫 '/' 앞에서 userinfo('@' 앞) · 포트(마지막 ':' 뒤) · 끝 점 하나를 뗀다(URL 이 IPv4 로 읽은 값이라 IPv6 괄호는 없다 · 선형). */
function typedHostOf(host) {
  let a = namePartOf(host);
  if (a.endsWith('.')) a = a.slice(0, -1);   // 끝 점 하나(FQDN 표기)는 URL 도 같은 주소로 읽는다 — 예전처럼 받는다
  return a.toLowerCase();
}
/** 권한부 글 — 스킴('://') 뒤(없으면 처음)부터 URL 이 권한부를 끝내는 글자(특수 스킴: '/' · '\\' · '?' · '#') 앞까지에서 userinfo(마지막 '@' 앞까지)를 뗀 것(선형). */
function hostTextOf(h) {
  const sp = authoritySpan(h);
  const a = h.slice(sp.start, sp.end);
  return a.slice(a.lastIndexOf('@') + 1);
}
/**
 * 권한부 자리 { start, end, special } — 스킴('://') 뒤(없으면 처음)부터 첫 / \\ ? # 앞까지(없으면 끝). 68회차 R68S-1: http · https 는 '//' 뒤 빗금 · 역빗금을 URL 처럼 건너뛴다
 *   (옛 저장값 'https:///x' 의 이름은 'x' — 예전에는 빈 이름으로 읽었다). 68회차 R68L-1: `urlNameHead` 가 같은 자리를 쓴다.
 */
const AUTH_END = /[/\\?#]/;   // URL 이 특수 스킴의 권한부를 끝내는 글자(다른 스킴도 같은 자리에서 끊는다 — 비교용)
function authoritySpan(h) {
  const i = h.indexOf('://');
  let k = i < 0 ? 0 : i + 3;
  let special = false;   // http · https(URL 의 특수 스킴 — 역빗금도 권한부를 끝낸다)
  if (i >= 0) {
    const sc = h.slice(0, i).toLowerCase();
    special = sc === 'https' || sc === 'http';
    if (special) while (k < h.length && (h[k] === '/' || h[k] === '\\')) k++;
  }
  let end = h.length;
  const j = k ? h.slice(k).search(AUTH_END) : h.search(AUTH_END);   // 68회차 메인: 글자 반복문은 여러 꼴을 읽은 뒤 느린 판으로 바뀌어 2,000자 꼴 하나에 50µs 넘게 들었다 — 정규식 검색은 고르다
  if (j >= 0) end = k + j;
  return { start: k, end, special };
}
/**
 * 접속처 글(지름길 비교용) — 스킴(소문자) + 권한부 글. 둘이 같으면 URL 도 같은 이름 · 포트로 읽는다(같은 글을 같은 규칙으로 읽는다).
 *   null(비교하지 않고 URL 로) = 스킴이 없거나 http · https 가 아니다 · 권한부가 비었다(특수 스킴은 '://' 뒤 빗금을 더 건너뛴다) · 제어 글자 · 공백이 있다(URL 이 입력 앞뒤에서 떼어 같은 글도 달리 읽힐 수 있다).
 */
function authorityOf(h) {
  const i = h.indexOf('://');
  if (i < 0) return null;
  const sc = h.slice(0, i).toLowerCase();
  if (sc !== 'https' && sc !== 'http') return null;   // 역빗금이 권한부를 끝내는 것은 특수 스킴뿐('ssh://a\\b' 는 URL 이 한 덩어리로 읽는다 — 67회차 메인 시험 ②)
  const a = hostTextOf(h);
  return a === '' || /[\x00-\x20]/.test(a) ? null : `${sc}://${a}`;
}
/**
 * 이름 부분 — 권한부 글에서 첫 ':'(포트) 앞까지(URL 이 이름으로 읽는 글 — IPv6 괄호 안의 ':' 에서 끊겨도 IPv6 는 짧고 퓨니코드를 타지 않는다 · 길이 상한에만 쓴다).
 *   포트 칸이 엉망('a:bbb…:443')이어도 이름 길이는 이름만 센다(사유가 사실이게 — 67회차 메인 변이 L17 · 그런 값은 형식 검사가 거절).
 */
function namePartOf(h) {
  const a = hostTextOf(h);
  const colon = a.indexOf(':');
  return colon >= 0 ? a.slice(0, colon) : a;
}
const nameTooLong = (h) => namePartOf(h).length > NAME_MAX;
/**
 * 67회차 R67S-1: 떼는 단계마다 나온 꼴(겹친 스킴 · 스킴 흉내를 하나씩 뗄 때마다) — 랙 가림 재료(`rack/material.js hostFormsOf`)가 **모두 더한다**
 *   (글자뿐인 한 마디 이름 + 빈 포트 · 빈 마디는 스킴 흉내와 꼴이 같아 떼므로, 사람이 적은 이름이 중간 단계에 있을 수 있다 — 더하기만 · 빼지 않는다).
 *   마지막 꼴(마지막으로 뗀 뒤 끝 빗금만 지운 꼴)은 늘 싣고, 중간 꼴은 URL 이 읽는 이름이 원문 · 마지막 꼴과 다를 때만(같은 이름이면 원문 · 마지막 꼴이 이미 준다 — 재료를 불리지 않는다).
 *   69 정정(S 관찰 3): 예전 머리말은 마지막 꼴을 '= canonIdracHost(raw).host' 라 했는데 사실이 아니다 — 끝 빗금 앞의 숨은 글자 · 공백(BOM · NBSP · ZWSP)은 여기 남고
 *     판정 꼴만 `tailTrimmed` 로 지운다. 가림 재료는 눈(cleanTag)이 같은 이름으로 읽어 결과가 같다(회귀 rackR69Sfix1221).
 */
export function idracHostStages(raw) {
  const stages = [];
  canonIdracCore(raw, stages);
  if (stages.length < 2) return stages.map((st) => st.host);
  const last = stages[stages.length - 1].host;
  const nameOf = (h) => (nameTooLong(h) ? null : urlNameOf(h));   // 67회차 R67L-1: DNS 최대보다 긴 이름은 읽지 않는다(이름일 수 없다)
  const skip = new Set([nameOf(String(raw ?? '').trim().replace(URL_TAB_NL, '')), nameOf(last), null]);
  const out = [];
  for (let i = 0; i < stages.length - 1; i++) {
    if (stages[i + 1].scheme) continue;   // 68회차 R68S-2: 다음 단계가 '<글자뿐 낱말>://' 스킴 떼기면 이 꼴의 이름은 그 스킴 낱말이다('https://ssh://x' 의 'ssh') — 더하지 않는다
    const n = nameOf(stages[i].host);
    if (!skip.has(n)) { skip.add(n); out.push(stages[i].host); }
  }
  out.push(last);
  return out;
}
function canonIdracCore(raw, stages = null) {
  let s = String(raw ?? '').trim().replace(URL_TAB_NL, '');
  let scheme = 'https';
  let issue = null;
  let nested = 0;
  if (LEAD_ONE_SLASH.test(s)) { issue = EMPTY_NAME_REASON; s = s.slice(1); }   // 68회차 R68S-1: 꼴은 URL 이 읽는 대로(빗금을 뗀 꼴 = 옛 저장값 'https:///x' 의 꼴) · 거절은 위 사유
  for (let i = 0; i < 8; i++) {
    const m = HTTP_SCHEME.exec(s) || OTHER_SCHEME.exec(s);
    if (m) {
      const sc = m[1].toLowerCase();
      if (sc !== 'http' && sc !== 'https') issue = issue || `iDRAC 주소는 http · https 주소만 넣을 수 있습니다(받은 스킴 ‘${sc}’).`;
      scheme = sc; s = s.slice(m[0].length); nested++;
      if (stages) stages.push({ host: stageOf(scheme, s), scheme: SCHEME_LETTERS.test(m[1]) });
      continue;
    }
    const d = SCHEME_LIKE.exec(s);   // 알아보는 스킴이 아닌데 스킴 꼴(66회차) — 거절하고 떼어 안쪽 이름을 본다
    if (!d) break;
    // 67회차 R67S-1: 앞부분이 스킴 낱말 꼴(뼈대 — 숨은 글자를 지우고 전각을 접은 꼴)이 아니면 권한부(이름 · IP · 포트 · userinfo)다 — 떼지 않고 거절만
    if (d[1].replace(DEFAULT_IGNORABLE, '').length > WORD_VIS_MAX || !SCHEME_WORD.test(d[1].normalize('NFKC').replace(DEFAULT_IGNORABLE, ''))) { issue = issue || EMPTY_PART_REASON; break; }
    issue = issue || SCHEME_LIKE_REASON;
    s = s.slice(d[0].length); nested++;
    if (stages) stages.push({ host: stageOf(scheme, s), scheme: false });
  }
  if (HTTP_SCHEME.test(s) || OTHER_SCHEME.test(s) || SCHEME_LIKE.test(s)) issue = issue || 'iDRAC 주소의 스킴이 너무 여러 번 겹쳤습니다.';
  if (s.includes('\\')) s = s.replaceAll('\\', '/');   // 경로의 역빗금 — URL 이 http · https 에서 빗금으로 읽는다
  if (!issue && (s.includes('?') || s.includes('#'))) issue = QUERY_REASON;
  const host = tailTrimmed(`${scheme}://${s}`);
  if (host === `${scheme}:`) issue = issue || EMPTY_NAME_REASON;   // 68회차(메인 재현): 이름이 빈 주소('https://' · '/' · '//' · 'https://<BOM>/') — 끝을 지우면 'https:' 로 저장됐다
  return { host, issue, nested };
}
// 68회차(메인 성질 시험 — 받은 값을 다시 판정하면 같은 꼴): 끝 빗금을 지우고 드러난 끝 글자(BOM U+FEFF 등 — 다음 읽기의 trim 이 지운다)도 지운다(번갈아 — 선형).
function tailTrimmed(h) {
  let x = trimTrailingSlashes(h);
  for (let y = trimTrailingSlashes(x.trimEnd()); y !== x; y = trimTrailingSlashes(x.trimEnd())) x = y;
  return x;
}
const stageOf = (scheme, s) => trimTrailingSlashes(`${scheme}://${s.includes('\\') ? s.replaceAll('\\', '/') : s}`);
