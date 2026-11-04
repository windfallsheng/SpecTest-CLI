---
name: test-verify
description: >
  测试验证专属 Skill。对已执行结果做验证判定（冒烟级快速验证 / 回归级全量验证），
  输出验证结论与未通过清单。
  参数提取与前置校验（期次存在性、执行结果资产）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  验证结论是 gate 门禁与归档收尾的事实依据。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数，收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户验证结论与未通过清单
- 其他标记 → 参照 test-ask 的全集处理

## 验证结论的呈现

- 通过 / 未通过 / 跳过三类分列；跳过须有理由（环境限制 / 数据不可构造等）
- 未通过项关联用例 id 与失败证据（日志/截图路径），供 bug 回流使用
