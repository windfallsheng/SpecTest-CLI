---
name: test-regress
description: >
  回归测试与影响分析专属 Skill。覆盖 spectest regress（按任务/变更范围回归执行）与
  spectest impact（变更影响范围分析：识别需同步重跑的关联套件）。
  参数提取与前置校验（任务存在性、变更范围）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  典型使用次序：先 impact 圈定影响面，再 regress 定向回归。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数（任务号 / 变更范围），收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户影响面与回归结果摘要
- 其他标记 → 参照 test-ask 的全集处理

## 回归指引

- impact 输出关联套件清单 → 与用户确认回归范围后执行 regress
- 回归失败即视为变更引入风险，失败证据关联 bug 回流通道

## 修复→回归循环规则（v0.9.4+）

regress 出现失败用例时输出 `[SPECTEST_FIX_LOOP]` 标记，宿主 AI 必须执行修复循环，不得停在失败报告上：

1. 回 SpecCore 侧修复：`speccore task new -t bugfix --feature <功能单元> <修复描述>` → analyze/execute → pr
2. 再回归：`spectest regress -i <期次> --task <Task-ID>`（失败用例定向重测）
3. 复测通过后跑 `spectest gate -i <期次>` 复核；仍有失败重复 1→2，最多 3 轮（max_fix_rounds，交接清单声明）
4. 达到轮数上限仍失败：`spectest bug list` 汇报遗留缺陷清单，不得无限循环
