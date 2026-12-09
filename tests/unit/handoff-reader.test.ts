import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { readHandoffManifest } from '../../src/core/handoff-reader';

/** 与 SpecCore renderHandoffMd 输出逐字对齐的样例清单 */
function buildManifest(opts: {
  mode?: 'reference' | 'copy';
  extraSpecRow?: string;
  pending?: string[];
  /** v0.5.1+: 头部元信息「SpecTest 工作区」值（undefined=不注入该字段） */
  spectestDir?: string;
  /** v0.5.1+: 部署状态（undefined=未部署块） */
  deploy?: { env: string; time: string; platforms: { name: string; type: string; branch: string; commit: string }[] };
  /** v0.5.1+: 目标测试环境（undefined=未锚定） */
  testEnv?: string;
} = {}): string {
  const extraRow = opts.extraSpecRow ?? '';
  const spectestMeta = opts.spectestDir !== undefined ? `  |  SpecTest 工作区: ${opts.spectestDir}` : '';
  const deployBlock = opts.deploy
    ? [
        `> ✅ 部署已就绪: env \`${opts.deploy.env}\` | 部署时间: ${opts.deploy.time}`,
        '> 各端部署版本（可核对「测的代码 = 部署的代码」）：',
        '>',
        '> | 端 | 类型 | 分支 | commit |',
        '> |:---|:---|:---|:---|',
        ...opts.deploy.platforms.map((p) => `> | ${p.name} | ${p.type} | ${p.branch} | ${p.commit} |`),
      ]
    : [
        '> ⚠️ 未发现部署记录（`.speccore/local/deploy-manifest.json` 缺失）。',
        '> 契约测试（真 HTTP 打 base_url）依赖已部署服务：请先 `speccore deploy --env <env>` 后重跑 `speccore done` 刷新清单。',
        '> 纯框架测试（调度项目自带 vitest/pytest/playwright 等）不依赖部署，可跳过此检查。',
      ];
  const envAnchor = `SpecTest 执行环境已锚定: \`--env ${opts.testEnv ?? '<env>'}\`${opts.testEnv ? '' : '（环境按实际）'}；账号明文按 \`\${ENV_VAR}\` 引用从环境变量获取。`;
  const pendingLines = (opts.pending ?? ['Task-001 无任何端级规格目录（analyze 未落盘端级 SPEC）'])
    .map((p) => `- [ ] ${p}`)
    .join('\n');
  return [
    '# 测试交接清单 — Q1',
    '',
    `> 生成时间: 2026-12-08 10:00:00  |  来源版本: v8.3.404  |  生成工具: speccore  |  交接模式: ${opts.mode ?? 'reference'}（${opts.mode === 'copy' ? '已复制交付物' : '路径引用'}）${spectestMeta}`,
    `> 部署状态: ${opts.deploy ? `已就绪(${opts.deploy.env})` : '未部署'}${opts.testEnv ? `  |  目标测试环境: ${opts.testEnv}` : ''}`,
    '',
    '> 本清单由 SpecCore 开发流水线收尾时确定性生成，供 SpecTest gen 阶段直接读取——',
    '',
    '## 一、交付物清单',
    '',
    '### 1.1 需求与人员归属',
    '',
    '| 单元 | 需求切片 | 端覆盖矩阵 | 单元需求 | 人员归属 |',
    '|:---|:---|:---|:---|:---|',
    '| 预订管理 | [`010-requirements/features/admin-web-01-yuding/SOURCE.md`](010-requirements/features/admin-web-01-yuding/SOURCE.md) | — | — | [`STAFFING.md`](STAFFING.md) |',
    '',
    '### 1.2 用例规格与元素标识',
    '',
    '| 单元 | 端 | 用例规格 TEST.md | 元素标识 UI_SPEC.md |',
    '|:---|:---|:---|:---|',
    '| 预订管理 | admin-web | [`020-specs/admin-web-01-yuding/admin-web/TEST.md`](020-specs/admin-web-01-yuding/admin-web/TEST.md) | [`020-specs/admin-web-01-yuding/admin-web/UI_SPEC.md`](020-specs/admin-web-01-yuding/admin-web/UI_SPEC.md) |',
    '| 预订管理 | booking-service | [`020-specs/admin-web-01-yuding/booking-service/TEST.md`](020-specs/admin-web-01-yuding/booking-service/TEST.md) | — |',
    extraRow,
    '',
    '## 二、用例执行状态（TC-XXX 核对闸）',
    '',
    '| 子任务 | 端 | 任务状态 | 核对 | 用例 | ✅ | ❌ | ⚠️ |',
    '|:---|:---|:---|:---|:---:|:---:|:---:|:---:|',
    '| Task-001 | admin-web | done | 已核对 | 5 | 4 | 1 | 0 |',
    '| Task-002 | booking-service | done | 未核对 | 3 | 3 | 0 | 0 |',
    '',
    '## 三、部署环境',
    '',
    ...deployBlock,
    '测试执行地址与账号以环境配置为权威源：`.speccore/environments/{env}.yaml` 的 `tests.base_urls` / `tests.accounts`。',
    envAnchor,
    '',
    '## 四、待补充清单（pending_fixes）',
    '',
    '> 铁律「报缺不脑补」：以下事实源缺失或劣质，SpecTest 不应拿空规格编用例。',
    '',
    pendingLines,
    '- [x] 已修复项（勾选不应入列）',
    '',
    '## 五、SpecTest 接棒指引',
    '',
    '```bash',
    'spectest gen --handoff Iteration-Q1/TEST_HANDOFF.md',
    '```',
    '',
  ].join('\n');
}

