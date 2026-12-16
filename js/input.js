// =========================================================
// PC 마우스 + 모바일 양손 동시 터치 조작 (🏠 본진 바로가기/선택 버튼 + 사령부 50% 클릭 판정 + 전투기 공중 직접 선택 + 포탑 단독 선택 불가)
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

let activeRosterGroup = null;
let touchBoxMode = false;
let touchState = null;
let lastTouchTime = 0;
let lastUnitTap = { kind: null, time: 0 };
let toastTimer = null;

// 전투 중 부드러운 맵 이동을 위한 프레임 누적 & 관성 상태
let pendingPanX = 0;
let pendingPanY = 0;
const panInertia = { vx: 0, vy: 0 };

function resetBattlePanState() {
  pendingPanX = 0;
  pendingPanY = 0;
  panInertia.vx = 0;
  panInertia.vy = 0;
}

function isBattleMapGliding() {
  return Math.abs(panInertia.vx) > 0.35 || Math.abs(panInertia.vy) > 0.35;
}

// battleLoop에서 drawBattle() 직전에 호출해 지도와 유닛 캔버스를 정확히 같은 프레임에 이동
function applyBattleMapPan() {
  if (mode !== 'battle' || !battleState) return;

  if (pendingPanX !== 0 || pendingPanY !== 0) {
    map.panBy([pendingPanX, pendingPanY], { animate: false });
    pendingPanX = 0;
    pendingPanY = 0;
    return;
  }

  if (!touchState && !isPanningMap && isBattleMapGliding()) {
    map.panBy([panInertia.vx, panInertia.vy], { animate: false });
    panInertia.vx *= 0.88;
    panInertia.vy *= 0.88;
    if (Math.hypot(panInertia.vx, panInertia.vy) <= 0.4) {
      panInertia.vx = 0;
      panInertia.vy = 0;
    }
  }
}

function isPvpGuest() {
  return typeof mpState !== 'undefined' && mpState.active && mpState.role === 'guest';
}

function getUnitSizeMult(kind) {
  if (kind === 'fighter') return 1.8;
  if (kind === 'tank') return 1.5;
  return 1.0;
}

// 사령부 50% 축소 크기에 맞춘 원근 클릭 반경
function getBaseHitRadius(baseObj, minR = 22) {
  const pt = project(baseObj.lat, baseObj.lng);
  const pScale = (typeof getPerspectiveScale === 'function') ? getPerspectiveScale(pt.y) : 1.0;
  return Math.max(minR, 24 * getZoomScale() * pScale);
}

// 3D 시점 포함 유닛 선택 기준 중심 좌표 (전투기는 공중 기체 중심, 지상 유닛은 바닥 중심)
function getUnitSelectionCenter(u) {
  const pt = project(u.lat, u.lng);
  const pScale = (typeof getPerspectiveScale === 'function') ? getPerspectiveScale(pt.y) : 1.0;
  const s = getZoomScale() * pScale;
  const { tilt } = get3DParams();
  if (u.kind === 'fighter') {
    const airOffY = -46 * tilt * (s * 0.5 * getUnitSizeMult('fighter'));
    return { x: pt.x, y: pt.y + airOffY, s };
  }
  return { x: pt.x, y: pt.y, s };
}

// 적군 유닛 공격 클릭 판정 (전투기는 공중 기체 중심 기준, 지상 유닛은 바닥/몸체 기준)
function getEnemyUnitHitDist(u, clickX, clickY) {
  if (u.kind === 'fighter') {
    const c = getUnitSelectionCenter(u);
    return Math.hypot(c.x - clickX, c.y - clickY);
  }
  return getUnitHitDist(u, clickX, clickY);
}

// 적군 포탑 공격 클릭 판정 (2.5D 원근감 + 3D 높이 반영)
function getTurretHitDist(t, clickX, clickY) {
  const pt = project(t.lat, t.lng);
  const pScale = (typeof getPerspectiveScale === 'function') ? getPerspectiveScale(pt.y) : 1.0;
  const s = getZoomScale() * pScale;
  const { tilt } = get3DParams();
  const dGround = Math.hypot(pt.x - clickX, pt.y - clickY);
  const dMid = Math.hypot(pt.x - clickX, (pt.y - 16 * tilt * s) - clickY);
  const dTop = Math.hypot(pt.x - clickX, (pt.y - 30 * tilt * s) - clickY);
  return Math.min(dGround, dMid, dTop);
}

