# 竞技场骨骼动作生成引擎（Blender 5.2 / bpy）
#
# 口径（对应 2026-12-15 需求单）：
# - 原地动作：根骨水平位移恒为 0，只保留竖直起伏与转身；
# - 30fps；clip 名严格用需求单里的名字；
# - 不改骨骼层级 / 绑定姿势 / 权重 / 材质，只加动画。
#
# 两种做法：
# 1) remix：把角色自带的 PVE 真动作按「命中帧」重新切片 + 变速（主力方案）。
#    原动作是美术手 K 的，姿态质量远好于程序摆姿势；PVE 动作真正的问题是
#    1.4~2.3s 长片段被 2~8 倍速硬压，remix 只改时间轴，不改动作本身。
# 2) pose：直接给骨骼写骨架空间欧拉角（度），用于需要「定格架势」的技。
#
# 关键帧用 channelbag 直接写，不走 pose_bone.keyframe_insert
# （Blender 4.4+ 的 slotted action 下，slot 没绑定好时插入会被静默丢弃）。

import math

import bpy
from mathutils import Euler, Quaternion, Vector

FPS = 30
REST = {}
_SRC_CACHE = {}


def clean_scene():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)


def load_char(glb_path, keep_actions=False):
    """导入角色 GLB。keep_actions=True 时保留原始动作作为 remix 素材。"""
    clean_scene()
    bpy.ops.import_scene.gltf(filepath=glb_path)
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    ad = arm.animation_data
    if ad:
        ad.action = None
        for tr in list(ad.nla_tracks):
            ad.nla_tracks.remove(tr)
    if not keep_actions:
        for act in list(bpy.data.actions):
            bpy.data.actions.remove(act)
    reset_pose(arm)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.render.fps_base = 1.0
    REST.clear()
    for b in arm.data.bones:
        REST[b.name] = b.matrix_local.to_quaternion()
    arm.animation_data_create()
    arm.animation_data.action = None
    _SRC_CACHE.clear()
    return arm


def reset_pose(arm):
    for pb in arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
        pb.scale = (1, 1, 1)
    bpy.context.view_layer.update()


def _q_local(bone, rot):
    """骨架空间欧拉角（度）-> 骨骼局部四元数。"""
    rest = REST[bone]
    e = Euler((math.radians(rot[0]), math.radians(rot[1]), math.radians(rot[2])), 'XYZ')
    return rest.inverted() @ e.to_quaternion() @ rest


def _frame(t):
    return int(round(t * FPS))


def add(*poses):
    """多个姿态字典相加（角度叠加）。"""
    out = {}
    for p in poses:
        for name, rot in p.items():
            base = out.get(name, (0, 0, 0))
            out[name] = (base[0] + rot[0], base[1] + rot[1], base[2] + rot[2])
    return out


# ---------------------------------------------------------------- remix 素材

def read_source(arm, name):
    """把一条已有动作逐帧读成 (四元数, Hip 位移) 样本，缓存起来。"""
    if name in _SRC_CACHE:
        return _SRC_CACHE[name]
    act = bpy.data.actions.get(name)
    if act is None:
        raise KeyError('没有动作: ' + name)
    fps = bpy.context.scene.render.fps
    ad = arm.animation_data
    ad.action = act
    if act.slots:
        ad.action_slot = act.slots[0]
    f0 = int(math.floor(act.frame_range[0]))
    f1 = int(math.ceil(act.frame_range[1]))
    hips = arm.pose.bones['Hip']
    hip_rest = REST['Hip']
    frames = []
    for f in range(f0, f1 + 1):
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        pose = {pb.name: pb.rotation_quaternion.copy() for pb in arm.pose.bones}
        wloc = hip_rest @ Vector(hips.location)
        frames.append((f, pose, wloc))
    ad.action = None
    data = {'name': name, 'f0': f0, 'f1': f1, 'fps': fps, 'frames': frames}
    _SRC_CACHE[name] = data
    return data


