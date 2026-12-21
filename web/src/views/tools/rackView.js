/**
 * 랙 실장도 화면의 순수 계산(설계 docs/design/rack-elevation · 도구 키 rack).
 * 겹침 · 범위 판정의 **진실은 서버**(server/src/rack/layout.js)다 — 여기 placementIssue 는 끌어 놓는 동안 초록/빨강 미리 보기용이고,
 * 놓으면 서버가 다시 검사한다. 두 판정은 rackView.test.js 가 같은 입력으로 대조한다(판정 복제 규약).
 */

import { busy503Body, persistent503Body } from '../../components/serviceDownText.js';

/**
 * 전산실 엑셀 내려받기 — 원장이 바뀌는 중(503 `ledgerBusy` — 일시)이면 조회처럼 두 번 더 보낸다(17회차 K17-1 — 재현: 조회는 웹이 다시 보내는데 엑셀은
 *   첫 503 이 곧 실패였다 · 16회차 수용 문장 '웹이 다시 보낸다' 가 엑셀에는 거짓이었다). 그 밖의 실패(지속 503 · 내보내기 동시 1건 · 4xx)는 다시 보내지 않는다.
 * @param {(path:string, name:string) => Promise<any>} download  `api.js downloadFile`
 * @param {{ waitMs:(attempt:number)=>number, sleep?:(ms:number)=>Promise<void>, tries?:number }} o  waitMs = `api.js retryWaitMs`(조회와 같은 간격)
 */
export async function xlsxRetrying(download, path, name, { waitMs, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 3 }) {
  for (let i = 0; ; i += 1) {
    try { return await download(path, name); } catch (e) {
      if (i + 1 >= tries || !(Number(e?.status) === 503 && busy503Body(e?.body))) throw e;
      await sleep(waitMs(i));
    }
  }
}

/**
 * 전산실 조회 요청표 — 순번과 앞 요청 끊기를 한 곳에(18회차 T18-2 — 재현: 화면이 컨트롤러를 ref 에 넣는 줄을 빼 끊기가 통째로 사라져도 소스 글자 시험은 통과했다).
 *   `begin()` 은 앞 요청을 끊고 새 순번 · 신호를 준다 · `latest(t)` 는 늦은 응답 버리기(점검 C1) · `aborted(t)` 는 끊긴 요청(실패로 그리지 않는다) · `cancel()` 은 언마운트.
 *   서버는 끊긴 요청을 다시 읽지 않는다(17회차 K17-1 — 웹이 실제로 끊어야 효과가 있다).
 * @param {() => (AbortController|null)} [make]  컨트롤러 만들기(시험이 바꿀 수 있다 — 구형 브라우저는 null: 끊지 못해도 순번 버리기는 그대로)
 */
export function roomRequests(make = () => (typeof AbortController === 'function' ? new AbortController() : null)) {
  let seq = 0; let ctl = null;
  return {
    begin() { ctl?.abort(); ctl = make(); seq += 1; return { my: seq, signal: ctl?.signal }; },
    latest(t) { return !!t && t.my === seq; },
    aborted(t) { return !!t?.signal?.aborted; },
    cancel() { ctl?.abort(); ctl = null; },
  };
}

/**
 * 판 상세 요청 하나(27회차 R27L-1) — 판을 바꿔 누르거나 고른 판을 풀면 앞 요청을 끊고, 늦은 · 끊긴 응답은 버린다.
 *   서버는 판 상세 계산을 한 번에 하나씩 줄 세우고 받을 사람이 떠난 계산은 시작하지 않는다 — 웹이 끊지 않으면 잇달아 누른 판이 모두 계산된 뒤에야 마지막 판이 돌았다.
 * @param {ReturnType<typeof roomRequests>} rq  요청표(끊기 · 순번 — 창마다 하나)
 * @param {number|null} vid  고른 판(null 이면 진행 중 요청만 끊는다)
 * @param {{ load:(signal:AbortSignal|undefined)=>Promise<any>, onData:(d:any)=>void, onErr:(e:any)=>void }} io  load = 요청 하나(이름을 fetch 로 두지 말 것 — views 의 직접 fetch 호출 훑기 WEB2613-10)
 */
export function versionDetailLoad(rq, vid, { load, onData, onErr }) {
  if (vid == null) { rq.cancel(); return Promise.resolve(); }
  const t = rq.begin();
  const mine = () => rq.latest(t) && !rq.aborted(t);
  return Promise.resolve().then(() => load(t.signal)).then((d) => { if (mine()) onData(d); }, (e) => { if (mine()) onErr(e); });
}

/**
 * 판 목록 창의 상세 읽기 한 번 — 창의 effect 를 통째로 여기서(28회차 R28W-2 — 재현: effect 안의 배선(받으면 상세 · 못 받으면 오류 글 · 다시 읽을 때 앞 오류 지우기)을
 *   지워도 글자 시험은 통과했다 → 행동을 시험이 직접 본다). 다시 읽을 때 앞 상세 · 오류 · 되돌리기 확인을 지우고, 받으면 상세 · 못 받으면 오류 글(끊긴 · 늦은 응답은 버린다).
 * @param {{ load:(signal:AbortSignal|undefined)=>Promise<any>, setDetail:(d:any)=>void, setDetailErr:(t:string)=>void, setConfirm:(b:boolean)=>void }} io
 */
export function versionDetailRefresh(rq, vid, { load, setDetail, setDetailErr, setConfirm }) {
  setDetail(null); setDetailErr(''); setConfirm(false);
  return versionDetailLoad(rq, vid, {
    load,
    onData: setDetail,
    onErr: (e) => setDetailErr(failReasonText(e, '판을 읽지 못했습니다.')),
  });
}

/**
 * 엑셀 내보내기 대상(28회차 R28W-1 — 재현: 내보내기는 서버 워커 시한이 5분이라 그 사이 다른 전산실 · 법인으로 옮기면, 실패 글이 대상 이름 없이 지금 화면에 떠
 *   지금 보는 전산실이 실패한 것처럼 읽혔고 다른 전산실의 단추도 '내보내는 중…' 이었다). 누른 때의 '데이터센터 › 전산실' 을 잡아 둔다.
 */
export function xlsxTarget(view) {
  const room = view?.room;
  if (!room?.id) return null;
  const name = [view?.site?.name, room.name].map((x) => String(x || '').trim()).filter(Boolean).join(' › ');
  return { roomId: room.id, name: name || '전산실' };
}
/** 엑셀 단추 글자 — 내보내는 대상이 지금 보는 전산실이 아니면 그렇게 밝힌다(서버 동시 1건이라 잠금은 그대로). */
export function xlsxButtonText(target, roomId) {
  if (!target) return '엑셀 내보내기';
  return target.roomId === roomId ? '내보내는 중…' : '다른 전산실 내보내는 중…';
}
/**
 * 엑셀 실패 알림 — 대상 이름을 앞에(지금 화면이 다른 전산실이어도 어느 것이 실패했는지 읽힌다).
 * 29회차 R29M-1(28회차가 만든 것): '…엑셀 내보내기 실패 — 내려받지 못했습니다 (HTTP 500) — …' 처럼 실패를 두 번 말했다 — 내려받기 실패 글(downloadFailText)은
 *   늘 '내려받지 못했습니다' 로 시작하므로 그 앞에 대상을 붙여 한 문장으로 읽게 한다(‘서울 › 전산실 A’ 엑셀을 내려받지 못했습니다 …). 그 꼴이 아니면 예전 머리.
 */
export function xlsxFailNotice(target, text) {
  const what = target?.name ? `‘${target.name}’ 엑셀` : '전산실 엑셀';
  const t = String(text ?? '');
  return t.startsWith('내려받지 못했습니다') ? `${what}을 ${t}` : `${what} 내보내기 실패 — ${t}`;
}
/**
 * 엑셀을 다시 누르면 **그 전산실의** 앞 실패 알림을 걷는다(순수 — 42회차 R42W-1: 1차 11-20 부터 · 실패 뒤 다시 눌러 파일을 받아도
 *   '파일은 저장하지 않았습니다' 가 그대로 남았다 — 쓰기(`run`)는 성공하면 알림을 바꾸지만 엑셀은 실패 때만 알렸다).
 *   실패 알림에는 그 대상(`xlsxRoom`)을 달아 둔다 — 쓰기 결과 · 다른 전산실 엑셀의 실패 알림은 그대로 둔다(내보내기는 한 번에 하나라 누를 때 걷으면 성공 뒤에도 남지 않는다).
 */
export function noteAfterXlsxStart(note, job) {
  return note && job && note.xlsxRoom && note.xlsxRoom === job.roomId ? null : note;
}

/**
 * 판 목록 창의 '되돌리기' 한 번 — 창의 restore 몸통을 통째로 여기서(29회차 R29W-1 — 재현: 충돌 뒤 고른 판의 미리 보기를 다시 읽는 줄(점검 C14)을 지워도
 *   시험이 모두 통과했고, Chromium 에서는 목록에 새 판이 보이는데 미리 보기는 낡은 채로 다시 확인을 누를 수 있었다). 창은 setter 만 넘기고 시험은 창과 같은 순서의 모형으로 본다.
 *   성공: 부모 알림(부모가 본문을 다시 읽는다) → 목록 다시 읽기 → 고른 판 풀기. 실패: 사유 글 + 부모 알림(되돌리는 중 창을 닫았어도 보이게 — 2회차 반증 B-4).
 *   62회차 R62W-2(W 재현 · Chromium — 61회차 저장 잠금이 드러냄): 성공 갈래만 목록 다시 읽기 **뒤에** 부모에 알려, 판 목록 GET 이 붙잡히면 부모의 전산실 다시 읽기가
 *   나가지 않은 채 저장 잠금(`roomRevDoubt` ③ — 복원 성공 `done` > 화면 `readAt`)이 약 61초 '다시 불러오는 중' 이었다(전산실 GET 0건). 본문을 바꿨을 수 있는 갈래는
 *   모두 부모 알림을 목록 다시 읽기 앞에 둔다(충돌 · 결과 모름 갈래의 `onFailed` 와 같은 순서 — 잠금의 끝은 화면 자료가 정하고, 그 자료를 부르는 길이 다른 읽기를 기다리지 않게).
 *   충돌(versionConflict): 목록 다시 읽기 → 확인 끄기 → 고른 판의 미리 보기 다시 읽기 → 목록을 받았으면 그렇게 밝힌다(restoreConflictText).
 *   던짐 — 판정은 `writeThrowOutcome` 하나(59회차 R59W-1 — 전산실 쓰기 · 쓰기 추적표와 같은 것):
 *     서버 거절(4xx · 쓰기 전에 멈췄다고 코드로 밝힌 503 — `postJson` 은 409 밖 실패 상태를 던진다): 사유 글 + 부모 알림(결과 모름 표시 없음) · 되돌린 것이 없으니 다시 읽지 않는다.
 *     결과 모름(500 · 502 · 504 · 끊김 · 시한): 결과 모름 사유 글(`restoreUnknownText`) + 부모 알림(**결과 모름** 표시 — 부모가 본문을 다시 읽는다) → 목록 다시 읽기 → 확인 끄기 → 미리 보기 다시 읽기
 *     (58회차 R58W-1 — 서버가 이미 되돌렸을 수 있다. 57회차부터 되돌린 창은 자기 신호로 다시 읽지 않으므로 서버 상태가 바뀌었을 수 있는 갈래(성공 · 충돌 · 던짐)는 몸통이 읽는다 ·
 *     서버가 거절한 갈래는 되돌린 것이 없다. 확인 단계를 열어 두면 옛 미리 보기로 다시 눌러 자기 되돌리기를 '그 사이 바뀌어' 409 로 알렸다 — 충돌 갈래와 같이 닫고 다시 읽는다 · Chromium 메인 판독).
 * @returns {Promise<'ok'|'failed'|'conflict'|'error'>}
 */
export async function versionRestoreRun({ corpId, versionId, latestId, types }, io) {
  const { post, reload, setBusy, setMsg, setConfirm, refreshDetail, clearPick, onRestored, onFailed } = io;
  setBusy(true); setMsg('');
  try {
    // 51회차 R51L-1: 미리 보기를 계산한 종류 상태의 표지(판 상세 restoreTypes)도 보낸다 — 글자일 때만(서버는 받은 것만 대조한다).
    const body = { op: 'version.restore', corpId, versionId, expectLatestId: latestId };
    if (typeof types === 'string') body.expectTypes = types;
    const r = await post(body);
    if (r?.ok === false) {
      const why = r.reason || '되돌리지 못했습니다.';
      setMsg(why);
      onFailed?.(why, corpId);
      if (r.code !== 'versionConflict') return 'failed';
      const fresh = await reload();
      setConfirm(false);
      refreshDetail();
      if (fresh) setMsg(restoreConflictText(r.why));
      return 'conflict';
    }
    onRestored(`판 #${r.restoredFrom} 상태로 되돌렸습니다(되돌린 결과는 새 판 #${r.latestId} — 다시 되돌릴 수 있습니다).`, corpId,   // 62회차 R62W-2 — 목록 다시 읽기 앞에서
      { removedIds: r.removedIds, revivedIds: r.revivedIds });   // 65회차 R65W-1 — 없앤 · 되살린 데이터센터 · 전산실(부모가 숨김을 맞춘다)
    await reload();
    clearPick();
    return 'ok';
  } catch (e) {
    const why = failReasonText(e, '되돌리지 못했습니다.');
    // 59회차 R59W-1(W 재현 · 58회차 고침 ⑥이 만듦): `postJson` 은 409 밖 실패 상태를 모두 던진다 — 서버가 받아 거절한 것(403 · 404 · 400 · 설정을 못 읽은 503)까지 '결과 모름' 으로 적었다.
    //   판정은 `writeThrowOutcome` 하나(전산실 쓰기 `run` · 쓰기 추적표와 같은 것) — 거절이면 57회차까지처럼 사유만 · 되돌린 것이 없으니 다시 읽지 않는다.
    if (writeThrowOutcome(e) === 'rejected') { setMsg(why); onFailed?.(why, corpId); return 'error'; }
    setMsg(restoreUnknownText(why)); onFailed?.(why, corpId, true);
    try { await reload(); } catch { /* 읽기 실패는 읽는 쪽(versionsListLoad)이 띠로 알린다 */ }
    setConfirm(false);
    refreshDetail();
    return 'error';
  } finally { setBusy(false); }
}
/**
 * 되돌리기 요청이 던졌을 때(결과 모름) 창 안 사유 글 — 58회차 R58W-1: 사유('게이트웨이 오류' · 'HTTP 504')만 적으면 실패로 읽혔다(서버는 이미 되돌렸을 수 있다).
 *   목록 · 미리 보기는 몸통이 다시 읽으므로 거기서 확인하게 한다(다시 읽었다고 단정하지 않는다 — 읽기 실패는 띠가 따로 알린다).
 */
export function restoreUnknownText(why) {
  return `${why} — 되돌렸는지 확인하지 못했습니다(서버는 되돌렸을 수 있습니다). 판 목록 맨 위 판과 미리 보기에서 확인하세요.`;
}
/**
 * 원장 쓰기 요청이 **던진** 오류의 결과(59회차 구조 재설계 — R59W-1 · 2 · 3). 랙 화면의 쓰기 셋(전산실 쓰기 `run` · 판 되돌리기 · 쓰기 추적표)이 이 하나로 가른다.
 *   58회차는 되돌리기 한 길에만 '던지면 결과 모름' 을 넣어 서버가 분명히 거절한 것까지 그렇게 적었고(R59W-1), 전산실 쓰기는 던지면 실패로 단정해 다시 읽지 않았고(R59W-3),
 *   추적표는 던진 쓰기를 '값을 바꾸지 않음' 으로 세어 다시 읽는 동안 고치기 창이 열렸다(R59W-2 — 47회차부터).
 *   - 'rejected' — 서버(또는 앞단)가 요청을 받아 처리 전에 거절했다: 4xx(408 빼고 — 앞단 시한은 서버가 받았는지 모른다) · **쓰기 전에 멈췄다고 코드로 밝힌** 503
 *     (`persistent503Body` — 설정 · 등록부 · 재료를 못 읽음 · `busy503Body` — 원장이 바뀌는 중 · `rackDbUnavailable` — 원장을 열지 못함). 원장은 그대로다.
 *   - 'unknown' — 결과 모름: 상태가 없는 던짐(끊김 · 시한 · 세션 만료) · 408 · 500(처리 중 오류 — 어디서 멈췄는지 모른다) · 502 · 504 · 그 밖의 503
 *     (`maskPartial` — 일부는 지웠다 · 코드 없는 503 · 앞단의 503). 서버가 썼을 수 있다 — 사유가 있다고 거절로 세지 않는다(사유는 '일부만 했다' 일 수 있다).
 *   409 는 `postJson` 이 던지지 않고 본문(`ok:false`)으로 돌려준다(충돌 · 같은 판 — 서버가 거절).
 * @returns {'rejected'|'unknown'}
 */
export function writeThrowOutcome(e) {
  const s = Number(e?.status) || 0;
  if (s >= 400 && s < 500 && s !== 408) return 'rejected';
  const b = e?.body;
  if (s === 503 && (persistent503Body(b) || busy503Body(b) || (b && typeof b === 'object' && b.code === 'rackDbUnavailable'))) return 'rejected';
  return 'unknown';
}
/**
 * 실패 오류의 사람이 읽을 사유(59회차 R59M-1 — 메인 재현 · 그 전부터). 상태가 있는 오류(`postJson` · `fetchJson` 이 던진 HttpError)는 그 메시지가 사유다 —
 *   '못 읽음' 503 은 본문 reason 이 영문 코드(`settingsUnreadable` 등 — 엣지 계약)이고 한국어 조치는 detail 이라 api.js `httpFail` 이 detail 을 메시지로 싣는다.
 *   본문 reason 그대로인 `serverReason` 을 먼저 고르면 랙 화면 네 곳(판 되돌리기 · 전산실 쓰기 · 판 상세 · 낡은 화면 띠)에 영문 코드가 사유로 보였다.
 *   그 밖의 HttpError 는 메시지 = 본문 reason 이라 예전과 같다. 상태가 없는 오류는 예전 순서(`serverReason` → 메시지 → 기본 글).
 */
export function failReasonText(e, fallback = '') {
  const http = Number(e?.status) > 0 && typeof e?.message === 'string' && e.message.trim() ? e.message : '';
  return String(http || e?.serverReason || e?.message || fallback);
}
/** 전산실 쓰기(`run`)가 결과 모름으로 끝났을 때의 사유 글(59회차 R59W-3) — 사유만 적으면 실패로 읽혀, 다시 저장한 자기 변경이 '다른 사람이 먼저 바꿨습니다' 로 떴다. 화면은 다시 불러온다. */
export function writeUnknownText(why) {
  return `${why} — 저장됐는지 확인하지 못했습니다(서버는 저장했을 수 있습니다). 화면을 다시 불러오니 반영됐는지 확인하세요.`;
}
/**
 * 되돌리기 충돌 뒤 문구 — 목록을 다시 받았을 때만(못 받았으면 서버 사유 '…다시 불러온 뒤 고르세요' 가 그대로 남는다).
 * 29회차 R29M-2(그 전부터): 서버 사유 뒤에 붙여 '…판 목록을 다시 불러온 뒤 고르세요. 판 목록을 다시 불러왔습니다.' 로 같은 말을 되풀이했다.
 */
export function restoreConflictText(why) {
  // 51회차 R51L-1: 랙 종류 지우기(전 법인 공용 — 판을 만들지 않는다)로 미리 보기가 달라진 충돌은 그 까닭을 적는다.
  if (why === 'types') return '그 사이 랙 종류가 지워져 되돌리면 바뀌는 것이 달라져 되돌리지 않았습니다 — 판 목록을 다시 불러왔습니다. 바뀐 미리 보기를 확인한 뒤 다시 누르세요.';
  return '그 사이 이 법인의 랙 실장도가 바뀌어 되돌리지 않았습니다 — 판 목록을 다시 불러왔습니다. 바뀐 미리 보기를 확인한 뒤 다시 누르세요.';
}

/** 데이터센터가 없는 법인 안내(28회차 — 화면 확인 중 발견: '폴란드 법인 에 등록된…' 처럼 조사 앞에 띄어쓰기가 있었고 이름이 없으면 ' 에 등록된…' 이었다). */
export function emptyCorpText(name) {
  const n = String(name || '').trim();
  return n ? `‘${n}’에 등록된 데이터센터가 없습니다.` : '이 법인에 등록된 데이터센터가 없습니다.';
}

/**
 * 판 목록 단추를 눌렀을 때 할 일(27회차 R27W-2 — 재현: 판 상세 읽기가 실패하면 오류 글은 '잠시 뒤 다시 시도하세요' 인데, 같은 판을 다시 누르면
 *   같은 값으로 고르기라 React 가 상태 갱신을 건너뛰어 요청이 나가지 않았다 — 다른 판을 눌렀다 돌아와야 읽혔다).
 * @returns {'select'|'retry'|'none'}  다른 판 = 고르기 · 이미 고른 판이 읽기 실패 상태 = 다시 읽기 · 이미 고른 판(읽는 중 · 읽음) = 그대로
 */
export function versionPickAction(vid, selVid, failed, busy = false) {
  // 30회차 R30W-1(그 전부터 — Chromium 재현): 되돌리기 응답을 기다리는 동안 다른 판을 고르면 앞 판의 실패 사유 · '되돌리는 중…' 이 새로 고른 판에 붙었다 —
  //   되돌리는 동안에는 판을 바꾸지 않는다(창의 목록 단추도 잠근다 — 이 판정은 그 잠금이 빠져도 같은 일을 하게 하는 두 번째 막음).
  if (busy) return 'none';
  if (vid !== selVid) return 'select';
  return failed ? 'retry' : 'none';
}