// 아군 유닛의 사각 점선 테두리 안쪽을 눌렀는지 정확히 판정 (3D 전투기는 공중 점선 중심 기준)
function isPointInUnitDashedBox(u, clickX, clickY) {
  const center = getUnitSelectionCenter(u);
  const { squashY } = get3DParams();
  const boxHalfX = (u.radius + 9) * center.s * 0.5 * getUnitSizeMult(u.kind);
  const boxHalfY = boxHalfX * squashY;
  return (
    Math.abs(clickX - center.x) <= boxHalfX &&
    Math.abs(clickY - center.y) <= boxHalfY
  );
}

function playUnitSelectSfx(unitIds) {
  if (!Array.isArray(unitIds) || unitIds.length === 0 || !battleState) {
    playSfx('select');
    return;
  }
  const selected = battleState.units.filter(u => unitIds.includes(u.id));
  if (selected.length === 0) {
    playSfx('select');
    return;
  }
  playSfx(`select_${selected[0].kind}`);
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
  }, 2200);
}

function syncRosterButtonStates() {
  ['all', 'marine', 'tank', 'fighter'].forEach((g) => {
    const btn = document.getElementById(`tab-${g}`);
    if (btn) btn.classList.toggle('selected', activeRosterGroup === g);
  });

  const isBaseSelected = !!(battleState && battleState.baseSelected);
  const baseBtn = document.getElementById('btnBaseFocus');
  if (baseBtn) {
    baseBtn.classList.toggle('active', isBaseSelected);
  }

  const hasSelection = !!(battleState && (battleState.selectedUnitIds.length > 0 || battleState.baseSelected));
  const indBtn = document.getElementById('btnFloatingClear');
  if (indBtn) {
    indBtn.classList.remove('hidden');
    indBtn.textContent = '선택';
    indBtn.classList.toggle('active', hasSelection);
  }
}

function activateIndividualSelect() {
  if (!battleState || battleState.ended) return;
  battleState.baseSelected = false;
  battleState.selectedUnitIds = [];
  battleState.airstrikeArmed = false;
  battleState.turretArmed = false;
  touchBoxMode = false;
  activeRosterGroup = null;
  lastUnitTap = { kind: null, time: 0 };

  document.getElementById('skillBtn')?.classList.remove('armed');
  document.getElementById('turretBtn')?.classList.remove('armed');
  document.getElementById('baseUpgradePanel')?.classList.add('hidden');
  syncRosterButtonStates();
  playSfx('click');
  showBattleToast('선택 해제됨', 'blue');
  updateGuideText(false);
}

function selectPlayerBaseImmediate() {
  battleState.baseSelected = true;
  battleState.selectedUnitIds = [];
  battleState.airstrikeArmed = false;
  battleState.turretArmed = false;
  touchBoxMode = false;
  activeRosterGroup = null;
  lastUnitTap = { kind: null, time: 0 };

  document.getElementById('skillBtn')?.classList.remove('armed');
  document.getElementById('turretBtn')?.classList.remove('armed');
  syncRosterButtonStates();
  playSfx('base');
  battleState.effects.push({
    lat: battleState.pBase.lat,
    lng: battleState.pBase.lng,
    color: '#38bdf8',
    r: 12,
    maxR: 32,
    alpha: 1
  });
  updateGuideText();
}

// 🏠 본진 전용 버튼: 즉시 아군 사령부 선택(업그레이드 패널 오픈) + 카메라를 본진 중앙으로 부드럽게 이동
function focusAndSelectPlayerBase() {
  if (!battleState || battleState.ended) return;
  resetBattlePanState();
  selectPlayerBaseImmediate();
  const defaultPitch = (typeof BATTLE_DEFAULT_PITCH === 'number') ? BATTLE_DEFAULT_PITCH : 46;
  map.easeTo({
    center: [battleState.pBase.lng, battleState.pBase.lat],
    pitch: is3DView ? defaultPitch : 0,
    padding: { top: 56, bottom: 90, left: 40, right: 40 },
    duration: 420
  });
}

