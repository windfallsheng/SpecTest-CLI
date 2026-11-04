---
name: test-bug
description: >
  缺陷管理专属 Skill。覆盖 spectest bug 主命令（记录缺陷，关联用例 id）与子命令
  bug list（查询）/ bug close（关闭）。缺陷是失败用例的正式回流通道。
  参数提取与前置校验（caseId/title 必填、bugId 有效性、状态过滤）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示（参数说明 + 使用示例）。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数（caseId / title / bugId），收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户缺陷记录结果
- 其他标记 → 参照 test-ask 的全集处理

## 缺陷记录要点

- 必须关联用例 id（--case-id），失败证据（日志/截图路径）写入描述
- 记录后告知用户缺陷编号，供修复后 close 使用
