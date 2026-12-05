/**
 * mock/demo/docs.js — 데모(DATA_SOURCE=mock) 위키 · 게시판 · 이슈 샘플(v3.75.0).
 *
 * 그전에는 데모 설치본의 위키('소개 글이 없습니다') · 게시판('아직 글이 없습니다') · 이슈(0건)가 비어 있었다 — 사람이 쓰는 저장소라 시드가 없었다.
 * 데모에서만, **세 저장소가 각각 비어 있고 파일이 없을 때** 운영 팀이 쓴 것 같은 샘플을 넣는다:
 *   · 작성자는 데모 계정 이름(`demo-` 접두 — 실제 계정이 아니다). 실제 계정을 멘션하지 않는다.
 *   · 쓰기는 **제품의 생성 함수**(wiki/store · bulletin/store · issues/store)로 — 검증 · 색인 · 판 · 상한이 사람이 쓴 것과 같다.
 *     작성 시각만 지난 몇 주에 흩어 둔다(`atTime` — 동기 생성 함수 한 번을 그 시각으로 감싼다. 끝나면 바로 되돌린다).
 *   · ⚠ 알림: 이 글들이 만드는 이벤트(새 이슈 · 할당 · 댓글 · 문서 저장 · 기한 임박)는 실제 메일 · 채팅으로 가지 않는다 —
 *     issues/notify.js 가 mock 모드에서 `demo-` 작성자 · 담당 · 보고자의 이벤트를 버린다(데모 규칙 '데모 데이터로 실제 알림 채널에 보내지 않는다').
 *     기한 · 멈춤 알림은 이벤트에 담당만 실리므로 **샘플 이슈는 모두 담당(demo-*)이 있다**(빈 담당을 두지 말 것).
 *   · v3.76.0(반증 F2 · F3): 넣은 레코드의 id 를 `demo-docs-seed.json`(mock/demo/docsSeed.js)에 적는다 — 알림(기한 · SLA · 멈춤 · P0 채팅)은
 *     그 기록에 있는 이슈를 **모드와 무관하게** 보내지 않고, live 로 바꾸면 정리 단계(mock/demo/purge.js → purgeDocsDemo)가
 *     **저장소의 모든 레코드가 넣은 샘플이고 사람 손이 닿지 않았을 때만** 그 저장소를 비운다(섞였으면 남긴다 — 일부만 지우면 링크가 끊긴다).
 */
import { isMockMode } from './flags.js';
import { readDocsSeed, writeDocsSeed, touchedByHuman } from './docsSeed.js';

export const DOCS_DEMO_USERS = Object.freeze(['demo-kim', 'demo-lee', 'demo-park', 'demo-choi', 'demo-jung']);
export const isDemoAuthor = (name) => /^demo-/.test(String(name || ''));
const DAY = 86_400_000;
const HOUR = 3_600_000;

/**
 * 동기 함수 fn 을 시각 t 로 부른다(그 안의 Date.now() 가 t). 생성 함수들이 작성 시각을 Date.now() 로 찍기 때문이다.
 * 동기 구간이라 다른 코드가 끼어들지 않는다 — 끝나면(예외여도) 바로 되돌린다. Promise 를 돌려주는 함수는 받지 않는다.
 */
export function atTime(t, fn) {
  const real = Date.now;
  Date.now = () => t;
  let r;
  try { r = fn(); } finally { Date.now = real; }
  if (r && typeof r.then === 'function') throw new Error('atTime: 동기 함수만 받는다');
  return r;
}

