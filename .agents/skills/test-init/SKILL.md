---
name: test-init
description: >
  测试项目初始化专属 Skill。在项目根目录建立 .spectest/ 骨架：双层目录（GLOBAL 全量层 + iterations 迭代层）、
  环境模板 environments/test.yaml、fixtures/templates/plans/reports 等资产目录。
  参数提取与前置校验（目标目录、期次名）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示（参数说明 + 使用示例）。
  已初始化项目重复 init 为安全幂等操作（不覆盖已有用例与配置）。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数（目标目录 / 期次名），收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户初始化完成，环境模板 baseUrl 待填写
- 其他标记 → 参照 test-ask 的全集处理

## 初始化后引导（init 成功输出时执行）

1. 告知 `.spectest/environments/test.yaml` 已生成，baseUrl 需替换为真实服务地址后契约执行才可用
2. 提示更多环境可复制为 `{env}.yaml`（如 sit.yaml），`spectest run --env sit` 切换
