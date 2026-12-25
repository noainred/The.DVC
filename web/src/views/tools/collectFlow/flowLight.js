/**
 * flowLight.js — 흐르는 빛 한 장(캔버스). 밝기 세 단으로 긋는다 — 조각 수와 무관하게 긋기 호출은 세 번이다.
 * 어느 가닥에 언제 지나가는지는 boardGeom.js 가 정해 준다(flow 목록) — 여기는 그 시각의 그림만 그린다.
 */
export const FRAME_MS = 38; // 약 26장/초 — 화면 주사율로 그리면 CPU 만 쓰고 달라 보이지 않는다
const TAIL = 0.3;
const BANDS = Object.freeze([[0, 1, 'rgba(110,150,235,.13)', 4.2], [0.3, 1, 'rgba(160,195,255,.36)', 1.7], [0.8, 1, 'rgba(238,245,255,.9)', 1.9]]);

/** 시각 t 에 지나가는 빛들 — [{ f, head }]. head 는 0 → 1+꼬리(꼬리까지 다 지나가야 끝난다). */
export function lightsAt(flow, period, t) {
  const ph = t % period, out = [];
  for (const f of flow) {
    let dt = ph - f.off;
    if (dt < 0) dt += period;
    if (dt > f.dur) continue;
    out.push({ f, head: (dt / f.dur) * (1 + TAIL) });
  }
  return out;
}

function trace(c, pts, a0, b0) {
  const n = pts.length - 1, a = Math.max(0, a0), b = Math.min(1, b0);
  if (b <= a) return;
  const at = (x) => { const i = Math.min(n - 1, Math.floor(x)), fr = x - i; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * fr, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * fr]; };
  const ia = a * n, ib = b * n, p0 = at(ia), p1 = at(ib);
  c.moveTo(p0[0], p0[1]);
  for (let i = Math.floor(ia) + 1; i < ib; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.lineTo(p1[0], p1[1]);
}

export function clearFlow(canvas) {
  const c = canvas?.getContext?.('2d');
  if (!c) return;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, canvas.width, canvas.height);
}

/** @param scale 화면 배율(확대) × 기기 화소비 — 흐려지지 않게 캔버스 화소를 맞춘다(최대 2배). */
export function drawFlow(canvas, g, t, scale) {
  const c = canvas?.getContext?.('2d');
  if (!c || !g) return;
  const fb = g.flowBox, ratio = Math.max(1, Math.min(2, scale || 1));
  const W = Math.round(fb.w * ratio), H = Math.round(fb.h * ratio);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, W, H);
  if (!g.flow.length) return;
  c.setTransform(ratio, 0, 0, ratio, -fb.x * ratio, -fb.y * ratio);
  c.lineCap = 'round';
  c.globalCompositeOperation = 'lighter';
  const live = lightsAt(g.flow, g.period, t);
  for (const [b0, b1, color, width] of BANDS) {
    c.beginPath();
    for (const { f, head } of live) {
      const a = head - TAIL + TAIL * b0, z = head - TAIL + TAIL * b1;
      if (f.rev) trace(c, f.pts, 1 - z, 1 - a); else trace(c, f.pts, a, z);
    }
    c.strokeStyle = color; c.lineWidth = width;
    c.stroke();
  }
}
