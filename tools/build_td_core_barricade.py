"""DEADFALL — tower-defense hero power core + defense barricade builder (headless Blender 4.0.2).

    blender --background --python tools/build_td_core_barricade.py

Outputs (self-contained GLBs, textures embedded):
    public/models/defenses/hero_power_core.glb    ~2.6 x 2.6 x 3.2 m   objects: HeroPowerCore, CoreRotor, CoreBeacon
    public/models/defenses/defense_barricade.glb  ~3.2 x 1.05 x 1.35 m object:  DefenseBarricade

Authored in Blender space (Z up, ground z=0, front = -Y). export_yup maps (x, y, z) -> three.js (x, z, -y).
CoreRotor / CoreBeacon keep their own object origins (export_apply=False) so three.js can spin them about Y.
"""
import math, os, random
from math import atan2, cos, pi, radians as rad, sin

import bmesh
import bpy
from mathutils import Matrix, Vector
from PIL import Image, ImageChops, ImageDraw, ImageEnhance

TOOLS = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(TOOLS)
OUT = os.path.join(ROOT, 'public', 'models', 'defenses')
TEX = os.path.join(TOOLS, '_td_tex_cb')
S = 512
RND = random.Random(707)
GRIME = ((92, 48, 22), (58, 36, 20), (20, 18, 16), (70, 58, 40))

# ───────────────────────────── PIL textures ─────────────────────────────
def noise(img, sigma):
    return ImageChops.add(img, Image.effect_noise(img.size, sigma).convert('RGB'), 1.0, -128)

