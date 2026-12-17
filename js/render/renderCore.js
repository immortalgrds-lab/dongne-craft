// =========================================================
// 캔버스 초기화, 원근 보조, 공통 도형(그림자/라벨/조준원/섬광), 전장의 안개, 미니맵 렌더링
// =========================================================

const viewportEl = document.getElementById('gameViewport');
const canvas = document.getElementById('battleCanvas');
const ctx = canvas.getContext('2d');

const FOG_SCALE = 0.5;
const fogCanvas = document.createElement('canvas');
const fogCtx = fogCanvas.getContext('2d');

const minimapCanvas = document.getElementById('minimapCanvas');
const minimapCtx = minimapCanvas.getContext('2d');
const minimapRoadCanvas = document.createElement('canvas');
const minimapRoadCtx = minimapRoadCanvas.getContext('2d');
let cachedMinimapGraph = null;

function resizeCanvas() {
  const w = viewportEl ? viewportEl.clientWidth : window.innerWidth;
  const h = viewportEl ? viewportEl.clientHeight : window.innerHeight;
  canvas.width = w;
  canvas.height = h;
  fogCanvas.width = Math.max(1, Math.round(w * FOG_SCALE));
  fogCanvas.height = Math.max(1, Math.round(h * FOG_SCALE));
  if (typeof map !== 'undefined' && map) map.resize();
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function getSafePerspective(screenY) {
  return (typeof getPerspectiveScale === 'function') ? getPerspectiveScale(screenY) : 1.0;
}

// 통일된 남동쪽(SE) 부드러운 접지 그림자
function drawGroundShadow(rx, ry, tilt, squashY, offsetX = 5, offsetY = 4, alpha = 0.36) {
  ctx.save();
  ctx.scale(1, squashY);
  const ox = offsetX * (0.4 + tilt * 0.9);
  const oy = offsetY * (0.4 + tilt * 0.85);
  const grad = ctx.createRadialGradient(ox, oy, rx * 0.22, ox, oy, rx);
  grad.addColorStop(0, `rgba(9, 14, 26, ${alpha})`);
  grad.addColorStop(0.7, `rgba(9, 14, 26, ${alpha * 0.55})`);
  grad.addColorStop(1, 'rgba(9, 14, 26, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(ox, oy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// 2.5D 가독성용 반투명 캡슐 라벨
function drawLabelPill(text, x, y, fillColor = '#f8fafc', borderColor = 'rgba(148,163,184,0.6)', fontSize = 12) {
  ctx.save();
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(text).width;
  const boxW = tw + 16;
  const boxH = fontSize + 7;
  const rx = x - boxW / 2;
  const ry = y - boxH / 2;
  const r = boxH / 2;

  ctx.beginPath();
  ctx.moveTo(rx + r, ry);
  ctx.lineTo(rx + boxW - r, ry);
  ctx.quadraticCurveTo(rx + boxW, ry, rx + boxW, ry + r);
  ctx.lineTo(rx + boxW, ry + boxH - r);
  ctx.quadraticCurveTo(rx + boxW, ry + boxH, rx + boxW - r, ry + boxH);
  ctx.lineTo(rx + r, ry + boxH);
  ctx.quadraticCurveTo(rx, ry + boxH, rx, ry + boxH - r);
  ctx.lineTo(rx, ry + r);
  ctx.quadraticCurveTo(rx, ry, rx + r, ry);
  ctx.closePath();

  ctx.fillStyle = 'rgba(9, 14, 26, 0.76)';
  ctx.fill();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = fillColor;
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function drawTargetReticle(pt, radius, frame, scale, squashY) {
  const pulse = 2 + Math.sin(frame * 0.2) * 2;
  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(scale, scale * squashY);
  ctx.beginPath();
  ctx.arc(0, 0, radius + 6 + pulse, 0, Math.PI * 2);
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawMuzzleFlash(x, y, size, isPlasma = false) {
  ctx.save();
  ctx.translate(x, y);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, size);
  if (isPlasma) {
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.45, '#7dd3fc');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
  } else {
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.4, '#fef08a');
    grad.addColorStop(1, 'rgba(249, 115, 22, 0)');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, size, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFogOfWar(st, squashY) {
  fogCtx.save();
  fogCtx.setTransform(1, 0, 0, 1, 0, 0);
  fogCtx.clearRect(0, 0, fogCanvas.width, fogCanvas.height);

  fogCtx.globalCompositeOperation = 'source-over';
  fogCtx.fillStyle = 'rgba(15, 23, 42, 0.56)';
  fogCtx.fillRect(0, 0, fogCanvas.width, fogCanvas.height);

  fogCtx.globalCompositeOperation = 'destination-out';
  fogCtx.scale(FOG_SCALE, FOG_SCALE);

  const punchVision = (lat, lng, radiusDeg) => {
    const c = project(lat, lng);
    const edge = project(lat + radiusDeg, lng);
    const pxR = Math.max(30, Math.hypot(edge.x - c.x, edge.y - c.y) / Math.max(0.5, squashY));

    fogCtx.save();
    fogCtx.translate(c.x, c.y);
    fogCtx.scale(1, squashY);
    const grad = fogCtx.createRadialGradient(0, 0, pxR * 0.65, 0, 0, pxR);
    grad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    fogCtx.fillStyle = grad;
    fogCtx.beginPath();
    fogCtx.arc(0, 0, pxR, 0, Math.PI * 2);
    fogCtx.fill();
    fogCtx.restore();
  };

  punchVision(st.pBase.lat, st.pBase.lng, VISION_RANGE.base);
  if (st.landmark.owner === 'player') {
    punchVision(st.landmark.lat, st.landmark.lng, VISION_RANGE.landmark);
  }
  st.turrets.forEach(t => {
    if (t.team === 'player') punchVision(t.lat, t.lng, VISION_RANGE.turret);
  });
  st.units.forEach(u => {
    if (u.team === 'player') {
      punchVision(u.lat, u.lng, VISION_RANGE[u.kind] || 0.00085);
    }
  });

  fogCtx.restore();
  ctx.drawImage(fogCanvas, 0, 0, canvas.width, canvas.height);
}

function drawMinimap() {
  const wrap = document.getElementById('minimapWrap');
  if (!battleState || !battleState.visualBounds || !wrap || wrap.classList.contains('hidden')) return;
  const st = battleState;
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;

  if (cachedMinimapGraph !== st.roadGraph || minimapRoadCanvas.width !== w || minimapRoadCanvas.height !== h) {
    cachedMinimapGraph = st.roadGraph;
    minimapRoadCanvas.width = w;
    minimapRoadCanvas.height = h;
    minimapRoadCtx.fillStyle = '#09111f';
    minimapRoadCtx.fillRect(0, 0, w, h);

    minimapRoadCtx.strokeStyle = '#1e293b';
    minimapRoadCtx.lineWidth = 1.1;
    minimapRoadCtx.beginPath();
    for (const edge of st.roadGraph.edges) {
      const a = latLngToMinimap(st.roadGraph.nodes[edge.u].lat, st.roadGraph.nodes[edge.u].lng);
      const b = latLngToMinimap(st.roadGraph.nodes[edge.v].lat, st.roadGraph.nodes[edge.v].lng);
      minimapRoadCtx.moveTo(a.x, a.y);
      minimapRoadCtx.lineTo(b.x, b.y);
    }
    minimapRoadCtx.stroke();
  }

  minimapCtx.drawImage(minimapRoadCanvas, 0, 0);

  const vb = st.visualBounds;
  const degSpan = Math.max(0.0001, vb[1][1] - vb[0][1]);
  const drawMiniVision = (lat, lng, rDeg) => {
    const p = latLngToMinimap(lat, lng);
    const rPx = (rDeg / degSpan) * h;
    minimapCtx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    minimapCtx.beginPath();
    minimapCtx.arc(p.x, p.y, rPx, 0, Math.PI * 2);
    minimapCtx.fill();
  };
  drawMiniVision(st.pBase.lat, st.pBase.lng, VISION_RANGE.base);
  if (st.landmark.owner === 'player') drawMiniVision(st.landmark.lat, st.landmark.lng, VISION_RANGE.landmark);
  st.turrets.forEach(t => { if (t.team === 'player') drawMiniVision(t.lat, t.lng, VISION_RANGE.turret); });
  st.units.forEach(u => {
    if (u.team === 'player') drawMiniVision(u.lat, u.lng, VISION_RANGE[u.kind] || 0.00085);
  });

  const lm = latLngToMinimap(st.landmark.lat, st.landmark.lng);
  minimapCtx.fillStyle = st.landmark.owner === 'player' ? '#38bdf8' : (st.landmark.owner === 'enemy' ? '#ef4444' : '#facc15');
  minimapCtx.beginPath();
  minimapCtx.arc(lm.x, lm.y, 3.5, 0, Math.PI * 2);
  minimapCtx.fill();

  const pb = latLngToMinimap(st.pBase.lat, st.pBase.lng);
  minimapCtx.fillStyle = '#0284c7';
  minimapCtx.strokeStyle = '#ffffff';
  minimapCtx.lineWidth = 1.1;
  minimapCtx.fillRect(pb.x - 4, pb.y - 4, 8, 8);
  minimapCtx.strokeRect(pb.x - 4, pb.y - 4, 8, 8);

  if (st.eBase.discovered) {
    const eb = latLngToMinimap(st.eBase.lat, st.eBase.lng);
    minimapCtx.fillStyle = '#dc2626';
    minimapCtx.strokeStyle = '#ffffff';
    minimapCtx.fillRect(eb.x - 4, eb.y - 4, 8, 8);
    minimapCtx.strokeRect(eb.x - 4, eb.y - 4, 8, 8);
  }

  st.turrets.forEach(t => {
    const p = latLngToMinimap(t.lat, t.lng);
    minimapCtx.fillStyle = t.team === 'player' ? '#34d399' : '#f87171';
    minimapCtx.fillRect(p.x - 2.2, p.y - 2.2, 4.4, 4.4);
  });

  st.units.forEach(u => {
    if (u.team === 'enemy' && !isPointInVision(u.lat, u.lng)) return;
    const p = latLngToMinimap(u.lat, u.lng);
    minimapCtx.fillStyle = u.team === 'player' ? '#38bdf8' : '#ef4444';
    minimapCtx.beginPath();
    minimapCtx.arc(p.x, p.y, u.kind === 'tank' ? 2.4 : 1.8, 0, Math.PI * 2);
    minimapCtx.fill();
  });

  const bounds = map.getBounds();
  const nw = latLngToMinimap(bounds.getNorth(), bounds.getWest());
  const se = latLngToMinimap(bounds.getSouth(), bounds.getEast());
  minimapCtx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  minimapCtx.lineWidth = 1.1;
  minimapCtx.strokeRect(nw.x, nw.y, se.x - nw.x, se.y - nw.y);
}