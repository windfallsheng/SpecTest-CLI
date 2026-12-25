import path from 'path';
import fs from 'fs-extra';
import yaml from 'js-yaml';
import { getGlobalCasesRoot, getIterationCasesRoot } from './trace-matrix.js';
import { resolveSpecCoreDir } from './spec-core-link.js';

/**
 * docs-gen.ts —— 基线测试文档集生成引擎（v0.9.0）
 *
 * 五份文档、两类分工（对齐 gen 的「CLI 管确定性，AI 管生成」）：
 *   确定性（CLI 从资产事实直接落盘）：
 *     SMOKE_SET.md —— P0 冒烟集名单（扫全部迭代 cases + GLOBAL 兼容的 priority=high 用例汇总）
 *     其余四份的「⚙️ 事实注入」节（端列表/类型分布/依赖线索/dbCheck 表名/extract 变量/fixtures/环境）
 *   生成性（[SPECTEST_PROMPT] AI 接力填写 AI_FILL 区，--apply 校验完成度）：
 *     STRATEGY.md        —— 测试策略总纲（分层边界/优先级判定/冒烟范围）
 *     FLOW_MAP.md        —— 跨端业务流程测试地图（业务闭环场景）
 *     NFR_BASELINE.md    —— 非功能测试基线（性能/安全/兼容指标目标值）
 *     DATA_DEPENDENCY.md —— 测试数据依赖图（初始化顺序/清理策略）
 *
 * 落盘 .spectest/GLOBAL/docs/（全量层，跨期次原则文档）。
 */

// ============================================================
// 类型定义
// ============================================================

export type DocsPartId = 'strategy' | 'flows' | 'smoke' | 'nfr' | 'data';

export interface DocPartDef {
  id: DocsPartId;
  file: string;
  title: string;
  /** 纯确定性（CLI 全量落盘，无需 AI 接力） */
  deterministic: boolean;
}

export const DOC_PARTS: DocPartDef[] = [
  { id: 'strategy', file: 'STRATEGY.md', title: '测试策略总纲', deterministic: false },
  { id: 'flows', file: 'FLOW_MAP.md', title: '跨端业务流程测试地图', deterministic: false },
  { id: 'smoke', file: 'SMOKE_SET.md', title: '回归冒烟集名单（P0 集）', deterministic: true },
  { id: 'nfr', file: 'NFR_BASELINE.md', title: '非功能测试基线', deterministic: false },
  { id: 'data', file: 'DATA_DEPENDENCY.md', title: '测试数据依赖图', deterministic: false },
];

/** 用例摘要（SMOKE_SET 与事实注入共用） */
export interface CaseSummary {
  id: string;
  name: string;
  suiteId: string;
  platform: string;
  unit: string;
  type: string;
  priority: string;
  scenario: string;
  relatedAC: string[];
  dependsOn: string[];
  hasDbCheck: boolean;
  extractVars: string[];
}

/** 套件统计（类型分布） */
export interface SuiteStat {
  platform: string;
  unit: string;
  type: string;
  caseCount: number;
}

/** 跨端依赖线索 */
export interface CrossDependency {
  caseId: string;
  fromPlatform: string;
  toCaseId: string;
  toPlatform: string;
}

export interface DocsFacts {
  /** 端列表（GLOBAL/cases 第一维事实 + PROJECT.yaml 声明补充） */
  platforms: string[];
  /** 已生成用例的端 */
  coveredPlatforms: string[];
  /** PROJECT.yaml 声明但尚无用例资产的端 */
  uncoveredPlatforms: string[];
  suites: SuiteStat[];
  /** 全量用例摘要（含全部优先级） */
  cases: CaseSummary[];
  /** priority=high 用例（P0） */
  highCases: CaseSummary[];
  /** 跨端依赖线索（dependsOn 指向其它端） */
  crossDeps: CrossDependency[];
  /** dbCheck 查询语句（表名提取来源） */
  dbCheckQueries: string[];
  /** 全部 extract 变量名（去重） */
  extractVars: string[];
  /** fixtures 目录下文件相对路径清单 */
  fixtures: string[];
  /** 环境配置文件名清单（不含 .yaml 后缀） */
  environments: string[];
}

// ============================================================
// 事实收集
// ============================================================

