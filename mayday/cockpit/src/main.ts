// The cockpit scene. It flies the plane in the browser, 60 steps a second,
// draws the window and the instruments, and talks to the agent through
// `window.scene`: radio calls, alerts, routine checks and the outcome go out
// as inputs, and the controller's calls come back as `atc` outputs. A scene
// cannot send while a turn runs, so the cockpit keeps one input waiting and
// sends it when the agent is free.
//
// The flight between calls lives only here. Each input carries the flight
// state, and the agent echoes it in its answer, so a reopened cockpit resumes,
// paused, at the last state the controller saw.
//
// Opened outside a scene host (straight from a file), the cockpit runs alone
// with a random emergency and no controller, which is handy for development.

import { isRecord, readString } from "@5d-tech/agent-core";
import type {
  AgentEvent,
  JsonValue,
  SceneWindowApi,
} from "@portal-protocol/core/v1";
import {
  alphaForLevel,
  type Conditions,
  type Controls,
  clamp,
  createScenario,
  describeConditions,
  EASY_CONDITIONS,
  enginePower,
  FLAP_DEGREES,
  type FlightState,
  GEAR_LIMIT,
  glidePathAltitude,
  type OutcomeKind,
  runwayFrame,
  type Scenario,
  stallWarning,
  step,
  verticalSpeed,
} from "../../src/flight.ts";
import type { Assigned, Control } from "../../src/guidance.ts";
import {
  flightJson,
  INPUT,
  OUTPUT,
  readAtcCall,
  readScenarioField,
} from "../../src/wire.ts";
import {
  drawAirspeed,
  drawAltimeter,
  drawAttitude,
  drawHeading,
  drawMap,
  drawVerticalSpeed,
  type TrackPoint,
} from "./gauges.ts";
import { CockpitSound } from "./sound.ts";
import { drawView } from "./view.ts";

declare global {
  interface Window {
    scene?: SceneWindowApi;
  }
}

/** Seconds per simulation step. */
const STEP = 1 / 60;
/** Seconds of flight between routine checks with the controller. */
const CHECK_EVERY = 22;
/** Seconds before the same alert can be sent again. */
const ALERT_COOLDOWN = 30;

/** An input waiting for the agent to be free. Higher priority replaces lower. */
interface Pending {
  name: string;
  data: { [key: string]: JsonValue };
  priority: number;
}

/** A required element of the page, of the expected kind. */
function element<T extends HTMLElement>(
  id: string,
  kind: { new (): T; prototype: T },
): T {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw new Error(`the cockpit has no #${id}`);
  return found;
}

/** The 2D context of a canvas. */
function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas");
  return ctx;
}

const ui = {
  view: element("view", HTMLCanvasElement),
  flightInfo: element("flight-info", HTMLDivElement),
  voice: element("voice", HTMLButtonElement),
  pause: element("pause", HTMLButtonElement),
  warnings: element("warnings", HTMLDivElement),
  overlay: element("overlay", HTMLDivElement),
  overlayTitle: element("overlay-title", HTMLHeadingElement),
  overlayText: element("overlay-text", HTMLParagraphElement),
  overlayScore: element("overlay-score", HTMLParagraphElement),
  overlayButton: element("overlay-button", HTMLButtonElement),
  yoke: element("yoke", HTMLCanvasElement),
  throttle: element("throttle", HTMLInputElement),
  throttleValue: element("throttle-value", HTMLSpanElement),
  trimUp: element("trim-up", HTMLButtonElement),
  trimDown: element("trim-down", HTMLButtonElement),
  trimMark: element("trim-mark", HTMLDivElement),
  gear: element("gear", HTMLButtonElement),
  gearLabel: element("gear-label", HTMLSpanElement),
  gearLights: element("gear-lights", HTMLDivElement),
  brakes: element("brakes", HTMLButtonElement),
  phase: element("phase", HTMLSpanElement),
  assigned: element("assigned", HTMLDivElement),
  log: element("log", HTMLDivElement),
  say: element("say", HTMLInputElement),
  send: element("send", HTMLButtonElement),
};
const gauges = {
  airspeed: element("g-airspeed", HTMLCanvasElement),
  attitude: element("g-attitude", HTMLCanvasElement),
  altimeter: element("g-altimeter", HTMLCanvasElement),
  heading: element("g-heading", HTMLCanvasElement),
  vsi: element("g-vsi", HTMLCanvasElement),
  map: element("g-map", HTMLCanvasElement),
};

