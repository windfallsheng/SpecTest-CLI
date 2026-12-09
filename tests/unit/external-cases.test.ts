import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { loadExternalCases } from '../../src/core/external-cases.js';

const ITERATION = 'Iteration-009';

let root: string;

/** 写矩阵（端/单元边界消歧用：端名 h5-mobile 含连字符） */
function writeMatrix(platform: string, unitSlug: string): void {
  const dir = path.join(root, '.spectest', 'iterations', ITERATION, platform, unitSlug, 'matrix');
  fs.ensureDirSync(dir);
  fs.writeFileSync(path.join(dir, 'trace.yaml'), `unit: ${unitSlug}
unitSlug: ${unitSlug}
platform: ${platform}
updatedAt: 2026-01-01T00:00:00.000Z
traces: []
cases: []
`, 'utf-8');
}

/** 在项目全量层登记一个已占用 ID（模拟项目内已有用例） */
function registerGlobalCase(caseId: string): void {
  const dir = path.join(root, '.spectest', 'GLOBAL', 'cases', 'h5-mobile', 'booking', 'suites', 'TS-h5-mobile-booking-unit', 'cases');
  fs.ensureDirSync(dir);
  fs.writeFileSync(path.join(dir, `${caseId}.yaml`), `id: ${caseId}\nname: 项目内已有\n`, 'utf-8');
}

/** 写外部案例文件 */
function writeCaseFile(name: string, content: string): string {
  const p = path.join(root, name);
  fs.writeFileSync(p, content, 'utf-8');
  return p;
}

const VALID_CASE = `id: TS-h5-mobile-booking-unit-AC-900
name: 外部用例-创建预订
priority: high
scenario: happy
relatedAC: [AC-001]
testData:
  method: GET
  path: /api/bookings
`;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-ext-'));
});

afterEach(() => {
  fs.removeSync(root);
});

describe('loadExternalCases 外部案例文件直跑通道（v0.6.0+）', () => {
  it('单用例文件：解析为可执行用例，端/单元从 ID 提取（矩阵消歧）', () => {
    writeMatrix('h5-mobile', 'booking');
    const f = writeCaseFile('case.yaml', VALID_CASE);
    const r = loadExternalCases(root, f, undefined, ITERATION);
    expect(r.platform).toBe('h5-mobile');
    expect(r.unit).toBe('booking');
    expect(r.cases).toHaveLength(1);
    expect(r.cases[0].caseId).toBe('TS-h5-mobile-booking-unit-AC-900');
    expect(r.cases[0].testData.method).toBe('GET');
  });

  it('cases 列表：多条全部解析', () => {
    writeMatrix('h5-mobile', 'booking');
    const f = writeCaseFile('cases.yaml', `cases:
  - id: TS-h5-mobile-booking-unit-AC-901
    name: 外部A
    testData: { method: GET, path: /a }
  - id: TS-h5-mobile-booking-unit-AC-902
    name: 外部B
    testData: { method: POST, path: /b }
`);
    const r = loadExternalCases(root, f, undefined, ITERATION);
    expect(r.cases).toHaveLength(2);
    expect(r.cases[1].testData.method).toBe('POST');
  });

  it('撞项目内 ID：拒绝（项目内全局唯一）', () => {
    writeMatrix('h5-mobile', 'booking');
    registerGlobalCase('TS-h5-mobile-booking-unit-AC-900');
    const f = writeCaseFile('case.yaml', VALID_CASE);
    expect(() => loadExternalCases(root, f, undefined, ITERATION)).toThrow(/已被项目内套件占用/);
  });

  it('文件内 ID 重复：拒绝', () => {
    const f = writeCaseFile('dup.yaml', `cases:
  - id: TS-h5-mobile-booking-unit-AC-901
    name: A
    testData: { method: GET, path: /a }
  - id: TS-h5-mobile-booking-unit-AC-901
    name: B
    testData: { method: GET, path: /b }
`);
    expect(() => loadExternalCases(root, f, undefined, ITERATION)).toThrow(/文件内 ID 重复/);
  });

  it('缺 testData.method/path：拒绝（HTTP 直跑必需）', () => {
    const f = writeCaseFile('nodata.yaml', `id: TS-h5-mobile-booking-unit-AC-902
name: 无测试数据
`);
    expect(() => loadExternalCases(root, f, undefined, ITERATION)).toThrow(/testData\.method\/path/);
  });

  it('--platform 显式覆盖 ID 中的端', () => {
    const f = writeCaseFile('case.yaml', VALID_CASE);
    const r = loadExternalCases(root, f, 'admin-web', ITERATION);
    expect(r.platform).toBe('admin-web');
    expect(r.cases[0].platform).toBe('admin-web');
  });

  it('api 类型 EP 后缀：端/单元提取 + dbCheck/dependsOn 透传（v0.8.0+）', () => {
    writeMatrix('booking-service', 'booking');
    const f = writeCaseFile('api.yaml', `id: TS-booking-service-booking-api-EP-001
name: 创建预订
type: api
testData:
  method: POST
  path: /api/bookings
  expectStatus: 200
dependsOn: ['TS-booking-service-booking-api-EP-000']
dbCheck:
  query: SELECT status FROM bookings WHERE id = ?
  exec: "printf 'CONFIRMED\\n'"
`);
    const r = loadExternalCases(root, f, undefined, ITERATION);
    expect(r.platform).toBe('booking-service');
    expect(r.unit).toBe('booking');
    expect(r.cases[0].dependsOn).toEqual(['TS-booking-service-booking-api-EP-000']);
    expect(r.cases[0].dbCheck?.query).toContain('SELECT status');
  });
});
