// v3.62 ⑪ 트래픽 흐름 — 순수 디코더(sFlow v5 · IPFIX · NetFlow v9 · 패킷 머리) 시험. 바이트는 손으로 만든다(아래 빌더).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrame, ipv4Str, ipv6Str } from '../src/cvp/flow/pkt.js';
import { decodeSflow } from '../src/cvp/flow/sflow.js';
import { decodeIpfix, createTemplateCache } from '../src/cvp/flow/ipfix.js';

// ── 바이트 빌더 ─────────────────────────────────────────────────────────────
class B {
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
const v6 = (s) => {
  // 테스트용 — '::' 하나만 펼친다
  const [h, t] = s.includes('::') ? s.split('::') : [s, null];
  const hs = h ? h.split(':') : []; const ts = t != null && t ? t.split(':') : [];
  const fill = t == null ? [] : Array(8 - hs.length - ts.length).fill('0');
  const g = [...hs, ...fill, ...ts].map((x) => parseInt(x, 16));
  const b = Buffer.alloc(16); g.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b;
};

function eth(type, tags = []) {
  const b = new B().zeros(12);
  for (const [tpid, vid] of tags) b.u16(tpid).u16(vid);
  return b.u16(type).buf();
}
function ipv4(proto, src, dst, payload, { fragOff = 0 } = {}) {
  return new B().u8(0x45).u8(0).u16(20 + payload.length).u16(1).u16(fragOff & 0x1fff).u8(64).u8(proto).u16(0).ip4(src).ip4(dst).bytes(payload).buf();
}
function ipv6(nh, src, dst, payload) {
  return new B().u32(0x60000000).u16(payload.length).u8(nh).u8(64).bytes(v6(src)).bytes(v6(dst)).bytes(payload).buf();
}
const tcp = (s, d) => new B().u16(s).u16(d).zeros(16).buf();
const udp = (s, d, payload = Buffer.alloc(0)) => new B().u16(s).u16(d).u16(8 + payload.length).u16(0).bytes(payload).buf();

// sFlow
function sfRec(fmt, data, { lenOverride } = {}) { const d = pad4(data); return new B().u32(fmt).u32(lenOverride ?? d.length).bytes(d).buf(); }
function rawHdr(frame, frameLen, { hlen } = {}) {
  const h = hlen != null ? frame.subarray(0, hlen) : frame;
  return sfRec(1, new B().u32(1).u32(frameLen).u32(4).u32(h.length).bytes(pad4(h)).buf());
}
const extSwitch = (srcVlan, dstVlan) => sfRec(1001, new B().u32(srcVlan).u32(0).u32(dstVlan).u32(0).buf());
function flowSample({ rate = 1024, input = 3, output = 5, records = [] } = {}) {
  const body = new B().u32(1).u32(3).u32(rate).u32(100).u32(0).u32(input).u32(output).u32(records.length);
  for (const r of records) body.bytes(r);
  const bb = body.buf();
  return new B().u32(1).u32(bb.length).bytes(bb).buf();
}
function expFlowSample({ rate = 512, input = 7, output = 9, records = [] } = {}) {
  const body = new B().u32(1).u32(0).u32(3).u32(rate).u32(100).u32(0).u32(0).u32(input).u32(0).u32(output).u32(records.length);
  for (const r of records) body.bytes(r);
  const bb = body.buf();
  return new B().u32(3).u32(bb.length).bytes(bb).buf();
}
function genericCounters({ ifIndex = 7, speedHi = 2, speedLo = 1410065408, status = 3, inHi = 0, inLo = 1000, outHi = 0, outLo = 2000 } = {}) {
  const r = new B().u32(ifIndex).u32(6).u32(speedHi).u32(speedLo).u32(1).u32(status).u32(inHi).u32(inLo)
    .zeros(24).u32(outHi).u32(outLo).zeros(24).buf();   // 88바이트
  return sfRec(1, r);
}
function counterSample(records) {
  const body = new B().u32(1).u32(3).u32(records.length);
  for (const r of records) body.bytes(r);
  const bb = body.buf();
  return new B().u32(2).u32(bb.length).bytes(bb).buf();
}
function sflow(samples, { version = 5, agent = '10.0.0.1', seq = 7, nOverride } = {}) {
  const b = new B().u32(version).u32(1).ip4(agent).u32(0).u32(seq).u32(123456).u32(nOverride ?? samples.length);
  for (const s of samples) b.bytes(s);
  return b.buf();
}

// IPFIX · v9
const tplRec = (id, fields) => { const b = new B().u16(id).u16(fields.length); for (const [ie, len, ent] of fields) { if (ent != null) b.u16(ie | 0x8000).u16(len).u32(ent); else b.u16(ie).u16(len); } return b.buf(); };
const optTplRec = (id, scopeN, fields) => { const b = new B().u16(id).u16(fields.length).u16(scopeN); for (const [ie, len] of fields) b.u16(ie).u16(len); return b.buf(); };
const set = (id, body) => new B().u16(id).u16(4 + body.length).bytes(body).buf();
function ipfix(sets, { domain = 1, seq = 1, exportSec = 1_700_000_000, lenOverride } = {}) {
  const body = Buffer.concat(sets);
  return new B().u16(10).u16(lenOverride ?? 16 + body.length).u32(exportSec).u32(seq).u32(domain).bytes(body).buf();
}
function v9(flowsets, { sourceId = 1, uptime = 100_000, unixSec = 1_700_000_000, seq = 1 } = {}) {
  return new B().u16(9).u16(flowsets.length).u32(uptime).u32(unixSec).u32(seq).u32(sourceId).bytes(Buffer.concat(flowsets)).buf();
}
const T256 = [[8, 4], [12, 4], [4, 1], [7, 2], [11, 2], [1, 4], [2, 4], [10, 4], [14, 4]];
const d256 = ({ src = '10.0.0.1', dst = '10.0.0.2', proto = 6, sp = 40000, dp = 443, bytes = 5000, pkts = 5, inI = 11, outI = 12 } = {}) =>
  new B().ip4(src).ip4(dst).u8(proto).u16(sp).u16(dp).u32(bytes).u32(pkts).u32(inI).u32(outI).buf();

// ── pkt ────────────────────────────────────────────────────────────────────
test('ipv6Str — RFC 5952 압축 표기', () => {
  assert.equal(ipv6Str(v6('::1'), 0), '::1');
  assert.equal(ipv6Str(v6('2001:db8::1'), 0), '2001:db8::1');
  assert.equal(ipv6Str(v6('1:0:0:2:0:0:0:3'), 0), '1:0:0:2::3', '0 묶음이 둘이면 긴 쪽');
  assert.equal(ipv6Str(v6('1:0:0:2:3:0:0:4'), 0), '1::2:3:0:0:4', '같은 길이면 앞쪽');
  assert.equal(ipv6Str(Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 1, 2, 3, 4]), 0), '::ffff:1.2.3.4');
  assert.equal(ipv6Str(v6('2001:db8:0:1:1:1:1:1'), 0), '2001:db8:0:1:1:1:1:1', '단일 0 은 압축하지 않는다');
  assert.equal(ipv6Str(Buffer.alloc(16), 0), '::');
  assert.equal(ipv6Str(v6('2001:DB8::A'), 0), '2001:db8::a', '소문자');
  assert.equal(ipv6Str(Buffer.alloc(10), 0), null, '16바이트가 없으면 null');
  assert.equal(ipv4Str(Buffer.from([10, 1, 2, 3]), 0), '10.1.2.3');
  assert.equal(ipv4Str(Buffer.from([10, 1, 2]), 0), null);
});

