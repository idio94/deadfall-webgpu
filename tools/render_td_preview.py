"""Headless Cycles preview of the Tower Defense GLB lineup (Blender 4.0.2).

Usage: blender -b --python tools/render_td_preview.py
Output: tools/preview_defenses.png (1280x720) + bounding-box report on stdout.
"""
import math
import os

import bpy
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL_DIR = os.path.join(ROOT, "public", "models", "defenses")
OUTPUT = os.path.join(ROOT, "tools", "preview_defenses.png")

LINEUP = [  # (file, x) left -> right
    ("defense_barricade.glb", -4.4),
    ("turret_sentry.glb", -2.0),
    ("hero_power_core.glb", 0.2),
    ("turret_flamer.glb", 2.5),
    ("turret_tesla.glb", 4.3),
]
CAM_POS = Vector((0.2, -9.2, 3.0))
CAM_TARGET = Vector((0.2, 0.0, 1.35))
KEY_NAMES = ("CoreRotor", "CoreBeacon", "Head", "Base")
CYAN, ORANGE = (0.25, 0.9, 1.0), (1.0, 0.45, 0.12)


def look_at(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def add_light(name, kind, loc, color, energy, size=None, target=None):
    data = bpy.data.lights.new(name, kind)
    data.color, data.energy = color, energy
    if kind == "AREA":
        data.size = size
    else:
        data.shadow_soft_size = 0.08
    obj = bpy.data.objects.new(name, data)
    obj.location = loc
    bpy.context.scene.collection.objects.link(obj)
    if target is not None:
        look_at(obj, target)
    return obj


def import_model(filename, x):
    """Import a GLB, parent its roots under a pivot empty, place it facing the camera."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(MODEL_DIR, filename))
    new = [o for o in bpy.data.objects if o not in before]
    pivot = bpy.data.objects.new("TD_" + os.path.splitext(filename)[0], None)
    bpy.context.scene.collection.objects.link(pivot)
    for obj in new:
        if obj.parent is None:
            obj.parent = pivot
    # glTF +Z front imports as Blender -Y; yaw part-way so the front turns toward the camera.
    pivot.location = (x, 0.0, 0.0)
    pivot.rotation_euler = (0.0, 0.0, 0.6 * math.atan2(CAM_POS.x - x, -CAM_POS.y))
    return pivot, new


def world_bounds(objects):
    pts = [o.matrix_world @ Vector(c) for o in objects if o.type == "MESH" for c in o.bound_box]
    if not pts:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    return (Vector(min(p[i] for p in pts) for i in range(3)),
            Vector(max(p[i] for p in pts) for i in range(3)))


def build_ground():
    bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, 0))
    mat = bpy.data.materials.new("WetAsphalt")
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.06, 0.065, 0.075, 1)
    bsdf.inputs["Roughness"].default_value = 0.22
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 3.5
    noise.inputs["Detail"].default_value = 8.0
    rough = nodes.new("ShaderNodeMapRange")  # puddles vs damp patches around 0.22
    rough.inputs["To Min"].default_value = 0.12
    rough.inputs["To Max"].default_value = 0.32
    grain = nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 90.0
    grain.inputs["Detail"].default_value = 4.0
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.12
    bump.inputs["Distance"].default_value = 0.02
    links.new(noise.outputs["Fac"], rough.inputs["Value"])
    links.new(rough.outputs["Result"], bsdf.inputs["Roughness"])
    links.new(grain.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    bpy.context.object.data.materials.append(mat)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)  # clean, empty scene
    scene = bpy.context.scene

    world = bpy.data.worlds.new("Dusk")
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.08, 0.11, 0.17, 1)
    bg.inputs["Strength"].default_value = 0.9
    scene.world = world

    build_ground()

    bounds = {}
    for filename, x in LINEUP:
        pivot, objs = import_model(filename, x)
        bpy.context.view_layer.update()
        lo, hi = world_bounds(objs)
        bounds[filename] = (lo, hi)
        names = sorted(o.name for o in objs)
        found = [k for k in KEY_NAMES if any(n == k or n.startswith(k + ".") for n in names)]
        print(f"[TD] {filename} @ x={x:+.1f} yaw={math.degrees(pivot.rotation_euler.z):+.1f}deg")
        print(f"[TD]   min=({lo.x:.3f}, {lo.y:.3f}, {lo.z:.3f}) max=({hi.x:.3f}, {hi.y:.3f}, {hi.z:.3f})"
              f" height={hi.z - lo.z:.3f} size=({hi.x - lo.x:.3f}, {hi.y - lo.y:.3f})")
        print(f"[TD]   objects ({len(names)}): {', '.join(names)}")
        print(f"[TD]   key nodes present: {found or 'none'}")

    # Camera
    cam = bpy.data.objects.new("PreviewCam", bpy.data.cameras.new("PreviewCam"))
    cam.data.lens = 26
    cam.location = CAM_POS
    scene.collection.objects.link(cam)
    look_at(cam, CAM_TARGET)
    scene.camera = cam

    # Warm amber key (front-left), cool slate-blue rim (back-right)
    add_light("KeyAmber", "AREA", (-6.5, -6.0, 6.0), (1.0, 0.62, 0.30), 1800, 5.0, CAM_TARGET)
    add_light("RimSlate", "AREA", (7.0, 5.5, 5.0), (0.35, 0.50, 0.85), 1500, 4.0, CAM_TARGET)

    # Small emissive-style accents hugging the models (positions derived from their bounds)
    def accent(name, filename, color, energy, height_frac):
        lo, hi = bounds[filename]
        loc = ((lo.x + hi.x) / 2, lo.y - 0.25, lo.z + (hi.z - lo.z) * height_frac)
        add_light(name, "POINT", loc, color, energy)

    accent("CoreGlow", "hero_power_core.glb", CYAN, 60, 0.55)
    accent("CoreGroundGlow", "hero_power_core.glb", CYAN, 25, 0.08)
    accent("TeslaGlow", "turret_tesla.glb", CYAN, 35, 0.9)
    accent("FlamerGlow", "turret_flamer.glb", ORANGE, 35, 0.7)

    # Render settings (Blender 4.0.2, Cycles CPU)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = False
    scene.cycles.use_preview_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    scene.render.resolution_percentage = 100
    try:
        scene.view_settings.view_transform = "AgX"
    except TypeError:
        scene.view_settings.view_transform = "Filmic"
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = OUTPUT

    bpy.ops.render.render(write_still=True)
    print(f"[TD] Rendered preview -> {OUTPUT}")


if __name__ == "__main__":
    main()
