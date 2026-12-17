// =========================================================
// Firebase Realtime Database 초기화, SHA-256 계정 로그인/회원가입/로그아웃, 닉네임 변경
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

window.addEventListener('load', initFirebaseMultiplayer);