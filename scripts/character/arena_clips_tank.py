# 磐盾（tank01 · 剑盾坦克）竞技场动作 —— 对应需求单 2026-12-15 §6
#
# 素材实测（右手剑、左手盾，盾是独立挂件跟着 L_Hand 走）：
# - attack（0.97s）抬手 → 下劈，命中帧 t≈0.40；
# - attack3（1.1s）右手向前推出到 y≈-1.08，适合「盾面顶出去」的推击；
# - attack2（1.47s）右手大幅前伸到 y≈-1.8，适合冲锋；
# - attack4（1.9s）上举到 z≈0.92 后砸到 z≈0.15，适合震地盾砸；
# - guard 是现成的举盾死守循环。
# 盾的存在感靠左臂姿态叠加补（左手往前顶 = 盾面朝前）。

CLIPS = [
    # 普攻 arenaTankAttack：0.2s 命中，总 0.5s（右剑斜挥、左盾护在身前）
    {
        'name': 'arenaTankAttack',
        'dur': 0.50,
        'return_to_start': 0.30,
        'segs': [
            ('attack', 0.16, 0.42, 0.00, 0.20, 'in'),
            ('attack', 0.42, 0.72, 0.20, 0.50, 'out'),
        ],
        'add': [
            (0.00, {'L_Upperarm': (0, 0, -18), 'L_Forearm': (0, 0, -22)}),
            (0.50, {'L_Upperarm': (0, 0, -18), 'L_Forearm': (0, 0, -22)}),
        ],
    },
    # 盾击 arenaShieldBash：0.16s 命中，总 0.46s（左盾收胸前 → 蹬腿顶出）
    {
        'name': 'arenaShieldBash',
        'dur': 0.46,
        'return_to_start': 0.28,
        'segs': [
            ('attack3', 0.10, 0.42, 0.00, 0.16, 'in'),
            ('attack3', 0.42, 0.70, 0.16, 0.46, 'out'),
        ],
        'add': [
            (0.00, {'L_Upperarm': (0, -8, -30), 'L_Forearm': (0, 0, -40),
                    'R_Upperarm': (0, 0, -16), 'Waist': (-4, 0, -6)}),
            (0.16, {'L_Upperarm': (0, -16, 34), 'L_Forearm': (0, 0, 8),
                    'R_Upperarm': (0, 0, -26), 'Waist': (10, 0, 6),
                    'L_Thigh': (-12, 0, 0), 'R_Thigh': (-16, 0, 0), 'R_Calf': (16, 0, 0)}),
            (0.46, {}),
        ],
    },
    # 破阵冲锋 arenaShieldCharge：0.18s 命中，总 0.48s（竖盾压身直线冲锋姿态）
    # 素材用 attack5（整段身体只前倾 13~25°，不会像 attack2 那样整个人扑成水平）
    {
        'name': 'arenaShieldCharge',
        'dur': 0.48,
        'return_to_start': 0.28,
        'segs': [
            ('attack5', 0.20, 0.53, 0.00, 0.18, 'in'),
            ('attack5', 0.53, 0.90, 0.18, 0.48, 'out'),
        ],
        'add': [
            (0.00, {'L_Upperarm': (0, -12, -34), 'L_Forearm': (0, 0, -44),
                    'Waist': (8, 0, 0), 'Spine01': (5, 0, 0), 'Spine02': (3, 0, 0),
                    'L_Thigh': (-14, 0, 0), 'R_Thigh': (-14, 0, 0),
                    'L_Calf': (20, 0, 0), 'R_Calf': (20, 0, 0)}),
            (0.18, {'L_Upperarm': (0, -14, -40), 'L_Forearm': (0, 0, -44),
                    'Waist': (12, 0, 0), 'Spine01': (6, 0, 0), 'Spine02': (4, 0, 0),
                    'L_Thigh': (-24, 0, 0), 'R_Thigh': (10, 0, 0),
                    'L_Calf': (24, 0, 0), 'R_Calf': (26, 0, 0)}),
            (0.48, {}),
        ],
    },
    # 铁壁 arenaIronBulwark：0.12s 起手后定格保持到 0.5（缩盾死守）
    {
        'name': 'arenaIronBulwark',
        'dur': 0.50,
        'segs': [
            ('guard', 1.02, 1.10, 0.00, 0.12, 'out'),
            ('guard', 1.10, 1.10, 0.12, 0.50, 'linear'),
        ],
        'add': [
            (0.00, {'Waist': (6, 0, 0), 'Spine01': (4, 0, 0),
                    'L_Thigh': (-10, 0, 0), 'R_Thigh': (-10, 0, 0),
                    'L_Calf': (16, 0, 0), 'R_Calf': (16, 0, 0), 'Head': (6, 0, 0)}),
            (0.50, {'Waist': (6, 0, 0), 'Spine01': (4, 0, 0),
                    'L_Thigh': (-10, 0, 0), 'R_Thigh': (-10, 0, 0),
                    'L_Calf': (16, 0, 0), 'R_Calf': (16, 0, 0), 'Head': (6, 0, 0)}),
        ],
    },
    # 震地盾砸 arenaEarthShatter：0.15s 命中（砸地瞬间），总 0.5s（单膝砸地）
    {
        'name': 'arenaEarthShatter',
        'dur': 0.50,
        'return_to_start': 0.30,
        'segs': [
            ('attack4', 1.10, 1.50, 0.00, 0.15, 'in'),
            ('attack4', 1.50, 1.82, 0.15, 0.50, 'out'),
        ],
        'add': [
            (0.00, {'L_Upperarm': (0, 12, -20), 'L_Forearm': (0, 0, -20)}),
            (0.15, {'L_Upperarm': (0, -6, -34), 'L_Forearm': (0, 0, -30),
                    'Waist': (14, 0, 0), 'Spine01': (8, 0, 0),
                    'L_Thigh': (-20, 0, 0), 'R_Thigh': (-20, 0, 0),
                    'L_Calf': (28, 0, 0), 'R_Calf': (28, 0, 0)}),
            (0.50, {}),
        ],
    },
]
