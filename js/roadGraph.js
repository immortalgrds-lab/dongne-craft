// =========================================================
// 벡터맵 실제 도로 추출 + 3D 초고층 건물 정밀 병합 + 선분 스냅 + A* 탐색
// =========================================================

function getSegmentIntersection(s1, s2) {
  const dx1 = s1.b.lng - s1.a.lng, dy1 = s1.b.lat - s1.a.lat;
  const dx2 = s2.b.lng - s2.a.lng, dy2 = s2.b.lat - s2.a.lat;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-12) return null;

  const dx3 = s2.a.lng - s1.a.lng, dy3 = s2.a.lat - s1.a.lat;
  const t = (dx3 * dy2 - dy3 * dx2) / denom;
  const u = (dx3 * dy1 - dy3 * dx1) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return { t, u };
  return null;
}

function projectPointToSegment(p, s) {
  const vx = s.b.lat - s.a.lat;
  const vy = (s.b.lng - s.a.lng) * 0.82;
  const wx = p.lat - s.a.lat;
  const wy = (p.lng - s.a.lng) * 0.82;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-14) return null;

  const t = (vx * wx + vy * wy) / lenSq;
  if (t <= 0.02 || t >= 0.98) return null;

  const projLat = s.a.lat + t * (s.b.lat - s.a.lat);
  const projLng = s.a.lng + t * (s.b.lng - s.a.lng);
  const dist = getDist(p.lat, p.lng, projLat, projLng);
  return { t, dist };
}

