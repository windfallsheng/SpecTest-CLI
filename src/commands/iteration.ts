import path from 'path';
import fs from 'fs-extra';
import { findProjectRoot, updateContext } from '../core/context.js';
import { findIterationDir } from '../core/spec-reader.js';
import { logger } from '../utils/logger.js';

export interface IterationAnchor {
  /** .spectest/iterations/{期次}/ 绝对路径 */
  iterationDir: string;
  /** SpecCore 侧迭代目录（020-specs 存在才非空；独立通道无则 null） */
  specCoreIterationDir: string | null;
}

/**
 * 创建期次锚点 + 绑定 currentIteration（iteration create 与 init --iteration 兼容路径共用）
 * 职责边界（对齐 speccore iteration create）：本命令只管理测试侧期次锚点，
 * SpecCore 迭代目录由 `speccore iteration create` 创建；未找到时如实报缺不脑补。
 */
export function createIterationAnchor(projectRoot: string, iteration: string): IterationAnchor {
  const spectestDir = path.join(projectRoot, '.spectest');
  if (!fs.existsSync(spectestDir)) {
    throw new Error('测试项目尚未初始化。请先运行: spectest init');
  }
  const iterationDir = path.join(spectestDir, 'iterations', iteration);
  fs.ensureDirSync(iterationDir);
  updateContext({ currentIteration: iteration }, projectRoot);
  const specCoreIterationDir = findIterationDir(projectRoot, iteration);
  return { iterationDir, specCoreIterationDir };
}

export interface IterationCreateOptions {
  /** 期次名称（如 Q1；对齐 speccore iteration create -n） */
  name?: string;
}

/** spectest iteration create：创建/绑定期次 */
export async function iterationCreateCommand(options: IterationCreateOptions): Promise<void> {
  const projectRoot = findProjectRoot() || process.cwd();
  if (!options.name?.trim()) {
    throw new Error('期次名称不能为空：spectest iteration create -n <期次名>');
  }
  const iteration = options.name.trim();

  const { iterationDir, specCoreIterationDir } = createIterationAnchor(projectRoot, iteration);

  logger.info(`📁 期次锚点已创建：${iterationDir}`);
  logger.info(`🎯 当前期次已绑定：${iteration}`);
  if (specCoreIterationDir) {
    logger.info(`🔗 SpecCore 迭代已就位：${specCoreIterationDir}`);
  } else {
    logger.warn('⚠️  未找到 SpecCore 迭代目录（020-specs）——gen/run 前请先创建 SpecCore 迭代（speccore iteration create），或使用 --spec-dir 独立规格通道。');
  }
  logger.info(`下一步: spectest gen -i ${iteration}`);
}
