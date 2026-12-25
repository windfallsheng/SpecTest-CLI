# 更新日志

## 0.9.6（2026-12-25）

### 新功能（需求源快照：拷贝为准，SpecTest 可独立跑）

- **需求源快照拷贝**：gen 前自动把 speccore 迭代的 `010-requirements/`（切分功能单元）+ `020-specs/`（分析产物 + requirements/ 澄清需求）整目录拷贝到迭代层 `.spectest/iterations/{期次}/spec-snapshot/`，SpecTest 脱离 speccore 也能独立跑自己的流水线
- **重跑覆盖同步**：每次流程重跑同一文件整目录覆盖（拷贝为准），覆盖前比对上次快照内容哈希，输出差异计数（含源侧删除）——两边不一致时覆盖即同步；日志区分首次拷贝 / 差异覆盖 / 无变更三态
- **读取链快照优先**：findIterationDir 优先读 spec-snapshot（拷贝为准），快照缺失才回退 speccore 实时源（兼容旧工作区与未交接状态）；快照同步刻意只找实时源，避免自我拷贝死循环
- **AC 解析格式防御**：matchACLine 新增 checkbox 无冒号变体（如 `- [ ] AC-1 描述`），AI 产物格式漂移不再误判规格缺口

### 测试

- 新增 spec-snapshot 5 例（首次拷贝 / 覆盖刷新 changed 精确计数 / 快照优先读链 / 实时源回退 / 无源独立跑）；全量 317 通过 + 2 条件跳过
- 真实 CLI 端到端演练四场景验证（首次拷贝 → 改源覆盖同步 3 处 → 无变化一致 → 删源独立跑）


## 0.9.5（2026-12-25）

### 新功能（迭代目录完全自洽：plans/bugs/reports 迭代化）

- **测试计划迭代化**：`spectest plan` 落点 `.spectest/plans/` → `.spectest/iterations/{期次}/plans/`，与 cases/matrix 同层自洽
- **缺陷迭代化**：`spectest bug`（创建/关闭/清单）落点 `.spectest/bugs/` → `.spectest/iterations/{期次}/bugs/`；close 查找链（本迭代 → 旧全量层 → 全迭代扫描兜底）；gate 缺陷检查与 metrics 缺陷聚合改读迭代层（旧全量层只读兼容）
- **报告迭代化**：report/summary/impact/gap/coverage/run 报告统一落 `.spectest/iterations/{期次}/reports/`（旧 `reports/{期次}/` 子层并入，去掉中间层）；test-execute SKILL 与 docs-gen 路径文案同步
- **旧数据迁移**：gen 预建骨架时自动迁移全量层资产——plans 按文件名期次分发、bugs 按记录 iteration 字段分发（无字段旧记录归当前期次）、reports 按文件名/子目录分发；impact-*.md 等无期次维度报告留在全量层只读兼容；迁移幂等（move 后源消失，目标已存在跳过）
- **init 目录精简**：新工作区不再预建全量层 reports/plans/bugs（写方全在迭代层，全量层仅作旧数据兼容）
- **archive 天然完整**：归档快照迭代目录整树（plans/bugs/reports 随附，无需额外逻辑）

### 测试

- 新增旧全量层资产迁移测试（plans/bugs/reports 分发 + INDEX 重建 + impact 保留 + 幂等）；step7-metrics 5 例更新为迭代层新语义；全量 312 通过 + 2 条件跳过
## 0.9.4（2026-12-25）

### 新功能（用例资产按迭代存放 + 修复回归循环）

- **用例资产按迭代存放**：suite 落点从 `.spectest/GLOBAL/cases`（全量层）改为 `.spectest/iterations/{迭代}/cases`（迭代层），与 speccore 迭代目录一一对应；matrix 执行事实同层写入；GLOBAL/cases 保留为旧数据只读兼容层
- **旧数据迁移 + 跨迭代继承**：prebuild 时 GLOBAL/cases 命中单元 move 到本迭代 cases、旧迭代层 suites 并入本迭代、其他迭代 cases 按 copy 继承（跨期次复用），迁移过程如实日志
- **修复→回归循环剧本**：gate 失败输出 `[SPECTEST_FIX_LOOP]` 循环剧本（定位 → 回 speccore 修复 → spectest regress → 再 gate → 循环至 max_fix_rounds 上限）；regress 失败同样输出循环提示；test-gate / test-regress SKILL 补「修复→回归循环规则」章节

