// =========================================================
// RTS 전투 루프 (시청·구청·군청 청사 위치 고정 + 2초 랜드마크 강조 알림 + 대칭 이격 배치 + 도로 전용 이동 + 투사체 추적)
// =========================================================

// 랜드마크 명칭을 시청·구청·군청 단위로 통일
function getLandmarkName(region) {
  if (!region) return '시청';
  const s = (region.shortName || '').trim();
  if (s.endsWith('시') || s.endsWith('군') || s.endsWith('구')) return `${s}청`;
  const full = (region.name || '').trim();
  const matches = full.match(/([가-힣]+(?:시|군|구))(?:\s|$)/g);
  if (matches && matches.length > 0) {
    return `${matches[matches.length - 1].trim()}청`;
  }
  return `${s || full || '지역'}청`;
}

// 랜드마크 위치에 2초간(2000ms) 눈에 띄는 알림 예약
function triggerLandmarkAlert(st, text, subText = '', tone = 'gold') {
  if (!st) return;
  st.landmarkAlert = {
    text,
    subText,
    tone,
    createdAt: performance.now(),
    durationMs: 2000
  };
}

// 벡터맵 Feature 중심 좌표 추출
function getGeoFeatureCenter(geom) {
  if (!geom || !geom.coordinates) return null;
  if (geom.type === 'Point') {
    return { lng: geom.coordinates[0], lat: geom.coordinates[1] };
  }
  let sumLng = 0, sumLat = 0, cnt = 0;
  const walk = (arr) => {
    if (!Array.isArray(arr) || arr.length === 0) return;
    if (typeof arr[0] === 'number' && typeof arr[1] === 'number') {
      sumLng += arr[0];
      sumLat += arr[1];
      cnt++;
    } else {
      for (let i = 0; i < arr.length; i++) walk(arr[i]);
    }
  };
  walk(geom.coordinates);
  return cnt > 0 ? { lng: sumLng / cnt, lat: sumLat / cnt } : null;
}

// 벡터맵에서 실제 시청·구청·군청 청사 좌표를 탐색하고, 없으면 region 기본 청사 좌표 사용
function findGovernmentOfficeLocation(mapInstance, region, landmarkName) {
  const fallback = { lat: region.lat, lng: region.lng };
  if (!mapInstance || typeof mapInstance.queryRenderedFeatures !== 'function') return fallback;

  const excludeRe = /(역|정류장|주차장|별관|어린이집|보건소|경찰서|소방서|우체국|교육청|세무서|출장소|주민센터|행정복지센터|면사무소|읍사무소|동사무소)/;
  const shortCore = landmarkName.replace(/(시청|구청|군청)$/, '');
  let best = null;
  let bestScore = -Infinity;

  try {
    const features = mapInstance.queryRenderedFeatures();
    for (const f of features) {
      const p = f.properties || {};
      const nameStr = String(p['name:ko'] || p.name_ko || p.name || '').trim();
      const cls = String(p.class || p.subclass || p.amenity || p.office || '').toLowerCase();

      const isTownhallClass = (cls === 'townhall' || cls === 'government');
      const hasExactName = nameStr.length > 0 && nameStr.includes(landmarkName);
      const hasCoreOffice = shortCore.length >= 2 && nameStr.includes(shortCore) && /(시청|구청|군청)/.test(nameStr);

      if (!isTownhallClass && !hasExactName && !hasCoreOffice) continue;
      if (nameStr && excludeRe.test(nameStr)) continue;

      const pt = getGeoFeatureCenter(f.geometry);
      if (!pt) continue;

      const dist = getDist(region.lat, region.lng, pt.lat, pt.lng);
      if (dist > 0.012) continue;

      let score = 0;
      if (hasExactName) score += 100;
      else if (hasCoreOffice) score += 80;
      else if (isTownhallClass) score += 55;

      if (f.geometry.type === 'Point') score += 10;
      score -= dist * 4000;

      if (score > bestScore) {
        bestScore = score;
        best = pt;
      }
    }
  } catch (e) {}

  return best || fallback;
}

const STANDARD_AI = {
  thinkInterval: 130,
  waveSize: 4,
  maxTurrets: 2,
  useCounter: true
};

const UPGRADE_COSTS = [120, 180, 250];
const UPGRADE_TIMES = [300, 420, 540];
const AIRSTRIKE_MAX_CD = 780;
const GROUND_ROAD_MAX_OFFSET = 0.000055; // 지상 유닛이 도로 폭 안에서만 위치하도록 제한
let nextMoveOrderId = 1;

function upgradeBase(type, btnEl) {
  if (!battleState || battleState.ended) return;
  const upg = battleState.upgrades;
  const lv = upg[type];
  const isRunning = (type === 'atk' ? upg.atkMax > 0 : upg.defMax > 0);

  if (lv >= 3 || isRunning) {
    playSfx('error');
    flashBtn(btnEl, 'btn-shake');
    return;
  }

  const cost = UPGRADE_COSTS[lv];
  if (battleState.energy < cost) {
    playSfx('error');
    flashBtn(btnEl, 'btn-shake');
    return;
  }

  playSfx('click');
  flashBtn(btnEl, 'btn-flash');

  if (typeof isPvpGuest === 'function' && isPvpGuest()) {
    sendGuestCommand({ type: 'UPGRADE', target: type });
    showBattleToast(type === 'atk' ? `⚔️ 화력 Lv.${lv + 1} 연구 시작...` : `🛡️ 방어 Lv.${lv + 1} 연구 시작...`, type === 'atk' ? 'yellow' : 'blue');
    return;
  }

  battleState.energy -= cost;
  if (type === 'atk') {
    upg.atkProg = 1;
    upg.atkMax = UPGRADE_TIMES[lv];
    showBattleToast(`⚔️ 화력 Lv.${lv + 1} 연구 시작...`, 'yellow');
  } else {
    upg.defProg = 1;
    upg.defMax = UPGRADE_TIMES[lv];
    showBattleToast(`🛡️ 방어 Lv.${lv + 1} 연구 시작...`, 'blue');
  }
  updateBattleHUD();
}

function completeBaseUpgrade(type) {
  const st = battleState;
  const upg = st.upgrades;

  if (type === 'atk') {
    upg.atk++;
    upg.atkProg = 0;
    upg.atkMax = 0;
    const lv = upg.atk;
    const msg = lv >= 3
      ? '✅ 화력 업그레이드 최종 완료! (MAX +45%)'
      : `✅ 화력 Lv.${lv} 업그레이드 완료! (+${lv * 15}%)`;
    showBattleToast(msg, 'yellow');
    spawnFloatingText(st.pBase.lat, st.pBase.lng, `⚔️ 화력 Lv.${lv} 완료!`, '#facc15');
  } else {
    upg.def++;
    upg.defProg = 0;
    upg.defMax = 0;
    const lv = upg.def;
    const bonusMult = 1 + getCommanderBonus().hpPct / 100;
    const defMult = 1 + lv * 0.15;
    st.units.forEach(u => {
      if (u.team === 'player' && u.hp > 0) {
        const prevMax = u.maxHp;
        const newMax = Math.round(UNIT_SPECS[u.kind].hp * bonusMult * defMult);
        u.maxHp = newMax;
        u.hp = Math.min(newMax, u.hp + (newMax - prevMax));
      }
    });
    const msg = lv >= 3
      ? '✅ 방어 업그레이드 최종 완료! (MAX +45%)'
      : `✅ 방어 Lv.${lv} 업그레이드 완료! (+${lv * 15}%)`;
    showBattleToast(msg, 'green');
    spawnFloatingText(st.pBase.lat, st.pBase.lng, `🛡️ 방어 Lv.${lv} 완료!`, '#38bdf8');
  }

  playSfx('build');
  st.effects.push({
    lat: st.pBase.lat, lng: st.pBase.lng,
    color: type === 'atk' ? '#facc15' : '#34d399',
    r: 12, maxR: 48, alpha: 1
  });
  updateBattleHUD();
}

function renderUpgradeButton(type, lv, prog, maxProg, energy) {
  const isAtk = (type === 'atk');
  const btn = document.getElementById(isAtk ? 'btnUpgAtk' : 'btnUpgDef');
  const lvEl = document.getElementById(isAtk ? 'upgAtkLv' : 'upgDefLv');
  const costEl = document.getElementById(isAtk ? 'upgAtkCost' : 'upgDefCost');
  const stepsEl = document.getElementById(isAtk ? 'upgAtkSteps' : 'upgDefSteps');
  const progWrap = document.getElementById(isAtk ? 'upgAtkProgWrap' : 'upgDefProgWrap');
  const progBar = document.getElementById(isAtk ? 'upgAtkProgBar' : 'upgDefProgBar');

  if (!btn) return;
  lvEl.textContent = lv;

  if (stepsEl) {
    stepsEl.querySelectorAll('.upg-pip').forEach((pip, idx) => pip.classList.toggle('done', idx < lv));
  }

  btn.classList.remove('upgrading', 'completed', 'disabled');

  if (maxProg > 0) {
    const pct = Math.min(100, Math.round((prog / maxProg) * 100));
    btn.classList.add('upgrading', 'disabled');
    costEl.textContent = `연구 중... ${pct}%`;
    progWrap.classList.remove('hidden');
    progBar.style.width = `${pct}%`;
  } else if (lv >= 3) {
    btn.classList.add('completed', 'disabled');
    costEl.textContent = '✅ 업그레이드 완료';
    progWrap.classList.add('hidden');
    progBar.style.width = '100%';
  } else {
    const c = UPGRADE_COSTS[lv];
    costEl.textContent = `⚡${c} (+${(lv + 1) * 15}%)`;
    progWrap.classList.add('hidden');
    progBar.style.width = '0%';
    btn.classList.toggle('disabled', energy < c);
  }
}

function checkPlayerBaseDanger(st) {
  const vignette = document.getElementById('baseDangerVignette');
  if (!st || st.ended) {
    vignette?.classList.remove('active');
    return;
  }
  if (typeof st.lastPBaseHp !== 'number') st.lastPBaseHp = st.pBase.hp;

  if (st.pBase.hp < st.lastPBaseHp) {
    st.baseDangerTimer = 95;
    const now = Date.now();
    if (!st.lastBaseWarnToast || now - st.lastBaseWarnToast > 5500) {
      st.lastBaseWarnToast = now;
      showBattleToast('🚨 아군 사령부가 공격받고 있습니다!', 'red');
      playSfx('error');
    }
  }
  st.lastPBaseHp = st.pBase.hp;

  if (st.baseDangerTimer > 0) {
    st.baseDangerTimer--;
    vignette?.classList.add('active');
  } else {
    vignette?.classList.remove('active');
  }
}

