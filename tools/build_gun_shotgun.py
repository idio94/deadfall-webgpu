"""Build the M870 TACTICAL BREACHER raw GLB (headless Blender 4.0.2).

Run: blender -b -P tools/build_gun_shotgun.py
All coordinates are Three.js space: barrel down -Z, +Y up, +X right (metres).
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gun_common import (MeshAssembly, create_gun_materials, export_raw_glb,  # noqa: E402
                        reset_scene, save_anchors)

BORE_Y, MAG_Y, SIGHT_Y = 0.045, 0.019, 0.0755
PI = math.pi


def arc(asm, mat, cx, cy, r, z, n, w, t, d, a0=0.0, a1=2 * PI):
    """n boxes (w tangential, t radial, d along Z) around a Z axis; angle 0 = +Y, positive toward +X."""
    full = abs((a1 - a0) - 2 * PI) < 1e-6
    for i in range(n):
        a = a0 + (a1 - a0) * i / (n if full else max(1, n - 1))
        asm.box(mat, w, t, d, cx + r * math.sin(a), cy + r * math.cos(a), z, rz=-a)


def build_body(scene, m):
    b = MeshAssembly('Body')
    park, steel, dark, poly = m['parkerized'], m['steel'], m['dark_cavity'], m['polymer']

    # --- Receiver: slab sides + rounded top (z=-0.125..+0.085, y=0..0.062) ---
    b.box(park, 0.040, 0.045, 0.210, 0, 0.0225, -0.020)
    b.cyl_z(park, 0.020, 0.210, 0, 0.042, -0.020, seg=28)
    b.cyl_z(park, 0.0145, 0.012, 0, BORE_Y, -0.129, seg=24)                 # barrel extension ring
    b.box(dark, 0.0020, 0.016, 0.062, 0.0195, 0.042, -0.050)                # ejection port recess
    b.box(m['bolt'], 0.0012, 0.012, 0.040, 0.0206, 0.042, -0.058)           # bolt face
    b.box(steel, 0.0012, 0.004, 0.012, 0.0208, 0.044, -0.030)               # extractor
    b.box(dark, 0.024, 0.002, 0.070, 0, -0.0003, -0.075)                    # loading port
    b.box(m['bolt'], 0.020, 0.0012, 0.055, 0, -0.0014, -0.072)              # shell lifter
    for z in (-0.020, 0.045):                                               # trigger plate pins
        b.cyl_x(steel, 0.0022, 0.0412, 0, 0.012, z, seg=12)

    # --- Trigger housing, guard, trigger, cross-bolt safety ---
    b.box(m['anodized'], 0.030, 0.012, 0.085, 0, -0.006, 0.030)
    b.box(m['anodized'], 0.008, 0.003, 0.050, 0, -0.034, 0.035)
    b.box(m['anodized'], 0.008, 0.026, 0.003, 0, -0.023, 0.0065, rx=0.28)
    b.box(m['anodized'], 0.008, 0.026, 0.003, 0, -0.023, 0.0635, rx=-0.28)
    b.box(steel, 0.005, 0.018, 0.004, 0, -0.020, 0.034, rx=0.25)
    b.cyl_x(steel, 0.003, 0.034, 0, -0.008, 0.062, seg=14)

    # --- Picatinny optic rail + ghost-ring rear sight (ring centre y=0.0755, z=+0.055) ---
    b.picatinny(m['anodized'], 0, 0.0635, -0.110, 0.030)
    b.box(park, 0.024, 0.006, 0.030, 0, 0.064, 0.055)
    b.box(park, 0.004, 0.004, 0.004, 0, 0.0685, 0.055)
    arc(b, park, 0, SIGHT_Y, 0.0052, 0.055, 10, 0.0036, 0.0018, 0.004)
    for sx in (-1, 1):
        b.box(park, 0.002, 0.018, 0.024, sx * 0.011, 0.0745, 0.055)

    # --- Barrel (bore y=0.045, to z=-0.595) ---
    b.cyl_z(park, 0.0105, 0.470, 0, BORE_Y, -0.360, seg=24)

    # --- Perforated heatshield over top/sides (z=-0.13..-0.47) ---
    b_hs = m['anodized']
    arc(b, b_hs, 0, BORE_Y, 0.0145, -0.300, 7, 0.0080, 0.0016, 0.340, -PI / 2, PI / 2)
    for z in (-0.136, -0.464):
        b.cyl_z(b_hs, 0.0158, 0.010, 0, BORE_Y, z, seg=24)                  # end bands
    for i in range(11):
        z = -0.160 - i * 0.028
        arc(b, dark, 0, BORE_Y, 0.0148, z, 4, 0.0042, 0.0016, 0.016, -PI / 2, PI / 2)

    # --- Winged tritium front sight (centre y=0.0755, z=-0.565) ---
    b.box(park, 0.014, 0.008, 0.030, 0, 0.0585, -0.565)
    b.box(park, 0.003, 0.014, 0.012, 0, 0.069, -0.565)
    for sx in (-1, 1):
        b.box(park, 0.002, 0.016, 0.022, sx * 0.007, 0.0695, -0.565)
    b.cyl_z(m['tritium'], 0.0012, 0.0012, 0, 0.0738, -0.5586, seg=12)       # pip faces +Z (shooter)

    # --- Toothed door-breacher standoff choke (z=-0.595..-0.625) ---
    b.cyl_z(steel, 0.0140, 0.022, 0, BORE_Y, -0.606, seg=24)
    b.cyl_z(steel, 0.0152, 0.004, 0, BORE_Y, -0.598, seg=24)
    arc(b, steel, 0, BORE_Y, 0.0115, -0.6205, 8, 0.0050, 0.0045, 0.009)     # breacher teeth
    arc(b, dark, 0, BORE_Y, 0.0134, -0.608, 6, 0.0040, 0.0016, 0.008, PI / 6, PI / 6 + 2 * PI)  # gas vents
    b.cyl_z(dark, 0.0092, 0.002, 0, BORE_Y, -0.6175, seg=20)                # recessed bore

    # --- Magazine tube (y=0.019, z=-0.12..-0.545), knurled cap, figure-8 clamp + sling stud ---
    b.cyl_z(park, 0.0125, 0.425, 0, MAG_Y, -0.3325, seg=24)
    b.cyl_z(steel, 0.0132, 0.015, 0, MAG_Y, -0.5525, seg=24)
    b.cyl_z(steel, 0.0132, 0.006, 0, MAG_Y, -0.563, seg=24, r_front=0.0095)
    arc(b, steel, 0, MAG_Y, 0.0132, -0.5525, 16, 0.0022, 0.0014, 0.012)     # knurling
    b.cyl_z(park, 0.0140, 0.012, 0, BORE_Y, -0.505, seg=24)
    b.cyl_z(park, 0.0158, 0.012, 0, MAG_Y, -0.505, seg=24)
    b.box(park, 0.014, 0.022, 0.012, 0, 0.032, -0.505)
    b.cyl_x(steel, 0.0022, 0.036, 0, 0.032, -0.505, seg=12)                 # clamp bolt
    b.cyl_y(steel, 0.0022, 0.008, 0, 0.0005, -0.505, seg=12)                # sling stud
    b.cyl_x(steel, 0.0036, 0.003, 0, -0.004, -0.505, seg=14)

    # --- Side-saddle: 5 shells on LEFT wall (x=-0.022, z=-0.08..+0.01) ---
    b.box(m['anodized'], 0.003, 0.042, 0.096, -0.0215, 0.030, -0.035)
    for z in (-0.078, 0.008):
        b.cyl_x(steel, 0.0026, 0.002, -0.0238, 0.046, z, seg=10)            # mounting screws
    for i in range(5):
        z, x = -0.071 + i * 0.018, -0.0315
        b.cyl_y(m['shell_red'], 0.0085, 0.046, x, 0.036, z, seg=18)
        b.cyl_y(m['shell_red'], 0.0085, 0.003, x, 0.0605, z, seg=18, r_top=0.0068)  # crimp
        b.cyl_y(m['brass'], 0.0087, 0.012, x, 0.007, z, seg=18)
        b.cyl_y(m['brass'], 0.0094, 0.002, x, 0.000, z, seg=18)             # rim
        b.cyl_y(steel, 0.0028, 0.0006, x, -0.0012, z, seg=10)               # primer
        b.box(poly, 0.0135, 0.020, 0.0165, -0.0300, 0.032, z)               # retention loop

    # --- Pistol grip (rx=-0.38 at y=-0.048, z=+0.085) ---
    rk = -0.38
    b.box(poly, 0.030, 0.085, 0.034, 0, -0.048, 0.085, rx=rk)
    b.cyl_y(poly, 0.0150, 0.084, 0, -0.050, 0.099, seg=18, rx=rk)           # backstrap swell
    b.cyl_y(poly, 0.0125, 0.080, 0, -0.046, 0.071, seg=18, rx=rk)           # front strap
    for i in range(3):                                                      # finger grooves
        t = -0.012 + i * 0.021
        b.cyl_x(poly, 0.0050, 0.027, 0, -0.046 - t * math.cos(rk), 0.0685 - t * math.sin(rk) - 0.012, seg=12)
    b.box(m['rubber'], 0.032, 0.005, 0.042, 0, -0.0885, 0.1015, rx=rk)      # grip cap

    # --- Stock adapter, buffer tube, collapsible stock, cheek riser, recoil pad (to z=+0.295) ---
    b.box(m['anodized'], 0.030, 0.036, 0.026, 0, 0.022, 0.098)
    b.cyl_z(m['anodized'], 0.015, 0.028, 0, 0.039, 0.099, seg=20, r_front=0.0165)
    b.cyl_z(m['anodized'], 0.0120, 0.150, 0, 0.040, 0.190, seg=22)
    b.cyl_z(steel, 0.0150, 0.006, 0, 0.040, 0.118, seg=22)                  # castle nut
    b.box(poly, 0.034, 0.046, 0.092, 0, 0.032, 0.234)
    b.box(poly, 0.028, 0.014, 0.090, 0, 0.000, 0.240, rx=0.32)              # lower strut / toe
    b.box(poly, 0.010, 0.006, 0.030, 0, 0.006, 0.200)                       # adjustment latch
    b.box(poly, 0.030, 0.012, 0.082, 0, 0.060, 0.228)                       # cheek riser
    b.cyl_z(poly, 0.0150, 0.082, 0, 0.056, 0.228, seg=18)
    b.cyl_x(steel, 0.0040, 0.036, 0, 0.022, 0.262, seg=14)                  # QD sling socket
    b.box(poly, 0.036, 0.086, 0.006, 0, 0.014, 0.281)
    b.box(m['rubber'], 0.036, 0.088, 0.011, 0, 0.014, 0.2895)
    return b.finalize(scene, bevel_width=0.0014, bevel_segments=2)


def build_pump(scene, m):
    p = MeshAssembly('Pump')
    poly, bar = m['polymer'], m['bolt']
    z0, z1 = -0.220, -0.385
    zc, ln = 0.5 * (z0 + z1), z0 - z1
    p.cyl_z(poly, 0.0178, ln, 0, MAG_Y, zc, seg=22)                         # core wrapped round mag tube
    p.box(poly, 0.0400, 0.022, ln - 0.010, 0, 0.018, zc)                    # slab cheeks
    p.box(poly, 0.0300, 0.010, ln - 0.016, 0, 0.0015, zc)                   # flat belly
    for i in range(9):                                                      # gripping ribs
        z = -0.246 - i * 0.014
        p.box(poly, 0.0425, 0.020, 0.0055, 0, 0.018, z)
        p.box(poly, 0.0320, 0.004, 0.0055, 0, -0.0035, z)
    for z, d in ((z0 - 0.006, 0.012), (z1 + 0.006, 0.012)):                 # rear / front hand-stops
        p.box(poly, 0.0430, 0.026, d, 0, 0.017, z)
        p.box(poly, 0.0330, 0.012, d, 0, -0.004, z)
    p.cyl_z(poly, 0.0190, 0.006, 0, MAG_Y, z1 + 0.003, seg=22)              # nose collar
    for sx in (-1, 1):                                                      # twin action bars -> receiver
        p.box(bar, 0.0020, 0.0070, 0.110, sx * 0.0145, 0.022, -0.175)
        p.box(bar, 0.0026, 0.0100, 0.012, sx * 0.0145, 0.022, -0.224)
    return p.finalize(scene, bevel_width=0.0014, bevel_segments=2)


def main():
    scene = reset_scene()
    mats = create_gun_materials()
    build_body(scene, mats)
    build_pump(scene, mats)
    save_anchors('shotgun', {
        'rightGrip': [0.0, -0.048, 0.085],
        'leftSupport': [0.0, MAG_Y, -0.302],
        'trigger': [0.0, -0.018, 0.034],
        'muzzle': [0.0, BORE_Y, -0.625],
        'port': [0.020, 0.042, -0.050],
        'sightY': SIGHT_Y,
    })
    export_raw_glb('shotgun')


if __name__ == '__main__':
    main()
