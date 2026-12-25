import path from 'path';
import fs from 'fs-extra';
import { Spinner, logger } from '../utils/logger.js';
import { i18n } from '../i18n/index.js';
import { ensureProjectRoot, findProjectRoot } from '../core/context.js';
import { linkSpecCoreDir } from '../core/spec-core-link.js';

/** 版本号从 package.json 动态读取（发版只改一处，杜绝硬编码漂移） */
const CURRENT_VERSION: string = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const pkg = require(path.join(__dirname, '..', '..', 'package.json')) as { version: string };
    return pkg.version;
  } catch {
    return '0.0.0';
  }
})();

export interface InitOptions {
  force?: boolean;
  /** @deprecated v0.7.1+：期次绑定改用 `spectest iteration create -n <期次>`；本参数仅兼容旧脚本 */
  iteration?: string;
  /** 指定 AI 工具（逗号分隔，默认全部）: cursor | trae | trae-cn | windsurf | claude | codebuddy | qoder */
  tools?: string;
  /** 增量升级项目 Skill/命令文件（不重置配置，不重建目录） */
  update?: boolean;
  /** v0.5.1+: 登记全局注册表（SpecCore 项目绝对路径 → 本 SpecTest 工作区），多项目交接定位 */
  register?: string;
}

/**
 * 初始化测试项目
 * 创建 .spectest/ 目录结构，与 .speccore/ 同级
 */
export async function initCommand(options: InitOptions): Promise<void> {
  const projectRoot = findProjectRoot() || process.cwd();
  const spectestDir = path.join(projectRoot, '.spectest');

  // v0.5.1+: --register 登记全局注册表（不初始化；供 Speccore done 三层解析兜底）
  if (options.register) {
    const entry = writeRegistryEntry(options.register, projectRoot);
    logger.info(`📇 已登记 SpecTest 工作区映射: ${entry.specCoreDir} → ${entry.spectestDir}`);
    logger.info('   Speccore done 生成交接清单时将在三层解析（配置/约定/注册表）中命中本工作区。');
    // v0.9.2+: 双写之二——项目级关联（config.yaml project.specCoreDir，供 spectest 正向定位 SpecCore）
    if (fs.existsSync(spectestDir)) {
      const linked = linkSpecCoreDir(projectRoot, options.register);
      logger.info(`🔗 已写入项目级关联: project.specCoreDir = ${linked}`);
      logger.info('   spectest 读端列表/迭代目录/020-specs 时零猜测定位该 SpecCore 项目。');
    } else {
      logger.warn('⚠️  工作区尚未初始化（无 .spectest），仅登记全局注册表；先 spectest init 再 --register 可双写项目级关联。');
    }
    return;
  }

  // --update：增量升级 Skill/命令文件（不重置配置，不重建目录）
  if (options.update) {
    if (!fs.existsSync(spectestDir)) {
      logger.warn('测试项目尚未初始化。请先运行: spectest init');
      return;
    }
    const result = createToolIntegrations(projectRoot, options.tools);
    logger.info(`🎯 目标工具: ${result.tools.join(', ') || '无'}`);
    logger.info(`🤖 已部署 ${result.skills} 个 Skill（.agents/skills/）+ 命令文件（${result.tools.join(' / ')}）`);
    await checkCliUpdate(projectRoot);
    return;
  }

  // 检查是否已初始化
  if (fs.existsSync(spectestDir) && !options.force) {
    logger.warn('测试项目已存在。使用 --force 强制重新初始化。');
    return;
  }

  const spinner = new Spinner(i18n.t('cmd.init.start'));
  spinner.start();

  try {
    // v0.7.1+：init 只初始化工作区（.spectest/）；期次锚点与绑定由 spectest iteration create 负责
    createDirectoryStructure(spectestDir);
    createConfig(spectestDir);

    // 生成环境模板（契约执行上手零门槛，baseUrl 留待用户填写）
    createEnvironmentTemplate(spectestDir);

    // 部署 Skill/命令文件（对齐 SpecCore：.agents/skills 通用 + 各工具 commands + qoder rules）
    const integrations = createToolIntegrations(projectRoot, options.tools);
    logger.info(`🤖 已部署 ${integrations.skills} 个 Skill（.agents/skills/）+ 命令文件（${integrations.tools.join(' / ')}）`);

    spinner.stop(`✅ ${i18n.t('cmd.init.success')}`);
    await checkCliUpdate(projectRoot);

    if (options.iteration) {
      // --iteration 弃用兼容：初始化 + 自动绑定（等价 init && iteration create -n）
      const { createIterationAnchor } = await import('./iteration.js');
      const anchor = createIterationAnchor(projectRoot, options.iteration);
      logger.warn(`⚠️  --iteration 已弃用：期次绑定请改用 \`spectest iteration create -n ${options.iteration}\`（本参数后续版本将移除）`);
      showNextSteps(options.iteration, anchor.specCoreIterationDir);
    } else {
      const detected = detectIteration(projectRoot);
      if (detected) {
        logger.info(`🔍 检测到 Speccore 当前期次：${detected}`);
        showNextSteps(detected);
      } else {
        showNextSteps(undefined);
      }
    }
  } catch (error) {
    spinner.fail(`${i18n.t('cmd.init.fail')}: ${error}`);
    throw error;
  }
}

