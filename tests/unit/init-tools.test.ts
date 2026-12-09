/**
 * init-tools.test.ts —— Skill/命令文件部署测试（对齐 SpecCore createToolIntegrations）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { createToolIntegrations, writeRegistryEntry } from '../../src/commands/init.js';

/** 6 个生成 commands/ 的工具目录（qoder 走 .agents/skills 通用目录 + .qoder/rules） */
const TOOL_DIRS = ['.claude', '.codebuddy', '.cursor', '.trae', '.trae-cn', '.windsurf'];
/** 5 个 slash 命令文件（templates/slash-commands/） */
const CMD_FILES = ['test-init.md', 'test-gen.md', 'test-gap.md', 'test-report.md', 'test-status.md'];

describe('createToolIntegrations（Skill/命令文件部署）', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-tools-'));
  });

  afterEach(() => {
    fs.removeSync(tmpDir);
  });

  it('默认（无 --tools）：7 个工具全部部署 + skills + qoder rules', () => {
    const result = createToolIntegrations(tmpDir);
    expect(result.skills).toBeGreaterThanOrEqual(17);
    expect(result.tools).toEqual(['claude', 'codebuddy', 'cursor', 'trae', 'trae-cn', 'windsurf', 'qoder']);

    for (const dir of TOOL_DIRS) {
      const cmdDir = path.join(tmpDir, dir, 'commands');
      expect(fs.existsSync(cmdDir)).toBe(true);
      for (const f of CMD_FILES) {
        expect(fs.existsSync(path.join(cmdDir, f))).toBe(true);
      }
    }
    // qoder 特例：不写 .qoder/commands，写 .qoder/rules/spectest.md
    expect(fs.existsSync(path.join(tmpDir, '.qoder', 'commands'))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, '.qoder', 'rules', 'spectest.md'))).toBe(true);
    // skills 通用目录无条件部署
    expect(fs.existsSync(path.join(tmpDir, '.agents', 'skills', 'test-ask', 'SKILL.md'))).toBe(true);
  });

  it('--tools cursor,trae：只部署指定工具（trae 同时匹配 trae-cn），skills 始终部署', () => {
    const result = createToolIntegrations(tmpDir, 'cursor,trae');
    expect(result.tools).toEqual(['cursor', 'trae', 'trae-cn']);

    for (const dir of ['.cursor', '.trae', '.trae-cn']) {
      expect(fs.existsSync(path.join(tmpDir, dir, 'commands', 'test-gen.md'))).toBe(true);
    }
    for (const dir of ['.claude', '.codebuddy', '.windsurf']) {
      expect(fs.existsSync(path.join(tmpDir, dir, 'commands'))).toBe(false);
    }
    // qoder 未指定 → 无 rules
    expect(fs.existsSync(path.join(tmpDir, '.qoder', 'rules', 'spectest.md'))).toBe(false);
    // skills 通用目录仍全量部署
    expect(result.skills).toBeGreaterThanOrEqual(17);
    expect(fs.existsSync(path.join(tmpDir, '.agents', 'skills', 'test-ask', 'SKILL.md'))).toBe(true);
  });

  it('--tools qoder：只部署 qoder rules + skills，不写任何工具 commands', () => {
    const result = createToolIntegrations(tmpDir, 'qoder');
    expect(result.tools).toEqual(['qoder']);
    expect(fs.existsSync(path.join(tmpDir, '.qoder', 'rules', 'spectest.md'))).toBe(true);
    for (const dir of TOOL_DIRS) {
      expect(fs.existsSync(path.join(tmpDir, dir, 'commands'))).toBe(false);
    }
    expect(result.skills).toBeGreaterThanOrEqual(17);
  });

  it('幂等：重跑覆盖不报错、结果一致', () => {
    const first = createToolIntegrations(tmpDir, 'cursor');
    const second = createToolIntegrations(tmpDir, 'cursor');
    expect(second.skills).toBe(first.skills);
    expect(second.tools).toEqual(first.tools);
    expect(fs.existsSync(path.join(tmpDir, '.cursor', 'commands', 'test-init.md'))).toBe(true);
  });

  it('未知工具名不误伤：--tools foo 时只部署 skills，无任何工具目录', () => {
    const result = createToolIntegrations(tmpDir, 'foo');
    expect(result.tools).toEqual([]);
    for (const dir of TOOL_DIRS) {
      expect(fs.existsSync(path.join(tmpDir, dir, 'commands'))).toBe(false);
    }
    expect(fs.existsSync(path.join(tmpDir, '.qoder', 'rules', 'spectest.md'))).toBe(false);
    expect(result.skills).toBeGreaterThanOrEqual(17);
  });
});

describe('writeRegistryEntry 全局注册表（v0.5.1+）', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-registry-'));
  });

  afterEach(() => {
    fs.removeSync(tmpDir);
  });

  it('登记映射：SpecCore 项目绝对路径 → SpecTest 工作区（写入注册表文件）', () => {
    const regPath = path.join(tmpDir, 'projects.json');
    const entry = writeRegistryEntry('/workspace/order-system', '/workspace/order-system-test', regPath);
    expect(entry.specCoreDir).toBe('/workspace/order-system');
    expect(entry.spectestDir).toBe('/workspace/order-system-test');
    const registry = fs.readJsonSync(regPath) as Record<string, string>;
    expect(registry['/workspace/order-system']).toBe('/workspace/order-system-test');
  });

  it('幂等覆盖：同 key 更新，其他项目条目保留', () => {
    const regPath = path.join(tmpDir, 'projects.json');
    writeRegistryEntry('/ws/a', '/ws/a-test', regPath);
    writeRegistryEntry('/ws/b', '/ws/b-test', regPath);
    // 覆盖 a 的映射，b 保留
    writeRegistryEntry('/ws/a', '/ws/a-test-v2', regPath);
    const registry = fs.readJsonSync(regPath) as Record<string, string>;
    expect(registry['/ws/a']).toBe('/ws/a-test-v2');
    expect(registry['/ws/b']).toBe('/ws/b-test');
  });
});
