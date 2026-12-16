# 银凛（boy01 · 弓手）竞技场动作 —— 对应需求单 2026-12-15 §3
#
# 素材实测（2026-12-15 探针）：
# - attack1/2/3 是同一套 0.68s 拉弓射箭，满弓帧 t≈0.30（双手间距 0.54m 峰值）；
# - attack4（0.8s）是屈身下蹲的近距离动作，手最低到 z≈0.27，适合「俯身布陷阱」；
# - attack5 长达 7.1s（旧代码 ×8 倍速抽搐的根源），不再使用；
# - backshoot（0.9s）是回身动作，适合「回身跃射」；
# - ultBoy（4.13s）满弓蓄力在 t≈1.67。

CLIPS = [
    # 贯日箭 · 蓄力满弓（1.0s，可停在满弓帧）
    {
        'name': 'arenaChargeHold',
        'dur': 1.00,
        'segs': [
            ('attack3', 0.20, 0.33, 0.00, 0.25, 'out'),
            ('attack3', 0.33, 0.33, 0.25, 1.00, 'linear'),
        ],
    },
    # 贯日箭 · 松弦放箭（0.2s）
    {
        'name': 'arenaChargeRelease',
        'dur': 0.20,
        'segs': [
            ('attack3', 0.33, 0.52, 0.00, 0.20, 'out'),
        ],
    },
    # 三连散射 arenaFanShot：0.25s 命中，总 0.55s（快速拉弓横拉出扇面）
    {
        'name': 'arenaFanShot',
        'dur': 0.55,
        'return_to_start': 0.30,
        'segs': [
            ('attack6', 0.05, 0.22, 0.00, 0.25, 'in'),
            ('attack6', 0.22, 0.55, 0.25, 0.55, 'out'),
        ],
    },
    # 回身跃射 arenaBackLeap：0.15s 命中（离地瞬间），总 0.45s
    {
        'name': 'arenaBackLeap',
        'dur': 0.45,
        'return_to_start': 0.25,
        'segs': [
            ('backshoot', 0.06, 0.30, 0.00, 0.15, 'in'),
            ('backshoot', 0.30, 0.62, 0.15, 0.45, 'out'),
        ],
    },
    # 霜缚陷阱 arenaSnareTrap：0.25s 命中（手触地），总 0.55s
    {
        'name': 'arenaSnareTrap',
        'dur': 0.55,
        'return_to_start': 0.30,
        'segs': [
            ('attack4', 0.05, 0.27, 0.00, 0.25, 'in'),
            ('attack4', 0.27, 0.55, 0.25, 0.55, 'out'),
        ],
        # 抬头补偿：素材 attack4 本身是低头跪拍，这里把颈/头反向拉起来，
        # 让布陷阱的命中帧是「低头看地面 -> 抬眼盯前方」的读感（面朝下角度 ≈ 0°）。
        'add': [
            (0.00, {'Waist': (8, 0, 0), 'Spine01': (5, 0, 0), 'Spine02': (4, 0, 0),
                    'NeckTwist01': (-14, 0, 0), 'NeckTwist02': (-5, 0, 0), 'Head': (-14, 0, 0),
                    'L_Thigh': (-7, 0, 0), 'R_Thigh': (-7, 0, 0),
                    'L_Calf': (12, 0, 0), 'R_Calf': (12, 0, 0)}),
            (0.25, {'Waist': (12, 0, 0), 'Spine01': (7, 0, 0), 'Spine02': (5, 0, 0),
                    'NeckTwist01': (-20, 0, 0), 'NeckTwist02': (-7, 0, 0), 'Head': (-24, 0, 0),
                    'L_Thigh': (-11, 0, 0), 'R_Thigh': (-11, 0, 0),
                    'L_Calf': (18, 0, 0), 'R_Calf': (18, 0, 0)}),
            (0.40, {'Waist': (10, 0, 0), 'Spine01': (6, 0, 0), 'Spine02': (4, 0, 0),
                    'NeckTwist01': (-18, 0, 0), 'NeckTwist02': (-6, 0, 0), 'Head': (-22, 0, 0),
                    'L_Thigh': (-9, 0, 0), 'R_Thigh': (-9, 0, 0),
                    'L_Calf': (15, 0, 0), 'R_Calf': (15, 0, 0)}),
            (0.55, {}),
        ],
    },
    # 大招 陨星贯日 arenaUltMeteor：0.9s 拉满弓对天蓄力 → 射出 → 收弓，总 2.4s
    {
        'name': 'arenaUltMeteor',
        'dur': 2.40,
        'return_to_start': 0.28,
        'segs': [
            ('ultBoy', 0.20, 1.67, 0.00, 0.90, 'in'),
            ('ultBoy', 1.67, 2.00, 0.90, 1.35, 'linear'),
            ('ultBoy', 2.00, 3.40, 1.35, 2.40, 'out'),
        ],
        'add': [
            (0.00, {'NeckTwist01': (-6, 0, 0), 'Head': (-12, 0, 0)}),
            (0.90, {'NeckTwist01': (-12, 0, 0), 'Head': (-22, 0, 0)}),
            (1.40, {'NeckTwist01': (0, 0, 0), 'Head': (0, 0, 0)}),
        ],
    },
]
