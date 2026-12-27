// v3.135(시안 충실도 점검 §3 #1 — 현황 시안 ① 복원): 순수 계산(ipamHomeCorp) · 칸 정의 · 화면 배선.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { stripComments } from '../../../../server/test/_stripComments.js';
import { addrCounts, actionItems, corpRows, homeChips, schedSummary, usageKinds, agentsText } from './ipamHomeCorp.js';
import { checkCards, utilSummary } from './ipamHomeText.js';
import { RECON_OPTIONS, rowMatchesTerm } from './ipamFilterText.js';

const read = (f) => stripComments(fs.readFileSync(new URL(f, import.meta.url), 'utf8'));

describe('조치 필요 · 주소 단위 수', () => {
  const rows = [
    { ip: '10.0.0.1', reconcile: 'conflict', duplicate: true, vcenterId: 'a', vcenterName: 'A', ownerName: 'web1' },
    { ip: '10.0.0.1', reconcile: 'conflict', duplicate: true, vcenterId: 'b', vcenterName: 'B', ownerName: 'web2' },
    { ip: '10.0.0.2', reconcile: 'vcenter', duplicate: true, vcenterId: 'a', vcenterName: 'A', ownerName: 'app1', ownerType: 'vm' },
    { ip: '10.0.0.2', reconcile: 'vcenter', duplicate: true, vcenterId: 'a', vcenterName: 'A', ownerName: 'app2', ownerType: 'vm' },
    { ip: '10.0.0.3', reservedExpiringSoon: true, reservedUntil: '2026-12-30T14:59:59Z', ipPurpose: '랙 증설', requester: 'dc-us', vcenterId: 'b' },
    { ip: '10.0.0.4', reservedExpired: true, reservedUntil: '2026-12-01T14:59:59Z', label: '이중화', vcenterId: '' },
  ];
  const now = Date.parse('2026-12-25T00:00:00Z');
  it('충돌은 주소 하나(행 둘) · 중복은 충돌 주소를 빼고 · 예약은 만료/임박', () => {
    expect(addrCounts(rows)).toEqual({ conflictIps: 1, dupSame: 1, reservedIps: 2, reservedExpired: 1, reservedSoon: 1 });
    // 같은 주소의 두 행이 만료 · 임박으로 갈리면 한 주소는 만료 쪽 한 번만(목록과 같은 수)
    const split = [{ ip: '10.9.0.1', reservedExpired: true }, { ip: '10.9.0.1', reservedExpiringSoon: true }];
    expect(addrCounts(split)).toMatchObject({ reservedIps: 1, reservedExpired: 1, reservedSoon: 0 });
    expect(actionItems(split, now).map((x) => x.kind)).toEqual(['expired']);
  });
  it('목록 — 심각한 것부터 · 글자', () => {
    const it2 = actionItems(rows, now);
    expect(it2.map((x) => [x.kind, x.ip])).toEqual([['conflict', '10.0.0.1'], ['dup', '10.0.0.2'], ['expired', '10.0.0.4'], ['soon', '10.0.0.3']]);
    expect(it2[0].text).toBe('A web1 · B web2');
    expect(it2[1].text).toBe('A 안에서 VM 2대 — app1 외 1');
    expect(it2[2]).toMatchObject({ text: '‘이중화’', when: '23일 지남', vcIds: [] });
    expect(it2[3]).toMatchObject({ text: '‘랙 증설’ · 요청자 dc-us', when: '6일 남음', vcIds: ['b'] });
  });
});

