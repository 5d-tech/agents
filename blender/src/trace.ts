// Reuse the scene's acceleration structures while tracing a fixed-rate movie.
import type { Camera, Scene } from "three/webgpu";
import type { WebGPUPathTracer } from "three-gpu-pathtracer/webgpu";

/** Refresh a pose before taking any samples. A changed mesh needs new geometry bounds. */
export async function updatePose(
  tracer: WebGPUPathTracer,
  stage: Scene,
  camera: Camera,
  deforms: boolean,
) {
  if (deforms) {
    await tracer.setScene(stage, camera);
    return;
  }
  camera.updateMatrixWorld();
  tracer.updateTransforms();
  tracer.updateLights();
  tracer.updateCamera();
}

/** Fixed output needs neither the low-resolution camera preview nor its crossfade. */
export function configureTrace(
  tracer: WebGPUPathTracer,
  pixels: number,
  samples: number,
) {
  // The optional megakernel switch in three-gpu-pathtracer 0.0.31 is not in its declarations.
  let batch = 1;
  if ("useMegakernel" in tracer && tracer.useMegakernel instanceof Function) {
    tracer.useMegakernel(true);
    batch = 2;
  }
  tracer.adaptiveFrameBudget = false;
  tracer.frameBudget = pixels * batch;
  tracer.maxBounces = 4;
  tracer.maxSamples = samples;
  tracer.renderDelay = 0;
  tracer.fadeDuration = 0;
  tracer.minSamples = 0;
  tracer.dynamicLowRes = false;
  tracer.renderToCanvas = false;
}

/** Yield to the browser while compiling, hidden, or waiting for the denoiser. */
function nextFrame(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => {
      cancelAnimationFrame(request);
      reject(signal.reason);
    };
    const request = requestAnimationFrame(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    });
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** Pace short batches by GPU completion. Never queue a whole movie ahead of Cancel. */
export async function refine(
  tracer: WebGPUPathTracer,
  signal: AbortSignal,
  progress: (samples: number) => void,
) {
  let lastDraw = performance.now();
  let filtering = false;
  while (!tracer.complete) {
    signal.throwIfAborted();
    if (document.hidden) {
      await nextFrame(signal);
      continue;
    }
    tracer.renderSample();
    if (tracer.compiling || filtering) {
      await nextFrame(signal);
      continue;
    }
    // Read the GPU counters directly instead of waiting for a periodic progress event.
    const counts = await tracer.getSampleCountsAsync();
    signal.throwIfAborted();
    progress(counts.avg);
    filtering = counts.finished >= 1;
    if (performance.now() - lastDraw >= 150 && !tracer.complete) {
      tracer.renderTo(null, { output: "accumulated" });
      lastDraw = performance.now();
    }
  }
}
