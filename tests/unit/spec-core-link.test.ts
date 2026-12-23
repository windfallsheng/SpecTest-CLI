import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import {
  isSpecCoreProject,
  findSpecCoreNearby,
  resolveSpecCoreDir,
  linkSpecCoreDir,
} from '../../src/core/spec-core-link.js';

/**
 * v0.9.2+ SpecCore 项目定位统一解析链：
 * config.yaml project.specCoreDir（项目级关联注册表）→ 就近探测（混放零配置）→ null（报缺）
 */

function makeSpecCoreProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'speccore-proj-'));
  fs.ensureDirSync(path.join(root, '.speccore'));
  fs.writeFileSync(path.join(root, '.speccore', 'PROJECT.yaml'), 'platforms: []\n', 'utf-8');
  return root;
}

function makeWorkspace(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-ws-'));
  fs.ensureDirSync(path.join(root, '.spectest'));
  return root;
}

describe('spec-core-link：SpecCore 项目定位统一解析链（v0.9.2+）', () => {
  it('isSpecCoreProject：.speccore/PROJECT.yaml 存在才认定', () => {
    const proj = makeSpecCoreProject();
    expect(isSpecCoreProject(proj)).toBe(true);
    expect(isSpecCoreProject(makeWorkspace())).toBe(false);
    expect(isSpecCoreProject(path.join(os.tmpdir(), 'not-exist-xyz'))).toBe(false);
    expect(isSpecCoreProject('')).toBe(false);
  });

  it('findSpecCoreNearby：混放场景向上 3 层内命中，超出为 null', () => {
    const proj = makeSpecCoreProject();
    const deep = path.join(proj, 'a', 'b'); // 2 层深
    fs.ensureDirSync(deep);
    expect(findSpecCoreNearby(deep)).toBe(proj);
    const tooDeep = path.join(proj, 'a', 'b', 'c', 'd', 'e'); // 5 层
    fs.ensureDirSync(tooDeep);
    expect(findSpecCoreNearby(tooDeep)).toBeNull();
  });

  it('resolveSpecCoreDir：config 项目级关联优先（工作区独立放置零猜测）', () => {
    const proj = makeSpecCoreProject();
    const ws = makeWorkspace(); // 独立放置，不在 proj 近旁
    fs.writeFileSync(
      path.join(ws, '.spectest', 'config.yaml'),
      yaml.dump({ project: { specCoreDir: proj } }),
      'utf-8'
    );
    expect(resolveSpecCoreDir(ws)).toBe(proj);
  });

  it('resolveSpecCoreDir：config 未配时就近探测兜底（混放零配置）', () => {
    const proj = makeSpecCoreProject();
    const ws = path.join(proj, '.spectest-ws'); // 建在 SpecCore 项目内
    fs.ensureDirSync(ws);
    expect(resolveSpecCoreDir(ws)).toBe(proj);
  });

  it('resolveSpecCoreDir：config 关联路径失效回落就近探测，全无返回 null', () => {
    // 关联失效 + 无就近 → null
    const ws = makeWorkspace();
    fs.writeFileSync(
      path.join(ws, '.spectest', 'config.yaml'),
      yaml.dump({ project: { specCoreDir: '/not-exist/speccore-proj' } }),
      'utf-8'
    );
    expect(resolveSpecCoreDir(ws)).toBeNull();
    // 无 config + 无就近 → null
    expect(resolveSpecCoreDir(makeWorkspace())).toBeNull();
  });

  it('resolveSpecCoreDir：config 关联支持相对路径（相对工作区解析）', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-link-'));
    const proj = path.join(base, 'speccore-proj');
    fs.ensureDirSync(path.join(proj, '.speccore'));
    fs.writeFileSync(path.join(proj, '.speccore', 'PROJECT.yaml'), 'platforms: []\n', 'utf-8');
    const ws = path.join(base, 'test-ws');
    fs.ensureDirSync(path.join(ws, '.spectest'));
    fs.writeFileSync(
      path.join(ws, '.spectest', 'config.yaml'),
      yaml.dump({ project: { specCoreDir: '../speccore-proj' } }),
      'utf-8'
    );
    expect(resolveSpecCoreDir(ws)).toBe(proj);
  });

  it('linkSpecCoreDir：写 project.specCoreDir 且保留其他配置', () => {
    const proj = makeSpecCoreProject();
    const ws = makeWorkspace();
    const cfgPath = path.join(ws, '.spectest', 'config.yaml');
    fs.writeFileSync(cfgPath, yaml.dump({ gate: { coverageThreshold: 85, passRateThreshold: 95 } }), 'utf-8');

    expect(linkSpecCoreDir(ws, proj)).toBe(proj);
    const cfg = yaml.load(fs.readFileSync(cfgPath, 'utf-8')) as Record<string, any>;
    expect(cfg.project.specCoreDir).toBe(proj);
    expect(cfg.gate.coverageThreshold).toBe(85); // 原有配置保留
  });

  it('linkSpecCoreDir：非 SpecCore 项目（缺 .speccore/PROJECT.yaml）如实报错', () => {
    const ws = makeWorkspace();
    const notProj = fs.mkdtempSync(path.join(os.tmpdir(), 'not-spec-proj-'));
    expect(() => linkSpecCoreDir(ws, notProj)).toThrow(/不是 SpecCore 项目/);
  });
});
