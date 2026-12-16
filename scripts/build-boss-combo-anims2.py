"""4~6 关 BOSS 追加骨骼动作（Blender 无头模式）。

产出：
  public/monsters/bd_combo.glb      bd_blood_rise / bd_blood_rend
  public/monsters/ab_combo.glb      ab_mech_fall / ab_judge_combo
  public/monsters/seraph_combo.glb  sr_sun_rise / sr_sun_combo

约定沿用 scripts/build-boss-combo-anims.py：
1. 导入 glTF 之前把 fps 设为 30；
2. 旋转用世界轴描述：X=俯仰 / Y=展翼放平 / Z=扭腰；
3. 每个 clip 首尾都 key 一遍全部动画骨骼，避免 clip 之间串姿势；
4. 导出前逐帧渲三张预览，检查翅膀/手臂没有脱体。

用法：
    "D:\\blender\\blender.exe" -b --factory-startup --python scripts/build-boss-combo-anims2.py
"""
import math
import os

import bpy
from mathutils import Quaternion, Vector

FPS = 30
ROOT = r'd:\3Dgame - 副本'
MON = ROOT + r'\public\monsters'
PREVIEW = ROOT + r'\scripts\blender\_preview'

X = (1, 0, 0)
Y = (0, 1, 0)
Z = (0, 0, 1)


def q_world(pb, axis, deg):
    m = pb.bone.matrix_local.to_3x3()
    v = m.inverted() @ Vector(axis)
    return Quaternion(v.normalized(), math.radians(deg))


def key(pb, frame, rots):
    q = Quaternion((1, 0, 0, 0))
    for axis, deg in rots:
        q = q @ q_world(pb, axis, deg)
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = q
    pb.keyframe_insert('rotation_quaternion', frame=frame)


def key_loc(pb, frame, world_vec, scale=1.0):
    m = pb.bone.matrix_local.to_3x3()
    pb.location = m.inverted() @ (Vector(world_vec) * scale)
    pb.keyframe_insert('location', frame=frame)


def fresh(src, pick_max=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 1
    bpy.ops.import_scene.gltf(filepath=src)
    arms = [o for o in bpy.data.objects if o.type == 'ARMATURE']
    arm = max(arms, key=lambda o: len(o.data.bones)) if pick_max else arms[0]
    print('USE ARMATURE', arm.name, len(arm.data.bones))
    return scene, arm


def drop_imported_actions():
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)


def use_action(arm, act):
    if arm.animation_data is None:
        arm.animation_data_create()
    arm.animation_data.action = act
    slots = getattr(act, 'slots', None)
    if slots:
        arm.animation_data.action_slot = slots[0]


def new_action(arm, name):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    use_action(arm, act)
    return act


def export_glb(arm, out, sampling=True):
    for o in bpy.data.objects:
        o.select_set(False)
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format='GLB',
        use_selection=True,
        export_animations=True,
        export_animation_mode='ACTIONS',
        export_force_sampling=sampling,
        export_optimize_animation_size=False,
    )
    print('EXPORTED', out, os.path.getsize(out))


def render_preview(scene, arm, actions, tag, cam_loc, target, frames):
    os.makedirs(PREVIEW, exist_ok=True)
    cam_data = bpy.data.cameras.new('preview_cam_' + tag)
    cam = bpy.data.objects.new('preview_cam_' + tag, cam_data)
    scene.collection.objects.link(cam)
    cam.location = cam_loc
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.render.resolution_x = 520
    scene.render.resolution_y = 520
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.show_shadows = False
    if scene.world is None:
        scene.world = bpy.data.worlds.new('w')
    scene.world.color = (0.12, 0.14, 0.18)
    for act in actions:
        use_action(arm, act)
        for f in frames:
            scene.frame_set(f)
            scene.render.filepath = os.path.join(PREVIEW, '%s_%s_%03d.png' % (tag, act.name, f))
            bpy.ops.render.render(write_still=True)
            print('SHOT', tag, act.name, f)