const host = window.scene;
const sound = new CockpitSound();

let scenario: Scenario = createScenario(1);
let flight: FlightState = scenario.start;
let started = false;
let paused = false;
let mode: "replay" | "readOnly" | "live" = host ? "replay" : "live";
let busy = false;
let visible = true;
let sending = false;
let assigned: Assigned | null = null;
let highlight: Control | null = null;
let contacted = false;
let lastExchange = 0;
let pending: Pending | null = null;
let touchdownSent = false;
let outcomeSent = false;
const lastAlert = new Map<string, number>();
let stallSince: number | null = null;
/** The state of the last controller call seen in replay. */
let replayState: FlightState | null = null;
let track: TrackPoint[] = [];
let waitingLine: HTMLParagraphElement | null = null;

// Controls held this instant.
const keys = new Set<string>();
const yoke = { pitch: 0, roll: 0, dragging: false, x0: 0, y0: 0 };
let brakesHeld = false;

/** Starts a scenario from the beginning, or from `resumeAt`. */
function load(next: Scenario, resumeAt: FlightState | null): void {
  scenario = next;
  flight = resumeAt ?? next.start;
  started = false;
  paused = false;
  assigned = null;
  highlight = null;
  contacted = false;
  lastExchange = flight.elapsed;
  pending = null;
  touchdownSent = flight.onGround;
  outcomeSent = flight.outcome !== null;
  lastAlert.clear();
  track = [];
  replayState = null;
  ui.throttle.value = String(Math.round(flight.throttle * 100));
  showOverlay();
}

/** Adds a line to the radio log. */
function addLine(kind: "atc" | "pilot" | "system", text: string): void {
  const line = document.createElement("p");
  line.className = kind;
  line.textContent = text;
  ui.log.append(line);
  ui.log.scrollTop = ui.log.scrollHeight;
}

/** Shows or clears the "controller is answering" line. */
function setWaiting(on: boolean): void {
  if (on && !waitingLine) {
    waitingLine = document.createElement("p");
    waitingLine.className = "waiting";
    waitingLine.textContent = "APP ▸ …";
    ui.log.append(waitingLine);
    ui.log.scrollTop = ui.log.scrollHeight;
  }
  if (!on && waitingLine) {
    waitingLine.remove();
    waitingLine = null;
  }
}

/** True while the simulation should advance. */
function running(): boolean {
  return started && !paused && mode === "live" && visible && !flight.outcome;
}

/** True when the cockpit may send an input now. */
function canSend(): boolean {
  return host !== undefined && mode === "live" && visible && !busy && !sending;
}

/** The overlay for the current situation: start, resume, or the outcome. */
function showOverlay(): void {
  const outcome = flight.outcome;
  ui.overlayTitle.classList.remove("good");
  ui.overlayScore.textContent = "";
  if (outcome) {
    const titles = {
      landed: "Safe landing!",
      "hard-landing": "Hard landing",
      "gear-up": "Gear-up landing",
      overrun: "Runway overrun",
      "off-runway": "Off the runway",
      crash: "Crash",
    } satisfies Record<OutcomeKind, string>;
    ui.overlayTitle.textContent = titles[outcome.kind];
    if (outcome.kind === "landed" || outcome.kind === "hard-landing")
      ui.overlayTitle.classList.add("good");
    ui.overlayText.textContent = outcome.summary;
    ui.overlayScore.textContent = `Score: ${outcome.score} / 100`;
    ui.overlayButton.textContent = "Fly again";
    ui.overlay.hidden = false;
    return;
  }
  if (!started) {
    const frame = runwayFrame(scenario, flight.x, flight.y);
    const fresh = flight.elapsed === 0;
    ui.overlayTitle.textContent = fresh ? "MAYDAY" : "Paused";
    ui.overlayText.textContent = fresh
      ? `The pilot of ${scenario.callsign}, a ${scenario.aircraft}, has passed out and the autopilot just switched off. ${scenario.airport} is ${frame.distanceNm.toFixed(0)} miles away. ${describeConditions(scenario.conditions).join(" ")} Take the controls, then call for help on the radio.`
      : `You are ${frame.distanceNm.toFixed(1)} miles from ${scenario.airport}, at ${Math.round(flight.alt)} feet.`;
    ui.overlayButton.textContent = fresh ? "Take the controls" : "Resume";
    ui.overlay.hidden = false;
    return;
  }
  if (paused) {
    ui.overlayTitle.textContent = "Paused";
    ui.overlayText.textContent = "The plane waits for you.";
    ui.overlayButton.textContent = "Resume";
    ui.overlay.hidden = false;
    return;
  }
  ui.overlay.hidden = true;
}

