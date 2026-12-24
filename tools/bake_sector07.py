"""
DEADFALL — Quarantine Sector 07
Headless Blender 4.0.2 architectural shell builder + Cycles raytraced GI / AO lightmap baker.

Coordinate convention:
  Three.js (tx, ty, tz)  <-->  Blender (tx, -tz, ty)
  glTF export uses export_yup=True so exported meshes land at exact Three.js coordinates.

Outputs:
  public/models/sector07_shell.glb      — Static architectural shell (UV0=tiled PBR, UV1=lightmap atlas)
  public/textures/sector07_lightmap.jpg — Cycles raytraced multi-bounce GI irradiance (shell UV1)
  public/textures/sector07_ao.jpg       — Cycles raytraced crevice Ambient Occlusion (shell UV1)
  public/textures/sector07_ground_gi.jpg— Cycles raytraced road GI irradiance (planar [-25..25] XZ)
  public/textures/sector07_ground_ao.jpg— Cycles raytraced road contact AO (planar [-25..25] XZ)
"""

import math
import os
import random
import bpy
import bmesh
from mathutils import Vector, Matrix

ROOT = "/home/antigravity/deadfall-webgpu"
HDR_PATH = os.path.join(ROOT, "public/textures/industrial_sunset_02_puresky_2k.hdr")
HDR_FALLBACK_PATH = os.path.join(ROOT, "public/textures/approaching_storm_2k.hdr")
if not os.path.exists(HDR_PATH):
    HDR_PATH = HDR_FALLBACK_PATH
POLY_BUDGET = 12500
OUT_GLB = os.path.join(ROOT, "public/models/sector07_shell.glb")
OUT_DIR_TEX = os.path.join(ROOT, "public/textures")

# Playable arena extents (matches environment.js ARENA=22, FRONT=23.5)
FRONT = 23.5
SW_IN = 20.1   # sidewalk inner curb line
ROAD_HALF = 25.0

rng = random.Random(0x5EC707)


def to_bl(tx, ty, tz):
    """Three.js (x, y_up, z) -> Blender (x, y_north=-z, z_up=y)."""
    return Vector((tx, -tz, ty))


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_rgb, roughness=0.82, metallic=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (*base_rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def add_box_bm(bm, center_three, size_three, mat_idx=0, rot_y_three=0.0, bevel=0.0):
    """Append a box (Three.js coordinates & dimensions) into a bmesh."""
    sx, sy, sz = size_three
    # In Blender: X=sx, Y=sz, Z=sy
    mat_scale = Matrix.Diagonal((sx, sz, sy, 1.0))
    mat_rot = Matrix.Rotation(rot_y_three, 4, "Z")
    mat_loc = Matrix.Translation(to_bl(*center_three))
    xform = mat_loc @ mat_rot @ mat_scale

    res = bmesh.ops.create_cube(bm, size=1.0, matrix=xform)
    verts = res["verts"]
    vset = set(verts)
    faces = [f for f in bm.faces if all(v in vset for v in f.verts)]
    for f in faces:
        f.material_index = mat_idx

    if bevel > 0.0:
        edges = list({e for f in faces for e in f.edges})
        bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel,
            offset_type="OFFSET",
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )


def build_box_uvs(bm, uv_layer, tile=2.8):
    """Tri-planar world-scale box projection onto UV0 so concrete/brick/asphalt tile crisply."""
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x / tile, co.y / tile
            elif ax >= ay:
                u, v = co.y / tile, co.z / tile
            else:
                u, v = co.x / tile, co.z / tile
            loop[uv_layer].uv = (u, v)


