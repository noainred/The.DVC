/**
 * pwrotate/unsaved.js — ‘장비의 비밀번호는 바뀌었는데 포탈(또는 법인 엣지)의 저장 계정에는 아직 적지 못한’ 서버를 가린다(값은 돌려주지 않는다).
 *
 *  · **목록을 따로 적어 두지 않는다** — 볼 때마다 원장(장비에서 확인한 값)과 포탈의 저장 계정(지금 값)을 견준다(`judge`). 대상 메모의 글자로 세던 판과 표(op_unsaved)에 적던 판은
 *    둘 다 사실과 어긋났다(일곱 · 여덟 번째 반증 — 모두 재현): 저장 도중 꺼지면 남지 않거나 남은 줄이 틀렸고, 다시 돌리면 덮였고, 닫힌 회차 · 앞 판에서 올라온 회차 · VM 에는 없었고,
 *    키볼트를 못 읽는 동안 확정한 서버를 ‘이제 없다’ 고 했다. 미리 적는 것은 하나 — 확정하는 순간 포탈에 있던 값의 지문(`ledger.seen`)이고, 원장에 확정하는 문장이 함께 적는다.
 *  · `seen` 은 세 가지를 가른다(ledger.js `seenFor`): 지문이 있음 = 아직 적지 못함 · 앞에 ‘=’(또는 빈 글자) = 적은 것을 확인함 · null = 모름(이 칸이 없던 판이 확정). ‘확인함’ 과 ‘모름’ 을 합치지 말 것 — 저장까지 끝난 뒤 옛 값으로 되돌린 서버를 ‘저장하지 못함’ 이라 했다(재현).
 *  · 덮어도 되는 값은 **바꾸기 전의 값**뿐이다(원장의 이전 값 · seen · 사전 점검에서 통한 값). 그 밖의 값은 사람이 넣은 것이라 덮지 않고 ‘직접 확인’ 으로 센다. ‘재검증할 때마다 모두 원장 값으로 맞춘다’ 를 다시 만들지 말 것 —
 *    주소를 다른 장비로 고친 서버의 비밀번호와 도는 사이 사람이 바꾼 값을 덮었다(재현).
 *  · **거부된 값(낡음 표지)은 다시 보내지도 저장하지도 않고, 여기서 세지도 않는다** — 장비의 지금 값을 원장이 모르므로 포탈의 값이 틀렸다고 말할 근거가 없다(장비 · 포탈을 함께 되돌린 서버가 ‘직접 확인’ 으로 영영 남았다 — 재현). 거부된 순간의 사실은 대상 메모에 적는다(runner.js).
 *    저장하지 못한 서버라고 재검증마다 로그인하던 판은 거부된 비밀번호를 주기마다 보내 계정을 잠갔다(재현).
 *  · **같은 서버인지 확실하지 않아 일부러 적지 않은 자리**(storeEntry.js unsureOf · bmcRel)는 ‘저장하지 못함’ 이 아니라 따로 센다(hold — 재검증이 손대지 않고 회차를 멈추지도 않는다). 바꾸기 전의 값이 남아 있는 동안만 말한다: 값이 원장과 같아지거나 사람이 다른 값을 넣거나
 *    ‘공통 비밀번호로 되돌리기’ 로 줄을 지우면 저절로 빠진다. 바꾼 순간의 메모로만 말하던 판은 재검증 한 번(기본 24시간 뒤 자동)에 까닭과 대수가 사라져, 그 서버의 수집만 까닭 없이 거부됐다(재현).
 *    확실하지 않은 자리의 저장을 확인한 **뒤에** 옛 값으로 돌아간 것도 여기다 — ‘돌아감’ 으로 세던 판은 사람이 고친 다른 서버의 비밀번호를 재검증이 도로 덮었다(재현). 백업을 되돌린 같은 서버일 수도 있어 말은 한다.
 *  · **적지 않고 둔 자리의 값을 기억한다**(`seen` 의 `?<지문>` — ledger.js seenFps): 지금은 모를 뿐인 까닭(VM 목록을 기다린다 · 회차 뒤에 켠 복제본)이 풀려 같은 서버인 것이 분명해지면 재검증이 적는다. 기억하지 않던 판은 풀린 뒤에도 옛 비밀번호가 남거나, 적은 적 없는 자리를 ‘돌아갔다’ 고 했다(6차 재현).
 *  · 법인 엣지의 등록부는 여기서 볼 수 없다 — 엣지의 회신으로만 적고 지운다(`op_targets.edge_unsaved`). 엣지도 **같은 규칙**으로 가린다: 재검증 묶음에 계정마다 덮어도 되는 값의 지문을 싣고(edgeMarks), 엣지는 그 값일 때만 저장하고 나머지는 다르다고 알린다.
 *  · 같은 서버를 가리키지만 **이 회차가 적지 않는 저장 자리**(여럿이 함께 쓰는 공통 계정 · 엣지가 바꾸는 서버를 이 포탈에도 등록해 둔 줄 · 주소가 다른 기록의 줄)는 고치지 않고 알리기만 한다(`credsync.storeView().others`). 원장의 값이 지금 것인지 의심스러우면(낡음 표지 · ‘바뀌었을 수 있음’)
 *    그 자리의 값이 틀렸다고 말하지 않는다 — 시키는 대로 하면 맞는 비밀번호를 옛 값으로 덮게 된다(4차 반증 4B-3).
 */
import { pwDb, jparse } from './db.js';
import * as L from './ledger.js';
import { DOUBTED_KIN } from './stale.js';
import { relatedIn, hintOf } from './records.js';
import { storeView, syncStoredMany, hadAt, hadKey } from './credsync.js';
import { CREDSYNC_REASONS, isHeldCode } from './sanitize.js';
import { sameIpNow } from './storeEntry.js';
import { execNow, movedVms, sameExec } from './targets.js';
import { fillOldRefs } from './oldRefs.js';
import { openStrict } from './vault.js';
import { splitOn } from './policy.js';
import { createYielder } from '../util/timeSlice.js';

