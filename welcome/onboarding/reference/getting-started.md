# Getting started

Online: https://app.agency/docs/getting-started

Copy the starter prompt into your coding agent to install aex and run or build your first agent.

Copy the starter prompt into your coding agent (Claude Code, Codex, Cursor). It installs aex and helps you run or build an agent. You need Node.js 22 or later.

```text
Help me run or build an agent with aex. First ask me which one I want, and wait for my answer.

Setup, for both:
1. Check that Node is version 22 or later (`node --version`). If it is older, tell me and stop.
2. Check for aex: run `aex --version` and `which -a aex`, then:
   - An "aex kit" version line, or more than one aex on my PATH: tell me which aex runs and where it comes from (the old aex kit links ~/.local/bin/aex to ~/.aex/aex/aex.mjs). Ask me before you switch to npm. If I say yes: for each path `which -a aex` lists, check where it points (`readlink`). Remove only the ones that point to a file ending in aex/aex.mjs; that is the old kit. Never remove the aex that npm installed. Then run `npm install --global @5d-tech/aex-cli`. If AEX_HOME is set, find the line that sets it in my shell profile, show it to me, and ask before removing it; then unset it for this session.
   - No aex: run `npm install --global @5d-tech/aex-cli`.
   - An older version from npm, and the only aex on my PATH: tell me a newer aex is available, then run `npm install --global @5d-tech/aex-cli` to update it.
   - Version 0.1.6 or later, from npm, and the only aex on my PATH: keep it.
   - If an install fails, show me the error and stop.
   - Then run `aex --version` and `which -a aex` again: one aex from npm should remain.
3. Run `aex login`, unless I want to use my own model endpoint. It opens a browser. Wait for me to finish.

If I want to run an agent:
- Help me pick one at https://app.agency/agents. Open it on https://app.agency, or run it here.
- To run it here: this works on an Apple silicon Mac only. First run `aex doctor` and tell me about every problem it shows. Fix what it reports where you can. Then run `aex run @handle/name --web`. It opens the chat in my browser and keeps running until it is stopped, so start it in the background and leave it running. If the browser does not open, give me the `web:` link from its output.

If I want to build an agent:
- Run `aex skills install`.
- Run `bun --version`. Some agent shapes build with Bun 1.3 or later; if it is missing or older, tell me and ask before you install it.
- Read the specs and guides in the docs at https://app.agency/docs.
- When you first run an agent here (`aex run . --web`, or `--tui` in the terminal), run `aex doctor` first and fix what it reports. The terminal chat and desktop scenes need Chromium: if it is missing, run `aex scenes install` and retry. `--web` does not need it.
- Then use the build-agent skill and ask me what to build.
```

Using your own model instead? See Choose a PIC profile. Running an agent locally uses a virtual machine, which is tested on Apple silicon Macs.

Run `aex scenes install` to show scenes in the terminal or a desktop window.

Next, create your first agent, which starts with `aex init my-agent` and gets a reply.

Example agents are in 5d-tech/agents, and the specs, docs and skills are in 5d-tech/protocols.
