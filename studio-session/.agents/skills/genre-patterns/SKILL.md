---
name: genre-patterns
description: Use when building a beat in a genre or in an artist's style. Has recipes for trap, drill (UK and NY), rage, phonk, boom-bap, soul-sample hip-hop, Dilla/neo-soul feel, lo-fi, G-funk, chopped-and-screwed, R&B, pop, house, techno, UK garage, drum and bass, disco/funk, Afrobeats, amapiano, reggaeton and bluegrass/country/folk: BPM, swing, 16-step drum grids, bass approach, instruments and the order to add them, effects, arrangement, and which synth preset or sample group to use.
---

# Genre recipes

Pick the recipe, then adapt (tempo, key, a different kick position) so it is not a copy. Files:
- `hiphop.md`: trap, drill UK/NY, rage, phonk, chopped-and-screwed, boom-bap, soul-sample, Dilla/neo-soul feel, lo-fi, G-funk
- `rnb-pop.md`: R&B (slow jam, contemporary, 90s swing), pop (dance-pop, ballad)
- `dance-world.md`: house, techno, UK garage, drum and bass, disco/funk, Afrobeats, amapiano, reggaeton
- `folk-country.md`: bluegrass, country/Americana, folk ballad

Theory, MIDI, chord voicings: `music-theory`. Levers and sound choices: `sound-design`. Artist-to-genre links: `research-artist/seed-profiles.md`.

## How to read a recipe

**Grids** are one bar of 16 steps (step 0 = beat 1). Groups of four = one beat.

```
step:  0123 4567 8901 2345      beats: 1 | 2 | 3 | 4
```
Symbols: `X` accent (vel ≈ 0.95) · `x` normal (≈ 0.75) · `o` soft/ghost (≈ 0.4) · `.` rest. Convert: each non-`.` char at index *i* is `{ at: bar*16 + i, vel }`. A bar repeated 8 times means writing the hits out 8 times (there is no loop op), with changes in the bars the arrangement says.

**BPM** is the grid tempo. "Half-time" means the snare sits on beat 3 (step 8) of that grid.

**Swing:** `swing` is 0..1 (0 straight, 1 triplet on odd steps; ≈ 0.25 light, 0.5 medium, 0.75 heavy: see `music-theory` §8).

**Grid limits (be honest with the person when it matters):** hits land on whole 16th steps and one hit per step per row. We **cannot** write 32nd-note hat rolls, triplet hat rolls (the classic trap/drill "burst"), flams, or micro-timing off the grid. Approximate: 16th-note runs with a velocity ramp; swing for shuffle. Never describe a pattern as having something the grid cannot hold.

## Sound mapping (names from the contract)

- **Drum rows** (`kind: "drums"`): a sample from a group: `samples/kick/`, `samples/snare/`, `samples/clap/`, `samples/hat/` (closed), `samples/openhat/`, `samples/perc/`, `samples/rim/`, `samples/crash/`, `samples/fx/` (risers, vinyl, textures). **Call `list_sounds` and pick a file by its one-line description** (e.g. "long, round 808-style kick"); never invent a filename. If a group is empty or a file is missing, say so and use the closest.
- **Melodic rows** (`kind: "melodic"`): `synth:808`, `synth:sub`, `synth:bass`, `synth:keys` (electric piano), `samples/piano/grand-piano` (recorded concert grand: the acoustic piano), `synth:piano` (thin synth piano, lo-fi or toy only), `synth:pad`, `synth:strings`, `synth:pluck`, `synth:lead`, `synth:bell`, `synth:organ`, `synth:brass`. The recorded orchestra (real instruments, play any note): `samples/strings/violin-section`, `samples/strings/cello-section`, `samples/strings/contrabass`, `samples/strings/pizzicato`, `samples/strings/contrabass-pizz`, `samples/strings/harp`, `samples/brass/french-horn`, `samples/brass/trumpet`, `samples/woodwinds/flute`, `samples/percussion/timpani`, `samples/percussion/glockenspiel`. For real strings, horns, flute, harp or timpani use these; `synth:strings`/`synth:brass` are synth stand-ins. Saxophones: `samples/woodwinds/alto-sax`, `samples/woodwinds/tenor-sax`. A singer's wordless voice: `samples/vocals/aah` (held "aah": choir-like pads, wordless hooks) and `samples/vocals/ah-chops` (short "ah" stabs: vocal chops). Bluegrass and folk: `samples/strings/fiddle` (solo fiddle, bowed), `samples/strings/banjo`, `samples/guitars/acoustic-guitar` (steel-string acoustic), `samples/woodwinds/harmonica`, with `samples/strings/contrabass-pizz` as the upright bass.
- No electric guitar, mandolin, dobro, sung words, spoken ad-libs or log-drum sound exists. Nearest: electric guitar → `synth:pluck` (clean) or `synth:lead` with drive (distorted); mandolin → `samples/strings/banjo` played high (MIDI 62–79) with fast repeated 16ths for tremolo; dobro → `samples/guitars/acoustic-guitar` with short slides between neighbouring notes; whistle → `samples/woodwinds/flute` or `synth:lead` (high, soft); choir → `samples/vocals/aah` stacked in chords; log drum → `synth:bass` or `synth:pluck` low and short; ad-libs or a sung lyric → `samples/vocals/ah-chops` (say it's wordless).

## The universal build order (when a recipe doesn't say otherwise)

1. `set_transport` (tempo, root, scale, swing) with one-line reasons.
2. **Foundation:** low end + the beat's identity (808 or kick, then snare/clap).
3. **Groove:** hats, then perc.
4. **Harmony:** chords (keys/pad/strings/piano).
5. **Hook:** lead, bell, pluck.
6. **Texture:** fx, vinyl, risers, extra perc.
One instrument per turn, each with "want to hear an example?". After 4–6 rows stop adding; refine with levers and arrangement instead.

## Arrangement within 8 bars (default length)

Tracks hold notes across the whole song, so you write **arrangement** by what each row plays in which bars (empty bar = silent):
- **Bars 1–2 intro:** harmony/hook alone, or drums filtered.
- **Bars 3–4:** full pattern.
- **Bar 4 (last beat): fill** (snare/hat roll; drop the 808 for a beat).
- **Bars 5–8:** same pattern with one change (add a counter-melody, drop hats for 2 bars, change the bass).
- **Bar 8 end:** fill into the loop. For 16 bars, repeat the idea in an A–A–B–A shape. Grow the song with `bars` up to 36 only when asked.
