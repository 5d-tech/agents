# Hip-hop recipes

Grids: see `SKILL.md`. Tempo is the grid tempo. Confidence notes in (parentheses). Every part you write is original; recipes give shape, not a famous pattern.

---
## Trap (Atlanta; Metro Boomin, Travis Scott, Future-type)
- **BPM** 130–160, typical 140, half-time snare. Also felt as 65–80 on a half grid (then use 16th hats at 130–160). **Swing 0.** **Key:** minor, phrygian, harmonic minor; root F#–C so the 808 root sits at MIDI 30–36.
- **Drums**
  - kick (or none if 808 carries it; if present keep it a short click): `X..X ..X. .... ....` or bounce `X... ...X ..X. ..x.` or sparse `X... .... ..X. ....`
  - clap/snare: `.... .... X... ....` (step 8). Layer `samples/clap` + `samples/snare` quietly for body.
  - hat: 8ths `X.x. x.x. x.x. x.x.` (vel 0.55 on offbeat 8ths); then 16ths `Xxxx xxxx Xxxx xxxx` with vel ramps; last beat of every 2nd bar a roll: steps 12–15 vel 0.45, 0.6, 0.75, 0.9.
  - open hat: step 14 or 6, vel 0.6 (`samples/openhat`).
  - perc: rim/shaker sparse, steps 11 or 15, vel 0.4.
- **808:** `synth:808`; root on step 0, a re-hit on 3 or 7, a slide or fifth on 10; length until the next note; follow the kick steps exactly. 808 ≈ the kick. Notes MIDI 29–43.
- **Instruments, order:** 808 → clap → hats (+ open hat) → hook (`synth:bell`, `synth:pluck`, or `synth:keys` minor 3–6 note loop) → pad/strings for atmosphere → perc/fx.
- **Effects:** 808 drive ~0.3–0.5, comp ~0.3; clap reverb ~0.2; bell reverb ~0.3–0.4 and delay ~0.2; pad filter ~0.6–0.8 so it sits behind; hats eqLow cut (~0.3) and a bit of eqHigh.
- **Arrangement:** bars 1–2 hook + pad, drums from bar 3, hats out in bar 4 with a clap roll (steps 12–15 on the clap row, vel ramp 0.5→0.95), 808 stops for the last beat of bar 8.

## Drill, UK (Brixton/Peckham; 808Melo-type) and NY/Brooklyn
- **BPM** UK ≈ 138–145 (typically 140–144); NY ≈ 140–150 (sources vary; confidence medium). **Half-time feel.** **Swing 0** (the groove comes from hat placement, not swing).
- **Key:** minor/phrygian. UK: darker, sparser; NY: simpler melodies, 808 does more of the harmony (confidence medium; these differences are tendencies, not rules).
- **Drums (typical shape, not a rule):**
  - snare/clap: step 8, often a soft extra at 15 or 3 (`o`).
  - kick: sparse and syncopated, e.g. `X... ..x. ..X. ....` (0, 6, 10) or `X... ...x ..X. .x..`; many drill kicks are *short*, with the 808 slides carrying the weight.
  - hats: 8ths with **bursts**: `x.x. x.xx x.x. xxxx`; true triplet bursts can't be written, so use 16th runs with ramps.
  - perc: sharp rim/snare tick `samples/rim`, step 14 or 15.
- **808:** `synth:808` with **slides on most notes**: write each note so it runs into the next (end at the next start). Notes MIDI 29–43, moving by step or 3rd/5th; a slide into the bar line every 2 bars. The slide feature depends on the engine: listen/ask; if not audible, say so (see report to orchestrator).
- **Melody:** minor 3–5 note loop on `samples/strings/pizzicato` (the classic plucked-strings drill loop), `samples/strings/violin-section`, `samples/woodwinds/flute`, `synth:bell` or `samples/piano/grand-piano` (UK: eerie, sparse; NY: sampled-feel loop). Keep 1–2 octaves above the bass.
- **Order:** 808 → snare/clap → hats → melody → perc/fx. **Effects:** drive 808 ~0.4, hats bright but quiet (vol 0.5), melody reverb ~0.3.
- **Arrangement:** 4-bar loop, drop out kick/808 for a bar before the hook returns.

## Rage (Playboi Carti/Opium-type) (confidence medium)
- **BPM** 140–160 (grid), half-time snare. Swing 0. Key minor.
- **Sound:** bright, detuned, wobbly lead synths (`synth:lead`, very forward, 3–4 note repeated riff), heavily distorted 808 (drive ≥ 0.6), sparse kick, loud clap, hats simple. **Vibe:** aggressive but euphoric.
- **Order:** 808 → clap → lead riff → hats → fx.

## Phonk / Memphis (confidence medium)
- **BPM** 130–150. Minor, dark. Distorted 808 (drive 0.5+), **cowbell** melody (`samples/perc` pick a cowbell if indexed, else `synth:bell` short), sparse kick, clap on 8, triplet hats (approximate with 16ths). Lo-fi tape: filter 0.6–0.75, fx vinyl. Order: kick/808 → clap → cowbell/bell melody → hats → fx.

