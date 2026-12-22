/**
 * auth/addressMask.js — 비-admin 응답에서 장비 관리 주소·계정명을 가린다(v2.599 AUTHZ-2599-03).
 *
 * 스토리지·SAN 스위치·PDU 조회는 `tools` 권한(operator 기본 보유) + 전체 범위 계정이면 열린다
 * (v2.555 '스토리지 엔지니어에게 스토리지만' 은 그 조회 권한에 기대는 설계다 — 조회 자체는 막지 않는다).
 * 그런데 목록이 등록부를 `...d` 로 펼쳐 **관리 IP·SSH/REST 계정명**을 그대로 줬다. v2.593 AUTHZ-01
 * (중계 토폴로지 `maskTopology`)이 고친 것과 같은 계열의 형제 누락이다. 등록·수정·삭제·연결 테스트는
 * 전부 adminOnly 라 비-admin 화면은 이 값을 **보여 주는 데만** 쓴다 — 가려도 기능이 깨지지 않는다.
 *
 * 규칙(relaytopo 와 같다):
 *  - admin 판정은 `req.user?.role === 'admin'` 하나(거부 기본값 — user 가 없으면 가린다).
 *  - 키를 지우지 않고 빈 문자열로 둔다(화면이 '—' 로 그린다). 가렸다는 사실은 응답의 `addressHidden` 이 말한다.
 *  - 이름이 비어 주소로 떨어진 경우(`name === host`)도 같은 값이므로 함께 가린다 — 빈 문자열이 아니라
 *    `maskedNameLabel`(타입 + 내부 id)로 둔다(v2.600 — 빈 이름은 화면에서 라벨 없는 행이 된다).
 *  - 엣지가 실제로 쓴 자격증명 지문(`extra.credFp`)의 **계정명**도 비운다(길이·해시는 비밀번호를
 *    복원할 수 없는 16비트 지문이라 남긴다 — 인증 실패 진단 문구가 그 값으로 '바뀌었는지' 를 말한다).
 */

import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { domainToASCII, domainToUnicode } from 'node:url';
import { isAdminDetailUser } from './demoGuest.js';

// v2.743(감사 AUTHZ-01): mock 모드 데모 계정(요청 문맥 role 'admin' + demoGuest)은 관리자가 아니다 — operator 와 같은 가림 판본.
//   판정은 demoGuest.js isAdminDetailUser 하나(위 머리말의 'role === admin 하나' 를 그 함수가 대신한다).
export const isAdminReq = (req) => isAdminDetailUser(req?.user);

const HIDDEN = '(주소 가림)';

/**
 * 글자 **전체**가 주소인가(v3.88 — 통신 경로 점검 · 흐름 설명이 함께 쓰는 판정 하나). IP 로 등록한 ESXi · 주소로 이름 붙인 VM · 장비는
 *   이름이 곧 주소라 비관리자 판본에서 이름 칸으로도 가린다. 이름 안에 든 주소 조각('web-10.0.0.5')은 가리지 않는다(원천 화면들과 같다).
 *   64자 상한 = 비정상 긴 글자를 isIP 에 넘기지 않는다(IPv6 최장 표기 45자 + 영역 표기 여유).
 */
export const isWholeAddress = (v) => typeof v === 'string' && v.length <= 64 && isIP(v.trim()) !== 0;

/**
 * 주소 하나의 표기 변형 — URL 로 저장하는 등록부(Horizon·iDRAC: 'https://cs01.corp:443/')의 오류
 * 문구는 스킴 없는 호스트명만 싣는다('getaddrinfo ENOTFOUND cs01.corp'). 원문과 호스트 부분을 함께 준다.
 */
export function hostVariants(h) { return hostForms(h).list; }
/**
 * `hostVariants` 의 목록과, 그 목록 끝에 더한 **사람 꼴 이름**(`human` — 없으면 '')을 함께 — 랙 재료(`rack/material.js rackVariants`)가 사람 꼴을 눈으로 한 번 더 본다.
 */
