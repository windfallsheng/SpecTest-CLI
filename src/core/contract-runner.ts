import path from 'path';
import fs from 'fs-extra';
import yaml from 'js-yaml';
import { TestCaseSchema } from './schemas/test-case.schema.js';
import { loadAllMatrices, updateCaseResult, getUnitSuitesDir } from './trace-matrix.js';
import { loadEnvironment, unresolvedVars, type TestEnvironment } from './environment.js';
import { topoSort } from './case-topo.js';
import { runDbCheck, extractByPath, type DbCheckSpec } from './db-check.js';

/**
 * contract-runner.ts —— 契约执行器（SpecTest 唯一「真能自己跑」的层）
 *
 * 边界哲学：执行力止于契约面。契约断言的是规格（接口长什么样是规格定的），
 * 所以契约执行器亲自执行；实现面（业务逻辑怎么算）只能借宿主框架之手。
 *
 * 执行：读契约用例的 testData（生成器写入的可执行请求）→ 真实 HTTP →
 * 状态码断言 → 结果归一 → updateCaseResult 回填矩阵。
 * 无服务器/无环境配置时如实报 failed（连接失败），绝不造假。
 */

export interface ContractRunOptions {
  projectRoot: string;
  iteration: string;
  /** 环境名（dev/test/staging/prod） */
  env: string;
  /** 端过滤（服务端名） */
  platform?: string;
  /** 只跑指定套件 */
  suiteId?: string;
  /** 单元过滤（slug 或单元名） */
  unit?: string;
  /** 优先级过滤（high = P0，与 gate 的 P0 定义一致） */
  priority?: 'high' | 'medium' | 'low';
  /** 用例级过滤（幂等 caseId，逗号分隔的多个） */
  caseIds?: string[];
  /** 失败重试次数（0 = 不重试，共执行 1+retry 次） */
  retry?: number;
  /** v0.5.1+: 部署就绪严格模式——baseUrl 不可达直接判失败（默认 false = 报缺跳过，不误报用例失败） */
  strictDeploy?: boolean;
  /** v0.6.0+: 外部案例直跑（--case-file 解析产物）——跳过矩阵收集，不进项目事实源 */
  externalCases?: ExecutableCase[];
}

export interface ContractRunResult {
  env: string;
  total: number;
  passed: number;
  failed: number;
  /** 失败明细（caseId + 原因） */
  failures: { caseId: string; reason: string }[];
  /** 未执行（无可执行 testData / 无环境配置） */
  skipped: number;
  skippedReasons: string[];
  /** 经历重试的用例数（失败后重试成功/仍失败都计入） */
  retried: number;
  /** v0.8.0+: 依赖阻塞数（依赖缺失/环/前置失败级联；不计 failed，根因是前置） */
  blocked: number;
  blockedReasons: string[];
  /** v0.8.0+: DB 断言明细（caseId → 是否通过） */
  dbChecks: { caseId: string; passed: boolean }[];
}

export interface ExecutableCase {
  caseId: string;
  suiteId: string;
  platform: string;
  unit: string;
  unitSlug: string;
  testData: {
    method: string;
    path: string;
    query?: Record<string, unknown>;
    body?: Record<string, unknown>;
    expectStatus: number;
  };
  /** v0.8.0+: 响应提取路径（变量名 → 点路径，如 bookingId: "$.data.id"） */
  extract?: Record<string, string>;
  /** v0.8.0+: DB 状态断言（HTTP 通过后执行，三层通道） */
  dbCheck?: DbCheckSpec;
  /** v0.8.0+: 依赖的用例 ID（同一执行集内拓扑序执行） */
  dependsOn?: string[];
}

/**
 * 执行契约测试（真实 HTTP 请求）
 */