function extractRoadGraphFromVectorMap(mapInstance) {
  const features = mapInstance.queryRenderedFeatures();
  const segSet = new Set();
  const rawSegs = [];

  for (const f of features) {
    const sl = f.sourceLayer || '';
    const lid = (f.layer && f.layer.id) ? f.layer.id : '';
    const props = f.properties || {};

    if (props.class === 'rail' || props.class === 'transit' || props.class === 'ferry') continue;
    const isRoad = (sl === 'transportation') || lid.includes('road') || lid.includes('highway') || lid.includes('street');
    if (!isRoad || !f.geometry) continue;

    const lines = f.geometry.type === 'LineString'
      ? [f.geometry.coordinates]
      : (f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : []);

    for (const line of lines) {
      for (let i = 0; i < line.length - 1; i++) {
        const a = { lng: line[i][0], lat: line[i][1] };
        const b = { lng: line[i + 1][0], lat: line[i + 1][1] };
        if (getDist(a.lat, a.lng, b.lat, b.lng) < 0.000015) continue;

        const ka = `${Math.round(a.lat * 50000)},${Math.round(a.lng * 50000)}`;
        const kb = `${Math.round(b.lat * 50000)},${Math.round(b.lng * 50000)}`;
        if (ka === kb) continue;
        const segKey = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        if (segSet.has(segKey)) continue;
        segSet.add(segKey);

        rawSegs.push({
          a, b,
          minLat: Math.min(a.lat, b.lat), maxLat: Math.max(a.lat, b.lat),
          minLng: Math.min(a.lng, b.lng), maxLng: Math.max(a.lng, b.lng),
          splits: [0, 1]
        });
      }
    }
  }

  const SNAP_DIST = 0.00009;
  const segCount = rawSegs.length;

  for (let i = 0; i < segCount; i++) {
    const s1 = rawSegs[i];
    for (let j = i + 1; j < segCount; j++) {
      const s2 = rawSegs[j];
      if (s1.maxLat + SNAP_DIST < s2.minLat || s2.maxLat + SNAP_DIST < s1.minLat ||
          s1.maxLng + SNAP_DIST * 1.3 < s2.minLng || s2.maxLng + SNAP_DIST * 1.3 < s1.minLng) {
        continue;
      }

      const cross = getSegmentIntersection(s1, s2);
      if (cross) {
        if (cross.t > 0.02 && cross.t < 0.98) s1.splits.push(cross.t);
        if (cross.u > 0.02 && cross.u < 0.98) s2.splits.push(cross.u);
      }

      const p1a = projectPointToSegment(s1.a, s2);
      if (p1a && p1a.dist < SNAP_DIST) s2.splits.push(p1a.t);
      const p1b = projectPointToSegment(s1.b, s2);
      if (p1b && p1b.dist < SNAP_DIST) s2.splits.push(p1b.t);

      const p2a = projectPointToSegment(s2.a, s1);
      if (p2a && p2a.dist < SNAP_DIST) s1.splits.push(p2a.t);
      const p2b = projectPointToSegment(s2.b, s1);
      if (p2b && p2b.dist < SNAP_DIST) s1.splits.push(p2b.t);
    }
  }

  const nodeMap = new Map();
  const nodes = [];
  const adj = [];

  function getOrCreateNode(lat, lng) {
    const key = `${Math.round(lat * 16000)},${Math.round(lng * 16000)}`;
    if (nodeMap.has(key)) return nodeMap.get(key);
    const id = nodes.length;
    nodes.push({ id, lat, lng });
    adj.push([]);
    nodeMap.set(key, id);
    return id;
  }

  for (const s of rawSegs) {
    s.splits.sort((x, y) => x - y);
    for (let k = 0; k < s.splits.length - 1; k++) {
      const t0 = s.splits[k];
      const t1 = s.splits[k + 1];
      if (t1 - t0 < 0.01) continue;

      const lat0 = s.a.lat + t0 * (s.b.lat - s.a.lat);
      const lng0 = s.a.lng + t0 * (s.b.lng - s.a.lng);
      const lat1 = s.a.lat + t1 * (s.b.lat - s.a.lat);
      const lng1 = s.a.lng + t1 * (s.b.lng - s.a.lng);

      const u = getOrCreateNode(lat0, lng0);
      const v = getOrCreateNode(lat1, lng1);
      if (u === v) continue;

      const dist = getDist(nodes[u].lat, nodes[u].lng, nodes[v].lat, nodes[v].lng);
      if (!adj[u].some(e => e.to === v)) adj[u].push({ to: v, dist });
      if (!adj[v].some(e => e.to === u)) adj[v].push({ to: u, dist });
    }
  }

  const visited = new Uint8Array(nodes.length);
  let bestComp = [];

  for (let i = 0; i < nodes.length; i++) {
    if (visited[i]) continue;
    const comp = [];
    const queue = [i];
    visited[i] = 1;
    while (queue.length > 0) {
      const cur = queue.shift();
      comp.push(cur);
      for (const edge of adj[cur]) {
        if (!visited[edge.to]) {
          visited[edge.to] = 1;
          queue.push(edge.to);
        }
      }
    }
    if (comp.length > bestComp.length) bestComp = comp;
  }

  const oldToNew = new Map();
  const mainNodes = [];
  const mainAdj = [];
  const mainEdges = [];

  bestComp.forEach((oldId, newId) => {
    oldToNew.set(oldId, newId);
    mainNodes.push({ id: newId, lat: nodes[oldId].lat, lng: nodes[oldId].lng });
    mainAdj.push([]);
  });

  bestComp.forEach((oldId) => {
    const u = oldToNew.get(oldId);
    for (const edge of adj[oldId]) {
      const v = oldToNew.get(edge.to);
      if (v !== undefined) {
        mainAdj[u].push({ to: v, dist: edge.dist });
        if (u < v) mainEdges.push({ u, v });
      }
    }
  });

  return { nodes: mainNodes, adj: mainAdj, edges: mainEdges };
}

// 3D 압출(fill-extrusion) 포함 모든 초고층 건물 추출 + 맞닿은 조각 병합
function extractTallBuildingsFromVectorMap(mapInstance, minHeight = 45) {
  const features = mapInstance.queryRenderedFeatures();
  const rawBoxes = [];

  for (const f of features) {
    const sl = f.sourceLayer || '';
    const lid = (f.layer && f.layer.id) ? f.layer.id : '';
    const ltype = (f.layer && f.layer.type) ? f.layer.type : '';
    const props = f.properties || {};

    const isBuilding = (ltype === 'fill-extrusion') || (sl === 'building') || lid.includes('building');
    if (!isBuilding || !f.geometry) continue;

    const rawH = props.render_height ?? props.height ?? props['building:height'] ?? 0;
    const levels = Number(props['building:levels'] || props.levels || 0);
    const h = Math.max(parseFloat(rawH) || 0, levels * 3.5);
    if (h < minHeight) continue;

    const rings = f.geometry.type === 'Polygon'
      ? [f.geometry.coordinates[0]]
      : (f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates.map(p => p[0]) : []);

    for (const ring of rings) {
      if (!ring || ring.length < 3) continue;
      let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
      for (const pt of ring) {
        const lng = pt[0], lat = pt[1];
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }
      rawBoxes.push({ minLat, maxLat, minLng, maxLng, height: h });
    }
  }

  return mergeBuildingBoxes(rawBoxes);
}

