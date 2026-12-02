/**
 * servicemap/pins.js — 고정(수동 지정) 기록의 순수 도우미(8차 보강 · 법인별 고정). 저장소 · 판정 코어 · 라우트 · 데모가 같은 함수를 쓴다(판정 복제 금지).
 * 파일 · 설정을 읽지 않는다.
 */
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/**
 * 8차 보강(사용자 결정 '법인별 고정으로 구조 변경'): **고정은 (법인, 키) 쌍**이다. 한 키(서버 · VM)의 기록은 대표 고정 하나(`corp` · `serviceId` …)와
 * 다른 법인의 고정 `others: { <법인>: { serviceId, by, at, reviewed, reviewedAuto? } }` 를 함께 담는다 — 귀속이 B → A 로 바뀐 서버에 A 가 고정해도
 * B 가 정한 고정은 잠든 채 남고 귀속이 돌아오면 다시 쓰인다(예전: 키 하나에 고정 하나라 A 가 덮어쓰면 B 의 지정이 사라졌고, 막으면 범위 계정끼리 풀 수 없었다).
 * 파일 형식은 예전과 호환된다(others 가 없으면 예전 기록). **판정 · 쓰기는 늘 `pinFor(rec, corp)` · `withPin` · `withoutPin` 으로** — `rec.corp` 를 직접 비교하지 말 것.
 */
const PIN_OTHERS_MAX = 16;   // 한 키에 잠든 다른 법인 고정 상한 — 넘치면 가장 오래된 것을 뺀다(withPin · 반증 B2: 예전에는 응답은 changed 인데 저장되지 않았다)
const pinEntryOf = (p) => {
  if (!isObj(p) || typeof p.serviceId !== 'string') return null;
  const o = { serviceId: p.serviceId.slice(0, 64), by: String(p.by || '').slice(0, 64), at: Number.isFinite(p.at) ? p.at : 0, reviewed: p.reviewed === true };
  if (o.reviewed && (p.reviewedAuto === null || typeof p.reviewedAuto === 'string')) o.reviewedAuto = p.reviewedAuto === null ? null : p.reviewedAuto.slice(0, 64);
  return o;
};
const okCorpKey = (c) => typeof c === 'string' && c.length > 0 && c.length <= 128 && !(c in Object.prototype);
/** 고정 한 건(키 하나의 기록) 정리(순수) — 모르는 모양이면 null. normalizePins 와 mutatePins(바뀐 키만)가 같은 함수를 쓴다(판정 복제 금지). */
export function normalizePin(k, p) {
  if (!k || typeof k !== 'string' || k.length > 256 || !isObj(p) || typeof p.corp !== 'string') return null;
  const main = pinEntryOf(p); if (!main) return null;
  const o = { serviceId: main.serviceId, corp: p.corp.slice(0, 128), by: main.by, at: main.at, reviewed: main.reviewed, ...(main.reviewedAuto !== undefined ? { reviewedAuto: main.reviewedAuto } : {}) };
  if (isObj(p.others)) {
    const others = {}; let n = 0;
    for (const [c, e] of Object.entries(p.others)) {
      if (n >= PIN_OTHERS_MAX) break;
      if (!okCorpKey(c) || c === o.corp) continue;
      const x = pinEntryOf(e); if (!x) continue;
      Object.defineProperty(others, c, { value: Object.freeze(x), enumerable: true, writable: true, configurable: true }); n += 1;
    }
    if (n) o.others = Object.freeze(others);   // 반증 B5: 읽기 참조는 깊게 동결(쓰기 뒤 others 가 고쳐질 수 있었다)
  }
  return o;
}
/** 그 법인의 고정(없으면 null) — `{ serviceId, corp, by, at, reviewed, reviewedAuto? }`. 순수. */
export function pinFor(rec, corp) {
  if (!rec || typeof corp !== 'string') return null;
  if (rec.corp === corp) return rec;
  const e = rec.others && Object.hasOwn(rec.others, corp) ? rec.others[corp] : null;
  return e ? { ...e, corp } : null;
}
/** 기록의 모든 (법인, 고정) — 대표 먼저. 순수. */
export function pinEntries(rec) {
  if (!rec) return [];
  const out = [[rec.corp, rec]];
  for (const [c, e] of Object.entries(rec.others || {})) out.push([c, { ...e, corp: c }]);
  return out;
}
/**
 * 그 법인의 고정을 넣거나 바꾼 새 기록 — **쓴 법인이 대표가 된다**(반증 B3: 구버전으로 되돌리면 대표만 읽는다 — 지금 쓰는 고정이 대표여야 사라지지 않는다).
 * 예전 대표는 다른 법인 고정(others)으로 내려간다. 다른 법인 고정이 상한을 넘으면 가장 오래된(at) 것을 뺀다. entry 의 corp 는 무시하고 corp 를 쓴다. 순수.
 */
export function withPin(rec, corp, entry) {
  const e = pinEntryOf(entry); if (!e || !okCorpKey(corp)) return rec || null;
  if (!rec) return { ...e, corp };
  const rest = pinEntries(rec).filter(([c]) => c !== corp).map(([c, x]) => [c, pinEntryOf(x)]).filter(([, x]) => x)
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0) || (a[0] < b[0] ? -1 : 1)).slice(0, PIN_OTHERS_MAX);
  if (!rest.length) return { ...e, corp };
  const others = {}; for (const [c, x] of rest) Object.defineProperty(others, c, { value: x, enumerable: true, writable: true, configurable: true });
  return { ...e, corp, others };
}
/** 그 법인의 고정을 뺀 새 기록 — 남은 것이 없으면 null(키를 지운다). 대표를 빼면 가장 최근 다른 법인 고정이 대표가 된다. 순수. */
export function withoutPin(rec, corp) {
  if (!rec) return null;
  if (rec.corp !== corp) {
    if (!rec.others || !Object.hasOwn(rec.others, corp)) return rec;
    const others = { ...rec.others }; delete others[corp];
    const { others: _o, ...main } = rec;
    return Object.keys(others).length ? { ...main, others } : main;
  }
  const rest = Object.entries(rec.others || {}).sort((a, b) => (b[1].at || 0) - (a[1].at || 0) || (a[0] < b[0] ? -1 : 1));
  if (!rest.length) return null;
  const [[c0, e0], ...tail] = rest;
  const others = Object.fromEntries(tail);
  return { ...e0, corp: c0, ...(tail.length ? { others } : {}) };
}
/** draft 에 기록을 넣거나(있으면) 지운다(null). mutatePins fn 안에서 쓴다. */
export function setPinRec(d, k, rec) { if (rec) d.pins[k] = rec; else delete d.pins[k]; }
