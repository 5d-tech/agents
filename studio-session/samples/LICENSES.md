# Sample licences

Every one-shot here is CC0 1.0 (public domain dedication); credit is not required. The one exception is the grand piano, which is CC BY 3.0 and needs credit (below).

## Grand piano (CC BY 3.0)

`_instruments/grand-piano/` (the sound `samples/piano/grand-piano`) is cut from the **Salamander Grand Piano V3** by **Alexander Holm** (Yamaha C5), licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Source: https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html (the 44.1 kHz 16-bit set). Changes: one velocity layer (v10), recordings every three semitones from C1 to C7, mixed to mono, leading silence removed, shortened with a fade-out, raised 6 dB (`_src/make-grand-piano.ts`).

## Orchestra (CC0 1.0)

`_instruments/` violin-section, cello-section, contrabass, pizzicato, contrabass-pizz, harp, french-horn, trumpet, flute, timpani and glockenspiel (the sounds `samples/strings/…`, `samples/brass/…`, `samples/woodwinds/flute` and `samples/percussion/…`) are cut from the **VSCO-2 Community Edition** by Versilian Studios, CC0 1.0 (https://github.com/sgossner/VSCO-2-CE/blob/master/LICENSE). Credit is not required. Changes: one take per recorded pitch from the loudest velocity layer that has it, mixed to mono, leading silence removed, each pitch measured and tuned, held instruments shortened to a seamless sustain loop and the rest faded out, levels matched (`_src/make-orchestra.ts`, which names each source folder).

## Saxophones and voice (CC0 1.0)

Cut the same way (`_src/make-orchestra.ts`, which names each source folder), each from a CC0 1.0 library; credit is not required:

- `_instruments/alto-sax/` (`samples/woodwinds/alto-sax`): **Weresax** by Karoryfer Samples, the alto, loud, first take, condenser mic. https://github.com/sfzinstruments/karoryfer.weresax (LICENSE: CC0 1.0).
- `_instruments/tenor-sax/` (`samples/woodwinds/tenor-sax`): the tenor saxophone, non-vibrato, of the **Versilian Community Sample Library** by Versilian Studios. https://github.com/sgossner/VCSL/blob/master/LICENSE.
- `_instruments/aah/` and `_instruments/ah-chops/` (`samples/vocals/aah`, `samples/vocals/ah-chops`): the sustained and short "a" vowels of sfzinstruments' **legato vocal** set. https://github.com/sfzinstruments/legato_vocal_tutorial (LICENSE: CC0 1.0). The voice's pitch is measured over the part that plays (it wavers), and each note is tuned to it.

## Bluegrass (CC0 1.0)

Cut the same way (`_src/make-orchestra.ts`, which names each source folder), each from a CC0 1.0 library; credit is not required:

- `_instruments/fiddle/` (`samples/strings/fiddle`): the solo violin, arco with vibrato, of the **VSCO-2 Community Edition** by Versilian Studios. https://github.com/sgossner/VSCO-2-CE/blob/master/LICENSE.
- `_instruments/banjo/` (`samples/strings/banjo`): **ganjo** by itsclipping, an SX 6-string guitar banjo. https://github.com/sfzinstruments/ganjo (repository licence: CC0 1.0). Its files are named an octave above the measured pitch; the measurement is used.
- `_instruments/acoustic-guitar/` (`samples/guitars/acoustic-guitar`): the 2017 Martin HD28 steel-string guitar by **Jeff Learman** in the **Discord SFZ GM Bank** (`Discord GM/Melodic/026-Acoustic Guitar (steel)`). https://github.com/sfzinstruments/Discord-SFZ-GM-Bank; the licence is stated in the instrument's SFZ header ("License: Creative Commons CC0"), as the repository has no licence file.
- `_instruments/harmonica/` (`samples/woodwinds/harmonica`): the Hohner Special 20 in C, normal sustains, of the **Versilian Community Sample Library**. https://github.com/sgossner/VCSL/blob/master/LICENSE.

## Synthesized (own work, CC0)

These are rendered offline by `_src/render-synth.ts` (nothing sampled): kick-808-short.wav, kick-808-boom.wav, kick-trap-punch.wav, snare-trap-1.wav, snare-trap-tight.wav, snare-electro-fat.wav, clap-808.wav, clap-808-tight.wav, clap-808-long.wav, hat-808-closed-1.wav, hat-808-closed-2.wav, openhat-808-1.wav, openhat-808-2.wav, rim-808.wav, crash-noise.wav, perc-tom-808.wav, perc-blip.wav, fx-riser-4s.wav, fx-downsweep-noise.wav, fx-vinyl-crackle.wav.

## Third-party one-shots

Found through the CC0 "CueHarbor Sound Library" index (https://huggingface.co/datasets/cueharbor/sound-library, cc0-1.0), then checked against the upstream repositories' own LICENSE files (all are the CC0 1.0 Universal text):

- Karoryfer Gogodze Phu Vol II: https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/blob/master/LICENSE
- Versilian Community Sample Library (VCSL): https://github.com/sgossner/VCSL/blob/master/LICENSE
- VSCO-2 Community Edition: https://github.com/sgossner/VSCO-2-CE/blob/master/LICENSE
- Kenney Sci-Fi Sounds: https://kenney.nl/assets/sci-fi-sounds (Kenney publishes its audio packs as CC0; not checked against a licence file inside the zip)

Each was trimmed to a short length, faded out at the end, and converted to 16-bit 44.1 kHz WAV. They are stored here as lossless FLAC (same samples, smaller files).

| File | Licence | Upstream source |
|---|---|---|
| kick/kick-acoustic-1.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/ks_vl4_rr1.wav |
| kick/kick-acoustic-2.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/ks_vl6_rr1.wav |
| kick/kick-acoustic-3.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/ks_vl2_rr2.wav |
| snare/snare-acoustic-1.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/sc_vl4_rr1.wav |
| snare/snare-acoustic-2.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/sc_vl6_rr2.wav |
| snare/snare-acoustic-3.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/sc_vl2_rr1.wav |
| clap/clap-room-1.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Claps/Clap_rr1.wav |
| clap/clap-room-2.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Claps/Clap_rr3.wav |
| clap/clap-room-3.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Claps/Clap_rr5.wav |
| hat/hat-closed-1.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/hc_vl3_rr1.wav |
| hat/hat-closed-2.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/hc_vl1_rr2.wav |
| hat/hat-tight-1.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/ht_vl4_rr1.wav |
| hat/hat-tight-2.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/ht_vl2_rr1.wav |
| openhat/openhat-acoustic-1.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/ho_vl2_rr1.wav |
| openhat/openhat-acoustic-2.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/ho_vl4_rr2.wav |
| rim/rim-sidestick-1.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/ss_vl3_rr1.wav |
| rim/rim-sidestick-2.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/ss_vl1_rr1.wav |
| rim/rim-shot-1.wav | CC0-1.0 | https://github.com/sfzinstruments/karoryfer.gogodze-phu-vol-ii/tree/master/Samples/oh_mic/se_vl3_rr1.wav |
| crash/crash-1.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Clash%20Cymbals%201/cymbal_crash1_short1.wav |
| crash/crash-2.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Clash%20Cymbals%201/cymbal_crash1_mf1.wav |
| crash/crash-3.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Clash%20Cymbals%202/cymbal_crash2_mp1.wav |
| perc/perc-cowbell-1.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Cowbells/Cowbell1_Normal_v3_rr1_Mid.wav |
| perc/perc-conga-1.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Membranophones/Struck%20Membranophones/Conga/Conga_HitN_v2_rr1_Sum.wav |
| perc/perc-woodblock-1.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Woodblock/wood_click_ff.wav |
| perc/perc-shaker-1.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Shaker%2C%20Small/Mid_ShakerDouble_Down_rr1.wav |
| perc/perc-tambourine-1.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Tambourine%201/Tamb1_Hit_v2_rr1_Mid.wav |
| perc/perc-claves-1.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Idiophones/Struck%20Idiophones/Claves/Claves1_Hit_v3_rr1_Mid.wav |
| fx/fx-zap-1.wav | CC0-1.0 | https://github.com/sgossner/VSCO-2-CE/tree/master/Percussion/zap1_v1.wav |
| fx/fx-zap-3.wav | CC0-1.0 | https://github.com/sgossner/VSCO-2-CE/tree/master/Percussion/zap3_v1.wav |
| fx/fx-impact-1.wav | CC0-1.0 | https://kenney.nl/assets/sci-fi-sounds#Audio/lowFrequency_explosion_000.ogg |
| fx/fx-siren-1.wav | CC0-1.0 | https://github.com/sgossner/VCSL/tree/master/Aerophones/Free%20Aerophones/Siren/Main_SirenWhistle-005.wav |
| fx/fx-laser-1.wav | CC0-1.0 | https://kenney.nl/assets/sci-fi-sounds#Audio/laserLarge_001.ogg |
