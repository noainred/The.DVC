/**
 * inventory/natureView.js — VM 성격 수동 지정의 **상태**와 목록 줄(순수 · v3.80 · 설계 docs/design/real-os-nature 시안 ② Manage).
 *
 * 상태(state) — 결정 ③ '기한 없음 + 다시 확인'. 판정은 natureStateOf **하나**(지정 목록 · Summary 의 '다시 확인' 수가 같은 함수 — 따로 세면 링크를 따라간 목록과 수가 달랐다):
 *   · review  지정(또는 마지막 확인)할 때 본 OS 와 지금 OS 의 종류 · 주 버전이 다름(osChangeOf) · 지정(또는 확인)한 지 1년 넘음.
 *   · cleanup 지워도 판정이 같다 — 자동 판정과 같아짐 · VM 이 인벤토리에 없음(그 vCenter 를 **다 읽었을 때만**) · vCenter 가 등록부에서 빠짐.
 *            표시만 한다 — 자동으로 지우지 않는다(vCenter 를 잠시 못 읽은 것과 VM 이 지워진 것을 늘 가를 수는 없다 · 지정이 사라지면 같은 경고가 되살아난다).
 *   · unknown 말할 근거가 없다 — VM 이 스냅샷에 없는데 그 vCenter 를 다 읽지 못함 · 지정을 붙일 VM 을 가리지 못함(고유 ID 를 못 읽음 · 겹침 · REST 수집 · 데모) ·
 *            제품 정보를 못 읽어 자동 판정을 모름 · OS 가 바뀌었는지 모름 · 지정 시각이 미래.
 *   · ok      그 밖.
 * '다 읽은 vCenter' 는 기록기 정리와 같은 판정(osStore.pruneScopeOf — 라우트가 넘긴다) · REST 로 받는 vCenter 는 VM 고유 ID 가 없어 '없음' 을 판정하지 않는다.
 * 못 읽은 값(저장소를 못 여는 중 — changesOf 가 undefined)은 '바뀌지 않음' 이 아니다 — osChangeUnread 로 따로 알린다.
 */
import { natureKey, natureRevOf, natureBaseOf, natureUuidOf } from './vmNature.js';
import { OS_KINDS, identifyGuest, labelOfIdentity, sameBuildLtsc } from './osIdentity.js';
import { cleanLine } from '../util/visibleText.js';

export const NATURE_REVIEW_AFTER_MS = 365 * 86_400_000;
/** 지정 · 확인 시각이 이만큼 넘게 미래면 '시각이 미래'(시계 어긋남 — 작은 NTP 보정은 넘긴다). */
export const NATURE_FUTURE_SLACK_MS = 3_600_000;

/**
 * 이력 판정 열쇠(osRecorder.idLabel — '종류|버전 행|에디션' · 모르는 종류는 '?이름|주.부|') → 종류 · 주 버전.
 *   주 버전은 종류의 판 단위(osIdentity OS_KINDS.unit)로 — 디버깅 1회차: Windows 10 · 11 의 기능 업데이트(21H2 → 22H2)를 '주 버전 바뀜' 으로 읽어
 *   해마다 모든 윈도 클라이언트 지정이 '다시 확인' 으로 갔다. 그리고 판이 이름 하나인 종류(서버 '2012 R2' · 'SAC 1909' · 옛 윈도 '8.1')는 첫 낱말만 보면 다른 판을 같게 읽었다.
 *   · feature(Windows 10 · 11): 기능 업데이트는 같은 판 — 채널(LTSC · LTSB 판)이 바뀔 때만 · 옛 윈도(7 · 8 · 8.1 · XP · Vista)는 판 이름 전체
 *   · release(Windows Server): 판 이름 전체('2012' ≠ '2012 R2' · 'SAC 1909' ≠ 'SAC 2004')
 *   · 그 밖(리눅스 · 모르는 종류): 첫 낱말의 첫 마디('9.4' → '9' · '15 SP5' → '15')
 */
