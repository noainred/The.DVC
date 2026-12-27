/**
 * 보관해 둔 중앙 등록 항목(중앙 → 엣지 이동 취소)을 등록부에 되돌릴 때의 판정(순수 — 파일을 다루지 않는다). 두 등록부(`bmstor/registry.js` · `idrac/registry.js`)의
 * `restoreServersRaw` 가 같이 쓴다. 넣지 않은 것은 부르는 쪽(moveHold.js)이 보관에서도 지우므로 **같은 서버가 이미 등록되어 있을 때만** 넣지 않는다.
 *
 * 70회차 R70W-1(W · 메인 재현): 예전에는 주소만 같으면 '이미 있다' 로 봐서, 다른 법인의 같은 사설 주소 때문에 서버도 비밀번호도 어디에도 남지 않았는데 '되살렸습니다' 라고 했다.
 *  - 같은 서버 = 서비스 태그가 같다 · 같은 법인(한쪽이 미귀속이면 같은 것으로)의 같은 이름 · **같은 법인**의 같은 주소(그 망의 그 주소는 지금 등록부의 서버 것이다).
 *    73회차 R73L-2: 이름이 같아도 **태그가 서로 다르면 다른 서버다**(재현: 옮기는 사이 원래 법인에 같은 이름의 새 서버를 등록하자 앞 서버의 등록이 어디에도 남지 않았다). 둘 다 두고 `twins` 로 알린다.
 *    OS 등록에는 태그가 없다 — 부르는 쪽(moveHold.js)이 짝 iDRAC 의 태그를 `tagOf` 로 준다.
 *  - 다른 법인(또는 귀속을 모르는 항목)의 같은 주소는 막지 않는다 — 사설 주소는 법인끼리 겹친다. 자격이 없는 껍데기(isStub — '주소만' 표지)도 막지 않는다.
 *  - 등록 id 가 같은데 태그 · 이름이 모두 다르면 다른 서버다(iDRAC id 는 처음 등록한 태그라 남의 태그를 id 로 갖는 항목이 있다 — R70M-2). 겹치지 않는 id 로 넣는다.
 *    73회차 R73S-2: 스캔 등록은 id · 이름이 모두 **주소**라, 다른 법인의 같은 사설 주소가 '이름까지 같다' 가 되어 보관한 서버와 비밀번호가 버려졌다 — **주소에서 온 이름은 이름이 아니다**(태그나 법인이 다르면 다른 서버).
 *  - **그 사이 스캔이 만든 등록은 '이미 등록되어 있다' 가 아니다**(77회차 · `isScan`) — 엣지로 옮긴 서버를 중앙의 주기 스캔이 주소로 다시 등록해 두면, 이동을 취소할 때 그 서버의 이름 · 법인 · 따로 바꾼 비밀번호가 보관째 버려졌다.
 *    둘 다 둔다(스캔 등록은 지우지 않는다 — 주기 스캔은 어차피 다시 만든다). 보관한 것도 스캔이 만든 그대로면 넣지 않는다(잃는 것이 없다).
 *  - 태그 없이 등록한 항목의 id 는 **이름**이다 — 이름은 법인 안에서만 뜻이 있다(rowIdentity.js). 다른 법인의 같은 id 는 이름과 주소가 함께 같을 때(법인을 옮긴 서버)만 같은 서버다(R72M-3).
 */
import { deviceTagOf as tagKey } from '../commonTag.js';   // 화이트박스 공통 기본값은 같다 · 다르다의 근거가 아니다

const lc = (v) => String(v ?? '').trim().toLowerCase();

/** 이름이 그 항목의 주소에서 왔는가(스캔 · 주소 일괄 등록 — 이름 = 주소). */
const nameIsAddr = (e) => { const n = lc(e.name); const h = lc(e.host).slice(0, 300).replace(/^https?:\/\//, ''); return !!n && (h === n || h.startsWith(`${n}:`) || h.startsWith(`${n}/`)); };

/** @returns {{ add:object[], same:any[], renamed:string[][], twins:any[] }} add = 넣을 항목(사본 · id 는 겹치지 않게) · same = 이미 등록되어 넣지 않는 항목의 id · renamed = id 가 바뀐 항목([앞 id, 새 id]) · twins = 넣었는데 그 법인에 이름이 같은 다른 서버가 이미 있는 항목의 (앞) id */
export function planRestore(list, entries, { addrOf, isStub = () => false, isScan = () => false, tagOf = (e) => e.serviceTag } = {}) {
  const by = { id: new Map(), tag: new Map(), name: new Map(), addr: new Map() };
  const put = (m, k, e) => { if (!k) return; const l = m.get(k); if (l) l.push(e); else m.set(k, [e]); };
  const tags = new Map(); const tagAt = (e) => { if (!tags.has(e)) tags.set(e, tagKey(tagOf(e))); return tags.get(e); };
  const index = (e) => { by.id.set(String(e.id ?? ''), e); if (isStub(e)) return; put(by.tag, tagAt(e), e); put(by.name, lc(e.name), e); put(by.addr, addrOf(e), e); };
  for (const e of list) index(e);
  const add = []; const same = []; const renamed = []; const twins = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const vc = lc(e.vcenterId); const tag = tagAt(e); const name = lc(e.name); const named = !nameIsAddr(e);
    const otherTag = (x) => !!tag && !!tagAt(x) && tagAt(x) !== tag;
    const typed = !isScan(e); const real = (x) => !(typed && isScan(x));
    const twin = by.id.get(String(e.id ?? ''));
    const byTag = twin && [tag, tagAt(twin)].includes(lc(e.id));   // 그 id 가 두 항목 가운데 하나의 태그인가(장비 하나) — 아니면 이름에서 온 id
    const far = twin && vc && lc(twin.vcenterId) && lc(twin.vcenterId) !== vc && !(named && lc(twin.name) === name && addrOf(twin) === addrOf(e));
    const other = twin && (!real(twin) || (otherTag(twin) && !(byTag && named && lc(twin.name) === name)) || isStub(twin) || (far && !byTag));   // id 가 태그에서 왔고 이름도 같으면 태그가 달라도 같은 서버다(메인보드를 바꿨다) — id 가 이름에서 왔으면 id 가 같은 것은 이름이 같다는 말일 뿐이다
    if ((twin && !other) || (tag && (by.tag.get(tag) || []).some(real)) || (by.name.get(name) || []).some((x) => real(x) && !otherTag(x) && (!vc || !lc(x.vcenterId) || lc(x.vcenterId) === vc))
      || (vc && (by.addr.get(addrOf(e)) || []).some((x) => lc(x.vcenterId) === vc))) { same.push(e.id); continue; }
    if ((by.name.get(name) || []).some((x) => real(x) && lc(x.vcenterId) === vc)) twins.push(e.id);
    const s = structuredClone(e);
    for (let n = 2; by.id.has(String(s.id ?? '')); n += 1) s.id = `${String(e.id).slice(0, 120)}-${n}`;
    if (s.id !== e.id) renamed.push([String(e.id), s.id]);
    tags.set(s, tag); add.push(s); index(s);
  }
  return { add, same, renamed, twins };
}
