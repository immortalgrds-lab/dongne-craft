// =========================================================
// 2.5D 건물 렌더링 (랜드마크 점령 구역·2초 팝업 알림·반투명 청사 / 방어 포탑 / 50% 축소 사령부)
// =========================================================

// 2.5D 랜드마크 바닥 점령 구역 (유닛 아래에 그려짐)
function drawLandmarkZone(lm, pt, scale, squashY) {
  const lmColor = lm.owner === 'player' ? '#0284c7' : (lm.owner === 'enemy' ? '#dc2626' : '#d97706');
  const progRatio = Math.abs(lm.progress) / 100;
  const progColor = lm.progress >= 0 ? '#38bdf8' : '#ef4444';

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(scale, scale * squashY);

  ctx.beginPath();
  ctx.arc(0, 0, 31, 0, Math.PI * 2);
  ctx.fillStyle = lmColor + '26';
  ctx.fill();
  ctx.strokeStyle = lmColor;
  ctx.lineWidth = 2.2;
  ctx.setLineDash([6, 4]);
  ctx.stroke();
  ctx.setLineDash([]);

  if (progRatio > 0.01) {
    ctx.beginPath();
    ctx.arc(0, 0, 35, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progRatio);
    ctx.strokeStyle = progColor;
    ctx.lineWidth = 4.6;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  ctx.restore();
}

// 랜드마크 위 2초간 눈에 띄는 팝업 알림 (최초 확인·점령·해제·교전 순간에만 표시)
function drawLandmarkAlert(st, pt, scale, tilt, squashY) {
  if (!st || !st.landmark) return;

  if (!st.landmarkIntroShown && !st.landmarkAlert) {
    const onScreen = (
      pt.x >= 24 && pt.x <= canvas.width - 24 &&
      pt.y >= 56 && pt.y <= canvas.height - 56
    );
    if (onScreen && typeof triggerLandmarkAlert === 'function') {
      st.landmarkIntroShown = true;
      triggerLandmarkAlert(st, `🏛️ ${st.landmark.name}`, '점령 시 자원 2배! (⚡×2)', 'gold');
    }
  }

  const alert = st.landmarkAlert;
  if (!alert) return;

  const elapsed = performance.now() - alert.createdAt;
  const duration = alert.durationMs || 2000;
  if (elapsed >= duration) {
    st.landmarkAlert = null;
    return;
  }

  const progress = Math.max(0, Math.min(1, elapsed / duration));

  let alpha = 1;
  let popScale = 1;
  let floatY = 0;

  if (elapsed < 180) {
    const p = elapsed / 180;
    alpha = p;
    popScale = 0.72 + Math.sin(p * Math.PI * 0.65) * 0.36;
  } else if (elapsed > duration - 350) {
    const p = (duration - elapsed) / 350;
    alpha = Math.max(0, p);
    floatY = -(1 - p) * 14;
  }

  const themes = {
    player:  { border: '#38bdf8', glow: 'rgba(56, 189, 248, 0.85)',  bgTop: 'rgba(7, 45, 78, 0.94)',   bgBot: 'rgba(9, 18, 36, 0.96)', title: '#e0f2fe', sub: '#7dd3fc' },
    enemy:   { border: '#ef4444', glow: 'rgba(239, 68, 68, 0.85)',   bgTop: 'rgba(92, 16, 22, 0.94)',  bgBot: 'rgba(24, 10, 14, 0.96)', title: '#fee2e2', sub: '#fca5a5' },
    contest: { border: '#f97316', glow: 'rgba(249, 115, 22, 0.85)',  bgTop: 'rgba(92, 38, 10, 0.94)',  bgBot: 'rgba(24, 14, 10, 0.96)', title: '#ffedd5', sub: '#fdba74' },
    neutral: { border: '#eab308', glow: 'rgba(234, 179, 8, 0.8)',    bgTop: 'rgba(66, 48, 12, 0.94)',  bgBot: 'rgba(20, 17, 10, 0.96)', title: '#fef9c3', sub: '#fde047' },
    gold:    { border: '#facc15', glow: 'rgba(250, 204, 21, 0.9)',   bgTop: 'rgba(55, 42, 10, 0.95)',  bgBot: 'rgba(15, 23, 42, 0.96)', title: '#fef08a', sub: '#7dd3fc' }
  };
  const th = themes[alert.tone] || themes.gold;

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(scale, scale * squashY);
  const pulse1 = (progress * 2.2) % 1;
  ctx.beginPath();
  ctx.arc(0, 0, 32 + pulse1 * 28, 0, Math.PI * 2);
  ctx.strokeStyle = th.border;
  ctx.globalAlpha = (1 - pulse1) * alpha * 0.85;
  ctx.lineWidth = 3.2;
  ctx.stroke();
  ctx.restore();

  const poleTopPx = (5 * tilt + 19 * tilt + 22 * tilt + 14) * scale;
  const anchorX = Math.max(110, Math.min(canvas.width - 110, pt.x));
  const anchorY = Math.max(76, pt.y - poleTopPx - 14 + floatY);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(anchorX, anchorY);
  ctx.scale(popScale, popScale);

  const hasSub = !!alert.subText;
  ctx.font = '900 15px sans-serif';
  const titleW = ctx.measureText(alert.text).width;
  ctx.font = 'bold 11.5px sans-serif';
  const subW = hasSub ? ctx.measureText(alert.subText).width : 0;

  const boxW = Math.max(150, Math.max(titleW, subW) + 32);
  const boxH = hasSub ? 48 : 32;
  const rx = -boxW / 2;
  const ry = -boxH;
  const r = 11;

  ctx.shadowColor = th.glow;
  ctx.shadowBlur = 18;

  ctx.beginPath();
  ctx.moveTo(rx + r, ry);
  ctx.lineTo(rx + boxW - r, ry);
  ctx.quadraticCurveTo(rx + boxW, ry, rx + boxW, ry + r);
  ctx.lineTo(rx + boxW, ry + boxH - r);
  ctx.quadraticCurveTo(rx + boxW, ry + boxH, rx + boxW - r, ry + boxH);
  ctx.lineTo(8, ry + boxH);
  ctx.lineTo(0, ry + boxH + 8);
  ctx.lineTo(-8, ry + boxH);
  ctx.lineTo(rx + r, ry + boxH);
  ctx.quadraticCurveTo(rx, ry + boxH, rx, ry + boxH - r);
  ctx.lineTo(rx, ry + r);
  ctx.quadraticCurveTo(rx, ry, rx + r, ry);
  ctx.closePath();

  const bgGrad = ctx.createLinearGradient(0, ry, 0, ry + boxH);
  bgGrad.addColorStop(0, th.bgTop);
  bgGrad.addColorStop(1, th.bgBot);
  ctx.fillStyle = bgGrad;
  ctx.fill();

  ctx.lineWidth = 2.4;
  ctx.strokeStyle = th.border;
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = '900 15px sans-serif';
  ctx.fillStyle = th.title;
  ctx.fillText(alert.text, 0, hasSub ? (ry + 17) : (ry + boxH / 2 + 0.5));

  if (hasSub) {
    ctx.font = 'bold 11.5px sans-serif';
    ctx.fillStyle = th.sub;
    ctx.fillText(alert.subText, 0, ry + 35);
  }

  ctx.restore();
}

// 2.5D 반투명 랜드마크 청사 건물 + 점령 진행도에 따라 올라가는 깃발
function drawLandmarkBuilding(lm, pt, frame, scale, tilt, squashY) {
  const isPlayer = lm.owner === 'player';
  const isEnemy = lm.owner === 'enemy';
  const accent = isPlayer ? '#38bdf8' : (isEnemy ? '#ef4444' : '#facc15');
  const flagColor = lm.progress > 1 ? '#38bdf8' : (lm.progress < -1 ? '#ef4444' : '#facc15');
  const flagDark = lm.progress > 1 ? '#0369a1' : (lm.progress < -1 ? '#991b1b' : '#b45309');

  const plinthH = 5 * tilt;
  const hallH = 19 * tilt;
  const domeBaseY = -plinthH - hallH;
  const poleH = 22 * tilt + 6;
  const progRatio = Math.max(0.12, Math.min(1, Math.abs(lm.progress) / 100));

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(scale, scale);
  ctx.globalAlpha = 0.50;

  drawGroundShadow(26, 22, tilt, squashY, 7, 5, 0.34);

  const pW = 20, pD = 15 * squashY;
  if (plinthH > 0.5) {
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.0;
    ctx.fillRect(-pW, pD - plinthH, pW * 2, plinthH);
    ctx.strokeRect(-pW, pD - plinthH, pW * 2, plinthH);
  }
  ctx.fillStyle = '#94a3b8';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.2;
  ctx.fillRect(-pW, -pD - plinthH, pW * 2, pD * 2);
  ctx.strokeRect(-pW, -pD - plinthH, pW * 2, pD * 2);

  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(-8, pD - plinthH - 3 * squashY, 16, 3 * squashY);

  const bW = 16, bD = 11 * squashY;
  const botY = bD - plinthH;
  const topY = -bD - plinthH - hallH;

  if (hallH > 1) {
    const frontGrad = ctx.createLinearGradient(0, botY - hallH, 0, botY);
    frontGrad.addColorStop(0, '#e2e8f0');
    frontGrad.addColorStop(1, '#94a3b8');
    ctx.fillStyle = frontGrad;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.1;
    ctx.fillRect(-bW, botY - hallH, bW * 2, hallH);
    ctx.strokeRect(-bW, botY - hallH, bW * 2, hallH);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.24)';
    ctx.fillRect(bW * 0.55, botY - hallH, bW * 0.45, hallH);

    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 0.7;
    [-11, -5, 5, 11].forEach(cx => {
      ctx.fillRect(cx - 1.3, botY - hallH + 2 * tilt, 2.6, hallH - 2 * tilt);
      ctx.strokeRect(cx - 1.3, botY - hallH + 2 * tilt, 2.6, hallH - 2 * tilt);
    });

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(-2.8, botY - 8 * tilt, 5.6, 8 * tilt);
    ctx.fillStyle = accent;
    ctx.fillRect(-bW, botY - hallH, bW * 2, Math.max(2, 2.4 * tilt));
  }

  const roofGrad = ctx.createLinearGradient(-bW, topY, bW, topY + bD * 2);
  roofGrad.addColorStop(0, '#f8fafc');
  roofGrad.addColorStop(0.55, '#cbd5e1');
  roofGrad.addColorStop(1, '#64748b');
  ctx.fillStyle = roofGrad;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.2;
  ctx.fillRect(-bW - 1, topY, (bW + 1) * 2, bD * 2);
  ctx.strokeRect(-bW - 1, topY, (bW + 1) * 2, bD * 2);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-bW, topY + bD * 2 - 1);
  ctx.lineTo(-bW, topY + 1);
  ctx.lineTo(bW, topY + 1);
  ctx.stroke();

  const roofCenterY = domeBaseY;
  ctx.beginPath();
  ctx.ellipse(0, roofCenterY, 6.5, 6.5 * squashY, 0, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.0;
  ctx.stroke();

  const poleTopY = roofCenterY - poleH;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(0, roofCenterY);
  ctx.lineTo(0, poleTopY);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, poleTopY, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = '#fef08a';
  ctx.fill();

  const flagBaseY = roofCenterY - 4 - (poleH - 10) * progRatio;
  const wave = Math.sin(frame * 0.14) * 2.2;
  ctx.beginPath();
  ctx.moveTo(0.8, flagBaseY);
  ctx.quadraticCurveTo(7.5, flagBaseY - 2 + wave, 14.5, flagBaseY + 1 - wave * 0.6);
  ctx.lineTo(13.5, flagBaseY + 8 - wave * 0.6);
  ctx.quadraticCurveTo(7.0, flagBaseY + 6 + wave, 0.8, flagBaseY + 7.5);
  ctx.closePath();
  const fGrad = ctx.createLinearGradient(0, flagBaseY, 15, flagBaseY + 8);
  fGrad.addColorStop(0, flagColor);
  fGrad.addColorStop(1, flagDark);
  ctx.fillStyle = fGrad;
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 0.8;
  ctx.stroke();

  ctx.restore();
}

