#!/usr/bin/env node
/**
 * scripts/bareos-bundle-check.mjs — Bareos 완전 설치 번들 산출물 점검(받는 쪽 규칙 · 서명 전). **CI(bareos-bundle 워크플로)의 두 잡이 실행한다.**
 *
 *   node scripts/bareos-bundle-check.mjs --dist <dir>
 *
 * - 폴더에 본체(bareos-bundle-<BV>.tar.gz)와 내용 목록(bareos-bundle-<BV>.json) **두 일반 파일만** 있어야 한다(서명 스크립트 · 코드 · 심링크 · 미리 만든
 *   manifest · 포인터가 섞이면 실패). 판(BV)은 **파일 이름에서 다시 구해** VERSION_RE 로 본다 · 내용 목록은 받는 쪽 normContents 를 지나야 한다
 *   (판정은 scripts/bareos-bundle-sign.mjs inspectDist strict — 서명 스크립트도 키를 읽기 전에 같은 함수를 부른다).
 * - 통과하면 내용 요약을 출력하고, GITHUB_OUTPUT 이 있으면 `version=<BV>` 를 적는다 — publish 잡의 서명 · 게시 단계는 이 값을 **env 로** 받는다
 *   (build 잡의 출력값을 믿지 않는다 · run 안에 `${{ }}` 로 끼우지 않는다).
 * - 산출물에서 아무것도 실행하지 않는다(읽기만).
 * - 출력은 **고정 머리말로 시작하는 한 줄**이고 믿지 않는 값은 oneLine(제어 · 줄 구분 문자 이스케이프)을 지난다 — 빌드 잡이 정한 이름 · version 원문이
 *   publish 잡 로그에서 워크플로 명령 줄(`::add-mask::` 등)을 만들지 못하게(반증 4 · 시험 bareosBundleJobSplit ⑦).
 */
import fs from 'node:fs';
import { inspectDist, oneLine } from './bareos-bundle-sign.mjs';

const a = process.argv.slice(2);
const i = a.indexOf('--dist');
const dist = i >= 0 ? a[i + 1] : undefined;
try {
  const r = inspectDist({ dist, strict: true });
  const c = r.contents.doc;
  console.log(`번들 내용: ${oneLine(JSON.stringify({
    version: r.version, bareos: c.bareosVersion, postgresql: c.postgresqlVersion, install: c.install, pyvmomi: c.pyvmomi.versions, vddk: c.vddk,
    packages: c.packages.length, tarBytes: r.tar.size, contentsBytes: r.contents.size,
  }))}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${r.version}\n`);
} catch (e) {
  console.error(`번들 산출물 점검 실패 — ${oneLine(String(e?.message || e))}`);
  process.exit(1);
}
