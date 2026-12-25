"""DEADFALL tower-defense turrets -> public/models/defenses/*.glb (headless Blender 4.0.2).

Run:  blender -b -P tools/build_td_turrets.py

Blender is Z-up; with export_yup=True Blender (x, y, z) -> three.js (x, z, -y).
Ground is z = 0 and the turret FRONT is Blender -Y (= three.js +Z).
Sentry / flamer export a static 'Base' object plus a rotating 'Head' object whose
origin is the yaw pivot (export_apply=False keeps that origin as the node translation).
"""
import math
import os
import random

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.geometry import interpolate_bezier

try:
    from PIL import Image, ImageChops, ImageDraw
except ImportError:  # textures are skipped, materials fall back to their base colour
    Image = None
    print('[td_turrets] WARNING: PIL not available in Blender python - exporting untextured materials')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEX_DIR = os.path.join(ROOT, 'tools', '_td_tex_turrets')
OUT_DIR = os.path.join(ROOT, 'public', 'models', 'defenses')
S = 512  # texture resolution
PI = math.pi
AXIS = {'Z': Matrix.Identity(4), 'Y': Matrix.Rotation(PI / 2, 4, 'X'), 'X': Matrix.Rotation(PI / 2, 4, 'Y')}


# --------------------------------------------------------------------------- textures
def _noise(sigma, cell=1):
    n = Image.effect_noise((S // cell, S // cell), sigma)
    return n.resize((S, S), Image.BICUBIC) if cell > 1 else n


def _metal(rgb, grain=14, blotch=26):
    """Base coat with fine grain plus large and medium tonal blotches."""
    img = Image.new('RGB', (S, S), rgb)
    for sigma, cell in ((grain, 1), (blotch, 32), (blotch * 0.6, 8)):
        n = _noise(sigma, cell)
        img = ImageChops.add(img, Image.merge('RGB', (n, n, n)), 1.0, -128)
    return img


def _scratches(d, count, col, maxlen=60):
    for _ in range(count):
        x, y, a, l = random.randrange(S), random.randrange(S), random.uniform(0, PI), random.uniform(5, maxlen)
        d.line((x, y, x + math.cos(a) * l, y + math.sin(a) * l), fill=col, width=1)


def _chips(d, count, col, size=9):
    for _ in range(count):
        x, y = random.randrange(S), random.randrange(S)
        d.ellipse((x, y, x + random.randint(2, size), y + random.randint(2, size)), fill=col)


def _tex_steel():
    img = _metal((52, 56, 61))
    d = ImageDraw.Draw(img)
    for p in range(0, S, 128):  # recessed panel lines with a worn bright edge
        d.line((p, 0, p, S), fill=(14, 15, 17), width=3)
        d.line((0, p, S, p), fill=(14, 15, 17), width=3)
        d.line((p + 3, 0, p + 3, S), fill=(112, 118, 124), width=1)
        d.line((0, p + 3, S, p + 3), fill=(112, 118, 124), width=1)
        for q in range(0, S, 128):  # rivets in each panel corner
            for dx, dy in ((14, 14), (114, 14), (14, 114), (114, 114)):
                d.ellipse((p + dx - 4, q + dy - 4, p + dx + 4, q + dy + 4), fill=(92, 97, 102), outline=(18, 19, 21))
    _chips(d, 60, (84, 62, 44))
    _scratches(d, 280, (124, 130, 136))
    return img


def _tex_perf():
    img = _metal((44, 47, 51))
    d = ImageDraw.Draw(img)
    for j, y in enumerate(range(0, S, 32)):  # staggered cooling holes
        for x in range(16 if j % 2 else 0, S, 64):
            d.ellipse((x + 6, y + 6, x + 26, y + 26), fill=(5, 5, 6), outline=(118, 122, 128))
    _scratches(d, 120, (120, 124, 130), 30)
    return img


def _tex_olive():
    img = _metal((74, 84, 46))
    d = ImageDraw.Draw(img)
    for y in (0, 256):
        d.line((0, y, S, y), fill=(26, 30, 16), width=4)
        d.line((0, y + 4, S, y + 4), fill=(128, 138, 92), width=1)
    _chips(d, 90, (92, 54, 30))
    _scratches(d, 220, (154, 158, 124))
    return img


def _tex_copper():
    img = _metal((198, 114, 60), 8, 14)
    d = ImageDraw.Draw(img)
    for y in range(-8, S, 8):  # helical winding: each turn drops exactly one pitch -> tiles seamlessly
        d.line((0, y, S, y + 8), fill=(98, 48, 22), width=2)
        d.line((0, y + 3, S, y + 11), fill=(248, 176, 116), width=1)
    return img


def _tex_ceramic():
    img = _metal((40, 36, 34), 8, 10)
    d = ImageDraw.Draw(img)
    for y in range(0, S, 32):  # glazed ribs
        d.line((0, y, S, y), fill=(10, 9, 9), width=7)
        d.line((0, y + 12, S, y + 12), fill=(92, 86, 82), width=2)
    return img


def _tex_crimson():
    img = _metal((142, 24, 20))
    d = ImageDraw.Draw(img)
    x0, x1 = int(S * 0.10), int(S * 0.22)  # yellow caution band at fixed U (see Part.build UVs)
    d.rectangle((x0, 0, x1, S), fill=(214, 170, 24))
    d.line((x0, 0, x0, S), fill=(16, 16, 16), width=5)
    d.line((x1, 0, x1, S), fill=(16, 16, 16), width=5)
    _chips(d, 110, (58, 50, 48))
    _chips(d, 40, (96, 52, 28), 14)
    _scratches(d, 240, (196, 96, 84))
    return img


def _tex_brass():
    img = _metal((188, 152, 74), 10, 12)
    d = ImageDraw.Draw(img)
    for x in range(0, S, 32):  # cartridge / knurl divisions
        d.line((x, 0, x, S), fill=(92, 70, 28), width=3)
        d.line((x + 9, 0, x + 9, S), fill=(246, 222, 150), width=2)
    _scratches(d, 100, (120, 96, 44), 24)
    return img


def _tex_hazard():
    img = _metal((212, 168, 22), 10, 16)
    d = ImageDraw.Draw(img)
    for i in range(-S, S, 128):  # 45 degree black chevrons, period divides S -> seamless
        d.polygon([(i, 0), (i + 64, 0), (i + 64 + S, S), (i + S, S)], fill=(18, 18, 18))
    _chips(d, 70, (70, 60, 50))
    _scratches(d, 160, (150, 140, 110))
    return img


def make_textures():
    if Image is None:
        return {}
    random.seed(7)
    os.makedirs(TEX_DIR, exist_ok=True)
    out = {}
    for name, fn in (('steel', _tex_steel), ('perf', _tex_perf), ('olive', _tex_olive), ('copper', _tex_copper),
                     ('ceramic', _tex_ceramic), ('crimson', _tex_crimson), ('brass', _tex_brass),
                     ('hazard', _tex_hazard)):
        out[name] = os.path.join(TEX_DIR, 'td_%s.png' % name)
        fn().save(out[name])
    return out


# --------------------------------------------------------------------------- materials
MATS = {}  # name -> (material, box-UV tiles per metre)


def make_mat(name, color, metallic, roughness, tex=None, uv_scale=2.0, emit=None, strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    if tex and os.path.isfile(tex):
        node = nt.nodes.new('ShaderNodeTexImage')
        node.image = bpy.data.images.load(tex, check_existing=True)
        node.image.pack()  # self-contained GLB
        nt.links.new(node.outputs['Color'], bsdf.inputs['Base Color'])
    if emit is not None:
        bsdf.inputs['Emission Color'].default_value = (*emit, 1.0)
        bsdf.inputs['Emission Strength'].default_value = strength
    MATS[name] = (mat, uv_scale)


def make_materials(tex):
    make_mat('TD_Steel', (0.20, 0.22, 0.24), 0.85, 0.48, tex.get('steel'), 1.5)
    make_mat('TD_PerfSteel', (0.17, 0.18, 0.20), 0.85, 0.52, tex.get('perf'), 5.0)
    make_mat('TD_Olive', (0.29, 0.33, 0.18), 0.55, 0.60, tex.get('olive'), 2.0)
    make_mat('TD_Copper', (0.78, 0.45, 0.24), 0.92, 0.25, tex.get('copper'), 3.0)
    make_mat('TD_Ceramic', (0.16, 0.14, 0.13), 0.0, 0.42, tex.get('ceramic'), 4.0)
    make_mat('TD_Crimson', (0.56, 0.09, 0.08), 0.35, 0.45, tex.get('crimson'), 1.4)
    make_mat('TD_Brass', (0.74, 0.60, 0.29), 0.90, 0.32, tex.get('brass'), 5.0)
    make_mat('TD_Hazard', (0.83, 0.66, 0.09), 0.30, 0.55, tex.get('hazard'), 3.0)
    make_mat('TD_Rubber', (0.10, 0.10, 0.11), 0.0, 0.80, tex.get('ceramic'), 9.0)
    make_mat('TD_Chrome', (0.92, 0.93, 0.95), 1.0, 0.06)
    make_mat('TD_OpticGlow', (0.02, 0.35, 0.16), 0.0, 0.2, emit=(0.05, 1.0, 0.42), strength=6.0)
    make_mat('TD_TeslaGlow', (0.05, 0.40, 0.50), 0.0, 0.2, emit=(0.15, 0.85, 1.0), strength=7.0)
    make_mat('TD_FlameGlow', (0.60, 0.22, 0.03), 0.0, 0.3, emit=(1.0, 0.42, 0.06), strength=6.5)
    make_mat('TD_PilotBlue', (0.05, 0.15, 0.55), 0.0, 0.3, emit=(0.12, 0.38, 1.0), strength=5.0)


# --------------------------------------------------------------------------- geometry
def pol(r, deg, z, off=0.0):
    """Polar point at radius r / angle deg, shifted `off` along the tangent."""
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    return Vector((c * r - s * off, s * r + c * off, z))


def _bevel(bm, edges, offset):
    if offset > 1e-4 and edges:
        bmesh.ops.bevel(bm, geom=edges, offset=offset, offset_type='OFFSET', segments=2, profile=0.5,
                        affect='EDGES', clamp_overlap=True)


class Part:
    """Accumulates beveled primitives (authored in world space) into one multi-material mesh object."""

    def __init__(self):
        self.verts, self.faces, self.mats = [], [], []

    def _add(self, bm, mat, mtx):
        bm.transform(mtx)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        if mat not in self.mats:
            self.mats.append(mat)
        mi, base = self.mats.index(mat), len(self.verts)
        bm.verts.index_update()
        self.verts += [v.co.copy() for v in bm.verts]
        self.faces += [([base + v.index for v in f.verts], mi) for f in bm.faces]
        bm.free()

    def _box(self, mat, size, mtx, bevel):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
        _bevel(bm, bm.edges[:], min(bevel, 0.3 * min(size)))
        self._add(bm, mat, mtx)

    def box(self, mat, size, loc, rot=(0, 0, 0), bevel=0.012):
        self._box(mat, size, Matrix.Translation(Vector(loc)) @ Euler(rot).to_matrix().to_4x4(), bevel)

    def beam(self, mat, p0, p1, w, h, bevel=0.01):
        """Box strut from p0 to p1; w is the horizontal width, h the (roughly upward) thickness."""
        p0, p1 = Vector(p0), Vector(p1)
        d = p1 - p0
        mtx = Matrix.Translation((p0 + p1) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4()
        self._box(mat, (w, h, d.length), mtx, bevel)

    def rod(self, mat, p0, p1, r, r2=None, segs=18, bevel=0.006):
        """Cylinder / cone from p0 (radius r) to p1 (radius r2) with beveled rims."""
        p0, p1 = Vector(p0), Vector(p1)
        d = p1 - p0
        r2 = r if r2 is None else r2
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r2,
                              depth=d.length)
        rim = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-6]
        _bevel(bm, rim, min(bevel, 0.3 * min(r, r2), 0.3 * d.length))
        self._add(bm, mat, Matrix.Translation((p0 + p1) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4())

    def ball(self, mat, loc, scale, segs=16):
        sc = (scale, scale, scale) if isinstance(scale, (int, float)) else scale
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=segs // 2 + 2, radius=1.0)
        for v in bm.verts:
            v.co = Vector((v.co.x * sc[0], v.co.y * sc[1], v.co.z * sc[2]))
        self._add(bm, mat, Matrix.Translation(Vector(loc)))

    def torus(self, mat, loc, R, r, axis='Z', seg=28, sub=10):
        bm = bmesh.new()
        rings = []
        for i in range(seg):
            a = 2 * PI * i / seg
            ring = []
            for j in range(sub):
                b = 2 * PI * j / sub
                rad = R + r * math.cos(b)
                ring.append(bm.verts.new((rad * math.cos(a), rad * math.sin(a), r * math.sin(b))))
            rings.append(ring)
        for i in range(seg):
            A, B = rings[i], rings[(i + 1) % seg]
            for j in range(sub):
                bm.faces.new((A[j], B[j], B[(j + 1) % sub], A[(j + 1) % sub]))
        self._add(bm, mat, Matrix.Translation(Vector(loc)) @ AXIS[axis])

    def cable(self, mat, p0, h0, h1, p1, r, segs=8, res=16):
        """Round hose swept along a cubic bezier (parallel-transport frame, capped ends)."""
        pts = interpolate_bezier(Vector(p0), Vector(h0), Vector(h1), Vector(p1), res)
        bm = bmesh.new()
        rings, nrm = [], None
        for i, p in enumerate(pts):
            t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            if nrm is None:
                nrm = t.orthogonal()
            nrm = (nrm - t * nrm.dot(t)).normalized()
            bi = t.cross(nrm)
            rings.append([bm.verts.new(p + (nrm * math.cos(2 * PI * k / segs) + bi * math.sin(2 * PI * k / segs)) * r)
                          for k in range(segs)])
        for A, B in zip(rings, rings[1:]):
            for k in range(segs):
                bm.faces.new((A[k], B[k], B[(k + 1) % segs], A[(k + 1) % segs]))
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1])
        self._add(bm, mat, Matrix.Identity(4))

    def build(self, name, origin=(0.0, 0.0, 0.0)):
        """Create the object with its origin at `origin`, smooth shading and box-projected UVs."""
        o = Vector(origin)
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new('UVMap')
        vs = [bm.verts.new(v - o) for v in self.verts]
        for idx, mi in self.faces:
            f = bm.faces.new([vs[i] for i in idx])
            f.material_index = mi
            f.smooth = True
        bm.normal_update()
        scales = [MATS[m][1] for m in self.mats]
        for f in bm.faces:
            n, s = f.normal, scales[f.material_index]
            ax = max(range(3), key=lambda i: abs(n[i]))
            for l in f.loops:
                c = l.vert.co  # U follows Y on every side face so bands wrap cleanly around Y-axis tanks
                l[uv].uv = (c.y * s, c.z * s) if ax == 0 else (c.x * s, c.z * s) if ax == 1 else (c.y * s, c.x * s)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        for m in self.mats:
            me.materials.append(MATS[m][0])
        if hasattr(me, 'use_auto_smooth'):  # Blender < 4.1: keeps bevels soft and hard edges crisp
            me.use_auto_smooth = True
            me.auto_smooth_angle = math.radians(35)
        obj = bpy.data.objects.new(name, me)
        obj.location = o
        bpy.context.scene.collection.objects.link(obj)
        return obj


# --------------------------------------------------------------------------- models
ST, PF, OL, CU, CE, CR, BR, HZ, RB, CH = ('TD_Steel', 'TD_PerfSteel', 'TD_Olive', 'TD_Copper', 'TD_Ceramic',
                                          'TD_Crimson', 'TD_Brass', 'TD_Hazard', 'TD_Rubber', 'TD_Chrome')


def build_sentry():
    b = Part()  # ---- static tripod base (one leg forward, two rear)
    b.rod(ST, (0, 0, 0.40), (0, 0, 0.58), 0.13, segs=8, bevel=0.015)
    for a in (270, 30, 150):
        b.rod(ST, pol(0.52, a, 0.0), pol(0.52, a, 0.05), 0.085, segs=12)
        b.ball(ST, pol(0.52, a, 0.075), 0.045, 12)
        b.beam(ST, pol(0.09, a, 0.50), pol(0.52, a, 0.075), 0.07, 0.09, bevel=0.014)
        b.rod(ST, pol(0.05, a, 0.86), pol(0.33, a, 0.28), 0.016, segs=10)
    b.rod(ST, (0, 0, 0.58), (0, 0, 1.17), 0.055)
    b.rod(ST, (0, 0, 0.58), (0, 0, 0.66), 0.085)
    b.rod(ST, (0, 0, 0.84), (0, 0, 0.90), 0.075)
    b.rod(ST, (0, 0, 1.10), (0, 0, 1.18), 0.115, segs=20, bevel=0.01)
    b.box(OL, (0.30, 0.16, 0.22), (0, 0.20, 0.74), bevel=0.018)  # rear battery pack
    b.box(ST, (0.10, 0.12, 0.05), (0, 0.10, 0.74))
    for sx in (-1, 1):
        b.rod(BR, (sx * 0.08, 0.20, 0.85), (sx * 0.08, 0.20, 0.89), 0.018, segs=10, bevel=0.003)
        b.cable(RB, (sx * 0.08, 0.20, 0.885), (sx * 0.13, 0.25, 1.06), (sx * 0.15, 0.10, 1.00),
                (sx * 0.07, 0.03, 1.13), 0.012)

    h = Part()  # ---- rotating head, pivot (0, 0, 1.18), muzzle toward -Y
    z = 1.38
    h.rod(ST, (0, 0, 1.18), (0, 0, 1.26), 0.12, segs=20, bevel=0.01)
    h.box(ST, (0.30, 0.52, 0.26), (0, 0.02, z), bevel=0.03)  # armored housing
    for sx in (-1, 1):
        h.box(ST, (0.03, 0.42, 0.20), (sx * 0.16, 0.02, z), bevel=0.008)
    h.box(ST, (0.36, 0.05, 0.20), (0, -0.25, z))  # mantlet
    h.box(ST, (0.24, 0.30, 0.03), (0, 0.08, 1.52), bevel=0.008)
    for sx in (-1, 1):  # twin barrels
        x = sx * 0.075
        h.rod(ST, (x, -0.24, z), (x, -0.775, z), 0.02, segs=12, bevel=0.003)
        h.rod(PF, (x, -0.27, z), (x, -0.62, z), 0.042, segs=16)
        for y in (-0.27, -0.62):
            h.torus(ST, (x, y, z), 0.042, 0.008, 'Y', 20, 8)
        h.rod(ST, (x, -0.69, z), (x, -0.78, z), 0.034, segs=10, bevel=0.008)  # muzzle brake
    h.box(ST, (0.24, 0.03, 0.07), (0, -0.655, z), bevel=0.008)
    h.rod(ST, (0, 0.27, z), (0, 0.33, z), 0.05)  # recoil buffer + rubber bumper
    h.rod(RB, (0, 0.33, z), (0, 0.385, z), 0.07, bevel=0.02)
    h.rod(OL, (0.31, -0.12, 1.36), (0.31, 0.12, 1.36), 0.15, segs=24, bevel=0.015)  # ammo drum
    h.rod(ST, (0.31, -0.14, 1.36), (0.31, -0.11, 1.36), 0.05, segs=8)
    for y in (-0.07, 0.07):
        h.torus(ST, (0.31, y, 1.36), 0.15, 0.01, 'Y', 28, 8)
    h.beam(BR, (0.31, 0.06, 1.50), (0.12, 0.06, 1.548), 0.08, 0.022, bevel=0.005)  # cartridge belt
    h.beam(BR, (0.12, 0.06, 1.548), (0.02, 0.06, 1.53), 0.08, 0.022, bevel=0.005)
    h.box(ST, (0.08, 0.11, 0.045), (0.0, 0.06, 1.545), bevel=0.008)  # feed tray
    h.box(ST, (0.06, 0.06, 0.04), (0, -0.12, 1.535))  # optic pod
    h.box(ST, (0.12, 0.16, 0.085), (0, -0.12, 1.585), bevel=0.015)
    h.torus(ST, (0, -0.20, 1.585), 0.034, 0.009, 'Y', 20, 8)
    h.ball('TD_OpticGlow', (0, -0.20, 1.585), (0.03, 0.014, 0.03))
    h.rod(ST, (0.04, -0.07, 1.62), (0.04, -0.07, 1.65), 0.006, segs=8, bevel=0)
    return [b.build('Base'), h.build('Head', (0, 0, 1.18))]


def build_tesla():
    t = Part()
    t.rod(ST, (0, 0, 0), (0, 0, 0.10), 0.65, segs=8, bevel=0.015)  # octagonal transformer base
    t.rod(ST, (0, 0, 0.10), (0, 0, 0.50), 0.50, segs=8, bevel=0.02)
    t.rod(ST, (0, 0, 0.50), (0, 0, 0.58), 0.42, 0.30, segs=8, bevel=0.012)
    for k in range(8):
        a = 22.5 + 45 * k  # octagon face centres
        if k % 2 == 0:  # radial heat-sink fins
            for off in (-0.12, -0.06, 0.0, 0.06, 0.12):
                t.box(ST, (0.10, 0.014, 0.30), pol(0.50, a, 0.30, off), (0, 0, math.radians(a)), bevel=0.004)
        else:  # bolted warning plate
            t.box(HZ, (0.014, 0.22, 0.16), pol(0.467, a, 0.30), (0, 0, math.radians(a)), bevel=0.004)
            for off in (-0.09, 0.09):
                for z in (0.24, 0.36):
                    t.rod(BR, pol(0.465, a, z, off), pol(0.484, a, z, off), 0.011, segs=6, bevel=0.002)
    for a in (45, 135, 225, 315):  # high-voltage cables
        t.rod(BR, pol(0.56, a, 0.10), pol(0.56, a, 0.14), 0.035, segs=8, bevel=0.005)
        t.cable(RB, pol(0.56, a, 0.08), pol(0.66, a, 0.42), pol(0.50, a, 0.80), pol(0.20, a, 0.60), 0.022)
    z = 0.58  # 5 ceramic insulator discs alternating with 4 copper windings -> z = 1.92
    for i in range(5):
        t.rod(CE, (0, 0, z), (0, 0, z + 0.068), 0.22, segs=24, bevel=0.018)
        t.torus(CE, (0, 0, z + 0.034), 0.22, 0.02, 'Z', 28, 8)
        z += 0.068
        if i < 4:
            t.rod(CU, (0, 0, z - 0.005), (0, 0, z + 0.255), 0.14, segs=24, bevel=0)
            z += 0.25
    t.rod(CH, (0, 0, 1.92), (0, 0, 2.12), 0.05, 0.035, bevel=0.004)  # crown
    for a in (30, 150, 270):
        t.rod(CH, (0, 0, 2.12), pol(0.20, a, 2.12), 0.012, segs=8, bevel=0)
    t.torus(CH, (0, 0, 2.12), 0.26, 0.085, 'Z', 36, 14)
    t.torus('TD_TeslaGlow', (0, 0, 2.12), 0.165, 0.028, 'Z', 28, 8)
    t.ball('TD_TeslaGlow', (0, 0, 2.14), 0.07)
    t.rod(CH, (0, 0, 2.14), (0, 0, 2.35), 0.018, 0.005, segs=10, bevel=0)
    for a in (90, 210, 330):  # arc-arrestor prongs
        t.beam(ST, pol(0.34, a, 0.52), pol(0.50, a, 1.86), 0.05, 0.035, bevel=0.008)
        t.ball(ST, pol(0.50, a, 1.86), 0.035, 12)
        t.beam(ST, pol(0.50, a, 1.86), pol(0.41, a, 2.20), 0.05, 0.035, bevel=0.008)
        t.rod(ST, pol(0.41, a, 2.19), pol(0.365, a, 2.29), 0.016, 0.004, segs=8, bevel=0)
    return [t.build('Base')]


def build_flamer():
    b = Part()  # ---- static pedestal
    b.box(ST, (0.92, 0.92, 0.06), (0, 0, 0.03), bevel=0.015)
    for sx in (-1, 1):
        for sy in (-1, 1):  # bolted corner pads
            b.box(ST, (0.22, 0.22, 0.09), (sx * 0.42, sy * 0.42, 0.045), bevel=0.015)
            b.rod(BR, (sx * 0.42, sy * 0.42, 0.085), (sx * 0.42, sy * 0.42, 0.115), 0.04, segs=6, bevel=0.005)
    b.rod(ST, (0, 0, 0.06), (0, 0, 0.44), 0.42, 0.22, segs=8, bevel=0.015)  # angled blast skirt
    b.rod(HZ, (0, 0, 0.44), (0, 0, 0.50), 0.19, segs=16)
    b.rod(ST, (0, 0, 0.44), (0, 0, 0.97), 0.15, segs=16)
    for a in (45, 135, 225, 315):
        b.beam(ST, pol(0.30, a, 0.30), pol(0.15, a, 0.85), 0.035, 0.08)
    b.rod(ST, (0, 0, 0.95), (0, 0, 1.08), 0.25, segs=24, bevel=0.015)  # swivel ring
    b.torus(ST, (0, 0, 1.00), 0.25, 0.02)

    h = Part()  # ---- rotating head, pivot (0, 0, 1.08), nozzle toward -Y
    z = 1.32
    h.rod(ST, (0, 0, 1.08), (0, 0, 1.14), 0.21, segs=24, bevel=0.01)
    h.box(ST, (0.46, 0.30, 0.06), (0, 0.04, 1.16), bevel=0.015)  # swivel yoke
    for sx in (-1, 1):
        h.box(ST, (0.05, 0.28, 0.28), (sx * 0.205, 0.04, 1.31), bevel=0.015)
    h.rod(ST, (-0.24, 0.04, z), (0.24, 0.04, z), 0.045, segs=12)  # trunnion
    h.box(ST, (0.28, 0.38, 0.20), (0, 0.08, z), bevel=0.03)  # manifold block
    h.rod(ST, (0, -0.10, z), (0, -0.70, z), 0.05)  # projector barrel
    h.rod(PF, (0, -0.17, z), (0, -0.60, z), 0.085, segs=16, bevel=0.01)  # heat shield
    for y in (-0.17, -0.60):
        h.torus(ST, (0, y, z), 0.085, 0.012, 'Y', 24, 8)
    h.rod(ST, (0, -0.66, z), (0, -0.82, z), 0.055, 0.10, segs=20, bevel=0.008)  # flared nozzle
    h.rod(ST, (0, -0.14, 1.45), (0, -0.76, 1.45), 0.013, segs=8, bevel=0.002)  # pilot igniter line
    h.box(ST, (0.03, 0.03, 0.06), (0, -0.50, 1.425), bevel=0.005)
    h.torus('TD_PilotBlue', (0, -0.758, 1.45), 0.02, 0.007, 'Y', 16, 6)
    h.ball('TD_FlameGlow', (0, -0.785, 1.45), (0.026, 0.035, 0.026), 12)
    tz = 1.36
    for sx in (-1, 1):  # twin napalm canisters (caution band comes from the crimson texture)
        x = sx * 0.46
        h.rod(CR, (x, -0.12, tz), (x, 0.44, tz), 0.14, segs=24, bevel=0.02)
        for y in (-0.12, 0.44):
            h.ball(CR, (x, y, tz), (0.135, 0.075, 0.135), 20)
        for y in (0.0, 0.32):  # straps + mounting brackets
            h.rod(ST, (x, y - 0.02, tz), (x, y + 0.02, tz), 0.147, segs=24, bevel=0.004)
            h.box(ST, (0.16, 0.05, 0.06), (sx * 0.30, y, tz), bevel=0.01)
        h.rod(BR, (x, 0.50, tz), (x, 0.58, tz), 0.03, segs=10, bevel=0.004)  # pressure valve
        h.torus(BR, (x, 0.58, tz), 0.045, 0.008, 'Y', 16, 6)
        h.rod(BR, (x, 0.20, 1.49), (x, 0.20, 1.53), 0.014, segs=8, bevel=0.002)  # gauge
        h.rod(BR, (x, 0.20, 1.525), (x, 0.20, 1.55), 0.04, segs=16, bevel=0.005)
        h.rod(BR, (x, -0.18, tz), (x, -0.23, tz), 0.036, segs=10, bevel=0.005)  # hose fitting
        h.cable(RB, (x, -0.21, tz), (x, -0.44, tz), (sx * 0.20, -0.36, 1.52), (sx * 0.09, -0.06, 1.41), 0.022)
        h.ball(BR, (sx * 0.09, -0.075, 1.41), 0.035, 12)
    return [b.build('Base'), h.build('Head', (0, 0, 1.08))]


# --------------------------------------------------------------------------- export
def export(name, objs):
    bpy.context.view_layer.update()
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(OUT_DIR, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=False,
                              use_selection=True, export_materials='EXPORT', export_texcoords=True,
                              export_normals=True)
    tris = sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons)
    print('[td_turrets] %s: %d tris, %.0f KB -> %s' % (name, tris, os.path.getsize(path) / 1024.0, path))
    for o in objs:  # free the 'Base' / 'Head' names for the next model
        me = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.meshes.remove(me)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    os.makedirs(OUT_DIR, exist_ok=True)
    make_materials(make_textures())
    for name, fn in (('turret_sentry', build_sentry), ('turret_tesla', build_tesla),
                     ('turret_flamer', build_flamer)):
        export(name, fn())


if __name__ == '__main__':
    main()