/* ───── 이슈 ───── */
/** [유형, 제목, 우선순위, 상태, 담당, 보고, 며칠 전, vCenter 순번(null=없음), 라벨, 기한(며칠 뒤 — 음수=지남 · null), 본문, 댓글[[사람, 시간 뒤, 글]]] */
const ISSUES = [
  ['incident', '서울 법인 데이터스토어 지연 급증(평균 40ms 넘음)', 'p0', 'done', 'demo-park', 'demo-kim', 26, 0, ['스토리지', '장애'], null,
    '09:12 부터 서울 법인 DS-PROD-03 의 쓰기 지연이 평균 40ms 를 넘었습니다. 영향 VM 약 80대.\n\n- 원인 추정: 스냅샷 통합(consolidation) 동시 실행\n- 조치: 통합 작업 분산 · 오래된 스냅샷 정리',
    [['demo-park', 1, '스냅샷 통합 3건이 겹친 것을 확인했습니다. 순차로 돌리도록 바꿨습니다.'], ['demo-kim', 5, '지연이 8ms 로 돌아왔습니다. 포스트모템은 위키에 정리하겠습니다.']]],
  ['incident', '폴란드 vCenter 수집 지연(WAN 왕복 900ms 이상)', 'p1', 'review', 'demo-lee', 'demo-choi', 9, 2, ['네트워크', 'WAN'], 2,
    '폴란드 vCenter 수집 한 주기가 4분을 넘깁니다. 회선 업체에 지연 원인 확인을 요청했습니다.',
    [['demo-lee', 3, '업체 답변: 해저 구간 우회 중. 이번 주 안에 원복 예정.'], ['demo-choi', 30, '원복 뒤 수집 주기가 90초로 돌아왔습니다. 하루 더 보고 닫겠습니다.']]],
  ['incident', '미국 동부 ESXi 호스트 1대 PSU 이중화 상실', 'p1', 'progress', 'demo-park', 'demo-jung', 4, 3, ['하드웨어', 'iDRAC'], 1,
    'iDRAC 경보: PSU 2 입력 상실. 서비스 영향은 없고 이중화만 잃은 상태입니다. 부품 교체 접수 필요.',
    [['demo-park', 2, '벤더 RMA 접수했습니다. 내일 오전 방문 예정.']]],
  ['task', '12월 정기 점검 — 전 법인 ESXi 패치 적용 계획', 'p2', 'todo', 'demo-kim', 'demo-kim', 6, null, ['정기점검', '패치'], 14,
    '대상: ESXi 8.0 U3 최신 패치. 법인별 정비 창을 잡고 vMotion 으로 순차 적용합니다.\n\n- [ ] 법인별 정비 창 확정\n- [ ] 호환성 확인(HBA 드라이버)\n- [ ] 적용 · 결과 기록', []],
  ['task', '오래된 스냅샷 정리(30일 넘은 것 42개)', 'p2', 'progress', 'demo-choi', 'demo-lee', 12, 1, ['스냅샷', '정리'], 3,
    'VM 위생 점검에서 30일 넘은 스냅샷 42개가 나왔습니다. 담당 팀 확인 뒤 지웁니다.',
    [['demo-choi', 20, '17개는 담당 팀 확인 완료 — 오늘 밤 지웁니다.']]],
  ['task', '백업 실패 VM 재시도 · 원인 확인(Bareos 3건)', 'p1', 'done', 'demo-jung', 'demo-park', 17, 4, ['백업'], null,
    '어젯밤 백업에서 3건이 실패했습니다(스냅샷 생성 시간 초과).',
    [['demo-jung', 4, '스냅샷 시한을 늘리고 재시도 — 3건 모두 성공했습니다.']]],
  ['request', '신규 서비스용 VM 6대 생성 요청(CPU 8 · 메모리 32GB)', 'p2', 'review', 'demo-lee', 'demo-jung', 3, 0, ['요청', 'VM'], 5,
    '신규 MES 연동 서비스용입니다. 운영 · 개발 각 3대, 네트워크는 서비스 대역으로 부탁드립니다.',
    [['demo-lee', 6, '템플릿 RHEL 9 로 6대 만들었습니다. IP 는 IP 관리에 예약해 두었습니다 — 확인 부탁드립니다.']]],
  ['request', '아이실론 공유 폴더 용량 증설(500GB → 1TB)', 'p3', 'backlog', 'demo-lee', 'demo-choi', 2, 5, ['요청', '스토리지'], null,
    '디자인팀 공유 폴더가 92% 입니다. 증설 또는 정리를 요청드립니다.', []],
  ['improve', 'SAN 스위치 포트 사용률 주간 보고 자동화', 'p3', 'todo', 'demo-park', 'demo-park', 20, null, ['SAN', '보고'], null,
    '매주 수작업으로 모으는 포트 사용률을 정기 점검 보고에 넣습니다.', []],
  ['improve', '랙 실장도와 iDRAC 등록 서비스 태그 대조 — 미배치 서버 정리', 'p2', 'progress', 'demo-kim', 'demo-kim', 5, null, ['랙', '인벤토리'], 10,
    '랙 실장도의 미배치 서버를 현장 확인해 자리를 기록합니다.', [['demo-kim', 8, '서울 DC1 은 확인 끝 — 나머지 법인은 이번 주에.']]],
  ['epic', '2027 상반기 스토리지 증설', 'p1', 'progress', 'demo-park', 'demo-kim', 30, null, ['스토리지', '계획'], 60,
    '스토리지 증가량 예측 기준 6개월 안에 85% 를 넘는 법인 4곳의 증설 계획.', []],
  ['incident', '중국 법인 NTP 시각 차이 경보(호스트 3대)', 'p2', 'done', 'demo-jung', 'demo-lee', 15, 6, ['NTP', '구성'], null,
    '호스트 구성 점검에서 NTP 서버가 다른 호스트 3대가 나왔습니다.', [['demo-jung', 2, 'NTP 서버를 법인 표준으로 맞췄습니다.']]],
];

