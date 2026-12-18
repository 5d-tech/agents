# Instruments: sound choice and starting levers

Values are **starting points** (0..1, contract mapping). Listen and adjust. "—" = leave the lever off (default). Add only the levers shown; they are baked in so the example sounds right; explain each in one line. Always pick drum files by their descriptions from `list_sounds`.

Vibes: **clean**, **dark**, **dusty/lo-fi**, **big/aggressive**, **dreamy**.

## Drum rows (samples)

### kick (`samples/kick/`)
Pick: short punchy for trap/house/pop; round/long (808-style "boom") for boom-bap, R&B; clicky for when an 808 owns the sub.
| vibe | levers |
|---|---|
| clean | volume 0.8 · comp 0.35 |
| dark | volume 0.8 · eqLow 0.6 · comp 0.4 |
| dusty | volume 0.78 · filter 0.7 · drive 0.3 · comp 0.35 |
| big | volume 0.85 · drive 0.35 · comp 0.5 · eqLow 0.6 |
| dreamy | volume 0.7 · filter 0.8 (soft) |
Skip lever: reverb on kick. Plain: *comp* "keeps every kick equally punchy."

### snare (`samples/snare/`) and clap (`samples/clap/`)
Pick: tight crack for boom-bap/G-funk/pop; loose or layered (snare+clap) for trap/pop; soft/rim for lo-fi/R&B.
| vibe | levers |
|---|---|
| clean | volume 0.75 · reverb 0.2 |
| dark | volume 0.75 · reverb 0.3 · eqHigh 0.4 |
| dusty | volume 0.72 · filter 0.7 · drive 0.25 · reverb 0.15 |
| big | volume 0.78 · reverb 0.3 · comp 0.45 · eqHigh 0.6 |
| dreamy | volume 0.65 · reverb 0.4 · delay 0.2 |
Tip: a quiet clap layered under the snare adds width (clap volume 0.5). Plain: *reverb* "makes the snare sound like it's cracking in a room."

### hat (`samples/hat/`) and open hat (`samples/openhat/`)
Pick: tight/short closed hats for trap, drill; looser or shaker-like for lo-fi, afro, house.
| vibe | levers |
|---|---|
| clean | volume 0.55 · eqLow 0.3 · pan 0.5 (or 0.55) |
| dark | volume 0.5 · eqLow 0.3 · filter 0.8 |
| dusty | volume 0.45 · filter 0.6 · eqLow 0.3 |
| big | volume 0.6 · eqHigh 0.6 · eqLow 0.3 |
| dreamy | volume 0.45 · reverb 0.3 · filter 0.75 |
Open hat: same, volume 0.5, pan slightly (0.55–0.6) for width. Plain: *eqLow* "takes the rumble out of the hats so they don't fight the bass."

### perc, rim, crash, fx (`samples/perc/`, `samples/rim/`, `samples/crash/`, `samples/fx/`)
- **perc/rim:** volume 0.45–0.55, pan 0.35 or 0.65, reverb 0.2 (dreamy/afro).
- **crash:** volume 0.5, reverb 0.3; only at the first step of a new section.
- **fx (risers, vinyl, textures):** volume 0.35–0.5. Vinyl: filter 0.8, eqLow 0.3 (keeps rumble out), never louder than the hats. Risers: place in the bar before a drop, reverb 0.25.

## Melodic rows (synth presets)

### 808 (`synth:808`)
Pitched sub with glide. Root MIDI 29–43. No reverb.
| vibe | levers |
|---|---|
| clean | volume 0.8 · drive 0.25 · comp 0.3 |
| dark | volume 0.8 · drive 0.35 · comp 0.35 · filter 0.85 |
| big/aggressive | volume 0.85 · drive 0.5 · comp 0.4 |
| dusty | volume 0.75 · drive 0.3 · filter 0.7 |
| dreamy | volume 0.7 · drive 0.2 · filter 0.8 |
Plain: *drive* "adds crunch so you can hear the bass even on small speakers." Warn: too much drive thins the low end.

### sub (`synth:sub`) and bass (`synth:bass`)
- `synth:sub`: clean low sine-like, for R&B, lo-fi, garage, DnB (long notes). `synth:bass`: punchy mid bass, for funk, G-funk, house, disco, pop (short notes).
| vibe | levers |
|---|---|
| clean | volume 0.75 · comp 0.3 |
| dark | volume 0.75 · filter 0.8 · drive 0.25 |
| dusty | volume 0.7 · filter 0.65 · drive 0.25 |
| big | volume 0.8 · drive 0.4 · comp 0.4 |
| dreamy | volume 0.65 · filter 0.7 |