/** 定位 SpecCore 项目根（统一解析链：config.yaml project.specCoreDir 优先，就近向上 3 层兜底） */
function findSpecCoreRoot(projectRoot: string): string | null {
  return resolveSpecCoreDir(projectRoot);
}

/** 从 PROJECT.yaml 读声明的端列表（读不到返回 []） */
function readProjectPlatforms(projectRoot: string): string[] {
  const root = findSpecCoreRoot(projectRoot);
  if (!root) return [];
  try {
    const raw = yaml.load(fs.readFileSync(path.join(root, '.speccore', 'PROJECT.yaml'), 'utf-8'), { schema: yaml.CORE_SCHEMA }) as Record<string, unknown> | null;
    const platforms = raw?.platforms as Array<{ id?: string; name?: string }> | undefined;
    if (!Array.isArray(platforms)) return [];
    return platforms.map((p) => p?.id ?? p?.name).filter((x): x is string => typeof x === 'string' && x.length > 0);
  } catch {
    return [];
  }
}

/** 从用例 ID 提取端名（用已知端名集合前缀匹配，多段端名可靠） */
function platformOf(caseId: string, knownPlatforms: string[]): string | null {
  for (const p of knownPlatforms) {
    if (caseId.startsWith(`TS-${p}-`)) return p;
  }
  return null;
}

/** dbCheck query 提取表名（from/join/update/insert into/delete from） */
function extractTables(query: string): string[] {
  const re = /(?:from|join|update|insert\s+into|delete\s+from)\s+([a-zA-Z_][a-zA-Z0-9_]*)/gi;
  const tables = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(query)) !== null) tables.add(m[1].toLowerCase());
  return [...tables];
}

