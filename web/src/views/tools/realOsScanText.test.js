import { describe, it, expect } from 'vitest';
import { osScanEdgeLines, osScanMissingLines } from './realOsScanText.js';

const H = 3_600_000;
const NOW = Math.floor(Date.UTC(2026, 11, 2, 12) / H) * H - 30 * 60_000;

describe('osScanEdgeLines(v3.72 실제 OS 5단계 — 엣지 조회 상태)', () => {
  it('정상 엣지 — 수 · 켜짐 · 판 · 주의 없음', () => {
    const [l] = osScanEdgeLines([{ agent: 'edge-kr', at: NOW - 60_000, records: 120, kept: 3, rejected: [], unknownVm: 0, clamped: 0,
      status: { enabled: true, intervalMin: 720, lastRun: NOW - H, lastFound: 40, lastToolsCovered: 900, lastErr: '', auth: { vcStopped: 0, vmStopped: 0, vmSkipped: 0 }, version: '3.72.0' } }], NOW);
    expect(l.agent).toBe('edge-kr');
    expect(l.text).toContain('주기 조회 켜짐(720분)');
    expect(l.text).toContain('탐지 40대');
    expect(l.text).toContain('Tools 로 확인돼 건너뜀 900대');
    expect(l.text).toContain('엣지 v3.72.0');
    expect(l.text).toContain('이번 주기 받음 120 · 새로 반영 3');
    expect(l.warn).toEqual([]);
  });
  it('주의 — 오래된 수신 · 거부 vCenter · 인벤토리에 없는 VM · 시각 자름 · 오류 · 인증 정지', () => {
    const [l] = osScanEdgeLines([{ agent: 'edge-pl', at: NOW - 5 * H, records: 1, kept: 0, rejected: ['vc-x'], unknownVm: 2, clamped: 1,
      status: { enabled: false, lastRun: null, lastFound: null, lastToolsCovered: null, lastErr: '로그인 실패', auth: { vcStopped: 1, vmStopped: 0, vmSkipped: 3 } } }], NOW);
    expect(l.text).toContain('주기 조회 꺼짐');
    expect(l.text).toContain('마지막 실행 —');
    expect(l.text).not.toContain('탐지');
    expect(l.warn.join('\n')).toMatch(/5시간째 수신 없음/);
    expect(l.warn.join('\n')).toMatch(/받지 않은 vCenter 1곳\(vc-x\) — 중앙 등록부에 사이트 위임/);
    expect(l.warn.join('\n')).toMatch(/인벤토리에 없는 VM 2대/);
    expect(l.warn.join('\n')).toMatch(/시각을 수신 시각으로 자른 결과 1건/);
    expect(l.warn.join('\n')).toMatch(/최근 오류: 로그인 실패/);
    expect(l.warn.join('\n')).toMatch(/vCenter 1 · VM 0 · 건너뜀 3/);
  });
  it('값이 아닌 것 · null(범위 계정) — 빈 목록', () => {
    expect(osScanEdgeLines(null, NOW)).toEqual([]);
    expect(osScanEdgeLines([null, 'x'], NOW)).toEqual([]);
  });
});

describe('osScanMissingLines(보고 없는 엣지)', () => {
  it('엣지 이름 · vCenter 수 · 원인은 단정하지 않는다 · null 은 빈 목록', () => {
    const [l] = osScanMissingLines([{ agent: 'edge-pl', vcenters: ['vc-1', 'vc-2'] }]);
    expect(l).toMatch(/^edge-pl — 위임 vCenter 2곳\(vc-1, vc-2\)/);
    expect(l).toMatch(/수 있습니다/);
    expect(osScanMissingLines(null)).toEqual([]);
    expect(osScanMissingLines([{ vcenters: [] }])).toEqual([]);
    expect(osScanMissingLines([{ agent: '', vcenters: ['vc-9'] }])[0]).toMatch(/인벤토리를 올린 엣지가 아직 없는 위임 vCenter 1곳\(vc-9\)/);
  });
});

describe('osScanEdgeLines — 5축 D L6 · L7', () => {
  it('수신 없음 기준은 엣지의 전체 전송 주기 × 3(기본 3시간보다 길 때) · 상한 초과 수', () => {
    const base = { agent: 'e', records: 1, kept: 0, rejected: [], unknownVm: 0, clamped: 0 };
    const w = (at, fullMs, extra = {}) => osScanEdgeLines([{ ...base, at, status: { enabled: true, fullMs }, ...extra }], NOW)[0].warn.join('\n');
    expect(w(NOW - 5 * H, null)).toMatch(/수신 없음/);
    expect(w(NOW - 5 * H, 2 * H)).not.toMatch(/수신 없음/, '주기를 늘린 엣지에 거짓 경고');
    expect(w(NOW - 7 * H, 2 * H)).toMatch(/수신 없음/);
    expect(w(NOW, null, { overLimit: 3 })).toMatch(/상한을 넘어 반영하지 못한 결과 3건/);
  });
});

describe('거부 사유 · 버린 수(반증 D 2회차 C1 · C2)', () => {
  it('사유별로 나눠 말한다 · 형식이 틀려 버린 수', () => {
    const [l] = osScanEdgeLines([{ agent: 'e', at: NOW, records: 5, kept: 0, rejected: ['vc-a', 'vc-b', 'vc-m'], rejectedWhy: { 'vc-a': 'owner', 'vc-b': 'site', 'vc-m': 'mock' }, invalid: 2, unknownVm: 0, clamped: 0, status: null }], NOW);
    const w = l.warn.join('\n');
    expect(w).toMatch(/1곳\(vc-a\) — 그 vCenter 의 인벤토리는 다른 엣지가 올립니다 — 담당 엣지를 바꿨다면 중앙 관리자가 인벤토리 소유를 해제 · 지정/);
    expect(w).not.toMatch(/수집 서버에서/, '없는 화면을 안내했다');
    expect(w).toMatch(/1곳\(vc-b\) — 중앙 등록부에 사이트 위임/);
    expect(w).toMatch(/1곳\(vc-m\) — 데모/);
    expect(w).toMatch(/버린 결과 2건/);
  });
});

