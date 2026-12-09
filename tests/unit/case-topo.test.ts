import { describe, it, expect } from 'vitest';
import { topoSort } from '../../src/core/case-topo.js';

const c = (id: string, deps: string[] = []) => ({ id, deps });

describe('case-topo（v0.8.0+ 依赖编排）', () => {
  it('线性链：A←B←C 拓扑序为 A、B、C', () => {
    const r = topoSort([c('C', ['B']), c('B', ['A']), c('A')]);
    expect(r.blocked).toHaveLength(0);
    expect(r.order.map((it) => it.id)).toEqual(['A', 'B', 'C']);
  });

  it('多依赖：D 依赖 B、C，位于两者之后', () => {
    const r = topoSort([c('D', ['B', 'C']), c('C', ['A']), c('B', ['A']), c('A')]);
    expect(r.blocked).toHaveLength(0);
    const idx = (id: string) => r.order.findIndex((it) => it.id === id);
    expect(idx('D')).toBeGreaterThan(idx('B'));
    expect(idx('D')).toBeGreaterThan(idx('C'));
  });

  it('依赖缺失：依赖不在执行集 → blocked', () => {
    const r = topoSort([c('B', ['MISSING'])]);
    expect(r.order).toHaveLength(0);
    expect(r.blocked).toHaveLength(1);
    expect(r.blocked[0].reason).toContain('MISSING');
  });

  it('自依赖：dependsOn 含自身 → blocked', () => {
    const r = topoSort([c('A', ['A'])]);
    expect(r.blocked).toHaveLength(1);
    expect(r.blocked[0].reason).toContain('自依赖');
  });

  it('循环依赖：A→B→A 双方 blocked', () => {
    const r = topoSort([c('A', ['B']), c('B', ['A'])]);
    expect(r.order).toHaveLength(0);
    expect(r.blocked).toHaveLength(2);
    expect(r.blocked.map((b) => b.reason)).toEqual([
      expect.stringContaining('循环依赖'),
      expect.stringContaining('循环依赖'),
    ]);
  });

  it('级联：C 依赖 B（B 缺失依赖）→ C 也 blocked', () => {
    const r = topoSort([c('A'), c('B', ['MISSING']), c('C', ['B'])]);
    expect(r.order.map((it) => it.id)).toEqual(['A']);
    expect(r.blocked.map((b) => b.item.id).sort()).toEqual(['B', 'C']);
    expect(r.blocked.find((b) => b.item.id === 'C')!.reason).toContain('前置用例 B');
  });

  it('环外依赖环内：D 依赖环中 A → D 级联 blocked', () => {
    const r = topoSort([c('A', ['B']), c('B', ['A']), c('D', ['A'])]);
    expect(r.order).toHaveLength(0);
    expect(r.blocked.map((b) => b.item.id).sort()).toEqual(['A', 'B', 'D']);
    expect(r.blocked.find((b) => b.item.id === 'D')!.reason).toContain('前置用例 A');
  });

  it('无依赖用例：顺序保留（稳定）', () => {
    const r = topoSort([c('X'), c('Y'), c('Z')]);
    expect(r.order.map((it) => it.id)).toEqual(['X', 'Y', 'Z']);
  });
});
