/**
 * osSecurityWatch.js — 'OS 보안 점검' 화면의 **회차 지켜보기 · 진행 조회**를 순수 상태 기계 하나로(반증 6회차 뒤 재설계 · 7 ~ 11회차 반증 반영).
 *
 * 왜: 반증 W 4 ~ 6회차의 낮음 11건(W4-1 · W5-2 · W5-3 · W6-1 · W6-2 …)은 모두 '앞 회차를 고친 줄' 이 새로 만든 것이었다 — 규칙이 ref 열 개와
 *   effect 셋 · 판정 함수 열다섯에 나뉘어, 한 곳을 고치면 다른 곳의 전제가 깨졌다(루트 CLAUDE.md '부분 수정을 멈추고 구조를 다시 설계' · 사용자 결정 12-08).
 *   이제 상태는 **한 객체**, 바꾸는 것은 **reduce(state, event) 하나**, 결과(보낼 요청 · 끝 처리 · 시계 · 그리기 값)는 **상태에서 파생**한다.
 *   화면(OsSecurityTool.jsx useWatch)은 사건을 보내고 그 결과를 실행만 한다. React · api.js 를 부르지 않는다(vitest node — 무작위 사건열 속성 시험).
 *
 * 상태(initWatch):
 *   ord      요청 번호(보낸 차례 — 두 경로와 POST /run 이 함께 쓴다). '늦게 닿은 옛 응답' · '지켜보기 시작 뒤에 보냈나' 는 시각이 아니라 이 번호로 가른다.
 *            보낸 차례는 **서버에 닿은 차례가 아니다**(연결이 다르다) — 응답 하나를 받고 나서 보낸 요청만 그 응답보다 서버에 늦게 닿는다(반증 11회차 W11-2).
 *   base     GET /tools/os-security — q(가는 요청 { no, at: 보낸 시각, step }) · sent(마지막으로 보낸 { no, step }) · no · at(반영한 응답의 번호 · 보낸 시각) ·
 *            rcv(그 응답을 받은 때의 ord — 그 뒤 번호의 요청은 그 응답을 받은 뒤에 보냈다 · I13 다) · body(성공 본문) · down(503 보안 서비스 사유 본문) · err(오류 상자) ·
 *            stale(다시 읽기 실패 한 줄) · seen(값을 한 번이라도 받음)
 *   svc      GET /tools/os-security/service — q · sent · no · rcv · at · body(마지막 성공 본문) · failed(마지막 시도 실패) · status(마지막 상태 · 성공 200) · fails(연속 실패 · 성공에 0)
 *   watch    지켜보는 회차 | null — id(회차 id · '*' 는 세우는 중(409 busy runId null) — 이름 없는 202 · runId 칸 없는 409 도 '*' · '?' id 없는 회차. 이름 없는 202 · runId 칸 없는 409 ·
 *            id 없는 회차는 **어느 서버 판도 보내지 않는다**(첫 판부터 202 · 409 busy 에 runId · 실행기 running 에 id — 반증 11회차 L-5) — 닿지 않는 방어 길이다) · since(이 번호부터 '시작 뒤') ·
 *            seed(그 회차를 알려 준 응답 번호) · serial · fails(이 지켜보기 안의 /service 실패 — 폴링 간격. 성공에 0) · bfails(마지막으로 전체 현황을 보낸 뒤의
 *            /service 실패 — 자동 전체 현황 차례 · 이 지켜보기에서 아직 안 보냈거나 /service 가 읽혔으면 null) · hint(409 busy null — 응답 값이 없을 때 '세우는 중') ·
 *            peaks(띠에 보인 회차마다 가장 큰 진행 수와 그 응답 [{ id, done, src, at }] — 이름 있는 회차만 · 최근 PEAK_IDS 개 · 반증 11회차: 한 칸이라
 *            지켜보는 동안 권한 없는 전체 현황이 다른 회차를 보이면 앞 회차의 최고치를 덮어 그 회차로 돌아온 띠가 29 → 0 으로 뒤로 갔다)
 *   ended    끝 처리한 이름 있는 회차 [{ id, fence: 끝낸 때의 ord }](최근 ENDED_MAX 개) — 그 끝 전에 보낸 응답으로는 다시 지켜보지 않는다 · 끝 뒤에 보낸
 *            응답이 그 id 가 돈다고 하면 끝 처리가 틀렸던 것(못 읽음의 전체 현황 · 서버 다시 시작 사이 등)이라 되살린다(I3 · W8-3)
 *   fence    마지막으로 지켜보기를 내린 때의 ord — 그때까지 보낸 응답의 이름 없는 값('*' · '?')은 바로 믿지 않고 새로 읽는다
 *   post     가는 POST /run { no, at, retry: 선택을 싣는가 } — 그 응답의 값이 언제 것인지(W7-1) · 202 · 409 가 아닌 응답(503 · 연결 실패 · 400)에도 내린다(W8 관찰 1)
 *   notice   지금 점검 알림(202 시작 · 409 busy)의 수명 { seq, kind: 'run' | 'busy', id, after: 생긴 때의 ord, serial: 묶인 지켜보기(null 이면 기다림), bindId,
 *            endedAlready, dropped: 오류 상자로 내려 기다리는 중 } — 글은 화면이 만들고(osSecurityState shownMsg) 보일지 · '이미 끝남' 인지는 여기서만 정한다
 *            (W8 — 화면의 noticeEpoch · noticeLive · onWatch 를 걷어 냄 · 규칙 N1 ~ N4) · noticeSeq: 알림 번호(화면 알림의 seq 와 맞춘다)
 *   check    확인 시계로 다시 읽은 수 { n }(CHECK_RETRIES 에서 더 세지 않음 — 그 뒤는 36초 간격) | null — 확인할 것이 없으면(unsettled 거짓) 비운다(I13 · W9-2 · L-2)
 *   pick     '정지 대상도 다시 시도'(10회차 C4) — on(화면의 선택 · 사람의 pick 사건으로만 켜진다) ·
 *            wait(가장 나중에 그 선택을 실은 POST 의 결과 기다림 { no: POST 번호, ref: 그 POST 의 표지 clientRef, until: 기다림의 끝(응답이 결과를 모를 때 정함 — 가는 동안 null),
 *            read: 시한 **뒤에 보낸** 읽기가 닿음(성공 · 실패), seen: 그 가운데 '보이지 않음' 의 근거인 본문을 받음(목록 recentRefs 를 실었거나 · 옛 응답 꼴이면 시한 +
 *            마지막 읽기 시계까지 보낸 것), due: 시한이 지났는데 시한 뒤에 보낸 읽기가 아직 없음(마지막 읽기를 곧바로 — timerPlan 'pick' 0) } | null) ·
 *            refs(이 선택으로 보낸 POST 들의 표지 [{ ref, no, at: 보낸 시각 }] — 서버가 시작하지 않았다고 답했거나 선택을 싣지 않았다고 한 것은 뺀다 · PICK_REFS_TTL_MS 안 ·
 *            사람이 선택을 바꾸거나 풀리면 비운다 · 기억이나 기다림이 있는 동안은 선택을 싣지 않아(P5) 많아야 하나 — PICK_REFS_MAX 는 방어 상한) ·
 *            aged(true 일 때만 있는 칸 — 기억한 표지가 PICK_REFS_TTL_MS 를 넘어 선택을 내렸다(P6 · 화면 글 '하루가 지나 선택을 내렸습니다') · 사람이 다시 고르면 없어진다) ·
 *            agedRefs(aged 일 때만 · 내린 때 기억에 있던 표지 — 그 표지의 회차가 뒤에 보이면 선택을 실었는지 내린 글이 말한다 · 풀 것은 없다 · 싣지 않았다고 보이면 그 표지를 뺀다) ·
 *            agedCarried(true 일 때만 — 내린 표지의 회차가 선택을 실었다고 서버가 보였다: 그 회차가 정지 대상도 시도한다 · 화면 글이 '다시 고르면 한 번 더' 를 말한다 ·
 *            반증 16회차 W16-1: 내린 글 '필요하면 다시 고르세요' 만 남아 같은 정지 대상을 한 번 더 시도하게 이끌었다) ·
 *            lapsed(시한까지 증거가 없어 기다림을 내림 — 'unseen' 시한 뒤에 보낸 읽기의 본문이 그 회차를 보이지 않음 · 'unread' 시한 뒤에 보낸 읽기가 닿았으나 그런 본문이
 *            없음 · 내린 뒤 목록을 실은 성공 응답이 기억한 표지를 보이지 않으면 'unread' → 'unseen' · 화면 글 · 다음 선택 · POST 에서 지움).
 *            반증 12회차 W12-1(사용자 결정 4 · 계약 C8 · 메인 결정 2026-12-13): 11회차 판은 화면이 202 에서만 풀어 응답을 잃으면(서버는 회차를 시작함) 선택이 남아
 *            다음 전체 점검에 또 실렸다 — 서버가 **이 화면이 보낸 표지를 가진** 회차를 보이면 푼다(P1 ~ P4). 시계를 견주지 않는다(보낸 시각 ± 폭은 남의 회차를 내 것으로
 *            볼 수 있었다). 반증 13회차 W13-1: 12회차 판은 기다림의 표지 하나만 대조해, 시한으로 내린 뒤 · 다시 누른 POST 가 기다림을 덮은 뒤(409 busy)에 닿은 증거로
 *            풀지 못했다 — 표지를 기억한다(refs). 알림(notice)처럼 수명을 여기서만 정한다(8회차 교훈: 화면이 수명을 쥐면 속성 시험이 보지 못한다)
 *   unk      결과를 모르는 지금 점검(writeOutcome 'unknown') 알림 { seq(화면 알림의 seq — noticeSeq 를 함께 센다), ref(그 POST 의 표지 — 모든 지금 점검 POST · 13회차 메인 결정 ①),
 *            held(그 POST 가 결과를 모르는 앞 선택 POST 때문에 선택을 싣지 않았나 — post.held · 반증 14회차 W14-3: 확인 글로 바뀌면 그 사실이 사라졌다),
 *            seen: null | { released, carried? }(서버가 그 표지의 회차를 보였다 — 그 사건에 선택을 풀었나 · carried: 그 회차가 선택을 실었다(true 일 때만 —
 *            풀지 않은 사건이어도: 하루가 지나 내린 뒤 · 사람이 바꾼 뒤 — 반증 16회차 W16-1)) } | null — 새 POST 가 지운다(반증 13회차 W13-3: 서버가 그 회차를 보여
 *            선택까지 풀었는데 '시작했는지 모릅니다' 가 남았다 — 글은 화면이 osSecurityState shownMsg 로)
 *   ends     회차 끝 처리 수(화면: 보이는 탭 다시 읽기) · out: 이번 사건이 보낸 요청 [{ path, no }](실행기가 그대로 보낸다)
 *
 * 사건(ev.now — 그 순간의 시각. '보냄' 은 따로 사건이 아니다: 보내기로 정한 그 사건 안에서 번호를 정하고 out 에 싣는다):
 *   open · reload(머리 · 한 줄 · **오류 상자**의 다시 읽기 — 사람의 동작 · 반증 10회차 W10-1) → 전체 현황 + /service · reloadBase(쓰기 성공) → 전체 현황
 *   (오류 상자 중이면 다시 읽기처럼 + /service — 반증 11회차 L-1)
 *   post { full, ref }(화면이 POST /run 을 보냄 — 번호 · 표지(ref — 화면이 crypto 로 POST 마다 만든다 · 모든 POST 에 실음 — 13회차 메인 결정 ①) · 전체 점검이고 선택이
 *   켜져 있고 결과를 모르는 선택 POST 가 없으면 선택을 싣는지 post.retry · 그런 POST 가 있어 싣지 않았으면 post.held(P5) 로 돌려준다 — 화면은 그 값으로 본문 · 글을 만든다) ·
 *   run { status, data, redirected }(그 응답 — osSecurityState runOutcome 이 가른다: 202 · 409 busy(runId | null) · 409 no-targets · 시작하지 않음 · 모름) ·
 *   pick { on }(사람이 '정지 대상도 다시 시도' 를 고르거나 풂 — 기다림 · 기억한 표지를 비운다)
 *   reply { path, no, r }(readJson 결과 — 성공 · 503 · 실패 · 403. 401 은 상태 없는 실패로 닿는다 — isDenied) ·
 *   tick { key }(시계 — timerPlan 의 key 와 같을 때만 · 아니면 늦은 시계로 버린다 · 'pick' 시계는 기다림의 시한 뒤에 보내는 마지막 읽기 한 번)
 *
 * 불변식(osSecurityWatch.test.js — 상태 × 사건 표 시험 + 시드 고정 무작위 사건열 속성 시험이 매 단계 검사 · 가짜 세상은 /run 응답도 늦게 닿는다):
 *   | I1  | 같은 경로 요청은 동시에 하나 — 새로 보내면 가던 것은 대체(실행기가 끊는다) · 덮을 수 있으면 보내지 않는다(시작 뒤에 보낸 전체 현황이 가는 중 · 같은 사건에 함께 보냄) |
 *   | I2  | 가는 번호가 아닌 응답(늦게 닿은 옛 응답 · 대체된 응답)은 상태를 바꾸지 않는다(reduce 가 같은 객체를 돌려준다) |
 *   | I3  | 회차 끝 처리는 지켜보기마다 한 번 · 같은 회차 id 에 두 번 없다 — 끝낸 회차는 그 끝 전에 보낸 응답(늦게 닿은 /run 202 · 409 포함)으로 다시 지켜보지 않는다(ended · W7-1) ·
 *   |     | 이름 없는 값은 끝 처리 뒤에 보낸 응답만 바로 믿는다(fence — 그 전 것이면 새로 읽음) · 끝 뒤에 보낸 응답이 끝낸 회차가 돈다고 하면 되살려 다시 지켜본다(W8-3) ·
 *   |     | 지켜보는 동안 끝낸 회차 기억의 fence 는 모두 그 지켜보기의 since 보다 작다(끝 처리는 지켜보던 회차만 · 새 지켜보기 · 이름 붙이기는 since = ord + 1) —
 *   |     | 그래서 지켜보는 동안의 응답(since 뒤에 보냄)에는 끝낸 회차 확인이 필요 없다(반증 10회차 W10-3 E1 · E2 — 죽은 줄을 지움) ·
 *   |     | fence 이하 번호로 가는 요청은 많아야 한 경로다(fence 를 올리는 사건은 한 경로의 응답이거나 두 경로를 다시 보낸다 — freshRead 의 '>' 가 '>=' 와 같은 까닭) ·
 *   |     | /run 응답은 지켜보는 회차를 바꾸지 않는다(I4 — 반증 11회차 W11-2: 그 응답이 도는 회차를 끝 처리해 같은 회차를 두 번 끝냈다) |
 *   | I4  | 끝은 '시작 뒤에 보낸' 응답만 정한다 — /service 가 살아 있으면 /service 만, 못 읽으면(연속 실패 · 403) 마지막 /service 성공보다 나중에 보낸 전체 현황도
 *   |     | (N1 ② · 1회차 R6 · W7-5). '시작' 은 지켜볼 회차를 안 때 — 새 지켜보기 · '*' 에 이름을 붙일 때(시드 82). 같은 사건에서 전체 현황 뒤에 보낸 /service 도
 *   |     | 그 전체 현황이 심은 지켜보기의 '시작 전' 이다(연결이 달라 서버에 닿는 차례는 보낸 차례와 다를 수 있다 — 띠가 다음 폴링까지 남는 쪽을 고름) ·
 *   |     | /run 응답(POST 가 서버에 닿은 때의 값)은 지켜보지 않을 때만 지켜보기를 심는다 — 지켜보는 중이면 그 회차가 같을 때 알림을 묶고, 다르면 알림을 기다림으로 두고
 *   |     | 그 응답 뒤에 보낸 /service(응답을 받고 보냄 — 서버에도 POST 뒤에 닿는다)가 정한다(N2 — 그 회차를 보이면 바꾸고 아니면 '그 사이 끝났습니다'). 예전에는 보낸 차례로
 *   |     | 견줘 POST 가 이기게 했다(W8-1) — 보낸 차례 ≠ 닿은 차례라 거꾸로 닿은 때 I3 을 어겼다(반증 11회차 W11-2) |
 *   | I5  | 세우는 중(starting)은 끝이 아니다 — '*' 를 이어 지켜본다. 지켜보던 회차가 있으면 그 회차는 끝 · 세우는 회차를 '*' 로(W5-1) |
 *   | I6  | 띠 ⟺ 지켜보기 — 지켜보는 동안 띠가 늘 있고(진행 모름 · 세우는 중 포함) 끝나면 없다. 오류 상자면 둘 다 없다 |
 *   | I7  | 띠의 값은 '시작 뒤' 응답 중 가장 나중에 보낸 것(돌지 않음이라 끝을 정하지 못한 응답은 건너뜀 — W6-1) · 진행 수와 그 시각은 그 수를 준 응답 ·
 *   |     | 같은 회차의 진행 수는 뒤로 가지 않는다(두 응답의 큰 쪽 · 이 지켜보기에서 그 회차에 보인 최고치 peaks — 시드 226 · 반증 11회차 · id 없는 회차는 없음 — W7-4) |
 *   | I8  | /service 를 못 읽어도 지켜보기가 영원히 남지 않는다 — 못 읽음이 된 첫 실패에 전체 현황 · 그 뒤 실패 3번마다(폴링 간격 상한 12초 → 약 36초) ·
 *   |     | 403 이면 전체 현황을 36초마다. 전제: 보낸 요청은 시한(api.js 20초) 안에 응답 · 실패로 돌아온다(실행기가 그 결과를 reply 로 보낸다) |
 *   | I9  | 403 이면 시계로 /service 를 묻지 않는다 — 다시 읽기(머리 · 한 줄 · 오류 상자) · 오류 상자 중의 쓰기 성공 · 지금 점검(사람의 동작)에 한 번씩(W10-1 · 반증 11회차
 *   |     | L-1: 오류 상자가 뜬 순간 가던 저장이 성공해 회복하면 전체 현황만 물어 /service 403 이 남았다). 그 상태는 /service 응답만 바꾼다
 *   |     | (전체 현황이 지켜보기를 심어도 그대로 — W6-2). 401 은 거절로 보지 않는다 — 실제 401 은 상태 없이 닿고, 화면이 남는 401 은 다음 요청이 지금 토큰으로 간다(W10-2) |
 *   | I10 | 지켜보지 않으면 시계가 없다(상시 폴링 없음 — 확인 중(I13)의 다시 읽기 · 그 읽기가 실패하는 동안만 · 선택 기다림의 시한(P4) 뒤에 한 번 읽기만 예외 — 시한 뒤에 보낸
 *   |     | 읽기가 아직 없으면 곧바로) · 오류 상자면 지켜보기 · 시계가 없다 ·
 *   |     | 지켜보는 동안 가는 /service 가 없으면 반드시 시계가 있다(멈춘 채 남지 않음) |
 *   | I11 | 한 상태를 화면 글 세 곳(띠 · 머리 · 지금 점검 설명)이 같은 말로 — osSecurityText runStateText 하나가 만든다(W6-3) · 409 busy null 로 '*' 를 지켜보면 응답 값이
 *   |     | 없어도 띠는 '세우는 중'(hint — W7-3) · 지금 점검 알림의 수명은 아래 N1 ~ N4(notice) |
 *   | I12 | 가장 나중에 보낸 반영 응답이 도는 중(끝내지 않은 회차) · 세우는 중이고 그 응답이 마지막 끝의 증거보다 나중이면 — 오류 상자가 아닌 한 지켜보거나,
 *   |     | 더 나중 요청이 가는 중이거나, 확인 중(I13 — 끝 처리 전에 보낸 이름 없는 값을 새로 읽다 실패)이다(서버는 돌거나 세우는데 띠가 없는 채로 멈추지 않음 — W7-6 나) |
 *   | I13 | 확인 중(unsettled) — 지켜보지 않고 오류 상자가 아닌데 기다리는 알림이 있거나 · 가진 응답 중 가장 나중에 보낸 것이 끝 처리 전에 보낸 이름 없는 값이거나 ·
 *   |     | 가진 두 응답이 어긋나면(가장 나중 것은 안 돎 · 그 앞 것은 끝 처리 뒤에 보냈고 도는 중 — W3-4 로 버린 값) 가는 요청이 있거나 확인 시계가 있다.
 *   |     | 시계로 다시 읽는 간격은 CHECK_RETRIES 번까지 3 · 6 · 12초, 그 뒤는 BASE_EVERY_MS(36초)마다 — 확인할 것이 없어질 때까지(그 뒤에 보낸 응답 하나가 성공하면
 *   |     | 풀린다 · 반증 9회차 W9-2: 새로 읽기가 실패하면 시계가 없어 서버가 돌아도 띠 · 알림이 멈췄다 · 사용자 결정 2026-12-12(반증 11회차 L-2): 예전에는 세 번 뒤
 *   |     | 사람의 동작까지 멈춰, 통신이 돌아와도 띠 · 알림이 멈춘 채 남았다 — 이제 실패하는 동안 36초마다 이어 읽어 스스로 회복한다. 지켜보지 않는 동안의 시계라
 *   |     | 성공하면 없어지고(상시 폴링이 아님) · 화면을 떠나면 실행기가 끊는다 · 늦게 온 이전 응답은 I2 가 버린다) |
 *   | I14 | 오류 상자 동안 닿은 응답은 값만 적고 관측하지 않는다 — 회복하는 순간(오류 상자 뒤에 보낸 전체 현황이 성공) 가진 응답 중 가장 나중에 보낸 것 하나로
 *   |     | 관측한다(오류 상자 동안 닿은 더 새 /service 가 회복한 전체 현황을 '더 옛 값' 으로 가려 띠 · 시계 없이 멈췄다 — W9-3). 그 응답은 늘 오류 상자 뒤에 보낸 것이다 |
 *   | N1  | 내 POST 의 202 가 알린 회차를 지켜보는 동안(오류 상자가 아닌 한) 그 시작 알림이 묶여 있다 — 오류 상자로 내린 알림은 기다렸다가 회복한 응답이 그 회차가
 *   |     | 아직 돈다고 하면 다시 묶이고, 아니면 사라진다(W7-2 · W8-1) |
 *   | N2  | 알림은 지켜보는 회차에 묶였거나(시작 알림은 id 가 같음 · 409 알림은 묶인 때의 id 그대로) 기다림이다 — 기다리는 알림은 그 뒤에 보낸 응답이 정한다:
 *   |     | 그 회차(이름 없으면 그 응답이 도는 중 · 세우는 중이라 보인 지켜보기 — W10-3 L16)를 지켜보면 묶이고 · 돌지 않음이면 사라지거나 '이미 끝남'(W8-2) |
 *   | N3  | 묶인 지켜보기가 끝나거나 다른 회차 · 다른 지켜보기로 바뀌면 알림은 사라진다 — 오류 상자 동안은 보이지 않는다(W7-2 · W7-3) |
 *   | N4  | '그 사이 끝났습니다' 알림은 그 회차가 서버에서도 돌지 않을 때만 — 끝 뒤에 보낸 응답이 돈다고 하면 되살리고 알림도 묶인다(W8-3) · 새 POST 는 앞 알림을 치운다 |
 *   | P1  | 선택(pick.on)은 pick 사건으로만 켜지고, 풀리는 것은 서버가 **이 화면이 그 선택으로 보낸 POST 의 표지(clientRef — 기억한 refs)** 를 가진 회차가 선택을
 *   |     | 실었다고 보였을 때뿐이다 — 그 POST 의 202(본문 clientRef 가 같음 · retryStopped 가 false 가 아님 · 칸이 없으면 202 를 증거로) 또는 응답 하나의 실행 상태
 *   |     | (running · last · 표지를 실은 최근 회차 목록 recentRefs)에 기억한 clientRef · retryStopped:true 인 회차(pickProof). 남의 회차 · 사람이 선택을 바꾸기 전 POST 의
 *   |     | 회차 · 선택이 없는 회차로는 풀지 않는다 — 선택은 남는다(계약 C8 · 같은 표지인데 선택이 없다고 하면 그 표지를 잊고, 기다림이 그 POST 의 것이면 내린다) |
 *   | P2  | 선택을 실은 POST 가 회차를 시작했으면 화면이 그 회차를 보는 응답 하나(202 · 그 회차가 running · last · recentRefs 에 있는 응답)에서 풀린다 — 202 를 잃어도(W12-1) ·
 *   |     | 시한으로 기다림을 내린 뒤에 닿은 응답이어도 · 그 뒤 다시 누른 POST 가 기다림을 덮었어도(409 busy — 지금 도는 회차가 앞 POST 의 것 · W13-1). 기억은 상한 안에서만
 *   |     | (최근 PICK_REFS_MAX 개 · 보낸 지 PICK_REFS_TTL_MS 안 — 넘으면 그 표지의 증거로는 풀지 않고 선택을 내린다 · P6). 서버가 시작하지 않았다고 답하면(409 · 4xx · 사유를
 *   |     | 붙인 503) 그 POST 의 표지를 잊고 기다림을 내리며 선택은 남는다 · 202 의 표지가 다르거나 없으면 기다림만 내린다(표지는 기억 — 선택을 실었는지 모름) · 결과를
 *   |     | 모르면(답 없음 · 5xx · 앞단이 넘긴 응답) 기다림을 두고(시한 until = 그 응답 + PICK_SETTLE_MS) 진행을 한 번 묻는다(사람의 동작 — I9) |
 *   | P3  | 기다림(pick.wait) · 기억(pick.refs)은 선택이 켜져 있을 때만 있다 — 사람이 선택을 바꾸면 둘 다 비운다(그 뒤의 증거로 사람의 새 선택을 풀지 않는다) ·
 *   |     | 이 상태 기계는 POST 를 보내지 않는다(자동으로 다시 보내지 않음 — 화면의 '지금 점검' 클릭만) |
 *   | P5  | 결과를 모르는 선택 POST 가 있는 동안(기다림 · 시간 상한 안의 기억한 표지) 다시 누른 전체 점검은 선택을 싣지 않는다(post.held · 화면은 글로 밝힌다 —
 *   |     | 13회차 메인 결정 ②: 앞 회차가 정지 대상을 이미 시도했을 수 있어 두 번 시도하지 않게). 그래서 기억은 많아야 하나다. 다시 싣는 것은 증거로 정해진 뒤
 *   |     | (풀림 · 시작하지 않음 · 선택 없음) · 사람이 선택을 바꾼 뒤(기억을 비움 — 사람의 새 판단)뿐이다 — **시간이 지나 저절로 다시 싣는 길은 없다**(P6 · 반증 14회차
 *   |     | W14-1: 13회차 판은 기억의 시간 상한이 지나면 다시 실었다 — 화면은 그린 때의 '싣지 않습니다' 를 보인 채, 하루 넘게 둔 뒤 누른 POST 가 실었다). 표지는 모든 POST 에 싣되
 *   |     | 선택을 푸는 증거는 기억한(선택을 실은) 표지 · retryStopped:true 인 회차뿐이다(모름 알림의 '확인함' 과 섞지 않는다) |
 *   | P6  | 기억의 시간 상한(사용자 결정 16회차 '하루 뒤 선택 내림') — 기억한 표지가 보낸 지 PICK_REFS_TTL_MS 를 넘으면 받아들인 사건(begin — 거른 늦은 응답 · 늦은 시계는
 *   |     | 아니다 · I2)의 처음에 선택을 내린다(aged — 기다림 · 기억 · 시한 글도 비움). 사람이 고르는 사건도 그 값에서 정한다(화면은 pickAt 으로 같은 값을 그린다 — 그린 때
 *   |     | 이미 내린 선택을 다시 고르면 켜진다). 그린 때 ≠ 누른 때(화면을 하루 넘게 둠)여도 보냄 사건이 누른 때의 값으로 정하므로, 화면 글이 '싣지 않습니다' · 내림이었던
 *   |     | 선택은 실리지 않는다 — 실리는 것은 화면 글이 '누르는 다음 … 한 번만 시도합니다' 였을 때뿐이다. 내린 표지(agedRefs)의 회차가 뒤에 보이면 내림은 그대로 두고
 *   |     | 그 회차가 선택을 실었는지만 적는다(agedCarried — 반증 16회차 W16-1: 사람이 '필요하면 다시 고르세요' 를 따라 같은 정지 대상을 한 번 더 시도하게 됐다) |
 *   | P4  | 기다림에는 시한이 있다(루트 규칙 '보류에는 반드시 시한') — 시한 **뒤에 보낸** 읽기가 닿은 뒤(성공 · 실패), 그 응답이 서버가 회차를 세우는 중이라 하지 않고
 *   |     | 가는 요청이 없으면 기다림을 내리고 선택은 남긴다(lapsed — '시작하지 않은 것으로 보입니다(확인 못 함)' 는 그 읽기의 본문이 근거일 때(wait.seen) · 아니면
 *   |     | '확인하지 못했습니다'). 시한 전에 보내 시한 뒤에 닿은 응답으로는 내리지 않는다(반증 13회차 W13-2: 읽기가 모두 성공했는데 '읽지 못해' 로 내렸다) — 지켜보는
 *   |     | 중이면 다음 폴링이, 아니면 'pick' 시계가 정한다: 시한에 한 번 읽고(I10 의 둘째 예외), 시한이 지났는데 시한 뒤에 보낸 읽기가 없으면(due) 곧바로 한 번.
 *   |     | 세우는 중이면 지켜보기('*')의 폴링이 정한다(서버가 세우는 단계도 자기 시한이 있다). 오류 상자 동안은 기다린다(시계가 없다 — 사람의 다시 읽기가 정한다) |
 */