/**
 * 첫 마운트 때 한 번만 초점을 준다(30회차 R30W-2 — 그 전부터 · A/B 재현: 판 목록 첫 단추의 autoFocus 가 충돌 뒤 목록을 다시 받아 맨 위에
 *   새 판(새 key)이 생길 때마다 다시 초점을 잡아 목록이 맨 위로 튀고 고른 판이 목록 밖으로 나갔다 · 키보드 Enter 가 최신 판을 골랐다).
 * @param {{ current: boolean }} done  이미 주었는가(창의 useRef)
 * @param {{ focus?: Function } | null} el
 * @returns {boolean} 이번에 주었는가
 */
export function focusOnce(done, el) {
  if (done.current || !el) return false;
  done.current = true;
  el.focus?.();
  return true;
}

/**
 * 되돌리기 확인 단계의 초점(30회차 — R30W-2 와 같은 갈래 · 그 전부터 · 메인 Chromium 확인 중 발견): 누른 단추('이 판으로 되돌리기' · '취소')가 바뀌는 순간 사라져
 *   초점이 창 밖 문서로 빠졌다(키보드 사용자는 처음부터 다시 Tab). 확인 단계를 열면 '취소'(되돌리기는 원장 전체를 바꾸므로 안전한 쪽) · 취소로 닫으면 '이 판으로 되돌리기'.
 *   판을 바꾸거나(상세 다시 읽기가 확인을 끈다) 충돌로 꺼질 때는 옮기지 않는다 — 그때 초점은 누른 판 단추 · 사유 글에 있다.
 * @param {boolean} confirm  지금 확인 단계인가
 * @param {{ current: boolean }} back  '취소' 로 닫았는가(창의 useRef — 한 번 쓰면 내린다)
 * @returns {'cancel'|'restore'|null}
 */
export function confirmFocusStep(confirm, back) {
  if (confirm) { back.current = false; return 'cancel'; }
  if (back.current) { back.current = false; return 'restore'; }
  return null;
}

/**
 * 랙 종류 창의 단추 글 — 48회차 R48W-1(재현 · 11-26 부터): 창은 '이 창이 보낸 저장이 가는 중'(saving)만 알아, 지우기가 가는 동안 '추가' 단추가 '추가 중…' 이었다
 * (같은 이름이 이름 칸에 남아 있으면 지우는 중에 다시 추가하는 것처럼 보였다). 창이 누른 단추(`acting` — { kind: 'add' } · { kind: 'remove', id })를 기억해 그 단추만 '…중' 으로.
 */
export function typeButtonText(kind, { busy = false, acting = null, id = null } = {}) {
  // 49회차 R49W-1 · R49W-2: '누른 단추' 는 동작 하나(요청 + 목록 다시 읽기)가 끝날 때까지 — 그동안 창의 단추는 모두 잠긴다(`typesLocked`).
  //   48회차 판은 저장이 가는 동안(saving)만 '…중' 으로 보고 다시 읽는 동안 단추를 풀어 둘째 동작이 겹쳤다(앞 동작의 끝이 뒤 동작의 표식을 지웠다).
  const mine = !!acting && acting.kind === kind && (kind !== 'remove' || acting.id === id);
  if (kind === 'add') return mine ? '추가 중…' : (busy || acting) ? '앞 저장을 기다리는 중…' : '추가';
  return mine ? '지우는 중…' : '지우기';
}
/**
 * 랙 종류 창의 단추 잠금 — 49회차 R49W-2(재현 · 11-20 부터): 저장이 끝난 뒤 목록을 다시 읽는 동안 단추가 풀리고 이름 칸이 남아, 연타가 둘째 추가(409 '같은 이름…' 이
 * 성공 알림을 덮음) · 지운 줄의 다시 누르기가 됐다. 이 창의 동작이 가는 동안(`acting` — 요청 + 다시 읽기)과 다른 저장이 가는 동안(`busy`) 잠근다.
 */
export const typesLocked = (busy, acting) => !!busy || !!acting;
/** 동작이 끝나면 **그 동작의** 표식만 지운다(49회차 R49W-1 — 앞 동작의 끝이 뒤 동작의 '…중' 을 지웠다 · 잠금이 겹침을 막아도 표식 주인을 확인한다). */
export const clearActing = (a) => (cur) => (cur === a ? null : cur);
/** 추가가 성공했을 때 이름 칸 — 보낸 이름 그대로일 때만 비운다(49회차 R49W-2 — 가는 동안 고쳐 적은 이름을 지우지 않는다). */
export const nameAfterAdd = (sent) => (cur) => (cur === sent ? '' : cur);

/**
 * 랙 종류 동작이 가는 중인가 — **부모가 센다**(창이 아니라). 50회차 R50W-1(재현 · 11-20 부터 — 49회차 고침이 같은 창만 덮음): 누른 표식(`acting`)은 창 안 상태라
 * 동작 중 창을 닫았다 다시 열면 비어 있고, 부모의 저장 표시(busy)는 요청이 끝나면 풀려 목록 다시 읽기 동안 새 창의 단추가 풀렸다(같은 이름 다시 추가 → 409 · 지운 줄 다시 지우기 → 404).
 * 세는 값(늘리고 줄이기)이라 겹친 동작의 끝이 다른 동작을 풀지 않는다(49회차 R49W-1 과 같은 함정). fn 은 그 자리에서(동기) 부르고, 던지거나 거절돼도 줄인다.
 * @param {(f:(n:number)=>number)=>void} setPending  useState 세터(함수 갱신)
 */
export const pendingRun = (setPending) => (fn) => { setPending((n) => n + 1); return new Promise((res) => { res(fn()); }).finally(() => setPending((n) => n - 1)); };

/**
 * 가장 새 읽기만 반영하는 읽기 묶음(목록 `GET /tools/rack`). `load()` 는 늦게 온(뒤에 시작한 읽기에 밀린) 응답을 버리고 **가장 새 읽기의 결과를 기다려** 돌려준다.
 * 51회차 R51W-2(재현 · R50W-1 덜 고침): 밀린 읽기가 곧바로 null 로 끝나, 랙 종류 동작의 잠금(`pendingRun` — '동작 뒤 목록 다시 읽기가 끝남' 에서 풀린다)이
 * 그 쓰기를 담은 목록이 오기 전에 풀렸다(동작 중 '새로 고침' · 판 되돌리기의 목록 읽기가 겹치면 지운 줄이 남은 채 '지우기' 가 열려 404).
 * 52회차 R52W-3(W 관찰 → 메인 확정 · 51회차 전부터): 밀린 읽기가 **성공**하고 가장 새 읽기가 **실패**하면 받은 목록을 버려, 동작이 끝난 뒤에도 지운 줄이 남았다(누르면 404).
 *   이제 가장 새 읽기가 실패하면 그때까지 받은 것 가운데 화면보다 새 목록(`spare`)을 먼저 그리고 실패를 알린다 — 실패한 뒤에 도착한 밀린 성공도 그린다(실패 표시는 남긴다:
 *   그 목록은 실패한 읽기보다 먼저 시작한 읽기라 그 사이의 변경이 빠졌을 수 있다). 화면보다 낡은 응답은 그리지 않는다(`shown` — 그린 읽기의 번호).
 * 결과: 성공이면 그 목록 · 실패면 null(가장 새 읽기가 실패했을 때만 `fail` — 밀린 읽기의 실패는 그리지 않는다).
 * @param {() => Promise<any>} fetcher  @param {{ ok: (v:any) => void, fail: (e:any) => void }} on
 */
export function latestLoader(fetcher, on) {
  let seq = 0; let last = null; let shown = 0; let spare = null; let failed = null;
  const show = (my, v) => { shown = my; spare = null; on.ok(v, my); };   // 53회차: 그린 읽기의 번호도 넘긴다(랙 종류 동작의 잠금이 '내 쓰기 뒤 읽기를 그렸는가' 를 본다)
  function load() {
    const my = ++seq;   // 앞 읽기의 실패 기억(`failed`)은 번호가 달라 다시 쓰이지 않는다(`failed.seq === seq` — 실패는 가장 새 읽기일 때만 적는다)
    const p = (async () => {
      try {
        const v = await fetcher();
        if (my === seq) { show(my, v); return v; }
        // 밀렸다 — 뒤에 시작한 읽기(그보다 더 뒤가 있으면 그것)를 기다린다. 화면보다 새 목록이면 남겨 두거나(가장 새 읽기가 가는 중) 그린다(이미 실패).
        if (my > shown) {
          if (failed && failed.seq === seq) { show(my, v); on.fail(failed.e); } else if (!spare || my > spare.my) spare = { my, v };
        }
        return last;
      } catch (e) {
        if (my !== seq) return last;
        failed = { seq: my, e };
        if (spare && spare.my > shown) show(spare.my, spare.v);
        on.fail(e); return null;
      }
    })();
    last = p;
    return p;
  }
  /** 마지막으로 시작한 읽기의 번호(53회차 — `load()` 바로 뒤에 부르면 그 읽기의 번호). */
  load.seq = () => seq;
  return load;
}

/**
 * 랙 종류 동작 뒤 화면 목록이 그 쓰기를 **아직 담지 않았는가**(53회차 R53W-1 — W 재현 · 11-20 부터): 동작 뒤 다시 읽기(`need` — 그 읽기의 번호)가 실패하면
 * `latestLoader` 는 그 전에 시작한 읽기의 목록(쓰기 전일 수 있다)을 그리고 실패만 알린다 — 창은 지운 종류를 '지우기' 가 열린 채 보였다(다시 누르면 404 · 같은 이름 추가는 409) ·
 * 실패 띠와 알림은 창의 흐린 덮개 아래였다. 잠금은 `need` 이상 번호의 읽기를 그릴 때까지(`shown` — 그린 읽기의 번호) — 창은 그동안 실패 띠와 '다시 시도' 를 보인다.
 * @param {number} need  쓰기 뒤 다시 읽기의 번호(0 = 기다리는 것 없음)  @param {number} shown  화면이 그린 읽기의 번호
 */
export const typesListStale = (need, shown) => need > 0 && shown < need;
/**
 * 랙 종류 동작 뒤 다시 읽기(53회차 R53W-1) — 읽기를 시작하고 그 번호를 기억했다가, 끝났을 때 화면이 그 번호 이상을 그리지 못했으면 `hold` 로 잠근다(`typesListStale` 의 `need`).
 * 밀려난 읽기는 `latestLoader` 가 가장 새 읽기를 기다리게 하므로 기다린 뒤 판정한다. 컴포넌트는 배선만(`RackTool.jsx` — `loadTree` · 그린 번호 · `setTypesNeed`).
 * @param {Function} load  `latestLoader` 가 만든 읽기(`load.seq()` 를 가진다)  @param {() => number} shown  화면이 그린 읽기의 번호  @param {Function} hold  잠글 번호를 받는 세터(함수 갱신)
 */
export const typesReloadHold = (load, shown, hold) => async () => {
  const p = load(); const need = load.seq();
  await p;
  if (shown() < need) hold((n) => Math.max(n, need));
};

/**
 * 랙 종류 창의 동작 하나 — 누른 단추를 기억하고(`acting`) 동작(요청 + 목록 다시 읽기 — 부모의 onAdd · onRemove 가 다시 읽기까지 기다린다)이 끝나면 **그 동작의** 표식만 지운다.
 *   49회차 R49W-1 · R49W-2: 창 안에 있던 몸통을 여기로 옮겨 겹친 동작 · 이름 칸 비우기를 시험이 행동으로 본다(컴포넌트는 단위 시험이 닿지 않는다).
 *   fn 은 누른 그 자리에서(동기) 부르고, 던지거나 거절돼도 표식을 지운다.
 * @param {{ setActing:(f:Function|any)=>void, setName:(f:Function)=>void }} io  useState 세터(함수 갱신)
 */
export function typesActions({ setActing, setName }) {
  const act = (a, fn) => { setActing(a); return new Promise((res) => { res(fn()); }).finally(() => setActing(clearActing(a))); };
  return {
    act,
    add: (sent, call) => act({ kind: 'add' }, () => call(sent)).then((ok) => { if (ok) setName(nameAfterAdd(sent)); return ok; }),
  };
}

/**
 * 누르는 동안 잠그는 단추의 속성(31회차 R31W-1 — 그 전부터 · A/B 재현): 누른 단추에 `disabled` 를 걸면 브라우저가 초점을 문서(body)로 떨어뜨려
 *   키보드 사용자가 처음부터 다시 Tab 해야 했다(되돌리기 확인 · 저장 · 엑셀 받기 · 기록 정리). 잠금은 `aria-disabled` + 누름 무시로 — 초점은 그 단추에 남는다.
 *   판 목록 단추 · '취소' 처럼 잠그는 동안 누를 일이 없는 단추는 `disabled` 그대로다(30회차가 고정).
 *   모양(흐림 · 금지 커서)은 style 을 넘기면 **같은 잠금 값으로** 여기서 만든다(32회차 — 모양을 부르는 쪽이 따로 주면 둘이 어긋날 수 있었고
 *   시험이 그 어긋남을 잡지 못했다: 웹 변이 W7~W10 생존). style 을 넘기지 않으면 예전처럼 속성만 돌려준다.
 * @param {boolean} locked
 * @param {Function} onClick
 * @param {object} [style]  단추 기본 모양 — 주면 잠금일 때 흐림 · 금지 커서를 얹어 style 로 함께 돌려준다
 * @returns {{ 'aria-disabled'?: true, onClick: Function | undefined, style?: object }}
 */
export function lockedButtonProps(locked, onClick, style) {
  const p = locked ? { 'aria-disabled': true, onClick: undefined } : { onClick };
  if (style !== undefined) p.style = locked ? { ...style, opacity: 0.5, cursor: 'not-allowed' } : style;
  return p;
}

export const U_PX = 16;          // 1U 높이(화면 px)
export const KIND_LABEL = Object.freeze({ server: '서버', storage: '스토리지', network: '네트워크', san: 'SAN 스위치', other: '기타' });
export const FACE_LABEL = Object.freeze({ full: '전체 깊이', front: '앞 반깊이', rear: '뒤(후면 전용)' });

// 색은 styles.css 토큰과 같은 값(시안 그대로). [배경, 테두리, 글자]
const KIND_COLOR = {
  server: ['rgba(59,130,246,.24)', '#3b82f6', '#dbeafe'],
  storage: ['rgba(52,224,180,.18)', '#2dd4bf', '#ccfbf1'],
  network: ['rgba(34,211,238,.16)', '#22d3ee', '#cffafe'],
  san: ['rgba(168,85,247,.26)', '#a855f7', '#ead5ff'],
  other: ['#1a2236', '#3a4866', '#aebbd0'],
};
export const HATCH = 'repeating-linear-gradient(45deg,#1a2236 0 5px,#2b3852 5px 10px)';
const STATUS_COLOR = {
  ok: ['rgba(34,197,94,.14)', '#22c55e', '#bbf7d0', '정상'],
  warn: ['rgba(245,158,11,.32)', '#f59e0b', '#fde68a', '경고'],
  crit: ['rgba(239,68,68,.5)', '#ef4444', '#ffffff', '장애'],
  unknown: [HATCH, '#8b9bb4', '#e6edf6', '못 읽음'],
  nolink: [HATCH, '#5d6b85', '#aebbd0', '연결 안 됨'],
  na: ['#141b2d', '#2b3852', '#8b9bb4', '감시 안 함'],
};

/** 장비의 상태 키 — 서버만 iDRAC 상태가 있다. 연결 못 한 서버 · 상태를 못 읽은 서버는 정상으로 세지 않는다. */
export function statusKeyOf(p) {
  if (p?.kind !== 'server') return 'na';
  if (p.linkState === 'unknown') return 'unknown';   // iDRAC 등록부를 못 읽어 연결 여부를 가를 수 없다(19회차 S19-1) — '연결 안 됨' 으로 단정하지 않는다
  if (p.linkState !== 'linked' || !p.link) return 'nolink';
  const h = p.link.health;
  return h === 'ok' || h === 'warn' || h === 'crit' ? h : 'unknown';
}

/** 겹쳐 보기 모드별 색 + 오른쪽 값 글자. */
export function colorOf(p, mode) {
  if (mode === 'status') {
    const k = statusKeyOf(p);
    const c = STATUS_COLOR[k];
    return { bg: c[0], bd: c[1], fg: c[2], val: c[3] };
  }
  const c = KIND_COLOR[p?.kind] || KIND_COLOR.other;
  return { bg: c[0], bd: c[1], fg: c[2], val: `${p?.uSize || '?'}U` };
}

export function legendOf(mode) {
  if (mode === 'status') return Object.entries(STATUS_COLOR).map(([k, c]) => ({ k, bg: c[0], bd: c[1], label: c[3] }));
  return Object.entries(KIND_COLOR).map(([k, c]) => ({ k, bg: c[0], bd: c[1], label: KIND_LABEL[k] }));
}

export const fmtU = (p) => `U${p.uStart}${p.uSize > 1 ? `–${p.uStart + p.uSize - 1}` : ''}`;

/** 면 보기에 그릴 장비 — 전면: full · front, 후면: full(뒷면) · rear. */
export function placesForFace(places, face) {
  return (places || []).filter((p) => (face === 'rear' ? p.face !== 'front' : p.face !== 'rear'));
}

/** 같은 U 에서 부딪히는 면인가(서버 layout.js facesClash 와 같은 판정). */
export function facesClash(a, b) {
  if (a === 'full' || b === 'full') return true;
  return a === b;
}

/** 미리 보기용 겹침 · 범위 판정(서버 placementIssue 와 같은 판정 — 대조 테스트). */
export function placementIssue(rack, places, cand, ignoreId = '') {
  const h = Number(rack?.heightU);
  if (!['full', 'front', 'rear'].includes(cand?.face)) return { code: 'input' };
  if (!Number.isInteger(cand.uStart) || !Number.isInteger(cand.uSize) || cand.uSize < 1) return { code: 'input' };
  if (cand.uStart < 1 || cand.uStart + cand.uSize - 1 > h) return { code: 'range' };
  for (const p of places || []) {
    if (!p || p.id === ignoreId) continue;
    if (cand.uStart <= p.uStart + p.uSize - 1 && p.uStart <= cand.uStart + cand.uSize - 1 && facesClash(cand.face, p.face)) return { code: 'overlap', withId: p.id };
  }
  return null;
}

/**
 * 끌어 놓는 위치 → 시작 U. y = 랙 슬롯 영역 위쪽에서 잰 거리(px). 커서가 가리키는 U 를 장비의 **맨 위** U 로 보고 아래로 size 만큼.
 * 결과는 1 ~ (H - size + 1) 로 자른다(랙 밖으로 넘치는 자리를 만들지 않는다 — 들어가지 않으면 null).
 */
export function dropStartU(y, heightU, size, uPx = U_PX) {
  const H = Number(heightU); const n = Math.max(1, Number(size) || 1);
  if (!(H >= 1) || n > H) return null;
  const topU = H - Math.floor(Math.max(0, y) / uPx);
  const start = topU - n + 1;
  return Math.min(Math.max(1, start), H - n + 1);
}

/** 화면 위 상자 위치(랙 슬롯 영역 안 — bottom 기준 px). */
export const boxOf = (p, uPx = U_PX) => ({ bottom: (p.uStart - 1) * uPx, height: p.uSize * uPx - 1 });

/** W → '1.2 kW' / '560 W' / '—'. 읽은 대수가 전체보다 적으면 ' (n대 중 m대)' 를 붙인다(부분 합을 전체처럼 보이지 않게). */
export function wattText(w, read = null, total = null) {
  if (w == null) return '—';
  const v = w >= 1000 ? `${(w / 1000).toFixed(1)} kW` : `${Math.round(w)} W`;
  return read != null && total != null && read < total ? `${v} (${total}대 중 ${read}대)` : v;
}

/** 전산실 요약 타일 값. */
export function roomSummary(view) {
  const racks = view?.racks || [];
  const places = view?.places || [];
  const totalU = racks.reduce((a, r) => a + (r.heightU || 0), 0);
  const usedU = racks.reduce((a, r) => a + (r.totals?.usedU || 0), 0);
  const servers = places.filter((p) => p.kind === 'server');
  const by = (k) => servers.filter((p) => statusKeyOf(p) === k).length;
  const heights = new Map();
  for (const r of racks) heights.set(r.heightU, (heights.get(r.heightU) || 0) + 1);
  return {
    racks: racks.length,
    heightsText: [...heights].sort((a, b) => b[0] - a[0]).map(([h, n]) => `${h}U ${n}`).join(' · '),
    totalU, usedU, freeU: Math.max(0, totalU - usedU), usePct: totalU ? Math.round((usedU / totalU) * 100) : null,
    usedStale: racks.some((r) => r.totalsStale),   // 끌어 놓기를 먼저 반영한 랙이 있다 — 사용 U 합은 다시 불러올 때까지 옛 값(화면이 숫자 대신 밝힌다)
    staleNote: staleTotalsNote(view),   // 그 안내 글 — 다시 불러오지 못한(낡은) 화면이면 '불러오는 중' 이 아니다(39회차 R39W-3)
    devices: places.length,
    manual: places.filter((p) => p.kind !== 'server').length,
    servers: servers.length,
    crit: by('crit'), warn: by('warn'), unknown: by('unknown'), nolink: by('nolink'),
    unplaced: view?.unplacedTotal === null ? null : (view?.unplacedTotal ?? 0),   // null = iDRAC 등록부를 못 읽어 셀 수 없음(19회차 S19-1 — 0 으로 쓰지 않는다)
  };
}

