// The table scene: a Vite + React app that the agent sends as a Portal
// scene bundle (`setScene { entry, files }`). The settings follow from how a
// scene host serves a bundle (protocols portal/specs/Portal.md, "Scene
// bundles" and "Scene host requirements"):
//
// - base "./": the bundle is served under a per-installation URL, not at "/".
// - no source maps: they would ship in the bundle and count toward its limits.
// - output in ../dist/scene, beside the agent bundle, where the agent reads it.
// - no remote fonts or CDNs, no storage: the frame forbids them.
// - fs.allow "..": the app imports the shared scene contract (../src/shared)
//   and, in `vite dev` only, the engine for the local stub.

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  plugins: [react()],
  server: { fs: { allow: [".."] } },
  build: {
    outDir: "../dist/scene",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
  },
});
