// Check the actual layout when switching from the device viewport to a Cycles pose.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright-core";

test.skipIf(!process.env.BLENDER_BROWSER)(
  "the selected frame occupies the preview after leaving 3D",
  async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const root = join(import.meta.dir, "..");
      // Stub the host and GPU so this test needs neither a broker nor Blender.
      await page.route("**/*", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/")
          return route.fulfill({ path: join(root, "scene.html") });
        if (path === "/viewer.js")
          return route.fulfill({
            contentType: "text/javascript",
            body: `
              const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
              window.openViewport = async () => ({pause(){}, redraw(){}, backend:"WebGL 2"});
              window.scene = {
                onFileAdded(fn) { fn({path: "renders/" + id + "/pose-52.png"}); },
                onEvent(fn) { fn({payload: {type: "custom", name: "checkpoint",
                  data: {id, index: 1, label: "Motion", frames: 72}}}); },
                onStatus(fn) { fn({mode: "live", visible: true}); }
              };
            `,
          });
        if (path.endsWith("/pose-52.png"))
          return route.fulfill({ path: join(root, "icon.png") });
        return route.abort();
      });
      await page.goto("http://studio.test/");
      const viewport = page.locator("#viewport");
      await viewport.waitFor();
      await page.getByRole("button", { name: "Frame 52" }).click();
      await page
        .locator("#still")
        .evaluate((img: HTMLImageElement) => img.decode());
      // A loaded image can still be clipped below a full-height hidden viewport.
      const center = await page.locator("figure").evaluate((figure) => {
        const { x, y, width, height } = figure.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2)?.id;
      });
      expect(center).toBe("still");
      await page.getByRole("button", { name: /Interactive/ }).click();
      await viewport.waitFor();
      expect(await page.locator("#still").isHidden()).toBe(true);
    } finally {
      await browser.close();
    }
  },
  20_000,
);

/** A glowing triangle moves across the view over three frames, with no external assets. */
function animation() {
  const positions = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0, 0.5, 0];
  const times = [0, 2 / 24];
  const translations = [0, 0, 0, 0.6, 0, 0];
  const data = new Float32Array([...positions, ...times, ...translations]);
  const json = JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorFactor: [1, 0, 0, 1],
          metallicFactor: 0,
        },
        emissiveFactor: [1, 0, 0],
        doubleSided: true,
      },
    ],
    animations: [
      {
        channels: [{ sampler: 0, target: { node: 0, path: "translation" } }],
        samplers: [{ input: 1, output: 2 }],
      },
    ],
    buffers: [{ byteLength: data.byteLength }],
    bufferViews: [
      { buffer: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 8 },
      { buffer: 0, byteOffset: 44, byteLength: 24 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [-0.5, -0.5, 0],
        max: [0.5, 0.5, 0],
      },
      {
        bufferView: 1,
        componentType: 5126,
        count: 2,
        type: "SCALAR",
        min: [0],
        max: [2 / 24],
      },
      { bufferView: 2, componentType: 5126, count: 2, type: "VEC3" },
    ],
  });
  const header = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const words = (...values: number[]) =>
    Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    words(
      0x46546c67,
      2,
      28 + header.length + data.byteLength,
      header.length,
      0x4e4f534a,
    ),
    header,
    words(data.byteLength, 0x004e4942),
    Buffer.from(data.buffer),
  ]);
}

