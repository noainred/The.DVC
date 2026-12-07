// 보안 잔여 11-27 G4 후속(반증 2회차 [12]) — 엣지 배포 화면의 설치 패키지 판 경고(순수). 서버 installerInfo 의 version · centralVersion · versionRelation.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installerVersionNote, installerVersionLabel, ALLOW_OLDER_LABEL, allowOlderVisible, deployFailResult } from './installerVersionText.js';
import { HttpError, unreadableDetail } from '../api.js';

const info = (over) => ({ available: true, name: 'vmware-portal-offline-3.70.0-el9-x64.tar.gz', sizeBytes: 1, version: '3.70.0', centralVersion: '3.80.0', versionRelation: 'older', ...over });

describe('installerVersionNote', () => {
  it('중앙보다 낮은 판 → 경고(판 둘 · 받을 탭 · 서버가 거절 · 허용 칸 이름) + 허용 가능', () => {
    const n = installerVersionNote(info());
    expect(n.kind).toBe('older');
    expect(n.canAllow).toBe(true);
    expect(n.text).toContain('판(‘3.70.0’)이 중앙 판(‘3.80.0’)보다 낮습니다');
    expect(n.text).toContain('에이전트 설치 패키지 자동 다운로드');
    expect(n.text).toContain('거절');
    expect(n.text).toContain(ALLOW_OLDER_LABEL);
    expect(n.text).not.toMatch(/`|\*\*|undefined|null|\s{2,}/);
  });
  it('같음 · 높음 · 구버전 서버(칸 없음) · 패키지 없음 · 조회 전 → 없음', () => {
    expect(installerVersionNote(info({ versionRelation: 'same', version: '3.80.0' }))).toBeNull();
    expect(installerVersionNote(info({ versionRelation: 'newer', version: '3.81.0' }))).toBeNull();
    expect(installerVersionNote({ available: true, name: 'p.tgz', sizeBytes: 1 })).toBeNull();
    expect(installerVersionNote({ available: false })).toBeNull();
    expect(installerVersionNote(null)).toBeNull();
    expect(installerVersionNote(info({ versionRelation: 'weird' }))).toBeNull();
  });
  it('판단 불가 — 이름의 판 · 중앙 판을 못 읽음: 낮다고 말하지 않고 허용 칸도 없다', () => {
    const a = installerVersionNote(info({ version: null, versionRelation: 'unknown' }));
    expect(a).toMatchObject({ kind: 'unknown', canAllow: false });
    expect(a.text).toContain('판을 읽지 못해');
    expect(a.text).not.toContain('낮습니다');
    const b = installerVersionNote(info({ centralVersion: null, versionRelation: 'unknown' }));
    expect(b).toMatchObject({ kind: 'unknown', canAllow: false });
    expect(b.text).toContain('중앙 포탈의 판을 읽지 못해');
    // older 인데 판 숫자가 비면 지어내지 않는다
    expect(installerVersionNote(info({ version: '' }))).toMatchObject({ kind: 'unknown' });
  });
  it('판 꼬리표 — 판이 있을 때만', () => {
    expect(installerVersionLabel(info())).toBe(' · 판 3.70.0 · 중앙 3.80.0');
    expect(installerVersionLabel(info({ centralVersion: null }))).toBe(' · 판 3.70.0');
    expect(installerVersionLabel({ available: true, name: 'p' })).toBe('');
    expect(installerVersionLabel(null)).toBe('');
  });
  it('허용 칸을 보일 때 — 낮은 판 경고 · 직전 배포가 낮은 판으로 거절(행별 지정 경로 · 저장된 대상의 옛 경로)', () => {
    expect(allowOlderVisible(info(), null)).toBe(true);
    expect(allowOlderVisible(info({ versionRelation: 'same' }), null)).toBe(false);
    expect(allowOlderVisible(info({ versionRelation: 'same' }), { code: 'installer-older' })).toBe(true);
    expect(allowOlderVisible(null, { results: [{ ok: true }, { code: 'installer-older' }] })).toBe(true);
    expect(allowOlderVisible(null, { items: [{ code: 'installer-older' }] })).toBe(true);
    expect(allowOlderVisible(null, { items: [{ code: '' }] })).toBe(false);
    expect(allowOlderVisible(undefined, undefined)).toBe(false);
  });
  it('허용 칸 이름은 서버 거절 사유가 가리키는 이름과 같다(agent/deploy.js installerOlderReason) · 인용은 ‘ ’(반증 3회차 nit 9)', () => {
    const src = fs.readFileSync(fileURLToPath(new URL('../../../server/src/agent/deploy.js', import.meta.url)), 'utf8');
    expect(src).toContain(`‘${ALLOW_OLDER_LABEL}’ 을 켜고`);
    expect(src).not.toContain(`'${ALLOW_OLDER_LABEL}' 을 켜고`);
    const mine = fs.readFileSync(fileURLToPath(new URL('./installerVersionText.js', import.meta.url)), 'utf8');
    expect(mine).not.toMatch(/\\`/);
    expect(mine).not.toContain('홑화살괄호');   // 주석이 실제 인용 기호(‘ ’)와 다른 이름을 말했다
  });
});

