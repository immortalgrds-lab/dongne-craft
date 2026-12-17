// =========================================================
// 청사 위치 정밀 고정, 2초 랜드마크 알림, 사령부 대칭 이격 배치, 고층 건물 스캔, 전투 시작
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

// 보정된 청사 좌표(region.lat/lng) 반경 250m 안에서 일치하는 청사 POI가 있으면 미세 스냅, 없으면 청사 좌표 그대로 고정
function findGovernmentOfficeLocation(mapInstance, region, landmarkName) {
  const fallback = { lat: region.lat, lng: region.lng };
  if (!mapInstance || typeof mapInstance.queryRenderedFeatures !== 'function') return fallback;

  const excludeRe = /(역|정류장|주차장|별관|어린이집|보건소|경찰서|소방서|우체국|교육청|세무서|출장소|주민센터|행정복지센터|면사무소|읍사무소|동사무소|의회|법원|검찰청|도청)/;
  const shortCore = landmarkName.replace(/(시청|구청|군청)$/, '');
  let best = null;
  let bestScore = -Infinity;

  try {
    const features = mapInstance.queryRenderedFeatures();
    for (const f of features) {
      const p = f.properties || {};
      const nameStr = String(p['name:ko'] || p.name_ko || p.name || '').trim();
      const cls = String(p.class || p.subclass || p.amenity || p.office || '').toLowerCase();

      const isTownhallClass = (cls === 'townhall');
      const hasExactName = nameStr.length > 0 && nameStr.includes(landmarkName);
      const hasCoreOffice = shortCore.length >= 2 && nameStr.includes(shortCore) && /(시청|구청|군청)/.test(nameStr);

      if (!isTownhallClass && !hasExactName && !hasCoreOffice) continue;
      if (nameStr && excludeRe.test(nameStr)) continue;

      const pt = getGeoFeatureCenter(f.geometry);
      if (!pt) continue;

      const dist = getDist(region.lat, region.lng, pt.lat, pt.lng);
      // 이름 일치 시 반경 ~250m, townhall 클래스만 일치 시 반경 ~100m 이내만 미세 스냅 허용
      const maxAllowDist = (hasExactName || hasCoreOffice) ? 0.0025 : 0.0010;
      if (dist > maxAllowDist) continue;

      let score = 0;
      if (hasExactName) score += 100;
      else if (hasCoreOffice) score += 80;
      else if (isTownhallClass) score += 55;

      if (f.geometry.type === 'Point') score += 10;
      score -= dist * 8000;

      if (score > bestScore) {
        bestScore = score;
        best = pt;
      }
    }
  } catch (e) {}

  return best || fallback;
}

// 랜드마크를 시청·구청·군청 청사 위치에 고정하고 아군·적군 사령부를 최대한 멀리 대칭 배치
function selectFairBattleSites(roadGraph, region, officePos) {
  const MAX_DIST = 0.0072;

  const mainNodes = getLargestRoadComponent(roadGraph);
  const pool = mainNodes.length >= 10 ? mainNodes : roadGraph.nodes;

  const lmLat = officePos ? officePos.lat : region.lat;
  const lmLng = officePos ? officePos.lng : region.lng;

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