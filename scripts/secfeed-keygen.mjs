#!/usr/bin/env node
/**
 * scripts/secfeed-keygen.mjs — 보안 자료 꾸러미 **전용** 서명 키(Ed25519) 만들기(v3.79). **사용자가 자기 PC 에서 직접 실행한다.**
 * (자동화 · CI · Claude 는 이 스크립트를 실행하지 않는다 — 개인키는 배포 담당자만 갖는다. scripts/release-keygen.mjs 와 같은 규칙.)
 *
 *   node scripts/secfeed-keygen.mjs [--out-dir <폴더>] [--note "설명"] [--add-to server/src/secfeed/secfeed-signing-keys.json]
 *
 * 포탈 릴리스 키(RELEASE_SIGNING_KEY)와 **다른 키**여야 한다 — 꾸러미를 만드는 예약 실행이 포탈 업그레이드를 서명할 수 있는 키를 쥐지 않게
 * (설계 docs/design/secfeed-bundle/README.md 결정 8 · §9 S-01). 포탈은 두 목록에 같은 키가 있으면 꾸러미를 받지 않는다.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { keyIdOf, spkiBase64Of } from '../server/src/upgrade/signatureCore.js';
import { insideGitTree, addPublicKeyEntry, addToIssue } from './release-keygen.mjs';

/** 서명 비밀을 두는 GitHub Environment — 배포 브랜치 규칙 = main 만(점검 A1-02 · 워크플로 publish 잡의 environment 와 같다). */
export const SECFEED_ENVIRONMENT = 'secfeed-publish';

export const DEFAULT_OUT_DIR = path.join(os.homedir(), '.vmware-portal-secfeed-keys');

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--out-dir', '--note', '--add-to'].includes(a)) { o[a.slice(2)] = argv[i + 1]; i++; } else if (a === '-h' || a === '--help') o.help = true; else o.unknown = a;
  }
  return o;
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help || o.unknown) {
    console.log('사용법: node scripts/secfeed-keygen.mjs [--out-dir <폴더>] [--note "설명"] [--add-to server/src/secfeed/secfeed-signing-keys.json]');
    process.exit(o.unknown ? 1 : 0);
  }
  const outDir = path.resolve(o['out-dir'] || DEFAULT_OUT_DIR);
  // 생성 **전에** 대상을 검사한다 — 릴리스 키 목록 등 다른 파일이면 키를 만들지 않는다(점검 A1-03)
  const addIssue = addToIssue(o['add-to'], 'secfeed');
  if (addIssue) { console.error(addIssue); process.exit(1); }
  const repo = insideGitTree(outDir);
  if (repo) { console.error(`개인키를 git 작업 트리(${repo}) 안에 쓰지 않습니다 — 저장소 밖 폴더를 --out-dir 로 지정하세요.`); process.exit(1); }
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const keyId = keyIdOf(publicKey);
  const file = path.join(outDir, `secfeed-signing-${keyId.slice('ed25519:'.length)}.key.pem`);
  fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  const entry = { keyId, publicKey: spkiBase64Of(publicKey), addedAt: new Date().toISOString().slice(0, 10), note: String(o.note || '보안 자료 꾸러미 전용').slice(0, 200), revoked: false };
  console.log(`✓ 꾸러미 전용 키 생성: ${keyId}`);
  console.log(`  개인키 파일(0600, 화면에 출력하지 않음): ${file}`);
  console.log('  공개키 항목(server/src/secfeed/secfeed-signing-keys.json 의 keys 에 추가):');
  console.log(JSON.stringify(entry, null, 2).split('\n').map((l) => `    ${l}`).join('\n'));
  if (o['add-to']) { addPublicKeyEntry(path.resolve(o['add-to']), entry); console.log(`  → ${o['add-to']} 에 공개키를 추가했습니다(커밋 · PR 하세요 — 포탈 릴리스로 나가야 포탈이 믿습니다).`); }
  console.log('\n다음 할 일:');
  console.log('  1) 공개키 항목을 server/src/secfeed/secfeed-signing-keys.json 에 넣어 PR → 포탈 릴리스(설치된 포탈이 그 판으로 올라간 뒤부터 꾸러미를 받는다).');
  console.log(`  2) GitHub › Settings › Environments 에 '${SECFEED_ENVIRONMENT}' 를 만들고 Deployment branches 를 'Selected branches' → main 하나로 제한`);
  console.log(`     (저장소 비밀은 어느 브랜치의 워크플로든 읽을 수 있다 — Environment 비밀은 그 브랜치 규칙을 지난 잡만 읽는다).`);
  console.log(`  3) 그 Environment 의 비밀 SECFEED_SIGNING_KEY 로 개인키 파일 내용을 등록`);
  console.log(`     (gh CLI: gh secret set SECFEED_SIGNING_KEY --env ${SECFEED_ENVIRONMENT} < "${file}"). ⚠ RELEASE_SIGNING_KEY 와 다른 비밀이다 · 저장소 비밀(Actions)에는 두지 않는다.`);
  console.log('  4) 개인키 파일을 오프라인 매체에 백업하고, 등록 · 백업이 끝나면 이 PC 에서 지우는 것을 권장합니다.');
}

const realOf = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const isMain = !!process.argv[1] && realOf(process.argv[1]) === realOf(fileURLToPath(import.meta.url));
if (isMain) main();
