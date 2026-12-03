"""终焉圣天使（seraph_ascendant）骨骼动画包生成器 v3（Blender 无头模式）。

v3 修复的核心问题（上一版 v2 在游戏里“手不摆、脚像踮脚尖、跑起来鬼畜”）：

1. 这套 GLB 的骨架带着一层非单位旋转（armature matrix_world 不是单位阵），
   v2 直接拿“Waist 骨骼尾巴方向”当世界向上、拿“脚骨方向”当世界向前，
   结果 U/F/S 三个解剖轴全是斜的——手臂和腿其实是在一个歪掉的平面里摆。
   v3 一律从 armature.matrix_world 反算真正的 世界上/前/左 三个轴。

2. v2 把脚骨瞄向小腿方向（只偏 4°~6°），等于全程踮着脚尖。v3 用
   「脚踝 → 脚趾」这根真实关节链把脚掌瞄向水平前方，支撑相贴地、
   摆动相抬趾、蹬地相压趾，脚才像脚。

3. v2 的走/跑 clip 第一帧直接是最大跨步，从 idle 交叉淡化过来时会瞬间劈叉，
   玩家绕圈时 move/idle 反复切换就变成“反复横跳”。v3 的循环动作
   首尾都落在「双腿并拢的经过相」，并且补了骨盆随步频的上下起伏。

4. 新增 sr_jump：双脚屈膝起跳 → 空中收腿 → 双脚落地缓冲，
   不再拿“砸地”动作冒充跳跃。

用法：
    "D:\\blender\\blender.exe" --background --factory-startup --python scripts/build-seraph-anims.py
"""
import bpy
import math
import os
from mathutils import Quaternion, Vector

FPS = 30
ROOT = r'd:\3Dgame - 副本'
MON = ROOT + r'\public\monsters'
SRC = MON + r'\seraph_ascendant.glb'
OUT = MON + r'\seraph_anims_v3.glb'

SPINE = ['Waist', 'Spine01', 'Spine02', 'NeckTwist01', 'NeckTwist02']
HEAD = ['Head']
ARMS = ['L_Clavicle', 'L_Upperarm', 'L_Forearm', 'L_Hand',
        'R_Clavicle', 'R_Upperarm', 'R_Forearm', 'R_Hand']
LEGS = ['L_Thigh', 'L_Calf', 'L_Foot', 'R_Thigh', 'R_Calf', 'R_Foot']
ALL_BONES = SPINE + HEAD + ARMS + LEGS

# 真正的解剖轴（armature 空间）。init_anatomy 会按 armature.matrix_world 反算。
AX_UP = Vector((0, 0, 1))
AX_FWD = Vector((1, 0, 0))
AX_LEFT = Vector((0, 1, 0))


def q_world(pb, axis, deg):
    m = pb.bone.matrix_local.to_3x3()
    v = m.inverted() @ Vector(axis)
    return Quaternion(v.normalized(), math.radians(deg))


def key(name, frame, rots):
    pb = ARM.pose.bones[name]
    q = Quaternion((1, 0, 0, 0))
    for axis, deg in rots:
        q = q @ q_world(pb, axis, deg)
    set_basis(name, frame, q)


def spine(frame, pitch=0.0, yaw=0.0, roll=0.0):
    """pitch>0 前倾，yaw>0 向左转，roll>0 向左倒。"""
    w = (0.22, 0.24, 0.26, 0.16, 0.12)
    for n, k in zip(SPINE, w):
        key(n, frame, [(AX_LEFT, pitch * k), (AX_UP, yaw * k), (AX_FWD, roll * k)])


def head(frame, pitch=0.0, yaw=0.0, roll=0.0):
    key('Head', frame, [(AX_LEFT, pitch), (AX_UP, yaw), (AX_FWD, roll)])


WBASIS = {}
WROT = {}


def init_anatomy(arm):
    """把 Blender 世界轴换到 armature 空间。

    该模型 armature.matrix_world 带旋转，骨骼坐标不是世界坐标；
    v2 直接读骨骼尾巴当解剖轴，手臂/腿的摆动平面因此整个歪掉。
    """
    global AX_UP, AX_FWD, AX_LEFT
    m = arm.matrix_world.to_3x3().inverted()
    AX_UP = (m @ Vector((0, 0, 1))).normalized()
    AX_FWD = (m @ Vector((1, 0, 0))).normalized()
    AX_LEFT = (m @ Vector((0, 1, 0))).normalized()
    print('ANATOMY U', tuple(round(v, 3) for v in AX_UP),
          'F', tuple(round(v, 3) for v in AX_FWD),
          'L', tuple(round(v, 3) for v in AX_LEFT))


def set_basis(name, frame, q):
    pb = ARM.pose.bones[name]
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = q
    pb.keyframe_insert('rotation_quaternion', frame=frame)
    WBASIS[name] = q.copy()
    WROT.pop(name, None)


def world_rot(pb):
    """父级在 armature 空间的当前朝向（含本帧已写入的 basis）。"""
    cached = WROT.get(pb.name)
    if cached is not None:
        return cached
    rest_b = pb.bone.matrix_local.to_3x3()
    if pb.parent is None:
        w = rest_b.copy()
    else:
        rest_p = pb.parent.bone.matrix_local.to_3x3()
        w = world_rot(pb.parent) @ rest_p.inverted() @ rest_b
    basis = WBASIS.get(pb.name)
    if basis is not None:
        w = w @ basis.to_matrix()
    WROT[pb.name] = w
    return w


def aim_chain(name, child, frame, target):
    """让「本骨 head → 子关节 head」这根真实骨链指向 target。

    v2 只假设骨骼局部 +Y 就是肢体方向；这套骨架的超肩/前臂还有 twist 辅助骨，
    直接瞄 +Y 会让手臂绕错轴。这里用子关节的真实偏移解四元数。
    """
    pb = ARM.pose.bones[name]
    rest_b = pb.bone.matrix_local.to_3x3()
    child_b = ARM.data.bones[child]
    off = child_b.head_local - pb.bone.head_local
    if off.length < 1e-6:
        off = child_b.tail_local - pb.bone.head_local
    off_local = (rest_b.inverted() @ off).normalized()
    if pb.parent is None:
        k = rest_b.copy()
    else:
        rest_p = pb.parent.bone.matrix_local.to_3x3()
        k = world_rot(pb.parent) @ rest_p.inverted() @ rest_b
    tgt = (k.inverted() @ Vector(target)).normalized()
    q = off_local.rotation_difference(tgt)
    set_basis(name, frame, q)
    WROT[name] = k @ q.to_matrix()


def limb_dir(side, fwd, out):
    """自然下垂出发：fwd 向前摆、out 向体侧抬（度）。side=+1 左 / -1 右。"""
    f = math.radians(fwd)
    o = math.radians(out)
    d = -AX_UP * (math.cos(f) * math.cos(o))
    d += AX_FWD * (math.sin(f) * math.cos(o))
    d += AX_LEFT * (side * math.sin(o))
    return d.normalized()


