// Work is measured in frames, including the fraction already sampled in the current pose.

/** Use only measured work from this job. Pause the clock while the tab is hidden. */
export class RenderClock {
  private start: number;
  private finishingAt: number | undefined;
  private finishingSeconds = 0;
  private hiddenAt: number | undefined;
  private first: { time: number; done: number } | undefined;

  constructor(now = performance.now()) {
    this.start = now;
  }

  /** Exclude time spent waiting for a hidden tab to resume animation frames. */
  visibility(hidden: boolean, now = performance.now()) {
    if (hidden) this.hiddenAt ??= now;
    else if (this.hiddenAt !== undefined) {
      this.start += now - this.hiddenAt;
      this.hiddenAt = undefined;
    }
  }

  /** Wall time in seconds, excluding hidden intervals. */
  elapsed(now = performance.now()) {
    return ((this.hiddenAt ?? now) - this.start) / 1000;
  }

  /** Estimate steady frame cost after one-time setup from two observations of work. */
  private frameTime(done: number, time: number) {
    if (this.first && this.first.done < 1) {
      const work = done - this.first.done;
      return work > 0 ? (time - this.first.time) / work : 0;
    }
    return time / done;
  }

  /** Track denoising and encoding separately. They run once per pose at any quality. */
  sampled(now = performance.now()) {
    this.finishingAt ??= this.elapsed(now);
  }

  /** Close the previous pose before measuring the next one. */
  finishFrame(now = performance.now()) {
    if (this.finishingAt === undefined) return;
    this.finishingSeconds += this.elapsed(now) - this.finishingAt;
    this.finishingAt = undefined;
  }

  /** Separate one-time initialization from sampling and per-frame overhead. */
  measurement(frames: number, now = performance.now()) {
    this.finishFrame(now);
    const seconds = this.elapsed(now);
    const sampling = seconds - this.finishingSeconds;
    const startup = Math.max(
      0,
      sampling - frames * this.frameTime(frames, sampling),
    );
    return { seconds, startup, finishingSeconds: this.finishingSeconds };
  }

  /** Wait for real progress before projecting the rest of this job. */
  remaining(done: number, total: number, now = performance.now()) {
    if (done >= total) return 0;
    if (done <= 0) return undefined;
    const time = this.elapsed(now);
    this.first ??= { time, done };
    const perFrame = this.frameTime(done, time - this.finishingSeconds);
    const overhead = this.finishingSeconds / Math.max(1, Math.floor(done));
    return perFrame > 0
      ? perFrame * (total - done) + overhead * (total - Math.floor(done))
      : undefined;
  }
}

/** Scale a measured pose only within the same rendering method. */
export function estimateSeconds(
  measurement:
    | {
        seconds: number;
        frames: number;
        samples: number;
        startup?: number;
        finishingSeconds?: number;
      }
    | undefined,
  samples: number,
  frames: number,
) {
  if (!measurement || Boolean(samples) !== Boolean(measurement.samples))
    return undefined;
  const startup = measurement.startup ?? 0;
  const finishing = measurement.finishingSeconds ?? 0;
  const sampling = measurement.seconds - startup - finishing;
  const ratio = samples ? samples / measurement.samples : 1;
  return (
    startup + ((finishing + sampling * ratio) * frames) / measurement.frames
  );
}

/** Human-readable time with enough precision to distinguish short previews. */
export function duration(seconds: number) {
  const whole = Math.ceil(seconds);
  if (whole < 60) return `${whole}s`;
  if (whole >= 3600)
    return `${Math.floor(whole / 3600)}h ${Math.floor((whole % 3600) / 60)}m`;
  return `${Math.floor(whole / 60)}m ${whole % 60}s`;
}
