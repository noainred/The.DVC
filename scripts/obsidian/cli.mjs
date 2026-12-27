/** scripts/obsidian/cli.mjs — 명령줄 옵션(`--이름 값` · `--이름`) 읽기. 이 폴더의 도구가 함께 쓴다. */
const argv = process.argv.slice(2);
/** 옵션의 값. 같은 옵션이 여럿이면 첫 값, 없으면 ''. */
export const arg = (k) => args(k)[0] || '';
export const args = (k) => argv.flatMap((a, i) => (a === `--${k}` && argv[i + 1] !== undefined ? [argv[i + 1]] : []));
export const flag = (k) => argv.includes(`--${k}`);