import { loadOutcome, runOutcome, isOssecDownBody, isPickRef } from './osSecurityState.js';
import { errorText } from './osSecurityText.js';

/** 진행 폴링 기본 간격 · 실패가 이어질 때 넓히는 상한 배수 · '못 읽음' 으로 볼 연속 실패 수 · 자동 전체 현황 간격(실패 수) — 화면 글에 박지 않는다. */
export const SVC_POLL_MS = 3000;
export const POLL_BACKOFF_MAX = 4;
export const SVC_STALE_FAILS = 2;
export const BASE_EVERY_FAILS = 3;
/** 403 으로 /service 를 묻지 않는 동안 전체 현황을 다시 읽는 간격 — 연속 실패의 자동 다시 읽기 간격(12초 × 3)과 같다. */
export const BASE_EVERY_MS = SVC_POLL_MS * POLL_BACKOFF_MAX * BASE_EVERY_FAILS;
/**
 * 확인 중(I13)에 짧은 간격으로 다시 읽는 수 — 간격은 pollDelay(1 · 2 · 3) = 3 · 6 · 12초. 그 뒤로는 확인할 것이 없어질 때까지 CHECK_SLOW_MS 마다
 * (사용자 결정 2026-12-12 · 반증 11회차 L-2 — 예전에는 여기서 멈췄다). 시도 수는 이 수에서 더 세지 않는다(상태가 커지지 않게).
 */