function updateAirstrikeButtonUI(energy) {
  const skillBtn = document.getElementById('skillBtn');
  const skillCost = document.getElementById('skillCost');
  if (!skillBtn || !skillCost || !battleState) return;

  if (battleState.airstrikeCd > 0) {
    const cdPct = Math.max(0, Math.min(100, Math.round((1 - battleState.airstrikeCd / AIRSTRIKE_MAX_CD) * 100)));
    skillBtn.classList.add('disabled', 'recharging');
    skillBtn.classList.remove('ready-glow');
    skillBtn.style.setProperty('--cd-pct', `${cdPct}%`);
    skillCost.textContent = Math.ceil(battleState.airstrikeCd / 60) + '초';
  } else {
    const canUse = energy >= 80;
    skillBtn.classList.remove('recharging');
    skillBtn.style.removeProperty('--cd-pct');
    skillBtn.classList.toggle('disabled', !canUse);
    skillBtn.classList.toggle('ready-glow', canUse);
    skillCost.textContent = '⚡80';
  }
}

function handleGuestCommandOnHost(cmd) {
  if (!battleState || battleState.ended) return;
  const st = battleState;

  if (cmd.type === 'SPAWN') {
    const spec = UNIT_SPECS[cmd.kind];
    const ePop = st.units.filter(u => u.team === 'enemy').length;
    if (!spec || ePop >= 30 || st.enemyEnergy < spec.cost) return;
    st.enemyEnergy -= spec.cost;
    const lat = st.eBase.lat + (Math.random() - 0.5) * 0.00008;
    const lng = st.eBase.lng + (Math.random() - 0.5) * 0.00009;
    const u = createUnit('enemy', cmd.kind, lat, lng, st.eBase.nodeId);
    if (st.enemyRallyPoint) setUnitRoadTarget(u, st.enemyRallyPoint.lat, st.enemyRallyPoint.lng);
  } else if (cmd.type === 'MOVE' && Array.isArray(cmd.unitIds)) {
    const units = st.units.filter(u => u.team === 'enemy' && cmd.unitIds.includes(u.id));
    if (units.length === 0) return;
    units.forEach(u => { u.attackTargetId = null; u.lastChaseNodeId = null; u.forceMove = false; });
    assignGroupRoadTarget(units, cmd.lat, cmd.lng);
  } else if (cmd.type === 'ATTACK' && Array.isArray(cmd.unitIds)) {
    const units = st.units.filter(u => u.team === 'enemy' && cmd.unitIds.includes(u.id));
    if (units.length === 0) return;
    const realTargetId = (cmd.targetId === 'enemyBase') ? 'playerBase' : cmd.targetId;
    const resolved = resolveAttackTarget(st, realTargetId);
    if (!resolved) return;
    units.forEach(u => {
      u.forceMove = false;
      u.attackTargetId = realTargetId;
      u.lastChaseNodeId = null;
    });
    assignGroupRoadTarget(units, resolved.obj.lat, resolved.obj.lng);
  } else if (cmd.type === 'RALLY') {
    st.enemyRallyPoint = { lat: cmd.lat, lng: cmd.lng };
  } else if (cmd.type === 'TURRET') {
    const eTurrets = st.turrets.filter(t => t.team === 'enemy').length;
    if (eTurrets >= TURRET_SPEC.maxCount || st.enemyEnergy < TURRET_SPEC.cost) return;
    st.enemyEnergy -= TURRET_SPEC.cost;
    st.turrets.push({
      id: nextUnitId++, team: 'enemy', lat: cmd.lat, lng: cmd.lng,
      hp: TURRET_SPEC.hp, maxHp: TURRET_SPEC.maxHp,
      dmg: TURRET_SPEC.dmg, range: TURRET_SPEC.range,
      cd: 0, maxCd: TURRET_SPEC.cd,
      angle: Math.atan2(-(st.landmark.lat - cmd.lat), (st.landmark.lng - cmd.lng) * 0.82),
      fireFlash: 0
    });
  } else if (cmd.type === 'AIRSTRIKE') {
    if (st.enemyAirstrikeCd > 0 || st.enemyEnergy < 80) return;
    st.enemyEnergy -= 80;
    st.enemyAirstrikeCd = AIRSTRIKE_MAX_CD;
    spawnExplosion(cmd.lat, cmd.lng, 1.8);
    if (isPointInVision(cmd.lat, cmd.lng)) playSfx('explosion');
    st.units.forEach(u => {
      if (u.team === 'player' && getDist(u.lat, u.lng, cmd.lat, cmd.lng) < 0.00060) u.hp -= 95;
    });
    st.turrets.forEach(t => {
      if (t.team === 'player' && getDist(t.lat, t.lng, cmd.lat, cmd.lng) < 0.00060) t.hp -= 95;
    });
    if (getDist(st.pBase.lat, st.pBase.lng, cmd.lat, cmd.lng) < 0.00060) st.pBase.hp -= 95;
  } else if (cmd.type === 'UPGRADE') {
    const upg = st.enemyUpgrades;
    const type = cmd.target;
    const lv = upg[type];
    const isRun = (type === 'atk' ? upg.atkMax > 0 : upg.defMax > 0);
    if (lv >= 3 || isRun) return;
    const cost = UPGRADE_COSTS[lv];
    if (st.enemyEnergy < cost) return;
    st.enemyEnergy -= cost;
    if (type === 'atk') { upg.atkProg = 1; upg.atkMax = UPGRADE_TIMES[lv]; }
    else { upg.defProg = 1; upg.defMax = UPGRADE_TIMES[lv]; }
  }
}

function applyHostStateOnGuest(snap) {
  if (!battleState || battleState.ended) return;
  const st = battleState;

  const prevPLat = st.pBase.lat;
  const prevPLng = st.pBase.lng;
  st.pBase.hp = snap.eHp; st.pBase.lat = snap.eLat; st.pBase.lng = snap.eLng;
  st.eBase.hp = snap.pHp; st.eBase.lat = snap.pLat; st.eBase.lng = snap.pLng;
  st.energy = snap.eEnergy;
  st.airstrikeCd = snap.eAirCd || 0;
  if (snap.eUpg) st.upgrades = snap.eUpg;

  if (!st.guestSyncedBaseCam && snap.eLat && snap.eLng) {
    st.guestSyncedBaseCam = true;
    if (getDist(prevPLat, prevPLng, st.pBase.lat, st.pBase.lng) > 0.0006) {
      const defaultPitch = (typeof BATTLE_DEFAULT_PITCH === 'number') ? BATTLE_DEFAULT_PITCH : 46;
      map.easeTo({
        center: [st.pBase.lng * 0.80 + st.landmark.lng * 0.20, st.pBase.lat * 0.80 + st.landmark.lat * 0.20],
        zoom: 15.4,
        pitch: is3DView ? defaultPitch : 0,
        duration: 500
      });
    }
  }

  if (snap.lm) {
    const prevOwner = st.landmark.owner;
    const prevContested = st.landmark.contested;
    st.landmark.owner = snap.lm.owner === 'player' ? 'enemy' : (snap.lm.owner === 'enemy' ? 'player' : 'neutral');
    st.landmark.progress = -(snap.lm.progress || 0);
    st.landmark.contested = !!snap.lm.contested;
    st.landmark.empty = !!snap.lm.empty;

    if (st.landmark.owner !== prevOwner) {
      if (st.landmark.owner === 'player') {
        playSfx('spawn');
        triggerLandmarkAlert(st, `🚩 ${st.landmark.name} 아군 점령!`, '⚡ 에너지 획득 2배 발동', 'player');
      } else if (st.landmark.owner === 'enemy') {
        triggerLandmarkAlert(st, `🚨 ${st.landmark.name} 적군 점령!`, '적군 자원 2배 · 탈환 필요', 'enemy');
      } else {
        triggerLandmarkAlert(st, `🏳️ ${st.landmark.name} 점령 해제`, '중립 상태로 전환됨', 'neutral');
      }
    } else if (!prevContested && st.landmark.contested) {
      const now = performance.now();
      if (!st.lastLandmarkContestAlertAt || now - st.lastLandmarkContestAlertAt > 4500) {
        st.lastLandmarkContestAlertAt = now;
        triggerLandmarkAlert(st, `⚔️ ${st.landmark.name} 교전 발생!`, '청사 쟁탈전 진행 중', 'contest');
      }
    }
  }

  st.units = (snap.units || []).map(arr => {
    const kind = KIND_LIST[arr[2]] || 'marine';
    const spec = UNIT_SPECS[kind];
    return {
      id: arr[0], team: arr[1] === 1 ? 'player' : 'enemy', kind, type: spec.type,
      lat: arr[3], lng: arr[4], hp: arr[5], maxHp: arr[6], angle: arr[7],
      moving: arr[8] === 1, fireFlash: arr[9] === 1 ? 5 : 0, radius: spec.radius,
      settledFrames: 0, moveOrderId: null, moveOrderDest: null,
      path: [], attackTargetId: null
    };
  });

  st.turrets = (snap.turrets || []).map(arr => ({
    id: arr[0], team: arr[1] === 1 ? 'player' : 'enemy',
    lat: arr[2], lng: arr[3], hp: arr[4], maxHp: arr[5], angle: arr[6], fireFlash: arr[7] === 1 ? 5 : 0
  }));

  const aliveIds = new Set(st.units.map(u => u.id));
  st.selectedUnitIds = st.selectedUnitIds.filter(id => aliveIds.has(id));

  if (snap.winner) { finishBattle(snap.winner === 'guest'); return; }
  updateBattleHUD();
}

function spawnExplosion(lat, lng, scale = 1.0) {
  if (!battleState) return;
  const sparks = [];
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * 2 * i) / 8 + Math.random() * 0.5;
    const spd = 0.5 + Math.random() * 0.8;
    sparks.push({ vx: Math.cos(a) * spd, vy: Math.sin(a) * spd });
  }
  battleState.explosions.push({ lat, lng, scale, life: 26, maxLife: 26, sparks });
}

function spawnFloatingText(lat, lng, text, color = '#facc15') {
  if (!battleState) return;
  battleState.floatingTexts.push({ lat, lng, text, color, life: 36, maxLife: 36 });
}

// =========================================================
// 도로망 연결 성분 분석 및 도로 전용 경로 유틸리티 (건물 통과 방지)
// =========================================================

function ensureRoadAdjacency(roadGraph) {
  if (!roadGraph) return null;
  if (roadGraph._adj) return roadGraph._adj;
  const adj = new Array(roadGraph.nodes.length);
  for (let i = 0; i < adj.length; i++) adj[i] = [];
  for (const e of roadGraph.edges) {
    if (adj[e.u] && adj[e.v]) {
      adj[e.u].push(e.v);
      adj[e.v].push(e.u);
    }
  }
  roadGraph._adj = adj;
  return adj;
}

