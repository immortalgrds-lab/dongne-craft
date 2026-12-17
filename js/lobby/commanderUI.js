// =========================================================
// 지휘관 계급 계산, 로비/전투 프로필 UI 갱신, 사령관 전술 브리핑 모달
// =========================================================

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