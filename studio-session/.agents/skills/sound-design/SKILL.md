---
name: sound-design
description: Use when choosing the sound for an instrument row (which synth preset or sample group), setting starting lever values, deciding whether to suggest a lever at all, or explaining a lever (volume, pan, reverb, delay, eqLow/Mid/High, filter, drive, comp) in plain words or in depth. Covers kick, snare, clap, hats, 808, bass, keys, piano, pad, strings, pluck, lead, bell, organ, brass, perc, fx.
---

# Sound design and levers

Files: this one (levers, when to use, explanations, mix targets) and `instruments.md` (per instrument: preset or sample group, starting levers by vibe). Which sounds go in which genre: `genre-patterns`.

## What a lever is (contract)

Every value is **0..1**. A track has no lever until you add one (`add_lever`/`set_lever`); a missing lever plays at its default (`leverDefault`).

| lever | default | mapping (contract) | what it does to the sound |
|---|---|---|---|
| `volume` | 0.8 | 0 → −60 dB … 1 → +6 dB, **0.8 ≈ 0 dB** | loudness of the row |
| `pan` | 0.5 | 0 left, 0.5 centre, 1 right | left-right position |
| `reverb` | 0.25 | wet send amount | space/room size |
| `delay` | 0.25 | wet send amount | echo |
| `eqLow` / `eqMid` / `eqHigh` | 0.5 | 0.5 flat, ±12 dB across the range (so 0.25 ≈ −6 dB, 0.75 ≈ +6 dB if linear) | bass / body / shine |
| `filter` | 1 | low-pass cutoff; 1 open, 0 ≈ 200 Hz | muffles the top end |
| `drive` | 0.25 | saturation amount | warmth → grit → distortion |
| `comp` | 0.25 | compression amount | evens out and punches |

**Unconfirmed curves (feel, not facts):** the exact Hz/dB for `filter`, `drive`, `comp`, `reverb`, `delay` beyond the endpoints is the audio engine's choice. Use the "feel" below as a starting point, listen, then correct from what you hear. Do not tell the person a precise Hz or dB number for those. Never state reverb length or delay time as a number.

Note: a lever's `note` field (≤300 chars) is the one-line plain explanation the person sees next to the knob. Use the "plain" lines below, adapted to the instrument ("This makes the snare sound like it's in a bigger room").

## When to suggest a lever (and when not to)

Levers stay hidden unless useful. Default flow: add the instrument with a good sound and **no** levers, except the starting set in `instruments.md` that is baked into the example (so it sounds right). Then:

**Suggest or add a lever when:**
- you used it so the example sounds right (explain it in one line right after the example plays: "I put a little reverb on the snare so it feels like a room");
- it fixes a problem you can name by ear: too dull/harsh/muddy/boomy/dry/too loud/too busy;
- the person asks ("make it darker", "more space", "punchier", "wider");
- the artist's sound depends on it (Travis: reverb and delay; Dre: tight dry drums, compression; lo-fi: filter).

**Do not add a lever when:**
- the row is brand new and the person said "no" to an example (empty row, D9, no levers);
- the person is still choosing a sound or an instrument;
- the effect would be a fourth lever on one row (3 is plenty: keep it to the one or two that matter);
- it would mask a problem the notes should fix (a muddy mix from overlapping notes: fix the part, not the EQ);
- the person never asked and the default is fine.

**How:** propose one lever at a time with one plain line, e.g. "Want more space on the keys? A bit of reverb does that." Offer the **richer explanation** only if they ask ("what is a low-pass filter, really?").

## Plain explanation (for the lever `note`, ≤ 1 sentence) and the richer version

