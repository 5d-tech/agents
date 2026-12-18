// Run Open Image Denoise on the tracer's GPU with its albedo and normal guides.
import {
  type DenoiserOptions,
  type GPUImageData,
  loadDenoiser,
  type TileExecuteParams,
} from "oidn-webgpu";
import { OIDNDenoiser } from "three-gpu-pathtracer/webgpu";
import weights from "../dist/oidn.txt" with { type: "text" };

/** Bridge the tracer's tile callbacks to one cancellable GPU pass per finished pose. */
export function guidedDenoiser(failure: AbortController) {
  const fail = (error: Error) =>
    failure.abort(new Error("Denoising failed", { cause: error }));
  const denoiser = new OIDNDenoiser({
    auxWeightsUrl: "rt_hdr_alb_nrm_small.tza",
    async initUNetFromURL(_name: string, { device }: DenoiserOptions) {
      const bytes = Uint8Array.from(atob(weights), (c) => c.charCodeAt(0));
      const model = await loadDenoiser(bytes, { device, hdr: true });
      return {
        dispose: () => model.dispose(),
        tileExecute(inputs: TileExecuteParams<GPUImageData>) {
          const run = new AbortController();
          const { signal } = run;
          // Copy the final GPU buffer once. The tracer normally copies it on every tile.
          model
            .denoise(inputs, { signal, priority: "throughput" })
            .then(({ output }) => {
              if (signal.aborted) return;
              const { width, height } = output;
              inputs.progress?.(
                output,
                undefined,
                { x: 0, y: 0, width, height },
                0,
                1,
              );
              inputs.done(output);
            })
            .catch((error) => {
              if (!signal.aborted) fail(error);
            });
          return () => run.abort();
        },
      };
    },
  });
  denoiser.addEventListener("error", (event) => fail(event.error));
  return denoiser;
}
