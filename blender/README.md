# Frame Foundry

Frame Foundry is an independent 3D creation agent built on Blender. It is
unaffiliated with the Blender Foundation. See [NOTICE](NOTICE) for the
bundled software, licenses and matching source downloads.

Ask for a model or an animation in chat. For example: “Make a blue wooden toy
dog with floppy ears. Animate its tail wagging in a one-second loop.” Then try
“Keep the animation and make the ears longer.” Attach up to four reference
images (PNG, JPEG or WebP, up to 4 MiB each), or use `/concept` followed by a
description to generate a reference before modeling.

## Explore on your device

The **Interactive** tile opens the selected version in a Three.js viewport. Drag to
orbit, scroll to zoom, right-drag to pan and use **Reset view** to return to
the Blender camera. Play or scrub an animation at 24 fps. Camera changes
stay local. They affect device exports and leave the saved project intact.

- Choose quality before rendering. **Real-time** uses the interactive look.
  Path tracing defaults to **Balanced · 16 samples** with **Denoise** on.
  Try 4 or 8 samples for a quick motion check. Increase the sample count
  for subtle reflections or fine details, up to 1,024 samples per pixel.
- **Denoise** runs Open Image Denoise on the GPU once per frame, guided by
  surface colors and normals. Turn it off to see the original samples or
  if the filter softens fine textures. Both modes trace at 1280 × 720.
- **Preview frame** renders just the selected pose. **Save PNG** downloads
  that image. The first preview measures speed on this device. Studio
  projects separate frame and animation times from the measured work.
  It tracks denoising and encoding separately from sampling and keeps
  separate measurements for each rendering mode.
- **Render animation** uses the selected quality on every frame. The browser
  needs H.264 encoding for the 1280 × 720, 24 fps MP4. Keep this tab visible.
  The countdown uses the current job's actual sample and frame progress.
  **Play completed frames** loops a smaller preview while rendering continues.
- The finished MP4 plays automatically. Use **Save MP4** to keep a copy
  before reloading. Local results stay in the tab and are never uploaded.
  Select **Interactive** to resume editing the view or **Rendered** to
  replay the finished video. **Play preview** always uses real-time graphics.
- **Advanced · Blender Cycles** renders from the saved Blender project in
  the guest. Choose a frame or movie in the strip to see the original
  materials, lighting and camera. Use this for procedural shaders,
  simulations or effects that the GLB preview cannot reproduce.

The browser uses WebGPU where available and falls back to WebGL 2 for
real-time rendering. Path tracing is experimental and needs WebGPU.
The studio keeps the Cycles previews available if graphics initialization
fails, Blender cannot export the model or the GLB exceeds 32 MiB.

## Session files

Open **Files** in the host to download project files and completed renders.
**File locations** in the studio identifies the selected version. The agent
publishes files without adding attachments to chat.

| Folder | Contents |
| --- | --- |
| `project/` | A complete `.blend`, Python source or patch and object inventory per version |
| `renders/<version-id>/` | Optional `view.glb`, Cycles frame PNGs and exported MP4s |
| `concepts/` | Generated reference images |

The studio reads only `renders/`. You can also save a selected Cycles frame
or movie directly from the strip with the host's approval.

## Workflow

1. The selected language model writes native Blender 4.5 Python, including
   `bpy` and `bmesh`. A comment on the first line distinguishes a new model,
   an animation pass and a patch. It does not constrain the geometry.
2. Blender runs the script on a fresh scene or a copy of the active `.blend`.
   A failed script gets one repair attempt with Blender's diagnostic. Each
   successful pass saves a new version with an object inventory, the Python
   source or patch and a complete `.blend` in Files.
3. A new animation starts with a model checkpoint, followed by a motion pass.
   Previews sample distinct transforms, not just the first and last frames of a
   loop. A vision model sees the pictures alongside the request and can apply
   one correction and review it. Text-only models get the inventory, not pixels.
4. Inspect the result before spending time on a Cycles movie. Select a version to
   browse its poses and exports. **Restore** makes that version the starting
   point for future edits. **Render draft** is the default; change quality in
   the selector for a full render. Export reopens the selected `.blend` without
   regenerating code or calling the model.
5. Each Cycles movie runs as a background task. Each export keeps the
   version selected when it was queued, so you can edit the next version while
   it runs. One movie renders at a time per VM, with up to four outstanding
   requests per session. **Stop** ends that render; **Cancel** removes a queued
   one. Neither discards the project or interrupts an edit. Closing the session
   or restarting the VM stops unfinished jobs; render again from a saved version.