test('parseFrame — IPv4 조각 · ICMP 는 포트 null · 이더넷 머리도 없으면 null', () => {
  const frag = parseFrame(Buffer.concat([eth(0x0800), ipv4(6, '1.1.1.1', '2.2.2.2', tcp(1, 2), { fragOff: 10 })]));
  assert.equal(frag.frag, true); assert.equal(frag.sport, null); assert.equal(frag.dport, null); assert.equal(frag.src, '1.1.1.1');
  const icmp = parseFrame(Buffer.concat([eth(0x0800), ipv4(1, '1.1.1.1', '2.2.2.2', Buffer.from([8, 0, 0, 0, 0, 0, 0, 0]))]));
  assert.equal(icmp.proto, 1); assert.equal(icmp.sport, null); assert.equal(icmp.dport, null);
  assert.equal(parseFrame(Buffer.alloc(10)), null);
  const arp = parseFrame(eth(0x0806, [[0x8100, 30]]));
  assert.equal(arp.ipVer, null); assert.equal(arp.vlan, 30);
  const qinq = parseFrame(Buffer.concat([eth(0x0800, [[0x88a8, 100], [0x8100, 200]]), ipv4(17, '1.1.1.1', '2.2.2.2', udp(5, 6))]));
  assert.equal(qinq.vlan, 100, '바깥 VLAN'); assert.equal(qinq.sport, 5);
  // 포트 0 은 실제 값(0 과 null 을 섞지 않는다)
  const zero = parseFrame(Buffer.concat([eth(0x0800), ipv4(17, '1.1.1.1', '2.2.2.2', udp(0, 0))]));
  assert.equal(zero.sport, 0); assert.equal(zero.dport, 0);
});

