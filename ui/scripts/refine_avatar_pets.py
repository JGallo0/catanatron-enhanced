"""Export shoulder birds with layered wing feathers and subtle idle motion."""
from pathlib import Path
from math import sin

import bpy
from mathutils import Vector


def falcon_wing(original):
    side = 1 if original.matrix_world.translation.x > 0 else -1
    name, parent, material = original.name, original.parent, original.data.materials[0]
    bpy.data.objects.remove(original, do_unlink=True)
    points, faces, tones = [], [], []

    def add_shell(front, back, tone):
        start = len(points)
        count = len(front)
        points.extend((side * x, y, z) for x, y, z in front + back)
        contours = [tuple(range(count)), tuple(reversed(range(count, 2 * count)))]
        contours += [(i, i + count, (i + 1) % count + count, (i + 1) % count)
                     for i in range(count)]
        faces.extend(tuple(start + i for i in face) for face in contours)
        tones.extend([tone] * (count * 2))

    # Shoulder, wrist and trailing edge follow the bird's torso.
    shell = [(0.039, -0.016, 0.168), (0.060, -0.007, 0.149),
             (0.066, 0.024, 0.103), (0.052, 0.070, 0.047),
             (0.033, 0.080, 0.042), (0.038, 0.036, 0.119)]
    add_shell(shell, [(x - 0.021, y, z) for x, y, z in shell], 0.87)
    for row, count in ((0, 8), (1, 7)):
        for index in range(count):
            t = index / (count - 1)
            x = 0.052 + 0.014 * sin(t * 2.5)
            y = -0.012 + t * 0.061 - row * 0.013
            z = 0.145 - t * 0.080 + row * 0.021
            span = (0.052 if row == 0 else 0.031) * (0.72 + 0.28 * t)
            feather = [(x, y, z), (x + 0.001, y + span * 0.60, z - span * 0.16),
                       (x - 0.007, y + span, z - span * 0.59),
                       (x - 0.008, y + span * 0.79, z - span * 0.66),
                       (x - 0.002, y + span * 0.31, z - span * 0.47)]
            add_shell(feather, [(px - 0.003, py, pz) for px, py, pz in feather],
                      0.74 + row * 0.15 + 0.025 * sin(index * 2))

    mesh = bpy.data.meshes.new("Folded falcon wing")
    mesh.from_pydata(points, [], faces)
    mesh.materials.append(material)
    material.use_backface_culling = False
    for face in mesh.polygons:
        face.use_smooth = True
    colors = mesh.color_attributes.new(name="Feather shading", type="FLOAT_COLOR", domain="POINT")
    mesh.color_attributes.active_color = colors
    for sample, tone in zip(colors.data, tones):
        sample.color = (tone, tone, tone, 1)
    wing = bpy.data.objects.new(f"{name}_plumage", mesh)
    bpy.context.collection.objects.link(wing)
    wing.parent = parent
    wing.shape_key_add(name="Basis")
    flutter = wing.shape_key_add(name="Feather settle")
    for vertex in flutter.data:
        vertex.co.x += side * 0.003 * max(0, (0.15 - vertex.co.z) / 0.15)


folder = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/pets"
for species, width, length in (("owl", 0.013, 0.043), ("parrot", 0.010, 0.067),
                               ("falcon", 0.011, 0.057)):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / f"{species}.glb"))
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        for face in obj.data.polygons:
            face.use_smooth = True
        if not obj.name.startswith(f"{species}_wing_"):
            continue
        if species == "falcon":
            falcon_wing(obj)
            continue
        corners = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
        low = [min(point[i] for point in corners) for i in range(3)]
        high = [max(point[i] for point in corners) for i in range(3)]
        side = 1 if obj.matrix_world.translation.x > 0 else -1
        front = high[0] if side > 0 else low[0]
        points, faces, tones = [], [], []
        inverse = obj.matrix_world.inverted()
        for row in range(3):
            for index in range(5):
                t = index / 4
                x = front - side * (0.006 + 0.003 * abs(t - 0.5))
                y = low[1] + (high[1] - low[1]) * (0.22 + 0.49 * t)
                z = high[2] - (0.024 + row * 0.021 + 0.018 * t)
                size = length * (0.68 + 0.25 * row) * (1 - 0.20 * t)
                start = len(points)
                if species == "falcon":
                    outline = (
                        (0, 0), (-0.70, 0.22), (-1, 0.48), (-0.76, 0.74),
                        (-0.34, 0.93), (0, 1), (0.34, 0.93), (0.76, 0.74),
                        (1, 0.48), (0.70, 0.22),
                    )
                    for lateral, along in outline:
                        points.append(inverse @ Vector((
                            x + side * (0.003 - 0.003 * along),
                            y + lateral * width - size * 0.40 * along,
                            z - size * along,
                        )))
                    points.append(inverse @ Vector((x + side * 0.008, y - size * 0.19, z - size * 0.48)))
                    for edge in range(len(outline)):
                        triangle = (start + edge, start + (edge + 1) % len(outline), start + len(outline))
                        faces.append(triangle if side > 0 else triangle[::-1])
                    faces.append(tuple(range(start, start + len(outline)))[::(-1 if side > 0 else 1)])
                    base = 0.81 + row * 0.04
                    tones.extend([base] * len(outline) + [base + 0.035])
                    continue
                points.extend(inverse @ Vector(p) for p in (
                    (x, y, z), (x + side * 0.004, y - width, z - size * 0.45),
                    (x - side * 0.003, y - size * 0.58, z - size),
                    (x + side * 0.004, y + width, z - size * 0.42),
                    (x + side * 0.009, y, z - size * 0.44),
                ))
                faces.extend(tuple(start + v for v in face) for face in (
                    (0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4), (3, 2, 1, 0),
                ))
                tone = 0.71 + row * 0.073 + 0.038 * sin(index * 2.2)
                tones.extend((tone, tone, tone * 0.82, tone, tone * 1.07))
        material = obj.data.materials[0]
        shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
        shader.inputs["Roughness"].default_value = 0.88
        material.use_backface_culling = False
        mesh = bpy.data.meshes.new("Overlapping wing feathers")
        mesh.from_pydata(points, [], faces)
        mesh.update()
        mesh.materials.append(material)
        if species == "falcon":
            for face in mesh.polygons:
                face.use_smooth = True
        colors = mesh.color_attributes.new(name="Feather shading", type="FLOAT_COLOR", domain="POINT")
        mesh.color_attributes.active_color = colors
        for sample, tone in zip(colors.data, tones):
            sample.color = (tone, tone, tone, 1)
        plumage = bpy.data.objects.new(f"{obj.name}_plumage", mesh)
        bpy.context.collection.objects.link(plumage)
        plumage.parent = obj
        plumage.shape_key_add(name="Basis")
        flutter = plumage.shape_key_add(name="Feather settle")
        for index, vertex in enumerate(flutter.data):
            if (species == "falcon" and index % 11 in (4, 5, 6)) or (
                species != "falcon" and index % 5 == 2
            ):
                amplitude = 0.0025 if species == "falcon" else 0.005
                vertex.co += inverse.to_3x3() @ Vector((side * amplitude, 0, 0.002))

    bpy.ops.export_scene.gltf(
        filepath=str(folder / f"{species}_tailored.glb"), export_format="GLB",
        export_vertex_color="ACTIVE",
    )
