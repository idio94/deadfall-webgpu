#!/usr/bin/env python3
"""DEADFALL — rig real Soldier.glb hands onto the FPS viewmodel guns.

Run headless (Blender 4.0.x):
    blender -b -P tools/rig_fps_hands.py

Per weapon: import gun + Soldier, re-grade the glove/sleeve material, pose the
fingers, bake each forearm+hand to a static mesh, rigidly snap the palm onto the
anchor from tools/fps_anchors.json, export public/models/fps_<weapon>.glb and
render tools/pov_<weapon>.png from the exact Three.js hipfire camera.

All pose rotations are expressed as world-space rest-pose rotations built from
the measured hand frame (f = wrist->knuckles, s = pinky->index, n = back of
hand) and converted to each bone's local basis, so they do not depend on bone
roll. A finger curl of +a here equals rotation_euler.z = +a on this rig.
"""
import json
import math
import os

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS = os.path.join(ROOT, 'tools')
MODELS = os.path.join(ROOT, 'public', 'models')
HDR = os.path.join(ROOT, 'public', 'textures', 'industrial_sunset_02_puresky_2k.hdr')

WEAPONS = ('pistol', 'rifle', 'shotgun', 'mp7', 'lmg', 'dmr')
HIPFIRE = {  # Three.js camera-space weapon offsets + subtle inward stance yaw (rad)
    'pistol': ((0.102, -0.098, -0.405), 0.11),
    'rifle': ((0.115, -0.155, -0.285), 0.05),
    'shotgun': ((0.112, -0.146, -0.295), 0.05),
    'mp7': ((0.108, -0.132, -0.335), 0.07),
    'lmg': ((0.128, -0.168, -0.305), 0.04),
    'dmr': ((0.118, -0.158, -0.290), 0.05),
}
HAND_SCALE = {
    'pistol': 0.85,
    'rifle': 0.92,
    'shotgun': 0.90,
    'mp7': 0.88,
    'lmg': 0.93,
    'dmr': 0.91,
}
ROUGHNESS, METALLIC = 0.86, 0.04
MIN_WEIGHT = 0.12
FOREARM_KEEP = 0.44      # metres kept back from the wrist (extends past elbow off-screen)
MAX_WRIST = 1.05         # rad, allows natural tactical wrist drop on pistol & forend


def to_bl(tx, ty, tz):
    """Three.js (x right, y up, -z forward) -> Blender (x right, y forward, z up)."""
    return Vector((tx, -tz, ty))


# --------------------------------------------------------------------------
# Grip definitions (all directions in Blender gun space: +Y barrel, +Z up).
#   curls   : per-finger (joint1, joint2, joint3) flexion in rad
#   thumb   : (oppose toward palm, adduct toward fingers, flex joint2, flex joint3)
#   fingers : target wrist->knuckle direction
#   back    : target back-of-hand direction (orthogonalised against `fingers`)
#   forearm : desired wrist->elbow direction (toward the shoulder)
#   palm    : (fraction wrist->knuckles, depth below bone line, shift toward index)
#             locating the grip-pocket centre that lands on the anchor
# --------------------------------------------------------------------------
def _right(fingers, forearm=(0.48, -0.62, -0.62), palm=(0.66, 0.026, -0.010)):
    return dict(
        anchor='rightGrip',
        curls=dict(Index=(0.35, 0.45, 0.30), Middle=(1.05, 1.22, 0.95),
                   Ring=(1.10, 1.22, 0.95), Pinky=(1.15, 1.22, 0.90)),
        thumb=(0.62, 0.45, 0.35, 0.30),
        fingers=fingers, back=(1.0, 0.0, 0.0),          # palm faces -X
        forearm=forearm,
        palm=palm,
    )


def _left(curl, thumb, fingers, back, palm, forearm=(-0.52, -0.58, -0.63)):
    return dict(
        anchor='leftSupport',
        curls={k: curl for k in ('Index', 'Middle', 'Ring', 'Pinky')},
        thumb=thumb, fingers=fingers, back=back,
        forearm=forearm, palm=palm,
    )