export function labelMajor(label) {
  if (typeof label !== 'string' || !label) return null;
  const [kind = '', ver = ''] = label.split('|');
  if (!kind) return null;
  const v = String(ver).trim();
  if (!v) return { kind, major: '' };
  const unit = OS_KINDS[kind]?.unit;
  let major;
  // yymm(Ubuntu) — yy.mm 하나가 지원 기간이 따로인 판이다(수명 표도 판마다 한 행). 'LTS' 꼬리만 뗀다(디버깅 2회차: 22.04 → 22.10 을 같은 판으로 읽었다)
  if (kind === 'windows-legacy' || unit === 'release') major = v;
  else if (unit === 'yymm') major = v.replace(/\s*LTS$/i, '');
  else if (unit === 'feature') major = /^LTS[BC]\b/i.test(v) ? v : 'GA';
  else major = v.split(/[.\s]/)[0] || '';
  return { kind, major };
}
/**
 * 변경 이력 한 줄의 판정 열쇠 둘 — Tools 보고(src 'tools')는 기록기 idLabel 글 그대로, 게스트 조회(src 'guest')는 '계열|osId|버전' 글이라
 *   판정 코어(identifyGuest — 표시 이름 + 버전)로 다시 읽어 같은 꼴로 맞춘다(디버깅 2회차: 두 번째 칸 osId 를 버전으로 읽어 Rocky 8 → 9 를 놓쳤다).
 */
export function changeLabels(c) {
  if (c?.src !== 'guest') return { from: c?.from_label, to: c?.to_label };
  const g = (label, text) => {
    if (typeof label !== 'string') return null;
    const [family = '', osId = '', osVersion = ''] = label.split('|');
    return labelOfIdentity(identifyGuest({ os: typeof text === 'string' ? text : '', family, osId, osVersion }));
  };
  return { from: g(c.from_label, c.from_text), to: g(c.to_label, c.to_text) };
}
/** 두 판정 열쇠의 종류 또는 주 버전이 다른가(마이너 · 서비스 팩 · 패치는 지정을 낡게 하지 않는다 — 결정 ③ '종류 · 주 버전'). 하나라도 못 읽으면 false. */
export function majorChanged(fromLabel, toLabel) {
  const a = labelMajor(fromLabel); const b = labelMajor(toLabel);
  if (!a || !b) return false;
  return a.kind !== b.kind || (a.major !== '' && b.major !== '' && a.major !== b.major);
}

/** 판정 열쇠 → 짧은 이름('CentOS 7' · 'Rocky Linux 9.4' · 'Windows Server 2012 R2' — 시안 ② 의 'CentOS 7 → Rocky Linux 9.4'). 못 읽으면 null. */
export function labelText(label) {
  if (typeof label !== 'string' || !label) return null;
  const [kind = '', ver = ''] = label.split('|');
  const unknown = kind.startsWith('?');   // 모르는 종류 — 보고된 이름 · 주.부('8.' 처럼 부를 모르면 점을 뗀다)
  const name = unknown ? kind.slice(1) : kind === 'windows-legacy' ? 'Windows' : OS_KINDS[kind]?.name || kind;
  const v = unknown ? ver.trim().replace(/\.$/, '') : ver.trim();
  return `${name} ${v}`.trim() || null;
}
const unknownKind = (l) => typeof l === 'string' && l.startsWith('?');
/** 화면이 보이던 OS(판정 열쇠 글)와 지금 OS 의 종류 · 주 버전이 다른가 — 오래 열어 둔 목록에서 한 지정을 거절할 때(아는 종류끼리만 — 모르면 막지 않는다). */
export function shownOsDiffers(shown, label) { return !!labelMajor(shown) && !!labelMajor(label) && !unknownKind(shown) && !unknownKind(label) && majorChanged(shown, label) && !sameBuildLtsc(shown, label); }
/** 두 판정 { label, src } 을 바로 견줄 수 있는가 — 모르는 종류('?이름')의 이름은 보고 출처(Tools · 게스트 조회)와 포탈 버전에 따라 달라 같은 출처의 모르는 종류끼리만 견준다. 글자까지 같으면 출처와 무관하게 같은 OS 다. */
function comparable(a, b) {
  if (!labelMajor(a.label) || !labelMajor(b.label)) return false;
  if (a.label === b.label) return true;
  const ua = unknownKind(a.label); const ub = unknownKind(b.label);
  return ua || ub ? ua && ub && a.src === b.src : true;
}

