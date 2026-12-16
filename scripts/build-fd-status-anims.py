"""火龙 BOSS 受击状态动画包生成器（Blender 5.2 无头模式）。

产出：public/monsters/fd_status.glb
只含 Object_4（86 骨）与两条 AnimationClip，无网格：
  - fd_heavy_wound：重伤新形态（翼肩下塌、头颈低垂、双翼半折，持续跪伏后复位）
  - fd_launch：挑飞离地（收腿 + 双翼上扬 → 张翼减速 → 落姿复位）

两条龙共用同一个模型 / 骨架，所以两条龙都会拿到这两段 clip。

翅膀方向依据（2026-12-06 从 fd_fly_loop 解码后反推）：
  - +X 侧翼根 Bone072_020，现实里向下扑 = Blender 绕 +Y，向上扬 = 绕 -Y；
  - -X 侧翼根 Bone027_043，现实里向下扑 = Blender 绕 -Y，向上扬 = 绕 +Y；
  左右必须显式镜像，不能用负缩放，也不能把左右翼根写成同一符号。

用法：
  "D:\\blender\\blender.exe" --background --factory-startup --python scripts/build-fd-status-anims.py
"""
import bpy
import math
from mathutils import Quaternion, Vector

FPS = 30
ROOT = r'd:\3Dgame - 副本'
SRC = ROOT + r'\public\monsters\fire_dragon_boss.glb'
SRC_ANIM = ROOT + r'\public\monsters\fd_anims.glb'
OUT = ROOT + r'\public\monsters\fd_status.glb'
# 不能直接从绑定姿态起手：火龙的绑定姿态双翼是折在身侧的，左右链在 x 上看起来是反的。
# fd_fly_loop 的第 1 帧才是游戏里实际使用的“双翼展开”基准姿态。
BASE_ACTION = 'fd_fly_loop'
BASE_FRAME = 1

X = (1, 0, 0)   # 绕它转 = 身体前后俯仰
Y = (0, 1, 0)   # 绕它转 = 侧倾 / 翅膀上下扑
Z = (0, 0, 1)   # 绕它转 = 扭腰

# 躯干 / 头颈
BODY = ['Bone009_01', 'Bone010_02', 'Bone011_03', 'Bone012_04', 'Bone013_05',
        'Bone014_06', 'Bone015_07', 'Bone017_08', 'Bone016_013']
HEAD = ['mouse1_09', 'mouse2_010', 'mouse3_011', 'mouse4_012']

# 右翼（+X）链，根 → 指骨；左翼（-X）逐项镜像
WING_R_ROOT = ['Bone072_020', 'Bone095_021', 'Bone073_022']
WING_L_ROOT = ['Bone027_043', 'Bone062_044', 'Bone031_045']

WING_R_FINGERS = [
    ['Bone074_023', 'Bone075_024', 'Bone076_025'],
    ['Bone077_026', 'Bone078_027', 'Bone079_028'],
    ['Bone080_029', 'Bone081_030'],
    ['Bone083_031', 'Bone084_032', 'Bone089_033', 'Bone090_034'],
    ['Bone085_035', 'Bone086_036', 'Bone087_037', 'Bone088_038'],
    ['Bone091_039', 'Bone092_040', 'Bone093_00', 'Bone094_041'],
]
WING_L_FINGERS = [
    ['Bone032_046', 'Bone033_047', 'Bone034_048'],
    ['Bone036_061', 'Bone037_062', 'Bone038_063'],
    ['Bone039_064', 'Bone040_065'],
    ['Bone042_049', 'Bone043_050', 'Bone050_051', 'Bone051_052'],
    ['Bone046_053', 'Bone047_054', 'Bone048_055', 'Bone049_056'],
    ['Bone052_057', 'Bone053_058', 'Bone054_059', 'Bone055_060'],
]
WING_R_MEMBRANE = ['Bone082_042']
WING_L_MEMBRANE = ['Bone041_066']

# 尾巴与后腿：重伤耷拉、挑飞收腿，只做很小角度，别抢翅膀戏
TAIL = ['Bone001_067', 'Bone002_068', 'Bone003_069', 'Bone004_070',
        'Bone005_071', 'Bone006_072', 'Bone007_073', 'Bone008_074']
LEG_R = ['Bone103_075', 'Bone104_076', 'Bone105_077', 'Bone106_078', 'Bone107_079']
LEG_L = ['Bone098_080', 'Bone099_081', 'Bone100_082', 'Bone101_083', 'Bone102_084']

