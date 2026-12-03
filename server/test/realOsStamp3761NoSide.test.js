import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 DB · JSON 을 쓴다
// 옆 파일 없음 판(v3.76.1 반증 12회차 D1): realOsStamp3761.test.js 전체를 바닥 옆 파일(os-inventory.json.floor) 자리를 막은 채 한 번 더 돈다.
//   옆 파일은 JSON 모드 적재와 DB 를 열 때 모두 바닥을 올려, 그것이 없을 때 결과를 지키는 장치(다시 매기기 · 믿음 · 파일 레코드 · 수정 시각 · 첫 레코드 칸 · 삭제 표지 메타 바닥)를
//   시험에서 가렸다(변이가 살아남았다). 옆 파일이 없는 기동은 운영에서 생긴다 — 쓰기 실패 · 옆 파일 없이 복원한 JSON · v3.76.0 이하가 쓴 파일 · 일반 파일이 아님.
process.env.OS_TEST_NO_SIDE = '1';
await import('./realOsStamp3761.test.js');
