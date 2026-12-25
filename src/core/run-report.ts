import path from 'path';
import fs from 'fs-extra';
import yaml from 'js-yaml';
import { loadAllMatrices, getUnitSuitesDir, getIterationReportsRoot, type UnitMatrix } from './trace-matrix.js';

/**
 * run-report.ts —— 每轮测试必有报告（v0.5.2+）
 *
 * 三级报告体系，run 流水线结束（无论成败）自动落盘：
 *   iterations/{期次}/reports/RUN-{runId}/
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
  /** v0.8.0+: 依赖阻塞数（dependsOn 级联/环，不计失败） */
  blocked: number;
  blockedReasons: string[];
  /** v0.8.0+: DB 断言明细（caseId → 是否通过） */
  dbChecks: { caseId: string; passed: boolean }[];
}

/** 外部案例直跑事实（--case-file） */
export interface ExternalCaseFact {
  /** 挂载端（--platform 显式 > 用例 ID 提取） */
  platform: string;
  /** 挂载单元（用例 ID 提取） */
  unit: string;
  /** 本轮提交执行的外部用例 ID（保序） */
  caseIds: string[];
  /** 失败明细（caseId → 原因）；不在列表内 = 通过 */
  failures: { caseId: string; reason: string }[];
  /** v0.8.0+: 依赖阻塞明细（dependsOn 级联/环）；不在 failures 也不在 blocked = 通过 */
  blocked: { caseId: string; reason: string }[];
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
  /** --unit 过滤后的聚焦模块（未过滤 = 全量） */
  units?: string[];
  /** v0.6.0+: 冒烟模式（层 2 收窄 P0、层 3 跳过快跑） */
  smoke?: boolean;
  /** v0.6.0+: AI 视觉验证开关（生成验证剧本，AI_RESULT.md 回流并入报告） */
  ai?: boolean;
  /** v0.6.0+: 外部案例直跑（--case-file）：挂载端/单元 + 用例 ID 列表 + 失败明细 */
  externalCases?: ExternalCaseFact | null;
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
  /** v0.6.0+: HTML 双格式落盘路径（与 md 一一对应 + index 聚合导航） */
  indexHtmlPath: string;
  /** v0.6.0+: AI 视觉验证剧本路径（--ai 开关开启时落盘；未开启为 null） */
  aiPlaybookPath: string | null;
  summaryHtmlPath: string;
  moduleHtmlPaths: string[];
  casesHtmlPath: string;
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
function collectModuleFacts(projectRoot: string, iteration: string, units?: string[]): ModuleFact[] {
  const matrices = loadAllMatrices(projectRoot, iteration);
  const seen = new Set<string>();
  const modules: ModuleFact[] = [];
  for (const m of matrices) {
    if (units && units.length > 0 && !units.includes(m.unitSlug) && !units.includes(m.unit)) continue;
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
function renderSummary(facts: RunReportFacts, modules: ModuleFact[], aiResult: string | null = null): string {
  const lines: string[] = [];
  lines.push(`# 测试总体报告 — ${facts.iteration}`, '');
  const meta = `> RUN: ${facts.runId}  |  开始时间: ${facts.startedAt}  |  生成时间: ${new Date().toISOString().replace('T', ' ').slice(0, 19)}  |  终态: ${facts.pipelineStatus === 'done' ? '✅ 流水线完成' : '❌ 流水线终止'}${facts.smoke ? '  |  🚬 冒烟模式（P0 快跑）' : ''}`;
  lines.push(meta, '');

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
      // v0.8.0+: 依赖阻塞与 DB 断言如实并排呈现（阻塞根因是前置，不计入失败）
      const blockNote = e.blocked > 0 ? `，${e.blocked} 阻塞` : '';
      const dbNote = e.dbChecks.length > 0 ? `，DB 断言 ${e.dbChecks.filter((d) => d.passed).length}/${e.dbChecks.length} 过` : '';
      lines.push(`| 层 2 契约执行（${e.env}） | ${e.failed === 0 ? '✅' : '❌'} ${e.passed}/${e.total} 通过，${e.failed} 失败${blockNote}${dbNote}${skipNote} |`);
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
  lines.push('- 一一对应明细：`CASES.md`（全项目每条用例一行）');
  lines.push('- HTML 版：`index.html`（聚合导航）/ `SUMMARY.html` / `modules/*.html` / `CASES.html`', '');

  // v0.6.0+: 外部案例直跑节（--case-file）
  if (facts.externalCases) {
    const ext = facts.externalCases;
    const failedIds = new Set(ext.failures.map((f) => f.caseId));
    const blockedIds = new Set(ext.blocked.map((b) => b.caseId));
    const passed = ext.caseIds.filter((id) => !failedIds.has(id) && !blockedIds.has(id)).length;
    lines.push('## 外部案例直跑（--case-file）', '');
    lines.push(`- 挂载模块：${ext.platform}/${ext.unit}  |  用例 ${ext.caseIds.length} 条  |  通过 ${passed}  |  失败 ${ext.failures.length}  |  阻塞 ${ext.blocked.length}`);
    lines.push(`- 模块报告：[modules/${ext.platform}-external.md](modules/${ext.platform}-external.md)`, '');
    lines.push('| 用例 ID | 结果 | 失败/阻塞原因 |');
    lines.push('|:---|:---:|:---|');
    for (const id of ext.caseIds) {
      const f = ext.failures.find((x) => x.caseId === id);
      const b = ext.blocked.find((x) => x.caseId === id);
      const label = f ? '❌ 失败' : b ? '⛔ 阻塞' : '✅ 通过';
      lines.push(`| ${id} | ${label} | ${f ? f.reason.slice(0, 60) : b ? b.reason.slice(0, 60) : '—'} |`);
    }
    lines.push('');
  }

  // v0.6.0+: AI 视觉验证节（--ai 开关；AI_RESULT.md 回流后并入）
  if (facts.ai) {
    lines.push('## AI 视觉验证', '');
    lines.push('- 验证剧本：`AI_PLAYBOOK.md`（自然语言验证步骤，宿主 AI 用浏览器执行）');
    lines.push('- 结果回流：执行结论写入同目录 `AI_RESULT.md` 后重跑报告生成即并入本节', '');
    if (aiResult) {
      lines.push('### AI 执行结果', '');
      lines.push(aiResult.slice(0, 2000), '');
    } else {
      lines.push('状态：⏳ 待宿主 AI 执行（剧本已就绪）', '');
    }
  }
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

/** 外部案例模块级报告（modules/{端}-external.md）：上统计卡 + 下明细 */
function renderExternalModuleReport(facts: RunReportFacts, ext: ExternalCaseFact): string {
  const total = ext.caseIds.length;
  const passed = total - ext.failures.length - ext.blocked.length;
  const passRate = total > 0 ? `${((passed / total) * 100).toFixed(1)}%` : '—';
  const lines: string[] = [];
  lines.push(`# 模块报告 — ${ext.platform}/${ext.unit}（外部案例直跑）`, '');
  lines.push(`> 单元: ${ext.unit}  |  端: ${ext.platform}  |  来源: --case-file（不落项目事实源）`, '');

  // 上部：模块总体统计卡
  lines.push('## 模块统计', '');
  lines.push('| 指标 | 值 |');
  lines.push('|:---|:---|');
  lines.push(`| 用例总数 | ${total} |`);
  lines.push(`| 本轮执行 | ${total} 条（通过 ${passed} / 失败 ${ext.failures.length} / 阻塞 ${ext.blocked.length}） |`);
  lines.push(`| 通过率 | ${passRate} |`);
  lines.push('| AC 覆盖 | —（外部用例未登记矩阵） |');
  lines.push('');

  // 下部：用例明细（每条一行，结果取执行事实）
  lines.push('## 用例明细', '');
  if (total === 0) {
    lines.push('（无外部用例）', '');
  } else {
    lines.push('| 用例 ID | 结果 | 失败/阻塞原因 |');
    lines.push('|:---|:---:|:---|');
    for (const id of ext.caseIds) {
      const f = ext.failures.find((x) => x.caseId === id);
      const b = ext.blocked.find((x) => x.caseId === id);
      const label = f ? '❌ 失败' : b ? '⛔ 阻塞' : '✅ 通过';
      lines.push(`| ${id} | ${label} | ${f ? f.reason.slice(0, 50) : b ? b.reason.slice(0, 50) : '—'} |`);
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
  if (facts.externalCases) {
    const ext = facts.externalCases;
    const failedIds = new Set(ext.failures.map((f) => f.caseId));
    const blockedIds = new Set(ext.blocked.map((b) => b.caseId));
    for (const id of ext.caseIds) {
      total++;
      const label = failedIds.has(id) ? '❌ 失败' : blockedIds.has(id) ? '⛔ 阻塞' : '✅ 通过';
      tableLines.push(`| ${id} | ${ext.platform}/${ext.unit}（外部直跑） | — | — | ${label} |`);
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

// ═══════════════════════════════════════════════════════
// v0.6.0+: HTML 双格式渲染——与 md 版平行消费同一批结构化事实，零外部依赖
// ═══════════════════════════════════════════════════════

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function statusLabelOf(m: UnitMatrix, id: string): string {
  const c = m.cases.find((x) => x.caseId === id);
  return c ? STATUS_LABEL[c.status] ?? c.status : '未登记';
}

function statusBadge(label: string): string {
  const cls = label === '通过' ? 'b-pass' : label === '失败' ? 'b-fail' : label === '跳过' ? 'b-skip' : 'b-other';
  return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
}

function htmlShell(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root { --ok:#16a34a; --bad:#dc2626; --skip:#6b7280; --warn:#d97706; --bg:#f8fafc; --ink:#1f2937; }
* { box-sizing:border-box; margin:0; padding:0; }
body { font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif; background:var(--bg); color:var(--ink); padding:24px; }
.wrap { max-width:1080px; margin:0 auto; }
.card { background:#fff; border-radius:12px; padding:20px 24px; margin-bottom:16px; box-shadow:0 1px 3px rgba(0,0,0,.06); }
h1 { font-size:22px; margin-bottom:4px; }
h2 { font-size:16px; margin:0 0 12px; border-left:4px solid #2563eb; padding-left:8px; }
.meta { color:#6b7280; font-size:13px; margin-bottom:8px; }
table { width:100%; border-collapse:collapse; font-size:13px; }
th, td { padding:8px 10px; border-bottom:1px solid #e5e7eb; text-align:left; }
th { background:#f3f4f6; font-weight:600; }
.badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; }
.b-pass { background:#dcfce7; color:var(--ok); }
.b-fail { background:#fee2e2; color:var(--bad); }
.b-skip { background:#f3f4f6; color:var(--skip); }
.b-other { background:#fef3c7; color:var(--warn); }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; margin-bottom:12px; }
.stat { background:#f9fafb; border-radius:10px; padding:14px; text-align:center; }
.stat .num { font-size:26px; font-weight:700; }
.stat .lbl { font-size:12px; color:#6b7280; margin-top:2px; }
a { color:#2563eb; text-decoration:none; }
a:hover { text-decoration:underline; }
.ok { color:var(--ok); font-weight:600; }
.bad { color:var(--bad); font-weight:600; }
</style>
</head>
<body><div class="wrap">${body}</div></body>
</html>`;
}

function pipelineTableHtml(facts: RunReportFacts): string {
  const rows: string[] = [];
  if (facts.staticVerify) {
    const v = facts.staticVerify;
    rows.push(v.passed
      ? '<tr><td>层 1 静态验证</td><td><span class="ok">✅ 通过</span></td></tr>'
      : `<tr><td>层 1 静态验证</td><td><span class="bad">❌ 未通过（${v.errorCount} error / ${v.warningCount} warning）</span></td></tr>`);
  } else {
    rows.push('<tr><td>层 1 静态验证</td><td>未执行</td></tr>');
  }
  if (facts.contractResults.length > 0) {
    for (const e of facts.contractResults) {
      const blockNote = e.blocked > 0 ? `，${e.blocked} 阻塞` : '';
      rows.push(`<tr><td>层 2 契约执行（${escapeHtml(e.env)}）</td><td>${e.failed === 0 ? '<span class="ok">✅</span>' : '<span class="bad">❌</span>'} ${e.passed}/${e.total} 通过，${e.failed} 失败${blockNote}</td></tr>`);
    }
  } else {
    rows.push('<tr><td>层 2 契约执行</td><td>未执行</td></tr>');
  }
  if (facts.framework) {
    const f = facts.framework;
    rows.push(f.framework === null
      ? '<tr><td>层 3 宿主框架</td><td>未接入宿主框架</td></tr>'
      : `<tr><td>层 3 宿主框架（${escapeHtml(f.framework)}）</td><td>${f.failed === 0 ? '<span class="ok">✅</span>' : '<span class="bad">❌</span>'} ${f.passed}/${f.total} 通过，${f.failed} 失败，${f.skipped} 跳过</td></tr>`);
  } else {
    rows.push('<tr><td>层 3 宿主框架</td><td>未执行</td></tr>');
  }
  return `<table><thead><tr><th>层</th><th>结论</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function overallStatsHtml(modules: ModuleFact[]): string {
  const totals = modules.reduce(
    (acc, m) => {
      const s = moduleStats(m);
      acc.total += s.total;
      acc.passed += s.passed;
      acc.failed += s.failed;
      acc.skipped += s.skipped;
      return acc;
    },
    { total: 0, passed: 0, failed: 0, skipped: 0 }
  );
  const judged = totals.passed + totals.failed;
  const passRate = judged > 0 ? `${((totals.passed / judged) * 100).toFixed(1)}%` : '—';
  return `<div class="grid">
<div class="stat"><div class="num">${modules.length}</div><div class="lbl">功能模块</div></div>
<div class="stat"><div class="num">${totals.total}</div><div class="lbl">用例总数</div></div>
<div class="stat"><div class="num ok">${totals.passed}</div><div class="lbl">通过</div></div>
<div class="stat"><div class="num bad">${totals.failed}</div><div class="lbl">失败</div></div>
<div class="stat"><div class="num">${totals.skipped}</div><div class="lbl">跳过</div></div>
<div class="stat"><div class="num">${passRate}</div><div class="lbl">通过率</div></div>
</div>`;
}

function moduleTableHtml(modules: ModuleFact[]): string {
  if (modules.length === 0) return '<p>（本轮无已登记模块）</p>';
  const rows = modules
    .map((m) => {
      const s = moduleStats(m);
      const modFile = `modules/${m.platform}-${m.unitSlug}.html`;
      return `<tr><td>${escapeHtml(m.platform)}/${escapeHtml(m.unitSlug)}</td><td>${s.total}</td><td>${s.passed}</td><td>${s.failed}</td><td>${s.skipped}</td><td>${s.passRate}</td><td>${s.acCovered}/${s.acTotal}</td><td><a href="${modFile}">查看模块报告</a></td></tr>`;
    })
    .join('');
  return `<table><thead><tr><th>模块（端/单元）</th><th>用例</th><th>通过</th><th>失败</th><th>跳过</th><th>通过率</th><th>AC 覆盖</th><th>模块报告</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function casesTableHtml(facts: RunReportFacts, modules: ModuleFact[]): string {
  const rows: string[] = [];
  let total = 0;
  for (const m of modules) {
    for (const c of m.cases) {
      total++;
      rows.push(`<tr><td>${escapeHtml(c.id)}</td><td>${escapeHtml(m.platform)}/${escapeHtml(m.unitSlug)}</td><td>${escapeHtml(c.name.slice(0, 30))}</td><td>${escapeHtml(c.relatedAC.join(', ') || '—')}</td><td>${statusBadge(statusLabelOf(m.matrix, c.id))}</td></tr>`);
    }
  }
  if (total === 0) return '<p>（无已登记用例）</p>';
  return `<p>共 ${total} 条用例：</p><table><thead><tr><th>用例 ID</th><th>模块（端/单元）</th><th>名称</th><th>AC</th><th>状态</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

/** SUMMARY.html 主体（与 SUMMARY.md 一一对应） */
function summaryBodyHtml(facts: RunReportFacts, modules: ModuleFact[], aiResult: string | null = null): string {
  return `
<h1>测试总体报告 — ${escapeHtml(facts.iteration)}</h1>
<p class="meta">RUN: ${escapeHtml(facts.runId)} ｜ 开始时间: ${escapeHtml(facts.startedAt)} ｜ 终态: ${facts.pipelineStatus === 'done' ? '<span class="ok">✅ 流水线完成</span>' : '<span class="bad">❌ 流水线终止</span>'}${facts.smoke ? ' ｜ 🚬 冒烟模式（P0 快跑）' : ''}</p>
<div class="card"><h2>流水线三层链结论</h2>${pipelineTableHtml(facts)}</div>
<div class="card"><h2>总体统计</h2>${overallStatsHtml(modules)}</div>
<div class="card"><h2>模块汇总</h2>${moduleTableHtml(modules)}</div>${externalCardHtml(facts)}
<div class="card"><h2>文件导航</h2><p><a href="index.html">index.html</a> 聚合导航 ｜ <a href="CASES.html">CASES.html</a> 一一对应明细 ｜ <a href="SUMMARY.md">SUMMARY.md</a>（Markdown 版）</p></div>${facts.ai ? `
<div class="card"><h2>AI 视觉验证</h2><p>验证剧本：<a href="AI_PLAYBOOK.md">AI_PLAYBOOK.md</a>（宿主 AI 用浏览器执行）；结论写入同目录 <code>AI_RESULT.md</code> 后重跑报告生成即并入本节。</p>${aiResult ? `<h2>AI 执行结果</h2><pre style="white-space:pre-wrap;font-size:13px;">${escapeHtml(aiResult.slice(0, 2000))}</pre>` : '<p class="meta">状态：⏳ 待宿主 AI 执行（剧本已就绪）</p>'}</div>` : ''}`;
}

function renderSummaryHtml(facts: RunReportFacts, modules: ModuleFact[], aiResult: string | null = null): string {
  return htmlShell(`测试总体报告 — ${facts.iteration}`, summaryBodyHtml(facts, modules, aiResult));
}

/** index.html 聚合导航：总体 + 模块汇总 + 全量用例明细一页尽览 */
function renderIndexHtml(facts: RunReportFacts, modules: ModuleFact[], aiResult: string | null = null): string {
  const body = summaryBodyHtml(facts, modules, aiResult);
  const casesCard = `<div class="card"><h2>用例一一对应明细（全项目）</h2>${casesTableHtml(facts, modules)}</div>`;
  const marker = '<div class="card"><h2>文件导航</h2>';
  return htmlShell(`测试总体报告 — ${facts.iteration}`, body.replace(marker, `${casesCard}
${marker}`));
}

function renderModuleReportHtml(mod: ModuleFact): string {
  const s = moduleStats(mod);
  const detail = mod.cases.length === 0
    ? '<p>（该模块无用例文件——请先 gen 接力回填用例）</p>'
    : `<table><thead><tr><th>用例 ID</th><th>名称</th><th>AC</th><th>优先级</th><th>场景</th><th>状态</th><th>失败原因</th></tr></thead><tbody>${mod.cases
        .map((c) => `<tr><td>${escapeHtml(c.id)}</td><td>${escapeHtml(c.name.slice(0, 30))}</td><td>${escapeHtml(c.relatedAC.join(', ') || '—')}</td><td>${escapeHtml(c.priority)}</td><td>${escapeHtml(c.scenario)}</td><td>${statusBadge(statusLabelOf(mod.matrix, c.id))}</td><td>${escapeHtml(c.failureReason ? c.failureReason.slice(0, 50) : '—')}</td></tr>`)
        .join('')}</tbody></table>`;
  const body = `
<h1>模块报告 — ${escapeHtml(mod.platform)}/${escapeHtml(mod.unit)}</h1>
<p class="meta">单元: ${escapeHtml(mod.unit)} ｜ 端: ${escapeHtml(mod.platform)} ｜ <a href="../index.html">← 返回总体报告</a></p>
<div class="card"><h2>模块统计</h2>
<div class="grid">
<div class="stat"><div class="num">${s.total}</div><div class="lbl">用例总数</div></div>
<div class="stat"><div class="num">${s.executed}</div><div class="lbl">本轮执行</div></div>
<div class="stat"><div class="num ok">${s.passed}</div><div class="lbl">通过</div></div>
<div class="stat"><div class="num bad">${s.failed}</div><div class="lbl">失败</div></div>
<div class="stat"><div class="num">${s.skipped}</div><div class="lbl">跳过</div></div>
<div class="stat"><div class="num">${s.passRate}</div><div class="lbl">通过率</div></div>
<div class="stat"><div class="num">${s.acCovered}/${s.acTotal}</div><div class="lbl">AC 覆盖</div></div>
</div></div>
<div class="card"><h2>用例明细</h2>${detail}</div>`;
  return htmlShell(`模块报告 — ${mod.platform}/${mod.unit}`, body);
}

/** 外部案例直跑卡片（SUMMARY/index/CASES 共用） */
function externalCardHtml(facts: RunReportFacts): string {
  const ext = facts.externalCases;
  if (!ext) return '';
  const total = ext.caseIds.length;
  const passed = total - ext.failures.length - ext.blocked.length;
  const rows = ext.caseIds.map((id) => {
    const f = ext.failures.find((x) => x.caseId === id);
    const b = ext.blocked.find((x) => x.caseId === id);
    const result = f ? '<span class="bad">❌ 失败</span>' : b ? '<span style="color:var(--warn)">⛔ 阻塞</span>' : '<span class="ok">✅ 通过</span>';
    const reason = f ? f.reason.slice(0, 60) : b ? b.reason.slice(0, 60) : '—';
    return `<tr><td>${escapeHtml(id)}</td><td>${result}</td><td>${escapeHtml(reason)}</td></tr>`;
  }).join('');
  return `
<div class="card"><h2>外部案例直跑（--case-file）</h2>
<p class="meta">挂载模块：${escapeHtml(ext.platform)}/${escapeHtml(ext.unit)} ｜ 用例 ${total} 条 ｜ 通过 ${passed} ｜ 失败 ${ext.failures.length} ｜ 阻塞 ${ext.blocked.length} ｜ <a href="modules/${escapeHtml(ext.platform)}-external.html">模块报告</a></p>
<table><thead><tr><th>用例 ID</th><th>结果</th><th>失败/阻塞原因</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** 外部案例模块级报告 HTML（modules/{端}-external.html） */
function renderExternalModuleHtml(facts: RunReportFacts, ext: ExternalCaseFact): string {
  const total = ext.caseIds.length;
  const passed = total - ext.failures.length - ext.blocked.length;
  const passRate = total > 0 ? `${((passed / total) * 100).toFixed(1)}%` : '—';
  const rows = ext.caseIds.map((id) => {
    const f = ext.failures.find((x) => x.caseId === id);
    const b = ext.blocked.find((x) => x.caseId === id);
    const result = f ? '<span class="bad">❌ 失败</span>' : b ? '<span style="color:var(--warn)">⛔ 阻塞</span>' : '<span class="ok">✅ 通过</span>';
    const reason = f ? f.reason.slice(0, 50) : b ? b.reason.slice(0, 50) : '—';
    return `<tr><td>${escapeHtml(id)}</td><td>${result}</td><td>${escapeHtml(reason)}</td></tr>`;
  }).join('');
  const body = `
<h1>模块报告 — ${escapeHtml(ext.platform)}/${escapeHtml(ext.unit)}（外部案例直跑）</h1>
<p class="meta">单元: ${escapeHtml(ext.unit)} ｜ 端: ${escapeHtml(ext.platform)} ｜ 来源: --case-file（不落项目事实源） ｜ <a href="../index.html">← 返回总体报告</a></p>
<div class="card"><h2>模块统计</h2>
<div class="grid">
<div class="stat"><div class="num">${total}</div><div class="lbl">用例总数</div></div>
<div class="stat"><div class="num">${total}</div><div class="lbl">本轮执行</div></div>
<div class="stat"><div class="num ok">${passed}</div><div class="lbl">通过</div></div>
<div class="stat"><div class="num bad">${ext.failures.length}</div><div class="lbl">失败</div></div>
<div class="stat"><div class="num">${ext.blocked.length}</div><div class="lbl">阻塞</div></div>
<div class="stat"><div class="num">${passRate}</div><div class="lbl">通过率</div></div>
<div class="stat"><div class="num">—</div><div class="lbl">AC 覆盖</div></div>
</div></div>
<div class="card"><h2>用例明细</h2><table><thead><tr><th>用例 ID</th><th>结果</th><th>失败/阻塞原因</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  return htmlShell(`模块报告 — ${ext.platform}/${ext.unit}`, body);
}

function renderCasesHtml(facts: RunReportFacts, modules: ModuleFact[]): string {
  const body = `
<h1>用例一一对应明细 — ${escapeHtml(facts.iteration)}</h1>
<p class="meta">RUN: ${escapeHtml(facts.runId)} ｜ 模块 ${modules.length} 个 ｜ <a href="index.html">← 返回总体报告</a></p>
<div class="card"><h2>全项目用例（每条一行）</h2>${casesTableHtml(facts, modules)}</div>${externalCardHtml(facts)}`;
  return htmlShell(`用例一一对应明细 — ${facts.iteration}`, body);
}

/** AI 视觉验证剧本（--ai 开关）：自然语言验证步骤，宿主 AI 用浏览器执行 */
function renderAiPlaybook(facts: RunReportFacts, modules: ModuleFact[]): string {
  const lines: string[] = [];
  lines.push(`# AI 视觉验证剧本 — ${facts.iteration}`, '');
  lines.push(`> RUN: ${facts.runId}  |  生成时间: ${new Date().toISOString().replace('T', ' ').slice(0, 19)}`, '');
  lines.push('> 执行方式：宿主 AI 使用浏览器（Browser 子代理）按自然语言步骤逐条验证；', '');
  lines.push('> 结论写入同目录 `AI_RESULT.md`（每条：用例 ID ｜ 通过/失败 ｜ 一句话结论 ｜ 截图路径），重跑报告生成即并入 AI 节。', '');
  for (const m of modules) {
    lines.push(`## 模块 ${m.platform}/${m.unit}`, '');
    for (const c of m.cases) {
      const st = statusLabelOf(m.matrix, c.id);
      const hint = st === '通过' ? '已通过（抽查确认）' : st === '失败' ? '本轮失败（重点重验）' : '本轮未执行';
      lines.push(`### ${c.id}：${c.name}`, '');
      lines.push(`- AC：${c.relatedAC.join('、') || '—'}　优先级：${c.priority}　场景：${c.scenario}　执行状态：${st}（${hint}）`);
      lines.push(`- 验证指令：打开 ${m.platform} 端「${m.unit}」相关页面，逐条核对上述 AC；关键状态逐屏截图（成功态/失败态/边界态）`);
      lines.push(`- 预期：AC 逐条满足${st === '失败' ? '，并复核失败原因是否已修复' : ''}`, '');
    }
  }
  lines.push('## 回流格式', '');
  lines.push('```');
  lines.push('### TS-xxx-xxx-unit-AC-001');
  lines.push('- 结论：通过 / 失败');
  lines.push('- 说明：一句话结论');
  lines.push('- 截图：screenshots/xxx.png');
  lines.push('```', '');
  return lines.join('\n');
}

/**
 * 生成一轮测试的完整三级报告（run 结束调用；report --run 可手动补生成）。
 * 报告根目录：iterations/{期次}/reports/RUN-{runId}/。
 */
export function generateRunReport(projectRoot: string, facts: RunReportFacts): RunReportOutput {
  const modules = collectModuleFacts(projectRoot, facts.iteration, facts.units);

  const reportDir = path.join(getIterationReportsRoot(projectRoot, facts.iteration), facts.runId); // v0.9.5+: 轮次报告落迭代层
  fs.ensureDirSync(reportDir);

  // SUMMARY.md 总体报告
  // v0.6.0+: AI 视觉验证（--ai 开关）：先读回流结果（若有），剧本与 AI 节一并渲染
  let aiResult: string | null = null;
  let aiPlaybookPath: string | null = null;
  if (facts.ai) {
    aiPlaybookPath = path.join(reportDir, 'AI_PLAYBOOK.md');
    fs.writeFileSync(aiPlaybookPath, renderAiPlaybook(facts, modules), 'utf-8');
    const aiResultPath = path.join(reportDir, 'AI_RESULT.md');
    if (fs.existsSync(aiResultPath)) aiResult = fs.readFileSync(aiResultPath, 'utf-8');
  }

  const summaryPath = path.join(reportDir, 'SUMMARY.md');
  fs.writeFileSync(summaryPath, renderSummary(facts, modules, aiResult), 'utf-8');

  // modules/{端}-{单元}.md 模块级报告
  const modulePaths: string[] = [];
  const modulesDir = path.join(reportDir, 'modules');
  if (modules.length > 0 || facts.externalCases) fs.ensureDirSync(modulesDir);
  for (const m of modules) {
    const p = path.join(modulesDir, `${m.platform}-${m.unitSlug}.md`);
    fs.writeFileSync(p, renderModuleReport(m), 'utf-8');
    modulePaths.push(p);
  }
  // v0.6.0+: 外部案例直跑模块报告（上统计卡 + 下明细）
  if (facts.externalCases) {
    const p = path.join(modulesDir, `${facts.externalCases.platform}-external.md`);
    fs.writeFileSync(p, renderExternalModuleReport(facts, facts.externalCases), 'utf-8');
    modulePaths.push(p);
  }

  // CASES.md 一一对应明细
  const casesPath = path.join(reportDir, 'CASES.md');
  fs.writeFileSync(casesPath, renderCasesDetail(facts, modules), 'utf-8');

  // v0.6.0+: HTML 双格式（与 md 一一对应 + index 聚合导航）
  const summaryHtmlPath = path.join(reportDir, 'SUMMARY.html');
  fs.writeFileSync(summaryHtmlPath, renderSummaryHtml(facts, modules, aiResult), 'utf-8');
  const casesHtmlPath = path.join(reportDir, 'CASES.html');
  fs.writeFileSync(casesHtmlPath, renderCasesHtml(facts, modules), 'utf-8');
  const moduleHtmlPaths: string[] = [];
  for (const m of modules) {
    const p = path.join(modulesDir, `${m.platform}-${m.unitSlug}.html`);
    fs.writeFileSync(p, renderModuleReportHtml(m), 'utf-8');
    moduleHtmlPaths.push(p);
  }
  if (facts.externalCases) {
    const p = path.join(modulesDir, `${facts.externalCases.platform}-external.html`);
    fs.writeFileSync(p, renderExternalModuleHtml(facts, facts.externalCases), 'utf-8');
    moduleHtmlPaths.push(p);
  }
  const indexHtmlPath = path.join(reportDir, 'index.html');
  fs.writeFileSync(indexHtmlPath, renderIndexHtml(facts, modules, aiResult), 'utf-8');

  return {
    dir: reportDir, summaryPath, modulePaths, casesPath, moduleCount: modules.length + (facts.externalCases ? 1 : 0),
    indexHtmlPath, summaryHtmlPath, moduleHtmlPaths, casesHtmlPath, aiPlaybookPath,
  };
}