/* ───── 위키 ───── */
const ISS = (i) => `{{ISS:${i}}}`;   // 이슈 키 자리(생성 뒤 실제 키로 바꾼다)
/** [제목, 상위 순번(null=맨 위), 상태, 라벨, 작성, 며칠 전, 본문, 수정[[사람, 시간 뒤, 덧붙일 줄, 메모]], 댓글[[사람, 시간 뒤, 글]]] */
const PAGES = [
  ['운영 가이드', null, 'approved', ['가이드'], 'demo-kim', 40, '# 운영 가이드\n\n법인 인프라 운영 절차를 모은 곳입니다. 아래 하위 문서를 보세요.\n\n- 장애 대응 절차\n- 정기 점검 체크리스트\n- vCenter 패치 절차\n', [], []],
  ['장애 대응 절차', 0, 'approved', ['가이드', '장애'], 'demo-kim', 38,
    '# 장애 대응 절차\n\n## 1. 인지\n- 포탈 경보 · 메일 · 전화로 인지하면 이슈를 **장애** 유형으로 등록합니다.\n\n## 2. 영향 범위 확인\n- 법인 · 서비스 · VM 수를 확인합니다(서비스 인벤토리).\n\n## 3. 조치 · 기록\n- 조치 내용은 이슈 댓글에 시각과 함께 남깁니다.\n\n## 4. 종료 · 보고\n- 영향이 큰 장애는 포스트모템을 씁니다(템플릿: 장애 보고서).\n',
    [['demo-lee', 72, '\n> 야간에는 당번에게 먼저 연락합니다(대문의 당번 표).\n', '야간 연락 순서 추가']], [['demo-park', 30, '3단계에 스토리지 지연 확인 방법도 넣으면 좋겠습니다.']]],
  ['정기 점검 체크리스트', 0, 'approved', ['정기점검'], 'demo-choi', 35,
    '# 정기 점검 체크리스트(월간)\n\n- [x] vCenter 백업 성공 확인\n- [x] 데이터스토어 사용률 80% 넘는 것 확인\n- [ ] 30일 넘은 스냅샷 정리\n- [ ] 인증서 만료 60일 안 확인\n- [ ] iDRAC 펌웨어 권고 버전 확인\n', [], []],
  ['vCenter 패치 절차', 0, 'review', ['패치', 'vCenter'], 'demo-lee', 10,
    '# vCenter 패치 절차\n\n1. 파일 기반 백업 확인\n2. 스냅샷(전원 끈 상태 아님 — 메모리 제외)\n3. VAMI 에서 패치 적용\n4. 서비스 상태 확인 후 스냅샷 삭제\n\n검토 중 — 법인별 정비 창은 ' + ISS(3) + ' 에서 정합니다.\n', [], [['demo-kim', 20, '2번에 스냅샷 보관 기간(24시간)도 적어 주세요.']]],
  ['장애 보고서', null, 'approved', ['장애'], 'demo-kim', 25, '# 장애 보고서\n\n지난 장애의 포스트모템을 모읍니다.\n', [], []],
  ['서울 법인 데이터스토어 지연 포스트모템', 4, 'approved', ['장애', '스토리지', '포스트모템'], 'demo-kim', 24,
    '# 서울 법인 데이터스토어 지연\n\n- 영향: VM 약 80대 응답 지연\n- 기간: 09:12 ~ 10:05(53분)\n- 관련 이슈: ' + ISS(0) + '\n\n## 원인\n스냅샷 통합 작업 3건이 같은 시각에 돌아 쓰기 지연이 커졌습니다.\n\n## 재발 방지\n- 통합 작업을 순차로\n- 30일 넘은 스냅샷 정기 정리(' + ISS(4) + ')\n', [], [['demo-park', 5, '재발 방지 2번은 이번 달 정기 점검에 넣었습니다.']]],
  ['폴란드 vCenter WAN 지연 포스트모템', 4, 'draft', ['장애', 'WAN', '포스트모템'], 'demo-choi', 6,
    '# 폴란드 vCenter WAN 지연(초안)\n\n- 관련 이슈: ' + ISS(1) + '\n- 왕복 지연이 900ms 를 넘어 수집 한 주기가 4분을 넘김\n\n## 타임라인\n작성 중\n', [], []],
  ['신규 서버 온보딩 가이드', null, 'approved', ['가이드', '서버'], 'demo-jung', 33,
    '# 신규 서버 온보딩\n\n1. iDRAC 등록(서비스 태그 · 법인)\n2. 랙 실장도에 자리 기록\n3. IP 관리에 관리 IP 예약\n4. 서비스 인벤토리 소속 지정\n5. 모니터링 대상 확인\n', [['demo-kim', 50, '\n6. 백업 정책 지정(Bareos · Veeam)\n', '백업 단계 추가']], []],
  ['백업 · 복구 절차', null, 'approved', ['백업'], 'demo-park', 29,
    '# 백업 · 복구 절차\n\n- 백업은 법인 안에서 돌고 결과만 중앙에 모입니다.\n- 복구 요청은 이슈(요청 유형)로 받습니다.\n- 복구 뒤에는 서비스 담당이 정상 동작을 확인합니다.\n', [], []],
  ['네트워크 구성 개요', null, 'review', ['네트워크'], 'demo-lee', 14,
    '# 네트워크 구성 개요\n\n- 법인마다 리프 · 스파인 구성(CVP 관리)\n- 서버 랙마다 ToR 2대(이중화)\n- SAN 은 패브릭 A/B 분리\n', [], []],
];
/** 법인 스페이스 문서 — [vCenter 순번, 제목, 본문] */
const CORP_PAGES = [
  [0, '법인 연락처 · 전산실 정보', '# 법인 연락처 · 전산실 정보\n\n- 현장 담당: 인프라 운영팀\n- 전산실 출입: 사전 신청(하루 전)\n- 정비 창: 매월 둘째 주 토요일 02:00~06:00\n'],
  [2, '법인 연락처 · 전산실 정보', '# 법인 연락처 · 전산실 정보\n\n- 현지 협력사 연락 창구: 운영 메일링 리스트\n- 정비 창: 매월 첫째 주 일요일 01:00~05:00(현지 시각)\n- 회선: 이중화(주 · 예비)\n'],
];