export const CHECK_RETRIES = 3;
/** 짧은 확인 뒤의 이어 읽기 간격 — 연속 실패의 자동 전체 현황 간격(BASE_EVERY_MS = 12초 × 3)과 같다. 화면 글에 박지 않는다. */
export const CHECK_SLOW_MS = BASE_EVERY_MS;
/** 끝낸 회차 id 를 몇 개까지 기억하나 — 늦게 닿는 응답은 몇 초 안의 것이다(한 화면이 그 사이 끝내는 회차는 많아야 몇 개). 시험이 읽는다(넘친 뒤의 동작). */
export const ENDED_MAX = 32;
/** 한 지켜보기에서 최고 진행 수를 기억하는 회차 수 — 지켜보는 회차 + 권한 없는 전체 현황이 보인 다른 회차(살아 있는 /service 가 곧 정한다 — 많아야 몇 개). */
export const PEAK_IDS = 8;
/**
 * 결과를 모르는 지금 점검(응답을 잃음 · 5xx · 앞단이 넘김)이 회차를 시작했다면 서버 실행 상태(runner)에 보일 때까지의 상한(P4) — 그 응답부터 센다.
 * 근거: POST 는 응답을 잃기 전에 서버에 닿았다(브라우저가 끊은 뒤 닿는 요청은 없다고 본다 — 추정). 서버의 startRun 은 닿은 뒤 설정 읽기(보안 서비스 config 호출 ·
 * 시한 10초)와 회차 시작 기록(run 호출 · 시한 10초 — server/src/ossec/client.js TIMEOUTS)을 기다린 다음 실행 상태에 회차를 싣고, 그동안은 '세우는 중'(starting)을
 * 보인다. 두 시한의 합(20초)에 대상 고르기(동기)의 여유를 얹어 세 배인 60초. 이 뒤에 처음 닿은 응답이 그 회차도 세우는 중도 보이지 않으면 시작하지 않은 것으로 본다.
 * 화면 글에 박지 않는다.
 */
export const PICK_SETTLE_MS = 60_000;
/**
 * 선택으로 보낸 POST 의 표지를 몇 개 · 얼마나 기억하나(P2 · 반증 13회차 W13-1 — 기억에 상한).
 *  · 수: 서버 실행기의 표지 목록 상한(RECENT_REFS_MAX = 8)과 같다 — 그보다 많은 내 표지는 서버 목록에도 다 남지 않는다. 한 화면이 한 선택으로 결과를 모르는 POST 를
 *    여덟 번 넘게 보내야 넘는다(지금 점검은 도는 동안 · 보내는 동안 잠긴다).
 *  · 시간: 그 POST 를 보낸 때부터 24시간 — 서버 회차 상한(server/src/ossec/runner.js RUN_MAX_MS 6시간)의 네 배. 회차가 상한까지 돌고 끝난 뒤에도 그 표지는
 *    마지막 회차(last) · 최근 목록(recentRefs)에 남아 다음 읽기들이 볼 여유가 있다(판단값 — 실측 아님). 넘으면 그 표지의 증거로는 풀지 않고 **선택을 내린다**(P6 ·
 *    사용자 결정 16회차 — 13회차 판은 넘은 표지만 잊어 다음 전체 점검이 선택을 다시 실었다 · 반증 14회차 W14-1).
 * 화면 글에 박지 않는다(내린 글 '하루가 지나 …' 는 이 값이 하루일 때의 말 — osSecurityText PICK_AGED_TEXT · 시험이 둘을 함께 고정한다).
 */
export const PICK_REFS_MAX = 8;
export const PICK_REFS_TTL_MS = 24 * 3_600_000;

/**
 * 권한 거절 — 403 만(도구 게이트). 401 은 여기 오지 않는다: api.js fetchJson 은 401 에 상태 없는 Error 를 던진다(세션 끝 처리 — expireSession).
 * 화면이 남아 그 401 을 받는 것은 그 요청에 실은 토큰이 지금 토큰과 다를 때(세션 연장 · 다른 창에서 다시 로그인)뿐이고, 다음 요청은 지금 토큰으로 간다 —
 * 일시 실패로 다시 묻는 것이 맞다(반증 10회차 W10-2: 상태 401 가지는 운영에서 오지 않는 꼴이었다. 시험 도우미의 401 은 실제 꼴로 바꿨다 — expiredR).
 */
export const isDenied = (status) => status === 403;

export function initWatch() {
  return {
    step: 0, ord: 0, out: [], fence: 0, serial: 0, ends: 0, watch: null, ended: [], post: null, noticeSeq: 0, notice: null, unk: null, check: null, pick: { on: false, wait: null, lapsed: false, refs: [] },
    base: { q: null, sent: null, no: 0, rcv: 0, at: null, body: null, down: null, err: null, stale: null, seen: false },
    svc: { q: null, sent: null, no: 0, rcv: 0, at: null, body: null, failed: false, status: null, fails: 0 },
  };
}

