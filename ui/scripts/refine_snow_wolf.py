"""Export the development-only Snow Wolf preview from the starter model."""
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector, noise


mounts = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/mounts"
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(mounts / "snow_wolf.glb"))

body = bpy.data.objects["wolf_body"]
coat = body.data.materials[0]
coat_shader = next(node for node in coat.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
coat_shader.inputs["Roughness"].default_value = 0.99
coat_shader.inputs["Metallic"].default_value = 0
fur = coat.copy()
fur.name = "mat_mount_guard_hair"
shader = next(node for node in fur.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
shader.inputs["Base Color"].default_value = (0.29, 0.32, 0.35, 1)
shader.inputs["Roughness"].default_value = 0.94

body_parts = ("wolf_shoulder_mantle", "mount_hip_dome_", "mount_upper_leg_",
              "mount_joint_", "mount_cannon_", "mount_fetlock_")
bpy.ops.object.select_all(action="DESELECT")
for obj in list(bpy.data.objects):
    if obj.type != "MESH":
        continue
    if obj.name.startswith(("wolf_ruff_spike_", "wolf_cheek_ruff_")):
        # Flatten the pointed tufts into layered locks.
        obj.scale.x *= 1.22
        obj.scale.y *= 0.78
        obj.data.materials.clear()
        obj.data.materials.append(fur)
    if obj == body or obj.name.startswith(body_parts):
        matrix = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = matrix
        obj.select_set(True)
    for face in obj.data.polygons:
        face.use_smooth = True

bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
body.data.remesh_voxel_size = 0.008
bpy.ops.object.voxel_remesh()
body.data.materials.clear()
body.data.materials.append(coat)
smooth = body.modifiers.new("Blend shoulder and leg contours", "SMOOTH")
smooth.factor = 0.85
smooth.iterations = 38
bpy.ops.object.modifier_apply(modifier=smooth.name)
decimate = body.modifiers.new("Reduce preview mesh", "DECIMATE")
decimate.ratio = min(1.0, 18000 / max(1, len(body.data.polygons) * 2))
bpy.ops.object.modifier_apply(modifier=decimate.name)
for face in body.data.polygons:
    face.use_smooth = True

for name in ("wolf_neck", "wolf_tail", "wolf_jaw_lower"):
    obj = bpy.data.objects[name]
    bpy.context.view_layer.objects.active = obj
    modifier = obj.modifiers.new("Round the silhouette", "SUBSURF")
    modifier.levels = 1
    bpy.ops.object.modifier_apply(modifier=modifier.name)

for obj in bpy.data.objects:
    if obj.type != "MESH" or coat not in list(obj.data.materials):
        continue
    colors = obj.data.color_attributes.new(name="Fur tones", type="FLOAT_COLOR", domain="POINT")
    obj.data.color_attributes.active_color = colors
    for vertex in obj.data.vertices:
        x, y, z = obj.matrix_world @ vertex.co
        grain = noise.noise(Vector((x * 68, y * 19, z * 51)))
        patches = noise.noise(Vector((x * 9, y * 6, z * 10)))
        dorsal = max(0, min(1, (z - 0.75) / 0.33)) * max(0, 1 - abs(x) / 0.26)
        tone = max(0.12, min(1, 0.94 - dorsal * 0.72 + 0.24 * patches + 0.15 * grain))
        colors.data[vertex.index].color = (tone * 0.91, tone * 0.95, tone, 1)

# Small sculpted locks break the silhouette around the shoulders and flanks.
rng = Random(42)
points, faces, lock_tones = [], [], []
for vertex in body.data.vertices:
    point = body.matrix_world @ vertex.co
    normal = (body.matrix_world.to_3x3() @ vertex.normal).normalized()
    if point.z < 0.61 or normal.z < -0.45 or rng.random() > 0.15:
        continue
    growth = Vector((0, 0.85, -0.46))
    tangent = growth - normal * growth.dot(normal)
    if tangent.length < 0.05:
        continue
    tangent.normalize()
    width = normal.cross(tangent).normalized() * rng.uniform(0.004, 0.009)
    length = rng.uniform(0.021, 0.045)
    start = len(points)
    root = point - normal * 0.003
    points.extend((root - width, root + width,
                   root + tangent * length * 0.40 + normal * 0.009,
                   root + tangent * length + normal * 0.006))
    base = body.data.color_attributes["Fur tones"].data[vertex.index].color
    lock_tones.extend(
        tuple(min(1, channel * gain) for channel in base[:3]) + (1,)
        for gain in (0.92, 0.92, 1.03, 1.09)
    )
    faces.extend(((start, start + 1, start + 2),
                  (start + 1, start + 3, start + 2),
                  (start + 3, start, start + 2),
                  (start, start + 3, start + 1)))
locks = bpy.data.meshes.new("Sculpted fur locks")
locks.from_pydata(points, [], faces)
locks.update()
locks.validate()
colors = locks.color_attributes.new(name="Fur tones", type="FLOAT_COLOR", domain="POINT")
locks.color_attributes.active_color = colors
for index, tone in enumerate(lock_tones):
    colors.data[index].color = tone
for face in locks.polygons:
    face.use_smooth = True
fur.use_backface_culling = False
locks.materials.append(fur)
fur_object = bpy.data.objects.new("wolf_guard_hair", locks)
bpy.context.collection.objects.link(fur_object)

for name, growth in (
    ("wolf_neck", Vector((0, 0.65, -0.75))),
    ("wolf_head_sculpt", Vector((0, 0.8, -0.6))),
    ("wolf_tail", Vector((0, 0.80, -0.60))),
):
    surface = bpy.data.objects[name]
    matrix = surface.matrix_world
    inverse = matrix.inverted()
    normal_matrix = matrix.to_3x3().inverted().transposed()
    scalp_limit = matrix.translation.z + 0.025
    vertices, polygons = [], []
    for vertex in surface.data.vertices:
        point = matrix @ vertex.co
        normal = (normal_matrix @ vertex.normal).normalized()
        if name == "wolf_head_sculpt" and (point.z < scalp_limit or point.y < matrix.translation.y):
            continue
        if rng.random() > 0.48:
            continue
        tangent = growth - normal * growth.dot(normal)
        if tangent.length < 0.05:
            continue
        tangent.normalize()
        width = normal.cross(tangent) * rng.uniform(0.003, 0.006)
        length = rng.uniform(0.014, 0.033)
        root = point - normal * 0.001
        first = len(vertices)
        vertices.extend(inverse @ corner for corner in (
            root - width, root + width,
            root + tangent * length * 0.45 + normal * 0.006,
            root + tangent * length + normal * 0.003,
        ))
        polygons.extend(tuple(first + i for i in face) for face in (
            (0, 1, 2), (1, 3, 2), (3, 0, 2), (0, 3, 1),
        ))
    detail = bpy.data.meshes.new(f"{name} fur")
    detail.from_pydata(vertices, [], polygons)
    detail.update()
    detail.materials.append(fur)
    shades = detail.color_attributes.new(name="Fur tones", type="FLOAT_COLOR", domain="POINT")
    detail.color_attributes.active_color = shades
    for index, shade in enumerate(shades.data):
        tone = (0.43, 0.43, 0.51, 0.55)[index % 4]
        shade.color = (tone * 0.91, tone * 0.95, tone, 1)
    for face in detail.polygons:
        face.use_smooth = True
    tufts = bpy.data.objects.new(f"{name}_guard_hair", detail)
    bpy.context.collection.objects.link(tufts)
    tufts.parent = surface

bpy.ops.export_scene.gltf(
    filepath=str(mounts / "snow_wolf_naturalist.glb"),
    export_format="GLB",
    export_vertex_color="ACTIVE",
)
