// Exercise real Blender with trusted fixture code, never a live model on the host.
import { expect, test } from "bun:test";
import { blender, EditError } from "../src/blender.ts";

const model = `# MODEL
import bpy, bmesh
s=bpy.context.scene
s.frame_end=24
bm=bmesh.new()
bmesh.ops.create_icosphere(bm,subdivisions=2,radius=1)
mesh=bpy.data.meshes.new('ball')
bm.to_mesh(mesh)
bm.free()
s.collection.objects.link(bpy.data.objects.new('Ball',mesh))
bpy.ops.object.camera_add(location=(0,-8,0),rotation=(1.5708,0,0))
s.camera=bpy.context.object
bpy.ops.object.light_add(type='POINT',location=(-2,-3,3))
bpy.context.object.data.energy=1000`;
const motion = `# MOTION
import bpy
ball=bpy.data.objects['Ball']
for frame,x in [(1,0),(7,1),(13,0),(19,-1),(25,0)]:
    ball.location.x=x
    ball.keyframe_insert(data_path='location', frame=frame)`;

test.skipIf(!process.env.BLENDER_SMOKE)(
  "model, reopen, animate, recover and render a one-second draft",
  async () => {
    const signal = new AbortController().signal;
    const still = await blender.executePython(model, undefined, signal);
    expect(still.viewport?.frames).toBe(24);
    expect(still.poses).toHaveLength(1);
    expect(still.inventory).toContain("Ball");
    await expect(
      blender.executePython(
        "raise RuntimeError('test rollback')",
        still.blend,
        signal,
      ),
    ).rejects.toBeInstanceOf(EditError);
    const animated = await blender.executePython(motion, still.blend, signal);
    expect(animated.poses.map((p) => p.frame)).toEqual([1, 7, 19]);
    const glb = Buffer.from(animated.viewport?.bytes ?? []);
    expect(glb.toString("ascii", 0, 4)).toBe("glTF");
    expect(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))).toContain(
      '"animations"',
    );
    const extra: number[] = [];
    await blender.renderFrames(
      animated.blend,
      [3, 5, 14, 17, 20, 24],
      signal,
      async (frame, png) => {
        expect(png[0]).toBe(137);
        extra.push(frame);
      },
    );
    expect(extra).toEqual([3, 5, 14, 17, 20, 24]);
    const stop = new AbortController();
    await expect(
      blender.renderAnimation(animated.blend, "standard", stop.signal, () =>
        stop.abort(new Error("Stop render")),
      ),
    ).rejects.toThrow("Stop render");
    const progress: string[] = [];
    const movie = await blender.renderAnimation(
      animated.blend,
      "draft",
      signal,
      (label) => progress.push(label),
    );
    expect(Buffer.from(movie).toString("ascii", 4, 8)).toBe("ftyp");
    expect(progress.at(-1)).toContain("8/8");
  },
  300_000,
);
