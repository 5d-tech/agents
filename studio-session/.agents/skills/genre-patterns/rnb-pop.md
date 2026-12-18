# R&B and pop recipes

Grids: see `SKILL.md`.

---
## R&B: contemporary / slow jam
- **BPM** 60–80 (or 130–160 written half-time); **swing 0–0.3.** **Key:** minor and major with 9ths (`progressions.md` neo-soul), dorian.
- **Drums (sparse, soft):** kick `X... .... ..x. ....` or `X... ...x ..x. ....`; snap/clap on 12 only (`.... .... .... X...`) or 4 and 12 for the 90s slow jam; hats 8ths soft (vel 0.3–0.5) or 16ths with gaps, open hat step 14 occasionally; rim ghost `o` on 3 or 11.
- **Bass:** `synth:808` long sub notes (len 6–16) following the chord roots, or `synth:sub`; few notes per bar; MIDI 29–43.
- **Harmony:** `synth:keys` (electric piano) with 7ths/9ths, slow comp (`progressions.md` hits at s+0 len 6, s+10 len 4), plus `synth:pad` sustaining, soft vel 0.45–0.6.
- **Hook/colour:** `synth:bell` or `synth:pluck` sparse answers; `synth:strings` for the chorus lift.
- **Order:** kick → clap/snap → keys → bass → hats → pad → hook/perc.
- **Effects:** keys reverb 0.3–0.4 + delay 0.15; pad filter 0.7; drums comp 0.3; 808 drive 0.2; wide pan on hat/perc (0.35/0.65).
- **Arrangement:** a verse with keys+bass+light drums, chorus adds pad, strings and hats; drop the drums for the last bar before a chorus.

## R&B: 90s swing / New Jack Swing
- **BPM** 100–115 (confidence medium; NJS roughly 95–115); **swing 0.5–0.75** (swung 16ths). **Key:** minor/major, 7ths.
- **Drums:** kick `X... ..x. X... ..x.`-style syncopation, snare+clap layered on 4 and 12 (loud, gated feel: use reverb 0.3 + comp), hats 16ths with swing `x.xx x.xx x.xx x.xx` softer on odd steps.
- **Bass:** `synth:bass` punchy 16th pattern, root–fifth–octave (funk bass pattern).
- **Keys/brass/organ:** `synth:keys` stabs, `synth:brass` hits (short, step 0 and 6), `synth:organ` pad.
- **Order:** drums → bass → keys → brass stabs → pad.

---
## Pop: dance-pop / modern pop
- **BPM** 100–128 (dance 118–128; mid-tempo 100–112); **swing 0.** **Key:** major or minor; `I–V–vi–IV` (C: `progressions.md`), `vi–IV–I–V` for minor feel.
- **Drums:** kick four-on-floor `X... X... X... X...` (dance) or `X... ...x X... ..x.` (mid-tempo); clap on 4 and 12 (`.... X... .... X...`), layered snare; hats offbeat 8ths `..x. ..x. ..x. ..x.` or 16ths with accents; crash (`samples/crash`) at bar 1 of a new section; riser (`samples/fx`) in the bar before.
- **Bass:** `synth:bass` or `synth:sub`, roots with 8th pulses (`s+0, s+2, s+4,…`, len 2, vel alternating 0.9/0.7) in the chorus, sustained roots in the verse.
- **Harmony:** `samples/piano/grand-piano` or `synth:keys` block chords, `synth:pad`/`synth:strings` sustains.
- **Hook:** `synth:lead` or `synth:pluck` simple, repetitive, within an octave, 2-bar motif repeated with a different ending. **Rule:** the hook should be hummable and repeat 4+ times.
- **Order:** kick → clap → bass → chords → hook → hats → pad/fx.
- **Effects:** lead reverb 0.25 + delay 0.25, pad filter 0.8, drums comp 0.4, keys eqLow cut slightly (0.4).
- **Arrangement (needs bars=16 or 32; 8 = one section):** intro 2 bars (chords+hat), verse 4–8 (kick, bass, chords, no hook), build 2 (riser, snare roll), chorus 8 (everything, hook, crash on first step).

## Pop ballad
- **BPM** 60–80 (also written at 120–160 half-time), **swing 0.** `samples/piano/grand-piano` chords (arpeggio pattern or block), `synth:strings` pad from the second half, `synth:sub` roots, kick soft on 0 and 8, rim/clap on 12 only or none, no hats until the chorus. Reverb 0.35–0.5 on piano/strings. Dynamic lift: raise vel from 0.5 to 0.85 across 8 bars.
