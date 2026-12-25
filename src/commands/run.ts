import path from 'path';
import fs from 'fs-extra';
import { logger } from '../utils/logger.js';
import { ensureProjectRoot, loadContext, updateContext } from '../core/context.js';
import { runFrameworkTests } from '../core/framework-run.js';
import { runStaticVerify } from '../core/static-verify.js';
import { runContractMatrix, type ExecutableCase } from '../core/contract-runner.js';
import { loadExternalCases } from '../core/external-cases.js';
import { generateRunReport, type RunReportFacts } from '../core/run-report.js';
import { loadConfig } from '../core/config.js';
import { loadAllMatrices, getIterationDir, getIterationCasesRoot, getGlobalCasesRoot } from '../core/trace-matrix.js';
import { listIterationsWithData } from '../core/metrics.js';
import { scanSpecIndex } from '../core/spec-reader.js';
import { collectDoneUnits } from '../core/spec-core-tasks.js';
import { TestRunSchema, type TestRun } from '../core/schemas/test-suite.schema.js';

export interface RunOptions {
  iteration?: string;
  suite?: string;
  /** 单元过滤（slug 或单元名）：静态验证/契约/框架/报告全链收窄 */
  unit?: string;
  /** 兼容保留：run 默认即流水线（三层链），显式声明无行为差异 */
  pipeline?: boolean;
  /** 契约执行环境（--pipeline 时生效，缺省取 config.pipeline.defaultEnv；逗号分隔 = 环境矩阵） */
  env?: string;
  /** 优先级过滤（high = P0，只作用于契约层；宿主框架层用 --args 透传） */
  priority?: 'high' | 'medium' | 'low';
  /** 用例级过滤（幂等 caseId 逗号分隔，只作用于契约层） */
  case?: string;
  /** 失败重试次数（契约层，默认 0） */
  retry?: string;
  /** v0.5.1+: 部署就绪严格模式——契约层 baseUrl 不可达直接判失败（默认报缺跳过，不误报用例失败） */
  strictDeploy?: boolean;
  /** 人机交互模式（--pipeline 时生效，缺省取 config.pipeline.interactive） */
  interactive?: boolean;
  /** 附加参数透传宿主框架 */
  extraArgs?: string[];
  /** v0.6.0+: 冒烟模式（--smoke）：契约层收窄 P0 快跑、宿主框架层跳过 */
  smoke?: boolean;
  /** v0.6.0+: AI 视觉验证开关（--ai）：报告附验证剧本 AI_PLAYBOOK.md，AI_RESULT.md 回流并入 */
  ai?: boolean;
  /** v0.6.0+: 外部案例文件直跑（--case-file）：校验 + ID 查重后只跑契约层，报告单独成节 */
  caseFile?: string;
  /** 外部案例挂载端（--platform，缺省从用例 ID 提取 TS-{端}-...） */
  platform?: string;
  /** 断点续跑（步骤隔离协议）：跳过状态快照中已完成的层 */
  resume?: boolean;
  /** v0.9.3+: 完成状态圈定（--scope done）：只跑 SpecCore 中已开发完成的功能单元 */
  scope?: string;
}

/**
 * 执行测试流水线
 *
 * run 就是流水线执行器（与 speccore run 同构）：三层链 静态验证 → 契约执行 → 宿主框架，
 * 先轻后重、失败即停。默认全自动推进；--interactive 或 config.pipeline.interactive 时每层确认。
 * 单层需求自然表达：契约层无环境配置自动跳过，verify 零成本，--suite 透传层 3。
 */
