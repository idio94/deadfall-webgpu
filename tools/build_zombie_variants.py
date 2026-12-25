"""DEADFALL — build 4 rigged + animated zombie GLBs from public/models/Soldier.glb.

Run headless (Blender 4.0.2):  blender -b -P tools/build_zombie_variants.py
Outputs: public/models/zombie_{walker,runner,brute,spitter}.glb + tools/preview_zombies.png
All geometry edits happen in the skinned mesh's local rest space, measured in units of the
rig's own hips->head distance (U), so the script is independent of the import scale.
"""
import bpy, bmesh, math, os, re, tempfile
import numpy as np
from mathutils import Matrix, Vector

try:
    from PIL import Image, ImageDraw, ImageFilter
except ImportError:  # Blender's bundled Python may lack Pillow -> coarser numpy-only masks
    Image = None
    print('[zombies] WARNING: Pillow not found, using numpy fallback for UV region masks')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS = os.path.join(ROOT, 'public', 'models')
SRC = os.path.join(MODELS, 'Soldier.glb')
HDR = os.path.join(ROOT, 'public', 'textures', 'industrial_sunset_02_puresky_2k.hdr')
PREVIEW = os.path.join(ROOT, 'tools', 'preview_zombies.png')
TEXDIR = tempfile.mkdtemp(prefix='deadfall_zombie_tex_')
SIZE = 512
XS = (-2.1, -0.7, 0.7, 2.1)
TORSO, ARMS, HEAD, HANDS, ALL = r'^spine\d?$', r'(shoulder|arm)$', r'^(neck|head)$', r'hand', r'.'
FINGERS = r'hand(thumb|index|middle|ring|pinky)'


def short(name):  # 'mixamorig:LeftArm' / 'mixamorigLeftArm' -> 'leftarm'
    return name.split(':')[-1].lower().replace('mixamorig', '')


def principled(mat):
    return next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


class Skin:
    """Numpy view of one skinned mesh: rest positions, normals, bone frames and weights."""

    def __init__(s, ob, arm):
        s.ob, s.me, n = ob, ob.data, len(ob.data.vertices)
        s.co, s.no = np.empty(n * 3, 'f'), np.empty(n * 3, 'f')
        s.me.vertices.foreach_get('co', s.co)
        s.me.vertices.foreach_get('normal', s.no)
        s.co, s.no = s.co.reshape(n, 3).astype(float), s.no.reshape(n, 3).astype(float)
        M, bones = ob.matrix_world.inverted() @ arm.matrix_world, arm.data.bones
        s.real = {short(b.name): b.name for b in bones}
        s.head = h = {short(b.name): np.array(M @ b.head_local) for b in bones}
        s.U = float(np.linalg.norm(h['head'] - h['hips']))
        s.up = (h['head'] - h['hips']) / s.U
        side = h['leftarm'] - h['rightarm']
        side = side - s.up * side.dot(s.up)
        s.side = side / np.linalg.norm(side)          # character's left
        s.front = np.cross(s.side, s.up)              # character's facing direction
        s.axis = {}
        for b in bones:
            k = short(b.name)
            tip = b.children[0].head_local if len(b.children) == 1 else b.tail_local
            d = np.array(M @ tip) - h[k]
            L = np.linalg.norm(d)
            s.axis[k] = s.up if (re.match(r'spine|hips|neck|head', k) or L < 1e-9) else d / L
        names = [short(g.name) for g in ob.vertex_groups]
        s.w = {k: np.zeros(n) for k in names}
        for v in s.me.vertices:
            for g in v.groups:
                s.w[names[g.group]][v.index] = g.weight

    def W(s, pat):  # summed weight of every vertex group whose short name matches
        out = np.zeros(len(s.co))
        for k, w in s.w.items():
            if re.search(pat, k):
                out += w
        return np.clip(out, 0.0, 1.0)

    def reshape(s, pat, f, normal=False):
        """Scale radially around matching bone axes by (1+f), or push f*radius along normals."""
        d = np.zeros_like(s.co)
        for k, w in s.w.items():
            if re.search(pat, k) and k in s.head:
                rel = s.co - s.head[k]
                r = rel - np.outer(rel @ s.axis[k], s.axis[k])
                d += (s.no * np.linalg.norm(r, axis=1, keepdims=True) if normal else r) * f * w[:, None]
        s.co += d

    def T(s, bone, off, scale, rot=None):  # placement matrix: offsets/scales in U along (left, front, up)
        p = s.head[bone] + (s.side * off[0] + s.front * off[1] + s.up * off[2]) * s.U
        m = Matrix.Translation(p.tolist()) @ Matrix(np.column_stack([s.side, -s.front, s.up]).tolist()).to_4x4()
        if rot is not None:
            m = m @ rot
        return m @ Matrix.Diagonal((scale[0] * s.U, scale[1] * s.U, scale[2] * s.U, 1.0))

    def flush(s):
        s.me.vertices.foreach_set('co', s.co.astype('f').ravel())
        s.me.update()