/**
 * 지정(다시 확인)할 때 본 OS 와 지금 OS 의 종류 · 주 버전이 다른가(디버깅 3회차 재설계 — 변경 이력만 보던 때 놓치거나 단정한 것: 확인 출처가 바뀐 VM · 지정보다 앞선 시각으로
 *   늦게 들어온 관측 · 저장소가 새로 만들어진 뒤 · 올렸다가 되돌린 VM · 지정 직전에 올린 OS).
 *   지정 때 — e.seenOs(natureManual 이 적는다). 없으면(옛 항목 · 그때 OS 를 몰랐음) 그 뒤 첫 주 버전 변경 이력의 '앞' OS.
 *   지금 — cur.label(확실한 판정). 없으면(VM 이 없거나 못 읽음) 마지막 변경 이력의 '뒤' OS.
 *   둘의 주 버전이 같으면 바뀐 것이 아니다(되돌린 VM). 둘을 견줄 수 없으면(모르는 종류) 같은 출처끼리 견줘 적은 변경 이력의 앞 · 뒤로 본다.
 *   본 OS 는 있는데 지금 OS 를 모르거나 견줄 수 없고 이력도 없으면 모른다(unread — '바뀌지 않음' 이 아니다). 본 OS 가 없는 항목은 이력이 없으면 말하지 않는다.
 *   apart — 지금 OS 는 아는데 이름을 견줄 수 없어서 모르는 것(화면이 '지금 OS 를 확인하지 못해' 라 하지 않게 · 디버깅 4회차).
 *   같은 빌드의 LTSC 와 일반 판은 **출처가 다르면** 바뀐 것이 아니다(Tools 이름에는 LTSC 표식이 없다 — sameBuildLtsc · 4회차 재현: Tools 를 올린 LTSC 가 모두 '다시 확인' 이 됐다).
 * kind — 'after' 앞 관측도 지정보다 뒤(지정한 뒤 바뀐 것이 맞다) · 'around' 앞 관측은 지정보다 앞이라(또는 모름) 언제 바뀌었는지 모른다 · 'differs' 바뀐 때의 기록이 없다.
 * @param {object} e  지정 항목
 * @param {{ cur:{label:string|null, src:string|null}|null, changesOf:()=>object[]|undefined, base:number, detail?:boolean }} o
 *   changesOf — base 뒤의 변경 이력(오래된 순 · 저장소를 못 열면 undefined) — 필요할 때만 한 번 부른다 · detail false — 이름 · 날짜를 만들지 않는다(세기만)
 * @returns {{ change: {kind:'after'|'around'|'differs', from:string|null, to:string|null, at:number|null, prevAt:number|null}|null, unread: boolean, apart?: true }}
 */
export function osChangeOf(e, { cur, changesOf, base, detail = true }) {
  let rows; let asked = false;
  const history = () => {
    if (!asked) {
      asked = true; const r = changesOf();
      rows = Array.isArray(r) ? r.filter((c) => Number(c.at) > base).map((c) => ({ at: Number(c.at) || null, prevAt: Number(c.prev_at) || null, src: c.src === 'guest' ? 'guest' : 'tools', ...changeLabels(c) })) : undefined;
    }
    return rows;
  };
  let then = e.seenOs ? { label: e.seenOs, src: e.seenOsSrc } : null;
  let now = cur?.label ? { label: cur.label, src: cur.src } : null;
  if (!then || !now || !comparable(then, now)) {
    const h = history();
    if (h === undefined) return { change: null, unread: true };
    const hits = h.filter((r) => majorChanged(r.from, r.to));
    if (!hits.length) return { change: null, unread: !!then && !!cur, ...(then && now ? { apart: true } : {}) };
    const first = { label: hits[0].from, src: hits[0].src }; const last = { label: h[h.length - 1].to, src: h[h.length - 1].src };
    then ||= first; now ||= last;
    if (!comparable(then, now)) { then = first; now = last; }
  }
  if (!majorChanged(then.label, now.label) || (then.src !== now.src && sameBuildLtsc(then.label, now.label))) return { change: null, unread: false };
  if (!detail) return { change: { kind: 'differs', from: null, to: null, at: null, prevAt: null }, unread: false };
  // 언제 — 지금 주 버전으로 넘어간 마지막 이력
  const m = labelMajor(now.label);
  const hit = (history() || []).filter((r) => { const x = labelMajor(r.to); return majorChanged(r.from, r.to) && x.kind === m.kind && x.major === m.major; }).pop() || null;
  return { change: { kind: !hit ? 'differs' : hit.prevAt != null && hit.prevAt >= base ? 'after' : 'around', from: labelText(then.label), to: labelText(now.label), at: hit?.at ?? null, prevAt: hit?.prevAt ?? null }, unread: false };
}