def _sample_src(src, sec):
    """按秒采样素材动作（四元数 slerp + 位移线性插值）。"""
    fps = src['fps']
    f = sec * fps
    frames = src['frames']
    i = min(max(int(math.floor(f - src['f0'])), 0), len(frames) - 2)
    a = frames[i]
    b = frames[i + 1]
    span = max(1e-6, b[0] - a[0])
    k = min(1.0, max(0.0, (f - a[0]) / span))
    pose = {}
    for bone, qa in a[1].items():
        qb = b[1].get(bone, qa)
        pose[bone] = qa.slerp(qb, k) if k > 0 else qa.copy()
    loc = a[2].lerp(b[2], k)
    return pose, loc


def _ease(k, mode):
    k = min(1.0, max(0.0, k))
    if mode == 'linear':
        return k
    if mode == 'out':      # 前快后慢（收招减速）
        return 1 - (1 - k) ** 2
    if mode == 'in':       # 前慢后快（蓄力）
        return k * k
    return k * k * (3 - 2 * k)  # smooth


def _hip_yaw(q_local):
    """根骨（Hip）当前朝向（弧度）。Hip 的骨骼 +Y 就是角色正面。"""
    m = (REST['Hip'] @ q_local).to_matrix()
    fwd = m @ Vector((0.0, 1.0, 0.0))
    return math.atan2(fwd.x, -fwd.y)


def _apply_yaw(pose, yaw_deg):
    """给根骨叠加一个骨架空间偏航（度），其余骨骼不动。"""
    q = pose['Hip']
    y = Quaternion((0.0, 0.0, 1.0), math.radians(yaw_deg))
    rest = REST['Hip']
    pose['Hip'] = rest.inverted() @ y @ rest @ q
    return pose


def _lerp_pose(a, b, k):
    out = {}
    for name in set(a) | set(b):
        ra = a.get(name, (0, 0, 0))
        rb = b.get(name, (0, 0, 0))
        out[name] = tuple(ra[i] + (rb[i] - ra[i]) * k for i in range(3))
    return out


def _offset_at(add_keys, sec):
    """叠加修正姿态（相邻关键点之间平滑过渡）。"""
    if not add_keys:
        return {}
    if sec <= add_keys[0][0]:
        return add_keys[0][1] if add_keys[0][0] < 1e-9 else {}
    prev = None
    for t, pose in add_keys:
        if sec <= t + 1e-9:
            if prev is None:
                return pose
            t0, p0 = prev
            return _lerp_pose(p0, pose, _ease((sec - t0) / max(1e-6, t - t0), 'smooth'))
        prev = (t, pose)
    return prev[1]


# ---------------------------------------------------------------- Action 写入

def _new_action(arm, name):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = None
    return act


def _channelbag(act, arm):
    """拿到（必要时创建）action 的 channelbag。"""
    if act.slots:
        slot = act.slots[0]
    else:
        try:
            slot = act.slots.new(id_type='OBJECT', name=arm.name)
        except TypeError:
            slot = act.slots.new('OBJECT', arm.name)
    if act.layers:
        layer = act.layers[0]
    else:
        layer = act.layers.new('Layer')
    if layer.strips:
        strip = layer.strips[0]
    else:
        strip = layer.strips.new(type='KEYFRAME')
    return slot, strip.channelbag(slot, ensure=True)