def build_overpass(bm, mats):
    """
    Massive brutalist 3-arch concrete highway viaduct spanning X in [-24.5, 24.5],
    Three.js Z in [-26.2, -17.4] (Blender Y in [17.4, 26.2]).
    """
    m_over = mats["mat_overpass"]
    m_conc = mats["mat_concrete"]
    m_recess = mats["mat_recess"]

    z_front = -17.4
    z_back = -26.2
    z_mid = (z_front + z_back) * 0.5
    depth = abs(z_back - z_front)  # 8.8m deep underpass deck!
    deck_top = 10.6
    spring = 4.6
    rise = 3.5  # arch crown at y = 8.1

    # 4 heavy vertical piers: outer x = +-23.6, inner x = +-7.9
    pier_xs = [-23.4, -7.9, 7.9, 23.4]
    pier_ws = [2.4, 2.2, 2.2, 2.4]

    for px, pw in zip(pier_xs, pier_ws):
        # Main fluted pier shaft
        add_box_bm(bm, (px, spring * 0.5, z_mid), (pw, spring, depth), m_over, bevel=0.06)
        # Stepped concrete plinth base (breaks up floor seam)
        add_box_bm(bm, (px, 0.42, z_mid), (pw + 0.55, 0.84, depth + 0.55), m_conc, bevel=0.05)
        # Upper corbel capital flare supporting the arch springline
        add_box_bm(bm, (px, spring + 0.25, z_mid), (pw + 0.42, 0.5, depth + 0.35), m_conc, bevel=0.04)
        # Vertical recessed pilaster relief on front face
        add_box_bm(bm, (px, 2.6, z_front + 0.12), (pw * 0.55, 4.0, 0.24), m_conc, bevel=0.03)
        # Drainage vertical concrete chase on side
        add_box_bm(bm, (px + (0.75 if px < 0 else -0.75), 5.0, z_front + 0.1), (0.22, 9.6, 0.22), m_over, bevel=0.02)
        # Upper pier shaft carrying the deck between arch spandrels (closes the void above each capital)
        up_lo = spring + 0.5
        up_hi = deck_top - 0.8
        add_box_bm(bm, (px, (up_lo + up_hi) * 0.5, z_mid), (pw, up_hi - up_lo, depth), m_over)

        # Rainwater scupper: hopper head under the deck, stand-off downpipe, wall brackets, outlet shoe
        sx_pipe = px + (0.98 if px < 0 else -0.98)
        add_box_bm(bm, (sx_pipe, 9.66, z_front + 0.24), (0.36, 0.34, 0.36), m_conc)
        add_box_bm(bm, (sx_pipe, 5.25, z_front + 0.27), (0.14, 8.5, 0.14), m_recess)
        for by in (3.0, 7.4):
            add_box_bm(bm, (sx_pipe, by, z_front + 0.15), (0.26, 0.08, 0.30), m_conc)
        add_box_bm(bm, (sx_pipe, 1.0, z_front + 0.41), (0.14, 0.14, 0.42), m_recess)

    # 3 smooth curved vaulted arch spandrels between piers (extruded true ellipse, zero stair-stepping!)
    spans = [(-22.2, -9.0), (-6.8, 6.8), (9.0, 22.2)]
    segs = 20
    for a, b in spans:
        cx = (a + b) * 0.5
        rx = (b - a) * 0.5
        for i in range(segs):
            t0 = math.pi * (1.0 - i / segs)
            t1 = math.pi * (1.0 - (i + 1) / segs)
            x0 = cx + math.cos(t0) * rx
            y0 = spring + math.sin(t0) * rise
            x1 = cx + math.cos(t1) * rx
            y1 = spring + math.sin(t1) * rise
            # Smooth quadrilateral wedge from curved intrados (x0,y0)-(x1,y1) up to deck_top, extruded z_front..z_back
            vf0 = bm.verts.new(to_bl(x0, y0, z_front))
            vf1 = bm.verts.new(to_bl(x1, y1, z_front))
            vf2 = bm.verts.new(to_bl(x1, deck_top, z_front))
            vf3 = bm.verts.new(to_bl(x0, deck_top, z_front))
            vb0 = bm.verts.new(to_bl(x0, y0, z_back))
            vb1 = bm.verts.new(to_bl(x1, y1, z_back))
            vb2 = bm.verts.new(to_bl(x1, deck_top, z_back))
            vb3 = bm.verts.new(to_bl(x0, deck_top, z_back))
            quads = [
                (vf0, vf1, vf2, vf3),  # front face
                (vb1, vb0, vb3, vb2),  # back face
                (vf0, vb0, vb1, vf1),  # smooth curved arch underside (intrados)!
                (vf3, vf2, vb2, vb3),  # top deck
            ]
            for q in quads:
                try:
                    f = bm.faces.new(q)
                    f.material_index = m_over
                    f.smooth = True
                except ValueError:
                    pass

        # Curved protruding concrete archivolt ring (0.14m proud of the front face) following the
        # same true ellipse as the intrados: closed swept quad section, shared verts, no stair-stepping.
        ring_w = 0.28    # radial face width of the ring
        ring_proj = 0.14  # protrusion thickness
        ring_lip = 0.05  # ring drops slightly below the intrados as a drip lip
        ring_y = spring + 0.02  # feet buried inside the pier capitals
        prev = None
        for i in range(segs + 1):
            t = math.pi * (1.0 - i / segs)
            ct, st = math.cos(t), math.sin(t)
            xi = cx + ct * (rx - ring_lip)
            yi = ring_y + st * (rise - ring_lip)
            xo = cx + ct * (rx + ring_w)
            yo = ring_y + st * (rise + ring_w)
            cur = (
                bm.verts.new(to_bl(xi, yi, z_front - 0.02)),
                bm.verts.new(to_bl(xi, yi, z_front + ring_proj)),
                bm.verts.new(to_bl(xo, yo, z_front + ring_proj)),
                bm.verts.new(to_bl(xo, yo, z_front - 0.02)),
            )
            ring_faces = []
            if prev is not None:
                for k in range(4):
                    k2 = (k + 1) % 4
                    ring_faces.append((prev[k], cur[k], cur[k2], prev[k2]))
            if i == 0 or i == segs:
                ring_faces.append(cur)
            for q in ring_faces:
                try:
                    f = bm.faces.new(q)
                    f.material_index = m_conc
                    f.smooth = False
                except ValueError:
                    pass
            prev = cur

        # Clean flush horizontal concrete arch fascia string-course above crown
        add_box_bm(bm, (cx, spring + rise + 0.45, z_front + 0.08), (b - a + 0.2, 0.28, 0.24), m_conc, bevel=0.02)

    # Continuous solid highway box-girder deck cap + cantilevered cornice + parapet
    add_box_bm(bm, (0.0, deck_top - 0.35, z_mid), (49.6, 0.9, depth + 0.5), m_over, bevel=0.05)
    # Front cantilevered drip ledge & concrete safety parapet
    add_box_bm(bm, (0.0, deck_top + 0.15, z_front + 0.32), (49.6, 0.36, 0.65), m_conc, bevel=0.03)
    add_box_bm(bm, (0.0, deck_top + 0.85, z_front + 0.18), (49.4, 1.15, 0.42), m_over, bevel=0.04)
    # Parapet expansion-joint pilasters every 6m
    for px in range(-21, 22, 6):
        add_box_bm(bm, (px, deck_top + 0.88, z_front + 0.32), (0.55, 1.25, 0.24), m_conc, bevel=0.02)
    # Upper highway safety guardrail blocks seated on the parapet + continuous steel top rail
    rail_base = deck_top + 1.425
    for gx in range(-22, 23, 2):
        add_box_bm(bm, (gx, rail_base + 0.21, z_front + 0.18), (1.4, 0.42, 0.34), m_conc)
    add_box_bm(bm, (0.0, rail_base + 0.465, z_front + 0.18), (49.0, 0.09, 0.09), m_recess)

    # Lower containment blast wall sealing back edge of underpass (leaves upper arch open to sky!)
    # Height 3.4m so sky & clouds pour through the vaulted arch openings above it!
    add_box_bm(bm, (0.0, 1.7, -24.8), (48.0, 3.4, 1.1), m_conc, bevel=0.05)
    # Concrete buttresses along containment wall
    for bx in (-18.0, -12.0, -3.5, 3.5, 12.0, 18.0):
        add_box_bm(bm, (bx, 1.4, -24.15), (0.65, 2.8, 0.55), m_over, bevel=0.04)


