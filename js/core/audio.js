// =========================================================
// Web Audio API 효과음(볼륨 부스트 + 클리핑 방지) + MP3 음성 엔진 + 전투 BGM
// =========================================================

let audioCtx = null;
let sfxGainNode = null;
let sfxCompressor = null;
let noiseBuffer = null;
let isMuted = false;
let bgmTimer = null;
let bgmStep = 0;
const lastSfxTime = {};

// 효과음 전체 볼륨 배율 (기본 1.0 → 1.45로 증폭, BGM은 기존 볼륨 유지)
const SFX_VOLUME_BOOST = 1.45;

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
    audio.volume = isPlayer ? 1.0 : 0.78;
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
  if (!sfxGainNode && audioCtx) {
    sfxGainNode = audioCtx.createGain();
    sfxGainNode.gain.value = SFX_VOLUME_BOOST;

    if (typeof audioCtx.createDynamicsCompressor === 'function') {
      sfxCompressor = audioCtx.createDynamicsCompressor();
      sfxCompressor.threshold.setValueAtTime(-10, audioCtx.currentTime);
      sfxCompressor.knee.setValueAtTime(16, audioCtx.currentTime);
      sfxCompressor.ratio.setValueAtTime(6, audioCtx.currentTime);
      sfxCompressor.attack.setValueAtTime(0.003, audioCtx.currentTime);
      sfxCompressor.release.setValueAtTime(0.15, audioCtx.currentTime);
      sfxGainNode.connect(sfxCompressor);
      sfxCompressor.connect(audioCtx.destination);
    } else {
      sfxGainNode.connect(audioCtx.destination);
    }
  }
  if (!noiseBuffer && audioCtx) {
    const bufferSize = audioCtx.sampleRate * 1.5;
    noiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
  }
  preloadVoices();
}

function getSfxOutput() {
  return sfxGainNode || (audioCtx ? audioCtx.destination : null);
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
  const out = getSfxOutput();
  if (!out) return;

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
  gain.connect(out);
  src.start(t);
  src.stop(t + duration + 0.02);
}