export async function runCommand(options: RunOptions): Promise<void> {
  const projectRoot = ensureProjectRoot();
  // 无参 = 全量回归（跨期次）；指定 -i = 单期次流水线。不 fallback 当前期次
  // （context.currentIteration 只反映最近一次 gen/run，不能替用户决定回归范围）
  const iteration = options.iteration;

  // v0.9.3+: --scope done 完成状态圈定：只跑 SpecCore 已开发完成的功能单元
  if (options.scope === 'done') {
    await runScopeDone(projectRoot, iteration, options);
    return;
  }

  // ── 全量回归：未指定期次时跨期次逐期推进三层链（用例资产全量层、事实按期次回填） ──
  if (!iteration) {
    const iterations = listIterationsWithData(projectRoot);
    if (iterations.length === 0) {
      logger.error('没有可回归的测试数据：请先 spectest init / gen 生成用例');
      process.exit(1);
    }
    logger.info(`⚙️  全量回归：共 ${iterations.length} 个期次，逐期推进三层链`);
    clearRunState(projectRoot); // 批处理不参与步骤隔离，清残留快照防误续
    let allOk = true;
    for (const iter of iterations) {
      console.log('');
      logger.info(`── 期次 ${iter} ──`);
      const r = await runPipeline(projectRoot, iter, { ...options, resume: false, interactive: false });
      updateContext({ currentIteration: iter, lastAction: `run:${iter}` });
      if (r !== 'done') allOk = false;
      else console.log(`[SPECTEST_STEP_DONE: 期次 ${iter} 回归完成]`);
    }
    console.log('');
    if (!allOk) process.exitCode = 1;
    return;
  }

  // 套件存在性检查（全量层用例库扫描，--suite 透传层 3 宿主框架）
  if (options.suite) {
    const exists = suiteExists(projectRoot, iteration, options.suite);
    if (!exists) {
      logger.error(`未找到测试套件：${options.suite}`);
      process.exit(1);
    }
  }

  // 单期次：启用步骤隔离（allowPause）；'paused' = 协议暂停（exitCode 0，宿主 AI 见 NEXT_STEP 续跑）
  const result = await runPipeline(projectRoot, iteration, options, true);
  updateContext({ currentIteration: iteration, lastAction: `run:${iteration}` });
  if (result === 'failed') process.exitCode = 1;
}

/**
 * v0.9.3+: --scope done —— 完成状态圈定
 *
 * 单一事实源在 SpecCore：读 030-tasks 的 .meta/status（组级 + 子任务级），
 * 严格完成（全部 done）的功能单元才进测试范围，逐个单元推进三层链。
 * 报缺不脑补：无完成单元 / 完成单元无 020-specs 规格一律如实报告，不猜。
 */
async function runScopeDone(
  projectRoot: string,
  iteration: string | undefined,
  options: RunOptions,
): Promise<void> {
  const ctx = loadContext(projectRoot);
  const iter = iteration || ctx.currentIteration;
  if (!iter) {
    logger.error('--scope done 需要指定期次：spectest run -i <期次> --scope done');
    process.exit(1);
  }

  const doneUnits = collectDoneUnits(projectRoot, iter);
  if (doneUnits.length === 0) {
    logger.error(`--scope done：期次 ${iter} 没有已开发完成的功能单元（030-tasks 不存在或全部非 done）。`);
    logger.error('提示：请先在 speccore 里执行开发（speccore ask "把这次迭代的任务开发完成"），完成后再跑。');
    process.exit(1);
  }

  // 完成单元须在 020-specs 有真实规格（目录名对齐），缺失的如实跳过，不脑补
  const index = scanSpecIndex(projectRoot, iter);
  const specUnits = new Set(index.entries.map((e) => e.unitName));
  const targets = doneUnits.filter((u) => specUnits.has(u));
  const missing = doneUnits.filter((u) => !specUnits.has(u));
  if (missing.length > 0) {
    logger.warn(`⚠️  ${missing.length} 个完成单元无 020-specs 规格，跳过：${missing.join('、')}（报缺不脑补）`);
  }
  if (targets.length === 0) {
    logger.error('--scope done：完成单元均无 020-specs 规格，无法圈定测试范围。');
    process.exit(1);
  }

  logger.info(`🎯 完成状态圈定：${targets.length} 个已完成功能单元 → ${targets.join('、')}`);
  clearRunState(projectRoot); // 批处理不参与步骤隔离，清残留快照防误续
  let allOk = true;
  for (const unit of targets) {
    console.log('');
    logger.info(`── 单元 ${unit} ──`);
    const r = await runPipeline(projectRoot, iter, { ...options, unit, resume: false, interactive: false }, true);
    if (r !== 'done') allOk = false;
    else console.log(`[SPECTEST_STEP_DONE: 单元 ${unit} 测试完成]`);
  }
  updateContext({ currentIteration: iter, lastAction: `run:${iter}--scope-done` });
  console.log('');
  if (!allOk) process.exitCode = 1;
}

/**
 * 三层链：先轻后重，失败即停；双模式（--interactive 或 config.pipeline.interactive）。
 *
 * 步骤隔离协议：每层完成输出 [SPECTEST_STEP_DONE] 并写状态快照
 * （.spectest/state/run-state.json）；单期次 + 非 TTY + 非交互（宿主 AI 会话）
 * 时层间暂停（'paused'），输出 [SPECTEST_NEXT_STEP]，
 * 新会话 spectest run -i <期次> --resume 断点续跑。
 */
