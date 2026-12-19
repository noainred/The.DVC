// v3.112(시안 충실도 점검 — docs/design/AUDIT-design-fidelity-2026-12-19.md §3 #1): IP 관리 › 대역 탭을 시안 ②(docs/design/ipam-redesign/Subnets.dc.html)대로.
//   v3.4.0 이 빼고 기록하지 않은 요소 — 목록 칩 · 줄 아래 글 · 대역 머리 숫자 5칸 · '대역 정책' · 보기 전환 · VM/물리 서버 색 · 고른 주소 패널 ·
//   빈 주소 줄(예약하기) · 대장 미리 보기 · 머리줄(IP 관리 · 내보내기 · + IP 등록·예약). 순수 계산은 값으로, 화면 배선은 소스로 고정한다(다시 빠지지 않게).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import {
  mapCellKind, mapCounts, MAP_KINDS, OCC_KINDS, kindLabel, freeLasts, reserveTarget, previewRows, occOf, utilSummary,
  SUBNET_CHIPS, subnetChipCounts, subnetChipMatch, subnetMetaText, filterSubnets,
} from './ipamHomeText.js';
import { stripComments } from '../../test/_stripComments.js';

const read = (f) => fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
const row = (last, o = {}) => ({ ip: `10.20.30.${last}`, last, status: 'empty', ...o });

describe('맵 칸 종류 — 시안 ② 색(VM · 물리 서버 · 스캔 · 예약 · DHCP · 문제 · 빈 주소)', () => {
  it('사용 중은 소유 종류로 나눈다', () => {
    expect(mapCellKind({ status: 'used', ownerType: 'vm' })).toBe('vm');
    expect(mapCellKind({ status: 'multihomed', ownerType: 'vm' })).toBe('vm');
    expect(mapCellKind({ status: 'used', ownerType: 'host' })).toBe('bm');
    expect(mapCellKind({ status: 'used', ownerType: 'manual' })).toBe('man');
    expect(mapCellKind({ status: 'duplicate', ownerType: 'host' })).toBe('bad'); // 문제가 먼저
    expect(mapCellKind({ status: 'scanned', ownerType: 'scanned' })).toBe('scan');
  });
  it('범례 순서는 시안 순 · 시안에 없는 칸(수동 등록 · 해제 이력)만 선택(있을 때만)', () => {
    expect(MAP_KINDS.filter(([, , opt]) => !opt).map(([k]) => k)).toEqual(['vm', 'bm', 'scan', 'rsv', 'dhcp', 'bad', 'free']);
    expect(MAP_KINDS.filter(([, , opt]) => opt).map(([k]) => k)).toEqual(['man', 'rel']);
    expect(kindLabel('bm')).toBe('물리 서버');
    expect(kindLabel('nw')).toBe('네트워크 · 브로드캐스트 주소');
  });
  it('머리 숫자 used = 사용 중으로 세는 칸 합(범례와 같은 계산)', () => {
    const rows = [row(0, { status: 'network' }), row(1, { status: 'used', ownerType: 'vm' }), row(2, { status: 'used', ownerType: 'host' }),
      row(3, { status: 'scanned' }), row(4, { status: 'duplicate' }), row(5, { mgmtStatus: 'reserved' }), row(6, { mgmtStatus: 'dhcp' }),
      row(7, { status: 'released' }), row(8), row(9)];
    const c = mapCounts(rows);
    expect(c).toMatchObject({ nw: 1, vm: 1, bm: 1, scan: 1, bad: 1, rsv: 1, dhcp: 1, rel: 1, free: 2 });
    expect(c.used).toBe(OCC_KINDS.reduce((a, k) => a + c[k], 0));
    expect(c.used).toBe(4);
  });
});