export function hostForms(h) {
  const raw = typeof h === 'string' ? h.trim() : '';
  if (!raw) return { list: [], human: '' };
  // 경로는 첫 '/' 부터 끝까지 — 줄 끝 글자(\r · \n · U+2028)도 넘어서(40회차: `/\/.*$/` 는 그 글자에서 멈춰 경로 · 포트가 몸에 남았다 · 무작위 대조가 찾음).
  const bare = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/[\s\S]*$/, '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  // 110회차(재현): 소문자 표기도 함께 — REST 수집(fetch)은 URL 이 호스트 이름을 소문자로 바꿔 쓰므로 오류 문구('getaddrinfo ENOTFOUND stor01.corp' ·
  //   TLS 상대 인증 거부 '… stor01.corp:8080 장비 인증서를 …')가 소문자다. 등록부는 입력한 대소문자를 그대로 둬('STOR01.Corp') 그 문구가 가려지지 않았다.
  // 랙 38회차 R38S-1(재현 · 그 전부터): 끝 점을 뗀 몸도 — 'idrac-t1.mgmt.example.'(DNS 절대 이름)과 'idrac-t1.mgmt.example' 은 같은 이름인데
  //   변형이 점 붙은 꼴뿐이라 점 없이 적은 글(랙 이름 · 오류 문구)이 가려지지 않았고 랙 시리얼 칸 검사도 통과했다(반대 방향은 짧은 바늘이 먼저 걸려 가려졌다).
  //   떼기는 선형으로(`/\.+$/` 는 점이 긴 글에서 되짚는다 — 루트 CLAUDE.md 정규식 규칙).
  const stem = trimTrailingDots(bare);
  // 랙 39회차 R39S-1(재현 · 그 전부터): URL 이 실제로 읽는 이름도 — 'https://idrac-j2。mgmt。example'(이체 마침표 · '｡' · 전각 글자 · 사용자 정보 'root@' · '%2D')은
  //   수집(fetch)이 'idrac-j2.mgmt.example' 로 읽어 같은 장비에 붙는데 변형이 입력한 꼴뿐이라, 정상 표기로 적은 글이 조회 계정에 원문으로 나가고 랙 시리얼 칸 검사도 통과했다.
  //   스킴을 뗀 글이 평문 꼴(`URL_NAME_PLAIN` — URL 이름 = 위 몸의 소문자)이 아닐 때만 계산한다(값은 맨 뒤에 · 평문 주소는 예전 목록 · 순서 그대로).
  const canon = urlHostStem(raw);
  // 랙 57회차 R57S-1(S 재현 · 39회차 R39S-1 의 IDN 쪽 덜 고침 — 그 전부터): URL 이 읽는 이름이 퓨니코드('xn--')면 **사람이 적는 꼴**(유니코드 — `url.domainToUnicode`)도 —
  //   'https://root@관리-07.예시.example' · 'https://관리-08。예시。example' · '｡' · 'https://idrac-pn.xn--o3cw4h.example'(퓨니코드로 등록) 은 수집이 같은 장비에 붙는데
  //   변형이 입력한 꼴과 퓨니코드뿐이라, 사람 꼴('관리-07.예시.example' · 'idrac-pn.ไทย.example')로 적은 글이 조회 계정에 원문으로 나가고 랙 시리얼 칸 검사도 통과했다.
  //   이름은 URL 이 읽는 꼴(`canon`) — 평문 꼴이면 몸의 소문자(`URL_NAME_PLAIN` 정의) · 퓨니코드가 없으면 계산하지 않는다(값은 맨 뒤에 · 그 밖의 주소는 예전 목록 그대로).
  const stemLow = stem.toLowerCase();
  const human = urlHumanName(canon || (stemLow.includes('xn--') && URL_NAME_PLAIN.test(raw) ? stemLow : ''));
  return { list: [...new Set([raw, bare, stem, raw.toLowerCase(), bare.toLowerCase(), stemLow, canon, human].filter(Boolean))], human };
}
const humanMemo = new Map();
export const _humanMemoSizeForTest = () => humanMemo.size;
/**
 * URL 이 읽는 호스트 이름(소문자 · 퓨니코드) → 사람이 적는 꼴(유니코드). 퓨니코드 마디가 없거나 풀 수 없거나(잘못된 'xn--' — '' 를 준다) 같으면 ''.
 * 같은 값은 기억해 둔다(`urlHostStem` 과 같은 상한 — 퓨니코드 이름만 들어온다).
 * 58회차 R58S-3(S 재현 · 57회차가 만듦): 사람 꼴은 **다시 퓨니코드로 바꿨을 때 그 이름으로 돌아올 때만** — URL 은 비정규 'xn--sw01-.corp.example' 을 그대로 읽는데
 *   `domainToUnicode` 는 그것을 다른 이름 'sw01.corp.example' 로 풀어, 수집이 붙지 않는 이름이 변형(랙 · 다른 화면의 `addressMatcher` · `scrubHosts`)에 들어갔다.
 */