/** Queues an input; a higher priority replaces what is waiting. */
function queue(
  name: string,
  priority: number,
  extra: { [key: string]: JsonValue } = {},
): void {
  if (pending && pending.priority > priority) return;
  pending = { name, priority, data: extra };
}

/** Sends one input with the current flight state. */
async function send(
  name: string,
  data: { [key: string]: JsonValue },
): Promise<boolean> {
  if (!host || !canSend()) return false;
  sending = true;
  setWaiting(name !== INPUT.restart);
  try {
    await host.send(name, { ...data, state: flightJson(flight) });
    lastExchange = flight.elapsed;
    return true;
  } catch (error) {
    setWaiting(false);
    const code = error instanceof Error ? error.message : String(error);
    if (code !== "not-ready-or-busy" && code !== "turn-in-progress")
      addLine("system", `The radio did not get through (${code}).`);
    return false;
  } finally {
    sending = false;
    updatePanel();
  }
}

/** Sends the waiting input when the agent is free. */
function flush(): void {
  if (!pending || !canSend()) return;
  const next = pending;
  void send(next.name, next.data).then((sent) => {
    if (sent && pending === next) pending = null;
  });
}

/** Transmits what the person typed. */
function transmit(text: string): void {
  const words = text.trim();
  if (!words) return;
  if (!host) {
    addLine("pilot", words);
    addLine(
      "system",
      "No controller here: open this cockpit from the Mayday agent.",
    );
    ui.say.value = "";
    return;
  }
  if (!canSend()) return;
  ui.say.value = "";
  contacted = true;
  // Hand the keys back to the yoke.
  ui.say.blur();
  void send(INPUT.radio, { text: words }).then((sent) => {
    if (!sent) ui.say.value = words;
  });
}

/** Looks for things a controller would call about, and queues them. */
function watch(): void {
  const t = flight.elapsed;
  if (flight.outcome && !outcomeSent) {
    outcomeSent = true;
    queue(INPUT.outcome, 4);
    showOverlay();
    return;
  }
  if (flight.onGround && !touchdownSent) {
    touchdownSent = true;
    queue(INPUT.alert, 3, {
      kind: "touchdown: the wheels are on the ground, the plane is rolling",
    });
    return;
  }
  if (!contacted) return;
  const alert = (kind: string, text: string) => {
    const last = lastAlert.get(kind);
    if (last !== undefined && t - last < ALERT_COOLDOWN) return;
    lastAlert.set(kind, t);
    queue(INPUT.alert, 2, { kind: text });
  };
  if (stallWarning(flight)) {
    stallSince ??= t;
    if (t - stallSince > 0.7)
      alert("stall", "stall warning, the horn is sounding");
  } else stallSince = null;
  if (Math.abs(flight.bank) > 45)
    alert("bank", `steep bank, ${Math.round(Math.abs(flight.bank))} degrees`);
  const vs = verticalSpeed(flight);
  if (vs < -2000)
    alert("dive", `rapid descent, ${Math.round(-vs)} feet per minute`);
  const frame = runwayFrame(scenario, flight.x, flight.y);
  if (!flight.onGround && flight.alt < 500 && frame.distanceNm > 2)
    alert(
      "terrain",
      `terrain: only ${Math.round(flight.alt)} feet above the ground and ${frame.distanceNm.toFixed(1)} miles from the runway`,
    );
  if (
    !flight.onGround &&
    !flight.gearDown &&
    flight.alt < 600 &&
    frame.distanceNm < 3
  )
    alert("gear", "gear still up close to the runway");
  if (!pending && t - lastExchange > CHECK_EVERY) queue(INPUT.check, 1);
}

