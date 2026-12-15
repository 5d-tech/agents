# Audio engine

## API (`window.Engine`)

`start()`, `setBeat(beat)` (cheap, diffs internally), `play(fromStep = 0, toStep?)`, `stop()`, `isPlaying()`, `isLooping()`, `onStep(fn)`, `preview(trackId)`, `audition(sound, midi = 60)`, `ready()`, `render(beat, tail = 2.5)`.

- `render` plays the whole song once offline at 44.1 kHz stereo, without the metronome, plus `tail` seconds for reverb and releases, and resolves an AudioBuffer. Live playback is unaffected.

- `play(from)` loops the whole song. `play(from, to)` loops just steps `[from, to)`, seamlessly, with the playhead starting at `from`. `isLooping()` returns `{ from, to }` while a range loops, else `null`. `stop()` clears the range; a new `play`/`preview` replaces it.
- `onStep(fn)` is called with real song steps (the range's own step numbers, not offsets).
- `setBeat` while looping keeps the range and clamps it to the song if bars shrink (if nothing is left of it, it loops from step 0 to the new end).

# Lever curves

Every lever is 0..1; `v` is its value. A missing lever plays at its default (`leverDefault` in `beat.ts`: volume 0.8, pan and EQ 0.5, filter 1, others 0.25). Changes glide (time constant 20 ms), so moving a lever while playing does not click.

| Lever | Mapping |
|---|---|
| volume | dB = −60·(1 − v/0.8)^1.6 for v ≤ 0.8 (so 0.8 = 0 dB, 0.4 ≈ −18 dB); 0.8..1 rises linearly to +6 dB; v ≈ 0 is silent |
| pan | −1 (left) .. +1 (right) = 2v − 1 |
| eqLow / eqMid / eqHigh | (v − 0.5)·24 dB: ±12 dB. Low shelf 180 Hz, mid peak 1.1 kHz (Q 0.8), high shelf 5 kHz |
| filter | lowpass cutoff = 200·100^v Hz (v 0 → 200 Hz, 0.5 → 2 kHz, 1 → 20 kHz, open). Resonance Q = 0.7 + 2.2·(1 − v) |
| drive | tanh saturation, 2x oversampled. Input gain 1 + 9v; wet = (0.5 + 0.5v)/(1 + 3v); dry = 1 − 0.85v. 0 is clean |
| comp | per-track compressor: threshold −3 − 27v dB, ratio 1 + 8v (so 0 ≈ off, 1 = −30 dB at 9:1), knee 8 dB, attack 6 ms, release 140 ms |
| reverb | wet send gain = 0.75v into one shared convolver (generated 2.5 s stereo IR, 14 ms pre-delay, darkening tail, highpassed at 220 Hz) |
| delay | wet send gain = 0.6v into one shared ping-pong delay: time = a dotted 8th (3 sixteenths) at the current tempo, feedback 0.35, 3.2 kHz lowpass in the loop |

## Timing

- Swing is linear: odd 16ths are late by swing·(1/3 of a 16th). 0 puts off-16ths at 50% of the 8th note, 1 at 66% (triplet). It applies to all tracks. The metronome clicks only on quarter notes, so swing never moves it.
- A tempo change takes effect on the next beat.
- Hit `roll` of 2, 3 or 4 plays that many evenly spaced repeats inside the one 16th, each ×0.85 the velocity of the last.
- Drum tracks play one voice at a time: a new hit cuts the previous hit's tail (6 ms fade).
- `synth:808` glides (about 60 ms) only when a note starts before the previous 808 note ends. Other presets never glide.