/** 응답 본문의 실행 상태 — { running(객체 | null), id(문자열 — id 없는 회차는 '?'(어느 서버 판도 보내지 않는 꼴 — 방어) | null), starting }. runner 가 없으면 '돌지 않음'. */
export function runnerOf(body) {
  const r = body && typeof body === 'object' ? body.runner : null;
  const run = r && typeof r === 'object' && r.running && typeof r.running === 'object' ? r.running : null;
  return { running: run, id: run ? String(run.id ?? '?') : null, starting: !run && r?.starting === true };
}
/** 202 · 409 busy 의 runId → 지켜볼 id. 없거나 null(서버가 회차를 세우는 중 — runner.js startRun)이면 '*'. */
export const watchIdOf = (runId) => (runId == null || runId === '' ? '*' : String(runId));
/** 이름이 있는 회차인가('*' 세우는 중 · '?' id 없는 회차가 아님) — 끝낸 회차 기억(ended)은 이것만 센다. */
const realId = (id) => id != null && id !== '*' && id !== '?';
/**
 * 끝낸 회차라 이 값을 믿지 않나(I3) — 그 회차를 끝낸 때(그 끝의 fence)까지 보낸 응답 · POST 가 그 회차를 도는 중이라 하면 끝난 회차의 옛 모습이다.
 * 끝 처리 **뒤에** 보낸 응답이 도는 중이라 하면 끝이 틀렸거나(틀린 끝 한 번 — 반증 8회차 W8-3) 서버가 id 를 다시 쓴 것 — 그때는 되살린다(ended 에서 뺌).
 * no: 그 값을 준 요청의 번호(응답 q.no · /run 응답은 POST 번호).
 */
export const isEnded = (s, id, no = 0) => {
  if (!realId(id)) return false;
  const e = s.ended.find((x) => x.id === id);
  return !!e && no <= e.fence;
};
const unEnd = (s, id) => (s.ended.some((x) => x.id === id) ? { ...s, ended: s.ended.filter((x) => x.id !== id) } : s);
/** /service 를 '새로 읽지 못하고 있다' — 연속 실패가 문턱 이상이거나 권한 거절(그때는 전체 현황도 끝을 정한다 — I4). */
export const svcStale = (s) => isDenied(s.svc.status) || s.svc.fails >= SVC_STALE_FAILS;
/** 실패가 이어지면 간격을 넓힌다(상한 배수까지). */
export const pollDelay = (fails) => SVC_POLL_MS * Math.min(POLL_BACKOFF_MAX, 2 ** Math.max(0, (Number.isSafeInteger(fails) ? fails : 0) - 1));
/** 가진 응답(성공 본문 · 503 본문)을 나중에 보낸 차례로 — [가장 나중 것, 그 앞 것] (각각 { path, no, rn } | null). 두 경로의 번호는 겹치지 않는다(보낸 차례 하나). */
function heldPair(s) {
  const bb = s.base.body || s.base.down;
  const svc = s.svc.body && s.svc.no > 0 ? { path: 'svc', no: s.svc.no, rcv: s.svc.rcv, rn: runnerOf(s.svc.body) } : null;
  const base = bb && s.base.no > 0 ? { path: 'base', no: s.base.no, rcv: s.base.rcv, rn: runnerOf(bb) } : null;
  if (!svc || !base) return [svc || base, null];
  return svc.no > base.no ? [svc, base] : [base, svc];
}
const newestHeld = (s) => heldPair(s)[0];
const positive = (rn) => !!rn.running || rn.starting;
/**
 * 확인 중인가(I13) — 지켜보지 않고 오류 상자가 아닌데, 회차가 도는지 이 화면이 아직 정하지 못했다:
 *   (가) 기다리는 알림(지금 점검 응답이 가리킨 회차를 아직 정하지 못함)이 있다
 *   (나) 가진 응답 중 가장 나중에 보낸 것이 마지막 끝 처리 전에 보낸 이름 없는 값(세우는 중 · id 없는 회차 — 끝난 회차의 옛 모습일 수 있어 새로 읽는 값 · I3)이다
 *   (다) 가진 두 응답이 어긋난다 — 가장 나중에 보낸 것은 안 돎인데 그 앞 것(끝 처리 뒤에 보냄)은 도는 중 · 세우는 중이고, 가장 나중 것을 **그 앞 것을 받기 전에**
 *        보냈다(서버에 닿은 차례를 모름). 앞 것이 늦게 닿아 '더 옛 값' 으로 버려진 때(W3-4 — 지켜보기는 심지 않는다)이고, 두 요청이 서버에 닿은 사이에 회차가
 *        시작했거나 끝났다 — 어느 쪽인지 다시 읽어 정한다(반증 10회차 살아남 검사: 서버가 그 회차를 2분 돌아도 띠가 없었다 · 2만 열 중 1열).
 *        앞 것을 받은 뒤에 보낸 응답이 안 돎이면 서버에도 나중에 닿은 값이라 정해진 것이다(반증 11회차 L-2 를 넣으며: 이 조건이 없어 /service 만 실패하는 동안
 *        전체 현황이 거듭 안 돎을 읽어도 확인이 풀리지 않았다 — 이어 읽기가 끝나지 않을 뻔했다).
 * 새로 읽기가 실패해도 이것이 시계를 건다(반증 9회차 W9-2 — 그 전에는 사람의 동작까지 띠 · 알림이 멈췄다).
 */
export function unsettled(s) {
  if (s.watch || s.base.err) return false;
  const nt = s.notice;
  if (nt && nt.serial == null && !nt.endedAlready) return true;
  const [h, o] = heldPair(s);
  if (!h) return false;
  if (h.no <= s.fence && (h.rn.starting || h.rn.id === '?')) return true;
  return !!o && !positive(h.rn) && o.no > s.fence && positive(o.rn) && h.no <= o.rcv;
}
/**
 * 지금 전체 현황을 스스로 다시 읽을 차례인가(I8) — 403 이면 그 응답마다(시계가 /service 를 더 묻지 않으므로 사람의 동작마다 한 번) ·
 * /service 를 못 읽는 중이면 이 지켜보기에서 아직 전체 현황을 보내지 않았거나(못 읽음이 된 첫 실패 — 반증 7회차 관찰: 전체 실패 수와 지켜보기 실패 수가
 * 한 박자 어긋났다) 마지막으로 보낸 뒤 실패가 BASE_EVERY_FAILS 번 쌓였을 때.
 */
export const reloadDue = (s, status) => isDenied(status) || (svcStale(s) && (s.watch.bfails == null || s.watch.bfails >= BASE_EVERY_FAILS));

/** 받아들인 사건의 처음 — 차례를 올리고 보낼 목록을 비우며, 선택에 기억의 시간 상한을 건다(P6 — 거른 늦은 응답 · 늦은 시계는 여기 오지 않는다 · I2). */
const begin = (s, now) => ({ ...withAged(s, now), step: s.step + 1, out: [] });
/** 보낸다 — 번호를 정하고 가는 요청으로 적는다(같은 경로에 가던 것이 있으면 대체 — 실행기가 끊는다 · I1). 지켜보는 동안 보낸 전체 현황은 자동 다시 읽기 차례를 새로 센다. */
function send(s, path, now) {
  const no = s.ord + 1;
  const n = { ...s, ord: no, out: [...s.out, { path, no }], [path]: { ...s[path], q: { no, at: now, step: s.step }, sent: { no, step: s.step } } };
  return path === 'base' && n.watch ? { ...n, watch: { ...n.watch, bfails: 0 } } : n;
}
/**
 * 새로 읽는다 — 이미 가는 요청이 끝을 정한 뒤(fence)에 보낸 것이면 그것이 답한다. 끝난 회차의 옛 모습일 수 있는 이름 없는 값('*' · '?')을 확인할 때 · 확인 시계(I13).
 * 403 이면 /service 는 묻지 않는다(I9 — 사람의 동작만 다시 묻는다) · 전체 현황이 답한다.
 * '>' 와 '>=' 는 같다(변이 M18 생존 — 동등): 여기 닿는 때 fence 이하 번호로 가는 요청은 없다(I3 — fence 이하로 가는 요청은 많아야 한 경로이고,
 * 응답으로 불릴 때는 그 경로가 방금 답했으며, 확인 시계는 가는 요청이 없을 때만 건다).
 */
function freshRead(s, now) {
  let n = s;
  for (const p of ['base', 'svc']) if (!(p === 'svc' && isDenied(n.svc.status)) && !(n[p].q && n[p].q.no > n.fence)) n = send(n, p, now);
  return n;
}
/**
 * 새 지켜보기 — 지금부터 보내는 요청이 '시작 뒤'. seed: 그 회차를 알려 준 요청의 번호(응답 q.no · /run 응답은 POST 번호) — 띠가 '시작 전' 에 보낸 그 응답의
 * 값도 쓰게 한다(rawView inWatch 한 곳). 8회차 W8-1 은 이 번호로 늦게 닿은 /run 응답과 어느 쪽이 더 새 값인지 견줬지만, 보낸 차례 ≠ 서버에 닿은 차례라
 * 같은 회차를 두 번 끝냈다 — 그 견주기는 지웠고 /run 응답은 지켜보는 중이면 지켜보기를 바꾸지 않는다(I3 · I4 · 반증 11회차 W11-2).
 * hint: 응답 값이 없을 때 띠가 말할 상태(409 busy null → 세우는 중). 이름 있는 회차를 지켜보면 끝낸 회차 기억에서 뺀다(되살림 — W8-3).
 */
const startWatch = (s, id, seed = null, hint = null) => ({ ...unEnd(s, id), serial: s.serial + 1, watch: { id, since: s.ord + 1, seed, serial: s.serial + 1, fails: 0, bfails: null, hint, peaks: [] } });
/**
 * '*' 에 이름을 붙인다 — 끝 처리 없이 같은 지켜보기. 이름을 안 때부터 다시 '시작 뒤' 를 센다: 그 전에 보낸 응답(세우는 중 · 돌지 않음)이
 * 이름 붙은 회차를 끝내지 않게(속성 시험 시드 82 — '*' 일 때 받은 세우는 중이 409 busy 로 이름 붙인 r2 를 끝냈다).
 */
const nameWatch = (s, id, seed = null) => ({ ...unEnd(s, id), watch: { ...s.watch, id, since: s.ord + 1, seed, hint: null } });
/** 끝 처리 — 지켜보기를 내리고 끝 처리 수를 올린다 · 이름 있는 회차는 끝낸 회차로 기억한다(그때의 fence 와 함께 · I3). refetch: /service 가 알린 끝이면 전체 현황을 다시 읽는다. */
function endWatch(s, now, refetch) {
  const id = s.watch?.id;
  // 되살릴 때(startWatch · nameWatch) 이미 뺐지만 여기서도 걸러 'id 하나에 기록 하나' 를 이 함수만으로 지킨다(find 가 옛 fence 를 집지 않게)
  const ended = realId(id) ? [...s.ended.filter((x) => x.id !== id), { id, fence: s.ord }].slice(-ENDED_MAX) : s.ended;
  const n = { ...s, watch: null, ends: s.ends + 1, fence: s.ord, ended };
  return refetch ? send(n, 'base', now) : n;
}
/** 지켜보던 회차는 끝 · 다른 회차(또는 세우는 중 '*')를 지켜본다 — 다시 읽는 전체 현황은 새 지켜보기의 '시작 뒤' 다. */
function replaceWatch(s, id, seed, now, refetch) {
  const n = startWatch(endWatch(s, now, false), id, seed);
  return refetch ? send(n, 'base', now) : n;
}

/**
 * 지금 점검 알림(notice)의 수명 — 이 상태 기계만 정한다(반증 8회차: 화면이 알림을 묶던 7회차 판이 W8-1 · W8-2 를 만들었다 — 속성 시험이 볼 수 없었다).
 *   묶임(serial): 그 응답이 가리킨 회차의 지켜보기 — 그 지켜보기가 끝나거나 · 다른 회차로 바뀌거나 · 오류 상자로 내려가면 치운다.
 *     409 busy 알림은 그 지켜보기의 이름이 바뀌어도(세우는 중 '*' 에 이름이 붙어 돌기 시작) 치운다 — '이미 … 중입니다' 가 더는 맞지 않다(W7-3).
 *   기다림(serial null): 아직 그 회차를 지켜보지 않는다(늦게 닿은 이름 없는 응답 · 지켜보는 중에 닿은 다른 회차의 /run 응답 — 지켜보기를 바꾸지 않고 그 뒤에
 *     보낸 /service 가 정한다 · W11-2). 그 회차의 지켜보기가 생기면 묶고,
 *     알림 뒤에 보낸 권한 있는 응답이 그 회차가 없다고 하면 이미 끝난 것으로(세우던 회차의 409 는 치운다).
 *   이미 끝남(endedAlready): 그 회차를 이미 끝 처리했다 — 다음 지금 점검까지 남는다(글 끝에 '그 회차는 그 사이 끝났습니다'). 그 회차가 되살아나면 다시 묶는다(W8-3).
 *   오류 상자로 지켜보기를 내리면 묶인 알림은 기다림(dropped)으로 — 회복한 값이 그 회차를 보이면 다시 묶고, 없으면 치운다(W7-2).
 */
