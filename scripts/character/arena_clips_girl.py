# 樱桃（girl01 · 剑）竞技场动作 —— 对应需求单 2026-12-15 §2
#
# 做法：从角色自带的 PVE 真动作里按「命中帧」重新切片 + 变速，
# 保留美术手 K 的姿态质量，只把 1.7~4.1s 的长片段重排成 0.4~2.4s 的竞技场动作。
# 素材命中帧由手部速度峰值 + 根骨朝向实测得出（见各条注释）。

CLIPS = [
    # 普攻 arenaSlash1：0.22s 命中，总 0.55s（举剑过顶 → 重斩落地，肩腰驱动）
    {
        'name': 'arenaSlash1',
        'dur': 0.55,
        'return_to_start': 0.35,
        'segs': [
            ('attack_hand_sword', 0.70, 1.06, 0.00, 0.22, 'in'),
            ('attack_hand_sword', 1.06, 1.35, 0.22, 0.55, 'out'),
        ],
    },
    # 三段斩 · 第1段 arenaTripleSlash1：正手斜斩，0.12s 命中，总 0.4s
    {
        'name': 'arenaTripleSlash1',
        'dur': 0.40,
        'return_to_start': 0.30,
        'segs': [
            ('slash_double', 0.40, 0.70, 0.00, 0.12, 'in'),
            ('slash_double', 0.70, 0.95, 0.12, 0.40, 'out'),
        ],
    },
    # 三段斩 · 第2段 arenaTripleSlash2：反手回斩，0.12s 命中，总 0.4s
    {
        'name': 'arenaTripleSlash2',
        'dur': 0.40,
        'return_to_start': 0.30,
        'segs': [
            ('slash_double', 0.95, 1.45, 0.00, 0.12, 'in'),
            ('slash_double', 1.45, 1.70, 0.12, 0.40, 'out'),
        ],
    },
    # 三段斩 · 第3段 arenaTripleSlash3：终结下劈，0.14s 命中，总 0.5s
    {
        'name': 'arenaTripleSlash3',
        'dur': 0.50,
        'return_to_start': 0.30,
        'segs': [
            ('slash_overhead', 0.10, 0.42, 0.00, 0.14, 'in'),
            ('slash_overhead', 0.42, 0.72, 0.14, 0.50, 'out'),
        ],
    },
    # 踏风突刺 arenaWindDash：0.15s 命中，总 0.5s；额外叠前倾 15~20° 做冲刺剪影
    {
        'name': 'arenaWindDash',
        'dur': 0.50,
        'return_to_start': 0.30,
        'segs': [
            ('slash_dash', 0.55, 0.82, 0.00, 0.15, 'in'),
            ('slash_dash', 0.82, 1.10, 0.15, 0.50, 'out'),
        ],
        'add': [
            (0.00, {'Waist': (10, 0, 0), 'Spine01': (6, 0, 0), 'Spine02': (4, 0, 0),
                    'L_Thigh': (-10, 0, 0), 'R_Thigh': (-6, 0, 0)}),
            (0.15, {'Waist': (16, 0, 0), 'Spine01': (9, 0, 0), 'Spine02': (6, 0, 0),
                    'L_Thigh': (-16, 0, 0), 'R_Thigh': (-6, 0, 0)}),
            (0.32, {'Waist': (12, 0, 0), 'Spine01': (7, 0, 0), 'Spine02': (4, 0, 0),
                    'L_Thigh': (-10, 0, 0)}),
            (0.50, {}),
        ],
    },
    # 剑心守御 arenaGuard：0.15s 起手后定格保持到 0.6（横剑护胸的紧凑架势）
    {
        'name': 'arenaGuard',
        'dur': 0.60,
        'segs': [
            ('guard', 1.02, 1.10, 0.00, 0.15, 'out'),
            ('guard', 1.10, 1.10, 0.15, 0.60, 'linear'),
        ],
    },
    # 剑意风暴 arenaBladeStorm：原地旋斩，命中帧在旋转中段（0.3s），总 0.6s
    # 素材是约 200° 旋身斩，这里按 1.7 倍放大成接近 360° 的原地剑气旋。
    {
        'name': 'arenaBladeStorm',
        'dur': 0.60,
        'yaw': ('spin', 1.7),
        'segs': [
            ('combo4_spin', 0.00, 0.30, 0.00, 0.30, 'linear'),
            ('combo4_spin', 0.30, 0.60, 0.30, 0.60, 'out'),
        ],
    },
    # 大招 万剑归宗 arenaUltWanJian：0.9s 举剑指天蓄势 → 下压释放 → 收剑，总 2.4s
    {
        'name': 'arenaUltWanJian',
        'dur': 2.40,
        'return_to_start': 0.28,
        'segs': [
            ('ultGirl', 0.10, 0.72, 0.00, 0.90, 'in'),
            ('ultGirl', 0.72, 1.06, 0.90, 1.35, 'linear'),
            ('ultGirl', 1.06, 1.75, 1.35, 2.40, 'out'),
        ],
    },
]
