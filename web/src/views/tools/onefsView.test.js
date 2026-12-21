// 아이실론 OneFS 화면(v3.108.0) — 시안 docs/design/isilon-onefs 의 글자 모양(onefsView.js).
import { describe, it, expect } from 'vitest';
import {
  menuMark, shortLabel, crumbOf, visibleTabs, capacityPair, nodePair, sizeText, mbps, gbps, shortTime, shortDate,
  connTag, collectText, capacityCard, driveStats, nodeTag, nodesCard, nodeRow, eventsCard, clientCounts, throughputCard,
  permsText, permsWire, versionText, advNote, quotaRow, countText, snapshotCards, snapExpiry, searchRows, detailRows, doingText, whereText,
  previewLines, resultTone, timelineSteps, verifyAfter, shareOpenFiles, auditLine, BAR_COLOR,
  mediaText, nodeOverflow, nodeOverflowRow, listMore, menuTag, trimSlash, parentOf, folderState, zoneTab,
} from './onefsView.js';

const TiB = 1024 ** 4;
const GiB = 1024 ** 3;

describe('메뉴 표시 · 경로', () => {
  it('요청 시 > 새 수집 > 표시 없음', () => {
    expect(menuMark({ area: 'file', tabs: [{ key: 'dir', ask: 'path' }] })).toEqual({ label: '요청 시', tone: 'unk' });
    expect(menuMark({ area: null, tabs: [{ key: 'x' }] })).toEqual({ label: '새 수집', tone: 'info' });
    expect(menuMark({ area: 'smb', tabs: [{ key: 'shares' }] })).toBeNull();
  });
  it('괄호 덧말을 뺀 소제목 경로 — 시안 "프로토콜 › Windows 공유"', () => {
    expect(shortLabel('Windows 공유 (SMB)')).toBe('Windows 공유');
    expect(crumbOf('프로토콜', 'Windows 공유 (SMB)')).toBe('프로토콜 › Windows 공유');
    expect(crumbOf('대시보드', '클러스터 개요')).toBe('대시보드 › 클러스터 개요');
  });
  it('숨김 탭은 탭 단추에서 뺀다', () => {
    expect(visibleTabs({ tabs: [{ key: 'a' }, { key: 'b', hidden: true }] }).map((t) => t.key)).toEqual(['a']);
  });
});

describe('크기 · 속도 · 시각', () => {
  it('용량 카드 — 시안 "612.4 / 864.0 TiB"', () => {
    expect(capacityPair(612.4 * TiB, 864 * TiB)).toEqual({ used: '612.4', total: '864.0', unit: 'TiB' });
    expect(capacityPair(null, 864 * TiB)).toEqual({ used: '—', total: '864.0', unit: 'TiB' });
    expect(capacityPair(5, null).total).toBe('—');
  });
  it('노드 HDD — 시안 "75.6 / 108 TiB"(100 이상 정수)', () => {
    expect(nodePair(75.6 * TiB, 108 * TiB)).toBe('75.6 / 108 TiB');
    expect(nodePair(null, 108 * TiB)).toBe('— / 108 TiB');
    expect(nodePair(1, 0)).toBe('—');
  });
  it('크기 하나 · 못 읽음은 —(0 이 아니다)', () => {
    expect(sizeText(212 * GiB)).toBe('212 GiB');
    expect(sizeText(1.8 * TiB)).toBe('1.8 TiB');
    expect(sizeText(null)).toBe('—');
    expect(sizeText('')).toBe('—');
  });
  it('bits/s → Mb/s 정수 · Gb/s 소수 둘', () => {
    expect(mbps(92.4e6)).toBe(92);
    expect(gbps(1.84e9)).toBe('1.84');
    expect(mbps(null)).toBeNull();
  });
  it('시각 — 초 · 밀리초 모두 MM-DD HH:mm', () => {
    const ms = new Date(2026, 11, 13, 14, 40).getTime();
    expect(shortTime(ms)).toBe('12-13 14:40');
    expect(shortTime(ms / 1000)).toBe('12-13 14:40');
    expect(shortDate(ms)).toBe('12-13');
    expect(shortTime(0)).toBe('—');
  });
});

describe('상태 줄', () => {
  it('연결 태그 — 수집 전 · 연결 정상 · 연결 실패', () => {
    expect(connTag({ collected: false }).label).toBe('수집 전');
    expect(connTag({ collected: true, ok: true })).toEqual({ tone: 'ok', label: '연결 정상' });
    expect(connTag({ collected: true, ok: false }).tone).toBe('bad');
  });
  it('연결 태그 — 낡은 스냅샷은 연결 정상이 아니다(스토리지 현황과 같은 isStaleSnap · v3.114.0 반증 8)', () => {
    const now = 1_800_000_000_000;
    const judge = { poller: { intervalMs: 60_000 }, pollMsByAgent: { 'pl-edge': 300_000 }, edgeIntervals: { push: { ms: 60_000 } } };
    // 중앙 수집 — 경계 3 × 60초 = 180초
    expect(connTag({ collected: true, ok: true, collectedAt: now - 170_000 }, { judge, agent: '', now }).label).toBe('연결 정상');
    expect(connTag({ collected: true, ok: true, collectedAt: now - 190_000 }, { judge, agent: '', now })).toEqual({ tone: 'warn', label: '수집 오래됨' });
    // 엣지 수집 — 그 엣지 주기(300초) × 3 + push(60초) = 960초
    expect(connTag({ collected: true, ok: true, collectedAt: now - 900_000 }, { judge, agent: 'pl-edge', now }).label).toBe('연결 정상');
    expect(connTag({ collected: true, ok: true, collectedAt: now - 1_000_000 }, { judge, agent: 'pl-edge', now }).label).toBe('수집 오래됨');
    // 엣지 보고 나이(staleMs)가 더 크면 그것으로
    expect(connTag({ collected: true, ok: true, collectedAt: now - 10_000, staleMs: 2_000_000 }, { judge, agent: 'pl-edge', now }).label).toBe('수집 오래됨');
    // 주기를 모르면 판정하지 않는다(지어내지 않는다) · judge 가 없어도 같다
    expect(connTag({ collected: true, ok: true, collectedAt: now - 9e9 }, { judge: { poller: { intervalMs: null } }, agent: '', now }).label).toBe('연결 정상');
    expect(connTag({ collected: true, ok: true, collectedAt: now - 9e9 }).label).toBe('연결 정상');
    // 수집 시각을 모르면 낡음(스토리지 현황과 같다)
    expect(connTag({ collected: true, ok: true, collectedAt: null }, { judge, agent: '', now }).label).toBe('수집 오래됨');
    // 연결 실패가 낡음보다 먼저
    expect(connTag({ collected: true, ok: false, collectedAt: now - 9e9 }, { judge, agent: '', now }).label).toBe('연결 실패');
  });
  it('수집 경로 — 엣지 · 중앙 · 데모를 구분한다', () => {
    expect(collectText({ agent: 'pl-edge' })).toBe('법인 엣지 → 로컬 클러스터');
    expect(collectText({ agent: '' })).toMatch(/^중앙/);
    expect(collectText({ demo: true, agent: 'x' })).toMatch(/^데모/);
  });
});