class Gear:
    """Hard-surface / organic attachments built in one bmesh, each part weighted 100% to a bone."""

    def __init__(s, S, name):
        s.S, s.name, s.bm, s.groups, s.mats = S, name, bmesh.new(), [], []
        s.dl = s.bm.verts.layers.deform.verify()
        s.vd, s.fd = s.bm.verts.layers.int.new('done'), s.bm.faces.layers.int.new('done')

    def add(s, kind, bone, mat, T, bevel=0.0, smooth=False):
        bm = s.bm
        if kind == 'cube':
            bmesh.ops.create_cube(bm, size=1.0, matrix=T)
        elif kind == 'cyl':
            bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=0.5, radius2=0.5, depth=1.0, matrix=T)
        else:
            bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.5, matrix=T)
        if bevel:  # cubes: every edge; cylinders: cap rims only
            edges = [e for e in bm.edges if not e.verts[0][s.vd]
                     and (kind != 'cyl' or any(len(f.verts) > 4 for f in e.link_faces))]
            bmesh.ops.bevel(bm, geom=edges, offset=bevel * s.S.U, segments=2, affect='EDGES', profile=0.5)
        group = s.S.real[bone]
        if group not in s.groups:
            s.groups.append(group)
        if mat not in s.mats:
            s.mats.append(mat)
        gi, mi = s.groups.index(group), s.mats.index(mat)
        for v in bm.verts:
            if not v[s.vd]:
                v[s.dl][gi], v[s.vd] = 1.0, 1
        for f in bm.faces:
            if not f[s.fd]:
                f.material_index, f.smooth, f[s.fd] = mi, bool(smooth and len(f.verts) <= 4), 1

    def finish(s, arm):
        me, src = bpy.data.meshes.new(s.name), s.S.ob
        s.bm.to_mesh(me)
        s.bm.free()
        for m in s.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(s.name, me)
        src.users_collection[0].objects.link(ob)
        ob.parent = src.parent                         # same local space as the body mesh
        ob.matrix_parent_inverse, ob.matrix_basis = src.matrix_parent_inverse.copy(), src.matrix_basis.copy()
        for g in s.groups:
            ob.vertex_groups.new(name=g)
        ob.modifiers.new('Armature', 'ARMATURE').object = arm


def pbr(name, col, metal=0.0, rough=0.7, emit=None, strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = principled(m)
    b.inputs['Base Color'].default_value = (*col, 1.0)
    b.inputs['Metallic'].default_value, b.inputs['Roughness'].default_value = metal, rough
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1.0)
        b.inputs['Emission Strength'].default_value = strength
    return m


def tint_visor(V, col, rough=0.4, emit=None, strength=0.0):
    for m in (V.me.materials if V else []):
        b = principled(m)
        for l in list(b.inputs['Base Color'].links):
            m.node_tree.links.remove(l)
        b.inputs['Base Color'].default_value, b.inputs['Roughness'].default_value = (*col, 1.0), rough
        if emit:
            b.inputs['Emission Color'].default_value = (*emit, 1.0)
            b.inputs['Emission Strength'].default_value = strength


