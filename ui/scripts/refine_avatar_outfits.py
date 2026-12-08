"""Generate tailored variants for the remaining articulated outfits."""
from pathlib import Path
from math import cos, sin

import bpy


models = Path(__file__).resolve().parents[1] / "public/assets/models/avatars"
outfits = {
    "settler": ("settler_cowl", "cross_strap"),
    "armor": ("pauldron_", "chest_emblem"),
    "merchant": ("stole_", "merchant_medallion"),
    "imperial_lord": ("high_collar", "imperial_pauldron_", "imperial_sash", "imperial_crest"),
}
legs = {
    "traveler": ("boot_upper_", "boot_sole_"),
    "cuffed_boots": ("boot_cuff_", "boot_buckle_", "boot_sole_"),
    "greaves": ("shin_greave_", "boot_sole_"),
    "royal_greaves": ("shin_greave_", "boot_sole_"),
}

for category, style, details in (
    (category, style, details)
    for category, styles in (("outfits", outfits), ("legs", legs))
    for style, details in styles.items()
):
    folder = models / category
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / f"{style}.glb"))
    for material in bpy.data.materials:
        if not material.use_nodes:
            continue
        shader = next((node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"), None)
        if shader is None:
            continue
        if material.name.startswith(("mat_primary", "mat_secondary")):
            shader.inputs["Roughness"].default_value = 0.88
        elif material.name.startswith("mat_metal"):
            shader.inputs["Roughness"].default_value = 0.44

    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            continue
        if obj.name.startswith(details):
            bevel = obj.modifiers.new("Rounded detail edges", "BEVEL")
            bevel.width = 0.0025
            bevel.segments = 3
            bevel.angle_limit = 0.58
        fabric = [material is not None and material.name.startswith(("mat_primary", "mat_secondary"))
                  for material in obj.data.materials]
        if not any(fabric):
            continue
        tones = obj.data.color_attributes.new(name="Woven shading", type="FLOAT_COLOR", domain="POINT")
        obj.data.color_attributes.active_color = tones
        for vertex in obj.data.vertices:
            x, y, z = obj.matrix_world @ vertex.co
            fold = sin(x * 52 + 0.8 * cos(z * 17)) * sin(z * 23 - y * 12)
            weave = sin(x * 171 + z * 97) * sin(y * 147 - z * 132)
            if obj.name.startswith("boot_"):
                crease = sin(z * 82 + x * 6) * cos(y * 24)
                tone = 0.90 + 0.065 * crease + 0.010 * weave
            else:
                tone = 0.92 + 0.06 * fold + 0.014 * weave
            tones.data[vertex.index].color = (tone, tone, tone, 1)

    bpy.ops.export_scene.gltf(
        filepath=str(folder / f"{style}_tailored.glb"),
        export_format="GLB",
        export_vertex_color="ACTIVE",
        export_draco_mesh_compression_enable=True,
    )