// 맞닿거나 겹치는 고층 건물 조각 병합
function mergeBuildingBoxes(rawBoxes) {
  const GAP = 0.000018;
  let merged = rawBoxes.map(b => ({ ...b }));
  let changed = true;

  while (changed) {
    changed = false;
    const next = [];
    const used = new Uint8Array(merged.length);

    for (let i = 0; i < merged.length; i++) {
      if (used[i]) continue;
      let cur = { ...merged[i] };
      used[i] = 1;

      for (let j = i + 1; j < merged.length; j++) {
        if (used[j]) continue;
        const o = merged[j];
        const overlaps = !(
          cur.maxLng + GAP < o.minLng || o.maxLng + GAP < cur.minLng ||
          cur.maxLat + GAP < o.minLat || o.maxLat + GAP < cur.minLat
        );
        if (overlaps) {
          cur.minLat = Math.min(cur.minLat, o.minLat);
          cur.maxLat = Math.max(cur.maxLat, o.maxLat);
          cur.minLng = Math.min(cur.minLng, o.minLng);
          cur.maxLng = Math.max(cur.maxLng, o.maxLng);
          cur.height = Math.max(cur.height, o.height);
          used[j] = 1;
          changed = true;
        }
      }
      cur.lat = (cur.minLat + cur.maxLat) / 2;
      cur.lng = (cur.minLng + cur.maxLng) / 2;
      next.push(cur);
    }
    merged = next;
  }

  return merged;
}

// 좌표가 고층 건물 내부에 있으면 가장 가까운 건물 외벽 바깥으로 보정
function snapPointOutsideBuildings(lat, lng, tallBuildings) {
  const PAD_LAT = 0.000030;
  const PAD_LNG = 0.000036;
  let curLat = lat;
  let curLng = lng;

  for (const bld of tallBuildings) {
    if (curLng >= bld.minLng - PAD_LNG && curLng <= bld.maxLng + PAD_LNG &&
        curLat >= bld.minLat - PAD_LAT && curLat <= bld.maxLat + PAD_LAT) {
      const dN = (bld.maxLat + PAD_LAT) - curLat;
      const dS = curLat - (bld.minLat - PAD_LAT);
      const dE = ((bld.maxLng + PAD_LNG) - curLng) * 0.82;
      const dW = (curLng - (bld.minLng - PAD_LNG)) * 0.82;
      const minD = Math.min(dN, dS, dE, dW);

      if (minD === dN) curLat = bld.maxLat + PAD_LAT + 0.000012;
      else if (minD === dS) curLat = bld.minLat - PAD_LAT - 0.000012;
      else if (minD === dE) curLng = bld.maxLng + PAD_LNG + 0.000015;
      else curLng = bld.minLng - PAD_LNG - 0.000015;
    }
  }
  return { lat: curLat, lng: curLng };
}

