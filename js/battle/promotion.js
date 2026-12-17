// =========================================================
// 진급 연출 풀패키지, 전투 종료, 후퇴 처리, 로비 복귀 및 초기 화면 렌더링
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