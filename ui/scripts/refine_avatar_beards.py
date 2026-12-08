"""Build the fine-strand versions of the existing beard catalog."""
from math import cos, pi, sin
from pathlib import Path

import bpy


folder = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/beards"


def bundle(name, parent, material, radius, origin=(0, 0, 0)):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 3
    curve.bevel_resolution = 1
    curve.bevel_depth = radius
    curve.materials.append(material)
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    obj.location = origin
    return curve


def strand(curve, points):
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for control, (point, radius) in zip(spline.bezier_points, points):
        control.co = point
        control.radius = radius
        control.handle_left_type = control.handle_right_type = "AUTO"


for style in ("mustache", "goatee", "captain_trimmed", "full", "full_viking"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / f"{style}.glb"))
    original = bpy.data.objects["mustache_1"]
    root = original.parent
    hair = original.data.materials[0]
    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and not obj.name.startswith("viking_clasp_"):
            bpy.data.objects.remove(obj, do_unlink=True)

    for side in (-1, 1):
        whiskers = bundle(f"whiskers_{side}", root, hair, 0.0013)
        width = {"mustache": 0.067, "goatee": 0.046, "captain_trimmed": 0.052,
                 "full": 0.053, "full_viking": 0.061}[style]
        for index in range(58):
            lane = (index - 28.5) / 28.5
            extent = width * (0.71 + 0.29 * cos(lane * 1.25))
            strand(whiskers, [
                ((side * (0.001 + extent * t),
                  -0.113 + 0.033 * t ** 2 + 0.002 * sin(index * 2 + t * 6),
                  0.083 + lane * (0.008 - 0.005 * t)
                  - 0.012 * sin(pi * t) + (0.010 if style == "mustache" else 0.004) * t ** 3),
                 0.94 - 0.82 * t ** 3)
                for t in (step / 8 for step in range(9))
            ])

    if style != "mustache":
        curtain = bundle("jaw_strands", root, hair, 0.0016)
        width = 0.034 if style == "goatee" else 0.091
        length = {"goatee": 0.059, "captain_trimmed": 0.023,
                  "full": 0.078, "full_viking": 0.072}[style]
        for index in range(185):
            u = (index - 92) / 92
            side = abs(u)
            for layer in range(3):
                phase = index * 1.93 + layer
                strand(curtain, [
                    ((width * u * (1 - 0.25 * t) + 0.002 * sin(t * 7 + phase),
                      -0.107 + (0.012 if style == "goatee" else 0.060) * side ** 2
                      - 0.008 * sin(pi * t) + 0.003 * layer,
                      0.049 + (0.004 if style == "goatee" else 0.055) * side ** 2
                      - t * length * (0.79 + 0.15 * cos(phase) + 0.06 * layer)),
                     (1 - 0.88 * t ** 3) * (0.74 + 0.18 * cos(phase)))
                    for t in (step / 6 for step in range(7))
                ])

    if style == "full_viking":
        for index, side in enumerate((-1, 1)):
            origin = (side * 0.034, -0.096, 0.014)
            braid = bundle(f"beard_sway_{index}", root, hair, 0.0021, origin)
            for filament in range(42):
                phase = (filament % 3) * 2 * pi / 3 + (filament // 3 - 6.5) * 0.09
                strand(braid, [
                    ((side * 0.002 * t + 0.010 * cos(t * 22 + phase),
                      0.006 * t + 0.010 * sin(t * 22 + phase),
                      -0.117 * t), 1 - 0.85 * t ** 5)
                    for t in (step / 26 for step in range(27))
                ])
            clasp = bpy.data.objects.get(f"viking_clasp_{side}")
            if clasp:
                bpy.context.view_layer.update()
                world = clasp.matrix_world.copy()
                clasp.parent = bpy.data.objects[f"beard_sway_{index}"]
                clasp.matrix_world = world

    bpy.ops.export_scene.gltf(
        filepath=str(folder / f"{style}_naturalist.glb"),
        export_format="GLB",
        export_draco_mesh_compression_enable=True,
    )
