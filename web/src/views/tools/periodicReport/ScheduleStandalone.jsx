/**
 * ScheduleStandalone — 설정 › 알림 · 메일 › 정기 점검 보고(v3.32). 특수 기능 › 정기 점검 보고 의 '일정 · 전달' 과 같은 화면(ScheduleTab)을 .prr 틀 안에 싣는다.
 *
 * v3.133(시안 대조 B1 — 재현): 여기서 '미리보기(보관 · 전달 안 함)' 를 누르면 서버는 미리보기를 만들었지만 화면이 결과를 버렸다 —
 *   onPreview 를 넘기지 않아 ScheduleTab 의 onPreview?.() 가 조용히 끝났다(시안 ③ 은 '설정에서도 같은 화면'). 이제 도구와 같은 보고서 보기(ReportView)를
 *   이 자리에 띄운다. '이대로 보관하고 보내기' 를 누르면 보관한 회차를 도구에서 연다(보관함 · 보고서 열람은 도구에만 있다).
 */
import React, { useState } from 'react';
import { hasRole } from '../../../api.js';
import ScheduleTab from './ScheduleTab.jsx';
import ReportView from './ReportView.jsx';
import './periodicReport.css';

export const runHash = (id) => `#/tools/periodic-report/r/${encodeURIComponent(id)}`;

export default function ScheduleStandalone() {
  const [preview, setPreview] = useState(null);   // { run, previewId } — 미리보기(보관 · 전달 안 함)
  const isAdmin = hasRole('admin');
  // 미리보기 동안에도 일정 화면은 지우지 않고 숨긴다(hidden) — 지우면 저장하지 않은 편집(시각 · 받는 사람)이 닫을 때 사라졌다(반증 L2 · 도구 화면도 같았다).
  //   '지금 만들기' 는 예전처럼 이 자리에 결과 글만(onOpen 없음 — 설정 화면에서 도구로 끌고 가지 않는다).
  return (
    <div className="prr">
      {preview && (
        <ReportView run={preview.run} previewId={preview.previewId} isAdmin={isAdmin} onClose={() => setPreview(null)}
          onKept={(id) => { setPreview(null); if (id) window.location.hash = runHash(id); }} />
      )}
      <div hidden={!!preview}><ScheduleTab standalone isAdmin={isAdmin} onPreview={(p) => setPreview(p)} /></div>
    </div>
  );
}