export function urlHumanName(name) {
  if (!name || !name.includes('xn--')) return '';
  const hit = humanMemo.get(name);
  if (hit !== undefined) return hit;
  let out = '';
  try { const u = domainToUnicode(name); out = u && u !== name && domainToASCII(u) === name ? u : ''; } catch { out = ''; }
  if (humanMemo.size >= URL_NAME_MEMO_MAX) humanMemo.clear();
  humanMemo.set(name, out);
  return out;
}
// URL(https)이 위 몸(스킴 · '/' 뒤 · ':숫자' 포트 · 대괄호 · 끝 점을 뗀 꼴)의 소문자와 **같은** 이름을 읽는 평문 꼴 — 스킴을 뗀 글이 이름 글자
//   (영숫자 · '-._~' · '!$&'()*+,;=' — URL 이 그대로 두는 ASCII)로 시작해 끝나거나 ':숫자' · '/' 로 이어질 때. 그 밖(비 ASCII · 제어 글자 · '%' · '@' · '\' · '?' · '#' ·
//   빈 포트 · 스킴 뒤 '/' 가 더 있는 꼴 · 대괄호 IPv6 …)은 URL 로 읽어 본다 — 허용 목록이라 '빠진 글자' 가 덜 가림이 되지 않는다.
//   랙 40회차 R40S-1(재현 · 그 전부터 — 39회차 관문은 금지 목록(비 ASCII · '%' · '@' · '\')이라 덜 고쳤다): 'idrac-k1.mgmt.example:' · '…example?x' · '…example#x' ·
//   'https:///idrac-k1.mgmt.example' 로 등록하면 수집은 'idrac-k1.mgmt.example' 에 붙는데 바늘은 그 이름이 아니었다. 빠짐없는지는 `test/rackR40fix1208.test.js` 가
//   실제 등록부 판정 · URL 파서와 무작위로 대조한다(예외: 숫자 IPv4 표기 '0x0a.1.2.3' · '10.1' — URL 이 점 넷 IPv4 로 읽고, 그 꼴은 랙 글에서 IPv4 판정이 따로 가린다).
//   판정은 **등록한 글 그대로** 정규식 하나로(앞뒤 공백 · 스킴 떼기까지 — 41회차 R41L-1: 6만 대 판정마다 trim · replace 로 글을 두 벌 만들었다 · 평문 값이 거의 전부다).
//   `\s` 는 `trim` 이 떼는 글자와 같다(둘 다 WhiteSpace + LineTerminator) · 스킴 갈래가 실패해도 이름 갈래는 스킴 글자를 이름으로 읽지 못한다(뒤의 ':' 에서 멈춘다) —
//   '떼고 판정' 한 40회차 판과 같은 답인지는 `test/rackR41fix1208.test.js` 가 무작위로 대조한다.
const URL_NAME_PLAIN = /^\s*(?:[a-z][a-z0-9+.-]*:\/\/)?[A-Za-z0-9._~!$&'()*+,;=-]+(?::\d+)?(?:\/|\s*$)/i;
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const urlNameMemo = new Map();
const URL_NAME_MEMO_MAX = 100000;
/**
 * 등록 주소를 URL(https)로 읽었을 때의 호스트 이름 — 끝 점을 떼고 대괄호를 뗀 꼴. 평문 꼴(`URL_NAME_PLAIN` — 이름 = 몸의 소문자)이거나 URL 로 읽히지 않으면 ''.
 * 스킴은 https 로 바꿔 읽는다(그 밖의 스킴은 이름을 IDNA 로 읽지 않는다 — 수집 클라이언트는 https 다).
 * 같은 값은 기억해 둔다(글자가 긴 비 ASCII 이름은 하나에 약 18µs — 6만 대 엣지 홍수에서 시리얼 칸 쓰기마다 다시 읽지 않게 · 상한을 넘으면 비운다).
 */
export function urlHostStem(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  if (URL_NAME_PLAIN.test(raw)) return '';
  const hit = urlNameMemo.get(raw);
  if (hit !== undefined) return hit;
  const rest = raw.trim().replace(SCHEME_RE, '');
  // 랙 58회차 R58L-2(L 재현 · 57회차가 드러냄): 호스트 자리에 공백(U+0020 — URL 의 금지된 호스트 글자)이 든 글은 URL 이 늘 읽지 못한다 — 예외를 내며 읽지 않고 ''
  //   (눈 꼴 'idrac-1.   .example' 을 관문이 이름마다 URL 로 읽어 예외 비용이 차가운 계산의 약 29% · 기억도 채우지 않는다). 같은 답은 시험이 무작위로 대조한다.
  if (hostSlotHasSpace(rest)) return '';
  let out = '';
  try {
    let h = new URL(`https://${rest}`).hostname;
    if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
    out = trimTrailingDots(h);
  } catch { out = ''; }
  if (urlNameMemo.size >= URL_NAME_MEMO_MAX) urlNameMemo.clear();
  urlNameMemo.set(raw, out);
  return out;
}
/**
 * `https://<rest>` 를 URL 이 읽을 때 호스트 자리(앞 '/' · '\' 를 건너뛴 뒤 첫 '/' · '\' · '?' · '#' 앞 · 마지막 '@' 뒤 — 포트 포함)에 공백(U+0020)이 있는가 — 선형.
 * 있으면 URL 은 늘 실패한다(사용자 정보의 공백은 퍼센트로 바꿔 읽으므로 '@' 앞은 보지 않는다 · 탭 · 줄바꿈은 URL 이 지우고 구분자를 만들지 않는다).
 */
function hostSlotHasSpace(rest) {
  if (!rest.includes(' ')) return false;
  // URL 은 먼저 입력 끝의 C0 제어 글자 · 공백을 지운다(앞은 'https' 라 그대로) — 선형으로(끝 앵커 정규식은 되짚는다 — 루트 CLAUDE.md)
  let n = rest.length; while (n > 0 && rest.charCodeAt(n - 1) <= 0x20) n -= 1;
  let i = 0; while (i < n && (rest[i] === '/' || rest[i] === '\\')) i += 1;
  let e = i; while (e < n && rest[e] !== '/' && rest[e] !== '\\' && rest[e] !== '?' && rest[e] !== '#') e += 1;
  const at = e > i ? rest.lastIndexOf('@', e - 1) : -1;
  return rest.slice(at >= i ? at + 1 : i, e).includes(' ');
}
export const _hostSlotHasSpaceForTest = (rest) => hostSlotHasSpace(rest);
/** 끝의 점(들)을 뗀다 — 선형. 'a.b.' → 'a.b' · '...' → ''. */
export function trimTrailingDots(s) {
  let e = s.length;
  while (e > 0 && s.charCodeAt(e - 1) === 46) e -= 1;
  return e === s.length ? s : s.slice(0, e);
}

/*
 * v2.602 RECENT2602-01: 가림 비용은 '행 수 × 등록 주소 수' 였다. `scrubHosts` 가 부를 때마다 주소 전부의
 * 표기 변형을 만들고 Set·정렬까지 다시 해, 파트 장애 2,000행 × 주소 1,200개가 **5.6초** 이벤트 루프를
 * 막았다(비-admin 조회 경로). 이제 변형 목록·정렬·색인은 **주소 목록당 한 번**(`makeScrubber`) 만들고,
 * 문자열마다 '실제로 들어 있는 주소' 만 색인으로 찾아 예전과 **같은 순서**(긴 것 먼저, 같은 길이는 목록 순)로
 * 바꾼다 — 결과는 예전 구현과 같다(테스트가 대조한다). 같은 배열을 넘기는 호출은 WeakMap 캐시가 재사용한다.
 */
function variantsOf(hosts) { return [...new Set((hosts || []).flatMap(hostVariants))]; }
function byLengthDesc(list) { return list.sort((a, b) => b.length - a.length); }

/**
 * 주소 목록 → 치환기 `(v, extraHosts?) => string`. `extraHosts` 는 행마다 다른 소수의 주소(자기 host·식별자
 * 원문)이고, 예전 `scrubHosts(v, [...extra, ...hosts])` 와 같은 결과를 준다.
 * 색인은 글자 트라이 하나다 — 접두 몇 글자로 묶으면 'https://' 나 '10.0.' 처럼 공통 접두가 긴 주소가
 * 한 칸에 수백 개 몰려 다시 느려진다(초판 실측 2,000행 250ms). 트라이는 위치마다 실제로 이어지는 만큼만 걷는다.
 */
export function makeScrubber(hosts = []) {
  const list = byLengthDesc(variantsOf(hosts));
  const rank = new Map(list.map((h, i) => [h, i]));
  const root = new Map();
  for (const h of list) {
    let node = root;
    for (let k = 0; k < h.length; k++) {   // UTF-16 단위 — found() 가 v[i] 로 걷는 것과 같은 단위
      const ch = h[k];
      let next = node.get(ch);
      if (!next) { next = new Map(); node.set(ch, next); }
      node = next;
    }
    node.end = h;
  }
  /** 문자열에 실제로 들어 있는 목록 주소(목록 순서 그대로). */
  const found = (v) => {
    if (!list.length) return [];
    const hit = new Set();
    for (let i = 0; i < v.length; i++) {
      let node = root.get(v[i]);
      for (let j = i + 1; node; j++) {
        if (node.end !== undefined) hit.add(node.end);
        if (j >= v.length) break;
        node = node.get(v[j]);
      }
    }
    return hit.size ? [...hit].sort((a, b) => rank.get(a) - rank.get(b)) : [];
  };
  const fn = (v, extraHosts) => {
    if (typeof v !== 'string') return v;
    let hs = found(v);
    if (extraHosts && extraHosts.length) {
      // 예전 순서: Set([...extra 변형, ...hosts 변형]) 을 길이 내림차순 안정 정렬 — extra 가 같은 길이에서 앞선다.
      const ex = variantsOf(extraHosts).filter((h) => v.includes(h));
      if (ex.length) { const exSet = new Set(ex); hs = byLengthDesc([...ex, ...hs.filter((h) => !exSet.has(h))]); }
    }
    return hs.reduce((acc, h) => scrub(acc, h), v);
  };
  return fn;
}

/* 같은 배열을 여러 번 넘기는 호출(행마다 scrubHosts(x, hosts))을 위한 캐시 — 배열 정체성 + 길이로 본다.
 * ⚠ 호출부가 넘긴 뒤 배열 내용을 바꾸면(같은 길이로) 캐시가 낡는다 — 요청마다 새로 만든 배열만 넘길 것. */
const SCRUBBER_CACHE = new WeakMap();
export function scrubberFor(hosts) {
  if (!Array.isArray(hosts)) return makeScrubber(hosts);
  const c = SCRUBBER_CACHE.get(hosts);
  if (c && c.len === hosts.length) return c.fn;
  const fn = makeScrubber(hosts);
  SCRUBBER_CACHE.set(hosts, { len: hosts.length, fn });
  return fn;
}

/** 문자열 안의 주소 원문 여러 개를 표식으로(긴 것 먼저 — '10.0.0.50' 이 '10.0.0.5' 에 먹히지 않게). */
export function scrubHosts(v, hosts = []) {
  if (typeof v !== 'string') return v;
  return scrubberFor(hosts || [])(v);
}

/**
 * 이름이 주소와 같아 가린 행의 대체 라벨(v2.600 RECENT2600-04). 빈 문자열로 두면 화면의
 * `reported || name || host` 가 전부 비어 **이름 없는 행·라벨 없는 버튼**이 된다. 식별자가 아닌
 * 라벨(타입 + 포탈 내부 id — id 는 무작위 생성이라 주소를 담지 않는다)을 쓴다. 둘 다 없으면 고정 표식.
 */
export function maskedNameLabel(d) {
  const type = typeof d?.type === 'string' ? d.type : '';
  const id = [d?.id, d?.deviceId].find((v) => typeof v === 'string' && v) || '';
  const lab = [type, id].filter(Boolean).join(' ');
  return lab ? `${lab} (이름 가림)` : '(이름 가림)';
}

/* ── 식별자 자체가 주소인 행(v2.601 AUTHZ-2601-01~04) ─────────────────────────────────────
 * iDRAC 등록부는 IP 로 대량 등록하면 id = name = IP 로 발급한다(`idrac/registry.js` bulk·scan).
 * 그래서 host 칸만 비우면 serverId·fleetId·key·deviceId·partKey·name 에 같은 IP 가 그대로 남는다
 * (v2.600 까지 베어메탈 사용률·파트 장애·인사이트 전력·서버 온도가 모두 그랬다 — addressHidden:true 옆에서).
 * 식별자는 화면이 행 매칭·상세 조회에 쓰므로 비우지 않고 **불투명 토큰**으로 바꾼다:
 *   · 같은 값 → 같은 토큰(행 매칭·React key 가 유지된다) · 다른 값 → 다른 토큰.
 *   · HMAC 키는 **프로세스마다 새로 뽑는다** — 단순 해시면 IPv4 공간(2^32)을 전수해 되돌릴 수 있다.
 *     그 대가로 토큰은 재시작하면 바뀐다(화면은 매번 새로 받아 쓰므로 영향이 없다 — 정직 기록).
 *   · 토큰을 받은 라우트는 `resolveMaskedToken` 으로 원래 행을 찾는다(상세 조회가 깨지지 않게).
 */
const TOKEN_KEY = crypto.randomBytes(32);
export const MASK_TOKEN_PREFIX = 'masked-';
/** 주소처럼 보이는 식별자 → 불투명 토큰(같은 입력은 같은 토큰). 문자열이 아니거나 비면 그대로. */
export function maskedIdToken(v) {
  if (typeof v !== 'string' || !v) return v;
  if (v.startsWith(MASK_TOKEN_PREFIX)) return v;
  return MASK_TOKEN_PREFIX + crypto.createHmac('sha256', TOKEN_KEY).update(v).digest('hex').slice(0, 12);
}
/** 토큰 하나를 후보 원문 목록에서 되찾는다(없으면 null). 원문을 그대로 받으면 그 원문을 돌려준다. */
export function resolveMaskedToken(token, candidates = []) {
  if (typeof token !== 'string' || !token) return null;
  for (const c of candidates) {
    if (typeof c !== 'string' || !c) continue;
    if (c === token || maskedIdToken(c) === token) return c;
  }
  return null;
}
/** 문자열 안 어디든 IPv4 가 있으면 주소로 본다(`host:<vc>:10.0.0.5` 같은 합성 id 도 잡는다). */
const IPV4_ANY = /(?:^|[^\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d])/;
/** 콜론 2개 이상 + 16진·점만 — IPv6 리터럴(대괄호 허용). `host:vc:name` 은 16진이 아니라 걸리지 않는다. */
const IPV6_LIT = /^\[?[0-9a-f]*:[0-9a-f:.]*:[0-9a-f:.]*\]?$/i;
/**
 * 주소 판정기 — `hosts`(등록부 주소 원문)의 표기 변형과 대소문자 무시로 같은지 + IPv4/IPv6 리터럴.
 * 대상이 수천 행이라 호출마다 변형을 다시 만들지 않도록 집합을 한 번 만든다.
 * @returns {(v:any)=>boolean}
 */
export function addressMatcher(hosts = []) {
  const set = new Set((hosts || []).flatMap(hostVariants).map((h) => h.toLowerCase()));
  const fn = (v) => {
    if (typeof v !== 'string') return false;
    const s = v.trim();
    if (!s) return false;
    // 19회차 A-12: IPV6_LIT 은 콜론이 많은 긴 입력에 O(n²) — IPv6 리터럴은 대괄호 포함 50자를 넘지 않으므로 길이를 먼저 본다
    if (IPV4_ANY.test(s) || (s.length <= 64 && IPV6_LIT.test(s))) return true;
    return set.has(s.toLowerCase());
  };
  fn.addressSet = set;
  return fn;
}
/**
 * 미리 만든 판정기 + 행마다 다른 소수의 주소(v2.602 RECENT2602-01) — `addressMatcher([...extra, ...hosts])` 와
 * 같은 판정을 주소 목록 재구성 없이 한다(행마다 1,200개 변형을 다시 만들던 것).
 */
export function extendMatcher(base, extraHosts = []) {
  const extra = new Set((extraHosts || []).flatMap(hostVariants).map((h) => h.toLowerCase()));
  if (!extra.size) return base;
  return (v) => base(v) || (typeof v === 'string' && extra.has(v.trim().toLowerCase()));
}
/** 가린 이름의 대체 라벨 — 원문마다 다른 토큰을 붙여 행끼리 구분된다. */
export function maskedAddressName(v) {
  return `${maskedIdToken(v)} (이름 가림)`;
}
/**
 * 객체 하나의 식별 필드를 가린다(원본을 바꾸지 않는다). `idFields` 는 토큰으로, `nameFields` 는 라벨로.
 * 주소가 아닌 값(서비스태그·무작위 id)은 그대로 둔다 — 화면 식별을 불필요하게 깨지 않는다.
 */
export function maskIdentityFields(obj, match, { idFields = [], nameFields = [] } = {}) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = { ...obj };
  for (const f of idFields) if (match(out[f])) out[f] = maskedIdToken(out[f]);
  for (const f of nameFields) if (match(out[f])) out[f] = maskedAddressName(out[f]);
  return out;
}

