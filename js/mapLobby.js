// =========================================================
// 벡터맵 초기화, 가로 와이드 한국 전체 자동 맞춤, 광역->세부 지역 2단계 로비 UI + 사령관 브리핑
// =========================================================

const KOREA_BOUNDS = [
  [123.5, 32.2],
  [132.2, 39.5]
];

const KOREA_FIT_BOUNDS = [
  [125.6, 33.1],
  [129.8, 38.6]
];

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

function getUnitVisualOffsetY(u, scale, tilt) {
  if (u.kind === 'fighter') return -46 * tilt * scale;
  if (u.kind === 'tank') return -7 * tilt * scale;
  if (u.kind === 'marine' && tilt > 0.25) return -12 * scale;
  return 0;
}

function getUnitHitDist(u, clickX, clickY) {
  const pt = project(u.lat, u.lng);
  const s = getZoomScale();
  const { tilt } = get3DParams();
  const offY = getUnitVisualOffsetY(u, s, tilt);
  const dGround = Math.hypot(pt.x - clickX, pt.y - clickY);
  const dVisual = Math.hypot(pt.x - clickX, (pt.y + offY) - clickY);
  return Math.min(dGround, dVisual);
}

function getBaseHitDist(b, clickX, clickY) {
  const pt = project(b.lat, b.lng);
  const s = getZoomScale();
  const { tilt } = get3DParams();
  const offY = -18 * tilt * s;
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

function fitKoreaMap(animate = true) {
  map.fitBounds(KOREA_FIT_BOUNDS, {
    padding: { top: 72, bottom: 48, left: 40, right: 40 },
    duration: animate ? 500 : 0
  });
}

map.on('load', () => {
  if (mode === 'lobby' && !selectedProvince) {
    fitKoreaMap(false);
  }
});

function selectProvince(prov) {
  playSfx('select');
  selectedProvince = prov;
  closeSheet(false);

  const backBtn = document.getElementById('backToNationalBtn');
  if (backBtn) backBtn.classList.remove('hidden');

  const hint = document.getElementById('lobbyHint');
  if (hint) hint.textContent = `📡 ${prov.name}의 세부 지역을 터치해 입장하세요`;

  map.fitBounds(prov.bounds, {
    padding: { top: 76, bottom: 54, left: 50, right: 50 },
    duration: 550
  });
  renderLobbyRegions();
}

function backToNationalMap() {
  playSfx('click');
  selectedProvince = null;
  closeSheet(false);

  const backBtn = document.getElementById('backToNationalBtn');
  if (backBtn) backBtn.classList.add('hidden');

  const hint = document.getElementById('lobbyHint');
  if (hint) hint.textContent = '📡 광역 지역을 터치해 세부 시·군·구를 선택하세요';

  fitKoreaMap(true);
  renderLobbyRegions();
}

function toggle3DView() {
  playSfx('click');
  is3DView = !is3DView;
  document.getElementById('btn3D').classList.toggle('active', is3DView);
  map.easeTo({ pitch: is3DView ? 45 : 0, duration: 450 });
}

function centerBattle() {
  if (currentRegion) {
    const targetLng = battleState ? battleState.landmark.lng : currentRegion.lng;
    const targetLat = battleState ? battleState.landmark.lat : currentRegion.lat;
    map.flyTo({ center: [targetLng, targetLat], zoom: 15.6, pitch: is3DView ? 45 : 0, duration: 400 });
  }
}

function getRankInfo(count) {
  if (count >= 10) return { tier: 4, stars: '★★★★', title: '지상전 사령관', nextNeed: null, nextTitle: null };
  if (count >= 6)  return { tier: 3, stars: '★★★',  title: '군단장',       nextNeed: 10 - count, nextTitle: '★★★★ 지상전 사령관' };
  if (count >= 3)  return { tier: 2, stars: '★★',   title: '사단장',       nextNeed: 6 - count,  nextTitle: '★★★ 군단장' };
  if (count >= 1)  return { tier: 1, stars: '★',    title: '지역 여단장',   nextNeed: 3 - count,  nextTitle: '★★ 사단장' };
  return { tier: 0, stars: '🎖️', title: '예비 지휘관', nextNeed: 1, nextTitle: '★ 지역 여단장' };
}

function updateProfileUI() {
  const bonus = getCommanderBonus();
  const myCount = bonus.count;
  const rank = getRankInfo(myCount);
  const rankEl = document.getElementById('rankBadge');
  const battleRankEl = document.getElementById('battleRankBadge');
  const progEl = document.getElementById('progressInfo');

  if (rankEl) {
    rankEl.className = `rank-badge rank-tier-${rank.tier}`;
    rankEl.innerHTML = `<span class="rank-stars">${rank.stars}</span><span>${rank.title}</span>`;
  }

  if (battleRankEl) {
    battleRankEl.className = `rank-badge battle-rank-badge rank-tier-${rank.tier}`;
    battleRankEl.innerHTML = `<span class="rank-stars">${rank.stars}</span><span>${rank.title}</span>`;
  }

  if (progEl) {
    if (myCount > 0) {
      progEl.innerHTML = `내 영토 <b>${myCount}곳</b> <span style="color:#38bdf8;font-size:12px;">(⚡+${bonus.energy} · ❤️+${bonus.hpPct}%)</span>`;
    } else {
      progEl.innerHTML = `내 영토 <b>0곳</b>`;
    }
  }
}

// 사령관 전술 브리핑 모달 열기 (isIntro: 게임 최초 진입 여부)
function openCommanderBriefing(isIntro = false) {
  const modal = document.getElementById('commanderBriefingModal');
  if (!modal) return;

  const bonus = getCommanderBonus();
  const myRegions = regions.filter(r => r.status === 'mine');
  const rank = getRankInfo(myRegions.length);

  const commanderName = (typeof myNickname !== 'undefined' && myNickname)
    ? myNickname
    : '지휘관';

  const wrap = document.getElementById('briefingPortraitWrap');
  const img = document.getElementById('briefingPortraitImg');
  const fallback = document.getElementById('briefingPortraitFallback');

  if (wrap) wrap.className = `briefing-portrait-wrap tier-${rank.tier}`;
  document.getElementById('briefingFallbackStars').textContent = rank.stars;
  document.getElementById('briefingFallbackTitle').textContent = rank.title;
  document.getElementById('briefingRankRibbon').textContent = `${rank.stars} ${rank.title}`;
  document.getElementById('briefingCommanderName').textContent = `${commanderName} 님, 출격 대기 중`;
  document.getElementById('briefingBonusLine').textContent = `누적 보너스: 시작 ⚡+${bonus.energy} · 유닛 체력 +${bonus.hpPct}%`;

  const nextEl = document.getElementById('briefingNextRank');
  if (rank.nextNeed) {
    nextEl.textContent = `다음 진급 [${rank.nextTitle}]까지 영토 ${rank.nextNeed}곳 남음`;
  } else {
    nextEl.textContent = `👑 최고 계급 [★★★★ 지상전 사령관] 달성!`;
  }

  document.getElementById('briefingTerrCount').textContent = myRegions.length;
  const terrList = document.getElementById('briefingTerrList');
  if (myRegions.length > 0) {
    terrList.innerHTML = myRegions.map(r => `<span class="territory-chip">${r.shortName}</span>`).join('');
  } else {
    terrList.innerHTML = `<div class="territory-empty">아직 점령한 영토가 없습니다. 첫 지역을 정복해 <b>★ 지역 여단장</b>으로 진급하세요!</div>`;
  }

  // 계급별 캐릭터 이미지(images/rank_0.png ~ rank_4.png) 자동 로드, 없으면 기본 휘장 표시
  if (img && fallback) {
    img.classList.add('hidden');
    fallback.classList.remove('hidden');
    img.onload = () => {
      img.classList.remove('hidden');
      fallback.classList.add('hidden');
    };
    img.onerror = () => {
      img.classList.add('hidden');
      fallback.classList.remove('hidden');
    };
    img.src = `images/rank_${rank.tier}.png`;
  }

  const closeX = document.getElementById('briefingCloseX');
  const actionBtn = document.getElementById('briefingActionBtn');
  if (closeX) closeX.classList.toggle('hidden', isIntro);
  if (actionBtn) {
    actionBtn.textContent = isIntro ? '⚔️ 작전 개시 (전체화면)' : '✔️ 확인';
    actionBtn.onclick = () => closeCommanderBriefing(isIntro);
  }

  if (!isIntro) playSfx('click');
  modal.classList.remove('hidden');
}

function closeCommanderBriefing(enterFull = false) {
  const modal = document.getElementById('commanderBriefingModal');
  if (modal) modal.classList.add('hidden');
  playSfx('select');
  if (enterFull && typeof enterFullscreenSilent === 'function') {
    enterFullscreenSilent();
  }
}

function renderLobbyRegions() {
  lobbyMarkers.forEach(m => m.remove());
  lobbyMarkers = [];
  if (mode !== 'lobby') return;

  if (!selectedProvince) {
    provinces.forEach(prov => {
      const availCount = prov.subRegions.filter(r => !filterActive || r.status !== 'offline').length;
      if (availCount === 0) return;

      const alertCount = (typeof hasActiveChallengeOnRegion === 'function')
        ? prov.subRegions.filter(r => hasActiveChallengeOnRegion(r.id)).length
        : 0;

      const el = document.createElement('div');
      el.className = 'province-marker';
      el.innerHTML = `
        <div class="province-badge">
          <span>${prov.shortName}</span>
          <span class="province-count">${availCount}</span>
          ${alertCount > 0 ? `<span class="province-alert">🔥${alertCount}</span>` : ''}
        </div>
      `;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        selectProvince(prov);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([prov.lng, prov.lat])
        .addTo(map);

      lobbyMarkers.push(marker);
    });
    return;
  }

  selectedProvince.subRegions.forEach(region => {
    if (filterActive && region.status === 'offline') return;

    const isAlert = (typeof hasActiveChallengeOnRegion === 'function') && hasActiveChallengeOnRegion(region.id);

    const el = document.createElement('div');
    el.className = 'region-marker';
    el.innerHTML = `
      <div class="region-tag ${isAlert ? 'tag-alert' : ''}">${isAlert ? '🔥 ' : ''}${region.shortName}</div>
      <div class="region-dot ${isAlert ? 'dot-alert' : ''}" style="background:${statusColors[region.status]}; opacity:${region.status === 'offline' ? 0.5 : 1};"></div>
    `;
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      playSfx('select');
      openSheet(region);
    });

    const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
      .setLngLat([region.lng, region.lat])
      .addTo(map);

    lobbyMarkers.push(marker);
  });
}

