"""DEADFALL — builds MP7A2 PDW, M249 SAW and M110 SASS raw GLBs (headless Blender 4.0.2).

Run:  blender -b --python tools/build_new_weapons.py
All coordinates are Three.js space (x right, y up, -z forward); gun_common converts to Blender.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from mathutils import Vector  # noqa: E402
from gun_common import MeshAssembly, create_gun_materials, export_raw_glb, reset_scene, save_anchors  # noqa: E402

D = math.radians


def tube_z(a, mat, r_out, r_in, length, tx, ty, tz, seg=24):
    """Hollow see-through tube along Three.js Z (optic bodies, muzzle lips, scope rings)."""
    mi, M, h = a._mi(mat), a._xform(tx, ty, tz), length * 0.5
    rings = [[a.bm.verts.new(M @ Vector((r * math.cos(2 * math.pi * i / seg), y, r * math.sin(2 * math.pi * i / seg))))
              for i in range(seg)] for r, y in ((r_out, -h), (r_out, h), (r_in, h), (r_in, -h))]
    for k in range(4):
        ra, rb = rings[k], rings[(k + 1) % 4]
        for i in range(seg):
            j = (i + 1) % seg
            a.bm.faces.new((ra[i], ra[j], rb[j], rb[i])).material_index = mi


def polar(a, mat, w, h, d, r, cy, zc, degs):
    """Flat bars arranged around a Z axis at height cy (0 deg = top, clockwise toward +x)."""
    for deg in degs:
        t = D(deg)
        a.box(mat, w, h, d, r * math.sin(t), cy + r * math.cos(t), zc, rz=-t)


def suppressor(a, m, by, z0, z1, r, bore):
    """QD can from z0 (rear) to z1 (front) with a genuinely recessed dark bore."""
    lip = 0.010
    a.cyl_z(m['anodized'], r, (z0 - z1) - lip, 0, by, 0.5 * (z0 + z1 + lip), seg=28)
    a.cyl_z(m['parkerized'], r + 0.0016, 0.024, 0, by, z0 - 0.014, seg=28)           # QD locking collar
    for k in range(3):                                                              # machined grip rings
        a.cyl_z(m['parkerized'], r + 0.0008, 0.004, 0, by, z0 - 0.034 - k * 0.009, seg=28)
    tube_z(a, m['anodized'], r, bore, lip, 0, by, z1 + lip * 0.5, seg=28)            # front lip
    a.cyl_z(m['dark_cavity'], bore + 0.001, 0.002, 0, by, z1 + lip - 0.0015, seg=20)  # recessed bore


def trigger_group(a, m, tz, guard_front, guard_rear, y_top=-0.006):
    a.box(m['steel'], 0.005, 0.020, 0.005, 0, y_top - 0.011, tz, rx=D(12))            # trigger blade
    zc, d = 0.5 * (guard_front + guard_rear), abs(guard_rear - guard_front)
    a.box(m['polymer'], 0.012, 0.004, d, 0, y_top - 0.026, zc)                         # guard bar
    a.box(m['polymer'], 0.012, 0.026, 0.004, 0, y_top - 0.013, guard_front)            # guard front strut


def build_mp7(scene, m):
    a = MeshAssembly('MP7_Body')
    B, Z, Y, X = a.box, a.cyl_z, a.cyl_y, a.cyl_x
    by = 0.036
    B(m['polymer'], 0.036, 0.050, 0.300, 0, by, -0.090)                 # upper receiver z=+0.06..-0.24
    B(m['polymer'], 0.040, 0.020, 0.110, 0, 0.022, -0.020)              # sculpted lower cheeks
    B(m['polymer'], 0.034, 0.020, 0.120, 0, 0.002, -0.020)              # fire-control housing
    B(m['anodized'], 0.030, 0.006, 0.290, 0, 0.0605, -0.090)            # rail bed
    a.picatinny(m['anodized'], 0, 0.0635, 0.050, -0.230)                # full top rail
    for sx in (-1, 1):
        a.picatinny(m['anodized'], sx * 0.0205, by, -0.130, -0.230, nx=sx, ny=0)   # side rails
        Z(m['steel'], 0.004, 0.130, sx * 0.014, 0.046, 0.115, seg=12)   # collapsible wire stock rails
        X(m['anodized'], 0.004, 0.004, sx * 0.019, 0.020, 0.018)        # ambi selector
    a.picatinny(m['anodized'], 0, 0.0085, -0.115, -0.215, ny=-1)        # under-rail for foregrip
    B(m['rubber'], 0.040, 0.090, 0.012, 0, 0.022, 0.184)                # buttpad -> z=+0.19
    B(m['steel'], 0.036, 0.010, 0.006, 0, 0.046, 0.176)                 # stock yoke
    B(m['anodized'], 0.044, 0.008, 0.010, 0, 0.050, 0.066)              # charging handle (T)
    B(m['anodized'], 0.012, 0.010, 0.020, 0, 0.050, 0.058)
    B(m['dark_cavity'], 0.002, 0.014, 0.040, 0.0181, 0.042, -0.045)     # ejection port
    B(m['bolt'], 0.002, 0.009, 0.022, 0.0186, 0.042, -0.038)            # bolt
    B(m['polymer'], 0.032, 0.085, 0.044, 0, -0.048, 0.025, rx=D(-16))   # integrated pistol grip
    for k in range(5):                                                  # grip texture ribs
        B(m['rubber'], 0.0335, 0.004, 0.030, 0, -0.030 - k * 0.011, 0.022 + k * 0.003, rx=D(-16))
    trigger_group(a, m, -0.022, -0.052, 0.004)
    B(m['polymer'], 0.026, 0.060, 0.028, 0, -0.032, -0.160)             # folding vertical foregrip
    B(m['polymer'], 0.030, 0.010, 0.036, 0, 0.000, -0.160)              # foregrip hinge block
    X(m['steel'], 0.004, 0.032, 0, 0.000, -0.146)                       # hinge pin
    Y(m['rubber'], 0.0145, 0.006, 0, -0.063, -0.160, seg=16)            # foregrip end cap
    suppressor(a, m, by, -0.240, -0.420, 0.0170, 0.0065)                # QD suppressor z=-0.24..-0.42
    # Aimpoint Micro T2: hollow tube so the Three.js red dot (y=0.098, z=-0.02) shows through
    sy, sz = 0.098, -0.020
    B(m['anodized'], 0.024, 0.014, 0.036, 0, 0.0765, sz)                # low mount
    tube_z(a, m['anodized'], 0.0150, 0.0118, 0.060, 0, sy, sz)
    for dz in (-0.028, 0.028):
        tube_z(a, m['anodized'], 0.0166, 0.0118, 0.007, 0, sy, sz + dz)  # bezel rings
    Z(m['lens'], 0.0119, 0.0012, 0, sy, sz - 0.022)                     # recessed clear lens pane
    Y(m['anodized'], 0.0062, 0.008, 0, sy + 0.018, sz, seg=14)          # elevation turret
    X(m['anodized'], 0.0062, 0.008, 0.018, sy, sz, seg=14)              # windage turret
    for dz in (-0.010, 0.010):
        B(m['anodized'], 0.016, 0.010, 0.004, 0, sy + 0.017, sz + dz)   # protective turret wings
        B(m['anodized'], 0.010, 0.016, 0.004, 0.017, sy, sz + dz)
    a.finalize(scene)

    mag = MeshAssembly('Mag')
    mag.box(m['polymer'], 0.024, 0.080, 0.030, 0, -0.115, 0.030)        # 40-rd straight magazine
    mag.box(m['polymer'], 0.027, 0.006, 0.034, 0, -0.156, 0.030)        # floor plate
    for k in range(4):
        mag.box(m['rubber'], 0.0252, 0.003, 0.022, 0, -0.100 - k * 0.013, 0.030)
    mag.finalize(scene)
    save_anchors('mp7', {'rightGrip': [0.0, -0.048, 0.025], 'leftSupport': [0.0, -0.022, -0.155],
                         'trigger': [0.0, -0.015, -0.022], 'muzzle': [0.0, 0.036, -0.425],
                         'port': [0.018, 0.042, -0.045], 'sightY': 0.098})
    export_raw_glb('mp7')


def build_lmg(scene, m):
    a = MeshAssembly('LMG_Body')
    B, Z, Y, X = a.box, a.cyl_z, a.cyl_y, a.cyl_x
    by = 0.048
    B(m['parkerized'], 0.050, 0.072, 0.250, 0, 0.036, -0.035)           # stamped receiver z=-0.16..+0.09
    for z in (-0.130, -0.010, 0.060):
        B(m['parkerized'], 0.052, 0.060, 0.008, 0, 0.036, z)            # stamped reinforcement ribs
    B(m['parkerized'], 0.048, 0.014, 0.170, 0, 0.079, -0.055)           # feed-tray cover
    for k in range(7):
        B(m['parkerized'], 0.051, 0.009, 0.006, 0, 0.079, -0.130 + k * 0.025)   # cover ribs
    B(m['steel'], 0.020, 0.008, 0.012, 0, 0.078, 0.034)                 # cover latch
    a.picatinny(m['anodized'], 0, 0.0885, 0.020, -0.130)                # top rail
    B(m['dark_cavity'], 0.002, 0.016, 0.046, 0.0252, 0.044, -0.065)     # ejection port
    B(m['bolt'], 0.002, 0.010, 0.024, 0.0257, 0.044, -0.058)
    B(m['dark_cavity'], 0.002, 0.005, 0.110, 0.0252, 0.022, -0.050)     # cocking slot
    B(m['steel'], 0.014, 0.010, 0.012, 0.031, 0.022, -0.020)            # cocking handle
    B(m['parkerized'], 0.030, 0.014, 0.100, 0, -0.005, 0.030)           # trigger housing
    B(m['polymer'], 0.030, 0.085, 0.040, 0, -0.050, 0.065, rx=D(-14))   # contoured pistol grip
    B(m['polymer'], 0.033, 0.030, 0.034, 0, -0.072, 0.072, rx=D(-14))   # palm swell
    trigger_group(a, m, 0.012, -0.018, 0.044, y_top=-0.010)
    for sx in (-1, 1):
        Z(m['steel'], 0.006, 0.180, sx * 0.016, 0.050, 0.178, seg=14)   # para stock tubes
        Z(m['steel'], 0.0035, 0.200, sx * 0.012, -0.010, -0.320, seg=10)  # folded bipod legs
        B(m['steel'], 0.010, 0.006, 0.016, sx * 0.012, -0.010, -0.222)  # bipod feet
    Z(m['steel'], 0.006, 0.180, 0, 0.012, 0.178, seg=14)                # lower stock tube
    B(m['polymer'], 0.040, 0.016, 0.100, 0, 0.063, 0.170)               # cheek piece
    B(m['steel'], 0.046, 0.080, 0.010, 0, 0.032, 0.262)                 # butt frame
    B(m['rubber'], 0.044, 0.110, 0.012, 0, 0.030, 0.274)                # buttpad -> z=+0.28
    Z(m['steel'], 0.0110, 0.440, 0, by, -0.380, seg=24)                 # heavy quick-change barrel
    Z(m['parkerized'], 0.0150, 0.030, 0, by, -0.172, seg=24)            # barrel trunnion nut
    B(m['steel'], 0.008, 0.008, 0.070, 0, 0.074, -0.200, rx=D(8))       # carry-handle stub
    polar(a, m['parkerized'], 0.022, 0.004, 0.280, 0.019, by, -0.300, (0, -52, 52))   # heatshield z=-0.16..-0.44
    for k in range(10):
        for sx in (-1, 1):                                              # ventilation perforations
            Y(m['dark_cavity'], 0.0036, 0.0048, sx * 0.0052, by + 0.019, -0.180 + k * -0.0265, seg=10)
    B(m['polymer'], 0.044, 0.026, 0.210, 0, 0.008, -0.285)              # lower handguard z=-0.18..-0.39
    for k in range(9):
        B(m['polymer'], 0.047, 0.018, 0.007, 0, 0.006, -0.195 - k * 0.0225)   # handguard ribs
    Z(m['steel'], 0.0075, 0.080, 0, 0.028, -0.435, seg=16)              # gas cylinder
    B(m['parkerized'], 0.022, 0.038, 0.022, 0, 0.040, -0.455)           # gas block
    X(m['steel'], 0.0085, 0.028, 0, 0.028, -0.480, seg=14)              # gas regulator collar
    B(m['steel'], 0.036, 0.012, 0.014, 0, -0.004, -0.428)               # bipod yoke
    B(m['steel'], 0.010, 0.030, 0.010, 0, 0.012, -0.428)
    Z(m['parkerized'], 0.0125, 0.010, 0, by, -0.598, seg=20)            # flash hider base
    tube_z(a, m['parkerized'], 0.0120, 0.0058, 0.050, 0, by, -0.626, seg=20)   # birdcage -> z=-0.651
    polar(a, m['dark_cavity'], 0.0034, 0.0012, 0.028, 0.0117, by, -0.628, (0, 60, 120, 240, 300))
    Z(m['dark_cavity'], 0.0066, 0.002, 0, by, -0.604, seg=16)           # recessed bore
    # Linked 5.56 belt: curves from left of box mag up into the feed tray (x=-0.030, z=-0.085)
    B(m['steel'], 0.016, 0.008, 0.052, -0.030, 0.068, -0.085)           # feed tray lip
    pts = [(-0.030 - 0.013 * math.sin(math.pi * t), -0.030 + 0.094 * t) for t in (i / 5 for i in range(6))]
    for i, (x, y) in enumerate(pts):
        Z(m['brass'], 0.0052, 0.030, x, y, -0.078, seg=12)              # case
        Z(m['brass'], 0.0046, 0.014, x, y, -0.100, seg=12, r_front=0.0014)   # projectile
        if i < 5:
            nx, ny = pts[i + 1]
            B(m['dark_cavity'], 0.0048, math.hypot(nx - x, ny - y), 0.013, 0.5 * (x + nx) - 0.003,
              0.5 * (y + ny), -0.078, rz=-math.atan2(nx - x, ny - y))   # dark steel link
    # ELCAN-style combat optic: open window, Three.js reticle at y=0.122, z=-0.035
    sy, sz = 0.122, -0.030
    B(m['anodized'], 0.032, 0.010, 0.072, 0, 0.100, sz)                 # rail clamp base
    B(m['anodized'], 0.040, 0.004, 0.050, 0, sy + 0.019, sz)            # hood roof
    for sx in (-1, 1):
        B(m['anodized'], 0.004, 0.038, 0.050, sx * 0.018, sy, sz)       # hood walls
        X(m['steel'], 0.006, 0.006, sx * 0.022, 0.101, sz + 0.016, seg=12)   # clamp knobs
    B(m['lens'], 0.032, 0.034, 0.0014, 0, sy, sz - 0.005)               # recessed clear lens pane
    X(m['anodized'], 0.007, 0.046, 0, 0.103, sz - 0.042, seg=14)        # battery compartment
    a.finalize(scene)

    mag = MeshAssembly('Mag')
    mag.box(m['fde'], 0.070, 0.090, 0.110, -0.004, -0.078, -0.090)      # 100-rd ammo box
    mag.box(m['fde'], 0.074, 0.008, 0.114, -0.004, -0.036, -0.090)      # lid
    mag.box(m['parkerized'], 0.044, 0.036, 0.070, 0, -0.016, -0.090)    # mount bracket
    for z in (-0.125, -0.090, -0.055):
        mag.box(m['fde'], 0.073, 0.070, 0.008, -0.004, -0.082, z)       # box ribs
    mag.box(m['steel'], 0.004, 0.016, 0.020, 0.032, -0.046, -0.090)     # latch
    mag.finalize(scene, bevel_width=0.0022)
    save_anchors('lmg', {'rightGrip': [0.0, -0.050, 0.065], 'leftSupport': [0.0, -0.002, -0.290],
                         'trigger': [0.0, -0.016, 0.012], 'muzzle': [0.0, 0.048, -0.655],
                         'port': [0.028, 0.044, -0.065], 'sightY': 0.122})
    export_raw_glb('lmg')


def build_dmr(scene, m):
    a = MeshAssembly('DMR_Body')
    B, Z, Y, X = a.box, a.cyl_z, a.cyl_y, a.cyl_x
    by = 0.047
    B(m['fde'], 0.034, 0.040, 0.200, 0, by, -0.040)                     # AR-10 upper z=+0.06..-0.14
    B(m['fde'], 0.032, 0.034, 0.170, 0, 0.012, -0.025)                  # lower receiver
    B(m['fde'], 0.034, 0.052, 0.070, 0, -0.012, -0.092)                 # magwell
    a.picatinny(m['anodized'], 0, 0.0695, 0.055, -0.135)                # receiver top rail
    B(m['dark_cavity'], 0.002, 0.016, 0.056, 0.0171, 0.050, -0.052)     # ejection port
    B(m['bolt'], 0.002, 0.011, 0.034, 0.0176, 0.050, -0.046)            # silver bolt carrier
    B(m['fde'], 0.008, 0.014, 0.012, 0.0190, 0.050, -0.016, ry=D(25))   # brass deflector
    Z(m['anodized'], 0.005, 0.016, 0.0200, 0.040, 0.006, seg=12)        # forward assist
    B(m['anodized'], 0.042, 0.006, 0.018, 0, 0.064, 0.064)              # charging handle
    X(m['anodized'], 0.0045, 0.038, 0, 0.006, 0.020, seg=12)            # ambi safety selector
    X(m['anodized'], 0.0040, 0.004, 0.018, 0.016, -0.060, seg=12)       # mag release
    B(m['anodized'], 0.004, 0.018, 0.008, -0.018, 0.024, -0.050)        # bolt catch
    for z in (0.040, -0.105):
        X(m['steel'], 0.003, 0.0345, 0, 0.022, z, seg=10)               # takedown / pivot pins
    B(m['polymer'], 0.028, 0.085, 0.038, 0, -0.048, 0.042, rx=D(-18))   # pistol grip
    trigger_group(a, m, -0.014, -0.056, 0.024)
    # PRS precision stock
    Z(m['anodized'], 0.0140, 0.060, 0, by, 0.085, seg=20)               # buffer tube / castle nut
    B(m['fde'], 0.040, 0.056, 0.180, 0, 0.040, 0.195)                   # stock body
    B(m['fde'], 0.036, 0.040, 0.060, 0, 0.000, 0.250, rx=D(14))         # stock toe
    B(m['fde'], 0.036, 0.014, 0.110, 0, 0.075, 0.165)                   # adjustable cheek riser
    X(m['anodized'], 0.0095, 0.048, 0, 0.046, 0.170, seg=18)            # cheek riser wheel
    X(m['anodized'], 0.0085, 0.046, 0, 0.030, 0.240, seg=18)            # length-of-pull wheel
    B(m['rubber'], 0.042, 0.100, 0.015, 0, 0.024, 0.2925)               # buttpad -> z=+0.30
    # Free-float handguard z=-0.14..-0.45: open cage, side slots reveal the fluted barrel
    polar(a, m['fde'], 0.0160, 0.004, 0.310, 0.019, by, -0.295, (0, 45, 135, 180, 225, 315))
    for k in range(7):
        tube_z(a, m['fde'], 0.0212, 0.0170, 0.012, 0, by, -0.146 - k * 0.0497, seg=16)   # cage frames
    a.picatinny(m['anodized'], 0, 0.0695, -0.142, -0.448)               # handguard top rail
    Z(m['bolt'], 0.0105, 0.340, 0, by, -0.310, seg=24)                  # heavy stainless barrel
    polar(a, m['steel'], 0.0036, 0.0014, 0.220, 0.0100, by, -0.280, (30, 90, 150, 210, 270, 330))  # flutes
    Z(m['anodized'], 0.0135, 0.030, 0, by, -0.405, seg=20)              # low-profile gas block
    Z(m['steel'], 0.0028, 0.260, 0, by + 0.0135, -0.270, seg=8)         # gas tube
    suppressor(a, m, by, -0.470, -0.710, 0.0200, 0.0070)                # sniper suppressor -> z=-0.71
    # Leupold Mk4 style scope, optical axis y=0.118, z=+0.02..-0.24 (Three.js draws the mil-dot)
    sy = 0.118
    B(m['anodized'], 0.024, 0.008, 0.130, 0, 0.081, -0.095)             # cantilever mount base
    for z in (-0.055, -0.145):
        B(m['anodized'], 0.016, 0.022, 0.014, 0, 0.093, z)              # ring pedestals
        tube_z(a, m['anodized'], 0.0190, 0.0149, 0.014, 0, sy, z, seg=20)   # scope rings
        for sx in (-1, 1):
            Y(m['steel'], 0.0025, 0.008, sx * 0.0175, sy + 0.012, z, seg=8)  # ring cap screws
    Z(m['anodized'], 0.0150, 0.170, 0, sy, -0.085, seg=24)              # 30 mm main tube
    Z(m['anodized'], 0.0195, 0.030, 0, sy, -0.003, seg=24)              # ocular eyepiece
    Z(m['anodized'], 0.0195, 0.016, 0, sy, -0.026, seg=24, r_front=0.0150)
    tube_z(a, m['rubber'], 0.0205, 0.0170, 0.008, 0, sy, 0.016)         # ocular ring -> z=+0.02
    Z(m['glass_dark'], 0.0172, 0.0015, 0, sy, 0.0125)                   # recessed ocular glass
    Z(m['parkerized'], 0.0170, 0.012, 0, sy, -0.040, seg=24)            # magnification ring
    Z(m['anodized'], 0.0150, 0.036, 0, sy, -0.176, seg=24, r_front=0.0240)   # objective taper
    Z(m['anodized'], 0.0240, 0.036, 0, sy, -0.212, seg=28)              # objective bell
    tube_z(a, m['anodized'], 0.0240, 0.0210, 0.010, 0, sy, -0.235, seg=28)   # sunshade lip -> z=-0.24
    Z(m['glass_dark'], 0.0212, 0.0015, 0, sy, -0.2305, seg=28)          # recessed objective glass
    B(m['anodized'], 0.034, 0.034, 0.030, 0, sy, -0.100)                # turret saddle
    Y(m['anodized'], 0.0095, 0.020, 0, sy + 0.027, -0.100, seg=18)      # elevation target turret
    Y(m['steel'], 0.0100, 0.004, 0, sy + 0.035, -0.100, seg=18)
    X(m['anodized'], 0.0095, 0.018, 0.026, sy, -0.100)                  # windage turret
    X(m['anodized'], 0.0090, 0.016, -0.025, sy, -0.100)                 # parallax knob
    a.finalize(scene)

    mag = MeshAssembly('Mag')
    mag.box(m['steel'], 0.026, 0.100, 0.060, 0, -0.082, -0.092)         # 20-rd 7.62 magazine
    mag.box(m['polymer'], 0.029, 0.008, 0.064, 0, -0.134, -0.092)       # floor plate
    for z in (-0.108, -0.076):
        mag.box(m['steel'], 0.0272, 0.070, 0.006, 0, -0.092, z)         # stamped ribs
    mag.finalize(scene)
    save_anchors('dmr', {'rightGrip': [0.0, -0.048, 0.042], 'leftSupport': [0.0, 0.004, -0.285],
                         'trigger': [0.0, -0.016, -0.014], 'muzzle': [0.0, 0.047, -0.715],
                         'port': [0.020, 0.050, -0.052], 'sightY': 0.118})
    export_raw_glb('dmr')


if __name__ == '__main__':
    for builder in (build_mp7, build_lmg, build_dmr):
        scene = reset_scene()
        builder(scene, create_gun_materials())
    print('[guns] built mp7, lmg, dmr')
