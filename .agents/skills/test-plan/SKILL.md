---
name: test-plan
description: >
  测试计划专属 Skill。基于期次的规格源（020-specs 或 --spec-dir 自备目录）制定测试计划：
  范围圈定、风险识别、优先级分级、执行策略。
  参数提取与前置校验（期次存在性、规格源检测、目标 --goal 可选）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示（参数说明 + 使用示例）。
  计划是后续 gen 的范围依据，SKELETON 空骨架必须在计划中标记为「规格待补齐」。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数（期次名 / 目标），收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户计划落盘位置与覆盖范围摘要
- 其他标记 → 参照 test-ask 的全集处理

## 计划要点（引擎输出的补充要求）

- 计划必须区分三层执行面：静态验证 / 契约执行 / 框架执行，各面标注可执行范围
- 规格骨架报缺（<!-- SPEC-SKELETON --> 或 AC 缺失）不得脑补用例范围，标「规格待补齐」并退回