# ---------------------------------------------------------------- texture painting (row 0 = v 0)
def uv_mask(S, pat):
    """Rasterise per-vertex bone weights into UV space -> SIZE x SIZE float mask."""
    me, w = S.me, S.W(pat)
    if not me.uv_layers.active:
        return np.ones((SIZE, SIZE))
    uv = np.empty(len(me.loops) * 2, 'f')
    me.uv_layers.active.data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2) * SIZE
    if Image:
        im, pts, wl = Image.new('L', (SIZE, SIZE), 0), uv.tolist(), w.tolist()
        draw = ImageDraw.Draw(im)
        for p in me.polygons:
            val = int(255 * sum(wl[v] for v in p.vertices) / len(p.vertices))
            if val > 0:
                draw.polygon([tuple(pts[i]) for i in p.loop_indices], fill=val)
        return np.asarray(im.filter(ImageFilter.GaussianBlur(2.5)), 'f') / 255.0
    lv = np.empty(len(me.loops), 'i')
    me.loops.foreach_get('vertex_index', lv)
    ix, m = np.clip(uv.astype(int), 0, SIZE - 1), np.zeros((SIZE, SIZE))
    np.maximum.at(m, (ix[:, 1], ix[:, 0]), w[lv])
    for _ in range(6):  # crude dilation to close gaps between UV sample points
        m = np.maximum.reduce([m, np.roll(m, 1, 0), np.roll(m, -1, 0), np.roll(m, 1, 1), np.roll(m, -1, 1)])
    return m


def fbm(rng, n=28):  # smooth organic 0..1 noise from random plane waves
    y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE
    out = np.zeros((SIZE, SIZE))
    for _ in range(n):
        f, a = 2.0 ** rng.uniform(1, 6), rng.uniform(0, 2 * math.pi)
        out += np.sin(2 * math.pi * f * (x * math.cos(a) + y * math.sin(a)) + rng.uniform(0, 6.28)) / f ** 0.6
    return (out - out.min()) / (np.ptp(out) + 1e-9)


