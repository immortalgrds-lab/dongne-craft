// =========================================================
// PC 마우스 + 모바일 터치 하이브리드 조작 (PvP Guest 명령 전송 지원)
// =========================================================

const mapEl = document.getElementById('map');
const mapContainer = map.getContainer();

const blockContextMenu = (e) => {
  e.preventDefault();
  if (e.target !== minimapCanvas) {
    e.stopPropagation();
  }
  return false;
};

window.addEventListener('contextmenu', blockContextMenu, { capture: true });
document.addEventListener('contextmenu', blockContextMenu, { capture: true });
mapContainer.addEventListener('contextmenu', blockContextMenu, { capture: true });
map.getCanvas().addEventListener('contextmenu', blockContextMenu, { capture: true });
map.on('contextmenu', (e) => {
  if (e.originalEvent) e.originalEvent.preventDefault();
});

const CURSOR_CLASSES = [
  'cursor-pan', 'cursor-panning', 'cursor-select',
  'cursor-move', 'cursor-attack', 'cursor-airstrike',
  'cursor-turret', 'cursor-rally', 'cursor-box'
];
let currentCursor = '';
let lastMousePt = null;

let touchBoxMode = false;
let touchState = null;
let lastTouchTime = 0;
let lastUnitTap = { kind: null, time: 0 };
let toastTimer = null;

function isPvpGuest() {
  return typeof mpState !== 'undefined' && mpState.active && mpState.role === 'guest';
}

function setMapCursor(cls) {
  if (currentCursor === cls) return;
  mapEl.classList.remove(...CURSOR_CLASSES);
  if (cls) mapEl.classList.add(cls);
  currentCursor = cls;
}

function showBattleToast(msg, tone = 'yellow') {
  const el = document.getElementById('battleToast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('toast-blue', 'toast-red', 'toast-green', 'show');
  if (tone === 'blue') el.classList.add('toast-blue');
  else if (tone === 'red') el.classList.add('toast-red');
  else if (tone === 'green') el.classList.add('toast-green');

  void el.offsetWidth;
  el.classList.add('show');

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, 2400);
}

function toggleMinimap() {
  const wrap = document.getElementById('minimapWrap');
  const btn = document.getElementById('btnMinimapToggle');
  if (!wrap) return;
  const willOpen = wrap.classList.contains('hidden');
  document.getElementById('unitSelectPanel')?.classList.add('hidden');
  document.getElementById('btnUnitMenuToggle')?.classList.remove('active');
  if (willOpen) document.getElementById('baseUpgradePanel')?.classList.add('hidden');

  wrap.classList.toggle('hidden', !willOpen);
  btn?.classList.toggle('active', willOpen);
  playSfx('click');
}

function toggleUnitSelectMenu() {
  const panel = document.getElementById('unitSelectPanel');
  const btn = document.getElementById('btnUnitMenuToggle');
  if (!panel) return;
  const willOpen = panel.classList.contains('hidden');
  document.getElementById('minimapWrap')?.classList.add('hidden');
  document.getElementById('btnMinimapToggle')?.classList.remove('active');
  if (willOpen) document.getElementById('baseUpgradePanel')?.classList.add('hidden');

  panel.classList.toggle('hidden', !willOpen);
  btn?.classList.toggle('active', willOpen);
  playSfx('click');
}

function toggleUnitDetail() {
  const hud = document.getElementById('unitCountHud');
  if (!hud) return;
  hud.classList.toggle('hidden');
  playSfx('click');
}

