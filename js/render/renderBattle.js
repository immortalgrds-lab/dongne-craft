// =========================================================
// 전투 메인 렌더링 루프 (경계선, 이동 경로, Y축 원근 정렬, 투사체, 폭발, 안개, 2초 알림, 드래그 박스)
// =========================================================

function drawExplosions(st, s) {
  st.explosions.forEach(ex => {
    const pt = project(ex.lat, ex.lng);
    const ps = s * getSafePerspective(pt.y);
    const t = 1 - ex.life / ex.maxLife;
    const baseR = (10 + t * 30) * ex.scale * ps;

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
      const sx = sp.vx * t * 42 * ex.scale * ps;
      const sy = sp.vy * t * 42 * ex.scale * ps - Math.sin(t * Math.PI) * 14 * ps;
      ctx.fillStyle = `rgba(254, 240, 138, ${1 - t})`;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(1.2, 2.6 * (1 - t) * ps), 0, Math.PI * 2);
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

  // 1. 전장 경계선
  if (st.visualBounds) {
    const sw = project(st.visualBounds[0][1], st.visualBounds[0][0]);
    const se = project(st.visualBounds[0][1], st.visualBounds[1][0]);
    const ne = project(st.visualBounds[1][1], st.visualBounds[1][0]);
    const nw = project(st.visualBounds[1][1], st.visualBounds[0][0]);
    ctx.beginPath();
    ctx.moveTo(sw.x, sw.y);
    ctx.lineTo(se.x, se.y);
    ctx.lineTo(ne.x, ne.y);
    ctx.lineTo(nw.x, nw.y);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const targetedIds = new Set();
  st.units.forEach(u => {
    if (u.team === 'player' && u.attackTargetId !== null) targetedIds.add(u.attackTargetId);
  });

  // 2. 바닥 레이어: 랜드마크 점령 구역 + 집결지 + 그룹 이동 단일 경로 점선
  const lmPt = project(st.landmark.lat, st.landmark.lng);
  const lmScale = s * getSafePerspective(lmPt.y);
  drawLandmarkZone(st.landmark, lmPt, lmScale, squashY);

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
        const p = project(u.path[i].lat, u.path[i].lng);
        ctx.lineTo(p.x, p.y);
      }
    } else if (!grp.allAir) {
      const groundMembers = grp.units.filter(u => u.type !== 'air' && u.path.length > 0);
      let sumLat = 0, sumLng = 0;
      for (const u of groundMembers) { sumLat += u.lat; sumLng += u.lng; }
      const cLat = sumLat / groundMembers.length;
      const cLng = sumLng / groundMembers.length;
      let leader = groundMembers[0];
      let minD = Infinity;
      for (const u of groundMembers) {
        const d = getDist(u.lat, u.lng, cLat, cLng);
        if (d < minD) { minD = d; leader = u; }
      }
      const startPt = project(leader.lat, leader.lng);
      ctx.moveTo(startPt.x, startPt.y);
      for (let i = 0; i < leader.path.length; i++) {
        const p = project(leader.path[i].lat, leader.path[i].lng);
        ctx.lineTo(p.x, p.y);
      }
    } else {
      let sumLat = 0, sumLng = 0;
      for (const u of grp.units) { sumLat += u.lat; sumLng += u.lng; }
      const centerPt = project(sumLat / grp.units.length, sumLng / grp.units.length);
      ctx.moveTo(centerPt.x, centerPt.y);
      ctx.lineTo(destPt.x, destPt.y);
    }

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineW;
    ctx.setLineDash([6, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (!grp.isChasing) {
      const scaleClamped = Math.min(1.5, Math.max(0.85, s * getSafePerspective(destPt.y)));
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

  // 3. 2.5D 지상 입체 오브젝트(사령부 · 반투명 랜드마크 청사 · 포탑 · 보병 · 전차) 화면 Y축 원근 정렬
  const groundRenderables = [];
  const airRenderables = [];

  groundRenderables.push({
    sortY: lmPt.y,
    draw: () => drawLandmarkBuilding(st.landmark, lmPt, st.frame, lmScale, tilt, squashY)
  });

  [st.pBase, st.eBase].forEach(b => {
    if (b.team === 'enemy' && !b.discovered) return;
    const pt = project(b.lat, b.lng);
    const ps = s * getSafePerspective(pt.y);
    groundRenderables.push({
      sortY: pt.y,
      draw: () => {
        if (b.team === 'enemy' && targetedIds.has('enemyBase')) {
          drawTargetReticle(pt, 22, st.frame, ps, squashY);
        }
        drawBaseShape(b, pt, st.frame, b.team === 'player' && st.baseSelected, ps, tilt, squashY);
      }
    });
  });

  st.turrets.forEach(t => {
    if (t.team === 'enemy' && !isPointInVision(t.lat, t.lng)) return;
    const pt = project(t.lat, t.lng);
    const ps = s * getSafePerspective(pt.y);
    groundRenderables.push({
      sortY: pt.y,
      draw: () => {
        if (t.team === 'enemy' && targetedIds.has(t.id)) {
          drawTargetReticle(pt, 14, st.frame, ps, squashY);
        }
        drawTurretShape(t, pt, st.frame, ps, tilt, squashY);
      }
    });
  });

  st.units.forEach(u => {
    if (u.team === 'enemy' && !isPointInVision(u.lat, u.lng)) return;
    const pt = project(u.lat, u.lng);
    const ps = s * getSafePerspective(pt.y);
    const isSel = (u.team === 'player' && st.selectedUnitIds.includes(u.id));
    const isHov = (u.id === hoveredUnitId);
    const item = {
      sortY: pt.y,
      draw: () => {
        if (u.team === 'enemy' && targetedIds.has(u.id)) {
          const kScale = (u.kind === 'fighter') ? 1.8 : (u.kind === 'tank' ? 1.5 : 1.0);
          const retPt = (u.kind === 'fighter')
            ? { x: pt.x, y: pt.y - 46 * tilt * (ps * 0.5 * 1.8) }
            : pt;
          drawTargetReticle(retPt, u.radius * 0.55 * kScale, st.frame, ps, squashY);
        }
        drawUnitShape(u, pt, st.frame, isSel, isHov, ps, tilt, squashY);
      }
    };
    if (u.type === 'air') airRenderables.push(item);
    else groundRenderables.push(item);
  });

  groundRenderables.sort((a, b) => a.sortY - b.sortY);
  groundRenderables.forEach(item => item.draw());

  // 4. 공중 유닛(전투기)은 항상 지상 오브젝트 위에서 Y축 순으로 렌더링
  airRenderables.sort((a, b) => a.sortY - b.sortY);
  airRenderables.forEach(item => item.draw());

  // 5. 투사체(보병 연발 · 포탑 M60 · 전차 직선 포탄 · 전투기 미사일)
  st.lasers.forEach(l => {
    if (l.delay && l.delay > 0) {
      l.delay--;
      return;
    }

    if (l.targetId !== null && l.targetId !== undefined) {
      const liveTarget = st.units.find(u => u.id === l.targetId && u.hp > 0);
      if (liveTarget) {
        l.lat2 = liveTarget.lat + (l.offLat || 0);
        l.lng2 = liveTarget.lng + (l.offLng || 0);
        if (!l.targetKind && liveTarget.kind) l.targetKind = liveTarget.kind;
      }
    }

    if (isPointInVision(l.lat1, l.lng1) || isPointInVision(l.lat2, l.lng2)) {
      const p1 = project(l.lat1, l.lng1);
      const p2 = project(l.lat2, l.lng2);
      const ps1 = s * getSafePerspective(p1.y);
      const ps2 = s * getSafePerspective(p2.y);

      let sx, sy;
      if (l.kind === 'tank') {
        const shotAngle = (typeof l.angle === 'number') ? l.angle : Math.atan2(-(p2.y - p1.y), p2.x - p1.x);
        sx = p1.x + 18 * ps1 * Math.cos(shotAngle);
        sy = p1.y + (-11.0 * tilt + 18 * Math.sin(shotAngle) * squashY) * ps1;
      } else {
        const yOff = l.kind === 'fighter'
          ? (-41.4 * tilt * ps1)
          : (l.kind === 'turret' ? (-35.5 * tilt * ps1) : (-6 * tilt * ps1));
        sx = p1.x;
        sy = p1.y + yOff;
      }

      const targetYOff = (l.targetKind === 'fighter') ? (-41.4 * tilt * ps2) : (-4 * tilt * ps2);
      const ex = p2.x, ey = p2.y + targetYOff;
      const maxL = l.maxLife || 10;
      const t = Math.max(0, Math.min(1, 1 - l.life / maxL));
      const scaleClamped = Math.min(1.75, Math.max(0.75, (ps1 + ps2) * 0.5));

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
        const tTail = Math.max(0, t - 0.24);
        const tx = sx + (ex - sx) * t;
        const ty = sy + (ey - sy) * t;
        const tx0 = sx + (ex - sx) * tTail;
        const ty0 = sy + (ey - sy) * tTail;

        ctx.beginPath();
        ctx.moveTo(tx0, ty0);
        ctx.lineTo(tx, ty);
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.85)';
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
          drawMuzzleFlash(ex, ey, 9.5 * scaleClamped, false);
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
    const ps = s * getSafePerspective(pt.y);
    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.scale(1, squashY);
    ctx.beginPath();
    ctx.arc(0, 0, ef.r * ps, 0, Math.PI * 2);
    ctx.strokeStyle = ef.color;
    ctx.globalAlpha = ef.alpha;
    ctx.lineWidth = 3 * Math.min(1.6, Math.max(0.8, ps));
    ctx.stroke();
    ctx.restore();
    ef.r += (ef.maxR - ef.r) * 0.14;
    ef.alpha -= 0.03;
  });
  st.effects = st.effects.filter(ef => ef.alpha > 0);

  drawFogOfWar(st, squashY);

  // 2초간 눈에 띄는 랜드마크 위치 강조 알림 (전장의 안개 위에 선명하게 표시)
  drawLandmarkAlert(st, lmPt, lmScale, tilt, squashY);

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