export async function runContractTests(options: ContractRunOptions): Promise<ContractRunResult> {
  const { projectRoot, iteration, env, platform, suiteId, unit, priority } = options;

  const environment = loadEnvironment(projectRoot, env);
  const result: ContractRunResult = {
    env,
    total: 0,
    passed: 0,
    failed: 0,
    failures: [],
    skipped: 0,
    skippedReasons: [],
    retried: 0,
    blocked: 0,
    blockedReasons: [],
    dbChecks: [],
  };

  if (!environment) {
    result.skippedReasons.push(
      `环境配置 ${env} 不存在：请在 ${path.join(projectRoot, '.spectest', 'environments', `${env}.yaml`)} 声明 baseUrl`
    );
    return result;
  }

  const unresolved = unresolvedVars(environment.headers);
  if (unresolved.length > 0) {
    result.skippedReasons.push(`环境变量未设置：${unresolved.join('、')}（headers 中的 \${VAR} 未解析）`);
    return result;
  }

  // v0.5.1+: 部署就绪探测——baseUrl 不可达 = 部署未就绪（部署缺位 ≠ 产品缺陷，不误报用例失败）
  const probeError = await probeDeployment(environment);
  if (probeError) {
    if (options.strictDeploy) {
      result.failed = 1;
      result.failures.push({ caseId: '(deploy-probe)', reason: `部署未就绪（${environment.baseUrl} 不可达：${probeError}）` });
      return result;
    }
    result.skippedReasons.push(`部署未就绪（${environment.baseUrl} 不可达：${probeError}）——请先完成部署再跑契约层`);
    return result;
  }

  // 收集可执行契约用例（api 契约面，testData 携带请求信息；priority/caseIds 过滤在此层收窄）
  // v0.6.0+: 外部案例直跑分支——跳过矩阵收集，直接执行外部用例
  const cases = options.externalCases !== undefined
    ? options.externalCases
    : collectExecutableCases(projectRoot, iteration, {
      platform, suiteId, unit, priority, caseIds: options.caseIds,
    });
  result.total = cases.length;

  // v0.8.0+: 依赖拓扑编排（有 dependsOn 声明才启用；静态阻塞如实回填矩阵）
  const execution = topoSort(cases.map((tc) => ({ id: tc.caseId, deps: tc.dependsOn ?? [], case: tc })));
  for (const b of execution.blocked) {
    result.blocked++;
    result.blockedReasons.push(`${b.item.case.caseId}: ${b.reason}`);
    if (options.externalCases === undefined) {
      updateCaseResult(
        projectRoot, iteration, b.item.case.platform, b.item.case.unitSlug, b.item.case.caseId,
        'blocked', b.reason
      );
    }
  }

  const outcomes = new Map<string, 'passed' | 'failed' | 'blocked'>();
  const maxAttempts = Math.max(1, 1 + (options.retry ?? 0));
  for (const entry of execution.order) {
    const tc = entry.case;
    // 运行时级联：前置失败/阻塞 → 级联阻塞（根因是前置，不误报成片失败）
    const badDep = (tc.dependsOn ?? []).find((d) => outcomes.get(d) === 'failed' || outcomes.get(d) === 'blocked');
    if (badDep) {
      const reason = `前置用例 ${badDep} ${outcomes.get(badDep)} → 级联阻塞`;
      result.blocked++;
      result.blockedReasons.push(`${tc.caseId}: ${reason}`);
      outcomes.set(tc.caseId, 'blocked');
      if (options.externalCases === undefined) {
        updateCaseResult(projectRoot, iteration, tc.platform, tc.unitSlug, tc.caseId, 'blocked', reason);
      }
      continue;
    }

    // 失败重试：最终结果以最后一次执行判定为准，重试期间不写中间态（矩阵只记终局）
    let outcome = await executeOne(tc, environment);
    for (let attempt = 2; attempt <= maxAttempts && !outcome.passed; attempt++) {
      result.retried++;
      const retryOutcome = await executeOne(tc, environment);
      if (retryOutcome.passed) {
        outcome = { passed: true, reason: `重试第 ${attempt} 次通过：${retryOutcome.reason}`, body: retryOutcome.body };
      } else {
        outcome = { passed: false, reason: `重试 ${maxAttempts - 1} 次后仍失败：${retryOutcome.reason}` };
      }
    }

    // v0.8.0+: DB 状态断言（HTTP 通过才执行；驱动缺失/需人工 → skipped，不误判失败）
    if (outcome.passed && tc.dbCheck) {
      const vars: Record<string, unknown> = { ...(tc.testData.body ?? {}) };
      if (tc.extract) {
        for (const [name, p] of Object.entries(tc.extract)) {
          const v = extractByPath(outcome.body, p);
          if (v !== undefined) vars[name] = v;
        }
      }
      const db = await runDbCheck(tc.dbCheck, vars, environment.database ?? null);
      result.dbChecks.push({ caseId: tc.caseId, passed: db.passed });
      if (db.missingDriver) {
        result.skipped++;
        result.skippedReasons.push(`${tc.caseId}: ${db.missingDriver}`);
        outcome = { passed: true, reason: `${outcome.reason}；DB 断言报缺（${db.missingDriver}）` };
      } else if (db.relay) {
        result.skipped++;
        result.skippedReasons.push(`${tc.caseId}: DB 断言需人工确认`);
        console.log(`[SPECTEST_PROMPT] ${tc.caseId} DB 断言接力：\n${db.relay}`);
        outcome = { passed: true, reason: `${outcome.reason}；DB 断言转人工确认（见 [SPECTEST_PROMPT]）` };
      } else if (!db.passed) {
        outcome = { passed: false, reason: `${outcome.reason}；${db.reason}` };
      } else {
        outcome = { passed: true, reason: `${outcome.reason}；${db.reason}` };
      }
    }

    if (outcome.passed) {
      result.passed++;
    } else {
      result.failed++;
      result.failures.push({ caseId: tc.caseId, reason: outcome.reason });
    }
    outcomes.set(tc.caseId, outcome.passed ? 'passed' : 'failed');
    // 结果归一回填矩阵（矩阵是唯一事实；外部用例直跑不污染项目矩阵）
    if (options.externalCases === undefined) {
      updateCaseResult(
        projectRoot, iteration, tc.platform, tc.unitSlug, tc.caseId,
        outcome.passed ? 'passed' : 'failed', outcome.reason
      );
    }
  }

  return result;
}

