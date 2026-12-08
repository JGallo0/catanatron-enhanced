"""Export the oval face pilot while preserving its modular attachment points."""
from pathlib import Path
from math import exp, sin

import bpy
import bmesh


heads = Path(__file__).resolve().parents[1] / "public/assets/models/avatars/heads"
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(heads / "oval.glb"))
head = bpy.data.objects["cranium"]
mesh = bmesh.new()
mesh.from_mesh(head.data)
bmesh.ops.remove_doubles(mesh, verts=list(mesh.verts), dist=0.00003)
bmesh.ops.recalc_face_normals(mesh, faces=list(mesh.faces))
mesh.to_mesh(head.data)
mesh.free()
bpy.context.view_layer.objects.active = head
subdivision = head.modifiers.new("Rounded facial planes", "SUBSURF")
subdivision.levels = 2
bpy.ops.object.modifier_apply(modifier=subdivision.name)

for vertex in head.data.vertices:
    x, y, z = vertex.co
    front = max(0, min(1, (-y - 0.035) / 0.052))
    cheek = exp(-((abs(x) - 0.059) / 0.020) ** 2 - ((z - 0.107) / 0.020) ** 2)
    temple = exp(-((abs(x) - 0.074) / 0.018) ** 2 - ((z - 0.144) / 0.017) ** 2)
    chin = exp(-(x / 0.031) ** 2 - ((z - 0.035) / 0.017) ** 2)
    bridge = exp(-(x / 0.016) ** 2 - ((z - 0.121) / 0.026) ** 2)
    tip = exp(-(x / 0.017) ** 2 - ((z - 0.099) / 0.012) ** 2)
    wings = exp(-((abs(x) - 0.013) / 0.009) ** 2 - ((z - 0.096) / 0.008) ** 2)
    sockets = exp(-((abs(x) - 0.036) / 0.018) ** 2 - ((z - 0.137) / 0.012) ** 2)
    vertex.co.y -= front * (
        0.013 * cheek + 0.007 * chin - 0.006 * temple +
        0.017 * bridge + 0.021 * tip + 0.009 * wings - 0.007 * sockets
    )
for face in head.data.polygons:
    face.use_smooth = True
for edge in head.data.edges:
    edge.use_edge_sharp = False

bpy.ops.export_scene.gltf(filepath=str(heads / "oval_naturalist.glb"), export_format="GLB")

for style, lower, upper, chin, brow in (
    ("oval", 0.90, 0.99, 0.0, 0.0),
    ("square", 1.38, 1.01, 0.010, 0.004),
    ("heart", 0.81, 1.07, 0.0, 0.0),
    ("chiseled", 1.27, 1.06, 0.013, 0.007),
):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(heads / f"{style}.glb"))
    for vertex in bpy.data.objects["cranium"].data.vertices:
        x, y, z = vertex.co
        jaw = exp(-((z - 0.052) / 0.044) ** 2)
        temple = exp(-((z - 0.174) / 0.035) ** 2)
        # Concentrate the change at the sides, away from the modular features.
        lateral = min(1, abs(x) / 0.062) ** 2
        vertex.co.x = x * (1 + lateral * ((lower - 1) * jaw + (upper - 1) * temple))
        front = max(0, min(1, (-y - 0.044) / 0.046))
        chin_plane = exp(-(x / 0.046) ** 4 - ((z - 0.031) / 0.014) ** 2)
        brow_ridge = exp(-((abs(x) - 0.035) / 0.029) ** 2 - ((z - 0.158) / 0.012) ** 2)
        vertex.co.y -= front * (chin * chin_plane + brow * brow_ridge)
    bpy.ops.export_scene.gltf(filepath=str(heads / f"{style}_naturalist.glb"), export_format="GLB")

hair_dir = heads.parent / "hair"
for style, panel, hem in (("long", "long_back_flow", -0.12), ("wavy", "wave_back", -0.025),
                          ("curly", "curl_low_0", 0.018)):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(hair_dir / f"{style}.glb"))
    back = bpy.data.objects[panel]
    parent = back.parent
    material = back.data.materials[0]
    bpy.data.objects.remove(back, do_unlink=True)
    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and obj.name.startswith(("long_side_", "wave_", "temple_lock_", "curl_low_", "curl_top_")):
            bpy.data.objects.remove(obj, do_unlink=True)
    for index in range(29):
        u = (index - 14) / 14
        x = u * 0.108
        y = 0.145 - 0.156 * abs(u) ** 3
        phase = index * 1.7
        curve = bpy.data.curves.new(f"Nape lock {index}", "CURVE")
        curve.dimensions = "3D"
        curve.resolution_u = 12
        curve.bevel_depth = 0.013
        curve.bevel_resolution = 4
        spline = curve.splines.new("BEZIER")
        spline.bezier_points.add(4)
        for control, (point, radius) in zip(spline.bezier_points, (
            ((x * 0.78, y - 0.028, 0.161), 0.64),
            ((x * 0.90, y, 0.111), 1.02),
            ((x + 0.006 * sin(phase), y + 0.009, 0.054), 1.0),
            ((x * 1.06 + 0.007 * sin(phase + 1), y + 0.004, (hem + 0.054) / 2), 0.83),
            ((x * 1.06 + 0.012 * sin(phase + 2), y - 0.008, hem + 0.017 * sin(phase)), 0.12),
        )):
            control.co = (point[0] - x * 0.78, point[1] - y + 0.028, point[2] - 0.161)
            control.radius = radius
            control.handle_left_type = control.handle_right_type = "AUTO"
        lock = bpy.data.objects.new(f"hair_sway_{index}", curve)
        bpy.context.collection.objects.link(lock)
        lock.parent = parent
        lock.location = (x * 0.78, y - 0.028, 0.161)
        curve.materials.append(material)
        curve.bevel_depth = 0.0038
        guide = [(point.co.copy(), point.radius) for point in spline.bezier_points]
        # Fine strands share the lock's pivot, so they sway together.
        for strand in range(11):
            lane = (strand - 5) / 5
            filament = curve.splines.new("BEZIER")
            steps = 13 if style == "curly" else 5
            filament.bezier_points.add(steps - 1)
            for step, control in enumerate(filament.bezier_points):
                t = step / (steps - 1)
                segment = min(int(t * 4), 3)
                point = guide[segment][0].lerp(guide[segment + 1][0], t * 4 - segment)
                radius = guide[segment][1] * (1 - t) + guide[segment + 1][1] * t
                flow = sin(step * 0.75 + phase + lane)
                curl = 0.010 * sin(t * 17 + phase + lane * 0.5) if style == "curly" else 0
                control.co = (
                    point.x + lane * 0.006 + flow * 0.002 + curl,
                    point.y + (0.004 + 0.002 * flow) * radius,
                    point.z + (0.004 + 0.008 * sin(strand + phase)) * t,
                )
                control.radius = radius * (0.29 + 0.07 * sin(strand + phase))
                control.handle_left_type = control.handle_right_type = "AUTO"
    bpy.ops.export_scene.gltf(filepath=str(hair_dir / f"{style}_naturalist.glb"), export_format="GLB")