/** 문자열 안의 주소 원문을 표식으로 바꾼다(오류 문구가 'connect ECONNREFUSED 10.0.0.5:22' 처럼 주소를 싣는다). */
function scrub(v, host) {
  if (!host || typeof v !== 'string' || !v.includes(host)) return v;
  return v.split(host).join(HIDDEN);
}

/**
 * 스냅샷 한 개 — host 와 지문 계정명을 비우고, 오류 문구(`error`·`errors{}`) 안의 주소 원문을 표식으로 바꾼다.
 * `hostHint` 는 스냅샷에 host 가 없는 수집기(스토리지)를 위해 등록부 주소를 넘겨받는다. 원본을 바꾸지 않는다.
 * ⚠ 한계(정직 기록): CLI 원문(`extra.cliRaw` 등) 속 주소·배너까지 훑지는 않는다 — 알려진 필드만 가린다.
 */
export function maskSnapAddress(s, hostHint = '') {
  if (!s || typeof s !== 'object') return s;
  const host = s.host || hostHint;
  const out = { ...s };
  // 110회차(재현): error · errors 도 표기 변형(스킴 · 포트 뗀 꼴 · 소문자)으로 가린다 — 예전에는 원문 한 가지만 봐 sections(v2.605) · items(v2.603) 옆에서 샜다.
  const scErr = typeof host === 'string' && host ? makeScrubber([host]) : (v) => v;
  if (typeof out.error === 'string') out.error = scErr(out.error);
  if (out.errors && typeof out.errors === 'object' && !Array.isArray(out.errors)) {
    out.errors = Object.fromEntries(Object.entries(out.errors).map(([k, v]) => [k, scErr(v)]));
  }
  // v2.605 AUTHZ2605-04: REST 수집기는 부분 실패를 `sections.<키> = '오류: <host>:<port> 응답이 없습니다…'` 로
  //   남긴다(netError.js describeFetchError · fosRest sections[key]=e.message) — error 만 가리면 옆 칸에서 샌다.
  //   스킴·포트가 붙은 표기까지 가리도록 변형 치환기를 쓴다.
  if (out.sections && typeof out.sections === 'object' && !Array.isArray(out.sections) && host) {
    const sc = makeScrubber([host]);
    out.sections = Object.fromEntries(Object.entries(out.sections).map(([k, v]) => [k, typeof v === 'string' ? sc(v) : v]));
  }
  // v2.603 AUTHZ-2603-02: 점검 결과(SAN 월간 점검 `checkDevice`)는 수집 실패 시 snap.error 원문
  //   ('getaddrinfo ENOTFOUND <host>')을 항목마다 `items[].detail` 에 싣는다 — error 만 가리면 그 옆에서 샌다.
  if (Array.isArray(out.items) && host) {
    const sc = makeScrubber([host]);
    out.items = out.items.map((it) => (it && typeof it === 'object' && typeof it.detail === 'string' ? { ...it, detail: sc(it.detail) } : it));
  }
  if ('host' in out) out.host = '';
  if (host && out.name === host) out.name = maskedNameLabel(out);
  // v2.615(SF2-08 — 기존 결함): 스토리지 노드 목록의 **노드 IP**(클러스터 내부·관리 주소)도 가린다. 형제 host 는 가리고
  //   노드 IP 는 그대로여서 노드 장애 팝업·장애 장비 화면의 IP 열로 샜다(v2.599 AUTHZ-2599-03 '관리 주소 가림' 계열).
  //   노드 이름이 주소 그 자체인 경우도 라벨로 바꾼다. 비운 칸은 화면이 '—' 로 그리고 addressHidden 안내가 이유를 말한다.
  if (out.nodes && typeof out.nodes === 'object' && !Array.isArray(out.nodes) && Array.isArray(out.nodes.list)) {
    const ipLike = (v) => typeof v === 'string' && v !== '' && (isIP(v.trim()) !== 0 || v.trim() === host);
    out.nodes = {
      ...out.nodes,
      list: out.nodes.list.map((n) => {
        if (!n || typeof n !== 'object' || Array.isArray(n)) return n;
        const m = { ...n };
        if (typeof m.ip === 'string' && m.ip !== '') m.ip = '';
        if (ipLike(m.name)) m.name = maskedAddressName(m.name);
        return m;
      }),
    };
  }
  const fp = out.extra?.credFp;
  if (fp && typeof fp === 'object') out.extra = { ...out.extra, credFp: { ...fp, user: '' } };
  // v2.732(감사 B3-02): SAN 스위치 `fabricshow` 파서(fosParse.parseFabricShow)가 만든 **패브릭 구성원의 관리·FC IP**
  //   (`extra.fabricMembers.switches[].enetIp·fcIp`)도 가린다 — 구조화 필드라 위 '정직 기록'(CLI 원문 한계)에 해당하지 않는다.
  //   포트 상세가 extra 를 통째로 실어 `addressHidden:true` 옆에서 자기·이웃 스위치 IP 가 샜다. 이름이 주소인 구성원은 라벨로.
  const fm = out.extra?.fabricMembers;
  if (fm && typeof fm === 'object' && !Array.isArray(fm) && Array.isArray(fm.switches)) {
    const ipLike = (v) => typeof v === 'string' && v !== '' && (isIP(v.trim()) !== 0 || v.trim() === host);
    out.extra = {
      ...out.extra,
      fabricMembers: {
        ...fm,
        switches: fm.switches.map((m) => {
          if (!m || typeof m !== 'object' || Array.isArray(m)) return m;
          const x = { ...m };
          if (typeof x.enetIp === 'string' && x.enetIp !== '') x.enetIp = '';
          if (typeof x.fcIp === 'string' && x.fcIp !== '') x.fcIp = '';
          if (ipLike(x.name)) x.name = maskedAddressName(x.name);
          return x;
        }),
      },
    };
  }
  // v3.35.0(Unity 인터페이스): iSCSI · NAS 인터페이스의 **데이터 IP** 도 관리 주소와 같은 등급으로 가린다(구조화 필드).
  //   그 IP 들은 uemcli `/net/if show -detail` 원문(extra.cliRaw)에도 그대로 실리므로, 알려진 그 주소만 원문에서도 지운다
  //   (위 '정직 기록' — 원문 전체를 훑지는 않는다 — 의 예외가 아니라, 이번에 원문에 새로 실리게 된 주소를 새지 않게 하는 것이다).
  const ifs = out.extra?.ifaces?.interfaces;
  if (Array.isArray(ifs) && ifs.length) {
    const ips = ifs.map((x) => (x && typeof x === 'object' && typeof x.ip === 'string' ? x.ip.trim() : '')).filter(Boolean);
    out.extra = { ...out.extra, ifaces: { ...out.extra.ifaces, interfaces: ifs.map((x) => (x && typeof x === 'object' && !Array.isArray(x) ? { ...x, ip: x.ip ? '' : x.ip } : x)) } };
    if (ips.length && Array.isArray(out.extra.cliRaw)) {
      const sc = makeScrubber(ips);
      out.extra = { ...out.extra, cliRaw: out.extra.cliRaw.map((r) => (r && typeof r === 'object' && typeof r.sample === 'string' ? { ...r, sample: sc(r.sample) } : r)) };
    }
  }
  return out;
}