### keys (`synth:keys`, electric piano) and piano (`samples/piano/grand-piano`, a recorded concert grand; `synth:piano` is a thin synth version for lo-fi or toy sounds)
- keys: R&B, neo-soul, lo-fi, boom-bap, funk, dilla. piano: ballads, pop, soul, jazzy, amapiano, house stabs.
| vibe | levers |
|---|---|
| clean | volume 0.65 · reverb 0.2 · eqLow 0.4 |
| dark | volume 0.6 · filter 0.65 · reverb 0.3 · eqLow 0.35 |
| dusty/lo-fi | volume 0.6 · filter 0.55 · drive 0.3 · reverb 0.25 · eqLow 0.4 |
| big | volume 0.7 · reverb 0.3 · comp 0.3 |
| dreamy | volume 0.6 · reverb 0.45 · delay 0.25 · filter 0.7 |
Plain: *filter* "softens the top so it sounds warm, old, and a little far away."

### pad (`synth:pad`) and strings (`synth:strings`)
- pad: atmosphere, sustained, trap/R&B/pop/lo-fi; strings: drama, soul, ballads, disco swells (use stabs in soul-sample).
| vibe | levers |
|---|---|
| clean | volume 0.55 · reverb 0.3 · eqLow 0.35 |
| dark | volume 0.5 · filter 0.6 · reverb 0.4 · eqLow 0.3 |
| dusty | volume 0.5 · filter 0.55 · reverb 0.3 · eqLow 0.35 |
| big | volume 0.6 · reverb 0.4 · comp 0.3 · eqLow 0.35 |
| dreamy | volume 0.5 · reverb 0.5 · delay 0.2 · filter 0.7 |
Sustained pads: len 16–32, vel 0.5–0.6; pan 0.5 (or width via reverb). Plain: *reverb* "makes it float in a big space."

### the orchestra (recorded; `samples/strings/…`, `samples/brass/…`, `samples/woodwinds/flute`, `samples/percussion/…`)
- Real players, recorded every few notes. Prefer them over `synth:strings`/`synth:brass` whenever the person wants real strings, horns, flute, harp or timpani. Held instruments (violin and cello sections, bowed double bass, French horn, trumpet, flute) sustain for the whole note; plucked and struck ones (pizzicato, plucked bass, harp, timpani, glockenspiel) ring out.
- Ranges (MIDI, where each sounds natural): violins 55–90 · cellos 36–76 · double bass 28–60 · pizzicato 36–88 · harp 28–100 · horn 41–77 · trumpet 54–84 · flute 60–96 · timpani 38–55 · glockenspiel 79–108.
- Voicing: cellos and bass on the root, violins on the top notes; let held chords overlap the bar line by a step so they don't gap. Short notes (len 1–2) on horn or trumpet are stabs; timpani on beat 1 of a section, or fast repeated 16ths for a roll.
| vibe | levers |
|---|---|
| clean | volume 0.65 · reverb 0.3 |
| cinematic/big | volume 0.7 · reverb 0.5 · comp 0.25 · eqLow 0.4 |
| dark | volume 0.6 · filter 0.65 · reverb 0.4 |
| dusty/sampled | volume 0.6 · filter 0.55 · drive 0.2 · reverb 0.3 |
| dreamy | volume 0.55 · reverb 0.55 · delay 0.2 |
Plain: *reverb* "puts the players in a concert hall instead of a small room."

### saxophones (recorded; `samples/woodwinds/alto-sax`, `samples/woodwinds/tenor-sax`)
- Real players, held notes that sustain for the whole note. Alto: brighter, singing, a little raspy (smooth jazz, R&B and boom-bap sax hooks, solos). Tenor: warmer, huskier and lower (late-night soul, jazz lines, horn sections with the trumpet).
- Ranges (MIDI): alto 49–80 · tenor 44–80 (it reaches higher, but thins out).
- Phrasing: sax lines breathe. Leave gaps between phrases, end phrases on longer notes, and use a few short notes (len 1–2) as pickups. Two saxes a third apart, or sax plus trumpet in octaves, make a horn section.
| vibe | levers |
|---|---|
| clean/smooth | volume 0.65 · reverb 0.3 |
| late-night | volume 0.6 · reverb 0.45 · delay 0.15 · filter 0.8 |
| dusty/sampled | volume 0.6 · filter 0.55 · drive 0.2 · reverb 0.25 |
| big/live | volume 0.7 · comp 0.3 · reverb 0.35 |
Plain: *filter* "rounds off the bright edge, like the sax is playing in the next room."

### voice (recorded; `samples/vocals/aah`, `samples/vocals/ah-chops`)
- One low male singer, no words. `aah` is held and sustains for the whole note: choir-like pads (stack three or four notes), a wordless hook, gospel or soul backing. `ah-chops` are short "ah" stabs: rhythmic vocal chops on off-beats or in fast 16th patterns.
- Ranges (MIDI): aah 38–60 · chops 37–72. The singer is low (D2–A♭3); for a brighter, pitched-up chop (house, future bass, pop), play the chops an octave or two up.
- Never claim it sings lyrics. If the person wants words or ad-libs, say the kit's voice is wordless and offer the chops as the closest.
| vibe | levers |
|---|---|
| choir/pad | volume 0.55 · reverb 0.55 · eqLow 0.35 |
| gospel/soul | volume 0.6 · reverb 0.4 · comp 0.25 |
| chops (house, pop) | volume 0.65 · delay 0.25 · reverb 0.25 · eqLow 0.3 |
| dark/haunting | volume 0.5 · reverb 0.6 · filter 0.6 · delay 0.2 |
Plain: *reverb* "puts the singer in a church instead of a vocal booth."

