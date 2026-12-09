---
name: test-run
description: >
  测试执行专属 Skill。覆盖 spectest run（三层执行链：静态验证 → 契约执行 → 框架执行）与
  spectest contract-run（契约层单独直跑）。支持 --pipeline 流水线模式、--env 环境切换、
  --priority/--suite/--case 过滤。
  参数提取与前置校验（期次存在性、环境配置、套件资产）由 spectest ask 引擎执行；
  参数缺失时引擎输出 [SPECTEST_NEEDS_INFO] 交互式提示。
  执行结果是 gate 门禁的输入，失败用例须留痕（截图/日志/矩阵回填）。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数（期次 / 环境 / 套件），收齐后重新执行
- `[SPECTEST_STEP_DONE]` → 告知用户本步完成；pipeline 下一节点在同一会话继续，上下文紧张时才开新会话用 --resume 继续
- 其他标记 → 参照 test-ask 的全集处理

## 三层执行链语义

1. **静态验证层**：不动服务，验用例结构/矩阵一致性/AC 锚定——先跑，发现结构问题即止损
2. **契约执行层**：SpecTest 唯一「真能自己跑」的层——按 API_CONTRACT + 环境配置发真实请求，状态码断言，结果回填矩阵
3. **框架执行层**：调度面，把用例交给宿主 AI 驱动外部框架（playwright 等）执行，产出解析回填
4. **契约层增强（v0.8.0+）**：testData 支持 `extract` 变量提取（`{{var}}` 占位）、`dependsOn` 用例级依赖编排（拓扑序 + 前置失败级联阻塞）、`dbCheck` 数据库状态断言（三层通道：直连 / exec 命令 / AI 接力）

- `contract-run` 单跑契约层：`spectest contract-run -i <期次> -p <端> -e <环境>`
- 环境缺失时提示先补 `.spectest/environments/{env}.yaml` 的 baseUrl
- 失败用例不得掩盖：摘要报告按 层级 × 套件 × 通过率 列明
