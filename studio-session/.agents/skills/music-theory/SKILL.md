---
name: music-theory
description: Use when choosing key, scale, chords, bass lines, melodies or rhythm, or when turning musical ideas into Beat notes (p, at, len, vel) and drum hits (at in 16ths). Has scale tables, mood-to-key picks, progressions with roman numerals and MIDI notes, voicing and voice-leading rules, bass/melody rules, rhythm and swing, and a MIDI note table.
---

# Music theory for writing beats

Read this when you set the song's `root` and `scale`, write a melodic part, or need a drum grid in step numbers. Extra files beside this one: `progressions.md` (progressions by genre with MIDI), `midi-table.md` (note table). Style recipes by genre are in `genre-patterns`.

## 1. The grid and the data

- Time is in **16th-note steps** from the song's start. 4/4 only. A bar = 16 steps. `step = (bar-1)*16 + stepInBar` (bar 1 = steps 0–15, bar 2 = 16–31).
- Inside a bar: beats at steps **0, 4, 8, 12**; 8th-note offbeats ("&") at **2, 6, 10, 14**; the odd steps are the "e" and "a" 16ths (1=e, 3=a of beat 1, etc.).
- `Note = { p: MIDI pitch 0–127, at: start step, len: length in steps, vel: 0.05–1 }`. `len`: 1 = 16th, 2 = 8th, 3 = dotted 8th, 4 = quarter, 8 = half, 16 = whole bar. Length is clamped to the song end. Notes sort by start.
- `Hit = { at, vel }`. **One hit per step per drum row** (a second hit on the same step replaces the first). Steps are whole numbers (rounded): **no flams, no 32nd rolls, no triplets** on the grid (see §6).
- Velocity guide: accent 0.9–1.0, normal 0.7–0.8, soft/ghost 0.3–0.5. Vary it; a part with every velocity equal sounds like a machine.
- Max 2000 notes; keep parts simple (a 1–2 bar pattern repeated by writing each bar out, since there is no loop op: write the repeated notes into every bar).

## 2. Scales (what `scale` means in `beat.ts`)

Intervals in semitones from the root. Pitch = root pitch class + interval (+12 per octave).

| scale | intervals | colour |
|---|---|---|
| major | 0 2 4 5 7 9 11 | bright, happy, open |
| minor (natural) | 0 2 3 5 7 8 10 | sad, serious; the default hip-hop colour |
| dorian | 0 2 3 5 7 9 10 | minor but warmer, soulful, funky (natural 6th) |
| phrygian | 0 1 3 5 7 8 10 | dark, menacing, Spanish (♭2) |
| mixolydian | 0 2 4 5 7 9 10 | major but bluesy, laid back, funky (♭7) |
| harmonicMinor | 0 2 3 5 7 8 11 | tense, dramatic, "eastern/classical" (raised 7th; major V chord) |
| pentatonicMinor | 0 3 5 7 10 | five notes, safe and bluesy; hard to play a wrong note |
| pentatonicMajor | 0 2 4 7 9 | five notes, sunny, folk/gospel/Afrobeats |
| blues | 0 3 5 6 7 10 | minor pentatonic + ♭5 "blue note" (6); gritty |