/**
 * 自动检测期次
 */
function detectIteration(projectRoot: string): string | undefined {
  // 从 .speccore/local/context.json 读取
  const contextPath = path.join(projectRoot, '.speccore', 'local', 'context.json');
  if (fs.existsSync(contextPath)) {
    try {
      const context = fs.readJsonSync(contextPath);
      if (context.currentIteration) {
        return context.currentIteration;
      }
    } catch { /* ignore */ }
  }

  // 扫描期次目录
  const entries = fs.readdirSync(projectRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && /^期次-/.test(entry.name)) {
      return entry.name.replace('期次-', '');
    }
  }

  return undefined;
}

/**
 * 创建目录结构
 */
function createDirectoryStructure(baseDir: string): void {
  // v0.9.4+: 用例资产按迭代存放（iterations/{期次}/cases，由 gen 预建骨架时创建）；
  // GLOBAL/cases 不再创建（旧版目录仅作兼容读取，迁移后自然消失）
  const dirs = [
    baseDir,
    path.join(baseDir, 'local'),
    path.join(baseDir, 'environments'),
    path.join(baseDir, 'fixtures'),
    path.join(baseDir, 'templates'),
    path.join(baseDir, 'reports'),
    path.join(baseDir, 'plans'),
    path.join(baseDir, 'bugs'),
    path.join(baseDir, 'iterations'),
    path.join(baseDir, 'archive'),
    path.join(baseDir, 'trend'),
    // v0.7.1+：期次锚点（iterations/{期次}/）由 spectest iteration create 创建
  ];

  for (const dir of dirs) {
    fs.ensureDirSync(dir);
  }
}

/**
 * 创建初始配置
 */
function createConfig(baseDir: string): void {
  // config.yaml 标准：只承载会改变 CLI 判定结果的参数（门禁阈值/流水线行为）
  const config = {
    gate: { coverageThreshold: 80, passRateThreshold: 90 },
    pipeline: { interactive: false, defaultEnv: 'test' },
  };

  fs.writeFileSync(
    path.join(baseDir, 'config.yaml'),
    '# Spectest 项目配置\n' +
    '# 阈值优先级：CLI 参数 > 本文件 > 内置默认值\n\n' +
    'gate:\n' +
    `  coverageThreshold: ${config.gate.coverageThreshold}\n` +
    `  passRateThreshold: ${config.gate.passRateThreshold}\n` +
    'pipeline:\n' +
    `  interactive: ${config.pipeline.interactive}\n` +
    `  defaultEnv: ${config.pipeline.defaultEnv}\n`,
    'utf-8'
  );
}

/**
 * 生成环境模板：environments/test.yaml（baseUrl 留空位，供契约执行 --env test 使用）
 */
function createEnvironmentTemplate(baseDir: string): void {
  const envFile = path.join(baseDir, 'environments', 'test.yaml');
  if (fs.existsSync(envFile)) return; // 幂等：用户已填写的环境不覆盖

  const content = [
    '# 测试环境配置（契约执行 target：spectest run --env test）',
    '# baseUrl 为契约执行目标基址，替换为真实服务地址后生效',
    '# 更多环境：复制本文件为 {env}.yaml（如 sit.yaml），--env sit 切换',
    'baseUrl: http://localhost:8080  # TODO: 替换为真实服务地址',
    'timeoutMs: 5000',
    '# 公共请求头：支持 ${VAR} 环境变量占位（执行时从 process.env 解析，缺变量如实报缺）',
    'headers:',
    '  Content-Type: application/json',
    "  # Authorization: Bearer ${TOKEN}",
    '',
  ].join('\n');

  fs.writeFileSync(envFile, content, 'utf-8');
  logger.info(`📄 已生成环境模板：.spectest/environments/test.yaml（baseUrl 待填写）`);
}

