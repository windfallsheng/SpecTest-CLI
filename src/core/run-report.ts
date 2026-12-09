import path from 'path';
import fs from 'fs-extra';
import yaml from 'js-yaml';
import { loadAllMatrices, getUnitSuitesDir, type UnitMatrix } from './trace-matrix.js';

/**
 * run-report.ts —— 每轮测试必有报告（v0.5.2+）
 *
 * 三级报告体系，run 流水线结束（无论成败）自动落盘：
 *   reports/{期次}/RUN-{runId}/
 *   ├── SUMMARY.md                 总体报告：三层链结论 + 总体统计 + 按模块汇总表
 *   ├── modules/{端}-{单元}.md     模块级报告：上部统计卡 + 下部用例明细
 *   └── CASES.md                   一一对应：全项目每条用例一行（全局明细）
 *
 * 事实源：矩阵（执行状态）+ 全量层用例文件（名称/优先级/场景/AC 关联）。
 * 报告只读事实、如实呈现，不做任何推断。
 */

export interface ContractRunReportEntry {
  env: string;
  total: number;
  passed: number;
  failed: number;
  skippedReasons: string[];
}

export interface RunReportFacts {
  iteration: string;
  runId: string;
  startedAt: string;
  /** 本轮执行环境（契约层 --env 或 defaultEnv；未跑契约层为空） */
  envs: string[];
  /** 层 1 静态验证结论（未执行过为 null） */
  staticVerify: { passed: boolean; errorCount: number; warningCount: number } | null;
  /** 层 2 契约执行各环境结论（未执行过为空数组） */
  contractResults: ContractRunReportEntry[];
  /** 层 3 宿主框架结论（未执行过为 null） */
  framework: { framework: string | null; total: number; passed: number; failed: number; skipped: number } | null;
  /** 流水线终态（done = 全链完成；failed = 中途终止） */
  pipelineStatus: 'done' | 'failed';
}

export interface RunReportOutput {
  /** 报告根目录（reports/{期次}/RUN-{runId}） */
  dir: string;
  summaryPath: string;
  modulePaths: string[];
  casesPath: string;
  moduleCount: number;
}

const STATUS_LABEL: Record<string, string> = {
  draft: '草稿', ready: '就绪', passed: '通过', failed: '失败',
  skipped: '跳过', blocked: '阻塞',
};

/** 用例文件事实（全量层 cases/*.yaml） */
interface CaseFileFact {
  id: string;
  name: string;
  priority: string;
  scenario: string;
  relatedAC: string[];
  failureReason: string;
}

/** 模块聚合事实（端/单元 + 用例集合） */
interface ModuleFact {
  platform: string;
  unitSlug: string;
  unit: string;
  cases: CaseFileFact[];
  matrix: UnitMatrix;
}

/** 读用例文件事实（损坏文件如实报缺，不脑补） */
function readCaseFiles(projectRoot: string, m: UnitMatrix, iteration: string): CaseFileFact[] {
  const facts: CaseFileFact[] = [];
  const suitesDir = getUnitSuitesDir(projectRoot, m.platform, m.unitSlug, iteration);
  if (!fs.existsSync(suitesDir)) return facts;
  for (const sd of fs.readdirSync(suitesDir, { withFileTypes: true })) {
    if (!sd.isDirectory()) continue;
    const casesDir = path.join(suitesDir, sd.name, 'cases');
    if (!fs.existsSync(casesDir)) continue;
    for (const f of fs.readdirSync(casesDir)) {
      if (!f.endsWith('.yaml') && !f.endsWith('.yml')) continue;
      try {
        const raw = yaml.load(fs.readFileSync(path.join(casesDir, f), 'utf-8'), { schema: yaml.CORE_SCHEMA }) as
          | Record<string, unknown>
          | null;
        if (!raw || typeof raw !== 'object') continue;
        facts.push({
          id: typeof raw.id === 'string' ? raw.id : f.replace(/\.ya?ml$/, ''),
          name: typeof raw.name === 'string' ? raw.name : '-',
          priority: typeof raw.priority === 'string' ? raw.priority : '-',
          scenario: typeof raw.scenario === 'string' ? raw.scenario : '-',
          relatedAC: Array.isArray(raw.relatedAC) ? raw.relatedAC.filter((x): x is string => typeof x === 'string') : [],
          failureReason: typeof raw.failureReason === 'string' ? raw.failureReason : '',
        });
      } catch {
        // 损坏用例文件如实跳过（apply 阶段已报缺，报告不重复拦截）
      }
    }
  }
  return facts;
}

