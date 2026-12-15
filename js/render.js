// =========================================================
// 와이드 뷰포트 캔버스 (그룹 이동 단일 점선·도착 지점 표시 + 적 포탑 조준 + 안개 4배 가속 + 미니맵 캐싱 + 탱크 1.5배·전투기 1.8배)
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

  // 정적 도로망 배경은 전투당 1회만 오프스크린에 캐싱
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

// 슬림 고층 3D 군사 방어 타워 (연사 시 총신 반동 + 쌍열 섬광)
function drawTurretShape(t, pt, frame, scale, tilt, squashY) {
  const isPlayer = (t.team === 'player');
  const atkLv = (isPlayer && battleState && battleState.upgrades) ? battleState.upgrades.atk : 0;
  const accent = isPlayer ? (atkLv >= 3 ? '#facc15' : '#34d399') : '#ef4444';
  const dark   = isPlayer ? '#065f46' : '#7f1d1d';

  const padH = 5 * tilt;
  const towerH = 26 * tilt;
  const taper = 1 - 0.24 * tilt;

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(scale, scale);

  ctx.save();
  ctx.scale(1, squashY);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.44)';
  ctx.beginPath();
  ctx.ellipse(3 * tilt, 2, 9, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const padRaw = [
    [-4, -8], [4, -8], [8, -4], [8, 4],
    [4, 8], [-4, 8], [-8, 4], [-8, -4]
  ];
  const padBot = padRaw.map(([x, y]) => ({ x, y: y * squashY }));
  const padTop = padRaw.map(([x, y]) => ({ x, y: y * squashY - padH }));

  const drawQuad = (aPts, bPts, i, j, fill) => {
    ctx.beginPath();
    ctx.moveTo(aPts[i].x, aPts[i].y);
    ctx.lineTo(aPts[j].x, aPts[j].y);
    ctx.lineTo(bPts[j].x, bPts[j].y);
    ctx.lineTo(bPts[i].x, bPts[i].y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  };

  if (padH > 0.5) {
    drawQuad(padBot, padTop, 6, 5, '#475569');
    drawQuad(padBot, padTop, 5, 4, '#334155');
    drawQuad(padBot, padTop, 4, 3, '#1e293b');
  }
  ctx.beginPath();
  padTop.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = '#64748b';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.0;
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.translate(0, -padH);
  ctx.scale(1, squashY);
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.7)';
  ctx.lineWidth = 0.9;
  ctx.setLineDash([2, 2]);
  ctx.beginPath();
  ctx.arc(0, 0, 6.25, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  const shaftRaw = [
    [-2.75, -5.5], [2.75, -5.5], [5.5, -2.75], [5.5, 2.75],
    [2.75, 5.5], [-2.75, 5.5], [-5.5, 2.75], [-5.5, -2.75]
  ];
  const shBot = shaftRaw.map(([x, y]) => ({ x, y: y * squashY - padH }));
  const shTop = shaftRaw.map(([x, y]) => ({ x: x * taper, y: y * taper * squashY - padH - towerH }));

  if (towerH > 1) {
    drawQuad(shBot, shTop, 6, 5, isPlayer ? '#475569' : '#991b1b');
    drawQuad(shBot, shTop, 5, 4, isPlayer ? '#334155' : '#7f1d1d');
    drawQuad(shBot, shTop, 4, 3, isPlayer ? '#1e293b' : '#450a0a');

    const midY = (shBot[4].y + shTop[4].y) / 2;
    ctx.fillStyle = accent;
    ctx.fillRect(-1.9, midY - 1.2, 3.8, 2.4);
  }

  const topY = -padH - towerH;
  ctx.beginPath();
  shTop.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.0;
  ctx.fill();
  ctx.stroke();

  const isFiringBurst = (t.fireFlash > 0 && t.fireFlash % 2 === 1);
  const recoil = isFiringBurst ? -2.8 : 0;
  ctx.save();
  ctx.translate(0, topY - 2 * tilt);
  ctx.scale(0.5, 0.5 * squashY);
  ctx.rotate(t.angle);

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(3 + recoil, -4.8, 17 + atkLv * 2, 2.8);
  ctx.fillRect(3 + recoil, 2.0, 17 + atkLv * 2, 2.8);
  ctx.fillStyle = atkLv >= 2 ? '#facc15' : '#cbd5e1';
  ctx.fillRect(14 + recoil, -4.4, 6.5 + atkLv * 1.5, 2.0);
  ctx.fillRect(14 + recoil, 2.4, 6.5 + atkLv * 1.5, 2.0);

  ctx.fillStyle = dark;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(8, -6); ctx.lineTo(-7, -8.5); ctx.lineTo(-10, -4);
  ctx.lineTo(-10, 4); ctx.lineTo(-7, 8.5); ctx.lineTo(8, 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (isFiringBurst) {
    drawMuzzleFlash(22 + atkLv * 2, -3.4, 7.5 + atkLv, atkLv >= 3);
    drawMuzzleFlash(22 + atkLv * 2, 3.4, 7.5 + atkLv, atkLv >= 3);
  }
  ctx.restore();

  const blink = (Math.sin(frame * 0.16 + t.id) > 0) ? 1 : 0.35;
  ctx.beginPath();
  ctx.arc(0, topY - 4 * tilt, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = '#1e293b';
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 0.8;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, topY - 4.4 * tilt, 1.0, 0, Math.PI * 2);
  ctx.fillStyle = isPlayer ? `rgba(52, 211, 153, ${blink})` : `rgba(239, 68, 68, ${blink})`;
  ctx.fill();

  if (t.hp < t.maxHp) {
    const r = Math.max(0, t.hp / t.maxHp);
    ctx.fillStyle = '#000';
    ctx.fillRect(-10, topY - 14, 20, 4);
    ctx.fillStyle = isPlayer ? '#34d399' : '#ef4444';
    ctx.fillRect(-9.5, topY - 13.5, 19 * r, 3);
  }

  ctx.restore();
}

// 대형 2단 3D 장갑 사령부 기지 (미선택 사각 점선 / 선택 정지된 원 점선)
function drawBaseShape(b, pt, frame, isSelected, scale, tilt, squashY) {
  const isPlayer = (b.team === 'player');
  const accent = isPlayer ? '#38bdf8' : '#ef4444';
  const dark   = isPlayer ? '#0369a1' : '#991b1b';

  const padH = 7 * tilt;
  const wallH1 = 17 * tilt;
  const wallH2 = 12 * tilt;
  const taper1 = 1 - 0.12 * tilt;
  const taper2 = 0.62;

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(scale, scale);

  if (isPlayer) {
    ctx.save();
    ctx.scale(1, squashY);
    if (isSelected) {
      ctx.beginPath();
      ctx.arc(0, 0, 56, 0, Math.PI * 2);
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3.4;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.18)';
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(-46, -46, 92, 92);
      ctx.fillRect(-46, -46, 92, 92);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  ctx.save();
  ctx.scale(1, squashY);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
  ctx.fillRect(-35, -27, 79, 72);
  ctx.restore();

  const py = 37 * squashY;
  if (padH > 0.5) {
    ctx.fillStyle = '#334155';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.4;
    ctx.fillRect(-37, py - padH, 74, padH);
    ctx.strokeRect(-37, py - padH, 74, padH);
  }
  ctx.save();
  ctx.translate(0, -padH);
  ctx.scale(1, squashY);
  ctx.fillStyle = '#64748b';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.8;
  ctx.fillRect(-37, -37, 74, 74);
  ctx.strokeRect(-37, -37, 74, 74);

  ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(-33, -33, 66, 66);
  ctx.setLineDash([]);

  ctx.fillStyle = '#475569';
  ctx.fillRect(-10, 24, 20, 12);
  ctx.fillStyle = 'rgba(250, 204, 21, 0.75)';
  ctx.fillRect(-9, 32, 18, 2.2);
  ctx.restore();

  const drawHeavyTurret = (cx, cy) => {
    const sy = cy * squashY - padH;
    const th = 10 * tilt;
    if (th > 0.5) {
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.fillRect(cx - 6, sy - th, 12, th);
      ctx.strokeRect(cx - 6, sy - th, 12, th);
    }
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(cx, sy - th, 6.2, 6.2 * squashY, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const dirX = cx > 0 ? 1 : -1;
    const dirY = cy > 0 ? 1 : -1;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx, sy - th - 1);
    ctx.lineTo(cx + dirX * 7.5, sy - th - 1 + dirY * 4.5 * squashY);
    ctx.moveTo(cx, sy - th + 1.5);
    ctx.lineTo(cx + dirX * 7.5, sy - th + 1.5 + dirY * 4.5 * squashY);
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(cx, sy - th, 2.3, 0, Math.PI * 2);
    ctx.fill();
  };

  drawHeavyTurret(-28, -28);
  drawHeavyTurret(28, -28);

  const basePtsRaw = [
    [-15, -28], [15, -28], [29, -14], [29, 14],
    [15, 28], [-15, 28], [-29, 14], [-29, -14]
  ];
  const bot1 = basePtsRaw.map(([x, y]) => ({ x, y: y * squashY - padH }));
  const top1 = basePtsRaw.map(([x, y]) => ({ x: x * taper1, y: y * taper1 * squashY - padH - wallH1 }));

  const drawQuadWall = (aPts, bPts, i, j, fill) => {
    ctx.beginPath();
    ctx.moveTo(aPts[i].x, aPts[i].y);
    ctx.lineTo(aPts[j].x, aPts[j].y);
    ctx.lineTo(bPts[j].x, bPts[j].y);
    ctx.lineTo(bPts[i].x, bPts[i].y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  };

  if (wallH1 > 1) {
    drawQuadWall(bot1, top1, 6, 5, isPlayer ? '#475569' : '#991b1b');
    drawQuadWall(bot1, top1, 5, 4, isPlayer ? '#334155' : '#7f1d1d');
    drawQuadWall(bot1, top1, 4, 3, isPlayer ? '#1e293b' : '#450a0a');

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-7.5, bot1[4].y - 10 * tilt, 15, 10 * tilt);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-7.5, bot1[4].y - 10 * tilt, 15, 10 * tilt);
  }

  ctx.beginPath();
  top1.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  const roof1Grad = ctx.createLinearGradient(-28, top1[0].y, 28, top1[4].y);
  roof1Grad.addColorStop(0, isPlayer ? '#64748b' : '#b91c1c');
  roof1Grad.addColorStop(0.55, isPlayer ? '#334155' : '#7f1d1d');
  roof1Grad.addColorStop(1, isPlayer ? '#1e293b' : '#450a0a');
  ctx.fillStyle = roof1Grad;
  ctx.strokeStyle = (isPlayer && isSelected) ? '#fef08a' : '#0f172a';
  ctx.lineWidth = (isPlayer && isSelected) ? 2.5 : 1.4;
  ctx.fill();
  ctx.stroke();

  const roof1Y = -padH - wallH1;
  ctx.save();
  ctx.translate(0, roof1Y);
  ctx.scale(taper1, taper1 * squashY);
  ctx.fillStyle = accent;
  ctx.fillRect(-16, -22, 32, 3.6);
  ctx.fillRect(-16, 18.4, 32, 3.6);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(-23, -6, 4.5, 12);
  ctx.fillRect(18.5, -6, 4.5, 12);
  ctx.restore();

  const bot2 = basePtsRaw.map(([x, y]) => ({ x: x * taper2, y: y * taper2 * squashY + roof1Y }));
  const top2 = basePtsRaw.map(([x, y]) => ({ x: x * (taper2 * 0.88), y: y * (taper2 * 0.88) * squashY + roof1Y - wallH2 }));

  if (wallH2 > 1) {
    drawQuadWall(bot2, top2, 6, 5, isPlayer ? '#64748b' : '#b91c1c');
    drawQuadWall(bot2, top2, 5, 4, isPlayer ? '#475569' : '#991b1b');
    drawQuadWall(bot2, top2, 4, 3, isPlayer ? '#1e293b' : '#450a0a');

    const winY = (bot2[4].y + top2[4].y) / 2;
    ctx.fillStyle = isPlayer ? '#7dd3fc' : '#fca5a5';
    ctx.fillRect(-7, winY - 1.8, 14, 3.2);
  }

  ctx.beginPath();
  top2.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = isPlayer ? '#475569' : '#7f1d1d';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.2;
  ctx.fill();
  ctx.stroke();

  drawHeavyTurret(-28, 28);
  drawHeavyTurret(28, 28);

  const roof2Y = roof1Y - wallH2;
  const domeY = roof2Y - 4 * tilt;
  const domeGrad = ctx.createRadialGradient(-3, domeY - 3, 1, 0, domeY, 12);
  domeGrad.addColorStop(0, accent);
  domeGrad.addColorStop(0.6, dark);
  domeGrad.addColorStop(1, '#0f172a');
  ctx.beginPath();
  ctx.arc(0, domeY, 10.5, 0, Math.PI * 2);
  ctx.fillStyle = domeGrad;
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const radarY = domeY - 10 * tilt;
  if (tilt > 0.1) {
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(0, domeY - 3);
    ctx.lineTo(0, radarY);
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(0, radarY);
  ctx.scale(1, squashY);
  ctx.rotate(frame * 0.045 * (isPlayer ? 1 : -1));
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(10, 0); ctx.stroke();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(0, 0, 10, -0.6, 0.6); ctx.stroke();
  ctx.restore();

  const blink = (Math.sin(frame * 0.14) > 0) ? 1 : 0.35;
  ctx.fillStyle = isPlayer ? `rgba(56, 189, 248, ${blink})` : `rgba(239, 68, 68, ${blink})`;
  ctx.beginPath();
  ctx.arc(0, radarY, 3, 0, Math.PI * 2);
  ctx.fill();

  const ratio = Math.max(0, b.hp / b.maxHp);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(-32, radarY - 19, 64, 7);
  ctx.fillStyle = isPlayer ? '#22c55e' : '#ef4444';
  ctx.fillRect(-31, radarY - 18, 62 * ratio, 5);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(isPlayer ? '아군 사령부' : '적군 사령부', 0, py + 15);

  ctx.restore();
}

// 유닛 렌더링 (보병 기본 크기 유지 / 탱크 1.5배 / 전투기 1.8배)
function drawUnitShape(u, pt, frame, isSelected, isHovered, scale, tilt, squashY) {
  const isPlayer = (u.team === 'player');
  const atkLv = (isPlayer && battleState && battleState.upgrades) ? battleState.upgrades.atk : 0;
  const defLv = (isPlayer && battleState && battleState.upgrades) ? battleState.upgrades.def : 0;
  const isMaxElite = (isPlayer && atkLv >= 3 && defLv >= 3);

  const teamAccent = isPlayer ? (atkLv >= 3 ? '#facc15' : '#38bdf8') : '#ef4444';
  const teamDark   = isPlayer ? '#0369a1' : '#991b1b';

  const kindScale = (u.kind === 'fighter') ? 1.8 : (u.kind === 'tank' ? 1.5 : 1.0);
  const unitScale = scale * 0.5 * kindScale;

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(unitScale, unitScale);

  if (isMaxElite) {
    ctx.save();
    ctx.scale(1, squashY);
    const auraR = u.radius + 13;
    const auraGrad = ctx.createRadialGradient(0, 0, u.radius * 0.4, 0, 0, auraR);
    auraGrad.addColorStop(0, 'rgba(250, 204, 21, 0.34)');
    auraGrad.addColorStop(0.7, 'rgba(245, 158, 11, 0.16)');
    auraGrad.addColorStop(1, 'rgba(250, 204, 21, 0)');
    ctx.fillStyle = auraGrad;
    ctx.beginPath();
    ctx.arc(0, 0, auraR, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(frame * 0.05);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, u.radius + 9.5, 0, Math.PI * 0.65);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, u.radius + 9.5, Math.PI, Math.PI * 1.65);
    ctx.stroke();
    ctx.restore();
  }

  // 아군 유닛: 선택 시 정지된 노란색 원 점선 / 미선택 시 정지된 사각 점선
  ctx.save();
  ctx.scale(1, squashY);
  if (isPlayer && isSelected) {
    const circleR = u.radius + 11;
    ctx.beginPath();
    ctx.arc(0, 0, circleR, 0, Math.PI * 2);
    ctx.setLineDash([5, 3]);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 3.2;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.26)';
    ctx.fill();
  } else if (isPlayer) {
    const boxHalf = u.radius + 8;
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = isHovered ? '#fef08a' : 'rgba(56, 189, 248, 0.92)';
    ctx.lineWidth = isHovered ? 2.6 : 2.0;
    ctx.strokeRect(-boxHalf, -boxHalf, boxHalf * 2, boxHalf * 2);
    ctx.setLineDash([]);
    if (isHovered) {
      ctx.fillStyle = 'rgba(254, 240, 138, 0.16)';
      ctx.fillRect(-boxHalf, -boxHalf, boxHalf * 2, boxHalf * 2);
    }
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, u.radius + 6, 0, Math.PI * 2);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.62)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();

  // ==================== 1. 전투기 (FIGHTER) ====================
  if (u.kind === 'fighter') {
    const flyHeight = 46 * tilt;

    if (tilt > 0.15) {
      ctx.save();
      ctx.strokeStyle = isSelected ? 'rgba(250, 204, 21, 0.65)' : 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -flyHeight);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    ctx.save();
    ctx.scale(1, squashY);
    ctx.translate(10 * (1 - tilt), 12 * (1 - tilt));
    ctx.rotate(u.angle);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.beginPath();
    ctx.moveTo(21, 0);
    ctx.lineTo(4, -4); ctx.lineTo(-4, -19); ctx.lineTo(-10, -16);
    ctx.lineTo(-6, -5); ctx.lineTo(-15, -10); ctx.lineTo(-18, -4);
    ctx.lineTo(-14, 0);
    ctx.lineTo(-18, 4); ctx.lineTo(-15, 10); ctx.lineTo(-6, 5);
    ctx.lineTo(-10, 16); ctx.lineTo(-4, 19); ctx.lineTo(4, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    const drawJetBody = (yOff, isTop) => {
      ctx.save();
      ctx.translate(0, -flyHeight - yOff);
      ctx.scale(1, squashY);
      ctx.rotate(u.angle);

      if (isTop) {
        const baseLen = (u.moving ? 13 : 5) + atkLv * 2.5;
        const flameLen = baseLen + Math.sin(frame * 0.8 + u.id) * 3;
        const outerFlame = atkLv >= 3
          ? 'rgba(250, 204, 21, 0.95)'
          : (atkLv >= 2 ? 'rgba(56, 189, 248, 0.95)' : 'rgba(249, 115, 22, 0.9)');
        const innerFlame = atkLv >= 2 ? '#ffffff' : '#e0f2fe';

        ctx.fillStyle = outerFlame;
        ctx.beginPath();
        ctx.moveTo(-14, -4.0); ctx.lineTo(-14 - flameLen, -2); ctx.lineTo(-14, -0.3);
        ctx.moveTo(-14, 0.3);  ctx.lineTo(-14 - flameLen, 2);  ctx.lineTo(-14, 4.0);
        ctx.fill();
        ctx.fillStyle = innerFlame;
        ctx.beginPath();
        ctx.moveTo(-14, -2.5); ctx.lineTo(-14 - flameLen * 0.6, -2); ctx.lineTo(-14, -1.5);
        ctx.moveTo(-14, 1.5);  ctx.lineTo(-14 - flameLen * 0.6, 2);  ctx.lineTo(-14, 2.5);
        ctx.fill();
      }

      ctx.beginPath();
      ctx.moveTo(21, 0);
      ctx.lineTo(5, -3.6); ctx.lineTo(-4, -19); ctx.lineTo(-10, -16);
      ctx.lineTo(-6, -4.5); ctx.lineTo(-15, -10.5); ctx.lineTo(-18, -5);
      ctx.lineTo(-14, -2.5); ctx.lineTo(-14, 2.5); ctx.lineTo(-18, 5);
      ctx.lineTo(-15, 10.5); ctx.lineTo(-6, 4.5); ctx.lineTo(-10, 16);
      ctx.lineTo(-4, 19); ctx.lineTo(5, 3.6);
      ctx.closePath();

      if (!isTop) {
        ctx.fillStyle = '#0f172a';
        ctx.fill();
      } else {
        const wingGrad = ctx.createLinearGradient(0, -19, 0, 19);
        if (isPlayer && defLv >= 1) {
          wingGrad.addColorStop(0, '#0f172a');
          wingGrad.addColorStop(0.5, defLv >= 2 ? '#e2e8f0' : '#94a3b8');
          wingGrad.addColorStop(1, '#0f172a');
        } else {
          wingGrad.addColorStop(0, isPlayer ? '#334155' : '#44403c');
          wingGrad.addColorStop(0.5, isPlayer ? '#cbd5e1' : '#a8a29e');
          wingGrad.addColorStop(1, isPlayer ? '#1e293b' : '#292524');
        }
        ctx.fillStyle = wingGrad;
        ctx.strokeStyle = (isPlayer && defLv >= 2) ? '#38bdf8' : '#0f172a';
        ctx.lineWidth = (isPlayer && defLv >= 2) ? 1.8 : 1.3;
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = teamAccent;
        ctx.beginPath();
        ctx.moveTo(-2, -14.5); ctx.lineTo(-6.5, -13); ctx.lineTo(-4.5, -6.5); ctx.lineTo(-1, -7.5);
        ctx.closePath(); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-2, 14.5); ctx.lineTo(-6.5, 13); ctx.lineTo(-4.5, 6.5); ctx.lineTo(-1, 7.5);
        ctx.closePath(); ctx.fill();

        if (atkLv >= 1) {
          ctx.fillStyle = atkLv >= 3 ? '#facc15' : '#f97316';
          ctx.fillRect(-1, -13.5, 8, 2.4);
          ctx.fillRect(-1, 11.1, 8, 2.4);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(6, -13.1, 2.2, 1.6);
          ctx.fillRect(6, 11.5, 2.2, 1.6);
        }

        if (atkLv >= 3) {
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(-4, -19.5, 9, 2.0);
          ctx.fillRect(-4, 17.5, 9, 2.0);
        }

        const canopyGrad = ctx.createRadialGradient(8, -0.8, 0.5, 6.5, 0, 5.5);
        canopyGrad.addColorStop(0, atkLv >= 3 ? '#fef08a' : '#bae6fd');
        canopyGrad.addColorStop(0.5, atkLv >= 3 ? '#f59e0b' : '#0284c7');
        canopyGrad.addColorStop(1, '#0c4a6e');
        ctx.fillStyle = canopyGrad;
        ctx.beginPath();
        ctx.ellipse(6.5, 0, 5.6, 2.3, 0, 0, Math.PI * 2);
        ctx.fill();

        if (u.fireFlash > 0) {
          drawMuzzleFlash(16, -5, 6.5 + atkLv * 1.5, atkLv >= 2);
          drawMuzzleFlash(16, 5, 6.5 + atkLv * 1.5, atkLv >= 2);
        }

        if (defLv >= 3) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
          ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.ellipse(1, 0, 23, 21, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    };

    if (tilt > 0.1) drawJetBody(0, false);
    drawJetBody(3.5 * tilt, true);

    if (tilt > 0.15) {
      const cosA = Math.cos(u.angle), sinA = Math.sin(u.angle);
      const tx = -11 * cosA;
      const ty = (-11 * sinA) * squashY - flyHeight - 3.5 * tilt;
      ctx.fillStyle = isPlayer ? '#64748b' : '#78716c';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tx - 3, ty);
      ctx.lineTo(tx - 6, ty - 7 * tilt);
      ctx.lineTo(tx + 2, ty - 2 * tilt);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

  // ==================== 2. 전차 (TANK) ====================
  } else if (u.kind === 'tank') {
    const hullH = 7.5 * tilt;
    const turretH = 5.5 * tilt;
    const recoil = u.fireFlash > 3 ? -2.5 : 0;

    ctx.save();
    ctx.scale(1, squashY);
    ctx.rotate(u.angle);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.fillRect(-14, -11, 31, 26);
    ctx.restore();

    const hullLayers = tilt > 0.1 ? 4 : 1;
    for (let i = 0; i < hullLayers; i++) {
      const yOff = (i / Math.max(1, hullLayers - 1)) * hullH;
      const isTop = (i === hullLayers - 1);
      ctx.save();
      ctx.translate(0, -yOff);
      ctx.scale(1, squashY);
      ctx.rotate(u.angle);

      ctx.fillStyle = isTop ? '#1e293b' : '#0f172a';
      ctx.fillRect(-15, -13, 30, 5.8);
      ctx.fillRect(-15, 7.2, 30, 5.8);

      if (isTop && defLv >= 1) {
        ctx.fillStyle = defLv >= 2 ? '#38bdf8' : '#94a3b8';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 0.9;
        ctx.fillRect(-13, -14.8, 26, 2.4);
        ctx.strokeRect(-13, -14.8, 26, 2.4);
        ctx.fillRect(-13, 12.4, 26, 2.4);
        ctx.strokeRect(-13, 12.4, 26, 2.4);
      }

      if (isTop && defLv >= 2) {
        ctx.fillStyle = '#facc15';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.fillRect(13.2, -11, 3.2, 22);
        ctx.strokeRect(13.2, -11, 3.2, 22);
      }

      ctx.fillStyle = isTop
        ? (isPlayer ? '#475569' : '#7f1d1d')
        : (isPlayer ? '#1e293b' : '#450a0a');
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.fillRect(-13, -8.5, 26, 17);
      if (isTop) {
        ctx.strokeRect(-13, -8.5, 26, 17);
        const treadShift = u.moving ? (frame % 6) : 0;
        ctx.strokeStyle = '#64748b';
        for (let x = -13 + (treadShift * 0.7); x <= 13; x += 4.0) {
          ctx.beginPath();
          ctx.moveTo(x, -13); ctx.lineTo(x, -7.2);
          ctx.moveTo(x, 7.2); ctx.lineTo(x, 13);
          ctx.stroke();
        }
        ctx.fillStyle = teamAccent;
        ctx.fillRect(9.5, -6.5, 2.4, 13);
      }
      ctx.restore();
    }

    const turretLayers = tilt > 0.1 ? 3 : 1;
    for (let i = 0; i < turretLayers; i++) {
      const yOff = hullH + (i / Math.max(1, turretLayers - 1)) * turretH;
      const isTop = (i === turretLayers - 1);
      ctx.save();
      ctx.translate(0, -yOff);
      ctx.scale(1, squashY);
      ctx.rotate(u.angle);

      if (isTop) {
        if (atkLv >= 2) {
          const barrelLen = atkLv >= 3 ? 23 : 20;
          ctx.fillStyle = atkLv >= 3 ? '#1e293b' : '#475569';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1;
          ctx.fillRect(3 + recoil, -4.6, barrelLen, 3.2);
          ctx.strokeRect(3 + recoil, -4.6, barrelLen, 3.2);
          ctx.fillRect(3 + recoil, 1.4, barrelLen, 3.2);
          ctx.strokeRect(3 + recoil, 1.4, barrelLen, 3.2);

          if (atkLv >= 3) {
            ctx.fillStyle = '#38bdf8';
            ctx.fillRect(6 + recoil, -3.5, barrelLen - 4, 1.1);
            ctx.fillRect(6 + recoil, 2.5, barrelLen - 4, 1.1);
            ctx.fillStyle = '#facc15';
            ctx.fillRect(barrelLen + 1 + recoil, -5.0, 3.2, 4.0);
            ctx.fillRect(barrelLen + 1 + recoil, 1.0, 3.2, 4.0);
          } else {
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(21.5 + recoil, -4.8, 2.6, 3.6);
            ctx.fillRect(21.5 + recoil, 1.2, 2.6, 3.6);
          }
        } else {
          const barrelLen = atkLv >= 1 ? 22 : 19;
          const barrelW = atkLv >= 1 ? 4.8 : 4.0;
          ctx.fillStyle = '#475569';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1;
          ctx.fillRect(3 + recoil, -barrelW / 2, barrelLen, barrelW);
          ctx.strokeRect(3 + recoil, -barrelW / 2, barrelLen, barrelW);
          ctx.fillStyle = atkLv >= 1 ? '#facc15' : '#64748b';
          ctx.fillRect(10.5 + recoil, -3.1, 5.2, 6.2);
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(barrelLen + 1.5 + recoil, -2.8, 2.8, 5.6);
        }
      }

      ctx.fillStyle = isTop
        ? (isPlayer ? '#1e3a5f' : '#991b1b')
        : (isPlayer ? '#0f172a' : '#450a0a');
      ctx.strokeStyle = isTop ? (defLv >= 2 ? '#facc15' : teamAccent) : '#0f172a';
      ctx.lineWidth = isTop && defLv >= 2 ? 2.0 : 1.3;
      ctx.beginPath();
      ctx.moveTo(8 + recoil * 0.3, -4.5);
      ctx.lineTo(1.5 + recoil * 0.3, -7.6);
      ctx.lineTo(-7.5 + recoil * 0.3, -6.5);
      ctx.lineTo(-7.5 + recoil * 0.3, 6.5);
      ctx.lineTo(1.5 + recoil * 0.3, 7.6);
      ctx.lineTo(8 + recoil * 0.3, 4.5);
      ctx.closePath();
      ctx.fill();
      if (isTop) {
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(-1.8 + recoil * 0.3, -2.2, 2.7, 0, Math.PI * 2);
        ctx.fillStyle = teamDark;
        ctx.fill();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        if (u.fireFlash > 0) {
          if (atkLv >= 2) {
            drawMuzzleFlash(26, -3.0, 9 + atkLv * 1.5, atkLv >= 3);
            drawMuzzleFlash(26, 3.0, 9 + atkLv * 1.5, atkLv >= 3);
          } else {
            drawMuzzleFlash(24 + atkLv * 2, 0, 10.5 + atkLv * 1.5, false);
          }
        }
      }
      ctx.restore();
    }

    if (defLv >= 3) {
      ctx.save();
      ctx.translate(0, -hullH * 0.5);
      ctx.scale(1, squashY);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.88)';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, 19.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

  // ==================== 3. 보병 (MARINE) ====================
  } else {
    if (tilt > 0.25) {
      const faceDir = Math.cos(u.angle) >= 0 ? 1 : -1;
      const stride = u.moving ? Math.sin(frame * 0.32 + u.id) * 4.2 : 0;
      const bob = u.moving ? Math.abs(Math.cos(frame * 0.32 + u.id)) * 1.8 : 0;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.38)';
      ctx.beginPath();
      ctx.ellipse(0, 1, 7.5, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-2, -7 - bob); ctx.lineTo(-2.5 - stride * 0.7, 0);
      ctx.moveTo(2, -7 - bob);  ctx.lineTo(2.5 + stride * 0.7, 0);
      ctx.stroke();

      ctx.fillStyle = isPlayer ? '#1e3a5f' : '#571c1c';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.fillRect(faceDir === 1 ? -7.5 : 3.5, -16 - bob, 4, 8);
      ctx.strokeRect(faceDir === 1 ? -7.5 : 3.5, -16 - bob, 4, 8);

      const vestGrad = ctx.createLinearGradient(-5, -17 - bob, 5, -7 - bob);
      vestGrad.addColorStop(0, isPlayer ? '#475569' : '#991b1b');
      vestGrad.addColorStop(1, isPlayer ? '#1e293b' : '#450a0a');
      ctx.fillStyle = vestGrad;
      ctx.fillRect(-4.8, -16.5 - bob, 9.6, 10);
      ctx.strokeRect(-4.8, -16.5 - bob, 9.6, 10);

      if (defLv >= 1) {
        ctx.fillStyle = defLv >= 2 ? '#facc15' : '#38bdf8';
        ctx.fillRect(-6.8, -16.5 - bob, 2.8, 4.2);
        ctx.fillRect(4.0, -16.5 - bob, 2.8, 4.2);
      }

      const gunLen = 13 + atkLv * 2.2;
      const gunX = Math.cos(u.angle) * gunLen;
      const gunY = Math.sin(u.angle) * gunLen * squashY;
      ctx.strokeStyle = atkLv >= 3 ? '#facc15' : '#0f172a';
      ctx.lineWidth = 2.8 + atkLv * 0.4;
      ctx.beginPath();
      ctx.moveTo(0, -12.5 - bob);
      ctx.lineTo(gunX, -12.5 - bob + gunY);
      ctx.stroke();
      ctx.strokeStyle = atkLv >= 2 ? '#38bdf8' : '#cbd5e1';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(gunX * 0.55, -12.5 - bob + gunY * 0.55);
      ctx.lineTo(gunX, -12.5 - bob + gunY);
      ctx.stroke();

      const helmY = -20.5 - bob;
      const helmGrad = ctx.createRadialGradient(faceDir * 1.5, helmY - 1.5, 0.8, 0, helmY, 5.2);
      helmGrad.addColorStop(0, isPlayer ? '#7dd3fc' : '#fca5a5');
      helmGrad.addColorStop(0.55, isPlayer ? '#0284c7' : '#dc2626');
      helmGrad.addColorStop(1, isPlayer ? '#0c4a6e' : '#7f1d1d');
      ctx.beginPath();
      ctx.arc(0, helmY, 5.0, 0, Math.PI * 2);
      ctx.fillStyle = helmGrad;
      ctx.fill();
      ctx.strokeStyle = defLv >= 2 ? '#facc15' : '#0f172a';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = defLv >= 2 ? '#38bdf8' : 'rgba(255, 255, 255, 0.78)';
      ctx.fillRect(faceDir === 1 ? 1.2 : -4.4, helmY - 1.2, 3.4, 2.2);

      if (u.fireFlash > 0) {
        drawMuzzleFlash(gunX, -12.5 - bob + gunY, 6.5 + atkLv * 1.6, atkLv >= 2);
      }

      if (defLv >= 3) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
        ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(0, -12 - bob, 11, 14, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else {
      ctx.rotate(u.angle);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.beginPath();
      ctx.ellipse(2, 2.5, 8.0, 9.0, 0, 0, Math.PI * 2);
      ctx.fill();

      const stride = u.moving ? Math.sin(frame * 0.32 + u.id) * 3.6 : 0;
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.ellipse(stride, -4.3, 3.5, 2.1, 0, 0, Math.PI * 2);
      ctx.ellipse(-stride, 4.3, 3.5, 2.1, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isPlayer ? '#1e3a5f' : '#571c1c';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.fillRect(-7.8, -4.8, 4.8, 9.6);
      ctx.strokeRect(-7.8, -4.8, 4.8, 9.6);

      ctx.fillStyle = isPlayer ? '#334155' : '#7f1d1d';
      ctx.beginPath();
      ctx.ellipse(-0.5, 0, 5.2, 8.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (defLv >= 1) {
        ctx.fillStyle = defLv >= 2 ? '#facc15' : '#38bdf8';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 0.8;
        ctx.fillRect(-3.5, -9.8, 6.0, 2.8);
        ctx.strokeRect(-3.5, -9.8, 6.0, 2.8);
        ctx.fillRect(-3.5, 7.0, 6.0, 2.8);
        ctx.strokeRect(-3.5, 7.0, 6.0, 2.8);
      }

      const gunLen = 12.5 + atkLv * 2.4;
      const gunW = 2.4 + atkLv * 0.45;
      ctx.fillStyle = atkLv >= 3 ? '#facc15' : '#0f172a';
      ctx.fillRect(2.5, 1.2, gunLen, gunW);
      ctx.fillStyle = atkLv >= 2 ? '#38bdf8' : '#cbd5e1';
      ctx.fillRect(9.5, 1.6, gunLen - 6, gunW - 0.8);

      const helmGrad = ctx.createRadialGradient(2.2, -1.5, 0.8, 0.5, 0, 5.6);
      helmGrad.addColorStop(0, isPlayer ? '#7dd3fc' : '#fca5a5');
      helmGrad.addColorStop(0.55, isPlayer ? '#0284c7' : '#dc2626');
      helmGrad.addColorStop(1, isPlayer ? '#0c4a6e' : '#7f1d1d');
      ctx.beginPath();
      ctx.arc(0.5, 0, 5.6, 0, Math.PI * 2);
      ctx.fillStyle = helmGrad;
      ctx.fill();
      ctx.strokeStyle = defLv >= 2 ? '#facc15' : '#0f172a';
      ctx.lineWidth = defLv >= 2 ? 1.5 : 1.1;
      ctx.stroke();

      if (defLv >= 2) {
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(4.2, -2.6, 2.0, 5.2);
      }

      if (u.fireFlash > 0) {
        drawMuzzleFlash(4 + gunLen, 2.5, 6.8 + atkLv * 1.6, atkLv >= 2);
      }

      if (defLv >= 3) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.88)';
        ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0.5, 0, 11.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  if (u.hp < u.maxHp) {
    const barY = (u.kind === 'fighter') ? (-46 * tilt - 18) : (u.kind === 'marine' && tilt > 0.25 ? -29 : u.radius + 7);
    const r = Math.max(0, u.hp / u.maxHp);
    ctx.fillStyle = '#000';
    ctx.fillRect(-13, barY, 26, 5);
    ctx.fillStyle = isPlayer ? '#22c55e' : '#ef4444';
    ctx.fillRect(-13, barY, 26 * r, 5);
  }

  ctx.restore();
}

function drawExplosions(st, s) {
  st.explosions.forEach(ex => {
    const pt = project(ex.lat, ex.lng);
    const t = 1 - ex.life / ex.maxLife;
    const baseR = (10 + t * 30) * ex.scale * s;

    ctx.save();
    ctx.translate(pt.x, pt.y);

    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, baseR);
    grad.addColorStop(0, `rgba(255, 255, 255, ${1 - t})`);
    grad.addColorStop(0.35, `rgba(250, 204, 21, ${(1 - t) * 0.9})`);
    grad.addColorStop(0.7, `rgba(249, 115, 22, ${(1 - t) * 0.7})`);
    grad.addColorStop(1, 'rgba(30, 41, 59, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, baseR, 0, Math.PI * 2);
    ctx.fill();

    ex.sparks.forEach(sp => {
      const sx = sp.vx * t * 42 * ex.scale * s;
      const sy = sp.vy * t * 42 * ex.scale * s - Math.sin(t * Math.PI) * 14 * s;
      ctx.fillStyle = `rgba(254, 240, 138, ${1 - t})`;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(1.2, 2.6 * (1 - t) * s), 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.restore();
    ex.life--;
  });
  st.explosions = st.explosions.filter(ex => ex.life > 0);
}

function drawBattle() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const st = battleState;
  const s = getZoomScale();
  const { tilt, squashY } = get3DParams();
  const playerAtkLv = (st.upgrades) ? st.upgrades.atk : 0;

  if (st.visualBounds) {
    const sw = project(st.visualBounds[0][1], st.visualBounds[0][0]);
    const ne = project(st.visualBounds[1][1], st.visualBounds[1][0]);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(sw.x, ne.y, ne.x - sw.x, sw.y - ne.y);
    ctx.setLineDash([]);
  }

  const targetedIds = new Set();
  st.units.forEach(u => {
    if (u.team === 'player' && u.attackTargetId !== null) targetedIds.add(u.attackTargetId);
  });

  if (st.baseSelected && st.rallyPoint) {
    const p1 = project(st.pBase.lat, st.pBase.lng);
    const p2 = project(st.rallyPoint.lat, st.rallyPoint.lng);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 2.5 * Math.min(1.5, s);
    ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = `${Math.round(18 * Math.min(1.8, s))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('🚩', p2.x, p2.y - 4);
  }

  // 이동 경로 점선: 함께 이동 명령을 받은 유닛들은 부대 중심 → 클릭된 지점으로 단일 점선 표시
  const moveOrderGroups = new Map();
  st.units.forEach(u => {
    if (u.team === 'player' && u.path.length > 0) {
      const key = u.moveOrderId ? `order_${u.moveOrderId}` : `solo_${u.id}`;
      let grp = moveOrderGroups.get(key);
      if (!grp) {
        grp = {
          units: [],
          dest: u.moveOrderDest || u.path[u.path.length - 1],
          isSelected: false,
          isChasing: false,
          allAir: true
        };
        moveOrderGroups.set(key, grp);
      }
      grp.units.push(u);
      if (st.selectedUnitIds.includes(u.id)) grp.isSelected = true;
      if (u.attackTargetId !== null) grp.isChasing = true;
      if (u.type !== 'air') grp.allAir = false;
    }
  });

  moveOrderGroups.forEach(grp => {
    const strokeColor = grp.isChasing
      ? 'rgba(239, 68, 68, 0.92)'
      : (grp.isSelected
          ? 'rgba(250, 204, 21, 0.95)'
          : (grp.allAir ? 'rgba(56, 189, 248, 0.6)' : 'rgba(22, 163, 74, 0.82)'));
    const lineW = ((grp.isSelected || grp.isChasing) ? 3.2 : 2.3) * Math.min(1.6, Math.max(0.8, s));

    const destPt = project(grp.dest.lat, grp.dest.lng);
    ctx.beginPath();

    if (grp.units.length === 1) {
      const u = grp.units[0];
      const startPt = project(u.lat, u.lng);
      ctx.moveTo(startPt.x, startPt.y);
      for (let i = 0; i < u.path.length; i++) {
        const wp = (i === u.path.length - 1 && u.moveOrderDest) ? u.moveOrderDest : u.path[i];
        const p = project(wp.lat, wp.lng);
        ctx.lineTo(p.x, p.y);
      }
    } else {
      let sumLat = 0, sumLng = 0;
      for (const u of grp.units) {
        sumLat += u.lat;
        sumLng += u.lng;
      }
      const centerPt = project(sumLat / grp.units.length, sumLng / grp.units.length);
      ctx.moveTo(centerPt.x, centerPt.y);
      ctx.lineTo(destPt.x, destPt.y);
    }

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineW;
    ctx.setLineDash([6, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 클릭된 정확한 이동 도착 지점 표시
    if (!grp.isChasing) {
      const scaleClamped = Math.min(1.5, Math.max(0.85, s));
      ctx.save();
      ctx.translate(destPt.x, destPt.y);
      ctx.scale(1, squashY);
      ctx.beginPath();
      ctx.arc(0, 0, 6.5 * scaleClamped, 0, Math.PI * 2);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 2.0;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 2.5 * scaleClamped, 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.fill();
      ctx.restore();
    }
  });

  const lmPt = project(st.landmark.lat, st.landmark.lng);
  const lmColor = st.landmark.owner === 'player' ? '#0284c7' : (st.landmark.owner === 'enemy' ? '#dc2626' : '#d97706');
  const progRatio = Math.abs(st.landmark.progress) / 100;
  const progColor = st.landmark.progress >= 0 ? '#38bdf8' : '#ef4444';

  ctx.save();
  ctx.translate(lmPt.x, lmPt.y);
  ctx.scale(s, s);
  ctx.save();
  ctx.scale(1, squashY);

  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.strokeStyle = lmColor;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = lmColor + '33';
  ctx.fill();

  if (progRatio > 0.01) {
    ctx.beginPath();
    ctx.arc(0, 0, 32, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progRatio);
    ctx.strokeStyle = progColor;
    ctx.lineWidth = 4.5;
    ctx.stroke();
  }
  ctx.restore();

  const lmName = st.landmark.name || '랜드마크';
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'center';
  let lmLabel = `🏛️ ${lmName} (주둔 시 자원 2배)`;
  if (st.landmark.contested) {
    ctx.fillStyle = '#d97706';
    lmLabel = `🏛️ ${lmName} 교전 중`;
  } else if (st.landmark.owner === 'player') {
    ctx.fillStyle = '#0369a1';
    lmLabel = `🏛️ ${lmName} 아군 점령! (×2⚡)`;
  } else if (st.landmark.owner === 'enemy') {
    ctx.fillStyle = '#b91c1c';
    lmLabel = `🏛️ ${lmName} 적군 점령!`;
  } else if (st.landmark.empty && Math.abs(st.landmark.progress) > 1) {
    ctx.fillStyle = '#64748b';
    lmLabel = `🏛️ ${lmName} 해제 중 ${Math.floor(Math.abs(st.landmark.progress))}%`;
  } else if (st.landmark.progress > 1) {
    ctx.fillStyle = '#0284c7';
    lmLabel = `🏛️ ${lmName} 점령 중 ${Math.floor(st.landmark.progress)}%`;
  } else if (st.landmark.progress < -1) {
    ctx.fillStyle = '#dc2626';
    lmLabel = `🏛️ ${lmName} 적 점령 중 ${Math.floor(-st.landmark.progress)}%`;
  } else {
    ctx.fillStyle = '#0f172a';
  }
  ctx.fillText(lmLabel, 0, -34 * squashY - 10);
  ctx.restore();

  [st.pBase, st.eBase].forEach(b => {
    if (b.team === 'enemy' && !b.discovered) return;
    const pt = project(b.lat, b.lng);
    if (b.team === 'enemy' && targetedIds.has('enemyBase')) {
      drawTargetReticle(pt, 44, st.frame, s, squashY);
    }
    drawBaseShape(b, pt, st.frame, b.team === 'player' && st.baseSelected, s, tilt, squashY);
  });

  st.turrets.forEach(t => {
    if (t.team === 'enemy' && !isPointInVision(t.lat, t.lng)) return;
    const pt = project(t.lat, t.lng);
    if (t.team === 'enemy' && targetedIds.has(t.id)) {
      drawTargetReticle(pt, 14, st.frame, s, squashY);
    }
    drawTurretShape(t, pt, st.frame, s, tilt, squashY);
  });

  const sortedUnits = [...st.units].sort((a, b) => {
    const airDiff = (a.type === 'air' ? 1 : 0) - (b.type === 'air' ? 1 : 0);
    if (airDiff !== 0) return airDiff;
    return b.lat - a.lat;
  });
  sortedUnits.forEach(u => {
    if (u.team === 'enemy' && !isPointInVision(u.lat, u.lng)) return;
    const pt = project(u.lat, u.lng);
    if (u.team === 'enemy' && targetedIds.has(u.id)) {
      const kScale = (u.kind === 'fighter') ? 1.8 : (u.kind === 'tank' ? 1.5 : 1.0);
      drawTargetReticle(pt, u.radius * 0.55 * kScale, st.frame, s, squashY);
    }
    const isSel = (u.team === 'player' && st.selectedUnitIds.includes(u.id));
    const isHov = (u.id === hoveredUnitId);
    drawUnitShape(u, pt, st.frame, isSel, isHov, s, tilt, squashY);
  });

  st.lasers.forEach(l => {
    if (l.delay && l.delay > 0) {
      l.delay--;
      return;
    }

    if (isPointInVision(l.lat1, l.lng1) || isPointInVision(l.lat2, l.lng2)) {
      const p1 = project(l.lat1, l.lng1);
      const p2 = project(l.lat2, l.lng2);
      const yOff = l.kind === 'fighter'
        ? (-41.4 * tilt * s)
        : (l.kind === 'turret' ? (-33 * tilt * s) : (l.kind === 'tank' ? (-7.5 * tilt * s) : (-6 * tilt * s)));

      const sx = p1.x, sy = p1.y + yOff;
      const ex = p2.x, ey = p2.y - 4 * tilt * s;
      const maxL = l.maxLife || 10;
      const t = Math.max(0, Math.min(1, 1 - l.life / maxL));
      const scaleClamped = Math.min(1.6, Math.max(0.75, s));

      if (l.kind === 'marine') {
        const tTail = Math.max(0, t - 0.24);
        const bx1 = sx + (ex - sx) * tTail;
        const by1 = sy + (ey - sy) * tTail;
        const bx2 = sx + (ex - sx) * t;
        const by2 = sy + (ey - sy) * t;

        ctx.beginPath();
        ctx.moveTo(bx1, by1);
        ctx.lineTo(bx2, by2);
        ctx.strokeStyle = l.color;
        ctx.lineWidth = 2.0 * scaleClamped;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(bx2, by2, 1.6 * scaleClamped, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

      } else if (l.kind === 'turret') {
        const isPlayerShot = (l.team === 'player' || l.color === '#facc15' || l.color === '#34d399');
        const isHeavy = !!l.isHeavy;

        const dx = ex - sx, dy = ey - sy;
        const dist = Math.hypot(dx, dy) || 1;
        const nx = -dy / dist, ny = dx / dist;
        const barrelOff = (l.side || 0) * 2.4 * scaleClamped;
        const muzzleFwd = 6 * scaleClamped;
        const msx = sx + nx * barrelOff + (dx / dist) * muzzleFwd;
        const msy = sy + ny * barrelOff + (dy / dist) * muzzleFwd;
        const mex = ex + nx * barrelOff * 0.25;
        const mey = ey + ny * barrelOff * 0.25;

        const tTail = Math.max(0, t - (isHeavy ? 0.34 : 0.28));
        const bx1 = msx + (mex - msx) * tTail;
        const by1 = msy + (mey - msy) * tTail;
        const bx2 = msx + (mex - msx) * t;
        const by2 = msy + (mey - msy) * t;
        const ang = Math.atan2(mey - msy, mex - msx);

        ctx.beginPath();
        ctx.moveTo(bx1, by1);
        ctx.lineTo(bx2, by2);
        ctx.strokeStyle = isPlayerShot
          ? (playerAtkLv >= 3 ? '#facc15' : '#fb923c')
          : '#ef4444';
        ctx.lineWidth = (isHeavy ? 5.6 : 4.2) * scaleClamped;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(bx1, by1);
        ctx.lineTo(bx2, by2);
        ctx.strokeStyle = isPlayerShot ? '#fef08a' : '#fecaca';
        ctx.lineWidth = (isHeavy ? 2.8 : 2.0) * scaleClamped;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.save();
        ctx.translate(bx2, by2);
        ctx.rotate(ang);
        const bw = (isHeavy ? 9.5 : 7.0) * scaleClamped;
        const bh = (isHeavy ? 3.2 : 2.3) * scaleClamped;
        ctx.fillStyle = isPlayerShot ? '#fffbeb' : '#fee2e2';
        ctx.strokeStyle = isPlayerShot ? '#b45309' : '#991b1b';
        ctx.lineWidth = 0.9 * scaleClamped;
        ctx.beginPath();
        ctx.moveTo(-bw * 0.55, -bh);
        ctx.lineTo(bw * 0.2, -bh);
        ctx.quadraticCurveTo(bw * 0.95, 0, bw * 0.2, bh);
        ctx.lineTo(-bw * 0.55, bh);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        if (l.life <= 2) {
          drawMuzzleFlash(mex, mey, (isHeavy ? 13 : 6.5) * scaleClamped, isPlayerShot && playerAtkLv >= 3);
        }

      } else if (l.kind === 'tank') {
        const arc = Math.sin(t * Math.PI) * 14 * scaleClamped;
        const tTail = Math.max(0, t - 0.22);
        const arcTail = Math.sin(tTail * Math.PI) * 14 * scaleClamped;

        const tx = sx + (ex - sx) * t;
        const ty = sy + (ey - sy) * t - arc;
        const tx0 = sx + (ex - sx) * tTail;
        const ty0 = sy + (ey - sy) * tTail - arcTail;

        ctx.beginPath();
        ctx.moveTo(tx0, ty0);
        ctx.lineTo(tx, ty);
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.75)';
        ctx.lineWidth = 3.2 * scaleClamped;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(tx, ty, 3.0 * scaleClamped, 0, Math.PI * 2);
        ctx.fillStyle = '#fef08a';
        ctx.fill();
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 1.2 * scaleClamped;
        ctx.stroke();

        if (l.life <= 2) {
          drawMuzzleFlash(ex, ey, 9 * scaleClamped, false);
        }

      } else if (l.kind === 'fighter') {
        const tSmoke = Math.max(0, t - 0.42);
        const mx0 = sx + (ex - sx) * tSmoke;
        const my0 = sy + (ey - sy) * tSmoke;
        const mx = sx + (ex - sx) * t;
        const my = sy + (ey - sy) * t;
        const ang = Math.atan2(ey - sy, ex - sx);

        ctx.beginPath();
        ctx.moveTo(mx0, my0);
        ctx.lineTo(mx, my);
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
        ctx.lineWidth = 2.6 * scaleClamped;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(ang);
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.moveTo(-4 * scaleClamped, -1.8 * scaleClamped);
        ctx.lineTo(-9 * scaleClamped, 0);
        ctx.lineTo(-4 * scaleClamped, 1.8 * scaleClamped);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 0.8;
        ctx.fillRect(-4 * scaleClamped, -1.5 * scaleClamped, 8 * scaleClamped, 3 * scaleClamped);
        ctx.fillStyle = l.color;
        ctx.fillRect(2 * scaleClamped, -1.5 * scaleClamped, 2.5 * scaleClamped, 3 * scaleClamped);
        ctx.restore();

        if (l.life <= 2) {
          drawMuzzleFlash(ex, ey, 8 * scaleClamped, false);
        }

      } else {
        const isPlayerShot = (l.color === '#38bdf8' || l.color === '#34d399');
        const bonusW = (isPlayerShot && playerAtkLv > 0) ? playerAtkLv * 0.7 : 0;
        const baseW = 1.8 + bonusW;

        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.strokeStyle = (isPlayerShot && playerAtkLv >= 3) ? '#facc15' : l.color;
        ctx.lineWidth = baseW * scaleClamped;
        ctx.stroke();

        if (isPlayerShot && playerAtkLv >= 2) {
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(1, (baseW * 0.38) * scaleClamped);
          ctx.stroke();
        }
      }
    }
    l.life--;
  });
  st.lasers = st.lasers.filter(l => l.life > 0);

  drawExplosions(st, s);

  st.effects.forEach(ef => {
    const pt = project(ef.lat, ef.lng);
    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.scale(1, squashY);
    ctx.beginPath();
    ctx.arc(0, 0, ef.r * s, 0, Math.PI * 2);
    ctx.strokeStyle = ef.color;
    ctx.globalAlpha = ef.alpha;
    ctx.lineWidth = 3 * Math.min(1.6, Math.max(0.8, s));
    ctx.stroke();
    ctx.restore();
    ef.r += (ef.maxR - ef.r) * 0.14;
    ef.alpha -= 0.03;
  });
  st.effects = st.effects.filter(ef => ef.alpha > 0);

  drawFogOfWar(st, squashY);

  st.floatingTexts.forEach(ft => {
    const pt = project(ft.lat, ft.lng);
    const rise = (1 - ft.life / ft.maxLife) * 28;
    ctx.save();
    ctx.globalAlpha = Math.min(1, ft.life / 18);
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.strokeText(ft.text, pt.x, pt.y - 16 - rise);
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, pt.x, pt.y - 16 - rise);
    ctx.restore();
    ft.life--;
  });
  st.floatingTexts = st.floatingTexts.filter(ft => ft.life > 0);

  if (dragBox && dragBox.active) {
    const x = Math.min(dragBox.startX, dragBox.curX);
    const y = Math.min(dragBox.startY, dragBox.curY);
    const w = Math.abs(dragBox.curX - dragBox.startX);
    const h = Math.abs(dragBox.curY - dragBox.startY);
    ctx.fillStyle = 'rgba(34, 197, 94, 0.18)';
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 2;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
  }
}