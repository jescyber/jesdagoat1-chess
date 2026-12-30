const TONES = Object.freeze({
  move: [440],
  capture: [523.25, 392],
  check: [660, 494],
  mate: [523.25, 392, 261.63],
});

/** Schedule a short, quiet synthesized cue; returns false if audio is unavailable. */
export function playChessSound(context, type) {
  if (!context || !TONES[type]) return false;
  const now = context.currentTime;
  TONES[type].forEach((frequency, index) => {
    const start = now + index * 0.075;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.045, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.11);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.12);
  });
  return true;
}