async function runPipeline(
  projectRoot: string,
  iteration: string,
  options: RunOptions,
  allowPause = false,
): Promise<'done' | 'paused' | 'failed'> {
  const config = loadConfig(projectRoot);
  const interactive = options.interactive ?? config.pipeline.interactive;

  // v0.5.2+: 每轮必有报告——收集三层执行事实，流水线结束（无论成败）统一落盘三级报告
  const runId = `RUN-${Date.now()}`;
  const startedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
  let runEnvs: string[] = [];
  let staticVerify: { passed: boolean; errorCount: number; warningCount: number } | null = null;
  let contractEntries: Awaited<ReturnType<typeof runContractMatrix>> = [];
  let frameworkResult: { framework: string | null; total: number; passed: number; failed: number; skipped: number } | null = null;
  let externalCases: ExecutableCase[] | undefined;
  let externalFact: { platform: string; unit: string; caseIds: string[]; failures: { caseId: string; reason: string }[]; blocked: { caseId: string; reason: string }[] } | null = null;
  const finishWithReport = (status: 'done' | 'failed'): 'done' | 'failed' => {
    const facts: RunReportFacts = {
      iteration,
      runId,
      startedAt,
      envs: runEnvs,
      staticVerify,
      contractResults: contractEntries.map((e) => ({
        env: e.env, total: e.result.total, passed: e.result.passed, failed: e.result.failed, skippedReasons: e.result.skippedReasons,
        // v0.8.0+: 依赖阻塞与 DB 断言事实透传（报告如实呈现，阻塞不计失败）
        blocked: e.result.blocked, blockedReasons: e.result.blockedReasons, dbChecks: e.result.dbChecks,
      })),
      framework: frameworkResult,
      units: options.unit ? [options.unit] : undefined,
      smoke: options.smoke,
      ai: options.ai,
      externalCases: externalFact,
      pipelineStatus: status,
    };
    try {
      const out = generateRunReport(projectRoot, facts);
      logger.info(`📊 本轮报告: ${out.dir}/SUMMARY.md（总体） + modules/ 模块级 ${out.moduleCount} 份 + CASES.md 一一对应明细`);
    } catch (e) {
      logger.warn(`⚠️ 本轮报告生成失败: ${e instanceof Error ? e.message : e}`);
    }
    return status;
  };

  // 断点续跑：读取快照跳过已完成层；期次不一致拒绝续跑（防跨期次误接）
  const doneSteps = new Set<number>();
  if (options.resume) {
    const state = loadRunState(projectRoot);
    if (!state) {
      logger.error('没有可续跑的状态快照：请先 spectest run -i <期次>（或去掉 --resume）');
      process.exit(1);
    }
    if (state.iteration !== iteration) {
      logger.error(`快照期次（${state.iteration}）与当前期次（${iteration}）不一致，拒绝续跑。`);
      process.exit(1);
    }
    for (const s of state.completedSteps) doneSteps.add(s);
    logger.info(`⏯️  断点续跑：已完成 ${[...doneSteps].sort().map((s) => `层 ${s}`).join('、')}，从断点继续`);
  }

  console.log('');
  logger.info(interactive
    ? '⚙️  流水线三层链（人机交互）：静态验证 → 契约执行 → 宿主框架'
    : '⚙️  流水线三层链（全自动）：静态验证 → 契约执行 → 宿主框架');
  console.log('');

  // 步骤隔离触发：单期次 + 非 TTY + 非交互（宿主 AI 会话），层间暂停交还控制权
  const pauseAtCheckpoint = (): boolean => allowPause && !interactive && !process.stdin.isTTY;

  // 层 1：静态验证（零成本，先拦）
  // v0.6.0+: 外部案例直跑模式——外部文件不参与项目静态检查
  if (options.caseFile) {
    logger.info('📄 外部案例直跑（--case-file）：跳过 层 1/3 静态验证');
  } else if (doneSteps.has(1)) {
    logger.info('⏭️  层 1/3 静态验证：快照显示已完成，跳过');
  } else {
    if (interactive && !(await askConfirm('执行 层 1/3 静态验证？'))) {
      logger.warn('用户终止流水线。');
      return finishWithReport('failed');
    }
    const verify = runStaticVerify(projectRoot, iteration, { unit: options.unit });
    staticVerify = { passed: verify.passed, errorCount: verify.errorCount, warningCount: verify.warningCount };
    console.log('┌─ 层 1/3 静态验证 ─────────────────────────┐');
    console.log(`│  ${verify.passed ? '✅ 通过' : '❌ 未通过'}（${verify.errorCount} error / ${verify.warningCount} warning）`.padEnd(42) + '│');
    console.log('└───────────────────────────────────────────┘');
    if (!verify.passed) {
      if (interactive) {
        if (!(await askConfirm('静态验证未通过，仍继续 层 2？', false))) {
          logger.warn('用户终止流水线（静态验证未通过）。');
          return finishWithReport('failed');
        }
      } else {
        logger.error('静态验证未通过，流水线终止（先修复 error 再跑）。');
        return finishWithReport('failed');
      }
    }
    emitStepDone(1);
    saveRunState(projectRoot, iteration, [1]);
    if (pauseAtCheckpoint()) return pausePipeline(iteration);
  }

  // 层 2：契约执行（真 HTTP，有环境配置才跑；逗号分隔 --env = 环境矩阵逐行推进）
  if (doneSteps.has(2)) {
    logger.info('⏭️  层 2/3 契约执行：快照显示已完成，跳过');
  } else if (interactive && !(await askConfirm('执行 层 2/3 契约执行？'))) {
    logger.warn('用户跳过契约层。');
  } else {
    // v0.6.0+: 外部案例直跑——校验 + ID 查重后作为临时用例进入契约层
    if (options.caseFile) {
      const ext = loadExternalCases(projectRoot, options.caseFile, options.platform, iteration);
      externalCases = ext.cases;
      externalFact = { platform: ext.platform, unit: ext.unit, caseIds: ext.cases.map((c) => c.caseId), failures: [], blocked: [] };
      logger.info(`📄 外部案例直跑：${ext.cases.length} 条（挂载 ${ext.platform}/${ext.unit}）`);
    }
    if (options.smoke) logger.info('🚬 冒烟模式：契约层收窄 P0 高优先级快跑');
    runEnvs = (options.env || config.pipeline.defaultEnv).split(',').map((e) => e.trim()).filter(Boolean);
    const caseIds = options.case?.split(',').map((c) => c.trim()).filter(Boolean);
    const retry = options.retry !== undefined ? Math.max(0, parseInt(options.retry, 10) || 0) : 0;
    contractEntries = await runContractMatrix({
      projectRoot,
      iteration,
      envs: runEnvs,
      priority: options.smoke ? 'high' : options.priority,
      caseIds,
      unit: options.unit,
      retry,
      strictDeploy: options.strictDeploy,
      externalCases,
    });
    // v0.6.0+: 外部用例失败明细反推（failures 中 caseId 命中外部列表 = 失败；其余 = 通过）
    if (externalFact) {
      const extIds = new Set(externalFact.caseIds);
      for (const e of contractEntries) {
        for (const f of e.result.failures) {
          if (extIds.has(f.caseId)) externalFact.failures.push({ caseId: f.caseId, reason: f.reason });
        }
        // v0.8.0+: 依赖阻塞反推（blockedReasons 形如 "caseId: reason"；阻塞根因是前置，不混入 failures）
        for (const b of e.result.blockedReasons) {
          const sep = b.indexOf(':');
          const caseId = sep > 0 ? b.slice(0, sep) : '';
          if (extIds.has(caseId)) externalFact.blocked.push({ caseId, reason: b.slice(sep + 1).trim() });
        }
      }
    }
    const executed = contractEntries.filter((e) => e.result.total > 0 || e.result.failures.length > 0);
    if (executed.length > 0) {
      console.log('┌─ 层 2/3 契约执行 ─────────────────────────┐');
      for (const e of executed) {
        const c = e.result;
        // v0.5.1+: 严格模式部署未就绪（total=0 但 failures 含 deploy-probe）如实呈现
        const deployProbeFail = c.failures.find((f) => f.caseId === '(deploy-probe)');
        const line = deployProbeFail
          ? `│  环境 ${e.env}：部署未就绪（严格模式判失败）`.padEnd(42) + '│'
          : `│  环境 ${e.env}：${c.passed}/${c.total}  通过，${c.failed} 失败，${c.blocked} 阻塞`.padEnd(42) + '│';
        console.log(line);
      }
      console.log('└───────────────────────────────────────────┘');
      const totalFailed = executed.reduce((s, e) => s + e.result.failed, 0);
      if (totalFailed > 0) {
        if (interactive) {
          if (!(await askConfirm('契约执行失败，仍继续 层 3？', false))) {
            logger.warn('用户终止流水线（契约执行失败）。');
            return finishWithReport('failed');
          }
        } else {
          logger.error('契约执行失败，流水线终止。');
          return finishWithReport('failed');
        }
      }
    } else {
      for (const e of contractEntries) {
        if (e.result.skippedReasons.length > 0) {
          logger.warn(`契约层跳过（${e.env}）：${e.result.skippedReasons[0]}`);
        }
      }
    }
    emitStepDone(2);
    saveRunState(projectRoot, iteration, [1, 2]);
    if (pauseAtCheckpoint()) return pausePipeline(iteration);
  }

  // 层 3：宿主框架
  if (options.caseFile) {
    logger.info('📄 外部案例直跑（--case-file）：跳过 层 3/3 宿主框架');
    clearRunState(projectRoot);
    emitStepDone(3);
    const extFailed = externalFact ? externalFact.failures.length : 0;
    return finishWithReport(extFailed === 0 ? 'done' : 'failed');
  }
  if (options.smoke) {
    logger.info('🚬 冒烟模式：跳过 层 3/3 宿主框架（P0 快跑，层 2 通过即绿）');
    clearRunState(projectRoot);
    emitStepDone(3);
    return finishWithReport('done');
  }
  if (interactive && !(await askConfirm('执行 层 3/3 宿主框架测试？'))) {
    logger.warn('用户跳过宿主框架层。');
    console.log('');
    clearRunState(projectRoot);
    emitStepDone(3);
    return finishWithReport('done');
  }
  const framework = await runFrameworkTests({
    projectRoot,
    iteration,
    suiteId: options.suite,
    unit: options.unit,
    extraArgs: options.extraArgs,
  });
  displayFrameworkResult(framework);
  frameworkResult = { framework: framework.framework, total: framework.total, passed: framework.passed, failed: framework.failed, skipped: framework.skipped };
  saveRunRecord(projectRoot, iteration, framework, runId);
  clearRunState(projectRoot);
  emitStepDone(3);

  // 未接入宿主框架不算绿（防假绿：三层链只跑了前两层时如实报非零）
  return finishWithReport(framework.framework !== null && framework.failed === 0 ? 'done' : 'failed');
}

