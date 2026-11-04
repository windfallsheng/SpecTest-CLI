---
name: test-archive
description: >
  测试归档收尾专属 Skill。覆盖 spectest archive：期次完成后归档用例资产、执行事实与报告，
  冻结数据供追溯。
  参数提取与前置校验（期次存在性、门禁结论）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  归档前置建议：gate 放行或用户明确授权；未过门禁的期次归档须用户确认。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数，收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户归档完成与归档位置
- 其他标记 → 参照 test-ask 的全集处理

## 归档要点

- 归档前向用户汇报：期次 / 通过率 / 缺陷残留 / 门禁结论
- 归档冻结的数据不可再改，追溯引用归档路径