def bend(dirv, toward, deg):
    axis = dirv.cross(toward)
    if axis.length < 1e-6:
        return dirv.copy()
    return (Quaternion(axis.normalized(), math.radians(deg)) @ dirv).normalized()


def pose_arm(frame, side, fwd=0.0, out=4.0, elbow=12.0, twist=0.0, clav=0.0):
    pre = 'L_' if side > 0 else 'R_'
    key(pre + 'Clavicle', frame, [(AX_FWD, side * clav)])
    d = limb_dir(side, fwd, out)
    aim_chain(pre + 'Upperarm', pre + 'Forearm', frame, d)
    d_f = bend(d, AX_FWD, elbow)
    aim_chain(pre + 'Forearm', pre + 'Hand', frame, d_f)
    # 手腕：保持与前臂自然延伸，只加一点内旋，避免手掌朝上翻。
    key(pre + 'Hand', frame, [(AX_FWD, side * twist)])


def pose_leg(frame, side, fwd=0.0, out=3.0, knee=5.0, toe=0.0, grip=0.0):
    """腿：大腿前后摆，小腿只往后折，脚踝把脚掌瞄向水平前方。

    toe>0 = 脚尖压向地面（蹬地），toe<0 = 脚尖抬起（摆动相离地）。
    """
    pre = 'L_' if side > 0 else 'R_'
    d = limb_dir(side, fwd, out)
    aim_chain(pre + 'Thigh', pre + 'Calf', frame, d)
    d_c = bend(d, -AX_FWD, knee)
    aim_chain(pre + 'Calf', pre + 'Foot', frame, d_c)
    t = math.radians(toe)
    foot_dir = (AX_FWD * math.cos(t) - AX_UP * math.sin(t)).normalized()
    aim_chain(pre + 'Foot', pre + 'ToeBase', frame, foot_dir)
    key(pre + 'ToeBase', frame, [(AX_LEFT, grip)])


def pelvis(frame, drop=0.0):
    """骨盆整体上下起伏。drop<0 = 下沉（下蹲/落地缓冲）。"""
    pb = ARM.pose.bones['Pelvis']
    pb.rotation_mode = 'QUATERNION'
    rest_b = pb.bone.matrix_local.to_3x3()
    pb.location = rest_b.inverted() @ (AX_UP * drop)
    pb.keyframe_insert('location', frame=frame)


# 裙摆/长袍被绑在腿部的 Twist 辅助骨上（权重分析：小腿 twist 骨吃掉了裙摆
# 两万多顶点）。如果让它们完整继承大腿/小腿的摆动，长裙会像布帘一样被撕开。
# 这里把 twist 骨部分“抵消”回绑定朝向：留 follow 的跟随量给一点布料飘动，
# 其余抵消掉，保证裙子不被迈步扯烂，同时脚（Foot/ToeBase 权重）照常迈出去。
TWIST_BONES = ['L_ThighTwist01', 'L_ThighTwist02', 'L_CalfTwist01', 'L_CalfTwist02',
               'R_ThighTwist01', 'R_ThighTwist02', 'R_CalfTwist01', 'R_CalfTwist02']


def counter_twist(frame, follow=1.0):
    for name in TWIST_BONES:
        pb = ARM.pose.bones.get(name)
        if pb is None:
            continue
        k = world_rot(pb)
        w_rest = pb.bone.matrix_local.to_3x3().to_quaternion()
        w_inherit = k.to_quaternion()
        w_des = w_rest.slerp(w_inherit, follow)
        set_basis(name, frame, w_inherit.inverted() @ w_des)


def frame_pose(frame, sp=None, hd=None, al=None, ar=None, ll=None, lr=None, hip=0.0):
    WBASIS.clear()
    WROT.clear()
    spine(frame, **(sp or {}))
    head(frame, **(hd or {}))
    pose_arm(frame, +1, **(al or {}))
    pose_arm(frame, -1, **(ar or {}))
    pose_leg(frame, +1, **(ll or {}))
    pose_leg(frame, -1, **(lr or {}))
    counter_twist(frame)
    pelvis(frame, hip)


def fresh(src):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 1
    bpy.ops.import_scene.gltf(filepath=src)
    arm = max((o for o in bpy.data.objects if o.type == 'ARMATURE'),
              key=lambda o: len(o.data.bones))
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


def action_fcurves(act):
    if hasattr(act, 'fcurves'):
        return list(act.fcurves)
    out = []
    for layer in getattr(act, 'layers', []):
        for strip in layer.strips:
            for bag in getattr(strip, 'channelbags', []):
                out.extend(bag.fcurves)
    return out


def validate(arm):
    bad = []
    for act in bpy.data.actions:
        names = set()
        for fc in action_fcurves(act):
            path = fc.data_path
            if not path.startswith('pose.bones["'):
                bad.append((act.name, path)); continue
            n = path.split('"')[1]
            if n not in arm.pose.bones:
                bad.append((act.name, path)); continue
            names.add(n)
        print('ACTION', act.name, 'frames', tuple(round(v, 1) for v in act.frame_range),
              'bones', len(names), 'fcurves', len(action_fcurves(act)))
        missing = [n for n in ALL_BONES if n not in names]
        if missing:
            bad.append((act.name, 'MISSING', missing))
    if bad:
        raise RuntimeError('BONE BIND CHECK FAILED: %s' % (bad[:10],))
    print('BIND CHECK OK')


# ======================================================================
# 动作设计
# ======================================================================

def build_idle(arm, scene):
    """静止观望：双脚站定、双臂自然下垂、轻微呼吸。"""
    new_action(arm, 'sr_idle')
    for f, ph in ((1, 0), (23, 1), (45, 0), (68, -1), (90, 0)):
        frame_pose(
            f,
            sp={'pitch': 1.4 * ph, 'yaw': 0.8 * ph, 'roll': 0.4 * ph},
            hd={'pitch': -1.0 * ph, 'yaw': -1.6 * ph},
            al={'fwd': 1.2 * ph, 'out': 3.5, 'elbow': 11 + 2 * ph, 'twist': 2},
            ar={'fwd': -1.2 * ph, 'out': 3.5, 'elbow': 11 - 2 * ph, 'twist': 2},
            ll={'out': 3, 'knee': 4, 'toe': 0},
            lr={'out': 3, 'knee': 4, 'toe': 0},
            hip=0.001 * ph,
        )
    scene.frame_end = 90


