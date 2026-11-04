---
name: test-gap
description: >
  覆盖缺口分析专属 Skill。对期次单元 × 端矩阵做 AC 级覆盖比对，输出缺口清单（未覆盖 / 覆盖不充分 / 规格缺失）。
  参数提取与前置校验（期次存在性、矩阵与用例资产）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  缺口清单是补齐用例的输入，规格缺失类缺口应回流规格侧而非硬编用例。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数，收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户缺口清单落盘位置与缺口分级摘要
- 其他标记 → 参照 test-ask 的全集处理

## 缺口处理指引

- 未覆盖 AC → 走 test-gen 补齐用例
- 规格缺失（AC 本身不存在）→ 报缺退回，引导回流 SpecCore 规格侧
- 覆盖不充分（仅 happy 无边界/异常）→ 标注优先级供补用例参考
