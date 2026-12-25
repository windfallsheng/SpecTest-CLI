/**
 * external-cases.ts —— 外部案例文件直跑通道（v0.6.0+）
 *
 * 用户提供的案例文件（单用例 YAML / cases 列表 / YAML 数组）经 zod 校验 +
 * 项目内全局 ID 查重后，作为临时用例直接进入契约层执行。
 *
 * 边界哲学：只读直跑。外部用例不进矩阵、不进 GLOBAL/cases——项目事实源零污染；
 * 报告侧单独成节（模块报告 modules/{端}-external.md），与项目用例互不混写。
 */
import fs from 'fs-extra';
import path from 'path';
import yaml from 'js-yaml';
import { TestCaseSchema } from './schemas/test-case.schema.js';
import { loadAllMatrices, scanAllCaseIds } from './trace-matrix.js';
import type { ExecutableCase } from './contract-runner.js';
import type { DbCheckSpec } from './db-check.js';

export interface ExternalCaseLoadResult {
  /** 挂载端（--platform 显式 > 用例 ID 提取） */
  platform: string;
  /** 挂载单元（用例 ID 提取 TS-{端}-{单元}-...） */
  unit: string;
  /** 可执行用例（已过 schema 校验 + ID 全局查重） */
  cases: ExecutableCase[];
}

/** ID 提取端/单元：TS-{端}-{单元}-{类型}-AC-{编号} / api 类型 TS-{端}-{单元}-api-EP-{编号}（端名可含连字符，如 h5-mobile——用矩阵组合消歧） */
function parseId(id: string, matrices: { platform: string; unitSlug: string }[]): { platform: string; unit: string } | null {
  const m = /^TS-(.+)-[a-z]+-(?:AC|EP)-\d+$/i.exec(id);
  if (!m) return null;
  const mid = m[1]; // {端}-{单元}
  // 项目矩阵反查优先（端名可含连字符的唯一可靠边界）
  for (const mx of matrices) {
    if (`${mx.platform}-${mx.unitSlug}` === mid) return { platform: mx.platform, unit: mx.unitSlug };
  }
  // 兜底：首段分割（端名单词场景；端名含连字符请显式 --platform）
  const idx = mid.indexOf('-');
  if (idx <= 0) return null;
  return { platform: mid.slice(0, idx), unit: mid.slice(idx + 1) };
}

/**
 * 解析外部案例文件（--case-file）：
 * - 结构：单用例对象 / { cases: [...] } / 顶级数组
 * - 校验：zod TestCaseSchema（缺 suiteId 自动补 'external'）
 * - 唯一：ID 项目内全局查重（与 apply 同源规则）+ 文件内查重
 * - 可执行：testData.method/path 必需（HTTP 直跑）
 */
export function loadExternalCases(projectRoot: string, caseFile: string, platform?: string, iteration?: string): ExternalCaseLoadResult {
  const abs = path.isAbsolute(caseFile) ? caseFile : path.resolve(projectRoot, caseFile);
  if (!fs.existsSync(abs)) throw new Error(`案例文件不存在：${abs}`);
  const doc = yaml.load(fs.readFileSync(abs, 'utf-8'), { schema: yaml.CORE_SCHEMA });
  const list = (Array.isArray(doc)
    ? doc
    : doc && typeof doc === 'object' && Array.isArray((doc as Record<string, unknown>).cases)
      ? (doc as Record<string, unknown>).cases
      : [doc]) as unknown[];
  if (list.length === 0) throw new Error(`案例文件无用例：${abs}`);

  // 项目内全局 ID 查重（唯一事实源：全部迭代 cases 扫描，含 GLOBAL 兼容）
  const globalIds = scanAllCaseIds(projectRoot);
  // 项目矩阵（端/单元边界消歧用；iteration 缺省时为空 = 走兜底分割）
  const matrices = loadAllMatrices(projectRoot, iteration ?? '');

  const cases: ExecutableCase[] = [];
  const fileIds = new Set<string>();
  for (let i = 0; i < list.length; i++) {
    const raw = (list[i] ?? {}) as Record<string, unknown>;
    if (!raw.suiteId) raw.suiteId = 'external';
    // 外部文件即席输入：审计时间戳由工具补（用户无需手写）
    const now = new Date().toISOString();
    if (!raw.createdAt) raw.createdAt = now;
    if (!raw.updatedAt) raw.updatedAt = now;
    const parsed = TestCaseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`用例 #${i + 1} 校验失败：${parsed.error.issues.slice(0, 3).map((x) => `${x.path.join('.')} ${x.message}`).join('；')}`);
    }
    const tc = parsed.data;
    const owners = globalIds.get(tc.id) ?? [];
    if (owners.length > 0) {
      throw new Error(`用例 ID ${tc.id} 已被项目内套件占用（${owners.join('、')}）——外部直跑禁止复用项目 ID`);
    }
    if (fileIds.has(tc.id)) throw new Error(`文件内 ID 重复：${tc.id}`);
    fileIds.add(tc.id);

    const idInfo = parseId(tc.id, matrices);
    const plat = platform ?? idInfo?.platform;
    const unit = idInfo?.unit;
    if (!plat || !unit) {
      throw new Error(`用例 ID ${tc.id} 无法解析端/单元（须符合 TS-{端}-{单元}-{类型}-AC-{编号} 或显式 --platform）`);
    }
    const td = tc.testData as Record<string, unknown> | undefined;
    if (!td || typeof td.method !== 'string' || typeof td.path !== 'string') {
      throw new Error(`用例 ID ${tc.id} 缺契约测试数据 testData.method/path（HTTP 直跑必需）`);
    }
    cases.push({
      caseId: tc.id,
      suiteId: 'external',
      platform: plat,
      unit,
      unitSlug: unit,
      testData: {
        method: td.method,
        path: td.path,
        query: (td.query as Record<string, unknown>) ?? undefined,
        body: (td.body as Record<string, unknown>) ?? undefined,
        expectStatus: typeof td.expectStatus === 'number' ? td.expectStatus : 200,
      },
      // v0.8.0+: 依赖编排 + DB 断言透传（外部用例同样享有拓扑执行与后置断言）
      extract: (td.extract as Record<string, string>) ?? undefined,
      dbCheck: (tc.dbCheck ?? undefined) as DbCheckSpec | undefined,
      dependsOn: tc.dependsOn,
    });
  }
  return { platform: platform ?? cases[0].platform, unit: cases[0].unit, cases };
}
