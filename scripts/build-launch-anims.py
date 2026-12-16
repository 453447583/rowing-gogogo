"""主要 BOSS 的“挑飞后仰”骨骼动画生成器（Blender 5.2 无头模式）。

用户参考姿态（2026-12-06）：不是整体直上直下，而是被打得向后倒——
  1) 双手先自然向前伸出去；
  2) 随后双臂向后甩，胸口打开；
  3) 中段肚子往回收，腰腹不是一根硬板；
  4) 头后仰、双腿一伸一屈向后拖，整个人是“倒退着飞出去”。

产出（每个模型独立动画包，无网格，只含骨骼 + 一条 launch clip）：
  public/monsters/dk_launch.glb           雷霆龙骑士
  public/monsters/bd_launch.glb           暗夜血魔
  public/monsters/ab_launch.glb           深渊传令官
  public/monsters/seraph_launch.glb       圣翼裁决者

两条炎狱火龙共用 fire_dragon_boss.glb，更新在
scripts/build-fd-status-anims.py 生成的 fd_status.glb 里，避免破坏已有的重伤 clip。

用法：
  "D:\\blender\\blender.exe" --background --factory-startup --python scripts/build-launch-anims.py
"""
import bpy
import math
from mathutils import Quaternion, Vector

FPS = 30
ROOT = r'd:\3Dgame - 副本'
MON = ROOT + r'\public\monsters'

# 默认解剖轴（Blender Z-up，模型正面朝 -Y）
AX_X = (1, 0, 0)   # 绕它转 = 前后俯仰；正 = 前倾 / 抬臂向前
AX_Y = (0, 1, 0)   # 绕它转 = 侧倾 / 翅膀上下
AX_Z = (0, 0, 1)   # 绕它转 = 扭腰

# 关键帧：先伸手、再后甩、腰腹回收、后仰悬空、收势落地。
# back = 躯干后仰；belly = 腰腹回收；head = 头后仰；
# arm = 上臂前后摆（正=前伸/负=后甩）；elbow = 肘弯；
# leg = 大腿前后摆；knee = 膝弯。
POSES = [
    (1,   0,  0,  0,   0,  8,  0,  6),
    (6,   8,  2, -6,  78, 14, 10, 10),
    (12, 24, 11,-14,  -8, 24, -8, 28),
    (20, 42, 18,-26, -52, 30,-28, 42),
    (30, 38, 14,-22, -46, 26,-22, 46),
    (42, 22,  6,-10,  16, 16,  4, 18),
    (56,  8,  0, -3,   6,  8,  0,  8),
    (66,  0,  0,  0,   0,  8,  0,  6),
]


def q_world(pb, axis, deg):
    m = pb.bone.matrix_local.to_3x3()
    v = m.inverted() @ Vector(axis)
    return Quaternion(v.normalized(), math.radians(deg))


def fresh(model, pack=None, base_action=None, base_frame=1):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 1
    bpy.ops.import_scene.gltf(filepath=model)
    obj_before = set(bpy.data.objects)
    arm = max((o for o in bpy.data.objects if o.type == 'ARMATURE'),
              key=lambda o: len(o.data.bones))
    if pack:
        bpy.ops.import_scene.gltf(filepath=pack)
        for obj in [o for o in bpy.data.objects if o not in obj_before]:
            bpy.data.objects.remove(obj, do_unlink=True)
    act = bpy.data.actions.get(base_action) if base_action else None
    if act:
        use_action(arm, act)
        scene.frame_set(base_frame)
        bpy.context.view_layer.update()
    base_q = {}
    base_loc = {}
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        base_q[pb.name] = pb.rotation_quaternion.copy()
        base_loc[pb.name] = pb.location.copy()
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    print('RIG', arm.name, 'bones', len(arm.data.bones), 'base', base_action)
    return scene, arm, base_q, base_loc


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


def key(arm, base_q, base_loc, name, frame, rots=(), loc=None):
    pb = arm.pose.bones[name]
    q = base_q.get(name, Quaternion((1, 0, 0, 0))).copy()
    for axis, deg in rots:
        q = q @ q_world(pb, axis, deg)
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = q
    pb.keyframe_insert('rotation_quaternion', frame=frame)
    if loc is not None:
        pb.location = Vector(loc)
        pb.keyframe_insert('location', frame=frame)
    elif name in base_loc:
        pb.location = base_loc[name].copy()
        pb.keyframe_insert('location', frame=frame)


