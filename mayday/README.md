# mayday

A cockpit simulator with its own entrypoint. The pilot of a small
single-engine plane has passed out, and you have to land it. An approach
controller talks you down over the radio, from the first mayday call to
stopping on the runway. Every flight starts somewhere new: a random airport,
runway, wind, position, altitude and callsign, and most flights add a
complication or two:

| Condition | What changes |
|---|---|
| Dusk or night | The light; at night the runway, taxiway and towns show as lights. |
| Low clouds | A grey sky below the base, fog inside the layer, a white deck above it. You fly down through it on instruments. |
| Gusts | The wind surges and the plane bumps in roll and pitch. |
| Rough engine | At most part power, surging. |
| Engine failure | No power at all: you glide in. The controller manages your height instead of your power, circling you down when high and sending you straight in when low. |

The agent is a Portal server (`src/server.ts`) whose session is one scene,
the cockpit. The scene flies the plane in the browser; the agent is the
controller's voice.

## Build, then run

`agent.json` starts the agent with `bun dist/agent.js`, and the agent sends
the bundle in `dist/cockpit/` as its scene. Both are built and not in git:

```sh
cd mayday
bun run build          # writes dist/cockpit/, then dist/agent.js
cd ../..
```

Then run it from the repository root, using the selected PIC profile or a direct model endpoint.

```sh
aex run mayday
aex run mayday --api-url https://openrouter.ai/api/v1 \
  --model anthropic/claude-haiku-5.5 --api-token "$KEY"
```

Press Ctrl+] to switch between the radio calls and the cockpit scene in a
Kitty graphics terminal, or run with `--web` to see the cockpit in a browser. Without any model the controller still
answers, from the guidance alone.

To look at the cockpit without an agent, open `dist/cockpit/index.html` in
a browser. It flies a random emergency with no controller. The URL hash picks
the start and the conditions, comma-separated: `final` starts two miles out,
lined up with the runway, and `dusk`, `night`, `clouds`, `gusts`, `rough` and
`failed` set the conditions. For example
`dist/cockpit/index.html#final,night`.

## How it works

- `src/flight.ts`: the flight model, shared by the cockpit and the server. A
  point-mass plane where trim sets the speed and power sets the climb or
  descent, with flaps, gear, stall, wind, gusts, ground effect and engine
  trouble, the scoring of the touchdown, and the random scenarios and their
  conditions.
- `src/guidance.ts`: what a controller would ask for right now, worked out
  from the flight state: the phase of the approach, the heading, altitude and
  speed to fly, flaps and gear, the problems in order of urgency, and the
  control to highlight in the cockpit.
- `src/atc.ts`: the controller's prompt. The model gets the guidance and the
  recent radio exchange and words one short radio call. If the model fails,
  the call is made from the guidance alone.
- `src/agent.ts`: the server. The opening turn installs the cockpit with a
  new scenario. Each cockpit input (`radio`, `alert`, `check`, `outcome`)
  carries the flight state and gets one `atc` output back; `restart` sends a
  new `scenario` to the same cockpit. Everything is rebuilt from the session
  log.
- `src/scene-files.ts`: the built cockpit, read once at start. Its script
  (about 680 KiB) is a session file: each session publishes it the first
  time it installs the cockpit, and the `setScene` names it with a pinned
  `files:` reference, so the event carries only small text.
- `cockpit/`: the scene, built into a bundle (`index.html`, `styles.css`
  and `cockpit.js`). It runs the simulation at 60 steps a second, draws the
  window view (sky, sun or stars, hills, fields and towns, clouds, the
  airport with its numbers, taxiway, hangars and lights, and the plane's
  nose) and the six instruments, and keeps one input waiting while the agent
  is busy, because a scene cannot send during a turn. A reopened cockpit
  resumes, paused, at the last state the controller saw.

## Test

```sh
cd mayday
bun test
bun run typecheck
```

`tests/flight.test.ts` flies twenty random emergencies in each kind of
condition with an autopilot that does only what the controller assigns. In
calm air, gusts, dusk and with a rough engine, every flight must end in a safe
landing; with the engine out, every flight must end with everyone alive and
most of them on the runway. `tests/agent.test.ts` drives the server over HTTP
with a fake model broker.