GRIPS = {
    'pistol': {
        'Right': dict(
            anchor='rightGrip',
            curls=dict(Index=(0.35, 0.45, 0.30), Middle=(1.08, 1.25, 0.98),
                       Ring=(1.12, 1.25, 0.98), Pinky=(1.15, 1.25, 0.92)),
            thumb=(0.32, 0.62, 0.18, 0.14),
            fingers=(0.0, 0.96, -0.28), back=(1.0, 0.0, 0.0),
            forearm=(0.64, -0.48, -0.60), palm=(0.64, 0.024, -0.008),
        ),
        # true thumbs-forward support: left palm seats into right grip panel, thumb points straight forward along left rail
        'Left': _left((1.05, 1.22, 0.85), (0.14, 0.55, 0.06, 0.04),
                      (0.24, 0.86, -0.44), (-1.0, 0.0, -0.14), (0.62, 0.030, -0.006),
                      forearm=(-0.64, -0.48, -0.60)),
    },
    'rifle': {
        'Right': _right((0.0, 0.95, -0.32), forearm=(0.45, -0.64, -0.62)),
        # forend cradle / tactical clamp under angled foregrip
        'Left': _left((0.95, 1.15, 0.88), (0.50, 0.25, 0.25, 0.20),
                      (0.80, 0.55, 0.10), (-0.38, 0.0, -0.92), (0.60, 0.034, 0.0),
                      forearm=(-0.52, -0.58, -0.62)),
    },
    'shotgun': {
        'Right': _right((0.0, 0.92, -0.38), forearm=(0.46, -0.64, -0.61)),
        # tight wrap snugly around ribbed pump BELOW the barrel/heatshield line (zero poking fingertips!)
        'Left': _left((1.28, 1.45, 1.22), (0.72, 0.35, 0.50, 0.40),
                      (0.94, 0.30, -0.02), (-0.18, 0.0, -0.98), (0.62, 0.045, 0.008),
                      forearm=(-0.52, -0.56, -0.64)),
    },
    'mp7': {
        'Right': dict(
            anchor='rightGrip',
            curls=dict(Index=(0.35, 0.45, 0.30), Middle=(1.08, 1.25, 0.98),
                       Ring=(1.12, 1.25, 0.98), Pinky=(1.15, 1.25, 0.92)),
            thumb=(0.82, 0.58, 0.52, 0.48),
            fingers=(0.0, 0.97, -0.24), back=(1.0, 0.0, 0.0),
            forearm=(0.48, -0.60, -0.64), palm=(0.66, 0.024, -0.008),
        ),
        # vertical foregrip wrap on the MP7 front grip
        'Left': _left((1.15, 1.32, 1.05), (0.55, 0.40, 0.35, 0.25),
                      (0.22, 0.92, -0.22), (-0.95, 0.0, -0.28), (0.64, 0.028, -0.004),
                      forearm=(-0.54, -0.54, -0.64)),
    },
    'lmg': {
        'Right': _right((0.0, 0.94, -0.34), forearm=(0.45, -0.64, -0.62)),
        # wide cradle underneath the heavy ribbed M249 polymer handguard
        'Left': _left((1.05, 1.25, 0.95), (0.52, 0.28, 0.30, 0.25),
                      (0.85, 0.45, 0.05), (-0.28, 0.0, -0.96), (0.60, 0.040, 0.004),
                      forearm=(-0.54, -0.56, -0.62)),
    },
    'dmr': {
        'Right': _right((0.0, 0.95, -0.32), forearm=(0.45, -0.64, -0.62)),
        # smooth precision support cradle under the long M-LOK handguard
        'Left': _left((0.98, 1.18, 0.92), (0.50, 0.26, 0.28, 0.22),
                      (0.82, 0.50, 0.08), (-0.34, 0.0, -0.94), (0.60, 0.036, 0.0),
                      forearm=(-0.52, -0.58, -0.62)),
    },
}


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------
def short(name):
    """'mixamorig:LeftHand' / 'mixamorigLeftHand' / 'LeftHand' -> 'LeftHand'."""
    name = name.split(':')[-1]
    return name[9:] if name.startswith('mixamorig') else name


def import_glb(path):
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def hand_frame(H, I, P, side):
    """Orthonormal hand frame. side = +1 right, -1 left (mirrored handedness)."""
    K = (I + P) * 0.5
    f = (K - H).normalized()
    s = I - P
    s = (s - s.dot(f) * f).normalized()
    n = side * f.cross(s)
    return f, s, n, K