function updateCursor(pt) {
  if (pt) lastMousePt = pt;
  hoveredUnitId = null;

  if (mode === 'lobby') {
    setMapCursor(isPanningMap ? 'cursor-panning' : 'cursor-pan');
    return;
  }

  if (!battleState || battleState.ended) {
    setMapCursor('cursor-pan');
    return;
  }

  if (isPanningMap) {
    setMapCursor('cursor-panning');
    return;
  }

  if (battleState.airstrikeArmed) {
    setMapCursor('cursor-airstrike');
    return;
  }

  if (battleState.turretArmed) {
    setMapCursor('cursor-turret');
    return;
  }

  if (touchBoxMode || (dragBox && dragBox.active)) {
    setMapCursor('cursor-box');
    return;
  }

  const hasUnitsSelected = battleState.selectedUnitIds.length > 0;
  const s = getZoomScale();
  const unitHitR = Math.max(22, 26 * s);
  const baseHitR = Math.max(38, 46 * s);

  if (lastMousePt) {
    if (hasUnitsSelected) {
      for (const u of battleState.units) {
        if (u.team !== 'enemy') continue;
        if (!isPointInVision(u.lat, u.lng)) continue;
        if (getUnitHitDist(u, lastMousePt.x, lastMousePt.y) <= unitHitR) {
          hoveredUnitId = u.id;
          setMapCursor('cursor-attack');
          return;
        }
      }
      if (battleState.eBase.discovered) {
        if (getBaseHitDist(battleState.eBase, lastMousePt.x, lastMousePt.y) <= baseHitR) {
          setMapCursor('cursor-attack');
          return;
        }
      }
    }

    let bestPlayer = null;
    let bestDist = unitHitR;
    for (const u of battleState.units) {
      if (u.team !== 'player') continue;
      const d = getUnitHitDist(u, lastMousePt.x, lastMousePt.y);
      if (d <= bestDist) {
        bestDist = d;
        bestPlayer = u;
      }
    }
    if (bestPlayer) {
      hoveredUnitId = bestPlayer.id;
      setMapCursor('cursor-select');
      return;
    }

    if (getBaseHitDist(battleState.pBase, lastMousePt.x, lastMousePt.y) <= baseHitR) {
      setMapCursor('cursor-select');
      return;
    }
  }

  if (battleState.baseSelected) {
    setMapCursor('cursor-rally');
    return;
  }

  if (hasUnitsSelected) {
    setMapCursor('cursor-move');
    return;
  }

  setMapCursor('cursor-select');
}

function clearTabHighlights() {
  document.querySelectorAll('.tab-btn:not(.box-btn):not(.clear-btn)').forEach(b => b.classList.remove('active'));
}

function toggleTouchBoxMode() {
  if (!battleState || battleState.ended) return;
  battleState.turretArmed = false;
  battleState.airstrikeArmed = false;
  document.getElementById('turretBtn')?.classList.remove('armed');
  document.getElementById('skillBtn')?.classList.remove('armed');

  touchBoxMode = !touchBoxMode;
  const btn = document.getElementById('btnTouchBox');
  if (btn) btn.classList.toggle('active', touchBoxMode);

  if (touchBoxMode) {
    document.getElementById('unitSelectPanel')?.classList.add('hidden');
    document.getElementById('btnUnitMenuToggle')?.classList.remove('active');
  }
  playSfx('click');
  updateGuideText();
}

function clearSelection() {
  if (!battleState) return;
  battleState.baseSelected = false;
  battleState.selectedUnitIds = [];
  battleState.airstrikeArmed = false;
  battleState.turretArmed = false;
  touchBoxMode = false;
  lastUnitTap = { kind: null, time: 0 };
  document.getElementById('skillBtn')?.classList.remove('armed');
  document.getElementById('turretBtn')?.classList.remove('armed');
  document.getElementById('btnTouchBox')?.classList.remove('active');
  document.getElementById('unitSelectPanel')?.classList.add('hidden');
  document.getElementById('btnUnitMenuToggle')?.classList.remove('active');
  document.getElementById('baseUpgradePanel')?.classList.add('hidden');
  clearTabHighlights();
  playSfx('click');
  updateGuideText(false);
}

function updateGuideText(showToast = true) {
  if (!battleState) return;

  const hasSelection = battleState.baseSelected ||
    battleState.selectedUnitIds.length > 0 ||
    battleState.airstrikeArmed ||
    battleState.turretArmed ||
    touchBoxMode;

  document.getElementById('btnFloatingClear')?.classList.toggle('hidden', !hasSelection);

  const showBaseUpg = battleState.baseSelected && !battleState.airstrikeArmed && !battleState.turretArmed;
  document.getElementById('baseUpgradePanel')?.classList.toggle('hidden', !showBaseUpg);
  if (showBaseUpg) {
    document.getElementById('minimapWrap')?.classList.add('hidden');
    document.getElementById('btnMinimapToggle')?.classList.remove('active');
    document.getElementById('unitSelectPanel')?.classList.add('hidden');
    document.getElementById('btnUnitMenuToggle')?.classList.remove('active');
  }

  if (showToast) {
    if (battleState.airstrikeArmed) {
      showBattleToast('🚀 공습할 목표를 터치하세요!', 'red');
    } else if (battleState.turretArmed) {
      showBattleToast('🗼 시야 내 도로를 터치해 포탑 건설!', 'green');
    } else if (touchBoxMode) {
      showBattleToast('📦 화면을 드래그해 유닛을 묶어 선택!', 'green');
    } else if (battleState.baseSelected) {
      showBattleToast('🏠 사령부 선택됨 · 업그레이드 / 땅 터치: 집결지', 'blue');
    } else if (battleState.selectedUnitIds.length > 0) {
      if (battleState.selectedUnitIds.length === 1) {
        const u = battleState.units.find(x => x.id === battleState.selectedUnitIds[0]);
        const label = u ? UNIT_SPECS[u.kind].name : '1기';
        showBattleToast(`🎯 ${label} 선택됨 · 땅·적 터치: 이동/공격`, 'yellow');
      } else {
        showBattleToast(`🎯 ${battleState.selectedUnitIds.length}기 선택됨 · 땅·적 터치: 이동/공격`, 'yellow');
      }
    }
  }
  updateCursor();
}

