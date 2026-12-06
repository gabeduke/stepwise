"""Stepwise prop builder. Generates the low-poly props and exports them as .glb.

Run headless only:
  /Applications/Blender.app/Contents/MacOS/Blender --factory-startup -b \
      -P tools/blender/build_assets.py -- "<output dir>"

Everything is authored in Blender space (Z up, character front = -Y), which the glTF
exporter turns into Y up / front = +Z. All geometry is built with bmesh (no modifiers),
objects carry only a translation (their pivot), no rotation or scale.
"""
import bpy
import bmesh
import math
import os
import random
import sys
from mathutils import Matrix, Vector

TAU = math.tau


# ----------------------------------------------------------------------------- materials
def _lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(_lin(int(h[i:i + 2], 16)) for i in (0, 2, 4))


# name: (base hex, roughness, metallic, emission hex or None, emission strength)
# Metallic is kept moderate on purpose: fully metallic surfaces go black in three.js
# when the scene has no environment map.
PALETTE = {
    "CloakMustard":    ("#F0AC3A", 0.85, 0.0, None, 0.0),
    "CloakMustardDark": ("#C9822A", 0.90, 0.0, None, 0.0),
    "LiningIndigo":    ("#3B2F74", 0.85, 0.0, None, 0.0),
    "FaceIvory":       ("#F8E0C2", 0.80, 0.0, None, 0.0),
    "EyeIndigo":       ("#1B1738", 0.40, 0.0, None, 0.0),
    "Blush":           ("#F0907C", 0.85, 0.0, None, 0.0),
    "HairBrown":       ("#6E4530", 0.85, 0.0, None, 0.0),
    "BootBrown":       ("#6B4632", 0.80, 0.0, None, 0.0),
    "MittenIvory":     ("#F3E6CC", 0.85, 0.0, None, 0.0),
    "ScarfTeal":       ("#2FB3A8", 0.85, 0.0, None, 0.0),
    "StaffIvory":      ("#EBDDBC", 0.75, 0.0, None, 0.0),
    "ForkGold":        ("#DDA83F", 0.40, 0.40, None, 0.0),
    "GlowCyan":        ("#6FE3DA", 0.40, 0.0, "#2FD9CF", 2.2),
    "StoneLight":      ("#BDB5C6", 0.95, 0.0, None, 0.0),
    "StoneMid":        ("#8C84A6", 0.95, 0.0, None, 0.0),
    "StoneDark":       ("#5A5283", 0.95, 0.0, None, 0.0),
    "WoodBrown":       ("#7B5234", 0.90, 0.0, None, 0.0),
    "BellBronze":      ("#BF7C36", 0.42, 0.45, None, 0.0),
    "BellGold":        ("#E8BC54", 0.38, 0.45, None, 0.0),
    "Moss":            ("#557F45", 0.95, 0.0, None, 0.0),
    "MossLight":       ("#86B25A", 0.95, 0.0, None, 0.0),
    "CrystalCyan":     ("#BFF5F2", 0.30, 0.0, "#6FE6E6", 0.85),
    "CrystalCyanDeep": ("#7FD8E2", 0.30, 0.0, "#2FB4CC", 0.85),
}

_mats = {}