/** 검색어가 장비와 맞는가(이름 · 모델 · 시리얼 · 호스트 이름 — 대소문자 무시 부분 일치). 빈 검색어는 null(강조 없음). */
// 시리얼 비교 키 — 서버 `rack/layout.js serialKeyOf`(= insights/serialKey.js normKey(seenText(v)))와 같은 눈(서버 · 웹 시험이 같은 입력으로 대조한다).
const KEY_INVIS = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const KEY_WIDE = /[\uff01-\uff5e\u3000]/g;
/**
 * 글자 허용 목록 — 서버 `rack/layout.js SHOWN_SRC` 의 사본(51 · 52회차 · 웹은 서버 모듈을 불러오지 않는다 — rackViewR52fix1220 이 전 코드 포인트로 대조).
 * 이 범위의 할당된 글자만 글자로 보고, 밖 · 미할당 · 공백 갈래는 공백으로 본다(서버 정리가 그렇게 저장하고 옛 행은 서버 눈이 그렇게 본다). 결합 문자는 NFC 로 합친 뒤 남으면 지운다.
 */
export const SHOWN_SRC = '\\u0020-\\u007E\\u00A0-\\u052F\\u1100-\\u11FF\\u1E00-\\u1FFF\\u2010-\\u2027\\u2030-\\u205E\\u2070-\\u209F\\u20A0-\\u20C0\\u2100-\\u218B\\u2190-\\u23FF'
  + '\\u2460-\\u27BF\\u2E80-\\u2FFF\\u3000-\\u31FF\\u3200-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7A3\\uF900-\\uFA6B\\uFA6D-\\uFACE\\uFAD2-\\uFAD4\\uFAD8-\\uFAFF\\uFF01-\\uFFEE'
  + '\\u06F0\\u2E31\\u2E33\\uA4F8\\uFE52';
const KEY_UNSHOWN = new RegExp(`[^${SHOWN_SRC}]|[\\p{Zs}\\p{Cn}\\p{M}]`, 'gu');   // \p{M} 은 서버 `UNSHOWN` 과 같게 둔 것 — 눈에서는 결합 문자를 먼저 지우고 둘째 NFC 는 결합 문자를 만들지 않는다(서버 시험이 전 코드 포인트로 고정)
const KEY_SPACE = /[\t\n\v\f\r\u0085\u2028\u2029]/g;
const KEY_MARKS = /\p{M}/gu;
// 53회차 R53L-1: NFC 앞 결합 문자 연속 상한 — 서버 `layout.js MARK_RUN_MAX`(30)와 같다(시험이 대조 · 정렬 비용이 연속 길이의 제곱).
// 54회차 R54L-1(L 재현 — 53회차 수정이 만듦): 연속 한가운데서도 다시 맞춰 보느라 30자 이하 연속이 되풀이되면 연속 길이의 제곱 — 연속의 **시작**에서만 맞춘다(뒤 보기).
//   55회차: 앞 보기로 결합 문자 자리에서만 뒤를 본다(서버 `MARK_RUN` 과 같은 꼴 — 결합 문자 없는 글이 2배 느려지지 않게 · 결과는 같다).
const KEY_MARK_RUN = /(?=\p{M})(?<!\p{M})(\p{M}{30})\p{M}+/gu;
// 서버 `layout.js seenText` 와 같은 순서(52 · 53회차): 전각 접기 → 탭 · 줄바꿈류 공백 → 결합 문자 연속 상한 → NFC → 보이지 않는 글자 지움 → 결합 문자 지움 → NFC → 허용 목록 밖은 `rep`(눈은 공백).
const eyeOf = (v, rep) => { const s = String(v ?? ''); return rep === ' ' && /^[\x20-\x7e]*$/.test(s) ? s : s
  .replace(KEY_WIDE, (c) => (c === '\u3000' ? ' ' : String.fromCharCode(c.charCodeAt(0) - 0xfee0))).replace(KEY_SPACE, ' ').replace(KEY_MARK_RUN, '$1').normalize('NFC')
  .replace(KEY_INVIS, '').replace(KEY_MARKS, '').normalize('NFC').replace(KEY_UNSHOWN, rep); };
const keyEye = (v) => eyeOf(v, ' ');
export const serialSearchKey = (v) => keyEye(v).toLowerCase().replace(/[\s:_.-]/g, '');
/** 폭 · 보이지 않는 글자 · 허용 목록 밖 글자만 접은 글(구분자는 둔다 · 소문자) — 검색의 시리얼 부분 일치용. */
export const serialFold = (v) => keyEye(v).toLowerCase();
export function matchPlace(p, q) {
  const s = String(q || '').trim().toLowerCase().slice(0, 64);
  if (!s) return null;
  const hay = [p.label, p.model, p.serial, ...(p.extraSerials || []), p.link?.hostname, p.link?.name, p.note].filter(Boolean).join(' ').toLowerCase();
  if (hay.includes(s)) return true;
  // 시리얼은 폭 · 보이지 않는 글자를 접은 글로도 찾고(부분 일치 — 10회차 R10L-1: 'ＦＷ０００１２３' · 'SRV<U+200B>0042' 같은 옛 쌍둥이를 찾지 못해 '한 곳만 남기세요' 를 따를 수 없었다),
  //   구분자까지 지운 비교 키로는 **통째로 같을 때만**(구분자만 다른 쌍둥이 'DDD-0001' · 'ＤＤＤ０００１'). 11회차 W11-3(재현): 비교 키를 부분 일치로 쓰자
  //   주소 · 날짜 · 포트('10.0.0.1' · '2024-11' · ':8443')를 찾는 검색이 그 숫자열을 시리얼에 가진 무관한 장비(SN10001ABC 등)를 강조했다.
  return serialsMatch([p.serial, ...(p.extraSerials || [])], s);
}

/**
 * 시리얼 검색 판정 하나(배치 장비 시리얼 · 미배치 서버 서비스 태그 — 36회차 R36W-1: 미배치 쪽은 글자 그대로만 비교해, 검색어에 전각 · 보이지 않는 글자가 들었거나('ＭＱＬＡ')
 * 태그와 구분자만 다르면('MQLA-001' ↔ 'MQLA001') 놓은 뒤에는 찾고 놓기 전에는 0건이었다. 37회차 정정: 등록부 태그 쪽 전각 · 보이지 않는 글자는 서버가 이미 접어 보낸다
 * (`routes/api/rack.js corpServers` → `rack/material.js cleanTag`) — 처음 적은 '등록부 태그가 ＭＱＬＡ００１ 이면' 은 실제 경로가 아니었다).
 * 폭 · 보이지 않는 글자를 접은 글로 부분 일치 · 구분자까지 지운 비교 키로는 통째로 같을 때만(11회차 W11-3 — 주소 · 날짜 검색이 무관한 시리얼을 잡지 않게).
 * @param {unknown[]} list 시리얼들(빈 값은 건너뛴다) @param {string} s 소문자로 자른 검색어
 */
export function serialsMatch(list, s) {
  const sers = (Array.isArray(list) ? list : []).filter(Boolean);
  if (!sers.length || !s) return false;
  const f = serialFold(s);
  // 52회차 R52W-2(재현 · 51회차 회귀): 허용 목록 밖 글자 하나('⭐' · 'ก')만 친 검색어는 접으면 공백뿐이라 공백이 든 시리얼 전부와 부분 일치했다 — 공백뿐이면 부분 일치하지 않는다.
  if (f.trim() && sers.some((x) => serialFold(x).includes(f))) return true;
  const k = serialSearchKey(s);
  return k.length >= 3 && sers.some((x) => serialSearchKey(x) === k);
}

/**
 * 겹친 시리얼의 상대 위치 목록(관리자 판본 `serialDupWith` · `serialDupMore`) — 그릴 항목과 남은 수 안내.
 * 11회차 W11-2(재현): 목록 열쇠를 위치 글로 써(key={w}) 같은 글이 둘이면 장비를 바꿔 고를 때 항목이 늘고 순서가 틀렸다 — 열쇠는 자리 번호 + 글.
 * S11-5: 서버는 장비마다 앞 몇 곳만 싣고 남은 수를 준다(예전엔 묶음 상한에 걸리면 빈 목록이 소리 없이 왔다).
 * @returns {{ items: { key: string, text: string }[], more: string } | null}
 */
export function serialDupList(p) {
  const list = Array.isArray(p?.serialDupWith) ? p.serialDupWith.filter((w) => typeof w === 'string' && w) : [];
  const n = typeof p?.serialDupMore === 'number' && Number.isInteger(p.serialDupMore) && p.serialDupMore > 0 ? p.serialDupMore : 0;
  if (!list.length && !n) return null;
  return { items: list.map((w, i) => ({ key: `${i}:${w}`, text: w })), more: n ? `그 밖에 ${n.toLocaleString()}곳 더(위치는 다 싣지 않았습니다 — 검색 칸에 시리얼을 넣어 찾으세요)` : '' };
}

/** 미배치 서버 목록 한 번에 그리는 수(‘더 보기’ 로 늘린다). */
export const UNPLACED_PAGE = 100;
/** 미배치 서버가 검색어와 맞는가(이름 · 호스트 이름 · 모델 · 서비스 태그 — 대소문자 무시 부분 일치). 빈 검색어는 전부 보인다(true). */
export function matchUnplaced(u, q) {
  const s = String(q || '').trim().toLowerCase().slice(0, 64);
  if (!s) return true;
  if ([u?.name, u?.hostname, u?.model, u?.serviceTag].filter(Boolean).join(' ').toLowerCase().includes(s)) return true;
  return serialsMatch([u?.serviceTag], s);   // 배치 장비 시리얼과 같은 눈(R36W-1 — 놓기 전후로 검색 결과가 갈리지 않게)
}

/** 미리 채우기 눈에서 빼는 글자 — 공백류(JS `\s`) + 글자 허용 목록 밖 · 미할당 · 공백 갈래 · 결합 문자(51 · 52회차 — 서버 `layout.js UNSHOWN` 과 시험이 전 코드 포인트로 대조). */
export const LABEL_BLANKS = new RegExp(`\\s|[^${SHOWN_SRC}]|[\\p{Zs}\\p{Cn}\\p{M}]`, 'gu');
/**
 * 판정용 접기 — 서버 `rack/layout.js matchFold` 의 사본(53회차 R53S-1 · 시험이 전 BMP 로 대조): 글자마다 정준 분해(NFD)의 첫 글자로 · 분해의 나머지가 결합 문자뿐인 글자만 ·
 * 같은 길이('É' → 'E' · 'デ' → 'テ' · 한글 음절은 그대로). 미리 채우기의 태그 대조가 결합 문자를 붙여 합쳐진 이름('SVQ000É')도 태그로 본다.
 */
const FOLD_W = new Int32Array(0x10000).fill(-1);
const MARKS_ONLY_W = /^\p{M}*$/u;
export function foldCodeW(c) {
  if (c < 0xc0) return c;
  let v = FOLD_W[c];
  if (v < 0) {
    v = c;
    if (c < 0xd800 || c > 0xdfff) {
      const d = String.fromCharCode(c).normalize('NFD');
      const b = d.charCodeAt(0);
      if ((d.length > 1 || b !== c) && (b < 0xd800 || b > 0xdfff) && MARKS_ONLY_W.test(d.slice(1))) v = b;
    }
    FOLD_W[c] = v;
  }
  return v;
}
const matchFoldW = (s) => { let o = ''; for (let i = 0; i < s.length; i += 1) { const c = s.charCodeAt(i); o += c < 0xc0 ? s[i] : String.fromCharCode(foldCodeW(c)); } return o; };
const labelEye = (v) => matchFoldW(serialFold(v)).replace(LABEL_BLANKS, '');   // 이름 · 태그 같은 눈(대칭) — 빈칸을 뺀 접은 글
const LABEL_TAG_SEPS = /[^\p{L}\p{N}]+/gu;
/*
 * 띄우거나 구분자를 바꿔 적은 IPv4 가 **이름 통째**인가 — 서버 `rack/altIp.js quadWhole` 의 사본(54회차 구조 재설계 · 시험이 무작위 · 전 BMP 로 대조 — 웹은 서버 모듈을 불러오지 않는다).
 * 54회차 R54W-1(W 재현 · 53회차 수정이 만듦): 53회차 `v4Flat` 은 ASCII 숫자 · 영문자 밖 무더기를 모두 점으로 접어 한글 · 가나 · 키릴 낱말도 구분자가 됐다 —
 *   '랙 10.20.30.71' · '10.20.30.71(구)' · '수원 2센터 3층 15열 4번' 을 비웠다(같은 꼴의 영문 'rack 10.20.30.71' 은 채움 — 49회차 '이름 안의 주소 낱말은 이름' 정책과 어긋남).
 *   이제 서버 집계와 같은 토큰: 숫자(ASCII) · 낱말(\p{L}\p{N}) · 구분자(그 밖 · 공백) — 마디 사이 = 구분자 무더기 + 비 ASCII 낱말 한 글자까지 · 마디 1~3자리 · 0~255 ·
 *   이름 통째 = (구분자) 창 (':' 포트 1~5자리) (구분자) · 글 그대로와 공백을 지운 글 두 눈. 받는 글 = 접은 눈 글(`matchFoldW(keyEye(name))`).
 */
const Q_DIGIT = 0; const Q_WORD = 1; const Q_SEP = 2;
const Q_WORD_RE = /[\p{L}\p{N}]/u;
const qKind = (t, i) => {
  const c = t.charCodeAt(i);
  if (c >= 48 && c <= 57) return Q_DIGIT;
  if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) return Q_WORD;
  if (c < 128) return Q_SEP;
  return Q_WORD_RE.test(t[i]) ? Q_WORD : Q_SEP;
};
function qTokens(t) {
  const out = [];
  let i = 0;
  while (i < t.length) {
    const k = qKind(t, i); let j = i + 1;
    while (j < t.length && qKind(t, j) === k) j += 1;
    out.push(k, i, j); i = j;
  }
  return out;
}
const qAsciiLetter = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
function qGap(t, tk, x) {
  const n = tk.length / 3;
  let y = x; let words = 0;
  while (y < n && tk[y * 3] !== Q_DIGIT) {
    if (tk[y * 3] === Q_WORD) {
      const a = tk[y * 3 + 1];
      if (tk[y * 3 + 2] - a !== 1 || qAsciiLetter(t.charCodeAt(a)) || (words += 1) > 1) return null;
    }
    y += 1;
  }
  if (y === x || y >= n) return null;
  return { next: y };
}
function qQuad(t, tk, s) {
  let x = s;
  for (let m = 0; m < 4; m += 1) {
    if (x * 3 >= tk.length || tk[x * 3] !== Q_DIGIT) return null;
    const a = tk[x * 3 + 1]; const b = tk[x * 3 + 2];
    if (b - a > 3 || Number(t.slice(a, b)) > 255) return null;
    if (m === 3) return { last: x };
    const g = qGap(t, tk, x + 1);
    if (!g) return null;
    x = g.next;
  }
  return null;
}
export function quadWholeW(c) {
  const views = [c];
  if (c.indexOf(' ') >= 0) views.push(c.split(' ').join(''));
  for (const t of views) {
    const tk = qTokens(t); const n = tk.length / 3;
    const s = n && tk[0] === Q_SEP ? 1 : 0;
    if (s >= n || tk[s * 3] !== Q_DIGIT) continue;
    const w = qQuad(t, tk, s);
    if (!w) continue;
    let e = w.last + 1;
    if (e + 1 < n && tk[e * 3] === Q_SEP && tk[e * 3 + 2] - tk[e * 3 + 1] === 1 && t[tk[e * 3 + 1]] === ':'
      && tk[(e + 1) * 3] === Q_DIGIT && tk[(e + 1) * 3 + 2] - tk[(e + 1) * 3 + 1] <= 5) e += 2;
    if (e === n || (e === n - 1 && tk[e * 3] === Q_SEP)) return true;
  }
  return false;
}
/**
 * 미배치 서버를 놓을 때 입력 창에 채울 표시 이름 — 등록부 이름이 **주소 꼴**(IP 로 등록한 서버는 이름이 곧 관리 주소)이거나 서비스 태그 그대로면 비운다.
 * 표시 이름은 조회 계정 모두에게 보이는 이름이라 관리 주소 · 태그를 기본값으로 넣지 않는다(1회차 점검 S1 — 서버도 비관리자 판본에서 다시 가린다).
 */
export function defaultLabelOf(u) {
  const name = String(u?.name || '').trim();
  if (!name) return '';
  // 판정은 폭 · 보이지 않는 글자를 접은 눈으로(48회차 R48S-1 — 등록부 이름 '10.20<U+200B>.30.71' · '１０.２０.３０.７１' 은 눈에 주소인데 그대로 채워졌다).
  // 49회차 R49S-1: 공백류(ASCII · NBSP · 좁은 공백 · 탭 — JS `\s`)와 점자 빈칸(U+2800)도 뺀 눈으로 — '10.20<U+200A>.30.71'(헤어 공백 · 눈에 IP 와 같다)이 그대로 채워졌고,
  //   탭은 비우는데 공백은 채워 판정이 갈렸다. 채우지 않을 뿐이다(돌려주는 값은 원문) — 띄어 적은 주소도 관리자가 고르지 않은 채 들어가지 않게.
  // 50회차 R50S-1: 빈 글리프(점자 빈칸 U+2800 · U+1D159 · U+16FE4)도 — U+1D159 꼴이 그대로 채워졌다. 51회차 R51S-1: 손으로 고른 그 목록 밖 빈 글리프(U+FFFC · U+16910 …)가 또 채워졌다 —
  //   이제 서버와 같은 글자 허용 목록 밖 글자 전부를 뺀다(`LABEL_BLANKS` — 시험이 서버 판정과 전 코드 포인트로 대조).
  //   점 닮은 글자('。' · '․' · '·' …)로 적은 IPv4 도 점으로 본다(R50S-3 — '10。20。30。71' 이 그대로 채워졌다).
  const eye = labelEye(name);
  if (!eye) return '';   // 보이지 않는 글자 · 공백뿐인 이름은 빈 칸으로(49회차 — 빈 것처럼 보이는 값을 채우지 않는다)
  // IPv4(포트 포함 — 띄우거나 구분자를 바꿔 적은 꼴도) 또는 IPv6 리터럴(콜론 2개 이상 · 대괄호 · 포트 포함)만 — 16진 글자와 점으로 된 호스트 이름('ad01.dc1')은 이름이다(1회차 반증 C-4).
  // 54회차: IPv4 는 서버 집계와 같은 토큰 판정(`quadWholeW`) 하나로 — 마디 **안** 빈칸('1 0.20.30.40' · 49회차) · 공백 · 허용 목록 밖 글자(저장은 공백)로 나눈 마디('10 20 30 40' · 52회차) ·
  //   점 닮은 글자 · 구분자 무더기('10。。20' · 53회차)는 비우고, 앞뒤에 낱말이 붙은 이름('rack 10.20.30.71' · '랙 10.20.30.71' · '10.20.30.71(구)')은 채운다. 마디 값 255 넘는 꼴은 IPv4 가 아니다.
  if (quadWholeW(matchFoldW(keyEye(name)))) return '';
  if (eye.length <= 64 && /^\[?[0-9a-f:.]+\]?(:\d{1,5})?$/i.test(eye) && eye.split(':').length > 2) return '';
  // 태그 그대로인 이름 — 글자 · 숫자만 남긴 키로 대조(53회차: 예전엔 점 닮은 글자 목록만 점으로 바꿔 대조했다 · 서버 태그 가림 `normKey` 처럼 구분자는 보지 않는다).
  if (u?.serviceTag) { const key = (e) => e.replace(LABEL_TAG_SEPS, ''); const k = key(eye); if (k && k === key(labelEye(u.serviceTag))) return ''; }
  return name;
}

/** 낡은 화면 띠(다시 불러오기 실패)에 싣는 사유의 최대 글자 수(코드 포인트). */
export const STALE_REASON_MAX = 160;
/**
 * 낡은 화면 띠의 사유(순수) — `failReasonText`(59회차 — 서버 사유 · 오류 글) · `STALE_REASON_MAX` 자까지 · 넘으면 끝에 '…'(문장 가운데에서 말없이 끊지 않게) · 코드 포인트로 센다(그림 글자를 반으로 가르지 않게).
 * 44회차 R44W-2(W 변이 재현 · 11-24 띠 도입부터의 시험 공백): 자르기가 컴포넌트(`RackTool.jsx StaleBanner`) 안에 있어 160 을 40 으로 줄여도 시험이 모두 통과했다 — 지금 서버 사유는 최장 149자.
 */
export function staleReasonText(error) {
  const why = failReasonText(error);
  const cps = Array.from(why);
  return cps.length > STALE_REASON_MAX ? `${cps.slice(0, STALE_REASON_MAX).join('')}…` : why;
}
/**
 * 낡은 화면 띠의 글(순수 — 54회차 R54W-2: 잠금 문구가 컴포넌트 안에 있어 '(다시 불러올 때까지 편집은 잠깁니다)' 를 지워도 시험이 모두 통과했다 · 랙 종류 창 잠금은 이 띠가 사유를 말한다).
 * @param {string} what  '목록을' · '전산실을' …  @param {string} why  `staleReasonText` 결과  @param {boolean} locked  다시 불러올 때까지 편집이 잠기는가
 */
export function staleBannerText(what, why, locked) {
  return `${what} 다시 불러오지 못했습니다${why ? `(${why})` : ''} — 아래는 직전에 불러온 내용입니다${locked ? '(다시 불러올 때까지 편집은 잠깁니다)' : ''}.`;
}

