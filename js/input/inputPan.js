// =========================================================
// 마우스/터치 맵 이동, 관성, 핀치 줌, PC·모바일 영역 드래그 선택, 상황별 커서 제어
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

let touchState = null;
let lastTouchTime = 0;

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

function setMapCursor(cls) {
  if (currentCursor === cls) return;
  mapEl.classList.remove(...CURSOR_CLASSES);
  if (cls) mapEl.classList.add(cls);
  currentCursor = cls;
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
  if ((dragBox && dragBox.active) || (typeof touchBoxMode !== 'undefined' && touchBoxMode)) {
    setMapCursor('cursor-box');
    return;
  }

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
    if (typeof touchBoxMode !== 'undefined') touchBoxMode = false;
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

    // 모바일 영역 선택 모드가 켜져 있으면 한 손가락 드래그로 부대 묶기 박스 생성
    if (typeof touchBoxMode !== 'undefined' && touchBoxMode && !battleState.airstrikeArmed && !battleState.turretArmed) {
      touchState = {
        type: 'box',
        startX: lx, startY: ly,
        lastX: lx, lastY: ly,
        moved: false
      };
      dragBox = { startX: lx, startY: ly, curX: lx, curY: ly, active: false };
      return;
    }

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

    if (touchState.type === 'box' && dragBox) {
      dragBox.curX = lx;
      dragBox.curY = ly;
      if (Math.hypot(lx - touchState.startX, ly - touchState.startY) > 6) {
        touchState.moved = true;
        dragBox.active = true;
      }
      touchState.lastX = lx;
      touchState.lastY = ly;
      return;
    }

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
    if (touchState.type === 'box') {
      if (dragBox && dragBox.active) {
        if (typeof touchBoxMode !== 'undefined') touchBoxMode = false;
        applyDragBoxSelection(dragBox);
      } else if (!touchState.moved) {
        if (typeof touchBoxMode !== 'undefined') touchBoxMode = false;
        if (typeof syncRosterButtonStates === 'function') syncRosterButtonStates();
        handleMobileTap({ x: touchState.startX, y: touchState.startY });
      }
      dragBox = null;
      touchState = null;
      updateCursor();
      return;
    }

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