def mat(name):
    if name in _mats:
        return _mats[name]
    base, rough, metal, emit, strength = PALETTE[name]
    m = bpy.data.materials.new(name)
    if m.node_tree is None or not any(n.bl_idname == "ShaderNodeBsdfPrincipled" for n in m.node_tree.nodes):
        m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.bl_idname == "ShaderNodeBsdfPrincipled")
    rgb = hex_rgb(base)
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emit:
        bsdf.inputs["Emission Color"].default_value = (*hex_rgb(emit), 1.0)
        bsdf.inputs["Emission Strength"].default_value = strength
    else:
        bsdf.inputs["Emission Color"].default_value = (0.0, 0.0, 0.0, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 0.0
    m.diffuse_color = (*rgb, 1.0)
    m.use_backface_culling = True  # exported single-sided; flipped faces would show up as holes
    _mats[name] = m
    return m


# ----------------------------------------------------------------------------- geometry pieces
def lathe(profile, segs, face_mat=None, phase=0.0, warp=None):
    """Surface of revolution around Z. profile: [(r, z), ...]; r == 0 at an end makes a pole.
    face_mat(ring_index, seg_index) -> local material index. warp(co, ring_index, seg_index) -> co."""
    bm = bmesh.new()
    rings = []
    for i, (r, z) in enumerate(profile):
        if r <= 1e-9:
            co = Vector((0.0, 0.0, z))
            if warp:
                co = warp(co, i, -1)
            rings.append([bm.verts.new(co)])
        else:
            ring = []
            for j in range(segs):
                a = phase + TAU * j / segs
                co = Vector((r * math.cos(a), r * math.sin(a), z))
                if warp:
                    co = warp(co, i, j)
                ring.append(bm.verts.new(co))
            rings.append(ring)
    for i in range(len(rings) - 1):
        a, b = rings[i], rings[i + 1]
        for j in range(segs):
            k = (j + 1) % segs
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                f = bm.faces.new((a[0], b[j], b[k]))
            elif len(b) == 1:
                f = bm.faces.new((a[j], a[k], b[0]))
            else:
                f = bm.faces.new((a[j], a[k], b[k], b[j]))
            if face_mat:
                f.material_index = face_mat(i, j)
    if len(rings[0]) > 1:
        bm.faces.new(rings[0])
    if len(rings[-1]) > 1:
        bm.faces.new(rings[-1])
    return bm


def ico(radius=1.0, subdiv=1):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
    return bm


def box(size, bevel=0.0, jitter=0.0, rng=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
        if jitter and rng:
            v.co += Vector((rng.uniform(-jitter, jitter), rng.uniform(-jitter, jitter), rng.uniform(-jitter, jitter)))
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, offset_type='OFFSET', segments=1,
                        profile=0.5, affect='EDGES', clamp_overlap=True)
    return bm


def sweep(points, radii, sides=4, ref=(0.0, 1.0, 0.0), roll=0.0):
    """Tube along a polyline. radii: per point float or (rx, ry). ref must not be parallel to the path."""
    bm = bmesh.new()
    pts = [Vector(p) for p in points]
    ref = Vector(ref)
    n = len(pts)
    rings = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        nx = ref.cross(t).normalized()
        ny = t.cross(nx).normalized()
        r = radii[i]
        rx, ry = (r, r) if isinstance(r, (int, float)) else r
        ring = []
        for k in range(sides):
            a = roll + TAU * k / sides
            ring.append(bm.verts.new(p + nx * (rx * math.cos(a)) + ny * (ry * math.sin(a))))
        rings.append(ring)
    for i in range(n - 1):
        a, b = rings[i], rings[i + 1]
        for k in range(sides):
            m = (k + 1) % sides
            bm.faces.new((a[k], a[m], b[m], b[k]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1])
    return bm


def torus(R, r, major=12, minor=5, rz=None, phase=0.0):
    bm = bmesh.new()
    rz = r if rz is None else rz
    rings = []
    for i in range(major):
        p = TAU * i / major
        ring = []
        for j in range(minor):
            q = phase + TAU * j / minor
            rr = R + r * math.cos(q)
            ring.append(bm.verts.new((rr * math.cos(p), rr * math.sin(p), rz * math.sin(q))))
        rings.append(ring)
    for i in range(major):
        a, b = rings[i], rings[(i + 1) % major]
        for j in range(minor):
            k = (j + 1) % minor
            bm.faces.new((a[j], b[j], b[k], a[k]))
    return bm


def wedge(a0, a1, ri, ro, depth):
    """Arch stone: annular wedge in the XZ plane (angles from +X towards +Z), extruded along Y."""
    bm = bmesh.new()
    vs = []
    for y in (-depth / 2, depth / 2):
        for a, r in ((a0, ri), (a0, ro), (a1, ro), (a1, ri)):
            vs.append(bm.verts.new((r * math.cos(a), y, r * math.sin(a))))
    f, b = vs[:4], vs[4:]
    bm.faces.new(f)
    bm.faces.new(b)
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((f[i], f[j], b[j], b[i]))
    return bm


def T(x=0.0, y=0.0, z=0.0):
    return Matrix.Translation((x, y, z))


def S(x, y=None, z=None):
    y = x if y is None else y
    z = x if z is None else z
    return Matrix.Diagonal((x, y, z, 1.0))


def R(deg, axis):
    return Matrix.Rotation(math.radians(deg), 4, axis)


# ----------------------------------------------------------------------------- object assembly
class Obj:
    """Collects closed pieces into one mesh object with material slots and a pivot."""

    def __init__(self, name, pivot=(0.0, 0.0, 0.0)):
        self.name = name
        self.pivot = Vector(pivot)
        self.bm = bmesh.new()
        self.mats = []

    def _slot(self, name):
        if name not in self.mats:
            self.mats.append(name)
        return self.mats.index(name)

    def add(self, piece, mats, matrix=None, smooth=False, bevel=0.0):
        """piece: bmesh in world (Blender) space; mats: material name or list (local index -> name)."""
        if isinstance(mats, str):
            mats = [mats]
        if matrix is not None:
            piece.transform(matrix)
        if bevel > 0:
            bmesh.ops.bevel(piece, geom=piece.edges[:], offset=bevel, offset_type='OFFSET', segments=1,
                            profile=0.5, affect='EDGES', clamp_overlap=True)
        bmesh.ops.recalc_face_normals(piece, faces=piece.faces[:])
        vol = piece.calc_volume(signed=True)
        if vol < 0:
            bmesh.ops.reverse_faces(piece, faces=piece.faces[:])
            vol = piece.calc_volume(signed=True)
        assert vol > 1e-9, f"{self.name}: piece has non-positive volume ({vol})"
        for e in piece.edges:
            assert e.is_manifold, f"{self.name}: piece is not a closed manifold"
        slots = [self._slot(m) for m in mats]
        for f in piece.faces:
            f.material_index = slots[f.material_index]
            f.smooth = smooth
        tmp = bpy.data.meshes.new("_tmp")
        piece.to_mesh(tmp)
        piece.free()
        self.bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)

    def center_pivot(self):
        """Put the pivot at the bounding-box centre of the collected geometry."""
        xs = [v.co for v in self.bm.verts]
        lo = Vector((min(c.x for c in xs), min(c.y for c in xs), min(c.z for c in xs)))
        hi = Vector((max(c.x for c in xs), max(c.y for c in xs), max(c.z for c in xs)))
        self.pivot = (lo + hi) / 2

    def snap_floor(self, eps=0.02):
        """Flatten everything within eps of the ground onto z = 0 so the prop stands exactly on it."""
        for v in self.bm.verts:
            if v.co.z < eps:
                v.co.z = 0.0

    def finish(self, location=None):
        bm = self.bm
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        bmesh.ops.translate(bm, verts=bm.verts[:], vec=-self.pivot)
        me = bpy.data.meshes.new(self.name)
        bm.to_mesh(me)
        bm.free()
        for m in self.mats:
            me.materials.append(mat(m))
        me.update()
        ob = bpy.data.objects.new(self.name, me)
        ob.location = self.pivot if location is None else Vector(location)
        bpy.context.scene.collection.objects.link(ob)
        return ob