ALL_ANIM_BONES = list(dict.fromkeys(
    BODY + HEAD + WING_R_ROOT + WING_L_ROOT
    + sum(WING_R_FINGERS, []) + sum(WING_L_FINGERS, [])
    + WING_R_MEMBRANE + WING_L_MEMBRANE + TAIL + LEG_R + LEG_L
))

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = FPS          # 必须在导入 glTF 前设置，否则 clip 时长会被拉长
scene.frame_start = 1

bpy.ops.import_scene.gltf(filepath=SRC)
model_objects = set(bpy.data.objects)
arm = max((o for o in bpy.data.objects if o.type == 'ARMATURE'),
          key=lambda o: len(o.data.bones))
arm_pose = arm.pose
print('USE ARMATURE', arm.name, len(arm.data.bones))

# 再导入 fd_anims.glb，只借它的 fd_fly_loop 展开姿态当基准，然后删掉导入的骨架/网格。
# Action 保存在 bpy.data 里，骨骼名和本体一致，仍可赋给本体的 arm。
bpy.ops.import_scene.gltf(filepath=SRC_ANIM)
for obj in [o for o in bpy.data.objects if o not in model_objects]:
    bpy.data.objects.remove(obj, do_unlink=True)
base_action = bpy.data.actions.get(BASE_ACTION)
if base_action is None:
    raise RuntimeError('找不到基准动画 %s，不能从折叠的绑定姿态生成受击动作' % BASE_ACTION)
# 只保留基准动作；其余 idle/attack/breath 不再导出
for action in list(bpy.data.actions):
    if action != base_action:
        bpy.data.actions.remove(action)


def use_action(act):
    if arm.animation_data is None:
        arm.animation_data_create()
    arm.animation_data.action = act
    slots = getattr(act, 'slots', None)
    if slots:
        arm.animation_data.action_slot = slots[0]


# 从展开姿态逐骨采样旋转 + 位移，作为新 clip 的基准值。
BASE_Q = {}
BASE_LOC = {}
BASE_M3 = {}
use_action(base_action)
scene.frame_set(BASE_FRAME)
bpy.context.view_layer.update()
for name in ALL_ANIM_BONES:
    pb = arm_pose.bones[name]
    pb.rotation_mode = 'QUATERNION'
    BASE_Q[name] = pb.rotation_quaternion.copy()
    BASE_LOC[name] = pb.location.copy()
    # 基准姿态不是绑定姿态：世界轴换算必须用这一帧的姿态矩阵，不能再用 matrix_local，
    # 否则"下塌"会绕错轴，左右翼会交叉到身体另一侧。
    BASE_M3[name] = pb.matrix.to_3x3().copy()
print('BASE POSE', BASE_ACTION, 'frame', BASE_FRAME, 'bones', len(BASE_Q))
# 基准只用于离线采样，不随新包导出（否则 fd_anims.glb 的同名 clip 会被重复导出）
bpy.data.actions.remove(base_action)


def bone(name):
    return arm_pose.bones[name]


def q_world(pb, axis, deg):
    """世界轴旋到该骨局部轴；与 build-herald-anims.py / build-dk-anims.py 同口径。"""
    # q_base @ q_local 里 q_local 必须按骨骼绑定轴表达；用当前姿态矩阵会把
    # 本来对称的振翅转成"一侧上一侧下"。这里固定用 matrix_local（实测口径）。
    m = pb.bone.matrix_local.to_3x3()
    v = m.inverted() @ Vector(axis)
    return Quaternion(v.normalized(), math.radians(deg))


def key(pb, frame, rots=()):
    q = BASE_Q.get(pb.name, Quaternion((1, 0, 0, 0))).copy()
    for axis, deg in rots:
        q = q @ q_world(pb, axis, deg)
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = q
    pb.keyframe_insert('rotation_quaternion', frame=frame)


def key_base_loc(pb, frame):
    pb.location = BASE_LOC.get(pb.name, Vector((0, 0, 0))).copy()
    pb.keyframe_insert('location', frame=frame)


def new_action(name):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    use_action(act)
    return act


def reset(frame):
    """每个关键帧都把全部动画骨写一遍，避免两个 clip 互相串姿势。"""
    for name in ALL_ANIM_BONES:
        pb = bone(name)
        key(pb, frame)
        key_base_loc(pb, frame)
    return frame


def spine(frame, pitch=0.0, yaw=0.0, roll=0.0):
    weights = (0.30, 0.26, 0.28, 0.16)
    for name, w in zip(BODY[:4], weights):
        key(bone(name), frame, [(X, pitch * w), (Z, yaw * w), (Y, roll * w)])
    key(bone(BODY[4]), frame, [(X, pitch * 0.12), (Z, yaw * 0.12)])
    key(bone(BODY[5]), frame, [(X, pitch * 0.08)])
    key(bone(BODY[6]), frame, [(X, pitch * 0.08)])


