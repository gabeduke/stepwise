"""Validates the exported .glb files and writes assets/manifest.json.

Pure standard-library Python (no bpy), everything is read back from the .glb bytes:
  python3 tools/blender/validate_manifest.py "<assets dir>"
  (or with Blender's bundled Python: blender -b --python-exit-code 1 -P validate_manifest.py -- "<assets dir>")
Exits non-zero if any check fails.
"""
import json
import os
import struct
import sys

EXPECTED = {
    "tuner.glb": ["Body", "Head", "Scarf", "Lantern"],
    "bell.glb": ["Frame", "Bell"],
    "rocks.glb": ["Rock1", "Rock2", "Rock3", "Rock4", "Rock5"],
    "crystal.glb": ["Crystal"],
}
NOTES = {
    "tuner.glb": "Faces +Z, feet at y=0. Body/Head/Scarf/Lantern are sibling root nodes; "
                 "Head and Scarf pivot at the neck, Lantern pivots at the grip. Glow material: GlowCyan.",
    "bell.glb": "Bell node origin is the hanging pivot; swing it about its local X axis (through the arch).",
    "rocks.glb": "All five rocks sit at the origin, each centred on its own bounding box.",
    "crystal.glb": "Origin at the centre of the main stone; three small shards orbit it in the same mesh.",
}
COMP = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2), 5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
errors = []


def check(cond, msg):
    if not cond:
        errors.append(msg)
        print("FAIL:", msg)


def read_glb(path):
    data = open(path, "rb").read()
    magic, version, length = struct.unpack_from("<4sII", data, 0)
    check(magic == b"glTF", f"{path}: bad magic {magic!r}")
    check(version == 2 and length == len(data), f"{path}: bad header")
    off, js, bin_ = 12, None, b""
    while off < len(data):
        clen, ctype = struct.unpack_from("<II", data, off)
        chunk = data[off + 8: off + 8 + clen]
        if ctype == 0x4E4F534A:
            js = json.loads(chunk.decode("utf-8"))
        elif ctype == 0x004E4942:
            bin_ = chunk
        off += 8 + clen
    return js, bin_, len(data)


def accessor(js, bin_, idx):
    acc = js["accessors"][idx]
    bv = js["bufferViews"][acc["bufferView"]]
    fmt, size = COMP[acc["componentType"]]
    n = NCOMP[acc["type"]]
    start = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = bv.get("byteStride", size * n)
    out = []
    for i in range(acc["count"]):
        vals = struct.unpack_from("<" + fmt * n, bin_, start + i * stride)
        out.append(vals if n > 1 else vals[0])
    return out


