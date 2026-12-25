import path from 'path';
import fs from 'fs-extra';
import yaml from 'js-yaml';
import { z } from 'zod';

/**
 * AC↔用例双向追溯矩阵 —— SpecTest 的灵魂
 *
 * 事实落点：.spectest/iterations/{期次}/{端名}/{功能单元}/matrix/trace.yaml
 * 总索引：  .spectest/iterations/{期次}/matrix/index.yaml（CLI 幂等重建，禁止手写）
 *
 * gap/impact/regress/gate 全部是矩阵上的查询，判定逻辑收敛于 predicates.ts。
 */

// ============================================================
// Schema
// ============================================================

export const TraceEntrySchema = z.object({
  acId: z.string().regex(/^AC-\d{3}$/),
  acDesc: z.string(),
  scenario: z.enum(['happy', 'error', 'edge', 'boundary']),
  /** 谁在证明这条 AC */
  caseIds: z.array(z.string()).default([]),
});

export const CaseEntrySchema = z.object({
  caseId: z.string().min(1),
  /** 为谁作证 */
  acIds: z.array(z.string()).default([]),
  /** 用例优先级（apply 回填，P0 门禁的唯一判定源；旧矩阵无此字段为 undefined） */
  priority: z.enum(['high', 'medium', 'low']).optional(),
  status: z.enum(['draft', 'ready', 'passed', 'failed', 'skipped', 'blocked']).default('draft'),
  lastRun: z.string().nullable().default(null),
  lastResult: z.string().nullable().default(null),
});

export const UnitMatrixSchema = z.object({
  unit: z.string(),
  unitSlug: z.string(),
  platform: z.string(),
  updatedAt: z.string(),
  traces: z.array(TraceEntrySchema).default([]),
  cases: z.array(CaseEntrySchema).default([]),
});

export const MatrixIndexSchema = z.object({
  iteration: z.string(),
  generatedAt: z.string(),
  /** 平铺的单元矩阵元信息 */
  units: z.array(z.object({
    platform: z.string(),
    unit: z.string(),
    unitSlug: z.string(),
    tracePath: z.string(),
  })).default([]),
});

export type TraceEntry = z.infer<typeof TraceEntrySchema>;
export type CaseEntry = z.infer<typeof CaseEntrySchema>;
export type UnitMatrix = z.infer<typeof UnitMatrixSchema>;
export type MatrixIndex = z.infer<typeof MatrixIndexSchema>;

// ============================================================
// 路径
// ============================================================

export function getIterationDir(projectRoot: string, iteration: string): string {
  return path.join(projectRoot, '.spectest', 'iterations', iteration);
}

export function getUnitMatrixPath(
  projectRoot: string, iteration: string, platform: string, unitSlug: string
): string {
  return path.join(getIterationDir(projectRoot, iteration), platform, unitSlug, 'matrix', 'trace.yaml');
}

export function getIndexPath(projectRoot: string, iteration: string): string {
  return path.join(getIterationDir(projectRoot, iteration), 'matrix', 'index.yaml');
}

/**
 * v0.9.4+: 迭代层用例库根目录——用例资产按迭代存放（与 speccore 迭代一一对应），
 * 路径：.spectest/iterations/{迭代}/cases。
 */
export function getIterationCasesRoot(projectRoot: string, iteration: string): string {
  return path.join(getIterationDir(projectRoot, iteration), 'cases');
}

/**
 * v0.9.5+: 迭代层测试计划根目录——测试计划按迭代存放，与 cases/matrix 同层自洽，
 * 路径：.spectest/iterations/{迭代}/plans。
 */
export function getIterationPlansRoot(projectRoot: string, iteration: string): string {
  return path.join(getIterationDir(projectRoot, iteration), 'plans');
}

/**
 * v0.9.5+: 迭代层缺陷根目录——缺陷按迭代存放（bug 记录自带 iteration 字段），
 * 路径：.spectest/iterations/{迭代}/bugs。
 */
export function getIterationBugsRoot(projectRoot: string, iteration: string): string {
  return path.join(getIterationDir(projectRoot, iteration), 'bugs');
}

/**
 * v0.9.5+: 迭代层报告根目录——测试报告/总结/覆盖率/影响分析按迭代存放，
 * 路径：.spectest/iterations/{迭代}/reports（旧 reports/{迭代}/ 子层并入）。
 */
export function getIterationReportsRoot(projectRoot: string, iteration: string): string {
  return path.join(getIterationDir(projectRoot, iteration), 'reports');
}