def target_frame(fingers, back, side):
    f = Vector(fingers).normalized()
    n = Vector(back)
    n = (n - n.dot(f) * f).normalized()
    s = side * n.cross(f)
    return f, s, n


def basis(f, s, n):
    return Matrix((f, s, n)).transposed()   # columns = f, s, n


def _bake_dark_tactical_tex(src_img, out_path, size=512):
    """Convert Vanguard tan diffuse into a sleek matte dark Spec-Ops charcoal-olive fabric/glove map."""
    import numpy as np
    from PIL import Image

    w, h = src_img.size
    px = np.array(src_img.pixels[:], dtype=np.float32).reshape((h, w, 4))
    rgb = px[::-1, :, :3]
    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    # Flatten out bright tan armor & dark paint blotches while preserving fine glove seam variation
    lum = np.clip((lum - 0.5) * 0.18 + 0.55, 0.38, 0.72)
    # Matte dark Spec-Ops charcoal-olive (sRGB ~0.12..0.24 -> photorealistic dark tactical cloth/gloves)
    out = np.empty((h, w, 3), dtype=np.float32)
    out[:, :, 0] = lum * 0.28
    out[:, :, 1] = lum * 0.31
    out[:, :, 2] = lum * 0.29
    im = Image.fromarray((np.clip(out, 0.0, 1.0) * 255.0).astype(np.uint8), mode='RGB')
    im = im.resize((size, size), Image.LANCZOS)
    im.save(out_path, quality=88)
    img = bpy.data.images.load(out_path, check_existing=False)
    img.colorspace_settings.name = 'sRGB'
    return img


def _downscale_normal_tex(src_img, out_path, size=512):
    """Downscale embedded normal map cleanly to keep FPS GLB file sizes lean."""
    import numpy as np
    from PIL import Image

    w, h = src_img.size
    if w <= size and h <= size:
        return src_img
    px = np.array(src_img.pixels[:], dtype=np.float32).reshape((h, w, 4))
    rgb = px[::-1, :, :3]
    im = Image.fromarray((np.clip(rgb, 0.0, 1.0) * 255.0).astype(np.uint8), mode='RGB')
    im = im.resize((size, size), Image.LANCZOS)
    im.save(out_path, quality=90)
    img = bpy.data.images.load(out_path, check_existing=False)
    img.colorspace_settings.name = 'Non-Color'
    return img


def regrade(mat):
    """Matte dark charcoal-olive Spec-Ops gloves & combat sleeves (eliminates tan Vanguard armor)."""
    nt = mat.node_tree
    bsdf = next(nd for nd in nt.nodes if nd.type == 'BSDF_PRINCIPLED')

    # Find diffuse sRGB TEX_IMAGE anywhere in the node tree (Soldier.glb routes it via Mix/VertexColor)
    diff_node = None
    for nd in nt.nodes:
        if nd.type == 'TEX_IMAGE' and nd.image is not None:
            cs = nd.image.colorspace_settings.name
            if cs == 'sRGB' or 'diffuse' in nd.image.name.lower():
                diff_node = nd
            elif cs == 'Non-Color':
                norm_path = os.path.join(TOOLS, '_fps_tactical_normal.jpg')
                nd.image = _downscale_normal_tex(nd.image, norm_path, size=512)

    bc = bsdf.inputs['Base Color']
    for link in list(bc.links):
        nt.links.remove(link)

    if diff_node is not None:
        albedo_path = os.path.join(TOOLS, '_fps_tactical_albedo.jpg')
        diff_node.image = _bake_dark_tactical_tex(diff_node.image, albedo_path, size=512)
        nt.links.new(diff_node.outputs['Color'], bc)
    else:
        bc.default_value = (0.045, 0.050, 0.047, 1.0)

    for sock, val in (('Roughness', ROUGHNESS), ('Metallic', METALLIC)):
        inp = bsdf.inputs[sock]
        for link in list(inp.links):
            nt.links.remove(link)
        inp.default_value = val