/** 정리 대상 사유(지워도 판정이 같다) — 상태가 '다시 확인' 보다 먼저다. */
export const NATURE_CLEANUP_WHY = Object.freeze(['missing', 'vcRemoved', 'sameAsAuto']);

/**
 * 스냅샷의 VM 색인 — VM id · 고유 ID 열쇠 · 겹친 열쇠 · REST 로 받는 vCenter · 데모로 채운 vCenter(지정 목록 · Summary · 대상 해석 한 벌). isRest(vc) — vcSource.restCollected(부르는 쪽이 넘긴다 · 이 모듈은 순수).
 *   REST 로 받는 vCenter 의 VM 은 고유 ID 가 없어 열쇠를 만들지 않는다.
 *   noUuid — 이번 수집에서 고유 ID 를 읽지 못한 VM(접근 불가 · 막 등록됨)의 vCenter · 이름 · rowIdOf(vc, uuid) — 기록기가 그 고유 ID 로 마지막에 적은 VM id(부르는 쪽이 넘긴다).
 */
export function natureVmIndex(snap, isRest = () => false, rowIdOf = () => null) {
  const byId = new Map(); const byKey = new Map(); const dup = new Set(); const rest = new Set(); const mock = new Set(); const noUuid = new Set();
  for (const vc of snap?.vcenters || []) {
    if (!vc || vc.id == null) continue;
    if (isRest(vc)) rest.add(String(vc.id));
    if (vc.mock === true) mock.add(String(vc.id));
  }
  for (const vm of snap?.vms || []) {
    if (!vm || vm.vcenterId == null || vm.id == null) continue;
    byId.set(`${vm.vcenterId}\n${vm.id}`, vm);
    const u = rest.has(String(vm.vcenterId)) ? null : natureUuidOf(vm);
    if (!u) { noUuid.add(`${vm.vcenterId}\n${cleanLine(vm.name)}`); continue; }
    const k = natureKey(String(vm.vcenterId), u);
    if (byKey.has(k)) dup.add(k); else byKey.set(k, vm);
  }
  return { byId, byKey, rest, dup, mock, noUuid, rowIdOf };
}

/**
 * 그 vCenter 의 VM 목록을 다 읽지 못했는가 — 참이면 VM 이 안 보여도 '없음' 이 아니다. 지정 목록의 상태(naturePresenceOf) · 저장(없는 VM 404 인가 아직 못 읽음 409 인가) ·
 *   VM 목록(다시 받은 목록에 없는 고른 줄을 뺄 것인가)이 이 판정 하나를 쓴다(디버깅 4회차: 재시작 직후 첫 수집 동안의 저장이 '찾을 수 없습니다' 로 거절되고 적던 사유 · 고른 것이 사라졌다).
 *   첫 수집 전(scope null) · 데모로 채운 vCenter(실제 인벤토리가 아니다) · 등록돼 있지만 '다 읽은 vCenter' 가 아닌 것(점검 중 · 비활성 · 연결 못 함 · 긴급중단). 등록에서 빠진 vCenter 는 아니다(정말 없다).
 * @param {string} vc
 * @param {{ mock:Set<string>, scope:{complete:Set, known:Set, registryKnown:boolean}|null }} ctx
 */
export function natureVcUnread(vc, { mock, scope }) {
  const id = String(vc);
  if (!scope || mock.has(id)) return true;
  if (scope.registryKnown && !scope.known.has(id)) return false;
  return !scope.complete.has(id);
}