describe('대시보드 카드', () => {
  const summary = {
    collected: true, ok: true,
    capacity: { totalBytes: 864 * TiB, usedBytes: 612.4 * TiB, pct: 70.9 },
    media: { hdd: { usedBytes: 598.1 * TiB }, ssd: { usedBytes: 14.3 * TiB } },
    nodes: { count: 3, list: [
      { id: 1, state: 'ok', hdd: { usedBytes: 75.6 * TiB, totalBytes: 108 * TiB, pct: 70 }, ssd: { totalBytes: 1.8 * TiB }, inBps: 92e6, outBps: 141e6, cpuPct: 18 },
      { id: 2, state: 'ok', hdd: { usedBytes: 77.8 * TiB, totalBytes: 108 * TiB, pct: 72 }, ssd: null, inBps: 88e6, outBps: 150e6, cpuPct: 21.4 },
      { id: 3, state: 'unknown', hdd: null, ssd: null, inBps: null, outBps: null, cpuPct: null },
    ] },
  };
  it('용량 — 시안 글자 · 막대 색은 스토리지 현황과 같은 판정', () => {
    const c = capacityCard(summary);
    expect(c.big).toBe('612.4');
    expect(c.total).toBe('864.0');
    expect(c.foot).toBe('71% 사용 · HDD 598.1 · SSD 14.3 TiB');
    expect(c.color).toBe(BAR_COLOR.ok);   // 80 미만 — 스토리지 현황 PCT_WARN(80)
    expect(capacityCard({ ...summary, capacity: { ...summary.capacity, pct: 85 } }).color).toBe(BAR_COLOR.warn);
    expect(capacityCard({ ...summary, capacity: { ...summary.capacity, pct: 95 } }).color).toBe(BAR_COLOR.bad);
  });
  it('매체 줄 — 단위는 전체 용량 기준 · 마지막 숫자 뒤에만 · 못 읽은 값은 — 에 단위 없음(v3.114.0 반증 11)', () => {
    const PiB = 1024 * TiB;
    expect(mediaText([{ label: 'HDD', v: 598.1 * TiB }, { label: 'SSD', v: 14.3 * TiB }], 864 * TiB)).toBe('HDD 598.1 · SSD 14.3 TiB');
    // 전체가 PiB 면 매체도 PiB(사용량이 TiB 여도 섞지 않는다) · 두 자리
    expect(mediaText([{ label: 'HDD', v: 900 * TiB }, { label: 'SSD', v: 20 * TiB }], 1.5 * PiB)).toBe('HDD 0.88 · SSD 0.02 PiB');
    // 마지막이 못 읽음이면 단위는 앞 숫자 뒤에 · '—' 뒤에는 없다
    expect(mediaText([{ label: 'HDD', v: 598.1 * TiB }, { label: 'SSD', v: null }], 864 * TiB)).toBe('HDD 598.1 TiB · SSD —');
    expect(mediaText([{ label: 'HDD', v: null }, { label: 'SSD', v: '' }], 864 * TiB)).toBe('HDD — · SSD —');
    expect(capacityCard({ ...summary, media: { hdd: { usedBytes: 598.1 * TiB }, ssd: null } }).foot).toBe('71% 사용 · HDD 598.1 TiB · SSD —');
  });
  it('용량을 못 읽으면 —(0% 가 아니다)', () => {
    const c = capacityCard({ collected: true, capacity: { totalBytes: null, usedBytes: null, pct: null }, media: null });
    expect(c.big).toBe('—');
    expect(c.foot).toBe('— 사용');
  });
  it('드라이브 — 빈 베이는 세지 않고 교체 필요는 노드별로', () => {
    const d = driveStats({ nodes: [{ lnn: 1, drives: [{ ui_state: 'HEALTHY' }, { ui_state: 'EMPTY' }] }, { lnn: 3, drives: [{ ui_state: 'REPLACE' }, { ui_state: 'SMARTFAIL' }, { ui_state: 'HEALTHY' }] }] });
    expect(d.total).toBe(4);
    expect(d.bad).toBe(2);
    expect(d.byNode.get('3')).toBe(2);
    expect(driveStats(null)).toBeNull();
  });
  it('노드 태그 — 드라이브 교체가 먼저(시안 "주의 — 드라이브 1")', () => {
    const d = { byNode: new Map([['3', 1]]) };
    expect(nodeTag({ id: 3, state: 'ok' }, d)).toEqual({ tone: 'warn', label: '주의 — 드라이브 1' });
    expect(nodeTag({ id: 4, state: 'bad', health: 'attn' }, d).label).toBe('이상 — attn');
    expect(nodeTag({ id: 5, state: 'unknown' }, d).label).toBe('못 읽음');
    expect(nodeTag({ id: 1, state: 'ok' }, d).label).toBe('정상');
    // 드라이브 때문에 attn 인 노드는 주의, 노드가 내려갔으면 드라이브 문제가 있어도 이상(심각도를 낮추지 않는다)
    expect(nodeTag({ id: 3, state: 'bad', health: 'attn' }, d)).toEqual({ tone: 'warn', label: '주의 — 드라이브 1' });
    expect(nodeTag({ id: 3, state: 'bad', health: 'degraded' }, d).tone).toBe('warn');
    expect(nodeTag({ id: 3, state: 'bad', health: 'degraded-offline' }, d).tone).toBe('bad');
    expect(nodeTag({ id: 3, state: 'bad', health: 'down' }, d)).toEqual({ tone: 'bad', label: '이상 — down · 드라이브 1' });
    expect(nodeTag({ id: 3, state: 'bad', health: '' }, d)).toEqual({ tone: 'bad', label: '이상 · 드라이브 1' });
  });
  it('노드 카드 — 정상은 늘 · 나머지는 있을 때만', () => {
    const c = nodesCard(summary, { total: 288, bad: 1, byNode: new Map([['2', 1]]) });
    expect(c.big).toBe('3');
    expect(c.tags.map((t) => t.label)).toEqual(['정상 1', '주의 1', '못 읽음 1']);
    expect(c.foot).toBe('드라이브 288 중 교체 필요 1');
    expect(nodesCard(summary, null).foot).toMatch(/읽지 못함/);
  });
  it('64대 넘는 클러스터 — 표 밖 노드의 이상 · 못 읽음을 카드와 묶음 줄에 센다(v3.114.0 반증 3)', () => {
    const list = Array.from({ length: 64 }, (_, i) => ({ id: i + 1, state: 'ok' }));
    list[5] = { id: 6, state: 'bad', health: 'down' };
    const s = { collected: true, ok: true, nodes: { count: 70, unhealthy: 3, unknown: 1, list } };
    expect(nodeOverflow(s)).toEqual({ rest: 6, bad: 2, unk: 1, ok: 3 });
    const row = nodeOverflowRow(s);
    expect(row.id).toBe('나머지 6대');
    expect(row.tag).toEqual({ tone: 'bad', label: '정상 3 · 이상 2 · 못 읽음 1' });
    expect(nodeOverflowRow({ nodes: { count: 66, unhealthy: 2, unknown: 1, list } }).tag).toEqual({ tone: 'bad', label: '이상 1 · 못 읽음 1' });
    expect(nodeOverflowRow({ nodes: { count: 67, unhealthy: 1, unknown: 1, list } }).tag).toEqual({ tone: 'unk', label: '정상 2 · 못 읽음 1' });
    expect(row.note).toBe('수집 값은 앞 64대까지만 실립니다 — 이 6대는 줄마다 보지 못합니다');
    const c = nodesCard(s, null);
    expect(c.big).toBe('70');
    expect(c.tags.map((t) => t.label)).toEqual(['정상 66', '이상 3', '못 읽음 1']);
    // 전체 이상 · 못 읽음 수를 모르면 나머지를 정상으로 단정하지 않는다
    const u = { ...s, nodes: { count: 70, unhealthy: null, unknown: null, list } };
    expect(nodeOverflow(u)).toEqual({ rest: 6, bad: 0, unk: 6, ok: 0 });
    expect(nodeOverflowRow(u).tag).toEqual({ tone: 'unk', label: '못 읽음 6' });
    // 표 밖이 다 정상이면 정상
    expect(nodeOverflowRow({ nodes: { count: 66, unhealthy: 1, unknown: 0, list } }).tag).toEqual({ tone: 'ok', label: '정상 2' });
    // 표에 다 실렸으면 묶음 줄 없음
    expect(nodeOverflow(summary)).toBeNull();
    expect(nodeOverflowRow(summary)).toBeNull();
  });
  it('노드 표 한 줄 — 시안 글자', () => {
    const r = nodeRow(summary.nodes.list[0], null);
    expect(r.hdd).toBe('75.6 / 108 TiB');
    expect(r.ssd).toBe('1.8 TiB');
    expect(r.io).toBe('92 / 141 Mb/s');
    expect(r.cpu).toBe('18%');
    expect(r.barColor).toBe(BAR_COLOR.ok);
    const u = nodeRow(summary.nodes.list[2], null);
    expect([u.hdd, u.ssd, u.io, u.cpu, u.barPct]).toEqual(['—', '—', '—', '—', null]);
  });
  it('미해결 이벤트 — 위급 · 경고 · 가장 최근', () => {
    const t = new Date(2026, 11, 13, 11, 2).getTime() / 1000;
    const c = eventsCard({ eventgroups: [{ severity: 'critical', time_noticed: t - 100 }, { severity: 'warning', time_noticed: t }, { severity: 'warning', time_noticed: t - 50 }, { severity: 'warning', time_noticed: t - 9, resolved: true }] });
    expect(c.big).toBe('3');
    expect(c.tags.map((x) => x.label)).toEqual(['위급 1', '경고 2']);
    expect(c.foot).toBe('가장 최근 12-13 11:02');
  });
  it('잘린 목록을 전체처럼 세지 않는다 — resume · total · 포탈이 자름(v3.114.0 반증 7)', () => {
    expect(listMore({ data: { eventgroups: [], resume: 'abc' } }, 500)).toEqual({ more: true, total: null });
    expect(listMore({ data: { total: 1200 } }, 1000)).toEqual({ more: true, total: 1200 });
    expect(listMore({ data: { total: 3 } }, 3)).toEqual({ more: false, total: null });
    expect(listMore({ data: { resume: '' } }, 3)).toEqual({ more: false, total: null });
    expect(listMore({ data: {}, truncated: true }, 3).more).toBe(true);
    expect(listMore(null, 0)).toEqual({ more: false, total: null });
    const t = new Date(2026, 11, 13, 11, 2).getTime() / 1000;
    const data = { eventgroups: [{ severity: 'critical', time_noticed: t }, { severity: 'warning', time_noticed: t }] };
    const c = eventsCard(data, null, { more: true, total: 812 });
    expect(c.big).toBe('812');
    expect(c.foot).toBe('전체 812개 중 앞 2개만 읽음 — 태그는 읽은 것만 셈');
    expect(eventsCard(data, null, { more: true, total: null }).big).toBe('2+');
    expect(eventsCard(data, null, { more: true, total: null }).foot).toBe('앞 2개만 읽음 — 더 있음 — 태그는 읽은 것만 셈');
  });
  it('이벤트를 못 읽으면 스냅샷 수로 · 그것도 없으면 —', () => {
    expect(eventsCard(null, { alerts: { unresolved: 4 } }).big).toBe('4');
    expect(eventsCard(null, { alerts: { unresolved: null } }).big).toBe('—');
  });
  it('연결 수 · 처리량 — 노드 합', () => {
    const cl = clientCounts({ stats: [{ key: 'node.clientstats.connected.smb', value: 400 }, { key: 'node.clientstats.connected.smb', value: 12 }, { key: 'node.clientstats.connected.nfs', value: 96 }, { key: 'node.clientstats.connected.nfs', value: null }] });
    expect(cl).toEqual({ smb: 412, nfs: 96, partial: true });   // nfs 한 줄을 못 읽음 — 일부 노드 값
    const t = throughputCard(summary, cl);
    expect(t.big).toBe('0.47');
    expect(t.io).toBe('In 0.18 · Out 0.29 Gb/s');
    expect(t.conn).toBe('연결 SMB 412 · NFS 96 (일부 노드 값만)');
    expect(t.partial).toBe('노드 3대 중 2대의 합');   // 3번 노드는 못 읽음 — 클러스터 전체로 보이지 않는다(v3.114.0 반증 10)
    expect(throughputCard({ nodes: { list: [] } }, null).big).toBe('—');
    const full = clientCounts({ stats: [{ key: 'node.clientstats.connected.smb', value: 4 }, { key: 'node.clientstats.connected.nfs', value: 0 }] });
    expect(full).toEqual({ smb: 4, nfs: 0, partial: false });
    expect(throughputCard(summary, full).conn).toBe('연결 SMB 4 · NFS 0');
    const all = { nodes: { count: 2, list: [summary.nodes.list[0], summary.nodes.list[1]] } };
    expect(throughputCard(all, full).partial).toBe('');
    // 표 밖 노드가 있으면 전부 읽힌 듯 보이지 않는다
    expect(throughputCard({ nodes: { count: 70, list: all.nodes.list } }, full).partial).toBe('노드 70대 중 2대의 합');
    // In 만 있고 Out 이 전부 못 읽음이면 합을 내지 않는다
    expect(throughputCard({ nodes: { list: [{ inBps: 1e9, outBps: null }] } }, null).big).toBe('—');
  });
});

