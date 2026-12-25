<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/logo-dark.svg">
    <img src="docs/media/logo-light.svg" alt="共生岛的标志：小岛上一棵松树、一间小屋，天上有月牙和星星" width="180">
  </picture>
</p>

<h1 align="center">共生岛</h1>

<p align="center">
  <strong>课表驱动的大学生桌面日程，和一位住在你桌面上的 AI 人物。</strong>
</p>

<p align="center">
  <a href="evidence/release/验收总表.md"><img alt="验收规约 38/38" src="https://img.shields.io/badge/%E9%AA%8C%E6%94%B6%E8%A7%84%E7%BA%A6-38%2F38-2ea44f"></a>
  <img alt="Windows 11 24H2" src="https://img.shields.io/badge/Windows%2011-24H2-0078d4">
  <img alt="Electron 45" src="https://img.shields.io/badge/Electron-45-47848f">
  <img alt="Python 3.9+" src="https://img.shields.io/badge/python-3.9%2B-3776ab">
  <a href="LICENSE"><img alt="MIT 许可" src="https://img.shields.io/badge/license-MIT-97ca00"></a>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#能做什么">能做什么</a> ·
  <a href="#技术栈">技术栈</a> ·
  <a href="#目录">目录</a> ·
  <a href="docs/">文档</a>
</p>

---

<!-- 宣传片：GitHub 附件地址，单独占一行才会显示成播放器（上限 10 MB） -->

https://github.com/user-attachments/assets/46f990fb-9be4-4f7e-a285-1394d0c6b709

<p align="center"><sub>90 秒宣传片。课表、任务和聊天回复是演示内容；人物伊蕾娜出自《魔女之旅》（白石定规 / SB Creative），非商业课程演示。</sub></p>

共生岛把**课表、待办和 AI 聊天**放进一座**会随早 / 午 / 夜变化的桌面小岛**，人物伊蕾娜按你的日程在岛上生活：

- **课表拍照就能导入。** 截图或斜拍的照片都行，本地 OCR 识别、自动校正透视，拿不准的格子标出来让你核对。
- **待办自己排进空闲时间。** 按截止优先自动排程；计划有变先给方案，你点了确认才会改。
- **她和你同一个作息。** 你上课，她去魔法教室听课；你写作业，她在木屋书桌前写；勾掉一项，她比你还高兴。
- **数据留在本机。** 课表、待办、聊天记录和记忆都存在本机 SQLite，聊天时只把当次需要的文字发给模型；断网时课表和待办照常可用。

这是一个课程项目，目标平台是 Windows 11。

## 快速开始
需要 Node 24、Python 3.9 以上。
```bash
npm install
python3 -m venv .venv && .venv/bin/pip install -r services/ocr/requirements.txt   # 课表识别要用，约 300 MB
npm run dev          # 开发模式
npm test             # 全部测试
npm run typecheck    # 类型检查
npm run smoke        # 构建后真的启动一遍，逐项检查
```
没装 `.venv` 时应用照样能用，只是课表导入会提示缺依赖。模型密钥在应用的 设置 → 模型密钥 里填。功能开发的约定见根目录 [`CLAUDE.md`](CLAUDE.md)。

## 能做什么
- **课表**：截图或手机照片导入（本地 OCR 切格识别，拍照自动透视校正，可选通义千问核验），核对页标出拿不准的格子；周次、单双周、节次、学期教学周自动推算；停课 / 改时间 / 改教室 / 补课用调课记录叠加，可逐条撤销。
- **今日待办**：作业、每日必做、可调整活动三类任务，按截止优先在空闲时段里自动排程；插入临时活动先给重排方案，确认才生效；截止风险、阶段开始、超时问进度的提醒。
- **AI 聊天**：DeepSeek 为主、通义千问为备，断了自动切换，都不可用时离线回复、日程照常可用；聊天里能加任务、记进度、报调课（改动类都出确认卡片）；记住你提过的计划并到期主动跟进；伊蕾娜和 Alice 老师两个人物。
- **桌面**：嵌在壁纸层（桌面图标在画面上面），预渲染视频按日程在三个场景之间切换；被挡住、全屏、锁屏时暂停，电池供电时静态；桌面卡片显示今日课程和待办，睡觉时换成晚安卡；点人物可以直接聊天。
- **隐私**：课表、待办、聊天记录、记忆都只存在本机 SQLite；发往云端的只有当次对话需要的文字（打开「AI 核验」并同意后，才会上传导入的那张课表图）。密钥用系统加密存储，不进日志。

## 当前进度（2026-12-22）
| 部分 | 状态 |
|---|---|
| 需求、验收规约、ADR-001～011、Harness、计划与任务 | ✅ `docs/` |
| 美术：岛屿（早 / 午 / 夜）、魔法教室、木屋室内三个场景，人物重定向、斗篷物理、预渲染与透明 WebM 合成 | ✅ 全部渲染完成 |
| 功能分支 1–14：骨架、课表、调课、排程、待办、重排确认、提醒、课表导入、聊天、工具调用、记忆与主动消息、桌面窗口、播放器、一天的场景串联 | ✅ 已合并；1–11 号 12-16 在 Windows 11 上补跑通过（类型检查、全部测试、启动检查 19/19），12–14 号在 Windows 11 壁纸层实机验收通过 |
| 15 号 `feat/release`：Windows 安装包、首次启动向导、验收记录导出、全部规约收尾 | ✅ 已合并（12-21）。Windows 11 实机：安装包打包 → 安装 → 启动检查 19/19 → 卸载；联网聊天、主模型失效切换、抓包（应用只连两家模型；另有一次 Chromium 首次启动下载拼写字典，0 上传，单列）、拔网线断网、锁屏 / 全屏暂停、真实鼠标完整演示「导入课表 → 勾选待办 → 人物欢呼」都通过；资源管理器重启的崩溃已修好。验收规约 38 条全部 ✅（范围的调整见 ADR-011：只支持 Windows 11 24H2、岛屿穿模复核删除、没测过的不算在范围里），见 [`evidence/release/验收总表.md`](evidence/release/验收总表.md) |
| 项目报告 | ✅ 12-22 写完：[`docs/06_报告/共生岛项目报告.docx`](docs/06_报告/共生岛项目报告.docx) |