export function collectDocsFacts(projectRoot: string): DocsFacts {
  const facts: DocsFacts = {
    platforms: [],
    coveredPlatforms: [],
    uncoveredPlatforms: [],
    suites: [],
    cases: [],
    highCases: [],
    crossDeps: [],
    dbCheckQueries: [],
    extractVars: [],
    fixtures: [],
    environments: [],
  };

  // v0.9.4+: 基线文档扫全部迭代 cases（+ GLOBAL 旧数据兼容）
  const roots: string[] = [];
  const iterRoot = path.join(projectRoot, '.spectest', 'iterations');
  if (fs.existsSync(iterRoot)) {
    for (const it of fs.readdirSync(iterRoot, { withFileTypes: true })) {
      if (it.isDirectory()) roots.push(getIterationCasesRoot(projectRoot, it.name));
    }
  }
  roots.push(getGlobalCasesRoot(projectRoot));
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const pDir of fs.readdirSync(root, { withFileTypes: true })) {
      if (!pDir.isDirectory()) continue;
      if (!facts.coveredPlatforms.includes(pDir.name)) facts.coveredPlatforms.push(pDir.name);
      for (const uDir of fs.readdirSync(path.join(root, pDir.name), { withFileTypes: true })) {
        if (!uDir.isDirectory()) continue;
        const suitesRoot = path.join(root, pDir.name, uDir.name, 'suites');
        if (!fs.existsSync(suitesRoot)) continue;
        for (const sDir of fs.readdirSync(suitesRoot, { withFileTypes: true })) {
          if (!sDir.isDirectory()) continue;
          const suiteDir = path.join(suitesRoot, sDir.name);
          // SUITE.yaml 拿 type（损坏跳过）
          let suiteType = 'unit';
          try {
            const suiteRaw = yaml.load(fs.readFileSync(path.join(suiteDir, 'SUITE.yaml'), 'utf-8'), { schema: yaml.CORE_SCHEMA }) as Record<string, unknown> | null;
            if (suiteRaw && typeof suiteRaw.type === 'string') suiteType = suiteRaw.type;
          } catch { /* SUITE.yaml 缺失/损坏不阻塞 */ }
          const casesDir = path.join(suiteDir, 'cases');
          if (!fs.existsSync(casesDir)) continue;
          let caseCount = 0;
          for (const f of fs.readdirSync(casesDir)) {
            if (!f.endsWith('.yaml') && !f.endsWith('.yml')) continue;
            try {
              const raw = yaml.load(fs.readFileSync(path.join(casesDir, f), 'utf-8'), { schema: yaml.CORE_SCHEMA }) as Record<string, unknown> | null;
              if (!raw || typeof raw.id !== 'string') continue;
              caseCount++;
              const testData = (raw.testData as Record<string, unknown>) ?? {};
              const extract = (testData.extract as Record<string, unknown>) ?? {};
              const summary: CaseSummary = {
                id: raw.id,
                name: typeof raw.name === 'string' ? raw.name : raw.id,
                suiteId: typeof raw.suiteId === 'string' ? raw.suiteId : sDir.name,
                platform: pDir.name,
                unit: uDir.name,
                type: suiteType,
                priority: typeof raw.priority === 'string' ? raw.priority : 'medium',
                scenario: typeof raw.scenario === 'string' ? raw.scenario : 'happy',
                relatedAC: Array.isArray(raw.relatedAC) ? raw.relatedAC.filter((x): x is string => typeof x === 'string') : [],
                dependsOn: Array.isArray(raw.dependsOn) ? raw.dependsOn.filter((x): x is string => typeof x === 'string') : [],
                hasDbCheck: raw.dbCheck !== undefined && raw.dbCheck !== null,
                extractVars: Object.keys(extract),
              };
              facts.cases.push(summary);
              if (summary.priority === 'high') facts.highCases.push(summary);
              if (summary.hasDbCheck) {
                const db = raw.dbCheck as { query?: string };
                if (typeof db?.query === 'string') facts.dbCheckQueries.push(db.query);
              }
              for (const v of summary.extractVars) {
                if (!facts.extractVars.includes(v)) facts.extractVars.push(v);
              }
            } catch { /* 损坏用例跳过（apply 已报缺） */ }
          }
          facts.suites.push({ platform: pDir.name, unit: uDir.name, type: suiteType, caseCount });
        }
      }
    }
  }

  // 端列表 = 已覆盖 ∪ PROJECT.yaml 声明（未覆盖的单独记账）
  facts.platforms = [...facts.coveredPlatforms];
  for (const p of readProjectPlatforms(projectRoot)) {
    if (!facts.platforms.includes(p)) facts.platforms.push(p);
    if (!facts.coveredPlatforms.includes(p)) facts.uncoveredPlatforms.push(p);
  }

  // 跨端依赖线索（dependsOn 指向其它端的用例）
  for (const c of facts.cases) {
    for (const dep of c.dependsOn) {
      const toPlatform = platformOf(dep, facts.platforms);
      if (toPlatform && toPlatform !== c.platform) {
        facts.crossDeps.push({ caseId: c.id, fromPlatform: c.platform, toCaseId: dep, toPlatform });
      }
    }
  }

  // fixtures 清单（递归，相对路径）
  const fixturesDir = path.join(projectRoot, '.spectest', 'fixtures');
  if (fs.existsSync(fixturesDir)) {
    const walk = (dir: string, rel: string): void => {
      for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        if (d.isDirectory()) walk(path.join(dir, d.name), `${rel}${d.name}/`);
        else if (d.isFile()) facts.fixtures.push(`${rel}${d.name}`);
      }
    };
    walk(fixturesDir, '');
  }

  // 环境清单
  const envDir = path.join(projectRoot, '.spectest', 'environments');
  if (fs.existsSync(envDir)) {
    for (const f of fs.readdirSync(envDir)) {
      if (f.endsWith('.yaml') || f.endsWith('.yml')) facts.environments.push(f.replace(/\.(yaml|yml)$/, ''));
    }
  }

  return facts;
}

// ============================================================
// 文档生成
// ============================================================

function header(title: string, intro: string): string {
  return `# ${title}\n\n> 由 \`spectest docs\` 生成（v0.9.0）。${intro}\n`;
}

/** AI 接力填写区（apply 校验锚点） */
function aiFill(partId: string, guidance: string): string {
  return `## ✍️ AI 填写区\n\n<!-- AI_FILL:${partId}:START -->\n> TODO（AI 接力填写）\n\n${guidance}\n<!-- AI_FILL:${partId}:END -->\n`;
}

/** 事实注入：端列表 */
function platformSection(facts: DocsFacts): string {
  const lines = ['## ⚙️ 事实注入（CLI 从资产提取）', '', '### 端清单', '', '| 端名 | 用例资产 |', '|:---|:---|'];
  for (const p of facts.platforms) {
    const covered = facts.coveredPlatforms.includes(p);
    lines.push(`| \`${p}\` | ${covered ? '✅ 已生成' : '⚠️ 尚无（PROJECT.yaml 声明）'} |`);
  }
  lines.push('');
  return lines.join('\n');
}

