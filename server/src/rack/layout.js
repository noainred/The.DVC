/**
 * rack/layout.js — 랙 실장도의 **순수 판정**(v1 · 설계 docs/design/rack-elevation/README.md).
 *
 * 저장소(db.js) · 라우트(routes/api/rack.js) · 웹이 같은 판정을 쓴다 — 겹침 · 범위 · 입력 정리를 여기 한 곳에 둔다
 * (CLAUDE.md '판정 코어는 하나'). 웹 화면은 끌어 놓는 동안 이 판정의 결과(서버 응답)를 다시 그리고, 놓을 때 서버가 다시 검사한다.
 *
 * 배치(place)의 면(face)
 *  · 'full'  — 전체 깊이 장비(서버 · 스토리지 대부분). 그 U 의 앞 · 뒤를 모두 차지한다.
 *  · 'front' — 앞쪽 반깊이 장비(패치패널 · 케이블 정리대 등). 같은 U 의 'rear' 와 함께 놓일 수 있다.
 *  · 'rear'  — 뒤쪽에만 달린 장비(후면 관리 스위치 등).
 * U 는 아래가 1 이다(엑셀 실장도와 같다). 시작 U(uStart)는 장비가 차지한 **가장 아래** 줄이다.
 */
import { normKey } from '../insights/serialKey.js';
import { isIPv6 } from 'node:net';
import { numOrNull } from '../util/numOrNull.js';
import { cutUnits } from '../util/cutUnits.js';
import { codesText, withHead } from '../util/sameLenText.js';

export const FACES = Object.freeze(['full', 'front', 'rear']);
/** 장비 종류 — 연결 대상(서버만 서비스 태그로 iDRAC 등록 서버와 잇는다, 2026-11-19 사용자 결정 '서버는 서비스 태그로'). */
export const KINDS = Object.freeze(['server', 'storage', 'network', 'san', 'other']);
export const KIND_LABEL = Object.freeze({ server: '서버', storage: '스토리지', network: '네트워크', san: 'SAN 스위치', other: '기타' });

export const LIMITS = Object.freeze({
  name: 64,            // 데이터센터 · 전산실 · 랙 · 줄 이름
  label: 96,           // 장비 표시 이름
  model: 96,
  serial: 64,
  extraSerials: 16,    // 섀시 하나에 노드 시리얼 여러 개(아이실론 H700 4노드 등)
  note: 300,
  role: 64,
  minHeightU: 1,
  maxHeightU: 60,      // 40 · 42 · 45 · 48U 를 넘는 특수 랙 여유
  maxPduPerFeed: 8,
  maxRacksPerRoom: 400,
  maxPlacesPerRack: 120,
});

