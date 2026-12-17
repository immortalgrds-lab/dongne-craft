// =========================================================
// 미니맵 열기/닫기, 좌표 변환, 미니맵 시점 이동 및 우클릭 유닛 이동 명령
// =========================================================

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
    selectedUnits.forEach(u => {
      u.attackTargetId = null;
      u.lastChaseNodeId = null;
      u.forceMove = false;
      u.forceMoveUntil = 0;
    });
    assignGroupRoadTarget(selectedUnits, lat, lng);
  }
  playSfx('move');
  battleState.effects.push({ lat, lng, color: '#22c55e', r: 5, maxR: 28, alpha: 1 });
});