/** The controls for this instant, from the keys and the yoke. */
function controlsNow(): Controls {
  let pitch = yoke.pitch;
  let roll = yoke.roll;
  if (keys.has("ArrowDown") || keys.has("s")) pitch += 0.6;
  if (keys.has("ArrowUp") || keys.has("w")) pitch -= 0.6;
  if (keys.has("ArrowLeft") || keys.has("a")) roll -= 0.7;
  if (keys.has("ArrowRight") || keys.has("d")) roll += 0.7;
  return {
    pitch: clamp(pitch, -1, 1),
    roll: clamp(roll, -1, 1),
    brakes: brakesHeld || keys.has("b"),
  };
}

/** Clears the highlight once the person touches that control. */
function touched(control: Control): void {
  if (highlight === control) {
    highlight = null;
    updatePanel();
  }
}

/** Sets the throttle, 0 to 1. */
function setThrottle(value: number): void {
  flight = { ...flight, throttle: clamp(value, 0, 1) };
  ui.throttle.value = String(Math.round(flight.throttle * 100));
  touched("throttle");
}

/** Moves the trim by `delta` degrees of angle of attack. */
function nudgeTrim(delta: number): void {
  flight = { ...flight, trim: clamp(flight.trim + delta, -2, 12) };
  touched("trim");
}

/** Sets the flap lever. */
function setFlaps(position: number): void {
  flight = { ...flight, flaps: clamp(Math.round(position), 0, 3) };
  touched("flaps");
  updatePanel();
}

/** Moves the gear switch. */
function toggleGear(): void {
  if (flight.onGround) return;
  flight = { ...flight, gearDown: !flight.gearDown };
  if (flight.gearDown && flight.ias > GEAR_LIMIT)
    addLine(
      "system",
      `Gear lowered at ${Math.round(flight.ias)} knots: that's faster than its ${GEAR_LIMIT}-knot limit.`,
    );
  touched("gear");
  updatePanel();
}

/** Updates the controls, radio and warnings from the current state. */
function updatePanel(): void {
  ui.throttleValue.textContent = `${Math.round(flight.throttle * 100)}%`;
  // The trim mark: nose up trim (a higher angle of attack) moves it up.
  ui.trimMark.style.top = `${(1 - (flight.trim + 2) / 14) * 37}px`;
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#flaps button",
  ))
    button.classList.toggle(
      "on",
      Number(button.dataset.flaps) === flight.flaps,
    );
  ui.gearLabel.textContent = flight.gearDown ? "DOWN" : "UP";
  ui.gearLights.classList.toggle("down", flight.gearDown);
  ui.brakes.classList.toggle("on", brakesHeld);
  for (const box of document.querySelectorAll<HTMLElement>(".control"))
    box.classList.toggle("flash", box.dataset.control === highlight);
  const ready = canSend();
  ui.send.disabled = !ready;
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#quick button",
  ))
    button.disabled = !ready;
  ui.say.placeholder = !host
    ? "No controller in this preview"
    : mode !== "live"
      ? "Radio off: this is a recording"
      : busy
        ? "Approach is talking…"
        : "Talk to the controller…";
  ui.overlayButton.disabled = flight.outcome !== null && !ready;
  ui.assigned.textContent = assigned
    ? `HDG ${String(assigned.heading).padStart(3, "0")} · ALT ${assigned.altitude.toLocaleString("en-US")} · ${assigned.speed} KT · FLAPS ${FLAP_DEGREES[assigned.flaps]}° · GEAR ${assigned.gearDown ? "DOWN" : "UP"}`
    : "";
  ui.pause.textContent = paused ? "▶ Resume" : "⏸ Pause";
  ui.voice.textContent = sound.voice ? "🔊 Voice" : "🔇 Voice";
}

/** Shows the warning lights over the windscreen. */
function updateWarnings(): void {
  const items: [string, boolean][] = [];
  if (stallWarning(flight)) items.push(["STALL", true]);
  if (Math.abs(flight.bank) > 45) items.push(["BANK ANGLE", true]);
  if (!flight.onGround && flight.alt < 500 && verticalSpeed(flight) < -1000)
    items.push(["SINK RATE", true]);
  if (
    !flight.gearDown &&
    !flight.onGround &&
    flight.alt < 800 &&
    flight.ias < 100
  )
    items.push(["GEAR", false]);
  const text = items.map(([name]) => name).join("|");
  if (ui.warnings.dataset.text === text) return;
  ui.warnings.dataset.text = text;
  ui.warnings.replaceChildren(
    ...items.map(([name, red]) => {
      const span = document.createElement("span");
      span.textContent = name;
      if (!red) span.className = "amber";
      return span;
    }),
  );
}

