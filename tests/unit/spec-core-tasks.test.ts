import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import { collectTaskUnits, collectDoneUnits } from '../../src/core/spec-core-tasks.js';

/**
 * v0.9.3+ SpecCore 030-tasks 完成状态读取层：
 * 严格完成判定（所有 status 标记全 done）+ 报缺不脑补
 * + 独立工作区经 config.yaml project.specCoreDir 关联定位
 */

function makeIteration(root: string, name = 'Iteration-Q1'): string {
  const itDir = path.join(root, name);
  fs.ensureDirSync(path.join(itDir, '020-specs'));
  return itDir;
}

/** 写一个 Task 组：字符串 = 仅组级 status；[子目录, status] = 子任务级 status */
function writeTask(itDir: string, group: string, feature: string, statuses: Array<string | [string, string]>): void {
  const groupDir = path.join(itDir, '030-tasks', group);
  fs.ensureDirSync(path.join(groupDir, '.meta'));
  fs.writeFileSync(path.join(groupDir, '.meta', 'feature'), feature, 'utf-8');
  for (const s of statuses) {
    if (typeof s === 'string') {
      fs.writeFileSync(path.join(groupDir, '.meta', 'status'), s, 'utf-8');
    } else {
      fs.ensureDirSync(path.join(groupDir, s[0], '.meta'));
      fs.writeFileSync(path.join(groupDir, s[0], '.meta', 'status'), s[1], 'utf-8');
    }
  }
}

describe('spec-core-tasks：SpecCore 030-tasks 完成状态读取（v0.9.3+）', () => {
  it('严格完成判定：全部 done 才算完成，任一非 done 都不算', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-tasks-'));
    const itDir = makeIteration(root);
    // 全 done（组 + 子任务）
    writeTask(itDir, 'Task-A', 'unit-a', ['done', ['backend', 'done'], ['web', 'done']]);
    // 组 done 但子任务 doing → 不算
    writeTask(itDir, 'Task-B', 'unit-b', ['done', ['backend', 'doing']]);
    // 全 todo → 不算
    writeTask(itDir, 'Task-C', 'unit-c', ['todo', ['backend', 'todo']]);
    // research 类型（仅组级 done）→ 算
    writeTask(itDir, 'Task-D', 'unit-d', ['done']);
    // 无 status → 不算
    writeTask(itDir, 'Task-E', 'unit-e', []);

    const units = collectTaskUnits(root, 'Q1');
    expect(units).toHaveLength(5);
    const byFeature = new Map(units.map((u) => [u.feature, u]));
    expect(byFeature.get('unit-a')?.done).toBe(true);
    expect(byFeature.get('unit-b')?.done).toBe(false);
    expect(byFeature.get('unit-c')?.done).toBe(false);
    expect(byFeature.get('unit-d')?.done).toBe(true);
    expect(byFeature.get('unit-e')?.done).toBe(false);

    expect(collectDoneUnits(root, 'Q1').sort()).toEqual(['unit-a', 'unit-d']);
  });

  it('无 .meta/feature 的目录忽略（报缺不脑补）', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-tasks-'));
    const itDir = makeIteration(root);
    const orphan = path.join(itDir, '030-tasks', 'Task-X');
    fs.ensureDirSync(path.join(orphan, '.meta'));
    fs.writeFileSync(path.join(orphan, '.meta', 'status'), 'done', 'utf-8'); // 无 feature
    expect(collectTaskUnits(root, 'Q1')).toEqual([]);
  });

  it('030-tasks 不存在 → 空数组（报缺不脑补）', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-tasks-'));
    makeIteration(root);
    expect(collectDoneUnits(root, 'Q1')).toEqual([]);
  });

  it('期次不存在 → 抛错', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-tasks-'));
    makeIteration(root);
    expect(() => collectDoneUnits(root, 'Q2')).toThrow(/不存在/);
  });

  it('独立工作区经 config.yaml 项目级关联定位 SpecCore 的 030-tasks（零猜测）', () => {
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-tasks-proj-'));
    fs.ensureDirSync(path.join(proj, '.speccore'));
    fs.writeFileSync(path.join(proj, '.speccore', 'PROJECT.yaml'), 'platforms: []\n', 'utf-8');
    const itDir = makeIteration(proj);
    writeTask(itDir, 'Task-A', 'unit-a', ['done', ['backend', 'done']]);
    writeTask(itDir, 'Task-B', 'unit-b', ['doing']);

    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-tasks-ws-'));
    fs.ensureDirSync(path.join(ws, '.spectest'));
    fs.writeFileSync(
      path.join(ws, '.spectest', 'config.yaml'),
      yaml.dump({ project: { specCoreDir: proj } }),
      'utf-8'
    );

    expect(collectDoneUnits(ws, 'Q1')).toEqual(['unit-a']);
    expect(collectTaskUnits(ws, 'Q1').map((u) => u.feature).sort()).toEqual(['unit-a', 'unit-b']);
  });
});
