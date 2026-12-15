// Device-side playback and export of one immutable Blender checkpoint.
import {
  BufferTarget,
  CanvasSource,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
} from "mediabunny";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as T from "three/webgpu";
import { WebGPUPathTracer } from "three-gpu-pathtracer/webgpu";
import { guidedDenoiser } from "./denoise.ts";
import { duration, estimateSeconds, RenderClock } from "./timing.ts";
import { configureTrace, refine, updatePose } from "./trace.ts";

const fps = 24;
const width = 1280,
  height = 720;
const encoding = { codec: "avc", bitrate: 5_000_000 } as const;

interface View {
  url: string;
  frames: number;
  camera: string;
  pose?: {
    frame: number;
    eye: number[];
    target: number[];
    zoom: number;
    follow: boolean;
  };
}

interface RenderRequest {
  movie: boolean;
  samples: number;
  denoise: boolean;
  signal: AbortSignal;
  progress: (label: string, fraction: number) => void;
  completed: (canvas: HTMLCanvasElement) => void;
}

/** Only embedded textures and buffers belong to this checkpoint. */
async function load(url: string, signal: AbortSignal) {
  const manager = new T.LoadingManager();
  manager.setURLModifier((path) => {
    if (!path.startsWith("blob:")) throw new Error("External asset in preview");
    return path;
  });
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { signal, cache: "no-store" });
    if (response.ok)
      return new GLTFLoader(manager).parseAsync(
        await response.arrayBuffer(),
        "",
      );
    if (attempt === 5) throw new Error("Missing 3D file");
    await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    signal.throwIfAborted();
  }
}

/** Release geometry and textures when browsing another version or pose. */
function release(root: T.Object3D) {
  const materials = new Set<T.Material>();
  root.traverse((object) => {
    if (!(object instanceof T.Mesh)) return;
    object.geometry.dispose();
    for (const material of [object.material].flat()) materials.add(material);
    if (object instanceof T.SkinnedMesh) object.skeleton.dispose();
  });
  for (const material of materials) {
    for (const value of Object.values(material))
      if (value instanceof T.Texture) value.dispose();
    material.dispose();
  }
}

/** Sample every frame explicitly, independent of display refresh rate and encoder speed. */
async function movie(
  canvas: HTMLCanvasElement,
  frames: number,
  draw: (frame: number) => Promise<void>,
  signal: AbortSignal,
) {
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });
  const source = new CanvasSource(canvas, encoding);
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  try {
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted();
      await draw(i + 1);
      signal.throwIfAborted();
      await source.add(i / fps, 1 / fps);
    }
    await output.finalize();
    if (!target.buffer) throw new Error("No video data");
    return target.buffer;
  } catch (error) {
    await output.cancel();
    throw error;
  }
}