// ── 步骤隔离协议支撑：状态快照 + 标记输出 ──

/** run 状态快照（断点续跑的唯一事实源） */
interface RunStateSnapshot {
  iteration: string;
  completedSteps: number[];
  createdAt: string;
}

function getRunStatePath(projectRoot: string): string {
  return path.join(projectRoot, '.spectest', 'state', 'run-state.json');
}

function loadRunState(projectRoot: string): RunStateSnapshot | null {
  const p = getRunStatePath(projectRoot);
  if (!fs.existsSync(p)) return null;
  try {
    const raw = fs.readJsonSync(p);
    if (raw && raw.iteration && Array.isArray(raw.completedSteps)) return raw;
  } catch {
    // 损坏快照按无快照处理（如实提示重新跑）
  }
  return null;
}

function saveRunState(projectRoot: string, iteration: string, completedSteps: number[]): void {
  const p = getRunStatePath(projectRoot);
  fs.ensureDirSync(path.dirname(p));
  fs.writeJsonSync(p, { iteration, completedSteps, createdAt: new Date().toISOString() }, { spaces: 2 });
}

function clearRunState(projectRoot: string): void {
  const p = getRunStatePath(projectRoot);
  if (fs.existsSync(p)) fs.removeSync(p);
}

/** 步骤完成标记（宿主 AI 观察点） */
function emitStepDone(step: number): void {
  console.log(`[SPECTEST_STEP_DONE: 层 ${step}/3 完成]`);
}

