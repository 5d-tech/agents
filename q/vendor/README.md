# Pinned SDK source

The source was imported from the [Q 0.2.57 agent file](https://app.agency/@lucas/q/bundle/0.2.57). Its vendor notes identify protocols revision `57c0d8b7de9afc72fd784eb9a99e70e08be854c9`.

`axe-kit/` contains the model streaming, runtime relay, and session-file features Q uses. These features need APIs beyond those exported in the pinned npm releases.

The upstream Apache 2.0 license is in `LICENSE.protocols`. Preserve existing notices. The bundled file store uses the public Portal SDK and adds Q’s exact-version publishing. Upgrade by replacing these files from one reviewed, pinned upstream revision and rerunning the integration tests. Customize the harness in `src/` and `prompts/` first.

The Portal, axe and agent-core packages are pinned in `package.json`. The checked-in notices also cover the third-party code bundled into the entrypoints and scene.
