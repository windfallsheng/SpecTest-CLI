import { Spinner, logger } from '../utils/logger.js';
import { ensureProjectRoot } from '../core/context.js';
import {
  DOC_PARTS,
  collectDocsFacts,
  buildDoc,
  checkDocsFilled,
  getDocsDir,
  type DocsPartId,
} from '../core/docs-gen.js';
import path from 'path';
import fs from 'fs-extra';

export interface DocsOptions {
  iteration?: string;
  /** 逗号分隔的 part 过滤（strategy/flows/smoke/nfr/data），缺省全部 */
  parts?: string;
  /** AI 接力填写后的校验模式 */
  apply?: boolean;
  /** SpecTest 工作区目录（免 cd 执行） */
  projectDir?: string;
}

const PART_ALIASES: Record<string, DocsPartId> = {
  strategy: 'strategy',
  flows: 'flows',
  flow: 'flows',
  smoke: 'smoke',
  p0: 'smoke',
  nfr: 'nfr',
  data: 'data',
};

/**
 * 基线测试文档集生成（v0.9.0）
 *
 * 模式一（默认）：确定性提取（扫 GLOBAL/cases 用例资产 + fixtures + environments）
 *   → SMOKE_SET.md 直接落盘（纯确定性）
 *   → 其余四份落盘（⚙️ 事实注入 + ✍️ AI 填写区）→ [SPECTEST_PROMPT] → exitCode 10
 * 模式二（--apply）：校验 AI_FILL 区完成度（TODO 占位未清 = 待填），输出逐份状态。
 */
export async function docsCommand(options: DocsOptions): Promise<void> {
  const projectRoot = options.projectDir ? path.resolve(options.projectDir) : ensureProjectRoot();

  const parts = parseParts(options.parts);

  // ── 模式二：apply 校验 ──
  if (options.apply) {
    const result = checkDocsFilled(projectRoot, parts);
    displayApplyResult(result);
    if (result.pending.length > 0) {
      logger.info('请填写上述文档的 ✍️ AI 填写区后重新执行：');
      logger.info(`   spectest docs --apply${options.parts ? ` --parts ${options.parts}` : ''}`);
      process.exitCode = 10;
    } else {
      logger.success('✅ 基线文档集完成度 100%：全部文档已填写');
    }
    return;
  }

  // ── 模式一：确定性生成 + AI 接力 ──
  const spinner = new Spinner('正在提取资产事实（GLOBAL/cases + fixtures + environments）...');
  spinner.start();

  let facts;
  try {
    facts = collectDocsFacts(projectRoot);
    spinner.stop('');
  } catch (error) {
    spinner.fail(`资产提取失败：${error}`);
    process.exit(1);
  }

  const docsDir = getDocsDir(projectRoot);
  fs.ensureDirSync(docsDir);

  const written: string[] = [];
  const needAi: string[] = [];
  for (const part of parts) {
    const content = buildDoc(part.id, facts);
    fs.writeFileSync(path.join(docsDir, part.file), content, 'utf-8');
    written.push(part.file);
    if (!part.deterministic) needAi.push(part.file);
  }

  // 概览面板
  console.log('');
  console.log('┌──────────────────────────────────────────┐');
  console.log('│       📚 基线测试文档集骨架已落盘        │');
  console.log('├──────────────────────────────────────────┤');
  console.log(`│  资产事实  │  用例 ${String(facts.cases.length).padEnd(18)} │`);
  console.log(`│            │  P0 ${String(facts.highCases.length).padEnd(18)} │`);
  console.log(`│  端        │  ${String(facts.coveredPlatforms.length).padEnd(18)} │`);
  console.log('└──────────────────────────────────────────┘');
  console.log('');
  console.log(`📁 落盘目录：${docsDir}`);
  for (const w of written) console.log(`   - ${w}${needAi.includes(w) ? '（⏳ 待 AI 接力）' : '（✅ 确定性完成）'}`);
  console.log('');

  if (needAi.length === 0) {
    logger.success('✅ 所选文档均为确定性产物，无需 AI 接力');
    return;
  }

  // AI 接力 prompt
  process.stdout.write(`[SPECTEST_PROMPT]\n基线测试文档集已落盘，请逐份阅读「⚙️ 事实注入」节，按各文档「✍️ AI 填写区」内的撰写要点填写内容（清除 \`> TODO\` 占位）：\n`);
  for (const p of parts) {
    if (p.deterministic) continue;
    process.stdout.write(`- ${p.file}：${p.title}\n`);
  }
  process.stdout.write(`填写后执行 spectest docs --apply 校验完成度（exitCode 10 = 有文档待填）。\n[/SPECTEST_PROMPT]\n`);
  process.exitCode = 10;
}

function parseParts(input?: string): typeof DOC_PARTS {
  if (!input) return DOC_PARTS;
  const ids = input.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const parts = DOC_PARTS.filter((p) => ids.includes(p.id) || ids.some((x) => PART_ALIASES[x] === p.id));
  if (parts.length === 0) {
    logger.error(`未知 part：${input}（可选：strategy, flows, smoke, nfr, data）`);
    process.exit(1);
  }
  return parts;
}

function displayApplyResult(result: { checked: { file: string; title: string; filled: boolean }[]; pending: string[] }): void {
  console.log('');
  console.log('┌──────────────────────────────────────────┐');
  console.log('│       📚 基线文档集完成度校验            │');
  console.log('├──────────────────────────────────────────┤');
  for (const c of result.checked) {
    const mark = c.filled ? '✅' : '⏳';
    console.log(`│  ${mark} ${c.file.padEnd(20)} ${(c.filled ? '已填写' : '待填').padEnd(8)} │`);
  }
  console.log('└──────────────────────────────────────────┘');
  console.log('');
}