def _bake_ripstop_maps(albedo_path, normal_path, size=512):
    """Generate real PIL ripstop tactical BDU weave albedo + tangent normal map for glTF export."""
    import numpy as np
    from PIL import Image

    rng = np.random.default_rng(42)
    y, x = np.mgrid[0:size, 0:size]
    # Fine woven threads + ripstop grid + subtle cloth creases
    weave = 0.5 + 0.16 * np.sin(x * (math.tau / 4.0)) * np.sin(y * (math.tau / 4.0))
    grid = ((x % 16 == 0) | (y % 16 == 0)).astype(np.float32) * 0.14
    folds = 0.18 * np.sin(y * (math.tau / 64.0) + 0.8 * np.sin(x * (math.tau / 128.0)))
    grain = rng.normal(0.0, 0.04, (size, size)).astype(np.float32)
    h = np.clip(weave + grid + folds + grain, 0.0, 1.0)

    # Dark olive-charcoal Crye combat shirt weave (sRGB ~0.13..0.24)
    alb = np.empty((size, size, 3), dtype=np.float32)
    alb[:, :, 0] = 0.13 + h * 0.095
    alb[:, :, 1] = 0.15 + h * 0.105
    alb[:, :, 2] = 0.125 + h * 0.088
    Image.fromarray((np.clip(alb, 0, 1) * 255).astype(np.uint8), 'RGB').save(albedo_path, quality=90)

    # Tangent-space normal map from Sobel gradients of height field
    gx = np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)
    gy = np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)
    strength = 2.6
    nx = -gx * strength
    ny = gy * strength
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nrm = np.stack([(nx * inv) * 0.5 + 0.5, (ny * inv) * 0.5 + 0.5, (nz * inv) * 0.5 + 0.5], axis=-1)
    Image.fromarray((np.clip(nrm, 0, 1) * 255).astype(np.uint8), 'RGB').save(normal_path, quality=92)


