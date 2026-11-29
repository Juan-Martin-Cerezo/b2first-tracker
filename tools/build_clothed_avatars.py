#!/usr/bin/env python3
"""Build clothed, seated, Rigify-skinned GLB avatars for Speaking 3D (Phase SPK3D-9b).

Usage:
    blender --background --python tools/build_clothed_avatars.py

Produces 4 GLBs in assets/speaking3d/avatars/:
    - male_desktop.glb   (<= 800 KB, <= 20k tris)
    - male_phone.glb     (<= 350 KB, <= 5k tris)
    - female_desktop.glb (<= 800 KB, <= 20k tris)
    - female_phone.glb   (<= 350 KB, <= 5k tris)

Each GLB contains:
    - Rigify DEF armature (160 DEF bones) with 1-frame seated pose action at frame 1
    - GEO-body_{sex}_realistic (skin: head, neck, hands, feet; seated height ~1.26 m)
    - CLOTH-shirt    (off-white dress shirt: collar, front V-chest, wrist cuffs)
    - CLOTH-jacket   (dark grey blazer over torso & sleeves, crisp V-neck lapels)
    - CLOTH-trousers (medium grey trousers from waist/hips to ankles)
    - CLOTH-hair     (sculpted scalp hair volume)
    - CLOTH-shoes    (dark dress shoes over feet)
Each object has exactly one flat PBR material slot (no textures) and welded vertices.
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Matrix, Vector

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUNDLE_CANDIDATES = [
    "/home/juan/.gemini/antigravity-cli/brain/6fb1519c-371c-41cc-a27c-5d1802d16f08/scratch/hbm/human-base-meshes-bundle-v1.1.0/human_base_meshes_bundle.blend",
    "/tmp/hbm/human-base-meshes-bundle-v1.1.0/human_base_meshes_bundle.blend",
]
BUNDLE = next((p for p in BUNDLE_CANDIDATES if os.path.exists(p)), BUNDLE_CANDIDATES[0])
OUT_DIR = os.path.join(REPO_ROOT, "assets", "speaking3d", "avatars")
os.makedirs(OUT_DIR, exist_ok=True)

# Material definitions: (name, (r, g, b, 1) linear, roughness)
MATERIALS = {
    "male": {
        "Skin":     ((0.52, 0.34, 0.25, 1.0), 0.62),
        "Shirt":    ((0.84, 0.81, 0.75, 1.0), 0.78),
        "Jacket":   ((0.045, 0.052, 0.068, 1.0), 0.84),
        "Trousers": ((0.14, 0.155, 0.18, 1.0), 0.86),
        "Hair":     ((0.045, 0.028, 0.018, 1.0), 0.72),
        "Shoes":    ((0.032, 0.025, 0.021, 1.0), 0.50),
    },
    "female": {
        "Skin":     ((0.58, 0.39, 0.30, 1.0), 0.60),
        "Shirt":    ((0.86, 0.83, 0.78, 1.0), 0.76),
        "Jacket":   ((0.065, 0.070, 0.092, 1.0), 0.82),
        "Trousers": ((0.12, 0.132, 0.155, 1.0), 0.85),
        "Hair":     ((0.068, 0.038, 0.022, 1.0), 0.68),
        "Shoes":    ((0.032, 0.025, 0.021, 1.0), 0.48),
    },
}


def log(*args):
    print("STEP", *args, flush=True)


def make_flat_material(name, rgba, roughness):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = rgba
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.35
    return mat


def set_single_material(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.material_index = 0


def get_forearm_frames(rig):
    """Return {side: (elbow_pos, unit_dir_to_wrist, forearm_len)} in rest pose."""
    frames = {}
    for side in ("L", "R"):
        b_fa = rig.data.bones.get(f"DEF-forearm.{side}")
        b_ha = rig.data.bones.get(f"DEF-hand.{side}")
        eb = b_fa.head_local.copy()
        wr = b_ha.head_local.copy()
        vec = wr - eb
        length = max(1e-4, vec.length)
        frames[side] = (eb, vec / length, length)
    return frames


def bisect_clean_seams(body, forearms):
    """Insert crisp edge loops along clothing seam planes (preserves vertex group weights)."""
    me = body.data
    bm = bmesh.new()
    bm.from_mesh(me)
    deform_layer = bm.verts.layers.deform.verify()
    vg_names = [vg.name for vg in body.vertex_groups]

    def vert_dom_name(v):
        d = v[deform_layer]
        if not d:
            return ""
        best_i = max(d.items(), key=lambda kv: kv[1])[0]
        return vg_names[best_i] if best_i < len(vg_names) else ""

    def is_arm_or_hand_face(f):
        for v in f.verts:
            nm = vert_dom_name(v)
            if (
                nm.startswith("DEF-upper_arm")
                or nm.startswith("DEF-forearm")
                or nm.startswith("DEF-hand")
                or nm.startswith("DEF-palm")
                or nm.startswith("DEF-f_")
                or nm.startswith("DEF-thumb")
            ):
                return True
        return False

    def bisect_subset(pred_face, plane_co, plane_no):
        faces = [f for f in bm.faces if pred_face(f)]
        if not faces:
            return
        edges = list({e for f in faces for e in f.edges})
        verts = list({v for f in faces for v in f.verts})
        bmesh.ops.bisect_plane(
            bm,
            geom=faces + edges + verts,
            dist=0.0001,
            plane_co=plane_co,
            plane_no=plane_no,
            clear_inner=False,
            clear_outer=False,
        )

    # 1. Horizontal torso/hip/leg seams (exclude arms/hands so A-pose arms aren't sliced)
    for z_cut in (1.495, 1.455, 0.99, 0.935, 0.092):
        bisect_subset(
            lambda f, z=z_cut: (not is_arm_or_hand_face(f)) and abs(f.calc_center_median().z - z) < 0.09,
            Vector((0, 0, z_cut)),
            Vector((0, 0, 1)),
        )

    # 2. Crisp symmetric V-neck blazer lapel cuts on front torso (y < -0.005, z in [1.18, 1.50])
    # Passes through (0.015, -0.08, 1.22) up to (0.072, -0.05, 1.47): dx/dz = 0.228
    for sgn in (1.0, -1.0):
        p_co = Vector((sgn * 0.015, -0.08, 1.22))
        p_no = Vector((sgn * 1.0, 0.0, -0.228)).normalized()
        bisect_subset(
            lambda f: (not is_arm_or_hand_face(f))
            and f.calc_center_median().y < -0.005
            and 1.18 <= f.calc_center_median().z <= 1.50,
            p_co,
            p_no,
        )

    # 3. Forearm sleeve & shirt cuff seams perpendicular to forearm axis (include hand-border faces!)
    for side in ("L", "R"):
        eb, uvec, flen = forearms[side]
        sgn = 1.0 if side == "L" else -1.0
        for frac in (0.76, 0.88):
            p_co = eb + uvec * (flen * frac)
            bisect_subset(
                lambda f, s=sgn, co=p_co: is_arm_or_hand_face(f)
                and (f.calc_center_median().x * s > 0.18)
                and (f.calc_center_median() - co).length < 0.14,
                p_co,
                uvec,
            )

    # 4. Smooth tilted hairline cut across forehead/temples/nape
    # Front forehead around z=1.665 (y=-0.10), sloping gently down to nape z=1.55 (y=+0.08)
    bisect_subset(
        lambda f: f.calc_center_median().z > 1.50,
        Vector((0.0, -0.02, 1.615)),
        Vector((0.0, 0.48, 0.88)).normalized(),
    )

    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(me)
    bm.free()


def dominant_group_name(mesh_obj, poly, vg_names):
    scores = {}
    verts = mesh_obj.data.vertices
    for vi in poly.vertices:
        for g in verts[vi].groups:
            if g.group < len(vg_names):
                nm = vg_names[g.group]
                scores[nm] = scores.get(nm, 0.0) + g.weight
    if not scores:
        return ""
    return max(scores.items(), key=lambda kv: kv[1])[0]


def classify_polygons(body, rig, forearms, sex):
    """Classify body polygons (in rest pose, after clean seam bisection) into garment sets."""
    vg_names = [vg.name for vg in body.vertex_groups]

    shirt_polys = set()
    jacket_polys = set()
    trouser_polys = set()
    shoe_polys = set()
    hair_polys = set()
    hide_skin_polys = set()

    for pi, poly in enumerate(body.data.polygons):
        c = poly.center
        cx, cy, cz = c.x, c.y, c.z
        dom = dominant_group_name(body, poly, vg_names)

        # 1. Arms & hands (checked first via forearm projection so wrists never spike)
        is_arm_or_hand = (
            dom.startswith("DEF-upper_arm")
            or dom.startswith("DEF-forearm")
            or dom.startswith("DEF-hand")
            or dom.startswith("DEF-palm")
            or dom.startswith("DEF-f_")
            or dom.startswith("DEF-thumb")
        )
        if is_arm_or_hand:
            side = "L" if (".L" in dom or cx >= 0) else "R"
            eb, uvec, flen = forearms[side]
            t = (c - eb).dot(uvec) / flen
            if dom.startswith("DEF-upper_arm") or t < 0.0:
                jacket_polys.add(pi)
                hide_skin_polys.add(pi)
            elif t <= 0.76:
                jacket_polys.add(pi)
                hide_skin_polys.add(pi)
            elif t <= 0.88:
                # Crisp off-white shirt cuff peeking out from blazer sleeve
                shirt_polys.add(pi)
            # Also tiny overlap of shirt under jacket cuff (0.72..0.76)
            if 0.71 <= t <= 0.76:
                shirt_polys.add(pi)
            continue

        # 2. Head & face -> exposed skin, plus clean full scalp hair cap
        is_head_group = (
            dom.startswith("DEF-spine.005")
            or dom.startswith("DEF-spine.006")
            or any(
                dom.startswith(p)
                for p in (
                    "DEF-forehead", "DEF-temple", "DEF-brow", "DEF-lid",
                    "DEF-ear", "DEF-tongue", "DEF-chin", "DEF-jaw",
                    "DEF-cheek", "DEF-nose", "DEF-lip", "DEF-teeth",
                )
            )
        )
        if is_head_group or cz >= 1.505:
            # Pure geometric scalp mask (avoids diffuse DEF-ear bleed on temples!):
            # Plane matching our hairline bisect: 0.48*(cy + 0.02) + 0.88*(cz - 1.615) >= 0
            above_hairline = (0.48 * (cy + 0.02) + 0.88 * (cz - 1.615)) >= 0.0
            # Exclude protruding ears geometrically
            is_ear = (abs(cx) > 0.078) and (1.565 <= cz <= 1.650) and (-0.025 <= cy <= 0.048)
            # Exclude front face below forehead
            is_face = (cy < -0.055) and (cz < 1.655)
            # Female fuller side/back hair bob extending down behind ears
            female_bob = (
                sex == "female"
                and (cz >= 1.530)
                and (cy >= -0.030)
                and (not is_ear)
                and (not is_face)
            )
            if (above_hairline and not is_ear and not is_face) or female_bob:
                hair_polys.add(pi)
            continue

        # 3. Feet -> shoes (keep flat sole polygons on GEO-body so height stays 1.26 m,
        #    cull upper foot/toe skin so toes can never poke through shoes!)
        if dom.startswith("DEF-foot") or dom.startswith("DEF-toe") or cz < 0.092:
            shoe_polys.add(pi)
            if cz > 0.018:
                hide_skin_polys.add(pi)
            continue

        # 4. Torso & shoulders (z from 0.935 to 1.495)
        if cz >= 0.935:
            if cz >= 1.495:
                continue

            # Crisp blazer V-neck matching bisect planes: |x| < 0.015 + 0.228*(z - 1.22)
            v_half = 0.015 + max(0.0, cz - 1.22) * 0.228
            in_front_v = (cy < -0.005) and (cz >= 1.22) and (abs(cx) < v_half)
            # Clean horizontal collar band around neck base (matches z=1.455 & z=1.495 cuts)
            in_collar = (cz >= 1.455) and (abs(cx) < 0.095)

            if in_front_v or in_collar:
                shirt_polys.add(pi)
            else:
                jacket_polys.add(pi)

            # Slight under-lapel shirt backing so no dark crack shows along V-neck edge
            if cy < -0.005 and cz >= 1.20 and abs(cx) < (v_half + 0.018):
                shirt_polys.add(pi)

            # Trousers waistband tucked neatly under jacket hem (0.935..0.99)
            if cz <= 0.99:
                trouser_polys.add(pi)

            # Cull deep interior torso skin (keep neck/collar rim >= 1.445)
            if cz < 1.445:
                hide_skin_polys.add(pi)
            continue

        # 5. Pelvis, thighs, shins (0.092 <= cz < 0.935) -> trousers
        trouser_polys.add(pi)
        if cz > 0.13:
            hide_skin_polys.add(pi)

    return {
        "shirt": shirt_polys,
        "jacket": jacket_polys,
        "trousers": trouser_polys,
        "shoes": shoe_polys,
        "hair": hair_polys,
        "hide_skin": hide_skin_polys,
    }


def duplicate_subset_mesh(
    src_obj,
    name,
    keep_poly_indices,
    offset_m,
    mat,
    smooth_iters=0,
    taper_border=False,
    flat_sole=False,
):
    """Duplicate src_obj, keep keep_poly_indices, displace outward, and smooth cloth surface."""
    bpy.ops.object.select_all(action='DESELECT')
    src_obj.select_set(True)
    bpy.context.view_layer.objects.active = src_obj
    bpy.ops.object.duplicate()
    dup = bpy.context.active_object
    dup.name = name

    me = dup.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    to_del = [f for i, f in enumerate(bm.faces) if i not in keep_poly_indices]
    bmesh.ops.delete(bm, geom=to_del, context='FACES')
    loose_v = [v for v in bm.verts if not v.link_faces]
    if loose_v:
        bmesh.ops.delete(bm, geom=loose_v, context='VERTS')

    bm.normal_update()

    border_verts = set()
    for e in bm.edges:
        if len(e.link_faces) <= 1:
            border_verts.add(e.verts[0])
            border_verts.add(e.verts[1])

    ring2 = set()
    if taper_border:
        for v in border_verts:
            for e in v.link_edges:
                other = e.other_vert(v)
                if other not in border_verts:
                    ring2.add(other)

    for v in bm.verts:
        d = offset_m
        if taper_border:
            if v in border_verts:
                d = offset_m * 0.20
            elif v in ring2:
                d = offset_m * 0.68
        n = v.normal.copy()
        if flat_sole and v.co.z < 0.015 and n.z < 0:
            n.z = 0.0
            if n.length > 1e-5:
                n.normalize()
        v.co += n * d

    if smooth_iters > 0:
        interior_verts = [v for v in bm.verts if v not in border_verts]
        if interior_verts:
            for _ in range(smooth_iters):
                bmesh.ops.smooth_vert(
                    bm,
                    verts=interior_verts,
                    factor=0.45,
                    use_axis_x=True,
                    use_axis_y=True,
                    use_axis_z=True,
                )
            bm.normal_update()
            nudge = offset_m * 0.25
            for v in interior_verts:
                n = v.normal.copy()
                if flat_sole and v.co.z < 0.015 and n.z < 0:
                    n.z = 0.0
                    if n.length > 1e-5:
                        n.normalize()
                v.co += n * nudge

    bm.to_mesh(me)
    bm.free()

    bpy.context.view_layer.objects.active = dup
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.00005)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth()
    set_single_material(dup, mat)
    return dup


def cull_hidden_skin(body, hide_poly_indices):
    me = body.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    to_del = [f for i, f in enumerate(bm.faces) if i in hide_poly_indices]
    bmesh.ops.delete(bm, geom=to_del, context='FACES')
    loose_v = [v for v in bm.verts if not v.link_faces]
    if loose_v:
        bmesh.ops.delete(bm, geom=loose_v, context='VERTS')
    bm.to_mesh(me)
    bm.free()


def build_avatar(sex, base_target_tris, name):
    bpy.ops.wm.open_mainfile(filepath=BUNDLE)
    body = bpy.data.objects[f"GEO-body_{sex}_realistic"]
    eyes = [
        bpy.data.objects[n]
        for n in (f"GEO-body_{sex}_realistic.eye.L", f"GEO-body_{sex}_realistic.eye.R")
        if n in bpy.data.objects
    ]
    for o in list(bpy.data.objects):
        if o is not body and o not in eyes:
            bpy.data.objects.remove(o, do_unlink=True)

    for obj in [body] + eyes:
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        for kb in list(obj.data.shape_keys.key_blocks) if obj.data.shape_keys else []:
            obj.shape_key_remove(kb)
        if obj.modifiers:
            bpy.ops.object.convert(target='MESH')
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    for obj in eyes:
        obj.parent = body
        obj.matrix_parent_inverse = body.matrix_world.inverted()

    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    for e in eyes:
        e.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()
    body = bpy.context.object

    # Normalize standing height to 1.75 m, centered X/Y, feet at z=0
    s = 1.75 / body.dimensions.z
    body.scale = (s, s, s)
    bpy.ops.object.transform_apply(scale=True)
    co = [(body.matrix_world @ v.co) for v in body.data.vertices]
    cx = (min(v.x for v in co) + max(v.x for v in co)) / 2
    cy = (min(v.y for v in co) + max(v.y for v in co)) / 2
    mz = min(v.z for v in co)
    body.location.x -= cx
    body.location.y -= cy
    body.location.z -= mz
    bpy.ops.object.transform_apply(location=True)

    # Decimate base body before seam bisection & clothing extraction
    tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
    while tris > base_target_tris * 1.06:
        md = body.modifiers.new("dec", 'DECIMATE')
        md.ratio = max(0.05, (base_target_tris / float(tris)) * 0.95)
        bpy.ops.object.modifier_apply(modifier=md.name)
        tris = sum(len(p.vertices) - 2 for p in body.data.polygons)

    bpy.context.view_layer.objects.active = body
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.00005)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth()
    log(name, "base_tris", tris, "base_verts", len(body.data.vertices))

    # Generate Rigify rig & bind automatic weights
    bpy.ops.preferences.addon_enable(module='rigify')
    bpy.ops.object.select_all(action='DESELECT')
    bpy.ops.object.armature_human_metarig_add()
    meta = bpy.context.object
    meta.location = (0, 0, 0)
    bpy.ops.object.transform_apply(location=True)
    ms = 1.75 / meta.dimensions.z
    meta.scale = (ms, ms, ms)
    bpy.ops.object.transform_apply(scale=True)
    bpy.context.view_layer.objects.active = meta
    meta.select_set(True)
    bpy.ops.pose.rigify_generate()
    rig = bpy.data.objects["rig"]

    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')

    # Bisect crisp seam loops along garment boundaries (preserves deform weights)
    forearms = get_forearm_frames(rig)
    bisect_clean_seams(body, forearms)

    # Create flat PBR materials
    pal = MATERIALS[sex]
    mats = {k: make_flat_material(k, rgba, rough) for k, (rgba, rough) in pal.items()}
    set_single_material(body, mats["Skin"])

    # Classify polygons using bone weights + clean rest-pose geometry
    zones = classify_polygons(body, rig, forearms, sex)
    log(name, "zone_polys", {k: len(v) for k, v in zones.items()})

    # Build clothed shells (inheriting armature parent + vertex weights)
    # Use gentler smoothing & slightly larger shell offset on phone LOD so coarse meshes never poke through.
    is_phone = base_target_tris < 5000
    shirt_obj = duplicate_subset_mesh(
        body, "CLOTH-shirt", zones["shirt"], 0.006, mats["Shirt"], smooth_iters=0 if is_phone else 2
    )
    jacket_obj = duplicate_subset_mesh(
        body, "CLOTH-jacket", zones["jacket"], 0.014 if is_phone else 0.0115, mats["Jacket"], smooth_iters=1 if is_phone else 4
    )
    trousers_obj = duplicate_subset_mesh(
        body, "CLOTH-trousers", zones["trousers"], 0.010 if is_phone else 0.0085, mats["Trousers"], smooth_iters=1 if is_phone else 4
    )
    shoes_obj = duplicate_subset_mesh(
        body, "CLOTH-shoes", zones["shoes"], 0.009 if is_phone else 0.0065, mats["Shoes"], smooth_iters=0 if is_phone else 3, flat_sole=True
    )
    hair_off = (0.016 if sex == "female" else 0.013) if is_phone else (0.013 if sex == "female" else 0.0095)
    hair_obj = duplicate_subset_mesh(
        body,
        "CLOTH-hair",
        zones["hair"],
        hair_off,
        mats["Hair"],
        smooth_iters=0 if is_phone else 1,
        taper_border=not is_phone,
    )

    # Remove completely occluded interior skin polygons from GEO-body
    cull_hidden_skin(body, zones["hide_skin"])
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.00005)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth()

    mesh_objs = [body, shirt_obj, jacket_obj, trousers_obj, shoes_obj, hair_obj]
    total_tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in mesh_objs)
    total_verts = sum(len(o.data.vertices) for o in mesh_objs)
    log(
        name,
        "total_tris", total_tris,
        "total_verts", total_verts,
        "per_mesh", [(o.name, len(o.data.vertices), sum(len(p.vertices) - 2 for p in o.data.polygons)) for o in mesh_objs],
    )

    # Drop Rigify control constraints so headless pose evaluates directly on DEF bones
    for pb in rig.pose.bones:
        while pb.constraints:
            pb.constraints.remove(pb.constraints[0])
    if rig.animation_data:
        rig.animation_data_clear()

    # Pose into a calm, natural seated exam posture:
    # - Thighs horizontal (-88 deg X), shins vertical (+85 deg X), feet flat (+3 deg X)
    # - Upper arms lowered calmly along sides (+30 deg Y * sgn, -10 deg X)
    # - Forearms angled naturally forward (-46 deg X, -16 deg Z * sgn) resting over lap/near table edge
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='POSE')

    def rw(bone, axis, deg):
        pb = rig.pose.bones.get(bone)
        if not pb:
            log("missing", bone)
            return
        piv = pb.head.copy()
        R = Matrix.Rotation(math.radians(deg), 4, axis)
        pb.matrix = (Matrix.Translation(piv) @ R @ Matrix.Translation(-piv)) @ pb.matrix
        bpy.context.view_layer.update()

    for side in ("L", "R"):
        sgn = 1.0 if side == "L" else -1.0
        rw(f"DEF-thigh.{side}", 'X', -88)
        rw(f"DEF-shin.{side}", 'X', 85)
        rw(f"DEF-foot.{side}", 'X', 3)
        rw(f"DEF-upper_arm.{side}", 'Y', 30 * sgn)
        rw(f"DEF-upper_arm.{side}", 'X', -10)
        rw(f"DEF-forearm.{side}", 'X', -46)
        rw(f"DEF-forearm.{side}", 'Z', -9 * sgn)
        rw(f"DEF-hand.{side}", 'X', 18)

    # Freeze seated pose as a 1-frame action at frame 1
    bpy.ops.pose.select_all(action='SELECT')
    for pb in rig.pose.bones:
        pb.keyframe_insert(data_path="rotation_quaternion", frame=1)
        pb.keyframe_insert(data_path="location", frame=1)
    bpy.context.scene.frame_set(1)
    bpy.ops.object.mode_set(mode='OBJECT')

    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    me = body.evaluated_get(dg).to_mesh()
    zs = [v.co.z for v in me.vertices]
    log(name, "body_posed_z", round(min(zs), 3), round(max(zs), 3), "height", round(max(zs) - min(zs), 4))
    body.evaluated_get(dg).to_mesh_clear()

    # Strip Rigify widgets and stray objects
    keep_objs = set(mesh_objs) | {rig}
    for pb in rig.pose.bones:
        pb.custom_shape = None
    for o in list(bpy.data.objects):
        if o not in keep_objs:
            bpy.data.objects.remove(o, do_unlink=True)
    log(name, "meshes_left", [o.name for o in bpy.data.objects if o.type == 'MESH'])

    glb_path = os.path.join(OUT_DIR, f"{name}.glb")
    bpy.ops.object.select_all(action='DESELECT')
    for o in mesh_objs:
        o.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        use_selection=True,
        export_apply=False,
        export_yup=True,
        export_skins=True,
        export_def_bones=True,
        export_animations=True,
        export_rest_position_armature=False,
        export_morph=False,
        export_texcoords=False,
        export_vertex_color='NONE',
        export_attributes=False,
    )
    sz = os.path.getsize(glb_path)
    log(name, "glb_bytes", sz, f"({sz / 1024:.1f} KB)")


def main():
    only = set(sys.argv[sys.argv.index("--") + 1:]) if "--" in sys.argv else set()
    jobs = [
        ("male", 12500, "male_desktop"),
        ("male", 2900, "male_phone"),
        ("female", 12500, "female_desktop"),
        ("female", 2900, "female_phone"),
    ]
    for sex, target, name in jobs:
        if only and name not in only:
            continue
        build_avatar(sex, target, name)


if __name__ == "__main__":
    main()