/** 事实注入：类型分布 */
function typeDistribution(facts: DocsFacts): string {
  const dist = new Map<string, number>();
  for (const s of facts.suites) dist.set(s.type, (dist.get(s.type) ?? 0) + s.caseCount);
  if (dist.size === 0) return '### 用例类型分布\n\n> 尚无用例资产（先 `spectest gen` 生成用例）。\n';
  const lines = ['### 用例类型分布', '', '| 类型 | 用例数 |', '|:---|:---|'];
  for (const [type, count] of [...dist.entries()].sort((a, b) => b[1] - a[1])) {
    lines.push(`| \`${type}\` | ${count} |`);
  }
  lines.push('');
  return lines.join('\n');
}

/** 套件明细表 */
function suiteTable(facts: DocsFacts): string {
  if (facts.suites.length === 0) return '';
  const lines = ['### 套件清单（端 × 单元 × 类型）', '', '| 套件 | 端 | 单元 | 类型 | 用例数 |', '|:---|:---|:---|:---|:---|'];
  for (const s of facts.suites) {
    lines.push(`| \`TS-${s.platform}-${s.unit}-${s.type}\` | ${s.platform} | ${s.unit} | \`${s.type}\` | ${s.caseCount} |`);
  }
  lines.push('');
  return lines.join('\n');
}

// ── 1. SMOKE_SET（纯确定性） ──

function buildSmokeSet(facts: DocsFacts): string {
  const lines: string[] = [];
  lines.push(header('回归冒烟集名单（P0 集）', '确定性生成：扫全量层 GLOBAL/cases 全部 `priority=high` 用例汇总，无需 AI 接力。'));
  lines.push('P0 判定标准见 [STRATEGY.md](./STRATEGY.md)「优先级判定标准」节；执行方式：`spectest run --smoke`（契约层收窄 P0 快跑）。');
  lines.push('');

  const high = facts.highCases;
  lines.push('## 总览');
  lines.push('');
  lines.push(`- P0 用例：**${high.length}** 条（全量 ${facts.cases.length} 条）`);
  const byPlatform = new Map<string, number>();
  for (const c of high) byPlatform.set(c.platform, (byPlatform.get(c.platform) ?? 0) + 1);
  lines.push(`- 覆盖端：${byPlatform.size} 个（${[...byPlatform.entries()].map(([p, n]) => `${p}×${n}`).join('、') || '—'}）`);
  lines.push('');

  if (high.length === 0) {
    lines.push('> ⚠️ 当前无 priority=high 用例。基线建立后请按 STRATEGY.md 判定标准回填 P0 标记，重跑 `spectest docs` 刷新本名单。');
    lines.push('');
    return lines.join('\n');
  }

  lines.push('## 按端分组');
  lines.push('');
  for (const [platform, count] of [...byPlatform.entries()].sort()) {
    lines.push(`### ${platform}（${count} 条）`);
    lines.push('');
    lines.push('| caseId | 用例名 | 套件 | 场景 | 关联 AC | 依赖 | DB 断言 |');
    lines.push('|:---|:---|:---|:---|:---|:---|:---|');
    for (const c of high.filter((x) => x.platform === platform)) {
      const acs = c.relatedAC.length > 0 ? c.relatedAC.join(', ') : '—';
      const deps = c.dependsOn.length > 0 ? c.dependsOn.join(', ') : '—';
      lines.push(`| \`${c.id}\` | ${c.name} | \`${c.suiteId}\` | ${c.scenario} | ${acs} | ${deps} | ${c.hasDbCheck ? '✅' : '—'} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// ── 2. STRATEGY ──

function buildStrategyDoc(facts: DocsFacts): string {
  const lines: string[] = [];
  lines.push(header('测试策略总纲', '跨期次测试原则（分层边界/优先级判定/冒烟范围），单期次计划见 `.spectest/iterations/{期次}/plans/`。'));
  lines.push(platformSection(facts));
  lines.push(typeDistribution(facts));
  lines.push(suiteTable(facts));
  lines.push(aiFill('strategy', `撰写要点（结合上方事实注入）：\n\n1. **分端测试层次定义**：逐端定义测试层次与边界——前端端（如 h5-mobile/admin-web）：e2e 覆盖范围（哪些业务闭环）、与后端契约层的分工、纯 UI 单测边界；服务端（如 booking-service）：api 契约层与单元/集成测试边界、mock 与真依赖的取舍。\n2. **各层执行频率**：定义每次提交/每次构建/每次部署/每个期次各跑哪一层（三层链静态验证/契约执行/宿主框架的触发节奏）。\n3. **优先级判定标准**：定义 P0（high）判据（如：核心交易链、资金/库存变更、不可回滚操作、P0 缺陷相关 AC），P1/P2 判据。\n4. **冒烟集范围**：冒烟集（SMOKE_SET.md）的选取原则、变更时增删流程、与 --smoke 命令的关系。`));
  return lines.join('\n');
}

// ── 3. FLOW_MAP ──

function buildFlowMapDoc(facts: DocsFacts): string {
  const lines: string[] = [];
  lines.push(header('跨端业务流程测试地图', '前后端联动的业务闭环场景（单端用例是零件，业务流是装配图）。'));
  lines.push(platformSection(facts));
  if (facts.crossDeps.length > 0) {
    lines.push('### 跨端依赖线索（dependsOn 提取）', '', '| 用例 | 端 | 依赖用例 | 依赖端 |', '|:---|:---|:---|:---|');
    for (const d of facts.crossDeps) {
      lines.push(`| \`${d.caseId}\` | ${d.fromPlatform} | \`${d.toCaseId}\` | ${d.toPlatform} |`);
    }
    lines.push('');
  } else {
    lines.push('### 跨端依赖线索\n\n> 暂无跨端 dependsOn 引用（可在用例 `dependsOn` 声明跨端前置用例后重跑本命令提取）。\n');
  }
  lines.push(aiFill('flows', `撰写要点（结合上方事实注入）：\n\n1. 逐条枚举业务闭环场景，编号 \`FLOW-001\`、\`FLOW-002\`…，每个闭环含：\n   - **参与者端**：涉及哪些端（如 h5-mobile → booking-service → 数据库）\n   - **触发点**：用户操作 / 定时任务 / 外部回调\n   - **步骤序列**：端到端步骤（每步标注锚定用例 caseId，无用例则标「缺口」）\n   - **数据流转**：关键数据在各端间的传递与落库（关联 DATA_DEPENDENCY.md）\n2. 优先覆盖：跨端依赖线索表中已出现的用例组合；核心交易/资金/库存类闭环。\n3. 缺口处理：闭环中缺用例的步骤列入「待补用例清单」，后续 \`spectest gen\` 补。`));
  return lines.join('\n');
}