function minimapToLatLng(mx, my) {
  const vb = battleState.visualBounds;
  const minLng = vb[0][0], minLat = vb[0][1];
  const maxLng = vb[1][0], maxLat = vb[1][1];
  const w = minimapCanvas.width, h = minimapCanvas.height;
  const lng = minLng + (mx / w) * (maxLng - minLng);
  const lat = maxLat - (my / h) * (maxLat - minLat);
  return { lat, lng };
}

function latLngToMinimap(lat, lng) {
  const vb = battleState.visualBounds;
  const minLng = vb[0][0], minLat = vb[0][1];
  const maxLng = vb[1][0], maxLat = vb[1][1];
  const w = minimapCanvas.width, h = minimapCanvas.height;
  return {
    x: ((lng - minLng) / (maxLng - minLng)) * w,
    y: ((maxLat - lat) / (maxLat - minLat)) * h
  };
}

function panFromMinimapClientPt(clientX, clientY) {
  if (!battleState || !battleState.visualBounds) return;
  const rect = minimapCanvas.getBoundingClientRect();
  const mx = Math.max(0, Math.min(rect.width, clientX - rect.left));
  const my = Math.max(0, Math.min(rect.height, clientY - rect.top));
  const { lat, lng } = minimapToLatLng(mx, my);
  map.jumpTo({ center: [lng, lat] });
}

minimapCanvas.addEventListener('mousedown', (e) => {
  e.stopPropagation();
  if (mode !== 'battle' || !battleState || battleState.ended) return;
  if (e.button === 0) {
    minimapDragging = true;
    panFromMinimapClientPt(e.clientX, e.clientY);
  }
});

minimapCanvas.addEventListener('touchstart', (e) => {
  e.stopPropagation();
  e.preventDefault();
  if (mode !== 'battle' || !battleState || battleState.ended) return;
  if (e.touches.length === 1) {
    minimapDragging = true;
    panFromMinimapClientPt(e.touches[0].clientX, e.touches[0].clientY);
  }
}, { passive: false });

minimapCanvas.addEventListener('touchmove', (e) => {
  e.stopPropagation();
  e.preventDefault();
  if (minimapDragging && e.touches.length === 1) {
    panFromMinimapClientPt(e.touches[0].clientX, e.touches[0].clientY);
  }
}, { passive: false });

minimapCanvas.addEventListener('touchend', (e) => {
  e.stopPropagation();
  minimapDragging = false;
  document.getElementById('minimapWrap')?.classList.add('hidden');
  document.getElementById('btnMinimapToggle')?.classList.remove('active');
});

minimapCanvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (mode !== 'battle' || !battleState || battleState.ended) return;
  if (battleState.selectedUnitIds.length === 0) return;

  const rect = minimapCanvas.getBoundingClientRect();
  const mx = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
  const my = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
  const { lat, lng } = minimapToLatLng(mx, my);

  const selectedUnits = battleState.units.filter(
    u => u.team === 'player' && battleState.selectedUnitIds.includes(u.id)
  );
  if (selectedUnits.length === 0) return;

  const snap = findNearestPointOnRoad(battleState.roadGraph, lat, lng);
  if (isPvpGuest()) {
    sendGuestCommand({ type: 'MOVE', unitIds: selectedUnits.map(u => u.id), lat: snap.lat, lng: snap.lng });
  } else {
    selectedUnits.forEach(u => {
      u.attackTargetId = null;
      u.lastChaseNodeId = null;
      u.forceMove = true;
    });
    assignGroupRoadTarget(selectedUnits, snap.lat, snap.lng);
  }
  playSfx('move');
  battleState.effects.push({ lat: snap.lat, lng: snap.lng, color: '#22c55e', r: 5, maxR: 28, alpha: 1 });
});

