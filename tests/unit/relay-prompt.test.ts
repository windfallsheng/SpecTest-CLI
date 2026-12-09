import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { buildGenRelayPrompt } from '../../src/core/relay-prompt.js';
import type { PreparedSuite, SkeletonResult } from '../../src/core/suite-skeleton.js';

let root: string;

function buildSuite(over: Partial<PreparedSuite> = {}): PreparedSuite {
  return {
    suiteId: 'TS-h5-mobile-booking-unit',
    platform: 'h5-mobile',
    unit: 'booking',
    unitSlug: 'booking',
    testType: 'unit',
    acs: [{ id: 'AC-001', description: '用户可以创建预订', scenario: 'happy', priority: 'high' }],
    acCount: 1,
    specPath: path.join(root, 'TEST.md'),
    specHash: 'sha256:x',
    techMdPath: null,
    suiteDir: path.join(root, 'suites'),
    acChanged: false,
    existingCaseCount: 0,
    reused: false,
    ...over,
  };
}

function buildResult(over: Partial<SkeletonResult> = {}): SkeletonResult {
  return { prepared: [], specGaps: [], specCoreRoot: null, ...over };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-relay-'));
});

afterEach(() => {
  fs.removeSync(root);
});

describe('buildGenRelayPrompt 源码结合（v0.7.0+ L1）', () => {
  it('TECH.md 存在：全文进接力 prompt（技术规格节）', () => {
    const techPath = path.join(root, 'TECH.md');
    fs.writeFileSync(techPath, '# 技术规格\n\n接口契约断言：状态码 200/400/422 枚举逐项校验。', 'utf-8');

    const result = buildResult({ prepared: [buildSuite({ techMdPath: techPath })] });
    const prompt = buildGenRelayPrompt(root, 'Q1', result);

    expect(prompt).toContain('### 技术规格（TECH.md）');
    expect(prompt).toContain('接口契约断言');
    expect(prompt).toContain('状态码 200/400/422');
  });

  it('TECH.md 缺失：无技术规格节，接力不中断', () => {
    const result = buildResult({ prepared: [buildSuite({ techMdPath: null })] });
    const prompt = buildGenRelayPrompt(root, 'Q1', result);
    expect(prompt).not.toContain('### 技术规格（TECH.md）');
    expect(prompt).toContain('AC 清单');
  });

  it('PROJECT.yaml 有 code_path：输出源码结合节（白盒补充）', () => {
    const codeDir = path.join(root, 'web', 'src');
    fs.ensureDirSync(codeDir);
    fs.ensureDirSync(path.join(root, '.speccore'));
    fs.writeFileSync(
      path.join(root, '.speccore', 'PROJECT.yaml'),
      'platforms:\n  - name: h5-mobile\n    type: frontend\n    code_path: web/src\n',
      'utf-8'
    );

    const result = buildResult({ prepared: [buildSuite({})], specCoreRoot: root });
    const prompt = buildGenRelayPrompt(root, 'Q1', result);

    expect(prompt).toContain('### 源码结合（白盒补充）');
    expect(prompt).toContain(codeDir);
    expect(prompt).toContain('whitebox');
  });

  it('PROJECT.yaml 缺当前端 code_path：不输出源码节', () => {
    fs.ensureDirSync(path.join(root, '.speccore'));
    fs.writeFileSync(
      path.join(root, '.speccore', 'PROJECT.yaml'),
      'platforms:\n  - name: other-service\n    code_path: other\n',
      'utf-8'
    );

    const result = buildResult({ prepared: [buildSuite({})], specCoreRoot: root });
    const prompt = buildGenRelayPrompt(root, 'Q1', result);
    expect(prompt).not.toContain('### 源码结合');
  });

  it('specCoreRoot 为 null（外部通道）：不输出源码节', () => {
    const result = buildResult({ prepared: [buildSuite({})], specCoreRoot: null });
    const prompt = buildGenRelayPrompt(root, 'Q1', result);
    expect(prompt).not.toContain('### 源码结合');
  });
});
