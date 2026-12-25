"""
DEADFALL — Quarantine Sector 07 (EXPANDED 80m x 80m district)
Headless Blender 4.0.2 shell builder + unified 2048px Cycles GI / AO lightmap baker.
Run:  blender -b -P tools/bake_sector07_expanded.py

Coordinates: Three.js (tx, ty, tz) <-> Blender (tx, -tz, ty); glTF export uses export_yup=True.
Outputs:
  public/models/sector07_shell.glb         shell (UV0 = world-tiled PBR, UV1 = packed lightmap atlas)
  public/textures/sector07_lightmap.jpg    shell UV1 diffuse direct+indirect (32 spp)
  public/textures/sector07_ao.jpg          shell UV1 ambient occlusion (20 spp)
  public/textures/sector07_ground_gi.jpg   planar ground [-42..42] XZ GI (32 spp)
  public/textures/sector07_ground_ao.jpg   planar ground [-42..42] XZ contact AO (20 spp)
  tools/preview_sector07_cycles.png        960x540 beauty preview with hero props (24 spp)
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
# Shared, arena-size-independent helpers (bake_sector07.py is import-safe: main() is guarded).
from bake_sector07 import to_bl, make_mat, add_box_bm, build_box_uvs, configure_cycles, bake_object_map

HDR_PATH = os.path.join(ROOT, "public/textures/industrial_sunset_02_puresky_2k.hdr")
HERO_DIR = os.path.join(ROOT, "public/models/hero_props")
OUT_GLB = os.path.join(ROOT, "public/models/sector07_shell.glb")
OUT_TEX = os.path.join(ROOT, "public/textures")
OUT_PREVIEW = os.path.join(ROOT, "tools/preview_sector07_cycles.png")

ARENA, FRONT, SW_IN, ROAD_HALF = 38.0, 40.0, 35.5, 42.0
POLY_MIN, POLY_MAX = 16000, 22000
MAP_SIZE, ARCH_SEGS, GROUND_H = 2048, 32, 4.6

# name, base rgb, roughness, emission strength (0 = none)
MAT_DEFS = [
    ("mat_overpass",   (0.28, 0.29, 0.30), 0.80, 0.0),
    ("mat_concrete",   (0.38, 0.38, 0.37), 0.78, 0.0),
    ("mat_brick",      (0.32, 0.21, 0.18), 0.88, 0.0),
    ("mat_sidewalk",   (0.40, 0.40, 0.39), 0.74, 0.0),
    ("mat_recess",     (0.05, 0.06, 0.08), 0.25, 0.0),
    ("mat_neon_amber", (1.00, 0.55, 0.12), 0.40, 12.0),
    ("mat_neon_red",   (1.00, 0.07, 0.05), 0.40, 12.0),
    ("mat_neon_cyan",  (0.08, 0.85, 0.90), 0.40, 12.0),
]
M = {name: i for i, (name, _, _, _) in enumerate(MAT_DEFS)}

# Temporary Cycles shadow/bounce blockers: (glb name, three x, three z, rotation.y)
HERO_PLACEMENTS = [
    ("hero_police_cruiser", -8.5, -9.5, 0.38), ("hero_mrap_convoy", 11.5, -14.0, -0.42),
    ("hero_burnt_sedan", -14.0, 12.5, 1.18), ("hero_burnt_sedan", 15.5, 16.0, -0.85),
    ("hero_armory_station", 14.5, 2.5, -1.57), ("hero_traffic_gantry", 0.0, -2.5, 0.0),
]


def make_materials():
    mats = []
    for name, rgb, rough, emit in MAT_DEFS:
        mat = make_mat(name, rgb, rough)
        if emit > 0.0:
            bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            bsdf.inputs["Emission Color"].default_value = (*rgb, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emit
        mats.append(mat)
    return mats


def add_point(name, pos_three, color, energy, radius=0.5):
    ld = bpy.data.lights.new(name, type="POINT")
    ld.color, ld.energy, ld.shadow_soft_size = color, energy, radius
    lo = bpy.data.objects.new(name, ld)
    lo.location = to_bl(*pos_three)
    bpy.context.collection.objects.link(lo)


def sweep_arch(bm, cx, rx, spring, rise, section, mat):
    """Sweep a closed section [(radial offset, three z)] along a true half-ellipse; shared verts, capped feet."""
    prev, n = None, len(section)
    for i in range(ARCH_SEGS + 1):
        t = math.pi * (1.0 - i / ARCH_SEGS)
        cur = [bm.verts.new(to_bl(cx + math.cos(t) * (rx + dr), spring + math.sin(t) * (rise + dr), z)) for dr, z in section]
        quads = [(prev[k], cur[k], cur[(k + 1) % n], prev[(k + 1) % n]) for k in range(n)] if prev else []
        if i in (0, ARCH_SEGS):
            quads.append(cur)
        for q in quads:
            bm.faces.new(q).material_index = mat
        prev = cur


def build_viaduct(bm):
    """Grand 3-arch brutalist viaduct: Three.js X -42..42, Z -42.5..-33.0, deck top 10.6m."""
    over, conc, dark = M["mat_overpass"], M["mat_concrete"], M["mat_recess"]
    zf, zb, deck, spring, rise = -33.0, -42.5, 10.6, 4.4, 4.2
    zm, depth = (zf + zb) * 0.5, zf - zb
    B = lambda c, s, m, bevel=0.0: add_box_bm(bm, c, s, m, bevel=bevel)

    for px, pw in ((-40.2, 3.6), (-13.6, 3.4), (13.6, 3.4), (40.2, 3.6)):
        B((px, spring * 0.5, zm), (pw, spring, depth), over, 0.08)                      # sealed lower shaft
        B((px, (spring + deck - 0.7) * 0.5, zm), (pw, deck - 0.7 - spring, depth), over)  # upper shaft flush with spandrels
        B((px, 0.45, zm), (pw + 0.6, 0.9, depth + 0.6), conc, 0.06)                     # plinth
        B((px, spring + 0.2, zm), (pw + 0.5, 0.55, depth + 0.4), conc, 0.06)            # beveled capital
        B((px, 2.55, zf + 0.12), (pw * 0.5, 3.3, 0.24), conc, 0.03)                     # pilaster relief
        sx = px + (1.25 if px < 0 else -1.25)                                           # scupper drain downpipe
        B((sx, 9.55, zf + 0.26), (0.40, 0.36, 0.40), conc)
        B((sx, 5.2, zf + 0.28), (0.15, 8.4, 0.15), dark)
        B((sx, 1.0, zf + 0.44), (0.15, 0.15, 0.46), dark)

    for a, b in ((-38.4, -15.3), (-11.9, 11.9), (15.3, 38.4)):
        cx, rx, prev = (a + b) * 0.5, (b - a) * 0.5, None
        for i in range(ARCH_SEGS + 1):  # smooth vaulted intrados + flat front/back spandrels (shared verts)
            t = math.pi * (1.0 - i / ARCH_SEGS)
            x, y = cx + math.cos(t) * rx, spring + math.sin(t) * rise
            cur = [bm.verts.new(to_bl(*p)) for p in ((x, y, zf), (x, deck, zf), (x, deck, zb), (x, y, zb))]
            if prev:
                for k, smooth in ((0, False), (2, False), (3, True)):
                    f = bm.faces.new((prev[k], cur[k], cur[(k + 1) % 4], prev[(k + 1) % 4]))
                    f.material_index, f.smooth = over, smooth
            prev = cur
        # Protruding chamfered archivolt ring, feet buried in the capitals
        ring = [(-0.05, zf - 0.02), (-0.05, zf + 0.12), (-0.01, zf + 0.16), (0.30, zf + 0.16), (0.34, zf + 0.12), (0.34, zf - 0.02)]
        sweep_arch(bm, cx, rx, spring + 0.02, rise, ring, conc)

    B((0.0, deck - 0.35, zm), (84.0, 0.9, depth + 0.5), over, 0.06)                 # box-girder deck + fascia
    B((0.0, deck - 0.95, zf + 0.10), (84.0, 0.26, 0.26), conc, 0.03)                # fascia string course
    for gx in range(-40, 41, 4):                                                    # Jersey parapet blocks
        B((gx, deck + 0.24, zf + 0.12), (3.7, 0.28, 0.80), conc)
        B((gx, deck + 0.80, zf + 0.12), (3.7, 0.90, 0.50), over, 0.06)
    B((0.0, 1.9, zb + 0.9), (84.0, 3.8, 1.2), conc, 0.05)                           # rear blast wall (arches stay open above)
    for bx in (-32.0, -21.0, -6.0, 6.0, 21.0, 32.0):
        B((bx, 1.5, zb + 1.75), (0.7, 3.0, 0.6), over, 0.04)


def build_block(bm, side, along, width, floors, total_h, brick, canopy, k):
    """Multi-story facade block: piers, recessed bays, sills/lintels, shutters, cornice, rooftop plant."""
    wall = M["mat_brick"] if brick else M["mat_concrete"]
    trim = M["mat_concrete"] if brick else M["mat_overpass"]
    dark = M["mat_recess"]
    rot = {"E": -math.pi / 2, "W": math.pi / 2, "S": math.pi}[side]
    ox, oz = {"E": (FRONT, along), "W": (-FRONT, along), "S": (along, FRONT)}[side]
    c, s = math.cos(rot), math.sin(rot)

    def P(lx, ly, lz, sx, sy, sz, m, bevel=0.0):  # local +X along street, +Y up, +Z out toward street
        add_box_bm(bm, (ox + lx * c + lz * s, ly, oz - lx * s + lz * c), (sx, sy, sz), m, rot, bevel)

    roof, fh = total_h - 0.6, (total_h - GROUND_H - 1.2) / (floors - 1)
    bays = max(2, int(round(width / 3.2)))
    bay_w, pier_w = width / bays, 0.72
    open_w = bay_w - pier_w
    P(0.0, roof * 0.5, -3.63, width, roof, 6.5, wall, 0.04)                          # backing core
    for i in range(bays + 1):
        px, pw = -width * 0.5 + i * bay_w, pier_w * (1.25 if i in (0, bays) else 1.0)
        P(px, total_h * 0.5 - 0.3, -0.18, pw, total_h - 0.6, 0.46, wall)             # structural pier
        P(px, total_h * 0.5 - 0.3, 0.08, pw * 0.48, total_h - 0.9, 0.16, trim, 0.02)  # stone pilaster
    P(0.0, 0.35, -0.05, width + 0.12, 0.7, 0.62, trim, 0.03)                         # plinth
    P(0.0, GROUND_H - 0.3, -0.04, width + 0.18, 0.6, 0.66, trim, 0.03)               # storefront fascia beam

    for i in range(bays):
        bx = -width * 0.5 + (i + 0.5) * bay_w
        P(bx, 2.2, -0.36, open_w + 0.06, 3.3, 0.08, dark)                            # dark storefront recess
        P(bx, 2.2, -0.14, 0.12, 3.2, 0.16, trim)                                     # mullion
        if i == bays // 2:                                                           # cantilevered entry canopy + fins
            P(bx, 3.55, 0.75, open_w + 0.7, 0.2, 1.6, trim, 0.03)
            for fs in (-1.0, 1.0):
                P(bx + fs * (open_w * 0.5 + 0.2), 3.2, 0.45, 0.14, 0.5, 0.9, trim)
        else:                                                                        # roll-down shutter
            P(bx, 2.05, -0.29, open_w, 2.7, 0.05, trim)
            for ry in (1.4, 2.5):
                P(bx, ry, -0.255, open_w, 0.06, 0.03, trim)
            P(bx, 3.6, -0.24, open_w, 0.3, 0.16, trim)
    if canopy:                                                                       # metal storefront awning + tie fascia
        P(0.0, GROUND_H - 0.72, 0.95, width * 0.9, 0.14, 1.9, dark, 0.03)
        P(0.0, GROUND_H - 0.80, 1.86, width * 0.9, 0.30, 0.08, trim)

    win_h = fh - 1.6
    for f in range(1, floors):
        base = GROUND_H + (f - 1) * fh
        win_cy = base + 1.0 + win_h * 0.5
        P(0.0, base + 0.5, -0.18, width, 1.0, 0.42, wall)                            # spandrels below / above
        P(0.0, base + fh - 0.3, -0.18, width, 0.6, 0.42, wall)
        for i in range(bays):
            bx = -width * 0.5 + (i + 0.5) * bay_w
            P(bx, win_cy, -0.36, open_w + 0.04, win_h + 0.04, 0.08, dark)            # recessed glazing
            P(bx, win_cy, -0.26, 0.08, win_h, 0.08, trim)                            # sash bars
            P(bx, win_cy + 0.15, -0.26, open_w, 0.08, 0.08, trim)
            P(bx, win_cy - win_h * 0.5 - 0.06, 0.08, open_w + 0.26, 0.14, 0.34, trim)  # sill
            P(bx, win_cy + win_h * 0.5 + 0.10, 0.05, open_w + 0.28, 0.22, 0.28, trim)  # lintel
            if (f + i + k) % 3 == 0:                                                 # window AC unit
                P(bx + open_w * 0.18, win_cy - win_h * 0.5 + 0.28, 0.40, 0.82, 0.52, 0.46, trim)

    P(0.0, total_h - 0.95, 0.30, width + 0.4, 0.5, 1.0, trim, 0.05)                  # projecting stone cornice
    P(0.0, total_h - 0.35, -0.12, width + 0.1, 0.9, 0.5, wall, 0.03)                 # parapet
    blk = width * (0.22 if k % 2 else -0.22)
    P(blk, roof + 1.3, -3.0, 3.0, 2.6, 2.6, trim, 0.05)                              # elevator bulkhead + cap
    P(blk, roof + 2.67, -3.0, 3.3, 0.14, 2.9, wall)
    P(-blk, roof + 0.7, -3.6, 2.4, 1.4, 1.8, trim, 0.04)                             # AC penthouse + intake grille
    P(-blk, roof + 0.75, -2.68, 1.8, 0.9, 0.04, dark)


def build_streetscape(bm):
    """Raised sidewalks + beveled curbs on all 4 sides, gutter storm grates, avenue-mouth walls, south gate, corner towers."""
    sw, over, conc, dark = M["mat_sidewalk"], M["mat_overpass"], M["mat_concrete"], M["mat_recess"]
    o, F = SW_IN + 0.3, FRONT + 0.4
    for axis in "xz":
        def B(perp, y, along, s_perp, s_y, s_along, m, bevel=0.0):
            c, sz = ((perp, y, along), (s_perp, s_y, s_along)) if axis == "x" else ((along, y, perp), (s_along, s_y, s_perp))
            add_box_bm(bm, c, sz, m, bevel=bevel)
        for s in (-1.0, 1.0):
            B(s * (o + F) * 0.5, 0.095, 0.0, F - o, 0.19, 2 * F if axis == "x" else 2 * o, sw, 0.02)     # sidewalk slab
            B(s * (SW_IN + 0.15), 0.10, 0.0, 0.30, 0.20, 2 * SW_IN if axis == "x" else 2 * o, over, 0.04)  # 0.20m curb
            for p in (-28.0, -14.0, 0.0, 14.0, 28.0):                                                    # storm-drain grates
                B(s * (SW_IN - 0.32), 0.012, p, 0.5, 0.03, 1.0, dark)
                for off in (-0.36, -0.12, 0.12, 0.36):
                    B(s * (SW_IN - 0.32), 0.03, p + off, 0.5, 0.025, 0.05, over)
            if axis == "x" or s > 0:                                                                     # E / W / S quarantine walls
                B(s * (FRONT - 0.1), 2.0, 0.0, 1.0, 4.0, 14.6, conc, 0.05)
                for bz in (-5.0, 0.0, 5.0):
                    B(s * (FRONT - 0.78), 1.6, bz, 0.6, 3.2, 0.6, over, 0.04)
    for gx in (-7.6, 7.6):                                                                               # south archway gate
        add_box_bm(bm, (gx, 3.8, FRONT - 0.9), (1.2, 7.6, 1.2), over, bevel=0.06)
    add_box_bm(bm, (0.0, 7.0, FRONT - 0.9), (16.4, 1.9, 0.9), conc, bevel=0.05)
    for s in (-1.0, 1.0):                                                                                # corner towers (24m)
        add_box_bm(bm, (s * 43.6, 12.0, 43.6), (7.2, 24.0, 7.2), M["mat_brick"], bevel=0.05)
        add_box_bm(bm, (s * 43.6, 23.4, 43.6), (7.8, 0.5, 7.8), conc, bevel=0.05)
        add_box_bm(bm, (s * 43.6, 25.2, 44.2), (3.0, 2.4, 2.6), conc, bevel=0.05)


def add_sign(bm, text, pos, normal, size, neon, color):
    """Light-box sign: dark housing + neon tube bars + real emissive glyph mesh, facing three-space (nx, nz)."""
    cu = bpy.data.curves.new("SignText", "FONT")
    cu.body, cu.size, cu.resolution_u, cu.align_x, cu.align_y = text, size, 2, "CENTER", "CENTER"
    ob = bpy.data.objects.new("SignText", cu)
    bpy.context.collection.objects.link(ob)
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    w, h = 2.0 * max(abs(v.co.x) for v in me.vertices) + 0.8, size * 1.9
    n, up = to_bl(normal[0], 0.0, normal[1]), Vector((0.0, 0.0, 1.0))
    basis = Matrix((up.cross(n), up, n)).transposed().to_4x4()   # glyph +X -> reading direction, +Z -> outward
    me.transform(Matrix.Translation(to_bl(*pos) + n * 0.165) @ basis)
    n0 = len(bm.faces)
    bm.from_mesh(me)
    for f in list(bm.faces)[n0:]:
        f.material_index = M[neon]
    box = lambda dy, ww, hh, dd, off, m: add_box_bm(
        bm, (pos[0] + normal[0] * off, pos[1] + dy, pos[2] + normal[1] * off), (dd, hh, ww) if normal[0] else (ww, hh, dd), m)
    box(0.0, w, h, 0.3, 0.0, M["mat_recess"])
    for dy in (h * 0.5 - 0.1, -h * 0.5 + 0.1):
        box(dy, w - 0.3, 0.06, 0.06, 0.17, M[neon])
    bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.curves.remove(cu)
    bpy.data.meshes.remove(me)
    # Low-noise helper light so the coloured bounce converges at 32 spp (the emissive mesh also lights the bake)
    add_point("SignGlow_" + text[:6], (pos[0] + normal[0] * 1.3, pos[1], pos[2] + normal[1] * 1.3), color, 420.0, 0.8)


def setup_world_and_lights():
    scene = bpy.context.scene
    world = bpy.data.worlds.new("DuskWorld")
    scene.world, world.use_nodes = world, True
    nt = world.node_tree
    nt.nodes.clear()
    out, bg = nt.nodes.new("ShaderNodeOutputWorld"), nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.30
    bg.inputs["Color"].default_value = (0.05, 0.07, 0.11, 1.0)
    if os.path.exists(HDR_PATH):
        env, mapping, coord = nt.nodes.new("ShaderNodeTexEnvironment"), nt.nodes.new("ShaderNodeMapping"), nt.nodes.new("ShaderNodeTexCoord")
        env.image = bpy.data.images.load(HDR_PATH)
        mapping.inputs["Rotation"].default_value = (0.0, 0.0, 0.45)
        nt.links.new(coord.outputs["Generated"], mapping.inputs["Vector"])
        nt.links.new(mapping.outputs["Vector"], env.inputs["Vector"])
        nt.links.new(env.outputs["Color"], bg.inputs["Color"])
    else:
        print(f"[WARN] HDR missing ({HDR_PATH}) — using flat dusk sky colour")
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    sun = bpy.data.lights.new("Sunbreak", type="SUN")                 # warm raking dusk key
    sun.energy, sun.color, sun.angle = 1.65, (1.0, 0.66, 0.36), math.radians(7.0)
    sun_obj = bpy.data.objects.new("Sunbreak", sun)
    sun_obj.rotation_euler = (to_bl(0, 0, 0) - to_bl(-36, 18, -42)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(sun_obj)

    for i, (lx, lz) in enumerate((x, z) for z in (-24.0, 0.0, 24.0) for x in (-11.0, 11.0)):  # 6 sodium streetlamps
        add_point(f"Sodium_{i}", (lx, 7.6, lz), (1.0, 0.62, 0.26), 900.0, 0.6)
    add_point("CruiserRed", (-8.9, 1.8, -9.8), (1.0, 0.08, 0.05), 160.0, 0.4)
    add_point("CruiserBlue", (-8.1, 1.8, -9.2), (0.08, 0.28, 1.0), 180.0, 0.4)
    add_point("ArmoryBeacon", (14.5, 2.1, 2.5), (0.15, 1.0, 0.30), 260.0, 0.35)
    for i, (fx, fz) in enumerate(((-3.0, 6.0), (5.5, -6.5), (-19.0, -2.0), (21.0, 10.0), (2.0, 27.0))):
        add_point(f"RoadFlare_{i}", (fx, 0.18, fz), (1.0, 0.05, 0.08), 70.0, 0.12)


def import_hero_blockers():
    """Import hero prop GLBs as temporary Cycles occluders; returns every object created so it can be deleted."""
    created = []
    for name, tx, tz, rot in HERO_PLACEMENTS:
        path = os.path.join(HERO_DIR, name + ".glb")
        if not os.path.exists(path):
            print(f"[HERO] {name}.glb not found — skipping blocker")
            continue
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        objs = [o for o in bpy.data.objects if o not in before]
        pivot = bpy.data.objects.new(name + "_pivot", None)
        pivot.location, pivot.rotation_euler = to_bl(tx, 0.0, tz), (0.0, 0.0, rot)
        bpy.context.collection.objects.link(pivot)
        for o in objs:
            if o.parent is None:
                o.parent = pivot
        created += objs + [pivot]
        print(f"[HERO] blocker {name} at ({tx}, 0, {tz}) rot {rot}")
    return created


def render_preview():
    scene = bpy.context.scene
    cam = bpy.data.cameras.new("PreviewCam")
    cam.sensor_fit, cam.clip_end = "VERTICAL", 500.0
    cam.angle = math.radians(70.0)  # Three.js vertical FOV
    cam_obj = bpy.data.objects.new("PreviewCam", cam)
    cam_obj.location = to_bl(0.0, 1.75, 22.0)
    cam_obj.rotation_euler = (to_bl(0.0, 2.5, -18.0) - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(cam_obj)
    scene.camera, scene.cycles.samples = cam_obj, 24
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = 960, 540, 100
    scene.render.image_settings.file_format, scene.render.filepath = "PNG", OUT_PREVIEW
    scene.view_settings.view_transform = "Filmic"
    bpy.ops.render.render(write_still=True)
    scene.view_settings.view_transform = "Standard"  # raw lightmaps: no tonemapping
    print(f"[PREVIEW] Saved {OUT_PREVIEW}")


def finish_map(raw_png, out_jpg):
    """Gentle 3x3 median-light smooth (kills residual low-spp grain, keeps contact-shadow edges) -> JPEG."""
    try:
        from PIL import Image, ImageFilter
        img = Image.open(raw_png).convert("RGB")
        Image.blend(img, img.filter(ImageFilter.MedianFilter(3)), 0.65).save(out_jpg, quality=93)
    except ImportError:
        print("[WARN] PIL unavailable in Blender's Python — saving unsmoothed JPEG")
        scene = bpy.context.scene
        scene.render.image_settings.file_format, scene.render.image_settings.quality = "JPEG", 93
        img = bpy.data.images.load(raw_png)
        img.save_render(out_jpg, scene=scene)
        bpy.data.images.remove(img)
    os.remove(raw_png)
    print(f"[MAP] Wrote {out_jpg}")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    os.makedirs(OUT_TEX, exist_ok=True)
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    mat_objs = make_materials()

    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap_Tile")  # created first so it is always TEXCOORD_0
    build_viaduct(bm)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))  # hand-wound arch faces; boxes/glyphs are already correct
    build_streetscape(bm)
    blocks = [  # side, centre along street, width, floors, height, brick, canopy
        ("W", -26.5, 13.0, 4, 17.5, True, True),   ("W", -13.5, 13.0, 6, 24.0, False, False),
        ("W", 15.25, 16.5, 3, 14.0, True, True),   ("W", 31.75, 16.5, 5, 21.0, False, True),
        ("E", -26.5, 13.0, 5, 21.0, False, True),  ("E", -13.5, 13.0, 3, 14.0, True, False),
        ("E", 15.25, 16.5, 6, 24.0, True, True),   ("E", 31.75, 16.5, 4, 17.5, False, False),
        ("S", -31.75, 16.5, 4, 17.5, False, True), ("S", -15.25, 16.5, 5, 21.0, True, False),
        ("S", 15.25, 16.5, 3, 14.0, False, True),  ("S", 31.75, 16.5, 6, 24.0, True, True),
    ]
    for k, blk in enumerate(blocks):
        build_block(bm, *blk, k)
    amber, red, cyan = MAT_DEFS[5][1], MAT_DEFS[6][1], MAT_DEFS[7][1]
    add_sign(bm, "CLINIC", (-FRONT + 0.4, 5.6, -13.5), (1, 0), 1.1, "mat_neon_amber", amber)
    add_sign(bm, "MOTEL", (-FRONT + 0.4, 5.6, 31.75), (1, 0), 1.1, "mat_neon_cyan", cyan)
    add_sign(bm, "PHARMACY", (FRONT - 0.4, 5.6, 15.25), (-1, 0), 1.0, "mat_neon_red", red)
    add_sign(bm, "QUARANTINE SECTOR 07", (0.0, 9.4, -32.6), (0, 1), 0.9, "mat_neon_amber", amber)   # viaduct centre arch
    add_sign(bm, "QUARANTINE SECTOR 07", (0.0, 7.0, FRONT - 1.5), (0, -1), 0.9, "mat_neon_amber", amber)  # south gate

    build_box_uvs(bm, bm.loops.layers.uv["UVMap_Tile"], tile=2.8)
    shell_mesh = bpy.data.meshes.new("Sector07Shell")
    bm.to_mesh(shell_mesh)
    bm.free()
    for layer in [l for l in shell_mesh.uv_layers if l.name != "UVMap_Tile"]:  # stray layers from glyph meshes
        shell_mesh.uv_layers.remove(layer)
    for m in mat_objs:
        shell_mesh.materials.append(m)
    if hasattr(shell_mesh, "use_auto_smooth"):  # Blender 4.0: smooth vault curvature, crisp 90-degree edges
        shell_mesh.use_auto_smooth, shell_mesh.auto_smooth_angle = True, math.radians(40.0)
    n_polys = len(shell_mesh.polygons)
    print(f"[SHELL] {n_polys} polys (target {POLY_MIN}-{POLY_MAX}) — {'OK' if POLY_MIN <= n_polys <= POLY_MAX else 'OUT OF RANGE'}")
    shell_obj = bpy.data.objects.new("Sector07Shell", shell_mesh)
    bpy.context.collection.objects.link(shell_obj)

    # UV1: packed lightmap atlas
    shell_mesh.uv_layers.active = shell_mesh.uv_layers.new(name="UVMap_Light")
    bpy.ops.object.select_all(action="DESELECT")
    shell_obj.select_set(True)
    bpy.context.view_layer.objects.active = shell_obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(68.0), island_margin=0.002, area_weight=0.0, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Planar ground: u = (x + 42) / 84, v = (42 - z) / 84 (matches PlaneGeometry(84, 84).rotateX(-PI/2))
    g_bm = bmesh.new()
    R = ROAD_HALF
    face = g_bm.faces.new([g_bm.verts.new(to_bl(x, 0.0, z)) for x, z in ((-R, R), (R, R), (R, -R), (-R, -R))])
    g_uv = g_bm.loops.layers.uv.new("UVMap_Ground")
    for loop, uv_co in zip(face.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
        loop[g_uv].uv = uv_co
    ground_mesh = bpy.data.meshes.new("Sector07Ground")
    g_bm.to_mesh(ground_mesh)
    g_bm.free()
    ground_mesh.materials.append(make_mat("mat_asphalt", (0.14, 0.15, 0.16), roughness=0.55))
    ground_obj = bpy.data.objects.new("Sector07Ground", ground_mesh)
    bpy.context.collection.objects.link(ground_obj)

    setup_world_and_lights()
    hero_objs = import_hero_blockers()
    configure_cycles(samples=32)
    scene = bpy.context.scene
    scene.cycles.use_denoising = False          # no OIDN in the VM
    scene.cycles.use_preview_denoising = False
    scene.render.bake.margin = 4

    render_preview()  # first, so the diorama (with hero props) can be inspected while the bakes run

    jobs = [
        (shell_obj, "GI", "UVMap_Light", 32, "sector07_lightmap.jpg"),
        (shell_obj, "AO", "UVMap_Light", 20, "sector07_ao.jpg"),
        (ground_obj, "GI", "UVMap_Ground", 32, "sector07_ground_gi.jpg"),
        (ground_obj, "AO", "UVMap_Ground", 20, "sector07_ground_ao.jpg"),
    ]
    for obj, kind, uv_name, spp, out_name in jobs:
        raw = os.path.join(OUT_TEX, "_raw_" + out_name.replace(".jpg", ".png"))
        bake_object_map(obj, out_name, MAP_SIZE, kind, uv_name, raw, samples=spp)
        finish_map(raw, os.path.join(OUT_TEX, out_name))

    # Remove temporary hero blockers + ground BEFORE export (environment.js mounts hero GLBs itself)
    for o in hero_objs + [ground_obj]:
        bpy.data.objects.remove(o, do_unlink=True)
    shell_mesh.uv_layers.active_index = 0
    shell_mesh.uv_layers[0].active_render = True
    bpy.ops.object.select_all(action="DESELECT")
    shell_obj.select_set(True)
    bpy.context.view_layer.objects.active = shell_obj
    bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format="GLB", use_selection=True, export_yup=True,
                              export_texcoords=True, export_normals=True, export_materials="EXPORT")
    print(f"[EXPORT] Wrote {OUT_GLB} ({n_polys} polys, {len(shell_mesh.uv_layers)} UV sets)")


if __name__ == "__main__":
    main()