/**
 * v2.732(감사 B3-02): 스냅샷이 아는 관리 주소 목록 — 등록부 host + 스냅샷 host + SAN 패브릭 구성원의 enetIp·fcIp.
 * 자유 문자열(RASLog 본문·점검 근거 등)을 `scrubStringsDeep` 으로 훑을 때 쓴다(알려진 주소만 가린다 — 처음 보는 IP 는 남는다).
 */
export function snapAddressList(s, hostHint = '') {
  const out = [];
  const add = (v) => { if (typeof v === 'string' && v.trim()) out.push(v.trim()); };
  add(hostHint); add(s?.host);
  const sw = s?.extra?.fabricMembers?.switches;
  if (Array.isArray(sw)) for (const m of sw) { if (m && typeof m === 'object') { add(m.enetIp); add(m.fcIp); } }
  return [...new Set(out)];
}

/**
 * 등록부 행(+ 붙은 스냅샷) — host·username 을 비우고 `snap`/`snapshot` 도 같은 규칙으로.
 * 그 밖의 필드(이름·타입·법인·담당 엣지·수집 결과)는 그대로 둔다.
 */
export function maskDeviceAddress(d) {
  if (!d || typeof d !== 'object') return d;
  const host = d.host;
  const out = { ...d, host: '', username: '' };
  if (host && out.name === host) out.name = maskedNameLabel(out);
  if (out.snap) out.snap = maskSnapAddress(out.snap, host);
  if (out.snapshot) out.snapshot = maskSnapAddress(out.snapshot, host);
  return out;
}

