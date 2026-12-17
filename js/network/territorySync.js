// =========================================================
// 영토 서버 동기화, 7일 미접속 영토 자동 반납, 실시간 전국 영토 랭킹
// =========================================================

function getTerritoryLastActive(info) {
  if (!info) return 0;
  return info.ownerLastActiveAt || info.updatedAt || 0;
}

function isTerritoryExpired(info) {
  if (!info || !info.ownerId) return false;
  if (latestPresence[info.ownerId]) return false; // 현재 접속 중이면 만료 안 됨
  const lastActive = getTerritoryLastActive(info);
  if (!lastActive) return false;
  return (Date.now() - lastActive) >= TERRITORY_INACTIVE_MS;
}

function getTerritoryRemainMs(info) {
  const lastActive = getTerritoryLastActive(info);
  if (!lastActive) return TERRITORY_INACTIVE_MS;
  return Math.max(0, TERRITORY_INACTIVE_MS - (Date.now() - lastActive));
}

function formatRemainReclaimTime(ms) {
  if (ms <= 0) return '곧 자동 반납';
  const totalHours = Math.ceil(ms / (60 * 60 * 1000));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days > 0) return `약 ${days}일 ${hours}시간 후 자동 반납`;
  return `약 ${Math.max(1, hours)}시간 후 자동 반납`;
}

function reclaimExpiredTerritory(regionId) {
  if (!fbDb || !regionId || reclaimingRegions.has(regionId)) return;
  reclaimingRegions.add(regionId);
  fbDb.ref(`territories/${regionId}`).remove()
    .catch((err) => console.error('만료 영토 반납 오류:', err))
    .finally(() => {
      setTimeout(() => reclaimingRegions.delete(regionId), 5000);
    });
}

// 로그인한 내 계정의 영토 활동 시각 갱신 (이미 7일 초과 만료된 내 영토는 먼저 반납 처리)
function refreshMyTerritoriesActivityOnLogin() {
  if (!fbDb || !myPlayerId) return 0;
  const now = Date.now();
  let reclaimedCount = 0;

  Object.keys(latestTerritories).forEach((regId) => {
    const info = latestTerritories[regId];
    if (!info || info.ownerId !== myPlayerId) return;
    const lastActive = getTerritoryLastActive(info);
    if (lastActive > 0 && (now - lastActive) >= TERRITORY_INACTIVE_MS) {
      reclaimedCount++;
      delete latestTerritories[regId];
      reclaimExpiredTerritory(regId);
    } else {
      info.ownerLastActiveAt = now;
      info.ownerName = myNickname;
      fbDb.ref(`territories/${regId}`).update({
        ownerLastActiveAt: now,
        ownerName: myNickname
      }).catch(() => {});
    }
  });

  if (myAccountId) {
    fbDb.ref(`accounts/${myAccountId}`).update({ lastActiveAt: now }).catch(() => {});
  }
  return reclaimedCount;
}

// ---------- 실시간 전국 영토 랭킹 ----------
function openRankingModal() {
  playSfx('click');
  renderRankingList();
  document.getElementById('rankingModal')?.classList.remove('hidden');
}

function closeRankingModal() {
  playSfx('click');
  document.getElementById('rankingModal')?.classList.add('hidden');
}

function renderRankingList() {
  const listEl = document.getElementById('rankingList');
  const mySumEl = document.getElementById('myRankingSummary');
  if (!listEl) return;

  const statsMap = {};
  Object.values(latestTerritories).forEach((info) => {
    if (!info || !info.ownerId || isTerritoryExpired(info)) return;
    if (!statsMap[info.ownerId]) {
      statsMap[info.ownerId] = {
        id: info.ownerId,
        name: info.ownerName || '지휘관',
        count: 0,
        online: !!latestPresence[info.ownerId]
      };
    }
    statsMap[info.ownerId].count++;
    if (info.ownerName) statsMap[info.ownerId].name = info.ownerName;
  });

  const sorted = Object.values(statsMap).sort((a, b) => b.count - a.count);

  if (sorted.length === 0) {
    listEl.innerHTML = '<div style="padding:18px; color:#94a3b8; font-size:14px;">아직 정복된 영토가 없습니다.<br>첫 번째 정복자가 되어보세요!</div>';
  } else {
    const medals = ['🥇', '🥈', '🥉'];
    listEl.innerHTML = sorted.slice(0, 10).map((item, idx) => {
      const rankMark = medals[idx] || `${idx + 1}위`;
      const isMe = (item.id === myPlayerId);
      const statusDot = item.online ? '🟢' : '⚫';
      return `
        <div class="ranking-row ${isMe ? 'is-me' : ''}">
          <span class="ranking-left">
            <span>${rankMark}</span>
            <span>${statusDot} ${item.name}${isMe ? ' (나)' : ''}</span>
          </span>
          <span class="ranking-count">${item.count}곳</span>
        </div>
      `;
    }).join('');
  }

  if (mySumEl) {
    const myIdx = sorted.findIndex((x) => x.id === myPlayerId);
    if (myIdx !== -1) {
      mySumEl.textContent = `내 순위: 전체 ${myIdx + 1}위 · ${myNickname} (${sorted[myIdx].count}곳 정복)`;
    } else {
      mySumEl.textContent = `내 순위: 순위권 외 · ${myNickname || '지휘관'} (0곳 정복)`;
    }
  }
}

function hasActiveChallengeOnRegion(regionId) {
  const room = latestRooms[regionId];
  return !!(room && room.status === 'waiting' && room.hostId !== myPlayerId);
}

// 서버 데이터 기준으로 로비 상태 재계산 + 장기 미접속 영토 자동 반납 처리
function applyServerLobbyState() {
  regions.forEach((r) => {
    r.status = 'empty';
    r.owner = null;
    r.reclaimRemainMs = null;

    const info = latestTerritories[r.id];
    if (info && info.ownerId) {
      if (isTerritoryExpired(info)) {
        // 7일 이상 미접속한 유저의 영토 자동 반납
        reclaimExpiredTerritory(r.id);
      } else if (info.ownerId === myPlayerId) {
        r.status = 'mine';
        r.owner = '나';
      } else {
        const isOnline = !!latestPresence[info.ownerId];
        r.status = isOnline ? 'online' : 'offline';
        r.owner = info.ownerName || '정복자';
        if (!isOnline) {
          r.reclaimRemainMs = getTerritoryRemainMs(info);
        }
      }
    }

    const room = latestRooms[r.id];
    if (room && room.status === 'waiting' && room.hostId !== myPlayerId) {
      if (r.status !== 'mine') {
        r.status = 'waiting';
        r.owner = `방장: ${room.hostName || '지휘관'}`;
      }
    }
  });

  if (myPlayerId && typeof saveConqueredData === 'function') {
    saveConqueredData();
  }

  if (mode === 'lobby') {
    updateProfileUI();
    renderLobbyRegions();
    checkIncomingDefenseChallenges();
    if (!document.getElementById('rankingModal')?.classList.contains('hidden')) {
      renderRankingList();
    }
  }
}

function syncTerritoryConquestToServer(region) {
  if (!fbDb || !region || !myPlayerId) return;
  const now = Date.now();
  fbDb.ref(`territories/${region.id}`).set({
    ownerId: myPlayerId,
    ownerName: myNickname,
    updatedAt: now,
    ownerLastActiveAt: now
  }).catch((err) => console.error('영토 저장 오류:', err));

  if (myAccountId) {
    fbDb.ref(`accounts/${myAccountId}`).update({ lastActiveAt: now }).catch(() => {});
  }
}