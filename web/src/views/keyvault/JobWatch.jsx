/**
 * keyvault/JobWatch.jsx — 가져오기의 접속 시험이 도는 것을 아는 동안만 상태를 묻는다(그리는 것 없음). 가져오기 화면이 아닌 탭에서 기다려도 끝난 뒤의 숫자가 맞게 — 시험은 계정을 저장까지 한다.
 * 가져오기 화면은 스스로 묻는다(ImportPage.jsx) — 껍데기가 그 화면이 아닐 때만 놓는다. 끝나면 껍데기가 치우므로 상시로 묻지 않는다.
 */
import { useEffect } from 'react';
import { fetchJson } from '../../api.js';

const EVERY_MS = 5000; const RETRY_MS = 15_000;

/** @param {{onJob:(job:object|null)=>void}} o 읽을 때마다 한 번. 못 읽은 것은 알리지 않고 조금 뒤 다시 묻는다 — 끝났는지 모르는 것이지 끝난 것이 아니다 */
export default function JobWatch({ onJob }) {
  useEffect(() => {
    let live = true; let timer = 0;
    const ask = async () => { let next = EVERY_MS; try { const r = await fetchJson('/settings/key-vault/import', {}, undefined, { timeoutMs: 60_000 }); if (live) onJob(r?.job || null); } catch { next = RETRY_MS; } if (live) timer = setTimeout(ask, next); };
    timer = setTimeout(ask, EVERY_MS); return () => { live = false; clearTimeout(timer); };
  }, [onJob]);
  return null;
}