function getLargestRoadComponent(roadGraph) {
  const adj = ensureRoadAdjacency(roadGraph);
  const n = roadGraph.nodes.length;
  const visited = new Uint8Array(n);
  let bestComp = [];

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const comp = [];
    const queue = [i];
    visited[i] = 1;
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head];
      comp.push(cur);
      for (const nxt of adj[cur]) {
        if (!visited[nxt]) {
          visited[nxt] = 1;
          queue.push(nxt);
        }
      }
    }
    if (comp.length > bestComp.length) bestComp = comp;
  }
  return bestComp.map(id => roadGraph.nodes[id]);
}

function findReachableNearestNode(roadGraph, startId, targetLat, targetLng) {
  const adj = ensureRoadAdjacency(roadGraph);
  if (!adj || !adj[startId]) return roadGraph.nodes[startId] || null;
  const visited = new Uint8Array(roadGraph.nodes.length);
  const queue = [startId];
  visited[startId] = 1;

  let bestNode = roadGraph.nodes[startId];
  let bestDist = getDist(bestNode.lat, bestNode.lng, targetLat, targetLng);

  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const node = roadGraph.nodes[cur];
    const d = getDist(node.lat, node.lng, targetLat, targetLng);
    if (d < bestDist) {
      bestDist = d;
      bestNode = node;
    }
    for (const nxt of adj[cur]) {
      if (!visited[nxt]) {
        visited[nxt] = 1;
        queue.push(nxt);
      }
    }
  }
  return bestNode;
}