/** The scene owns the controls and cancels this view on every media change. */
async function openViewport(
  view: View,
  signal: AbortSignal,
  failed: () => void,
) {
  const gltf = await load(view.url, signal);
  const root = gltf.scene;
  if (signal.aborted) {
    release(root);
    signal.throwIfAborted();
  }
  signal.addEventListener("abort", () => release(root), { once: true });
  const stage = new T.Scene();
  stage.background = new T.Color(0x292c34);
  stage.add(root);
  const mixer = new T.AnimationMixer(root);
  for (const clip of gltf.animations) {
    // The last key is at (frames - 1) / fps. Hold it through the final frame
    // without letting Three pause the action on later seeks or replays.
    clip.duration = view.frames / fps;
    mixer.clipAction(clip).play();
  }
  mixer.setTime(0);
  const bounds = new T.Box3().setFromObject(root);
  if (bounds.isEmpty()) throw new Error("No visible geometry");
  const center = bounds.getCenter(new T.Vector3());
  const radius = Math.max(bounds.getSize(new T.Vector3()).length() / 2, 0.01);
  // Area lights and world nodes do not reliably survive the glTF conversion.
  // A small sky gradient gives metallic surfaces something to reflect.
  const sky = new Uint8Array(64 * 32 * 4);
  for (let i = 0; i < sky.length; i += 4) {
    const y = Math.floor(i / (64 * 4)) / 31;
    const value = 65 + Math.round(145 * y);
    sky.set([value, value, value + 12, 255], i);
  }
  const environment = new T.DataTexture(sky, 64, 32);
  environment.mapping = T.EquirectangularReflectionMapping;
  environment.needsUpdate = true;
  stage.environment = environment;
  signal.addEventListener("abort", () => environment.dispose(), { once: true });
  const key = new T.DirectionalLight(0xfff0dd, 1.5);
  key.target.position.copy(center);
  key.position
    .set(4, 7, 3)
    .normalize()
    .multiplyScalar(3 * radius)
    .add(center);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.normalBias = 0.001 * radius;
  const shadow = key.shadow.camera;
  shadow.left = shadow.bottom = -radius;
  shadow.top = shadow.right = radius;
  shadow.near = radius;
  shadow.far = radius * 5;
  shadow.updateProjectionMatrix();
  stage.add(key, key.target);

  const cameras: (T.PerspectiveCamera | T.OrthographicCamera)[] = [];
  let deforms = false;
  root.traverse((child) => {
    if (child instanceof T.Mesh) {
      child.castShadow = child.receiveShadow = true;
      if (child instanceof T.SkinnedMesh || child.morphTargetInfluences?.length)
        deforms = true;
    }
    if (
      child instanceof T.PerspectiveCamera ||
      child instanceof T.OrthographicCamera
    )
      cameras.push(child);
  });
  const original =
    cameras.find(
      (c) => c.userData.name === view.camera || c.name === view.camera,
    ) ?? cameras[0];
  const camera =
    original?.clone() ??
    new T.PerspectiveCamera(40, width / height, radius / 1000, radius * 100);
  if (camera instanceof T.PerspectiveCamera) camera.aspect = width / height;
  camera.updateProjectionMatrix();

  const canvas = document.createElement("canvas");
  const renderer = new T.WebGPURenderer({
    canvas,
    antialias: true,
    alpha: false,
  });
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  await renderer.init();
  if (signal.aborted) {
    renderer.dispose();
    signal.throwIfAborted();
  }
  const gpu = "isWebGPUBackend" in renderer.backend;
  const backend = gpu ? "WebGPU" : "WebGL 2";
  const orbit = new OrbitControls(camera, canvas);
  const frame = document.querySelector<HTMLInputElement>("#frame");
  const play = document.querySelector<HTMLButtonElement>("#play");
  const reset = document.querySelector<HTMLButtonElement>("#reset");
  const readout = document.querySelector<HTMLElement>("#readout");
  const mount = document.querySelector("#viewport");
  if (!frame || !play || !readout || !mount || !reset)
    throw new Error("Missing viewport controls");
  mount.replaceChildren(canvas);
  let playing = false,
    follow = true,
    exporting = false;
  let animation = 0,
    start = 0,
    current = 1;
  const animated = gltf.animations.length > 0 && view.frames > 1;

  /** Follow the authored camera until the first orbit gesture. */
  function align() {
    if (original) {
      original.getWorldPosition(camera.position);
      original.getWorldQuaternion(camera.quaternion);
      const distance = Math.max(camera.position.distanceTo(center), 0.01);
      camera
        .getWorldDirection(orbit.target)
        .multiplyScalar(distance)
        .add(camera.position);
    } else {
      orbit.target.copy(center);
      camera.position
        .copy(center)
        .addScaledVector(new T.Vector3(1, 0.6, 1).normalize(), radius * 3.2);
      camera.lookAt(center);
    }
  }

  /** The animated Blender camera is one view even as the timeline advances. */
  const cameraKey = () =>
    follow
      ? "authored"
      : JSON.stringify([
          ...camera.position.toArray(),
          ...orbit.target.toArray(),
          camera.zoom,
        ]);

  /** Sample precisely the requested frame and keep the scrubber in sync. */
  const pose = (n: number) => {
    current = n;
    mixer.setTime((n - 1) / fps);
    if (follow) align();
    frame.value = String(n);
    readout.textContent = `${n} / ${view.frames}`;
  };

  /** Leave the playhead on the current pose when switching to a rendered asset. */
  const pause = () => {
    playing = false;
    play.textContent = "Play preview";
  };
  /** Schedule interactive draws only. A render job owns the canvas until it finishes. */
  const schedule = () => {
    if (!animation && !signal.aborted && !exporting)
      animation = requestAnimationFrame(tick);
  };
  const tick = (now: number) => {
    animation = 0;
    if (signal.aborted || exporting || document.hidden) return;
    try {
      if (playing)
        pose(
          1 +
            (Math.floor((Math.max(0, now - start) * fps) / 1000) % view.frames),
        );
      renderer.render(stage, camera);
      if (playing) schedule();
    } catch {
      failed();
    }
  };

  const lost = new AbortController();
  renderer.onDeviceLost = () => {
    if (!signal.aborted) {
      lost.abort();
      failed();
    }
  };
  signal.addEventListener(
    "abort",
    () => {
      // Preserve the interactive view across version and media switches.
      view.pose = {
        frame: current,
        eye: camera.position.toArray(),
        target: orbit.target.toArray(),
        zoom: camera.zoom,
        follow,
      };
      cancelAnimationFrame(animation);
      orbit.dispose();
      key.shadow.dispose();
      renderer.dispose();
      canvas.remove();
    },
    { once: true },
  );
  orbit.addEventListener("start", () => {
    follow = false;
  });
  orbit.addEventListener("change", () => {
    schedule();
    mount.dispatchEvent(new Event("viewchange"));
  });
  reset.addEventListener(
    "click",
    () => {
      follow = true;
      camera.zoom = 1;
      camera.updateProjectionMatrix();
      align();
      mount.dispatchEvent(new Event("viewchange"));
      schedule();
    },
    { signal },
  );
  play.hidden = frame.hidden = readout.hidden = !animated;
  frame.max = String(view.frames);
  frame.addEventListener(
    "input",
    () => {
      pause();
      pose(Number(frame.value));
      schedule();
    },
    { signal },
  );
  play.addEventListener(
    "click",
    () => {
      if (playing) {
        pause();
        return;
      }
      playing = true;
      play.textContent = "Pause";
      start = performance.now() - ((current - 1) * 1000) / fps;
      schedule();
    },
    { signal },
  );
  document.addEventListener("visibilitychange", schedule, { signal });
  pause();
  if (view.pose && !view.pose.follow) {
    follow = false;
    camera.position.fromArray(view.pose.eye);
    orbit.target.fromArray(view.pose.target);
    camera.zoom = view.pose.zoom;
    camera.updateProjectionMatrix();
    orbit.update();
  }
  pose(view.pose?.frame ?? 1);
  renderer.render(stage, camera);

  /** One job always uses the current interactive camera and a fixed quality. */
  async function render(job: RenderRequest) {
    if (exporting) throw new Error("Render in progress");
    pause();
    const failure = new AbortController();
    const cancel = AbortSignal.any([
      signal,
      job.signal,
      lost.signal,
      failure.signal,
    ]);
    cancel.throwIfAborted();
    const previous = current;
    const total = job.movie ? view.frames : 1;
    const clock = new RenderClock();
    const visibility = () => clock.visibility(document.hidden);
    document.addEventListener("visibilitychange", visibility);
    visibility();
    let tracer: WebGPUPathTracer | undefined;
    let filter: ReturnType<typeof guidedDenoiser> | undefined;
    let finished = 0;
    exporting = true;
    orbit.enabled = false;

    /** Use observed progress within this render. A preview always has one frame. */
    const report = (samples: number) => {
      const done =
        finished + (job.samples ? Math.min(1, samples / job.samples) : 0);
      if (job.samples && samples >= job.samples) clock.sampled();
      if (filter && samples >= job.samples) {
        job.progress(
          job.movie
            ? `Animation · Frame ${finished + 1} / ${total} · Denoising…`
            : `Preview · Frame ${previous} · Denoising…`,
          done / total,
        );
        return;
      }
      if (done >= total) {
        job.progress(job.movie ? "Finalizing MP4…" : "Finishing preview…", 1);
        return;
      }
      const remaining = clock.remaining(done, total);
      const what = job.movie
        ? `Animation · Frame ${finished + 1} / ${total}`
        : `Preview · Frame ${previous}`;
      const count = job.samples
        ? ` · ${Math.floor(samples)} / ${job.samples} samples`
        : "";
      const eta =
        remaining === undefined ? "Measuring…" : `~${duration(remaining)} left`;
      job.progress(`${what}${count} · ${eta}`, done / total);
    };

    /** Finish a pose before the encoder or preview reads the drawing buffer. */
    const draw = async (n: number) => {
      cancel.throwIfAborted();
      clock.finishFrame();
      pose(n);
      report(0);
      if (tracer) {
        if (finished === 0) await tracer.setScene(stage, camera);
        else await updatePose(tracer, stage, camera, deforms);
        await refine(tracer, cancel, report);
        tracer.renderTo(null, { output: filter ? "beauty" : "accumulated" });
      } else renderer.render(stage, camera);
      cancel.throwIfAborted();
      if (job.movie) job.completed(canvas);
      finished++;
    };

    try {
      if (job.samples) {
        if (!gpu) throw new Error("Path tracing needs WebGPU");
        tracer = new WebGPUPathTracer(renderer);
        configureTrace(tracer, width * height, job.samples);
        if (job.denoise) {
          filter = guidedDenoiser(failure);
          tracer.setDenoiser(filter);
        }
      }
      let bytes: ArrayBuffer;
      if (job.movie) bytes = await movie(canvas, total, draw, cancel);
      else {
        await draw(previous);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/png"),
        );
        if (!blob) throw new Error("Image capture unavailable");
        bytes = await blob.arrayBuffer();
      }
      cancel.throwIfAborted();
      return {
        bytes,
        ...clock.measurement(total),
        frames: total,
        samples: job.samples,
        denoise: !!filter,
        frame: previous,
        camera: cameraKey(),
      };
    } finally {
      document.removeEventListener("visibilitychange", visibility);
      tracer?.dispose();
      filter?.dispose();
      exporting = false;
      if (!signal.aborted) {
        orbit.enabled = true;
        pose(previous);
        schedule();
      }
    }
  }

  const canFilm =
    animated &&
    (await canEncodeVideo("avc", {
      width,
      height,
      bitrate: encoding.bitrate,
    }).catch(() => false));
  return {
    pause,
    render,
    cameraKey,
    backend,
    gpu,
    animated,
    canFilm,
    redraw: schedule,
  };
}

Object.assign(window, {
  openViewport,
  studioTiming: { duration, estimateSeconds },
});