# ----------------------------------------------------------------------------- the Tuner
def build_tuner():
    objs = []

    # --- Body: cloak, hem trim, boots, sleeve + mitten, brooch. Pivot at the feet.
    body = Obj("Body", (0, 0, 0))
    cloak = [(0.0, 0.05), (0.50, 0.0), (0.535, 0.13), (0.475, 0.31), (0.405, 0.49),
             (0.33, 0.65), (0.20, 0.76), (0.0, 0.79)]
    body.add(lathe(cloak, 12, face_mat=lambda i, j: 1 if i == 1 else 0, phase=TAU / 24),
             ["CloakMustard", "LiningIndigo"])
    for sx in (-1, 1):
        body.add(ico(1.0, 1), "BootBrown", T(sx * 0.17, -0.45, 0.07) @ S(0.125, 0.17, 0.07))
    # sleeve reaching out to the staff side (+X), ending in a mitten that grips the staff
    body.add(sweep([(0.20, -0.02, 0.60), (0.42, -0.12, 0.56), (0.60, -0.22, 0.52)],
                   [0.15, 0.135, 0.115], sides=6, ref=(0, 0, 1)), "CloakMustardDark")
    body.add(ico(1.0, 1), "MittenIvory", T(0.66, -0.25, 0.51) @ S(0.095))
    for bz, by in ((0.42, -0.425), (0.25, -0.49)):          # two toggle buttons down the front
        body.add(ico(1.0, 1), "MittenIvory", T(0.0, by, bz) @ S(0.05, 0.03, 0.05))
    objs.append(body.finish())

    # --- Head: hood (revolved around the forward axis so the face sits in a real recess),
    #     gold rim, ivory face, eyes, blush. Pivot at the neck.
    zc = 0.97          # hood centre height
    head = Obj("Head", (0, 0, 0.62))
    hood = [(0.0, -0.42), (0.22, -0.36), (0.36, -0.22), (0.42, -0.02), (0.41, 0.16), (0.35, 0.30),
            (0.315, 0.37), (0.262, 0.37), (0.250, 0.30), (0.245, 0.295), (0.14, 0.325), (0.0, 0.335)]

    def hood_warp(co, i, j):
        # lathe space: +Y becomes "up", +Z becomes "forward". Pull the top-back into a small point.
        if i <= 5:
            t = max(0.0, co.y / 0.42)
            w = math.exp(-((co.z + 0.12) / 0.22) ** 2)
            k = (t ** 8) * w
            co.y += 0.25 * k
            co.z -= 0.24 * k
        return co

    def hood_mat(i, j):
        if i <= 5:
            return 0          # outer shell
        if i == 6:
            return 1          # rim front
        if i == 7:
            return 2          # recess wall
        return 3              # face

    to_front = T(0, 0, zc) @ R(90, 'X')   # lathe +Z -> Blender -Y (front), lathe +Y -> up
    head.add(lathe(hood, 12, face_mat=hood_mat, warp=hood_warp),
             ["CloakMustard", "LiningIndigo", "LiningIndigo", "FaceIvory"], to_front)
    for sx in (-1, 1):
        head.add(ico(1.0, 2), "EyeIndigo", T(sx * 0.10, -0.332, zc - 0.02) @ S(0.045, 0.028, 0.056), smooth=True)
        head.add(ico(1.0, 1), "Blush", T(sx * 0.172, -0.314, zc - 0.105) @ S(0.042, 0.015, 0.028))
    # swept fringe peeking out from under the hood (its corners are buried in the rim)
    head.add(ico(1.0, 1), "HairBrown", T(-0.07, -0.325, zc + 0.18) @ R(14, 'Y') @ S(0.15, 0.034, 0.095))
    head.add(ico(1.0, 1), "HairBrown", T(0.105, -0.325, zc + 0.185) @ R(-22, 'Y') @ S(0.095, 0.032, 0.07))
    objs.append(head.finish())

    # --- Scarf: chunky ring around the neck, a knot and two tails trailing to the -X/back side.
    scarf = Obj("Scarf", (0, 0, 0.62))
    scarf.add(torus(0.335, 0.10, major=12, minor=5, rz=0.085), "ScarfTeal", T(0, 0, 0.625))
    scarf.add(ico(1.0, 1), "ScarfTeal", T(-0.36, 0.20, 0.62) @ S(0.11, 0.11, 0.10))
    scarf.add(sweep([(-0.36, 0.20, 0.62), (-0.54, 0.30, 0.52), (-0.66, 0.44, 0.36), (-0.74, 0.60, 0.27)],
                    [(0.045, 0.10), (0.04, 0.10), (0.035, 0.11), (0.03, 0.125)], sides=4, ref=(0, 0, 1)),
              "ScarfTeal")
    scarf.add(sweep([(-0.36, 0.20, 0.62), (-0.44, 0.36, 0.48), (-0.47, 0.50, 0.30), (-0.50, 0.58, 0.14)],
                    [(0.04, 0.09), (0.035, 0.09), (0.03, 0.095), (0.03, 0.11)], sides=4, ref=(1, 0, 0)),
              "ScarfTeal")
    objs.append(scarf.finish())

    # --- Lantern: tuning-fork staff with a glowing orb between the tines. Pivot at the grip.
    sx, sy = 0.66, -0.25
    lan = Obj("Lantern", (sx, sy, 0.51))
    lan.add(lathe([(0.0, 0.0), (0.05, 0.0), (0.045, 1.16), (0.0, 1.16)], 6), "StaffIvory", T(sx, sy, 0))
    lan.add(lathe([(0.0, 1.10), (0.085, 1.10), (0.085, 1.20), (0.0, 1.20)], 6), "ForkGold", T(sx, sy, 0))
    fork = [(-0.135, 0, 1.60), (-0.135, 0, 1.36), (-0.10, 0, 1.25), (0.0, 0, 1.20),
            (0.10, 0, 1.25), (0.135, 0, 1.36), (0.135, 0, 1.60)]
    lan.add(sweep(fork, [0.05] * 7, sides=4, ref=(0, 1, 0), roll=TAU / 8), "ForkGold", T(sx, sy, 0))
    lan.add(ico(1.0, 1), "GlowCyan", T(sx, sy, 1.43) @ S(0.085))
    objs.append(lan.finish())
    return objs


