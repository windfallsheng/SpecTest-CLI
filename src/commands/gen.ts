import { Spinner, logger } from '../utils/logger.js';
import { ensureProjectRoot, loadContext, updateContext } from '../core/context.js';
import { loadConfig, saveConfig } from '../core/config.js';
import { prebuildSuites, type TestTypeName, type SkeletonOptions } from '../core/suite-skeleton.js';
import { buildGenRelayPrompt, type HandoffRelayContext } from '../core/relay-prompt.js';
import { scanCodeWhitebox } from '../core/code-scan.js';
import { applyGeneratedCases } from '../core/suite-apply.js';
import { readHandoffManifest, type ParsedHandoff } from '../core/handoff-reader.js';
import { slugify } from '../core/spec-reader.js';
import { syncSpecSnapshot } from '../core/spec-snapshot.js';
import path from 'path';

export interface GenOptions {
  iteration?: string;
  platform?: string;
  unit?: string;
  type?: TestTypeName;
  /** AI 接力后的回写模式 */
  apply?: boolean;
  /** 独立输入通道：自备规格目录（与 020-specs 同构 {单元}/{端名}/TEST.md） */
  specDir?: string;
  /** SpecCore 交接清单（TEST_HANDOFF.md）：期次/范围/specDir 由清单权威声明 */
  handoff?: string;
  /** v0.5.1+: SpecTest 工作区目录（免 cd 执行：在 SpecCore 目录里也能一条命令带两路径） */
  projectDir?: string;
  /** v0.7.0+（L2）：源码目录白盒扫描（分支/异常/非常规线索喂给接力 AI） */
  codeDir?: string;
}

/**
 * 生成测试用例（骨架预建 + AI 接力）
 *
 * 模式一（默认）：CLI 预建骨架（矩阵登记 + SUITE.yaml + 端专属模板指令）
 *                → 输出 [SPECTEST_PROMPT] → exitCode 10（宿主 AI 接力生成用例）
 * 模式二（--apply）：AI 生成用例后回写（zod 校验 → 矩阵登记 → 索引重建 → 完成度门卫）
 *
 * --handoff：消费 SpecCore done 收尾生成的 TEST_HANDOFF.md——
 *   清单五节确定性解析 → pending_fixes 门卫（报缺不脑补）→ 清单范围定向骨架
 *   → 用例执行状态（✅/❌/⚠️）回流接力 prompt（失败任务回归重点）。
 */
