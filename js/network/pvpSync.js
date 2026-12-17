// =========================================================
// 1:1 PvP 방 매칭, 정복자 긴급 방어 알림, 실시간 전투 상태/명령/폭발 동기화, 탈주 부전승 처리
// =========================================================

// 정복자 방어 알림 & 거절 누적 관리 (서로 다른 도전자 2회 거절 시 3번째 강제 수락)
let activeDefenseChallenge = null;
let lastAlertedKey = null;
const rejectedChallengers = new Set();

// 도전자 30초 대기 타이머
let waitCountdownTimer = null;
let waitingRegionCache = null;
let nextPvpFxId = 1;

const mpState = {
  active: false,
  role: null,       // 'host' | 'guest'
  roomId: null,
  regionId: null,
  opponentName: null,
  roomRef: null,
  cmdsRef: null,
  stateRef: null,
  forfeitRef: null,
  myPlayerRef: null,
  oppPlayerRef: null,
  oppSeenOnline: false
};

function checkIncomingDefenseChallenges() {
  if (mode !== 'lobby' || mpState.active || !myPlayerId) {
    hideDefenseAlertBanner();
    return;
  }

  let incoming = null;
  for (const r of regions) {
    if (r.status === 'mine') {
      const room = latestRooms[r.id];
      if (room && room.status === 'waiting' && room.hostId !== myPlayerId) {
        incoming = { region: r, room };
        break;
      }
    }
  }

  if (!incoming) {
    activeDefenseChallenge = null;
    hideDefenseAlertBanner();
    return;
  }

  activeDefenseChallenge = incoming;
  const challengerId = incoming.room.hostId;
  const alertKey = `${incoming.region.id}_${challengerId}_${incoming.room.createdAt}`;

  if (rejectedChallengers.size >= 2 && !rejectedChallengers.has(challengerId)) {
    rejectedChallengers.clear();
    hideDefenseAlertBanner();
    playSfx('attack');
    alert(`🚨 서로 다른 도전자 3번째 신청!\n[${incoming.room.hostName}]님과의 [${incoming.region.shortName}] 방어전에 강제 출격합니다!`);
    acceptDefenseChallenge(true);
    return;
  }

  const banner = document.getElementById('defenseAlertBanner');
  const textEl = document.getElementById('defenseAlertText');
  const rejectBtn = document.getElementById('btnDefenseReject');

  if (textEl) {
    textEl.textContent = `🚨 [${incoming.room.hostName || '도전자'}]님이 내 영토 [${incoming.region.shortName}]에 도전했습니다!`;
  }
  if (rejectBtn) {
    rejectBtn.textContent = `거절 (${rejectedChallengers.size}/2)`;
  }
  if (banner) banner.classList.remove('hidden');

  if (lastAlertedKey !== alertKey) {
    lastAlertedKey = alertKey;
    playSfx('attack');
  }
}

function hideDefenseAlertBanner() {
  document.getElementById('defenseAlertBanner')?.classList.add('hidden');
}

function acceptDefenseChallenge(isForced = false) {
  if (!activeDefenseChallenge || !fbDb) return;
  const { region, room } = activeDefenseChallenge;
  const roomRef = fbDb.ref(`rooms/${region.id}`);

  if (!isForced) {
    rejectedChallengers.clear();
  }
  hideDefenseAlertBanner();

  mpState.active = true;
  mpState.role = 'guest';
  mpState.roomId = region.id;
  mpState.regionId = region.id;
  mpState.opponentName = room.hostName || '도전자';
  mpState.roomRef = roomRef;

  roomRef.update({
    status: 'matched',
    guestId: myPlayerId,
    guestName: myNickname,
    matchedAt: Date.now()
  }).catch((err) => alert('❌ 방어전 입장 오류: ' + err.message));

  closeSheet(false);
  activeDefenseChallenge = null;
  startBattle(region);
}