def reset_all(arm, base_q, base_loc, frame):
    for pb in arm.pose.bones:
        key(arm, base_q, base_loc, pb.name, frame)


def rot_pose(arm, base_q, base_loc, frame, cfg, p, side_bias=0.0):
    back, belly, head, armdeg, elbow, legdeg, knee = p
    reset_all(arm, base_q, base_loc, frame)

    # 后仰：下背先塌，胸口再打开；腰腹用反向小角度“吸回去”，不做一整块木板。
    spine = cfg.get('spine', [])
    for i, name in enumerate(spine):
        w = 0.16 + 0.13 * i
        key(arm, base_q, base_loc, name, frame,
            [(AX_X, -back * w), (AX_Z, cfg.get('twist', 0) * w)])
    for name in cfg.get('belly', []):
        key(arm, base_q, base_loc, name, frame, [(AX_X, belly * 0.55)])
    if cfg.get('head'):
        key(arm, base_q, base_loc, cfg['head'], frame, [(AX_X, head)])
    if cfg.get('jaw'):
        key(arm, base_q, base_loc, cfg['jaw'], frame, [(AX_X, -max(0, -head) * 0.22)])

    for s in ('L', 'R'):
        bias = side_bias if s == 'L' else -side_bias
        upper = cfg['upper'].get(s)
        fore = cfg['fore'].get(s)
        hand = cfg['hand'].get(s)
        shoulder = cfg.get('shoulder', {}).get(s)
        if shoulder:
            key(arm, base_q, base_loc, shoulder, frame,
                [(AX_X, armdeg * 0.12), (AX_Y, (1 if s == 'L' else -1) * 6)])
        if upper:
            key(arm, base_q, base_loc, upper, frame,
                [(AX_X, armdeg + bias), (AX_Y, (1 if s == 'L' else -1) * 8)])
        if fore:
            key(arm, base_q, base_loc, fore, frame, [(AX_X, -elbow)])
        if hand:
            key(arm, base_q, base_loc, hand, frame, [(AX_X, -elbow * 0.35)])

        thigh = cfg['thigh'].get(s)
        calf = cfg['calf'].get(s)
        foot = cfg['foot'].get(s)
        if thigh:
            key(arm, base_q, base_loc, thigh, frame,
                [(AX_X, legdeg + bias * 0.5), (AX_Y, (1 if s == 'L' else -1) * 5)])
        if calf:
            key(arm, base_q, base_loc, calf, frame, [(AX_X, -knee)])
        if foot:
            key(arm, base_q, base_loc, foot, frame, [(AX_X, knee * 0.35)])

    # 尾巴/披风：跟着惯性往后甩，左右对称骨不做负缩放。
    for name in cfg.get('tail', []):
        key(arm, base_q, base_loc, name, frame, [(AX_X, -back * 0.32), (AX_Z, -back * 0.12)])
    for side, wing in cfg.get('wing', {}).items():
        sign = 1 if side == 'R' else -1
        for i, name in enumerate(wing):
            key(arm, base_q, base_loc, name, frame,
                [(AX_Y, sign * (-back * 0.55 - i * 1.5)), (AX_Z, sign * (armdeg * 0.10))])


def action_fcurves(act):
    if hasattr(act, 'fcurves'):
        return list(act.fcurves)
    out = []
    for layer in getattr(act, 'layers', []):
        for strip in layer.strips:
            for bag in getattr(strip, 'channelbags', []):
                out.extend(bag.fcurves)
    return out


def validate(arm, action):
    names = set()
    for fc in action_fcurves(action):
        path = fc.data_path
        if not path.startswith('pose.bones["'):
            raise RuntimeError('非法通道 %s: %s' % (action.name, path))
        n = path.split('"')[1]
        if n not in arm.pose.bones:
            raise RuntimeError('骨骼不存在 %s: %s' % (action.name, n))
        names.add(n)
    print('ACTION', action.name, 'frames', tuple(round(v, 1) for v in action.frame_range),
          'bones', len(names), 'fcurves', len(action_fcurves(action)))
    if len(names) < 5:
        raise RuntimeError('%s 动画骨数量异常' % action.name)


