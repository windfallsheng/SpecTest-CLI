import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { syncSpecSnapshot } from '../../src/core/spec-snapshot.js';
import { findIterationDir } from '../../src/core/spec-reader.js';
import { getSpecSnapshotRoot } from '../../src/core/trace-matrix.js';

const ITERATION = 'Iteration-011-snap';

/** mock SpecTest 工作区 + 同根混放 speccore 迭代（010-requirements + 020-specs 含澄清） */
function setup(iterName = ITERATION): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-snap-'));
  fs.ensureDirSync(path.join(dir, '.spectest', 'iterations'));
  const iterDir = path.join(dir, iterName);
  fs.outputFileSync(path.join(iterDir, '010-requirements', 'features', 'booking', 'SOURCE.md'), '# 预订管理需求');
  fs.outputFileSync(path.join(iterDir, '010-requirements', 'features', 'booking', '_matrix.md'), 'platforms: [h5-mobile]');
  fs.outputFileSync(path.join(iterDir, '020-specs', 'booking', 'h5-mobile', 'TEST.md'), '# 测试规格\n- [ ] AC-1: 创建预订');
  fs.outputFileSync(path.join(iterDir, '020-specs', 'requirements', 'GOLDEN-REQ-001.md'), '# 澄清黄金需求');
  return dir;
}

describe('需求源快照（spec-snapshot，v0.9.6+ 拷贝为准）', () => {
  it('同步拷贝：010-requirements + 020-specs（含澄清）镜像落迭代层，meta 记录源', () => {
    const dir = setup();
    const r = syncSpecSnapshot(dir, ITERATION);
    expect(r.source).toContain(ITERATION);
    expect(r.copied).toBe(4);
    expect(r.first).toBe(true);

    const snap = getSpecSnapshotRoot(dir, ITERATION);
    expect(fs.existsSync(path.join(snap, '010-requirements', 'features', 'booking', 'SOURCE.md'))).toBe(true);
    expect(fs.existsSync(path.join(snap, '020-specs', 'booking', 'h5-mobile', 'TEST.md'))).toBe(true);
    expect(fs.existsSync(path.join(snap, '020-specs', 'requirements', 'GOLDEN-REQ-001.md'))).toBe(true);
    const meta = fs.readJsonSync(path.join(snap, '.snapshot-meta.json'));
    expect(meta.sourceIterDir).toContain(ITERATION);
    expect(Object.keys(meta.files)).toHaveLength(4);
  });

  it('覆盖刷新：源变更/新增/删除 → 重跑覆盖，changed 精确计数', () => {
    const dir = setup();
    syncSpecSnapshot(dir, ITERATION);

    // 源侧变更：改 TEST.md、新增 UI_SPEC.md、删除 _matrix.md
    fs.outputFileSync(path.join(dir, ITERATION, '020-specs', 'booking', 'h5-mobile', 'TEST.md'), '# 测试规格 v2');
    fs.outputFileSync(path.join(dir, ITERATION, '020-specs', 'booking', 'h5-mobile', 'UI_SPEC.md'), '# UI');
    fs.removeSync(path.join(dir, ITERATION, '010-requirements', 'features', 'booking', '_matrix.md'));

    const r = syncSpecSnapshot(dir, ITERATION);
    expect(r.first).toBe(false);
    expect(r.changed).toBe(3); // 1 改 + 1 增 + 1 删

    const snap = getSpecSnapshotRoot(dir, ITERATION);
    expect(fs.readFileSync(path.join(snap, '020-specs', 'booking', 'h5-mobile', 'TEST.md'), 'utf-8')).toContain('v2');
    expect(fs.existsSync(path.join(snap, '020-specs', 'booking', 'h5-mobile', 'UI_SPEC.md'))).toBe(true);
    expect(fs.existsSync(path.join(snap, '010-requirements', 'features', 'booking', '_matrix.md'))).toBe(false);

    // 无变化重跑：changed 0
    const r2 = syncSpecSnapshot(dir, ITERATION);
    expect(r2.changed).toBe(0);
  });

  it('读取链：快照优先（拷贝为准），实时源在场也读快照', () => {
    const dir = setup();
    syncSpecSnapshot(dir, ITERATION);
    const found = findIterationDir(dir, ITERATION);
    expect(found).toBe(getSpecSnapshotRoot(dir, ITERATION));
  });

  it('读取链：快照缺失回退 speccore 实时源（兼容旧工作区）', () => {
    const dir = setup();
    const found = findIterationDir(dir, ITERATION);
    expect(found).toBe(path.join(dir, ITERATION));
  });

  it('无实时源：sync 不销毁已有快照，独立跑继续可用', () => {
    const dir = setup();
    syncSpecSnapshot(dir, ITERATION);
    fs.removeSync(path.join(dir, ITERATION)); // speccore 项目整体消失

    const r = syncSpecSnapshot(dir, ITERATION);
    expect(r.first).toBe(false);
    expect(r.source).toBeNull();
    expect(r.copied).toBe(0);
    // 快照仍在，读取链独立跑
    expect(findIterationDir(dir, ITERATION)).toBe(getSpecSnapshotRoot(dir, ITERATION));
    expect(fs.existsSync(path.join(getSpecSnapshotRoot(dir, ITERATION), '020-specs', 'booking', 'h5-mobile', 'TEST.md'))).toBe(true);
  });
});
