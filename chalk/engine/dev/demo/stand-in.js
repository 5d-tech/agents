// A stand-in for the host's `window.scene`: records handlers, and lets the
// check script play events into them with window.__emit(payload, replay).
window.__handlers = [];
window.scene = {
  onInit() {},
  onStatus() {},
  onEvent(fn) {
    window.__handlers.push(fn);
  },
  send() {
    return Promise.reject(new Error("stand-in"));
  },
};
window.__emit = (payload, replay = false, commandId) => {
  for (const h of window.__handlers) h({ payload, commandId }, replay);
};
