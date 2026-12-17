// =========================================================
// 전투 명령 입력 (유닛·본진 선택, 영역 드래그 토글, 교전 중 더블 탭 강제 이동, 포탑·공습·생산, 토스트 알림)
// =========================================================

let activeRosterGroup = null;
let touchBoxMode = false;
let lastUnitTap = { kind: null, time: 0 };
let lastDoubleTapMove = { time: 0, lat: 0, lng: 0 };
let toastTimer = null;

const DOUBLE_TAP_MOVE_WINDOW_MS = 450;
const DOUBLE_TAP_MOVE_DIST_DEG = 0.00035;
const FORCE_MOVE_DURATION_FRAMES = 75; // 교전 중 강제 이동 유지 시간(약 1.25초)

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

  const boxBtn = document.getElementById('btnTouchBox');
  if (boxBtn) {
    boxBtn.classList.toggle('selected', !!touchBoxMode);
  }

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

// 모바일 영역 드래그 선택 모드 토글
function toggleTouchBoxMode() {
  if (!battleState || battleState.ended) return;

  touchBoxMode = !touchBoxMode;
  if (touchBoxMode) {
    battleState.airstrikeArmed = false;
    battleState.turretArmed = false;
    activeRosterGroup = null;
    document.getElementById('skillBtn')?.classList.remove('armed');
    document.getElementById('turretBtn')?.classList.remove('armed');
    playSfx('select');
    syncRosterButtonStates();
    showBattleToast('🔲 화면을 드래그해 원하는 부대를 묶어 선택하세요', 'green');
    updateGuideText(false);
  } else {
    dragBox = null;
    playSfx('click');
    syncRosterButtonStates();
    showBattleToast('영역 선택 모드 해제', 'blue');
    updateGuideText(false);
  }
}

function activateIndividualSelect() {
  if (!battleState || battleState.ended) return;
  battleState.baseSelected = false;
  battleState.selectedUnitIds = [];
  battleState.airstrikeArmed = false;
  battleState.turretArmed = false;
  touchBoxMode = false;
  dragBox = null;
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

// 🏠 본진 전용 버튼: 카메라 이동 없이 사령부 업그레이드 패널만 열기/닫기(토글)
function focusAndSelectPlayerBase() {
  if (!battleState || battleState.ended) return;
  if (battleState.baseSelected) {
    battleState.baseSelected = false;
    document.getElementById('baseUpgradePanel')?.classList.add('hidden');
    syncRosterButtonStates();
    playSfx('click');
    updateGuideText(false);
    return;
  }
  selectPlayerBaseImmediate();
}

function toggleUnitDetail() {
  const hud = document.getElementById('unitCountHud');
  if (!hud) return;
  hud.classList.toggle('hidden');
  playSfx('click');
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
    } else if (touchBoxMode) {
      showBattleToast('🔲 화면을 드래그해 원하는 부대를 묶어 선택하세요', 'green');
    } else if (battleState.baseSelected) {
      showBattleToast('🏠 사령부 선택됨 · 업그레이드 / 빈 땅 터치: 집결지', 'blue');
    } else if (battleState.selectedUnitIds.length > 0) {
      if (battleState.selectedUnitIds.length === 1) {
        const u = battleState.units.find(x => x.id === battleState.selectedUnitIds[0]);
        const label = u ? UNIT_SPECS[u.kind].name : '1기';
        showBattleToast(`🎯 ${label} 선택됨 · 2연속 터치: 교전 중 강제 이동`, 'yellow');
      } else {
        showBattleToast(`🎯 ${battleState.selectedUnitIds.length}기 선택됨 · 2연속 터치: 교전 중 강제 이동`, 'yellow');
      }
    }
  }
  updateCursor();
}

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

// 교전 중이라도 두 번 연속 터치 시 강제 이동 명령 실행
function issueForceMoveCommand(selectedUnits, lat, lng) {
  const unitIds = selectedUnits.map(u => u.id);
  const forceUntil = (battleState.frame || 0) + FORCE_MOVE_DURATION_FRAMES;

  if (isPvpGuest()) {
    sendGuestCommand({ type: 'MOVE', unitIds, lat, lng, force: true });
  } else {
    selectedUnits.forEach(u => {
      u.attackTargetId = null;
      u.lastChaseNodeId = null;
      u.forceMove = true;
      u.forceMoveUntil = forceUntil;
    });
    assignGroupRoadTarget(selectedUnits, lat, lng);
  }

  playSfx('move');
  battleState.effects.push({ lat, lng, color: '#38bdf8', r: 8, maxR: 38, alpha: 1 });
  showBattleToast('⚡ 교전 무시 강제 이동!', 'blue');
}

// 짧은 간격으로 같은 근처를 두 번 연속 터치했는지 확인
function isDoubleTapMove(lat, lng) {
  const now = performance.now();
  const dt = now - lastDoubleTapMove.time;
  const dist = getDist(lastDoubleTapMove.lat, lastDoubleTapMove.lng, lat, lng);
  lastDoubleTapMove = { time: now, lat, lng };
  return dt > 0 && dt <= DOUBLE_TAP_MOVE_WINDOW_MS && dist <= DOUBLE_TAP_MOVE_DIST_DEG;
}

// 모바일 터치: 전투기는 공중 점선 직접 선택, 사령부 50% 판정, 포탑은 단독 선택 불가, 두 번 연속 터치 시 강제 이동
function handleMobileTap(clickPt) {
  const { lat, lng } = map.unproject([clickPt.x, clickPt.y]);
  if (battleState.turretArmed) { executeTurretBuild(lat, lng); return; }
  if (battleState.airstrikeArmed) { executeAirstrike(lat, lng); return; }

  const selectedUnits = battleState.selectedUnitIds.length > 0
    ? battleState.units.filter(u => u.team === 'player' && battleState.selectedUnitIds.includes(u.id))
    : [];

  if (selectedUnits.length > 0 && isDoubleTapMove(lat, lng)) {
    issueForceMoveCommand(selectedUnits, lat, lng);
    return;
  }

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
    touchBoxMode = false;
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
        u.forceMoveUntil = 0;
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
}

map.on('click', (e) => {
  if (Date.now() - lastTouchTime < 450 || justDragged) return;
  if (mode === 'lobby') { closeSheet(true); return; }
  if (!battleState || battleState.ended) return;

  const { lat, lng } = e.lngLat;
  const clickPt = e.point;

  if (battleState.turretArmed) { executeTurretBuild(lat, lng); return; }
  if (battleState.airstrikeArmed) { executeAirstrike(lat, lng); return; }

  const selectedUnits = battleState.selectedUnitIds.length > 0
    ? battleState.units.filter(u => u.team === 'player' && battleState.selectedUnitIds.includes(u.id))
    : [];

  if (selectedUnits.length > 0 && isDoubleTapMove(lat, lng)) {
    issueForceMoveCommand(selectedUnits, lat, lng);
    return;
  }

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
    touchBoxMode = false;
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