/**
 * 升级检测：npm 上有新版本时提示（缓存 24h，网络失败静默跳过）
 * 对齐 speccore init 的升级提示机制（npm update -g spectest-cli）
 */
async function checkCliUpdate(projectRoot: string): Promise<void> {
  try {
    const { execSync } = require('child_process');
    const cachePath = path.join(projectRoot, '.spectest', 'local', 'version-check.json');

    let latest: string | null = null;
    let shouldCheck = true;
    if (fs.existsSync(cachePath)) {
      try {
        const cache = fs.readJsonSync(cachePath) as { latest?: string; checkedAt?: string };
        const age = cache.checkedAt ? Date.now() - new Date(cache.checkedAt).getTime() : Infinity;
        if (cache.latest && age < 24 * 3600 * 1000) {
          latest = cache.latest;
          shouldCheck = false;
        }
      } catch { /* 缓存损坏，重新检查 */ }
    }

    if (shouldCheck) {
      latest = execSync('npm view spectest-cli version', { encoding: 'utf-8', timeout: 8000, stdio: 'pipe' }).trim();
      fs.ensureDirSync(path.dirname(cachePath));
      fs.writeJsonSync(cachePath, { latest, checkedAt: new Date().toISOString() });
    }

    if (latest && isNewerVersion(latest, CURRENT_VERSION)) {
      logger.info('');
      logger.info(`🎉 发现新版本: v${latest}（当前: v${CURRENT_VERSION}）`);
      logger.info(`   👉 升级命令: npm update -g spectest-cli`);
      logger.info(`   📖 更新日志: https://www.npmjs.com/package/spectest-cli`);
    }
  } catch { /* 网络检查失败，静默跳过 */ }
}

/** semver 比较：latest > current 返回 true（导出供单元测试） */
export function isNewerVersion(latest: string, current: string): boolean {
  const a = latest.replace(/^v/, '').split('.').map(Number);
  const b = current.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) > (b[i] ?? 0)) return true;
    if ((a[i] ?? 0) < (b[i] ?? 0)) return false;
  }
  return false;
}

/**
 * 显示下一步提示
 */
function showNextSteps(iteration?: string, specCoreIterationDir?: string | null): void {
  const stepLines = iteration
    ? `  1️⃣  生成测试用例
      spectest gen --iteration ${iteration}

  2️⃣  检测覆盖缺口
      spectest gap --iteration ${iteration}

  3️⃣  查看测试状态
      spectest status`
    : `  1️⃣  创建/绑定期次（对齐 speccore iteration create）
      spectest iteration create -n <期次名>

  2️⃣  生成测试用例
      spectest gen --iteration <期次>

  3️⃣  查看测试状态
      spectest status`;
  const coreHint = iteration && specCoreIterationDir === null
    ? `
⚠️  未找到 SpecCore 迭代目录（020-specs）——gen/run 前请先创建 SpecCore 迭代（speccore iteration create），或使用 --spec-dir 独立规格通道。`
    : '';
  console.log(`
${'─'.repeat(50)}
📋 下一步操作：

${stepLines}
${coreHint}
${'─'.repeat(50)}
`);
}


// ============================================================
// Skill/命令文件部署（对齐 SpecCore createToolIntegrations）
// ============================================================

/** 工具目录映射（qoder 除外：走 .agents/skills 通用目录 + .qoder/rules） */
const TOOL_DIRS: Record<string, string> = {
  claude: '.claude',
  codebuddy: '.codebuddy',
  cursor: '.cursor',
  trae: '.trae',
  'trae-cn': '.trae-cn',
  windsurf: '.windsurf',
};

/** 部署结果：skills = .agents/skills 下 Skill 数量；tools = 实际适配的工具清单 */
export interface ToolIntegrationResult {
  skills: number;
  tools: string[];
}

/**
 * 部署 Skill 与命令文件到项目（幂等，重跑覆盖）：
 * 1. .agents/skills/test-* → 项目 .agents/skills/（通用目录，Qoder 等 IDE 自动读取，无条件部署）
 * 2. templates/slash-commands/test-*.md → 各指定工具的 commands/ 目录
 * 3. qoder 特例：不写 .qoder/commands（Qoder 原生支持 .agents/skills 标准目录），写 .qoder/rules/spectest.md
 */