### 测试

- suite-skeleton 测试更新为迭代层新语义，新增 2 例迁移测试（GLOBAL→本迭代、迭代层 suites→本迭代）；全量 311 通过 + 2 条件跳过
## 0.9.3（2026-12-24）

### 新功能（speccore 开发 → spectest 测试闭环）

- **ask 触发词补强**：「全量测试」「全量回归」→ run 全量回归（不再误入 regress）；「只测/测一下/测试一下 XX 模块」→ run --unit 自动提取模块名
- **`spectest run -i <期次> --scope done` 完成状态圈定**：读 SpecCore 030-tasks 的 .meta/status（组级 + 子任务级），严格完成（全部 done）的功能单元才进测试范围，逐个单元推进三层链；自然语言「测这次开发完成的模块」直达
- 完成判定严格：任一子任务非 done 不算完成；无 030-tasks / 无完成单元 / 完成单元无 020-specs 规格一律如实报缺，不脑补
- 单一事实源在 SpecCore：经 project.specCoreDir（v0.9.2）定位，独立工作区零猜测

### 测试

- 新增 11 例——spec-core-tasks 完成状态读取 5 例（严格判定/报缺/关联定位）+ ask-intent 触发词 5 例 + 参数提取 1 例，全量 310 通过 + 2 条件跳过；冒烟 v093 10 项全过（触发词 4 / 圈定与泄漏防护 3 / 报缺 / help）

## 0.9.2（2026-12-23）

### 新功能（项目级关联：测试工作区独立放置零猜测定位 SpecCore）

- **`.spectest/config.yaml` 新增 `project.specCoreDir`**：测试工作区与 SpecCore 项目完全分离（不在项目内/兄弟目录）时声明关联的 SpecCore 项目根（绝对路径或相对工作区），spectest 读端列表/迭代目录/020-specs 零猜测定位
- **`spectest init --register <SpecCore 目录>` 双写**：全局注册表（供 speccore done 反向定位，原有）+ 本项目 config.yaml 的 project.specCoreDir（供 spectest 正向定位，新增）；工作区未初始化时仅登记全局注册表并如实提示
- **统一解析链 `resolveSpecCoreDir`**：config 项目级关联 → 就近向上 3 层兜底 → null 报缺；docs 端列表提取、iteration create 迭代探测统一接入，混放场景零配置行为不回归
- config 命令点路径新增 `project.specCoreDir`（`spectest config set project.specCoreDir <目录>`）

### 测试

- 新增 9 例——spec-core-link 统一链 8 例（SpecCore 项目校验/就近 3 层/config 关联优先/关联失效回落/相对路径/linkSpecCoreDir 保留配置/非 SpecCore 报错）+ docs-gen 独立工作区关联端列表 1 例，全量 299 通过 + 2 条件跳过；冒烟 10 项（独立工作区 init/--register 双写/关联迭代命中/关联端列表/混放兜底）

## 0.9.1（2026-12-23）

### 修复（init / init --update 部署 0 个 Skill）

- **Skill 源目录路径错位**：原逻辑只拼 `../../.agents/skills`（源码树布局），发布包 files 不含根 `.agents`（实际在 `dist/.agents/skills`），导致 `existsSync` 恒 false、静默部署 0 个 Skill。改为双形态候选回退：优先 `dist/.agents/skills`（发布形态），回退仓库根 `.agents/skills`（开发形态）
- **slash 命令源目录同样双形态回退**：`dist/templates/slash-commands` 优先，包根 `templates/slash-commands` 回退
- **0 部署告警**：源目录均不存在时输出 ⚠️ 告警，不再静默跳过

## 0.9.0（2026-12-09）

### 新功能（基线测试文档集 docs 命令）