`root` sets the pitch class (C=0, C#=1, D=2, D#=3, E=4, F=5, F#=6, G=7, G#=8, A=9, A#=10, B=11). The engine/UI uses root+scale as the song's key; **you** compute the actual MIDI pitches for notes (the harness does not snap notes to the scale).

**Relative keys share notes:** C major = A minor; D dorian uses the same notes as C major, etc. Changing `scale` for a modal feel keeps the same `root` as the tonic you play on.

## 3. Pick key and scale by mood

| want | scale | roots that work well | why |
|---|---|---|---|
| dark, menacing trap | minor, phrygian, harmonicMinor | F#, G, G#, A, A#, B, C (for 808 weight, see §5) | ♭2 and ♭6 give dread |
| cinematic / tense | harmonicMinor, phrygian | A, D, E | exotic leading tone, big V chord |
| sad, emotional, rainy | minor | A, D, E, C#, F# | most natural for slow chords |
| soulful, warm, nostalgic | dorian, mixolydian, major (7th chords) | C, F, G, Bb, Eb | major7/minor7/9 extensions |
| dreamy, lo-fi, late night | major and dorian with maj7/9 | F, Eb, Ab, C | mellow extended chords, filtered |
| happy, uplifting, pop | major, pentatonicMajor | C, G, D, A | simple I–V–vi–IV |
| gritty, blues, swagger | blues, pentatonicMinor | E, A, G, C | blue notes and call-and-response |
| funky, groovy | dorian, mixolydian, pentatonicMinor | E, A, G, D | bass riffs around ♭3/5/♭7 |
| triumphant, big | major, mixolydian | C, D, Bb | stacked brass/strings |
| sunny, dance, island | pentatonicMajor, major, mixolydian | C, G, F | bouncy and open |

Rules of thumb:
- Sub-bass register: low notes under ~MIDI 28 (E1, ≈41 Hz) vanish on laptop speakers. Choose the root so the bass root lands around **MIDI 30–40** (F#1–E2, ≈46–82 Hz). That's why trap lives in F#, G, G#, A, A#, B, C minor.
- **One key per song** (the `root`/`scale` transport) unless you are intentionally writing a modulation. If a part leaves the scale for an expressive reason (a borrowed chord), say so in one line.
- Pick the key for sound, not for editing ease: any root is fine for a person editing by hand.

## 4. Chords

Chord intervals (semitones from the chord root): 
`maj 0 4 7` · `min 0 3 7` · `dim 0 3 6` · `aug 0 4 8` · `sus2 0 2 7` · `sus4 0 5 7` · `maj7 0 4 7 11` · `min7 0 3 7 10` · `dom7 0 4 7 10` · `m7♭5 0 3 6 10` · `add9 0 4 7 14` · `min9 0 3 7 10 14` · `maj9 0 4 7 11 14` · `6 0 4 7 9` · `min6 0 3 7 9`.

Diatonic chords (by scale degree):
- **major:** I maj7 · ii m7 · iii m7 · IV maj7 · V dom7 · vi m7 · vii° m7♭5
- **minor:** i m7 · ii° m7♭5 · ♭III maj7 · iv m7 · v m7 (or V dom7 from harmonic minor) · ♭VI maj7 · ♭VII dom7
- **dorian:** i m7 · ii m7 · ♭III maj7 · IV dom7 · v m7 · vi° m7♭5 · ♭VII maj7
- **mixolydian:** I dom7 · ii m7 · iii° · IV maj7 · v m7 · vi m7 · ♭VII maj7
- **phrygian:** i m · ♭II maj (the signature dark move) · ♭III · iv · v° · ♭VI · ♭vii

Roman numeral → semitones above the key root: I 0, ♭II 1, II 2, ♭III 3, III 4, IV 5, ♭V 6, V 7, ♭VI 8, VI 9, ♭VII 10, VII 11. Lowercase = minor chord, uppercase = major.

### Common moves
- **Minor loops:** i–♭VI–♭III–♭VII · i–♭VII–♭VI–♭VII · i–iv–♭VII–♭III · i–♭VI–iv–V (harmonic minor V) · i–♭II (phrygian).
- **Major loops:** I–V–vi–IV · vi–IV–I–V · I–vi–IV–V · ii–V–I.
- **Soul/jazz:** ii7–V7–Imaj7–vi7 · Imaj7–iv7–♭VII7–Imaj7 · Imaj9–vi9–ii9–V13.
- **Two-chord vamps** (Pharrell, funk, Afrobeats): i–IV (dorian) · I–♭VII (mixolydian).
- Chord changes land on **bar lines** (steps 0, 16, 32, …) or every 2 bars; for faster feel, change every half bar (steps 0, 8).

Worked MIDI in `progressions.md` (several keys, voice-led). To transpose a written chord set: add the same number of semitones to every note.

## 5. Voicings and voice leading (keys, pads, strings)

- **Center of mass:** chords in **MIDI 48–72** (C3–C5). Pads: 48–67. Piano/keys comping: 55–76. Below 48 gets muddy for chords; keep the low octave for bass.
- **Voice leading:** move to the next chord with the smallest total motion. Keep common tones in place; move each other note to the nearest chord tone (usually by 1–2 semitones). Flip inversions rather than jump the whole hand.
- **Spacing:** triads and 7ths in close position (all within an octave) for a tight sound; drop the root's doubling from the chord when the bass has the root, so keys play 3rd/5th/7th/9th and the bass plays the root.
- **Extensions:** soul/R&B/lo-fi: use 7ths and 9ths; trap/drill: bare triads or just root+5th and a bell/pluck top; pop: triads with a sus or add9.
- **Dissonance:** a ♭9 or ♮7 against a minor root is tense (good in dark trap), clashes in sweet songs. Avoid the note a semitone above a held chord tone on a strong beat unless you want crunch.
- **Rhythm of chords:** pads sustain (len = bar or 2 bars, vel 0.5–0.65). Keys comp short: e.g. hit on step 0 (len 6), step 6 (len 2), step 10 (len 4). Stabs: len 1–2.
- **Chord register in steps:** all chord notes share `at`, so they sound together.

## 6. Bass

- **Monophonic**: one bass note at a time; each note ends at or before the next starts (no overlaps).
- **Lock to the kick:** bass onsets land on kick steps. Where the kick is silent, use short passing notes or rests. **If the 808 *is* the kick (trap/drill)**, don't layer a long kick sample on the same steps; use a short click (`samples/kick`) or no kick row.
- **Root on step 0** (the one) of every chord change; then the 5th, octave, or ♭7 as fills. Approach the next chord root by a semitone or whole tone below/above just before the bar line (step 14–15).
- **Length:** 808: `len` runs until the next bass note or choke at a kick (typically 2–8 steps); staccato `synth:bass`: len 1–3; funk bass: 16th-based, len 1–2 with ghost notes (vel 0.4).
- **Register:** `synth:808`: **MIDI 29–43** (F1–G2) mostly, down to 28 minimum; `synth:sub`: 28–48; `synth:bass`: 36–55; house/disco bass: 36–52. Moving an octave up for a bar of fills is fine; stay under MIDI 60.
- **Slides/glide:** `synth:808` glides ("pitched sub with glide"). Use legato (notes that touch or overlap in steps) to get a slide; check what the engine does by listening; if no glide, say nothing about it.

## 7. Melody

- **Range** about an octave and a fifth max for a hook; hooks work within 5–8 scale notes. Keys/leads sit MIDI 60–84; bells and plucks 72–96.
- **Shape:** mostly steps, occasional leaps (3rd, 4th, 5th) followed by a step back the other way. Start phrases on a chord tone (root, 3rd, 5th); end on root, 3rd or 5th, on or near a downbeat.
- **Motif:** invent 3–5 notes, repeat it, vary it (different last note, shifted by a step, an octave up). Hooks repeat; space between phrases is part of the melody.
- **Call and response:** a 1–2 bar phrase, then a 1–2 bar reply that ends on a more stable note.
- **Rhythm:** syncopate: start some notes on the "&" or "a" instead of the beat; don't hit every step. A bar usually has 3–7 notes.
- **Over a loop of 4 chords:** emphasise chord tones on beat 1 of each chord; passing notes on weak steps.
- **Rests:** leave the first beat of some bars empty. Silence is a sound.
- **Dark trap bell melodies:** 3–6 notes, minor/phrygian, repeated per bar, 2 octaves above the bass, slight variation every 2nd bar; vel 0.6–0.9.

## 8. Rhythm basics

- **Straight 16ths:** every step even. **Swing:** `swing` 0 straight … 1 full triplet swing on the **off 16ths (odd steps)**. Reference points (MPC-style; conversion `swing ≈ (pct-50)/16`, which assumes `swing` maps linearly 0→50 % and 1→66 %: *unconfirmed, ask W2/orchestrator*): 54 % ≈ 0.25 (light) · 58 % ≈ 0.5 (medium, boom-bap) · 62 % ≈ 0.75 (heavy) · 66 % = 1 (triplet shuffle).
- Swing delays odd steps only; 8th-note offbeats (2, 6, 10, 14) don't move. It likely affects every track (global `swing`). Use it for boom-bap, lo-fi, R&B, garage, shuffle; leave at 0 for trap, drill, house, pop, afrobeats-straight.
- **Syncopation:** accents on steps that aren't beats: 3 (a of 1), 6 (& of 2), 7 (a of 2), 10 (& of 3), 11, 14. Drum "pocket" often moves a kick to step 7 or 10.
- **Half-time:** snare/clap on beat 3 (step 8) only. **Backbeat:** on beats 2 and 4 (steps 4 and 12). **Double-time:** snare on steps 4 and 12 at a tempo twice as fast.
- **Tresillo (3+3+2):** steps 0, 3, 6, then 8, 11, 14: the base of Afrobeats/dembow/Latin feel. **Clave 3-2:** 0, 3, 6, 10, 12. 
- **Hat rolls on this grid:** use consecutive 16th steps (e.g. 12,13,14,15) with a **velocity ramp** 0.5→0.9. Triplet or 32nd rolls cannot be written; approximate triplet feel with `swing` 1 only when the whole groove wants it.
- **Fills:** one bar in 4 or 8, a different last beat (steps 12–15); never fill every bar.
- **Loop length:** 1-bar loops for trap, 2-bar for most hip-hop, 4-bar chord loops. Add variation at bar 4 and bar 8.
- **Velocity as groove:** hats: downbeats 0.9, offbeats 0.6; snare 0.9–1.0 with ghost notes 0.3–0.4 one step before/after.

## 9. Turning an idea into Beat data (worked example)

*Dark trap, C minor (root "C", scale "minor"), 140 BPM, 2 bars.*

Drums (one row each; `at` in steps; bar 2 = 16–31):
- kick: `x..x......x.....` → hits at 0, 3, 10, and bar 2: 16, 19, 26. Each `{ at, vel: 0.95 }`.
- clap: step 8 and 24, `vel: 0.9`.
- hat: 8ths `at` 0,2,4,…30, `vel` 0.8 on beats / 0.55 off; roll 28,29,30,31 with vels 0.5, 0.6, 0.75, 0.9.
808 (`synth:808`, `kind: melodic`): C1 is MIDI 24 (too low); use C2=36 or Ab1=32. Notes: `{p:36, at:0, len:3, vel:0.95}`, `{p:36, at:3, len:5, vel:0.9}`, `{p:32, at:10, len:6, vel:0.9}`; bar 2 repeats then ends with `{p:34, at:26, len:6}` (Bb1) to approach the next chord.
Bells (`synth:bell`): C minor pentatonic notes (C Eb F G Bb) around MIDI 72–79: `{p:75, at:0, len:2, vel:0.8}` (Eb5), `{p:72, at:4, len:2, vel:0.7}` (C5), `{p:79, at:6, len:2, vel:0.7}` (G5), `{p:77, at:10, len:2, vel:0.75}` (F5). Repeat in bar 2 with the last note changed to `{p:75, at:10}`.

Always check every pitch you write is in the key unless intentional: compute `(p - rootPitchClass) mod 12` and test against the scale's intervals.

See `midi-table.md` for pitches, and `progressions.md` for ready-made voiced chords.