# ============================================================
# 1. 暗夜血魔（blood_demon_prince.glb，77 骨）
# ============================================================
BD_PELVIS = 'Bip001 Pelvis_02'
BD_SPINE = 'Bip001 Spine_03'
BD_SPINE1 = 'Bip001 Spine1_016'
BD_NECK = 'Bip001 Neck_017'
BD_HEAD = 'Bip001 Head_018'
BD_L_UPPER = 'Bip001 L UpperArm_022'
BD_L_FORE = 'Bip001 L Forearm_023'
BD_L_HAND = 'Bip001 L Hand_024'
BD_R_UPPER = 'Bip001 R UpperArm_036'
BD_R_FORE = 'Bip001 R Forearm_037'
BD_R_HAND = 'Bip001 R Hand_038'
BD_TAIL = ['Bip001 Tail_069', 'Bip001 Tail1_070']
BD_WING_L = ['Bone004(mirrored)_054', 'Bone005(mirrored)_055', 'Bone006(mirrored)_056']
BD_WING_R = ['Bone004_049', 'Bone005_050', 'Bone006_051']
BD_ALL = [BD_PELVIS, BD_SPINE, BD_SPINE1, BD_NECK, BD_HEAD,
          BD_L_UPPER, BD_L_FORE, BD_L_HAND, BD_R_UPPER, BD_R_FORE, BD_R_HAND] \
    + BD_TAIL + BD_WING_L + BD_WING_R


def build_bd():
    scene, arm = fresh(MON + r'\blood_demon_prince.glb')
    pose = arm.pose
    # 这套模型的绑定姿态是「飞行/伏身」，直接 key 单位旋转会横着飘。
    # 先从自带的 stand clip 采一份站姿作为兜底，再在它上面叠我们的动作。
    base = {}
    stand = bpy.data.actions.get('stand')
    if stand is not None:
        use_action(arm, stand)
        scene.frame_set(20)
        for pb in pose.bones:
            base[pb.name] = (pb.rotation_quaternion.copy(), pb.location.copy())
    drop_imported_actions()

    def bone(n):
        return pose.bones[n]

    def rest(frame):
        for pb in pose.bones:
            b = base.get(pb.name)
            pb.rotation_mode = 'QUATERNION'
            if b:
                pb.rotation_quaternion = b[0].copy()
                pb.location = b[1].copy()
            else:
                pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
                pb.location = (0, 0, 0)
            pb.keyframe_insert('rotation_quaternion', frame=frame)
        key_loc(bone(BD_PELVIS), frame, (0, 0, 0))

    def arms_out(frame, up, fore=12):
        key(bone(BD_L_UPPER), frame, [(Y, -78 - up)])
        key(bone(BD_L_FORE), frame, [(Y, -fore)])
        key(bone(BD_R_UPPER), frame, [(Y, 78 + up)])
        key(bone(BD_R_FORE), frame, [(Y, fore)])

    def wings(frame, spread):
        for i, n in enumerate(BD_WING_L):
            key(bone(n), frame, [(Y, -spread * (0.6 + i * 0.22))])
        for i, n in enumerate(BD_WING_R):
            key(bone(n), frame, [(Y, spread * (0.6 + i * 0.22))])

    def tail(frame, lift, side):
        for i, n in enumerate(BD_TAIL):
            key(bone(n), frame, [(X, lift * (0.6 + i * 0.3)), (Z, side * (0.5 + i * 0.4))])

    # ---- bd_blood_rise：弓身蓄势 → 展翼仰头咆哮（82 帧 ≈ 2.7s，血月低语起手）----
    new_action(arm, 'bd_blood_rise')
    rest(1)
    key(bone(BD_SPINE), 12, [(X, -10)])
    key(bone(BD_SPINE1), 12, [(X, -7)])
    key(bone(BD_NECK), 12, [(X, -14)])
    key(bone(BD_HEAD), 12, [(X, -18)])
    arms_out(12, 20, 20)
    wings(12, 26)
    tail(12, 14, 0)
    key(bone(BD_SPINE), 28, [(X, -16)])
    key(bone(BD_SPINE1), 28, [(X, -10)])
    key(bone(BD_NECK), 28, [(X, -20)])
    key(bone(BD_HEAD), 28, [(X, -28), (Z, 10)])
    arms_out(28, 38, 22)
    wings(28, 46)
    tail(28, 22, 10)
    key(bone(BD_HEAD), 40, [(X, -24), (Z, -14)])
    arms_out(40, 34, 20)
    wings(40, 40)
    tail(40, 18, -10)
    key(bone(BD_HEAD), 52, [(X, -26), (Z, 12)])
    arms_out(52, 36, 22)
    wings(52, 44)
    tail(52, 20, 10)
    key(bone(BD_SPINE), 66, [(X, -4)])
    key(bone(BD_SPINE1), 66, [(X, -2)])
    key(bone(BD_NECK), 66, [(X, -4)])
    key(bone(BD_HEAD), 66, [(X, -6)])
    arms_out(66, 10, 14)
    wings(66, 16)
    tail(66, 6, 0)
    rest(82)

    # ---- bd_blood_rend：拧身收爪 → 横扫 → 回身 → 二次横扫（58 帧 ≈ 1.9s）----
    new_action(arm, 'bd_blood_rend')
    rest(1)
    key(bone(BD_SPINE), 10, [(X, -8), (Z, 26)])
    key(bone(BD_SPINE1), 10, [(Z, 16)])
    key(bone(BD_NECK), 10, [(Z, -10)])
    key(bone(BD_HEAD), 10, [(X, -10), (Z, -14)])
    arms_out(10, 24, 26)
    wings(10, 20)
    tail(10, 10, 18)
    key(bone(BD_SPINE), 20, [(X, 10), (Z, -34)])
    key(bone(BD_SPINE1), 20, [(Z, -20)])
    key(bone(BD_NECK), 20, [(Z, 14)])
    key(bone(BD_HEAD), 20, [(X, 12), (Z, 18)])
    arms_out(20, 34, 10)
    wings(20, -14)
    tail(20, -16, -20)
    key(bone(BD_SPINE), 32, [(X, -4), (Z, 30)])
    key(bone(BD_SPINE1), 32, [(Z, 18)])
    key(bone(BD_NECK), 32, [(Z, -12)])
    key(bone(BD_HEAD), 32, [(X, -6), (Z, -16)])
    arms_out(32, 28, 18)
    wings(32, 16)
    tail(32, 12, 16)
    key(bone(BD_SPINE), 42, [(X, 8), (Z, -24)])
    key(bone(BD_SPINE1), 42, [(Z, -14)])
    key(bone(BD_HEAD), 42, [(Z, 12)])
    arms_out(42, 30, 10)
    wings(42, -8)
    tail(42, -10, -14)
    rest(58)

    acts = [bpy.data.actions[n] for n in ('bd_blood_rise', 'bd_blood_rend')]
    scene.frame_end = 82
    render_preview(scene, arm, acts, 'bd2', (9.0, -13.0, 6.0), (0, 0, 3.6),
                   [12, 28, 40, 52])
    export_glb(arm, MON + r'\bd_combo.glb', sampling=True)
    print('DONE bd2')