def build_walk(arm, scene):
    """双脚走路：经过相起步（便于与 idle 融合），对侧手脚反向摆。

    每个关键帧明确指定「哪条腿在摆、哪条腿支撑」——上一版在 ph=0 的经过相
    把左右腿都判成摆动腿，双膝同时弯 40°，于是骨盆被拽得后退、长裙整片撕开。
    """
    new_action(arm, 'sr_move')
    # (帧, 大腿前后 ph, 摆动腿, 骨盆高度)
    keys = ((1, 0, 'L', 0.0), (10, 1, None, -0.022),
            (20, 0, 'R', 0.0), (30, -1, None, -0.022),
            (40, 0, 'L', 0.0))
    for f, ph, swing, hip in keys:
        contact = swing is None
        if contact:
            lk = 6 if ph > 0 else 14
            rk = 14 if ph > 0 else 6
            lfwd = 16 * ph
            rfwd = -16 * ph
            ltoe = 18 if ph < 0 else 0
            rtoe = 18 if ph > 0 else 0
            lgrip = -6 if ph > 0 else 0
            rgrip = -6 if ph < 0 else 0
        else:
            l_swing = swing == 'L'
            lk = 28 if l_swing else 6
            rk = 28 if not l_swing else 6
            lfwd = 7 if l_swing else -3
            rfwd = -3 if l_swing else 7
            ltoe = -10 if l_swing else 0
            rtoe = -10 if not l_swing else 0
            lgrip = 0
            rgrip = 0
        # 摆臂：与同侧腿反向。经过相左右各偏 6°，接触相 24°。
        arm_sw = 0 if not contact else 24
        la = -arm_sw * ph if contact else (-6 if swing == 'L' else 6)
        ra = arm_sw * ph if contact else (6 if swing == 'L' else -6)
        frame_pose(
            f,
            sp={'pitch': 4, 'yaw': 2.0 * ph, 'roll': 0.8 * ph},
            hd={'pitch': -2.5, 'yaw': -1.6 * ph},
            al={'fwd': la, 'out': 4, 'elbow': 14 + 6 * max(0, la / 24), 'twist': 2},
            ar={'fwd': ra, 'out': 4, 'elbow': 14 + 6 * max(0, ra / 24), 'twist': 2},
            ll={'fwd': lfwd, 'out': 3, 'knee': lk, 'toe': ltoe, 'grip': lgrip},
            lr={'fwd': rfwd, 'out': 3, 'knee': rk, 'toe': rtoe, 'grip': rgrip},
            hip=hip,
        )
    scene.frame_end = 40


def build_run(arm, scene):
    """双脚奔跑：经过相起步，大摆臂、大屈膝、身体前倾、双脚离地的腾空相。"""
    new_action(arm, 'sr_run')
    keys = ((1, 0, 'L', 0.02), (10, 1, None, -0.035),
            (20, 0, 'R', 0.02), (30, -1, None, -0.035),
            (40, 0, 'L', 0.02))
    for f, ph, swing, hip in keys:
        contact = swing is None
        if contact:
            lk = 10 if ph > 0 else 24
            rk = 24 if ph > 0 else 10
            lfwd = 24 * ph
            rfwd = -24 * ph
            ltoe = 24 if ph < 0 else 0
            rtoe = 24 if ph > 0 else 0
            lgrip = -8 if ph > 0 else 0
            rgrip = -8 if ph < 0 else 0
        else:
            l_swing = swing == 'L'
            lk = 44 if l_swing else 10
            rk = 44 if not l_swing else 10
            lfwd = 10 if l_swing else -5
            rfwd = -5 if l_swing else 10
            ltoe = -16 if l_swing else 0
            rtoe = -16 if not l_swing else 0
            lgrip = 0
            rgrip = 0
        arm_sw = 0 if not contact else 46
        la = -arm_sw * ph if contact else (-16 if swing == 'L' else 16)
        ra = arm_sw * ph if contact else (16 if swing == 'L' else -16)
        frame_pose(
            f,
            sp={'pitch': 11, 'yaw': 2.6 * ph, 'roll': 1.0 * ph},
            hd={'pitch': -7, 'yaw': -2.0 * ph},
            al={'fwd': la, 'out': 6, 'elbow': 46 + 10 * max(0, la / 42), 'twist': 3},
            ar={'fwd': ra, 'out': 6, 'elbow': 46 + 10 * max(0, ra / 42), 'twist': 3},
            ll={'fwd': lfwd, 'out': 4, 'knee': lk, 'toe': ltoe, 'grip': lgrip},
            lr={'fwd': rfwd, 'out': 4, 'knee': rk, 'toe': rtoe, 'grip': rgrip},
            hip=hip,
        )
    scene.frame_end = 40


def build_jump(arm, scene):
    """双脚起跳：屈膝蓄力 → 双脚蹬地 → 空中收腿 → 双脚落地缓冲 → 站起。"""
    new_action(arm, 'sr_jump')
    frame_pose(1, sp={'pitch': 2}, hd={'pitch': -2},
               al={'fwd': 0, 'out': 3.5, 'elbow': 12}, ar={'fwd': 0, 'out': 3.5, 'elbow': 12},
               ll={'out': 3, 'knee': 4}, lr={'out': 3, 'knee': 4}, hip=0)
    # 蓄力下蹲：膝盖弯、髋后坐、手臂后摆
    frame_pose(7, sp={'pitch': 18}, hd={'pitch': -6},
               al={'fwd': -34, 'out': 8, 'elbow': 26}, ar={'fwd': -34, 'out': 8, 'elbow': 26},
               ll={'fwd': 20, 'out': 4, 'knee': 62, 'toe': -6},
               lr={'fwd': 20, 'out': 4, 'knee': 62, 'toe': -6}, hip=-0.085)
    # 蹬地起跳：腿伸直、脚尖下压、手臂向前上方抡
    frame_pose(11, sp={'pitch': -4}, hd={'pitch': -8},
               al={'fwd': 58, 'out': 12, 'elbow': 12}, ar={'fwd': 58, 'out': 12, 'elbow': 12},
               ll={'fwd': -8, 'out': 3, 'knee': 4, 'toe': 34},
               lr={'fwd': -8, 'out': 3, 'knee': 4, 'toe': 34}, hip=0.028)
    # 空中收腿：双膝收起、脚尖绷直、手臂张开保持平衡
    frame_pose(18, sp={'pitch': -8}, hd={'pitch': -6},
               al={'fwd': 22, 'out': 34, 'elbow': 18}, ar={'fwd': 22, 'out': 34, 'elbow': 18},
               ll={'fwd': 26, 'out': 5, 'knee': 76, 'toe': 22},
               lr={'fwd': 26, 'out': 5, 'knee': 76, 'toe': 22}, hip=0.03)
    frame_pose(24, sp={'pitch': -2}, hd={'pitch': -4},
               al={'fwd': 14, 'out': 24, 'elbow': 14}, ar={'fwd': 14, 'out': 24, 'elbow': 14},
               ll={'fwd': 4, 'out': 4, 'knee': 30, 'toe': 10},
               lr={'fwd': 4, 'out': 4, 'knee': 30, 'toe': 10}, hip=0.01)
    # 落地缓冲：双脚同时落地、深屈膝、手臂前伸压住重心
    frame_pose(29, sp={'pitch': 22}, hd={'pitch': -4},
               al={'fwd': 30, 'out': 10, 'elbow': 22}, ar={'fwd': 30, 'out': 10, 'elbow': 22},
               ll={'fwd': 12, 'out': 4, 'knee': 66, 'toe': 4},
               lr={'fwd': 12, 'out': 4, 'knee': 66, 'toe': 4}, hip=-0.075)
    frame_pose(36, sp={'pitch': 8}, hd={'pitch': -2},
               al={'fwd': 8, 'out': 5, 'elbow': 16}, ar={'fwd': 8, 'out': 5, 'elbow': 16},
               ll={'out': 3, 'knee': 16}, lr={'out': 3, 'knee': 16}, hip=-0.02)
    frame_pose(46, sp={'pitch': 1}, hd={'pitch': -1},
               al={'fwd': 0, 'out': 3.5, 'elbow': 12}, ar={'fwd': 0, 'out': 3.5, 'elbow': 12},
               ll={'out': 3, 'knee': 4}, lr={'out': 3, 'knee': 4}, hip=0)
    scene.frame_end = 46


