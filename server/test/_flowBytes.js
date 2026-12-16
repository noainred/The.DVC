// 시험 도우미(v3.62 ⑪) — sFlow v5 데이터그램 바이트 빌더(수신기 · 집계 시험이 쓴다). 디코더 시험(cvpFlowDecode362)의 빌더와 같은 모양.
export class B {
  constructor() { this.a = []; }
  u8(v) { this.a.push(Buffer.from([v & 255])); return this; }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16BE(v & 0xffff); this.a.push(b); return this; }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); this.a.push(b); return this; }
  bytes(x) { this.a.push(Buffer.from(x)); return this; }
  ip4(s) { return this.bytes(s.split('.').map(Number)); }
  zeros(n) { this.a.push(Buffer.alloc(n)); return this; }
  buf() { return Buffer.concat(this.a); }
}
const pad4 = (b) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b);
export const eth = (type) => new B().zeros(12).u16(type).buf();
export const ipv4 = (proto, src, dst, payload) => new B().u8(0x45).u8(0).u16(20 + payload.length).u16(1).u16(0).u8(64).u8(proto).u16(0).ip4(src).ip4(dst).bytes(payload).buf();
export const tcp = (s, d) => new B().u16(s).u16(d).zeros(16).buf();
const sfRec = (fmt, data) => { const d = pad4(data); return new B().u32(fmt).u32(d.length).bytes(d).buf(); };
export function rawHdr(frame, frameLen) { return sfRec(1, new B().u32(1).u32(frameLen).u32(4).u32(frame.length).bytes(pad4(frame)).buf()); }
export function flowSample({ rate = 1024, input = 3, output = 5, records = [] } = {}) {
  const body = new B().u32(1).u32(3).u32(rate).u32(100).u32(0).u32(input).u32(output).u32(records.length);
  for (const r of records) body.bytes(r);
  const bb = body.buf();
  return new B().u32(1).u32(bb.length).bytes(bb).buf();
}
export function sflow(samples, { agent = '10.0.0.1', seq = 7 } = {}) {
  const b = new B().u32(5).u32(1).ip4(agent).u32(0).u32(seq).u32(123456).u32(samples.length);
  for (const s of samples) b.bytes(s);
  return b.buf();
}
/** TCP 대화 하나(src → dst:dport)를 담은 표본 하나짜리 데이터그램. */
export function tcpDatagram({ src = '10.1.1.1', dst = '10.2.2.2', sport = 51000, dport = 443, frameLen = 1000, rate = 1024, input = 3, seq = 7, agent = '10.0.0.1' } = {}) {
  const frame = Buffer.concat([eth(0x0800), ipv4(6, src, dst, tcp(sport, dport))]);
  return sflow([flowSample({ rate, input, records: [rawHdr(frame, frameLen)] })], { seq, agent });
}
