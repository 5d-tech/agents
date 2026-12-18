// The director decides where Big Mama is and what she is doing. ChefAvatar
// only renders what it is told; this is the surface the agent will drive.
//
// It is a plain class (easy to drive from anywhere, easy to reason about)
// wrapped by a hook. Every long-running command takes the current
// "generation"; cancel() bumps the generation and rejects whatever is
// pending, so a new script always cleanly replaces the old one.

import { useEffect, useState, useSyncExternalStore } from "react";
import type {
  ChefActivity,
  ChefAvatarHandle,
  ChefFacing,
} from "../chef_avatar";
import { ANIMATION_SECONDS, RUSH_SPEED } from "../chef_avatar";
import { findPath, onFloor } from "./pathing";
import {
  type Point,
  STATIONS,
  type StationId,
  WALKABLE,
  walkSpeed,
} from "./stations";

export type ChefStep =
  | { go: StationId | Point }
  | { do: ChefActivity; ms?: number }
  | { wave: true }
  | { talk: number | boolean }
  | { wait: number };

export type ChefScript = ChefStep[];

export interface ChefDirectorState {
  x: number;
  y: number;
  facing: ChefFacing;
  isWalking: boolean;
  isTalking: boolean;
  /** Bustling around: faster walking and working (see RUSH_SPEED). */
  isRushing: boolean;
  activity: ChefActivity;
  /** idle: nothing running · script: run() in progress · ambient: hanging out on her own */
  mode: "idle" | "script" | "ambient";
  /** Human-readable current step, for the debug panel. */
  step: string;
}

class Cancelled extends Error {
  constructor() {
    super("cancelled");
  }
}

const RAMP_SECONDS = 0.3; // speed ramps up over this long when she sets off
const STOP_SECONDS = 0.3; // ...and down over roughly this long before a stop
const TURN_MS = 200; // pause to turn around (the CSS flip takes 160 ms)
const MIN_SPEED = 10; // image px/s, so the last few px never take forever

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
/** True for a point on the floor, false for a station's name. */
const isPoint = (target: StationId | Point): target is Point =>
  target instanceof Object;
/** True for a `talk` that switches talking on or off, false for a duration. */
const isSwitch = (talk: number | boolean): talk is boolean =>
  talk === true || talk === false;

export function describeStep(step: ChefStep): string {
  if ("go" in step)
    return `go ${isPoint(step.go) ? `(${Math.round(step.go.x)}, ${Math.round(step.go.y)})` : step.go}`;
  if ("do" in step)
    return `${step.do}${step.ms ? ` ${(step.ms / 1000).toFixed(1)}s` : ""}`;
  if ("wave" in step) return "wave";
  if ("talk" in step)
    return isSwitch(step.talk)
      ? `talk ${step.talk ? "on" : "off"}`
      : `talk ${(step.talk / 1000).toFixed(1)}s`;
  return `wait ${(step.wait / 1000).toFixed(1)}s`;
}

export interface ChefDirectorOptions {
  start?: StationId;
  /** Hang out on her own when no script is running. Default true. */
  ambient?: boolean;
}

export class ChefDirector {
  private state: ChefDirectorState;
  private listeners = new Set<() => void>();
  private gen = 0;
  private pending = new Set<(e: Error) => void>();
  private avatar: ChefAvatarHandle | null = null;
  private oneShotWaiters = new Set<() => void>();
  private ambientEnabled: boolean;
  private ambientTimer: ReturnType<typeof setTimeout> | undefined;
  private beatHistory: string[] = [];
  private running = false;

  constructor(opts: ChefDirectorOptions = {}) {
    const s = STATIONS[opts.start ?? "center"];
    this.ambientEnabled = opts.ambient ?? true;
    this.state = {
      x: s.x,
      y: s.y,
      facing: s.facing,
      isWalking: false,
      isTalking: false,
      isRushing: false,
      activity: "none",
      mode: "idle",
      step: "",
    };
  }

