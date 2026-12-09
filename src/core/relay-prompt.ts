import path from 'path';
import fs from 'fs-extra';
import yaml from 'js-yaml';
import type { SkeletonResult, PreparedSuite } from './suite-skeleton.js';
import type { WhiteboxScanResult } from './code-scan.js';

/**
 * AI 接力 prompt 组装 —— 铁律「AI 接力协议」
 *
 * 输出 `[SPECTEST_PROMPT]` 标记 + 完整生成指令，命令层设置 exitCode 10。
 * 端专属模板：src/templates/prompts/{端名}.md，未知端 fallback common.md。
 */

const PROMPTS_DIR = path.join(__dirname, '..', 'templates', 'prompts');

const SCENARIO_LABEL: Record<string, string> = {
  happy: '正向',
  error: '异常',
  edge: '边缘',
  boundary: '边界',
};

/** 白盒线索类别中文标签（L2 --code-dir） */
const CATEGORY_LABEL: Record<string, string> = {
  branch: '分支',
  exception: '异常',
  boundary: '边界',
  todo: '遗留标记',
  compat: '兼容',
  flag: '开关',
  retry: '重试',
  lock: '并发锁',
};

/** 前端端名单：这些端的 UI 用例需同步产出 playwright 视觉回归测试 */
const FRONTEND_PLATFORMS = new Set(['h5-mobile', 'admin-web', 'app', 'miniapp']);

/** gen --handoff 交接上下文（源自 SpecCore TEST_HANDOFF.md 二节执行状态） */
export interface HandoffRelayContext {
  mode: 'reference' | 'copy';
  /** 交接清单绝对路径（回写命令复用：copy 模式下 apply 必须回指清单定位 specDir） */
  handoffPath: string;
  /** ❌>0 的失败任务行——生成回归验证用例重点 */
  failedRows: { taskId: string; platform: string; fail: number; pass: number; total: number }[];
  /** 未核对任务行——生成用例时同步补齐执行事实 */
  unreviewedRows: { taskId: string; platform: string }[];
}

/**
 * 生成接力 prompt（骨架 → 宿主 AI）
 */
export function buildGenRelayPrompt(
  projectRoot: string, iteration: string, result: SkeletonResult, handoff?: HandoffRelayContext,
  whitebox?: WhiteboxScanResult
): string {
  const lines: string[] = [];

  lines.push('[SPECTEST_PROMPT]');
  lines.push('');
  lines.push(`你是 SpecTest 测试用例生成专家，为期次「${iteration}」的骨架套件填充专业测试用例。`);
  lines.push('');

  // ── 规格缺口警示（报缺不脑补）──
  if (result.specGaps.length > 0) {
    lines.push('## ⚠️ 规格缺口（禁止为其脑补用例）');
    lines.push('');
    for (const g of result.specGaps) {
      lines.push(`- \`${g.platform}/${g.unit}\` — ${g.reason}`);
    }
    lines.push('');
  }

  // ── 交接上下文（gen --handoff：SpecCore 用例执行状态回流）──
  if (handoff) {
    lines.push(...buildHandoffBlock(handoff));
  }

  // ── 白盒扫描清单（v0.7.0+ L2：--code-dir 源码线索，跨套件全局节）──
  if (whitebox && whitebox.findings.length > 0) {
    lines.push(`## 白盒扫描清单（--code-dir ${whitebox.dir}）`);
    lines.push('');
    lines.push(`扫描 ${whitebox.filesScanned} 个源码文件，发现 ${whitebox.findings.length} 处非常规路径线索：`);
    lines.push('');
    lines.push('| 类别 | 文件:行 | 线索 |');
    lines.push('| :--- | :--- | :--- |');
    for (const f of whitebox.findings) {
      lines.push(`| ${CATEGORY_LABEL[f.category] ?? f.category} | ${f.file}:${f.line} | ${f.snippet.replace(/\|/g, '\\|')} |`);
    }
    lines.push('');
    lines.push('请为上述线索设计针对性用例（tags 加 `whitebox`；与 AC 场景重合的锚定对应 AC，纯白盒缺陷场景关联最接近的 AC）。');
    lines.push('');
  }

  // ── 骨架清单 ──
  lines.push(`## 骨架套件清单（${result.prepared.length} 个）`);
  lines.push('');
  for (const p of result.prepared) {
    const changedTag = p.acChanged ? '（⚠️ AC 已变化，需重新生成）' : '';
    lines.push(`- \`${p.suiteId}\` | ${p.platform} | ${p.unit} | AC×${p.acCount} | 已有用例×${p.existingCaseCount}${changedTag}`);
  }
  lines.push('');

  // ── 每个套件的 AC 清单 + 端专属要求 ──
  for (const p of result.prepared) {
    lines.push(...buildSuiteBlock(p, iteration, result.specCoreRoot));
  }

  // ── 通用输出契约 ──
  lines.push('## 输出契约');
  lines.push('');
  lines.push('1. 每个用例写入 `{suiteDir}/cases/{用例ID}.yaml`（YAML 格式，UTF-8）');
  lines.push('2. 用例 ID：`TS-{端}-{单元slug}-{类型}-{AC编号}`，必须锚定 AC（一个用例可关联多个 AC）');
  lines.push('3. 每条 AC 至少 1 条用例；happy/error/boundary/edge 四象限按 AC 场景全覆盖');
  lines.push('4. `relatedAC` 填 AC 编号列表（如 `["AC-001", "AC-003"]`），禁止填描述文本');
  lines.push('5. `steps` 四段齐全：前置准备 / 执行操作 / 数据构造 / 断言验证，每条含 action + expected');
  lines.push('6. 用例结构字段（必填）：id / name / type / status(draft) / priority / scenario / suiteId / relatedAC / preconditions / steps / tags / createdAt / updatedAt');
  lines.push('7. 端专属字段按各端模板要求填写（如 h5 填 selector/viewport，backend 填 idempotency/transactionBoundary）');
  lines.push('8. 前端端 UI 用例的视觉回归测试随用例同步生成（见各套件「视觉回归要求」节）');
  lines.push('9. 未配置视觉模型时，视觉回归仍生成并执行（像素比对由 playwright 完成），仅基线确认/失败分析需人工或 visual-review');
  lines.push('10. 源码结合（v0.7.0+）：结合 TECH.md 与工程源码实现，补充非常规/异常场景用例（tags 加 `whitebox`；正常 AC 场景不加该标签）');
  lines.push('');
  lines.push(`## 完成后回写与执行（全链）`);
  lines.push('');
  lines.push(`\`\`\`bash`);
  if (handoff) {
  lines.push(`spectest gen -i ${iteration} --apply --handoff ${handoff.handoffPath}`);
} else {
  lines.push(`spectest gen -i ${iteration} --apply`);
}
  lines.push(`spectest run -i ${iteration} --pipeline   # 三层链全自动（静态验证 → 契约 → 宿主框架）`);
  lines.push(`spectest gate -i ${iteration}              # 八项门禁硬结论`);
  lines.push(`\`\`\``);
  lines.push('');
  lines.push(`apply 会 zod 校验 → 登记追溯矩阵 → 重建索引 → 报告骨架完成度（空 AC 继续接力补齐）。`);
  lines.push(`回写完成后默认继续跑 \`run --pipeline\` 与 \`gate\`，拿到门禁结论后向用户汇报——「一句话跑完全程」，无需逐条追问。`);

  return lines.join('\n');
}

