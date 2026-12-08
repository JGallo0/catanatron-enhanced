"""Generate the eight stylized hair previews with a fitted cap and fine locks."""
from math import cos, pi, sin
from pathlib import Path

import bpy


folder = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/hair"
styles = ("short", "wavy", "bun", "braids", "curly", "long", "navigator", "royal_bun")


def strand(curve, points):
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for control, (position, radius) in zip(spline.bezier_points, points):
        control.co = position
        control.radius = radius
        control.handle_left_type = control.handle_right_type = "AUTO"


def strands(name, parent, material, thickness):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 3
    curve.bevel_resolution = 1
    curve.bevel_depth = thickness
    curve.materials.append(material)
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    return obj


def scalp(angle, t, lift=0):
    front = max(0, -sin(angle))
    edge = 1.97 - 0.77 * front + 0.05 * sin(angle * 5)
    latitude = t * edge
    ripple = 0.0018 * sin(angle * 37 + t * 2) * sin(latitude)
    return ((0.109 + lift + ripple) * sin(latitude) * cos(angle),
            0.018 + (0.114 + lift + ripple) * sin(latitude) * sin(angle),
            0.152 + (0.113 + lift) * cos(latitude))


for style in styles:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / f"{style}.glb"))
    crown = bpy.data.objects["hair_crown_mass"]
    lower = bpy.data.objects["hair_lower_flow"]
    material = bpy.data.objects["hair_cap"].data.materials[0]
    for obj in list(bpy.data.objects):
        if obj.type == "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)

    sides, rings = 96, 24
    vertices = [scalp(i * 2 * pi / sides, row / rings)
                for row in range(1, rings + 1) for i in range(sides)]
    pole = len(vertices)
    vertices.append(scalp(0, 0))
    faces = [(pole, i, (i + 1) % sides) for i in range(sides)]
    for row in range(rings - 1):
        for i in range(sides):
            j = (i + 1) % sides
            faces.append((row * sides + i, (row + 1) * sides + i,
                          (row + 1) * sides + j, row * sides + j))
    cap = bpy.data.meshes.new("Fitted scalp coverage")
    cap.from_pydata(vertices, [], faces)
    cap.update()
    cap.materials.append(material)
    for face in cap.polygons:
        face.use_smooth = True
    cap_obj = bpy.data.objects.new("fitted_hair_cap", cap)
    bpy.context.collection.objects.link(cap_obj)
    # Keep scalp coverage when a hat hides the raised crown.
    cap_obj.parent = lower
    comb = strands("combed_strands", lower, material, 0.00145)
    sweep = 0.78 if style == "navigator" else 0.32
    for index in range(145):
        angle = index * 2 * pi / 145
        strand(comb.data, [
            (scalp(angle + sweep * (1 - t), t, 0.0025), radius)
            for t, radius in ((0.13, 0.45), (0.37, 0.8), (0.62, 1), (0.83, 0.85), (1, 0.28))
        ])

    if style in {"long", "wavy", "curly"}:
        length = {"long": 0.205, "wavy": 0.126, "curly": 0.085}[style]
        wave = {"long": 0.005, "wavy": 0.010, "curly": 0.010}[style]
        for index in range(31):
            angle = -0.12 + index * (pi + 0.24) / 30
            root = scalp(angle, 0.83, 0.004)
            lock = strands(f"hair_sway_{index}", lower, material, 0.0019)
            lock.location = root
            for filament in range(12):
                lane = (filament - 5.5) * 0.00115
                phase = index * 0.41 + filament * 0.18
                strand(lock.data, [
                    ((lane + wave * sin(t * (18 if style == "curly" else 7) + phase) * t,
                      0.012 * sin(angle) * t + 0.004 * sin(t * 9 + phase),
                      -t * length * (0.87 + 0.13 * sin(angle) + 0.055 * sin(phase))),
                     0.16 + 0.84 * sin(pi * (0.2 + 0.8 * t)))
                    for t in (step / 12 for step in range(13))
                ])
    elif style == "braids":
        for index, side in enumerate((-1, 1)):
            braid = strands(f"hair_sway_{index}", lower, material, 0.0025)
            braid.location = (side * 0.098, 0.032, 0.151)
            for bundle in range(3):
                for filament in range(8):
                    phase = bundle * 2 * pi / 3 + (filament - 3.5) * 0.15
                    strand(braid.data, [
                        ((side * 0.02 * t + 0.011 * cos(t * 27 + phase),
                          0.014 * t + 0.012 * sin(t * 27 + phase), -0.21 * t),
                         1 - 0.68 * t ** 4)
                        for t in (step / 32 for step in range(33))
                    ])
    elif style in {"bun", "royal_bun"}:
        bun = strands("coiled_bun", crown, material, 0.0032)
        height = 0.264 if style == "bun" else 0.280
        for index in range(42):
            angle = 2 * pi * index / 42
            strand(bun.data, [
                (((0.018 + 0.023 * sin(pi * t)) * cos(angle + 1.6 * t),
                  0.064 + (0.018 + 0.023 * sin(pi * t)) * sin(angle + 1.6 * t),
                  height - 0.032 + 0.066 * t), 0.46 + 0.54 * sin(pi * t))
                for t in (step / 12 for step in range(13))
            ])

    bpy.ops.export_scene.gltf(
        filepath=str(folder / f"{style}_naturalist.glb"),
        export_format="GLB",
        export_draco_mesh_compression_enable=True,
    )
