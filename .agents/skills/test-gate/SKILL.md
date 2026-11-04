---
name: test-gate
description: >
  质量门禁专属 Skill。对期次执行结果做七检查判定（结构完整性 / AC 覆盖 / 通过率阈值 / 缺陷阻塞 等），
  输出放行或拦截结论，error 级全部通过方可放行。
  参数提取与前置校验（期次存在性、执行结果资产、阈值 --threshold 可选）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  门禁拦截后必须修复全部 error 再重跑，不得跳过门禁推进后续环节。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数，收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户门禁结论（放行 / 拦截 + 检查项明细）
- 其他标记 → 参照 test-ask 的全集处理

## 门禁铁律

- 放行唯一依据：error 级检查全部通过；warning 级列出但不拦截
- 拦截后：向用户列明全部 error → 修复 → 重跑 gate，禁止跳过