# ============================================================
# 2. 深渊传令官（abyss_herald.glb，157 骨）
# ============================================================
ROOT_B = 'Root_M_011'
BACK_A = 'BackA_M_012'
BACK_B = 'BackB_M_013'
CHEST = 'Chest_M_014'
NECK = 'Neck_M_0724'
HEAD = 'Head_M_0725'
HAIR = 'Hair_M_0726'
JAW = 'Jaw_M_0727'
SCAP_R = 'Scapula_R_015'
SH_R = 'Shoulder_R_0697'
EL_R = 'Elbow_R_0698'
WR_R = 'Wrist_R_0702'
SCAP_L = 'Scapula_L_0765'
SH_L = 'Shoulder_L_0766'
EL_L = 'Elbow_L_0767'
WR_L = 'Wrist_L_0768'
HIP_R = 'Hip_R_0815'
KNEE_R = 'Knee_R_0816'
ANK_R = 'Ankle_R_0797'
TOE_R = 'MiddleToe1_R_0798'
HIP_L = 'Hip_L_0833'
KNEE_L = 'Knee_L_0834'
ANK_L = 'Ankle_L_0835'
TOE_L = 'MiddleToe1_L_0836'
WING_MAIN_R = ['joint16_R_0730', 'joint17_R_0731', 'joint18_R_0732', 'joint19_R_0733']
WING_MAIN_L = ['joint16_L_0790', 'joint17_L_0791', 'joint18_L_0792', 'joint19_L_0793']
WING_FAN1_R = ['joint40_R_0734', 'joint35_R_0735', 'joint36_R_0736',
               'joint37_R_0717', 'joint38_R_0718', 'joint39_R_0719']
