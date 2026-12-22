# Windows 安装包：打包、安装、卸载（更新包 1754，2026-12-16）

Windows 11 x64 测试机上从源码打包（electron-builder NSIS，未签名；识别服务 PyInstaller 带 RapidOCR 模型，bge 模型由 electron-builder 另带；安装包不带视频），
装到自选目录再卸载。安装包本身（约 263 MB）和带人物的截图、演示录像在 GitHub 的草稿发布里，不进仓库。

| 文件 | 内容 |
|---|---|
| `status.txt`、`test-status.txt` | 识别服务打包、安装包打包、类型检查、Vitest 的退出码，都是 0 |
| `installer.json` | 安装包文件名、大小、SHA-256 |
| `install.json` | 静默安装到自选目录：退出码 0，卸载项、桌面和开始菜单快捷方式都在，装上的程序与打包目录逐字节一致（`app.asar` 也一致） |
| `smoke_win32_package.json` | **装好的程序**启动检查 19/19：窗口、数据库 10 个迁移、识别服务（打包的 Python）、课表、调课、排程、待办、重排、提醒、课表导入、聊天、记忆、桌面窗口、事件、日志、首次启动向导等 |
| `smoke_win32_source.json` | 源码版同样 19/19 |
| `ocr-selftest.json` | 打包的识别服务自检：依赖齐全；3 张测试课表（有线、拍照、无边框）的格数、行数和 Mac 上完全一样；bge 向量模型可用 |
| `notification-os.json` | 系统通知用 AppUserModelID `cn.gongshengdao.app` 发出，Windows 通知记录里能查到 |
| `uninstall.json` | 卸载：退出码 0，程序、卸载项、快捷方式都清掉 |

之后 12-18 / 12-21 的联网、实机、断网验收用的是更新包 1005 在同一台机器上打出的版本（见同目录下其他几份）。
另一台电脑（朋友的 Windows 11）据用户转述安装后使用正常，没有留下记录。