/** 步骤隔离暂停：快照已落盘，输出续跑指令并交还控制权（exitCode 0） */
function pausePipeline(iteration: string): 'paused' {
  console.log('');
  console.log('⏸️  步骤隔离暂停：本层已完成并落盘快照，宿主 AI 可在此断开上下文');
  console.log(`[SPECTEST_NEXT_STEP: spectest run -i ${iteration} --resume]`);
  console.log('');
  return 'paused';
}

/** 交互模式询问：y 执行 / n 跳过（回车取默认） */
async function askConfirm(question: string, defaultYes = true): Promise<boolean> {
  const readline = await import('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`${question} [${defaultYes ? 'Y/n' : 'y/N'}] `, (answer) => {
      rl.close();
      const a = answer.trim().toLowerCase();
      if (a === '') resolve(defaultYes);
      else resolve(a === 'y' || a === 'yes');
    });
  });
}

/** 套件存在性检查（v0.9.4+: 本迭代 cases 优先，回退 GLOBAL 兼容） */
function suiteExists(projectRoot: string, iteration: string, suiteId: string): boolean {
  const iterCases = getIterationCasesRoot(projectRoot, iteration);
  const casesRoot = fs.existsSync(iterCases) ? iterCases : getGlobalCasesRoot(projectRoot);
  if (!fs.existsSync(casesRoot)) return false;
  for (const pd of fs.readdirSync(casesRoot, { withFileTypes: true })) {
    if (!pd.isDirectory()) continue;
    for (const ud of fs.readdirSync(path.join(casesRoot, pd.name), { withFileTypes: true })) {
      if (!ud.isDirectory()) continue;
      const suitesDir = path.join(casesRoot, pd.name, ud.name, 'suites');
      if (fs.existsSync(path.join(suitesDir, suiteId))) return true;
    }
  }
  return false;
}