/** 聚合模块事实（矩阵是模块范围的唯一事实源） */
function collectModuleFacts(projectRoot: string, iteration: string): ModuleFact[] {
  const matrices = loadAllMatrices(projectRoot, iteration);
  const seen = new Set<string>();
  const modules: ModuleFact[] = [];
  for (const m of matrices) {
    const key = `${m.platform}/${m.unitSlug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    modules.push({ platform: m.platform, unitSlug: m.unitSlug, unit: m.unit, cases: readCaseFiles(projectRoot, m, iteration), matrix: m });
  }
  return modules;
}

/** 模块统计（上统计卡内容） */
function moduleStats(mod: ModuleFact): { total: number; passed: number; failed: number; skipped: number; executed: number; passRate: string; acCovered: number; acTotal: number } {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let executed = 0;
  for (const c of mod.matrix.cases) {
    if (c.lastRun) {
      executed++;
      if (c.status === 'passed') passed++;
      else if (c.status === 'failed') failed++;
      else if (c.status === 'skipped') skipped++;
    }
  }
  const judged = passed + failed;
  const passRate = judged > 0 ? `${((passed / judged) * 100).toFixed(1)}%` : '—';
  const acTotal = mod.matrix.traces.length;
  const acCovered = mod.matrix.traces.filter((t) => t.caseIds.length > 0).length;
  return { total: mod.matrix.cases.length, passed, failed, skipped, executed, passRate, acCovered, acTotal };
}

/** 总体报告（SUMMARY.md） */
function renderSummary(facts: RunReportFacts, modules: ModuleFact[]): string {
  const lines: string[] = [];
  lines.push(`# 测试总体报告 — ${facts.iteration}`, '');
  lines.push(`> RUN: ${facts.runId}  |  开始时间: ${facts.startedAt}  |  生成时间: ${new Date().toISOString().replace('T', ' ').slice(0, 19)}  |  终态: ${facts.pipelineStatus === 'done' ? '✅ 流水线完成' : '❌ 流水线终止'}`, '');

  // 三层链结论
  lines.push('## 流水线三层链结论', '');
  lines.push('| 层 | 结论 |');
  lines.push('|:---|:---|');
  if (facts.staticVerify) {
    const v = facts.staticVerify;
    lines.push(`| 层 1 静态验证 | ${v.passed ? '✅ 通过' : `❌ 未通过（${v.errorCount} error / ${v.warningCount} warning）`} |`);
  } else {
    lines.push('| 层 1 静态验证 | 未执行 |');
  }
  if (facts.contractResults.length > 0) {
    for (const e of facts.contractResults) {
      const skipNote = e.skippedReasons.length > 0 ? `（跳过：${e.skippedReasons[0].slice(0, 40)}）` : '';
      lines.push(`| 层 2 契约执行（${e.env}） | ${e.failed === 0 ? '✅' : '❌'} ${e.passed}/${e.total} 通过，${e.failed} 失败${skipNote} |`);
    }
  } else {
    lines.push(`| 层 2 契约执行 | 未执行${facts.envs.length > 0 ? `（环境 ${facts.envs.join('、')} 无契约用例或全部跳过）` : ''} |`);
  }
  if (facts.framework) {
    const f = facts.framework;
    if (f.framework === null) {
      lines.push('| 层 3 宿主框架 | 未接入宿主框架（项目 package.json 未声明 vitest/jest/playwright/pytest） |');
    } else {
      lines.push(`| 层 3 宿主框架（${f.framework}） | ${f.failed === 0 ? '✅' : '❌'} ${f.passed}/${f.total} 通过，${f.failed} 失败，${f.skipped} 跳过 |`);
    }
  } else {
    lines.push('| 层 3 宿主框架 | 未执行 |');
  }
  lines.push('');

  // 总体统计
  const totals = modules.reduce(
    (acc, m) => {
      const s = moduleStats(m);
      acc.total += s.total;
      acc.passed += s.passed;
      acc.failed += s.failed;
      acc.skipped += s.skipped;
      acc.acCovered += s.acCovered;
      acc.acTotal += s.acTotal;
      return acc;
    },
    { total: 0, passed: 0, failed: 0, skipped: 0, acCovered: 0, acTotal: 0 }
  );
  const judged = totals.passed + totals.failed;
  lines.push('## 总体统计', '');
  lines.push(`- 功能模块：${modules.length} 个  |  用例总数：${totals.total}  |  本轮执行：${totals.passed + totals.failed + totals.skipped} 条`);
  lines.push(`- 通过：${totals.passed}  |  失败：${totals.failed}  |  跳过：${totals.skipped}  |  通过率：${judged > 0 ? `${((totals.passed / judged) * 100).toFixed(1)}%` : '—'}`);
  lines.push(`- AC 覆盖：${totals.acCovered}/${totals.acTotal}（未覆盖 ${totals.acTotal - totals.acCovered} 条）`, '');

  // 按模块汇总表
  lines.push('## 模块汇总', '');
  if (modules.length === 0) {
    lines.push('（本轮无已登记模块——请先完成 gen/apply 用例登记）', '');
  } else {
    lines.push('| 模块（端/单元） | 用例 | 通过 | 失败 | 跳过 | 通过率 | AC 覆盖 | 模块报告 |');
    lines.push('|:---|:---:|:---:|:---:|:---:|:---:|:---:|:---|');
    for (const m of modules) {
      const s = moduleStats(m);
      const modFile = `modules/${m.platform}-${m.unitSlug}.md`;
      lines.push(`| ${m.platform}/${m.unitSlug} | ${s.total} | ${s.passed} | ${s.failed} | ${s.skipped} | ${s.passRate} | ${s.acCovered}/${s.acTotal} | [${modFile}](${modFile}) |`);
    }
    lines.push('');
  }

  lines.push('## 文件导航', '');
  lines.push('- 本文件：总体报告（SUMMARY.md）');
  lines.push('- 模块级报告：`modules/{端}-{单元}.md`（上部统计卡 + 下部用例明细）');
  lines.push('- 一一对应明细：`CASES.md`（全项目每条用例一行）', '');
  return lines.join('\n');
}

/** 模块级报告（modules/{端}-{单元}.md）：上统计卡 + 下明细 */
function renderModuleReport(mod: ModuleFact): string {
  const s = moduleStats(mod);
  const lines: string[] = [];
  lines.push(`# 模块报告 — ${mod.platform}/${mod.unit}`, '');
  lines.push(`> 单元: ${mod.unit}  |  端: ${mod.platform}`, '');

  // 上部：模块总体统计卡
  lines.push('## 模块统计', '');
  lines.push('| 指标 | 值 |');
  lines.push('|:---|:---|');
  lines.push(`| 用例总数 | ${s.total} |`);
  lines.push(`| 本轮执行 | ${s.executed} 条（通过 ${s.passed} / 失败 ${s.failed} / 跳过 ${s.skipped}） |`);
  lines.push(`| 通过率 | ${s.passRate} |`);
  lines.push(`| AC 覆盖 | ${s.acCovered}/${s.acTotal}${s.acTotal - s.acCovered > 0 ? `（未覆盖 ${s.acTotal - s.acCovered} 条）` : ''} |`);
  lines.push('');

  // 下部：用例明细（每条用例一行，状态取执行事实）
  lines.push('## 用例明细', '');
  const statusOf = (id: string): string => {
    const c = mod.matrix.cases.find((x) => x.caseId === id);
    return c ? STATUS_LABEL[c.status] ?? c.status : '未登记';
  };
  if (mod.cases.length === 0) {
    lines.push('（该模块无用例文件——请先 gen 接力回填用例）', '');
  } else {
    lines.push('| 用例 ID | 名称 | AC | 优先级 | 场景 | 状态 | 失败原因 |');
    lines.push('|:---|:---|:---|:---:|:---:|:---:|:---|');
    for (const c of mod.cases) {
      lines.push(`| ${c.id} | ${c.name.slice(0, 30)} | ${c.relatedAC.join(', ') || '—'} | ${c.priority} | ${c.scenario} | ${statusOf(c.id)} | ${c.failureReason ? c.failureReason.slice(0, 50) : '—'} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** 一一对应全局明细（CASES.md）：全项目每条用例一行 */
function renderCasesDetail(facts: RunReportFacts, modules: ModuleFact[]): string {
  const lines: string[] = [];
  lines.push(`# 用例一一对应明细 — ${facts.iteration}`, '');
  lines.push(`> RUN: ${facts.runId}  |  模块 ${modules.length} 个  |  用例逐条与执行状态一一对应`, '');
  let total = 0;
  const statusOf = (m: UnitMatrix, id: string): string => {
    const c = m.cases.find((x) => x.caseId === id);
    return c ? STATUS_LABEL[c.status] ?? c.status : '未登记';
  };
  const tableLines: string[] = [];
  tableLines.push('| 用例 ID | 模块（端/单元） | 名称 | AC | 状态 |');
  tableLines.push('|:---|:---|:---|:---|:---:|');
  for (const m of modules) {
    for (const c of m.cases) {
      total++;
      tableLines.push(`| ${c.id} | ${m.platform}/${m.unitSlug} | ${c.name.slice(0, 30)} | ${c.relatedAC.join(', ') || '—'} | ${statusOf(m.matrix, c.id)} |`);
    }
  }
  if (total === 0) {
    lines.push('（无已登记用例）', '');
  } else {
    lines.push(`共 ${total} 条用例：`, '');
    lines.push(...tableLines, '');
  }
  return lines.join('\n');
}

/**
 * 生成一轮测试的完整三级报告（run 结束调用；report --run 可手动补生成）。
 * 报告根目录：reports/{期次}/RUN-{runId}/。
 */
export function generateRunReport(projectRoot: string, facts: RunReportFacts): RunReportOutput {
  const modules = collectModuleFacts(projectRoot, facts.iteration);

  const reportDir = path.join(projectRoot, '.spectest', 'reports', facts.iteration, facts.runId);
  fs.ensureDirSync(reportDir);

  // SUMMARY.md 总体报告
  const summaryPath = path.join(reportDir, 'SUMMARY.md');
  fs.writeFileSync(summaryPath, renderSummary(facts, modules), 'utf-8');

  // modules/{端}-{单元}.md 模块级报告
  const modulePaths: string[] = [];
  const modulesDir = path.join(reportDir, 'modules');
  if (modules.length > 0) fs.ensureDirSync(modulesDir);
  for (const m of modules) {
    const p = path.join(modulesDir, `${m.platform}-${m.unitSlug}.md`);
    fs.writeFileSync(p, renderModuleReport(m), 'utf-8');
    modulePaths.push(p);
  }

  // CASES.md 一一对应明细
  const casesPath = path.join(reportDir, 'CASES.md');
  fs.writeFileSync(casesPath, renderCasesDetail(facts, modules), 'utf-8');

  return { dir: reportDir, summaryPath, modulePaths, casesPath, moduleCount: modules.length };
}
