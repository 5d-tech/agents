let audio: AudioContext | null = null;

/** A low square-wave text blip, the old man's voice in 16-bit. */
export function blip(index: number) {
  if (index % 2) return;
  audio ??= new AudioContext();
  const t = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = "square";
  osc.frequency.value = 150 + ((index * 37) % 5) * 9;
  gain.gain.setValueAtTime(0.035, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + 0.06);
}