function noticeBind(s, w) { return { ...s, notice: { ...s.notice, serial: w.serial, bindId: w.id, endedAlready: false, dropped: false } }; }
/**
 * 알림 뒤에 보낸(q.no > after) 관측(rn — 이 응답의 실행 상태)이 기다리는 알림을 정리한다(N2) — 그 회차를 지켜보면 묶고, 권한 있는(auth) 관측이 그 회차가
 * 없다고 하면 이미 끝남(세우던 회차의 409 는 치움).
 * 그 회차: 이름 있으면 같은 id 의 지켜보기. 이름 없으면(세우는 중 409 · id 없는 202) **이 응답이 지켜보는 회차를 도는 중(세우는 중 '*')이라 보일 때** 그 지켜보기 —
 *   POST 가 닿은 때 다른 회차는 돌지 않았으니(202 · 세우는 중 409) 알림 뒤에 보낸 응답이 도는 중이라 보인 회차는 그 POST 의 회차이거나 그 뒤 회차다(가를 수 없어
 *   묶는다 — 이미 끝났다고 단정하지 않는다). 예전 규칙('알림 뒤에 시작한 지켜보기' — since > after)은 지켜보기 시작과 알림 사이에 요청을 보냈는지에 따라 갈렸고,
 *   묶지 않으면 그 회차가 서버에서 도는데 '그 사이 끝났습니다' 를 붙였다(반증 10회차 W10-3 변이 L16 생존 — 속성 시험의 이름 없는 202 검사가 찾음).
 */
function noticeSees(s, q, auth, rn) {
  const nt = s.notice;
  if (!nt || nt.serial != null || nt.endedAlready || q.no <= nt.after) return s;
  const w = s.watch;
  const shows = !!w && (rn.running ? rn.id === w.id : rn.starting && w.id === '*');
  if (w && (realId(nt.id) ? w.id === nt.id : shows)) return noticeBind(s, w);
  if (!auth) return s;
  // 그 회차가 없다 — 오류 상자로 내렸던 알림 · 세우던 회차의 409 는 치우고, 그 밖은 이미 끝남(W8-2 · W8-3)
  return nt.dropped || (nt.kind === 'busy' && !realId(nt.id)) ? { ...s, notice: null } : { ...s, notice: { ...nt, endedAlready: true } };
}
/** 사건마다 끝에 — 묶인 지켜보기가 바뀌면 치우고, 이름 있는 회차를 기다리거나 이미 끝남이던 알림은 그 회차를 지켜보게 되면 묶는다. */
function settleNotice(s) {
  const nt = s.notice; const w = s.watch;
  if (!nt) return s;
  if (nt.serial != null) return !w || w.serial !== nt.serial || (nt.kind === 'busy' && w.id !== nt.bindId) ? { ...s, notice: null } : s;
  return w && realId(nt.id) && w.id === nt.id ? noticeBind(s, w) : s;
}

/* ── '정지 대상도 다시 시도' 의 수명(pick — P1 ~ P4 · 반증 12회차 W12-1 · 13회차 W13-1 · W13-2 · 계약 C8) ── */
/** 응답 본문의 실행 상태에서 회차 둘(running · last — 서버 runnerStatus 의 두 칸) 중 객체인 것. */
const runsOf = (body) => {
  const r = body && typeof body === 'object' && body.runner && typeof body.runner === 'object' ? body.runner : null;
  return r ? [r.running, r.last].filter((x) => x && typeof x === 'object') : [];
};
/**
 * 응답의 표지를 실은 최근 회차 목록(runner.recentRefs — 계약 C8 보강 · 서버가 회차를 세우는 때 적음 · 가장 새 것부터 상한 8 · { clientRef, retryStopped, id, started }).
 * 칸이 없거나 배열이 아니면 null(옛 응답 — 예전 규칙: running · last 와 시한 + 마지막 읽기 시계까지 보낸 읽기만 '보이지 않음' 의 근거로 본다 · P4).
 */
const recentRefsOf = (body) => {
  const r = body && typeof body === 'object' && body.runner && typeof body.runner === 'object' ? body.runner : null;
  return r && Array.isArray(r.recentRefs) ? r.recentRefs.filter((x) => x && typeof x === 'object') : null;
};
/**
 * 그 회차(run — id 로 찾는다)에 '정지 대상도 다시 시도' 가 실렸나 — 가진 응답(진행 조회 · 전체 현황 · 503 본문)의 실행 상태(running · last · recentRefs)에서 같은 id 를 찾아
 * 서버 값 retryStopped(계약 C8 — 모든 판본에 실림)를 돌려준다. 실행기 칸에 없으면 그 회차 기록 자신의 칸(run.retryStopped — 계약 C11: 보안 서비스 회차 기록 ·
 * 현황 lastRun 이 싣는다 · 포탈이 다시 시작해 실행기 칸이 비어도 남는다)으로. 둘 다 없거나 참거짓이 아니면 null — 화면은 표지를 붙이지 않는다(사용자 결정 3 ·
 * 반증 13회차: 진행 띠 · 마지막 회차 줄에 그 회차에 선택이 실렸음을 보인다 · 칸이 없는 옛 응답이면 지금처럼).
 */
export function runRetryOf(s, run) {
  const id = run && typeof run === 'object' ? run.id : null;
  if (typeof id !== 'string' || !id) return null;
  for (const b of [s.svc.body, s.base.body || s.base.down]) {
    for (const x of [...runsOf(b), ...(recentRefsOf(b) || [])]) if (x.id === id && typeof x.retryStopped === 'boolean') return x.retryStopped;
  }
  return typeof run.retryStopped === 'boolean' ? run.retryStopped : null;
}
/** 이 응답이 보인, 표지(refSet 의 것)를 가진 회차들(running · last · recentRefs). 표지 꼴이 아닌 값은 넣지 않는다(꼴이 틀린 POST 는 표지 없이 기다린다). */
const shownOf = (refSet, body) => (refSet.size ? [...runsOf(body), ...(recentRefsOf(body) || [])].filter((x) => isPickRef(x.clientRef) && refSet.has(x.clientRef)) : []);
/**
 * 기억의 시간 상한(P6 · 사용자 결정 16회차 '하루 뒤 선택 내림' · 반증 14회차 W14-1) — 선택이 켜져 있고 기억한 표지 가운데 보낸 지 PICK_REFS_TTL_MS 를 넘은 것이
 * 있으면 선택을 내린다(기다림 · 기억 · 시한 글도 비우고 aged — 화면 글 '하루가 지나 선택을 내렸습니다'). 13회차 판은 넘은 표지만 잊어(liveRefs) 다음 전체 점검이 선택을
 * 다시 실었다 — 화면은 그린 때의 '싣지 않습니다' 를 보인 채였고(지켜보지 않으면 다시 그리지 않는다 · I10), 하루 넘게 둔 뒤 누른 POST 가 실었다(계정 잠금 쪽).
 * 이제 시간이 지나 저절로 다시 싣는 길은 없다 — 사람이 다시 고르면 싣는다. 시각을 모르는 사건 · 보낸 시각을 모르는 표지면 그대로. 바뀌지 않으면 같은 객체.
 */
function agedPick(pick, now) {
  if (!pick.on || !Number.isFinite(now) || !pick.refs.some((x) => Number.isFinite(x.at) && now - x.at >= PICK_REFS_TTL_MS)) return pick;
  // 내린 표지는 따로 둔다(agedRefs — 반증 16회차 W16-1: 그 표지의 회차가 뒤에 보이면 선택을 실었는지 내린 글이 말한다 · 선택을 푸는 증거로는 쓰지 않는다)
  const agedRefs = pick.refs.map((x) => x.ref).filter(isPickRef);
  return { on: false, wait: null, lapsed: false, refs: [], aged: true, ...(agedRefs.length ? { agedRefs } : {}) };
}
/**
 * 내린 표지(agedRefs)의 회차를 보였을 때(shown — 그 회차들 { clientRef, retryStopped }) — 그 가운데 선택을 실은 회차가 있으면 agedCarried(내린 글이 그 사실과 '다시 고르면
 * 한 번 더 시도합니다' 를 말한다 · 반증 16회차 W16-1), 싣지 않았다고 하면 그 표지를 뺀다(그 회차는 정지 대상을 시도하지 않았다 — 내린 글은 그대로). 내림 · 체크는
 * 바꾸지 않는다(P6 · 사용자 결정 16회차). 내리지 않았거나 내린 표지가 아니면 같은 객체.
 */
function agedSaw(pick, shown) {
  const refs = pick.aged === true && Array.isArray(pick.agedRefs) ? pick.agedRefs : null;
  const hit = refs ? shown.filter((x) => isPickRef(x.clientRef) && refs.includes(x.clientRef)) : [];
  if (!hit.length) return pick;
  const rest = { ...pick }; delete rest.agedRefs;
  if (hit.some((x) => x.retryStopped === true)) return { ...rest, agedCarried: true };
  const left = refs.filter((ref) => !hit.some((x) => x.clientRef === ref));
  return left.length ? { ...rest, agedRefs: left } : rest;
}
/** 증거가 될 응답 본문 — 성공 본문 · 503(보안 서비스 사유) 전체 현황 본문(포탈 실행기의 상태가 실린다) · 그 밖은 null(withPick · withUnk · withAgedSeen 이 같은 규칙). */
const proofBody = (path, r) => (r.ok ? r.j : path === 'base' && r.s === 503 && isOssecDownBody(r.j) ? r.j : null);
function withAged(s, now) {
  const pick = agedPick(s.pick, now);
  return pick === s.pick ? s : { ...s, pick };
}
/**
 * 이 응답 본문이 선택을 실은 내 회차를 보이나(P1) — running · last · recentRefs 중 하나가 기억한 표지(pick.refs — 없으면 기다림의 표지)를 갖고 retryStopped:true.
 * 표지는 POST 마다 새로 만들어 남의 회차와 섞이지 않는다(시계를 견주지 않는다 — 메인 결정 2026-12-13). recentRefs 는 그 회차가 running · last 에서 밀려난 뒤에도
 * 남아(짧은 회차 둘이 끝난 뒤 — 메인 5a0329bda) 화면이 자기 회차를 찾는다. pick: 상태의 pick(옛 호출 꼴 — 기다림 { ref } 하나 — 도 받는다).
 */
export function pickProof(pick, body) {
  const refs = Array.isArray(pick?.refs) ? pick.refs.map((x) => x.ref) : [pick?.ref, pick?.wait?.ref];
  return shownOf(new Set(refs.filter(isPickRef)), body).some((x) => x.retryStopped === true);
}
/** 선택을 실은 지금 점검의 결과를 아직 모르나 — 기다림에 시한이 정해졌다(그 POST 의 응답이 결과를 모름). 화면 글(retryStoppedText)이 쓴다. */
export const pickPending = (s) => !!s.pick.wait && s.pick.wait.until != null;
/** 선택이 켜져 있고 결과를 모르는 선택 POST 가 있나(기다림 · 기억한 표지) — 그동안 전체 점검은 선택을 싣지 않는다(P5). pick: 시간 상한을 건 값(agedPick). */
const pickHeldOf = (pick) => !!pick.on && (pick.refs.length > 0 || !!pick.wait);
/**
 * 화면이 그릴 선택 — 그 시각(now)에 시간 상한을 건 값(P6 · 받아들인 다음 사건의 처음 begin 이 만들 값과 같다). 체크 칸 · 고른 동안 글 · '하루가 지나 선택을 내렸습니다' 가
 * 이 값을 본다 — 지켜보지 않아 사건 없이 하루가 지나도 그 뒤 그린 화면은 내린 선택을 보이고, 그 칸을 다시 고르면 pick 사건이 같은 값에서 켠다.
 */
