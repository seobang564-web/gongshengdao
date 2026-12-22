# ADR-009 SQLite 访问方式：用 Node 自带的 node:sqlite
- 状态：已接受（Mac 上已验证；2026-12-16 Windows 11 安装版的启动检查里数据库 10 个迁移都通过，`evidence/release/windows_20261216_install/`）
- 日期：2026-11-30

## 背景
ADR-001 定了数据存 SQLite，没定用哪个库。应用骨架（1 号分支）要先把这件事定下来，后面的课表、任务、聊天、记忆都建在它上面。约束：
- 主进程里同步读写（排程、查课都是毫秒级的小查询，同步写法最简单）；
- 测试用 Vitest 跑在系统的 Node 上，应用跑在 Electron 自带的 Node 上，两边要能用同一份代码；
- 最后要在 Windows 上打包（15 号分支），开发机是 Mac。

## 调研 / 备选方案
| 方案 | 优点 | 问题 |
|---|---|---|
| better-sqlite3 | 最常用，同步接口，资料多 | 原生模块：要按 Electron 的版本重新编译，和系统 Node 用的不是同一份二进制——测试和应用来回切要反复重编，或者让测试也跑在 Electron 里；Windows 打包多一道原生模块的坑 |
| sql.js（WASM） | 不用编译 | 整个库在内存里，要自己定时写盘，异常退出会丢数据 |
| **node:sqlite**（Node 自带） | 不用装、不用编译；同步接口；系统 Node 和 Electron 里是同一套 | 比较新；接口比 better-sqlite3 少（没有现成的事务辅助函数、自定义函数等） |

验证（2026-11-30，记录在 `evidence/app_scaffold/`）：
- 本机 Node 24.22.3：`node:sqlite` 可用，SQLite 3.54.1；
- Electron 45.5.0（自带 Node 24.22.3）：主进程里可用，`STRICT`、`WITHOUT ROWID`、WAL 都正常；
- 同一套迁移和读写代码，Vitest 里（17 个数据库测试）和 Electron 里（smoke 的 db 检查）都通过。

## 决策
用 `node:sqlite`。全项目只有 `app/main/db/db.ts` 直接引用它，其他地方都用这个文件导出的 `Db` 接口（`exec` / `run` / `get` / `all` / `transaction` / `version`，6 号分支加了 `peek`：在保存点里试算、一定回滚）。缺的事务辅助自己补在这一层。

迁移：`app/main/db/migrations/` 下按编号的 `.sql` 文件，版本号记在 `PRAGMA user_version`，每个迁移一个事务。

## 后果
- 不需要 `electron-rebuild`，`npm install` 完就能跑；打包时没有要编译的原生模块（后来 ADR-008 加的 koffi 是预编译好的 `.node`，放进 `asarUnpack` 就行，也不用编译）。
- Electron 的最低版本被它钉住了：要带 `node:sqlite` 的 Node（22.5 以上），降级 Electron 前要先确认。
- 如果以后遇到 `node:sqlite` 做不了的事（比如要加载向量检索扩展），换成 better-sqlite3 只改 `db.ts` 一个文件；`Db` 接口就是为这个留的。
- 对 11 号分支的建议：记忆检索按「向量存成 BLOB，取出来在程序里算相似度」做（记忆条数是百这个量级），就不依赖 SQLite 扩展；具体到那个分支再定。（11 号就是这么做的：512 维 float32 存 BLOB，检索在主进程内存里算。）
