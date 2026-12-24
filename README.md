# SpecTest — Test by Spec, Not by Guess

> 让需求自己长出测试：AI 从规格自动生成用例，流水线替你执行，门禁替你守关。

> English: A spec-driven test CLI for AI coding agents — specs grow their own tests, the pipeline runs them, the gate guards the release.

SpecTest 是 Spec\* 生态的**测试底座**。它以 SpecCore 产出的一份份测试规格（`020-specs/` 的 TEST.md、验收标准 AC）为唯一依据，自动生成专业测试用例、自动执行、自动把关——测试人员不再从几百页 PRD 里"人肉提炼"用例，回归测试也不再依赖"我记得这里要测"。

**Spec\* 生态三件套**：[SpecProt](https://github.com/windfallsheng/SpecProt-CLI)（需求定稿）→ [SpecCore](https://github.com/windfallsheng/SpecCore)（规格开发）→ [SpecTest](https://github.com/windfallsheng/SpecTest-CLI)（测试验证）。

**一句话**：把"要测什么"交给规格，把"怎么测"交给 AI，把"测得怎么样"交给机器。

---

## 为什么需要 SpecTest

传统测试的痛，SpecTest 逐一化解：

| 痛点 | SpecTest 的答案 |
|:---|:---|
| 用例靠人想，漏测靠命 | 用例**锚定验收标准（AC）**逐条生成，每条 AC 都有用例证明，覆盖缺口自动检出 |
| 需求变了，用例没人记得改 | 规格版本锚比对：AC 变化自动标记"增量补充"，旧资产不重建 |
| 回归靠记忆，老功能失守 | 用例资产住**全量层**，`run` 无参即全量回归，Q2 照跑 Q1 的用例 |
| 测没测完、能不能上线，说不清 | `gate` 质量门禁给硬结论：九项检查，不过就是不过 |
| 接口、页面、后端各测各的 | 三层执行链一次跑完：静态验证 → 契约执行 → 宿主框架 |

---

## 快速开始（5 分钟上手）

```bash
# ① 首次安装与初始化（可指定多个 AI 工具）
npm install -g spectest-cli                      # 全局安装 CLI（命令名是 spectest）
cd 你的项目
spectest init                                  # 初始化测试工作区（默认部署全部工具的命令/Skill 文件）
spectest iteration create -n Q1                # 创建/绑定期次（对齐 speccore iteration create）
spectest init --tools cursor,trae              # 只生成指定工具的命令/Skill（逗号分隔）
# 可选工具: cursor | trae | trae-cn | windsurf | claude | codebuddy | qoder

# ② 后续升级（CLI 本体 + 项目命令文件，同样可指定多工具）
npm update -g spectest-cli                       # 升级 CLI 本体到最新版（init 时也会提示新版）
spectest init --update                           # 增量刷新项目内命令/Skill 文件（不重置配置）
spectest init --update --tools cursor,trae       # 同上，只刷新指定工具的命令文件

# ②.5 登记 SpecCore 项目（多项目场景，可重复覆盖；v0.9.2+ 双写：全局注册表供 speccore done 反向定位 + 本项目 config.yaml project.specCoreDir 供 spectest 正向定位）
spectest init --register <SpecCore 项目绝对路径>

# 3. 从规格生成测试用例（CLI 预建骨架，AI 接力填充）
spectest gen --iteration Q1
#    → 输出 [SPECTEST_PROMPT]，宿主 AI 按提示写用例文件
spectest gen --iteration Q1 --apply   # 校验回写，登记追溯矩阵

# 3.5 SpecCore 交接线（SpecCore done 收尾生成 TEST_HANDOFF.md 后接棒）
spectest gen --handoff ./Iteration-Q1/TEST_HANDOFF.md   # 消费交接清单：期次/范围/specDir 以清单为准
#    跨目录免 cd（在 SpecCore 目录里一条命令带两路径）：
# spectest gen --handoff <清单绝对路径> --project-dir <SpecTest 工作区>
#    部署状态与环境由清单声明：部署就绪才跑契约层；环境自动锚定 pipeline.defaultEnv，run 免传 --env

# 4. 执行测试流水线
spectest run                # 无参 = 全量回归，跨期次逐期推进
spectest run -i Q1          # 或只跑某一期次
spectest run -i Q1 --priority high --env sit   # SIT 冒烟：只跑 P0 契约用例
spectest run -i Q1 --env sit,uat               # 环境矩阵：SIT/UAT 对比回归

# 5. 质量门禁（能不能上线的硬结论）
spectest gate --iteration Q1
```

> 💡 **不会写代码也能用**：所有命令都支持说人话——`spectest ask "跑一下测试"`、`spectest ask "质量门禁能不能放行"`、`spectest ask "生成用例并跑完门禁"`（一句话跑完全程），系统自动识别意图并执行。

---

## 核心概念（三分钟读懂）

### 三层执行链：先轻后重，失败即停

```
层 1  静态验证（零成本）
      └─ 规格骨架、AC 覆盖、用例完整性……先拦下低级问题
层 2  契约执行（内置真跑）
      └─ 接口长什么样是规格定的 → 真 HTTP 请求 + 断言，不依赖开发代码
层 3  宿主框架（调度执行）
      └─ 业务逻辑怎么算是代码写的 → 调度项目自带的 vitest/jest/pytest/playwright
```

**边界哲学**：断言规格的事 SpecTest 亲自做，断言实现的事借宿主框架之手做。三层结果归一为同一份记录，先轻后重，哪层失败停在哪层。

### 数据库状态断言与依赖编排（v0.8.0+）

纯后端功能测试的两块短板补齐：

- **`dbCheck` DB 断言**：用例声明 `dbCheck: { query, expect }`，契约执行（HTTP 通过）后查询对比数据库状态，断言不过即用例失败。三层通道如实递进——environments 配 `database` 节走直连（mysql2/pg 惰性加载）；配 `exec` 走命令通道（stdout TSV 逐行对比）；都缺转 `[SPECTEST_PROMPT]` AI 接力人工确认。驱动缺失/配置缺位如实报缺跳过，不误判失败。
- **`dependsOn` 依赖编排**：用例声明 `dependsOn: [用例 ID]`，同一执行集内按拓扑序执行；前置失败/阻塞 → 依赖用例级联 blocked（根因是前置，不计失败）；循环依赖/缺失依赖静态拦截。
- **`extract` 变量传递**：`extract: { bookingId: "$.data.id" }` 提取响应，`{{变量}}` 占位让后置断言用上前置响应。

```yaml
id: TS-booking-service-booking-api-EP-002
testData:
  method: POST
  path: /api/bookings
  body: { userId: "U-1", roomId: "{{roomId}}" }
  expectStatus: 200
extract: { bookingId: "$.data.id" }
dependsOn: ["TS-booking-service-room-api-EP-001"]
dbCheck:
  query: SELECT status FROM bookings WHERE id = ?
  params: ["{{bookingId}}"]
  expect: { equals: { status: CONFIRMED } }
```

### 全量层与迭代层：资产与事实分家

| | 全量层 `GLOBAL/cases/` | 迭代层 `iterations/{期次}/` |
|:---|:---|:---|
| 装什么 | **用例资产**（测什么） | **执行事实**（测得怎么样） |
| 生命周期 | 项目级长期居住，跨期次复用 | 随期次走，Q2 记 Q2 自己的账 |
| 典型文件 | `SUITE.yaml`、`cases/*.yaml` | `matrix/trace.yaml`、`runs/RUN-*.json` |

用例像藏书进了永久书架，期次只记录"这次考得怎么样"。**Q1 建的功能，Q2 回归照样守得住**——`gen` 见到用例已存在且规格未变就复用不重建，规格变了才增量补充。

### AI 协作方式：接力协议

SpecTest 的分工纪律：**确定性的事 CLI 做，创造性的事 AI 做**。`gen` 时 CLI 扫描规格、预建骨架（SUITE.yaml + SCAFFOLD.md + 矩阵登记），然后输出接力提示（exitCode 10），宿主 AI 按提示写用例文件，最后 `--apply` 校验回写。每一步可断点续跑，不丢进度。

---

## 常用命令速查

| 命令 | 作用 | 一句话示例 |
|:---|:---|:---|
| `ask` | 说人话智能入口 | `spectest ask "跑一下测试"` |
| `init` | 初始化测试工作区 | `spectest init`（`--register <SpecCore 目录>` 双写：全局注册表 + config.yaml 项目级关联，独立工作区零猜测互定位） |
| `iteration create` | 创建/绑定期次 | `spectest iteration create -n Q1`（对齐 `speccore iteration create`） |
| `plan` | 生成测试计划 | `spectest plan -i Q1 --goal "订单导出"` |
| `gen` | 从 AC 生成用例 | `spectest gen -i Q1 --type unit`（交接线：`gen --handoff TEST_HANDOFF.md`，跨目录加 `--project-dir <工作区>`；源码结合：接力自动带 TECH.md + code_path 提示，`--code-dir <目录>` 白盒扫描分支/异常/非常规线索） |
| `api` | 从 API 契约生成接口测试 | `spectest api -i Q1` |
| `gap` | 检测覆盖缺口 | `spectest gap -i Q1` |
| `coverage` | 覆盖率驱动补用例 | `spectest coverage -i Q1`（宿主框架测试带覆盖率 → 未覆盖分支清单 md+html → AI 接力补测） |
| `run` | 执行测试流水线 | `spectest run`（无参 = 全量回归；`--unit` 模块级过滤全链收窄；`--smoke` 冒烟 P0 快跑；`--ai` AI 视觉验证剧本；`--case-file` 外部案例文件直跑；`--scope done` 只跑 SpecCore 已开发完成的功能单元；每轮自动落盘三级报告 SUMMARY/模块级/CASES，md + html 双格式） |
| `regress` | 变更后圈定回归范围 | `spectest regress --task Task-001` |
| `impact` | 分析变更影响 | `spectest impact --task Task-001` |
| `bug` | 记录/关闭/查看缺陷 | `spectest bug --case-id TS-xxx-AC-001 --title "金额精度丢失"` |
| `gate` | 质量门禁检查 | `spectest gate -i Q1` |
| `visual-review` | 视觉模型审查（可选） |
| `export` | 导出用例合集（多选/全量/按负责人） | `spectest export -i Q1 --units "A,B" --format md` | `spectest visual-review -i Q1 --image base.png --question "符合 UI_SPEC 吗"` |
| `docs` | 生成基线测试文档集（策略总纲/业务流地图/冒烟集 P0/非功能基线/数据依赖图，落 GLOBAL/docs） | `spectest docs` |
| `report` | 生成测试报告（run 已自动生成，手动可补） | `spectest report -i Q1` |
| `summary` | 生成测试总结 | `spectest summary -i Q1` |
| `trend` | 跨迭代趋势分析 | `spectest trend` |
| `archive` | 期次数据归档 | `spectest archive -i Q1` |
| `status` | 查看测试状态 | `spectest status` |
| `config` | 查看/设置配置 | `spectest config set gate.coverageThreshold 85` |

> `spectest --help` 可随时查看完整清单；每个命令 `spectest <命令> --help` 有详细参数。

### 质量门禁（gate）检查什么

九项检查：Task 关联、覆盖率、规格完备性、执行完备性、通过率、P0 用例、规格漂移、未修复缺陷、用例 ID 全局唯一（跨套件复用同一 ID 直接拦截）。有未关闭的缺陷（`bug` 记录）会直接拦截——**闭环修复后 `bug close` 关缺陷，gate 才放行**。

---

## 目录结构

```
.spectest/
├── config.yaml                  # 门禁阈值等配置
├── environments/{env}.yaml      # 环境配置（接口地址等）
├── GLOBAL/cases/                # ★ 用例资产唯一居住地（跨期次复用）
│   └── {端名}/{功能单元}/suites/TS-{端}-{单元}-{类型}/
├── iterations/{期次}/           # ★ 执行事实（矩阵/索引/执行记录）
├── plans/  bugs/  templates/  fixtures/  archive/  trend/
├── reports/{期次}/RUN-{runId}/   # ★ 每轮测试三级报告（run 自动落盘，成败都有）
│   ├── SUMMARY.md                # 总体报告（三层链结论 + 总体统计 + 模块汇总表）
│   ├── modules/{端}-{单元}.md    # 模块级报告（上：模块统计卡，下：用例明细）
│   └── CASES.md                  # 一一对应全局明细（每条用例一行）
```

---

## 与 Spec\* 生态的配合

SpecTest 是三道闸的最后一环，与姐妹工具协同工作：

```
SpecProt（产品底座）        SpecCore（开发底座）        SpecTest（测试底座）
把模糊意图变成可验收规格  →  按规格开发、产出测试规格  →  按测试规格生成用例并执行
        闸 1 freeze → unitize        闸 2 TEST.md → init       闸 3 gate → execute 门禁
```

| 项目 | 角色 | 获取 |
|:---|:---|:---|
| SpecCore | 开发底座：需求→规格→任务→代码 | [GitHub](https://github.com/windfallsheng/SpecCore-ts) · [npm](https://www.npmjs.com/package/speccore) |
| SpecTest | 测试底座：规格→用例→执行→门禁 | [GitHub](https://github.com/windfallsheng/SpecTest-CLI) · [npm](https://www.npmjs.com/package/spectest-cli) |
| SpecProt | 产品底座：模糊意图→可验收规格 | [GitHub](https://github.com/windfallsheng/SpecProt-CLI) |

- **数据边界**：读 `020-specs/`（只读全量），写 `.spectest/`（独立领地），不碰需求与代码。
- **报缺不脑补**：规格缺口、契约缺口、元素标识缺口——一律报缺退回，禁止 AI 凭空补。
- **交接线（v0.5.0+）**：SpecCore `done` 收尾（`settings.tests.handoff` 开启）生成 TEST_HANDOFF.md 并输出 `[SPECCORE_HANDOFF]` 标记；宿主 AI 按标记执行 `spectest gen --handoff <清单路径>` 接棒——需求切片/用例规格/执行状态均为 SpecCore 已处理产物，不再重切重析。v0.5.1+ 多项目零猜测定位（清单声明工作区 + `--project-dir` 免 cd + `init --register` 全局注册表），清单携带部署状态与目标测试环境（部署就绪才跑契约层，环境自动锚定免传 `--env`）。

---

## 常见问题（FAQ）

**Q：如何升级 SpecTest？**
执行 `npm update -g spectest-cli` 升级到最新版，`spectest --version` 确认。`init` 时 CLI 会自动检测 npm 上的新版本并提示升级命令（24h 缓存，网络失败静默跳过）。

**Q：需要指定 AI 工具吗？**
可选。`spectest init` 默认部署 18 个 `test-*` Skill 到 `.agents/skills/`（Qoder 等 IDE 自动读取），其中 `test-execute` 为执行编排入口：输入三选一（案例文件/用户描述/迭代某模块）+ 测试方式多选（常规/冒烟/AI 视觉）+ 报告必然有（md+html）+ 5 个 `/test-*` 命令到全部工具目录。只想装部分工具：`spectest init --tools cursor,trae,qoder`（逗号分隔，默认全部：cursor | trae | trae-cn | windsurf | claude | codebuddy | qoder）。已初始化项目增量刷新：`spectest init --update --tools <工具>`（不重置配置）。

**Q：我不会写代码，能用吗？**
能。安装后一条 `spectest ask` 说人话即可；用例由 AI 生成，你负责审和跑。

**Q：新期次开始，老用例会丢吗？**
不会。用例资产在全量层 `GLOBAL/cases`，期次归档不带走；`run` 无参自动跨期次全量回归。

**Q：`run` 和 `regress` 有什么区别？**
`run` 是无差别全量回归（或指定期次/套件）；`regress` 是先圈定"这次变更影响了哪些用例"再跑子集，适合改动后的快速验证。

**Q：gate 不过怎么办？**
看是哪项不过：覆盖率不够就补用例，有缺陷就修复后 `spectest bug close` 关闭，规格漂移就回 SpecCore 更新规格再 `gen`。

**Q：契约测试和框架测试有什么区别？**
契约测试断言"接口长什么样"（规格定的），SpecTest 内置真 HTTP 执行；框架测试断言"代码怎么算"（开发写的），SpecTest 调度项目自带的 vitest/jest/pytest/playwright 执行。

---

## 文档导航

| 文档 | 内容 |
|:---|:---|
| [docs/quick-start.md](docs/quick-start.md) | 5 分钟上手教程 |
| [docs/workflow.md](docs/workflow.md) | 测试工作流全解（测试人员完整手册，最细致） |
| [docs/overview.md](docs/overview.md) | 产品全景：定位、能力、边界 |
| [docs/command-reference.md](docs/command-reference.md) | 全部命令参数参考 |
| [docs/workspace-organization.md](docs/workspace-organization.md) | 目录组织与双层资产语义 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 架构设计（技术深度） |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更记录 |

英文文档以 `.en.md` 成对存在。

---

## 许可

MIT