WING_FAN1_L = ['joint40_L_0794', 'joint35_L_0795', 'joint36_L_0796',
               'joint37_L_0777', 'joint38_L_0778', 'joint39_L_0779']
WING_FAN2_R = ['joint29_R_0740', 'joint30_R_0741', 'joint31_R_0742',
               'joint32_R_0743', 'joint33_R_0744', 'joint34_R_0745']
WING_FAN2_L = ['joint29_L_0800', 'joint30_L_0801', 'joint31_L_0802',
               'joint32_L_0803', 'joint33_L_0804', 'joint34_L_0805']
WING_FAN3_R = ['joint23_R_0746', 'joint24_R_0747', 'joint25_R_0748',
               'joint26_R_0749', 'joint27_R_0750', 'joint28_R_0751']
WING_FAN3_L = ['joint23_L_0806', 'joint24_L_0807', 'joint25_L_0808',
               'joint26_L_0809', 'joint27_L_0810', 'joint28_L_0811']
WING_TIP_R = ['joint22_R_0752', 'joint21_R_0753', 'joint20_R_0754']
WING_TIP_L = ['joint22_L_0812', 'joint21_L_0813', 'joint20_L_0814']
AB_WING_R = WING_MAIN_R + WING_FAN1_R + WING_FAN2_R + WING_FAN3_R + WING_TIP_R
AB_WING_L = WING_MAIN_L + WING_FAN1_L + WING_FAN2_L + WING_FAN3_L + WING_TIP_L
AB_ALL = [ROOT_B, BACK_A, BACK_B, CHEST, NECK, HEAD, HAIR, JAW,
          SCAP_R, SH_R, EL_R, WR_R, SCAP_L, SH_L, EL_L, WR_L,
          HIP_R, KNEE_R, ANK_R, TOE_R, HIP_L, KNEE_L, ANK_L, TOE_L] + AB_WING_R + AB_WING_L
AB_LOC_SCALE = 0.015


