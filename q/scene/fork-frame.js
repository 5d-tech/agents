// Nested fork frame: the shim that gives the fork's page a `window.scene`, and the parent side that listens to it.
// Protocol (all messages carry {q:'q.fork-frame', v:1}):
//   parent -> frame  {type:'events', events:[...], replay:boolean}   recorded or live fork events
//                    {type:'status', status:{...}}
//   frame -> parent  {type:'ready'}                                   the page loaded; the parent replays every event so far
//                    {type:'send', name, data}                        the fork called scene.send: captured, shown, never forwarded to Agency
//                    {type:'gesture'}                                  live session only: the user pressed, touched or typed in the page (trusted events only); the parent counts it only while the frame has focus
//                    {type:'send', id, name, data}                    live session only (frameDocument(html,{live:true})): the parent may forward it to Q as that session's own input
//                    parent -> frame {type:'result', id, ok, error?}  the outcome of a forwarded send; settles the page's promise
//                    scene.openLink / scene.saveFile are captured and shown in both modes; they are never performed
//                    {type:'error', kind:'error'|'rejection'|'render', message}
//                    {type:'file', id, path}                          live page that reads files only: one of the fork's files, by its own path
//                    parent -> frame {type:'fileData', id, ok, blob?, error?}  the parent read it from the fork's folder in Q's chat
//                    parent -> frame {type:'files', files:[...]}      notices of the fork's copied files (scene.onFileAdded)
// Every frame document starts with FRAME_CSP: the frame inherits Q's page's base URL and policy, so without it a fork's page could read any
// file Q's page may (`forks/`, the saved fork copies too). With it the page loads only inline code, data: and blob: URLs, and Q's page hands it
// the fork's own files as blobs.
// The frame has an opaque origin (sandbox="allow-scripts" without allow-same-origin), so messages use targetOrigin '*'
// and the parent trusts only messages whose `source` is that frame's own window.
import { isFunction, isObjectValue, isString } from "../src/runtime-value.ts";
import { applyFrameMessage } from "./fork-test-state.js";
export const FRAME_TAG = "q.fork-frame";
const MAX_NAME = 200,
  MAX_MESSAGE = 500,
  MAX_PREVIEW = 400,
  SEND_TIMEOUT_MS = 130000;

const MAX_FORWARD = 16384,
  MAX_FILE_PATH = 1024,
  FILE_TIMEOUT_MS = 90000,
  MAX_FILE_READS = 8;
/** Agency's scene policy (portal scene-csp.ts sceneDocumentCsp) without 'self': nothing the frame loads can come from Q's scene origin. `data:` scripts are
 * allowed so a scene bundle's module imports, folded into `data:` URLs by the host (fork-relay.ts `foldSceneBundle`), can load. */
