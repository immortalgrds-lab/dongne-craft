// =========================================================
// Web Audio API 효과음 + MP3 음성 엔진 (포탑 M60 중기관총 연사 "과과과과꽝" 포함) + 지역·유닛 데이터
// =========================================================

let audioCtx = null;
let noiseBuffer = null;
let isMuted = false;
let bgmTimer = null;
let bgmStep = 0;
const lastSfxTime = {};

// MP3 음성 파일 목록 (프로젝트 내 sounds/ 폴더에 배치)
const VOICE_FILES = {
  marine:        'sounds/marine.mp3',        // "전투 준비 완료"
  tank:          'sounds/tank.mp3',          // "포격 시작할까요?"
  fighter:       'sounds/fighter.mp3',       // "제공권 장악할께요"
  base_spawn:    'sounds/base_spawn.mp3',    // "출동 준비 완료"
  death_marine:  'sounds/death_marine.mp3',  // "으악"
  death_tank:    'sounds/death_tank.mp3',    // "꽈앙~"
  death_fighter: 'sounds/death_fighter.mp3', // "꾸아앙~"
  death_turret:  'sounds/death_turret.mp3'   // "과과광"
};

const voiceCache = {};
let currentVoiceAudio = null;

function preloadVoices() {
  Object.keys(VOICE_FILES).forEach((key) => {
    if (!voiceCache[key]) {
      const audio = new Audio(VOICE_FILES[key]);
      audio.preload = 'auto';
      voiceCache[key] = audio;
    }
  });
}