// 슬림 고층 2.5D 군사 방어 타워 (3면 명암 + 남동쪽 그림자 + 쌍열 반동/섬광)
function drawTurretShape(t, pt, frame, scale, tilt, squashY) {
  const isPlayer = (t.team === 'player');
  const atkLv = (isPlayer && battleState && battleState.upgrades) ? battleState.upgrades.atk : 0;
  const accent = isPlayer ? (atkLv >= 3 ? '#facc15' : '#34d399') : '#ef4444';
  const dark   = isPlayer ? '#065f46' : '#7f1d1d';

  const padH = 5.5 * tilt;
  const towerH = 28 * tilt;
  const taper = 1 - 0.24 * tilt;

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(scale, scale);

  drawGroundShadow(13 + 5 * tilt, 10 + 3 * tilt, tilt, squashY, 6 + 6 * tilt, 4 + 3 * tilt, 0.42);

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
    drawQuad(padBot, padTop, 6, 5, '#64748b');
    drawQuad(padBot, padTop, 5, 4, '#334155');
    drawQuad(padBot, padTop, 4, 3, '#0f172a');
  }
  ctx.beginPath();
  padTop.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = '#94a3b8';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.0;
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.translate(0, -padH);
  ctx.scale(1, squashY);
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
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
    drawQuad(shBot, shTop, 6, 5, isPlayer ? '#64748b' : '#b91c1c');
    drawQuad(shBot, shTop, 5, 4, isPlayer ? '#334155' : '#7f1d1d');
    drawQuad(shBot, shTop, 4, 3, isPlayer ? '#0f172a' : '#450a0a');

    const midY = (shBot[4].y + shTop[4].y) / 2;
    ctx.fillStyle = accent;
    ctx.fillRect(-1.9, midY - 1.3, 3.8, 2.6);
  }

  const topY = -padH - towerH;
  ctx.beginPath();
  shTop.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = '#475569';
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
  ctx.fillStyle = atkLv >= 2 ? '#facc15' : '#e2e8f0';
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