// ── sFlow ──────────────────────────────────────────────────────────────────
test('sFlow — IPv4 TCP 표본: bytes = frameLen × rate · pkts = rate', () => {
  const frame = Buffer.concat([eth(0x0800), ipv4(6, '10.1.1.1', '10.2.2.2', tcp(12345, 443))]);
  const r = decodeSflow(sflow([flowSample({ rate: 1024, records: [rawHdr(frame, 1500)] })]));
  assert.equal(r.ok, true);
  assert.equal(r.agent, '10.0.0.1'); assert.equal(r.seq, 7); assert.equal(r.uptimeMs, 123456);
  assert.equal(r.flows.length, 1);
  const f = r.flows[0];
  assert.deepEqual([f.src, f.dst, f.proto, f.sport, f.dport, f.ipVer], ['10.1.1.1', '10.2.2.2', 6, 12345, 443, 4]);
  assert.equal(f.bytes, 1500 * 1024); assert.equal(f.pkts, 1024); assert.equal(f.rate, 1024); assert.equal(f.scaled, true);
  assert.equal(f.input, 3); assert.equal(f.output, 5); assert.equal(f.frameLen, 1500);
});

test('sFlow — IPv6 UDP · expanded 표본', () => {
  const frame = Buffer.concat([eth(0x86dd), ipv6(17, '2001:db8::1', '2001:db8::2', udp(5353, 53))]);
  const r = decodeSflow(sflow([expFlowSample({ rate: 512, records: [rawHdr(frame, 200)] })]));
  const f = r.flows[0];
  assert.deepEqual([f.src, f.dst, f.proto, f.sport, f.dport, f.ipVer], ['2001:db8::1', '2001:db8::2', 17, 5353, 53, 6]);
  assert.equal(f.bytes, 200 * 512); assert.equal(f.input, 7); assert.equal(f.output, 9);
});

test('sFlow — 802.1Q 태그 · extended switch 가 있으면 그 VLAN 을 먼저', () => {
  const frame = Buffer.concat([eth(0x0800, [[0x8100, 100]]), ipv4(6, '10.1.1.1', '10.2.2.2', tcp(1, 2))]);
  const a = decodeSflow(sflow([flowSample({ records: [rawHdr(frame, 100)] })]));
  assert.equal(a.flows[0].vlan, 100);
  const b = decodeSflow(sflow([flowSample({ records: [rawHdr(frame, 100), extSwitch(200, 200)] })]));
  assert.equal(b.flows[0].vlan, 200);
});

test('sFlow — VXLAN 안쪽 값 + vni', () => {
  const inner = Buffer.concat([eth(0x0800), ipv4(6, '192.168.1.10', '192.168.1.20', tcp(5000, 80))]);
  const vx = Buffer.concat([new B().u8(0x08).zeros(3).u8(0x00).u8(0x13).u8(0x89).u8(0).buf(), inner]);   // vni 5001
  const outer = Buffer.concat([eth(0x0800), ipv4(17, '172.16.0.1', '172.16.0.2', udp(49152, 4789, vx))]);
  const r = decodeSflow(sflow([flowSample({ records: [rawHdr(outer, 1550)] })]));
  const f = r.flows[0];
  assert.equal(f.src, '192.168.1.10'); assert.equal(f.dst, '192.168.1.20'); assert.equal(f.dport, 80); assert.equal(f.vni, 5001);
  // I 플래그가 없으면 바깥 값
  const vxNoI = Buffer.concat([new B().u8(0).zeros(7).buf(), inner]);
  const outer2 = Buffer.concat([eth(0x0800), ipv4(17, '172.16.0.1', '172.16.0.2', udp(49152, 4789, vxNoI))]);
  const g = decodeSflow(sflow([flowSample({ records: [rawHdr(outer2, 1550)] })])).flows[0];
  assert.equal(g.src, '172.16.0.1'); assert.equal(g.vni, undefined);
});

