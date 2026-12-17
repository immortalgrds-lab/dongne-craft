// =========================================================
// 전체화면 전환, 가로 화면 잠금, 화면 꺼짐 방지(Wake Lock)
// =========================================================

let userRequestedWindowMode = false;
let wakeLockSentinel = null;

async function requestScreenWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLockSentinel) {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
      });
    }
  } catch (e) {}
}

function enterFullscreenSilent() {
  const target = document.getElementById('gameViewport') || document.documentElement;
  if (!document.fullscreenElement && target && target.requestFullscreen) {
    target.requestFullscreen().then(() => {
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      }
    }).catch(() => {});
  } else if (screen.orientation && screen.orientation.lock) {
    screen.orientation.lock('landscape').catch(() => {});
  }
}

function updateFullscreenButtonLabel() {
  const btn = document.getElementById('fullscreenBtn');
  if (!btn) return;
  const isFull = !!document.fullscreenElement;
  btn.textContent = isFull ? '↙ 창모드' : '⛶ 전체화면';
  btn.classList.toggle('is-windowed', isFull);
}

function toggleFullscreenMode() {
  const target = document.getElementById('gameViewport') || document.documentElement;
  if (!document.fullscreenElement) {
    userRequestedWindowMode = false;
    requestScreenWakeLock();
    if (target.requestFullscreen) {
      target.requestFullscreen().then(() => {
        if (screen.orientation && screen.orientation.lock) {
          screen.orientation.lock('landscape').catch(() => {});
        }
      }).catch(() => {});
    }
  } else {
    userRequestedWindowMode = true;
    if (screen.orientation && screen.orientation.unlock) {
      try { screen.orientation.unlock(); } catch (e) {}
    }
    if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }
}

function handleFullscreenClick() {
  toggleFullscreenMode();
}

document.addEventListener('fullscreenchange', () => {
  updateFullscreenButtonLabel();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    requestScreenWakeLock();
  }
});

window.addEventListener('load', () => {
  requestScreenWakeLock();
  updateFullscreenButtonLabel();
});