function segmentIntersectsBox(a, b, box, padLat = 0.000018, padLng = 0.000022) {
  const minX = box.minLng - padLng, maxX = box.maxLng + padLng;
  const minY = box.minLat - padLat, maxY = box.maxLat + padLat;

  let tMin = 0, tMax = 1;
  const dx = b.lng - a.lng;
  const dy = b.lat - a.lat;

  if (Math.abs(dx) < 1e-12) {
    if (a.lng < minX || a.lng > maxX) return null;
  } else {
    let t1 = (minX - a.lng) / dx;
    let t2 = (maxX - a.lng) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-12) {
    if (a.lat < minY || a.lat > maxY) return null;
  } else {
    let t1 = (minY - a.lat) / dy;
    let t2 = (maxY - a.lat) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (tMax <= 0.005 || tMin >= 0.995) return null;
  return tMin;
}

function isPointInsideAnyBuilding(lat, lng, tallBuildings, ignoreBld) {
  const padLat = 0.000018, padLng = 0.000022;
  for (const bld of tallBuildings) {
    if (bld === ignoreBld) continue;
    if (lng >= bld.minLng - padLng && lng <= bld.maxLng + padLng &&
        lat >= bld.minLat - padLat && lat <= bld.maxLat + padLat) {
      return true;
    }
  }
  return false;
}

// 고층 건물 정밀 모서리 최단 우회 항로 생성 (건물 내부 출발 시 탈출 지점 포함)
function buildAirPathAvoidingBuildings(startLat, startLng, destLat, destLng, tallBuildings) {
  if (!tallBuildings || tallBuildings.length === 0) {
    return [{ lat: destLat, lng: destLng }];
  }

  const safeStart = snapPointOutsideBuildings(startLat, startLng, tallBuildings);
  const safeDest  = snapPointOutsideBuildings(destLat, destLng, tallBuildings);
  const startWasInside = getDist(startLat, startLng, safeStart.lat, safeStart.lng) > 0.00001;

  let waypoints = [safeStart, safeDest];
  const PAD_LAT = 0.000050;
  const PAD_LNG = 0.000060;

  for (let pass = 0; pass < 6; pass++) {
    let inserted = false;
    const nextWaypoints = [waypoints[0]];

    for (let i = 0; i < waypoints.length - 1; i++) {
      const a = waypoints[i];
      const b = waypoints[i + 1];

      let blocking = null;
      let closestT = Infinity;

      for (const bld of tallBuildings) {
        const hitT = segmentIntersectsBox(a, b, bld);
        if (hitT !== null && hitT < closestT) {
          closestT = hitT;
          blocking = bld;
        }
      }

      if (blocking) {
        const corners = [
          { lat: blocking.maxLat + PAD_LAT, lng: blocking.minLng - PAD_LNG },
          { lat: blocking.maxLat + PAD_LAT, lng: blocking.maxLng + PAD_LNG },
          { lat: blocking.minLat - PAD_LAT, lng: blocking.minLng - PAD_LNG },
          { lat: blocking.minLat - PAD_LAT, lng: blocking.maxLng + PAD_LNG }
        ];

        let bestCorner = corners[0];
        let bestCost = Infinity;

        for (const c of corners) {
          let penalty = isPointInsideAnyBuilding(c.lat, c.lng, tallBuildings, blocking) ? 0.005 : 0;
          // 모서리 경유 시에도 여전히 해당 건물을 관통하면 페널티 추가
          if (segmentIntersectsBox(a, c, blocking) !== null) penalty += 0.002;
          if (segmentIntersectsBox(c, b, blocking) !== null) penalty += 0.002;

          const cost = getDist(a.lat, a.lng, c.lat, c.lng) + getDist(c.lat, c.lng, b.lat, b.lng) + penalty;
          if (cost < bestCost) {
            bestCost = cost;
            bestCorner = c;
          }
        }

        nextWaypoints.push(bestCorner);
        inserted = true;
      }

      nextWaypoints.push(b);
    }

    waypoints = nextWaypoints;
    if (!inserted || waypoints.length > 16) break;
  }

  return startWasInside ? waypoints : waypoints.slice(1);
}

function findNearestRoadNode(graph, lat, lng) {
  let best = graph.nodes[0];
  let minD = Infinity;
  for (const n of graph.nodes) {
    const d = getDist(lat, lng, n.lat, n.lng);
    if (d < minD) { minD = d; best = n; }
  }
  return best;
}

function findNearestPointOnRoad(graph, lat, lng) {
  let best = null;
  let minD = Infinity;

  for (const edge of graph.edges) {
    const a = graph.nodes[edge.u];
    const b = graph.nodes[edge.v];

    const vx = b.lat - a.lat;
    const vy = (b.lng - a.lng) * 0.82;
    const wx = lat - a.lat;
    const wy = (lng - a.lng) * 0.82;
    const lenSq = vx * vx + vy * vy;

    let t = lenSq > 1e-14 ? (vx * wx + vy * wy) / lenSq : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;

    const projLat = a.lat + t * (b.lat - a.lat);
    const projLng = a.lng + t * (b.lng - a.lng);
    const d = getDist(lat, lng, projLat, projLng);

    if (d < minD) {
      minD = d;
      best = {
        lat: projLat,
        lng: projLng,
        u: edge.u,
        v: edge.v,
        nearestNodeId: t < 0.5 ? edge.u : edge.v
      };
    }
  }

  if (!best) {
    const n = findNearestRoadNode(graph, lat, lng);
    return { lat: n.lat, lng: n.lng, u: n.id, v: n.id, nearestNodeId: n.id };
  }
  return best;
}

function findRoadPath(graph, startId, endId) {
  if (startId === endId) return [graph.nodes[endId]];
  const nCount = graph.nodes.length;
  const gScore = new Float64Array(nCount).fill(Infinity);
  const fScore = new Float64Array(nCount).fill(Infinity);
  const cameFrom = new Int32Array(nCount).fill(-1);
  const closed = new Uint8Array(nCount);
  const openList = [startId];

  const endNode = graph.nodes[endId];
  gScore[startId] = 0;
  fScore[startId] = getDist(graph.nodes[startId].lat, graph.nodes[startId].lng, endNode.lat, endNode.lng);

  while (openList.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < openList.length; i++) {
      if (fScore[openList[i]] < fScore[openList[bestIdx]]) bestIdx = i;
    }
    const curr = openList[bestIdx];
    openList.splice(bestIdx, 1);

    if (curr === endId) {
      const path = [];
      let cur = curr;
      while (cur !== -1 && cur !== startId) {
        path.push(graph.nodes[cur]);
        cur = cameFrom[cur];
      }
      path.reverse();
      return path;
    }

    closed[curr] = 1;
    for (const edge of graph.adj[curr]) {
      const next = edge.to;
      if (closed[next]) continue;
      const tentativeG = gScore[curr] + edge.dist;
      if (tentativeG < gScore[next]) {
        cameFrom[next] = curr;
        gScore[next] = tentativeG;
        fScore[next] = tentativeG + getDist(graph.nodes[next].lat, graph.nodes[next].lng, endNode.lat, endNode.lng);
        if (!openList.includes(next)) openList.push(next);
      }
    }
  }
  return [];
}