- **`spectest docs` 五份基线文档**：测试策略总纲 STRATEGY.md / 跨端业务流程测试地图 FLOW_MAP.md / 回归冒烟集名单 SMOKE_SET.md / 非功能测试基线 NFR_BASELINE.md / 测试数据依赖图 DATA_DEPENDENCY.md，落盘 `.spectest/GLOBAL/docs/`（全量层，跨期次原则文档）
- **两类分工**：SMOKE_SET 纯确定性（扫 GLOBAL/cases 全部 priority=high 用例按端分组汇总，含依赖/DB 断言标记，零 P0 如实提示回填）；其余四份骨架含「⚙️ 事实注入」节（端清单/类型分布/套件明细/跨端依赖线索/dbCheck 表名/extract 变量/fixtures/环境清单）+「✍️ AI 填写区」（[SPECTEST_PROMPT] 接力，`docs --apply` 校验完成度，TODO 占位未清 exitCode 10）
- 事实提取覆盖：GLOBAL/cases 用例资产（dependsOn 跨端依赖线索、dbCheck 查询表名提取、extract 变量去重）、fixtures 递归清单、environments 环境清单、PROJECT.yaml 声明的未覆盖端提示（向上 3 层找 .speccore 根）
- `--parts` 部分生成（strategy/flows/smoke/nfr/data，p0 别名）；ask 词典新增「测试文档/冒烟集/P0 集/业务流地图/非功能基线/数据依赖图」等 14 触发词 + 6 模式（意图库扩至 27 个）

### 测试

- 新增 13 例——docs-gen 引擎 10 例（事实提取全字段/空工作区不崩/smoke 按端汇总与零 P0 提示/strategy 事实注入/flows 跨端线索/nfr 统计/data 表名与变量提取/apply 待填与已填校验）+ hitCases 3 行（生成测试文档/出冒烟集/测试策略总纲 → docs high），全量 290 通过 + 2 条件跳过

## 0.8.1（2026-12-09）

### 变更（ask 意图识别覆盖 v0.8.0 能力）

- ask 词典给 `run`/`contract-run` 补 v0.8.0 特色触发词：「数据库断言」「DB 断言」「依赖编排」「依赖顺序」（trigger + pattern 双命中）：说「跑带数据库断言的用例」直接路由 run（80% high），「按依赖顺序跑契约用例」仍路由 contract-run（优先契约语境）

### 测试

- hitCases 增 3 行——跑带数据库断言的用例 → run high / 数据库状态断言 → run medium / 按依赖顺序跑契约用例 → contract-run high，全量 277 通过 + 2 条件跳过

## 0.8.0（2026-12-09）

### 新功能（数据库状态断言 + 用例级依赖编排）

- **`dbCheck` DB 状态断言**：用例声明 `dbCheck: { query, expect }`，契约执行（HTTP 通过）后查询对比数据库状态，断言不过即用例失败。三层通道如实递进：environments/{env}.yaml 配 `database` 节（mysql/postgres）走直连通道（mysql2/pg 惰性加载，未装如实报缺提示 npm i）；配 `exec` 走命令通道（stdout 每行一条记录、列 TAB 分隔）；都缺转 `[SPECTEST_PROMPT]` AI 接力人工确认（用例转 skipped，不误判失败）。expect 支持 rows 数/区间、equals 列值对比、expectNotExists
- **`dependsOn` 用例级依赖编排**：用例声明 `dependsOn: [用例 ID]`，同一执行集内 Kahn 拓扑序执行；自依赖/缺失依赖/循环依赖静态 blocked 如实回填矩阵；前置失败/阻塞 → 依赖用例级联 blocked（根因是前置，不计 failed，防成片误报）
- **`extract` 响应提取 + `{{变量}}` 占位**：`extract: { bookingId: "$.data.id" }` 点路径提取响应（支持数组下标）；body/query/dbCheck 中的 `{{变量}}` 在请求前解析，缺变量如实报缺
- 契约执行结果与三级报告新增 blocked 阻塞数/阻塞明细与 dbChecks DB 断言明细（SUMMARY 层 2 行、外部案例节、HTML 版并排呈现；矩阵回填 blocked 状态）
- 外部案例直跑（--case-file）同步享有 dependsOn/dbCheck/extract 能力（阻塞用例如实呈现，不误判通过）

### 测试