def _make_sleeve_materials():
    """Create matte Crye tactical BDU sleeve (with real glTF ripstop diffuse+normal) & cuff materials."""
    if 'FPS_SleeveMat' in bpy.data.materials:
        return (bpy.data.materials['FPS_SleeveMat'],
                bpy.data.materials['FPS_CuffMat'],
                bpy.data.materials['FPS_WatchMat'])

    alb_path = os.path.join(TOOLS, '_fps_sleeve_albedo.jpg')
    nrm_path = os.path.join(TOOLS, '_fps_sleeve_normal.jpg')
    _bake_ripstop_maps(alb_path, nrm_path, size=512)

    def mk_fabric(name, tint, rough, met=0.0, scale=2.6, normal_strength=0.85):
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = next(nd for nd in nt.nodes if nd.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Roughness'].default_value = rough
        bsdf.inputs['Metallic'].default_value = met

        coord = nt.nodes.new('ShaderNodeTexCoord')
        mp = nt.nodes.new('ShaderNodeMapping')
        mp.inputs['Scale'].default_value = (scale, scale, scale)
        nt.links.new(coord.outputs['UV'], mp.inputs['Vector'])

        img_a = bpy.data.images.load(alb_path, check_existing=True)
        img_a.colorspace_settings.name = 'sRGB'
        tex_a = nt.nodes.new('ShaderNodeTexImage')
        tex_a.image = img_a
        nt.links.new(mp.outputs['Vector'], tex_a.inputs['Vector'])

        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        mix.blend_type = 'MULTIPLY'
        mix.inputs[0].default_value = 1.0
        nt.links.new(tex_a.outputs['Color'], mix.inputs[6])
        mix.inputs[7].default_value = (*tint, 1.0)
        nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])

        img_n = bpy.data.images.load(nrm_path, check_existing=True)
        img_n.colorspace_settings.name = 'Non-Color'
        tex_n = nt.nodes.new('ShaderNodeTexImage')
        tex_n.image = img_n
        nt.links.new(mp.outputs['Vector'], tex_n.inputs['Vector'])
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.inputs['Strength'].default_value = normal_strength
        nt.links.new(tex_n.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
        return mat

    # Dark olive-charcoal Crye combat BDU sleeve (with ripstop weave + crease normals exported in glTF!)
    sleeve_mat = mk_fabric('FPS_SleeveMat', (0.78, 0.84, 0.72), rough=0.92, met=0.0, scale=2.5, normal_strength=0.90)
    # Matte charcoal-black neoprene/Velcro glove cuff + wrist strap
    cuff_mat = mk_fabric('FPS_CuffMat', (0.42, 0.44, 0.46), rough=0.84, met=0.04, scale=3.6, normal_strength=0.65)
    # Dark anodized tactical field watch case
    watch_mat = bpy.data.materials.new('FPS_WatchMat')
    watch_mat.use_nodes = True
    wbsdf = next(nd for nd in watch_mat.node_tree.nodes if nd.type == 'BSDF_PRINCIPLED')
    wbsdf.inputs['Base Color'].default_value = (0.06, 0.065, 0.072, 1.0)
    wbsdf.inputs['Roughness'].default_value = 0.34
    wbsdf.inputs['Metallic'].default_value = 0.85
    return sleeve_mat, cuff_mat, watch_mat


def _add_sculpted_sleeve(bm, wrist, to_elbow, side_up, mi_cuff, mi_sleeve, mi_watch, add_watch=False):
    """Build a watertight, organically creased tactical glove gauntlet + rolled BDU combat sleeve."""
    uv_layer = bm.loops.layers.uv.verify()
    d_axis = to_elbow.normalized()
    u_axis = (side_up - side_up.dot(d_axis) * d_axis).normalized()
    v_axis = d_axis.cross(u_axis).normalized()
    new_faces = []

    # Profile stations: (dist_from_wrist_m, rx_width, ry_thick, mat_idx, fold_amp)
    stations = [
        (-0.014, 0.0255, 0.0195, mi_cuff,   0.0000),  # tucked cleanly inside Soldier's gloved palm heel
        ( 0.002, 0.0290, 0.0235, mi_cuff,   0.0004),  # wrist joint
        ( 0.016, 0.0315, 0.0260, mi_cuff,   0.0006),  # glove wrist neck
        ( 0.028, 0.0355, 0.0300, mi_cuff,   0.0009),  # Velcro closure strap ridge
        ( 0.042, 0.0335, 0.0285, mi_cuff,   0.0006),  # gauntlet cuff end
        ( 0.048, 0.0400, 0.0365, mi_sleeve, 0.0014),  # rolled BDU cuff lip 1
        ( 0.062, 0.0455, 0.0425, mi_sleeve, 0.0024),  # rolled BDU cuff fold bulge
        ( 0.078, 0.0430, 0.0405, mi_sleeve, 0.0020),  # cuff crease
        ( 0.098, 0.0475, 0.0450, mi_sleeve, 0.0028),  # mid-forearm fold 1
        ( 0.124, 0.0500, 0.0480, mi_sleeve, 0.0032),
        ( 0.155, 0.0520, 0.0500, mi_sleeve, 0.0034),  # natural cloth fold 2
        ( 0.190, 0.0540, 0.0520, mi_sleeve, 0.0030),
        ( 0.230, 0.0560, 0.0540, mi_sleeve, 0.0032),  # muscular forearm swell
        ( 0.280, 0.0580, 0.0560, mi_sleeve, 0.0028),
        ( 0.340, 0.0600, 0.0580, mi_sleeve, 0.0024),  # elbow transition
        ( 0.420, 0.0620, 0.0600, mi_sleeve, 0.0016),  # extends well off-screen
    ]

    segs = 28
    rings = []
    for si, (dist, rx, ry, _mi, amp) in enumerate(stations):
        ring = []
        center = wrist + d_axis * dist
        for j in range(segs):
            ang = (j / segs) * math.tau
            crease = amp * (0.6 * math.sin(ang * 2.0 + si * 1.15) + 0.4 * math.cos(ang * 3.0 - si * 0.85))
            r_u = rx + crease
            r_v = ry + crease
            co = center + u_axis * (math.cos(ang) * r_u) + v_axis * (math.sin(ang) * r_v)
            ring.append(bm.verts.new(co))
        rings.append((ring, dist, _mi))

    for i in range(len(rings) - 1):
        r0, d0, mi0 = rings[i]
        r1, d1, mi1 = rings[i + 1]
        face_mi = mi1 if i >= 4 else mi0
        for j in range(segs):
            jn = (j + 1) % segs
            f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            f.material_index = face_mi
            f.smooth = True
            new_faces.append(f)
            u0, u1 = j / segs, (j + 1) / segs
            v0, v1 = d0 * 3.0, d1 * 3.0
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_layer].uv = uv

    # Subtle low-profile tactical field watch on the left wrist
    if add_watch:
        wc = wrist + d_axis * 0.028 + u_axis * 0.032
        M = Matrix((v_axis, d_axis, u_axis)).transposed().to_4x4()
        M = Matrix.Translation(wc) @ M
        res = bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=20,
            radius1=0.0175, radius2=0.0155, depth=0.0085, matrix=M,
        )
        for f in set(f for v in res['verts'] for f in v.link_faces):
            f.material_index = mi_watch
            f.smooth = True
            new_faces.append(f)

    # Recalculate outward normals ONLY on our new sleeve/watch faces — NEVER touch Soldier's hand winding!
    bmesh.ops.recalc_face_normals(bm, faces=new_faces)