export const pickAt = (s, now) => agedPick(s.pick, now);
/** 화면 글(retryStoppedText) — 지금 누르는 전체 점검에 선택이 실리지 않나(P5 · 보냄 사건과 같은 판정). now: 시간 상한(P6 — 넘었으면 선택을 내려 실리지 않음 · held 아님). */
export const pickHeld = (s, now) => pickHeldOf(pickAt(s, now));
/** 풂 — 선택 · 기다림 · 기억을 비운다. 결과를 모르던 지금 점검(unk)이 그 표지의 POST 면 알림을 '확인함 · 풂' 으로(W13-3). */
function released(s, ref) {
  const u = s.unk;
  return { ...s, pick: { on: false, wait: null, lapsed: false, refs: [] }, unk: u && !u.seen && u.ref === ref ? { ...u, seen: { released: true } } : u };
}
/**
 * 응답 하나 뒤의 선택(P1 · P2 · P4).
 *  ① 기억한 표지의 회차가 선택을 실었다고 보이면 푼다 — 시한으로 내린 뒤 · 다시 누른 POST 의 409 뒤에도(W13-1 — 표지를 기억하므로).
 *  ② 기억한 표지의 회차가 선택을 싣지 않았다고 하면(retryStopped 가 true 가 아님 — 202 의 retryStopped:false 와 같은 뜻) 그 표지를 잊는다 · 기다림이 그 POST 의 것이면 내린다.
 *  ③ 내린 뒤('unread') 목록을 실은 성공 본문이 기억한 표지를 하나도 보이지 않으면 'unseen' 으로 — '다시 읽기로 확인' 이 실제로 바뀌게(W13-1 글 몫 · 내린 뒤의
 *     응답은 모두 내린 뒤에 보낸 것이다 — 가는 요청이 없을 때만 내린다).
 *  ④ 기다림의 시한(P4): 시한 **뒤에 보낸** 읽기가 닿았고(read — 성공 · 실패) 그 응답이 세우는 중이라 하지 않고 가는 요청도 없으면 내린다. 시한 전에 보내 시한 뒤에 닿은
 *     응답뿐이면 내리지 않고 다음 읽기를 기다린다(W13-2) — 지켜보는 중이면 폴링이, 아니면 'pick' 시계가(due 면 곧바로 — timerPlan) 시한 뒤의 읽기를 보낸다.
 *     '보이지 않음' 의 근거(seen): 시한 뒤에 보낸 읽기의 본문 — 최근 회차 목록(recentRefs)을 실었으면 그 목록에 표지가 없다는 것이 근거다(목록은 회차가 끝나 밀려나도 남는다).
 *     목록이 없는 옛 응답이면 시한 + 마지막 읽기 한 번의 시계까지 보낸 읽기만 — 그 뒤에 보낸 읽기(오류 상자에서 한참 뒤 회복 등)는 그 사이 회차가 끝나 다른 회차에
 *     밀렸을 수 있다. 503(보안 서비스 사유) 전체 현황 본문에도 포탈 실행기의 상태가 실린다.
 */
function withPick(s, path, r, now, sentAt) {
  // 기억은 이 사건의 처음(begin)에 시간 상한을 걸었다(P6 — 넘었으면 선택 · 기억 · 기다림이 이미 없다)
  const p0 = s.pick; const w = p0.wait; const refs = p0.refs;
  if (!w && !refs.length) return s;
  const body = proofBody(path, r);
  const set = new Set([...refs.map((x) => x.ref), ...(w ? [w.ref] : [])].filter(isPickRef));
  const shown = shownOf(set, body);
  const proof = shown.find((x) => x.retryStopped === true);
  if (proof) return released(s, proof.clientRef);
  const off = new Set(shown.map((x) => x.clientRef));
  const pick = !off.size ? p0 : { ...p0, refs: refs.filter((x) => !off.has(x.ref)) };
  const put = (pk) => (pk === p0 ? s : { ...s, pick: pk });
  if (w && isPickRef(w.ref) && off.has(w.ref)) return put({ ...pick, wait: null });
  if (!w) return put(p0.lapsed === 'unread' && pick.refs.length && recentRefsOf(body) != null ? { ...pick, lapsed: 'unseen' } : pick);
  if (w.until == null) return put(pick);
  const late = Number.isFinite(sentAt) && sentAt >= w.until;
  const read = !!w.read || late;
  const seen = !!w.seen || (late && !!body && (recentRefsOf(body) != null || sentAt <= w.until + PICK_SETTLE_MS));
  const due = !read && Number.isFinite(now) && now >= w.until;
  if (!read || (body && runnerOf(body).starting) || s.base.q || s.svc.q) {
    const same = !!w.read === read && !!w.seen === seen && !!w.due === due;
    return put(same ? pick : { ...pick, wait: { ...w, read, seen, due } });
  }
  return put({ ...pick, wait: null, lapsed: seen ? 'unseen' : 'unread' });
}
/**
 * 결과를 모르는 지금 점검(unk)의 표지를 가진 회차가 보이면 '확인함'(선택 없는 POST · 풀지 않은 사건 — 사람이 선택을 바꾼 뒤 · 하루가 지나 내린 뒤 · 선택을 싣지 않은 회차).
 * 푼 사건은 released 가 적었다. 그 회차가 선택을 실었으면(retryStopped:true — 서버 값) carried 도 적는다(반증 16회차 W16-1: 하루가 지나 내린 뒤 닿은 증거의 알림이
 * '시작한 것을 확인했습니다' 뿐이라 그 회차가 정지 대상도 시도한다는 사실이 빠졌다).
 */
function withUnk(s, path, r) {
  const u = s.unk;
  if (!u || u.seen || !isPickRef(u.ref)) return s;
  const shown = shownOf(new Set([u.ref]), proofBody(path, r));
  if (!shown.length) return s;
  return { ...s, unk: { ...u, seen: { released: false, ...(shown.some((x) => x.retryStopped === true) ? { carried: true } : {}) } } };
}
/** 하루가 지나 내린 표지(agedRefs)의 회차가 이 응답에 보이면 선택을 실었는지 적는다(agedSaw · 반증 16회차 W16-1 — 내림 · 체크는 그대로). */
function withAgedSeen(s, path, r) {
  const p = s.pick;
  if (p.aged !== true || !Array.isArray(p.agedRefs)) return s;
  const pick = agedSaw(p, shownOf(new Set(p.agedRefs), proofBody(path, r)));
  return pick === p ? s : { ...s, pick };
}

/**
 * 응답 하나가 알린 실행 상태를 지켜보기에 반영한다. q: 그 응답의 요청 { no } · rn: runnerOf(본문).
 *   지켜보지 않음: 오류 상자 · 다른 경로에 더 나중에 보낸 응답이 이미 있으면 그대로(W3-4). 이름 있는 도는 회차 → 그 회차(끝 처리 전에 보낸 응답이 끝낸 회차를 보이면 그대로 · I3).
 *     이름 없는 값(세우는 중 '*' · id 없는 회차 '?'): 마지막 끝 처리(fence) 뒤에 보낸 응답이면 지켜보고, 그 전에 보낸 것이면 끝난 회차의 옛 모습일 수 있어 새로 읽는다.
 *   지켜봄: 시작 전에 보낸 응답은 아무것도 바꾸지 않는다. 끝을 정할 권한 — /service 응답이거나, /service 를 못 읽는 중이고 그 전체 현황이
 *     마지막 /service 성공보다 나중에 보낸 것(I4 · 반증 7회차 W7-5: 더 새 /service 가 세우는 중인데 옛 전체 현황의 '안 돎' 으로 끝냈다).
 *     권한 없음: 더 새 전체 현황이면 '*' 에 이름만 붙인다. 권한 있음: 같은 회차 → 그대로 · '*' → 이름 붙임 · 다른 회차 → 앞 회차 끝 + 그 회차 ·
 *     세우는 중 → '*' 면 그대로(I5) · 아니면 앞 회차 끝 + '*' · 돌지 않음 → 끝.
 *   기다리는 알림은 결과를 보고 정리한다(noticeSees).
 */
function observe(s, path, q, rn, now) {
  const w = s.watch;
  const named = realId(rn.id);
  if (!w) {
    if (s.base.err || (path === 'svc' ? s.base.no : s.svc.no) > q.no) return s;
    if (named) return isEnded(s, rn.id, q.no) ? s : noticeSees(startWatch(s, rn.id, q.no), q, true, rn);
    if (rn.starting || rn.id === '?') return q.no > s.fence ? noticeSees(startWatch(s, rn.id === '?' ? '?' : '*', q.no), q, true, rn) : freshRead(s, now);
    return noticeSees(s, q, true, rn);   // 돌지 않음 — 이 응답이 가장 새 값
  }
  if (q.no < w.since) return s;
  // 여기부터 q 는 이 지켜보기가 시작한 뒤에 보낸 응답 — 끝낸 회차 기억의 fence 는 모두 since 보다 작아(I3) 끝낸 회차의 옛 값일 수 없다.
  // 그래서 끝낸 회차 확인(isEnded)을 하지 않는다(반증 10회차 W10-3: 그 두 곳은 죽은 줄이었다 — 속성 시험이 이 전제를 매 단계 검사)
  const refetch = path === 'svc';
  if (path !== 'svc' && !(svcStale(s) && q.no > s.svc.no)) {
    return noticeSees(named && w.id === '*' && q.no > s.svc.no ? nameWatch(s, rn.id, q.no) : s, q, false, rn);
  }
  let n;
  if (rn.id != null) {
    if (w.id === rn.id) n = s;
    else if (w.id === '*') n = nameWatch(s, rn.id, q.no);
    else n = replaceWatch(s, rn.id, q.no, now, refetch);
  } else if (rn.starting) n = w.id === '*' ? s : replaceWatch(s, '*', q.no, now, refetch);
  else n = endWatch(s, now, refetch);
  return noticeSees(n, q, true, rn);
}

function onSvc(s, q, r, now) {
  if (r.ok) {
    let n = { ...s, svc: { ...s.svc, no: q.no, rcv: s.ord, at: q.at, body: r.j, failed: false, status: 200, fails: 0 } };
    // 읽혔다 — 폴링 간격을 되돌리고, 다시 못 읽게 되면 그 첫 실패에서 전체 현황을 읽는다(bfails null)
    if (n.watch) n = { ...n, watch: { ...n.watch, fails: 0, bfails: null } };
    return observe(n, 'svc', q, runnerOf(r.j), now);
  }
  const status = Number.isSafeInteger(r.s) ? r.s : 0;
  let n = { ...s, svc: { ...s.svc, failed: true, status, fails: s.svc.fails + 1 } };
  if (!n.watch) return n;
  n = { ...n, watch: { ...n.watch, fails: n.watch.fails + 1, bfails: n.watch.bfails == null ? null : n.watch.bfails + 1 } };
  // 못 읽는 중이면 이미 받은 '시작 뒤' 전체 현황이 끝을 정한다 — 받을 때는 /service 가 살아 있어 미뤄 둔 '돌지 않음'(띠 ⟺ 지켜보기 · I6).
  // 그 전체 현황이 마지막 /service 성공보다 나중에 보낸 것일 때만(observe — W7-5)
  if (svcStale(n) && n.base.no > 0) n = observe(n, 'base', { no: n.base.no }, runnerOf(n.base.body || n.base.down), now);
  if (!n.watch || !reloadDue(n, status)) return n;
  // 덮음: 시작 뒤에 보낸 전체 현황이 가는 중(W5-2 · W4-4) · 이 /service 와 같은 사건이나 그 뒤에 전체 현황을 보냄(다시 읽기 · 처음 — R9 · W4-4)
  const bq = n.base.q;
  if ((bq && bq.no >= n.watch.since) || (n.base.sent && n.base.sent.step >= q.step)) return n;
  return send(n, 'base', now);
}

