// 13회차: 심층 검색 탐침 오류 — 계정 판정 사유(vm 칸 없음)를 VM 오류 뒤에 가리지 않는다
import { describe, it, expect } from 'vitest';
import { probeErrorView, REASON_MAX } from './deepSearchProbeText.js';

describe('probeErrorView', () => {
  it('서버가 맨 뒤에 붙인 사유 줄을 모두 먼저 보인다(예전: 앞 3건만 — VM 로그인 실패 넷이 사유를 가렸다)', () => {
    const errs = [
      { vm: 'a', error: '게스트 로그인 실패(계정 거부)' }, { vm: 'b', error: '게스트 로그인 실패(계정 거부)' },
      { vm: 'c', error: '게스트 로그인 실패(계정 거부)' }, { vm: 'd', error: '게스트 로그인 실패(계정 거부)' },
      { vcenterId: 'vc1', error: '그 계정을 멈췄습니다 — VM 496대는 탐침하지 않았습니다' },
      { error: 'vSphere 시스템 VM(vCLS) 3대는 탐침하지 않았습니다' },
    ];
    const v = probeErrorView(errs);
    expect(v.reasons).toEqual(['vc1: 그 계정을 멈췄습니다 — VM 496대는 탐침하지 않았습니다', 'vSphere 시스템 VM(vCLS) 3대는 탐침하지 않았습니다']);
    expect(v.vmCount).toBe(4);
    expect(v.vmSample).toHaveLength(3);
    expect(v.vmSample[0]).toBe('a — 게스트 로그인 실패(계정 거부)');
  });
  it('사유 줄은 상한 뒤 남은 수 · 형식이 틀린 원소는 버림', () => {
    const many = Array.from({ length: REASON_MAX + 5 }, (_, i) => ({ vcenterId: `v${i}`, error: 'x' }));
    const v = probeErrorView([...many, null, 'x', { vm: 'z' }, { error: 7 }]);
    expect(v.reasons).toHaveLength(REASON_MAX);
    expect(v.reasonsMore).toBe(5);
    expect(v.vmCount).toBe(0);
    expect(probeErrorView(undefined)).toEqual({ reasons: [], reasonsMore: 0, vmCount: 0, vmSample: [] });
  });
});