/**
 * 수집 작업 로그 이벤트(`util/activityLog.js` — 공통 필드 at·deviceId·name·host·source·ok·error) —
 * 목록과 같은 기준으로 host 를 비우고 오류 문구 속 주소를 가린다. v2.599 Chromium 판독에서 목록만 가렸을 때
 * 화면 하단 '수집 작업' 표가 같은 IP 를 그대로 보여 주는 것을 발견했다(형제 경로가 우회로 — v2.550.3 규약).
 */
export function maskActivityEvents(events, hosts = []) {
  if (!Array.isArray(events)) return events;
  // v2.602 RECENT2602-01: 목록 공통 주소로 판정기·치환기를 **한 번** 만들고, 이벤트마다 자기 host 만 더한다.
  const baseMatch = addressMatcher(hosts || []);
  const scrubber = makeScrubber(hosts || []);
  return events.map((e) => {
    if (!e || typeof e !== 'object') return e;
    const host = e.host;
    const out = { ...e, host: '' };
    // v2.601 AUTHZ-2601-01: 스킴이 붙은 host('https://10.0.0.5')는 오류 문구의 'connect … 10.0.0.5' 와
    //   글자가 달라 가려지지 않았다 — 표기 변형 전부로 가린다. 이름·deviceId 가 주소 자체인 행도 가린다.
    const own = host ? [host] : [];
    if (typeof out.error === 'string') out.error = scrubber(out.error, own);
    const match = extendMatcher(baseMatch, own);
    if (match(out.deviceId)) out.deviceId = maskedIdToken(out.deviceId);
    if (match(out.key)) out.key = maskedIdToken(out.key);
    if (host && out.name === host) out.name = maskedNameLabel(out);
    else if (match(out.name)) out.name = maskedAddressName(out.name);
    return out;
  });
}