export const FRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' data:; style-src 'unsafe-inline'; connect-src data: blob:; img-src data: blob:; font-src data:; media-src data: blob:; frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";
// `files` (a live page that reads session files): its `files/<path>` loads (fetch with a string, URL or Request; the src of img, audio, video and
// source, set in markup, by property or by setAttribute) are served from the fork's copies, which Q's page reads and passes in as Blobs: fetch
// answers with a Response made from the Blob (a sandboxed frame cannot fetch its own blob: URLs), elements get a blob: URL, and an element whose
// file cannot be read gets an `error` event. XMLHttpRequest and CSS url() are not served. `scene.onFileAdded` hears each copy as it arrives, under the fork's own path.
const shimSource = (live, files) => `(function(){
var P='${FRAME_TAG}',LIVE=${live},FILES=${files ? "true" : "false"},handlers=[],statusHandlers=[],fileHandlers=[],files=[],seen=[],status=null,pending={},next=0;
function post(m){try{m.q=P;m.v=1;parent.postMessage(m,'*');}catch(e){}}
function text(v){try{return String((v&&v.message)||v).slice(0,${MAX_MESSAGE});}catch(e){return 'Unknown error';}}
function deliver(fn,a,b){try{fn(a,b);}catch(e){post({type:'error',kind:'render',message:text(e)});}}
window.addEventListener('error',function(e){post({type:'error',kind:'error',message:text(e.error||e.message)});});
window.addEventListener('unhandledrejection',function(e){post({type:'error',kind:'rejection',message:text(e.reason)});});
window.scene={
 onEvent:function(fn){if(typeof fn!=='function')return;handlers.push(fn);for(var i=0;i<seen.length;i++)deliver(fn,seen[i],true);},
 onStatus:function(fn){if(typeof fn!=='function')return;statusHandlers.push(fn);if(status)deliver(fn,status);},
 send:function(name,data){var copy;try{copy=JSON.parse(JSON.stringify(data===undefined?null:data));}catch(e){copy=String(data);}
  if(!LIVE){post({type:'send',name:String(name).slice(0,${MAX_NAME}),data:copy});return Promise.resolve({captured:true,sequence:0});}
  return new Promise(function(resolve,reject){var id=++next;pending[id]={resolve:resolve,reject:reject,timer:setTimeout(function(){delete pending[id];reject(new Error('The live session did not answer.'));},${SEND_TIMEOUT_MS})};post({type:'send',id:id,name:String(name).slice(0,${MAX_NAME}),data:copy});});
 },
 openLink:function(url){post({type:'send',name:'openLink',data:{url:String(url).slice(0,${MAX_PREVIEW})}});return Promise.resolve({captured:true});},
 saveFile:function(name){post({type:'send',name:'saveFile',data:{name:String(name).slice(0,${MAX_PREVIEW})}});return Promise.resolve({captured:true});}
};
var blobs={},waits={},nextFile=0,rel=function(){return null;};
if(FILES){
 window.scene.onFileAdded=function(fn){if(typeof fn!=='function')return;fileHandlers.push(fn);for(var i=0;i<files.length;i++)deliver(fn,files[i]);};
 var PREFIX=new URL('files/',document.baseURI).href;
 rel=function(u){try{var h=new URL(String(u),document.baseURI).href;if(h.indexOf(PREFIX)!==0)return null;var r=h.slice(PREFIX.length).split('#')[0].split('?')[0];return r?decodeURIComponent(r):null;}catch(e){return null;}};
 var fileBlob=function(path){if(!blobs[path])blobs[path]=new Promise(function(resolve,reject){var id=++nextFile;waits[id]={path:path,resolve:resolve,reject:reject,timer:setTimeout(function(){delete waits[id];delete blobs[path];reject(new Error('The test window did not send '+path+'.'));},${FILE_TIMEOUT_MS})};post({type:'file',id:id,path:path});});return blobs[path];};
 var F=window.fetch;
 window.fetch=function(input,init){var url=input&&typeof input==='object'&&typeof input.url==='string'?input.url:input;var path=typeof url==='string'||(typeof URL==='function'&&url instanceof URL)?rel(url):null;if(path===null)return F.call(window,input,init);return fileBlob(path).then(function(b){return new Response(b,{status:200,headers:b.type?{'content-type':b.type}:{}});});};
 var media=function(el){var t=el&&el.tagName;return t==='IMG'||t==='AUDIO'||t==='VIDEO'||t==='SOURCE';};
 var SET=window.Element&&window.Element.prototype.setAttribute,wanted=new WeakMap();
 var serve=function(el,raw){var path=rel(raw);if(path===null)return false;wanted.set(el,raw);fileBlob(path).then(function(b){if(wanted.get(el)!==raw)return;wanted.delete(el);SET.call(el,'src',URL.createObjectURL(b));if(el.tagName==='SOURCE'&&el.parentNode&&typeof el.parentNode.load==='function')el.parentNode.load();},function(e){if(wanted.get(el)!==raw)return;wanted.delete(el);try{el.dispatchEvent(new Event('error'));}catch(x){}post({type:'error',kind:'error',message:text(e)});});return true;};
 if(SET){
  window.Element.prototype.setAttribute=function(n,v){if(media(this)&&String(n).toLowerCase()==='src'&&serve(this,String(v)))return;if(media(this)&&String(n).toLowerCase()==='src')wanted.delete(this);return SET.call(this,n,v);};
  [window.HTMLImageElement,window.HTMLMediaElement,window.HTMLSourceElement].forEach(function(C){var d=C&&Object.getOwnPropertyDescriptor(C.prototype,'src');if(!d||!d.set)return;Object.defineProperty(C.prototype,'src',{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){if(serve(this,String(v)))return;wanted.delete(this);d.set.call(this,v);}});});
  // Markup: the browser's own load of a files/ src is refused by FRAME_CSP; the element is then served the blob.
  var scan=function(el){if(media(el)){var raw=el.getAttribute('src');if(raw&&raw.indexOf('blob:')!==0)serve(el,raw);}if(el.querySelectorAll){var all=el.querySelectorAll('img[src],audio[src],video[src],source[src]');for(var i=0;i<all.length;i++)scan(all[i]);}};
  if(typeof MutationObserver==='function'&&document.documentElement)new MutationObserver(function(list){for(var i=0;i<list.length;i++){var r=list[i];if(r.type==='attributes')scan(r.target);else for(var j=0;j<r.addedNodes.length;j++)if(r.addedNodes[j].nodeType===1)scan(r.addedNodes[j]);}}).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});
 }
}
if(LIVE)['pointerdown','keydown','touchstart'].forEach(function(t){window.addEventListener(t,function(e){if(e.isTrusted)post({type:'gesture'});},true);});
window.addEventListener('message',function(e){
 var m=e.data;if(e.source!==parent||!m||m.q!==P||m.v!==1)return;
 if(m.type==='events'&&Array.isArray(m.events)){for(var i=0;i<m.events.length;i++){seen.push(m.events[i]);for(var j=0;j<handlers.length;j++)deliver(handlers[j],m.events[i],m.replay===true);}}
 else if(m.type==='files'&&FILES&&Array.isArray(m.files)){for(var f=0;f<m.files.length;f++){var file=m.files[f];if(!file||typeof file.path!=='string')continue;delete blobs[file.path];files.push(file);for(var h=0;h<fileHandlers.length;h++)deliver(fileHandlers[h],file);}}
 else if(m.type==='fileData'&&waits[m.id]){var w=waits[m.id];delete waits[m.id];clearTimeout(w.timer);if(m.ok===true&&typeof Blob==='function'&&m.blob instanceof Blob)w.resolve(m.blob);else{delete blobs[w.path];w.reject(new Error(String(m.error||'The test window could not read '+w.path+'.').slice(0,${MAX_MESSAGE})));}}
 else if(m.type==='status'&&m.status&&typeof m.status==='object'){status=m.status;for(var k=0;k<statusHandlers.length;k++)deliver(statusHandlers[k],status);}
 else if(m.type==='result'&&pending[m.id]){var p=pending[m.id];delete pending[m.id];clearTimeout(p.timer);if(m.ok===true)p.resolve({sequence:Number(m.sequence)||0});else p.reject(new Error(String(m.error||'The live session refused the input.').slice(0,${MAX_MESSAGE})));}
});
function ready(){post({type:'ready'});setTimeout(function(){var b=document.body;if(!b||(!b.children.length&&!String(b.textContent||'').trim()))post({type:'error',kind:'render',message:'The page rendered nothing.'});},1500);}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready);else ready();
})();`;
export const SHIM_SOURCE = shimSource(false);
/** The shim for a live session's page: `scene.send` waits for the parent's answer instead of resolving at once. */
export const LIVE_SHIM_SOURCE = shimSource(true);