- 新增 32 例——case-topo 拓扑 8 例（序/缺失依赖/自依赖/环/级联/环外依赖环内）+ db-check 三层通道 10 例（路径提取/占位解析/直连缺驱动/exec TSV/relay 接力/断言对比）+ schema/environment 5 例 + step5-execution 增 2 例（database 节解析）+ 依赖与 DB 断言端到端 5 例（链全过/级联 blocked/dbCheck exec/断言失败/relay 转人工）+ 报告呈现 2 例（SUMMARY 阻塞与 DB 断言/外部案例阻塞不误判），全量 273 通过 + 2 条件跳过

## 0.7.1（2026-12-09）

### 变更（init 语义重构：对齐 speccore）

- **`init` 只初始化工作区**：`spectest init` 仅创建 `.spectest/` 目录（配置/环境/报告骨架），不再承担期次初始化；`--iteration` 标弃用（旧脚本仍可用：自动绑定 + 迁移警告）
- **新增 `spectest iteration create -n <期次>`**：对齐 `speccore iteration create`——创建 `.spectest/iterations/{期次}/` 锚点 + 绑定 currentIteration；SpecCore 迭代目录（020-specs）未就位时如实报缺，提示先 `speccore iteration create`
- init 下一步提示改为 `spectest iteration create -n <期次名>`；检测到 `.speccore/local/context.json` 时提示已识别期次
- ask 引擎新增「创建期次/绑定期次」意图（意图库扩至 26 个）

### 测试

- 新增 5 例——iteration create（锚点+绑定 / SpecCore 迭代就位 / 未初始化拒绝 / 幂等 / 空名拒绝），全量 241 通过 + 2 条件跳过

## 0.7.0（2026-12-09）

### 新功能（源码结合测试生成三级落地）

- **L1 技术规格接棒**：gen 接力 prompt 自动携带端级 TECH.md 全文（技术规格节）+ 源码路径提示（.speccore/PROJECT.yaml code_path 自动定位，目录存在才提示），宿主 AI 读实现补非常规场景
- **L2 白盒扫描（`gen --code-dir <目录>`）**：行级启发式扫描源码（分支/异常/边界常量/遗留标记/兼容层/特性开关/重试/并发锁 8 类），结构化白盒清单喂给接力 AI（tags 加 `whitebox`）；跳 node_modules/tests 等目录，每类限 15 条防 prompt 膨胀
- **L3 覆盖率驱动补用例（`coverage` 命令，别名 `cov`）**：探测宿主框架（vitest/jest/pytest）→ 测试带覆盖率执行 → 解析 istanbul json-summary / pytest coverage.json → 缺口过滤（行/分支 < 80%）→ COVERAGE.md + COVERAGE.html 落盘（reports/{期次}/COV-{runId}/）→ `[SPECTEST_PROMPT]` AI 接力为未覆盖分支写宿主框架测试；无宿主框架/缺覆盖率依赖如实报缺
- ask 引擎识别「覆盖率」「未覆盖分支」「结合源码生成用例」；意图库扩至 25 个

### 测试

- 新增 14 例——relay-prompt 源码结合 5 例（TECH.md 进 prompt/缺 TECH.md 不中断/PROJECT.yaml code_path 提示/缺 code_path 不输出/外部通道 null）+ code-scan 白盒扫描 4 例（分类提取/位置信息/目录不存在/空目录）+ coverage 5 例（istanbul 解析/pytest 解析/缺口过滤/报告双格式落盘/无缺口文案），全量 236 通过 + 2 条件跳过

## 0.6.0（2026-12-09）

### 新功能