/** 交接上下文节：失败任务回归重点 + 核对缺口 + 交接模式提示 */
function buildHandoffBlock(handoff: HandoffRelayContext): string[] {
  const lines: string[] = [];
  lines.push('## 🔁 交接上下文（源自 SpecCore TEST_HANDOFF.md）');
  lines.push('');
  lines.push(`交接模式：\`${handoff.mode}\`${handoff.mode === 'copy' ? '（交付物已复制，Spec 源以清单所在目录为基准）' : '（路径引用，Spec 源位于 SpecCore 迭代目录）'}。`);
  lines.push('');

  if (handoff.failedRows.length > 0) {
    lines.push('### 回归重点：以下任务的用例执行存在 ❌ 失败');
    lines.push('');
    lines.push('| 子任务 | 端 | ✅ 通过 | ❌ 失败 |');
    lines.push('| :--- | :--- | :---: | :---: |');
    for (const r of handoff.failedRows) {
      lines.push(`| ${r.taskId} | ${r.platform} | ${r.pass} | ${r.fail} |`);
    }
    lines.push('');
    lines.push('涉及上述端的用例，请为失败场景额外生成验证/回归用例（覆盖失败数据构造与恢复路径），并在 tags 中加 `regression` 标记。');
    lines.push('');
  }

  if (handoff.unreviewedRows.length > 0) {
    lines.push('### 核对缺口：以下任务用例执行状态未核对');
    lines.push('');
    for (const r of handoff.unreviewedRows) {
      lines.push(`- \`${r.taskId}\`（${r.platform}）— SpecCore 侧未完成 TC-XXX 核对，生成用例时请勿臆造执行结果`);
    }
    lines.push('');
  }

  return lines;
}