def build_fly(arm, scene):
    new_action(arm, 'sr_fly')
    for f, ph in ((1, 0), (15, 1), (30, 0), (45, -1), (60, 0)):
        frame_pose(
            f,
            sp={'pitch': -4 + 1.2 * ph, 'roll': 1.8 * ph},
            hd={'pitch': -8, 'yaw': 1.5 * ph},
            al={'fwd': 8 + 2 * ph, 'out': 34, 'elbow': 16, 'twist': 4},
            ar={'fwd': 8 - 2 * ph, 'out': 34, 'elbow': 16, 'twist': 4},
            ll={'fwd': 12, 'out': 7, 'knee': 32, 'toe': 14},
            lr={'fwd': 12, 'out': 7, 'knee': 32, 'toe': 14},
            hip=0.01 * ph,
        )
    scene.frame_end = 60


def build_aim(arm, scene):
    new_action(arm, 'sr_aim')
    frame_pose(1)
    for f in (14, 44):
        frame_pose(
            f, sp={'pitch': 5, 'yaw': -12},
            hd={'pitch': 2, 'yaw': -6},
            al={'fwd': -6, 'out': 4, 'elbow': 18},
            ar={'fwd': 66, 'out': 5, 'elbow': 4, 'twist': -4, 'clav': 4},
            ll={'out': 3, 'knee': 5}, lr={'out': 3, 'knee': 5},
        )
    frame_pose(56)


def build_slash(arm, scene):
    """近战横扫：右臂后收蓄力 → 腰部发力从外向内扫 → 收势。

    右脚在前、左脚蹬地，身体真的转过去，而不是原地甩手。
    """
    new_action(arm, 'sr_slash')
    frame_pose(1)
    frame_pose(8, sp={'pitch': -3, 'yaw': 20, 'roll': -3}, hd={'yaw': 14},
               al={'fwd': 6, 'out': 5, 'elbow': 20},
               ar={'fwd': -20, 'out': 30, 'elbow': 48, 'twist': -8, 'clav': 5},
               ll={'fwd': -4, 'out': 4, 'knee': 10}, lr={'fwd': 10, 'out': 4, 'knee': 14},
               hip=-0.012)
    frame_pose(15, sp={'pitch': 10, 'yaw': -24, 'roll': 2}, hd={'yaw': -16, 'pitch': 4},
               al={'fwd': -18, 'out': 8, 'elbow': 26},
               ar={'fwd': 58, 'out': -8, 'elbow': 6, 'twist': 6, 'clav': 2},
               ll={'fwd': 16, 'out': 4, 'knee': 16}, lr={'fwd': -12, 'out': 4, 'knee': 22, 'toe': 12},
               hip=-0.02)
    frame_pose(23, sp={'pitch': 4, 'yaw': -8}, hd={'yaw': -6},
               al={'fwd': -4, 'out': 5, 'elbow': 16},
               ar={'fwd': 18, 'out': 4, 'elbow': 10},
               ll={'fwd': 6, 'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 10})
    frame_pose(34)


def build_slam(arm, scene):
    """双拳砸海：双臂前举蓄力 → 砸下，双脚同时屈膝沉身。"""
    new_action(arm, 'sr_slam')
    frame_pose(1)
    frame_pose(12, sp={'pitch': -10}, hd={'pitch': -12},
               al={'fwd': 82, 'out': 12, 'elbow': 16}, ar={'fwd': 82, 'out': 12, 'elbow': 16},
               ll={'out': 4, 'knee': 8}, lr={'out': 4, 'knee': 8}, hip=0.005)
    frame_pose(19, sp={'pitch': -14}, hd={'pitch': -16},
               al={'fwd': 90, 'out': 10, 'elbow': 6}, ar={'fwd': 90, 'out': 10, 'elbow': 6},
               ll={'out': 4, 'knee': 6}, lr={'out': 4, 'knee': 6}, hip=0.012)
    frame_pose(27, sp={'pitch': 34}, hd={'pitch': 10},
               al={'fwd': 20, 'out': 10, 'elbow': 4}, ar={'fwd': 20, 'out': 10, 'elbow': 4},
               ll={'fwd': 14, 'out': 5, 'knee': 42, 'toe': 4},
               lr={'fwd': 14, 'out': 5, 'knee': 42, 'toe': 4}, hip=-0.055)
    frame_pose(36, sp={'pitch': 14}, hd={'pitch': 4},
               al={'fwd': 12, 'out': 6, 'elbow': 14}, ar={'fwd': 12, 'out': 6, 'elbow': 14},
               ll={'out': 4, 'knee': 22}, lr={'out': 4, 'knee': 22}, hip=-0.02)
    frame_pose(50)


def build_cast(arm, scene):
    """施法：双手在胸前收拢蓄光 → 向前推出。"""
    new_action(arm, 'sr_cast')
    frame_pose(1)
    frame_pose(12, sp={'pitch': 3, 'yaw': -4}, hd={'yaw': -3},
               al={'fwd': 42, 'out': 8, 'elbow': 30}, ar={'fwd': 42, 'out': 8, 'elbow': 30},
               ll={'out': 3, 'knee': 7}, lr={'out': 3, 'knee': 7})
    for f in (22, 34):
        frame_pose(f, sp={'pitch': 7, 'yaw': -6}, hd={'pitch': 2, 'yaw': -4},
                   al={'fwd': 74, 'out': 5, 'elbow': 6, 'twist': -4},
                   ar={'fwd': 74, 'out': 5, 'elbow': 6, 'twist': -4},
                   ll={'out': 3, 'knee': 10}, lr={'out': 3, 'knee': 10}, hip=-0.01)
    frame_pose(44, sp={'pitch': 2},
               al={'fwd': 28, 'out': 6, 'elbow': 16}, ar={'fwd': 28, 'out': 6, 'elbow': 16},
               ll={'out': 3, 'knee': 6}, lr={'out': 3, 'knee': 6})
    frame_pose(54)


def build_dive(arm, scene):
    """俯冲：身体前压、双臂向后掠、双腿后拖。"""
    new_action(arm, 'sr_dive')
    frame_pose(1, sp={'pitch': 10})
    for f in (10, 26):
        frame_pose(f, sp={'pitch': 44, 'roll': 2}, hd={'pitch': -14},
                   al={'fwd': -34, 'out': 10, 'elbow': 14}, ar={'fwd': -34, 'out': 10, 'elbow': 14},
                   ll={'fwd': -14, 'out': 4, 'knee': 14, 'toe': 24},
                   lr={'fwd': -14, 'out': 4, 'knee': 14, 'toe': 24})
    frame_pose(34, sp={'pitch': 28}, hd={'pitch': -8},
               al={'fwd': -18, 'out': 7, 'elbow': 12}, ar={'fwd': -18, 'out': 7, 'elbow': 12},
               ll={'out': 4, 'knee': 12}, lr={'out': 4, 'knee': 12})


def build_grab(arm, scene):
    """抓取升空：右手伸向目标，左臂自然垂，重心压在右脚。"""
    new_action(arm, 'sr_grab')
    frame_pose(1)
    frame_pose(8, sp={'pitch': 6, 'yaw': -10}, hd={'yaw': -6},
               al={'fwd': -8, 'out': 4, 'elbow': 16},
               ar={'fwd': 58, 'out': 4, 'elbow': 4, 'clav': 4},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8})
    frame_pose(16, sp={'pitch': -4, 'yaw': -5}, hd={'pitch': -6, 'yaw': -4},
               al={'fwd': 8, 'out': 6, 'elbow': 18},
               ar={'fwd': 82, 'out': 8, 'elbow': 4, 'clav': 7},
               ll={'fwd': 6, 'out': 4, 'knee': 14}, lr={'fwd': -4, 'out': 4, 'knee': 18}, hip=-0.01)
    for f in (24, 32):
        frame_pose(f, sp={'pitch': -10}, hd={'pitch': -14},
                   al={'fwd': 10, 'out': 6, 'elbow': 20},
                   ar={'fwd': 88, 'out': 10, 'elbow': 4, 'clav': 9},
                   ll={'fwd': 8, 'out': 4, 'knee': 20}, lr={'fwd': 8, 'out': 4, 'knee': 20})
    frame_pose(40, sp={'pitch': -5}, hd={'pitch': -8},
               al={'fwd': 4, 'out': 5, 'elbow': 14}, ar={'fwd': 70, 'out': 8, 'elbow': 10},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8})


