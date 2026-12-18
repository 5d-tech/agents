// Shared app runtime: saved JSON state, common controls, theme, and optional sound.

/** The trusted runtime inserted before an app's own scripts in its isolated frame. */
export const APP_SDK_SOURCE = `
(() => {
  let value = null;
  let ready = false;
  let lifecycle = {visible:true,active:true,readOnly:false};
  const lifecycleHandlers = new Set();
  const readyHandlers = new Set();
  const changeHandlers = new Set();
  const style = document.createElement('style');
  style.textContent = ":root{--app-accent:#000080;color-scheme:light;font:13px Tahoma,Arial,sans-serif;background:#c0c0c0;color:#111}*{box-sizing:border-box}body{margin:0;padding:16px}button,input,select,textarea{font:inherit}button{background:#c0c0c0;color:#111;border:2px solid;border-color:#fff #333 #333 #fff;padding:7px 12px;cursor:pointer}button:active{border-color:#333 #fff #fff #333}button:focus-visible,input:focus-visible{outline:2px dotted var(--app-accent);outline-offset:2px}button:disabled{opacity:.5;cursor:default}input,select,textarea,.sunken{background:#fff;border:2px solid;border-color:#808080 #fff #fff #808080;padding:8px}h1,h2{font-size:18px;color:var(--app-accent)}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.stack{display:grid;gap:12px}.muted{color:#555;font-size:12px}.display{font:40px ui-monospace,monospace;text-align:center;padding:18px;background:#e4eed9;border:2px inset #eee;font-variant-numeric:tabular-nums}label{display:grid;gap:5px}progress{accent-color:var(--app-accent);width:100%}";
  document.head.append(style);
  /** Copies finite JSON and rejects values the persistence bridge cannot carry. */
  function copy(input) {
    const encoded = JSON.stringify(input, (_key, item) => {
      if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('State must contain finite numbers.');
      if (typeof item === 'function' || typeof item === 'symbol' || typeof item === 'bigint' || item === undefined) throw new Error('State must be JSON.');
      return item;
    });
    if (!encoded || new TextEncoder().encode(encoded).length > 12000) throw new Error('This app has reached its save limit.');
    return JSON.parse(encoded);
  }
  /** Notifies app views after initialization or committed changes. */
  function changed() { for (const callback of changeHandlers) callback(copy(value)); }
  /** Commits a complete state value after the initial state has arrived. */
  function setState(next) {
    if (!ready) throw new Error('Wait for app.onReady before changing state.');
    if (lifecycle.readOnly) return;
    value = copy(next);
    parent.postMessage({type:'desktop.save', value}, '*');
    changed();
  }
  /** Plays a short optional chime only following a user gesture. */
  function sound() {
    if (!lifecycle.visible || !navigator.userActivation?.hasBeenActive) return;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    const audio = new Audio();
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = 660;
    gain.gain.setValueAtTime(0.06, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.15);
    oscillator.connect(gain); gain.connect(audio.destination);
    oscillator.start(); oscillator.stop(audio.currentTime + 0.16);
    oscillator.onended = () => audio.close();
  }
  globalThis.app = Object.freeze({
    get state() { return copy(value); },
    set state(next) { setState(next); },
    setState,
    get lifecycle() { return {...lifecycle}; },
    onLifecycle(callback) { lifecycleHandlers.add(callback); callback({...lifecycle}); return () => lifecycleHandlers.delete(callback); },
    onReady(callback) { readyHandlers.add(callback); if (ready) callback(copy(value)); return () => readyHandlers.delete(callback); },
    onChange(callback) { changeHandlers.add(callback); return () => changeHandlers.delete(callback); },
    button(label, action) { const button = document.createElement('button'); button.type='button'; button.textContent=label; button.addEventListener('click',action); return button; },
    mount(node) { document.body.replaceChildren(node); },
    sound,
  });
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data) return;
    if (event.data.type === 'desktop.lifecycle') { lifecycle={visible:event.data.visible!==false,active:event.data.active!==false,readOnly:event.data.readOnly===true}; if(document.body)document.body.inert=lifecycle.readOnly; for(const callback of lifecycleHandlers)callback({...lifecycle}); }
    if (event.data.type === 'desktop.theme' && /^#[0-9a-f]{6}$/i.test(event.data.accent)) document.documentElement.style.setProperty('--app-accent',event.data.accent);
    if (event.data.type !== 'desktop.init') return;
    value = copy(event.data.value ?? null);
    const first = !ready;
    ready = true;
    if (first) for (const callback of readyHandlers) callback(copy(value));
    changed();
  });
  addEventListener('error', (event) => parent.postMessage({type:'app.error',message:String(event.message).slice(0,300)}, '*'));
  addEventListener('unhandledrejection', (event) => parent.postMessage({type:'app.error',message:String(event.reason).slice(0,300)}, '*'));
})();`;

/** Removes the shared runtime before sending app source to an implementation worker. */
export function appSource(html: string): string {
  return html.replace(
    /<script\s+id=["']desktop-app-sdk["'][^>]*>[\s\S]*?<\/script>/giu,
    "",
  );
}

/** Adds the shared runtime before the app's executable code; revisions replace it. */
export function decorateAppHtml(html: string): string {
  const source = appSource(html);
  const sdk = `<script id="desktop-app-sdk">${APP_SDK_SOURCE}</script>`;
  if (/<head(?:\s[^>]*)?>/iu.test(source))
    return source.replace(/<head(?:\s[^>]*)?>/iu, (head) => `${head}${sdk}`);
  return source.replace(
    /<html(?:\s[^>]*)?>/iu,
    (root) => `${root}<head>${sdk}</head>`,
  );
}