describe('표 문구', () => {
  it('SMB 권한 — 시안 "DOM\\design-rw 전체 · Everyone 읽기"', () => {
    const p = [{ permission: 'full', permission_type: 'allow', trustee: { name: 'DOM\\design-rw' } }, { permission: 'read', permission_type: 'allow', trustee: { name: 'Everyone' } }];
    expect(permsText(p)).toBe('DOM\\design-rw 전체 · Everyone 읽기');
    expect(permsWire(p)).toBe('DOM\\design-rw full · Everyone read');
    expect(permsText([{ permission: 'change', permission_type: 'deny', trustee: { name: 'x' } }])).toBe('x 변경(거부)');
    expect(permsText([])).toBe('—');
    // 시안 ① home 공유 — 'Creator Owner' 는 '본인'(대소문자 무관), 다른 잘 알려진 이름은 그대로
    expect(permsText([{ permission: 'full', permission_type: 'allow', trustee: { name: 'Creator Owner', type: 'wellknown' } }])).toBe('본인 전체');
    expect(permsText([{ permission: 'read', trustee: { name: 'CREATOR OWNER' } }])).toBe('본인 읽기');
    expect(permsText([{ permission: 'read', trustee: { name: 'Everyone' } }])).toBe('Everyone 읽기');
  });
  it('쿼터 — 권고 초과 · 하드 한도 도달 · 정상 · 집계', () => {
    const adv = quotaRow({ type: 'directory', path: '/ifs/data/design', usage: { fslogical: 46 * TiB }, thresholds: { hard: 50 * TiB, advisory: 45 * TiB, advisory_exceeded: true } });
    expect([adv.type, adv.tag.label, adv.pct, adv.hard, adv.barColor]).toEqual(['디렉터리', '권고 초과', 92, '50 TiB', BAR_COLOR.warn]);
    const hard = quotaRow({ type: 'directory', path: '/q', usage: { fslogical: 10 * TiB }, thresholds: { hard: 10 * TiB, hard_exceeded: true } });
    expect([hard.tag.label, hard.pct, hard.barColor]).toEqual(['하드 한도 도달', 100, BAR_COLOR.bad]);
    const user = quotaRow({ type: 'user', path: '/ifs/home', persona: { name: 'DOM\\kim.j' }, usage: { fslogical: 182 * GiB }, thresholds: { hard: 500 * GiB } });
    expect([user.type, user.path, user.tag.label, user.pct, user.used, user.hard]).toEqual(['사용자', '/ifs/home · DOM\\kim.j', '정상', 36, '182 GiB', '500 GiB']);
    expect(quotaRow({ usage: { fslogical: 10 * TiB }, thresholds: { hard: 10 * TiB } }).used).toBe('10.0 TiB');   // 시안: 사용량 '10.0 TiB' · 한도 '10 TiB'
    const agg = quotaRow({ type: 'directory', path: '/s', usage: { fslogical: 0.8 * TiB }, thresholds: {} });
    expect([agg.tag.label, agg.hard, agg.hardNote, agg.pct]).toEqual(['집계', null, '한도 없음(집계만)', null]);
  });
  it('사용량을 못 읽은 쿼터는 사용률도 —', () => {
    const q = quotaRow({ type: 'directory', path: '/x', usage: {}, thresholds: { hard: TiB } });
    expect([q.used, q.pct]).toEqual(['—', null]);
  });
  it('개수 문구 — 공유 N개 · 쿼터 N개 중 한도 초과 M · 스냅샷은 없음', () => {
    expect(countText('smb', { key: 'shares', label: '공유', list: 'shares' }, [{}, {}, {}, {}])).toBe('공유 4개');
    const qs = [{ thresholds: { advisory_exceeded: true } }, { thresholds: { hard_exceeded: true } }, { thresholds: {} }];
    expect(countText('quotas', { key: 'quotas', label: '쿼터와 사용량', list: 'quotas' }, qs)).toBe('쿼터 3개 중 한도 초과 2');
    expect(countText('snapshots', { key: 'snapshots', label: '스냅샷', list: 'snapshots' }, [{}])).toBe('');
    expect(countText('smb', { key: 'global', label: '전역 설정', list: null }, null)).toBe('');
    // 잘렸으면 밝힌다(v3.114.0 반증 7)
    expect(countText('smb', { key: 'shares', label: '공유', list: 'shares' }, [{}, {}], { more: true, total: 1500 })).toBe('공유 전체 1,500개 중 앞 2개만 읽음');
    expect(countText('quotas', { key: 'quotas', label: '쿼터와 사용량', list: 'quotas' }, qs, { more: true, total: null })).toBe('쿼터 앞 3개만 읽음 — 더 있음 · 읽은 것 중 한도 초과 2');
  });
  it('스냅샷 카드 — 예약 · 수동 · 용량 비율 · 7일 안 만료 · 만료 없음', () => {
    const now = 1_800_000_000;
    const rows = [
      { schedule: 'daily_a', size: TiB, expires: now + 86400 },
      { schedule: 'daily_a', size: TiB, expires: now + 30 * 86400 },
      { schedule: 'hourly_b', size: TiB, expires: now + 3600 },
      { schedule: '', size: TiB, expires: null },
    ];
    const c = snapshotCards(rows, 100 * TiB, now);
    expect(c[0]).toMatchObject({ big: '4', foot: '예약 2개가 만든 것 3 · 수동 1' });
    expect(c[1]).toMatchObject({ big: '4.0', unit: 'TiB', foot: '클러스터 용량의 4.0%' });
    expect(c[2]).toMatchObject({ big: '2', foot: '만료 없는 스냅샷 1' });
    expect(snapshotCards(rows.map((r) => ({ ...r, size: null })), 100 * TiB, now)[1].big).toBe('—');
    const m = snapshotCards(rows, 100 * TiB, now, { more: true, total: 2000 });
    expect(m[0].big).toBe('2,000');
    expect(m[0].foot).toBe('예약 2개가 만든 것 3 · 수동 1 (전체 2,000개 중 앞 4개만 읽음)');
    expect(m[1].foot).toBe('클러스터 용량의 4.0% · 읽은 것만 더함');
    expect(m[2].foot).toBe('만료 없는 스냅샷 1 · 읽은 것만 셈');
    expect(snapshotCards(rows, 100 * TiB, now, { more: true, total: null })[0].big).toBe('4+');
  });
  it('만료 칸 — 만료 없음은 태그', () => {
    expect(snapExpiry({ expires: null }).tag.label).toBe('만료 없음');
    expect(snapExpiry({ expires: new Date(2026, 11, 27, 1).getTime() / 1000 }).text).toBe('12-27');
  });
  it('검색 — 이름 · 경로 · 설명(대소문자 무시)', () => {
    const rows = [{ name: 'design', path: '/ifs/data/design' }, { name: 'home', path: '/ifs/home/%U', description: '개인 폴더' }, { id: 3, paths: ['/ifs/data/vmware'] }];
    expect(searchRows(rows, 'DESIGN').length).toBe(1);
    expect(searchRows(rows, '개인').map((r) => r.name)).toEqual(['home']);
    expect(searchRows(rows, 'vmware').length).toBe(1);
    expect(searchRows(rows, '  ').length).toBe(3);
  });
  it('상세 줄 — 한 단계 펼치고 @ 칸은 뺀다', () => {
    expect(detailRows({ '@lnn': 1, name: 'a', usage: { fslogical: 5 }, list: [1] }).map((r) => r.k)).toEqual(['name', 'usage.fslogical', 'list']);
  });
});