def build_ab():
    scene, arm = fresh(MON + r'\abyss_herald.glb', pick_max=True)
    global bone
    bone = arm.pose.bones.__getitem__
    drop_imported_actions()

    def ab_key_loc(frame, world_vec):
        key_loc(bone(ROOT_B), frame, world_vec, AB_LOC_SCALE)

    def rest(frame):
        for n in AB_ALL:
            key(bone(n), frame, [])
        ab_key_loc(frame, (0, 0, 0))

    def spine(frame, pitch=0.0, yaw=0.0, roll=0.0):
        w = (0.30, 0.26, 0.28, 0.16)
        for n, k in zip((BACK_A, BACK_B, CHEST, NECK), w):
            key(bone(n), frame, [(X, pitch * k), (Z, yaw * k), (Y, roll * k)])

    def look(frame, pitch=0.0, yaw=0.0, roll=0.0):
        key(bone(HEAD), frame, [(X, pitch), (Z, yaw), (Y, roll)])
        key(bone(HAIR), frame, [(X, pitch * 0.35), (Z, yaw * 0.4)])

    def jaw(frame, deg):
        key(bone(JAW), frame, [(X, deg)])

    def arms(frame, up_r=0.0, out_r=0.0, yaw_r=0.0, elbow_r=0.0,
             up_l=0.0, out_l=0.0, yaw_l=0.0, elbow_l=0.0):
        key(bone(SCAP_R), frame, [(Y, out_r * 0.18), (Z, yaw_r * 0.12)])
        key(bone(SH_R), frame, [(X, -up_r), (Y, out_r), (Z, yaw_r)])
        key(bone(EL_R), frame, [(X, -elbow_r)])
        key(bone(WR_R), frame, [(X, -6)])
        key(bone(SCAP_L), frame, [(Y, -out_l * 0.18), (Z, -yaw_l * 0.12)])
        key(bone(SH_L), frame, [(X, -up_l), (Y, -out_l), (Z, -yaw_l)])
        key(bone(EL_L), frame, [(X, -elbow_l)])
        key(bone(WR_L), frame, [(X, -6)])

    def legs(frame, step_r=0.0, step_l=0.0, knee_r=0.0, knee_l=0.0, out_r=0.0, out_l=0.0):
        key(bone(HIP_R), frame, [(X, -step_r), (Y, out_r)])
        key(bone(KNEE_R), frame, [(X, knee_r)])
        key(bone(ANK_R), frame, [])
        key(bone(HIP_L), frame, [(X, -step_l), (Y, -out_l)])
        key(bone(KNEE_L), frame, [(X, knee_l)])
        key(bone(ANK_L), frame, [])

    def wings(frame, spread=0.0, lift=0.0, sway=0.0):
        wmain = (0.38, 0.30, 0.24, 0.18)
        wfan = (0.22, 0.19, 0.16, 0.13, 0.11, 0.09)
        wtip = (0.4, 0.3, 0.3)
        for i, n in enumerate(WING_MAIN_R):
            key(bone(n), frame, [(Z, spread * wmain[i]), (Y, lift * wmain[i]), (X, sway * wmain[i])])
        for i, n in enumerate(WING_MAIN_L):
            key(bone(n), frame, [(Z, -spread * wmain[i]), (Y, -lift * wmain[i]), (X, sway * wmain[i])])
        for cr, cl in ((WING_FAN1_R, WING_FAN1_L), (WING_FAN2_R, WING_FAN2_L),
                       (WING_FAN3_R, WING_FAN3_L)):
            for i, n in enumerate(cr):
                key(bone(n), frame, [(Z, spread * wfan[i] * 0.9), (Y, lift * wfan[i]), (X, sway * wfan[i])])
            for i, n in enumerate(cl):
                key(bone(n), frame, [(Z, -spread * wfan[i] * 0.9), (Y, -lift * wfan[i]), (X, sway * wfan[i])])
        for i, n in enumerate(WING_TIP_R):
            key(bone(n), frame, [(Z, spread * wtip[i] * 0.7), (Y, lift * wtip[i])])
        for i, n in enumerate(WING_TIP_L):
            key(bone(n), frame, [(Z, -spread * wtip[i] * 0.7), (Y, -lift * wtip[i])])

    # ---- ab_mech_fall：六翼尽展 → 合拢禁言 → 圣言爆开（80 帧 ≈ 2.7s）----
    new_action(arm, 'ab_mech_fall')
    rest(1)
    spine(12, pitch=-6)
    look(12, pitch=-10)
    jaw(12, 6)
    arms(12, up_r=30, out_r=25, up_l=30, out_l=25)
    wings(12, spread=38, lift=26)
    legs(12)
    ab_key_loc(12, (0, 0, 8))
    spine(28, pitch=8)
    look(28, pitch=6)
    jaw(28, 10)
    arms(28, up_r=56, out_r=8, yaw_r=-18, elbow_r=30,
         up_l=56, out_l=8, yaw_l=-18, elbow_l=30)
    wings(28, spread=-12, lift=8)
    legs(28, knee_r=10, knee_l=10)
    ab_key_loc(28, (0, 0, -6))
    spine(44, pitch=-10)
    look(44, pitch=-16)
    jaw(44, 26)
    arms(44, up_r=80, out_r=30, up_l=80, out_l=30)
    wings(44, spread=56, lift=34)
    ab_key_loc(44, (0, 0, 10))
    spine(60, pitch=-6)
    look(60, pitch=-10)
    jaw(60, 10)
    arms(60, up_r=50, out_r=22, up_l=50, out_l=22)
    wings(60, spread=30, lift=20)
    rest(80)

    # ---- ab_judge_combo：拧身蓄力 → 右臂横扫 → 回身 → 左臂横扫（62 帧 ≈ 2.0s）----
    new_action(arm, 'ab_judge_combo')
    rest(1)
    spine(10, pitch=-4, yaw=24, roll=4)
    look(10, yaw=-14)
    arms(10, up_r=20, out_r=10, yaw_r=-32, elbow_r=40,
         up_l=-6, out_l=8, yaw_l=16)
    wings(10, spread=18, lift=10)
    legs(10, step_l=8, knee_l=14)
    spine(22, pitch=10, yaw=-28, roll=-4)
    look(22, pitch=4, yaw=18)
    jaw(22, 16)
    arms(22, up_r=14, out_r=-6, yaw_r=58, elbow_r=8,
         up_l=6, out_l=12, yaw_l=-20)
    wings(22, spread=-8, lift=6)
    legs(22, step_l=-10, knee_r=12, knee_l=18)
    ab_key_loc(22, (0, 0, -6))
    spine(34, pitch=4, yaw=20)
    look(34, yaw=-12)
    arms(34, up_r=10, out_r=6, yaw_r=10,
         up_l=18, out_l=-4, yaw_l=46, elbow_l=10)
    wings(34, spread=14, lift=10)
    spine(44, pitch=8, yaw=-22)
    look(44, yaw=14)
    jaw(44, 12)
    arms(44, up_r=16, out_r=-4, yaw_r=30,
         up_l=12, out_l=10, yaw_l=-24)
    wings(44, spread=-6)
    rest(62)

    acts = [bpy.data.actions[n] for n in ('ab_mech_fall', 'ab_judge_combo')]
    scene.frame_end = 80
    render_preview(scene, arm, acts, 'ab2', (10.0, -15.0, 7.0), (0, 0, 4.2),
                   [12, 28, 44, 60])
    export_glb(arm, MON + r'\ab_combo.glb', sampling=False)
    print('DONE ab2')