- **volume:** "How loud this instrument is compared to the others." *Richer:* it sets the balance of the mix; a mix is mostly volume choices. Keep the loudest thing the one that matters (usually the kick/808 and snare), and the rest tucked under it. Peaks that sum to loud can distort, so lower things rather than raising everything.
- **pan:** "Where it sits between your left and right ear." *Richer:* panning makes room: keep kick, bass, snare and lead in the middle; spread hats, percussion, pads and answers (a little left/right) so the centre stays clear. Extremes (0 and 1) sound like headphones only.
- **reverb:** "Makes it sound like it's in a bigger room." *Richer:* reverb is the sound of reflections in a space; more reverb pushes a sound back, less brings it forward. It makes a part feel wide and dreamy; too much washes out the beat. Use it on snares, claps, keys, pads, bells; not usually on the 808/kick.
- **delay:** "Adds an echo that repeats the sound a moment later." *Richer:* a delay copies the sound and plays it back later, a few times, fading. It adds bounce and depth without the wash of reverb; on melodies it fills gaps; on a clap or vocal-like lead it makes a trail.
- **eqLow:** "Turns the deep bass up or down." *Richer:* the low EQ shelf controls the weight under ~200 Hz. Cutting it on everything except the kick/808/bass stops the mix going muddy; boosting it on a kick or 808 adds thump.
- **eqMid:** "Turns the body of the sound up or down: the part that makes it sound full or honky." *Richer:* mids are where most instruments' character lives; cut a bit to make room for another instrument, boost a bit to bring one forward.
- **eqHigh:** "Turns the shine and sparkle up or down." *Richer:* highs give crispness (hats, claps, air); too much sounds harsh and sizzling, too little sounds dull or far away.
- **filter:** "Closes the top of the sound, like putting a blanket over the speaker, so it gets darker and softer." *Richer:* a low-pass filter cuts frequencies above a cutoff; lowering it removes brightness and makes a part feel distant, vintage, or lo-fi; moving it over time is the classic build/breakdown effect. At 1 it's fully open; at 0 you only hear deep rumble.
- **drive:** "Adds warm crunch, like turning an amp up until it grits." *Richer:* saturation/distortion clips the waveform and adds harmonics, so a bass gets audible on small speakers and a drum feels harder. A little is warm; a lot is aggressive; too much on a sub loses its low end.
- **comp:** "Evens out the loud and quiet parts so it hits more steadily and punchy." *Richer:* a compressor turns down the loudest peaks, so you can raise the overall level; slower attack lets the first hit punch through. It glues drums together; too much makes everything flat and lifeless.

## Starting mix balance (volume lever, relative; adjust by ear)

| row | volume |
|---|---|
| kick / 808 (the loudest low-end element) | 0.8 |
| snare / clap | 0.72–0.8 |
| bass (when 808 absent) | 0.75 |
| hats (closed) | 0.5–0.6 |
| open hat | 0.5 |
| perc / rim / shaker | 0.45–0.55 |
| keys / piano | 0.6–0.7 |
| lead / bell / pluck (hook) | 0.65–0.75 |
| pad / strings | 0.5–0.6 |
| brass | 0.6–0.7 |
| fx (risers, vinyl) | 0.35–0.5 |

Add only if you see it needed; the default 0.8 is already "unity". Lowering a row is a volume lever on that row (e.g. pad 0.55).

## Low-end rules (the thing beginners get wrong)

1. **One thing owns the sub.** If there's an 808 or sub bass, the kick should be short/clicky or absent; otherwise EQ-cut the kick low (eqLow ~0.35) or shorten the 808.
2. Everything else (hats, keys, pads, strings, lead): `eqLow` ~0.3–0.4 to stay off the bass.
3. 808s need `drive` (~0.3–0.5) so they're audible on laptop speakers.
4. Don't pile reverb on low sounds.

## Common asks → lever recipe

| they say | do |
|---|---|
| "darker / moodier" | filter 0.55–0.7 on keys/pads/lead; minor/phrygian; lower eqHigh 0.4 |
| "brighter / cleaner" | filter 1; eqHigh 0.6–0.65; less reverb |
| "more space / dreamy" | reverb 0.35–0.5 on keys/pad/bell; delay 0.25 |
| "punchier / harder drums" | comp 0.4–0.5 on kick/snare; shorter reverb; drive 0.3 |
| "dirtier / grittier / lo-fi" | drive 0.4–0.5, filter 0.55–0.7, vinyl fx |
| "wider" | pan hats/perc/pads to 0.3/0.7; reverb on a pad |
| "bigger bass / more sub" | drive 0.35 on 808; eqLow 0.6 on bass; kick shorter |
| "too muddy" | eqLow 0.3 on non-bass rows; fix overlapping notes |
| "too harsh" | eqHigh 0.4, filter 0.8, lower drive |
| "less busy" | remove notes first, then lower volume of the busiest row |