/**
 * The fork's page with FRAME_CSP as its very first element (after any doctype, so the page keeps its rendering mode; before the page's own
 * markup, so none of it runs or loads first: a meta before `<head>` opens the head itself) and the shim as the first script of its head.
 */
export function frameDocument(html, { live = false, files = false } = {}) {
  // The tags are split so this module can be inlined in a host page's own script element.
  const lt = String.fromCharCode(60),
    shim =
      lt +
      "script>" +
      (live && files
        ? shimSource(true, true)
        : live
          ? LIVE_SHIM_SOURCE
          : SHIM_SOURCE) +
      lt +
      "/script>";
  const csp =
    lt +
    'meta http-equiv="Content-Security-Policy" content="' +
    FRAME_CSP +
    '">';
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html),
    start = doctype ? doctype[0].length : 0;
  const page = html.slice(0, start) + csp + html.slice(start),
    at = start + csp.length;
  const head = /<head(?:\s[^>]*)?>/i.exec(page.slice(at));
  if (head) {
    const end = at + head.index + head[0].length;
    return page.slice(0, end) + shim + page.slice(end);
  }
  return page.slice(0, at) + shim + page.slice(at);
}

const clip = (text, max) =>
  text.length > max ? text.slice(0, max) + "…" : text;
// A string is clipped before it is serialized, so a page cannot make the parent stringify megabytes per message.
const preview = (data) => {
  let text;
  try {
    text = JSON.stringify(isString(data) ? clip(data, MAX_PREVIEW) : data);
  } catch {
    text = String(data);
  }
  return clip(text === undefined ? "null" : text, MAX_PREVIEW);
};

