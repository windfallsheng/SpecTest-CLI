import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import {
  collectDocsFacts,
  buildDoc,
  checkDocsFilled,
  getDocsDir,
  DOC_PARTS,
} from '../../src/core/docs-gen.js';

/**
 * v0.9.0+ docs 基线测试文档集引擎：
 * 事实提取（端/类型/依赖/表名/extract 变量）+ SMOKE_SET 确定性 + AI_FILL 区与 apply 校验
 */

const NOW = '2026-09-28T10:00:00.000Z';

function writeCase(
  casesDir: string, caseId: string, priority: string, extraYaml: string
): void {
  fs.writeFileSync(
    path.join(casesDir, `${caseId}.yaml`),
    `id: ${caseId}
name: "用例 ${caseId}"
type: api
status: draft
priority: ${priority}
scenario: happy
suiteId: TS-booking-service-api-contract-api
relatedAC: [AC-001]
preconditions: []
steps:
  - step: 1
    action: 发送请求
    expected: 返回 200
testData:
  method: GET
  path: /api/ping
  expectStatus: 200
  extract:
    bookingId: "$.data.id"
tags: [api]
createdAt: ${NOW}
updatedAt: ${NOW}
${extraYaml}`,
    'utf-8'
  );
}

function setupProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-docs-'));
  const suites = path.join(
    root, '.spectest', 'GLOBAL', 'cases', 'booking-service', 'booking',
    'suites', 'TS-booking-service-booking-api'
  );
  fs.ensureDirSync(path.join(suites, 'cases'));
  fs.writeFileSync(
    path.join(suites, 'SUITE.yaml'),
    `id: TS-booking-service-booking-api
name: booking API 契约
platform: booking-service
unit: booking
type: api
`,
    'utf-8'
  );
  const casesDir = path.join(suites, 'cases');
  writeCase(casesDir, 'TS-booking-service-booking-api-EP-001', 'high', '');
  writeCase(
    casesDir, 'TS-booking-service-booking-api-EP-002', 'medium',
    `dependsOn: [TS-booking-service-booking-api-EP-001]
dbCheck:
  query: "SELECT status FROM orders WHERE id = ?"
  params: ["{{bookingId}}"]
`
  );
  // 前端端（跨端依赖线索）
  const h5Suites = path.join(
    root, '.spectest', 'GLOBAL', 'cases', 'h5-mobile', 'booking',
    'suites', 'TS-h5-mobile-booking-e2e'
  );
  fs.ensureDirSync(path.join(h5Suites, 'cases'));
  fs.writeFileSync(
    path.join(h5Suites, 'SUITE.yaml'),
    `id: TS-h5-mobile-booking-e2e
name: booking 端到端
platform: h5-mobile
unit: booking
type: e2e
`,
    'utf-8'
  );
  writeCase(
    path.join(h5Suites, 'cases'), 'TS-h5-mobile-booking-e2e-AC-001', 'high',
    `dependsOn: [TS-booking-service-booking-api-EP-001]`
  );
  // fixtures + environments
  fs.ensureDirSync(path.join(root, '.spectest', 'fixtures', 'users'));
  fs.ensureDirSync(path.join(root, '.spectest', 'environments'));
  fs.writeFileSync(path.join(root, '.spectest', 'fixtures', 'users', 'admin.yaml'), 'user: admin\n', 'utf-8');
  fs.writeFileSync(path.join(root, '.spectest', 'fixtures', 'seed.sql'), '-- seed\n', 'utf-8');
  fs.writeFileSync(path.join(root, '.spectest', 'environments', 'test.yaml'), 'baseUrl: http://localhost:8080\n', 'utf-8');
  fs.writeFileSync(path.join(root, '.spectest', 'environments', 'sit.yaml'), 'baseUrl: http://sit:8080\n', 'utf-8');
  return root;
}

describe('collectDocsFacts：资产事实提取', () => {
  it('端/类型/用例/P0/依赖/表名/extract/fixtures/环境全量提取', () => {
    const root = setupProject();
    const facts = collectDocsFacts(root);

    expect(facts.coveredPlatforms.sort()).toEqual(['booking-service', 'h5-mobile']);
    expect(facts.suites).toHaveLength(2);
    expect(facts.cases).toHaveLength(3);
    expect(facts.highCases).toHaveLength(2);

    // 跨端依赖：h5 用例依赖 booking-service 用例
    expect(facts.crossDeps).toHaveLength(1);
    expect(facts.crossDeps[0]).toMatchObject({
      caseId: 'TS-h5-mobile-booking-e2e-AC-001',
      fromPlatform: 'h5-mobile',
      toCaseId: 'TS-booking-service-booking-api-EP-001',
      toPlatform: 'booking-service',
    });

    // dbCheck 表名 + extract 变量
    expect(facts.dbCheckQueries).toHaveLength(1);
    expect(facts.extractVars).toEqual(['bookingId']);

    // fixtures（递归相对路径）+ environments（去后缀）
    expect(facts.fixtures.sort()).toEqual(['seed.sql', 'users/admin.yaml']);
    expect(facts.environments.sort()).toEqual(['sit', 'test']);
  });

  it('空工作区不抛错（全空事实）', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-docs-empty-'));
    const facts = collectDocsFacts(root);
    expect(facts.cases).toEqual([]);
    expect(facts.highCases).toEqual([]);
    expect(facts.platforms).toEqual([]);
  });

  it('独立工作区 + config.yaml 项目级关联：端列表零猜测定位（v0.9.2+）', () => {
    const root = setupProject();
    // 独立 SpecCore 项目（与工作区完全分离，不在近旁）
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-linked-proj-'));
    fs.ensureDirSync(path.join(proj, '.speccore'));
    fs.writeFileSync(
      path.join(proj, '.speccore', 'PROJECT.yaml'),
      'platforms:\n  - name: booking-service\n    type: backend\n  - name: h5-mobile\n    type: frontend\n  - name: admin-web\n    type: frontend\n',
      'utf-8'
    );
    // 项目级关联（init --register 双写之二）
    fs.writeFileSync(
      path.join(root, '.spectest', 'config.yaml'),
      yaml.dump({ project: { specCoreDir: proj } }),
      'utf-8'
    );
    const facts = collectDocsFacts(root);
    expect(facts.platforms.sort()).toEqual(['admin-web', 'booking-service', 'h5-mobile']);
    expect(facts.uncoveredPlatforms).toEqual(['admin-web']);
  });
});