| Output | Pixels | FPS | Cycles samples | Deadline per Blender job |
| --- | --- | ---: | ---: | ---: |
| Preview | 320 × 180 | stills | 2 | 3 min |
| Draft | 480 × 270 | 8 | 1 | 8 min |
| Standard | 640 × 360 | 24 | 4 | 20 min |
| Final | 1280 × 720 | 24 | 8 | 60 min |

The project timeline is 24 fps, up to 192 frames. Drafts sample every third
frame and encode at 8 fps. Movies are silent H.264 MP4s. Estimates are based
on completed frames, so the first one includes startup time. The studio uses
CPU Cycles and persistent render data. Complex scenes may still time out.

Ask “show me more frames” or “preview frames 10, 19 and 28” to extend the
active version's strip without editing it. The **Add frames** field targets the
version selected in the studio. For exact selection from chat without a model
call, use `/frames 10, 19, 28` or `/frames v2 10 19 28`. Up to 12 distinct
frames per batch, within the saved timeline. Already visible frames are skipped.
Previews share the cancellable export queue and appear in timeline order.

Use `/stop` in chat to stop the oldest pending render in your session.
Without a scene, send `/draft`, `/standard`, `/final`, `/restore 2` or `/files`.
An optional version number selects a saved version, e.g. `/draft 2`.
Use `/files 2` to look up the project and Python paths for version 2.

## Model choices

- `default`: Astra 6.3 is a recommendation, not a requirement. Any selected
  chat model can author scripts. Use a model with `vision` for attached
  references and visual review. The host's current aliases are read each turn.
- `router` (optional SystemOne): classify the stage and handle high-confidence
  requests to locate project files without a chat completion. On uncertainty,
  failure or a two-second timeout the main model handles the request.
- `art` (optional image generation): `/concept` asks the image broker for one
  picture, saves it in Files and feeds it to the vision model. This can
  incur an image charge; ordinary prompts never generate concept art. If art
  or vision is unavailable the agent models directly from the description.

## Build and run

**Generated Python is executable code.** Run one trusted person's session per
isolated, disposable AEX guest, without extra mounts, internet or grants. Do not
run the agent on your workstation. A clean child environment and disabled Blender
auto-execution are not a sandbox. Treat downloaded projects and scripts as
untrusted. Review Python before running it and leave auto-execution disabled.

Install the [repository tools](https://github.com/5d-tech/protocols/blob/main/INSTALL.md) and run `bun install` at the
root. From this folder:

```sh
bun run build
aex pack . -o frame-foundry.axe
aex check frame-foundry.axe
aex run frame-foundry.axe --web --grants none --model openai/gpt-6.3-astra \
  --model-alias router=typesafe/jev-latest --model-alias art=flux-3.1-fast
```

The specialist flags are optional. A BYO endpoint (`--api-url`) takes the
provider's model ID via `--model` and has no runtime aliases or capability
metadata. BYO assumes vision unless `BLENDER_VISION=0` in the guest.

If the Blender archive, libraries and zstd are already staged in `dist/`,
`bun run build:app` rebuilds just the browser bundle and agent. The viewer
ships with the agent and loads without a CDN. The first viewer build caches
the [guided HDR model](https://github.com/RenderKit/oidn-weights/tree/28883d1769d5930e13cf7f1676dd852bd81ed9e7)
and its license. The build verifies both checksums and embeds the weights
in the viewer so denoising works offline.

The build uses Python 3.11+, curl, dpkg-deb and zstd. It verifies and caches the
Blender 4.5.17 LTS Linux x64 archive, the [Debian libraries](libraries.sha256)
and [zstd](zstd.sha256). It repacks Blender without the parts a headless CPU
render never loads (`UNUSED` in `build.py`: GPU kernels and back ends,
software OpenGL, static Python libraries, translations), as zstd: 244 MiB
instead of the official 360 MiB, 773 MiB unpacked. `setup.py` unpacks it with
the bundled zstd. The guest needs Bun, Python 3.12+, x86-64-v2 and glibc. Allow
about 1 GiB free space for extraction plus space for project versions. The
manifest asks the host for at least 2 vCPUs and 2 GiB RAM (`env.resources`).
Hosted runs use `agrt files publish`; AEX serves session files locally.

## Tests

`bun test` exercises Portal with a fake broker and worker. With Chrome installed,
run `BLENDER_BROWSER=1 bun test tests/scene.test.ts` to check switching between
the 3D viewport and a Cycles frame. Add `BLENDER_WEBGPU=1` on a device with
WebGPU and H.264 encoding to check cancellation, denoising, replay and motion in
each decoded movie frame. To run a trusted
fixture through the real Blender binary after building, without any live model:

```sh
python3 setup.py
BLENDER_SMOKE=1 bun test tests/smoke.test.ts
```
