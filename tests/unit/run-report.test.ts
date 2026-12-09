import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { generateRunReport, type RunReportFacts } from '../../src/core/run-report.js';

const ITERATION = 'Iteration-009';

let root: string;

/** 写矩阵（含执行事实 lastRun） */
function writeMatrix(platform: string, unitSlug: string, caseId: string, status: string): void {
  const dir = path.join(root, '.spectest', 'iterations', ITERATION, platform, unitSlug, 'matrix');
  fs.ensureDirSync(dir);
  fs.writeFileSync(path.join(dir, 'trace.yaml'), `unit: ${unitSlug}
unitSlug: ${unitSlug}
platform: ${platform}
updatedAt: 2026-01-01T00:00:00.000Z
traces:
  - acId: AC-001
    acDesc: 用户创建预订
    scenario: happy
    caseIds: [${caseId}]
cases:
  - caseId: ${caseId}
    acIds: [AC-001]
    status: ${status}
    lastRun: 2026-01-01T00:00:00.000Z
    lastResult: null
    priority: high
`, 'utf-8');
}

/** 写全量层用例文件（GLOBAL/cases/{端}/{单元}/suites/{套件}/cases/*.yaml） */
function writeCaseFile(platform: string, unitSlug: string, suiteId: string, caseId: string, relatedAC: string[]): void {
  const dir = path.join(root, '.spectest', 'GLOBAL', 'cases', platform, unitSlug, 'suites', suiteId, 'cases');
  fs.ensureDirSync(dir);
  fs.writeFileSync(path.join(dir, `${caseId}.yaml`), `id: ${caseId}
name: 用户可以创建预订
type: unit
priority: high
scenario: happy
relatedAC: [${relatedAC.join(', ')}]
`, 'utf-8');
}

function buildFacts(overrides: Partial<RunReportFacts> = {}): RunReportFacts {
  return {
    iteration: ITERATION,
    runId: 'RUN-1700000000000',
    startedAt: '2026-01-01 00:00:00',
    envs: ['sit'],
    staticVerify: { passed: true, errorCount: 0, warningCount: 0 },
    contractResults: [{ env: 'sit', total: 1, passed: 1, failed: 0, skippedReasons: [], blocked: 0, blockedReasons: [], dbChecks: [] }],
    framework: { framework: 'vitest', total: 1, passed: 1, failed: 0, skipped: 0 },
    pipelineStatus: 'done',
    ...overrides,
  };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-report-'));
});

afterEach(() => {
  fs.removeSync(root);
});

describe('generateRunReport 三级报告（每轮必有报告）', () => {
  it('落盘三级文件：SUMMARY + 模块级 + CASES', () => {
    writeMatrix('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit-AC-001', 'passed');
    writeCaseFile('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit', 'TS-h5-mobile-booking-unit-AC-001', ['AC-001']);

    const out = generateRunReport(root, buildFacts());

    expect(out.moduleCount).toBe(1);
    expect(fs.existsSync(out.summaryPath)).toBe(true);
    expect(out.modulePaths).toHaveLength(1);
    expect(fs.existsSync(path.join(out.dir, 'modules', 'h5-mobile-booking.md'))).toBe(true);
    expect(fs.existsSync(out.casesPath)).toBe(true);
  });

  it('SUMMARY 总体报告：三层链结论 + 总体统计 + 模块汇总表', () => {
    writeMatrix('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit-AC-001', 'passed');
    writeCaseFile('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit', 'TS-h5-mobile-booking-unit-AC-001', ['AC-001']);

    const out = generateRunReport(root, buildFacts());
    const text = fs.readFileSync(out.summaryPath, 'utf-8');

    expect(text).toContain('# 测试总体报告');
    expect(text).toContain('流水线三层链结论');
    expect(text).toContain('层 1 静态验证');
    expect(text).toContain('层 2 契约执行（sit）');
    expect(text).toContain('层 3 宿主框架（vitest）');
    expect(text).toContain('总体统计');
    expect(text).toContain('模块汇总');
    expect(text).toContain('h5-mobile/booking');
    expect(text).toContain('modules/h5-mobile-booking.md');
  });

  it('模块级报告：上部统计卡 + 下部用例明细', () => {
    writeMatrix('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit-AC-001', 'passed');
    writeCaseFile('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit', 'TS-h5-mobile-booking-unit-AC-001', ['AC-001']);

    const out = generateRunReport(root, buildFacts());
    const text = fs.readFileSync(out.modulePaths[0], 'utf-8');

    const statIdx = text.indexOf('## 模块统计');
    const detailIdx = text.indexOf('## 用例明细');
    expect(statIdx).toBeGreaterThanOrEqual(0);
    expect(detailIdx).toBeGreaterThan(statIdx); // 统计卡在上、明细在下
    expect(text).toContain('| 用例总数 | 1 |');
    expect(text).toContain('| 通过率 | 100.0% |');
    expect(text).toContain('TS-h5-mobile-booking-unit-AC-001');
  });

  it('CASES.md 一一对应：每条用例一行（跨模块全量）', () => {
    writeMatrix('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit-AC-001', 'passed');
    writeCaseFile('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit', 'TS-h5-mobile-booking-unit-AC-001', ['AC-001']);
    writeMatrix('admin-web', 'booking', 'TS-admin-web-booking-unit-AC-001', 'failed');
    writeCaseFile('admin-web', 'booking', 'TS-admin-web-booking-unit', 'TS-admin-web-booking-unit-AC-001', ['AC-001']);

    const out = generateRunReport(root, buildFacts());
    const text = fs.readFileSync(out.casesPath, 'utf-8');

    expect(out.moduleCount).toBe(2);
    expect(text).toContain('共 2 条用例');
    expect(text).toContain('TS-h5-mobile-booking-unit-AC-001');
    expect(text).toContain('TS-admin-web-booking-unit-AC-001');
    expect(text).toContain('h5-mobile/booking');
    expect(text).toContain('admin-web/booking');
    expect(text).toContain('| 通过 |');
    expect(text).toContain('| 失败 |');
  });

  it('流水线失败也落报告（每轮必有）', () => {
    writeMatrix('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit-AC-001', 'passed');
    writeCaseFile('h5-mobile', 'booking', 'TS-h5-mobile-booking-unit', 'TS-h5-mobile-booking-unit-AC-001', ['AC-001']);

    const out = generateRunReport(root, buildFacts({ pipelineStatus: 'failed', framework: null }));
    const text = fs.readFileSync(out.summaryPath, 'utf-8');
    expect(text).toContain('流水线终止');
    expect(text).toContain('| 层 3 宿主框架 | 未执行 |');
  });
});