function openSheet(region) {
  const sheet = document.getElementById('bottomSheet');
  const nameEl = document.getElementById('regionName');
  const descEl = document.getElementById('regionDesc');
  const btnEl = document.getElementById('actionBtn');

  nameEl.textContent = region.name;
  btnEl.className = 'action-btn';
  btnEl.style.cursor = 'pointer';

  const isAlert = (typeof hasActiveChallengeOnRegion === 'function') && hasActiveChallengeOnRegion(region.id);

  if (region.status === 'mine') {
    if (isAlert) {
      descEl.innerHTML = '상태: <b style="color:#facc15;">🚨 도전자가 대기 중입니다!</b><br>지금 바로 방어전에 출격하세요.';
      btnEl.textContent = '⚔️ 즉시 방어전 출격';
      btnEl.classList.add('btn-online');
      btnEl.onclick = () => { playSfx('click'); acceptDefenseChallenge(); };
    } else {
      descEl.innerHTML = '상태: <b>내가 정복한 영토</b><br>방어 훈련(AI 모의전)을 진행할 수 있습니다.';
      btnEl.textContent = '🛡️ 영토 방어 모의전 시작';
      btnEl.classList.add('btn-mine');
      btnEl.onclick = () => { playSfx('click'); startBattle(region); };
    }
  } else if (region.status === 'empty') {
    descEl.innerHTML = '상태: <b>미정복 지역 (AI 수비대)</b><br>AI 수비대를 격파하고 초대 정복자가 되어보세요!';
    btnEl.textContent = '⚔️ AI 수비대와 대결하기';
    btnEl.classList.add('btn-empty');
    btnEl.onclick = () => { playSfx('click'); startBattle(region); };
  } else if (region.status === 'waiting') {
    descEl.innerHTML = `상태: <b>1:1 대결 방 대기 중</b><br>현재 대기: ${region.owner}`;
    btnEl.textContent = '⚔️ 1:1 대결 방 입장하기';
    btnEl.classList.add('btn-waiting');
    btnEl.onclick = () => { playSfx('click'); joinOrCreatePvpRoom(region); };
  } else if (region.status === 'online') {
    descEl.innerHTML = `상태: <b>정복됨 · 유저 대결 가능 (PvP)</b><br>현재 정복자: ${region.owner}`;
    btnEl.textContent = '🔥 1:1 대결 신청하기 (30초 대기)';
    btnEl.classList.add('btn-online');
    btnEl.onclick = () => { playSfx('click'); joinOrCreatePvpRoom(region); };
  } else {
    const remainTxt = (typeof formatRemainReclaimTime === 'function' && typeof region.reclaimRemainMs === 'number')
      ? `<br><span style="color:#fde047; font-size:12px;">⏳ ${formatRemainReclaimTime(region.reclaimRemainMs)}</span>`
      : '';
    descEl.innerHTML = `상태: <b>정복자 오프라인</b><br>현재 정복자: ${region.owner} (현재 대결 불가)${remainTxt}`;
    btnEl.textContent = '↩️ 지도로 돌아가기 (도전 불가)';
    btnEl.classList.add('btn-offline');
    btnEl.onclick = () => { playSfx('click'); closeSheet(true); };
  }

  map.flyTo({ center: [region.lng, region.lat], zoom: 12.8, duration: 450 });
  sheet.classList.add('open');
}

function closeSheet(resetView = true) {
  const sheet = document.getElementById('bottomSheet');
  const wasOpen = sheet.classList.contains('open');
  sheet.classList.remove('open');

  if (resetView && wasOpen && mode === 'lobby') {
    if (selectedProvince) {
      map.fitBounds(selectedProvince.bounds, {
        padding: { top: 76, bottom: 54, left: 50, right: 50 },
        duration: 450
      });
    } else {
      fitKoreaMap(true);
    }
  }
}

document.getElementById('filterBtn').addEventListener('click', function() {
  playSfx('click');
  filterActive = !filterActive;
  this.classList.toggle('active', filterActive);
  renderLobbyRegions();
});