function buildExactRoadPath(graph, startLat, startLng, destLat, destLng) {
  const sSnap = findNearestPointOnRoad(graph, startLat, startLng);
  const eSnap = findNearestPointOnRoad(graph, destLat, destLng);

  if ((sSnap.u === eSnap.u && sSnap.v === eSnap.v) || (sSnap.u === eSnap.v && sSnap.v === eSnap.u)) {
    return [{ lat: eSnap.lat, lng: eSnap.lng }];
  }

  const sCandidates = sSnap.u === sSnap.v ? [sSnap.u] : [sSnap.u, sSnap.v];
  const eCandidates = eSnap.u === eSnap.v ? [eSnap.u] : [eSnap.u, eSnap.v];

  let bestPath = null;
  let bestTotalDist = Infinity;

  for (const sId of sCandidates) {
    const sNode = graph.nodes[sId];
    const dStart = getDist(startLat, startLng, sNode.lat, sNode.lng);
    for (const eId of eCandidates) {
      const eNode = graph.nodes[eId];
      const dEnd = getDist(eNode.lat, eNode.lng, eSnap.lat, eSnap.lng);
      const midPath = sId === eId ? [] : findRoadPath(graph, sId, eId);

      let midDist = 0;
      let prev = sNode;
      for (const n of midPath) {
        midDist += getDist(prev.lat, prev.lng, n.lat, n.lng);
        prev = n;
      }

      const total = dStart + midDist + dEnd;
      if (total < bestTotalDist) {
        bestTotalDist = total;
        bestPath = [sNode, ...midPath, { lat: eSnap.lat, lng: eSnap.lng }];
      }
    }
  }

  return bestPath || [{ lat: eSnap.lat, lng: eSnap.lng }];
}