/** A canvas sized for this frame, in CSS pixels, and its context. */
interface FittedCanvas {
  width: number;
  height: number;
  ctx: CanvasRenderingContext2D;
}

/** Sizes a canvas to its box at the screen's pixel ratio; returns its size. */
function fit(canvas: HTMLCanvasElement): FittedCanvas {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = context2d(canvas);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { width, height, ctx };
}

/** Draws the yoke, moved by the current input. */
function drawYoke(): void {
  const { width, height, ctx } = fit(ui.yoke);
  const c = controlsNow();
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2 + c.pitch * height * 0.18);
  ctx.rotate(c.roll * 0.6);
  ctx.strokeStyle = "#555b63";
  ctx.lineWidth = 9;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-width * 0.36, -height * 0.18);
  ctx.lineTo(-width * 0.36, height * 0.05);
  ctx.quadraticCurveTo(
    -width * 0.36,
    height * 0.14,
    -width * 0.2,
    height * 0.14,
  );
  ctx.lineTo(width * 0.2, height * 0.14);
  ctx.quadraticCurveTo(
    width * 0.36,
    height * 0.14,
    width * 0.36,
    height * 0.05,
  );
  ctx.lineTo(width * 0.36, -height * 0.18);
  ctx.stroke();
  ctx.fillStyle = "#33373c";
  ctx.fillRect(-width * 0.08, height * 0.06, width * 0.16, height * 0.12);
  ctx.restore();
  ctx.fillStyle = "#8a939c";
  ctx.font = "10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("PUSH ↑ nose down", width / 2, 10);
}

/** Draws every instrument. */
function drawGauges(): void {
  const draw = (
    canvas: HTMLCanvasElement,
    paint: (ctx: CanvasRenderingContext2D, size: number) => void,
  ) => {
    const { width, ctx } = fit(canvas);
    paint(ctx, width);
  };
  draw(gauges.airspeed, (ctx, size) =>
    drawAirspeed(ctx, size, flight, assigned),
  );
  draw(gauges.attitude, (ctx, size) =>
    drawAttitude(ctx, size, flight, scenario),
  );
  draw(gauges.altimeter, (ctx, size) =>
    drawAltimeter(ctx, size, flight, assigned),
  );
  draw(gauges.heading, (ctx, size) =>
    drawHeading(ctx, size, flight, scenario, assigned),
  );
  draw(gauges.vsi, (ctx, size) => drawVerticalSpeed(ctx, size, flight));
  draw(gauges.map, (ctx, size) =>
    drawMap(ctx, size, flight, scenario, assigned, track),
  );
}

/** The line over the windscreen: who, where, and the wind. */
function updateInfo(): void {
  const frame = runwayFrame(scenario, flight.x, flight.y);
  const { conditions } = scenario;
  const notes = [
    conditions.engine === "failed" ? "ENGINE OUT" : "",
    conditions.engine === "rough" ? "ENGINE ROUGH" : "",
    conditions.gusts > 0 ? `gusts ${conditions.gusts} kt` : "",
    conditions.ceiling !== null ? `clouds ${conditions.ceiling} ft` : "",
  ].filter(Boolean);
  ui.flightInfo.textContent = [
    scenario.callsign,
    `${scenario.airport} runway ${scenario.runway}`,
    `${frame.distanceNm.toFixed(1)} nm`,
    `wind ${String(scenario.windFrom).padStart(3, "0")}° ${scenario.windKnots} kt`,
    ...notes,
  ].join(" · ");
}

let last = performance.now();
let accumulated = 0;
let lastTrack = 0;

