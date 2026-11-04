---
name: test-config
description: >
  测试配置管理专属 Skill。覆盖 spectest config（set / get / 查看）：
  门禁阈值、执行策略、视觉模型等配置项的读写。
  参数提取与前置校验（key/value 完整性、key 合法性）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示（参数说明 + 使用示例）。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数（key / value），收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户配置变更结果
- 其他标记 → 参照 test-ask 的全集处理

## 配置变更要点

- set 后向用户确认生效项（如 gate.coverageThreshold 85）
- 非法 key 报缺报错，不脑补近似 key
