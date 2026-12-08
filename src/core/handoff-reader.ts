import path from 'path';
import fs from 'fs-extra';

/**
 * SpecCore 交接清单解析器 —— gen --handoff 消费端
 *
 * TEST_HANDOFF.md（SpecCore done 收尾确定性生成）五节解析：
 *   一、交付物清单（1.2 用例规格表：单元 × 端 × TEST.md/UI_SPEC.md relPath）
 *   二、用例执行状态（TC-XXX 核对闸：任务 × 端 × ✅/❌/⚠️ 计数）
 *   三、部署环境（不解析，环境以 .speccore/environments 为权威）
 *   四、待补充清单（pending_fixes：- [ ] 项）
 *   五、SpecTest 接棒指引（不解析，本文档即为该指引的消费实现）
 *
 * 纪律（铁律「报缺不脑补」）：
 *   - pending_fixes 非空 → 命令层拒绝生成（先在 SpecCore 侧修复事实源）
 *   - 清单声明了 (单元, 端) 但无 TEST.md → 视为缺口，命令层报缺
 *   - 解析只认结构，不认内容猜测：格式不符即抛错
 */

/** 清单 1.2 表解析出的「单元 × 端」规格对 */
export interface HandoffSpecPair {
  /** 单元目录名（与 020-specs 目录名一致，如 admin-web-01-denglu） */
  unitDir: string;
  /** 端名（标准端名） */
  platform: string;
  /** TEST.md 相对路径（清单内链接 href） */
  testRelPath: string;
  /** UI_SPEC.md 相对路径（无则 null） */
  uiSpecRelPath: string | null;
}

/** 清单二节解析出的用例执行状态行 */
export interface HandoffCaseRow {
  taskId: string;
  platform: string;
  taskStatus: string;
  /** 用例核对闸是否核对 */
  reviewed: boolean;
  total: number;
  pass: number;
  fail: number;
  partial: number;
}

/** 完整解析结果 */
export interface ParsedHandoff {
  /** 期次（清单标题声明，权威） */
  iteration: string;
  /** 交接模式：reference（路径引用）/ copy（已复制交付物） */
  mode: 'reference' | 'copy';
  /** SpecCore 生成清单时的版本戳 */
  versionStamp: string;
  /** 清单所在目录（绝对路径）——specDir 基准（copy 模式交付物已复制至此） */
  manifestDir: string;
  specPairs: HandoffSpecPair[];
  caseRows: HandoffCaseRow[];
  /** 待补充项（- [ ] 未勾选） */
  pendingFixes: string[];
  /** 清单声明的规格对但缺 TEST.md 链接（无测试规格可锚） */
  missingSpecs: { unitDir: string; platform: string }[];
}

/**
 * 读取并解析 TEST_HANDOFF.md（确定性，不依赖 AI）
 */