describe('deployFailResult — 배포 요청이 4xx 로 끝났을 때의 화면 결과(반증 3회차 must)', () => {
  it('실제 HttpError(api.js postJson 이 400 에 던지는 것)의 본문을 살린다 — 거절 코드 · 판 · 지정 경로 표지 · 실행 로그', () => {
    const body = { ok: false, code: 'installer-older', installer: 'vmware-portal-offline-3.70.0-el9-x64.tar.gz', installerVersion: '3.70.0', centralVersion: '3.80.0', installerExplicit: true, reason: '판이 낮아 배포하지 않았습니다', log: 'L' };
    const r = deployFailResult(new HttpError(body.reason, { status: 400, path: '/admin/agent-deploy', body }));
    expect(r).toEqual(body);
    expect(allowOlderVisible({ available: true, versionRelation: 'same', version: '3.80.0', centralVersion: '3.80.0' }, r)).toBe(true);
  });
  it('본문이 없거나 객체가 아니면 메시지만 · ok 는 늘 false(본문이 ok:true 를 말해도)', () => {
    expect(deployFailResult(new Error('네트워크 오류'))).toEqual({ ok: false, reason: '네트워크 오류' });
    expect(deployFailResult(Object.assign(new Error('x'), { body: ['a'] }))).toEqual({ ok: false, reason: 'x' });
    expect(deployFailResult(Object.assign(new Error('m'), { body: { ok: true, reason: '' } }))).toEqual({ ok: false, reason: 'm' });
    expect(deployFailResult(undefined)).toEqual({ ok: false, reason: '배포 요청이 실패했습니다.' });
  });
  it('반증 4회차 nit(6) — 못 읽음 503(영문 코드 + 한국어 detail)은 detail 을 사유로(api.js httpFail 과 같은 선택)', () => {
    const body = { ok: false, reason: 'registryUnreadable', detail: '대상 등록부를 읽지 못했습니다 — 권한 확인' };
    const e = new HttpError(body.detail, { status: 503, path: '/admin/agent-deploy', body });
    const r = deployFailResult(e);
    expect(r.reason).toBe('대상 등록부를 읽지 못했습니다 — 권한 확인');
    expect(r.detail).toBe(body.detail);
    // 코드 꼴이 아닌 사유 · detail 없는 코드는 그대로(코드 꼴 판정만 바꾼다)
    expect(deployFailResult(new HttpError('m', { status: 400, body: { reason: '판이 낮아 배포하지 않았습니다', detail: 'd' } })).reason).toBe('판이 낮아 배포하지 않았습니다');
    expect(deployFailResult(new HttpError('m', { status: 503, body: { reason: 'registryUnreadable' } })).reason).toBe('registryUnreadable');
    expect(deployFailResult(new HttpError('m', { status: 503, body: { reason: 'registryUnreadable', detail: '  ' } })).reason).toBe('registryUnreadable');
  });
});

describe('unreadableDetail — 못 읽음 503 판정 하나(반증 5회차 nit N3 — api.js httpFail 과 deployFailResult 가 함께 쓴다)', () => {
  it('코드 꼴(소문자 시작 · …Unreadable 로 끝남)이고 detail 이 있을 때만', () => {
    expect(unreadableDetail({ reason: 'registryUnreadable', detail: '대상 등록부를 읽지 못했습니다' })).toBe('대상 등록부를 읽지 못했습니다');
    for (const reason of ['RegistryUnreadable', 'xregistryUnreadable2', 'registryUnreadable ', ' registryUnreadable', 'abUnreadable', '판이 낮아 배포하지 않았습니다']) {
      expect(unreadableDetail({ reason, detail: 'd' })).toBe('');
    }
    expect(unreadableDetail({ reason: 'registryUnreadable', detail: '  ' })).toBe('');
    // 운영 반증 6회차 nit 3(변이 W3 생존): 판정만 공백을 떼고 돌려주는 값은 서버 원문 그대로(앞뒤 공백 포함 — httpFail 의 예전 동작)
    expect(unreadableDetail({ reason: 'registryUnreadable', detail: ' d ' })).toBe(' d ');
    expect(unreadableDetail({ reason: 'registryUnreadable' })).toBe('');
    expect(unreadableDetail(null)).toBe('');
    expect(unreadableDetail('registryUnreadable')).toBe('');
  });
  it('deployFailResult 는 같은 판정을 쓴다(사본 없음 — 소스)', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('./installerVersionText.js', import.meta.url), 'utf8');
    expect(src).not.toMatch(/Unreadable\$\//);
    expect(src).toMatch(/unreadableDetail\(b\)/);
  });
});

