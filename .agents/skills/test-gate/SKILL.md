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

## 修复→回归循环剧本（v0.9.4+，门禁拦截必执行）

gate 失败输出带 `[SPECTEST_FIX_LOOP]` 标记，宿主 AI 必须按剧本循环，不得停在「测试失败」报告上：

1. 【定位】读失败检查项 details 清单，确定失败用例/缺陷归属的 Task
2. 【回修】回 SpecCore 侧修复：`speccore task new -t bugfix --feature <功能单元> <修复描述>` → analyze/execute → pr
3. 【回归】回 SpecTest 侧：`spectest regress -i <期次> --task <Task-ID>`（失败用例定向回归）或全量 `spectest run -i <期次> --pipeline`
4. 【再门禁】重新 `spectest gate -i <期次>` 判定
5. 【循环】仍有 error 重复 2→4；达到修复轮数上限（默认 3，交接清单 max_fix_rounds）后，把剩余失败清单汇报用户（`spectest bug list` 遗留缺陷），不得无限循环
