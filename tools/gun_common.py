"""Shared Blender 4.0.2 hard-surface weapon building utilities for DEADFALL."""
import json
import math
import os

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS = os.path.join(ROOT, 'tools')
MODELS = os.path.join(ROOT, 'public', 'models')
RAW_DIR = os.path.join(MODELS, 'fps_guns_raw')
TEX_DIR = os.path.join(ROOT, 'public', 'textures')
ANCHORS_PATH = os.path.join(TOOLS, 'fps_anchors.json')


def to_bl(tx, ty, tz):
    """Three.js (x right, y up, -z forward) -> Blender (x right, y forward, z up)."""
    return Vector((tx, -tz, ty))


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    os.makedirs(RAW_DIR, exist_ok=True)
    return bpy.context.scene


def _make_pbr(name, base_color, metallic=0.0, roughness=0.5, tex_path=None,
              tex_scale=8.0, bump_strength=0.0, emission=None, emission_strength=0.0,
              alpha=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF') or next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness

    if tex_path and os.path.isfile(tex_path):
        img = bpy.data.images.load(tex_path, check_existing=True)
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = img
        tex.projection = 'BOX'
        tex.projection_blend = 0.25

        coord = nt.nodes.new('ShaderNodeTexCoord')
        mapping = nt.nodes.new('ShaderNodeMapping')
        mapping.inputs['Scale'].default_value = (tex_scale, tex_scale, tex_scale)
        nt.links.new(coord.outputs['UV'], mapping.inputs['Vector'])
        nt.links.new(mapping.outputs['Vector'], tex.inputs['Vector'])

        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        mix.blend_type = 'MULTIPLY'
        mix.inputs[0].default_value = 1.0
        nt.links.new(tex.outputs['Color'], mix.inputs[6])
        mix.inputs[7].default_value = (*base_color, 1.0)
        nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])

        if bump_strength > 0.0:
            bump = nt.nodes.new('ShaderNodeBump')
            bump.inputs['Strength'].default_value = bump_strength
            bump.inputs['Distance'].default_value = 0.002
            nt.links.new(tex.outputs['Color'], bump.inputs['Height'])
            nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    else:
        bsdf.inputs['Base Color'].default_value = (*base_color, 1.0)

    if emission is not None and emission_strength > 0.0:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission_strength

    if alpha < 1.0:
        bsdf.inputs['Alpha'].default_value = alpha
        mat.blend_method = 'BLEND'

    return mat


def create_gun_materials():
    gm_tex = os.path.join(TEX_DIR, 'gunmetal.jpg')
    return {
        'anodized': _make_pbr('Gun_Anodized', (0.19, 0.205, 0.23), metallic=0.88, roughness=0.33, tex_path=gm_tex, tex_scale=6.0, bump_strength=0.06),
        'parkerized': _make_pbr('Gun_Parkerized', (0.23, 0.24, 0.26), metallic=0.84, roughness=0.40, tex_path=gm_tex, tex_scale=5.0, bump_strength=0.08),
        'steel': _make_pbr('Gun_Steel', (0.40, 0.41, 0.43), metallic=0.95, roughness=0.28, tex_path=gm_tex, tex_scale=6.0, bump_strength=0.05),
        'bolt': _make_pbr('Gun_Bolt', (0.62, 0.63, 0.65), metallic=0.96, roughness=0.24),
        'dark_cavity': _make_pbr('Gun_Cavity', (0.012, 0.012, 0.015), metallic=0.1, roughness=0.95),
        'polymer': _make_pbr('Gun_Polymer', (0.10, 0.105, 0.112), metallic=0.0, roughness=0.80, tex_path=gm_tex, tex_scale=9.0, bump_strength=0.10),
        'fde': _make_pbr('Gun_FDE', (0.40, 0.33, 0.23), metallic=0.0, roughness=0.78, tex_path=gm_tex, tex_scale=8.0, bump_strength=0.08),
        'rubber': _make_pbr('Gun_Rubber', (0.055, 0.058, 0.06), metallic=0.0, roughness=0.92),
        'brass': _make_pbr('Gun_Brass', (0.76, 0.56, 0.21), metallic=0.95, roughness=0.26),
        'shell_red': _make_pbr('Gun_ShellRed', (0.22, 0.024, 0.022), metallic=0.0, roughness=0.58),
        'tritium': _make_pbr('Gun_Tritium', (0.18, 1.0, 0.32), metallic=0.0, roughness=0.2, emission=(0.22, 1.0, 0.36), emission_strength=6.5),
        'lens': _make_pbr('Gun_Lens', (0.08, 0.18, 0.22), metallic=0.04, roughness=0.02, alpha=0.07),
        'glass_dark': _make_pbr('Gun_GlassDark', (0.04, 0.07, 0.10), metallic=0.15, roughness=0.05),
    }


