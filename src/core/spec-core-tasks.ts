import path from 'path';
import fs from 'fs-extra';
import { findIterationDir } from './spec-reader.js';

/**
 * spec-core-tasks —— SpecCore 030-tasks 完成状态读取层
 *
 * 单一事实源：SpecCore 迭代目录 Iteration-NNN/030-tasks/ 下
 *   Task 组 .meta/feature（功能单元名，与 020-specs 目录名对齐）
 *   + .meta/status（todo/doing/done；组级与 {端}/{子任务}/ 子级并存）
 *
 * 完成判定（严格）：feature 名下所有 status 标记非空且全部为 done 才算完成。
 * 报缺不脑补：无 030-tasks / 无 feature / 无 status 一律如实返回，不猜。
 */

/** 单个功能单元的完成状态事实 */
export interface TaskUnitStatus {
  /** 功能单元名（.meta/feature，与 020-specs 目录名对齐） */
  feature: string;
  /** 严格完成：所有 status 标记非空且全部 done */
  done: boolean;
  /** 收集到的全部状态标记（组级 + 子任务级，调试/报告用） */
  statuses: string[];
}

/** 非任务目录（.meta 元信息 / _shared 契约 / 00-specs 规格） */
const SKIP_TASK_DIRS = new Set(['.meta', '_shared', '00-specs']);

/**
 * 收集迭代下全部功能单元的任务完成状态（不做 done 过滤，全量事实）
 * 期次不存在 → 抛错（与 scanSpecIndex 同风格）
 */
export function collectTaskUnits(projectRoot: string, iteration: string): TaskUnitStatus[] {
  const iterationDir = findIterationDir(projectRoot, iteration);
  if (!iterationDir) {
    throw new Error(`期次 ${iteration} 不存在。请先在 SpecCore 确认迭代目录（Iteration-NNN-xxx/），或用 --spec-dir 指定自备规格目录。`);
  }

  const tasksDir = path.join(iterationDir, '030-tasks');
  if (!fs.existsSync(tasksDir)) return [];

  const units: TaskUnitStatus[] = [];
  for (const td of fs.readdirSync(tasksDir, { withFileTypes: true })) {
    if (!td.isDirectory()) continue;
    const groupDir = path.join(tasksDir, td.name);

    const featureFile = path.join(groupDir, '.meta', 'feature');
    if (!fs.existsSync(featureFile)) continue;
    const feature = fs.readFileSync(featureFile, 'utf-8').trim();
    if (!feature) continue;

    const statuses: string[] = [];

    // 组级 status（research 类型任务只有组级）
    const groupStatus = path.join(groupDir, '.meta', 'status');
    if (fs.existsSync(groupStatus)) {
      const s = fs.readFileSync(groupStatus, 'utf-8').trim();
      if (s) statuses.push(s);
    }

    // 子任务级 status（{端}/{子任务}/.meta/status）
    for (const sd of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!sd.isDirectory() || SKIP_TASK_DIRS.has(sd.name)) continue;
      const subStatus = path.join(groupDir, sd.name, '.meta', 'status');
      if (!fs.existsSync(subStatus)) continue;
      const s = fs.readFileSync(subStatus, 'utf-8').trim();
      if (s) statuses.push(s);
    }

    units.push({
      feature,
      done: statuses.length > 0 && statuses.every((s) => s === 'done'),
      statuses,
    });
  }
  return units;
}

/**
 * 已开发完成的功能单元名列表（严格完成判定）
 * 无完成单元 → 空数组（调用方如实报缺）
 */
export function collectDoneUnits(projectRoot: string, iteration: string): string[] {
  return collectTaskUnits(projectRoot, iteration)
    .filter((u) => u.done)
    .map((u) => u.feature);
}