// 50% 축소된 2단 2.5D 장갑 사령부 기지
function drawBaseShape(b, pt, frame, isSelected, scale, tilt, squashY) {
  const isPlayer = (b.team === 'player');
  const accent = isPlayer ? '#38bdf8' : '#ef4444';
  const dark   = isPlayer ? '#0369a1' : '#991b1b';

  const padH = 7.5 * tilt;
  const wallH1 = 19 * tilt;
  const wallH2 = 13 * tilt;
  const taper1 = 1 - 0.12 * tilt;
  const taper2 = 0.62;
  const py = 37 * squashY;
  const roof1Y = -padH - wallH1;
  const roof2Y = roof1Y - wallH2;
  const domeY = roof2Y - 4 * tilt;
  const radarY = domeY - 10 * tilt;

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(scale, scale);

  ctx.save();
  ctx.scale(0.5, 0.5);

  if (isPlayer) {
    ctx.save();
    ctx.scale(1, squashY);
    if (isSelected) {
      ctx.beginPath();
      ctx.arc(0, 0, 56, 0, Math.PI * 2);
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3.8;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.18)';
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.lineWidth = 2.6;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(-46, -46, 92, 92);
      ctx.fillRect(-46, -46, 92, 92);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  drawGroundShadow(46 + 8 * tilt, 42 + 6 * tilt, tilt, squashY, 10 + 8 * tilt, 8 + 5 * tilt, 0.45);

  if (padH > 0.5) {
    const padWallGrad = ctx.createLinearGradient(-37, py - padH, 37, py);
    padWallGrad.addColorStop(0, '#475569');
    padWallGrad.addColorStop(0.65, '#334155');
    padWallGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = padWallGrad;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.4;
    ctx.fillRect(-37, py - padH, 74, padH);
    ctx.strokeRect(-37, py - padH, 74, padH);
  }
  ctx.save();
  ctx.translate(0, -padH);
  ctx.scale(1, squashY);
  const padTopGrad = ctx.createLinearGradient(-37, -37, 37, 37);
  padTopGrad.addColorStop(0, '#94a3b8');
  padTopGrad.addColorStop(0.6, '#64748b');
  padTopGrad.addColorStop(1, '#475569');
  ctx.fillStyle = padTopGrad;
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
  ctx.fillStyle = 'rgba(250, 204, 21, 0.78)';
  ctx.fillRect(-9, 32, 18, 2.2);
  ctx.restore();

  const drawHeavyTurret = (cx, cy) => {
    const sy = cy * squashY - padH;
    const th = 10.5 * tilt;
    if (th > 0.5) {
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.fillRect(cx - 6, sy - th, 12, th);
      ctx.strokeRect(cx - 6, sy - th, 12, th);
    }
    ctx.fillStyle = '#64748b';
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
    drawQuadWall(bot1, top1, 6, 5, isPlayer ? '#64748b' : '#b91c1c');
    drawQuadWall(bot1, top1, 5, 4, isPlayer ? '#334155' : '#7f1d1d');
    drawQuadWall(bot1, top1, 4, 3, isPlayer ? '#0f172a' : '#450a0a');

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-7.5, bot1[4].y - 11 * tilt, 15, 11 * tilt);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-7.5, bot1[4].y - 11 * tilt, 15, 11 * tilt);
  }

  ctx.beginPath();
  top1.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  const roof1Grad = ctx.createLinearGradient(-28, top1[0].y, 28, top1[4].y);
  roof1Grad.addColorStop(0, isPlayer ? '#94a3b8' : '#dc2626');
  roof1Grad.addColorStop(0.55, isPlayer ? '#475569' : '#991b1b');
  roof1Grad.addColorStop(1, isPlayer ? '#1e293b' : '#450a0a');
  ctx.fillStyle = roof1Grad;
  ctx.strokeStyle = (isPlayer && isSelected) ? '#fef08a' : '#0f172a';
  ctx.lineWidth = (isPlayer && isSelected) ? 2.5 : 1.4;
  ctx.fill();
  ctx.stroke();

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
    drawQuadWall(bot2, top2, 6, 5, isPlayer ? '#94a3b8' : '#dc2626');
    drawQuadWall(bot2, top2, 5, 4, isPlayer ? '#475569' : '#991b1b');
    drawQuadWall(bot2, top2, 4, 3, isPlayer ? '#1e293b' : '#450a0a');

    const winY = (bot2[4].y + top2[4].y) / 2;
    ctx.fillStyle = isPlayer ? '#7dd3fc' : '#fca5a5';
    ctx.fillRect(-7, winY - 1.8, 14, 3.2);
  }

  ctx.beginPath();
  top2.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = isPlayer ? '#64748b' : '#991b1b';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.2;
  ctx.fill();
  ctx.stroke();

  drawHeavyTurret(-28, 28);
  drawHeavyTurret(28, 28);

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

  ctx.restore();

  const ratio = Math.max(0, b.hp / b.maxHp);
  const barY = radarY * 0.5 - 11;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(-19, barY, 38, 5.5);
  ctx.fillStyle = isPlayer ? '#22c55e' : '#ef4444';
  ctx.fillRect(-18.2, barY + 0.8, 36.4 * ratio, 3.9);

  drawLabelPill(
    isPlayer ? '아군 사령부' : '적군 사령부',
    0,
    py * 0.5 + 11,
    isPlayer ? '#bae6fd' : '#fecaca',
    accent,
    10.5
  );

  ctx.restore();
}