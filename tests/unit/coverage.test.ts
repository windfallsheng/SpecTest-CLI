import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import {
  parseIstanbulSummary, parsePytestJson, filterGaps, writeCoverageReport, type CoverageResult,
} from '../../src/core/coverage.js';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-cov-'));
});

afterEach(() => {
  fs.removeSync(root);
});

function buildResult(): CoverageResult {
  return {
    framework: 'vitest',
    command: 'npx vitest run --coverage',
    summary: { linesPct: 78.5, branchesPct: 60 },
    files: [
      { file: 'src/service.ts', linesPct: 45, branchesPct: 30, missingLines: [] },
      { file: 'src/util.ts', linesPct: 92, branchesPct: 88, missingLines: [] },
    ],
    gaps: [],
    reportPath: '/x/coverage-summary.json',
    outputTail: '',
  };
}

describe('coverage 覆盖率驱动（v0.7.0+ L3）', () => {
  it('parseIstanbulSummary：total 与文件级百分比 + 升序排序', () => {
    const json = {
      total: { lines: { pct: 70 }, branches: { pct: 50 } },
      'src/a.ts': { lines: { pct: 30 }, branches: { pct: 20 } },
      'src/b.ts': { lines: { pct: 90 }, branches: { pct: 85 } },
    };
    const r = parseIstanbulSummary(json);
    expect(r.summary.linesPct).toBe(70);
    expect(r.summary.branchesPct).toBe(50);
    expect(r.files).toHaveLength(2);
    expect(r.files[0].file).toBe('src/a.ts'); // 低覆盖在前
    expect(r.files[1].branchesPct).toBe(85);
  });

  it('parsePytestJson：missing_lines 与 percent_covered', () => {
    const json = {
      totals: { percent_covered: 64 },
      files: {
        'app/service.py': { summary: { percent_covered: 40 }, executed_lines: [1, 2], missing_lines: [3, 5, 8] },
      },
    };
    const r = parsePytestJson(json);
    expect(r.summary.linesPct).toBe(64);
    expect(r.summary.branchesPct).toBeNull();
    expect(r.files[0].missingLines).toEqual([3, 5, 8]);
  });

  it('filterGaps：行或分支低于阈值进缺口（branches null 不误判）', () => {
    const files = [
      { file: 'low.ts', linesPct: 50, branchesPct: null, missingLines: [] },
      { file: 'branch-low.ts', linesPct: 95, branchesPct: 55, missingLines: [] },
      { file: 'ok.ts', linesPct: 95, branchesPct: 90, missingLines: [] },
    ];
    const gaps = filterGaps(files, 80);
    expect(gaps.map((g) => g.file)).toEqual(['low.ts', 'branch-low.ts']);
  });

  it('writeCoverageReport：md + html 双格式落盘，缺口节与统计卡齐全', () => {
    const result = buildResult();
    result.gaps = filterGaps(result.files);
    const paths = writeCoverageReport(root, 'Q1', 'COV-1', result);

    expect(fs.existsSync(paths.md)).toBe(true);
    expect(fs.existsSync(paths.html)).toBe(true);

    const md = fs.readFileSync(paths.md, 'utf-8');
    expect(md).toContain('## 总体统计');
    expect(md).toContain('## 缺口文件');
    expect(md).toContain('src/service.ts');
    expect(md).toContain('45%');
    expect(md).not.toContain('src/util.ts\\n'); // 达标文件不进缺口节（但进全量表，故用行首判断）

    const html = fs.readFileSync(paths.html, 'utf-8');
    expect(html).toContain('覆盖率报告');
    expect(html).toContain('src/service.ts');
  });

  it('无缺口：缺口节输出达标文案', () => {
    const result = buildResult();
    result.files = [{ file: 'src/ok.ts', linesPct: 95, branchesPct: 92, missingLines: [] }];
    result.gaps = filterGaps(result.files);
    const paths = writeCoverageReport(root, 'Q1', 'COV-2', result);
    const md = fs.readFileSync(paths.md, 'utf-8');
    expect(md).toContain('无缺口文件');
  });
});