# ============================================================
# 3. 圣翼裁决者（seraph_ascendant.glb）
# ============================================================
SPINE = ['Waist', 'Spine01', 'Spine02', 'NeckTwist01', 'NeckTwist02']
SR_ARMS = ['L_Clavicle', 'L_Upperarm', 'L_Forearm', 'L_Hand',
           'R_Clavicle', 'R_Upperarm', 'R_Forearm', 'R_Hand']
SR_LEGS = ['L_Thigh', 'L_Calf', 'L_Foot', 'R_Thigh', 'R_Calf', 'R_Foot']
SR_ALL = SPINE + ['Head'] + SR_ARMS + SR_LEGS

AX_UP = Vector((0, 0, 1))
AX_FWD = Vector((1, 0, 0))
AX_LEFT = Vector((0, 1, 0))
SR_ARM = None
SR_BASIS = {}
SR_WROT = {}


def sr_key(name, frame, rots):
    pb = SR_ARM.pose.bones[name]
    q = Quaternion((1, 0, 0, 0))
    for axis, deg in rots:
        q = q @ q_world(pb, axis, deg)
    sr_set(name, frame, q)


def sr_set(name, frame, q):
    pb = SR_ARM.pose.bones[name]
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = q
    pb.keyframe_insert('rotation_quaternion', frame=frame)
    SR_BASIS[name] = q.copy()
    SR_WROT.pop(name, None)


def sr_world_rot(pb):
    cached = SR_WROT.get(pb.name)
    if cached is not None:
        return cached
    rest_b = pb.bone.matrix_local.to_3x3()
    if pb.parent is None:
        w = rest_b.copy()
    else:
        rest_p = pb.parent.bone.matrix_local.to_3x3()
        w = sr_world_rot(pb.parent) @ rest_p.inverted() @ rest_b
    basis = SR_BASIS.get(pb.name)
    if basis is not None:
        w = w @ basis.to_matrix()
    SR_WROT[pb.name] = w
    return w


def sr_aim(name, child, frame, target):
    pb = SR_ARM.pose.bones[name]
    rest_b = pb.bone.matrix_local.to_3x3()
    child_b = SR_ARM.data.bones[child]
    off = child_b.head_local - pb.bone.head_local
    if off.length < 1e-6:
        off = child_b.tail_local - pb.bone.head_local
    off_local = (rest_b.inverted() @ off).normalized()
    if pb.parent is None:
        k = rest_b.copy()
    else:
        rest_p = pb.parent.bone.matrix_local.to_3x3()
        k = sr_world_rot(pb.parent) @ rest_p.inverted() @ rest_b
    tgt = (k.inverted() @ Vector(target)).normalized()
    q = off_local.rotation_difference(tgt)
    sr_set(name, frame, q)
    SR_WROT[name] = k @ q.to_matrix()


def sr_limb_dir(side, fwd, out):
    f = math.radians(fwd)
    o = math.radians(out)
    d = -AX_UP * (math.cos(f) * math.cos(o))
    d += AX_FWD * (math.sin(f) * math.cos(o))
    d += AX_LEFT * (side * math.sin(o))
    return d.normalized()