/** 执行记录落盘 runs/（结构化事实，供 gate/report 消费） */
function saveRunRecord(
  projectRoot: string,
  iteration: string,
  result: { framework: string | null; total: number; passed: number; failed: number; skipped: number },
  runId: string
): void {
  if (result.framework === null) return; // 未执行不落记录
  const matrices = loadAllMatrices(projectRoot, iteration);
  const caseResults: TestRun['caseResults'] = [];
  for (const m of matrices) {
    for (const c of m.cases) {
      if (!c.lastRun) continue;
      caseResults.push({ caseId: c.caseId, status: c.status === 'passed' ? 'passed' : c.status === 'skipped' ? 'skipped' : 'failed' });
    }
  }

  const now = new Date().toISOString();
  const run: TestRun = TestRunSchema.parse({
    id: runId,
    suiteId: 'framework-run',
    status: result.failed === 0 ? 'completed' : 'failed',
    startedAt: now,
    endedAt: now,
    totalCases: result.total,
    passedCases: result.passed,
    failedCases: result.failed,
    skippedCases: result.skipped,
    caseResults,
    createdAt: now,
  });

  const runsDir = path.join(projectRoot, '.spectest', 'iterations', iteration, 'matrix', 'runs');
  fs.ensureDirSync(runsDir);
  fs.writeJsonSync(path.join(runsDir, `${run.id}.json`), run, { spaces: 2 });
}

function displayFrameworkResult(result: {
  framework: string | null;
  command: string | null;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  unmatched: number;
  failures: { caseId: string; reason: string }[];
  outputTail: string;
}): void {
  console.log('');
  console.log('┌──────────────────────────────────────────┐');
  console.log('│       🧪 宿主框架执行结果                │');
  console.log('├──────────────────────────────────────────┤');

  if (!result.framework) {
    console.log('│  未接入宿主框架                          │');
    console.log('│  项目 package.json 未声明 vitest/jest/    │');
    console.log('│  playwright/pytest，如实报告不模拟。      │');
    console.log('│  接入方式：AI 生成的框架测试名携带        │');
    console.log('│  幂等 caseId（如 TS-xxx-AC-001）。        │');
  } else {
    console.log(`│  框架       │  ${result.framework.padEnd(20)} │`);
    console.log(`│  命令       │  ${truncate(result.command ?? '', 20)} │`);
    console.log(`│  解析用例   │  ${String(result.total).padEnd(20)} │`);
    console.log(`│  ✅ 通过    │  ${String(result.passed).padEnd(20)} │`);
    if (result.failed > 0) {
      console.log(`│  ❌ 失败    │  ${String(result.failed).padEnd(20)} │`);
    }
    if (result.skipped > 0) {
      console.log(`│  ⏭️  跳过   │  ${String(result.skipped).padEnd(20)} │`);
    }
    if (result.unmatched > 0) {
      console.log(`│  未识别     │  ${String(result.unmatched).padEnd(20)} │`);
    }
  }
  console.log('└──────────────────────────────────────────┘');

  if (result.failures.length > 0) {
    console.log('');
    console.log('❌ 失败用例（矩阵已回填）：');
    for (const f of result.failures) {
      console.log(`  - ${f.caseId}: ${f.reason}`);
    }
  }
  console.log('');
}

function truncate(str: string, len: number): string {
  return str.length <= len ? str : str.slice(0, len - 1) + '…';
}
