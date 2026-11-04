---
name: test-export
description: >
  测试资产导出专属 Skill。覆盖 spectest export：将用例/报告/矩阵导出为外部格式
  （MD/HTML/JSON 等）供分享或归档。
  参数提取与前置校验（期次存在性、导出范围与格式）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数（期次 / 范围 / 格式），收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户导出文件路径
- 其他标记 → 参照 test-ask 的全集处理