def sr_bend(dirv, toward, deg):
    axis = dirv.cross(toward)
    if axis.length < 1e-6:
        return dirv.copy()
    return (Quaternion(axis.normalized(), math.radians(deg)) @ dirv).normalized()


def sr_pose_arm(frame, side, fwd=0.0, out=4.0, elbow=12.0, twist=0.0, clav=0.0):
    pre = 'L_' if side > 0 else 'R_'
    sr_key(pre + 'Clavicle', frame, [(AX_FWD, side * clav)])
    d = sr_limb_dir(side, fwd, out)
    sr_aim(pre + 'Upperarm', pre + 'Forearm', frame, d)
    d_f = sr_bend(d, AX_FWD, elbow)
    sr_aim(pre + 'Forearm', pre + 'Hand', frame, d_f)
    sr_key(pre + 'Hand', frame, [(AX_FWD, side * twist)])


def sr_pose_leg(frame, side, fwd=0.0, out=3.0, knee=5.0, toe=0.0):
    pre = 'L_' if side > 0 else 'R_'
    d = sr_limb_dir(side, fwd, out)
    sr_aim(pre + 'Thigh', pre + 'Calf', frame, d)
    d_c = sr_bend(d, -AX_FWD, knee)
    sr_aim(pre + 'Calf', pre + 'Foot', frame, d_c)
    t = math.radians(toe)
    foot_dir = (AX_FWD * math.cos(t) - AX_UP * math.sin(t)).normalized()
    sr_aim(pre + 'Foot', pre + 'ToeBase', frame, foot_dir)
    sr_key(pre + 'ToeBase', frame, [(AX_LEFT, 0)])


def sr_spine(frame, pitch=0.0, yaw=0.0, roll=0.0):
    w = (0.22, 0.24, 0.26, 0.16, 0.12)
    for n, k in zip(SPINE, w):
        sr_key(n, frame, [(AX_LEFT, pitch * k), (AX_UP, yaw * k), (AX_FWD, roll * k)])


def sr_head(frame, pitch=0.0, yaw=0.0, roll=0.0):
    sr_key('Head', frame, [(AX_LEFT, pitch), (AX_UP, yaw), (AX_FWD, roll)])


def sr_pelvis(frame, drop=0.0):
    pb = SR_ARM.pose.bones['Pelvis']
    pb.rotation_mode = 'QUATERNION'
    rest_b = pb.bone.matrix_local.to_3x3()
    pb.location = rest_b.inverted() @ (AX_UP * drop)
    pb.keyframe_insert('location', frame=frame)


def sr_frame_pose(frame, sp=None, hd=None, al=None, ar=None, ll=None, lr=None, hip=0.0):
    SR_BASIS.clear()
    SR_WROT.clear()
    sr_spine(frame, **(sp or {}))
    sr_head(frame, **(hd or {}))
    sr_pose_arm(frame, +1, **(al or {}))
    sr_pose_arm(frame, -1, **(ar or {}))
    sr_pose_leg(frame, +1, **(ll or {}))
    sr_pose_leg(frame, -1, **(lr or {}))
    sr_pelvis(frame, hip)