/**
 * 전산실 화면의 편집 가능 · 잠금 판정(순수 — 55회차 R55W-1: 전산실 띠의 `locked` 와 편집 가능 여부가 컴포넌트 안 식이라
 * 띠에서 `locked` 를 빼거나(관리자에게 '잠깁니다' 를 안 알림) 조회 계정에 붙여도(편집할 수 없는 사람에게 '잠깁니다') 시험이 모두 통과했다).
 * 잠금은 **편집할 수 있는 사람이 낡은 화면을 볼 때만** — 조회 계정에는 풀릴 편집이 없다.
 */
export function roomEditState(view) {
  const can = !!view?.canEdit;
  const stale = !!view?.staleErr;
  return { canEdit: can && !stale, staleLocked: can && stale };
}
/**
 * '배치 편집' 을 켤 수 있는가(56회차 R56W-2 — 판정 자리를 하나로: 단추를 보일지 · 켜 둔 편집을 유지할지).
 * 법인에 쓸 수 있거나(데이터센터 · 전산실 추가) 이 전산실을 편집할 수 있을 때. 쓰기 범위가 일부 법인뿐인 관리자가 편집을 켠 채 읽기 전용 법인으로 가면 꺼야 한다 —
 * 끄지 않으면 '배치 편집 중' 띠가 남는데 끌 단추('편집 끝내기')는 이 판정으로 사라진다.
 */
export const editAvailable = (canEdit, corpWritable) => !!(canEdit || corpWritable);
/** 랙이 없는 전산실의 안내(56회차 R56W-2) — '+ 랙' 안내는 그 단추가 있을 때만(낡아 잠긴 전산실 · 조회 계정에는 없다 · 판정은 `roomEditState`). */
export const emptyRoomText = (view) => `이 전산실에 랙이 없습니다.${roomEditState(view).canEdit ? ' ‘배치 편집’ › ‘+ 랙’ 으로 추가하세요.' : ''}`;

/**
 * 미배치 서버를 놓는 창의 처음 값(순수 — 55회차 R55W-2: 끌어 놓기 · 버튼 두 입구가 같은 값을 컴포넌트 안에서 따로 만들어
 * 한쪽이 `defaultLabelOf` 를 거치지 않아도(등록부 이름이 주소인 서버의 이름이 그대로 채워져도) 시험이 통과했다).
 * 자리(`uStart`)를 끌어 놓은 곳에서 받으면 크기 · 면도 비워 둔다(높이를 모르면 1U 로 가정하지 않는다 — 입력 필수).
 */
export function placeInitOf(server, rackId, uStart) {
  const init = { rackId, kind: 'server', label: defaultLabelOf(server), model: server?.model || '', serial: server?.serviceTag || '' };
  if (uStart !== undefined) Object.assign(init, { uStart, uSize: '', face: 'full' });
  return init;
}

/**
 * 고치기 창에서 **달라진 칸만** 추린다(f0 = 창을 연 때의 값, f = 지금 값 — 앞뒤 공백 · 숫자/글자 차이는 같은 것으로 본다).
 * 건드리지 않은 칸은 보내지 않는다 — 창을 연 뒤 바뀐 값(내 직전 옮기기 · 다른 관리자의 변경)을 옛 값으로 덮지 않게.
 */
export function changedFields(f0, f, keys) {
  const norm = (v) => String(v ?? '').trim();
  const out = {};
  for (const k of keys || []) if (norm(f?.[k]) !== norm(f0?.[k])) out[k] = f[k];
  return out;
}

/**
 * 전산실 조회 실패를 화면 자료에 반영한다(순수 — 2회차 반증 B-3).
 * 실패한 전산실의 직전 화면이 남아 있으면 ‘낡음’ 표시(staleErr)를 **그 자료에** 붙인다 — 그 전산실을 다시 불러오는 데 성공해 자료가 통째로 바뀔 때만 사라진다.
 * 오류 상태 하나에 두면 다른 전산실을 눌렀다 곧바로 돌아올 때 표시만 지워져 낡은 화면이 잠금 없이 그려졌다.
 *  · 다른 전산실의 자료 · 이 시도(seq)보다 **나중에** 받은 자료는 건드리지 않는다(늦게 온 옛 실패가 새 자료를 잠그지 않게).
 *  · 없어진 전산실(404) · 권한 없음(403)이면 자료를 비운다(일시 실패 5xx · 네트워크는 직전 화면을 둔다).
 */
export function viewAfterLoadFail(view, roomId, seq, err) {
  if (!view || view.room?.id !== roomId || (view.loadSeq || 0) > seq) return view;
  if (err?.status === 404 || err?.status === 403) return null;
  return { ...view, staleErr: err || true };
}

/** 쓰기를 시작한 자리(at)에서 사용자가 옮기지 않았는가(순수) — 법인 · 데이터센터 · 전산실이 같고, 열린 창이 없거나 그 쓰기를 시작한 창 그대로. */
export function sameSpot(at, now) {
  if (!at || !now) return false;
  return now.corp === at.corp && now.site === at.site && now.room === at.room && (!now.modal || now.modal === at.modal);
}

/**
 * 쓰기의 대상 자리(target — 전산실 · 데이터센터 · 법인 중 그 쓰기가 정한 것)를 지금도 보고 있는가(순수). 정하지 않은 칸은 따지지 않는다.
 * 저장 중에도 창을 닫을 수 있어, 응답이 왔을 때 다른 법인 · 전산실 화면에 ‘추가했습니다’ 가 뜨지 않게 알림 앞에서 본다(2회차 반증 C5 · 3회차 점검 화면 2).
 */
export function spotVisible(target, now) {
  const t = target || {}; const n = now || {};
  return (!t.room || t.room === n.room) && (!t.site || t.site === n.site) && (!t.corp || t.corp === n.corp);
}
/**
 * 판 되돌리기 실패를 알림 줄에 올릴까 — 49회차 R49W-3(재현 · 12-04 부터): 판 기록 창은 법인마다 새로 만들어지는데(`key={corpId}`) '창이 열려 있음' 을 창 객체로 판정해,
 * 되돌리는 동안 법인을 A → B → A 로 오가면 실패 사유가 사라진 옛 창에만 적히고 새 창 · 알림 줄 어디에도 없었다.
 * 되돌리기를 시작한 창이 살아 있으면(`alive`) 그 창 안 문구로 충분하고, 사라졌으면 그 법인을 보고 있을 때 알림 줄에 올린다.
 */
export function restoreFailNotice(alive, forCorp, viewCorp) {
  return !alive && spotVisible({ corp: forCorp }, { corp: viewCorp });
}
/**
 * 그 알림 줄의 글 — 58회차(W 관찰 · 그 전부터): 요청이 던진 실패(502 · 504 · 끊김 · 시한 — 서버는 이미 되돌렸을 수 있다)도 '하지 못했습니다' 로 단정했다
 *   (다시 연 판 기록 창은 그 되돌리기 판을 맨 위에 보이는데 알림 줄은 실패라고 했다) → 결과를 모르면 그렇게 밝힌다. 서버가 거절한 실패는 예전 글 그대로.
 */
export function restoreFailNoticeText(text, unknown) {
  return unknown
    ? `판 되돌리기 결과를 확인하지 못했습니다(서버는 되돌렸을 수 있습니다) — ${text} · 판 기록에서 확인하세요.`
    : `판 되돌리기를 하지 못했습니다 — ${text}`;
}
/**
 * 판 기록 창이 목록을 다시 읽을까 — 되돌리기가 끝났다는 신호(`{ corp, n }` — 부모가 끝날 때마다 n 을 올린다)가 **이 창이 본 뒤 새로 왔고** 같은 법인일 때.
 * 49회차 R49W-3 ②(재현): 되돌리는 동안 창을 닫았다 다시 열면 새 창이 되돌리기 전 목록('#22 지금 원장')을 받은 채 '새 판 #23' 알림만 떴다.
 */
export function versionsReloadDue(signal, seenN, corpId, self = null) {
  // 57회차 R57W-1: 이 창이 되돌린 신호(`from` — 되돌리기를 시작한 창 표지)는 이 창이 다시 읽지 않는다 — 되돌리기 몸통(`versionRestoreRun`)이 이미 목록을 다시 읽는다.
  //   전에는 같은 창이 같은 목록을 4ms 간격으로 두 번 읽어, 둘째만 실패하면 '다시 불러왔습니다' 문구와 '다시 불러오지 못했습니다' 띠가 함께 떴다(49회차부터).
  return !!signal && signal.n !== seenN && signal.corp === corpId && !(self && signal.from === self);
}
/**
 * 판 목록 읽기 한 번(49회차 R49W-3 ②) — 창은 열 때 · 되돌린 뒤 · 되돌리기 신호로 목록을 읽어 읽기가 겹칠 수 있다(되돌리는 동안 다시 연 창: 열 때 읽기 + 신호 읽기).
 *   늦게 온 앞 응답은 그리지 않는다(되돌리기 전 목록이 뒤 목록을 덮지 않게). 앞 요청을 끊지는 않는다.
 *   돌려주는 값은 **그린 목록**(그리지 않았거나 못 받았으면 null) — 되돌리기 충돌 뒤 문구('판 목록을 다시 불러왔습니다')는 화면에 실제로 그린 목록일 때만 고른다
 *   (57회차 R57W-1 — 재현: 49회차 판은 그리지 않은 응답도 돌려줘, 뒤 읽기가 실패해 목록이 옛것으로 남았는데 문구는 '다시 불러왔습니다' 였다).
 * @param {ReturnType<typeof roomRequests>} rq  순번표(창마다 하나 — 끊지 않으므로 컨트롤러 없이 만든다)
 * @param {() => Promise<any>} load  요청 하나
 * @param {{ setList:(r:any)=>void, setErr:(e:any)=>void }} io
 */
export async function versionsListLoad(rq, load, { setList, setErr }) {
  const t = rq.begin();
  try { const r = await load(); if (!rq.latest(t)) return null; setList(r); setErr(null); return r; } catch (e) { if (rq.latest(t)) setErr(e); return null; }
}

/**
 * 장비 · 랙 창의 저장을 막을 까닭(순수) — '' 저장해도 됨 · 'noView' 화면 자료가 없음 · 'roomChanged' 창을 연 전산실이 지금 자료의 전산실과 다름
 * (늦게 온 응답 · 목록 변화로 선택 전산실이 바뀐 뒤 그 창으로 다른 전산실의 rev · 랙에 쓰지 않게 — 3회차 점검 화면 1).
 */
export function lostViewReason(view, modal) {
  if (!view) return 'noView';
  if (modal?.roomId && modal.roomId !== view.room?.id) return 'roomChanged';
  return '';
}

/** 장비 · 랙 창에는 연 때의 전산실을 담는다(순수 — 이미 담겼으면 그대로 · 다른 창은 그대로). */
export function modalWithRoom(m, roomId) {
  return m && (m.kind === 'place' || m.kind === 'rack') && !m.roomId ? { ...m, roomId } : m;
}

/**
 * 충돌(409 revConflict) 뒤 안내의 갈래(순수) — 'fresh' 최신을 불러왔다(다시 저장하면 반영) · 'gone' 전산실이 없어졌거나 권한이 없다(404 · 403 — 닫고 새로 고침) ·
 * 'stale' 일시 실패(잠시 뒤 다시).
 */
export function conflictHint(fresh, lastErr) {
  if (fresh) return 'fresh';
  return lastErr?.status === 404 || lastErr?.status === 403 ? 'gone' : 'stale';
}

/**
 * 이름 창(추가 · 이름 바꾸기 · 지우기)이 쓸 대상(순수) — **창을 연 때 담은 대상**이 먼저이고, 없을 때만 지금 자리.
 * 지금 고른 항목으로 쓰면, 늦게 온 추가 응답이 선택을 바꾼 뒤 새 항목이 지워지거나 이름이 바뀐다(3회차 점검 화면 1 · 재현).
 *  · 'site'(데이터센터 추가) → { corpId } · 'room'(전산실 추가) → { siteId } · 'site-edit' · 'room-edit' → { id }(창에 담긴 것만 — 없으면 '' 로 두어 쓰지 않게)
 */
export function nameTarget(modal, at) {
  const m = modal || {}; const a = at || {};
  if (m.kind === 'site') return { corpId: m.corpId || a.corp || '' };
  if (m.kind === 'room') return { siteId: m.siteId || a.site || '' };
  if (m.kind === 'site-edit' || m.kind === 'room-edit') return { id: m.id || '' };
  return {};
}

/**
 * 쓰기가 성공한 뒤의 화면 자료(순수 — 45회차 R45W-1 · 47회차 재설계). 이 화면의 rev 로 쓴 변경이면 새 rev 를 바로 반영한다(점검 C19 — 다시 불러오기 전에 이어서 끌어 놓아도 자기 변경과 충돌하지 않게).
 *   같은 전산실 · 같은 rev 에서 쓴 것일 때만(rev 숫자는 전산실끼리 같을 수 있다 — 되돌리기는 법인의 전산실 전부에 같은 rev 를 준다) · 바뀐 것이 없으면(rev 그대로) 그대로.
 *   값은 바꾸지 않는다 — 값이 옛것인 동안 고치기 창을 잠그는 일은 쓰기 추적표(`writeTracker` · `editOpenBlocked`)가 맡는다(45회차 `valsPending` 표시는 47회차에 그 판정 하나로 옮겼다).
 */
export function viewAfterWrite(view, roomId, baseRev, newRev) {
  if (!view || !roomId || view.room?.id !== roomId) return view;
  if (!Number.isInteger(baseRev) || !Number.isInteger(newRev) || view.rev !== baseRev || newRev === baseRev) return view;
  return { ...view, rev: newRev };
}

/**
 * 쓰기 추적표(47회차 R47W-1 — 구조 재설계). 랙 화면에서 원장으로 가는 쓰기(`/tools/rack/op`)는 **모두** 이것을 지난다 — RackTool 의 run · 판 기록 창의 되돌리기
 *   (배선 시험이 RackTool.jsx 의 `postJson(` 이 이 추적표를 만드는 한 곳뿐인지 센다).
 *   45 · 46 · 47회차에 같은 결함('저장 뒤 고치기 창이 옛 값으로 열린다')이 쓰기 길마다 하나씩 나왔다 — 45 는 응답 뒤 다시 불러오기 전(`valsPending`) · 46 은 응답 전(`busyRoom`) ·
 *   47 은 그 둘을 거치지 않은 판 되돌리기(11-20 부터 — W 재현: 되돌린 뒤 · 되돌리는 동안 연 창이 되돌리기 전 값). 길마다 표시를 붙이지 않고 한 순번으로 비교한다:
 *   - 순번(`now()`)은 쓰기의 시작 · 끝마다 오른다. 전산실 조회는 요청을 **보낼 때**의 순번을 화면 자료에 `readAt` 으로 붙인다(RackTool loadRoom).
 *   - 쓰기의 대상(scope)은 `{ room }`(그 전산실) 또는 `{ corp }`(그 법인 전체 — 판 되돌리기). 대상이 없는 쓰기(데이터센터 · 랙 종류 · 데모 표시)는 잠그지 않는다.
 *   - 값을 바꾼 쓰기(`opChanged` — 성공 · 바뀐 것 있음 · 값을 화면에 먼저 반영하지 않음)만 끝날 때 그 대상의 '끝난 순번' 을 남긴다 — 실패 · 충돌 · 바뀐 것 없음 ·
 *     끌어 놓기(위치를 먼저 반영 — `applied`)는 남기지 않는다.
 *   - `track(scope, fn)` 은 fn 이 끝날 때(충돌 뒤 다시 불러오기까지 — 47회차 R47W-2) 그 쓰기를 '가는 중' 에서 빼고, 같은 동작으로 끝난 순번을 남긴다(사이에 틈이 없다).
 *   그래서 쓰기가 가는 동안 · 끝난 뒤 그보다 먼저 보낸 조회로 받은 자료(늦게 온 옛 조회 포함)는 잠기고, 끝난 뒤 보낸 조회가 오면 풀린다.
 */
export const opChanged = (r, applied = false) => !!r && r.ok !== false && !r.unchanged && !applied;
const scopeKeys = (sc) => [sc?.room ? `room:${sc.room}` : '', sc?.corp ? `corp:${sc.corp}` : ''].filter(Boolean);
export const WRITES_IDLE = Object.freeze({ inflight: Object.freeze([]), done: Object.freeze({}), doubt: Object.freeze({}) });
/**
 * 61회차 — 끝난 순번(`done`) 옆에 **결과를 모르는 쓰기**(던졌고 `writeThrowOutcome` 이 'unknown' — 끊김 · 시한 · 502 · 504)의 끝난 순번(`doubt`)을 따로 남긴다.
 *   성공한 전산실 쓰기는 새 rev 를 화면 자료에 바로 반영하지만(`viewAfterWrite`) 결과를 모르는 쓰기는 rev 를 모른다 — 저장 잠금(`roomRevDoubt`)은 이것을 본다.
 */
export function writesReducer(s, a) {
  if (a?.type === 'begin') return { ...s, inflight: [...s.inflight, { id: a.id, keys: scopeKeys(a.scope) }] };
  if (a?.type !== 'end') return s;
  const w = s.inflight.find((x) => x.id === a.id);
  if (!w) return s;
  const inflight = s.inflight.filter((x) => x.id !== a.id);
  if (!a.changed || !w.keys.length) return { ...s, inflight };
  const done = { ...s.done };
  for (const k of w.keys) done[k] = Math.max(done[k] ?? -1, a.at);
  if (!a.doubt) return { ...s, inflight, done };
  const doubt = { ...(s.doubt || {}) };
  for (const k of w.keys) doubt[k] = Math.max(doubt[k] ?? -1, a.at);
  return { ...s, inflight, done, doubt };
}
/** 추적표 하나 — post(body) 는 실제로 원장에 보내는 함수 · dispatch 는 writesReducer 로 가는 함수(React useReducer). 순번은 렌더와 무관하게 이 안에서 바로 오른다. */
export function writeTracker(post, dispatch) {
  let seq = 0;
  return {
    now: () => seq,
    async track(scope, fn) {
      const id = ++seq;
      dispatch({ type: 'begin', id, scope });
      let changed = false;
      let doubt = false;   // 61회차: 결과를 모르는 쓰기 — rev 도 모른다(저장 잠금 `roomRevDoubt`)
      try {
        return await fn(async (body, { applied = false } = {}) => {
          let r;
          // 59회차 R59W-2(W 재현 · 47회차부터): 던진 쓰기도 결과를 모르면(끊김 · 시한 · 502 · 504) '바꿨을 수 있음' 으로 센다 — 예전엔 값을 바꾸지 않은 것으로 세어
          //   서버가 커밋한 뒤 응답만 잃으면 다시 불러오는 동안 고치기 창이 옛 값으로 열렸다. 거절(`writeThrowOutcome` — 4xx · 쓰기 전에 멈췄다고 밝힌 503)은 그대로 세지 않는다.
          //   화면에 먼저 반영한 쓰기(`applied`)라도 던졌으면 화면은 옛 값이다(반영은 응답을 받은 뒤 — RackTool 끌어 놓기).
          try { r = await post(body); } catch (e) { if (writeThrowOutcome(e) === 'unknown') { changed = true; doubt = true; } throw e; }
          if (opChanged(r, applied)) changed = true;
          return r;
        });
      } finally { dispatch({ type: 'end', id, changed, doubt, at: ++seq }); }
    },
  };
}

