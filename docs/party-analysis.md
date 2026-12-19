# 组队关系分析

本功能在没有官方组队 ID 的前提下，基于历史对局与近期窗口推断重复同队关系。**证据强度与关系强度均为可解释的启发式评分，不是经过真实标签校准的组队概率。**

## 1. 身份匹配与证据质量

- **身份优先级**：真实 Riot PUUID 优先；强身份冲突直接拒绝兜底；`summonerId` 次之；昵称保留完整 `#Tag`，无 Tag 旧昵称必须在整局内唯一匹配。
- **完整性分级**：已支持的 5v5 队列要求 10 个唯一身份、两队各 5 人（`100`/`200`）；其余情况标为 `partial`。
- **共享证据池**：同一 `gameId` 选取质量更高的版本；一份可靠的完整对局记录即可支持历史同队、交手与关系图统计。

## 2. 双通道判定口径

### 近期窗口通道（对局面板）
- 刷新最新摘要后，取各成员**当前模式**最近 4 场已结束对局 + 当前局；
- 要求窗口内共同同队至少 **3 次**，并通过 `requireWindowMembership` 逐成员确认比赛归属；
- 摘要未刷新、窗口不足 4 场或参与者缺失时明确标为“数据不足”。

### 历史关系通道
- **对局面板（`buildPartyGroupsStructure`）**：默认门槛封顶在 **3 场**（2 人需 2 场，3/4/5 人需 3 场），并提供两级 fallback：
  1. **连续同队松弛**：3 人及以上组合在任意连续 2 场共同对局之间，所有成员均无插队对局（通过滑动窗口扫描全部历史连排段）；
  2. **凝聚力兜底**：组合内每对成员历史同队次数均 ≥ 2。
- **单人历史页（`buildPlayerPartyGroups`）**：按 2/3/4/5 人至少共同同队 2/3/4/5 场判定，仅表示历史同队关系。
- **战绩详情页（`useMatchPartyAnalysis`）**：分析某局阵容时自动排除该 `gameId` 本身，避免把当前查看的对局计入历史场次与胜率。

排位模式包含队列 `420`、`440`；匹配模式包含 `400`、`430`、`490`。当前对局不参与胜率、活跃日期或历史频率计分。

## 3. 评分公式

### 关系强度（`stabilityScore`，0–100，不含胜负与举报）

```text
stabilityScore = round(
    40 × min(weightedGames / max(4, groupSize × 2), 1)
  + 20 × recent30dRatio × decay
  + 20 × min(0.5 × min(consecutivePrefix / 5, 1) + 0.5 × windowRatio, 1) × decay
  + 20 × min(minMemberFrequency / max(3, groupSize × 1.5), 1) × decay
)
```

- 衰减半衰期为 **30 天**，`decay = 2^(-ageDays / 30)`；
- `consecutivePrefix` 从最新一场观察对局开始，遇到第一场未同队立即停止；
- `windowRatio` 独立统计全部观察对局中的共同同队占比，避免单场路人把占比一并清零；
- `minMemberFrequency` 防止“4 黑 + 1 路人”中只出现 1–2 场的路人把整个 5 人组误判为高稳定车队。

### 证据强度（`confidenceScore`，0–100）

```text
confidenceScore = round(
    60 × min(historicalGames / 10, 1)
  + 20 × completeCoverage
  + 20 × identityCoverage
)
```

### 高胜率提示

仅作为独立附加提示，需同时满足：已结束共同场次 ≥ 10、胜率 ≥ 65%、且 **Wilson 95% 置信下界 > 50%**。举报与黑名单仅在 overlay 阶段独立叠加。

## 4. 展示与缓存约束

- 近期疑似关系优先展示；成员为真子集且证据完全相同的组合默认折叠，支持展开查看。
- 发布的快照 `Map`、对局对象与参与者数组视为不可变；增量更新必须创建新 `Map` 与新对象，供 `WeakMap` 复用未变化对局的归属与质量计算。
- `buildNetworkAnalysis` 单遍扫描每场证据，找出在场玩家（≤10）后更新对应边（≤45），避免 `O(P² × G)` 重复查表。
- `teamAnalysisCache` 按阵容、身份、英雄、队列、当前 `gameId` 与分钟时间桶缓存；举报刷新仅执行 overlay 叠加。

## 5. 验证与基准

```powershell
pnpm test:party        # 组队算法回归测试（含前缀/占比分离与滑动窗口松弛用例）
pnpm test              # 全量 Node 测试
pnpm exec vue-tsc --noEmit
pnpm run bench:party   # 10 人 × 500 场（500 / 5000 唯一对局）诊断基准
```
