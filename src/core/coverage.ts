import path from 'path';
import fs from 'fs-extra';
import { detectFramework, executeCommand } from './framework-run.js';
import { getIterationReportsRoot } from './trace-matrix.js';

/**
 * v0.7.0+（L3）：覆盖率驱动补用例 —— 未覆盖分支 → 针对性测试的闭环数据层
 *
 * 流程：探测宿主框架（复用 framework-run）→ 组装覆盖率命令执行 →
 * 解析 istanbul json-summary（vitest/jest）或 pytest coverage.json →
 * 缺口过滤（行/分支覆盖 < 阈值）→ 报告渲染（md + html）。
 * 纪律：无宿主框架 / 无覆盖率依赖 / 报告损坏，一律如实报缺，绝不脑补覆盖率。
 */

export interface CoverageFileStat {
  file: string;
  linesPct: number;
  branchesPct: number | null;
  missingLines: number[];
}

export interface CoverageSummary {
  linesPct: number | null;
  branchesPct: number | null;
}

export interface CoverageResult {
  framework: string | null;
  command: string | null;
  summary: CoverageSummary;
  files: CoverageFileStat[];
  /** 缺口文件（行覆盖或分支覆盖 < 阈值） */
  gaps: CoverageFileStat[];
  reportPath: string | null;
  outputTail: string;
}

/** 缺口阈值：行/分支覆盖率低于此值进入补测清单 */
export const GAP_THRESHOLD = 80;

/** istanbul json-summary（vitest --coverage.reporter=json-summary / jest --coverageReporters=json-summary） */
export function parseIstanbulSummary(json: unknown): { summary: CoverageSummary; files: CoverageFileStat[] } {
  const doc = json as Record<string, unknown>;
  const total = doc['total'] as { lines?: { pct?: number }; branches?: { pct?: number } } | undefined;
  const files: CoverageFileStat[] = [];
  for (const [k, v] of Object.entries(doc)) {
    if (k === 'total') continue;
    const f = v as { lines?: { pct?: number }; branches?: { pct?: number } };
    files.push({ file: k, linesPct: f?.lines?.pct ?? 0, branchesPct: f?.branches?.pct ?? null, missingLines: [] });
  }
  files.sort((a, b) => a.linesPct - b.linesPct);
  return { summary: { linesPct: total?.lines?.pct ?? null, branchesPct: total?.branches?.pct ?? null }, files };
}

/** pytest --cov-report=json 的 coverage.json */
export function parsePytestJson(json: unknown): { summary: CoverageSummary; files: CoverageFileStat[] } {
  const doc = json as {
    totals?: { percent_covered?: number };
    files?: Record<string, { executed_lines?: number[]; missing_lines?: number[]; summary?: { percent_covered?: number } }>;
  };
  const files: CoverageFileStat[] = [];
  for (const [k, v] of Object.entries(doc?.files ?? {})) {
    files.push({ file: k, linesPct: v?.summary?.percent_covered ?? 0, branchesPct: null, missingLines: v?.missing_lines ?? [] });
  }
  files.sort((a, b) => a.linesPct - b.linesPct);
  return { summary: { linesPct: doc?.totals?.percent_covered ?? null, branchesPct: null }, files };
}

/** 缺口过滤：行覆盖或分支覆盖低于阈值 */
export function filterGaps(files: CoverageFileStat[], threshold: number = GAP_THRESHOLD): CoverageFileStat[] {
  return files.filter((f) => f.linesPct < threshold || (f.branchesPct !== null && f.branchesPct < threshold));
}

/** 组装覆盖率命令（testDir 与 framework-run 层 3 同源拼接） */
function buildCoverageArgs(fw: { name: string; args: string[]; testDir: string }): string[] {
  switch (fw.name) {
    case 'vitest':
      return [...fw.args, '--coverage', '--coverage.reporter=json-summary', ...(fw.testDir ? [fw.testDir] : [])];
    case 'jest':
      return [...fw.args, '--coverage', '--coverageReporters=json-summary'];
    case 'pytest':
      return [...fw.args, '--cov=.', '--cov-report=json'];
    default:
      return fw.args;
  }
}

/** 执行宿主框架测试带覆盖率，解析报告归一 */
export async function runCoverage(projectRoot: string, timeoutMs: number = 180000): Promise<CoverageResult> {
  const result: CoverageResult = {
    framework: null, command: null,
    summary: { linesPct: null, branchesPct: null },
    files: [], gaps: [], reportPath: null, outputTail: '',
  };

  const fw = detectFramework(projectRoot);
  if (!fw) return result;

  result.framework = fw.name;
  const args = buildCoverageArgs(fw);
  result.command = [fw.command, ...args].join(' ');
  try {
    const output = await executeCommand(fw.command, args, projectRoot, timeoutMs);
    result.outputTail = output.slice(-2000);
  } catch (e) {
    result.outputTail = String(e);
  }

  const candidates = [
    path.join(projectRoot, 'coverage', 'coverage-summary.json'),
    path.join(projectRoot, 'coverage.json'),
  ];
  for (const c of candidates) {
    if (!fs.existsSync(c)) continue;
    try {
      const raw = fs.readJsonSync(c);
      const parsed = c.includes('coverage-summary') ? parseIstanbulSummary(raw) : parsePytestJson(raw);
      result.summary = parsed.summary;
      result.files = parsed.files;
      result.gaps = filterGaps(parsed.files);
      result.reportPath = c;
    } catch {
      // 报告损坏：如实报缺，不脑补
    }
    break;
  }
  return result;
}