function distPointToSeg(lat, lng, a, b) {
  const px = lng * 0.82, py = lat;
  const ax = a.lng * 0.82, ay = a.lat;
  const bx = b.lng * 0.82, by = b.lat;
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function clampGroundPointToRoad(roadGraph, lat, lng, maxOffset = GROUND_ROAD_MAX_OFFSET) {
  if (!roadGraph || !roadGraph.nodes || roadGraph.nodes.length === 0) return { lat, lng };
  const snap = findNearestPointOnRoad(roadGraph, lat, lng);
  const d = getDist(lat, lng, snap.lat, snap.lng);
  if (d <= maxOffset || d < 1e-9) return { lat, lng };
  const ratio = maxOffset / d;
  return {
    lat: snap.lat + (lat - snap.lat) * ratio,
    lng: snap.lng + (lng - snap.lng) * ratio
  };
}

// 랜드마크를 반드시 시청·구청·군청 청사 위치(officePos)에 고정하고, 그 기준으로 아군·적군 사령부를 최대한 멀리 대칭 배치
function selectFairBattleSites(roadGraph, region, officePos) {
  const MAX_DIST = 0.0072;

  const mainNodes = getLargestRoadComponent(roadGraph);
  const pool = mainNodes.length >= 10 ? mainNodes : roadGraph.nodes;

  const lmLat = officePos ? officePos.lat : region.lat;
  const lmLng = officePos ? officePos.lng : region.lng;

  // 청사 바로 앞 연결 도로 노드(경로 탐색·점령 판정 보조용)
  let lRoadNode = pool[0];
  let bestRoadD = Infinity;
  for (const n of pool) {
    const d = getDist(lmLat, lmLng, n.lat, n.lng);
    if (d < bestRoadD) { bestRoadD = d; lRoadNode = n; }
  }

  const landmarkSite = {
    id: lRoadNode.id,
    lat: lmLat,
    lng: lmLng,
    roadLat: lRoadNode.lat,
    roadLng: lRoadNode.lng
  };

  const pickFarthestFairPair = (minDist, minLatGap, maxDiffRatio) => {
    const southCands = [];
    const northCands = [];
    for (const n of pool) {
      const d = getDist(lmLat, lmLng, n.lat, n.lng);
      if (d < minDist || d > MAX_DIST) continue;
      const dLat = n.lat - lmLat;
      if (dLat <= -minLatGap) southCands.push({ node: n, dist: d });
      else if (dLat >= minLatGap) northCands.push({ node: n, dist: d });
    }
    if (southCands.length === 0 || northCands.length === 0) return null;

    southCands.sort((a, b) => b.dist - a.dist);
    northCands.sort((a, b) => b.dist - a.dist);
    const topSouth = southCands.slice(0, 95);
    const topNorth = northCands.slice(0, 95);

    let bestPair = null;
    let bestScore = -Infinity;

    for (const s of topSouth) {
      const svx = (s.node.lng - lmLng) * 0.82;
      const svy = s.node.lat - lmLat;
      for (const n of topNorth) {
        const nvx = (n.node.lng - lmLng) * 0.82;
        const nvy = n.node.lat - lmLat;
        const cosAng = (svx * nvx + svy * nvy) / (s.dist * n.dist);
        if (cosAng > -0.68) continue;

        const meanDist = (s.dist + n.dist) * 0.5;
        const diff = Math.abs(s.dist - n.dist);
        if (diff > Math.max(0.00038, meanDist * maxDiffRatio)) continue;

        const score = meanDist - diff * 6.0 - (1 + cosAng) * 0.0018;
        if (score > bestScore) {
          bestScore = score;
          bestPair = { south: s.node, north: n.node, dS: s.dist, dN: n.dist };
        }
      }
    }
    return bestPair;
  };

  const bestPair =
    pickFarthestFairPair(0.0038, 0.0018, 0.08) ||
    pickFarthestFairPair(0.0030, 0.0013, 0.10) ||
    pickFarthestFairPair(0.0022, 0.0009, 0.12) ||
    pickFarthestFairPair(0.0012, 0.0004, 0.18);

  if (bestPair) {
    return {
      landmarkSite,
      southSite: { id: bestPair.south.id, lat: bestPair.south.lat, lng: bestPair.south.lng },
      northSite: { id: bestPair.north.id, lat: bestPair.north.lat, lng: bestPair.north.lng }
    };
  }

  let bestS = pool[0], bestN = pool[pool.length - 1];
  let maxDS = -1, maxDN = -1;
  for (const n of pool) {
    const d = getDist(lmLat, lmLng, n.lat, n.lng);
    if (n.lat <= lmLat && d > maxDS) { maxDS = d; bestS = n; }
    if (n.lat >= lmLat && d > maxDN) { maxDN = d; bestN = n; }
  }

  return {
    landmarkSite,
    southSite: { id: bestS.id, lat: bestS.lat, lng: bestS.lng },
    northSite: { id: bestN.id, lat: bestN.lat, lng: bestN.lng }
  };
}

let buildingScanTimer = null;

function scanAndMergeTallBuildings() {
  if (mode !== 'battle' || !battleState) return;
  const newlyFound = extractTallBuildingsFromVectorMap(map, 100);
  if (newlyFound.length === 0) return;
  battleState.tallBuildings = mergeBuildingBoxes([...battleState.tallBuildings, ...newlyFound]);
}

function scheduleTallBuildingScan() {
  if (mode !== 'battle' || !battleState) return;
  if (buildingScanTimer) clearTimeout(buildingScanTimer);
  buildingScanTimer = setTimeout(() => {
    buildingScanTimer = null;
    if (mode !== 'battle' || !battleState) return;
    if (touchState || isPanningMap) return;
    if (typeof isBattleMapGliding === 'function' && isBattleMapGliding()) return;
    scanAndMergeTallBuildings();
  }, 450);
}

map.on('moveend', scheduleTallBuildingScan);

function tryBuildEnemyTurret(st) {
  const enemyTurrets = st.turrets.filter(t => t.team === 'enemy');
  if (enemyTurrets.length >= STANDARD_AI.maxTurrets || st.enemyEnergy < TURRET_SPEC.cost) return false;

  const ratio = 0.25 + enemyTurrets.length * 0.14;
  const targetLat = st.eBase.lat * (1 - ratio) + st.landmark.lat * ratio + (Math.random() - 0.5) * 0.00035;
  const targetLng = st.eBase.lng * (1 - ratio) + st.landmark.lng * ratio + (Math.random() - 0.5) * 0.00040;
  const snap = findNearestPointOnRoad(st.roadGraph, targetLat, targetLng);

  const tooCloseTurret = st.turrets.some(t => getDist(t.lat, t.lng, snap.lat, snap.lng) < 0.00040);
  const tooCloseBase = getDist(st.eBase.lat, st.eBase.lng, snap.lat, snap.lng) < 0.00032 ||
                       getDist(st.pBase.lat, st.pBase.lng, snap.lat, snap.lng) < 0.00045;
  const tooCloseLandmark = getDist(st.landmark.lat, st.landmark.lng, snap.lat, snap.lng) < 0.00035;
  if (tooCloseTurret || tooCloseBase || tooCloseLandmark) return false;

  st.enemyEnergy -= TURRET_SPEC.cost;
  st.turrets.push({
    id: nextUnitId++, team: 'enemy', lat: snap.lat, lng: snap.lng,
    hp: TURRET_SPEC.hp, maxHp: TURRET_SPEC.maxHp,
    dmg: TURRET_SPEC.dmg, range: TURRET_SPEC.range,
    cd: 0, maxCd: TURRET_SPEC.cd,
    angle: Math.atan2(-(st.landmark.lat - snap.lat), (st.landmark.lng - snap.lng) * 0.82),
    fireFlash: 0
  });

  if (isPointInVision(snap.lat, snap.lng)) {
    playSfx('build');
    st.effects.push({ lat: snap.lat, lng: snap.lng, color: '#ef4444', r: 10, maxR: 42, alpha: 1 });
    showBattleToast('⚠️ 적이 방어 포탑을 건설했습니다!', 'red');
  }
  return true;
}

function runEnemyAI(st) {
  const enemyUnits = st.units.filter(u => u.team === 'enemy');
  const playerUnits = st.units.filter(u => u.team === 'player');

  if (st.turrets.filter(t => t.team === 'enemy').length < STANDARD_AI.maxTurrets && enemyUnits.length >= 4 && st.enemyEnergy >= TURRET_SPEC.cost && Math.random() < 0.25) {
    if (tryBuildEnemyTurret(st)) return;
  }

  if (enemyUnits.length < 30) {
    let pick = 'marine';
    if (STANDARD_AI.useCounter && playerUnits.length > 0 && Math.random() < 0.65) {
      const pMarine = playerUnits.filter(u => u.kind === 'marine').length;
      const pTank = playerUnits.filter(u => u.kind === 'tank').length;
      const pFighter = playerUnits.filter(u => u.kind === 'fighter').length;
      if (pTank >= pMarine && pTank >= pFighter) pick = 'fighter';
      else if (pMarine >= pTank && pMarine >= pFighter) pick = 'tank';
      else pick = 'marine';
    } else {
      const pool = ['marine', 'marine', 'tank', 'fighter'];
      pick = pool[Math.floor(Math.random() * pool.length)];
    }

    const spec = UNIT_SPECS[pick];
    if (st.enemyEnergy >= spec.cost) {
      st.enemyEnergy -= spec.cost;
      createUnit('enemy', pick, st.eBase.lat + (Math.random() - 0.5) * 0.00008, st.eBase.lng + (Math.random() - 0.5) * 0.00009, st.eBase.nodeId);
    }
  }

  const threatNearBase = playerUnits.find(u => getDist(u.lat, u.lng, st.eBase.lat, st.eBase.lng) < 0.0014);
  if (threatNearBase) {
    const idleDefenders = enemyUnits.filter(u => u.path.length === 0);
    if (idleDefenders.length > 0) assignGroupRoadTarget(idleDefenders, threatNearBase.lat, threatNearBase.lng);
    return;
  }

  const readyUnits = enemyUnits.filter(u => u.path.length === 0);
  if (readyUnits.length >= STANDARD_AI.waveSize) {
    const isLandmarkGoal = st.landmark.owner !== 'enemy' && Math.random() < 0.65;
    const destLat = isLandmarkGoal ? st.landmark.lat : st.pBase.lat;
    const destLng = isLandmarkGoal ? st.landmark.lng : st.pBase.lng;
    assignGroupRoadTarget(readyUnits, destLat, destLng);
    if (!isLandmarkGoal) showBattleToast(`🚨 적군 ${readyUnits.length}기 합동 공세 시작!`, 'red');
  }
}

function startBattle(region) {
  closeSheet(false);
  if (typeof resetBattlePanState === 'function') resetBattlePanState();
  mode = 'battle';
  currentRegion = region;
  nextUnitId = 1;
  nextMoveOrderId = 1;

  document.getElementById('lobbyUI').classList.add('hidden');
  document.getElementById('loadingModal').classList.remove('hidden');
  document.getElementById('loadingText').textContent = `${region.shortName} 3D 전장 분석 중...`;

  lobbyMarkers.forEach(m => m.remove());
  lobbyMarkers = [];

  map.stop();
  map.dragPan.disable();
  map.setMaxBounds(null);
  map.setMinZoom(13.8);

  map.once('idle', () => {
    if (mode !== 'battle') return;

    const roadGraph = extractRoadGraphFromVectorMap(map);
    const tallBuildings = extractTallBuildingsFromVectorMap(map, 100);

    if (roadGraph.nodes.length < 5) {
      alert('이 구역의 도로 데이터를 불러오지 못했습니다. 다시 시도해 주세요.');
      closeResultAndReturn();
      return;
    }

    const landmarkName = getLandmarkName(region);
    const officePos = findGovernmentOfficeLocation(map, region, landmarkName);
    const { landmarkSite, southSite, northSite } = selectFairBattleSites(roadGraph, region, officePos);

    const isGuest = (typeof isPvpGuest === 'function' && isPvpGuest());
    const playerOnTop = isGuest ? true : (Math.random() < 0.5);
    const pNode = playerOnTop ? northSite : southSite;
    const eNode = playerOnTop ? southSite : northSite;

    const bMinLat = Math.min(pNode.lat, eNode.lat, landmarkSite.lat) - 0.0012;
    const bMaxLat = Math.max(pNode.lat, eNode.lat, landmarkSite.lat) + 0.0012;
    const bMinLng = Math.min(pNode.lng, eNode.lng, landmarkSite.lng) - 0.0014;
    const bMaxLng = Math.max(pNode.lng, eNode.lng, landmarkSite.lng) + 0.0014;

    const cLat = (bMinLat + bMaxLat) / 2;
    const cLng = (bMinLng + bMaxLng) / 2;
    const boxHalfLat = Math.max((bMaxLat - bMinLat) / 2, ((bMaxLng - bMinLng) * 0.82) / 2);
    const boxHalfLng = boxHalfLat / 0.82;

    const visualBounds = [
      [cLng - boxHalfLng, cLat - boxHalfLat],
      [cLng + boxHalfLng, cLat + boxHalfLat]
    ];
    map.setMaxBounds([
      [visualBounds[0][0] - 0.0045, visualBounds[0][1] - 0.0036],
      [visualBounds[1][0] + 0.0045, visualBounds[1][1] + 0.0032]
    ]);

    const pBase = { team: 'player', nodeId: pNode.id, lat: pNode.lat, lng: pNode.lng, hp: 850, maxHp: 850 };
    const eBase = { team: 'enemy',  nodeId: eNode.id, lat: eNode.lat, lng: eNode.lng, hp: 850, maxHp: 850, discovered: false };
    const landmark = {
      nodeId: landmarkSite.id,
      lat: landmarkSite.lat,
      lng: landmarkSite.lng,
      roadLat: landmarkSite.roadLat,
      roadLng: landmarkSite.roadLng,
      name: landmarkName,
      owner: 'neutral',
      progress: 0,
      contested: false,
      empty: true
    };

    document.getElementById('loadingModal').classList.add('hidden');
    document.getElementById('battleUI').classList.remove('hidden');
    document.getElementById('battleRegionName').textContent = region.shortName;
    if (typeof updateProfileUI === 'function') updateProfileUI();
    document.getElementById('minimapWrap')?.classList.add('hidden');
    document.getElementById('btnMinimapToggle')?.classList.remove('active');
    document.getElementById('baseDangerVignette')?.classList.remove('active');

    canvas.style.display = 'block';
    resizeCanvas();

    const isPvp = (typeof mpState !== 'undefined' && mpState.active);
    const bonus = isPvp ? { count: 0, energy: 0, hpPct: 0 } : getCommanderBonus();

    battleState = {
      energy: 160 + bonus.energy,
      enemyEnergy: 160,
      upgrades: { atk: 0, def: 0, atkProg: 0, atkMax: 0, defProg: 0, defMax: 0 },
      enemyUpgrades: { atk: 0, def: 0, atkProg: 0, atkMax: 0, defProg: 0, defMax: 0 },
      selectedUnitIds: [],
      baseSelected: false,
      rallyPoint: null,
      enemyRallyPoint: null,
      airstrikeArmed: false,
      airstrikeCd: 0,
      enemyAirstrikeCd: 0,
      turretArmed: false,
      guestSyncedBaseCam: false,
      landmarkAlert: null,
      landmarkIntroShown: false,
      lastLandmarkContestAlertAt: 0,
      lastPBaseHp: pBase.hp,
      baseDangerTimer: 0,
      lastBaseWarnToast: 0,
      visualBounds,
      pBase, eBase, landmark, roadGraph, tallBuildings,
      units: [], turrets: [], lasers: [], effects: [], explosions: [], floatingTexts: [],
      frame: 0, ended: false
    };

    if (!isGuest) {
      createUnit('player', 'marine', pBase.lat - 0.00005, pBase.lng - 0.00006, pBase.nodeId);
      createUnit('player', 'marine', pBase.lat + 0.00005, pBase.lng - 0.00005, pBase.nodeId);
      createUnit('player', 'marine', pBase.lat - 0.00005, pBase.lng + 0.00006, pBase.nodeId);
      createUnit('player', 'tank',   pBase.lat + 0.00006, pBase.lng + 0.00006, pBase.nodeId);

      createUnit('enemy', 'marine', eBase.lat - 0.00005, eBase.lng - 0.00006, eBase.nodeId);
      createUnit('enemy', 'marine', eBase.lat + 0.00005, eBase.lng - 0.00005, eBase.nodeId);
      createUnit('enemy', 'marine', eBase.lat - 0.00005, eBase.lng + 0.00006, eBase.nodeId);
      createUnit('enemy', 'tank',   eBase.lat + 0.00006, eBase.lng + 0.00006, eBase.nodeId);
    }

    if (isPvp && typeof startMultiplayerBattleSync === 'function') startMultiplayerBattleSync();
    if (typeof activeRosterGroup !== 'undefined') activeRosterGroup = null;
    if (typeof syncRosterButtonStates === 'function') syncRosterButtonStates();
    updateGuideText(false);
    updateBattleHUD();

    const posLabel = playerOnTop ? '위쪽(북)' : '아래쪽(남)';
    if (isPvp) {
      const roleTxt = isGuest ? '도전자' : `방장·${posLabel}`;
      showBattleToast(`🔥 1:1 실시간 대결! vs ${mpState.opponentName} [${roleTxt}]`, 'red');
    } else if (bonus.count > 0) {
      showBattleToast(`🤖 AI 대결 (${posLabel} 진영) · 보너스 ⚡+${bonus.energy} · ❤️+${bonus.hpPct}%`, 'blue');
    } else {
      showBattleToast(`⚔️ ${region.shortName} 전장 입장 · 아군 진영: ${posLabel}`, 'yellow');
    }

    const defaultPitch = (typeof BATTLE_DEFAULT_PITCH === 'number') ? BATTLE_DEFAULT_PITCH : 46;
    is3DView = true;
    const btn3D = document.getElementById('btn3D');
    if (btn3D) {
      btn3D.classList.toggle('active', true);
      btn3D.textContent = '3D';
    }
    map.easeTo({
      center: [pBase.lng * 0.80 + landmarkSite.lng * 0.20, pBase.lat * 0.80 + landmarkSite.lat * 0.20],
      zoom: 15.4, pitch: defaultPitch,
      padding: { top: 56, bottom: 90, left: 40, right: 40 },
      duration: 750
    });

    map.once('idle', scanAndMergeTallBuildings);
    if (battleLoopId) cancelAnimationFrame(battleLoopId);
    startBgm();
    battleLoop();
  });

  map.jumpTo({ center: [region.lng, region.lat], zoom: 14.3, pitch: 0 });
}

function createUnit(team, kind, lat, lng, nodeId) {
  const s = UNIT_SPECS[kind];
  const isPvp = (typeof mpState !== 'undefined' && mpState.active);
  const bonusMult = (team === 'player' && !isPvp) ? (1 + getCommanderBonus().hpPct / 100) : 1;
  const upgObj = (team === 'player') ? battleState?.upgrades : battleState?.enemyUpgrades;
  const defMult = upgObj ? (1 + upgObj.def * 0.15) : 1;
  const finalHp = Math.round(s.hp * bonusMult * defMult);

  let spawnLat = lat + (Math.random() - 0.5) * 0.00005;
  let spawnLng = lng + (Math.random() - 0.5) * 0.00006;

  if (s.type !== 'air' && battleState && battleState.roadGraph) {
    const clamped = clampGroundPointToRoad(battleState.roadGraph, spawnLat, spawnLng, GROUND_ROAD_MAX_OFFSET * 0.8);
    spawnLat = clamped.lat;
    spawnLng = clamped.lng;
  }

  const aimTarget = (team === 'player') ? battleState?.eBase : battleState?.pBase;
  const initAngle = aimTarget
    ? Math.atan2(-(aimTarget.lat - spawnLat), (aimTarget.lng - spawnLng) * 0.82)
    : (team === 'player' ? -Math.PI / 4 : (3 * Math.PI) / 4);

  const u = {
    id: nextUnitId++, team, kind, type: s.type,
    lat: spawnLat,
    lng: spawnLng,
    nodeId, path: [], attackTargetId: null, lastChaseNodeId: null, forceMove: false,
    moveOrderId: null, moveOrderDest: null,
    angle: initAngle,
    moving: false, settledFrames: 0, fireFlash: 0,
    hp: finalHp, maxHp: finalHp,
    dmg: s.dmg, range: s.range, speed: s.speed, radius: s.radius,
    cd: 0, maxCd: s.cd
  };
  battleState.units.push(u);
  return u;
}

function getUnitSepScale(kind) {
  if (kind === 'fighter') return 1.8;
  if (kind === 'tank') return 1.5;
  return 1.0;
}

function getPairMinSep(a, b) {
  const aR = a.radius * getUnitSepScale(a.kind);
  const bR = b.radius * getUnitSepScale(b.kind);
  return (aR + bR) * 0.0000125;
}

function setUnitRoadTarget(u, destLat, destLng) {
  if (!battleState) return;
  if (u.type === 'air') {
    u.path = buildAirPathAvoidingBuildings(u.lat, u.lng, destLat, destLng, battleState.tallBuildings);
    return;
  }

  const rg = battleState.roadGraph;
  if (!rg || !rg.nodes || rg.nodes.length === 0) {
    u.path = [{ lat: destLat, lng: destLng }];
    return;
  }

  const destSnap = findNearestPointOnRoad(rg, destLat, destLng);
  const startNode = findNearestRoadNode(rg, u.lat, u.lng);
  const endNode = findNearestRoadNode(rg, destSnap.lat, destSnap.lng);

  let roadNodes = [];
  let finalPt = { lat: destSnap.lat, lng: destSnap.lng, id: endNode.id };

  if (startNode.id !== endNode.id) {
    roadNodes = findRoadPath(rg, startNode.id, endNode.id) || [];
    if (roadNodes.length === 0) {
      const reachable = findReachableNearestNode(rg, startNode.id, destSnap.lat, destSnap.lng);
      if (reachable) {
        if (reachable.id !== startNode.id) {
          roadNodes = findRoadPath(rg, startNode.id, reachable.id) || [];
        }
        finalPt = { lat: reachable.lat, lng: reachable.lng, id: reachable.id };
      }
    }
  }

  const waypoints = [];
  if (roadNodes.length > 0) {
    const dStart = getDist(u.lat, u.lng, startNode.lat, startNode.lng);
    if (dStart > 0.00004 && distPointToSeg(u.lat, u.lng, startNode, roadNodes[0]) > 0.000055) {
      waypoints.push({ lat: startNode.lat, lng: startNode.lng, id: startNode.id });
    }
    for (const n of roadNodes) {
      waypoints.push({ lat: n.lat, lng: n.lng, id: n.id });
    }
    if (waypoints.length >= 2) {
      const last = waypoints[waypoints.length - 1];
      const prev = waypoints[waypoints.length - 2];
      if (distPointToSeg(finalPt.lat, finalPt.lng, prev, last) < 0.000055 &&
          getDist(prev.lat, prev.lng, finalPt.lat, finalPt.lng) < getDist(prev.lat, prev.lng, last.lat, last.lng)) {
        waypoints[waypoints.length - 1] = finalPt;
      } else if (getDist(last.lat, last.lng, finalPt.lat, finalPt.lng) > 0.00003) {
        waypoints.push(finalPt);
      }
    } else if (getDist(waypoints[0].lat, waypoints[0].lng, finalPt.lat, finalPt.lng) > 0.00003) {
      waypoints.push(finalPt);
    }
  } else {
    const dStart = getDist(u.lat, u.lng, startNode.lat, startNode.lng);
    if (dStart > 0.00005 && distPointToSeg(u.lat, u.lng, startNode, finalPt) > 0.000055) {
      waypoints.push({ lat: startNode.lat, lng: startNode.lng, id: startNode.id });
    }
    waypoints.push(finalPt);
  }

  u.path = waypoints;
}

function assignFormationTargets(groupUnits, destLat, destLng, spacingLat) {
  if (groupUnits.length === 1) {
    setUnitRoadTarget(groupUnits[0], destLat, destLng);
    return;
  }

  const slots = [{ dLat: 0, dLng: 0 }];
  for (let ring = 1; slots.length < groupUnits.length; ring++) {
    const count = ring * 6;
    const r = ring * spacingLat;
    for (let k = 0; k < count && slots.length < groupUnits.length; k++) {
      const ang = (Math.PI * 2 * k) / count;
      slots.push({
        dLat: Math.sin(ang) * r,
        dLng: (Math.cos(ang) * r) / 0.82
      });
    }
  }

  groupUnits.forEach((u, idx) => {
    const slot = slots[idx] || { dLat: 0, dLng: 0 };
    setUnitRoadTarget(u, destLat + slot.dLat, destLng + slot.dLng);
  });
}

function assignGroupRoadTarget(units, destLat, destLng) {
  if (!Array.isArray(units) || units.length === 0) return;

  const groundUnits = units.filter(u => u.type !== 'air');
  const airUnits = units.filter(u => u.type === 'air');

  const roadDest = (groundUnits.length > 0 && battleState && battleState.roadGraph)
    ? findNearestPointOnRoad(battleState.roadGraph, destLat, destLng)
    : { lat: destLat, lng: destLng };

  const orderId = nextMoveOrderId++;
  const sharedDest = (airUnits.length > 0)
    ? { lat: destLat, lng: destLng }
    : { lat: roadDest.lat, lng: roadDest.lng };

  units.forEach(u => {
    u.moveOrderId = orderId;
    u.moveOrderDest = sharedDest;
  });

  if (groundUnits.length > 0) {
    groundUnits.forEach(u => setUnitRoadTarget(u, roadDest.lat, roadDest.lng));
  }
  if (airUnits.length > 0) {
    assignFormationTargets(airUnits, destLat, destLng, 0.00054);
  }
}

function separateOverlappingUnits(st) {
  const stoppedUnits = st.units.filter(u => u.hp > 0 && !u.moving);
  if (stoppedUnits.length < 2) return;

  const pushedGround = new Set();

  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < stoppedUnits.length; i++) {
      const a = stoppedUnits[i];
      for (let j = i + 1; j < stoppedUnits.length; j++) {
        const b = stoppedUnits[j];

        if (a.type !== b.type) continue;

        const minSep = getPairMinSep(a, b);
        const dLat = a.lat - b.lat;
        const dLng = (a.lng - b.lng) * 0.82;
        const dist = Math.hypot(dLat, dLng);

        if (dist < minSep) {
          let nx, ny;
          if (dist > 1e-9) {
            nx = dLat / dist;
            ny = dLng / dist;
          } else {
            const fallbackAngle = ((a.id * 137.5 + b.id * 53.1) % 360) * (Math.PI / 180);
            nx = Math.cos(fallbackAngle);
            ny = Math.sin(fallbackAngle);
          }

          const overlap = minSep - dist;
          const step = Math.min(overlap * 0.35, 0.000022);

          const aSettled = (a.settledFrames || 0) > 15;
          const bSettled = (b.settledFrames || 0) > 15;
          let wA = 0.5, wB = 0.5;
          if (aSettled && !bSettled) { wA = 0; wB = 1; }
          else if (!aSettled && bSettled) { wA = 1; wB = 0; }

          const pushLat = nx * step;
          const pushLng = (ny * step) / 0.82;

          if (wA > 0) {
            a.lat += pushLat * wA;
            a.lng += pushLng * wA;
            if (a.type !== 'air') pushedGround.add(a);
          }
          if (wB > 0) {
            b.lat -= pushLat * wB;
            b.lng -= pushLng * wB;
            if (b.type !== 'air') pushedGround.add(b);
          }

          if (st.tallBuildings && st.tallBuildings.length > 0) {
            if (a.type === 'air' && wA > 0) {
              const sa = snapPointOutsideBuildings(a.lat, a.lng, st.tallBuildings);
              a.lat = sa.lat; a.lng = sa.lng;
            }
            if (b.type === 'air' && wB > 0) {
              const sb = snapPointOutsideBuildings(b.lat, b.lng, st.tallBuildings);
              b.lat = sb.lat; b.lng = sb.lng;
            }
          }
        }
      }
    }
  }

  if (pushedGround.size > 0 && st.roadGraph) {
    pushedGround.forEach(u => {
      const clamped = clampGroundPointToRoad(st.roadGraph, u.lat, u.lng, GROUND_ROAD_MAX_OFFSET);
      u.lat = clamped.lat;
      u.lng = clamped.lng;
    });
  }
}