export async function genCommand(options: GenOptions): Promise<void> {
  // v0.5.1+: --project-dir 指定 SpecTest 工作区（免 cd；默认向上找 .spectest）
  const projectRoot = options.projectDir ? path.resolve(options.projectDir) : ensureProjectRoot();
  const context = loadContext(projectRoot);

  // ── 交接清单通道：SpecCore TEST_HANDOFF.md（范围/期次/specDir 权威声明）──
  let handoff: ParsedHandoff | null = null;
  if (options.handoff) {
    try {
      handoff = readHandoffManifest(options.handoff);
    } catch (error) {
      logger.error(`交接清单读取失败：${error instanceof Error ? error.message : error}`);
      process.exit(1);
    }
    // v0.5.1+: 反向校验——清单声明的工作区与当前不一致时 warn（防止切错工作区）
    if (handoff.spectestDir && path.resolve(handoff.spectestDir) !== projectRoot) {
      logger.warn(`⚠️ 交接清单声明 SpecTest 工作区: ${handoff.spectestDir}`);
      logger.warn(`   当前执行目录: ${projectRoot}——如不符请确认（或加 --project-dir 指定）`);
    }
    // v0.5.1+: 部署状态提示（清单第三节声明；未部署不阻断 gen——用例基于规格，执行阶段才校验）
    if (handoff.deploy) {
      logger.info(`✅ 交接清单声明部署已就绪: env ${handoff.deploy.env} | 部署时间: ${handoff.deploy.time}`);
    } else {
      logger.warn('⚠️ 交接清单未发现部署记录——契约测试（真 HTTP）需先完成部署（speccore deploy）；纯框架测试可跳过');
    }
    // v0.5.1+: 环境锚定——清单声明的目标环境写入 pipeline.defaultEnv（run 免传 --env）
    if (handoff.testEnv) {
      const cfg = loadConfig(projectRoot);
      if (cfg.pipeline.defaultEnv !== handoff.testEnv) {
        cfg.pipeline.defaultEnv = handoff.testEnv;
        saveConfig(projectRoot, cfg);
        logger.info(`🎯 目标测试环境已锚定: pipeline.defaultEnv → ${handoff.testEnv}（清单声明，run 免传 --env）`);
      } else {
        logger.info(`🎯 目标测试环境已锚定: ${handoff.testEnv}（清单声明）`);
      }
    }
  }

  const iteration = options.iteration || handoff?.iteration || context.currentIteration;

  if (!iteration) {
    logger.error('请指定期次名称：spectest gen -i <期次>');
    process.exit(1);
  }

  // 期次以清单为准（-i 冲突时提示，不静默）
  if (handoff && options.iteration && options.iteration !== handoff.iteration) {
    logger.warn(`⚠️ -i ${options.iteration} 与交接清单期次 ${handoff.iteration} 不一致，以清单为准`);
  }

  // ── 交接门卫：pending_fixes 报缺不脑补（apply 与接力两条路统一拦截）──
  if (handoff) {
    if (handoff.pendingFixes.length > 0) {
      logger.error(`⛔ 交接清单存在 ${handoff.pendingFixes.length} 项待补充事实源（报缺不脑补），拒绝生成：`);
      for (const p of handoff.pendingFixes) logger.error(`   - [ ] ${p}`);
      console.log('');
      logger.info('请先在 SpecCore 侧修复事实源（补需求/重跑 analyze/重跑 done 刷新清单），再重新 gen。');
      process.exit(1);
    }
    if (handoff.missingSpecs.length > 0) {
      logger.error('⛔ 清单声明的规格无 TEST.md 可锚（报缺不脑补），拒绝生成：');
      for (const m of handoff.missingSpecs) logger.error(`   - ${m.unitDir}/${m.platform}`);
      console.log('');
      logger.info('请先在 SpecCore 侧完成该单元该端的用例规格（analyze），重跑 done 刷新清单。');
      process.exit(1);
    }
    if (handoff.specPairs.length === 0) {
      logger.error('⛔ 交接清单无用例规格——请先完成 SpecCore analyze 阶段');
      process.exit(1);
    }
  }

  // ── 模式二：apply 回写 ──
  if (options.apply) {
    const spinner = new Spinner('正在校验并回写用例...');
    spinner.start();
    try {
      const result = applyGeneratedCases(projectRoot, iteration, {
        platform: options.platform,
        unit: options.unit,
        testType: options.type,
        specDir: handoff ? handoff.manifestDir : options.specDir,
      });
      spinner.stop('');
      displayApplyResult(projectRoot, iteration, result);
      return;
    } catch (error) {
      spinner.fail(`回写失败：${error}`);
      process.exit(1);
    }
  }

  // v0.9.6+: 需求源快照同步——拷贝 speccore 需求资产到迭代层（覆盖刷新），
  // 之后 prebuild/apply 经 findIterationDir 读快照（拷贝为准），可脱离 speccore 独立跑
  const snap = syncSpecSnapshot(projectRoot, iteration);
  if (snap.source) {
    if (snap.first) {
      logger.info(`📦 需求源首次拷贝到迭代层 spec-snapshot/（${snap.copied} 个文件）：${snap.source}`);
    } else if (snap.changed > 0) {
      logger.info(`🔄 与上次快照差异 ${snap.changed} 处，已覆盖同步（源→快照）：${snap.source}`);
    } else {
      logger.info(`✅ 与上次快照一致，无变更（${snap.copied} 个文件）：${snap.source}`);
    }
  } else {
    logger.warn('⚠️ 未找到 speccore 实时源——沿用现有需求快照独立跑（如无快照，请先 gen --handoff 交接或配置 project.specCoreDir）');
  }

  // ── 模式一：骨架预建 + AI 接力 ──
  const spinner = new Spinner('正在扫描 Spec 并预建骨架...');
  spinner.start();

  let result;
  try {
    const opts: SkeletonOptions = {
      platform: options.platform,
      unit: options.unit,
      testType: options.type,
      specDir: handoff ? handoff.manifestDir : options.specDir,
    };
    result = prebuildSuites(projectRoot, iteration, opts);
    spinner.stop('');
  } catch (error) {
    spinner.fail(`骨架预建失败：${error}`);
    process.exit(1);
  }

  // ── 交接范围收窄：清单声明的 (单元, 端) 对是唯一范围（清单外不生成）──
  if (handoff) {
    const wanted = new Set(handoff.specPairs.map((p) => `${slugify(p.unitDir)}::${p.platform}`));
    result = { ...result, prepared: result.prepared.filter((p) => wanted.has(`${p.unitSlug}::${p.platform}`)) };

    const found = new Set(result.prepared.map((p) => `${p.unitSlug}::${p.platform}`));
    const missing = handoff.specPairs.filter((p) => !found.has(`${slugify(p.unitDir)}::${p.platform}`));
    if (missing.length > 0) {
      logger.error('⛔ 清单声明的规格在交接目录中缺失（报缺不脑补），拒绝生成：');
      for (const m of missing) logger.error(`   - ${m.unitDir}/${m.platform}（${m.testRelPath}）`);
      console.log('');
      logger.info('请检查交接模式：reference 模式下确认 SpecCore 迭代目录完整；copy 模式下确认交付物已复制到位。');
      process.exit(1);
    }
  }

  // ── 增量拆分：已有用例且 spec 未变的套件复用（全量层资产），不进接力清单 ──
  const toRelay = result.prepared.filter((p) => !p.reused);
  const reusedSuites = result.prepared.filter((p) => p.reused);

  // 概要报告
  displayPrebuildSummary(toRelay.length, reusedSuites.length, result.specGaps.length);
  for (const p of toRelay) {
    logger.info(`  ${p.suiteId}（AC×${p.acCount}${p.acChanged ? '，AC 已变化，增量补充' : '，新套件'}）`);
  }
  for (const p of reusedSuites) {
    logger.info(`  ${p.suiteId}（AC×${p.acCount}，已有用例×${p.existingCaseCount}，复用不重建）`);
  }

  if (result.prepared.length === 0) {
    if (result.specGaps.length > 0) {
      logger.warn('所有单元均为 SPEC-SKELETON 骨架：请先完成 SpecCore analyze，再回来生成用例');
      process.exit(1);
    }
    logger.warn('没有匹配的单元可生成');
    process.exit(1);
  }

  // 更新上下文
  updateContext({ currentIteration: iteration, lastAction: `gen:${iteration}` }, projectRoot);

  // 全部复用：用例资产已在本迭代 cases，无需 AI 接力（增量终态）
  if (toRelay.length === 0) {
    logger.success(`✅ 迭代层用例已存在：${reusedSuites.length} 个套件全部复用，无需重新生成`);
    logger.info('   如需覆盖现有用例（spec 未变），可手动删除 iterations/{迭代}/cases 下对应套件后重跑');
    return;
  }

  // AI 接力：输出 prompt + exitCode 10（仅待接力套件）
  const relayCtx: HandoffRelayContext | undefined = handoff
    ? {
        mode: handoff.mode,
        handoffPath: path.resolve(options.handoff || ''),
        failedRows: handoff.caseRows
          .filter((r) => r.fail > 0)
          .map((r) => ({ taskId: r.taskId, platform: r.platform, fail: r.fail, pass: r.pass, total: r.total })),
        unreviewedRows: handoff.caseRows
          .filter((r) => !r.reviewed)
          .map((r) => ({ taskId: r.taskId, platform: r.platform })),
      }
    : undefined;

  // v0.7.0+（L2）：--code-dir 白盒扫描（源码分支/异常/非常规线索喂给接力 AI）
  const whitebox = options.codeDir ? scanCodeWhitebox(options.codeDir) : undefined;
  const prompt = buildGenRelayPrompt(projectRoot, iteration, { ...result, prepared: toRelay }, relayCtx, whitebox);
  process.stdout.write(prompt + '\n');
  process.exitCode = 10;
}