/** 대상 메모의 머리말 — 앞 판이 메모에 적어 둔 같은 글은 화면에 싣지 않는다(지금 판정이 대신한다). */
export const UNSAVED_NOTE = '저장 계정 갱신 실패(';
const LABEL = Object.freeze({
  again: (w) => `${UNSAVED_NOTE}${w})`,
  back: (w) => `포탈의 비밀번호가 바꾸기 전의 값으로 돌아감(${w})`,
  noway: (w) => `${UNSAVED_NOTE}${w} — 로그인할 계정이 거부돼 재검증으로 확인할 수 없습니다. 원장의 값을 포탈에 직접 넣으세요)`,
  differs: (w) => `${UNSAVED_NOTE}${w} — 포탈의 값이 바꾼 값과 다릅니다. 확인하고 직접 고치세요)`,
  unread: (w) => `저장된 비밀번호를 읽지 못함(${w})`,
  hold: (w) => `주소는 같지만 같은 서버인지 알 수 없어 새 비밀번호를 적지 않은 등록 항목이 있음(${w} — 같은 서버면 새 비밀번호를 직접 넣고, 다른 서버면 그대로 두세요)`,
  // 공통 계정을 쓰는 서버의 줄 — 다른 서버인데 그대로 두라고 하던 판은 공통 비밀번호를 바꿔도 그 서버만 옛 값에 남았다(재현)
  holdLine: (w) => `주소는 같지만 같은 서버인지 알 수 없어 새 비밀번호를 적지 않은 등록 항목이 있음(${w} — 같은 서버면 새 비밀번호를 직접 넣고, 다른 서버면 ‘공통 비밀번호로 되돌리기’ 로 이 서버만의 비밀번호를 지우세요. 두면 공통 비밀번호를 바꿔도 따라가지 않습니다)`,
  holdEdge: (w) => `주소는 같지만 같은 서버인지 알 수 없어 새 비밀번호를 적지 않은 등록 항목이 있음(${w} — 같은 서버면 새 비밀번호를 직접 넣고, 다른 서버면 그대로 두세요. 공통 계정을 쓰는 다른 서버면 그 엣지에서 이 서버만의 비밀번호를 지우세요)`,
  holdWait: (w) => `같은 주소를 쓰는 다른 VM 이 있는지 아직 확인하지 못해 새 비밀번호를 적지 않은 등록 항목이 있음(${w} — VM 목록을 다시 받은 뒤 ‘재검증’ 을 누르면 다시 가립니다)`,
  holdMute: (w) => `이 VM 이 지금 IP 주소를 알려 오지 않아 같은 서버인지 확인하지 못해 새 비밀번호를 적지 않은 등록 항목이 있음(${w} — VMware Tools 와 게스트의 네트워크를 확인하고 주소가 다시 보이면 ‘재검증’ 을 누르세요. 같은 서버가 분명하면 새 비밀번호를 직접 넣으세요)`,
  holdShared: (w) => `주소는 같지만 같은 서버인지 알 수 없는 등록 항목이, 바꾸기 전의 비밀번호를 쓰는 공통 계정으로 접속함(${w} — 같은 서버면 이 서버에 따로 새 비밀번호를 넣고, 다른 서버면 그대로 두세요)`,
  other: (w) => `같은 서버로 보이는 다른 등록에 저장된 비밀번호가 바꾼 값과 다름(${w} — 이 회차는 그 자리를 고치지 않습니다. 같은 서버이면 원장의 값을 직접 넣으세요)`,
  otherShared: (w) => `같은 서버로 보이는 다른 등록이 쓰는 공통 계정의 비밀번호가 바꾼 값과 다름(${w} — 여러 서버가 함께 쓰는 값이라 고치지 않았습니다. 그 서버들도 같은 값으로 바꿨으면 공통 계정을 고치고, 아니면 이 서버에 따로 비밀번호를 넣으세요)`,
  otherVc: (w) => `같은 서버로 보이는 VM 이 쓰는 vCenter 공용 계정의 비밀번호가 바꾼 값과 다름(${w} — 다른 VM 도 쓰는 값이라 고치지 않았습니다. 이 VM 에만 쓰는 계정으로 원장의 값을 넣으세요)`,
  edgeDiffers: (w) => `법인 엣지의 비밀번호가 바꾼 값과 다름(${w} — 사람이 넣은 값일 수 있어 덮지 않았습니다. 맞는 값을 엣지에 직접 넣고 ‘재검증’ 을 누르세요)`,
  edgeGuest: (w) => `법인 엣지의 비밀번호가 바꾼 값과 다름(${w} — 사람이 넣은 값일 수 있어 덮지 않았습니다. 맞는 값을 이 엣지에 내려보내는 게스트 계정 설정(없으면 엣지 자체 설정)에 넣고 ‘재검증’ 을 누르세요)`,
  edgeShared: (w) => `법인 엣지가 이 서버에 쓰는 공통 계정의 비밀번호가 바꾼 값과 다름(${w} — 여러 서버가 함께 쓰는 값이라 고치지 않았습니다. 그 엣지의 공통 계정을 고치거나 이 서버에 따로 비밀번호를 넣은 뒤 ‘재검증’ 을 누르세요)`,
});
/** 엣지가 알려 온 코드 가운데 **사람이 고쳐야 하는 것** — 엣지가 적으려다 못 한 것이 아니라, 고치지 않는 자리의 값이 다르다는 말이다. */
const EDGE_HAND = Object.freeze({ differs: 'edgeDiffers', 'shared-cred': 'edgeShared', inherit: 'edgeShared' });
const HELD_NOTE = Object.freeze(Object.entries(CREDSYNC_REASONS).filter(([k]) => isHeldCode(k)).map(([, v]) => v.split('(')[0]));   // 바꾼 순간의 메모에 적힌 같은 까닭(괄호 안의 설명은 판마다 다르다)
/** 그 까닭의 메모 조각인가(순수). */
export const isHeldNote = (x) => HELD_NOTE.some((h) => x.includes(h));
const UNKNOWN = '?';   // seen — 확정할 때 포탈의 값을 못 읽었다
/** 엣지가 ‘같은 서버인지 몰라 적지 않았다’ 고 한 것 가운데 **이 포탈이 겹치는지 아직 몰라서** 그렇게 시킨 것(중앙만 쓰는 코드 — noteEdge 의 late). 분명해지면 재검증이 다시 묻는다: 같은 코드로 적던 판은 목록이 온 뒤에도 옛 비밀번호가 남았다(6차 재현). */
const WAIT_CODE = 'same-host-wait';
const PAGE = 400;

/** 대상 행 → 접속 정보(값 없음). reg = 등록 번호(저장처는 이것으로 찾는다 — key 는 기록 번호라 갈릴 수 있다) · host · port · corp · exec = 로그인한 곳(등록부 항목의 자리가 그 사이 바뀌었는지 견준다) · sshPort · sameIp = 같은 주소의 등록 항목이 같은 서버인지 가릴 재료(storeEntry.js) ·
 *   moved(targets.movedVms) = VM 의 지금 주소를 주는 함수 — 저장 자리는 **지금의** 주소로 찾는다: 회차를 만든 뒤 내준 주소의 등록 줄은 다른 서버의 것이다. late = 겹치는지의 답이 뒤에 바뀔 수 있다 · mute = 켜져 있는데 주소를 알려 오지 않는다 ·
 *   other = 같은 주소를 쓰는 다른 VM 이 **실제로 보였다**(회차를 만들 때든 지금이든 — 그 겹침의 글자. 목록을 몰라서 막는 것과 가른다 · credsync.js storeView 의 other). */
export const lightRow = (t, moved = null) => {
  const ref = jparse(t.ref, {}); const now = typeof moved === 'function' ? moved(ref.reg || t.key, ref.host, ref.family) : null; const ip = sameIpNow(t.key, ref, now); const off = now && !now.still ? now : null; const real = sameIpNow(t.key, { sameIp: ref.sameIp || '' }, now).sameIp;
  return { key: t.key, reg: ref.reg, vcenterId: ref.vcenterId, family: ref.family, host: off ? off.host : ref.host, ...(off?.ips ? { ips: off.ips } : {}), port: ref.port, channel: t.channel, exec: t.exec, corp: t.corp, name: t.name, hostName: ref.hostName, sshPort: ref.sshPort, sameIp: ip.sameIp,
    ...(ip.late ? { late: true } : {}), ...(real && real !== '?' ? { other: real } : {}), ...(off?.mute ? { mute: true } : {}), ...(off ? { moved: true } : {}), ...(ref.vmUuid && t.key.startsWith('idrac:') ? { unit: ref.vmUuid } : {}) };
};