// 1회차 점검 S3: C0 만 지우면 양방향(U+202A~202E · 2066~2069) · 폭 없는(U+200B~200F · 2060~2064 · FEFF) · C1(U+0080~009F) 문자가 이름에 남아
//   눈으로 같은 이름이 둘 생기고(중복 검사 통과) 이력 · 감사 화면의 글자 순서가 뒤집힌다 — 다른 입력 정리(bmusage/annotations.js 등)와 같은 문자 집합.
//   2회차: 보이지 않는 채움 문자(소프트 하이픈 U+00AD · 아랍 문자 표식 U+061C · 한글 채움 U+115F/1160/3164/FFA0 · 몽골 모음 분리 U+180E · 줄/문단 분리 U+2028/2029)도.
//   4회차 점검 보안 4: 손으로 적은 구간 목록이라 변형 선택자(U+FE00~FE0F · U+E0100~) · 태그 문자(U+E0000~) · U+034F · U+206A~206F 등 4천여 자가 남았다 —
//   눈으로 같은 이름이 중복 검사를 통과하고, 그 글자를 끼운 주소 · 시리얼이 가림을 비켜 갔다. 목록 대신 **유니코드 속성**으로 본다:
//   제어(Cc) · 서식(Cf) · 줄/문단 분리(Zl · Zp) · 기본 무시(Default_Ignorable_Code_Point — 한글 채움 · 변형 선택자 · 태그 문자 포함).
//   짝 잃은 서로게이트(Cs)도 지운다 — 남으면 자르는 자리에 따라 결과가 달라져 다시 저장할 때 '바뀐 것' 으로 판정된다(3회차 반증 B 3).
const CTRL = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
// 48회차 R48S-1(재현): 정리가 보이지 않는 글자를 **공백**으로 바꿔 저장해, 가림 판정(같은 글자를 **지운** 눈)과 어긋났다 — 등록부 이름 '10.20<U+200B>.30.71' 을
//   미리 채운 표시 이름이 '10.20 .30.71' 로 저장돼 조회 계정에 그대로 보였다(원문이면 가려진다). 위 글자 가운데 **눈에 공백 · 줄바꿈으로 보이는 것**
//   (White_Space 성질 — 탭 · 줄바꿈 · VT · FF · CR · NEL · 줄/문단 분리)만 공백으로 두고, 나머지(폭 없는 글자 · 서식 · 변형 선택자 · 그 밖의 제어)는 지운다.
//   두 집합이 맞는지는 rackR48fix1220 이 전 글자로 대조한다.
const CTRL_SPACE = /[\t\n\v\f\r\u0085\u2028\u2029]/g;
// 49회차 R49S-1(재현): 공백 갈래(Zs — NBSP · U+1680 · U+2000~200A · U+202F · U+205F)는 위 집합 밖이라 그대로 저장됐다 — 등록부 이름 '10.20<U+200A>.30.71'(헤어 공백 —
//   10px 글자에서 폭 1.2px · 눈에는 IP 와 같다)이 놓기 창 표시 이름으로 채워져 조회 계정에 보였고, 가림 집계(ASCII 공백만 셈)도 세지 않았다.
//   공백 갈래는 모두 ASCII 공백 한 칸으로 저장한다(51회차부터 아래 `UNSHOWN` 이 맡는다 — NBSP 는 허용 범위 안이라 Zs 로 따로) — 이름 비교(`db.js visName`)는 `\s` 를 한 칸으로 · 시리얼 키(`normKey`)는 `\s` 를 지운다.
// 50회차 R50S-1 · R50S-2: 빈 글리프로 그리게 정한 글자(점자 빈칸 U+2800 · U+1D159 · U+16FE4)를 손으로 고른 목록(`BLANK_GLYPHS`)으로 공백 저장했다 —
//   51회차 R51S-1(재현): 목록 밖 빈 글리프(U+FFFC · U+16910 · U+13441/13442)가 미리 채우기 · 태그 가림 · 집계를 또 비켜 갔고, R51S-2(재현 · 50회차 회귀): 정리는 빈 글리프를 공백으로
//   저장하는데 시리얼 키(`serialKeyOf`)는 그 글자를 남겨 등록부 태그와 키가 갈렸다(잇지 않음 · 미배치 · 다시 놓으면 409).
// ── 51회차 재설계(구조 — CLAUDE.md '회차마다 수정이 새 결함을 만들면 구조를 다시 설계'): 거부 목록 대신 **보이는 글자 허용 목록 하나** ──
//   이 범위의 **할당된** 글자만 글자로 남는다. 범위 밖 · 미할당(Cn) · 공백 갈래(Zs)는 ASCII 공백으로 저장하고(`cleanText`), 그 전에 저장된 글은 같은 눈(`seenText`)이 공백으로 본다.
//   시리얼 키 · 가림 · 집계 · 이름 비교 · 웹 미리 채우기 · 검색이 모두 이 한 눈이다(웹 사본 `rackView.js SHOWN_SRC` 는 시험이 전 코드 포인트로 대조).
// ── 52회차(구조 — 51회차 근거가 또 틀렸다): 허용 목록의 근거를 **컨테이너 글꼴의 잉크 측정에서 글꼴과 무관한 규칙으로** 바꾼다 ──
//   R52W-1 = R52L-1(재현 · 51회차 회귀): 51회차가 '빈 글리프' 로 뺀 가나 U+3095~30A0(ゝ · ゞ · 탁점) · CJK 호환 한자(U+F900~ — 한글 입력기가 독음별로 넣는 龍 · 李)는
//     컨테이너의 대체 글꼴(WenQuanYi)이 비워 그렸을 뿐 다른 글꼴(IPAGothic)과 사용자 글꼴은 그린다 — 'いすゞ' · '龍仁' 이 말없이 'いす ' · ' 仁' 으로 저장됐다.
//   R52S-1(재현 · 51회차 전부터): 낱개로 넣은 점 닮은 글자 U+0701 · U+0702(시리아 — 양방향 갈래 AL)가 뒤 숫자를 화면에서 옮겨('10.<U+0701>20.30.71' 이 '10.20.30.71܁' 로 그려진다)
//     가림 · 미리 채우기 · 집계를 비켜 갔다. R52S-2(재현 · 그 전부터): 결합 문자(U+0300~036F …)는 랙 칸(10px · 줄 높이 1 · 넘침 숨김)에서 잘리거나 묻혀
//     '10.20.3<U+0307>0.71' 이 눈에 IP 인데 판정은 비켜 갔다(51회차 '결합 문자 측정 0 건' 은 잘림 없는 24px 에서 잰 것 — 정정).
//   규칙(시험 rackR52fix1220 이 전 코드 포인트로 고정 — 글꼴을 재지 않는다):
//    ① 지원하는 문자 체계 · 기호 블록은 **블록 통째로**(가나 · 주음 · 한자 획 · 부수 · 강희 부수 · 한자 구성 기술 · CJK 호환 한자 포함)
//    ② 양방향 갈래 R · AL · AN 은 0 자(히브리 · 아랍 · 시리아 … 블록 밖 — 남은 글자는 모두 왼쪽→오른쪽으로 그 자리에 그려진다) — U+0660(AN) · U+0701 · U+0702(AL)를 뺐다
//    ③ 결합 문자(\p{M})는 글자가 아니다: NFC 로 앞 글자와 합쳐지면(デ · é) 합친 글자로, 남으면 **지운다**(공백이 아니다 — 눈에는 앞 글자만 보인다)
//    ④ NFC 가 허용 목록 밖으로 보내는 글자(호환 한자 7자 → 아스트랄 한자)는 밖. 눈은 NFC **뒤에** 허용 목록을 본다 — 거꾸로 NFC 가 안으로 들이는 글자
//      (아스트랄 호환 한자 U+2F800~2FA1D 의 437자 → BMP 한자)는 그 한자로 보인다(`unshownCp` 는 눈을 거친 글에만 쓴다 — 사영 · 키 · 표).
//   보이지 않는 글자(위 `CTRL`)는 지우고, 탭 · 줄바꿈류(`CTRL_SPACE`)는 정리 · 눈 모두 공백으로 본다(52회차 — 눈만 지우면 NFC 가 그 자리를 건너 합쳐 정리와 키가 갈린다).
//   ⚠ 대가(타협 · rack.md 51 · 52회차): 이모지 · 그 밖의 문자 체계(아랍 · 히브리 · 태국 · 데바나가리 …) · 사용자 영역 · 아스트랄 한자(확장 B~)는 이름에서 공백이 된다.
//   판정 함수(키 · 가림)를 바꾸면 `db.js RACK_META_VERSIONS` 를 올린다(52회차 5 · 53회차 6 — 결합 문자 연속 상한).
export const SHOWN_SRC = '\\u0020-\\u007E\\u00A0-\\u052F\\u1100-\\u11FF\\u1E00-\\u1FFF\\u2010-\\u2027\\u2030-\\u205E\\u2070-\\u209F\\u20A0-\\u20C0\\u2100-\\u218B\\u2190-\\u23FF'
  + '\\u2460-\\u27BF\\u2E80-\\u2FFF\\u3000-\\u31FF\\u3200-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7A3\\uF900-\\uFA6B\\uFA6D-\\uFACE\\uFAD2-\\uFAD4\\uFAD8-\\uFAFF\\uFF01-\\uFFEE'
  + '\\u06F0\\u2E31\\u2E33\\uA4F8\\uFE52';
