// =========================================================
// 2.5D 유닛 렌더링 (보병 1.0배 / 전차 1.5배 / 전투기 1.8배 + 업그레이드 외형 변화 + 전투기 공중 점선)
// =========================================================

function drawUnitShape(u, pt, frame, isSelected, isHovered, scale, tilt, squashY) {
  const isPlayer = (u.team === 'player');
  const atkLv = (isPlayer && battleState && battleState.upgrades) ? battleState.upgrades.atk : 0;
  const defLv = (isPlayer && battleState && battleState.upgrades) ? battleState.upgrades.def : 0;
  const isMaxElite = (isPlayer && atkLv >= 3 && defLv >= 3);

  const teamAccent = isPlayer ? (atkLv >= 3 ? '#facc15' : '#38bdf8') : '#ef4444';
  const teamDark   = isPlayer ? '#0369a1' : '#991b1b';

  const kindScale = (u.kind === 'fighter') ? 1.8 : (u.kind === 'tank' ? 1.5 : 1.0);
  const unitScale = scale * 0.5 * kindScale;
  const flyHeight = (u.kind === 'fighter') ? (46 * tilt) : 0;

  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(unitScale, unitScale);

  const ringOffsetY = (u.kind === 'fighter') ? -flyHeight : 0;

  if (u.kind === 'fighter') {
    if (tilt > 0.15) {
      ctx.save();
      ctx.strokeStyle = isSelected ? 'rgba(250, 204, 21, 0.55)' : 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -flyHeight);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.scale(1, squashY);
      ctx.fillStyle = isSelected ? 'rgba(250, 204, 21, 0.65)' : 'rgba(148, 163, 184, 0.45)';
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.scale(1, squashY);
    ctx.translate(10 + 9 * tilt, 10 + 7 * tilt);
    ctx.rotate(u.angle);
    ctx.fillStyle = 'rgba(9, 14, 26, 0.30)';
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
  }

  if (isMaxElite) {
    ctx.save();
    ctx.translate(0, ringOffsetY);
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

  ctx.save();
  ctx.translate(0, ringOffsetY);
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
        const wingGrad = ctx.createLinearGradient(-4, -19, 4, 19);
        if (isPlayer && defLv >= 1) {
          wingGrad.addColorStop(0, '#334155');
          wingGrad.addColorStop(0.45, defLv >= 2 ? '#f8fafc' : '#cbd5e1');
          wingGrad.addColorStop(1, '#0f172a');
        } else {
          wingGrad.addColorStop(0, isPlayer ? '#64748b' : '#78716c');
          wingGrad.addColorStop(0.48, isPlayer ? '#e2e8f0' : '#d6d3d1');
          wingGrad.addColorStop(1, isPlayer ? '#1e293b' : '#292524');
        }
        ctx.fillStyle = wingGrad;
        ctx.strokeStyle = (isPlayer && defLv >= 2) ? '#38bdf8' : '#0f172a';
        ctx.lineWidth = (isPlayer && defLv >= 2) ? 1.8 : 1.3;
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(-12, -0.6);
        ctx.lineTo(17, -0.6);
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
        canopyGrad.addColorStop(0, atkLv >= 3 ? '#fef08a' : '#e0f2fe');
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
    drawJetBody(3.8 * tilt, true);

    if (tilt > 0.15) {
      const cosA = Math.cos(u.angle), sinA = Math.sin(u.angle);
      const tx = -11 * cosA;
      const ty = (-11 * sinA) * squashY - flyHeight - 3.8 * tilt;
      ctx.fillStyle = isPlayer ? '#94a3b8' : '#a8a29e';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tx - 3, ty);
      ctx.lineTo(tx - 6, ty - 7.5 * tilt);
      ctx.lineTo(tx + 2, ty - 2 * tilt);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

  // ==================== 2. 전차 (TANK) ====================
  } else if (u.kind === 'tank') {
    const hullH = 8.5 * tilt;
    const turretH = 6.2 * tilt;
    const recoil = u.fireFlash > 3 ? -2.5 : 0;

    drawGroundShadow(19, 15, tilt, squashY, 4.5, 3.8, 0.42);

    const hullLayers = tilt > 0.1 ? 5 : 1;
    for (let i = 0; i < hullLayers; i++) {
      const yOff = (i / Math.max(1, hullLayers - 1)) * hullH;
      const isTop = (i === hullLayers - 1);
      ctx.save();
      ctx.translate(0, -yOff);
      ctx.scale(1, squashY);
      ctx.rotate(u.angle);

      ctx.fillStyle = isTop ? '#334155' : '#0f172a';
      ctx.fillRect(-15, -13, 30, 5.8);
      ctx.fillRect(-15, 7.2, 30, 5.8);

      if (isTop && defLv >= 1) {
        ctx.fillStyle = defLv >= 2 ? '#38bdf8' : '#cbd5e1';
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

      if (isTop) {
        const hullGrad = ctx.createLinearGradient(-13, -8.5, 13, 8.5);
        hullGrad.addColorStop(0, isPlayer ? '#64748b' : '#b91c1c');
        hullGrad.addColorStop(0.55, isPlayer ? '#475569' : '#7f1d1d');
        hullGrad.addColorStop(1, isPlayer ? '#1e293b' : '#450a0a');
        ctx.fillStyle = hullGrad;
      } else {
        ctx.fillStyle = isPlayer ? '#1e293b' : '#450a0a';
      }
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.fillRect(-13, -8.5, 26, 17);
      if (isTop) {
        ctx.strokeRect(-13, -8.5, 26, 17);
        const treadShift = u.moving ? (frame % 6) : 0;
        ctx.strokeStyle = '#94a3b8';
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

    const turretLayers = tilt > 0.1 ? 4 : 1;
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
          ctx.fillStyle = atkLv >= 3 ? '#1e293b' : '#64748b';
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
          ctx.fillStyle = '#64748b';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1;
          ctx.fillRect(3 + recoil, -barrelW / 2, barrelLen, barrelW);
          ctx.strokeRect(3 + recoil, -barrelW / 2, barrelLen, barrelW);
          ctx.fillStyle = atkLv >= 1 ? '#facc15' : '#94a3b8';
          ctx.fillRect(10.5 + recoil, -3.1, 5.2, 6.2);
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(barrelLen + 1.5 + recoil, -2.8, 2.8, 5.6);
        }
      }

      if (isTop) {
        const turGrad = ctx.createLinearGradient(-7, -7, 8, 7);
        turGrad.addColorStop(0, isPlayer ? '#38bdf8' : '#ef4444');
        turGrad.addColorStop(0.4, isPlayer ? '#1e3a5f' : '#991b1b');
        turGrad.addColorStop(1, isPlayer ? '#0f172a' : '#450a0a');
        ctx.fillStyle = turGrad;
      } else {
        ctx.fillStyle = isPlayer ? '#0f172a' : '#450a0a';
      }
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

      drawGroundShadow(9, 6, tilt, squashY, 3.2, 2.5, 0.42);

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
      vestGrad.addColorStop(0, isPlayer ? '#64748b' : '#b91c1c');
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
      ctx.strokeStyle = atkLv >= 2 ? '#38bdf8' : '#e2e8f0';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(gunX * 0.55, -12.5 - bob + gunY * 0.55);
      ctx.lineTo(gunX, -12.5 - bob + gunY);
      ctx.stroke();

      const helmY = -20.5 - bob;
      const helmGrad = ctx.createRadialGradient(faceDir * 1.5, helmY - 1.5, 0.8, 0, helmY, 5.2);
      helmGrad.addColorStop(0, isPlayer ? '#bae6fd' : '#fecaca');
      helmGrad.addColorStop(0.55, isPlayer ? '#0284c7' : '#dc2626');
      helmGrad.addColorStop(1, isPlayer ? '#0c4a6e' : '#7f1d1d');
      ctx.beginPath();
      ctx.arc(0, helmY, 5.0, 0, Math.PI * 2);
      ctx.fillStyle = helmGrad;
      ctx.fill();
      ctx.strokeStyle = defLv >= 2 ? '#facc15' : '#0f172a';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = defLv >= 2 ? '#38bdf8' : 'rgba(255, 255, 255, 0.82)';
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
    const barY = (u.kind === 'fighter') ? (-flyHeight - 19) : (u.kind === 'marine' && tilt > 0.25 ? -29 : u.radius + 7);
    const r = Math.max(0, u.hp / u.maxHp);
    ctx.fillStyle = '#000';
    ctx.fillRect(-13, barY, 26, 5);
    ctx.fillStyle = isPlayer ? '#22c55e' : '#ef4444';
    ctx.fillRect(-13, barY, 26 * r, 5);
  }

  ctx.restore();
}