/** 부르고 던짐 · 거절을 삼킨다(결과 모름 뒤 다시 읽기 — 실패는 로더가 화면에 적는다). */
const quietly = (f) => { try { return Promise.resolve(f()).catch(() => null); } catch { return Promise.resolve(null); } };
/**
 * 전산실 쓰기 하나 — `RackTool.jsx run` 의 몸통(60회차 구조 재설계: 컴포넌트 안에 있어 시험이 사본 모형으로만 보던 것을 여기로 옮겨 시험이 이 함수를 부른다 — 59 ⑤가 덜 고친 것을 모형이 못 봤다).
 *   ① 몸통 전체가 쓰기 추적표의 한 쓰기(`io.track` — 충돌 뒤 다시 불러오기까지 그 전산실의 쓰기는 '가는 중' · 47회차 R47W-2) · 보내기는 추적표의 post 로만.
 *   ② 409 충돌은 최신을 불러와 창을 닫지 않고 갈래 문구(`conflictHint` — 점검 C20 · 2회차 점검 화면 5) · 그 밖의 서버 거절(본문)은 사유만 · 성공은 새 rev 를 바로(점검 C19 · `viewAfterWrite`).
 *      응답이 왔을 때 그 쓰기를 시작한 창 · 자리를 보고 있을 때만 창 문구 · 알림(1회차 점검 성능 축 · 2회차 반증 C5).
 *   ③ 던졌으면 판정 하나(`writeThrowOutcome`): 거절은 사유만 · 결과 모름은 `writeUnknownText` 로 적고 **추적표가 끝난 뒤** 전산실 · 트리를 다시 읽는다
 *      (몸통 안에서 읽으면 그 조회의 순번이 끝난 순번보다 작아 고치기 창이 잠긴 채 남는다 — 59회차 R59W-3).
 *   ④ 61회차 구조 재설계(60회차 R60W-1 고침이 양쪽으로 어긋났다 — R61W-1 · R61W-2): 저장 잠금(`setBusy`)은 **쓰기 요청 동안만**(추적표가 그 쓰기를 끝낼 때 푼다).
 *      결과를 모르는 쓰기 뒤 옛 rev 로 저장 · 끌어 놓기가 나가지 않게 하는 일은 '요청이 끝났는가' 가 아니라 **'화면 자료가 그 쓰기를 담았는가'** 하나로 판정한다
 *      (`roomRevDoubt` — 추적표의 `doubt` 와 화면 자료의 `readAt`). 60회차 판은 잠금을 다시 읽기 요청의 끝에 묶어 ⓐ 전산실 다시 읽기가 실패하면 잠금이 풀려
 *      열린 창의 저장이 옛 rev 로 나가 자기 저장 때문에 409 가 떴고(R61W-1) ⓑ 화면 자료는 새것인데 목록 읽기가 걸려 있으면 20초 넘게 잠겼다(R61W-2).
 *      다시 읽기는 잠금 밖에서 — 전산실은 기다리지 않고(잠금은 상태가 판정한다) 목록만 기다린다(⑤).
 *   ⑤ 60회차 R60W-2(W 재현 · 그 전부터): 결과 모름 뒤 트리 다시 읽기는 부르는 쪽이 고른다(`reloadTree` — 랙 종류 동작은 53회차 창 잠금을 거는 `typesReloadHold`) —
 *      보통 읽기만 하면 그 읽기가 실패했을 때 랙 종류 창이 쓰기 전 목록으로 지우기 · 추가를 열었다(같은 이름 추가 409). 이 함수는 그 목록 읽기가 끝날 때 돌아온다
 *      (랙 종류 동작의 잠금 `pendingRun` 이 그때까지) — 전산실 읽기는 기다리지 않는다(걸린 전산실 읽기가 랙 종류 창을 잠그지 않게 — 61회차).
 * @param {object} body  보낼 연산
 * @param {{ okText?:string, closeModal?:boolean, roomId?:string, siteId?:string, corpId?:string, applied?:boolean, reloadTree?:(() => Promise<any>)|null }} opts
 * @param {{ track:(scope:object, fn:Function) => Promise<any>, modal:() => any, spot:() => ({ room:string, site:string, corp:string }),
 *           setBusy:Function, setBusyModal:Function, setModalErr:Function, say:Function, setView:Function, setModal:Function,
 *           loadRoom:() => Promise<any>, loadTree:() => Promise<any>, lastRoomErr:() => any }} io
 * @returns {Promise<any>} 성공한 응답(거절 · 실패 · 결과 모름이면 null)
 */
export async function roomWriteRun(body, { okText = '저장했습니다.', closeModal = true, roomId: writeRoom = '', siteId: writeSite = '', corpId: writeCorp = '', applied = false, reloadTree = null } = {}, io) {
  let unknown = false;
  let out = null;
  try {
    out = await io.track({ room: writeRoom }, async (post) => {
      const modalAtStart = io.modal();
      const sameModal = () => io.modal() === modalAtStart;
      const sameRoom = () => spotVisible({ room: writeRoom, site: writeSite, corp: writeCorp }, io.spot());
      io.setBusy(true); io.setBusyModal(modalAtStart); io.setModalErr('');
      try {
        const r = await post(body, { applied });
        if (r?.ok === false) {
          const why = r.reason || '저장하지 못했습니다.';
          if (r.code === 'revConflict') {
            const fresh = await io.loadRoom();
            // 창을 닫지 않는다(입력 유지 — 점검 C20). 최신 배치를 못 불러왔으면 그렇게 말한다(불러온 것처럼 '다시 저장하면 반영' 이라 하지 않는다 — 2회차 점검 화면 5).
            //   전산실이 없어졌거나 권한이 없어졌으면(404 · 403) 다시 저장해도 되지 않는다 — 처음부터 닫고 새로 고치라고 말한다.
            const hint = conflictHint(fresh, io.lastRoomErr());
            if (sameModal()) io.setModalErr(hint === 'fresh' ? `${why} 고친 칸은 그대로 두었습니다 — 다시 저장하면 고친 칸만 반영합니다.` : hint === 'gone' ? `${why} 그런데 이 전산실을 더 불러올 수 없습니다 — 창을 닫고 새로 고친 뒤 다시 하세요.` : `${why} 그런데 최신 배치를 불러오지 못했습니다 — 잠시 뒤 다시 저장하세요(고친 칸은 그대로 두었습니다).`);
            if (sameRoom()) io.say('warn', why);
            return null;
          }
          if (sameModal()) io.setModalErr(why);
          if (sameRoom()) io.say('err', why);
          return null;
        }
        // 이 화면의 rev 로 쓴 변경이 성공했으면 새 rev 를 바로 반영한다(점검 C19) · 값이 옛것인 동안의 잠금은 쓰기 추적표가 맡는다(47회차).
        if (writeRoom) io.setView((v) => viewAfterWrite(v, writeRoom, body?.rev, r?.rev));
        if (closeModal && sameModal()) io.setModal(null);
        if (sameRoom()) io.say('ok', r?.unchanged ? '바뀐 것이 없어 저장하지 않았습니다.' : okText);
        return r;
      } catch (e) {
        const why = failReasonText(e, '저장하지 못했습니다.');
        unknown = writeThrowOutcome(e) === 'unknown';
        const text = unknown ? writeUnknownText(why) : why;
        if (sameModal()) io.setModalErr(text);
        if (sameRoom()) io.say('err', text);
        return null;
      }
    });
  } finally { io.setBusy(false); io.setBusyModal(null); }   // 61회차 ④: 추적표가 그 쓰기를 끝낸(결과 모름이면 `doubt` 를 남긴) 뒤 — 다시 읽기 전에 푼다
  if (unknown) {
    // 읽기 실패는 로더가 화면에 적는다(낡은 화면 띠 · 종류 창 잠금) — 쓰기 결과 글은 그대로. 전산실 읽기는 기다리지 않는다(저장 잠금은 `roomRevDoubt` 가 판정).
    quietly(io.loadRoom);
    await quietly(reloadTree || io.loadTree);
  }
  return out;
}
/**
 * 쓰기가 성공한 뒤 무엇을 다시 읽는가 — **연산마다 하나**(63회차 R63W-1 구조: RackTool 의 쓰기 갈래마다 손으로 적던 다시 읽기를 이 표 하나로).
 *   'room' = 전산실 + 목록(전산실 · 랙 · 장비 · 전산실 이름 · 데모 받아들이기 — 고치기 창 · 저장 잠금(`editOpenBlocked` · `roomRevHold`)을 푸는 읽기가 전산실이다) ·
 *   'tree' = 목록만(데이터센터 · 전산실 추가 · 이름 · 지우기 — 전산실 자료의 rev 를 바꾸지 않는다).
 *   랙 종류(type.*)는 따로(`typesReloadHold` — 51 · 52 · 53회차 창 잠금) · 판 되돌리기는 부모 몸통(`restoredParentRun`)이 'room' 과 같은 다시 읽기를 부른다.
 */
export const RELOAD_AFTER_OP = Object.freeze({
  'place.add': 'room', 'place.update': 'room', 'place.remove': 'room', 'rack.add': 'room', 'rack.update': 'room', 'rack.remove': 'room', 'room.rename': 'room', 'demo.accept': 'room',
  'site.add': 'tree', 'site.rename': 'tree', 'site.remove': 'tree', 'room.add': 'tree', 'room.remove': 'tree',
});
/**
 * 쓰기 뒤 다시 읽기 — 전산실 읽기를 **먼저 띄우고 목록 읽기를 기다리지 않는다**(잠금을 푸는 읽기가 다른 읽기 뒤에 줄 서지 않게 — 61회차 R61W-2 · 62회차 R62W-2 · 63회차 R63W-1:
 *   W 변이 — RackTool 의 `afterRoomWrite` 를 '목록 다음 전산실' 로 바꾸거나 갈래에서 빼도 웹 시험 전량이 통과했고, Chromium 에서 목록 GET 을 붙잡으면 저장 뒤 45초 넘게 잠겼다).
 *   둘 다 끝나면 돌아온다(목록 뒤에 할 일 — 새 항목 고르기 — 이 기다린다). 읽기 실패는 로더가 화면에 적는다(던지지 않는다).
 * @param {'room'|'tree'} kind
 * @param {{ loadRoom:() => Promise<any>, loadTree:() => Promise<any> }} io
 */
export function reloadAfter(kind, io) {
  const room = kind === 'room' ? quietly(io.loadRoom) : null;
  const tree = quietly(io.loadTree);
  return Promise.all([room, tree]);
}
/**
 * 쓰기의 **대상 자리** — 연산마다 하나(64회차 R64W-2 — W 변이 · 47회차부터의 시험 공백: RackTool 이 호출마다 손으로 적던 opts 의 `roomId` · `siteId` · `corpId` 를
 *   10곳에서 빼도 웹 시험 전량이 통과했다 — 그 값이 `roomWriteRun` 의 ① 추적표 대상(`editOpenBlocked` · `roomRevHold` 잠금) ② 새 rev 바로 반영(`viewAfterWrite` — 점검 C19)
 *   ③ 알림 자리 대조(`spotVisible` — 2회차 반증 C5)를 정한다. 빼면 C19 자기 409 · 잠금 풀림 · 다른 자리 알림이 다시 난다(W Chromium: 랙 추가 뒤 끌어 놓기 409)).
 *   [열쇠, 보낼 연산에서 읽을 칸] — 읽을 칸이 있으면 그 값이 대상이고(부르는 쪽이 다른 값을 주면 보내기 전에 던짐), 없으면(장비 · 랙 고치기 · 빼기 — 보낼 연산에 전산실이 없다)
 *   부르는 쪽이 그 rev 를 읽은 화면의 전산실을 준다 — 없으면 보내기 전에 던진다.
 */
export const WRITE_TARGET_OP = Object.freeze({
  'place.add': Object.freeze(['roomId', null]), 'place.update': Object.freeze(['roomId', null]), 'place.remove': Object.freeze(['roomId', null]),
  'rack.update': Object.freeze(['roomId', null]), 'rack.remove': Object.freeze(['roomId', null]), 'rack.add': Object.freeze(['roomId', 'roomId']),
  'room.rename': Object.freeze(['roomId', 'id']), 'room.remove': Object.freeze(['roomId', 'id']), 'demo.accept': Object.freeze(['corpId', 'corpId']),
  'site.add': Object.freeze(['corpId', 'corpId']), 'site.rename': Object.freeze(['siteId', 'id']), 'site.remove': Object.freeze(['siteId', 'id']), 'room.add': Object.freeze(['siteId', 'siteId']),
});
/** 대상 자리를 채운 opts(새 객체) — 표에 없거나 · 대상이 비었거나 · 부르는 쪽 값이 보낼 연산과 다르면 던진다(보내기 전). */
export function writeTargetOpts(body, opts) {
  const t = WRITE_TARGET_OP[body?.op];
  if (!t) throw new Error(`대상 자리 표에 없는 연산입니다: ${String(body?.op)}`);
  const [key, from] = t;
  const given = opts?.[key] == null ? '' : String(opts[key]);
  const own = from ? String(body?.[from] ?? '') : given;
  if (from && given && given !== own) throw new Error(`대상 자리가 보낼 연산과 다릅니다: ${body.op} ${key}`);
  if (!own) throw new Error(`대상 자리 없이 보내지 않습니다: ${body.op} ${key}`);
  return { ...(opts || {}), [key]: own };
}
/**
 * 지우기가 성공한 뒤 그 항목을 목록에서 **내 쓰기 뒤 읽기를 그릴 때까지** 숨긴다(64회차 R64W-1 — W Chromium 재현 · 1차(11-20)부터: 지운 뒤 목록 읽기가 실패하면
 *   지운 전산실이 골라진 채 '+ 랙' · '전산실 이름 · 삭제' 가 열려 있었다 — 저장하면 404 · '다시 시도' 를 누를 때까지). 숨기면 고른 것이 목록에 없어 다음 항목으로 옮겨진다(성공 때와 같은 자리).
 *   기준은 읽기 번호(`latestLoader`) — 실패 뒤 그려지는 밀린 읽기(52회차 R52W-3 `spare` — 쓰기 전에 시작한 읽기)의 목록에서도 숨긴다. 되돌리기로 되살아나면 그 뒤 읽기에서 보인다.
 */
export const HIDE_AFTER_OP = Object.freeze({ 'site.remove': true, 'room.remove': true });
/** 숨김 표(Map: id → 그 쓰기 뒤 읽기 번호)에 하나 더한 새 표 — 이미 그린 번호(`shown`) 이하인 옛 줄은 버린다. */
export function goneAdd(g, id, need, shown) {
  const m = new Map();
  for (const [k, n] of g || []) if (n > shown) m.set(k, n);
  m.set(String(id), need);
  return m;
}
/** 지금 숨길 id 집합 — 그 쓰기 뒤 읽기(`need`)보다 앞 읽기의 목록을 그리고 있을 때만. */
export function goneHidden(g, shown) {
  const s = new Set();
  for (const [k, n] of g || []) if (typesListStale(n, shown)) s.add(k);
  return s;
}
/**
 * 판 되돌리기 성공의 숨김(65회차 R65W-1 — W 재현 · 판 되돌리기 도입(11-20)부터): 되돌리기도 데이터센터 · 전산실을 없애고 되살리는 쓰기다 — 64회차는 지우기 두 연산만 숨겨
 *   되돌리기가 없앤 데이터센터가 목록 읽기 실패 동안 골라진 채 남고 '+ 전산실' 이 404 였다. 서버가 실은 `removedIds` 는 내 쓰기 뒤 읽기(`need`)까지 숨기고,
 *   `revivedIds` 는 숨김에서 뺀다(앞서 지워 숨긴 전산실을 되돌리기가 되살리면 목록 실패 동안에도 보이게 — W 관찰). 글자 id 만 · 개수는 법인 원장 상한까지.
 */
const GONE_IDS_MAX = 6000;   // 서버 법인 원장 상한(데이터센터 1,000 + 전산실 5,000 — versions.js SNAP_CAPS)
const idList = (a) => (Array.isArray(a) ? a.slice(0, GONE_IDS_MAX).filter((x) => typeof x === 'string' && x) : []);
export function goneRestore(g, { removedIds, revivedIds } = {}, need, shown) {
  const m = new Map();
  for (const [k, n] of g || []) if (n > shown) m.set(k, n);
  for (const id of idList(revivedIds)) m.delete(id);
  for (const id of idList(removedIds)) m.set(id, need);
  return m;
}
/** 새 항목을 고르는 연산 — 다시 읽은 목록이 그 항목을 담았을 때만 `after`(64회차 R64W-1). */
const NEW_ITEM_LIST = Object.freeze({ 'site.add': 'sites', 'room.add': 'rooms' });
/**
 * 쓰기 하나 + 성공 뒤 다시 읽기 — RackTool 의 랙 종류 밖 모든 쓰기가 지난다(63회차 R63W-1 — 시험이 이 함수를 부르고, 배선 시험이 RackTool 에 다른 길이 없음을 본다).
 *   다시 읽기는 연산 표(`RELOAD_AFTER_OP`)가 정한다 — 표에 없는 연산은 보내지 않고 던진다(새 연산이 다시 읽기 없이 들어오지 않게).
 *   `before(r)` — 다시 읽기 앞(내 쓰기를 화면에 먼저 반영 · 선택 옮기기 — 다시 읽은 자료 위에 옛 반영이 얹히지 않게) · `after(r, tree)` — 다시 읽기 뒤(새 항목 고르기 —
 *   **목록 읽기가 성공하고 그 목록이 새 항목을 담았을 때만** · 64회차 R64W-1). 대상 자리는 `writeTargetOpts`(64회차 R64W-2) · 지우기는 `io.hide`(그 항목을 내 쓰기 뒤 목록까지 숨김).
 *   실패 · 거절 · 결과 모름이면(`run` 이 null) 다시 읽지 않는다 — 결과 모름 뒤 다시 읽기는 `roomWriteRun` 이 한다(59회차 R59W-3).
 * @param {object} body
 * @param {object} opts  `roomWriteRun` 의 opts 그대로
 * @param {{ before?:((r:any) => void)|null, after?:((r:any, tree:any) => void)|null }} steps
 * @param {{ run:(body:object, opts:object) => Promise<any>, loadRoom:() => Promise<any>, loadTree:() => Promise<any>, hide?:(id:string, need:number) => void, treeSeqNow?:() => number }} io
 */
export async function writeThenReload(body, opts, { before = null, after = null } = {}, io) {
  const kind = RELOAD_AFTER_OP[body?.op];
  if (!kind) throw new Error(`다시 읽기 표에 없는 연산입니다: ${String(body?.op)}`);
  const o = writeTargetOpts(body, opts);   // 대상 자리(64회차 R64W-2) — 보내기 전에 던진다
  const hide = !!HIDE_AFTER_OP[body.op];
  if (hide && (typeof io.hide !== 'function' || typeof io.treeSeqNow !== 'function')) throw new Error(`지운 항목을 숨길 배선이 없습니다: ${body.op}`);
  const r = await io.run(body, o);
  if (!r) return r;
  if (before) before(r);
  const reload = reloadAfter(kind, io);
  if (hide) io.hide(String(body.id), io.treeSeqNow());   // 방금 띄운 목록 읽기의 번호 — 그 읽기(또는 그 뒤)를 그릴 때까지 숨긴다(64회차 R64W-1)
  const [, tree] = await reload;
  // 목록 읽기가 실패했거나(null) 새 항목을 담지 않았으면 고르지 않는다 — 옛 목록에는 새 항목이 없어 선택이 관계없는 첫 항목으로 튀었다(64회차 R64W-1)
  const list = NEW_ITEM_LIST[body.op];
  if (after && tree && (!list || (tree[list] || []).some((x) => x?.id === r.id))) after(r, tree);
  return r;
}
/**
 * 판 되돌리기 성공의 부모 몸통(판 기록 창 `onRestored` — 63회차 R63W-1: RackTool 안에 있어 시험이 글자 확인만 했고 그 앞에 '목록 다시 읽기' 를 끼운 변이(R62W-2 와 같은 꼴)가 살아남았다).
 *   ① 신호(그 사이 다시 연 판 기록 창도 목록을 다시 읽게 — 49회차 R49W-3 ② · 되돌린 창 자신은 빼고 — 57회차 R57W-1)
 *   ② 그 법인을 보고 있으면(48회차 R48W-3) 연 창이 아직 그 창이면 닫고 알린다 ③ 본문 다시 읽기('room' — 전산실을 먼저 · 목록을 기다리지 않음)
 *   ④ 되돌리기가 없앤 · 되살린 데이터센터 · 전산실의 숨김(`changed` — 서버 응답의 removedIds · revivedIds · 65회차 R65W-1) — 다시 읽기를 시작한 뒤의 목록 읽기 번호로.
 * @param {{ text:string, forCorp:string, from:any, changed?:{ removedIds?:string[], revivedIds?:string[] }|null }} a
 * @param {{ signal:(corp:string, from:any) => void, corpNow:() => string, closeIfOpen:() => void, say:Function, loadRoom:() => Promise<any>, loadTree:() => Promise<any>, regone:(changed:object, need:number) => void, treeSeqNow:() => number }} io
 */
export async function restoredParentRun({ text, forCorp, from, changed = null }, io) {
  io.signal(forCorp, from);
  if (spotVisible({ corp: forCorp }, { corp: io.corpNow() })) { io.closeIfOpen(); io.say('ok', text); }
  const reload = reloadAfter('room', io);
  // 65회차 R65W-1: 되돌리기가 없앤 데이터센터 · 전산실은 이 다시 읽기(그 번호 — 다시 읽기를 시작한 뒤에 읽는다)가 그릴 때까지 숨기고 되살린 것은 숨김에서 뺀다(`goneRestore`)
  if (changed) io.regone(changed, io.treeSeqNow());
  await reload;
}
/**
 * 판 되돌리기 실패의 부모 몸통(`onFailed`) — 신호 · 시작한 창이 사라졌고 그 법인을 보고 있을 때만 알림 줄(49회차 R49W-3) ·
 * 결과를 모르는 실패면 본문도 다시 읽는다(58회차 — 서버는 되돌렸을 수 있다 · 'room' 같은 순서).
 * @param {{ text:string, forCorp:string, alive:boolean, from:any, unknown:boolean }} a
 */
export async function restoreFailedParentRun({ text, forCorp, alive, from, unknown }, io) {
  io.signal(forCorp, from);
  if (restoreFailNotice(alive, forCorp, io.corpNow())) io.say('err', restoreFailNoticeText(text, unknown));
  if (unknown) await reloadAfter('room', io);
}
/**
 * 고치기 창(창을 연 때의 값과 달라진 칸만 보내는 창 — 랙 고치기 · 장비 고치기)을 지금 열면 낡은 값으로 열리는가 — 그동안 두 단추를 잠근다(47회차 — 판정은 이것 하나).
 *   ① 이 전산실 · 이 법인으로 가는 쓰기가 아직 가는 중(저장 중 창을 닫고(2회차 점검 화면 3 — 허용) 다시 열 수 있다 — 46회차 R46W-1)
 *   ② 화면 자료를 읽으려고 보낸 뒤(`readAt`)에 끝난 쓰기가 값을 바꿨다(다시 불러오기 전 — 45회차 R45W-1 · 판 되돌리기 — 47회차 R47W-1)
 *   다른 전산실 · 다른 법인 · 대상 없는 쓰기는 잠그지 않는다(그 창의 저장은 '앞 저장을 기다리는 중…' 으로 따로 잠긴다).
 */
