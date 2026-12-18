# Bluegrass, country and folk recipes

Grids: see `SKILL.md`. Instruments and levers: `sound-design/instruments.md` (bluegrass and folk). There is no mandolin, dobro or electric guitar; nearest picks are in `SKILL.md`.

---
## Bluegrass (Bill Monroe, Flatt & Scruggs, Alison Krauss-type)
- **BPM** 110–140 written as cut time (two big beats a bar; fast breakdowns up to 160); **swing 0** (straight, driving). **Key:** major, sharp keys the instruments ring in (G, A, D, E); I–IV–V, with the occasional ♭VII (G–F) for a "high lonesome" sound.
- **No drum kit.** The off-beat "chop" carries the time: a soft `samples/rim/` or `samples/perc/` hit `.... X... .... X...` (vel 0.4–0.5), or leave drums out and let the guitar chord do it.
- **Bass:** `samples/strings/contrabass-pizz`, root on beat 1 and fifth on beat 3 (`X... .... X... ....`), walking up to the next chord's root on the last beat before a change (len 3–4).
- **Rhythm guitar:** `samples/guitars/acoustic-guitar` "boom-chick": a single bass note (MIDI 40–52) on steps 0 and 8, a three- or four-note chord (MIDI 52–67) on steps 4 and 12, len 2–3. A G run (a quick descending-then-ascending line into the root) ends a phrase.
- **Banjo:** `samples/strings/banjo` forward roll: steady 16ths cycling through three chord notes (e.g. G: 67–62–55, 67–62–55…), vel 0.6–0.8 with the first of each group accented; MIDI 55–79.
- **Lead:** `samples/strings/fiddle` with the melody (len 2–8, MIDI 62–88), long notes and double stops (two notes a third or sixth apart) at the ends of phrases; or `samples/woodwinds/harmonica` fills between the fiddle's phrases.
- **Order:** bass → rhythm guitar → banjo roll → fiddle melody → harmonica fills / chop.
- **Effects:** all dry and close (reverb 0.1–0.2); fiddle comp 0.15; pan the banjo 0.35 and fiddle 0.65 like a band around one microphone.
- **Arrangement:** instruments take turns: bars 1–2 guitar and bass alone, bars 3–4 banjo enters, bars 5–8 the fiddle takes the tune while the banjo thins to quarter notes. Each instrument "takes a break" (solo) while the others drop to rhythm.

## Country / Americana (modern, with a beat)
- **BPM** 75–100 (ballad, "train beat" shuffle) or 110–125 (up-tempo); **swing 0–0.3.** **Key:** major (G, D, A, E), I–V–vi–IV.
- **Drums:** kick `X... .... X... ....`, snare `.... X... .... X...` (soft, `samples/snare/` acoustic), hats 8ths or a brushed `samples/perc/` shaker 16ths at low vel; for the train beat, snare 16ths `oxox oxox oxox oxox` at vel 0.3–0.5 with accents on 4 and 12.
- **Bass:** `samples/strings/contrabass-pizz` root–fifth, or `synth:bass` for a slicker modern sound.
- **Harmony:** `samples/guitars/acoustic-guitar` strummed (four-note chords repeated on 8ths, alternating vel 0.75/0.5), plus `samples/piano/grand-piano` or `synth:organ` sustaining.
- **Hook:** `samples/strings/fiddle` long notes or `samples/woodwinds/harmonica` fills; `samples/strings/banjo` rolls for a "bro-country" or modern Nashville sparkle.
- **Order:** kick+snare → acoustic strum → bass → fiddle/harmonica → banjo or pad.
- **Effects:** modern-country levers (comp 0.3, reverb 0.25); harmonica drive 0.1 for a bluesy edge.

## Folk ballad (singer-songwriter, Appalachian)
- **BPM** 60–90; **swing 0–0.25.** **Key:** major or dorian/mixolydian; slow I–IV–I or i–♭VII–i.
- **Drums:** none, or a soft kick on 1 and a shaker.
- **Guitar:** `samples/guitars/acoustic-guitar` fingerpicked: an alternating bass (root and fifth, MIDI 40–52) on 0, 4, 8, 12 with higher chord notes on the off 8ths (2, 6, 10, 14).
- **Colour:** `samples/strings/fiddle` long held notes (len 8–16) as a drone or slow counter-melody; `samples/woodwinds/harmonica` in the gaps; `samples/strings/banjo` clawhammer-style (a melody note on the beat, a thumb note on the off-beat) for old-time music.
- **Effects:** reverb 0.3–0.4 on fiddle and harmonica, guitar drier (0.2).