function playPunch(startOffset, duration, startFreq, endFreq, gainVal, oscType = 'sine') {
  if (!audioCtx) return;
  const out = getSfxOutput();
  if (!out) return;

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
  gain.connect(out);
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
      playVoiceMp3('marine');
      return;
    }
    if (type === 'select_tank') {
      playPunch(0, 0.32, 86, 38, 0.42, 'sawtooth');
      playFilteredNoise(0, 0.35, 520, 140, 0.32, 'lowpass', 1.5);
      playVoiceMp3('tank');
      return;
    }
    if (type === 'select_fighter') {
      playPunch(0, 0.12, 920, 1760, 0.28, 'sawtooth');
      playFilteredNoise(0.02, 0.38, 1200, 4200, 0.34, 'bandpass', 1.6);
      playVoiceMp3('fighter');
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

    // 4. 병종별 발사 효과음 (보병 기관총 / 포탑 M60 / 전차 포격 / 전투기 미사일)
    if (type === 'marine_fire') {
      [0, 0.055, 0.11, 0.165].forEach(off => {
        playFilteredNoise(off, 0.036, 3200, 750, 0.15, 'bandpass', 1.6);
        playPunch(off, 0.032, 260, 70, 0.12, 'square');
      });
      return;
    }
    if (type === 'turret_fire') {
      [0, 0.07, 0.14, 0.21].forEach(off => {
        playPunch(off, 0.065, 185, 44, 0.23, 'triangle');
        playPunch(off, 0.055, 130, 38, 0.15, 'sawtooth');
        playFilteredNoise(off, 0.065, 1750, 260, 0.23, 'lowpass', 1.1);
        playFilteredNoise(off, 0.036, 2800, 950, 0.14, 'bandpass', 2.0);
      });
      playPunch(0.285, 0.26, 145, 26, 0.36, 'sine');
      playPunch(0.285, 0.13, 200, 45, 0.20, 'triangle');
      playFilteredNoise(0.285, 0.29, 1300, 120, 0.32, 'lowpass', 0.9);
      playFilteredNoise(0.285, 0.075, 2900, 650, 0.18, 'bandpass', 1.4);
      return;
    }
    if (type === 'tank_fire') {
      playPunch(0, 0.34, 155, 24, 0.40, 'sine');
      playPunch(0, 0.12, 220, 48, 0.24, 'triangle');
      playFilteredNoise(0, 0.36, 820, 110, 0.34, 'lowpass', 0.85);
      playFilteredNoise(0, 0.07, 2400, 650, 0.19, 'bandpass', 1.1);
      return;
    }
    if (type === 'fighter_fire') {
      playFilteredNoise(0, 0.34, 650, 3400, 0.24, 'bandpass', 2.4);
      playFilteredNoise(0.06, 0.32, 2800, 480, 0.20, 'bandpass', 1.8);
      playPunch(0, 0.28, 520, 180, 0.13, 'sine');
      return;
    }

    // 5. 본진 레이더 회전음 & 폭발 / 건설 / 명령 / UI 효과음
    if (type === 'base') {
      playBaseRadarSound();
      return;
    }
    if (type === 'explosion') {
      playPunch(0, 0.42, 105, 22, 0.34, 'sine');
      playFilteredNoise(0, 0.55, 680, 90, 0.32, 'lowpass', 0.8);
      playFilteredNoise(0.04, 0.35, 2200, 320, 0.14, 'bandpass', 1.5);
      return;
    }
    if (type === 'build') {
      playPunch(0, 0.12, 110, 42, 0.24, 'triangle');
      playFilteredNoise(0.02, 0.10, 1200, 350, 0.16, 'bandpass', 2.5);
      playFilteredNoise(0.11, 0.08, 2400, 900, 0.13, 'bandpass', 3.0);
      return;
    }
    if (type === 'spawn') {
      playFilteredNoise(0, 0.11, 1400, 2600, 0.11, 'bandpass', 2.0);
      playPunch(0.03, 0.14, 75, 130, 0.14, 'triangle');
      return;
    }
    if (type === 'move') {
      playFilteredNoise(0, 0.035, 2200, 1500, 0.11, 'bandpass', 3.0);
      playFilteredNoise(0.045, 0.03, 2600, 1800, 0.09, 'bandpass', 3.0);
      return;
    }
    if (type === 'attack') {
      playFilteredNoise(0, 0.045, 1600, 700, 0.14, 'bandpass', 2.2);
      playPunch(0, 0.06, 180, 95, 0.14, 'triangle');
      return;
    }
    if (type === 'select' || type === 'click') {
      playFilteredNoise(0, 0.028, 2400, 1100, 0.10, 'bandpass', 2.5);
      playPunch(0, 0.025, 220, 80, 0.09, 'sine');
      return;
    }
    if (type === 'error') {
      playPunch(0, 0.08, 110, 65, 0.16, 'triangle');
      playFilteredNoise(0, 0.06, 500, 220, 0.10, 'lowpass', 1.0);
      return;
    }
    if (type === 'promotion') {
      const out = getSfxOutput();
      const playHorn = (startOff, dur, freq, vol) => {
        if (!audioCtx || !out) return;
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
        gain.connect(out);

        osc1.start(t); osc2.start(t);
        osc1.stop(t + dur + 0.03); osc2.stop(t + dur + 0.03);
      };

      [0, 0.06, 0.12, 0.18].forEach(off => {
        playFilteredNoise(off, 0.045, 2200, 900, 0.09, 'bandpass', 2.0);
      });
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
      const out = getSfxOutput();
      playPunch(0, 0.15, 155, 42, 0.28, 'triangle');
      playFilteredNoise(0, 0.07, 1900, 600, 0.12, 'bandpass', 1.8);
      if (audioCtx && out) {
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
          gain.connect(out);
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
      if (s === 0 || s === 4 || s === 8 || s === 12 || s === 14) playPunch(0, 0.16, 95, 32, 0.06, 'sine');
      if (s === 2 || s === 6 || s === 10 || s === 14 || s === 15) playFilteredNoise(0, 0.06, 2100, 650, 0.022, 'bandpass', 1.8);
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