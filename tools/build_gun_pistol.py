"""Build pistol_raw.glb (M9A3 TACTICAL SIDEARM) from the CC0 Poly Haven service pistol scan.

Run: blender -b --python tools/build_gun_pistol.py
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
from mathutils import Matrix, Vector

from gun_common import (MODELS, MeshAssembly, create_gun_materials, export_raw_glb,
                        reset_scene, save_anchors, to_bl)

SRC = os.path.join(MODELS, 'service_pistol', 'service_pistol_1k.gltf')
KEEP = {'service_pistol_pistol_a', 'service_pistol_slide_a',
        'service_pistol_hammer_a', 'service_pistol_trigger_a'}
LENGTH, SLIDE_TOP, SLIDE_REAR, SIGHT_Y = 0.232, 0.050, 0.070, 0.052
TINT = (0.38, 0.40, 0.44, 1.0)


def bounds(pts):
    return (Vector([min(p[i] for p in pts) for i in range(3)]),
            Vector([max(p[i] for p in pts) for i in range(3)]))


def bl_pts(objs):
    return [v.co.copy() for o in objs for v in o.data.vertices]


def th_pts(objs):
    """Vertices in Three.js coordinates (x right, y up, -z forward)."""
    return [Vector((v.co.x, v.co.z, -v.co.y)) for o in objs for v in o.data.vertices]


def xform(objs, M):
    for o in objs:
        o.data.transform(M)
        o.data.update()


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


def mean(vals, default):
    return sum(vals) / len(vals) if vals else default


def regrade(mat):
    """Dark matte anodized Spec-Ops gunmetal: tint the scanned albedo, flatten metal/rough."""
    if not mat or not mat.use_nodes:
        return
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is None:
        return
    base = bsdf.inputs['Base Color']
    if base.is_linked:
        src = base.links[0].from_socket
        nt.links.remove(base.links[0])
        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type, mix.blend_type = 'RGBA', 'MULTIPLY'
        mix.inputs[0].default_value = 1.0
        mix.inputs[7].default_value = TINT
        nt.links.new(src, mix.inputs[6])
        nt.links.new(mix.outputs[2], base)
    else:
        base.default_value = [c * t for c, t in zip(base.default_value, TINT)]
    for sock, val in (('Metallic', 0.82), ('Roughness', 0.40)):
        for link in list(bsdf.inputs[sock].links):
            nt.links.remove(link)
        bsdf.inputs[sock].default_value = val


def join(name, base, extras, scene):
    for o in scene.objects:
        o.select_set(False)
    for o in [base] + extras:
        if o.data.uv_layers:
            o.data.uv_layers[0].name = 'UVMap'
        o.select_set(True)
    bpy.context.view_layer.objects.active = base
    if extras:
        bpy.ops.object.join()
    base.name = base.data.name = name
    return base


scene = reset_scene()
M = create_gun_materials()

# ---- 1. Import scan, keep the four pistol meshes, bake world transforms ----------------
bpy.ops.import_scene.gltf(filepath=SRC)
bpy.context.view_layer.update()
parts = {}
for o in bpy.data.objects:
    if o.type == 'MESH':
        key = next((n.split('.')[0] for n in (o.name, o.data.name) if n.split('.')[0] in KEEP), None)
        if key and key not in parts:
            parts[key] = o
missing = KEEP - set(parts)
if missing:
    raise RuntimeError(f'missing {sorted(missing)}; scene has {[o.name for o in bpy.data.objects]}')
kept = list(parts.values())
for o in kept:
    mw = o.matrix_world.copy()
    if o.data.users > 1:
        o.data = o.data.copy()
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
    o.data.transform(mw)
    if mw.determinant() < 0:
        o.data.flip_normals()
for o in [o for o in bpy.data.objects if o not in kept]:
    bpy.data.objects.remove(o, do_unlink=True)

# ---- 2. Orient barrel to Blender +Y (grip rear), scale, place ---------------------------
pts = bl_pts(kept)
lo, hi = bounds(pts)
ctr = (lo + hi) * 0.5
low = [p for p in pts if p.z < lo.z + 0.30 * (hi.z - lo.z)]
grip = Vector((mean([p.x for p in low], ctr.x), mean([p.y for p in low], ctr.y)))
axis = 0 if (hi.x - lo.x) >= (hi.y - lo.y) else 1
fwd = [0.0, 0.0]
fwd[axis] = -1.0 if grip[axis] > ctr[axis] else 1.0          # barrel points away from grip
xform(kept, Matrix.Rotation(math.pi / 2 - math.atan2(fwd[1], fwd[0]), 4, 'Z'))
lo, hi = bounds(bl_pts(kept))
xform(kept, Matrix.Scale(LENGTH / (hi.y - lo.y), 4))
lo, hi = bounds(bl_pts(kept))
slo, shi = bounds(bl_pts([parts['service_pistol_slide_a']]))
xform(kept, Matrix.Translation((-(lo.x + hi.x) * 0.5, -SLIDE_REAR - slo.y, SLIDE_TOP - shi.z)))

for mat in {m for o in kept for m in o.data.materials if m}:
    regrade(mat)

frame, slide = parts['service_pistol_pistol_a'], parts['service_pistol_slide_a']
hammer, trigger = parts['service_pistol_hammer_a'], parts['service_pistol_trigger_a']

# ---- 3. Measure positioned geometry (Three.js coords) ----------------------------------
fp, sp, ap = th_pts([frame]), th_pts([slide]), th_pts(kept)
zs = min(p.z for p in sp)                                    # slide front
zm = min(p.z for p in ap)                                    # scan muzzle
flo, fhi = bounds([p for p in ap if p.z < zm + 0.002])
bore_y = clamp((flo.y + fhi.y) * 0.5, SLIDE_TOP - 0.015, SLIDE_TOP - 0.007)
slide_bot = min(p.y for p in sp)
zf = clamp(min((p.z for p in fp if p.y < slide_bot - 0.003), default=zs + 0.04), zs + 0.012, zs + 0.060)
dust_y = max(min((p.y for p in fp if zf + 0.003 < p.z < zf + 0.022), default=slide_bot - 0.010), slide_bot - 0.016)
gb = min(p.y for p in fp)                                    # grip bottom
butt = [p.z for p in fp if p.y < gb + 0.012]
gz = (min(butt) + max(butt)) * 0.5
palm = [p.z for p in fp if gb + 0.025 < p.y < gb + 0.055] or butt
grip_z = (min(palm) + max(palm)) * 0.5
tlo, thi = bounds(th_pts([trigger]))
tops = [p.z for p in sp if p.y > SLIDE_TOP - 0.0015]
zmid = (zs + SLIDE_REAR) * 0.5
z_rs = clamp(mean([z for z in tops if z > zmid], SLIDE_REAR - 0.012), SLIDE_REAR - 0.020, SLIDE_REAR - 0.006)
z_fs = clamp(mean([z for z in tops if z < zmid], zs + 0.010), zs + 0.005, zs + 0.020)

# ---- 4. Frame kit: Picatinny rail + X300 weapon light + threaded barrel ----------------
k = MeshAssembly('FrameKit')
rail_y = dust_y - 0.0022
k.picatinny(M['anodized'], 0, rail_y, zf + 0.001, zf + 0.033, nx=0, ny=-1, pitch=0.009)
rail_bot = rail_y - 0.0065
ly = rail_bot - 0.0105
k.box(M['anodized'], 0.025, 0.023, 0.034, 0, ly, zf + 0.014)                 # light housing
for sx in (-1, 1):
    k.box(M['parkerized'], 0.003, 0.008, 0.026, sx * 0.0125, rail_bot + 0.002, zf + 0.016)  # rail clamp
    k.box(M['polymer'], 0.008, 0.010, 0.004, sx * 0.0075, ly - 0.002, zf + 0.0325)          # paddle switch
k.cyl_z(M['anodized'], 0.0122, 0.026, 0, ly - 0.0005, zf - 0.014)            # head
k.cyl_z(M['anodized'], 0.0122, 0.006, 0, ly - 0.0005, zf - 0.030, r_front=0.0142)
k.cyl_z(M['parkerized'], 0.0142, 0.005, 0, ly - 0.0005, zf - 0.0355)         # round bezel
k.cyl_z(M['glass_dark'], 0.0118, 0.001, 0, ly - 0.0005, zf - 0.0382)         # lens
muzzle_z = zm - 0.014
k.cyl_z(M['steel'], 0.0068, 0.0175, 0, bore_y, zm - 0.00475)                 # threaded extension
k.cyl_z(M['anodized'], 0.0082, 0.010, 0, bore_y, zm - 0.009)                 # thread protector
for i in range(12):                                                          # knurling
    a = i * math.tau / 12
    k.box(M['anodized'], 0.0012, 0.0016, 0.0075, 0.0082 * math.cos(a), bore_y + 0.0082 * math.sin(a), zm - 0.009, rz=a)
k.cyl_z(M['dark_cavity'], 0.0046, 0.002, 0, bore_y, muzzle_z + 0.0008, seg=16)  # bore
kit = k.finalize(scene, bevel_width=0.0009)

# ---- 5. Slide: sleek low-profile 3-dot tritium sights (pips face Three.js +Z) ----------
s = MeshAssembly('Sights')
s.box(M['anodized'], 0.0185, 0.0028, 0.007, 0, SIGHT_Y - 0.0030, z_rs)       # rear dovetail base
s.box(M['anodized'], 0.0030, 0.0052, 0.0065, 0, SIGHT_Y - 0.0008, z_fs)      # front blade
s.cyl_z(M['tritium'], 0.0009, 0.0007, 0, SIGHT_Y + 0.0002, z_fs + 0.0034, seg=12)
for sx in (-1, 1):
    s.box(M['anodized'], 0.0058, 0.0052, 0.007, sx * 0.0062, SIGHT_Y - 0.0008, z_rs)  # notch ears
    s.cyl_z(M['tritium'], 0.0009, 0.0007, sx * 0.0062, SIGHT_Y + 0.0002, z_rs + 0.0036, seg=12)
sights = s.finalize(scene, bevel_width=0.0004)

# ---- 6. Mag: raked body seated in the grip + wider polymer baseplate -------------------
rake = math.radians(15.0)
m = MeshAssembly('Mag')
m.box(M['anodized'], 0.020, 0.088, 0.030, 0, gb + 0.003 + 0.044 * math.cos(rake), gz - 0.044 * math.sin(rake), rx=-rake)
m.box(M['polymer'], 0.029, 0.007, 0.044, 0, gb - 0.0005, gz, rx=-rake)
m.finalize(scene, bevel_width=0.0012)

join('Frame', frame, [hammer, trigger, kit], scene)
join('Slide', slide, [sights], scene)

# ---- 7. Anchors (Three.js coords) + export --------------------------------------------
r4 = lambda *v: [round(float(c), 4) for c in v]
anchors = {
    'rightGrip': r4(0.0, gb + 0.040, grip_z),
    'leftSupport': r4(-0.012, gb + 0.034, grip_z - 0.022),
    'trigger': r4(0.0, (tlo.y + thi.y) * 0.5, (tlo.z + thi.z) * 0.5),
    'muzzle': r4(0.0, bore_y, muzzle_z),
    'port': r4(0.008, SLIDE_TOP - 0.004, SLIDE_REAR - 0.40 * (SLIDE_REAR - zs)),
    'sightY': SIGHT_Y,
}
print('[pistol] roots:', [o.name for o in scene.objects], '| muzzle bl:', tuple(to_bl(*anchors['muzzle'])))
print('[pistol] anchors:', anchors)
save_anchors('pistol', anchors)
export_raw_glb('pistol')