function buildSuiteBlock(p: PreparedSuite, iteration: string, specCoreRoot: string | null): string[] {
  const lines: string[] = [];
  lines.push(`## 套件 \`${p.suiteId}\``);
  lines.push('');
  lines.push(`- 端：\`${p.platform}\`　单元：\`${p.unit}\`　类型：\`${p.testType}\``);
  if (p.owner) {
    lines.push(`- 负责人：\`${p.owner}\`（源自 SpecCore 任务分配/STAFFING，请以该负责人视角设计用例）`);
  } else {
    lines.push('- 负责人：未登记（SpecCore 030-tasks owner / STAFFING.md 均未分配；生成后可在 SUITE.yaml 手动补 owner）');
  }
  lines.push(`- Spec 源：\`${p.specPath}\`（AC 全文以该文件为准，以下为解析摘要）`);
  lines.push(`- 输出目录：\`${p.suiteDir}/cases/\``);
  lines.push('');
  lines.push('### AC 清单');
  lines.push('');
  lines.push('| AC | 场景 | 优先级 | 描述 |');
  lines.push('| :--- | :--- | :--- | :--- |');
  for (const ac of p.acs) {
    const desc = ac.description.replace(/\|/g, '\\|').slice(0, 120);
    lines.push(`| ${ac.id} | ${SCENARIO_LABEL[ac.scenario] ?? ac.scenario} | ${ac.priority} | ${desc} |`);
  }
  lines.push('');

  // v0.7.0+（L1）：技术规格（TECH.md）全文喂给 AI——针对性用例的事实源
  if (p.techMdPath && fs.existsSync(p.techMdPath)) {
    const tech = fs.readFileSync(p.techMdPath, 'utf-8').trim();
    lines.push('### 技术规格（TECH.md）');
    lines.push('');
    lines.push('```');
    lines.push(tech.length > 3000 ? tech.slice(0, 3000) + '\n…（超出 3000 字符已截断，全文见原文件）' : tech);
    lines.push('```');
    lines.push('');
  }

  // v0.7.0+（L1）：源码结合提示——白盒补充非常规场景（路径源自 .speccore/PROJECT.yaml code_path）
  const codePath = specCoreRoot ? resolvePlatformCodePath(specCoreRoot, p.platform) : null;
  if (codePath) {
    lines.push('### 源码结合（白盒补充）');
    lines.push('');
    lines.push(`- 工程源码路径：\`${codePath}\`（源自 .speccore/PROJECT.yaml code_path）`);
    lines.push('- 请阅读该目录下与本单元相关的实现，补充需求视角之外的非常规场景用例：异常分支、边界判断、兼容逻辑、隐藏开关、越权路径、并发与重试');
    lines.push('- 白盒补充用例同样锚定 AC（relatedAC 填最接近的 AC 编号）；纯白盒发现的缺陷场景在 tags 中加 `whitebox`');
    lines.push('');
  }

  // 端专属模板
  const platformPrompt = loadPlatformPrompt(p.platform);
  if (platformPrompt) {
    lines.push('### 端专属要求');
    lines.push('');
    lines.push(platformPrompt);
    lines.push('');
  }

  // 前端端 UI 用例：同步产出 playwright 视觉回归测试
  if (FRONTEND_PLATFORMS.has(p.platform)) {
    lines.push('### 视觉回归要求（前端端必做）');
    lines.push('');
    lines.push('UI 用例（e2e 类型）须同步产出 playwright 视觉回归测试：');
    lines.push('1. 写入宿主项目测试目录（如 `tests/e2e/`），测试名携带幂等 caseId（如 `test("TS-h5-mobile-booking-e2e-AC-001 预订页视觉回归", ...)`）');
    lines.push('2. 关键页面/组件用 `expect(page).toHaveScreenshot()` 做像素级视觉回归断言');
    lines.push('3. 首次执行用 `npx playwright test --update-snapshots` 生成基线截图（基线存测试旁 `*-snapshots/` 目录）');
    lines.push('4. 基线确认：用 `spectest visual-review -i ${iteration} --image <基线截图> --question "<该截图是否符合 UI_SPEC 的页面描述>"` 交由视觉模型确认（未配置模型时如实报缺，人工确认基线）');
    lines.push('');
  }
  return lines;
}

/**
 * 端专属模板：templates/prompts/{端名}.md → fallback common.md
 */
export function loadPlatformPrompt(platform: string): string {
  const candidates = [path.join(PROMPTS_DIR, `${platform}.md`), path.join(PROMPTS_DIR, 'common.md')];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        return fs.readFileSync(c, 'utf-8').trim();
      } catch {
        return '';
      }
    }
  }
  return '';
}

/**
 * v0.7.0+（L1）：解析 SpecCore 项目根的 .speccore/PROJECT.yaml，
 * 取当前端名的 code_path 并拼绝对路径（目录存在才算数；任何异常返回 null 不阻断接力）。
 */
function resolvePlatformCodePath(specCoreRoot: string, platform: string): string | null {
  try {
    const pj = path.join(specCoreRoot, '.speccore', 'PROJECT.yaml');
    if (!fs.existsSync(pj)) return null;
    const doc = yaml.load(fs.readFileSync(pj, 'utf-8')) as { platforms?: { name?: string; code_path?: string }[] };
    const pf = doc?.platforms?.find((x) => x && x.name === platform);
    if (!pf?.code_path) return null;
    const abs = path.resolve(specCoreRoot, pf.code_path);
    return fs.existsSync(abs) ? abs : null;
  } catch {
    return null;
  }
}
