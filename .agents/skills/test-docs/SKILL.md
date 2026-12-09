---
name: test-docs
description: >
  基线测试文档集专属 Skill（v0.9.0+）。覆盖 spectest docs（五份基线文档：测试策略总纲 STRATEGY.md /
  跨端业务流程测试地图 FLOW_MAP.md / 回归冒烟集名单 SMOKE_SET.md / 非功能测试基线 NFR_BASELINE.md /
  测试数据依赖图 DATA_DEPENDENCY.md）。SMOKE_SET 为纯确定性产物（CLI 扫 GLOBAL/cases 的 priority=high 用例汇总）；
  其余四份骨架含 ⚙️ 事实注入节 + ✍️ AI 填写区，生成后输出 [SPECTEST_PROMPT] 以 exitCode 10 退出，
  宿主 AI 逐份填写（清除 > TODO 占位）后 spectest docs --apply 校验完成度。
  参数提取与前置校验由 spectest ask 引擎执行；参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_PROMPT]` → **AI 接力协议**：按提示逐份填写 GLOBAL/docs/ 下文档的 ✍️ AI 填写区（清除 `> TODO` 占位），完成后执行 `spectest docs --apply`
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数，收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户本步完成；下一步请在同一会话继续执行提示中的命令
- 其他标记 → 参照 test-ask 的全集处理

## AI 接力协议（docs 核心流程）

1. `spectest docs [-i <期次>] [--parts strategy,flows,smoke,nfr,data]` → 确定性提取（扫 GLOBAL/cases + fixtures + environments）→ 五份文档落盘 `.spectest/GLOBAL/docs/` → `[SPECTEST_PROMPT]` 以 exitCode 10 退出
2. 宿主 AI 逐份阅读「⚙️ 事实注入」节，按「✍️ AI 填写区」内的撰写要点填写：
   - STRATEGY.md：分端测试层次边界 / 各层执行频率 / 优先级判定标准 / 冒烟集范围
   - FLOW_MAP.md：跨端业务闭环场景（FLOW-xxx 编号：参与者端 / 触发点 / 步骤序列 / 数据流转 / 锚定用例）
   - NFR_BASELINE.md：性能指标目标值（RT/吞吐/并发）/ 安全基线 / 兼容性矩阵
   - DATA_DEPENDENCY.md：测试数据初始化顺序 / 清理策略 / mermaid 依赖图 / 占位变量传递链
3. `spectest docs --apply` → 校验 AI_FILL 区完成度（`> TODO` 占位未清 = 待填），exitCode 10 = 有文档待填
4. SMOKE_SET.md 为纯确定性汇总（P0 用例名单），无需填写；用例 priority 变更后重跑 `spectest docs --parts smoke` 刷新

## 铁律

- 报缺不脑补：用例资产为空时 SMOKE_SET 如实输出「无 P0 用例」提示，不虚构名单
- 事实注入节（⚙️）由 CLI 维护，AI 只填写 ✍️ AI 填写区，不修改事实数据
- 业务流场景必须锚定真实用例 caseId；无用例的步骤标「缺口」并列入待补清单，不编造锚点
