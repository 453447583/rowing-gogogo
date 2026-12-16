# 技能预警圈 / 选中圈 · 视觉规范（项目约束）

> 来源：用户 2026-12-13 提供的参考图 + GitHub 开源参考。
> 适用范围：**后续所有角色、所有模式的技能预警、地面 AoE、选中/锁定圈**。
> 违反本文件即为返工项。实现代码：[GroundIndicators.js](../../../src/game/GroundIndicators.js)

## 1. 参考图

| 文件 | 要点 |
|---|---|
| `01-energy-ring-4color.png` | 能量环：外圈亮边 + 内部丝状纹理 + 中心亮核；红/蓝/暖白三色可换 |
| `02-rune-circle-aim-arrow.png` | **主参考**：青蓝双环 + 符文刻度 + 四段弧 + 中心十字 + 指向箭头 |
| `03-hok-long-drag-skill.png` | 王者荣耀长拖技能：地面大圆 + 内圈符文 + 前方箭头/路径 |
| `04-skill-attack-indicator-sector.png` | 扇形/锥形指示器：渐变填充 + 亮边 + 终点圆点，不是硬边色块 |
| `05-lol-select-ring.png` | LOL 选中圈：细双环 + 缺口弧，**青蓝色**，半径贴合单位 |
| `06-lol-enemy-target.png` | LOL 锁定敌人：脚下青色圈 + 头顶血条，不用粗红圈 |

## 2. GitHub / 网络参考

- [LinearAbiltyCastingThreeJS](https://github.com/achrefelouafi/LinearAbiltyCastingThreeJS)（MIT）
  - Three.js + GLSL 的 LoL 式技能瞄准：直线技能是「地面箭头随鼠标摆」，远程技能是「跟随光标的地面圆圈」；地面指示器用 SDF/噪声着色，不用贴图。
  - 可借鉴：直线箭头形态、圈随光标移动、cast/impact 分层。
- [Skill & Attack Indicators](https://pc64.ru/skill-attack-indicators.html)
  - 线 / 弧 / 圆三种指示器，扇形用渐变填充 + 亮边。
- [Three.js Elemental VFX Sandbox 报道](https://indieforgames.com/threejs-elemental-vfx-sandbox-open-source/)
  - 技能视觉分层：telegraph（预警）→ projectile（可躲）→ impact（爆发），三层各自有独立形状语言。

## 3. 硬性规则

1. **禁止**再用 `MeshBasicMaterial` 纯色圆环 / 半透明矩形当技能预警。
   必须使用 `GroundIndicators.js` 的符文盘（双环 + 刻度 + 四段弧 + 中心十字）。
2. **指向性 vs 非指向性必须一眼可区分**：
   - 指向（锁定）：目标脚下亮双环 + 中心十字；释放瞬间目标点爆发，**没有飞行物**；
   - 非指向直线：带箭头与中轴导轨的光带，且**有可见飞行物**（能被走位躲）；
   - 地面延迟：符文圆盘 + 顺时针进度弧，进度满才结算。
3. **选中圈**（右键点英雄/小兵）：细双环 + 四段弧，青蓝 `#5df2ff`，半径贴合单位体量；
   建筑可以选中（右键普攻拆塔），但**技能不能对建筑释放**。
4. **语义配色**：己方/可选目标 = 青蓝 `#4ef2ff`；敌方危险区 = 暖红 `#ff5a3c`。
   不允许 `0xff0000` 纯红大圆盘、不允许扁平色块。
5. 所有指示器必须 `depthWrite:false` + `AdditiveBlending` + `renderOrder ≥ 5`，
   贴地高度 `GROUND_Y + 0.05`，不得被地面 z-fighting 吃掉。
6. 新角色接入时，先在本目录补参考图，再改 `GroundIndicators.js`，不得各自造轮子。

## 4. 运行时对应关系

| 场景 | 实现 |
|---|---|
| 按住技能键的直线/圆圈/锁定 | `buildAimIndicators()`（光带 / 符文圈 / 锁定双环） |
| 地面延迟技能 | `buildZoneIndicator()` + `setProgress(k)` |
| 右键选中单位 | `buildSelectRing()`（青蓝细双环） |
| 塔射程 / 敌方危险区 | `buildDangerArea()`（暖红符文阵） |

## 5. 追加禁令（2026-12-13）
- 竞技场（ArenaPvpMode）禁用 `fxMagicCircle`（五芒星阵），后续角色也不得在竞技场技能里引用。
- 地面技能必须：射程边界大圈（以角色为圆心）+ 落点圈跟随鼠标；出圈时落点圈变暗，松手结算夹在射程内。