def inspect(path, expected):
    js, bin_, nbytes = read_glb(path)
    fname = os.path.basename(path)
    nodes = js.get("nodes", [])
    names = [n.get("name") for n in nodes]
    check(sorted(names) == sorted(expected), f"{fname}: node names {names} != {expected}")
    for key in ("images", "textures", "samplers", "cameras", "animations", "skins"):
        check(key not in js, f"{fname}: unexpected '{key}'")
    check("KHR_lights_punctual" not in js.get("extensionsUsed", []), f"{fname}: lights exported")
    roots = js["scenes"][js.get("scene", 0)]["nodes"]
    check(len(roots) == len(nodes), f"{fname}: expected a flat list of root nodes")

    mats = js.get("materials", [])
    emissive = []
    for m in mats:
        ef = m.get("emissiveFactor", [0, 0, 0])
        if any(c > 0 for c in ef):
            strength = m.get("extensions", {}).get("KHR_materials_emissive_strength", {}).get("emissiveStrength", 1.0)
            emissive.append({"name": m["name"], "emissiveFactor": [round(c, 4) for c in ef], "emissiveStrength": strength})
        pbr = m.get("pbrMetallicRoughness", {})
        check("baseColorTexture" not in pbr, f"{fname}: material {m.get('name')} has a texture")

    objects, total_tris = [], 0
    glo, ghi = [1e9] * 3, [-1e9] * 3
    for n in nodes:
        check("rotation" not in n and "scale" not in n and "matrix" not in n,
              f"{fname}: node {n.get('name')} has rotation/scale")
        t = n.get("translation", [0.0, 0.0, 0.0])
        mesh = js["meshes"][n["mesh"]]
        lo, hi = [1e9] * 3, [-1e9] * 3
        tris, volume, bad_normals, used = 0, 0.0, 0, []
        for prim in mesh["primitives"]:
            check(prim.get("mode", 4) == 4, f"{fname}: non-triangle primitive")
            check("TEXCOORD_0" not in prim["attributes"], f"{fname}: UVs exported")
            pos = accessor(js, bin_, prim["attributes"]["POSITION"])
            nor = accessor(js, bin_, prim["attributes"]["NORMAL"])
            idx = accessor(js, bin_, prim["indices"])
            tris += len(idx) // 3
            mname = mats[prim["material"]]["name"]
            used.append(mname)
            for p in pos:
                for k in range(3):
                    lo[k] = min(lo[k], p[k])
                    hi[k] = max(hi[k], p[k])
            for i in range(0, len(idx), 3):
                a, b, c = pos[idx[i]], pos[idx[i + 1]], pos[idx[i + 2]]
                u = [b[k] - a[k] for k in range(3)]
                v = [c[k] - a[k] for k in range(3)]
                fn = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
                volume += (a[0] * fn[0] + a[1] * fn[1] + a[2] * fn[2]) / 6.0
                vn = nor[idx[i]]
                if fn[0] * vn[0] + fn[1] * vn[1] + fn[2] * vn[2] < 0:
                    bad_normals += 1
            if fname == "tuner.glb" and mname == "EyeIndigo":
                zmin = min(p[2] for p in pos) + t[2]
                check(zmin > 0, f"{fname}: eyes are not on the +Z side (min z {zmin})")
        check(volume > 0, f"{fname}: {n['name']} has negative signed volume (inverted normals)")
        check(bad_normals == 0, f"{fname}: {n['name']} has {bad_normals} triangles wound against their normals")
        wlo = [lo[k] + t[k] for k in range(3)]
        whi = [hi[k] + t[k] for k in range(3)]
        for k in range(3):
            glo[k] = min(glo[k], wlo[k])
            ghi[k] = max(ghi[k], whi[k])
        total_tris += tris
        objects.append({
            "name": n["name"],
            "origin": [round(c, 4) for c in t],
            "size": [round(hi[k] - lo[k], 4) for k in range(3)],
            "min": [round(c, 4) for c in wlo],
            "max": [round(c, 4) for c in whi],
            "triangles": tris,
            "materials": used,
        })
    check(total_tris < 6000, f"{fname}: {total_tris} triangles")
    check(nbytes < 300 * 1024, f"{fname}: {nbytes} bytes")
    if fname in ("tuner.glb", "bell.glb"):
        check(abs(glo[1]) < 1e-4, f"{fname}: does not stand on y=0 (min y {glo[1]})")
    if fname in ("tuner.glb", "crystal.glb"):
        check(len(emissive) > 0, f"{fname}: no emissive material")
    return {
        "file": fname,
        "bytes": nbytes,
        "triangles": total_tris,
        "objects": [o["name"] for o in objects],
        "size": [round(ghi[k] - glo[k], 4) for k in range(3)],
        "min": [round(c, 4) for c in glo],
        "max": [round(c, 4) for c in ghi],
        "materials": [m["name"] for m in mats],
        "emissive_materials": emissive,
        "notes": NOTES[fname],
        "object_details": objects,
    }


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    # works both as `python3 validate_manifest.py <dir>` and as `blender -b -P validate_manifest.py -- <dir>`
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    assets = args[0] if args else os.path.join(os.path.dirname(os.path.dirname(here)), "assets")
    files = [inspect(os.path.join(assets, f), names) for f, names in EXPECTED.items()]
    manifest = {
        "generator": "tools/blender/build_assets.py (Blender, headless)",
        "space": "glTF: +Y up, right-handed; sizes are x,y,z in scene units; the Tuner faces +Z",
        "files": files,
    }
    preview = os.path.join(assets, "preview.png")
    if os.path.exists(preview):
        manifest["preview"] = {"file": "preview.png", "bytes": os.path.getsize(preview)}
    with open(os.path.join(assets, "manifest.json"), "w") as fh:
        json.dump(manifest, fh, indent=2)
        fh.write("\n")
    for f in files:
        print(f"{f['file']}: {f['triangles']} tris, {f['bytes']} bytes, size {f['size']}, objects {f['objects']}")
    print("OK" if not errors else f"{len(errors)} CHECK(S) FAILED")
    sys.exit(1 if errors else 0)


main()