def export(arm, out):
    for o in bpy.data.objects:
        o.select_set(False)
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=out, export_format='GLB', use_selection=True,
        export_animations=True, export_animation_mode='ACTIONS',
        export_force_sampling=False, export_optimize_animation_size=False,
    )
    print('EXPORTED', out)


RIGS = {
    'dk': {
        'model': MON + r'\dragonknight.glb',
        'pack': MON + r'\dk_idle.glb',
        'base': 'Armature_Stand_full', 'base_frame': 20,
        'out': MON + r'\dk_launch.glb', 'action': 'dk_launch',
        'spine': ['Bone_Spine01_51', 'Bone_Chest_50', 'Bone_Neck_49'],
        'belly': ['Bone_Spine01_51'],
        'head': 'Bone_Head_48', 'jaw': 'Bone_HeadJaw_46', 'twist': 5,
        'shoulder': {'L': 'Bone_Shoulder_L_31', 'R': 'Bone_Shoulder_R_21'},
        'upper': {'L': 'Bone_Arm_L_28', 'R': 'Bone_Arm_R_18'},
        'fore': {'L': 'Bone_ArmFore_L_27', 'R': 'Bone_ArmFore_R_17'},
        'hand': {'L': 'Bone_ArmHand_L_26', 'R': 'Bone_ArmHand_R_16'},
        'thigh': {'L': 'Bone_LegThigh_L_63', 'R': 'Bone_LegThigh_R_58'},
        'calf': {'L': 'Bone_LegCalf_L_62', 'R': 'Bone_LegCalf_R_57'},
        'foot': {'L': 'Bone_LegAnkle_L_61', 'R': 'Bone_LegAnkle_R_56'},
        'tail': ['Bone_Tail_00_68', 'Bone_Tail_02_67', 'Bone_Tail_04_66', 'Bone_Tail_06_64'],
        'wing': {
            'R': ['Bone_Wing_R_41', 'Bone_Wing_R_01_40', 'Bone_Wing_R_02_39'],
            'L': ['Bone_Wing_L_11', 'Bone_Wing_L_01_10', 'Bone_Wing_L_02_9'],
        },
    },
    'bd': {
        'model': MON + r'\blood_demon_prince.glb',
        'pack': None, 'base': 'stand', 'base_frame': 1,
        'out': MON + r'\bd_launch.glb', 'action': 'bd_launch',
        'spine': ['Bip001 Pelvis_02', 'Bip001 Spine_03', 'Bip001 Spine1_016', 'Bip001 Neck_017'],
        'belly': ['Bip001 Spine_03'],
        'head': 'Bip001 Head_018', 'twist': 4,
        'shoulder': {'L': 'Bip001 L Clavicle_021', 'R': 'Bip001 R Clavicle_035'},
        'upper': {'L': 'Bip001 L UpperArm_022', 'R': 'Bip001 R UpperArm_036'},
        'fore': {'L': 'Bip001 L Forearm_023', 'R': 'Bip001 R Forearm_037'},
        'hand': {'L': 'Bip001 L Hand_024', 'R': 'Bip001 R Hand_038'},
        'thigh': {'L': 'Bip001 L Thigh_04', 'R': 'Bip001 R Thigh_010'},
        'calf': {'L': 'Bip001 L Calf_05', 'R': 'Bip001 R Calf_011'},
        'foot': {'L': 'Bip001 L Foot_06', 'R': 'Bip001 R Foot_012'},
        'tail': ['Bip001 Tail_069', 'Bip001 Tail1_070'],
    },
    'ab': {
        'model': MON + r'\abyss_herald.glb',
        'pack': MON + r'\ab_anims.glb', 'base': 'ab_idle', 'base_frame': 1,
        'out': MON + r'\ab_launch.glb', 'action': 'ab_launch',
        'spine': ['Root_M_011', 'BackA_M_012', 'BackB_M_013', 'Chest_M_014', 'Neck_M_0724'],
        'belly': ['BackB_M_013'],
        'head': 'Head_M_0725', 'jaw': 'Jaw_M_0727', 'twist': 5,
        'shoulder': {'L': 'Scapula_L_0765', 'R': 'Scapula_R_015'},
        'upper': {'L': 'Shoulder_L_0766', 'R': 'Shoulder_R_0697'},
        'fore': {'L': 'Elbow_L_0767', 'R': 'Elbow_R_0698'},
        'hand': {'L': 'Wrist_L_0768', 'R': 'Wrist_R_0702'},
        'thigh': {'L': 'Hip_L_0833', 'R': 'Hip_R_0815'},
        'calf': {'L': 'Knee_L_0834', 'R': 'Knee_R_0816'},
        'foot': {'L': 'Ankle_L_0835', 'R': 'Ankle_R_0797'},
        'wing': {
            'R': ['joint16_R_0730', 'joint17_R_0731', 'joint18_R_0732', 'joint19_R_0733'],
            'L': ['joint16_L_0790', 'joint17_L_0791', 'joint18_L_0792', 'joint19_L_0793'],
        },
    },
}


