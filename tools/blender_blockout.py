"""Grey "clay" blockout of one shot, built from a JSON shot description and
rendered headless. No GPU, no screen, no person at the computer.

    blender -b --factory-startup -P tools/blender_blockout.py -- \
        --shot tools/blockout_sample.json --out <dir> [--engine WORKBENCH|CYCLES] \
        [--width 720 --height 1280] [--clay] [--frames-only]

Writes:
  <dir>/layout.mp4     the moving blockout (camera move, who stands where, who moves)
  <dir>/first.png, <dir>/last.png   first and last frame (to be redrawn in our style)
  <dir>/layout.json    per frame and per actor: in frame or not, screen box, height
                       as a share of the frame height — the studio checks these numbers
                       instead of asking a model whether someone "disappeared".

The shot description is what a writer/director model would produce:
  set     — ground, boxes (walls, tables, stalls), trees;
  actors  — name, height in metres, colour, position keys (t in seconds),
            optional facing keys and arm raises (0..1);
  camera  — position/look-at keys with lens in mm.
Actors are capsules with a head, a nose (so the facing reads) and two arms;
arm keys: {"t", "raise": 0..1, "side": "left|right|both", "dir": "forward|side"}.
"""
import argparse
import json
import math
import os
import subprocess
import sys
import time

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--shot", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--engine", default="WORKBENCH", choices=["WORKBENCH", "CYCLES", "EEVEE"])
    ap.add_argument("--width", type=int, default=720)
    ap.add_argument("--height", type=int, default=1280)
    ap.add_argument("--clay", action="store_true", help="everything grey, like a classic clay render")
    ap.add_argument("--frames-only", action="store_true", help="skip the mp4, keep PNG frames")
    return ap.parse_args(argv)


def material(name, rgb):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb, 1.0)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.8
    return m


def add(obj, mat, parent=None):
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def build_set(items, grey):
    floor = material("floor", (0.55, 0.55, 0.55))
    solid = material("set", (0.72, 0.72, 0.72))
    leaf = material("leaf", (0.62, 0.66, 0.62) if not grey else (0.7, 0.7, 0.7))
    for it in items:
        kind = it.get("type")
        at = Vector(it.get("at", (0, 0, 0)))
        if kind == "ground":
            bpy.ops.mesh.primitive_plane_add(size=it.get("size", 40), location=at)
            add(bpy.context.object, floor)
        elif kind == "box":
            sx, sy, sz = it["size"]
            bpy.ops.mesh.primitive_cube_add(size=1, location=at)
            o = bpy.context.object
            o.scale = (sx, sy, sz)
            o.name = it.get("name", "box")
            add(o, solid)
        elif kind == "tree":
            h = it.get("height", 4.0)
            bpy.ops.mesh.primitive_cylinder_add(radius=0.15, depth=h * 0.55, location=at + Vector((0, 0, h * 0.275)))
            add(bpy.context.object, solid)
            bpy.ops.mesh.primitive_uv_sphere_add(radius=h * 0.3, location=at + Vector((0, 0, h * 0.7)))
            add(bpy.context.object, leaf)