function applyDragBoxSelection(box) {
  const minX = Math.min(box.startX, box.curX);
  const maxX = Math.max(box.startX, box.curX);
  const minY = Math.min(box.startY, box.curY);
  const maxY = Math.max(box.startY, box.curY);

  const s = getZoomScale();
  const { tilt } = get3DParams();
  const selected = [];

  for (const u of battleState.units) {
    if (u.team !== 'player') continue;
    const pt = project(u.lat, u.lng);
    const offY = getUnitVisualOffsetY(u, s, tilt);
    const inGround = (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY);
    const inVisual = (pt.x >= minX && pt.x <= maxX && (pt.y + offY) >= minY && (pt.y + offY) <= maxY);
    if (inGround || inVisual) {
      selected.push(u.id);
    }
  }

  if (selected.length > 0) {
    battleState.baseSelected = false;
    battleState.selectedUnitIds = selected;
    clearTabHighlights();
    playSfx('select');
  } else {
    const bPt = project(battleState.pBase.lat, battleState.pBase.lng);
    const bHalf = 34 * s;
    const bTop = bPt.y - (34 + 28 * tilt) * s;
    const bBot = bPt.y + 34 * s;
    const baseOverlaps = !(maxX < bPt.x - bHalf || minX > bPt.x + bHalf || maxY < bTop || minY > bBot);

    if (baseOverlaps) {
      battleState.baseSelected = true;
      battleState.selectedUnitIds = [];
      clearTabHighlights();
      playSfx('base');
      battleState.effects.push({ lat: battleState.pBase.lat, lng: battleState.pBase.lng, color: '#38bdf8', r: 22, maxR: 58, alpha: 1 });
    } else {
      battleState.baseSelected = false;
      battleState.selectedUnitIds = [];
      clearTabHighlights();
    }
  }
  updateGuideText();
}

mapContainer.addEventListener('mousedown', (e) => {
  if (Date.now() - lastTouchTime < 450) return;

  if (mode === 'lobby') {
    if (e.button === 0) {
      isPanningMap = true;
      updateCursor();
    }
    return;
  }

  if (!battleState || battleState.ended) return;

  const rect = mapContainer.getBoundingClientRect();
  const localX = e.clientX - rect.left;
  const localY = e.clientY - rect.top;

  if (e.button === 2) {
    if (dragBox) dragBox = null;
    handleBattleRightClick({ x: localX, y: localY });
    updateCursor();
    return;
  }

  if (e.button === 1) {
    e.preventDefault();
    isPanningMap = true;
    panLastClientPt = { x: e.clientX, y: e.clientY };
    updateCursor();
    return;
  }

  if (e.button === 0 && !battleState.airstrikeArmed && !battleState.turretArmed) {
    map.dragPan.disable();
    dragBox = { startX: localX, startY: localY, curX: localX, curY: localY, active: false };
  }
});

window.addEventListener('mousemove', (e) => {
  if (minimapDragging) {
    panFromMinimapClientPt(e.clientX, e.clientY);
    return;
  }

  const rect = mapContainer.getBoundingClientRect();
  const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };

  if (mode === 'battle' && isPanningMap && panLastClientPt) {
    const dx = e.clientX - panLastClientPt.x;
    const dy = e.clientY - panLastClientPt.y;
    panLastClientPt = { x: e.clientX, y: e.clientY };
    map.panBy([-dx, -dy], { animate: false });
  }

  if (dragBox) {
    dragBox.curX = pt.x;
    dragBox.curY = pt.y;
    if (Math.hypot(dragBox.curX - dragBox.startX, dragBox.curY - dragBox.startY) > 6) {
      dragBox.active = true;
    }
  }
  updateCursor(pt);
});

window.addEventListener('mouseup', (e) => {
  if (minimapDragging) {
    minimapDragging = false;
    return;
  }

  if (isPanningMap && (e.button === 1 || (mode === 'lobby' && e.button === 0))) {
    isPanningMap = false;
    panLastClientPt = null;
    updateCursor();
  }

  if (!dragBox || e.button !== 0) return;

  if (dragBox.active && mode === 'battle' && battleState && !battleState.ended) {
    applyDragBoxSelection(dragBox);
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 60);
  }
  dragBox = null;
  updateCursor();
});

mapContainer.addEventListener('touchstart', (e) => {
  lastTouchTime = Date.now();
  if (mode !== 'battle' || !battleState || battleState.ended) return;

  e.preventDefault();
  const rect = mapContainer.getBoundingClientRect();

  if (e.touches.length === 1) {
    const t = e.touches[0];
    const lx = t.clientX - rect.left;
    const ly = t.clientY - rect.top;

    const isArmed = battleState.turretArmed || battleState.airstrikeArmed;
    const modeType = (!isArmed && touchBoxMode) ? 'box' : 'pan';

    touchState = {
      type: modeType,
      startX: lx, startY: ly,
      lastX: lx, lastY: ly,
      moved: false
    };

    if (modeType === 'box') {
      dragBox = { startX: lx, startY: ly, curX: lx, curY: ly, active: false };
    }
  } else if (e.touches.length === 2) {
    dragBox = null;
    const t1 = e.touches[0], t2 = e.touches[1];
    touchState = {
      type: 'pinch',
      startDist: Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY),
      startZoom: map.getZoom(),
      moved: true
    };
  }
}, { passive: false });

