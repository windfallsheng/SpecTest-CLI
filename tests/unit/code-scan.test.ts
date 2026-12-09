import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { scanCodeWhitebox } from '../../src/core/code-scan.js';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-scan-'));
});

afterEach(() => {
  fs.removeSync(root);
});

function writeTree(files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(root, rel);
    fs.ensureDirSync(path.dirname(p));
    fs.writeFileSync(p, content, 'utf-8');
  }
}

const SERVICE_TS = `function process(amount: number) {
  if (amount > 100) {
    return handleLarge();
  } else {
    try {
      return save(amount);
    } catch (e) {
      throw new Error('save failed');
    }
  }
}
const MAX_LIMIT = 500;
export const ok = retry(() => save(1), 3);
`;

const LEGACY_TS = `// legacy compat layer for old clients
export function legacyHandler() {
  // TODO: remove after Q3
  return deprecated();
}
`;

describe('scanCodeWhitebox 白盒扫描（v0.7.0+ L2）', () => {
  it('分类提取：分支/异常/边界/重试/兼容/遗留标记', () => {
    writeTree({
      'src/service.ts': SERVICE_TS,
      'src/legacy.ts': LEGACY_TS,
      'node_modules/skip.js': 'if (x) { throw new Error("x"); }',
      'tests/helper.ts': 'if (y) { return; }',
    });

    const r = scanCodeWhitebox(root);

    expect(r.filesScanned).toBe(2); // tests/ 与 node_modules/ 被跳过
    const cats = new Set(r.findings.map((f) => f.category));
    expect(cats.has('branch')).toBe(true);
    expect(cats.has('exception')).toBe(true);
    expect(cats.has('boundary')).toBe(true); // MAX_LIMIT
    expect(cats.has('retry')).toBe(true);
    expect(cats.has('compat')).toBe(true); // legacyHandler / deprecated
    expect(cats.has('todo')).toBe(true); // 注释里的 TODO
  });

  it('snippet 与位置信息完整（文件:行 可定位）', () => {
    writeTree({ 'src/service.ts': SERVICE_TS });

    const r = scanCodeWhitebox(root);
    const throwF = r.findings.find((f) => f.snippet.startsWith('throw new Error'));
    expect(throwF).toBeDefined();
    expect(throwF!.file).toBe('src/service.ts');
    expect(throwF!.line).toBeGreaterThan(0);
    expect(throwF!.snippet.length).toBeLessThanOrEqual(120);
  });

  it('目录不存在：抛错不脑补', () => {
    expect(() => scanCodeWhitebox(path.join(root, 'nope'))).toThrow(/源码目录不存在/);
  });

  it('空源码目录：0 文件 0 线索', () => {
    fs.ensureDirSync(path.join(root, 'empty'));
    const r = scanCodeWhitebox(path.join(root, 'empty'));
    expect(r.filesScanned).toBe(0);
    expect(r.findings).toHaveLength(0);
  });
});
