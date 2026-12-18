"""Blender 4.5 worker: run an edit on a copy, preview poses or encode a movie."""

import json
import math
from pathlib import Path
import resource
import sys
import traceback

import bpy

ROOT = Path.cwd()
# Width, height, samples, frame stride on the 24 fps project timeline.
PROFILES = {
    'preview': (320, 180, 2, 1),
    'draft': (480, 270, 1, 3),
    'standard': (640, 360, 4, 1),
    'final': (1280, 720, 8, 1),
}


def configure(scene, profile):
    """Keep the editable timeline at 24 fps; skip poses, not seconds, for drafts."""
    width, height, samples, stride = PROFILES[profile]
    output = scene.render
    output.engine = 'CYCLES'
    output.use_persistent_data = True
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.max_bounces = 3 if samples >= 4 else 1
    scene.cycles.use_denoising = True
    output.resolution_x, output.resolution_y = width, height
    output.resolution_percentage = 100
    output.pixel_aspect_x = output.pixel_aspect_y = 1
    output.fps, output.fps_base = 24 // stride, 1
    scene.frame_step = stride
    output.use_file_extension = False
    output.use_border = output.use_multiview = False
    output.use_sequencer = False
    output.image_settings.file_format = 'PNG' if profile == 'preview' else 'FFMPEG'
    if profile != 'preview':
        output.ffmpeg.format = 'MPEG4'
        output.ffmpeg.codec = 'H264'
        output.ffmpeg.constant_rate_factor = 'HIGH'
        output.filepath = '//movie.mp4'


def edit():
    """Execute model Python in Blender, never in the broker-facing agent process."""
    if not (ROOT / 'base.blend').exists():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene
        scene.world = bpy.data.worlds.new('World')
        scene.frame_end = 72
        configure(scene, 'standard')
    source = (ROOT / 'edit.py').read_text()
    exec(compile(source, 'edit.py', 'exec'), {'__name__': '__main__'})
    scene = bpy.context.scene
    if scene.camera is None or scene.camera.type != 'CAMERA':
        raise ValueError('Assign a camera to bpy.context.scene.camera')
    if scene.frame_start != 1 or not 1 <= scene.frame_end <= 192:
        raise ValueError('Use frame_start=1 and frame_end between 1 and 192 (24 fps)')
    if len(bpy.data.objects) > 2000:
        raise ValueError('Use at most 2000 objects; instance repeated geometry')
    if bpy.data.texts or bpy.data.libraries:
        raise ValueError('Use a self-contained scene without scripts or linked libraries')
    scene.frame_set(1)
    configure(scene, 'standard')
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / 'project.blend'), compress=False)
    return scene


def poses(scene):
    """Sample world transforms, then choose distinct poses, even on repeating loops."""
    end = scene.frame_end
    frames = {1, end}
    for obj in scene.objects:
        action = obj.animation_data and obj.animation_data.action
        if action:
            for curve in action.fcurves:
                frames.update(round(k.co.x) for k in curve.keyframe_points if 1 <= k.co.x <= end)
    if len(frames) > 32:
        frames = set(range(1, end + 1, max(1, end // 24)))
    frames.update(1 + round((end - 1) * i / 12) for i in range(13))
    objects = list(scene.objects)[:256]
    samples = {}
    for frame in sorted(frames):
        scene.frame_set(frame)
        samples[frame] = tuple(v for obj in objects for row in obj.matrix_world for v in row)

    def distance(a, b):
        """Compare translation, orientation and scale, including inherited motion."""
        return sum((x - y) ** 2 for x, y in zip(samples[a], samples[b]))

    selected = [1]
    while len(selected) < min(3, len(frames)):
        score, frame = max((min(distance(f, p) for p in selected), f) for f in frames - set(selected))
        if score < 1e-8:
            break
        selected.append(frame)
    if len(selected) == 1 and end > 1 and any(o.animation_data or o.modifiers or
                                              getattr(o.data, 'shape_keys', None) for o in objects):
        return sorted({1, 1 + end // 3, 1 + 2 * end // 3})
    return sorted(selected)


def preview(scene):
    """Write a bounded inventory for edits and PNGs for both the person and critic."""
    frames = poses(scene)
    inventory = {
        'frames': scene.frame_end,
        'previewFrames': frames,
        'camera': scene.camera.name,
        'objects': [[o.name, o.type, o.parent.name if o.parent else None,
                     o.active_material.name if o.active_material else None]
                    for o in list(scene.objects)[:160]],
    }
    render_frames(scene, frames)
    # The saved .blend and Cycles poses remain usable if the exporter rejects a scene.
    try:
        scene.frame_set(1)
        result = bpy.ops.export_scene.gltf(
            filepath=str(ROOT / 'view.glb'), export_format='GLB',
            use_active_scene=True, use_renderable=True, export_apply=True,
            export_cameras=True, export_lights=True, export_import_convert_lighting_mode='COMPAT',
            export_animations=len(frames) > 1,
            export_animation_mode='SCENE', export_anim_slide_to_zero=True,
        )
        inventory['viewport'] = 'FINISHED' in result
    except Exception:
        inventory['viewport'] = False
    (ROOT / 'scene.json').write_text(json.dumps(inventory, ensure_ascii=False))


def render_frames(scene, frames):
    """Render explicit timeline samples without changing or saving the source project."""
    if not isinstance(frames, list) or not 1 <= len(frames) <= 12 or any(
        type(f) is not int or not scene.frame_start <= f <= scene.frame_end for f in frames
    ):
        raise ValueError('Expected 1–12 frames within the saved timeline')
    configure(scene, 'preview')
    for i, frame in enumerate(frames):
        scene.frame_set(frame)
        scene.render.filepath = str(ROOT / f'pose-{i}.png')
        bpy.ops.render.render(write_still=True)
        print(f'POSE {i}', flush=True)


def movie(scene, profile):
    """Render an existing snapshot without running the model's Python again."""
    configure(scene, profile)
    total = math.ceil(scene.frame_end / scene.frame_step)
    scene.render.filepath = str(ROOT / 'movie.mp4')

    def progress(current, *_):
        """Report completed output frames, not timeline frame numbers."""
        done = 1 + (current.frame_current - 1) // current.frame_step
        print(f'FRAME {done} {total}', flush=True)

    bpy.app.handlers.render_write.append(progress)
    bpy.ops.render.render(animation=True)


# The VM provides isolation. These limits also keep a bad script from filling scratch.
resource.setrlimit(resource.RLIMIT_FSIZE, (128 << 20, 128 << 20))
profile = sys.argv[-1]
if (ROOT / 'base.blend').exists():
    bpy.ops.wm.open_mainfile(filepath=str(ROOT / 'base.blend'), load_ui=False, use_scripts=False)
if profile == 'preview':
    try:
        preview(edit())
    except Exception:
        (ROOT / 'error.txt').write_text(traceback.format_exc()[-3000:])
        raise
elif profile == 'frames':
    render_frames(bpy.context.scene, json.loads((ROOT / 'frames.json').read_text()))
else:
    movie(bpy.context.scene, profile)
