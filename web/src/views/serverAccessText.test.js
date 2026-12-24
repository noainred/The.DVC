import { describe, it, expect } from 'vitest';
import { accountKindText, buildHierTree, nodeAccount, serverSourceText, accountStopText, accountRefusedText, serverRefused, verifiedText, passwordAgeText, assignableAccounts, serversOfNode, loginNamePreview, assignOf, rotateByInput, sourceCounts, waitsHere, inheritsAccount, vaultLinkText, leafText } from './serverAccessText.js';

const accounts = [
  { id: 'a_000000000001', name: 'kr-linux', corp: 'vcA', os: 'linux', family: 'linux' },
  { id: 'a_000000000002', name: 'kr-ad', corp: 'vcA', os: 'windows', logon: 'ad', family: 'windows' },
  { id: 'a_000000000003', name: 'any-old', corp: '', os: '' },
  { id: 'a_000000000004', name: 'pl-linux', corp: 'vcB', os: 'linux' },
];
const accById = new Map(accounts.map((a) => [a.id, a]));

describe('서버 접속 — 계층 지정 화면 도우미(v3.24)', () => {
  it('계정 종류 글자 — 예전 계정은 Linux', () => {
    expect(accountKindText(accounts[0])).toBe('Linux');
    expect(accountKindText(accounts[1])).toBe('Windows AD');
    expect(accountKindText({ os: 'windows', logon: 'local' })).toBe('Windows 로컬');
    expect(accountKindText(accounts[2])).toBe('Linux');
    expect(accountKindText(null)).toBe('—');
  });
  it('노드 계정 — OS 단계가 이기고 · 법인 단계는 계열이 같을 때만 · 못 읽으면 unknown(없음과 다르다)', () => {
    const assign = [{ corp: 'vcA', level: 'all', account: 'a_000000000001', auth: '' }, { corp: 'vcA', level: 'windows', account: 'a_000000000002', auth: 'password' }];
    expect(nodeAccount({ corp: 'vcA' }, assign, accById).state).toBe('set');
    expect(nodeAccount({ corp: 'vcA', os: 'linux' }, assign, accById)).toMatchObject({ state: 'inherit', level: 'all' });
    expect(nodeAccount({ corp: 'vcA', os: 'windows' }, assign, accById)).toMatchObject({ state: 'set', level: 'windows' });
    expect(nodeAccount({ corp: 'vcA', os: 'none' }, assign, accById)).toMatchObject({ state: 'inherit', level: 'all' });
    // 법인 단계가 Windows 계정이면 Linux · 미지정 노드에는 닿지 않는다
    const winAll = [{ corp: 'vcA', level: 'all', account: 'a_000000000002' }];
    expect(nodeAccount({ corp: 'vcA', os: 'linux' }, winAll, accById)).toMatchObject({ state: 'empty', blockedByOs: true });
    expect(nodeAccount({ corp: 'vcA', os: 'none' }, winAll, accById).state).toBe('empty');
    expect(nodeAccount({ corp: 'vcA', os: 'windows' }, winAll, accById).state).toBe('inherit');
    expect(nodeAccount({ corp: 'vcA' }, null, accById).state).toBe('unknown');
    expect(assignOf(null, 'vcA', 'all')).toBeUndefined();
    expect(assignOf([], 'vcA', 'all')).toBeNull();
  });
  it('트리 — 법인마다 Linux · Windows · OS 미지정 노드 · 잎은 앞 N대 + 더', () => {
    const servers = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, name: `kr-${i}`, vcenterId: 'vcA', os: i < 6 ? 'linux' : '' }));
    const tree = buildHierTree({ corps: [{ id: 'vcA' }], servers, assign: [], accounts }, { maxLeaves: 5 });
    expect(tree.map((n) => n.id)).toEqual(['corp:vcA', 'os:vcA:linux', 'os:vcA:windows', 'os:vcA:none']);
    const lin = tree.find((n) => n.id === 'os:vcA:linux');
    expect(lin.count).toBe(6); expect(lin.leaves).toHaveLength(5); expect(lin.more).toBe(1);
    expect(tree.find((n) => n.id === 'os:vcA:none').count).toBe(1);
    expect(tree[0].state).toBe('empty');
    expect(buildHierTree({ corps: [{ id: 'vcA' }], servers, assign: null, accounts })[0].state).toBe('unknown');
  });
  it('서버 출처 글자 — 따로 정함 · 물려받음 · 승인 대기(주소 바뀜 포함) · OS 다름 · 미설정 · 엣지', () => {
    expect(serverSourceText({ source: 'own' }).label).toBe('따로 정함');
    expect(serverSourceText({ source: 'os' }).label).toBe('OS 종류에서 물려받음');
    expect(serverSourceText({ source: 'corp' }).label).toBe('법인에서 물려받음');
    expect(serverSourceText({ source: 'none', pending: true }).label).toBe('승인 대기');
    expect(serverSourceText({ source: 'none', pending: true, inheritStale: true }).label).toContain('바뀜');
    expect(serverSourceText({ source: 'none', mismatch: true }).label).toBe('법인 계정 OS 다름');
    expect(serverSourceText({ source: 'none' })).toMatchObject({ label: '미설정', tone: 'bad' });
    expect(serverSourceText({ source: 'own', agent: 'edge-kr' }).label).toBe('엣지에서 정함');
  });
  // 키볼트 단계 2 점검(재현): 구분 전체 계정(mon)으로 실제 로그인하는 서버를 ‘미설정 — 접속하지 않습니다’ 라고 했고, 머리 숫자에서 그 서버들이 어느 칸에도 없었다
  const srv = (source, code = '', x = {}) => ({ id: `${source}${code}`, source, access: { code, source, who: 'mon', name: '' }, ...x });
  it('구분 전체 · 사용자 구분 계정으로 붙는 서버는 물려받음이다 · 모르는 출처는 ‘미설정’ 이 아니라 ‘모름’', () => {
    expect(serverSourceText(srv('base'))).toMatchObject({ label: '구분 전체에서 물려받음', tone: 'ok' }); expect(serverSourceText(srv('kind'))).toMatchObject({ label: '사용자 구분에서 물려받음', tone: 'ok' });
    expect(serverSourceText({ source: 'base' }).label).toBe('구분 전체에서 물려받음'); expect(serverSourceText({ source: 'someday' }).label).toBe('모름');
    for (const s of ['own', 'os', 'corp', 'kind', 'base']) expect(serverSourceText(srv(s)).block).toBe(undefined);
  });
  it('계정은 정해져 있는데 지금 붙을 수 없으면 까닭을 함께 말한다 · 정하지 못한 까닭은 ‘미설정’ 이 아니다', () => {
    expect(serverSourceText(srv('base', 'account-stopped'))).toMatchObject({ label: '구분 전체에서 물려받음', block: { chip: '정지', tone: 'bad' } });
    expect(serverSourceText(srv('own', 'vault-value-lost')).block.chip).toBe('접속 안 함');
    expect(serverSourceText(srv('none', 'kind-missing'))).toMatchObject({ label: '접속 안 함', tone: 'bad' }); expect(serverSourceText(srv('none', 'kind-missing')).title).toContain('구분이 키볼트에 없습니다');
    expect(serverSourceText(srv('none', 'not-configured')).label).toBe('미설정'); expect(serverSourceText(srv('none', 'inherit-pending', { pending: true })).label).toBe('승인 대기'); expect(serverSourceText(srv('none', 'inherit-pending')).label).toBe('승인 대기');
  });
  it('이 화면은 기능을 정하지 않고 묻는다 — ‘쓸 수 있는 기능’ 의 코드로 막혔다고 하지 않는다 · 엣지 서버는 말하지 않는다', () => {
    for (const code of ['account-feature', 'key-feature', 'kind-feature']) expect(serverSourceText(srv('base', code)).block).toBe(undefined);
    expect(serverSourceText(srv('own', 'vault-value-lost', { agent: 'e1' }))).toMatchObject({ label: '엣지에서 정함' }); expect(serverSourceText(srv('own', 'vault-value-lost', { agent: 'e1' })).block).toBe(undefined);
  });
  it('머리 숫자 — 한 대는 한 칸 · 합이 전체 대수와 같다', () => {
    const list = [srv('base'), srv('kind'), srv('os'), srv('corp', 'account-stopped'), srv('own'), srv('own', 'vault-value-lost'), srv('none', 'inherit-pending', { pending: true }), srv('none', 'not-configured'), srv('none', 'kind-missing'), srv('someday'), srv('own', '', { agent: 'e1' }), { source: 'none' }, { source: 'none', pending: true }];
    const n = sourceCounts(list); expect(n).toEqual({ inherit: 4, own: 2, pending: 2, none: 2, other: 2, edge: 1, stuck: { inherit: 1, own: 1, part: 0 } });
    expect(n.inherit + n.own + n.pending + n.none + n.other + n.edge).toBe(list.length); expect(sourceCounts(undefined).none).toBe(0);
  });
  it('트리 잎의 짧은 글 — 240px 에서 꺾이지 않게 · 예전 단계의 글은 그대로', () => {
    expect([srv('base'), srv('kind', 'account-stopped'), srv('os'), srv('os', 'account-stopped'), srv('own', 'vault-value-lost'), srv('none', 'not-configured')].map(leafText)).toEqual(['구분 전체', '사용자 구분 · 정지', 'OS 종류에서 물려받음', 'OS 종류 · 정지', '따로 정함 · 접속 안 함', '미설정']);
  });
  it('이 단계의 승인 대기 · 이 계정을 물려받는 서버 · 키볼트 링크', () => {
    expect([{ pending: true }, { pending: true, level: 'linux' }, { pending: true, level: 'all' }, { pending: true, level: 'base' }, { pending: true, level: 'kind' }, { level: 'linux' }, null].map(waitsHere)).toEqual([true, true, true, false, false, false, false]);
    expect([srv('os', '', { accountId: 'a' }), srv('own', '', { accountId: 'a' }), srv('corp', '', { accountId: 'b' }), srv('os', '', { accountId: 'a', agent: 'e' })].map((s) => inheritsAccount(s, 'a'))).toEqual([true, false, false, false]);
    expect([srv('base'), srv('kind', 'account-stopped'), srv('none', 'inherit-pending', { pending: true, level: 'base' }), srv('none', 'kind-missing'), srv('os'), srv('own'), srv('none', 'inherit-pending', { pending: true, level: 'linux' }), srv('base', '', { agent: 'e' })].map(vaultLinkText)).toEqual(['키볼트에서 보기', '키볼트에서 보기', '키볼트에서 승인', '키볼트에서 보기', '', '', '', '']);
  });
  it('정지 · 비밀번호 나이 — 모르는 값은 0 이 아니다', () => {
    expect(accountStopText(null)).toBeNull();
    expect(accountStopText({ current: true }).tone).toBe('bad');
    expect(accountStopText({ current: false }).tone).toBe('muted');
    expect(accountStopText({ unreadable: true }).label).toContain('모름');
    expect(passwordAgeText({ hasPassword: false })).toBe('저장하지 않음'); expect(passwordAgeText({ hasPassword: false, passwordLost: true })).toBe('풀지 못함');
    expect(passwordAgeText({ hasPassword: true, pwAgeDays: null })).toBe('등록 시각 모름');
    expect(passwordAgeText({ hasPassword: true, pwAgeDays: 0 })).toBe('0일 전 등록');
    expect(passwordAgeText({ hasPassword: true, pwAgeDays: 88, rotateDue: true })).toContain('지났습니다');
    const now = Date.UTC(2026, 10, 1);
    expect(passwordAgeText({ hasPassword: true, pwAgeDays: 3, rotateBy: now + 5 * 86_400_000 }, now)).toBe('3일 전 등록 · 교체 예정 5일 뒤');
  });
  it('지정할 수 있는 계정 · 노드 서버 · 로그인 이름 미리 보기', () => {
    expect(assignableAccounts(accounts, 'vcA', 'windows').map((a) => a.name)).toEqual(['kr-ad']);
    expect(assignableAccounts(accounts, 'vcA', 'linux').map((a) => a.name)).toEqual(['kr-linux', 'any-old']);
    expect(assignableAccounts(accounts, 'vcA', 'all').map((a) => a.name)).toEqual(['kr-linux', 'kr-ad', 'any-old']);
    const servers = [{ id: '1', vcenterId: 'vcA', os: 'linux' }, { id: '2', vcenterId: 'vcA' }, { id: '3', vcenterId: 'vcB', os: 'linux' }];
    expect(serversOfNode(servers, { kind: 'corp', corp: 'vcA' }).map((s) => s.id)).toEqual(['1', '2']);
    expect(serversOfNode(servers, { kind: 'os', corp: 'vcA', os: 'none' }).map((s) => s.id)).toEqual(['2']);
    expect(loginNamePreview({ os: 'windows', logon: 'ad', domain: 'corp.example', username: 'svc' })).toBe('svc@corp.example');
    expect(loginNamePreview({ os: 'windows', logon: 'ad', domain: 'corp', username: 'svc' })).toBe('CORP\\svc');
    expect(loginNamePreview({ os: 'linux', username: 'root' })).toBe('root');
  });
});

