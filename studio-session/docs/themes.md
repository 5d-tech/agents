# Era themes

The model picks one theme id when it opens the studio (`set_theme`), matching the artist's era or genre. The look lives in `stage/themes.css`; the scene sets `document.documentElement.dataset.theme`. Unsure: `studio`.

- `studio`: default graphite GarageBand look. Use when no era fits, or for a modern artist with no clear era identity.
- `jazz-50s`: Blue Note sleeves. Bebop, hard bop, cool jazz, early R&B and crooners (Miles Davis, Thelonious Monk, Art Blakey, Chet Baker, early Sinatra).
- `motown-60s`: pinstripe blue and yellow. Motown, Stax-adjacent soul, girl groups, early 60s pop (The Supremes, Marvin Gaye, Stevie Wonder, Smokey Robinson, The Temptations).
- `psychedelic-60s`: poster swirl. Psychedelia, late-60s rock, folk-rock, acid soul (Jimi Hendrix, The Doors, Jefferson Airplane, Pink Floyd's early work, Sly and the Family Stone's late 60s).
- `funk-70s`: wood panel, orange-brown stripes. Funk, 70s soul, blaxploitation grooves (James Brown, Parliament, Funkadelic, Isaac Hayes, Curtis Mayfield, Earth, Wind & Fire).
- `disco-70s`: mirror ball, black and gold. Disco, Philly soul, Studio 54 dance (Donna Summer, Bee Gees, Chic, Earth Wind & Fire's dance side, Gloria Gaynor).
- `rock-70s`: tour poster, black and red. Classic and hard rock, arena rock, punk, glam (Led Zeppelin, Queen, AC/DC, Fleetwood Mac, The Ramones).
- `synthwave-80s`: neon grid and scanlines. 80s synth-pop, new wave, electro, retro-futurism (Prince, Michael Jackson, Depeche Mode, The Weeknd's 80s sound, Kavinsky).
- `golden-era-90s`: MPC/SP-1200 grey, cassette, amber LCD. Boom-bap, golden-era hip-hop, 90s R&B, grunge-era sample culture (Wu-Tang, A Tribe Called Quest, Nas, DJ Premier, Dr. Dre's G-funk).
- `y2k-2000s`: chrome and translucent plastic, light. Early 2000s pop, crunk, Neptunes-era hip-hop, R&B, bling (Britney Spears, Destiny's Child, Missy Elliott, Timbaland, early Kanye, OutKast).
- `trap-2010s`: black, purple haze, gold. Trap, drill, cloud rap, mumble rap, 2010s Atlanta and Chicago (Future, Travis Scott, Migos, Metro Boomin, Playboi Carti, Kendrick's darker work).
- `modern-2020s`: clean and minimal, light. Current pop, hyperpop, bedroom pop, current hip-hop and R&B with a fresh sound (Billie Eilish, Tyler, the Creator, Drake's recent work, SZA, Bad Bunny).
- `classical`: parchment, serif, gold, light. Baroque, classical, romantic, orchestral and film score, ambient piano (Bach, Mozart, Beethoven, Chopin, Debussy, Hans Zimmer).
