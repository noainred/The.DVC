// 자연어 검색 + 릴리스 노트 — api.js(구 2,445줄) 분할(v2.283.0). 본문은 원본 그대로, 등록 순서는 api.js 호출 순서가 보존한다.
import { scopedVcenterIds } from '../../auth/scope.js';
import { store } from '../../store.js';
import { currentVersion } from '../../config.js';
import { listNotes, listNotesWithStatus, notesSince, parseSinceVersion } from '../../release-notes.js';
import { nlSearch, NL_ENTITY_PERM, NL_QUERY_MAX } from '../../llm/nlSearch.js';
import { userHasPermission } from '../../auth/permissions.js';

// v2.583: 자연어 검색 결과 종류 → 필요한 조회 권한(inv.* — v2.536 집행과 같은 축). v2.591: 표는 nlSearch.js 하나가 소유한다.
const NL_PERM = NL_ENTITY_PERM;

export function registerSearchNotes(api) {

// Natural-language search (local LLM interprets → query runs on local data).
api.post('/search/nl', async (req, res) => {
  const raw = (req.body || {}).query;
  const query = (typeof raw === 'string' ? raw : '').trim();
  if (!query) return res.status(400).json({ error: 'query is required' });
  // v2.605(감사 SEC2605-01): 길이 상한 — 권한 검사보다 먼저 도는 질의 해석이 긴 입력에 초선형이었다.
  if (query.length > NL_QUERY_MAX) return res.status(400).json({ error: 'query-too-long', reason: `질의는 최대 ${NL_QUERY_MAX}자입니다.`, max: NL_QUERY_MAX });
  try {
    const out = await nlSearch(query, scopedVcenterIds(req.user, store.get()));
    // v2.583(감사 확정): 결과가 원본 객체 목록이라 inv.* 집행(v2.536)을 우회했다 — 그 종류의 조회 권한이 없으면 403.
    const need = NL_PERM[out?.entity];
    if (need && !userHasPermission(req.user, need)) {
      return res.status(403).json({ error: 'forbidden', requiredPerm: need, reason: `이 검색 결과(${out.label || out.entity})를 볼 권한(${need})이 없습니다.` });
    }
    res.json(out);
  } catch (err) {
    // 결정(56~75 남긴 것) 67: LLM 동시 실행 상한에 걸리면 429 + 사유(llm/limit.js) — 500 이 아니다.
    if (err?.status === 429) { res.set('Retry-After', '5'); return res.status(429).json({ error: err.code || 'llm-busy', reason: err.message }); }
    res.status(500).json({ error: err.message });
  }
});

// Release notes (built-in changelog + admin-recorded), newest first.
api.get('/release-notes', (_req, res) => {
  // 반증 11e N4: 노트 파일을 못 읽었으면 표지(unread — 오류 코드만, 경로 · 원문 없음) — 화면이 '빠졌다' 를 알린다
  const { notes, unread } = listNotesWithStatus();
  res.json({ current: currentVersion(), notes, ...(unread ? { unread } : {}) });
});

// v2.999(설계 docs/design/upgrade-reload): 이 창의 판(from)보다 새 판들의 노트만 — 업그레이드 뒤 열어 둔 창의 '새로고침 하세요' 상자가 부른다.
//   ⚠ 옛 판 창이 새 서버에 부르는 계약 — 경로 · 응답 모양을 바꾸지 않는다(웹 upgradeNotice.SINCE_PATH · server/test/upgradeNotice2999.test.js 대조).
api.get('/release-notes/since', (req, res) => {
  const from = parseSinceVersion(typeof req.query?.from === 'string' ? req.query.from : '');
  if (!from) return res.status(400).json({ error: 'bad-from', reason: 'from 은 a.b.c 형식의 버전이어야 합니다.' });
  const current = currentVersion();
  const out = notesSince(listNotes(), from, current);
  res.json({ current, from, notes: out.notes, truncated: out.truncated });
});
}