def splats(rng, region, n, r0, r1, stretch):  # blobs / streaks scattered inside a region mask
    a, p = np.zeros((SIZE, SIZE)), region.ravel().astype(float) + 1e-4
    for i in rng.choice(SIZE * SIZE, n, p=p / p.sum()):
        cy, cx = divmod(int(i), SIZE)
        r = rng.uniform(r0, r1)
        ry = r * stretch
        y0, y1, x0, x1 = max(0, int(cy - ry)), min(SIZE, int(cy + ry) + 1), max(0, int(cx - r)), min(SIZE, int(cx + r) + 1)
        yy, xx = np.mgrid[y0:y1, x0:x1]
        d = ((xx - cx) / r) ** 2 + ((yy - cy) / ry) ** 2
        a[y0:y1, x0:x1] = np.maximum(a[y0:y1, x0:x1], np.clip(1.4 - 1.4 * d, 0, 1))
    if Image:
        a = np.asarray(Image.fromarray((a * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(0.8)), 'f') / 255.0
    return a


def texturize(S, name, rng, A, B, bpat, skin, spat, sk, layers, rough=0.85, metal=0.0):
    """Regrade Soldier's diffuse: lum * (A..B cloth tints) -> necrotic skin -> splat layers."""
    mat = S.me.materials[0]
    nt, bsdf = mat.node_tree, principled(mat)
    lk = bsdf.inputs['Base Color'].links
    tex = lk[0].from_node if (lk and lk[0].from_node.type == 'TEX_IMAGE') else (
        next((n for n in nt.nodes if n.type == 'TEX_IMAGE' and n.image), None) or nt.nodes.new('ShaderNodeTexImage'))
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    src = np.full((SIZE, SIZE, 4), 0.5, 'f')
    if tex.image and tex.image.size[0] > 0:
        tmp = tex.image.copy()
        tmp.scale(SIZE, SIZE)
        flat = np.empty(SIZE * SIZE * 4, 'f')
        tmp.pixels.foreach_get(flat)
        src = flat.reshape(SIZE, SIZE, 4)
        bpy.data.images.remove(tmp)
    masks = {}

    def m(pat):
        if pat not in masks:
            masks[pat] = uv_mask(S, pat)
        return masks[pat]

    lum = src[..., :3] @ np.array([0.299, 0.587, 0.114])
    lum = np.clip(lum / (lum.mean() + 1e-6), 0.2, 2.2)[..., None]
    n1, n2 = fbm(rng), fbm(rng)
    mb = np.clip(m(bpat) * (0.25 + 1.3 * n1), 0, 1)[..., None]
    rgb = lum * (np.array(A) * (1 - mb) + np.array(B) * mb) * (0.7 + 0.6 * n2[..., None])
    ms = (m(spat) * sk)[..., None]
    rgb = rgb * (1 - ms) + np.array(skin) * (0.55 + 0.45 * lum) * (0.8 + 0.4 * n1[..., None]) * ms
    for col, pat, n, r0, r1, stretch, op in layers:
        a = np.clip(splats(rng, m(pat), n, r0, r1, stretch) * (0.45 + 0.8 * n2) * op, 0, 1)[..., None]
        rgb = rgb * (1 - a) + np.array(col) * (0.6 + 0.4 * lum) * a
    rgb = np.clip(rgb + rng.normal(0, 0.012, rgb.shape), 0, 1)
    img = bpy.data.images.new(name + '_diffuse', SIZE, SIZE, alpha=False)
    img.pixels.foreach_set(np.dstack([rgb, np.ones((SIZE, SIZE))]).astype('f').ravel())
    img.filepath_raw, img.file_format = os.path.join(TEXDIR, name + '_diffuse.png'), 'PNG'
    img.save()
    tex.image = img
    for k, v in (('Metallic', metal), ('Roughness', rough)):
        if not bsdf.inputs[k].is_linked:
            bsdf.inputs[k].default_value = v


BLOOD, GRIME = (0.24, 0.02, 0.02), (0.03, 0.03, 0.02)


# ---------------------------------------------------------------- the four variants
def walker(S, V, arm, rng):
    for s in filter(None, (S, V)):  # head thrust + skull tilt + lopsided hunched shoulders
        h = s.W(HEAD)[:, None]
        hgt = np.clip(((s.co - s.head['head']) @ s.up) / (0.3 * s.U), 0, 1)[:, None]
        s.co += (s.front * 0.06 - s.up * 0.02 + s.side * 0.035 * hgt) * s.U * h
        s.co += (s.up * 0.05 + s.front * 0.05) * s.U * s.W(r'^leftshoulder$')[:, None]
        s.co -= s.up * 0.025 * s.U * s.W(r'^rightshoulder$')[:, None]
        s.co += s.front * 0.03 * s.U * s.W(r'^spine2$')[:, None]
    if V:  # cracked, recessed visor: sunk into the helmet (deeper on one side) + jagged shards
        lat = (V.co - V.head['head']) @ V.side
        V.co -= V.front * V.U * (0.012 + 0.02 * (lat > 0))[:, None]
        V.co += V.front * rng.normal(0, 0.006 * V.U, (len(V.co), 1))
        V.flush()
        tint_visor(V, (0.05, 0.012, 0.01), rough=0.55)
    texturize(S, 'zombie_walker', rng, (0.10, 0.11, 0.09), (0.21, 0.23, 0.12), TORSO + '|' + ARMS,
              (0.50, 0.56, 0.46), HEAD, 0.6,
              [(BLOOD, TORSO + '|' + ARMS, 70, 3, 14, 2.5, 0.85), (GRIME, ALL, 120, 4, 22, 1.0, 0.6),
               ((0.30, 0.03, 0.03), HEAD, 34, 2, 9, 2.0, 0.85)])


def runner(S, V, arm, rng):
    if V:
        bpy.data.objects.remove(V.ob, do_unlink=True)
    S.reshape(TORSO + '|' + ARMS, -0.20)               # gaunt torso / shoulders / arms
    S.reshape(r'leg$', -0.08)
    for sd in ('left', 'right'):                       # bony claws: stretch fingers away from the wrist
        if sd + 'hand' in S.head:
            wf = S.W('^' + sd + FINGERS)[:, None]
            S.co += (S.co - S.head[sd + 'hand']) * 0.24 * wf
    S.reshape(FINGERS, -0.28)
    texturize(S, 'zombie_runner', rng, (0.08, 0.08, 0.09), (0.24, 0.06, 0.07), TORSO + '|' + ARMS,
              (0.62, 0.64, 0.55), HEAD + '|' + HANDS, 0.95,
              [((0.28, 0.015, 0.02), TORSO, 110, 4, 20, 2.2, 0.95), ((0.26, 0.02, 0.02), HEAD, 45, 3, 12, 1.6, 0.9),
               (GRIME, ALL, 90, 4, 20, 1.0, 0.55)], rough=0.9)


def brute(S, V, arm, rng):
    S.reshape(r'^(spine[12]|.*shoulder|(left|right)arm|.*upleg)$', 0.18, normal=True)   # hulking tank
    steel = pbr('eod_steel', (0.12, 0.13, 0.14), 0.85, 0.42)
    plate = pbr('eod_plate', (0.16, 0.17, 0.15), 0.55, 0.6)
    hazard = pbr('biohazard_pack', (0.52, 0.44, 0.10), 0.1, 0.72)
    rubber = pbr('respirator_rubber', (0.03, 0.03, 0.03), 0.0, 0.8)
    amber = pbr('visor_glow', (0.35, 0.18, 0.03), 0.0, 0.3, (1.0, 0.55, 0.10), 1.6)
    G, T = Gear(S, 'zombie_brute_gear'), S.T
    G.add('cube', 'spine2', plate, T('spine2', (0, 0.27, 0.12), (0.56, 0.10, 0.44)), bevel=0.03)
    G.add('cube', 'spine2', steel, T('spine2', (0, 0.31, 0.02), (0.34, 0.06, 0.18)), bevel=0.018)
    for sg, bone in ((1, 'leftarm'), (-1, 'rightarm')):
        G.add('cube', bone, plate, T(bone, (sg * 0.06, 0, 0.08), (0.32, 0.34, 0.16)), bevel=0.045)
        G.add('cube', bone, steel, T(bone, (sg * 0.14, 0, 0.03), (0.20, 0.30, 0.12)), bevel=0.03)
    G.add('cube', 'spine2', hazard, T('spine2', (0, -0.30, 0.08), (0.44, 0.20, 0.52)), bevel=0.035)
    for sg in (1, -1):
        G.add('cyl', 'spine2', steel, T('spine2', (sg * 0.12, -0.45, 0.10), (0.15, 0.15, 0.52)), bevel=0.02, smooth=True)
        G.add('cyl', 'spine2', hazard, T('spine2', (sg * 0.12, -0.45, 0.39), (0.06, 0.06, 0.07)), smooth=True)
    G.add('cube', 'head', rubber, T('head', (0, 0.20, 0.09), (0.17, 0.11, 0.15)), bevel=0.025)
    for sg, tilt, sz in ((1, 68, 0.115), (-1, 108, 0.10)):   # mismatched, knocked-askew filter canisters
        G.add('cyl', 'head', steel, T('head', (sg * 0.12, 0.19, 0.06), (sz, sz, 0.09),
                                      Matrix.Rotation(math.radians(tilt), 4, 'Y')), bevel=0.01, smooth=True)
    G.add('cube', 'head', amber, T('head', (0, 0.215, 0.20), (0.25, 0.04, 0.065)), bevel=0.012)
    G.finish(arm)
    texturize(S, 'zombie_brute', rng, (0.15, 0.16, 0.17), (0.62, 0.50, 0.10), r'^spine\d?$|arm$|upleg$',
              (0.52, 0.55, 0.45), r'^neck$|hand', 0.55,
              [((0.10, 0.10, 0.11), TORSO + '|' + ARMS, 170, 1, 5, 1.0, 0.9), ((0.15, 0.03, 0.02), ALL, 70, 4, 18, 1.5, 0.8),
               ((0.05, 0.05, 0.03), ALL, 140, 3, 20, 1.0, 0.6)], rough=0.7, metal=0.25)


def spitter(S, V, arm, rng):
    S.reshape(TORSO, -0.10)
    toxic = pbr('toxic_pustule', (0.22, 0.85, 0.14), 0.0, 0.25, (0.35, 1.0, 0.12), 3.2)
    G, keys = Gear(S, 'zombie_spitter_pustules'), ['spine2', 'neck', 'head']
    wk = np.stack([S.w.get(k, np.zeros(len(S.co))) for k in keys], 1)
    ok = np.flatnonzero(wk.sum(1) > 0.6)
    for seed in (rng.choice(ok, 8) if len(ok) else []):   # 8 clusters of boils seated on the real surface
        near = ok[np.linalg.norm(S.co[ok] - S.co[seed], axis=1) < 0.14 * S.U]
        for i in rng.choice(near, min(len(near), 6), replace=False):
            r = rng.uniform(0.04, 0.11) * S.U
            T = Matrix.Translation((S.co[i] + S.no[i] * r * 0.2).tolist()) @ Matrix.Diagonal((r, r, r * rng.uniform(0.7, 1.0), 1.0))
            G.add('ico', keys[int(wk[i].argmax())], toxic, T, smooth=True)
    G.finish(arm)
    tint_visor(V, (0.03, 0.08, 0.02), 0.3, (0.35, 1.0, 0.12), 0.8)
    texturize(S, 'zombie_spitter', rng, (0.30, 0.31, 0.16), (0.66, 0.60, 0.24), ALL,
              (0.55, 0.60, 0.40), HEAD + '|' + HANDS, 0.5,
              [((0.04, 0.05, 0.02), ALL, 110, 4, 20, 2.5, 0.85), ((0.12, 0.10, 0.07), ARMS + '|leg$', 40, 3, 10, 3.0, 0.7),
               ((0.35, 0.95, 0.12), TORSO + '|' + HEAD, 60, 1.5, 5, 5.0, 0.9)], rough=0.6)


def build(name, fn, seed):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC, merge_vertices=True)
    bpy.context.view_layer.update()
    objs = bpy.context.scene.objects
    arm = next(o for o in objs if o.type == 'ARMATURE')
    body = objs.get('vanguard_Mesh') or max((o for o in objs if o.type == 'MESH'), key=lambda o: len(o.data.vertices))
    S, V = Skin(body, arm), (Skin(objs['vanguard_visor'], arm) if objs.get('vanguard_visor') else None)
    fn(S, V, arm, np.random.default_rng(seed))
    S.flush()
    path = os.path.join(MODELS, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_animations=True,
                              export_skins=True, export_normals=True, export_texcoords=True, export_materials='EXPORT')
    print('[zombies] exported', path, '| actions:', sorted(a.name for a in bpy.data.actions))
    return path