test('sFlow — counters 형식 1 · 2^53 넘는 카운터는 null', () => {
  const r = decodeSflow(sflow([counterSample([genericCounters(), genericCounters({ ifIndex: 8, inHi: 0x200000, status: 1 })])]));
  assert.equal(r.counters.length, 2);
  assert.deepEqual(r.counters[0], { ifIndex: 7, ifSpeed: 10_000_000_000, ifOperUp: true, inOctets: 1000, outOctets: 2000 });
  assert.equal(r.counters[1].inOctets, null); assert.equal(r.counters[1].ifOperUp, false);
});

test('sFlow — 잘린 레코드(길이 칸이 샘플보다 큼)는 그 레코드만 · 다음 샘플은 산다', () => {
  const frame = Buffer.concat([eth(0x0800), ipv4(6, '10.1.1.1', '10.2.2.2', tcp(1, 2))]);
  const bad = flowSample({ records: [sfRec(1, Buffer.alloc(8), { lenOverride: 9999 })] });
  const good = flowSample({ records: [rawHdr(frame, 64)] });
  const r = decodeSflow(sflow([bad, good]));
  assert.equal(r.ok, true);
  assert.ok(r.dropped.truncated >= 1);
  assert.equal(r.flows.at(-1).src, '10.1.1.1');
  // 샘플 길이가 데이터그램보다 길면 뒤는 못 읽는다 — 앞 샘플은 산다
  const longS = new B().u32(1).u32(5000).zeros(16).buf();
  const r2 = decodeSflow(sflow([good, longS]));
  assert.equal(r2.flows.length, 1); assert.equal(r2.dropped.truncated, 1);
  // 머리가 말한 샘플 수보다 짧다
  const r3 = decodeSflow(sflow([good], { nOverride: 3 }));
  assert.equal(r3.flows.length, 1); assert.equal(r3.dropped.truncated, 1);
});

test('sFlow — 판 4 거부 · 머리 짧음 · agent 형식', () => {
  assert.equal(decodeSflow(sflow([], { version: 4 })).ok, false);
  assert.equal(decodeSflow(Buffer.alloc(6)).ok, false);
  const badAt = new B().u32(5).u32(9).zeros(40).buf();
  assert.equal(decodeSflow(badAt).ok, false);
  assert.equal(decodeSflow('not a buffer').ok, false);
});

test('sFlow — maxSamples 상한은 센다 · rate 0 은 버리고 센다 · 모르는 형식', () => {
  const frame = Buffer.concat([eth(0x0800), ipv4(6, '10.1.1.1', '10.2.2.2', tcp(1, 2))]);
  const s = () => flowSample({ records: [rawHdr(frame, 64)] });
  const r = decodeSflow(sflow([s(), s(), s(), s(), s()]), { maxSamples: 3 });
  assert.equal(r.flows.length, 3); assert.equal(r.dropped.samplesCapped, 2);
  const z = decodeSflow(sflow([flowSample({ rate: 0, records: [rawHdr(frame, 64)] })]));
  assert.equal(z.flows.length, 0); assert.equal(z.dropped.noRate, 1);
  const unk = new B().u32((9 << 12) | 1).u32(4).u32(0).buf();   // enterprise 9
  assert.equal(decodeSflow(sflow([unk, s()])).dropped.unknown, 1);
  // 레코드 상한
  const many = flowSample({ records: [rawHdr(frame, 64), extSwitch(5, 5), extSwitch(6, 6)] });
  assert.equal(decodeSflow(sflow([many]), { maxRecords: 1 }).dropped.recordsCapped, 2);
});

test('sFlow — 128바이트에서 잘린 IPv6 확장 머리: 주소는 있고 proto · 포트는 null', () => {
  const ext = new B().u8(6).u8(20).zeros(166).buf();   // hop-by-hop, (20+1)*8 = 168바이트 → L4 가 128바이트 밖
  const frame = Buffer.concat([eth(0x86dd), ipv6(0, '2001:db8::10', '2001:db8::20', Buffer.concat([ext, tcp(1000, 22)]))]);
  const r = decodeSflow(sflow([flowSample({ records: [rawHdr(frame, 400, { hlen: 128 })] })]));
  const f = r.flows[0];
  assert.equal(f.src, '2001:db8::10'); assert.equal(f.proto, null); assert.equal(f.sport, null); assert.equal(f.dport, null);
  assert.equal(f.bytes, 400 * 1024, '해석 못 한 칸이 있어도 대역폭 합계에는 들어간다');
  // 다 들어오면 읽는다
  const full = decodeSflow(sflow([flowSample({ records: [rawHdr(frame, 400)] })])).flows[0];
  assert.equal(full.proto, 6); assert.equal(full.dport, 22);
});

