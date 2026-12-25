import { Spinner, logger } from '../utils/logger.js';
import { ensureProjectRoot, loadContext } from '../core/context.js';
import { runRegress, RegressResult } from '../core/test-regress.js';

export interface RegressOptions {
  iteration?: string;
  task?: string;
  suite?: string;
}

/**
 * 回归测试
 * 需求变更后自动跑受影响的测试用例
 */
export async function regressCommand(options: RegressOptions): Promise<void> {
  const projectRoot = ensureProjectRoot();
  const context = loadContext(projectRoot);
  const iteration = options.iteration || context.currentIteration;

  if (!iteration) {
    logger.error('请指定期次名称，如：spectest regress --iteration Q1');
    process.exit(1);
  }

  const spinner = new Spinner('正在执行回归测试...');
  spinner.start();

  try {
    spinner.update('正在分析变更影响...');
    const result = runRegress({
      projectRoot,
      iteration,
      changedTaskId: options.task,
      suiteId: options.suite,
    });

    spinner.stop('');

    // 显示结果
    displayRegressResult(result);

    // v0.9.4+: 回归失败 → 修复→回归循环（完整剧本见 spectest gate 失败输出的 [SPECTEST_FIX_LOOP]）
    if (result.failed > 0) {
      console.log('');
      console.log('[SPECTEST_FIX_LOOP]');
      console.log(`回归发现 ${result.failed} 个失败用例。按修复→回归循环剧本执行：`);
      console.log('  1. 回 SpeCore 侧修复：`speccore task new -t bugfix --feature <功能单元> <修复描述>` → analyze/execute → pr');
      console.log(`  2. 再回归：spectest regress -i ${iteration} --task <Task-ID>（失败用例定向重测）`);
      console.log('  3. 复测通过后跑 spectest gate -i <期次> 复核门禁；仍有失败重复 1→2，最多 3 轮（max_fix_rounds）');
      console.log('');
    }
  } catch (error) {
    spinner.fail(`回归测试失败：${error}`);
    throw error;
  }
}

function displayRegressResult(result: RegressResult): void {
  console.log('');
  console.log('┌──────────────────────────────────────────┐');
  console.log('│       🔄 回归测试结果                   │');
  console.log('├──────────────────────────────────────────┤');
  console.log(`│  受影响的用例 │  ${String(result.totalAffected).padEnd(18)} │`);
  console.log(`│  已执行       │  ${String(result.executed).padEnd(18)} │`);
  console.log(`│  ✅ 通过      │  ${String(result.passed).padEnd(18)} │`);
  if (result.failed > 0) {
    console.log(`│  ❌ 失败      │  ${String(result.failed).padEnd(18)} │`);
  }
  if (result.notRunnable > 0) {
    console.log(`│  未执行       │  ${String(result.notRunnable).padEnd(18)} │`);
  }
  const rateText = result.executed > 0
    ? `${Math.round((result.passed / result.executed) * 100)}%`
    : '-（无执行事实）';
  console.log(`│  通过率       │  ${rateText.padEnd(17)} │`);
  console.log('└──────────────────────────────────────────┘');

  if (result.changes.length > 0) {
    console.log('');
    console.log('📝 关联变更：');
    for (const c of result.changes.slice(0, 3)) {
      console.log(`  - ${c}`);
    }
  }

  console.log('');
}
