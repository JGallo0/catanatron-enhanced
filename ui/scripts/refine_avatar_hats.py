"""Generate six fitted headwear previews with softer contours and material detail."""
from math import atan2, cos, sin
from pathlib import Path

import bmesh
import bpy


folder = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/hats"
for style in ("captain", "explorer", "bandana", "helm", "crown_gold", "admiral_bicorne"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / f"{style}.glb"))
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        for material in obj.data.materials:
            shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
            shader.inputs["Roughness"].default_value = 0.49 if material.name.startswith("mat_metal") else 0.87
        mesh = bmesh.new()
        mesh.from_mesh(obj.data)
        bmesh.ops.remove_doubles(mesh, verts=list(mesh.verts), dist=0.00004)
        mesh.to_mesh(obj.data)
        mesh.free()
        if "brim" in obj.name:
            world = obj.matrix_world.copy()
            inverse = world.inverted()
            for vertex in obj.data.vertices:
                point = world @ vertex.co
                radius = (point.x ** 2 + point.y ** 2) ** 0.5
                edge = max(0, (radius - 0.115) / 0.14)
                angle = atan2(point.y, point.x)
                point.z += edge ** 2 * (0.017 * cos(3 * angle) if style == "captain"
                                       else 0.014 * cos(2 * angle))
                vertex.co = inverse @ point
        if obj.name.startswith("helm_cheek"):
            for vertex in obj.data.vertices:
                vertex.co.y *= 0.82 + 0.18 * max(0, (vertex.co.z + 0.042) / 0.084)
        bevel = obj.modifiers.new("Soften trimmed edges", "BEVEL")
        bevel.width = 0.002
        bevel.segments = 3
        bevel.angle_limit = 0.55
        colors = obj.data.color_attributes.new(name="Surface tones", type="FLOAT_COLOR", domain="POINT")
        obj.data.color_attributes.active_color = colors
        for vertex in obj.data.vertices:
            x, y, z = obj.matrix_world @ vertex.co
            tone = 0.94 + 0.035 * sin(x * 96 + z * 82) * cos(y * 78)
            colors.data[vertex.index].color = (tone, tone, tone, 1)
    bpy.ops.export_scene.gltf(filepath=str(folder / f"{style}_tailored.glb"),
                              export_format="GLB", export_vertex_color="ACTIVE",
                              export_draco_mesh_compression_enable=True)