describe('빈 주소 줄 · 예약하기 · 대장 미리 보기', () => {
  const rows = [row(0, { status: 'network' }), row(1, { status: 'used', ownerType: 'vm' }), row(2), row(3, { status: 'released' }), row(4, { mgmtStatus: 'reserved' }), row(5)];
  it('빈 주소는 free 칸만(해제 이력 · 예약 제외)', () => {
    expect(freeLasts(rows)).toEqual([2, 5]);
  });
  it('예약 대상 — 고른 주소가 빈 주소면 그것, 아니면 첫 빈 주소, 없으면 null', () => {
    expect(reserveTarget(rows, '10.20.30.5').last).toBe(5);
    expect(reserveTarget(rows, '10.20.30.1').last).toBe(2);
    expect(reserveTarget(rows, '').last).toBe(2);
    expect(reserveTarget([row(1, { status: 'used' })], '')).toBe(null);
  });
  it('미리 보기 — 고른 주소 앞뒤 2행(네트워크 주소 제외 · 끝에서는 안쪽으로 채운다)', () => {
    const many = Array.from({ length: 20 }, (_, i) => row(i, i === 0 ? { status: 'network' } : i === 7 ? { status: 'used', ownerType: 'vm' } : {}));
    expect(previewRows(many, '10.20.30.10').map((r) => r.last)).toEqual([8, 9, 10, 11, 12]);
    expect(previewRows(many, '10.20.30.1').map((r) => r.last)).toEqual([1, 2, 3, 4, 5]);
    expect(previewRows(many, '').map((r) => r.last)).toEqual([5, 6, 7, 8, 9]); // 고른 것 없으면 처음 사용 중(.7) 둘레
    expect(previewRows([], '')).toEqual([]);
  });
});

describe('대역 목록 — 칩 · 줄 아래 글 · 찾기', () => {
  const nets = [
    { base: '10.1.1', subnet: '10.1.1.0/24', used: 230, rsv: 0, dhcp: 0, purpose: '웹', policies: 2, bad: 1, vcNames: ['SEOUL', 'TOKYO', 'PARIS'], vcCount: 4 },
    { base: '10.1.2', subnet: '10.1.2.0/24', used: 10, purpose: '', policies: 0, bad: 0, vcNames: ['SEOUL'], vcCount: 1 },
    { base: '10.1.3', subnet: '10.1.3.0/24', used: 150, rsv: 60, dhcp: 0 }, // 응답에 새 칸이 없어도(옛 서버) 깨지지 않는다
  ];
  it('칩은 시안의 넷 · 판정은 목록 막대와 같은 점유율(occOf)', () => {
    expect(SUBNET_CHIPS.map(([k]) => k)).toEqual(['all', 'hi', 'nopur', 'pol']);
    expect(subnetChipCounts(nets)).toEqual({ all: 3, hi: 2, nopur: 2, pol: 1 });
    expect(subnetChipMatch('hi', nets[2])).toBe(true); // 150 + 예약 60 = 210/254 ≥ 80%
  });
  it('줄 아래 글 — vCenter 둘 + 외 N · 퍼센트 · 정책 · 문제(0 은 쓰지 않는다)', () => {
    expect(subnetMetaText(nets[0], 90.6)).toBe('SEOUL · TOKYO 외 2 · 90.6% · 정책 2 · 문제 1');
    expect(subnetMetaText(nets[1], 3.9)).toBe('SEOUL · 3.9%');
    expect(subnetMetaText(nets[2], null)).toBe('—');
  });
  it('vCenter 이름으로도 찾는다', () => {
    expect(filterSubnets(nets, 'tokyo').map((s) => s.base)).toEqual(['10.1.1']);
  });
});

describe('화면 배선(소스) — 시안 요소가 다시 빠지지 않게', () => {
  const sub = read('IpamSubnets.jsx');
  const core = read('IpamCore.jsx');
  it('대역 탭이 머리 · 보기 전환 · 범례 · 맵 · 고른 주소 · 빈 주소 · 미리 보기를 그린다', () => {
    for (const c of ['SubnetHead', 'SubnetViewSeg', 'SubnetMapLegend', 'SubnetMap', 'SubnetAddrPanel', 'FreeAddrCard', 'LedgerPreview']) {
      expect(sub, c).toMatch(new RegExp(`export function ${c}\\b`));
      expect(core, c).toMatch(new RegExp(`<${c}\\b`));
    }
  });
  it('대역 머리 숫자 5칸 · 대역 정책 단추', () => {
    for (const l of ['사용 중', '예약', 'DHCP', '빈 주소', '문제']) expect(sub).toContain(`l="${l}"`);
    expect(core).toMatch(/onPolicies=\{\(\) => go\('policies'\)\}/);
  });
  it('예약하기는 저장하지 않고 편집 창을 예약으로 채워 연다(관리 권한일 때만)', () => {
    expect(core).toMatch(/onReserve=\{editMgmt \? \(r\) => editMgmt\(\{ \.\.\.r, mgmtStatus: 'reserved' \}\) : null\}/);
  });
  it('머리줄은 시안 제목 · 내보내기 · + IP 등록·예약 — 옛 제목과 중복 단추는 없다', () => {
    expect(core).toMatch(/<h1 className="ipam-title">IP 관리<\/h1>/);
    expect(core).not.toContain('📒 센터별 IP 관리대장');
    expect((stripComments(core).match(/\+ IP 등록 · 예약|＋ IP 등록 · 예약/g) || []).length).toBe(1);
  });
});

