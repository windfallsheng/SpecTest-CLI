import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { runContractTests } from '../../src/core/contract-runner.js';
import { ensureUnitMatrix, registerCase } from '../../src/core/trace-matrix.js';

/**
 * v0.8.0+ 端到端：dependsOn 拓扑执行 + 级联阻塞 + dbCheck 后置断言（三层通道集成）
 */

const CASE_A = 'TS-booking-service-api-contract-api-EP-001'; // 创建（前置）
const CASE_B = 'TS-booking-service-api-contract-api-EP-002'; // 查详情（依赖 A）
const CASE_C = 'TS-booking-service-api-contract-api-EP-003'; // 查库验证（依赖 B，带 dbCheck）

afterEach(() => {
  vi.unstubAllGlobals();
});

function writeCase(casesDir: string, caseId: string, extraYaml: string, expectStatus = 200): void {
  const now = new Date().toISOString();
  fs.writeFileSync(
    path.join(casesDir, `${caseId}.yaml`),
    `id: ${caseId}
name: "[API] ${caseId}"
type: api
status: draft
priority: high
scenario: happy
suiteId: TS-booking-service-api-contract-api
relatedAC: []
preconditions: ['API 服务已启动']
steps:
  - step: 1
    action: 发送请求
    expected: 返回 ${expectStatus}
testData:
  method: GET
  path: /api/ping
  expectStatus: ${expectStatus}
tags: [api]
createdAt: ${now}
updatedAt: ${now}
${extraYaml}`,
    'utf-8'
  );
}

function setupProject(): { root: string; iteration: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-v08-'));
  const iteration = 'Iteration-002-mock';
  ensureUnitMatrix(root, iteration, 'booking-service', 'API 契约', 'api-contract', []);
  for (const id of [CASE_A, CASE_B, CASE_C]) {
    registerCase(root, iteration, 'booking-service', 'api-contract', id, []);
  }
  const casesDir = path.join(
    root, '.spectest', 'GLOBAL', 'cases', 'booking-service', 'api-contract',
    'suites', 'TS-booking-service-api-contract-api', 'cases'
  );
  fs.ensureDirSync(casesDir);
  writeCase(casesDir, CASE_A, '');
  writeCase(casesDir, CASE_B, `dependsOn: ['${CASE_A}']`);
  writeCase(casesDir, CASE_C, `dependsOn: ['${CASE_B}']`);
  fs.ensureDirSync(path.join(root, '.spectest', 'environments'));
  fs.writeFileSync(path.join(root, '.spectest', 'environments', 'test.yaml'), 'baseUrl: http://mock.local\n');
  return { root, iteration };
}

const mockFetch = (statuses: number[], bodies: unknown[] = []) => {
  const q = [...statuses];
  const b = [...bodies];
  vi.stubGlobal('fetch', vi.fn(async () => ({
    status: q.shift() ?? 500,
    json: async () => b.shift() ?? {},
  })));
};

describe('v0.8.0 依赖编排 + DB 断言端到端', () => {
  it('dependsOn 链全部通过：拓扑序执行 3 用例', async () => {
    const env = setupProject();
    mockFetch([200, 200, 200, 200]); // 探测 + A + B + C
    const result = await runContractTests({
      projectRoot: env.root, iteration: env.iteration, env: 'test',
    });
    expect(result.total).toBe(3);
    expect(result.passed).toBe(3);
    expect(result.blocked).toBe(0);
  });

  it('前置失败 → 依赖用例级联 blocked（不误报失败）', async () => {
    const env = setupProject();
    mockFetch([200, 500]); // 探测 200、A 失败（B/C 不应发出请求）
    const result = await runContractTests({
      projectRoot: env.root, iteration: env.iteration, env: 'test',
    });
    expect(result.failed).toBe(1);           // 只有 A
    expect(result.blocked).toBe(2);          // B、C 级联阻塞
    expect(result.blockedReasons.join('|')).toContain('级联阻塞');
    expect(vi.mocked(fetch as unknown as (...a: unknown[]) => unknown).mock.calls).toHaveLength(2); // 探测 + A
  });

  it('dbCheck exec 通道：HTTP 通过 + DB 断言通过 → dbChecks 记录', async () => {
    const env = setupProject();
    // 给 C 加 dbCheck exec
    const casesDir = path.join(
      env.root, '.spectest', 'GLOBAL', 'cases', 'booking-service', 'api-contract',
      'suites', 'TS-booking-service-api-contract-api', 'cases'
    );
    writeCase(casesDir, CASE_C, `dependsOn: ['${CASE_B}']
dbCheck:
  query: SELECT status FROM bookings WHERE id = ?
  exec: "printf 'CONFIRMED\\n'"
  expect:
    rows: 1
    equals: { status: CONFIRMED }
`);
    mockFetch([200, 200, 200, 200]);
    const result = await runContractTests({
      projectRoot: env.root, iteration: env.iteration, env: 'test',
    });
    expect(result.passed).toBe(3);
    expect(result.dbChecks).toHaveLength(1);
    expect(result.dbChecks[0]).toEqual({ caseId: CASE_C, passed: true });
  });

  it('dbCheck 断言失败 → 用例失败（HTTP 通过不算数）', async () => {
    const env = setupProject();
    const casesDir = path.join(
      env.root, '.spectest', 'GLOBAL', 'cases', 'booking-service', 'api-contract',
      'suites', 'TS-booking-service-api-contract-api', 'cases'
    );
    writeCase(casesDir, CASE_C, `dependsOn: ['${CASE_B}']
dbCheck:
  query: SELECT status FROM bookings WHERE id = ?
  exec: "printf 'CANCELLED\\n'"
  expect:
    equals: { status: CONFIRMED }
`);
    mockFetch([200, 200, 200, 200]);
    const result = await runContractTests({
      projectRoot: env.root, iteration: env.iteration, env: 'test',
    });
    expect(result.failed).toBe(1);
    expect(result.failures[0].caseId).toBe(CASE_C);
    expect(result.failures[0].reason).toContain('DB 断言失败');
    expect(result.dbChecks).toEqual([{ caseId: CASE_C, passed: false }]);
  });

  it('dbCheck 无 database 无 exec → relay 转人工（skipped 不误判失败）', async () => {
    const env = setupProject();
    const casesDir = path.join(
      env.root, '.spectest', 'GLOBAL', 'cases', 'booking-service', 'api-contract',
      'suites', 'TS-booking-service-api-contract-api', 'cases'
    );
    writeCase(casesDir, CASE_C, `dependsOn: ['${CASE_B}']
dbCheck:
  query: SELECT status FROM bookings WHERE id = ?
  expect:
    rows: 1
`);
    mockFetch([200, 200, 200, 200]);
    const result = await runContractTests({
      projectRoot: env.root, iteration: env.iteration, env: 'test',
    });
    expect(result.failed).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.skippedReasons[0]).toContain('人工确认');
  });
});