- `run` 模块级过滤全链贯通（`--unit`）：静态验证/契约执行/宿主框架/报告全链收窄到指定单元（slug 或单元名），报告聚焦该模块
- 三级报告 HTML 双格式：每轮报告新增与 md 一一对应的 html（`index.html` 聚合导航 + `SUMMARY.html` + `modules/*.html` + `CASES.html`，零外部依赖内联样式）
- 测试方式双开关（`--smoke` / `--ai`）：`--smoke` 冒烟模式（契约层收窄 P0 高优先级快跑、宿主框架层跳过，报告标注冒烟）；`--ai` AI 视觉验证（报告附 `AI_PLAYBOOK.md` 自然语言验证剧本，宿主 AI 用浏览器执行后把结论写入同目录 `AI_RESULT.md`，重跑报告生成即并入 AI 节）
- 外部案例文件直跑（`--case-file`）：用户提供的案例文件（单用例 YAML / `cases:` 列表 / YAML 数组）经 zod 校验 + 项目内 ID 全局查重后只跑契约层；只读直跑不进矩阵、不污染项目事实源，报告单独成节（SUMMARY 外部节 + `modules/{端}-external.md/html` 模块报告 + CASES.md 并入）；`--platform` 显式挂载端，缺省从用例 ID 提取（端名含连字符时用矩阵组合消歧）
- 新 Skill `test-execute`（第 18 个薄编排）：输入三选一（用户案例文件 / 用户描述 / 迭代某模块）+ 测试方式多选可组合（常规/冒烟/AI 视觉）+ 报告必然有（md + html）；ask 引擎同步识别「跑冒烟」「AI 视觉验证」「用案例文件 xxx 跑测试」「对模块 xxx 跑测试」

### 测试

- 新增 8 例——loadExternalCases 6 例（单用例解析/cases 列表/撞项目 ID 拒绝/文件内重复拒绝/缺 testData 拒绝/--platform 覆盖）+ 外部案例报告 2 例（SUMMARY 外部节 + 外部模块报告 md/html 落盘/CASES.md 并入），全量 222 通过 + 2 条件跳过

## 0.5.2（2026-12-09）

### 新功能

- 每轮测试必有报告（run 流水线结束自动落盘三级报告，无论成败）：`reports/{期次}/RUN-{runId}/SUMMARY.md` 总体报告（流水线三层链结论 + 总体统计 + 按模块汇总表，附各模块报告链接）；`modules/{端}-{单元}.md` 模块级报告（上部模块总体统计卡 + 下部用例明细）；`CASES.md` 一一对应全局明细（全项目每条用例一行：ID/模块/名称/AC/状态）；runId 贯穿执行记录与报告目录；`report` 命令保留手动补生成
- 用例 ID 项目内全局唯一（工程级由 `TS-{端}-...` 前缀天然区分）：apply 回写前扫描全量层已有 ID 归属，跨套件复用同一 ID 拒绝报错（同套件幂等更新不受影响）；gate 新增第 9 项检查「用例 ID 全局唯一」，跨套件重复直接 error 拦截

### 测试

- 新增 9 例——run-report 三级报告 5 例（三文件落盘/SUMMARY 三层链与模块汇总/模块级上统计下明细/CASES 一一对应/失败也落报告）+ apply 全局唯一 2 例（跨套件撞 ID 拒绝/同套件幂等）+ gate 唯一性检查项 2 例（无重复通过/跨套件拦截），全量 214 通过 + 2 条件跳过

## 0.5.1（2026-12-09）

### 新功能

- 多项目场景交接目录零猜测定位（对齐 SpecCore v8.3.405 三层解析）：`gen` 新增 `--project-dir <目录>` 免 cd 执行——在 SpecCore 目录里一条命令带两路径（清单 + 工作区）；`init` 新增 `--register <SpecCore 项目路径>` 登记全局注册表 `~/.spectest/projects.json`（幂等覆盖、其他项目条目保留），供 speccore done 交接定位本工作区；`--handoff` 清单声明的 SpecTest 工作区与当前目录不一致时反向校验 warn（防切错工作区）；handoff-reader 解析头部「SpecTest 工作区」元信息
- 部署状态感知（对齐 SpecCore v8.3.405 交接契约升级）：handoff-reader 解析清单第三节部署状态（env/部署时间/各端 commit）与头部「目标测试环境」锚定；`gen --handoff` 输出部署就绪/未就绪提示，并把清单声明的环境写入 `pipeline.defaultEnv`（`run` 免传 `--env`）；`run` 契约层新增部署就绪探测——执行前对 baseUrl 轻量可达性检查，不可达时按「部署未就绪」报缺跳过（不误报用例失败），`--strict-deploy` 严格模式直接判失败
- 端到端冒烟修复两处：跨目录 `gen --project-dir` 更新上下文时未锁工作区导致报「未找到 .spectest」（`updateContext` 补 projectRoot 参数）；`--strict-deploy` 部署未就绪的失败结果（total=0 仅 failures）被展示层过滤静默（面板补 deploy-probe 专用行并如实终止流水线）

