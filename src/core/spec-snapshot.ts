import path from 'path';
import fs from 'fs-extra';
import crypto from 'crypto';
import { getSpecSnapshotRoot } from './trace-matrix.js';
import { findLiveIterationDir } from './spec-reader.js';

/**
 * v0.9.6+: 需求源快照同步——speccore 需求资产拷贝到 SpecTest 迭代层，
 * SpecTest 可脱离 speccore 独立跑自己的流水线（读取链快照优先）。
 *
 * 语义（用户确认）：直接拷贝 + 每次流程重跑整目录覆盖（同文件覆盖）
 * + 源与快照不一致时覆盖即同步（输出差异计数）。
 *
 * 拷贝范围：010-requirements/（切分功能单元）+ 020-specs/（分析产物 +
 * requirements/ 澄清黄金需求）。落点：.spectest/iterations/{期次}/spec-snapshot/。
 * 刻意不含快照回退——findLiveIterationDir 只找实时源，避免自我拷贝死循环。
 */

const SNAPSHOT_DIRS = ['010-requirements', '020-specs'];
const META_FILE = '.snapshot-meta.json';

interface SnapshotMeta {
  sourceIterDir: string | null;
  syncedAt: string;
  files: Record<string, string>;
}

/**
 * 同步需求源快照（覆盖语义，幂等可重跑）。
 * 返回 { copied, changed, source }：
 *  - source 为 null 表示无实时源（沿用现有快照独立跑，不销毁已有拷贝）
 *  - changed = 与上次快照对比的内容差异数（含源侧删除），覆盖即同步
 */
export function syncSpecSnapshot(
  projectRoot: string, iteration: string
): { copied: number; changed: number; source: string | null; first: boolean } {
  const source = findLiveIterationDir(projectRoot, iteration);
  if (!source) {
    return { copied: 0, changed: 0, source: null, first: false };
  }
  const snapshotRoot = getSpecSnapshotRoot(projectRoot, iteration);
  // 覆盖语义：先读旧 meta 再整目录 remove 重拷（同一文件再覆盖一次）——
  // meta 必须提前取出，否则 removeSync 后 prev 恒空、差异计数永远退化为全量
  const metaPath = path.join(snapshotRoot, META_FILE);
  let prevFiles: Record<string, string> | null = null;
  try {
    prevFiles = (fs.readJsonSync(metaPath) as SnapshotMeta).files ?? null;
  } catch { /* 首次快照无 meta */ }
  const first = prevFiles === null; // 首次快照：changed 恒为全量，调用方据 first 区分显示

  fs.removeSync(snapshotRoot);
  fs.ensureDirSync(snapshotRoot);

  let copied = 0;
  const files: Record<string, string> = {};
  for (const dir of SNAPSHOT_DIRS) {
    const srcDir = path.join(source, dir);
    if (!fs.existsSync(srcDir)) continue;
    fs.copySync(srcDir, path.join(snapshotRoot, dir));
    walkFiles(path.join(snapshotRoot, dir), snapshotRoot, (rel) => {
      copied += 1;
      files[rel] = hashFile(path.join(snapshotRoot, rel));
    });
  }

  // 不一致同步计数：与上次 meta 对比（首次快照无 meta，全部算变更）
  let changed = copied;
  if (prevFiles) {
    changed = 0;
    for (const [rel, h] of Object.entries(files)) {
      if (prevFiles[rel] !== h) changed += 1;
    }
    for (const rel of Object.keys(prevFiles)) {
      if (!files[rel]) changed += 1; // 源侧删除的文件同样视为同步点
    }
  }

  const meta: SnapshotMeta = { sourceIterDir: source, syncedAt: new Date().toISOString(), files };
  fs.writeJsonSync(metaPath, meta, { spaces: 2 });
  return { copied, changed, source, first };
}

function hashFile(p: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 16);
}

/** 递归收集相对路径（仅 SNAPSHOT_DIRS 子树，不含根 meta） */
function walkFiles(dir: string, root: string, onFile: (rel: string) => void): void {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, f.name);
    if (f.isDirectory()) walkFiles(full, root, onFile);
    else onFile(path.relative(root, full));
  }
}