/** Validate a message from the frame. Anything with another shape is null. */
export function parseFrameMessage(data) {
  if (
    data === null ||
    !isObjectValue(data) ||
    data.q !== FRAME_TAG ||
    data.v !== 1
  )
    return null;
  if (data.type === "ready") return { type: "ready" };
  if (data.type === "gesture") return { type: "gesture" };
  if (data.type === "file") {
    if (
      !Number.isSafeInteger(data.id) ||
      data.id < 1 ||
      !isString(data.path) ||
      !data.path ||
      data.path.length > MAX_FILE_PATH
    )
      return null;
    return { type: "file", id: data.id, path: data.path };
  }
  if (data.type === "send") {
    if (!isString(data.name) || !data.name || data.name.length > MAX_NAME)
      return null;
    const message = {
      type: "send",
      name: data.name,
      preview: preview(data.data),
    };
    // A live page's send carries an id and its data: forwarded only when small. The data is serialized once here, so nothing larger is ever kept.
    if (Number.isSafeInteger(data.id) && data.id > 0) {
      let json;
      try {
        json = JSON.stringify(data.data === undefined ? null : data.data);
      } catch {
        json = undefined;
      }
      message.id = data.id;
      if (json === undefined || json.length > MAX_FORWARD)
        message.oversize = true;
      else message.data = JSON.parse(json);
    }
    return message;
  }
  if (data.type === "error") {
    if (
      !["error", "rejection", "render"].includes(data.kind) ||
      !isString(data.message)
    )
      return null;
    return {
      type: "error",
      kind: data.kind,
      message: clip(data.message, MAX_MESSAGE),
    };
  }
  return null;
}