function rejectDefenseChallenge() {
  if (!activeDefenseChallenge || !fbDb) return;
  const { region, room } = activeDefenseChallenge;

  rejectedChallengers.add(room.hostId);
  fbDb.ref(`rooms/${region.id}`).update({
    status: 'rejected',
    rejectedAt: Date.now()
  });

  activeDefenseChallenge = null;
  hideDefenseAlertBanner();
  playSfx('click');
}

function joinOrCreatePvpRoom(region) {
  if (!myPlayerId) { openAuthModal('login'); return; }
  if (!ensureFirebaseInit()) {
    alert('❌ Firebase 서버에 연결되지 않았습니다.');
    return;
  }

  const roomRef = fbDb.ref(`rooms/${region.id}`);
  roomRef.once('value').then((snap) => {
    const room = snap.val();

    if (room && room.status === 'waiting' && room.hostId !== myPlayerId) {
      mpState.active = true;
      mpState.role = 'guest';
      mpState.roomId = region.id;
      mpState.regionId = region.id;
      mpState.opponentName = room.hostName || '방장';
      mpState.roomRef = roomRef;

      roomRef.update({
        status: 'matched',
        guestId: myPlayerId,
        guestName: myNickname,
        matchedAt: Date.now()
      }).catch((err) => alert('❌ 방 입장 오류: ' + err.message));

      closeSheet(false);
      startBattle(region);
      return;
    }

    waitingRegionCache = region;
    mpState.active = true;
    mpState.role = 'host';
    mpState.roomId = region.id;
    mpState.regionId = region.id;
    mpState.roomRef = roomRef;

    roomRef.set({
      status: 'waiting',
      regionId: region.id,
      hostId: myPlayerId,
      hostName: myNickname,
      createdAt: Date.now()
    }).then(() => {
      roomRef.onDisconnect().remove();
      closeSheet(false);
      openPvpWaitModal(region);
      startWaitCountdown(region, roomRef);

      roomRef.on('value', (rSnap) => {
        const cur = rSnap.val();
        if (!cur) return;

        if (cur.status === 'matched' && cur.guestId) {
          clearWaitCountdown();
          roomRef.off('value');
          mpState.opponentName = cur.guestName || '정복자';
          closePvpWaitModal();
          startBattle(region);
        } else if (cur.status === 'rejected') {
          clearWaitCountdown();
          roomRef.off('value');
          roomRef.remove();
          mpState.active = false;
          mpState.role = null;
          showPvpChoiceState('정복자가 대결을 거절했습니다.', 'AI 수비대와 대결하거나 로비로 나갈 수 있습니다.');
        }
      });
    }).catch((err) => {
      alert('❌ 방 생성 실패: ' + err.message);
    });
  });
}

function startWaitCountdown(region, roomRef) {
  clearWaitCountdown();
  let sec = 30;
  const timerEl = document.getElementById('pvpWaitTimer');
  if (timerEl) timerEl.textContent = `정복자 응답 대기 중... (${sec}초)`;

  waitCountdownTimer = setInterval(() => {
    sec--;
    if (timerEl) timerEl.textContent = `정복자 응답 대기 중... (${sec}초)`;
    if (sec <= 0) {
      clearWaitCountdown();
      if (roomRef) {
        roomRef.off('value');
        roomRef.remove();
      }
      mpState.active = false;
      mpState.role = null;
      showPvpChoiceState('30초 동안 정복자가 응답하지 않았습니다.', 'AI 수비대와 대결하거나 로비로 나갈 수 있습니다.');
    }
  }, 1000);
}

function clearWaitCountdown() {
  if (waitCountdownTimer) {
    clearInterval(waitCountdownTimer);
    waitCountdownTimer = null;
  }
}

