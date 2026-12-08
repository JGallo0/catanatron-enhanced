"""Export refined accessory previews with their original attachment points."""
from math import cos, pi, sin
from pathlib import Path

import bpy


models = Path(__file__).resolve().parents[1] / "public/assets/models/avatars"
styles = {
    "props_hand": ("spyglass", "scroll", "royal_scepter", "sun_rapier"),
    "props_back": ("explorer_pack", "sheathed_sword", "imperial_shield"),
}


def piping(parent, name, points, material, thickness):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = thickness
    curve.bevel_resolution = 2
    curve.materials.append(material)
    spline = curve.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for vertex, point in zip(spline.points, points):
        vertex.co = (*point, 1)
    detail = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(detail)
    detail.parent = parent


for category, names in styles.items():
    for style in names:
        folder = models / category
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(folder / f"{style}.glb"))
        metal = bpy.data.materials["mat_metal"]
        for material in bpy.data.materials:
            shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
            shader.inputs["Roughness"].default_value = 0.42 if material == metal else 0.84
        for obj in list(bpy.data.objects):
            if obj.type != "MESH" or obj.name == "rapier_blade":
                continue
            bevel = obj.modifiers.new("Round manufactured edges", "BEVEL")
            bevel.width = 0.0018
            bevel.segments = 3
            bevel.angle_limit = 0.56

        if style in {"spyglass", "scroll"}:
            barrel = bpy.data.objects["spyglass_barrel" if style == "spyglass" else "scroll_paper"]
            rings = ((0.158, 0.032), (0.229, 0.0315)) if style == "spyglass" else ((-0.132, 0.0315), (0.132, 0.0315))
            for index, (height, radius) in enumerate(rings):
                piping(barrel, f"Rolled edge {index}", [
                    (radius * cos(a), radius * sin(a), height)
                    for a in (step * 2 * pi / 48 for step in range(49))
                ], metal if style == "spyglass" else barrel.data.materials[0], 0.0017)
        elif style == "explorer_pack":
            pack = bpy.data.objects["pack_body"]
            thread = pack.data.materials[0].copy()
            thread.name = "pack_fixed_thread"
            shader = next(node for node in thread.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
            shader.inputs["Base Color"].default_value = (0.30, 0.19, 0.095, 1)
            for side in (-1, 1):
                for index in range(16):
                    z = -0.12 + index * 0.015
                    piping(pack, f"Pack stitch {side} {index}",
                           [(side * 0.092, 0.070, z), (side * 0.090, 0.071, z + 0.007)],
                           thread, 0.0014)
        bpy.ops.export_scene.gltf(
            filepath=str(folder / f"{style}_tailored.glb"), export_format="GLB",
            export_draco_mesh_compression_enable=True,
        )