function updateLossGraph(st) {
  const pBar = document.getElementById('pLossBar');
  const eBar = document.getElementById('eLossBar');
  const pLabel = document.querySelector('.lg-p');
  const eLabel = document.querySelector('.lg-e');
  if (!pBar || !eBar) return;

  let pPower = Math.max(0, st.pBase.hp);
  let ePower = Math.max(0, st.eBase.hp);

  st.units.forEach(u => {
    if (u.hp <= 0) return;
    if (u.team === 'player') pPower += u.hp * 1.4;
    else ePower += u.hp * 1.4;
  });

  st.turrets.forEach(t => {
    if (t.hp <= 0) return;
    if (t.team === 'player') pPower += t.hp * 0.7;
    else ePower += t.hp * 0.7;
  });

  if (st.landmark.owner === 'player') pPower += 200;
  else if (st.landmark.owner === 'enemy') ePower += 200;

  const total = Math.max(1, pPower + ePower);
  const pPct = Math.max(5, Math.min(95, Math.round((pPower / total) * 100)));
  const ePct = 100 - pPct;

  pBar.style.width = `${pPct}%`;
  eBar.style.width = `${ePct}%`;

  if (pLabel) pLabel.innerHTML = `🔵 아군 <b>${pPct}%</b>`;
  if (eLabel) eLabel.innerHTML = `<b>${ePct}%</b> 적군 🔴`;
}