/**
 * v0.9.6+: 需求源快照根目录——speccore 需求资产拷贝到迭代层，
 * SpecTest 可脱离 speccore 独立跑自己的流水线（拷贝为准，重跑覆盖）。
 * 路径：.spectest/iterations/{迭代}/spec-snapshot。
 */
export function getSpecSnapshotRoot(projectRoot: string, iteration: string): string {
  return path.join(getIterationDir(projectRoot, iteration), 'spec-snapshot');
}

// ── 旧全量层（v0.9.4 及以前）：只读兼容，迁移源 ──

/** 旧全量层测试计划：.spectest/plans */
export function getLegacyPlansRoot(projectRoot: string): string {
  return path.join(projectRoot, '.spectest', 'plans');
}

/** 旧全量层缺陷：.spectest/bugs */
export function getLegacyBugsRoot(projectRoot: string): string {
  return path.join(projectRoot, '.spectest', 'bugs');
}

/** 旧全量层报告：.spectest/reports */
export function getLegacyReportsRoot(projectRoot: string): string {
  return path.join(projectRoot, '.spectest', 'reports');
}

/** 旧全量层（v0.9.3 及以前）：.spectest/GLOBAL/cases —— 只读兼容，迁移源 */
export function getGlobalCasesRoot(projectRoot: string): string {
  return path.join(projectRoot, '.spectest', 'GLOBAL', 'cases');
}

/**
 * v0.9.4+: 扫描全部迭代用例库（iterations/{迭代}/cases）的用例 ID → 所在套件目录列表，
 * 并兼容旧全量层 GLOBAL/cases。同一 caseId 出现在多个套件 = 冲突（apply 拒绝）。
 */
export function scanAllCaseIds(projectRoot: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const roots: string[] = [];
  const iterRoot = path.join(projectRoot, '.spectest', 'iterations');
  if (fs.existsSync(iterRoot)) {
    for (const it of fs.readdirSync(iterRoot, { withFileTypes: true })) {
      if (!it.isDirectory()) continue;
      roots.push(getIterationCasesRoot(projectRoot, it.name));
    }
  }
  roots.push(getGlobalCasesRoot(projectRoot)); // 旧全量层兼容
  for (const root of roots) {
    scanCaseIdsUnder(root, map);
  }
  return map;
}

/** 单目录下套件用例 ID 扫描（供 scanAllCaseIds 复用） */
function scanCaseIdsUnder(root: string, map: Map<string, string[]>): void {
  if (!fs.existsSync(root)) return;
  for (const pDir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!pDir.isDirectory()) continue;
    for (const uDir of fs.readdirSync(path.join(root, pDir.name), { withFileTypes: true })) {
      if (!uDir.isDirectory()) continue;
      const suitesRoot = path.join(root, pDir.name, uDir.name, 'suites');
      if (!fs.existsSync(suitesRoot)) continue;
      for (const sDir of fs.readdirSync(suitesRoot, { withFileTypes: true })) {
        if (!sDir.isDirectory()) continue;
        const suiteDir = path.join(suitesRoot, sDir.name);
        const casesDir = path.join(suiteDir, 'cases');
        if (!fs.existsSync(casesDir)) continue;
        for (const f of fs.readdirSync(casesDir)) {
          if (!f.endsWith('.yaml') && !f.endsWith('.yml')) continue;
          try {
            const raw = yaml.load(fs.readFileSync(path.join(casesDir, f), 'utf-8'), { schema: yaml.CORE_SCHEMA }) as Record<string, unknown> | null;
            if (!raw || typeof raw.id !== 'string') continue;
            const list = map.get(raw.id) ?? [];
            list.push(suiteDir);
            map.set(raw.id, list);
          } catch { /* 损坏用例文件跳过（apply 已报缺） */ }
        }
      }
    }
  }
}

/**
 * v0.9.3 旧名兼容别名（内部委托 scanAllCaseIds，行为已含全部迭代）
 * @deprecated 新代码请用 scanAllCaseIds
 */
export function scanGlobalCaseIds(projectRoot: string): Map<string, string[]> {
  return scanAllCaseIds(projectRoot);
}

/**
 * v0.9.4+: 单元套件目录——用例资产按迭代存放，本迭代优先。
 * 读路径回退链：本迭代 cases → 最近其他迭代 cases（跨迭代继承） → GLOBAL/cases（旧数据） → 旧迭代层 suites；
 * 写路径永远落本迭代 cases（suite-skeleton 的 getSuiteDir 调用）。
 */