def build_actor(a, grey, fps):
    h = a["height"]
    rgb = (0.75, 0.75, 0.75) if grey else tuple(a.get("color", (0.8, 0.6, 0.5)))
    mat = material(a["name"], rgb)
    root = bpy.data.objects.new(a["name"], None)
    bpy.context.collection.objects.link(root)
    head_r = h * 0.075
    body_h = h - 2 * head_r
    body_r = h * 0.11
    bpy.ops.mesh.primitive_cylinder_add(radius=body_r, depth=body_h - body_r, location=(0, 0, (body_h + body_r) / 2))
    add(bpy.context.object, mat, root)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=body_r, location=(0, 0, body_r))
    add(bpy.context.object, mat, root)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=head_r, location=(0, 0, h - head_r))
    add(bpy.context.object, mat, root)
    bpy.ops.mesh.primitive_cone_add(radius1=head_r * 0.25, depth=head_r * 0.6, location=(0, -head_r * 1.1, h - head_r))
    nose = bpy.context.object
    nose.rotation_euler = (math.radians(90), 0, 0)
    add(nose, mat, root)
    arms = []
    for side in (-1, 1):
        shoulder = bpy.data.objects.new(f"{a['name']}_shoulder_{side}", None)
        bpy.context.collection.objects.link(shoulder)
        shoulder.parent = root
        shoulder.location = (side * (body_r + h * 0.03), 0, body_h * 0.92)
        arm_len = h * 0.36
        bpy.ops.mesh.primitive_cylinder_add(radius=h * 0.025, depth=arm_len, location=(0, 0, -arm_len / 2))
        add(bpy.context.object, mat, shoulder)
        arms.append(shoulder)
    # position keys; facing follows movement unless given
    keys = sorted(a.get("keys", [{"t": 0, "at": [0, 0, 0]}]), key=lambda k: k["t"])
    prev = None
    for k in keys:
        f = round(k["t"] * fps) + 1
        root.location = Vector(k["at"])
        root.keyframe_insert("location", frame=f)
        face = k.get("face")
        if face is None and prev is not None:
            d = Vector(k["at"]) - Vector(prev["at"])
            face = (d.x, d.y) if d.length > 1e-3 else None
        if face is not None:
            # nose points to -Y at rotation 0
            root.rotation_euler = (0, 0, math.atan2(face[0], -face[1]))
            root.keyframe_insert("rotation_euler", frame=f)
            if prev is not None and prev.get("face") is None:
                root.keyframe_insert("rotation_euler", frame=round(prev["t"] * fps) + 1)
        prev = k
    for k in a.get("arm", []):
        f = round(k["t"] * fps) + 1
        raise_ = float(k.get("raise", 0))
        side = k.get("side", "right")
        targets = arms if side == "both" else [arms[1] if side == "right" else arms[0]]
        for s in targets:
            if k.get("dir", "forward") == "side":
                s.rotation_euler = (0, math.radians(-170 * raise_) * (1 if s is arms[1] else -1), 0)
            else:  # forward: towards the nose (-Y), up at raise = 1
                s.rotation_euler = (math.radians(-170 * raise_), 0, 0)
            s.keyframe_insert("rotation_euler", frame=f)
    return root


def build_camera(cam_desc, fps):
    cam_data = bpy.data.cameras.new("cam")
    cam = bpy.data.objects.new("cam", cam_data)
    bpy.context.collection.objects.link(cam)
    target = bpy.data.objects.new("cam_target", None)
    bpy.context.collection.objects.link(target)
    c = cam.constraints.new("TRACK_TO")
    c.target = target
    c.track_axis = "TRACK_NEGATIVE_Z"
    c.up_axis = "UP_Y"
    for k in cam_desc["keys"]:
        f = round(k["t"] * fps) + 1
        cam.location = Vector(k["at"])
        cam.keyframe_insert("location", frame=f)
        target.location = Vector(k["look"])
        target.keyframe_insert("location", frame=f)
        cam_data.lens = k.get("lens", 35)
        cam_data.keyframe_insert("lens", frame=f)
    bpy.context.scene.camera = cam
    return cam


def smooth_all():
    for o in bpy.data.objects:
        ad = o.animation_data
        if ad and ad.action:
            for fc in ad.action.fcurves:
                for kp in fc.keyframe_points:
                    kp.interpolation = "BEZIER"
                    kp.easing = "EASE_IN_OUT"