/** 허용 목록 밖 · 미할당 · 공백 갈래 · 결합 문자(공백으로 본다 — 결합 문자는 `seenText` 가 그보다 먼저 지운다) — 전역 바꾸기용(`g`). 보이지 않는 글자(`CTRL`)는 이보다 **먼저** 지운다. */
export const UNSHOWN = new RegExp(`[^${SHOWN_SRC}]|[\\p{Zs}\\p{Cn}\\p{M}]`, 'gu');
const UNSHOWN_1 = new RegExp(`^(?:[^${SHOWN_SRC}]|[\\p{Zs}\\p{Cn}\\p{M}])$`, 'u');
// BMP 표(가림 사영은 글자마다 도는 뜨거운 길 — 정규식 대신 표로). 허용 범위는 모두 BMP 다(아스트랄 평면은 모두 밖).
const SHOWN_BMP = (() => { const t = new Uint8Array(0x10000); for (let c = 0x20; c < 0x10000; c += 1) if ((c < 0xd800 || c > 0xdfff) && !UNSHOWN_1.test(String.fromCharCode(c))) t[c] = 1; return t; })();
/** 코드 포인트가 허용 목록 밖(공백 · 미할당 · 제어 · 결합 문자 포함)인가 — `UNSHOWN` 과 같은 판정(시험이 전 코드 포인트로 대조). */
export const unshownCp = (cp) => !(cp >= 0 && cp < 0x10000 && SHOWN_BMP[cp] === 1);
/** 보이지 않는 글자를 지운 글(가림 판정 앞에서 쓴다 — 이 정리가 생기기 전에 저장된 이름에도 같은 눈으로). */
export const dropInvisible = (s) => (typeof s === 'string' ? s.replace(CTRL, '') : s);
/**
 * 전각 ASCII(U+FF01~FF5E)와 전각 공백(U+3000)을 반각으로 — 글자 수는 그대로다(1:1 · BMP).
 * 2026-11-27 반증 P4(재현): 전각으로 적은 주소 '１０.２０.３０.４' · 태그 'ＳＶＡ０００１' 는 눈에는 같은 값인데 가림 판정을 비켜 갔다.
 * 새 입력은 `cleanText` 가 저장 전에 접고, 그 전에 저장된 값은 가림 판정이 같은 눈으로 본다(`routes/api/rack.js` — 조회 계정에는 접은 글이 보인다).
 * ⚠ NFKC 전체(‘①’ → ‘1’ · ‘㈜’ → ‘(주)’)는 하지 않는다 — 사람이 적은 이름의 글자를 바꾼다. 통째 판정으로 넘어갈 때(설계 docs/design/rack-mask-redesign) 판정용 눈으로만 쓴다.
 *   NFC(52회차)는 한다 — 정준 동치(같은 글자의 두 적기: 'デ' = 'テ' + U+3099 · '龍' U+F9C4 = U+9F8D)만 바꾼다.
 */
const WIDE = /[\uff01-\uff5e\u3000]/;
const WIDE_G = /[\uff01-\uff5e\u3000]/g;
export const foldWidth = (s) => (typeof s === 'string' && WIDE.test(s)
  ? s.replace(WIDE_G, (c) => (c === '\u3000' ? ' ' : String.fromCharCode(c.charCodeAt(0) - 0xfee0))) : s);
