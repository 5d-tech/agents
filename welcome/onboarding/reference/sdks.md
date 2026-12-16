# Choose a shape

Decide what kind of agent to build, and which SDK to build it with.

Every agent is a program that you write. It serves Portal, so any client can reach it, on Agency or anywhere else. There are four common shapes for that program, and each has an SDK that does most of the work. Pick the first one below that fits.

If your agent has any interface of its own, start with a scene app.

## A scene app

**Choose this when** the agent is something the person looks at and touches: a board, a dashboard, a game, a character, a document, a world. That interface is a scene.

You write a `sceneApp` with scene-loop: the state, the views that the scene shows, and the events that change the state. The person raises events from the scene, and the model raises them as tools. A click that only changes the state is answered by your code at once. An event that needs judgment starts a model turn. scene-loop is built on @portal-protocol/core and @5d-tech/agent-core, so you need all three.

Start from Give it a world, or from `examples/tally` in the kit.

## A chat agent

**Choose this when** the agent is a conversation: instructions, a model, and perhaps some tools.

`aex init` writes this one for you. It is a single file on @portal-protocol/core and @5d-tech/agent-core, with one model call per turn. You shape what the model sees and add tools as you need them.

Start from Create your first agent.

## A Pi agent

**Choose this when** the agent should work the way a coding agent does: read and write files, run commands, use skills, and keep going over many steps without you writing the loop.

You call `createAxeAgent` from `@5d-tech/agent-core/pi` and list the modules you want, such as runtime tools or a scene. It needs @portal-protocol/core and @5d-tech/agent-core. Pi is a coding-agent harness (`@earendil-works/pi-coding-agent`), and @5d-tech/agent-core connects it to the host's models and runtime tools.

A Pi agent can show a scene too, and that suits a display the model updates now and then. But the model then handles every action in the scene, and each one takes from a few seconds to a minute. If the scene must respond at once, build a scene app.

Start from `examples/one-file/pi.ts` in the kit. For an agent that makes or changes pictures, start from `examples/painter`.

## Your own server

**Choose this when** none of the above fits: the agent has its own loop or rules, is written in another language, or already exists and needs to speak Portal.

You write the whole program. In TypeScript, @portal-protocol/core gives you the session engine and @5d-tech/agent-core gives you models and tools. In any other language, implement Portal from the specification. Any client that speaks Portal, the Agency app included, can then reach it.

Start from `examples/one-file/echo.ts` in the kit, which is a complete agent in about twenty lines.

## If you are unsure

These questions settle most cases:

1. **Will the person do anything other than type?** If so, build a scene app.
2. **Must anything respond at once,** such as a drag, a game move or a keystroke? Then code must answer it, which means a scene app or your own server.
3. **Is the work open-ended and file-heavy,** like research or coding? Build a Pi agent.
4. **Is it a conversation with a clear job?** Build a chat agent.

Whatever you choose, the agent should still work in a plain conversation. A person can decline a scene, and some clients don't show one.

## The packages

| Package | What it is for |
| --- | --- |
| @5d-tech/scene-loop | Agents with a scene. |
| @5d-tech/agent-core | Models, runtime tools, files and Pi, inside any agent. |
| @pic-protocol/core | Assemble a PIC server for agents with models, memory, tools and permissions. |
| @portal-protocol/core | Serving an agent over Portal, or writing a client. |
| @axe-protocol/core | Your own tools that read, pack and check agent files. Agents don't need it, and `aex pack` and `aex check` already use it. |

### For hosts

@pic-protocol/core is the Node library `aex` uses to provide Personal Intelligence and Context (PIC) for local profiles. It connects the model broker and runtime MCP service to providers, memory and permissions. Install @pic-protocol/core separately in your host project. An agent using `@5d-tech/agent-core` can call the same interfaces on any compatible host.

## Use the tarballs

The kit and the `aex-cli` npm package include matching SDK tarballs under `sdk/`.

`aex init` puts `@portal-protocol/core`, `@axe-protocol/core` and `@5d-tech/agent-core` in your project's `vendor/` folder and points `package.json` at them. Commit that folder, so the project builds anywhere.

To add another package, copy its tarball from the kit and install it. For scene-loop:

```sh
cp "${AEX_HOME:-$HOME/.aex}"/sdk/5d-tech-scene-loop-*.tgz vendor/
npm install ./vendor/5d-tech-scene-loop-*.tgz typebox@1.3.27
```

`typebox` is pinned to the version scene-loop uses.

After you install a newer kit, run `aex sdk update` in your project, then `npm install`, and build again.
