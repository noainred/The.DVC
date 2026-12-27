// 시험 도구 — 법인 목록(datacenters.json) · 키볼트 저장소(keyvault.db) · 서버 접속 상태 파일(ssh-access-state.json)을 읽지 못하게 만든다. 모두 되돌리는 함수를 준다.
import fs from 'node:fs';
import path from 'node:path';

/** 권한 오류 — 되돌리면 바로 다시 읽는다(제품은 30초마다 다시 본다). */
export async function breakDcList(dir) {
  const DC = await import('../src/datacenter/store.js'); const F = path.join(dir, 'datacenters.json'); const rd = fs.readFileSync; const op = fs.openSync;
  const bad = (f) => typeof f === 'string' && path.basename(f) === 'datacenters.json'; const boom = () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); };
  fs.readFileSync = (f, ...a) => (bad(f) ? boom() : rd(f, ...a)); fs.openSync = (f, ...a) => (bad(f) ? boom() : op(f, ...a)); const d = new Date(Date.now() + 5000); fs.utimesSync(F, d, d);
  return () => { fs.readFileSync = rd; fs.openSync = op; const good = fs.readFileSync(F); DC.resetDatacenters(); fs.writeFileSync(F, good); };
}
/** 손상 — 파일을 쓰레기로 바꾸고 다시 연 것처럼 한다. */
export async function breakVault(dir) {
  const [VDB, A] = await Promise.all([import('../src/keyvault/db.js'), import('../src/keyvault/accounts.js')]); const F = path.join(dir, 'keyvault.db'); const ext = ['', '-wal', '-shm']; const reset = () => { VDB._resetVaultDbForTest(); A._resetKvAccountsForTest(); };
  reset(); for (const x of ext) if (fs.existsSync(F + x)) fs.renameSync(F + x, `${F}.keep${x}`); fs.writeFileSync(F, 'not a database file '.repeat(400));
  return () => { reset(); for (const x of ext) { fs.rmSync(F + x, { force: true }); if (fs.existsSync(`${F}.keep${x}`)) fs.renameSync(`${F}.keep${x}`, F + x); } };
}
/** 손상 — 상태 파일을 쓰레기로 바꾸고 다시 연 것처럼 한다. */
export async function breakState(dir) {
  const ST = await import('../src/sshaccess/state.js'); const F = path.join(dir, 'ssh-access-state.json'); const good = fs.existsSync(F) ? fs.readFileSync(F) : null; fs.writeFileSync(F, '{ 깨진 파일'); ST._resetSshAccessStateForTest();
  return () => { if (good) fs.writeFileSync(F, good); else fs.rmSync(F, { force: true }); ST._resetSshAccessStateForTest(); };
}
