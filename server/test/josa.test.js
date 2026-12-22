/** 조사 붙이기 — 서버와 화면이 같은 이름에 같은 조사를 붙인다(두 벌이라 같은 입력으로 맞춘다). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/util/josa.js';
import * as W from '../../web/src/views/tools/svcTree/svcSetText.js';

const NAMES = ['', '-', '운영', '결제 서비스', '물류', '서울', '07.Proxy', '10.Backup', '02.DB', 'VDI', 'HTML', 'File', 'Time', 'Machine', 'Web', 'Network', 'Stack', 'Ring', 'Storage', '1', '3', '6', '7', '10', '2020', 'DB (예비)', '가'.repeat(500), 'A'.repeat(5000)];
test('이름마다 화면과 같은 조사', () => {
  for (const n of NAMES) for (const [a, b] of [['이', '가'], ['을', '를'], ['은', '는'], ['과', '와'], ['으로', '로']]) assert.equal(S.q(n, a, b), W.q(n, a, b), `${n.slice(0, 20)} ${a}/${b}`);
});
test('한글 받침 · ㄹ 받침의 으로/로 · 숫자 · 영문', () => {
  assert.equal(S.q('운영', '이', '가'), '‘운영’ 이'); assert.equal(S.q('물류', '이', '가'), '‘물류’ 가'); assert.equal(S.q('서울', '으로', '로'), '‘서울’ 로'); assert.equal(S.q('운영', '으로', '로'), '‘운영’ 으로');
  assert.equal(S.q('07.Proxy', '이', '가'), '‘07.Proxy’ 가'); assert.equal(S.q('10.Backup', '이', '가'), '‘10.Backup’ 이'); assert.equal(S.q('Zone 1', '으로', '로'), '‘Zone 1’ 로'); assert.equal(S.q('Zone 3', '이', '가'), '‘Zone 3’ 이');
});