def _write_frames(arm, act, frames):
    """frames: [(帧, {骨骼: 四元数}, Hip 骨架空间位移)]，整段直接写 fcurve。"""
    slot, cb = _channelbag(act, arm)
    n = len(frames)
    times = [float(f[0]) for f in frames]
    hip_rest_inv = REST['Hip'].inverted()

    for bone in arm.pose.bones.keys():
        quats = [f[1].get(bone, Quaternion((1, 0, 0, 0))) for f in frames]
        path = 'pose.bones["%s"].rotation_quaternion' % bone
        for idx in range(4):
            fc = cb.fcurves.new(path, index=idx)
            co = []
            for i in range(n):
                co.extend((times[i], quats[i][idx]))
            fc.keyframe_points.add(n)
            fc.keyframe_points.foreach_set('co', co)
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'
            fc.update()

    hips = [hip_rest_inv @ Vector((0.0, 0.0, f[2].z)) for f in frames]
    for idx in range(3):
        fc = cb.fcurves.new('pose.bones["Hip"].location', index=idx)
        co = []
        for i in range(n):
            co.extend((times[i], hips[i][idx]))
        fc.keyframe_points.add(n)
        fc.keyframe_points.foreach_set('co', co)
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'
        fc.update()
    return slot


def _fcurves(act):
    out = []
    for layer in act.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                out.extend(bag.fcurves)
    return out


# ---------------------------------------------------------------- 两种动作构建

def build_remix(arm, spec):
    """把若干素材片段按时间轴重排成一条新动作。

    spec = {
      'name': ..., 'dur': 秒,
      'segs': [(素材名, 素材起秒, 素材止秒, 目标起秒, 目标止秒, 缓动), ...],
      'add': [(秒, {骨骼: (rx,ry,rz)}), ...]    叠加修正（可选）
      'hip_drop': 米（整体下沉，可选）
      'return_to_start': 0~1  末段回卷到首帧姿态的比例（可选）
    }
    """
    dur = float(spec['dur'])
    end = _frame(dur)
    act = _new_action(arm, spec['name'])
    reset_pose(arm)

    segs = []
    for seg in spec['segs']:
        src_name, s0, s1, t0, t1 = seg[:5]
        ease = seg[5] if len(seg) > 5 else 'linear'
        segs.append((read_source(arm, src_name), s0, s1, t0, t1, ease))

    add_keys = sorted(spec.get('add') or [], key=lambda kv: kv[0])
    hip_drop = float(spec.get('hip_drop') or 0.0)
    ret = float(spec.get('return_to_start') or 0.0)
    yaw_mode = spec.get('yaw', 'lock')

    first_pose = None
    loc0 = None
    frames = []
    yaw0 = None
    yaw_prev = 0.0
    yaw_acc = 0.0
    for i in range(end + 1):
        t = i / FPS
        seg = segs[-1]
        for s in segs:
            if t <= s[4] + 1e-9:
                seg = s
                break
        src, s0, s1, t0, t1, ease = seg
        k = _ease(0.0 if t1 - t0 < 1e-6 else (t - t0) / (t1 - t0), ease)
        pose, loc = _sample_src(src, s0 + (s1 - s0) * k)

        # 根骨朝向：默认锁到正前方（素材本身带转身时，角色不会斜着站位）
        cur = _hip_yaw(pose['Hip'])
        if yaw0 is None:
            yaw0 = cur
            yaw_prev = cur
        d = math.atan2(math.sin(cur - yaw_prev), math.cos(cur - yaw_prev))
        yaw_acc += d
        yaw_prev = cur
        if yaw_mode == 'lock':
            pose = _apply_yaw(pose, -math.degrees(cur))
        elif isinstance(yaw_mode, (tuple, list)):
            target = yaw_acc * float(yaw_mode[1])
            pose = _apply_yaw(pose, math.degrees(target - yaw0 - yaw_acc))

        if first_pose is None:
            first_pose = pose
            loc0 = loc.copy()
        elif ret > 0 and t > dur * (1.0 - ret):
            w = _ease((t - dur * (1.0 - ret)) / max(1e-6, dur * ret), 'smooth')
            pose = {b: q.slerp(first_pose[b], w) for b, q in pose.items() if b in first_pose}
            loc = loc.lerp(loc0, w)

        off = _offset_at(add_keys, t)
        for bone, rot in off.items():
            if bone in pose:
                pose[bone] = pose[bone] @ _q_local(bone, rot)
        frames.append((i, pose, Vector((0.0, 0.0, loc.z + hip_drop))))

    _write_frames(arm, act, frames)
    return act