function updateBattleHUD() {
  if (!battleState) return;
  const e = Math.floor(battleState.energy);
  const counts = {
    player: { marine: 0, tank: 0, fighter: 0 },
    enemy:  { marine: 0, tank: 0, fighter: 0 }
  };

  for (const u of battleState.units) {
    if (u.team === 'enemy' && !isPointInVision(u.lat, u.lng)) continue;
    if (counts[u.team] && counts[u.team][u.kind] !== undefined) counts[u.team][u.kind]++;
  }

  const pop = counts.player.marine + counts.player.tank + counts.player.fighter;
  const ePop = counts.enemy.marine + counts.enemy.tank + counts.enemy.fighter;
  const myTurrets = battleState.turrets.filter(t => t.team === 'player').length;

  const energyEl = document.getElementById('energyVal');
  if (battleState.landmark.owner === 'player') {
    energyEl.innerHTML = `${e}<span style="color:#38bdf8;font-size:10px;">×2</span>`;
  } else {
    energyEl.textContent = e;
  }

  const pTotalEl = document.getElementById('pTotal');
  const eTotalEl = document.getElementById('eTotal');
  if (pTotalEl) pTotalEl.textContent = pop;
  if (eTotalEl) eTotalEl.textContent = ePop;

  const popDetail = document.getElementById('popValDetail');
  if (popDetail) popDetail.textContent = pop;

  document.getElementById('pMarine').textContent  = counts.player.marine;
  document.getElementById('pTank').textContent    = counts.player.tank;
  document.getElementById('pFighter').textContent = counts.player.fighter;

  document.getElementById('eMarine').textContent  = counts.enemy.marine;
  document.getElementById('eTank').textContent    = counts.enemy.tank;
  document.getElementById('eFighter').textContent = counts.enemy.fighter;

  document.getElementById('btn-marine').classList.toggle('disabled', pop >= 30 || e < UNIT_SPECS.marine.cost);
  document.getElementById('btn-tank').classList.toggle('disabled', pop >= 30 || e < UNIT_SPECS.tank.cost);
  document.getElementById('btn-fighter').classList.toggle('disabled', pop >= 30 || e < UNIT_SPECS.fighter.cost);

  const turretBtn = document.getElementById('turretBtn');
  document.getElementById('turretCost').textContent = `⚡${TURRET_SPEC.cost} (${myTurrets}/${TURRET_SPEC.maxCount})`;
  turretBtn.classList.toggle('disabled', myTurrets >= TURRET_SPEC.maxCount || e < TURRET_SPEC.cost);

  updateAirstrikeButtonUI(e);

  const upg = battleState.upgrades;
  renderUpgradeButton('atk', upg.atk, upg.atkProg, upg.atkMax, e);
  renderUpgradeButton('def', upg.def, upg.defProg, upg.defMax, e);
  updateLossGraph(battleState);
}

function resolveAttackTarget(st, targetId) {
  if (targetId === 'enemyBase') return st.eBase.hp > 0 ? { obj: st.eBase, isBase: true, isTurret: false } : null;
  if (targetId === 'playerBase') return st.pBase.hp > 0 ? { obj: st.pBase, isBase: true, isTurret: false } : null;
  const foundUnit = st.units.find(x => x.id === targetId && x.hp > 0);
  if (foundUnit) return { obj: foundUnit, isBase: false, isTurret: false };
  const foundTurret = st.turrets.find(t => t.id === targetId && t.hp > 0);
  return foundTurret ? { obj: foundTurret, isBase: false, isTurret: true } : null;
}