describe('반증 반영(v3.112) — .255 · 수동 예약 · 해제 이력 · 저장 뒤 다시 읽기 · 시간대별', () => {
  it('비어 있는 .255 는 브로드캐스트(nw) — 빈 주소 · 예약 대상이 아니다. 쓰는 .255 는 그 상태로', () => {
    expect(mapCellKind({ status: 'empty', last: 255 })).toBe('nw');
    expect(mapCellKind({ status: 'used', ownerType: 'vm', last: 255 })).toBe('vm');
    const rows = [row(254), row(255)];
    expect(freeLasts(rows)).toEqual([254]);
    expect(reserveTarget(rows, '10.20.30.255').last).toBe(254);
  });
  it('수동 등록 행의 관리상태가 예약 · DHCP 면 그 칸(예약하기로 저장한 주소가 예약으로 보인다)', () => {
    expect(mapCellKind({ status: 'used', ownerType: 'manual', mgmtStatus: 'reserved' })).toBe('rsv');
    expect(mapCellKind({ status: 'used', ownerType: 'manual', mgmtStatus: 'deprecated' })).toBe('rsv');
    expect(mapCellKind({ status: 'used', ownerType: 'manual', mgmtStatus: 'dhcp' })).toBe('dhcp');
    expect(mapCellKind({ status: 'used', ownerType: 'manual', mgmtStatus: '' })).toBe('man');
  });
  it('점유는 해제(이력)를 뺀다 — 목록 n/254 와 대역 머리가 같은 수(서버 시험이 시트와 대조)', () => {
    expect(occOf({ used: 10, rel: 3, rsv: 2, dhcp: 1 })).toBe(10);
    expect(occOf({ used: 10 })).toBe(10); // 옛 서버(rel 없음)
    expect(utilSummary([{ used: 10, rel: 4 }]).used).toBe(6);
  });
  const core = stripComments(read('IpamCore.jsx'));
  it('관리 편집 저장 뒤 대역 탭이면 시트 · 목록을 다시 읽는다', () => {
    expect(core).toMatch(/onSaved=\{\(\) => \{ setEditOv\(null\); setReload\(\(n\) => n \+ 1\); if \(view === 'sheet' && base\) openSheets\(undefined, base\);/);
  });
  it('대장을 받기 전에는 등록 단추를 막는다 · 편집 창도 대장이 있을 때만', () => {
    expect(core).toMatch(/onRegister=\{data \? \(\) => setEditOv/);
    expect(core).toMatch(/disabled=\{!onRegister\}/);
    expect(core).toMatch(/const editMgmt = canManage && data \?/);
  });
  it('정책이 칠한 칸은 정책 값을 편집 창에 미리 채우지 않는다', () => {
    expect(core).toMatch(/mgmtStatus: r\.appliedBy === 'range-policy' \? '' :/);
  });
  it('시간대별 보기 = 네트워크 맵(고른 대역 · 범위로) · 행이 비면 모름으로', () => {
    expect(read('IpamSubnets.jsx')).toMatch(/\['time', '시간대별'\]/);
    expect(core).toMatch(/<IpamNetMap key=\{`\$\{scope\}\|\$\{base\}`\} initialBase=\{base\} initialVc=\{scope\} \/>/);
    expect(core).toMatch(/sheet\.rows\.length === 0 \?/);
  });
});