// ============================================================
// 报告渲染（md + html 双格式，与 v0.6.0 三级报告同风格）
// ============================================================

export interface CoverageReportPaths {
  dir: string;
  md: string;
  html: string;
}

export function writeCoverageReport(
  projectRoot: string, iteration: string, covId: string, result: CoverageResult
): CoverageReportPaths {
  const dir = path.join(getIterationReportsRoot(projectRoot, iteration), covId); // v0.9.5+: 覆盖率报告落迭代层
  fs.ensureDirSync(dir);
  const mdPath = path.join(dir, 'COVERAGE.md');
  const htmlPath = path.join(dir, 'COVERAGE.html');
  fs.writeFileSync(mdPath, renderCoverageMd(covId, result), 'utf-8');
  fs.writeFileSync(htmlPath, renderCoverageHtml(covId, result), 'utf-8');
  return { dir, md: mdPath, html: htmlPath };
}

function pct(v: number | null): string {
  return v === null ? '—' : `${v}%`;
}

function renderCoverageMd(covId: string, result: CoverageResult): string {
  const lines: string[] = [];
  lines.push('# 覆盖率报告');
  lines.push('');
  lines.push(`> COV: ${covId}  |  框架: ${result.framework ?? '未接入'}  |  生成时间: ${new Date().toISOString().replace('T', ' ').slice(0, 19)}`);
  if (result.command) lines.push(`> 执行命令: \`${result.command}\``);
  lines.push('');
  lines.push('## 总体统计');
  lines.push('');
  lines.push('| 指标 | 覆盖率 |');
  lines.push('| :--- | :--- |');
  lines.push(`| 行覆盖 | ${pct(result.summary.linesPct)} |`);
  lines.push(`| 分支覆盖 | ${pct(result.summary.branchesPct)} |`);
  lines.push('');
  lines.push(`## 缺口文件（行/分支覆盖 < ${GAP_THRESHOLD}%）`);
  lines.push('');
  if (result.gaps.length === 0) {
    lines.push('✅ 无缺口文件（全部达标）。');
  } else {
    lines.push('| 文件 | 行覆盖 | 分支覆盖 | 缺失行（pytest） |');
    lines.push('| :--- | :---: | :---: | :--- |');
    for (const g of result.gaps) {
      const miss = g.missingLines.length > 0 ? g.missingLines.slice(0, 10).join(',') + (g.missingLines.length > 10 ? ' …' : '') : '—';
      lines.push(`| \`${g.file}\` | ${pct(g.linesPct)} | ${pct(g.branchesPct)} | ${miss} |`);
    }
  }
  lines.push('');
  lines.push('## 全量文件');
  lines.push('');
  lines.push('| 文件 | 行覆盖 | 分支覆盖 |');
  lines.push('| :--- | :---: | :---: |');
  for (const f of result.files) {
    lines.push(`| \`${f.file}\` | ${pct(f.linesPct)} | ${pct(f.branchesPct)} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderCoverageHtml(covId: string, result: CoverageResult): string {
  const rows = result.gaps.length > 0
    ? result.gaps.map((g) => `<tr><td><code>${escapeHtml(g.file)}</code></td><td>${pct(g.linesPct)}</td><td>${pct(g.branchesPct)}</td><td>${escapeHtml(g.missingLines.slice(0, 10).join(', ') || '—')}</td></tr>`).join('')
    : '<tr><td colspan="4">✅ 无缺口文件（全部达标）</td></tr>';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="UTF-8"><title>覆盖率报告 ${escapeHtml(covId)}</title>
<style>
body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;margin:24px;color:#222;background:#fafafa}
.card{background:#fff;border:1px solid #e5e5e5;border-radius:8px;padding:16px 20px;margin:12px 0}
h1{font-size:22px}h2{font-size:16px;margin:8px 0}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{border:1px solid #e5e5e5;padding:6px 10px;text-align:left}
th{background:#f5f5f5}
.meta{color:#666;font-size:13px}
.ok{color:#16a34a}.bad{color:#dc2626}
</style></head>
<body>
<h1>覆盖率报告</h1>
<p class="meta">COV: ${escapeHtml(covId)} ｜ 框架: ${escapeHtml(result.framework ?? '未接入')} ｜ 生成时间: ${escapeHtml(new Date().toISOString().replace('T', ' ').slice(0, 19))}</p>
${result.command ? `<p class="meta">执行命令: <code>${escapeHtml(result.command)}</code></p>` : ''}
<div class="card"><h2>总体统计</h2>
<table><tr><th>指标</th><th>覆盖率</th></tr>
<tr><td>行覆盖</td><td>${pct(result.summary.linesPct)}</td></tr>
<tr><td>分支覆盖</td><td>${pct(result.summary.branchesPct)}</td></tr></table></div>
<div class="card"><h2>缺口文件（行/分支覆盖 &lt; ${GAP_THRESHOLD}%）</h2>
<table><tr><th>文件</th><th>行覆盖</th><th>分支覆盖</th><th>缺失行（pytest）</th></tr>${rows}</table></div>
<div class="card"><h2>全量文件</h2>
<table><tr><th>文件</th><th>行覆盖</th><th>分支覆盖</th></tr>
${result.files.map((f) => `<tr><td><code>${escapeHtml(f.file)}</code></td><td>${pct(f.linesPct)}</td><td>${pct(f.branchesPct)}</td></tr>`).join('')}
</table></div>
</body></html>
`;
}
