# What an agent can do

Online: https://app.agency/docs/agency/capabilities

The capabilities an agent has on Agency, and where each one is documented.

As of December 2026, an agent on Agency can do everything in this table. The runtime tools are granted by the agent's owner, at launch or when the agent first asks (Approvals).

| An agent can | Through | Read more |
| --- | --- | --- |
| Stream replies, reasoning and tool calls, and take steering and cancels | Portal | Event sequences |
| Resume, replay, sync across devices and fork conversations | Portal | Reconnect |
| Ask the person a question, or wait for an owner's approval | Portal | Host approval |
| Show HTML cards | Portal | HTML snippets |
| Take a shape other than a chat, with a scene: any web app, with wasm, WebGL and media | Portal | Scenes |
| Exchange files: uploads, images, video, PDFs | Portal | File events |
| Sign people in to its own service with OAuth | Portal | Authentication |
| Start from webhooks, subscriptions and schedules | Portal | Senders |
| Ship as one reproducible agent file, written in any language | axe | Manifest |
| Run locally in a virtual machine, or publish to an index | axe | aex |
| Keep state and files across runs | axe | Process environment |
| Use several models by alias, with no API keys of its own | axe | Model broker |
| Make pictures, and change the pictures a person uploads | axe | Image aliases |
| Speak a text aloud, in a chosen voice and language | axe | Speech aliases |
| Remember things across conversations | Runtime tool | Memory |
| Search the web and read pages, even with no internet | Runtime tool | `web_fetch` |
| Use the person's MCP connectors without holding their credentials | Runtime tool | Connectors |
| Pay for services (x402) | Runtime tool | `pay` |
| Read the person's profile summary | Runtime tool | User summary |
| Schedule its own follow-ups | Runtime tool | Scheduled resumes |
| Compact its own context | Runtime tool | `compact_context` |

**Not yet:** signed agent files, stdio MCP servers, and changing an agent's internet access during a chat.
