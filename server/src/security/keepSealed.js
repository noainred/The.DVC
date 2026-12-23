/**
 * keepSealed.js — **지금 키로 못 연 비밀번호의 암호문을 저장이 지우지 않게 한다**(파일을 통째로 다시 쓰는 등록부의 쓰기 직전).
 *
 * 왜: 봉인을 못 열면 메모리에는 빈 값이 들어가고(`openSecret` — 봉인문을 비밀번호로 쓰지 않으려고), 등록부는 파일을 통째로 다시 쓴다. 그래서 키가 바뀐 설치에서는
 *   한 대만 고친 저장이 나머지 암호문을 모두 빈 값으로 바꿨고, 원래 키를 되돌려도 살아나지 않았다(재현 — 법인 엣지의 iDRAC 비밀번호 70개가 1개로).
 *   ‘키가 바뀌었는가’ 를 먼저 판정해 막는 길(keyvault/own.js fileSealRefusal)만으로는 부족하다: 다른 키로 저장된 값이 많아지면 같은 키라고 답하고, 묻지 않는 저장도 많다.
 *
 * 규칙(secretVault.js sealSecretsDeep 의 기록 — ‘근사 문맥으로 되돌려 쓰던’ 옛 판이 엉뚱한 항목에 옛 비밀을 붙였다):
 *  · 어느 칸이 어느 항목의 것인지는 **등록부가 직접 말한다**(slots) — 위치나 이름으로 짐작하지 않는다.
 *  · 새 내용의 그 칸이 비어 있고, 항목 id 와 접속처 · 계정(same)이 **글자까지 같고**, 지금 키로 **못 여는** 값일 때만 남긴다. 사람이 새 값을 넣었거나 주소 · 계정을 바꿨거나 항목을 지웠으면 버린다(util/secretCarry.js 와 같은 규칙).
 *  · 여는 데 성공하는 값이 새 내용에서 비어 있으면 누군가 지운 것이다 — 되살리지 않는다.
 *  · 키를 정말 잃었다고 확정했으면(SECRETS_KEY_LOST=true) 남기지 않는다.
 * 메모리에는 넣지 않는다 — 접속에 쓰이는 값은 계속 빈 값이다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isSealed, openIfKeyReady, keyLostConfirmed } from './secretVault.js';

const blank = (x) => x.box[x.field] == null || x.box[x.field] === '';
const idOf = (x) => `${x.id}\n${x.field}\n${x.same}`;

/**
 * @param {string} file 곧 덮어쓸 파일
 * @param {object} data 쓸 내용(평문 — sealSecretsDeep 에 넣기 전). 고치지 않는다
 * @param {(data:object)=>Iterable<{id:string, same:string, box:object, field:string}>} slots 비밀 칸 하나마다 — id 항목 · same 접속처와 계정 · box[field] 값이 있는 자리. 옛 파일에 같은 항목의 사본이 둘일 수 있으면 로더와 같은 함수로 먼저 합쳐서 낸다(central/agentGpuGuestConfig.js)
 * @returns {object} 쓸 내용 — 남길 암호문이 없으면 data 그대로, 있으면 그 칸에 원래 암호문을 넣은 복사본(봉인은 이미 봉인된 값을 건드리지 않는다)
 */
export function keepLostSeals(file, data, slots) {
  if (keyLostConfirmed()) return data;
  const want = new Set(); for (const x of slots(data)) if (blank(x)) want.add(idOf(x));
  if (!want.size) return data;   // 대부분의 저장은 여기서 끝난다 — 파일을 다시 읽지 않는다
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e?.code === 'ENOENT') return data;
    // 있는데 못 읽었다 — 남길 암호문이 있는지 모르는 채 덮지 않는다. 등록부의 로더는 수정 시각만 보고 캐시를 써서 권한만 바뀐 것을 모른다(재현 — 저장은 성공했다고 하고 암호문은 모두 빈 값이 됐다)
    throw Object.assign(new Error(`${path.basename(file)} 을 읽지 못해(${e?.code || '오류'}) 저장하지 않았습니다 — 비밀번호가 비어 있는 항목이 있는데, 풀지 못한 값이 파일에 남아 있는지 확인할 수 없습니다. 파일 권한과 디스크를 확인하세요.`), { code: 'registry-unreadable', status: 503 });
  }
  if (!text.includes('enc$1$')) return data;
  let old; try { old = JSON.parse(text); } catch { return data; }   // 손상 — 로더가 보존본으로 옮긴다
  const keep = new Map();
  for (const x of slots(old)) { const v = x.box[x.field]; const k = idOf(x); if (isSealed(v) && want.has(k) && openIfKeyReady(v) == null) keep.set(k, v); }
  if (!keep.size) return data;
  const out = structuredClone(data);
  for (const x of slots(out)) if (blank(x) && keep.has(idOf(x))) x.box[x.field] = keep.get(idOf(x));
  return out;
}