/**
 * 폴러 상태 객체(`*PollerStatus()`) — v2.600 AUTHZ-2600-04. 작업 로그 이벤트만 가리고 같은 응답의
 * `poller` 를 그대로 두면, SAN 포트 사용량 폴러의 `inFlight[].host`(진행 중 장비의 관리 주소)와
 * `errors[]`('SW-A: connect ECONNREFUSED 10.0.0.5:22')가 `addressHidden:true` 옆에서 샌다
 * (v2.550.3 '상태 객체에 담긴 값' 규약의 재발). `hosts` 는 등록부의 주소 목록 — 오류 문구에는
 * 어느 장비의 주소인지 표식이 없어 전부 대조한다. 원본을 바꾸지 않는다.
 */
export function maskPollerStatus(poller, hosts = []) {
  if (!poller || typeof poller !== 'object') return poller;
  const hs = [...new Set((hosts || []).flatMap(hostVariants))];
  const hsSet = new Set(hs);
  const scrubAll = makeScrubber(hs);
  const out = { ...poller };
  if (Array.isArray(out.inFlight)) {
    out.inFlight = out.inFlight.map((e) => {
      if (!e || typeof e !== 'object') return e;
      const o = { ...e };
      if ('host' in o) o.host = '';
      // 이름이 주소와 같으면(자기 host 든, host 없는 폴러라 등록부 주소 목록이든) 라벨로 바꾼다.
      if ((e.host && o.name === e.host) || (typeof o.name === 'string' && hsSet.has(o.name))) o.name = maskedNameLabel(o);
      return o;
    });
  }
  if (Array.isArray(out.errors)) out.errors = out.errors.map((x) => (typeof x === 'string' ? scrubAll(x) : x));
  if (typeof out.error === 'string') out.error = scrubAll(out.error);
  if (typeof out.lastError === 'string') out.lastError = scrubAll(out.lastError);
  // v2.744(최종 검토 FB — RD-R1): 마지막 주기 요약의 입력 실패 목록(`last.sourceErrors[].error` — 베어메탈 사용률 폴러)도 주소를 가린다.
  //   예전에는 최상위 필드만 보고 이 경로를 그대로 두었다. ⚠ 원문 조각(JSON.parse 메시지)은 여기서 지우지 않는다 — 폴러가 처음부터 싣지 않는다
  //   (bmusage/poller.js registrySourceError). 이 함수는 주소만 다룬다.
  if (out.last && typeof out.last === 'object' && Array.isArray(out.last.sourceErrors)) {
    out.last = {
      ...out.last,
      sourceErrors: out.last.sourceErrors.map((x) => (x && typeof x === 'object' && typeof x.error === 'string' ? { ...x, error: scrubAll(x.error) } : x)),
    };
  }
  return out;
}

/**
 * 객체 트리 안의 **모든 문자열**에서 등록부 주소를 가린다(v2.603 AUTHZ-2603-02). SAN 점검 이력(`listRuns` ·
 * `compareRuns`)은 항목 detail 이 runs[].items[] · changes[] · newProblems[] 등 여러 곳에 복사돼 있어 필드를
 * 하나씩 고르면 다음 필드가 우회로가 된다(v2.550.3 규약). 원본을 바꾸지 않는다. 깊이 8·일반 객체/배열만 걷는다.
 */
export function scrubStringsDeep(v, hosts = []) {
  const sc = makeScrubber(hosts || []);
  const walk = (x, depth) => {
    if (typeof x === 'string') return sc(x);
    if (!x || typeof x !== 'object' || depth > 8) return x;
    if (Array.isArray(x)) return x.map((y) => walk(y, depth + 1));
    const proto = Object.getPrototypeOf(x);
    if (proto !== Object.prototype && proto !== null) return x;
    const out = {};
    for (const [k, y] of Object.entries(x)) out[k] = walk(y, depth + 1);
    return out;
  };
  return walk(v, 0);
}
