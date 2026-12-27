/**
 * scripts/obsidian/tools-json.mjs — 저장소의 기능 목록(코드 파일)을 JSON 으로 뽑아 표준 출력에 쓴다.
 * update.sh 가 Node 권한 모드로 **저장소 폴더만 읽게** 돌린다 — main 의 코드가 실행되는 유일한 단계라, 대화 기록 · 볼트에 손이 닿지 않게 떼어 둔다.
 *
 * 사용: node tools-json.mjs --src <저장소>
 */
import path from 'node:path';
import { arg } from './cli.mjs';
import { loadTools } from './sources.mjs';

const plain = (x) => JSON.parse(JSON.stringify(x));
process.stdout.write(JSON.stringify(plain(await loadTools(path.resolve(arg('src') || '.')))));