describe('변경 흐름(시안 ②)', () => {
  const dev = { name: 'PL-ISILON-01', datacenter: '폴란드 법인', agent: 'pl-edge' };
  it('하는 일 — 시안 "SMB 공유 ‘proj-apollo’ 를 새로 만든다"', () => {
    const a = { kind: 'create', label: '공유 만들기' };
    const smb = { label: 'Windows 공유 (SMB)' };
    const p = { name: 'proj-apollo', create_path: true };
    // 사용자 결정 2026-12-20 '폴더를 읽어 정확히' — 부모 폴더를 읽어 있음 · 없음 · 모름을 그대로
    expect(doingText(a, smb, { params: p, folder: 'absent' })).toBe('SMB 공유 ‘proj-apollo’ 를 새로 만든다 · 폴더 1개 생성');
    expect(doingText(a, smb, { params: p, folder: 'present' })).toBe('SMB 공유 ‘proj-apollo’ 를 새로 만든다 · 폴더는 이미 있음(새로 만들지 않음)');
    expect(doingText(a, smb, { params: p, folder: 'unknown' })).toBe('SMB 공유 ‘proj-apollo’ 를 새로 만든다 · 폴더가 있는지 확인하지 못함(없으면 만듦)');
    expect(doingText(a, smb, { params: p })).toMatch(/확인하지 못함/);   // 확인 전 · 결과 없음은 모름(있다 · 없다 단정 금지)
    expect(doingText(a, smb, { params: p, folder: 'loading' })).toMatch(/확인하는 중/);
    expect(doingText(a, smb, { params: p, folder: 'file' })).toMatch(/같은 이름의 파일/);
    expect(doingText(a, smb, { params: { name: 'x', create_path: false }, folder: 'absent' })).toBe('SMB 공유 ‘x’ 를 새로 만든다');
    expect(doingText({ kind: 'delete', label: '삭제' }, { label: 'Windows 공유 (SMB)' }, { row: { name: 'design' }, idKey: 'name', tabLabel: '공유' })).toBe('SMB 공유 ‘design’ 를 지운다');
    expect(doingText({ kind: 'edit', label: '수정' }, { label: 'SmartQuotas' }, { row: { id: 'q1' }, changes: { a: 1 }, tabLabel: '쿼터와 사용량' })).toBe('쿼터와 사용량 ‘q1’ 의 칸 1개를 바꾼다');
    expect(doingText({ kind: 'settings', label: '설정 수정' }, { label: 'SnapshotIQ' }, { changes: { a: 1, b: 2 } })).toBe('SnapshotIQ 설정 칸 2개를 바꾼다');
    expect(doingText({ kind: 'create', label: '작업 시작' }, { label: '작업 운영 (Job Engine)' }, { params: {} })).toBe('Job Engine 작업 시작');
  });
  it('메뉴 표식 · 끝 / 떼기(선형) · 부모 폴더', () => {
    expect(menuTag({ label: 'Windows 공유 (SMB)' })).toBe('SMB ');
    expect(menuTag({ label: '작업 운영 (Job Engine)' })).toBe('Job Engine ');
    expect(menuTag({ label: '파일 탐색 (경로 지정)' })).toBe('');   // 한글 괄호는 표식이 아니다
    expect(menuTag({ label: 'SmartQuotas' })).toBe('');
    expect(menuTag(null)).toBe('');
    expect(trimSlash('/ifs/a///')).toBe('/ifs/a');
    expect(trimSlash('/')).toBe('/');
    expect(trimSlash('///')).toBe('/');
    expect(trimSlash(null)).toBe('');
    // 선형 — '/' 가 아주 많아도 끝난다(정규식 '/\/+$/' 금지 규칙 — 제곱이면 이 입력에서 시험 시한을 넘긴다 · 절대 시간은 재지 않는다)
    const big = `/ifs/${'/'.repeat(200_000)}x${'/'.repeat(200_000)}`;
    expect(trimSlash(big).endsWith('x')).toBe(true);
    expect(parentOf('/ifs/data/projects/apollo/')).toEqual({ parent: '/ifs/data/projects', name: 'apollo' });
    expect(parentOf(' /ifs/a ')).toEqual({ parent: '/ifs', name: 'a' });
    expect(parentOf('/data/x')).toBeNull();
    expect(parentOf('/ifs/a/..')).toBeNull();
    expect(parentOf('/ifs/')).toBeNull();
    expect(parentOf(`/ifs/${'a'.repeat(1100)}`)).toBeNull();
  });
  it('폴더 상태 — 부모 폴더 읽기 결과로 있음 · 없음 · 파일 · 모름', () => {
    const ok = (children, extra = {}) => ({ ok: true, value: { data: { children, ...extra } } });
    expect(folderState(ok([{ name: 'apollo', type: 'container' }]), 'apollo')).toBe('present');
    expect(folderState(ok([{ name: 'apollo', type: 'object' }]), 'apollo')).toBe('file');
    expect(folderState(ok([{ name: 'other', type: 'container' }]), 'apollo')).toBe('absent');
    expect(folderState(ok([]), 'apollo')).toBe('absent');
    // 목록이 잘렸으면 없다고 단정하지 않는다
    expect(folderState(ok([{ name: 'other' }], { resume: 'r1' }), 'apollo')).toBe('unknown');
    // 읽기 실패(부모 없음 404 포함) · 모양이 다르면 모름
    expect(folderState({ ok: false, code: 'http-404' }, 'apollo')).toBe('unknown');
    expect(folderState(ok(null), 'apollo')).toBe('unknown');
    expect(folderState(null, 'apollo')).toBe('unknown');
    // 이름은 정확히 같아야(대소문자 · 앞부분 일치 아님)
    expect(folderState(ok([{ name: 'Apollo', type: 'container' }, { name: 'apollo2', type: 'container' }]), 'apollo')).toBe('absent');
  });
  it('존 칸 — 쿼터 탭은 존을 싣지 않는다(시안 SmartQuotas 제목 줄에 존 칸 없음 · v3.114.0 반증 5)', () => {
    expect(zoneTab({ key: 'smb' }, { key: 'shares', zone: true })).toBe(true);
    expect(zoneTab({ key: 'quotas' }, { key: 'quotas', zone: true })).toBe(false);
    expect(zoneTab({ key: 'quotas' }, { key: 'reports', zone: true })).toBe(true);
    expect(zoneTab({ key: 'smb' }, { key: 'global' })).toBe(false);
    expect(zoneTab({ key: 'smb' }, null)).toBe(false);
  });
  it('실행 위치 — 엣지 · 중앙 · 데모', () => {
    expect(whereText(dev)).toBe('폴란드 법인 엣지 → 로컬 클러스터 (중앙은 작업만 보냄)');
    expect(whereText({ ...dev, agent: '' })).toMatch(/^중앙 → 클러스터/);
    expect(whereText({ ...dev, demo: true })).toMatch(/^데모/);
  });
  it('요청 상자 — 메서드 · 경로 · 본문 줄 · 권한 한 줄', () => {
    const lines = previewLines({ ok: true, method: 'POST', path: '/platform/7/protocols/smb/shares?zone=System', body: { name: 'proj-apollo', create_path: true, permissions: [{ permission: 'full', permission_type: 'allow', trustee: { name: 'Everyone' } }] } });
    expect(lines).toEqual(['POST /platform/7/protocols/smb/shares?zone=System', 'name: proj-apollo', 'create_path: true', 'permissions: Everyone full']);
    expect(previewLines({ ok: false })).toEqual([]);
  });
  it('결과 태그 — 거부 · 결과 모름 · 잠김', () => {
    expect(resultTone({ ok: true }).label).toBe('성공');
    expect(resultTone({ ok: false, code: 'http-409' }).label).toBe('거부');
    expect(resultTone({ ok: false, code: 'unknown' }).label).toBe('결과 모름');
    expect(resultTone({ ok: false, code: 'no-write-account' }).label).toBe('잠김');
    expect(resultTone({ ok: false, code: 'error' }).label).toBe('실패');
  });
  it('진행 줄 — 엣지 경로는 세 줄 · 결과 전에는 기다림', () => {
    const wait = timelineSteps({ dev, kind: 'create', sentAt: Date.now(), r: null });
    expect(wait.map((s) => s.tone)).toEqual(['done', 'wait', 'wait']);
    expect(wait[0].sub).toBe('중앙이 작업 1건을 폴란드 법인 엣지 앞으로 올림');
    const t0 = new Date(2026, 11, 13, 14, 41, 2).getTime();
    const done = timelineSteps({ dev, kind: 'create', sentAt: t0, r: { ok: true, timeline: { queuedAt: t0, pickedAt: t0 + 7000, doneAt: t0 + 8000, via: 'edge' } }, verify: { ok: true, text: '확인함' } });
    expect(done.map((s) => s.title)).toEqual(['작업 접수', '엣지가 받아 실행', '클러스터 응답 — 만들어짐']);
    expect(done.map((s) => s.time)).toEqual(['14:41:02', '14:41:09', '14:41:10']);
    expect(done[2].sub).toBe('확인함');
  });
  it('진행 줄 — 중앙 · 데모는 엣지 줄이 없고, 결과 모름은 다시 보내지 않는다고 적는다', () => {
    const c = timelineSteps({ dev: { ...dev, agent: '' }, kind: 'delete', sentAt: 1, r: { ok: false, code: 'unknown', reason: '시한 초과', timeline: { via: 'central' } } });
    expect(c.length).toBe(2);
    expect(c[1].title).toBe('클러스터 응답 — 결과 모름');
    expect(c[1].tone).toBe('warn');
    expect(c[1].sub).toMatch(/다시 보내지 않음/);
    expect(c[1].sub).not.toMatch(/시한 초과/);   // 사유는 결과 줄에서 한 번만
  });
  it('진행 줄 — 거부는 사유를 되풀이하지 않는다(결과 줄 태그 + 문구가 한 번 보인다 · v3.108.0 화면 대조)', () => {
    const r = { ok: false, code: 'http-409', reason: '같은 이름의 공유가 이미 있음', timeline: { via: 'demo', queuedAt: 1, doneAt: 2 } };
    const s3 = timelineSteps({ dev, kind: 'create', sentAt: 1, r });
    expect(s3[s3.length - 1].title).toBe('클러스터 응답 — 거부');
    expect(s3[s3.length - 1].tone).toBe('bad');
    expect(s3.map((x) => x.sub).join(' ')).not.toContain('같은 이름의 공유가 이미 있음');
  });
  it('진행 줄 — 포탈이 보내기 전에 거절한 요청은 보냄으로 그리지 않는다(v3.114.0 반증 4)', () => {
    for (const code of ['busy', 'no-write-account', 'scope', 'disabled', 'bad-input', 'not-found']) {
      const s = timelineSteps({ dev, kind: 'create', sentAt: 1, r: { ok: false, code, reason: 'x' } });
      expect(s.map((x) => x.title)).toEqual(['보내지 않음']);
      expect(s[0].tone).toBe('bad');
      expect(s[0].sub).toMatch(/클러스터는 바뀌지 않았습니다/);
    }
    // 포탈의 답 자체를 못 받은 경우(진행 기록 없음 — 연결 끊김 · 앞단 5xx): 접수 · 보냄을 단정하지 않는 노란 한 줄(사용자 결정 2026-12-21 · 반증 3차 R2)
    for (const d of [dev, { ...dev, agent: 'pl-edge' }, { ...dev, demo: true }]) {
      const u = timelineSteps({ dev: d, kind: 'create', sentAt: 1, r: { ok: false, code: 'unknown', unknown: true, reason: '응답 없음' } });
      expect(u).toEqual([{ title: '포탈에 요청 보냄 — 응답 없음', time: u[0].time, tone: 'warn', sub: '포탈이 클러스터에 보냈는지 알 수 없습니다' }]);
    }
    // 시안의 '결과 모름' — 접수는 확실(진행 기록 있음)하고 엣지가 시한 안에 답하지 않음: 접수 줄부터 시안 그대로
    const t = timelineSteps({ dev: { ...dev, agent: 'pl-edge', datacenter: '폴란드 법인' }, kind: 'create', sentAt: 1, r: { ok: false, code: 'unknown', reason: '시한', timeline: { via: 'edge', queuedAt: 1, pickedAt: 3, doneAt: null } } });
    expect(t[0]).toMatchObject({ title: '작업 접수', tone: 'done', sub: '중앙이 작업 1건을 폴란드 법인 엣지 앞으로 올림' });
    expect(t[t.length - 1]).toMatchObject({ title: '클러스터 응답 — 결과 모름', tone: 'warn' });
  });
  it('② 확인 단계 — 8진수 칸은 보낼 정수 뒤에 8진수를 함께(사용자 결정 \'병기\') · 범위 밖 · 글자 · 다른 칸은 그대로', () => {
    const pv = { ok: true, method: 'PUT', path: '/platform/1/protocols/smb/shares/design?zone=System', body: { directory_create_mask: 493, file_create_mode: 0, x: 448, directory_create_mode: 4096, file_create_mask: '0644' } };
    expect(previewLines(pv, { octal: new Set(['directory_create_mask', 'file_create_mode', 'directory_create_mode', 'file_create_mask']) })).toEqual([
      'PUT /platform/1/protocols/smb/shares/design?zone=System',
      'directory_create_mask: 493 (8진수 0755)', 'file_create_mode: 0 (8진수 0000)', 'x: 448', 'directory_create_mode: 4096', 'file_create_mask: 0644',
    ]);
    expect(previewLines(pv)[1]).toBe('directory_create_mask: 493');
    expect(previewLines(pv, { octal: ['x'] })[3]).toBe('x: 448 (8진수 0700)');
  });
  it('진행 줄 — 엣지가 보내지 않음(옛 판 · 판 불일치) · 가져갔는지에 따라 문구가 다르다', () => {
    const notPicked = timelineSteps({ dev, kind: 'create', sentAt: 1, r: { ok: false, code: 'not-sent', reason: '옛 판', timeline: { via: 'edge', queuedAt: 1, doneAt: 9 } } });
    expect(notPicked[1]).toMatchObject({ tone: 'bad', sub: '엣지가 가져가지 않음 — 장비에 보내지 않음' });
    expect(notPicked[2]).toMatchObject({ title: '클러스터 응답 — 보내지 않음', tone: 'wait' });
    const picked = timelineSteps({ dev, kind: 'create', sentAt: 1, r: { ok: false, code: 'not-sent', reason: '판 다름', timeline: { via: 'edge', queuedAt: 1, pickedAt: 5, doneAt: 9 } } });
    expect(picked[1].sub).toBe('엣지가 받았지만 장비에 보내지 않음');
  });
  it('성공 뒤 확인 — 만들기는 보여야, 삭제는 없어져야', () => {
    const rows = [{ name: 'design' }, { name: 'proj-apollo' }];
    expect(verifyAfter({ kind: 'create', name: 'proj-apollo', idKey: 'name', rows, listLabel: '공유 목록' }).ok).toBe(true);
    expect(verifyAfter({ kind: 'create', name: 'x', idKey: 'name', rows }).ok).toBe(false);
    expect(verifyAfter({ kind: 'delete', name: 'design', idKey: 'name', rows }).ok).toBe(false);
    expect(verifyAfter({ kind: 'delete', name: 'gone', idKey: 'name', rows }).text).toMatch(/없어졌는지 확인함/);
    expect(verifyAfter({ kind: 'edit', name: 'design', rows }).ok).toBeNull();
    // 경로 끝 '/' 차이로 거짓 경고를 내지 않는다(v3.114.0 반증 13)
    const qrows = [{ id: 'q1', path: '/ifs/data/apollo' }];
    expect(verifyAfter({ kind: 'create', name: '/ifs/data/apollo/', idKey: 'id', rows: qrows }).ok).toBe(true);
    expect(verifyAfter({ kind: 'create', name: '/ifs/data/apollo', idKey: 'id', rows: [{ id: 'q1', path: '/ifs/data/apollo/' }] }).ok).toBe(true);
    expect(verifyAfter({ kind: 'delete', name: '/ifs/data/apollo/', idKey: 'id', rows: qrows }).ok).toBe(false);
  });
  it('삭제 확인 — 공유 경로 아래 열린 파일(윈도 경로 표기)', () => {
    const of = [{ file: 'C:\\ifs\\data\\design\\a.dwg', user: 'DOM\\kim.j' }, { file: 'C:\\ifs\\data\\design-old\\b', user: 'x' }, { file: 'C:\\ifs\\data\\design\\c', user: 'DOM\\kim.j' }];
    expect(shareOpenFiles('/ifs/data/design', of)).toEqual({ files: 2, users: ['DOM\\kim.j'] });
    expect(shareOpenFiles('/ifs/home/%U', of)).toBeNull();   // 사용자별 경로는 판정하지 않는다
    expect(shareOpenFiles('/ifs/data/design', null)).toBeNull();
    expect(shareOpenFiles('/ifs/data/design/', of)).toEqual({ files: 2, users: ['DOM\\kim.j'] });   // 끝 '/' 가 있어도 같다
  });
  it('감사 줄 — 시안 ③ 모양', () => {
    const at = new Date(2026, 11, 13, 14, 41).getTime();
    // 시안 ③ 'SMB 공유 만들기 proj-apollo' — 메뉴 표식을 앞에(v3.114.0 반증 — 시안과 다른 곳)
    expect(auditLine({ at, user: 'admin.kim', device: 'PL-ISILON-01', label: '공유 만들기', result: '성공' }, 'proj-apollo', { label: 'Windows 공유 (SMB)' }))
      .toBe('감사 로그 · 12-13 14:41 · admin.kim · 아이실론 OneFS 변경 · PL-ISILON-01 · SMB 공유 만들기 proj-apollo · 성공');
    expect(auditLine({ at, user: 'a', device: 'd', label: '쿼터 만들기', result: '성공' }, '/ifs/x', { label: 'SmartQuotas' })).toMatch(/· d · 쿼터 만들기 \/ifs\/x · 성공$/);
    expect(auditLine({ at, user: 'a', device: 'd', label: 'l', result: 'http-409' }, '')).toMatch(/실패\(http-409\)$/);
  });
});