describe('지금 확인할 것 — 시안 ① 6칸', () => {
  it('키 · 순서 · 필터 키가 IP 주소 탭 고르기에 있다(중복 = dupsame)', () => {
    const cs = checkCards({}, {});
    expect(cs.map((c) => c.label)).toEqual(['충돌', '중복', '충돌 의심 · MAC 변경', '예약 만료 · 임박', 'DNS 불일치', '스캔 보고 늦음']);
    const rk = new Set(RECON_OPTIONS.map((o) => o.k));
    for (const c of cs) if (c.go.recon) expect(rk.has(c.go.recon), c.k).toBe(true);
    expect(cs.find((c) => c.k === 'duplicate').go).toEqual({ recon: 'dupsame' });
    expect(cs.find((c) => c.k === 'scanlate').go).toEqual({ page: 'schedule' });
  });
  it('DNS 칸 아래 글 — 다른 IP · 정방향 없음', () => {
    expect(checkCards({}, { dnsBad: 3, dns: { other: 2, none: 1 } }).find((c) => c.k === 'dnsbad').sub).toBe('다른 IP 2 · 정방향 없음 1');
  });
  it('스캔 요약 — 일정을 못 받으면 null(0 이 아니다)', () => {
    expect(schedSummary(null)).toBe(null);
    expect(schedSummary({ rows: [{ agent: 'a', state: 'ok' }, { agent: 'b', state: 'late' }, { agent: 'c', state: 'off' }] })).toEqual({ ok: 1, total: 3, late: ['b'], off: 1, none: 0 });
  });
});