describe('3회차 F2 — 정지 사유', () => {
  it('비밀번호를 보낸 뒤 판정 시한이 연달아 건 정지는 ‘거부’ 로 말하지 않는다', () => {
    expect(accountStopText({ current: true, cause: 'timeout' }).label).toBe('로그인 판정 시한 연달음 — 정지 중');
    expect(accountStopText({ current: true }).label).toBe('로그인 거부 — 정지 중');
  });
  it('한 서버의 거부 — 다른 서버로 확인한 정지는 두 서버를 말하고, 그 서버만 멈춘 것은 정지와 다르게 말한다', () => {
    const two = accountStopText({ current: true, first: 's-1', server: 's-2' }); expect(two.label).toBe('로그인 거부 — 정지 중'); expect(two.title).toMatch(/^s-1 에서 .*다른 서버\(s-2\)로 한 번 더 확인했는데 그 서버도 거부/);
    const mute = accountStopText({ current: true, cause: 'timeout', first: 's-1', server: 's-2' }); expect(mute.label).toBe('로그인 거부 · 확인 못 함 — 정지 중'); expect(mute.title).toMatch(/판정을 받지 못했습니다/); expect(accountStopText({ current: true, cause: 'timeout' }).title).toMatch(/거부를 본 것은 아닙니다/); expect(accountStopText({ current: true }).title).toBeUndefined();
    for (const x of [null, undefined, {}, { n: 0 }, { n: 'x' }]) expect(accountRefusedText(x)).toBeNull();
    const r = accountRefusedText({ n: 1234, names: ['a', 'b'], at: 1 }); expect(r.label).toBe('거부한 서버 1,234대'); expect(r.names).toBe('a · b 외 1,232대'); expect(r.tone).toBe('warn'); expect(r.title).toMatch(/나머지 서버는 그대로 수집/);
    const w = accountRefusedText({ n: 1, names: ['a'], at: 1 }, true); expect(w.label).toBe('거부한 서버 1대'); expect(w.names).toBe('a'); expect(w.title).toMatch(/지금은 계정이 멈춰 있어/); expect(w.title).not.toMatch(/그대로 수집/);
    expect(serverRefused({ refused: false })).toBeNull(); expect(serverRefused(null)).toBeNull(); const [one, own] = [serverRefused({ refused: true }), serverRefused({ refused: true, split: 'own' })]; expect(one.label).toBe('공통 계정을 거부함'); expect(one.title).toMatch(/한 대로 다시 확인/); expect(own.label).toBe(one.label); expect(own.title).toMatch(/공통 비밀번호와 같아.*연결 시험/); expect(own.title).not.toMatch(/한 대로 다시 확인/);
    for (const t of [r.title, w.title, two.title, mute.title, one.title, own.title]) expect(t).not.toMatch(/`/);
    expect(verifiedText({ server: 's-1', rejoined: true }, 'kr')).toBe('kr — s-1 에서 로그인됨 · 이 서버가 거부했던 기록을 지웠습니다.'); expect(verifiedText({ server: 's-1', resumed: true }, 'kr')).toBe('kr — s-1 에서 로그인됨 · 계정 정지를 풀었습니다.');
  });
});

describe('서버 접속 — 계정 계층 · 공통 계정 화면 규약(소스)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const HERE = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.join(HERE, 'ServerAccessHier.jsx'), 'utf8');
  it('쓰기는 전부 must() 로 감싼다(ok:false 를 성공으로 그리지 않게 — E-H1) · DELETE 의 OTP 는 쿼리로', () => {
    const calls = [...src.matchAll(/await (postJson|putJson|delJson)\(/g)].length;
    const wrapped = [...src.matchAll(/must\(await (postJson|putJson|delJson)\(/g)].length;
    expect(calls).toBeGreaterThan(5);
    expect(wrapped).toBe(calls);
    for (const m of src.matchAll(/delJson\(`([^`]*)`/g)) expect(m[1]).toMatch(/\?otp=\$\{encodeURIComponent\(code\)\}/);
  });
  it('비밀번호는 보내기만 — 응답에서 비밀번호를 그리지 않는다 · OTP 는 동작마다 비운다 · 날 select 금지', () => {
    expect(src).not.toMatch(/r\.account\.password|\ba\.password\b|resp\.password|stop\.password/);
    // 2회차 W2-4: OTP 는 동작마다 비운다 — need-verify(OTP 앞 판정 · OTP 를 쓰지 않음)만 남긴다
    expect((src.match(/finally \{ setBusy\(''\); if \(!keepOtp\) setOtp\(''\); \}/g) || []).length).toBe(2);
    expect((src.match(/keepOtp = true;/g) || []).length).toBe(2);
    expect(src).not.toMatch(/keepOtp = true[^\n]*\n[^\n]*\n[^\n]*code !== 'need-verify'/);
    expect(src).not.toMatch(/<select\b/);
    expect(src).not.toMatch(/text-transform/);
  });
  it('점검 1회차 W1 · S2 — 공통 계정 기능 0개는 저장 단추를 막는다(키 폼과 같이) · 지우기에도 확인할 서버를 고른다', async () => {
    expect(src).toMatch(/!featuresChosen\(form\.features\) \|\| !!busy\} onClick=\{save\}/);
    expect(src).toMatch(/na\.state === 'set' && verifyFor === 'clear' && verifyCands && verifyCands\.length > 0/);
    // 2회차 W2-1: 확인 대상을 화면이 지어내지 않는다 — 지정 폼은 서버 후보만 · 승인 막대는 고른 서버만
    expect(src).toMatch(/const verifyChoices = verifyFor === 'assign' && verifyCands \? verifyCands : \[\];/);
    expect(src).toMatch(/const approveChoices = verifyFor === 'approve' && verifyCands \? verifyCands : pickedList\.map/);
    expect(src).not.toMatch(/inheritApproved && !s\.ownCred\)\.map\(\(s\) => \(\{ id: s\.id, name: s\.name \}\)\)/);
    // 3회차 R3-W2 · W3: 확인 서버 · 후보는 받은 흐름(지정 · 지우기 · 승인) 하나에만 — 취소 · 성공 · 노드 바꾸기에 지운다
    expect(src).toMatch(/const vidFor = \(flow\) => \(verifyFor === flow \? verifyId : ''\);/);
    expect(src).toMatch(/verifyServerId: vidFor\(clear \? 'clear' : 'assign'\)/);
    expect(src).toMatch(/verifyServerId: vidFor\('approve'\)/);
    expect(src).not.toMatch(/verifyServerId: verifyId/);
    expect((src.match(/clearVerify\(\)/g) || []).length).toBeGreaterThanOrEqual(5);
    // 3회차 R3-W5: 공통 계정 폼의 확인 목록도 서버 후보만
    expect(src).not.toMatch(/form\.cands \|\| usersOfForm/);
    // 4회차 R4-W3: 승인 막대에서 고르면 다른 흐름의 후보를 비운다 · R4-W4 정지 칩에 설명(title)
    expect(src).toMatch(/if \(verifyFor !== 'approve'\) setVerifyCands\(null\);/);
    expect(src).toMatch(/<Chip tone=\{curStop\.tone\} title=\{curStop\.title\}>/);
    expect(src).toMatch(/<Chip tone=\{stp\.tone\} title=\{stp\.title\}>/);
    // 4회차 R4-W2: 변경 기록의 계정 정지 · 풀기 사건은 서버 사유(detail)를 함께
    const settings = fs.readFileSync(path.join(HERE, 'SshAccessSettings.jsx'), 'utf8');
    expect(settings).toMatch(/startsWith\('account-'\) && e\.kind !== 'account-changed-outside' && e\.detail/);
    const { EVENT_TEXT } = await import('./sshAccessText.js'); for (const k of ['account-refused', 'account-refused-cleared', 'account-stopped', 'account-resumed']) expect(EVENT_TEXT[k]).toBeTruthy();
  });
  it('공용 조각을 쓴다(두 벌 금지) — must · Chip · Otp · FeaturePicker 는 sshAccessParts.jsx', () => {
    expect(src).toMatch(/from '\.\/sshAccessParts\.jsx'/);
    expect(src).not.toMatch(/^function must\(|^const Chip =|^const Otp =|^function FeaturePicker\(/m);
  });

  it('교체 예정일 입력값 — 서버가 UTC 자정으로 저장한 날짜를 같은 달력 날짜로(시간대와 무관) · 못 읽으면 빈 값', () => {
    expect(rotateByInput(Date.parse('2026-11-10T00:00:00Z'))).toBe('2026-11-10');
    expect(rotateByInput(null)).toBe(''); expect(rotateByInput('x')).toBe(''); expect(rotateByInput(0)).toBe('');
  });
});
