// Cockpit sound: an engine hum that follows the throttle, the stall horn,
// and the controller's voice through the browser's speech synthesis. Audio
// starts only after the person presses a button, as browsers require, and
// every part is optional: a host that blocks audio gets a silent cockpit.

/** The cockpit's sounds. */
export class CockpitSound {
  #context: AudioContext | undefined;
  #engine: { osc: OscillatorNode; gain: GainNode } | undefined;
  #horn: { osc: OscillatorNode; gain: GainNode } | undefined;
  voice = true;

  /** Starts audio. Call it from a click. */
  start(): void {
    if (this.#context) return;
    try {
      const context = new AudioContext();
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 420;
      filter.connect(context.destination);
      const engine = context.createOscillator();
      engine.type = "sawtooth";
      const engineGain = context.createGain();
      engineGain.gain.value = 0;
      engine.connect(engineGain).connect(filter);
      engine.start();
      const horn = context.createOscillator();
      horn.type = "square";
      horn.frequency.value = 540;
      const hornGain = context.createGain();
      hornGain.gain.value = 0;
      horn.connect(hornGain).connect(context.destination);
      horn.start();
      this.#context = context;
      this.#engine = { osc: engine, gain: engineGain };
      this.#horn = { osc: horn, gain: hornGain };
    } catch {
      this.#context = undefined;
    }
  }

  /** Sets the engine sound and the stall horn for this frame. `power` is
   * what the engine gives, so a rough engine surges and a dead one is
   * silent but for the wind. */
  update(
    power: number,
    engineRunning: boolean,
    running: boolean,
    stall: boolean,
  ): void {
    const context = this.#context;
    if (!context || !this.#engine || !this.#horn) return;
    const now = context.currentTime;
    this.#engine.osc.frequency.setTargetAtTime(
      engineRunning ? 55 + power * 45 : 30,
      now,
      0.1,
    );
    const level = engineRunning ? 0.035 + power * 0.03 : 0.012;
    this.#engine.gain.gain.setTargetAtTime(running ? level : 0, now, 0.1);
    this.#horn.gain.gain.setTargetAtTime(
      running && stall ? 0.05 : 0,
      now,
      0.03,
    );
  }

  /** Reads a controller call aloud. */
  speak(text: string): void {
    if (!this.voice) return;
    try {
      const synth = window.speechSynthesis;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.08;
      utterance.pitch = 0.9;
      synth.speak(utterance);
    } catch {
      this.voice = false;
    }
  }

  /** Stops speaking. */
  hush(): void {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // No speech in this host.
    }
  }
}
