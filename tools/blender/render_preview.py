"""Renders assets/preview.png: a contact sheet made from the *exported* .glb files.

  /Applications/Blender.app/Contents/MacOS/Blender --factory-startup -b \
      -P tools/blender/render_preview.py -- "<assets dir>"

Each tile is rendered with EEVEE (Standard view transform) from its own camera and the
tiles are stitched with numpy. Intermediate tiles go to tools/blender/_debug/.
"""
import bpy
import math
import os
import sys
import numpy as np
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = argv[0] if argv else os.path.join(os.path.dirname(os.path.dirname(HERE)), "assets")
DEBUG = os.path.join(HERE, "_debug")
os.makedirs(DEBUG, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'BLENDER_EEVEE'
try:
    scene.view_settings.view_transform = 'Standard'
except Exception as e:  # keep going with the default if Standard is unavailable
    print("view transform:", e)
scene.render.image_settings.file_format = 'PNG'
scene.render.film_transparent = False
try:
    scene.eevee.taa_render_samples = 32
except Exception:
    pass

# --- world: dusk backdrop for the camera, brighter cool ambient for lighting
world = bpy.data.worlds.new("Dusk")
scene.world = world
if world.node_tree is None:
    world.use_nodes = True
nt = world.node_tree
nt.nodes.clear()
out = nt.nodes.new("ShaderNodeOutputWorld")
mix = nt.nodes.new("ShaderNodeMixShader")
lp = nt.nodes.new("ShaderNodeLightPath")
amb = nt.nodes.new("ShaderNodeBackground")
bg = nt.nodes.new("ShaderNodeBackground")
amb.inputs[0].default_value = (0.42, 0.44, 0.70, 1.0)
amb.inputs[1].default_value = 0.9
bg.inputs[0].default_value = (0.085, 0.075, 0.19, 1.0)
bg.inputs[1].default_value = 1.0
nt.links.new(lp.outputs["Is Camera Ray"], mix.inputs[0])
nt.links.new(amb.outputs[0], mix.inputs[1])
nt.links.new(bg.outputs[0], mix.inputs[2])
nt.links.new(mix.outputs[0], out.inputs[0])


def add_sun(name, direction, color, strength):
    d = bpy.data.lights.new(name, 'SUN')
    d.color = color
    d.energy = strength
    d.angle = math.radians(6)
    o = bpy.data.objects.new(name, d)
    o.rotation_euler = Vector(direction).normalized().to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(o)


add_sun("Key", (0.55, 0.75, -0.9), (1.0, 0.90, 0.78), 3.4)     # warm, from front-left above
add_sun("Rim", (-0.6, -0.7, -0.5), (0.55, 0.70, 1.0), 1.4)     # cool, from behind


def flat_mat(name, rgb, emit=False):
    m = bpy.data.materials.new(name)
    if m.node_tree is None:
        m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.bl_idname == "ShaderNodeBsdfPrincipled")
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = 1.0
    if emit:
        b.inputs["Base Color"].default_value = (0, 0, 0, 1)
        b.inputs["Emission Color"].default_value = (*rgb, 1)
        b.inputs["Emission Strength"].default_value = 1.0
    return m


GROUND = flat_mat("PreviewGround", (0.16, 0.15, 0.30))
LABEL = flat_mat("PreviewLabel", (0.93, 0.88, 0.75), emit=True)


def stage(files, at, yaw_deg=0.0, ground=None, spread=None):
    """Import .glb files under an empty at `at`. Returns (empty, [mesh objects])."""
    root = bpy.data.objects.new("Stage", None)
    root.location = at
    root.rotation_euler = (0, 0, math.radians(yaw_deg))
    scene.collection.objects.link(root)
    meshes = []
    for f in files:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(ASSETS, f))
        new = [o for o in bpy.data.objects if o not in before]
        for o in new:
            if o.parent is None:
                o.parent = root
            if o.type == 'MESH':
                meshes.append(o)
    if spread:
        spread(meshes)
    if ground:
        bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=ground, depth=0.08,
                                            location=(at[0], at[1], at[2] - 0.04))
        g = bpy.context.object
        g.data.materials.append(GROUND)
    bpy.context.view_layer.update()
    return root, meshes


