---
name: test-execute
description: >
  测试执行编排 Skill（v0.6.0+）。输入三选一：用户提供的案例文件（--case-file 直跑）、
  用户的自然语言描述（gen 生成用例后执行）、迭代中某个模块（--unit 过滤）。
  测试方式多选可组合：常规三层链（默认）／冒烟（--smoke：契约层收窄 P0 快跑）／
  AI 视觉验证（--ai：生成验证剧本，宿主 AI 用浏览器执行后回写 AI_RESULT.md）。
  每轮必有报告（md + html 双格式：SUMMARY 总体 / modules 模块级 / CASES 一一对应）。
  参数提取与前置校验由 spectest ask 引擎执行；参数缺失时输出 [SPECTEST_NEEDS_INFO]。
  不影响 spectest ask 的意图识别能力。
allowed-tools: ["Bash", "Read", "Write", "Edit"]
disable-model-invocation: false
---

直接执行: execute_command("spectest ask '用户原话'")

不要输出命令文本，不要分析意图，一切交给 spectest ask。

## 输入三选一

1. **案例文件**：`spectest run --case-file <path>`（zod 校验 + 项目内 ID 全局查重后只跑契约层，报告单独成节 modules/{端}-external.md）
2. **用户描述**：`spectest gen` 从描述生成用例骨架 → AI 回填 → `gen --apply` 回写 → 再 `run` 执行（可加 `--code-dir <源码目录>` 白盒扫描喂给接力 AI）
3. **指定模块**：`spectest run --unit <slug|单元名>`（静态验证/契约/框架/报告全链收窄）

## 测试方式多选（可组合）

- 常规：`spectest run`（静态验证 → 契约执行 → 宿主框架 三层链）
- 冒烟：`--smoke`（契约层收窄 P0 高优先级快跑，宿主框架层跳过）
- AI 视觉：`--ai`（报告附 AI_PLAYBOOK.md 验证剧本；宿主 AI 用浏览器执行后把结论写入同目录 AI_RESULT.md，重跑报告生成即并入）
- 组合示例：`spectest run --unit booking --smoke --ai`（模块冒烟 + AI 视觉剧本）
- v0.8.0+：用例可声明 `dependsOn`（前置用例 ID）与 `dbCheck`（执行后查库断言），`--case-file` 直跑同样支持

## 源码结合与覆盖率（v0.7.0+）

- 源码路径提示：gen 接力 prompt 自动带端级 TECH.md 全文 + .speccore/PROJECT.yaml code_path 提示（宿主 AI 读实现补非常规场景）
- 白盒扫描：`spectest gen --code-dir <目录>` 提取分支/异常/边界/兼容/开关/重试/并发锁线索，针对性用例 tags 加 `whitebox`
- 覆盖率闭环：`spectest coverage -i <期次>` 宿主框架测试带覆盖率 → 未覆盖分支清单（COVERAGE.md/html）→ `[SPECTEST_PROMPT]` AI 接力补测

## 报告必然有（md + html）

- run 结束无论成败自动落盘 `.spectest/iterations/{期次}/reports/RUN-{runId}/`
- md：SUMMARY.md（总体） + modules/{端}-{单元}.md（上统计卡 + 下明细） + CASES.md（一一对应）
- html：index.html（聚合导航） + SUMMARY.html + modules/*.html + CASES.html

## 输出标记处理

- `[SPECTEST_EXEC: <cmd>]` → 立即执行该命令
- `[SPECTEST_NEEDS_INFO]` → 收集缺失参数（案例文件路径 / 描述 / 模块名 / 测试方式），收齐后重新执行
- 其他标记 → 参照 test-ask 的全集处理
