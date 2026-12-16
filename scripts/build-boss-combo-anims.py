"""前三关 BOSS 追加骨骼动作（Blender 无头模式）。

产出：
  public/monsters/fd_combo.glb  fd_tide_rise / fd_bite_combo / fd_heat_rise / fd_wing_combo
  public/monsters/dk_combo.glb  dk_field_cast / dk_rush_combo

约定完全沿用 scripts/build-skill-anims.py：
1. 导入 glTF **之前**把 fps 设为 30；
2. 姿势角度用世界轴描述：X=俯仰 / Y=展翼 / Z=扭腰；
3. 龙骑士武器骨 Bone_Sword_R_1 逐帧 bake 到右手，否则斧头会脱手；
4. 火龙左右翼根用相反符号（FD_WR / FD_WL），避免"翅膀弄反"。

用法：
    "D:\\blender\\blender.exe" --background --factory-startup --python scripts/build-boss-combo-anims.py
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


def key_loc(pb, frame, world_vec):
    m = pb.bone.matrix_local.to_3x3()
    pb.location = m.inverted() @ Vector(world_vec)
    pb.keyframe_insert('location', frame=frame)


def fresh(src):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 1
    bpy.ops.import_scene.gltf(filepath=src)
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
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


def export_glb(arm, out):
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
        export_force_sampling=True,
    )
    print('EXPORTED', out)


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
# 火龙（fire_dragon_boss.glb，86 骨）
# ============================================================
FD_PELVIS = 'Bone009_01'
FD_B1 = 'Bone010_02'
FD_B2 = 'Bone011_03'
FD_CHEST = 'Bone012_04'
FD_N0 = 'Bone013_05'
FD_N1 = 'Bone014_06'
FD_N2 = 'Bone015_07'
FD_HEAD = 'Bone017_08'
FD_SKULL = 'Bone016_013'
FD_JAW = ['mouse1_09', 'mouse2_010', 'mouse3_011', 'mouse4_012']
FD_TAIL = ['Bone001_067', 'Bone002_068', 'Bone003_069', 'Bone004_070',
           'Bone005_071', 'Bone006_072', 'Bone007_073', 'Bone008_074']
FD_WL = 'Bone027_043'
FD_WR = 'Bone072_020'
FD_BODY = [FD_PELVIS, FD_B1, FD_B2, FD_CHEST, FD_N0, FD_N1, FD_N2, FD_HEAD, FD_SKULL]


def build_fd():
    scene, arm = fresh(MON + r'\fire_dragon_boss.glb')
    pose = arm.pose
    drop_imported_actions()

    def bone(n):
        return pose.bones[n]

    def rest(frame):
        for n in FD_BODY + FD_JAW + FD_TAIL + [FD_WL, FD_WR]:
            key(bone(n), frame, [])
        key_loc(bone(FD_PELVIS), frame, (0, 0, 0))

    def rear(frame, k, jaw, head_z=0.0):
        for n, s in ((FD_PELVIS, -9), (FD_B1, -8), (FD_B2, -7), (FD_CHEST, -6),
                     (FD_N0, -8), (FD_N1, -9), (FD_N2, -8), (FD_HEAD, -10), (FD_SKULL, -6)):
            key(bone(n), frame, [(X, s * k)])
        if head_z:
            key(bone(FD_HEAD), frame, [(X, -10 * k), (Z, head_z)])
            key(bone(FD_N2), frame, [(X, -8 * k), (Z, head_z * 0.6)])
        for j in FD_JAW:
            key(bone(j), frame, [(X, jaw)])
        key_loc(bone(FD_PELVIS), frame, (0, 0, 0.10 * max(0.0, k)))

    def lunge(frame, k, jaw):
        """整条上身向前下方压（咬合 / 砸击），尾巴反向甩起。"""
        for n, s in ((FD_PELVIS, 10), (FD_B1, 9), (FD_B2, 8), (FD_CHEST, 7),
                     (FD_N0, 10), (FD_N1, 12), (FD_N2, 12), (FD_HEAD, 14), (FD_SKULL, 8)):
            key(bone(n), frame, [(X, s * k)])
        for j in FD_JAW:
            key(bone(j), frame, [(X, jaw)])
        key_loc(bone(FD_PELVIS), frame, (0, 0, -0.28 * k))

    def wings(frame, ya, yb):
        key(bone(FD_WR), frame, [(Y, ya)])
        key(bone(FD_WL), frame, [(Y, yb)])

    def tail(frame, side, lift):
        for i, n in enumerate(FD_TAIL):
            key(bone(n), frame, [(Z, side * (0.5 + i * 0.16)), (X, lift * (0.4 + i * 0.1))])

    # ---- fd_tide_rise：立身展翼、两次甩头咆哮（80 帧 ≈ 2.7s，熔岩潮汐起手）----
    new_action(arm, 'fd_tide_rise')
    rest(1)
    rear(12, 0.9, 10)
    wings(12, -24, 24)
    tail(12, 6, 8)
    rear(26, 1.35, 26, head_z=10)
    wings(26, -40, 40)
    tail(26, 14, 16)
    rear(38, 1.3, 22, head_z=-8)
    wings(38, -34, 30)
    tail(38, -10, 14)
    rear(52, 1.05, 14, head_z=6)
    wings(52, -24, 26)
    tail(52, 8, 10)
    rear(66, 0.4, 4)
    wings(66, -8, 8)
    tail(66, 2, 2)
    rest(80)

    # ---- fd_bite_combo：抬头蓄力 → 前扑咬合 → 回身二次咬（60 帧 = 2s）----
    new_action(arm, 'fd_bite_combo')
    rest(1)
    rear(10, 0.7, 18)
    wings(10, -14, 14)
    tail(10, 6, 6)
    lunge(18, 1.0, 28)
    wings(18, 10, -10)
    tail(18, -14, -10)
    rear(25, 0.55, 10)
    wings(25, -8, 8)
    tail(25, 8, 6)
    lunge(33, 0.9, 26)
    wings(33, 8, -8)
    tail(33, -12, -8)
    rear(42, 0.45, 8)
    wings(42, -6, 6)
    tail(42, 4, 4)
    rest(60)

    # ---- fd_heat_rise：仰头吸热、左右摆头（70 帧 ≈ 2.3s，焚海热浪起手）----
    new_action(arm, 'fd_heat_rise')
    rest(1)
    rear(12, 0.9, 16)
    wings(12, -26, 26)
    rear(24, 1.25, 28, head_z=14)
    wings(24, -42, 42)
    tail(24, 12, 16)
    rear(34, 1.2, 24, head_z=-14)
    wings(34, -38, 36)
    tail(34, -12, 14)
    rear(45, 1.15, 26, head_z=12)
    wings(45, -40, 40)
    tail(45, 10, 15)
    rear(58, 0.6, 10)
    wings(58, -14, 14)
    tail(58, 4, 6)
    rest(70)

    # ---- fd_wing_combo：拧腰展翼 → 双翼前拍 → 反向回拍（60 帧 = 2s）----
    new_action(arm, 'fd_wing_combo')
    rest(1)
    key(bone(FD_CHEST), 10, [(Z, -18)])
    key(bone(FD_N2), 10, [(Z, -10)])
    key(bone(FD_HEAD), 10, [(Z, -12)])
    wings(10, -30, 30)
    tail(10, 10, 10)
    key(bone(FD_CHEST), 21, [(Z, 14)])
    key(bone(FD_N2), 21, [(Z, 8)])
    key(bone(FD_HEAD), 21, [(Z, 10)])
    wings(21, 28, -28)
    tail(21, -14, 8)
    key(bone(FD_CHEST), 33, [(Z, -12)])
    key(bone(FD_HEAD), 33, [(Z, -8)])
    wings(33, -34, 34)
    tail(33, 12, 10)
    key(bone(FD_CHEST), 44, [(Z, 8)])
    wings(44, 16, -16)
    tail(44, -8, 6)
    key(bone(FD_CHEST), 52, [(Z, -4)])
    wings(52, -6, 6)
    tail(52, 3, 3)
    rest(60)

    acts = [bpy.data.actions[n] for n in
            ('fd_tide_rise', 'fd_bite_combo', 'fd_heat_rise', 'fd_wing_combo')]
    scene.frame_end = 80
    render_preview(scene, arm, acts, 'fd', (9.5, -12.5, 6.2), (0, 0, 3.6),
                   [12, 26, 38, 52])
    render_preview(scene, arm, acts, 'fdface', (0, -17.5, 4.6), (0, 0, 3.8),
                   [21, 33])
    export_glb(arm, MON + r'\fd_combo.glb')
    print('DONE fd')


# ============================================================
# 雷霆龙骑士（dk_idle.glb，85 骨）
# ============================================================
DK_SPINE = 'Bone_Spine01_51'
DK_CHEST = 'Bone_Chest_50'
DK_NECK = 'Bone_Neck_49'
DK_HEAD = 'Bone_Head_48'
DK_JAW = 'Bone_HeadJaw_46'
DK_HIP = 'Bone_Hip_69'
DK_S_R = 'Bone_Shoulder_R_21'
DK_A_R = 'Bone_Arm_R_18'
DK_F_R = 'Bone_ArmFore_R_17'
DK_H_R = 'Bone_ArmHand_R_16'
DK_SWORD = 'Bone_Sword_R_1'
DK_S_L = 'Bone_Shoulder_L_31'
DK_A_L = 'Bone_Arm_L_28'
DK_F_L = 'Bone_ArmFore_L_27'
DK_H_L = 'Bone_ArmHand_L_26'
DK_TAIL = ['Bone_Tail_00_68', 'Bone_Tail_02_67', 'Bone_Tail_04_66', 'Bone_Tail_06_64']
DK_WING_L = 'Bone_Wing_L_11'
DK_WING_R = 'Bone_Wing_R_41'
DK_THIGH_R = 'Bone_LegThigh_R_58'
DK_THIGH_L = 'Bone_LegThigh_L_63'
DK_CALF_R = 'Bone_LegCalf_R_57'
DK_CALF_L = 'Bone_LegCalf_L_62'
DK_ALL = [DK_SPINE, DK_CHEST, DK_NECK, DK_HEAD, DK_JAW, DK_HIP,
          DK_S_R, DK_A_R, DK_F_R, DK_H_R, DK_S_L, DK_A_L, DK_F_L, DK_H_L,
          DK_THIGH_R, DK_THIGH_L, DK_CALF_R, DK_CALF_L,
          DK_WING_L, DK_WING_R] + DK_TAIL


def build_dk():
    scene, arm = fresh(MON + r'\dk_idle.glb')
    pose = arm.pose

    def bone(n):
        return pose.bones[n]

    def rest(frame):
        for n in DK_ALL:
            key(bone(n), frame, [])
        key_loc(bone(DK_HIP), frame, (0, 0, 0))

    # 握持偏移必须在删 action 之前从待机段取到
    use_action(arm, bpy.data.actions['Armature_Stand_full'])
    scene.frame_set(20)
    grip = bone(DK_H_R).matrix.inverted() @ bone(DK_SWORD).matrix.copy()
    drop_imported_actions()

    def attach_sword(end):
        hand = pose.bones[DK_H_R]
        sword = pose.bones[DK_SWORD]
        sword.rotation_mode = 'QUATERNION'
        for f in range(1, end + 1):
            scene.frame_set(f)
            sword.matrix = hand.matrix @ grip
            sword.keyframe_insert('location', frame=f)
            sword.keyframe_insert('rotation_quaternion', frame=f)

    def raise_pose(frame):
        key(bone(DK_SPINE), frame, [(X, -12), (Z, -10)])
        key(bone(DK_CHEST), frame, [(X, -8), (Z, -12)])
        key(bone(DK_S_R), frame, [(X, 32), (Z, -8)])
        key(bone(DK_A_R), frame, [(X, 150), (Y, -16)])
        key(bone(DK_F_R), frame, [(X, -16)])
        key(bone(DK_H_R), frame, [(X, -8)])
        key(bone(DK_A_L), frame, [(X, 28), (Z, 18)])
        key(bone(DK_F_L), frame, [(X, -20)])
        key(bone(DK_NECK), frame, [(X, -22)])
        key(bone(DK_HEAD), frame, [(X, -26)])
        key(bone(DK_JAW), frame, [(X, -18)])
        key(bone(DK_WING_L), frame, [(Y, -14)])
        key(bone(DK_WING_R), frame, [(Y, 14)])
        key_loc(bone(DK_HIP), frame, (0, 0, 0.02))
        for i, t in enumerate(DK_TAIL):
            key(bone(t), frame, [(X, -6 - i * 2)])

    def field_pose(frame, spread):
        """斧头拄地、左臂向侧前方展开：雷狱磁场展开姿势"""
        key(bone(DK_SPINE), frame, [(X, 20), (Z, 8)])
        key(bone(DK_CHEST), frame, [(X, 12), (Z, 10)])
        key(bone(DK_NECK), frame, [(X, -14)])
        key(bone(DK_HEAD), frame, [(X, -16)])
        key(bone(DK_JAW), frame, [(X, -6)])
        key(bone(DK_S_R), frame, [(X, -14)])
        key(bone(DK_A_R), frame, [(X, -58), (Z, 10)])
        key(bone(DK_F_R), frame, [(X, 14)])
        key(bone(DK_H_R), frame, [(X, 18)])
        key(bone(DK_S_L), frame, [(X, 20)])
        key(bone(DK_A_L), frame, [(X, -46), (Z, -spread)])
        key(bone(DK_F_L), frame, [(X, 10)])
        key(bone(DK_H_L), frame, [(X, 8)])
        key(bone(DK_WING_L), frame, [(Y, -18 - spread * 0.35)])
        key(bone(DK_WING_R), frame, [(Y, 18 + spread * 0.35)])
        key(bone(DK_THIGH_R), frame, [(X, 8)])
        key(bone(DK_CALF_R), frame, [(X, -12)])
        key_loc(bone(DK_HIP), frame, (0, 0, -0.16))
        for i, t in enumerate(DK_TAIL):
            key(bone(t), frame, [(X, -8 - i * 3), (Z, 4 + i * 3)])

    # ---- dk_field_cast：举斧引雷 → 拄地展开雷狱（80 帧 ≈ 2.7s）----
    new_action(arm, 'dk_field_cast')
    rest(1)
    raise_pose(16)
    raise_pose(30)
    field_pose(44, 34)
    field_pose(56, 52)
    key(bone(DK_SPINE), 68, [(X, 10), (Z, 4)])
    key(bone(DK_A_R), 68, [(X, -20)])
    key(bone(DK_A_L), 68, [(X, 10), (Z, -20)])
    key(bone(DK_WING_L), 68, [(Y, -10)])
    key(bone(DK_WING_R), 68, [(Y, 10)])
    key_loc(bone(DK_HIP), 68, (0, 0, -0.04))
    rest(80)
    attach_sword(80)

    # ---- dk_rush_combo：拧身蓄力 → 横斩 → 反手回斩（60 帧 = 2s）----
    new_action(arm, 'dk_rush_combo')
    rest(1)
    # 蓄力：上身向右拧，斧头收到身后
    key(bone(DK_SPINE), 10, [(X, -6), (Z, 26)])
    key(bone(DK_CHEST), 10, [(Z, 18)])
    key(bone(DK_NECK), 10, [(Z, -10)])
    key(bone(DK_HEAD), 10, [(Z, -14)])
    key(bone(DK_A_R), 10, [(X, 42), (Z, -30)])
    key(bone(DK_F_R), 10, [(X, -12)])
    key(bone(DK_A_L), 10, [(X, 26), (Z, 18)])
    key(bone(DK_WING_L), 10, [(Y, -12)])
    key(bone(DK_WING_R), 10, [(Y, 12)])
    for i, t in enumerate(DK_TAIL):
        key(bone(t), 10, [(Z, 8 + i * 4)])
    # 第一斩：腰腹反向拧，斧头横扫到另一侧
    key(bone(DK_SPINE), 21, [(X, 8), (Z, -30)])
    key(bone(DK_CHEST), 21, [(X, 4), (Z, -20)])
    key(bone(DK_NECK), 21, [(Z, 12)])
    key(bone(DK_HEAD), 21, [(Z, 16)])
    key(bone(DK_A_R), 21, [(X, -54), (Z, 32)])
    key(bone(DK_F_R), 21, [(X, 8)])
    key(bone(DK_H_R), 21, [(X, 10)])
    key(bone(DK_A_L), 21, [(X, -10), (Z, -24)])
    key(bone(DK_WING_L), 21, [(Y, 10)])
    key(bone(DK_WING_R), 21, [(Y, -10)])
    key_loc(bone(DK_HIP), 21, (0, 0, -0.08))
    for i, t in enumerate(DK_TAIL):
        key(bone(t), 21, [(Z, -10 - i * 5)])
    # 反手回斩
    key(bone(DK_SPINE), 32, [(X, 2), (Z, 24)])
    key(bone(DK_CHEST), 32, [(Z, 16)])
    key(bone(DK_A_R), 32, [(X, 30), (Z, -24)])
    key(bone(DK_F_R), 32, [(X, -6)])
    key(bone(DK_A_L), 32, [(X, 10), (Z, 14)])
    for i, t in enumerate(DK_TAIL):
        key(bone(t), 32, [(Z, 8 + i * 4)])
    # 收招
    key(bone(DK_SPINE), 44, [(X, -4), (Z, -8)])
    key(bone(DK_A_R), 44, [(X, -18), (Z, 6)])
    key(bone(DK_A_L), 44, [(X, 6)])
    key_loc(bone(DK_HIP), 44, (0, 0, -0.02))
    rest(60)
    attach_sword(60)

    acts = [bpy.data.actions[n] for n in ('dk_field_cast', 'dk_rush_combo')]
    scene.frame_end = 80
    render_preview(scene, arm, acts, 'dk', (7.2, -8.2, 4.0), (0, 0, 2.6),
                   [16, 30, 44, 56])
    export_glb(arm, MON + r'\dk_combo.glb')
    print('DONE dk')


build_fd()
build_dk()
print('ALL DONE')
