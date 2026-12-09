import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { createIterationAnchor, iterationCreateCommand } from '../../src/commands/iteration.js';
import { loadContext } from '../../src/core/context.js';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-iter-'));
});

afterEach(() => {
  fs.removeSync(root);
});

function initWorkspace(): void {
  fs.ensureDirSync(path.join(root, '.spectest', 'local'));
  fs.writeFileSync(path.join(root, '.spectest', 'config.yaml'), 'gate:\n  coverageThreshold: 80\n', 'utf-8');
}

describe('spectest iteration create（v0.7.1+，对齐 speccore）', () => {
  it('创建期次锚点 + 绑定 currentIteration', () => {
    initWorkspace();
    const anchor = createIterationAnchor(root, 'Q1');

    expect(fs.existsSync(path.join(root, '.spectest', 'iterations', 'Q1'))).toBe(true);
    expect(loadContext(root).currentIteration).toBe('Q1');
    expect(anchor.specCoreIterationDir).toBeNull(); // SpecCore 迭代不存在 → 如实报缺
  });

  it('SpecCore 迭代已就位：specCoreIterationDir 非空', () => {
    initWorkspace();
    fs.ensureDirSync(path.join(root, 'Iteration-001-Q1', '020-specs'));
    const anchor = createIterationAnchor(root, 'Q1');
    expect(anchor.specCoreIterationDir).toContain('Iteration-001-Q1');
  });

  it('工作区未初始化：拒绝并提示先 init', () => {
    expect(() => createIterationAnchor(root, 'Q1')).toThrow(/尚未初始化/);
  });

  it('同名期次幂等：重复绑定不报错', () => {
    initWorkspace();
    createIterationAnchor(root, 'Q1');
    const again = createIterationAnchor(root, 'Q1');
    expect(loadContext(root).currentIteration).toBe('Q1');
    expect(fs.existsSync(again.iterationDir)).toBe(true);
  });

  it('期次名为空：命令层拒绝', async () => {
    initWorkspace();
    await expect(iterationCreateCommand({ name: '  ' })).rejects.toThrow(/期次名称不能为空/);
  });
});
