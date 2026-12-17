// =========================================================
// 도로망 연결 성분 유틸리티, 유닛 생성, 도로/항로 경로 설정, 겹침 분리, 적군 AI
// =========================================================

const STANDARD_AI = {
  thinkInterval: 130,
  waveSize: 4,
  maxTurrets: 2,
  useCounter: true
};

const GROUND_ROAD_MAX_OFFSET = 0.000055; // 지상 유닛이 도로 폭 안에서만 위치하도록 제한
let nextMoveOrderId = 1;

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