def weather(img, seed, tones=GRIME, n=220):
    """Alpha-blended grime blotches, drip streaks and fine bright scratches."""
    d, r = ImageDraw.Draw(img, 'RGBA'), random.Random(seed)
    for _ in range(n):
        x, y, s = r.randrange(S), r.randrange(S), r.randint(3, 26)
        d.ellipse((x - s, y - s // 2, x + s, y + s // 2), fill=r.choice(tones) + (r.randint(10, 40),))
    for _ in range(n // 3):
        x, y = r.randrange(S), r.randrange(S)
        d.line((x, y, x + r.randint(-3, 3), y + r.randint(12, 80)), fill=r.choice(tones) + (r.randint(40, 100),), width=r.randint(1, 3))
        d.line((x, y, x + r.randint(-40, 40), y + r.randint(-6, 6)), fill=(205, 208, 212, r.randint(16, 60)), width=1)
    return img

def save(name, img):
    os.makedirs(TEX, exist_ok=True)
    path = os.path.join(TEX, name + '.png'); img.convert('RGB').save(path); return path

def make_textures():
    T = {}
    # weathered tactical dark steel: 256px panels, seams + rivet rows (tileable)
    img = weather(noise(Image.new('RGB', (S, S), (46, 50, 57)), 12), 1); d = ImageDraw.Draw(img, 'RGBA')
    for k in (0, 256):
        d.line((k + 1, 0, k + 1, S), fill=(7, 8, 10, 255), width=3); d.line((k + 4, 0, k + 4, S), fill=(104, 110, 120, 150))
        d.line((0, k + 1, S, k + 1), fill=(7, 8, 10, 255), width=3); d.line((0, k + 4, S, k + 4), fill=(104, 110, 120, 150))
    for k in (22, 234, 278, 490):
        for q in range(32, S, 64):
            for x, y in ((q, k), (k, q)):
                d.ellipse((x - 6, y - 4, x + 8, y + 9), fill=(6, 7, 9, 150))
                d.ellipse((x - 6, y - 6, x + 6, y + 6), fill=(74, 80, 90, 255))
                d.ellipse((x - 4, y - 5, x + 1, y), fill=(140, 148, 160, 200))
    T['steel'] = save('steel', img)
    T['steel_dark'] = save('steel_dark', ImageEnhance.Brightness(img).enhance(0.4))
    T['galv'] = save('galv', weather(noise(Image.new('RGB', (S, S), (150, 156, 162)), 16), 2, n=120))
    T['insul'] = save('insul', weather(noise(Image.new('RGB', (S, S), (34, 30, 28)), 8), 3, ((70, 62, 54), (10, 9, 8)), 160))
    # worn yellow/black 45deg hazard stripes (128px period -> tileable)
    img = Image.new('RGB', (S, S), (212, 164, 22)); d = ImageDraw.Draw(img, 'RGBA')
    for k in range(-S, 2 * S, 128):
        d.polygon(((k, 0), (k + 64, 0), (k + 64 - S, S), (k - S, S)), fill=(16, 16, 17, 255))
    img = weather(noise(img, 14), 4, GRIME + ((74, 76, 80), (60, 62, 66)), 300); d = ImageDraw.Draw(img, 'RGBA'); r = random.Random(5)
    for _ in range(90):                                                            # chipped paint down to steel
        x, y, s = r.randrange(S), r.randrange(S), r.randint(2, 9)
        d.polygon([(x + r.randint(-s, s), y + r.randint(-s, s)) for _ in range(5)], fill=(62, 64, 70, r.randint(150, 240)))
    T['hazard'] = save('hazard', img)
    # brushed copper with faint verdigris
    img = noise(Image.new('RGB', (S, S), (188, 106, 58)), 9); d = ImageDraw.Draw(img, 'RGBA'); r = random.Random(6)
    for _ in range(520):
        y, x, c = r.randrange(S), r.randrange(S), r.choice(((240, 170, 120), (110, 54, 28)))
        d.line((x, y, x + r.randint(40, 260), y), fill=c + (r.randint(20, 70),))
    T['copper'] = save('copper', weather(img, 7, ((60, 130, 108), (96, 50, 26), (40, 24, 16)), 90))
    # ribbed cast concrete / sandbag weave
    img = noise(Image.new('RGB', (S, S), (124, 121, 114)), 24); d = ImageDraw.Draw(img, 'RGBA'); r = random.Random(8)
    for y in range(0, S, 64):
        d.line((0, y + 2, S, y + 2), fill=(52, 50, 46, 230), width=5); d.line((0, y + 7, S, y + 7), fill=(170, 168, 160, 120), width=2)
    for _ in range(700):
        x, y, s = r.randrange(S), r.randrange(S), r.randint(1, 3)
        d.ellipse((x - s, y - s, x + s, y + s), fill=(40, 38, 35, r.randint(60, 170)))
    T['concrete'] = save('concrete', weather(img, 9, GRIME + ((150, 148, 140),), 260))
    return T

# ───────────────────────────── materials ─────────────────────────────
def pbr(name, tex=None, color=(0.8, 0.8, 0.8), metal=0.0, rough=0.6, emit=None, power=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (*color, 1.0)
    b.inputs['Metallic'].default_value, b.inputs['Roughness'].default_value = metal, rough
    if tex:
        img = bpy.data.images.load(tex, check_existing=True); img.pack()
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = img
        nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1.0)
        b.inputs['Emission Strength'].default_value = power
    return m

def make_materials(T):
    cyan = (0.08, 0.82, 1.0)
    return {
        'steel': pbr('TD_Steel', T['steel'], metal=0.88, rough=0.46),
        'dark': pbr('TD_SteelDark', T['steel_dark'], metal=0.7, rough=0.62),
        'hazard': pbr('TD_Hazard', T['hazard'], metal=0.25, rough=0.58),
        'copper': pbr('TD_Copper', T['copper'], metal=1.0, rough=0.24),
        'concrete': pbr('TD_Concrete', T['concrete'], metal=0.0, rough=0.9),
        'wire': pbr('TD_RazorWire', T['galv'], metal=0.92, rough=0.34),
        'insul': pbr('TD_Insulator', T['insul'], metal=0.05, rough=0.72),
        'core': pbr('TD_CoreGlow', color=(0.02, 0.30, 0.38), rough=0.25, emit=cyan, power=6.0),
        'beacon': pbr('TD_BeaconGlow', color=(0.40, 0.22, 0.03), rough=0.2, emit=(1.0, 0.62, 0.12), power=5.0),
        'stun': pbr('TD_StunGlow', color=(0.02, 0.30, 0.38), rough=0.2, emit=cyan, power=5.5),
    }

# ───────────────────────────── geometry helpers ─────────────────────────────
def T3(x, y, z): return Matrix.Translation((x, y, z))
def RX(a): return Matrix.Rotation(a, 4, 'X')
def RY(a): return Matrix.Rotation(a, 4, 'Y')
def RZ(a): return Matrix.Rotation(a, 4, 'Z')
def polar(a, r, z): return RZ(a) @ T3(r, 0, z)          # local +X = radial outward

def box(sx, sy, sz):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts[:]); return bm

def prism(n, r1, r2, h):
    """n-gon frustum centred on origin along Z (r1 bottom, r2 top); flats face +-X/+-Y for n=4/8."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=n, radius1=r1, radius2=r2, depth=h, matrix=RZ(pi / n))
    return bm

def dome(r, seg=16):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=8, radius=r)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -1e-4], context='VERTS'); return bm

def sphere(r, seg=16):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=10, radius=r); return bm

def tube(path, r, sides=6, closed=False, ref=(0, 0, 1)):
    """Round tube swept along a point list; ref must never be parallel to the path tangent."""
    bm, ref, n, rings = bmesh.new(), Vector(ref), len(path), []
    path = [Vector(p) for p in path]
    for i, p in enumerate(path):
        a = path[(i - 1) % n] if closed else path[max(i - 1, 0)]
        b = path[(i + 1) % n] if closed else path[min(i + 1, n - 1)]
        t = (b - a).normalized(); u = t.cross(ref).normalized(); w = t.cross(u)
        rings.append([bm.verts.new(p + (u * cos(k * 2 * pi / sides) + w * sin(k * 2 * pi / sides)) * r) for k in range(sides)])
    for i in range(n if closed else n - 1):
        A, B = rings[i], rings[(i + 1) % n]
        for k in range(sides):
            bm.faces.new((A[k], A[(k + 1) % sides], B[(k + 1) % sides], B[k]))
    return bm

def torus(R, r, z, seg=28, sides=8):
    return tube([(R * cos(i * 2 * pi / seg), R * sin(i * 2 * pi / seg), z) for i in range(seg)], r, sides, True)


class Asm:
    """Accumulates beveled, box-UV'd bmesh parts into one multi-material mesh object with a custom origin."""
    def __init__(self, name, origin=(0, 0, 0)):
        self.name, self.origin = name, Vector(origin)
        self.verts, self.faces, self.uvs, self.fmat, self.fsmooth, self.mats, self.slot = [], [], [], [], [], [], {}

    def add(self, bm, mat, M=None, bevel=0.0, uv=1.0, smooth=False, seg=2):
        """smooth: False | True (all faces) | 'side' (all but +-Z caps). UVs are projected in part-local space."""
        M = M or Matrix.Identity(4)
        if bevel > 0.0:
            edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > rad(35)]
            if edges:
                bmesh.ops.bevel(bm, geom=edges, offset=bevel, offset_type='OFFSET', segments=seg, profile=0.5,
                                affect='EDGES', clamp_overlap=True)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.normal_update(); bm.verts.index_update()
        if mat.name not in self.slot:
            self.slot[mat.name] = len(self.mats); self.mats.append(mat)
        mi, ou, ov, shared = self.slot[mat.name], RND.random(), RND.random(), {}
        for f in bm.faces:
            n = f.normal; ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            sm = smooth is True or (smooth == 'side' and az < 0.9)
            idx = []
            for loop in f.loops:
                v, co = loop.vert, loop.vert.co
                if sm and v.index in shared:
                    idx.append(shared[v.index])
                else:                                    # flat faces get private verts -> clean hard normals
                    idx.append(len(self.verts)); self.verts.append(M @ co)
                    if sm: shared[v.index] = idx[-1]
                if az >= ax and az >= ay: u, w = co.x, co.y
                elif ax >= ay: u, w = co.y, co.z
                else: u, w = co.x, co.z
                self.uvs += (u * uv + ou, w * uv + ov)
            self.faces.append(idx); self.fmat.append(mi); self.fsmooth.append(sm)
        bm.free()

    def build(self, scene):
        me = bpy.data.meshes.new(self.name)
        me.from_pydata([tuple(v - self.origin) for v in self.verts], [], self.faces)
        me.update(calc_edges=True)
        me.uv_layers.new(name='UVMap').data.foreach_set('uv', self.uvs)
        me.polygons.foreach_set('material_index', self.fmat)
        me.polygons.foreach_set('use_smooth', self.fsmooth)
        for m in self.mats: me.materials.append(m)
        me.update()
        obj = bpy.data.objects.new(self.name, me); obj.location = self.origin
        scene.collection.objects.link(obj)
        return obj

# ───────────────────────────── model 1: hero power core ─────────────────────────────
def build_core(scene, M):
    A, rotor, beacon = Asm('HeroPowerCore'), Asm('CoreRotor', (0, 0, 1.65)), Asm('CoreBeacon', (0, 0, 3.0))
    zc = lambda z0, z1: T3(0, 0, (z0 + z1) / 2)
    # octagonal plinth z 0..0.48 with hazard skirt band
    A.add(prism(8, 1.40, 1.34, 0.30), M['steel'], zc(0, 0.30), 0.025)
    A.add(prism(8, 1.412, 1.412, 0.17), M['hazard'], zc(0.05, 0.22), 0.01, uv=1.5)
    A.add(prism(8, 1.16, 1.08, 0.18), M['steel'], zc(0.30, 0.48), 0.02)
    A.add(prism(24, 0.50, 0.42, 0.16), M['steel'], zc(0.48, 0.64), 0.012, smooth='side')       # lower stator socket
    A.add(prism(24, 0.42, 0.50, 0.16), M['steel'], zc(2.50, 2.66), 0.012, smooth='side')       # upper stator socket
    for k in range(8):                                                                         # plinth corner bolts
        A.add(prism(6, 0.04, 0.04, 0.035), M['dark'], polar(pi / 8 + k * pi / 4, 1.24, 0.315))
    th = atan2(0.16, 2.28)                                                                     # pylon inward lean
    for k in range(4):
        a, d = k * pi / 2, pi / 4 + k * pi / 2
        # bolted cable duct on the axis faces
        A.add(box(0.40, 0.28, 0.13), M['steel'], polar(a, 1.03, 0.365), 0.015)
        A.add(box(0.30, 0.20, 0.03), M['hazard'], polar(a, 1.03, 0.44), 0.006, uv=1.5)
        A.add(prism(12, 0.065, 0.065, 0.09), M['copper'], polar(a, 1.25, 0.375) @ RY(pi / 2), 0.008, smooth='side')
        for bx, by in ((-0.16, -0.11), (-0.16, 0.11), (0.16, -0.11), (0.16, 0.11)):
            A.add(prism(6, 0.02, 0.02, 0.02), M['dark'], polar(a, 1.03 + bx, 0.44) @ T3(0, by, 0))
        # recessed grated side panel z 0.50..1.01
        A.add(box(0.04, 0.84, 0.46), M['dark'], polar(a, 0.60, 0.755), 0.006)
        for z in (0.53, 0.98):
            A.add(box(0.09, 0.90, 0.06), M['steel'], polar(a, 0.63, z), 0.012)
        for z in (0.63, 0.71, 0.79, 0.87):
            A.add(box(0.03, 0.82, 0.045), M['steel'], polar(a, 0.635, z) @ RY(rad(25)), 0.005)
        # upper cross-brace z 2.08..2.60
        for z in (2.08, 2.60):
            A.add(box(0.06, 0.86, 0.06), M['steel'], polar(a, 0.52, z), 0.01)
        for s in (-1, 1):
            A.add(box(0.04, 0.94, 0.05), M['steel'], polar(a, 0.52 + 0.012 * s, 2.34) @ RX(s * rad(30)), 0.008)
        # angled armored buttress pylon z 0.42..2.70 on the diagonals
        P = polar(d, 0.78, 1.56) @ RY(-th)
        A.add(box(0.30, 0.42, 2.29), M['steel'], P, 0.03)
        A.add(box(0.40, 0.52, 0.14), M['steel'], polar(d, 0.84, 0.44), 0.02)
        A.add(box(0.05, 0.30, 1.30), M['steel'], P @ T3(0.165, 0, 0.15), 0.012)
        A.add(box(0.05, 0.32, 0.22), M['hazard'], P @ T3(0.165, 0, -0.78), 0.008, uv=1.5)
        for by in (-0.10, 0.10):
            for bz in (-0.40, 0.70):
                A.add(prism(6, 0.022, 0.022, 0.02), M['dark'], P @ T3(0.195, by, bz) @ RY(pi / 2))
    # armored octagonal roof exhaust cap z 2.65..2.98 + vent louvers + beacon collar
    A.add(prism(8, 1.02, 1.10, 0.13), M['steel'], zc(2.65, 2.78), 0.02)
    A.add(prism(8, 1.10, 0.80, 0.20), M['steel'], zc(2.78, 2.98), 0.02)
    A.add(prism(16, 0.30, 0.26, 0.06), M['steel'], zc(2.94, 3.00), 0.008, smooth='side')
    beta = atan2(0.2, 0.277)
    for k in range(8):
        for t in (0.25, 0.5, 0.75):
            r = 1.016 - 0.277 * t
            A.add(box(0.07, 0.828 * r * 0.72, 0.03), M['dark'],
                  polar(k * pi / 4, r + 0.006, 2.78 + 0.2 * t + 0.008) @ RY(beta), 0.005)
    # CoreRotor (pivot 0,0,1.65): plasma column, cyan coil rings, copper stator rings/hubs/bars
    rotor.add(prism(16, 0.11, 0.11, 1.80), M['core'], zc(0.75, 2.55), smooth='side')
    for z in (1.25, 1.45, 1.65, 1.85, 2.05):
        rotor.add(torus(0.34, 0.035, z), M['core'], smooth=True)
    for z, zh in ((1.05, 0.90), (2.25, 2.40)):
        rotor.add(torus(0.40, 0.05, z), M['copper'], smooth=True)
        rotor.add(prism(16, 0.20, 0.20, 0.08), M['copper'], zc(zh - 0.04, zh + 0.04), 0.01, smooth='side')
        for a in (0, pi / 2):
            rotor.add(box(0.80, 0.045, 0.045), M['copper'], RZ(a + pi / 4) @ T3(0, 0, z), 0.008)
    for k in range(4):
        rotor.add(box(0.05, 0.07, 1.20), M['copper'], polar(pi / 4 + k * pi / 2, 0.40, 1.65), 0.01)
    # CoreBeacon dome z 3.0..3.22 (pivot at its base centre)
    beacon.add(dome(0.20), M['beacon'], T3(0, 0, 3.0) @ Matrix.Diagonal((1, 1, 1.1, 1)), smooth=True)
    return [A.build(scene), rotor.build(scene), beacon.build(scene)]

# ───────────────────────────── model 2: defense barricade ─────────────────────────────
def build_barricade(scene, M):
    A = Asm('DefenseBarricade')
    # 3 riveted armor plates tilted back (top toward +Y), front faces -Y
    for cx, tilt in ((-0.90, 16.0), (0.0, 14.0), (0.90, 17.0)):
        t = rad(tilt)
        P = T3(cx, -0.36 + 0.56 * sin(t), 0.02 + 0.56 * cos(t)) @ RX(-t)
        A.add(box(0.92, 0.06, 1.12), M['steel'], P, 0.014)
        A.add(box(0.92, 0.03, 0.08), M['steel'], P @ T3(0, -0.045, 0.16), 0.008)               # stiffening rib
        A.add(box(0.94, 0.025, 0.22), M['hazard'], P @ T3(0, -0.043, -0.42), 0.006, uv=1.5)    # hazard skirt trim
        for rx in (-0.40, 0.0, 0.40):
            for rz in (-0.24, 0.50):
                A.add(prism(6, 0.024, 0.024, 0.022), M['dark'], P @ T3(rx, -0.04, rz) @ RX(pi / 2))
    A.add(box(3.20, 0.10, 0.10), M['steel'], T3(0, -0.44, 0.05), 0.015)                        # front ground beam
    A.add(box(2.90, 0.07, 0.07), M['steel'], T3(0, -0.06, 1.09), 0.012)                        # top crest rail
    # rear A-frame struts + ground skids + cross ties
    st = atan2(0.56, 0.92)
    for x in (-1.30, -0.45, 0.45, 1.30):
        A.add(box(0.07, 0.06, 1.08), M['steel'], T3(x, 0.22, 0.49) @ RX(st), 0.01)
        A.add(box(0.07, 0.90, 0.05), M['steel'], T3(x, 0.07, 0.025), 0.01)
        A.add(box(0.05, 0.44, 0.04), M['steel'], T3(x, 0.01, 0.50), 0.008)
        A.add(prism(6, 0.03, 0.03, 0.09), M['dark'], T3(x, 0.47, 0.07) @ RY(pi / 2))           # strut foot pin
    # ribbed concrete ballast blocks between struts + sandbags
    for x, w in ((-0.875, 0.68), (0.0, 0.72), (0.875, 0.68)):
        A.add(box(w, 0.42, 0.34), M['concrete'], T3(x, 0.29, 0.17), 0.03, uv=1.6)
        for i, (dx, dz) in enumerate(((-0.15, 0.405), (0.16, 0.405), (0.0, 0.535))):
            if i < 2 or x != 0.0:
                A.add(box(0.36, 0.30, 0.14), M['concrete'],
                      T3(x + dx, 0.29 + RND.uniform(-0.03, 0.03), dz) @ RZ(RND.uniform(-0.12, 0.12)), 0.05, uv=2.4, smooth=True, seg=3)
    # concertina razor wire along the crest z 1.05..1.32
    loops, per = 12, 14
    n = loops * per
    path = [(-1.34 + 2.68 * i / n, -0.05 + 0.13 * cos(i * 2 * pi / per), 1.185 + 0.13 * sin(i * 2 * pi / per)) for i in range(n + 1)]
    A.add(tube(path, 0.008, 5, False, ref=(1, 0, 0)), M['wire'], smooth=True)
    for i in range(1, n, 2):
        A.add(box(0.006, 0.055, 0.018), M['wire'], T3(*path[i]) @ RX(i * 2 * pi / per + pi / 2))
    # twin insulated stun-capacitor pylons with glowing orbs
    for x in (-1.45, 1.45):
        A.add(box(0.30, 0.34, 0.08), M['steel'], T3(x, 0, 0.04), 0.015)
        A.add(prism(12, 0.075, 0.062, 1.00), M['insul'], T3(x, 0, 0.58), 0.008, smooth='side')
        for z in (0.32, 0.52, 0.72, 0.92):
            A.add(prism(12, 0.115, 0.095, 0.04), M['insul'], T3(x, 0, z), 0.01, smooth='side')
        A.add(prism(12, 0.09, 0.07, 0.07), M['copper'], T3(x, 0, 1.115), 0.008, smooth='side')
        A.add(torus(0.085, 0.014, 1.10, 16, 6), M['copper'], T3(x, 0, 0), smooth=True)
        A.add(sphere(0.085), M['stun'], T3(x, 0, 1.235), smooth=True)
    return [A.build(scene)]

# ───────────────────────────── export ─────────────────────────────
def export(name, objs):
    for o in bpy.context.scene.objects: o.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(OUT, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=False,
                              use_selection=True, export_materials='EXPORT', export_texcoords=True, export_normals=True)
    lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
    for o in objs:
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo, hi = Vector(map(min, lo, w)), Vector(map(max, hi, w))
    size, tris = hi - lo, sum(len(p.vertices) - 2 for o in objs for p in o.data.polygons)
    print(f'[td] {name}.glb  {size.x:.2f}W x {size.y:.2f}D x {size.z:.2f}H m  z {lo.z:.2f}..{hi.z:.2f}  '
          f'{tris} tris  {os.path.getsize(path) / 1024:.0f} KB  objects: {[o.name for o in objs]}')


def main():
    os.makedirs(OUT, exist_ok=True)
    tex = make_textures()
    for name, builder in (('hero_power_core', build_core), ('defense_barricade', build_barricade)):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene
        objs = builder(scene, make_materials(tex))
        bpy.context.view_layer.update()
        export(name, objs)


if __name__ == '__main__':
    main()
