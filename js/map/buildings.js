// =========================================================
// 3D 초고층 건물 추출·병합 + 전투기 고층 건물 회피 최단 항로 생성
// =========================================================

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