/**
 * 지정이 **붙지 않은** 지정 하나 — VM 이 어디 있는가. 붙은 지정(지금 판정에 쓰는 것)은 부르지 않는다(natureStateOf 의 cur).
 * @param {{ idx:ReturnType<typeof natureVmIndex>, scope:{complete:Set, known:Set, registryKnown:boolean}|null }} ctx
 *   idx — natureVmIndex · scope — 정리 범위(osStore.pruneScopeOf · 첫 병합 전이면 null — 모두 '모름')
 * @returns {{ vm:object|null, present:boolean|null, why:'mockVc'|'dupKey'|'vcRemoved'|'uuidUnread'|'restNoKey'|'missing'|'unread'|null }}
 *   present — true 있음 · false 없음(vcRemoved · missing) · null 모른다
 */
export function naturePresenceOf(e, { idx, scope }) {
  const vc = String(e.vcenterId); const key = natureKey(vc, e.uuid);
  // 데모 데이터로 채운 vCenter(DATA_SOURCE=auto 접속 실패 등) — 실제 인벤토리를 읽은 것이 아니다: 있음 · 없음 · 같음을 말하지 않는다(디버깅 2회차 — Summary · VM 목록도 데모 vCenter 를 뺀다)
  if (idx.mock.has(vc)) return { vm: null, present: null, why: 'mockVc' };
  // 5축 2회차 N2: 같은 vCenter 에 같은 고유 ID 의 VM 이 둘이면 판정에 이 지정을 쓰지 않는다(vmNature.natureOfVm) — 어느 VM 인지 모르므로 VM 도 말하지 않는다(디버깅 3회차: 첫 VM 의 이름 · OS 를 보였다)
  if (idx.dup.has(key)) return { vm: null, present: null, why: 'dupKey' };
  const vm = idx.byKey.get(key) || null;
  if (vm) return { vm, present: true, why: null };
  if (scope && scope.registryKnown && !scope.known.has(vc)) return { vm: null, present: false, why: 'vcRemoved' };
  // REST 로 받는 vCenter — VM 고유 ID 가 오지 않아 지정을 붙일 VM 을 찾지 못한다(지정이 쓰이지 않는다 · 디버깅 3회차: 까닭 없이 '확인 못 함' 이었다)
  if (idx.rest.has(vc)) return { vm: null, present: null, why: 'restNoKey' };
  // 5축 L1: 지정에 적힌 VM id 의 VM 이 있는데 이번 수집에서 고유 ID 를 읽지 못했으면(접근 불가 등) '없음' 이 아니다 — 모른다.
  //   그 VM 이 **다른** 고유 ID 를 말하면 moref 를 다시 받은 다른 VM 이다(그때는 아래 판정 그대로).
  //   지정한 뒤 다시 등록된 VM 은 id 가 바뀌었다(지정의 VM id 는 지정 · 다시 확인 때만 적힌다) — 기록기가 아는 지금 id, 그 행도 정리됐으면 이름으로 찾는다
  //   (디버깅 4회차 재현: 있는 VM 의 지정이 '정리 대상 — VM 이 인벤토리에 없음' 이라, 그 안내대로 지우면 고유 ID 가 돌아온 뒤에도 지정이 없다).
  const unreadAt = (id) => { const vm2 = id ? idx.byId.get(`${vc}\n${id}`) : null; return !!vm2 && !natureUuidOf(vm2); };
  if (unreadAt(e.vmId) || unreadAt(idx.rowIdOf(vc, e.uuid)) || (e.vmName && idx.noUuid.has(`${vc}\n${e.vmName}`))) return { vm: null, present: null, why: 'uuidUnread' };
  return natureVcUnread(vc, { mock: idx.mock, scope }) ? { vm: null, present: null, why: 'unread' } : { vm: null, present: false, why: 'missing' };   // 다 읽지 못한 vCenter — 모른다
}

/**
 * 지정 하나의 상태(순수) — 지정 목록 · Summary 가 이 함수 하나를 쓴다.
 * @param {object} e  지정 항목
 * @param {{ cur:{auto:'appliance'|'general'|null, label:string|null, src:string|null}|null, presenceOf:(e:object)=>{vm:object|null, present:boolean|null, why:string|null},
 *   changesOf:(vc:string, uuid:string, base:number)=>object[]|undefined, now:number, detail?:boolean }} o
 *   cur — 지금 판정에 **붙은** 지정의 VM(osActual.seenOf). 붙지 않았으면 null(그때만 presenceOf 를 부른다)
 *   detail false — 상태만 센다(Summary): 'OS 가 바뀜' 의 날짜 · 이름을 만들지 않아 본 OS 를 적은 항목은 저장소를 읽지 않는다
 * @returns {{ state:'review'|'cleanup'|'unknown'|'ok', why:string[], present:boolean|null, vm:object|null, osChange:object|null, osChangeUnread:boolean, osChangeApart:boolean }}
 */
