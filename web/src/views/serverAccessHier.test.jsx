import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HierTab } from './ServerAccessHier.jsx';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (f) => fs.readFileSync(path.join(HERE, f), 'utf8');
const srv = (id, source, access, x = {}) => ({ id, name: id, host: '192.0.2.1', port: 22, vcenterId: 'vcA', os: 'linux', source, keyMode: 'password', username: 'root', access: { code: '', source, who: '', name: '', ...access }, ...x });
const v = {
  corps: [{ id: 'vcA', name: 'vCenter A' }], assign: [], accounts: [], keys: [],
  servers: [
    srv('kr-base', 'base', { who: 'mon' }, { accountName: '베어메탈 Linux · mon', loginName: 'mon', accountId: 'kv_1' }), srv('pl-stop', 'base', { code: 'account-stopped', who: 'root' }, { accountName: '베어메탈 Linux · plmon', loginName: 'plmon', accountId: 'kv_2' }),
    srv('kr-wait', 'none', { code: 'inherit-pending' }, { pending: true, level: 'base', keyMode: 'none' }), srv('us-none', 'none', { code: 'not-configured' }, { keyMode: 'none' }),
  ],
};
const row = (html, id) => new RegExp(`<tr><td[^>]*><input[^>]*aria-label="${id} 고르기"[\\s\\S]*?</tr>`).exec(html)[0].replace(/title="[^"]*"/g, '');

describe('서버 접속 › 계정 계층 표 — 키볼트의 구분 전체 계정을 쓰는 서버', () => {
  const html = renderToStaticMarkup(<HierTab v={v} corpName={(id) => id} reload={() => {}} say={() => {}} />);
  it('붙는 서버는 출처와 계정을 말하고 키볼트로 간다 — ‘미설정’ 이 아니다', () => {
    const r = row(html, 'kr-base'); expect(r).toContain('구분 전체에서 물려받음'); expect(r).toContain('<code>mon</code>'); expect(r).toContain('href="#/settings/key-vault/accounts/bm%3Akr-base">키볼트에서 보기</a>'); expect(r).not.toContain('미설정');
  });
  it('정지된 서버는 출처와 정지를 함께 · 승인만 없는 서버는 승인하러 · 계정이 없는 서버만 ‘미설정’', () => {
    expect(row(html, 'pl-stop')).toMatch(/구분 전체에서 물려받음[\s\S]*정지[\s\S]*키볼트에서 보기/); expect(row(html, 'kr-wait')).toMatch(/승인 대기[\s\S]*키볼트에서 승인/);
    expect(row(html, 'us-none')).toContain('미설정'); expect(row(html, 'us-none')).not.toContain('key-vault');
  });
});

describe('기능 화면의 배선 — 판정은 공용 모듈 하나', () => {
  it('머리 숫자는 sourceCounts 하나 · 스토리지 표와 서버 창은 같은 줄과 등록부 항목으로 묻는다', () => {
    expect(src('SshAccessSettings.jsx')).toMatch(/const n = sourceCounts\(allSrv\);/);
    const st = src('tools/BmStorageTool.jsx'); expect(st).toMatch(/const credOf = \(s\) => rowCred\(s, cfgOf\(s\.id\)\);/); expect(st).toMatch(/credSummary\(cfgOf\(form\.id\), servers\.find\(\(s\) => s\.id === form\.id\)\)/); expect(st).toMatch(/savedNotice\(kvNext, cfgOf\(kvNext\.id\)\?\.access\)/);
  });
  it('등록 창의 법인 칸 — 키볼트가 거는 법인도 이 값이라고 말한다', () => {
    const st = src('tools/BmStorageTool.jsx'); expect(st).toMatch(/\{keyvault && <span[^>]*>\{CORP_VAULT_NOTE\}<\/span>\}/); expect(/const CORP_VAULT_NOTE = '([^']*)';/.exec(st)[1]).toContain('이 법인의 것이 걸립니다');
  });
});