def build_facade_building(bm, mats, side, along, width, floors, is_brick, canopy=False):
    """
    True 3D urban building facade with recessed window alcoves, projecting sills,
    lintels, vertical pilasters, stepped roof cornice, and recessed dark interiors.
    """
    m_wall = mats["mat_brick"] if is_brick else mats["mat_concrete"]
    m_trim = mats["mat_concrete"] if is_brick else mats["mat_overpass"]
    m_dark = mats["mat_recess"]

    ground_h = 4.1
    floor_h = 3.2
    total_h = ground_h + (floors - 1) * floor_h + 1.1
    body_depth = 6.5

    # Local frame: local +X = along street, local +Y = up, local +Z = out toward street
    if side == "E":
        rot_y = -math.pi / 2
        origin = Vector((FRONT, 0.0, along))
    elif side == "W":
        rot_y = math.pi / 2
        origin = Vector((-FRONT, 0.0, along))
    else:  # "S"
        rot_y = math.pi
        origin = Vector((along, 0.0, FRONT))

    c_r = math.cos(rot_y)
    s_r = math.sin(rot_y)

    def place_local(lx, ly, lz, sx, sy, sz, mat_idx, bevel=0.02):
        # Rotate local (lx, lz) around Y by rot_y (Three.js convention: x' = x*cos + z*sin, z' = -x*sin + z*cos)
        wx = origin.x + lx * c_r + lz * s_r
        wy = origin.y + ly
        wz = origin.z - lx * s_r + lz * c_r
        add_box_bm(bm, (wx, wy, wz), (sx, sy, sz), mat_idx, rot_y_three=rot_y, bevel=bevel)

    # Recessed main backing core (set 0.42m behind front facade plane so bays have real depth!)
    place_local(0.0, total_h * 0.5, -body_depth * 0.5 - 0.38, width, total_h, body_depth, m_wall, bevel=0.03)

    # Front structural facade frame: piers + spandrel horizontal bands -> real 3D recessed openings!
    bays = max(2, int(round(width / 3.1)))
    bay_w = width / bays
    pier_w = 0.72

    # Vertical piers between bays
    for i in range(bays + 1):
        px = -width * 0.5 + i * bay_w
        pw = pier_w * (1.25 if i == 0 or i == bays else 1.0)
        place_local(px, total_h * 0.5, -0.18, pw, total_h, 0.46, m_wall, bevel=0.03)
        # Decorative projecting stone pilaster strip
        place_local(px, total_h * 0.5, 0.08, pw * 0.48, total_h - 0.3, 0.16, m_trim, bevel=0.02)

    # Ground-floor heavy stone plinth & storefront fascia beam
    place_local(0.0, 0.35, -0.05, width + 0.12, 0.7, 0.62, m_trim, bevel=0.03)
    place_local(0.0, ground_h - 0.25, -0.04, width + 0.18, 0.58, 0.66, m_trim, bevel=0.03)

    # Storefront recessed dark openings + mullions
    entry_bay = bays // 2
    for i in range(bays):
        bx = -width * 0.5 + (i + 0.5) * bay_w
        open_w = bay_w - pier_w
        # Deep dark interior recess plane
        place_local(bx, 2.05, -0.36, open_w + 0.06, 2.8, 0.08, m_dark, bevel=0.0)
        # Center storefront mullion
        place_local(bx, 2.05, -0.14, 0.12, 2.75, 0.16, m_trim, bevel=0.01)

        if i == entry_bay:
            # Cantilevered concrete entry canopy + side corbel fins (deeper where it steps out under an awning)
            c_d = 2.4 if canopy else 1.5
            place_local(bx, 3.28, c_d * 0.5 - 0.05, open_w + 0.7, 0.2, c_d, m_trim, bevel=0.03)
            for fs in (-1.0, 1.0):
                place_local(bx + fs * (open_w * 0.5 + 0.2), 2.93, c_d * 0.3, 0.14, 0.5, c_d * 0.6, m_trim, bevel=0.0)
        else:
            # Slight-relief recessed roll-down security shutter: panel, slat ribs, roller housing
            place_local(bx, 1.95, -0.29, open_w, 2.5, 0.05, m_trim, bevel=0.0)
            for ry in (1.2, 1.95, 2.7):
                place_local(bx, ry, -0.255, open_w, 0.06, 0.03, m_trim, bevel=0.0)
            place_local(bx, 3.31, -0.24, open_w, 0.28, 0.16, m_trim, bevel=0.0)

    # Optional concrete awning / canopy slab over storefront (huge soft shadow underneath!)
    if canopy:
        place_local(0.0, ground_h - 0.55, 0.85, width * 0.92, 0.22, 1.85, m_trim, bevel=0.03)

    # Upper floor spandrel walls, deep window reveals, projecting sills & lintels
    for f in range(1, floors):
        floor_base = ground_h + (f - 1) * floor_h
        # Spandrel below window
        place_local(0.0, floor_base + 0.5, -0.18, width, 1.0, 0.42, m_wall, bevel=0.02)
        # Spandrel above window
        place_local(0.0, floor_base + floor_h - 0.25, -0.18, width, 0.55, 0.42, m_wall, bevel=0.02)

        win_cy = floor_base + 1.82
        win_h = 1.72
        for i in range(bays):
            bx = -width * 0.5 + (i + 0.5) * bay_w
            open_w = bay_w - pier_w
            # Dark recessed window glazing plane
            place_local(bx, win_cy, -0.36, open_w + 0.04, win_h + 0.04, 0.08, m_dark, bevel=0.0)
            # Window center vertical & horizontal sash bar
            place_local(bx, win_cy, -0.26, 0.08, win_h, 0.08, m_trim, bevel=0.0)
            place_local(bx, win_cy + 0.12, -0.26, open_w, 0.08, 0.08, m_trim, bevel=0.0)
            # Projecting stone sill + lintel
            place_local(bx, win_cy - win_h * 0.5 - 0.06, 0.08, open_w + 0.26, 0.14, 0.34, m_trim, bevel=0.02)
            place_local(bx, win_cy + win_h * 0.5 + 0.09, 0.05, open_w + 0.28, 0.22, 0.28, m_trim, bevel=0.02)
            # Staggered AC unit on a ledge resting on the sill: ledge slab, condenser box, dark grille
            if (f + i) % 3 == 0:
                ax = bx + open_w * 0.18
                sill_top = win_cy - win_h * 0.5 + 0.01
                place_local(ax, sill_top + 0.035, 0.42, 0.96, 0.07, 0.5, m_trim, bevel=0.0)
                place_local(ax, sill_top + 0.33, 0.40, 0.82, 0.52, 0.46, m_trim, bevel=0.0)
                place_local(ax, sill_top + 0.33, 0.64, 0.6, 0.36, 0.03, m_dark, bevel=0.0)

    # Heavy projecting roof cornice + stepped parapet wall
    place_local(0.0, total_h - 0.45, 0.24, width + 0.42, 0.42, 0.85, m_trim, bevel=0.03)
    place_local(0.0, total_h + 0.15, -0.12, width + 0.12, 0.85, 0.45, m_wall, bevel=0.03)
    # Rooftop elevator bulkhead seated into the roof slab + overhanging cap (breaks skyline silhouette!)
    blk_x = rng.uniform(-width * 0.2, width * 0.2)
    place_local(blk_x, total_h + 1.1, -2.4, 2.8, 2.3, 2.4, m_trim, bevel=0.04)
    place_local(blk_x, total_h + 2.32, -2.4, 3.1, 0.14, 2.7, m_wall, bevel=0.0)
    # Two chimney stacks with cap slabs, front and rear of the roof
    for ch_x, ch_z in ((-width * 0.36, -1.3), (width * 0.36, -4.2)):
        place_local(ch_x, total_h + 0.85, ch_z, 0.7, 1.7, 0.7, m_wall, bevel=0.0)
        place_local(ch_x, total_h + 1.76, ch_z, 0.86, 0.12, 0.86, m_trim, bevel=0.0)