每条验收标准的结论和证据见 [`docs/02_规约/验收规约.md`](docs/02_规约/验收规约.md)，证据文件在 `evidence/`（索引 [`evidence/README.md`](evidence/README.md)），分支和任务进度见 [`docs/05_Global_Plan_Tasks/`](docs/05_Global_Plan_Tasks/)。

## 技术栈
- 桌面应用：Electron 45 + Vue 3 + TypeScript（electron-vite），Node 24 自带的 `node:sqlite`，Win32 调用用 koffi
- 识别服务：Python（OpenCV 切格 + RapidOCR / ONNX Runtime；记忆向量用本地 bge-small-zh-v1.5），标准输入输出上的 JSON Lines 通信，安装包里用 PyInstaller 打成独立程序
- 模型：DeepSeek / 通义千问（OpenAI 兼容接口，流式）
- 美术：Blender 5.2 全脚本化（无界面运行），EEVEE 预渲染，人物层透明 VP9 WebM
- 测试：Vitest + Python unittest + 真的启动应用的 smoke（20 项）+ 各分支的证据脚本

## 目录
```
app/              桌面应用：main/ 主进程（数据库、识别服务桥、排程、提醒、聊天、桌面窗口、播放器）、
                  preload/、renderer/ Vue 3 页面、shared/ 主进程和页面共用的纯逻辑
services/ocr/     Python 识别服务（课表识别、向量化）
tests/            Vitest 测试与夹具（合成课表图，没有真实信息）
scripts/          证据脚本、smoke、打包脚本；scripts/win/ 是 Windows 上测试和打安装包的批处理
electron-builder.yml、build/   Windows 安装包配置、应用图标
docs/             需求、验收规约、ADR、Harness（各模块接入说明）、计划与任务、项目报告；目录的细说明见 docs/项目目录.md
blender/          Blender 5.2 脚本：岛屿、魔法教室、木屋室内的场景、片段构建、渲染与合成
evidence/         评测证据：测试结果、准确率、抓包、实机验收数据、检查图
```

## 打 Windows 安装包
在 Windows 上做（需要 Node 24 LTS、Python 3.13）：在 Mac 上 `node scripts/pack-src.mjs` 打源码包，拷到 Windows 解压后依次双击 `0-setup.bat`（装依赖）→ `1-verify.bat`（跑全部测试）→ `2-build.bat`（打识别服务、自检、打安装包、用打好的程序再跑一遍 smoke）→ `3-collect.bat`（把结果打包传回）。说明见 [`scripts/win/README-windows.txt`](scripts/win/README-windows.txt)。安装包不签名，不带视频；视频目录在应用的 设置 → 资源目录 里选。

## 运行美术流水线（Blender 5.2）
```bash
# 1. 生成动画工程（场景 + 人物 + 待机循环）
blender -b -P blender/build_anim_v4.py
# 2. 构建岛屿全部人物片段 → island_{morning,noon,night}.blend
blender -b blender/gongshengdao_v4_anim.blend -P blender/island_final/build_clips.py
# 3. 渲染与合成（Windows 上用 winpkg/*.bat）
blender -b island_night.blend -P scripts/render_island.py -- all
blender -b -P scripts/compose_island.py -- night
```
魔法教室、木屋室内见 `blender/classroom_anim/`、`blender/cabin_interior/` 和 `docs/04_Harness/` 里的交接文档。

## 不在仓库里的文件
- 人物模型、头像、渲染视频、安装包、Windows 实机测试的截图和录屏：伊蕾娜出自《魔女之旅》（白石定规 / SB Creative），本项目只用于非商业课程演示，这些都不随仓库分发、不公开发布，唯一的例外是本页开头的 90 秒宣传片（压缩版，片尾写明了人物出处和非商业用途）。仓库里带人物的只有美术检查图（`evidence/` 里的抽帧、联系表、对比图）、首页的夜景静帧和 Mac 上的应用截图，随仓库公开；怎么分见 `docs/04_Harness/AI操作约定.md` 第 5 节。
- Mixamo 动作 FBX：从 mixamo.com 下载，文件名见 `docs/04_Harness/开发规范.md`。
- 记忆向量模型 bge-small-zh-v1.5：`services/ocr/tools/fetch_embed_model.py` 下载到 `.models/`。
- .blend、渲染帧、压缩包：体积大，由脚本生成。

## 许可
本仓库里自己写的代码和文档按 [MIT 许可](LICENSE) 发布。下面这些不在许可范围内：
- 带人物的图片和视频：本页开头的宣传片、`evidence/` 里的美术检查图（抽帧、联系表、对比图）和应用截图、首页夜景静帧 `app/renderer/src/assets/island_night.jpg`。伊蕾娜的形象归《魔女之旅》原作者（白石定规 / SB Creative），老师的模型归其原作者，这些图和视频只用于非商业课程演示，不能另作他用。
- 人设卡里伊蕾娜的名字和设定（`app/shared/chat/persona.ts`）：代码按 MIT，人物本身归原作者。
- 第三方依赖按各自的许可。