describe('사용 중 나눔 · 점검 항목 · 법인별', () => {
  it('kinds 가 없는 옛 응답이면 지어내지 않는다', () => {
    expect(usageKinds([{ used: 3 }])).toBe(null);
    expect(usageKinds([{ used: 3, rel: 0, kinds: { vm: 2, bm: 1, scan: 0, man: 0 } }, { used: 1, rel: 0, kinds: { vm: 0, bm: 0, scan: 1, man: 0 } }])).toEqual({ vm: 2, bm: 1, scan: 1, man: 0 });
  });
  it('점검 항목 9개 — 시안 순서 · 추천 기능 값 글자의 앞 숫자 · 못 읽으면 null', () => {
    const ch = homeChips({ insights: { features: [{ key: 'rogue', value: '1,234개' }, { key: 'risky-ports', value: '11건' }, { key: 'new-ip', value: '64개' }, { key: 'stale', value: '38개' }, { key: 'reclaim', value: '126개' }] },
      recon: { noname: 5, vnic: 0 }, util: { over80: 9 }, names: { diff: 187 } });
    expect(ch.map((c) => c.label)).toEqual(['가득 찬 대역', '미등록 주소', '회수 가능', '오래된 주소', '위험 포트 노출', '호스트명 없음(스캔 IP)', '미등록 가상 NIC', '이름 대조 — 서로 다름', '신규 주소(7일)']);
    expect(ch.map((c) => c.n)).toEqual([9, 1234, 126, 38, 11, 5, 0, 187, 64]);
    expect(homeChips().every((c) => c.n === null)).toBe(true);
    expect(ch[0].go).toEqual({ page: 'sheet', chip: 'hi' });
  });
  it('법인별 — 사용 중 주소 · 대역 · 사용률 · 조치 필요 · 에이전트 · 가장 나쁜 스캔 상태', () => {
    const info = { corps: [{ id: 'kr', name: '한국', vcenterIds: ['a', 'b'] }, { id: 'jp', name: '일본', vcenterIds: ['c'] }], unassigned: ['z'],
      agents: [{ name: 'edge-kr1', datacenterId: 'kr' }, { name: 'edge-kr2', datacenterId: 'kr' }] };
    const rows = [
      { ip: '10.1.0.1', vcenterId: 'a', ownerType: 'vm' }, { ip: '10.1.0.2', vcenterId: 'b', ownerType: 'host' }, { ip: '10.1.0.3', vcenterId: 'b', ownerType: 'vm', released: true },
      { ip: '10.1.0.9', ownerType: 'scanned', datacenterId: 'kr' }, { ip: '10.2.0.1', vcenterId: 'c', ownerType: 'vm' },
    ];
    const subnets = [{ base: '10.1.0', used: 4, rel: 1, vcIds: ['a', 'b'] }, { base: '10.2.0', used: 1, rel: 0, vcIds: ['c'] }];
    const items = [{ kind: 'conflict', ip: '10.1.0.1', vcIds: ['a'] }, { kind: 'dup', ip: '10.2.0.1', vcIds: ['c'] }, { kind: 'expired', ip: '10.9.9.9', vcIds: [] }];
    const sched = { rows: [{ agent: 'edge-kr1', state: 'ok', lastDoneAt: 100 }, { agent: 'edge-kr2', state: 'late', lastDoneAt: 50 }] };
    const out = corpRows(info, rows, subnets, items, sched);
    expect(out.map((c) => c.name)).toEqual(['한국', '일본', '법인 미지정']);
    expect(out[0]).toMatchObject({ ips: 3, nets: 1, act: 1, agents: ['edge-kr1', 'edge-kr2'], scan: { state: 'late', at: 100 }, vcN: 2, bases: ['10.1.0'] });
    expect(out[0].pct).toBeCloseTo((3 / 254) * 100, 5);
    expect(out[1]).toMatchObject({ ips: 1, act: 1, agents: [], scan: null });
    expect(out[2]).toMatchObject({ name: '법인 미지정', act: 0 });
    expect(agentsText(out[0].agents)).toBe('edge-kr1 외 1');
    expect(corpRows(null, rows, subnets, items, sched)).toBe(null);
    // 반증 D2: 범위(vCenter)를 고르면 그 vCenter 가 든 법인만(다른 법인을 0 으로 그리지 않는다)
    expect(corpRows(info, rows, subnets, items, sched, 'c').map((c) => c.name)).toEqual(['일본']);
    // 반증 D1: 법인 id 대소문자 — 스캔 귀속 · 에이전트 귀속이 'KR' 이어도 법인 'kr'
    const up = corpRows({ ...info, agents: [{ name: 'edge-kr1', datacenterId: 'KR' }] }, [{ ip: '10.5.0.1', ownerType: 'scanned', datacenterId: 'KR' }], [], [], sched);
    expect(up[0]).toMatchObject({ name: '한국', ips: 1, agents: ['edge-kr1'] });
    // 반증 D3: 같은 /24 를 다른 법인이 250개 써도 한 법인의 사용률은 그 법인 주소(+ 그 /24 예약 · DHCP)로만
    const shared = [{ ip: '10.7.0.1', vcenterId: 'a', ownerType: 'vm' }, ...Array.from({ length: 250 }, (_, i) => ({ ip: `10.7.0.${i + 2}`, vcenterId: 'c', ownerType: 'vm' }))];
    const sh = corpRows(info, shared, [{ base: '10.7.0', used: 251, rel: 0, rsv: 2, dhcp: 0, vcIds: ['a', 'c'] }], [], null);
    expect(sh.find((c) => c.name === '한국').pct).toBeCloseTo((3 / 254) * 100, 5);
    expect(sh.find((c) => c.name === '일본').pct).toBeCloseTo((252 / 254) * 100, 5);
    // 반증 D4: 귀속 없는 스캔 · vCenter 없는 수동 행은 '법인 미지정' 줄로(빠뜨리지 않는다)
    // 재반증 R3: 수동 행은 vcenterId(claim)가 있어도 정기 보고처럼 datacenterId 로(없으면 미지정)
    const un = corpRows({ corps: info.corps }, [{ ip: '10.8.0.1', ownerType: 'scanned', datacenterId: '' }, { ip: '10.8.0.2', ownerType: 'manual', vcenterId: 'a' }], null, [], null);
    expect(un.find((c) => c.id === '')).toMatchObject({ name: '법인 미지정', ips: 2, nets: 1, pct: null });
    // 에이전트 귀속이 없으면(관리자 아님) 에이전트 · 스캔 칸은 null
    expect(corpRows({ corps: info.corps }, rows, subnets, items, null)[0]).toMatchObject({ agents: null, scan: null });
  });
  it('utilSummary 의 사용 중 = kinds 합(같은 대역 목록)', () => {
    const list = [{ used: 5, rel: 1, rsv: 2, dhcp: 0, kinds: { vm: 3, bm: 1, scan: 0, man: 0 } }];
    const k = usageKinds(list);
    expect(k.vm + k.bm + k.scan + k.man).toBe(utilSummary(list).used);
  });
});

