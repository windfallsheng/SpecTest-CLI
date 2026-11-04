---
name: test-ask
description: >
  SpecTest CLI 执行引擎。仅在用户明确要求通过 spectest 命令行工具执行测试相关操作时触发：
  - plan：测试计划；gen/api：用例生成；gap：覆盖缺口分析；run/contract-run：执行测试；
  - verify：测试验证；regress/impact：回归与影响分析；gate：质量门禁；visual-review：视觉审查；
  - bug：缺陷管理；report/summary/trend：报告；config/status/init/export/archive：管理与收尾。
  参数提取与前置校验（期次存在性、环境配置、参数完整性）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示（参数说明 + 使用示例）。
  以下情况明确不触发此 Skill（走正常 AI 对话）：解释测试概念、审查用例内容、讨论测试策略、
  排查用例执行细节、任何不涉及 spectest CLI 执行的请求。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理（全集）

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令，不要向用户复述命令文本
- `[SPECTEST_PROMPT]` → 将后续 Prompt 内容作为你的工作指令执行（AI 接力段，gen/api 特有，协议见 test-gen）
- `[SPECTEST_NEEDS_INFO]...[/SPECTEST_NEEDS_INFO]` → 用交互式提问向用户收集缺失参数，收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户本步完成；下一步请在同一会话继续执行提示中的命令，上下文紧张时才开新会话用 --resume 继续
- 其他 `[SPECTEST_*]` 标记 → 参照对应功能 skill（test-gen / test-run / test-visual）的协议处理

## 意图边界

- 用户句提到「test once / 一次跑完 / 端到端」→ 路由到 test-once
- 用户句只给功能描述（如「生成用例」「跑门禁」）→ 直接 ask 引擎路由
- 模糊意图（无 spectest/期次/用例/门禁等关键词）→ 先追问确认再做，不伪装理解