mapContainer.addEventListener('touchmove', (e) => {
  lastTouchTime = Date.now();
  if (mode !== 'battle' || !battleState || battleState.ended || !touchState) return;

  e.preventDefault();
  const rect = mapContainer.getBoundingClientRect();

  if (touchState.type === 'pinch' && e.touches.length === 2) {
    const t1 = e.touches[0], t2 = e.touches[1];
    const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    if (touchState.startDist > 10) {
      const scale = dist / touchState.startDist;
      const nextZoom = Math.max(15.0, Math.min(20, touchState.startZoom + Math.log2(scale)));
      map.setZoom(nextZoom);
    }
    return;
  }

  if (e.touches.length === 1) {
    const t = e.touches[0];
    const lx = t.clientX - rect.left;
    const ly = t.clientY - rect.top;

    const moveThreshold = (battleState.turretArmed || battleState.airstrikeArmed) ? 16 : 8;
    if (!touchState.moved && Math.hypot(lx - touchState.startX, ly - touchState.startY) > moveThreshold) {
      touchState.moved = true;
    }

    if (touchState.type === 'box' && dragBox) {
      dragBox.curX = lx;
      dragBox.curY = ly;
      if (touchState.moved) dragBox.active = true;
    } else if (touchState.type === 'pan' && touchState.moved) {
      const dx = lx - touchState.lastX;
      const dy = ly - touchState.lastY;
      map.panBy([-dx, -dy], { animate: false });
    }

    touchState.lastX = lx;
    touchState.lastY = ly;
  }
}, { passive: false });

mapContainer.addEventListener('touchend', (e) => {
  lastTouchTime = Date.now();
  if (mode !== 'battle' || !battleState || battleState.ended || !touchState) return;

  if (touchState.type === 'box') {
    if (dragBox && dragBox.active) {
      applyDragBoxSelection(dragBox);
    }
    dragBox = null;
    touchBoxMode = false;
    document.getElementById('btnTouchBox')?.classList.remove('active');
    updateGuideText(false);
  } else if (touchState.type === 'pan' && !touchState.moved) {
    handleMobileTap({ x: touchState.startX, y: touchState.startY });
  }

  if (e.touches.length === 0) {
    touchState = null;
  }
});

function handleMobileTap(clickPt) {
  const lngLat = map.unproject([clickPt.x, clickPt.y]);
  const { lat, lng } = lngLat;
  const now = Date.now();

  if (battleState.turretArmed) {
    executeTurretBuild(lat, lng);
    return;
  }
  if (battleState.airstrikeArmed) {
    executeAirstrike(lat, lng);
    return;
  }

  const s = getZoomScale();
  const unitHitR = Math.max(30, 26 * s);
  const baseHitR = Math.max(44, 44 * s);

  const hitUnits = [];
  for (const u of battleState.units) {
    if (u.team !== 'player') continue;
    const pxDist = getUnitHitDist(u, clickPt.x, clickPt.y);
    if (pxDist <= unitHitR) hitUnits.push({ u, pxDist });
  }
  hitUnits.sort((a, b) => a.pxDist - b.pxDist);
  const topHitUnit = hitUnits.length > 0 ? hitUnits[0].u : null;

  if (battleState.baseSelected || battleState.selectedUnitIds.length > 0) {
    if (topHitUnit && lastUnitTap.kind === topHitUnit.kind && (now - lastUnitTap.time) < 400) {
      const sameKindIds = battleState.units
        .filter(u => u.team === 'player' && u.kind === topHitUnit.kind)
        .map(u => u.id);

      battleState.baseSelected = false;
      battleState.selectedUnitIds = sameKindIds;
      lastUnitTap = { kind: null, time: 0 };
      clearTabHighlights();
      playSfx('select');
      showBattleToast(`🎯 ${UNIT_SPECS[topHitUnit.kind].name} 전체(${sameKindIds.length}기) 선택!`, 'yellow');
      updateGuideText(false);
      return;
    }

    lastUnitTap = { kind: null, time: 0 };
    handleBattleRightClick(clickPt);
    return;
  }

  if (topHitUnit) {
    battleState.baseSelected = false;
    battleState.selectedUnitIds = [topHitUnit.id];
    lastUnitTap = { kind: topHitUnit.kind, time: now };
    clearTabHighlights();
    playSfx('select');
    battleState.effects.push({ lat: topHitUnit.lat, lng: topHitUnit.lng, color: '#facc15', r: 8, maxR: 26, alpha: 1 });
    updateGuideText();
    return;
  }

  if (getBaseHitDist(battleState.pBase, clickPt.x, clickPt.y) <= baseHitR) {
    battleState.baseSelected = true;
    battleState.selectedUnitIds = [];
    lastUnitTap = { kind: null, time: 0 };
    clearTabHighlights();
    playSfx('base');
    battleState.effects.push({ lat: battleState.pBase.lat, lng: battleState.pBase.lng, color: '#38bdf8', r: 22, maxR: 58, alpha: 1 });
    updateGuideText();
  }
}