/** One animation frame: advance the flight, then draw everything. */
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (running()) {
    accumulated += dt;
    while (accumulated >= STEP) {
      flight = step(flight, controlsNow(), scenario, STEP);
      accumulated -= STEP;
    }
    if (flight.elapsed - lastTrack > 1) {
      lastTrack = flight.elapsed;
      track.push({ x: flight.x, y: flight.y });
      if (track.length > 600) track.shift();
    }
    watch();
  } else accumulated = 0;
  flush();
  sound.update(
    enginePower(flight, scenario),
    scenario.conditions.engine !== "failed",
    running(),
    stallWarning(flight),
  );
  const view = fit(ui.view);
  drawView(
    view.ctx,
    view.width,
    view.height,
    scenario,
    flight,
    scenario.conditions.engine !== "failed",
  );
  drawGauges();
  drawYoke();
  updateWarnings();
  updateInfo();
  ui.throttleValue.textContent = `${Math.round(flight.throttle * 100)}%`;
  requestAnimationFrame(frame);
}

/** Handles one event from the session log. */
function onEvent(event: AgentEvent, replay: boolean): void {
  const payload = event.payload;
  if (payload.type === "custom" && payload.name === OUTPUT.scenario) {
    const next = readScenarioField(payload.data);
    if (!next) return;
    addLine("system", `New emergency: ${next.callsign} near ${next.airport}.`);
    load(next, null);
    return;
  }
  if (payload.type === "custom" && payload.name === OUTPUT.atc) {
    const call = readAtcCall(payload.data);
    if (!call) return;
    setWaiting(false);
    addLine("atc", call.text);
    assigned = call.assigned;
    highlight = call.highlight;
    ui.phase.textContent = call.phase.replace("-", " ");
    if (replay) replayState = call.state;
    else sound.speak(call.text);
    updatePanel();
    return;
  }
  if (
    payload.type === "echoCommand" &&
    payload.command.type === "custom" &&
    payload.command.name === INPUT.radio
  ) {
    const data = payload.command.data;
    const text = isRecord(data) ? readString(data.text) : undefined;
    if (text) addLine("pilot", text);
    contacted = true;
  }
}

/** A state two miles out on the glide path, configured to land. */
function onFinal(preview: Scenario): FlightState {
  const r = (preview.runwayHeading * Math.PI) / 180;
  const out = 2 * 6076;
  const alpha = alphaForLevel(70, 3);
  return {
    ...preview.start,
    elapsed: 1,
    x: -out * Math.sin(r),
    y: -out * Math.cos(r),
    alt: glidePathAltitude(2),
    heading: preview.runwayHeading,
    bank: 0,
    pitch: alpha - 3,
    path: -3,
    ias: 70,
    throttle: 0.3,
    flaps: 3,
    gearDown: true,
    trim: alpha,
  };
}