function showPvpChoiceState(titleMsg, subMsg) {
  document.getElementById('pvpWaitSpinner')?.classList.add('hidden');
  document.getElementById('btnPvpCancel')?.classList.add('hidden');
  document.getElementById('pvpChoiceActions')?.classList.remove('hidden');

  const titleEl = document.getElementById('pvpWaitTitle');
  const timerEl = document.getElementById('pvpWaitTimer');
  if (titleEl) titleEl.textContent = titleMsg;
  if (timerEl) timerEl.textContent = subMsg;
  playSfx('error');
}

function chooseAiBattleAfterWait() {
  const targetRegion = waitingRegionCache;
  stopMultiplayerBattleSync();
  closePvpWaitModal();
  if (targetRegion) {
    playSfx('click');
    startBattle(targetRegion);
  }
}

// =========================================================
// 실시간 전투 동기화 + 탈주/후퇴 부전승 감지
// =========================================================
function startMultiplayerBattleSync() {
  if (!mpState.active || !fbDb || !mpState.roomId) return;
  nextPvpFxId = 1;

  const basePath = `rooms/${mpState.roomId}`;
  mpState.cmdsRef = fbDb.ref(`${basePath}/cmds`);
  mpState.stateRef = fbDb.ref(`${basePath}/state`);
  mpState.forfeitRef = fbDb.ref(`${basePath}/forfeitBy`);

  const myRole = mpState.role;
  const oppRole = (myRole === 'host') ? 'guest' : 'host';
  mpState.myPlayerRef = fbDb.ref(`${basePath}/players/${myRole}`);
  mpState.oppPlayerRef = fbDb.ref(`${basePath}/players/${oppRole}`);
  mpState.oppSeenOnline = false;

  mpState.myPlayerRef.set(true);
  mpState.myPlayerRef.onDisconnect().remove();

  mpState.forfeitRef.on('value', (snap) => {
    const quitterId = snap.val();
    if (quitterId && quitterId !== myPlayerId && battleState && !battleState.ended) {
      finishBattle(true, `🏳️ 상대방(${mpState.opponentName || '상대'})이 후퇴했습니다!<br><b>부전승으로 ${currentRegion.name}을(를) 정복했습니다!</b>`);
    }
  });

  mpState.oppPlayerRef.on('value', (snap) => {
    const isPresent = snap.val() === true;
    if (isPresent) {
      mpState.oppSeenOnline = true;
    } else if (mpState.oppSeenOnline && battleState && !battleState.ended) {
      finishBattle(true, `📡 상대방(${mpState.opponentName || '상대'})과의 연결이 끊겼습니다!<br><b>부전승으로 ${currentRegion.name}을(를) 정복했습니다!</b>`);
    }
  });

  if (mpState.role === 'host') {
    mpState.cmdsRef.remove();
    mpState.cmdsRef.on('child_added', (snap) => {
      const cmd = snap.val();
      if (cmd && typeof handleGuestCommandOnHost === 'function') {
        handleGuestCommandOnHost(cmd);
      }
      snap.ref.remove();
    });
  } else if (mpState.role === 'guest') {
    mpState.stateRef.on('value', (snap) => {
      const data = snap.val();
      if (data && typeof applyHostStateOnGuest === 'function') {
        applyHostStateOnGuest(data);
      }
    });
  }
}

function forfeitPvpBattle() {
  if (!mpState.active || !fbDb || !mpState.roomId) return;
  fbDb.ref(`rooms/${mpState.roomId}/forfeitBy`).set(myPlayerId);
}

