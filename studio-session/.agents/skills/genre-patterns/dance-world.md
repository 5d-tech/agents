# Dance and world recipes

Grids: see `SKILL.md`. Rhythm sources vary by region and era; the grids are *starting points* tagged by confidence. Tell the person when something is an approximation.

---
## House (Chicago, deep, tech; Daft Punk-type French house)
- **BPM** 118–128 (Chicago 118–124, deep 120–124, tech/French 122–128). **Swing 0–0.25** (jackin' ≈ 0.25).
- **Drums:** kick `X... X... X... X...`; clap `.... X... .... X...`; closed hat `..x. ..x. ..x. ..x.` (offbeat 8ths) plus 16th ticks `o` at 1,3,5… for shuffle; **open hat on the offbeats** `..X. ..X. ..X. ..X.` (`samples/openhat`, vel 0.7); perc/shaker 16ths vel 0.3–0.45.
- **Bass:** between the kicks: notes at steps 2, 6, 10, 14 (len 2), `synth:bass` MIDI 36–48, vel 0.9. Keeps the kick clear since there's no sidechain lever (the offbeat bass is the "pump").
- **Chords:** `samples/piano/grand-piano` or `synth:organ` stabs on the offbeats (steps 2, 6/10, 14) in minor 7ths (`progressions.md` deep house), or `synth:keys`; 2-bar loop; for French house a **filtered loop**: sweep the `filter` lever over the intro (0.2 → 0.9 over bars 1–4 by editing the lever value per section only if the tools allow; otherwise state it as a live-knob idea).
- **Order:** kick → hat/open hat → clap → bass → chord stabs → perc → pad/lead/fx.
- **Effects:** comp 0.5 on drums/bass (the "pumping" effect, approximation), filter on chords 0.5–0.8, reverb 0.2 on clap, delay 0.2 on stabs, drive 0.2 on bass.
- **Arrangement:** 16 bars better than 8: kick+hat (bars 1–2), bass in (3–4), chords (5–8), riser into a full bar; drop kick for a bar as a breakdown, back in for the drop.

## Techno
- **BPM** 125–140 (confidence medium); swing 0. Kick `X... X... X... X...` hard and long; offbeat hat `..x. ..x. ..x. ..x.`; clap/rim `.... x... .... x...` sparse; rolling 16th bass `synth:sub`/`synth:bass` on a single note, drive 0.5; hypnotic 1–2 note `synth:pluck`/`synth:lead` motif, minor/phrygian; heavy delay (0.3), filter movement. Order: kick → hat → bass → perc → motif → fx.

## UK garage / 2-step
- **BPM** 130–135 (125–138 range). **Swing 0.4–0.65.** Minor 7ths/9ths, dorian.
- **Drums:** kick `X... .... ..x. ....` (beat 1 + the "&" of 3: step 10; this skip is what makes it 2-step); snare/clap `.... X... .... X...` (4, 12); closed hats 16ths `x.x. x.x. …` with swing doing the shuffle, open hat on offbeats `..o. ..o. …`; rim ghost `o` at 7 or 15.
- **Bass:** `synth:sub` rolling, syncopated, len 2–4, MIDI 30–44; or `synth:bass` bounce.
- **Chords/hook:** `synth:keys`/`synth:organ` minor 9th stabs on offbeats, `synth:bell` sparkles, `synth:pluck`; no vocal preset (vocal chops approximated by `synth:lead` short notes).
- **Order:** kick → snare → hats → bass → chords → hook → perc.
- **Effects:** snare reverb 0.3, chord delay 0.25, hat comp, drive on bass 0.2.

## Drum and bass
- **BPM** 170–176 (also written at 85–88 half-time). Swing 0. **Two-step:** kick `X... .... ..X. ....` (0 and 10), snare `.... X... .... X...` (4, 12), hat 8ths `x.x. …` or 16ths with ghost snares `o` at 7 and 14. 
- **Bass:** `synth:sub` long notes (len 8–16) for liquid; `synth:bass` with drive 0.5 growling "reese-style" approximation for heavier; minor. Pads (`synth:pad`) and a `synth:keys` for liquid. Order: drums → bass → pad → keys/lead → perc.

## Disco / funk
- **Disco** 112–124, swing 0–0.15: kick four-on-floor, clap 4/12, offbeat open hat `..X. ..X. ..X. ..X.`, 16th closed hat; **octave bass** (r, r+12 alternating every 8th: `progressions.md`), `synth:strings` swells, `samples/piano/grand-piano` chords on offbeats, `synth:brass` stabs on 6/10/14, `synth:pluck` for clean funk guitar chops (16th muted chops len 1, vel 0.5 with accents). Major/dorian 7ths.
- **Funk** 95–115, swing 0–0.25: kick `X..x ..x. X... ..x.`, snare 4/12 with ghost `o` on 3, 7, 11, 15; hats 16ths; funk bass pattern (`progressions.md`); `synth:keys`/`synth:organ` stabs; brass stabs. Dorian/mixolydian i7–IV7.
- **Order:** drums → bass → keys/guitar-ish pluck → brass/strings → perc.

## Afrobeats
- **BPM** 95–115 (commonly 98–108; confidence medium). **Swing 0–0.2.** **Key:** major/mixolydian/pentatonic major or minor pentatonic; simple loops (`I–vi–IV–V`, i–IV).
- **Rhythm:** interlocking layers; accents on the **tresillo** steps 0, 3, 6, 8, 11, 14. (confidence: medium; exact kick/snare positions vary by track; check by ear and offer to adjust.)
  - kick: `X... ..x. ..x. ....`-style, light, not a hard four-on-floor (steps 0, 6/7, 10).
  - clap/rim: `.... .... ..X. ...x`-type syncopated backbeat or `.... X... .... X...`; keep it light.
  - shaker/hat: steady 16ths vel 0.35–0.55 with accents on tresillo steps (`samples/hat`, `samples/perc`).
  - perc: congas/woodblock via `samples/perc`; a syncopated 2-bar figure.
- **Bass:** `synth:bass` or `synth:sub` bouncy, off the kick, root–fifth, len 2–4; slides rare. A log-drum-like part: low `synth:pluck`/`synth:bass`, short.
- **Chords:** `synth:keys`/`synth:pluck` (guitar-like) rhythmic offbeat pattern, bright; `synth:pad` soft.
- **Order:** kick → shaker → clap/rim → bass → keys/pluck → perc → pad/hook.
- **Effects:** reverb 0.2 on clap, delay 0.2 on pluck, little drive, comp 0.25.

## Amapiano
- **BPM** 108–115 (112–115 typical). Swing 0–0.2. Minor/dorian, jazzy 7th/9th chords.
- **Drums:** soft kick `X... X... X... X...` or lighter on 0, 8 (vel 0.7–0.85), shaker/hat 16ths with accents `x.xx x.xx …` (swing helps), clap/snare on 4 or 12 only, perc.
- **Log drum:** a pitched, syncopated bass part on offbeats and "&"s (sources: two-bar phrase, walking around the chord root). No log-drum preset: use `synth:bass` low, very short (len 1–2), or `synth:pluck` low; MIDI 36–55; notes on steps 2, 3, 6, 10, 11, 14. Say it is an approximation.
- **Chords:** `samples/piano/grand-piano` or `synth:keys` jazzy stabs (`progressions.md` jazzy soul); `synth:pad` for space; sparse bell/pluck lines.
- **Order:** kick → shaker → log-drum bass → piano → pad → perc.
- **Effects:** reverb 0.3 on piano and pad, delay 0.2, comp 0.3.

## Reggaeton / dembow
- **BPM** 88–100 (90–98 typical). Swing 0. **Key:** minor, harmonic minor.
- **Drums:** kick `X... X... X... X...` (quarters; some tracks use beat 1 and "&" of 2, sources vary); the **dembow snare/rim** commonly `...X ..X. ...X ..X.` (steps 3, 6, 11, 14), some tracks accent steps 7 and 15 instead (confidence: medium; try the first, offer the second); hats 8ths `x.x. …`; clap on 12 sometimes.
- **Bass:** `synth:808` sliding on the kicks and offbeats, root and ♭7, MIDI 29–40; plucked synth stab (`synth:pluck`) and `synth:lead` hook; pads minimal.
- **Order:** kick → snare/rim (dembow) → 808 → hook → hats → pad/fx.
- **Effects:** 808 drive 0.3, reverb 0.2 on rim, delay 0.2 on lead.