function displayPrebuildSummary(prepared: number, reused: number, gaps: number): void {
  console.log('');
  console.log('┌──────────────────────────────────────────┐');
  console.log('│        骨架预建完成                     │');
  console.log('├──────────────────────────────────────────┤');
  console.log(`│  待接力套件│  ${String(prepared).padEnd(22)} │`);
  console.log(`│  复用套件  │  ${String(reused).padEnd(22)} │`);
  console.log(`│  规格缺口  │  ${String(gaps).padEnd(22)} │`);
  console.log('└──────────────────────────────────────────┘');
  console.log('');
}

function truncate(msg: string, max: number): string {
  const one = msg.replace(/\s+/g, ' ').trim();
  return one.length > max ? one.slice(0, max) + '...' : one;
}

function displayApplyResult(projectRoot: string, iteration: string, result: {
  applied: { suiteId: string; caseCount: number }[];
  errors: { suiteId: string; file: string; message: string }[];
  uncoveredACs: { suiteId: string; acIds: string[] }[];
}): void {
  console.log('');
  console.log('┌──────────────────────────────────────────┐');
  console.log('│        ✅ 回写完成                       │');
  console.log('├──────────────────────────────────────────┤');
  console.log(`│  登记套件  │  ${String(result.applied.length).padEnd(22)} │`);
  console.log(`│  用例总数  │  ${String(result.applied.reduce((s, a) => s + a.caseCount, 0)).padEnd(22)} │`);
  console.log(`│  结构错误  │  ${String(result.errors.length).padEnd(22)} │`);
  console.log('└──────────────────────────────────────────┘');
  console.log('');

  if (result.errors.length > 0) {
    logger.error('以下用例结构校验失败（请修正后重新 --apply）：');
    for (const e of result.errors) {
      logger.error(`  ${e.suiteId}/${e.file}: ${truncate(e.message, 220)}`);
    }
    console.log('');
    process.exit(1);
  }

  if (result.uncoveredACs.length > 0) {
    logger.warn('⚠️ 骨架完成度门卫：以下 AC 仍无用例证明');
    for (const u of result.uncoveredACs) {
      logger.warn(`  ${u.suiteId}: ${u.acIds.join(', ')}`);
    }
    console.log('');
    logger.info('🤖 Host AI Handoff: 请为上述 AC 补齐用例后重新执行：');
    logger.info(`   spectest gen -i ${iteration} --apply`);
    console.log('');
    process.exitCode = 10;
    return;
  }

  logger.success('✅ 骨架完成度 100%：所有 AC 均有用例证明，矩阵与索引已更新');
  updateContext({ lastAction: `apply:${iteration}` }, projectRoot);
}