// ── 4. NFR_BASELINE ──

function buildNfrDoc(facts: DocsFacts): string {
  const perf = facts.suites.filter((s) => s.type === 'performance').reduce((s, x) => s + x.caseCount, 0);
  const sec = facts.suites.filter((s) => s.type === 'security').reduce((s, x) => s + x.caseCount, 0);
  const lines: string[] = [];
  lines.push(header('非功能测试基线', '性能/安全/兼容指标目标值与判定标准。'));
  lines.push('### 现有非功能用例', '', '| 类型 | 用例数 |', '|:---|:---|', `| performance | ${perf} |`, `| security | ${sec} |`, '');
  lines.push(aiFill('nfr', `撰写要点（结合上方事实注入）：\n\n1. **性能指标目标值**：核心接口 RT（P50/P95/P99）、吞吐（QPS/TPS）、并发上限；性能用例（type=performance）的通过阈值（如 P95 RT ≤ 500ms）。\n2. **安全基线**：越权路径清单（横向越权/纵向越权）、注入防护（SQL/XSS/命令）、敏感数据脱敏、认证与密钥管理；对应 security 类型用例的覆盖要求。\n3. **兼容性矩阵**：前端端浏览器/设备矩阵（如 Chrome 最新两版 / Safari / iOS / Android 主流机型）、分辨率断点；后端端运行时版本矩阵（Node/Java 等）。\n4. **判定标准**：每项指标给出「达标/告警/不达标」三档阈值。`));
  return lines.join('\n');
}

// ── 5. DATA_DEPENDENCY ──

