"""Grey "clay" blockout of one shot, built from a JSON shot description and
rendered headless. No GPU, no screen, no person at the computer.

    blender -b --factory-startup -P tools/blender_blockout.py -- \
        --shot tools/blockout_sample.json --out <dir> [--engine WORKBENCH|CYCLES] \
        [--width 720 --height 1280] [--clay] [--frames-only]

Writes:
  <dir>/layout.mp4     the moving blockout (camera move, who stands where, who moves)
  <dir>/first.png, <dir>/last.png   first and last frame (to be redrawn in our style)
  <dir>/layout.json    per frame and per actor: in frame or not, screen box, height
                       as a share of the frame height, and "view" — how the actor
                       is turned to the camera (front, three_quarter, side, back),
                       the same four views as the hero's turnaround sheet — the studio checks these numbers
                       instead of asking a model whether someone "disappeared".

The shot description is what a writer/director model would produce:
  set_file — optional path (relative to the shot file) to a location file with
            {"set": [...]}: every shot of one scene uses the same file, so the
            same sofa, table and piala stand in the same place with the same
            colour in every shot; the shot's own "set" adds to it;
  set     — ground, box, cylinder, sphere, tree, group (several parts);
            an item with a "name" is a prop: it gets its "color", its "look"
            (English, used in the redraw prompt) and its screen box in
            layout.json, so the studio can check that it stays put;
  actors  — name, height in metres, colour, position keys (t in seconds),
            optional facing keys, arm keys, head keys and lean keys;
            "cast": "P12" takes the height and the hair, top and bottom
            colours from cast/pack_index.json (the hero's model sheet), so
            the mannequin already reads as that person; given values win;
  camera  — position/look-at keys with lens in mm.
Actors are jointed mannequins: hips, body, neck + head with a nose (so the
facing reads), two arms with elbows.
  arm keys:  {"t", "raise": 0..1, "bend": 0..1 (elbow), "side": "left|right|both",
              "dir": "forward|side"}
  head keys: {"t", "turn": degrees (+ = to the actor's left), "tilt": degrees (+ = nod down)}
  lean keys: {"t", "lean": degrees (+ = forward)}
Group parts: {"type": "box|cylinder|sphere", "at": offset, "size"/"radius"/"depth", "color"?}.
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
    ap.add_argument("--stills", action="store_true",
                    help="render only the first and the last frame (no mp4); layout.json still covers every frame")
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


def primitive(kind, it, at):
    """One mesh: box (size), cylinder (radius, depth), sphere (radius)."""
    if kind == "box":
        sx, sy, sz = it["size"]
        bpy.ops.mesh.primitive_cube_add(size=1, location=at)
        o = bpy.context.object
        o.scale = (sx, sy, sz)
    elif kind == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(radius=it.get("radius", 0.5), depth=it.get("depth", 1.0), location=at,
                                            vertices=it.get("vertices", 32))
        o = bpy.context.object
    elif kind == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=it.get("radius", 0.5), location=at)
        o = bpy.context.object
    else:
        raise ValueError(f"unknown part type: {kind}")
    if "rotate" in it:  # degrees around Z
        o.rotation_euler = (0, 0, math.radians(it["rotate"]))
    return o


def load_set(shot, shot_path):
    items = []
    if shot.get("set_file"):
        f = os.path.join(os.path.dirname(os.path.abspath(shot_path)), shot["set_file"])
        items += json.load(open(f, encoding="utf8")).get("set", [])
    return items + shot.get("set", [])


def build_set(items, grey):
    """Returns named props: [(name, object whose meshes count, look)]."""
    floor = material("floor", (0.55, 0.55, 0.55))
    solid = material("set", (0.72, 0.72, 0.72))
    leaf = material("leaf", (0.62, 0.66, 0.62) if not grey else (0.7, 0.7, 0.7))
    mats = {}

    def mat_for(rgb):
        if grey or rgb is None:
            return solid
        key = tuple(round(v, 3) for v in rgb)
        if key not in mats:
            mats[key] = material(f"prop_{len(mats)}", key)
        return mats[key]

    props = []
    for it in items:
        kind = it.get("type")
        at = Vector(it.get("at", (0, 0, 0)))
        name = it.get("name")
        if kind == "ground":
            bpy.ops.mesh.primitive_plane_add(size=it.get("size", 40), location=at)
            add(bpy.context.object, mat_for(it.get("color")) if it.get("color") else floor)
            continue
        if kind == "tree":
            h = it.get("height", 4.0)
            root = bpy.data.objects.new(name or "tree", None)
            bpy.context.collection.objects.link(root)
            bpy.ops.mesh.primitive_cylinder_add(radius=0.15, depth=h * 0.55, location=at + Vector((0, 0, h * 0.275)))
            add(bpy.context.object, solid, root)
            bpy.ops.mesh.primitive_uv_sphere_add(radius=h * 0.3, location=at + Vector((0, 0, h * 0.7)))
            add(bpy.context.object, leaf if not it.get("color") else mat_for(it["color"]), root)
            obj = root
        elif kind == "group":
            obj = bpy.data.objects.new(name or "group", None)
            bpy.context.collection.objects.link(obj)
            for part in it.get("parts", []):
                o = primitive(part["type"], part, at + Vector(part.get("at", (0, 0, 0))))
                add(o, mat_for(part.get("color", it.get("color"))), obj)
        else:
            obj = primitive(kind, it, at)
            obj.name = name or kind
            add(obj, mat_for(it.get("color")))
        if name:
            props.append((name, obj, it.get("look", "")))
    return props


PACK_INDEX = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "cast", "pack_index.json")


def cast_entry(cid):
    try:
        return json.load(open(PACK_INDEX, encoding="utf8"))["characters"].get(cid.upper())
    except (OSError, ValueError, KeyError):
        return None


def build_actor(a, grey, fps):
    hero = cast_entry(a["cast"]) if a.get("cast") else None
    cols = (hero or {}).get("colours") or {}
    h = a.get("height") or (hero or {}).get("height_m") or 1.7
    a["height"] = h
    rgb = (0.75, 0.75, 0.75) if grey else tuple(a.get("color") or cols.get("top") or (0.8, 0.6, 0.5))
    mat = material(a["name"], rgb)
    # Legs and hair in the costume colours of the model sheet (clay keeps grey).
    legs = mat if grey or not cols.get("bottom") else material(a["name"] + "_legs", tuple(cols["bottom"]))
    hair = mat if grey or not cols.get("hair") else material(a["name"] + "_hair", tuple(cols["hair"]))
    root = bpy.data.objects.new(a["name"], None)
    bpy.context.collection.objects.link(root)
    hips = bpy.data.objects.new(f"{a['name']}_hips", None)  # lean pivots at the feet
    bpy.context.collection.objects.link(hips)
    hips.parent = root
    head_r = h * 0.075
    body_h = h - 2 * head_r
    body_r = h * 0.11
    waist = body_h * 0.52
    bpy.ops.mesh.primitive_cylinder_add(radius=body_r, depth=body_h - waist, location=(0, 0, (body_h + waist) / 2))
    add(bpy.context.object, mat, hips)
    seat = a.get("sit")
    if seat is None:
        bpy.ops.mesh.primitive_cylinder_add(radius=body_r, depth=waist - body_r, location=(0, 0, (waist + body_r) / 2))
        add(bpy.context.object, legs, hips)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=body_r, location=(0, 0, body_r))
        add(bpy.context.object, legs, hips)
    else:
        # Seated: the hips rest on the seat, thighs forward, shins down to the floor.
        seat = max(0.0, float(seat))
        hips.location = (0, 0, seat - waist)
        thigh = h * 0.25
        bpy.ops.mesh.primitive_cylinder_add(radius=body_r * 0.85, depth=thigh, location=(0, -thigh / 2, waist),
                                            rotation=(math.radians(90), 0, 0))
        add(bpy.context.object, legs, hips)
        if seat > 0.05:
            bpy.ops.mesh.primitive_cylinder_add(radius=body_r * 0.5, depth=seat, location=(0, -thigh, waist - seat / 2))
            add(bpy.context.object, legs, hips)
    neck = bpy.data.objects.new(f"{a['name']}_neck", None)
    bpy.context.collection.objects.link(neck)
    neck.parent = hips
    neck.location = (0, 0, body_h)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=head_r, location=(0, 0, head_r))
    add(bpy.context.object, mat, neck)
    # A hair cap on the back of the head: from behind the head reads dark.
    bpy.ops.mesh.primitive_uv_sphere_add(radius=head_r * 1.04, location=(0, head_r * 0.12, head_r * 1.08))
    add(bpy.context.object, hair, neck)
    bpy.ops.mesh.primitive_cone_add(radius1=head_r * 0.25, depth=head_r * 0.6, location=(0, -head_r * 1.1, head_r))
    nose = bpy.context.object
    nose.rotation_euler = (math.radians(90), 0, 0)
    add(nose, mat, neck)
    arms = []  # (shoulder, elbow)
    upper = h * 0.18
    fore = h * 0.18
    for side in (-1, 1):
        shoulder = bpy.data.objects.new(f"{a['name']}_shoulder_{side}", None)
        bpy.context.collection.objects.link(shoulder)
        shoulder.parent = hips
        shoulder.location = (side * (body_r + h * 0.03), 0, body_h * 0.92)
        bpy.ops.mesh.primitive_cylinder_add(radius=h * 0.025, depth=upper, location=(0, 0, -upper / 2))
        add(bpy.context.object, mat, shoulder)
        elbow = bpy.data.objects.new(f"{a['name']}_elbow_{side}", None)
        bpy.context.collection.objects.link(elbow)
        elbow.parent = shoulder
        elbow.location = (0, 0, -upper)
        bpy.ops.mesh.primitive_cylinder_add(radius=h * 0.022, depth=fore, location=(0, 0, -fore / 2))
        add(bpy.context.object, mat, elbow)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=h * 0.03, location=(0, 0, -fore))  # hand
        add(bpy.context.object, mat, elbow)
        arms.append((shoulder, elbow))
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
        bend = float(k.get("bend", 0))
        side = k.get("side", "right")
        targets = arms if side == "both" else [arms[1] if side == "right" else arms[0]]
        for shoulder, elbow in targets:
            right = shoulder is arms[1][0]
            if k.get("dir", "forward") == "side":
                shoulder.rotation_euler = (0, math.radians(-170 * raise_) * (1 if right else -1), 0)
            else:  # forward: towards the nose (-Y), up at raise = 1
                shoulder.rotation_euler = (math.radians(-170 * raise_), 0, 0)
            shoulder.keyframe_insert("rotation_euler", frame=f)
            elbow.rotation_euler = (math.radians(-140 * bend), 0, 0)  # forearm folds forward
            elbow.keyframe_insert("rotation_euler", frame=f)
    for k in a.get("head", []):
        f = round(k["t"] * fps) + 1
        neck.rotation_euler = (math.radians(-float(k.get("tilt", 0))), 0, math.radians(-float(k.get("turn", 0))))
        neck.keyframe_insert("rotation_euler", frame=f)
    for k in a.get("lean", []):
        f = round(k["t"] * fps) + 1
        hips.rotation_euler = (math.radians(-float(k.get("lean", 0))), 0, 0)
        hips.keyframe_insert("rotation_euler", frame=f)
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


def screen_box(scene, cam, obj, deps):
    meshes = [obj] if obj.type == "MESH" else []
    meshes += [c for c in obj.children_recursive if c.type == "MESH"]
    pts = []
    for m in meshes:
        ev = m.evaluated_get(deps)
        for corner in ev.bound_box:
            pts.append(world_to_camera_view(scene, cam, ev.matrix_world @ Vector(corner)))
    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    in_front = all(p.z > 0 for p in pts)
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    vis_w = max(0.0, min(x1, 1) - max(x0, 0))
    vis_h = max(0.0, min(y1, 1) - max(y0, 0))
    area = max((x1 - x0) * (y1 - y0), 1e-9)
    return {
        "in_frame_share": round(vis_w * vis_h / area, 3) if in_front else 0.0,
        "box": [round(v, 3) for v in (x0, y0, x1, y1)],
        "height_share": round(y1 - y0, 3),
    }


def actor_view(cam, root):
    """How the actor is turned to the camera: front, three_quarter, side or back.
    The nose points along the neck's local -Y (head turn included)."""
    neck = bpy.data.objects.get(f"{root.name}_neck") or root
    fwd = neck.matrix_world.to_3x3() @ Vector((0, -1, 0))
    to_cam = cam.matrix_world.translation - neck.matrix_world.translation
    f2, c2 = Vector((fwd.x, fwd.y)), Vector((to_cam.x, to_cam.y))
    if f2.length < 1e-6 or c2.length < 1e-6:
        return "front"
    deg = math.degrees(f2.angle(c2))
    if deg < 30:
        return "front"
    if deg < 65:
        return "three_quarter"
    if deg < 125:
        return "side"
    return "back"