/** A page can post as fast as it likes. Messages past a small burst are dropped without being read, and replays of the recorded events (the costly reply to `ready`) are rationed separately. */
export const FLOOD = {
  burst: 200,
  perSecond: 100,
  readyBurst: 20,
  readyPerSecond: 4,
};
const refill = (bucket, burst, perSecond, now) => {
  bucket.tokens = Math.min(
    burst,
    bucket.tokens + ((now - bucket.at) * perSecond) / 1000,
  );
  bucket.at = now;
  if (bucket.tokens >= 1) {
    bucket.tokens--;
    return true;
  }
  return false;
};
/** Parent side. `frame` is the iframe element (only its `contentWindow` is used). A message counts only when its source is a registered frame's own window. */
export function createFrameHub({ onMessage, now = Date.now }) {
  const frames = new Map();
  const post = (entry, message) => {
    try {
      entry.frame.contentWindow?.postMessage(
        { q: FRAME_TAG, v: 1, ...message },
        "*",
      );
    } catch {}
  };
  const flush = (entry, replay) => {
    const events = entry.events();
    if (entry.sent < events.length) {
      post(entry, { type: "events", events: events.slice(entry.sent), replay });
      entry.sent = events.length;
    }
    const files = entry.files?.() ?? [];
    if (entry.filesSent < files.length) {
      post(entry, {
        type: "files",
        files: files.slice(entry.filesSent),
        replay,
      });
      entry.filesSent = files.length;
    }
  };
  return {
    /** `readFile(path)` (a page that reads files): the fork's file by its own path, as a Blob; only it decides what the page may read. */
    register(testId, frame, events, files, readFile) {
      const existing = frames.get(testId);
      if (existing && existing.frame === frame) {
        existing.events = events;
        existing.files = files;
        existing.readFile = readFile;
        return;
      }
      frames.set(testId, {
        frame,
        events,
        files,
        readFile,
        reads: 0,
        sent: 0,
        filesSent: 0,
        ready: false,
        all: { tokens: FLOOD.burst, at: now() },
        replays: { tokens: FLOOD.readyBurst, at: now() },
        flooded: false,
      });
    },
    unregister(testId) {
      frames.delete(testId);
    },
    /** Post one message to a registered frame (the outcome of a forwarded send). */
    post(testId, message) {
      const entry = frames.get(testId);
      if (entry) post(entry, message);
    },
    has: (testId) => frames.has(testId),
    /** Send events that arrived after the last delivery (live updates once the page is ready). */
    sync(testId) {
      const entry = frames.get(testId);
      if (entry?.ready) flush(entry, false);
    },
    /** Handle a window `message` event. Returns whether it was accepted. */
    handle(event) {
      if (!event || !event.source) return false;
      for (const [testId, entry] of frames) {
        if (entry.frame.contentWindow !== event.source) continue;
        // `ready` is rationed by the replay allowance alone, so a page that chatted heavily before loading still gets its recorded events.
        const isReady =
          event.data !== null &&
          isObjectValue(event.data) &&
          event.data.type === "ready";
        if (
          isReady
            ? !refill(
                entry.replays,
                FLOOD.readyBurst,
                FLOOD.readyPerSecond,
                now(),
              )
            : !refill(entry.all, FLOOD.burst, FLOOD.perSecond, now())
        ) {
          // Said once, so the user learns the page is misbehaving; everything else from it is dropped unread.
          if (!entry.flooded) {
            entry.flooded = true;
            onMessage(testId, { type: "flood" });
          }
          return false;
        }
        const message = parseFrameMessage(event.data);
        if (!message) return false;
        if (message.type === "file") {
          // Answered here, never shown: a few reads at a time, each settled with the bytes or a reason.
          const fail = (error) =>
            post(entry, {
              type: "fileData",
              id: message.id,
              ok: false,
              error: String(
                error instanceof Error ? error.message : error,
              ).slice(0, MAX_MESSAGE),
            });
          if (!isFunction(entry.readFile)) {
            fail("This page cannot read files.");
            return true;
          }
          if (entry.reads >= MAX_FILE_READS) {
            fail("Too many files are being read at once.");
            return true;
          }
          entry.reads++;
          Promise.resolve()
            .then(() => entry.readFile(message.path))
            .then(
              (blob) =>
                post(entry, {
                  type: "fileData",
                  id: message.id,
                  ok: true,
                  blob,
                }),
              fail,
            )
            .finally(() => {
              entry.reads--;
            });
          return true;
        }
        if (message.type === "ready") {
          // A (re)loaded page starts empty: replay everything recorded so far. Recorded data never re-runs anything on the server.
          entry.ready = true;
          entry.sent = 0;
          entry.filesSent = 0;
          flush(entry, true);
        }
        onMessage(testId, message);
        return true;
      }
      return false;
    },
  };
}

/** The scene's wiring: a validated frame message becomes display state on the test's entry and a redraw. It is never sent to Agency or anywhere else. */
export function createForkTestHub({ entryFor, redraw }) {
  return createFrameHub({
    onMessage: (testId, message) => {
      const entry = entryFor(testId);
      if (entry && applyFrameMessage(entry, message)) redraw();
    },
  });
}