def head(frame, pitch=0.0, yaw=0.0, jaw_deg=0.0):
    key(bone('Bone017_08'), frame, [(X, pitch), (Z, yaw)])
    key(bone('Bone016_013'), frame, [(X, pitch * 0.45)])
    for i, name in enumerate(HEAD):
        key(bone(name), frame, [(X, jaw_deg if i in (0, 3) else jaw_deg * 0.35)])


def wings(frame, right_root=0.0, left_root=0.0, right_mid=0.0, left_mid=0.0,
          right_fold=0.0, left_fold=0.0, right_spread=0.0, left_spread=0.0):
    """右 +X，左 -X；传入的角度是 Blender 世界 Y 轴角度，调用处必须显式镜像。"""
    for i, name in enumerate(WING_R_ROOT):
        deg = right_root if i == 0 else (right_mid if i == 1 else right_mid * 0.45)
        key(bone(name), frame, [(Y, deg), (Z, right_spread)])
    for i, name in enumerate(WING_L_ROOT):
        deg = left_root if i == 0 else (left_mid if i == 1 else left_mid * 0.45)
        key(bone(name), frame, [(Y, deg), (Z, -left_spread)])

    for chain_r, chain_l in zip(WING_R_FINGERS, WING_L_FINGERS):
        for i, name in enumerate(chain_r):
            key(bone(name), frame, [(Y, right_fold * (0.55 + i * 0.12))])
        for i, name in enumerate(chain_l):
            key(bone(name), frame, [(Y, -left_fold * (0.55 + i * 0.12))])
    for name in WING_R_MEMBRANE:
        key(bone(name), frame, [(Y, right_fold * 0.5)])
    for name in WING_L_MEMBRANE:
        key(bone(name), frame, [(Y, -left_fold * 0.5)])


def legs(frame, tuck=0.0):
    for i, name in enumerate(LEG_R):
        key(bone(name), frame, [(X, -tuck * (0.8 if i == 0 else 0.45))])
    for i, name in enumerate(LEG_L):
        key(bone(name), frame, [(X, -tuck * (0.8 if i == 0 else 0.45))])


def tail(frame, curl=0.0, yaw=0.0):
    for i, name in enumerate(TAIL):
        key(bone(name), frame, [(X, curl * (0.35 + i * 0.09)),
                                (Z, yaw * (0.4 + i * 0.12))])


def pose(frame, **kw):
    reset(frame)
    spine(frame, kw.get('pitch', 0), kw.get('yaw', 0), kw.get('roll', 0))
    head(frame, kw.get('head', 0), kw.get('headYaw', 0), kw.get('jaw', 0))
    wings(frame,
          kw.get('rw', 0), kw.get('lw', 0),
          kw.get('rm', 0), kw.get('lm', 0),
          kw.get('rf', 0), kw.get('lf', 0),
          kw.get('rs', 0), kw.get('ls', 0))
    legs(frame, kw.get('tuck', 0))
    tail(frame, kw.get('curl', 0), kw.get('tailYaw', 0))


def mirrored(rw, lw, label):
    if rw * lw >= 0 or abs(rw + lw) > max(2.0, abs(rw) * 0.08):
        raise RuntimeError('翼根左右镜像错误 %s: right=%s left=%s' % (label, rw, lw))


# ---------- 1. fd_heavy_wound：重伤新形态 ----------
# 和破韧不同：破韧是短暂跪伏，重伤是双翼塌下来、头挂低、尾链无力拖在地上，
# 中段维持 1 秒微颤，最后慢慢抬头恢复。全程双翼同向下塌，绝不左右反扑。
heavy = new_action('fd_heavy_wound')
pose(1)
# 翼根最大只到 42°：实测再大就会从展开姿态翻过身体中线，看起来像"翅膀反了"。
pose(7, pitch=16, head=20, jaw=8, rw=22, lw=-22, rm=10, lm=-10,
     rf=8, lf=8, tuck=18, curl=12, tailYaw=8)
pose(14, pitch=25, head=30, jaw=14, rw=30, lw=-30, rm=14, lm=-14,
     rf=10, lf=10, tuck=32, curl=20, tailYaw=14)
pose(26, pitch=20, head=26, jaw=10, rw=25, lw=-25, rm=11, lm=-11,
     rf=8, lf=8, tuck=26, curl=16, tailYaw=10)
# 微颤：左右仍严格镜像，只把幅度一起抖一下
pose(34, pitch=23, head=28, jaw=12, rw=28, lw=-28, rm=12, lm=-12,
     rf=9, lf=9, tuck=29, curl=18, tailYaw=12)
