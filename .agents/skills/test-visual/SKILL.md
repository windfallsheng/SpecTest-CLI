---
name: test-visual
description: >
  视觉回归审查专属 Skill。覆盖 spectest visual-review：对截图与设计稿/基线做视觉比对，
  可选接外部视觉模型（OpenAI 兼容）做语义审查。
  参数提取与前置校验（期次/图片路径、可选 --query 上下文、外部模型配置）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  未配置视觉模型时像素比对仍可执行（playwright 完成），基线确认/失败分析需人工或 visual-review 接力。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_PROMPT]` → 视觉模型接力段：按 Prompt 内容完成比对与判定，输出结论
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数（图片路径 / 审查上下文），收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户视觉审查结论
- 其他标记 → 参照 test-ask 的全集处理

## 视觉审查要点

- 元素级差异标注：位置/大小/颜色/文案，附截图证据
- 判定 pass / fail / skip（无基线/无设计稿标 skip，理由注明）
- 失败项关联用例 id，供 bug 回流