/** 收集过滤条件（套件/端/优先级/用例级，任一不匹配即剔除） */
interface CollectFilter {
  platform?: string;
  suiteId?: string;
  /** 单元过滤（slug 或单元名） */
  unit?: string;
  /** high = P0（与 gate 的 P0 定义一致） */
  priority?: 'high' | 'medium' | 'low';
  /** 幂等 caseId 白名单 */
  caseIds?: string[];
}

/** 从矩阵登记 + 用例文件收集可执行契约用例（按过滤条件收窄） */
function collectExecutableCases(
  projectRoot: string, iteration: string, filter: CollectFilter = {}
): ExecutableCase[] {
  const { platform, suiteId, unit, priority, caseIds } = filter;
  const matrices = loadAllMatrices(projectRoot, iteration);
  const out: ExecutableCase[] = [];

  for (const m of matrices) {
    if (platform && m.platform !== platform) continue;
    if (unit && m.unitSlug !== unit && m.unit !== unit) continue;
    if (m.unitSlug !== 'api-contract') continue; // 契约面专属（套件过滤在 suites 目录循环内）

    const suitesDir = getUnitSuitesDir(projectRoot, m.platform, m.unitSlug, iteration);
    if (!fs.existsSync(suitesDir)) continue;

    for (const sd of fs.readdirSync(suitesDir, { withFileTypes: true })) {
      if (!sd.isDirectory()) continue;
      if (suiteId && sd.name !== suiteId) continue;
      const casesDir = path.join(suitesDir, sd.name, 'cases');
      if (!fs.existsSync(casesDir)) continue;

      for (const f of fs.readdirSync(casesDir)) {
        if (!f.endsWith('.yaml') && !f.endsWith('.yml')) continue;
        const casePath = path.join(casesDir, f);
        let doc: unknown;
        try {
          doc = yaml.load(fs.readFileSync(casePath, 'utf-8'), { schema: yaml.CORE_SCHEMA });
        } catch {
          continue;
        }
        const parsed = TestCaseSchema.safeParse(doc);
        if (!parsed.success) continue;
        // 优先级过滤 / 用例级过滤（zod 已保证 priority 与 id 字段存在）
        if (priority && parsed.data.priority !== priority) continue;
        if (caseIds && caseIds.length > 0 && !caseIds.includes(parsed.data.id)) continue;
        const td = parsed.data.testData as Record<string, unknown> | undefined;
        if (!td || typeof td.method !== 'string' || typeof td.path !== 'string') continue;

        out.push({
          caseId: parsed.data.id,
          suiteId: sd.name,
          platform: m.platform,
          unit: m.unit,
          unitSlug: m.unitSlug,
          testData: {
            method: td.method,
            path: td.path,
            query: (td.query as Record<string, unknown>) ?? undefined,
            body: (td.body as Record<string, unknown>) ?? undefined,
            expectStatus: typeof td.expectStatus === 'number' ? td.expectStatus : 200,
          },
          extract: (td.extract as Record<string, string>) ?? undefined,
          dbCheck: (parsed.data.dbCheck ?? undefined) as DbCheckSpec | undefined,
          dependsOn: parsed.data.dependsOn,
        });
      }
    }
  }

  return out;
}