export function getUnitSuitesDir(
  projectRoot: string, platform: string, unitSlug: string, iteration?: string
): string {
  if (iteration) {
    const iterDir = path.join(getIterationCasesRoot(projectRoot, iteration), platform, unitSlug, 'suites');
    if (fs.existsSync(iterDir)) return iterDir;
    // 跨迭代继承：最近其他迭代中已落盘的该单元套件（读回退；写仍落本迭代）
    const iterRoot = path.join(projectRoot, '.spectest', 'iterations');
    if (fs.existsSync(iterRoot)) {
      const others = fs.readdirSync(iterRoot, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== iteration)
        .sort((a, b) => fs.statSync(path.join(iterRoot, b.name)).mtimeMs - fs.statSync(path.join(iterRoot, a.name)).mtimeMs);
      for (const it of others) {
        const otherDir = path.join(getIterationCasesRoot(projectRoot, it.name), platform, unitSlug, 'suites');
        if (fs.existsSync(otherDir)) return otherDir;
      }
    }
    // 旧迭代层 suites（更早期结构）兼容
    const legacyDir = path.join(getIterationDir(projectRoot, iteration), platform, unitSlug, 'suites');
    if (fs.existsSync(legacyDir)) return legacyDir;
  }
  const globalDir = path.join(getGlobalCasesRoot(projectRoot), platform, unitSlug, 'suites');
  if (fs.existsSync(globalDir)) return globalDir;
  // 默认（写路径）：本迭代 cases
  return path.join(getIterationCasesRoot(projectRoot, iteration ?? ''), platform, unitSlug, 'suites');
}

// ============================================================
// 事实落点：读写单元矩阵
// ============================================================

export function loadUnitMatrix(
  projectRoot: string, iteration: string, platform: string, unitSlug: string
): UnitMatrix | null {
  const p = getUnitMatrixPath(projectRoot, iteration, platform, unitSlug);
  if (!fs.existsSync(p)) return null;
  try {
    const raw = fs.readFileSync(p, 'utf-8');
    return UnitMatrixSchema.parse(yaml.load(raw, { schema: yaml.CORE_SCHEMA }));
  } catch {
    return null;
  }
}

export function saveUnitMatrix(
  projectRoot: string, iteration: string, matrix: UnitMatrix
): void {
  const p = getUnitMatrixPath(projectRoot, iteration, matrix.platform, matrix.unitSlug);
  fs.ensureDirSync(path.dirname(p));
  matrix.updatedAt = new Date().toISOString();
  const dumped = yaml.dump(UnitMatrixSchema.parse(matrix), { noRefs: true });
  fs.writeFileSync(p, dumped, 'utf-8');
}

/** 幂等建矩阵：重跑覆盖，AC 条目以传入为准、caseIds 保留已有登记 */
export function ensureUnitMatrix(
  projectRoot: string, iteration: string,
  platform: string, unitName: string, unitSlug: string,
  acs: { id: string; description: string; scenario: TraceEntry['scenario'] }[]
): UnitMatrix {
  const existing = loadUnitMatrix(projectRoot, iteration, platform, unitSlug);

  const traces = acs.map((ac) => {
    const prev = existing?.traces.find((t) => t.acId === ac.id);
    return {
      acId: ac.id,
      acDesc: ac.description,
      scenario: ac.scenario,
      caseIds: prev?.caseIds ?? [],
    };
  });

  const matrix: UnitMatrix = {
    unit: unitName,
    unitSlug,
    platform,
    updatedAt: new Date().toISOString(),
    traces,
    cases: existing?.cases ?? [],
  };

  saveUnitMatrix(projectRoot, iteration, matrix);
  return matrix;
}

/** 登记"用例 ↔ AC"双向关联（幂等） */
export function registerCase(
  projectRoot: string, iteration: string, platform: string, unitSlug: string,
  caseId: string, acIds: string[], priority?: CaseEntry['priority']
): void {
  const matrix = loadUnitMatrix(projectRoot, iteration, platform, unitSlug);
  if (!matrix) throw new Error(`矩阵不存在：${platform}/${unitSlug}，请先 ensureUnitMatrix`);

  // 更新 AC → cases
  for (const trace of matrix.traces) {
    if (acIds.includes(trace.acId) && !trace.caseIds.includes(caseId)) {
      trace.caseIds.push(caseId);
    }
  }

  // 更新 case → ACs
  const idx = matrix.cases.findIndex((c) => c.caseId === caseId);
  if (idx >= 0) {
    // 幂等回填：acIds 合并，priority 缺失时补登记（旧矩阵升级路径）
    matrix.cases[idx] = {
      ...matrix.cases[idx],
      acIds: [...new Set([...matrix.cases[idx].acIds, ...acIds])],
      priority: matrix.cases[idx].priority ?? priority,
    };
  } else {
    matrix.cases.push({ caseId, acIds, status: 'draft', lastRun: null, lastResult: null, priority });
  }

  saveUnitMatrix(projectRoot, iteration, matrix);
}

