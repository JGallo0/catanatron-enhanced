"""Export the Imperial Griffin preview with sculpted, articulated wings."""
from pathlib import Path
from mathutils import Vector

import bpy
import bmesh


mounts = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/mounts"
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(mounts / "imperial_griffin.glb"))
coat = bpy.data.objects["mount_body"].data.materials[0]
feather = coat.copy()
feather.name = "mat_mount_feather"
for material in (coat, feather):
    shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Metallic"].default_value = 0
    shader.inputs["Roughness"].default_value = 0.88


def build_plumage(pivot, side):
    points, faces, tones = [], [], []
    for row, count in enumerate((13, 12, 10)):
        for index in range(count):
            t = index / (count - 1)
            root = Vector((side * (0.12 + 0.53 * t), 0, 0.12 + 0.45 * t))
            tip = root + Vector((side * (0.08 + 0.19 * t), 0, -0.33 + 0.078 * row))
            root.z += row * 0.024
            tip.z += row * 0.052
            axis = tip - root
            cross = Vector((-axis.z, 0, axis.x)).normalized() * (0.058 - row * 0.005)
            feather_start = len(points)
            for face_side in (-1, 1):
                offset = Vector((0, -0.014 + face_side * (0.063 + row * 0.007), 0))
                ridge = root + axis * 0.56 + offset + Vector((0, face_side * 0.005, 0))
                start = len(points)
                points.extend((root + offset, root + axis * 0.48 + cross + offset,
                               tip + offset, root + axis * 0.48 - cross + offset, ridge))
                for n in range(4):
                    face = (start + n, start + (n + 1) % 4, start + 4)
                    faces.append(face if face_side == side else face[::-1])
                base = 0.72 + row * 0.08 + (index % 3) * 0.015
                tones.extend((base, base, base * 0.88, base, base * 1.04))
            for edge in range(4):
                a = feather_start + edge
                b = feather_start + (edge + 1) % 4
                wall = (a, b, b + 5, a + 5)
                faces.append(wall if side == 1 else wall[::-1])
    mesh = bpy.data.meshes.new("Layered flight feathers")
    thickness = 0.44
    mesh.from_pydata([(x, y * thickness, z) for x, y, z in points], [], faces)
    mesh.update()
    mesh.materials.append(feather)
    colors = mesh.color_attributes.new(name="Feather tones", type="FLOAT_COLOR", domain="POINT")
    mesh.color_attributes.active_color = colors
    for sample, tone in zip(colors.data, tones):
        sample.color = (tone, tone * 0.92, tone * 0.80, 1)
    plumage = bpy.data.objects.new(f"{pivot.name}_plumage", mesh)
    bpy.context.collection.objects.link(plumage)
    plumage.parent = pivot


feather.use_backface_culling = False
for side, name in ((1, "mount_wing_l"), (-1, "mount_wing_r")):
    pivot = bpy.data.objects[name]
    build_plumage(pivot, side)
    coverts = bpy.data.objects[f"wing_coverts_{side}"]
    coverts.data.materials.clear()
    coverts.data.materials.append(coat)
    primary = bpy.data.objects[f"wing_primary_{side}"]
    primary.scale.x *= 0.88
    primary.scale.z *= 0.88
    # Blender Y is the thin axis of the imported wing meshes.
    for layer in (primary, coverts):
        layer.scale.y *= 0.44
        layer.location.y *= 0.44

for obj in bpy.data.objects:
    if obj.type == "MESH" and obj.name.startswith(("griffin_", "lion_tail_", "mount_body")):
        for face in obj.data.polygons:
            face.use_smooth = True

body = bpy.data.objects["mount_body"]
bpy.ops.object.select_all(action="DESELECT")
for obj in bpy.data.objects:
    if obj.type == "MESH" and (obj == body or obj.name.startswith((
        "mount_pectoral_", "mount_haunch_", "mount_hip_dome_",
        "mount_upper_leg_", "mount_joint_", "mount_cannon_",
    ))):
        matrix = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = matrix
        obj.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
body.data.remesh_voxel_size = 0.009
bpy.ops.object.voxel_remesh()
body.data.materials.clear()
body.data.materials.append(coat)
smooth = body.modifiers.new("Blend shoulders and haunches", "SMOOTH")
smooth.factor = 0.85
smooth.iterations = 75
bpy.ops.object.modifier_apply(modifier=smooth.name)
reduce = body.modifiers.new("Simplify body surface", "DECIMATE")
reduce.ratio = min(1, 20000 / max(1, len(body.data.polygons) * 2))
bpy.ops.object.modifier_apply(modifier=reduce.name)
for face in body.data.polygons:
    face.use_smooth = True
for edge in body.data.edges:
    edge.use_edge_sharp = False

beak = coat.copy()
beak.name = "griffin_fixed_horn_beak"
shader = next(node for node in beak.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
shader.inputs["Base Color"].default_value = (0.31, 0.17, 0.062, 1)
shader.inputs["Roughness"].default_value = 0.72
ruff = coat.copy()
ruff.name = "mat_mount_ruff"
ruff_shader = next(node for node in ruff.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
ruff_shader.inputs["Roughness"].default_value = 0.95
for obj in list(bpy.data.objects):
    if obj.type == "MESH" and obj.name.startswith(("griffin_hackles", "griffin_crest_", "griffin_ear_tuft_")):
        obj.data.materials.clear()
        obj.data.materials.append(ruff)
        if obj.name.startswith(("griffin_crest_", "griffin_ear_tuft_")):
            inverse = obj.matrix_world.inverted()
            coords = [obj.matrix_world @ vertex.co for vertex in obj.data.vertices]
            bottom = min(point.z for point in coords)
            for vertex, point in zip(obj.data.vertices, coords):
                rise = point.z - bottom
                point.y += rise * 0.60
                point.z += rise * 0.25
                vertex.co = inverse @ point
    if obj.type != "MESH" or not obj.name.startswith((
        "griffin_eagle_head", "griffin_brow_hood_", "griffin_beak",
        "griffin_lower_beak", "griffin_cere", "griffin_ear_tuft_",
    )):
        continue
    if obj.name in {"griffin_beak", "griffin_lower_beak", "griffin_cere"}:
        obj.data.materials.clear()
        obj.data.materials.append(beak)
        if obj.name == "griffin_beak":
            obj.scale.x *= 1.06
            inverse = obj.matrix_world.inverted()
            coords = [obj.matrix_world @ vertex.co for vertex in obj.data.vertices]
            back = max(point.y for point in coords)
            front = min(point.y for point in coords)
            for vertex, point in zip(obj.data.vertices, coords):
                fraction = (back - point.y) / max(0.001, back - front)
                point.y += 0.028 * fraction
                point.z -= 0.019 * fraction ** 2
                vertex.co = inverse @ point
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    bmesh.ops.remove_doubles(mesh, verts=list(mesh.verts), dist=0.00005)
    mesh.to_mesh(obj.data)
    mesh.free()
    bpy.context.view_layer.objects.active = obj
    subdiv = obj.modifiers.new("Round facial contours", "SUBSURF")
    subdiv.levels = 1
    bpy.ops.object.modifier_apply(modifier=subdiv.name)
    for face in obj.data.polygons:
        face.use_smooth = True

bpy.ops.export_scene.gltf(
    filepath=str(mounts / "imperial_griffin_naturalist.glb"),
    export_format="GLB",
    export_vertex_color="ACTIVE",
)