export function readHandoffManifest(manifestPath: string): ParsedHandoff {
  const abs = path.resolve(manifestPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`交接清单不存在：${manifestPath}。请先在 SpecCore 侧开启 settings.tests.handoff 并重跑 done 生成。`);
  }
  if (!fs.statSync(abs).isFile()) {
    throw new Error(`交接清单路径不是文件：${manifestPath}`);
  }

  const content = fs.readFileSync(abs, 'utf-8');
  const lines = content.split('\n');

  // ── 标题：期次 ──
  const title = lines.find((l) => /^#\s+测试交接清单/.test(l));
  if (!title) {
    throw new Error('不是 SpecCore 测试交接清单（标题缺失）。请使用 speccore done 生成的 TEST_HANDOFF.md。');
  }
  const titleM = title.match(/^#\s+测试交接清单\s*[—–-]\s*(.+?)\s*$/);
  const iteration = titleM ? titleM[1].trim() : '';

  // ── 元信息：模式 / 版本戳 ──
  let mode: ParsedHandoff['mode'] = 'reference';
  let versionStamp = '';
  for (const l of lines) {
    if (!l.startsWith('>')) continue;
    const mM = l.match(/交接模式:\s*(reference|copy)/);
    if (mM) mode = mM[1] as ParsedHandoff['mode'];
    const vM = l.match(/来源版本:\s*([^|]+?)\s*(?:\||$)/);
    if (vM && !versionStamp) versionStamp = vM[1].trim();
  }

  // ── 1.2 用例规格表 ──
  const { specPairs, missingSpecs } = parseSpecTable(lines);

  // ── 二、用例执行状态表 ──
  const caseRows = parseCaseStatusTable(lines);

  // ── 四、待补充清单 ──
  const pendingFixes = parsePendingSection(lines);

  return {
    iteration,
    mode,
    versionStamp,
    manifestDir: path.dirname(abs),
    specPairs,
    caseRows,
    pendingFixes,
    missingSpecs,
  };
}

/** 解析 1.2 节表格：| 单元 | 端 | TEST.md 链接 | UI_SPEC.md 链接 | */
function parseSpecTable(lines: string[]): {
  specPairs: HandoffSpecPair[];
  missingSpecs: { unitDir: string; platform: string }[];
} {
  const specPairs: HandoffSpecPair[] = [];
  const missingSpecs: { unitDir: string; platform: string }[] = [];

  const start = lines.findIndex((l) => /^###\s+1\.2\s+用例规格与元素标识/.test(l));
  if (start < 0) return { specPairs, missingSpecs };

  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue; // 节标题与表格间的空行
    if (!line.startsWith('|')) break; // 非表格行：表格结束

    const cells = line.split('|').map((c) => c.trim());
    // [空, 单元, 端, TEST链接, UI链接, (空)]
    if (cells[1] === '单元' || line.includes(':---')) continue; // 表头/分隔行

    const unit = cells[1];
    const platform = cells[2];
    const testCell = cells[3];
    const uiCell = cells[4];
    if (!platform) continue;

    const testRel = testCell ? extractLinkHref(testCell) : null;
    const uiRel = uiCell ? extractLinkHref(uiCell) : null;

    // 该 (单元, 端) 无 TEST.md → 无测试规格可锚，报缺（命令层门卫拒绝）
    if (!testRel) {
      missingSpecs.push({ unitDir: unit, platform });
      continue;
    }

    const seg = testRel.match(/020-specs\/([^/]+)\/([^/]+)\/TEST\.md$/);
    if (!seg) continue; // 非标准路径，忽略

    specPairs.push({
      unitDir: seg[1],
      platform: seg[2],
      testRelPath: testRel,
      uiSpecRelPath: uiRel,
    });
  }

  return { specPairs, missingSpecs };
}

/** 解析二节表格：| 子任务 | 端 | 任务状态 | 核对 | 用例 | ✅ | ❌ | ⚠️ | */
function parseCaseStatusTable(lines: string[]): HandoffCaseRow[] {
  const rows: HandoffCaseRow[] = [];
  const start = lines.findIndex((l) => /^##\s+二、用例执行状态/.test(l));
  if (start < 0) return rows;

  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue; // 节标题与表格间的空行
    if (!line.startsWith('|')) break;

    const cells = line.split('|').map((c) => c.trim());
    // [空, taskId, platform, status, reviewed, total, pass, fail, partial, (空)]
    if (cells[1] === '子任务' || line.includes(':---')) continue;

    const taskId = cells[1];
    if (!taskId || taskId === '—') continue;
    rows.push({
      taskId,
      platform: cells[2] || '',
      taskStatus: cells[3] || '',
      reviewed: cells[4] === '已核对',
      total: toInt(cells[5]),
      pass: toInt(cells[6]),
      fail: toInt(cells[7]),
      partial: toInt(cells[8]),
    });
  }

  return rows;
}

/** 解析四节：pending_fixes（- [ ] 未勾选项；[x] 已解决不入列） */
function parsePendingSection(lines: string[]): string[] {
  const pending: string[] = [];
  const start = lines.findIndex((l) => /^##\s+四、待补充清单/.test(l));
  if (start < 0) return pending;

  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^##\s+五、/.test(line)) break; // 下一节
    const m = line.match(/^-\s*\[[ xX]\]\s*(.+)$/);
    if (!m) continue;
    // 勾选 [x] 视为已修复，不列入
    if (!/^-\s*\[[xX]\]/.test(line)) pending.push(m[1]);
  }
  return pending;
}

/** 提取 markdown 链接 href（无链接返回 null） */
function extractLinkHref(cell: string): string | null {
  if (!cell || cell === '—') return null;
  const m = cell.match(/\[[^\]]*\]\(([^)\s]+)\)/);
  return m ? m[1] : null;
}

function toInt(s: string | undefined): number {
  const n = parseInt(s ?? '', 10);
  return Number.isFinite(n) ? n : 0;
}