def build_seraph():
    global SR_ARM, AX_UP, AX_FWD, AX_LEFT
    scene, arm = fresh(MON + r'\seraph_ascendant.glb', pick_max=True)
    SR_ARM = arm
    drop_imported_actions()
    m = arm.matrix_world.to_3x3().inverted()
    AX_UP = (m @ Vector((0, 0, 1))).normalized()
    AX_FWD = (m @ Vector((1, 0, 0))).normalized()
    AX_LEFT = (m @ Vector((0, 1, 0))).normalized()

    # ---- sr_sun_rise：沉身收势 → 双臂托举圣阳 → 下压（90 帧 ≈ 3s）----
    new_action(arm, 'sr_sun_rise')
    sr_frame_pose(1)
    sr_frame_pose(10, sp={'pitch': -6}, hd={'pitch': -6},
                  al={'fwd': 20, 'out': 10, 'elbow': 24},
                  ar={'fwd': 20, 'out': 10, 'elbow': 24},
                  ll={'out': 4, 'knee': 16}, lr={'out': 4, 'knee': 16}, hip=-0.02)
    sr_frame_pose(24, sp={'pitch': -16}, hd={'pitch': -18},
                  al={'fwd': 70, 'out': 22, 'elbow': 10},
                  ar={'fwd': 70, 'out': 22, 'elbow': 10},
                  ll={'out': 4, 'knee': 6}, lr={'out': 4, 'knee': 6}, hip=0.01)
    sr_frame_pose(38, sp={'pitch': -20}, hd={'pitch': -22},
                  al={'fwd': 95, 'out': 28, 'elbow': 4},
                  ar={'fwd': 95, 'out': 28, 'elbow': 4},
                  ll={'out': 4, 'knee': 4}, lr={'out': 4, 'knee': 4}, hip=0.016)
    sr_frame_pose(52, sp={'pitch': 6}, hd={'pitch': 4},
                  al={'fwd': 40, 'out': 20, 'elbow': 18},
                  ar={'fwd': 40, 'out': 20, 'elbow': 18},
                  ll={'fwd': 6, 'out': 4, 'knee': 20}, lr={'fwd': 6, 'out': 4, 'knee': 20}, hip=-0.024)
    sr_frame_pose(66, sp={'pitch': -6}, hd={'pitch': -4},
                  al={'fwd': 55, 'out': 22, 'elbow': 14},
                  ar={'fwd': 55, 'out': 22, 'elbow': 14},
                  ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8})
    sr_frame_pose(78, sp={'pitch': 2},
                  al={'fwd': 20, 'out': 8, 'elbow': 16},
                  ar={'fwd': 20, 'out': 8, 'elbow': 16})
    sr_frame_pose(90)

    # ---- sr_sun_combo：拧腰蓄力 → 右横扫 → 回身 → 左横扫（66 帧 ≈ 2.2s）----
    new_action(arm, 'sr_sun_combo')
    sr_frame_pose(1)
    sr_frame_pose(10, sp={'pitch': -4, 'yaw': 22}, hd={'yaw': 16},
                  al={'fwd': -18, 'out': 14, 'elbow': 30},
                  ar={'fwd': 40, 'out': 24, 'elbow': 44},
                  ll={'fwd': -6, 'out': 4, 'knee': 12}, lr={'fwd': 10, 'out': 4, 'knee': 16}, hip=-0.012)
    sr_frame_pose(20, sp={'pitch': 8, 'yaw': -26}, hd={'pitch': 4, 'yaw': -18},
                  al={'fwd': 30, 'out': 10, 'elbow': 12},
                  ar={'fwd': 70, 'out': -6, 'elbow': 6, 'twist': 6},
                  ll={'fwd': 12, 'out': 4, 'knee': 18}, lr={'fwd': -8, 'out': 4, 'knee': 20}, hip=-0.02)
    sr_frame_pose(30, sp={'pitch': 3, 'yaw': -6}, hd={'yaw': -4},
                  al={'fwd': 8, 'out': 6, 'elbow': 16},
                  ar={'fwd': 30, 'out': 4, 'elbow': 12},
                  ll={'out': 3, 'knee': 9}, lr={'out': 3, 'knee': 10})
    sr_frame_pose(40, sp={'pitch': 7, 'yaw': 24}, hd={'pitch': 3, 'yaw': 16},
                  al={'fwd': 72, 'out': -4, 'elbow': 6, 'twist': 6},
                  ar={'fwd': 14, 'out': 10, 'elbow': 18},
                  ll={'fwd': -8, 'out': 4, 'knee': 20}, lr={'fwd': 12, 'out': 4, 'knee': 16}, hip=-0.018)
    sr_frame_pose(52, sp={'pitch': 3, 'yaw': -6}, hd={'yaw': -4},
                  al={'fwd': 20, 'out': 6, 'elbow': 14},
                  ar={'fwd': 10, 'out': 5, 'elbow': 12},
                  ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8})
    sr_frame_pose(66)

    acts = [bpy.data.actions[n] for n in ('sr_sun_rise', 'sr_sun_combo')]
    scene.frame_end = 90
    render_preview(scene, arm, acts, 'sr2', (10.5, -15.5, 7.5), (0, 0, 4.3),
                   [24, 38, 52, 66])
    export_glb(arm, MON + r'\seraph_combo.glb', sampling=True)
    print('DONE sr2')


build_bd()
build_ab()
build_seraph()
print('ALL DONE')
