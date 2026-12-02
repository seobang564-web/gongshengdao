# 共生岛：课表驱动的大学生桌面日程与 AI 人物陪伴应用

课程项目（中期）。桌面日程应用：课表导入 → 今日待办排程 → 虚拟人物 AI 聊天；桌面呈现为一座会随时间变化的岛屿，人物伊蕾娜在岛上按日程活动。

## 当前进度（2026-11-11 中期，11-29 更新）
| 部分 | 状态 |
|---|---|
| 需求、规约、ADR、Harness、计划与任务分解 | ✅ 见 `docs/` |
| 美术管线：岛屿场景 v4（早/午/夜三套光照）、魔法教室场景 | ✅ 脚本化生成，见 `blender/` |
| 人物：导入与骨骼修复、站立待机循环、Mixamo 动作重定向、斗篷物理摆动 | ✅ |
| 岛屿最终版：15 个人物片段 + 背景循环的构建、渲染、合成流水线 | ✅ 已全部渲染完成：3 段背景循环 + 26 段人物透明 WebM；逐段穿模 / 脚滑复核（SPEC-DS-7）进行中 |
| 魔法教室人物动画：伊蕾娜听课 + 老师讲课 / 踱步，三层渲染 | ✅ 已渲染完成：1 段背景循环 + 3 段人物透明 WebM（`blender/classroom_anim/`） |
| 木屋室内（自习、完成任务、睡觉、起床） | ✅ 已渲染完成：9 段背景循环 + 14 段人物透明 WebM（`blender/cabin_interior/`） |
| 应用骨架（Electron + Vue 3 + TypeScript、SQLite 迁移、日志、Python 识别服务骨架、跨模块事件）和主窗口界面 | 🟡 1 号分支：Mac 上测试和启动验证通过，Windows 待验证（`evidence/app_scaffold/`） |
| 课表识别、排程算法、AI 聊天、桌面窗口 | ⬜ 一个功能一个分支，共 15 个，1–7 号已完成（见 `docs/05_Global_Plan_Tasks/功能分支.md`） |

## 目录
```
docs/
  项目目录.md         现在的目录 + 期末目录设想（草案，会调整）
  01_需求/            需求说明（整理自开题报告）
  02_规约/            验收规约：最终验收逐条检查的标准（编号、测试方法、通过标准、证据）
  03_ADR/             前置调研（需求 / 规约 / 技术）+ 架构决策记录
  04_Harness/         项目级 Harness：开发规范、AI 操作约定、代码规范、文档规范、日志规范、观测性约定；建模 / 动画 / 渲染交接文档、魔法教室交接
  05_Global_Plan_Tasks/  项目级目标（Global）、初期计划（Plan）、任务分解规范与任务表（Tasks）、功能分支清单
app/                  桌面应用：main/ 主进程、preload/、renderer/ Vue 3 页面、shared/ 共用的事件与类型
services/ocr/         Python 识别服务（现在是骨架：ping / version）
tests/                Vitest 测试
blender/              Blender 5.2 脚本（全部无界面运行：blender -b ... -P 脚本）
  gongshengdao_scene_v3.py / _v4.py   岛屿场景
  import_character.py / animate_loop.py   人物导入与待机循环
  retarget_mixamo.py / cloth_sim.py       动作重定向、斗篷物理
  magic_classroom.py + classroom_parts/   魔法教室场景
  island_final/       岛屿最终版：片段构建 build_clips.py、渲染 scripts/render_island.py、合成 scripts/compose_island.py、Windows 批处理 winpkg/
evidence/             评测证据：构建日志、闭合检查、渲染与合成日志、检查图
```

## 运行应用（需要 Node 24、Python 3.9 以上）
```bash
npm install
npm run dev      # 开发模式
npm test         # 测试
npm run smoke    # 启动验证：真的启动一遍，检查窗口、数据库、Python 互通、事件、日志
```
功能开发的约定见根目录 `CLAUDE.md`。

## 运行美术流水线（需要 Blender 5.2）
```bash
# 1. 生成动画工程（场景 + 人物 + 待机循环）
blender -b -P blender/build_anim_v4.py
# 2. 构建岛屿全部人物片段 → island_{morning,noon,night}.blend
blender -b blender/gongshengdao_v4_anim.blend -P blender/island_final/build_clips.py
# 3. 渲染与合成（Windows 上用 winpkg/*.bat）
blender -b island_night.blend -P scripts/render_island.py -- all
blender -b -P scripts/compose_island.py -- night
```

## 不在仓库里的文件
- 人物模型（`blender/characters/`）：伊蕾娜出自《魔女之旅》（白石定规 / SB Creative），仅用于非商业课程演示，不随仓库分发。
- Mixamo 动作 FBX（`动作/`）：从 mixamo.com 下载，文件名见 `docs/04_Harness/开发规范.md`。
- .blend、渲染帧、视频、压缩包：体积大，由脚本生成。
