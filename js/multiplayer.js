// =========================================================
// Firebase Realtime Database 연동
// (계정 로그인/회원가입 SHA-256 암호화 + 7일 미접속 영토 자동 반납 + 닉네임 + 랭킹 + PvP 동기화)
// =========================================================

const firebaseConfig = {
  apiKey: "AIzaSyCFDHA-kbN2l8lHjITA-K2pC7RKo6J42-Y",
  authDomain: "dongnecraft.firebaseapp.com",
  databaseURL: "https://dongnecraft-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "dongnecraft",
  storageBucket: "dongnecraft.firebasestorage.app",
  messagingSenderId: "299243936315",
  appId: "1:299243936315:web:e43b0d74bed811b0d29a1e"
};

// 장기 미접속 영토 자동 반납 기준 일수 (원하는 일수로 변경 가능)
const TERRITORY_INACTIVE_DAYS = 7;
const TERRITORY_INACTIVE_MS = TERRITORY_INACTIVE_DAYS * 24 * 60 * 60 * 1000;
const AUTH_SESSION_KEY = 'dc_auth_session_v1';

let fbDb = null;
let fbListenersBound = false;
let presenceConnHandler = null;
let myPresRef = null;

let myAccountId = null;
let myPlayerId = null;
let myNickname = null;
let authMode = 'login'; // 'login' | 'signup'

const KIND_LIST = ['marine', 'tank', 'fighter'];

let latestTerritories = {};
let latestRooms = {};
let latestPresence = {};
const reclaimingRegions = new Set();

// 정복자 방어 알림 & 거절 누적 관리 (서로 다른 도전자 2회 거절 시 3번째 강제 수락)
let activeDefenseChallenge = null;
let lastAlertedKey = null;
const rejectedChallengers = new Set();

// 도전자 30초 대기 타이머
let waitCountdownTimer = null;
let waitingRegionCache = null;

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

