# Scenes

Online: https://app.agency/docs/protocols/portal/scenes

What a scene is on the wire, from the offer to its removal.

A scene is an interface that the agent supplies and the client shows. Scenes explains what they are for. This page describes them on the wire.

On the wire, a scene is an HTML document or a bundled web app, sent by an agent whose card lists `scene.v1`. A client that runs scenes asks the person for approval, then loads the scene in an isolated frame. A client that doesn't run scenes must not load the scene's source. It ignores the scene events and still has the conversation.

## Lifecycle

1. **Offer.** The agent emits `setScene` with a new `sceneId`, source, and optional initial state. A new installation replaces the old one.
2. **Approve.** The client loads the document after the person agrees. If the person declines, the client sends the command `sceneRejected` with the `sceneId` and `"reason": "user-declined"`, and does not load the document. Approval applies to that installation and client.
3. **Interact.** The document sends a named input with JSON data. The client binds it to the current scene and sends a `custom` command. The agent can answer with a durable `custom` event.
4. **Switch views.** A `setSceneView` event can switch between scene and conversation while preserving the installation.
5. **Remove.** A `removeScene` event clears the installation.

See the sequence diagram. In replay, the client restores the scene's state. It does not treat replayed output as new input from the person.

## Build and test a scene

To build an agent with a scene, use scene-loop, which sends these events for you. Give it a world builds a small one. @5d-tech/agent-core has the lower-level scene bridge.

To write a client that runs scenes, read "Scenes" and "Scene host requirements" in the Portal specification. The spec covers frame isolation, approval, message validation, and access to session files and network origins.