/** 全局注册表路径（SpecCore 项目根 → SpecTest 工作区；SpecCore resolveSpectestDir 消费） */
export const REGISTRY_PATH = path.join(require('os').homedir(), '.spectest', 'projects.json');

/**
 * v0.5.1+: 登记 SpecCore 项目 → SpecTest 工作区映射到全局注册表。
 * 幂等：同 key 覆盖更新；其他项目条目保留。
 */
export function writeRegistryEntry(
  specCoreDir: string,
  spectestDir: string,
  registryPath: string = REGISTRY_PATH,
): { specCoreDir: string; spectestDir: string } {
  const specCoreAbs = path.resolve(specCoreDir);
  const spectestAbs = path.resolve(spectestDir);
  let registry: Record<string, string> = {};
  if (fs.existsSync(registryPath)) {
    try {
      registry = fs.readJsonSync(registryPath) as Record<string, string>;
    } catch {
      registry = {}; // 注册表损坏则重建
    }
  }
  registry[specCoreAbs] = spectestAbs;
  fs.ensureDirSync(path.dirname(registryPath));
  fs.writeJsonSync(registryPath, registry, { spaces: 2 });
  return { specCoreDir: specCoreAbs, spectestDir: spectestAbs };
}

export function createToolIntegrations(projectRoot: string, toolFilter?: string): ToolIntegrationResult {
  const filter = toolFilter ? toolFilter.split(',').map(t => t.trim()) : null;

  // 1. 部署 .agents/skills/（通用目录，无条件）
  // 源目录双形态（v0.9.1 修复）：发布包为 dist/.agents/skills（__dirname=dist/commands 上跳一层）；
  // 开发态 ts-node 直跑 src/commands 时为仓库根 .agents/skills（上跳两层）。
  // 旧版只拼 '../../.agents/skills'，发布包根无 .agents（files 不含），导致部署 0 个 Skill 且静默。
  const skillsCandidates = [
    path.join(__dirname, '..', '.agents', 'skills'),
    path.join(__dirname, '..', '..', '.agents', 'skills'),
  ];
  const srcSkills = skillsCandidates.find(c => fs.existsSync(c)) ?? skillsCandidates[1];
  const destSkills = path.join(projectRoot, '.agents', 'skills');
  let skills = 0;
  if (fs.existsSync(srcSkills)) {
    fs.copySync(srcSkills, destSkills, { overwrite: true });
    skills = fs.readdirSync(srcSkills).filter(d => {
      try { return fs.statSync(path.join(srcSkills, d)).isDirectory(); } catch { return false; }
    }).length;
  } else {
    logger.warn(`⚠️ 未找到 Skill 源目录（${skillsCandidates.join(' / ')}），已跳过 .agents/skills 部署`);
  }

  // 2. slash 命令部署到指定工具（qoder 除外）
  // 过滤语义对齐 SpecCore：指定 trae 时同时匹配 trae-cn
  const tools = Object.keys(TOOL_DIRS).filter(t =>
    !filter || filter.includes(t) || filter.includes(t.replace('-cn', ''))
  );
  const cmdsCandidates = [
    path.join(__dirname, '..', 'templates', 'slash-commands'),
    path.join(__dirname, '..', '..', 'templates', 'slash-commands'),
  ];
  const srcCmds = cmdsCandidates.find(c => fs.existsSync(c)) ?? cmdsCandidates[1];
  if (fs.existsSync(srcCmds)) {
    const cmdFiles = fs.readdirSync(srcCmds).filter(f => f.endsWith('.md'));
    for (const tool of tools) {
      const cmdDir = path.join(projectRoot, TOOL_DIRS[tool], 'commands');
      fs.ensureDirSync(cmdDir);
      for (const f of cmdFiles) {
        fs.copySync(path.join(srcCmds, f), path.join(cmdDir, f), { overwrite: true });
      }
    }
  }

  // 3. qoder 特例：rules 文件（Qoder 自动读取 .qoder/rules/）
  const hasQoder = !filter || filter.includes('qoder') || filter.includes('qcoder');
  if (hasQoder) {
    const rulesDir = path.join(projectRoot, '.qoder', 'rules');
    fs.ensureDirSync(rulesDir);
    fs.writeFileSync(
      path.join(rulesDir, 'spectest.md'),
      `# SpecTest 规则
- 测试意图统一交给 spectest ask 引擎识别与编排
- 完整协议见 .agents/skills/test-*/SKILL.md
`,
      'utf-8'
    );
  }

  return { skills, tools: [...tools, ...(hasQoder ? ['qoder'] : [])] };
}
