/**
 * 이 모듈이 **진입(entry)으로 실행됐는가** — ESM 의 `require.main === module` 판정 하나. 쓰는 법: `if (isMainModule(import.meta)) main();`
 *
 * 왜 하나로(rma 진입 결함 — 재현): `process.argv[1]` 과 `import.meta.url` 을 견주는 판정이 15곳에 서로 다른 꼴로 복제돼 있었고(그중 8곳이 경로 문자열만 견줬다), 문자열만
 * 견주던 곳(`rma/agent.js` 등)은 설치 폴더(또는 그 위 — 예 /opt/<prefix>)나 파일이 심볼릭 링크면 main 을 부르지 않고 **출력 없이 끝 코드 0** 으로
 * 끝났다 — Node 는 진입 모듈의 import.meta.url 을 실제 경로로 풀지만 argv[1] 은 풀지 않는다. systemd 단위(Restart=always)는 뜨고 끝나기를
 * 되풀이하고, 확인 도구에서 끝 코드 0 은 '통과' 다. 같은 결함을 OS 보안 서비스에서 먼저 고쳤다(ossec dbg1 a1 · 반증 R4 · T5) — 그 판정을 옮겼다.
 *
 * 판정:
 *  ① Node 가 `import.meta.main` 을 주면(22.18.0 부터 — 배포 런타임 22.23.5) **그 값**. Node 가 진입을 정한 결과라 링크 · 확장자 없이 부른 진입 ·
 *     `node -e` 로 불러오기만 한 경우(아래 남긴 것 ⓐ)를 모두 맞게 본다.
 *  ② 없으면(engines 하한 22.5 ~ 22.17) `isEntryPath` — argv[1] 을 **실제 경로(realpath)로** 견준다.
 * 헬퍼 밖에서 argv[1] · import.meta.main · require.main · process.mainModule 을 읽지 않는다 — `test/isMainModule.test.js` ④ 스윕이 막는다.
 *
 * 남긴 것(반증 M2 — 고치지 않음): ② 는 옛 Node 에서 Node 와 다르게 보는 꼴이 있다 — 폴더 진입(`node <폴더>` → index.js · package.json main)을
 * 진입이 아니라고(출력 없이 끝 코드 0), `node --import X X` · `node -e "import(X)" X` 를 진입이라고 본다. 그렇게 부르는 곳은 없다(grep — 단위 ExecStart ·
 * 런처 · 워크플로). 그래도 ②를 두는 까닭: engines 하한이 22.5.0(server/package.json)이고 런타임은 설치 패키지 재설치로만 바뀌어
 * (`util/runtimeCheck.js` securityFloor 주석) 22.18 미만 런타임 위에서 새 앱이 돌 수 있다. ①의 동작 변화: `node --import X X` 처럼 진입 파일을
 * 미리 불러오면 Node 의 답이 false 라 main 이 돌지 않는다(예전 경로 비교는 돌렸다 — 그렇게 부르는 곳 없음).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const realOrNull = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const realOf = (p) => realOrNull(p) ?? path.resolve(p);

/**
 * argv[1](진입 경로)이 selfUrl(모듈의 import.meta.url)과 같은 파일인가 — 실제 경로로 견준다. `import.meta.main` 이 없는 Node 의 판정이자 시험 대상.
 * 확장자 없이 부른 진입(`node …/service/main`): Node 는 main.js 를 돌리지만 argv[1] 에는 확장자가 없다(반증 R4: 출력 없이 끝 코드 0).
 * 그 이름의 파일이 없을 때만 '.js' 를 붙인 실제 경로를 견준다(정확히 이 파일일 때만 — 다른 파일을 진입으로 보지 않는다).
 * Node 는 확장자 없는 진입에 '.mjs' 를 붙여 찾지 않는다(실측 — MODULE_NOT_FOUND) — 그래서 '.js' 만 본다.
 * 남긴 것(반증 2회차 T5 — 이론 · ②에만 해당): ⓐ `node -e` 로 이 모듈을 불러오기만 하면서 첫 인자로 이 파일 경로를 주면 진입으로 본다 ·
 * ⓓ 확장자 없는 이름과 같은 이름의 폴더가 옆에 있으면 진입이 아니다. 제품 코드에 그렇게 부르는 곳이 없어(grep) 남겼다.
 */
export function isEntryPath(argv1, selfUrl) {
  if (!argv1 || typeof argv1 !== 'string') return false;
  let selfPath;
  try { selfPath = fileURLToPath(selfUrl); } catch { return false; }   // file: 가 아닌 URL(data: 등)은 진입 파일이 아니다
  const self = realOf(selfPath);
  const got = realOrNull(argv1);
  if (got != null) return got === self;
  const withJs = realOrNull(`${argv1}.js`);
  return withJs != null ? withJs === self : path.resolve(argv1) === self;
}

/** `isMainModule(import.meta)` — 모듈 자신의 import.meta 를 넘긴다(url 만 넘기면 ①을 쓸 수 없다). argv1 은 시험용. */
export function isMainModule(meta, argv1 = process.argv[1]) {
  if (typeof meta?.main === 'boolean') return meta.main;
  return isEntryPath(argv1, meta?.url);
}
