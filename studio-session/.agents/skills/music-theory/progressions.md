# Progressions with MIDI (voice-led)

Each chord is a list of MIDI pitches played together (same `at`, same `len`). Voicings are chosen so each chord moves by a step or less from the last; the last chord leads back to the first. **Bass** gives the root to play separately (monophonic bass track); for an 808 prefer the first number (low) if it is ≥ 28, otherwise the second. Rootless voicings are meant to sit **over a bass that plays the root**.

All lists below were computed by hand; check any pitch you change with `midi-table.md` and the scale table.

## Transposing
Add the semitone shift to every note (chords and bass). From the C-based sets: A = −3, G = −5, F = −7 (or +5), D = +2, E = +4, F# = +6, G# = +8, A# = +10 (or −2), B = +11 (or −1). From the A-based sets: C = +3, D = +5, E = +7 (or −5), G = +10 (or −2), F# = +9 (or −3). Keep chords in 48–72 and bass in 28–55 afterwards; shift by an octave when needed.

## Minor and dark

**Trap/drill, C minor, i–♭VI–♭III–♭VII, 4 chords × 1 bar (voice-led 7ths)**
| chord | notes | bass (808 / bass) |
|---|---|---|
| Cm7 | 48 51 55 58 | 36 / 36 |
| A♭maj7 (C-bass-style inversion) | 48 51 55 56 | 32 / 44 |
| E♭maj7 | 50 51 55 58 | 39 / 39 |
| B♭7 | 50 53 56 58 | 34 / 46 |

For a sparser trap sound play only 2 notes per chord (e.g. 51 55, 51 55, 55 58, 53 58) or only the top note as a bell/pluck melody.

**Moody, A minor, i–♭VI–♭III–♭VII triads** (also **vi–IV–I–V in C major**: same notes, the "axis" pop loop)
| chord | notes | bass |
|---|---|---|
| Am | 57 60 64 | 33 or 45 |
| F | 57 60 65 | 29 or 41 |
| C | 55 60 64 | 36 or 48 |
| G | 55 59 62 | 31 or 43 |

**Phrygian dread, E phrygian, i–♭II (2 chords, 1–2 bars each)**
| chord | notes | bass |
|---|---|---|
| Em | 55 59 64 | 28 or 40 |
| F (♭II major) | 57 60 65 | 29 or 41 |
Shift chords by −12 to place pads lower; keep bass ≥ 28.

**Neo-soul/R&B minor, A minor, i9–iv9–♭VII9–♭IIImaj7 (rootless over bass)**
| chord | notes | bass |
|---|---|---|
| Am9 (rootless) | 52 55 59 60 | 33 or 45 |
| Dm9 (rootless) | 53 57 60 64 | 38 |
| G7(9) (rootless) | 53 57 59 62 | 31 or 43 |
| Cmaj7 | 52 55 59 60 | 36 |

**Dorian funk / G-funk, G dorian, i–IV (Gm7–C9)**
| chord | notes | bass |
|---|---|---|
| Gm7 | 58 62 65 67 | 31 or 43 |
| C9 (rootless) | 58 62 64 67 | 36 |
Two chords × 2 bars each; a minor-pentatonic lead (G Bb C D F) sits above (MIDI 79–91).

**Dorian groove, D dorian, i–IV (Dm7–G7)**
| chord | notes | bass |
|---|---|---|
| Dm7 | 50 53 57 60 | 38 |
| G7 | 50 53 55 59 | 43 |

**Deep house minor, A minor, i7–iv7 (Am7–Dm7)**
| chord | notes | bass |
|---|---|---|
| Am7 | 57 60 64 67 | 45 |
| Dm7 | 57 60 62 65 | 38 |

## Major, mixolydian and soul

**Pop, C major, I–V–vi–IV triads**
| chord | notes | bass |
|---|---|---|
| C | 60 64 67 | 36 or 48 |
| G | 59 62 67 | 31 or 43 |
| Am | 57 60 64 | 33 or 45 |
| F | 57 60 65 | 29 or 41 |

**Afrobeats/ sunny pop, C major, I–vi–IV–V**
| chord | notes | bass |
|---|---|---|
| C | 60 64 67 | 36 |
| Am | 60 64 69 | 33 or 45 |
| F | 60 65 69 | 41 |
| G | 59 62 67 | 43 |

**Jazzy soul, C major, ii9–V7–Imaj7–vi7**
| chord | notes | bass |
|---|---|---|
| Dm9 (rootless) | 53 57 60 64 | 38 |
| G7 | 53 55 59 62 | 43 |
| Cmaj7 | 52 55 59 60 | 36 |
| Am7 | 52 55 57 60 | 33 or 45 |

**Lo-fi, F major, Imaj9–vi9–ii9–V13 (rootless over bass)**
| chord | notes | bass |
|---|---|---|
| Fmaj9 | 57 60 64 67 | 41 |
| Dm9 | 57 60 64 65 | 38 |
| Gm9 | 57 58 62 65 | 43 |
| C13 | 57 58 62 64 | 36 |
(With the root in the bass, Dm9 = D F A C E, Gm9 = G Bb D F A, C13 = C E G Bb D A.)

**Mixolydian groove, G mixolydian, I–♭VII (G–F)**
| chord | notes | bass |
|---|---|---|
| G | 55 59 62 | 43 |
| F | 53 57 60 | 41 |

## Comping patterns (turn a chord into `notes`)

For a chord with pitches P on a bar starting at step `s`:
- **Pad / strings (sustain):** every pitch `{ at: s, len: 16 (or 32 over two bars), vel: 0.55 }`.
- **Whole-note then re-hit (stronger pulse):** `at: s, len: 8` and `at: s+8, len: 8` with vel 0.6 / 0.5.
- **Keys comping (hip-hop/R&B):** hits at s+0 (len 6), s+6 (len 2), s+10 (len 4), vel 0.75 / 0.6 / 0.7.
- **House stabs:** hits at s+2, s+6, s+10, s+14 (the offbeats), len 1–2, vel 0.8 (or just s+2 and s+10).
- **Dilla/neo-soul feel:** hits at s+0 (len 5), s+7 (len 3), s+11 (len 3), vel 0.7 / 0.55 / 0.65.
- **Arpeggio (pluck/bell/piano):** one pitch per 8th (every 2 steps) low→high→middle: P0,P1,P2,P1 repeating; len 2, vel 0.7 (0.85 on the first note of each beat).
- **Top-note melody from chords:** play only the highest pitch of each chord at s+0 and s+8, len 8; add a one-step passing note before the bar line.

### Bass patterns from the root `r` (bar start `s`)
- **Trap 808:** `r` at s+0 (len 3), `r` at s+3 (len 5), `r−2 or r+3` at s+10 (len 6). Slide: let a note run into the next.
- **Boom-bap/soul:** `r` at s+0 (len 4), `r+7 (the fifth)` at s+6 (len 2), `r` at s+8 (len 4), `r+10` or approach note at s+14 (len 2).
- **House offbeat:** `r` at s+2, s+6, s+10, s+14 (len 2), vel 0.9 (keeps out of the kick).
- **Disco octaves:** pairs `r`, `r+12` alternating every 2 steps for the whole bar, len 2, vel 0.8 / 0.7.
- **Funk:** `r` s+0 (len 2), rest, `r` s+3 (len 1, vel 0.5), `r+10` s+6 (len 2), `r` s+8 (len 2), `r+7` s+11 (len 1), `r+5` s+14 (len 2). Mark ghosts at vel 0.4.
