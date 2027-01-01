import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchJson } from '../../api.js';

const INBOX_MS = 60_000;   // 서버의 승인 결과 따라가기 주기(1분)와 같다

/** 승인 대기 · 쓰기 기록 읽기 — 설정 › 연동 키와 운영 작업 › 연동 요청 승인이 같이 쓴다. */
export function useWriteInbox() {
  const [inbox, setInbox] = useState(null);
  const [error, setError] = useState(null);
  const gen = useRef(0);
  const reload = useCallback(async () => {
    const g = ++gen.current;   // 늦게 온 이전 응답은 버린다
    try { const r = await fetchJson('/admin/api-keys/requests'); if (g === gen.current) { setInbox(r); setError(null); } }
    catch (e) { if (g === gen.current) setError(e); }
  }, []);
  useEffect(() => { reload(); const t = setInterval(reload, INBOX_MS); return () => { clearInterval(t); gen.current += 1; }; }, [reload]);
  return { inbox, error, reload };
}