export function editOpenBlocked(view, writes = WRITES_IDLE) {
  if (!view) return false;
  const keys = scopeKeys({ room: view.room?.id, corp: view.corp?.id });
  if ((writes?.inflight || []).some((w) => w.keys.some((k) => keys.includes(k)))) return true;
  const at = Number.isInteger(view.readAt) ? view.readAt : -1;
  return keys.some((k) => (writes?.done?.[k] ?? -1) > at);
}
/**
 * 전산실 저장(rev 를 싣는 쓰기 — 장비 · 랙 창의 저장 · 빼기 · 지우기 · 끌어 놓기)을 지금 보내면 **화면 자료의 rev 가 낡았을 수 있는가**(61회차 구조 재설계 — 판정은 이것 하나).
 *   ① 이 전산실 · 이 법인으로 가는 쓰기가 아직 가는 중(판 되돌리기는 저장 잠금 `busy` 를 쥐지 않는다)
 *   ② 화면 자료를 읽으려고 보낸 뒤(`readAt`)에 **결과를 모르는** 쓰기가 끝났다(`doubt` — 서버가 커밋했으면 rev 가 바뀌었다)
 *   ③ 화면 자료를 읽으려고 보낸 뒤에 이 법인 전체 쓰기(판 되돌리기)가 값을 바꿨다 — 되돌리기는 법인의 전산실 전부의 rev 를 바꾸는데 화면 자료에 반영하지 않는다
 *   성공한 전산실 쓰기는 잠그지 않는다 — 새 rev 를 화면 자료에 바로 반영한다(`viewAfterWrite` · 점검 C19 — 다시 불러오기 전에 이어서 끌어 놓을 수 있다).
 *   고치기 창 잠금(`editOpenBlocked` — 값이 낡았는가)과 다른 점이 그것이다. 풀림은 그 쓰기 뒤에 보낸 전산실 조회가 화면 자료를 바꿀 때 — 요청이 끝났는지가 아니라
 *   **화면 자료가 그 쓰기를 담았는지**로 판정한다(60회차 판은 잠금을 다시 읽기 요청의 끝에 묶어 실패하면 일찍 풀리고(R61W-1) 목록 읽기가 걸리면 늦게 풀렸다(R61W-2)).
 */
export function roomRevDoubt(view, writes = WRITES_IDLE) {
  if (!view) return false;
  const keys = scopeKeys({ room: view.room?.id, corp: view.corp?.id });
  if ((writes?.inflight || []).some((w) => w.keys.some((k) => keys.includes(k)))) return true;
  const at = Number.isInteger(view.readAt) ? view.readAt : -1;
  const corpKey = view.corp?.id ? `corp:${view.corp.id}` : '';
  return keys.some((k) => (writes?.doubt?.[k] ?? -1) > at) || (!!corpKey && (writes?.done?.[corpKey] ?? -1) > at);
}
/**
 * 그 잠금의 사유(순수 — 61회차): '' 잠그지 않음 · 'writing' 이 전산실 · 법인으로 가는 쓰기가 가는 중 · 'loading' 다시 불러오는 중(또는 곧 부른다) ·
 * 'failed' 다시 불러오지 못했다(화면 자료의 `staleErr` · 지금 읽는 중이 아님 — 창 안에 사유와 '다시 시도').
 * @param {object|null} view  @param {object} writes  @param {boolean} loading  전산실 조회가 가는 중인가(RackTool `loadingRoom`)
 */
export function roomRevHold(view, writes = WRITES_IDLE, loading = false) {
  if (!roomRevDoubt(view, writes)) return '';
  const keys = scopeKeys({ room: view.room?.id, corp: view.corp?.id });
  if ((writes?.inflight || []).some((w) => w.keys.some((k) => keys.includes(k)))) return 'writing';
  return view.staleErr && !loading ? 'failed' : 'loading';
}
/** 장비 · 랙 · 이름 창의 저장 단추 글(61회차 — 컴포넌트 안 글이던 것을 시험이 닿게 옮겼다): 이 창의 저장 · 다른 저장 · rev 를 모르는 동안(`roomRevHold`). */
export function saveButtonText(busy, saving, hold = '') {
  if (saving) return '저장 중…';
  if (busy || hold === 'writing') return '앞 저장을 기다리는 중…';
  if (hold === 'loading') return '다시 불러오는 중…';
  if (hold === 'failed') return '다시 불러온 뒤 저장';
  return '저장';
}
/** 장비 · 랙 창 안의 잠금 안내(61회차 R61W-1 — 본문의 낡은 띠는 창의 덮개 아래라 읽을 수 없었다). 'writing' 은 단추 글로 충분해 없다. */
export function revHoldNoteText(hold, why = '') {
  if (hold === 'loading') return '방금 바뀐 이 전산실을 다시 불러오는 중입니다 — 끝나면 저장할 수 있습니다.';
  if (hold === 'failed') return `방금 바뀐 이 전산실을 다시 불러오지 못했습니다${why ? `(${why})` : ''} — 다시 불러온 뒤 저장할 수 있습니다.`;
  return '';
}
/** 끌어 놓기를 받지 않을 때 알림 줄 글(61회차 — 저장 잠금 `busy` 와 rev 잠금을 한 곳에서). '' 이면 놓아도 된다. */
export function dropBlockText(busy, hold = '') {
  if (busy || hold === 'writing') return '앞 변경을 저장하는 중입니다 — 끝난 뒤 다시 놓으세요.';
  if (hold === 'loading') return '방금 바뀐 이 전산실을 다시 불러오는 중입니다 — 끝난 뒤 다시 놓으세요.';
  if (hold === 'failed') return '방금 바뀐 이 전산실을 다시 불러오지 못했습니다 — ‘다시 시도’ 로 불러온 뒤 다시 놓으세요.';
  return '';
}
export const EDIT_PENDING_TEXT = '방금 저장한 변경을 반영하는 중입니다 — 끝나면 열 수 있습니다.';
/** 고치기 단추의 속성 — 잠금(`lockedButtonProps`)과 잠금 사유(title)를 한 곳에서(46회차 R46W-2: '랙 고치기' 의 사유 title 은 지워도 잡는 시험이 없었다 — 두 단추가 이 함수를 쓴다). */
export const editButtonProps = (locked, onClick, style) => ({ ...lockedButtonProps(locked, onClick, style), title: locked ? EDIT_PENDING_TEXT : undefined });

/**
 * 끌어 놓기 성공을 화면에 먼저 반영한다(순수) — 그 장비의 랙 · 시작 U 를 바꾸고, 랙을 건너 옮겼으면 두 랙의 머리 합계를 ‘낡음’(totalsStale)으로 표시한다
 * (합계는 서버가 계산한 값이라 다시 불러올 때까지 옛 값이다 — 2회차 반증 C6). 같은 랙 안이면 그 랙에 반깊이 장비가 있을 때만 표시한다. 다른 전산실의 자료 · 없는 장비는 그대로.
 */
export function viewAfterMove(view, roomId, placeId, rackId, uStart) {
  if (!view || view.room?.id !== roomId) return view;
  const cur = (view.places || []).find((p) => p.id === placeId);
  if (!cur) return view;
  // 같은 랙 안에서 옮겨도, 그 랙에 반깊이(앞 · 뒤) 장비가 있으면 사용 U 가 바뀔 수 있다(앞 · 뒤가 같은 U 면 한 번만 센다 — 4회차 점검 정확성 3).
  const halfIn = (view.places || []).some((p) => p.rackId === rackId && (p.face || 'full') !== 'full');
  const touched = cur.rackId !== rackId ? new Set([cur.rackId, rackId]) : (halfIn ? new Set([rackId]) : null);
  return {
    ...view,
    places: view.places.map((p) => (p.id === placeId ? { ...p, rackId, uStart } : p)),
    racks: touched ? (view.racks || []).map((k) => (touched.has(k.id) ? { ...k, totalsStale: true } : k)) : view.racks,
  };
}

/**
 * 랙 하나에 그릴 끌기 표시(순수) — 편집 중일 때만: 이 랙의 놓기 미리 보기(`pv`)와 흐리게 그릴 끌던 장비 id(`dragId`).
 * 38회차 R38W-1(재현 · 11-26 '낡음 표시는 화면 자료에' 부터): 끄는 도중 편집이 잠기면(저장 뒤 다시 불러오기 실패 — 낡은 화면 · 권한 회수) 끌기 · 놓기 손잡이가
 *   떨어져 dragend 를 받지 못했고, 미리 보기 상자 · 초록 테두리 · 흐린 장비는 편집 여부와 상관없이 그려져 '다시 시도' · 면 바꾸기 · '편집 끝내기' 뒤에도 남았다.
 *   그리기는 편집 여부로 거르고, 상태 자체는 편집이 잠기는 순간 비운다(`RackTool.jsx` — 다시 열려도 옛 끌기가 되살아나지 않게).
 */
/**
 * 끌어 놓기 상태(끄는 것 `info` · 미리 보기 `preview`)의 전이 — 순수(39회차 R39W-1: 끝내기 · 편집 잠김이 미리 보기까지 비우는지를 컴포넌트 밖에서 시험한다 —
 *   38회차는 `drag.end()` 를 부르는지만 고정해, 끝내기가 끄는 것만 비우고 미리 보기를 남기는 변이가 살아남았다(다시 열린 화면에 옛 'U25 에 놓기' 가 되살아남 — W Chromium 재현)).
 *  · start — 새로 끄는 것 · 미리 보기는 비운다(앞 끌기의 미리 보기를 잇지 않는다)
 *  · end — 둘 다 비운다(놓기 · dragend · 편집이 잠김 — `RackTool.jsx` 효과)
 *  · over — 후보(cand)가 지금 미리 보기와 다를 때만 바꾼다(같으면 같은 상태)
 *  · leave — 그 랙의 미리 보기만 비운다 · room — 전산실을 바꾸면 미리 보기만 비운다(끄는 것은 dragend 가 비운다)
 */
export const DRAG_IDLE = Object.freeze({ info: null, preview: null });
/** 미리 보기 둘이 같은 자리 · 같은 판정인가(끌어 놓기 중 dragover 마다 다시 그리지 않게 — 랙 · 시작 U · 놓을 수 있음). */
export function samePreview(a, b) {
  return !!a && !!b && a.rackId === b.rackId && a.uStart === b.uStart && a.ok === b.ok;
}
export function dragReducer(state, action) {
  const s = state || DRAG_IDLE;
  switch (action?.type) {
    case 'start': return { info: action.info || null, preview: null };
    case 'end': return s.info || s.preview ? DRAG_IDLE : s;
    case 'over': return action.cand && !samePreview(s.preview, action.cand) ? { ...s, preview: action.cand } : s;
    case 'leave': return s.preview && s.preview.rackId === action.rackId ? { ...s, preview: null } : s;
    case 'room': return s.preview ? { ...s, preview: null } : s;
    default: return s;
  }
}

/**
 * 이 화면의 장비 끌기 표식(41회차 R41W-1 — W Chromium 재현 · 1차 11-20 부터: 끄는 도중 끌던 단추가 화면에서 빠지면(앞 놓기의 저장이 끝나 장비가 다른 랙으로 다시 그려짐 ·
 *   다시 불러오기) React 는 dragend 를 받지 못해 끄는 것 · 미리 보기가 남았고, 그 뒤 **바깥 끌기**(링크 · 글 · 파일)를 랙에 놓으면 남은 상태로 판정해 그 장비를 옮겨 저장했다).
 *   끌기를 시작할 때 끌기마다 다른 형식(`RACK_DRAG_TYPE` + 토큰)을 dataTransfer 에 싣고, 랙은 그 형식이 지금 끌기에 있을 때만 받는다(dragover 에서도 형식 이름은 읽힌다).
 *   형식 이름은 브라우저가 소문자로 바꾸므로 토큰은 소문자 · 숫자뿐.
 */
export const RACK_DRAG_TYPE = 'application/x-dvc-rack-';
let dragSeq = 0;
export function newDragToken() {
  dragSeq += 1;
  return `${dragSeq.toString(36)}r${Math.floor(Math.random() * 0x7fffffff).toString(36)}`;
}
/** 끌기를 시작할 때 dataTransfer 에 싣는다 — 글(text/plain)과 이 끌기의 표식. 돌려주는 값 = 실은 토큰(싣지 못하면 '' — 그 끌기는 예전 판정). */
export function markDragData(dt, plain, { move = false } = {}) {
  if (!dt) return '';
  if (move) { try { dt.effectAllowed = 'move'; } catch { /* */ } }
  try { dt.setData('text/plain', String(plain ?? '')); } catch { /* */ }
  const tok = newDragToken();
  try { dt.setData(RACK_DRAG_TYPE + tok, '1'); } catch { return ''; }
  return tok;
}
/**
 * 지금 끌기(dragover · drop 의 `dataTransfer.types`)가 이 화면이 시작한 그 끌기인가 — 끄는 것이 없으면 아니다 · 표식을 싣지 못한 끌기(`token` 없음)는 예전처럼 받는다.
 * 아니면 랙은 미리 보기를 그리지 않고 놓아도 쓰지 않는다(남은 끄는 것은 그 자리에서 비운다 — `RackTool.jsx`).
 */
export function ownsDrag(info, types) {
  if (!info) return false;
  if (!info.token) return true;
  if (!types) return false;
  const want = RACK_DRAG_TYPE + info.token;
  for (const t of Array.from(types)) if (t === want) return true;
  return false;
}
/**
 * 끝 신호를 끝내 받지 못한 끌기를 비울 포인터 움직임인가 — 끄는 동안에는 포인터 사건이 오지 않고(Chromium 실측 — 41회차) 와도 단추를 누른 채라 `buttons` 가 0 이 아니다.
 * 단추가 빠진 뒤 그 노드에도 dragend 를 주지 않는 브라우저의 마지막 그물(Chromium 은 노드에 단 처리기가 받는다 — `RackTool.jsx drag.begin`).
 */
export function pointerEndsDrag(e) {
  return !!e && e.buttons === 0;
}

/**
 * 끌어 놓기로 화면에 먼저 반영해 합계가 옛 값인 랙 · 사용 U 타일의 안내(39회차 R39W-3 — W Chromium 재현 · 11-26 2회차 C6 합계 낡음 × B-3 낡은 화면 잠금부터):
 *   놓은 뒤 다시 불러오기가 실패하면(낡은 화면 · `staleErr`) 아무것도 불러오지 않는데 '다시 불러오는 중…' 이 '다시 시도' 가 성공할 때까지 남았다.
 */
export function staleTotalsNote(view) {
  return view?.staleErr ? '다시 불러오지 못함' : '다시 불러오는 중…';
}

export function dragMarks(edit, drag, preview, rackId) {
  if (!edit) return { pv: null, dragId: '' };
  return { pv: preview && preview.rackId === rackId ? preview : null, dragId: drag?.type === 'place' && drag.id != null ? String(drag.id) : '' };
}

/** 이력 action → 글자. */
export const ACTION_LABEL = Object.freeze({
  'site.add': '데이터센터 추가', 'site.rename': '데이터센터 이름 변경', 'site.remove': '데이터센터 삭제',
  'room.add': '전산실 추가', 'room.rename': '전산실 이름 변경', 'room.remove': '전산실 삭제',
  'rack.add': '랙 추가', 'rack.update': '랙 수정', 'rack.remove': '랙 삭제',
  'place.add': '장비 놓기', 'place.move': '장비 옮기기', 'place.update': '장비 정보 수정', 'place.remove': '장비 빼기',
  'version.restore': '판 되돌리기', 'version.baseline': '기준 판(판 기록 시작)',
  'demo.seed': '데모(mock) 자료 넣기', 'demo.accept': '데모 표시 지우기(실제 자료로 받아들임)',
});

/** 데모(mock) 때 넣고 아직 사람이 고치지 않은 것의 묶음별 개수 → 글('장비 3대 · 랙 1개 …' — 0 은 뺀다). 없으면 ''. */
const DEMO_PARTS = [['places', '장비', '대'], ['racks', '랙', '개'], ['rooms', '전산실', '곳'], ['sites', '데이터센터', '곳']];
const demoCountOf = (x) => DEMO_PARTS.filter(([k]) => Number(x?.[k]) > 0).map(([k, label, unit]) => `${label} ${Number(x[k])}${unit}`).join(' · ');
/**
 * 실서비스 원장에 데모(mock) 때 넣은 자료가 남은 법인 안내(순수 — 2026-12-03 반증 D5 · 2026-12-04 19회차 W19-2 · W19-7 · 20회차 R20W-1 · R20W-6 — 서버 `demoLeft`:
 * 보이는 법인 · 묶음별 개수만 { corpId, places, racks, rooms, sites }).
 * 실서비스 정리는 사람 손이 닿은 법인을 통째로 남긴다(사람 자료를 지우지 않는다) — 그 법인에 데모 자료가 섞여 있음을 밝힌다. 지금 법인을 앞에, 나머지는 이름 · 개수로(5곳까지).
 * 정리 방법은 **법인마다 그 법인 쓰기 권한(`corps[].writable`)으로** 말한다 — 지금 법인은 '이 법인', 다른 법인은 이름으로(20회차 R20W-6: 지금 법인에 없을 때도 '이 법인' 이라 했고,
 * 지금 법인이 읽기 전용이면 고칠 수 있는 다른 법인이 있어도 '고칠 수 없습니다' 로 끝났다).
 * `accept` = '실제 자료로 받아들이기' 단추를 둘 법인(지금 법인이 남은 법인이고 쓰기 가능할 때만 — 다른 법인은 그 법인을 고른 뒤).
 * @returns {{text:string, accept:{corpId:string,name:string}|null}|null}
 */
export function demoNoticeOf(demoLeft, corps, corpId = '') {
  const list = (Array.isArray(demoLeft) ? demoLeft : []).filter((x) => x && x.corpId && demoCountOf(x));
  if (!list.length) return null;
  const corpOf = (id) => (corps || []).find((c) => c.id === id);
  const name = (id) => corpOf(id)?.name || id;
  const writable = (id) => !!corpOf(id)?.writable;
  const names = (xs) => `${xs.slice(0, 5).map((x) => name(x.corpId)).join(' · ')}${xs.length > 5 ? ` 외 ${xs.length - 5}곳` : ''}`;
  const mine = list.find((x) => x.corpId === corpId) || null;
  const others = list.filter((x) => x !== mine);
  const parts = [];
  if (mine) parts.push(`이 법인(${name(mine.corpId)}) 원장에 데모(mock) 때 넣은 자료가 남아 있습니다: ${demoCountOf(mine)}.`);
  if (others.length) {
    const shown = others.slice(0, 5).map((x) => `${name(x.corpId)}(${demoCountOf(x)})`).join(' · ');
    parts.push(`${mine ? '다른 법인에도 남아 있습니다' : '데모(mock) 때 넣은 자료가 남은 법인'}: ${shown}${others.length > 5 ? ` 외 ${others.length - 5}곳` : ''}.`);
  }
  parts.push('실서비스로 바뀔 때 사람이 고친 법인은 사람 자료를 지우지 않으려고 자동으로 걷어 내지 않았습니다. 화면에서 ‘데모’ 표시가 붙은 것입니다.');
  const mineRw = !!mine && writable(mine.corpId);
  const otherRw = others.filter((x) => writable(x.corpId));
  const otherRo = others.filter((x) => !writable(x.corpId));
  // 이 법인을 못 고치면 그 말을 먼저 — 고치는 방법은 그 뒤에 고칠 수 있는 다른 법인 몫으로 읽히게(20회차 Chromium: 방법이 앞에 오면 이 법인에 하라는 말로 읽혔다)
  if (mine && !mineRw) parts.push('이 계정은 이 법인 원장을 고칠 수 없습니다 — 정리는 이 법인 원장을 고칠 수 있는 관리자에게 요청하세요.');
  if (mineRw || otherRw.length) {
    parts.push('쓰지 않는 것은 지우고, 실제 것이면 실제 값으로 고치면(장비는 이름 · 시리얼 · 모델 · 종류 · 추가 시리얼, 랙 · 전산실 · 데이터센터는 이름) 표시가 빠집니다.'
      + ' 값이 이미 실제와 같으면 ‘실제 자료로 받아들이기’ 로 그 법인의 표시를 한 번에 지웁니다(원장 내용은 바뀌지 않습니다).');
  }
  if (otherRw.length) parts.push(`${names(otherRw)} 은(는) 그 법인을 고른 뒤 정리하거나 받아들이세요.`);
  if (otherRo.length) parts.push(`${names(otherRo)} 은(는) 이 계정이 고칠 수 없습니다 — 그 법인 원장을 고칠 수 있는 관리자에게 요청하세요.`);
  return { text: parts.join(' '), accept: mineRw ? { corpId: mine.corpId, name: name(mine.corpId) } : null };
}
/** 안내 글만(`demoNoticeOf(...).text` — 없으면 ''). */
export const demoLeftText = (demoLeft, corps, corpId = '') => demoNoticeOf(demoLeft, corps, corpId)?.text || '';
/** '실제 자료로 받아들이기' 확인 글(순수). */
//   31회차 R31W-4(그 전부터): 이름에 이미 '법인' 이 붙은 표시 이름(‘Ashburn 법인’)이면 ‘Ashburn 법인’ 법인 원장 처럼 겹쳤다 — 이름 뒤에 '법인' 을 덧붙이지 않는다(이름이 비면 '이 법인').
const demoCorpRef = (name) => (String(name ?? '').trim() ? `‘${name}’` : '이 법인');
export const demoAcceptConfirmText = (name) => `${demoCorpRef(name)} 원장의 데모(mock) 표시를 모두 지울까요? 원장 내용(이름 · 시리얼 · 배치)은 바뀌지 않고, 그 법인 자료는 실제 자료로 남습니다(실서비스 정리 대상에서도 빠집니다). 되돌릴 수 없습니다.`;
/** '실제 자료로 받아들이기' 뒤 알림 글(순수 — 31회차 R31W-4: 이름을 두 번 · '법인' 을 겹쳐 쓰지 않는다). */
export const demoAcceptDoneText = (name) => `${demoCorpRef(name)}의 데모 표시를 지웠습니다 — 실제 자료로 받아들였습니다.`;
/**
 * 상세 칸 데모 장비 안내를 '고치는 법' 으로 쓸까(순수 — 20회차 R20W-3: 화면은 `view.canEdit`(낡은 화면이면 꺼짐)를, 위 안내 줄은 `corps[].writable` 을 봐
 * 같은 계정 · 같은 법인에 서로 다른 말을 했다). 그 장비의 법인 쓰기 권한 하나로 — 낡은 화면은 편집 잠금이 따로 밝힌다.
 */