test('sFlow — raw header 가 없는 표본은 bytes null · pkts = rate', () => {
  const r = decodeSflow(sflow([flowSample({ rate: 64, records: [extSwitch(10, 10)] })]));
  assert.equal(r.flows[0].bytes, null); assert.equal(r.flows[0].pkts, 64); assert.equal(r.flows[0].src, null); assert.equal(r.flows[0].vlan, 10);
});

// ── IPFIX · v9 ─────────────────────────────────────────────────────────────
test('IPFIX — 같은 메시지 템플릿 + 자료 · 축소 인코딩 · 비율 모르면 scaled:false', () => {
  const c = createTemplateCache();
  const r = decodeIpfix(ipfix([set(2, tplRec(256, T256)), set(256, Buffer.concat([d256(), d256({ src: '10.0.0.3', bytes: 7 })]))]), '192.0.2.1', c, { now: 1000 });
  assert.equal(r.ok, true); assert.equal(r.version, 10); assert.equal(r.domain, 1);
  assert.equal(r.flows.length, 2);
  const f = r.flows[0];
  assert.deepEqual([f.src, f.dst, f.proto, f.sport, f.dport, f.bytes, f.pkts, f.input, f.output, f.ipVer], ['10.0.0.1', '10.0.0.2', 6, 40000, 443, 5000, 5, 11, 12, 4]);
  assert.equal(f.scaled, false); assert.equal(f.rate, null, '1 을 지어내지 않는다');
  assert.equal(r.flows[1].bytes, 7);
});

test('IPFIX — 다른 메시지의 템플릿 · 자료가 먼저 오면 noTemplate 뒤 다음 메시지부터', () => {
  const c = createTemplateCache();
  decodeIpfix(ipfix([set(2, tplRec(256, T256))]), 'e1', c, { now: 1 });
  assert.equal(decodeIpfix(ipfix([set(256, d256())]), 'e1', c, { now: 2 }).flows.length, 1);
  // 다른 exporter 는 템플릿이 없다
  assert.equal(decodeIpfix(ipfix([set(256, d256())]), 'e2', c, { now: 2 }).dropped.noTemplate, 1);
  const c2 = createTemplateCache();
  const a = decodeIpfix(ipfix([set(256, d256()), set(2, tplRec(256, T256))]), 'e1', c2, { now: 1 });
  assert.equal(a.flows.length, 0); assert.equal(a.dropped.noTemplate, 1);
  assert.equal(decodeIpfix(ipfix([set(256, d256())]), 'e1', c2, { now: 2 }).flows.length, 1);
});

test('IPFIX — 가변 길이 IE(짧은 · 긴 형식) · enterprise IE 건너뛰기 · 8바이트 2^53 초과는 null', () => {
  const c = createTemplateCache();
  const tpl = tplRec(300, [[8, 4], [12, 4], [82, 65535], [100, 4, 30065], [1, 8]]);
  const rec1 = new B().ip4('1.1.1.1').ip4('2.2.2.2').u8(5).bytes('Ethe1').u32(0xdeadbeef).u32(0).u32(900).buf();
  const long = Buffer.alloc(300, 0x41);
  const rec2 = new B().ip4('3.3.3.3').ip4('4.4.4.4').u8(255).u16(300).bytes(long).u32(1).u32(0x00200000).u32(0).buf();
  const r = decodeIpfix(ipfix([set(2, tpl), set(300, Buffer.concat([rec1, rec2]))]), 'e', c, { now: 1 });
  assert.equal(r.flows.length, 2);
  assert.equal(r.flows[0].bytes, 900); assert.equal(r.flows[0].src, '1.1.1.1');
  assert.equal(r.flows[1].src, '3.3.3.3'); assert.equal(r.flows[1].bytes, null, '2^53 넘으면 null');
});

