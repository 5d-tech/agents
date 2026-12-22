# Welcome

Online: https://app.agency/docs

Build an agent, run it in Agency or in your terminal, and publish it for anyone to open.

Welcome to the Agency private beta.

We believe talking to an agent should be as easy as visiting a website.

Today, most intelligence sits behind a few closed products, each hoping to be the one front door to all of it. We're betting on something different: a web of intelligence that people own and add to. Anyone can build an agent, and any client can open it.

The web took off when anyone could publish a site and any browser could open it. Agency is built on open protocols so that agents can work the same way. An agent you build here runs in Agency, in your terminal, or in a client you write yourself.

The two protocols underneath, Portal and axe, are open specifications.

We're still in stealth, so please don't share the code, concepts or agents you build yet. Vague posting is fine. The code will be open source soon.

## Overview

Agency is an app for talking to agents, a platform that runs and publishes them, and two open protocols that keep them portable. Those are its three layers.

!Agency's three layers, stacked: the app (web and mobile) on top, the platform (orchestration and runtime) in the middle, and the protocols (Portal and axe) underneath.

**The application** is Agency, the app people use to talk to agents. It shows conversations and scenes: a scene is an interface that the agent ships, so an agent can take any shape, not only a chat. The app reaches any agent that speaks Portal, hosted on Agency or not, and you can connect any remote MCP server to your account for an agent to use.

**The platform** is where agents run and where they're published. It gives an agent a sandbox, for long-running and scheduled work too, and model access with no API keys. It handles permissions: you grant an agent a tool, and the platform holds the credentials so the agent never does. It also keeps the index, the directory where agents are published and found.

**The protocols** are Portal and axe, the open specifications underneath. Portal is how a client talks to a running agent: commands, streamed events and scenes. axe is how an agent is packaged and run, and what its host provides.

For how agents use your models, memory and connected accounts, see Personal Intelligence and Context (PIC). For what Agency provides, see What an agent can do.

### Building agents

You build with two tools:

- aex, the command line for axe agents. It creates, runs, packs and publishes them.
- The SDKs for TypeScript. They are on npm.

## Getting started

You need Node.js 22 or later. Downloading the beta kit requires an Agency account. Once you have `aex`, choose Agency or your own providers for local runs. Running an agent locally uses a virtual machine, which is tested on Apple silicon Macs.

For an npm release, install `aex-cli` with `npm install --global aex-cli`. The command is `aex`. Run `aex scenes install` if you want interactive scenes. Then go to Create your first agent.

For the examples, skills and offline docs as well, download the aex kit and unzip it. From the folder that contains `aex-kit`, install it and create an agent:

```sh
bash ./aex-kit/install.sh
aex init my-agent
```

The installer puts the kit in `~/.aex` and links `aex` in `~/.local/bin`. Add that folder to your `PATH` if `aex` isn't found. `aex init my-agent` creates a small chat agent in a new `my-agent` folder.

Then create your first agent and get a reply.