/** 한 실행이 나눠 쓰는 저장처 사본(split = 공통 계정 서버를 나누는 회차 — 아직 공통 비밀번호로 붙는 서버는 새 값이 **아무 데도 없는** 서버다) — 서버 한 대마다 등록부 · 게스트 설정을 통째로 다시 읽지 않는다(재현 — VM 전용 항목 8,000개에서 한 대에 0.1~0.2초씩 멈췄다). 오래돼도 저장은 안전하다: 쓰기 직전에 지금 값을 다시 본다(syncStored `over`). */
const VIEW_MS = 2_000;
export function sharedView(split = false) { let v = null; let until = 0; return () => { if (Date.now() >= until) { v = storeView({ split }); until = Date.now() + VIEW_MS; } return v; }; }
/** 자리의 지금 값 — 줄이 없는 서버(shared)의 지금 값은 공통 비밀번호다. 못 읽었거나 비었으면 undefined. */
const valueOf = (p) => (p.state === 'value' ? p.value : p.shared ? p.common : undefined);
/** 적지 않고 둔 자리의 지문(`?<지문>` — ledger.js seenFps) — **그 줄의** 그 값이다(비었거나 못 읽었으면 빈 값). 값만 보던 판은 옛 비밀번호가 같은 다른 줄까지 둔 자리로 읽어, 적은 뒤에 주인이 되돌려 놓은 줄을 재검증이 다시 덮었다(재현). */
const placeFp = async (p) => L.fingerprint(hadKey(p.sid, valueOf(p) ?? '')); const leftFp = async (p) => `?${await placeFp(p)}`;
/** 같은 서버인지 모르는 자리에 든, 앞 회차가 적지 못한 채 남긴 값의 지문(`?=<지문>` — `row.had` 의 again) = 이 계정이 **쓰던** 비밀번호다(원장의 이전 값은 한 세대뿐이다: oursAt). 맨 지문은 그 근거가 못 된다 — 이 서버의 줄에 잘못 들어 있던 남의 비밀번호도 그렇게 적힌다. */
const oursFp = async (p) => `?=${await placeFp(p)}`;
/**
 * 지금 포탈의 저장 계정에 있는 값의 지문 — 원장에 확정할 때 함께 적는다(꼴은 ledger.js seenFps). 저장할 것이 없는 서버면 '' · 못 읽었으면 ‘?’. 같은 서버인지 확실하지 않은 등록 항목(loose)은 바꾸기 전의 값(`was`)일 때만 적을 자리로 센다.
 *  적지 않고 둘 자리는 `?<지문>` 으로 따로 기억한다 — 뒤에 답이 바뀔 수 있거나(late) · 바꾸기 전의 값을 이번에 확인하지 못했거나(unproved — sudo 로 바꾼 root) · 바꾸기 전의 값이 들어 있을 때. 확인한 값과 다른 값이 든 자리는 다른 서버의 것이라 적지 않는다(다른 VM 이 보였다는 사실은 othersAt 이 따로 적는다).
 *  앞 회차가 적지 못한 채 남긴 값도 바꾸기 전의 값이고(oursFp), 다른 VM 의 것일 수 있어 둔 값이 든 자리는 이번에 확실해 보여도 둔다(`row.had` — carried · credsync.js hadAt).
 */
export async function seenBefore(row, account, view = storeView(), was = null) {
  const out = new Set();
  for (const p of await view(row, account)) {
    if (p.state === 'moved') continue; const value = valueOf(p); const had = hadAt(row, was, p.sid, value); const ours = had === 'again'; const leave = !p.loose && had === 'theirs';
    if (!p.hold && !leave && (!p.loose || ours)) out.add(p.state === 'value' || p.loose ? await L.fingerprint(value) : UNKNOWN);
    else if (row.late || leave || (value != null && (row.unproved || ours))) out.add(await leftFp(p));
    if (p.loose && ours && value !== was) out.add(await oursFp(p));
  }
  return [...out].join(',');
}

/** 그 주소에 다른 VM 이 **실제로 보이는 동안**(자리의 other — 회차를 만들 때 보인 것도 같다) 저장 자리에 있던 값들의 지문 — 원장의 지금 값(`cur`)은 뺀다(이미 맞는 값이다). 표지가 어떻든 볼 때마다 `ledger.others` 에 보탠다(확정하는 문장과 함께 · 재검증이 끝날 때 · 닫을 때): 말하지 않는 자리도 적는다 — 회차를 만들기 전부터 켜져 있던 VM 의 줄은 말없이 두기 때문이다. */
const othersIn = async (places, cur = null) => { const out = []; for (const p of places) { const v = p.other ? valueOf(p) : null; if (v != null && v !== cur) out.push(await L.fingerprint(v)); } return out; };
export const othersAt = async (row, account, view = storeView()) => othersIn(await view(row, account));
/** 이 계정이 지나온 값인가(원장의 이전 값 · 그 앞의 값) — 두 회차보다 앞의 백업을 되돌린 경우까지. 원장의 이전 값은 한 세대뿐이라 옛 비밀번호가 남았는데도 아무 말이 없었다(재현). */
const wasOurs = async (value, r) => (r.prev != null && value === r.prev) || (await L.pastFps(r.key, r.account)).has(await L.fingerprint(value));
/** 덮어도 되는 값인가 — 이 서버의 줄이면 지나온 값 모두, **같은 서버인지 모르는 줄**(loose)이면 이 회차가 바꾸기 전의 값뿐이다(원장의 이전 값 · 앞 회차에서 이어받은 값 — oursFp). 더 옛날의 값은 사람이 되돌린 다른 서버의 것일 수 있다: 목록을 모르는 채 바꾼 회차의 재검증이 그 줄을 도로 덮었다(배포판은 두고 말한다). */
const oursAt = async (p, v, r) => (p.loose ? v === r.prev || L.seenFps(r.seen).includes(await oursFp(p)) : wasOurs(v, r));
/**
 * 다른 VM 의 것일 수 있는 값이 든 자리인가 — 그 주소에 다른 VM 이 보이는 동안 저장 자리에 있던 값(`ledger.others`)이고, 이 계정의 **로그인으로 확인된 값이 아니다**(원장의 값 · loginProved — 저장 자리에서 보기만 한 값은 근거가 아니다: 한 번 덮인 그 VM 의 비밀번호도 그렇게 적힌다).
 *   그러면 그 VM 의 하나뿐인 비밀번호일 수 있다 — 그 VM 이 꺼지거나 주소를 옮겨 겹침이 풀려도, 몇 회차가 지나도 덮지 않고 말한다(judge · credsync.js hadAt). 사람이 그 자리에 다른 값을 넣으면 풀린다. ‘겹치지 않으니 이 서버의 줄’ 이라고 하던 판은 화면이 ‘다른 서버면 그대로 두세요’ 라고 한 줄을 말없이 덮었다(7 · 8차 재현).
 *   다른 VM 이 보인 적 없는 자리까지 이렇게 두지 말 것 — 이 서버의 줄에 든 틀린 비밀번호가 남는다.
 */
