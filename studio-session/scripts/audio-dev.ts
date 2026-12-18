// A tiny dev server to listen to the audio engine: bun scripts/audio-dev.ts
// Serves a demo page that loads every stage/audio/*.js, the samples, and a
// hard-coded trap beat with play/stop, tempo, swing and lever sliders.

import { readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
// pack the kit fresh so the page plays what samples/ holds
Bun.spawnSync(["bun", join(import.meta.dir, "pack-kit.ts")], {
  stdout: "inherit",
});
const port = Number(process.env.PORT ?? 5177);

/** The demo page: every stage/audio script, then the demo beat and its
 * controls. */
const page = () => {
  const scripts = readdirSync(join(root, "stage/audio"))
    .filter((f) => f.endsWith(".js"))
    .sort()
    .map((f) => `<script src="stage/audio/${f}"></script>`)
    .join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Studio audio dev</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{color-scheme:dark;--g:12px}
body{margin:0;padding:var(--g);background:#111;color:#ddd;font:13px/1.4 system-ui,sans-serif}
h1{font-size:15px;margin:0 0 var(--g)}
.bar{display:flex;flex-wrap:wrap;gap:var(--g);align-items:center;margin-bottom:var(--g)}
button{background:#2a2a2a;color:#eee;border:1px solid #444;border-radius:6px;padding:6px 12px;cursor:pointer}
button.on{background:#c8553d;border-color:#c8553d}
.track{border:1px solid #333;border-radius:8px;padding:var(--g);margin-bottom:var(--g)}
.track h2{font-size:13px;margin:0 0 8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.levers{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:6px 12px}
label{display:flex;flex-direction:column;font-size:11px;color:#999}
input[type=range]{width:100%}
#meter{height:8px;background:#222;border-radius:4px;overflow:hidden;width:160px}#meter i{display:block;height:100%;width:0;background:#6c6}
.grid{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:var(--g)}
</style></head><body>
<h1>Studio audio engine <small id="status" style="color:#888"></small></h1>
<div class="bar">
 <button id="play">Play</button><button id="stop">Stop</button>
 <label>Tempo <b id="bpmv">140</b><input id="tempo" type="range" min="60" max="200" value="140"></label>
 <label>Swing <b id="swv">0</b><input id="swing" type="range" min="0" max="1" step="0.01" value="0"></label>
 <button id="metro">Metronome</button>
 <span>step <b id="step">-</b></span><div id="meter"><i></i></div>
</div>
<div class="grid" id="audition"></div>
<div id="tracks"></div>
${scripts}
<script>
// Tap the master output for a level meter (dev only).
let analyser;
const origConnect = AudioNode.prototype.connect;
AudioNode.prototype.connect = function (dest, ...r) {
  if (dest && dest.constructor && dest.constructor.name === 'AudioDestinationNode') {
    analyser ||= (() => { const a = this.context.createAnalyser(); a.fftSize = 1024; return a; })();
    origConnect.call(this, analyser);
  }
  return origConnect.call(this, dest, ...r);
};
const PRESETS = ['808','sub','bass','keys','piano','pad','strings','pluck','lead','bell','organ','brass'];
const bars = 4;
const L = (kind, value) => ({ kind, value });
const mk = (id, name, kind, sound, extra = {}) => ({ id, name, kind, sound, hits: [], notes: [], levers: [], mute: false, solo: false, ...extra });
// C minor: Cm, Ab, Bb, Gm
const roots = [36, 32, 34, 31], chords = [[60,63,67,70],[56,60,63,67],[58,62,65,69],[55,58,62,65]];
const t808 = mk('t808','808','melodic','synth:808',{levers:[L('volume',0.85),L('drive',0.3)]});
const kick = mk('kick','Kick','drums','samples/kick/kick-trap-punch.wav',{levers:[L('volume',0.8)]});
const snare = mk('snare','Snare','drums','samples/snare/snare-trap-1.wav',{levers:[L('reverb',0.3)]});
const clap = mk('clap','Clap','drums','samples/clap/clap-808.wav',{levers:[L('volume',0.55),L('reverb',0.35)]});
const hat = mk('hat','Hats','drums','samples/hat/hat-808-closed-1.wav',{levers:[L('volume',0.55),L('pan',0.58)]});
const open = mk('open','Open hat','drums','samples/openhat/openhat-808-1.wav',{levers:[L('volume',0.5)]});
const pad = mk('pad','Pad','melodic','synth:pad',{levers:[L('volume',0.6),L('reverb',0.45),L('filter',0.75)]});
const arp = mk('arp','Arp','melodic','synth:pluck',{levers:[L('volume',0.6),L('delay',0.4),L('reverb',0.3)]});
for (let b = 0; b < bars; b++) {
  const o = b * 16, r = roots[b];
  t808.notes.push({p:r,at:o,len:6,vel:1},{p:r,at:o+6,len:2,vel:0.8},{p:b===3?r+12:r+3,at:o+10,len:4,vel:0.9},{p:r+(b%2?5:0),at:o+14,len:2,vel:0.85});
  for (const s of b%2 ? [0,6,10,11] : [0,7,10]) kick.hits.push({at:o+s,vel:s===0?1:0.85});
  snare.hits.push({at:o+8,vel:0.95}); clap.hits.push({at:o+8,vel:0.9});
  for (let s = 0; s < 16; s += 2) hat.hits.push({at:o+s,vel:s%4===0?0.85:0.55});
  if (b % 2 === 1) for (let s = 12; s < 16; s++) hat.hits.push({at:o+s,vel:0.4+(s-12)*0.15});
  hat.hits.push({at:o+6,vel:0.5,roll:3}); if (b === 3) hat.hits.push({at:o+11,vel:0.6,roll:4});
  open.hits.push({at:o+(b%2?15:6),vel:0.7});
  for (const p of chords[b].slice(0,3)) pad.notes.push({p,at:o,len:16,vel:0.7});
  chords[b].forEach((p,i)=>{ arp.notes.push({p:p+12,at:o+i*2+(i>1?0:0),len:2,vel:0.8-i*0.08},{p:p+12,at:o+8+i*2,len:2,vel:0.7-i*0.05}); });
}
// hat steps can double up at 12..15 in odd bars: keep one per step
const dedupe = (h) => [...new Map(h.map(x=>[x.at,x])).values()].sort((a,b)=>a.at-b.at);
hat.hits = dedupe(hat.hits);
const beat = { v:1, tempo:140, root:'C', scale:'minor', swing:0, bars, metronome:false, persona:null,
  tracks:[t808,kick,snare,clap,hat,open,pad,arp] };
Engine.setBeat(beat);
const $ = (s) => document.querySelector(s);
const push = () => Engine.setBeat(JSON.parse(JSON.stringify(beat)));
$('#play').onclick = async () => { await Engine.start(); await Engine.ready(); Engine.play(0); };
$('#stop').onclick = () => Engine.stop();
$('#tempo').oninput = (e) => { beat.tempo = +e.target.value; $('#bpmv').textContent = beat.tempo; push(); };
$('#swing').oninput = (e) => { beat.swing = +e.target.value; $('#swv').textContent = beat.swing; push(); };
$('#metro').onclick = (e) => { beat.metronome = !beat.metronome; e.target.classList.toggle('on', beat.metronome); push(); };
Engine.onStep((s) => { $('#step').textContent = (s >> 4) + 1 + '.' + ((s & 15) + 1); });
for (const p of PRESETS) {
  const b = document.createElement('button'); b.textContent = p;
  b.onclick = async () => { await Engine.start(); Engine.audition('synth:' + p, p === '808' ? 36 : 60); };
  $('#audition').append(b);
}
const KINDS = ['volume','pan','reverb','delay','eqLow','eqMid','eqHigh','filter','drive','comp'];
const DEF = {volume:.8,pan:.5,eqLow:.5,eqMid:.5,eqHigh:.5,filter:1};
for (const t of beat.tracks) {
  const d = document.createElement('div'); d.className = 'track';
  const h = document.createElement('h2'); h.textContent = t.name + ' ';
  const mb = (txt, key) => { const b = document.createElement('button'); b.textContent = txt; b.onclick = () => { t[key] = !t[key]; b.classList.toggle('on', t[key]); push(); }; return b; };
  const pv = document.createElement('button'); pv.textContent = 'Preview'; pv.onclick = async () => { await Engine.start(); Engine.preview(t.id); };
  h.append(mb('M','mute'), mb('S','solo'), pv);
  if (t.kind === 'melodic') {
    const sel = document.createElement('select');
    for (const p of PRESETS) sel.add(new Option(p, 'synth:' + p, false, t.sound === 'synth:' + p));
    sel.onchange = () => { t.sound = sel.value; push(); };
    h.append(sel);
  }
  d.append(h);
  const lv = document.createElement('div'); lv.className = 'levers';
  for (const k of KINDS) {
    const cur = t.levers.find((l) => l.kind === k)?.value ?? DEF[k] ?? 0.25;
    const lab = document.createElement('label'); lab.textContent = k;
    const r = document.createElement('input'); r.type = 'range'; r.min = 0; r.max = 1; r.step = 0.01; r.value = cur;
    r.oninput = () => { const l = t.levers.find((x) => x.kind === k); if (l) l.value = +r.value; else t.levers.push({kind:k,value:+r.value}); push(); };
    lab.append(r); lv.append(lab);
  }
  d.append(lv); $('#tracks').append(d);
}
Engine.ready().then(() => { $('#status').textContent = 'samples loaded'; });
setInterval(() => {
  if (!analyser) return;
  const a = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(a);
  let m = 0; for (const v of a) m = Math.max(m, Math.abs(v));
  window.__peak = Math.max(window.__peak || 0, m);
  $('#meter i').style.width = Math.min(100, m * 100) + '%';
}, 50);
</script></body></html>`;
};

Bun.serve({
  port,
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    if (path === "/")
      return new Response(page(), { headers: { "content-type": "text/html" } });
    // the packed kit is served where the scene finds it: files/samples/index.json,
    // files/samples/kit-<n>.flac and the orchestra's files/samples/orch-<n>.flac
    const kit = path.match(
      /^\/files\/samples\/(index\.json|(?:kit|orch)-\d+\.flac)$/,
    );
    const kitFile = kit?.[1];
    if (kitFile) {
      const f = Bun.file(join(root, "kit", kitFile));
      if (await f.exists())
        return new Response(f, { headers: { "cache-control": "no-store" } });
    }
    if (/^\/stage\/audio\//.test(path) && !path.includes("..")) {
      const f = Bun.file(join(root, path));
      if (await f.exists())
        return new Response(f, { headers: { "cache-control": "no-store" } });
    }
    return new Response("not found", { status: 404 });
  },
});
console.log(`Audio dev page: http://localhost:${port}/`);