def build_seal(arm, scene):
    """双手结印：双手在胸前合拢，不是平举。"""
    new_action(arm, 'sr_seal')
    frame_pose(1)
    for f in (12, 22, 44):
        frame_pose(f, sp={'pitch': 10}, hd={'pitch': 8},
                   al={'fwd': 48, 'out': -10, 'elbow': 66, 'twist': -6},
                   ar={'fwd': 48, 'out': -10, 'elbow': 66, 'twist': 6},
                   ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8}, hip=-0.008)
    frame_pose(54, sp={'pitch': 4},
               al={'fwd': 20, 'out': 3, 'elbow': 24}, ar={'fwd': 20, 'out': 3, 'elbow': 24})
    frame_pose(62)


def build_split(arm, scene):
    new_action(arm, 'sr_split')
    frame_pose(1)
    frame_pose(12, sp={'pitch': 4}, hd={'pitch': 2},
               al={'fwd': 8, 'out': 28, 'elbow': 22}, ar={'fwd': 8, 'out': 28, 'elbow': 22})
    for f in (22, 30):
        frame_pose(f, sp={'pitch': -8}, hd={'pitch': -12},
                   al={'fwd': 2, 'out': 48, 'elbow': 10, 'twist': 6},
                   ar={'fwd': 2, 'out': 48, 'elbow': 10, 'twist': 6},
                   ll={'out': 4, 'knee': 8}, lr={'out': 4, 'knee': 8})
    frame_pose(40, sp={'pitch': -2}, hd={'pitch': -4},
               al={'fwd': 4, 'out': 20, 'elbow': 12}, ar={'fwd': 4, 'out': 20, 'elbow': 12})


def build_hurt(arm, scene):
    new_action(arm, 'sr_hurt')
    frame_pose(1)
    frame_pose(5, sp={'pitch': -10, 'yaw': 4}, hd={'pitch': -14, 'yaw': 5},
               al={'fwd': -14, 'out': 8, 'elbow': 34}, ar={'fwd': -16, 'out': 9, 'elbow': 36},
               ll={'out': 3, 'knee': 12}, lr={'out': 3, 'knee': 10}, hip=-0.012)
    frame_pose(10, sp={'pitch': -15}, hd={'pitch': -18},
               al={'fwd': -20, 'out': 10, 'elbow': 42}, ar={'fwd': -22, 'out': 10, 'elbow': 44},
               ll={'out': 3, 'knee': 16}, lr={'out': 3, 'knee': 12}, hip=-0.02)
    frame_pose(16, sp={'pitch': -4}, hd={'pitch': -4},
               al={'fwd': -4, 'out': 5, 'elbow': 18}, ar={'fwd': -4, 'out': 5, 'elbow': 18})
    frame_pose(20)


def build_stagger(arm, scene):
    new_action(arm, 'sr_stagger')
    frame_pose(1)
    for f in (10, 20, 30):
        frame_pose(f, sp={'pitch': 30, 'yaw': -5}, hd={'pitch': 16},
                   al={'fwd': 14, 'out': 6, 'elbow': 36}, ar={'fwd': 16, 'out': 6, 'elbow': 38},
                   ll={'fwd': 26, 'out': 5, 'knee': 72, 'toe': 6},
                   lr={'fwd': -10, 'out': 4, 'knee': 44, 'toe': 14}, hip=-0.09)
    frame_pose(38, sp={'pitch': 8}, hd={'pitch': 5},
               al={'fwd': 8, 'out': 5, 'elbow': 12}, ar={'fwd': 8, 'out': 5, 'elbow': 12},
               ll={'out': 3, 'knee': 16}, lr={'out': 3, 'knee': 16}, hip=-0.02)
    frame_pose(44)


def build_death(arm, scene):
    new_action(arm, 'sr_death')
    frame_pose(1)
    frame_pose(10, sp={'pitch': 22}, hd={'pitch': 12},
               al={'fwd': 4, 'out': 6, 'elbow': 14}, ar={'fwd': 4, 'out': 6, 'elbow': 14},
               ll={'fwd': 14, 'out': 4, 'knee': 40}, lr={'fwd': -8, 'out': 4, 'knee': 36}, hip=-0.04)
    frame_pose(22, sp={'pitch': 50}, hd={'pitch': 22},
               al={'fwd': 24, 'out': 10, 'elbow': 24}, ar={'fwd': 24, 'out': 10, 'elbow': 24},
               ll={'fwd': 28, 'out': 5, 'knee': 78}, lr={'fwd': -12, 'out': 4, 'knee': 56}, hip=-0.10)
    frame_pose(40, sp={'pitch': 74}, hd={'pitch': 14},
               al={'fwd': 58, 'out': 20, 'elbow': 10}, ar={'fwd': 58, 'out': 20, 'elbow': 10},
               ll={'fwd': 30, 'out': 6, 'knee': 88}, lr={'fwd': -8, 'out': 5, 'knee': 66}, hip=-0.16)
    for f in (52, 66):
        frame_pose(f, sp={'pitch': 84}, hd={'pitch': 10},
                   al={'fwd': 68, 'out': 24, 'elbow': 6}, ar={'fwd': 68, 'out': 24, 'elbow': 6},
                   ll={'fwd': 30, 'out': 6, 'knee': 90, 'toe': 10},
                   lr={'fwd': -6, 'out': 5, 'knee': 68, 'toe': 12}, hip=-0.18)