const theirs = async (p, r) => { const v = p.sid && r.others ? valueOf(p) : null; return v != null && v !== r.cur && v !== r.prev && r.others.split(',').includes(await L.fingerprint(v)) && !await L.loginProved(await L.pastFps(r.key, r.account), v); };   // sid — 등록 줄만이다(VM 번호로 찾는 게스트 계정은 다른 VM 의 것일 수 없다)
/** 저장 자리 하나의 판정 — '' 할 일 없음 · again 다시 저장하면 된다 · back 저장했는데 바꾸기 전의 값으로 돌아갔다 · differs 사람이 넣은 값이거나 알 수 없는 값 · unread 못 읽음 · hold 같은 서버인지 몰라 적지 않은 자리에 바꾸기 전의 값이 있다. */
async function judge(p, r) {
  const value = valueOf(p); if (p.state === 'moved' || r.stale || (value == null ? p.loose : value === r.cur)) return '';
  const before = L.seenFps(r.seen); const left = before.includes(await leftFp(p));   // 바꿀 때 같은 서버인지 몰라 적지 않고 둔(또는 아직 적지 못한) 바로 그 값이다
  const kept = left ? L.seenClosed(r.seen) : L.seenStored(r.seen); const open = r.seen != null && !kept;   // kept = 이 자리에 적은 것(또는 적지 않기로 한 것)을 확인했다 — ‘~’ 뒤에 남은 자리는 둔 값이 그대로 있는 것뿐이다: 모르는 자리를 모두 남았다고 보던 판은, 적은 뒤에 주인이 되돌려 놓은 다른 서버의 줄(SSH 포트로 갈린 줄)을 재검증이 다시 덮었다(8차 재현) · open = 아직 아니다 · 둘 다 아니면 모른다(이 칸이 없던 판이 확정)
  const redo = r.cur == null ? 'differs' : kept ? 'back' : 'again';   // 포탈에 바꾸기 전의 값이 있을 때 — 원장의 값을 못 열면(암호화 키가 바뀜) 재검증도 저장할 수 없다
  // 같은 서버인지 확실하지 않은 자리(머리말) — 일부러 적지 않았거나(hold) 저장을 확인한 뒤의 것이면 말하기만 한다. 포트 · 복제본으로 갈린 자리에 줄이 없으면(shared) 사람이 공통 비밀번호로 되돌린 것이다: 다른 서버라는 답이다(법인만 모르는 자리는 같은 서버일 때 공통 계정 전체가 멈추므로 말한다)
  const other = await theirs(p, r);   // 겹침이 풀렸어도 그 줄이 어느 VM 의 것인지는 모른다
  if (p.hold || other || (p.loose && !open)) return !(p.shared && (p.hold || (other && !p.loose) || p.port)) && (left || await wasOurs(value, r)) ? 'hold' : '';
  if (left && !p.loose && !p.maybe) return r.cur == null ? 'differs' : 'again';   // 이제 이 서버의 줄인 것을 안다 — 적은 적이 없으므로 ‘돌아감’ 이 아니다
  if (p.port && value !== r.prev) return left ? 'hold' : '';   // SSH 포트로 갈라진 자리는 ‘적으려다 못 적은 바꾸기 전의 값’ 일 때만 우리 일이다
  if (value == null || (p.shared && open && !p.loose)) return open && !p.maybe ? redo : p.empty ? '' : 'unread';
  if (await oursAt(p, value, r)) return redo;
  if (p.loose) return left || await wasOurs(value, r) ? 'hold' : '';   // 주소만 같은 다른 서버의 비밀번호일 수 있다(법인이 적혀 있지 않은 등록 항목) — 이 서버의 값인 줄 모른다
  if (r.seen == null) return '';   // 이 칸이 없던 판이 확정했다 — 지나온 값이 아니면 사람이 새로 넣은 값으로 본다
  const combo = jparse(r.combo, null); if (combo?.a === r.account && combo.fp) before.push(combo.fp);   // 확정할 때 못 읽었으면(‘?’) 사전 점검에서 통했던 값으로 가린다
  return before.includes(await L.fingerprint(value)) ? redo : open ? 'differs' : '';   // 저장을 확인한 뒤에 바뀐 값 = 사람이 새로 넣은 값이다
}
export const _judgeForTest = judge;
/**
 * 확정하기 전에 지금의 저장 자리들에 대해 아는 것(hadKey → 판정 — `row.had`: seenBefore · credsync.js judgeServer) — 'again' = 앞 회차가 적지 못한 채 남은 값(그 재검증이 지금 돌면 다시 적을 자리다 — judge) · 'theirs' = 다른 VM 의 것일 수 있는 값(theirs — 앞 회차의 표지와 상관없다).
 *   'again' 은 앞 표지에서 이어받는다 — 새 표지가 앞 표지를 밀어낸다: 이어받지 않던 판은, 재검증 전에 또 바꾸면 같은 서버인지 몰라 두었던 줄에 앞앞 비밀번호가 남았다(7차 재현). **앞 회차가 적었을 줄만이다** — 지금 회차의 눈으로 보면, 앞 회차를 만들 때 켜져 있던 다른 VM 의 줄까지 덮는다. 원장에 확정하기 **전에** 부른다.
 */
export async function carried(row, account, view = storeView()) {
  const db = await pwDb(); const l = db.get('SELECT key, account, cur, prev, seen, others FROM ledger WHERE key = ? AND account = ?', row.key, account); const out = new Map(); if (!l) return out;
  const at = String(l.seen || '').indexOf('|'); const seen = at < 0 ? '' : l.seen.slice(at + 1); const r = { ...l, cur: openOr(l.cur), prev: openOr(l.prev), seen };
  const t = L.seenClosed(seen) ? null : db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', l.seen.slice(0, at), l.key);
  if (t) {
    const moved = await movedVms(); const eyes = lightRow(t, (reg, host, family) => { const n = moved(reg, host, family); return n?.host === host ? null : n; });   // 앞 회차의 눈 — 그 회차를 만들 때 이미 겹쳤으면 그 재검증도 적지 않는 자리다. 지금만 겹치거나 지금만 모르는 것은 이번 회차가 스스로 가린다(주소를 옮겼을 때만 지금의 답)
    for (const p of await view(eyes, account)) { const v = valueOf(p); if (v != null && await wasOurs(v, r)) out.set(hadKey(p.sid, v), await judge(eyes.late ? { ...p, hold: false } : p, r)); }
  }
  if (l.others) for (const p of await view(row, account)) if (await theirs(p, r)) out.set(hadKey(p.sid, valueOf(p)), 'theirs');
  return out;
}

/** 이 회차가 **마지막으로** 확정한 (서버, 계정) — 뒤에 다른 회차가 다시 바꾼 것은 그 회차의 일이다. */
const MINE = `SELECT DISTINCT h.key, h.account, l.cur, l.prev, l.seen, ${DOUBTED_KIN('l')} AS maybe, t.name, t.corp, t.ref, t.channel, t.exec, t.combo, t.edge_unsaved, t.edge_by, t.edge_kept, EXISTS (SELECT 1 FROM ledger_stale st WHERE st.key = h.key AND st.account = h.account) AS stale,
    (t.login_account <> h.account AND EXISTS (SELECT 1 FROM ledger_stale sl WHERE sl.key = h.key AND sl.account = t.login_account)) AS noway
    , l.others
  FROM ledger_hist h JOIN op_targets t ON t.op_id = h.op_id AND t.key = h.key JOIN ledger l ON l.key = h.key AND l.account = h.account
  WHERE h.op_id = ? AND h.key >= ? AND h.key <= ? AND h.event = 'verified'
    AND NOT EXISTS (SELECT 1 FROM ledger_hist n WHERE n.key = h.key AND n.account = h.account AND n.event = 'verified' AND n.id > h.id AND n.op_id IS NOT h.op_id)`;
const openOr = (v) => { const o = v ? openStrict(v) : null; return o?.ok ? o.value : null; };
const mineOf = (db, opId, from, to) => db.all(MINE, opId, from, to).map((r) => ({ ...r, cur: openOr(r.cur), prev: openOr(r.prev), mark: r.seen, seen: L.seenFor(r.seen, opId), stale: r.stale === 1 }));   // mark = 적힌 그대로

/** 그 번호를 **뒤에 다른 서버가** 이어받았는가 — vCenter 를 다시 세우면 같은 번호가 다른 VM 에 붙는다. 그러면 그 번호의 게스트 계정은 뒤 VM 의 것이다(물리 서버는 등록 줄의 자리로 가린다). */
const LATER = 'EXISTS (SELECT 1 FROM recs n WHERE n.reg = r.reg AND n.key <> r.key AND n.at > r.at)';
const passedOn = (db, key) => !!db.get(`SELECT 1 FROM recs r WHERE r.key = ? AND ${LATER}`, key);
/**
 * 같은 서버의 다른 기록들(대상 번호 → 등록 번호와 접속처) — 다른 저장 자리를 찾을 재료다. **지금도 같은 서버이고 이름까지 같은 것**만: 앞의 짝은 지금 다른 서버일 수 있다.
 *  짝 표가 없던 판이 만든 회차는 그 줄에 적힌 짝으로 본다(재현 — 올린 뒤에도 남은 옛 비밀번호를 말하지 않았다). 그 짝은 접속처를 적은 기록이 없을 수 있다(번호와 이름만 준다).
 */