describe('generateRunReport 外部案例直跑节（v0.6.0+ --case-file）', () => {
  it('SUMMARY 含外部案例节 + 落盘 modules/{端}-external.md/html', () => {
    const facts = buildFacts({
      externalCases: {
        platform: 'h5-mobile',
        unit: 'booking',
        caseIds: ['TS-h5-mobile-booking-unit-AC-900', 'TS-h5-mobile-booking-unit-AC-901'],
        failures: [{ caseId: 'TS-h5-mobile-booking-unit-AC-901', reason: '状态码 500 ≠ 200' }],
        blocked: [],
      },
    });
    const out = generateRunReport(root, facts);

    expect(out.moduleCount).toBe(1);
    const summary = fs.readFileSync(out.summaryPath, 'utf-8');
    expect(summary).toContain('## 外部案例直跑（--case-file）');
    expect(summary).toContain('TS-h5-mobile-booking-unit-AC-900');
    expect(summary).toContain('❌ 失败');

    const extMd = path.join(out.dir, 'modules', 'h5-mobile-external.md');
    expect(fs.existsSync(extMd)).toBe(true);
    const content = fs.readFileSync(extMd, 'utf-8');
    expect(content).toContain('## 模块统计');
    expect(content).toContain('## 用例明细');
    expect(content).toContain('状态码 500');

    const extHtml = path.join(out.dir, 'modules', 'h5-mobile-external.html');
    expect(fs.existsSync(extHtml)).toBe(true);
    expect(fs.readFileSync(extHtml, 'utf-8')).toContain('外部案例直跑');
  });

  it('CASES.md 并入外部用例行（一一对应）', () => {
    const facts = buildFacts({
      externalCases: {
        platform: 'h5-mobile',
        unit: 'booking',
        caseIds: ['TS-h5-mobile-booking-unit-AC-900'],
        failures: [],
        blocked: [],
      },
    });
    const out = generateRunReport(root, facts);
    const cases = fs.readFileSync(out.casesPath, 'utf-8');
    expect(cases).toContain('TS-h5-mobile-booking-unit-AC-900');
    expect(cases).toContain('外部直跑');
    expect(cases).toContain('✅ 通过');
  });
});

describe('v0.8.0 报告呈现：依赖阻塞与 DB 断言', () => {
  it('SUMMARY 层 2 行并排呈现阻塞数与 DB 断言', () => {
    const facts = buildFacts({
      contractResults: [{
        env: 'sit', total: 3, passed: 2, failed: 0, skippedReasons: [],
        blocked: 1, blockedReasons: ['TS-x: 前置用例 TS-y failed \u2192 \u7ea7\u8054\u963b\u585e'],
        dbChecks: [{ caseId: 'TS-x', passed: true }],
      }],
    });
    const out = generateRunReport(root, facts);
    const text = fs.readFileSync(out.summaryPath, 'utf-8');
    expect(text).toContain('1 \u963b\u585e');
    expect(text).toContain('DB \u65ad\u8a00 1/1 \u8fc7');
  });

  it('外部案例直跑：blocked 用例呈现为阻塞（不误判通过）', () => {
    const facts = buildFacts({
      externalCases: {
        platform: 'h5-mobile',
        unit: 'booking',
        caseIds: ['TS-h5-mobile-booking-unit-AC-900', 'TS-h5-mobile-booking-unit-AC-901'],
        failures: [],
        blocked: [{ caseId: 'TS-h5-mobile-booking-unit-AC-901', reason: '前置用例失败 → 级联阻塞' }],
      },
    });
    const out = generateRunReport(root, facts);
    const summary = fs.readFileSync(out.summaryPath, 'utf-8');
    expect(summary).toContain('⛔ 阻塞');
    expect(summary).toContain('阻塞 1');
    const extMd = path.join(out.dir, 'modules', 'h5-mobile-external.md');
    expect(fs.readFileSync(extMd, 'utf-8')).toContain('阻塞 1');
    const cases = fs.readFileSync(out.casesPath, 'utf-8');
    expect(cases).toContain('⛔ 阻塞');
  });
});