/** Wires the controls. */
function wire(): void {
  ui.overlayButton.addEventListener("click", () => {
    sound.start();
    if (flight.outcome) {
      void send(INPUT.restart, {});
      return;
    }
    started = true;
    paused = false;
    showOverlay();
    // With a mouse, put the cursor in the radio. On a touch screen that
    // would pop up the keyboard over the cockpit.
    if (!contacted && window.matchMedia("(pointer: fine)").matches)
      ui.say.focus();
  });
  ui.pause.addEventListener("click", () => {
    if (!started || flight.outcome) return;
    paused = !paused;
    showOverlay();
    updatePanel();
  });
  ui.voice.addEventListener("click", () => {
    sound.voice = !sound.voice;
    if (!sound.voice) sound.hush();
    updatePanel();
  });
  ui.throttle.addEventListener("input", () =>
    setThrottle(Number(ui.throttle.value) / 100),
  );
  ui.trimUp.addEventListener("click", () => nudgeTrim(0.5));
  ui.trimDown.addEventListener("click", () => nudgeTrim(-0.5));
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#flaps button",
  ))
    button.addEventListener("click", () =>
      setFlaps(Number(button.dataset.flaps)),
    );
  ui.gear.addEventListener("click", toggleGear);
  const brakes = (on: boolean) => {
    brakesHeld = on;
    if (on) touched("brakes");
    updatePanel();
  };
  ui.brakes.addEventListener("pointerdown", () => brakes(true));
  ui.brakes.addEventListener("pointerup", () => brakes(false));
  ui.brakes.addEventListener("pointerleave", () => brakes(false));

  // The yoke, and the window view too: dragging anywhere on the view
  // steers, which is the easy way on a touch screen.
  for (const surface of [ui.yoke, ui.view]) {
    surface.addEventListener("pointerdown", (event) => {
      yoke.dragging = true;
      yoke.x0 = event.clientX;
      yoke.y0 = event.clientY;
      surface.setPointerCapture(event.pointerId);
      touched("yoke");
    });
    surface.addEventListener("pointermove", (event) => {
      if (!yoke.dragging) return;
      yoke.roll = clamp((event.clientX - yoke.x0) / 60, -1, 1);
      yoke.pitch = clamp((event.clientY - yoke.y0) / 60, -1, 1);
    });
    const release = () => {
      yoke.dragging = false;
      yoke.pitch = 0;
      yoke.roll = 0;
    };
    surface.addEventListener("pointerup", release);
    surface.addEventListener("pointercancel", release);
  }

  ui.send.addEventListener("click", () => transmit(ui.say.value));
  ui.say.addEventListener("keydown", (event) => {
    if (event.key === "Enter") transmit(ui.say.value);
    if (event.key === "Escape") ui.say.blur();
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "#quick button",
  ))
    button.addEventListener("click", () => transmit(button.dataset.say ?? ""));

  window.addEventListener("keydown", (event) => {
    if (event.target === ui.say) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key.startsWith("Arrow") || key === " ") event.preventDefault();
    keys.add(key);
    if (key.startsWith("Arrow") || "wasd".includes(key)) touched("yoke");
    if (key === "b") touched("brakes");
    if (
      event.repeat &&
      !["+", "=", "-", "_", "PageUp", "PageDown"].includes(key)
    )
      return;
    if (key === "+" || key === "=" || key === "PageUp")
      setThrottle(flight.throttle + 0.05);
    if (key === "-" || key === "_" || key === "PageDown")
      setThrottle(flight.throttle - 0.05);
    if (key === "]") nudgeTrim(0.5);
    if (key === "[") nudgeTrim(-0.5);
    if (key === "f") setFlaps(flight.flaps + (event.shiftKey ? -1 : 1));
    if (key === "g") toggleGear();
    if (key === "p") ui.pause.click();
    if (key === "Enter" && !ui.overlay.hidden) ui.overlayButton.click();
    else if (key === "Enter" || key === "t") {
      event.preventDefault();
      ui.say.focus();
    }
  });
  window.addEventListener("keyup", (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    keys.delete(key);
  });
  window.addEventListener("blur", () => keys.clear());
}

wire();
if (host) {
  host.onInit((state) => {
    const first = readScenarioField(state);
    if (first) load(first, null);
  });
  host.onEvent(onEvent);
  host.onStatus((status) => {
    const wasReplay = mode !== "live";
    mode = status.mode;
    busy = status.busy;
    // A host that predates `visible` leaves it out: it never hides the scene.
    visible = status.visible !== false;
    if (!busy) setWaiting(false);
    if (wasReplay && mode === "live" && replayState) {
      // Reopened: pick up, paused, where the controller last saw the plane.
      flight = replayState;
      started = false;
      contacted = true;
      lastExchange = flight.elapsed;
      touchdownSent = flight.onGround;
      outcomeSent = flight.outcome !== null;
      replayState = null;
      ui.throttle.value = String(Math.round(flight.throttle * 100));
      showOverlay();
    }
    updatePanel();
  });
} else {
  // Preview without a host. The hash picks the start and the conditions, for
  // example `#final,night,gusts`: `final` starts two miles out, lined up.
  const words = new Set(location.hash.slice(1).split(","));
  const time = (["day", "dusk", "night"] as const).find((t) => words.has(t));
  const engine = (["rough", "failed"] as const).find((e) => words.has(e));
  const chosen: Partial<Conditions> = {};
  if (words.has("final")) Object.assign(chosen, EASY_CONDITIONS);
  if (time) chosen.time = time;
  if (engine) chosen.engine = engine;
  if (words.has("clouds")) chosen.ceiling = 1200;
  if (words.has("gusts")) chosen.gusts = 12;
  const preview = createScenario(Math.floor(Math.random() * 2 ** 31), chosen);
  load(preview, words.has("final") ? onFinal(preview) : null);
  addLine("system", "Preview: no controller is connected.");
}
updatePanel();
requestAnimationFrame(frame);
