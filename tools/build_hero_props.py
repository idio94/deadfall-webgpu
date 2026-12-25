"""DEADFALL — Quarantine Sector 07 :: AAA hero prop builder (headless Blender 4.0.2).

    blender --background --python tools/build_hero_props.py

Builds 5 beveled hero props -> public/models/hero_props/*.glb. Everything is authored in Three.js
space (x right, y up, +z = prop front) and mapped to Blender via to_bl(tx, ty, tz) = (tx, -tz, ty).
Each prop rests on Y=0 and is centred on X/Z by construction.
"""
import math, os, random, sys
from math import atan2, cos, pi, radians as rad, sin

import bmesh
import bpy
from mathutils import Matrix
from PIL import Image, ImageDraw, ImageFont

TOOLS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, TOOLS)
from gun_common import MeshAssembly, create_gun_materials, reset_scene, to_bl  # noqa: E402

ROOT = os.path.dirname(TOOLS)
OUT = os.path.join(ROOT, 'public', 'models', 'hero_props')
TEX = os.path.join(ROOT, 'public', 'textures')
RUST = ((92, 48, 22), (58, 36, 20), (24, 20, 18))
MUD = ((70, 58, 40), (44, 38, 28), (20, 20, 18))

# ───────────────────────────── PIL textures (tools/_hero_*.jpg) ─────────────────────────────
def font(px):
    for f in ('DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'arialbd.ttf'):
        try: return ImageFont.truetype(f, px)
        except OSError: pass
    return ImageFont.load_default()

def label(d, cx, cy, text, px, fill, maxw=480):
    f = font(px)
    while px > 12 and d.textlength(text, font=f) > maxw: px -= 2; f = font(px)
    d.text((cx - d.textlength(text, font=f) / 2, cy - px * 0.6), text, font=f, fill=fill)

def weather(img, seed, tones, n=260):
    """Alpha-blended grime blotches, vertical drip streaks and fine bright scratches."""
    d, r = ImageDraw.Draw(img, 'RGBA'), random.Random(seed); W, H = img.size
    for _ in range(n):
        x, y, s = r.randrange(W), r.randrange(H), r.randint(3, 28)
        d.ellipse((x - s, y - s // 2, x + s, y + s // 2), fill=r.choice(tones) + (r.randint(10, 44),))
    for _ in range(n // 3):
        x, y = r.randrange(W), r.randrange(H)
        d.line((x, y, x + r.randint(-3, 3), y + r.randint(12, 90)), fill=r.choice(tones) + (r.randint(40, 110),), width=r.randint(1, 3))
        d.line((x, y, x + r.randint(-40, 40), y + r.randint(-6, 6)), fill=(200, 200, 195, r.randint(14, 50)), width=1)
    return img

def save(name, img):
    path = os.path.join(TOOLS, f'_hero_{name}.jpg'); img.convert('RGB').save(path, quality=90); return path

def surface(name, tint, tones, seed, photo=None, keep=0.4, n=260):
    """512px weathered surface: tint blended over a photographic base (when present) + grime."""
    img, src = Image.new('RGB', (512, 512), tint), os.path.join(TEX, photo) if photo else ''
    if os.path.isfile(src): img = Image.blend(img, Image.open(src).convert('RGB').resize((512, 512)), keep)
    return save(name, weather(img, seed, tones, n))

def make_textures():
    T = {'navy': surface('navy', (20, 25, 36), RUST + MUD, 1, 'gunmetal.jpg', .3),
         'white': surface('white', (198, 200, 196), RUST + MUD, 2, 'gunmetal.jpg', .12, 320),
         'olive': surface('olive', (72, 80, 48), MUD, 3, 'rust_metal.jpg', .22, 420),
         'char': surface('char', (24, 26, 30), ((8, 8, 9), (70, 40, 22)), 4, 'rust_metal.jpg', .25),
         'galv': surface('galv', (150, 156, 160), RUST, 5, 'gunmetal.jpg', .35, 160),
         'rubber': surface('rubber', (17, 17, 18), ((40, 38, 34), (6, 6, 6)), 6, None, 0, 300),
         'concrete': surface('concrete', (118, 116, 110), MUD + ((150, 148, 140),), 7, None, 0, 400)}
    img = Image.new('RGB', (512, 256), (206, 208, 204)); d = ImageDraw.Draw(img)            # door livery decal
    d.rectangle((0, 176, 512, 204), fill=(24, 42, 92)); d.rectangle((0, 210, 512, 218), fill=(196, 160, 40))
    label(d, 256, 78, 'METRO POLICE // 207', 46, (20, 30, 62)); label(d, 256, 136, 'TO PROTECT AND SERVE', 20, (60, 66, 84))
    T['livery'] = save('livery', weather(img, 21, RUST + MUD, 130))
    img = Image.new('RGB', (512, 384), (3, 16, 9)); d = ImageDraw.Draw(img); g, dim = (80, 255, 150), (36, 150, 86)  # terminal UI
    for y in range(0, 384, 4): d.line((0, y, 512, y), fill=(5, 26, 14))
    d.rectangle((10, 10, 501, 373), outline=g, width=3); d.rectangle((10, 10, 501, 66), fill=(12, 70, 38), outline=g, width=3)
    label(d, 256, 39, 'SECTOR 07 ARMORY // [TAB] OR [E]', 30, g, 470)
    for i, row in enumerate(('M9 SIDEARM ........ RDY', 'M4 CARBINE ........ RDY', 'M870 BREACHER ..... RDY', 'FRAG / FLARE ...... RDY')):
        label(d, 256, 118 + i * 44, row, 24, dim)
    d.rectangle((60, 300, 451, 352), outline=g, width=2); label(d, 256, 326, 'REQUISITION ONLINE', 28, g, 370)
    T['screen'] = save('screen', img)
    img = Image.new('RGB', (512, 256), (12, 66, 42)); d = ImageDraw.Draw(img); w = (226, 230, 220)  # highway sign
    d.rounded_rectangle((8, 8, 503, 247), 16, outline=w, width=6)
    label(d, 256, 70, 'SECTOR 07 //', 54, w); label(d, 256, 134, 'QUARANTINE ZONE', 50, w)
    d.rectangle((30, 184, 481, 226), fill=(204, 150, 30)); label(d, 256, 205, 'CHECKPOINT AHEAD - NO CIVILIAN ACCESS', 20, (20, 20, 16), 430)
    T['sign'] = save('sign', weather(img, 31, RUST + MUD, 110))
    return T

# ───────────────────────────── materials ─────────────────────────────
def pbr(name, tex=None, color=(.8, .8, .8), metal=0.0, rough=0.6, emit=None, power=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (*color, 1.0)
    b.inputs['Metallic'].default_value, b.inputs['Roughness'].default_value = metal, rough
    if tex and os.path.isfile(tex):
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(tex, check_existing=True)
        nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
        if emit == 'tex': nt.links.new(t.outputs['Color'], b.inputs['Emission Color'])
    if isinstance(emit, tuple): b.inputs['Emission Color'].default_value = (*emit, 1.0)
    b.inputs['Emission Strength'].default_value = power
    return m

def make_materials(T):
    G = create_gun_materials()                                                           # photographic gunmetal.jpg set
    glows = {'red': ((1, .05, .03), 2.0), 'blue': ((.05, .2, 1), 2.0), 'amber': ((1, .55, .05), 3.0), 'led': ((.15, 1.0, .45), 4.0),
             'lamp': ((.9, .9, .8), .5), 'tail': ((.8, .02, .02), .8)}
    return {'steel': G['parkerized'], 'bright': G['steel'], 'glass': G['glass_dark'], 'void': G['dark_cavity'], 'black': G['polymer'],
            'navy': pbr('Hero_PaintNavy', T['navy'], metal=.55, rough=.38), 'white': pbr('Hero_DoorWhite', T['white'], metal=.3, rough=.5),
            'olive': pbr('Hero_ArmorOlive', T['olive'], metal=.2, rough=.82), 'char': pbr('Hero_CharSlate', T['char'], metal=.2, rough=.95),
            'rust': pbr('Hero_RustMetal', os.path.join(TEX, 'rust_metal.jpg'), color=(.42, .2, .1), metal=.35, rough=.9),
            'galv': pbr('Hero_Galvanized', T['galv'], metal=.8, rough=.5), 'rubber': pbr('Hero_Rubber', T['rubber'], rough=.92),
            'concrete': pbr('Hero_Concrete', T['concrete'], rough=.9), 'livery': pbr('Hero_Livery', T['livery'], metal=.3, rough=.45),
            'screen': pbr('Hero_Terminal', T['screen'], rough=.25, emit='tex', power=2.4), 'sign': pbr('Hero_Sign', T['sign'], metal=.3, rough=.55),
            'lens_off': pbr('Hero_LensOff', color=(.03, .05, .04), rough=.2),
            **{k: pbr('Hero_Glow_' + k, color=c, rough=.25, emit=c, power=p) for k, (c, p) in glows.items()}}

# ───────────────────────────── mesh helpers (Three.js space, extend MeshAssembly) ─────────────────────────────
def bar(asm, mat, a, b, t):
    """Square-section bar of thickness t between two points (pillars, tubes, truss members)."""
    a, b = to_bl(*a), to_bl(*b); d = b - a
    M = Matrix.Translation((a + b) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4() @ Matrix.Diagonal((t, t, d.length, 1.0))
    res = bmesh.ops.create_cube(asm.bm, size=1.0, matrix=M)
    asm._tag_faces({f for v in res['verts'] for f in v.link_faces}, asm._mi(mat))

def hull(asm, mat, pts, w, w_top=None, y_lo=0.0, y_hi=1.0):
    """Extrude a closed (z, y) side silhouette across X; width lerps w -> w_top between y_lo and y_hi."""
    mi, L, R, n = asm._mi(mat), [], [], len(pts)
    for z, y in pts:
        hw = 0.5 * (w + ((w if w_top is None else w_top) - w) * min(1.0, max(0.0, (y - y_lo) / (y_hi - y_lo))))
        L.append(asm.bm.verts.new(to_bl(-hw, y, z))); R.append(asm.bm.verts.new(to_bl(hw, y, z)))
    faces = [asm.bm.faces.new((L[i], L[(i + 1) % n], R[(i + 1) % n], R[i])) for i in range(n)]
    for f in faces + [asm.bm.faces.new(L), asm.bm.faces.new(R[::-1])]: f.material_index = mi

def lathe_x(asm, mat, prof, cx, cy, cz, side=1, seg=28):
    """Revolve an (radius, x-offset) profile about the X axis; radius 0 collapses to a pole."""
    mi = asm._mi(mat)
    rings = [[asm.bm.verts.new(to_bl(cx + side * dx, cy + r * cos(2 * pi * i / seg), cz + r * sin(2 * pi * i / seg)))
              for i in range(seg if r > 1e-6 else 1)] for r, dx in prof]
    for A, B in zip(rings, rings[1:]):
        for i in range(seg):
            vs = list(dict.fromkeys((A[i % len(A)], A[(i + 1) % len(A)], B[(i + 1) % len(B)], B[i % len(B)])))
            if len(vs) > 2: asm.bm.faces.new(vs).material_index = mi

def decal(scene, name, mat, c, u, v):
    """0..1-UV textured quad: centre c, half-extent vectors u (texture right) and v (texture up); faces u x v."""
    c, u, v = (to_bl(*p) for p in (c, u, v)); me = bpy.data.meshes.new(name)
    me.from_pydata([c - u - v, c + u - v, c + u + v, c - u + v], [], [(0, 1, 2, 3)])
    uvs = me.uv_layers.new(name='UVMap')
    for i, uv in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))): uvs.data[i].uv = uv
    me.materials.append(mat); me.update()
    scene.collection.objects.link(bpy.data.objects.new(name, me))

def arc(zc, yc, r, ymin, n=10):
    """Wheel-arch (z, y) points running front -> rear over the top, clipped at height ymin."""
    t0 = math.asin((ymin - yc) / r)
    return [(zc + r * cos(t0 + (pi - 2 * t0) * i / n), yc + r * sin(t0 + (pi - 2 * t0) * i / n)) for i in range(n + 1)]

def wheel(asm, M, x, z, R, w, side, lugs=20):
    """Wide treaded tyre + recessed dark alloy rim; outer face points along side*X; tread lugs touch Y=0."""
    c, rt = w / 2, R - .014
    lathe_x(asm, M['rubber'], [(0, -c), (rt - .04, -c), (rt, .04 - c), (rt, c - .04), (rt - .04, c), (R * .67, c), (R * .67, c - .1), (0, c - .1)], x, R, z, side)
    lathe_x(asm, M['steel'], [(0, c - .03), (R * .15, c - .03), (R * .2, c - .075), (R * .5, c - .075), (R * .58, c - .015), (R * .655, c - .015), (R * .655, c - .1)], x, R, z, side)
    for i in range(5):                                                                   # alloy spokes inside the dish
        a = 2 * pi * i / 5 + .3
        asm.box(M['steel'], .03, R * .44, R * .11, x + side * (c - .055), R + R * .33 * cos(a), z + R * .33 * sin(a), rx=a)
    for i in range(lugs):                                                                # lug i = lugs/2 points straight down
        a = 2 * pi * i / lugs
        asm.box(M['rubber'], w * .92, .03, R * .16, x, R + (R - .015) * cos(a), z + (R - .015) * sin(a), rx=a)

def car_shell(asm, M, L, W, H, R, paint, cabin, trim, tw=.25, zo=0.0):
    """Shared sculpted sedan: arched body, tumblehome greenhouse, A/B/C pillars, roof, flares, bumpers, 4 wheels."""
    h, yb, belt = L / 2, .2, .62 * H; f, b = zo + h, zo - h
    zf, zr, zA, zC, wc = f - .95, b + 1.0, f - 1.5, b + .72, W - .1; wt = wc * .83; zm = (zA + zC) / 2
    body = [(f - .05, yb + .1), (f - .3, yb)] + arc(zf, R, R + .07, yb) + arc(zr, R, R + .07, yb) + [
        (b + .22, yb), (b, yb + .14), (b, .5 * H), (b + .07, .6 * H), (zC, .63 * H), (zA, belt),      # trunk deck -> cowl
        (f - .6, .585 * H), (f - .14, .5 * H), (f, .41 * H), (f, yb + .22)]                           # sloped hood -> nose
    hull(asm, paint, body, W - .04)
    asm.box(M['void'], W - 2 * tw - .12, belt - yb - .08, L - .6, 0, (belt + yb) / 2, zo)             # recessed wheel-well liner
    for zc in (zf, zr): hull(asm, paint, arc(zc, R, R + .12, yb + .03) + arc(zc, R, R + .06, yb + .03)[::-1], W)  # flared fenders
    hull(asm, cabin, [(zA, belt - .02), (zA - .72, H - .03), (zC + .62, H - .03), (zC, belt - .02)], wc, wt, belt - .02, H - .03)
    hull(asm, paint, [(zA - .64, H - .07), (zA - .95, H - .012), (zm, H), (zC + .8, H - .012), (zC + .54, H - .07)], wt + .05)
    for s in (-1, 1):
        lo, hi = s * (W / 2 - .06), s * wt / 2
        bar(asm, paint, (lo, belt, zA - .03), (hi, H - .05, zA - .72), .075)                          # A pillar
        bar(asm, paint, (lo, belt, zm), (hi, H - .05, zm), .07)                                       # B pillar
        bar(asm, paint, (lo, belt, zC + .03), (hi, H - .05, zC + .62), .085)                          # C pillar
        asm.box(trim, W, .18, .2, 0, yb + .13, zo + s * (h - .1))                                     # bumpers
        for z in (zf, zr): wheel(asm, M, s * (W / 2 - tw / 2 - .03), z, R, tw, s)
    return f, b, zA, zm, belt, yb

# ───────────────────────────── hero props ─────────────────────────────
def build_cruiser(asm, M, scene):
    L, W, H, N, S = 4.73, 1.92, 1.40, M['navy'], M['steel']       # +0.12 push bar = 4.85 long, +0.12 lightbar = 1.52 tall
    f, b, zA, zm, belt, yb = car_shell(asm, M, L, W, H, .35, N, M['glass'], N, zo=-.06)
    p, yc = f + .09, (yb + belt) / 2 + .04
    asm.box(M['void'], W * .46, .12, .05, 0, .49, f - .005)                                           # recessed grille
    for y in (.425, .47, .51, .555): asm.box(S, W * .5, .02, .07, 0, y, f - .005)
    asm.box(M['galv'], .32, .13, .03, 0, .5, b)
    for s in (-1, 1):
        asm.box(M['lamp'], .34, .1, .05, s * .7, .5, f - .005); asm.box(M['tail'], .42, .11, .05, s * .66, .6, b + .005)
        asm.box(N, .18, .11, .07, s * (W / 2 + .06), belt + .06, zA - .12)                            # mirrors
        bar(asm, S, (s * .36, .22, p), (s * .36, .86, p), .06)                                        # welded push bar
        bar(asm, S, (s * .56, .58, p), (s * .84, .58, f - .02), .05); bar(asm, S, (s * .36, .34, p), (s * .36, .34, f - .06), .05)
        asm.box(M['red' if s > 0 else 'blue'], .5, .1, .26, s * .31, H + .07, zm)                     # emissive lightbar domes
    for y in (.34, .58, .84): bar(asm, S, (-.56, y, p), (.56, y, p), .05)
    asm.box(S, 1.16, .05, .3, 0, H + .02, zm); asm.box(S, .14, .09, .28, 0, H + .07, zm)

    def door(zh, ln, s, a=0.0):                         # hinged at its front edge; a = outward swing angle
        d, n = (s * sin(a), -cos(a)), (s * cos(a), sin(a)); cx, cz = s * (W / 2 - .02) + d[0] * ln / 2, zh + d[1] * ln / 2
        asm.box(M['white'], .05, .52, ln, cx, yc, cz, ry=-s * a)
        asm.box(S, .03, .03, .14, cx + d[0] * (ln / 2 - .12) + n[0] * .04, yc + .19, cz + d[1] * (ln / 2 - .12) + n[1] * .04, ry=-s * a)
        if a: asm.box(M['glass'], .03, .38, ln - .1, cx, yc + .46, cz, ry=-s * a)
        k = s * (ln / 2 - .03)
        decal(scene, 'livery', M['livery'], (cx + n[0] * .03, yc, cz + n[1] * .03), (d[0] * k, 0, d[1] * k), (0, .23, 0))
    for s in (-1, 1):
        door(zA - .1, .98, s, rad(32) if s > 0 else 0.0)                                              # +X = front-left driver door ajar
        door(zA - 1.1, .76, s)
    asm.box(M['void'], .02, .5, .94, W / 2 - .02, yc, zA - .59)                                       # dark opening behind ajar door

def build_mrap(asm, M, scene):
    A, S, R, tw = M['olive'], M['steel'], .56, .42
    hull(asm, A, [(2.55, 1.15), (2.55, 1.6), (2.4, 1.72), (1.0, 1.78), (-2.4, 1.78), (-2.4, 1.15)], 2.3)   # hood + armoured tub
    hull(asm, A, [(1.0, 1.76), (.62, 2.15), (-2.2, 2.15), (-2.4, 1.76)], 2.3, 2.02, 1.76, 2.15)            # sloped cab + troop bay
    asm.box(S, 1.5, .5, 4.9, 0, .85, 0)
    for zc in (-1.75, 1.75): hull(asm, A, arc(zc, R, R + .2, R + .1) + arc(zc, R, R + .12, R + .1)[::-1], 2.42)
    for s in (-1, 1):
        asm.box(A, 1.2, .06, 3.9, s * .56, .8, -.1, rz=s * rad(16))                                   # V-hull blast plates
        for z in (-1.75, 1.75): wheel(asm, M, s * (1.225 - tw / 2), z, R, tw, s, lugs=24)
        bar(asm, S, (s * .5, .9, 2.77), (s * .5, 1.78, 2.77), .06); bar(asm, S, (s * .85, 1.42, 2.77), (s * 1.1, 1.42, 2.6), .06)
        asm.cyl_x(S, .07, .05, s * .7, .9, 2.73); asm.box(M['lamp'], .3, .2, .05, s * .85, 1.42, 2.555)  # tow shackles, headlights
        for i in range(5): asm.box(S, .55, .05, .06, s * .5, 1.735 + i * .008, 2.25 - i * .18)        # hood louvers
        asm.box(M['glass'], .08, .28, .55, s * 1.08, 1.95, .2); asm.box(M['glass'], .08, .2, .4, s * 1.08, 1.96, -1.1)
        asm.box(A, .05, .5, .85, s * 1.165, 1.45, .2)                                                 # bolt-on door armour
        asm.box(S, .24, .05, 1.5, s * 1.105, .72, 0)                                                  # side armour steps
        for z in (-.6, .6): bar(asm, S, (s * 1.1, .72, z), (s * .75, 1.0, z), .05)
        asm.box(A, .05, .3, .5, s * .56, 2.4, -.2, ry=s * rad(25))                                    # turret shield wings
    asm.box(S, 2.3, .3, .2, 0, 1.0, 2.66); asm.box(S, 2.3, .22, .16, 0, 1.0, -2.4); asm.box(S, .9, .75, .04, -.6, 1.6, -2.4)
    for y in (1.12, 1.42, 1.75): bar(asm, S, (-.85, y, 2.77), (.85, y, 2.77), .06)                    # steel bullbar rails
    sl = atan2(.38, .37); sy, sz, ny, nz = cos(sl), -sin(sl), sin(sl), cos(sl)                        # raked windshield frame axes
    asm.box(S, 1.96, .5, .03, 0, 1.965 + ny * .005, .81 + nz * .005, rx=-sl)
    for s in (-1, 1): asm.box(M['glass'], .86, .36, .04, s * .47, 1.965 + ny * .02, .81 + nz * .02, rx=-sl)
    asm.box(S, .08, .46, .07, 0, 1.965 + ny * .02, .81 + nz * .02, rx=-sl)
    asm.box(A, 2.0, .03, .22, 0, 1.965 + sy * .27 + ny * .1, .81 + sz * .27 + nz * .1, rx=-sl)        # armoured visor
    asm.cyl_y(S, .62, .1, 0, 2.2, -.5, seg=28); asm.cyl_y(A, .46, .14, 0, 2.22, -.5, seg=28)          # turret ring + hatch
    asm.box(A, 1.0, .3, .05, 0, 2.4, .05); asm.cyl_z(S, .03, 1.1, 0, 2.4, .2, seg=12)                 # ballistic shield + gun
    asm.cyl_z(M['rubber'], R, .3, .45, 1.62, -2.62, seg=28); asm.cyl_z(S, R * .6, .32, .45, 1.62, -2.62)  # rear spare
    asm.cyl_z(S, .08, .36, .45, 1.62, -2.62, seg=12); asm.box(S, .3, .3, .1, .45, 1.62, -2.44)

def build_burnt_sedan(asm, M, scene):
    L, W, H, C, Ru = 4.6, 1.86, 1.42, M['char'], M['rust']
    f, b, zA, zm, belt, yb = car_shell(asm, M, L, W, H, .33, Ru, C, Ru, tw=.22)
    for s in (-1, 1):
        asm.box(Ru, W * .47, .03, 1.2, s * W * .238, belt + .015 + .62 * sin(rad(4)), zA - .03 + .62 * cos(rad(4)), rx=rad(-4), rz=s * rad(3))  # buckled hood
        asm.box(C, .32, .11, .05, s * .66, .5, f - .005)                                              # empty lamp sockets
        asm.box(C, .04, .5, .95, s * (W / 2 - .02), .59, zA - .6)                                     # scorched slate door skins
        asm.box(C, .04, .5, .72, s * (W / 2 - .02), .59, zA - 1.47, ry=s * rad(2.5))
    asm.box(C, W * .5, .13, .05, 0, .5, f - .005)
    sl = atan2(.72, H - .03 - belt)                                                                   # shattered windshield shards
    for x, t, w, tilt in ((-.55, .12, .34, .2), (.1, .09, .26, -.3), (.6, .15, .3, .15)):
        asm.box(M['glass'], w, t * 2, .012, x, belt + t * cos(sl) + .02 * sin(sl), zA - t * sin(sl) + .02 * cos(sl), rx=-sl, rz=tilt)

def build_armory(asm, M, scene):
    A, S, t = M['olive'], M['steel'], rad(8)
    asm.box(S, 2.2, .05, 1.1, 0, .115, 0)                                                             # steel pallet base
    for x in (-1.0, 0, 1.0): asm.box(S, .18, .09, 1.1, x, .045, 0)
    asm.box(A, 2.1, .08, 1.0, 0, .18, 0); asm.box(A, 2.1, 1.62, .08, 0, 1.03, -.46); asm.box(A, 2.1, .06, 1.0, 0, 1.87, 0)  # cabinet frame
    asm.box(A, .06, 1.62, .9, -.2, 1.03, -.02); asm.box(S, 2.1, .14, .04, 0, 1.78, .48)
    for s in (-1, 1):
        asm.box(A, .08, 1.62, 1.0, s * 1.01, 1.03, 0)
        for z in (-.45, .45): bar(asm, S, (s * 1.0, 1.88, z), (s * 1.0, 2.035 + z * math.tan(t), z), .06)
    asm.box(A, 2.2, .07, 1.08, 0, 2.035, 0, rx=-t)                                                    # open ballistic canopy
    asm.box(S, 2.2, .12, .04, 0, 2.067, .51, rx=-t)
    asm.box(M['led'], 1.7, .03, .07, 0, 2.035, .36, rx=-t)                                            # emerald LED light bar
    asm.box(S, .7, .9, .4, -.6, .67, .25)                                                             # terminal console
    a = rad(22); asm.box(S, .72, .52, .09, -.6, 1.36, .36, rx=-a)
    decal(scene, 'terminal_screen', M['screen'], (-.6, 1.36 + .05 * sin(a), .36 + .05 * cos(a)), (.32, 0, 0), (0, .22 * cos(a), -.22 * sin(a)))
    asm.box(M['led'], .05, .02, .02, -.3, 1.36 - .24 * cos(a) + .05 * sin(a), .36 + .24 * sin(a) + .05 * cos(a), rx=-a)
    asm.box(S, 1.1, .04, .85, .4, .78, .02)
    for y in (1.1, 1.5): asm.box(S, 1.1, .06, .05, .4, y, -.4)                                        # rack rails
    for x in (0, .26, .52, .78):                                                                      # racked rifle silhouettes
        for mat, w, ln, d, up, fwd in ((M['black'], .045, .3, .14, .15, 0), (S, .05, .34, .11, .46, 0), (S, .035, .08, .17, .42, .12),
                                       (M['black'], .05, .28, .07, .76, 0), (S, .025, .14, .025, .95, 0)):
            asm.box(mat, w, ln, d, x, .8 + up * cos(t), -.25 - up * sin(t) + fwd, rx=-t)
    for x, y in ((0, .32), (.34, .32), (.68, .32), (.17, .55)):                                       # olive ammo cans
        asm.box(A, .3, .2, .17, x, y, .12); asm.box(S, .31, .03, .18, x, y + .11, .12)

def build_gantry(asm, M, scene):
    G, S, n, x0, yb, yt = M['galv'], M['steel'], 12, -7.4, 5.635, 6.265; dx = -2 * x0 / n
    for s in (-1, 1):                                                                                 # flanged H-columns on plinths
        x = s * 7.4
        asm.box(M['concrete'], .7, .5, .9, s * 7.15, .25, 0); asm.box(G, .36, .04, .6, s * 7.32, .52, 0)
        asm.box(G, .02, 5.86, .34, x, 3.47, 0); asm.box(G, .2, .03, .4, x, 6.385, 0)
        for z in (-1, 1):
            asm.box(G, .2, 5.86, .025, x, 3.47, z * .17)
            for ox in (-.13, .13): asm.cyl_y(S, .02, .08, s * 7.32 + ox, .58, z * .25, seg=8)         # anchor bolts
    for z in (-.25, .25):                                                                             # triangulated lattice truss
        for y in (yb, yt): bar(asm, G, (x0, y, z), (-x0, y, z), .07)
        for i in range(n): bar(asm, G, (x0 + i * dx, yt if i % 2 else yb, z), (x0 + (i + 1) * dx, yb if i % 2 else yt, z), .045)
    for i in range(n + 1):
        x = x0 + i * dx
        for z in (-.25, .25): bar(asm, G, (x, yb, z), (x, yt, z), .045)
        for y in (yb, yt): bar(asm, G, (x, y, -.25), (x, y, .25), .045)
        if i < n: bar(asm, G, (x, yt, -.25 if i % 2 else .25), (x + dx, yt, .25 if i % 2 else -.25), .04)
    for x, lit in ((-5.0, 'red'), (-2.2, 'amber'), (.6, 'red')):                                      # hanging hooded signal heads
        asm.box(S, .1, .06, .6, x, yb, 0); bar(asm, S, (x, yb, 0), (x, 5.15, 0), .08)
        asm.box(M['black'], .56, 1.3, .03, x, 4.62, -.1); asm.box(M['black'], .36, 1.1, .26, x, 4.62, .04)
        for k, c in enumerate(('red', 'amber', 'green')):
            y = 4.97 - k * .35
            asm.cyl_z(M[c] if c == lit else M['lens_off'], .1, .04, x, y, .18, seg=20)
            asm.box(M['black'], .3, .02, .2, x, y + .125, .27)
            for s in (-1, 1): asm.box(M['black'], .02, .12, .2, x + s * .14, y + .07, .27)
    asm.box(G, 3.7, 1.9, .05, 4.2, 5.4, .34)                                                          # highway sign board
    decal(scene, 'sign_face', M['sign'], (4.2, 5.4, .37), (1.8, 0, 0), (0, .9, 0))
    for x in (2.9, 4.2, 5.5): bar(asm, G, (x, 4.5, .29), (x, 6.3, .29), .05)

# ───────────────────────────── export ─────────────────────────────
def export(scene, name):
    """Snap the prop base to Blender Z=0 (Three.js Y=0), report its Three.js bounds and write the GLB."""
    obs = [o for o in scene.objects if o.type == 'MESH']
    co = [v.co for o in obs for v in o.data.vertices]
    lo, hi = [min(c[i] for c in co) for i in range(3)], [max(c[i] for c in co) for i in range(3)]
    for o in obs: o.data.transform(Matrix.Translation((0, 0, -lo[2]))); o.data.update()
    path = os.path.join(OUT, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_normals=True,
                              export_texcoords=True, export_materials='EXPORT')
    print(f'[hero_props] {name}.glb  three.js size X={hi[0] - lo[0]:.2f} Y={hi[2] - lo[2]:.2f} Z={hi[1] - lo[1]:.2f}  base offset {lo[2]:+.3f}')

def main():
    os.makedirs(OUT, exist_ok=True)
    T = make_textures()
    for name, build, bevel in (('hero_police_cruiser', build_cruiser, .012), ('hero_mrap_convoy', build_mrap, .016),
                               ('hero_burnt_sedan', build_burnt_sedan, .012), ('hero_armory_station', build_armory, .01),
                               ('hero_traffic_gantry', build_gantry, .008)):
        scene = reset_scene()                                                                         # factory-empty scene per prop
        M = make_materials(T); asm = MeshAssembly(name)
        build(asm, M, scene)
        asm.finalize(scene, bevel_width=bevel, bevel_segments=2, uv_scale=.8)
        export(scene, name)
    print('[hero_props] done ->', OUT)

main()