def bounds(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi


def camera(name, target, yaw_deg, pitch_deg, dist, px, ortho_units=None, fov_deg=None):
    """Camera looking at target from the front (-Y) rotated by yaw, raised by pitch."""
    cd = bpy.data.cameras.new(name)
    yaw, pitch = math.radians(yaw_deg), math.radians(pitch_deg)
    d = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    co = bpy.data.objects.new(name, cd)
    co.location = Vector(target) + d * dist
    co.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(co)
    cd.clip_start, cd.clip_end = 0.1, 500
    w, h = px
    if ortho_units:
        cd.type = 'ORTHO'
        upp = max(ortho_units[0] / w, ortho_units[1] / h)
        cd.ortho_scale = upp * max(w, h)
        vis_w, vis_h, depth = upp * w, upp * h, 1.0
    else:
        cd.type = 'PERSP'
        cd.sensor_fit = 'VERTICAL'
        cd.angle_y = math.radians(fov_deg)
        depth = 1.0
        vis_h = 2 * math.tan(math.radians(fov_deg) / 2) * depth
        vis_w = vis_h * w / h
    return co, (vis_w, vis_h, depth)


def label(cam, vis, text):
    vis_w, vis_h, depth = vis
    cu = bpy.data.curves.new("Label", 'FONT')
    cu.body = text
    cu.size = vis_h * 0.05
    cu.materials.append(LABEL)
    o = bpy.data.objects.new("Label", cu)
    o.parent = cam
    o.location = (-vis_w / 2 + vis_h * 0.03, -vis_h / 2 + vis_h * 0.035, -depth)
    try:
        o.visible_shadow = False
    except Exception:
        pass
    scene.collection.objects.link(o)
    return o


TILES = []   # (camera, (w, h), file, (x, y) in sheet from top-left)


def tile(name, cam, px, xy):
    TILES.append((cam, px, os.path.join(DEBUG, f"tile_{name}.png"), xy))


W1, H1, H2 = 1400, 440, 360

# --- Tuner, front three-quarter
_, m = stage(["tuner.glb"], (0, 0, 0), ground=1.25)
lo, hi = bounds(m)
tuner_h = hi.z - lo.z
cam, vis = camera("TunerFront", (0.03, 0, 0.80), 18, 12, 20, (340, H1), ortho_units=(1.9, 2.15))
label(cam, vis, f"Tuner front  ({tuner_h:.2f} u)")
tile("tuner_front", cam, (340, H1), (0, 0))

# --- Tuner, back three-quarter (same stage, other camera)
cam, vis = camera("TunerBack", (0.0, 0, 0.80), 140, 12, 20, (340, H1), ortho_units=(1.9, 2.15))
label(cam, vis, "Tuner back 3/4")
tile("tuner_back", cam, (340, H1), (340, 0))

# --- Bell
_, m = stage(["bell.glb"], (40, 0, 0), ground=1.7)
lo, hi = bounds(m)
cam, vis = camera("Bell", (40, 0, 1.2), 24, 10, 20, (420, H1), ortho_units=(2.9, 3.05))
label(cam, vis, f"Bell  ({hi.z - lo.z:.2f} u)")
tile("bell", cam, (420, H1), (680, 0))

# --- Crystal
_, m = stage(["crystal.glb"], (80, 0, 0))
lo, hi = bounds(m)
cam, vis = camera("Crystal", (80, 0, 0), 20, 12, 20, (300, H1), ortho_units=(1.15, 1.35))
label(cam, vis, f"Crystal  ({hi.z - lo.z:.2f} u)")
tile("crystal", cam, (300, H1), (1100, 0))


# --- Rocks in a row
def spread_rocks(objs):
    objs.sort(key=lambda o: o.name)
    x = 0.0
    for o in objs:
        w = o.dimensions.x
        o.location.x = x + w / 2
        x += w + 0.55
    total = x - 0.55
    for o in objs:
        o.location.x -= total / 2


_, m = stage(["rocks.glb"], (0, 80, 0), spread=spread_rocks)
lo, hi = bounds(m)
span = hi.x - lo.x
cam, vis = camera("Rocks", (0, 80, -0.1), 0, 22, 40, (1000, H2), ortho_units=(span + 0.8, 4.4))
label(cam, vis, "Rock1 .. Rock5  (%.1f to %.1f u across)" % (min(o.dimensions.x for o in m), max(o.dimensions.x for o in m)))
tile("rocks", cam, (1000, H2), (0, H1))

# --- In-game read: perspective camera 17 units away, 30 degrees down
gx, gy = 160, 0
stage(["tuner.glb"], (gx, gy, 0), yaw_deg=25, ground=3.2)
stage(["crystal.glb"], (gx - 1.5, gy - 0.4, 1.0))
stage(["bell.glb"], (gx + 1.9, gy + 1.2, 0), yaw_deg=-15)
stage(["rocks.glb"], (gx - 0.8, gy + 5.5, 0.6),
      spread=lambda objs: [setattr(o, "hide_render", o.name.split(".")[0] != "Rock2") for o in objs])
cam, vis = camera("Game", (gx + 0.3, gy + 0.3, 1.0), 0, 30, 17, (400, H2), fov_deg=24)
label(cam, vis, "Game angle (17 u, 30 deg)")
tile("game", cam, (400, H2), (1000, H1))


def render(cam, px, path):
    scene.camera = cam
    scene.render.resolution_x, scene.render.resolution_y = px
    scene.render.resolution_percentage = 100
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def load(path):
    img = bpy.data.images.load(path)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)


sheet = np.zeros((H1 + H2, W1, 4), dtype=np.float32)
sheet[..., 3] = 1.0
for cam, px, path, (x, y) in TILES:
    for l in [o for o in bpy.data.objects if o.name.startswith("Label")]:
        l.hide_render = (l.parent is not cam)
    render(cam, px, path)
    a = load(path)
    h, w = a.shape[:2]
    y0 = (H1 + H2) - y - h          # numpy rows are bottom-up
    sheet[y0:y0 + h, x:x + w, :] = a
    # thin separators
    sheet[y0:y0 + h, x:x + 1, :3] = 0.03
    sheet[y0 + h - 1:y0 + h, x:x + w, :3] = 0.03

out_img = bpy.data.images.new("Sheet", W1, H1 + H2, alpha=False)
out_img.pixels.foreach_set(sheet.ravel())
out_img.filepath_raw = os.path.join(ASSETS, "preview.png")
out_img.file_format = 'PNG'
out_img.save()
print("PREVIEW", out_img.filepath_raw, "view_transform", scene.view_settings.view_transform)

# extra close-up for inspection (not a deliverable)
cam, vis = camera("TunerClose", (0.03, 0, 0.80), 25, 14, 20, (900, 900), ortho_units=(1.9, 1.9))
for l in [o for o in bpy.data.objects if o.name.startswith("Label")]:
    l.hide_render = True
render(cam, (900, 900), os.path.join(DEBUG, "closeup_tuner.png"))