  // ------------------------------------------------------------ store

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.state;
  private set(patch: Partial<ChefDirectorState>) {
    let changed = false;
    // SAFETY: `patch` is a Partial<ChefDirectorState>, so each of its own
    // keys is a key of the state.
    for (const k of Object.keys(patch) as (keyof ChefDirectorState)[])
      if (this.state[k] !== patch[k]) changed = true;
    if (!changed) return;
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  // ------------------------------------------------------------ lifecycle

  /** Called from an effect. Safe to call start/stop/start (StrictMode). */
  start() {
    this.running = true;
    this.scheduleAmbient(3000);
  }
  stop() {
    this.running = false;
    this.cancel();
    this.set({ isWalking: false, isTalking: false, mode: "idle", step: "" });
  }

  /** Pass as the `ref` of <ChefAvatar>. */
  attachAvatar = (h: ChefAvatarHandle | null) => {
    this.avatar = h;
  };
  /** Pass as `onOneShotDone` of <ChefAvatar>. */
  notifyOneShotDone = () => {
    for (const w of this.oneShotWaiters) w();
    this.oneShotWaiters.clear();
  };

  setAmbient(on: boolean) {
    this.ambientEnabled = on;
    if (on) this.scheduleAmbient(1500);
    else {
      clearTimeout(this.ambientTimer);
      if (this.state.mode === "ambient") {
        this.cancel();
        this.set({ mode: "idle", step: "", isWalking: false });
      }
    }
  }
  get ambient() {
    return this.ambientEnabled;
  }

  // ------------------------------------------------------------ commands

  /** Walk to a station (or any floor point), then face the station's way. */
  goTo(target: StationId | Point): Promise<void> {
    return this.run([{ go: target }]);
  }
  /** Do an activity for `ms`, then return to idle. `present` without `ms` holds until the next command. */
  perform(activity: ChefActivity, ms?: number): Promise<void> {
    return this.run([{ do: activity, ms }]);
  }
  /** Rushing is an overlay too: she does whatever she's doing, faster. */
  setRushing(on: boolean) {
    this.set({ isRushing: on });
  }
  /** Talking is an overlay: it never interrupts what she is doing. */
  setTalking(on: boolean) {
    this.set({ isTalking: on });
  }
  /** Waving is an overlay too: from an activity she waves, then resumes it. */
  wave(): Promise<void> {
    return this.doWave(this.gen).catch(() => undefined);
  }

  /** Run a script. Cancels whatever was running (a script or an ambient beat). */
  async run(script: ChefScript, { ambient = false } = {}): Promise<void> {
    this.cancel();
    const gen = this.gen;
    this.set({ mode: ambient ? "ambient" : "script" });
    try {
      for (const step of script) {
        this.set({ step: describeStep(step) });
        await this.exec(step, gen);
      }
    } catch (e) {
      if (e instanceof Cancelled) return;
      throw e;
    }
    if (gen !== this.gen) return;
    this.set({ mode: "idle", step: "" });
    this.scheduleAmbient();
  }

  /** Stops the current script or beat where she stands. */
  cancel() {
    this.gen++;
    clearTimeout(this.ambientTimer);
    const rejects = [...this.pending];
    this.pending.clear();
    for (const r of rejects) r(new Cancelled());
  }

  // ------------------------------------------------------------ steps

  private exec(step: ChefStep, gen: number): Promise<void> {
    if ("go" in step) return this.doGo(step.go, gen);
    if ("do" in step) return this.doPerform(step.do, step.ms, gen);
    if ("wave" in step) return this.doWave(gen);
    if ("talk" in step) {
      if (isSwitch(step.talk))
        return Promise.resolve(this.set({ isTalking: step.talk }));
      this.set({ isTalking: true });
      return this.sleep(step.talk, gen).finally(() =>
        this.set({ isTalking: false }),
      );
    }
    return this.sleep(step.wait, gen);
  }

  private async doGo(target: StationId | Point, gen: number) {
    const station = isPoint(target) ? null : STATIONS[target];
    const goal = isPoint(target) ? target : STATIONS[target];
    if (this.state.activity !== "none") {
      this.set({ activity: "none" });
      await this.sleep(150, gen); // let the activity start to unwind before stepping off
    }
    const path = findPath({ x: this.state.x, y: this.state.y }, goal);
    await this.walk(path, gen);
    if (station && station.facing !== this.state.facing) {
      this.set({ facing: station.facing });
      await this.sleep(TURN_MS, gen);
    }
  }

  private async doPerform(
    activity: ChefActivity,
    ms: number | undefined,
    gen: number,
  ) {
    this.set({ activity });
    if (activity === "present") {
      // Wait for the lift to land (the state machine fires oneShotDone),
      // with a timer fallback in case the event never arrives.
      await this.waitOneShot(ANIMATION_SECONDS.present * 1000 + 400, gen);
      if (ms === undefined) return; // keep holding the cake up
      await this.sleep(ms, gen);
      this.set({ activity: "none" });
      return;
    }
    if (activity === "none") return;
    await this.sleep(ms ?? 5000, gen);
    this.set({ activity: "none" });
  }

  private async doWave(gen: number) {
    if (this.state.isWalking || !this.avatar) return;
    this.avatar.wave();
    await this.waitOneShot(ANIMATION_SECONDS.wave * 1000 + 400, gen);
  }

  // ------------------------------------------------------------ walking

  /**
   * Walks the path. The path is split into legs wherever the direction of
   * travel flips left/right, so she only ever turns around while stopped.
   * Speed comes from the rig (see walkSpeed in stations.ts) and ramps at
   * each start and stop.
   */
  private walk(path: Point[], gen: number): Promise<void> {
    const legs: Point[][] = [];
    let cur: Point[] = [];
    let dir: ChefFacing | null = null;
    let from: Point = { x: this.state.x, y: this.state.y };
    for (const p of path) {
      const dx = p.x - from.x;
      const d: ChefFacing | null =
        Math.abs(dx) < 3 ? dir : dx < 0 ? "left" : "right";
      if (dir && d && d !== dir && cur.length) {
        legs.push(cur);
        cur = [];
      }
      dir = d ?? dir;
      cur.push(p);
      from = p;
    }
    if (cur.length) legs.push(cur);

    return new Promise<void>((resolve, reject) => {
      let raf = 0;
      let legIndex = 0;
      let pointIndex = 0;
      let legTime = 0;
      let pauseUntil = 0;
      let last = performance.now();
      const abort = (e: Error) => {
        cancelAnimationFrame(raf);
        this.set({ isWalking: false });
        reject(e);
      };
      this.pending.add(abort);
      const finish = () => {
        this.pending.delete(abort);
        this.set({ isWalking: false });
        resolve();
      };
      const legRemaining = () => {
        const leg = legs[legIndex];
        let d = 0;
        let p: Point = { x: this.state.x, y: this.state.y };
        for (let i = pointIndex; i < leg.length; i++) {
          d += Math.hypot(leg[i].x - p.x, leg[i].y - p.y);
          p = leg[i];
        }
        return d;
      };
      const startLeg = (now: number) => {
        const leg = legs[legIndex];
        const dx = leg[leg.length - 1].x - this.state.x;
        const want: ChefFacing =
          Math.abs(dx) < 3 ? this.state.facing : dx < 0 ? "left" : "right";
        legTime = 0;
        pointIndex = 0;
        if (want !== this.state.facing) {
          this.set({ facing: want });
          pauseUntil = now + TURN_MS;
        }
      };
      const frame = (now: number) => {
        if (gen !== this.gen) return;
        // Clamp dt: after a hidden tab rAF resumes with a huge gap.
        const dt = Math.min((now - last) / 1000, 1 / 20);
        last = now;
        if (now < pauseUntil) {
          raf = requestAnimationFrame(frame);
          return;
        }
        if (legIndex >= legs.length) return finish();
        const leg = legs[legIndex];
        this.set({ isWalking: true });
        legTime += dt;
        // Speed for her current depth, shaped by the start/stop ramps.
        // A rushing walk cycle plays RUSH_SPEED× faster over the same stride,
        // so she must cover ground RUSH_SPEED× faster to keep her feet planted.
        const vMax =
          walkSpeed(this.state.y) * (this.state.isRushing ? RUSH_SPEED : 1);
        const up = Math.min(1, legTime / RAMP_SECONDS);
        const down = Math.min(
          1,
          Math.sqrt(legRemaining() / (vMax * STOP_SECONDS * 0.5)),
        );
        let travel =
          Math.max(MIN_SPEED, vMax * Math.min(up * (2 - up), down)) * dt;
        let { x, y } = this.state;
        while (travel > 0 && pointIndex < leg.length) {
          const t = leg[pointIndex];
          const d = Math.hypot(t.x - x, t.y - y);
          if (d <= travel) {
            x = t.x;
            y = t.y;
            travel -= d;
            pointIndex++;
          } else {
            x += ((t.x - x) / d) * travel;
            y += ((t.y - y) / d) * travel;
            travel = 0;
          }
        }
        this.set({ x, y });
        if (pointIndex >= leg.length) {
          legIndex++;
          if (legIndex >= legs.length) return finish();
          startLeg(now);
        }
        raf = requestAnimationFrame(frame);
      };
      if (!legs.length) return finish();
      startLeg(last);
      raf = requestAnimationFrame(frame);
    });
  }

  // ------------------------------------------------------------ timing

  private sleep(ms: number, gen: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (gen !== this.gen) return reject(new Cancelled());
      const abort = (e: Error) => {
        clearTimeout(t);
        reject(e);
      };
      const t = setTimeout(() => {
        this.pending.delete(abort);
        resolve();
      }, ms);
      this.pending.add(abort);
    });
  }

  private waitOneShot(timeoutMs: number, gen: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (gen !== this.gen) return reject(new Cancelled());
      const done = () => {
        clearTimeout(t);
        this.pending.delete(abort);
        this.oneShotWaiters.delete(done);
        resolve();
      };
      const abort = (e: Error) => {
        clearTimeout(t);
        this.oneShotWaiters.delete(done);
        reject(e);
      };
      const t = setTimeout(done, timeoutMs);
      this.oneShotWaiters.add(done);
      this.pending.add(abort);
    });
  }

  // ------------------------------------------------------------ ambient

  private reducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  private scheduleAmbient(delay = rand(6000, 14000)) {
    clearTimeout(this.ambientTimer);
    if (!this.running || !this.ambientEnabled || this.reducedMotion()) return;
    this.ambientTimer = setTimeout(() => {
      if (this.state.mode === "script") return;
      const [name, script] = this.nextBeat();
      this.beatHistory.push(name);
      void this.run(script, { ambient: true });
    }, delay);
  }

  /** Picks her next idle beat. Never the same thing three times in a row. */
  private nextBeat(): [string, ChefScript] {
    const chatty = () => Math.random() < 0.5;
    const beats = {
      chop: () => [
        { go: "table" },
        { talk: chatty() },
        { do: "chop", ms: rand(5000, 10000) },
        { talk: false },
      ],
      stir: () => [
        { go: "hearth" },
        { talk: chatty() },
        { do: "stir", ms: rand(5000, 10000) },
        { talk: false },
      ],
      wave: () => [
        { go: "center" },
        { wave: true },
        { talk: rand(1500, 3000) },
      ],
      present: () => [
        { go: "center" },
        { do: "present", ms: rand(1500, 3000) },
      ],
      sink: () => [{ go: "sink" }, { talk: rand(2500, 4500) }],
      yap: () => [{ talk: rand(2500, 5000) }],
      wander: () => [
        { go: randomFloorPoint() },
        { talk: chatty() ? rand(1500, 3500) : 0 },
      ],
    } satisfies Record<string, () => ChefScript>;
    const [a, b] = this.beatHistory.slice(-2);
    const [name, make] = pick(
      Object.entries(beats).filter(([n]) => !(a === n && b === n)),
    );
    return [name, make().filter((s) => !("talk" in s && s.talk === 0))];
  }
}

function randomFloorPoint(): Point {
  const xs = WALKABLE.map((p) => p.x);
  const ys = WALKABLE.map((p) => p.y);
  for (let i = 0; i < 50; i++) {
    const p = {
      x: rand(Math.min(...xs) + 80, Math.max(...xs) - 80),
      y: rand(Math.min(...ys) + 20, Math.max(...ys) - 20),
    };
    if (onFloor(p)) return p;
  }
  return { x: STATIONS.center.x, y: STATIONS.center.y };
}

/** React binding: one director per mounted kitchen, StrictMode-safe. It
 * does not re-render with her: her state changes every frame while she
 * walks, so only the kitchen reads it (`useChefState`). */
export function useChefDirector(opts?: ChefDirectorOptions) {
  const [director] = useState(() => new ChefDirector(opts));
  useEffect(() => {
    director.start();
    return () => director.stop();
  }, [director]);
  return director;
}

/** Her state, re-rendering the caller on every change (every frame while
 * she walks). */
export function useChefState(director: ChefDirector): ChefDirectorState {
  return useSyncExternalStore(director.subscribe, director.getSnapshot);
}