/* ───── 게시판 ───── */
/** [제목, 본문, 작성, 며칠 전, 고정, 댓글[[사람, 시간 뒤, 글, 답글 대상 순번(null)]], 공감한 사람] */
const POSTS = [
  ['[안내] 12월 정기 점검 일정', '12월 정기 점검은 둘째 주 토요일 새벽에 진행합니다. 법인별 정비 창은 위키 ‘운영 가이드’ 를 보세요.\n\n점검 중에는 일부 vCenter 가 ‘점검중’ 으로 보일 수 있습니다.', 'demo-kim', 7, true,
    [['demo-lee', 3, '폴란드 법인은 현지 시각 기준으로 잡았습니다.', null], ['demo-kim', 5, '확인했습니다, 감사합니다.', 0]], ['demo-lee', 'demo-park', 'demo-choi']],
  ['스냅샷 정리 기준 공유', '30일 넘은 스냅샷은 담당 팀 확인 뒤 지웁니다. 확인이 안 되면 60일에 지우고 이슈로 알립니다.', 'demo-choi', 12, false,
    [['demo-park', 4, '백업 도구가 만드는 임시 스냅샷은 제외 맞죠?', null], ['demo-choi', 6, '네, 백업 임시 스냅샷은 자동으로 빠집니다.', 0]], ['demo-kim']],
  ['vCenter 8.0 U3 업그레이드 경험 공유', '서울 법인 먼저 올렸습니다. 사전 점검에서 플러그인 호환성 경고가 1건 있었고, 업그레이드는 약 70분 걸렸습니다.', 'demo-lee', 18, false,
    [['demo-jung', 20, '다른 법인도 같은 순서로 하면 되겠네요.', null]], ['demo-kim', 'demo-jung']],
  ['야간 당번 교대 안내', '이번 주 야간 당번은 demo-park → 다음 주 demo-jung 입니다. 당번 표는 위키 대문에 있습니다.', 'demo-kim', 2, false, [], ['demo-park']],
  ['스토리지 증설 요청은 이슈로 받습니다', '용량 증설 · 정리 요청은 게시판 대신 이슈(요청 유형)로 등록해 주세요. 진행 상황을 함께 볼 수 있습니다.', 'demo-park', 21, false,
    [['demo-choi', 2, '요청 등록 화면에서 법인을 꼭 골라 주세요.', null]], ['demo-kim', 'demo-lee', 'demo-choi', 'demo-jung']],
];

