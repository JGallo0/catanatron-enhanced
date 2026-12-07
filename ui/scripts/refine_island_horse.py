"""Generate the opt-in Island Horse preview using Blender's glTF exporter."""
from pathlib import Path
import math

import bpy
import bmesh
from mathutils import Vector


root = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/mounts"
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(root / "island_horse.glb"))


def material(name, color, roughness, metallic=0):
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    tree = result.node_tree
    tree.nodes.clear()
    shader = tree.nodes.new("ShaderNodeBsdfPrincipled")
    output = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(shader.outputs["BSDF"], output.inputs["Surface"])
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    return result


leather = material("worn_saddle_leather", (0.13, 0.053, 0.023), 0.88)
iron = material("dark_brushed_iron", (0.16, 0.15, 0.13), 0.59, 0.66)
thread = material("saddle_thread", (0.39, 0.24, 0.12), 0.92)
mane = material("dark_mane", (0.09, 0.037, 0.019), 0.85)
muzzle = material("muzzle_velvet", (0.105, 0.065, 0.049), 0.92)
ear_lining = material("ear_lining", (0.23, 0.115, 0.091), 0.94)


def strand(name, parent, points, radius, finish):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 6
    curve.bevel_depth = radius
    curve.bevel_resolution = 2
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for point, (position, taper) in zip(spline.bezier_points, points):
        point.co = position
        point.radius = taper
        point.handle_left_type = point.handle_right_type = "AUTO"
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    curve.materials.append(finish)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")


for obj in list(bpy.data.objects):
    if obj.type != "MESH":
        continue
    name = obj.name
    if name.startswith("horse_ear_inner_"):
        bpy.data.objects.remove(obj, do_unlink=True)
        continue
    if name.startswith("horse_ear_"):
        # glTF's local +Y becomes Blender's local +Z.
        base = min(vertex.co.z for vertex in obj.data.vertices)
        for vertex in obj.data.vertices:
            vertex.co.z = base + (vertex.co.z - base) * 1.28
            vertex.co.x *= 1.22
            vertex.co.y *= 1.22
    if name.startswith(("horse_bit_ring", "stirrup_iron")) or name == "horse_bridle":
        obj.data.materials.clear()
        obj.data.materials.append(iron)
    elif name.startswith(("mount_saddle", "mount_rein", "stirrup_strap", "horse_bridle", "horse_cheek_strap")) and "pad" not in name:
        obj.data.materials.clear()
        obj.data.materials.append(leather)
    elif name.startswith(("horse_mane", "horse_tail", "horse_forelock")):
        obj.data.materials.clear()
        obj.data.materials.append(mane)
    elif name == "horse_muzzle_pad":
        obj.data.materials.clear()
        obj.data.materials.append(muzzle)

    if name in {"horse_head", "horse_muzzle_pad", "mount_neck", "horse_mane_crest", "horse_tail"} or name.startswith(("horse_cheek_", "horse_ear_")) and "strap" not in name:
        mesh = bmesh.new()
        mesh.from_mesh(obj.data)
        bmesh.ops.remove_doubles(mesh, verts=list(mesh.verts), dist=0.00005)
        mesh.to_mesh(obj.data)
        mesh.free()
        for face in obj.data.polygons:
            face.use_smooth = True
        subdivision = obj.modifiers.new("Rounded contours", "SUBSURF")
        subdivision.levels = 1
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=subdivision.name)
        if name.startswith("horse_ear_"):
            inverse = obj.matrix_world.inverted()
            heights = [(obj.matrix_world @ vertex.co).z for vertex in obj.data.vertices]
            bottom, top = min(heights), max(heights)
            center_x = sum((obj.matrix_world @ v.co).x for v in obj.data.vertices) / len(obj.data.vertices)
            rise = 0.018
            for vertex, height in zip(obj.data.vertices, heights):
                fraction = (height - bottom) / max(top - bottom, 0.001)
                position = obj.matrix_world @ vertex.co
                position.x = center_x + (position.x - center_x) * (1 + 0.85 * math.sin(math.pi * fraction))
                position.z += rise * fraction
                vertex.co = inverse @ position
            obj.data.update()
            obj.data.materials.append(ear_lining)
            lining_index = len(obj.data.materials) - 1
            normal_matrix = obj.matrix_world.to_3x3().inverted().transposed()
            for face in obj.data.polygons:
                height = (obj.matrix_world @ face.center).z
                fraction = (height - bottom) / (top + rise - bottom)
                facing_muzzle = (normal_matrix @ face.normal).normalized().y < -0.55
                if facing_muzzle and 0.19 < fraction < 0.87:
                    face.material_index = lining_index

# Preserve the imported transforms and use mesh-local bounding boxes for stitches.
saddle = bpy.data.objects["mount_saddle"]
world = [saddle.matrix_world @ Vector(corner) for corner in saddle.bound_box]
minimum = [min(point[i] for point in world) for i in range(3)]
maximum = [max(point[i] for point in world) for i in range(3)]
center = [(lo + hi) / 2 for lo, hi in zip(minimum, maximum)]
for side in (-1, 1):
    for index in range(14):
        t = (index + 1) / 15
        y = minimum[1] + (maximum[1] - minimum[1]) * t
        x = center[0] + side * (maximum[0] - center[0]) * 0.86 * math.sin(math.pi * t) ** 0.34
        z = center[2] + (maximum[2] - center[2]) * 0.58
        strand("saddle_stitch", None, [((x, y, z), 1), ((x, y + 0.007, z), 1)], 0.0016, thread)