/** 执行结果回填（gate 的通过率事实来源） */
export function updateCaseResult(
  projectRoot: string, iteration: string, platform: string, unitSlug: string,
  caseId: string, status: CaseEntry['status'], result?: string
): void {
  const matrix = loadUnitMatrix(projectRoot, iteration, platform, unitSlug);
  if (!matrix) return;

  const entry = matrix.cases.find((c) => c.caseId === caseId);
  if (!entry) {
    // 执行回填补登记：从 caseId 解析 AC 锚点，同步回填 traces.caseIds。
    // 若只补 cases 不回填 traces，会出现「cases 有、traces 无」的事实不一致，
    // 覆盖判定（traces.caseIds 事实）将失真——覆盖必须随执行事实同步收敛。
    const acMatch = caseId.match(/AC-\d{3}/);
    const acIds: string[] = [];
    if (acMatch) {
      for (const t of matrix.traces) {
        if (t.acId === acMatch[0] && !t.caseIds.includes(caseId)) {
          t.caseIds.push(caseId);
          acIds.push(t.acId);
        }
      }
    }
    matrix.cases.push({
      caseId, acIds, status,
      lastRun: new Date().toISOString(), lastResult: result ?? null,
    });
  } else {
    entry.status = status;
    entry.lastRun = new Date().toISOString();
    entry.lastResult = result ?? null;
  }
  saveUnitMatrix(projectRoot, iteration, matrix);
}

// ============================================================
// 总索引：CLI 幂等重建（禁止手写）
// ============================================================

export function rebuildIndex(projectRoot: string, iteration: string): MatrixIndex {
  const iterDir = getIterationDir(projectRoot, iteration);
  if (!fs.existsSync(iterDir)) {
    throw new Error(`.spectest/iterations/${iteration} 不存在，请先 init 或生成用例`);
  }

  const units: MatrixIndex['units'] = [];
  const platformDirs = fs.readdirSync(iterDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== 'matrix');

  for (const pd of platformDirs) {
    const unitDirs = fs.readdirSync(path.join(iterDir, pd.name), { withFileTypes: true })
      .filter((e) => e.isDirectory());
    for (const ud of unitDirs) {
      const tracePath = getUnitMatrixPath(projectRoot, iteration, pd.name, ud.name);
      if (!fs.existsSync(tracePath)) continue;
      const m = loadUnitMatrix(projectRoot, iteration, pd.name, ud.name);
      if (!m) continue;
      units.push({ platform: pd.name, unit: m.unit, unitSlug: m.unitSlug, tracePath });
    }
  }

  const index: MatrixIndex = {
    iteration,
    generatedAt: new Date().toISOString(),
    units,
  };

  const indexPath = getIndexPath(projectRoot, iteration);
  fs.ensureDirSync(path.dirname(indexPath));
  fs.writeFileSync(indexPath, yaml.dump(MatrixIndexSchema.parse(index), { noRefs: true }), 'utf-8');
  return index;
}

export function loadIndex(projectRoot: string, iteration: string): MatrixIndex | null {
  const p = getIndexPath(projectRoot, iteration);
  if (!fs.existsSync(p)) return null;
  try {
    return MatrixIndexSchema.parse(yaml.load(fs.readFileSync(p, 'utf-8'), { schema: yaml.CORE_SCHEMA }));
  } catch {
    return null;
  }
}

/** 读取全量矩阵，供 predicates 查询
 *
 * 直接扫描「端/单元」目录（目录是唯一事实源），不依赖索引——
 * 索引是给人看的 TOC，可能滞后；查询必须恒见最新事实。
 */
export function loadAllMatrices(projectRoot: string, iteration: string): UnitMatrix[] {
  const iterDir = getIterationDir(projectRoot, iteration);
  if (!fs.existsSync(iterDir)) return [];
  const matrices: UnitMatrix[] = [];
  for (const pd of fs.readdirSync(iterDir, { withFileTypes: true })) {
    if (!pd.isDirectory() || pd.name === 'matrix') continue;
    for (const ud of fs.readdirSync(path.join(iterDir, pd.name), { withFileTypes: true })) {
      if (!ud.isDirectory()) continue;
      const m = loadUnitMatrix(projectRoot, iteration, pd.name, ud.name);
      if (m) matrices.push(m);
    }
  }
  return matrices;
}
