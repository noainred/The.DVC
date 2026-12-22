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
 */
import { deviceTagOf } from '../bmusage/commonTag.js';

const LOCAL = 'idrac';
const t = (v) => String(v ?? '').trim();
/** 태그가 근거가 되는 출처의 이름(등록부 하나). 근거가 되지 않으면 ''. */
const bookOf = (s) => (!deviceTagOf(s.serviceTag) ? '' : s.source === 'idrac' ? LOCAL
  : s.source === 'remote' ? `remote:${t(s.collectorId)}` : s.source === 'edge' ? `edge:${t(s.remoteAgent)}` : '');

/** 이름 → 그 이름을 쓰는 서버들. 이름 하나를 수천 대가 써도 묻는 값은 같다(서버 목록이 아니라 등록부별 법인 집합만 갖는다). */
export function createNameClaims() {
  const by = new Map();   // 이름 → { loose: 태그를 모르는 서버가 쓴다, books: Map(등록부 → Set(법인)) }
  return {
    /** 그 이름을 쓰는 서버 가운데 **같은 장비로 볼** 것이 있는가. 태그가 같은 것은 부르는 쪽이 먼저 가린다. */
    taken(name, srv) {
      const c = by.get(name); if (!c) return false;
      const book = bookOf(srv);
      if (c.loose || !book) return true;
      const vc = t(srv.vcenterId);
      for (const [b, vcs] of c.books) if (b !== book && (!vc || vcs.has('') || vcs.has(vc))) return true;
      return false;
    },
    add(name, srv) {
      let c = by.get(name); if (!c) by.set(name, c = { loose: false, books: new Map() });
      const book = bookOf(srv); if (!book) { c.loose = true; return; }
      const vcs = c.books.get(book); if (vcs) vcs.add(t(srv.vcenterId)); else c.books.set(book, new Set([t(srv.vcenterId)]));
    },
  };
}