### 测试

- 新增 7 例——handoff-reader spectestDir 3 例 + 部署状态 3 例（就绪解析/未就绪 null/头部 testEnv 优先）+ writeRegistryEntry 2 例（登记映射/幂等覆盖）+ 部署就绪探测 2 例（报缺跳过/严格模式判失败）+ mock 序列与本地服务计数适配探测请求，全量 205 通过 + 2 条件跳过

## 0.5.0（2026-12-08）

### 新功能

- `gen` 新增 `--handoff <清单路径>` 交接清单通道：消费 SpecCore done 收尾生成的 `TEST_HANDOFF.md`（五节确定性解析）——期次/范围/specDir 由清单权威声明（reference 模式指向 SpecCore 迭代目录，copy 模式指向已复制交付物目录）；清单范围定向骨架预建，清单外单元不生成；用例执行状态（TC-XXX 核对闸 ✅/❌/⚠️）回流接力 prompt（❌ 失败任务进「回归重点」节、未核对任务进「核对缺口」节，回归用例 tags 加 `regression`）
- `--handoff` 门卫（报缺不脑补铁律实装）：清单 pending_fixes 非空、声明规格无 TEST.md、交接目录缺规格——三类缺口一律拒绝生成（exit 1）并给出 SpecCore 侧修复指引，禁止拿空规格编用例
- `init` 升级检测：npm 上有新版本时提示 `npm update -g spectest-cli`（24h 缓存 `.spectest/local/version-check.json`，网络失败静默跳过）——对齐 speccore init 的升级提示机制
- ask 编排意图 `full-run`：「生成用例并跑完门禁」一句话跑完全程——路由 gen（含 --handoff 透传），接力 prompt「完成后回写与执行」补 `run --pipeline` / `gate` 全链指引，宿主 AI 接棒写用例后默认跑到底；无人值守形态：首次生成 AI 编排，用例复用后纯 CLI 全自动
- `init` 新增 Skill/命令文件部署（对齐 SpecCore 技术路线）：17 个 `test-*` Skill 部署到 `.agents/skills/`（通用目录，Qoder 等 IDE 自动读取）+ 5 个 `/test-*` 命令部署到各工具 commands 目录（qoder 特例：走 `.agents/skills` + `.qoder/rules/spectest.md`，不写 `.qoder/commands`）；新增 `--tools <逗号分隔>` 指定工具（默认全部 7 个）与 `--update` 增量刷新（不重置配置）；build 打包 `.agents/skills` + `templates/slash-commands` 进 dist

### 文档

- README 快速开始补「# 0. 升级」步骤 + FAQ「如何升级 SpecTest」；docs/quick-start.md 安装节补升级提示——补上此前缺失的升级命令说明（对齐 speccore）
- README FAQ「需要指定 AI 工具吗」重写（Skill/命令部署 + `--tools`/`--update` 机制）；README 快速开始与 docs/quick-start.md 补 `--tools` 指定工具说明

### 测试

- 新增 handoff-reader 解析测试 5 例（五节解析/copy 模式/missingSpecs 报缺/空 pending/门卫抛错）+ init 升级检测 semver 比较测试 7 例（同版不提示/patch/minor/major/v 前缀/缺位补零/本地更高不误报）+ Skill/命令部署测试 5 例（默认全量/逗号过滤含 trae-cn/qoder 特例/幂等/未知工具不误伤），全量 195 通过 + 2 条件跳过

### 修复

- 交接回写命令补 `--handoff`（copy 模式 `--apply` 回指清单定位 specDir，不再找错规格目录）；ask 意图库 gen 补交接清单话术（「按交接清单生成用例」路由到 `gen --handoff`）与 handoff/platform/unit 参数提取，gen 执行分支透传 `-t/--spec-dir/--handoff` 全参数；ask 提示语补交接清单示例
- README/quick-start 补交接线流程（SpecCore done → `[SPECCORE_HANDOFF]` → `gen --handoff`），命令表 gen 行补 --handoff 示例

## 0.4.1（2026-11-05）

### 修复