function pushHostBattleState(st, winner = null) {
  if (!mpState.active || mpState.role !== 'host' || !mpState.stateRef) return;

  const units = st.units.map(u => [
    u.id,
    u.team === 'player' ? 0 : 1,
    KIND_LIST.indexOf(u.kind),
    Number(u.lat.toFixed(6)),
    Number(u.lng.toFixed(6)),
    Math.round(u.hp),
    Math.round(u.maxHp),
    Number(u.angle.toFixed(2)),
    u.moving ? 1 : 0,
    u.fireFlash > 0 ? 1 : 0
  ]);

  const turrets = st.turrets.map(t => [
    t.id,
    t.team === 'player' ? 0 : 1,
    Number(t.lat.toFixed(6)),
    Number(t.lng.toFixed(6)),
    Math.round(t.hp),
    Math.round(t.maxHp),
    Number(t.angle.toFixed(2)),
    t.fireFlash > 0 ? 1 : 0
  ]);

  // 공습(1.8)·본진 파괴(2.0) 등 대형 폭발 이펙트를 게스트 화면으로 동기화
  const bigFx = [];
  if (Array.isArray(st.explosions)) {
    st.explosions.forEach(ex => {
      if (ex.scale >= 1.7 && ex.life >= 12) {
        if (!ex._pvpFxId) ex._pvpFxId = nextPvpFxId++;
        bigFx.push([
          ex._pvpFxId,
          Number(ex.lat.toFixed(6)),
          Number(ex.lng.toFixed(6)),
          Number(ex.scale.toFixed(2))
        ]);
      }
    });
  }

  mpState.stateRef.set({
    pHp: Math.round(st.pBase.hp),
    eHp: Math.round(st.eBase.hp),
    pLat: st.pBase.lat, pLng: st.pBase.lng,
    eLat: st.eBase.lat, eLng: st.eBase.lng,
    eEnergy: Math.floor(st.enemyEnergy),
    eAirCd: st.enemyAirstrikeCd || 0,
    eUpg: st.enemyUpgrades,
    lm: {
      owner: st.landmark.owner,
      progress: Math.round(st.landmark.progress),
      contested: st.landmark.contested,
      empty: st.landmark.empty
    },
    units,
    turrets,
    bigFx,
    winner: winner || null,
    t: Date.now()
  });
}

function sendGuestCommand(cmd) {
  if (!mpState.active || mpState.role !== 'guest' || !mpState.cmdsRef) return;
  mpState.cmdsRef.push({ ...cmd, t: Date.now() });
}

function stopMultiplayerBattleSync(delayRoomRemove = false) {
  clearWaitCountdown();
  nextPvpFxId = 1;
  if (mpState.cmdsRef) { mpState.cmdsRef.off(); mpState.cmdsRef = null; }
  if (mpState.stateRef) { mpState.stateRef.off(); mpState.stateRef = null; }
  if (mpState.forfeitRef) { mpState.forfeitRef.off(); mpState.forfeitRef = null; }
  if (mpState.oppPlayerRef) { mpState.oppPlayerRef.off(); mpState.oppPlayerRef = null; }
  if (mpState.myPlayerRef) {
    mpState.myPlayerRef.remove();
    mpState.myPlayerRef = null;
  }
  if (mpState.roomRef) {
    const refToRemove = mpState.roomRef;
    const wasHost = (mpState.role === 'host');
    refToRemove.off();
    if (wasHost) {
      if (delayRoomRemove) {
        setTimeout(() => refToRemove.remove(), 1200);
      } else {
        refToRemove.remove();
      }
    }
    mpState.roomRef = null;
  }
  mpState.active = false;
  mpState.role = null;
  mpState.roomId = null;
  mpState.regionId = null;
  mpState.opponentName = null;
  mpState.oppSeenOnline = false;
}

function openPvpWaitModal(region) {
  const modal = document.getElementById('pvpWaitModal');
  const title = document.getElementById('pvpWaitTitle');
  document.getElementById('pvpWaitSpinner')?.classList.remove('hidden');
  document.getElementById('btnPvpCancel')?.classList.remove('hidden');
  document.getElementById('pvpChoiceActions')?.classList.add('hidden');
  if (title) title.textContent = `📡 ${region.shortName} 1:1 대결 대기 중...`;
  if (modal) modal.classList.remove('hidden');
}

function closePvpWaitModal() {
  document.getElementById('pvpWaitModal')?.classList.add('hidden');
}

function cancelPvpWait() {
  stopMultiplayerBattleSync();
  closePvpWaitModal();
  playSfx('click');
}