def apply_box_uv(me, scale=4.0):
    """Tri-planar box UV projection in pure bmesh (no UI/view context required)."""
    bm = bmesh.new()
    bm.from_mesh(me)
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * scale, co.y * scale
            elif ax >= ay:
                u, v = co.y * scale, co.z * scale
            else:
                u, v = co.x * scale, co.z * scale
            loop[uv_layer].uv = (u, v)
    bm.to_mesh(me)
    bm.free()


def finish_mesh(obj, bevel_width=0.0018, bevel_segments=2, uv_scale=5.0):
    """Apply smooth bevel, weighted auto-smooth normals, and clean box UVs."""
    me = obj.data
    if bevel_width and bevel_width > 0:
        mod = obj.modifiers.new('Bevel', 'BEVEL')
        mod.width = bevel_width
        mod.segments = bevel_segments
        mod.limit_method = 'ANGLE'
        mod.angle_limit = math.radians(32.0)
        mod.harden_normals = False
        dg = bpy.context.evaluated_depsgraph_get()
        eval_me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), depsgraph=dg)
        obj.modifiers.remove(mod)
        old_me = obj.data
        obj.data = eval_me
        bpy.data.meshes.remove(old_me)
        me = eval_me

    for p in me.polygons:
        p.use_smooth = True
    me.use_auto_smooth = True
    me.auto_smooth_angle = math.radians(38.0)
    apply_box_uv(me, scale=uv_scale)
    me.update()
    return obj