export const demoFixable = (corps, corpId) => !!(corps || []).find((c) => c.id === corpId)?.writable;
/** 상세 칸의 데모 장비 안내(장비 하나 — 반증 2차 N1 · 20회차 R20W-10: 표시는 영구로 지워지지 않는다 — 되돌리면 다시 붙는다). */
export const DEMO_PLACE_NOTE = '데모(mock) 때 자동으로 넣은 장비입니다. 실제 장비가 아니면 빼세요. 실제 장비면 이름 · 시리얼 · 모델 · 종류 · 추가 시리얼(있으면)을 실제 값으로 고치면 표시가 빠집니다'
  + '(자리 · 높이 · 면 · 메모 · 전력 · 무게만 바꾸면 남고, 넣은 값으로 되돌리거나 판을 되돌리면 다시 붙습니다). 값이 이미 실제와 같으면 위 안내 줄의 ‘실제 자료로 받아들이기’ 를 쓰세요.';
export const DEMO_PLACE_NOTE_RO = '데모(mock) 때 자동으로 넣은 장비입니다(실제 장비가 아닐 수 있습니다). 이 계정은 이 법인 원장을 고칠 수 없습니다 — 정리는 이 법인 원장을 고칠 수 있는 관리자에게 요청하세요.';

/**
 * 서버 목록 재료를 다 읽지 못한 이유(순수 — 20회차 R20S-3: iDRAC 등록부만이 아니다 — 수집 서버 목록 · 엣지가 보낸 서버 목록(포탈이 켜진 뒤 아직 받지 못함) ·
 * 스캔 대역 · 법인 할당 · vCenter 첫 수집). 서버가 `registryGaps`(글 배열)를 싣는다 — 없으면(옛 서버) iDRAC 등록부.
 */
export function registryGapsText(view) {
  const g = (Array.isArray(view?.registryGaps) ? view.registryGaps : []).filter((x) => typeof x === 'string' && x);
  return g.length ? g.join(' · ') : 'iDRAC 등록부';
}
/** 등록부(서버 목록 재료) 못 읽음 안내 줄. */
export const registryUnreadableText = (view) => `서버 목록 재료(${registryGapsText(view)})를 다 읽지 못해 서버의 iDRAC 연결 · 상태와 미배치 서버를 가를 수 없습니다 — 이어지지 않은 서버는 ‘못 읽음’, 미배치 수는 ‘—’ 로 보입니다. 원장(랙 · 장비 배치)은 그대로입니다.`;
/** 미배치 타일 부제 · 미배치 칸 · 상세 칸(연결 여부를 가를 수 없음) 글. */
export const UNPLACED_UNKNOWN_SUB = '서버 목록 재료를 다 읽지 못함';
export const UNPLACED_UNKNOWN_TEXT = '서버 목록 재료를 다 읽지 못해 미배치 서버를 셀 수 없습니다 — 위 안내 줄의 이유가 풀리면 새로 고침 하세요.';
export const LINK_UNKNOWN_TEXT = '서버 목록 재료(iDRAC 등록부 등)를 다 읽지 못해 이 서비스 태그의 서버와 이어졌는지 가를 수 없습니다(‘연결 안 됨’ 이 아닙니다) — 다시 읽을 수 있게 되면 새로 고침 하세요.';

const DIFF_PARTS = [
  ['site', '데이터센터'], ['room', '전산실'], ['rack', '랙'], ['place', '장비'],
];
/** 판 차이 개수 → 한 줄 글(0 인 항목은 뺀다). 바뀐 것이 없으면 '바뀐 것 없음'. */
export function diffCountText(c) {
  if (!c) return '—';
  const out = [];
  for (const [k, label] of DIFF_PARTS) {
    const bits = [];
    if (c[`${k}Add`]) bits.push(`추가 ${c[`${k}Add`]}`);
    if (c[`${k}Remove`]) bits.push(`삭제 ${c[`${k}Remove`]}`);
    if (k === 'place' && c.placeMove) bits.push(`이동 ${c.placeMove}`);
    if (c[`${k}Change`]) bits.push(`수정 ${c[`${k}Change`]}`);
    if (bits.length) out.push(`${label} ${bits.join(' · ')}`);
  }
  return out.length ? out.join(' / ') : '바뀐 것 없음';
}
export const DIFF_OP_LABEL = Object.freeze({ add: '추가', remove: '삭제', move: '이동', change: '수정' });
export const DIFF_TYPE_LABEL = Object.freeze({ site: '데이터센터', room: '전산실', rack: '랙', place: '장비' });
const FIELD_LABEL = { kind: '종류', label: '이름', model: '모델', serial: '시리얼', extraSerials: '추가 시리얼', note: '메모', ratedW: '정격 전력', opW: '운전 전력', weightKg: '무게', name: '이름', row: '줄', typeId: '랙 종류', heightU: '높이', role: '용도', pduA: 'PDU A', pduB: 'PDU B', roomId: '전산실', siteId: '데이터센터' };
// 바뀐 칸이 하나도 없이 온 '수정' 항목 = 이 계정에 보이지 않는 칸(메모 — 관리자 전용)만 바뀐 변경이다(서버가 그 칸 이름을 빼고 보낸다).
export const fieldsText = (fields) => ((fields || []).length ? fields.map((f) => FIELD_LABEL[f] || f).join(' · ') : '이 계정에 보이지 않는 칸');

/**
 * 판 기록 창 '되돌리면 바뀌는 것' 자리에 미리 보기가 없을 때의 글(순수) — 조회 계정에는 서버가 싣지 않고(관리자에게만), 관리자에게 없으면 지금 원장과 비교하지 못한 것이다.
 * 예전엔 둘 다 '—' 만 보여 '바뀌는 것 없음' 으로 읽혔다(6회차 화면 D5 · 정확성 D5).
 */
/**
 * 판 차이 칸에 목록 상자를 그리는가(순수 — 42회차 R42W-2: `f8f8d91f` 11-20 부터 · 바뀐 것이 없으면 개수 줄 '바뀐 것 없음' 아래 빈 상자에 '바뀐 것 없음' 을 또 썼다).
 *   바뀐 것이 없으면 개수 줄 하나만 — 줄인 항목(`omitted`)만 있어도 상자를 그린다.
 */
export function diffShowsList(d) {
  return !!d && ((Array.isArray(d.items) && d.items.length > 0) || Number(d.omitted) > 0);
}
/**
 * '되돌리면 바뀌는 것' 칸(순수 — 42회차 R42W-2): 지금 원장 판(목록의 최신)이고 되돌려도 바뀌는 것이 없으면 '지금 원장과 같은 판입니다.' 한 줄만
 *   (예전에는 '바뀐 것 없음' 두 줄 + 칸 밖의 같은 판 문구 — 같은 뜻 세 줄).
 *   · 미리 보기에 바뀐 것이 있으면 그 차이(`diff` — 목록을 연 뒤 원장이 바뀐 경우: 같은 판이라고 말하지 않는다)
 *   · 미리 보기가 없으면 관리자에게는 읽지 못한 사유(`missing` — 지금 원장을 읽지 못했으니 같은 판이라고 단정하지 않는다) · 비관리자에게는 최신 판이면 같은 판 문구
 *   · 같은 내용의 옛 판은 `diff`(개수 줄 '바뀐 것 없음' 하나 — 되돌리기는 새 판을 남긴다).
 */
export const SAME_AS_CURRENT_TEXT = '지금 원장과 같은 판입니다.';
export function restorePane({ latest = false, restore = null, isAdmin = false } = {}) {
  if (restore && diffShowsList(restore)) return { kind: 'diff' };
  if (latest && (restore || !isAdmin)) return { kind: 'same', text: SAME_AS_CURRENT_TEXT };
  if (restore) return { kind: 'diff' };
  return { kind: 'missing', text: restoreMissingText(isAdmin) };
}
/**
 * 끄는 동안 창의 포인터 움직임을 듣는다(42회차 R42W-3 — 41회차 R41W-1 의 세 번째 겹을 행동으로 시험하려고 뗌): 단추를 놓은 뒤의 움직임(`pointerEndsDrag`)이면 `onEnd`.
 *   돌려주는 함수가 처리기를 뗀다(끌기가 끝나면 · 화면을 떠나면 — 끌기마다 쌓이지 않게). 대상이 없으면 아무것도 걸지 않는다.
 */
export function attachPointerNet(target, onEnd) {
  if (!target || typeof target.addEventListener !== 'function') return () => {};
  const f = (e) => { if (pointerEndsDrag(e)) onEnd(); };
  target.addEventListener('pointermove', f, true);
  return () => target.removeEventListener('pointermove', f, true);
}
export function restoreMissingText(isAdmin) {
  // 서버는 '지금 원장' 을 판 꼴로 읽지 못했을 때만 미리 보기를 비운다(rack/db.js versionDetail — 이 판 자체는 읽혔다). 예전 문구는 '이 판을 되살릴 수 없다' 고도 말해
  //   되돌리기 단추가 함께 보이는 화면과 어긋났다(7회차 화면 U6).
  return isAdmin ? '지금 원장과 비교하지 못했습니다(지금 원장을 판 꼴로 읽지 못했습니다) — 되돌리면 무엇이 바뀌는지 미리 볼 수 없습니다.' : '되돌리기 미리 보기는 관리자에게만 보입니다.';
}
/**
 * 되돌리기 확인 문구(순수) — 미리 보기가 없으면 그 사실을 확인 단계에서 다시 밝힌다(7회차 화면 U6).
 * @param {string} corpName  @param {number} vid  @param {boolean} hasPreview  서버가 되돌리기 미리 보기(`restore`)를 실었는가
 */
export function restoreConfirmText(corpName, vid, hasPreview) {
  // 29회차 R29W-2(그 전부터 — R28M-1 과 같은 꼴): 'Ashburn 법인 의 … 판 #2 의 모습' 처럼 조사 앞에 띄어쓰기가 있었고 이름이 없으면 ' 의 …' 였다.
  const n = String(corpName ?? '').trim();
  const base = `${n ? `‘${n}’의` : '이 법인의'} 랙 실장도 전체가 판 #${vid}의 모습으로 바뀝니다. 지금 모습도 판으로 남아 다시 되돌릴 수 있습니다. 열려 있는 다른 편집 화면은 다음 저장에서 최신을 다시 불러옵니다.`;
  return hasPreview ? base : `${base} ⚠ 미리 보기 없이 되돌립니다 — 무엇이 바뀌는지 확인하지 못했습니다.`;
}
/** 가림 재료 기록에서 지운 결과 문구(순수) — 서버가 돌려준 지운 수 · 건너뛴 수(못 읽은 값은 0 으로 지어내지 않는다). */
export function forgetResultText(r) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const removed = n(r?.removed); const skipped = n(r?.skippedCurrent);
  if (removed == null) return '지웠습니다(지운 수를 받지 못했습니다).';
  // 33회차 R33S-1: 원장 시리얼 기록도 지운다 — 지금 원장(어느 법인이든)에 있는 시리얼은 건너뛴다
  return `${removed.toLocaleString()}건을 지웠습니다${skipped ? ` · 지금 등록부 · 원장에 있는 ${skipped.toLocaleString()}건은 건너뛰었습니다` : ''}.`;
}

/**
 * 미배치 서버 패널에 무엇을 그릴까(순수) — 목록(등록부 서버 이름 · 태그)은 관리자 응답에만 실린다(서버 `unplacedListed`).
 * 'count' 면 대수만 그린다 — 목록 · 검색 결과 · '앞 N대만 받았습니다' 안내를 그리지 않는다(받지 않은 것을 '받다 말았다' 로 읽히게 하지 않는다).
 * 'unknown' = 서버 목록 재료를 다 읽지 못해 셀 수 없다(`unplacedTotal === null` — 20회차 R20W-9: 조회 계정에는 '대수만 보입니다', 관리자에게는 빈 목록과
 *   '랙으로 끌어 놓기' 가 보였다 — 셀 수 없음을 밝힌다).
 * @returns {'list'|'count'|'unknown'}
 */
export function unplacedMode(view) {
  if (view && view.unplacedTotal === null) return 'unknown';
  return view && view.unplacedListed === false ? 'count' : 'list';
}

/**
 * 연결된 서버의 이름 줄(순수) — 등록부 이름 · OS 호스트 이름은 관리자 응답에만 실린다. 두 칸이 모두 없으면(키 없음) null = 줄을 그리지 않는다.
 * 키는 있는데 값이 비었으면 '—'(관리자에게 '이름이 없다' 를 보인다).
 */
/** 랙의 줄 · 용도 글(없으면 '') — 랙 머리글 아래 줄에 그린다(9회차 F1). */
export const rackRowRoleText = (rack) => [rack?.row && `${rack.row} 줄`, rack?.role].filter(Boolean).join(' · ');
export function linkNameText(l) {
  if (!l || (l.name === undefined && l.hostname === undefined)) return null;
  return l.hostname || l.name || '—';
}

const PART_LABEL = { psu: '전원공급장치', disk: '디스크', mem: '메모리', fan: '팬' };
/** iDRAC 부품 롤업 → 칩. 못 읽은 부품은 '못 읽음' 으로 따로(정상으로 접지 않는다). */
export function partChips(parts) {
  if (!parts) return [];
  const out = [];
  for (const [k, label] of Object.entries(PART_LABEL)) {
    const r = parts[k];
    if (!r) continue;
    const n = (r.ok || 0) + (r.warn || 0) + (r.fault || 0) + (r.unknown || 0);
    const tail = r.fault ? ` · 장애 ${r.fault}` : r.warn ? ` · 주의 ${r.warn}` : r.unknown ? ` · 못 읽음 ${r.unknown}` : '';
    const state = r.fault ? 'crit' : r.warn ? 'warn' : r.unknown ? 'unknown' : 'ok';
    out.push({ k, state, text: `${label} ${r.ok || 0}/${n}${tail}` });
  }
  return out;
}
export const chipColor = (state) => STATUS_COLOR[state] || STATUS_COLOR.unknown;

// ───────────────────────── 가림 집계(전체 범위 관리자 — 서버 `GET /tools/rack/mask-census`) ─────────────────────────

export const CENSUS_FIELD_LABEL = Object.freeze({ label: '표시 이름', model: '모델', rackName: '랙 이름', rackRow: '랙의 줄', rackRole: '랙 용도', roomName: '전산실 이름', siteName: '데이터센터 이름' });
export const CENSUS_HIT_LABEL = Object.freeze({ addr: '주소', tag: '태그 · 시리얼', firstLabel: '등록 주소의 첫 마디', altIp: '구분자를 바꾼 IPv4' });
const CENSUS_KEYS = ['total', 'addr', 'tag', 'firstLabel', 'altIp'];
/** 수가 아니면 null(못 읽은 값을 0 으로 접지 않는다). */
const cnt = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
/**
 * 집계 응답 → 표의 행(칸마다) · 합계 · 타일 값(순수). 응답에 없는 칸 · 수가 아닌 값은 null 로 둔다(화면은 '—').
 * `hidden` = 지금 조회 계정에 가려져 보이는 글(주소 + 태그) · `wider` = 검사의 폭을 넓히면 더 걸릴 글(첫 마디 + 구분자를 바꾼 IPv4 — 한 글이 둘 다면 두 번 센다).
 */
export function censusRows(c) {
  const pick = (o) => Object.fromEntries(CENSUS_KEYS.map((k) => [k, cnt(o?.[k])]));
  const rows = Object.keys(CENSUS_FIELD_LABEL).map((f) => ({ field: f, label: CENSUS_FIELD_LABEL[f], ...pick(c?.fields?.[f]) }));
  const sum = pick(c?.sum);
  const add2 = (a, b) => (a == null || b == null ? null : a + b);
  return { rows, sum, hidden: add2(sum.addr, sum.tag), wider: add2(sum.firstLabel, sum.altIp), notes: cnt(c?.notes) };
}
/** 걸린 종류 글 — 모르는 종류는 그대로. */
export const censusHitsText = (hits) => (hits || []).map((h) => CENSUS_HIT_LABEL[h] || h).join(' · ');

// ───────────────────────── 가림 재료 기록 관리(전체 범위 관리자 — 서버 `GET /tools/rack/mask-seen` · 연산 `mask.forget`) ─────────────────────────

export const SEEN_KIND_LABEL = Object.freeze({ h: '관리 주소', t: '서비스 태그', s: '원장 시리얼' });
/** 기록 행 하나의 키(고르기 · 목록 키) — 종류와 값을 합친다(같은 글자가 주소와 태그 양쪽에 있을 수 있다). */
export const seenKeyOf = (x) => `${x?.kind || ''}\u0000${x?.key || ''}`;
/**
 * 기록 목록 응답 → 표의 행(순수 · 33회차 R33S-1). 주소 · 태그(`stale` — 오래된 순)에 원장 시리얼(`serials.stale` — 값 순 · 처음 본 때가 없다 · 들어간 법인 `corps`)을 잇는다.
 * 원장 시리얼은 장비의 시리얼 칸에 한 번 들어간 값이다 — 장비를 고치거나 빼도 남아 전 법인 조회 계정의 글(랙 이름 · 표시 이름 · 모델)을 가린다
 * (예전엔 볼 곳도 지울 곳도 없어 다른 법인 관리자가 시리얼 칸에 잘못 넣은 낱말이 모든 법인의 글을 계속 가렸다).
 */
export function seenRowsOf(list) {
  const ht = Array.isArray(list?.stale) ? list.stale : [];
  const ss = Array.isArray(list?.serials?.stale) ? list.serials.stale.map((x) => ({ ...x, kind: 's' })) : [];
  return [...ht, ...ss];
}
/**
 * 기록 목록 머리 줄(순수) — 지울 후보 수(주소 · 태그 · 원장 시리얼 따로)와 '앞 N건만' 안내. 못 읽은 수는 0 으로 접지 않는다('—').
 * 원장 시리얼을 판정하지 못했으면(기록 · 키 색인을 아직 채우지 못함) 그 몫만 못 읽음으로 밝힌다(주소 · 태그 관리는 그대로 쓴다).
 * @returns {{ text: string, serialNote: string }}
 */
export function seenSummaryOf(list) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const f = (v) => (v == null ? '—' : v.toLocaleString());
  const ht = n(list?.staleTotal); const htShown = Array.isArray(list?.stale) ? list.stale.length : 0;
  const sv = list?.serials;
  const sOk = !!sv && !sv.unavailable;
  const st = sOk ? n(sv.staleTotal) : null; const stShown = sOk && Array.isArray(sv.stale) ? sv.stale.length : 0;
  const total = ht != null && st != null ? ht + st : null;
  const cut = [ht != null && ht > htShown ? `주소 · 태그는 오래된 순으로 앞 ${htShown.toLocaleString()}건` : '', st != null && st > stShown ? `원장 시리얼은 값 순으로 앞 ${stShown.toLocaleString()}건` : ''].filter(Boolean);
  // 값이 없으면 단위를 붙이지 않는다('—건' 금지 — CLAUDE.md 반복된 교훈 · 33회차 화면 확인에서 내 첫 판이 어긴 것)
  const text = `지금 쓰이지 않는 기록 ${total == null ? '—' : `${f(total)}건`}(주소 · 태그 ${f(ht)} · 원장 시리얼 ${f(st)})${cut.length ? ` — ${cut.join(' · ')}만 보입니다` : ''}`;
  const serialNote = !sv ? '원장 시리얼 기록을 받지 못했습니다(서버가 싣지 않았습니다).'
    : sv.unavailable ? `원장 시리얼 기록은 지금 볼 수 없습니다 — ${sv.reason || '사유를 받지 못했습니다.'}` : '';
  return { text, serialNote };
}
/** 지운 값을 목록에서 뺀다(순수 — 다시 읽기가 실패해도 지운 행이 골라진 채 남아 같은 값을 또 지우게 되지 않게 · 9회차 F2). 수는 뺀 행만큼 줄인다. */
export function seenAfterForget(list, items) {
  if (!list) return list;
  const done = new Set((items || []).map(seenKeyOf));
  const cut = (rows, kindOf) => {
    const kept = (rows || []).filter((x) => !done.has(seenKeyOf({ kind: kindOf(x), key: x.key })));
    return { kept, gone: (rows || []).length - kept.length };
  };
  const a = cut(list.stale, (x) => x.kind);
  const out = { ...list, stale: a.kept, staleTotal: typeof list.staleTotal === 'number' ? Math.max(0, list.staleTotal - a.gone) : list.staleTotal };
  if (list.serials && !list.serials.unavailable) {
    const b = cut(list.serials.stale, () => 's');
    out.serials = { ...list.serials, stale: b.kept, staleTotal: typeof list.serials.staleTotal === 'number' ? Math.max(0, list.serials.staleTotal - b.gone) : list.serials.staleTotal };
  }
  return out;
}
/** 고른 행 → 지울 값 목록(서버 연산 본문). 목록에 없는 키는 버린다(늦게 온 응답으로 목록이 바뀐 뒤 고른 것이 남지 않게). */
export function forgetItemsOf(stale, selected) {
  const sel = selected instanceof Set ? selected : new Set(selected || []);
  return (stale || []).filter((x) => sel.has(seenKeyOf(x))).map((x) => ({ kind: x.kind, key: x.key }));
}
/**
 * 기록 목록을 불러온 결과 → 화면 상태(순수 — 21회차 R21W-3). 읽지 못했으면(오류) 옛 지울 후보 · 고른 것을 버린다:
 * 예전엔 오류 상자('지금은 지울 후보를 보여 주지 않습니다') 바로 아래 옛 목록 · '지금 등록부에 없는 기록 N건' · 열린 '고른 N건 지우기' 가 함께 남아 같은 절이 서로 다른 말을 했다
 * (조회 실패 상태로 쓰기 단추를 열지 않는다 — 서버도 재료 공백이면 지우기를 503 으로 막지만 화면이 먼저 닫는다). 성공이든 실패든 고른 것은 새로 시작한다.
 * @returns {{ list: object|null, err: unknown, sel: Set<string> }}
 */
