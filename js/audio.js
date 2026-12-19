/* Modul: Web Audio API + optionale Browser-Benachrichtigungen (Notification API) */
window.TPAudio = (() => {
  let audioCtx = null;

  function ensureAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function play(kind) {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const t = ctx.currentTime;

      function tone(freq, startAt, dur) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = freq;
        osc.connect(gain);
        gain.connect(ctx.destination);
        gain.gain.setValueAtTime(0.16, startAt);
        gain.gain.exponentialRampToValueAtTime(0.001, startAt + dur);
        osc.start(startAt);
        osc.stop(startAt + dur);
      }

      if (kind === 'double') {
        tone(660, t, 0.18);
        tone(880, t + 0.24, 0.22);
      } else if (kind === 'click') {
        tone(1050, t, 0.09);
      } else if (kind === 'high') {
        tone(1200, t, 0.38);
      } else {
        tone(440, t, 0.8);
        tone(660, t, 0.8);
      }
    } catch (err) {
      console.warn('Audio konnte nicht abgespielt werden:', err);
    }
  }

  async function requestNotificationPermission() {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    try {
      const perm = await Notification.requestPermission();
      return perm === 'granted';
    } catch {
      return false;
    }
  }

  function notify(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      new Notification(title, { body });
    } catch (err) {
      console.warn('Notification fehlgeschlagen:', err);
    }
  }

  return { ensureAudio, play, requestNotificationPermission, notify };
})();