function executeAirstrike(lat, lng) {
  battleState.airstrikeArmed = false;
  document.getElementById('skillBtn').classList.remove('armed');
  playSfx('explosion');
  showBattleToast('💥 공습 투하 완료!', 'red');
  updateGuideText(false);

  spawnExplosion(lat, lng, 1.8);
  battleState.effects.push({ lat, lng, color: '#ef4444', r: 10, maxR: 90, alpha: 1 });

  if (isPvpGuest()) {
    sendGuestCommand({ type: 'AIRSTRIKE', lat, lng });
    return;
  }

  battleState.energy -= 80;
  battleState.airstrikeCd = 780;
  battleState.units.forEach(u => {
    if (u.team === 'enemy' && getDist(u.lat, u.lng, lat, lng) < 0.00060) u.hp -= 95;
  });
  if (getDist(battleState.eBase.lat, battleState.eBase.lng, lat, lng) < 0.00060) {
    battleState.eBase.hp -= 95;
  }
  updateBattleHUD();
}

function executeTurretBuild(lat, lng) {
  const snap = findNearestPointOnRoad(battleState.roadGraph, lat, lng);
  if (!isPointInVision(snap.lat, snap.lng)) {
    playSfx('error');
    showBattleToast('⚠️ 시야 밖에는 건설할 수 없습니다', 'red');
    return;
  }

  const tooCloseTurret = battleState.turrets.some(t => getDist(t.lat, t.lng, snap.lat, snap.lng) < 0.00038);
  const tooCloseBase = getDist(battleState.pBase.lat, battleState.pBase.lng, snap.lat, snap.lng) < 0.00036 ||
                       getDist(battleState.eBase.lat, battleState.eBase.lng, snap.lat, snap.lng) < 0.00036;
  const tooCloseLandmark = getDist(battleState.landmark.lat, battleState.landmark.lng, snap.lat, snap.lng) < 0.00032;

  if (tooCloseTurret || tooCloseBase || tooCloseLandmark) {
    playSfx('error');
    showBattleToast('⚠️ 겹침 불가! 조금 띄워서 건설하세요', 'red');
    return;
  }

  const myTurrets = battleState.turrets.filter(t => t.team === 'player').length;
  if (myTurrets >= TURRET_SPEC.maxCount || battleState.energy < TURRET_SPEC.cost) {
    playSfx('error');
    battleState.turretArmed = false;
    document.getElementById('turretBtn').classList.remove('armed');
    updateGuideText(false);
    return;
  }

  battleState.turretArmed = false;
  document.getElementById('turretBtn').classList.remove('armed');
  playSfx('build');
  battleState.effects.push({ lat: snap.lat, lng: snap.lng, color: '#34d399', r: 10, maxR: 45, alpha: 1 });
  showBattleToast('🗼 방어 타워 건설 완료!', 'green');
  updateGuideText(false);

  if (isPvpGuest()) {
    sendGuestCommand({ type: 'TURRET', lat: snap.lat, lng: snap.lng });
    return;
  }

  battleState.energy -= TURRET_SPEC.cost;
  battleState.turrets.push({
    id: nextUnitId++,
    team: 'player',
    lat: snap.lat,
    lng: snap.lng,
    hp: TURRET_SPEC.hp,
    maxHp: TURRET_SPEC.maxHp,
    dmg: TURRET_SPEC.dmg,
    range: TURRET_SPEC.range,
    cd: 0,
    maxCd: TURRET_SPEC.cd,
    angle: -Math.PI / 4,
    fireFlash: 0
  });
  updateBattleHUD();
}

