/**
 * idrac/sameBox.js — 이름(호스트명 · 표시 이름 · 주소)이 같은 두 서버를 **같은 장비로 볼 것인가**(순수 · 랙 74회차 R74L-2).
 *
 * 같은 장비가 여러 출처(iDRAC 등록 · OME · 엣지 · vCenter 추정)로 들어오므로 전력 합 · 통합 인벤토리는 이름으로도 겹침을 뺀다. 그런데 이름은 장비의 것이 아니다 — 법인마다 db01 이 있고,
 * OS 를 깔기 전의 호스트명은 여러 대가 localhost 다. 재현: 스캔으로 등록한 두 법인의 db01 이 통합 인벤토리 1대 · 사용률 대상 1대 · 전력 한 대 값만으로 나왔다
 * (73회차는 표시 이름만 고쳤다 — 스캔 등록은 호스트명을 늘 함께 적으므로 그대로 겹쳤다).
 *
 * 규칙: **서비스 태그를 양쪽 다 알고 서로 다르면** 이름이 같아도 다른 장비다. 단 태그가 근거가 되는 것은
 *  · 한 등록부 안(중앙 iDRAC 등록끼리 · 같은 엣지가 알린 것끼리) — 그 등록부가 둘을 따로 갖고 있다.
 *  · 출처가 다르면(중앙 ↔ 엣지 · 엣지 ↔ 엣지) 법인도 양쪽 다 알고 다를 때만 — 한 장비의 태그를 두 곳이 다른 글자로 적을 수 있다(등록부에 적은 값과 장비가 알린 값 · HPE 의 제품번호).
 *  · OME · vCenter 추정 · 태그를 모르는 서버는 예전 그대로 이름으로 겹침을 뺀다(같은 장비를 두 번 세지 않는 쪽).
 *
 * 겹친다고 본 서버는 이미 센 장비 하나에 **품는다**(75회차 R75L-3): 한 장비는 등록부마다 서버 하나뿐이다 — 태그를 모르는 한 대가 태그 있는 한 대를 품으면, 같은 등록부의 다음 태그는 다른 장비다.
 *   예전에는 누가 누구와 겹쳤는지 적지 않아, 태그를 모르는 한 대가 먼저 오면 같은 이름의 나머지가 통째로 빠지고(5대 → 1대 · 전력 1,500 → 300W) 나중에 오면 그 한 대만 빠졌다.
 */
import { deviceTagOf } from '../bmusage/commonTag.js';

const LOCAL = 'idrac';
const t = (v) => String(v ?? '').trim();
/** 태그가 근거가 되는 출처의 이름(등록부 하나). 근거가 되지 않으면 ''. */
const bookOf = (s) => (!deviceTagOf(s.serviceTag) ? '' : s.source === 'idrac' ? LOCAL
  : s.source === 'remote' ? `remote:${t(s.collectorId)}` : s.source === 'edge' ? `edge:${t(s.remoteAgent)}` : '');

/**
 * 겹침을 가리는 장부 — 센 장비마다 '어느 등록부의 어느 법인 · 태그 서버를 품었는가' 를 적는다.
 * 이름 하나를 수천 대가 써도 묻는 값은 같다: 품은 등록부 · 법인이 같은 장비끼리 묶어 두고 묶음의 장비를 차례로 묻는다(거의 첫 장비에서 끝난다).
 * @param {Iterable<object>} [known] 셀 서버 전부(이 뒤에 물을 것까지) — 등록부마다 어떤 태그를 갖고 있는지 미리 안다. 없으면 그때까지 본 것으로만 가른다.
 */
export function createNameClaims(known = []) {
  const by = new Map(); const books = new Map(); const byTag = new Map();   // 이름 → Map(품은 것의 글자 → Set(장비)) · 태그 → 그 태그를 가진 등록부들 · 태그 → 장비
  const learn = (srv) => { const b = bookOf(srv); if (!b) return; const tag = deviceTagOf(srv.serviceTag); const set = books.get(tag); if (set) set.add(b); else books.set(tag, new Set([b])); };
  for (const srv of known) if (srv) learn(srv);
  const put = (name, box) => { let g = by.get(name); if (!g) by.set(name, g = new Map()); let set = g.get(box.sig); if (!set) g.set(box.sig, set = new Set()); set.add(box); };
  const drop = (name, box) => { const g = by.get(name); const set = g.get(box.sig); set.delete(box); if (!set.size) g.delete(box.sig); };
  const setHas = (box, has) => { for (const n of box.names) drop(n, box); box.has = has; box.sig = JSON.stringify(has.map((x) => [x.book, x.vc]).sort()); for (const n of box.names) put(n, box); };
  const apart = (a, b) => { if (a === b) return false; const B = books.get(b); for (const x of books.get(a) || []) if (B?.has(x)) return true; return false; };   // 두 태그를 따로 가진 등록부가 하나라도 있으면 다른 장비다
  const near = (box, vc) => box.has.every((x) => !x.vc || !vc || x.vc === vc);
  const take = (box, srv, counted = false) => {
    const tag = deviceTagOf(srv.serviceTag); const book = bookOf(srv); const vc = t(srv.vcenterId);
    if (tag && (book || counted) && !byTag.has(tag)) byTag.set(tag, box);   // 이름만으로 품은 OME · vCenter 추정의 태그는 그 장비의 것이라고 적지 않는다(같은 태그의 다른 법인 서버까지 딸려 빠진다)
    if (book && !box.has.some((x) => x.book === book && x.vc === vc && x.tag === tag)) setHas(box, [...box.has, { book, vc, tag }]);
  };
  return {
    /** 이미 센 장비 가운데 **같은 장비로 볼** 것이 있으면 그 장비의 이름(없으면 '') — 있으면 그 장비가 이 서버를 품는다(부르는 쪽은 이 서버를 세지 않는다). */
    same(names, srv) {
      learn(srv); const tag = deviceTagOf(srv.serviceTag); const book = bookOf(srv); const vc = t(srv.vcenterId);
      const own = byTag.get(tag); if (own) { take(own, srv); return own.names[0] || tag; }
      let hit = null;
      for (const name of names) {
        for (const set of by.get(name)?.values() || []) for (const box of set) {
          if (book && !near(box, vc)) break;   // 묶음의 법인은 같다
          if (book && (apart(box.tag, tag) || box.has.some((x) => apart(x.tag, tag)))) { if (box.has.some((x) => x.book === book)) break; continue; }   // 같은 등록부를 품은 묶음은 전부 다른 장비다
          const first = vc !== '' && box.has.some((x) => x.vc === vc);   // 법인이 맞는 장비가 먼저다(법인을 모르는 것보다)
          if (!hit || (first && !hit.first)) hit = { name, box, first };
          break;
        }
        if (hit?.first) break;
      }
      if (hit) take(hit.box, srv);
      return hit ? hit.name : '';
    },
    /** 새 장비로 센다. */
    add(names, srv) { learn(srv); const box = { tag: deviceTagOf(srv.serviceTag), names: [...new Set(names)], has: [], sig: '' }; for (const n of box.names) put(n, box); take(box, srv, true); },
  };
}