function toggleMinimap() {
  const wrap = document.getElementById('minimapWrap');
  const btn = document.getElementById('btnMinimapToggle');
  if (!wrap) return;
  const willOpen = wrap.classList.contains('hidden');
  wrap.classList.toggle('hidden', !willOpen);
  btn?.classList.toggle('active', willOpen);
  playSfx('click');
  if (willOpen && typeof drawMinimap === 'function') drawMinimap();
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
  if (!battleState || battleState.ended) { setMapCursor('cursor-pan'); return; }
  if (isPanningMap) { setMapCursor('cursor-panning'); return; }
  if (battleState.airstrikeArmed) { setMapCursor('cursor-airstrike'); return; }
  if (battleState.turretArmed) { setMapCursor('cursor-turret'); return; }
  if (dragBox && dragBox.active) { setMapCursor('cursor-box'); return; }

  const hasUnitsSelected = battleState.selectedUnitIds.length > 0;
  const s = getZoomScale();
  const turretHitR = Math.max(18, 20 * s);

  if (lastMousePt) {
    if (getBaseHitDist(battleState.pBase, lastMousePt.x, lastMousePt.y) <= getBaseHitRadius(battleState.pBase, 22)) {
      setMapCursor('cursor-select');
      return;
    }
    if (hasUnitsSelected) {
      for (const u of battleState.units) {
        if (u.team !== 'enemy' || !isPointInVision(u.lat, u.lng)) continue;
        const center = getUnitSelectionCenter(u);
        const hitR = Math.max(16, 18 * center.s) * getUnitSizeMult(u.kind);
        if (getEnemyUnitHitDist(u, lastMousePt.x, lastMousePt.y) <= hitR) {
          hoveredUnitId = u.id;
          setMapCursor('cursor-attack');
          return;
        }
      }
      for (const t of battleState.turrets) {
        if (t.team !== 'enemy' || t.hp <= 0 || !isPointInVision(t.lat, t.lng)) continue;
        if (getTurretHitDist(t, lastMousePt.x, lastMousePt.y) <= turretHitR) {
          setMapCursor('cursor-attack');
          return;
        }
      }
      if (battleState.eBase.discovered && getBaseHitDist(battleState.eBase, lastMousePt.x, lastMousePt.y) <= getBaseHitRadius(battleState.eBase, 22)) {
        setMapCursor('cursor-attack');
        return;
      }
    }
    let bestPlayer = null;
    let bestDist = Infinity;
    for (const u of battleState.units) {
      if (u.team !== 'player') continue;
      if (isPointInUnitDashedBox(u, lastMousePt.x, lastMousePt.y)) {
        const center = getUnitSelectionCenter(u);
        const d = Math.hypot(lastMousePt.x - center.x, lastMousePt.y - center.y);
        if (d < bestDist) { bestDist = d; bestPlayer = u; }
      }
    }
    if (bestPlayer) {
      hoveredUnitId = bestPlayer.id;
      setMapCursor('cursor-select');
      return;
    }
  }

  if (battleState.baseSelected) { setMapCursor('cursor-rally'); return; }
  if (hasUnitsSelected) { setMapCursor('cursor-move'); return; }
  setMapCursor('cursor-select');
}

function clearSelection() {
  activateIndividualSelect();
}