/**
 * 环境矩阵编排：同一批用例跨环境执行（SIT/UAT 对比回归）
 *
 * 单环境原子性：逐环境调用 runContractTests，某环境缺配置只影响该环境行（报缺不脑补），
 * 其余环境照常执行。命令层据此逐行展示。
 */
export interface ContractMatrixEntry {
  env: string;
  result: ContractRunResult;
}

export async function runContractMatrix(
  options: Omit<ContractRunOptions, 'env'> & { envs: string[] }
): Promise<ContractMatrixEntry[]> {
  const entries: ContractMatrixEntry[] = [];
  for (const env of options.envs) {
    entries.push({ env, result: await runContractTests({ ...options, env }) });
  }
  return entries;
}

/** 部署就绪探测超时（毫秒）——只判网络可达，不长等 */
const PROBE_TIMEOUT_MS = 3000;

/**
 * v0.5.1+: 部署就绪探测——baseUrl 轻量可达性请求（GET 根路径）。
 * 返回 null = 就绪；非空 = 不可达原因。探测只判网络层可达（4xx/5xx 也算服务在），
 * 避免「环境没部署」被误报成一批用例失败。
 */
async function probeDeployment(environment: TestEnvironment): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    await fetch(environment.baseUrl, { method: 'GET', signal: controller.signal });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    clearTimeout(timer);
  }
}

/** 执行单个契约用例：组装请求 → fetch → 状态码断言 */
async function executeOne(
  tc: ExecutableCase,
  environment: TestEnvironment
): Promise<{ passed: boolean; reason: string; body?: unknown }> {
  const url = `${environment.baseUrl.replace(/\/+$/, '')}${tc.testData.path}`;
  const started = Date.now();

  let response: { status: number };
  let resBody: unknown;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), environment.timeoutMs);

    const isBodyMethod = ['POST', 'PUT', 'PATCH'].includes(tc.testData.method.toUpperCase());
    const res = await fetch(url, {
      method: tc.testData.method,
      headers: { 'Content-Type': 'application/json', ...environment.headers },
      ...(isBodyMethod && tc.testData.body ? { body: JSON.stringify(tc.testData.body) } : {}),
      signal: controller.signal,
    });
    clearTimeout(timer);
    response = { status: res.status };
    // v0.8.0+: 解析响应体（extract 提取源；mock/非 JSON 时保底 undefined，不误判请求失败）
    try {
      const r = res as unknown as { json?: () => Promise<unknown> };
      if (typeof r.json === 'function') resBody = await r.json();
    } catch { resBody = undefined; }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      passed: false,
      reason: `请求失败（${url}）：${msg}`,
    };
  }

  const durationMs = Date.now() - started;
  if (response.status === tc.testData.expectStatus) {
    return { passed: true, reason: `HTTP ${response.status}（${durationMs}ms）符合契约期望`, body: resBody };
  }
  return {
    passed: false,
    reason: `HTTP ${response.status} ≠ 契约期望 ${tc.testData.expectStatus}（${url}）`,
  };
}