def measure(scene, cam, actors, props, frames):
    """Screen box of each actor and named prop in each frame (0..1, origin
    bottom-left), plus the camera."""
    out = []
    deps = bpy.context.evaluated_depsgraph_get()
    target = bpy.data.objects["cam_target"]
    for f in frames:
        scene.frame_set(f)
        row = {"frame": f, "t": round((f - 1) / scene.render.fps, 3), "actors": {}, "props": {}}
        for root in actors:
            row["actors"][root.name] = screen_box(scene, cam, root, deps)
            row["actors"][root.name]["view"] = actor_view(cam, root)
        for name, obj, _ in props:
            row["props"][name] = screen_box(scene, cam, obj, deps)
        row["camera"] = {"at": [round(v, 3) for v in cam.matrix_world.translation],
                         "look": [round(v, 3) for v in target.matrix_world.translation],
                         "lens": round(cam.data.lens, 2)}
        out.append(row)
    return out


def camera_moves(layout):
    """True when the camera position, aim or lens changes noticeably."""
    a, b = layout[0]["camera"], layout[-1]["camera"]
    d = sum((x - y) ** 2 for x, y in zip(a["at"], b["at"])) ** 0.5
    dl = sum((x - y) ** 2 for x, y in zip(a["look"], b["look"])) ** 0.5
    return d > 0.1 or dl > 0.15 or abs(a["lens"] - b["lens"]) > 1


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

    props = build_set(load_set(shot, a.shot), a.clay)
    actors = [build_actor(x, a.clay, fps) for x in shot.get("actors", [])]
    cam = build_camera(shot["camera"], fps)
    smooth_all()

    t0 = time.time()
    scene.render.image_settings.file_format = "PNG"
    fdir = os.path.join(a.out, "frames")
    if a.stills:
        os.makedirs(fdir, exist_ok=True)
        for f in (scene.frame_start, scene.frame_end):
            scene.frame_set(f)
            scene.render.filepath = os.path.join(fdir, f"f_{f:04d}.png")
            bpy.ops.render.render(write_still=True)
    else:
        scene.render.filepath = os.path.join(fdir, "f_")
        bpy.ops.render.render(animation=True)
    render_s = time.time() - t0

    frames = list(range(scene.frame_start, scene.frame_end + 1))
    layout = measure(scene, cam, actors, props, frames)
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
            "view_first": layout[0]["actors"][name].get("view"),
            "view_last": layout[-1]["actors"][name].get("view"),
        }
    rendered = 2 if a.stills else len(frames)
    meta = {"engine": a.engine, "frames": len(frames), "stills": bool(a.stills), "fps": fps, "size": [a.width, a.height],
            "render_seconds": round(render_s, 1), "seconds_per_frame": round(render_s / rendered, 3),
            "summary": summary,
            "props": {name: look for name, _, look in props},
            "cast": {x["name"]: x["cast"] for x in shot.get("actors", []) if x.get("cast")},
            "camera_moves": camera_moves(layout)}
    json.dump({"meta": meta, "frames": layout}, open(os.path.join(a.out, "layout.json"), "w"), indent=1)

    first = os.path.join(fdir, f"f_{scene.frame_start:04d}.png")
    last = os.path.join(fdir, f"f_{scene.frame_end:04d}.png")
    subprocess.run(["cp", first, os.path.join(a.out, "first.png")], check=True)
    subprocess.run(["cp", last, os.path.join(a.out, "last.png")], check=True)
    if not a.frames_only and not a.stills:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-framerate", str(fps),
                        "-i", os.path.join(fdir, "f_%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-crf", "20", os.path.join(a.out, "layout.mp4")], check=True)
    print(json.dumps(meta, ensure_ascii=False, indent=1))


main()
