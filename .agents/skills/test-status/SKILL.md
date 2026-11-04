---
name: test-status
description: >
  测试状态面板专属 Skill。覆盖 spectest status：展示当前期次的用例资产、执行状态、
  矩阵覆盖、缺陷账本等全局快照。
  参数提取与前置校验（期次存在性）由 spectest ask 引擎执行；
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
- `[SPECTEST_STEP_DONE]` → 告知用户状态快照要点
- 其他标记 → 参照 test-ask 的全集处理