test.skipIf(!process.env.BLENDER_WEBGPU)(
  "a cancelled trace can restart and export every pose to a replayable local movie",
  async () => {
    const root = join(import.meta.dir, "..");
    await Bun.$`bun run build:viewer`.cwd(root).quiet();
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(25000);
      await page.addInitScript(`
        const id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
        window.scene={
          onFileAdded(fn){fn({path:"renders/"+id+"/pose-1.png"});},
          onEvent(fn){fn({payload:{type:"custom",name:"checkpoint",data:{id,index:1,frames:3,label:"Motion"}}});},
          onStatus(fn){fn({mode:"live",visible:true});},
          async saveFile(name,bytes){
            if(name.includes("-frame-")){
              if(new Uint8Array(bytes)[0]!==137)throw Error("Expected PNG");
            }else if(new TextDecoder().decode(bytes.slice(4,8))!=="ftyp")throw Error("Expected MP4");
            return {name};
          },
        };
      `);
      await page.route("**/*", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/")
          return route.fulfill({ path: join(root, "scene.html") });
        if (path === "/viewer.js")
          return route.fulfill({ path: join(root, "dist/viewer.js") });
        if (path.endsWith("/view.glb"))
          return route.fulfill({ body: animation() });
        if (path.endsWith(".png"))
          return route.fulfill({ path: join(root, "icon.png") });
        return route.abort();
      });
      await page.goto("https://studio.test/");
      await page.waitForSelector("#samples");
      expect(await page.inputValue("#samples")).toBe("16");
      expect(await page.isChecked("#denoise")).toBe(true);
      await page.selectOption("#samples", "256");
      await page.click("#film");
      await page.click("#cancel");
      await page.getByText("Render cancelled").waitFor();
      expect(await page.locator("video").isHidden()).toBe(true);
      await page.selectOption("#samples", "16");
      await page.click("#trace");
      await page.locator("#still").waitFor();
      expect(await page.innerText("#result-label")).toContain(
        "Frame 1 · Path traced · 16 samples · Denoised",
      );
      expect(await page.innerText("#timing")).toContain("Animation ~");
      expect(await page.innerText("#save")).toBe("Save PNG");
      await page.click("#save");
      await page
        .getByText("Saved blender-v1-trace-16-denoised-frame-1")
        .waitFor();
      await page.click("#film");
      const video = page.locator("video");
      await video.waitFor();
      await page.waitForFunction(
        () => document.querySelector("video")?.paused === false,
      );
      expect(await page.locator("#timeline").isHidden()).toBe(true);
      expect(await page.innerText("#notice")).toBe("");
      expect(await page.innerText("#result-label")).toContain(
        "3 frames · 24 fps · Path traced · 16 samples · Denoised",
      );
      await page.click("#save");
      await page.getByText("Saved blender-v1-trace-16-denoised").waitFor();
      const result = await video.evaluate(async (clip: HTMLVideoElement) => {
        clip.pause();
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 36;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw Error("No canvas");
        const centers = [];
        for (const frame of [0, 1, 2]) {
          const seek = new Promise<void>((resolve) => {
            clip.onseeked = () => resolve();
          });
          clip.currentTime = (frame + 0.5) / 24;
          await seek;
          ctx.drawImage(clip, 0, 0, 64, 36);
          const pixels = ctx.getImageData(0, 0, 64, 36).data;
          let total = 0,
            count = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            if ((pixels[i] ?? 0) > (pixels[i + 1] ?? 0) + 60) {
              total += (i / 4) % 64;
              count++;
            }
          }
          centers.push(total / count);
        }
        return { duration: clip.duration, centers };
      });
      expect(result.duration).toBeCloseTo(3 / 24, 3);
      expect(result.centers[1] ?? 0).toBeGreaterThan(result.centers[0] ?? 0);
      expect(result.centers[2] ?? 0).toBeGreaterThan(result.centers[1] ?? 0);
      const url = await video.getAttribute("src");
      await page.getByRole("button", { name: /Interactive/ }).click();
      await page.locator("#timeline").waitFor();
      await page.getByRole("button", { name: /Rendered · 16/ }).click();
      await video.waitFor();
      expect(await video.getAttribute("src")).toBe(url);
      await page.getByRole("button", { name: /Interactive/ }).click();
      await page.locator("#viewport canvas").hover();
      await page.mouse.wheel(0, 100);
      await page.getByRole("button", { name: /Rendered · 16/ }).click();
      expect(await page.innerText("#result-note")).toContain(
        "Earlier camera view",
      );
      await page.getByRole("button", { name: /Interactive/ }).click();
      await page.uncheck("#denoise");
      expect(await page.innerText("#timing")).not.toContain("Animation ~");
      await page.selectOption("#samples", "4");
      await page.click("#trace");
      await page.locator("#still").waitFor();
      expect(await page.innerText("#result-label")).not.toContain("Denoised");
      await page.selectOption("#samples", "0");
      expect(await page.locator("#denoise").isHidden()).toBe(true);
      expect(await page.innerText("#timing")).not.toContain("Animation ~");
      await page.click("#film");
      await video.waitFor();
      expect(await page.innerText("#result-label")).toContain("Real-time");
    } finally {
      await browser.close();
    }
  },
  60000,
);
