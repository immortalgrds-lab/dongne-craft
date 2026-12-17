// =========================================================
// 벡터맵 초기화, 전투/로비 전역 상태, 2.5D 원근 스케일, 히트박스 거리, 시야 판정
// =========================================================

const KOREA_BOUNDS = [
  [123.5, 32.2],
  [132.2, 39.5]
];

const KOREA_FIT_BOUNDS = [
  [125.6, 33.1],
  [129.8, 38.6]
];

const BATTLE_DEFAULT_PITCH = 46;

const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [127.8, 35.9],
  zoom: 6.2,
  minZoom: 4.5,
  maxZoom: 20,
  maxBounds: KOREA_BOUNDS,
  doubleClickZoom: false,
  pitchWithRotate: false,
  dragRotate: false
});

let lobbyMarkers = [];
let filterActive = false;
let mode = 'lobby';
let selectedProvince = null;
let currentRegion = null;
let is3DView = false;

let battleState = null;
let battleLoopId = null;
let nextUnitId = 1;

let dragBox = null;
let justDragged = false;
let hoveredUnitId = null;
let minimapDragging = false;
let isPanningMap = false;
let panLastClientPt = null;
let rightDownPt = null;
let rightDragged = false;

const VISION_RANGE = {
  base:     0.00135,
  landmark: 0.00105,
  turret:   0.00095,
  marine:   0.00085,
  tank:     0.00100,
  fighter:  0.00155
};

function isMobileEnv() {
  return (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
         ('ontouchstart' in window) ||
         Math.min(window.innerWidth, window.innerHeight) <= 768;
}

function project(lat, lng) {
  return map.project([lng, lat]);
}

function getZoomScale() {
  const baseScale = isMobileEnv() ? 3.85 : 1.75;
  return Math.pow(2, map.getZoom() - 17) * baseScale;
}

function get3DParams() {
  const pitchRad = (map.getPitch() * Math.PI) / 180;
  return {
    tilt: Math.sin(pitchRad),
    squashY: Math.cos(pitchRad)
  };
}

// 2.5D 원근감 스케일 (화면 위쪽=원거리 살짝 축소, 아래쪽=근거리 살짝 확대)
function getPerspectiveScale(screenY) {
  const { tilt } = get3DParams();
  if (tilt <= 0.02) return 1.0;
  const h = Math.max(1, (typeof canvas !== 'undefined' && canvas && canvas.height) ? canvas.height : window.innerHeight);
  const ny = Math.max(0, Math.min(1, screenY / h));
  return Math.max(0.76, Math.min(1.28, 1 + (ny - 0.5) * 0.48 * tilt));
}

function getUnitVisualOffsetY(u, scale, tilt) {
  const kindScale = (u.kind === 'fighter') ? 1.8 : (u.kind === 'tank' ? 1.5 : 1.0);
  const us = scale * 0.5 * kindScale;
  if (u.kind === 'fighter') return -46 * tilt * us;
  if (u.kind === 'tank') return -9 * tilt * us;
  if (u.kind === 'marine' && tilt > 0.25) return -12 * us;
  return 0;
}

function getUnitHitDist(u, clickX, clickY) {
  const pt = project(u.lat, u.lng);
  const s = getZoomScale() * getPerspectiveScale(pt.y);
  const { tilt } = get3DParams();
  const offY = getUnitVisualOffsetY(u, s, tilt);
  const dGround = Math.hypot(pt.x - clickX, pt.y - clickY);
  const dVisual = Math.hypot(pt.x - clickX, (pt.y + offY) - clickY);
  return Math.min(dGround, dVisual);
}

// 사령부 50% 축소 크기에 맞춘 입체 클릭 거리 판정
function getBaseHitDist(b, clickX, clickY) {
  const pt = project(b.lat, b.lng);
  const s = getZoomScale() * getPerspectiveScale(pt.y);
  const { tilt } = get3DParams();
  const offY = -10 * tilt * s;
  const dGround = Math.hypot(pt.x - clickX, pt.y - clickY);
  const dVisual = Math.hypot(pt.x - clickX, (pt.y + offY) - clickY);
  return Math.min(dGround, dVisual);
}

function isPointInVision(lat, lng) {
  if (!battleState) return true;
  const st = battleState;
  if (getDist(lat, lng, st.pBase.lat, st.pBase.lng) <= VISION_RANGE.base) return true;
  if (st.landmark.owner === 'player' && getDist(lat, lng, st.landmark.lat, st.landmark.lng) <= VISION_RANGE.landmark) return true;

  if (st.turrets) {
    for (const t of st.turrets) {
      if (t.team === 'player' && getDist(lat, lng, t.lat, t.lng) <= VISION_RANGE.turret) return true;
    }
  }

  for (const u of st.units) {
    if (u.team !== 'player') continue;
    const r = VISION_RANGE[u.kind] || 0.00085;
    if (getDist(lat, lng, u.lat, u.lng) <= r) return true;
  }
  return false;
}

function toggle3DView() {
  playSfx('click');
  is3DView = !is3DView;
  const btn = document.getElementById('btn3D');
  if (btn) {
    btn.classList.toggle('active', is3DView);
    btn.textContent = is3DView ? '3D' : '2D';
  }
  map.easeTo({ pitch: is3DView ? BATTLE_DEFAULT_PITCH : 0, duration: 450 });
}

function centerBattle() {
  if (currentRegion) {
    const targetLng = battleState ? battleState.landmark.lng : currentRegion.lng;
    const targetLat = battleState ? battleState.landmark.lat : currentRegion.lat;
    map.flyTo({
      center: [targetLng, targetLat],
      zoom: 15.2,
      pitch: is3DView ? BATTLE_DEFAULT_PITCH : 0,
      duration: 400
    });
  }
}