/**
 * 비밀번호 변경 시험의 도우미 — 재검증은 **지금 대상 목록에 있는 서버**에만 접속한다(73회차 R73S-3). 대상을 꾸며(`_targets`) 만든 회차는 등록부에 없으므로,
 * '회차에 적힌 대상이 지금도 그대로 등록되어 있다' 고 답하는 목록을 끼운다. 등록이 바뀐 경우를 보는 시험은 이것을 쓰지 않는다(rackR72fix1222 · rackR73fix1222 — 진짜 등록부).
 * @param {object} R runner 모듈  @param {()=>object|Promise<object>} dbOf 열린 pwrotate.db
 */
export function stillRegistered(R, dbOf) {
  R._setTargetsForTest(async () => ({ rows: (await dbOf()).all('SELECT key, channel, exec, ref FROM op_targets ORDER BY rowid').map((t) => {
    const ref = JSON.parse(t.ref || '{}'); return { key: t.key, channel: t.channel, exec: t.exec, ip: ref.host, port: ref.port, uuid: ref.uuid };
  }) }));
}