def preview(paths):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    for x, p in zip(XS, paths):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=p)
        for o in set(bpy.data.objects) - before:
            if o.parent is None:
                o.location.x += x
    sc.frame_set(1)
    bpy.context.view_layer.update()
    arm = next(o for o in sc.objects if o.type == 'ARMATURE')
    b = {short(k.name): arm.matrix_world @ k.head_local for k in arm.data.bones}
    up = (b['head'] - b['hips']).normalized()
    front = (b['leftarm'] - b['rightarm']).cross(up).normalized()      # lineup faces this way
    top = max((o.matrix_world @ Vector(c)).z for o in sc.objects if o.type == 'MESH' for c in o.bound_box)
    c = Vector((0, 0, top * 0.5))
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    fill = bpy.data.objects.new('Fill', bpy.data.lights.new('Fill', 'AREA'))
    fill.data.energy, fill.data.size = 320.0, 5.0
    for ob, loc in ((cam, c + front * top * 4.6), (fill, c + front * top * 2.3 + Vector((0, 0, top * 0.8)))):
        sc.collection.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = (c - loc).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens, sc.camera = 50, cam
    world = bpy.data.worlds.new('Lineup')
    world.use_nodes, sc.world = True, world
    bg = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    if os.path.exists(HDR):
        env = world.node_tree.nodes.new('ShaderNodeTexEnvironment')
        env.image = bpy.data.images.load(HDR)
        world.node_tree.links.new(env.outputs['Color'], bg.inputs['Color'])
    else:
        print('[zombies] WARNING: HDR not found, using flat world:', HDR)
    r = sc.render
    r.engine, r.resolution_x, r.resolution_y, r.resolution_percentage = 'CYCLES', 960, 360, 100
    r.image_settings.file_format, r.filepath = 'PNG', PREVIEW
    sc.cycles.samples, sc.cycles.use_denoising, sc.cycles.use_preview_denoising = 16, False, False
    bpy.ops.render.render(write_still=True)
    print('[zombies] preview ->', PREVIEW)


if __name__ == '__main__':
    variants = (('zombie_walker', walker), ('zombie_runner', runner), ('zombie_brute', brute), ('zombie_spitter', spitter))
    preview([build(name, fn, 7 + i) for i, (name, fn) in enumerate(variants)])