class MeshAssembly:
    """Fast bmesh builder producing clean beveled Blender objects in Three.js coordinates."""

    def __init__(self, name, parent=None):
        self.name = name
        self.parent = parent
        self.bm = bmesh.new()
        self.mats = []
        self.mat_idx = {}

    def _mi(self, mat):
        if mat.name not in self.mat_idx:
            self.mat_idx[mat.name] = len(self.mats)
            self.mats.append(mat)
        return self.mat_idx[mat.name]

    def _tag_faces(self, geom, mi):
        for el in geom:
            if isinstance(el, bmesh.types.BMFace):
                el.material_index = mi

    def _xform(self, tx, ty, tz, rx=0.0, ry=0.0, rz=0.0):
        # Three.js Euler (rx, ry, rz) mapped to Blender:
        # tx -> x, ty -> z, tz -> -y => Euler_bl(rx, -rz, ry) approximately for small single-axis tilts.
        # For exact axis mapping: build basis from Three.js rotation matrix converted via C * R_th * C^T.
        C = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))
        R_th = Euler((rx, ry, rz), 'XYZ').to_matrix()
        R_bl = (C @ R_th @ C.transposed()).to_4x4()
        return Matrix.Translation(to_bl(tx, ty, tz)) @ R_bl

    def box(self, mat, w, h, d, tx, ty, tz, rx=0.0, ry=0.0, rz=0.0):
        """Box of Three.js dimensions (w=X, h=Y, d=Z) placed at Three.js (tx, ty, tz)."""
        mi = self._mi(mat)
        M = self._xform(tx, ty, tz, rx, ry, rz) @ Matrix.Diagonal((w, d, h, 1.0))
        res = bmesh.ops.create_cube(self.bm, size=1.0, matrix=M)
        self._tag_faces(res['verts'][0].link_faces if False else set(f for v in res['verts'] for f in v.link_faces), mi)

    def cyl_z(self, mat, r_rear, len_z, tx, ty, tz, seg=24, r_front=None, rx=0.0, ry=0.0, rz=0.0):
        """Cylinder along Three.js Z (Blender Y). r_rear at +Z (-Y_bl), r_front at -Z (+Y_bl)."""
        if r_front is None:
            r_front = r_rear
        mi = self._mi(mat)
        # create_cone builds along local Z (-depth/2 to +depth/2); rotate -90 deg X so +Z -> +Y (Three.js -Z)
        M = self._xform(tx, ty, tz, rx, ry, rz) @ Matrix.Rotation(-math.pi / 2, 4, 'X')
        res = bmesh.ops.create_cone(
            self.bm, cap_ends=True, cap_tris=False, segments=seg,
            radius1=r_rear, radius2=r_front, depth=len_z, matrix=M,
        )
        self._tag_faces(set(f for v in res['verts'] for f in v.link_faces), mi)

    def cyl_y(self, mat, r_bot, len_y, tx, ty, tz, seg=20, r_top=None, rx=0.0, ry=0.0, rz=0.0):
        """Cylinder along Three.js Y (Blender Z)."""
        if r_top is None:
            r_top = r_bot
        mi = self._mi(mat)
        M = self._xform(tx, ty, tz, rx, ry, rz)
        res = bmesh.ops.create_cone(
            self.bm, cap_ends=True, cap_tris=False, segments=seg,
            radius1=r_bot, radius2=r_top, depth=len_y, matrix=M,
        )
        self._tag_faces(set(f for v in res['verts'] for f in v.link_faces), mi)

    def cyl_x(self, mat, r, len_x, tx, ty, tz, seg=18, rx=0.0, ry=0.0, rz=0.0):
        """Cylinder along Three.js X (Blender X)."""
        mi = self._mi(mat)
        M = self._xform(tx, ty, tz, rx, ry, rz) @ Matrix.Rotation(math.pi / 2, 4, 'Y')
        res = bmesh.ops.create_cone(
            self.bm, cap_ends=True, cap_tris=False, segments=seg,
            radius1=r, radius2=r, depth=len_x, matrix=M,
        )
        self._tag_faces(set(f for v in res['verts'] for f in v.link_faces), mi)

    def picatinny(self, mat, tx, ty, z0, z1, nx=0, ny=1, pitch=0.0102):
        """Detailed Picatinny rail running from z0 to z1 on face with outward normal (nx, ny)."""
        z_min, z_max = min(z0, z1), max(z0, z1)
        length = z_max - z_min
        zc = 0.5 * (z_min + z_max)
        bw = 0.0055 if nx else 0.021
        bh = 0.0055 if ny else 0.021
        self.box(mat, bw, bh, length, tx, ty, zc)
        n = max(1, int((length - 0.004) / pitch))
        for i in range(n):
            zi = z_min + 0.005 + i * pitch
            tw = 0.0042 if nx else 0.0214
            th = 0.0042 if ny else 0.0214
            self.box(mat, tw, th, 0.0052, tx + nx * 0.0044, ty + ny * 0.0044, zi)

    def finalize(self, scene, bevel_width=0.0014, bevel_segments=2, uv_scale=6.0):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        obj = bpy.data.objects.new(self.name, me)
        scene.collection.objects.link(obj)
        if self.parent is not None:
            obj.parent = self.parent
        return finish_mesh(obj, bevel_width=bevel_width, bevel_segments=bevel_segments, uv_scale=uv_scale)


def save_anchors(weapon_key, anchor_dict):
    data = {}
    if os.path.isfile(ANCHORS_PATH):
        try:
            with open(ANCHORS_PATH) as fh:
                data = json.load(fh)
        except Exception:
            data = {}
    data[weapon_key] = anchor_dict
    with open(ANCHORS_PATH, 'w') as fh:
        json.dump(data, fh, indent=2)
    print(f'[guns] saved anchors for {weapon_key} -> {ANCHORS_PATH}')


def export_raw_glb(weapon_key):
    out = os.path.join(RAW_DIR, f'{weapon_key}_raw.glb')
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format='GLB',
        export_yup=True,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
    )
    print(f'[guns] exported {out}')
    return out