export function seenLoadOutcome(r, e) {
  return e ? { list: null, err: e, sel: new Set() } : { list: r ?? null, err: null, sel: new Set() };
}
/**
 * 지우기 실패가 '일부는 지웠다' 인가(순수 — 35회차 R35W-1). 서버 `mask.forget` 은 주소 · 태그를 지운 뒤 원장 시리얼에서 멈추면 503 `maskPartial`(+ removed)로 답한다
 * (`server/src/routes/api/rack.js` — 33회차 R33S-1). 그 밖의 실패(시한 · 끊김 · 400 · 403 · 다른 503)는 지웠는지 모르거나 안 지운 것이다.
 */
export function forgetPartiallyDone(e) {
  return e?.status === 503 && e?.body?.code === 'maskPartial';
}
/**
 * 기록 지우기 흐름(부작용은 받은 함수로 — 22회차 R22W-1 · R22W-3).
 *  · 지우기가 실패하면 `fail(e)` — 화면은 다시 읽기 실패와 같게 옛 지울 후보 · 고른 것을 버린다(`seenLoadOutcome(null, e)` — 예전엔 503 오류 상자 아래
 *    옛 후보 · 체크 · 열린 '고른 N건 지우기' 가 남아 같은 지우기를 또 보낼 수 있었다).
 *  · 창이 닫혔으면(`alive()` 가 false) 결과를 쓰지 않고 다시 읽기 · 집계 다시 세기(`changed` — 무거운 동시 1건 집계)를 보내지 않는다
 *    (예전엔 닫힌 창이 둘 다 보내 다시 연 창 · 다른 관리자의 집계가 409 를 받았다).
 *  · 지우기 요청이 끝나면(성공 · 실패 — 시한 · 끊김이면 서버가 지웠을 수 있다) **창이 닫혔어도** `stale()` 로 진행 중 집계를 낡았다고 표시한다(25회차 R25W-1):
 *    그 집계는 지우기 전에 시작해 지운 값이 든 재료를 셌다 — 예전엔 성공 문구('N건을 지웠습니다' — 다시 읽기 전에 뜬다)를 보고 닫은 뒤 곧바로 다시 연 창이
 *    그 집계를 이어 받고 거기서 멈췄다('센 때' 는 지우기보다 뒤라 지운 값이 반영된 것처럼 읽혔다). `stale` 은 새로 보내지 않는다(볼 창이 있을 때만 끝난 뒤 한 번 더 — R22W-3 그대로).
 *    `stale()` 이 돌려준 표(`mark`)를 `changed(mark)` 에 넘긴다 — 그 뒤 이미 새로 시작한 집계가 있으면 또 세지 않는다.
 * @returns {Promise<'failed'|'closed'|'done'>}
 */
export async function forgetFlow({ items, post, alive, sent, fail, reload, changed, stale }) {
  let r;
  try { r = await post(items); } catch (e) {
    const mark = stale?.();
    if (!alive()) return 'failed';
    fail(e);
    // 35회차 R35W-1(33회차가 만든 것 — 재현): 일부만 지움(503 `maskPartial`)은 주소 · 태그를 **지운** 실패다 — 예전엔 다른 실패처럼 표식만 남겨
    //   돌고 있는 집계가 없으면 다시 세지 않았다(오류 상자는 'n건은 지웠지만' 인데 위 집계 타일 · 걸린 글 표는 지우기 전 값 그대로 — '다시 세기' 를 눌러야 맞았다).
    //   성공과 같게 `changed(mark)`(그 뒤 새로 시작한 집계가 있으면 또 세지 않는다). 시한 · 끊김(지웠는지 모름)은 그대로 표식만(25회차 — 무거운 집계를 짐작으로 보내지 않는다).
    if (forgetPartiallyDone(e)) changed?.(mark);
    return 'failed';
  }
  const mark = stale?.();
  if (!alive()) return 'closed';
  sent(r);
  await reload();
  if (!alive()) return 'closed';
  changed?.(mark);
  return 'done';
}
/**
 * 무거운 집계의 공유 흐름(순수 · 24회차 R24W-1 — 23회차 R23W-1 `coalescedRun` 을 대체). 진행 중 집계 하나를 **창 인스턴스가 아니라 이 흐름(모듈에 하나)** 이 쥔다.
 *   23회차까지는 창마다 흐름이 있어, 창을 닫고 곧바로 다시 열면 새 창이 닫힌 창의 집계(서버는 연결이 끊겨도 끝까지 세고 동시 1건 잠금을 쥔다)와 겹쳐 보냈다 —
 *   브라우저가 같은 주소 GET 을 앞 요청이 끝날 때까지 붙잡아 20초 시한 · 다시 보내기가 409 를 받고 수치 없이 오류 상자만 남았다(집계 약 10초 넘으면 · 6회차부터).
 *  · `join()` 창을 열 때: 진행 중이면 **그것을 함께 기다린다**(새로 보내지 않는다) · 없으면 하나 보낸다.
 *  · `refresh()` 다시 세기 · 기록을 지운 뒤: 진행 중이면 끝난 뒤 한 번 더(돌고 있는 응답은 버리지 않는다) · 없으면 하나 보낸다.
 *  · 결과 · 오류 · 바쁨은 지금 열린 창(`subscribe`) 모두에게 — 닫힌 창은 구독을 끊어 받지 않는다. '한 번 더' 는 볼 창이 있을 때만 돈다(닫힌 창이 보내지 않는다 — 22회차 R22W-3).
 *    늦게 연 창도 진행 중이면 곧바로 바쁨을 받는다. 구독자가 던져도 흐름은 멈추지 않는다.
 *  · `stale()` 결과가 낡았다(기록을 지웠다 — 25회차 R25W-1): 진행 중이면 끝난 뒤 한 번 더(볼 창이 있을 때만) · **새로 보내지는 않는다**(닫힌 창이 불러도 된다).
 *    낡았다고 표시된 세기의 결과 · 오류는 볼 창이 있으면 알리지 않는다(바쁨을 이어 간다 — 지우기 전 수치가 지우기 뒤의 '센 때' 를 달고 잠깐 보였다).
 *    돌려주는 값은 지금까지 시작한 세기 수(표) — `since(표)` 는 그 뒤 시작한 세기가 있으면(돌고 있든 끝났든) 또 세지 않고, 없으면 `refresh()` 와 같다.
 * @param {() => Promise<any>} run 한 번 세기(던지면 그 오류를 `{ error }` 로 알린다)
 * @returns {{ subscribe: (f: (ev: { busy?: boolean, data?: any, error?: unknown }) => void) => () => void, join: () => Promise<void>, refresh: () => Promise<void>, stale: () => number, since: (mark?: number) => Promise<void>, readonly running: boolean }}
 */
export function sharedRun(run) {
  const subs = new Set(); let cur = null; let again = false; let dirty = false; let starts = 0;
  const emit = (ev) => { for (const f of [...subs]) { try { f(ev); } catch { /* 구독자 오류는 흐름을 멈추지 않는다 */ } } };
  const start = () => {
    cur = (async () => {
      try {
        do {
          again = false; dirty = false; starts += 1; emit({ busy: true });
          let r; let e = null;
          try { r = await run(); } catch (x) { e = x ?? new Error('집계 실패'); }
          if (dirty && subs.size) continue;   // 낡은 세기(stale) — 알리지 않고 다시(again 은 stale 이 세웠다 · 조건으로 간다)
          emit(e ? { error: e } : { data: r });
        } while (again && subs.size);
      } finally { cur = null; again = false; dirty = false; emit({ busy: false }); }
    })();
    return cur;
  };
  const refresh = () => { if (cur) { again = true; return cur; } return start(); };
  return {
    subscribe(f) { subs.add(f); if (cur) { try { f({ busy: true }); } catch { /* 위와 같다 */ } } return () => { subs.delete(f); }; },
    join() { return cur || start(); },
    refresh,
    stale() { if (cur) { again = true; dirty = true; } return starts; },
    since(mark) { return Number.isInteger(mark) && starts > mark ? (cur || Promise.resolve()) : refresh(); },
    get running() { return cur != null; },
  };
}
/**
 * 기록 크기 안내(순수) — 상한에 가까우면 경고. 값을 못 읽었으면 null(‘—’).
 * 상한은 **종류마다**(파일 `max` · 메모리 몫 `overMax`) — 종류별 수(`overflowBy`)로 견준다(9회차 F4: 주소 + 태그 합을 종류별 상한과 견줘 각 50% · 40% 에도 경고했다).
 * @returns {{ text: string, warn: boolean } | null}
 */
export function seenCapText(m) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const h = n(m?.hosts); const t = n(m?.tags); const max = n(m?.max);
  if (h == null || t == null) return null;
  const overMax = n(m?.overMax);
  const oh = n(m?.overflowBy?.h); const ot = n(m?.overflowBy?.t);
  // 기록 파일이 상한에 가깝거나 메모리 몫이 거의 찼으면 경고(8회차 S8-2 — 메모리 몫이 가득 차도 경고가 없었다) — 종류별 수가 없으면(못 읽음) 메모리 쪽은 판정하지 않는다
  const memFull = overMax != null && overMax > 0 && ((oh != null && oh >= overMax * 0.9) || (ot != null && ot >= overMax * 0.9));
  const warn = (max != null && max > 0 && Math.max(h, t) >= max * 0.9) || memFull;
  const mem = oh != null || ot != null
    ? (oh || ot ? `메모리에만 주소 ${(oh ?? 0).toLocaleString()} · 태그 ${(ot ?? 0).toLocaleString()}${overMax != null ? `(종류마다 ${overMax.toLocaleString()})` : ''}` : '')
    : (n(m?.overflow) ? `메모리에만 ${n(m.overflow).toLocaleString()}` : '');
  const extra = [n(m?.pending) ? `파일에 쓰는 중 ${n(m.pending).toLocaleString()}` : '', mem].filter(Boolean).join(' · ');
  return { text: `본 적 있는 주소 ${h.toLocaleString()} · 태그 ${t.toLocaleString()}${max != null ? `(종류마다 상한 ${max.toLocaleString()})` : ''}${extra ? ` · ${extra}` : ''}`, warn };
}
/**
 * 가림 재료 포화 안내(순수) — 마지막 흡수가 지금 재료를 다 담지 못했으면(조회 계정 503) 그 사실과 재료를 보내는 곳 · 할 일을 알린다. 아니면 null.
 * 8회차 S8-2: 관리자 화면이 조회 계정의 503 을 보여 주지 않았고, 원인 수집 서버를 알 길이 없었다(서버 `material.short` · `material.sources`).
 * 주소가 모자라면 조회 계정 전부 · 태그만 모자라면 시리얼을 가리는 계정(범위 계정)만 막힌다.
 * 상한 · 담지 못한 수는 **종류(주소 · 태그)마다** 따로다 — 견주기도 막힌 종류마다(11회차 W11-1 — 재현: 합으로 견줘 주소가 막혔는데 태그를 많이 보내는 정상 수집 서버를
 * '그곳 하나만 꺼도 풀린다' 고 했고, 꺼도 503 이 남았다). 서버가 종류별 수(`valuesBy` · `onlyBy`)를 주면 막힌 종류의 기여 순으로 앞 3곳을 싣고
 * (10회차 R10U-1: '그곳만' 순으로 세우면 조금 보내는 곳이 원인을 밀어냈다) 할 일을 담지 못한 수와 견줘 고른다:
 *  ① 막힌 종류마다 그곳만 보내는 수 ≥ 담지 못한 수인 곳이 있으면 그곳 하나만 손대도 풀린다(앞 3곳 밖이어도 싣는다) ② 없고 함께 보내는 값이 많은 수집 서버가 있으면 '한 곳만 꺼서는 풀리지 않는다'
 *  ③ 그 밖 — 수집 서버가 있으면 많이 보내는 곳부터 · 중앙 등록부뿐이면 등록부 정리 · 목록이 없으면 원인 미상(9회차 F5).
 * 종류별 수가 없는 응답(옛 서버)에는 '하나만 꺼도 풀린다' 고 단정하지 않는다(합으로는 알 수 없다).
 * 13회차 W13-4(재현 · 그 전부터): 서버는 종류마다 앞 10곳만 보내 그 밖의 '하나만 꺼도 풀리는 곳' 을 모른 채 '한 곳만 꺼서는 풀리지 않습니다' 라고 단정했다 —
 *   서버가 그런 곳(막힌 종류를 다 푸는 곳 · 주소만 푸는 곳)을 순위와 무관하게 싣고 판정에 쓴 담지 못한 수를 `sourcesFor` 로 함께 준다. **`sourcesFor` 가 이 응답의
 *   담지 못한 수와 같을 때만** '못 푼다' 를 단정한다(아니면 '알 수 없습니다'). 옛 응답(합만)은 목록이 꽉 차지 않았을 때(10곳 미만)만.
 * @returns {{ text: string } | null}
 */
const SAT_KIND = { h: '주소', t: '태그' };
const LEGACY_SOURCES_MAX = 10;   // 종류별 수가 없던 옛 서버가 싣던 보내는 곳 수의 상한(이만큼이면 잘렸을 수 있다)
export function saturationText(m) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const shortBy = { h: n(m?.short?.h) ?? 0, t: n(m?.short?.t) ?? 0 };
  const kinds = ['h', 't'].filter((k) => shortBy[k] > 0);
  if (!kinds.length) return null;
  const raw = (Array.isArray(m?.sources) ? m.sources : []).filter((x) => x && typeof x.source === 'string' && n(x.values));
  const byKind = (x) => ['h', 't'].every((k) => n(x.valuesBy?.[k]) != null && n(x.onlyBy?.[k]) != null);
  const perKind = raw.length > 0 && raw.every(byKind);
  const sum = (o) => kinds.reduce((a, k) => a + o[k], 0);
  // 막힌 종류의 기여 · 그곳만(종류별 수가 없으면 합)
  const list = perKind
    ? raw.map((x, i) => ({ x, i, v: sum(x.valuesBy), o: sum(x.onlyBy) })).filter((e) => e.v > 0).sort((a, b) => b.v - a.v || b.o - a.o || a.i - b.i)
    : raw.map((x, i) => ({ x, i, v: x.values, o: n(x.only) }));
  const nameOf = ({ x }) => (x.source === 'central' ? '중앙 등록부' : `수집 서버 ‘${x.source.replace(/^collector:/, '')}’`);
  const enough = perKind ? list.filter((e) => kinds.every((k) => e.x.onlyBy[k] >= shortBy[k])).sort((a, b) => b.o - a.o || a.i - b.i)[0] || null : null;
  const shown = list.slice(0, 3); if (enough && !shown.includes(enough)) shown.push(enough);
  const itemOf = (e) => (perKind
    ? `${nameOf(e)} ${kinds.map((k) => `${SAT_KIND[k]} ${e.x.valuesBy[k].toLocaleString()}건(그곳만 ${e.x.onlyBy[k].toLocaleString()})`).join(', ')}`
    : `${nameOf(e)} ${e.v.toLocaleString()}건${e.o != null ? `(그곳만 ${e.o.toLocaleString()})` : ''}`);
  // '한 곳만 꺼서는 풀리지 않는다' 는 증명될 때만 — 종류별 수가 있으면 서버가 판정에 충분한 목록을 줬고(`sourcesFor` = 이 담지 못한 수 · 13회차 W13-4) `enough` 가 없을 때,
  //   옛 응답(합만)이면 목록이 꽉 차지 않았고(옛 서버는 많아야 10곳) 모든 곳의 '그곳만' 합이 막힌 종류의 담지 못한 수 합보다 작을 때
  //   (한 곳을 꺼서 풀리려면 막힌 종류마다 그곳만 ≥ 담지 못한 수라 합도 그 이상이어야 한다). 12회차 LW12-3(재현): 옛 응답에서 합으로 단정해 한 곳으로 풀리는 상태에 '풀리지 않습니다'.
  const shortSum = sum(shortBy);
  const decisive = perKind && n(m?.sourcesFor?.h) === shortBy.h && n(m?.sourcesFor?.t) === shortBy.t;
  const notOne = perKind ? decisive && !enough : list.length > 0 && list.length < LEGACY_SOURCES_MAX && list.every((e) => e.o != null && e.o < shortSum);
  const shared = notOne && shown.some((e) => e.x.source !== 'central' && e.o != null && e.v - e.o > e.o);
  // 둘 다 막혔는데 주소를 한 곳이 다 풀면 — 그곳을 끄면 시리얼을 보는(전체 범위) 조회 계정은 열린다(12회차 LW12-4 — 재현: '풀리지 않는다' 만 말했다)
  const hostOne = !enough && perKind && kinds.length === 2 && kinds.includes('h')
    ? list.filter((e) => e.x.onlyBy.h >= shortBy.h).sort((a, b) => b.x.onlyBy.h - a.x.onlyBy.h || a.i - b.i)[0] || null : null;
  if (hostOne && !shown.includes(hostOne)) shown.push(hostOne);
  const srcAll = shown.map(itemOf).join(' · ');
  // 그곳을 끄면 그곳만 보내는 태그도 빠진다 — 남는 태그 = 담지 못한 태그 − 그곳만 태그(13회차 W13-1 — 재현: 담지 못한 태그 전부를 남는다고 적었다 · `enough` 가 아니므로 늘 1건 이상)
  const partial = hostOne
    ? ` 다만 ${hostOne.x.source === 'central' ? '중앙 등록부를 고치면' : `${nameOf(hostOne)} 하나만 고치거나 끄면`} 주소는 풀려(그곳만 주소 ${hostOne.x.onlyBy.h.toLocaleString()}건 ≥ ${shortBy.h.toLocaleString()}건) 전체 범위 조회 계정은 열립니다 — 범위가 정해진 조회 계정은 태그 ${Math.max(1, shortBy.t - hostOne.x.onlyBy.t).toLocaleString()}건이 남아 계속 열리지 않습니다.`
    : '';
  let todo;
  if (enough) {
    const why = `그곳만 보내는 값이 담지 못한 수 이상 — ${kinds.map((k) => `${SAT_KIND[k]} ${enough.x.onlyBy[k].toLocaleString()}건 ≥ ${shortBy[k].toLocaleString()}건`).join(', ')}`;
    todo = enough.x.source === 'central'
      ? ` 중앙 등록부에 잘못 들어간 주소 · 태그를 고치면 풀립니다(${why}) — 그 뒤 지금 등록부에 없는 기록을 정리하세요.`
      : ` ${nameOf(enough)} 하나만 고장을 고치거나 꺼도 풀립니다(${why}) — 그 뒤 지금 등록부에 없는 기록을 정리하세요.`;
  } else if (shared) todo = ' 한 곳만 꺼서는 풀리지 않습니다 — 같은 값을 여러 수집 서버가 함께 보냅니다. 같은 서버 목록을 올리는 수집 서버를 정리한 뒤, 지금 등록부에 없는 기록을 정리하세요.';
  else if (!perKind && !notOne && list.some((e) => e.x.source !== 'central')) todo = ' 종류별 수를 받지 못해 한 곳만 꺼서 풀리는지는 알 수 없습니다 — 보내는 값이 많은 곳부터 고장을 고치거나 끈 뒤, 지금 등록부에 없는 기록을 정리하세요.';
  else if (perKind && !decisive && list.some((e) => e.x.source !== 'central')) todo = ' 보내는 곳 목록이 판정에 충분한지 알 수 없어 한 곳만 꺼서 풀리는지는 알 수 없습니다 — 보내는 값이 많은 곳부터 고장을 고치거나 끈 뒤, 지금 등록부에 없는 기록을 정리하세요.';
  else if (list.some((e) => e.x.source !== 'central')) todo = ' 보내는 값이 많은 곳부터 고장을 고치거나 끈 뒤, 지금 등록부에 없는 기록을 정리하세요.';
  else if (list.length) todo = ' 중앙 등록부에 잘못 들어간 주소 · 태그를 고친 뒤, 지금 등록부에 없는 기록을 정리하세요.';
  else todo = ' 보내는 곳을 알지 못했습니다 — 지금 등록부에 없는 기록을 정리하고, 계속되면 수집 서버들의 상태를 확인하세요.';
  const who = shortBy.h ? '조회 계정' : '범위가 정해진 조회 계정';
  const shortText = kinds.map((k) => `${SAT_KIND[k]} ${shortBy[k].toLocaleString()}건`).join(' · ');
  return { text: `${who}의 랙 실장도가 지금 열리지 않습니다(가림 재료 ${shortText}을 담지 못함 — 503).${srcAll ? ` 기록에 들지 못한 재료를 보내는 곳: ${srcAll}.` : ''}${todo}${partial}` };
}