export function natureStateOf(e, { cur, presenceOf, changesOf, now, detail = true }) {
  const base = natureBaseOf(e);   // 지정 · 다시 확인 시각(벽시계) — 기한 · OS 바뀜 판정은 이것으로(판은 시각이 아니다 · 반증 E 2회차 N3)
  const why = [];
  // 지정 · 확인 시각이 지금보다 미래(시계가 앞서 있던 포탈이 적음 — 되감긴 시계와 가를 수 없다): 기한 · OS 바뀜을 그 시각으로 판정하면 놓친다 — '확인 못 함'(디버깅 2회차)
  const future = base > now + NATURE_FUTURE_SLACK_MS;
  const os = future ? { change: null, unread: false } : osChangeOf(e, { cur, changesOf: () => changesOf(e.vcenterId, e.uuid, base), base, detail });
  const pr = cur ? { vm: null, present: true, why: null } : presenceOf(e);
  const add = cur ? (cur.auto == null ? 'productUnread' : cur.auto === e.nature ? 'sameAsAuto' : null) : pr.why;
  if (future) why.push('futureAt');
  if (os.change) why.push('osChanged');
  if (!future && now - base > NATURE_REVIEW_AFTER_MS) why.push('old');
  if (add) why.push(add);
  // 확인하지 못한 줄은 '정상' 이라 하지 않는다(못 읽은 값은 0 이 아니다 — 디버깅 2회차) · 제품 정보를 못 읽어 자동 판정을 모르면 '지워도 같은지' 도 모른다(디버깅 3회차)
  const state = NATURE_CLEANUP_WHY.includes(add) ? 'cleanup'
    : os.change || why.includes('old') ? 'review' : future || os.unread || add || pr.present === null ? 'unknown' : 'ok';
  return { state, why, present: pr.present, vm: pr.vm, osChange: os.change, osChangeUnread: os.unread, osChangeApart: os.apart === true };
}

/**
 * Summary 배너의 칸(natureEffectOf) — 지정마다 **하나**라서 합이 지정 수와 같다(시험이 고정한다). 화면이 말하는 수는 모두 이것을 센 것이다
 *   (디버깅 3회차 재설계: 수를 따로 세던 때 경고에 있던 적 없는 VM 까지 '경고 수에서 뺐습니다' 로 · 성격 필터로 가려진 지정을 '영향 없음' 으로 말했다).
 *   outWarn 어플라이언스로 지정 — 지정이 없었으면 이 화면의 경고 셋에 들었다 · outOther 어플라이언스로 지정 — 경고에 든 적 없다(지원 중 · 수명 자료 없음) ·
 *   inWarn 일반 VM 으로 지정 — 이 화면의 경고에 들어 있다 · inOther 일반 VM 으로 지정 — 경고는 아니다 ·
 *   same 자동 판정과 같다 · unconfirmed 그 VM 의 OS 를 모른다 · productUnread 제품 정보를 못 읽어 지금은 자동 판정과 같게 센다 ·
 *   filtered 이 화면의 조건(전원 · 종류 · 성격)에 들지 않는다 · gone VM · vCenter 가 없다 · noKey 고유 ID 를 읽지 못해 적용하지 못한다(REST 포함) · dupKey 고유 ID 가 겹쳐 적용하지 못한다 ·
 *   unread 그 vCenter 를 다 읽지 못했다 · mock 데모로 채운 vCenter.
 */