test('IPFIX — 옵션 템플릿으로 배운 비율이면 scaled:true · 305+306 · 레코드 안 IE 우선', () => {
  const c = createTemplateCache();
  const opt = optTplRec(400, 1, [[149, 4], [34, 4]]);
  decodeIpfix(ipfix([set(3, opt), set(400, new B().u32(1).u32(100).buf()), set(2, tplRec(256, T256))]), 'e', c, { now: 1 });
  assert.equal(c.samplingOf('e', 1, 2), 100);
  // v3.62 점검 L6: 305(연속 표본 수)만 오면 비율을 모른다(305 값을 비율로 쓰지 않는다 — RFC 5477)
  const c305 = createTemplateCache();
  decodeIpfix(ipfix([set(3, optTplRec(402, 1, [[149, 4], [305, 4]])), set(402, new B().u32(1).u32(1).buf())]), 'e', c305, { now: 1 });
  assert.equal(c305.samplingOf('e', 1, 2), null);
  const f = decodeIpfix(ipfix([set(256, d256({ bytes: 50, pkts: 2 }))]), 'e', c, { now: 3 }).flows[0];
  assert.equal(f.scaled, true); assert.equal(f.rate, 100); assert.equal(f.bytes, 5000); assert.equal(f.pkts, 200);
  // 다른 도메인은 모른다
  assert.equal(c.samplingOf('e', 2, 2), null);
  // 305 + 306: interval 1 · space 99 → 100
  const c2 = createTemplateCache();
  decodeIpfix(ipfix([set(3, optTplRec(401, 1, [[149, 4], [305, 4], [306, 4]])), set(401, new B().u32(1).u32(1).u32(99).buf())]), 'e', c2, { now: 1 });
  assert.equal(c2.samplingOf('e', 1, 2), 100);
  // 레코드 안 samplingInterval(34)이 있으면 그것
  const c3 = createTemplateCache();
  c3.setSampling('e', 1, 100, 1);
  const r3 = decodeIpfix(ipfix([set(2, tplRec(257, [[8, 4], [12, 4], [1, 4], [34, 4]])), set(257, new B().ip4('1.1.1.1').ip4('2.2.2.2').u32(10).u32(1000).buf())]), 'e', c3, { now: 2 });
  assert.equal(r3.flows[0].rate, 1000); assert.equal(r3.flows[0].bytes, 10_000);
});

test('IPFIX — 템플릿 철회(하나 · 도메인 전부) · ttl 만료 · 캐시 상한', () => {
  const c = createTemplateCache();
  decodeIpfix(ipfix([set(2, Buffer.concat([tplRec(256, T256), tplRec(257, T256)]))]), 'e', c, { now: 1 });
  decodeIpfix(ipfix([set(2, new B().u16(256).u16(0).buf())]), 'e', c, { now: 2 });
  assert.equal(decodeIpfix(ipfix([set(256, d256())]), 'e', c, { now: 3 }).dropped.noTemplate, 1);
  assert.equal(decodeIpfix(ipfix([set(257, d256())]), 'e', c, { now: 3 }).flows.length, 1);
  decodeIpfix(ipfix([set(2, new B().u16(2).u16(0).buf())]), 'e', c, { now: 4 });
  assert.equal(decodeIpfix(ipfix([set(257, d256())]), 'e', c, { now: 5 }).dropped.noTemplate, 1, '도메인 전부 철회');
  // ttl
  const t = createTemplateCache({ ttlMs: 1000 });
  decodeIpfix(ipfix([set(2, tplRec(256, T256))]), 'e', t, { now: 0 });
  assert.equal(decodeIpfix(ipfix([set(256, d256())]), 'e', t, { now: 500 }).flows.length, 1);
  assert.equal(decodeIpfix(ipfix([set(256, d256())]), 'e', t, { now: 2000 }).dropped.noTemplate, 1);
  // 상한 — 오래된 것부터
  const m = createTemplateCache({ max: 2 });
  decodeIpfix(ipfix([set(2, Buffer.concat([tplRec(256, T256), tplRec(257, T256), tplRec(258, T256)]))]), 'e', m, { now: 1 });
  assert.equal(m.size(), 2);
  assert.equal(decodeIpfix(ipfix([set(256, d256())]), 'e', m, { now: 2 }).dropped.noTemplate, 1);
  assert.equal(decodeIpfix(ipfix([set(258, d256())]), 'e', m, { now: 2 }).flows.length, 1);
});

test('IPFIX — 길이 칸 불일치 거부 · 판 · maxRecords 상한', () => {
  const c = createTemplateCache();
  assert.equal(decodeIpfix(ipfix([set(2, tplRec(256, T256))], { lenOverride: 999 }), 'e', c).ok, false);
  assert.equal(decodeIpfix(ipfix([], { lenOverride: 8 }), 'e', c).ok, false);
  assert.equal(decodeIpfix(new B().u16(5).zeros(30).buf(), 'e', c).ok, false);
  decodeIpfix(ipfix([set(2, tplRec(256, T256))]), 'e', c, { now: 1 });
  const r = decodeIpfix(ipfix([set(256, Buffer.concat([d256(), d256(), d256()]))]), 'e', c, { now: 2, maxRecords: 2 });
  assert.equal(r.flows.length, 2); assert.equal(r.dropped.recordsCapped, 1);
  // set 길이가 메시지를 넘으면 truncated
  const bad = ipfix([new B().u16(256).u16(500).zeros(8).buf()]);
  assert.equal(decodeIpfix(bad, 'e', c, { now: 3 }).dropped.truncated, 1);
});