def _keep_largest_island(bm):
    """Keep only the largest connected vertex component (removes detached floating armor cuff shells)."""
    if not bm.verts:
        return
    visited = set()
    islands = []
    for v in bm.verts:
        if v in visited:
            continue
        comp = []
        stack = [v]
        visited.add(v)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                nb = e.other_vert(cur)
                if nb not in visited:
                    visited.add(nb)
                    stack.append(nb)
        islands.append(comp)
    if len(islands) > 1:
        islands.sort(key=len, reverse=True)
        drop = [v for comp in islands[1:] for v in comp]
        bmesh.ops.delete(bm, geom=drop, context='VERTS')


def bake_arm(scene, body, dg, name, keep_groups, wrist, to_elbow, side_up, rigid, add_watch=False):
    """Posed Soldier 5-finger gloved hand (preserving outward studio normals) + sculpted BDU sleeve."""
    me = bpy.data.meshes.new_from_object(body.evaluated_get(dg),
                                         preserve_all_data_layers=True, depsgraph=dg)
    me.name = name
    me.transform(body.matrix_world)                # posed world space

    sleeve_mat, cuff_mat, watch_mat = _make_sleeve_materials()
    mi_cuff = len(me.materials)
    me.materials.append(cuff_mat)
    mi_sleeve = len(me.materials)
    me.materials.append(sleeve_mat)
    mi_watch = len(me.materials)
    me.materials.append(watch_mat)

    bm = bmesh.new()
    bm.from_mesh(me)
    dl = bm.verts.layers.deform.verify()
    # Keep ONLY vertices weighted strongly to Hand+Fingers (>= 0.45) and forward of wrist (d <= 0.004),
    # completely stripping Soldier's detached flared forearm bracer collar!
    dead = [v for v in bm.verts
            if sum(w for g, w in v[dl].items() if g in keep_groups) < 0.45
            or (v.co - wrist).dot(to_elbow) > 0.004]
    bmesh.ops.delete(bm, geom=dead, context='VERTS')
    _keep_largest_island(bm)

    # Attach seamless sculpted tactical glove cuff + rolled Crye BDU combat sleeve
    _add_sculpted_sleeve(bm, wrist, to_elbow, side_up, mi_cuff, mi_sleeve, mi_watch, add_watch=add_watch)

    bm.to_mesh(me)
    bm.free()
    me.transform(rigid)
    for p in me.polygons:
        p.use_smooth = True
    me.update()
    obj = bpy.data.objects.new(name, me)
    scene.collection.objects.link(obj)
    return obj


