// shared.jsx — SpecialTools.jsx(구 5,070줄)에서 분리(v2.282 대형 파일 분할). 본문은 원본 그대로 이동.
import React, { useEffect, useState } from 'react';
import { fetchJson, HttpError, dispositionName } from '../../api.js';
import { numOrNull } from '../../numOrNull.js'; // v2.727(C-01)
import { fmtW, fmtWh } from '../../util/fmt.js';
import { pressable } from '../../components/pressable.js';   // 서비스 인벤토리 8차 보강 W9: 누르는 KPI 카드의 키보드 접근



// v2.727(감사 C-01): 값이 없으면(null — v2.719 부터 서버가 못 읽은 용량을 null 로 싣는다) 단위를 붙이지 않는다('null GB'·'0 GB' 금지).
export const tb = (gb) => { const n = numOrNull(gb); return n == null ? '—' : (n >= 1024 ? `${(n / 1024).toFixed(1)} TB` : `${n} GB`); };

/**
 * 목록 응답 언랩(v2.349) — 인벤토리 엔드포인트는 두 형태가 섞여 있다:
 *   { total, items }  : /hosts /vms /datastores /networks /alarms
 *   [ ... ] (배열)     : /vcenters
 * 뷰가 이를 혼동해 객체에 .filter 를 호출하면 'filter is not a function' 으로 화면 전체가
 * ErrorBox 로 떨어진다(vCenter별 스토리지 화면에서 실제 발생 — 이 헬퍼로 재발 방지).
 * 로딩 전(null)·오류(undefined)·예상 밖 형태도 항상 빈 배열로 흘려 렌더가 죽지 않게 한다.
 */
export function itemsOf(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}

// 응답을 파일로 저장. 서버가 Content-Disposition으로 준 파일명을 우선 사용(>1MB면 .zip).
// v2.602(감사 WEB2602-01): 성공 응답만 저장한다 — 예전에는 409(export_busy)·403·5xx 의 오류 JSON 을 그대로 파일로 저장했다.
//   실패는 HttpError(status·서버 사유)로 던지고 호출부가 downloadFailText 로 화면에 말한다.
export async function saveResponseAsFile(res, fallbackName) {
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new HttpError(data?.reason || data?.error || `HTTP ${res.status}`, { status: res.status, body: data || {} });
  }
  // v3.17.5: 이름 판정은 api.js dispositionName 하나(filename* 를 먼저 · 깨진 % 인코딩에 던지지 않는다 — 예전 정규식은 첫 filename= 을 집어
  //   'filename="ascii"; filename*=UTF-8''한글' 에서 한글 이름을 버렸고 decodeURIComponent 가 URIError 로 저장을 깼다).
  const name = dispositionName(res.headers.get('content-disposition')) || fallbackName;
  saveBlob(await res.blob(), name);
}

/**
 * 도구 API 한 번 부르기(조건이 바뀌면 다시). 경로가 없으면(null) 부르지 않는다.
 * v3.71(5축 2회차 N1): 돌려주는 상태는 **지금 조건(경로 · 질의)의 것만** — 조건이 바뀐 첫 렌더(효과가 돌기 전)에 옛 조건의 상태
 *   (null 경로의 { loading:false } · 다른 질의의 data)를 돌려주면, Guest OS 도구의 '실제 설치 OS' → 'OS·버전별' 전환처럼 data 없이
 *   loading:false 인 상태로 그려져 화면이 깨졌다. 옛 조건의 상태면 '불러오는 중' 으로 본다(늦게 온 이전 응답도 버린다).
 */
/** 조건 열쇠(경로 · 질의) — useTool 과 시험이 같은 함수. */
export const toolKeyOf = (path, params) => `${path || ''}|${JSON.stringify(params)}`;
/** 지금 조건의 상태만 — 옛 조건의 상태면 '불러오는 중'(경로가 없으면 아무것도 아님). 순수(시험이 고정). */
export function toolStateFor(state, path, params) {
  return state && state.k === toolKeyOf(path, params) ? state : { loading: !!path };
}
export function useTool(path, params) {
  const key = JSON.stringify(params);
  const want = toolKeyOf(path, params);
  const [state, setState] = useState({ loading: !!path, k: want });
  useEffect(() => {
    if (!path) { setState({ loading: false, k: want }); return undefined; }
    let active = true; setState({ loading: true, k: want });
    fetchJson(path, params).then((d) => active && setState({ loading: false, data: d, k: want })).catch((e) => active && setState({ loading: false, error: e.message, k: want }));
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key]);
  return toolStateFor(state, path, params);
}