describe('화면 배선(시안 ①)', () => {
  const home = read('./IpamHome.jsx');
  const core = read('./IpamCore.jsx');
  it('현황 머리줄 — 찾기 칸 · 빈 IP 찾기(다른 탭은 내보내기)', () => {
    expect(core).toMatch(/home=\{view === 'home'\}/);
    expect(core).toMatch(/ipam-head-search/);
    expect(core).toMatch(/빈 IP 찾기/);
    expect(core).toMatch(/!home && onExport &&/);
    expect(core).toMatch(/<FreeFinder /);
  });
  it('현황 탭에는 보기 줄이 없다(추천 기능 30선 화면에 있을 때만)', () => {
    expect(core).toMatch(/!\(curTab === 'home' && view === 'home'\)/);
  });
  it('공유 DB 줄은 설정 › IPMS 설정 위로(현황 · 대역 · IP 주소에서 뺐다)', () => {
    expect(core).not.toMatch(/view === 'list' \|\| view === 'sheet' \|\| view === 'home'\) && \(/);
    const i = core.indexOf("view === 'ipms' ?");
    expect(core.slice(i, i + 600)).toMatch(/타 프로그램 공유용 DB/);
  });
  it('현황 — 조치 필요 · 법인별 · 점검 항목 9 · 6칸 한 줄', () => {
    expect(home).toMatch(/<ActionPanel /);
    expect(home).toMatch(/<CorpTable /);
    expect(home).toMatch(/homeChips\(/);
    expect(home).toMatch(/ipam-checks six/);
    expect(home).not.toMatch(/vCenter별/);
  });
  it('무거운 조회는 열 때 한 번(15초 폴링 없음)', () => {
    expect(home).not.toMatch(/usePolling|setInterval/);
    for (const p of ['/tools/ipam/corps', '/admin/ipam/scan/schedule', '/tools/ipam/insights', '/tools/ipam/hostnames']) expect(home).toContain(`useOnce('${p}'`);
  });
  it('법인을 누르면 대역 목록을 그 법인 vCenter 로 거른다', () => {
    expect(core).toMatch(/corp: \{ name: c\.name, vcenterIds: c\.vcenterIds, bases: c\.bases \}/);
    expect(read('./IpamSubnets.jsx')).toMatch(/bs\.has\(s\.base\)/);
  });
  it('재반증 R1 — 태그 창은 대장을 받은 뒤 · 관리자 · 목록 검색과 같은 판정으로 걸리는 행이 없을 때만', () => {
    expect(core).toMatch(/data && hasRole\('admin'\) && !hit &&/);
    expect(core).toMatch(/rowMatchesTerm\(r, t\.toLowerCase\(\)\)/);
    expect(core).toMatch(/if \(term && !rowMatchesTerm\(r, term\)\) return false/);
    expect(rowMatchesTerm({ ip: '10.1.1.1', label: 'WebKR1 이중화' }, 'webkr1')).toBe(true);
    expect(rowMatchesTerm({ ip: '10.1.1.1', note: 'backup 대상' }, 'backup')).toBe(true);
    expect(rowMatchesTerm({ ip: '10.1.1.1' }, 'webkr9')).toBe(false);
    expect(read('./IpamServerModal.jsx')).toMatch(/서비스 태그는 관리자 화면에만 실립니다 — 없다는 뜻이 아닙니다/);
  });
  it('반증 D5 · D6 · D8 — 서비스 태그 찾기 · 첫 목록 전 null · 스캔 일정 오류 문구', () => {
    expect(core).toMatch(/setTagKey\(`st:\$\{t\.toUpperCase\(\)\}`\)/);
    expect(core).toMatch(/subnetsErr \|\| !subnetsReady \? null : subnets/);
    expect(checkCards({}, {}, null, 'err').find((c) => c.k === 'scanlate').sub).toMatch(/읽지 못했습니다/);
    expect(checkCards({}, {}, null, 'denied').find((c) => c.k === 'scanlate').sub).toMatch(/관리자/);
  });
});