function onBase(s, q, r, now) {
  const out = loadOutcome(r, s.base.seen);
  if (out === 'ok' || out === 'down') {
    const n = { ...s, base: { ...s.base, no: q.no, rcv: s.ord, at: q.at, body: out === 'ok' ? r.j : null, down: out === 'down' ? r.j : null, err: null, stale: null, seen: true } };
    if (!s.base.err) return observe(n, 'base', q, runnerOf(r.j), now);   // 503 본문에도 포탈 실행기의 상태가 실린다(routes/api/osSecurity.js)
    // 오류 상자에서 회복(I14) — 상자 동안 닿은 /service 는 값만 적고 관측하지 않았다(지켜보기를 내린 상태). 이 응답이 아니라 가진 응답 중
    // 가장 나중에 보낸 것 하나로 관측한다: 상자 동안의 다시 읽기 · 지금 점검이 보낸 /service 가 이 전체 현황보다 나중이면 그것이 정한다(반증 9회차 W9-3 —
    // 이 전체 현황은 '더 새 /service 가 있다' 로 버려지고 그 /service 는 관측된 적이 없어 띠 · 시계 없이 멈췄다)
    const h = newestHeld(n);
    return observe(n, h.path, { no: h.no }, h.rn, now);
  }
  // 다시 읽기 실패 — 가진 화면을 두고 한 줄로(오류 상자를 보이는 중이면 가장 최근 실패를 상자로 — W3-6)
  if (out === 'stale' && !s.base.err) return { ...s, base: { ...s.base, stale: { text: errorText(r) } } };
  // 오류 상자(처음 읽기 실패 · 403): 화면이 상자뿐이라 지켜보기를 내린다(끝 처리 없음) · 시계도 없다(I10). 회복은 다시 읽은 전체 현황이 심는다(I14).
  // 그 지켜보기에 묶인 알림은 기다림으로 — 회복한 값이 그 회차가 아직 돈다고 하면 다시 묶고, 아니면 치운다(W7-2: 끝난 회차의 시작 알림이 남지 않게 · N1)
  const nt = s.notice;
  const notice = nt && nt.serial != null ? { ...nt, serial: null, bindId: null, after: s.ord, dropped: true } : nt;
  return { ...s, base: { ...s.base, err: r.e || errorText(r) }, watch: null, fence: s.ord, notice };
}

/**
 * POST /run 의 응답(202 · 409) — 그 값은 **POST 가 서버에 닿은 때**의 것이다(post 사건이 보낸 번호를 받아 둔다 · 반증 7회차 W7-1: 늦게 닿은 202 가
 * 이미 끝 처리한 회차를 다시 지켜봐 끝 처리가 두 번 났다). 끝낸 회차면 지켜보지 않는다 · 지켜보지 않으면 그 회차를 지켜본다 · 이름 없는 응답('*')이 그 사이
 * 끝 처리 뒤에 닿으면 새로 읽어 정한다. **지켜보는 중이면 지켜보는 회차를 바꾸지 않는다** — 다른 회차를 보이면 알림을 기다림으로 두고 아래에서 보내는 /service 가
 * 정한다(반증 11회차 W11-2: 지켜보기를 알려 준 응답과 POST 중 어느 쪽이 서버에 먼저 닿았는지는 보낸 차례로 모른다 — 8회차 W8-1 은 보낸 차례로 견줘
 * POST 가 이기게 했고, 먼저 보냈지만 늦게 닿은 /service 의 도는 회차를 끝 처리해 같은 회차를 두 번 끝냈다). 알림(notice)도 여기서 세운다 —
 * 그 응답의 회차를 지켜보면 묶고, 아니면 기다리거나 이미 끝남.
 * 결과는 osSecurityState runOutcome(writeOutcome 한 벌 — 반증 12회차 W12-2)이 가른다: 시작(202) · 시작하지 않음(409 · 4xx · 사유를 붙인 503) · 모름(답 없음 · 5xx ·
 * 앞단이 넘긴 응답 · 알아볼 수 없는 2xx). 모르면 진행을 한 번 묻는다 — 서버가 회차를 시작했으면 지켜보고, 선택을 실었으면 그 회차를 보고 푼다(W12-1 · P2).
 * '정지 대상도 다시 시도' 를 실은 POST 의 응답이면 선택의 기다림도 여기서 정한다(202 → 풂 · 시작하지 않음 → 기다림을 내림 · 모름 → 기다림을 둠).
 */
function onRun(s0, ev, now) {
  const o = runOutcome(ev);
  // 가는 POST 가 없을 때의 결과 모름 · 시작하지 않음 — 화면은 늘 post 를 먼저 보낸다(닿지 않는 방어 길 · 같은 객체)
  if (o !== 'ok' && !(o === 'refused' && ev.status === 409) && !s0.post) return s0;
  const s = withAged(s0, now);   // 시간 상한(P6 — begin 과 같은 값 · 아래 기다림 · 기억 판정이 그 값을 본다)
  const waited = !!s.pick.wait && !!s.post && s.pick.wait.no === s.post.no;   // 이 응답이 선택을 실은 POST 의 것
  // 서버가 시작하지 않았다고 답한 POST 의 표지는 잊는다(그 표지의 회차는 없다 — P2) · 앞 POST 의 표지는 둔다(W13-1 — 409 busy 의 도는 회차가 앞 POST 의 것일 수 있다)
  const forget = (pk) => (s.post && pk.refs.some((x) => x.no === s.post.no) ? { ...pk, refs: pk.refs.filter((x) => x.no !== s.post.no) } : pk);
  if (o !== 'ok' && !(o === 'refused' && ev.status === 409)) {
    // 가는 POST 가 끝났다(반증 8회차 관찰 1 · 새 사건이라 out 을 비운다). 시작하지 않음이면 요청 없음 · 선택은 남고 기다림만 내린다(표지도 잊음) ·
    // 결과를 모르면 기다림의 시한을 이 응답부터 정한다(P4) · 모름 알림(unk)을 세운다 — 그 POST 의 표지를 가진 회차가 보이면 '확인함'(W13-3)
    const pick = o === 'refused' ? forget(waited ? { ...s.pick, wait: null } : s.pick) : !waited ? s.pick : { ...s.pick, wait: { ...s.pick.wait, until: (Number.isFinite(now) ? now : 0) + PICK_SETTLE_MS } };
    const n = { ...begin(s, now), post: null, pick };
    if (o !== 'unknown') return n;
    // 모든 POST 의 표지(13회차 ①) — 그 표지의 회차가 보이면 '확인함'(선택을 푸는 증거와는 따로) · held: 그 POST 가 선택을 싣지 않은 까닭(P5 — 확인 글에도 남긴다 · W14-3)
    const unk = { seq: n.noticeSeq + 1, ref: s.post.ref, held: s.post.held === true, seen: null };
    return send({ ...n, noticeSeq: unk.seq, unk }, 'svc', now);
  }
  const d = ev.data && typeof ev.data === 'object' ? ev.data : {};
  let n = begin(s, now);
  const postNo = n.post ? n.post.no : n.ord + 1;   // post 사건이 없었으면 지금 보낸 것으로(화면은 늘 post 를 먼저 보낸다 — 닿지 않는 방어 길)
  const postAt = n.post ? n.post.at : now;
  // 선택을 실은 POST — 202 의 표지가 그 POST 의 것이면 그 선택을 실은 회차가 시작됐다(retryStopped 칸이 없는 응답도 · false 면 실리지 않은 것 — 표지를 잊는다) ·
  // 표지가 다르거나 없으면 그 회차가 선택을 실었는지 모른다 — 선택 · 표지는 남긴다(P1 · 그 표지의 회차가 뒤에 보이면 푼다) · 409 면 시작하지 않았다(표지를 잊는다)
  if (ev.status === 409) n = { ...n, pick: forget(waited ? { ...n.pick, wait: null } : n.pick) };
  else if (waited) {
    const same = isPickRef(n.pick.wait.ref) && d.clientRef === n.pick.wait.ref;
    if (same && d.retryStopped !== false) n = released(n, d.clientRef);
    else n = { ...n, pick: same ? forget({ ...n.pick, wait: null }) : { ...n.pick, wait: null } };
  } else if (ev.status === 202) {
    // POST 가 가는 동안 하루가 지나 내린 선택 — 그 POST 의 202 가 그 표지면 선택을 실었는지 적는다(retryStopped 칸이 없는 202 도 실음 — 위 풂과 같은 규칙 · W16-1)
    const pick = agedSaw(n.pick, [{ clientRef: d.clientRef, retryStopped: d.retryStopped !== false }]);
    if (pick !== n.pick) n = { ...n, pick };
  }
  n = { ...n, post: null };
  const busy = ev.status === 409 && d.error === 'busy';
  if (!busy && ev.status !== 202) return send(n, 'svc', now);   // 409 no-targets — 지켜보기 · 알림 없음, 진행만 한 번(K32)
  const id = watchIdOf(d.runId);
  const notice = { seq: n.noticeSeq + 1, kind: busy ? 'busy' : 'run', id, after: n.ord, serial: null, bindId: null, endedAlready: false };
  n = { ...n, noticeSeq: notice.seq, notice };
  let fresh = false;
  if (n.base.err) { /* 오류 상자 — 지켜보기는 회복한 전체 현황이 심는다 · 알림은 기다림 */ }
  else if (isEnded(n, id, postNo)) n = { ...n, notice: { ...notice, endedAlready: true } };
  else {
    const starting = busy && Object.prototype.hasOwnProperty.call(d, 'runId') && d.runId === null;
    const hint = starting ? { at: postAt } : null;
    const w = n.watch;
    if (!w) {
      if (realId(id)) n = startWatch(n, id, postNo);
      else if (postNo > n.fence) n = startWatch(n, '*', postNo, hint);
      else fresh = true;
    } else if (id === '*' && w.id === '*' && hint) n = { ...n, watch: { ...w, hint } };
    // 지켜보는 중이면 여기서 지켜보기를 바꾸지 않는다(W11-2) — 다른 회차('*' 에 이름을 붙이는 것도)는 아래 /service 가 정한다: 그 회차를 보이면 바꾸고(이름 붙임 ·
    // 앞 회차 끝) 알림을 묶고, 다른 회차 · 안 돎이면 알림은 '그 사이 끝났습니다'(N2 · N4 — 한 번에 한 회차만 돌고, 그 /service 는 이 응답을 받은 뒤에 보내 서버에도 늦게 닿는다)
    const nw = n.watch;
    if (nw && (nw.id === id || (id === '*' && nw.id === '*'))) n = noticeBind(n, nw);
  }
  // 202 · 409 busy 도 진행을 한 번 묻는다 · 403 이었어도 사람의 동작이면 한 번(I9)
  n = send(n, 'svc', now);
  return fresh && !(n.base.q && n.base.q.no > n.fence) ? send(n, 'base', now) : n;
}

/**
 * 다음 시계 — null(시계 없음) | { path, delay, key }. key 가 바뀔 때만 실행기가 다시 건다(같은 key 면 걸린 시계를 그대로 둔다).
 * path 'check' 는 확인 시계(I13) — 지켜보지 않는 동안의 유일한 시계로, 가는 요청이 없을 때만 새로 읽는다(base · svc): CHECK_RETRIES 번까지 3 · 6 · 12초,
 * 그 뒤는 확인할 것이 없어질 때까지 CHECK_SLOW_MS 마다(L-2). key 에 보낸 차례(ord)가 들어 있어 시도마다 새 시계다.
 */
export function timerPlan(s) {
  const w = s.watch;
  if (s.base.err) return null;
  if (!w) {
    const tries = s.check ? s.check.n : 0;
    if (s.base.q || s.svc.q) return null;
    if (unsettled(s)) return { path: 'check', delay: tries < CHECK_RETRIES ? pollDelay(tries + 1) : CHECK_SLOW_MS, key: `c${tries}.${s.ord}` };
    // 선택의 기다림(P4) — 지켜보지 않아 응답이 오지 않으면 시한에 한 번 읽는다(그 응답이 정한다). 이 기다림마다 시계 하나(key) — 다른 시계 · 요청 뒤에 다시 걸리면
    // 그만큼 늦게 울릴 뿐이다(결과를 모른 응답 뒤에 처음 걸리므로 늘 시한 뒤에 울린다). 시한이 지났는데 시한 뒤에 보낸 읽기가 없으면(due — 시한 전에 보낸 응답이
    // 시한 뒤에 닿음) 곧바로(W13-2 — 그 응답으로는 내리지 않는다)
    if (!pickPending(s)) return null;
    const due = s.pick.wait.due === true;
    return { path: 'pick', delay: due ? 0 : PICK_SETTLE_MS, key: `p${s.pick.wait.no}${due ? 'd' : ''}` };
  }
  if (isDenied(s.svc.status)) return s.base.q ? null : { path: 'base', delay: BASE_EVERY_MS, key: `b${w.serial}.${s.base.sent ? s.base.sent.no : 0}` };
  if (s.svc.q) return null;   // 앞 응답이 온 뒤에 다음을 건다(겹친 조회 없음 — W4-7)
  return { path: 'svc', delay: pollDelay(w.fails), key: `s${w.serial}.${s.svc.sent ? s.svc.sent.no : 0}` };
}

