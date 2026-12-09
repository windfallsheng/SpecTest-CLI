import fs from 'fs-extra';
import path from 'path';

/**
 * v0.7.0+（L2）：源码白盒扫描 —— 提取需求视角之外的非常规路径线索
 *
 * 启发式行级扫描（不依赖 AST，跨语言通用）：
 *   分支 / 异常 / 边界常量 / 遗留标记 / 兼容层 / 特性开关 / 重试 / 并发锁
 * 扫描结果结构化喂给 gen 接力 prompt，AI 据此设计针对性用例（tags 加 whitebox）。
 */

export type WhiteboxCategory =
  | 'branch' | 'exception' | 'boundary' | 'todo' | 'compat' | 'flag' | 'retry' | 'lock';

export interface WhiteboxFinding {
  /** 相对源码目录的路径 */
  file: string;
  line: number;
  category: WhiteboxCategory;
  /** 该行内容（截 120 字符） */
  snippet: string;
}

export interface WhiteboxScanResult {
  dir: string;
  filesScanned: number;
  findings: WhiteboxFinding[];
}

const SOURCE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.java', '.go', '.rs', '.php', '.rb', '.cs',
]);

const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', '.git', 'coverage', 'vendor',
  '__pycache__', '.venv', 'venv', 'target',
  'test', 'tests', '__tests__', 'spec', 'specs',
]);

const MAX_FILES = 500;
const PER_CATEGORY = 15;

/** 除 todo 外的规则（todo 允许出现在注释行，单独处理） */
const RULES: { category: Exclude<WhiteboxCategory, 'todo'>; pattern: RegExp }[] = [
  { category: 'branch', pattern: /^\s*(if|else if|else|switch|case)\b|\?\s*[^\s:]+:/ },
  { category: 'exception', pattern: /\bcatch\b|^\s*throw\b|raise\s+\w+|panic\(|assert\s+/ },
  { category: 'boundary', pattern: /\bMIN_[A-Z0-9_]+\b|\bMAX_[A-Z0-9_]+\b|\b(min|max|limit)\b|[<>]=?\s*\d+/ },
  { category: 'compat', pattern: /compat|legacy|deprecated/i },
  { category: 'flag', pattern: /feature\s?flag|fflag|enabled|disabled|灰度|开关/i },
  { category: 'retry', pattern: /retry|backoff|circuit|重试/i },
  { category: 'lock', pattern: /mutex|semaphore|\block\b|@Transactional|\bBEGIN\b/i },
];

const TODO_RE = /TODO|FIXME|XXX|HACK/;

/** 扫描源码目录，返回白盒线索清单（目录不存在抛错；超限自动截断） */
export function scanCodeWhitebox(dir: string): WhiteboxScanResult {
  const abs = path.resolve(dir);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw new Error(`源码目录不存在：${dir}`);
  }

  const findings: WhiteboxFinding[] = [];
  const counters: Record<WhiteboxCategory, number> = {
    branch: 0, exception: 0, boundary: 0, todo: 0, compat: 0, flag: 0, retry: 0, lock: 0,
  };
  let filesScanned = 0;

  const walk = (d: string): void => {
    if (filesScanned >= MAX_FILES) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (filesScanned >= MAX_FILES) return;
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(full);
        continue;
      }
      if (!SOURCE_EXTS.has(path.extname(e.name))) continue;
      filesScanned++;

      let content: string;
      try {
        content = fs.readFileSync(full, 'utf-8');
      } catch {
        continue;
      }
      content.split('\n').forEach((raw, i) => {
        const line = raw.trim();
        if (!line) return;
        const rel = path.relative(abs, full);
        const push = (category: WhiteboxCategory): void => {
          counters[category]++;
          findings.push({ file: rel, line: i + 1, category, snippet: line.slice(0, 120) });
        };
        // 遗留标记允许出现在注释行
        if (counters.todo < PER_CATEGORY && TODO_RE.test(line)) {
          push('todo');
          return;
        }
        if (line.startsWith('//') || line.startsWith('#') || line.startsWith('*')) return;
        for (const r of RULES) {
          if (counters[r.category] >= PER_CATEGORY) continue;
          if (r.pattern.test(line)) {
            push(r.category);
            break;
          }
        }
      });
    }
  };

  walk(abs);
  return { dir: abs, filesScanned, findings };
}
