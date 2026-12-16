# 玲珑（yaoshi01 · 药师 · 法杖）竞技场动作 —— 对应需求单 2026-12-15 §4
#
# 素材实测：
# - staffFlick（0.67s）杖头前点，峰值命中帧 t≈0.47；
# - staffSweep（0.83s）绕身横划，动作偏缓，用前段做「环身一圈绿光」；
# - staffBlossom（0.73s）杖头上举到 z≈0.92，适合「瞬间撑盾」的定格；
# - staffSmite（1.07s）几乎是站桩（手部速度只有 0.2m/s），旧代码 ×1.45 才像抬手，
#   这里用姿态叠加补「举杖指天 → 下压落点」的剪影。

CLIPS = [
    # 灵光弹 arenaSpiritBolt：0.2s 命中，总 0.45s（杖头前点）
    {
        'name': 'arenaSpiritBolt',
        'dur': 0.45,
        'return_to_start': 0.30,
        'segs': [
            ('staffFlick', 0.13, 0.47, 0.00, 0.20, 'in'),
            ('staffFlick', 0.47, 0.67, 0.20, 0.45, 'out'),
        ],
    },
    # 翠光环 arenaVerdantHalo：0.15s 命中，总 0.45s（原地绕身横划一圈）
    {
        'name': 'arenaVerdantHalo',
        'dur': 0.45,
        'return_to_start': 0.30,
        'segs': [
            ('staffSweep', 0.00, 0.22, 0.00, 0.15, 'in'),
            ('staffSweep', 0.22, 0.60, 0.15, 0.45, 'out'),
        ],
        'add': [
            (0.00, {'Waist': (0, 0, -18), 'Spine02': (0, 0, -14), 'L_Upperarm': (0, 10, -20)}),
            (0.15, {'Waist': (0, 0, 16), 'Spine02': (0, 0, 12), 'L_Upperarm': (0, 6, 24)}),
            (0.45, {}),
        ],
    },
    # 守护之环 arenaGuardianShield：0.12s 起手后定格保持到 0.5（杖尾顿地、双手合握）
    {
        'name': 'arenaGuardianShield',
        'dur': 0.50,
        'segs': [
            ('staffBlossom', 0.34, 0.54, 0.00, 0.12, 'out'),
            ('staffBlossom', 0.54, 0.54, 0.12, 0.50, 'linear'),
        ],
        'add': [
            (0.12, {'L_Upperarm': (0, -14, -26), 'L_Forearm': (0, 0, -30),
                    'Waist': (-4, 0, 0), 'Spine02': (-3, 0, 0)}),
            (0.50, {'L_Upperarm': (0, -14, -26), 'L_Forearm': (0, 0, -30),
                    'Waist': (-4, 0, 0), 'Spine02': (-3, 0, 0)}),
        ],
    },
    # 圣光束缚 arenaHolyBind：0.25s 命中，总 0.55s（举杖指天 → 下压落点）
    {
        'name': 'arenaHolyBind',
        'dur': 0.55,
        'return_to_start': 0.28,
        'segs': [
            ('staffSmite', 0.00, 0.35, 0.00, 0.25, 'in'),
            ('staffSmite', 0.35, 0.70, 0.25, 0.55, 'out'),
        ],
        'add': [
            (0.00, {'R_Upperarm': (0, 46, -4), 'R_Forearm': (0, 0, -24),
                    'Waist': (-8, 0, 0), 'Spine01': (-5, 0, 0), 'Head': (-14, 0, 0),
                    'L_Upperarm': (0, -10, -20)}),
            (0.25, {'R_Upperarm': (0, -30, 12), 'R_Forearm': (0, 0, 16),
                    'Waist': (14, 0, 0), 'Spine01': (8, 0, 0), 'Head': (8, 0, 0),
                    'L_Upperarm': (0, 0, 0)}),
            (0.55, {}),
        ],
    },
]