function kinRows(db, opId, from, to) {
  const hints = new Map(); const told = new Map();   // told — 회차에 적힌 짝의 이름
  for (const r of db.all('SELECT key, name, ref FROM op_targets WHERE op_id = ? AND key >= ? AND key <= ?', opId, from, to)) { const ref = jparse(r.ref, {}); hints.set(r.key, hintOf(r.key, r.name, ref)); if (ref.twin?.key) told.set(ref.twin.key, ref.twin.name); }
  const near = [...relatedIn(db, [...hints.keys()], hints)].map(([key, list]) => [key, list.filter((x) => x.named && x.now).map((x) => x.key)]).filter(([, list]) => list.length); if (!near.length) return new Map();
  const recs = new Map(db.all(`SELECT r.key, r.reg, r.host, r.port, r.corp, r.place, r.name, ${LATER} AS late FROM recs r WHERE r.key IN (SELECT value FROM json_each(?))`, JSON.stringify([...new Set(near.flatMap(([, list]) => list))])).map((r) => [r.key, r]));
  return new Map(near.map(([key, list]) => [key, list.map((k) => recs.get(k) || { reg: k, name: told.get(k) }).filter((r) => !(r.late && r.reg.startsWith('vm:')))]));
}

/** 지금 그 서버를 맡은 곳 — 회차의 줄에는 마지막으로 실행한 곳이 적혀 있다. 앞 담당의 표지가 남은 서버에서만 묻는다(등록부를 읽는다). 정할 수 없으면 적힌 곳. */
let _execNow = execNow;
export const _setDutyForTest = (fn = execNow) => { _execNow = fn; };
const dutyIn = (op) => { let ask = null; return async (r) => { ask ??= await _execNow(op.kind, op.cfg.edges, op.created_at).catch(() => () => null); try { const to = ask(r, 're'); return to && !to.reason ? to.exec : r.exec; } catch { return r.exec; } }; };

/** 저장처의 이름 — 법인 엣지의 등록부(그 밖은 모두 이 포탈의 것이다). */
export const edgePlace = (agent) => `법인 엣지 ${agent}`;
/** 재검증이 할 일이 남은 저장처(순수) — `unsavedOf` 의 답에서. @returns {(agent?:string) => boolean} 그 엣지(없으면 이 포탈)에 남았는가 */
export function todoAt(map) {
  const all = new Set([...map.values()].flatMap((e) => [...e.todo])); const here = [...all].some((w) => !w.startsWith(edgePlace('')));
  return (agent = '') => (agent ? [...all].some((w) => w === edgePlace(agent) || w.startsWith(`${edgePlace(agent)} — `)) : here);
}
/**
 * 이 회차의 저장하지 못한 서버. 포탈의 등록부는 한 번만 읽고 시간 기준으로 양보한다.
 * @param {{id:string, cfg:object}} op opRow @param {{settle?:boolean}} [o] settle = 포탈에 적힌 것을 확인한 계정에 그 표지를 적는다(실행이 끝날 때 · 닫을 때)
 * @returns {Promise<Map<string, {again:Set<string>, edge:Set<string>, look:Set<string>, kinds:Set<string>, where:Set<string>, todo:Set<string>, held?:true|'edge', wait?:boolean, mute?:boolean, notes:string[]}>>} 대상 번호 → again/edge = 재검증이 로그인을 확인하고 다시 저장할 계정 · look = 엣지의 값이 다르거나 읽히지 않아 재검증으로 **다시 물어야** 지금 상태를 아는 계정 · kinds = again·edge·back·hand·unread·hold(화면이 세는 갈래) · todo = 재검증이 다시 저장하거나 읽어야 할 것이 남은 저장처 · held('edge' = 엣지의 등록부에 있는 항목뿐이다) · wait · mute = hold 의 까닭(같은 서버인지 알 수 없다 · 겹치는지 아직 확인하지 못했다 · 이 VM 이 주소를 알려 오지 않는다)
 */