describe('versionText — 선택 카드의 OneFS 버전(시안: OneFS 9.5.0.8)', () => {
  it('앞의 제품 이름을 떼고, 없으면 그대로, 못 읽으면 —', () => {
    expect(versionText('OneFS 9.5.0.4')).toBe('9.5.0.4');
    expect(versionText('onefs  9.7.1.0')).toBe('9.7.1.0');
    expect(versionText('9.5.0.8')).toBe('9.5.0.8');
    expect(versionText('')).toBe('—');
    expect(versionText(null)).toBe('—');
    expect(versionText('OneFS')).toBe('OneFS');
  });
});

describe('advNote — 시안 ② 고급 설정 문구', () => {
  it('넷 이상이면 앞 셋 + 등(시안 문구 그대로), 셋 이하는 모두, 없으면 빈 글자', () => {
    expect(advNote(['디렉터리 생성 마스크', '호스트 제한', '오플록', '목록 표시', '권한 기준 목록(ABE)']))
      .toBe('고급 설정(디렉터리 생성 마스크 · 호스트 제한 · 오플록 등)은 접어 둡니다 — 건드리지 않으면 클러스터 기본값 그대로 보냅니다.');
    expect(advNote(['목록 표시', 'ABE'])).toBe('고급 설정(목록 표시 · ABE)은 접어 둡니다 — 건드리지 않으면 클러스터 기본값 그대로 보냅니다.');
    expect(advNote([])).toBe('');
  });
});
