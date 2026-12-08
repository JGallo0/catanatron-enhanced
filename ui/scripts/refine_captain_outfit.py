"""Generate the captain's clothing preview, preserving the articulated rig."""
from pathlib import Path

import bmesh
import bpy


folder = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/outfits"
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(folder / "captain.glb"))

for obj in list(bpy.data.objects):
    if obj.type != "MESH":
        continue
    for material in obj.data.materials:
        shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
        if material.name.startswith(("mat_primary", "mat_secondary")):
            shader.inputs["Roughness"].default_value = 0.87
        elif material.name.startswith("mat_metal"):
            shader.inputs["Roughness"].default_value = 0.46
    if obj.name.startswith(("epaulet_", "lapel_")):
        mesh = bmesh.new()
        mesh.from_mesh(obj.data)
        bmesh.ops.remove_doubles(mesh, verts=list(mesh.verts), dist=0.00004)
        mesh.to_mesh(obj.data)
        mesh.free()
        bevel = obj.modifiers.new("Soft sewn edges", "BEVEL")
        bevel.width = 0.003
        bevel.segments = 3
        bevel.angle_limit = 0.55
    if obj.name.startswith("btn_"):
        obj.scale.y *= 0.57
        obj.scale.x *= 0.91
        obj.scale.z *= 0.91

for side in (-1, 1):
    lapel = bpy.data.objects[f"lapel_{side}"]
    thread = lapel.data.materials[0].copy()
    thread.name = "captain_fixed_thread"
    shader = next(node for node in thread.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = (0.35, 0.23, 0.12, 1)
    curve = bpy.data.curves.new(f"Lapel topstitch {side}", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = 0.00105
    curve.bevel_resolution = 2
    curve.materials.append(thread)
    front = min(vertex.co.y for vertex in lapel.data.vertices) - 0.0006
    for index in range(19):
        t = (index + 1) / 21
        x = side * (0.077 - 0.035 * t)
        z = -0.045 - 0.25 * t
        stitch = curve.splines.new("POLY")
        stitch.points.add(1)
        stitch.points[0].co = (x, front, z, 1)
        stitch.points[1].co = (x - side * 0.001, front, z - 0.005, 1)
    seam = bpy.data.objects.new(curve.name, curve)
    bpy.context.collection.objects.link(seam)
    seam.parent = lapel

bpy.ops.export_scene.gltf(
    filepath=str(folder / "captain_tailored.glb"),
    export_format="GLB",
    export_draco_mesh_compression_enable=True,
)