function playVoiceMp3(key) {
  if (isMuted || !VOICE_FILES[key]) return;
  try {
    preloadVoices();
    if (currentVoiceAudio) {
      currentVoiceAudio.pause();
      currentVoiceAudio.currentTime = 0;
    }
    const audio = voiceCache[key];
    audio.currentTime = 0;
    audio.volume = 1.0;
    currentVoiceAudio = audio;
    const p = audio.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (e) {}
}

// 아군/적군 구분 사망 MP3 재생 (선택 대사를 끊지 않고 겹쳐서 재생)
function playDeathVoiceMp3(key, team) {
  if (isMuted || !VOICE_FILES[key]) return;
  try {
    const audio = new Audio(VOICE_FILES[key]);
    const isPlayer = (team === 'player');
    audio.preservesPitch = false;
    audio.mozPreservesPitch = false;
    audio.webkitPreservesPitch = false;
    audio.playbackRate = isPlayer ? 1.0 : 0.78;
    audio.volume = isPlayer ? 1.0 : 0.65;
    const p = audio.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (e) {}
}

function initAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  if (!noiseBuffer && audioCtx) {
    const bufferSize = audioCtx.sampleRate * 1.5;
    noiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
  }
  preloadVoices();
}

window.addEventListener('touchstart', initAudio, { once: true, passive: true });
window.addEventListener('mousedown', initAudio, { once: true, passive: true });

function toggleMute() {
  isMuted = !isMuted;
  const btn = document.getElementById('btnMute');
  if (btn) btn.textContent = isMuted ? '🔇' : '🔊';
  if (isMuted) {
    stopBgm();
    if (currentVoiceAudio) {
      currentVoiceAudio.pause();
      currentVoiceAudio.currentTime = 0;
    }
  } else if (mode === 'battle') {
    startBgm();
  }
}

function playFilteredNoise(startOffset, duration, startFreq, endFreq, gainVal, filterType = 'bandpass', qVal = 1.2) {
  if (!audioCtx || !noiseBuffer) return;
  const t = audioCtx.currentTime + startOffset;
  const src = audioCtx.createBufferSource();
  src.buffer = noiseBuffer;

  const filter = audioCtx.createBiquadFilter();
  filter.type = filterType;
  filter.Q.setValueAtTime(qVal, t);
  filter.frequency.setValueAtTime(startFreq, t);
  filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t + duration);

  const gain = audioCtx.createGain();
  gain.gain.setValueAtTime(0.001, t);
  gain.gain.linearRampToValueAtTime(gainVal, t + Math.min(0.008, duration * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(audioCtx.destination);
  src.start(t);
  src.stop(t + duration + 0.02);
}

function playPunch(startOffset, duration, startFreq, endFreq, gainVal, oscType = 'sine') {
  if (!audioCtx) return;
  const t = audioCtx.currentTime + startOffset;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = oscType;
  osc.frequency.setValueAtTime(startFreq, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);

  gain.gain.setValueAtTime(0.001, t);
  gain.gain.linearRampToValueAtTime(gainVal, t + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

// 본진 전용: 레이더가 회전하며 스캔 핑(Ping)이 울리는 소리
function playBaseRadarSound() {
  if (!audioCtx) return;
  playFilteredNoise(0, 0.72, 260, 740, 0.22, 'bandpass', 4.5);
  playFilteredNoise(0.32, 0.65, 740, 280, 0.18, 'bandpass', 4.5);
  playPunch(0.06, 0.42, 1320, 1290, 0.24, 'sine');
  playPunch(0.46, 0.48, 1320, 1290, 0.16, 'sine');
}

function playSfx(type) {
  if (isMuted) return;
  try {
    initAudio();
    const nowMs = Date.now();

    const cooldowns = {
      marine_fire: 110, tank_fire: 140, fighter_fire: 120, turret_fire: 220,
      death_marine_player: 180, death_marine_enemy: 180,
      death_tank_player: 200, death_tank_enemy: 200,
      death_fighter_player: 200, death_fighter_enemy: 200,
      death_turret_player: 200, death_turret_enemy: 200,
      explosion: 100
    };
    if (cooldowns[type] && lastSfxTime[type] && (nowMs - lastSfxTime[type] < cooldowns[type])) return;
    lastSfxTime[type] = nowMs;

    // 1. 본진에서 유닛 출현(생성) 시: 병종별 효과음 + "출동 준비 완료" MP3
    if (type === 'spawn_marine') {
      playFilteredNoise(0, 0.05, 3600, 1600, 0.26, 'bandpass', 3.0);
      playPunch(0, 0.06, 320, 140, 0.24, 'triangle');
      playVoiceMp3('base_spawn');
      return;
    }
    if (type === 'spawn_tank') {
      playPunch(0, 0.55, 78, 32, 0.45, 'sawtooth');
      playFilteredNoise(0, 0.58, 560, 130, 0.36, 'lowpass', 1.4);
      [0.0, 0.09, 0.18, 0.27, 0.36].forEach((off, idx) => {
        playPunch(off, 0.07, 170 - idx * 8, 45, 0.34, 'triangle');
      });
      playVoiceMp3('base_spawn');
      return;
    }
    if (type === 'spawn_fighter') {
      playFilteredNoise(0, 0.65, 450, 4400, 0.42, 'bandpass', 1.5);
      playPunch(0, 0.60, 130, 1080, 0.32, 'sawtooth');
      playVoiceMp3('base_spawn');
      return;
    }

    // 2. 병종별 선택 시: 고유 효과음 + 병종별 대사 MP3
    if (type === 'select_marine') {
      playPunch(0, 0.06, 540, 820, 0.22, 'triangle');
      playVoiceMp3('marine'); // "전투 준비 완료"
      return;
    }
    if (type === 'select_tank') {
      playPunch(0, 0.32, 86, 38, 0.42, 'sawtooth');
      playFilteredNoise(0, 0.35, 520, 140, 0.32, 'lowpass', 1.5);
      playVoiceMp3('tank'); // "포격 시작할까요?"
      return;
    }
    if (type === 'select_fighter') {
      playPunch(0, 0.12, 920, 1760, 0.28, 'sawtooth');
      playFilteredNoise(0.02, 0.38, 1200, 4200, 0.34, 'bandpass', 1.6);
      playVoiceMp3('fighter'); // "제공권 장악할께요"
      return;
    }

    // 3. 병종·포탑별 사망(파괴) 효과음 (아군/적군 구분 MP3)
    if (type.startsWith('death_')) {
      const parts = type.split('_');
      const kind = parts[1];
      const team = parts[2] || 'player';
      const voiceKey = `death_${kind}`;
      playDeathVoiceMp3(voiceKey, team);

      if (kind === 'tank' || kind === 'turret') {
        playPunch(0.03, 0.42, 105, 22, 0.22, 'sine');
        playFilteredNoise(0.03, 0.48, 600, 80, 0.20, 'lowpass', 0.8);
      } else if (kind === 'fighter') {
        playPunch(0.05, 0.35, 100, 24, 0.20, 'sine');
        playFilteredNoise(0.05, 0.40, 720, 95, 0.18, 'lowpass', 0.9);
      }
      return;
    }

    // 4. 병종별 발사 효과음 (보병 기관총 / 포탑 M60 "과과과과꽝!" / 탱크 펑! / 전투기 쑤웅~)
    if (type === 'marine_fire') {
      // 기관총 4발 연발 (타-타-타-탁!)
      [0, 0.055, 0.11, 0.165].forEach(off => {
        playFilteredNoise(off, 0.036, 3200, 750, 0.14, 'bandpass', 1.6);
        playPunch(off, 0.032, 260, 70, 0.11, 'square');
      });
      return;
    }
    if (type === 'turret_fire') {
      // M60 대형 기관총 5발 연사 ("과-과-과-과-꽝!")
      [0, 0.07, 0.14, 0.21].forEach(off => {
        playPunch(off, 0.065, 185, 44, 0.22, 'triangle');
        playPunch(off, 0.055, 130, 38, 0.14, 'sawtooth');
        playFilteredNoise(off, 0.065, 1750, 260, 0.22, 'lowpass', 1.1);
        playFilteredNoise(off, 0.036, 2800, 950, 0.13, 'bandpass', 2.0);
      });
      // 마지막 5발째 강한 "꽝!"
      playPunch(0.285, 0.26, 145, 26, 0.34, 'sine');
      playPunch(0.285, 0.13, 200, 45, 0.18, 'triangle');
      playFilteredNoise(0.285, 0.29, 1300, 120, 0.30, 'lowpass', 0.9);
      playFilteredNoise(0.285, 0.075, 2900, 650, 0.17, 'bandpass', 1.4);
      return;
    }
    if (type === 'tank_fire') {
      // 묵직한 전차 포격 "펑!"
      playPunch(0, 0.34, 155, 24, 0.38, 'sine');
      playPunch(0, 0.12, 220, 48, 0.22, 'triangle');
      playFilteredNoise(0, 0.36, 820, 110, 0.32, 'lowpass', 0.85);
      playFilteredNoise(0, 0.07, 2400, 650, 0.18, 'bandpass', 1.1);
      return;
    }
    if (type === 'fighter_fire') {
      // 미사일 발사 "쑤웅~" (바람 가르는 로켓 추진음)
      playFilteredNoise(0, 0.34, 650, 3400, 0.22, 'bandpass', 2.4);
      playFilteredNoise(0.06, 0.32, 2800, 480, 0.18, 'bandpass', 1.8);
      playPunch(0, 0.28, 520, 180, 0.12, 'sine');
      return;
    }

    // 5. 본진 레이더 회전음 & 폭발 / 건설 / 명령 / UI 효과음
    if (type === 'base') {
      playBaseRadarSound();
      return;
    }
    if (type === 'explosion') {
      playPunch(0, 0.42, 105, 22, 0.30, 'sine');
      playFilteredNoise(0, 0.55, 680, 90, 0.28, 'lowpass', 0.8);
      playFilteredNoise(0.04, 0.35, 2200, 320, 0.12, 'bandpass', 1.5);
      return;
    }
    if (type === 'build') {
      playPunch(0, 0.12, 110, 42, 0.22, 'triangle');
      playFilteredNoise(0.02, 0.10, 1200, 350, 0.14, 'bandpass', 2.5);
      playFilteredNoise(0.11, 0.08, 2400, 900, 0.11, 'bandpass', 3.0);
      return;
    }
    if (type === 'spawn') {
      playFilteredNoise(0, 0.11, 1400, 2600, 0.09, 'bandpass', 2.0);
      playPunch(0.03, 0.14, 75, 130, 0.12, 'triangle');
      return;
    }
    if (type === 'move') {
      playFilteredNoise(0, 0.035, 2200, 1500, 0.09, 'bandpass', 3.0);
      playFilteredNoise(0.045, 0.03, 2600, 1800, 0.07, 'bandpass', 3.0);
      return;
    }
    if (type === 'attack') {
      playFilteredNoise(0, 0.045, 1600, 700, 0.12, 'bandpass', 2.2);
      playPunch(0, 0.06, 180, 95, 0.12, 'triangle');
      return;
    }
    if (type === 'select' || type === 'click') {
      playFilteredNoise(0, 0.028, 2400, 1100, 0.08, 'bandpass', 2.5);
      playPunch(0, 0.025, 220, 80, 0.07, 'sine');
      return;
    }
    if (type === 'error') {
      playPunch(0, 0.08, 110, 65, 0.14, 'triangle');
      playFilteredNoise(0, 0.06, 500, 220, 0.08, 'lowpass', 1.0);
      return;
    }
    if (type === 'promotion') {
      // 군악대 진급 팡파레 (빠-밤-빠-바밤!)
      const playHorn = (startOff, dur, freq, vol) => {
        if (!audioCtx) return;
        const t = audioCtx.currentTime + startOff;
        const osc1 = audioCtx.createOscillator();
        const osc2 = audioCtx.createOscillator();
        const filter = audioCtx.createBiquadFilter();
        const gain = audioCtx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(freq, t);
        osc2.frequency.setValueAtTime(freq * 1.003, t);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2400, t);
        filter.frequency.exponentialRampToValueAtTime(950, t + dur);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(vol, t + 0.02);
        gain.gain.setValueAtTime(vol * 0.85, t + dur * 0.72);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(gain);
        gain.connect(audioCtx.destination);

        osc1.start(t); osc2.start(t);
        osc1.stop(t + dur + 0.03); osc2.stop(t + dur + 0.03);
      };

      // 작은북 롤
      [0, 0.06, 0.12, 0.18].forEach(off => {
        playFilteredNoise(off, 0.045, 2200, 900, 0.09, 'bandpass', 2.0);
      });
      // 4단계 팡파레 (G4 -> C5 -> E5 -> C6 웅장한 화음)
      playHorn(0.00, 0.14, 392.00, 0.11);
      playHorn(0.15, 0.14, 523.25, 0.13);
      playHorn(0.30, 0.14, 659.25, 0.14);
      playHorn(0.47, 0.78, 523.25, 0.11);
      playHorn(0.47, 0.78, 659.25, 0.10);
      playHorn(0.47, 0.78, 783.99, 0.11);
      playHorn(0.47, 0.82, 1046.50, 0.13);
      playPunch(0.47, 0.45, 135, 52, 0.28, 'sine');
      playFilteredNoise(0.47, 0.55, 4200, 1600, 0.11, 'bandpass', 0.9);
      return;
    }
    if (type === 'star_stamp') {
      // 별 계급장 "쾅!" 낙인음 (타격 + 금속 반짝임)
      playPunch(0, 0.15, 155, 42, 0.28, 'triangle');
      playFilteredNoise(0, 0.07, 1900, 600, 0.12, 'bandpass', 1.8);
      if (audioCtx) {
        const t = audioCtx.currentTime + 0.015;
        [1174.66, 1760.0].forEach((freq, idx) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t);
          gain.gain.setValueAtTime(0.001, t);
          gain.gain.linearRampToValueAtTime(idx === 0 ? 0.15 : 0.10, t + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(t);
          osc.stop(t + 0.35);
        });
      }
      return;
    }
    if (type === 'win') {
      [0, 0.15, 0.30].forEach((off, i) => {
        playPunch(off, 0.25, 110 + i * 25, 65, 0.18, 'triangle');
        playFilteredNoise(off, 0.18, 1200 + i * 400, 500, 0.08, 'bandpass', 2.0);
      });
      return;
    }
    if (type === 'lose') {
      playPunch(0, 0.55, 95, 28, 0.24, 'sine');
      playFilteredNoise(0, 0.60, 420, 90, 0.16, 'lowpass', 0.8);
      return;
    }
  } catch (e) {}
}

function playBgmNote(freq, dur, gainVal, type = 'sawtooth', cutoff = 900) {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const filter = audioCtx.createBiquadFilter();
  const gain = audioCtx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff, t);
  filter.frequency.exponentialRampToValueAtTime(220, t + dur);

  gain.gain.setValueAtTime(0.001, t);
  gain.gain.linearRampToValueAtTime(gainVal, t + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function startBgm() {
  if (isMuted || bgmTimer) return;
  bgmStep = 0;

  const bassNotes = [73.42, 73.42, 87.31, 73.42, 98.00, 98.00, 87.31, 82.41, 73.42, 73.42, 110.0, 98.00, 87.31, 82.41, 65.41, 73.42];
  const leadNotes = [293.66, 0, 349.23, 329.63, 293.66, 0, 261.63, 0, 293.66, 0, 440.0, 392.0, 349.23, 0, 329.63, 0];

  bgmTimer = setInterval(() => {
    if (isMuted || mode !== 'battle') return;
    try {
      initAudio();
      const s = bgmStep % 16;
      if (s === 0 || s === 4 || s === 8 || s === 12 || s === 14) playPunch(0, 0.16, 95, 32, 0.09, 'sine');
      if (s === 2 || s === 6 || s === 10 || s === 14 || s === 15) playFilteredNoise(0, 0.06, 2100, 650, 0.032, 'bandpass', 1.8);
      playBgmNote(bassNotes[s], 0.21, 0.045, 'triangle', 480);
      if (leadNotes[s] > 0) playBgmNote(leadNotes[s], 0.26, 0.026, 'sawtooth', 1100);
      bgmStep++;
    } catch (e) {}
  }, 220);
}

function stopBgm() {
  if (bgmTimer) {
    clearInterval(bgmTimer);
    bgmTimer = null;
  }
}

function flashBtn(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), 320);
}

function getDist(lat1, lng1, lat2, lng2) {
  const dLat = lat2 - lat1;
  const dLng = (lng2 - lng1) * 0.82;
  return Math.hypot(dLat, dLng);
}

const provinces = [
  {
    id: 'seoul', shortName: '서울', name: '서울특별시',
    lat: 37.68, lng: 126.78,
    bounds: [[126.82, 37.45], [127.16, 37.65]],
    subRegions: [
      { id: 'seoul_gangnam',    shortName: '강남구',   name: '서울 강남구 역삼동',     lat: 37.5006, lng: 127.0365, status: 'online',  owner: '강남불패(군단장)' },
      { id: 'seoul_seocho',     shortName: '서초구',   name: '서울 서초구 서초동',     lat: 37.4837, lng: 127.0124, status: 'empty',   owner: null },
      { id: 'seoul_songpa',     shortName: '송파구',   name: '서울 송파구 잠실동',     lat: 37.5133, lng: 127.1001, status: 'waiting', owner: '방장: 잠실타워' },
      { id: 'seoul_mapo',       shortName: '마포구',   name: '서울 마포구 서교동',     lat: 37.5563, lng: 126.9220, status: 'empty',   owner: null },
      { id: 'seoul_jongno',     shortName: '종로구',   name: '서울 종로구 세종로',     lat: 37.5720, lng: 126.9794, status: 'offline', owner: '한양지휘관' },
      { id: 'seoul_yeongdeung', shortName: '영등포구', name: '서울 영등포구 여의도동', lat: 37.5219, lng: 126.9245, status: 'online',  owner: '여의도드론' }
    ]
  },
  {
    id: 'gyeonggi', shortName: '경기도', name: '경기도',
    lat: 37.16, lng: 127.48,
    bounds: [[126.65, 37.12], [127.35, 37.75]],
    subRegions: [
      { id: 'gg_suwon',    shortName: '수원시', name: '경기 수원시 영통구',   lat: 37.2596, lng: 127.0465, status: 'empty',   owner: null },
      { id: 'gg_seongnam', shortName: '성남시', name: '경기 성남시 분당구',   lat: 37.3827, lng: 127.1189, status: 'online',  owner: '판교개발자' },
      { id: 'gg_yongin',   shortName: '용인시', name: '경기 용인시 수지구',   lat: 37.3222, lng: 127.0977, status: 'waiting', owner: '방장: 용인전차' },
      { id: 'gg_goyang',   shortName: '고양시', name: '경기 고양시 일산동구', lat: 37.6584, lng: 126.7745, status: 'empty',   owner: null },
      { id: 'gg_hwaseong', shortName: '화성시', name: '경기 화성시 동탄',     lat: 37.2005, lng: 127.0760, status: 'offline', owner: '동탄사령관' }
    ]
  },
  {
    id: 'daejeon', shortName: '대전', name: '대전광역시',
    lat: 36.3504, lng: 127.3845,
    bounds: [[127.28, 36.26], [127.48, 36.44]],
    subRegions: [
      { id: 'dj_seo',     shortName: '서구',   name: '대전 서구 둔산동',   lat: 36.3510, lng: 127.3789, status: 'online',  owner: '과학도시(지역 사령관)' },
      { id: 'dj_yuseong', shortName: '유성구', name: '대전 유성구 봉명동', lat: 36.3568, lng: 127.3435, status: 'empty',   owner: null },
      { id: 'dj_jung',    shortName: '중구',   name: '대전 중구 은행동',   lat: 36.3286, lng: 127.4272, status: 'waiting', owner: '방장: 성심당' },
      { id: 'dj_dong',    shortName: '동구',   name: '대전 동구 정동',     lat: 36.3325, lng: 127.4342, status: 'empty',   owner: null },
      { id: 'dj_daedeok', shortName: '대덕구', name: '대전 대덕구 송촌동', lat: 36.3653, lng: 127.4385, status: 'offline', owner: '대덕지휘관' }
    ]
  },
  {
    id: 'daegu', shortName: '대구', name: '대구광역시',
    lat: 35.8714, lng: 128.6014,
    bounds: [[128.48, 35.78], [128.72, 35.96]],
    subRegions: [
      { id: 'dg_jung',    shortName: '중구',   name: '대구 중구 동성로',   lat: 35.8691, lng: 128.5944, status: 'offline', owner: '달구벌제왕(광역 총독)' },
      { id: 'dg_suseong', shortName: '수성구', name: '대구 수성구 범어동', lat: 35.8588, lng: 128.6306, status: 'online',  owner: '수성못전차' },
      { id: 'dg_dalseo',  shortName: '달서구', name: '대구 달서구 용산동', lat: 35.8555, lng: 128.5282, status: 'empty',   owner: null },
      { id: 'dg_dong',    shortName: '동구',   name: '대구 동구 신천동',   lat: 35.8774, lng: 128.6285, status: 'waiting', owner: '방장: 동대구역' },
      { id: 'dg_buk',     shortName: '북구',   name: '대구 북구 침산동',   lat: 35.8858, lng: 128.5829, status: 'empty',   owner: null }
    ]
  },
  {
    id: 'gwangju', shortName: '광주', name: '광주광역시',
    lat: 35.1595, lng: 126.8526,
    bounds: [[126.75, 35.08], [126.96, 35.24]],
    subRegions: [
      { id: 'gj_seo',      shortName: '서구',   name: '광주 서구 치평동',   lat: 35.1520, lng: 126.8513, status: 'empty',   owner: null },
      { id: 'gj_buk',      shortName: '북구',   name: '광주 북구 용봉동',   lat: 35.1742, lng: 126.9120, status: 'waiting', owner: '방장: 무등산' },
      { id: 'gj_gwangsan', shortName: '광산구', name: '광주 광산구 월계동', lat: 35.2145, lng: 126.8435, status: 'online',  owner: '첨단드론' },
      { id: 'gj_dong',     shortName: '동구',   name: '광주 동구 충장로',   lat: 35.1482, lng: 126.9156, status: 'empty',   owner: null },
      { id: 'gj_nam',      shortName: '남구',   name: '광주 남구 봉선동',   lat: 35.1258, lng: 126.9125, status: 'offline', owner: '빛고을지휘관' }
    ]
  },
  {
    id: 'gyeongnam', shortName: '경상남도', name: '경상남도',
    lat: 35.34, lng: 128.00,
    bounds: [[127.72, 34.72], [128.98, 35.42]],
    subRegions: [
      { id: 'gn_namhae',    shortName: '남해군', name: '경남 남해군 남해읍',   lat: 34.8377, lng: 127.8924, status: 'empty',   owner: null },
      { id: 'gn_changwon',  shortName: '창원시', name: '경남 창원시 성산구',   lat: 35.2279, lng: 128.6811, status: 'online',  owner: '창원기갑단' },
      { id: 'gn_jinju',     shortName: '진주시', name: '경남 진주시 충무공동', lat: 35.1800, lng: 128.1076, status: 'waiting', owner: '방장: 남강수호자' },
      { id: 'gn_geoje',     shortName: '거제시', name: '경남 거제시 고현동',   lat: 34.8806, lng: 128.6211, status: 'empty',   owner: null },
      { id: 'gn_tongyeong', shortName: '통영시', name: '경남 통영시 무전동',   lat: 34.8544, lng: 128.4332, status: 'empty',   owner: null },
      { id: 'gn_gimhae',    shortName: '김해시', name: '경남 김해시 내외동',   lat: 35.2285, lng: 128.8894, status: 'offline', owner: '가야사령관' }
    ]
  },
  {
    id: 'busan', shortName: '부산', name: '부산광역시',
    lat: 35.02, lng: 129.22,
    bounds: [[128.93, 35.06], [129.22, 35.26]],
    subRegions: [
      { id: 'bs_haeundae', shortName: '해운대구', name: '부산 해운대구 우동',   lat: 35.1631, lng: 129.1635, status: 'waiting', owner: '방장: 바다사나이' },
      { id: 'bs_suyeong',  shortName: '수영구',   name: '부산 수영구 광안동',   lat: 35.1532, lng: 129.1186, status: 'empty',   owner: null },
      { id: 'bs_busanjin', shortName: '부산진구', name: '부산 부산진구 부전동', lat: 35.1578, lng: 129.0591, status: 'online',  owner: '서면전차대' },
      { id: 'bs_dongnae',  shortName: '동래구',   name: '부산 동래구 온천동',   lat: 35.2048, lng: 129.0837, status: 'empty',   owner: null },
      { id: 'bs_jung',     shortName: '중구',     name: '부산 중구 남포동',     lat: 35.0979, lng: 129.0306, status: 'offline', owner: '자갈치총독' },
      { id: 'bs_saha',     shortName: '사하구',   name: '부산 사하구 하단동',   lat: 35.1062, lng: 128.9668, status: 'empty',   owner: null }
    ]
  },
  {
    id: 'jeju', shortName: '제주', name: '제주특별자치도',
    lat: 33.38, lng: 126.55,
    bounds: [[126.15, 33.18], [126.95, 33.58]],
    subRegions: [
      { id: 'jj_jeju',     shortName: '제주시',   name: '제주 제주시 연동',   lat: 33.4890, lng: 126.4983, status: 'waiting', owner: '방장: 한라산드론' },
      { id: 'jj_seogwipo', shortName: '서귀포시', name: '제주 서귀포시 중문', lat: 33.2541, lng: 126.4250, status: 'empty',   owner: null }
    ]
  }
];

const regions = provinces.flatMap(p => p.subRegions);

const SAVE_KEY = 'dongne_craft_conquered_v1';

function saveConqueredData() {
  try {
    const mineIds = regions.filter(r => r.status === 'mine').map(r => r.id);
    localStorage.setItem(SAVE_KEY, JSON.stringify(mineIds));
  } catch (e) {}
}

function loadConqueredData() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return;
    const mineIds = JSON.parse(raw);
    if (!Array.isArray(mineIds)) return;
    const idSet = new Set(mineIds);
    regions.forEach(r => {
      if (idSet.has(r.id)) {
        r.status = 'mine';
        r.owner = '나';
      }
    });
  } catch (e) {}
}

