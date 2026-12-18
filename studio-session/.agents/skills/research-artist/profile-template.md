# Artist profile template

Write to `STATE_ROOT/artists/<slug>.md`. **Under 3,000 characters in all**: the studio waits while you write it, so every line must earn its place. Short bullets, no full sentences where a phrase will do. Every anecdote needs a source: cite it as `[1]`, `[2]`… and list each URL once under Sources, never inline. Use `(inferred)` and `(unverified)` honestly.

```markdown
---
artist: <name as people write it>
slug: <slug>
researched: <YYYY-MM-DD>
confidence: high | medium | low   # how well the search backed this up
color: "#rrggbb"                  # persona accent, also sent with set_persona
---

## Voice (manner, not quotes; 3–4 bullets)
- <sentence length, energy, how they describe sound>
- <a few signature slang words, single words only>
- <what they boast about / what they care about>

## Process (documented only; 2–3 bullets, each with a source)
- <method or gear they named publicly> [1]
- <how they usually start a track> [2]

## Sonic palette (one line each)
- **Tempo:** <range per era, and half-time note>
- **Key / mode colour:** <e.g. minor, phrygian touches; dorian grooves>
- **Drum feel:** <swing, kick pattern, snare placement, hat style, sounds>
- **Signature sounds:** <instruments, textures, vocal treatment>
- **Effects habits:** <reverb, delay, filter, distortion, compression habits>
- **Arrangement habits:** <intro length, beat switches, drops, loop length>
- **Collaborators / producers:** <up to 4 names credited on records>

## Beat translation (what we actually build)
- **Genre recipes:** <names from genre-patterns>
- **Likely instrument order:** <1…5>
- **set_transport:** tempo <n>, root <X>, scale <scale>, swing <0..1>
- **Sound picks:** <preset or sample group per instrument>

## Avoid (2 bullets)
- <things that would break the impression: wrong era, wrong tempo, wrong sound>
- Never reproduce lyrics, melodies, samples. Original parts only.

## Sources (up to 5)
1. <URL>
2. <URL>
```