/*
 * 온도 임계(v2.556) — KPI 개수·히스토그램 임계선·표 행 배경·히트맵 타일 색이 **같은 상수**를
 * 써야 한다. 예전에는 이 함수 안에만 32/40 이 있어 화면 여러 곳이 숫자를 각자 적었고, 한 곳을
 * 고치면 색과 개수가 어긋났다(docs/design/server-temp/README.md §Design Tokens).
 */
export { TEMP_WARN_C, TEMP_HOT_C } from './serverTemp/board.js';
import { TEMP_WARN_C, TEMP_HOT_C } from './serverTemp/board.js';
import { saveBlob } from '../../util/saveBlob.js';   // v3.17.5: 내려받기는 공용 헬퍼 하나(즉시 revoke · 문서 밖 click 금지)
// v3.17.5: 결측은 numOrNull — 예전엔 null 만 걸러 빈 문자열('')이 0℃ 로 읽혀 초록(정상)이었다.
export function tempColor(c0) { const c = numOrNull(c0); return c == null ? 'var(--text-faint)' : c >= TEMP_HOT_C ? 'var(--red)' : c >= TEMP_WARN_C ? 'var(--amber)' : 'var(--green)'; }

// 집계 단위(bucketMs)에 맞춰 X축 라벨: 분/시간이면 시각, 일 이상이면 날짜.
function fmtTempTick(ts, bucketMs) {
  const d = new Date(ts);
  if (bucketMs && bucketMs <= 3_600_000) return d.toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('ko-KR', { year: '2-digit', month: '2-digit', day: '2-digit' });
}

// 추이 차트 x축: 선택 범위(일수)에 맞춰 단위 라벨 — 1일=시간, 1주=요일, 1달=일, 1년=달, 5년=년/월.
export function fmtTrendTick(ts, days) {
  const d = new Date(ts);
  if (days <= 1) return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });          // 시간
  if (days <= 7) return d.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short' }); // 요일
  if (days <= 31) return d.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });             // 일
  if (days <= 366) return d.toLocaleDateString('ko-KR', { year: '2-digit', month: 'short' });             // 달
  return d.toLocaleDateString('ko-KR', { year: '2-digit', month: '2-digit' });                             // 년/월
}

export function Card({ label, value, meta, accent, onClick, active, edge }) {   // edge — 테두리 색(시안 real-os-nature ② '다시 확인' 의 호박색 테두리 등)
  // 누르는 카드는 키보드로도(Tab · Enter · Space — components/pressable.js · 서비스 인벤토리 8차 보강 W9). 장식 카드(onClick 없음)는 그대로.
  return (
    <div className="card kpi" {...pressable(onClick)} aria-pressed={onClick && active !== undefined ? !!active : undefined}
      style={{ ...(onClick ? { cursor: 'pointer' } : {}), ...(edge ? { borderColor: edge } : {}), ...(active ? { border: '1px solid var(--accent,#2563eb)', boxShadow: '0 0 0 1px var(--accent,#2563eb)' } : {}) }}
      title={onClick ? '클릭하여 필터' : undefined}>
      <div className="label">{label}</div>
      <div className="value" style={{ fontSize: 24, ...(accent ? { color: accent } : {}) }}>{value}</div>
      {meta && <div className="meta">{meta}</div>}
    </div>
  );
}

// 전력 단위: 1,000 넘으면 상위 단위(kW→MW→GW).
// v3.17.5: util/fmt.js fmtW · fmtWh 의 사본이었다 — 같은 출력이지만 결측 판정이 `Number.isFinite(Number(v))` 라 빈 문자열이 '0 W'·'0 kWh' 가 됐다
//   (fmt.js 는 v3.10.7 에 numOrNull 로 고쳤고 이 사본은 남아 있었다). 코어는 하나 — 이름만 남긴다.
export function fmtWatts(w) { return fmtW(w); }
export function fmtKwh(kwh) { return fmtWh(kwh); }