### bluegrass and folk (recorded; `samples/strings/fiddle`, `samples/strings/banjo`, `samples/guitars/acoustic-guitar`, `samples/woodwinds/harmonica`)
- Real players. Fiddle: one bowed violin, held notes sustain for the whole note (lead tunes, long double stops, slides between neighbouring notes). Banjo: bright, twangy and short; it lives on fast rolls (steady 16ths cycling through three or four chord notes). Acoustic guitar: a ringing steel-string flat-top; bluegrass rhythm is a bass note on the beat and a chord (three or four notes at once) on the off-beat ("boom-chick"). Harmonica: a diatonic harp in C, held notes sustain; fills between phrases, bends (a short note a step below sliding up), train chugs (short repeated notes).
- Ranges (MIDI): fiddle 55–93 · banjo 40–79 (sounds best 50–79) · guitar 40–84 · harmonica 60–93. The upright bass is `samples/strings/contrabass-pizz`, root–fifth on beats 1 and 3 (a "two-beat" feel).
- These are acoustic: no drums in classic bluegrass (the mandolin's off-beat chop is the snare; we have no mandolin, so use a soft `samples/rim/` or `samples/perc/` hit on 4 and 12, or the guitar chord). For a modern country or Americana beat, add a soft kick and snare.
| vibe | levers |
|---|---|
| front porch (dry, close) | volume 0.65 · reverb 0.15 |
| live band in a hall | volume 0.65 · reverb 0.35 · comp 0.2 |
| old record | volume 0.6 · filter 0.55 · drive 0.15 · reverb 0.2 |
| modern country | volume 0.7 · comp 0.3 · reverb 0.25 · eqLow 0.35 |
Plain: *reverb* "low means the band is on the porch with you; higher puts them on a stage."

### pluck (`synth:pluck`), bell (`synth:bell`), lead (`synth:lead`)
- pluck: afro, house, pop, guitar-like chops; bell: trap/drill hook, lullaby, sparkle; lead: pop hooks, G-funk whine, rage, melodies.
| vibe | levers |
|---|---|
| clean | volume 0.7 · reverb 0.2 · delay 0.2 |
| dark | volume 0.65 · reverb 0.35 · delay 0.25 · filter 0.8 |
| dusty | volume 0.6 · filter 0.6 · reverb 0.25 · drive 0.2 |
| big/aggressive | volume 0.75 · drive 0.4 · delay 0.25 · reverb 0.25 |
| dreamy | volume 0.6 · reverb 0.45 · delay 0.35 |
Hooks sit above everything: eqLow ~0.35. Plain: *delay* "repeats each note a bit later, like an echo bouncing off a wall."

### organ (`synth:organ`) and brass (`synth:brass`)
- organ: house stabs, gospel, UK garage, disco pad; brass: stabs for funk, soul, disco, hip-hop accents (short, accented).
| vibe | levers |
|---|---|
| clean | volume 0.6 · reverb 0.2 |
| dark | volume 0.55 · filter 0.7 · reverb 0.3 |
| dusty | volume 0.55 · filter 0.6 · drive 0.25 |
| big | volume 0.7 · reverb 0.25 · comp 0.35 |
| dreamy | volume 0.55 · reverb 0.4 · delay 0.2 |
Brass stabs: len 1–2, vel 0.85–1 on accents.

## Artist habits → lever picks (use sparingly)

- **Travis/dark trap:** reverb 0.35–0.5 and delay 0.25 on melodic rows; 808 drive 0.4; dark filter on pads 0.6.
- **Metro:** dry tight drums; reverb only on melody; 808 drive 0.35–0.45.
- **Dre / G-funk:** drums dry, comp 0.4–0.5; lead delay 0.2; clean mix.
- **Dilla / neo-soul / lo-fi:** filter 0.55–0.7 on keys, drive 0.25–0.3, little reverb.
- **Kanye soul era:** filter 0.65–0.8 on soul strings/keys, comp 0.4 drums; **Yeezus-ish:** drive 0.5–0.7, little reverb.
- **Pharrell/Neptunes:** dry and tight: almost no reverb, minimal levers, comp 0.3.
- **Daft Punk:** comp 0.5 on the whole groove (the pumping approximation), filter on loops, no reverb on kick.
- **Billie/Finneas:** low reverb, huge sub (808 drive 0.3), quiet hats (0.35), wide-ish pads, nothing busy.