describe('buildDoc：文档生成', () => {
  it('smoke：P0 汇总按端分组，无 AI_FILL 区', () => {
    const root = setupProject();
    const md = buildDoc('smoke', collectDocsFacts(root));

    expect(md).toContain('P0 用例：**2** 条（全量 3 条）');
    expect(md).toContain('### booking-service（1 条）');
    expect(md).toContain('### h5-mobile（1 条）');
    expect(md).toContain('TS-booking-service-booking-api-EP-001');
    expect(md).not.toContain('EP-002'); // medium 不进冒烟集
    expect(md).not.toContain('AI_FILL');
    expect(md).not.toContain('> TODO');
  });

  it('smoke：零 P0 时给回填提示不崩', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spectest-docs-nohigh-'));
    const md = buildDoc('smoke', collectDocsFacts(root));
    expect(md).toContain('P0 用例：**0** 条');
    expect(md).toContain('回填 P0 标记');
  });

  it('strategy：事实注入（端清单/类型分布/套件表）+ AI_FILL 待填区', () => {
    const root = setupProject();
    const md = buildDoc('strategy', collectDocsFacts(root));

    expect(md).toContain('| `booking-service` | ✅ 已生成 |');
    expect(md).toContain('| `api` | 2 |');
    expect(md).toContain('| `e2e` | 1 |');
    expect(md).toContain('TS-booking-service-booking-api');
    expect(md).toContain('<!-- AI_FILL:strategy:START -->');
    expect(md).toContain('> TODO');
    expect(md).toContain('优先级判定标准');
  });

  it('flows：跨端依赖线索表注入', () => {
    const root = setupProject();
    const md = buildDoc('flows', collectDocsFacts(root));
    expect(md).toContain('### 跨端依赖线索（dependsOn 提取）');
    expect(md).toContain('| `TS-h5-mobile-booking-e2e-AC-001` | h5-mobile |');
  });

  it('nfr：非功能用例统计', () => {
    const root = setupProject();
    const md = buildDoc('nfr', collectDocsFacts(root));
    expect(md).toContain('| performance | 0 |');
    expect(md).toContain('| security | 0 |');
    expect(md).toContain('<!-- AI_FILL:nfr:START -->');
  });

  it('data：环境/fixtures/表名/extract 变量事实注入', () => {
    const root = setupProject();
    const md = buildDoc('data', collectDocsFacts(root));

    expect(md).toContain('- `test`（environments/test.yaml）');
    expect(md).toContain('- `seed.sql`');
    expect(md).toContain('- `orders`'); // dbCheck query 表名提取
    expect(md).toContain('- `{{bookingId}}`');
  });
});

describe('checkDocsFilled：apply 校验', () => {
  it('初始骨架全部待填（smoke 除外）→ pending 4 份', () => {
    const root = setupProject();
    const docsDir = getDocsDir(root);
    fs.ensureDirSync(docsDir);
    const facts = collectDocsFacts(root);
    for (const p of DOC_PARTS) {
      fs.writeFileSync(path.join(docsDir, p.file), buildDoc(p.id, facts), 'utf-8');
    }

    const result = checkDocsFilled(root, DOC_PARTS);
    expect(result.pending).toEqual(['STRATEGY.md', 'FLOW_MAP.md', 'NFR_BASELINE.md', 'DATA_DEPENDENCY.md']);
    expect(result.checked.find((c) => c.file === 'SMOKE_SET.md')?.filled).toBe(true);
  });

  it('清除 TODO 占位后 → filled；单份缺失 → pending 含缺失', () => {
    const root = setupProject();
    const docsDir = getDocsDir(root);
    fs.ensureDirSync(docsDir);
    const facts = collectDocsFacts(root);
    for (const p of DOC_PARTS) {
      fs.writeFileSync(path.join(docsDir, p.file), buildDoc(p.id, facts), 'utf-8');
    }
    // 填写 strategy：清除 TODO 占位
    const strategyPath = path.join(docsDir, 'STRATEGY.md');
    fs.writeFileSync(strategyPath, fs.readFileSync(strategyPath, 'utf-8').replace(/> TODO（AI 接力填写）/, '## 分层边界\n前端 e2e 覆盖核心业务闭环'), 'utf-8');

    const result = checkDocsFilled(root, DOC_PARTS);
    expect(result.pending).toEqual(['FLOW_MAP.md', 'NFR_BASELINE.md', 'DATA_DEPENDENCY.md']);
    expect(result.checked.find((c) => c.file === 'STRATEGY.md')?.filled).toBe(true);
  });
});