def build_sidewalks_and_barricades(bm, mats):
    """Beveled sidewalks + quarantine avenue-mouth containment walls."""
    m_sw = mats["mat_sidewalk"]
    m_trim = mats["mat_overpass"]
    m_conc = mats["mat_concrete"]

    sw_w = (FRONT + 0.4) - SW_IN
    sw_c = SW_IN + sw_w * 0.5

    # East & West sidewalks (split at Z in [-6.5, 6.5] for avenue mouths)
    for sx in (-1.0, 1.0):
        for z0, z1 in ((-24.8, -6.5), (6.5, 23.8)):
            ln = z1 - z0
            zc = (z0 + z1) * 0.5
            add_box_bm(bm, (sx * sw_c, 0.08, zc), (sw_w, 0.16, ln), m_sw, bevel=0.02)
            # Raised chamfered curbstone
            add_box_bm(bm, (sx * (SW_IN - 0.14), 0.10, zc), (0.30, 0.20, ln), m_trim, bevel=0.035)

    # South sidewalks (split at X in [-6.5, 6.5])
    for x0, x1 in ((-SW_IN, -6.5), (6.5, SW_IN)):
        ln = x1 - x0
        xc = (x0 + x1) * 0.5
        add_box_bm(bm, (xc, 0.08, sw_c), (ln, 0.16, sw_w), m_sw, bevel=0.02)
        add_box_bm(bm, (xc, 0.10, SW_IN - 0.14), (ln, 0.20, 0.30), m_trim, bevel=0.035)

    # Reinforced concrete quarantine walls sealing the 3 avenue mouths (E, W, S)
    # Height 3.4m so sky & surrounding roofline stay open above them!
    for side in ("E", "W", "S"):
        if side == "E":
            add_box_bm(bm, (FRONT - 0.1, 1.7, 0.0), (0.95, 3.4, 13.4), m_conc, bevel=0.04)
            for bz in (-4.8, 0.0, 4.8):
                add_box_bm(bm, (FRONT - 0.72, 1.35, bz), (0.55, 2.7, 0.58), m_trim, bevel=0.03)
        elif side == "W":
            add_box_bm(bm, (-FRONT + 0.1, 1.7, 0.0), (0.95, 3.4, 13.4), m_conc, bevel=0.04)
            for bz in (-4.8, 0.0, 4.8):
                add_box_bm(bm, (-FRONT + 0.72, 1.35, bz), (0.55, 2.7, 0.58), m_trim, bevel=0.03)
        else:
            add_box_bm(bm, (0.0, 1.7, FRONT - 0.1), (13.4, 3.4, 0.95), m_conc, bevel=0.04)
            for bx in (-4.8, 0.0, 4.8):
                add_box_bm(bm, (bx, 1.35, FRONT - 0.72), (0.58, 2.7, 0.55), m_trim, bevel=0.03)


