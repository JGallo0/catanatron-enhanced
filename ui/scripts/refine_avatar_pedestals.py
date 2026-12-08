"""Give each stage base its own surface and edge treatment."""
from math import sin, cos
from pathlib import Path

import bpy


folder = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/pedestals"
for style in ("stone_wood", "runic_gold", "obsidian_crown"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / f"{style}.glb"))
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        bevel = obj.modifiers.new("Finished stage edges", "BEVEL")
        bevel.width = 0.008 if style == "stone_wood" else 0.004
        bevel.segments = 3
        for material in obj.data.materials:
            shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
            metal = material.name.startswith("mat_metal")
            shader.inputs["Roughness"].default_value = (
                0.45 if metal else {"stone_wood": 0.91, "runic_gold": 0.73, "obsidian_crown": 0.34}[style]
            )
        colors = obj.data.color_attributes.new(name="Stage finish", type="FLOAT_COLOR", domain="POINT")
        obj.data.color_attributes.active_color = colors
        for vertex in obj.data.vertices:
            x, y, z = obj.matrix_world @ vertex.co
            if style == "stone_wood":
                tone = 0.87 + 0.085 * sin(x * 83 + cos(y * 8))
            elif style == "runic_gold":
                tone = 0.94 + 0.045 * cos(z * 57)
            else:
                tone = 0.87 + 0.095 * sin(x * 9 + y * 15 + z * 7)
            colors.data[vertex.index].color = (tone, tone, tone, 1)
    bpy.ops.export_scene.gltf(filepath=str(folder / f"{style}_tailored.glb"),
                              export_format="GLB", export_vertex_color="ACTIVE")