def measure(scene, cam, actors, frames):
    """Screen box of each actor in each frame (0..1, origin bottom-left)."""
    out = []
    deps = bpy.context.evaluated_depsgraph_get()
    for f in frames:
        scene.frame_set(f)
        row = {"frame": f, "t": round((f - 1) / scene.render.fps, 3), "actors": {}}
        for root in actors:
            pts = []
            for child in root.children_recursive:
                if child.type != "MESH":
                    continue
                ev = child.evaluated_get(deps)
                for corner in ev.bound_box:
                    w = ev.matrix_world @ Vector(corner)
                    p = world_to_camera_view(scene, cam, w)
                    pts.append(p)
            xs = [p.x for p in pts]
            ys = [p.y for p in pts]
            in_front = all(p.z > 0 for p in pts)
            x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
            vis_w = max(0.0, min(x1, 1) - max(x0, 0))
            vis_h = max(0.0, min(y1, 1) - max(y0, 0))
            area = max((x1 - x0) * (y1 - y0), 1e-9)
            row["actors"][root.name] = {
                "in_frame_share": round(vis_w * vis_h / area, 3) if in_front else 0.0,
                "box": [round(v, 3) for v in (x0, y0, x1, y1)],
                "height_share": round(y1 - y0, 3),
            }
        out.append(row)
    return out


def main():
    a = args()
    shot = json.load(open(a.shot, encoding="utf8"))
    os.makedirs(a.out, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    fps = int(shot.get("fps", 24))
    scene.render.fps = fps
    scene.frame_start = 1
    scene.frame_end = round(shot["seconds"] * fps)
    scene.render.resolution_x, scene.render.resolution_y = a.width, a.height
    scene.render.resolution_percentage = 100
    world = bpy.data.worlds.new("w")
    world.color = (0.85, 0.85, 0.85)
    scene.world = world
    if a.engine == "WORKBENCH":
        scene.render.engine = "BLENDER_WORKBENCH"
        scene.display.shading.light = "STUDIO"
        scene.display.shading.color_type = "MATERIAL"
        scene.display.shading.show_shadows = False  # stencil shadows glitch under software OpenGL
        scene.display.shading.show_cavity = True
    elif a.engine == "EEVEE":
        scene.render.engine = "BLENDER_EEVEE"
    else:
        scene.render.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = 16
        # distro builds of Blender often ship without OpenImageDenoise; a clay
        # layout does not need it
        scene.cycles.use_denoising = False
        scene.cycles.max_bounces = 2
        sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
        sun.data.energy = 3
        sun.rotation_euler = (math.radians(50), 0, math.radians(30))
        bpy.context.collection.objects.link(sun)
        world.use_nodes = True
        world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.8

    build_set(shot.get("set", []), a.clay)
    actors = [build_actor(x, a.clay, fps) for x in shot.get("actors", [])]
    cam = build_camera(shot["camera"], fps)
    smooth_all()

    t0 = time.time()
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = os.path.join(a.out, "frames", "f_")
    bpy.ops.render.render(animation=True)
    render_s = time.time() - t0

    frames = list(range(scene.frame_start, scene.frame_end + 1))
    layout = measure(scene, cam, actors, frames)
    summary = {}
    for name in [r.name for r in actors]:
        shares = [row["actors"][name]["in_frame_share"] for row in layout]
        heights = [row["actors"][name]["height_share"] for row in layout]
        summary[name] = {
            "frames_fully_in": sum(1 for s in shares if s >= 0.98),
            "frames_partly": sum(1 for s in shares if 0 < s < 0.98),
            "frames_out": sum(1 for s in shares if s == 0),
            "height_share_min": min(heights),
            "height_share_max": max(heights),
        }
    meta = {"engine": a.engine, "frames": len(frames), "fps": fps, "size": [a.width, a.height],
            "render_seconds": round(render_s, 1), "seconds_per_frame": round(render_s / len(frames), 3),
            "summary": summary}
    json.dump({"meta": meta, "frames": layout}, open(os.path.join(a.out, "layout.json"), "w"), indent=1)

    fdir = os.path.join(a.out, "frames")
    first = os.path.join(fdir, f"f_{scene.frame_start:04d}.png")
    last = os.path.join(fdir, f"f_{scene.frame_end:04d}.png")
    subprocess.run(["cp", first, os.path.join(a.out, "first.png")], check=True)
    subprocess.run(["cp", last, os.path.join(a.out, "last.png")], check=True)
    if not a.frames_only:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-framerate", str(fps),
                        "-i", os.path.join(fdir, "f_%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-crf", "20", os.path.join(a.out, "layout.mp4")], check=True)
    print(json.dumps(meta, ensure_ascii=False, indent=1))


main()
