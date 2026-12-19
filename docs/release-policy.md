# 发布规则

GitHub Release 只发布包含有实际用户价值的代码版本。日常代码同步不会自动覆盖当前 Release；版本号递增是提交发布的明确标记。

## 是否需要发版

| 决策 | 改动范围 | 版本递增 |
| --- | --- | --- |
| 不发版 | 仅文档、测试、格式、内部重构、开发工具或 CI 调整，且不改变用户可见行为 | 不变 |
| Patch | 修复缺陷；改善稳定性、性能或兼容性；修复影响用户安装或运行的问题；安全修复 | `3.27.1615` → `3.27.1616` |
| Minor | 增加向后兼容的用户功能或重要工作流能力 | `3.27.1615` → `3.28.0` |
| Major | 删除或改变现有功能契约、造成不兼容，或要求用户处理不兼容的数据/配置迁移 | `3.27.1615` → `4.0.0` |

如果一个改动包含多个类别，按最高影响级别递增。安全修复可按风险选择 Patch 或 Major；高风险问题应优先发布修复，不因等待其他功能而延迟。

## 版本与触发规则

1. 发版提交必须同时更新 `package.json` 的 `version` 和 `src-tauri/tauri.conf.json` 的 `version`，两处值必须完全一致。
2. 版本采用三段数字 `MAJOR.MINOR.PATCH`。新版本必须高于 GitHub 当前最新的正式 Release；版本号回退会让发布检查失败。
3. CNB 将 `main` 同步到 GitHub 后，发布检查会比较代码版本与最新 Release。版本相同则跳过打包；版本递增则自动构建 Windows x64 安装包，并创建 `v<version>` Release。
4. 提交标题使用清楚的 Conventional Commit 类型，例如 `fix:`、`feat:`、`perf:`、`security:`、`docs:`、`test:`、`refactor:` 或 `chore:`。破坏性改动在提交说明中标注 `BREAKING CHANGE:`，并按 Major 递增。
5. 匹配版本的 `v*` 标签推送会触发发版。GitHub Actions 页面手动运行工作流会强制重建所选 `main` 版本或匹配版本标签，用于重发失败或损坏的安装包；正常发版不需要手动触发。

Release 使用 Tauri Action 生成发布说明并附加 `.msi`、NSIS `.exe` 安装包。构建失败时，Release 不应视为已完成；修复构建问题后，在保持版本号不变的情况下手动重跑工作流即可重试。

## 执行清单

- [ ] 改动符合 Patch、Minor 或 Major 的发版条件。
- [ ] 按最高影响级别递增版本号。
- [ ] `package.json` 与 `src-tauri/tauri.conf.json` 的版本一致。
- [ ] 提交标题和说明准确概括用户可见变化；必要时注明破坏性改动。
- [ ] CNB 同步后确认 GitHub Actions 构建成功，且 Release 包含 `.msi` 与 `.exe`。