- 步骤隔离协议实装：`run` 三层链每层完成输出 `[SPECTEST_STEP_DONE]` + 快照落盘（`.spectest/state/run-state.json`）；单期次 + 非 TTY（宿主 AI 会话）层间暂停输出 `[SPECTEST_NEXT_STEP]`，新增 `--resume` 断点续跑（期次不匹配拒绝续跑、层 3 完成清快照、全量回归批处理不参与暂停）——声明 19 处、实现 0 处的空头支票清零
- ask 意图库补 3 映射：`config-get`（查看配置）/ `visual-review`（视觉审查，image+question 必填走 NEEDS_INFO 不瞎编）/ `export`（导出用例合集），类型 / 映射 / 标签 / 参数表 / 执行器五面联动
- 文档诚实化：铁律 5「三态开关 auto/on/off」改为实装的双模式布尔两态；路线图 Step 8 划掉已实装项（--spec-dir / miniapp 模板 / init 环境模板）
- 删死代码：`recordHistory` + `history` 字段 + `ContextHistoryEntry` 类型（全库零消费）
- docs 补 `config --init` 参数说明

### 测试

- 意图词典守卫 20→23；spec-reader 外部数据（SpecCore 迭代目录）缺失时条件跳过，不误报失败；全量 175 通过 + 2 条件跳过

## 0.4.0（2026-10-21）

### 新功能

- `gen` 新增 `--spec-dir` 独立输入通道：自备规格目录（`{单元}/{端名}/TEST.md`，与 020-specs 同构；给迭代目录自动进 `020-specs/` 层）——SpecTest 不依赖 SpecCore 迭代目录即可消费规格，AC 缺失/空骨架照旧报缺不脑补
- 新增 miniapp 端专属 prompt 模板（生命周期 / 平台矩阵 / 分包 / 授权 / 登录态 / 缓存 / 分享回流 / 版本兼容），补齐端级定制五模板
- `init` 自动生成 `environments/test.yaml` 环境模板（baseUrl 留待填写），上手契约执行零门槛；目录结构对齐双层语义（GLOBAL/cases 全量层 + iterations 迭代层），废弃旧 `tests/{期次}` 目录

### 修复

- `--help` 帮助文本补齐遗漏的 4 个命令（contract-run / visual-review / verify / export），命令编号与注册顺序对齐
- docs/command-reference.md：新增 verify 小节、gen --spec-dir 参数、impact 参数表修正（误标 -p/-u），命令总数更新

### 文档

- ARCHITECTURE.md 收敛：未实装的预设流水线 / 三态开关 / UAT 签字 / Agent 角色体系如实标注「设计待实装」，下移 §11 路线图 Step 8——文档与实现对齐，不立空头支票

### 测试

- 补齐心脏部位保险丝：static-verify / contract-runner / framework-run / gate-checker 四个此前无测试的核心模块新增 25 个单元测试（含本地 HTTP server 驱动的契约执行真实验证），全量 177 个测试全绿


## 0.3.3（2026-10-08）

- 负责人解析新增第三事实源：SpecCore 单元级声明（`010-requirements/features/{单元}/_matrix.md` owners 段 confirmed）——配合 SpecCore v8.3.302 负责人前置设计，gen 阶段即确定，不依赖 taskify 时序
- 解析优先级：030-tasks 任务 owner → 单元级声明 → STAFFING 方向唯一映射（报缺不脑补铁律不变）

## 0.3.2（2026-10-08）

- 新增 `export` 命令（别名 ex）：导出用例合集——功能单元多选 / 全量 / 按负责人过滤，md / yaml / json 三格式，落盘 `.spectest/exports/`
- 套件层负责人设计：SUITE.yaml 新增 `owner` 字段，与 SpecCore 人员体系对齐（STAFFING.md 平台方向 + 030-tasks 子任务 owner）；任务分配优先、方向唯一成员才确定、报缺不脑补
- gen 接力提示按负责人视角注入；report 新增「负责人分布」节（owner 分组汇总套件数 / 用例数 / 平均通过率）

## 0.3.1（2026-10-08）

