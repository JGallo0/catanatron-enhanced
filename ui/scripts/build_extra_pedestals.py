"""Build three original stage bases with a common zero-height support plane."""
from math import cos, pi, sin, sqrt
from pathlib import Path

import bpy


folder = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/pedestals"


def finish(name, color, roughness, metallic=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
    output = mat.node_tree.nodes.new("ShaderNodeOutputMaterial")
    mat.node_tree.links.new(shader.outputs["BSDF"], output.inputs["Surface"])
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    return mat


def surface(name, material, bevel=0.005):
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(material)
    if bevel:
        edge = obj.modifiers.new("Soft edges", "BEVEL")
        edge.width = bevel
        edge.segments = 3
    return obj


def cylinder(name, radius, depth, center, material, sides=48, bevel=0.005):
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=radius, depth=depth, location=center)
    return surface(name, material, bevel)


def board(name, center, size, material):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    bpy.context.object.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return surface(name, material)


for style in ("harbor_dock", "forest_altar", "volcanic_forge"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    accent = finish("mat_metal", (0.26, 0.18, 0.09), 0.55, 0.65)
    if style == "harbor_dock":
        wood = [finish(f"dock_oak_{i}", (0.16 + i * 0.022, 0.077 + i * 0.010, 0.032), 0.87)
                for i in range(3)]
        beam = finish("mat_secondary", (0.096, 0.047, 0.022), 0.88)
        for x in (-0.43, 0.43):
            board("Cross support", (x, 0, -0.119), (0.15, 1.22, 0.092), beam)
        for i in range(11):
            y = (i - 5) * 0.128
            span = 2 * sqrt(0.83 ** 2 - y ** 2)
            board("Deck plank", (0, y, -0.044), (span, 0.122, 0.088), wood[i % 3])
            for x in (-0.43, 0.43):
                cylinder("Iron pin", 0.016, 0.007, (x, y, -0.004), accent, 12, 0.001)
    elif style == "forest_altar":
        stone = finish("mat_secondary", (0.18, 0.22, 0.16), 0.94)
        moss = finish("forest_moss", (0.093, 0.19, 0.053), 0.98)
        cylinder("Weathered altar", 0.83, 0.17, (0, 0, -0.085), stone, 10, 0.021)
        for i in range(18):
            angle = i * 2 * pi / 18
            radius = 0.76 + 0.023 * sin(i * 2.1)
            cylinder("Moss patch", 0.038 + 0.017 * (1 + sin(i)), 0.018,
                     (radius * cos(angle), radius * sin(angle), -0.013), moss, 8)
        for i in range(8):
            angle = i * pi / 4
            mark = board("Bronze inlay", (0.64 * cos(angle), 0.64 * sin(angle), -0.004),
                         (0.039, 0.014, 0.006), accent)
            mark.rotation_euler.z = angle + pi / 4
    else:
        basalt = finish("mat_secondary", (0.056, 0.044, 0.039), 0.81)
        ember = finish("forge_ember", (0.68, 0.10, 0.022), 0.67)
        shader = next(node for node in ember.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
        shader.inputs["Emission Color"].default_value = (0.85, 0.079, 0.010, 1)
        shader.inputs["Emission Strength"].default_value = 0.65
        cylinder("Basalt foundation", 0.82, 0.19, (0, 0, -0.095), basalt, 8, 0.016)
        for i in range(16):
            angle = i * pi / 8
            groove = board("Ember inlay", (0.70 * cos(angle), 0.70 * sin(angle), -0.003),
                           (0.13, 0.020, 0.005), ember)
            groove.rotation_euler.z = angle + 0.42
        for i in range(8):
            angle = (i + 0.5) * pi / 4
            cylinder("Forge rivet", 0.026, 0.012,
                     (0.60 * cos(angle), 0.60 * sin(angle), -0.006), accent, 8)

    bpy.ops.export_scene.gltf(filepath=str(folder / f"{style}.glb"), export_format="GLB")