function updateGuideText(showToast = true) {
  if (!battleState) return;

  syncRosterButtonStates();

  const showBaseUpg = battleState.baseSelected && !battleState.airstrikeArmed && !battleState.turretArmed;
  document.getElementById('baseUpgradePanel')?.classList.toggle('hidden', !showBaseUpg);

  if (showToast) {
    if (battleState.airstrikeArmed) {
      showBattleToast('🚀 공습할 목표를 터치하세요!', 'red');
    } else if (battleState.turretArmed) {
      showBattleToast('🗼 시야 내 도로를 터치해 포탑 건설!', 'green');
    } else if (battleState.baseSelected) {
      showBattleToast('🏠 사령부 선택됨 · 업그레이드 / 빈 땅 터치: 집결지', 'blue');
    } else if (battleState.selectedUnitIds.length > 0) {
      if (battleState.selectedUnitIds.length === 1) {
        const u = battleState.units.find(x => x.id === battleState.selectedUnitIds[0]);
        const label = u ? UNIT_SPECS[u.kind].name : '1기';
        showBattleToast(`🎯 ${label} 선택됨 · 빈 땅: 도로 이동 / 적·포탑: 공격`, 'yellow');
      } else {
        showBattleToast(`🎯 ${battleState.selectedUnitIds.length}기 선택됨 · 빈 땅: 도로 이동 / 적·포탑: 공격`, 'yellow');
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
  return {
    lat: maxLat - (my / h) * (maxLat - minLat),
    lng: minLng + (mx / w) * (maxLng - minLng)
  };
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
  resetBattlePanState();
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
  if (e.targetTouches.length >= 1) {
    minimapDragging = true;
    panFromMinimapClientPt(e.targetTouches[0].clientX, e.targetTouches[0].clientY);
  }
}, { passive: false });

minimapCanvas.addEventListener('touchmove', (e) => {
  e.stopPropagation();
  e.preventDefault();
  if (minimapDragging && e.targetTouches.length >= 1) {
    panFromMinimapClientPt(e.targetTouches[0].clientX, e.targetTouches[0].clientY);
  }
}, { passive: false });

minimapCanvas.addEventListener('touchend', (e) => {
  e.stopPropagation();
  if (e.targetTouches.length === 0) minimapDragging = false;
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

  if (isPvpGuest()) {
    sendGuestCommand({ type: 'MOVE', unitIds: selectedUnits.map(u => u.id), lat, lng });
  } else {
    selectedUnits.forEach(u => { u.attackTargetId = null; u.lastChaseNodeId = null; u.forceMove = false; });
    assignGroupRoadTarget(selectedUnits, lat, lng);
  }
  playSfx('move');
  battleState.effects.push({ lat, lng, color: '#22c55e', r: 5, maxR: 28, alpha: 1 });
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
    const center = getUnitSelectionCenter(u);
    if (u.kind === 'fighter') {
      if (center.x >= minX && center.x <= maxX && center.y >= minY && center.y <= maxY) {
        selected.push(u.id);
      }
    } else {
      const pt = project(u.lat, u.lng);
      const offY = getUnitVisualOffsetY(u, center.s, tilt);
      const inGround = (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY);
      const inVisual = (pt.x >= minX && pt.x <= maxX && (pt.y + offY) >= minY && (pt.y + offY) <= maxY);
      if (inGround || inVisual) selected.push(u.id);
    }
  }

  if (selected.length > 0) {
    battleState.baseSelected = false;
    battleState.selectedUnitIds = selected;
    activeRosterGroup = null;
    syncRosterButtonStates();
    playUnitSelectSfx(selected);
  } else {
    const bPt = project(battleState.pBase.lat, battleState.pBase.lng);
    const bPersp = (typeof getPerspectiveScale === 'function') ? getPerspectiveScale(bPt.y) : 1.0;
    const bs = s * bPersp;
    const bHalf = 18 * bs;
    const bTop = bPt.y - (18 + 14 * tilt) * bs;
    const bBot = bPt.y + 18 * bs;
    const baseOverlaps = !(maxX < bPt.x - bHalf || minX > bPt.x + bHalf || maxY < bTop || minY > bBot);

    if (baseOverlaps) {
      selectPlayerBaseImmediate();
    } else {
      battleState.baseSelected = false;
      battleState.selectedUnitIds = [];
      activeRosterGroup = null;
      syncRosterButtonStates();
    }
  }
  updateGuideText();
}

mapContainer.addEventListener('mousedown', (e) => {
  if (Date.now() - lastTouchTime < 450) return;
  if (mode === 'lobby') {
    if (e.button === 0) { isPanningMap = true; updateCursor(); }
    return;
  }
  if (!battleState || battleState.ended) return;

  panInertia.vx = 0;
  panInertia.vy = 0;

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
  if (minimapDragging) { panFromMinimapClientPt(e.clientX, e.clientY); return; }
  const rect = mapContainer.getBoundingClientRect();
  const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };

  if (mode === 'battle' && isPanningMap && panLastClientPt) {
    const dx = e.clientX - panLastClientPt.x;
    const dy = e.clientY - panLastClientPt.y;
    panLastClientPt = { x: e.clientX, y: e.clientY };
    pendingPanX += -dx;
    pendingPanY += -dy;
  }
  if (dragBox) {
    dragBox.curX = pt.x;
    dragBox.curY = pt.y;
    if (Math.hypot(dragBox.curX - dragBox.startX, dragBox.curY - dragBox.startY) > 6) dragBox.active = true;
  }
  updateCursor(pt);
});

window.addEventListener('mouseup', (e) => {
  if (minimapDragging) { minimapDragging = false; return; }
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
  panInertia.vx = 0;
  panInertia.vy = 0;

  const rect = mapContainer.getBoundingClientRect();
  const mt = e.targetTouches;

  if (mt.length === 1) {
    const t = mt[0];
    const lx = t.clientX - rect.left;
    const ly = t.clientY - rect.top;
    touchState = {
      type: 'pan',
      startX: lx, startY: ly,
      lastX: lx, lastY: ly,
      lastTime: performance.now(),
      vx: 0, vy: 0,
      moved: false
    };
  } else if (mt.length === 2) {
    dragBox = null;
    const t1 = mt[0], t2 = mt[1];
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
  const mt = e.targetTouches;

  if (touchState.type === 'pinch' && mt.length === 2) {
    const t1 = mt[0], t2 = mt[1];
    const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    if (touchState.startDist > 10) {
      const nextZoom = Math.max(13.8, Math.min(20, touchState.startZoom + Math.log2(dist / touchState.startDist)));
      map.setZoom(nextZoom);
    }
    return;
  }

  if (mt.length === 1) {
    const t = mt[0];
    const lx = t.clientX - rect.left;
    const ly = t.clientY - rect.top;
    const moveThreshold = (battleState.turretArmed || battleState.airstrikeArmed) ? 16 : 8;
    if (!touchState.moved && Math.hypot(lx - touchState.startX, ly - touchState.startY) > moveThreshold) {
      touchState.moved = true;
      touchState.lastX = lx;
      touchState.lastY = ly;
      touchState.lastTime = performance.now();
      return;
    }

    if (touchState.type === 'pan' && touchState.moved) {
      const dx = -(lx - touchState.lastX);
      const dy = -(ly - touchState.lastY);
      pendingPanX += dx;
      pendingPanY += dy;

      const now = performance.now();
      const dt = Math.max(8, Math.min(40, now - (touchState.lastTime || now - 16)));
      const scaleToFrame = 16 / dt;
      touchState.vx = touchState.vx * 0.45 + (dx * scaleToFrame) * 0.55;
      touchState.vy = touchState.vy * 0.45 + (dy * scaleToFrame) * 0.55;
      touchState.lastTime = now;
    }
    touchState.lastX = lx;
    touchState.lastY = ly;
  }
}, { passive: false });

mapContainer.addEventListener('touchend', (e) => {
  lastTouchTime = Date.now();
  if (mode !== 'battle' || !battleState || battleState.ended || !touchState) return;

  if (e.targetTouches.length === 0) {
    if (touchState.type === 'pan' && !touchState.moved) {
      handleMobileTap({ x: touchState.startX, y: touchState.startY });
    } else if (touchState.type === 'pan' && touchState.moved) {
      const age = performance.now() - (touchState.lastTime || 0);
      if (age < 90) {
        panInertia.vx = Math.max(-34, Math.min(34, touchState.vx || 0));
        panInertia.vy = Math.max(-34, Math.min(34, touchState.vy || 0));
      }
    }
    touchState = null;
  }
});

// 모바일 터치: 전투기는 공중 점선 직접 선택, 사령부 50% 판정, 포탑은 단독 선택 불가
function handleMobileTap(clickPt) {
  const { lat, lng } = map.unproject([clickPt.x, clickPt.y]);
  if (battleState.turretArmed) { executeTurretBuild(lat, lng); return; }
  if (battleState.airstrikeArmed) { executeAirstrike(lat, lng); return; }

  if (getBaseHitDist(battleState.pBase, clickPt.x, clickPt.y) <= getBaseHitRadius(battleState.pBase, 26)) {
    selectPlayerBaseImmediate();
    return;
  }

  const hitUnits = [];
  for (const u of battleState.units) {
    if (u.team !== 'player') continue;
    if (isPointInUnitDashedBox(u, clickPt.x, clickPt.y)) {
      const center = getUnitSelectionCenter(u);
      hitUnits.push({ u, pxDist: Math.hypot(clickPt.x - center.x, clickPt.y - center.y) });
    }
  }
  hitUnits.sort((a, b) => a.pxDist - b.pxDist);
  const topHitUnit = hitUnits.length > 0 ? hitUnits[0].u : null;

  if (topHitUnit) {
    battleState.baseSelected = false;
    battleState.selectedUnitIds = [topHitUnit.id];
    activeRosterGroup = null;
    syncRosterButtonStates();
    playSfx(`select_${topHitUnit.kind}`);
    battleState.effects.push({ lat: topHitUnit.lat, lng: topHitUnit.lng, color: '#facc15', r: 8, maxR: 26, alpha: 1 });
    updateGuideText();
    return;
  }

  if (battleState.selectedUnitIds.length > 0 || battleState.baseSelected) {
    handleBattleRightClick(clickPt);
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

  if (isPvpGuest()) { sendGuestCommand({ type: 'AIRSTRIKE', lat, lng }); return; }

  battleState.energy -= 80;
  battleState.airstrikeCd = 780;
  battleState.units.forEach(u => {
    if (u.team === 'enemy' && getDist(u.lat, u.lng, lat, lng) < 0.00060) u.hp -= 95;
  });
  battleState.turrets.forEach(t => {
    if (t.team === 'enemy' && getDist(t.lat, t.lng, lat, lng) < 0.00060) t.hp -= 95;
  });
  if (getDist(battleState.eBase.lat, battleState.eBase.lng, lat, lng) < 0.00060) battleState.eBase.hp -= 95;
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

  if (isPvpGuest()) { sendGuestCommand({ type: 'TURRET', lat: snap.lat, lng: snap.lng }); return; }

  battleState.energy -= TURRET_SPEC.cost;
  battleState.turrets.push({
    id: nextUnitId++, team: 'player', lat: snap.lat, lng: snap.lng,
    hp: TURRET_SPEC.hp, maxHp: TURRET_SPEC.maxHp,
    dmg: TURRET_SPEC.dmg, range: TURRET_SPEC.range,
    cd: 0, maxCd: TURRET_SPEC.cd, angle: -Math.PI / 4, fireFlash: 0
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

  const { lat, lng } = map.unproject([clickPt.x, clickPt.y]);
  const s = getZoomScale();
  const turretHitR = Math.max(18, 20 * s);

  if (battleState.baseSelected) {
    battleState.rallyPoint = { lat, lng };
    if (isPvpGuest()) sendGuestCommand({ type: 'RALLY', lat, lng });
    playSfx('move');
    battleState.effects.push({ lat, lng, color: '#38bdf8', r: 6, maxR: 30, alpha: 1 });
    showBattleToast('🚩 집결지 설정 완료', 'blue');
    return;
  }

  if (battleState.selectedUnitIds.length === 0) return;

  const selectedUnits = battleState.units.filter(
    u => u.team === 'player' && battleState.selectedUnitIds.includes(u.id)
  );
  if (selectedUnits.length === 0) return;

  let hitEnemyTarget = null;
  let minEnemyPx = Infinity;

  for (const u of battleState.units) {
    if (u.team !== 'enemy' || u.hp <= 0 || !isPointInVision(u.lat, u.lng)) continue;
    const center = getUnitSelectionCenter(u);
    const hitR = Math.max(16, 18 * center.s) * getUnitSizeMult(u.kind);
    const pxDist = getEnemyUnitHitDist(u, clickPt.x, clickPt.y);
    if (pxDist <= hitR && pxDist < minEnemyPx) {
      minEnemyPx = pxDist;
      hitEnemyTarget = u;
    }
  }

  for (const t of battleState.turrets) {
    if (t.team !== 'enemy' || t.hp <= 0 || !isPointInVision(t.lat, t.lng)) continue;
    const pxDist = getTurretHitDist(t, clickPt.x, clickPt.y);
    if (pxDist <= turretHitR && pxDist < minEnemyPx) {
      minEnemyPx = pxDist;
      hitEnemyTarget = t;
    }
  }

  const hitEnemyBase = !hitEnemyTarget && battleState.eBase.discovered &&
    getBaseHitDist(battleState.eBase, clickPt.x, clickPt.y) <= getBaseHitRadius(battleState.eBase, 22);

  if (hitEnemyTarget || hitEnemyBase) {
    const targetId = hitEnemyTarget ? hitEnemyTarget.id : 'enemyBase';
    const tLat = hitEnemyTarget ? hitEnemyTarget.lat : battleState.eBase.lat;
    const tLng = hitEnemyTarget ? hitEnemyTarget.lng : battleState.eBase.lng;

    if (isPvpGuest()) {
      sendGuestCommand({ type: 'ATTACK', unitIds: selectedUnits.map(u => u.id), targetId });
    } else {
      selectedUnits.forEach(u => {
        u.forceMove = false;
        u.attackTargetId = targetId;
        u.lastChaseNodeId = null;
      });
      assignGroupRoadTarget(selectedUnits, tLat, tLng);
    }

    playSfx('attack');
    battleState.effects.push({ lat: tLat, lng: tLng, color: '#ef4444', r: 8, maxR: 32, alpha: 1 });
    return;
  }

  if (isPvpGuest()) {
    sendGuestCommand({ type: 'MOVE', unitIds: selectedUnits.map(u => u.id), lat, lng });
  } else {
    selectedUnits.forEach(u => { u.attackTargetId = null; u.lastChaseNodeId = null; u.forceMove = false; });
    assignGroupRoadTarget(selectedUnits, lat, lng);
  }

  playSfx('move');
  battleState.effects.push({ lat, lng, color: '#22c55e', r: 5, maxR: 28, alpha: 1 });
}

map.on('click', (e) => {
  if (Date.now() - lastTouchTime < 450 || justDragged) return;
  if (mode === 'lobby') { closeSheet(true); return; }
  if (!battleState || battleState.ended) return;

  const { lat, lng } = e.lngLat;
  const clickPt = e.point;

  if (battleState.turretArmed) { executeTurretBuild(lat, lng); return; }
  if (battleState.airstrikeArmed) { executeAirstrike(lat, lng); return; }

  if (getBaseHitDist(battleState.pBase, clickPt.x, clickPt.y) <= getBaseHitRadius(battleState.pBase, 22)) {
    selectPlayerBaseImmediate();
    return;
  }

  const hitUnits = [];
  for (const u of battleState.units) {
    if (u.team !== 'player') continue;
    if (isPointInUnitDashedBox(u, clickPt.x, clickPt.y)) {
      const center = getUnitSelectionCenter(u);
      hitUnits.push({ u, pxDist: Math.hypot(clickPt.x - center.x, clickPt.y - center.y) });
    }
  }

  if (hitUnits.length > 0) {
    hitUnits.sort((a, b) => a.pxDist - b.pxDist);
    const pick = hitUnits[0].u;
    battleState.baseSelected = false;
    battleState.selectedUnitIds = [pick.id];
    activeRosterGroup = null;
    syncRosterButtonStates();
    playSfx(`select_${pick.kind}`);
    battleState.effects.push({ lat: pick.lat, lng: pick.lng, color: '#facc15', r: 8, maxR: 26, alpha: 1 });
    updateGuideText();
    return;
  }

  if (battleState.selectedUnitIds.length > 0 || battleState.baseSelected) {
    handleBattleRightClick(clickPt);
  }
});

function toggleRosterGroup(group, btnEl) {
  if (!battleState || battleState.ended) return;

  if (activeRosterGroup === group) {
    battleState.selectedUnitIds = [];
    activeRosterGroup = null;
    syncRosterButtonStates();
    playSfx('click');
    showBattleToast('선택 해제됨', 'blue');
    updateGuideText(false);
    return;
  }

  battleState.baseSelected = false;
  touchBoxMode = false;
  battleState.selectedUnitIds = battleState.units
    .filter(u => u.team === 'player' && (group === 'all' || u.kind === group))
    .map(u => u.id);

  activeRosterGroup = battleState.selectedUnitIds.length > 0 ? group : null;
  lastUnitTap = { kind: null, time: 0 };
  syncRosterButtonStates();
  if (battleState.selectedUnitIds.length > 0) {
    if (group === 'all') playUnitSelectSfx(battleState.selectedUnitIds);
    else playSfx(`select_${group}`);
  } else {
    playSfx('error');
  }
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

  if (isPvpGuest()) { sendGuestCommand({ type: 'SPAWN', kind }); return; }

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
  activeRosterGroup = null;
  document.getElementById('skillBtn')?.classList.remove('armed');
  syncRosterButtonStates();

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
  activeRosterGroup = null;
  document.getElementById('turretBtn')?.classList.remove('armed');
  syncRosterButtonStates();

  battleState.airstrikeArmed = !battleState.airstrikeArmed;
  btn.classList.toggle('armed', battleState.airstrikeArmed);
  playSfx('click');
  updateGuideText();
}