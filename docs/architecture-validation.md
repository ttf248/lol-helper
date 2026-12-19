# 架构验收与复验指南

本文记录项目验证基准、关键验收指标及本地复验命令。

## 1. 本地验证结果（2026-12-20）

| 验证项 | 结果 |
| --- | --- |
| Node 单元测试 | 87 项通过 |
| Rust 库测试 | 默认 12 项通过，隔离环境含 4 项默认跳过的测试共 16 项通过 |
| Vue 类型检查与生产构建 | 均通过 |
| Edge 离线验收 | 主窗口宽 960–1920，复盘宽 900–1440。覆盖装备栏、离线恢复、切换账号、第 20 场抽屉、关系图与连续切换 10 次后显示最新阵容 |

### 组队计算

Node 合成数据，每人 500 场，共 10 人。更新时仅为第一位玩家增加一场。优化前为单次记录，优化后为 5 次独立运行的各指标中位数，单位为毫秒。此处只计分析函数，未计 IPC、Worker 传输和绘制。

| 场景 | 初次分析（前 → 后） | 新增一场（前 → 后） | 举报叠加（后） |
| --- | ---: | ---: | ---: |
| 500 场共享对局 | 467.71 → 157.72 | 330.53 → 57.24 | 0.66 |
| 5000 场，每场均含十名目标玩家 | 2877.43 → 212.08 | 3709.86 → 120.04 | 0.20 |
| 5000 场，每场仅含一名目标玩家 | 1295.57 → 125.69 | 2272.60 → 43.22 | 0.04 |

密集场景的新增一场耗时 86.56–145.60 毫秒。虽然按对局复用身份和成员归属，仍需重新汇总候选组合，尚未稳定达到 100 毫秒。CI 的 3000 毫秒上限用于捕捉严重回退。真实 LCU、SGP 数据和原生 WebView 长时内存占用仍需实机验证。

### 阵容读取

离线复盘样例中，原有十次个人历史读取和两次队伍读取合并为一次 `get_cached_roster_history`，会话与单局详情仍独立读取。临时 PostgreSQL 17.12 使用 5000 场合成对局和 50000 行参与者数据。排序后按局聚合使一次 `EXPLAIN ANALYZE` 的执行时间从 555.385 毫秒降至 182.391 毫秒，临时写入从 532 块降至 0 块。生产库的索引、数据分布和缓存状态可能不同。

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

# Windows 隔离测试。传入本机 PostgreSQL 工具目录，脚本创建临时集群并在测试结束后关闭和清理
python scripts/verify-qa-db.py "C:\Program Files\PostgreSQL\17\bin"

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