function battleLoop() {
  if (mode !== 'battle' || !battleState) return;
  const st = battleState;
  st.frame++;

  if (!st.eBase.discovered && isPointInVision(st.eBase.lat, st.eBase.lng)) {
    st.eBase.discovered = true;
    playSfx('select');
  }

  checkPlayerBaseDanger(st);

  if (typeof isPvpGuest === 'function' && isPvpGuest()) {
    if (st.frame % 10 === 0) updateCursor();
    if (typeof applyBattleMapPan === 'function') applyBattleMapPan();
    drawBattle();
    if (st.frame % 3 === 0) drawMinimap();
    battleLoopId = requestAnimationFrame(battleLoop);
    return;
  }

  const isPvpHost = (typeof mpState !== 'undefined' && mpState.active && mpState.role === 'host');

  st.energy = Math.min(999, st.energy + (st.landmark.owner === 'player' ? 0.28 : 0.12));
  st.enemyEnergy = Math.min(999, st.enemyEnergy + (st.landmark.owner === 'enemy' ? 0.28 : 0.12));
  if (st.airstrikeCd > 0) {
    st.airstrikeCd--;
    if (st.frame % 3 === 0) updateAirstrikeButtonUI(Math.floor(st.energy));
  }
  if (st.enemyAirstrikeCd > 0) st.enemyAirstrikeCd--;

  const upg = st.upgrades;
  if (upg.atkMax > 0) {
    upg.atkProg++;
    if (upg.atkProg >= upg.atkMax) completeBaseUpgrade('atk');
    else if (st.frame % 3 === 0) renderUpgradeButton('atk', upg.atk, upg.atkProg, upg.atkMax, Math.floor(st.energy));
  }
  if (upg.defMax > 0) {
    upg.defProg++;
    if (upg.defProg >= upg.defMax) completeBaseUpgrade('def');
    else if (st.frame % 3 === 0) renderUpgradeButton('def', upg.def, upg.defProg, upg.defMax, Math.floor(st.energy));
  }

  const eUpg = st.enemyUpgrades;
  if (eUpg.atkMax > 0) {
    eUpg.atkProg++;
    if (eUpg.atkProg >= eUpg.atkMax) { eUpg.atk++; eUpg.atkProg = 0; eUpg.atkMax = 0; }
  }
  if (eUpg.defMax > 0) {
    eUpg.defProg++;
    if (eUpg.defProg >= eUpg.defMax) {
      eUpg.def++; eUpg.defProg = 0; eUpg.defMax = 0;
      const mult = 1 + eUpg.def * 0.15;
      st.units.forEach(u => {
        if (u.team === 'enemy' && u.hp > 0) {
          const prev = u.maxHp;
          u.maxHp = Math.round(UNIT_SPECS[u.kind].hp * mult);
          u.hp = Math.min(u.maxHp, u.hp + (u.maxHp - prev));
        }
      });
    }
  }

  if (st.frame % 60 === 0) {
    st.units.forEach(u => {
      if (u.hp <= 0 || u.hp >= u.maxHp) return;
      const base = u.team === 'player' ? st.pBase : st.eBase;
      if (getDist(u.lat, u.lng, base.lat, base.lng) <= 0.00055) {
        u.hp = Math.min(u.maxHp, u.hp + Math.max(4, Math.round(u.maxHp * 0.05)));
        if (u.team === 'player') spawnFloatingText(u.lat, u.lng, '+', '#4ade80');
      }
    });
  }

  if (!isPvpHost && st.frame % STANDARD_AI.thinkInterval === 0) runEnemyAI(st);

  // 청사 위치 또는 청사 바로 앞 도로에 주둔한 유닛을 모두 점령 인원으로 인정
  const prevContested = st.landmark.contested;
  let pNear = 0, eNear = 0;
  st.units.forEach(u => {
    const dOffice = getDist(u.lat, u.lng, st.landmark.lat, st.landmark.lng);
    const dRoad = (typeof st.landmark.roadLat === 'number')
      ? getDist(u.lat, u.lng, st.landmark.roadLat, st.landmark.roadLng)
      : Infinity;
    if (dOffice < 0.00062 || dRoad < 0.00048) {
      if (u.team === 'player') pNear++;
      else eNear++;
    }
  });
  st.landmark.contested = (pNear > 0 && eNear > 0);
  st.landmark.empty = (pNear === 0 && eNear === 0);

  const prevOwner = st.landmark.owner;
  if (pNear > 0 && eNear === 0) {
    st.landmark.progress = Math.min(100, st.landmark.progress + 0.95 + Math.min(1.5, (pNear - 1) * 0.4));
    if (st.landmark.progress >= 100) st.landmark.owner = 'player';
  } else if (eNear > 0 && pNear === 0) {
    st.landmark.progress = Math.max(-100, st.landmark.progress - (0.95 + Math.min(1.5, (eNear - 1) * 0.4)));
    if (st.landmark.progress <= -100) st.landmark.owner = 'enemy';
  } else if (pNear === 0 && eNear === 0) {
    st.landmark.owner = 'neutral';
    if (st.landmark.progress > 0) st.landmark.progress = Math.max(0, st.landmark.progress - 1.6);
    else if (st.landmark.progress < 0) st.landmark.progress = Math.min(0, st.landmark.progress + 1.6);
  }

  if (st.landmark.owner !== prevOwner) {
    if (st.landmark.owner === 'player') {
      playSfx('spawn');
      st.effects.push({ lat: st.landmark.lat, lng: st.landmark.lng, color: '#38bdf8', r: 14, maxR: 65, alpha: 1 });
      triggerLandmarkAlert(st, `🚩 ${st.landmark.name} 아군 점령!`, '⚡ 에너지 획득 2배 발동', 'player');
    } else if (st.landmark.owner === 'enemy') {
      st.effects.push({ lat: st.landmark.lat, lng: st.landmark.lng, color: '#ef4444', r: 14, maxR: 65, alpha: 1 });
      triggerLandmarkAlert(st, `🚨 ${st.landmark.name} 적군 점령!`, '적군 자원 2배 · 탈환 필요', 'enemy');
    } else {
      st.effects.push({ lat: st.landmark.lat, lng: st.landmark.lng, color: '#facc15', r: 12, maxR: 52, alpha: 1 });
      triggerLandmarkAlert(st, `🏳️ ${st.landmark.name} 점령 해제`, '중립 상태로 전환됨', 'neutral');
    }
    updateBattleHUD();
  } else if (!prevContested && st.landmark.contested) {
    const now = performance.now();
    if (!st.lastLandmarkContestAlertAt || now - st.lastLandmarkContestAlertAt > 4500) {
      st.lastLandmarkContestAlertAt = now;
      triggerLandmarkAlert(st, `⚔️ ${st.landmark.name} 교전 발생!`, '청사 쟁탈전 진행 중', 'contest');
    }
  }

  const playerAtkMult = 1 + st.upgrades.atk * 0.15;
  const enemyAtkMult = 1 + st.enemyUpgrades.atk * 0.15;

  st.turrets.forEach(t => {
    if (t.cd > 0) t.cd--;
    if (t.fireFlash > 0) t.fireFlash--;

    let bestTarget = null, minD = t.range;
    for (const u of st.units) {
      if (u.team !== t.team && u.hp > 0) {
        const d = getDist(t.lat, t.lng, u.lat, u.lng);
        if (d < minD) { minD = d; bestTarget = u; }
      }
    }
    if (bestTarget) {
      t.angle = Math.atan2(-(bestTarget.lat - t.lat), (bestTarget.lng - t.lng) * 0.82);
      if (t.cd <= 0) {
        bestTarget.hp -= Math.round(t.dmg * (t.team === 'player' ? playerAtkMult : enemyAtkMult));
        t.cd = t.maxCd; t.fireFlash = 18;
        if (isPointInVision(t.lat, t.lng)) playSfx('turret_fire');

        const burstDelays = [0, 4, 8, 12, 17];
        burstDelays.forEach((delay, b) => {
          const isFinisher = (b === burstDelays.length - 1);
          const side = (b % 2 === 0) ? -1 : 1;
          const offLat = (Math.random() - 0.5) * 0.00005;
          const offLng = (Math.random() - 0.5) * 0.00006;
          st.lasers.push({
            lat1: t.lat, lng1: t.lng,
            lat2: bestTarget.lat + offLat,
            lng2: bestTarget.lng + offLng,
            offLat,
            offLng,
            kind: 'turret',
            team: t.team,
            targetId: bestTarget.id,
            targetKind: bestTarget.kind || null,
            side,
            isHeavy: isFinisher,
            color: t.team === 'player' ? '#facc15' : '#fb7185',
            delay,
            life: isFinisher ? 13 : 11,
            maxLife: isFinisher ? 13 : 11
          });
        });
      }
    }
  });

  st.units.forEach(u => {
    if (u.cd > 0) u.cd--;
    if (u.fireFlash > 0) u.fireFlash--;
    u.moving = false;

    let target = null;

    if (u.attackTargetId !== null) {
      const resolved = resolveAttackTarget(st, u.attackTargetId);
      if (!resolved) {
        u.attackTargetId = null; u.lastChaseNodeId = null;
      } else {
        const d = getDist(u.lat, u.lng, resolved.obj.lat, resolved.obj.lng);
        const extraRange = resolved.isBase ? 0.00014 : (resolved.isTurret ? 0.00008 : 0);
        if (d <= u.range + extraRange) {
          target = resolved.obj;
        } else if (st.frame % 25 === 0 || u.path.length === 0) {
          setUnitRoadTarget(u, resolved.obj.lat, resolved.obj.lng);
          if (u.moveOrderDest) {
            u.moveOrderDest.lat = resolved.obj.lat;
            u.moveOrderDest.lng = resolved.obj.lng;
          }
        }
      }
    }

    if (!target) {
      let minDist = u.range;
      const enemyBase = u.team === 'player' ? st.eBase : st.pBase;

      st.units.forEach(other => {
        if (other.team !== u.team && other.hp > 0) {
          const d = getDist(u.lat, u.lng, other.lat, other.lng);
          if (d < minDist) { minDist = d; target = other; }
        }
      });
      st.turrets.forEach(t => {
        if (t.team !== u.team && t.hp > 0) {
          const d = getDist(u.lat, u.lng, t.lat, t.lng);
          if (d < minDist) { minDist = d; target = t; }
        }
      });
      if (!target && getDist(u.lat, u.lng, enemyBase.lat, enemyBase.lng) < u.range + 0.00014) target = enemyBase;
    }

    if (target) {
      u.angle = Math.atan2(-(target.lat - u.lat), (target.lng - u.lng) * 0.82);
      if (u.cd <= 0) {
        const counterMult = target.kind ? getCounterMultiplier(u.kind, target.kind) : 1.0;
        target.hp -= Math.round(u.dmg * counterMult * (u.team === 'player' ? playerAtkMult : enemyAtkMult));
        u.cd = u.maxCd; u.fireFlash = 7;

        const tId = (target.id !== undefined) ? target.id : null;
        const tKind = target.kind || null;

        if (counterMult > 1.0 && Math.random() < 0.35 && isPointInVision(target.lat, target.lng)) {
          spawnFloatingText(target.lat, target.lng, '상성!', '#facc15');
        }
        if (isPointInVision(u.lat, u.lng)) playSfx(`${u.kind}_fire`);

        if (u.kind === 'marine') {
          for (let b = 0; b < 4; b++) {
            const offLat = (Math.random() - 0.5) * 0.00004;
            const offLng = (Math.random() - 0.5) * 0.00005;
            st.lasers.push({
              lat1: u.lat, lng1: u.lng,
              lat2: target.lat + offLat,
              lng2: target.lng + offLng,
              offLat,
              offLng,
              kind: 'marine',
              targetId: tId,
              targetKind: tKind,
              color: u.team === 'player' ? '#fef08a' : '#fca5a5',
              delay: b * 3,
              life: 10,
              maxLife: 10
            });
          }
        } else if (u.kind === 'tank') {
          st.lasers.push({
            lat1: u.lat, lng1: u.lng,
            lat2: target.lat, lng2: target.lng,
            kind: 'tank',
            angle: u.angle,
            targetId: tId,
            targetKind: tKind,
            color: u.team === 'player' ? '#f59e0b' : '#ef4444',
            delay: 0,
            life: 16,
            maxLife: 16
          });
        } else if (u.kind === 'fighter') {
          for (let m = 0; m < 2; m++) {
            const offLat = (Math.random() - 0.5) * 0.00003;
            const offLng = (Math.random() - 0.5) * 0.00003;
            st.lasers.push({
              lat1: u.lat, lng1: u.lng,
              lat2: target.lat + offLat,
              lng2: target.lng + offLng,
              offLat,
              offLng,
              kind: 'fighter',
              targetId: tId,
              targetKind: tKind,
              color: u.team === 'player' ? '#38bdf8' : '#f87171',
              delay: m * 4,
              life: 18,
              maxLife: 18
            });
          }
        } else {
          st.lasers.push({
            lat1: u.lat, lng1: u.lng, lat2: target.lat, lng2: target.lng,
            kind: u.kind, targetId: tId, targetKind: tKind,
            color: u.team === 'player' ? '#38bdf8' : '#f87171',
            delay: 0, life: 8, maxLife: 8
          });
        }
      }
    } else if (u.path.length > 0) {
      const wp = u.path[0];
      const dist = getDist(u.lat, u.lng, wp.lat, wp.lng);

      let blockedAtGoal = false;
      if (u.path.length === 1 && u.attackTargetId === null && dist < 0.00055) {
        for (const other of st.units) {
          if (other.id === u.id || other.hp <= 0 || other.team !== u.team || other.type !== u.type || other.moving) continue;
          const minSep = getPairMinSep(u, other);
          if (getDist(other.lat, other.lng, wp.lat, wp.lng) < minSep * 0.9 &&
              getDist(u.lat, u.lng, other.lat, other.lng) <= minSep * 1.15) {
            blockedAtGoal = true;
            break;
          }
        }
      }

      if (dist <= u.speed * 1.4 || blockedAtGoal) {
        if (!blockedAtGoal) {
          u.lat = wp.lat; u.lng = wp.lng;
          if (wp.id !== undefined) u.nodeId = wp.id;
        }
        u.path.shift();
        if (u.path.length === 0) {
          u.forceMove = false;
          u.moveOrderId = null;
          u.moveOrderDest = null;
        } else {
          u.moving = true;
        }
      } else {
        const dLat = wp.lat - u.lat, dLng = wp.lng - u.lng;
        u.lat += (dLat / dist) * u.speed;
        u.lng += (dLng / dist) * (u.speed / 0.82);
        u.angle = Math.atan2(-dLat, dLng * 0.82);
        u.moving = true;
      }
    } else {
      u.forceMove = false;
      u.moveOrderId = null;
      u.moveOrderDest = null;
    }

    if (u.moving) u.settledFrames = 0;
    else u.settledFrames = Math.min(1000, (u.settledFrames || 0) + 1);
  });

  separateOverlappingUnits(st);

  const prevCount = st.selectedUnitIds.length;
  st.units = st.units.filter(u => {
    if (u.hp <= 0) {
      if (isPointInVision(u.lat, u.lng)) {
        spawnExplosion(u.lat, u.lng, u.kind === 'tank' ? 1.35 : 0.95);
        playSfx(`death_${u.kind}_${u.team}`);
      }
      return false;
    }
    return true;
  });

  st.turrets = st.turrets.filter(t => {
    if (t.hp <= 0) {
      spawnExplosion(t.lat, t.lng, 1.45);
      if (isPointInVision(t.lat, t.lng)) {
        playSfx(`death_turret_${t.team}`);
      }
      return false;
    }
    return true;
  });

  if (prevCount > 0) {
    const aliveIds = new Set(st.units.map(u => u.id));
    st.selectedUnitIds = st.selectedUnitIds.filter(id => aliveIds.has(id));
    if (st.selectedUnitIds.length !== prevCount) {
      if (st.selectedUnitIds.length === 0 && typeof activeRosterGroup !== 'undefined') {
        activeRosterGroup = null;
        if (typeof syncRosterButtonStates === 'function') syncRosterButtonStates();
      }
      updateGuideText(false);
    }
  }

  if (st.eBase.hp <= 0) {
    spawnExplosion(st.eBase.lat, st.eBase.lng, 2.0);
    playSfx('explosion');
    if (isPvpHost) pushHostBattleState(st, 'host');
    finishBattle(true);
    return;
  }
  if (st.pBase.hp <= 0) {
    spawnExplosion(st.pBase.lat, st.pBase.lng, 2.0);
    playSfx('explosion');
    if (isPvpHost) pushHostBattleState(st, 'guest');
    finishBattle(false);
    return;
  }

  if (isPvpHost && st.frame % 6 === 0) pushHostBattleState(st, null);
  if (st.frame % 10 === 0) { updateBattleHUD(); updateCursor(); }
  if (typeof applyBattleMapPan === 'function') applyBattleMapPan();
  drawBattle();
  if (st.frame % 3 === 0) drawMinimap();
  battleLoopId = requestAnimationFrame(battleLoop);
}

// =========================================================
// 진급 연출 풀패키지 (3D 카드 뒤집기 · 황금 후광 · 별 낙인 · 컨페티 · 팡파레 · 로비 배지 여운)
// =========================================================

let promoTimers = [];
let pendingPromotionGlow = false;

