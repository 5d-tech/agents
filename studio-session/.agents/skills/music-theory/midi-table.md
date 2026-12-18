# MIDI note table

Middle C = **C4 = 60**. `pitch = 12 × (octave + 1) + pitchClass` (C=0, C#=1, D=2, D#=3, E=4, F=5, F#=6, G=7, G#=8, A=9, A#=10, B=11). Add 12 for an octave up.

| note | oct 1 | oct 2 | oct 3 | oct 4 | oct 5 | oct 6 | oct 7 |
|---|---|---|---|---|---|---|---|
| C | 24 | 36 | 48 | 60 | 72 | 84 | 96 |
| C# / Db | 25 | 37 | 49 | 61 | 73 | 85 | 97 |
| D | 26 | 38 | 50 | 62 | 74 | 86 | 98 |
| D# / Eb | 27 | 39 | 51 | 63 | 75 | 87 | 99 |
| E | 28 | 40 | 52 | 64 | 76 | 88 | 100 |
| F | 29 | 41 | 53 | 65 | 77 | 89 | 101 |
| F# / Gb | 30 | 42 | 54 | 66 | 78 | 90 | 102 |
| G | 31 | 43 | 55 | 67 | 79 | 91 | 103 |
| G# / Ab | 32 | 44 | 56 | 68 | 80 | 92 | 104 |
| A | 33 | 45 | 57 | 69 | 81 | 93 | 105 |
| A# / Bb | 34 | 46 | 58 | 70 | 82 | 94 | 106 |
| B | 35 | 47 | 59 | 71 | 83 | 95 | 107 |

(C0 = 12, A0 = 21.)

## Frequencies (for low-end sense, equal temperament, A4 = 440 Hz)
E1 28 ≈ 41 Hz · F1 29 ≈ 44 · F#1 30 ≈ 46 · G1 31 ≈ 49 · G#1 32 ≈ 52 · A1 33 = 55 · A#1 34 ≈ 58 · B1 35 ≈ 62 · C2 36 ≈ 65 · D2 38 ≈ 73 · E2 40 ≈ 82 · A2 45 = 110 · C3 48 ≈ 131 · A3 57 = 220 · C4 60 ≈ 262 · A4 69 = 440 · C5 72 ≈ 523.

## Register guide
| part | MIDI range |
|---|---|
| 808 / sub | 28–43 (stay ≥ 28; laptops lose the rest) |
| bass | 36–55 |
| chords: keys, pads, strings | 48–72 |
| piano comping | 55–76 (left hand down to 43) |
| lead, brass | 60–84 |
| bell, pluck, high arps | 72–96 |

## Pitch classes by key (scale notes, for quick checks)
Offsets from root; add root pitch class, mod 12.
- C minor: C D Eb F G Ab Bb = 0 2 3 5 7 8 10 → pitch classes 0 2 3 5 7 8 10
- A minor: A B C D E F G = 9 11 0 2 4 5 7
- F# minor: F# G# A B C# D E = 6 8 9 11 1 2 4
- G minor: G A Bb C D Eb F = 7 9 10 0 2 3 5
- C major: C D E F G A B = 0 2 4 5 7 9 11
- G major: G A B C D E F# = 7 9 11 0 2 4 6

## Drum hit positions in a bar (16 steps)
```
step: 0  1  2  3 | 4  5  6  7 | 8  9  10 11 | 12 13 14 15
beat: 1  e  &  a | 2  e  &  a | 3  e  &  a  | 4  e  &  a
```