- 新增 docs/workflow.md / workflow.en.md：《测试工作流全解》——面向测试人员的全流程详细手册（七阶段：init → gen 接力 → run 三层 → 环境矩阵 → gate 八项 → bug 闭环 → report/summary/trend），含完整端到端示例与高频问答
- README 文档导航与 quick-start 末尾同步指引新文档
- workflow 手册新增「测试方式全景」节：六类型 × 三层执行 × 场景形态 × 边界（冒烟/回归/矩阵/复跑/重试/视觉/覆盖体检等十种场景）
## 0.3.0（2026-09-29）

### 视觉回归与视觉模型审查

- gen 接力提示新增「视觉回归要求」：前端端（h5-mobile/admin-web/app/miniapp）UI 用例须同步产出 playwright 视觉回归测试（测试名携带幂等 caseId，像素级 `toHaveScreenshot` 断言，基线走 `--update-snapshots`）
- 新增 `visual-review` 命令（别名 vr）：视觉模型审查——基线确认 / 失败 diff 分析 / 语义断言，判定 PASS/FAIL/unknown，审查记录落盘迭代层 `matrix/visual/REVIEW-*.json`
- 新增 config `visual` 段（OpenAI 兼容协议）：`enabled`（缺省关）/ `baseUrl` / `apiKey`（支持 `${VAR}` 环境变量占位，密钥不落盘）/ `model`
- 边界哲学：像素比对由 playwright 完成（确定性计算）；「看图判断」经 OpenAI 兼容协议接外部视觉模型，未配置如实报缺、人工确认基线——不内置视觉模型

### 修复

- 接力提示与错误提示中命令名不一致（`spectest visual review` → `spectest visual-review`），统一为 CLI 实际注册的命令名
## 0.2.1（2026-09-29）

- 修复：`--version` 与欢迎横幅的版本号硬编码漂移（升版后仍显示 0.1.0），改为从 package.json 动态读取，发版只改一处

## 0.2.0（2026-09-29）

- 契约执行扩展四能力：`--priority`（high=P0 冒烟）、`--case`（用例级过滤）、`--retry`（失败重试抗 flaky）、`--env` 逗号分隔环境矩阵（SIT/UAT 对比回归）
- run/contract-run 均支持上述参数；环境矩阵单环境原子，某环境缺配置只跳过该环境
- 新增 CI 模板（templates/ci/：GitHub Actions + GitLab CI），含 P0 冒烟与 gate 门禁回流
- 修复文档错植：command-reference 的 regress 段参数表误贴 contract-run 参数

## 0.1.0（2026-09-29）

首个正式文档化版本。核心能力：

### 全量层用例库（GLOBAL/cases）

- 用例资产唯一居住地迁至全量层 `.spectest/GLOBAL/cases/`，跨期次复用；迭代层只留 matrix 执行事实
- **gen 增量三态**：已有用例且规格未变 → 复用不重建（GLOBAL 资产不动）；规格版本锚变化 → 增量补充；新单元 → 全量预建
- **run 无参 = 全量回归**：跨期次逐期推进三层链（不再 fallback 当前期次）
- **旧数据迁移**：迭代层 suites 幂等迁移至全量层（move；双份时旧目录备份 `.legacy-*`）
- archive 快照随附涉及单元的全量层用例副本（自洽归档）

### 测试流水线（run）

- run 定位收敛为流水线执行器：三层链 静态验证 → 契约执行 → 宿主框架，先轻后重、失败即停
- 防假绿语义：未接入宿主框架时如实报非零退出码
- 双模式：全自动 / --interactive 每层确认；--suite 透传层 3

### ask 自然语言入口

- 20 个意图族词典（trigger +25 / pattern +35 / priority 加成，70/45 双层置信度）
- 高置信度直接执行；缺参输出 `[SPECTEST_NEEDS_INFO]` 交互提示；CLI_CMD 映射保证标记命令可被宿主 AI 直接复现

### 文档体系

- README 中英重写：面向测试人员（非技术），5 分钟上手 + 白话核心概念 + FAQ
- docs/ 中英成对：quick-start / overview / command-reference / workspace-organization
- AGENTS.md / ARCHITECTURE.md 目录组织同步全量层形态

### 质量

- 115 个单元测试全绿；E2E 覆盖 gen 接力闭环、增量复用、跨期次全量回归、旧数据迁移