neck = bpy.data.objects["mount_neck_pivot"]
for index in range(6):
    tuft = bpy.data.objects.get(f"horse_mane_{index}")
    if tuft:
        bpy.data.objects.remove(tuft, do_unlink=True)

crest = [(0.105, 0.02), (0.091, 0.10), (0.069, 0.18),
         (0.034, 0.26), (-0.013, 0.34), (-0.070, 0.41), (-0.125, 0.47)]
for index in range(24):
    t = index / 23
    position = t * (len(crest) - 1)
    segment = min(int(position), len(crest) - 2)
    blend = position - segment
    start, end = crest[segment], crest[segment + 1]
    y, z = (a + (b - a) * blend for a, b in zip(start, end))
    length = 0.19 + 0.23 * t + 0.036 * math.sin(index * 1.9)
    strand("mane_lock", neck, [
        ((-0.017, y + 0.014, z + 0.025), 0.68),
        ((0.040, y + 0.009, z + 0.026), 0.91),
        ((0.102, y - 0.006, z - 0.023), 1.0),
        ((0.176, y + 0.008, z - length * 0.38), 0.93),
        ((0.185 + 0.016 * math.sin(index * 1.7), y + 0.016, z - length * 0.69), 0.53),
        ((0.158 + 0.020 * math.sin(index), y + 0.052 + 0.019 * math.cos(index * 1.3), z - length), 0.025),
    ], 0.018, mane)

tail = bpy.data.objects["mount_tail_pivot"]
for index in range(13):
    offset = (index - 6) * 0.008
    strand("tail_lock", tail, [
        ((offset * 0.5, 0.055, -0.055), 0.9),
        ((offset, 0.164, -0.32), 1.0),
        ((offset * 0.83, 0.18, -0.57), 0.56),
        ((offset * 0.55, 0.15, -0.74 + abs(offset) * 1.1), 0.04),
    ], 0.013, mane)

skull = bpy.data.objects["horse_head_sculpt"]
for side in (-1, 1):
    strand("muzzle_lip", skull, [
        ((side * 0.051, -0.025, 0.227), 0.16),
        ((side * 0.047, -0.028, 0.268), 0.65),
        ((side * 0.025, -0.029, 0.294), 0.2),
    ], 0.004, muzzle)

body = bpy.data.objects["mount_body"]
skin_prefixes = (
    "mount_pectoral_", "mount_haunch_", "mount_hip_dome_", "mount_upper_leg_",
    "mount_joint_", "mount_cannon_", "mount_fetlock_", "horse_cheek_",
)
skin = [
    obj for obj in bpy.data.objects
    if obj.type == "MESH"
    and (obj.name in {"mount_body", "mount_neck", "horse_head"} or obj.name.startswith(skin_prefixes))
    and "strap" not in obj.name and "tuft" not in obj.name
]
bpy.ops.object.select_all(action="DESELECT")
for obj in skin:
    matrix = obj.matrix_world.copy()
    obj.parent = None
    obj.matrix_world = matrix
    obj.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

coat = body.data.materials[0]
body.data.remesh_voxel_size = 0.010
bpy.ops.object.voxel_remesh()
body.data.materials.clear()
body.data.materials.append(coat)
smooth = body.modifiers.new("Blend anatomical transitions", "SMOOTH")
smooth.factor = 0.85
smooth.iterations = 35
bpy.ops.object.modifier_apply(modifier=smooth.name)
shoulders = body.vertex_groups.new(name="Shoulder and haunch transitions")
for vertex in body.data.vertices:
    x, y, z = vertex.co
    vertical = math.exp(-((z - 0.78) / 0.19) ** 4)
    longitudinal = math.exp(-(min(abs(y + 0.31), abs(y - 0.34)) / 0.23) ** 4)
    weight = vertical * longitudinal * min(1, abs(x) / 0.08)
    if weight > 0:
        shoulders.add([vertex.index], weight, "REPLACE")
blend = body.modifiers.new("Soften leg roots", "SMOOTH")
blend.vertex_group = shoulders.name
blend.factor = 1.0
blend.iterations = 110
bpy.ops.object.modifier_apply(modifier=blend.name)
reduce = body.modifiers.new("Reduce preview mesh", "DECIMATE")
reduce.ratio = min(1.0, 22000 / max(1, len(body.data.polygons) * 2))
bpy.ops.object.modifier_apply(modifier=reduce.name)
if body.data.has_custom_normals:
    bpy.ops.mesh.customdata_custom_splitnormals_clear()
surface = bmesh.new()
surface.from_mesh(body.data)
bmesh.ops.recalc_face_normals(surface, faces=list(surface.faces))
surface.to_mesh(body.data)
surface.free()
for face in body.data.polygons:
    face.use_smooth = True
for edge in body.data.edges:
    edge.use_edge_sharp = False

# The head and neck now share the body mesh. Keep their accessories aligned.
neck.name = "naturalist_neck_anchor"
bpy.ops.export_scene.gltf(filepath=str(root / "island_horse_naturalist.glb"), export_format="GLB")