def build_rot(name, cfg):
    scene, arm, base_q, base_loc = fresh(cfg['model'], cfg.get('pack'),
                                         cfg.get('base'), cfg.get('base_frame', 1))
    action = new_action(arm, cfg['action'])
    for idx, p in enumerate(POSES):
        frame = p[0]
        rot_pose(arm, base_q, base_loc, frame, cfg, p[1:],
                 side_bias=5 if idx in (2, 3, 4) else 0)
    scene.frame_end = POSES[-1][0]
    validate(arm, action)
    export(arm, cfg['out'])


# ---------------- 圣天使：39 骨、armature 带非单位旋转，单独用 aim 轴 ----------------
SERAPH = {
    'model': MON + r'\seraph_ascendant.glb',
    'pack': MON + r'\seraph_anims_v3.glb', 'base': 'sr_idle', 'base_frame': 1,
    'out': MON + r'\seraph_launch.glb', 'action': 'sr_launch',
}
W_BASIS = {}
W_ROT = {}
AX_UP = Vector((0, 0, 1))
AX_FWD = Vector((1, 0, 0))
AX_LEFT = Vector((0, 1, 0))
ARM = None


def init_anatomy(arm):
    global AX_UP, AX_FWD, AX_LEFT, ARM
    ARM = arm
    m = arm.matrix_world.to_3x3().inverted()
    AX_UP = (m @ Vector((0, 0, 1))).normalized()
    AX_FWD = (m @ Vector((1, 0, 0))).normalized()
    AX_LEFT = (m @ Vector((0, 1, 0))).normalized()
    print('SERAPH ANATOMY U', tuple(round(v, 3) for v in AX_UP),
          'F', tuple(round(v, 3) for v in AX_FWD), 'L', tuple(round(v, 3) for v in AX_LEFT))


def world_rot(pb):
    cached = W_ROT.get(pb.name)
    if cached is not None:
        return cached
    rest_b = pb.bone.matrix_local.to_3x3()
    if pb.parent is None:
        w = rest_b.copy()
    else:
        rest_p = pb.parent.bone.matrix_local.to_3x3()
        w = world_rot(pb.parent) @ rest_p.inverted() @ rest_b
    basis = W_BASIS.get(pb.name)
    if basis is not None:
        w = w @ basis.to_matrix()
    W_ROT[pb.name] = w
    return w


def set_basis(arm, name, frame, q):
    pb = arm.pose.bones[name]
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = q
    pb.keyframe_insert('rotation_quaternion', frame=frame)
    W_BASIS[name] = q.copy()
    W_ROT.pop(name, None)


def aim_chain(arm, name, child, frame, target):
    pb = arm.pose.bones[name]
    rest_b = pb.bone.matrix_local.to_3x3()
    off = arm.data.bones[child].head_local - pb.bone.head_local
    if off.length < 1e-6:
        off = arm.data.bones[child].tail_local - pb.bone.head_local
    off_local = (rest_b.inverted() @ off).normalized()
    if pb.parent is None:
        k = rest_b.copy()
    else:
        rest_p = pb.parent.bone.matrix_local.to_3x3()
        k = world_rot(pb.parent) @ rest_p.inverted() @ rest_b
    tgt = (k.inverted() @ Vector(target)).normalized()
    q = off_local.rotation_difference(tgt)
    set_basis(arm, name, frame, q)
    W_ROT[name] = k @ q.to_matrix()