def build_enrage(arm, scene):
    new_action(arm, 'sr_enrage')
    frame_pose(1)
    frame_pose(9, sp={'pitch': -5}, hd={'pitch': -8},
               al={'fwd': -8, 'out': 24, 'elbow': 20}, ar={'fwd': -8, 'out': 24, 'elbow': 20},
               ll={'out': 3, 'knee': 7}, lr={'out': 3, 'knee': 7})
    for f in (18, 26):
        frame_pose(f, sp={'pitch': -12}, hd={'pitch': -20},
                   al={'fwd': -16, 'out': 42, 'elbow': 14, 'twist': 8},
                   ar={'fwd': -16, 'out': 42, 'elbow': 14, 'twist': 8},
                   ll={'out': 4, 'knee': 10}, lr={'out': 4, 'knee': 10})
    frame_pose(36, sp={'pitch': -3}, hd={'pitch': -5},
               al={'fwd': 0, 'out': 16, 'elbow': 12}, ar={'fwd': 0, 'out': 16, 'elbow': 12})
    frame_pose(50)


def build_blink(arm, scene):
    """瞬移前摇：收拢身体；瞬移落斩：右脚前跨、右手从外向内劈斩。"""
    new_action(arm, 'sr_blink_cast')
    frame_pose(1)
    frame_pose(10, sp={'pitch': 14, 'yaw': -8}, hd={'pitch': 6, 'yaw': -6},
               al={'fwd': 44, 'out': -10, 'elbow': 60}, ar={'fwd': 44, 'out': -10, 'elbow': 60},
               ll={'fwd': 6, 'out': 4, 'knee': 26}, lr={'fwd': 6, 'out': 4, 'knee': 26}, hip=-0.02)
    for f in (20, 30):
        frame_pose(f, sp={'pitch': 20, 'yaw': -12}, hd={'pitch': 10, 'yaw': -8},
                   al={'fwd': 48, 'out': -12, 'elbow': 66}, ar={'fwd': 48, 'out': -12, 'elbow': 66},
                   ll={'fwd': 8, 'out': 4, 'knee': 30}, lr={'fwd': 8, 'out': 4, 'knee': 30}, hip=-0.03)

    new_action(arm, 'sr_blink_slash')
    # 起始与 blink_cast 结束姿态一致，瞬移衔接不跳
    frame_pose(1, sp={'pitch': 20, 'yaw': -12}, hd={'pitch': 10, 'yaw': -8},
               al={'fwd': 48, 'out': -12, 'elbow': 66}, ar={'fwd': 48, 'out': -12, 'elbow': 66},
               ll={'fwd': 8, 'out': 4, 'knee': 30}, lr={'fwd': 8, 'out': 4, 'knee': 30}, hip=-0.03)
    # 右脚跨前、右臂从后上方抡下
    frame_pose(6, sp={'pitch': -2, 'yaw': 28, 'roll': -4}, hd={'yaw': 18},
               al={'fwd': -12, 'out': 8, 'elbow': 22},
               ar={'fwd': -26, 'out': 34, 'elbow': 50, 'twist': -10, 'clav': 6},
               ll={'fwd': -10, 'out': 4, 'knee': 14}, lr={'fwd': 22, 'out': 5, 'knee': 20}, hip=-0.01)
    frame_pose(11, sp={'pitch': 14, 'yaw': -30, 'roll': 3}, hd={'yaw': -20, 'pitch': 6},
               al={'fwd': -4, 'out': 6, 'elbow': 18},
               ar={'fwd': 62, 'out': -10, 'elbow': 4, 'twist': 8},
               ll={'fwd': -6, 'out': 4, 'knee': 10}, lr={'fwd': 26, 'out': 5, 'knee': 30, 'toe': 10},
               hip=-0.03)
    frame_pose(18, sp={'pitch': 10, 'yaw': -12}, hd={'yaw': 8},
               al={'fwd': -4, 'out': 5, 'elbow': 16}, ar={'fwd': 28, 'out': 2, 'elbow': 10},
               ll={'out': 3, 'knee': 8}, lr={'fwd': 12, 'out': 4, 'knee': 16}, hip=-0.015)
    frame_pose(28, sp={'pitch': 4, 'yaw': 4})
    frame_pose(36)