function handleBattleRightClick(clickPt) {
  if (battleState.airstrikeArmed) {
    battleState.airstrikeArmed = false;
    document.getElementById('skillBtn').classList.remove('armed');
    playSfx('click');
    updateGuideText(false);
    return;
  }

  if (battleState.turretArmed) {
    battleState.turretArmed = false;
    document.getElementById('turretBtn').classList.remove('armed');
    playSfx('click');
    updateGuideText(false);
    return;
  }

  const lngLat = map.unproject([clickPt.x, clickPt.y]);
  const { lat, lng } = lngLat;
  const s = getZoomScale();
  const enemyHitR = Math.max(24, 28 * s);
  const baseHitR = Math.max(38, 46 * s);

  if (battleState.baseSelected) {
    const snap = findNearestPointOnRoad(battleState.roadGraph, lat, lng);
    battleState.rallyPoint = { lat: snap.lat, lng: snap.lng };
    if (isPvpGuest()) {
      sendGuestCommand({ type: 'RALLY', lat: snap.lat, lng: snap.lng });
    }
    playSfx('move');
    battleState.effects.push({ lat: snap.lat, lng: snap.lng, color: '#38bdf8', r: 6, maxR: 30, alpha: 1 });
    showBattleToast('🚩 집결지 설정 완료', 'blue');
    return;
  }

  if (battleState.selectedUnitIds.length === 0) return;

  const selectedUnits = battleState.units.filter(
    u => u.team === 'player' && battleState.selectedUnitIds.includes(u.id)
  );
  if (selectedUnits.length === 0) return;

  let hitEnemy = null;
  let minEnemyPx = enemyHitR;
  for (const u of battleState.units) {
    if (u.team !== 'enemy') continue;
    if (!isPointInVision(u.lat, u.lng)) continue;
    const pxDist = getUnitHitDist(u, clickPt.x, clickPt.y);
    if (pxDist <= minEnemyPx) {
      minEnemyPx = pxDist;
      hitEnemy = u;
    }
  }

  const hitEnemyBase = !hitEnemy && battleState.eBase.discovered &&
    getBaseHitDist(battleState.eBase, clickPt.x, clickPt.y) <= baseHitR;

  if (hitEnemy || hitEnemyBase) {
    const targetId = hitEnemy ? hitEnemy.id : 'enemyBase';
    const tLat = hitEnemy ? hitEnemy.lat : battleState.eBase.lat;
    const tLng = hitEnemy ? hitEnemy.lng : battleState.eBase.lng;

    if (isPvpGuest()) {
      sendGuestCommand({ type: 'ATTACK', unitIds: selectedUnits.map(u => u.id), targetId });
    } else {
      const targetSnap = findNearestPointOnRoad(battleState.roadGraph, tLat, tLng);
      selectedUnits.forEach(u => {
        u.forceMove = false;
        u.attackTargetId = targetId;
        u.lastChaseNodeId = targetSnap.nearestNodeId;
      });
      assignGroupRoadTarget(selectedUnits, tLat, tLng);
    }

    playSfx('attack');
    battleState.effects.push({ lat: tLat, lng: tLng, color: '#ef4444', r: 8, maxR: 32, alpha: 1 });
    return;
  }

  const snap = findNearestPointOnRoad(battleState.roadGraph, lat, lng);
  if (isPvpGuest()) {
    sendGuestCommand({ type: 'MOVE', unitIds: selectedUnits.map(u => u.id), lat: snap.lat, lng: snap.lng });
  } else {
    selectedUnits.forEach(u => {
      u.attackTargetId = null;
      u.lastChaseNodeId = null;
      u.forceMove = true;
    });
    assignGroupRoadTarget(selectedUnits, snap.lat, snap.lng);
  }

  playSfx('move');
  battleState.effects.push({ lat: snap.lat, lng: snap.lng, color: '#22c55e', r: 5, maxR: 28, alpha: 1 });
}

map.on('click', (e) => {
  if (Date.now() - lastTouchTime < 450) return;
  if (justDragged) return;
  if (mode === 'lobby') {
    closeSheet(true);
    return;
  }
  if (!battleState || battleState.ended) return;

  const { lat, lng } = e.lngLat;
  const clickPt = e.point;
  const s = getZoomScale();
  const unitHitR = Math.max(22, 26 * s);
  const baseHitR = Math.max(38, 46 * s);

  if (battleState.turretArmed) {
    executeTurretBuild(lat, lng);
    return;
  }
  if (battleState.airstrikeArmed) {
    executeAirstrike(lat, lng);
    return;
  }

  const hitUnits = [];
  for (const u of battleState.units) {
    if (u.team !== 'player') continue;
    const pxDist = getUnitHitDist(u, clickPt.x, clickPt.y);
    if (pxDist <= unitHitR) hitUnits.push({ u, pxDist });
  }

  if (hitUnits.length > 0) {
    hitUnits.sort((a, b) => a.pxDist - b.pxDist);
    let pick = hitUnits[0].u;
    if (battleState.selectedUnitIds.length === 1) {
      const curIdx = hitUnits.findIndex(h => h.u.id === battleState.selectedUnitIds[0]);
      if (curIdx !== -1 && hitUnits.length > 1) {
        pick = hitUnits[(curIdx + 1) % hitUnits.length].u;
      }
    }
    battleState.baseSelected = false;
    battleState.selectedUnitIds = [pick.id];
    clearTabHighlights();
    playSfx('select');
    battleState.effects.push({ lat: pick.lat, lng: pick.lng, color: '#facc15', r: 8, maxR: 26, alpha: 1 });
    updateGuideText();
    return;
  }

  if (getBaseHitDist(battleState.pBase, clickPt.x, clickPt.y) <= baseHitR) {
    battleState.baseSelected = true;
    battleState.selectedUnitIds = [];
    clearTabHighlights();
    playSfx('base');
    battleState.effects.push({ lat: battleState.pBase.lat, lng: battleState.pBase.lng, color: '#38bdf8', r: 22, maxR: 58, alpha: 1 });
    updateGuideText();
    return;
  }

  battleState.baseSelected = false;
  battleState.selectedUnitIds = [];
  clearTabHighlights();
  updateGuideText(false);
});

