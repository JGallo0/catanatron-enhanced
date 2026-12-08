"""Generate flowing cape previews with two cloth deformation targets."""
from math import cos, pi, sin
from pathlib import Path

import bpy


folder = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/capes"
for style, length, hem, weight in (
    ("traveler", 0.86, 0.30, 1.0),
    ("navy_commander", 0.94, 0.32, 0.84),
    ("royal_mantle", 1.04, 0.38, 0.66),
):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / f"{style}.glb"))
    original = bpy.data.objects["cape_cloth"]
    material = original.data.materials[0]
    pivot = original.parent
    bpy.data.objects.remove(original, do_unlink=True)
    material.use_backface_culling = False
    shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Roughness"].default_value = 0.86

    columns, rows = 33, 31
    samples = [(2 * column / (columns - 1) - 1, row / (rows - 1))
               for row in range(rows) for column in range(columns)]
    points = []
    for u, t in samples:
        width = 0.18 + (hem - 0.18) * t ** 0.8
        fold = 0.027 * t ** 0.65 * cos(u * 3.1 * pi + 0.65 * t)
        points.append((u * width, 0.026 + 0.062 * t + fold - 0.020 * u * u,
                       -length * t - 0.038 * (1 - u * u) * t ** 3))
    faces = [(i, i + columns, i + columns + 1, i + 1)
             for i in range((rows - 1) * columns) if i % columns != columns - 1]
    mesh = bpy.data.meshes.new("Folded cloth")
    mesh.from_pydata(points, [], faces)
    mesh.update()
    mesh.materials.append(material)
    for face in mesh.polygons:
        face.use_smooth = True
    cloth = bpy.data.objects.new("cape_fluid_cloth", mesh)
    bpy.context.collection.objects.link(cloth)
    cloth.parent = pivot
    cloth.shape_key_add(name="Basis")
    for phase, name in ((0, "Cloth breeze"), (pi / 2, "Cloth return")):
        target = cloth.shape_key_add(name=name)
        for vertex, (u, t), (x, y, z) in zip(target.data, samples, points):
            fall = t ** 2
            vertex.co = (x + 0.025 * weight * fall * sin(phase + t),
                         y + 0.059 * weight * fall * sin(phase + 2.1 * u + t),
                         z + 0.013 * weight * fall * cos(phase + 2.1 * u))
    bpy.ops.export_scene.gltf(
        filepath=str(folder / f"{style}_tailored.glb"), export_format="GLB",
    )