export async function unsavedOf(op, { settle = false } = {}) {
  const out = new Map(); if (op?.cfg?.settings?.credSync === false) return out;
  await fillOldRefs(op.id); const db = await pwDb(); const view = storeView({ split: splitOn(op) }); const moved = await movedVms(); const pause = createYielder(); let last = ''; const dutyOf = dutyIn(op);
  for (;;) {
    await pause(); const keys = db.all('SELECT key FROM op_targets WHERE op_id = ? AND key > ? ORDER BY key LIMIT ?', op.id, last, PAGE); if (!keys.length) return out;
    last = keys.at(-1).key; const stored = []; const noted = []; let kin = null;   // kin — 견줄 것이 있는 조각에서만 찾는다(아직 한 대도 확정하지 않은 2만 대 회차가 화면을 열 때마다 0.1초씩 멈췄다)
    for (const r of mineOf(db, op.id, keys[0].key, last)) {
      await pause();
      const light = lightRow(r, moved); const vm = String(light.reg || r.key).startsWith('vm:'); const blind = light.sameIp !== '?' ? '' : light.mute ? 'holdMute' : 'holdWait';   // blind — 겹치는지 아직 모른다(oldRefs.js). ‘같은 서버인지 알 수 없다’ 가 아니라 기다리면 풀리는 일이다 — 이 VM 이 주소를 알려 오지 않는 것이면 기다린다고 풀리지 않는다
      const mark = (kind, where, code = kind, again = !['hand', 'unread', 'hold'].includes(kind)) => { let e = out.get(r.key); if (!e) { e = { again: new Set(), edge: new Set(), look: new Set(), kinds: new Set(), where: new Set(), todo: new Set(), notes: [] }; out.set(r.key, e); } if (again) e[kind === 'edge' ? 'edge' : 'again'].add(r.account); e.kinds.add(kind); if (kind !== 'hand' && kind !== 'hold') e.todo.add(where); if (kind !== 'hold') e.where.add(where); else { const why = code === 'holdWait' ? 'wait' : code === 'holdMute' ? 'mute' : 'held'; e[why] = e[why] === true || code !== 'holdEdge' || 'edge'; } const n = LABEL[code](where); if (!e.notes.includes(n)) e.notes.push(n); };
      const places = await view(light, r.account); const found = []; for (const p of places) { const j = await judge(p, r); if (j) found.push([p, j]); }
      const at = r.edge_kept || (r.edge_unsaved && r.edge_by != null && !sameExec(r.exec, `edge:${r.edge_by}`)) ? await dutyOf(r) : r.exec; const code = toldOf(toldHere({ ...r, exec: at }), r.account); const heir = vm && (found.length > 0 || code !== '') && passedOn(db, r.key);   // 이 번호의 게스트 계정은 이제 다른 VM 의 것이다 — 그 VM 의 맞는 비밀번호를 ‘바꾼 값과 다르다’ 고 했다(4차 반증 재현). 같은 주소의 등록 항목은 번호로 찾은 것이 아니라 그대로 본다
      // 이 계정은 로그인할 계정으로 들어가야 확인되는데 그 값이 거부됐다 — ‘재검증을 누르면 다시 저장합니다’ 라고 하면 눌러도 아무 일이 없다(재현). 직접 넣으라고 하되, 그 로그인이 되살아나면 재검증이 저장하게 둔다
      const noway = r.noway === 1 && (light.family === 'linux' || r.channel === 'winrm');
      for (const [p, j] of found) { if (heir && p.where.startsWith('gpu-guest')) continue; if (noway && (j === 'again' || j === 'back')) mark('hand', p.where, 'noway', true); else mark(j === 'differs' ? 'hand' : j, p.where, j !== 'hold' ? j : blind || (p.line ? 'holdLine' : j)); }
      if (settle) { const now = await othersIn(places, r.cur); if (now.length) noted.push([r.key, r.account, now]); }   // 표지가 굳었어도 적는다 — 지금 적어 두지 않으면 그 VM 이 꺼진 뒤의 재검증 · 다음 회차가 덮는다
      if (settle && !L.seenClosed(r.seen)) {
        const rest = places.filter((p) => !(p.state === 'moved' || (p.value != null && p.value === r.cur && !p.queued))); const left = []; for (const p of rest) if (p.loose || await theirs(p, r)) left.push(p); const kept = L.seenStored(r.seen);   // kept(‘~’) — 적을 자리는 앞에서 확인했다: 그 뒤에 사람이 고친 값은 보지 않는다
        let half = false; const open = []; for (const p of rest) { const v = valueOf(p); const due = v === r.prev || await judge(p, { ...r, stale: false }) === 'again'; if (p.hold ? light.late : due) half = true; if (due) open.push(await leftFp(p)); }   // 적지 않고 둔 자리가 뒤에 우리 일이 될 수 있다 · 이제 이 서버의 줄인 것을 알지만 아직 적지 못했다(끝난 일로 굳히면 재검증 없이 닫은 회차가 ‘돌아갔다’ 고 말했다 — 적은 적이 없다). open — 그 값을 적어 두어야 ‘~’ 뒤에도 남은 자리인 것을 안다(judge 의 kept)
        if ((kept || left.length === rest.length) && (!half || (r.seen != null && !kept))) { const now = new Set(); for (const p of left) now.add(await leftFp(p)).add(await oursFp(p)); stored.push({ ...r, half, open, gone: new Set(L.seenFps(r.seen).filter((fp) => fp[0] === '?' && fp !== UNKNOWN && !now.has(fp))) }); }
      }
      if (!r.stale && !r.maybe && r.cur != null) {
        if (!kin) kin = op.kind === 'os' ? kinRows(db, op.id, keys[0].key, last) : new Map();
        const near = light.moved ? kin.get(r.key)?.filter((k) => k.reg.startsWith('vm:') || k.host === light.host || light.ips?.includes(k.host)) : kin.get(r.key);   // 내준 주소의 등록 줄은 이제 이 VM 에 닿지 않는다 — 다른 서버의 맞는 비밀번호를 ‘바꾼 값과 다르다’ 고 했다(재현)
        for (const p of await view.others(light, r.account, near)) {
          if (p.loose) { if (p.state === 'value' && p.value !== r.cur && await wasOurs(p.value, r)) mark('hold', p.at, blind || 'holdShared'); continue; }   // 같은 서버인지 모른다 — 지나온 값일 때만(위 judge 의 hold 와 같은 규칙)
          if (p.state === 'unreadable') mark('unread', p.at); else if (p.value !== r.cur) mark('hand', p.at, p.how === 'shared' ? 'otherShared' : p.how === 'vc' ? 'otherVc' : 'other');
        }
      }
      if (code && !r.stale && !heir) {
        const where = edgePlace(String(at || '').slice(5)); const hand = Object.hasOwn(EDGE_HAND, code) ? (vm && code === 'differs' ? 'edgeGuest' : EDGE_HAND[code]) : '';
        if (hand) mark('hand', where, hand); else if (code === 'unreadable') mark('unread', where); else if (code === WAIT_CODE || isHeldCode(code)) mark('hold', where, blind || (code === WAIT_CODE && !light.sameIp ? 'holdWait' : r.key.startsWith('idrac:') ? 'hold' : 'holdEdge')); else mark('edge', `${where} — ${CREDSYNC_REASONS[code] || CREDSYNC_REASONS.internal}`, 'again');
        // 엣지의 등록부는 여기서 볼 수 없다 — 다시 묻지 않으면, 안내대로 엣지의 값을 고치고 ‘재검증’ 을 눌러도 일부 계정만 바뀐 서버(변경됨이 아닌)는 표시가 남았다(재현). 덮어도 되는 값의 지문이 함께 가므로 사람이 넣은 값은 덮지 않는다
        if (!notWritten(code) || code === WAIT_CODE) out.get(r.key).look.add(r.account);
      }
    }
    if (noted.length) db.tx(() => { for (const x of noted) L.addOthers(db, ...x); });
    await L.markStored(op.id, stored);
  }
}

/** 화면 · 응답에 싣는 요약(서버 수와 고정 문구 — 계정 이름 · 값 없음). toSave = 재검증이 로그인을 확인하고 다시 저장할 서버(적지 못함 · 앞 값으로 돌아감) — 사람이 직접 볼 서버(hand)는 재검증이 덮지 않는다. */
export function unsavedSummary(map) {
  const c = { again: 0, edge: 0, back: 0, hand: 0, unread: 0, hold: 0 }; for (const e of map.values()) for (const k of e.kinds) c[k] += 1;
  const redo = [...map.values()].filter((e) => e.kinds.has('again') || e.kinds.has('edge')).length; const held = [...map.values()].filter((e) => e.held).length; const wait = [...map.values()].filter((e) => e.wait).length; const mute = [...map.values()].filter((e) => e.mute).length;
  // VM 대상만 — 등록 줄에 다른 vCenter 가 적히면 다른 서버라는 답이다(storeEntry.js sameServer). 물리 서버 · iDRAC 의 줄은 그 칸으로 갈리지 않는다. 스토리지 화면의 ‘법인’ 은 법인 묶음이라 적어도 이 표시가 남는다(7차 재현). 엣지가 맡은 법인이면 수집 경로를 비운 행은 엣지로 옮기는 행이라 거부된다 — 지금 자리(중앙)에 두라고 함께 적는다(8차 재현). 엣지의 항목에는 말하지 않는다: 적힌 대로 하면 ‘엣지 배포 목록에 있는 서버’ 라 거부되고 표시도 남는다(재현)
  const byCorp = [...map].some(([key, e]) => e.held === true && key.startsWith('vm:')) ? ' VM 과 주소가 겹친 다른 법인의 서버면, 베어메탈 사용률의 ‘CSV · Excel 로 서버 등록’ 에서 그 항목의 corp 열에 그 법인을, collect_via 열에 central 을 적으면 이 표시가 사라집니다(스토리지 화면의 ‘법인’ 칸으로는 사라지지 않습니다).' : '';
  const lines = [
    redo ? `바뀐 비밀번호를 포탈에 저장하지 못한 서버 ${redo}대 — 저장하지 못한 까닭을 고친 뒤 ‘재검증’ 을 누르면 로그인을 확인하고 다시 저장합니다(그때까지 수집 로그인이 거부될 수 있습니다).` : '',
    c.hand ? `저장된 비밀번호를 직접 확인할 서버 ${c.hand}대 — 포탈(또는 법인 엣지)에 저장된 값이 바꾼 값과 다릅니다. 덮어쓰지 않으니 맞는 값을 직접 넣으세요(법인 엣지의 서버는 넣은 뒤 ‘재검증’ 을 눌러야 확인됩니다).` : '',
    c.back ? `포탈의 비밀번호가 바꾸기 전의 값으로 돌아간 서버 ${c.back}대 — 백업을 되돌렸거나 옛 값을 다시 넣은 경우입니다. ‘재검증’ 을 누르면 바꾼 값으로 로그인되는지 확인하고, 되면 그 값을 다시 저장합니다(장비의 비밀번호도 되돌렸으면 거부되고 포탈의 값은 그대로 둡니다).` : '',
    c.unread ? `포탈(또는 법인 엣지)에 저장된 비밀번호를 읽지 못해 확인하지 못한 서버 ${c.unread}대(법인 엣지의 서버는 읽히게 고친 뒤 ‘재검증’ 을 눌러야 확인됩니다).` : '',
    held ? `주소는 같지만 같은 서버인지 알 수 없어 새 비밀번호를 적지 않은 등록 항목이 있는 서버 ${held}대 — 같은 서버면 새 비밀번호를 직접 넣으세요(넣지 않으면 그 항목의 수집이 거부됩니다). 다른 서버면 그대로 두면 됩니다 — 공통 계정을 쓰는 서버면 ‘공통 비밀번호로 되돌리기’ 로 이 서버만의 비밀번호를 지우세요(두면 공통 비밀번호를 바꿔도 따라가지 않습니다).${byCorp} 법인 엣지의 서버는 고친 뒤 ‘재검증’ 을 눌러야 이 표시가 사라집니다.` : '',
    wait ? `같은 주소를 쓰는 다른 VM 이 있는지 아직 확인하지 못해 새 비밀번호를 적지 않은 등록 항목이 있는 서버 ${wait}대 — vCenter 의 VM 목록을 다시 받은 뒤 ‘재검증’ 을 누르면 다시 가려, 겹치지 않으면 새 비밀번호를 적습니다(그때까지 그 항목의 수집이 거부될 수 있습니다).` : '',
    mute ? `지금 IP 주소를 알려 오지 않아 같은 서버인지 확인하지 못해 새 비밀번호를 적지 않은 등록 항목이 있는 서버 ${mute}대 — VM 은 켜져 있는데 게스트의 주소가 보이지 않습니다. VMware Tools 와 게스트의 네트워크를 확인하고 주소가 다시 보이면 ‘재검증’ 을 누르세요. 같은 서버가 분명하면 새 비밀번호를 직접 넣으세요(그때까지 그 항목의 수집이 거부될 수 있습니다).` : '',
  ].filter(Boolean);
  return { ...c, toSave: [...map.values()].filter((e) => ['again', 'edge', 'back'].some((k) => e.kinds.has(k))).length, lines, text: lines.join(' '), left: [...map.values()].filter((e) => e.kinds.has('again') || e.kinds.has('edge') || e.kinds.has('hand')).length };
}