def limb_dir(side, fwd, out=5):
    f = math.radians(fwd)
    o = math.radians(out)
    d = -AX_UP * (math.cos(f) * math.cos(o))
    d += AX_FWD * (math.sin(f) * math.cos(o))
    d += AX_LEFT * (side * math.sin(o))
    return d.normalized()


def bend_dir(d, toward, deg):
    axis = d.cross(toward)
    if axis.length < 1e-6:
        return d.copy()
    return (Quaternion(axis.normalized(), math.radians(deg)) @ d).normalized()


def counter_twist(arm, frame, follow=0.35):
    for name in ['L_ThighTwist01', 'L_ThighTwist02', 'L_CalfTwist01', 'L_CalfTwist02',
                 'R_ThighTwist01', 'R_ThighTwist02', 'R_CalfTwist01', 'R_CalfTwist02',
                 'L_UpperarmTwist01', 'L_UpperarmTwist02', 'L_ForearmTwist01', 'L_ForearmTwist02',
                 'R_UpperarmTwist01', 'R_UpperarmTwist02', 'R_ForearmTwist01', 'R_ForearmTwist02']:
        pb = arm.pose.bones.get(name)
        if not pb:
            continue
        inherit = world_rot(pb).to_quaternion()
        rest = pb.bone.matrix_local.to_3x3().to_quaternion()
        desired = rest.slerp(inherit, follow)
        set_basis(arm, name, frame, inherit.inverted() @ desired)


def build_seraph():
    scene, arm, base_q, base_loc = fresh(SERAPH['model'], SERAPH['pack'],
                                         SERAPH['base'], SERAPH['base_frame'])
    init_anatomy(arm)
    action = new_action(arm, SERAPH['action'])
    spine = ['Waist', 'Spine01', 'Spine02', 'NeckTwist01', 'NeckTwist02']
    for frame, back, belly, head, armdeg, elbow, legdeg, knee in POSES:
        W_BASIS.clear()
        W_ROT.clear()
        for i, name in enumerate(spine):
            w = 0.16 + 0.11 * i
            q = base_q[name].copy() @ q_world(arm.pose.bones[name], AX_LEFT, -back * w)
            if name in ('Spine01', 'Spine02'):
                q = q @ q_world(arm.pose.bones[name], AX_LEFT, belly * 0.35)
            set_basis(arm, name, frame, q)
        q = base_q['Head'].copy() @ q_world(arm.pose.bones['Head'], AX_LEFT, head)
        set_basis(arm, 'Head', frame, q)

        for side in (1, -1):
            pre = 'L_' if side > 0 else 'R_'
            bias = 6 if side > 0 else -6
            d = limb_dir(side, armdeg + bias, 7)
            aim_chain(arm, pre + 'Upperarm', pre + 'Forearm', frame, d)
            d_f = bend_dir(d, AX_FWD, elbow)
            aim_chain(arm, pre + 'Forearm', pre + 'Hand', frame, d_f)
            set_basis(arm, pre + 'Hand', frame, Quaternion((1, 0, 0, 0)))
            d_l = limb_dir(side, legdeg, 4)
            aim_chain(arm, pre + 'Thigh', pre + 'Calf', frame, d_l)
            d_c = bend_dir(d_l, -AX_FWD, knee)
            aim_chain(arm, pre + 'Calf', pre + 'Foot', frame, d_c)
            foot_dir = (AX_FWD * 0.96 - AX_UP * 0.1).normalized()
            aim_chain(arm, pre + 'Foot', pre + 'ToeBase', frame, foot_dir)
        counter_twist(arm, frame)
        # 未显式驱动的骨写回基准，防止两个 clip 串姿势
        for pb in arm.pose.bones:
            if pb.name in W_BASIS:
                continue
            set_basis(arm, pb.name, frame, base_q[pb.name].copy())
    scene.frame_end = POSES[-1][0]
    validate(arm, action)
    export(arm, SERAPH['out'])


for key_name, cfg in RIGS.items():
    build_rot(key_name, cfg)
build_seraph()
print('ALL LAUNCH CLIPS EXPORTED')