def build_pose(arm, clip):
    """直接按骨架空间角度摆姿势的动作（用于定格架势类技能）。"""
    dur = float(clip['dur'])
    end = _frame(dur)
    act = _new_action(arm, clip['name'])
    reset_pose(arm)

    per = {}
    for t, pose in clip['keys']:
        for bone, rot in pose.items():
            per.setdefault(bone, []).append((float(t), rot))
    for bone in per:
        per[bone].sort()

    hipz = clip.get('hip') or [(0.0, 0.0)]
    frames = []
    for i in range(end + 1):
        t = i / FPS
        pose = {}
        for bone, keys in per.items():
            pose[bone] = _q_local(bone, _key_val(keys, t))
        frames.append((i, pose, Vector((0.0, 0.0, _key_val(hipz, t)))))
    _write_frames(arm, act, frames)
    return act


def _key_val(keys, t):
    if t <= keys[0][0]:
        return keys[0][1] if keys[0][0] < 1e-9 else (0, 0, 0)
    if t >= keys[-1][0]:
        return keys[-1][1]
    for j in range(len(keys) - 1):
        a, b = keys[j], keys[j + 1]
        if a[0] <= t <= b[0]:
            k = _ease((t - a[0]) / max(1e-6, b[0] - a[0]), 'smooth')
            pa = a[1] if isinstance(a[1], tuple) else (0, 0, 0)
            pb = b[1] if isinstance(b[1], tuple) else (0, 0, 0)
            return tuple(pa[n] + (pb[n] - pa[n]) * k for n in range(3))
    return keys[-1][1]


# ---------------------------------------------------------------- 导出

def export_clip(arm, act, out_path):
    """单段动作导出（ACTIVE_ACTIONS）：动画名 = action 名，时长按 action 帧范围。"""
    ad = arm.animation_data
    ad.action = act
    if act.slots:
        ad.action_slot = act.slots[0]
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_animations=True,
        export_animation_mode='ACTIVE_ACTIONS',
        export_force_sampling=True,
        export_frame_step=1,
        export_anim_slide_to_zero=True,
        export_frame_range=False,
        export_optimize_animation_size=False,
        export_optimize_animation_keep_anim_armature=True,
        export_bake_animation=False,
        export_anim_single_armature=True,
        export_skins=True,
        export_morph=False,
        export_materials='NONE',
        export_cameras=False,
        export_lights=False,
        export_extras=False,
    )
    ad.action = None
    return out_path


def build_and_export(arm, clips, out_dir):
    """逐段烘焙 + 逐段导出，返回 [(clip 名, 时长, 文件路径)]。"""
    import os
    os.makedirs(out_dir, exist_ok=True)
    for tr in list(arm.animation_data.nla_tracks):
        arm.animation_data.nla_tracks.remove(tr)
    # 同一会话里连续做好几个角色时，素材缓存必须清掉（不同角色同一帧的 Hip 位移不同，
    # 不清会串用上一个角色的位移，角色会被抬离地面/整个人扑平）。
    _SRC_CACHE.clear()
    made = []
    for clip in clips:
        act = build_remix(arm, clip) if clip.get('segs') else build_pose(arm, clip)
        out = os.path.join(out_dir, clip['name'] + '.glb')
        export_clip(arm, act, out)
        made.append((clip['name'], float(clip['dur']), out))
    reset_pose(arm)
    return made


def list_source_clips(arm):
    """列出可直接当素材的动作名与时长。"""
    out = []
    for act in bpy.data.actions:
        fr = act.frame_range
        out.append((act.name, round((fr[1] - fr[0]) / bpy.context.scene.render.fps, 3)))
    return sorted(out)