# --------------------------------------------------------------------------
# Per-weapon build
# --------------------------------------------------------------------------
def build(weapon, anchors_all):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    vl = bpy.context.view_layer

    entry = anchors_all.get('weapons', anchors_all)[weapon]
    entry = entry.get('anchors', entry)
    in_blender_space = anchors_all.get('space', 'three') == 'blender'

    def anchor(key):
        v = entry[key]
        v = [v[k] for k in 'xyz'] if isinstance(v, dict) else list(v)[:3]
        return Vector(v) if in_blender_space else to_bl(*v)

    gun_objs = import_glb(os.path.join(MODELS, 'fps_guns_raw', f'{weapon}_raw.glb'))
    actions_before = set(bpy.data.actions)
    sol_objs = import_glb(os.path.join(MODELS, 'Soldier.glb'))
    for act in [a for a in bpy.data.actions if a not in actions_before]:
        bpy.data.actions.remove(act)               # Idle/Walk/Run must not leak into the pose or export

    arm = next(o for o in sol_objs if o.type == 'ARMATURE')
    body = next((o for o in sol_objs if o.type == 'MESH' and o.name.startswith('vanguard_Mesh')), None)
    if body is None:
        raise RuntimeError("'vanguard_Mesh' not found in Soldier.glb")
    regrade(bpy.data.materials.get('VanguardBodyMat') or body.data.materials[0])

    # Guaranteed rest T-pose
    for o in sol_objs:
        o.animation_data_clear()
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    vl.update()

    W = arm.matrix_world.copy()
    Wq = W.decompose()[1]
    bones = {short(b.name): b.name for b in arm.data.bones}
    rest = lambda n: W @ arm.data.bones[bones[n]].head_local

    # ---- build pose (world-space rest rotations per bone) ----
    rots, solved = {}, {}

    def add(bone, axis, angle):
        if bone in bones and abs(angle) > 1e-6 and axis.length > 1e-8:
            rots[bone] = Quaternion(axis.normalized(), angle) @ rots.get(bone, Quaternion())

    for side_name, side in (('Right', 1.0), ('Left', -1.0)):
        g = GRIPS[weapon][side_name]
        H = rest(f'{side_name}Hand')
        f0, s0, n0, _ = hand_frame(H, rest(f'{side_name}HandIndex1'), rest(f'{side_name}HandPinky1'), side)
        tf, ts, tn = target_frame(g['fingers'], g['back'], side)
        solved[side_name] = (g, side, (tf, ts, tn))

        # Wrist: bend the hand so that, once the hand frame sits on the target frame,
        # the (unposed) forearm points along the desired shoulder direction.
        D = Vector(g['forearm']).normalized()
        d_rest = f0 * D.dot(tf) + s0 * D.dot(ts) + n0 * D.dot(tn)
        a_rest = (rest(f'{side_name}ForeArm') - H).normalized()
        axis, ang = d_rest.rotation_difference(a_rest).to_axis_angle()
        add(f'{side_name}Hand', Vector(axis), min(ang, MAX_WRIST))

        # Fingers: curl f -> -n (== +rotation_euler.z on this rig)
        curl_axis = f0.cross(-n0)
        for finger, angles in g['curls'].items():
            for i, a in enumerate(angles, 1):
                add(f'{side_name}Hand{finger}{i}', curl_axis, a)

        # Thumb: oppose (s -> -n), adduct (s -> f), then flex the distal joints toward the palm
        oppose, adduct, flex2, flex3 = g['thumb']
        t1, t2 = f'{side_name}HandThumb1', f'{side_name}HandThumb2'
        add(t1, s0.cross(-n0), oppose)
        add(t1, s0.cross(f0), adduct)
        if t2 in bones:
            t_dir = (rest(t2) - rest(t1)).normalized()
            flex_axis = t_dir.cross((f0 - s0) * 0.5 - n0 * 0.7)
            add(t2, flex_axis, flex2)
            add(f'{side_name}HandThumb3', flex_axis, flex3)

    # ---- apply in POSE mode ----
    vl.objects.active = arm
    bpy.ops.object.mode_set(mode='POSE')
    for bone, q_world in rots.items():
        pb = arm.pose.bones[bones[bone]]
        Mq = pb.bone.matrix_local.to_quaternion()
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = Mq.inverted() @ (Wq.inverted() @ q_world @ Wq) @ Mq
    bpy.ops.object.mode_set(mode='OBJECT')
    vl.update()

    # ---- bake + rigid placement from evaluated posed bones ----
    dg = bpy.context.evaluated_depsgraph_get()
    arm_eval = arm.evaluated_get(dg)
    posed = lambda n: W @ arm_eval.pose.bones[bones[n]].head

    baked = {}
    hand_scale = HAND_SCALE.get(weapon, 0.85)
    for side_name, (g, side, (tf, ts, tn)) in solved.items():
        H, E = posed(f'{side_name}Hand'), posed(f'{side_name}ForeArm')
        f, s, n, K = hand_frame(H, posed(f'{side_name}HandIndex1'), posed(f'{side_name}HandPinky1'), side)
        fwd, depth, shift = g['palm']
        palm = H + (K - H) * fwd - n * depth + s * shift
        R = basis(tf, ts, tn) @ basis(f, s, n).transposed()      # same handedness both sides -> det +1
        rigid = (Matrix.Translation(anchor(g['anchor'])) @ R.to_4x4()
                 @ Matrix.Scale(hand_scale, 4) @ Matrix.Translation(-palm))
        keep = {vg.index for vg in body.vertex_groups
                if short(vg.name).startswith(f'{side_name}Hand')}
        baked[side_name] = bake_arm(scene, body, dg, f'FPS_{side_name}Arm', keep,
                                    H, (E - H).normalized(), s, rigid, add_watch=(side_name == 'Left'))
        print(f'[rig] {weapon} FPS_{side_name}Arm: {len(baked[side_name].data.vertices)} verts, '
              f'forearm dir {tuple(round(c, 3) for c in (R @ (E - H).normalized()))}')

    # ---- shotgun: left arm rides the pump ----
    if weapon == 'shotgun':
        vl.update()
        pump = next((o for o in gun_objs if o.name.split('.')[0] == 'Pump'), None)
        if pump is None:
            print("[rig] WARNING: 'Pump' object not found; FPS_LeftArm left unparented")
        else:
            left = baked['Left']
            left.parent = pump
            left.matrix_parent_inverse = pump.matrix_world.inverted()   # preserves world transform

    # ---- cleanup + export ----
    for o in sol_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    vl.update()
    out = os.path.join(MODELS, f'fps_{weapon}.glb')
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=True,
                              export_normals=True, export_texcoords=True,
                              export_materials='EXPORT')
    print(f'[rig] exported {out}')
    render_pov(weapon)


