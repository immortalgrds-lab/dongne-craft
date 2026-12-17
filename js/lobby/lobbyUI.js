// =========================================================
// 전국/광역 지도 확대, 세부 지역 마커 겹침 방지, 로비 마커 렌더링, 지역 상세 바텀시트
// =========================================================

function fitKoreaMap(animate = true) {
  map.fitBounds(KOREA_FIT_BOUNDS, {
    padding: { top: 72, bottom: 48, left: 40, right: 40 },
    duration: animate ? 500 : 0
  });
}

// 광역단체 내 실제 세부 동네 좌표 기준으로 딱 맞게 확대 범위 계산
function getProvinceTightBounds(prov) {
  if (!prov || !Array.isArray(prov.subRegions) || prov.subRegions.length === 0) {
    return prov ? prov.bounds : KOREA_FIT_BOUNDS;
  }

  const visible = prov.subRegions.filter(r => !filterActive || r.status !== 'offline');
  const list = visible.length > 0 ? visible : prov.subRegions;

  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  list.forEach(r => {
    if (r.lat < minLat) minLat = r.lat;
    if (r.lat > maxLat) maxLat = r.lat;
    if (r.lng < minLng) minLng = r.lng;
    if (r.lng > maxLng) maxLng = r.lng;
  });

  const dLat = maxLat - minLat;
  const dLng = maxLng - minLng;
  const padLat = Math.max(0.008, dLat * 0.08);
  const padLng = Math.max(0.012, dLng * 0.08);

  return [
    [minLng - padLng, minLat - padLat],
    [maxLng + padLng, maxLat + padLat]
  ];
}

// 화면 크기·방향에 맞춰 광역단체를 최대한 크게 확대 표시
function fitProvinceMap(prov, animate = true) {
  if (!prov) return;
  const bounds = getProvinceTightBounds(prov);
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isPortraitMobile = (w <= 768 && h > w);
  const isShortLandscape = (h <= 520);

  const padding = isPortraitMobile
    ? { top: 112, bottom: 64, left: 26, right: 26 }
    : (isShortLandscape
        ? { top: 56, bottom: 36, left: 34, right: 34 }
        : { top: 68, bottom: 44, left: 46, right: 46 });

  map.fitBounds(bounds, {
    padding,
    maxZoom: 13.8,
    duration: animate ? 520 : 0
  });
}

// 가까이 붙은 세부 동네 이름표(.region-tag)가 서로 가리지 않게 자동 분산
function spreadOverlappingRegionTags() {
  if (mode !== 'lobby' || !selectedProvince) return;

  const tags = [];
  lobbyMarkers.forEach(m => {
    const el = m.getElement ? m.getElement() : null;
    if (!el) return;
    const tag = el.querySelector('.region-tag');
    if (!tag) return;
    tag.style.transform = '';
    tags.push(tag);
  });

  if (tags.length < 2) return;

  const items = tags.map((el, idx) => {
    const r = el.getBoundingClientRect();
    return {
      el, idx,
      x: r.left, y: r.top, w: r.width, h: r.height,
      dx: 0, dy: 0
    };
  }).filter(it => it.w > 0 && it.h > 0);

  if (items.length < 2) return;
  items.sort((a, b) => a.y - b.y || a.x - b.x);

  const gap = 4;
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j];

        const ax1 = a.x + a.dx - gap, ax2 = a.x + a.dx + a.w + gap;
        const ay1 = a.y + a.dy - gap, ay2 = a.y + a.dy + a.h + gap;
        const bx1 = b.x + b.dx - gap, bx2 = b.x + b.dx + b.w + gap;
        const by1 = b.y + b.dy - gap, by2 = b.y + b.dy + b.h + gap;

        const overlapX = Math.min(ax2, bx2) - Math.max(ax1, bx1);
        const overlapY = Math.min(ay2, by2) - Math.max(ay1, by1);

        if (overlapX > 0 && overlapY > 0) {
          const acx = a.x + a.dx + a.w * 0.5;
          const bcx = b.x + b.dx + b.w * 0.5;

          if (overlapX <= overlapY * 1.45) {
            const dir = Math.abs(bcx - acx) < 3 ? (i % 2 === 0 ? 1 : -1) : (bcx >= acx ? 1 : -1);
            const shift = overlapX * 0.55;
            a.dx -= dir * shift;
            b.dx += dir * shift;
          } else {
            const lift = Math.min(overlapY * 0.65, 16);
            a.dy -= lift;
            const dir = Math.abs(bcx - acx) < 3 ? (j % 2 === 0 ? 1 : -1) : (bcx >= acx ? 1 : -1);
            b.dx += dir * Math.min(overlapX * 0.45, 22);
          }

          a.dx = Math.max(-52, Math.min(52, a.dx));
          b.dx = Math.max(-52, Math.min(52, b.dx));
          a.dy = Math.max(-26, Math.min(0, a.dy));
          b.dy = Math.max(-26, Math.min(0, b.dy));
        }
      }
    }
  }

  items.forEach(it => {
    if (Math.abs(it.dx) > 0.5 || Math.abs(it.dy) > 0.5) {
      it.el.style.transform = `translate(${Math.round(it.dx)}px, ${Math.round(it.dy)}px)`;
    }
  });
}

map.on('load', () => {
  if (mode === 'lobby' && !selectedProvince) {
    fitKoreaMap(false);
  }
});

map.on('moveend', () => {
  if (mode === 'lobby' && selectedProvince) {
    spreadOverlappingRegionTags();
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

  fitProvinceMap(prov, true);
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

  requestAnimationFrame(spreadOverlappingRegionTags);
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

  map.flyTo({ center: [region.lng, region.lat], zoom: Math.max(12.8, map.getZoom()), duration: 450 });
  sheet.classList.add('open');
}

function closeSheet(resetView = true) {
  const sheet = document.getElementById('bottomSheet');
  const wasOpen = sheet.classList.contains('open');
  sheet.classList.remove('open');

  if (resetView && wasOpen && mode === 'lobby') {
    if (selectedProvince) {
      fitProvinceMap(selectedProvince, true);
    } else {
      fitKoreaMap(true);
    }
  }
}

document.getElementById('filterBtn').addEventListener('click', function() {
  playSfx('click');
  filterActive = !filterActive;
  this.classList.toggle('active', filterActive);
  if (selectedProvince) fitProvinceMap(selectedProvince, true);
  renderLobbyRegions();
});