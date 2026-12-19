# 架构验收与复验指南

本文记录项目验证基准、关键验收指标及本地复验命令。

## 1. 当前验证结果（2026-12-19）

在本次业务逻辑、SQL 完整性与性能优化提交（`9fea061`、`15d79ba`、`b8bdd92`、`b88095e`）后，已通过以下验证：

| 验证项 | 命令 | 结果 |
| --- | --- | --- |
| Node 单元测试（含新增组队评分与滑动窗口松弛用例） | `pnpm test` | 69 passed / 0 failed |
| Rust 单元测试 | `cargo test --manifest-path src-tauri/Cargo.toml` | 12 passed / 0 failed / 2 ignored |
| TypeScript 全量类型检查 | `pnpm exec vue-tsc --noEmit` | 0 错误 |
| 前端生产构建 | `pnpm run build` | 构建通过 |

> 注：2 项默认 ignored 的 Rust 测试分别为临时 PostgreSQL 鉴权/重连验证和本地图片目录大容量写入基准，需按需显式执行。

## 2. 历史性能基线（参考）

以下数据来自早期架构重整验收（42,794 场本机库、i7-10700K、WebView2 158、PostgreSQL 18.4），用于对照后续变更趋势：

### 查询与索引（Schema v6）
| 实验场景 | 优化前 | 优化后 |
| --- | ---: | ---: |
| 空输入最近玩家（临时表实验，中位数） | 71.697 ms | 0.328 ms |
| 批量插入 1,000 条 | 10.116 ms | 13.806 ms |

### 图片缓存增量记账
2,000 个 128 字节预置文件重复写入 20 次：每次全量盘点耗时 491 ms，增量记账耗时 142 ms。

### 启动基准（隐藏窗口 DOM 就绪口径）
| WebView2 用户目录 | 首屏可用 P50 / P95（延后创建后台） | 首屏可用 P50 / P95（同时创建后台） |
| --- | ---: | ---: |
| 每次新建 | 2343.5 / 2615 ms | 3682.5 / 4696 ms |
| 复用已有 | 1836.5 / 2190 ms | 3125 / 3843 ms |

## 3. 复验命令

在仓库根目录执行：

```powershell
# 单元测试、类型检查与构建
pnpm test
pnpm exec vue-tsc --noEmit
pnpm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets

# 组队分析诊断基准
pnpm run bench:party

# 离线 UI 端到端验收（需 Python Playwright + 本机 Edge）
python scripts/verify-desktop-ui.py

# 重新录制 README 动态 GIF 截图（需 Playwright + Pillow + 本机 Edge）
python scripts/capture-readme-gifs.py

# 可选：大容量图片缓存基准与冷启动基准
cargo test --manifest-path src-tauri/Cargo.toml large_directory_write_cost -- --ignored --nocapture
python scripts/benchmark-startup.py --samples 10
```