const MARKS = /\p{M}/gu;
const PLAIN = /^[\x20-\x7e]*$/;   // 인쇄 가능한 ASCII 뿐이면 눈이 바꿀 것이 없다(뜨거운 길)
// 53회차 R53L-1 · R53L-2(L 재현 · 메인 재현 — 52회차 NFC 가 만든 것): NFC 는 비시작 글자(결합 등급 ≠ 0 — 유니코드 15.1 표에서 모두 \p{M})의 연속을 정렬하는데
//   그 비용이 연속 길이의 제곱이다 — 결합 등급이 섞인 결합 문자 16,384자 하나에 약 0.27초(메인 실측 · 두 배마다 4배) · 추가 시리얼 30칸 한 요청에 10~13초 정지 ·
//   등록부 태그 하나로 랙 조회마다 0.5초. NFC **앞에서** 결합 문자 연속을 `MARK_RUN_MAX` 자로 자른다(UAX #15 흐름 안전 형식의 30 — 그보다 긴 연속은 글자가 아니다).
//   정리 · 눈 · 시리얼 키 · 자리표시 판정(`material.js usableTag` 의 NFKC) · 웹 사본(`rackView.js eyeOf`)이 같은 자르기 — 키가 바뀌므로 `db.js RACK_META_VERSIONS` 6.
export const MARK_RUN_MAX = 30;
// 54회차 R54L-1(L 재현 — 53회차 수정이 만듦): 앞 보기 없는 식은 연속 한가운데서도 다시 맞춰 보느라 30자 이하 연속이 되풀이되면 연속마다 길이²(29자 연속 반복 16,384자 7ms ·
//   엣지 6만 대 흡수 1.5 → 7초) — 연속의 **시작**에서만 맞춘다(뒤 보기 — 연속마다 길이에 선형).
//   55회차(L 관찰 · 54회차가 만든 상수배): 뒤 보기를 자리마다 먼저 보면 결합 문자가 없는 글의 상한 자르기가 2배 느렸다(16,384자 0.74 → 0.30ms) — 앞 보기로
//   결합 문자 자리에서만 뒤를 본다(`(?=\p{M})` · 결과는 54회차 식과 같다 — 시험이 무작위로 대조). L 이 낸 `\p{M}(?<!\p{M}\p{M})` 꼴은 결합 문자가 몰린 글에서
//   2배 느려(29자 연속 반복 0.69 → 1.36ms) 쓰지 않았다(메인 실측 — 이 식은 1.00ms · 53회차 앞 보기 없는 식 5.9ms).
const MARK_RUN = new RegExp(`(?=\\p{M})(?<!\\p{M})(\\p{M}{${MARK_RUN_MAX}})\\p{M}+`, 'gu');
/** 결합 문자 연속을 `MARK_RUN_MAX` 자로 자른 글(NFC · NFKC 앞에서 — 선형). */
export const capMarkRuns = (s) => (typeof s === 'string' ? s.replace(MARK_RUN, '$1') : s);
// 53회차 R53S-1(S 재현 · 메인 재현 — 52회차 NFC 가 만든 것): 눈이 NFC 로 'e'+U+0301 을 'é' 로 합쳐, 결합 문자를 뒤에 붙인 등록 주소 · 태그 · MAC 과 16진 글자 안에
//   결합 문자를 낀 IPv6 의 글자가 바늘과 달라져 가림 · 시리얼 칸 검사 · 집계를 비켜 갔다(51회차는 결합 문자를 따로 두어 ASCII 구간이 그대로 맞았다).
//   저장 · 표시 글은 그대로 두고 **판정만** 글자마다 정준 분해(NFD)의 첫 글자로 접은 **같은 길이의 글**에서 한다 — 분해의 나머지가 결합 문자뿐인 글자만 접는다
//   ('é' → 'e' · 'Ṡ' → 'S' · 'デ' → 'テ' · 한글 음절은 자모로 나뉘므로 그대로). 눈을 거친 글은 BMP 이고 결합 문자가 없어 위치가 1:1 이다 — 맞은 구간은 눈 글에서 가린다.
//   주소 · 태그 바늘도 같은 접기로 만든다(`textMask.js projOf` · `matchLow`). 웹 미리 채우기 사본(`rackView.js matchFold`)은 시험이 전 BMP 로 대조한다.
const FOLD = new Int32Array(0x10000).fill(-1);
const MARKS_ONLY = /^\p{M}*$/u;
/** UTF-16 단위 하나의 판정용 접기(같은 단위 수) — 서로게이트 · 0xC0 미만은 그대로. 표는 처음 본 글자만 계산한다(65,536칸 한 번에 만들지 않는다). */
export function foldCode(c) {
  if (c < 0xc0) return c;
  let v = FOLD[c];
  if (v < 0) {
    v = c;
    if (c < 0xd800 || c > 0xdfff) {
      const d = String.fromCharCode(c).normalize('NFD');
      const b = d.charCodeAt(0);
      if ((d.length > 1 || b !== c) && (b < 0xd800 || b > 0xdfff) && MARKS_ONLY.test(d.slice(1))) v = b;
    }
    FOLD[c] = v;
  }
  return v;
}
/** 판정용 접기 — 같은 길이(위치 1:1) · 두 번 접어도 같다 · ASCII 는 그대로(시험 rackR53fix1220 이 전 BMP 로 고정). */
// 접히는 글자가 있을 수 있는 자리 — 0xC0 이상에서 한자(확장 A · 통합) · 한글 음절 · 자모 확장 B · 서로게이트 · 사용자 영역을 뺀 것(그 구간에는 `foldCode` 가 바꾸는 글자가 없다 —
//   시험 rackR56fix1221 이 전 BMP 를 세 문맥으로 대조). 첫 후보까지는 정규식(엔진의 고유 코드)으로 건너뛴다 — 56회차 메인 재현: JS 훑기 고리는 여러 꼴의 글(사슬 · 2바이트 · 자른 글)을
//   받은 프로세스에서 깨끗한 같은 함수의 약 8배(255자 3.3µs · 0.44µs)로 굳었다(55회차 판 · 56회차 첫 고침도 같음 — 그 전부터). 이것으로 ASCII · 한글 글은 고리를 돌지 않는다.
const FOLD_FROM = /[\u00c0-\u33ff\u4dc0-\u4dff\ua000-\uabff\uf900-\uffff]/;
export function matchFold(s) {
  if (typeof s !== 'string') return s;
  let i = s.search(FOLD_FROM);
  if (i < 0) return s;
  for (; i < s.length; i += 1) { const c = s.charCodeAt(i); if (c >= 0xc0 && foldCode(c) !== c) break; }
  return i === s.length ? s : foldBuild(s, i);
}
// 꼬리(처음 바뀐 자리부터)는 그 길이의 배열에 칸 번호로 써 한 번에 · 머리는 잘라 붙여 평평한 글로(55회차 R55L-1 사슬 · 56회차 R56L-3 — `util/sameLenText.js` 머리말 · `util/ruleName.js lowSameLen` 과 같은 꼴)
function foldBuild(s, i) {
  const n = s.length; const codes = new Array(n - i);
  for (let j = i; j < n; j += 1) { const c = s.charCodeAt(j); codes[j - i] = c < 0xc0 ? c : foldCode(c); }
  return withHead(s, i, codesText(codes));
}
/**
 * 가림 · 집계 · 이름 비교 · 시리얼 키의 눈(50 · 51 · 52회차) — 전각을 접고 · 탭 · 줄바꿈류는 공백 · NFC · 보이지 않는 글자 지움 · 결합 문자 지움 · NFC(지운 자리를 건너 붙은 한글 자모) ·
 * 허용 목록 밖 글자(`UNSHOWN`)는 공백. 두 번 보아도 같다(`seenText(seenText(x)) === seenText(x)`) · 새 입력은 `cleanText` 뒤 이 눈과 같다(`seenText(cleanText(x)) === cleanText(x)` — 시험).
 * 첫 NFC 는 보이지 않는 글자를 지우기 **전**이다 — 지운 뒤 합치면 'A<U+200B><U+0301>' 처럼 화면에서 떨어진 부호가 앞 글자에 붙는다.
 * 첫 NFC 앞에서 결합 문자 연속을 30자로 자른다(53회차 — 정렬 비용이 연속 길이의 제곱). 둘째 NFC 앞에는 결합 문자가 없다(모두 지웠다).
 */
