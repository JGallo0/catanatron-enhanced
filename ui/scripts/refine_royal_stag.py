"""Build the Royal Stag development preview without replacing the starter model."""
from pathlib import Path

import bpy
from mathutils import Vector, noise


mounts = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/mounts"
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(mounts / "royal_stag.glb"))
body = bpy.data.objects["mount_body"]
coat = body.data.materials[0]
antler = coat.copy()
antler.name = "stag_antler_bone"
shader = next(node for node in antler.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
shader.inputs["Base Color"].default_value = (0.69, 0.53, 0.35, 1)
shader.inputs["Roughness"].default_value = 0.92
shader.inputs["Metallic"].default_value = 0
shader = next(node for node in coat.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
shader.inputs["Roughness"].default_value = 0.96
shader.inputs["Metallic"].default_value = 0

body_parts = ("mount_pectoral_", "mount_haunch_", "mount_hip_dome_", "mount_upper_leg_",
              "mount_joint_", "mount_cannon_", "mount_fetlock_")
bpy.ops.object.select_all(action="DESELECT")
for obj in list(bpy.data.objects):
    if obj.type != "MESH":
        continue
    if obj.name.startswith("antler_"):
        obj.data.materials.clear()
        obj.data.materials.append(antler)
    if obj == body or (obj.name.startswith(body_parts) and "tuft" not in obj.name):
        matrix = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = matrix
        obj.select_set(True)
    if obj.name.startswith(("antler_", "stag_")) or coat in list(obj.data.materials):
        for face in obj.data.polygons:
            face.use_smooth = True

bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
body.data.remesh_voxel_size = 0.007
bpy.ops.object.voxel_remesh()
body.data.materials.clear()
body.data.materials.append(coat)
smooth = body.modifiers.new("Blend torso and leg roots", "SMOOTH")
smooth.factor = 0.83
smooth.iterations = 45
bpy.ops.object.modifier_apply(modifier=smooth.name)
reduce = body.modifiers.new("Reduce preview mesh", "DECIMATE")
reduce.ratio = min(1.0, 18000 / max(1, len(body.data.polygons) * 2))
bpy.ops.object.modifier_apply(modifier=reduce.name)
for face in body.data.polygons:
    face.use_smooth = True

for obj in bpy.data.objects:
    if obj.type != "MESH" or not any(mat in (coat, antler) for mat in obj.data.materials):
        continue
    colors = obj.data.color_attributes.new(name="Natural tones", type="FLOAT_COLOR", domain="POINT")
    obj.data.color_attributes.active_color = colors
    for vertex in obj.data.vertices:
        x, y, z = obj.matrix_world @ vertex.co
        grain = noise.noise(Vector((x * 27, y * 18, z * 39)))
        if antler in list(obj.data.materials):
            tone = max(0.33, min(1, 0.49 + (z - 1.45) * 0.9 + grain * 0.18))
            color = (tone, tone * 0.95, tone * 0.88)
        else:
            dorsal = max(0, min(1, (z - 0.84) / 0.35)) * max(0, 1 - abs(x) / 0.25)
            tone = max(0.32, min(1, 0.89 - dorsal * 0.36 + grain * 0.15))
            color = (tone, tone * 0.92, tone * 0.81)
        colors.data[vertex.index].color = (*color, 1)

bpy.ops.export_scene.gltf(
    filepath=str(mounts / "royal_stag_naturalist.glb"),
    export_format="GLB",
    export_vertex_color="ACTIVE",
)