// =========================================================
// SHA-256 비밀번호 해시 (HTTPS / 로컬 HTTP 모두 동일하게 동작)
// =========================================================
function sha256Hex(str) {
  const bytes = new TextEncoder().encode(str);
  const bitLen = bytes.length * 8;
  const withOne = bytes.length + 1;
  const padLen = (withOne % 64 <= 56) ? (56 - (withOne % 64)) : (120 - (withOne % 64));
  const total = withOne + padLen + 8;
  const buf = new Uint8Array(total);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(total - 4, bitLen >>> 0, false);

  const K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const W = new Uint32Array(64);

  for (let i = 0; i < total; i += 64) {
    for (let j = 0; j < 16; j++) W[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(W[j - 15], 7) ^ rotr(W[j - 15], 18) ^ (W[j - 15] >>> 3);
      const s1 = rotr(W[j - 2], 17) ^ rotr(W[j - 2], 19) ^ (W[j - 2] >>> 10);
      W[j] = (W[j - 16] + s0 + W[j - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[j] + W[j]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map(v => v.toString(16).padStart(8, '0')).join('');
}

function hashAccountPassword(accountId, password) {
  return sha256Hex(`dc_salt_v1:${accountId.toLowerCase()}:${password}`);
}

function ensureFirebaseInit() {
  if (fbDb) return true;
  if (typeof firebase === 'undefined') return false;
  try {
    if (!firebase.apps.length) {
      firebase.initializeApp(firebaseConfig);
    }
    fbDb = firebase.database();
    return true;
  } catch (err) {
    console.error('Firebase 초기화 오류:', err);
    return false;
  }
}

function updateNicknameButtonUI() {
  const btn = document.getElementById('nicknameBtn');
  if (btn) {
    btn.textContent = myNickname ? `✏️ ${myNickname}` : '✏️ 닉네임';
  }
}

// =========================================================
// 장기 미접속 영토 자동 반납 유틸리티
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

// =========================================================
// 로그인 / 회원가입 / 로그아웃 UI & 로직
// =========================================================
function showAuthError(msg) {
  const el = document.getElementById('authErrorMsg');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
  } else {
    el.textContent = msg;
    el.classList.remove('hidden');
  }
}

function switchAuthTab(nextMode) {
  authMode = nextMode;
  const isSignup = (nextMode === 'signup');
  document.getElementById('authTabLogin')?.classList.toggle('active', !isSignup);
  document.getElementById('authTabSignup')?.classList.toggle('active', isSignup);
  document.getElementById('authPwConfirmInput')?.classList.toggle('hidden', !isSignup);
  document.getElementById('authNickInput')?.classList.toggle('hidden', !isSignup);

  const btn = document.getElementById('authSubmitBtn');
  if (btn) btn.textContent = isSignup ? '📝 계정 생성 후 입장' : '🔑 지휘부 접속';
  showAuthError('');
  playSfx('click');
}

function openAuthModal(defaultMode = 'login') {
  authMode = defaultMode;
  const isSignup = (defaultMode === 'signup');
  document.getElementById('authTabLogin')?.classList.toggle('active', !isSignup);
  document.getElementById('authTabSignup')?.classList.toggle('active', isSignup);
  document.getElementById('authPwConfirmInput')?.classList.toggle('hidden', !isSignup);
  document.getElementById('authNickInput')?.classList.toggle('hidden', !isSignup);

  const btn = document.getElementById('authSubmitBtn');
  if (btn) {
    btn.disabled = false;
    btn.textContent = isSignup ? '📝 계정 생성 후 입장' : '🔑 지휘부 접속';
  }
  showAuthError('');
  document.getElementById('commanderBriefingModal')?.classList.add('hidden');
  document.getElementById('authModal')?.classList.remove('hidden');
}

function setAuthSubmitting(isBusy) {
  const btn = document.getElementById('authSubmitBtn');
  if (!btn) return;
  btn.disabled = isBusy;
  if (isBusy) {
    btn.textContent = '📡 지휘부 통신 중...';
  } else {
    btn.textContent = (authMode === 'signup') ? '📝 계정 생성 후 입장' : '🔑 지휘부 접속';
  }
}

async function submitAuthForm() {
  showAuthError('');
  if (!ensureFirebaseInit()) {
    showAuthError('❌ 서버에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요.');
    playSfx('error');
    return;
  }

  const rawId = (document.getElementById('authIdInput')?.value || '').trim();
  const pw = (document.getElementById('authPwInput')?.value || '').trim();
  const pwConfirm = (document.getElementById('authPwConfirmInput')?.value || '').trim();
  const rawNick = (document.getElementById('authNickInput')?.value || '').trim();

  if (!/^[a-zA-Z0-9가-힣_]{2,12}$/.test(rawId)) {
    showAuthError('아이디는 영문, 한글, 숫자, 밑줄(_) 2~12자로 입력해 주세요.');
    playSfx('error');
    return;
  }
  if (pw.length < 4) {
    showAuthError('비밀번호는 4자 이상 입력해 주세요.');
    playSfx('error');
    return;
  }

  const accountKey = rawId.toLowerCase();
  const passwordHash = hashAccountPassword(accountKey, pw);
  const accRef = fbDb.ref(`accounts/${accountKey}`);

  setAuthSubmitting(true);

  try {
    const snap = await accRef.once('value');
    const existing = snap.val();

    if (authMode === 'signup') {
      if (pw !== pwConfirm) {
        showAuthError('비밀번호와 비밀번호 확인이 일치하지 않습니다.');
        playSfx('error');
        setAuthSubmitting(false);
        return;
      }
      if (existing) {
        showAuthError('이미 사용 중인 아이디입니다. 다른 아이디를 입력해 주세요.');
        playSfx('error');
        setAuthSubmitting(false);
        return;
      }

      const nickname = (rawNick || rawId).slice(0, 10);
      const now = Date.now();
      await accRef.set({
        id: rawId,
        passwordHash,
        nickname,
        createdAt: now,
        lastActiveAt: now
      });

      playSfx('build');
      await completeLogin(accountKey, nickname, passwordHash);
    } else {
      if (!existing) {
        showAuthError('존재하지 않는 아이디입니다. [새 계정 만들기]로 가입해 주세요.');
        playSfx('error');
        setAuthSubmitting(false);
        return;
      }
      if (existing.passwordHash !== passwordHash) {
        showAuthError('비밀번호가 일치하지 않습니다.');
        playSfx('error');
        setAuthSubmitting(false);
        return;
      }

      const nickname = (existing.nickname || rawId).slice(0, 10);
      playSfx('select');
      await completeLogin(accountKey, nickname, passwordHash);
    }
  } catch (err) {
    console.error('인증 오류:', err);
    showAuthError('❌ 서버 처리 중 오류가 발생했습니다: ' + (err.message || err));
    playSfx('error');
    setAuthSubmitting(false);
  }
}

function bindPresenceForCurrentUser() {
  if (!fbDb || !myPlayerId) return;

  if (presenceConnHandler) {
    fbDb.ref('.info/connected').off('value', presenceConnHandler);
    presenceConnHandler = null;
  }

  myPresRef = fbDb.ref(`presence/${myPlayerId}`);
  presenceConnHandler = (snap) => {
    if (snap.val() === true && myPresRef && myPlayerId) {
      myPresRef.onDisconnect().remove();
      myPresRef.set({
        name: myNickname,
        onlineAt: Date.now()
      });
    }
  };
  fbDb.ref('.info/connected').on('value', presenceConnHandler);
}

function bindGlobalRealtimeListeners() {
  if (!fbDb || fbListenersBound) return;
  fbListenersBound = true;

  fbDb.ref('presence').on('value', (snap) => {
    latestPresence = snap.val() || {};
    if (myPlayerId) applyServerLobbyState();
  });

  fbDb.ref('territories').on('value', (snap) => {
    latestTerritories = snap.val() || {};
    if (myPlayerId) applyServerLobbyState();
  });

  fbDb.ref('rooms').on('value', (snap) => {
    latestRooms = snap.val() || {};
    if (myPlayerId) applyServerLobbyState();
  });
}

async function completeLogin(accountKey, nickname, passwordHash) {
  myAccountId = accountKey;
  myPlayerId = `u_${accountKey}`;
  myNickname = nickname;

  try {
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({ accountKey, passwordHash }));
    localStorage.setItem('dc_player_id', myPlayerId);
    localStorage.setItem('dc_player_name', myNickname);
    if (typeof SAVE_KEY !== 'undefined') localStorage.removeItem(SAVE_KEY);
  } catch (e) {}

  updateNicknameButtonUI();

  // 로그인 직후 최신 서버 영토/접속 데이터를 1회 먼저 불러와 브리핑 창에 정확한 계급과 영토 표시
  try {
    const [terrSnap, presSnap, roomSnap] = await Promise.all([
      fbDb.ref('territories').once('value'),
      fbDb.ref('presence').once('value'),
      fbDb.ref('rooms').once('value')
    ]);
    latestTerritories = terrSnap.val() || {};
    latestPresence = presSnap.val() || {};
    latestRooms = roomSnap.val() || {};
  } catch (e) {}

  const reclaimedCount = refreshMyTerritoriesActivityOnLogin();

  bindPresenceForCurrentUser();
  bindGlobalRealtimeListeners();
  applyServerLobbyState();

  document.getElementById('authModal')?.classList.add('hidden');
  const pwInput = document.getElementById('authPwInput');
  const pwConfInput = document.getElementById('authPwConfirmInput');
  if (pwInput) pwInput.value = '';
  if (pwConfInput) pwConfInput.value = '';
  setAuthSubmitting(false);

  if (typeof openCommanderBriefing === 'function') {
    openCommanderBriefing(true);
  }

  if (reclaimedCount > 0) {
    setTimeout(() => {
      alert(`⏳ ${TERRITORY_INACTIVE_DAYS}일 이상 미접속으로 점령 중이던 영토 ${reclaimedCount}곳이 자동 반납되었습니다.`);
    }, 250);
  }
}

function logoutAccount() {
  if (mode === 'battle') return;
  playSfx('click');

  if (mpState.active) {
    stopMultiplayerBattleSync();
  }
  hideDefenseAlertBanner();
  activeDefenseChallenge = null;
  lastAlertedKey = null;
  rejectedChallengers.clear();

  if (fbDb) {
    if (presenceConnHandler) {
      fbDb.ref('.info/connected').off('value', presenceConnHandler);
      presenceConnHandler = null;
    }
    if (myPresRef) {
      try { myPresRef.onDisconnect().cancel(); } catch (e) {}
      myPresRef.remove().catch(() => {});
      myPresRef = null;
    }
  }

  myAccountId = null;
  myPlayerId = null;
  myNickname = null;

  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
    localStorage.removeItem('dc_player_id');
    localStorage.removeItem('dc_player_name');
    if (typeof SAVE_KEY !== 'undefined') localStorage.removeItem(SAVE_KEY);
  } catch (e) {}

  regions.forEach((r) => {
    r.status = 'empty';
    r.owner = null;
    r.reclaimRemainMs = null;
  });

  closeSheet(false);
  document.getElementById('rankingModal')?.classList.add('hidden');
  document.getElementById('nicknameModal')?.classList.add('hidden');
  document.getElementById('commanderBriefingModal')?.classList.add('hidden');

  updateNicknameButtonUI();
  updateProfileUI();
  renderLobbyRegions();
  openAuthModal('login');
}

// ---------- 지휘관 닉네임 변경 ----------
function openNicknameModal() {
  if (!myPlayerId) { openAuthModal('login'); return; }
  playSfx('click');
  const modal = document.getElementById('nicknameModal');
  const input = document.getElementById('nicknameInput');
  if (input) {
    input.value = myNickname || '';
    setTimeout(() => input.focus(), 50);
  }
  if (modal) modal.classList.remove('hidden');
}

function closeNicknameModal() {
  playSfx('click');
  document.getElementById('nicknameModal')?.classList.add('hidden');
}

function saveNewNickname() {
  const input = document.getElementById('nicknameInput');
  const raw = input ? input.value.trim() : '';
  if (!raw) {
    playSfx('error');
    alert('닉네임을 1자 이상 입력해 주세요.');
    return;
  }

  myNickname = raw.slice(0, 10);
  try {
    localStorage.setItem('dc_player_name', myNickname);
  } catch (e) {}

  updateNicknameButtonUI();

  // 계정, 접속 상태, 내가 소유한 모든 영토의 닉네임 즉시 갱신
  if (fbDb && myPlayerId) {
    if (myAccountId) {
      fbDb.ref(`accounts/${myAccountId}`).update({ nickname: myNickname, lastActiveAt: Date.now() });
    }
    fbDb.ref(`presence/${myPlayerId}`).update({ name: myNickname });
    Object.keys(latestTerritories).forEach((regId) => {
      if (latestTerritories[regId] && latestTerritories[regId].ownerId === myPlayerId) {
        fbDb.ref(`territories/${regId}`).update({ ownerName: myNickname });
      }
    });
  }

  playSfx('build');
  document.getElementById('nicknameModal')?.classList.add('hidden');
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

async function initFirebaseMultiplayer() {
  if (!ensureFirebaseInit()) {
    openAuthModal('login');
    showAuthError('❌ 서버에 연결할 수 없습니다. 잠시 후 새로고침해 주세요.');
    return;
  }

  // 저장된 자동 로그인 세션 확인
  let saved = null;
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch (e) {}

  if (saved && saved.accountKey && saved.passwordHash) {
    try {
      const snap = await fbDb.ref(`accounts/${saved.accountKey}`).once('value');
      const acc = snap.val();
      if (acc && acc.passwordHash === saved.passwordHash) {
        const nickname = (acc.nickname || acc.id || saved.accountKey).slice(0, 10);
        await completeLogin(saved.accountKey, nickname, saved.passwordHash);
        return;
      }
    } catch (e) {
      console.error('자동 로그인 확인 오류:', e);
    }
  }

  // 세션이 없거나 유효하지 않으면 로그인 창 표시
  regions.forEach((r) => { r.status = 'empty'; r.owner = null; });
  updateProfileUI();
  renderLobbyRegions();
  openAuthModal('login');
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

window.addEventListener('load', initFirebaseMultiplayer);