test('NetFlow v9 — 템플릿 + 자료 · 시각 환산 · 채움 0 이 템플릿을 지우지 않는다 · 옵션 비율', () => {
  const c = createTemplateCache();
  const tplBody = Buffer.concat([tplRec(256, [[8, 4], [12, 4], [1, 4], [2, 4], [4, 1], [7, 2], [11, 2], [22, 4], [21, 4]]), Buffer.alloc(4)]);
  const data = new B().ip4('10.9.9.1').ip4('10.9.9.2').u32(3000).u32(3).u8(17).u16(1234).u16(53).u32(90_000).u32(95_000).buf();
  const r = decodeIpfix(v9([set(0, tplBody), set(256, pad4(data))], { uptime: 100_000, unixSec: 1_700_000_000 }), 'e9', c, { now: 1 });
  assert.equal(r.ok, true); assert.equal(r.version, 9);
  assert.equal(r.flows.length, 1);
  const f = r.flows[0];
  assert.deepEqual([f.src, f.dst, f.proto, f.sport, f.dport, f.bytes, f.pkts, f.scaled], ['10.9.9.1', '10.9.9.2', 17, 1234, 53, 3000, 3, false]);
  assert.equal(f.start, 1_700_000_000_000 - 10_000); assert.equal(f.end, 1_700_000_000_000 - 5_000);
  assert.equal(c.size(), 1, '채움 0 바이트가 템플릿을 지우지 않는다');
  // 옵션 템플릿(범위 1 · samplingInterval 512)
  const optBody = new B().u16(300).u16(4).u16(4).u16(1).u16(4).u16(34).u16(4).buf();
  decodeIpfix(v9([set(1, pad4(optBody)), set(300, new B().u32(0).u32(512).buf())]), 'e9', c, { now: 2 });
  const g = decodeIpfix(v9([set(256, pad4(data))]), 'e9', c, { now: 3 }).flows[0];
  assert.equal(g.scaled, true); assert.equal(g.rate, 512); assert.equal(g.bytes, 3000 * 512);
});

// ── 퍼지: 무작위 바이트로 예외 0 ────────────────────────────────────────────
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('퍼지 — 무작위 바이트 2,000개 버퍼: 세 디코더 모두 예외 0 · 안쪽 catch 에도 닿지 않는다', () => {
  const rnd = mulberry32(20261201);
  const cache = createTemplateCache({ max: 64 });
  // 무작위 자료가 템플릿을 만나게 — 진짜 템플릿 몇 개를 먼저 심는다
  decodeIpfix(ipfix([set(2, tplRec(256, T256)), set(2, tplRec(300, [[8, 4], [82, 65535], [1, 8]]))]), 'fz', cache, { now: 1 });
  let hitCatch = 0;
  for (let i = 0; i < 2000; i++) {
    const len = Math.floor(rnd() * 400);
    const b = Buffer.alloc(len);
    for (let j = 0; j < len; j++) b[j] = Math.floor(rnd() * 256);
    const mode = i % 4;
    if (mode === 1 && len >= 8) { b.writeUInt32BE(5, 0); b.writeUInt32BE(rnd() < 0.5 ? 1 : 2, 4); if (len >= 32) b.writeUInt32BE(Math.floor(rnd() * 8), 28); }
    if (mode === 2 && len >= 16) { b.writeUInt16BE(10, 0); b.writeUInt16BE(len, 2); b.writeUInt32BE(1, 12); if (len >= 20) b.writeUInt16BE(rnd() < 0.5 ? 256 : 300, 16); }
    if (mode === 3 && len >= 20) { b.writeUInt16BE(9, 0); }
    const s = decodeSflow(b);
    const x = decodeIpfix(b, 'fz', cache, { now: 2 });
    for (const r of [s, x]) if (!r.ok && String(r.reason).startsWith('해석 실패')) hitCatch += 1;
    for (let k = 0; k < 3; k++) parseFrame(b, Math.floor(rnd() * (len + 2)), Math.floor(rnd() * (len + 2)));
  }
  assert.equal(hitCatch, 0, '경계 검사를 빠뜨려 안쪽 catch 로 떨어진 경우가 없어야 한다');
});

