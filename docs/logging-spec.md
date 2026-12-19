# 日志规范

## 1. 文件落地与滚动

- **目录**：`<data_dir>/logs/`
- **文件名**：`app-YYYY-MM-DD.log`
- **滚动策略**：单文件 ≥ 50 MB 滚动为 `.1.log`，保留 7 天。
- **编码与上限**：UTF-8（无 BOM），LF 换行，单行兜底上限 64 KB（超长截断并标注丢弃字节数）。

## 2. 行格式

```text
[HH:mm:ss.SSS] [LEVEL] [tag] 中文消息 | key=value key=value ... | 耗时 Xms
```

- `LEVEL`：固定宽度 `TRCE / DEBG / INFO / WARN / ERRO`。
- `message`：使用简明中文动词短语，不把变量拼进消息正文。
- 请求/响应 body 如需展开，可另起一行使用 4 空格缩进 `↳ body:`。

## 3. 常用 Tag

| Tag | 来源 | 用途 |
| --- | --- | --- |
| `lcu.http` | Rust `shaco::rest` | LCU REST 请求与响应 |
| `lcu.ws` | Rust `lcu::listener` | LCU WebSocket 连接、订阅与重连 |
| `lcu.cmd` | Rust `lcu.rs` | Tauri 命令桥 |
| `lcu.auth` | Rust `process_info.rs` | 进程参数与鉴权解析 |
| `lcu.keyboard` | Rust `global_key.rs` | 全局热键监听 |
| `lcu.history` / `lcu.sgp` / `lcu.token` | 前端 `src/lcu/` | 战绩查询、SGP 与 entitlements token |
| `ingame.live` / `ingame.events` | Rust `shaco::ingame` | Live Client Data 接口与事件 |
| `db.cache` | Rust `database/` + 前端 `databaseCache.ts` | PostgreSQL 读写与缓存生命周期 |
| `recent.analysis` / `recent.analysis.moderation` | 前端 `recentAnalytics.ts` / `analysisSources.ts` | 近期分析与举报刷新 |
| `recent.merge` | 前端 `historyData.ts` | `gameId` 合并冲突 |
| `match.detail` | 前端 `matchDetails.ts` | 单局详情组装 |
| `home.history` | 前端 `baseMatch.ts` | 首页战绩分页与增量同步 |
| `background.*` / `gameFlow.*` | 前端 `src/background/` | 后台引导、客户端探测与窗口调度 |
| `window.error` / `unhandled.promise` | 前端 `logger.ts` | 未捕获异常兜底 |

## 4. 字段与脱敏规则

- 统一使用 `snake_case`（如 `mode_key`、`body_bytes`）。
- **禁止落盘敏感凭证**：LCU Token、SGP entitlements token 仅记录长度、状态码与耗时。
- 生产环境对 `puuid` 截尾展示（`…ab12cd34`）。
- 请求类 INFO 日志应附带 `purpose` 说明调用意图；耗时统一放在行尾 `| 耗时 Xms`。

## 5. 日志级别与调整

- 后端通过 `RUST_LOG` 控制（如 `info,lcu.http=debug`）。
- 前端通过 `setLogLevel("debug")` 调整。

## 6. 常用排查命令

```bash
grep -E '\[(WARN|ERRO)\]' app-YYYY-MM-DD.log      # 查看警告与错误
grep '\[lcu.ws\]' app-YYYY-MM-DD.log               # 排查 WebSocket 重连
grep -E '耗时 [0-9]{4,}ms' app-YYYY-MM-DD.log      # 定位慢请求（>=1s）
grep '\[db.cache\]' app-YYYY-MM-DD.log             # 排查数据库读写与迁移
```
