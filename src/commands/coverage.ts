import path from 'path';
import { Spinner, logger } from '../utils/logger.js';
import { ensureProjectRoot, loadContext } from '../core/context.js';
import { runCoverage, writeCoverageReport } from '../core/coverage.js';

export interface CoverageOptions {
  iteration?: string;
  /** v0.7.0+：SpecTest 工作区目录（免 cd 执行） */
  projectDir?: string;
  timeoutMs?: number;
}

/**
 * 覆盖率驱动补用例（v0.7.0+ L3）：
 * 宿主框架测试带覆盖率执行 → 解析报告 → 落盘 md/html → [SPECTEST_PROMPT] AI 接力补测。
 */
export async function coverageCommand(options: CoverageOptions): Promise<void> {
  const projectRoot = options.projectDir ? path.resolve(options.projectDir) : ensureProjectRoot();
  const context = loadContext(projectRoot);
  const iteration = options.iteration || context.currentIteration;
  if (!iteration) {
    throw new Error('未指定期次：coverage -i <期次>');
  }

  const covId = `COV-${Date.now()}`;
  const spinner = new Spinner('覆盖率探测：宿主框架测试 + 覆盖率报告');
  spinner.start();
  const result = await runCoverage(projectRoot, options.timeoutMs ?? 180000);
  spinner.stop();

  if (!result.framework) {
    logger.warn('未接入宿主框架（package.json 未声明 vitest/jest/playwright/pytest）——覆盖率无法执行，如实报缺。');
    return;
  }
  if (!result.reportPath) {
    logger.warn(`执行 ${result.command} 后未找到覆盖率报告（vitest 需 @vitest/coverage-v8；pytest 需 pytest-cov）。`);
    logger.info(`执行输出尾部：${result.outputTail.slice(-500)}`);
    return;
  }

  const paths = writeCoverageReport(projectRoot, iteration, covId, result);
  logger.info(`📊 覆盖率报告：${paths.md}`);
  logger.info(`📊 HTML 版：${paths.html}`);
  logger.info(`总体：行 ${result.summary.linesPct ?? '—'}% / 分支 ${result.summary.branchesPct ?? '—'}%；缺口文件 ${result.gaps.length} 个（共 ${result.files.length} 个）。`);

  // AI 接力：未覆盖分支 → 针对性测试
  if (result.gaps.length > 0) {
    console.log('');
    console.log('[SPECTEST_PROMPT]');
    console.log('');
    console.log(`你是 SpecTest 覆盖率补测专家。覆盖率报告：${paths.md}`);
    console.log('');
    console.log('## 补测清单（缺口文件）');
    console.log('');
    for (const g of result.gaps) {
      console.log(`- \`${g.file}\` 行覆盖 ${g.linesPct}%${g.branchesPct !== null ? ` / 分支覆盖 ${g.branchesPct}%` : ''}${g.missingLines.length > 0 ? `（缺失行 ${g.missingLines.slice(0, 10).join(',')}）` : ''}`);
    }
    console.log('');
    console.log('请为未覆盖分支编写宿主框架测试：');
    console.log('1. 写入宿主工程测试目录（tests/ 等），测试名携带幂等 caseId（如 test("TS-{端}-{单元}-unit-AC-001 白盒补测", ...)）');
    console.log('2. 优先补齐异常分支、边界条件、兼容路径（对应缺口文件）；测试内容读源码实现，不臆造行为');
    console.log('3. 完成后重跑 `spectest coverage -i ' + iteration + '` 验证覆盖率提升；同时可用 `spectest gen --code-dir <源码目录>` 为非常规场景补 spec 用例（tags 加 whitebox）');
    console.log('');
    process.exitCode = 10;
  } else {
    logger.info('✅ 全部文件达标，无需补测。');
  }
}