/* 화면은 회차를 몇 초마다 다시 읽는다 — 견주는 데 걸린 시간의 20배(최소 5초) 동안 같은 답을 쓴다. 실행이 끝나거나 닫으면 잊는다. */
const _seen = new Map(); const KEEP_MS = 5_000;
export function unsavedView(op) {
  const m = _seen.get(op.id); const t = Date.now(); if (m && (!m.done || (t >= m.done && t < m.until))) return m.p;
  const e = { done: 0, until: 0, p: null }; if (_seen.size > 50) _seen.clear();
  e.p = unsavedOf(op).then((map) => { e.done = Date.now(); e.until = e.done + Math.max(KEEP_MS, (e.done - t) * 20); return map; }, (err) => { if (_seen.get(op.id) === e) _seen.delete(op.id); throw err; });
  _seen.set(op.id, e); return e.p;
}
export const forgetView = (opId) => { _seen.delete(opId); };

/** 대상 메모 = 저장하지 못한 것(맨 앞) + 적어 둔 메모. 앞 판이 적어 둔 실패 글 · 적지 않은 자리(hold)를 바꾼 순간에 적은 글과, 지금 저장되지 않은 자리의 ‘갱신’ 글(모아 쓰다 실패한 게스트 설정)은 뺀다 — 지금 판정이 대신한다. */
export const withNotes = (detail, e) => [...(e?.notes || []), ...String(detail || '').split(' · ').filter((x) => x && !x.startsWith(UNSAVED_NOTE) && !(e?.kinds?.has('hold') && HELD_NOTE.some((h) => x.includes(h))) && !(/^(?:저장 계정 갱신|엣지 배포 사본 갱신 예약)\(/.test(x) && e?.where.has(x.slice(x.indexOf('(') + 1, -1))))].join(' · ');

/**
 * 재검증에서 **로그인이 통한** 계정만 다시 저장한다 — 포탈의 값이 바꾸기 전의 값일 때만. 묶음의 서버들을 모아 등록부마다 한 번 쓴다.
 * @param {Array<{t:object, ok:Set<string>}>} list 대상 행과 이번에 통한 계정들 @returns {Promise<Map<string, string[]>>} 대상 번호 → 대상 메모에 붙일 조각
 */
export async function saveAgain(op, list, view = null) {
  const split = splitOn(op); view ||= storeView({ split }); const db = await pwDb(); const moved = await movedVms(); const work = []; const notes = new Map();
  for (const { t, ok } of list) for (const r of mineOf(db, op.id, t.key, t.key)) {
    if (!ok.has(r.account) || r.cur == null) continue;
    const row = lightRow(t, moved); const over = new Set(); const hold = new Set(); const gone = new Set();   // hold = 같은 서버인지 확실하지 않고 다시 적을 자리도 아닌 항목 · gone = 이번에 적을 둔 자리의 지문
    for (const p of await view(row, r.account)) if (['again', 'back'].includes(await judge(p, { ...r, stale: false }))) { over.add(p.value ?? ''); gone.add(await leftFp(p)); } else if (p.sid && (p.loose || await theirs(p, r))) hold.add(p.sid);   // 방금 로그인이 통했다 — 낡음 표지는 이 뒤에 지워진다
    if (over.size) work.push({ r, gone, item: { row, account: r.account, value: r.cur, over, hold } });
  }
  if (!work.length) return notes;
  const stored = [];
  for (const [i, s] of (await syncStoredMany(work.map((w) => w.item), { opId: op.id, split })).entries()) {
    const { r, item, gone } = work[i]; if (s.updated.length) notes.set(r.key, (notes.get(r.key) || []).concat([...new Set(s.updated)].map((u) => `저장 계정 갱신(${u})`)));
    if (!s.failed.length && !s.skipped.length && !s.updated.some((u) => u.startsWith('gpu-guest'))) stored.push({ ...r, half: item.row.late, gone });   // 건너뜀 = 그 사이 사람이 바꿨다(적은 것이 아니다)
  }
  await L.markStored(op.id, stored);
  return notes;
}

/**
 * 엣지가 알려 온 표지 가운데 **지금 이 서버를 맡은 엣지가** 말한 것(순수) — 담당이 중앙이나 다른 엣지로 바뀌면 앞 엣지의 등록부는 이 서버를 수집하는 데 쓰이지 않는다. 그 엣지는 더 회신하지 않으므로, 표시가 영영 남고
 *   서버 메모는 이름이 빈 엣지를 탓했다(4차 반증 4C-4 재현). 지우지 않는 까닭: 담당이 돌아오면 다시 그 등록부의 일이다. 누가 말했는지 모르면(앞 판이 적은 것) 지금 엣지가 말한 것으로 본다.
 * @param {{exec:string, edge_unsaved:?string, edge_by:?string, edge_kept:?string}} t 대상 행
 */
export const toldHere = (t) => {
  if (!String(t.exec || '').startsWith('edge:')) return null;
  return t.edge_by == null || sameExec(t.exec, `edge:${t.edge_by}`) ? t.edge_unsaved : keptBy(t).find(([a]) => sameExec(t.exec, `edge:${a}`))?.[1] ?? null;
};
/** 앞의 담당 엣지들이 알려 온 채 남은 것 — [[엣지, 표지(JSON 글)], …]. 다른 엣지가 답하는 순간 지우던 판은, 담당이 돌아온 뒤 그 엣지에 옛 비밀번호가 남은 것을 말하지 않았다(재현 — 디스크가 찬 엣지를 고치는 동안 다른 엣지에 맡겼다가 되돌림). */
const keptBy = (t) => (jparse(t.edge_kept, null) || []).filter((x) => Array.isArray(x) && x.length === 2);
/** `op_targets.edge_unsaved` 의 한 계정 — 까닭 코드. 없으면 ''. */
const toldOf = (raw, account) => { const v = jparse(raw, null)?.[account]; return typeof v === 'string' ? v : ''; };
/** 적지 못한 채인가 — 사람이 고칠 것(EDGE_HAND) · unreadable · 같은 서버인지 몰라 적지 않은 것은 엣지가 적으려다 못 한 것이 아니다. 겹치는지 아직 몰라서 적지 말라고 한 것(WAIT_CODE)은 적지 못한 채다 — 분명해지면 확실하지 않은 줄(법인이 비어 있는 줄)에도 적어야 한다. */
const notWritten = (code) => !!code && code !== 'unreadable' && !Object.hasOwn(EDGE_HAND, code) && !isHeldCode(code);
/**
 * 법인 엣지 묶음에 싣는 지문 — key = 엣지가 자기 값의 지문을 낼 열쇠 · over = 재검증에서 (대상 → 계정 → 덮어도 되는 값의 지문들). 덮어도 되는 값 = 이 계정이 지나온 값(엣지가 알려 온 ‘바꾸기 직전에 있던 값’ 을 포함한다 — noteEdge).
 *   '' 는 비었거나 읽지 못한 값이다 — 적지 못했다고 알려 온 계정에만 준다(그 밖의 못 읽은 값은 지우지 않고 알린다). 지문 열쇠를 못 열면 덮어도 되는 값이 없다(다르면 알리기만 한다).
 */
export async function edgeMarks(list) {
  let key = ''; try { key = await L.edgeKey(); } catch { /* 지문 열쇠를 못 여는 설치 */ } if (!list) return { key, over: null };
  const over = new Map();
  for (const x of list) {
    const by = {}; over.set(x.key, by);
    for (const a of x.accounts) by[a] = [...(key ? await L.pastFps(x.key, a) : []), ...(notWritten(toldOf(x.told, a)) ? [''] : [])];
  }
  return { key, over };
}

/**
 * 첫 검증 묶음에 싣는 바꾸기 전 값들의 지문(대상 → 계정 → [바로 앞의 값, 그 앞의 값들 …] — 바로 앞의 값을 모르면 첫 칸이 비어 있다). 변경 묶음과 달리 엣지는 바꾸기 전의 값을 모른다 — 싣지 않던 판은 바꾼 직후 연결이 끊긴 서버를 ‘검증’ 으로 확정하면, 엣지가
 *   같은 서버인지 확실하지 않은 등록 항목에 새 값을 적지도 말하지도 않았다(중앙에서 도는 서버는 적었다 — 재현). 바로 앞의 값 = 사전 점검에서 통한 값(회차의 후보에서 찾는다 · root 는 su 로 통한 값), 없으면 원장의 현재 값(아직 확정하기 전이라 그것이 바꾸기 전의 값이다).
 * @param {string} key 엣지와 함께 쓰는 지문 열쇠(edgeMarks) @param {Array<{key:string, combo:string, accounts:string[]}>} list @param {Array<{fp:string, value:string}>} cands
 */
export async function firstMarks(key, list, cands) {
  const out = new Map();
  for (const x of list) {
    const by = {}; out.set(x.key, by); const combo = jparse(x.combo, null);
    for (const a of x.accounts) {
      const c = await L.currentValue(x.key, a); const cur = c.ok ? L.edgeMark(key, c.value) : ''; const hit = [combo?.a === a ? combo.fp : '', a === 'root' ? combo?.rfp : ''].map((fp) => fp && cands.find((y) => y.fp === fp)?.value).find(Boolean);
      by[a] = [...new Set([hit ? L.edgeMark(key, hit) : cur, cur, ...await L.pastFps(x.key, a)])].filter((v, i) => i === 0 || v);
    }
  }
  return out;
}

/**
 * 법인 엣지의 회신을 적는다 — 엣지가 저장을 시도한 계정(이 묶음에서 확인된 계정)만 바꾼다. 묶음에 없던 서버 · 계정은 받지 않는다.
 * 엣지가 알려 온 ‘바꾸기 직전에 있던 값’ 의 지문은 원장의 지나온 값에 보탠다 — 회차 칸에 적던 판은 저장이 끝나거나 ‘다름’ 이 되면 지워져, 이전 값을 모르는 계정은 그 뒤 되돌아간 옛 값을 알아보지 못했다(재현).
 * @param {Map<string, Set<string>>} sent 이 묶음에 실어 보낸 (서버 → 계정) @param {object[]} results 엣지의 결과 @param {Array<{key:string, account:string, code:string, at?:string}>} unsaved 정제한 회신(at = 적지 못했을 때 있던 값의 지문)
 * @param {Array<{key:string, account:string, at:string}>} [was] 저장하면서 밀어낸 값의 지문 @param {string} [agent] 회신한 엣지 — 다른 엣지가 남긴 것 위에 잇지 않는다(등록부가 다르다) @param {Set<string>|null} [late] 겹치는지 아직 모르는 채로 보낸 서버들
 */
export async function noteEdge(opId, sent, results, unsaved, was = [], agent = '', late = null) {
  const db = await pwDb(); const byKey = new Map((Array.isArray(results) ? results : []).filter((r) => typeof r?.key === 'string').map((r) => [r.key, r])); let bad = 0;
  const asis = new Set(unsaved.filter((u) => u.code === 'differs').map((u) => `${u.key}\n${u.account}`));   // 덮지 않은 줄이 남은 계정 — 앞 판의 엣지는 그 줄의 값까지 ‘밀어낸 값’ 에 싣는다(credsync.js): 지나온 값으로 적으면 다음 재검증이 그 줄을 덮는다
  db.tx(() => {
    for (const x of [...was.filter((w) => !asis.has(`${w.key}\n${w.account}`)), ...unsaved]) if (x.at && sent.get(x.key)?.has(x.account)) L.addPast(db, x.key, x.account, x.at);
    for (const [key, accounts] of sent) {
      const done = (Array.isArray(byKey.get(key)?.accounts) ? byKey.get(key).accounts : []).filter((a) => a?.state === 'changed' && accounts.has(a.account)).map((a) => a.account);
      const miss = unsaved.filter((u) => u.key === key && accounts.has(u.account)); if (!done.length && !miss.length) continue;
      const old = db.get('SELECT edge_unsaved, edge_by, edge_kept FROM op_targets WHERE op_id = ? AND key = ?', opId, key) || {}; const other = agent && old.edge_by != null && !sameExec(old.edge_by, agent);
      const me = agent || old.edge_by || ''; const cur = { ...jparse(toldHere({ ...old, exec: `edge:${me}` }), {}) }; const kept = keptBy(old).filter(([a]) => !sameExec(a, me)); if (other && old.edge_unsaved) kept.push([old.edge_by, old.edge_unsaved]);
      const had = JSON.stringify(cur); for (const a of done) delete cur[a];
      for (const u of miss) {
        bad += 1; const before = toldOf(had, u.account); const code = u.code === 'same-host-unsure' && late?.has(key) ? WAIT_CODE : u.code;
        cur[u.account] = code === 'unreadable' && notWritten(before) ? before : code;   // 아직 못 적은 채로 읽지도 못했다 — ‘적지 못함’ 을 지우면 빈 값 · 못 읽은 값에 다시 적을 수 없다
      }
      db.run('UPDATE op_targets SET edge_unsaved = ?, edge_by = ?, edge_kept = ? WHERE op_id = ? AND key = ?', Object.keys(cur).length ? JSON.stringify(cur) : '', me || null, kept.length ? JSON.stringify(kept) : null, opId, key);
    }
  });
  return bad;
}