# --------------------------------------------------------------------------
# POV verification render (camera = Three.js camera at origin looking -Z)
# --------------------------------------------------------------------------
def render_pov(weapon):
    scene = bpy.context.scene
    hip_pos, hip_yaw = HIPFIRE[weapon]
    # Gun is at origin with yaw = hip_yaw around +Z_bl -> inverse puts camera at R_z(-yaw) * (-hip_bl)
    Rz_inv = Matrix.Rotation(-hip_yaw, 4, 'Z')
    eye = Rz_inv @ (-to_bl(*hip_pos))
    look = (math.pi / 2, 0.0, -hip_yaw)

    cam_data = bpy.data.cameras.new('POV')
    cam_data.sensor_fit = 'VERTICAL'
    cam_data.angle = math.radians(70.0)
    cam_data.clip_start, cam_data.clip_end = 0.01, 100.0
    cam = bpy.data.objects.new('POV', cam_data)
    cam.location, cam.rotation_euler = eye, look
    scene.collection.objects.link(cam)
    scene.camera = cam

    fill_data = bpy.data.lights.new('Fill', 'AREA')
    fill_data.energy, fill_data.size = 6.0, 0.7
    fill = bpy.data.objects.new('Fill', fill_data)
    fill.location, fill.rotation_euler = eye + Vector((-0.06, -0.05, 0.14)), look
    scene.collection.objects.link(fill)

    world = bpy.data.worlds.new('POVWorld')
    world.use_nodes = True
    scene.world = world
    bg = world.node_tree.nodes['Background']
    if os.path.isfile(HDR):
        env = world.node_tree.nodes.new('ShaderNodeTexEnvironment')
        env.image = bpy.data.images.load(HDR)
        world.node_tree.links.new(env.outputs['Color'], bg.inputs['Color'])
    else:
        print(f'[rig] WARNING: HDR missing ({HDR}); using flat grey world')
        bg.inputs['Color'].default_value = (0.25, 0.27, 0.30, 1.0)
    bg.inputs['Strength'].default_value = 1.0

    r = scene.render
    r.engine = 'CYCLES'
    r.resolution_x, r.resolution_y, r.resolution_percentage = 640, 360, 100
    r.image_settings.file_format = 'PNG'
    r.filepath = os.path.join(TOOLS, f'pov_{weapon}.png')
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    bpy.ops.render.render(write_still=True)
    print(f'[rig] rendered {r.filepath}')


def main():
    import sys
    with open(os.path.join(TOOLS, 'fps_anchors.json')) as fh:
        anchors_all = json.load(fh)
    cli = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    targets = cli if cli else WEAPONS
    for weapon in targets:
        build(weapon, anchors_all)


if __name__ == '__main__':
    main()