def build_bake_occluders():
    """
    Temporary proxy occluders matching static props/vehicles in environment.js
    so the baked road GI & AO include real soft contact shadows underneath cars,
    tarped barricade, container, checkpoint, and barriers! Deleted before exporting sector07_shell.glb.
    """
    bm = bmesh.new()
    # Police cruiser (-4.8, -2.8, rot 0.55)
    add_box_bm(bm, (-4.8, 0.78, -2.8), (4.6, 1.35, 1.9), 0, rot_y_three=0.55)
    # Burning wreck (9.5, -10.5, rot 2.45)
    add_box_bm(bm, (9.5, 0.76, -10.5), (4.5, 1.32, 1.88), 0, rot_y_three=2.45)
    # South sedan (6.2, 12.2, rot 1.3)
    add_box_bm(bm, (6.2, 0.78, 12.2), (4.5, 1.35, 1.88), 0, rot_y_three=1.3)
    # NW sedan (-11.5, -12.8, rot -0.35)
    add_box_bm(bm, (-11.5, 0.78, -12.8), (4.5, 1.35, 1.88), 0, rot_y_three=-0.35)
    # Tarped car / barricade (15.2, -2.6, rot 0.35)
    add_box_bm(bm, (15.2, 0.75, -2.6), (4.4, 1.5, 1.9), 0, rot_y_three=0.35)
    # Shipping container (13.2, 14.8, rot 0.08)
    add_box_bm(bm, (13.2, 1.3, 14.8), (10.5, 2.6, 2.44), 0, rot_y_three=0.08)
    # Sandbag checkpoint walls (-13.5, -5.8..-2.0 and 2.0..5.8)
    add_box_bm(bm, (-13.5, 0.55, -3.9), (0.65, 1.1, 3.8), 0)
    add_box_bm(bm, (-13.5, 0.55, 3.9), (0.65, 1.1, 3.8), 0)
    # Tarped cars along curbs
    add_box_bm(bm, (18.2, 0.75, -11.8), (4.2, 1.45, 1.85), 0, rot_y_three=math.pi / 2 + 0.05)
    add_box_bm(bm, (-12.5, 0.75, 18.2), (4.2, 1.45, 1.85), 0, rot_y_three=0.05)

    mesh = bpy.data.meshes.new("BakeOccluders")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("BakeOccluders", mesh)
    mat = make_mat("mat_occ", (0.18, 0.19, 0.20), roughness=0.85)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def setup_world_and_lights():
    scene = bpy.context.scene
    world = bpy.data.worlds.new("StormWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.28

    env_tex = nt.nodes.new("ShaderNodeTexEnvironment")
    if os.path.exists(HDR_PATH):
        env_tex.image = bpy.data.images.load(HDR_PATH)
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Rotation"].default_value = (0.0, 0.0, 0.45)

    nt.links.new(tex_coord.outputs["Generated"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], env_tex.inputs["Vector"])
    nt.links.new(env_tex.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Raking apocalyptic dusk sun (7-degree angular size: long amber shafts with tight but soft penumbra)
    sun_data = bpy.data.lights.new("Sunbreak", type="SUN")
    sun_data.energy = 1.65
    sun_data.color = (1.0, 0.66, 0.36)
    sun_data.angle = math.radians(7.0)
    sun_obj = bpy.data.objects.new("Sunbreak", sun_data)
    # Match Three.js sun position (-36, 18, -42) -> shining toward (0,0,0)
    sun_obj.location = to_bl(-36, 18, -42)
    direction = (to_bl(0, 0, 0) - sun_obj.location).normalized()
    sun_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(sun_obj)

    def add_point(name, tx, ty, tz, color, energy, radius=0.55):
        ld = bpy.data.lights.new(name, type="POINT")
        ld.color = color
        ld.energy = energy
        ld.shadow_soft_size = radius
        lo = bpy.data.objects.new(name, ld)
        lo.location = to_bl(tx, ty, tz)
        bpy.context.collection.objects.link(lo)

    # Practical warm fire bounces (barrel + burning car engine bay)
    add_point("FireBarrel1", 3.6, 1.35, 3.2, (1.0, 0.36, 0.09), 360.0, 0.45)
    add_point("FireWreck", 9.8, 1.45, -10.0, (1.0, 0.32, 0.08), 640.0, 0.75)

    # Sodium streetlamp pools
    for i, (lx, lz) in enumerate(((8.8, -8.8), (-8.8, -8.8), (8.8, 8.8), (-8.8, 8.8))):
        add_point(f"Lamp_{i}", lx, 5.8, lz, (1.0, 0.62, 0.26), 320.0, 0.6)

    # Cold tactical floodlight illuminating sandbag checkpoint
    add_point("FloodBounce", -15.5, 7.6, -7.2, (0.68, 0.84, 1.0), 720.0, 0.9)

    # Police cruiser subtle red/blue emergency bounce onto nearby asphalt & barriers
    add_point("CruiserRed", -5.2, 1.8, -3.1, (1.0, 0.08, 0.05), 150.0, 0.4)
    add_point("CruiserBlue", -4.4, 1.8, -2.5, (0.08, 0.28, 1.0), 175.0, 0.4)


def configure_cycles(samples=36):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = False
    scene.cycles.use_preview_denoising = False
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.03
    scene.cycles.max_bounces = 3
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 1
    scene.cycles.transmission_bounces = 0
    scene.cycles.transparent_max_bounces = 1
    scene.cycles.sample_clamp_direct = 6.0
    scene.cycles.sample_clamp_indirect = 2.5
    scene.render.bake.margin = 8
    scene.render.bake.margin_type = "EXTEND"
    scene.render.bake.use_clear = True
    # Use Standard view transform when saving raw linear/sRGB lightmaps (no double tonemapping!)
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0


def bake_object_map(obj, img_name, size, bake_type, uv_name, out_png, samples=36):
    scene = bpy.context.scene
    scene.cycles.samples = samples

    img = bpy.data.images.new(img_name, width=size, height=size, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "sRGB"

    # Point every material on obj to an active Image Texture node for baking
    tex_nodes = []
    for mat in obj.data.materials:
        nt = mat.node_tree
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        for n in nt.nodes:
            n.select = False
        node.select = True
        nt.nodes.active = node
        tex_nodes.append((nt, node))

    # Activate target UV layer for bake
    uv_layers = obj.data.uv_layers
    uv_layers.active = uv_layers[uv_name]
    uv_layers[uv_name].active_render = True

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    if bake_type == "GI":
        scene.render.bake.use_pass_direct = True
        scene.render.bake.use_pass_indirect = True
        scene.render.bake.use_pass_color = False
        bpy.ops.object.bake(type="DIFFUSE")
    elif bake_type == "AO":
        if hasattr(scene.world, "light_settings") and hasattr(scene.world.light_settings, "distance"):
            scene.world.light_settings.distance = 3.5
        if hasattr(scene.cycles, "fast_gi_distance"):
            scene.cycles.fast_gi_distance = 3.5
        bpy.ops.object.bake(type="AO")

    img.filepath_raw = out_png
    img.file_format = "PNG"
    img.save()

    # Clean up temporary bake image nodes
    for nt, node in tex_nodes:
        nt.nodes.remove(node)
    bpy.data.images.remove(img)
    print(f"[BAKE] Saved {out_png} ({size}x{size}, {bake_type}, {samples} spp)")


def main():
    clear_scene()
    os.makedirs(OUT_DIR_TEX, exist_ok=True)
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)

    # Create 5 clean named materials (realistic muted base albedos for physically accurate GI bounce)
    mat_defs = [
        ("mat_overpass", (0.28, 0.29, 0.30), 0.80),
        ("mat_concrete", (0.38, 0.38, 0.37), 0.78),
        ("mat_brick",    (0.32, 0.21, 0.18), 0.88),
        ("mat_sidewalk", (0.40, 0.40, 0.39), 0.74),
        ("mat_recess",   (0.05, 0.06, 0.08), 0.25),
    ]
    mat_objs = [make_mat(n, rgb, r) for n, rgb, r in mat_defs]
    mats = {n: idx for idx, (n, _, _) in enumerate(mat_defs)}

    bm = bmesh.new()

    # 1. Overpass viaduct (north)
    build_overpass(bm, mats)

    # 2. Sidewalks + avenue mouth quarantine walls
    build_sidewalks_and_barricades(bm, mats)

    # 3. Framing 3D recessed urban buildings (East, West, South)
    buildings = [
        # East (x = +23.5)
        ("E", -14.8, 12.2, 4, True,  True),
        ("E",  15.0, 12.8, 3, False, True),
        # West (x = -23.5)
        ("W", -14.8, 12.2, 3, False, False),
        ("W",  15.0, 12.8, 4, True,  True),
        # South (z = +23.5)
        ("S", -15.2, 12.4, 4, True,  True),
        ("S",  15.2, 12.4, 3, False, False),
    ]
    for side, along, width, floors, is_brick, canopy in buildings:
        build_facade_building(bm, mats, side, along, width, floors, is_brick, canopy)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Build UV0 (tiled world-scale box projection) before creating mesh
    uv0 = bm.loops.layers.uv.new("UVMap_Tile")
    build_box_uvs(bm, uv0, tile=2.8)

    shell_mesh = bpy.data.meshes.new("Sector07Shell")
    bm.to_mesh(shell_mesh)
    bm.free()

    for m in mat_objs:
        shell_mesh.materials.append(m)

    n_polys = len(shell_mesh.polygons)
    status = "OK" if n_polys <= POLY_BUDGET else "OVER BUDGET"
    print(f"[SHELL] {n_polys} polys (budget {POLY_BUDGET}) — {status}")

    shell_obj = bpy.data.objects.new("Sector07Shell", shell_mesh)
    bpy.context.collection.objects.link(shell_obj)

    # Create UV1 (UVMap_Light) via Smart UV Project with tight margin for high texel density
    uv1 = shell_mesh.uv_layers.new(name="UVMap_Light")
    shell_mesh.uv_layers.active = uv1
    bpy.ops.object.select_all(action="DESELECT")
    shell_obj.select_set(True)
    bpy.context.view_layer.objects.active = shell_obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(68.0), island_margin=0.0025, area_weight=0.0, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Build road ground plane (50m x 50m covering [-25, 25] XZ) for ground GI + contact AO baking
    g_bm = bmesh.new()
    v0 = g_bm.verts.new(to_bl(-ROAD_HALF, 0.0,  ROAD_HALF))
    v1 = g_bm.verts.new(to_bl( ROAD_HALF, 0.0,  ROAD_HALF))
    v2 = g_bm.verts.new(to_bl( ROAD_HALF, 0.0, -ROAD_HALF))
    v3 = g_bm.verts.new(to_bl(-ROAD_HALF, 0.0, -ROAD_HALF))
    face = g_bm.faces.new((v0, v1, v2, v3))
    g_uv = g_bm.loops.layers.uv.new("UVMap_Ground")
    # Planar UV matching Three.js PlaneGeometry(50, 50).rotateX(-PI/2):
    # u = (x + 25)/50, v = (25 - z)/50 -> check corners:
    # (-25, +25) -> u=0, v=0 ; (+25, +25) -> u=1, v=0 ; (+25, -25) -> u=1, v=1 ; (-25, -25) -> u=0, v=1
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, uv_co in zip(face.loops, uvs):
        loop[g_uv].uv = uv_co

    ground_mesh = bpy.data.meshes.new("Sector07Ground")
    g_bm.to_mesh(ground_mesh)
    g_bm.free()
    ground_mesh.materials.append(make_mat("mat_asphalt", (0.14, 0.15, 0.16), roughness=0.55))
    ground_obj = bpy.data.objects.new("Sector07Ground", ground_mesh)
    bpy.context.collection.objects.link(ground_obj)

    # Add temporary vehicle/barricade occluders for realistic baked contact shadows & bounce
    occ_obj = build_bake_occluders()

    # Lighting + Cycles config
    setup_world_and_lights()
    configure_cycles(samples=36)

    # Bake 4 Cycles raytraced maps!
    raw_shell_gi = os.path.join(OUT_DIR_TEX, "_raw_shell_gi.png")
    raw_shell_ao = os.path.join(OUT_DIR_TEX, "_raw_shell_ao.png")
    raw_ground_gi = os.path.join(OUT_DIR_TEX, "_raw_ground_gi.png")
    raw_ground_ao = os.path.join(OUT_DIR_TEX, "_raw_ground_ao.png")

    bake_object_map(shell_obj, "ShellGI", 1024, "GI", "UVMap_Light", raw_shell_gi, samples=48)
    bake_object_map(shell_obj, "ShellAO", 1024, "AO", "UVMap_Light", raw_shell_ao, samples=28)
    bake_object_map(ground_obj, "GroundGI", 1024, "GI", "UVMap_Ground", raw_ground_gi, samples=56)
    bake_object_map(ground_obj, "GroundAO", 1024, "AO", "UVMap_Ground", raw_ground_ao, samples=28)

    # Delete occluders & ground plane before exporting static shell GLB
    bpy.data.objects.remove(occ_obj, do_unlink=True)
    bpy.data.objects.remove(ground_obj, do_unlink=True)

    # Make sure UV0 (UVMap_Tile) is active first, UV1 (UVMap_Light) is second (TEXCOORD_1)
    shell_mesh.uv_layers.active_index = 0
    shell_mesh.uv_layers[0].active_render = True

    bpy.ops.object.select_all(action="DESELECT")
    shell_obj.select_set(True)
    bpy.context.view_layer.objects.active = shell_obj

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    print(f"[EXPORT] Wrote {OUT_GLB} ({len(shell_mesh.polygons)} polys, {len(shell_mesh.uv_layers)} UV sets)")


if __name__ == "__main__":
    main()