// ── v3.62 점검 반영(보안 F1 · F2 · 정확성 L7 · 반증 F3) ───────────────────────
test('IPFIX — 필드 256개 넘는 템플릿 · 길이 0 필드는 받지 않는다 · 레코드 상한에 닿으면 멈춘다', async () => {
  const { TEMPLATE_FIELDS_MAX } = await import('../src/cvp/flow/ipfix.js');
  const c = createTemplateCache();
  const big = Array.from({ length: TEMPLATE_FIELDS_MAX + 1 }, () => [1, 1]);
  const r = decodeIpfix(ipfix([set(2, tplRec(300, big))]), 'e', c, { now: 1 });
  assert.equal(r.dropped.badTemplate, 1);
  assert.equal(c.size(), 0);
  const z = decodeIpfix(ipfix([set(2, tplRec(301, [[8, 4], [1, 0]]))]), 'e', c, { now: 1 });
  assert.equal(z.dropped.badTemplate, 1, '길이 0 필드');
  // 1바이트 레코드 5000개 — 상한 2048 에서 멈춘다(끝까지 돌지 않는다)
  decodeIpfix(ipfix([set(2, tplRec(302, [[4, 1]]))]), 'e', c, { now: 1 });
  const d = decodeIpfix(ipfix([set(302, Buffer.alloc(5000, 6))]), 'e', c, { now: 2 });
  assert.equal(d.flows.length, 0, '주소도 양도 없는 레코드는 빈 레코드');
  // 시간이 아니라 계수로 — 읽은 레코드(빈 레코드 포함)가 상한에서 멈춘다(CPU 에 따라 깨지는 절대 시간 단언 금지 — TESTDOC2613-02)
  assert.equal(d.dropped.empty, 2048, '빈 레코드도 상한까지만 읽는다');
  assert.equal(d.dropped.recordsCapped, 1);
});

test('IPFIX — 송신원마다 템플릿 상한(남의 템플릿을 밀어내지 않는다) · 도메인 철회는 그 몫만', () => {
  const c = createTemplateCache({ max: 100, perExporter: 10 });
  decodeIpfix(ipfix([set(2, tplRec(256, T256))]), 'good', c, { now: 1 });
  const many = Buffer.concat(Array.from({ length: 50 }, (_, i) => tplRec(300 + i, T256)));
  decodeIpfix(ipfix([set(2, many)]), 'bad', c, { now: 2 });
  assert.ok(c.get('good', 1, 256, 3), '다른 송신원의 템플릿은 남는다');
  assert.ok(c.size() <= 11);
  decodeIpfix(ipfix([set(2, tplRec(256, T256))], { domain: 2 }), 'good', c, { now: 4 });
  decodeIpfix(ipfix([set(2, new B().u16(2).u16(0).buf())]), 'good', c, { now: 5 });
  assert.equal(c.get('good', 1, 256, 6), null);
  assert.ok(c.get('good', 2, 256, 6), '다른 도메인은 그대로');
});

test('IPFIX — 누적 카운터(85 · 86)만 있으면 양을 모른다(더하지 않는다)', () => {
  const c = createTemplateCache();
  decodeIpfix(ipfix([set(2, tplRec(260, [[8, 4], [12, 4], [85, 4], [86, 4]]))]), 'e', c, { now: 1 });
  const r = decodeIpfix(ipfix([set(260, new B().ip4('1.1.1.1').ip4('2.2.2.2').u32(3_000_000).u32(3000).buf())]), 'e', c, { now: 2 });
  assert.equal(r.flows[0].bytes, null);
  assert.equal(r.dropped.cumulativeOnly, 1);
});

test('sFlow — 표본 비율 · 프레임 길이 상한을 넘는 표본은 버리고 센다', async () => {
  const { RATE_MAX } = await import('../src/cvp/flow/sflow.js');
  const frame = Buffer.concat([eth(0x0800), ipv4(6, '1.1.1.1', '2.2.2.2', tcp(1, 2))]);
  const r1 = decodeSflow(sflow([flowSample({ rate: RATE_MAX + 1, records: [rawHdr(frame, 1000)] })]));
  assert.equal(r1.flows.length, 0); assert.equal(r1.dropped.badSample, 1);
  const r2 = decodeSflow(sflow([flowSample({ rate: 1024, records: [rawHdr(frame, 0xffffffff)] })]));
  assert.equal(r2.flows.length, 0); assert.equal(r2.dropped.badSample, 1);
});