pose(42, pitch=18, head=24, jaw=9, rw=22, lw=-22, rm=9, lm=-9,
     rf=7, lf=7, tuck=22, curl=14, tailYaw=8)
pose(54, pitch=11, head=14, jaw=5, rw=12, lw=-12, rm=5, lm=-5,
     rf=4, lf=4, tuck=12, curl=7)
pose(66)
scene.frame_end = 66
for f, rw, lw in [(7, 22, -22), (14, 30, -30), (26, 25, -25), (34, 28, -28)]:
    mirrored(rw, lw, 'fd_heavy_wound@%d' % f)

# ---------- 2. fd_launch：挑飞后仰 ----------
# 按用户参考图重做：先收翼前送，再随身体后仰向外甩开；腰腹反向回收，
# 头后仰、尾巴抽打、双腿一伸一屈往后拖。离地高度仍由 Boss.js 的 hopY 负责。
launch = new_action('fd_launch')
pose(1)
pose(7, pitch=-10, head=-12, rw=-18, lw=18, rm=-8, lm=8,
     rf=-4, lf=4, rs=10, ls=10, tuck=12, curl=-6, tailYaw=-4)
pose(13, pitch=-28, head=-22, jaw=10, rw=-6, lw=6, rm=-12, lm=12,
     rf=-6, lf=6, rs=-8, ls=8, tuck=28, curl=-12, tailYaw=-10)
pose(20, pitch=-44, head=-32, jaw=14, rw=22, lw=-22, rm=10, lm=-10,
     rf=6, lf=6, rs=-14, ls=14, tuck=42, curl=-18, tailYaw=-16)
pose(31, pitch=-38, head=-26, jaw=10, rw=20, lw=-20, rm=9, lm=-9,
     rf=5, lf=5, rs=-10, ls=10, tuck=46, curl=-14, tailYaw=-12)
pose(43, pitch=-18, head=-12, rw=-8, lw=8, rm=-4, lm=4,
     rs=4, ls=4, tuck=20, curl=-6)
pose(56, pitch=-6, head=-6, rw=8, lw=-8, rm=3, lm=-3, tuck=10, curl=4)
pose(66)
scene.frame_end = 66
for f, rw, lw in [(7, -18, 18), (13, -6, 6), (20, 22, -22), (31, 20, -20)]:
    mirrored(rw, lw, 'fd_launch@%d' % f)


def action_fcurves(act):
    if hasattr(act, 'fcurves'):
        return list(act.fcurves)
    out = []
    for layer in getattr(act, 'layers', []):
        for strip in layer.strips:
            for bag in getattr(strip, 'channelbags', []):
                out.extend(bag.fcurves)
    return out


def validate():
    for act in bpy.data.actions:
        names = set()
        for fc in action_fcurves(act):
            path = fc.data_path
            if not path.startswith('pose.bones["'):
                raise RuntimeError('非法动画通道 %s: %s' % (act.name, path))
            name = path.split('"')[1]
            if name not in arm.pose.bones:
                raise RuntimeError('骨骼不存在 %s: %s' % (act.name, name))
            names.add(name)
        missing = [n for n in ALL_ANIM_BONES if n not in names]
        if missing:
            raise RuntimeError('%s 漏掉动画骨: %s' % (act.name, missing[:10]))
        print('ACTION', act.name, 'frames', tuple(round(v, 1) for v in act.frame_range),
              'bones', len(names), 'fcurves', len(action_fcurves(act)))
    print('BIND CHECK OK: every fcurve maps to a real pose bone')

    # 数值复核：在动作中段取双翼末端相对躯干的 x 方向，必须为 +X / -X。
    # 以前“翅膀弄反”就是这里没查；现在导出前直接把反翼挡掉。
    for act, frame in ((heavy, 14), (launch, 20)):
        use_action(act)
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        center = (arm.matrix_world @ arm_pose.bones['Bone011_03'].head).x
        tip_r = (arm.matrix_world @ arm_pose.bones['Bone090_034'].head).x
        tip_l = (arm.matrix_world @ arm_pose.bones['Bone051_052'].head).x
        print('WING SIDE CHECK', act.name, 'center', round(center, 3),
              'right', round(tip_r, 3), 'left', round(tip_l, 3))
        if not (tip_r > center + 0.3 and tip_l < center - 0.3):
            raise RuntimeError('%s 左右翼方向错误，已中止导出' % act.name)
    print('WING SIDE CHECK OK: +X wing stays right, -X wing stays left')


validate()

for obj in bpy.data.objects:
    obj.select_set(False)
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    use_selection=True,
    export_animations=True,
    export_animation_mode='ACTIONS',
    export_force_sampling=False,
    export_optimize_animation_size=False,
)
print('EXPORTED', OUT)