function triggerPromoVibrate(pattern) {
  try {
    if (navigator && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch (e) {}
}

function setPromoFaceImage(imgEl, fallbackEl, src, fallbackText) {
  if (!imgEl || !fallbackEl) return;
  fallbackEl.textContent = fallbackText;
  imgEl.classList.add('hidden');
  fallbackEl.classList.remove('hidden');
  imgEl.onload = () => {
    imgEl.classList.remove('hidden');
    fallbackEl.classList.add('hidden');
  };
  imgEl.onerror = () => {
    imgEl.classList.add('hidden');
    fallbackEl.classList.remove('hidden');
  };
  imgEl.src = src;
  if (imgEl.complete && imgEl.naturalWidth > 0) {
    imgEl.classList.remove('hidden');
    fallbackEl.classList.add('hidden');
  }
}

function clearPromotionEffects() {
  promoTimers.forEach(id => clearTimeout(id));
  promoTimers = [];

  const confettiLayer = document.getElementById('promoConfettiLayer');
  if (confettiLayer) confettiLayer.innerHTML = '';

  document.getElementById('promoCardInner')?.classList.remove('flipped');
  document.getElementById('promoHalo')?.classList.remove('active');
  document.getElementById('promoFlash')?.classList.remove('burst');
  document.getElementById('resultBox')?.classList.remove('promo-shake');
}

function spawnPromoConfetti() {
  const layer = document.getElementById('promoConfettiLayer');
  if (!layer) return;
  layer.innerHTML = '';
  const colors = ['#facc15', '#fef08a', '#38bdf8', '#34d399', '#f97316', '#ffffff'];

  for (let i = 0; i < 44; i++) {
    const piece = document.createElement('div');
    piece.className = 'promo-confetti-piece';
    const w = 6 + Math.random() * 6;
    const h = 8 + Math.random() * 8;
    piece.style.width = `${w}px`;
    piece.style.height = `${h}px`;
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.backgroundColor = colors[i % colors.length];
    piece.style.setProperty('--dur', `${2.1 + Math.random() * 1.5}s`);
    piece.style.setProperty('--delay', `${Math.random() * 0.65}s`);
    piece.style.setProperty('--drift', `${(Math.random() - 0.5) * 140}px`);
    layer.appendChild(piece);
  }
}

function playPromotionSequence(prevRank, newRank) {
  clearPromotionEffects();

  document.getElementById('promoRankFlow').textContent = `${prevRank.title} ➔ ${newRank.stars} ${newRank.title}`;
  document.getElementById('promoNewRankBadge').textContent = `${newRank.stars} ${newRank.title}`;

  setPromoFaceImage(
    document.getElementById('promoPrevImg'),
    document.getElementById('promoPrevFallback'),
    `images/rank_${prevRank.tier}.png`,
    prevRank.stars
  );
  setPromoFaceImage(
    document.getElementById('promoPortraitImg'),
    document.getElementById('promoPortraitFallback'),
    `images/rank_${newRank.tier}.png`,
    newRank.stars
  );

  const starWrap = document.getElementById('promoStarsStamp');
  const starCount = Math.max(1, Math.min(4, newRank.tier));
  if (starWrap) {
    starWrap.innerHTML = '';
    for (let i = 0; i < starCount; i++) {
      const span = document.createElement('span');
      span.className = 'promo-star-unit';
      span.textContent = '★';
      starWrap.appendChild(span);
    }
  }

  playSfx('promotion');
  spawnPromoConfetti();
  triggerPromoVibrate([40, 40, 80]);

  promoTimers.push(setTimeout(() => {
    const card = document.getElementById('promoCardInner');
    const halo = document.getElementById('promoHalo');
    const flash = document.getElementById('promoFlash');
    card?.classList.add('flipped');
    halo?.classList.add('active');
    if (flash) {
      flash.classList.remove('burst');
      void flash.offsetWidth;
      flash.classList.add('burst');
    }
    triggerPromoVibrate(55);
  }, 550));

  const stars = starWrap ? starWrap.querySelectorAll('.promo-star-unit') : [];
  stars.forEach((starEl, idx) => {
    promoTimers.push(setTimeout(() => {
      starEl.classList.add('stamped');
      playSfx('star_stamp');
      triggerPromoVibrate(35);

      const box = document.getElementById('resultBox');
      if (box) {
        box.classList.remove('promo-shake');
        void box.offsetWidth;
        box.classList.add('promo-shake');
      }
    }, 1050 + idx * 240));
  });
}

function previewPromotion(fromTier = 0, toTier = 1) {
  const tierCounts = [0, 1, 3, 6, 10];
  const prevRank = (typeof getRankInfo === 'function')
    ? getRankInfo(tierCounts[Math.max(0, Math.min(4, fromTier))])
    : { tier: 0, stars: '🎖️', title: '예비 지휘관' };
  const newRank = (typeof getRankInfo === 'function')
    ? getRankInfo(tierCounts[Math.max(1, Math.min(4, toTier))])
    : { tier: 1, stars: '★', title: '지역 여단장' };

  const modal = document.getElementById('resultModal');
  const resultBox = document.getElementById('resultBox');
  const title = document.getElementById('resultTitle');
  const desc = document.getElementById('resultDesc');
  const promoBanner = document.getElementById('promotionBanner');

  title.textContent = '🎖️ 정복 성공 & 진급!';
  title.style.color = '#facc15';
  desc.innerHTML = `진급 연출 미리보기입니다.<br><span style="color:#facc15;font-weight:bold;">새 계급: ${newRank.stars} ${newRank.title}</span>`;
  promoBanner?.classList.remove('hidden');
  resultBox?.classList.add('is-promoted');
  modal?.classList.remove('hidden');

  pendingPromotionGlow = true;
  playPromotionSequence(prevRank, newRank);
}

function finishBattle(isWin, customDesc = null) {
  if (!battleState || battleState.ended) return;
  stopBgm();
  battleState.ended = true;
  cancelAnimationFrame(battleLoopId);
  if (typeof resetBattlePanState === 'function') resetBattlePanState();
  setMapCursor('cursor-pan');
  document.getElementById('baseDangerVignette')?.classList.remove('active');

  const modal = document.getElementById('resultModal');
  const resultBox = document.getElementById('resultBox');
  const title = document.getElementById('resultTitle');
  const desc = document.getElementById('resultDesc');
  const promoBanner = document.getElementById('promotionBanner');

  const prevCount = regions.filter(r => r.status === 'mine').length;
  const prevRank = (typeof getRankInfo === 'function') ? getRankInfo(prevCount) : { tier: 0, stars: '🎖️', title: '예비 지휘관' };

  let isPromoted = false;
  clearPromotionEffects();

  if (isWin) {
    currentRegion.status = 'mine';
    currentRegion.owner = '나';
    saveConqueredData();
    if (typeof syncTerritoryConquestToServer === 'function') syncTerritoryConquestToServer(currentRegion);
    const bonus = getCommanderBonus();
    const newRank = (typeof getRankInfo === 'function') ? getRankInfo(bonus.count) : prevRank;
    isPromoted = (newRank.tier > prevRank.tier);

    if (isPromoted && promoBanner) {
      title.textContent = '🎖️ 정복 성공 & 진급!';
      title.style.color = '#facc15';
      promoBanner.classList.remove('hidden');
      pendingPromotionGlow = true;
      playPromotionSequence(prevRank, newRank);
    } else {
      playSfx('win');
      title.textContent = '🏆 정복 성공!';
      title.style.color = '#38bdf8';
      if (promoBanner) promoBanner.classList.add('hidden');
    }

    desc.innerHTML = customDesc
      ? `${customDesc}<br><span style="color:#facc15;font-weight:bold;">누적 보너스: 시작 ⚡+${bonus.energy} · 체력 +${bonus.hpPct}%</span>`
      : `<b>${currentRegion.name}</b>의 적 본진을 파괴했습니다!<br>영토가 전국 서버에 저장되었습니다.<br><span style="color:#facc15;font-weight:bold;">누적 보너스: 시작 ⚡+${bonus.energy} · 체력 +${bonus.hpPct}%</span>`;
  } else {
    playSfx('lose');
    title.textContent = '💥 패배했습니다';
    title.style.color = '#f87171';
    if (promoBanner) promoBanner.classList.add('hidden');
    desc.innerHTML = customDesc || `아군 본진이 파괴되었습니다.<br>병력을 재정비해 다시 도전하세요.`;
  }

  if (resultBox) resultBox.classList.toggle('is-promoted', isPromoted);
  modal.classList.remove('hidden');
}

function exitBattle() {
  const isPvp = (typeof mpState !== 'undefined' && mpState.active);
  const descEl = document.getElementById('retreatConfirmDesc');
  if (descEl) {
    descEl.textContent = isPvp
      ? '전투에서 후퇴하면 상대방에게 부전승이 주어집니다. 정말 후퇴할까요?'
      : '전투에서 후퇴하고 전국 지도로 돌아갈까요?';
  }
  document.getElementById('retreatConfirmModal')?.classList.remove('hidden');
}

function cancelExitBattle() {
  playSfx('click');
  document.getElementById('retreatConfirmModal')?.classList.add('hidden');
}

function confirmExitBattle() {
  playSfx('click');
  document.getElementById('retreatConfirmModal')?.classList.add('hidden');
  const isPvp = (typeof mpState !== 'undefined' && mpState.active);
  if (isPvp && battleState && !battleState.ended && typeof forfeitPvpBattle === 'function') forfeitPvpBattle();
  closeResultAndReturn(isPvp);
}

function closeResultAndReturn(delayRoomRemove = false) {
  stopBgm();
  clearPromotionEffects();
  cancelAnimationFrame(battleLoopId);
  if (buildingScanTimer) { clearTimeout(buildingScanTimer); buildingScanTimer = null; }
  if (typeof resetBattlePanState === 'function') resetBattlePanState();
  if (typeof stopMultiplayerBattleSync === 'function') stopMultiplayerBattleSync(delayRoomRemove);

  mode = 'lobby';
  selectedProvince = null;
  battleState = null;
  dragBox = null;
  hoveredUnitId = null;
  minimapDragging = false;
  isPanningMap = false;
  panLastClientPt = null;
  rightDownPt = null;
  rightDragged = false;
  if (typeof touchBoxMode !== 'undefined') touchBoxMode = false;
  if (typeof activeRosterGroup !== 'undefined') activeRosterGroup = null;
  if (typeof syncRosterButtonStates === 'function') syncRosterButtonStates();

  ['retreatConfirmModal', 'resultModal', 'loadingModal', 'battleUI', 'unitCountHud',
   'minimapWrap', 'baseUpgradePanel', 'btnFloatingClear', 'backToNationalBtn'].forEach(id => {
    document.getElementById(id)?.classList.add('hidden');
  });
  document.getElementById('baseDangerVignette')?.classList.remove('active');
  document.getElementById('btnMinimapToggle')?.classList.remove('active');
  const skillBtn = document.getElementById('skillBtn');
  if (skillBtn) {
    skillBtn.classList.remove('armed', 'recharging', 'ready-glow');
    skillBtn.style.removeProperty('--cd-pct');
  }
  document.getElementById('turretBtn')?.classList.remove('armed');

  document.getElementById('lobbyUI')?.classList.remove('hidden');
  const hint = document.getElementById('lobbyHint');
  if (hint) hint.textContent = '📡 광역 지역을 터치해 세부 시·군·구를 선택하세요';
  canvas.style.display = 'none';

  if (typeof userRequestedWindowMode !== 'undefined' && !userRequestedWindowMode && typeof enterFullscreenSilent === 'function') {
    setTimeout(() => enterFullscreenSilent(), 100);
  }

  map.stop();
  map.dragPan.enable();
  setMapCursor('cursor-pan');
  map.setMaxBounds(null);
  map.setMinZoom(4.5);
  map.jumpTo({ center: [127.8, 35.9], zoom: 6.2, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });

  fitKoreaMap(false);
  map.setMaxBounds(KOREA_BOUNDS);

  updateProfileUI();
  renderLobbyRegions();

  if (pendingPromotionGlow) {
    pendingPromotionGlow = false;
    const rankEl = document.getElementById('rankBadge');
    if (rankEl) {
      rankEl.classList.remove('rank-just-promoted');
      void rankEl.offsetWidth;
      rankEl.classList.add('rank-just-promoted');
      playSfx('star_stamp');
      setTimeout(() => rankEl.classList.remove('rank-just-promoted'), 3400);
    }
  }
}

// 초기 실행
setMapCursor('cursor-pan');
updateProfileUI();
renderLobbyRegions();