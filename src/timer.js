/**
 * Wall-clock rest timer, hold stopwatch, Screen Wake Lock, and Web Audio chime.
 */

import { safeDomKey } from './domain.js';

export function holdSwButtonId(exerciseName, idx) {
  return 'sw_' + safeDomKey(exerciseName) + '_' + idx;
}

export function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

export function createTimerController({ onRenderTimer, onHoldTick }) {
  const timer = {
    running: false,
    endTimeMs: 0,
    remainingSec: 0,
    totalSec: 0,
    suggestedSec: 0,
    intervalId: null,
  };

  let holdSw = {
    exerciseName: '',
    setIdx: -1,
    startMs: 0,
    elapsedSec: 0,
    intervalId: null,
  };

  let wakeLockSentinel = null;

  async function requestWakeLock() {
    try {
      if (typeof navigator !== 'undefined' && 'wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLockSentinel) {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        wakeLockSentinel.addEventListener('release', () => { wakeLockSentinel = null; });
      }
    } catch {}
  }

  async function releaseWakeLock() {
    if (timer.running || holdSw.exerciseName) return;
    try {
      if (wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
      }
    } catch {
      wakeLockSentinel = null;
    }
  }

  function playChime() {
    try {
      if (navigator.vibrate) navigator.vibrate([180, 90, 180]);
    } catch {}
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      [660, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.value = 0.14;
        osc.connect(gain);
        gain.connect(ctx.destination);
        const t = ctx.currentTime + idx * 0.16;
        osc.start(t);
        osc.stop(t + 0.14);
      });
    } catch {}
  }

  function syncTimerClock() {
    if (!timer.running || !timer.endTimeMs) return;
    const rem = Math.max(0, Math.ceil((timer.endTimeMs - Date.now()) / 1000));
    if (rem !== timer.remainingSec) {
      timer.remainingSec = rem;
      if (rem <= 0) {
        timer.remainingSec = 0;
        timer.running = false;
        timer.endTimeMs = 0;
        if (timer.intervalId) {
          clearInterval(timer.intervalId);
          timer.intervalId = null;
        }
        playChime();
        releaseWakeLock();
      }
      onRenderTimer();
    }
  }

  function startTimer(sec) {
    if (timer.intervalId) clearInterval(timer.intervalId);
    const dur = Math.max(1, Math.round(sec));
    timer.running = true;
    timer.endTimeMs = Date.now() + dur * 1000;
    timer.remainingSec = dur;
    timer.totalSec = dur;
    timer.suggestedSec = 0;
    timer.intervalId = setInterval(syncTimerClock, 250);
    requestWakeLock();
    onRenderTimer();
  }

  function adjustTimer(delta) {
    if (timer.running && timer.endTimeMs) {
      const nextEnd = timer.endTimeMs + delta * 1000;
      const nextRem = Math.max(0, Math.ceil((nextEnd - Date.now()) / 1000));
      if (nextRem <= 0) {
        stopTimer();
        return;
      }
      timer.endTimeMs = nextEnd;
      timer.remainingSec = nextRem;
      timer.totalSec = Math.max(timer.totalSec, nextRem);
      onRenderTimer();
    } else {
      const nextRem = Math.max(0, timer.remainingSec + delta);
      if (nextRem > 0) startTimer(nextRem);
      else stopTimer();
    }
  }

  function stopTimer() {
    if (timer.intervalId) clearInterval(timer.intervalId);
    timer.running = false;
    timer.endTimeMs = 0;
    timer.remainingSec = 0;
    timer.totalSec = 0;
    timer.suggestedSec = 0;
    timer.intervalId = null;
    releaseWakeLock();
    onRenderTimer();
  }

  function setSuggested(sec) {
    timer.suggestedSec = sec;
    onRenderTimer();
  }

  function stopHoldStopwatchSilent() {
    if (holdSw.intervalId) clearInterval(holdSw.intervalId);
    holdSw = { exerciseName: '', setIdx: -1, startMs: 0, elapsedSec: 0, intervalId: null };
    releaseWakeLock();
  }

  function syncHoldStopwatch() {
    if (!holdSw.exerciseName || !holdSw.startMs) return;
    const sec = Math.max(0, Math.floor((Date.now() - holdSw.startMs) / 1000));
    if (sec !== holdSw.elapsedSec) {
      holdSw.elapsedSec = sec;
      if (onHoldTick) onHoldTick(holdSw.exerciseName, holdSw.setIdx, sec);
    }
  }

  function startHoldStopwatch(exerciseName, setIdx) {
    stopHoldStopwatchSilent();
    holdSw = {
      exerciseName,
      setIdx,
      startMs: Date.now(),
      elapsedSec: 0,
      intervalId: setInterval(syncHoldStopwatch, 250),
    };
    requestWakeLock();
  }

  function stopHoldAndReadSeconds() {
    const sec = Math.max(1, Math.round((Date.now() - holdSw.startMs) / 1000));
    stopHoldStopwatchSilent();
    return sec;
  }

  function onVisibilityVisible() {
    syncTimerClock();
    syncHoldStopwatch();
    if (timer.running || holdSw.exerciseName) {
      requestWakeLock();
    }
  }

  return {
    timer,
    getHoldSw: () => holdSw,
    startTimer,
    adjustTimer,
    stopTimer,
    setSuggested,
    startHoldStopwatch,
    stopHoldStopwatchSilent,
    stopHoldAndReadSeconds,
    onVisibilityVisible,
  };
}
