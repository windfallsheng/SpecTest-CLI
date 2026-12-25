import { Spinner, logger } from '../utils/logger.js';
import { ensureProjectRoot, loadContext } from '../core/context.js';
import { runGateChecks, type GateResult } from '../core/gate-checker.js';
import { loadConfig } from '../core/config.js';

export interface GateOptions {
  iteration?: string;
  task?: string;
  threshold?: string;
  /** 输出 JSON（供 SpecCore 门禁回流机器解析） */
  json?: boolean;
}

/**
 * 质量门禁（闸3）：覆盖率 / 规格完备性 / 通过率 / P0 / 漂移 / 缺陷
 *
 * 判定全部收敛于矩阵与谓词层的执行事实——没有默认通过，
 * 没有跑过测试就是「无执行事实」，阻塞放行。
 * 任一 error 级检查不达标 → exitCode 1（门禁回流 SpecCore execute）。
 */
export async function gateCommand(options: GateOptions): Promise<void> {
  const projectRoot = ensureProjectRoot();
  const context = loadContext(projectRoot);
  const iteration = options.iteration || context.currentIteration;

  if (!iteration) {
    logger.error('请指定期次名称，如：spectest gate -i <期次>');
    process.exit(1);
  }

  // 阈值优先级：CLI > config.yaml > 内置默认
  const config = loadConfig(projectRoot);
  const coverageThreshold = options.threshold
    ? parseInt(options.threshold, 10)
    : config.gate.coverageThreshold;

  // --json 模式不开 spinner，保证 stdout 只含 JSON（机器解析）
  let result: GateResult;
  if (!options.json) {
    const spinner = new Spinner('正在执行质量门禁检查...');
    spinner.start();
    try {
      result = runGateChecks(projectRoot, iteration, {
        coverageThreshold,
        passRateThreshold: config.gate.passRateThreshold,
        taskId: options.task,
      });
      spinner.stop('');
    } catch (error) {
      spinner.fail(`质量检查失败：${error}`);
      process.exit(1);
    }
  } else {
    result = runGateChecks(projectRoot, iteration, {
      coverageThreshold,
      passRateThreshold: config.gate.passRateThreshold,
      taskId: options.task,
    });
  }

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    displayGateResult(result);
  }

  // 闸3 门禁语义：任一 error 不达标 → 阻塞（SpecCore 回流）
  if (!result.passed) {
    process.exitCode = 1;
    // v0.9.4+: 修复→回归循环剧本——门禁拦截后必须修复并回归重测，禁止跳过门禁推进
    printFixLoop(result);
  }
}

/**
 * v0.9.4+: 修复→回归循环剧本（[SPECTEST_FIX_LOOP] 标记）。
 * 宿主 AI 收到后必须按剧本执行修复再测试循环，不得停在「测试失败」报告上。
 */
function printFixLoop(result: GateResult): void {
  console.log('');
  console.log('[SPECTEST_FIX_LOOP]');
  console.log('质量门禁未通过。按以下修复→回归循环剧本执行，不得跳过：');
  console.log('');
  console.log('  1. 【定位】读取上面 [FAIL] 检查项的 details 清单，确定失败用例/缺陷归属的 Task');
  console.log('  2. 【回修】回到 SpeCore 项目侧修复代码：');
  console.log('     speccore task new -t bugfix --feature <功能单元> <修复描述>');
  console.log('     → speccore analyze -I <迭代> → speccore execute → speccore pr');
  console.log('  3. 【回归】回到 SpecTest 侧重测：');
  console.log('     spectest regress -i <期次> --task <Task-ID>   （失败用例定向回归）');
  console.log('     spectest run -i <期次> --pipeline              （或全量重跑）');
  console.log('  4. 【再门禁】重新执行 spectest gate -i <期次> 判定');
  console.log('  5. 【循环】仍有 error 则重复 2→4；达到修复轮数上限（默认 3，见交接清单 max_fix_rounds）后，');
  console.log('     把剩余失败清单汇报给用户（spectest bug list 遗留缺陷），不得无限循环');
  console.log('');
}

function displayGateResult(result: GateResult): void {
  console.log('');
  console.log(`━━ 质量门禁检查（${result.iteration} · ${result.scope}）━━`);
  console.log('');

  for (const check of result.checks) {
    const mark = check.passed ? '[PASS]' : check.level === 'warning' ? '[WARN]' : '[FAIL]';
    console.log(`  ${mark} ${check.name.padEnd(6, '　')} ${check.value}（要求：${check.threshold}）`);
    console.log(`          ${check.message}`);
    for (const d of check.details) {
      console.log(`          · ${d}`);
    }
    console.log('');
  }

  const verdict = result.passed
    ? '质量达标，允许放行（exitCode 0）'
    : `质量不达标，禁止放行（exitCode 1）——${result.errorCount} 项 error 未过`;
  console.log(`━━ ${verdict} ━━`);
  console.log('');
}