def build_handseal(arm, scene):
    """结印召唤：胸前快速变换 9 组手势，最后双掌前推。

    这套骨架没有手指骨，所谓「疯狂结印」只能靠手腕内旋（twist）、
    前臂折叠角（elbow）、肘部外张（out）和锁骨抬落（clav）叠加出节奏：
    每一式左右手的高低、交叠、开合都不同，读起来就是连续换印。
    总长 100 帧（约 3.3 秒），供「圣印·天锁」拉长后的读条期播放。
    """
    new_action(arm, 'sr_handseal')
    frame_pose(1)
    # 起手：双手提到胸前
    frame_pose(7, sp={'pitch': 7}, hd={'pitch': 5},
               al={'fwd': 46, 'out': -12, 'elbow': 68, 'twist': -8},
               ar={'fwd': 46, 'out': -12, 'elbow': 68, 'twist': 8},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8}, hip=-0.006)
    # 第 1 式：左上右下交叠
    frame_pose(13, sp={'pitch': 9, 'yaw': 6}, hd={'pitch': 7, 'yaw': 4},
               al={'fwd': 60, 'out': -6, 'elbow': 82, 'twist': 18, 'clav': 3},
               ar={'fwd': 34, 'out': -16, 'elbow': 52, 'twist': -18},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8}, hip=-0.008)
    # 第 2 式：左右互换
    frame_pose(19, sp={'pitch': 9, 'yaw': -6}, hd={'pitch': 7, 'yaw': -4},
               al={'fwd': 32, 'out': -18, 'elbow': 48, 'twist': -20},
               ar={'fwd': 62, 'out': -4, 'elbow': 86, 'twist': 22, 'clav': 4},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8}, hip=-0.008)
    # 第 3 式：双手拉开
    frame_pose(25, sp={'pitch': 5}, hd={'pitch': 4},
               al={'fwd': 54, 'out': 18, 'elbow': 38, 'twist': 10},
               ar={'fwd': 54, 'out': 18, 'elbow': 38, 'twist': -10},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8}, hip=-0.004)
    # 第 4 式：合掌
    frame_pose(31, sp={'pitch': 10}, hd={'pitch': 8},
               al={'fwd': 50, 'out': -18, 'elbow': 84, 'twist': 12},
               ar={'fwd': 50, 'out': -18, 'elbow': 84, 'twist': -12},
               ll={'out': 3, 'knee': 10}, lr={'out': 3, 'knee': 10}, hip=-0.012)
    # 第 5 式：上下叠掌（右在上）
    frame_pose(37, sp={'pitch': 8, 'yaw': 4}, hd={'pitch': 6, 'yaw': 3},
               al={'fwd': 44, 'out': -14, 'elbow': 58, 'twist': -14},
               ar={'fwd': 58, 'out': -8, 'elbow': 92, 'twist': 16, 'clav': 4},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8}, hip=-0.008)
    # 第 6 式：上下叠掌（左在上）
    frame_pose(43, sp={'pitch': 8, 'yaw': -4}, hd={'pitch': 6, 'yaw': -3},
               al={'fwd': 60, 'out': -6, 'elbow': 94, 'twist': 18, 'clav': 4},
               ar={'fwd': 42, 'out': -16, 'elbow': 56, 'twist': -14},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8}, hip=-0.008)
    # 第 7 式：结菱形印（双手外张、掌心相对）
    frame_pose(49, sp={'pitch': 6, 'yaw': 3}, hd={'pitch': 5},
               al={'fwd': 58, 'out': -2, 'elbow': 74, 'twist': -16},
               ar={'fwd': 58, 'out': -2, 'elbow': 74, 'twist': 16},
               ll={'out': 3, 'knee': 9}, lr={'out': 3, 'knee': 9}, hip=-0.006)
    # 第 8 式：疾速翻手（右高左低）
    frame_pose(55, sp={'pitch': 8, 'yaw': 8}, hd={'pitch': 6, 'yaw': 6},
               al={'fwd': 30, 'out': -20, 'elbow': 44, 'twist': 22},
               ar={'fwd': 66, 'out': 2, 'elbow': 88, 'twist': -24},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8}, hip=-0.008)
    # 第 9 式：疾速翻手（左高右低）
    frame_pose(61, sp={'pitch': 8, 'yaw': -8}, hd={'pitch': 6, 'yaw': -6},
               al={'fwd': 66, 'out': 2, 'elbow': 90, 'twist': 24},
               ar={'fwd': 28, 'out': -20, 'elbow': 42, 'twist': -22},
               ll={'out': 3, 'knee': 8}, lr={'out': 3, 'knee': 8}, hip=-0.008)
    # 收印：双手收拢到心口蓄光
    frame_pose(70, sp={'pitch': 12}, hd={'pitch': 10},
               al={'fwd': 52, 'out': -18, 'elbow': 96, 'twist': -6},
               ar={'fwd': 52, 'out': -18, 'elbow': 96, 'twist': 6},
               ll={'out': 3, 'knee': 12}, lr={'out': 3, 'knee': 12}, hip=-0.018)
    # 释放：双掌向前推出（法阵引爆的那一下）
    frame_pose(84, sp={'pitch': 6}, hd={'pitch': 2},
               al={'fwd': 84, 'out': 2, 'elbow': 4, 'twist': -6, 'clav': 3},
               ar={'fwd': 84, 'out': 2, 'elbow': 4, 'twist': 6, 'clav': 3},
               ll={'out': 3, 'knee': 10}, lr={'out': 3, 'knee': 10}, hip=-0.01)
    frame_pose(92, sp={'pitch': 4}, hd={'pitch': 1},
               al={'fwd': 78, 'out': 4, 'elbow': 6, 'twist': -4},
               ar={'fwd': 78, 'out': 4, 'elbow': 6, 'twist': 4},
               ll={'out': 3, 'knee': 7}, lr={'out': 3, 'knee': 7}, hip=-0.004)
    frame_pose(100)


def build_aircast(arm, scene):
    """空中施法：屈膝起跳 → 空中收腿悬停，双手抬到胸前合拢停滞 3 秒
    → 双掌推出释放 → 收腿落地缓冲。

    悬停期间身体高度由 Boss.js 的 airLift 抛物线抬起（hopY），
    这里只负责腿收起来、双手停在胸口的姿态，所以不会出现“贴地滑行”。
    帧 32~122 正好 90 帧 = 3 秒静止段。
    """
    new_action(arm, 'sr_aircast')
    frame_pose(1)
    # 屈膝蓄力
    frame_pose(7, sp={'pitch': 16}, hd={'pitch': -4},
               al={'fwd': -28, 'out': 8, 'elbow': 24}, ar={'fwd': -28, 'out': 8, 'elbow': 24},
               ll={'fwd': 18, 'out': 4, 'knee': 58, 'toe': -6},
               lr={'fwd': 18, 'out': 4, 'knee': 58, 'toe': -6}, hip=-0.08)
    # 蹬地起跳，脚尖绷直
    frame_pose(12, sp={'pitch': -6}, hd={'pitch': -8},
               al={'fwd': 48, 'out': 16, 'elbow': 16}, ar={'fwd': 48, 'out': 16, 'elbow': 16},
               ll={'fwd': -6, 'out': 3, 'knee': 6, 'toe': 32},
               lr={'fwd': -6, 'out': 3, 'knee': 6, 'toe': 32}, hip=0.02)
    # 升空收腿，双臂外展保持平衡
    frame_pose(18, sp={'pitch': -8}, hd={'pitch': -10},
               al={'fwd': 18, 'out': 36, 'elbow': 20}, ar={'fwd': 18, 'out': 36, 'elbow': 20},
               ll={'fwd': 24, 'out': 5, 'knee': 72, 'toe': 18},
               lr={'fwd': 24, 'out': 5, 'knee': 72, 'toe': 18}, hip=0.01)
    # 双手抬到胸前合拢（悬停起始帧 32）
    frame_pose(32, sp={'pitch': -4}, hd={'pitch': -6},
               al={'fwd': 54, 'out': -12, 'elbow': 76, 'twist': -8},
               ar={'fwd': 54, 'out': -12, 'elbow': 76, 'twist': 8},
               ll={'fwd': 26, 'out': 5, 'knee': 68, 'toe': 20},
               lr={'fwd': 26, 'out': 5, 'knee': 68, 'toe': 20}, hip=0.008)
    # 静止悬停 3 秒：只留极小的呼吸起伏，读起来是“定住蓄力”
    frame_pose(54, sp={'pitch': -4.6}, hd={'pitch': -6},
               al={'fwd': 55, 'out': -12, 'elbow': 78, 'twist': -9},
               ar={'fwd': 55, 'out': -12, 'elbow': 78, 'twist': 9},
               ll={'fwd': 26, 'out': 5, 'knee': 70, 'toe': 20},
               lr={'fwd': 26, 'out': 5, 'knee': 66, 'toe': 20}, hip=0.012)
    frame_pose(76, sp={'pitch': -3.6}, hd={'pitch': -6},
               al={'fwd': 53, 'out': -12, 'elbow': 75, 'twist': -8},
               ar={'fwd': 53, 'out': -12, 'elbow': 75, 'twist': 8},
               ll={'fwd': 26, 'out': 5, 'knee': 66, 'toe': 20},
               lr={'fwd': 26, 'out': 5, 'knee': 70, 'toe': 20}, hip=0.006)
    frame_pose(98, sp={'pitch': -4.6}, hd={'pitch': -6},
               al={'fwd': 55, 'out': -12, 'elbow': 78, 'twist': -9},
               ar={'fwd': 55, 'out': -12, 'elbow': 78, 'twist': 9},
               ll={'fwd': 26, 'out': 5, 'knee': 70, 'toe': 20},
               lr={'fwd': 26, 'out': 5, 'knee': 66, 'toe': 20}, hip=0.012)
    frame_pose(122, sp={'pitch': -4}, hd={'pitch': -6},
               al={'fwd': 54, 'out': -12, 'elbow': 76, 'twist': -8},
               ar={'fwd': 54, 'out': -12, 'elbow': 76, 'twist': 8},
               ll={'fwd': 26, 'out': 5, 'knee': 68, 'toe': 20},
               lr={'fwd': 26, 'out': 5, 'knee': 68, 'toe': 20}, hip=0.008)
    # 释放：双掌向前推出、双腿向下舒展
    frame_pose(128, sp={'pitch': 4}, hd={'pitch': 0},
               al={'fwd': 82, 'out': 4, 'elbow': 6, 'twist': -6, 'clav': 4},
               ar={'fwd': 82, 'out': 4, 'elbow': 6, 'twist': 6, 'clav': 4},
               ll={'fwd': 4, 'out': 4, 'knee': 18, 'toe': 20},
               lr={'fwd': 4, 'out': 4, 'knee': 18, 'toe': 20}, hip=0.004)
    # 落地缓冲（与 Boss.js 的 hopY 归零对齐）
    frame_pose(132, sp={'pitch': 20}, hd={'pitch': -4},
               al={'fwd': 30, 'out': 10, 'elbow': 22}, ar={'fwd': 30, 'out': 10, 'elbow': 22},
               ll={'fwd': 12, 'out': 4, 'knee': 64, 'toe': 4},
               lr={'fwd': 12, 'out': 4, 'knee': 64, 'toe': 4}, hip=-0.07)
    frame_pose(140, sp={'pitch': 8}, hd={'pitch': -2},
               al={'fwd': 8, 'out': 5, 'elbow': 16}, ar={'fwd': 8, 'out': 5, 'elbow': 16},
               ll={'out': 3, 'knee': 16}, lr={'out': 3, 'knee': 16}, hip=-0.02)
    frame_pose(150)