function transition(s, ev, now) {
  switch (ev?.type) {
    case 'open': case 'reload': return send(send(begin(s, now), 'base', now), 'svc', now);   // 전체 현황 먼저(같은 사건 — /service 가 더 나중에 보낸 것)
    // 쓰기 성공 — 전체 현황만. 오류 상자 중이면 사람의 동작으로 회복하는 것이라 다시 읽기처럼 두 경로(I9 · 반증 11회차 L-1: 오류 상자가 뜬 순간 가던 저장이 성공해
    // 회복하면 /service 403 이 남아 권한이 돌아왔는데도 '권한이 없어 더 묻지 않습니다' 와 36초 전체 현황만 남았다)
    case 'reloadBase': return s.base.err ? send(send(begin(s, now), 'base', now), 'svc', now) : send(begin(s, now), 'base', now);
    // POST /run 을 보냄 — 번호만(화면이 보낸다) · 앞 지금 점검의 알림은 치운다(화면도 같은 때 알림을 비운다). 전체 점검(full)이고 선택이 켜져 있으면 이 POST 가
    // 선택과 표지를 싣는다(post.retry · post.ref — 화면은 그 값으로 본문을 만든다 · runBody) · 기다림을 이 POST 로 새로 세운다(P1 — 표지 · 시한은 응답이 정함)
    case 'post': {
      // 누른 때의 시각으로 시간 상한을 건다(begin — P6 · 반증 14회차 W14-1: 그린 때의 글이 '싣지 않습니다' 였는데 하루 넘게 둔 뒤 누른 POST 가 실었다. 이제 넘었으면 선택을
      // 내려 싣지 않는다 — 화면 글이 싣는다고 했을 때만 싣는다)
      const n = begin(s, now); const no = n.ord + 1; const p0 = n.pick;
      // 표지는 모든 지금 점검 POST 에(메인 결정 · 13회차 ① — 선택 없는 전체 · 대상 하나 다시 점검의 결과 모름도 그 표지의 회차로 확인) · 선택은 전체 점검이고 켜져 있고
      // 결과를 모르는 선택 POST 가 없을 때만 싣는다(held — 13회차 ② · P5: 앞 회차가 정지 대상을 이미 시도했을 수 있어 계정 잠금 쪽으로 보수적으로)
      const ref = isPickRef(ev.ref) ? ev.ref : null;
      const held = ev.full === true && pickHeldOf(p0);
      const retry = ev.full === true && p0.on && !held;
      // 선택을 실으면 그 표지를 기억한다(P2 · W13-1 — held 때문에 기억은 많아야 하나 · PICK_REFS_MAX 는 방어 상한) · 시한 글을 지운다. 앞 지금 점검의 알림(notice · unk)도 치운다
      const pick = retry ? { ...p0, wait: { no, ref, until: null }, lapsed: false, refs: ref ? [...p0.refs, { ref, no, at: now }].slice(-PICK_REFS_MAX) : p0.refs } : p0;
      return { ...n, ord: no, post: { no, at: now, retry, ref, held }, notice: null, unk: null, pick };
    }
    // 사람이 선택을 바꿈 — 기다림 · 시한 표지 · 기억한 표지 · 내린 글은 비운다(그 뒤의 증거로 사람의 새 선택을 풀지 않는다 · P3). 같은 값이면 아무것도 바꾸지 않는다(체크
    // 칸은 늘 뒤집어 보낸다 — 켜는 때는 꺼져 있었으니 기다림 · 기억이 없다 · P3 '기다림 · 기억 ⇒ 켜짐' 을 속성 시험이 매 단계 검사). '같은 값' 은 시간 상한을 건 값으로 본다
    // (P6 — 화면은 pickAt 으로 그 값을 그린다: 하루가 지나 내린 선택을 다시 고르면 상태 기계가 아직 내리지 않았어도 켠다 · 내린 글이 보이는 동안 끄면 그 글을 지운다)
    case 'pick': { const on = ev.on === true; const a = agedPick(s.pick, now); return a.on === on && !a.aged ? s : { ...begin(s, now), pick: { on, wait: null, lapsed: false, refs: [] } }; }
    case 'reply': {
      const path = ev.path === 'svc' || ev.path === 'base' ? ev.path : null;
      const q = path ? s[path].q : null;
      if (!q || ev.no !== q.no) return s;   // I2
      const n = begin(s, now); n[path] = { ...n[path], q: null };
      const r = ev.r && typeof ev.r === 'object' ? ev.r : {};
      return withAgedSeen(withUnk(withPick(withPeak(path === 'svc' ? onSvc(n, q, r, now) : onBase(n, q, r, now)), path, r, now, q.at), path, r), path, r);
    }
    case 'run': return onRun(s, ev, now);
    case 'tick': {
      const p = timerPlan(s);
      if (!p || p.key !== ev.key) return s;
      // 확인 시계(I13) — 새로 읽고 시도 수를 센다(CHECK_RETRIES 에서 멈춤 — 그 뒤 간격은 CHECK_SLOW_MS)
      if (p.path === 'check') return freshRead({ ...begin(s, now), check: { n: Math.min(CHECK_RETRIES, (s.check ? s.check.n : 0) + 1) } }, now);
      // 선택의 시한(P4) — 시한 뒤에 마지막으로 한 번 두 경로를 읽는다(둘 다 실행 상태를 싣는다 — 한 경로가 실패해도 다른 경로가 증거를 줄 수 있게 · 403 이면
      // /service 는 묻지 않는다 — I9). 기다림은 둘 다 닿은 뒤에 정한다(withPick — 가는 요청이 있으면 기다림)
      if (p.path === 'pick') { const n = send(begin(s, now), 'base', now); return isDenied(s.svc.status) ? n : send(n, 'svc', now); }
      return send(begin(s, now), p.path, now);
    }
    default: return s;
  }
}
/** 사건마다 끝에 — 확인할 것이 없어지면(지켜봄 · 오류 상자 · 정해짐) 확인 시도 수를 비운다(다음 확인은 처음부터 · I13). */
const settleCheck = (s) => (s.check && !unsettled(s) ? { ...s, check: null } : s);
export function reduce(s, ev) {
  const n = transition(s, ev, Number.isFinite(ev?.now) ? ev.now : null);
  return n === s ? s : settleCheck(settleNotice(n));
}

/**
 * 띠에 그릴 진행 상태 — null(지켜보지 않음 · 오류 상자) | { kind, … }(I6 · I7).
 *   kind 'run'      { id, run(진행 수는 같은 회차의 큰 쪽 · 이 지켜보기에서 보인 최고치 아래로 가지 않음), src: 'svc' | 'base'(그 수를 준 응답), at(그 응답을 보낸 시각) }
 *   kind 'starting' { id, src: 'svc' | 'base' | 'run'(409 busy null — 지금 점검 응답), at } — 회차를 세우는 중
 *   kind 'unknown'  { id } — 시작 뒤 응답이 아직 없거나 그 값이 끝을 정하지 못한 '돌지 않음' 뿐(진행 수를 지어내지 않는다)
 *   공통 stale(/service 못 읽는 중 — 연속 실패 · 403) · failing(이 지켜보기에서 /service 실패가 있음 · 403) · denied(403 이고 지금 묻는 /service 가 없음).
 */
export function runView(s) {
  const v = rawView(s);
  // 이 지켜보기에서 그 회차에 보인 가장 큰 진행 수(그 값을 준 응답 · 시각과 함께) — 끝을 정하지 못한 더 새 응답이 띠를 옛 값으로 되돌리지 않게(속성 시험 시드 226: 109 → 46) ·
  // 회차마다 따로(반증 11회차 — 다른 회차를 보인 응답이 앞 회차의 최고치를 덮었다)
  const p = v?.kind === 'run' ? peakOf(s.watch, v.id) : null;
  if (p && Number.isSafeInteger(v.run.done) && p.done > v.run.done) return { ...v, run: { ...v.run, done: p.done }, src: p.src, at: p.at };
  return v;
}
const peakOf = (w, id) => (w && Array.isArray(w.peaks) ? w.peaks.find((x) => x.id === id) || null : null);
/** 응답을 반영한 뒤 띠의 진행 수가 그 회차의 최고치를 넘으면 적어 둔다(runView 가 쓴다). id 없는 회차('?')는 적지 않는다 — 다음 회차와 가를 수 없다(W7-4). */
function withPeak(s) {
  const w = s.watch; const v = w ? rawView(s) : null;
  if (v?.kind !== 'run' || !realId(v.id) || !Number.isSafeInteger(v.run.done)) return s;
  const p = peakOf(w, v.id);
  if (p && p.done >= v.run.done) return s;
  const peaks = [...(w.peaks || []).filter((x) => x.id !== v.id), { id: v.id, done: v.run.done, src: v.src, at: v.at }].slice(-PEAK_IDS);
  return { ...s, watch: { ...w, peaks } };
}
function rawView(s) {
  const w = s.watch;
  if (!w || s.base.err) return null;
  // denied(띠의 '권한이 없어 더 묻지 않습니다')는 지금 묻고 있지 않을 때만 — 사람의 다시 읽기(머리 · 오류 상자)가 보낸 /service 가 가는 동안 그 말은 틀리다
  // (반증 10회차 W10-1 을 고치며: 오류 상자에서 회복한 첫 화면이 그 /service 가 닿을 때까지 '더 묻지 않습니다' 를 보였다). 못 읽음(stale)은 그대로
  const stale = svcStale(s); const denied = isDenied(s.svc.status) && !s.svc.q; const failing = isDenied(s.svc.status) || w.fails > 0;
  const inWatch = (no) => no > 0 && (no >= w.since || no === w.seed);
  const bb = s.base.body || s.base.down;
  const bodies = [
    s.svc.body ? { src: 'svc', no: s.svc.no, at: s.svc.at, rn: runnerOf(s.svc.body) } : null,
    bb ? { src: 'base', no: s.base.no, at: s.base.at, rn: runnerOf(bb) } : null,
  ].filter(Boolean);
  const cands = bodies.filter((c) => inWatch(c.no)).sort((a, b) => b.no - a.no);
  for (const c of cands) {
    if (c.rn.running) {
      // 같은 회차(id 가 있을 때)면 진행 수는 큰 쪽 — 46 → 52 → 51 처럼 뒤로 가지 않게(N1 ③). 같으면 /service.
      let best = c;
      const dn = (x) => (Number.isSafeInteger(x.rn.running.done) ? x.rn.running.done : null);
      if (c.rn.running.id != null) {
        for (const o of bodies) {
          if (o === c || !o.rn.running || o.rn.running.id !== c.rn.running.id || dn(o) == null) continue;
          if (dn(best) == null || dn(o) > dn(best) || (dn(o) === dn(best) && o.src === 'svc')) best = o;
        }
      }
      return { kind: 'run', id: c.rn.id, run: best === c ? c.rn.running : { ...c.rn.running, done: best.rn.running.done }, src: best.src, at: best.at, stale, failing, denied };
    }
    if (c.rn.starting) return { kind: 'starting', id: w.id, src: c.src, at: c.at, stale, failing, denied };
  }
  // 응답 값이 없거나 끝을 정하지 못한 '돌지 않음' 뿐 — 409 busy null 로 안 '세우는 중' 이면 그 말로(띠 · 머리 · 알림이 같은 상태 — W7-3)
  if (w.id === '*' && w.hint) return { kind: 'starting', id: '*', src: 'run', at: w.hint.at, stale, failing, denied };
  return { kind: 'unknown', id: w.id, failing, stale, denied };
}