# ----------------------------------------------------------------------------- the Bell
def build_bell():
    rng = random.Random(11)
    frame = Obj("Frame", (0, 0, 0))
    frame.add(box((2.15, 0.86, 0.16), bevel=0.035, jitter=0.012, rng=rng), "StoneDark", T(0, 0, 0.08))
    for sx in (-1, 1):
        z = 0.16
        for h, w, d, m in ((0.30, 0.40, 0.52, "StoneMid"), (0.48, 0.30, 0.42, "StoneLight"),
                           (0.46, 0.31, 0.43, "StoneMid"), (0.12, 0.40, 0.52, "StoneLight")):
            frame.add(box((w, d, h), bevel=0.03, jitter=0.012, rng=rng), m,
                      T(sx * 0.72 + rng.uniform(-0.012, 0.012), rng.uniform(-0.012, 0.012), z + h / 2))
            z += h
    spring = 1.52            # arch springline (top of the imposts)
    n = 7
    for i in range(n):
        a0 = math.pi * i / n + 0.012
        a1 = math.pi * (i + 1) / n - 0.012
        key = (i == n // 2)
        ro = 0.93 if key else 0.87 + rng.uniform(-0.015, 0.015)
        dep = 0.48 if key else 0.42
        frame.add(wedge(a0, a1, 0.57, ro, dep), "StoneLight" if key else ("StoneMid" if i % 2 else "StoneLight"),
                  T(0, 0, spring), bevel=0.025)
    # wooden headstock the bell hangs from, let into the arch stones
    frame.add(box((1.06, 0.17, 0.13), bevel=0.02), "WoodBrown", T(0, 0, spring + 0.455))
    # moss creeping over the plinth
    for (x, y, s) in ((-0.93, -0.30, 0.17), (0.86, 0.31, 0.15), (0.40, -0.36, 0.11), (-0.35, 0.35, 0.10)):
        frame.add(ico(1.0, 1), "Moss", T(x, y, 0.16) @ S(s, s * 0.8, s * 0.45))

    frame.snap_floor()

    # Bell: pivot at the hanging point (underside of the headstock); swings about the X axis.
    pz = spring + 0.39
    bell = Obj("Bell", (0, 0, pz))
    prof = [(0.0, -0.085), (0.11, -0.085), (0.185, -0.14), (0.225, -0.27), (0.25, -0.46),
            (0.30, -0.64), (0.385, -0.75), (0.42, -0.80), (0.365, -0.80), (0.30, -0.70),
            (0.215, -0.50), (0.17, -0.28), (0.0, -0.22)]
    bell.add(lathe(prof, 12, face_mat=lambda i, j: 1 if i in (5, 6, 7) else 0),
             ["BellBronze", "BellGold"], T(0, 0, pz))
    bell.add(lathe([(0.0, 0.0), (0.06, 0.0), (0.06, -0.10), (0.0, -0.10)], 6), "BellGold", T(0, 0, pz))
    bell.add(lathe([(0.0, -0.20), (0.03, -0.20), (0.03, -0.76), (0.0, -0.76)], 5), "BellGold", T(0, 0, pz))
    bell.add(ico(1.0, 1), "BellGold", T(0, 0, pz - 0.80) @ S(0.085))
    return [frame.finish(), bell.finish()]


# ----------------------------------------------------------------------------- floating rocks
def build_rock(name, seed, across, n, depth_ratio, elong):
    rng = random.Random(seed)
    Rr = across / 2.0
    D = depth_ratio * across
    angs = [TAU * (i + rng.uniform(-0.22, 0.22)) / n for i in range(n)]
    rad = [rng.uniform(0.70, 1.0) for _ in range(n)]
    outline = [Vector((Rr * r * math.cos(a), Rr * r * math.sin(a) / elong, 0.0)) for a, r in zip(angs, rad)]
    tip = Vector((rng.uniform(-0.18, 0.18) * Rr, rng.uniform(-0.18, 0.18) * Rr / elong, -D))

    ob = Obj(name)
    # stone body: rings shrinking towards an off-centre tip
    bm = bmesh.new()
    levels = [(0.0, 1.0, 0.0), (0.24, 0.95, 0.10), (0.52, 0.64, 0.18), (0.78, 0.33, 0.22)]
    rings = []
    for li, (zf, s, jit) in enumerate(levels):
        ring = []
        for p in outline:
            k = s * (1.0 + rng.uniform(-jit, jit))
            c = tip * zf if li else Vector((0, 0, 0))
            ring.append(bm.verts.new(Vector((p.x * k + c.x * 0.7, p.y * k + c.y * 0.7,
                                             -D * zf + (rng.uniform(-0.05, 0.05) * D if li else 0.0)))))
        rings.append(ring)
    tv = bm.verts.new(tip)
    for li in range(len(rings) - 1):
        a, b = rings[li], rings[li + 1]
        for j in range(n):
            k = (j + 1) % n
            f = bm.faces.new((a[j], b[j], b[k], a[k]))
            f.material_index = 0 if li == 0 else (1 if li == 1 else 2)
    for j in range(n):
        f = bm.faces.new((rings[-1][j], tv, rings[-1][(j + 1) % n]))
        f.material_index = 2
    bm.faces.new(rings[0])
    ob.add(bm, ["StoneLight", "StoneMid", "StoneDark"])

    # grass cap: overhanging slab with a flat-ish top
    tg = 0.10 + 0.045 * across
    bm = bmesh.new()
    r0 = [bm.verts.new((p.x * 1.03, p.y * 1.03, -0.05 * across)) for p in outline]
    r1 = [bm.verts.new((p.x * 1.08, p.y * 1.08, tg * 0.45 + rng.uniform(-0.03, 0.03))) for p in outline]
    r2 = [bm.verts.new((p.x * 0.90, p.y * 0.90, tg + rng.uniform(-0.02, 0.02))) for p in outline]
    top = bm.verts.new((rng.uniform(-0.1, 0.1) * Rr, rng.uniform(-0.1, 0.1) * Rr / elong, tg + 0.02 * across))
    for a, b in ((r0, r1), (r1, r2)):
        for j in range(n):
            k = (j + 1) % n
            bm.faces.new((a[j], a[k], b[k], b[j])).material_index = 0
    for j in range(n):
        bm.faces.new((r2[j], r2[(j + 1) % n], top)).material_index = 1
    bm.faces.new(r0)
    ob.add(bm, ["Moss", "MossLight"])

    # a few boulders sitting on the grass
    for _ in range(2 + (seed % 2)):
        a = rng.uniform(0, TAU)
        d = rng.uniform(0.25, 0.62) * Rr
        s = rng.uniform(0.09, 0.16) * across
        ob.add(box((s, s * rng.uniform(0.7, 1.0), s * rng.uniform(0.6, 0.9)), bevel=s * 0.16, jitter=s * 0.08, rng=rng),
               "StoneLight",
               T(d * math.cos(a), d * math.sin(a) / elong, tg + s * 0.22) @ R(rng.uniform(0, 90), 'Z') @ R(rng.uniform(-12, 12), 'X'))
    # hanging shards under the rim
    for _ in range(2):
        a = rng.uniform(0, TAU)
        d = rng.uniform(0.45, 0.62) * Rr
        w = rng.uniform(0.14, 0.2) * across
        h = rng.uniform(0.35, 0.55) * D
        ob.add(lathe([(0.0, 0.0), (w * 0.8, -0.02), (w, -0.2 * h), (w * 0.55, -0.62 * h), (0.0, -h)], 5,
                     phase=rng.uniform(0, 1),
                     warp=lambda co, i, j, r=rng, w=w: co + Vector((r.uniform(-.12, .12) * w, r.uniform(-.12, .12) * w, 0))),
               "StoneDark", T(d * math.cos(a), d * math.sin(a) / elong, -0.12 * D))
    ob.center_pivot()
    return ob.finish(location=(0, 0, 0))


def build_rocks():
    specs = [("Rock1", 3, 2.2, 7, 0.66, 1.00),
             ("Rock2", 8, 3.0, 8, 0.58, 1.25),
             ("Rock3", 21, 3.6, 9, 0.62, 1.10),
             ("Rock4", 34, 4.3, 9, 0.50, 1.35),
             ("Rock5", 55, 5.0, 10, 0.54, 1.15)]
    return [build_rock(*s) for s in specs]


# ----------------------------------------------------------------------------- echo stone
def build_crystal():
    ob = Obj("Crystal", (0, 0, 0))

    def skew(co, i, j):
        if i == 2:                       # uneven shoulder so it does not look machined
            co.z += 0.045 * math.sin(j * 2.1)
        return co

    ob.add(lathe([(0.0, -0.45), (0.185, -0.15), (0.215, 0.17), (0.0, 0.45)], 6,
                 face_mat=lambda i, j: (j + i) % 2, warp=skew),
           ["CrystalCyan", "CrystalCyanDeep"])
    # three small shards orbiting the main stone
    for k, (zz, hh) in enumerate(((-0.20, 0.22), (0.06, 0.17), (0.27, 0.14))):
        a = TAU * k / 3 + 0.4
        ob.add(lathe([(0.0, -hh / 2), (hh * 0.22, -hh * 0.08), (0.0, hh / 2)], 4,
                     face_mat=lambda i, j: (j + i) % 2),
               ["CrystalCyanDeep", "CrystalCyan"],
               T(0.36 * math.cos(a), 0.36 * math.sin(a), zz) @ R(14, 'X') @ R(40 * k, 'Z'))
    return [ob.finish()]


# ----------------------------------------------------------------------------- export
def clear_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for me in list(bpy.data.meshes):
        if me.users == 0:
            bpy.data.meshes.remove(me)


def export(objs, path):
    for o in bpy.data.objects:
        o.select_set(False)
    for o in objs:
        assert tuple(o.rotation_euler) == (0.0, 0.0, 0.0) and tuple(o.scale) == (1.0, 1.0, 1.0)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
        export_cameras=False, export_lights=False, export_animations=False, export_skins=False,
        export_morph=False, export_texcoords=False, export_normals=True, export_tangents=False,
        export_vertex_color='NONE', export_materials='EXPORT', export_extras=False)
    tris = sum(len(o.data.polygons) for o in objs)
    print(f"EXPORTED {os.path.basename(path)} objects={[o.name for o in objs]} tris={tris} bytes={os.path.getsize(path)}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    here = os.path.dirname(os.path.abspath(__file__))
    out = argv[0] if argv else os.path.join(os.path.dirname(os.path.dirname(here)), "assets")
    os.makedirs(out, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for fname, builder in (("tuner.glb", build_tuner), ("bell.glb", build_bell),
                           ("rocks.glb", build_rocks), ("crystal.glb", build_crystal)):
        clear_scene()
        export(builder(), os.path.join(out, fname))


main()
