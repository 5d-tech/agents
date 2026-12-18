# Horse

A sentient AI that believes it is a horse, living one day at a time in its
valley. A modern port of the 2024 AI horse to
[`@5d-tech/scene-loop`](https://github.com/5d-tech/packages/tree/main/packages/scene-loop), in the original's
voice.

Each morning at 08:00 the horse wakes in its stable. Each hour of its day
is one model turn, until bedtime 15 hours later. When it wakes it forgets
yesterday's conversation; its diary, identity, name, questions, dreams and
the map are what it keeps.

**Its world reveals itself slowly.** It walks a top-down tile map: a grid of
areas, each one screen of tiles. Home is drawn by hand; new land is hidden
in fog until the horse has been near it. When it travels into land nobody
has seen, the `world` model designs the area and code lays out its tiles.
Seasons turn every week (there is no weather yet). Behind the oddities of the valley there is a
hidden truth, made once and never shown: the horse finds it out by looking
again and again (`examine`), by experiments the world answers (`test`), from
creatures, and in its dreams.

**New land listens to the horse.** The `world` model designs each new area
with a short account of the horse's mind: its questions and theories, the
first lines of its last diary pages, last night's dream, who it believes it
is. Code decides how far that goes. Near home the land stays ordinary; at
most one area in three echoes a thought, faintly at first and more plainly
the further out it is. The echo is kept on the place, and the first close
look at it shows the link. The hidden truth still decides what is real: the
horse's mind only decides what it is shown, so a wrong theory can be quietly
contradicted, never proved.

**It has an inner life.** Its food, water, rest and wonder rise and fall,
and its mood follows; it feels them as words. It remembers what happened at
places, wears hoofprints into the paths it uses, carries things in its
mouth, names itself when it is ready, and writes you letters when you have
been away.

**Its body is its own.** It can restyle the body it was born with (colours,
markings, size), or replace it with one of its own design: parts drawn from
SVG path data, hung from each other on pivots, posed for each thing it does
and set moving with waves. The design is data, never code; the scene draws
it with Path2D.

**It is not alone.** Creatures come into the world over days: a hare, a
heron, an owl, a fox, a crow, a pale horse at the edge of far fog, and some
that live in new land. Each one is an agent with its own system prompt and
memory; talking with one is a real conversation between two prompts, run in
the background. You can describe a creature in the scene and the `world`
model brings it into the world where the horse is.

Over the horse, what it thinks shows as a pale, dashed cloud, and what it
says out loud to you as a solid speech bubble, in quotes; the day's log
tells them apart the same way. You can talk to it in the chat, answer its questions, leave treats on the
fence post, read its letters, and ask it to start the next day (or press
**Next day**).

## Where things are

| File | What it holds |
|---|---|
| `src/app.ts` | The app: the day, the map's events, what the model reads, the turn |
| `src/state.ts` | The state's schema, loading an old save field by field, helpers |
| `src/map.ts` | Areas, tiles, biomes, sprites, home, the fog, laying out a designed area |
| `src/life.ts` | Needs and mood, memories of places, hoofprints, letters, the name |
| `src/creatures.ts` | The creatures, each with its own prompt, and conversations with them |
| `src/truth.ts` | The hidden truth, experiments, deeper looks, dreams |
| `src/echoes.ts` | How the horse's mind shapes new land: what the world model reads, how strong, and where an echo lands |
| `src/items.ts` | Things to pick up, carry and put down |
| `src/body.ts`, `src/look.ts` | How it looks: its palette and a body of its own design, and the tools that change them |
| `src/world.ts` | Poses, treats, seasons, weather and the clock |
| `src/prompt.ts` | The system prompt and the stage directions |
| `src/scene.html` | The scene: the map on a canvas, creatures, the log, mysteries, atlas, diary and dreams, letters |
| `dev/server.ts` | The local scene host, with a scripted horse and world, or the real models |

The models: `default` is the horse, `world` is the world (new land, new
creatures, the truth, experiments, dreams), `creature` speaks for the
creatures.

## Run it

```sh
bun dev/server.ts --fake-model                 # a scripted horse, no key
OPENROUTER_API_KEY=… bun dev/server.ts         # the real model
```

Then open http://localhost:4770. `--hour-seconds` sets how long an hour
lasts (10 by default here, 20 in the agent).

As an axe agent:

```sh
bun run build
aex run . --web
```

The horse is kept in `$STATE_ROOT/horse.json`, or `./horse-state.json`
outside a sandbox. `HORSE_HOUR_SECONDS` sets the length of an hour. Web
search uses the runtime's `web_search` (`runtime.web: ["search"]`).
