---
name: test-gen
description: >
  用例生成专属 Skill（含 AI 接力协议）。gen 预建套件骨架 → 输出 [SPECTEST_PROMPT] 以 exitCode 10 退出 →
  宿主 AI 按 Prompt 设计准则撰写用例文件 → spectest gen --apply 回写校验（zod 校验 + 矩阵登记 + 索引重建）。
  有 API_CONTRACT.yaml 时走 spectest api 生成契约用例。支持 --spec-dir 自备规格目录（与 020-specs 同构）。
  参数提取与前置校验（期次存在性、规格源、端/单元/类型过滤）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  铁律：报缺不脑补——AC 缺失 / 空骨架 / 契约 response schema 缺失 / UI_SPEC 元素标识缺失 → 一律报缺退回。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_PROMPT]` → **AI 接力协议**（见下节），按 Prompt 内容撰写用例文件
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数，收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户本步完成；下一步请在同一会话继续执行提示中的命令，上下文紧张时才开新会话用 --resume 继续
- 其他标记 → 参照 test-ask 的全集处理

## AI 接力协议（gen/api 核心流程）

1. `spectest gen -i <期次> [--platform/--unit/--type/--spec-dir]` → 预建骨架 → `[SPECTEST_PROMPT]` 以 exitCode 10 退出
2. 宿主 AI 按 Prompt 中的设计准则（9 条）逐套件撰写用例 YAML，写入 .spectest/ 套件目录
3. `spectest gen -i <期次> --apply` → zod 校验 → 追溯矩阵登记 → 索引重建 → 报告骨架完成度
4. 有 API_CONTRACT.yaml：`spectest api -i <期次> -p <服务端>`，契约用例同步生成
5. 空 AC 骨架继续接力补齐；规格报缺则退回并说明缺失项，不脑补

## 铁律

- 报缺不脑补：AC 缺失 / SPEC-SKELETON 骨架 / 契约 response schema 缺失 / UI_SPEC 元素标识缺失 / 跨端流程无据 → 一律报缺退回
- 用例必须锚定规格 AC 编号（id 含 AC-XXX），无 AC 不得自由发挥