let _state = null;   // null | 'done'

/**
 * 세 저장소에 데모 샘플을 넣는다(mock · 각 저장소가 비었고 파일이 없을 때만 · 한 번). 데모 틱(idrac.js)이 부른다.
 * @param deps 시험용 주입 { wiki, board, issues, fileMissing, isMockVc }
 */
export async function ensureDocsDemo(snapshot, { now = Date.now(), deps = null } = {}) {
  if (!isMockMode()) return { skipped: 'not-mock' };
  if (_state) return { skipped: _state };
  const d = deps || await defaultDeps();
  const vcs = (snapshot?.vcenters || []).filter((v) => v?.id && d.isMockVc(v)).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (!vcs.length) return { waiting: 'no-mock-vcenter' };
  _state = 'done';
  const known = new Set((snapshot?.vcenters || []).map((v) => v?.id).filter(Boolean));
  const vcOf = (i) => (i == null ? '' : String(vcs[i % vcs.length].id));
  const out = { issues: 0, pages: 0, posts: 0, skipped: [] };
  const step = (fn) => { try { return fn(); } catch (e) { if (out.skipped.length < 5) out.skipped.push(String(e?.message || e).slice(0, 120)); return null; } };

  const reg = readDocsSeed();
  if (reg.unreadable) { _state = null; return { skipped: 'seed-record-unreadable' }; }   // 넣은 것을 적지 못하면 넣지 않는다(정리 · 알림 억제가 기록을 본다)
  // 다시 넣어도 되는가 — 파일이 없거나(새 설치) · 정리 단계가 비운 저장소(기록에 purgedAt)이고 지금도 비었을 때
  const again = (k) => Boolean(reg[k]?.purgedAt);
  const note = (k, patch) => { try { writeDocsSeed(k, { ...patch, seededAt: now, purgedAt: null }); } catch (e) { out.skipped.push(`기록: ${String(e?.message || e).slice(0, 100)}`); } };

  // ① 이슈 — 위키가 이슈 키를 참조하므로 먼저
  const keys = [];
  const issueIds = [];
  if (d.issues.empty(again('issues'))) {
    for (const [type, title, priority, status, assignee, reporter, ago, vi, labels, dueIn, body, comments] of ISSUES) {
      const t0 = now - ago * DAY - (title.length % 7) * HOUR;
      const x = step(() => atTime(t0, () => d.issues.create({ type, title, priority, status: status === 'progress' || status === 'review' || status === 'done' ? 'todo' : status, assignee, labels, body,
        vcenterId: vcOf(vi), dueAt: dueIn == null ? null : now + dueIn * DAY, watchers: [reporter] }, reporter, { known })));
      keys.push(x?.key || null);
      if (!x) continue;
      issueIds.push(x.id);
      out.issues += 1;
      // 진행 상태는 할당 뒤 시간을 두고 옮긴다(이력이 실제처럼 쌓이게) — 진행 중 → 검토 → 완료
      const path = { progress: ['progress'], review: ['progress', 'review'], done: ['progress', 'review', 'done'] }[status] || [];
      path.forEach((s, k) => step(() => atTime(Math.min(now - HOUR, t0 + (k + 1) * 3 * HOUR), () => d.issues.setStatus(x.key, s, assignee || reporter))));
      for (const [who, h, text] of comments) step(() => atTime(Math.min(now - 10 * 60_000, t0 + h * HOUR), () => d.issues.comment(x.key, { body: text }, who)));
    }
    if (issueIds.length) note('issues', { ids: issueIds, keys: keys.filter(Boolean) });
  }
  const fillKeys = (md) => md.replace(/\{\{ISS:(\d+)\}\}/g, (_, i) => keys[Number(i)] || '관련 이슈');

  // ② 위키 — 공용 스페이스 대문 · 문서 트리 · 법인 스페이스
  const pageIds = [];
  if (d.wiki.empty(again('wiki'))) {
    step(() => atTime(now - 41 * DAY, () => d.wiki.updateSpace('pub', {
      homeMd: '## 인프라 운영 위키\n\n장애 대응 · 정기 점검 · 온보딩 절차를 모았습니다. 새 문서는 템플릿에서 시작하세요.\n',
      notice: { md: '12월 정기 점검은 둘째 주 토요일 새벽입니다 — 게시판 안내를 보세요.', until: now + 14 * DAY },
      quickLinks: [{ title: '서비스 인벤토리', href: '#/tools/svc-inventory', desc: '서비스별 VM · 서버' }, { title: '랙 실장도', href: '#/tools/rack', desc: '데이터센터 랙 배치' },
        { title: '정기 점검 보고', href: '#/tools/periodic-report', desc: '지난 회차 보기' }],
      owners: ['demo-kim', 'demo-park'],
      oncall: [0, 1, 2].map((w) => ({ from: dayStr(now + (w * 7 - 3) * DAY), to: dayStr(now + (w * 7 + 3) * DAY), who: ['demo-park', 'demo-jung', 'demo-lee'][w], note: '야간 당번' })),
    }, 'demo-kim')));
    const ids = [];
    for (const [title, parent, status, labels, who, ago, body, edits, comments] of PAGES) {
      const t0 = now - ago * DAY - (title.length % 5) * HOUR;
      const p = step(() => atTime(t0, () => d.wiki.create({ spaceId: 'pub', title, body: fillKeys(body), status, labels, parentId: parent == null ? null : ids[parent] || null }, who, { known })));
      ids.push(p?.id || null);
      if (!p) continue;
      pageIds.push(p.id);
      out.pages += 1;
      let ver = p.version; let md = fillKeys(body);
      for (const [ew, h, add, note] of edits) {
        md += add;
        const r = step(() => atTime(Math.min(now - HOUR, t0 + h * HOUR), () => d.wiki.update(p.id, { body: md, baseVersion: ver, note }, ew)));
        if (r) ver = r.version;
      }
      for (const [cw, h, text] of comments) step(() => atTime(Math.min(now - 10 * 60_000, t0 + h * HOUR), () => d.wiki.comment(p.id, { body: text }, cw)));
    }
    for (const [vi, title, body] of CORP_PAGES) {
      const p = step(() => atTime(now - (20 + vi) * DAY, () => d.wiki.create({ spaceId: vcOf(vi), title, body, status: 'approved', labels: ['법인'] }, 'demo-lee', { known })));
      if (p) { pageIds.push(p.id); out.pages += 1; }
    }
    note('wiki', { ids: pageIds, spaces: ['pub'] });   // 공용 스페이스 설정(대문 · 공지 · 바로가기 · 담당 · 당번)도 샘플이다
  }

  // ③ 게시판
  const postIds = [];
  if (d.board.empty(again('board'))) {
    for (const [title, body, who, ago, pinned, comments, likes] of POSTS) {
      const t0 = now - ago * DAY - (title.length % 9) * HOUR;
      const p = step(() => atTime(t0, () => d.board.create({ title, body, pinned }, who, { isAdmin: pinned })));
      if (!p) continue;
      postIds.push(p.id);
      out.posts += 1;
      const cids = [];
      for (const [cw, h, text, replyTo] of comments) {
        const c = step(() => atTime(Math.min(now - 10 * 60_000, t0 + h * HOUR), () => d.board.comment(p.id, { body: text, ...(replyTo != null && cids[replyTo] ? { parentId: cids[replyTo] } : {}) }, cw)));
        cids.push(c?.id || null);
      }
      for (const lw of likes) step(() => d.board.like(p.id, null, lw, true));
    }
    if (postIds.length) note('board', { ids: postIds });
  }
  if (out.issues || out.pages || out.posts) {
    console.log(`[mock] 위키 · 게시판 · 이슈 데모: 이슈 ${out.issues}건 · 문서 ${out.pages}개 · 게시글 ${out.posts}개(작성자 demo-* · 알림 채널로 보내지 않음)${out.skipped.length ? ` · 건너뜀 ${out.skipped.length}(${out.skipped.join(' / ')})` : ''}`);
  }
  return out;
}
const dayStr = (t) => { const x = new Date(t); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

async function defaultDeps() {
  const [{ isMockVcenter }, W, B, I, { fileMissing }] = await Promise.all([
    import('../generator.js'), import('../../wiki/store.js'), import('../../bulletin/store.js'), import('../../issues/store.js'), import('../../util/fileMissing.js'),
  ]);
  return {
    isMockVc: isMockVcenter,
    issues: {
      empty: (again) => !I.issuesReadError?.() && I.listIssues({ done: 'all', limit: 1 }).all === 0 && (again || fileMissing(I.issuesFile())),
      create: (body, user, { known }) => I.createIssue(body, user, { known }),
      setStatus: (key, s, user) => I.setStatus(key, s, user),
      comment: (key, body, user) => I.addComment(key, body, user),
    },
    wiki: {
      empty: (again) => !W.wikiReadError() && W.searchPages({ q: '', includeArchived: true, limit: 1 }).total === 0 && (again || fileMissing(W.wikiFile())),
      updateSpace: (id, body, user) => W.updateSpace(id, body, user),
      create: (body, user, { known }) => W.createPage(body, user, { known }),
      update: (id, body, user) => W.updatePage(id, body, user),
      comment: (id, body, user) => W.addComment(id, body, user),
    },
    board: {
      empty: (again) => !B.bulletinLoadError('board') && B.listPosts({ limit: 1 }).all === 0 && (again || fileMissing(B.boardFilePath())),
      create: (body, user, opts) => B.createPost(body, user, opts),
      comment: (id, body, user) => B.addComment(id, body, user),
      like: (id, cid, user, on) => B.setLike(id, cid, user, on),
    },
  };
}
/**
 * v3.76.0 정리(live — mock/demo/purge.js 가 부른다): 저장소마다 **모든 레코드가 넣은 샘플(기록의 id)이고 사람 칸이 모두 데모 이름**일 때만 비운다.
 * 섞였으면 남기고(`kept`) 기록도 그대로 둔다(남은 샘플 이슈의 알림 억제가 기록을 본다). 기록을 못 읽으면 아무것도 하지 않는다.
 * 재반증 5차 R2: 저장소를 **못 읽음 · 예외 · 기록을 비우지 못함은 '남김' 이 아니라 오류**(`error`)다 — 예전엔 `kept` 에 섞여 감사에 '사람 손이 닿아 남김' 으로 적혔다
 *   (정리는 다음 기동에 다시 본다 — mock/demo/purge.js). `kept` 는 사람 문서와 섞인 저장소(mixed)뿐이다.
 * @param deps 시험용 주입 { issues(pred), wiki(pagePred, spacePred), board(pred) } — 각각 store 의 purge*IfAll
 */
export async function purgeDocsDemo({ deps = null, now = Date.now() } = {}) {
  const reg = readDocsSeed();
  if (reg.unreadable) return { skipped: 'seed-record-unreadable' };
  if (!['issues', 'wiki', 'board'].some((k) => reg[k].ids.length)) return { removed: 0 };
  const d = deps || await purgeDeps();
  const seed = (list, rec) => Boolean(rec && list.includes(rec.id)) && !touchedByHuman(rec);
  const out = { issues: 0, pages: 0, posts: 0, spaces: 0, kept: [] };
  const errors = [];
  const run = (k, label, fn, field) => {
    if (!reg[k].ids.length) return;
    let r;
    try { r = fn(); } catch (e) { r = { error: String(e?.message || e).slice(0, 80) }; }
    const empty = { ids: [], ...(k === 'issues' ? { keys: [] } : {}), ...(k === 'wiki' ? { spaces: [] } : {}) };
    if (Number.isFinite(r?.removed)) {
      out[field] = r.removed;
      try { writeDocsSeed(k, { ...empty, purgedAt: now }); } catch { /* 다음 정리가 다시 본다(빈 저장소라 0) */ }
    } else if (r?.kept === 'mixed' && r.recordedLeft === 0) {
      // 재반증 3차 C4: 넣은 샘플이 하나도 남지 않았다(사람이 다 지웠다) — 저장소는 사람 것이다. '남김' 으로 알리지 않고 기록을 비운다
      //   (다음부터 보지 않는다 · purgedAt 을 적지 않으므로 다시 mock 이 돼도 넣지 않는다 — 사람 문서가 있는 저장소다).
      //   재반증 4차 W1: 위키는 그때 사람 손이 닿지 않은 샘플 스페이스 설정도 걷는다(store 가 센 수 — 지운 것으로 센다).
      if (Number.isFinite(r.spacesRemoved)) out.spaces = r.spacesRemoved;
      try { writeDocsSeed(k, empty); } catch { errors.push(`${label}(기록을 비우지 못함)`); }
    } else if (r?.kept === 'mixed') out.kept.push(`${label}(mixed)`);
    else errors.push(`${label}(${r?.error ? `error: ${r.error}` : r?.kept || '모름'})`);   // read-error · 예외 · 모르는 답 — 끝내지 못했다
  };
  const recordedIn = (list) => (x) => Boolean(x && list.includes(x.id));
  run('issues', '이슈', () => d.issues((x) => seed(reg.issues.ids, x), { recorded: recordedIn(reg.issues.ids) }), 'issues');
  run('wiki', '위키', () => d.wiki((p) => seed(reg.wiki.ids, p), (id, sp) => reg.wiki.spaces.includes(id) && !touchedByHuman(sp), { recorded: recordedIn(reg.wiki.ids) }), 'pages');
  run('board', '게시판', () => d.board((x) => seed(reg.board.ids, x), { recorded: recordedIn(reg.board.ids) }), 'posts');
  if (errors.length) out.error = errors.join(' · ');
  return out;
}
async function purgeDeps() {
  const [W, B, I] = await Promise.all([import('../../wiki/store.js'), import('../../bulletin/store.js'), import('../../issues/store.js')]);
  return { issues: I.purgeIssuesIfAll, wiki: W.purgeWikiIfAll, board: B.purgeBoardIfAll };
}
/** 시험 전용. */
export function _resetDocsDemoForTest() { _state = null; }