def build_charge_slash(arm, scene):
    """近身冲砍：从瞬移落点的蹲姿起身 → 右脚大步跨前 → 右手由外向内横斩
    → 收势站稳。整段 42 帧（约 1.4 秒），用来替换瞬移落点的落地斩。
    """
    new_action(arm, 'sr_charge_slash')
    # 起始与 sr_blink_cast 的收尾一致，瞬移后衔接不跳
    start = dict(sp={'pitch': 18, 'yaw': -10}, hd={'pitch': 8, 'yaw': -6},
                 al={'fwd': 40, 'out': -10, 'elbow': 58}, ar={'fwd': 40, 'out': -10, 'elbow': 58},
                 ll={'fwd': 8, 'out': 4, 'knee': 28}, lr={'fwd': 8, 'out': 4, 'knee': 28}, hip=-0.028)
    frame_pose(1, **start)
    # 蓄力：重心后坐、右手抬到右后上方、左手前伸护住
    frame_pose(6, sp={'pitch': -2, 'yaw': 26, 'roll': -4}, hd={'yaw': 18, 'pitch': -4},
               al={'fwd': 22, 'out': 6, 'elbow': 32},
               ar={'fwd': -34, 'out': 40, 'elbow': 54, 'twist': -14, 'clav': 7},
               ll={'fwd': -6, 'out': 4, 'knee': 14}, lr={'fwd': 18, 'out': 5, 'knee': 18}, hip=-0.01)
    # 右脚大步跨前，身体压进攻击距离
    frame_pose(12, sp={'pitch': 12, 'yaw': 10, 'roll': -2}, hd={'yaw': 6, 'pitch': 4},
               al={'fwd': 6, 'out': 8, 'elbow': 24},
               ar={'fwd': 12, 'out': 34, 'elbow': 30, 'twist': -6, 'clav': 4},
               ll={'fwd': -18, 'out': 4, 'knee': 18, 'toe': 20},
               lr={'fwd': 32, 'out': 5, 'knee': 26}, hip=-0.02)
    # 命中帧：右手由外向内横斩到身体正前，腰胯整体转过去
    frame_pose(17, sp={'pitch': 16, 'yaw': -28, 'roll': 3}, hd={'yaw': -18, 'pitch': 8},
               al={'fwd': -20, 'out': 16, 'elbow': 22},
               ar={'fwd': 68, 'out': -14, 'elbow': 4, 'twist': 10},
               ll={'fwd': -12, 'out': 4, 'knee': 14, 'toe': 18},
               lr={'fwd': 34, 'out': 5, 'knee': 34, 'toe': 6}, hip=-0.04)
    # 随挥：手臂继续向左侧收，重心前压
    frame_pose(23, sp={'pitch': 10, 'yaw': -18}, hd={'yaw': -10, 'pitch': 4},
               al={'fwd': -10, 'out': 10, 'elbow': 20},
               ar={'fwd': 32, 'out': -22, 'elbow': 14, 'twist': 4},
               ll={'fwd': -6, 'out': 4, 'knee': 12}, lr={'fwd': 24, 'out': 5, 'knee': 26}, hip=-0.028)
    # 收势：右脚撑住、身体回正
    frame_pose(31, sp={'pitch': 5, 'yaw': -6}, hd={'yaw': -3},
               al={'fwd': 2, 'out': 5, 'elbow': 14}, ar={'fwd': 8, 'out': 3, 'elbow': 12},
               ll={'out': 3, 'knee': 8}, lr={'fwd': 12, 'out': 4, 'knee': 14}, hip=-0.012)
    frame_pose(38, sp={'pitch': 2, 'yaw': 2})
    frame_pose(44)


def build(arm):
    global ARM
    ARM = arm
    scene = bpy.context.scene
    init_anatomy(arm)

    build_idle(arm, scene)
    build_walk(arm, scene)
    build_run(arm, scene)
    build_jump(arm, scene)
    build_fly(arm, scene)
    build_aim(arm, scene)
    build_slash(arm, scene)
    build_slam(arm, scene)
    build_cast(arm, scene)
    build_dive(arm, scene)
    build_grab(arm, scene)
    build_seal(arm, scene)
    build_split(arm, scene)
    build_hurt(arm, scene)
    build_stagger(arm, scene)
    build_death(arm, scene)
    build_enrage(arm, scene)
    build_blink(arm, scene)
    build_handseal(arm, scene)
    build_aircast(arm, scene)
    build_charge_slash(arm, scene)

    scene.frame_end = 90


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
        export_optimize_animation_size=False,
    )
    print('EXPORTED', out, os.path.getsize(out))


def main():
    scene, arm = fresh(SRC)
    drop_imported_actions()
    build(arm)
    validate(arm)
    export_glb(arm, OUT)
    print('DONE seraph anims v3')


main()