export const seenText = (s) => (typeof s !== 'string' || PLAIN.test(s) ? s
  : foldWidth(s).replace(CTRL_SPACE, ' ').replace(MARK_RUN, '$1').normalize('NFC').replace(CTRL, '').replace(MARKS, '').normalize('NFC').replace(UNSHOWN, ' '));
/**
 * 한 줄 문자열 정리 — 눈(`seenText`)과 같은 글로 저장한다: 탭 · 줄바꿈류는 ASCII 공백 · 그 밖의 제어 · 양방향 · 폭 없는 문자는 **지움** · NFC · 남은 결합 문자 지움 ·
 * 허용 목록 밖 글자 · 공백 갈래(`UNSHOWN` — 51회차)는 ASCII 공백 · 전각 → 반각 · 앞뒤 공백 · 길이 상한. 문자열이 아니면 ''(숫자는 문자열로).
 * 지우는 글자는 가림 판정의 눈과 같다 — 정리가 가림 판정을 바꾸지 않는다(48회차 R48S-1).
 */
export function cleanText(v, max) {
  const s = typeof v === 'string' ? v : (typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
  // 3회차 점검 정확성 3: 자른 자리가 공백이면 끝 공백이 남았다(눈으로 같은 이름이 중복 검사를 통과 · 다시 저장하면 '바뀐 것' 으로 판정) — 자른 뒤 한 번 더 다듬는다.
  return cutUnits(seenText(s.slice(0, max * 4)).trim(), max).trimEnd();
}

/** 서로게이트 반쪽을 남기지 않는 자르기 — 본체는 `util/cutUnits.js`(엑셀 워커도 쓰므로 의존 없는 모듈에 둔다 · 48회차). */
export { cutUnits };

/** 정수(범위 안) — 못 읽으면 null. 소수 · 빈칸 · 범위 밖은 null(0 으로 접지 않는다). */
export function intIn(v, lo, hi) {
  const n = numOrNull(v);
  if (n == null || !Number.isInteger(n) || n < lo || n > hi) return null;
  return n;
}

/**
 * 빈 칸인가 — 없음 · 빈 글 · **공백뿐인 글**(44회차 R44W-1 — 1차부터: 화면은 공백만 든 칸을 비운 칸으로 보는데(`rackView.js changedFields` 의 String.trim)
 * 서버는 '0 이상의 수여야 합니다(비우면 ‘—’)' 로 거절했다 — 비운 칸을 비우라고 했다). 판정은 화면과 같은 `String.prototype.trim`.
 */
export const blankField = (v) => v == null || (typeof v === 'string' && v.trim() === '');

/** 0 이상 수(무게 · 전력) — 비었으면(공백뿐 포함) null(‘—’). 음수 · 숫자 아님은 undefined(입력 오류). */
export function nonNeg(v) {
  if (blankField(v)) return null;
  const n = numOrNull(v);
  if (n == null || n < 0 || n > 1e7) return undefined;
  return Math.round(n * 100) / 100;
}

/**
 * 시리얼 칸에 적힌 값이 주소(IPv4 · IPv6 · URL)인가(순수) — **입력 거절과 응답 비우기가 같은 이 함수 하나**를 쓴다(6회차 보안 4 · 반증 R6:
 * 입력 · 추가 시리얼 문자열 쪼개기 · 출력 세 곳의 판정이 달라 'node.10.20.30.97' 은 저장되고 비워졌으며, 'https://…' 는 쪼개져 그대로 보였다).
 *  · IPv4: 점으로 나뉜 1~3자리 숫자 묶음이 **4개 이상 이어짐**(라우트 가림의 `hasIpv4` 와 같은 규칙 — 앞뒤 글자와 붙어 있어도: 'bmc.10.20.30.4' · '10.20.30.4.')
 *  · IPv6: 16진 · 콜론 낱말이 유효한 IPv6(`net.isIPv6` — '::' 또는 8마디). MAC 꼴은 주소로 보지 않는다(MAC 을 시리얼로 쓰는 장비가 있다).
 *  · URL: '://' 또는 'http:' · 'https:' 로 시작.
 * 글자 수 상한을 먼저 본다(시리얼 칸은 64자 · 화면이 보내는 추가 시리얼 문자열은 그보다 길 수 있어 라우트가 낱말로 나눠 부른다).
 */
const V4_RUN = /[0-9.]{7,}/g;
function hasV4Run(v) {
  for (const m of v.matchAll(V4_RUN)) {
    let n = 0;
    for (const part of m[0].split('.')) { n = part.length >= 1 && part.length <= 3 ? n + 1 : 0; if (n >= 4) return true; }
  }
  return false;
}
export function serialAddressLike(v) {
  if (typeof v !== 'string' || !v) return false;
  const s = matchFold(foldWidth(v));   // 판정용 접기(53회차 R53S-1 — 'fe80::á' 의 16진 글자)
  if (s.length > 512) return true;   // 이렇게 긴 시리얼은 없다 — 살피지 않고 주소로 본다(입력은 거절 · 출력은 비움)
  if (s.includes('://') || /^https?:/i.test(s)) return true;
  if (hasV4Run(s)) return true;
  if (s.includes(':')) for (const tok of s.split(/[^0-9a-fA-F:.%]+/)) { const t = tok.replace(/%.*$/, ''); if (t.split(':').length > 2 && isIPv6(t)) return true; }
  return false;
}
const SERIAL_ADDR_ERR = '시리얼 칸에는 주소(IP · URL)를 넣을 수 없습니다 — 주소는 메모에 적으세요(메모는 관리자에게만 보입니다).';

/** 시리얼 비교 키 — 시리얼 색인(insights/serialLookup.js)과 같은 정규화(대소문자 · 공백 · `:` `-` `_` `.` 무시). */
// 2026-11-27(6회차 정확성 D2): 전각으로 적힌 옛 시리얼('ＦＷ０００１２３')도 같은 키 — 새 입력은 저장 전에 접히므로(`cleanText`) 키가 폭에 따라 갈리면
//   같은 시리얼 두 장비가 중복 검사를 통과하고 등록 서버와의 연결이 끊긴다. 키를 바꿨으므로 색인 · 키 칸은 `rack/db.js PLACE_KEYS_VER` 를 올려 다시 만든다.
// 9회차 R9C-2(재현): 보이지 않는 글자도 지운다 — 3.33~3.41 판은 정리가 C0 만 지워 'LINK<U+200B>0008' 이 그대로 저장됐다. 키에 그 글자가 남아
//   등록부 쪽 키(`rack/material.js cleanTag` 가 지운 값)와 어긋나 연결이 끊기고 · 미배치로 다시 세고 · 같은 시리얼을 한 자리 더 놓을 수 있었다(C8 과 같은 꼴).
//   새 입력은 정리가 그 글자를 지우므로(48회차 R48S-1 전에는 공백으로 바꾸고 normKey 가 공백을 지웠다) 같은 키다. 판 번호(`rack/db.js RACK_META_VERSIONS`)를 올려 키 칸 · 색인 · 시리얼 기록을 다시 만든다.
// 51회차 R51S-2(재현 · 50회차 회귀): 50회차가 정리를 '빈 글리프 → 공백' 으로 바꾸고 이 키는 그대로 둬, 등록부 태그 'SVZ<U+2800>0001' 의 키('svz⠀0001')와 그 태그를 놓은 장비 시리얼
//   'SVZ 0001' 의 키('svz0001')가 갈렸다. 키는 이제 가림 · 이름 비교와 **같은 눈**(`seenText`)으로 만든다 — `serialKeyOf(cleanText(x)) === serialKeyOf(x)`(시험이 전 코드 포인트로).
export const serialKeyOf = (v) => normKey(seenText(typeof v === 'string' ? v : String(v ?? '')));

/** 두 면이 같은 U 에서 부딪히는가. full 은 모두와, front 와 rear 는 서로 부딪히지 않는다. */
export function facesClash(a, b) {
  if (a === 'full' || b === 'full') return true;
  return a === b;
}

/** U 구간 [s, s+n-1] 두 개가 겹치는가. */
export function uOverlap(s1, n1, s2, n2) {
  return s1 <= s2 + n2 - 1 && s2 <= s1 + n1 - 1;
}

/**
 * 배치 하나가 그 랙에 놓일 수 있는가(순수).
 * @param {{heightU:number}} rack
 * @param {Array<{id:string,face:string,uStart:number,uSize:number,label?:string}>} places  그 랙의 현재 배치
 * @param {{face:string,uStart:number,uSize:number}} cand
 * @param {string} [ignoreId]  옮기는 장비 자신(자기 자리와는 겹침으로 보지 않는다)
 * @returns {null | {code:'range'|'overlap'|'input', reason:string, withId?:string}}
 */
export function placementIssue(rack, places, cand, ignoreId = '') {
  const h = Number(rack?.heightU);
  if (!FACES.includes(cand?.face)) return { code: 'input', reason: '면(전체 · 앞 · 뒤)을 알 수 없습니다.' };
  if (!Number.isInteger(cand.uStart) || !Number.isInteger(cand.uSize) || cand.uSize < 1) return { code: 'input', reason: '시작 U · 높이(U)는 1 이상의 정수여야 합니다.' };
  if (cand.uStart < 1 || cand.uStart + cand.uSize - 1 > h) {
    return { code: 'range', reason: `랙 높이(${h}U)를 벗어납니다 — U${cand.uStart}${cand.uSize > 1 ? `–${cand.uStart + cand.uSize - 1}` : ''}.` };
  }
  for (const p of places || []) {
    if (!p || p.id === ignoreId) continue;
    if (uOverlap(cand.uStart, cand.uSize, p.uStart, p.uSize) && facesClash(cand.face, p.face)) {
      const where = `U${p.uStart}${p.uSize > 1 ? `–${p.uStart + p.uSize - 1}` : ''}`;
      return { code: 'overlap', reason: `다른 장비와 겹칩니다 — ${p.label || '이름 없음'}(${where}).`, withId: p.id };
    }
  }
  return null;
}

/**
 * 랙 높이를 줄일 때 넘치는 배치(순수) — 넘치면 줄이지 않는다(장비를 조용히 지우지 않는다).
 * @returns {string[]} 넘치는 배치 id
 */
export function overflowOnResize(places, newHeightU) {
  return (places || []).filter((p) => p.uStart + p.uSize - 1 > newHeightU).map((p) => p.id);
}

/**
 * 장비 입력 정리(순수) — 요청 본문에서 아는 필드만 꺼낸다. 오류가 있으면 { error }.
 * partial=true 면 본문에 없는 필드는 결과에 넣지 않는다(수정).
 */
export function cleanPlaceInput(body = {}, { partial = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  if (!partial || has('face')) {
    // 반증 F3: 부분 수정에서 온 빈 값 · 문자열 아닌 값을 기본값(full)으로 바꾸지 않는다 — 새로 놓을 때만 비우면 full.
    const face = cleanText(b.face, 8) || (partial ? '' : 'full');
    if (!FACES.includes(face)) return { error: '면은 full · front · rear 중 하나입니다.' };
    out.face = face;
  }
  if (!partial || has('uStart')) {
    const u = intIn(b.uStart, 1, LIMITS.maxHeightU);
    if (u == null) return { error: '시작 U 는 1 이상의 정수입니다.' };
    out.uStart = u;
  }
  if (!partial || has('uSize')) {
    const n = intIn(b.uSize, 1, LIMITS.maxHeightU);
    if (n == null) return { error: '높이(U)는 1 이상의 정수입니다 — 모르면 1U 로 가정하지 않고 입력을 받습니다.' };
    out.uSize = n;
  }
  if (!partial || has('kind')) {
    const kind = cleanText(b.kind, 16) || (partial ? '' : 'other');
    if (!KINDS.includes(kind)) return { error: '장비 종류를 알 수 없습니다.' };
    out.kind = kind;
  }
  if (!partial || has('label')) out.label = cleanText(b.label, LIMITS.label);
  if (!partial || has('model')) out.model = cleanText(b.model, LIMITS.model);
  if (!partial || has('serial')) out.serial = cleanText(b.serial, LIMITS.serial);
  if (!partial || has('extraSerials')) {
    // 화면은 추가 시리얼을 문자열 하나로 보낸다('/' · 쉼표 · 공백으로 구분). '/' 로 먼저 쪼개면 'https://bmc/ui' 가 'https:' · 'bmc' · 'ui' 가 되어 주소 판정을 비켜 갔다
    //   (6회차 정확성 D4 · 보안 4 · 화면 D2) — 공백 · 쉼표로 나눈 낱말을 먼저 판정하고 그다음 '/' 로 나눈다.
    // 51회차 R51L-2(L 재현 — 1차 `f3c8e60b` 부터): 나누기를 정리 **앞**에 해 정리가 구분자로 바꾸는 글자(전각 쉼표 '，' → ',' · 전각 빗금 '／' → '/' · 빈 글리프 → 공백)가
    //   한 시리얼 안에 남았다 — 'BBB0001，BBB0002' 가 키 하나로 저장되어 화면에는 두 시리얼인데 'BBB0002' 로 다른 장비를 놓아도 겹침 검사를 지났다.
    //   이제 정리한 글을 나눈다(배열 입력도 낱낱이 정리한 뒤 같은 구분자로 다시 나눈다) — 저장된 추가 시리얼에는 나누는 글자(공백 · 쉼표 · '/')가 없다(시험이 전 코드 포인트로 본다).
    const CAP = LIMITS.serial * LIMITS.extraSerials * 4;
    const src = Array.isArray(b.extraSerials) ? b.extraSerials.slice(0, LIMITS.extraSerials * 4) : (typeof b.extraSerials === 'string' ? [b.extraSerials] : []);
    const words = src.flatMap((x) => cleanText(x, CAP).split(/[\s,]+/)).filter(Boolean);
    if (words.some(serialAddressLike)) return { error: SERIAL_ADDR_ERR };
    const raw = words.flatMap((w) => w.split('/'));
    const list = [...new Set(raw.slice(0, LIMITS.extraSerials * 4).map((x) => cleanText(x, LIMITS.serial)).filter(Boolean))];
    if (list.length > LIMITS.extraSerials) return { error: `추가 시리얼은 ${LIMITS.extraSerials}개까지입니다.` };
    out.extraSerials = list;
  }
  if (serialAddressLike(out.serial) || (out.extraSerials || []).some(serialAddressLike)) return { error: SERIAL_ADDR_ERR };
  if (!partial || has('note')) out.note = cleanText(b.note, LIMITS.note);
  // 31회차 R31W-3(그 전부터): 조사를 이름마다 붙인다 — 받침 없는 '무게' 에 '은' 을 붙여 '무게은' 이 나갔다.
  for (const [k, label] of [['ratedW', '정격 전력은'], ['opW', '운전 전력은'], ['weightKg', '무게는']]) {
    if (partial && !has(k)) continue;
    const v = nonNeg(b[k]);
    if (v === undefined) return { error: `${label} 0 이상의 수여야 합니다(비우면 ‘—’).` };
    out[k] = v;
  }
  if ((!partial || has('label') || has('serial')) && out.label === '' && out.serial === '' && !partial) {
    return { error: '장비 이름이나 시리얼 중 하나는 있어야 합니다.' };
  }
  return { value: out };
}

/** 랙 입력 정리(순수). */
export function cleanRackInput(body = {}, { partial = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const out = {};
  if (!partial || has('name')) {
    out.name = cleanText(b.name, LIMITS.name);
    if (!out.name) return { error: '랙 이름이 비어 있습니다.' };
  }
  if (!partial || has('row')) out.row = cleanText(b.row, LIMITS.name);
  if (!partial || has('role')) out.role = cleanText(b.role, LIMITS.role);
  // 랙 종류를 고르면 높이는 종류에서 온다(저장소가 채운다) — 그때는 높이 칸이 없어도 된다(화면은 종류를 고르면 높이를 보내지 않는다).
  // 19회차 반증 S19-4: 'trim()' 은 보이지 않는 글자(ZWSP · SHY)를 남겨 '종류를 골랐다' 로 판정했고, 저장값(cleanText)은 빈 종류라 높이 없이 INSERT → 500 이었다 — 저장할 값과 같은 정리로 판정한다.
  const typed = cleanText(b.typeId, 40) !== '';
  if ((!partial && !typed) || has('heightU')) {
    const h = intIn(b.heightU, LIMITS.minHeightU, LIMITS.maxHeightU);
    if (h == null) return { error: `랙 높이는 ${LIMITS.minHeightU}~${LIMITS.maxHeightU}U 정수입니다.` };
    out.heightU = h;
  }
  if (!partial || has('typeId')) out.typeId = cleanText(b.typeId, 40);
  for (const k of ['pduA', 'pduB']) {
    if (partial && !has(k)) continue;
    const v = blankField(b[k]) ? 0 : intIn(b[k], 0, LIMITS.maxPduPerFeed);   // 비우면(공백뿐 포함) 0 — 44회차 R44W-1
    if (v == null) return { error: `세로 PDU 수는 0~${LIMITS.maxPduPerFeed} 정수입니다.` };
    out[k] = v;
  }
  return { value: out };
}

/**
 * iDRAC 등록 서버의 법인(순수) — 등록부의 법인(DataCenter) 칸, 없으면 그 서버 vCenter 의 법인 할당. 판정은 이것 하나
 * (랙 조회의 법인별 서버 · 데모 원장 넣기 `mock/demo/rack.js` 가 같은 함수로 묶는다 — 둘이 갈리면 데모 장비가 '미연결' 로 보인다).
 * @param {object} s 등록부 항목 · @param {Object<string,string>} assign vCenter → 법인(`datacenter/store.js getDatacenterAssign`)
 */
export function serverCorpOf(s, assign) {
  const vc = String(s?.vcenterId || s?.mappedVcenterId || '');
  return String(s?.datacenterId || (assign && Object.hasOwn(assign, vc) ? assign[vc] : '') || '');   // 자기 키만(24회차 R24S-2)
}

/**
 * 랙 합계(순수) — 사용 U · 계획 전력 · 무게. 못 읽은(비어 있는) 값은 합에 넣지 않고 **몇 대 중 몇 대**인지 함께 돌려준다
 * (CLAUDE.md '못 읽은 값은 0 이 아니다' — 부분 합을 전체처럼 보이지 않게).
 * 같은 U 를 앞 · 뒤로 나눠 쓴 반깊이 장비는 U 를 한 번만 센다.
 */
export function rackTotals(rack, places) {
  const h = Number(rack?.heightU) || 0;
  const used = new Set();
  const sum = { ratedW: 0, opW: 0, weightKg: 0 };
  const read = { ratedW: 0, opW: 0, weightKg: 0 };
  let n = 0;
  for (const p of places || []) {
    n += 1;
    for (let u = p.uStart; u < p.uStart + p.uSize; u += 1) if (u >= 1 && u <= h) used.add(u);
    for (const k of Object.keys(sum)) if (p[k] != null) { sum[k] += p[k]; read[k] += 1; }
  }
  const pick = (k) => (read[k] ? Math.round(sum[k] * 100) / 100 : null);
  return {
    heightU: h, usedU: used.size, freeU: Math.max(0, h - used.size), usePct: h ? Math.round((used.size / h) * 100) : null,
    devices: n,
    ratedW: pick('ratedW'), ratedRead: read.ratedW,
    opW: pick('opW'), opRead: read.opW,
    weightKg: pick('weightKg'), weightRead: read.weightKg,
  };
}