function getCommanderBonus() {
  const count = regions.filter(r => r.status === 'mine').length;
  return {
    count,
    energy: Math.min(250, count * 25),
    hpPct: Math.min(50, count * 5)
  };
}

loadConqueredData();

const statusColors = {
  mine: '#0284c7',
  empty: '#64748b',
  waiting: '#d97706',
  online: '#059669',
  offline: '#475569'
};

const UNIT_SPECS = {
  marine:  { name: '보병',   cost: 50,  hp: 80,  maxHp: 80,  dmg: 9,  range: 0.00044, speed: 0.0000034, type: 'ground', radius: 9,  cd: 42 },
  tank:    { name: '전차',   cost: 100, hp: 190, maxHp: 190, dmg: 26, range: 0.00062, speed: 0.0000056, type: 'ground', radius: 13, cd: 82 },
  fighter: { name: '전투기', cost: 120, hp: 115, maxHp: 115, dmg: 16, range: 0.00052, speed: 0.0000090, type: 'air',    radius: 12, cd: 48 }
};

const TURRET_SPEC = {
  cost: 90,
  maxCount: 5,
  hp: 260,
  maxHp: 260,
  dmg: 14,
  range: 0.00072,
  cd: 34,
  radius: 14
};

function getCounterMultiplier(attackerKind, targetKind) {
  if (attackerKind === 'tank' && targetKind === 'marine') return 1.5;
  if (attackerKind === 'fighter' && targetKind === 'tank') return 1.5;
  if (attackerKind === 'marine' && targetKind === 'fighter') return 1.4;
  return 1.0;
}