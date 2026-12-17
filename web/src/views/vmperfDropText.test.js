// v3.82(반증 S2 · R3) — 설정 저장 문구가 미룬 삭제(dropDeferred)를 까닭(다시 열림 · 시한)별로 밝힌다.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from '../test/_stripComments.js';
import { vmperfDropSuffix } from './vmperfDropText.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

describe('vmperfDropSuffix', () => {
  it('지운 것 · 미룬 것을 따로 말한다', () => {
    expect(vmperfDropSuffix({ dropped: ['a', 'b'] })).toBe(' 제외된 vCenter 2개의 데이터를 삭제해 용량을 회수했습니다.');
    expect(vmperfDropSuffix({ dropped: [], dropDeferred: ['c'] })).toBe(' 제외된 vCenter 1개의 데이터는 그 사이 파일이 다시 열려(수집 · 조회 중) 아직 지우지 못했습니다 — 다음 저장 때 다시 지웁니다.');
  });
  it('전체 합계는 vCenter 로 세지 않는다(반증 N1)', () => {
    expect(vmperfDropSuffix({ dropped: ['(전체 합계)'] })).toBe(' 전체 합계의 데이터를 삭제해 용량을 회수했습니다.');
    expect(vmperfDropSuffix({ dropped: ['a'], dropDeferred: ['(전체 합계)'] })).toBe(' 제외된 vCenter 1개의 데이터를 삭제해 용량을 회수했습니다. 전체 합계의 데이터는 그 사이 파일이 다시 열려(수집 · 조회 중) 아직 지우지 못했습니다 — 다음 저장 때 다시 지웁니다.');
    expect(vmperfDropSuffix({ dropped: ['a', '(전체 합계)'] })).toBe(' 제외된 vCenter 1개 · 전체 합계의 데이터를 삭제해 용량을 회수했습니다.');
  });
  it('까닭이 시한이면 다시 열렸다고 말하지 않는다(반증 R3)', () => {
    expect(vmperfDropSuffix({ dropped: [], dropDeferred: ['c', '(전체 합계)'], dropDeferredTimeout: ['c', '(전체 합계)'] }))
      .toBe(' 제외된 vCenter 1개 · 전체 합계의 데이터는 파일 연결이 닫혔는지 시한 안에 확인하지 못해 아직 지우지 못했습니다(디스크가 바쁠 때 날 수 있습니다) — 다음 저장 때 다시 지웁니다.');
    // 섞이면 둘로 나눠 말한다
    expect(vmperfDropSuffix({ dropDeferred: ['a', 'b'], dropDeferredTimeout: ['b'] }))
      .toBe(' 제외된 vCenter 1개의 데이터는 그 사이 파일이 다시 열려(수집 · 조회 중) 아직 지우지 못했습니다 — 다음 저장 때 다시 지웁니다. 제외된 vCenter 1개의 데이터는 파일 연결이 닫혔는지 시한 안에 확인하지 못해 아직 지우지 못했습니다(디스크가 바쁠 때 날 수 있습니다) — 다음 저장 때 다시 지웁니다.');
    // 미룸 목록에 없는 시한 항목은 말하지 않는다(미룸이 기준)
    expect(vmperfDropSuffix({ dropDeferred: [], dropDeferredTimeout: ['x'] })).toBe('');
  });
  it('다시 지울 표지를 못 남겼으면 \'다음 저장 때 다시\' 라고 말하지 않는다(반증 4차 E1)', () => {
    const t = vmperfDropSuffix({ dropped: ['a'], dropRetryLost: ['(전체 합계)'] });
    expect(t).toBe(' 제외된 vCenter 1개의 데이터를 삭제해 용량을 회수했습니다. 전체 합계의 데이터는 아직 지우지 못했고 다시 지울 표시도 남기지 못했습니다(디스크 쓰기 실패) — 전체 합계를 켜서 저장한 뒤 다시 끄고 저장하면 지웁니다.');
    expect(t).not.toMatch(/다음 저장 때 다시/);
    expect(vmperfDropSuffix({ dropRetryLost: 'x' })).toBe('');
  });
  it('없거나 배열이 아니면 빈 문자열(옛 서버 · 실패 본문)', () => {
    expect(vmperfDropSuffix({})).toBe('');
    expect(vmperfDropSuffix(null)).toBe('');
    expect(vmperfDropSuffix({ dropped: 3, dropDeferred: 'x' })).toBe('');
  });
  it('설정 화면이 이 도우미로 저장 문구를 만든다', () => {
    const src = stripComments(fs.readFileSync(path.join(HERE, 'MetricsSettings.jsx'), 'utf8'));
    expect(src).toMatch(/import \{ vmperfDropSuffix \} from '\.\/vmperfDropText\.js'/);
    expect(src).toMatch(/저장되었습니다\.\$\{vmperfDropSuffix\(r\)\}/);
  });
});
