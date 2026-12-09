/**
 * case-topo.ts —— 用例级依赖拓扑编排（v0.8.0+）
 *
 * dependsOn 声明依赖的用例 ID（同一执行集内解析），Kahn 拓扑排序：
 * - 依赖缺失（不在本次执行集）→ blocked，如实报缺不脑补
 * - 自依赖 / 循环依赖 → blocked
 * - 级联传播：依赖了 blocked 节点的用例同样 blocked（静态阶段完成）
 * - 运行时级联（前置 failed → blocked）由契约执行器消费 order 时判定
 */

export interface TopoItem {
  /** 用例 ID */
  id: string;
  /** 依赖的用例 ID（同一执行集内解析） */
  deps: string[];
}

export interface TopoResult<T extends TopoItem> {
  /** 拓扑序执行列表（无静态问题） */
  order: T[];
  /** 静态阻塞（依赖缺失/自依赖/循环依赖/级联），不进入 order */
  blocked: { item: T; reason: string }[];
}

export function topoSort<T extends TopoItem>(items: T[]): TopoResult<T> {
  const byId = new Map(items.map((it) => [it.id, it]));
  const blockedMap = new Map<string, string>(); // id → 阻塞原因

  // 1. 静态错误：自依赖 / 依赖缺失（不在本次执行集）
  for (const it of items) {
    if (it.deps.includes(it.id)) {
      blockedMap.set(it.id, '自依赖（dependsOn 含自身）');
      continue;
    }
    const missing = it.deps.filter((d) => !byId.has(d));
    if (missing.length > 0) {
      blockedMap.set(it.id, `依赖不在本次执行集：${missing.join('、')}`);
    }
  }

  // 2. 级联传播：依赖了 blocked 节点的 → 同样 blocked
  let changed = true;
  while (changed) {
    changed = false;
    for (const it of items) {
      if (blockedMap.has(it.id)) continue;
      const hit = it.deps.find((d) => blockedMap.has(d));
      if (hit) {
        blockedMap.set(it.id, `前置用例 ${hit} 未就绪（${blockedMap.get(hit)}）`);
        changed = true;
      }
    }
  }

  // 3. 存活节点 Kahn 拓扑排序（跳过 blocked）
  const alive = items.filter((it) => !blockedMap.has(it.id));
  const indegree = new Map(alive.map((it) => [
    it.id, it.deps.filter((d) => byId.has(d) && !blockedMap.has(d)).length,
  ]));
  const dependents = new Map<string, string[]>();
  for (const it of alive) {
    for (const d of it.deps) {
      if (!blockedMap.has(d)) dependents.set(d, [...(dependents.get(d) ?? []), it.id]);
    }
  }
  const queue = alive.filter((it) => (indegree.get(it.id) ?? 0) === 0).map((it) => it.id);
  const order: T[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(byId.get(id)!);
    for (const next of dependents.get(id) ?? []) {
      indegree.set(next, (indegree.get(next) ?? 1) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }

  // 4. 环成员检测：剩余节点中反复剥离「剩余子图内出度为 0」的节点，
  //    剩者才是环成员（依赖环的节点走第 5 步级联，不误标为环）
  const inOrder = new Set(order.map((it) => it.id));
  const remaining = alive.filter((it) => !inOrder.has(it.id));
  const cycleIds = new Set(remaining.map((it) => it.id));
  const inDeg = new Map<string, number>();
  for (const it of remaining) {
    inDeg.set(it.id, remaining.filter((o) => o.id !== it.id && o.deps.includes(it.id)).length);
  }
  let stripped = true;
  while (stripped) {
    stripped = false;
    for (const it of remaining) {
      if (!cycleIds.has(it.id) || (inDeg.get(it.id) ?? 0) > 0) continue;
      cycleIds.delete(it.id);
      for (const other of remaining) {
        if (other.id !== it.id && other.deps.includes(it.id)) {
          inDeg.set(other.id, (inDeg.get(other.id) ?? 1) - 1);
        }
      }
      stripped = true;
    }
  }
  for (const it of remaining) {
    if (cycleIds.has(it.id)) blockedMap.set(it.id, '循环依赖（dependsOn 构成环）');
  }

  // 5. 环节点的依赖者再级联一次
  changed = true;
  while (changed) {
    changed = false;
    for (const it of items) {
      if (blockedMap.has(it.id)) continue;
      const hit = it.deps.find((d) => blockedMap.has(d));
      if (hit) {
        blockedMap.set(it.id, `前置用例 ${hit} 未就绪（${blockedMap.get(hit)}）`);
        changed = true;
      }
    }
  }

  const blocked = items
    .filter((it) => blockedMap.has(it.id))
    .map((it) => ({ item: it, reason: blockedMap.get(it.id)! }));

  return { order, blocked };
}
