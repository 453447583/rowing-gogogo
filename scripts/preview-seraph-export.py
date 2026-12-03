"""视觉探针（最终 GLB 版）：导入 seraph_ascendant.glb + seraph_anims.glb，
把动画包里的 action 直接绑到模型骨架上渲染，验证“游戏实际会看到的姿态”。
用法： set SERAPH_EXPORT_RENDER=1 && blender --background --factory-startup --python scripts/preview-seraph-export.py
"""
import bpy
import os
import math
from mathutils import Vector

ROOT = r'd:\3Dgame - 副本'
MODEL = os.path.join(ROOT, 'public', 'monsters', 'seraph_ascendant.glb')
ANIMS = os.path.join(ROOT, 'public', 'monsters', 'seraph_anims_v3.glb')
OUT = os.path.join(ROOT, 'preview')


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=MODEL)
    model_arms = [o for o in bpy.data.objects if o.type == 'ARMATURE']
    if not model_arms:
        raise RuntimeError('model armature missing')
    model_arm = max(model_arms, key=lambda o: len(o.data.bones))
    print('MODEL ARM', model_arm.name, len(model_arm.data.bones))

    before = set(bpy.data.actions.keys())
    bpy.ops.import_scene.gltf(filepath=ANIMS)
    new_actions = [bpy.data.actions[n] for n in bpy.data.actions.keys() if n not in before]
    print('NEW ACTIONS', [a.name for a in new_actions])

    # 删掉动画包自带的空骨架，只保留 action
    for o in list(bpy.data.objects):
        if o.type == 'ARMATURE' and o is not model_arm:
            bpy.data.objects.remove(o, do_unlink=True)
    for a in new_actions:
        a.use_fake_user = True

    if model_arm.animation_data is None:
        model_arm.animation_data_create()

    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new('cam')
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = 1.34
    cam = bpy.data.objects.new('cam', cam_data)
    scene.collection.objects.link(cam)
    cam.location = (2.2, -1.5, 0.45)
    d = Vector((0, 0, 0.16)) - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'TEXTURE'
    scene.display.shading.show_shadows = True
    scene.render.resolution_x = 480
    scene.render.resolution_y = 720
    if scene.world is None:
        scene.world = bpy.data.worlds.new('w')
    scene.world.color = (0.18, 0.18, 0.2)
    os.makedirs(OUT, exist_ok=True)

    for act_name, frame in [('sr_idle', 1), ('sr_idle', 23),
                            ('sr_move', 1), ('sr_move', 10), ('sr_move', 20),
                            ('sr_run', 1), ('sr_run', 10), ('sr_run', 20),
                            ('sr_jump', 7), ('sr_jump', 18), ('sr_jump', 29)]:
        act = bpy.data.actions.get(act_name)
        if not act:
            print('MISSING', act_name)
            continue
        model_arm.animation_data.action = act
        slots = getattr(act, 'slots', None)
        if slots:
            model_arm.animation_data.action_slot = slots[0]
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        scene.render.filepath = os.path.join(OUT, 'export_%s_%03d.png' % (act_name, frame))
        bpy.ops.render.render(write_still=True)
        print('RENDER', scene.render.filepath)


main()