export const NATURE_BUCKETS = Object.freeze(['outWarn', 'outOther', 'inWarn', 'inOther', 'same', 'unconfirmed', 'productUnread', 'filtered', 'gone', 'noKey', 'dupKey', 'unread', 'mock']);
const BUCKET_OF_WHY = Object.freeze({ missing: 'gone', vcRemoved: 'gone', uuidUnread: 'noKey', restNoKey: 'noKey', dupKey: 'dupKey', mockVc: 'mock', unread: 'unread' });
/** 합계가 준 칸(osActual natureOut.bucket — 이 화면의 VM)이 있으면 그것, 없으면 VM 이 없는 까닭(naturePresenceOf). 둘 다 없으면 이 화면의 vCenter 밖이다('filtered'). */
export function natureBucketOf(bucket, why) { return bucket || BUCKET_OF_WHY[why] || 'filtered'; }

/**
 * @param {object[]} entries  범위로 거른 지정(natureManual 항목)
 * @param {{ idx:object, rowsByVm:Map<string,object>, scope:object|null, changesOf:Function, lastSeenOf?:(e:object)=>{at:number|null,name:string}|null, now:number, admin:boolean, writable:Set<string>|null, vcNames:Map<string,string> }} o
 *   rowsByVm — 같은 범위의 VM 목록 줄(osActual.buildOsActualVms chip 'manual' — 지금 판정에 붙은 지정만 있다 · 열쇠 natureKey) · writable null = 쓰기 무제한 ·
 *   lastSeenOf — VM 이 보이지 않는 지정(없음 · 그 vCenter 를 못 읽음)을 인벤토리에서 마지막으로 본 때 · 그때의 이름({ at, name } · 모르면 null). 때는 '없음' 에만 말한다. 이름을 모르면 지정 때 이름으로 말하고 nameAtMark 로 밝힌다(디버깅 4회차)
 */
export function natureRows(entries, { idx, rowsByVm, scope, changesOf, lastSeenOf = null, now, admin, writable, vcNames }) {
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const row = rowsByVm.get(natureKey(e.vcenterId, e.uuid)) || null;
    const st = natureStateOf(e, { cur: row ? { auto: row.auto ?? null, label: row.osLabel || null, src: row.osSrc || null } : null, presenceOf: (x) => naturePresenceOf(x, { idx, scope }), changesOf, now });
    const vm = row ? { id: row.id, name: row.name } : st.vm;
    const gone = st.why.includes('missing'); const last = (!vm && lastSeenOf && lastSeenOf(e)) || null;
    out.push({
      vcenterId: e.vcenterId, vcenterName: vcNames.get(String(e.vcenterId)) || null, uuid: e.uuid,
      vmId: vm ? vm.id : e.vmId, vmName: vm ? (vm.name || '') : last?.name || e.vmName, ...(gone && !last?.name ? { nameAtMark: true } : {}), present: st.present,
      nature: e.nature, product: e.product, rev: natureRevOf(e), at: e.at, reviewedAt: e.reviewedAt,   // rev — 쓰기 전제(화면이 돌려보낸다)
      ...(admin ? { by: e.by, reason: e.reason, reviewedBy: e.reviewedBy } : {}),
      vm: row ? { os: row.os, kind: row.kind, version: row.version, uncertain: !!row.uncertain, status: row.status, generalStatus: row.generalStatus || null, end: row.end || null, nature: row.nature, powerState: row.powerState } : null,
      auto: row ? row.auto ?? null : null, autoProduct: row ? row.autoProduct || null : null,
      // 지정할 때는 제품 정보가 없던 VM 에 제품 정보가 생겼다 — 그때 읽어 둔 것이 있을 때만 말한다(디버깅 3회차: 지정 전부터 있던 제품에도 '생김' 이라 했다)
      ...(row && row.auto === 'appliance' && e.seenAuto === 'general' ? { productNew: true } : {}),
      state: st.state, why: st.why, osChange: st.osChange, osChangeUnread: st.osChangeUnread, ...(st.osChangeApart ? { osChangeApart: true } : {}),
      lastSeenAt: (gone && last?.at) || null,
      writable: writable == null || writable.has(String(e.vcenterId)),
    });
  }
  const order = { review: 0, cleanup: 1, unknown: 2, ok: 3 };
  out.sort((a, b) => order[a.state] - order[b.state] || String(a.vcenterName || a.vcenterId).localeCompare(String(b.vcenterName || b.vcenterId)) || String(a.vmName).localeCompare(String(b.vmName)));
  return out;
}
