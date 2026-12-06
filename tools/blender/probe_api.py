"""Prints API facts for the installed Blender (exporter params, material sockets). Diagnostic only."""
import bpy
print("VERSION", bpy.app.version_string)
m = bpy.data.materials.new("T")
print("has use_nodes", hasattr(m, "use_nodes"), "node_tree", m.node_tree)
try:
    m.use_nodes = True
except Exception as e:
    print("use_nodes err", e)
print("nodes", [(n.bl_idname, n.name) for n in m.node_tree.nodes] if m.node_tree else None)
if m.node_tree:
    for n in m.node_tree.nodes:
        if n.bl_idname == 'ShaderNodeBsdfPrincipled':
            print("inputs", [i.name for i in n.inputs])
print("mat attrs", [a for a in dir(m) if 'cull' in a or 'backface' in a or 'diffuse' in a])
me = bpy.data.meshes.new("M")
print("mesh attrs", [a for a in dir(me) if 'smooth' in a or 'shade' in a or 'normal' in a])
s = bpy.context.scene
print("view transforms", [e.identifier for e in s.view_settings.bl_rna.properties['view_transform'].enum_items], s.view_settings.view_transform)
print("eevee attrs", [a for a in dir(s.eevee) if not a.startswith('_')])
print("world", s.world, bpy.data.worlds[:])
print("light types", [e.identifier for e in bpy.types.Light.bl_rna.properties['type'].enum_items])
print("ops", hasattr(bpy.ops.object, 'shade_auto_smooth'), hasattr(bpy.ops.object, 'shade_flat'))
print("import", bpy.ops.import_scene.gltf.get_rna_type() is not None)