## Chopped & screwed / Houston (Travis, Screw lineage) 
- **BPM** ≈ 60–75 (the slowed-down feel), swing 0–0.2. Hazy pads, deep 808, slow, heavy reverb and delay, low-pass 0.5–0.7. Clap on 8 or 4+12 at the slow tempo. Order: pad/keys → 808 → clap → hats → perc. (Slow sample-based feel; true chopping isn't available: emulate with a looped 2-bar chord figure played with irregular stutters.)

## Boom-bap (90s NY; Premier/Pete Rock-style shapes)
- **BPM** 85–95 (range 80–100). **Swing 0.4–0.6.** **Key:** minor, dorian, 7th chords.
- **Drums:** kick `X... ...x ..X. ....` (0, 7, 10) or `X..x ..x. ..X. ....`; snare `.... X... .... X...` (4, 12) vel 0.95, optional ghost `o` at 15 or 9; hat 8ths `x.x. x.x. x.x. x.x.` (swing does the rest), open hat step 14 occasionally. Drums are dry, punchy, a bit gritty (`samples/kick` short, `samples/snare` crack).
- **Bass:** `synth:bass`/`synth:sub`, root–fifth patterns (see `music-theory/progressions.md` boom-bap bass), len 2–4.
- **Harmony (the "sample"):** `samples/piano/grand-piano`, `synth:keys`, or `synth:strings` playing a 2-bar loop with sparse rhythmic stabs (keys comping) at filter 0.55–0.7, drive 0.25. A chop feel = stab, rest, stab.
- **Order:** kick → snare → hat → bass → chop (piano/keys/strings) → vinyl fx.
- **Effects:** comp 0.4 on drums; reverb small on snare; low-pass on chop; fx vinyl quiet.
- **Arrangement:** 2-bar loop; remove drums in bar 1, 5 for an intro; add a 1-beat drum break at bar 4/8.

## Soul-sample hip-hop (Kanye 2000s, Just Blaze-type)
- **BPM** 85–100; swing 0.3–0.5; major or minor soul chords, **bright/sped-up feel**: choose a higher register for the chord/vocal-style line (MIDI 64–84 on `synth:strings` or `synth:keys`), short stabbing 8ths with a sharp attack.
- **Drums:** boom-bap grid plus a layered clap on 4 and 12 (`samples/clap` quiet on top of snare), kick heavier (`X..x ..x. ..X. ....`), hats 8ths.
- **Bass:** warm `synth:bass`/`synth:sub`, root and fifth.
- **Strings and brass stabs** (`samples/strings/violin-section`, `samples/brass/french-horn`, `samples/brass/trumpet`, short notes) and `samples/percussion/timpani` hits for drama at section changes.
- **Do not** transcribe a real record's loop. Write a new 2-bar progression, e.g. `vi–IV–I–V` or `ii–V–Imaj7–vi7` (see `progressions.md`).
- **Order:** drums → soul chords → bass → strings/brass accents → hat/perc → vinyl.
- **Effects:** filter 0.65–0.8 (warm, not dull), reverb 0.2 on strings, comp 0.4.

## Dilla / neo-soul feel (J Dilla, D'Angelo, Soulquarians-type) (confidence medium)
- **BPM** 80–95. **Swing 0.3–0.5.** Dorian/minor 7ths, Rhodes (`synth:keys`) and bass.
- **Looseness we *can* write:** kicks off the beat (steps 0, 7, 11, 14 vs the usual 0, 7, 10), snare occasionally one 16th late (step 13 instead of 12, alternate bars, or step 5 instead of 4), ghost snares on 3 or 14 at vel 0.35, hats with uneven velocity. Be honest: "close to the feel, not the real drift" (we cannot nudge microtime).
- **Chords:** keys comp "Dilla" hits (`progressions.md`); bass behind the beat: notes at steps 1 or 3 instead of 0 in some bars (never always).
- **Order:** drums → bass → keys → perc → texture. **Effects:** low-pass 0.65, mild drive, tape-ish; no big reverb.

## Lo-fi hip-hop
- **BPM** 60–90 (70–85 typical); swing 0.4–0.6; key major7/minor9 (dorian/major); mellow.
- **Drums (soft):** kick `X... ..x. ..x. ....`; snare/rim `.... o... .... o...` or `.... x... .... x...` at vel 0.6 (`samples/rim` or soft `samples/snare`); hat 8ths vel 0.35–0.5 (`samples/hat`).
- **Harmony:** `synth:keys` or `samples/piano/grand-piano`, extended chords (`progressions.md` lo-fi), 2-bar loop, vel 0.5–0.7 with small variations; optional `synth:pad`.
- **Bass:** `synth:sub` (soft), root, len 4–8.
- **Textures:** `samples/fx` vinyl crackle/noise (quiet), a gentle `synth:pluck` or `synth:bell` melody.
- **Effects:** filter ~0.5–0.65 on keys and the whole vibe, reverb 0.3, delay 0.15, comp 0.3, drive 0.2 for warmth.
- **Order:** keys → drums → bass → melody → vinyl.
- **Arrangement:** 4-bar loops, very little change; add/remove a layer every 4 bars.

## G-funk (West Coast; early Dre-type)
- **BPM** 85–98; swing 0.1–0.25; key minor/dorian; groove first.
- **Drums:** snare `.... X... .... X...` (4, 12) with a layered clap; kick `X... ...x ..X. ....` or `X..x ..x. ..X. ....`; hat 8ths `x.x. x.x. x.x. x.x.` with soft 16th inserts.
- **Bass:** live-feeling funk bass on `synth:bass`: root, octave, ♭7 in syncopated 16ths with ghosts (`progressions.md` funk bass).
- **Keys:** `synth:keys` rhythmic chords (dorian 7th/9th, `progressions.md` G-funk).
- **Lead:** the signature high, whining, glidey synth (`synth:lead`, MIDI 79–91, minor pentatonic, long notes and slides: check glide behaviour by ear); call and response, simple 2–4 notes.
- **Order:** kick+snare → bass → keys → lead → hats/perc → pad.
- **Effects:** drums dry and loud, lead delay ~0.2, keys reverb 0.2; no heavy distortion.
