"""Build MK18 MOD 1 SPEC-OPS CARBINE -> public/models/fps_guns_raw/rifle_raw.glb

Run: blender -b -P tools/build_gun_rifle.py
Three.js coordinates: barrel down -Z, +Y up, +X right. Bore axis at y=0.047.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gun_common import (MeshAssembly, create_gun_materials, export_raw_glb,  # noqa: E402
                        reset_scene, save_anchors)

PI = math.pi
BORE = 0.047
GRIP = (-0.048, 0.036, -0.38)   # y, z, rake (rad)
AFG_Z = -0.275


def off(cy, cz, rx, ly, lz):
    """Local (y, z) offset of a part rotated by Three.js rx -> world (y, z)."""
    return cy + ly * math.cos(rx) - lz * math.sin(rx), cz + ly * math.sin(rx) + lz * math.cos(rx)


def strut(asm, mat, w, t, y0, z0, y1, z1, x=0.0):
    """Flat bar of width w / thickness t spanning two (y, z) points."""
    dy, dz = y1 - y0, z1 - z0
    asm.box(mat, w, t, math.hypot(dy, dz), x, (y0 + y1) / 2, (z0 + z1) / 2, rx=math.atan2(-dy, dz))


scene = reset_scene()
M = create_gun_materials()
ano, park, steel, bolt, dark = M['anodized'], M['parkerized'], M['steel'], M['bolt'], M['dark_cavity']
poly, fde, rubber = M['polymer'], M['fde'], M['rubber']

pb = MeshAssembly('Body')

# ---------------------------------------------------------------- receivers
pb.box(ano, 0.030, 0.040, 0.205, 0, 0.048, -0.0375)             # forged upper
pb.box(ano, 0.027, 0.030, 0.190, 0, 0.015, -0.030)              # forged lower
pb.box(ano, 0.022, 0.020, 0.020, 0, 0.020, -0.131)              # pivot pin lug
pb.box(ano, 0.031, 0.050, 0.065, 0, 0.003, -0.0925)             # magwell
pb.box(ano, 0.0345, 0.006, 0.069, 0, -0.020, -0.0925)           # flared magwell lip
pb.box(ano, 0.033, 0.004, 0.067, 0, 0.026, -0.0925)             # magwell top fence
pb.box(dark, 0.024, 0.003, 0.058, 0, -0.0225, -0.0925)          # magwell mouth shadow
pb.picatinny(ano, 0, 0.0705, 0.058, -0.385)                     # monolithic top rail (top at y=0.077)

# ejection port (right side) + bolt carrier + open dust cover + deflector
pb.box(dark, 0.002, 0.015, 0.062, 0.0148, 0.050, -0.052)
pb.box(bolt, 0.002, 0.010, 0.050, 0.0152, 0.051, -0.050)
pb.box(dark, 0.0022, 0.004, 0.012, 0.0153, 0.051, -0.060)       # carrier gas vent
pb.box(ano, 0.0035, 0.003, 0.070, 0.0158, 0.0595, -0.052)       # port upper lip
pb.box(ano, 0.0035, 0.016, 0.003, 0.0158, 0.050, -0.0855)       # port front lip
pb.cyl_z(steel, 0.0022, 0.066, 0.0165, 0.0415, -0.052, seg=10)  # dust cover hinge
pb.box(ano, 0.003, 0.016, 0.060, 0.0185, 0.0335, -0.052, rz=0.25)   # dust cover (open)
pb.box(ano, 0.008, 0.015, 0.012, 0.0165, 0.050, -0.013, ry=0.55)    # brass deflector
# forward assist (angled out, right rear)
pb.box(ano, 0.010, 0.014, 0.022, 0.0165, 0.052, 0.012, ry=0.35)
pb.cyl_z(ano, 0.0058, 0.030, 0.0195, 0.052, 0.022, seg=16, ry=0.35)
pb.cyl_z(steel, 0.0068, 0.004, 0.0195 + math.sin(0.35) * 0.017, 0.052, 0.022 + math.cos(0.35) * 0.017, seg=16, ry=0.35)
# charging handle (T-handle + latch)
pb.box(ano, 0.012, 0.006, 0.030, 0, 0.0655, 0.054)
pb.box(ano, 0.058, 0.008, 0.010, 0, 0.066, 0.070)
pb.box(steel, 0.014, 0.006, 0.012, -0.024, 0.066, 0.066)
# controls: ambi safety, takedown/pivot pins, bolt catch, mag release, trigger pins
pb.cyl_x(steel, 0.0045, 0.033, 0, 0.018, 0.030)
for sx in (-1, 1):
    pb.box(steel, 0.003, 0.0045, 0.017, sx * 0.0162, 0.019, 0.022, rx=0.12)
pb.cyl_x(steel, 0.0032, 0.0295, 0, 0.024, 0.052)
pb.cyl_x(steel, 0.0032, 0.0245, 0, 0.020, -0.132)
pb.cyl_x(steel, 0.0018, 0.0285, 0, 0.012, -0.012)
pb.cyl_x(steel, 0.0018, 0.0285, 0, 0.016, 0.012)
pb.box(steel, 0.004, 0.020, 0.010, -0.0155, 0.032, -0.050)      # bolt catch paddle
pb.box(steel, 0.0035, 0.008, 0.012, -0.0165, 0.040, -0.050)
pb.cyl_x(steel, 0.0042, 0.004, 0.0152, 0.016, -0.045)           # mag release button
pb.box(ano, 0.003, 0.004, 0.020, 0.0145, 0.0095, -0.045)        # mag release fence

# trigger guard (curved) + curved trigger
for p0, p1 in (((-0.020, -0.062), (-0.031, -0.048)), ((-0.031, -0.048), (-0.035, -0.022)),
               ((-0.035, -0.022), (-0.033, 0.004)), ((-0.033, 0.004), (-0.020, 0.018))):
    strut(pb, ano, 0.012, 0.0032, p0[0], p0[1], p1[0], p1[1])
pb.box(steel, 0.006, 0.014, 0.005, 0, -0.006, -0.0125, rx=0.28)
pb.box(steel, 0.006, 0.012, 0.005, 0, -0.018, -0.0155, rx=-0.10)
pb.box(steel, 0.006, 0.007, 0.005, 0, -0.0265, -0.0175, rx=-0.55)

# ---------------------------------------------------------------- MOE pistol grip
gy, gz, gr = GRIP
pb.box(poly, 0.026, 0.086, 0.034, 0, gy, gz, rx=gr)
y, z = off(gy, gz, gr, 0.0, -0.018)
pb.box(poly, 0.021, 0.074, 0.008, 0, y, z, rx=gr)               # front strap swell
y, z = off(gy, gz, gr, -0.004, 0.0175)
pb.box(fde, 0.020, 0.070, 0.007, 0, y, z, rx=gr)                # FDE backstrap
for i in range(5):                                             # side texture ribs
    y, z = off(gy, gz, gr, -0.026 + i * 0.011, 0.0)
    pb.box(poly, 0.0275, 0.004, 0.024, 0, y, z, rx=gr)
y, z = off(gy, gz, gr, -0.045, 0.0)
pb.box(poly, 0.028, 0.005, 0.040, 0, y, z, rx=gr)               # floorplate
pb.box(poly, 0.024, 0.016, 0.040, 0, -0.005, 0.036)             # grip neck
strut(pb, poly, 0.023, 0.008, 0.002, 0.050, -0.012, 0.068)      # flared beavertail tang

# ---------------------------------------------------------------- barrel, gas system, suppressor
pb.cyl_z(steel, 0.0086, 0.320, 0, BORE, -0.300)                 # heavy 10.3" barrel -> z=-0.46
pb.cyl_z(bolt, 0.0022, 0.190, 0, BORE + 0.0135, -0.235, seg=10)  # stainless gas tube
pb.cyl_z(park, 0.0118, 0.022, 0, BORE, -0.330)                  # low-profile gas block
pb.box(park, 0.012, 0.008, 0.022, 0, BORE + 0.012, -0.330)
pb.cyl_z(steel, 0.0195, 0.012, 0, BORE, -0.146)                 # barrel nut ring
pb.cyl_z(park, 0.0110, 0.018, 0, BORE, -0.433, seg=12)          # muzzle device / QD mount
pb.cyl_z(ano, 0.0130, 0.020, 0, BORE, -0.452, r_front=0.0185)   # SOCOM rear taper
pb.cyl_z(ano, 0.0192, 0.010, 0, BORE, -0.467, seg=12)           # ratchet locking ring
pb.cyl_z(ano, 0.0185, 0.116, 0, BORE, -0.520, seg=28)           # suppressor body
for zz in (-0.500, -0.560):
    pb.cyl_z(ano, 0.0190, 0.004, 0, BORE, zz, seg=28)           # weld bands
pb.cyl_z(ano, 0.0185, 0.007, 0, BORE, -0.5815, seg=28, r_front=0.0160)  # front cap -> z=-0.585
pb.cyl_z(dark, 0.0048, 0.003, 0, BORE, -0.5845, seg=16)         # recessed dark bore

# ---------------------------------------------------------------- RIS II quad rail (open diagonal slots)
HG0, HG1 = -0.152, -0.385
hz, hl = 0.5 * (HG0 + HG1), abs(HG1 - HG0)
for zz, ln in ((-0.160, 0.016), (-0.205, 0.013), (-0.250, 0.013), (-0.295, 0.013), (-0.340, 0.013), (-0.379, 0.012)):
    pb.cyl_z(ano, 0.0227, ln, 0, BORE, zz, seg=8, rz=PI / 8)   # octagonal frames; gaps = cooling slots
for sx, sy in ((0, 1), (0, -1), (1, 0), (-1, 0)):               # four rail beams between frames
    pb.box(ano, 0.0174 if sy else 0.004, 0.004 if sy else 0.0174, hl, sx * 0.019, BORE + sy * 0.019, hz)
pb.picatinny(ano, 0, BORE - 0.02375, HG0, HG1, nx=0, ny=-1)
pb.picatinny(ano, 0.02375, BORE, HG0, HG1, nx=1, ny=0)
pb.picatinny(ano, -0.02375, BORE, HG0, HG1, nx=-1, ny=0)
for sx in (-1, 1):                                             # FDE rail covers, mid-rail L/R
    pb.box(fde, 0.010, 0.026, 0.100, sx * 0.0275, BORE, -0.250)
    for i in range(8):
        pb.box(fde, 0.003, 0.022, 0.006, sx * 0.0325, BORE, -0.292 + i * 0.012)
    pb.cyl_x(steel, 0.004, 0.003, sx * 0.0225, BORE - 0.014, -0.160, seg=12)   # QD sling sockets

# ---------------------------------------------------------------- PEQ-15 (top-front rail)
pz = -0.325
pb.box(fde, 0.056, 0.019, 0.066, 0, 0.0875, pz)
pb.box(fde, 0.026, 0.004, 0.050, 0, 0.0975, pz + 0.004)         # raised top deck
pb.box(ano, 0.026, 0.005, 0.050, 0, 0.0785, pz)                 # rail clamp
for sx in (-1, 1):                                             # twin emitter bezels
    pb.cyl_z(ano, 0.0078, 0.006, sx * 0.016, 0.0880, pz - 0.034, seg=18)
    pb.cyl_z(dark, 0.0056, 0.003, sx * 0.016, 0.0880, pz - 0.0365, seg=18)
pb.cyl_y(ano, 0.0075, 0.005, -0.018, 0.0990, pz + 0.018, seg=14)  # mode dial
pb.box(ano, 0.003, 0.003, 0.010, -0.018, 0.1015, pz + 0.018)
pb.cyl_y(ano, 0.004, 0.004, 0.018, 0.0985, pz + 0.018, seg=10)  # fire button
pb.cyl_x(ano, 0.0035, 0.004, 0.029, 0.0875, pz, seg=10)         # windage adjuster

# ---------------------------------------------------------------- Magpul AFG (under bottom rail)
pb.box(fde, 0.030, 0.012, 0.112, 0, 0.014, AFG_Z)               # rail clamp body
strut(pb, fde, 0.030, 0.014, 0.008, -0.330, -0.012, -0.245)     # sloped palm surface
strut(pb, fde, 0.030, 0.010, -0.016, -0.246, 0.012, -0.221)     # raked rear face
pb.box(fde, 0.026, 0.020, 0.030, 0, 0.000, -0.245)
pb.box(fde, 0.031, 0.010, 0.010, 0, 0.004, -0.331)              # front finger shelf
for i in range(4):
    pb.box(fde, 0.0315, 0.003, 0.004, 0, 0.0145, -0.300 + i * 0.016)

# ---------------------------------------------------------------- EOTech EXPS3 (window centre y=0.115)
ez, wz = -0.035, -0.045
for sx in (-1, 1):
    pb.box(ano, 0.004, 0.009, 0.050, sx * 0.0125, 0.0745, ez)   # QD rail clamp jaws
pb.box(ano, 0.038, 0.014, 0.092, 0, 0.084, ez)                  # base housing
pb.box(ano, 0.036, 0.011, 0.070, 0, 0.097, ez - 0.004)          # upper housing
pb.cyl_x(ano, 0.0085, 0.044, 0, 0.0925, ez - 0.047, seg=20)     # transverse battery compartment
pb.cyl_x(steel, 0.0070, 0.003, 0.0232, 0.0925, ez - 0.047, seg=16)  # battery cap
pb.box(ano, 0.004, 0.008, 0.032, 0.0205, 0.080, ez + 0.010)     # QD lever
pb.cyl_x(steel, 0.0048, 0.005, 0.0205, 0.097, ez + 0.022, seg=14)   # windage knob
pb.cyl_x(steel, 0.0048, 0.005, 0.0205, 0.097, ez + 0.006, seg=14)   # elevation knob
for i in range(3):                                             # brightness / NV buttons (left)
    pb.box(rubber, 0.003, 0.006, 0.007, -0.0195, 0.090, ez + 0.004 + i * 0.011)
for sx in (-1, 1):
    pb.box(ano, 0.003, 0.030, 0.050, sx * 0.0195, 0.1155, wz)   # outer hood walls
    pb.box(ano, 0.0035, 0.006, 0.050, sx * 0.0180, 0.1300, wz, rz=-sx * 0.6)  # hood chamfer
    pb.box(ano, 0.0025, 0.024, 0.006, sx * 0.0165, 0.1150, wz)  # inner bezel posts
pb.box(ano, 0.036, 0.003, 0.050, 0, 0.1315, wz)                 # hood roof
pb.box(ano, 0.033, 0.0025, 0.006, 0, 0.1265, wz)                # inner bezel top / bottom
pb.box(ano, 0.033, 0.0025, 0.006, 0, 0.1035, wz)
pb.box(M['lens'], 0.031, 0.021, 0.0015, 0, 0.115, wz)           # tinted lens pane (no reticle mesh)

# ---------------------------------------------------------------- folded MBUS sights
pb.box(poly, 0.020, 0.008, 0.024, 0, 0.081, -0.372)
pb.cyl_x(steel, 0.0025, 0.022, 0, 0.080, -0.361, seg=10)
pb.box(poly, 0.022, 0.008, 0.044, 0, 0.081, 0.036)
pb.cyl_x(steel, 0.0025, 0.024, 0, 0.080, 0.056, seg=10)

# ---------------------------------------------------------------- buffer tube + SOPMOD crane stock
pb.box(ano, 0.030, 0.034, 0.003, 0, 0.045, 0.0665)              # end plate
pb.cyl_z(steel, 0.0180, 0.008, 0, BORE, 0.080, seg=12)          # castle nut
pb.cyl_z(ano, 0.0148, 0.200, 0, BORE, 0.165)                    # buffer tube -> z=0.265
pb.box(ano, 0.008, 0.008, 0.180, 0, BORE - 0.016, 0.170)        # tube index rail
pb.box(poly, 0.027, 0.046, 0.140, 0, 0.040, 0.200)              # stock body
for sx in (-1, 1):
    pb.cyl_z(fde, 0.0122, 0.136, sx * 0.0175, 0.052, 0.200, seg=18)   # FDE cheek welds
    pb.cyl_x(steel, 0.0045, 0.003, sx * 0.0135, 0.030, 0.250, seg=12)  # QD sockets
pb.box(poly, 0.012, 0.006, 0.050, 0, 0.0145, 0.165)             # adjustment latch
strut(pb, poly, 0.024, 0.010, 0.016, 0.150, -0.028, 0.266)      # lower toe strut
pb.box(poly, 0.020, 0.050, 0.026, 0, -0.004, 0.256)
pb.box(poly, 0.034, 0.104, 0.008, 0, 0.020, 0.270)              # butt plate
pb.box(rubber, 0.036, 0.108, 0.006, 0, 0.020, 0.277)            # rubber buttpad -> z=0.28
pb.finalize(scene, bevel_width=0.0012, bevel_segments=2)

# ---------------------------------------------------------------- 'Mag': curved 30rd PMAG
mag = MeshAssembly('Mag')
y, z, a, h = 0.012, -0.091, 0.05, 0.032
for i in range(6):
    a += 0.035
    cy, cz = y - math.cos(a) * h / 2, z - math.sin(a) * h / 2
    mag.box(poly, 0.0225, h + 0.003, 0.058, 0, cy, cz, rx=a)
    if i > 0:                                                  # ribs below the magwell only
        for lz in (-0.019, -0.006, 0.007):
            ry_, rz_ = off(cy, cz, a, 0.0, lz)
            mag.box(poly, 0.0245, h + 0.002, 0.007, 0, ry_, rz_, rx=a)
        ry_, rz_ = off(cy, cz, a, 0.0, 0.0265)
        mag.box(poly, 0.0190, h + 0.002, 0.007, 0, ry_, rz_, rx=a)   # rear spine
    y, z = y - math.cos(a) * h, z - math.sin(a) * h
mag.box(fde, 0.0265, 0.007, 0.064, 0, y, z, rx=a)               # ranger floorplate
ry_, rz_ = off(y, z, a, -0.006, 0.010)
mag.box(fde, 0.012, 0.006, 0.036, 0, ry_, rz_, rx=a)            # ranger pull loop
mag.box(poly, 0.016, 0.004, 0.050, 0, 0.0125, -0.089)           # feed lips
mag.cyl_z(M['brass'], 0.0047, 0.044, 0, 0.0150, -0.092, seg=12, r_front=0.0030)  # top round
mag.finalize(scene, bevel_width=0.0012, bevel_segments=2)

# ---------------------------------------------------------------- anchors + export
save_anchors('rifle', {
    'rightGrip': [0.0, GRIP[0], GRIP[1]],
    'leftSupport': [0.0, -0.004, AFG_Z],
    'trigger': [0.0, -0.016, -0.015],
    'muzzle': [0.0, BORE, -0.590],
    'port': [0.019, 0.050, -0.052],
    'sightY': 0.115,
})
export_raw_glb('rifle')
