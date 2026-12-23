import path from 'path';
import fs from 'fs-extra';
import { loadConfig, saveConfig, ProjectConfig } from './config.js';

/**
 * spec-core-link.ts —— SpecCore 项目定位统一解析链（v0.9.2+）
 *
 * 测试工作区独立放置（不在 SpecCore 项目内/兄弟目录）时零猜测定位：
 *   1. 项目级关联注册表：.spectest/config.yaml 的 project.specCoreDir
 *      （`spectest init --register <SpecCore 目录>` 双写之二）
 *   2. 就近探测：工作区向上 3 层找 .speccore/PROJECT.yaml（混放场景零配置）
 * 全部未命中返回 null——调用点如实报缺，不脑补路径。
 */

/** 校验目录是 SpecCore 项目（.speccore/PROJECT.yaml 存在才认定） */
export function isSpecCoreProject(dir: string): boolean {
  if (!dir || !fs.existsSync(dir)) return false;
  try {
    return fs.statSync(dir).isDirectory() && fs.existsSync(path.join(dir, '.speccore', 'PROJECT.yaml'));
  } catch {
    return false;
  }
}

/** 就近向上找 SpecCore 项目根（最多 3 层，混放场景零配置） */
export function findSpecCoreNearby(projectRoot: string): string | null {
  let dir = projectRoot;
  for (let i = 0; i < 3; i++) {
    if (isSpecCoreProject(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * 解析 SpecCore 项目根（统一链）：
 * config.yaml project.specCoreDir（项目级关联，绝对路径或相对工作区解析）→ 就近探测 → null
 */
export function resolveSpecCoreDir(projectRoot: string): string | null {
  // 1. 项目级关联注册表
  const linked = loadConfig(projectRoot).project?.specCoreDir;
  if (linked && linked.trim()) {
    const abs = path.isAbsolute(linked) ? linked : path.resolve(projectRoot, linked);
    if (isSpecCoreProject(abs)) return abs;
  }
  // 2. 就近探测（混放场景零配置）
  return findSpecCoreNearby(projectRoot);
}

/**
 * 写入项目级关联（init --register 双写之二）：
 * config.yaml project.specCoreDir = <SpecCore 项目绝对路径>（其余配置原样保留）
 */
export function linkSpecCoreDir(projectRoot: string, specCoreDir: string): string {
  const abs = path.isAbsolute(specCoreDir) ? specCoreDir : path.resolve(projectRoot, specCoreDir);
  if (!isSpecCoreProject(abs)) {
    throw new Error(`不是 SpecCore 项目（缺 .speccore/PROJECT.yaml）：${abs}`);
  }
  const config = loadConfig(projectRoot);
  const next: ProjectConfig = {
    ...config,
    project: { ...config.project, specCoreDir: abs },
  };
  saveConfig(projectRoot, next);
  return abs;
}