const tmpRoot = path.join(os.tmpdir(), `spectest-handoff-test-${Date.now()}`);
const manifestPath = path.join(tmpRoot, 'TEST_HANDOFF.md');

beforeAll(() => {
  fs.ensureDirSync(tmpRoot);
});

afterAll(() => {
  fs.removeSync(tmpRoot);
});

describe('readHandoffManifest 五节解析', () => {
  it('reference 模式：期次/版本戳/规格对/执行状态/pending 全量解析', () => {
    fs.writeFileSync(manifestPath, buildManifest(), 'utf-8');
    const parsed = readHandoffManifest(manifestPath);

    expect(parsed.iteration).toBe('Q1');
    expect(parsed.mode).toBe('reference');
    expect(parsed.versionStamp).toBe('v8.3.404');
    expect(parsed.manifestDir).toBe(tmpRoot);

    // 1.2 表：两对 (单元目录, 端)，UI_SPEC 有无正确区分
    expect(parsed.specPairs).toHaveLength(2);
    const admin = parsed.specPairs.find((p) => p.platform === 'admin-web')!;
    expect(admin.unitDir).toBe('admin-web-01-yuding');
    expect(admin.testRelPath).toBe('020-specs/admin-web-01-yuding/admin-web/TEST.md');
    expect(admin.uiSpecRelPath).toBe('020-specs/admin-web-01-yuding/admin-web/UI_SPEC.md');
    const service = parsed.specPairs.find((p) => p.platform === 'booking-service')!;
    expect(service.uiSpecRelPath).toBeNull();

    // 二节：核对/未核对 + 数字解析
    expect(parsed.caseRows).toHaveLength(2);
    const row1 = parsed.caseRows[0];
    expect(row1.taskId).toBe('Task-001');
    expect(row1.reviewed).toBe(true);
    expect(row1.fail).toBe(1);
    expect(row1.pass).toBe(4);
    expect(parsed.caseRows[1].reviewed).toBe(false);

    // 四节：未勾选入列，[x] 已解决不入列
    expect(parsed.pendingFixes).toEqual(['Task-001 无任何端级规格目录（analyze 未落盘端级 SPEC）']);

    // 无 TEST.md 缺口的行不存在
    expect(parsed.missingSpecs).toHaveLength(0);
  });

  it('copy 模式识别 + 1.2 表 TEST.md 为 — 的行进 missingSpecs（报缺不脑补）', () => {
    fs.writeFileSync(
      manifestPath,
      buildManifest({
        mode: 'copy',
        extraSpecRow: '| 预订管理 | h5-mobile | — | — |',
      }),
      'utf-8'
    );
    const parsed = readHandoffManifest(manifestPath);

    expect(parsed.mode).toBe('copy');
    expect(parsed.missingSpecs).toEqual([{ unitDir: '预订管理', platform: 'h5-mobile' }]);
    // missingSpecs 行不进 specPairs
    expect(parsed.specPairs.some((p) => p.platform === 'h5-mobile')).toBe(false);
  });

  it('pending 为空：四节「（无——」视为无待补充项', () => {
    const lines = buildManifest({ pending: [] }).split('\n');
    const idx = lines.findIndex((l) => /^## 四、待补充清单/.test(l));
    lines[idx + 1] = '（无——事实源完整，可直接交付 SpecTest）';
    fs.writeFileSync(manifestPath, lines.join('\n'), 'utf-8');

    const parsed = readHandoffManifest(manifestPath);
    expect(parsed.pendingFixes).toHaveLength(0);
  });

  it('v0.5.1: 头部元信息带 SpecTest 工作区 → 解析为绝对路径', () => {
    fs.writeFileSync(
      manifestPath,
      buildManifest({ spectestDir: '/workspace/order-system-test' }),
      'utf-8'
    );
    const parsed = readHandoffManifest(manifestPath);
    expect(parsed.spectestDir).toBe('/workspace/order-system-test');
  });

  it('v0.5.1: 头部元信息「未定位」→ spectestDir 为 null', () => {
    fs.writeFileSync(manifestPath, buildManifest({ spectestDir: '未定位' }), 'utf-8');
    const parsed = readHandoffManifest(manifestPath);
    expect(parsed.spectestDir).toBeNull();
  });

  it('v0.5.1: 头部无工作区字段（旧版清单）→ spectestDir 为 null', () => {
    fs.writeFileSync(manifestPath, buildManifest(), 'utf-8');
    const parsed = readHandoffManifest(manifestPath);
    expect(parsed.spectestDir).toBeNull();
  });

  it('v0.5.1: 第三节部署已就绪 → deploy 解析（env/time/各端 commit）+ testEnv 锚定', () => {
    fs.writeFileSync(
      manifestPath,
      buildManifest({
        deploy: {
          env: 'staging',
          time: '2026-12-08T10:00:00.000Z',
          platforms: [
            { name: 'admin-web', type: 'static', branch: 'staging', commit: 'abc123' },
            { name: 'booking-service', type: 'docker', branch: 'staging', commit: 'def456' },
          ],
        },
        testEnv: 'staging',
      }),
      'utf-8'
    );
    const parsed = readHandoffManifest(manifestPath);
    expect(parsed.deploy?.env).toBe('staging');
    expect(parsed.deploy?.time).toBe('2026-12-08T10:00:00.000Z');
    expect(parsed.deploy?.platforms).toHaveLength(2);
    expect(parsed.deploy?.platforms[0].commit).toBe('abc123');
    expect(parsed.testEnv).toBe('staging');
  });

  it('v0.5.1: 未部署清单 → deploy 为 null、testEnv 为 null（报缺不脑补）', () => {
    fs.writeFileSync(manifestPath, buildManifest(), 'utf-8');
    const parsed = readHandoffManifest(manifestPath);
    expect(parsed.deploy).toBeNull();
    expect(parsed.testEnv).toBeNull();
  });

  it('v0.5.1: 头部「目标测试环境」声明优先于三节锚定', () => {
    fs.writeFileSync(
      manifestPath,
      buildManifest({
        deploy: { env: 'staging', time: '2026-12-08T10:00:00.000Z', platforms: [] },
        testEnv: 'uat',
      }),
      'utf-8'
    );
    const parsed = readHandoffManifest(manifestPath);
    expect(parsed.deploy?.env).toBe('staging');
    expect(parsed.testEnv).toBe('uat');
  });
});

describe('readHandoffManifest 门卫（解析失败如实报错）', () => {
  it('清单文件不存在 → 抛错（含 SpecCore 侧修复指引）', () => {
    expect(() => readHandoffManifest(path.join(tmpRoot, 'NOPE.md')))
      .toThrowError(/交接清单不存在/);
  });

  it('非交接清单（标题缺失）→ 抛错', () => {
    const bad = path.join(tmpRoot, 'BAD.md');
    fs.writeFileSync(bad, '# 普通文档\n\n不是交接清单\n', 'utf-8');
    expect(() => readHandoffManifest(bad)).toThrowError(/不是 SpecCore 测试交接清单/);
  });
});
