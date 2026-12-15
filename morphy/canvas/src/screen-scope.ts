// What a screen's scripts leave behind. The scene is one page, so a
// listener a script adds outside the stage (to `window`, `document`, the
// body or a media query), an `on…` handler it sets there, an observer it
// makes, and a timer or an animation frame it asks for, outlive the screen
// that made them: a resize listener of an earlier screen runs on the next
// one, looks up an element that is gone, and fails there. Once the canvas has
// started, it takes these calls over, and when a new screen replaces the
// stage, it removes what the screens before it added (`endScreen`).
//
// The canvas's own timers and frames go through `native`, which the canvas
// takes before it takes the calls over, so that a new screen never stops
// them. The canvas adds its own listeners and handlers before.

/** The timer and frame calls as the browser gives them, for the canvas's
 * own use. */
const browserTimeout = window.setTimeout.bind(window);
const browserFrame = window.requestAnimationFrame.bind(window);
export const native = {
  setTimeout: (handler: () => void, delay?: number): number =>
    browserTimeout(handler, delay),
  requestAnimationFrame: (callback: FrameRequestCallback): number =>
    browserFrame(callback),
};

/** How to undo each listener the current screen's scripts added. */
let listeners: (() => void)[] = [];
/** The observers the current screen's scripts made. */
let observers: { disconnect(): void }[] = [];
/** The targets whose `on…` handlers a screen can set, with the handlers
 * the canvas had set when it took the calls over. */
let handlerTargets: { target: EventTarget; kept: Set<string> }[] = [];
/** The timers and animation frames the current screen's scripts asked for.
 * One that already fired stays listed: cancelling it again does nothing. */
let timers: number[] = [];
let frames: number[] = [];

/** Records every listener added outside `stage`, so that `endScreen`
 * removes it. A listener on an element in the stage goes with the element. */
function trackListeners(stage: Element): void {
  /** Records the listeners `owner.addEventListener` adds from now on. */
  const take = (owner: EventTarget) => {
    const add = owner.addEventListener;
    const remove = owner.removeEventListener;
    owner.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: AddEventListenerOptions | boolean,
    ) {
      add.call(this, type, listener, options);
      if (this instanceof Node && stage.contains(this)) return;
      listeners.push(() => remove.call(this, type, listener, options));
    };
  };
  // Takes over the addEventListener each of these targets uses: in a
  // browser, the one on EventTarget.prototype; a test DOM can give the
  // window its own.
  const owners = new Set<EventTarget>();
  for (const target of [EventTarget.prototype, window, document, stage]) {
    let owner: EventTarget | null = target;
    while (owner && !Object.hasOwn(owner, "addEventListener"))
      owner = Object.getPrototypeOf(owner);
    if (owner) owners.add(owner);
  }
  for (const owner of owners) take(owner);
  // The old way to listen to a media query does not go through
  // addEventListener.
  const query = window.MediaQueryList?.prototype;
  const addListener = query?.addListener;
  if (query && addListener)
    query.addListener = function (this: MediaQueryList, listener) {
      addListener.call(this, listener);
      listeners.push(() => this.removeListener(listener));
    };
}

/** True when `target`'s property `key`, own or inherited, holds a value. */
function isSet(target: EventTarget, key: string): boolean {
  for (
    let from: EventTarget | null = target;
    from;
    from = Object.getPrototypeOf(from)
  ) {
    const property = Object.getOwnPropertyDescriptor(from, key);
    if (property)
      return (
        (property.get ? property.get.call(target) : property.value) != null
      );
  }
  return false;
}

/** The `on…` handlers that are set on `target`, own or inherited. */
function handlersOf(target: EventTarget): Set<string> {
  const set = new Set<string>();
  for (
    let from: EventTarget | null = target;
    from;
    from = Object.getPrototypeOf(from)
  )
    for (const key of Object.getOwnPropertyNames(from))
      if (key.startsWith("on") && isSet(target, key)) set.add(key);
  return set;
}

/** Records every observer made, so that `endScreen` disconnects it. A
 * subclass keeps `instanceof` and the observer's own methods. */
function trackObservers(): void {
  const { ResizeObserver, MutationObserver, IntersectionObserver } = window;
  window.ResizeObserver = class extends ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      super(callback);
      observers.push(this);
    }
  };
  window.MutationObserver = class extends MutationObserver {
    constructor(callback: MutationCallback) {
      super(callback);
      observers.push(this);
    }
  };
  // A test DOM can lack it.
  if (!IntersectionObserver) return;
  window.IntersectionObserver = class extends IntersectionObserver {
    constructor(
      callback: IntersectionObserverCallback,
      options?: IntersectionObserverInit,
    ) {
      super(callback, options);
      observers.push(this);
    }
  };
}

/**
 * Takes over `addEventListener` outside `stage`, the observers,
 * `setTimeout`, `setInterval` and `requestAnimationFrame`, and notes the
 * `on…` handlers of the window, the document and its root and body. Every
 * call after this one belongs to the screen on the stage. The canvas calls
 * it once, after it has added its own listeners.
 */
export function installScreenScope(stage: Element): void {
  trackListeners(stage);
  trackObservers();
  handlerTargets = [
    window,
    document,
    document.documentElement,
    document.body,
  ].map((target) => ({ target, kept: handlersOf(target) }));
  const timeout = window.setTimeout.bind(window);
  const interval = window.setInterval.bind(window);
  const frame = window.requestAnimationFrame.bind(window);
  // Assigned with Object.assign: the test types merge Node's timer
  // overloads into `window.setTimeout`, which a browser function cannot match.
  Object.assign(window, {
    setTimeout: (handler: TimerHandler, delay?: number, ...args: never[]) => {
      const id = timeout(handler, delay, ...args);
      timers.push(id);
      return id;
    },
    setInterval: (handler: TimerHandler, delay?: number, ...args: never[]) => {
      const id = interval(handler, delay, ...args);
      timers.push(id);
      return id;
    },
  });
  window.requestAnimationFrame = (callback) => {
    const id = frame(callback);
    frames.push(id);
    return id;
  };
}

/** Removes the listeners, handlers, observers, timers and frames the
 * scripts of the screens on the stage so far added. The canvas calls it
 * before a new screen replaces the stage. Timeouts and intervals share one
 * list of ids, so `clearTimeout` cancels both. */
export function endScreen(): void {
  for (const undo of listeners) undo();
  for (const observer of observers) observer.disconnect();
  // Assigned with Object.assign, which goes through the setter.
  for (const { target, kept } of handlerTargets)
    for (const key of handlersOf(target))
      if (!kept.has(key)) Object.assign(target, { [key]: null });
  for (const id of timers) window.clearTimeout(id);
  for (const id of frames) window.cancelAnimationFrame(id);
  listeners = [];
  observers = [];
  timers = [];
  frames = [];
}