function buildDataDependencyDoc(facts: DocsFacts): string {
  const lines: string[] = [];
  lines.push(header('测试数据依赖图', '跨服务数据初始化顺序与清理策略（fixtures/提取事实 + dbCheck 表名提取）。'));

  lines.push('### 环境清单', '');
  if (facts.environments.length > 0) {
    for (const e of facts.environments) lines.push(`- \`${e}\`（environments/${e}.yaml）`);
  } else {
    lines.push('> 暂无环境配置（environments/ 目录为空）。');
  }
  lines.push('');

  lines.push('### fixtures 资产', '');
  if (facts.fixtures.length > 0) {
    for (const f of facts.fixtures) lines.push(`- \`${f}\``);
  } else {
    lines.push('> 暂无 fixtures 资产。');
  }
  lines.push('');

  lines.push('### dbCheck 触达的表', '');
  const tables = new Set<string>();
  for (const q of facts.dbCheckQueries) for (const t of extractTables(q)) tables.add(t);
  if (tables.size > 0) {
    lines.push([...tables].sort().map((t) => `- \`${t}\``).join('\n'));
  } else {
    lines.push('> 暂无 dbCheck 断言（用例声明 `dbCheck.query` 后重跑本命令提取）。');
  }
  lines.push('');

  lines.push('### extract 变量', '');
  if (facts.extractVars.length > 0) {
    lines.push(facts.extractVars.sort().map((v) => `- \`{{${v}}}\``).join('\n'));
  } else {
    lines.push('> 暂无 extract 变量提取。');
  }
  lines.push('');

  lines.push(aiFill('data', `撰写要点（结合上方事实注入）：\n\n1. **初始化顺序**：按表/实体依赖关系给出测试数据初始化顺序（如：先造用户与商品，再造订单；跨服务数据标注所属端）。\n2. **清理策略**：逐环境（上方环境清单）定义清理策略（TRUNCATE 顺序 / 软删除 / 快照回滚），与 environments/{env}.yaml 的清理字段保持一致。\n3. **依赖图**：用 mermaid 绘制实体依赖图（erDiagram 或 flowchart），标注跨端边界。\n4. **占位变量**：说明 extract 变量（上方清单）在用例间的传递链。`));
  return lines.join('\n');
}

/** 按 partId 生成文档内容 */
export function buildDoc(partId: DocsPartId, facts: DocsFacts): string {
  switch (partId) {
    case 'smoke': return buildSmokeSet(facts);
    case 'strategy': return buildStrategyDoc(facts);
    case 'flows': return buildFlowMapDoc(facts);
    case 'nfr': return buildNfrDoc(facts);
    case 'data': return buildDataDependencyDoc(facts);
  }
}

export function getDocsDir(projectRoot: string): string {
  return path.join(projectRoot, '.spectest', 'GLOBAL', 'docs');
}

// ============================================================
// apply 校验
// ============================================================

export interface DocsApplyResult {
  checked: { file: string; title: string; filled: boolean }[];
  /** 仍待 AI 填写的文档文件 */
  pending: string[];
}

/**
 * 校验各文档 AI_FILL 区是否已填写（区内容还含 `> TODO` 占位 = 待填）。
 * 纯确定性文档（SMOKE_SET）无 AI 区，恒为已填。
 */
export function checkDocsFilled(projectRoot: string, parts: DocPartDef[]): DocsApplyResult {
  const result: DocsApplyResult = { checked: [], pending: [] };
  const docsDir = getDocsDir(projectRoot);
  for (const part of parts) {
    const file = path.join(docsDir, part.file);
    if (!fs.existsSync(file)) {
      result.checked.push({ file: part.file, title: part.title, filled: false });
      result.pending.push(part.file);
      continue;
    }
    if (part.deterministic) {
      result.checked.push({ file: part.file, title: part.title, filled: true });
      continue;
    }
    const content = fs.readFileSync(file, 'utf-8');
    const re = new RegExp(`<!-- AI_FILL:${part.id}:START -->([\\s\\S]*?)<!-- AI_FILL:${part.id}:END -->`, 'g');
    let filled = false;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content)) !== null) {
      if (!/^\s*> TODO/m.test(m[1])) filled = true;
    }
    if (!filled) result.pending.push(part.file);
    result.checked.push({ file: part.file, title: part.title, filled });
  }
  return result;
}
