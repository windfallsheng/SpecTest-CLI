---
name: test-report
description: >
  测试报告专属 Skill。覆盖 spectest report（期次执行报告）、spectest summary（汇总概览）、
  spectest trend（跨期次趋势）。报告族输出测试资产的可视化事实。
  参数提取与前置校验（期次存在性、执行结果资产）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数，收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户报告落盘位置与核心数据摘要
- 其他标记 → 参照 test-ask 的全集处理

## 报告呈现要点

- report：单期次全量（通过率 / 缺陷 / 覆盖）；summary：多期次汇总对比；trend：质量趋势曲线
- 数据必须来自执行事实（矩阵 / 缺陷账本），不得估算