function selectGroup(group, btnEl) {
  if (!battleState) return;
  battleState.baseSelected = false;
  battleState.selectedUnitIds = battleState.units
    .filter(u => u.team === 'player' && (group === 'all' || u.kind === group))
    .map(u => u.id);

  lastUnitTap = { kind: null, time: 0 };
  clearTabHighlights();
  if (btnEl) btnEl.classList.add('active');

  document.getElementById('unitSelectPanel')?.classList.add('hidden');
  document.getElementById('btnUnitMenuToggle')?.classList.remove('active');

  playSfx(battleState.selectedUnitIds.length > 0 ? 'select' : 'error');
  updateGuideText();
}

function spawnPlayerUnit(kind, btnEl) {
  if (!battleState || battleState.ended) return;
  const spec = UNIT_SPECS[kind];
  const myPop = battleState.units.filter(u => u.team === 'player').length;

  if (myPop >= 30 || battleState.energy < spec.cost) {
    playSfx('error');
    flashBtn(btnEl, 'btn-shake');
    return;
  }

  playSfx(`spawn_${kind}`);
  flashBtn(btnEl, 'btn-flash');
  battleState.effects.push({ lat: battleState.pBase.lat, lng: battleState.pBase.lng, color: '#38bdf8', r: 10, maxR: 42, alpha: 1 });

  if (isPvpGuest()) {
    sendGuestCommand({ type: 'SPAWN', kind });
    return;
  }

  battleState.energy -= spec.cost;
  const b = battleState.pBase;
  const lat = b.lat + (Math.random() - 0.5) * 0.00016;
  const lng = b.lng + (Math.random() - 0.5) * 0.00018;
  const newUnit = createUnit('player', kind, lat, lng, b.nodeId);

  if (battleState.rallyPoint) {
    setUnitRoadTarget(newUnit, battleState.rallyPoint.lat, battleState.rallyPoint.lng);
  }
  updateBattleHUD();
}

function toggleTurretBuild() {
  if (!battleState || battleState.ended) return;
  const btn = document.getElementById('turretBtn');
  const myTurrets = battleState.turrets.filter(t => t.team === 'player').length;

  if (myTurrets >= TURRET_SPEC.maxCount || battleState.energy < TURRET_SPEC.cost) {
    playSfx('error');
    flashBtn(btn, 'btn-shake');
    return;
  }

  battleState.airstrikeArmed = false;
  touchBoxMode = false;
  document.getElementById('skillBtn')?.classList.remove('armed');
  document.getElementById('btnTouchBox')?.classList.remove('active');
  document.getElementById('unitSelectPanel')?.classList.add('hidden');
  document.getElementById('btnUnitMenuToggle')?.classList.remove('active');

  battleState.turretArmed = !battleState.turretArmed;
  btn.classList.toggle('armed', battleState.turretArmed);
  playSfx('click');
  updateGuideText();
}

function toggleAirstrike() {
  if (!battleState || battleState.ended) return;
  const btn = document.getElementById('skillBtn');
  if (battleState.airstrikeCd > 0 || battleState.energy < 80) {
    playSfx('error');
    flashBtn(btn, 'btn-shake');
    return;
  }

  battleState.turretArmed = false;
  touchBoxMode = false;
  document.getElementById('turretBtn')?.classList.remove('armed');
  document.getElementById('btnTouchBox')?.classList.remove('active');
  document.getElementById('unitSelectPanel')?.classList.add('hidden');
  document.getElementById('btnUnitMenuToggle')?.classList.remove('active');

  battleState.airstrikeArmed = !battleState.airstrikeArmed;
  btn.classList.toggle('armed', battleState.airstrikeArmed);
  playSfx('click');
  updateGuideText();
}